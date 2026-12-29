"""查機率用顯示卡打分的小幫手：server.py 開一個，正在補牌的每一份（replay_odds.py）都來問它，算式跟 odds_batch.forward 一樣。

墨池自己的 Python 沒有 PyTorch，所以小幫手借 ComfyUI（或內建生圖引擎）的 Python 來跑；補牌還是墨池自己的 Python。
NVIDIA 和 AMD（ROCm 版 PyTorch）都走 torch.cuda；AMD 用 DirectML 版的走 torch_directml。

小幫手：python odds_gpu.py 名字。載好模型、試打一批跟 CPU 對得上，才印一行 {"name", "kind"} 開始接；用不了就結束（結束碼不是 0）。
只開一個，所以只占一份顯存（約 0.4 GB），好幾份同時來問的合成一批算。閒 IDLE 秒、或墨池關了（stdin 斷掉）就自己結束。
沒給名字是「試一下能不能用」，印完就走。

Scorer 是補牌那一邊：先用 CPU，連上小幫手、第一批跟 CPU 對得上才換過去；斷線、出錯、比 CPU 還慢（顯示卡正在忙別的）就退回 CPU。
分數跟精確值的誤差兩邊一樣大（約 0.000007，2026-12-28 量），但不是同一個數字：兩張牌幾乎平手時會選到另一張，800 手約 1 次。機率一樣準。
"""
from __future__ import annotations

import json
import os
import sys
import threading
import time
from multiprocessing.connection import Client, Listener, wait
from pathlib import Path

import numpy as np

CLOSE = 1e-3        # 兩邊的分數最多差多少（實測差 0.00003 以內）
ROOM = 1 << 30      # 開之前顯存至少要剩這麼多，不去擠別人的
LOOK = 8            # 每幾批比一次快慢
ROWS = 256          # 一次最多算幾條
IDLE = 45           # 沒人用幾秒就結束
JOIN = 30           # 補牌那邊最多找小幫手幾秒
REPLY = 10          # 問了多久沒回就算它壞了


def device():
    """(torch, 裝置, 名稱, 種類)。沒有能用的顯示卡就丟 RuntimeError；沒有 PyTorch 是 ImportError。"""
    import torch

    if torch.cuda.is_available():  # AMD 的 ROCm 版也是這個名字
        best = max(range(torch.cuda.device_count()), key=lambda i: torch.cuda.get_device_properties(i).total_memory)  # 內顯可能排第一個
        return torch, torch.device("cuda", best), torch.cuda.get_device_name(best), "rocm" if getattr(torch.version, "hip", None) else "cuda"
    try:
        import torch_directml
    except ImportError:
        raise RuntimeError("no gpu") from None
    if not torch_directml.is_available():
        raise RuntimeError("no gpu")
    best = torch_directml.default_device()
    return torch, torch_directml.device(best), torch_directml.device_name(best).rstrip("\0 "), "directml"


class Gpu:
    """gpu(xs, ntoks) 跟 odds_batch.forward(m, xs, ntoks) 一樣。長短不同的牌列補到一樣長，補的位置不參加注意力。"""

    def __init__(self, m):
        self.torch, self.at, self.name, self.kind = device()
        if self.kind != "directml" and self.torch.cuda.mem_get_info(self.at)[0] < ROOM:
            raise SystemExit(4)  # server.py 照這個碼知道是顯存不夠，下次再試
        up = lambda a: self.torch.from_numpy(np.array(a, order="C")).to(self.at)  # noqa: E731
        cal = ("cal_scale_sparse", "cal_scale_dense", "cal_bias_sparse", "cal_bias_dense")
        part = np.full(len(m["out_bias"]), -1, np.int64)  # 每張牌看第幾個花色的輸出；沒有花色的只剩 out_bias
        for s, idxs in enumerate(m["sec_indices"]):
            part[idxs] = s
        self.heads, self.ffn = m["heads"], m["ffn"]
        self.layers = [tuple(up(a) for a in layer) for layer in m["layers"]]
        self.ln_w, self.ln_b, self.bias, self.emb = up(m["out_ln_w"]), up(m["out_ln_b"]), up(m["out_bias"]), up(m["emb"].T)
        self.pick, self.real = up(np.maximum(part, 0)[None, None]), up((part >= 0).astype(np.float32))
        self.cal = [up(m[k]) for k in cal] if "cal_scale_sparse" in m and "cal_scale_dense" in m else None
        self.cal_mid = (up(m["cal_scale_mid"]), up(m["cal_bias_mid"])) if self.cal and "cal_scale_mid" in m else None
        self.emit_h = "rank_wg" in m

    def __call__(self, xs, ntoks):
        torch, F = self.torch, self.torch.nn.functional
        lens, dim, heads = [len(x) for x in xs], xs[0].shape[1], self.heads
        many, most = len(xs), max(lens)
        full = np.zeros((many, most, dim), np.float32)
        for i, x in enumerate(xs):
            full[i, : lens[i]] = x
        there = np.arange(most)[None] < np.array(lens)[:, None]
        ln = lambda x, w, b: F.layer_norm(x, (dim,), w, b, 1e-5)  # noqa: E731
        with torch.no_grad():
            x, mask = torch.from_numpy(full).to(self.at), torch.from_numpy(there[:, None, None]).to(self.at)
            for ln1_w, ln1_b, qkv_w, proj_w, ln2_w, ln2_b, w12, w3 in self.layers:
                q, k, v = (ln(x, ln1_w, ln1_b) @ qkv_w).view(many, most, 3, heads, dim // heads).permute(2, 0, 3, 1, 4)
                x = x + F.scaled_dot_product_attention(q, k, v, attn_mask=mask).transpose(1, 2).reshape(many, most, dim) @ proj_w
                gate, up = (ln(x, ln2_w, ln2_b) @ w12).split(self.ffn, -1)
                x = x + (F.silu(gate) * up) @ w3
            whole = x[:, :1]
            h = ln(torch.cat([whole + x[:, 1:6], whole], 1), self.ln_w, self.ln_b)
            z = (h @ self.emb).gather(1, self.pick.expand(many, 1, -1))[:, 0] * self.real + self.bias
            if self.cal:
                sparse, dense, low, high = self.cal
                if self.cal_mid is not None:
                    mid_s, mid_b = self.cal_mid
                    n_arr = np.array(ntoks, np.float32)
                    ws = np.where(n_arr <= 3.0, 1.0, np.where(n_arr <= 9.5, 1.0 - (n_arr - 3.0) / 6.5, 0.0))
                    wd = np.where(n_arr >= 18.0, 1.0, np.where(n_arr > 9.5, (n_arr - 9.5) / 8.5, 0.0))
                    wm = 1.0 - ws - wd
                    ws_t = torch.from_numpy(ws[:, None]).to(self.at)
                    wm_t = torch.from_numpy(wm[:, None]).to(self.at)
                    wd_t = torch.from_numpy(wd[:, None]).to(self.at)
                    z = z * (sparse * ws_t + mid_s * wm_t + dense * wd_t) + (low * ws_t + mid_b * wm_t + high * wd_t)
                else:
                    t = torch.from_numpy(np.clip((np.array(ntoks, np.float32) - 3) / 12, 0, 1)[:, None]).to(self.at)
                    z = z * (sparse * (1 - t) + dense * t) + (low * (1 - t) + high * t)
            if self.emit_h:
                return torch.cat([z, h[:, 5, :]], dim=1).cpu().numpy()
            return z.cpu().numpy()


def close(a, b) -> bool:
    return a.shape == b.shape and bool(np.abs(a - b).max() < CLOSE)  # 有 NaN 也是 False


# ── 一問一答：先送 {"lens", "ntoks"}，再送所有牌列接在一起的 float32；回分數的 float32，算不出來回空的 ──

def ask(conn, xs, ntoks):
    conn.send_bytes(json.dumps(dict(lens=[len(x) for x in xs], ntoks=ntoks)).encode())
    conn.send_bytes(np.concatenate(xs).astype(np.float32, copy=False).tobytes())
    if not conn.poll(REPLY):
        raise TimeoutError
    got = np.frombuffer(conn.recv_bytes(), np.float32).reshape(len(xs), -1)
    if not got.size:
        raise RuntimeError("gpu failed")
    return got


def _asked(conn, dim):
    head = json.loads(conn.recv_bytes())
    x, at = np.frombuffer(conn.recv_bytes(), np.float32).reshape(-1, dim), np.cumsum([0, *head["lens"]])
    return [x[a:b] for a, b in zip(at, at[1:])], head["ntoks"]


def serve(listener, score, dim, idle=IDLE):
    """同時等著的幾份合成一批算。沒人連著超過 idle 秒就回來。"""
    conns, last = [], time.monotonic()

    def accept():
        while True:
            try:
                conns.append(listener.accept())
            except OSError:
                return

    threading.Thread(target=accept, daemon=True).start()
    while conns or time.monotonic() - last < idle:
        if not conns:
            time.sleep(0.02)
            continue
        last, jobs = time.monotonic(), []
        for conn in wait(list(conns), timeout=0.05):  # 時間到就再看一次有沒有新來的
            try:
                jobs.append((conn, *_asked(conn, dim)))
            except (OSError, EOFError, ValueError):
                conns.remove(conn)
        xs, ntoks = [x for _c, rows, _n in jobs for x in rows], [n for _c, _r, many in jobs for n in many]
        try:
            out = np.concatenate([score(xs[i:i + ROWS], ntoks[i:i + ROWS]) for i in range(0, len(xs), ROWS)]) if xs else None
        except Exception:
            out = None  # 顯存不夠之類：回空的，那幾份改用 CPU
        at = 0
        for conn, rows, _n in jobs:
            try:
                conn.send_bytes(b"" if out is None else out[at:at + len(rows)].tobytes())
            except OSError:
                conns.remove(conn)
            at += len(rows)


class Scorer:
    """跟 odds_batch.forward 一樣用。link() 連上小幫手，還沒開好就丟 OSError；say() 在真的換過去時叫一次。"""

    def __init__(self, cpu, link, say=lambda: None):
        self.cpu, self.say = cpu, say
        self.conn = None                # 連上才有
        self.checked = False
        self.spent = [0.0, 0]           # CPU 花的秒數、算了幾個位置
        self.recent = [0.0, 0, 0]       # 顯示卡最近幾批：秒數、位置、批數
        self.linker = threading.Thread(target=self._link, args=(link,), daemon=True)
        self.linker.start()

    def _link(self, link):
        end = time.monotonic() + JOIN
        while time.monotonic() < end:
            try:
                self.conn = link()
                return
            except OSError:
                time.sleep(0.1)

    def _slow(self, m, xs, ntoks):
        start = time.perf_counter()
        got = self.cpu(m, xs, ntoks)
        self.spent[0] += time.perf_counter() - start
        self.spent[1] += sum(map(len, xs))
        return got

    def _drop(self):
        self.conn.close()
        self.conn = None

    def __call__(self, m, xs, ntoks):
        if self.conn is None:
            return self._slow(m, xs, ntoks)
        start = time.perf_counter()
        try:
            raw_got = ask(self.conn, xs, ntoks)
        except Exception:
            self._drop()
            return self._slow(m, xs, ntoks)
        took = time.perf_counter() - start
        h_got = None
        got = raw_got
        if m is not None and "out_bias" in m and "emb" in m:
            v_dim = len(m["out_bias"])
            d_dim = m["emb"].shape[1]
            if raw_got.shape[1] == v_dim + d_dim:
                got = raw_got[:, :v_dim]
                h_got = raw_got[:, v_dim:]
        if not self.checked:
            want = self._slow(m, xs, ntoks)
            if close(got, want):
                self.checked = True
                self.say()
            else:
                self._drop()
            return want
        seen = self.recent
        seen[0], seen[1], seen[2] = seen[0] + took, seen[1] + sum(map(len, xs)), seen[2] + 1
        if seen[2] >= LOOK:
            if seen[0] / seen[1] > self.spent[0] / self.spent[1]:
                self._drop()
            self.recent = [0.0, 0, 0]
        if h_got is not None:
            import odds_batch as _ob
            _ob._LAST_BATCH_H = h_got
        return got


def sample(tc, m):
    """試打用的一批：空手、短的、長的混在一起。"""
    hands = [[], [3], [3, 40, 500], list(range(100, 124))]
    parts = [tc._v4_tokens_matrix(m, ids, 1) for ids in hands]
    return [np.concatenate([tc._v4_queries(m, 0, 0, 0), *p]) for p, _n in parts], [n for _p, n in parts]


def main(name=None):
    here = Path(__file__).resolve().parent
    sys.path[:0] = [str(here), str(here.parent)]
    import tag_completer as tc
    from odds_batch import forward

    if name:
        def leave():
            sys.stdin.buffer.read()  # 墨池關了
            os._exit(0)

        threading.Thread(target=leave, daemon=True).start()
    m = tc._load_model(tc.MODEL_PATH)
    gpu, (xs, ntoks) = Gpu(m), sample(tc, m)
    import odds_batch as _ob
    cpu_z = forward(m, xs, ntoks)
    cpu_h = _ob._LAST_BATCH_H
    g_out = gpu(xs, ntoks)
    v_dim = len(m["out_bias"])
    g_z = g_out[:, :v_dim] if g_out.shape[1] > v_dim else g_out
    if not close(g_z, cpu_z):
        raise SystemExit("[odds_gpu] scores differ")
    if g_out.shape[1] > v_dim and cpu_h is not None and not close(g_out[:, v_dim:], cpu_h):
        raise SystemExit("[odds_gpu] h_global differs")
    listener = Listener(name) if name else None
    print(json.dumps(dict(name=gpu.name, kind=gpu.kind)), flush=True)
    if name:
        serve(listener, gpu, m["emb"].shape[1])
        sys.stdout.flush()
        os._exit(0)


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    main(*sys.argv[1:2])
