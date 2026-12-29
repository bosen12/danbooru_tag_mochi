#!/usr/bin/env python3
"""墨池 V9 兩階段訓練現場監控網頁（純 Python 標準庫，零外部套件、離線可開）。

讀 scripts/train_tag_completer_v9.py 寫在 --live-dir 底下的小檔：
  <live-dir>/latest.txt                     最新一次訓練的 run_id
  <live-dir>/<run_id>/status.json           目前階段、六步管線、連續校準比較、V9 門檻、資料切分、進度與 ETA
  <live-dir>/<run_id>/metrics.jsonl         Stage 1 主幹每 --log-every step 一筆
  <live-dir>/<run_id>/samples.jsonl         Stage 1 遮牌透視快照
  <live-dir>/<run_id>/epochs.jsonl          Stage 1 每輪 Cal 指標與 q_cond_gate
  <live-dir>/<run_id>/stage2_metrics.jsonl  Stage 2A（輕重排序頭）與 2B（Pair 蒸餾）指標
  <live-dir>/<run_id>/rank_samples.jsonl    Stage 2A Top-15 排序前後對照快照

用法：
  python scripts/v9_train_monitor.py --port 8799 --live-dir data/v9_train_live --open
  然後開 http://127.0.0.1:8799/

API：
  GET /api/state?run=<id>&samples=<n>    完整狀態＋Stage 1/2 曲線＋樣本索引
  GET /api/sample?run=<id>&i=<k>         第 k 筆 Stage 1 遮牌樣本
  GET /api/rank_sample?run=<id>&i=<k>    第 k 筆 Stage 2A 排序前後樣本
  GET /api/runs                          所有 run
  GET /healthz                           健康檢查
"""
from __future__ import annotations

import argparse
import json
import os
import re
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_LIVE_DIR = ROOT / "data" / "v9_train_live"
MAX_METRIC_POINTS = 4000
_RUN_ID_RE = re.compile(r"^[A-Za-z0-9._-]+$")


class JsonlTail:
    """增量讀 JSONL：只讀新增的位元組；檔案被換掉就從頭讀。"""

    def __init__(self, path: Path):
        self.path = path
        self.items: list = []
        self._offset = 0
        self._buf = b""
        self._ident = None

    def read(self) -> list:
        try:
            st = os.stat(self.path)
        except FileNotFoundError:
            self.items, self._offset, self._buf, self._ident = [], 0, b"", None
            return self.items
        ident = (st.st_ino, getattr(st, "st_birthtime", None) or st.st_ctime_ns)
        if ident != self._ident or st.st_size < self._offset:
            self.items, self._offset, self._buf, self._ident = [], 0, b"", ident
        if st.st_size > self._offset:
            with open(self.path, "rb") as f:
                f.seek(self._offset)
                chunk = f.read()
            self._offset += len(chunk)
            lines = (self._buf + chunk).split(b"\n")
            self._buf = lines.pop()
            for ln in lines:
                ln = ln.strip()
                if ln:
                    try:
                        self.items.append(json.loads(ln.decode("utf-8")))
                    except ValueError:
                        pass
        return self.items


class Store:
    def __init__(self, live_dir: Path):
        self.live_dir = Path(live_dir)
        self.lock = threading.Lock()
        self.runs: dict[str, dict] = {}

    def run_ids(self) -> list[str]:
        if not self.live_dir.is_dir():
            return []
        out = [p.name for p in self.live_dir.iterdir() if p.is_dir() and (p / "status.json").exists()]
        return sorted(out, key=lambda r: (self.live_dir / r / "status.json").stat().st_mtime, reverse=True)

    def latest(self) -> str | None:
        f = self.live_dir / "latest.txt"
        try:
            rid = f.read_text(encoding="utf-8").strip()
            if rid and (self.live_dir / rid).is_dir():
                return rid
        except OSError:
            pass
        ids = self.run_ids()
        return ids[0] if ids else None

    def resolve(self, run: str | None) -> str | None:
        if not run:
            return self.latest()
        if not _RUN_ID_RE.match(run) or run in (".", "..") or not (self.live_dir / run).is_dir():
            return None
        return run

    def _run(self, rid: str) -> dict:
        r = self.runs.get(rid)
        if r is None:
            d = self.live_dir / rid
            r = {
                "metrics": JsonlTail(d / "metrics.jsonl"),
                "samples": JsonlTail(d / "samples.jsonl"),
                "epochs": JsonlTail(d / "epochs.jsonl"),
                "stage2_metrics": JsonlTail(d / "stage2_metrics.jsonl"),
                "rank_samples": JsonlTail(d / "rank_samples.jsonl"),
                "status": {},
                "status_mtime": None,
            }
            self.runs[rid] = r
        return r

    def _status(self, rid: str, r: dict) -> dict:
        f = self.live_dir / rid / "status.json"
        try:
            mt = f.stat().st_mtime_ns
        except FileNotFoundError:
            return r["status"]
        if mt != r["status_mtime"]:
            try:
                r["status"] = json.loads(f.read_bytes().decode("utf-8"))
                r["status_mtime"] = mt
            except (ValueError, OSError):
                pass
        return r["status"]

    @staticmethod
    def _downsample(arr: list) -> list:
        if len(arr) <= MAX_METRIC_POINTS:
            return list(arr)
        stride = len(arr) / MAX_METRIC_POINTS
        return [arr[int(i * stride)] for i in range(MAX_METRIC_POINTS - 1)] + [arr[-1]]

    def state(self, rid: str, n_samples: int) -> dict:
        with self.lock:
            r = self._run(rid)
            status = self._status(rid, r)
            metrics = self._downsample(r["metrics"].read())
            s2_metrics = self._downsample(r["stage2_metrics"].read())
            samples = r["samples"].read()
            rank_samples = r["rank_samples"].read()
            epochs = r["epochs"].read()

            s_index = [{"i": i, "epoch": s.get("epoch"), "step": s.get("step"), "global_step": s.get("global_step")} for i, s in enumerate(samples)]
            s_tail = samples[-n_samples:] if n_samples > 0 else []
            s_base = len(samples) - len(s_tail)

            rk_index = [{"i": i, "step": s.get("step"), "image_id": s.get("image_id"), "alpha": s.get("alpha")} for i, s in enumerate(rank_samples)]
            rk_tail = rank_samples[-min(n_samples, 30):] if n_samples > 0 else []
            rk_base = len(rank_samples) - len(rk_tail)

            return {
                "run_id": rid,
                "latest": self.latest(),
                "runs": self.run_ids(),
                "server_time": time.time(),
                "status": status,
                "metrics": metrics,
                "stage2_metrics": s2_metrics,
                "epochs": list(epochs),
                "samples": [dict(s, i=s_base + k) for k, s in enumerate(s_tail)],
                "sample_index": s_index,
                "rank_samples": [dict(s, i=rk_base + k) for k, s in enumerate(rk_tail)],
                "rank_sample_index": rk_index,
            }

    def sample(self, rid: str, i: int):
        with self.lock:
            items = self._run(rid)["samples"].read()
            if 0 <= i < len(items):
                return dict(items[i], i=i)
        return None

    def rank_sample(self, rid: str, i: int):
        with self.lock:
            items = self._run(rid)["rank_samples"].read()
            if 0 <= i < len(items):
                return dict(items[i], i=i)
        return None


def make_handler(store: Store):
    class Handler(BaseHTTPRequestHandler):
        server_version = "MochiV9Monitor/1.0"

        def log_message(self, fmt, *args):
            pass

        def _send(self, code: int, body: bytes, ctype: str):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _json(self, obj, code: int = 200):
            self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

        def do_GET(self):
            u = urlparse(self.path)
            q = parse_qs(u.query)
            run = (q.get("run") or [None])[0]
            try:
                if u.path in ("/", "/index.html"):
                    self._send(200, PAGE.encode("utf-8"), "text/html; charset=utf-8")
                elif u.path == "/api/state":
                    rid = store.resolve(run)
                    if rid is None:
                        self._json({
                            "run_id": None, "latest": None, "runs": store.run_ids(),
                            "status": {}, "metrics": [], "stage2_metrics": [], "epochs": [],
                            "samples": [], "sample_index": [], "rank_samples": [], "rank_sample_index": [],
                            "server_time": time.time(),
                            "note": f"在 {store.live_dir} 還沒有 V9 訓練紀錄",
                        })
                        return
                    try:
                        n = int((q.get("samples") or ["40"])[0])
                    except ValueError:
                        self._json({"error": "invalid samples parameter"}, 400)
                        return
                    self._json(store.state(rid, max(0, min(n, 2000))))
                elif u.path == "/api/sample":
                    rid = store.resolve(run)
                    try:
                        idx = int((q.get("i") or ["-1"])[0])
                    except ValueError:
                        self._json({"error": "invalid i parameter"}, 400)
                        return
                    rec = store.sample(rid, idx) if rid else None
                    self._json(rec if rec is not None else {"error": "not found"}, 200 if rec is not None else 404)
                elif u.path == "/api/rank_sample":
                    rid = store.resolve(run)
                    try:
                        idx = int((q.get("i") or ["-1"])[0])
                    except ValueError:
                        self._json({"error": "invalid i parameter"}, 400)
                        return
                    rec = store.rank_sample(rid, idx) if rid else None
                    self._json(rec if rec is not None else {"error": "not found"}, 200 if rec is not None else 404)
                elif u.path == "/api/runs":
                    self._json({"latest": store.latest(), "runs": store.run_ids()})
                elif u.path == "/healthz":
                    self._json({"ok": True, "version": "v9"})
                else:
                    self._send(404, b"not found", "text/plain; charset=utf-8")
            except (BrokenPipeError, ConnectionResetError):
                pass

    return Handler


def detect_torch_pythons() -> list[str]:
    r"""依序回傳所有存在的候選 Python（專案 .venv -> sibling waifu-score\.venv -> ComfyUI python_embeded），供 bat 逐一測 torch。"""
    candidates: list[Path] = [
        ROOT / ".venv" / "Scripts" / "python.exe",
        ROOT.parent / "waifu-score" / ".venv" / "Scripts" / "python.exe",
    ]
    cfg_path = ROOT / "config.json"
    if cfg_path.is_file():
        try:
            cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
            d = (cfg.get("comfy") or {}).get("checkpointDir") or ""
            if d:
                p = Path(d)
                for anc in (p, *p.parents):
                    candidates.append(anc / "python_embeded" / "python.exe")
        except (OSError, ValueError):
            pass
    seen: set[str] = set()
    found: list[str] = []
    for cand in candidates:
        if cand.is_file():
            s = str(cand)
            if s not in seen:
                seen.add(s)
                found.append(s)
    return found


def detect_torch_python() -> str:
    cands = detect_torch_pythons()
    return cands[0] if cands else ""


def main(argv=None):
    ap = argparse.ArgumentParser(description="墨池 V9 訓練現場監控網頁")
    ap.add_argument("--port", type=int, default=8799)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--live-dir", type=Path, default=DEFAULT_LIVE_DIR)
    ap.add_argument("--open", action="store_true", help="啟動後自動用瀏覽器開啟監控網頁")
    ap.add_argument("--detect-py", action="store_true", help="逐行印出自動偵測到的候選 python.exe 路徑後離開")
    args = ap.parse_args(argv)
    if args.detect_py:
        for p in detect_torch_pythons():
            print(p)
        return
    live_dir = args.live_dir if args.live_dir.is_absolute() else (Path.cwd() / args.live_dir)
    url = f"http://{args.host}:{args.port}/"
    store = Store(live_dir)
    try:
        httpd = ThreadingHTTPServer((args.host, args.port), make_handler(store))
    except OSError:
        print(f"[v9-monitor] {url} 已在執行中", flush=True)
        if args.open:
            webbrowser.open(url)
        return
    httpd.daemon_threads = True
    print(f"[v9-monitor] {url}  (live-dir: {live_dir})", flush=True)
    if args.open:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


PAGE = r"""<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>墨池 V9 · 兩階段訓練現場</title>
<style>
:root{
  --ink-0:#07090c; --ink-1:#0d1117; --ink-2:#131922; --ink-3:#1a2230; --ink-4:#243043;
  --line:rgba(178,196,224,.10); --line-2:rgba(178,196,224,.18);
  --paper:#e9e4d8; --paper-2:#b9b4a8; --mute:#7d8796; --mute-2:#5a6474;
  --seal:#d9483b; --seal-glow:rgba(217,72,59,.35); --gold:#d8b46a; --gold-glow:rgba(216,180,106,.28);
  --anchor:#5b8def; --draft:#36c5c0; --decoy:#f0914a; --target:#a47bf2;
  --hit:#4cc97f; --miss:#e06464;
  --serif:"Noto Serif TC","Source Han Serif TC","Songti TC","PMingLiU",serif;
  --sans:"Noto Sans TC","Microsoft JhengHei","PingFang TC",system-ui,sans-serif;
  --mono:"JetBrains Mono","Cascadia Mono","Consolas",ui-monospace,monospace;
}
*{box-sizing:border-box}
html,body{margin:0;background:var(--ink-0);color:var(--paper);font:14px/1.55 var(--sans)}
body{
  min-height:100vh;
  background:
    radial-gradient(1200px 600px at 10% -10%, rgba(216,180,106,.09), transparent 60%),
    radial-gradient(900px 500px at 95% 5%, rgba(54,197,192,.09), transparent 60%),
    radial-gradient(1000px 700px at 50% 115%, rgba(164,123,242,.08), transparent 60%),
    var(--ink-0);
}
a{color:var(--gold)}
.wrap{max-width:1580px;margin:0 auto;padding:18px 22px 44px}
header{display:flex;align-items:center;gap:16px;margin-bottom:14px;flex-wrap:wrap}
.seal{width:44px;height:44px;border-radius:8px;background:linear-gradient(135deg,var(--seal),#a92f26);color:#fff4ea;display:grid;place-items:center;
  font:700 22px/1 var(--serif);box-shadow:0 0 0 1px rgba(255,255,255,.12) inset,0 6px 24px var(--seal-glow);transform:rotate(-3deg)}
h1{font:600 22px/1.2 var(--serif);letter-spacing:.06em;margin:0}
h1 .ver{display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;font:600 11.5px var(--mono);vertical-align:3px;
  color:var(--gold);background:rgba(216,180,106,.13);border:1px solid rgba(216,180,106,.45);letter-spacing:.04em}
h1 small{display:block;font:12px/1.4 var(--sans);color:var(--mute);letter-spacing:.02em;margin-top:3px}
.hdr-right{margin-left:auto;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
select,button,.toggle{background:var(--ink-2);color:var(--paper);border:1px solid var(--line-2);border-radius:8px;padding:6px 10px;font:13px var(--sans)}
button{cursor:pointer}
button:hover,select:hover{border-color:rgba(216,180,106,.5)}
button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
.toggle{display:inline-flex;align-items:center;gap:6px;cursor:pointer;user-select:none}
.toggle input{accent-color:var(--gold)}
.conn{width:8px;height:8px;border-radius:50%;background:var(--mute-2);display:inline-block}
.conn.ok{background:var(--hit);box-shadow:0 0 8px var(--hit)}
.conn.bad{background:var(--miss);box-shadow:0 0 8px var(--miss)}

/* V9 6-Step Pipeline Stepper */
.stepper{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;margin-bottom:14px}
@media (max-width:1100px){.stepper{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (max-width:640px){.stepper{grid-template-columns:repeat(2,minmax(0,1fr))}}
.step-node{background:var(--ink-2);border:1px solid var(--line);border-radius:12px;padding:9px 11px;display:flex;align-items:center;gap:10px;position:relative;transition:border-color .3s,background .3s}
.step-node .num{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font:700 12px var(--mono);flex:none;
  background:var(--ink-4);color:var(--mute);border:1px solid var(--line-2)}
.step-node .meta{min-width:0}
.step-node .title{font:600 12.5px var(--serif);letter-spacing:.05em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.step-node .st{font:11px var(--mono);color:var(--mute)}
.step-node.done{border-color:rgba(76,201,127,.45);background:linear-gradient(180deg,rgba(76,201,127,.09),rgba(19,25,34,.85))}
.step-node.done .num{background:rgba(76,201,127,.2);color:var(--hit);border-color:rgba(76,201,127,.6)}
.step-node.done .st{color:var(--hit)}
.step-node.running{border-color:rgba(216,180,106,.7);background:linear-gradient(180deg,rgba(216,180,106,.13),rgba(19,25,34,.9));box-shadow:0 0 18px rgba(216,180,106,.14)}
.step-node.running .num{background:rgba(216,180,106,.24);color:var(--gold);border-color:var(--gold);animation:pulse 1.6s ease-in-out infinite}
.step-node.running .st{color:var(--gold)}
.step-node.skipped{opacity:.52;border-style:dashed}
.step-node.error{border-color:rgba(224,100,100,.6);background:rgba(224,100,100,.08)}
.step-node.error .num{color:var(--miss);border-color:var(--miss)}

.card{background:linear-gradient(180deg,rgba(26,34,48,.74),rgba(15,20,28,.88));border:1px solid var(--line);border-radius:14px;
  padding:14px 16px;box-shadow:0 10px 40px rgba(0,0,0,.35)}
.card h2{font:600 15px/1.3 var(--serif);letter-spacing:.08em;margin:0 0 10px;display:flex;align-items:center;gap:8px;color:var(--paper)}
.card h2 .sub{font:12px var(--sans);color:var(--mute);letter-spacing:0;margin-left:auto}
.grid{display:grid;gap:14px}
.g-top{grid-template-columns:auto 1fr 1.25fr;align-items:stretch}
.g-v9{grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);margin-top:14px}
.g-mid{grid-template-columns:minmax(0,1.65fr) minmax(0,1fr);margin-top:14px}
.g-bot{grid-template-columns:minmax(0,1.65fr) minmax(0,1fr);margin-top:14px}
@media (max-width:1100px){.g-top,.g-v9,.g-mid,.g-bot{grid-template-columns:1fr}}

.badge{display:inline-flex;align-items:center;gap:8px;padding:8px 14px;border-radius:999px;font:600 14px var(--serif);letter-spacing:.1em;
  border:1px solid var(--line-2);background:var(--ink-3);white-space:nowrap}
.badge .dot{width:9px;height:9px;border-radius:50%;background:currentColor;box-shadow:0 0 10px currentColor}
.st-loading{color:#9fb3d1}.st-training{color:var(--draft)}.st-evaluating{color:var(--anchor)}.st-calibrating{color:var(--gold)}
.st-done{color:var(--hit)}.st-error{color:var(--miss)}
.st-training .dot,.st-calibrating .dot{animation:pulse 1.6s ease-in-out infinite}
@keyframes pulse{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.st-training .dot,.st-calibrating .dot,.step-node.running .num{animation:none}}

.statusbox{display:flex;flex-direction:column;gap:10px;justify-content:center;min-width:225px}
.phase{color:var(--paper-2);font-size:12.5px}
.bars{display:flex;flex-direction:column;gap:11px;justify-content:center}
.bar-row .lbl{display:flex;justify-content:space-between;font-size:12.5px;color:var(--paper-2);margin-bottom:5px}
.bar-row .lbl b{font:600 13px var(--mono);color:var(--paper)}
.pbar{height:10px;border-radius:999px;background:var(--ink-4);overflow:hidden;position:relative}
.pbar>i{position:absolute;inset:0 auto 0 0;border-radius:999px;background:linear-gradient(90deg,var(--anchor),var(--draft));transition:width .5s ease}
.pbar.ep>i{background:linear-gradient(90deg,var(--seal),var(--gold))}
.pbar.s2>i{background:linear-gradient(90deg,var(--target),var(--gold))}

.chips{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.chip{background:var(--ink-2);border:1px solid var(--line);border-radius:10px;padding:7px 10px;min-width:0}
.chip .k{font-size:11.5px;color:var(--mute);letter-spacing:.04em}
.chip .v{font:600 14.5px var(--mono);color:var(--paper);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chip.light .v{display:flex;align-items:center;gap:7px}
.lamp{width:10px;height:10px;border-radius:50%;background:var(--mute-2);flex:none}
.lamp.on{background:var(--hit);box-shadow:0 0 10px var(--hit),0 0 2px #fff inset}
.lamp.off{background:var(--miss);box-shadow:0 0 10px var(--miss)}

/* V9 Release Gates bar */
.gates{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px;margin-top:14px}
.gate-card{background:var(--ink-2);border:1px solid var(--line);border-radius:11px;padding:9px 12px;display:flex;align-items:center;gap:10px}
.gate-card.ok{border-color:rgba(76,201,127,.45);background:rgba(76,201,127,.06)}
.gate-card.bad{border-color:rgba(224,100,100,.55);background:rgba(224,100,100,.08)}
.gate-card .gk{font-size:12px;color:var(--paper-2)}
.gate-card .gv{font:600 13px var(--mono);color:var(--paper)}
.gate-card .gt{font-size:11px;color:var(--mute)}

.tabs{display:flex;gap:6px;flex-wrap:wrap}
.tab{padding:4px 10px;border-radius:999px;border:1px solid var(--line-2);background:transparent;color:var(--paper-2);font-size:12.5px;cursor:pointer}
.tab.on{background:rgba(216,180,106,.15);border-color:rgba(216,180,106,.65);color:var(--gold)}
.chartbox{position:relative;height:270px;margin-top:8px}
canvas{display:block;width:100%;height:100%}
.tip{position:absolute;pointer-events:none;background:rgba(7,9,12,.94);border:1px solid var(--line-2);border-radius:8px;padding:6px 9px;
  font:12px var(--mono);color:var(--paper);white-space:nowrap;display:none;z-index:3}

/* Calibration Comparator */
.cal-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:10px}
.cal-box{background:var(--ink-2);border:1px solid var(--line);border-radius:10px;padding:8px 10px;position:relative}
.cal-box.win{border-color:rgba(76,201,127,.65);background:linear-gradient(180deg,rgba(76,201,127,.11),rgba(19,25,34,.9))}
.cal-box .cn{font:700 13px var(--mono);display:flex;align-items:center;justify-content:space-between}
.cal-box .cn .win-tag{font:600 10.5px var(--sans);padding:1px 7px;border-radius:999px;background:rgba(76,201,127,.2);color:var(--hit);border:1px solid rgba(76,201,127,.5)}
.cal-box .cv{font:600 17px var(--mono);margin-top:3px}
.cal-box .cd{font:11.5px var(--mono);color:var(--mute)}

/* Rank Diff Inspector */
.rk-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px;margin-top:10px}
@media (max-width:1000px){.rk-grid{grid-template-columns:1fr}}
.rk-col h3{font:600 13.5px var(--serif);margin:0 0 8px;display:flex;align-items:center;gap:8px;color:var(--paper-2)}
.rk-row{display:grid;grid-template-columns:26px minmax(0,1fr) 54px 56px 56px 54px;align-items:center;gap:7px;padding:5px 8px;border-radius:8px;
  background:rgba(7,9,12,.42);border:1px solid var(--line);margin-bottom:4px;font-size:12.5px}
.rk-row.hit{border-color:rgba(76,201,127,.52);background:linear-gradient(90deg,rgba(76,201,127,.12),rgba(7,9,12,.35))}
.rk-row .rk{font:600 12px var(--mono);color:var(--mute);text-align:right}
.rk-row .nm{min-width:0}
.rk-row .nm .zh{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rk-row .nm .en{display:block;font:11px var(--mono);color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.skel-pill{font:700 10px var(--mono);padding:1px 5px;border-radius:5px;background:rgba(216,180,106,.18);color:var(--gold);border:1px solid rgba(216,180,106,.5);margin-left:5px;vertical-align:1px}
.shift{font:700 11.5px var(--mono);text-align:center;border-radius:6px;padding:2px 4px}
.shift.up{color:var(--hit);background:rgba(76,201,127,.14)}
.shift.dn{color:var(--miss);background:rgba(224,100,100,.12)}
.shift.eq{color:var(--mute)}
.delta-v{font:11.5px var(--mono);text-align:right;color:var(--paper-2)}
.prob-v{font:11.5px var(--mono);text-align:right;color:var(--draft)}

.dist-row{display:grid;grid-template-columns:96px 1fr 62px;align-items:center;gap:10px;margin:7px 0;font-size:12.5px}
.dist-row .nm{color:var(--paper-2)}
.dist-row .val{font:600 12.5px var(--mono);text-align:right}
.track{height:12px;border-radius:6px;background:var(--ink-4);position:relative;overflow:visible}
.track>i{position:absolute;inset:0 auto 0 0;border-radius:6px;transition:width .5s ease}
.track>.tgt{position:absolute;top:-3px;bottom:-3px;width:2px;background:var(--paper);opacity:.55;border-radius:1px}
.split{height:16px;border-radius:6px;overflow:hidden;display:flex;position:relative;background:var(--ink-4)}
.split>i{display:block;height:100%;transition:width .5s ease}
.split>.mid{position:absolute;left:50%;top:-2px;bottom:-2px;width:2px;background:#fff;opacity:.8}
.split>.pre{position:absolute;top:0;bottom:0;width:0;border-left:2px dashed var(--gold)}
.sep{height:1px;background:var(--line);margin:12px 0}
.legend{display:flex;gap:12px;flex-wrap:wrap;font-size:11.5px;color:var(--mute)}
.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}

.live{margin-top:14px}
.live-ctl{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
.live-ctl .sp{flex:1}
.slot-tabs .tab{font-weight:600}
.live-grid{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:14px}
@media (max-width:1100px){.live-grid{grid-template-columns:1fr}}
.meta-line{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px;font-size:12.5px;color:var(--mute)}
.kind{padding:3px 10px;border-radius:6px;font:600 12.5px var(--serif);letter-spacing:.08em;background:rgba(217,72,59,.16);color:#ff9a8c;border:1px solid rgba(217,72,59,.4)}
.caps{display:flex;flex-wrap:wrap;gap:7px;margin-bottom:12px}
.cap{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:4px 11px;font-size:12.5px;background:var(--ink-3);border:1px solid var(--line-2)}
.cap .ck{color:var(--mute)}
.cap b{font-weight:600}
.cap.r-exact{border-color:rgba(91,141,239,.55)}
.cap.r-cap{border-color:rgba(216,180,106,.6)}
.cap.r-UNK{border-color:rgba(125,135,150,.5);border-style:dashed}
.flag{padding:1px 7px;border-radius:999px;font-size:11.5px;background:rgba(240,145,74,.15);color:#ffc08e;border:1px solid rgba(240,145,74,.45)}
.flag.off{background:transparent;color:var(--mute-2);border-style:dashed;text-decoration:line-through}
.zone{border-radius:12px;padding:10px 12px;margin-bottom:10px;border:1px solid}
.zone h3{margin:0 0 8px;font:600 13px var(--serif);letter-spacing:.06em;display:flex;align-items:center;gap:8px}
.zone h3 .n{font:600 12px var(--mono);opacity:.75;margin-left:auto}
.z-anchor{border-color:rgba(91,141,239,.42);background:rgba(91,141,239,.07)} .z-anchor h3{color:#9dbaff}
.z-draft{border-color:rgba(54,197,192,.42);background:rgba(54,197,192,.07)} .z-draft h3{color:#7fe3de}
.z-decoy{border-color:rgba(240,145,74,.45);background:rgba(240,145,74,.07)} .z-decoy h3{color:#ffb781}
.z-target{border-color:rgba(164,123,242,.45);background:rgba(164,123,242,.07)} .z-target h3{color:#c9adff}
.tags{display:flex;flex-wrap:wrap;gap:6px}
.t{display:inline-flex;flex-direction:column;border-radius:8px;padding:3px 8px;background:rgba(7,9,12,.45);border:1px solid var(--line-2);line-height:1.25;max-width:100%}
.t .zh{font:500 13px var(--sans);color:var(--paper)}
.t .en{font:11px var(--mono);color:var(--mute)}
.t.oov{border-style:dashed}
.t.got{border-color:var(--hit);box-shadow:0 0 0 1px rgba(76,201,127,.35) inset}
.t.got .zh::after{content:" ✓";color:var(--hit)}
.dec{display:inline-flex;align-items:center;gap:6px;border-radius:8px;padding:3px 8px;background:rgba(7,9,12,.45);border:1px solid rgba(240,145,74,.35);font-size:12.5px}
.dec s{color:var(--mute);text-decoration-color:var(--miss)}
.dec .ar{color:var(--decoy)}
.empty{color:var(--mute-2);font-size:12.5px;font-style:italic}
.preds{display:flex;flex-direction:column;gap:5px}
.pred{display:grid;grid-template-columns:26px minmax(0,1fr) 72px 120px 54px;align-items:center;gap:9px;padding:6px 9px;border-radius:9px;
  background:rgba(7,9,12,.38);border:1px solid var(--line)}
.pred.hit{border-color:rgba(76,201,127,.55);background:linear-gradient(90deg,rgba(76,201,127,.13),rgba(7,9,12,.3))}
.pred .rk{font:600 12px var(--mono);color:var(--mute);text-align:right}
.pred .nm{min-width:0}
.pred .nm .zh{font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block}
.pred .nm .en{font:11px var(--mono);color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block}
.sec{font-size:11px;padding:1px 7px;border-radius:999px;border:1px solid var(--line-2);color:var(--paper-2);text-align:center;white-space:nowrap}
.pb{height:8px;border-radius:4px;background:var(--ink-4);position:relative;overflow:hidden}
.pb>i{position:absolute;inset:0 auto 0 0;background:linear-gradient(90deg,var(--target),var(--anchor));border-radius:4px}
.pred.hit .pb>i{background:linear-gradient(90deg,#2f9e62,var(--hit))}
.pb+.pv{font:11px var(--mono);color:var(--paper-2)}
.hb{font:700 11px var(--mono);text-align:center;border-radius:6px;padding:2px 0;letter-spacing:.06em}
.hb.y{background:rgba(76,201,127,.18);color:var(--hit);border:1px solid rgba(76,201,127,.6)}
.hb.n{background:rgba(224,100,100,.08);color:#a8767a;border:1px solid rgba(224,100,100,.25)}
.score{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-bottom:10px}
.score .chip .v{font-size:17px}
.score .big{color:var(--hit)}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th,td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}
th{color:var(--mute);font-weight:500;position:sticky;top:0;background:var(--ink-2)}
td:first-child,th:first-child{text-align:left}
td{font-family:var(--mono)}
.tblwrap{overflow:auto;max-height:380px;border-radius:10px;border:1px solid var(--line)}
.up{color:var(--hit)}.dn{color:var(--miss)}
.heat{display:grid;grid-template-columns:84px repeat(5,minmax(0,1fr));gap:4px;font-size:12px}
.heat .hd{color:var(--mute);text-align:center;padding:4px 0}
.heat .rl{color:var(--paper-2);display:flex;align-items:center;font:600 11.5px var(--mono)}
.heat .c{border-radius:7px;padding:10px 0;text-align:center;font:600 12.5px var(--mono);border:1px solid rgba(255,255,255,.05);transition:background .5s}
.foot{margin-top:14px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
@media (max-width:1100px){.foot{grid-template-columns:1fr}}
.kv{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 12px;font-size:12.5px}
.kv .k{color:var(--mute);white-space:nowrap}
.kv .v{font-family:var(--mono);text-align:right;min-width:0;overflow-wrap:anywhere}
.pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11.5px;border:1px solid var(--line-2)}
.pill.ok{color:var(--hit);border-color:rgba(76,201,127,.5)}
.pill.warn{color:var(--gold);border-color:rgba(216,180,106,.5)}
.pill.bad{color:var(--miss);border-color:rgba(224,100,100,.5)}
.note{color:var(--mute);font-size:12px}
.err{white-space:pre-wrap;font:11.5px var(--mono);color:#ffb3ad;background:rgba(224,100,100,.08);border:1px solid rgba(224,100,100,.3);border-radius:8px;padding:8px;max-height:220px;overflow:auto}
.sec-title{display:flex;align-items:center;gap:10px;margin:20px 0 8px;color:var(--gold);font:600 13px var(--serif);letter-spacing:.12em}
.sec-title::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,rgba(216,180,106,.35),transparent)}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="seal" aria-hidden="true">墨</div>
    <h1>墨池 V9 · 兩階段訓練現場<span class="ver" id="verPill">NPZ v7</span><small id="sub">等待 V9 訓練紀錄…</small></h1>
    <div class="hdr-right">
      <span class="conn" id="conn" title="連線狀態"></span>
      <label class="toggle" title="每 1.5 秒自動更新"><input type="checkbox" id="auto" checked> 自動更新</label>
      <select id="runSel" aria-label="選擇訓練"></select>
    </div>
  </header>

  <!-- V9 六步管線進度條 -->
  <section class="stepper" id="stepper" aria-label="V9 訓練管線"></section>

  <!-- 頂部狀態、雙階段進度條、關鍵指標 -->
  <section class="grid g-top">
    <div class="card statusbox">
      <span class="badge st-loading" id="badge"><span class="dot"></span><span id="badgeTxt">初始化</span></span>
      <div class="phase" id="phase">—</div>
    </div>
    <div class="card bars">
      <div class="bar-row"><div class="lbl"><span id="bar1Lbl">Stage 1 · Epoch</span><b id="epTxt">0 / 0</b></div><div class="pbar ep"><i id="epBar" style="width:0"></i></div></div>
      <div class="bar-row"><div class="lbl"><span id="bar2Lbl">Stage 1 · Step（本輪）</span><b id="stTxt">0 / 0</b></div><div class="pbar" id="bar2Wrap"><i id="stBar" style="width:0"></i></div></div>
    </div>
    <div class="card chips">
      <div class="chip"><div class="k">GPU</div><div class="v" id="cGpu">—</div></div>
      <div class="chip"><div class="k">Teacher 誤差</div><div class="v" id="cParity">—</div></div>
      <div class="chip"><div class="k">連續校準勝出</div><div class="v" id="cCal">—</div></div>
      <div class="chip"><div class="k">速度 / VRAM</div><div class="v" id="cSpeed">—</div></div>
      <div class="chip"><div class="k">ETA / 耗時</div><div class="v" id="cEta">—</div></div>
      <div class="chip light"><div class="k">50/50 或 V9 門檻</div><div class="v"><span class="lamp" id="lamp"></span><span id="cAssert">—</span></div></div>
    </div>
  </section>

  <!-- V9 放行門檻紅綠燈 -->
  <section class="gates" id="gatesBox" style="display:none"></section>

  <!-- ==================== V9 STAGE 2 專屬觀測區 ==================== -->
  <div class="sec-title">V9 STAGE 1.5 &amp; STAGE 2 · 凍結主幹連續校準與輕重排序頭</div>
  <section class="grid g-v9">
    <div class="card">
      <h2>Stage 2 即時曲線（2A 排序頭 ／ 2B Pair 蒸餾）<span class="sub" id="s2ChartSub"></span></h2>
      <div class="tabs" id="s2ChartTabs"></div>
      <div class="chartbox"><canvas id="s2Chart"></canvas><div class="tip" id="s2Tip"></div></div>
    </div>
    <div class="card">
      <h2>Stage 1.5 連續校準比武（C0 vs C1 vs C2）<span class="sub" id="calSub">9 個深度／角色分桶</span></h2>
      <div class="cal-summary" id="calSummary"></div>
      <div class="tblwrap" style="max-height:230px" id="calTable"><div class="empty" style="padding:10px">Stage 1.5 完成後顯示 9 個分桶 NLL 與 Mass 對比。</div></div>
    </div>
  </section>

  <!-- Stage 2A 排序前後透視 -->
  <section class="card live">
    <h2>Stage 2A 排序前後透視：機率 probs 不變，骨架往上浮？<span class="sub" id="rkSub"></span></h2>
    <div class="live-ctl">
      <label class="toggle"><input type="checkbox" id="rkFollow" checked> 跟隨最新</label>
      <select id="rkSel" aria-label="Stage 2A 快照"></select>
      <span class="note">左欄＝凍結主幹原排序（scores）；右欄＝加上 Salience Rank 殘差（scores + δ），綠色 ↑ 表示骨架浮出、機率完全不動。</span>
    </div>
    <div id="rkBody"><div class="empty">還沒有 Stage 2A 排序快照（進入 Stage 2A 後自動出現）。</div></div>
  </section>

  <!-- ==================== STAGE 1 主幹觀測區（沿用 V8a 精華） ==================== -->
  <div class="sec-title">STAGE 1 · 4 層 6 專家主幹訓練（若為 --stage2-only 則沿用凍結基底）</div>
  <section class="grid g-mid">
    <div class="card">
      <h2>Stage 1 Loss 與學習率<span class="sub" id="chartSub"></span></h2>
      <div class="tabs" id="chartTabs"></div>
      <div class="chartbox"><canvas id="chart"></canvas><div class="tip" id="tip"></div></div>
    </div>
    <div class="card">
      <h2>條件分布即時監控<span class="sub" id="distSub"></span></h2>
      <div id="dist"></div>
      <div class="sep"></div>
      <h2 style="font-size:13.5px">上限分級 50/50 權重<span class="sub">R=c ｜ R&lt;c</span></h2>
      <div id="capSplit"></div>
      <div class="legend" style="margin-top:8px"><span><i style="background:var(--gold)"></i>R = c</span><span><i style="background:var(--anchor)"></i>R &lt; c</span><span><i style="border-left:2px dashed var(--gold);width:0;border-radius:0"></i>正規化前</span><span>白線＝50%</span></div>
    </div>
  </section>

  <section class="card live" id="s1SampleCard">
    <h2>Stage 1 現場透視：主幹怎麼遮牌、怎麼猜？<span class="sub" id="liveSub"></span></h2>
    <div class="live-ctl">
      <label class="toggle"><input type="checkbox" id="follow" checked> 跟隨最新</label>
      <select id="epSel" aria-label="Epoch"></select>
      <select id="stepSel" aria-label="Step"></select>
      <span class="sp"></span>
      <div class="tabs slot-tabs" id="slotTabs"></div>
    </div>
    <div id="liveBody"><div class="empty">還沒有 Stage 1 樣本快照（完整訓練時每 --sample-every step 抽 3 張；--stage2-only 會略過）。</div></div>
  </section>

  <section class="grid g-bot">
    <div class="card">
      <h2>Stage 1 Epoch 成長表（Cal 驗證集）<span class="sub">真值條件；盲測＝全 UNK；上限＝cap 條件</span></h2>
      <div class="tblwrap" id="epTable"><div class="empty" style="padding:10px">完整訓練第一輪結束後出現。</div></div>
    </div>
    <div class="card">
      <h2>q_cond_gate（6 花色 × 5 條件）<span class="sub" id="gateSub"></span></h2>
      <div id="gate"><div class="empty">完整訓練第一輪結束後出現。</div></div>
      <div class="note" style="margin-top:8px">每格是該查詢槽對該條件向量的閘門權重（初始 1.0）；越亮代表這個花色相對越看重該條件。</div>
    </div>
  </section>

  <section class="foot">
    <div class="card"><h2>資料切分與 V9 設定</h2><div id="splitBox" class="kv"></div></div>
    <div class="card"><h2>聯合樣本表（Train）<span class="sub">flag=X ∧ cap≤X</span></h2><div id="jointBox"></div></div>
    <div class="card"><h2>階段耗時與稀少格／錯誤</h2><div id="rareBox"></div></div>
  </section>
</div>

<script>
"use strict";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const pct = (x, d = 1) => (x == null || isNaN(x)) ? "—" : (100 * x).toFixed(d) + "%";
const num = (x, d = 2) => (x == null || isNaN(x)) ? "—" : Number(x).toFixed(d);

const S = {
  run: null, data: null,
  follow: true, selIdx: null, slot: 0, lastSig: "", sampleId: 0,
  rkFollow: true, rkIdx: null, rkLastSig: "", rkSampleId: 0,
  chartKey: "loss_total", hover: null,
  s2ChartKey: "skel_top10", s2Hover: null,
  cache: new Map(), rkCache: new Map(),
  pollId: 0, polling: false,
};

const STATE_TXT = { loading: "初始化／載入", training: "訓練中", evaluating: "評估／匯出中", calibrating: "連續校準中", done: "完成", error: "錯誤", gate_failed: "門檻未過" };
const STAGE_META = [
  ["prep", "1. 資料與安全過濾"],
  ["stage1", "2. Stage 1 主幹"],
  ["cal", "3. Stage 1.5 校準"],
  ["stage2a", "4. Stage 2A 排序頭"],
  ["stage2b", "5. Stage 2B Pair"],
  ["export", "6. 匯出 v7 驗收"],
];
const STAGE_ST_ZH = { pending: "等待中", running: "執行中…", done: "完成 ✓", skipped: "已略過", error: "錯誤" };
const CHARTS = [
  ["loss_total", "總 Loss"], ["loss_bce", "BCE"], ["loss_list", "Listwise"], ["loss_compat", "Era Compat"], ["lr", "學習率"], ["img_per_sec", "速度 img/s"],
];
const S2_CHARTS = [
  ["skel_top10", "2A 骨架 Top-10 (前後)"],
  ["loss_2a", "2A Salience Loss"],
  ["mean_abs_delta", "2A 平均 |δ|"],
  ["pair_mae", "2B Pair MAE (vs 0)"],
  ["s2_speed", "Stage 2 速度 img/s"],
];
const BKT_ZH = {
  empty: "空池 (0)", anc1: "單釘 (1-Anc)", anc3: "三釘 (3-Anc)", short: "短手 (4-12)",
  mid: "中手 (13-22)", dense: "長手 (23+)", draft: "釘+草稿", noise: "含干擾詞", oov: "含 OOV",
};
const GATE_ZH = {
  npz_under_32mib: "模型體積", teacher_parity: "凍結 Teacher 誤差", cal_improved: "連續校準勝出 C0",
  test_cal_non_regression: "Test 連續校準無退步", v7_load_smoke: "v7 推論載入實測",
  skel_lift: "骨架 Top-10 提升", test_skel_lift: "Test 骨架提升＆R@20",
  pair_beats_zero: "Pair 贏過零基準", test_pair_beats_zero: "Test Pair 贏過零基準",
};
const SEC_ZH = { subject: "主體", feature: "特徵", clothing: "服裝", pose: "姿勢", env: "場景", quality: "畫質", oov: "唯讀" };
const KIND_ZH = { empty_pool: "空池起手（全草稿）", anchor_draft: "釘牌＋草稿長鏈", cap: "上限分級", natural: "一般遮牌" };
const RN_ZH = { general: "全年齡", sensitive: "敏感", questionable: "擦邊", explicit: "色情", UNK: "未知" };
const HEAT_ZH = { activity: "活動", tease: "誘惑", flash: "走光", sex: "性愛", none: "無" };

function fmtDur(s) {
  if (s == null || !isFinite(s)) return "—";
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : (m ? `${m}m ${String(r).padStart(2, "0")}s` : `${r}s`);
}
function fmtVal(k, v) {
  if (v == null || isNaN(v)) return "—";
  if (k === "lr") return Number(v).toExponential(2);
  if (k === "img_per_sec" || k === "s2_speed") return Math.round(v).toLocaleString();
  if (k === "skel_top10") return (100 * Number(v)).toFixed(1) + "%";
  if (k === "loss_compat" || k === "pair_mae" || k === "mean_abs_delta") return Number(v).toFixed(4);
  return Number(v).toFixed(3);
}

// ------------------------------------------------------------ polling
async function poll(force = false) {
  if (!force && (S.polling || !$("#auto").checked)) return;
  const id = ++S.pollId;
  S.polling = true;
  try {
    const q = new URLSearchParams({ samples: "40" });
    if (S.run) q.set("run", S.run);
    const r = await fetch("/api/state?" + q, { cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    if (id !== S.pollId) return;
    if (S.data?.run_id !== d.run_id || S.data?.status?.started_at !== d.status?.started_at) resetSamples();
    S.data = d;
    render(d);
    $("#conn").className = "conn ok";
    $("#conn").title = `最後更新 ${new Date().toLocaleTimeString()}`;
  } catch (e) {
    if (id !== S.pollId) return;
    $("#conn").className = "conn bad";
    $("#conn").title = `更新失敗：${e.message}`;
  } finally {
    if (id === S.pollId) S.polling = false;
  }
}
function resetSamples() {
  S.sampleId++; S.rkSampleId++;
  S.cache.clear(); S.rkCache.clear();
  S.selIdx = null; S.lastSig = "";
  S.rkIdx = null; S.rkLastSig = "";
  $("#epSel").replaceChildren(); $("#stepSel").replaceChildren(); $("#rkSel").replaceChildren();
  delete $("#epSel").dataset.sig; delete $("#stepSel").dataset.sig; delete $("#rkSel").dataset.sig;
  $("#slotTabs").replaceChildren();
  $("#liveSub").textContent = ""; $("#rkSub").textContent = "";
}
setInterval(() => poll(), 1500);
$("#auto").addEventListener("change", () => poll(true));
$("#runSel").addEventListener("change", (e) => { S.run = e.target.value || null; resetSamples(); poll(true); });

function render(d) {
  renderRuns(d);
  const st = d.status || {};
  renderStepper(st, d);
  renderOverview(d, st);
  renderGates(st);
  renderS2ChartTabs();
  drawS2Chart();
  renderCal(st);
  renderRankControls(d);
  renderChartTabs();
  drawChart();
  renderDist(d.metrics || []);
  renderSampleControls(d);
  const runKey = `${d.run_id ?? ""}:${st.started_at ?? ""}`;
  renderEpochs(d.epochs || [], runKey);
  renderGate(d.epochs || [], runKey);
  renderFoot(st);
}

function renderRuns(d) {
  const sel = $("#runSel");
  const runs = d.runs || [];
  const sig = JSON.stringify([runs, d.latest, S.run]);
  if (sel.dataset.sig === sig) return;
  sel.dataset.sig = sig;
  sel.innerHTML = runs.length
    ? `<option value="" ${S.run ? "" : "selected"}>跟隨最新</option>` + runs.map((r) => `<option value="${esc(r)}" ${r === S.run ? "selected" : ""}>${esc(r)}${r === d.latest ? "（最新）" : ""}</option>`).join("")
    : `<option value="">（沒有訓練紀錄）</option>`;
}

// ------------------------------------------------------------ stepper
function inferStages(st, d) {
  if (st.stages) return st.stages;
  // Stage 1 由 v8.main() 寫 status.json 時尚未寫入 stages，自動推論讓進度條連貫
  const hasM = (d.metrics || []).length > 0;
  const s = { prep: "pending", stage1: "pending", cal: "pending", stage2a: "pending", stage2b: "skipped", export: "pending" };
  if (st.state === "loading") { s.prep = "running"; }
  else if (st.state === "training" || st.state === "evaluating" || hasM) { s.prep = "done"; s.stage1 = "running"; }
  else if (st.state === "error") { s.stage1 = "error"; }
  return s;
}
function renderStepper(st, d) {
  const stages = inferStages(st, d);
  $("#stepper").innerHTML = STAGE_META.map(([k, title], idx) => {
    const v = stages[k] || "pending";
    const ico = v === "done" ? "✓" : v === "skipped" ? "–" : v === "error" ? "!" : (idx + 1);
    return `<div class="step-node ${esc(v)}"><div class="num">${ico}</div><div class="meta"><div class="title">${esc(title)}</div><div class="st">${esc(STAGE_ST_ZH[v] || v)}</div></div></div>`;
  }).join("");
}

// ------------------------------------------------------------ overview
function renderOverview(d, st) {
  const state = st.state || "loading";
  const stale = d.run_id && st.updated_at && !["done", "error", "gate_failed"].includes(state) && d.server_time - st.updated_at > 300;
  $("#badge").className = "badge st-" + (state === "gate_failed" ? "error" : state);
  $("#badgeTxt").textContent = stale ? "超過 5 分鐘未更新" : (STATE_TXT[state] || state);
  const modeTag = st.stage2_only ? "（Stage 2 快訓）" : "";
  $("#phase").textContent = (st.phase ? "階段：" + st.phase : "—") + (st.dry_run ? "　（試跑）" : "") + modeTag;
  $("#sub").textContent = d.run_id ? `${d.run_id}　·　${st.gpu || ""}` : (d.note || "等待 V9 訓練紀錄…");
  $("#verPill").textContent = st.arch_version ? `NPZ v${st.arch_version}` : "NPZ v7";

  const s2m = d.stage2_metrics || [];
  const inStage2 = Boolean(st.stage2_total || s2m.length || st.stage2_only);
  const ep = st.epoch || 0, eps = st.epochs || 0, stp = st.step || 0, spe = st.steps_per_epoch || 0;
  const gs = st.global_step || 0, tot = st.total_steps || 0;
  if (inStage2 && (st.stage2_total || st.stage2_only)) {
    const stages = inferStages(st, d);
    const activeCount = Object.values(stages).filter((v) => v !== "skipped").length || 1;
    const doneCount = Object.values(stages).filter((v) => v === "done").length;
    $("#bar1Lbl").textContent = "V9 整體管線進度";
    $("#epTxt").textContent = `${doneCount} / ${activeCount} 階段`;
    $("#epBar").style.width = Math.min(100, (100 * doneCount) / activeCount) + "%";
    const s2s = st.stage2_step || (s2m.at(-1)?.step || 0);
    const s2t = st.stage2_total || (s2m.at(-1)?.total_steps || 0);
    $("#bar2Lbl").textContent = s2m.at(-1)?.stage === "2B" ? "Stage 2B · Pair 蒸餾 Step" : "Stage 2A · 排序頭 Step";
    $("#bar2Wrap").className = "pbar s2";
    $("#stTxt").textContent = s2t ? `${s2s.toLocaleString()} / ${s2t.toLocaleString()}` : (state === "done" ? "完成" : "—");
    $("#stBar").style.width = (s2t ? Math.min(100, (100 * s2s) / s2t) : (state === "done" ? 100 : 0)) + "%";
  } else {
    $("#bar1Lbl").textContent = "Stage 1 · Epoch";
    $("#epTxt").textContent = `${ep} / ${eps}`;
    $("#epBar").style.width = (tot ? Math.min(100, (100 * gs) / tot) : (state === "done" ? 100 : 0)) + "%";
    $("#bar2Lbl").textContent = "Stage 1 · Step（本輪）";
    $("#bar2Wrap").className = "pbar";
    $("#stTxt").textContent = `${stp.toLocaleString()} / ${spe.toLocaleString()}`;
    $("#stBar").style.width = (spe ? Math.min(100, (100 * stp) / spe) : 0) + "%";
  }

  const m = (d.metrics || []).at(-1) || {};
  const m2 = s2m.at(-1) || {};
  $("#cGpu").textContent = (st.gpu || "—").replace(/^NVIDIA\s+(GeForce\s+)?/, "");
  $("#cGpu").title = st.gpu || "";
  $("#cParity").textContent = st.teacher_parity_err != null ? Number(st.teacher_parity_err).toExponential(1) : "—";
  $("#cParity").style.color = st.teacher_parity_err != null ? (st.teacher_parity_err <= 1e-4 ? "var(--hit)" : "var(--gold)") : "";
  $("#cCal").textContent = st.v9_cal_chosen ? st.v9_cal_chosen.toUpperCase() : "—";
  $("#cCal").style.color = st.v9_cal_chosen ? "var(--gold)" : "";

  const spd = m2.img_per_sec ?? m.img_per_sec;
  const vram = m.vram_gb != null ? ` · ${m.vram_gb.toFixed(1)}G` : "";
  $("#cSpeed").textContent = spd != null ? `${Math.round(spd).toLocaleString()}/s${vram}` : "—";

  let eta = st.eta_sec;
  if (eta != null && state !== "done" && st.updated_at) eta = eta - Math.max(0, d.server_time - st.updated_at);
  $("#cEta").textContent = state === "done" ? (st.total_secs != null ? fmtDur(st.total_secs) : "完成") : fmtDur(stale ? null : eta);

  if (st.v9_gates) {
    const gsAll = Object.values(st.v9_gates);
    const nOk = gsAll.filter((g) => g.pass).length;
    const allOk = nOk === gsAll.length;
    $("#lamp").className = "lamp " + (allOk ? "on" : "off");
    $("#cAssert").textContent = `門檻 ${nOk}/${gsAll.length}`;
  } else {
    const ca = st.cap_50_50_assert;
    const act = m.cap_50_50_actual || {};
    const vals = Object.values(act);
    const runOk = vals.length ? vals.every((v) => Math.abs(v - 0.5) < 1e-3) : null;
    const ok = ca ? (ca.passed && runOk !== false) : runOk;
    $("#lamp").className = "lamp " + (ok == null ? "" : ok ? "on" : "off");
    $("#cAssert").textContent = ok == null ? "等待中" : (ok ? "50/50 PASS" : "50/50 FAIL");
  }
}

function renderGates(st) {
  const box = $("#gatesBox");
  const g = st.v9_gates;
  if (!g || !Object.keys(g).length) { box.style.display = "none"; return; }
  box.style.display = "grid";
  box.innerHTML = Object.entries(g).map(([k, v]) => `
    <div class="gate-card ${v.pass ? "ok" : "bad"}">
      <span class="lamp ${v.pass ? "on" : "off"}"></span>
      <div>
        <div class="gk">${esc(GATE_ZH[k] || k)}</div>
        <div class="gv">${esc(v.val)}</div>
        <div class="gt">標準：${esc(v.target)}</div>
      </div>
    </div>`).join("");
}

// ------------------------------------------------------------ Stage 2 Chart
function renderS2ChartTabs() {
  const box = $("#s2ChartTabs");
  if (box.childElementCount) return;
  box.innerHTML = S2_CHARTS.map(([k, n]) => `<button class="tab ${k === S.s2ChartKey ? "on" : ""}" data-k="${k}">${n}</button>`).join("");
  box.addEventListener("click", (e) => {
    const b = e.target.closest(".tab");
    if (!b) return;
    S.s2ChartKey = b.dataset.k;
    box.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x === b));
    drawS2Chart();
  });
}
const s2cv = $("#s2Chart");
s2cv.addEventListener("mousemove", (e) => { const r = s2cv.getBoundingClientRect(); S.s2Hover = { x: e.clientX - r.left, y: e.clientY - r.top }; drawS2Chart(); });
s2cv.addEventListener("mouseleave", () => { S.s2Hover = null; $("#s2Tip").style.display = "none"; drawS2Chart(); });

function drawS2Chart() {
  const all = (S.data && S.data.stage2_metrics) || [];
  const key = S.s2ChartKey;
  const dpr = window.devicePixelRatio || 1;
  const W = s2cv.clientWidth, H = s2cv.clientHeight;
  if (W <= 0 || H <= 0) return;
  if (s2cv.width !== Math.round(W * dpr) || s2cv.height !== Math.round(H * dpr)) { s2cv.width = Math.round(W * dpr); s2cv.height = Math.round(H * dpr); }
  const g = s2cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const L = 58, R = 14, T = 14, B = 30;
  const pw = W - L - R, ph = H - T - B;
  g.font = "11px " + getComputedStyle(document.body).getPropertyValue("--mono");

  let series = [];
  if (key === "skel_top10") {
    const rows = all.filter((m) => m.stage === "2A" && m.skel_top10_after != null);
    if (rows.length) {
      series = [
        { name: "After (V9 排序頭)", col: "#4cc97f", pts: rows.map((m) => ({ x: m.step, y: m.skel_top10_after, m })) },
        { name: "Before (凍結主幹)", col: "#7d8796", dash: [4, 4], pts: rows.map((m) => ({ x: m.step, y: m.skel_top10_before, m })) },
      ];
    }
  } else if (key === "loss_2a") {
    const rows = all.filter((m) => m.stage === "2A" && m.loss != null);
    if (rows.length) series = [{ name: "2A Salience Loss", col: "#a47bf2", pts: rows.map((m) => ({ x: m.step, y: m.loss, m })) }];
  } else if (key === "mean_abs_delta") {
    const rows = all.filter((m) => m.stage === "2A" && m.mean_abs_delta != null);
    if (rows.length) series = [{ name: "平均 |δ|", col: "#d8b46a", pts: rows.map((m) => ({ x: m.step, y: m.mean_abs_delta, m })) }];
  } else if (key === "pair_mae") {
    const rows = all.filter((m) => m.stage === "2B" && m.mae_all != null);
    if (rows.length) {
      series = [
        { name: "Pair MAE", col: "#36c5c0", pts: rows.map((m) => ({ x: m.step, y: m.mae_all, m })) },
        { name: "Zero Baseline", col: "#e06464", dash: [4, 4], pts: rows.map((m) => ({ x: m.step, y: m.mae_zero, m })) },
      ];
    }
  } else if (key === "s2_speed") {
    const rows = all.filter((m) => m.img_per_sec != null);
    if (rows.length) series = [{ name: "img/s", col: "#5b8def", pts: rows.map((m, i) => ({ x: i + 1, y: m.img_per_sec, m })) }];
  }

  if (!series.length) {
    g.fillStyle = "#5a6474"; g.textAlign = "center";
    g.fillText(key === "pair_mae" ? "未開啟 Stage 2B（加 --train-pair 啟用）或等待中…" : "等待 Stage 2 指標…", W / 2, H / 2);
    $("#s2ChartSub").textContent = "";
    return;
  }
  const flatPts = series.flatMap((s) => s.pts);
  let x0 = Math.min(...flatPts.map((p) => p.x)), x1 = Math.max(...flatPts.map((p) => p.x));
  if (x1 === x0) x1 = x0 + 1;
  let y0 = Math.min(...flatPts.map((p) => p.y)), y1 = Math.max(...flatPts.map((p) => p.y));
  if (y1 - y0 < 1e-12) { y0 -= Math.abs(y0) * 0.05 + 1e-5; y1 += Math.abs(y1) * 0.05 + 1e-5; }
  const pad = (y1 - y0) * 0.1; y0 -= pad; y1 += pad;
  const X = (x) => L + ((x - x0) / (x1 - x0)) * pw, Y = (y) => T + (1 - (y - y0) / (y1 - y0)) * ph;

  g.strokeStyle = "rgba(178,196,224,.08)"; g.lineWidth = 1; g.fillStyle = "#7d8796"; g.textAlign = "right"; g.textBaseline = "middle";
  for (let i = 0; i <= 4; i++) {
    const yv = y0 + ((y1 - y0) * i) / 4, yy = Y(yv);
    g.beginPath(); g.moveTo(L, yy); g.lineTo(W - R, yy); g.stroke();
    g.fillText(fmtVal(key, yv), L - 6, yy);
  }
  g.textAlign = "center"; g.textBaseline = "top";
  for (let i = 0; i <= 4; i++) { const xv = x0 + ((x1 - x0) * i) / 4; g.fillText(Math.round(xv).toLocaleString(), X(xv), H - B + 8); }

  for (const s of series) {
    g.save();
    if (s.dash) g.setLineDash(s.dash);
    g.beginPath();
    s.pts.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y))));
    g.strokeStyle = s.col; g.lineWidth = s.dash ? 1.5 : 2.1; g.lineJoin = "round"; g.stroke();
    g.restore();
    const last = s.pts.at(-1);
    g.beginPath(); g.arc(X(last.x), Y(last.y), 3.5, 0, Math.PI * 2); g.fillStyle = s.col; g.fill();
  }

  const pMain = series[0].pts.at(-1);
  const subParts = series.map((s) => `${s.name}: ${fmtVal(key, s.pts.at(-1).y)}`);
  $("#s2ChartSub").textContent = subParts.join("　·　");

  const tip = $("#s2Tip");
  if (S.s2Hover && S.s2Hover.x >= L && S.s2Hover.x <= W - R) {
    const xv = x0 + ((S.s2Hover.x - L) / pw) * (x1 - x0);
    let bestI = 0;
    series[0].pts.forEach((p, i) => { if (Math.abs(p.x - xv) < Math.abs(series[0].pts[bestI].x - xv)) bestI = i; });
    const bp = series[0].pts[bestI];
    const xx = X(bp.x), yy = Y(bp.y);
    g.strokeStyle = "rgba(233,228,216,.35)"; g.beginPath(); g.moveTo(xx, T); g.lineTo(xx, T + ph); g.stroke();
    g.beginPath(); g.arc(xx, yy, 4.5, 0, Math.PI * 2); g.fillStyle = "#fff"; g.fill();
    tip.innerHTML = `Stage ${esc(bp.m.stage)} · step ${bp.m.step}<br>` + series.map((s) => `${esc(s.name)}: <b>${fmtVal(key, s.pts[bestI]?.y)}</b>`).join("<br>");
    tip.style.display = "block";
    tip.style.left = Math.min(W - tip.offsetWidth - 4, Math.max(4, xx + 12)) + "px";
    tip.style.top = Math.max(4, yy - 56) + "px";
  } else tip.style.display = "none";
}

// ------------------------------------------------------------ Stage 1.5 Calibration Table
function renderCal(st) {
  const cal = st.v9_cal;
  const chosen = st.v9_cal_chosen;
  if (!cal) {
    $("#calSummary").innerHTML = ["c0", "c1", "c2"].map((k) => `<div class="cal-box"><div class="cn">${k.toUpperCase()}</div><div class="cv">—</div><div class="cd">等待校準</div></div>`).join("");
    return;
  }
  const c0Nll = cal.c0?.overall_nll;
  $("#calSummary").innerHTML = ["c0", "c1", "c2"].map((k) => {
    const v = cal[k] || {};
    const win = k === chosen;
    const diff = (c0Nll != null && v.overall_nll != null && k !== "c0") ? (v.overall_nll - c0Nll) : null;
    const dStr = diff == null ? "三檔基準（V8a）" : `${diff <= 0 ? "" : "+"}${diff.toFixed(3)} vs C0`;
    return `<div class="cal-box ${win ? "win" : ""}">
      <div class="cn"><span>${k.toUpperCase()}</span>${win ? `<span class="win-tag">勝出採用</span>` : ""}</div>
      <div class="cv">${v.overall_nll != null ? v.overall_nll.toFixed(3) : "—"}</div>
      <div class="cd">${esc(dStr)}</div>
    </div>`;
  }).join("");

  const bkts = Object.keys(cal.c0?.buckets || {});
  if (!bkts.length) return;
  let h = `<table><thead><tr><th>分桶</th><th>N</th><th>C0 NLL</th><th>C1 NLL</th><th>C2 NLL</th><th>勝出 Mass</th></tr></thead><tbody>`;
  for (const b of bkts) {
    const r0 = cal.c0?.buckets?.[b] || {}, r1 = cal.c1?.buckets?.[b] || {}, r2 = cal.c2?.buckets?.[b] || {};
    const rw = cal[chosen || "c0"]?.buckets?.[b] || r0;
    const bestN = Math.min(r0.nll ?? 1e9, r1.nll ?? 1e9, r2.nll ?? 1e9);
    const cls = (x) => (x != null && Math.abs(x - bestN) < 1e-4 ? "up" : "");
    h += `<tr><td style="font-family:var(--sans)">${esc(BKT_ZH[b] || b)}</td><td>${r0.n ?? "—"}</td>` +
      `<td class="${cls(r0.nll)}">${num(r0.nll, 2)}</td><td class="${cls(r1.nll)}">${num(r1.nll, 2)}</td>` +
      `<td class="${cls(r2.nll)}">${num(r2.nll, 2)}</td><td>${rw.mass != null ? rw.mass.toFixed(3) + "x" : "—"}</td></tr>`;
  }
  $("#calTable").innerHTML = h + `</tbody></table>`;
}

// ------------------------------------------------------------ Stage 2A Rank Diff Inspector
$("#rkFollow").addEventListener("change", (e) => { S.rkFollow = e.target.checked; S.rkLastSig = ""; renderRankControls(S.data); });
$("#rkSel").addEventListener("change", () => { S.rkFollow = false; $("#rkFollow").checked = false; S.rkIdx = Number($("#rkSel").value); S.rkLastSig = ""; renderRankControls(S.data); });

async function getRankSample(d, i) {
  const hit = (d.rank_samples || []).find((s) => s.i === i);
  if (hit) return hit;
  const key = JSON.stringify([d.run_id, d.status?.started_at, i]);
  if (S.rkCache.has(key)) return S.rkCache.get(key);
  const q = new URLSearchParams({ i: String(i) }); if (d.run_id) q.set("run", d.run_id);
  const r = await fetch("/api/rank_sample?" + q, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const rec = await r.json(); S.rkCache.set(key, rec); return rec;
}

async function renderRankControls(d) {
  if (!d) return;
  const idx = d.rank_sample_index || [];
  if (!idx.length) { $("#rkBody").innerHTML = `<div class="empty">還沒有 Stage 2A 排序快照（進入 Stage 2A 後自動出現）。</div>`; return; }
  if (S.rkFollow || S.rkIdx == null || S.rkIdx >= idx.length) S.rkIdx = idx.at(-1).i;
  const cur = idx[S.rkIdx];
  const sel = $("#rkSel");
  const sigSel = idx.length + "#" + cur.i;
  if (sel.dataset.sig !== sigSel) {
    sel.dataset.sig = sigSel;
    sel.innerHTML = idx.map((x) => `<option value="${Number(x.i)}" ${x.i === cur.i ? "selected" : ""}>Step ${esc(x.step)}（#${esc(x.image_id)} · α=${esc(x.alpha)}）</option>`).join("");
  }
  $("#rkSub").textContent = `快照 ${cur.i + 1} / ${idx.length}　·　Stage 2A Step ${cur.step}　·　α = ${cur.alpha}`;
  const sig = `${d.run_id}:${cur.i}`;
  if (sig === S.rkLastSig) return;
  const id = ++S.rkSampleId;
  let rec;
  try { rec = await getRankSample(d, cur.i); }
  catch (e) { if (id === S.rkSampleId) $("#rkBody").textContent = `快照讀取失敗：${e.message}`; return; }
  if (id !== S.rkSampleId) return;
  S.rkLastSig = sig;

  const anc = (rec.anchors || []).map((t) => tagChip(t)).join("");
  const dr = (rec.drafts || []).map((t) => tagChip(t)).join("");
  const rowHtml = (p, i, showShift) => {
    const sh = p.shift ?? 0;
    const shCls = sh > 0 ? "up" : sh < 0 ? "dn" : "eq";
    const shTxt = sh > 0 ? `↑${sh}` : sh < 0 ? `↓${-sh}` : "—";
    const dStr = p.delta != null ? `${p.delta >= 0 ? "+" : ""}${Number(p.delta).toFixed(2)}` : "";
    return `<div class="rk-row ${p.hit ? "hit" : ""}">
      <span class="rk">${i + 1}</span>
      <span class="nm"><span class="zh">${esc(p.zh || p.tag)}${p.skel ? `<span class="skel-pill">骨架</span>` : ""}</span><span class="en">${esc(p.tag)}</span></span>
      <span class="prob-v" title="機率 probs 不變">${(100 * p.prob).toFixed(1)}%</span>
      <span class="delta-v" title="排序殘差 δ">${showShift ? esc(dStr) : num(p.base_score, 2)}</span>
      <span class="shift ${showShift ? shCls : "eq"}">${showShift ? shTxt : esc(SEC_ZH[p.sec] || p.sec)}</span>
      <span class="hb ${p.hit ? "y" : "n"}">${p.hit ? "HIT" : "MISS"}</span>
    </div>`;
  };
  $("#rkBody").innerHTML = `
    <div class="meta-line">
      <span>image <a href="https://danbooru.donmai.us/posts/${Number(rec.image_id)}" target="_blank" rel="noopener noreferrer">#${Number(rec.image_id)}</a></span>
      <span>Step ${rec.step}</span><span>模式 α = ${rec.alpha}</span>
    </div>
    <div class="live-grid" style="margin-bottom:6px">
      ${zone("z-anchor", "🔒", "釘牌 Anchor", (rec.anchors || []).length, anc ? `<div class="tags">${anc}</div>` : "")}
      ${zone("z-draft", "📝", "草稿 Draft", (rec.drafts || []).length, dr ? `<div class="tags">${dr}</div>` : "")}
    </div>
    <div class="rk-grid">
      <div class="rk-col">
        <h3>Before · 凍結主幹原排序（scores）</h3>
        ${(rec.before || []).map((p, i) => rowHtml(p, i, false)).join("")}
      </div>
      <div class="rk-col">
        <h3>After · 加上 V9 輕重排序頭（scores + δ）</h3>
        ${(rec.after || []).map((p, i) => rowHtml(p, i, true)).join("")}
      </div>
    </div>`;
}

// ------------------------------------------------------------ Stage 1 Chart (V8a)
function renderChartTabs() {
  const box = $("#chartTabs");
  if (box.childElementCount) return;
  box.innerHTML = CHARTS.map(([k, n]) => `<button class="tab ${k === S.chartKey ? "on" : ""}" data-k="${k}">${n}</button>`).join("");
  box.addEventListener("click", (e) => {
    const b = e.target.closest(".tab");
    if (!b) return;
    S.chartKey = b.dataset.k;
    box.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x === b));
    drawChart();
  });
}
const cv = $("#chart");
cv.addEventListener("mousemove", (e) => { const r = cv.getBoundingClientRect(); S.hover = { x: e.clientX - r.left, y: e.clientY - r.top }; drawChart(); });
cv.addEventListener("mouseleave", () => { S.hover = null; $("#tip").style.display = "none"; drawChart(); });
window.addEventListener("resize", () => { drawChart(); drawS2Chart(); });

function drawChart() {
  const ms = (S.data && S.data.metrics) || [];
  const key = S.chartKey;
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth, H = cv.clientHeight;
  if (W <= 0 || H <= 0) return;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const pts = ms.filter((m) => m[key] != null).map((m) => ({ x: m.global_step, y: m[key], m }));
  const L = 58, R = 14, T = 12, B = 30;
  const pw = W - L - R, ph = H - T - B;
  g.font = "11px " + getComputedStyle(document.body).getPropertyValue("--mono");
  if (!pts.length) {
    g.fillStyle = "#5a6474"; g.textAlign = "center";
    g.fillText((S.data?.status?.stage2_only) ? "--stage2-only 模式：直接凍結既有主幹" : "等待 Stage 1 metrics…", W / 2, H / 2);
    $("#chartSub").textContent = ""; return;
  }
  let x0 = pts[0].x, x1 = pts.at(-1).x; if (x1 === x0) x1 = x0 + 1;
  let ys = pts.map((p) => p.y), y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (y1 - y0 < 1e-12) { y0 -= Math.abs(y0) * 0.05 + 1e-9; y1 += Math.abs(y1) * 0.05 + 1e-9; }
  const pad = (y1 - y0) * 0.08; y0 -= pad; y1 += pad;
  const X = (x) => L + ((x - x0) / (x1 - x0)) * pw, Y = (y) => T + (1 - (y - y0) / (y1 - y0)) * ph;
  g.strokeStyle = "rgba(178,196,224,.08)"; g.lineWidth = 1; g.fillStyle = "#7d8796"; g.textAlign = "right"; g.textBaseline = "middle";
  for (let i = 0; i <= 4; i++) {
    const yv = y0 + ((y1 - y0) * i) / 4, yy = Y(yv);
    g.beginPath(); g.moveTo(L, yy); g.lineTo(W - R, yy); g.stroke();
    g.fillText(fmtVal(key, yv), L - 6, yy);
  }
  g.textAlign = "center"; g.textBaseline = "top";
  for (let i = 0; i <= 5; i++) { const xv = x0 + ((x1 - x0) * i) / 5; g.fillText(Math.round(xv).toLocaleString(), X(xv), H - B + 8); }
  let lastEp = pts[0].m.epoch;
  g.setLineDash([4, 4]); g.strokeStyle = "rgba(216,180,106,.35)";
  for (const p of pts) {
    if (p.m.epoch !== lastEp) {
      const xx = X(p.x); g.beginPath(); g.moveTo(xx, T); g.lineTo(xx, T + ph); g.stroke();
      g.fillStyle = "rgba(216,180,106,.8)"; g.textBaseline = "top"; g.fillText("E" + p.m.epoch, xx + 10, T + 2); lastEp = p.m.epoch;
    }
  }
  g.setLineDash([]);
  const col = key === "lr" ? "#d8b46a" : key === "img_per_sec" ? "#36c5c0" : key === "loss_compat" ? "#f0914a" : key === "loss_list" ? "#a47bf2" : "#5b8def";
  const grd = g.createLinearGradient(0, T, 0, T + ph); grd.addColorStop(0, col + "55"); grd.addColorStop(1, col + "00");
  g.beginPath(); g.moveTo(X(pts[0].x), Y(pts[0].y));
  for (const p of pts) g.lineTo(X(p.x), Y(p.y));
  g.lineTo(X(pts.at(-1).x), T + ph); g.lineTo(X(pts[0].x), T + ph); g.closePath(); g.fillStyle = grd; g.fill();
  g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y))));
  g.strokeStyle = col; g.lineWidth = 1.8; g.lineJoin = "round"; g.stroke();
  const last = pts.at(-1);
  g.beginPath(); g.arc(X(last.x), Y(last.y), 3.5, 0, Math.PI * 2); g.fillStyle = col; g.fill();
  $("#chartSub").textContent = `最新 ${fmtVal(key, last.y)}　·　step ${last.x.toLocaleString()}`;
  const tip = $("#tip");
  if (S.hover && S.hover.x >= L && S.hover.x <= W - R) {
    const xv = x0 + ((S.hover.x - L) / pw) * (x1 - x0);
    let best = pts[0]; for (const p of pts) if (Math.abs(p.x - xv) < Math.abs(best.x - xv)) best = p;
    const xx = X(best.x), yy = Y(best.y);
    g.strokeStyle = "rgba(233,228,216,.35)"; g.beginPath(); g.moveTo(xx, T); g.lineTo(xx, T + ph); g.stroke();
    g.beginPath(); g.arc(xx, yy, 4.5, 0, Math.PI * 2); g.fillStyle = "#fff"; g.fill();
    const m = best.m;
    tip.innerHTML = `E${m.epoch} · step ${m.step} (#${m.global_step})<br>${esc(CHARTS.find((c) => c[0] === key)[1])}: <b>${fmtVal(key, best.y)}</b>` +
      `<br>total ${fmtVal("loss_total", m.loss_total)} · bce ${fmtVal("loss_bce", m.loss_bce)}<br>list ${fmtVal("loss_list", m.loss_list)} · lr ${fmtVal("lr", m.lr)}`;
    tip.style.display = "block";
    tip.style.left = Math.min(W - tip.offsetWidth - 4, Math.max(4, xx + 12)) + "px";
    tip.style.top = Math.max(4, yy - 70) + "px";
  } else tip.style.display = "none";
}

function renderDist(ms) {
  const box = $("#dist"), cs = $("#capSplit");
  if (!ms.length) { box.innerHTML = `<div class="empty">${S.data?.status?.stage2_only ? "--stage2-only 沿用凍結主幹" : "等待 Stage 1 metrics…"}</div>`; cs.innerHTML = ""; return; }
  const last = ms.at(-1), recent = ms.slice(-20);
  const avg = (k) => recent.reduce((a, m) => a + ((m.branch_ratios || {})[k] || 0), 0) / recent.length;
  const hp = (S.data.status || {}).hyper || {};
  const rows = [
    ["exact", "精確 exact", "var(--anchor)", hp.p_exact],
    ["cap", "上限 cap", "var(--gold)", hp.p_cap],
    ["unk", "未知 UNK", "#7d8796", hp.p_unk],
    ["empty_pool", "空池 k_anc=0", "var(--seal)", hp.role_p != null ? hp.role_p * hp.empty_pool_p : null],
    ["draft_ratio", "草稿分割", "var(--draft)", hp.role_p],
    ["heat_flag_active", "尺度旗標", "var(--decoy)", null],
    ["heat_cap_active", "尺度上限", "var(--target)", null],
  ];
  const br = last.branch_ratios || {};
  box.innerHTML = rows.map(([k, n, c, tgt]) => {
    const v = br[k] ?? 0;
    return `<div class="dist-row" title="最近 20 筆平均 ${pct(avg(k))}"><span class="nm">${n}</span><div class="track"><i style="width:${(100 * v).toFixed(1)}%;background:${c}"></i>` +
      (tgt != null ? `<span class="tgt" style="left:calc(${(100 * tgt).toFixed(1)}% - 1px)" title="目標 ${pct(tgt)}"></span>` : "") +
      `</div><span class="val">${pct(v)}</span></div>`;
  }).join("");
  $("#distSub").textContent = `step ${last.global_step.toLocaleString()}　·　白線＝設定目標`;
  const act = last.cap_50_50_actual || {}, pre = last.cap_50_50_before_norm || {};
  const names = { sensitive: "cap≤敏感", questionable: "cap≤擦邊", explicit: "cap≤色情" };
  cs.innerHTML = Object.keys(names).map((k) => {
    const v = act[k], p = pre[k];
    if (v == null) return `<div class="dist-row"><span class="nm">${names[k]}</span><div class="split"></div><span class="val">—</span></div>`;
    return `<div class="dist-row"><span class="nm">${names[k]}</span><div class="split"><i style="width:${(100 * v).toFixed(2)}%;background:var(--gold)"></i>` +
      `<i style="width:${(100 * (1 - v)).toFixed(2)}%;background:var(--anchor)"></i><span class="mid"></span>` +
      (p != null ? `<span class="pre" style="left:${(100 * p).toFixed(2)}%" title="正規化前 R=c 佔 ${pct(p, 2)}"></span>` : "") +
      `</div><span class="val" style="color:${Math.abs(v - 0.5) < 1e-3 ? "var(--hit)" : "var(--miss)"}">${pct(v, 2)}</span></div>`;
  }).join("");
}

// ------------------------------------------------------------ Stage 1 Samples
$("#follow").addEventListener("change", (e) => { S.follow = e.target.checked; S.lastSig = ""; renderSampleControls(S.data); });
$("#epSel").addEventListener("change", () => {
  S.follow = false; $("#follow").checked = false;
  const ep = Number($("#epSel").value);
  const idx = (S.data.sample_index || []).filter((x) => x.epoch === ep);
  S.selIdx = idx.length ? idx.at(-1).i : null; S.lastSig = ""; renderSampleControls(S.data);
});
$("#stepSel").addEventListener("change", () => { S.follow = false; $("#follow").checked = false; S.selIdx = Number($("#stepSel").value); S.lastSig = ""; renderSampleControls(S.data); });

async function getSample(d, i) {
  const hit = (d.samples || []).find((s) => s.i === i);
  if (hit) return hit;
  const key = JSON.stringify([d.run_id, d.status?.started_at, i]);
  if (S.cache.has(key)) return S.cache.get(key);
  const q = new URLSearchParams({ i: String(i) }); if (d.run_id) q.set("run", d.run_id);
  const r = await fetch("/api/sample?" + q, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const rec = await r.json(); S.cache.set(key, rec); return rec;
}

async function renderSampleControls(d) {
  if (!d) return;
  const idx = d.sample_index || [];
  if (!idx.length) return;
  if (S.follow || S.selIdx == null || S.selIdx >= idx.length) S.selIdx = idx.at(-1).i;
  const cur = idx[S.selIdx];
  const eps = [...new Set(idx.map((x) => x.epoch))];
  const epSel = $("#epSel"), stSel = $("#stepSel");
  const epSig = eps.join(",") + "#" + cur.epoch;
  if (epSel.dataset.sig !== epSig) { epSel.dataset.sig = epSig; epSel.innerHTML = eps.map((e) => `<option value="${e}" ${e === cur.epoch ? "selected" : ""}>Epoch ${e}</option>`).join(""); }
  const inEp = idx.filter((x) => x.epoch === cur.epoch);
  const stSig = inEp.length + "#" + cur.i;
  if (stSel.dataset.sig !== stSig) { stSel.dataset.sig = stSig; stSel.innerHTML = inEp.map((x) => `<option value="${x.i}" ${x.i === cur.i ? "selected" : ""}>step ${x.step}（#${x.global_step}）</option>`).join(""); }
  $("#liveSub").textContent = `快照 ${cur.i + 1} / ${idx.length}　·　Epoch ${cur.epoch} · step ${cur.step}`;
  const sig = cur.i + ":" + S.slot;
  if (sig === S.lastSig) return;
  const id = ++S.sampleId;
  let rec;
  try { rec = await getSample(d, cur.i); }
  catch (e) { if (id === S.sampleId) $("#liveBody").textContent = `樣本讀取失敗：${e.message}`; return; }
  if (id !== S.sampleId || !rec.samples?.length) return;
  S.lastSig = sig;
  const tabs = $("#slotTabs");
  tabs.innerHTML = rec.samples.map((s, j) => `<button class="tab ${j === S.slot ? "on" : ""}" data-j="${j}">樣本 ${j + 1}・${esc(KIND_ZH[s.kind] || s.kind)}</button>`).join("");
  tabs.onclick = (e) => { const b = e.target.closest(".tab"); if (!b) return; S.slot = Number(b.dataset.j); S.lastSig = ""; renderSampleControls(S.data); };
  renderSample(rec.samples[Math.min(S.slot, rec.samples.length - 1)]);
}

function tagChip(t, extra = "") {
  return `<span class="t ${t.oov ? "oov" : ""} ${extra}" title="${esc(SEC_ZH[t.sec] || t.sec || "")}"><span class="zh">${esc(t.zh || t.tag)}</span><span class="en">${esc(t.tag)}${t.oov ? " · OOV" : ""}</span></span>`;
}
function zone(cls, icon, title, n, inner) {
  return `<div class="zone ${cls}"><h3>${icon} ${title}<span class="n">${n}</span></h3>${inner || `<div class="empty">（無）</div>`}</div>`;
}
function renderSample(s) {
  const c = s.conditions || {};
  const rmCls = c.rating_mode === "exact" ? "r-exact" : c.rating_mode === "cap" ? "r-cap" : "r-UNK";
  const rmTxt = c.rating_mode === "exact" ? `exact · ${RN_ZH[c.rating_label] || c.rating_label}` : c.rating_mode === "cap" ? c.rating_label.replace("cap<=", "cap≤") : "UNK";
  const flagsTrue = c.heat_flags_true || [], flagsOn = new Set(c.heat_flags || []);
  const flagHtml = flagsTrue.length ? flagsTrue.map((f) => `<span class="flag ${flagsOn.has(f) ? "" : "off"}">${HEAT_ZH[f] || f}</span>`).join(" ") : `<span class="note">（圖內無）</span>`;
  const caps = [
    `<span class="cap ${rmCls}"><span class="ck">分級模式</span><b>${esc(rmTxt)}</b>${c.cap_pair ? `<span class="note">${esc(c.cap_pair)}</span>` : ""}</span>`,
    `<span class="cap"><span class="ck">原圖真分級</span><b>${esc(RN_ZH[c.rating_true] || c.rating_true)}</b></span>`,
    `<span class="cap"><span class="ck">尺度旗標</span>${flagHtml}</span>`,
    `<span class="cap"><span class="ck">尺度上限</span><b>${esc((c.heat_cap || "UNK").replace("cap<=", "cap≤"))}</b></span>`,
    `<span class="cap"><span class="ck">時代</span><b>${esc(c.era)}</b></span>`,
    `<span class="cap"><span class="ck">k_anc / L_draft</span><b>${s.k_anc} / ${s.L_draft}</b></span>`,
  ].join("");
  const hitTags = new Set((s.top15_preds || []).filter((p) => p.hit).map((p) => p.tag));
  const anc = (s.anchor_tags || []).map((t) => tagChip(t)).join("");
  const dr = (s.draft_tags || []).map((t) => tagChip(t)).join("");
  const dc = (s.decoy_replacements || []).map((x) => `<span class="dec"><s>${esc(x.orig_zh || x.orig)}</s><span class="ar">→</span><b>${esc(x.decoy_zh || x.decoy)}</b></span>`).join("");
  const tg = (s.masked_targets || []).slice().sort((a, b) => (hitTags.has(b.tag) - hitTags.has(a.tag))).map((t) => tagChip(t, hitTags.has(t.tag) ? "got" : "")).join("");
  const tr = s.target_ranks || {};
  const preds = (s.top15_preds || []).map((p, i) => `<div class="pred ${p.hit ? "hit" : ""}"><span class="rk">${i + 1}</span>` +
    `<span class="nm"><span class="zh">${esc(p.zh || p.tag)}</span><span class="en">${esc(p.tag)}</span></span>` +
    `<span class="sec">${esc(SEC_ZH[p.section] || p.section)}</span>` +
    `<span><div class="pb"><i style="width:${Math.min(100, 100 * p.prob).toFixed(1)}%"></i></div><span class="pv">${(100 * p.prob).toFixed(1)}%</span></span>` +
    `<span class="hb ${p.hit ? "y" : "n"}">${p.hit ? "HIT" : "MISS"}</span></div>`).join("");
  $("#liveBody").innerHTML = `
    <div class="meta-line"><span class="kind">${esc(KIND_ZH[s.kind] || s.kind)}</span>
      <span>image <a href="https://danbooru.donmai.us/posts/${Number(s.image_id)}" target="_blank" rel="noopener noreferrer">#${Number(s.image_id)}</a></span>
      <span>Epoch ${s.epoch} · step ${s.step} · global #${s.global_step}</span></div>
    <div class="caps">${caps}</div>
    <div class="live-grid">
      <div>
        ${zone("z-anchor", "🔒", "釘牌 Anchor", (s.anchor_tags || []).length, anc ? `<div class="tags">${anc}</div>` : "")}
        ${zone("z-draft", "📝", "草稿 Draft", (s.draft_tags || []).length, dr ? `<div class="tags">${dr}</div>` : "")}
        ${zone("z-decoy", "😈", "干擾詞 Decoy", (s.decoy_replacements || []).length, dc ? `<div class="tags">${dc}</div>` : "")}
        ${zone("z-target", "🎯", "被遮起來的正確答案", (s.masked_targets || []).length, tg ? `<div class="tags">${tg}</div>` : "")}
      </div>
      <div>
        <div class="score">
          <div class="chip"><div class="k">命中數 / 正解</div><div class="v big">${tr.hits_at_15 ?? 0} / ${tr.n_targets ?? 0}</div></div>
          <div class="chip"><div class="k">前 15 召回率</div><div class="v">${pct(tr.recall_at_15)}</div></div>
          <div class="chip"><div class="k">正解平均排名</div><div class="v">${tr.mean ?? "—"}</div></div>
          <div class="chip"><div class="k">正解中位排名</div><div class="v">${tr.median ?? "—"}</div></div>
        </div>
        <div class="preds">${preds}</div>
      </div>
    </div>`;
}

// ------------------------------------------------------------ epochs & gate
function renderEpochs(eps, runKey) {
  const box = $("#epTable");
  const sig = `${runKey}:${eps.length}:${eps.at(-1)?.epoch ?? ""}`;
  if (box.dataset.sig === sig) return; box.dataset.sig = sig;
  if (!eps.length) { box.innerHTML = `<div class="empty" style="padding:10px">完整訓練第一輪結束後出現。</div>`; return; }
  const cols = [
    ["loss", "Train loss", (e) => e.train_loss, 3, -1],
    ["m50r", "50% R@10", (e) => e.cal.mask50.r10, "p", 1], ["m50n", "50% NDCG", (e) => e.cal.mask50.ndcg, "p", 1],
    ["m50l", "50% NLL", (e) => e.cal.mask50.nll, 2, -1], ["m50m", "mass", (e) => e.cal.mask50.mass, 3, 0],
    ["a3n", "3-Anc NDCG", (e) => e.cal.anc3.ndcg, "p", 1], ["a1n", "1-Anc NDCG", (e) => e.cal.anc1.ndcg, "p", 1],
    ["bl", "盲測 50%", (e) => e.cal.mask50_blind.ndcg, "p", 1], ["cp", "上限 50%", (e) => e.cal.mask50_cap.ndcg, "p", 1],
    ["g", "全年齡", (e) => e.cal.per_rating.general.ndcg, "p", 1], ["s", "敏感", (e) => e.cal.per_rating.sensitive.ndcg, "p", 1],
    ["q", "擦邊", (e) => e.cal.per_rating.questionable.ndcg, "p", 1], ["x", "色情", (e) => e.cal.per_rating.explicit.ndcg, "p", 1],
  ];
  const fmt = (v, f) => v == null ? "—" : f === "p" ? pct(v) : Number(v).toFixed(f);
  const get = (fn, e) => { try { return fn(e); } catch (_) { return null; } };
  let h = `<table><thead><tr><th>Epoch</th>${cols.map((c) => `<th>${c[1]}</th>`).join("")}</tr></thead><tbody>`;
  eps.forEach((e, i) => {
    h += `<tr><td>E${e.epoch} <span class="note">${esc(e.eval_model || "")}</span></td>`;
    for (const [, , fn, f, good] of cols) {
      const v = get(fn, e), pv = i && e.eval_model === eps[i - 1].eval_model ? get(fn, eps[i - 1]) : null;
      let cls = "";
      if (good && v != null && pv != null && Math.abs(v - pv) > 1e-9) cls = (v - pv) * good > 0 ? "up" : "dn";
      h += `<td class="${cls}">${fmt(v, f)}</td>`;
    }
    h += `</tr>`;
  });
  box.innerHTML = h + `</tbody></table>`;
}

function renderGate(eps, runKey) {
  const box = $("#gate");
  const e = eps.at(-1);
  const sig = `${runKey}:${eps.length}:${e?.epoch ?? ""}`;
  if (box.dataset.sig === sig) return; box.dataset.sig = sig;
  if (!e) { box.innerHTML = `<div class="empty">完整訓練第一輪結束後出現。</div>`; $("#gateSub").textContent = ""; return; }
  const G = e.q_cond_gate || [], rows = e.q_cond_gate_rows || [], cols = e.q_cond_gate_cols || [];
  const flat = G.flat();
  const lo = Math.min(...flat), hi = Math.max(...flat), rng = Math.max(1e-6, hi - lo);
  const colZh = { rating: "分級", heat_flag: "尺度旗標", heat_cap: "尺度上限", era: "時代", qual: "熱門度" };
  const color = (v) => {
    const t = (v - lo) / rng;
    const a = [26, 36, 54], b = [216, 180, 106];
    return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * t)).join(",")})`;
  };
  let h = `<div class="heat"><div></div>${cols.map((c) => `<div class="hd">${esc(colZh[c] || c)}<br><span class="note">${esc(c)}</span></div>`).join("")}`;
  G.forEach((row, i) => {
    h += `<div class="rl">${esc(rows[i] || i)}</div>`;
    row.forEach((v) => { const t = (v - lo) / rng; h += `<div class="c" style="background:${color(v)};color:${t > 0.55 ? "#0b0e12" : "var(--paper)"}" title="${v}">${Number(v).toFixed(3)}</div>`; });
  });
  box.innerHTML = h + `</div>`;
  $("#gateSub").textContent = `Epoch ${e.epoch}　·　色階 ${lo.toFixed(3)} → ${hi.toFixed(3)}`;
}

// ------------------------------------------------------------ footer
function renderFoot(st) {
  const sp = st.split || {}, hp = st.hyper || {}, vo = st.vocab || {}, vc = st.v9_config || {};
  const kv = (k, v) => `<span class="k">${k}</span><span class="v">${v}</span>`;
  $("#splitBox").innerHTML = [
    kv("Train / Cal / Test", sp.train ? `${sp.train.toLocaleString()} / ${sp.cal.toLocaleString()} / ${sp.test.toLocaleString()}` : "—"),
    kv("詞表 V + OOV", vo.V ? `${vo.V.toLocaleString()} + ${vo.O.toLocaleString()}` : "—"),
    kv("主幹架構", hp.dim ? `d=${hp.dim} · h=${hp.heads} · L=${hp.layers} · ffn=${hp.ffn}` : "—"),
    kv("V9 校準／Rank／Pair", vc.cal_mode ? `${vc.cal_mode} · R=${vc.rank_dim} (c=${vc.rank_c}) · Pair=${vc.train_pair ? "ON" : "OFF"}` : "—"),
    kv("Stage 2A 摘要", st.v9_stage2a ? `loss ${st.v9_stage2a.final_loss} · 骨架 ${pct(st.v9_stage2a.skel_top10_before)}→${pct(st.v9_stage2a.skel_top10_after)}` : "—"),
    kv("Stage 2B 摘要", st.v9_stage2b ? `MAE ${st.v9_stage2b.mae_all} vs 0-base ${st.v9_stage2b.mae_zero}` : "（未啟用）"),
    kv("輸出體積", st.size_mib != null ? `${Number(st.size_mib).toFixed(2)} MiB` : "—"),
    kv("輸出路徑", esc(st.out || hp.out || "—")),
  ].join("");

  const jt = st.joint_table && st.joint_table.train;
  if (jt) {
    const rmin = st.joint_table.rare_min || 5000;
    const flags = ["activity", "tease", "flash", "sex"];
    let h = `<div class="tblwrap" style="max-height:none"><table><thead><tr><th>分級</th>${flags.map((f) => `<th>${HEAT_ZH[f]}</th>`).join("")}</tr></thead><tbody>`;
    for (const r of ["general", "sensitive", "questionable", "explicit"]) {
      h += `<tr><td>${RN_ZH[r]}</td>` + flags.map((f) => { const v = jt.joint[r][f]; return `<td class="${v < rmin ? "dn" : ""}" title="邊際 flag=${HEAT_ZH[f]}：${(jt.marginal_flag[r][f] || 0).toLocaleString()}">${v.toLocaleString()}</td>`; }).join("") + `</tr>`;
    }
    $("#jointBox").innerHTML = h + `</tbody></table></div><div class="note" style="margin-top:6px">紅字＝聯合樣本 &lt; ${rmin.toLocaleString()}；安全過濾 100% 沿用 hard_banned + 全量 characterBan。</div>`;
  } else $("#jointBox").innerHTML = `<div class="empty">資料載入後出現。</div>`;

  let r = "";
  const rep = st.rare_report;
  if (rep && rep.length) {
    r += `<table><thead><tr><th>稀少格</th><th>留出</th><th>結果</th><th>建議</th></tr></thead><tbody>` + rep.map((x) => {
      const cls = x.status === "pass" ? "ok" : x.status === "fallback" ? "warn" : "bad";
      return `<tr><td style="font-family:var(--sans)">${RN_ZH[x.rating]}＋${HEAT_ZH[x.flag]}</td><td>${x.eval_n}</td><td><span class="pill ${cls}">${esc(x.status)}</span></td><td>${esc(x.recommended)}</td></tr>`;
    }).join("") + `</tbody></table>`;
  }
  const pl = st.phase_log || [];
  if (pl.length) r += (r ? `<div class="sep"></div>` : "") + `<div class="kv">` + pl.map((p) => kv(esc(p.phase), p.secs != null ? p.secs.toFixed(1) + " s" : (st.state === "done" ? "✓" : "進行中…"))).join("") + `</div>`;
  if (st.state === "error") r += `<div class="sep"></div><div class="err">${esc(st.error || "")}\n${esc(st.traceback || "")}</div>`;
  $("#rareBox").innerHTML = r || `<div class="empty">—</div>`;
}

poll(true);
</script>
</body>
</html>
"""


if __name__ == "__main__":
    main()
