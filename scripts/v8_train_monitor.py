#!/usr/bin/env python3
"""墨池 V8a 訓練現場監控網頁（純 Python 標準庫，零外部套件、離線可開）。

讀 scripts/train_tag_completer_v8.py 寫在 --live-dir 底下的四個小檔：
  <live-dir>/latest.txt              最新一次訓練的 run_id
  <live-dir>/<run_id>/status.json    目前狀態、超參、資料切分、聯合樣本表、50/50 斷言、進度與 ETA
  <live-dir>/<run_id>/metrics.jsonl  每 --log-every step 一筆
  <live-dir>/<run_id>/samples.jsonl  每 --sample-every step 一筆（3 張真實樣本）
  <live-dir>/<run_id>/epochs.jsonl   每輪 Cal 指標與 q_cond_gate

用法：
  python scripts/v8_train_monitor.py --port 8798 --live-dir data/v8_train_live
  然後開 http://127.0.0.1:8798/

API：
  GET /api/state?run=<id>&samples=<n>   狀態＋全部 metrics／epochs＋最近 n 筆樣本快照＋全部樣本索引
  GET /api/sample?run=<id>&i=<k>        第 k 筆樣本快照
  GET /api/runs                         所有 run
"""
from __future__ import annotations

import argparse
import json
import os
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_LIVE_DIR = ROOT / "data" / "v8_train_live"
MAX_METRIC_POINTS = 4000


class JsonlTail:
    """增量讀 JSONL：只讀新增的位元組；檔案被換掉（重訓同一個 run_id）就從頭讀。"""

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
        if "/" in run or "\\" in run or run in (".", "..") or not (self.live_dir / run).is_dir():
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
                pass  # 剛好讀到寫一半：沿用上一份
        return r["status"]

    def state(self, rid: str, n_samples: int) -> dict:
        with self.lock:
            r = self._run(rid)
            status = self._status(rid, r)
            metrics = r["metrics"].read()
            samples = r["samples"].read()
            epochs = r["epochs"].read()
            if len(metrics) > MAX_METRIC_POINTS:
                stride = len(metrics) / MAX_METRIC_POINTS
                metrics = [metrics[int(i * stride)] for i in range(MAX_METRIC_POINTS - 1)] + [metrics[-1]]
            index = [{"i": i, "epoch": s.get("epoch"), "step": s.get("step"), "global_step": s.get("global_step")} for i, s in enumerate(samples)]
            tail = samples[-n_samples:] if n_samples > 0 else []
            base = len(samples) - len(tail)
            return {
                "run_id": rid, "latest": self.latest(), "runs": self.run_ids(), "server_time": time.time(),
                "status": status, "metrics": list(metrics), "epochs": list(epochs),
                "samples": [dict(s, i=base + k) for k, s in enumerate(tail)], "sample_index": index,
            }

    def sample(self, rid: str, i: int):
        with self.lock:
            items = self._run(rid)["samples"].read()
            if 0 <= i < len(items):
                return dict(items[i], i=i)
        return None


def make_handler(store: Store):
    class Handler(BaseHTTPRequestHandler):
        server_version = "MochiV8Monitor/1.0"

        def log_message(self, fmt, *args):  # 安靜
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
                        self._json({"run_id": None, "latest": None, "runs": store.run_ids(), "status": {}, "metrics": [],
                                    "epochs": [], "samples": [], "sample_index": [], "server_time": time.time(),
                                    "note": f"在 {store.live_dir} 還沒有訓練紀錄"})
                        return
                    n = int((q.get("samples") or ["40"])[0])
                    self._json(store.state(rid, max(0, min(n, 2000))))
                elif u.path == "/api/sample":
                    rid = store.resolve(run)
                    rec = store.sample(rid, int((q.get("i") or ["-1"])[0])) if rid else None
                    self._json(rec if rec is not None else {"error": "not found"}, 200 if rec is not None else 404)
                elif u.path == "/api/runs":
                    self._json({"latest": store.latest(), "runs": store.run_ids()})
                elif u.path == "/healthz":
                    self._json({"ok": True})
                else:
                    self._send(404, b"not found", "text/plain; charset=utf-8")
            except (BrokenPipeError, ConnectionResetError):
                pass

    return Handler


def detect_comfy_python() -> str:
    """從 config.json 的 comfy.checkpointDir 往上找 ComfyUI 內嵌的 python_embeded/python.exe。"""
    cfg_path = ROOT / "config.json"
    if not cfg_path.is_file():
        return ""
    try:
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return ""
    d = (cfg.get("comfy") or {}).get("checkpointDir") or ""
    if not d:
        return ""
    p = Path(d)
    for anc in (p, *p.parents):
        cand = anc / "python_embeded" / "python.exe"
        if cand.is_file():
            return str(cand)
    return ""


def main(argv=None):
    ap = argparse.ArgumentParser(description="墨池 V8a 訓練現場監控網頁")
    ap.add_argument("--port", type=int, default=8798)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--live-dir", type=Path, default=DEFAULT_LIVE_DIR)
    ap.add_argument("--open", action="store_true", help="啟動後自動用瀏覽器開啟監控網頁")
    ap.add_argument("--detect-py", action="store_true", help="印出 config.json 對應的 ComfyUI python.exe 路徑後離開")
    args = ap.parse_args(argv)
    if args.detect_py:
        print(detect_comfy_python())
        return
    live_dir = args.live_dir if args.live_dir.is_absolute() else (Path.cwd() / args.live_dir)
    url = f"http://{args.host}:{args.port}/"
    store = Store(live_dir)
    try:
        httpd = ThreadingHTTPServer((args.host, args.port), make_handler(store))
    except OSError:
        print(f"[monitor] {url} 已在執行中", flush=True)
        if args.open:
            webbrowser.open(url)
        return
    httpd.daemon_threads = True
    print(f"[monitor] {url}  (live-dir: {live_dir})", flush=True)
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
<title>墨池 V8a · 訓練現場</title>
<style>
:root{
  --ink-0:#07090c; --ink-1:#0d1117; --ink-2:#131922; --ink-3:#1a2230; --ink-4:#243043;
  --line:rgba(178,196,224,.10); --line-2:rgba(178,196,224,.18);
  --paper:#e9e4d8; --paper-2:#b9b4a8; --mute:#7d8796; --mute-2:#5a6474;
  --seal:#d9483b; --seal-glow:rgba(217,72,59,.35); --gold:#d8b46a;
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
    radial-gradient(1200px 600px at 12% -10%, rgba(91,141,239,.10), transparent 60%),
    radial-gradient(900px 500px at 105% 10%, rgba(217,72,59,.08), transparent 60%),
    radial-gradient(1000px 700px at 50% 120%, rgba(54,197,192,.06), transparent 60%),
    var(--ink-0);
}
a{color:var(--gold)}
.wrap{max-width:1560px;margin:0 auto;padding:18px 22px 40px}
header{display:flex;align-items:center;gap:16px;margin-bottom:14px}
.seal{width:42px;height:42px;border-radius:6px;background:var(--seal);color:#fff4ea;display:grid;place-items:center;
  font:700 24px/1 var(--serif);box-shadow:0 0 0 1px rgba(255,255,255,.08) inset,0 6px 24px var(--seal-glow);transform:rotate(-3deg)}
h1{font:600 22px/1.2 var(--serif);letter-spacing:.06em;margin:0}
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
.card{background:linear-gradient(180deg,rgba(26,34,48,.72),rgba(15,20,28,.86));border:1px solid var(--line);border-radius:14px;
  padding:14px 16px;box-shadow:0 10px 40px rgba(0,0,0,.35)}
.card h2{font:600 15px/1.3 var(--serif);letter-spacing:.08em;margin:0 0 10px;display:flex;align-items:center;gap:8px;color:var(--paper)}
.card h2 .sub{font:12px var(--sans);color:var(--mute);letter-spacing:0;margin-left:auto}
.grid{display:grid;gap:14px}
.g-top{grid-template-columns:auto 1fr 1fr;align-items:stretch}
.g-mid{grid-template-columns:minmax(0,1.65fr) minmax(0,1fr);margin-top:14px}
.g-bot{grid-template-columns:minmax(0,1.65fr) minmax(0,1fr);margin-top:14px}
@media (max-width:1100px){.g-top,.g-mid,.g-bot{grid-template-columns:1fr}}
.badge{display:inline-flex;align-items:center;gap:8px;padding:8px 14px;border-radius:999px;font:600 14px var(--serif);letter-spacing:.1em;
  border:1px solid var(--line-2);background:var(--ink-3);white-space:nowrap}
.badge .dot{width:9px;height:9px;border-radius:50%;background:currentColor;box-shadow:0 0 10px currentColor}
.st-loading{color:#9fb3d1}.st-training{color:var(--draft)}.st-evaluating{color:var(--anchor)}.st-calibrating{color:var(--gold)}
.st-done{color:var(--hit)}.st-error{color:var(--miss)}
.st-training .dot{animation:pulse 1.6s ease-in-out infinite}
@keyframes pulse{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.st-training .dot{animation:none}}
.statusbox{display:flex;flex-direction:column;gap:10px;justify-content:center;min-width:220px}
.phase{color:var(--mute);font-size:12.5px}
.bars{display:flex;flex-direction:column;gap:12px;justify-content:center}
.bar-row .lbl{display:flex;justify-content:space-between;font-size:12.5px;color:var(--paper-2);margin-bottom:5px}
.bar-row .lbl b{font:600 13px var(--mono);color:var(--paper)}
.pbar{height:10px;border-radius:999px;background:var(--ink-4);overflow:hidden;position:relative}
.pbar>i{position:absolute;inset:0 auto 0 0;border-radius:999px;background:linear-gradient(90deg,var(--anchor),var(--draft));transition:width .6s ease}
.pbar.ep>i{background:linear-gradient(90deg,var(--seal),var(--gold))}
.chips{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.chip{background:var(--ink-2);border:1px solid var(--line);border-radius:10px;padding:7px 10px;min-width:0}
.chip .k{font-size:11.5px;color:var(--mute);letter-spacing:.04em}
.chip .v{font:600 15px var(--mono);color:var(--paper);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chip.light .v{display:flex;align-items:center;gap:7px}
.lamp{width:11px;height:11px;border-radius:50%;background:var(--mute-2);flex:none}
.lamp.on{background:var(--hit);box-shadow:0 0 10px var(--hit),0 0 2px #fff inset}
.lamp.off{background:var(--miss);box-shadow:0 0 10px var(--miss)}
.tabs{display:flex;gap:6px;flex-wrap:wrap}
.tab{padding:4px 10px;border-radius:999px;border:1px solid var(--line-2);background:transparent;color:var(--paper-2);font-size:12.5px;cursor:pointer}
.tab.on{background:rgba(216,180,106,.14);border-color:rgba(216,180,106,.6);color:var(--gold)}
.chartbox{position:relative;height:290px;margin-top:8px}
canvas{display:block;width:100%;height:100%}
.tip{position:absolute;pointer-events:none;background:rgba(7,9,12,.92);border:1px solid var(--line-2);border-radius:8px;padding:6px 9px;
  font:12px var(--mono);color:var(--paper);white-space:nowrap;display:none;z-index:3}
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
/* 現場透視 */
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
.tblwrap{overflow:auto;max-height:420px;border-radius:10px;border:1px solid var(--line)}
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
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="seal" aria-hidden="true">墨</div>
    <h1>墨池 V8a · 訓練現場<small id="sub">等待訓練紀錄…</small></h1>
    <div class="hdr-right">
      <span class="conn" id="conn" title="連線狀態"></span>
      <label class="toggle" title="每 1.5 秒自動更新"><input type="checkbox" id="auto" checked> 自動更新</label>
      <select id="runSel" aria-label="選擇訓練"></select>
    </div>
  </header>

  <section class="grid g-top">
    <div class="card statusbox">
      <span class="badge st-loading" id="badge"><span class="dot"></span><span id="badgeTxt">資料載入</span></span>
      <div class="phase" id="phase">—</div>
    </div>
    <div class="card bars">
      <div class="bar-row"><div class="lbl"><span>Epoch</span><b id="epTxt">0 / 0</b></div><div class="pbar ep"><i id="epBar" style="width:0"></i></div></div>
      <div class="bar-row"><div class="lbl"><span>Step（本輪）</span><b id="stTxt">0 / 0</b></div><div class="pbar"><i id="stBar" style="width:0"></i></div></div>
    </div>
    <div class="card chips">
      <div class="chip"><div class="k">GPU</div><div class="v" id="cGpu">—</div></div>
      <div class="chip"><div class="k">VRAM 峰值</div><div class="v" id="cVram">—</div></div>
      <div class="chip"><div class="k">速度</div><div class="v" id="cSpeed">—</div></div>
      <div class="chip"><div class="k">ETA</div><div class="v" id="cEta">—</div></div>
      <div class="chip"><div class="k">Loss（最近）</div><div class="v" id="cLoss">—</div></div>
      <div class="chip light"><div class="k">50/50 權重斷言</div><div class="v"><span class="lamp" id="lamp"></span><span id="cAssert">—</span></div></div>
    </div>
  </section>

  <section class="grid g-mid">
    <div class="card">
      <h2>Loss 與學習率<span class="sub" id="chartSub"></span></h2>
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

  <section class="card live">
    <h2>現場透視：模型這一步怎麼遮牌、怎麼猜？<span class="sub" id="liveSub"></span></h2>
    <div class="live-ctl">
      <label class="toggle"><input type="checkbox" id="follow" checked> 跟隨最新</label>
      <select id="epSel" aria-label="Epoch"></select>
      <select id="stepSel" aria-label="Step"></select>
      <span class="sp"></span>
      <div class="tabs slot-tabs" id="slotTabs"></div>
    </div>
    <div id="liveBody"><div class="empty">還沒有樣本快照。</div></div>
  </section>

  <section class="grid g-bot">
    <div class="card">
      <h2>Epoch 成長表（Cal 驗證集）<span class="sub">真值條件；盲測＝全 UNK；上限＝cap 條件</span></h2>
      <div class="tblwrap" id="epTable"><div class="empty" style="padding:10px">第一輪結束後出現。</div></div>
    </div>
    <div class="card">
      <h2>q_cond_gate（6 花色 × 5 條件）<span class="sub" id="gateSub"></span></h2>
      <div id="gate"><div class="empty">第一輪結束後出現。</div></div>
      <div class="note" style="margin-top:8px">每格是該查詢槽對該條件向量的閘門權重（初始 1.0）；色階是整張表的最小到最大，越亮代表這個花色相對越看重該條件。</div>
    </div>
  </section>

  <section class="foot">
    <div class="card"><h2>資料切分與超參</h2><div id="splitBox" class="kv"></div></div>
    <div class="card"><h2>聯合樣本表（Train）<span class="sub">flag=X ∧ cap≤X</span></h2><div id="jointBox"></div></div>
    <div class="card"><h2>稀少格與回退／階段</h2><div id="rareBox"></div></div>
  </section>
</div>

<script>
"use strict";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const pct = (x, d = 1) => (x == null || isNaN(x)) ? "—" : (100 * x).toFixed(d) + "%";
const num = (x, d = 2) => (x == null || isNaN(x)) ? "—" : Number(x).toFixed(d);
const S = { run: null, data: null, follow: true, selIdx: null, slot: 0, chartKey: "loss_total", cache: new Map(), hover: null, lastSig: "", pollId: 0, polling: false, sampleId: 0 };
const STATE_TXT = { loading: "資料載入", training: "訓練中", evaluating: "評估中", calibrating: "校準中", done: "完成", error: "錯誤" };
const CHARTS = [
  ["loss_total", "總 Loss"], ["loss_bce", "BCE"], ["loss_list", "Listwise"], ["loss_compat", "Era Compat"], ["lr", "學習率"], ["img_per_sec", "速度 img/s"],
];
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
  if (v == null) return "—";
  if (k === "lr") return Number(v).toExponential(2);
  if (k === "img_per_sec") return Math.round(v).toLocaleString();
  if (k === "loss_compat") return Number(v).toFixed(4);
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
  S.sampleId++;
  S.cache.clear();
  S.selIdx = null;
  S.lastSig = "";
  $("#epSel").replaceChildren();
  $("#stepSel").replaceChildren();
  delete $("#epSel").dataset.sig;
  delete $("#stepSel").dataset.sig;
  $("#slotTabs").replaceChildren();
  $("#liveSub").textContent = "";
}
setInterval(() => poll(), 1500);
$("#auto").addEventListener("change", () => poll(true));
$("#runSel").addEventListener("change", (e) => { S.run = e.target.value || null; resetSamples(); poll(true); });

function render(d) {
  renderRuns(d);
  const st = d.status || {};
  renderOverview(d, st);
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
  sel.innerHTML = runs.length ? `<option value="" ${S.run ? "" : "selected"}>跟隨最新</option>` + runs.map((r) => `<option value="${esc(r)}" ${r === S.run ? "selected" : ""}>${esc(r)}${r === d.latest ? "（最新）" : ""}</option>`).join("")
    : `<option value="">（沒有訓練紀錄）</option>`;
}

// ------------------------------------------------------------ overview
function renderOverview(d, st) {
  const state = st.state || "loading";
  const stale = d.run_id && st.updated_at && !["done", "error"].includes(state) && d.server_time - st.updated_at > 300;
  $("#badge").className = "badge st-" + state;
  $("#badgeTxt").textContent = stale ? "超過 5 分鐘未更新" : (STATE_TXT[state] || state);
  $("#phase").textContent = (st.phase ? "階段：" + st.phase : "—") + (st.dry_run ? "　（試跑）" : "");
  $("#sub").textContent = d.run_id ? `${d.run_id}　·　${st.gpu || ""}` : (d.note || "等待訓練紀錄…");
  const ep = st.epoch || 0, eps = st.epochs || 0, stp = st.step || 0, spe = st.steps_per_epoch || 0;
  const gs = st.global_step || 0, tot = st.total_steps || 0;
  $("#epTxt").textContent = `${ep} / ${eps}`;
  $("#epBar").style.width = (tot ? Math.min(100, 100 * gs / tot) : (state === "done" ? 100 : 0)) + "%";
  $("#stTxt").textContent = `${stp.toLocaleString()} / ${spe.toLocaleString()}`;
  $("#stBar").style.width = (spe ? Math.min(100, 100 * stp / spe) : 0) + "%";
  const m = (d.metrics || []).at(-1) || {};
  $("#cGpu").textContent = (st.gpu || "—").replace(/^NVIDIA\s+(GeForce\s+)?/, "");
  $("#cGpu").title = st.gpu || "";
  $("#cVram").textContent = m.vram_gb != null ? m.vram_gb.toFixed(2) + " GB" : "—";
  $("#cSpeed").textContent = m.img_per_sec != null ? Math.round(m.img_per_sec).toLocaleString() + " img/s" : "—";
  let eta = st.eta_sec;
  if (eta != null && state !== "done" && st.updated_at) eta = eta - Math.max(0, d.server_time - st.updated_at);
  $("#cEta").textContent = state === "done" ? "完成" : fmtDur(stale ? null : eta);
  $("#cLoss").textContent = m.loss_total != null ? m.loss_total.toFixed(3) : "—";
  const ca = st.cap_50_50_assert;
  const act = m.cap_50_50_actual || {};
  const vals = Object.values(act);
  const runOk = vals.length ? vals.every((v) => Math.abs(v - 0.5) < 1e-3) : null;
  const ok = ca ? (ca.passed && runOk !== false) : runOk;
  $("#lamp").className = "lamp " + (ok == null ? "" : ok ? "on" : "off");
  const dev = vals.length ? Math.max(...vals.map((v) => Math.abs(v - 0.5))) : null;
  $("#cAssert").textContent = ok == null ? "等待中" : (ok ? "PASS" : "FAIL") + (dev != null ? ` · 誤差 ${dev < 1e-6 ? "<1e-6" : dev.toExponential(1)}` : "");
  $("#cAssert").title = (vals.length ? "最近一筆 R=c 佔比：" + vals.map((v) => (100 * v).toFixed(3) + "%").join(" / ") + "\n" : "") + (ca ? "開訓前：" + JSON.stringify(ca.per_cap) : "");
}

// ------------------------------------------------------------ chart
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
window.addEventListener("resize", () => drawChart());

function drawChart() {
  const ms = (S.data && S.data.metrics) || [];
  const key = S.chartKey;
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const pts = ms.filter((m) => m[key] != null).map((m) => ({ x: m.global_step, y: m[key], m }));
  const L = 58, R = 14, T = 12, B = 30;
  const pw = W - L - R, ph = H - T - B;
  g.font = "11px " + getComputedStyle(document.body).getPropertyValue("--mono");
  if (!pts.length) {
    g.fillStyle = "#5a6474"; g.textAlign = "center"; g.fillText("等待第一筆 metrics…", W / 2, H / 2); $("#chartSub").textContent = ""; return;
  }
  let x0 = pts[0].x, x1 = pts.at(-1).x; if (x1 === x0) x1 = x0 + 1;
  let ys = pts.map((p) => p.y), y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (y1 - y0 < 1e-12) { y0 -= Math.abs(y0) * 0.05 + 1e-9; y1 += Math.abs(y1) * 0.05 + 1e-9; }
  const pad = (y1 - y0) * 0.08; y0 -= pad; y1 += pad;
  const X = (x) => L + (x - x0) / (x1 - x0) * pw, Y = (y) => T + (1 - (y - y0) / (y1 - y0)) * ph;
  // grid
  g.strokeStyle = "rgba(178,196,224,.08)"; g.lineWidth = 1; g.fillStyle = "#7d8796"; g.textAlign = "right"; g.textBaseline = "middle";
  for (let i = 0; i <= 4; i++) {
    const yv = y0 + (y1 - y0) * i / 4, yy = Y(yv);
    g.beginPath(); g.moveTo(L, yy); g.lineTo(W - R, yy); g.stroke();
    g.fillText(fmtVal(key, yv), L - 6, yy);
  }
  g.textAlign = "center"; g.textBaseline = "top";
  for (let i = 0; i <= 5; i++) { const xv = x0 + (x1 - x0) * i / 5; g.fillText(Math.round(xv).toLocaleString(), X(xv), H - B + 8); }
  // epoch boundaries
  let lastEp = pts[0].m.epoch;
  g.setLineDash([4, 4]); g.strokeStyle = "rgba(216,180,106,.35)";
  for (const p of pts) {
    if (p.m.epoch !== lastEp) {
      const xx = X(p.x); g.beginPath(); g.moveTo(xx, T); g.lineTo(xx, T + ph); g.stroke();
      g.fillStyle = "rgba(216,180,106,.8)"; g.textBaseline = "top"; g.fillText("E" + p.m.epoch, xx + 10, T + 2); lastEp = p.m.epoch;
    }
  }
  g.setLineDash([]);
  // fill + line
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
  // hover
  const tip = $("#tip");
  if (S.hover && S.hover.x >= L && S.hover.x <= W - R) {
    const xv = x0 + (S.hover.x - L) / pw * (x1 - x0);
    let best = pts[0]; for (const p of pts) if (Math.abs(p.x - xv) < Math.abs(best.x - xv)) best = p;
    const xx = X(best.x), yy = Y(best.y);
    g.strokeStyle = "rgba(233,228,216,.35)"; g.beginPath(); g.moveTo(xx, T); g.lineTo(xx, T + ph); g.stroke();
    g.beginPath(); g.arc(xx, yy, 4.5, 0, Math.PI * 2); g.fillStyle = "#fff"; g.fill();
    const m = best.m;
    tip.innerHTML = `E${m.epoch} · step ${m.step} (#${m.global_step})<br>${esc(CHARTS.find((c) => c[0] === key)[1])}: <b>${fmtVal(key, best.y)}</b>` +
      `<br>total ${fmtVal("loss_total", m.loss_total)} · bce ${fmtVal("loss_bce", m.loss_bce)}<br>list ${fmtVal("loss_list", m.loss_list)} · lr ${fmtVal("lr", m.lr)}`;
    tip.style.display = "block";
    const tw = tip.offsetWidth;
    tip.style.left = Math.min(W - tw - 4, Math.max(4, xx + 12)) + "px";
    tip.style.top = Math.max(4, yy - 70) + "px";
  } else tip.style.display = "none";
}

// ------------------------------------------------------------ distribution
function renderDist(ms) {
  const box = $("#dist"), cs = $("#capSplit");
  if (!ms.length) { box.innerHTML = `<div class="empty">等待 metrics…</div>`; cs.innerHTML = ""; return; }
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

// ------------------------------------------------------------ samples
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
  if (!idx.length) { $("#liveBody").innerHTML = `<div class="empty">還沒有樣本快照（每 --sample-every step 抽 3 張）。</div>`; return; }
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
  try {
    rec = await getSample(d, cur.i);
  } catch (e) {
    if (id === S.sampleId) $("#liveBody").textContent = `樣本讀取失敗：${e.message}`;
    return;
  }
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
  const flagHtml = flagsTrue.length ? flagsTrue.map((f) => `<span class="flag ${flagsOn.has(f) ? "" : "off"}" title="${flagsOn.has(f) ? "送進模型" : "被 35% dropout 遮掉"}">${HEAT_ZH[f] || f}</span>`).join(" ") : `<span class="note">（圖內無）</span>`;
  const caps = [
    `<span class="cap ${rmCls}"><span class="ck">分級模式</span><b>${esc(rmTxt)}</b>${c.cap_pair ? `<span class="note">${esc(c.cap_pair)}</span>` : ""}</span>`,
    `<span class="cap"><span class="ck">原圖真分級</span><b>${esc(RN_ZH[c.rating_true] || c.rating_true)}</b></span>`,
    `<span class="cap"><span class="ck">尺度旗標</span>${flagHtml}</span>`,
    `<span class="cap"><span class="ck">尺度上限</span><b>${esc((c.heat_cap || "UNK").replace("cap<=", "cap≤"))}</b><span class="note">真最高 ${esc(HEAT_ZH[c.max_heat_true] || c.max_heat_true)}</span></span>`,
    `<span class="cap"><span class="ck">時代</span><b>${esc(c.era)}</b>${c.era !== c.era_true ? `<span class="note">真 ${esc(c.era_true)}</span>` : ""}</span>`,
    `<span class="cap"><span class="ck">熱門度</span><b>${esc(c.qual)}</b></span>`,
    `<span class="cap"><span class="ck">k_anc / L_draft</span><b>${s.k_anc} / ${s.L_draft}</b></span>`,
    `<span class="cap"><span class="ck">樣本權重</span><b>${num(c.weight, 3)}</b></span>`,
  ].join("");
  const hitTags = new Set((s.top15_preds || []).filter((p) => p.hit).map((p) => p.tag));
  const anc = (s.anchor_tags || []).map((t) => tagChip(t)).join("");
  const dr = (s.draft_tags || []).map((t) => tagChip(t)).join("");
  const dc = (s.decoy_replacements || []).map((x) => `<span class="dec"><s>${esc(x.orig_zh || x.orig)}</s><span class="ar">→</span><b>${esc(x.decoy_zh || x.decoy)}</b><span class="note">${esc(x.orig)} → ${esc(x.decoy)}</span></span>`).join("");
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
        ${zone("z-anchor", "🔒", "釘牌 Anchor", (s.anchor_tags || []).length, anc ? `<div class="tags">${anc}</div>` : (s.k_anc === 0 ? `<div class="empty">空池起手：沒有任何釘牌（也不注入 OOV）</div>` : ""))}
        ${zone("z-draft", "📝", "草稿 Draft", (s.draft_tags || []).length, dr ? `<div class="tags">${dr}</div>` : "")}
        ${zone("z-decoy", "😈", "干擾詞 Decoy（原詞 → 干擾詞）", (s.decoy_replacements || []).length, dc ? `<div class="tags">${dc}</div>` : "")}
        ${zone("z-target", "🎯", "被遮起來的正確答案", (s.masked_targets || []).length, tg ? `<div class="tags">${tg}</div>` : "")}
      </div>
      <div>
        <div class="score">
          <div class="chip"><div class="k">命中數 / 正解</div><div class="v big">${tr.hits_at_15 ?? 0} / ${tr.n_targets ?? 0}</div></div>
          <div class="chip"><div class="k">正解前 15 召回率</div><div class="v">${pct(tr.recall_at_15)}</div></div>
          <div class="chip"><div class="k">正解平均排名</div><div class="v">${tr.mean ?? "—"}</div></div>
          <div class="chip"><div class="k">正解中位排名</div><div class="v">${tr.median ?? "—"}</div></div>
        </div>
        <h2 style="font-size:13.5px">🤖 模型 Top-15 預測<span class="sub">訓練樣本的未校準機率，已排除輸入牌</span></h2>
        <div class="preds">${preds}</div>
      </div>
    </div>`;
}

// ------------------------------------------------------------ epochs & gate
function renderEpochs(eps, runKey) {
  const box = $("#epTable");
  const sig = `${runKey}:${eps.length}:${eps.at(-1)?.epoch ?? ""}`;
  if (box.dataset.sig === sig) return; box.dataset.sig = sig;
  if (!eps.length) { box.innerHTML = `<div class="empty" style="padding:10px">第一輪結束後出現。</div>`; return; }
  const cols = [
    ["loss", "Train loss", (e) => e.train_loss, 3, -1],
    ["m50r", "50% R@10", (e) => e.cal.mask50.r10, "p", 1], ["m50n", "50% NDCG", (e) => e.cal.mask50.ndcg, "p", 1],
    ["m50l", "50% NLL", (e) => e.cal.mask50.nll, 2, -1], ["m50m", "mass", (e) => e.cal.mask50.mass, 3, 0],
    ["a3n", "3-Anc NDCG", (e) => e.cal.anc3.ndcg, "p", 1], ["a3l", "3-Anc NLL", (e) => e.cal.anc3.nll, 2, -1],
    ["a1n", "1-Anc NDCG", (e) => e.cal.anc1.ndcg, "p", 1], ["env", "Env R@10", (e) => (e.cal.env || {}).r10, "p", 1],
    ["bl", "盲測 50% NDCG", (e) => e.cal.mask50_blind.ndcg, "p", 1], ["cp", "上限 50% NDCG", (e) => e.cal.mask50_cap.ndcg, "p", 1],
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
  box.innerHTML = h + `</tbody></table><div class="note" style="padding:6px 8px">綠＝比上一輪好、紅＝變差（NDCG/R@10 越高越好；loss/NLL 越低越好）。每輪評估 E1–E2 用 raw、E3 起用 EMA。</div>`;
}

function renderGate(eps, runKey) {
  const box = $("#gate");
  const e = eps.at(-1);
  const sig = `${runKey}:${eps.length}:${e?.epoch ?? ""}`;
  if (box.dataset.sig === sig) return; box.dataset.sig = sig;
  if (!e) { box.innerHTML = `<div class="empty">第一輪結束後出現。</div>`; $("#gateSub").textContent = ""; return; }
  const G = e.q_cond_gate || [], rows = e.q_cond_gate_rows || [], cols = e.q_cond_gate_cols || [];
  const flat = G.flat(), mx = Math.max(1e-6, ...flat.map((v) => Math.abs(v)));
  const lo = Math.min(...flat), hi = Math.max(...flat), rng = Math.max(1e-6, hi - lo);
  const colZh = { rating: "分級", heat_flag: "尺度旗標", heat_cap: "尺度上限", era: "時代", qual: "熱門度" };
  // 閘門從 1.0 起訓，絕對值都差不多；用整張表的 min–max 上色才看得出各花色相對看重什麼
  const color = (v) => {
    const t = (v - lo) / rng;
    const a = [26, 36, 54], b = [216, 180, 106];
    const c = a.map((x, i) => Math.round(x + (b[i] - x) * t));
    return `rgb(${c.join(",")})`;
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
  const sp = st.split || {}, hp = st.hyper || {}, vo = st.vocab || {}, bl = st.batch_layout || {};
  const kv = (k, v) => `<span class="k">${k}</span><span class="v">${v}</span>`;
  $("#splitBox").innerHTML = [
    kv("Train / Cal / Test", sp.train ? `${sp.train.toLocaleString()} / ${sp.cal.toLocaleString()} / ${sp.test.toLocaleString()}` : "—"),
    kv("Test id 範圍", sp.test_id_range ? sp.test_id_range.join(" – ") : "—"),
    kv("詞表 V + OOV", vo.V ? `${vo.V.toLocaleString()} + ${vo.O.toLocaleString()}` : "—"),
    kv("wiki 救回 / 仍缺", vo.V ? `${vo.wiki_merged} / ${vo.still_missing}` : "—"),
    kv("batch 配置", bl.B ? `${bl.B}：exact ${bl.exact} · UNK ${bl.unk} · cap ${bl.cap_pairs}×2` : "—"),
    kv("lr / epochs", hp.lr ? `${hp.lr} / ${hp.epochs}` : "—"),
    kv("dim·heads·layers·ffn", hp.dim ? `${hp.dim}·${hp.heads}·${hp.layers}·${hp.ffn}` : "—"),
    kv("輸出", esc(st.out || hp.out || "—")),
  ].join("");
  const jt = st.joint_table && st.joint_table.train;
  if (jt) {
    const rmin = st.joint_table.rare_min || 5000;
    const flags = ["activity", "tease", "flash", "sex"];
    let h = `<div class="tblwrap" style="max-height:none"><table><thead><tr><th>分級</th>${flags.map((f) => `<th>${HEAT_ZH[f]}</th>`).join("")}</tr></thead><tbody>`;
    for (const r of ["general", "sensitive", "questionable", "explicit"]) {
      h += `<tr><td>${RN_ZH[r]}</td>` + flags.map((f) => { const v = jt.joint[r][f]; return `<td class="${v < rmin ? "dn" : ""}" title="邊際 flag=${HEAT_ZH[f]}：${(jt.marginal_flag[r][f] || 0).toLocaleString()}">${v.toLocaleString()}</td>`; }).join("") + `</tr>`;
    }
    $("#jointBox").innerHTML = h + `</tbody></table></div><div class="note" style="margin-top:6px">紅字＝聯合樣本 &lt; ${rmin.toLocaleString()}（專項留出驗證）；滑過看邊際旗標數。</div>`;
  } else $("#jointBox").innerHTML = `<div class="empty">資料載入後出現。</div>`;
  let r = "";
  const rep = st.rare_report;
  if (rep && rep.length) {
    r += `<table><thead><tr><th>稀少格</th><th>留出</th><th>結果</th><th>建議</th></tr></thead><tbody>` + rep.map((x) => {
      const cls = x.status === "pass" ? "ok" : x.status === "fallback" ? "warn" : "bad";
      return `<tr><td style="font-family:var(--sans)">${RN_ZH[x.rating]}＋${HEAT_ZH[x.flag]}</td><td>${x.eval_n}</td><td><span class="pill ${cls}">${esc(x.status)}</span></td><td>${esc(x.recommended)}</td></tr>`;
    }).join("") + `</tbody></table>`;
  } else if (st.rare_cells && st.rare_cells.length) {
    r += `<div class="note">稀少聯合格（訓練完才驗證）：</div><div class="tags" style="margin:6px 0 4px">` + st.rare_cells.map((c) => `<span class="pill warn">${RN_ZH[c.rating]}＋${HEAT_ZH[c.flag]} ${c.train_joint.toLocaleString()}（留出 ${c.holdout}）</span>`).join("") + `</div>`;
  }
  const pl = st.phase_log || [];
  if (pl.length) r += `<div class="sep"></div><div class="kv">` + pl.map((p) => kv(esc(p.phase), p.secs != null ? p.secs.toFixed(1) + " s" : (st.state === "done" ? "✓" : "進行中…"))).join("") + `</div>`;
  if (st.state === "error") r += `<div class="sep"></div><div class="err">${esc(st.error || "")}\n${esc(st.traceback || "")}</div>`;
  if (st.state === "done" && st.test) {
    const t = st.test, row = (k, n) => t[k] ? kv(n, `NDCG ${pct(t[k].post_cal.ndcg)} · NLL ${num(t[k].post_cal.nll)} · mass ${num(t[k].post_cal.mass)}x`) : "";
    r += `<div class="sep"></div><div class="note">Test（只報告，不參與選模）</div><div class="kv">${row("mask50_truth", "50% 真值")}${row("anc3_truth", "3-Anc")}${row("anc1_truth", "1-Anc")}${row("mask50_blind", "50% 盲測")}${row("mask50_cap", "50% 上限")}</div>`;
  }
  $("#rareBox").innerHTML = r || `<div class="empty">—</div>`;
}

poll(true);
</script>
</body>
</html>
"""


if __name__ == "__main__":
    main()
