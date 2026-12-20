"""PixAI Tagger v1.0 本地純 ONNX 圖片解析模組（免開 ComfyUI、單次推論回傳全詞表真實分數）。

模型來源（Apache-2.0）：
  - nocturna/pixai-tagger-v1.0-onnx（基於 pixai-labs/pixai-tagger-v1.0）
  - model.onnx  (~936.6 MB，FP16 權重、FP32 輸入輸出、分塊 Global Attention 省顯存)
  - config.json (~0.66 MB，官方 30,877 詞表、6 類分類與建議門檻)

執行環境（對齊內建生圖引擎的 data/ 隔離模式）：
  - 優先使用 data/tagger-runtime/（獨立 Python 3.12 + onnxruntime-directml / CoreML / CPU），
    以常駐輕量背景 worker 子程序執行，免安裝包與任何系統 Python 版本都可一鍵 GPU 加速。
  - 若尚未建立獨立環境且主程式 Python 已裝 onnxruntime，可直接程序內執行（並於設定中提供一鍵升級 GPU 加速）。
  - 閒置 45 秒自動退出 worker / 卸載 ONNX Session，100% 歸還顯存，絕不與 ComfyUI 或內建引擎搶 VRAM。

前處理與官方 RescalePadProcessor / rescale_pad 完全一致：
  1. EXIF 轉正，非 RGB 以白底合成轉 RGB。
  2. 等比例縮放至長邊 1008（bilinear），居中黑底（0,0,0）補齊 1008×1008。
  3. 轉 float32 NCHW，標準化 (x / 255 - 0.5) / 0.5（即 x / 127.5 - 1.0）。
"""
from __future__ import annotations

import atexit
import base64
import collections
import gc
import io
import json
import os
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import image_parse  # noqa: E402
from scripts import fetch_tagger_runtime as tagger_rt  # noqa: E402

MODEL_ID = "pixai-tagger-v1.0"
MODEL_DIR = ROOT / "data" / "models" / MODEL_ID
RUNTIME_DIR = tagger_rt.RUNTIME_DIR
HF_BASE = "https://huggingface.co/nocturna/pixai-tagger-v1.0-onnx/resolve/main"
FILES = {
    "config.json": {"url": f"{HF_BASE}/config.json", "min_bytes": 100_000},
    "model.onnx": {"url": f"{HF_BASE}/model.onnx", "min_bytes": 500_000_000},
}
IMG_SIZE = 1008
IDLE_UNLOAD_SEC = 45.0
USER_AGENT = "Mochi-PixAI-Tagger/1.0"
WORKER_PREFIX = "MOCHI_PIXAI_JSON:"
CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0
GPU_PROVIDERS = ("CUDAExecutionProvider", "DmlExecutionProvider", "CoreMLExecutionProvider")

_LOCK = threading.Lock()
_DL_LOCK = threading.Lock()
_SESSION: Any = None
_SESSION_DIR: str | None = None
_SESSION_PROVIDER: str = ""
_INPUT_NAME: str = "pixel_values"
_META_CACHE: dict[str, Any] = {"dir": None, "mtime": None, "data": None}
_LAST_USED: float = 0.0
_UNLOAD_TIMER: threading.Timer | None = None

_WORKER_PROC: subprocess.Popen[str] | None = None
_WORKER_PY: str = ""
_WORKER_PROVIDER: str = ""
_WORKER_STDERR: collections.deque[str] = collections.deque(maxlen=25)

_DL_STATE: dict[str, Any] = {
    "state": "idle",  # idle | installing_runtime | downloading | ready | error
    "stage": "",
    "detail": "",
    "file": "",
    "downloaded": 0,
    "total": 0,
    "pct": 0.0,
    "speed_mbps": 0.0,
    "phase_step": 1,
    "phase_total": 1,
    "error": "",
}


def _pick_providers(avail: list[str]) -> list[str]:
    order = ["CUDAExecutionProvider", "DmlExecutionProvider", "CoreMLExecutionProvider", "CPUExecutionProvider"]
    picked = [p for p in order if p in avail]
    return picked or (["CPUExecutionProvider"] if avail else [])


def _has_gpu(providers: list[str] | tuple[str, ...]) -> bool:
    return any(p in GPU_PROVIDERS for p in providers)


def host_runtime_info() -> dict[str, Any]:
    """檢查目前伺服器本身 Python 是否已安裝 onnxruntime、Pillow、numpy 及可用加速器。"""
    missing = []
    providers: list[str] = []
    for mod_name in ("numpy", "PIL", "onnxruntime"):
        try:
            m = __import__(mod_name)
            if mod_name == "onnxruntime":
                providers = list(getattr(m, "get_available_providers", lambda: [])())
        except Exception:
            missing.append("Pillow" if mod_name == "PIL" else mod_name)
    preferred = _pick_providers(providers)
    return {
        "available": len(missing) == 0,
        "missing": missing,
        "providers": providers,
        "preferred": preferred[0] if preferred else "",
    }


def runtime_info(runtime_dir: Path = RUNTIME_DIR) -> dict[str, Any]:
    """綜合檢查獨立環境（data/tagger-runtime）與主程式 Python 環境。"""
    iso = tagger_rt.runtime_meta(runtime_dir)
    host = host_runtime_info()
    can_inst = tagger_rt.can_install()
    rec_backend = tagger_rt.pick_backend()
    if iso is not None:
        iso_provs = list(iso.get("providers") or [])
        iso_pref = str(iso.get("preferred") or (_pick_providers(iso_provs)[0] if iso_provs else ""))
        return {
            "available": True,
            "runtime_ready": True,
            "runtime_backend": str(iso.get("backend") or ""),
            "host_available": host["available"],
            "can_install": can_inst,
            "can_upgrade_gpu": False,
            "missing": [],
            "providers": iso_provs,
            "preferred": iso_pref,
            "isolated": True,
        }
    can_upgrade = bool(can_inst and not _has_gpu(host["providers"]) and rec_backend in ("cuda13", "cuda12", "coreml"))
    return {
        "available": bool(host["available"] or can_inst),
        "runtime_ready": False,
        "runtime_backend": "",
        "recommended_backend": rec_backend,
        "runtime_size_label": tagger_rt.DOWNLOAD_LABEL_BY.get(rec_backend, "~60 MB"),
        "host_available": host["available"],
        "can_install": can_inst,
        "can_upgrade_gpu": can_upgrade,
        "missing": [] if can_inst else host["missing"],
        "providers": host["providers"],
        "preferred": host["preferred"],
        "isolated": False,
    }


def is_downloaded(model_dir: Path = MODEL_DIR) -> bool:
    for fn, spec in FILES.items():
        p = model_dir / fn
        try:
            if not p.is_file() or p.stat().st_size < spec["min_bytes"]:
                return False
        except OSError:
            return False
    return True


def status(model_dir: Path = MODEL_DIR, runtime_dir: Path = RUNTIME_DIR) -> dict[str, Any]:
    rt = runtime_info(runtime_dir)
    done = is_downloaded(model_dir)
    with _DL_LOCK:
        dl = dict(_DL_STATE)
    busy_dl = dl["state"] in ("installing_runtime", "downloading")
    if done and (rt["runtime_ready"] or rt["host_available"]) and not busy_dl and dl["state"] != "error":
        dl["state"] = "ready"
        dl["pct"] = 100.0
        dl["error"] = ""
    worker_alive = _WORKER_PROC is not None and _WORKER_PROC.poll() is None
    active_provider = (_WORKER_PROVIDER if worker_alive else "") or _SESSION_PROVIDER or rt["preferred"]
    return {
        "model": MODEL_ID,
        "available": rt["available"],
        "ready": bool(done and (rt["runtime_ready"] or rt["host_available"])),
        "runtime_ready": rt["runtime_ready"],
        "runtime_backend": rt["runtime_backend"],
        "recommended_backend": rt.get("recommended_backend", rt["runtime_backend"]),
        "runtime_size_label": rt.get("runtime_size_label", ""),
        "host_available": rt["host_available"],
        "can_install": rt["can_install"],
        "can_upgrade_gpu": rt["can_upgrade_gpu"],
        "isolated": rt["isolated"],
        "missing": rt["missing"],
        "downloaded": done,
        "loaded": bool(worker_alive or _SESSION is not None),
        "provider": active_provider,
        "download": dl,
    }


def _set_dl(**patch: Any) -> None:
    with _DL_LOCK:
        _DL_STATE.update(patch)


def _download_one(url: str, dest: Path, min_bytes: int, label: str) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_file() and dest.stat().st_size >= min_bytes:
        return
    part = dest.with_suffix(dest.suffix + ".part")
    existing = part.stat().st_size if part.is_file() else 0
    headers = {"User-Agent": USER_AGENT}
    if existing > 0:
        headers["Range"] = f"bytes={existing}-"
    req = urllib.request.Request(url, headers=headers)
    t_start = time.monotonic()
    session_bytes = 0
    with urllib.request.urlopen(req, timeout=60) as resp:
        code = getattr(resp, "status", 200)
        if code == 206:
            mode = "ab"
            rem = int(resp.headers.get("Content-Length") or 0)
            total = existing + rem if rem else 0
            done = existing
        else:
            mode = "wb"
            total = int(resp.headers.get("Content-Length") or 0)
            done = 0
        _set_dl(
            state="downloading",
            stage="downloading_model",
            detail=label,
            file=label,
            downloaded=done,
            total=total,
            pct=round(100.0 * done / total, 1) if total else 0.0,
            speed_mbps=0.0,
            error="",
        )
        with part.open(mode) as fh:
            while True:
                chunk = resp.read(512 * 1024)
                if not chunk:
                    break
                fh.write(chunk)
                done += len(chunk)
                session_bytes += len(chunk)
                dt = max(0.05, time.monotonic() - t_start)
                _set_dl(
                    downloaded=done,
                    total=total,
                    pct=round(100.0 * done / total, 1) if total else 0.0,
                    speed_mbps=round(session_bytes / dt / 1e6, 1),
                )
    size = part.stat().st_size if part.is_file() else 0
    if size < min_bytes:
        raise OSError(f"{label} 下載不完整（僅 {size} bytes）")
    os.replace(part, dest)


def ensure_runtime(runtime_dir: Path = RUNTIME_DIR, *, backend: str | None = None) -> dict[str, Any]:
    """確保 data/tagger-runtime/ 獨立 ONNX 環境已就緒。"""
    existing = tagger_rt.runtime_meta(runtime_dir)
    if existing is not None and (not backend or existing.get("backend") == backend):
        return existing

    def _on_progress(stage: str, pct: float, detail: str = "") -> None:
        _set_dl(
            state="installing_runtime",
            stage=stage,
            detail=detail,
            file="",
            pct=round(float(pct), 1),
            speed_mbps=0.0,
            error="",
        )

    _set_dl(state="installing_runtime", stage="starting", detail="", file="", pct=5.0, speed_mbps=0.0, error="")
    try:
        meta = tagger_rt.install(runtime_dir, backend, progress=_on_progress)
        return meta
    except Exception as exc:
        _set_dl(state="error", error=str(exc)[:240])
        raise


def ensure_model(model_dir: Path = MODEL_DIR) -> Path:
    """確保 PixAI v1.0 ONNX 與 config.json 已就位（支援斷點續傳與並發防重）。"""
    if is_downloaded(model_dir):
        _set_dl(state="ready", stage="", detail="", file="", pct=100.0, speed_mbps=0.0, error="")
        return model_dir
    with _LOCK:
        if is_downloaded(model_dir):
            _set_dl(state="ready", stage="", detail="", file="", pct=100.0, speed_mbps=0.0, error="")
            return model_dir
        try:
            for fn in ("config.json", "model.onnx"):
                spec = FILES[fn]
                _download_one(spec["url"], model_dir / fn, spec["min_bytes"], fn)
            _set_dl(state="ready", stage="", detail="", file="", pct=100.0, speed_mbps=0.0, error="")
            return model_dir
        except Exception as exc:
            _set_dl(state="error", error=str(exc)[:240])
            raise


def start_background_download(model_dir: Path = MODEL_DIR, runtime_dir: Path = RUNTIME_DIR) -> dict[str, Any]:
    """啟動背景安裝（獨立 GPU 環境 + 模型下載；供前端一鍵按鈕呼叫，立即回傳目前狀態）。"""
    st = status(model_dir, runtime_dir)
    need_rt = bool(st["can_install"] and not st["runtime_ready"] and (not st["host_available"] or st["can_upgrade_gpu"]))
    need_model = not st["downloaded"]
    if not need_rt and not need_model:
        return st
    total_phases = (1 if need_rt else 0) + (1 if need_model else 0)
    with _DL_LOCK:
        if _DL_STATE["state"] in ("installing_runtime", "downloading"):
            return status(model_dir, runtime_dir)
        _DL_STATE.update(
            state="installing_runtime" if need_rt else "downloading",
            stage="starting" if need_rt else "downloading_model",
            detail="",
            file="" if need_rt else "config.json",
            downloaded=0,
            total=0,
            pct=4.0 if need_rt else 0.0,
            speed_mbps=0.0,
            phase_step=1,
            phase_total=total_phases,
            error="",
        )

    def _run() -> None:
        try:
            if need_rt:
                ensure_runtime(runtime_dir)
            if need_model:
                _set_dl(
                    state="downloading",
                    stage="downloading_model",
                    detail="config.json",
                    file="config.json",
                    downloaded=0,
                    total=0,
                    pct=0.0,
                    speed_mbps=0.0,
                    phase_step=2 if need_rt else 1,
                    phase_total=total_phases,
                )
                ensure_model(model_dir)
            else:
                _set_dl(state="ready", stage="", detail="", file="", pct=100.0, speed_mbps=0.0, error="")
            # 若先前在主程式載入過 CPU session，裝好獨立 GPU 環境後釋放舊 session
            if need_rt:
                unload()
        except Exception:
            pass

    threading.Thread(target=_run, name="pixai-tagger-setup", daemon=True).start()
    return status(model_dir, runtime_dir)


start_background_setup = start_background_download


def load_meta(model_dir: Path = MODEL_DIR) -> dict[str, Any]:
    """讀取官方 config.json 的 30,877 標籤清單、6 類切分與預設門檻。"""
    cfg_path = model_dir / "config.json"
    mtime = cfg_path.stat().st_mtime
    key = str(model_dir)
    if _META_CACHE["dir"] == key and _META_CACHE["mtime"] == mtime and _META_CACHE["data"] is not None:
        return _META_CACHE["data"]
    raw = json.loads(cfg_path.read_text(encoding="utf-8"))
    tags: list[str] = list(raw.get("tags") or [])
    splits: list[tuple[str, int]] = [(str(c), int(n)) for c, n in (raw.get("tags_split") or [])]
    slices: dict[str, tuple[int, int]] = {}
    pos = 0
    for cat, cnt in splits:
        slices[cat] = (pos, pos + cnt)
        pos += cnt
    meta = {
        "tags": tags,
        "splits": splits,
        "slices": slices,
        "best_thresholds": dict(raw.get("category_best_threshold") or {}),
        "img_size": int(raw.get("img_size") or IMG_SIZE),
    }
    _META_CACHE.update(dir=key, mtime=mtime, data=meta)
    return meta


def _stop_worker_locked() -> None:
    global _WORKER_PROC, _WORKER_PY, _WORKER_PROVIDER
    proc = _WORKER_PROC
    _WORKER_PROC = None
    _WORKER_PY = ""
    _WORKER_PROVIDER = ""
    if proc is None:
        return
    try:
        if proc.poll() is None and proc.stdin is not None:
            proc.stdin.write(json.dumps({"cmd": "quit"}) + "\n")
            proc.stdin.flush()
            proc.stdin.close()
    except Exception:
        pass
    try:
        proc.wait(timeout=3.0)
    except Exception:
        try:
            proc.terminate()
            proc.wait(timeout=2.0)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass


def unload() -> None:
    """手動或閒置自動釋放 ONNX Session 與獨立 worker 子程序（100% 歸還顯存）。"""
    global _SESSION, _SESSION_DIR, _SESSION_PROVIDER, _UNLOAD_TIMER
    with _LOCK:
        if _UNLOAD_TIMER is not None:
            _UNLOAD_TIMER.cancel()
            _UNLOAD_TIMER = None
        _stop_worker_locked()
        if _SESSION is not None:
            _SESSION = None
            _SESSION_DIR = None
            _SESSION_PROVIDER = ""
            gc.collect()


atexit.register(unload)


def _schedule_unload() -> None:
    global _UNLOAD_TIMER
    if _UNLOAD_TIMER is not None:
        _UNLOAD_TIMER.cancel()

    def _check() -> None:
        if time.monotonic() - _LAST_USED >= IDLE_UNLOAD_SEC - 0.5:
            unload()

    t = threading.Timer(IDLE_UNLOAD_SEC, _check)
    t.daemon = True
    t.start()
    _UNLOAD_TIMER = t


def _get_session(model_dir: Path = MODEL_DIR):
    global _SESSION, _SESSION_DIR, _SESSION_PROVIDER, _INPUT_NAME, _LAST_USED
    key = str(model_dir)
    if _SESSION is not None and _SESSION_DIR == key:
        _LAST_USED = time.monotonic()
        _schedule_unload()
        return _SESSION, _INPUT_NAME, _SESSION_PROVIDER

    import onnxruntime as ort

    try:
        if hasattr(ort, "preload_dlls"):
            ort.preload_dlls()
    except Exception:
        pass

    avail = ort.get_available_providers()
    providers = _pick_providers(avail)
    opts = ort.SessionOptions()
    opts.log_severity_level = 3
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    # Microsoft DirectML 官方建議：關閉 mem_pattern 並使用順序執行，避免大型 ViT 顯存異常或崩潰。
    if "DmlExecutionProvider" in providers:
        opts.enable_mem_pattern = False
        opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL

    onnx_path = str(model_dir / "model.onnx")

    # 若 CUDA/DML 初始化失敗（例如缺 cuDNN DLL 或驅動異常），自動安全退回 CPUExecutionProvider，絕不當機。
    sess = None
    last_err: Exception | None = None
    for cand in (providers, ["CPUExecutionProvider"]):
        try:
            sess = ort.InferenceSession(onnx_path, sess_options=opts, providers=cand)
            break
        except Exception as exc:
            last_err = exc
    if sess is None:
        raise RuntimeError(f"無法載入 PixAI Tagger ONNX：{last_err}")
    active = (sess.get_providers() or ["CPUExecutionProvider"])[0]
    in_name = sess.get_inputs()[0].name
    _SESSION = sess
    _SESSION_DIR = key
    _SESSION_PROVIDER = active
    _INPUT_NAME = in_name
    _LAST_USED = time.monotonic()
    _schedule_unload()
    return sess, in_name, active


def preprocess(img_bytes: bytes, size: int = IMG_SIZE):
    """與官方 RescalePadProcessor / rescale_pad 100% 一致的純 Pillow + NumPy 前處理。"""
    import numpy as np
    from PIL import Image, ImageOps

    with Image.open(io.BytesIO(img_bytes)) as raw_im:
        im = ImageOps.exif_transpose(raw_im)
        if im.mode != "RGB":
            rgba = im.convert("RGBA")
            canvas_w = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
            canvas_w.alpha_composite(rgba)
            im = canvas_w.convert("RGB")
        w, h = im.size
        if w != size or h != size:
            r = min(size / h, size / w)
            new_w = max(1, int(w * r))
            new_h = max(1, int(h * r))
            resized = im.resize((new_w, new_h), Image.Resampling.BILINEAR)
            pad = Image.new("RGB", (size, size), (0, 0, 0))
            left = (size - new_w) // 2
            top = (size - new_h) // 2
            pad.paste(resized, (left, top))
            im = pad
        arr = np.asarray(im, dtype=np.float32)  # (H, W, 3), 0..255
    arr = arr / 127.5 - 1.0
    arr = np.transpose(arr, (2, 0, 1))[None, ...]  # (1, 3, H, W)
    return np.ascontiguousarray(arr, dtype=np.float32)


def _parse_excludes(text: str) -> set[str]:
    out: set[str] = set()
    for part in str(text or "").replace("，", ",").replace("\n", ",").split(","):
        s = part.strip().lower()
        if not s:
            continue
        out.add(s)
        out.add(s.replace(" ", "_"))
        out.add(s.replace("_", " "))
    return out


def postprocess(
    probs,
    meta: dict[str, Any],
    settings: dict[str, Any],
    *,
    sure_threshold: float = image_parse.SURE,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """將 30,877 維機率向量轉成與 image_parse.py 相容的 tags 結構＋附帶分類摘要。"""
    import numpy as np

    p = np.asarray(probs, dtype=np.float32).reshape(-1)
    # 兼容萬一有輸出為 raw logits 的 onnx 檔
    if p.size and (float(p.min()) < -0.01 or float(p.max()) > 1.01):
        p = 1.0 / (1.0 + np.exp(-np.clip(p, -20.0, 20.0)))

    tags_list: list[str] = meta["tags"]
    slices: dict[str, tuple[int, int]] = meta["slices"]
    best_th: dict[str, float] = meta["best_thresholds"]
    excl = _parse_excludes(settings.get("exclude", ""))
    gen_th = float(settings.get("threshold", image_parse.DEFAULTS["threshold"]))
    char_th = float(settings.get("characterThreshold", image_parse.DEFAULTS["characterThreshold"]))
    sure_th = max(gen_th, float(sure_threshold))

    def _collect(cat: str, th: float, limit: int = 200) -> list[tuple[str, float]]:
        if cat not in slices or th >= 1.0:
            return []
        lo, hi = slices[cat]
        sub = p[lo:hi]
        hit = np.nonzero(sub >= th)[0]
        if hit.size == 0:
            return []
        order = hit[np.argsort(-sub[hit])]
        res: list[tuple[str, float]] = []
        for k in order[:limit]:
            nm = tags_list[lo + int(k)]
            nl = nm.lower()
            if nl in excl or nl.replace("_", " ") in excl:
                continue
            res.append((nm, float(sub[int(k)])))
        return res

    # 主輸出：角色在前、一般視覺詞在後（各依信心分數由高到低排），與 WD14 / parse.js 完全相容。
    chars = _collect("character", char_th, limit=30)
    gens = _collect("general", gen_th, limit=180)
    seen: set[str] = set()
    items: list[dict[str, Any]] = []
    for cat, pairs in (("character", chars), ("general", gens)):
        for nm, sc in pairs:
            if nm in seen:
                continue
            seen.add(nm)
            items.append(
                {
                    "tag": nm,
                    "sure": bool(sc >= (max(char_th, sure_th) if cat == "character" else sure_th)),
                    "score": round(sc, 4),
                    "category": cat,
                }
            )

    # 額外附帶：畫風（style）、作品（copyright）與分級（rating），供進階介面顯示
    styles = [{"tag": nm, "score": round(sc, 4)} for nm, sc in _collect("style", float(best_th.get("style", 0.15)), limit=8)]
    copyrights = [{"tag": nm, "score": round(sc, 4)} for nm, sc in _collect("copyright", float(best_th.get("copyright", 0.24)), limit=6)]
    rating = ""
    if "rating" in slices:
        lo, hi = slices["rating"]
        if hi > lo:
            r_idx = int(np.argmax(p[lo:hi]))
            rating = tags_list[lo + r_idx]

    return items, {"style": styles, "copyright": copyrights, "rating": rating}


def _parse_inprocess(img_bytes: bytes, settings: dict[str, Any], model_dir: Path) -> dict[str, Any]:
    t0 = time.monotonic()
    meta = load_meta(model_dir)
    tensor = preprocess(img_bytes, size=meta["img_size"])
    with _LOCK:
        sess, in_name, provider = _get_session(model_dir)
        probs = sess.run(None, {in_name: tensor})[0]
    tags, extra = postprocess(probs, meta, settings)
    ms = round((time.monotonic() - t0) * 1000.0, 1)
    return {
        "tags": tags,
        "extra": extra,
        "settings": settings,
        "tiers": image_parse.tiers(settings),
        "engine": "pixai_onnx",
        "provider": provider,
        "ms": ms,
    }


def _read_worker_json(proc: subprocess.Popen[str]) -> dict[str, Any]:
    assert proc.stdout is not None
    while True:
        line = proc.stdout.readline()
        if not line:
            tail = " | ".join(_WORKER_STDERR)
            raise RuntimeError(f"PixAI Tagger worker 已中斷（exit={proc.poll()}）{': ' + tail if tail else ''}")
        if line.startswith(WORKER_PREFIX):
            return json.loads(line[len(WORKER_PREFIX) :])


def _ensure_worker_locked(py_exe: Path) -> subprocess.Popen[str]:
    global _WORKER_PROC, _WORKER_PY, _WORKER_PROVIDER
    key = str(py_exe)
    if _WORKER_PROC is not None and _WORKER_PROC.poll() is None and _WORKER_PY == key:
        return _WORKER_PROC
    _stop_worker_locked()
    _WORKER_STDERR.clear()
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith("PYTHON") and k != "VIRTUAL_ENV"
    }
    env.update(PYTHONUTF8="1", PYTHONUNBUFFERED="1", PYTHONDONTWRITEBYTECODE="1")
    proc = subprocess.Popen(
        [str(py_exe), "-I", "-B", str(Path(__file__).resolve()), "--worker"],
        cwd=str(ROOT),
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        creationflags=CREATE_NO_WINDOW,
    )

    def _drain_stderr(stream) -> None:
        try:
            for ln in stream:
                s = ln.strip()
                if s:
                    _WORKER_STDERR.append(s)
        except Exception:
            pass

    if proc.stderr is not None:
        threading.Thread(target=_drain_stderr, args=(proc.stderr,), name="pixai-worker-err", daemon=True).start()

    hello = _read_worker_json(proc)
    if not hello.get("ready"):
        _WORKER_PROC = proc
        _stop_worker_locked()
        raise RuntimeError(f"PixAI Tagger worker 啟動失敗：{hello}")
    _WORKER_PROC = proc
    _WORKER_PY = key
    provs = list(hello.get("providers") or [])
    _WORKER_PROVIDER = _pick_providers(provs)[0] if provs else ""
    return proc


def _parse_via_worker(py_exe: Path, img_bytes: bytes, settings: dict[str, Any], model_dir: Path) -> dict[str, Any]:
    global _LAST_USED, _WORKER_PROVIDER
    req_line = (
        json.dumps(
            {
                "cmd": "parse",
                "model_dir": str(model_dir),
                "image_b64": base64.b64encode(img_bytes).decode("ascii"),
                "settings": settings,
            },
            ensure_ascii=False,
        )
        + "\n"
    )
    with _LOCK:
        last_err: Exception | None = None
        for attempt in range(2):
            try:
                proc = _ensure_worker_locked(py_exe)
                assert proc.stdin is not None
                proc.stdin.write(req_line)
                proc.stdin.flush()
                resp = _read_worker_json(proc)
                if not resp.get("ok"):
                    raise image_parse.ParseError(str(resp.get("error") or "PixAI Tagger 推論失敗"), str(resp.get("code") or "pixai_error"))
                out = dict(resp["result"])
                _WORKER_PROVIDER = str(out.get("provider") or _WORKER_PROVIDER)
                _LAST_USED = time.monotonic()
                _schedule_unload()
                return out
            except image_parse.ParseError:
                raise
            except Exception as exc:
                last_err = exc
                _stop_worker_locked()
                if attempt == 1:
                    raise image_parse.ParseError(f"PixAI Tagger 獨立環境執行失敗：{last_err}", "pixai_worker_error") from exc
    raise image_parse.ParseError("PixAI Tagger 獨立環境執行失敗", "pixai_worker_error")


def parse_bytes(
    img_bytes: bytes,
    raw_settings: dict[str, Any] | None = None,
    *,
    model_dir: Path = MODEL_DIR,
    runtime_dir: Path = RUNTIME_DIR,
) -> dict[str, Any]:
    """對單張圖片位元組執行 PixAI v1.0 ONNX 推論並回傳標準解析結果。"""
    settings = image_parse.clean_settings({**(raw_settings or {}), "model": MODEL_ID})

    # 1. 若已有獨立環境（data/tagger-runtime），優先使用（GPU CUDA / CoreML + 完整顯存釋放）
    if tagger_rt.runtime_ready(runtime_dir):
        if not is_downloaded(model_dir):
            _set_dl(phase_step=1, phase_total=1)
        ensure_model(model_dir)
        return _parse_via_worker(tagger_rt.runtime_python(runtime_dir), img_bytes, settings, model_dir)

    # 2. 若主程式 Python 已裝齊套件，直接程序內執行（不阻擋使用者）
    host = host_runtime_info()
    if host["available"]:
        if not is_downloaded(model_dir):
            _set_dl(phase_step=1, phase_total=1)
        ensure_model(model_dir)
        return _parse_inprocess(img_bytes, settings, model_dir)

    # 3. 主程式缺套件（例如免安裝包或乾淨環境）：自動建立 data/tagger-runtime/ 再用 worker 執行
    if tagger_rt.can_install():
        need_model = not is_downloaded(model_dir)
        total_phases = 2 if need_model else 1
        _set_dl(phase_step=1, phase_total=total_phases)
        ensure_runtime(runtime_dir)
        if need_model:
            _set_dl(phase_step=2, phase_total=total_phases, state="downloading", stage="downloading_model", pct=0.0, speed_mbps=0.0)
        ensure_model(model_dir)
        return _parse_via_worker(tagger_rt.runtime_python(runtime_dir), img_bytes, settings, model_dir)

    miss = ", ".join(host["missing"])
    raise image_parse.ParseError(
        f"本機 Python 缺少 PixAI Tagger 套件（{miss}）：請安裝 onnxruntime、pillow 與 numpy（或改選 WD14 模型）",
        "no_pixai_runtime",
    )


def _emit_worker(obj: dict[str, Any]) -> None:
    sys.stdout.write(WORKER_PREFIX + json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _worker_main() -> int:
    """常駐子程序主迴圈（供 data/tagger-runtime/venv Python 呼叫）。"""
    host = host_runtime_info()
    _emit_worker({"ready": True, "providers": host["providers"]})
    for raw_line in sys.stdin:
        s = raw_line.strip()
        if not s:
            continue
        try:
            msg = json.loads(s)
        except Exception as exc:
            _emit_worker({"ok": False, "error": f"無效請求：{exc}", "code": "bad_request"})
            continue
        cmd = msg.get("cmd")
        if cmd == "quit":
            unload()
            return 0
        if cmd == "parse":
            try:
                img_bytes = base64.b64decode(msg["image_b64"])
                settings = image_parse.clean_settings({**(msg.get("settings") or {}), "model": MODEL_ID})
                m_dir = Path(msg.get("model_dir") or MODEL_DIR)
                result = _parse_inprocess(img_bytes, settings, m_dir)
                _emit_worker({"ok": True, "result": result})
            except Exception as exc:
                code = getattr(exc, "code", "pixai_error")
                _emit_worker({"ok": False, "error": str(exc), "code": code})
        else:
            _emit_worker({"ok": False, "error": f"未知指令：{cmd}", "code": "bad_cmd"})
    unload()
    return 0


if __name__ == "__main__":
    if "--worker" in sys.argv:
        raise SystemExit(_worker_main())
    print(json.dumps(status(), ensure_ascii=False, indent=2))
