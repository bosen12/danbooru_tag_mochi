#!/usr/bin/env python3
"""User ComfyUI API-workflow profiles. Original JSON is never mutated at generate time."""
from __future__ import annotations

import copy
import hashlib
import json
import os
import re
import tempfile
import threading
import time
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

import file_lock

ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("WORKFLOW_DATA_DIR") or ROOT / "data" / "workflows")
SETTINGS_PATH = Path(os.environ.get("APP_SETTINGS") or ROOT / "data" / "settings.json")
DEFAULT_COMFY_API = "http://127.0.0.1:8188"
MAX_WORKFLOW_BYTES = 5 * 1024 * 1024
_ID_RE = re.compile(r"[^a-z0-9]+")
_STORE_LOCK = threading.RLock()


class WorkflowError(ValueError):
    def __init__(self, message: str, code: str = "invalid"):
        super().__init__(message)
        self.code = code


def classify_workflow(data) -> str:
    if not isinstance(data, dict) or not data:
        return "invalid"
    nodes = data.get("nodes")
    links = data.get("links")
    if isinstance(nodes, list) and isinstance(links, list):
        return "ui"
    api_nodes = 0
    for key, node in data.items():
        if str(key).startswith("_"):
            continue
        if not isinstance(node, dict) or not node.get("class_type"):
            continue
        if not isinstance(node.get("inputs"), dict):
            continue
        api_nodes += 1
    return "api" if api_nodes else "invalid"


def require_api_workflow(data) -> dict:
    kind = classify_workflow(data)
    if kind == "ui":
        raise WorkflowError(
            "這是一般 ComfyUI workflow，不是 API 格式。"
            "請在 ComfyUI 用「檔案 → 匯出工作流 (API)」再匯入。",
            "ui_format",
        )
    if kind != "api":
        raise WorkflowError("不是有效的 ComfyUI API workflow JSON。", "invalid")
    return data


def _node(workflow: dict, nid: str):
    if not isinstance(workflow, dict):
        return None
    if nid in workflow:
        return workflow[nid]
    if str(nid) in workflow:
        return workflow[str(nid)]
    return None


def mapping_ready(mapping) -> bool:
    pos = (mapping or {}).get("positive") or {}
    if not isinstance(pos, dict):
        return False
    if (pos.get("mode") or "control") == "keep":
        return False
    return bool(pos.get("node") and pos.get("input"))


def apply_mapping(workflow: dict, mapping: dict | None, values: dict | None) -> dict:
    require_api_workflow(workflow)
    runtime = copy.deepcopy(workflow)
    mapping = mapping or {}
    values = values or {}

    def patch(field: str, value, spec=None):
        spec = spec if spec is not None else mapping.get(field)
        if not isinstance(spec, dict):
            return
        default_mode = "control" if field == "positive" else "keep"
        if (spec.get("mode") or default_mode) == "keep":
            return
        if value is None:
            return
        nid = str(spec.get("node") or "")
        inp = str(spec.get("input") or "")
        node = _node(runtime, nid)
        if not isinstance(node, dict):
            raise WorkflowError(f"mapping 指向不存在的 node {nid}", "missing_node")
        inputs = node.get("inputs")
        if not isinstance(inputs, dict) or inp not in inputs:
            raise WorkflowError(f"node {nid} 沒有 input「{inp}」", "missing_input")
        inputs[inp] = value
        # CLIPTextEncodeSDXL 有 text_g / text_l，只改一個會讓另一邊留舊詞。
        if field in ("positive", "negative"):
            for extra in ("text", "text_g", "text_l"):
                if extra != inp and extra in inputs and not _is_link(inputs.get(extra)):
                    inputs[extra] = value

    patch("positive", values.get("positive"))
    patch("negative", values.get("negative"))
    if "seed" in values:
        patch("seed", values.get("seed"))
        # 兩段式（Hires）、KSamplerAdvanced 加細節器：每一個取樣器的種子都要換，
        # 否則只有第一個跟著變，作品冊記的種子也對不上實際用的。
        seed_spec = mapping.get("seed") if isinstance(mapping.get("seed"), dict) else {}
        if (seed_spec.get("mode") or "keep") == "control":
            for extra in seed_spec.get("also") or []:
                if isinstance(extra, dict):
                    patch("seed", values.get("seed"), {**extra, "mode": "control"})
    if "width" in values:
        patch("width", values.get("width"))
    if "height" in values:
        patch("height", values.get("height"))
    patch("checkpoint", values.get("checkpoint"))

    lora_specs = mapping.get("loras")
    lora_vals = values.get("loras") or []
    if isinstance(lora_specs, list):
        for i, spec in enumerate(lora_specs):
            if not isinstance(spec, dict):
                continue
            if (spec.get("mode") or "keep") == "keep":
                continue
            node = _node(runtime, str(spec.get("node") or ""))
            inputs = node.get("inputs") if isinstance(node, dict) else None
            if i >= len(lora_vals):
                # 交給面板管、面板這一格卻沒選（或強度 0）：這個節點不起作用。以前照留工作流原本的 LoRA，
                # 畫面上明明沒選，印出來卻套著它。
                if isinstance(inputs, dict):
                    for key in ("strength_model", "strength_clip"):
                        if key in inputs and not _is_link(inputs.get(key)):
                            inputs[key] = 0.0
                continue
            pair = lora_vals[i]
            name, strength = (pair[0], pair[1]) if isinstance(pair, (list, tuple)) and len(pair) >= 2 else (pair, None)
            patch("lora", name, spec)
            strength_input = spec.get("strengthInput")
            if strength_input and strength is not None:
                patch("lora-strength", float(strength), {**spec, "input": strength_input})
                # LoraLoader 的文字編碼端也照同一個強度（內建流程也是兩邊一樣）：以前只改 model 端，clip 端停在原本的值。
                if strength_input == "strength_model" and isinstance(inputs, dict) and "strength_clip" in inputs and not _is_link(inputs.get("strength_clip")):
                    inputs["strength_clip"] = float(strength)
    return runtime


# 沒設定位址時自動找 ComfyUI：一般版預設 8188，ComfyUI Desktop 預設 8000。
# 以前固定 8188，用 Desktop 的人第一次打開只看到「Comfy 未連」，得自己找地方改網址。
COMFY_CANDIDATES = ("http://127.0.0.1:8188", "http://127.0.0.1:8000")
_DETECT = {"base": "", "t": 0.0}
_DETECT_LOCK = threading.Lock()


def _comfy_answers(base: str, timeout: float = 0.6) -> bool:
    try:
        with urllib.request.urlopen(base + "/system_stats", timeout=timeout) as resp:
            return resp.status == 200 and b"system" in resp.read(4096)
    except Exception:
        return False


def detect_comfy_base() -> str:
    """找到的記 30 秒（找不到記 5 秒），不必每個請求都探一次；連著的那個掛了，下次換一個。"""
    now = time.time()
    with _DETECT_LOCK:
        if _DETECT["base"] and now - _DETECT["t"] < (30 if _DETECT.get("ok") else 5):
            return _DETECT["base"]
    found = next((c for c in COMFY_CANDIDATES if _comfy_answers(c)), "")
    with _DETECT_LOCK:
        _DETECT.update(base=found or COMFY_CANDIDATES[0], t=time.time(), ok=bool(found))
        return _DETECT["base"]


def normalize_comfy_url(raw: str | None) -> str:
    text = str(raw or "").strip()
    if not text:
        return DEFAULT_COMFY_API
    if "://" not in text:
        # javascript:alert(1) 這種沒有 // 的 scheme，不要誤加成 http://javascript:alert(1)
        if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", text) and not text.lower().startswith("localhost"):
            raise WorkflowError("ComfyUI 網址只接受 http 或 https。", "bad_url")
        text = "http://" + text
    parsed = urllib.parse.urlparse(text)
    if parsed.scheme not in ("http", "https"):
        raise WorkflowError("ComfyUI 網址只接受 http 或 https。", "bad_url")
    if parsed.username or parsed.password:
        raise WorkflowError("ComfyUI 網址不能帶帳號密碼。", "bad_url")
    if not parsed.hostname:
        raise WorkflowError("ComfyUI 網址缺少主機名稱。", "bad_url")
    host = parsed.hostname
    try:
        port = parsed.port
    except ValueError as exc:
        raise WorkflowError("ComfyUI 網址不是有效的 http(s) 位址。", "bad_url") from exc
    url_host = f"[{host}]" if ":" in host else host
    if port:
        netloc = f"{url_host}:{port}"
    else:
        netloc = url_host
    path = parsed.path.rstrip("/")
    if path in ("", "/"):
        path = ""
    return urllib.parse.urlunparse((parsed.scheme, netloc, path, "", "", "")).rstrip("/")


def combo_list(object_info: dict | None, class_type: str, field: str) -> list[str]:
    """object_info 的下拉清單。舊版第一格就是檔名陣列；新版是 ["COMBO", {"options": [...]}]。"""
    node = (object_info or {}).get(class_type) or {}
    spec = ((node.get("input") or {}).get("required") or {}).get(field) or []
    names: list = []
    if spec and isinstance(spec[0], list):
        names = spec[0]
    elif len(spec) > 1 and isinstance(spec[1], dict):
        options = spec[1].get("options")
        if isinstance(options, list):
            names = options
    return [str(n) for n in names if n]


def _is_link(value) -> bool:
    return (
        isinstance(value, list)
        and len(value) == 2
        and (isinstance(value[0], (str, int)))
        and isinstance(value[1], int)
    )


def inspect_nodes(workflow: dict) -> list[dict]:
    require_api_workflow(workflow)
    out = []
    for nid, node in workflow.items():
        if str(nid).startswith("_") or not isinstance(node, dict):
            continue
        class_type = str(node.get("class_type") or "")
        if not class_type:
            continue
        title = str(((node.get("_meta") or {}).get("title")) or class_type)
        inputs = []
        for name, value in (node.get("inputs") or {}).items():
            inputs.append(
                {
                    "name": str(name),
                    "value": value if not _is_link(value) else value,
                    "kind": "link" if _is_link(value) else "widget",
                }
            )
        out.append({"id": str(nid), "class_type": class_type, "title": title, "inputs": inputs})
    return out


def ckpt_name_of(workflow: dict) -> str | None:
    unet = None
    for node in (workflow or {}).values():
        if not isinstance(node, dict):
            continue
        if node.get("class_type") in ("CheckpointLoaderSimple", "CheckpointLoader"):
            name = (node.get("inputs") or {}).get("ckpt_name")
            if name:
                return str(name)
        if unet is None and node.get("class_type") == "UNETLoader":
            name = (node.get("inputs") or {}).get("unet_name")
            if name:
                text = str(name)
                unet = text if text.lower().startswith("unet:") else "unet:" + text
    return unet


_TEXT_INPUTS = ("text", "text_g", "text_l", "prompt", "positive")


def _text_input_name(node: dict | None) -> str:
    if not isinstance(node, dict):
        return ""
    inputs = node.get("inputs") or {}
    if not isinstance(inputs, dict):
        return ""
    for name in _TEXT_INPUTS:
        if name in inputs and not _is_link(inputs.get(name)):
            return name
    return ""


def _link_src(value) -> str:
    return str(value[0]) if _is_link(value) else ""


def _only_id(ids: list[str]) -> str:
    seen = list(dict.fromkeys(i for i in ids if i))
    return seen[0] if len(seen) == 1 else ""


def lora_candidates(workflow: dict) -> list[dict]:
    require_api_workflow(workflow)
    out = []
    for nid, node in workflow.items():
        if str(nid).startswith("_") or not isinstance(node, dict):
            continue
        ct = str(node.get("class_type") or "")
        if ct not in ("LoraLoader", "LoraLoaderModelOnly") and "lora_name" not in (node.get("inputs") or {}):
            continue
        if "lora" not in ct.lower() and ct not in ("LoraLoader", "LoraLoaderModelOnly"):
            continue
        inputs = node.get("inputs") or {}
        name = inputs.get("lora_name") if isinstance(inputs, dict) else ""
        preview = "" if _is_link(name) else str(name or "")
        title = str(((node.get("_meta") or {}).get("title")) or ct or nid)
        out.append(
            {
                "id": str(nid),
                "input": "lora_name",
                "strengthInput": "strength_model" if isinstance(inputs, dict) and "strength_model" in inputs else "",
                "title": title,
                "class_type": ct,
                "preview": preview[:240],
            }
        )
    return out


def prompt_candidates(workflow: dict) -> list[dict]:
    require_api_workflow(workflow)
    out = []
    for nid, node in workflow.items():
        if str(nid).startswith("_") or not isinstance(node, dict):
            continue
        inp = _text_input_name(node)
        if not inp:
            continue
        raw = (node.get("inputs") or {}).get(inp)
        preview = "" if _is_link(raw) else str(raw or "")
        title = str(((node.get("_meta") or {}).get("title")) or node.get("class_type") or nid)
        out.append(
            {
                "id": str(nid),
                "input": inp,
                "title": title,
                "class_type": str(node.get("class_type") or ""),
                "preview": preview[:240],
            }
        )
    return out


_SEED_INPUTS = ("seed", "noise_seed")
_SEED_SOURCE_INPUTS = ("seed", "noise_seed", "value", "int")
LATENT_NODES = ("EmptyLatentImage", "EmptySD3LatentImage")


def seed_targets(workflow: dict) -> list[dict]:
    """每一個會用到種子的地方：取樣器自己的 seed／noise_seed，或是接過來的 Primitive 種子節點。"""
    out: list[dict] = []
    seen: set = set()

    def add(nid: str, name: str) -> None:
        if (nid, name) not in seen:
            seen.add((nid, name))
            out.append({"node": nid, "input": name})

    for nid, node in workflow.items():
        if str(nid).startswith("_") or not isinstance(node, dict):
            continue
        inputs = node.get("inputs") or {}
        if not isinstance(inputs, dict):
            continue
        for name in _SEED_INPUTS:
            if name not in inputs:
                continue
            value = inputs[name]
            if _is_link(value):
                src = _node(workflow, str(value[0]))
                src_inputs = (src or {}).get("inputs") or {}
                for cand in _SEED_SOURCE_INPUTS:
                    v = src_inputs.get(cand) if isinstance(src_inputs, dict) else None
                    if isinstance(v, (int, float)) and not isinstance(v, bool):
                        add(str(value[0]), cand)
                        break
            elif isinstance(value, (int, float)) and not isinstance(value, bool):
                add(str(nid), name)
    return out


def suggest_mapping(workflow: dict) -> dict:
    """Best-effort mapping. Unique KSampler.positive → CLIP is high confidence; otherwise leave positive unset."""
    require_api_workflow(workflow)
    pos_ids: list[str] = []
    neg_ids: list[str] = []
    sampler_pos_ids: list[str] = []
    sampler_neg_ids: list[str] = []
    ckpt_ids: list[str] = []
    lora_ids: list[str] = []
    latent_ids: list[str] = []
    for nid, node in workflow.items():
        if str(nid).startswith("_") or not isinstance(node, dict):
            continue
        inputs = node.get("inputs") or {}
        if not isinstance(inputs, dict):
            continue
        ct = str(node.get("class_type") or "")
        src = _link_src(inputs.get("positive"))
        if src:
            pos_ids.append(src)
            if "sampler" in ct.lower():
                sampler_pos_ids.append(src)
        srcn = _link_src(inputs.get("negative"))
        if srcn:
            neg_ids.append(srcn)
            if "sampler" in ct.lower():
                sampler_neg_ids.append(srcn)
        if ct in ("CheckpointLoaderSimple", "CheckpointLoader") and "ckpt_name" in inputs:
            ckpt_ids.append(str(nid))
        if (ct in ("LoraLoader", "LoraLoaderModelOnly") or "lora" in ct.lower()) and "lora_name" in inputs:
            lora_ids.append(str(nid))
        if ct in LATENT_NODES and "width" in inputs and "height" in inputs:
            latent_ids.append(str(nid))

    mapping: dict = {}
    pos = _only_id(sampler_pos_ids or pos_ids)
    texts = prompt_candidates(workflow)
    if pos:
        inp = _text_input_name(_node(workflow, pos))
        if inp:
            mapping["positive"] = {"node": pos, "input": inp, "mode": "control"}
    elif len(texts) == 1:
        only = texts[0]
        mapping["positive"] = {"node": only["id"], "input": only["input"], "mode": "control"}
    neg = _only_id(sampler_neg_ids or neg_ids)
    if neg:
        inp = _text_input_name(_node(workflow, neg))
        if inp:
            mapping["negative"] = {"node": neg, "input": inp, "mode": "keep"}
    ckpt = _only_id(ckpt_ids)
    if ckpt:
        mapping["checkpoint"] = {"node": ckpt, "input": "ckpt_name", "mode": "keep"}
    seeds = seed_targets(workflow)
    if seeds:
        mapping["seed"] = {**seeds[0], "mode": "control"}
        if len(seeds) > 1:
            mapping["seed"]["also"] = seeds[1:]
    latent = _only_id(latent_ids)
    if latent:
        mapping["width"] = {"node": latent, "input": "width", "mode": "control"}
        mapping["height"] = {"node": latent, "input": "height", "mode": "control"}
    if lora_ids:
        mapping["loras"] = [
            {"node": lid, "input": "lora_name", "strengthInput": "strength_model", "mode": "keep"}
            for lid in lora_ids
        ]
    return mapping


def profile_view(prof: dict) -> dict:
    wf = prof.get("workflow") or {}
    mapping = prof.get("mapping") or {}
    return {
        "ok": True,
        "id": prof.get("id"),
        "name": prof.get("name"),
        "mapping": mapping,
        "ready": mapping_ready(mapping),
        "suggested": suggest_mapping(wf),
        "prompts": prompt_candidates(wf),
        "loraNodes": lora_candidates(wf),
    }


def image_output_nodes(workflow: dict) -> list[str]:
    saved = []
    previews = []
    for nid, node in (workflow or {}).items():
        if not isinstance(node, dict):
            continue
        if node.get("class_type") == "SaveImage":
            saved.append(str(nid))
        elif node.get("class_type") == "PreviewImage":
            previews.append(str(nid))
    return saved or previews


def _slug(name: str) -> str:
    text = unicodedata.normalize("NFKC", str(name or "").strip())
    ascii_part = _ID_RE.sub("-", text.lower()).strip("-")
    if ascii_part:
        return ascii_part[:60]
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]
    return f"workflow-{digest}"


def _unique_id(name: str) -> str:
    base = _slug(name) or "workflow"
    cand = base
    n = 2
    while (DATA_DIR / cand).is_dir():
        cand = f"{base}-{n}"
        n += 1
        if n > 999:
            cand = f"{base}-{os.urandom(3).hex()}"
            break
    return cand


def _read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    fd, temp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    temp_path = Path(temp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(raw)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp_path, path)
    finally:
        try:
            temp_path.unlink()
        except FileNotFoundError:
            pass


class SettingsUnavailable(OSError):
    """設定暫時讀不到，像是被另一個程式鎖住。"""


def _read_settings_file(path: Path) -> dict | None:
    try:
        raw = _read_json(path)
    except FileNotFoundError:
        return None
    except OSError as exc:
        # 正本被暫時擋住時直接退回，避免用可能較舊的備份蓋掉正本。
        raise SettingsUnavailable(str(exc)) from exc
    if not isinstance(raw, dict):
        raise ValueError
    return raw


def load_settings() -> dict:
    with _STORE_LOCK:
        missing = False
        try:
            current = _read_settings_file(SETTINGS_PATH)
            if current is not None:
                return current
            missing = True
        except ValueError:
            pass
        try:
            backup = _read_settings_file(file_lock.backup_path(SETTINGS_PATH))
            if backup is not None:
                return backup
            if missing:
                return {}
        except ValueError:
            pass
        # 壞的正本留在原地，重試也不能從空設定開始。
        raise file_lock.StoreCorrupt("伺服器上的設定檔格式不對，也沒有可用的備份。請修正後再試。")


def _write_settings(data: dict) -> None:
    file_lock.write_text(SETTINGS_PATH, json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def save_settings(data: dict) -> None:
    # 兩個伺服器各存一個偏好（ComfyUI 網址、偏好路徑）：整段讀改寫要排隊，不然後寫的蓋掉先寫的。
    with _STORE_LOCK, file_lock.locked(SETTINGS_PATH):
        cur = load_settings()
        cur.update(data)
        _write_settings(cur)


def update_setting(key: str, change):
    """讀出 key 那一格、交給 change 改、寫回去，整段排隊（兩支手機同時改負面詞，後存的不會蓋掉先存的）。"""
    with _STORE_LOCK, file_lock.locked(SETTINGS_PATH):
        cur = load_settings()
        cur[key] = change(cur.get(key))
        _write_settings(cur)
        return cur[key]


def saved_comfy_api() -> str:
    got = str(load_settings().get("comfyApi") or "").strip()
    return got.rstrip("/") if got else ""


def set_comfy_api(url: str | None) -> str:
    normalized = normalize_comfy_url(url)
    save_settings({"comfyApi": normalized})
    return normalized


def clear_comfy_api() -> None:
    """不再記網址：回到自動偵測（8188、ComfyUI Desktop 的 8000）。"""
    save_settings({"comfyApi": ""})


def _profile_dir(pid: str) -> Path:
    text = str(pid or "").strip()
    if not text or text in (".", "..") or ".." in text or "/" in text or "\\" in text or ":" in text or "\x00" in text:
        raise WorkflowError("workflow profile ID 不合法。", "invalid_profile")
    base = DATA_DIR.resolve()
    cand = (DATA_DIR / text).resolve()
    if not cand.is_relative_to(base) or cand == base:
        raise WorkflowError("workflow profile ID 不合法。", "invalid_profile")
    return cand


def list_profiles() -> list[dict]:
    with _STORE_LOCK:
        if not DATA_DIR.is_dir():
            return []
        out = []
        for d in sorted(DATA_DIR.iterdir(), key=lambda p: p.name):
            if not d.is_dir():
                continue
            meta_path = d / "meta.json"
            if not meta_path.is_file():
                continue
            try:
                meta = _read_json(meta_path)
            except (OSError, ValueError):
                continue
            if not isinstance(meta, dict):
                continue
            out.append(
                {
                    "id": d.name,
                    "name": str(meta.get("name") or d.name),
                }
            )
        return out


def get_profile(pid: str | None):
    with _STORE_LOCK:
        if not pid:
            return None
        try:
            folder = _profile_dir(str(pid))
        except WorkflowError:
            return None
        wf_path = folder / "workflow.json"
        if not wf_path.is_file():
            return None
        try:
            workflow = _read_json(wf_path)
            mapping = _read_json(folder / "mapping.json") if (folder / "mapping.json").is_file() else {}
            meta = _read_json(folder / "meta.json") if (folder / "meta.json").is_file() else {}
        except (OSError, ValueError):
            return None
        if not isinstance(workflow, dict):
            return None
        return {
            "id": folder.name,
            "name": str((meta or {}).get("name") or folder.name),
            "workflow": workflow,
            "mapping": mapping if isinstance(mapping, dict) else {},
        }


def _validate_mapping(workflow: dict, mapping: dict | None) -> dict:
    mapping = mapping if isinstance(mapping, dict) else {}
    dummy = {
        "positive": "",
        "negative": "",
        "seed": 0,
        "width": 1024,
        "height": 1024,
        "checkpoint": "",
        "loras": [("x.safetensors", 1.0)] * 8,
    }
    apply_mapping(workflow, mapping, dummy)
    return mapping


def save_profile(name: str, workflow: dict, mapping: dict | None = None, pid: str | None = None) -> dict:
    require_api_workflow(workflow)
    if not mapping:
        mapping = suggest_mapping(workflow)
    mapping = _validate_mapping(workflow, mapping)
    label = str(name or "").strip() or "Workflow"
    with _STORE_LOCK:
        if pid and get_profile(pid):
            ident = str(pid)
        else:
            ident = _unique_id(label)
        folder = _profile_dir(ident)
        folder.mkdir(parents=True, exist_ok=True)
        _write_json(folder / "workflow.json", workflow)
        _write_json(folder / "mapping.json", mapping)
        _write_json(folder / "meta.json", {"name": label, "id": ident})
        return {"id": ident, "name": label}


def update_mapping(pid: str, mapping: dict) -> dict:
    with _STORE_LOCK:
        prof = get_profile(pid)
        if prof is None:
            raise WorkflowError("找不到這個 workflow profile。", "missing_profile")
        mapping = _validate_mapping(prof["workflow"], mapping)
        _write_json(_profile_dir(pid) / "mapping.json", mapping)
        return {"id": pid, "name": prof["name"], "mapping": mapping}


def delete_profile(pid: str) -> bool:
    with _STORE_LOCK:
        prof = get_profile(pid)
        if prof is None:
            return False
        folder = _profile_dir(pid)
        for name in ("workflow.json", "mapping.json", "meta.json"):
            (folder / name).unlink(missing_ok=True)
        folder.rmdir()
        return True
