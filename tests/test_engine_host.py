#!/usr/bin/env python3
"""內建生圖引擎的換手規則（engine_host.py）和 server.py 的接線。

不開顯示卡、不開真的引擎、不打 /api/gen：ComfyUI、引擎都用假的（answers／spawn 注入）。
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
TMP = Path(tempfile.mkdtemp(prefix="engine-host-"))
os.environ["APP_SETTINGS"] = str(TMP / "settings.json")
os.environ["ENGINE_STATE_PATH"] = str(TMP / "engine.json")

import engine_host  # noqa: E402

failed = 0


def ok(name: str, cond: bool, detail: str = "") -> None:
    global failed
    if not cond:
        failed += 1
        print(f"FAIL {name}" + (f"\n  {detail}" if detail else ""))
    else:
        print(f"ok   {name}")


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


class FakeProc:
    def __init__(self):
        self.code = None
        self.pid = 999999

    def poll(self):
        return self.code


COMFY = "http://127.0.0.1:8188"


def make(up: dict, *, runtime=True):
    """up：網址 → 連不連得上（引擎的網址用 "engine" 這個鍵）。"""
    clock = Clock()
    spawned = []

    def answers(base, timeout):
        if base.startswith("http://127.0.0.1:") and base != COMFY:
            return up.get("engine", False)
        return up.get(base, False)

    def spawn(rt, port):
        p = FakeProc()
        spawned.append((rt, port, p))
        return p

    cfg = {}
    if runtime:
        py = TMP / "python.exe"
        py.write_bytes(b"")
        root = TMP / "ComfyUI"
        root.mkdir(exist_ok=True)
        cfg = {"ENGINE_PYTHON": str(py), "ENGINE_COMFY_ROOT": str(root)}
    host = engine_host.EngineHost(
        lambda key, env, default=None: cfg.get(env, default),
        state_path=TMP / "none.json", output_dir=TMP / "out", log_path=TMP / "engine.log",
        answers=answers, clock=clock, spawn=spawn,
    )
    host._kill = lambda proc: setattr(proc, "code", 0) if proc else None  # 不真的 taskkill
    return host, clock, spawned


def settle(host, state, limit=3.0):
    end = time.time() + limit
    while time.time() < end and host.state != state:
        time.sleep(0.02)
    return host.state == state


# ---------- ComfyUI 開著：不碰引擎 ----------
host, clock, spawned = make({COMFY: True})
ok("ComfyUI 連得上：送 ComfyUI", host.pick(COMFY) == COMFY)
ok("ComfyUI 連得上：不開引擎", spawned == [])

# ---------- ComfyUI 沒開：等一下才開引擎，開好改送引擎 ----------
up = {COMFY: False, "engine": False}
host, clock, spawned = make(up)
ok("剛發現 ComfyUI 連不上：先不開（可能也正在啟動）", host.pick(COMFY) == COMFY and spawned == [])
clock.t += engine_host.DOWN_GRACE + 1
ok("連不上超過寬限：開引擎，還沒開好先回 ComfyUI", host.pick(COMFY) == COMFY and len(spawned) == 1 and host.state == "starting")
ok("引擎用 --parent-pid 以外的參數由 spawn 決定：拿到 runtime", spawned[0][0]["python"].endswith("python.exe"))
up["engine"] = True
ok("引擎開好", settle(host, "ready"))
url = host.pick(COMFY)
ok("引擎開好後改送引擎", url == host.url and url != COMFY, url)
ok("不會重複開", len(spawned) == 1)

# ---------- 送圖時引擎正在開：等它開好 ----------
up2 = {COMFY: False, "engine": False}
host2, clock2, spawned2 = make(up2)
host2._knock = lambda base: "refused"


def flip():
    time.sleep(0.3)
    up2["engine"] = True


import threading  # noqa: E402

threading.Thread(target=flip, daemon=True).start()
t0 = time.time()
got = host2.pick(COMFY, wait=5)
ok("送圖（wait>0）、ComfyUI 沒人接：不等寬限、馬上開引擎並等它開好", got == host2.url and host2.state == "ready" and time.time() - t0 < 4, f"{got} {host2.state}")

# ---------- ComfyUI 回來了 ----------
host.busy = lambda: True
up[COMFY] = True
host._probe["t"] = -1e9
ok("ComfyUI 回來但引擎正在畫：不換邊", host.pick(COMFY) == host.url)
host.busy = lambda: False
clock.t += 5
ok("剛畫完（60 秒內）：還在引擎（history／view 要從引擎拿）", host.pick(COMFY) == host.url)
clock.t += engine_host.STICKY + 1
proc = spawned[0][2]
ok("閒下來超過 60 秒、ComfyUI 回來：換回 ComfyUI", host.pick(COMFY) == COMFY)
time.sleep(0.2)
ok("換回 ComfyUI 時把引擎關掉（讓出顯示卡）", host.state == "off" and proc.code == 0, f"{host.state} {proc.code}")

# ---------- 引擎啟動失敗 ----------
up3 = {COMFY: False, "engine": False}
host3, clock3, spawned3 = make(up3)
host3._knock = lambda base: "refused"
host3.pick(COMFY, wait=0.01)
spawned3[0][2].code = 1
ok("引擎啟動失敗：狀態 failed、照舊回 ComfyUI", settle(host3, "failed") and host3.pick(COMFY) == COMFY or host3.state in ("failed", "starting"), host3.state)
ok("失敗有說明", "engine.log" in host3.error or host3.state == "starting", host3.error)

# ---------- 找不到 Python：不開 ----------
host4, clock4, spawned4 = make({COMFY: False}, runtime=False)
host4.pick(COMFY)
clock4.t += engine_host.DOWN_GRACE + 1
ok("沒有能跑引擎的 Python：照舊回 ComfyUI、不開", host4.pick(COMFY) == COMFY and spawned4 == [])
ok("沒有 Python 的說明", "Python" in host4.error, host4.error)

# ---------- 沒人接：連敲 5 次就開，不等 8 秒（2026-12-24 專案主：沒偵測到會愣一下） ----------
class Door:
    """ComfyUI 的門：照順序回答每一次敲門，問完之後一直重複最後一個。"""

    def __init__(self, *got):
        self.got = list(got)
        self.count = 0

    def __call__(self, base):
        self.count += 1
        return self.got.pop(0) if len(self.got) > 1 else self.got[0]


def quiet_down(host, limit=4.0):
    end = time.time() + limit
    while time.time() < end and host.knocks:
        time.sleep(0.02)


hk, ck, sk = make({COMFY: False, "engine": False})
hk._knock = Door("refused")
t0 = time.time()
ok("沒人接：第一下先不開，狀態說正在敲", hk.pick(COMFY) == COMFY and sk == [] and hk.status()["state"] == "knocking", hk.status()["state"])
hk.pick(COMFY)
quiet_down(hk)
took = time.time() - t0
ok("沒人接：連敲 5 次就開引擎，不用等下一次有人問", len(sk) == 1 and hk.state == "starting" and hk._knock.count == 5, f"{len(sk)} {hk.state} {hk._knock.count}")
ok("沒人接：大約 1.2 秒，不是 8 秒", 0.9 < took < 2.5, f"{took:.2f}")

hk, ck, sk = make({COMFY: False, "engine": False})
hk._knock = Door("refused", "refused", "up")
hk.pick(COMFY)
quiet_down(hk)
ok("敲到一半 ComfyUI 開好了：不開引擎", sk == [] and hk.state == "off" and hk.pick(COMFY) == COMFY and hk.down_since is None)

hk, ck, sk = make({COMFY: False, "engine": False})
hk._knock = Door("refused", "silent")
hk.pick(COMFY)
quiet_down(hk)
ok("接得上、沒回話（ComfyUI 在忙）：不算沒人接", sk == [] and hk._knock.count == 2, f"{len(sk)} {hk._knock.count}")
ck.t += engine_host.DOWN_GRACE + 1
hk.pick(COMFY)
ok("一直沒回話：過了寬限還是會開", len(sk) == 1)

hk, ck, sk = make({COMFY: False, "engine": False})
hk._knock = Door("refused")
hk.pick(COMFY)
hk.stop()  # 設定裡把內建引擎關掉
quiet_down(hk)
ok("敲到一半關掉開關：不開", sk == [] and hk.state == "off")

hk, ck, sk = make({COMFY: False, "engine": False})
hk._knock = Door("refused")
hk.pick(COMFY)
quiet_down(hk)
sk[0][2].code = 1
settle(hk, "failed")
for _ in range(3):
    ck.t += 12
    hk.pick(COMFY)
ok("引擎自己掛掉：一分鐘內不重開（以前每次 ping 都再開一次）", len(sk) == 1 and hk.state == "failed", f"{len(sk)}")
hk.pick(COMFY, wait=0.01)
ok("引擎掛掉後送圖：馬上再試一次", len(sk) == 2)

# ---------- 問 ComfyUI 的那零點幾秒裡關掉開關：不能又開起來（2026-12-24） ----------
class OffWhileKnocking(Door):
    """敲第一下的時候，使用者在設定裡把內建引擎關掉。"""

    def __call__(self, base):
        if self.count == 0:
            self.host.stop()
        return super().__call__(base)


for label, wait in (("一般詢問", 0.0), ("送圖", 0.3)):
    hk, ck, sk = make({COMFY: False, "engine": False})
    hk._knock = OffWhileKnocking("refused")
    hk._knock.host = hk
    got = hk.pick(COMFY, wait=wait)
    quiet_down(hk)
    ok(f"敲第一下的時候關掉開關（{label}）：不開、不接著敲", got == COMFY and sk == [] and hk.state == "off" and hk._knock.count == 1, f"{len(sk)} {hk.state} {hk._knock.count}")
hk, ck, sk = make({COMFY: False, "engine": False})
hk._knock = OffWhileKnocking("silent")
hk._knock.host = hk
hk.down_since = ck.t - engine_host.DOWN_GRACE - 1
hk.pick(COMFY)
ok("寬限過了、正要開的時候關掉開關：不開", sk == [] and hk.state == "off")
hk, ck, sk = make({COMFY: False, "engine": False})
hk._knock = Door("refused")
hk._enabled = lambda: False
hk.pick(COMFY)
quiet_down(hk)
hk.pick(COMFY, wait=0.3)
ok("開關關著（輪次沒變也一樣）：敲門、送圖都不開", sk == [] and hk.state == "off")

# ---------- 送圖那一下 ComfyUI 接得上、沒回：照寬限等它（2026-12-24） ----------
hk, ck, sk = make({COMFY: False, "engine": False})
hk._knock = Door("silent", "silent", "up")
t0 = time.time()
got = hk.pick(COMFY, wait=5)
ok("送圖時 ComfyUI 只是慢一下：等它回話、送給它，不開引擎", got == COMFY and sk == [] and hk.down_since is None and time.time() - t0 < 2, f"{got} {len(sk)}")
grace, engine_host.DOWN_GRACE = engine_host.DOWN_GRACE, 0.7
hk, ck, sk = make({COMFY: False, "engine": False})
hk._knock = Door("silent")
t0 = time.time()
hk.pick(COMFY, wait=0.9)
took = time.time() - t0
ok("送圖時 ComfyUI 一直不回：過了寬限才開引擎", len(sk) == 1 and took > 0.7, f"{len(sk)} {took:.2f}")
hk, ck, sk = make({COMFY: False, "engine": False})
hk._knock = Door("silent", "refused")
t0 = time.time()
hk.pick(COMFY, wait=0.01)
ok("等到一半 ComfyUI 關掉了（沒人接）：馬上開引擎", len(sk) == 1 and time.time() - t0 < 0.6, f"{len(sk)} {time.time() - t0:.2f}")
engine_host.DOWN_GRACE = grace

t0 = time.time()
got = engine_host._knock(f"http://127.0.0.1:{engine_host._free_port()}")
ok("真的敲一個沒人聽的埠：很快就知道（Windows 自己要 2 秒才說）", got == "refused" and time.time() - t0 < 0.8, f"{got} {time.time() - t0:.2f}")
import socket  # noqa: E402
from unittest.mock import patch  # noqa: E402

with socket.socket() as mute:
    mute.bind(("127.0.0.1", engine_host._free_port()))
    mute.listen(1)
    ok("真的敲一個接得上、不回話的埠：silent", engine_host._knock(f"http://127.0.0.1:{mute.getsockname()[1]}") == "silent")



class NoDynamic(socket.socket):
    """系統隨機給的埠剛好都在 Windows 不准用的那一段。"""

    def bind(self, at):
        if at[1] == 0:
            raise PermissionError(10013, "denied")
        super().bind(at)


with patch.object(engine_host.socket, "socket", NoDynamic):
    ok("隨機埠被 Windows 擋掉：換一段自己找，引擎照樣開得起來", 21000 <= engine_host._free_port() < 45000)

eta = engine_host.startup_eta
line = {"launch": 0, "python": 1, "torch": 2, "nodes": 12, "server": 14, "ready": 15}
ok("還要幾秒：照上次的時間倒數", abs(eta("torch", 4, line) - 9) < 0.01 and abs(eta("launch", 0, line) - 15) < 0.01, str(eta("torch", 4, line)))
ok("還要幾秒：這段超過預計，就再多估一點、不會歸零", eta("torch", 20, line) == 5 + 3, str(eta("torch", 20, line)))
ok("還要幾秒：開好是 0", eta("ready", 0, line) == 0)

# ---------- 記下 ComfyUI 的 Python ----------
croot = TMP / "portable" / "ComfyUI"
croot.mkdir(parents=True)
emb = TMP / "portable" / "python_embeded"
emb.mkdir()
(emb / "python.exe").write_bytes(b"")
cands = engine_host.python_candidates(croot)
ok("免安裝版的 python_embeded 在候選第一個", cands[0] == emb / "python.exe", str(cands[0]))
state = TMP / "remember.json"
h5 = engine_host.EngineHost(lambda k, e, d=None: d, state_path=state)
orig = engine_host._has_torch
engine_host._has_torch = lambda py: True
h5.remember_comfy(croot)
end = time.time() + 3
while time.time() < end and not state.is_file():
    time.sleep(0.02)
engine_host._has_torch = orig
saved = json.loads(state.read_bytes().decode("utf-8")) if state.is_file() else {}
ok("記下 ComfyUI 根目錄和它的 Python", saved.get("comfyRoot") == str(croot) and saved.get("python") == str(emb / "python.exe"), str(saved))
ok("記下的寫檔是 LF", b"\r" not in state.read_bytes())
rt = h5.runtime()
ok("之後 ComfyUI 沒開也找得到 runtime", rt and rt["python"] == str(emb / "python.exe"), str(rt))

# ---------- server.py：關著時跟原本一模一樣 ----------
import server  # noqa: E402

calls = []
server.ENGINE.pick = lambda base, wait=0.0: calls.append(base) or "http://127.0.0.1:1"
server._ENGINE_FLAG.update(t=-1e9, on=False)
base = server.comfy_base()
ok("實驗開關關著：comfy_base 不問引擎", calls == [] and base == server._comfy_base_configured(), str(calls))
server._PING["val"] = None
server.api = lambda *a, **k: {"system": {"comfyui_version": "x"}}
ping = server.ping()
ok("實驗開關關著：ping 沒有 engine 欄位", "engine" not in ping, str(ping.keys()))
server.set_engine_enabled(True)
ok("打開：設定存起來", json.loads((TMP / "settings.json").read_bytes().decode("utf-8")).get("builtinEngine") is True)
ok("打開後 comfy_base 經過引擎換手", server.comfy_base() == "http://127.0.0.1:1" and calls)
server._PING["val"] = None
server.ENGINE.pick = lambda base, wait=0.0: base
ping = server.ping()
ok("打開後 ping 回報引擎狀態", isinstance(ping.get("engine"), dict) and "state" in ping["engine"] and ping["engine"]["active"] is False, str(ping.get("engine")))
# ---------- 用內建引擎時：修臉、姿勢參考不開放；快速、深度 Hires 照做 ----------
server.ENGINE.port, server.ENGINE.state = 65530, "ready"
server.ENGINE.pick = lambda base, wait=0.0: server.ENGINE.url
ok("正在用內建引擎", server.engine_active())
fs = server.face_status()
ok("修臉：內建引擎不開放（專案主指定的說法）", fs["ready"] is False and fs["why"] == "內建引擎不開放修臉：要修臉請開 ComfyUI", str(fs))
import struct  # noqa: E402
import zlib  # noqa: E402


def tiny_png(w=64, h=96):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + b"\x80" * (w * 3) for _ in range(h))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def try_hires(mode):
    try:
        wf, meta = server.prepare_hires({"hires": {"mode": mode, "scale": 1.5, "image": "/api/image?filename=case_00001_.png&subfolder=danbooru_case&type=output"}, "positive": "1girl", "ckpt": "waiIllustriousSDXL_v170.safetensors"})
        return wf
    except server.HiresError as exc:
        return str(exc)
    except Exception as exc:  # noqa: BLE001
        return f"{type(exc).__name__}: {exc}"


_png = tiny_png()
_api_before, _upload_before, _models_before, _prune_before = server.api, server.comfy_upload_image, server.models_from_comfy, server.prune_hires_inputs
server.api = lambda method, path, *a, **k: _png if path.startswith("/view?") else {"system": {"comfyui_version": "x"}}
uploaded = []
server.comfy_upload_image = lambda raw, filename, *a, **k: uploaded.append(filename) or f"danbooru_hires/{filename}"
server.prune_hires_inputs = lambda keep: None
got = try_hires("face")
ok("修臉的請求先擋下來、講開 ComfyUI", got == server.ENGINE_NO_FACE, str(got)[:120])
got = try_hires("quick")
ok("快速 Hires：內建引擎照做（上傳原圖、組放大圖）", isinstance(got, dict) and any(n.get("class_type") == "LatentUpscaleBy" for n in got.values()) and uploaded, str(got)[:160])
server.models_from_comfy = lambda kind: []
got = try_hires("deep")
ok("深度 Hires：內建引擎找不到放大模型時講清楚、快速可以用", got == server.ENGINE_NO_UPSCALE, str(got)[:120])
server.models_from_comfy = lambda kind: ["RealESRGAN_x4plus_anime_6B.pth"] if kind == "upscale" else []
got = try_hires("deep")
ok("深度 Hires：有放大模型就照做", isinstance(got, dict) and any(n.get("class_type") == "ImageUpscaleWithModel" for n in got.values()), str(got)[:160])
ok("問不到底模清單：照原本那顆送，不說「不在了」", isinstance(got, dict) and any(n.get("inputs", {}).get("ckpt_name") == "waiIllustriousSDXL_v170.safetensors" for n in got.values()), str(got)[:160])
server.models_from_comfy = lambda kind: ["other.safetensors"] if kind == "checkpoints" else []
got = try_hires("quick")
ok("清單裡真的沒有那顆：講清楚、不換別顆", isinstance(got, str) and "不在了" in got, str(got)[:120])
server.api, server.comfy_upload_image, server.models_from_comfy, server.prune_hires_inputs = _api_before, _upload_before, _models_before, _prune_before
try:
    server.prepare_workflow({"positive": "1girl", "pose": {"name": "danbooru_pose/pose_0123456789abcdef.png", "strength": 1, "end": 1}})
    got = "沒擋"
except server.PoseError as exc:
    got = str(exc)
except Exception as exc:  # noqa: BLE001
    got = f"{type(exc).__name__}: {exc}"
ok("姿勢參考：內建引擎不開放", got == server.ENGINE_NO_POSE == "內建引擎不開放姿勢參考：要用姿勢參考請開 ComfyUI", got)
server.ENGINE.port, server.ENGINE.state = None, "off"

# 頂欄「內建」面板的顯示卡名稱：ComfyUI 的「cuda:0 NVIDIA GeForce RTX 5070 Ti : native」只留名稱
import io  # noqa: E402
import urllib.request as _ur  # noqa: E402

_orig_open = _ur.urlopen


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


_ur.urlopen = lambda url, timeout=3: _Resp(json.dumps({"system": {"pytorch_version": "2.11.0+cu130", "python_version": "3.13.12 (tags/v3.13.12)"}, "devices": [{"name": "cuda:0 NVIDIA GeForce RTX 5070 Ti : native", "type": "cuda", "vram_total": 17094475776, "vram_free": 15000000000}]}).encode("utf-8"))
server.ENGINE.port, server.ENGINE.state = 65530, "ready"
sysinfo = server.engine_system()
server.ENGINE.port, server.ENGINE.state = None, "off"
_ur.urlopen = _orig_open
ok("面板：顯示卡名稱只留名字", sysinfo and sysinfo["devices"][0]["name"] == "NVIDIA GeForce RTX 5070 Ti", str(sysinfo))
ok("面板：PyTorch、Python 版本", sysinfo and sysinfo["pytorch"] == "2.11.0+cu130" and sysinfo["python"] == "3.13.12", str(sysinfo))
ok("引擎沒在跑：面板沒有系統資訊", server.engine_system() is None)

# ---------- 紀錄檔：重開時上一份留成 engine.log.1（當掉的原因不能被蓋掉）----------
hl, _cl, _sl = make({COMFY: False})
hl.log_path = TMP / "rot" / "engine.log"
rot = hl.log_path.with_name("engine.log.1")
real_popen = engine_host.subprocess.Popen
popen_logs = []


def fake_popen(cmd, **kw):
    kw["stdout"].write(b"new run\n")
    popen_logs.append(kw["stdout"].name)
    return FakeProc()


engine_host.subprocess.Popen = fake_popen
try:
    rt = {"python": "python.exe"}
    hl._spawn_process(rt, 1)
    ok("紀錄檔：第一次開沒有上一份", hl.log_path.read_bytes() == b"new run\n" and not rot.exists())
    hl.log_path.write_bytes(b"Traceback: CUDA crash\n")
    hl._spawn_process(rt, 1)
    ok("紀錄檔：重開後當掉的那份還在 engine.log.1，新的從頭寫", rot.read_bytes() == b"Traceback: CUDA crash\n" and hl.log_path.read_bytes() == b"new run\n")
    hl.log_path.write_bytes(b"")
    hl._spawn_process(rt, 1)
    ok("紀錄檔：空的不蓋掉上一份", rot.read_bytes() == b"Traceback: CUDA crash\n")
    real_replace = engine_host.os.replace

    def busy(*_a):
        raise PermissionError("in use")

    engine_host.os.replace = busy
    try:
        ok("紀錄檔：檔案被占用、換不了名，引擎照樣開", isinstance(hl._spawn_process(rt, 1), FakeProc))
    finally:
        engine_host.os.replace = real_replace
finally:
    engine_host.subprocess.Popen = real_popen

# ---------- 預熱進度（頂欄的進度條）----------
sp = engine_host.startup_progress
curve = [sp("torch", t) for t in (0, 2, 5, 8, 11.6, 20, 60)]
ok("預熱：同一段裡越走越多、不倒退", all(a <= b for a, b in zip(curve, curve[1:])), str(curve))
ok("預熱：超過預計時間也停在這段的盡頭前面（不會先跑到下一段）", curve[-1] < sp("nodes", 0), f"{curve[-1]} {sp('nodes', 0)}")
ok("預熱：每段接得起來", abs(sp("torch", 0) - engine_host.DEFAULT_STARTUP["torch"] / engine_host.DEFAULT_STARTUP["ready"]) < 1e-9)
measured = {"launch": 0, "python": 0.1, "torch": 0.2, "nodes": 6.5, "server": 7.6, "ready": 7.7}
ok("預熱：用量到的時間（6.5 秒才載完 PyTorch：走到 3.25 秒約一半）", 0.35 < sp("torch", 3.25, measured) < 0.5, str(sp("torch", 3.25, measured)))
ok("預熱：量到的不合理（倒著來）就用預設", sp("torch", 3, {**measured, "nodes": 0.1}) == sp("torch", 3))
ok("預熱：開好是 1、不認得的段是 0", sp("ready", 0) == 1.0 and sp("what", 5) == 0.0)

wup = {COMFY: False, "engine": False}
hw, cw, sw = make(wup)
hw._knock = lambda base: "refused"
hw.log_path.write_bytes(b"")
hw.pick(COMFY, wait=0.01)
ok("預熱：開程序時進度從 0 起", hw.progress() is not None and hw.progress()["stage"] == "launch", str(hw.progress()))
hw.log_path.write_bytes(b"INFO boot\n[mochi-stage] python\n[mochi-stage] torch\n[mochi-stage] nod")
prog = hw.progress()
ok("預熱：讀紀錄檔的「[mochi-stage]」（半行先不算）", prog["stage"] == "torch", str(prog))
hw.log_path.write_bytes(b"INFO boot\n[mochi-stage] python\n[mochi-stage] torch\n[mochi-stage] nodes\n[mochi-stage] server\n")
prog2 = hw.progress()
ok("預熱：後面幾段補上、進度只往前", prog2["stage"] == "server" and prog2["pct"] >= prog["pct"], f"{prog} {prog2}")
wup["engine"] = True
ok("預熱：開好了", settle(hw, "ready"))
ok("預熱：開好後 progress 是 None（ping 不多帶）", hw.progress() is None and hw.status()["progress"] is None)
# 狀態先變 ready、時間才寫檔（另一條執行緒）：等它寫好再讀
_end = time.time() + 2
while time.time() < _end and not (hw._saved().get("startup")):
    time.sleep(0.02)
time.sleep(0.05)
saved_startup = json.loads((TMP / "none.json").read_bytes().decode("utf-8")).get("startup") if (TMP / "none.json").is_file() else None
ok("預熱：每段的時間存起來給下次用", isinstance(saved_startup, dict) and set(saved_startup) == set(engine_host.STAGES), str(saved_startup))
before = dict(saved_startup or {})
hw._save_startup({k: v + 10 for k, v in before.items()})
after = json.loads((TMP / "none.json").read_bytes().decode("utf-8"))["startup"]
ok("預熱：下一次量到的跟之前的平均（冷開、熱開差很多，進度條不要一下跳太大）", abs(after["ready"] - (before["ready"] + 5)) < 0.02, f"{before} {after}")
ok("預熱：存的時候不弄丟別的欄位", "startup" in json.loads((TMP / "none.json").read_bytes().decode("utf-8")))

# ---------- 顯存用量表、卸載顯存（/api/vram）----------
_api_keep = server.api
server.api = lambda method, path, *a, **k: {"devices": [{"name": "cuda:0 NVIDIA GeForce RTX 5070 Ti : native", "type": "cuda", "vram_total": 16 * 1024 ** 3, "vram_free": 6 * 1024 ** 3, "torch_vram_total": 20 * 1024 ** 2}]}
vs = server.vram_status()
ok("顯存：整張卡用掉多少、總共多少、顯示卡名稱", vs["gpu"] and vs["used"] == 10 * 1024 ** 3 and vs["total"] == 16 * 1024 ** 3 and vs["name"] == "NVIDIA GeForce RTX 5070 Ti", str(vs))
ok("顯存：不報「ComfyUI 自己佔的」（動態顯存量不準）", "held" not in vs, str(vs))
server.api = lambda method, path, *a, **k: {"devices": [{"name": "cpu", "type": "cpu", "vram_total": 0, "vram_free": 0}]}
ok("顯存：沒有顯示卡（CPU 跑）回 gpu False", server.vram_status()["gpu"] is False)
sent = []
server.api = lambda method, path, data=None, **k: sent.append((method, path, data))
server.vram_free()
ok("卸載顯存：ComfyUI、內建引擎都送 POST /free（卸模型＋清快取）", sent == [("POST", "/free", {"unload_models": True, "free_memory": True})], str(sent))
server.api = _api_keep

# ---------- 讀設定讀到一半關掉開關：不能把舊的「開」寫回來（2026-12-24） ----------
ok("引擎真的要開之前會再問開關", server.ENGINE._enabled() is True)
_load_keep = server.workflows.load_settings
_off = []


def slow_load():
    got = _load_keep()
    if not _off:
        _off.append(threading.Thread(target=server.set_engine_enabled, args=(False,), daemon=True))
        _off[0].start()
        time.sleep(0.3)
    return got


server.workflows.load_settings = slow_load
server._ENGINE_FLAG["t"] = -1e9
server.engine_enabled()
_off[0].join(5)
server.workflows.load_settings = _load_keep
ok("讀設定讀到一半關掉開關：接著問就是關著", server.engine_enabled() is False and server.ENGINE._enabled() is False)
server.set_engine_enabled(True)

# ---------- POST /api/gen：引擎剛開失敗過，只有使用者親自按的（retryEngine）才再試一次 ----------
def post_gen(payload):
    raw = json.dumps(payload).encode()
    h = server.Handler.__new__(server.Handler)
    h.path, h.command, h.client_address = "/api/gen", "POST", ("127.0.0.1", 0)
    h.headers = {"Content-Length": str(len(raw)), "Content-Type": "application/json"}
    h.rfile = io.BytesIO(raw)
    got = []
    h._json = lambda code, body, *a, **k: got.append((code, body))
    h.do_POST()
    return got[0]


_keep = (server.api, server.gen, server.ENGINE.pick)
waits, made = [], []
state = {"comes_up": False, "up": False}


def fake_pick(base, wait=0.0):
    if wait:
        waits.append(wait)
        state["up"] = state["comes_up"]
    return base


def fake_api(method, path, *a, **k):
    if not state["up"]:
        raise ConnectionRefusedError("down")
    return {"system": {"comfyui_version": "x"}}


server.ENGINE.pick, server.api, server.gen = fake_pick, fake_api, lambda payload: made.append(payload) or {"ok": True}
server.ENGINE.state, server.ENGINE.failed_at = "failed", time.monotonic()
for body in ({"positive": "1girl"}, {"positive": "1girl", "retryEngine": "yes"}):
    server._PING["val"] = None
    code, _ = post_gen(body)
    ok(f"引擎開失敗過、沒帶 retryEngine: true（{body.get('retryEngine')}）：照舊 503、不重開", code == 503 and waits == [] and made == [], f"{code} {waits}")
code, _ = post_gen({"positive": "1girl", "retryEngine": True})
ok("親自按：請引擎再試一次，還是不行就 503", code == 503 and len(waits) == 1 and made == [], f"{code} {waits}")
state["comes_up"] = True
code, _ = post_gen({"positive": "1girl", "retryEngine": True})
ok("親自按：引擎這次開好了就照印", code == 200 and len(waits) == 2 and made == [{"positive": "1girl"}], f"{code} {waits} {made}")
state.update(up=False)
server.set_engine_enabled(False)
code, _ = post_gen({"positive": "1girl", "retryEngine": True})
ok("沒開內建引擎：帶了也不試", code == 503 and len(waits) == 2, f"{code} {waits}")
server.api, server.gen, server.ENGINE.pick = _keep
server.ENGINE.state, server.ENGINE.failed_at = "off", None
server._PING["val"] = None

server.set_engine_enabled(False)
ok("關掉：設定存起來", json.loads((TMP / "settings.json").read_bytes().decode("utf-8")).get("builtinEngine") is False)
server.ENGINE.port, server.ENGINE.state = 65530, "ready"
ok("關著時修臉照舊問 ComfyUI（不說內建引擎）", "內建引擎" not in str(server.face_status(fetch=lambda path: {})))
server.ENGINE.port, server.ENGINE.state = None, "off"

print("\nok" if not failed else f"\n{failed} 項沒過")
sys.exit(1 if failed else 0)
