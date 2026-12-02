#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用 Civitai「依雜湊查版本」補 LoRA 的 metadata.json 和預覽圖。

LoRA Manager 做的事就是：算 SHA256、查
https://civitai.com/api/v1/model-versions/by-hash/{sha256}、
把結果寫成旁邊的 `<名字>.metadata.json`，並存一張預覽圖。
這裡寫出的欄位對齊它的 LoraMetadata（見 ComfyUI custom_nodes/comfyui-lora-manager
的 py/utils/models.py），墨池 lora_scan.py 才能讀到 model_name、
civitai.trainedWords、base_model。

不覆蓋已經有的 metadata.json。查不到（HTTP 404）會寫一筆
civitai_deleted 紀錄，7 天內不再查；超過 7 天才允許換成新結果。
429、5xx、連線失敗不寫檔，下次再試，並拉長間隔。

run() 是同步的，一個一個處理。要放背景請呼叫端自己開執行緒。
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

# LoRA Manager 預設 hash_chunk_size_mb = 4（py/utils/constants.py）。
HASH_CHUNK = 4 * 1024 * 1024
MIN_INTERVAL = 1.0
NOT_FOUND_TTL = 7 * 24 * 60 * 60
PREVIEW_WIDTH = 450
MAX_BACKOFF = 60.0
BY_HASH_URL = "https://civitai.com/api/v1/model-versions/by-hash/{sha256}"

# 跟 comfyui-lora-manager py/utils/model_utils.py 的對照表一樣。
_BASE_MODEL_MAPPING = {
    "sd_1.5": "SD 1.5",
    "sd-v1-5": "SD 1.5",
    "sd-v2-1": "SD 2.1",
    "sdxl": "SDXL 1.0",
    "sd-v2": "SD 2.0",
    "flux1": "Flux.1 D",
    "flux.1 d": "Flux.1 D",
    "illustrious": "Illustrious",
    "il": "Illustrious",
    "pony": "Pony",
    "Hunyuan Video": "Hunyuan Video",
}
_VIDEO_EXTS = (".mp4", ".webm", ".mov", ".avi", ".m4v")
_IMAGE_EXTS = (".jpeg", ".jpg", ".png", ".webp", ".gif")

_hash_lock = threading.Lock()
_hash_mem: dict | None = None
_backoff_step = 2.0
_next_request_at = 0.0


def determine_base_model(version_string: str | None) -> str:
    """LoRA Manager determine_base_model：對不上就原樣留著，空的當 Unknown。"""
    if not version_string:
        return "Unknown"
    version_lower = version_string.lower()
    for key, value in _BASE_MODEL_MAPPING.items():
        if key in version_lower:
            return value
    return version_string


def _as_dirs(lora_dirs):
    if isinstance(lora_dirs, (str, Path)):
        return [Path(lora_dirs)]
    return [Path(p) for p in lora_dirs]


def _iter_safetensors(lora_dirs):
    for root in _as_dirs(lora_dirs):
        if root.is_file() and root.suffix.lower() == ".safetensors":
            yield root
            continue
        if not root.is_dir():
            continue
        try:
            matches = list(root.rglob("*.safetensors"))
        except OSError:
            continue
        for path in matches:
            if path.is_file() and path.suffix.lower() == ".safetensors":
                yield path


def _meta_path(path: Path) -> Path:
    return path.with_suffix(".metadata.json")


def missing(lora_dirs) -> list[Path]:
    """還沒有 `<名字>.metadata.json` 的 .safetensors。含子資料夾。"""
    found = []
    seen = set()
    for path in _iter_safetensors(lora_dirs):
        try:
            key = os.path.normcase(str(path.resolve()))
        except OSError:
            continue
        if key in seen or _meta_path(path).is_file():
            continue
        seen.add(key)
        found.append(path)
    found.sort(key=lambda p: os.path.normcase(str(p)))
    return found


def _cache_file() -> Path:
    override = os.environ.get("MOCHI_CIVITAI_HASH_CACHE", "").strip()
    if override:
        return Path(override)
    base = os.environ.get("LOCALAPPDATA") or os.environ.get("XDG_CACHE_HOME") or tempfile.gettempdir()
    return Path(base) / "mochi" / "civitai_sha256_cache.json"


def _load_hash_mem() -> dict:
    global _hash_mem
    if _hash_mem is not None:
        return _hash_mem
    loaded: dict = {}
    path = _cache_file()
    try:
        if path.is_file():
            raw = json.loads(path.read_bytes().decode("utf-8"))
            entries = raw.get("entries") if isinstance(raw, dict) else None
            if isinstance(entries, dict):
                for key, item in entries.items():
                    loaded[str(key)] = (int(item["size"]), int(item["mtime_ns"]), str(item["sha256"]))
    except (OSError, json.JSONDecodeError, KeyError, TypeError, ValueError):
        loaded = {}
    _hash_mem = loaded
    return _hash_mem


def _save_hash_mem(mem: dict) -> None:
    payload = {
        "entries": {
            key: {"size": size, "mtime_ns": str(mtime_ns), "sha256": digest}
            for key, (size, mtime_ns, digest) in mem.items()
        }
    }
    _atomic_write(_cache_file(), _dump(payload))


def _hash_key(path: Path) -> str:
    return os.path.normcase(str(path.resolve()))


def sha256_of(path) -> str:
    """分塊算 SHA256。大小和修改時間沒變就用快取，不把整檔讀進記憶體。"""
    path = Path(path)
    st = path.stat()
    key = _hash_key(path)
    with _hash_lock:
        hit = _load_hash_mem().get(key)
        if hit and hit[0] == st.st_size and hit[1] == st.st_mtime_ns:
            return hit[2]
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            block = handle.read(HASH_CHUNK)
            if not block:
                break
            digest.update(block)
    hexdigest = digest.hexdigest()
    with _hash_lock:
        mem = _load_hash_mem()
        mem[key] = (st.st_size, st.st_mtime_ns, hexdigest)
        _save_hash_mem(mem)
    return hexdigest


def _dump(obj) -> bytes:
    return json.dumps(obj, ensure_ascii=False, indent=2).encode("utf-8")


def _atomic_write(path: Path, data: bytes) -> None:
    """先寫暫存檔再改名，避免留下半份 JSON 或半張圖。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    except Exception:
        try:
            if tmp.is_file():
                tmp.unlink()
        except OSError:
            pass
        raise


def _read_meta(path: Path):
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_bytes().decode("utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        return {"_mochi_unreadable": True}
    if not isinstance(data, dict):
        return {"_mochi_unreadable": True}
    return data


def _is_not_found_record(data: dict) -> bool:
    """LoRA Manager 查不到時的形狀：civitai_deleted、from_civitai 為假、沒有版本 id。"""
    if not isinstance(data, dict) or data.get("_mochi_unreadable"):
        return False
    if data.get("civitai_deleted") is not True or data.get("from_civitai") is not False:
        return False
    civ = data.get("civitai")
    if not isinstance(civ, dict):
        civ = {}
    if civ.get("id") or civ.get("modelId") or civ.get("trainedWords"):
        return False
    return True


def _not_found_fresh(data: dict) -> bool:
    if not _is_not_found_record(data):
        return False
    try:
        checked = float(data.get("last_checked_at") or 0)
    except (TypeError, ValueError):
        return False
    return (time.time() - checked) < NOT_FOUND_TTL


def _work_list(lora_dirs) -> list[Path]:
    """missing()，再加上超過 7 天的「查不到」紀錄（下次 run 可以再查）。"""
    chosen = list(missing(lora_dirs))
    seen = set()
    for path in chosen:
        try:
            seen.add(os.path.normcase(str(path.resolve())))
        except OSError:
            continue
    for path in _iter_safetensors(lora_dirs):
        try:
            key = os.path.normcase(str(path.resolve()))
        except OSError:
            continue
        if key in seen:
            continue
        data = _read_meta(_meta_path(path))
        if data is not None and _is_not_found_record(data) and not _not_found_fresh(data):
            chosen.append(path)
            seen.add(key)
    chosen.sort(key=lambda p: os.path.normcase(str(p)))
    return chosen


def _backoff_remaining() -> float:
    return max(0.0, _next_request_at - time.monotonic())


def _wait_turn() -> None:
    remain = _backoff_remaining()
    if remain > 0:
        time.sleep(remain)


def _penalize(retry_after: float | None = None) -> None:
    global _backoff_step, _next_request_at
    if retry_after and retry_after > 0:
        wait = min(float(retry_after), MAX_BACKOFF)
    else:
        wait = min(_backoff_step, MAX_BACKOFF)
    _next_request_at = time.monotonic() + wait
    _backoff_step = min(max(_backoff_step * 2.0, 2.0), MAX_BACKOFF)


def _reward() -> None:
    global _backoff_step
    _backoff_step = 2.0


def _header(headers, name: str):
    if not headers:
        return None
    getter = getattr(headers, "get", None)
    if callable(getter):
        value = getter(name)
        if value is None:
            value = getter(name.lower())
        if value is not None:
            return value
    if hasattr(headers, "items"):
        for key, item in headers.items():
            if str(key).lower() == name.lower():
                return item
    return None


def _retry_after(headers) -> float | None:
    value = _header(headers, "Retry-After")
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _coerce(result):
    if isinstance(result, tuple):
        status = int(result[0])
        body = result[1] if len(result) > 1 else b""
        headers = result[2] if len(result) > 2 else {}
    else:
        status = getattr(result, "status", None)
        if status is None:
            status = getattr(result, "status_code")
        status = int(status)
        body = getattr(result, "body", None)
        if body is None:
            body = getattr(result, "content", b"")
        headers = getattr(result, "headers", {}) or {}
    if isinstance(body, str):
        body = body.encode("utf-8")
    if body is None:
        body = b""
    return status, body, headers


def _default_http_get(url: str):
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "mochi-civitai-meta", "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.status, resp.read(), dict(resp.headers)
    except urllib.error.HTTPError as exc:
        try:
            body = exc.read()
        except Exception:
            body = b""
        return exc.code, body, dict(getattr(exc, "headers", {}) or {})


def _request(http_get, url: str, *, wait: bool):
    """回 (status, body, headers)；連線失敗回 None（已經記退避）。"""
    if wait:
        _wait_turn()
    getter = http_get or _default_http_get
    try:
        result = getter(url)
    except (OSError, TimeoutError, ValueError):
        _penalize()
        return None
    try:
        status, body, headers = _coerce(result)
    except (TypeError, ValueError):
        _penalize()
        return None
    if status == 429 or 500 <= status <= 599:
        _penalize(_retry_after(headers))
    return status, body, headers


def _resize_url(url: str) -> str:
    """Civitai 圖片網址的寬度參數改成約 450，不要下 original=true 的原圖。

    跟 LoRA Manager py/utils/civitai_utils.py 的 rewrite_preview_url 一樣，
    把 /original=true 換成 /width=450,optimized=true。
    """
    parts = urlsplit(url)
    path = parts.path
    if "/original=true" in path:
        path = path.replace("/original=true", f"/width={PREVIEW_WIDTH},optimized=true", 1)
    elif re.search(r"/width=\d+", path):
        path = re.sub(r"/width=\d+", f"/width={PREVIEW_WIDTH}", path, count=1)
    else:
        slash = path.rfind("/")
        if slash >= 0:
            path = path[:slash] + f"/width={PREVIEW_WIDTH}" + path[slash:]
        else:
            path = f"/width={PREVIEW_WIDTH}/" + path
    return urlunsplit((parts.scheme, parts.netloc, path, parts.query, parts.fragment))


def _is_video(image: dict) -> bool:
    if str(image.get("type") or "").lower() == "video":
        return True
    url = str(image.get("url") or "")
    return urlsplit(url).path.lower().endswith(_VIDEO_EXTS)


def _pick_image(images):
    if not isinstance(images, list):
        return None
    for image in images:
        if not isinstance(image, dict):
            continue
        url = image.get("url")
        if not isinstance(url, str) or not url or _is_video(image):
            continue
        return image
    return None


def _image_ext(url: str) -> str:
    suffix = Path(urlsplit(url).path).suffix.lower()
    if suffix in _IMAGE_EXTS:
        return suffix
    return ".jpg"


def _nsfw(image: dict) -> int:
    try:
        return int(image.get("nsfwLevel") or 0)
    except (TypeError, ValueError):
        return 0


# 跟 lora_scan.LORA_PREVIEW_EXTS 同一份（不 import lora_scan：它會連帶載入 workflows、設定檔）。
_EXISTING_PREVIEW_EXTS = (
    ".preview.png", ".preview.jpeg", ".preview.jpg", ".preview.webp",
    ".preview.mp4", ".preview.webm",
    ".png", ".jpg", ".jpeg", ".webp", ".mp4", ".webm",
)


def _existing_preview(path: Path) -> Path | None:
    """使用者自己放的、或以前抓過的預覽圖：有就沿用，不下載、不蓋掉。"""
    for ext in _EXISTING_PREVIEW_EXTS:
        cand = path.with_name(path.stem + ext)
        if cand.is_file():
            return cand
    return None


def _save_preview(path: Path, images, http_get) -> tuple[str, int]:
    have = _existing_preview(path)
    if have is not None:
        return have.resolve().as_posix(), 0
    image = _pick_image(images)
    if image is None:
        return "", 0
    url = _resize_url(str(image["url"]))
    if "original=true" in urlsplit(url).path:
        return "", 0
    dest = path.with_name(path.stem + _image_ext(url))
    got = _request(http_get, url, wait=False)
    if got is None:
        return "", 0
    status, body, _headers = got
    if status != 200 or not body:
        return "", 0
    _atomic_write(dest, body)
    return dest.resolve().as_posix(), _nsfw(image)


def _normalize_version(parsed: dict) -> dict:
    version = dict(parsed)
    words = version.get("trainedWords")
    if isinstance(words, str):
        words = [words] if words.strip() else []
    elif isinstance(words, list):
        words = [w for w in words if isinstance(w, str) and w.strip()]
    else:
        words = []
    version["trainedWords"] = words
    return version


def _not_found_payload(path: Path, digest: str, size: int) -> dict:
    now = time.time()
    # 欄位對齊使用者資料夾裡 LoRA Manager 寫的「查不到」檔（civitai 空、civitai_deleted）。
    return {
        "file_name": path.stem,
        "model_name": path.stem,
        "file_path": path.resolve().as_posix(),
        "size": size,
        "modified": now,
        "sha256": digest,
        "base_model": "Unknown",
        "preview_url": "",
        "preview_nsfw_level": 0,
        "notes": "",
        "from_civitai": False,
        "civitai": {},
        "tags": [],
        "modelDescription": "",
        "civitai_deleted": True,
        "favorite": False,
        "exclude": False,
        "db_checked": False,
        "skip_metadata_refresh": False,
        "metadata_source": None,
        "last_checked_at": now,
        "hash_status": "completed",
        "trainedWords": [],
        "usage_tips": "{}",
    }


def _success_payload(path: Path, digest: str, size: int, version: dict, preview_url: str, nsfw: int) -> dict:
    model = version.get("model") if isinstance(version.get("model"), dict) else {}
    name = model.get("name") or path.stem
    tags = model.get("tags") if isinstance(model.get("tags"), list) else []
    description = model.get("description") if isinstance(model.get("description"), str) else ""
    now = time.time()
    return {
        "file_name": path.stem,
        "model_name": str(name),
        "file_path": path.resolve().as_posix(),
        "size": size,
        "modified": now,
        "sha256": digest,
        "base_model": determine_base_model(str(version.get("baseModel") or "")),
        "preview_url": preview_url,
        "preview_nsfw_level": nsfw,
        "notes": "",
        "from_civitai": True,
        "civitai": version,
        "tags": [t for t in tags if isinstance(t, str)],
        "modelDescription": description,
        "civitai_deleted": False,
        "favorite": False,
        "exclude": False,
        "db_checked": False,
        "skip_metadata_refresh": False,
        "metadata_source": "civitai_api",
        "last_checked_at": now,
        "hash_status": "completed",
        "usage_tips": "{}",
    }


def fetch(path, *, http_get=None) -> dict:
    """查一個 LoRA。http_get(url) 回 (status, body) 或 (status, body, headers)，連線失敗請丟 OSError。

    已經有的 metadata.json 不覆蓋。只有「查不到」而且超過 7 天的紀錄會再查、再寫。
    """
    path = Path(path)
    meta_path = _meta_path(path)
    existing = _read_meta(meta_path)
    if existing is not None:
        if _not_found_fresh(existing):
            return {"status": "not_found", "cached": True, "path": str(path)}
        if not _is_not_found_record(existing):
            return {"status": "skipped", "path": str(path)}
    try:
        digest = sha256_of(path)
        size = path.stat().st_size
    except OSError as exc:
        return {"status": "error", "error": str(exc), "path": str(path)}
    got = _request(http_get, BY_HASH_URL.format(sha256=digest), wait=True)
    if got is None:
        return {"status": "error", "error": "network", "path": str(path)}
    status, body, _headers = got
    if status == 404:
        _reward()
        _atomic_write(meta_path, _dump(_not_found_payload(path, digest, size)))
        return {"status": "not_found", "path": str(path)}
    if status != 200:
        return {"status": "error", "error": f"http_{status}", "path": str(path)}
    try:
        parsed = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        _penalize()
        return {"status": "error", "error": "bad_json", "path": str(path)}
    if not isinstance(parsed, dict):
        return {"status": "error", "error": "bad_json", "path": str(path)}
    version = _normalize_version(parsed)
    preview_url, nsfw = _save_preview(path, version.get("images"), http_get)
    _reward()
    _atomic_write(meta_path, _dump(_success_payload(path, digest, size, version, preview_url, nsfw)))
    preview_name = Path(preview_url).name if preview_url else ""
    return {"status": "ok", "path": str(path), "preview": preview_name}


def _stopped(stop) -> bool:
    if stop is None:
        return False
    if callable(stop):
        return bool(stop())
    is_set = getattr(stop, "is_set", None)
    if callable(is_set):
        return bool(is_set())
    return bool(stop)


def run(lora_dirs, *, stop=None, on_progress=None, http_get=None) -> dict:
    """一個一個處理還沒有資料的 LoRA。每個之間至少隔 MIN_INTERVAL 秒。

    stop() 回真就在下一個 LoRA 之前停。間隔是一次 sleep，睡到一半不會砍掉。
    on_progress 收到 {"path", "index", "total", "status"}。
    http_get 跟 fetch 一樣，不傳就用 urllib 打 Civitai。
    超過 7 天的「查不到」紀錄也會再試一次。
    """
    targets = _work_list(lora_dirs)
    results = []
    stopped = False
    total = len(targets)
    for index, path in enumerate(targets):
        if _stopped(stop):
            stopped = True
            break
        if index > 0:
            time.sleep(max(MIN_INTERVAL, _backoff_remaining()))
            if _stopped(stop):
                stopped = True
                break
        result = fetch(path, http_get=http_get)
        results.append(result)
        if on_progress is not None:
            on_progress({
                "path": str(path),
                "index": index,
                "total": total,
                "status": result.get("status"),
            })
    return {"total": total, "done": len(results), "stopped": stopped, "results": results}
