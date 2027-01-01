#!/usr/bin/env python3
"""Serve the tag-case UI and proxy one-at-a-time gens to local ComfyUI."""
from __future__ import annotations

import base64
import gzip
import hashlib
import secrets
import ipaddress
import json
import mimetypes

# Windows 的 mimetypes 讀登錄檔，常常沒有 webp（卡面插畫全是 webp），
# 不補的話會送 application/octet-stream，靠瀏覽器自己猜才顯示得出來。
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("image/svg+xml", ".svg")
# Windows 的登錄檔常常沒有字型的類型：不寫的話 .woff2 會被當成 application/octet-stream 送出去。
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("font/woff", ".woff")
import os

# Windows/Linux 上 OpenBLAS 預設拉滿所有邏輯核心會在小型矩陣上嚴重搶鎖（AI補牌單步從 4.5ms 拖慢到 ~100ms）；
# 在尚未匯入 numpy 前預設鎖定最多 4 執行緒（使用者仍可用環境變數覆寫），純 CPU 連鎖推論立刻提速 ~20 倍。
_default_blas_threads = str(min(4, os.cpu_count() or 1))
for _blas_env in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ.setdefault(_blas_env, _default_blas_threads)

import queue
import random
import re
import select
import socket
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# ComfyUI 的 embedded Python 透過 ._pth 隔離匯入路徑，直接執行本檔時不一定會
# 把腳本目錄放進 sys.path。先固定本地模組根目錄，否則第一個 import 就會因
# 找不到 lora_scan 而退出；一般 Python 下此操作是冪等的。
ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# 對外連線被 Windows 擋掉時換一個來源埠重連（「Comfy 未連」、送不出去，一陣一陣、過一下又好）。
# 開著 Hyper-V（WSL、Docker）時，連線共用（ICS）的 NAT 會在防火牆封一段約 2000 個本機埠（NatAlePortFilter），
# 卻沒有登記成保留埠；Windows 依序發來源埠，發到那段時每一條新連線都吃 WinError 10013。
# 這裡只在吃到 10013 時，改從 49152–59999 隨機挑一個埠綁著再連（那段通常在 60000 以上），其他情況照舊。
# http.client（urllib）、websocket 都走 socket.create_connection，換這一個就全部涵蓋。
_WINSOCK_ACCESS_DENIED = 10013
_plain_create_connection = socket.create_connection


def _dodge_blocked_port(address, timeout=socket._GLOBAL_DEFAULT_TIMEOUT, source_address=None, *args, **kwargs):
    try:
        return _plain_create_connection(address, timeout, source_address, *args, **kwargs)
    except OSError as exc:
        if source_address or getattr(exc, "winerror", None) != _WINSOCK_ACCESS_DENIED:
            raise
        last = exc
    for _ in range(16):
        try:
            return _plain_create_connection(address, timeout, ("", random.randint(49152, 59999)), *args, **kwargs)
        except OSError as exc:
            # 挑到的也在擋區、或剛好有人在用：再挑一個。真的連不上（對方沒開）就照原本的錯報。
            if getattr(exc, "winerror", None) not in (_WINSOCK_ACCESS_DENIED, 10048) and exc.errno not in (98, 10048):
                raise
            last = exc
    raise last


if sys.platform == "win32":
    socket.create_connection = _dodge_blocked_port

import assistant
import hardban
import card_usage
import card_decks
import card_groups
import card_art_custom
import custom_cards
import data_import
import discord_routes
import engine_host
import file_lock
import gen_log
import image_parse
import lora_scan
import negative_prompts
import pixai_tagger
import prompt_formats
import recipes
import setup_tasks
import tag_completer
import workflows

# 這支程式原本把機器專屬的路徑寫死在原始碼裡（checkpoint 目錄、ComfyUI 位址…），
# 別人要跑就得改 server.py。全部搬到 config.json，優先序是：
#   環境變數  >  config.json  >  這裡的預設值
# 環境變數擺第一是為了不打斷既有的啟動腳本。config.json 不進版控，
# config.example.json 才是給人抄的範本。
CONFIG_PATH = Path(os.environ.get("APP_CONFIG", ROOT / "config.json"))


def _load_config() -> dict:
    try:
        raw = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as exc:
        # 設定檔壞掉要吵，不要安靜地套預設值 —— 不然使用者會以為自己改的有生效。
        print(f"[config] 讀不到 {CONFIG_PATH}：{exc}", flush=True)
        return {}
    return raw if isinstance(raw, dict) else {}


CONFIG = _load_config()


def cfg(path: str, env: str = "", default=None):
    """依序看環境變數、config.json 的 "a.b.c" 路徑、預設值。"""
    if env:
        got = os.environ.get(env, "").strip()
        if got:
            return got
    node = CONFIG
    for part in path.split("."):
        if not isinstance(node, dict) or part not in node:
            return default
        node = node[part]
    return default if node is None or node == "" else node


WEB = (ROOT / str(cfg("paths.webDir", "WEB_DIR", "web"))).resolve()
# AI補牌的挑牌規則：預設 V8（v6 模型用兩段式 min-p 解碼，v5 模型自動沿用 V7）；config.json 的 smartFill.version（或環境變數 SMART_FILL）填 "v7" 可保留舊解碼、填 "v6.5" 換回 V6.5。
_SMART_FILL_VER = str(cfg("smartFill.version", "SMART_FILL", "v8")).strip().lower().lstrip("v")
SMART_FILL_V65 = _SMART_FILL_VER.startswith("6")
SMART_FILL_V7_DECODE = _SMART_FILL_VER.startswith("7")
_REPLAY_SLOT = threading.BoundedSemaphore(1)
SHARED = (ROOT / "web").resolve()
CKPT = str(cfg("comfy.ckpt", "COMFY_CKPT", r"illurtrious\waiIllustriousSDXL_v170.safetensors"))
# 沒設定就是 None，不要退回 Path("")：那會變成專案根目錄，然後被當成
# checkpoint 資料夾掃一遍。沒設定時 /api/checkpoints 就回空清單。
_ckpt_dir = cfg("comfy.checkpointDir", "COMFY_CKPT_DIR", "")


def _existing_dir(raw) -> Path | None:
    text = str(raw or "").strip().strip('"')
    if not text:
        return None
    cands = [Path(text)]
    # WSL 讀 Windows 路徑：C:\foo → /mnt/c/foo
    if len(text) >= 3 and text[1] == ":" and text[0].isalpha() and text[2] in "\\/":
        cands.append(Path("/mnt") / text[0].lower() / text[3:].replace("\\", "/"))
    for p in cands:
        try:
            if p.is_dir():
                return p
        except OSError:
            continue
    return cands[0]


CKPT_DIR = _existing_dir(_ckpt_dir)
# checkpointDir 底下再多一層子資料夾時填它（ComfyUI 的名字會是「子資料夾\檔名」）。預設沒有。
CKPT_PREFIX = str(cfg("comfy.checkpointPrefix", "COMFY_CKPT_PREFIX", ""))


def _prefix_subdir(folder: Path | None, prefix: str) -> Path | None:
    r"""checkpointDir 應該指到 checkpointPrefix 那一層（…\checkpoints\illurtrious），
    list_ckpts 只掃這一層、名字拼成 prefix\檔名。不少舊的 config.json 填的是整個
    …\checkpoints：那就把 prefix 子資料夾接上去，否則預覽圖和離線清單都對不上。"""
    if folder is None or not prefix or not folder.is_dir():
        return folder
    if folder.name.lower() == prefix.replace("/", "\\").split("\\")[-1].lower():
        return folder
    sub = folder / prefix
    return sub if sub.is_dir() else folder


_ckpt_dir_given = CKPT_DIR
CKPT_DIR = _prefix_subdir(CKPT_DIR, CKPT_PREFIX)
CKPT_EXTS = {".safetensors", ".ckpt", ".pt"}
CKPT_PREVIEW_EXTS = (
    ".preview.png",
    ".preview.jpeg",
    ".preview.jpg",
    ".preview.webp",
    ".preview.gif",
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".gif",
    # 只有影片的底模（Civitai 上有些只放短片）：底模面板照 LoRA 面板的做法放 <video>。
    ".preview.mp4",
    ".preview.webm",
    ".mp4",
    ".webm",
)
def _negative() -> str:
    path = SHARED / "lexicon.json"
    if not path.is_file():
        path = WEB / "lexicon.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        n = str(data.get("negative") or "").strip()
        if n:
            return n
    except Exception:
        pass
    # Last resort if lexicon.json is missing. Source of truth: merge_lexicon.NEGATIVE
    # —— test_server.py 會比對兩者，避免正式詞庫與備援路徑漂移。
    return (
        "worst quality, bad quality, worst detail, sketch, bad hands, extra digits, censored, bar censor, mosaic censoring, watermark, signature, english text, speech bubble, 3d, photorealistic, inset, loli, child, aged down"
    )


NEGATIVE = _negative()


def _rating_negative(key: str, fallback: list) -> list:
    path = SHARED / "lexicon.json"
    if not path.is_file():
        path = WEB / "lexicon.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        got = data.get(key)
        if isinstance(got, list) and got:
            return [str(x) for x in got if str(x).strip()]
    except Exception:
        pass
    return list(fallback)


def _sfw_negative() -> list:
    path = SHARED / "lexicon.json"
    if not path.is_file():
        path = WEB / "lexicon.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        got = data.get("sfwNegative")
        if isinstance(got, list) and got:
            return [str(x) for x in got if str(x).strip()]
    except Exception:
        pass
    return ["nsfw", "explicit", "nude", "nipples", "pussy", "penis", "sex"]


SFW_NEGATIVE = _sfw_negative()


SENSITIVE_NEGATIVE = _rating_negative(
    "sensitiveNegative",
    ["explicit", "nude", "nipples", "pussy", "penis", "sex", "cum"],
)


def negative_for(rating) -> str:
    """依分級決定負面詞：四級均不額外補分級負面字，只回基礎負面（含防未成年護欄）。"""
    return NEGATIVE
_DEFAULT_ALLOW_NET = "127.0.0.0/8,100.64.0.0/10"

# 卡面 manifest 裡給烘焙腳本的欄位（提示詞、種子）佔了一半以上，瀏覽器用不到：
# 每一頁都要載它（手機走 Tailscale 時更有感），送出去之前拿掉。檔案本身不動。
_MANIFEST_BUILD_ONLY = ("positive", "negative", "seed")


def slim_card_manifest(raw: bytes) -> bytes:
    try:
        data = json.loads(raw)
    except ValueError:
        return raw
    if not isinstance(data, dict):
        return raw
    out = {
        tag: ({k: v for k, v in entry.items() if k not in _MANIFEST_BUILD_ONLY} if isinstance(entry, dict) else entry)
        for tag, entry in data.items()
        # 底線封鎖的字不給：網頁連名字都拿不到（圖檔本身見 blocked_asset）。
        if str(tag).replace("_", " ").strip().lower() not in _HARD_BANNED
    }
    return json.dumps(out, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def parse_allow_nets(raw: str | None = None):
    if raw is None:
        raw = str(cfg("server.allowNet", "ALLOW_NET", ""))
    text = raw.strip() or _DEFAULT_ALLOW_NET
    return [ipaddress.ip_network(part.strip(), strict=False) for part in text.split(",") if part.strip()]


ALLOW_NETS = parse_allow_nets()
_REFUSED_SEEN: set = set()

# 只有自己家、公司裡才解得出來的網域尾巴（路由器常幫電腦加上去）：外面的人註冊不到，放行不會開洞。
_LOCAL_SUFFIXES = (".localhost", ".lan", ".internal", ".home.arpa")


def parse_allow_hosts(raw: str | None = None) -> tuple[str, ...]:
    """自訂網域（反向代理、自己的 DNS）要用設定放行：逗號分開，「mochi.example.com」只認這一個，
    「*.example.com」連底下的都認。貼整個網址也行（只取主機名）。"""
    if raw is None:
        raw = str(cfg("server.allowHost", "ALLOW_HOST", ""))
    out = []
    for part in raw.split(","):
        name = part.strip().lower().split("://", 1)[-1].split("/", 1)[0].rsplit(":", 1)[0].rstrip(".")
        if name.startswith("*."):
            name = name[1:]
        if name.strip("."):
            out.append(name)
    return tuple(out)


ALLOW_HOSTS = parse_allow_hosts()


def allowed_host(host: str | None, allow: tuple[str, ...] | None = None) -> bool:
    """/api/ 只收「這台機器本來會被叫的名字」，擋 DNS 重綁：別的網站把自己的網域指到這台，
    瀏覽器就當成同一個網站，讀得到作品、設定，也寫得進來（2026-12-24；以前只有 AI 助手擋）。
    瀏覽器一定會帶 Host；沒帶的是腳本、舊工具，照舊放行。"""
    if not host:
        return True
    try:
        if assistant.trusted_host(host):
            return True
        name = (urllib.parse.urlsplit("//" + host).hostname or "").rstrip(".").lower()
    except ValueError:  # Host 亂寫（少半個中括號）
        return False
    if name.endswith(_LOCAL_SUFFIXES):
        return True
    return any(name.endswith(h) if h.startswith(".") else name == h for h in (ALLOW_HOSTS if allow is None else allow))


def refused_page(addr: str) -> bytes:
    """不在允許清單的裝置（多半是同一個 Wi-Fi 的手機）打開網頁：說為什麼、怎麼辦。
    以前只回一行 {"ok":false,"error":"forbidden"}。安全預設不變：家用網路要使用者自己開。"""
    try:
        ip = ipaddress.ip_address(addr)
        if ip.version == 6 and ip.ipv4_mapped is not None:
            ip = ip.ipv4_mapped
        net = str(ipaddress.ip_network(f"{ip}/24", strict=False)) if ip.version == 4 else str(ip)
    except ValueError:
        net = addr
    allow = ",".join(str(n) for n in ALLOW_NETS) + "," + net
    page = f"""<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>墨池 · 這台裝置還不能連</title>
<style>body{{font:16px/1.6 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;background:#111;color:#eee}}
code{{background:#222;padding:.1em .35em;border-radius:4px;word-break:break-all}}h1{{font-size:1.3rem}}h2{{font-size:1rem;margin-top:1.6rem}}p,li{{color:#ccc}}</style></head><body>
<h1>這台裝置（{addr}）還不能連墨池</h1>
<p>為了安全，墨池預設只接受這台電腦自己，和 Tailscale 裡的裝置。同一個 Wi-Fi 的其他裝置要你自己開放。</p>
<h2>推薦：用 Tailscale</h2>
<p>電腦和手機都裝 <a href="https://tailscale.com/download" style="color:#9cf">Tailscale</a> 並登入同一個帳號，再用啟動黑窗印出的 <code>Tailscale http://100.x.x.x:…</code> 那個網址開。出門在外也能用。</p>
<h2>或是開放家用網路</h2>
<p>在電腦上關掉墨池，設好下面這個再啟動（Windows 在 <code>start.bat</code> 前一行、或命令列先打）：</p>
<p><code>set ALLOW_NET={allow}</code></p>
<p>macOS／Linux：<code>ALLOW_NET={allow} ./start.sh</code>。也可以寫進 <code>config.json</code> 的 <code>server.allowNet</code>。同一個 Wi-Fi 上的裝置就都能用你的 ComfyUI 出圖。</p>
<hr style="border-color:#333;margin:2rem 0">
<p lang="en">This device ({addr}) is not allowed yet. Mochi only accepts this computer and Tailscale devices by default. Use Tailscale (recommended), or restart Mochi with <code>ALLOW_NET={allow}</code> (or <code>server.allowNet</code> in <code>config.json</code>) to allow your home network.</p>
</body></html>"""
    return page.encode("utf-8")


def allowed_client(addr: str, nets=None) -> bool:
    try:
        ip = ipaddress.ip_address(addr)
    except ValueError:
        return False
    if ip.version == 6 and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return any(ip in net for net in (ALLOW_NETS if nets is None else nets))


def mutation_request_error(origin: str, host: str, content_type: str, require_json: bool = True):
    """Return an HTTP error for browser cross-site/non-JSON mutations."""
    if origin:
        parsed = urllib.parse.urlparse(origin)
        if not parsed.netloc or parsed.netloc.casefold() != str(host or "").casefold():
            return 403, "跨站寫入已拒絕。"
    media_type = str(content_type or "").split(";", 1)[0].strip().casefold()
    if require_json and media_type != "application/json":
        return 415, "寫入 API 只接受 application/json。"
    return None


def lora_push_origin_ok(origin: str, host: str) -> bool:
    """/api/lora-push 收不收這個來源：LoRA Manager 開在同一台的另一個埠，網頁直接推過來，所以只比主機名、不比埠。
    沒帶 Origin 的（腳本、墨池自己的網頁）照舊收；別的網站、沙箱頁（Origin: null）不收。"""
    if not origin:
        return True
    try:
        name = urllib.parse.urlsplit(origin).hostname
        return bool(name) and name == urllib.parse.urlsplit("//" + (host or "")).hostname
    except ValueError:
        return False


STEPS = int(cfg("comfy.steps", "", 25))
CFG = float(cfg("comfy.cfg", "", 6.5))
SAMPLER = str(cfg("comfy.sampler", "", "euler_ancestral"))
SCHEDULER = str(cfg("comfy.scheduler", "", "normal"))

# 網頁（工作流面板的「取樣參數」）可以每次指定 steps／CFG／denoise。夾在這個範圍裡，
# 手滑打成 500 步或 CFG 0 不會把 Comfy 卡住、也不會畫出一片灰。沒給就用設定檔／預設。
SAMPLING_LIMITS = {"steps": (1, 80), "cfg": (1.0, 15.0), "denoise": (0.05, 1.0)}


def sampling_value(raw, kind: str, default):
    """payload 裡的一個取樣參數：沒給、不是數字就用 default；給了就夾在 SAMPLING_LIMITS。"""
    if raw is None or raw == "" or isinstance(raw, bool):
        return default
    try:
        v = float(raw)
    except (TypeError, ValueError):
        return default
    if v != v:  # NaN
        return default
    lo, hi = SAMPLING_LIMITS[kind]
    v = min(hi, max(lo, v))
    return int(round(v)) if kind == "steps" else round(v, 2)
SEED_MAX = 0xFFFFFFFFFFFFFFFF
# 沒給種子時自己挑的：落在 JavaScript 數字裝得下的範圍（2^53-1）。以前挑滿 64 位元，網頁、MCP 用 JSON 讀回來
# 會四捨五入（9007199254740993 變 …992），拿這顆「照這張再印」印出來是別張（第五輪 Astra 找到）。手動給的照收到 SEED_MAX。
RANDOM_SEED_MAX = 2**53 - 1

# LoRA Manager（獨立埠 7861）點「送到 workflow」時 POST /api/lora-push。
# 單一格、版本號遞增、最新覆蓋前一個。epoch 每次啟動都換，避免瀏覽器記住的舊 ver
# 在伺服器重啟後把新推送當成已看過。跟 flux2klein/darkroom/preview_ui.py 同一套。
_LORA_PUSH = {"ver": 0, "data": None}
_LORA_PUSH_LOCK = threading.Lock()
# 長輪詢：GET 帶 wait=N 就在這裡等，POST 一進來就叫醒大家。
_LORA_PUSH_COND = threading.Condition(_LORA_PUSH_LOCK)
LORA_PUSH_MAX_WAIT = 25.0
_LORA_PUSH_EPOCH = uuid.uuid4().hex
_LORA_CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
}


def comfy_base(wait: float = 0.0) -> str:
    """要送去哪裡生圖：ComfyUI 的網址。實驗功能「內建生圖引擎」打開時，ComfyUI 連不上就改成內建引擎
    （engine_host.py）；關著時跟原本一樣，什麼都不探測。wait>0：引擎正在開就等它開好（送圖之前）。"""
    base = _comfy_base_configured()
    if not engine_enabled():
        return base
    return ENGINE.pick(base, wait=wait)


# 內建生圖引擎（實驗功能，預設關）：設定存在 workflows 的 settings（跟記住的 ComfyUI 網址同一份）。
ENGINE = engine_host.EngineHost(lambda key, env, default=None: cfg(key, env, default), enabled=lambda: engine_enabled())
_ENGINE_FLAG = {"t": -1e9, "on": False}
# 讀設定檔和改開關不能交錯：讀到舊的「開」、關掉之後才寫回來，接下來 2 秒會以為還開著，又把引擎開起來。
_ENGINE_FLAG_LOCK = threading.Lock()


def engine_enabled() -> bool:
    if time.monotonic() - _ENGINE_FLAG["t"] > 2:
        with _ENGINE_FLAG_LOCK:
            now = time.monotonic()
            if now - _ENGINE_FLAG["t"] > 2:
                try:
                    _ENGINE_FLAG["on"] = bool(workflows.load_settings().get("builtinEngine"))
                except Exception:  # noqa: BLE001 —— 設定檔讀不到當成關（跟原本一樣）
                    _ENGINE_FLAG["on"] = False
                _ENGINE_FLAG["t"] = now
    return _ENGINE_FLAG["on"]


def set_engine_enabled(on: bool) -> None:
    with _ENGINE_FLAG_LOCK:
        workflows.save_settings({"builtinEngine": bool(on)})
        _ENGINE_FLAG.update(t=time.monotonic(), on=bool(on))
    _PING["val"] = None
    if on:
        _remember_comfy(force=True)
    else:
        ENGINE.stop()


def engine_active(base: str | None = None) -> bool:
    """這一刻送的是內建引擎（不是 ComfyUI）。"""
    url = ENGINE.url
    return bool(url) and (comfy_base() if base is None else base) == url


ENGINE_NO_FACE = "內建引擎不開放修臉：要修臉請開 ComfyUI"
# 深度 Hires 要放大模型（ComfyUI 的 models/upscale_models；沒有 ComfyUI 的人在 data/engine-models/upscale_models）
ENGINE_NO_UPSCALE = "內建引擎找不到放大模型：深度 Hires 做不了，快速 Hires 可以用"
ENGINE_NO_POSE = "內建引擎不開放姿勢參考：要用姿勢參考請開 ComfyUI"


def gpu_name(raw) -> str:
    """ComfyUI 的寫法「cuda:0 NVIDIA GeForce RTX 5070 Ti : native」：只留顯示卡名稱。"""
    name = str(raw or "")
    if ":" in name:
        parts = name.split(" ", 1)
        name = (parts[1] if len(parts) > 1 and parts[0].startswith(("cuda:", "xpu:", "mps")) else name).rsplit(" : ", 1)[0]
    return name


# ---------- 顯存（墨池、疊印台頂欄 Comfy 燈旁的小鈕，web6/vram-meter.js）----------
def vram_status() -> dict:
    """現在送圖的那一邊（ComfyUI 或內建引擎）回報的顯示卡記憶體。

    used 是整張卡用掉的（含其他程式、桌面）。不分「ComfyUI 自己佔的」：ComfyUI 的動態顯存（aimdo）不經過 PyTorch
    的記帳，torch_vram_total 量到的只有零頭（2026-12-03 實測：底模佔約 6 GB，回報 0.02 GB）。
    沒有顯示卡（CPU 跑）回 gpu False。"""
    stats = api("GET", "/system_stats", timeout=4)
    devices = [d for d in (stats or {}).get("devices") or [] if isinstance(d, dict) and d.get("type") not in (None, "cpu")]
    on_engine = engine_enabled() and engine_active()
    if not devices:
        return {"ok": True, "gpu": False, "engine": on_engine}
    d = devices[0]
    total = max(0, int(d.get("vram_total") or 0))
    free = max(0, min(total, int(d.get("vram_free") or 0)))
    name = gpu_name(d.get("name"))
    out = {"ok": True, "gpu": True, "engine": on_engine, "name": name, "total": total, "used": total - free}
    # 使用率、溫度：/system_stats 沒有，問這台電腦的 nvidia-smi。ComfyUI 在別台電腦就不問（問到的是這台的卡）。
    host = (urllib.parse.urlparse(ENGINE.url if on_engine else comfy_base()).hostname or "").strip("[]").lower()
    if host in {"127.0.0.1", "localhost", "::1"}:
        load = gpu_load(name)
        if load:
            out.update(load)
    return out


_GPU_LOAD = {"t": -1e9, "rows": [], "off": False}


def gpu_load(name: str) -> dict:
    """{"util": 0–100, "temp": °C}（只有 NVIDIA；AMD、Intel、Mac 回 {}）。nvidia-smi 一次約 0.07 秒：
    快取 1.5 秒（兩個分頁一起問也只跑一次）。找不到 nvidia-smi 就不再試。好幾張卡時照名稱挑 ComfyUI 用的那張。"""
    now = time.monotonic()
    if _GPU_LOAD["off"]:
        return {}
    if now - _GPU_LOAD["t"] > 1.5:
        _GPU_LOAD["t"] = now
        try:
            done = subprocess.run(
                ["nvidia-smi", "--query-gpu=name,utilization.gpu,temperature.gpu", "--format=csv,noheader,nounits"],
                capture_output=True, timeout=3, creationflags=engine_host.CREATE_NO_WINDOW if os.name == "nt" else 0)
            text = done.stdout.decode("utf-8", errors="replace") if done.returncode == 0 else ""
        except FileNotFoundError:
            _GPU_LOAD["off"] = True
            return {}
        except (OSError, subprocess.SubprocessError):
            text = ""
        _GPU_LOAD["rows"] = parse_gpu_load(text)
    rows = _GPU_LOAD["rows"]
    pick = next((r for r in rows if r["name"] and r["name"] == name), None) or (rows[0] if len(rows) == 1 else None)
    return {k: v for k, v in (pick or {}).items() if k != "name" and v is not None}


def parse_gpu_load(text: str) -> list[dict]:
    """nvidia-smi 的「NVIDIA GeForce RTX 5070 Ti, 37, 46」一行一張卡。讀不到的欄位（[N/A]）是 None。"""
    rows = []
    for line in (text or "").splitlines():
        parts = [p.strip() for p in line.rsplit(",", 2)]
        if len(parts) != 3 or not parts[0]:
            continue
        num = lambda s, hi: (int(s) if s.isdigit() and 0 <= int(s) <= hi else None)  # noqa: E731
        rows.append({"name": parts[0], "util": num(parts[1], 100), "temp": num(parts[2], 150)})
    return rows


def vram_free() -> None:
    """卸載顯存：ComfyUI 和內建引擎都是 POST /free（卸下模型、清快取）。正在畫的那張畫完才卸。"""
    api("POST", "/free", {"unload_models": True, "free_memory": True}, timeout=8)


def engine_system() -> dict | None:
    """內建引擎開著時，它偵測到的顯示卡、PyTorch、Python（引擎的 /system_stats）。沒開回 None。"""
    url = ENGINE.url
    if ENGINE.state != "ready" or not url:
        return None
    try:
        with urllib.request.urlopen(url + "/system_stats", timeout=3) as resp:
            stats = json.loads(resp.read().decode("utf-8"))
    except Exception:  # noqa: BLE001
        return None
    system = stats.get("system") or {}
    devices = []
    for d in stats.get("devices") or []:
        if not isinstance(d, dict):
            continue
        name = gpu_name(d.get("name"))
        devices.append({"name": name, "type": d.get("type"), "vramTotal": d.get("vram_total"), "vramFree": d.get("vram_free")})
    rt = ENGINE.runtime() or {}
    return {
        "devices": devices,
        "pytorch": str(system.get("pytorch_version") or ""),
        "python": str(system.get("python_version") or "").split(" ")[0],
        "pythonPath": rt.get("python") or "",
        "comfyRoot": rt.get("comfyRoot") or "",
        "modelsDir": rt.get("modelsDir") or "",
        "ramTotal": system.get("ram_total"),
    }


_REMEMBER = {"t": -1e9}


def _remember_comfy(force: bool = False) -> None:
    """本機 ComfyUI 開著時記下它在哪、用哪個 Python（引擎之後要借用）。十分鐘問一次。"""
    now = time.monotonic()
    if not force and now - _REMEMBER["t"] < 600:
        return
    _REMEMBER["t"] = now
    if engine_active():
        return
    ENGINE.remember_comfy(comfy_root_dir())


def _comfy_base_configured() -> str:
    env = os.environ.get("COMFY_API", "").strip()
    if env:
        return env.rstrip("/")
    saved = workflows.saved_comfy_api()
    if saved:
        return saved
    configured = str(cfg("comfy.api", "", "")).strip()
    if configured:
        return configured.rstrip("/")
    return workflows.detect_comfy_base()


class ComfyRejected(RuntimeError):
    """ComfyUI 收到工作流就退件（驗證失敗）：訊息已經是給人看的中文。"""


def comfy_rejection_text(body: dict) -> str:
    """把 ComfyUI /prompt 的 400 回應翻成一句看得懂的話。以前畫面上只有「HTTP Error 400: Bad Request」。"""
    err = body.get("error") if isinstance(body.get("error"), dict) else {}
    parts: list[str] = []
    if err.get("type") == "missing_node_type":
        node = (err.get("extra_info") or {}).get("class_type") or ""
        m = re.search(r"Node '([^']+)'", str(err.get("message") or ""))
        node = node or (m.group(1) if m else "?")
        if engine_active():
            return f"內建生圖引擎還不支援「{node}」（高清修復、修臉、姿勢參考、SDXL 以外的底模要用 ComfyUI）：開 ComfyUI 再試"
        return f"ComfyUI 沒有裝「{node}」這個節點：用 ComfyUI-Manager 的「Install Missing Custom Nodes」裝好、重開 ComfyUI 再試"
    for nid, ne in (body.get("node_errors") or {}).items():
        if not isinstance(ne, dict):
            continue
        ct = ne.get("class_type") or "?"
        for e in ne.get("errors") or []:
            kind = e.get("type")
            details = str(e.get("details") or "")
            if kind == "value_not_in_list" and details.strip().startswith("ckpt_name") and re.search(r"not in \[\s*\]", details):
                # 剛裝好的 ComfyUI 一個底模都沒有：講要去下載，不要講一個使用者從沒選過的檔名。
                return "ComfyUI 裡還沒有任何底模：下載一個 SDXL 底模（建議 Illustrious 系，例如 WAI-Illustrious）放進 ComfyUI 的 models/checkpoints，重開 ComfyUI 再試"
            if kind == "value_not_in_list":
                field, _, rest = details.partition(":")
                field_name = field.strip()
                m = re.search(r"'([^']*)'", rest)
                value = m.group(1) if m else rest.strip()[:80]
                folder = {
                    "clip_name": "models/text_encoders（或 models/clip）",
                    "vae_name": "models/vae",
                    "unet_name": "models/diffusion_models（或 models/unet）",
                }.get(field_name)
                if field_name == "type" and value == "moss_image":
                    parts.append("這版 ComfyUI 還不支援 MOSS-Image：執行 ComfyUI 資料夾 update 裡的 update_comfyui.bat 更新後重開")
                elif folder:
                    parts.append(f"找不到「{value}」：放到 ComfyUI 的 {folder}")
                else:
                    parts.append(f"節點 {ct}（#{nid}）的 {field_name} 是「{value}」，ComfyUI 裡沒有這個")
            elif kind == "required_input_missing":
                parts.append(f"節點 {ct}（#{nid}）少了輸入 {details or e.get('message') or ''}".strip())
            else:
                parts.append(f"節點 {ct}（#{nid}）：{(details or str(e.get('message') or ''))[:160]}")
    if not parts:
        parts.append(str(err.get("message") or err.get("details") or "工作流被退件")[:200])
    more = f"（另外還有 {len(parts) - 1} 個）" if len(parts) > 1 else ""
    return f"ComfyUI 退件：{parts[0]}{more}"


def comfy_exec_error_text(d: dict) -> str:
    """跑到一半出錯（websocket 的 execution_error）。顯示卡記憶體不夠最常見，說下一步。"""
    msg = str(d.get("exception_message") or "").strip()
    node = str(d.get("node_type") or "").strip()
    where = f"（{node}）" if node else ""
    if re.search(r"out of memory|allocation on device|CUDA error: out of memory", msg, re.I):
        return f"顯示卡記憶體不夠{where}：尺寸調小、先不要 Hires，或關掉同時在跑的東西再試"
    first = msg.splitlines()[0][:200] if msg else "沒有說原因"
    return f"ComfyUI 跑到一半出錯{where}：{first}"


# 每一張送去哪一邊（{prompt_id: 網址}，只留最近的）。ComfyUI 太久沒回、換到內建引擎之後，
# 還在 ComfyUI 上的那張要回去問 ComfyUI：以前去問引擎，引擎當然沒有，就說成「在 ComfyUI 被刪掉了」（2026-12-24）。
_PROMPT_BASE: dict[str, str] = {}
_PROMPT_LOST: dict[str, float] = {}
# 換過邊之後，原本那一邊連續這麼久都不回，才放棄這張（秒）
LOST_AFTER = 30.0
COMFY_LOST_TEXT = "ComfyUI 沒有回應，不知道這張畫到哪了：等它恢復再印一次"


class ComfyLost(RuntimeError):
    """送出去的那一邊一直不回。不是「結束了」（ComfyFinished）：它可能還在畫，照樣要收拾。"""


def prompt_api(prompt_id: str, path: str, timeout: float = 8):
    """問某一張的 /queue、/history：問當初送出去的那一邊。沒換過邊就跟 api() 一模一樣。"""
    sent = _PROMPT_BASE.get(prompt_id)
    if not sent or comfy_base() == sent:
        _PROMPT_LOST.pop(prompt_id, None)
        return api("GET", path, timeout=timeout)
    try:
        got = api("GET", path, timeout=timeout, base=sent)
    except urllib.error.HTTPError:
        raise  # 有回話，只是說不行
    except OSError as exc:
        if time.time() - _PROMPT_LOST.setdefault(prompt_id, time.time()) >= LOST_AFTER:
            _PROMPT_LOST.pop(prompt_id, None)
            raise ComfyLost(COMFY_LOST_TEXT) from exc
        raise
    _PROMPT_LOST.pop(prompt_id, None)
    return got


def api(method: str, path: str, data=None, timeout: float = 60, base: str | None = None):
    posting = method == "POST" and path == "/prompt"
    base = base or comfy_base(wait=engine_host.START_TIMEOUT if posting else 0.0)
    url = base + path
    body = None if data is None else json.dumps(data).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        method=method,
        headers={"Content-Type": "application/json"} if body else {},
    )
    try:
        resp_cm = urllib.request.urlopen(req, timeout=timeout)
    except urllib.error.HTTPError as exc:
        if path == "/prompt" and exc.code == 400:
            try:
                got = json.loads(exc.read().decode("utf-8") or "{}")
            except Exception:
                got = {}
            if isinstance(got, dict) and (got.get("error") or got.get("node_errors")):
                raise ComfyRejected(comfy_rejection_text(got)) from exc
        raise
    with resp_cm as resp:
        raw = resp.read()
        if not raw:
            return None
        ctype = resp.headers.get("Content-Type", "")
        if "json" in ctype or raw[:1] in (b"{", b"["):
            got = json.loads(raw.decode("utf-8"))
            if posting and isinstance(got, dict) and got.get("prompt_id"):
                _PROMPT_BASE[str(got["prompt_id"])] = base
                for old in list(_PROMPT_BASE)[:-200]:
                    _PROMPT_BASE.pop(old, None)
                    _PROMPT_LOST.pop(old, None)
            return got
        return raw


_PING = {"t": 0.0, "val": None}
_STATIC: dict[str, dict] = {}
_GZIP_TYPES = {
    "text/html",
    "text/css",
    "text/javascript",
    "application/javascript",
    "application/json",
    "image/svg+xml",
}


# === 網頁裡自己的程式檔、樣式表帶上內容指紋 ===================================
# 走 Tailscale 的時候，每次重新整理都要把二十幾個 .js 逐一回來問「改了沒」（no-cache）；
# HTTP/1.1 一次只開 6 條連線，排成五批，光這段就要半秒。送出 HTML 時把自己的 .js／.css
# 換成帶內容雜湊的網址（?v=，這種網址整年快取），模組之間的 `import "./engine.js"`
# 交給 import map 對到同一個帶版本的網址 —— 重新整理時瀏覽器連問都不必問。
# 檔案一改雜湊就換；HTML 本身是 no-cache，下一次重新整理就拿到新的對照表，不會跑到舊程式。
_ASSET_SKIP_DIRS = {"vendor", "node_modules", "cards", "art", "data", "__pycache__"}
_ASSET_SCAN: dict = {"t": 0.0, "files": []}
_HTML_OUT: dict[str, dict] = {}
_IMPORTMAP_RE = re.compile(r'<script\s+type="importmap"\s*>(.*?)</script>\s*', re.S | re.I)
_TAG_RE = re.compile(r"<(?:script|link)\b[^>]*>", re.I)
_URL_ATTR_RE = re.compile(r'\b(src|href)="([^"]+)"', re.I)


def blocked_asset(rel: str) -> bool:
    """永遠不給的卡面：HARD_BANNED 的字，以及收它們的 _hard_banned 資料夾。
    抽牌本來就不會出（card-art.js 的 isCard），但舊版裝過的人 web/cards 底下可能還留著檔，
    知道網址就打得開 —— 這裡擋掉，不管檔案在不在。
    檔名用底線（oppai_loli.webp），比對前換回空格。連字號後面是縮圖雜湊。"""
    parts = [x.lower() for x in str(rel).replace("\\", "/").split("/") if x]
    if "_hard_banned" in parts:
        return True
    if "cards" in parts and parts:
        stem = parts[-1].rsplit(".", 1)[0].replace("_", " ")
        return stem in _HARD_BANNED or stem.rsplit("-", 1)[0] in _HARD_BANNED
    return False


def static_path(rel: str) -> Path | None:
    """網站上的相對路徑 → 磁碟上的檔：先找這個房間（WEB），找不到再退回共用的 web/。"""
    if blocked_asset(rel):
        return None
    dest = (WEB / rel).resolve()
    if dest.is_relative_to(WEB) and dest.is_file():
        return dest
    shared = (SHARED / rel).resolve()
    if shared.is_relative_to(SHARED) and shared.is_file():
        return shared
    # 卡面原圖還沒下載到（第一次啟動，縮圖包先到、原圖包還在抓）：先拿那張的縮圖頂著，牌上不會是破圖。
    # 回應不能整年快取（見 _serve_static 的 card_stand_in）：原圖一到，重新整理就換成清楚的。
    stand_in = card_stand_in(rel)
    if stand_in is not None:
        return static_path(stand_in)
    return None


def card_stand_in(rel: str) -> str | None:
    """cards/<檔名>.webp 的縮圖路徑（cards/thumb/<檔名>.webp）；不是卡面原圖就回 None。"""
    parts = [x for x in str(rel).replace("\\", "/").split("/") if x]
    if len(parts) == 2 and parts[0] == "cards" and parts[1].endswith(".webp"):
        return f"cards/thumb/{parts[1]}"
    return None


def own_js_files() -> list[str]:
    """WEB、SHARED 底下自己寫的 .js（相對路徑，/ 分隔）。第三方（vendor）不收。兩秒內不重掃。"""
    now = time.time()
    if _ASSET_SCAN["files"] and now - _ASSET_SCAN["t"] < 2:
        return _ASSET_SCAN["files"]
    seen: set[str] = set()
    for base in {WEB, SHARED}:
        for root, dirs, files in os.walk(base):
            dirs[:] = [d for d in dirs if d not in _ASSET_SKIP_DIRS and not d.startswith(".")]
            for name in files:
                if name.endswith(".js"):
                    seen.add(Path(root, name).relative_to(base).as_posix())
    _ASSET_SCAN.update(t=now, files=sorted(seen))
    return _ASSET_SCAN["files"]


def _local_rel(url: str) -> str | None:
    """頁面上寫的相對網址 → 網站根目錄底下的相對路徑。外部網址、已經帶參數的都不動。"""
    if not url or "?" in url or "#" in url or ":" in url or url.startswith("//"):
        return None
    rel = url[2:] if url.startswith("./") else url.lstrip("/")
    if not rel or ".." in rel.split("/"):
        return None
    return rel


def versioned_html(html: str, version_of, module_files) -> str:
    """HTML 裡自己的程式檔、樣式表和 fetch 預載換成帶版本的網址，並放入 import map。

    version_of(rel) → 短雜湊（找不到就 None，那個檔照舊）。
    module_files：放進 import map 的 .js（模組彼此 import 的時候用）。
    頁面原本就有 import map（排字匣的 three.js）就合併，並整張移到最前面 —— 放在 modulepreload
    後面的話，預載的模組會在對照表生效以前用舊網址載進來，同一支模組變成兩份。
    """
    imports: dict[str, str] = {}
    for rel in module_files:
        v = version_of(rel)
        if v:
            imports["/" + rel] = f"/{rel}?v={v}"
    old = _IMPORTMAP_RE.search(html)
    extra: dict = {}
    if old:
        try:
            extra = json.loads(old.group(1))
        except ValueError:
            return html  # 看不懂原本的 import map：整頁照舊，不冒險
        if not isinstance(extra, dict):
            return html
        html = html[: old.start()] + html[old.end():]
    merged = dict(extra)
    merged["imports"] = {**imports, **(extra.get("imports") or {})}

    def swap(m: re.Match) -> str:
        tag = m.group(0)
        low = tag.lower()
        if low.startswith("<script"):
            # 一般的 <script src>（language.js）也換：它擋在 <head> 裡，沒版本就每次換頁都要回去問一次才畫得出來。
            if 'type="module"' not in low and "src=" not in low:
                return tag
        elif ('rel="modulepreload"' not in low and 'rel="stylesheet"' not in low
              and not ('rel="preload"' in low and 'as="fetch"' in low)):
            return tag

        def one(a: re.Match) -> str:
            rel = _local_rel(a.group(2))
            v = version_of(rel) if rel else None
            return f'{a.group(1)}="{a.group(2)}?v={v}"' if v else a.group(0)

        return _URL_ATTR_RE.sub(one, tag)

    html = _TAG_RE.sub(swap, html)
    low = html.lower()
    spots = [i for i in (low.find("<link"), low.find("<script")) if i >= 0]
    if not spots:
        head = low.find("</head>")
        if head < 0:
            return html
        spots = [head]
    at = min(spots)
    block = '<script type="importmap">' + json.dumps(merged, ensure_ascii=False, separators=(",", ":")) + "</script>\n    "
    return html[:at] + block + html[at:]


def ping() -> dict:
    now = time.time()
    if _PING["val"] is not None and now - _PING["t"] < 2:
        return _PING["val"]
    try:
        # 開著內建引擎、剛剛才敲過門沒人接：直接說沒開。Windows 連沒人聽的埠要 2 秒才回拒絕，燈號就慢 2 秒
        if engine_enabled() and ENGINE.comfy_down(comfy_base()):
            raise ConnectionError("連不到 ComfyUI")
        stats = api("GET", "/system_stats", timeout=8)
        ver = ""
        if isinstance(stats, dict):
            ver = str((stats.get("system") or {}).get("comfyui_version") or "")
        val = {
            "ok": True,
            "base": comfy_base(),
            "version": ver,
            # 慢顯卡（AMD ROCm 載模型／搬顯存）可能安靜很久，前端的放棄門檻
            # 得跟著機器走，所以由 config.json 決定而不是寫死在 boot.js。
            "streamIdleMs": int(cfg("client.streamIdleMs", "", 90000)),
            "sampler": SAMPLER,
            "scheduler": SCHEDULER,
            "steps": STEPS,
            "cfg": CFG,
        }
    except Exception as exc:
        val = {
            "ok": False,
            "base": comfy_base(),
            "error": str(exc),
            "streamIdleMs": int(cfg("client.streamIdleMs", "", 90000)),
            "sampler": SAMPLER,
            "scheduler": SCHEDULER,
            "steps": STEPS,
            "cfg": CFG,
        }
    if engine_enabled():
        val["engine"] = {**ENGINE.status(), "active": engine_active(val["base"])}
        if val.get("ok") and not val["engine"]["active"]:
            threading.Thread(target=_remember_comfy, name="engine-remember", daemon=True).start()
    _PING["t"] = now
    _PING["val"] = val
    return val


def convert_loras(loras_in) -> list:
    """前端 [{folder, file, strength}] → [(lora_name, strength), …]，最多兩筆。

    ComfyUI 的 lora_name 是全部用反斜線的相對路徑。folder 可能是 Character/other
    這種 POSIX 路徑，混用正反斜線會整批 400。"""
    if not isinstance(loras_in, list):
        return []
    out = []
    for lora in loras_in[:2]:
        lora = lora or {}
        if not lora.get("file"):
            continue
        folder = (lora.get("folder") or "").replace("/", "\\")
        lname = (folder + "\\" + lora["file"]) if folder else lora["file"]
        try:
            strength = float(lora.get("strength", 0.8))
        except (TypeError, ValueError):
            strength = 0.8
        out.append((lname, strength))
    return out


def model_format_overrides() -> dict:
    """config.json 的 models.formats：檔名片段 → illustrious／pony／anima／krea2／zimage。"""
    raw = cfg("models.formats", "", None)
    return raw if isinstance(raw, dict) else {}


def anima_options() -> dict:
    """Anima 工作流的預設（ComfyUI 內建 Text to Image (Anima Base 1.0)）。models.anima.* 可覆寫。"""
    def pick(key, default):
        v = cfg(f"models.anima.{key}", "", None)
        return default if v is None or v == "" else v

    return {
        "textEncoder": str(pick("textEncoder", "qwen_3_06b_base.safetensors")),
        "vae": str(pick("vae", "qwen_image_vae.safetensors")),
        "clipType": str(pick("clipType", "stable_diffusion")),
        "steps": sampling_value(pick("steps", 30), "steps", 30),
        "cfg": sampling_value(pick("cfg", 4), "cfg", 4),
        "sampler": str(pick("sampler", "er_sde")),
        "scheduler": str(pick("scheduler", "simple")),
    }


def pony_clip_skip() -> int:
    """Pony 的 CLIP skip。models.pony.clipSkip，預設 2 → stop_at_clip_layer -2。"""
    raw = cfg("models.pony.clipSkip", "", 2)
    try:
        n = int(float(raw))
    except (TypeError, ValueError):
        n = 2
    if n <= 0:
        n = 2
    return min(n, 12)


def _configured(path: str, default):
    """config 有寫就用；沒寫或空字串用 default。"""
    v = cfg(path, "", None)
    return default if v is None or v == "" else v


def family_sampling_defaults(fmt: str) -> dict:
    """這一家的取樣預設。config models.<family>.steps|cfg|sampler|scheduler 可覆寫。

    illustrious、pony 沒寫就用 comfy.steps／cfg／sampler／scheduler。
    """
    if fmt == prompt_formats.ANIMA:
        opt = anima_options()
        return {
            "steps": opt["steps"],
            "cfg": opt["cfg"],
            "sampler": str(opt["sampler"]),
            "scheduler": str(opt["scheduler"]),
        }
    if fmt == prompt_formats.KREA2:
        base = {"steps": 8, "cfg": 1, "sampler": "euler", "scheduler": "simple"}
    elif fmt == prompt_formats.ZIMAGE:
        base = {"steps": 8, "cfg": 1, "sampler": "res_multistep", "scheduler": "simple"}
    elif fmt == prompt_formats.MOSS:
        # ComfyUI 官方範本 image_moss_image_t2i：25 步、CFG 2.5、er_sde、simple。
        base = {"steps": 25, "cfg": 2.5, "sampler": "er_sde", "scheduler": "simple"}
    else:
        base = {"steps": STEPS, "cfg": CFG, "sampler": SAMPLER, "scheduler": SCHEDULER}
    return {
        "steps": sampling_value(_configured(f"models.{fmt}.steps", base["steps"]), "steps", base["steps"]),
        "cfg": sampling_value(_configured(f"models.{fmt}.cfg", base["cfg"]), "cfg", base["cfg"]),
        "sampler": str(_configured(f"models.{fmt}.sampler", base["sampler"])),
        "scheduler": str(_configured(f"models.{fmt}.scheduler", base["scheduler"])),
    }


def _given_sampling(raw, kind: str, default):
    """有給、而且是數字，才回夾過範圍的值；沒給或不是數字回 None。"""
    if raw is None or raw == "" or isinstance(raw, bool):
        return None
    try:
        v = float(raw)
    except (TypeError, ValueError):
        return None
    if v != v:
        return None
    return sampling_value(raw, kind, default)


def resolve_sampling(fmt: str, steps=None, cfg_scale=None, family_sampling=None) -> dict:
    """這次底模要用的取樣。familySampling[家族] 的欄位 → payload 頂層的 steps／cfg → 家族預設。

    sampler、scheduler 只看 familySampling 和家族預設（舊前端沒有這兩欄）。
    不在 ComfyUI 的 KSampler 選單裡就退回家族預設；連不上就不檢查。
    """
    defaults = family_sampling_defaults(fmt)
    fam = {}
    if isinstance(family_sampling, dict):
        one = family_sampling.get(fmt)
        if isinstance(one, dict):
            fam = one

    def pick(kind, top):
        if kind in fam:
            got = _given_sampling(fam.get(kind), kind, defaults[kind])
            if got is not None:
                return got
        got = _given_sampling(top, kind, defaults[kind])
        if got is not None:
            return got
        return defaults[kind]

    sampler = defaults["sampler"]
    scheduler = defaults["scheduler"]
    if isinstance(fam.get("sampler"), str) and fam["sampler"].strip():
        sampler = fam["sampler"].strip()
    if isinstance(fam.get("scheduler"), str) and fam["scheduler"].strip():
        scheduler = fam["scheduler"].strip()
    choices = ksampler_choices()
    if choices is not None:
        names, schedulers = choices
        if sampler not in names:
            sampler = defaults["sampler"]
        if scheduler not in schedulers:
            scheduler = defaults["scheduler"]
    return {
        "steps": pick("steps", steps),
        "cfg": pick("cfg", cfg_scale),
        "sampler": sampler,
        "scheduler": scheduler,
    }


_NATURAL_SPEC = {
    prompt_formats.KREA2: {
        "clip": "qwen3vl_4b_fp8_scaled.safetensors",
        "vae": "qwen_image_vae.safetensors",
        "clipType": "krea2",
        "key": "krea2",
    },
    prompt_formats.ZIMAGE: {
        "clip": "qwen_3_4b.safetensors",
        "vae": "ae.safetensors",
        "clipType": "lumina2",
        "key": "zimage",
    },
    # MOSS-Image（OpenMOSS，2026-10）：Qwen3.5-9B 文字編碼器（CLIPLoader 類型 moss_image，ComfyUI 要夠新）＋FLUX.2 VAE。
    prompt_formats.MOSS: {
        "clip": "qwen3.5_9b_w4a8_gptq.safetensors",
        "vae": "flux2-vae_small.safetensors",
        "clipType": "moss_image",
        "key": "moss",
    },
}


def _menu_basename(name: str) -> str:
    return str(name or "").replace("\\", "/").rsplit("/", 1)[-1].lower()


def _first_menu(names, pred, default: str) -> str:
    for n in names or []:
        if pred(n):
            return str(n)
    return default


def natural_files(fmt: str) -> tuple[str, str, str]:
    """Krea 2／Z-Image 的文字編碼器、VAE、CLIP type。

    config models.<family>.textEncoder／vae 有寫就用。沒寫就從 ComfyUI 的選單挑
    （Krea 2 的文字編碼器含 qwen3vl_4b、VAE 含 qwen_image_vae；Z-Image 的文字編碼器含
    qwen_3_4b 且不能是 qwen3vl_4b、VAE 檔名去掉資料夾後是 ae.safetensors）。
    選單沒有或連不上，就用預設檔名，讓 ComfyUI 退件時講缺哪個檔、該放哪個資料夾。
    """
    spec = _NATURAL_SPEC[fmt]
    key = spec["key"]
    clip = str(_configured(f"models.{key}.textEncoder", "") or "")
    vae = str(_configured(f"models.{key}.vae", "") or "")
    if not clip:
        names = menu_names("CLIPLoader", "clip_name")
        if fmt == prompt_formats.MOSS:
            clip = _first_menu(names, lambda n: "qwen3.5_9b" in str(n).lower() or "qwen3_5_9b" in str(n).lower(), spec["clip"])
        elif fmt == prompt_formats.KREA2:
            clip = _first_menu(names, lambda n: "qwen3vl_4b" in str(n).lower(), spec["clip"])
        else:
            clip = _first_menu(
                names,
                lambda n: "qwen_3_4b" in str(n).lower() and "qwen3vl_4b" not in str(n).lower(),
                spec["clip"],
            )
    if not vae:
        names = menu_names("VAELoader", "vae_name")
        if fmt == prompt_formats.MOSS:
            # 範本用 flux2-vae_small；沒有就用一般的 flux2-vae（同一套 latent）。
            vae = _first_menu(names, lambda n: _menu_basename(n).startswith("flux2-vae_small"), "")
            vae = vae or _first_menu(names, lambda n: _menu_basename(n).startswith("flux2-vae"), spec["vae"])
        elif fmt == prompt_formats.KREA2:
            vae = _first_menu(names, lambda n: "qwen_image_vae" in _menu_basename(n), spec["vae"])
        else:
            exact = [n for n in names or [] if str(n).replace("\\", "/") == "ae.safetensors"]
            vae = str(exact[0]) if exact else _first_menu(
                names, lambda n: _menu_basename(n) == "ae.safetensors", spec["vae"],
            )
    return clip, vae, spec["clipType"]


def workflow_model_sources(wf: dict):
    """自訂工作流的底模從哪裡出來：(model 來源, clip 來源)，各是 (節點 id, 輸出編號)，找不到是 None。

    CheckpointLoader 一個節點出 model、clip；Anima、Flux 這類 UNETLoader 出 model，文字編碼另外由 CLIPLoader 出
    （DualCLIPLoader、TripleCLIPLoader 也是）。只有 model 沒有 clip 的，LoRA 只接 model。"""
    for nid, n in wf.items():
        if isinstance(n, dict) and n.get("class_type") in ("CheckpointLoaderSimple", "CheckpointLoader"):
            return (str(nid), 0), (str(nid), 1)
    model = clip = None
    for nid, n in wf.items():
        ct = str(n.get("class_type") or "") if isinstance(n, dict) else ""
        low = ct.lower()
        if model is None and "unet" in low and "loader" in low:
            model = (str(nid), 0)
        elif clip is None and "cliploader" in low:
            clip = (str(nid), 0)
    return model, (clip if model is not None else None)


def inject_lora(wf: dict, lora_name: str, strength: float, model_src=None, clip_src=None) -> None:
    """插入一個 LoraLoader：把吃 model／clip 的節點改接到它。

    沒指定來源時，找 CheckpointLoaderSimple 的 model([_,0])／clip([_,1])。
    VAE([_,2]) 不動。連呼叫兩次會自動疊成來源 → LoRA2 → LoRA1 → 其餘。
    Anima 的 model 和 clip 來自不同節點，呼叫端傳 model_src／clip_src（節點 id, 輸出編號）。"""
    if model_src is None or clip_src is None:
        ckpt = None
        for nid, n in wf.items():
            if isinstance(n, dict) and n.get("class_type") in ("CheckpointLoaderSimple", "CheckpointLoader"):
                ckpt = str(nid)
                break
        if ckpt is None:
            return
        model_src = (ckpt, 0)
        clip_src = (ckpt, 1)
    model_id, model_out = str(model_src[0]), model_src[1]
    clip_id, clip_out = str(clip_src[0]), clip_src[1]
    lid = "201"
    while lid in wf:
        lid = str(int(lid) + 1)
    wf[lid] = {
        "class_type": "LoraLoader",
        "inputs": {
            "lora_name": lora_name,
            "strength_model": float(strength),
            "strength_clip": float(strength),
            "model": [model_id, model_out],
            "clip": [clip_id, clip_out],
        },
    }
    for nid, n in wf.items():
        if nid == lid or not isinstance(n, dict):
            continue
        for k, v in (n.get("inputs") or {}).items():
            if not (isinstance(v, list) and len(v) == 2):
                continue
            src = str(v[0])
            if src == model_id and v[1] == model_out:
                n["inputs"][k] = [lid, 0]
            elif src == clip_id and v[1] == clip_out:
                n["inputs"][k] = [lid, 1]


def inject_lora_model_only(wf: dict, lora_name: str, strength: float, model_src) -> None:
    """LoraLoaderModelOnly：只接 model，不接 clip。連呼叫兩次會疊成來源 → 後加的 → 先加的 → 其餘。"""
    model_id, model_out = str(model_src[0]), model_src[1]
    lid = "201"
    while lid in wf:
        lid = str(int(lid) + 1)
    wf[lid] = {
        "class_type": "LoraLoaderModelOnly",
        "inputs": {
            "lora_name": lora_name,
            "strength_model": float(strength),
            "model": [model_id, model_out],
        },
    }
    for nid, n in wf.items():
        if nid == lid or not isinstance(n, dict):
            continue
        for k, v in (n.get("inputs") or {}).items():
            if not (isinstance(v, list) and len(v) == 2):
                continue
            if str(v[0]) == model_id and v[1] == model_out:
                n["inputs"][k] = [lid, 0]


def _rating_arg(rating, sfw: bool):
    return rating if rating is not None else sfw


def negative_rules() -> dict:
    """使用者自訂的負面詞（data/settings.json 的 negativePrompts，negative_prompts.py）。"""
    return negative_prompts.clean_store(workflows.load_settings().get("negativePrompts"))


def custom_negative(default_full: str, default_base: str, family: str, ckpt_name=None, workflow=None) -> str:
    """預設的負面詞套上使用者的規則（沒設就原樣）。分級補的字、防未成年的字不管規則怎麼寫都會在。"""
    rule = negative_prompts.resolve(negative_rules(), family, ckpt_name, workflow)
    return negative_prompts.compose(default_full, default_base, rule)


def _negative_text(fmt: str, rating, sfw: bool, ckpt_name=None, custom: bool = True) -> str:
    arg = _rating_arg(rating, sfw)
    full = prompt_formats.negative_for(fmt, arg, negative_for(arg))
    if not custom:
        return full
    base = prompt_formats.negative_for(fmt, "explicit", NEGATIVE)
    return custom_negative(full, base, fmt, ckpt_name)


def negative_view() -> dict:
    """/api/negative-prompts：各家族可以改的預設、各分級一定會補的字、防未成年的字，加上目前存的規則。"""
    families = {}
    for fmt in prompt_formats.FORMATS:
        base = prompt_formats.negative_for(fmt, "explicit", NEGATIVE)
        families[fmt] = {
            "label": prompt_formats.LABELS.get(fmt, fmt),
            "base": negative_prompts.editable(base),
            "rating": {
                r: negative_prompts.locked_for(prompt_formats.negative_for(fmt, r, negative_for(r)), base)
                for r in ("general", "sensitive")
            },
        }
    return {"ok": True, "rules": negative_rules(), "families": families, "guard": list(negative_prompts.AGE_GUARD)}


def save_negative_rule(payload: dict) -> dict:
    scope = str(payload.get("scope") or "")
    key = str(payload.get("key") or "")
    if scope == "families" and key not in prompt_formats.FORMATS:
        raise ValueError("不認得這個模型家族")
    workflows.update_setting("negativePrompts", lambda cur: negative_prompts.set_rule(cur, scope, key, payload.get("rule")))
    return negative_view()


def build_anima_workflow(positive: str, width: int, height: int, seed: int, loras, ckpt_name: str,
                         sfw: bool = False, rating=None, steps=None, cfg_scale=None,
                         sampler=None, scheduler=None, custom_negative: bool = True) -> dict:
    """Anima：UNETLoader + CLIPLoader + VAELoader，不是 checkpoint。LoRA 串在 UNET 和 CLIP 後面。"""
    opt = anima_options()
    if steps is None:
        steps = opt["steps"]
    if cfg_scale is None:
        cfg_scale = opt["cfg"]
    if sampler is None:
        sampler = opt["sampler"]
    if scheduler is None:
        scheduler = opt["scheduler"]
    unet_name = str(ckpt_name)
    if unet_name.lower().startswith(prompt_formats.UNET_PREFIX):
        unet_name = unet_name[len(prompt_formats.UNET_PREFIX):]
    wf = {
        "13": {
            "class_type": "UNETLoader",
            "inputs": {"unet_name": unet_name, "weight_dtype": "default"},
        },
        "14": {
            "class_type": "CLIPLoader",
            "inputs": {
                "clip_name": opt["textEncoder"],
                "type": opt["clipType"],
                "device": "default",
            },
        },
        "15": {
            "class_type": "VAELoader",
            "inputs": {"vae_name": opt["vae"]},
        },
        "36": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": positive, "clip": ["14", 0]},
        },
        "37": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": _negative_text(prompt_formats.ANIMA, rating, sfw, ckpt_name, custom_negative), "clip": ["14", 0]},
        },
        "119": {
            "class_type": "EmptyLatentImage",
            "inputs": {"width": int(width), "height": int(height), "batch_size": 1},
        },
        "35": {
            "class_type": "KSampler",
            "inputs": {
                "seed": int(seed),
                "steps": steps,
                "cfg": cfg_scale,
                "sampler_name": sampler,
                "scheduler": scheduler,
                "denoise": 1.0,
                "model": ["13", 0],
                "positive": ["36", 0],
                "negative": ["37", 0],
                "latent_image": ["119", 0],
            },
        },
        "85": {
            "class_type": "VAEDecode",
            "inputs": {"samples": ["35", 0], "vae": ["15", 0]},
        },
        "200": {
            "class_type": "SaveImage",
            "inputs": {
                "filename_prefix": "danbooru_case/case",
                "images": ["85", 0],
            },
        },
    }
    for lora_name, strength in convert_loras(loras):
        inject_lora(wf, lora_name, strength, model_src=("13", 0), clip_src=("14", 0))
    return wf


def _unet_file(ckpt_name: str) -> str:
    name = str(ckpt_name)
    if name.lower().startswith(prompt_formats.UNET_PREFIX):
        return name[len(prompt_formats.UNET_PREFIX):]
    return name


def build_natural_workflow(fmt: str, positive: str, width: int, height: int, seed: int, loras, ckpt_name: str,
                           sfw: bool = False, rating=None, sampling: dict | None = None,
                           custom_negative: bool = True) -> dict:
    """Krea 2、Z-Image：UNET + CLIP + VAE。CFG ≤ 1 負面用 ConditioningZeroOut；LoRA 只接 model。

    Z-Image 多一個 ModelSamplingAuraFlow（shift 3）接在 UNET 後面，空 latent 用 EmptySD3LatentImage。
    """
    sampling = sampling or resolve_sampling(fmt)
    clip_name, vae_name, clip_type = natural_files(fmt)
    if float(sampling["cfg"]) <= 1:
        negative = {
            "class_type": "ConditioningZeroOut",
            "inputs": {"conditioning": ["36", 0]},
        }
    else:
        negative = {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": _negative_text(fmt, rating, sfw, ckpt_name, custom_negative), "clip": ["14", 0]},
        }
    wf = {
        "13": {
            "class_type": "UNETLoader",
            "inputs": {"unet_name": _unet_file(ckpt_name), "weight_dtype": "default"},
        },
        "14": {
            "class_type": "CLIPLoader",
            "inputs": {"clip_name": clip_name, "type": clip_type, "device": "default"},
        },
        "15": {
            "class_type": "VAELoader",
            "inputs": {"vae_name": vae_name},
        },
        "36": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": positive, "clip": ["14", 0]},
        },
        "37": negative,
        "119": {
            "class_type": "EmptySD3LatentImage" if fmt == prompt_formats.ZIMAGE else "EmptyFlux2LatentImage" if fmt == prompt_formats.MOSS else "EmptyLatentImage",
            "inputs": {"width": int(width), "height": int(height), "batch_size": 1},
        },
        "35": {
            "class_type": "KSampler",
            "inputs": {
                "seed": int(seed),
                "steps": sampling["steps"],
                "cfg": sampling["cfg"],
                "sampler_name": sampling["sampler"],
                "scheduler": sampling["scheduler"],
                "denoise": 1.0,
                "model": ["16", 0] if fmt in (prompt_formats.ZIMAGE, prompt_formats.MOSS) else ["13", 0],
                "positive": ["36", 0],
                "negative": ["37", 0],
                "latent_image": ["119", 0],
            },
        },
        "85": {
            "class_type": "VAEDecode",
            "inputs": {"samples": ["35", 0], "vae": ["15", 0]},
        },
        "200": {
            "class_type": "SaveImage",
            "inputs": {
                "filename_prefix": "danbooru_case/case",
                "images": ["85", 0],
            },
        },
    }
    if fmt == prompt_formats.ZIMAGE:
        wf["16"] = {
            "class_type": "ModelSamplingAuraFlow",
            "inputs": {"model": ["13", 0], "shift": 3},
        }
    elif fmt == prompt_formats.MOSS:
        # 官方範本：負面那一支在第 22 層跳過（前一半的步數），細節比較清楚。
        wf["16"] = {
            "class_type": "SkipLayerGuidanceDiTSimple",
            "inputs": {"model": ["13", 0], "double_layers": "", "single_layers": "22", "start_percent": 0.0, "end_percent": 0.5},
        }
    for lora_name, strength in convert_loras(loras):
        inject_lora_model_only(wf, lora_name, strength, ("13", 0))
    return wf


def build_workflow(positive: str, width: int, height: int, seed: int, loras=None,
                   ckpt=None, sfw: bool = False, rating=None, steps=None, cfg_scale=None, pose=None,
                   family_sampling=None, custom_negative: bool = True) -> dict:
    """custom_negative=False：不套使用者自訂的負面詞（卡面烘焙：同一張牌誰烤都一樣）。"""
    ckpt_name = resolve_ckpt(ckpt)
    fmt = prompt_formats.format_of(ckpt_name, model_format_overrides(), lookup_base_model(ckpt_name))
    sampling = resolve_sampling(fmt, steps, cfg_scale, family_sampling)
    if fmt in (prompt_formats.ANIMA, prompt_formats.KREA2, prompt_formats.ZIMAGE, prompt_formats.MOSS):
        if not str(ckpt_name).lower().startswith(prompt_formats.UNET_PREFIX):
            # base_model 說它是 Anima／Krea 2／Z-Image／MOSS-Image，卻放在 checkpoints：UNETLoader 讀不到那個資料夾。
            raise ValueError(f"{prompt_formats.LABELS.get(fmt, fmt)} 是 diffusion model，要放在 ComfyUI 的 models/diffusion_models（或 models/unet），不是 checkpoints：搬過去、重開 ComfyUI")
        if pose:
            raise ValueError(f"{prompt_formats.LABELS.get(fmt, fmt)} 底模還不能用姿勢參考")
        if fmt == prompt_formats.ANIMA:
            return build_anima_workflow(
                positive, width, height, seed, loras, ckpt_name,
                sfw=sfw, rating=rating,
                steps=sampling["steps"], cfg_scale=sampling["cfg"],
                sampler=sampling["sampler"], scheduler=sampling["scheduler"],
                custom_negative=custom_negative,
            )
        return build_natural_workflow(
            fmt, positive, width, height, seed, loras, ckpt_name,
            sfw=sfw, rating=rating, sampling=sampling, custom_negative=custom_negative,
        )
    clip_from = ["13", 1]
    wf = {
        "13": {
            "class_type": "CheckpointLoaderSimple",
            "inputs": {"ckpt_name": ckpt_name},
        },
        "36": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": positive, "clip": clip_from},
        },
        "37": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": _negative_text(fmt, rating, sfw, ckpt_name, custom_negative), "clip": ["13", 1]},
        },
        "119": {
            "class_type": "EmptyLatentImage",
            "inputs": {"width": int(width), "height": int(height), "batch_size": 1},
        },
        "35": {
            "class_type": "KSampler",
            "inputs": {
                "seed": int(seed),
                "steps": sampling["steps"],
                "cfg": sampling["cfg"],
                "sampler_name": sampling["sampler"],
                "scheduler": sampling["scheduler"],
                "denoise": 1.0,
                "model": ["13", 0],
                "positive": ["36", 0],
                "negative": ["37", 0],
                "latent_image": ["119", 0],
            },
        },
        "85": {
            "class_type": "VAEDecode",
            "inputs": {"samples": ["35", 0], "vae": ["13", 2]},
        },
        "200": {
            "class_type": "SaveImage",
            "inputs": {
                "filename_prefix": "danbooru_case/case",
                "images": ["85", 0],
            },
        },
    }
    if fmt == prompt_formats.PONY:
        # 文字編碼前先把 CLIP 停在倒數第 n 層（Pony 預設 clip skip 2）。
        wf["14"] = {
            "class_type": "CLIPSetLastLayer",
            "inputs": {"clip": ["13", 1], "stop_at_clip_layer": -pony_clip_skip()},
        }
        wf["36"]["inputs"]["clip"] = ["14", 0]
        wf["37"]["inputs"]["clip"] = ["14", 0]
    for lora_name, strength in convert_loras(loras):
        inject_lora(wf, lora_name, strength)
    if pose:
        inject_pose(wf, pose, int(width), int(height))
    return wf


# === 姿勢參考（web6／web7 規則裡的「姿勢」）=================================================
# 一張參考圖（照片、自己的成品、作品冊的圖）→ 裁成這張的長寬比 → AIO Aux Preprocessor 的
# OpenposePreprocessor 抓骨架（專案主指定，不用 DWPose）→ OpenPose ControlNet（SetUnionControlNetType=openpose）。
# 參考圖先由前端縮到 1024 以內，POST /api/pose/upload 傳進 Comfy 的 input/danbooru_pose（檔名是內容雜湊，
# 同一張不重複傳）；生圖時 payload 帶 {"pose": {"name", "strength", "end"}}。只套在內建工作流。
# 骨架節點每張都一樣：Comfy 會沿用上一張算好的結果，只有第一張多花幾秒。
POSE_SUBFOLDER = "danbooru_pose"
POSE_NAME_RE = re.compile(r"^danbooru_pose/pose_[0-9a-f]{16}\.(png|jpg|webp)$")
POSE_MAX_BYTES = 4 * 1024 * 1024
# 預設照專案主試好的那一份：strength 1、end 1。
POSE_STRENGTH = (0.2, 1.2, 1.0)
POSE_END = (0.3, 1.0, 1.0)
POSE_PREPROCESSOR = {"class_type": "AIO_Preprocessor", "preprocessor": "OpenposePreprocessor", "resolution": 512}


POSE_WAIT_SEC = 180


class PoseError(ValueError):
    pass


def parse_pose(raw) -> dict | None:
    """payload["pose"] → {"name", "strength", "end"}；沒給（或給的不是參考圖）回 None。"""
    if not isinstance(raw, dict):
        return None
    name = str(raw.get("name") or "").replace("\\", "/")
    if not POSE_NAME_RE.match(name):
        return None

    def clamp(v, lo, hi, default):
        try:
            x = float(v)
        except (TypeError, ValueError):
            return default
        return default if x != x else max(lo, min(hi, x))

    return {
        "name": name,
        "strength": round(clamp(raw.get("strength"), *POSE_STRENGTH), 2),
        "end": round(clamp(raw.get("end"), *POSE_END), 2),
        # 姿勢編輯器（pose-editor.js）畫的：本身就是 OpenPose 骨架圖，不必再抓一次。
        "skeleton": raw.get("skeleton") is True,
    }


def pose_controlnet() -> str:
    """ControlNet 檔名。設定檔 comfy.poseControlNet 可以指定；不然先找 Illustrious 的 OpenPose，
    再找任何 OpenPose，最後退到 Union。後面一律接 SetUnionControlNetType=openpose（專案主的工作流就是這樣接）。"""
    names = models_from_comfy("controlnet")
    want = str(cfg("comfy.poseControlNet", "POSE_CONTROLNET", "") or "").strip()
    if want:
        hit = next((n for n in names if n == want or n.replace("\\", "/").endswith(want.replace("\\", "/"))), None)
        if hit:
            return hit
    low = [(n, n.lower()) for n in names]
    for test in (lambda x: "openpose" in x and "illustrious" in x, lambda x: "openpose" in x, lambda x: "union" in x):
        hit = next((n for n, x in low if test(x)), None)
        if hit:
            return hit
    raise PoseError("ComfyUI 裡找不到 OpenPose 的 ControlNet：重開啟動檔會自動下載（約 2.5GB），下載完就能用")


_POSE_NODE_CACHE = {"t": 0.0, "ok": False}


def pose_node_ready() -> None:
    """ComfyUI 有沒有 AIO Aux Preprocessor（comfyui_controlnet_aux）。沒有就明講怎麼補，不丟 Comfy 的原始錯誤。"""
    now = time.time()
    if _POSE_NODE_CACHE["ok"] and now - _POSE_NODE_CACHE["t"] < 60:
        return
    try:
        info = api("GET", f"/object_info/{POSE_PREPROCESSOR['class_type']}", timeout=8)
    except Exception:
        return  # 問不到就讓 Comfy 自己說
    ok = isinstance(info, dict) and POSE_PREPROCESSOR["class_type"] in info
    _POSE_NODE_CACHE.update(t=now, ok=ok)
    if not ok:
        raise PoseError("ComfyUI 還沒有 AIO Aux Preprocessor（comfyui_controlnet_aux 節點）：重開啟動檔會自動裝，裝完重開一次 ComfyUI")


def inject_pose(wf: dict, pose: dict, width: int, height: int) -> None:
    """在內建工作流的 KSampler 前面接上姿勢：正負提示詞都經過 ControlNetApplyAdvanced。"""
    sampler = next((nid for nid, n in wf.items() if isinstance(n, dict) and n.get("class_type") == "KSampler"), None)
    ckpt = next((nid for nid, n in wf.items() if isinstance(n, dict) and n.get("class_type") == "CheckpointLoaderSimple"), None)
    if sampler is None or ckpt is None:
        return
    if not pose.get("skeleton"):
        pose_node_ready()
    net = pose_controlnet()
    ks = wf[sampler]["inputs"]
    wf["300"] = {"class_type": "LoadImage", "inputs": {"image": pose["name"]}}
    # 先裁成這一張的長寬比：不然 ControlNet 把骨架硬拉成畫布的比例，手腳會變形。
    wf["301"] = {"class_type": "ImageScale", "inputs": {"image": ["300", 0], "upscale_method": "lanczos", "width": width, "height": height, "crop": "center"}}
    hint = ["301", 0]
    if not pose.get("skeleton"):
        wf["302"] = {
            "class_type": POSE_PREPROCESSOR["class_type"],
            "inputs": {"image": ["301", 0], "preprocessor": POSE_PREPROCESSOR["preprocessor"], "resolution": POSE_PREPROCESSOR["resolution"]},
        }
        hint = ["302", 0]
    wf["303"] = {"class_type": "ControlNetLoader", "inputs": {"control_net_name": net}}
    wf["304"] = {"class_type": "SetUnionControlNetType", "inputs": {"control_net": ["303", 0], "type": "openpose"}}
    control = ["304", 0]
    wf["305"] = {
        "class_type": "ControlNetApplyAdvanced",
        "inputs": {
            "positive": ks["positive"],
            "negative": ks["negative"],
            "control_net": control,
            "image": hint,
            "strength": float(pose["strength"]),
            "start_percent": 0.0,
            "end_percent": float(pose["end"]),
            "vae": [ckpt, 2],
        },
    }
    ks["positive"] = ["305", 0]
    ks["negative"] = ["305", 1]


# 參考圖、編輯器畫的骨架都存在 Comfy 的 input/danbooru_pose：每改一次姿勢多一張，留最近這幾張。
# 同一張再用一次會重傳（覆蓋、時間變新），常用的不會被清掉。佇列裡正用著的不刪。
# 成品牆上的舊圖重印時還要用它：留 200 張（以前 60 張，多換幾次姿勢，舊成品重印就在 ComfyUI 那邊找不到圖）。
POSE_INPUT_KEEP = 200
POSE_FILE_RE = re.compile(r"^pose_[0-9a-f]{16}\.(png|jpg|webp)$")


def pose_input_dir() -> Path | None:
    hires = hires_input_dir()
    return hires.parent / POSE_SUBFOLDER if hires is not None else None


def prune_pose_inputs(keep: int = POSE_INPUT_KEEP, folder: Path | None = None, protect: set[str] | None = None) -> list[str]:
    """刪掉 input/danbooru_pose 裡較舊的參考圖。只在 Comfy 跑在這台、問得到佇列時才動（folder 給了就是測試）。"""
    if folder is None:
        if os.environ.get("NO_HIRES_PRUNE") or not comfy_is_local():
            return []
        folder = pose_input_dir()
        if folder is None or not folder.is_dir():
            return []
        try:
            queue = api("GET", "/queue", timeout=5)
        except Exception:
            return []
        protect = set(protect or ())
        for key in ("queue_running", "queue_pending"):
            for item in (queue or {}).get(key) or []:
                prompt = item[2] if isinstance(item, (list, tuple)) and len(item) > 2 else None
                for node in (prompt or {}).values() if isinstance(prompt, dict) else []:
                    if isinstance(node, dict) and node.get("class_type") == "LoadImage":
                        protect.add(str((node.get("inputs") or {}).get("image") or "").replace("\\", "/").split("/")[-1])
    files = []
    for path in Path(folder).iterdir():
        if path.is_file() and POSE_FILE_RE.match(path.name):
            try:
                files.append((path.stat().st_mtime, path.name, path))
            except OSError:
                continue
    files.sort()
    newest = {name for _, name, _ in files[-keep:]} if keep > 0 else set()
    deleted = []
    for _, name, path in files:
        if name in newest or name in (protect or set()):
            continue
        try:
            path.unlink()
            deleted.append(name)
        except OSError:
            continue
    return deleted


def pose_missing(pose: dict | None) -> bool:
    """這張要用的參考圖已經被清掉了（ComfyUI 在這台、資料夾看得到才判斷；看不到就當它還在）。"""
    if not pose or not comfy_is_local():
        return False
    folder = pose_input_dir()
    if folder is None or not folder.is_dir():
        return False
    return not (folder / pose["name"].split("/")[-1]).is_file()


POSE_GONE_TEXT = "這張用的姿勢參考圖已經被清掉了（ComfyUI 那邊只留最近 200 張）：在「姿勢參考」重選一張，或拿掉姿勢再印"


def pose_upload(payload: dict) -> dict:
    """{"image": "data:image/...;base64,..."} → 傳進 Comfy 的 input/danbooru_pose，回 {"name"}。"""
    raw = str((payload or {}).get("image") or "")
    m = re.match(r"^data:image/(png|jpeg|webp);base64,(.+)$", raw, re.S)
    if not m:
        raise PoseError("要一張 PNG、JPEG 或 WebP 的圖")
    try:
        data = base64.b64decode(m.group(2), validate=False)
    except (ValueError, TypeError):
        raise PoseError("圖片壞了")
    if not data or len(data) > POSE_MAX_BYTES:
        raise PoseError("圖片太大（上限 4MB；網頁會先縮小，還是太大就換一張）")
    ext = {"png": "png", "jpeg": "jpg", "webp": "webp"}[m.group(1)]
    name = f"pose_{hashlib.sha1(data).hexdigest()[:16]}.{ext}"
    stored = comfy_upload_image(data, name, subfolder=POSE_SUBFOLDER, mime=f"image/{m.group(1)}")
    if not POSE_NAME_RE.match(stored):
        stored = f"{POSE_SUBFOLDER}/{name}"
    try:
        prune_pose_inputs(protect={name})
    except OSError:
        pass
    return {"name": stored}


def _kps_people(data, w: int, h: int) -> list:
    """SavePoseKpsAsJsonFile 的內容 → [[ [x, y, on] × 18 ], …]（這張畫布的像素）。

    controlnet_aux 存的座標有的版本是 0～1、有的是像素：全部 ≤ 1 就當成比例。
    沒抓到的點 [0, 0, 0]：位置放在脖子（沒有脖子就畫面中間），標成藏起來，編輯器裡拉得出來。
    """
    frame = data[0] if isinstance(data, list) and data else data if isinstance(data, dict) else {}
    cw = float(frame.get("canvas_width") or w)
    ch = float(frame.get("canvas_height") or h)
    out = []
    for person in (frame.get("people") or [])[:3]:
        k = person.get("pose_keypoints_2d") or []
        if len(k) < 54:
            continue
        raw = [(float(k[i * 3]), float(k[i * 3 + 1]), float(k[i * 3 + 2])) for i in range(18)]
        seen = [(x, y) for x, y, c in raw if c > 0 and (x or y)]
        if len(seen) < 3:
            continue
        unit = max(max(x, y) for x, y in seen) <= 1.01
        sx, sy = (w, h) if unit else (w / cw, h / ch)
        pts = [[x * sx, y * sy, bool(c > 0 and (x or y))] for x, y, c in raw]
        anchor = pts[1] if pts[1][2] else [w / 2, h / 2, False]
        out.append([p if p[2] else [anchor[0], anchor[1], False] for p in pts])
    return out


def _pose_run(wf: dict) -> dict:
    """跑一次骨架偵測，回執行紀錄。front：插到佇列最前面（跟解析池一樣），不必排在十幾張圖後面。
    太久沒做完就從 ComfyUI 拿掉，不留一件沒人等的工作在佇列裡。"""
    prompt_id = api("POST", "/prompt", {"prompt": wf, "front": True}, timeout=60)["prompt_id"]
    try:
        return wait_done(prompt_id, timeout=POSE_WAIT_SEC)
    except TimeoutError as exc:
        comfy_drop(prompt_id)
        raise PoseError("ComfyUI 太久沒做完骨架（前面的圖還在印，或第一次要下載偵測模型），等一下再試") from exc


def pose_keypoints(payload: dict) -> dict:
    """參考圖 → 骨架座標（給姿勢編輯器接著改）。裁成這張的比例後用 OpenposePreprocessor 抓，跟出圖時同一種。"""
    name = str((payload or {}).get("name") or "")
    if not POSE_NAME_RE.match(name):
        raise PoseError("不是姿勢參考圖")
    try:
        w = max(256, min(2048, int(payload.get("w") or 1024)))
        h = max(256, min(2048, int(payload.get("h") or 1024)))
    except (TypeError, ValueError):
        raise PoseError("尺寸不對")
    pose_node_ready()
    wf = {
        "1": {"class_type": "LoadImage", "inputs": {"image": name}},
        "2": {"class_type": "ImageScale", "inputs": {"image": ["1", 0], "upscale_method": "lanczos", "width": w, "height": h, "crop": "center"}},
        "3": {"class_type": "OpenposePreprocessor", "inputs": {"image": ["2", 0], "detect_hand": "disable", "detect_body": "enable", "detect_face": "disable", "resolution": 512}},
        # 要一個輸出節點整條才會跑；骨架座標 OpenposePreprocessor 自己會放進執行紀錄（openpose_json）。
        "4": {"class_type": "PreviewImage", "inputs": {"images": ["3", 0]}},
    }
    hist = _pose_run(wf)
    raw = ((hist.get("outputs") or {}).get("3") or {}).get("openpose_json") or []
    try:
        data = json.loads(raw[0]) if raw else []
    except (ValueError, TypeError):
        data = []
    return {"w": w, "h": h, "people": _kps_people(data, w, h)}


def pose_preview(payload: dict) -> dict:
    """只跑骨架偵測給人看：抓到幾個人、手腳對不對。回 {"image": 骨架圖網址}。"""
    name = str((payload or {}).get("name") or "")
    if not POSE_NAME_RE.match(name):
        raise PoseError("不是姿勢參考圖")
    pose_node_ready()
    wf = {
        "1": {"class_type": "LoadImage", "inputs": {"image": name}},
        "2": {"class_type": POSE_PREPROCESSOR["class_type"], "inputs": {"image": ["1", 0], "preprocessor": POSE_PREPROCESSOR["preprocessor"], "resolution": POSE_PREPROCESSOR["resolution"]}},
        "3": {"class_type": "PreviewImage", "inputs": {"images": ["2", 0]}},
    }
    hist = _pose_run(wf)
    image = first_image_src(hist, ["3"])
    if not image:
        raise PoseError("骨架沒畫出來（Comfy 沒有回圖）")
    return {"image": image}


# ---- 解析池（image_parse.py）：一張圖丟進 WD14 Tagger，讀回 Danbooru 字 ----
_TAGGER_INFO = {"t": 0.0, "models": None}


def tagger_models(fresh: bool = False) -> list[str]:
    """ComfyUI 裝的 WD14 Tagger 認得的模型（沒裝是空的）。快取一分鐘：解析每一張都要先確認有沒有裝。"""
    now = time.time()
    if fresh or _TAGGER_INFO["models"] is None or now - _TAGGER_INFO["t"] > 60:
        info = api("GET", "/object_info/" + urllib.parse.quote(image_parse.TAGGER, safe=""), timeout=8)
        _TAGGER_INFO.update(t=now, models=image_parse.models_from(info if isinstance(info, dict) else {}))
    return list(_TAGGER_INFO["models"] or [])


def parse_options() -> dict:
    """GET /api/parse：解析設定面板要的模型清單、預設值。
    有本機 PixAI Tagger v1.0（onnxruntime）時，就算 ComfyUI 沒開也能解析！
    """
    px = pixai_tagger.status()
    comfy_models: list[str] = []
    comfy_err: str | None = None
    try:
        comfy_models = tagger_models(fresh=True)
    except Exception as exc:
        # 連線失敗只說「連不到」；HTTP 錯誤碼那類才把原文帶上。
        comfy_err = "" if isinstance(exc, OSError) and not hasattr(exc, "code") else str(exc)[:200]
    models: list[str] = []
    if px["available"]:
        models.append(pixai_tagger.MODEL_ID)
    for m in comfy_models:
        if m not in models:
            models.append(m)
    if not models and comfy_err is not None:
        return {
            "ok": False,
            "error": f"連不到 ComfyUI：{comfy_err}" if comfy_err else "連不到 ComfyUI",
            "code": "comfy_down",
            "defaults": image_parse.DEFAULTS,
            "sure": image_parse.SURE,
            "pixai": px,
        }
    return {
        "ok": True,
        "installed": bool(models),
        "models": models,
        "defaults": image_parse.DEFAULTS,
        "sure": image_parse.SURE,
        "pixai": px,
    }


def parse_input_dir() -> Path | None:
    hires = hires_input_dir()
    return hires.parent / image_parse.SUBFOLDER if hires is not None else None


# 解析池換圖：同一個分頁上一張還在 ComfyUI 排著或跑著的解析拿掉（網頁那邊只中止得了自己的請求）。
# 以前每一張 WD14 都照樣跑完，而且是插隊排在生圖前面。分頁編號是網頁自己給的（parse.js 的 PARSE_TAB）。
_PARSE_LOCK = threading.Lock()
_PARSE_BY_TAB: dict[str, str] = {}
_PARSE_CANCELLED: set[str] = set()


def _queue_parse(wf: dict, tab: str) -> str:
    pid = api("POST", "/prompt", {"prompt": wf, "front": True}, timeout=60)["prompt_id"]
    old = None
    if tab:
        with _PARSE_LOCK:
            old = _PARSE_BY_TAB.get(tab)
            _PARSE_BY_TAB[tab] = pid
            if old:
                _PARSE_CANCELLED.add(old)
    if old:
        comfy_drop(old)
    return pid


def _parse_done(pid: str, tab: str) -> None:
    with _PARSE_LOCK:
        _PARSE_CANCELLED.discard(pid)
        if tab and _PARSE_BY_TAB.get(tab) == pid:
            del _PARSE_BY_TAB[tab]


def _wait_parse(prompt_id: str, timeout: float = 600) -> dict:
    """解析只要幾秒：問得勤一點（wait_done 一秒問一次，等於平白多等半秒）。第一次用某個模型要下載，所以上限放寬。"""
    t0 = time.time()
    while time.time() - t0 < timeout:
        with _PARSE_LOCK:
            dropped = prompt_id in _PARSE_CANCELLED
        if dropped:
            raise image_parse.ParseError("換了一張圖，上一張不解析了", "replaced")
        hist = api("GET", f"/history/{prompt_id}", timeout=30)
        if hist and prompt_id in hist:
            return hist[prompt_id]
        time.sleep(0.25)
    raise image_parse.ParseError("解析太久沒回來（ComfyUI 可能還在下載模型，等一下再試）", "timeout")


def _prune_parse_inputs(protect: set[str]) -> None:
    if os.environ.get("NO_HIRES_PRUNE") or not comfy_is_local():
        return
    folder = parse_input_dir()
    if folder is not None and folder.is_dir():
        image_parse.prune_inputs(folder, protect=protect)


def parse_image(payload: dict) -> dict:
    """POST /api/parse：{"image": dataURL, "settings": {...}} → {"tags": [{"tag", "sure"}], ...}。"""
    clean = image_parse.clean_settings((payload or {}).get("settings"))
    if clean["model"] == pixai_tagger.MODEL_ID:
        img_bytes, _ext = image_parse.decode_image((payload or {}).get("image"))
        return pixai_tagger.parse_bytes(img_bytes, clean)
    if not tagger_models():
        # 剛裝好、還沒重開的 ComfyUI 快取裡沒有：再問一次才說沒裝。
        if not tagger_models(fresh=True):
            raise image_parse.ParseError("ComfyUI 沒有裝 WD14 Tagger：在 ComfyUI Manager 搜「WD14 Tagger」（pysssss）安裝、重開 ComfyUI（或在解析設定改選內建 PixAI Tagger v1.0）", "no_tagger")
    tab = str((payload or {}).get("tab") or "")[:64]

    def forget(pid: str) -> None:
        _parse_done(pid, tab)
        api("POST", "/history", {"delete": [pid]}, timeout=8)

    return image_parse.parse(
        payload,
        upload=lambda data, name, mime: comfy_upload_image(data, name, subfolder=image_parse.SUBFOLDER, mime=mime),
        # front：插到佇列最前面。墨池正在連抽的話，等目前這張印完就輪到解析，不必排在十幾張後面。
        queue=lambda wf: _queue_parse(wf, tab),
        wait=_wait_parse,
        forget=forget,
        prune=_prune_parse_inputs,
    )


_MODEL_CACHE = {"t": 0.0, "data": {}}


def models_from_comfy(kind: str) -> list[str]:
    table = {
        "checkpoints": ("CheckpointLoaderSimple", "ckpt_name"),
        "diffusion_models": ("UNETLoader", "unet_name"),
        "loras": ("LoraLoader", "lora_name"),
        "vae": ("VAELoader", "vae_name"),
        "upscale": ("UpscaleModelLoader", "model_name"),
        "controlnet": ("ControlNetLoader", "control_net_name"),
    }
    if kind not in table:
        return []
    now = time.time()
    hit = _MODEL_CACHE["data"].get(kind)
    if hit is not None and now - _MODEL_CACHE["t"] < 30:
        return hit
    class_type, field = table[kind]
    info = api("GET", f"/object_info/{class_type}", timeout=8)
    names = workflows.combo_list(info, class_type, field)
    if now - _MODEL_CACHE["t"] >= 30:
        _MODEL_CACHE["data"] = {}
        _MODEL_CACHE["t"] = now
    _MODEL_CACHE["data"][kind] = names
    return names


_OBJ_CACHE = {"t": 0.0, "data": {}}


def object_info_cached(class_type: str) -> dict:
    """GET /object_info/<class>。30 秒快取（跟 models_from_comfy 一樣）；連不上把失敗也記下來。"""
    now = time.time()
    if not _OBJ_CACHE["t"] or now - _OBJ_CACHE["t"] >= 30:
        _OBJ_CACHE["data"] = {}
        _OBJ_CACHE["t"] = now
    if class_type in _OBJ_CACHE["data"]:
        hit = _OBJ_CACHE["data"][class_type]
        if hit is None:
            raise OSError("object_info unavailable")
        return hit
    try:
        info = api("GET", "/object_info/" + urllib.parse.quote(class_type, safe=""), timeout=8)
    except Exception:
        _OBJ_CACHE["data"][class_type] = None
        raise
    if not isinstance(info, dict):
        info = {}
    _OBJ_CACHE["data"][class_type] = info
    return info


def menu_names(class_type: str, field: str) -> list[str]:
    """ComfyUI 某個節點的下拉清單。連不上回 []。"""
    try:
        info = object_info_cached(class_type)
    except Exception:
        return []
    return workflows.combo_list(info, class_type, field)


def ksampler_choices():
    """(sampler_name 選單, scheduler 選單)。ComfyUI 連不上回 None，呼叫端就不檢查。"""
    try:
        info = object_info_cached("KSampler")
    except Exception:
        return None
    if not info:
        return None
    return (
        workflows.combo_list(info, "KSampler", "sampler_name"),
        workflows.combo_list(info, "KSampler", "scheduler"),
    )


_LM_CKPT = {"at": 0.0, "by_file": {}, "ok": False}
_LOOPBACK = {"127.0.0.1", "localhost", "::1"}
_REACH: dict = {}


def manager_url_for(host_header: str, path: str) -> str:
    """LoRA Manager 的網址，要是「開這一頁的裝置」連得到的那個。

    ComfyUI 在本機（127.0.0.1）時，手機走 Tailscale 開網頁得用這台的位址連 ComfyUI；
    但 ComfyUI 預設只聽 127.0.0.1（沒加 --listen），那樣手機點了也打不開 —— 這時回空字串，
    畫面上的 LoRA Manager 連結就藏起來，「詳情」改開 Civitai。結果快取一分鐘。"""
    base = comfy_base().rstrip("/")
    u = urllib.parse.urlparse(base)
    host = (host_header or "").strip()
    req_host = host[1:].split("]")[0] if host.startswith("[") else host.rsplit(":", 1)[0] if host.count(":") == 1 else host
    if (u.hostname or "") not in _LOOPBACK or not req_host or req_host in _LOOPBACK:
        return base + path
    port = u.port or (443 if u.scheme == "https" else 80)
    key = (req_host, port)
    hit = _REACH.get(key)
    if not hit or time.time() - hit[1] > 60:
        try:
            socket.create_connection((req_host, port), timeout=1.5).close()
            ok = True
        except OSError:
            ok = False
        hit = _REACH[key] = (ok, time.time())
    if not hit[0]:
        return ""
    shown = f"[{req_host}]" if ":" in req_host else req_host
    return f"{u.scheme}://{shown}:{port}{path}"


def lm_checkpoints() -> dict:
    """ComfyUI 的 LoRA Manager 認得的 checkpoint：檔名 → {title, previewUrl}。一分鐘快取（生圖時也會叫到）。"""
    now = time.time()
    if now - _LM_CKPT["at"] < 60:
        return _LM_CKPT["by_file"]
    by_file = {}
    raw = lora_scan.lora_manager_list("checkpoints")
    for it in raw or []:
        fn = str(it.get("file_path") or "").replace("\\", "/").rsplit("/", 1)[-1]
        name = lora_scan.lm_preview_name(it.get("preview_url") or "") or ""
        # 影片預覽也給：底模面板跟 LoRA 面板一樣放 <video>（捲到才載、伺服器支援 Range，不會一次抓完 27MB）。
        if fn:
            by_file[fn] = {
                "path": str(it.get("file_path") or ""),
                "title": str(it.get("model_name") or Path(fn).stem),
                "previewUrl": lora_scan.lm_preview_src(it.get("preview_url") or ""),
                "preview": name,
                "base_model": str(it.get("base_model") or ""),
                "sub_type": str(it.get("sub_type") or ""),
            }
    _LM_CKPT.update(at=now, by_file=by_file, ok=raw is not None)
    return by_file


# ---------- 底模的偏好路徑（畫面上的「偏好路徑」，存在 data/settings.json 的 ckptPath） ----------
# 只看這個資料夾底下的底模（原本 checkpointPrefix＝illurtrious 想做的就是這件事）。比 config.json 優先。
_PREF_CKPT = {"key": "", "at": 0.0, "files": {}}


def ckpt_pref() -> Path | None:
    got = str(workflows.load_settings().get("ckptPath") or "").strip()
    return Path(got) if got else None


def pref_ckpt_files(pref: Path | None = None) -> dict:
    """偏好路徑底下（含子資料夾）的底模檔：檔名 → 路徑。一分鐘快取。"""
    pref = ckpt_pref() if pref is None else pref
    if pref is None:
        return {}
    key = str(pref)
    if _PREF_CKPT["key"] == key and time.time() - _PREF_CKPT["at"] < 60:
        return _PREF_CKPT["files"]
    files = {}
    try:
        for f in pref.rglob("*"):
            if f.is_file() and f.suffix.lower() in CKPT_EXTS and not f.name.startswith("."):
                files.setdefault(f.name, f)
    except OSError:
        pass
    _PREF_CKPT.update(key=key, at=time.time(), files=files)
    return files


def _local_preview(model: Path) -> str:
    for ext in CKPT_PREVIEW_EXTS:
        cand = model.with_name(model.stem + ext)
        if cand.is_file():
            return cand.name
    return ""


def checkpoints_for_ui() -> tuple[list[dict], str]:
    """Use Comfy as the model source; names and previews from ComfyUI's LoRA Manager, else the local folder."""
    local = list_ckpts()
    by_file = {it["file"]: it for it in local}
    by_name = {str(it.get("ckpt_name") or "").replace("/", "\\"): it for it in local}
    try:
        names = [str(n).replace("/", "\\") for n in models_from_comfy("checkpoints")]
    except Exception:
        names = []
    if not names:
        items = list(local)
        _attach_ckpt_base_models(items)
        _append_anima_models(items)
        _stamp_ckpt_formats(items)
        if any(str(it.get("ckpt_name") or "").lower().startswith(prompt_formats.UNET_PREFIX) for it in items):
            return items, "comfy"
        return items, "local" if items else "none"
    lm = lm_checkpoints()
    items = []
    for raw in names:
        fn = raw.split("\\")[-1]
        loc = by_name.get(raw) or by_file.get(fn) or {}
        man = lm.get(fn) or {}
        item = {
            "file": fn,
            "ckpt_name": raw,
            "title": man.get("title") or loc.get("title") or Path(fn).stem,
            "preview": loc.get("preview") or "",
            "base_model": _base_model_for_file(fn, man),
        }
        # 本機 checkpointDir 只掃一層；LoRA Manager 認得每個子資料夾。本機沒有圖才用它的。
        if not item["preview"] and man.get("previewUrl"):
            item["preview"] = man.get("preview") or "preview"
            item["previewUrl"] = man["previewUrl"]
        items.append(item)
    pref = ckpt_pref()
    if pref is not None:
        # 偏好路徑：只留那個資料夾底下的（LoRA Manager 知道每個檔在哪；沒有它就看資料夾裡的檔名）。
        local_files = pref_ckpt_files(pref)
        keep = set(local_files) | {fn for fn, man in lm.items() if lora_scan.is_under(man.get("path"), pref)}
        items = [it for it in items if it["file"] in keep]
        for it in items:
            if not it["preview"] and it["file"] in local_files:
                name = _local_preview(local_files[it["file"]])
                if name:
                    it["preview"] = name
                    it["previewUrl"] = "/api/ckpt-preview?file=" + urllib.parse.quote(name)
    _append_anima_models(items)
    _stamp_ckpt_formats(items)
    return items, "comfy"


def metadata_base_model(path) -> str:
    """模型檔旁邊 <stem>.metadata.json 的 base_model。讀不到回 ""。"""
    if not path:
        return ""
    try:
        model = Path(path)
        if not model.is_file():
            return ""
    except (TypeError, OSError):
        return ""
    meta = model.with_name(model.stem + ".metadata.json")
    try:
        md = json.loads(meta.read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeError):
        return ""
    if not isinstance(md, dict):
        return ""
    return str(md.get("base_model") or "")


def _ckpt_model_path(fn: str, man: dict | None) -> Path | None:
    """checkpoint 的實際路徑：LoRA Manager 的 file_path → 偏好路徑 → checkpointDir。"""
    raw = str((man or {}).get("path") or "").strip()
    if raw:
        try:
            p = Path(raw)
            if p.is_file():
                return p
        except OSError:
            pass
    hit = pref_ckpt_files().get(fn)
    if hit is not None:
        try:
            if Path(hit).is_file():
                return Path(hit)
        except OSError:
            pass
    if CKPT_DIR:
        cand = Path(CKPT_DIR) / fn
        try:
            if cand.is_file():
                return cand
        except OSError:
            pass
    return None


def _base_model_for_file(fn: str, man: dict | None, beside: Path | None = None) -> str:
    """LoRA Manager 的 base_model → 模型旁邊的 metadata → ""。"""
    base = str((man or {}).get("base_model") or "").strip()
    if base:
        return base
    got = metadata_base_model(beside)
    if got:
        return got
    return metadata_base_model(_ckpt_model_path(fn, man))


def _attach_ckpt_base_models(items: list[dict], lm: dict | None = None) -> None:
    if lm is None:
        lm = lm_checkpoints()
    for it in items:
        if str(it.get("ckpt_name") or "").lower().startswith(prompt_formats.UNET_PREFIX):
            continue
        fn = str(it.get("file") or "")
        it["base_model"] = _base_model_for_file(fn, (lm or {}).get(fn) or {})


def lookup_base_model(ckpt_name: str) -> str:
    """已解析的底模名 → base_model。清單裡有就用那一筆；unet: 不在清單就讀模型旁邊的 metadata。"""
    key = str(ckpt_name or "").replace("/", "\\")
    fn = key.split("\\")[-1]
    raw_unet = None
    if key.lower().startswith(prompt_formats.UNET_PREFIX):
        raw_unet = key[len(prompt_formats.UNET_PREFIX):]
        fn = raw_unet.split("\\")[-1]
    try:
        items, _src = checkpoints_for_ui()
    except Exception:
        items = []
    exact = None
    by_file = None
    for it in items:
        name = str(it.get("ckpt_name") or "").replace("/", "\\")
        file = str(it.get("file") or "")
        if name == key:
            exact = it
            break
        if file == fn and by_file is None:
            if raw_unet is None or name.lower().startswith(prompt_formats.UNET_PREFIX):
                by_file = it
    hit = exact or by_file
    if hit is not None:
        return str(hit.get("base_model") or "")
    if raw_unet is not None:
        return metadata_base_model(_diffusion_model_path(raw_unet))
    try:
        man = lm_checkpoints().get(fn) or {}
    except Exception:
        man = {}
    return _base_model_for_file(fn, man)


def _append_anima_models(items: list[dict]) -> None:
    """偏好路徑濾完 checkpoint 之後，補上 diffusion model 裡家族是 anima、krea2、zimage 的。

    base_model 優先（LoRA Manager → 旁邊的 metadata）；認不出來才看檔名。Flux Klein 之類不列。
    ckpt_name 加 unet:。預覽：LoRA Manager 的圖優先，否則模型旁邊的同名圖。
    """
    try:
        names = [str(n).replace("/", "\\") for n in models_from_comfy("diffusion_models")]
    except Exception:
        return
    seen = {str(it.get("ckpt_name") or "") for it in items}
    lm = lm_checkpoints()
    for raw in names:
        fn = raw.split("\\")[-1]
        man = lm.get(fn) or {}
        base = str(man.get("base_model") or "").strip()
        beside = None
        if not base or not man.get("previewUrl"):
            beside = _diffusion_model_path(raw)
        if not base:
            base = metadata_base_model(beside)
        if prompt_formats.listed_unet_family(raw, base) is None:
            continue
        ckpt_name = prompt_formats.UNET_PREFIX + raw
        if ckpt_name in seen:
            continue
        item = {
            "file": fn,
            "ckpt_name": ckpt_name,
            "title": Path(fn).stem,
            "preview": "",
            "base_model": base,
        }
        if man.get("previewUrl"):
            item["title"] = man.get("title") or item["title"]
            item["preview"] = man.get("preview") or "preview"
            item["previewUrl"] = man["previewUrl"]
        else:
            name = _local_preview(beside) if beside else ""
            if name:
                item["preview"] = name
                item["previewUrl"] = "/api/ckpt-preview?file=" + urllib.parse.quote(name)
        items.append(item)
        seen.add(ckpt_name)


def _diffusion_model_path(raw: str) -> Path | None:
    """ComfyUI 的 diffusion_models 資料夾裡這個模型的實際路徑（raw 可能帶子資料夾 a\\b.safetensors）。"""
    rel = Path(*str(raw).replace("\\", "/").split("/"))
    if any(part in ("", ".", "..") for part in rel.parts):
        return None
    for d in lora_scan.comfy_model_dirs("diffusion_models"):
        cand = Path(d) / rel
        if cand.is_file():
            return cand
    return None


def _stamp_ckpt_formats(items: list[dict]) -> None:
    overrides = model_format_overrides()
    for it in items:
        base = str(it.get("base_model") or "")
        it["base_model"] = base
        it["format"] = prompt_formats.format_of(it.get("ckpt_name") or it.get("file"), overrides, base)



# ---------- 偏好路徑的 API（LoRA、底模面板的「偏好路徑」） ----------
PATH_KEYS = {"lora": "loraPath", "ckpt": "ckptPath"}
_SUGGEST = {"at": 0.0, "data": {}}


def _count_models(folder: Path, kind: str, cap: int = 5000) -> int:
    exts = {".safetensors"} if kind == "lora" else CKPT_EXTS
    n = 0
    try:
        for f in folder.rglob("*"):
            if f.suffix.lower() in exts and f.is_file():
                n += 1
                if n >= cap:
                    break
    except OSError:
        pass
    return n


def path_suggestions(kind: str) -> list[dict]:
    """可以直接點的資料夾：ComfyUI 回報的模型資料夾和它們底下的第一層子資料夾，附模型數。一分鐘快取。"""
    if time.time() - _SUGGEST["at"] < 60 and kind in _SUGGEST["data"]:
        return _SUGGEST["data"][kind]
    roots = lora_scan.comfy_model_dirs("loras" if kind == "lora" else "checkpoints")
    if kind == "lora" and lora_scan.LORA_ROOT:
        roots = roots + [lora_scan.LORA_ROOT]
    if kind == "ckpt" and CKPT_DIR:
        roots = roots + [CKPT_DIR]
    out, seen = [], set()
    for root in roots:
        if not root.is_dir() or lora_scan.norm_path(root) in seen:
            continue
        seen.add(lora_scan.norm_path(root))
        n = _count_models(root, kind)
        if not n:
            continue
        out.append({"path": str(root), "count": n, "depth": 0})
        try:
            subs = sorted((d for d in root.iterdir() if d.is_dir()), key=lambda d: d.name.lower())
        except OSError:
            subs = []
        for d in subs:
            if lora_scan.norm_path(d) in seen:
                continue
            k = _count_models(d, kind)
            if k:
                seen.add(lora_scan.norm_path(d))
                out.append({"path": str(d), "count": k, "depth": 1})
    _SUGGEST["data"][kind] = out
    _SUGGEST["at"] = time.time()
    return out


def paths_status(client_ip: str) -> dict:
    """GET /api/paths：目前的偏好路徑（沒設就是 ""）、config.json 的舊設定、建議清單、能不能開資料夾視窗。"""
    import importlib.util  # noqa: PLC0415

    saved = workflows.load_settings()
    local = client_ip in ("127.0.0.1", "::1", "::ffff:127.0.0.1")
    return {
        "ok": True,
        "pick": local and importlib.util.find_spec("tkinter") is not None,
        "lora": {"path": str(saved.get("loraPath") or ""), "config": str(lora_scan.LORA_ROOT or ""), "suggestions": path_suggestions("lora")},
        "ckpt": {"path": str(saved.get("ckptPath") or ""), "config": str(CKPT_DIR or ""), "suggestions": path_suggestions("ckpt")},
    }


def set_model_path(kind: str, raw) -> dict:
    """POST /api/paths：存偏好路徑（"" ＝ 清掉，回到 ComfyUI 的全部）。資料夾不存在就不存。"""
    if kind not in PATH_KEYS:
        raise ValueError("kind 要是 lora 或 ckpt")
    text = str(raw or "").strip().strip('"').strip()
    if text:
        folder = Path(os.path.expandvars(os.path.expanduser(text)))
        if not folder.is_dir():
            raise ValueError(f"找不到這個資料夾：{text}")
        text = str(folder.resolve())
        count = _count_models(folder, kind)
    else:
        count = None
    workflows.save_settings({PATH_KEYS[kind]: text})
    lora_scan.reset_cache()
    _LM_CKPT["at"] = 0.0
    _PREF_CKPT["at"] = 0.0
    return {"ok": True, "kind": kind, "path": text, "count": count}


def pick_folder(initial: str, title: str) -> str:
    """在這台電腦上跳出資料夾視窗（tkinter，另開一個程序，視窗放最上層）。按取消回 ""。"""
    code = (
        "import sys, tkinter as tk\n"
        "from tkinter import filedialog\n"
        "r = tk.Tk(); r.withdraw(); r.attributes('-topmost', True)\n"
        "p = filedialog.askdirectory(initialdir=sys.argv[1] or None, title=sys.argv[2], parent=r, mustexist=True)\n"
        "sys.stdout.write(p or '')\n"
    )
    try:
        done = subprocess.run([sys.executable, "-c", code, initial or "", title], capture_output=True, text=True, timeout=900)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return done.stdout.strip()

class HiresError(ValueError):
    """Hires 參數不合法。SSE 走 error 事件；沒有 SSE 的 POST 回 400。"""


# 放大倍率夾在這段。超過輸出上限就整次拒絕，不悄悄縮小。
HIRES_SCALE_MIN = 1.25
HIRES_SCALE_MAX = 3.0
HIRES_SIDE_MAX = 4096
HIRES_PIXEL_MAX = 4096 * 4096 // 2
HIRES_UPSCALE_NAME = "RealESRGAN_x4plus_anime_6B.pth"


def png_size(raw: bytes) -> tuple[int, int]:
    """PNG IHDR 的寬高。不靠 PIL。不是 PNG 或讀不到就講清楚。"""
    blob = bytes(raw or b"")
    if len(blob) < 24 or blob[:8] != b"\x89PNG\r\n\x1a\n" or blob[12:16] != b"IHDR":
        raise HiresError("讀不到原圖尺寸（要 PNG，而且檔頭要有 IHDR）")
    width, height = struct.unpack(">II", blob[16:24])
    if width <= 0 or height <= 0:
        raise HiresError("讀不到原圖尺寸（IHDR 的寬高是 0）")
    return int(width), int(height)


def hires_json_float(value: float) -> float:
    """工作流要先變成 JSON 才送進 Comfy，倍率用送出去的那個數，避免二進位小數對不上。"""
    return float(json.loads(json.dumps(float(value))))


def hires_deep_scale_by(scale: float, factor: int) -> float:
    """深度：模型先放大 factor 倍，ImageScaleBy 再乘 scale/factor，回到使用者要的倍率。"""
    factor = max(1, int(factor))
    return hires_json_float(float(scale) / float(factor))


def hires_output_size(width: int, height: int, scale: float, mode: str, factor: int = 4) -> tuple[int, int]:
    """放大後、存檔前的像素。兩種圖進 VAE 的方式不同，所以取 8 的倍數的方式也不同。

    quick：VAE 編碼後 latent 是寬高各 //8，LatentUpscaleBy 再 round(latent * scale)，解碼乘回 8。
    deep：模型放大 factor 倍，lanczos 乘 scale/factor，VAE 再把像素裁成 8 的倍數（居中裁，輸出是 //8*8）。
    """
    width, height = int(width), int(height)
    scale = float(scale)
    if mode == "quick":
        return (
            max(8, round((width // 8) * scale) * 8),
            max(8, round((height // 8) * scale) * 8),
        )
    by = hires_deep_scale_by(scale, factor)
    factor = max(1, int(factor))

    def side(n: int) -> int:
        scaled = round((n * factor) * by)
        return max(8, (scaled // 8) * 8)

    return side(width), side(height)


def hires_fits(width: int, height: int) -> bool:
    return (
        0 < width <= HIRES_SIDE_MAX
        and 0 < height <= HIRES_SIDE_MAX
        and width * height <= HIRES_PIXEL_MAX
    )


def format_scale(scale: float) -> str:
    return f"{float(scale):.2f}".rstrip("0").rstrip(".")


def max_hires_scale(width: int, height: int, mode: str, factor: int = 4) -> float | None:
    """1.25–3.0 裡、輸出還放得下的最大倍率（0.01 一格）。放不下就 None。"""
    best = None
    step = 125
    while step <= 300:
        scale = step / 100
        ow, oh = hires_output_size(width, height, scale, mode, factor)
        if hires_fits(ow, oh):
            best = scale
        step += 1
    return best


def parse_hires(raw) -> dict:
    """只檢查 payload。不連 Comfy、不讀圖。"""
    if not isinstance(raw, dict):
        raise HiresError("hires 要是物件")
    mode = str(raw.get("mode") or "")
    if mode not in ("quick", "deep", "face"):
        raise HiresError("hires.mode 只收 quick、deep 或 face")
    if mode == "face":
        # 修臉不放大：原尺寸進、原尺寸出。
        scale = 1.0
    else:
        try:
            scale = float(raw.get("scale"))
        except (TypeError, ValueError):
            raise HiresError("hires.scale 不是數字")
        if scale != scale:  # NaN
            raise HiresError("hires.scale 不是數字")
        scale = hires_json_float(min(HIRES_SCALE_MAX, max(HIRES_SCALE_MIN, scale)))
    image = str(raw.get("image") or "")
    if not image.startswith("/api/image?"):
        raise HiresError("hires.image 只收 /api/image? 開頭")
    query = urllib.parse.parse_qs(image.split("?", 1)[1], keep_blank_values=True)
    filename = (query.get("filename") or [""])[0]
    subfolder = (query.get("subfolder") or [""])[0]
    type_ = (query.get("type") or ["output"])[0]
    view = comfy_view_query(filename, subfolder, type_)
    if not view:
        raise HiresError("hires.image 路徑不合法")
    want = (query.get("h") or [""])[0].lower()
    if want and not valid_image_hash(want):
        raise HiresError("hires.image 的內容指紋不合法")
    keys = ("steps", "cfg", "denoise") + (tuple(FACE_DETAIL) if mode == "face" else ())
    sampling = {k: raw.get(k) for k in keys if raw.get(k) not in (None, "")}
    return {"mode": mode, "scale": scale, "view": view, "h": want, "sampling": sampling}


def upscale_factor(name: str) -> int:
    low = str(name or "").lower().replace("\\", "/")
    for n in (8, 6, 4, 3, 2):
        if f"{n}x" in low or f"x{n}" in low:
            return n
    return 4


def pick_upscale_model(names: list[str], configured: str = "") -> str:
    """設定檔 → 指定的 6B → 檔名含 anime 的 4x → 任何 4x。都沒有就報深度做不了。"""
    pool = [str(n) for n in names if str(n).strip()]
    want = str(configured or "").strip().replace("\\", "/")
    if want:
        want_base = want.split("/")[-1]
        for name in pool:
            norm = name.replace("\\", "/")
            base = norm.split("/")[-1]
            if norm == want or base == want_base or norm.endswith("/" + want):
                return name
    for name in pool:
        if name.replace("\\", "/").endswith(HIRES_UPSCALE_NAME):
            return name
    for name in pool:
        low = name.lower()
        if "anime" in low and "4x" in low:
            return name
    for name in pool:
        if "4x" in name.lower():
            return name
    raise HiresError("Comfy 沒有放大模型，深度 Hires 做不了；快速 Hires 不需要")


def hires_defaults(mode: str) -> dict:
    """兩種 Hires 和修臉各自的預設（參考工作流）。設定檔 hires.<mode>.* 優先，其次 hires.*（共用）。
    修臉的重繪強度比 Hires 低一點：只重畫臉，太高會換成另一張臉。"""
    base = {"steps": 20, "cfg": 5.0, "denoise": {"quick": 0.5, "deep": 0.4, "face": 0.35}.get(mode, 0.4)}
    out = {}
    for k, d in base.items():
        raw = cfg(f"hires.{mode}.{k}", "", None)
        if raw is None or raw == "":
            raw = cfg(f"hires.{k}", "", None)
        out[k] = sampling_value(raw, k, d)
    return out


def hires_sampler(mode: str, overrides: dict | None = None) -> tuple[int, float, float]:
    """steps / cfg / denoise：網頁這次指定的 → 設定檔 → 預設。"""
    d = hires_defaults(mode)
    o = overrides or {}
    steps = sampling_value(o.get("steps"), "steps", d["steps"])
    cfg_v = sampling_value(o.get("cfg"), "cfg", d["cfg"])
    denoise = sampling_value(o.get("denoise"), "denoise", d["denoise"])
    return max(1, int(steps)), float(cfg_v), float(denoise)


def sampling_defaults() -> dict:
    """給工作流面板：目前這台的預設值和可調範圍（顯示用，沒改的就送空值、伺服器用這些）。"""
    return {
        "ok": True,
        "base": {"steps": STEPS, "cfg": CFG},
        "hires": {"quick": hires_defaults("quick"), "deep": hires_defaults("deep"), "face": hires_defaults("face")},
        "limits": {k: list(v) for k, v in SAMPLING_LIMITS.items()},
        # 修臉細節（工作流面板）：預設和可調範圍。
        "faceDetail": {k: r["default"] for k, r in FACE_DETAIL.items()},
        "faceDetailLimits": {k: list(r["range"]) for k, r in FACE_DETAIL.items()},
        # 每家的取樣預設（套過 config）。samplers／schedulers 是 ComfyUI 的 KSampler 選單，連不上是 []。
        "families": {fmt: family_sampling_defaults(fmt) for fmt in prompt_formats.FORMATS},
        "samplers": menu_names("KSampler", "sampler_name"),
        "schedulers": menu_names("KSampler", "scheduler"),
    }


def _unet_family_label(name: str) -> str:
    fmt = prompt_formats.format_of(name, model_format_overrides(), lookup_base_model(name))
    return prompt_formats.LABELS.get(fmt, fmt)


def _edit_negative(ckpt_name: str, rating, sfw: bool) -> str:
    """放大、修臉的負面詞：跟以前一樣是 Illustrious 那一串，再套上這顆底模（或它那一家）的自訂。"""
    arg = rating if rating is not None else sfw
    fmt = prompt_formats.format_of(ckpt_name, model_format_overrides(), lookup_base_model(ckpt_name))
    return custom_negative(negative_for(arg), NEGATIVE, fmt, ckpt_name)


def refuse_anima_edit(ckpt) -> str:
    """Hires／修臉還是 CheckpointLoaderSimple。unet: 家族（Anima、Krea 2、Z-Image）就講清楚，不組圖。"""
    raw = str(ckpt or "").replace("/", "\\").strip()
    if raw.lower().startswith(prompt_formats.UNET_PREFIX):
        label = _unet_family_label(explicit_unet(raw) or raw)
        raise HiresError(f"{label} 的圖還不能 Hires／修臉")
    name = resolve_ckpt(ckpt)
    if str(name).lower().startswith(prompt_formats.UNET_PREFIX):
        raise HiresError(f"{_unet_family_label(name)} 的圖還不能 Hires／修臉")
    # 問不到底模清單（ComfyUI 剛好沒回、清單是空的）不等於那顆不在：照原本那顆送，真的沒有 ComfyUI 會說。
    if raw and raw != name and all(p.strip() and p not in (".", "..") for p in raw.split("\\")) and not _ckpt_list_known():
        return raw
    return name


def build_hires_workflow(
    positive: str,
    seed: int,
    mode: str,
    scale: float,
    image_name: str,
    loras=None,
    ckpt=None,
    rating=None,
    sfw: bool = False,
    upscale_model: str = "",
    sampling: dict | None = None,
) -> dict:
    """內建 Hires 圖。不管原來是不是 profile 工作流，放大一律走這張。"""
    ckpt_name = refuse_anima_edit(ckpt)
    steps, cfg_v, denoise = hires_sampler(mode, sampling)
    negative = _edit_negative(ckpt_name, rating, sfw)
    wf = {
        "13": {
            "class_type": "CheckpointLoaderSimple",
            "inputs": {"ckpt_name": ckpt_name},
        },
        "36": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": positive, "clip": ["13", 1]},
        },
        "37": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": negative, "clip": ["13", 1]},
        },
        "50": {
            "class_type": "LoadImage",
            "inputs": {"image": image_name},
        },
    }
    if mode == "quick":
        wf["51"] = {
            "class_type": "VAEEncode",
            "inputs": {"pixels": ["50", 0], "vae": ["13", 2]},
        }
        wf["52"] = {
            "class_type": "LatentUpscaleBy",
            "inputs": {
                "upscale_method": "nearest-exact",
                "scale_by": hires_json_float(scale),
                "samples": ["51", 0],
            },
        }
        latent = "52"
    else:
        factor = upscale_factor(upscale_model)
        wf["51"] = {
            "class_type": "UpscaleModelLoader",
            "inputs": {"model_name": upscale_model},
        }
        wf["52"] = {
            "class_type": "ImageUpscaleWithModel",
            "inputs": {"upscale_model": ["51", 0], "image": ["50", 0]},
        }
        wf["53"] = {
            "class_type": "ImageScaleBy",
            "inputs": {
                "upscale_method": "lanczos",
                "scale_by": hires_deep_scale_by(scale, factor),
                "image": ["52", 0],
            },
        }
        wf["54"] = {
            "class_type": "VAEEncode",
            "inputs": {"pixels": ["53", 0], "vae": ["13", 2]},
        }
        latent = "54"
    sampler = "60"
    decode = "61"
    wf[sampler] = {
        "class_type": "KSampler",
        "inputs": {
            "seed": int(seed),
            "steps": steps,
            "cfg": cfg_v,
            "sampler_name": "euler_ancestral",
            "scheduler": "normal",
            "denoise": denoise,
            "model": ["13", 0],
            "positive": ["36", 0],
            "negative": ["37", 0],
            "latent_image": [latent, 0],
        },
    }
    wf[decode] = {
        "class_type": "VAEDecode",
        "inputs": {"samples": [sampler, 0], "vae": ["13", 2]},
    }
    wf["62"] = {
        "class_type": "SaveImage",
        "inputs": {
            "filename_prefix": "danbooru_case/hires",
            "images": [decode, 0],
        },
    }
    for lora_name, strength in convert_loras(loras):
        inject_lora(wf, lora_name, strength)
    return wf


# ---------- 修臉（Impact Pack 的 FaceDetailer）----------
# 找到臉、把那一塊放大重畫、貼回去；其他地方不動。節點來自 ComfyUI-Impact-Pack，
# 偵測器（UltralyticsDetectorProvider）來自 ComfyUI-Impact-Subpack，模型在 models/ultralytics/bbox。
FACE_NODE = "FaceDetailer"
FACE_DETECTOR_NODE = "UltralyticsDetectorProvider"
FACE_DETECTOR_PREF = ("face_yolov8m", "face_yolov8s", "face_yolov8n_v2", "face_yolov8n", "face")
# FaceDetailer 的必填欄位各版不一樣（新版多了 tiled_encode 之類）：照 ComfyUI 這台說的必填欄位填，
# 這裡有的就用這裡的值，沒列的用它自己的預設。SDXL 的臉放大到 768 重畫，比預設的 512 細。
FACE_WIDGETS = {
    "guide_size": 768,
    "guide_size_for": True,
    "max_size": 1024,
    # 跟生圖同一個取樣器（config.json 的 comfy.sampler／comfy.scheduler）：改了生圖的，修臉跟著。
    "sampler_name": SAMPLER,
    "scheduler": SCHEDULER,
    "feather": 5,
    "noise_mask": True,
    "force_inpaint": True,
    "wildcard": "",
    "cycle": 1,
}

# 偵測框、SAM 遮罩這幾個：工作流面板的「修臉細節」可以每次指定（夾在範圍裡），沒給用這裡的預設。
# 2026-10-14 跟 Grok 給 WAI 的建議對過：
#   bbox_threshold 0.5 → 0.45：動漫的小臉、側臉、半遮的臉，信心分數常在 0.45～0.5 之間，漏修比誤修常見。
#   bbox_crop_factor 3.0 → 1.6：guide_size 是對臉（guide_size_for=bbox）放到 768，但整塊裁切不能超過
#     max_size 1024 —— 裁切 3 倍時臉其實只放到 1024/3≈341 px，細節不夠；1.6 倍時臉放到約 640 px。
#     周圍少看一點沒關係：只重畫 SAM 切出的臉（noise_mask），邊緣還有 feather。
#   drop_size 10 → 12：更小的「臉」多半是背景人物或圖案，修了也看不出來。
#   sam_dilation 留 16（Grok 建議 8）：SAM 切動漫臉偏保守，實測不擴的話小臉眼睛周圍會漏修；8 在全身圖的
#     小臉上還是會漏，多重畫一點點臉的邊緣比漏掉眼角好。
#   sam_threshold 0.93：FaceDetailer 的預設，明寫出來讓面板看得到。
FACE_DETAIL = {
    "bbox_threshold": {"default": 0.45, "range": (0.05, 0.95), "int": False},
    "bbox_dilation": {"default": 10, "range": (0, 64), "int": True},
    "bbox_crop_factor": {"default": 1.6, "range": (1.0, 5.0), "int": False},
    "drop_size": {"default": 12, "range": (1, 128), "int": True},
    "sam_dilation": {"default": 16, "range": (0, 64), "int": True},
    "sam_threshold": {"default": 0.93, "range": (0.5, 0.99), "int": False},
}
FACE_SAM_KEYS = ("sam_dilation", "sam_threshold")


def face_detail_values(overrides: dict | None = None, sam: bool = False) -> dict:
    """修臉偵測的細節：網頁這次指定的（夾在範圍裡）→ 預設。沒有 SAM 時不給 sam_* 兩個（照節點預設）。"""
    o = overrides or {}
    out = {}
    for key, rule in FACE_DETAIL.items():
        if key in FACE_SAM_KEYS and not sam:
            continue
        v = rule["default"]
        raw = o.get(key)
        if raw not in (None, "") and not isinstance(raw, bool):
            try:
                f = float(raw)
                if f == f:
                    lo, hi = rule["range"]
                    v = min(hi, max(lo, f))
            except (TypeError, ValueError):
                pass
        out[key] = int(round(v)) if rule["int"] else round(float(v), 2)
    return out


def _base_name(name: str) -> str:
    return str(name).replace(chr(92), "/").split("/")[-1].lower()


def pick_face_detector(names: list[str]) -> str:
    """偵測模型：臉的 bbox 模型，大的優先（m > s > n）。分割（segm）模型不用。"""
    pool = [str(n) for n in names if str(n).strip()]
    bbox = [n for n in pool if str(n).replace(chr(92), "/").lower().startswith("bbox/")] or pool
    for want in FACE_DETECTOR_PREF:
        for name in bbox:
            if want in _base_name(name):
                return name
    raise HiresError("ComfyUI 沒有臉部偵測模型（models/ultralytics/bbox 底下的 face_yolov8*.pt）")


# SAM：在偵測框裡再切出「臉的形狀」，只重畫臉。沒有它重畫的是整個框（往外擴 10 px），框裡的瀏海、髮飾、
# 耳環也被輕輕重畫一遍、形狀會跑（2026-10-14 實測：瀏海＋髮飾的圖，改到的像素少了三分之二）。
# 遮罩外擴 16 px：SAM 切動漫臉偏保守，不擴的話小臉的眼睛周圍會漏修。ComfyUI 有 SAM 模型才用，沒有照舊。
SAM_PREF = ("sam_vit_b", "sam_vit_l", "sam_vit_h")  # b 最小最快，l／h 對動漫臉沒明顯更好
SAM_DILATION = FACE_DETAIL["sam_dilation"]["default"]


def pick_sam(names) -> str:
    pool = [str(n) for n in names or [] if str(n).strip()]
    for want in SAM_PREF:
        for name in pool:
            if want in name.lower():
                return name
    return ""


def face_status(fetch=None) -> dict:
    """修臉做不做得了：兩個節點都載入了、而且有臉部偵測模型。回 {ready, missing, detector, sam, why}。
    sam 是要用的 SAM 模型（沒有就空字串：修臉照做，只是重畫整個偵測框）。"""
    if fetch is None and engine_enabled() and engine_active():
        return {"ready": False, "missing": [], "detector": "", "sam": "", "why": ENGINE_NO_FACE}
    fetch = fetch or (lambda path: api("GET", path, timeout=8))
    try:
        fd = fetch(f"/object_info/{FACE_NODE}")
        det = fetch(f"/object_info/{FACE_DETECTOR_NODE}")
    except Exception:
        return {"ready": False, "missing": [], "detector": "", "why": "連不到 ComfyUI"}
    missing = []
    if not (isinstance(fd, dict) and FACE_NODE in fd):
        missing.append("Impact Pack 的 FaceDetailer 節點")
    detector = ""
    if isinstance(det, dict) and FACE_DETECTOR_NODE in det:
        try:
            detector = pick_face_detector(workflows.combo_list(det, FACE_DETECTOR_NODE, "model_name"))
        except HiresError:
            missing.append("臉部偵測模型 face_yolov8m.pt")
    else:
        missing.append("Impact Subpack 的臉部偵測節點")
    why = "" if not missing else "缺 " + "、".join(missing) + "：" + face_fix_hint()
    sam = ""
    if not missing:
        try:
            sam = pick_sam(workflows.combo_list(fetch("/object_info/SAMLoader"), "SAMLoader", "model_name"))
        except Exception:
            sam = ""
    return {"ready": not missing, "missing": missing, "detector": detector, "sam": sam, "why": why}


def face_fix_hint() -> str:
    """缺修臉的東西時，下一步怎麼做（setup_tasks 的「修臉」那一步只動這台電腦上的 ComfyUI）。"""
    host = (urllib.parse.urlparse(comfy_base()).hostname or "").strip("[]").lower()
    if host not in {"127.0.0.1", "localhost", "::1"}:
        return "ComfyUI 在別台電腦，請在那台裝 Impact Pack、Impact Subpack 和 face_yolov8m.pt"
    if os.environ.get("NO_FACE_FETCH") or (ROOT / ".no-face-fetch").exists():
        return "之前選了不要再問：刪掉 .no-face-fetch 再重開墨池，第一次準備就會問要不要裝"
    return "重開墨池，第一次準備會問要不要裝；裝過了就重開 ComfyUI"


def face_inputs(spec: dict, links: dict, values: dict) -> dict:
    """照 /object_info/FaceDetailer 的必填欄位組 inputs。spec 是 input.required。
    連線（links）照名字接；數值先用 values，選項不在清單裡就用預設或清單第一個，其餘用它的預設。"""
    out = {}
    for name, rule in (spec or {}).items():
        if name in links:
            out[name] = links[name]
            continue
        kind = rule[0] if isinstance(rule, (list, tuple)) and rule else None
        opts = rule[1] if isinstance(rule, (list, tuple)) and len(rule) > 1 and isinstance(rule[1], dict) else {}
        # 下拉選單：舊版第一格就是清單，新版是 ["COMBO", {"options": [...]}]（跟 workflows.combo_list 一樣）。
        if isinstance(kind, (list, tuple)) or kind == "COMBO":
            choices = list(kind) if isinstance(kind, (list, tuple)) else list(opts.get("options") or [])
            want = values.get(name, opts.get("default"))
            if want in choices:
                out[name] = want
            elif opts.get("default") in choices:
                out[name] = opts.get("default")
            else:
                out[name] = choices[0] if choices else ""
            continue
        if name in values:
            out[name] = values[name]
        elif "default" in opts:
            out[name] = opts["default"]
        elif kind == "BOOLEAN":
            out[name] = False
        elif kind in ("INT", "FLOAT"):
            out[name] = 0
        else:
            out[name] = ""
    return out


FACE_CROPS_NODE = "63"
NO_FACE_TEXT = "沒找到臉（背對鏡頭、側臉太偏或臉太小）：這張沒有修"


def face_missed(entry: dict, fetch=None) -> bool:
    """修臉做完了，但一張臉都沒找到？看 FACE_CROPS_NODE 的預覽：只有一張、而且是 64×64 的空圖。"""
    fetch = fetch or (lambda q: api("GET", "/view?" + q, timeout=20))
    images = (((entry or {}).get("outputs") or {}).get(FACE_CROPS_NODE) or {}).get("images") or []
    if len(images) != 1:
        return False
    img = images[0]
    q = comfy_view_query(img.get("filename"), img.get("subfolder"), img.get("type") or "temp")
    if not q:
        return False
    try:
        raw = fetch(q)
        return isinstance(raw, (bytes, bytearray)) and png_size(bytes(raw)) == (64, 64)
    except Exception:
        return False


def finished_image(entry: dict, save_ids, hires: dict | None) -> str | None:
    """history 的一筆 → 成品網址；修臉沒找到臉的丟 RuntimeError（網頁那邊顯示「沒找到臉」）。"""
    image = first_image_src(entry, save_ids)
    if image and isinstance(hires, dict) and hires.get("mode") == "face" and face_missed(entry):
        raise RuntimeError(NO_FACE_TEXT)
    return image


def build_face_workflow(
    positive: str,
    seed: int,
    image_name: str,
    face_spec: dict,
    detector: str,
    loras=None,
    ckpt=None,
    rating=None,
    sfw: bool = False,
    sampling: dict | None = None,
    sam: str = "",
) -> dict:
    """內建修臉圖：原圖 → FaceDetailer（同一個底模、提示詞、LoRA）→ 存檔。sam 給了就只重畫臉的形狀。"""
    ckpt_name = refuse_anima_edit(ckpt)
    steps, cfg_v, denoise = hires_sampler("face", sampling)
    negative = _edit_negative(ckpt_name, rating, sfw)
    wf = {
        "13": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": ckpt_name}},
        "36": {"class_type": "CLIPTextEncode", "inputs": {"text": positive, "clip": ["13", 1]}},
        "37": {"class_type": "CLIPTextEncode", "inputs": {"text": negative, "clip": ["13", 1]}},
        "50": {"class_type": "LoadImage", "inputs": {"image": image_name}},
        "55": {"class_type": FACE_DETECTOR_NODE, "inputs": {"model_name": detector}},
    }
    links = {
        "image": ["50", 0],
        "model": ["13", 0],
        "clip": ["13", 1],
        "vae": ["13", 2],
        "positive": ["36", 0],
        "negative": ["37", 0],
        "bbox_detector": ["55", 0],
    }
    values = {
        **FACE_WIDGETS,
        **face_detail_values(sampling, sam=bool(sam)),
        "seed": int(seed),
        "steps": steps,
        "cfg": cfg_v,
        "denoise": denoise,
    }
    wf["60"] = {"class_type": FACE_NODE, "inputs": face_inputs(face_spec, links, values)}
    if sam:
        wf["56"] = {"class_type": "SAMLoader", "inputs": {"model_name": sam, "device_mode": "AUTO"}}
        wf["60"]["inputs"]["sam_model_opt"] = ["56", 0]
    wf["62"] = {
        "class_type": "SaveImage",
        "inputs": {"filename_prefix": "danbooru_case/face", "images": ["60", 0]},
    }
    # 修到的每張臉（cropped_refined）。一張臉都沒找到時 FaceDetailer 原圖照回、這裡是一張 64×64 的空圖：
    # 完成時看它（face_missed），不能把沒動過的圖當成「修好臉了」。
    wf[FACE_CROPS_NODE] = {"class_type": "PreviewImage", "inputs": {"images": ["60", 1]}}
    for lora_name, strength in convert_loras(loras):
        inject_lora(wf, lora_name, strength)
    return wf


def comfy_upload_image(raw: bytes, filename: str, subfolder: str = "danbooru_hires", mime: str = "image/png") -> str:
    """把原圖 POST 到 Comfy /upload/image，回 LoadImage 用的名字（含子資料夾）。"""
    boundary = "----danbooruHires" + uuid.uuid4().hex
    chunks = []

    def add_field(name: str, value: str) -> None:
        chunks.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n".encode("utf-8")
        )

    add_field("subfolder", subfolder)
    add_field("overwrite", "true")
    chunks.append(
        (
            f"--{boundary}\r\n"
            f"Content-Disposition: form-data; name=\"image\"; filename=\"{filename}\"\r\n"
            f"Content-Type: {mime}\r\n\r\n"
        ).encode("utf-8")
        + bytes(raw)
        + b"\r\n"
    )
    chunks.append(f"--{boundary}--\r\n".encode("ascii"))
    body = b"".join(chunks)
    req = urllib.request.Request(
        comfy_base() + "/upload/image",
        data=body,
        method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        payload = json.loads(resp.read().decode("utf-8") or "{}")
    name = str((payload or {}).get("name") or "")
    sub = str((payload or {}).get("subfolder") or "").replace("\\", "/").strip("/")
    if not name:
        raise HiresError("Comfy 沒有收下要放大的圖")
    return f"{sub}/{name}" if sub else name


# 同一張原圖再放大不會重複上傳（檔名是內容雜湊）。不同的原圖會各留一份，
# input/danbooru_hires 會一直長大。只留最近這幾張；佇列裡還指著的那張不刪。
HIRES_INPUT_KEEP = 24


def comfy_is_local(base: str | None = None) -> bool:
    """只在 Comfy 跑在這台機器上時才去清它的 input 目錄。"""
    raw = comfy_base() if base is None else str(base)
    host = (urllib.parse.urlparse(raw).hostname or "").strip().lower()
    if host.startswith("[") and host.endswith("]"):
        host = host[1:-1]
    return host in {"127.0.0.1", "localhost", "::1"}


def hires_input_dir(checkpoint_dir: str | Path | None = None) -> Path | None:
    """checkpointDir 往上找到 models，旁邊就是 Comfy 根目錄的 input/danbooru_hires。
    沒設 checkpointDir（第一次 clone 的人都沒設）：問開著的本機 ComfyUI 它裝在哪。"""
    text = str(_ckpt_dir if checkpoint_dir is None else checkpoint_dir).strip()
    if text:
        current = Path(text)
        for parent in [current, *current.parents]:
            if parent.name.lower() == "models":
                return parent.parent / "input" / "danbooru_hires"
        return None
    if checkpoint_dir is not None:
        return None
    root = comfy_root_dir()
    return root / "input" / "danbooru_hires" if root else None


def comfy_root_dir() -> Path | None:
    """本機 ComfyUI 的根目錄：開著的 ComfyUI 回報的 custom_nodes 資料夾的上一層。遠端、沒開都回 None。"""
    if not comfy_is_local():
        return None
    try:
        paths = api("GET", "/internal/folder_paths", timeout=5)
    except Exception:
        return None
    for p in (paths or {}).get("custom_nodes") or [] if isinstance(paths, dict) else []:
        if isinstance(p, str) and Path(p).is_dir():
            return Path(p).parent
    return None


# ---------- ComfyUI output 只留最近幾張 ----------
# 印出來的圖（case_／hires_／face_）都在 ComfyUI 的 output/danbooru_case，以前從來不清，一千張約 1.2 GB。
# 專案主 2026-10-14：留最近 200 張，舊的移到資源回收筒（刪錯拿得回來；回收筒滿了 Windows 自己丟最舊的）。
# 收進作品冊的另外複製了一份在 data/recipes，不受影響；成品牆上被清掉的那張顯示「原檔不在了」，可以照原樣再印。
# config.json 的 output.keep 改張數，0 就不清。只清 danbooru_case 裡自己的那三種檔名，別的工作流的圖不碰。
OUTPUT_KEEP = int(cfg("output.keep", "OUTPUT_KEEP", 200))
GONE_SOURCE_TEXT = "這張的原圖已經不在 ComfyUI 的 output 了（只留最近的圖）：沒辦法從它做 Hires、修臉"
OUTPUT_PREFIXES = ("case_", "hires_", "face_")
_OUTPUT_PRUNE = {"enabled": False, "timer": None}


def comfy_output_dir() -> Path | None:
    """本機 ComfyUI 的 output：啟動參數有 --output-directory 就用它，不然是根目錄的 output。"""
    if not comfy_is_local():
        return None
    try:
        argv = (api("GET", "/system_stats", timeout=5) or {}).get("system", {}).get("argv") or []
    except Exception:
        return None
    if "--output-directory" in argv:
        i = argv.index("--output-directory")
        if i + 1 < len(argv):
            out = Path(argv[i + 1])
            if out.is_absolute():
                return out
            # 相對路徑是對 ComfyUI 自己的工作目錄說的，不是這個伺服器的：照 ComfyUI 根目錄解，解不出來就不清。
            root = comfy_root_dir()
            return (root / out) if root else None
    if _ckpt_dir:
        for parent in [Path(_ckpt_dir), *Path(_ckpt_dir).parents]:
            if parent.name.lower() == "models":
                return parent.parent / "output"
    root = comfy_root_dir()
    return root / "output" if root else None


_OUTPUT_DIR_CACHE: dict = {"at": 0.0, "dir": None}


def output_alive():
    """卡冊「用它做過的圖」用：/api/image 那張原圖還在不在 ComfyUI 的 output（被清掉的就不列）。
    查不到 output 在哪（Comfy 在別台、沒開）回 None：不過濾，交給網頁讀圖時自己判斷。
    output 在哪問一次記一分鐘（要問 ComfyUI，卡冊每打開一張牌都會來）。"""
    now = time.monotonic()
    if now - _OUTPUT_DIR_CACHE["at"] > 60:
        _OUTPUT_DIR_CACHE["dir"] = comfy_output_dir()
        _OUTPUT_DIR_CACHE["at"] = now
    out = _OUTPUT_DIR_CACHE["dir"]
    if not out or not Path(out).is_dir():
        return None

    def alive(src) -> bool:
        q = urllib.parse.parse_qs(str(src or "").split("?", 1)[-1])
        name = (q.get("filename") or [""])[0]
        if not str(src or "").startswith("/api/image") or (q.get("type") or ["output"])[0] != "output" or not name:
            return True
        sub = (q.get("subfolder") or [""])[0].replace("\\", "/").strip("/")
        if ".." in Path(sub).parts or ".." in Path(name).parts or Path(name).name != name:
            return True
        return (Path(out) / sub / name).is_file()

    return alive


def _output_name(src) -> str:
    """/api/image?filename=…&subfolder=danbooru_case 的檔名（別的資料夾的不算）。"""
    q = urllib.parse.parse_qs(str(src or "").split("?", 1)[-1])
    if (q.get("subfolder") or [""])[0].replace("\\", "/").strip("/") != "danbooru_case":
        return ""
    return (q.get("filename") or [""])[0]


def output_sources() -> dict:
    """日誌裡每一張 Hires、修臉是從哪一張做的：{成品檔名: 原圖檔名}。"""
    out = {}
    for e in gen_log.all_items():
        if e.get("kind") != "hires" or not e.get("ok"):
            continue
        made, src = _output_name(e.get("image")), _output_name((e.get("hires") or {}).get("from"))
        if made and src:
            out[made] = src
    return out


def old_outputs(folder: Path, keep: int, sources: dict | None = None) -> list[Path]:
    """danbooru_case 裡自己的圖，照修改時間新到舊，第 keep 張以後的。

    留下來的那幾張如果是 Hires、修臉做出來的，它們的原圖（一路往回追：修臉疊修臉、Hires 再修臉）也留著：
    不然「還原原圖」「從原圖重修」「拿掉修臉」「再 Hires」都會找不到圖。"""
    if keep <= 0 or not folder.is_dir():
        return []
    files = [p for p in folder.iterdir() if p.is_file() and p.suffix.lower() == ".png" and p.name.startswith(OUTPUT_PREFIXES)]
    files.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    protect = {p.name for p in files[:keep]}
    stack = list(protect)
    while stack:
        src = (sources or {}).get(stack.pop())
        if src and src not in protect:
            protect.add(src)
            stack.append(src)
    return [p for p in files[keep:] if p.name not in protect]


def move_to_trash(paths: list[Path]) -> int:
    """Windows 移到資源回收筒（SHFileOperationW + FOF_ALLOWUNDO）；其他系統直接刪。回傳處理了幾個。"""
    if not paths:
        return 0
    if os.name != "nt":
        n = 0
        for p in paths:
            try:
                p.unlink()
                n += 1
            except OSError:
                pass
        return n
    import ctypes
    from ctypes import wintypes

    class SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [("hwnd", wintypes.HWND), ("wFunc", wintypes.UINT), ("pFrom", wintypes.LPCWSTR), ("pTo", wintypes.LPCWSTR),
                    ("fFlags", ctypes.c_uint16), ("fAnyOperationsAborted", wintypes.BOOL), ("hNameMappings", ctypes.c_void_p),
                    ("lpszProgressTitle", wintypes.LPCWSTR)]

    FO_DELETE, FOF_SILENT, FOF_NOCONFIRMATION, FOF_ALLOWUNDO, FOF_NOERRORUI = 3, 0x4, 0x10, 0x40, 0x400
    done = 0
    for i in range(0, len(paths), 200):
        chunk = paths[i:i + 200]
        op = SHFILEOPSTRUCTW(None, FO_DELETE, "\0".join(str(p) for p in chunk) + "\0\0", None,
                             FOF_SILENT | FOF_NOCONFIRMATION | FOF_ALLOWUNDO | FOF_NOERRORUI, False, None, None)
        if ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op)) == 0:
            done += sum(1 for p in chunk if not p.exists())
    return done


def prune_outputs() -> int:
    """output/danbooru_case 只留最近 OUTPUT_KEEP 張，舊的移到資源回收筒。遠端 ComfyUI、找不到資料夾都不動。"""
    if os.environ.get("NO_OUTPUT_PRUNE") or OUTPUT_KEEP <= 0:
        return 0
    out = comfy_output_dir()
    if out is None:
        return 0
    try:
        old = old_outputs(out / "danbooru_case", OUTPUT_KEEP, output_sources())
        return move_to_trash(old)
    except OSError:
        return 0


def schedule_output_prune(delay: float = 20.0) -> None:
    """印好一張就排一次清理（20 秒內再印的併成一次）。只有 main() 開起來的伺服器才清：測試、其他程式 import 這支都不會動到 output。"""
    if not _OUTPUT_PRUNE["enabled"] or _OUTPUT_PRUNE["timer"] is not None:
        return

    def run():
        _OUTPUT_PRUNE["timer"] = None
        prune_outputs()

    t = threading.Timer(delay, run)
    t.daemon = True
    _OUTPUT_PRUNE["timer"] = t
    t.start()


def _hires_basename(image: str) -> str:
    name = str(image or "").replace("\\", "/").split("/")[-1]
    if not name.startswith("hires_") or not name.endswith(".png"):
        return ""
    if name != Path(name).name:
        return ""
    return name


def queued_hires_names(queue) -> set[str]:
    """Comfy /queue 裡 LoadImage 正用著的 hires_*.png 檔名（不含資料夾）。"""
    found: set[str] = set()
    if not isinstance(queue, dict):
        return found
    for key in ("queue_running", "queue_pending"):
        items = queue.get(key) or []
        if not isinstance(items, list):
            continue
        for item in items:
            prompt = item[2] if isinstance(item, (list, tuple)) and len(item) > 2 else None
            if not isinstance(prompt, dict):
                continue
            for node in prompt.values():
                if not isinstance(node, dict) or node.get("class_type") != "LoadImage":
                    continue
                base = _hires_basename(str((node.get("inputs") or {}).get("image") or ""))
                if base:
                    found.add(base)
    return found


def prune_hires_dir(directory: Path, keep: int = HIRES_INPUT_KEEP, protect: set[str] | None = None) -> list[str]:
    """刪掉 directory 裡較舊的 hires_*.png，留下最近 keep 張。protect 裡的檔名一律不刪。

    只動這一層的檔案，不進子資料夾。目錄不在就什麼都不做。回傳刪掉的檔名。
    """
    folder = Path(directory)
    if not folder.is_dir():
        return []
    safe = {_hires_basename(n) for n in (protect or set())}
    safe.discard("")
    files: list[tuple[float, str, Path]] = []
    for path in folder.iterdir():
        if not path.is_file():
            continue
        name = path.name
        if not _hires_basename(name):
            continue
        if path.parent.resolve() != folder.resolve():
            continue
        try:
            stamp = path.stat().st_mtime
        except OSError:
            continue
        files.append((stamp, name, path))
    files.sort(key=lambda row: (row[0], row[1]))
    # 最新的 keep 張留下。更舊的如果正在佇列裡也留下，所以最後可能超過 keep 張。
    newest = {name for _, name, _ in files[-keep:]} if keep > 0 else set()
    deleted: list[str] = []
    for _, name, path in files:
        if name in newest or name in safe:
            continue
        try:
            path.unlink()
        except OSError:
            continue
        deleted.append(name)
    return deleted


def prune_hires_inputs(extra: set[str] | None = None) -> list[str]:
    """開機或上傳成功後呼叫。遠端 Comfy、問不到佇列、或不在本機，都不刪。"""
    if os.environ.get("NO_HIRES_PRUNE"):
        return []
    if not comfy_is_local():
        return []
    folder = hires_input_dir()
    if folder is None:
        return []
    try:
        queue = api("GET", "/queue", timeout=5)
    except Exception:
        return []
    if not isinstance(queue, dict):
        return []
    protect = queued_hires_names(queue)
    for name in extra or ():
        base = _hires_basename(name)
        if base:
            protect.add(base)
    try:
        return prune_hires_dir(folder, HIRES_INPUT_KEEP, protect)
    except OSError:
        return []


def prepare_hires(payload: dict) -> tuple[dict, dict]:
    """有 hires 就走這裡：下載原圖、量尺寸、上傳、組內建圖。workflowId 不用。"""
    spec = parse_hires(payload.get("hires"))
    # 內建引擎：快速、深度 Hires 照做（engine/nodes.py 有那幾個節點），修臉不開放（專案主 2026-12-03）
    on_engine = engine_enabled() and engine_active()
    if on_engine and spec.get("mode") == "face":
        raise HiresError(ENGINE_NO_FACE)
    # Anima 沒有這條工作流：先擋下來，不要先去跟 Comfy 要原圖、再上傳。
    ckpt_name = refuse_anima_edit(payload.get("ckpt"))
    # 原本那顆真的不在了：換一顆重畫會變成別的畫風，先講清楚，不要默默換（一般生圖照舊退回一顆）。
    want = str(payload.get("ckpt") or "").replace("/", "\\").split("\\")[-1]
    if want and want.lower() != str(ckpt_name).replace("/", "\\").split("\\")[-1].lower():
        raise HiresError(f"這張用的底模 {want} 不在了，換別顆重畫畫風會不一樣，先不做")
    positive = str(payload.get("positive") or "").strip()
    if not positive:
        raise ValueError("missing positive")
    seed = payload.get("seed")
    if seed is None or seed == "":
        seed = random.randint(0, RANDOM_SEED_MAX)
    seed = int(seed) & SEED_MAX
    try:
        raw = api("GET", "/view?" + spec["view"], timeout=120)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            raise HiresError(GONE_SOURCE_TEXT) from exc
        raise
    if not isinstance(raw, (bytes, bytearray)) or not raw:
        raise HiresError("跟 Comfy 要原圖失敗")
    # Hires、修臉都從這裡拿原圖：檔名被別張用掉的，不能拿別張去放大、修臉。
    if not image_matches(bytes(raw), spec.get("h") or ""):
        raise HiresError("這張圖在 ComfyUI 的輸出資料夾裡已經換成別張了（檔名被重用）")
    width, height = png_size(raw)
    mode = spec["mode"]
    scale = spec["scale"]
    if mode == "face":
        return prepare_face(payload, spec, bytes(raw), width, height, positive, seed)
    # 深度的輸出尺寸跟模型倍率有關，要先選定模型再量放不放得下。
    if mode == "deep":
        try:
            names = models_from_comfy("upscale")
        except Exception as exc:
            raise HiresError("跟 Comfy 要放大模型清單失敗：" + str(exc)) from exc
        if on_engine and not names:
            raise HiresError(ENGINE_NO_UPSCALE)
        model = pick_upscale_model(names, str(cfg("hires.upscaleModel", "", "") or ""))
        factor = upscale_factor(model)
    else:
        model = ""
        factor = 4
    out_w, out_h = hires_output_size(width, height, scale, mode, factor)
    if not hires_fits(out_w, out_h):
        cap = max_hires_scale(width, height, mode, factor)
        if cap is None:
            raise HiresError("這張原圖已經到放大上限，放不進 4096 的邊長或總像素")
        raise HiresError(f"這張最多放大到 ×{format_scale(cap)}")
    # 檔名照內容雜湊：同一張再做一次 Hires（換倍率、換方式）用的是同一個上傳檔，
    # Comfy 的 input/danbooru_hires 不會每做一次就多一份原圖。
    filename = "hires_" + image_digest(bytes(raw))[:20] + ".png"
    image_name = comfy_upload_image(bytes(raw), filename)
    # 上傳成功才清。清失敗不影響這次放大；剛傳上去的這張和佇列裡的不刪。
    try:
        prune_hires_inputs({filename, image_name})
    except Exception:
        pass
    wf = build_hires_workflow(
        positive,
        seed,
        mode,
        scale,
        image_name,
        payload.get("loras"),
        payload.get("ckpt"),
        payload.get("rating"),
        sfw=bool(payload.get("sfw")),
        upscale_model=model,
        sampling=spec.get("sampling"),
    )
    meta = {
        "kind": "hires",
        "seed": seed,
        "width": out_w,
        "height": out_h,
        "positive": positive,
        "hires": {"mode": mode, "scale": scale},
    }
    return wf, meta


def prepare_face(payload: dict, spec: dict, raw: bytes, width: int, height: int, positive: str, seed: int) -> tuple[dict, dict]:
    """修臉：先問 ComfyUI 有沒有 FaceDetailer 和偵測模型，再上傳原圖、組圖。尺寸不變。"""
    status = face_status()
    if not status["ready"]:
        raise HiresError(status["why"] or "修臉做不了")
    try:
        info = api("GET", f"/object_info/{FACE_NODE}", timeout=8)
        face_spec = info[FACE_NODE]["input"]["required"]
    except Exception as exc:
        raise HiresError("跟 ComfyUI 要 FaceDetailer 的欄位失敗：" + str(exc)) from exc
    # 跟 Hires 同一個資料夾、同一套清理：內容雜湊當檔名，同一張再修一次不重傳。
    filename = "hires_" + image_digest(raw)[:20] + ".png"
    image_name = comfy_upload_image(raw, filename)
    try:
        prune_hires_inputs({filename, image_name})
    except Exception:
        pass
    wf = build_face_workflow(
        positive,
        seed,
        image_name,
        face_spec,
        status["detector"],
        payload.get("loras"),
        payload.get("ckpt"),
        payload.get("rating"),
        sfw=bool(payload.get("sfw")),
        sampling=spec.get("sampling"),
        sam=status.get("sam") or "",
    )
    meta = {
        "kind": "hires",
        "seed": seed,
        "width": width,
        "height": height,
        "positive": positive,
        "hires": {"mode": "face", "scale": 1.0},
    }
    return wf, meta


# 不能用的字：未成年相關（web/rules/hardban.js，唯一的一份；讀不到就不啟動），加上詞庫的 characterBan（未成年、學生、
# 童顏、真人、非人形的角色）。畫面上已經擋了；這裡是最後一道：自己組請求、貼進工作流的也一樣不收。
# 2026-11-28 合併：以前這裡抄了一份，少了 10 個字（mesugaki、child on child…）。
_HARD_BANNED = hardban.load_hard_ban()
_CHAR_BAN: dict = {"path": None, "mtime": None, "tags": frozenset(), "characters": frozenset()}


def norm_tag(raw) -> str:
    """底線當空白、空白收成一格、小寫。跟畫面比對禁用字、guard 用同一種寫法。"""
    return " ".join(str(raw or "").replace("_", " ").split()).lower()


def _lexicon_file() -> Path | None:
    """詞庫：先看現在這個網站目錄（測試會把假詞庫放在 WEB）。web6 沒有自己的一份，再看共用的 web/。"""
    web = WEB / "lexicon.json"
    try:
        if web.is_file():
            return web
    except OSError:
        pass
    shared = SHARED / "lexicon.json"
    try:
        if shared.is_file():
            return shared
    except OSError:
        pass
    return None


def _load_lexicon() -> None:
    path = _lexicon_file()
    if path is None:
        return
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return
    if _CHAR_BAN.get("path") == str(path) and _CHAR_BAN.get("mtime") == mtime:
        return
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        tags = data.get("characterBan") if isinstance(data, dict) else None
        _CHAR_BAN["tags"] = frozenset(str(t).lower() for t in (tags or []))
        names = []
        raw_tags = data.get("tags") if isinstance(data, dict) else None
        if isinstance(raw_tags, list):
            for item in raw_tags:
                if isinstance(item, dict) and item.get("group") == "character":
                    name = norm_tag(item.get("tag"))
                    if name:
                        names.append(name)
        _CHAR_BAN["characters"] = frozenset(names)
    except (OSError, ValueError, TypeError):
        _CHAR_BAN["tags"] = frozenset()
        _CHAR_BAN["characters"] = frozenset()
    _CHAR_BAN["path"] = str(path)
    _CHAR_BAN["mtime"] = mtime


def character_ban() -> frozenset:
    """詞庫的 characterBan（小寫、空格格式）。詞庫改了自動重讀；讀不到就空的（HARD_BANNED 照擋）。"""
    _load_lexicon()
    return _CHAR_BAN["tags"]


def character_names() -> frozenset:
    """詞庫裡 group 是 character 的 tag（小寫、空格）。guard 裡的角色仍可看自己的相關牌。"""
    _load_lexicon()
    return _CHAR_BAN["characters"]


# 關聯檔（web/related_tags.json，爬蟲 --build 的產物）。不進版控；沒有檔就當沒有相關的牌。
# 測試把 _RELATED_OVERRIDE 指到暫存檔，不碰開發用的那一份。
_RELATED_OVERRIDE: Path | None = None
_REL: dict = {"path": None, "mtime": None, "data": None}
_RELATED_LIMIT = 20


def related_file_path() -> Path:
    if _RELATED_OVERRIDE is not None:
        return Path(_RELATED_OVERRIDE)
    return SHARED / "related_tags.json"


def _related_doc() -> dict:
    """照 mtime 快取。檔案不在、JSON 壞掉：空的，不丟例外。"""
    path = related_file_path()
    key = str(path)
    try:
        mtime = path.stat().st_mtime
    except OSError:
        mtime = None
    if _REL.get("path") == key and _REL.get("mtime") == mtime and isinstance(_REL.get("data"), dict):
        return _REL["data"]
    data: dict = {}
    if mtime is not None:
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                data = loaded
        except (OSError, ValueError):
            data = {}
    _REL["path"] = key
    _REL["mtime"] = mtime
    _REL["data"] = data
    return data


# 卡片詳情的 Danbooru wiki 說明（web/tag_wiki.json，scripts/fetch_tag_wiki.py 產）。跟關聯檔同一個請求回：
# 詳情本來就會問 /api/related。資料照存未成年的字，回傳前一樣只靠 hardban 擋（_HARD_BANNED、characterBan）。
_WIKI_OVERRIDE: Path | None = None
_WIKI: dict = {"path": None, "mtime": None, "data": None}


def wiki_file_path() -> Path:
    if _WIKI_OVERRIDE is not None:
        return Path(_WIKI_OVERRIDE)
    return SHARED / "tag_wiki.json"


def _wiki_index() -> dict:
    """{正規化的名字: (英文說明, 中文說明)}。照 mtime 快取；檔案不在、壞掉：空的。
    中文在 wikiZh（.planning/wiki-zh 翻的）；沒翻的那筆中文是空字串，網頁退回英文。"""
    path = wiki_file_path()
    key = str(path)
    try:
        mtime = path.stat().st_mtime
    except OSError:
        mtime = None
    if _WIKI.get("path") == key and _WIKI.get("mtime") == mtime and isinstance(_WIKI.get("data"), dict):
        return _WIKI["data"]
    index: dict = {}
    if mtime is not None:
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            wiki = loaded.get("wiki") if isinstance(loaded, dict) else None
            zh = loaded.get("wikiZh") if isinstance(loaded, dict) else None
            zh = zh if isinstance(zh, dict) else {}
            zh_index = {norm_tag(n): t.strip() for n, t in zh.items() if isinstance(t, str) and t.strip()}
            if isinstance(wiki, dict):
                for name, text in wiki.items():
                    k = norm_tag(name)
                    if k and isinstance(text, str) and text.strip() and k not in index:
                        index[k] = (text.strip(), zh_index.get(k, ""))
        except (OSError, ValueError):
            index = {}
    _WIKI["path"] = key
    _WIKI["mtime"] = mtime
    _WIKI["data"] = index
    return index


def related_query_tags(qs: str) -> list[str]:
    """?tags=a,b 優先（最多 20 個）；沒有這個參數才看 ?tag=。大小寫、底線收成同一種。"""
    q = urllib.parse.parse_qs(qs or "", keep_blank_values=False)
    raw = ",".join(q["tags"]) if "tags" in q else ",".join(q.get("tag") or [])
    out = []
    seen = set()
    for part in raw.split(","):
        name = norm_tag(part)
        if not name or name in seen:
            continue
        seen.add(name)
        out.append(name)
        if len(out) >= _RELATED_LIMIT:
            break
    return out


def _related_pairs(flat, self_key: str, hard: set, ban: set, guard: set) -> list:
    if not isinstance(flat, list):
        return []
    out = []
    seen = set()
    i = 0
    while i + 1 < len(flat):
        name, milli = flat[i], flat[i + 1]
        i += 2
        if not isinstance(name, str):
            continue
        try:
            milli = int(milli)
        except (TypeError, ValueError):
            continue
        key = norm_tag(name)
        if not key or key == self_key or key in seen:
            continue
        if key in hard or key in ban or key in guard:
            continue
        seen.add(key)
        out.append([name, milli])
    return out


def related_payload(tags) -> dict:
    """只讀。回傳前再擋一次：HARD_BANNED、characterBan、guard。
    問的那張若在 guard 裡、而且不是角色：不給清單。guard 裡的角色仍給自己的清單（值照樣擋）。
    檔案不在或壞掉：{ok:true, items:{}, guard:[]}，不要 500。"""
    doc = _related_doc()
    related = doc.get("related") if isinstance(doc.get("related"), dict) else {}
    guard_raw = doc.get("guard") if isinstance(doc.get("guard"), list) else []
    guard_list = [g for g in guard_raw if isinstance(g, str) and g.strip()]
    guard = {norm_tag(g) for g in guard_list}
    index = {}
    for key, value in related.items():
        name = norm_tag(key)
        if name and name not in index:
            index[name] = (key, value)
    hard = set(_HARD_BANNED)
    ban = {norm_tag(t) for t in character_ban()}
    names = character_names()
    wiki_index = _wiki_index()
    items = {}
    share = {}
    wiki = {}
    wiki_zh = {}
    seen = set()
    for raw in tags or []:
        key = norm_tag(raw)
        if not key or key in seen:
            continue
        seen.add(key)
        if key in hard or key in ban:
            continue
        if wiki_index.get(key):
            wiki[key], zh_text = wiki_index[key]
            if zh_text:
                wiki_zh[key] = zh_text
        if key in guard and key not in names:
            continue
        found = index.get(key)
        if not found:
            continue
        canon, flat = found
        pairs = _related_pairs(flat, key, hard, ban, guard)
        if pairs:
            items[canon] = pairs
            # 雙向比例（牌系同一份 tag_links.json）：{對方: [P(對方|這張), P(這張|對方)]}×1000。
            # 另外放一欄，items 的格式不變（補相關、舊網頁照讀）。查不到的對方就不給，網頁只顯示 cos。
            links = {norm_tag(r[0]): (r[2], r[3]) for r in tag_links_payload(canon)["links"]}
            got = {name: list(links[norm_tag(name)]) for name, _ in pairs if norm_tag(name) in links}
            if got:
                share[canon] = got
    return {"ok": True, "items": items, "share": share, "wiki": wiki, "wikiZh": wiki_zh, "guard": guard_list}


# 牌系（web6/tagmap-view.js、tagmap/）：每張牌在 Danbooru 上跟誰常一起標（web/tag_links.json，
# scripts/build_tag_map.py 產；7 MB，所以墨池不整包下載，一次只問一張）。資料照存 hardban 的字，
# 回傳前只靠 hardban（_HARD_BANNED、characterBan）擋，跟 /api/related 同一套。
_TAG_LINKS_OVERRIDE: Path | None = None
_TL: dict = {"path": None, "mtime": None, "data": None}


def tag_links_file_path() -> Path:
    if _TAG_LINKS_OVERRIDE is not None:
        return Path(_TAG_LINKS_OVERRIDE)
    return SHARED / "tag_links.json"


def _tag_links_index() -> dict:
    """照 mtime 快取。{tags, posts, links, at: {名字: 序號}, rev: {序號: array([誰的清單, 在清單第幾格], ...)}}。
    links[i] 扁平：對方序號、cos×1000、P(對方|這張)×1000、P(這張|對方)×1000…。
    rev 給「別張的清單裡有這張」：兩邊各存前幾名，問一張要兩個方向合起來才完整。檔案不在、壞掉：空的。"""
    import array

    path = tag_links_file_path()
    key = str(path)
    try:
        mtime = path.stat().st_mtime
    except OSError:
        mtime = None
    if _TL.get("path") == key and _TL.get("mtime") == mtime and isinstance(_TL.get("data"), dict):
        return _TL["data"]
    data: dict = {"tags": [], "posts": [], "links": [], "at": {}, "rev": {}}
    if mtime is not None:
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            tags = loaded.get("tags") if isinstance(loaded, dict) else None
            posts = loaded.get("posts") if isinstance(loaded, dict) else None
            links = loaded.get("links") if isinstance(loaded, dict) else None
            if isinstance(tags, list) and isinstance(posts, list) and isinstance(links, list) and len(tags) == len(links):
                rev: dict = {}
                for i, flat in enumerate(links):
                    if not isinstance(flat, list):
                        continue
                    for k in range(0, len(flat) - 3, 4):
                        j = flat[k]
                        if isinstance(j, int) and 0 <= j < len(tags):
                            rev.setdefault(j, array.array("i")).extend((i, k))
                at = {}
                for i, name in enumerate(tags):
                    n = norm_tag(name) if isinstance(name, str) else ""
                    if n and n not in at:
                        at[n] = i
                data = {"tags": tags, "posts": posts, "links": links, "at": at, "rev": rev}
        except (OSError, ValueError):
            pass
    _TL["path"] = key
    _TL["mtime"] = mtime
    _TL["data"] = data
    return data


def _tag_links_blocked() -> set:
    return set(_HARD_BANNED) | {norm_tag(t) for t in character_ban()}


def tag_links_payload(tag: str) -> dict:
    """一張牌的 Danbooru 數字：links＝[[對方, cos, P(對方|這張), P(這張|對方)], …]（×1000，照 cos 由高到低）。
    兩個方向（這張的清單、別張清單裡的這張）合起來。問的那張被擋、不在資料裡：links 空的，不要 500。"""
    idx = _tag_links_index()
    key = norm_tag(tag)
    blocked = _tag_links_blocked()
    empty = {"ok": True, "tag": key, "posts": -1, "links": []}
    if not key or key in blocked:
        return empty
    i = idx["at"].get(key)
    if i is None:
        return empty
    tags, links = idx["tags"], idx["links"]
    out: dict = {}

    def keep(j, cos, ab, ba):
        name = tags[j]
        if not isinstance(name, str) or j == i:
            return
        n = norm_tag(name)
        if not n or n in blocked or name in out:
            return
        out[name] = [name, int(cos), int(ab), int(ba)]

    flat = links[i] if isinstance(links[i], list) else []
    for k in range(0, len(flat) - 3, 4):
        if isinstance(flat[k], int) and 0 <= flat[k] < len(tags):
            keep(flat[k], flat[k + 1], flat[k + 2], flat[k + 3])
    rev = idx["rev"].get(i)
    if rev is not None:
        for m in range(0, len(rev), 2):
            src, pos = rev[m], rev[m + 1]
            f = links[src]
            # 在 src 的清單裡：ab＝P(這張|src)、ba＝P(src|這張)。換成從這張看出去。
            keep(src, f[pos + 1], f[pos + 3], f[pos + 2])
    posts = idx["posts"]
    return {
        "ok": True,
        "tag": tags[i],
        "posts": posts[i] if i < len(posts) else -1,
        "links": sorted(out.values(), key=lambda r: (-r[1], r[0])),
    }


def tag_posts_payload() -> dict:
    """每張牌在 Danbooru 上有幾張圖（牌系排下位、互斥用）。被擋的不給。"""
    idx = _tag_links_index()
    blocked = _tag_links_blocked()
    posts = idx["posts"]
    out = {}
    for i, name in enumerate(idx["tags"]):
        if isinstance(name, str) and i < len(posts) and norm_tag(name) not in blocked:
            out[name] = posts[i]
    return {"ok": True, "posts": out}


# 真實比例（/api/complete/ratios）：同時有手牌這些標籤的圖裡，每張牌出現幾次。算法和索引在 scripts/tag_stats.py。
# 多半的使用者沒有資料：照樣回 ok，available 是 false，download 說能不能下載做好的（setup_tasks.ratios_status）。
RATIO_TAGS = 40


tag_stats = setup_tasks.ratio_pack.tag_stats
_TAG_STATS = tag_stats.Stats()
setup_tasks.ratios_release = _TAG_STATS.release


_HARD_NOW = {"mtime": None, "words": _HARD_BANNED}


def _hard_ban_now() -> frozenset:
    """現在的 hardban.js（改了就重讀）。讀不到、讀壞了：用上一次讀好的，不會變成沒有擋。"""
    try:
        mtime = hardban.HARD_BAN_FILE.stat().st_mtime_ns
        if _HARD_NOW["mtime"] != mtime:
            _HARD_NOW.update(words=hardban.load_hard_ban(hardban.HARD_BAN_FILE), mtime=mtime)
    except (OSError, SystemExit):
        pass
    return _HARD_NOW["words"]


def ratios_payload(payload: dict) -> tuple[int, dict]:
    """(狀態碼, 回應)。索引裡也有不能用的字的數字，全靠這裡擋：hardban、characterBan 每次都用現在的名單。分級照 AI補牌：全年齡只給平常的牌、敏感多給 flash、其他都給。
    手牌自己不看分級（AI補牌也不丟使用者放的牌）。"""
    tags, rating, ratings = payload.get("tags"), payload.get("rating"), payload.get("ratings")
    quality = payload.get("quality", "all")
    if (not replay_hand_ok(tags) or len(tags) > RATIO_TAGS or not isinstance(rating, str)
            or rating not in ("general", "sensitive", "questionable", "explicit", "free")
            or not isinstance(quality, str) or quality not in ("all", "hot", "top")):
        return 400, {"ok": False, "error": "invalid_input"}
    if ratings is not None:
        if (not isinstance(ratings, list) or not (1 <= len(ratings) <= 4)
                or any(not isinstance(r, str) or r not in ("general", "sensitive", "questionable", "explicit") for r in ratings)):
            return 400, {"ok": False, "error": "invalid_input"}
        query_rating = tuple(r for r in ("general", "sensitive", "questionable", "explicit") if r in ratings)
        most = 2 if rating == "free" else max({"general": 0, "sensitive": 1, "questionable": 1, "explicit": 2}[r] for r in query_rating)
    else:
        query_rating = rating
        most = {"general": 0, "sensitive": 1, "questionable": 1}.get(rating, 2)
    lexicon = _lexicon_file()
    if lexicon is None:
        return 200, {"ok": True, "available": False, "reason": "no_dataset", "download": setup_tasks.ratios_status()}
    by_tag = tag_completer._load_lex_meta(lexicon)["by_tag"]
    hard = _hard_ban_now()
    banned = {norm_tag(t) for t in hard | character_ban()}
    hand = [t for t in tags if not banned_in_prompt(t, hard)]  # 加了權重、跟別的字寫在一起的也認得
    try:
        res = _TAG_STATS.query(hand, query_rating, lexicon, banned, lambda name: name in by_tag and by_tag[name]["heat_lv"] <= most,
                               lambda raw: [plain_piece(p) for p in prompt_pieces(raw)], quality=quality)
    except tag_stats.Busy:
        return 429, {"ok": False, "error": "busy"}
    if res.get("reason") == "numpy" and not setup_tasks.numpy_coming():
        res["reason"] = "numpy_failed"  # 跟 /api/complete 一樣：不會自己好了
    if res.get("reason") == "no_dataset":
        res["download"] = setup_tasks.ratios_status()
    if res["available"]:
        res["blocked"] += len(tags) - len(hand)
    return 200, res


# 半形逗號以外，也常拿來隔開兩個 tag 的寫法。句點不算（c.c.），也不拿禁用字去比整串：
# chain-link fence、baby bottle 這些正常的牌會被誤擋（2026-12-24 量過，26 張）。mcp/mochi-mcp.mjs 的 partsOf 同一套。
_PROMPT_BREAKS = re.compile(r"[，；;\r\n|]|(?<!\w)BREAK(?!\w)")


def prompt_pieces(positive: str):
    """逗號切開的每一段；段裡還有別的分隔就再切。原本那一段也留著比：名字裡自己帶分號、換行斷在字中間的照樣認得。"""
    for raw in str(positive or "").split(","):
        yield raw
        parts = _PROMPT_BREAKS.split(raw)
        if len(parts) > 1:
            yield from parts


def plain_piece(raw: str) -> str:
    """提示詞的一段還原成 tag：底線、跳脫括號、權重括號拿掉，小寫。"""
    t = raw.strip().replace("\\(", "(").replace("\\)", ")")
    t = re.sub(r"^[(\[{]+", "", t)
    t = re.sub(r":\s*-?[\d.]+\s*[)\]}]*$", "", t)
    # 權重括號留下的右括號：比左括號多才拿掉（anya (spy x family) 自己的括號要留）。
    while t and t[-1] in ")]}" and t.count(")") + t.count("]") + t.count("}") > t.count("(") + t.count("[") + t.count("{"):
        t = t[:-1].rstrip()
    t = t.replace("_", " ").strip().lower()
    return " ".join(t.split())


def banned_in_prompt(positive: str, hard: frozenset = _HARD_BANNED) -> list[str]:
    """提示詞裡不能用的字（照出現順序）。底線、跳脫括號、權重括號都先還原。"""
    banned = character_ban()
    out = []
    for raw in prompt_pieces(positive):
        t = plain_piece(raw)
        if t and (t in hard or t in banned) and t not in out:
            out.append(t)
    return out


# ---------- 卡面的自訂提示詞（卡冊的「提示詞」視窗，card_art_custom.py） ----------
# 預設提示詞讀 scripts/card_jobs.json（node 產的卡面清單，開源版也有）。改了就照自訂的馬上烘這一張：
# 背景一條佇列、一次一張，跑 bake_card_art.py --only <tag> --force（別的烘焙佔著 .baking 就等）。
_CARD_JOBS: dict = {"mtime": None, "jobs": {}}
_ART_BAKE: dict = {"lock": threading.Lock(), "queue": [], "state": {}, "worker": None}


def card_job_defaults() -> dict:
    path = ROOT / "scripts" / "card_jobs.json"
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return {}
    if _CARD_JOBS["mtime"] != mtime:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            data = data if isinstance(data, list) else data.get("jobs", [])
            _CARD_JOBS["jobs"] = {j["tag"]: j for j in data if isinstance(j, dict) and isinstance(j.get("tag"), str)}
        except (OSError, ValueError):
            _CARD_JOBS["jobs"] = {}
        _CARD_JOBS["mtime"] = mtime
    return _CARD_JOBS["jobs"]


def _card_manifest_entry(tag: str):
    try:
        manifest = json.loads((SHARED / "cards" / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    entry = manifest.get(tag) if isinstance(manifest, dict) else None
    return entry if isinstance(entry, dict) else None


def card_art_prompt_info(tag: str) -> dict:
    """一張牌的卡面提示詞：預設、自訂、現在的卡面是用哪段烘的、烘焙進度。沒有卡面的牌丟 KeyError。"""
    job = card_job_defaults().get(tag)
    if not job:
        raise KeyError(tag)
    custom = card_art_custom.load().get(tag)
    entry = _card_manifest_entry(tag)
    with _ART_BAKE["lock"]:
        bake = dict(_ART_BAKE["state"][tag]) if tag in _ART_BAKE["state"] else None
    return {
        "tag": tag,
        "rating": job.get("rating", "general"),
        "kind": job.get("kind", "card"),
        "default": {"positive": job.get("positive", ""), "negative": job.get("negative", "")},
        "custom": {"positive": custom["positive"], "negative": custom["negative"], "at": custom.get("at")} if custom else None,
        "guard": list(card_art_custom.AGE_GUARD),
        "baked": {"positive": entry.get("positive"), "v": entry.get("v")} if entry else None,
        "bake": bake,
    }


def queue_card_bake(tag: str) -> dict:
    """排進背景佇列烘這一張。NO_CARD_BAKE（測試、不要烘的人）只記下來，下次烘焙時照自訂的烘。"""
    now = int(time.time() * 1000)
    with _ART_BAKE["lock"]:
        if os.environ.get("NO_CARD_BAKE"):
            _ART_BAKE["state"][tag] = {"state": "saved", "at": now}
            return dict(_ART_BAKE["state"][tag])
        _ART_BAKE["state"][tag] = {"state": "queued", "at": now}
        if tag not in _ART_BAKE["queue"]:
            _ART_BAKE["queue"].append(tag)
        worker = _ART_BAKE["worker"]
        if worker is None or not worker.is_alive():
            _ART_BAKE["worker"] = threading.Thread(target=_card_bake_worker, name="card-art-bake", daemon=True)
            _ART_BAKE["worker"].start()
        return dict(_ART_BAKE["state"][tag])


def _card_bake_worker() -> None:
    while True:
        with _ART_BAKE["lock"]:
            if not _ART_BAKE["queue"]:
                _ART_BAKE["worker"] = None
                return
            tag = _ART_BAKE["queue"].pop(0)
            _ART_BAKE["state"][tag] = {"state": "baking", "at": int(time.time() * 1000)}
        kind = (card_job_defaults().get(tag) or {}).get("kind", "card")
        cmd = [sys.executable, str(ROOT / "scripts" / "bake_card_art.py"), "--only", tag, "--force", "--kind", kind]
        rc, out = 1, ""
        for _ in range(90):
            try:
                p = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace",
                                   timeout=900, env={**os.environ, "PYTHONUTF8": "1"})
                rc, out = p.returncode, (p.stdout or "") + (p.stderr or "")
            except (OSError, subprocess.TimeoutExpired) as exc:
                rc, out = 1, str(exc)
            if rc != 12:  # 12：別的烘焙正佔著 .baking，等一下再試
                break
            time.sleep(10)
        entry = _card_manifest_entry(tag)
        if rc == 0:
            state = {"state": "done", "v": entry.get("v") if entry else None}
        elif "not reachable" in out:
            state = {"state": "comfy_down"}
        else:
            state = {"state": "failed", "error": out.strip()[-300:]}
        state["at"] = int(time.time() * 1000)
        with _ART_BAKE["lock"]:
            # 烤的途中這張牌又被存了一次、排回佇列：這一輪烤的是舊提示詞。
            # 寫成完成的話，前端看到完成就停止追蹤，卡面停在舊的那張，新的提示詞要重新整理才對得上。
            if tag in _ART_BAKE["queue"]:
                _ART_BAKE["state"][tag] = {"state": "queued", "at": state["at"]}
            else:
                _ART_BAKE["state"][tag] = state


def save_card_prompt(payload: dict) -> dict:
    """存自訂提示詞（跟預設一樣就當恢復預設），排進烘焙。封鎖字丟 PromptBlocked。"""
    tag = str(payload.get("tag") or "")
    job = card_job_defaults().get(tag)
    if not job:
        raise KeyError(tag)
    positive = card_art_custom.clean(payload.get("positive"))
    negative = card_art_custom.clean(payload.get("negative"))
    blocked = banned_in_prompt(positive)
    if blocked:
        raise PromptBlocked("正面提示詞裡有不能用的字（未成年、禁用角色）：" + "、".join(blocked))
    same = positive == card_art_custom.clean(job.get("positive")) and negative == card_art_custom.clean(job.get("negative"))
    if same:
        card_art_custom.remove(tag)
    else:
        card_art_custom.save(tag, positive, negative)
    queue_card_bake(tag)
    return card_art_prompt_info(tag)


def reset_card_prompt(tag: str) -> dict:
    if not card_job_defaults().get(tag):
        raise KeyError(tag)
    card_art_custom.remove(tag)
    queue_card_bake(tag)
    return card_art_prompt_info(tag)


class PromptBlocked(ValueError):
    """提示詞裡有不能用的字。訊息直接給畫面看。"""


# ---------- 自製牌的卡面預覽（custom_cards.py） ----------
# 卡冊編輯自製牌時按「烤卡面預覽」：照卡面提示詞、種子烤一張 480×702（外加 200×292 縮圖）到 drafts/，
# 按存檔才搬成正式卡面（custom_cards._promote），沒存就刪。一個預覽代號只留最新一張。
# CUSTOM_CARD_FAKE_BAKE=1（測試）：不找 ComfyUI，拿一張現成的卡面當成烤好的。
_CUSTOM_BAKE: dict = {"lock": threading.Lock(), "state": {}}


def custom_preview(payload: dict) -> dict:
    payload = payload or {}
    positive = " ".join(str(payload.get("positive") or "").split())[:custom_cards.MAX_FACE]
    if not positive:
        raise custom_cards.CustomError("卡面提示詞是空的")
    blocked = banned_in_prompt(positive)
    if blocked:
        raise PromptBlocked("卡面提示詞裡有不能用的字（未成年、禁用角色）：" + "、".join(blocked))
    rating = str(payload.get("rating") or "general")
    if rating not in custom_cards.RATINGS:
        rating = "general"
    # 種子要能原樣存回網頁：JavaScript 的整數只到 2^53，超過會被四捨五入（存下來的種子就烤不出同一張）。
    # 隨機的照卡面烘焙的範圍（32 位元）；自己填的不能超過 2^53-1。
    seed = payload.get("seed")
    if not isinstance(seed, int) or isinstance(seed, bool) or seed < 0:
        seed = random.randint(0, 2**32 - 1)
    if seed > 2**53 - 1:
        raise custom_cards.CustomError("種子太大了（最多 15 位數）")
    draft = str(payload.get("draft") or "") or custom_cards.new_draft()
    custom_cards.draft_paths(draft)  # 代號不對丟 CustomError
    tags = [t.strip().lower() for t in positive.split(",")]
    negative = "" if "no humans" in tags else ", ".join(t for t in card_art_custom.AGE_GUARD if t not in tags)
    job = {"positive": positive, "negative": negative, "rating": rating, "seed": seed}
    with _CUSTOM_BAKE["lock"]:
        state = {"state": "baking", "seed": seed, "at": int(time.time() * 1000), "job": job}
        _CUSTOM_BAKE["state"][draft] = state
    threading.Thread(target=_custom_bake_run, args=(draft, job), name=f"custom-bake-{draft}", daemon=True).start()
    return {"draft": draft, **_public_bake(state)}


def _public_bake(state: dict) -> dict:
    return {k: v for k, v in state.items() if k != "job"}


def custom_preview_state(draft: str) -> dict:
    with _CUSTOM_BAKE["lock"]:
        state = _CUSTOM_BAKE["state"].get(draft)
    if state is None:
        full, _ = custom_cards.draft_paths(draft)
        return {"draft": draft, "state": "done" if full.is_file() else "none"}
    return {"draft": draft, **_public_bake(state)}


def custom_preview_drop(draft: str) -> bool:
    with _CUSTOM_BAKE["lock"]:
        _CUSTOM_BAKE["state"].pop(draft, None)
    return custom_cards.drop_draft(draft)


def _custom_bake_run(draft: str, job: dict) -> None:
    full, thumb = custom_cards.draft_paths(draft)
    try:
        if os.environ.get("CUSTOM_CARD_FAKE_BAKE"):
            src = next((p for p in sorted((SHARED / "cards").glob("*.webp"))), None)
            if src is None:
                raise RuntimeError("沒有現成的卡面可以假裝")
            data = src.read_bytes()
            small = (SHARED / "cards" / "thumb" / src.name).read_bytes() if (SHARED / "cards" / "thumb" / src.name).is_file() else data
            time.sleep(0.3)
        else:
            data, small = _custom_bake_comfy(job)
        full.parent.mkdir(parents=True, exist_ok=True)
        # 重烤蓋掉上一張：同一個代號只留最新一張。先寫暫存再換名，網頁不會讀到寫一半的檔。
        for path, body in ((full, data), (thumb, small)):
            tmp = path.with_suffix(".tmp")
            tmp.write_bytes(body)
            os.replace(tmp, path)
        state = {"state": "done", "seed": job["seed"], "v": hashlib.sha1(data).hexdigest()[:10]}
    except (urllib.error.URLError, ConnectionError, TimeoutError, OSError) as exc:
        state = {"state": "comfy_down", "seed": job["seed"], "error": str(exc)[:200]}
    except Exception as exc:  # noqa: BLE001 —— 烤不出來就告訴畫面，不讓執行緒默默死掉
        state = {"state": "failed", "seed": job["seed"], "error": str(exc)[:300]}
    state["at"] = int(time.time() * 1000)
    with _CUSTOM_BAKE["lock"]:
        # 烤的途中按了取消（drop）：狀態已經拿掉，烤好的檔也不要留。
        if draft not in _CUSTOM_BAKE["state"]:
            custom_cards.drop_draft(draft)
            return
        # 烤的途中又按了一次（換種子重烤）：只認最後那次。
        if _CUSTOM_BAKE["state"][draft].get("seed") != job["seed"] and _CUSTOM_BAKE["state"][draft].get("state") == "baking":
            return
        _CUSTOM_BAKE["state"][draft] = state


def _custom_bake_comfy(job: dict) -> tuple[bytes, bytes]:
    """照 scripts/bake_card_art.py 的卡面做法烤一張：832×1216 生圖、縮成 480×702 和 200×292 的 webp。"""
    try:
        names = [str(n).replace("/", "\\") for n in models_from_comfy("checkpoints")]
    except Exception:  # noqa: BLE001
        names = []
    ckpt = pick_default_ckpt(names) if names else None
    wf = build_workflow(job["positive"], 832, 1216, job["seed"], ckpt=ckpt or CKPT, rating=job["rating"], custom_negative=False)
    if job.get("negative"):
        wf["37"]["inputs"]["text"] = wf["37"]["inputs"]["text"] + ", " + job["negative"]
    wf.pop("200", None)
    for out_node, scale_node, (w, h), prefix, quality in (
        ("202", "201", (480, 702), "custom_cards/draft", 84),
        ("204", "203", (200, 292), "custom_cards/draft_thumb", 82),
    ):
        wf[scale_node] = {"class_type": "ImageScale", "inputs": {"image": ["85", 0], "upscale_method": "lanczos", "width": w, "height": h, "crop": "disabled"}}
        wf[out_node] = {"class_type": "SaveAnimatedWEBP", "inputs": {"images": [scale_node, 0], "filename_prefix": prefix, "fps": 1.0,
                                                                     "lossless": False, "quality": quality, "method": "default"}}
    prompt_id = api("POST", "/prompt", {"prompt": wf}, timeout=60)["prompt_id"]
    hist = wait_done(prompt_id, timeout=600)

    def fetch(node: str) -> bytes:
        for img in (hist.get("outputs", {}).get(node, {}) or {}).get("images") or []:
            q = comfy_view_query(img.get("filename") or "", img.get("subfolder") or "", img.get("type") or "output")
            if q:
                with urllib.request.urlopen(comfy_base() + "/view?" + q, timeout=60) as r:
                    return r.read()
        raise RuntimeError("ComfyUI 沒有產出卡面")

    full = fetch("202")
    try:
        small = fetch("204")
    except Exception:  # noqa: BLE001 —— 縮圖沒拿到就用原圖
        small = full
    return full, small


def prepare_workflow(payload: dict):
    """Builtin graph, or deepcopy of a stored API workflow with mapping applied."""
    payload = payload or {}
    blocked = banned_in_prompt(payload.get("positive"))
    if blocked:
        raise PromptBlocked("提示詞裡有不能用的字（未成年、真人等角色不收）：" + "、".join(blocked))
    if payload.get("hires"):
        return prepare_hires(payload)
    positive = str(payload.get("positive") or "").strip()
    if not positive:
        raise ValueError("missing positive")
    width = max(256, min(int(payload.get("width") or 1024), 2048))
    height = max(256, min(int(payload.get("height") or 1024), 2048))
    seed = payload.get("seed")
    if seed is None or seed == "":
        seed = random.randint(0, RANDOM_SEED_MAX)
    seed = int(seed) & SEED_MAX
    meta = {
        "kind": "builtin",
        "seed": seed,
        "width": width,
        "height": height,
        "positive": positive,
    }
    wid = str(payload.get("workflowId") or "").strip()
    if not wid:
        # 內建工作流才換格式。寫回同一個 payload：GenJob 和出圖日誌用的就是這份，日誌才記到真正送出的提示詞。
        pose = parse_pose(payload.get("pose"))
        if pose and engine_enabled() and engine_active():
            raise PoseError(ENGINE_NO_POSE)
        # 參考圖被清掉了：以前照送，ComfyUI 的 LoadImage 報一串英文錯。先講清楚。
        if pose_missing(pose):
            raise PoseError(POSE_GONE_TEXT)
        ckpt_name = resolve_ckpt(payload.get("ckpt"))
        rating_arg = _rating_arg(payload.get("rating"), bool(payload.get("sfw")))
        fmt = prompt_formats.format_of(ckpt_name, model_format_overrides(), lookup_base_model(ckpt_name))
        positive = prompt_formats.positive_for(positive, fmt, rating_arg, keep=payload.get("keepPrompt") is True)
        payload["positive"] = positive
        meta["positive"] = positive
        wf = build_workflow(
            positive,
            width,
            height,
            seed,
            payload.get("loras"),
            ckpt_name,
            sfw=bool(payload.get("sfw")),
            rating=payload.get("rating"),
            steps=payload.get("steps"),
            cfg_scale=payload.get("cfg"),
            pose=pose,
            family_sampling=payload.get("familySampling"),
        )
        # 日誌記這次真正用的取樣（家族預設或 familySampling）。自訂工作流不走這裡。
        ks = (wf.get("35") or {}).get("inputs") or {}
        if ks.get("steps") is not None:
            payload["steps"] = ks.get("steps")
            payload["cfg"] = ks.get("cfg")
            payload["sampler"] = ks.get("sampler_name") or ""
            payload["scheduler"] = ks.get("scheduler") or ""
        return wf, meta
    prof = workflows.get_profile(wid)
    if prof is None:
        raise workflows.WorkflowError("找不到這個 workflow profile。", "missing_profile")
    if not workflows.mapping_ready(prof["mapping"]):
        raise workflows.WorkflowError("先指定 Positive Prompt 要寫進哪個節點。", "need_mapping")
    mapping = prof["mapping"]
    # 這版以前存的工作流，種子只認唯一一個 seed：KSamplerAdvanced（noise_seed）、兩段式都沒對到，
    # 每張圖用的是工作流寫死的那顆。沒存過種子設定的，照現在的偵測補上（使用者明講「不改」的不動）。
    if "seed" not in mapping:
        suggested_seed = workflows.suggest_mapping(prof["workflow"]).get("seed")
        if suggested_seed:
            mapping = {**mapping, "seed": suggested_seed}
    values = {"positive": positive}
    neg_spec = mapping.get("negative") if isinstance(mapping.get("negative"), dict) else {}
    if (neg_spec.get("mode") or "keep") == "control":
        # 墨池寫進去的是 Illustrious 那一串；這套工作流程有自己的規則就用它的，沒有就跟著 Illustrious 家族。
        values["negative"] = custom_negative(
            negative_for(payload.get("rating") if payload.get("rating") is not None else bool(payload.get("sfw"))),
            NEGATIVE,
            prompt_formats.ILLUSTRIOUS,
            workflow=wid,
        )
    seed_spec = mapping.get("seed") if isinstance(mapping.get("seed"), dict) else {}
    if (seed_spec.get("mode") or "keep") == "control":
        values["seed"] = seed
    w_spec = mapping.get("width") if isinstance(mapping.get("width"), dict) else {}
    if (w_spec.get("mode") or "keep") == "control":
        values["width"] = width
    h_spec = mapping.get("height") if isinstance(mapping.get("height"), dict) else {}
    if (h_spec.get("mode") or "keep") == "control":
        values["height"] = height
    ckpt_spec = mapping.get("checkpoint") if isinstance(mapping.get("checkpoint"), dict) else {}
    if (ckpt_spec.get("mode") or "keep") == "control":
        values["checkpoint"] = resolve_ckpt(payload.get("ckpt"))
    lora_specs = mapping.get("loras") if isinstance(mapping.get("loras"), list) else []
    lora_mapped = any(isinstance(s, dict) and (s.get("mode") or "keep") == "control" for s in lora_specs)
    if lora_mapped:
        values["loras"] = convert_loras(payload.get("loras"))
    wf = workflows.apply_mapping(prof["workflow"], mapping, values)
    # 沒有指定要改哪個 LoRA 節點時，頂欄選的 LoRA 插在底模後面（跟內建一樣），不要默默丟掉。
    # 工作流自己的 LoRA 照留，接在這些後面。
    if not lora_mapped and mapping.get("loraInsert", True) is not False:
        picked = convert_loras(payload.get("loras"))
        if picked:
            model_src, clip_src = workflow_model_sources(wf)
            if model_src is None:
                # 以前找不到 CheckpointLoader 就默默不接，圖照印、LoRA 沒用上也不知道。
                raise workflows.WorkflowError("這個工作流找不到底模節點，LoRA 接不上：在工作流程面板指定 LoRA 節點，或拿掉 LoRA 再印", "lora_no_model")
            for name, strength in picked:
                if clip_src is None:
                    inject_lora_model_only(wf, name, strength, model_src)
                else:
                    inject_lora(wf, name, strength, model_src=model_src, clip_src=clip_src)
    # 種子、寬高設「不改」（工作流用自己的）：完成資料、日誌記工作流裡真的那個值，不是墨池要求的
    # （以前記成 1024×1024／123，實際畫的是 832×1216／42；第五輪 Astra 找到）。讀不出來（接線、沒指定節點）的種子記成 None。
    if "seed" not in values:
        meta["seed"] = workflow_literal(wf, seed_spec, ("seed", "noise_seed"), ("KSampler", "KSamplerAdvanced", "SamplerCustom", "RandomNoise"))
    for key, spec in (("width", w_spec), ("height", h_spec)):
        if key not in values:
            got = workflow_literal(wf, spec, (key,), ("EmptyLatentImage", "EmptySD3LatentImage", "EmptyHunyuanLatentVideo"))
            if isinstance(got, int) and got > 0:
                meta[key] = got
    meta["kind"] = "profile"
    meta["id"] = wid
    meta["name"] = prof.get("name") or wid
    return wf, meta


def workflow_literal(wf: dict, spec: dict, inputs: tuple, classes: tuple):
    """工作流裡某個值（不是接線的）：先看 mapping 指定的那個節點，沒指定就找第一個這類節點。讀不出來回 None。"""
    def literal(node, names):
        ins = node.get("inputs") if isinstance(node, dict) else None
        if not isinstance(ins, dict):
            return None
        for name in names:
            v = ins.get(name)
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                return int(v)
        return None
    if isinstance(spec, dict) and spec.get("node"):
        return literal(wf.get(str(spec.get("node"))), (str(spec.get("input") or ""),) + tuple(inputs))
    for node in wf.values():
        if isinstance(node, dict) and node.get("class_type") in classes:
            got = literal(node, inputs)
            if got is not None:
                return got
    return None


def comfy_interrupt(prompt_id=None) -> None:
    """中斷生圖。給了 prompt_id 就只砍那一張。

    不給的話 Comfy 走的是全域中斷（後台會印 "Global interrupt (no prompt_id
    specified)"），砍掉的是它當下正在跑的任何東西。舊版一律送空的 {}，於是一張
    圖逾時或瀏覽器斷線之後補送的中斷，會落在使用者已經開始的下一張上 —— 畫面看
    起來就是「跑到一半自己停了」。
    """
    body = {"prompt_id": prompt_id} if prompt_id else {}
    api("POST", "/interrupt", body, timeout=8)


def wait_done(prompt_id: str, timeout: float = 600) -> dict:
    t0 = time.time()
    while time.time() - t0 < timeout:
        hist = api("GET", f"/history/{prompt_id}", timeout=30)
        if hist and prompt_id in hist:
            return hist[prompt_id]
        time.sleep(1.0)
    raise TimeoutError(prompt_id)


_VIEW_TYPES = {"output", "temp", "input"}


def comfy_view_query(filename: str, subfolder: str = "", type_: str = "output") -> str | None:
    if type_ not in _VIEW_TYPES:
        return None
    name = str(filename or "")
    if not name or name in {".", ".."} or "/" in name or "\\" in name:
        return None
    sub = str(subfolder or "").replace("\\", "/")
    if any(ord(c) < 0x20 or ord(c) == 0x7F for c in name + sub):
        return None
    parts = [p for p in sub.split("/") if p]
    if any(p in {".", ".."} for p in parts):
        return None
    return urllib.parse.urlencode({"filename": name, "subfolder": "/".join(parts), "type": type_})


def image_error_code(exc: BaseException) -> int:
    return 404 if getattr(exc, "code", None) == 404 else 502


# 成品網址上的內容指紋（h=）：原圖 sha1 的前 16 個字。
# 網址帶著它，就等於「這個網址永遠是這一張圖」—— 瀏覽器可以整年快取、重新整理時連問都不必問。
# ComfyUI 輸出資料夾清過、檔名重複時，指紋對不上，伺服器回 404，絕不拿別張圖頂替。
IMAGE_HASH_LEN = 16


def image_digest(raw: bytes) -> str:
    return hashlib.sha1(bytes(raw)).hexdigest()


# 上游 ETag 只用來確認檔案未變；對客戶端仍公開原圖內容雜湊。
# 不存 PNG，避免牆上數百張圖佔滿記憶體；換 Comfy 位址也不能沿用舊身分。
_IMAGE_VALIDATORS: dict[tuple[str, str], tuple[str, str]] = {}
_IMAGE_VALIDATORS_MAX = 1024
_IMAGE_VALIDATORS_LOCK = threading.Lock()


def comfy_image(q: str, *, require_body: bool = False, timeout: float = 60) -> tuple[bytes | None, str]:
    """每次確認上游；已知 ETag 未變時只回內容雜湊，需原檔時回完整 bytes。"""
    base = comfy_base()
    key = (base, q)
    with _IMAGE_VALIDATORS_LOCK:
        known = _IMAGE_VALIDATORS.get(key)
    for attempt in range(2):
        headers = {"Accept-Encoding": "identity"}
        if known and not require_body and attempt == 0:
            headers["If-None-Match"] = known[0]
        request = urllib.request.Request(base + "/view?" + q, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                raw = response.read()
                upstream_tag = response.headers.get("ETag", "")
                content_type = response.headers.get("Content-Type", "")
        except urllib.error.HTTPError as exc:
            if exc.code == 304:
                returned_tag = exc.headers.get("ETag", "")
                exc.close()
                if "If-None-Match" in headers and (not returned_tag or returned_tag == known[0]):
                    return None, known[1]
                # 非預期的 304 不足以證明身分；再問一次完整檔案。
                with _IMAGE_VALIDATORS_LOCK:
                    _IMAGE_VALIDATORS.pop(key, None)
                known = None
                continue
            if exc.code == 404:
                with _IMAGE_VALIDATORS_LOCK:
                    _IMAGE_VALIDATORS.pop(key, None)
            raise
        if not raw or "json" in content_type or raw[:1] in (b"{", b"["):
            raise ValueError("not an image")
        digest = image_digest(raw)
        with _IMAGE_VALIDATORS_LOCK:
            _IMAGE_VALIDATORS.pop(key, None)
            # 弱 ETag 只能保證語意相同，不能代替原檔 bytes 的內容指紋。
            if re.fullmatch(r'"[^"\r\n]*"', upstream_tag):
                _IMAGE_VALIDATORS[key] = (upstream_tag, digest)
                while len(_IMAGE_VALIDATORS) > _IMAGE_VALIDATORS_MAX:
                    _IMAGE_VALIDATORS.pop(next(iter(_IMAGE_VALIDATORS)))
        return raw, digest
    raise ValueError("unexpected upstream 304")


def inline_disposition(filename: str) -> str:
    """Content-Disposition 的值。HTTP 標頭只能放 Latin-1：中文、日文、emoji 檔名直接塞進去，
    Python 送標頭時就丟 UnicodeEncodeError（自訂工作流的輸出前綴取中文名就會碰到）。
    filename= 放 ASCII 的替代名，filename*= 放 UTF-8 百分比編碼的原名（瀏覽器優先用它）。"""
    name = str(filename or "")
    ascii_name = "".join(c if 32 <= ord(c) < 127 and c not in '"\\' else "_" for c in name) or "image"
    if ascii_name == name:
        return f'inline; filename="{ascii_name}"'
    return f"inline; filename=\"{ascii_name}\"; filename*=UTF-8''{urllib.parse.quote(name, safe='')}"


def valid_image_hash(h: str) -> bool:
    return 8 <= len(h) <= 40 and all(c in "0123456789abcdef" for c in h)


def image_matches(raw: bytes, want: str) -> bool:
    """這次真的拿到的圖，跟網址上的內容指紋（h=）對不對得上。沒帶指紋的舊網址不驗。

    顯示（/api/image）早就驗了；收藏、Hires、修臉以前只拿檔名去 ComfyUI 要圖 —— 輸出資料夾清過、
    檔名被重用時，會拿別張圖去收藏、放大、修臉，配方卻還掛著原本那張的（Codex 2026-10-13）。
    驗的是拿到手的這份 bytes，不是先問一次再重抓。"""
    return not want or image_digest(raw).startswith(want)


def image_cache_policy(want: str, digest: str) -> tuple[int, str]:
    """回 (狀態碼, Cache-Control)。

    沒帶指紋（舊的網址）：no-cache，每次回來問，ETag 是內容雜湊，內容一樣才回 304。
    帶了指紋而且對得上：整年快取 —— 內容一換，網址上的指紋就不一樣，不會拿到舊圖。
    帶了指紋但對不上：那個檔名現在是另一張圖了，回 404。
    """
    if not want:
        return 200, "private, no-cache"
    if not digest.startswith(want):
        return 404, "no-store"
    return 200, "private, max-age=31536000, immutable"


def with_content_hash(src: str) -> str:
    """成品網址加上內容指紋。拿不到圖（Comfy 忙、斷線）就照舊回原本的網址，不擋住出圖。"""
    if not src or not src.startswith("/api/image?") or "&h=" in src:
        return src
    try:
        raw = api("GET", "/view?" + src.split("?", 1)[1], timeout=30)
    except Exception:
        return src
    if not isinstance(raw, (bytes, bytearray)):
        return src
    return src + "&h=" + image_digest(raw)[:IMAGE_HASH_LEN]


# 成品轉成 webp 的快取。鑰匙是原圖的 sha1：同一張圖不管幾台裝置、幾個分頁來要都只轉一次。
# ComfyUI 轉一張 832×1216 約 0.1 秒，而且是在它自己的事件迴圈裡轉 —— 晾紙繩一次幾十張
# 全靠它現轉的話，正在跑的那張圖的進度回報會跟著卡。一張約 100 KB，留 200 張約 20 MB。
_WEBP_CACHE: dict[str, bytes] = {}
_WEBP_MAX = 200
_WEBP_LOCK = threading.Lock()
# 轉好的也存一份到硬碟（data/ 不進版控）：伺服器重開之後晾紙繩不必再請 ComfyUI 全部重轉一次。
# 檔名就是原圖的 sha1，內容不會變；超過上限就從最舊的刪（約 100 KB 一張，1500 張約 150 MB）。
WEBP_DIR = Path(os.environ.get("WEBP_CACHE_DIR") or ROOT / "data" / "webp-cache")
_WEBP_DISK_MAX = 1500
_WEBP_WRITES = {"n": 0}


def _webp_remember(digest: str, blob: bytes) -> None:
    with _WEBP_LOCK:
        _WEBP_CACHE[digest] = blob
        while len(_WEBP_CACHE) > _WEBP_MAX:
            _WEBP_CACHE.pop(next(iter(_WEBP_CACHE)))


def _webp_disk_put(digest: str, blob: bytes) -> None:
    try:
        WEBP_DIR.mkdir(parents=True, exist_ok=True)
        tmp = WEBP_DIR / f"{digest}.{os.getpid()}.{threading.get_ident()}.tmp"
        tmp.write_bytes(blob)
        os.replace(tmp, WEBP_DIR / f"{digest}.webp")
    except OSError:
        return
    _WEBP_WRITES["n"] += 1
    if _WEBP_WRITES["n"] % 50:
        return
    try:
        files = sorted(WEBP_DIR.glob("*.webp"), key=lambda f: f.stat().st_mtime)
        for f in files[: max(0, len(files) - _WEBP_DISK_MAX)]:
            f.unlink(missing_ok=True)
    except OSError:
        pass


def kept_webp_digest(want: str) -> str | None:
    """網址上的指紋（h=）→ 本機轉過的那張 webp 的完整 sha1。沒轉過、認不準是哪一張就回 None。"""
    if not want:
        return None
    with _WEBP_LOCK:
        hits = {d for d in _WEBP_CACHE if d.startswith(want)}
    try:
        hits.update(f.stem for f in WEBP_DIR.glob(want + "*.webp"))
    except OSError:
        pass
    return hits.pop() if len(hits) == 1 else None


# 剛確認過 ComfyUI 沒人接：接下來幾秒，成品小圖不再各自去連一次。Windows 連沒人聽的埠要 2 秒才回拒絕，
# 成品牆一次幾十張，會把整頁的連線卡住（牌組、日誌都在後面排隊）。只記「連不上」；有回話的（404、503）不算。
COMFY_REFUSED_SEC = 3.0
_COMFY_REFUSED = {"base": "", "t": -1e9}


def comfy_just_refused(base: str) -> bool:
    return _COMFY_REFUSED["base"] == base and time.monotonic() - _COMFY_REFUSED["t"] < COMFY_REFUSED_SEC


def note_comfy_refused(base: str, exc: BaseException) -> None:
    if isinstance(getattr(exc, "reason", None), (ConnectionRefusedError, TimeoutError)):
        _COMFY_REFUSED.update(base=base, t=time.monotonic())


def comfy_webp(q: str, digest: str) -> bytes | None:
    with _WEBP_LOCK:
        hit = _WEBP_CACHE.pop(digest, None)
        if hit is not None:
            _WEBP_CACHE[digest] = hit  # 放回最後面：最近用過的最晚被擠掉
            return hit
    try:
        blob = (WEBP_DIR / f"{digest}.webp").read_bytes()
    except OSError:
        blob = None
    if blob and blob[:4] == b"RIFF":
        _webp_remember(digest, blob)
        return blob
    try:
        blob = api("GET", f"/view?{q}&preview=" + urllib.parse.quote("webp;85"), timeout=60)
    except Exception:
        return None
    if not isinstance(blob, (bytes, bytearray)) or blob[:4] != b"RIFF":
        return None
    blob = bytes(blob)
    _webp_remember(digest, blob)
    _webp_disk_put(digest, blob)
    return blob


# ---------- LoRA／底模預覽的縮圖 ----------
# 預覽圖原檔常常是 832×1216 的 PNG（一張 1～6 MB），畫面上的卡片只有 170 px 寬：底模面板一打開就要抓
# 將近 20 MB，手機走 Tailscale 要等十幾秒。網址帶 w=（只收 480、960）就縮成那個寬度的 webp（約 30～120 KB）。
# 要 Pillow：第一次啟動的準備（setup_tasks 的 pillow）會幫忙裝；沒有的話照舊給原圖，不會壞。
# 縮好的存在 data/thumb-cache（鑰匙是原圖的 sha1＋寬度），伺服器重開也不必重縮。
THUMB_WIDTHS = (480, 960)
THUMB_DIR = Path(os.environ.get("THUMB_CACHE_DIR") or ROOT / "data" / "thumb-cache")
_THUMB_DISK_MAX = 3000
_THUMB_WRITES = {"n": 0}
# 一次只縮兩張：底模面板一開十幾張同時進來，全部一起解 5 MB 的 PNG 會吃滿 CPU、拖慢正在生圖的 ComfyUI。
_THUMB_GATE = threading.Semaphore(2)


def byte_range(header: str, size: int):
    """HTTP Range（只認一段 bytes=a-b、bytes=a-、bytes=-n）：回 (start, end)；沒有 Range 回 None；範圍不合法回 "bad"。"""
    m = re.fullmatch(r"\s*bytes=(\d*)-(\d*)\s*", header or "")
    if not m or (not m.group(1) and not m.group(2)):
        return None
    if size <= 0:
        return "bad"
    if m.group(1):
        start = int(m.group(1))
        end = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
    else:
        n = int(m.group(2))
        if n <= 0:
            return "bad"
        start, end = max(0, size - n), size - 1
    if start >= size or end < start:
        return "bad"
    return start, end


def thumb_width(qs: dict) -> int:
    try:
        w = int((qs.get("w") or ["0"])[0] or 0)
    except ValueError:
        return 0
    return w if w in THUMB_WIDTHS else 0


def _pil_image():
    """Pillow 裝了沒（每次都重新試：準備步驟裝好之後不必重開伺服器）。"""
    try:
        from PIL import Image  # noqa: PLC0415

        return Image
    except Exception:
        return None


def preview_thumb(raw: bytes, width: int) -> bytes | None:
    """原圖縮成 width 寬的 webp。不必縮（本來就小）、縮不了（沒 Pillow、壞圖）、縮了反而比較大：回 None。"""
    if not raw or width not in THUMB_WIDTHS:
        return None
    key = hashlib.sha1(raw).hexdigest()
    path = THUMB_DIR / f"{key}-{width}.webp"
    try:
        blob = path.read_bytes()
        if blob[:4] == b"RIFF":
            return blob
    except OSError:
        pass
    Image = _pil_image()
    if Image is None:
        return None
    import io  # noqa: PLC0415

    with _THUMB_GATE:
        try:
            with Image.open(io.BytesIO(raw)) as im:
                if getattr(im, "is_animated", False) or im.width <= width:
                    return None
                im.draft("RGB", (width, width * 4))  # JPEG 直接用縮小的解碼，快很多
                alpha = im.mode in ("RGBA", "LA", "PA") or (im.mode == "P" and "transparency" in im.info)
                pic = im.convert("RGBA" if alpha else "RGB")
                pic.thumbnail((width, width * 4), Image.LANCZOS)
                out = io.BytesIO()
                pic.save(out, "WEBP", quality=82, method=4)
        except Exception:
            return None
    blob = out.getvalue()
    if len(blob) >= len(raw):
        return None
    try:
        THUMB_DIR.mkdir(parents=True, exist_ok=True)
        tmp = THUMB_DIR / f"{key}-{width}.{os.getpid()}.{threading.get_ident()}.tmp"
        tmp.write_bytes(blob)
        os.replace(tmp, path)
        _THUMB_WRITES["n"] += 1
        if _THUMB_WRITES["n"] % 100 == 0:
            files = sorted(THUMB_DIR.glob("*.webp"), key=lambda f: f.stat().st_mtime)
            for f in files[: max(0, len(files) - _THUMB_DISK_MAX)]:
                f.unlink(missing_ok=True)
    except OSError:
        pass
    return blob


def first_image_src(history: dict, preferred_nodes=None) -> str | None:
    outputs = history.get("outputs") or {}
    node_ids = list(outputs)
    if preferred_nodes:
        preferred = {str(n) for n in preferred_nodes}
        node_ids = [nid for nid in node_ids if str(nid) in preferred]
    for nid in node_ids:
        node_out = outputs.get(nid) or {}
        for img in node_out.get("images") or []:
            q = comfy_view_query(
                img.get("filename") or "",
                img.get("subfolder") or "",
                img.get("type") or "output",
            )
            if q:
                return "/api/image?" + q
    return None


def recovered_image_src(entry: dict) -> str | None:
    """伺服器重開後從 ComfyUI history 找回成品：跟正常印完同一套挑法（gen_via_ws 的 image_output_nodes）。
    history 的 prompt 欄位裡就是當時送出去的工作流，從那裡認 SaveImage 節點；以前直接拿第一個有圖的節點，
    多輸出工作流會把排在前面的 PreviewImage（temp 中間圖）當成品放上牆（第五輪 Astra 找到）。
    認不出工作流時，output 的圖先於 temp 的。"""
    prompt = entry.get("prompt")
    wf = prompt[2] if isinstance(prompt, (list, tuple)) and len(prompt) > 2 and isinstance(prompt[2], dict) else None
    if wf:
        image = first_image_src(entry, workflows.image_output_nodes(wf))
        if image:
            return image
    outputs = entry.get("outputs") or {}
    for want_output in (True, False):
        for nid, node_out in outputs.items():
            imgs = [i for i in (node_out or {}).get("images") or [] if ((i.get("type") or "output") == "output") == want_output]
            if imgs:
                picked = first_image_src({"outputs": {nid: {"images": imgs}}})
                if picked:
                    return picked
    return None


def sse(event: str, data: dict) -> bytes:
    return (
        f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
    ).encode("utf-8")


def parse_comfy_binary(buf: bytes):
    if len(buf) < 8:
        return None
    event_type, image_type = struct.unpack(">II", buf[:8])
    if event_type != 1:
        return None
    mime = {1: "image/jpeg", 2: "image/png"}.get(image_type)
    if not mime:
        return None
    return mime, buf[8:]


def ws_frame(payload: bytes, opcode: int = 1) -> bytes:
    n = len(payload)
    head = bytes([0x80 | opcode])
    if n < 126:
        head += bytes([0x80 | n])
    elif n < 65536:
        head += bytes([0x80 | 126]) + struct.pack(">H", n)
    else:
        head += bytes([0x80 | 127]) + struct.pack(">Q", n)
    key = os.urandom(4)
    masked = bytes(b ^ key[i % 4] for i, b in enumerate(payload))
    return head + key + masked


def mask_ws(frame: bytes) -> tuple[int, bytes]:
    opcode = frame[0] & 0x0F
    masked = frame[1] & 0x80
    n = frame[1] & 0x7F
    i = 2
    if n == 126:
        n = struct.unpack(">H", frame[i : i + 2])[0]
        i += 2
    elif n == 127:
        n = struct.unpack(">Q", frame[i : i + 8])[0]
        i += 8
    if masked:
        key = frame[i : i + 4]
        i += 4
        data = bytes(frame[i + j] ^ key[j % 4] for j in range(n))
    else:
        data = frame[i : i + n]
    return opcode, data


# 一張 1024 預覽 JPEG 大概幾百 KB。上限只是防呆：幀頭被讀錯位的時候，長度欄位
# 會解出天文數字，沒有這道閘就會一路吞資料把記憶體吃光。
WS_FRAME_MAX = 64 * 1024 * 1024


class Ws:
    def __init__(self, sock: socket.socket, buf: bytes = b""):
        self.sock = sock
        self.buf = buf

    def _fill(self, n: int) -> None:
        """把 buf 補到至少 n bytes。中途丟例外時 buf 原封不動，收到的那些照樣留著。"""
        while len(self.buf) < n:
            chunk = self.sock.recv(max(4096, n - len(self.buf)))
            if not chunk:
                raise ConnectionError("ws closed")
            self.buf += chunk

    def recv(self) -> tuple[int, bytes]:
        # 整幀到齊才動 buf。舊版是一個 byte 一個 byte 從 buf 吃掉，socket.timeout
        # 只要落在幀中間（大張預覽會跨好幾個 TCP segment，取樣時卡兩秒很常見），
        # 已經吃掉的頭就永遠消失，之後每一幀都錯位解讀 —— 呼叫端接住逾時重來一次
        # 也救不回來。現在逾時丟出去 buf 還是完整的，下次進來從同一個邊界再解一次。
        self._fill(2)
        b0, b1 = self.buf[0], self.buf[1]
        n = b1 & 0x7F
        head = 2
        if n == 126:
            self._fill(4)
            n = struct.unpack(">H", self.buf[2:4])[0]
            head = 4
        elif n == 127:
            self._fill(10)
            n = struct.unpack(">Q", self.buf[2:10])[0]
            head = 10
        if n > WS_FRAME_MAX:
            raise ConnectionError(f"ws frame too big: {n}")
        masked = bool(b1 & 0x80)
        if masked:
            head += 4
        self._fill(head + n)
        frame, self.buf = self.buf[: head + n], self.buf[head + n :]
        data = frame[head:]
        if masked:
            key = frame[head - 4 : head]
            data = bytes(c ^ key[i % 4] for i, c in enumerate(data))
        return b0 & 0x0F, data

    def send(self, data: bytes, opcode: int = 1) -> None:
        self.sock.sendall(ws_frame(data, opcode))

    def close(self) -> None:
        try:
            self.send(b"", 8)
        except Exception:
            pass
        try:
            self.sock.close()
        except Exception:
            pass


def ws_connect(http_base: str, client_id: str, timeout: float = 30) -> Ws:
    u = urllib.parse.urlparse(http_base)
    host = u.hostname or "127.0.0.1"
    port = u.port or (443 if u.scheme == "https" else 80)
    base_path = (u.path or "").rstrip("/")
    path = base_path + "/ws?clientId=" + urllib.parse.quote(client_id)
    sock = socket.create_connection((host, port), timeout=timeout)
    if u.scheme == "https":
        sock = ssl.create_default_context().wrap_socket(sock, server_hostname=host)
    sock.settimeout(timeout)
    key = base64.b64encode(os.urandom(16)).decode("ascii")
    host_header = f"[{host}]" if ":" in host else host
    req = (
        f"GET {path} HTTP/1.1\r\n"
        f"Host: {host_header}:{port}\r\n"
        f"Upgrade: websocket\r\n"
        f"Connection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {key}\r\n"
        f"Sec-WebSocket-Version: 13\r\n"
        f"\r\n"
    )
    sock.sendall(req.encode("ascii"))
    buf = b""
    while b"\r\n\r\n" not in buf:
        chunk = sock.recv(4096)
        if not chunk:
            raise ConnectionError("ws handshake")
        buf += chunk
    head, rest = buf.split(b"\r\n\r\n", 1)
    if b" 101 " not in head.split(b"\r\n", 1)[0] and not head.startswith(b"HTTP/1.1 101"):
        raise ConnectionError(head.decode("latin1", "replace")[:200])
    return Ws(sock, rest)


def _job(
    seed: int,
    width: int,
    height: int,
    positive: str,
    image: str,
    ckpt: str | None = None,
    hires: dict | None = None,
) -> dict:
    out = {
        "ok": True,
        "image": with_content_hash(image),
        "seed": seed,
        "ckpt": ckpt or CKPT,
        "width": width,
        "height": height,
        "positive": positive,
    }
    if hires:
        out["hires"] = {"mode": hires.get("mode"), "scale": hires.get("scale")}
    return out


# 單張圖的上限。超過就報錯收工，免得 Comfy 卡住的時候無限抽整晚空轉。
GEN_TIMEOUT = float(cfg("comfy.genTimeoutSec", "COMFY_GEN_TIMEOUT", 600))
SLEEP_GAP = 30.0

# 預覽幀最短間隔（秒）。ComfyUI 每一步都送一張全尺寸預覽（1024² 的 JPEG 約 77 KB，
# 包成 base64 約 100 KB），25 步就是 2.5 MB —— 比成品原圖還大。本機無所謂，
# 從 Mac 走 Tailscale、手機走行動網路時，這 2.5 MB 會把進度和成品一起塞住。
# 0.6 秒一張：一張圖大約剩 8 幀（約 0.8 MB），看起來仍然是一路長出來的。0 = 每一步都送。
PREVIEW_MIN_GAP = float(cfg("comfy.previewGapSec", "COMFY_PREVIEW_GAP", 0.6))


def preview_due(last: float, now: float, gap: float = None) -> bool:
    """這一幀要不要送出去。第一幀一定送（last=0），之後至少隔 gap 秒。"""
    gap = PREVIEW_MIN_GAP if gap is None else gap
    return last <= 0 or gap <= 0 or now - last >= gap - 1e-6


class WsUnavailable(Exception):
    pass


# ---------- 生成中的預覽 ----------
# 預覽圖是 ComfyUI 自己透過 websocket 推過來的，要它啟動時開了預覽（--preview-method）才有。
# 可攜版、自己裝的通常在啟動檔寫了；ComfyUI Desktop 是它的程式代為啟動，預設沒開 —— 墨池上就一直沒有預覽。
# 新版 ComfyUI 可以每一張自己指定（送 /prompt 時 extra_data.preview_method，印完就回到原本的設定）：
# 啟動參數沒寫預覽方式時，就替這一張要 latent2rgb（最省、不吃顯存）；使用者自己設過（latent2rgb、taesd、auto），照他的。
# config.json 的 comfy.previewMethod 可以指定（none 就是不要預覽）。舊版 ComfyUI 不認得這個欄位，會直接略過，不會壞。
PREVIEW_METHODS = ("auto", "latent2rgb", "taesd", "none")
PREVIEW_METHOD = str(cfg("comfy.previewMethod", "COMFY_PREVIEW_METHOD", "") or "").strip().lower()
_PREVIEW_ARGV = {"base": None, "t": 0.0, "set": False}


def comfy_sets_preview(argv) -> bool:
    """ComfyUI 的啟動參數裡有沒有自己設預覽方式（--preview-method X，X 不是 none）。"""
    argv = [str(a) for a in (argv or [])]
    for i, a in enumerate(argv):
        if a == "--preview-method" and i + 1 < len(argv):
            return argv[i + 1].strip().lower() != "none"
        if a.startswith("--preview-method="):
            return a.split("=", 1)[1].strip().lower() != "none"
    return False


def preview_extra() -> dict:
    """送 /prompt 時要不要替這一張指定預覽方式（見上面）。ComfyUI 的啟動參數一分鐘問一次。"""
    if PREVIEW_METHOD in PREVIEW_METHODS:
        return {"preview_method": PREVIEW_METHOD}
    base = comfy_base()
    now = time.time()
    if _PREVIEW_ARGV["base"] != base or now - _PREVIEW_ARGV["t"] > 60:
        try:
            argv = (api("GET", "/system_stats", timeout=5) or {}).get("system", {}).get("argv") or []
            _PREVIEW_ARGV.update(base=base, t=now, set=comfy_sets_preview(argv))
        except Exception:
            _PREVIEW_ARGV.update(base=base, t=now, set=False)
    return {} if _PREVIEW_ARGV["set"] else {"preview_method": "latent2rgb"}


# ComfyUI 中途斷線（關掉、當掉、網路斷）時給人看的話。以前直接冒出「[WinError 10054] 遠端主機已強制關閉…」。
COMFY_GONE_TEXT = "ComfyUI 中途斷線（關掉或當掉了）：等燈號變綠再印一次"
COMFY_DELETED_TEXT = "這張在 ComfyUI 被刪掉了"
# 多久問一次 /queue（秒）。還在排隊的不算逾時；佇列和 history 都找不到這張，就是在 ComfyUI 那邊被刪掉了 ——
# 以前只能乾等到 GEN_TIMEOUT（600 秒）。
QUEUE_CHECK_EVERY = 10.0
# 斷線類的 Windows 錯誤碼（WSAE*）：10053 連線被本機中止、10054 被對方重設、10061 拒絕連線……
_NET_WINERRORS = {10050, 10051, 10052, 10053, 10054, 10057, 10058, 10061, 10064, 10065}


class ComfyFinished(RuntimeError):
    """ComfyUI 那邊已經結束這張（出錯、被中斷、做完卻沒圖、被刪掉）：不必再去佇列刪、也不必中斷。"""


def comfy_disconnected(exc: BaseException) -> bool:
    """這個例外是不是「跟 ComfyUI 的連線斷了」。逾時不算（Comfy 可能只是忙），ComfyUI 回了 4xx／5xx 也不算（它還活著）。"""
    if isinstance(exc, urllib.error.HTTPError):
        return False
    if isinstance(exc, urllib.error.URLError):
        reason = exc.reason
        return not isinstance(reason, TimeoutError)
    if isinstance(exc, TimeoutError):  # socket.timeout 也是它
        return False
    if isinstance(exc, ConnectionError):  # ConnectionResetError、ConnectionAbortedError、ConnectionRefusedError、RemoteDisconnected
        return True
    if isinstance(exc, OSError) and getattr(exc, "winerror", None) in _NET_WINERRORS:
        return True
    import http.client  # noqa: PLC0415

    return isinstance(exc, http.client.HTTPException)  # 回應讀到一半斷掉（IncompleteRead、BadStatusLine）


def comfy_queue_where(q, prompt_id: str) -> str | None:
    """GET /queue 的回應裡這張在哪："running"、"pending"；都不在回 None。看不懂的回應回 "?"（不能當成被刪掉）。"""
    if not isinstance(q, dict) or not isinstance(q.get("queue_running"), list) or not isinstance(q.get("queue_pending"), list):
        return "?"
    for key, where in (("queue_running", "running"), ("queue_pending", "pending")):
        for item in q[key]:
            if isinstance(item, (list, tuple)) and len(item) > 1 and item[1] == prompt_id:
                return where
    return None


def history_outcome(entry: dict, save_ids, hires: dict | None) -> str | None:
    """history 的一筆 → 成品網址。ComfyUI 記成出錯、或做完了卻沒有圖：丟 ComfyFinished 說原因。還沒做完回 None。

    完成通知（websocket）可能弄丟，history 裡的 status 才是準的 —— 以前 gen_via_ws 只找圖，
    出錯或沒產出的那張要乾等到逾時。gen_via_poll 一直是這樣判的，現在兩邊共用。"""
    try:
        image = finished_image(entry, save_ids, hires)
    except ComfyFinished:
        raise
    except RuntimeError as exc:  # 修臉沒找到臉：那張已經做完了
        raise ComfyFinished(str(exc)) from None
    if image:
        return image
    status = entry.get("status") or {}
    msgs = [m for m in status.get("messages") or [] if isinstance(m, (list, tuple)) and len(m) > 1]
    if status.get("status_str") == "error":
        err = next((m[1] for m in msgs if m[0] == "execution_error"), None)
        if not isinstance(err, dict) and any(m[0] == "execution_interrupted" for m in msgs):
            raise ComfyFinished("ComfyUI 中斷了這張")
        raise ComfyFinished(comfy_exec_error_text(err if isinstance(err, dict) else {}))
    if status.get("completed"):
        raise ComfyFinished("Comfy 沒有產出圖片")
    return None


_DROPPED: dict[str, float] = {}
_DROPPED_LOCK = threading.Lock()


def comfy_drop(prompt_id) -> None:
    """把這一張從 ComfyUI 拿掉：還在排隊的從佇列刪掉（/interrupt 只砍正在畫的），畫到一半的中斷。

    一定帶 prompt_id：全域中斷會砍掉 Comfy 當下在跑的任何東西（使用者已經開始的下一張也算）。
    沒有 prompt_id 就什麼都不做。同一張只送一次：gen_via_ws 收尾、GenJob 按停或沒人接回來、
    串流斷線，都可能輪到同一張，第二次以後是多餘的。"""
    if not prompt_id:
        return
    now = time.time()
    with _DROPPED_LOCK:
        for k, t in list(_DROPPED.items()):
            if now - t > 3600:
                del _DROPPED[k]
        if prompt_id in _DROPPED:
            return
        _DROPPED[prompt_id] = now
    reached = False
    try:
        api("POST", "/queue", {"delete": [prompt_id]}, timeout=8)
        reached = True
    except Exception:
        pass
    try:
        comfy_interrupt(prompt_id)
        reached = True
    except Exception:
        pass
    if not reached:
        # 兩個都沒送到（ComfyUI 一下子連不上）：不算拿掉過。下一個來收拾的（按停、沒人接回來）還會再送一次，
        # 不然 ComfyUI 回來之後照樣畫完這張、佔著 GPU。
        with _DROPPED_LOCK:
            if _DROPPED.get(prompt_id) == now:
                del _DROPPED[prompt_id]


def gen_via_ws(width: int, height: int, seed: int, positive: str, wf: dict, hires: dict | None = None):
    cid = uuid.uuid4().hex
    ckpt = workflows.ckpt_name_of(wf) or CKPT
    save_ids = set(workflows.image_output_nodes(wf))
    try:
        ws = ws_connect(comfy_base(), cid, timeout=20)
    except Exception as exc:
        raise WsUnavailable(str(exc)) from exc
    prompt_id = None
    # ComfyUI 那邊已經不必收拾這張了（印好、出錯、被中斷、被刪掉）。其他結束方式 —— 逾時、斷線、
    # 按停或沒人接回來時 GenJob 把這裡關掉 —— 都要在 finally 把它從佇列拿掉、中斷，不然 Comfy 照畫完，GPU 白跑。
    settled = False
    # POST /prompt 以前落在 try 外面：它一丟例外（Comfy 忙、顯存不夠、工作流被退件），
    # 剛開好的 websocket 就沒人關，跑一整晚會把 socket 和 Comfy 的 client 一起積爆。
    try:
        yield ("ping", {"stage": "connected"})
        extra = preview_extra()
        posted = api("POST", "/prompt", {"prompt": wf, "client_id": cid, **({"extra_data": extra} if extra else {})}, timeout=60)
        prompt_id = (posted or {}).get("prompt_id")
        if not prompt_id:
            raise RuntimeError(f"Comfy 沒有回 prompt_id：{posted!r}"[:200])
        yield ("ping", {"stage": "queued", "prompt_id": prompt_id})
        t0 = time.time()
        beat = t0
        last_pv = 0.0
        last_history = t0
        last_queue = t0
        # 逾時從這張真的開始畫才算（execution_start、第一格進度、/queue 說它在跑）。以前從送進佇列就算，
        # 排在後面的那張還沒開始畫就報「超過 600 秒沒有產出」，Comfy 照樣畫完。還在排隊的時候，
        # 從上一次在 /queue 看到它還在算起：問得到它在排隊就不會逾時。
        started_at = None
        seen_at = t0

        def completed_image():
            nonlocal last_history
            last_history = time.time()
            # 完成通知可能早於 history 可見，也可能在斷線時遺失。
            # 補查失敗只是暫時的連線問題，不賠掉仍可從 websocket 收到的成品。
            try:
                hist = prompt_api(prompt_id, f"/history/{prompt_id}")
            except (OSError, urllib.error.URLError):
                return None
            entry = hist.get(prompt_id) if isinstance(hist, dict) else None
            return history_outcome(entry, save_ids, hires) if isinstance(entry, dict) else None

        def check_queue():
            """在排隊的續命、在跑的記成開始畫；佇列和 history 都沒有這張，就是被刪掉了。印好了回成品網址。"""
            nonlocal last_queue, started_at, seen_at
            last_queue = time.time()
            try:
                where = comfy_queue_where(prompt_api(prompt_id, "/queue"), prompt_id)
            except (OSError, urllib.error.URLError, ValueError):
                return None  # 一下子問不到：下一輪再問
            if where in ("running", "pending"):
                seen_at = time.time()
                if where == "running" and started_at is None:
                    started_at = seen_at
                return None
            if where != "?":
                # 不在佇列：不是做完了（history 有）就是被刪掉了。先問佇列再問 history ——
                # ComfyUI 是在同一把鎖裡把它移出佇列、寫進 history 的，順序反過來才會誤判。
                try:
                    hist = prompt_api(prompt_id, f"/history/{prompt_id}")
                except (OSError, urllib.error.URLError, ValueError):
                    return None
                entry = hist.get(prompt_id) if isinstance(hist, dict) else None
                if not isinstance(entry, dict):
                    raise ComfyFinished(COMFY_DELETED_TEXT)
                image = history_outcome(entry, save_ids, hires)
                if not image:
                    raise ComfyFinished("Comfy 沒有產出圖片")
                return image
            return None

        while True:
            now = time.time()
            if now - (started_at if started_at is not None else seen_at) >= GEN_TIMEOUT:
                # 還沒開始畫：判逾時前再問一次佇列（GEN_TIMEOUT 設得比 QUEUE_CHECK_EVERY 短也一樣），還在排隊就續命。
                # 已經在畫的也先看一次畫好了沒（電腦剛睡醒、通知漏掉）。
                image = check_queue() if started_at is None else completed_image()
                if image:
                    settled = True
                    yield ("done", _job(seed, width, height, positive, image, ckpt, hires))
                    return
                if time.time() - (started_at if started_at is not None else seen_at) >= GEN_TIMEOUT:
                    raise TimeoutError(f"Comfy 超過 {GEN_TIMEOUT} 秒沒有產出（prompt {prompt_id}）")
            # 其他工作的廣播可能讓 recv 永遠不逾時；不能只在安靜時查完成紀錄。
            image = completed_image() if now - last_history >= 5 else None
            if not image and time.time() - last_queue >= QUEUE_CHECK_EVERY:
                image = check_queue()
            if image:
                settled = True
                yield ("done", _job(seed, width, height, positive, image, ckpt, hires))
                return
            # 忙碌的外來廣播也不能餓死心跳；前端看門狗與取消檢查靠它續行。
            now = time.time()
            if now - beat >= 5:
                beat = now
                yield ("ping", {"waited": round(now - t0, 1)})
            # 收一則最多等 2 秒：等了 30 秒以上是電腦睡著了，睡著的時間不算進逾時。
            waiting_from = time.time()
            try:
                ws.sock.settimeout(2.0)
                try:
                    op, data = ws.recv()
                finally:
                    napped = time.time() - waiting_from
                    if napped >= SLEEP_GAP:
                        seen_at += napped
                        if started_at is not None:
                            started_at += napped
            except socket.timeout:
                image = completed_image() if time.time() - last_history >= 2 else None
                if image:
                    settled = True
                    yield ("done", _job(seed, width, height, positive, image, ckpt, hires))
                    return
                # 心跳：載模型的時候 Comfy 可以安靜一分鐘以上。沒有這一下，前端分不出
                # 「還在載」和「伺服器這條執行緒卡死了」，寫也寫不出去的斷線也發現不了。
                now = time.time()
                if now - beat >= 5:
                    beat = now
                    yield ("ping", {"waited": round(now - t0, 1)})
                continue
            if op == 8:
                # 對面收線。先撈一次 history —— 圖可能已經存好了，只是收線比 executed 快。
                hist = prompt_api(prompt_id, f"/history/{prompt_id}", timeout=20)
                entry = hist.get(prompt_id) if isinstance(hist, dict) else None
                image = history_outcome(entry, save_ids, hires) if isinstance(entry, dict) else None
                if image:
                    settled = True
                    yield ("done", _job(seed, width, height, positive, image, ckpt, hires))
                    return
                raise ConnectionError("Comfy 關掉了 websocket")
            if op == 9:
                ws.send(data, 10)
                continue
            if op == 2:
                # 預覽只推給送這張的連線（client_id 每張都不一樣）：收到就是開始畫了。
                if started_at is None:
                    started_at = time.time()
                now = time.time()
                if not preview_due(last_pv, now):
                    continue
                last_pv = now
                parsed = parse_comfy_binary(data)
                if parsed:
                    mime, blob = parsed
                    b64 = base64.b64encode(blob).decode("ascii")
                    yield ("preview", {"image": f"data:{mime};base64,{b64}"})
                continue
            if op != 1:
                continue
            try:
                msg = json.loads(data.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                # 單一壞幀不值得賠掉整張圖：跳過，讓 history 輪詢去撿結果。
                continue
            typ = msg.get("type")
            d = msg.get("data") or {}
            if d.get("prompt_id") and d["prompt_id"] != prompt_id:
                continue
            if started_at is None and (typ == "progress" or (typ in ("execution_start", "execution_cached", "executing") and d.get("prompt_id") == prompt_id)):
                started_at = time.time()
            if typ == "progress":
                yield (
                    "progress",
                    {
                        "value": int(d.get("value") or 0),
                        "max": int(d.get("max") or STEPS),
                    },
                )
            elif typ == "execution_error":
                if d.get("prompt_id") and d.get("prompt_id") != prompt_id:
                    continue
                raise ComfyFinished(comfy_exec_error_text(d))
            elif typ == "execution_interrupted" and d.get("prompt_id") == prompt_id:
                # 這則是廣播給所有連線的：只認自己那張的 prompt_id，別張被中斷不關我的事。
                raise ComfyFinished("ComfyUI 中斷了這張")
            elif typ in ("execution_success", "executed"):
                nid = str(d.get("node") or "")
                if typ == "executed" and save_ids and nid not in save_ids:
                    continue
                image = completed_image()
                if image:
                    settled = True
                    yield ("done", _job(seed, width, height, positive, image, ckpt, hires))
                    return
    except ComfyFinished:
        settled = True
        raise
    except Exception as exc:
        if comfy_disconnected(exc):
            raise ConnectionError(COMFY_GONE_TEXT) from exc
        raise
    finally:
        ws.close()
        if not settled:
            comfy_drop(prompt_id)


# === 可以接回去的出圖工作 =====================================================
# 從別台裝置付印（Mac 走 Tailscale、手機）時，網路只要斷一下，舊流程就把 Comfy 正在畫的
# 那張中斷掉。網頁在請求上帶 `X-Gen-Resume: 1`（「我會接回來」）時改成：
#   - 出圖在自己的執行緒跑，事件記在 GenJob 裡（預覽只留最新一張）；
#   - 連線斷了先不砍：GEN_REATTACH_SEC 秒內用 GET /api/gen/attach?job= 接回來，從頭重播、接著收；
#   - 沒人接回來才照舊送 /interrupt（只砍自己那張）；
#   - POST /api/gen/cancel {job} 是明確的「停」：排隊中的從 Comfy 佇列刪掉，畫到一半的中斷。
# 沒帶這個 header 的房間，/api/gen 的行為一點都沒變（斷線就中斷）。
GEN_REATTACH_SEC = float(cfg("comfy.reattachSec", "GEN_REATTACH_SEC", 30))
# 印好的留多久給人接回去：離開墨池去翻作品冊時，那張照樣畫完（見 GEN_KEPT_SEC），回來才接得到。
GEN_KEEP_DONE_SEC = 1800.0
# 網站還有任何一頁開著（頂欄的生圖進度每幾秒問一次 /api/gen/active?keep=1），沒人接的那張也不砍。
# 背景分頁的計時器最慢一分鐘才跑一次，所以留兩分鐘。
GEN_KEPT_SEC = 120.0
_JOBS: dict[str, "GenJob"] = {}
_JOBS_LOCK = threading.Lock()


def active_jobs(keep: bool = False) -> list[dict]:
    """頂欄的生圖進度：還在排隊、畫到一半的，跟 GEN_KEEP_DONE_SEC 內印完的（按停的不算）。

    keep：問的那一頁還開著，替沒人接的那幾張續命 GEN_KEPT_SEC 秒（見 GenJob.abandoned）。
    """
    now = time.time()
    with _JOBS_LOCK:
        jobs = list(_JOBS.values())
    out = []
    for j in jobs:
        if j.cancelled or (j.finished and now - j.finished_at > GEN_KEEP_DONE_SEC):
            continue
        if keep and not j.finished:
            with j.cond:
                j.kept_until = now + GEN_KEPT_SEC
        state = ("error" if j.failed else "done") if j.finished else ("running" if j.started else "queued")
        out.append({
            "id": j.id,
            "origin": j.origin,
            "kind": j.kind,
            "face": j.face,
            "state": state,
            "progress": round(j.progress, 3),
            "createdAt": int(j.created_at * 1000),
            "finishedAt": int(j.finished_at * 1000) if j.finished else 0,
        })
    out.sort(key=lambda x: x["createdAt"])
    return out


_STATS_CACHE: dict = {"key": None, "value": None}
_FAV_CACHE: dict = {"key": None, "value": None}


def _recipes_stamp() -> tuple:
    try:
        st = Path(recipes.DATA_DIR).stat()
        n = sum(1 for _ in Path(recipes.DATA_DIR).glob("*.json"))
        return (st.st_mtime_ns, n)
    except OSError:
        return (0, 0)


def favorite_index() -> dict:
    """作品冊每一筆的 fav_key → {"id", "thumb"}（gen_log 用種子＋牌認收藏）。作品冊沒變就用上一次的。
    "_known" 放詞庫的牌（算 fav_key 時只看牌）。"""
    # 快取鍵和迴圈裡每一件的 fav_key 分開取名：以前同一個變數 key 在迴圈裡被蓋成最後一件的 fav_key、存進快取，
    # 下一次比對永遠不一樣 —— 卡冊每查一張牌的作品就把整本作品冊重讀一次（第五輪 Astra 找到）。
    cache_key = (_recipes_stamp(), card_usage.LEXICON_PATH.stat().st_mtime_ns if card_usage.LEXICON_PATH.exists() else 0)
    if _FAV_CACHE["key"] == cache_key and _FAV_CACHE["value"] is not None:
        return _FAV_CACHE["value"]
    known = card_usage._known_tags()
    index = gen_log.FavIndex()
    idx: dict = {"_known": known, "_src": index}
    for r in recipes.list_recipes():
        cards = [t for t in gen_log.tags_of(r.get("positive")) if t in known]
        ref = r.get("thumbnail") or r.get("image") or {}
        thumb = f"/api/recipes/files/{urllib.parse.quote(str(ref.get('file')))}" if isinstance(ref, dict) and ref.get("file") else None
        fav_key = gen_log.fav_key(r.get("seed"), cards)
        value = {"id": r.get("id"), "thumb": thumb}
        index.add(r, fav_key, value)
        if not (isinstance(r.get("image"), dict) and r["image"].get("src")):
            idx[fav_key] = value
    _FAV_CACHE.update(key=cache_key, value=idx)
    return idx


def genlog_stats() -> dict:
    """牌的戰績、模型成績單、成就用的統計。日誌、作品冊、詞庫都沒變就用上一次算好的
    （作品冊要把每一件的 JSON 讀一遍，卡冊每換一次排序都會問）。"""
    def stamp(path) -> tuple:
        try:
            st = Path(path).stat()
            return (st.st_mtime_ns, st.st_size)
        except OSError:
            return (0, 0)

    try:
        n_recipes = sum(1 for _ in Path(recipes.DATA_DIR).glob("*.json"))
    except OSError:
        n_recipes = 0
    key = (stamp(gen_log.LOG_PATH), stamp(recipes.DATA_DIR), n_recipes, stamp(card_usage.LEXICON_PATH))
    if _STATS_CACHE["key"] == key and _STATS_CACHE["value"] is not None:
        return _STATS_CACHE["value"]
    value = gen_log.stats(card_usage._known_tags(), recipes.list_recipes())
    _STATS_CACHE.update(key=key, value=value)
    return value


class GenJob:
    def __init__(self, events, payload: dict | None = None, jid: str | None = None):
        # 網頁自己取的編號（client_job_id）：送出去還沒拿到回應就按停，停也找得到這張。
        self.id = jid or uuid.uuid4().hex[:16]
        # 頂欄的生圖進度（GET /api/gen/active）：哪一頁送的、是不是 Hires、建立時間、畫到哪。
        src = payload if isinstance(payload, dict) else {}
        # mcp：AI 經 mcp/mochi-mcp.mjs 送的（頂欄寫「AI」，點了看作品冊的日誌）。ios：iPhone App 送的（頂欄寫「iPhone」，一樣看日誌）。
        self.origin = src.get("origin") if src.get("origin") in ("mochi", "fuse", "mcp", "ios") else ""
        self.kind = "hires" if src.get("hires") else "gen"
        # 修臉也走 Hires 的路（日誌裡 kind 一樣是 hires）；頂欄要分得出來才寫「修臉中」。
        self.face = isinstance(src.get("hires"), dict) and src["hires"].get("mode") == "face"
        self.created_at = time.time()
        self.progress = 0.0
        self.started = False
        self.failed = False
        self.kept_until = 0.0
        # 出圖日誌（gen_log.py）：做完時照這份配方記一行；第一格進度的時間用來算真的在畫多久。
        self.payload = src
        self.drawing_at: float | None = None
        self.cond = threading.Condition()
        self.log: list[tuple[str, dict]] = []  # 預覽以外的每一則；接回來的人從頭重播
        self.preview: tuple[int, dict] | None = None  # 預覽一張幾十 KB，只留最新的
        self.pv_seq = 0
        self.finished = False
        self.finished_at = 0.0
        self.prompt_id: str | None = None
        self.watchers = 0
        self.left_at = time.time()
        self.cancelled = False
        self._events = events

    def start(self) -> "GenJob":
        with _JOBS_LOCK:
            now = time.time()
            for jid, job in list(_JOBS.items()):
                if job.finished and now - job.finished_at > GEN_KEEP_DONE_SEC:
                    del _JOBS[jid]
            _JOBS[self.id] = self
        threading.Thread(target=self._run, name=f"gen-{self.id}", daemon=True).start()
        return self

    def push(self, event: str, data: dict) -> None:
        ended = False
        with self.cond:
            if self.finished:
                return
            # 按過停的工作：接下來不管 ComfyUI 回什麼錯（中斷、從佇列拿掉），都說「已取消」。
            # 以前別的裝置按停時，這邊收到的是「ComfyUI 中斷了這張」，網頁當成印壞了掛在牆上。
            if event == "error" and self.cancelled:
                data = {**(data if isinstance(data, dict) else {}), "error": "已取消", "code": "cancelled"}
            if isinstance(data, dict) and data.get("prompt_id"):
                self.prompt_id = data["prompt_id"]
            if event == "preview":
                self.pv_seq += 1
                self.preview = (self.pv_seq, data)
                self.started = True
            else:
                self.log.append((event, data))
            if event == "progress" and isinstance(data, dict):
                self.started = True
                if self.drawing_at is None:
                    self.drawing_at = time.time()
                try:
                    self.progress = max(0.0, min(1.0, float(data.get("value") or 0) / float(data.get("max") or 25)))
                except (TypeError, ValueError):
                    pass
            if event in ("done", "error"):
                self.finished = True
                self.finished_at = time.time()
                self.failed = event == "error"
                ended = not self.cancelled
            self.cond.notify_all()
        if ended:
            row = gen_log.entry_of(
                self.id,
                self.payload,
                event == "done",
                data,
                origin=self.origin,
                kind=self.kind,
                created_at=self.created_at,
                started_at=self.drawing_at,
                finished_at=self.finished_at,
            )
            src = self.payload if isinstance(self.payload, dict) else {}
            for key in ("sampler", "scheduler"):
                val = src.get(key)
                if isinstance(val, str) and val:
                    row[key] = val[:80]
            gen_log.record(row)
            if event == "done":
                schedule_output_prune()

    def abandoned(self) -> bool:
        with self.cond:
            now = time.time()
            return self.cancelled or (self.watchers == 0 and now - self.left_at > GEN_REATTACH_SEC and now > self.kept_until)

    def _run(self) -> None:
        gave_up = False
        try:
            # gen_via_ws 在等的時候每 5 秒有一則心跳，所以「沒人接回來」最慢 5 秒內會被發現。
            for event, data in self._events:
                self.push(event, data)
                if event in ("done", "error"):
                    return
                if self.abandoned():
                    gave_up = True
                    return
        except Exception as exc:
            self.push("error", {"error": str(exc)})
        finally:
            try:
                self._events.close()
            except Exception:
                pass
            if gave_up and self.prompt_id:
                # 按停的時候 prompt_id 可能還沒回來（cancel() 那時什麼都做不了）：在這裡補做。
                # 沒人接回來的也一樣要從佇列拿掉 —— /interrupt 只砍正在畫的，還在排隊的會被
                # Comfy 照樣畫完（沒人要的圖），後面每一張都被往後推。刪一個已經在畫的是無害的。
                # 上面關掉 _events 時 gen_via_ws 的 finally 多半已經送過了：comfy_drop 同一張只送一次。
                comfy_drop(self.prompt_id)
            if gave_up:
                self.push("error", {"error": "已取消" if self.cancelled else "連線斷了太久沒接回來，這張已經停掉"})
            self.push("error", {"error": "出圖流程中途結束"})  # 已經結束的不會再記

    def cancel(self) -> None:
        with self.cond:
            self.cancelled = True
            pid = self.prompt_id
            done = self.finished
        if done or not pid:
            return
        # 還在排隊的：從 Comfy 的佇列拿掉（/interrupt 只砍正在畫的那張）。畫到一半的：中斷。
        comfy_drop(pid)


def find_job(jid: str) -> "GenJob | None":
    with _JOBS_LOCK:
        return _JOBS.get(str(jid or ""))


# 網頁送印時自己帶一個工作編號（gen.js）。以前編號是伺服器建工作時才給：/api/gen 先問一次 ComfyUI
# （最久 8 秒）才建工作，這段時間按停，網頁手上沒有編號、什麼都送不出去，那張照樣畫完。
# 現在按停時這張還沒建起來，就記下這個編號；晚到的同編號送印直接拒絕。
_CLIENT_JOB_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
_EARLY_CANCELLED: dict[str, float] = {}
_EARLY_LOCK = threading.Lock()
EARLY_CANCEL_SEC = 120


def client_job_id(v) -> str | None:
    return v if isinstance(v, str) and _CLIENT_JOB_RE.match(v) else None


def cancel_job_id(jid) -> str:
    """按停：工作在就收掉（"cancelled"）；還沒建起來就記下編號（"early"）；編號不對（"missing"）。"""
    with _EARLY_LOCK:
        job = find_job(jid)
        if job is None:
            cid = client_job_id(jid)
            if not cid:
                return "missing"
            now = time.time()
            for k, t in list(_EARLY_CANCELLED.items()):
                if now - t > EARLY_CANCEL_SEC:
                    del _EARLY_CANCELLED[k]
            _EARLY_CANCELLED[cid] = now
            return "early"
    # 放開鎖才去連 ComfyUI：它沒回應時最久等 16 秒，拿著鎖的話下一張送印（open_gen_job）要一起等。
    job.cancel()
    return "cancelled"


def open_gen_job(payload: dict) -> "tuple[str, GenJob | None]":
    """送印建工作。回 ("new"／"again"／"cancelled", 工作)：同一個編號已經在跑（網頁沒收到回應又送一次）就接回那一張，不重畫。"""
    cid = client_job_id(payload.get("job"))
    clean = {k: v for k, v in payload.items() if k != "job"}
    with _EARLY_LOCK:
        if cid and time.time() - _EARLY_CANCELLED.get(cid, 0) < EARLY_CANCEL_SEC:
            return "cancelled", None
        old = find_job(cid) if cid else None
        if old is not None:
            return "again", old
        return "new", GenJob(gen_events(clean), clean, cid).start()


def recover_gen(job_id: str, prompt_id: str) -> dict:
    """伺服器重開過（工作只存在記憶體裡）、或離開太久工作已經收掉：網頁拿編號回來問這張後來怎麼了。

    先看出圖日誌（工作做完都會記一行，編號就是工作編號）；沒記到再問 ComfyUI 本身：
    history 有就是畫完了（或出錯了），還在佇列裡就是還在畫，網頁等一下再問。"""
    jid = str(job_id or "")[:64]
    if jid:
        for e in reversed(gen_log.all_items()):
            if e.get("t") == "mark" or e.get("id") != jid:
                continue
            if e.get("ok") and e.get("image"):
                return {"ok": True, "state": "done", "image": e["image"], "seed": e.get("seed")}
            return {"ok": True, "state": "failed", "error": e.get("error") or "Comfy 報錯"}
    pid = str(prompt_id or "")
    if not re.match(r"^[A-Za-z0-9-]{8,64}$", pid):
        return {"ok": True, "state": "gone"}
    try:
        hist = api("GET", f"/history/{pid}", timeout=8)
        entry = hist.get(pid) if isinstance(hist, dict) else None
        if isinstance(entry, dict):
            image = recovered_image_src(entry)
            if image:
                return {"ok": True, "state": "done", "image": image}
            try:
                history_outcome(entry, None, None)
            except ComfyFinished as exc:
                return {"ok": True, "state": "failed", "error": str(exc)}
        where = comfy_queue_where(api("GET", "/queue", timeout=8), pid)
    except Exception:
        return {"ok": True, "state": "unknown"}
    if where in ("running", "pending", "?"):
        return {"ok": True, "state": "pending", "where": where}
    return {"ok": True, "state": "gone"}


def gen_events(payload: dict):
    try:
        wf, meta = prepare_workflow(payload)
    except workflows.WorkflowError as exc:
        yield ("error", {"error": str(exc), "code": exc.code})
        return
    except (ValueError, TypeError) as exc:
        yield ("error", {"error": str(exc)})
        return
    seed, width, height, positive = meta["seed"], meta["width"], meta["height"], meta["positive"]
    yield ("queued", {"seed": seed, "width": width, "height": height})
    try:
        yield from gen_via_ws(width, height, seed, positive, wf, hires=meta.get("hires"))
        return
    except WsUnavailable:
        pass
    except Exception as exc:
        yield ("error", {"error": str(exc)})
        return
    try:
        # 已經組好的圖直接接著用：以前退回 gen(payload) 會整個再準備一次（Hires 再抓一次原圖、再上傳）。
        yield from gen_via_poll(width, height, seed, positive, wf, hires=meta.get("hires"))
    except Exception as exc:
        yield ("error", {"error": str(exc)})


POLL_EVERY = 2.0


def gen_via_poll(width: int, height: int, seed: int, positive: str, wf: dict, hires: dict | None = None):
    """WebSocket 連不上（代理擋掉、舊版 ComfyUI）時的退路，事件跟 gen_via_ws 一樣。

    以前這條是同步的 gen()：送出之後一路等到畫完才回話 —— prompt_id 沒交給 GenJob，按停
    刪不掉佇列、也中斷不了；中間沒有心跳，慢一點的圖被前端 90 秒的看門狗當成斷線；等待上限
    也寫死 600 秒，不管 comfy.genTimeoutSec（Codex 2026-10-13）。現在：送出就報 prompt_id，
    每 2 秒查一次完成、順便一則心跳（GenJob 每則事件都檢查有沒有按停），上限用 GEN_TIMEOUT。"""
    ckpt = workflows.ckpt_name_of(wf) or CKPT
    save_ids = set(workflows.image_output_nodes(wf))
    posted = api("POST", "/prompt", {"prompt": wf}, timeout=60)
    prompt_id = (posted or {}).get("prompt_id")
    if not prompt_id:
        raise RuntimeError(f"Comfy 沒有回 prompt_id：{posted!r}"[:200])
    # 跟 gen_via_ws 同一套：逾時從開始畫算（/queue 說它在跑），排隊中的不算；佇列和 history 都沒有就是被刪掉了；
    # 不是好好結束的（逾時、按停、沒人接回來），finally 把它從 Comfy 拿掉。
    settled = False
    try:
        yield ("ping", {"stage": "queued", "prompt_id": prompt_id})
        t0 = time.time()
        last_queue = t0
        started_at = None
        seen_at = t0
        while time.time() - (started_at if started_at is not None else seen_at) < GEN_TIMEOUT:
            try:
                hist = prompt_api(prompt_id, f"/history/{prompt_id}")
            except (OSError, urllib.error.URLError):
                hist = None  # 一下子連不上：下一輪再查
            entry = hist.get(prompt_id) if isinstance(hist, dict) else None
            if isinstance(entry, dict):
                image = history_outcome(entry, save_ids, hires)
                if image:
                    settled = True
                    yield ("done", _job(seed, width, height, positive, image, ckpt, hires))
                    return
            elif time.time() - last_queue >= QUEUE_CHECK_EVERY or (
                # 還沒開始畫、下一輪就要判逾時了：先問一次佇列，還在排隊就續命（GEN_TIMEOUT 比 QUEUE_CHECK_EVERY 短也一樣）。
                started_at is None and time.time() + POLL_EVERY - seen_at >= GEN_TIMEOUT
            ):
                last_queue = time.time()
                try:
                    where = comfy_queue_where(prompt_api(prompt_id, "/queue"), prompt_id)
                except (OSError, urllib.error.URLError, ValueError):
                    where = "?"
                if where in ("running", "pending"):
                    seen_at = time.time()
                    if where == "running" and started_at is None:
                        started_at = seen_at
                elif where is None and hist is not None:
                    # 剛才那次 history 還沒有、現在佇列也沒有：再問一次 history（可能剛好在這中間做完）。
                    try:
                        again = prompt_api(prompt_id, f"/history/{prompt_id}")
                    except (OSError, urllib.error.URLError):
                        again = None
                    if isinstance(again, dict) and not isinstance(again.get(prompt_id), dict):
                        raise ComfyFinished(COMFY_DELETED_TEXT)
            yield ("ping", {"waited": round(time.time() - t0, 1)})
            time.sleep(POLL_EVERY)
        raise TimeoutError(f"Comfy 超過 {GEN_TIMEOUT} 秒沒有產出（prompt {prompt_id}）")
    except ComfyFinished:
        settled = True
        raise
    finally:
        if not settled:
            comfy_drop(prompt_id)


def gen(payload: dict) -> dict:
    wf, meta = prepare_workflow(payload)
    seed, width, height, positive = meta["seed"], meta["width"], meta["height"], meta["positive"]
    prompt_id = api("POST", "/prompt", {"prompt": wf}, timeout=60)["prompt_id"]
    hist = wait_done(prompt_id, timeout=GEN_TIMEOUT)
    image = first_image_src(hist)
    if not image:
        raise RuntimeError("Comfy 沒有產出圖片")
    out = {
        "ok": True,
        "image": image,
        "seed": seed,
        "ckpt": workflows.ckpt_name_of(wf) or CKPT,
        "width": width,
        "height": height,
        "positive": positive,
    }
    if meta.get("hires"):
        out["hires"] = meta["hires"]
    return out


def _secrets_read(path: Path, label: str, tag: str):
    """讀 .secrets 底下的設定檔（file_lock.read_json：壞了用 .bak 換回、壞檔改名留著）。讀不到回 None，原因印在視窗上。"""
    try:
        with file_lock.locked(path):
            return file_lock.read_json(path, label=label)
    except file_lock.StoreCorrupt as exc:
        print(f"{tag} {exc}", flush=True)
    except (OSError, TimeoutError) as exc:
        print(f"{tag} 讀不到 {path.name}：{exc}", flush=True)
    return None


def _secrets_write(path: Path, body: dict) -> None:
    """安全寫入（暫存檔＋fsync＋換上＋.bak），正本和 .bak 都只給自己讀。呼叫者拿著 file_lock.locked(path)。"""
    file_lock.write_text(path, json.dumps(body, ensure_ascii=False, indent=2))
    for p in (path, file_lock.backup_path(path)):
        try:
            os.chmod(p, 0o600)
        except OSError:
            pass  # Windows 上沒什麼效果，靠 .gitignore 擋 git


# --- Telegram: 把成圖投到頻道 ---------------------------------------------
# token 只活在這支程式的記憶體和 .secrets/telegram.json 裡。/api/telegram/config
# 的 GET 只回末四碼，前端拿不到 token 本體。上傳跑在背景執行緒，抽圖不等它。

TG_API = str(cfg("telegram.api", "TELEGRAM_API", "https://api.telegram.org"))
# 跟 DISCORD_SECRETS_PATH 同理：沙箱、測試用 TELEGRAM_SECRETS_PATH 導去別的檔。不然沙箱讀到真的設定
# （自動送開著），用內建引擎試印的圖會投進使用者自己的頻道。
TG_SECRETS = Path(os.environ.get("TELEGRAM_SECRETS_PATH") or ROOT / ".secrets" / "telegram.json")
TG_CAPTION_MAX = 1024
TG_TEXT_MAX = 4096
TG_GAP = 1.0  # 頻道大約 20 則/分鐘，每則之間隔一秒
TG_RETRY_WAIT = 5.0
# 佇列上限。Telegram 連不上的時候每一張要等 60 秒才失敗，而無限抽十秒就出一張 ——
# 沒有上限就會一路積到記憶體爆掉，而且你按停之後它還要吐好幾個小時。
TG_QUEUE_MAX = int(cfg("telegram.queueMax", "", 200))

_tg_lock = threading.Lock()
_tg_queue: "queue.Queue[dict]" = queue.Queue()
_tg_worker: threading.Thread | None = None
_tg = {
    "token": "",
    "chatId": "",
    "enabled": False,
    "sent": 0,
    "failed": 0,
    "lastError": "",
}


_tg_save_lock = threading.Lock()


def tg_load() -> None:
    raw = _secrets_read(TG_SECRETS, "Telegram 設定", "telegram")
    if raw is None:
        return
    if not isinstance(raw, dict):
        print(f"telegram {TG_SECRETS.name} 看不懂（不是一個物件），當成沒設定", flush=True)
        return
    with _tg_lock:
        _tg["token"] = str(raw.get("token") or "")
        _tg["chatId"] = str(raw.get("chatId") or "")
        _tg["enabled"] = bool(raw.get("enabled"))


def tg_save() -> None:
    # 跟 dc_save 一樣：安全寫入，拿狀態和寫檔在同一把鎖裡。
    with _tg_save_lock, file_lock.locked(TG_SECRETS):
        with _tg_lock:
            body = {
                "token": _tg["token"],
                "chatId": _tg["chatId"],
                "enabled": _tg["enabled"],
            }
        _secrets_write(TG_SECRETS, body)


def tg_tail(token: str) -> str:
    t = str(token or "")
    return ("…" + t[-4:]) if len(t) >= 4 else ("…" if t else "")


def tg_scrub(text: str) -> str:
    """別讓 urllib 的例外把含 token 的 URL 帶回前端。"""
    out = str(text)
    with _tg_lock:
        token = _tg["token"]
    if token:
        out = out.replace(token, "***")
    return out


def tg_status() -> dict:
    with _tg_lock:
        return {
            "ok": True,
            "configured": bool(_tg["token"] and _tg["chatId"]),
            "tokenTail": tg_tail(_tg["token"]),
            "chatId": _tg["chatId"],
            "enabled": bool(_tg["enabled"]),
            "sent": _tg["sent"],
            "failed": _tg["failed"],
            "lastError": _tg["lastError"],
            "queued": _tg_queue.qsize(),
        }


def tg_caption(job: dict) -> tuple[str, str]:
    """回 (caption, 補發的文字)。caption 塞不下英文 POS 時，英文另發一則接在圖下面。"""
    head_bits = []
    if job.get("seed") is not None:
        head_bits.append(f"seed {job['seed']}")
    if job.get("width") and job.get("height"):
        head_bits.append(f"{job['width']}x{job['height']}")
    head = " · ".join(head_bits)
    zh = str(job.get("zh") or "").strip()
    en = str(job.get("en") or "").strip()

    full = "\n".join([p for p in (head, zh, en) if p])
    if len(full) <= TG_CAPTION_MAX:
        return full, ""

    short = "\n".join([p for p in (head, zh) if p])
    if len(short) > TG_CAPTION_MAX:
        short = short[: TG_CAPTION_MAX - 1] + "…"
    return short, en


def tg_multipart(fields: dict, filename: str, blob: bytes, mime: str,
                 field: str = "photo") -> tuple[bytes, str]:
    """Telegram 的檔案欄位叫 photo，Discord 要的是 files[0]，其餘完全一樣。"""
    boundary = "----paiziCase" + uuid.uuid4().hex
    sep = ("--" + boundary).encode("utf-8")
    out = bytearray()
    for key, val in fields.items():
        out += sep + b"\r\n"
        out += f'Content-Disposition: form-data; name="{key}"\r\n\r\n'.encode("utf-8")
        out += str(val).encode("utf-8") + b"\r\n"
    out += sep + b"\r\n"
    out += (
        f'Content-Disposition: form-data; name="{field}"; filename="{filename}"\r\n'
        f"Content-Type: {mime}\r\n\r\n"
    ).encode("utf-8")
    out += blob + b"\r\n"
    out += sep + b"--\r\n"
    return bytes(out), boundary


def tg_call(method: str, body: bytes, ctype: str, timeout: float = 60) -> dict:
    with _tg_lock:
        token = _tg["token"]
    if not token:
        raise RuntimeError("沒有 bot token")
    req = urllib.request.Request(
        f"{TG_API}/bot{token}/{method}",
        data=body,
        headers={"Content-Type": ctype},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return json.loads(res.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as exc:
        try:
            got = json.loads(exc.read().decode("utf-8") or "{}")
        except Exception:
            got = {}
        desc = got.get("description") or f"HTTP {exc.code}"
        err = RuntimeError(f"{exc.code} {desc}")
        err.tg_code = exc.code  # type: ignore[attr-defined]
        raise err from None
    except Exception as exc:
        raise RuntimeError(tg_scrub(str(exc))) from None


def tg_form(method: str, fields: dict, timeout: float = 30) -> dict:
    body = urllib.parse.urlencode(fields).encode("utf-8")
    return tg_call(method, body, "application/x-www-form-urlencoded", timeout)


def tg_send_text(text: str, reply_to: int | None = None) -> dict:
    with _tg_lock:
        chat = _tg["chatId"]
    fields = {"chat_id": chat, "text": text[:TG_TEXT_MAX], "disable_web_page_preview": "true"}
    if reply_to:
        fields["reply_to_message_id"] = str(reply_to)
        fields["allow_sending_without_reply"] = "true"
    return tg_form("sendMessage", fields)


def tg_send_photo(job: dict) -> None:
    q = comfy_view_query(
        job.get("filename") or "",
        job.get("subfolder") or "",
        job.get("type") or "output",
    )
    if not q:
        raise RuntimeError("bad image query")
    blob = api("GET", f"/view?{q}", timeout=60)
    if not isinstance(blob, (bytes, bytearray)):
        raise RuntimeError("Comfy 沒給圖")
    mime = "image/png"
    if blob[:3] == b"\xff\xd8\xff":
        mime = "image/jpeg"
    elif blob[:4] == b"RIFF":
        mime = "image/webp"
    caption, tail = tg_caption(job)
    with _tg_lock:
        chat = _tg["chatId"]
    body, boundary = tg_multipart(
        {"chat_id": chat, "caption": caption},
        str(job.get("filename") or "shot.png"),
        bytes(blob),
        mime,
    )
    got = tg_call("sendPhoto", body, f"multipart/form-data; boundary={boundary}")
    if tail:
        mid = ((got.get("result") or {}).get("message_id")) if isinstance(got, dict) else None
        for i in range(0, len(tail), TG_TEXT_MAX):
            tg_send_text(tail[i : i + TG_TEXT_MAX], mid)
            mid = None


def tg_pump() -> None:
    while True:
        job = _tg_queue.get()
        try:
            try:
                tg_send_photo(job)
            except RuntimeError as exc:
                if getattr(exc, "tg_code", None) == 429:
                    time.sleep(TG_RETRY_WAIT)
                    tg_send_photo(job)
                else:
                    raise
            with _tg_lock:
                _tg["sent"] += 1
                _tg["lastError"] = ""
        except Exception as exc:  # worker 絕不能死
            with _tg_lock:
                _tg["failed"] += 1
                _tg["lastError"] = tg_scrub(str(exc))[:300]
        finally:
            _tg_queue.task_done()
        time.sleep(TG_GAP)


def tg_start() -> None:
    global _tg_worker
    if _tg_worker and _tg_worker.is_alive():
        return
    _tg_worker = threading.Thread(target=tg_pump, name="telegram", daemon=True)
    _tg_worker.start()


def tg_enqueue(job: dict) -> dict:
    with _tg_lock:
        ready = bool(_tg["token"] and _tg["chatId"] and _tg["enabled"])
    if not ready:
        return {"ok": False, "error": "Telegram 還沒設定或沒開"}
    if not comfy_view_query(
        job.get("filename") or "", job.get("subfolder") or "", job.get("type") or "output"
    ):
        return {"ok": False, "error": "bad image query"}
    deep = _tg_queue.qsize()
    if deep >= TG_QUEUE_MAX:
        return {"ok": False, "error": f"Telegram 佇列塞住了（{deep} 張待送），這張不排"}
    tg_start()
    _tg_queue.put(job)
    return {"ok": True, "queued": _tg_queue.qsize()}


def tg_apply_config(payload: dict) -> dict:
    token = str(payload.get("token") or "").strip()
    chat = str(payload.get("chatId") or "").strip()
    with _tg_lock:
        if token:
            _tg["token"] = token
        _tg["chatId"] = chat
        if "enabled" in payload:
            _tg["enabled"] = bool(payload.get("enabled"))
    try:
        tg_save()
    except Exception as exc:
        return {"ok": False, "error": tg_scrub(str(exc))}
    return tg_status()


# ---------------------------------------------------------------- Discord
# 和 Telegram 同一套形狀：設定存在 .secrets/、背景 worker 一張一張送、佇列有上限、
# worker 絕不能死。差別只有三處：認證放 header 不放 URL、頻道 ID 在路徑上、
# 訊息上限 2000 字（Telegram 的 caption 是 1024）。
DC_API = str(cfg("discord.api", "DISCORD_API", "https://discord.com/api/v10"))
# 測試用 DISCORD_SECRETS_PATH 導去別的檔：存頻道會寫檔，不能蓋到使用者真正的設定。
DC_SECRETS = Path(os.environ.get("DISCORD_SECRETS_PATH") or ROOT / ".secrets" / "discord.json")
DC_CONTENT_MAX = 2000
# Discord embed 的上限（官方文件）：標題 256、說明 4096、單一欄位值 1024。
DC_TITLE_MAX = 256
DC_DESC_MAX = 4096
# 左側色條。跟介面的 --color-accent 同一個硃砂調；Hires 的放大圖用金色，一眼分得開。
DC_COLOR = 0xE0563C
DC_COLOR_HIRES = 0xD9A441
# 欄位（官方上限：一個欄位值 1024、作者名 256、頁尾 2048、一則訊息所有 embed 加起來 6000）。
DC_FIELD_MAX = 1024
DC_AUTHOR_MAX = 256
DC_FOOTER_MAX = 2048
DC_RATING_ZH = {"general": "全年齡", "sensitive": "敏感", "questionable": "情色", "explicit": "色情"}
# 中文標籤照詞庫的 section 分欄，順序就是畫面上的順序。查不到的（LoRA 觸發詞、手打的字）歸「其他」。
DC_SECTIONS = (
    ("subject", "人物"),
    ("feature", "外觀"),
    ("clothing", "服裝"),
    ("pose", "姿勢"),
    ("env", "場景"),
    ("quality", "畫質"),
)
DC_GAP = 1.0
DC_RETRY_WAIT = 5.0
# 5xx 和網路錯誤（Discord 一下子不舒服）再試幾次、每次隔多久（秒）。以前只有 429 重試一次，其他一次就算失敗。
# 重試排回佇列尾、到時間才拿出來送：送圖的執行緒不睡在那裡等，一個頻道在退避，別的頻道照送。
DC_RETRY_BACKOFF = (5.0, 20.0, 60.0)
# 429 照 Discord 給的 retry_after 等（同樣排回佇列尾），最多等這麼久。
DC_RETRY_AFTER_MAX = 120.0
# Discord 沒加成的伺服器，一則訊息的附件上限 10 MB（multipart 的其他欄位另外算）。
# 原圖超過這個就請 ComfyUI 轉一張同尺寸的 webp 再送；還是太大才放棄。
DC_FILE_MAX = int(9.5 * 1024 * 1024)
DC_TOO_BIG = "圖太大（超過 Discord 10MB 上限）"
DC_QUEUE_MAX = int(cfg("discord.queueMax", "", 200))
# Webhook 模式。Discord 的 webhook 不需要 bot：在頻道設定 → 整合 → 建立 Webhook
# 就拿得到一個網址，POST 上去就好，官方文件對那個端點的說法是
# "does not require authentication"。對「只是單向貼圖」的我們來說，它省掉建
# application、邀 bot 進伺服器、開開發者模式抓頻道 ID 那幾步；而且萬一外洩，
# 它能做的事只有「往那一個頻道貼文」，不像 bot token 是整包權限。
#
# 代價是**網址本身就是憑證**，所以一定要驗證它真的指向 Discord —— 使用者貼錯
# 一行的後果不是「送不出去」，是成圖被 POST 到別人的主機上。
DC_WEBHOOK_HOSTS = ("discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com")

_dc_lock = threading.Lock()
_dc_queue: "queue.Queue[dict]" = queue.Queue()
_dc_worker: threading.Thread | None = None
_dc = {
    "mode": "bot",
    "token": "",
    "channelId": "",
    "webhook": "",
    "enabled": False,
    # 精簡：只送第一個 embed（圖＋一行小字），不送分欄和英文。無限抽洗版時用。
    "compact": False,
    "sent": 0,
    "failed": 0,
    "lastError": "",
    # 「其他」那條連續失敗幾次（不存檔）、是不是自動暫停了（存檔）。跟分頻道一樣，連續 PAUSE_AFTER 次就暫停。
    "fails": 0,
    "otherPaused": False,
    # 分頻道（discord_routes.py）：每個頻道自己的 webhook 和條件。沒對到任何頻道的圖送上面那條（「其他」）。
    "routes": [],
}
# 每個頻道這次開伺服器以來的計數：sent、failed、lastError、fails（連續失敗）。不存檔。
_dc_rstat: "dict[str, dict]" = {}
# 等著重試的：[(什麼時候可以再送（time.time()）, 工作)]。送圖的執行緒每一輪把到時間的排回佇列尾。由 _dc_lock 保護。
_dc_later: "list[tuple[float, dict]]" = []
# 存設定檔整段（拿狀態 → 寫檔）在這把鎖裡：自動暫停（送圖的執行緒）和面板存檔可能同時寫。
_dc_save_lock = threading.Lock()


def dc_load() -> None:
    raw = _secrets_read(DC_SECRETS, "Discord 設定", "discord ")
    if raw is None:
        return
    if not isinstance(raw, dict):
        print(f"discord  {DC_SECRETS.name} 看不懂（不是一個物件），當成沒設定", flush=True)
        return
    with _dc_lock:
        _dc["token"] = str(raw.get("token") or "")
        _dc["channelId"] = str(raw.get("channelId") or "")
        _dc["webhook"] = str(raw.get("webhook") or "")
        # 舊的設定檔沒有 mode，那時只有 bot 一條路 —— 預設回 bot，現有設定照舊能用。
        mode = str(raw.get("mode") or "bot")
        _dc["mode"] = mode if mode in ("bot", "webhook") else "bot"
        _dc["enabled"] = bool(raw.get("enabled"))
        _dc["compact"] = bool(raw.get("compact"))
        _dc["otherPaused"] = bool(raw.get("otherPaused"))
        _dc["routes"] = discord_routes.load_routes(raw.get("routes"))


def dc_save() -> None:
    # 以前直接 write_text：寫到一半當掉就是半個檔，下次開機讀不懂、靜靜當成沒設定（webhook 全丟）。
    # 拿狀態和寫檔在同一把鎖裡，兩邊同時存時，後寫的一定是比較新的那份。
    with _dc_save_lock, file_lock.locked(DC_SECRETS):
        with _dc_lock:
            body = {
                "mode": _dc["mode"],
                "token": _dc["token"],
                "channelId": _dc["channelId"],
                "webhook": _dc["webhook"],
                "enabled": _dc["enabled"],
                "compact": _dc["compact"],
                "otherPaused": _dc["otherPaused"],
                "routes": [dict(r) for r in _dc["routes"]],
            }
        _secrets_write(DC_SECRETS, body)


def dc_scrub(text: str) -> str:
    """別讓例外訊息把憑證帶回前端。

    webhook 網址整條都是憑證（token 就在路徑最後一段），而且它會出現在
    urllib 的錯誤訊息裡，所以兩種模式都要遮。
    """
    out = str(text)
    with _dc_lock:
        token = _dc["token"]
        hooks = [_dc["webhook"], *(r["webhook"] for r in _dc["routes"])]
    if token:
        out = out.replace(token, "***")
    # 每個頻道的 webhook 也是憑證：哪一條出錯，訊息都不能把任何一條帶回網頁。
    for hook in hooks:
        if not hook:
            continue
        out = out.replace(hook, "***")
        tail = hook.rstrip("/").rsplit("/", 1)[-1]
        if len(tail) >= 8:
            out = out.replace(tail, "***")
    return out


def _dc_configured_locked() -> bool:
    """設定齊不齊 —— 兩種模式條件不同，所以只寫這一份。

    呼叫者必須已經持有 _dc_lock（它不是可重入鎖）。分成兩份寫過一次就出事：
    面板用模式判斷、佇列卻寫死 bot 的條件，於是 webhook 模式下面板顯示「已設定」，
    每一張圖卻被擋在佇列外，而且錯誤訊息還說「還沒設定」。
    """
    if _dc["mode"] == "webhook":
        return bool(_dc["webhook"])
    return bool(_dc["token"] and _dc["channelId"])


def _dc_can_send_locked() -> bool:
    """有沒有地方可以送：「其他」設好了（沒自動暫停），或至少有一個啟用、沒暫停的頻道。呼叫者持有 _dc_lock。"""
    return _dc_other_ok_locked() or any(r["enabled"] and not r["paused"] for r in _dc["routes"])


def _dc_other_ok_locked() -> bool:
    """「其他」那條現在能不能送：設好了、也沒有因為連續失敗自動暫停。呼叫者持有 _dc_lock。"""
    return _dc_configured_locked() and not _dc["otherPaused"]


def _dc_route_public(r: dict) -> dict:
    """給網頁看的頻道：網址只給末四碼，加上這次開伺服器以來的計數。"""
    st = _dc_rstat.get(r["id"], {})
    out = {k: v for k, v in r.items() if k != "webhook"}
    out.update({
        "webhookTail": tg_tail(r["webhook"]),
        "sent": st.get("sent", 0),
        "failed": st.get("failed", 0),
        "lastError": st.get("lastError", ""),
    })
    return out


def dc_status() -> dict:
    with _dc_lock:
        mode = _dc["mode"]
        configured = _dc_can_send_locked()
        return {
            "ok": True,
            "mode": mode,
            # configured：有地方可以送（網頁的 dcReady 看這個）；otherConfigured：「其他」那條設好了沒。
            "configured": configured,
            "otherConfigured": _dc_configured_locked(),
            # 「其他」連續送不出去、自動暫停了：面板上顯示，按「恢復」或重新存設定就解開。
            "otherPaused": bool(_dc["otherPaused"]),
            "routes": [_dc_route_public(r) for r in _dc["routes"]],
            "tokenTail": tg_tail(_dc["token"]),
            "webhookTail": tg_tail(_dc["webhook"]),
            "channelId": _dc["channelId"],
            "enabled": bool(_dc["enabled"]),
            "compact": bool(_dc["compact"]),
            "sent": _dc["sent"],
            "failed": _dc["failed"],
            "lastError": _dc["lastError"],
            # 排隊中包含等著重試的（retrying 是其中幾張）。
            "queued": _dc_queue.qsize() + len(_dc_later),
            "retrying": len(_dc_later),
        }


def dc_safe_filename(name: str) -> str:
    """embed 的 attachment:// 必須和上傳的檔名一字不差，先把奇怪字元濾掉。"""
    keep = "".join(c for c in str(name or "") if c.isalnum() or c in "._-")
    return keep[-100:] or "shot.png"


def dc_fence(text: str, limit: int) -> str:
    """包成 code block，並保證連圍籬一起不超過 limit。"""
    nl = chr(10)
    fence = "```"
    cost = len(fence) * 2 + 2  # 兩道圍籬加兩個換行
    room = max(0, limit - cost)
    body = text if len(text) <= room else text[: max(0, room - 1)] + "…"
    return fence + nl + body + nl + fence


_dc_lex: dict = {"mtime": None, "tags": {}, "zh": {}}


def dc_lexicon() -> "tuple[dict, dict]":
    """tag → (section, 中文)，和詞庫外的中文對照。檔案沒變就不重讀。"""
    path = SHARED / "lexicon.json"
    if not path.is_file():
        path = WEB / "lexicon.json"
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return {}, {}
    if _dc_lex["mtime"] != mtime:
        tags: dict = {}
        extra: dict = {}
        series: dict = {}
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            for item in data.get("tags") or []:
                if isinstance(item, dict) and item.get("tag"):
                    tags[str(item["tag"])] = (str(item.get("section") or ""), str(item.get("zh") or ""))
                    # 角色 → 系列：分頻道的「整個系列」條件用（discord_routes.series_in）。
                    if item.get("series"):
                        series[discord_routes.norm_tag(item["tag"])] = discord_routes.norm_tag(item["series"])
            for t in data.get("quality") or []:
                tags.setdefault(str(t), ("quality", ""))
            if isinstance(data.get("zh"), dict):
                extra = {str(k): str(v) for k, v in data["zh"].items()}
        except Exception:
            tags, extra, series = {}, {}, {}
        _dc_lex.update(mtime=mtime, tags=tags, zh=extra, series=series)
    return _dc_lex["tags"], _dc_lex["zh"]


def dc_series_of() -> dict:
    """角色 tag → 系列（詞庫裡角色牌的 series）。讀不到詞庫就是空的：系列條件只認提示詞裡直接寫的系列名。"""
    dc_lexicon()
    return _dc_lex.get("series") or {}


def dc_tag_of(part: str) -> str:
    """POS 裡的一段 → 標籤本身：去掉 (tag:1.2) 的權重、Comfy 的跳脫括號。"""
    t = str(part or "").strip()
    m = re.match(r"^\((.+):(\d+(?:\.\d+)?)\)$", t)
    if m:
        t = m.group(1).strip()
    return t.replace("\\(", "(").replace("\\)", ")")


def dc_groups(en: str) -> "list[tuple[str, list[str]]]":
    """英文 POS → [(欄名, [中文…])]，照 DC_SECTIONS 的順序，空的欄不出現。"""
    tags, extra = dc_lexicon()
    if not tags:
        return []
    buckets: dict = {sec: [] for sec, _ in DC_SECTIONS}
    other: list = []
    for part in str(en or "").split(","):
        tag = dc_tag_of(part)
        if not tag:
            continue
        sec, zh = tags.get(tag, ("", ""))
        label = zh or extra.get(tag) or tag
        (buckets[sec] if sec in buckets else other).append(label)
    out = [(name, buckets[sec]) for sec, name in DC_SECTIONS if buckets[sec]]
    if other:
        out.append(("其他", other))
    return out


def dc_clip(text: str, limit: int) -> str:
    text = str(text or "")
    return text if len(text) <= limit else text[: max(0, limit - 1)] + "…"


def dc_model_name(path: str) -> str:
    """底模、LoRA 只留檔名本身：資料夾和副檔名在 Discord 上只是雜訊。"""
    base = re.split(r"[\\/]", str(path or ""))[-1]
    return re.sub(r"\.(safetensors|ckpt|pt|pth|bin)$", "", base, flags=re.I)


def dc_footer(job: dict) -> str:
    bits = []
    if job.get("seed") is not None:
        bits.append(f"seed {job['seed']}")
    if job.get("width") and job.get("height"):
        bits.append(f"{job['width']}×{job['height']}")
    ckpt = dc_model_name(job.get("ckpt") or "")
    if ckpt:
        bits.append(ckpt)
    loras = []
    for lo in job.get("loras") or []:
        if not isinstance(lo, dict):
            continue
        name = dc_model_name(lo.get("file") or lo.get("name") or "")
        if not name:
            continue
        try:
            loras.append(f"{name} ×{float(lo.get('strength')):g}")
        except (TypeError, ValueError):
            loras.append(name)
    if loras:
        bits.append("LoRA " + "、".join(loras))
    return " · ".join(bits)


def dc_payload(job: dict, filename: str, compact: bool = False) -> dict:
    """一張成品的訊息：圖放第一個 embed，分欄和英文 POS 放第二個。

    Discord 把訊息本文排在 embed 上面、embed 裡的文字又排在圖上面，所以只要有字
    跟圖放在同一塊，圖就會被往下推。拆成兩個 embed（都不設 url，否則 Discord 會把
    它們併成相簿），第一塊只有一行來源、圖、一行小字頁尾，滑頻道時第一眼就是圖。
    """
    hires = str(job.get("hires") or "").strip()
    color = DC_COLOR_HIRES if hires else DC_COLOR
    head = [str(job.get("source") or "").strip() or "排字匣"]
    rating = DC_RATING_ZH.get(str(job.get("rating") or ""))
    if rating:
        head.append(rating)
    hero: dict = {
        "color": color,
        "author": {"name": dc_clip(" · ".join(head), DC_AUTHOR_MAX)},
        "image": {"url": f"attachment://{filename}"},
    }
    if hires:
        hero["title"] = dc_clip(hires, DC_TITLE_MAX)
    foot = dc_footer(job)
    if foot:
        hero["footer"] = {"text": dc_clip(foot, DC_FOOTER_MAX)}
    embeds = [hero]
    if compact:
        return {"embeds": embeds}

    detail: dict = {"color": color}
    en = str(job.get("en") or "").strip()
    groups = dc_groups(en)
    if groups:
        detail["fields"] = [
            {"name": name, "value": dc_clip("、".join(labels), DC_FIELD_MAX), "inline": True}
            for name, labels in groups
        ]
    else:
        # 詞庫讀不到：退回前端給的整串中文。
        zh = str(job.get("zh") or "").strip()
        if zh:
            detail["description"] = dc_clip(zh, DC_DESC_MAX)
    if en:
        # dc_fence 的兩道圍籬加換行佔 8 字。
        if len(en) + 8 <= DC_FIELD_MAX or "description" in detail:
            # 放在分欄最下面，複製時一整塊拿得到。
            detail.setdefault("fields", []).append(
                {"name": "英文提示詞", "value": dc_fence(en, DC_FIELD_MAX), "inline": False}
            )
        else:
            # 塞不進欄位：改放說明（4096 字），會排在分欄上面，但至少完整、可複製。
            detail["description"] = dc_fence(en, DC_DESC_MAX)
    if detail.get("fields") or detail.get("description"):
        embeds.append(detail)
    return {"embeds": embeds}


def dc_webhook_ok(url: str) -> str:
    """把使用者貼進來的 webhook 網址驗過再收。

    這裡寧可嚴格：網址就是憑證，貼錯一行的後果是成圖被 POST 到別人的主機，
    不是「送不出去」而已。所以只收 https、只收 Discord 的網域、路徑必須是
    /api/webhooks/<id>/<token>。回傳正規化後的網址（去掉查詢字串和結尾斜線）。
    """
    raw = str(url or "").strip()
    if not raw:
        return ""
    try:
        u = urllib.parse.urlsplit(raw)
    except ValueError:
        raise RuntimeError("webhook 網址看不懂") from None
    if u.scheme != "https":
        raise RuntimeError("webhook 網址必須是 https")
    if (u.hostname or "").lower() not in DC_WEBHOOK_HOSTS:
        raise RuntimeError(f"webhook 網址的網域不是 Discord：{u.hostname or '(空)'}")
    path = u.path.rstrip("/")
    if not path.startswith("/api/webhooks/"):
        raise RuntimeError("webhook 網址的路徑不是 /api/webhooks/…")
    bits = [x for x in path.split("/") if x]
    if len(bits) < 4 or not bits[2] or not bits[3]:
        raise RuntimeError("webhook 網址少了 id 或 token")
    return urllib.parse.urlunsplit((u.scheme, u.netloc, path, "", ""))


def dc_route(rid: str) -> "dict | None":
    with _dc_lock:
        return next((dict(r) for r in _dc["routes"] if r["id"] == rid), None)


def dc_endpoint(target: str = discord_routes.OTHER) -> "tuple[str, dict]":
    """要往哪送、要不要帶認證 —— 兩種模式只差這裡，其餘的組版與佇列完全共用。

    target：頻道 id，或 "other"（沒對到頻道的圖，走上面設定的那條 Webhook／Bot）。頻道一律是 webhook。
    """
    with _dc_lock:
        mode = _dc["mode"]
        token = _dc["token"]
        channel = _dc["channelId"]
        hook = _dc["webhook"]
    headers = {
        # Discord 會擋掉沒有 User-Agent 的請求。
        "User-Agent": "DanbooruTagMochi (https://github.com/bosen12/danbooru_tag_mochi, 1.0)",
    }
    if target != discord_routes.OTHER:
        route = dc_route(target)
        if not route:
            raise RuntimeError("這個頻道已經刪掉了")
        return route["webhook"], headers
    if mode == "webhook":
        if not hook:
            raise RuntimeError("沒有 webhook 網址")
        # webhook 不帶 Authorization：token 已經在網址裡，官方文件說這個端點
        # 不需要認證。多送一個 Authorization 反而會被 Discord 當成壞請求。
        return hook, headers
    if not token:
        raise RuntimeError("沒有 bot token")
    if not channel:
        raise RuntimeError("沒有頻道 ID")
    headers["Authorization"] = f"Bot {token}"
    return f"{DC_API}/channels/{urllib.parse.quote(channel)}/messages", headers


def dc_aborted(exc: BaseException) -> bool:
    """WinError 10053（連線被中止）：Discord 嫌檔案太大時常常不回 413，直接把上傳到一半的連線砍掉。"""
    inner = exc.reason if isinstance(exc, urllib.error.URLError) and not isinstance(exc, urllib.error.HTTPError) else exc
    return isinstance(inner, ConnectionAbortedError) or getattr(inner, "winerror", None) == 10053


def dc_call(body: bytes, ctype: str, timeout: float | None = None, target: str = discord_routes.OTHER) -> dict:
    url, headers = dc_endpoint(target)
    if timeout is None:
        # 以前一律等 60 秒：Discord 不回話的時候，一則文字也要卡住整條佇列一分鐘。
        # 改成照大小給：基本 15 秒，再照 256 KB/s 的上傳算（10 MB 的圖約 55 秒）。
        timeout = min(60.0, 15.0 + len(body) / (256 * 1024))
    req = urllib.request.Request(
        url,
        data=body,
        headers={**headers, "Content-Type": ctype},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return json.loads(res.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as exc:
        try:
            got = json.loads(exc.read().decode("utf-8") or "{}")
        except Exception:
            got = {}
        if not isinstance(got, dict):
            got = {}
        desc = got.get("message") or f"HTTP {exc.code}"
        err = RuntimeError(DC_TOO_BIG if exc.code == 413 else f"{exc.code} {desc}")
        err.dc_code = exc.code  # type: ignore[attr-defined]
        # 429 要等多久 Discord 自己會講，照它說的等，不要拿固定值猜。
        try:
            err.dc_retry = float(got.get("retry_after") or DC_RETRY_WAIT)  # type: ignore[attr-defined]
        except (TypeError, ValueError):
            err.dc_retry = DC_RETRY_WAIT  # type: ignore[attr-defined]
        raise err from None
    except Exception as exc:
        if dc_aborted(exc):
            raise RuntimeError(DC_TOO_BIG) from None
        err = RuntimeError(dc_scrub(str(exc)))
        # 連不上、被重設、逾時：網路的問題，等一下再試多半就好了（dc_retry_wait）。
        # 回應看不懂（ValueError）不算 —— Discord 多半已經收下了，再送一次會重複貼。
        err.dc_net = not isinstance(exc, ValueError)  # type: ignore[attr-defined]
        raise err from None


def dc_send_text(text: str, target: str = discord_routes.OTHER) -> dict:
    body = json.dumps({"content": text[:DC_CONTENT_MAX]}, ensure_ascii=False).encode("utf-8")
    return dc_call(body, "application/json", target=target)


def dc_fetch_image(job: dict) -> "tuple[bytes, str, str]":
    """跟 ComfyUI 拿圖：(圖, mime, 安全的檔名)。一張圖送好幾個頻道也只拿一次。"""
    q = comfy_view_query(
        job.get("filename") or "",
        job.get("subfolder") or "",
        job.get("type") or "output",
    )
    if not q:
        raise RuntimeError("bad image query")
    blob = api("GET", f"/view?{q}", timeout=60)
    if not isinstance(blob, (bytes, bytearray)):
        raise RuntimeError("Comfy 沒給圖")
    fname = dc_safe_filename(job.get("filename") or "shot.png")
    if len(blob) > DC_FILE_MAX:
        # 超過 Discord 的上限（大尺寸 Hires 的 PNG 很容易）：請 ComfyUI 轉一張同尺寸的 webp，
        # 作品冊的縮圖也是這一招（/view 的 preview=）。轉不出來、還是太大，才報太大。
        try:
            small = api("GET", f"/view?{q}&preview=" + urllib.parse.quote("webp;90"), timeout=60)
        except Exception:
            small = None
        if not isinstance(small, (bytes, bytearray)) or bytes(small[:4]) != b"RIFF" or len(small) > DC_FILE_MAX:
            raise RuntimeError(DC_TOO_BIG)
        stem = fname.rsplit(".", 1)[0] if "." in fname else fname
        return bytes(small), "image/webp", dc_safe_filename(stem + ".webp")
    mime = "image/png"
    if blob[:3] == b"\xff\xd8\xff":
        mime = "image/jpeg"
    elif blob[:4] == b"RIFF":
        mime = "image/webp"
    return bytes(blob), mime, fname


def dc_send_photo(job: dict, target: str = discord_routes.OTHER, image: "tuple[bytes, str, str] | None" = None) -> None:
    blob, mime, fname = image or dc_fetch_image(job)
    route = dc_route(target) if target != discord_routes.OTHER else None
    with _dc_lock:
        compact = bool(route["compact"]) if route else bool(_dc["compact"])
    payload = dc_payload(job, fname, compact)
    body, boundary = tg_multipart(
        {"payload_json": json.dumps(payload, ensure_ascii=False)},
        fname,
        blob,
        mime,
        field="files[0]",
    )
    dc_call(body, f"multipart/form-data; boundary={boundary}", target=target)


def _dc_note(target: str, err: str = "", streak: bool = True) -> None:
    """記一次送出結果。頻道（和「其他」那條）連續失敗 PAUSE_AFTER 次就自動暫停並存檔。

    streak=False：失敗不是那個頻道的錯（跟 ComfyUI 拿不到圖、圖太大），照記失敗，但不算進連續失敗。"""
    paused = False
    with _dc_lock:
        if target == discord_routes.OTHER:
            if err:
                _dc["failed"] += 1
                _dc["lastError"] = err
                if streak:
                    _dc["fails"] += 1
                    # 以前「其他」只記失敗不暫停：webhook 被刪掉之後，無限抽每一張都再撞一次。
                    if not _dc["otherPaused"] and _dc["fails"] >= discord_routes.PAUSE_AFTER:
                        _dc["otherPaused"] = True
                        paused = True
            else:
                _dc["sent"] += 1
                _dc["lastError"] = ""
                _dc["fails"] = 0
        else:
            st = _dc_rstat.setdefault(target, {"sent": 0, "failed": 0, "lastError": "", "fails": 0})
            if err:
                st["failed"] += 1
                st["lastError"] = err
                if streak:
                    st["fails"] += 1
                route = next((r for r in _dc["routes"] if r["id"] == target), None)
                if route and not route["paused"] and st["fails"] >= discord_routes.PAUSE_AFTER:
                    route["paused"] = True
                    paused = True
            else:
                st["sent"] += 1
                st["lastError"] = ""
                st["fails"] = 0
    if paused:
        try:
            dc_save()
        except Exception:
            pass


def _dc_note_retry(target: str, err: str, wait: float) -> None:
    """這次沒送出去、排了重試：只更新「最後錯誤」讓面板看得到，不算失敗（重試也失敗才算）。"""
    text = f"{err}（{wait:.0f} 秒後重試）"[:300]
    with _dc_lock:
        if target == discord_routes.OTHER:
            _dc["lastError"] = text
        else:
            _dc_rstat.setdefault(target, {"sent": 0, "failed": 0, "lastError": "", "fails": 0})["lastError"] = text


def dc_retry_wait(exc: BaseException, tries: int) -> "float | None":
    """這次失敗要不要再試、隔幾秒。None＝不試了：4xx（webhook 不對、沒權限）、圖太大、已經試了 DC_RETRY_BACKOFF 那麼多次。

    tries：這張對這個目標已經重試過幾次。"""
    if tries >= len(DC_RETRY_BACKOFF):
        return None
    code = getattr(exc, "dc_code", None)
    if code == 429:
        try:
            wait = float(getattr(exc, "dc_retry", DC_RETRY_WAIT))
        except (TypeError, ValueError):
            wait = DC_RETRY_WAIT
        return max(0.5, min(wait, DC_RETRY_AFTER_MAX))
    if (isinstance(code, int) and 500 <= code < 600) or getattr(exc, "dc_net", False):
        return DC_RETRY_BACKOFF[tries]
    return None


def dc_later(job: dict, wait: float) -> None:
    """排一張重試：wait 秒後才會被送圖的執行緒拿回佇列尾。"""
    with _dc_lock:
        _dc_later.append((time.time() + wait, job))


def dc_requeue_due(now: "float | None" = None) -> int:
    """把到時間的重試排回佇列尾。回傳排回幾張。"""
    now = time.time() if now is None else now
    with _dc_lock:
        due = [job for at, job in _dc_later if at <= now]
        _dc_later[:] = [(at, job) for at, job in _dc_later if at > now]
    for job in due:
        _dc_queue.put(job)
    return len(due)


def dc_deliver(job: dict) -> None:
    """佇列裡的一張圖：跟 ComfyUI 拿一次，依序送給它的每個目標（頻道或「其他」），每則隔 DC_GAP。

    5xx、網路錯誤、429：那幾個目標合成一張重試排回佇列尾（帶嘗試次數和下次可送的時間，見 dc_retry_wait），
    不在這裡睡著等 —— 一個頻道在退避，佇列裡別的圖、別的頻道照送。重試時再跟 ComfyUI 拿一次圖：
    不把幾 MB 的圖留在記憶體裡等。"""
    targets = job.get("_targets") or [discord_routes.OTHER]
    tries = int(job.get("_tries") or 0)
    try:
        image = dc_fetch_image(job)
    except Exception as exc:  # 拿不到圖：每個目標都記一次失敗（不是頻道的錯，不算連續失敗）
        err = dc_scrub(str(exc))[:300]
        for t in targets:
            _dc_note(t, err, streak=False)
        return
    again: "list[str]" = []
    wait_max = 0.0
    for i, target in enumerate(targets):
        if i:
            time.sleep(DC_GAP)
        try:
            dc_send_photo(job, target, image)
            _dc_note(target)
        except Exception as exc:  # 一個頻道送不出去，其他頻道照送
            err = dc_scrub(str(exc))[:300]
            wait = dc_retry_wait(exc, tries)
            if wait is None:
                # 圖太大是這張圖的問題，不是頻道壞了：不算進連續失敗（不然幾張大圖就把頻道暫停）。
                _dc_note(target, err, streak=str(exc) != DC_TOO_BIG)
            else:
                _dc_note_retry(target, err, wait)
                again.append(target)
                wait_max = max(wait_max, wait)
    if again:
        dc_later({**job, "_targets": again, "_tries": tries + 1}, wait_max)


def dc_pump() -> None:
    while True:
        dc_requeue_due()
        try:
            # 最多等半秒就回頭看一次有沒有到時間的重試。
            job = _dc_queue.get(timeout=0.5)
        except queue.Empty:
            continue
        try:
            dc_deliver(job)
        except Exception:  # worker 絕不能死
            pass
        finally:
            _dc_queue.task_done()
        time.sleep(DC_GAP)


def dc_start() -> None:
    global _dc_worker
    if _dc_worker and _dc_worker.is_alive():
        return
    _dc_worker = threading.Thread(target=dc_pump, name="discord", daemon=True)
    _dc_worker.start()


def dc_enqueue(job: dict) -> dict:
    with _dc_lock:
        ready = _dc_can_send_locked() and bool(_dc["enabled"])
    # code：網頁（dcSendCard）分得出「沒開」（該重讀狀態）、「沒對到頻道」（正常，不吵）和其他真的錯誤。
    if not ready:
        with _dc_lock:
            paused = _dc["otherPaused"] and _dc_configured_locked() and bool(_dc["enabled"])
        if paused:
            return {"ok": False, "error": "Discord 暫停了：連續送不出去（到 Discord 設定按「恢復」）", "code": "off"}
        return {"ok": False, "error": "Discord 還沒設定或沒開", "code": "off"}
    if not comfy_view_query(
        job.get("filename") or "", job.get("subfolder") or "", job.get("type") or "output"
    ):
        return {"ok": False, "error": "bad image query"}
    # 底線開頭的欄位是佇列自己用的（目標、嘗試次數），不收網頁送來的。
    job = {k: v for k, v in job.items() if not str(k).startswith("_")}
    with _dc_lock:
        routes = [dict(r) for r in _dc["routes"]]
        other_ok = _dc_other_ok_locked()
        later = len(_dc_later)
    # 照分級、角色、tag 分到頻道；一個都沒對到就送「其他」（discord_routes.py）。
    targets = discord_routes.targets_for(routes, str(job.get("en") or ""), str(job.get("rating") or ""), other_ok, dc_series_of())
    if not targets:
        return {"ok": False, "error": "沒有符合的頻道", "code": "nomatch"}
    deep = _dc_queue.qsize() + later
    if deep >= DC_QUEUE_MAX:
        return {"ok": False, "error": f"Discord 佇列塞住了（{deep} 張待送），這張不排", "code": "full"}
    dc_start()
    _dc_queue.put({**job, "_targets": targets})
    return {"ok": True, "queued": _dc_queue.qsize() + later, "targets": len(targets)}


def dc_apply_route(op: dict) -> dict:
    """頻道的新增／修改（save）、刪除（delete）、恢復（resume）。回傳 dc_status() 或 {ok: False, error}。"""
    kind = str((op or {}).get("op") or "")
    rid = str((op or {}).get("id") or "")
    if kind == "resume" and rid == discord_routes.OTHER:
        # 「其他」那條自動暫停之後，面板上的「恢復」。
        with _dc_lock:
            _dc["otherPaused"] = False
            _dc["fails"] = 0
        try:
            dc_save()
        except Exception as exc:
            return {"ok": False, "error": dc_scrub(str(exc))}
        return dc_status()
    with _dc_lock:
        routes = [dict(r) for r in _dc["routes"]]
    at = next((i for i, r in enumerate(routes) if r["id"] == rid), -1) if rid else -1
    if kind == "delete":
        if at < 0:
            return {"ok": False, "error": "找不到這個頻道"}
        routes.pop(at)
        _dc_rstat.pop(rid, None)
    elif kind == "resume":
        if at < 0:
            return {"ok": False, "error": "找不到這個頻道"}
        routes[at]["paused"] = False
        _dc_rstat.get(rid, {})["fails"] = 0
    elif kind == "save":
        if rid and at < 0:
            return {"ok": False, "error": "找不到這個頻道"}
        if at < 0 and len(routes) >= discord_routes.MAX_ROUTES:
            return {"ok": False, "error": f"頻道最多 {discord_routes.MAX_ROUTES} 個"}
        try:
            route = discord_routes.clean_route(op, routes[at] if at >= 0 else None, dc_webhook_ok)
        except ValueError as exc:
            return {"ok": False, "error": dc_scrub(str(exc))}
        if at >= 0:
            routes[at] = route
            _dc_rstat.get(route["id"], {})["fails"] = 0
        else:
            routes.append(route)
    else:
        return {"ok": False, "error": "看不懂要對頻道做什麼"}
    with _dc_lock:
        _dc["routes"] = routes
    try:
        dc_save()
    except Exception as exc:
        return {"ok": False, "error": dc_scrub(str(exc))}
    return dc_status()


def dc_apply_config(payload: dict) -> dict:
    if isinstance(payload.get("route"), dict):
        return dc_apply_route(payload["route"])
    token = str(payload.get("token") or "").strip()
    channel = str(payload.get("channelId") or "").strip()
    mode = str(payload.get("mode") or "").strip().lower()
    try:
        # 和 token 同一個規矩：留空＝沿用已存的，不是清掉。
        hook = dc_webhook_ok(payload.get("webhook"))
    except Exception as exc:
        return {"ok": False, "error": dc_scrub(str(exc))}
    with _dc_lock:
        if token:
            _dc["token"] = token
        _dc["channelId"] = channel
        if hook:
            _dc["webhook"] = hook
        if mode in ("bot", "webhook"):
            _dc["mode"] = mode
        if "enabled" in payload:
            _dc["enabled"] = bool(payload.get("enabled"))
        if "compact" in payload:
            _dc["compact"] = bool(payload.get("compact"))
        # 重新存一次設定（換了網址、開關自動送）就當作修好了：「其他」的自動暫停一起解開。
        _dc["otherPaused"] = False
        _dc["fails"] = 0
    try:
        dc_save()
    except Exception as exc:
        return {"ok": False, "error": dc_scrub(str(exc))}
    return dc_status()


HAND_HISTORY_BATCHES, HAND_HISTORY_TAGS = 100, 50
RATING_PICKS = ("general", "sensitive", "questionable", "explicit")


def complete_hand_history(payload: dict) -> list[list[str]] | None:
    """/api/complete 的 handHistory：避開重複（V7.3）的整手牌記憶，新到舊，最多 100 批、每批 50 張。
    AI 先、引擎先都用。開關關著網頁不送；沒送、或一張牌都沒有就回 None，不傳給 complete()，
    結果跟 V7.2 逐張相同。格式不對的批這裡先留成空批，complete() 會濾掉空批、後面的往前遞補
    （手牌記憶不分新舊、也已截在 100 批內，不影響結果）。跟 sceneHistory（30 批）各自獨立。"""
    raw = payload.get("handHistory")
    if not isinstance(raw, list):
        return None
    out = [[t for t in b[:HAND_HISTORY_TAGS] if isinstance(t, str) and 0 < len(t) <= 512] if isinstance(b, list) else []
           for b in raw[:HAND_HISTORY_BATCHES]]
    return out if any(out) else None


ODDS_HANDS, ODDS_RUNS, ODDS_ROUNDS = 4000, 12, 31  # 查機率一次最多補幾手、分幾組、連抽幾輪


# 從墨池按「補牌解析」帶過來的面板設定：網頁的欄位 → complete() 的參數。沒帶的照解析頁原本的預設。
REPLAY_FILL = {"era": "era", "section": "section", "style": "style", "quality": "quality",
               "keepMutex": "keep_mutex", "companions": "companions", "eraMix": "era_mix", "guard": "reroll_guard"}
REPLAY_CHOICES = {"section": ("all", "env", "clothing", "pose", "feature"), "style": ("base", "darkroom"), "quality": ("neutral", "top")}


def replay_fill(raw) -> dict | None:
    """面板設定（fill）轉成 complete() 的參數；格式不對回 None。"""
    if not isinstance(raw, dict) or set(raw) - {*REPLAY_FILL, "limit"}:
        return None
    for k, v in raw.items():
        if k == "limit":
            ok = type(v) is int and 1 <= v <= 50
        elif k in REPLAY_CHOICES:
            ok = v in REPLAY_CHOICES[k] if isinstance(v, str) else False
        elif k == "era":
            ok = isinstance(v, str) and 0 < len(v) <= 32
        else:
            ok = type(v) is bool
        if not ok:
            return None
    return {REPLAY_FILL.get(k, k): v for k, v in raw.items()}


def replay_memory(raw) -> dict | None:
    """從墨池帶過來的「最近抽過什麼」，三份都是新到舊，跟 /api/complete 的 avoid、sceneHistory、handHistory 一樣。格式不對回 None。"""
    if not isinstance(raw, dict) or set(raw) - {"avoid", "scenes", "hands"}:
        return None

    def cards(b, most):
        return isinstance(b, list) and len(b) <= most and all(isinstance(t, str) and 0 < len(t) <= 512 for t in b)

    out = {k: raw.get(k, []) for k in ("avoid", "scenes", "hands")}
    ok = cards(out["avoid"], 3 * HAND_HISTORY_TAGS) and all(
        isinstance(out[k], list) and len(out[k]) <= most and all(cards(b, HAND_HISTORY_TAGS) for b in out[k])
        for k, most in (("scenes", 30), ("hands", HAND_HISTORY_BATCHES)))
    return out if ok else None


HEAT_FLAG_CHOICES = ("activity", "tease", "flash", "sex")
HEAT_CAP_CHOICES = ("none", "activity", "tease", "flash", "sex", "unk", "mixed")


def _parse_heat_ortho(payload: dict) -> dict:
    """解析 V8 正交尺度條件（heatFlags / heatCap），未帶或格式不符時回空 dict（向下相容）。"""
    out = {}
    raw_f = payload.get("heatFlags")
    if isinstance(raw_f, list) and len(raw_f) <= 4 and all(isinstance(x, str) and x in HEAT_FLAG_CHOICES for x in raw_f):
        out["heat_flags"] = raw_f
    raw_c = payload.get("heatCap")
    if isinstance(raw_c, str) and raw_c in HEAT_CAP_CHOICES:
        out["heat_cap"] = raw_c
    return out


def replay_args(payload: dict) -> dict | None:
    """補牌解析（單手、連抽對照、查機率）共用的條件：種子、不抽的牌、分級、尺度、模式、面板設定、
    最近抽過的牌（memory）、真的會放幾張（count；其餘是備用的，不算也不記）。格式不對回 None。"""
    seed, exclude = payload.get("seed", 1234), payload.get("exclude", [])
    opts = {"mode": ("balanced", "safe", "context"), "rating": ("general", "sensitive", "questionable", "explicit", "free"),
            "heat": ("tease", "flash", "sex", "mixed")}
    args = {k: payload.get(k, choices[0]) for k, choices in opts.items()}
    if (not isinstance(exclude, list) or len(exclude) > 30000 or
            not all(isinstance(t, str) and len(t) <= 512 for t in exclude) or
            type(seed) is not int or not 0 <= seed <= 0xffffffff or
            any(args[k] not in choices for k, choices in opts.items()) or
            payload.get("pickedRating") not in (None, *RATING_PICKS)):
        return None
    if args["rating"] == "free" and payload.get("pickedRating"):
        args["picked_rating"] = payload["pickedRating"]
        if payload.get("pickedFull") is True:
            args["picked_full"] = True
    args.update(_parse_heat_ortho(payload))
    if "fill" in payload:
        args["fill"] = replay_fill(payload["fill"])
        if args["fill"] is None:
            return None
    if "need" in payload:  # 墨池只選了一種尺度時保證補進一張的那些牌（complete_level）
        args["need"] = payload["need"]
        if not isinstance(args["need"], list) or len(args["need"]) > 5000 or not all(isinstance(t, str) and 0 < len(t) <= 512 for t in args["need"]):
            return None
    if "memory" in payload:
        args["memory"] = replay_memory(payload["memory"])
        if args["memory"] is None:
            return None
    if "count" in payload:
        args["count"] = payload["count"]
        if type(args["count"]) is not int or not 1 <= args["count"] <= HAND_HISTORY_TAGS:
            return None
    return dict(args, seed=seed, exclude=exclude)


def replay_hand_ok(tags) -> bool:
    return isinstance(tags, list) and 0 < len(tags) <= 256 and all(isinstance(t, str) and 0 < len(t) <= 512 for t in tags)


def odds_request(payload: dict) -> dict | None:
    """查機率的請求：runs 是幾組要各自補很多手的牌（見 scripts/replay_odds.py）。格式不對、量太大回 None。"""
    args, runs = replay_args(payload), payload.get("runs")
    if args is None or not isinstance(runs, list) or not 0 < len(runs) <= ODDS_RUNS:
        return None
    clean, hands = [], 0
    for job in runs:
        if not isinstance(job, dict) or not replay_hand_ok(job.get("tags")) or type(job.get("avoid", True)) is not bool:
            return None
        rounds, chains, start = (job.get(k, d) for k, d in (("rounds", 1), ("chains", 1), ("from", 0)))
        if any(type(n) is not int for n in (rounds, chains, start)) or not (0 < rounds <= ODDS_ROUNDS and 0 <= chains and 0 <= start <= 100000):
            return None
        # resume：上次連抽到一半的 [第幾條, [抽好的每一手]]，從斷掉的那一輪接下去，不整條重抽。
        resume = job.get("resume", [])
        if not isinstance(resume, list) or len(resume) > 200 or not (chains or resume) or not all(
                isinstance(x, list) and len(x) == 2 and type(x[0]) is int and 0 <= x[0] <= 100000 and
                isinstance(x[1], list) and 0 < len(x[1]) < rounds and
                all(isinstance(b, list) and len(b) <= HAND_HISTORY_TAGS and all(isinstance(t, str) and 0 < len(t) <= 512 for t in b) for b in x[1])
                for x in resume):
            return None
        hands += rounds * chains + sum(rounds - len(x[1]) for x in resume)
        if hands > ODDS_HANDS:
            return None
        clean.append({"tags": job["tags"], "rounds": rounds, "chains": chains, "from": start, "avoid": job.get("avoid", True), **({"resume": resume} if resume else {})})
    return dict(args, runs=clean)


# 查機率用顯示卡打分（scripts/odds_gpu.py）：開一個小幫手，補牌的每一份都問它；連不上、變慢、壞掉，每一份自己退回 CPU。
# 墨池自己的 Python 沒有 PyTorch，小幫手借 ComfyUI 或內建引擎的。閒一陣子它自己會結束。
ODDS_GPU = str(cfg("odds.gpu", "ODDS_GPU", "auto")).strip().lower() not in ("0", "off", "false", "no")
ODDS_GPU_HANDS = 100         # 一次補這麼多手才開
ODDS_GPU_PARTS = 9           # 打分交給顯示卡時最多開幾份。2026-12-28 在 24 緒、5070 Ti 上補 800 手：CPU 18.5 秒；6 份 8.6、9 份 7.3、12 份 7.1 秒
ODDS_GPU_ROOM = 1500 << 20   # ComfyUI 開著時，顯存至少要剩這麼多（小幫手約占 0.4 GB）
ODDS_GPU_STATE = ROOT / "data" / "odds_gpu.json"  # 上次能用的 Python：下次 ComfyUI 沒開也找得到
_ODDS_GPU = {"proc": None, "address": "", "card": "", "bad": set(), "busy": False}  # card 有字才是開好了；bad：試過不能用的 Python
_ODDS_GPU_LOCK = threading.Lock()


def _odds_gpu_pythons() -> list[str]:
    """哪些 Python 可能有 PyTorch：上次能用的、內建引擎的、ComfyUI 的，最後是墨池自己的。"""
    try:
        last = json.loads(ODDS_GPU_STATE.read_text(encoding="utf-8"))["python"]
    except (OSError, ValueError, TypeError, KeyError):
        last = None
    # ComfyUI 在哪：開著就問它；沒開就看模型資料夾的設定（…/ComfyUI/models/checkpoints）
    roots = [comfy_root_dir(), *(p.parent for p in Path(_ckpt_dir or ".").parents if p.name.lower() == "models")]
    found = [last, (ENGINE.runtime() or {}).get("python"), ENGINE._saved().get("python"),
             *(p for root in roots if root for p in engine_host.python_candidates(root)), sys.executable]
    return list(dict.fromkeys(str(p) for p in found if isinstance(p, (str, Path)) and str(p) and Path(p).is_file()))


def _odds_gpu_start(address: str) -> None:
    """背景開小幫手：一個一個 Python 試，N 卡、A 卡都一樣，它真的打一批分、跟 CPU 對得上才算開好。"""
    try:
        for python in _odds_gpu_pythons():
            if python in _ODDS_GPU["bad"]:
                continue
            try:
                proc = subprocess.Popen([python, "-B", "-s", str(ROOT / "scripts" / "odds_gpu.py"), address], cwd=ROOT, stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            except OSError:
                _ODDS_GPU["bad"].add(python)
                continue
            _ODDS_GPU["proc"] = proc  # stdin 開著：墨池結束時會斷，它就跟著結束
            late = threading.Timer(120, proc.kill)
            late.start()
            try:
                card = json.loads(proc.stdout.readline())["name"]
            except (ValueError, KeyError, TypeError):
                proc.kill()
                if proc.wait() != 4:  # 4 是顯存不夠：等一下可能就夠了
                    _ODDS_GPU["bad"].add(python)
                continue
            finally:
                late.cancel()
            _ODDS_GPU["card"] = str(card)
            try:
                ODDS_GPU_STATE.parent.mkdir(parents=True, exist_ok=True)
                ODDS_GPU_STATE.write_text(json.dumps({"python": python}, ensure_ascii=False), encoding="utf-8")
            except OSError:
                pass  # 記不住就下次再找
            return
    finally:
        _ODDS_GPU["busy"] = False


def _odds_gpu_free() -> bool:
    """顯示卡現在有沒有空：ComfyUI（或內建引擎）正在畫、排著隊、顯存不夠，就不去搶。沒開的話沒有人在用。"""
    base = comfy_base()
    if not comfy_is_local(base):
        return True
    knock = engine_host._knock(base)
    if knock != "up":
        return knock == "refused"
    try:
        queue = api("GET", "/queue", timeout=2, base=base)
        if queue.get("queue_running") or queue.get("queue_pending"):
            return False
        card = (api("GET", "/system_stats", timeout=2, base=base).get("devices") or [{}])[0]
        # vram_free 把 ComfyUI 自己留著沒用的也算進去，那些別人拿不到
        return int(card.get("vram_free") or 0) - int(card.get("torch_vram_free") or 0) >= ODDS_GPU_ROOM
    except Exception:  # noqa: BLE001 —— 問不到就不去搶
        return False


def odds_gpu(hands: int) -> tuple[str, bool]:
    """這次查機率：(小幫手的名字, 開好了沒)。不用顯示卡時名字是空的。還沒開就在背景開，補牌先用 CPU，開好了自己會連上。"""
    if not ODDS_GPU or hands < ODDS_GPU_HANDS or not _odds_gpu_free():
        return "", False
    with _ODDS_GPU_LOCK:
        proc = _ODDS_GPU["proc"]
        if not _ODDS_GPU["busy"] and (proc is None or proc.poll() is not None):
            where = r"\\.\pipe" if os.name == "nt" else tempfile.gettempdir()
            _ODDS_GPU.update(card="", busy=True, address=os.path.join(where, "mochi-odds-" + secrets.token_hex(8)))
            threading.Thread(target=_odds_gpu_start, args=(_ODDS_GPU["address"],), name="odds-gpu", daemon=True).start()
        return _ODDS_GPU["address"], bool(_ODDS_GPU["card"])


def odds_lines(request: dict, gone):
    """開幾個行程一起補牌，誰先補完一手就先交出那一行（JSON 的 bytes，不含換行）；最後一行是 {"done": true} 或 {"error": …}。
    gone()：網頁關了或按了停止。離開時（包含中途不要了）一定把行程收掉。"""
    chains = sum(j["chains"] + len(j.get("resume") or []) for j in request["runs"])
    address, ready = odds_gpu(sum(j["rounds"] * j["chains"] + sum(j["rounds"] - len(done) for _c, done in j.get("resume") or []) for j in request["runs"]))
    cores = os.cpu_count() or 4
    # 用 CPU 打分時，開多了會搶記憶體、反而更慢；打分交給顯示卡就能多開。
    parts = min(max(1, min(ODDS_GPU_PARTS, cores // 2) if ready else min(6, cores // 4)), chains)
    request = dict(request, gpu=address) if address else request
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)
    lines: queue.Queue = queue.Queue()
    workers: list[subprocess.Popen] = []

    def read(proc):
        try:
            for line in proc.stdout:
                lines.put(line.strip())
        except (OSError, ValueError):
            pass
        lines.put(proc)

    def feed(proc, raw):
        try:
            with proc.stdin:
                proc.stdin.write(raw)
        except OSError:
            pass  # 還沒讀完就結束了：錯誤在下面看它的結束碼

    try:
        for part in range(parts):
            proc = subprocess.Popen([sys.executable, "-B", str(ROOT / "scripts" / "replay_odds.py")], cwd=ROOT, creationflags=flags,
                                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            workers.append(proc)
            threading.Thread(target=read, args=(proc,), daemon=True).start()
            threading.Thread(target=feed, args=(proc, json.dumps(dict(request, part=part, parts=parts)).encode("utf-8")), daemon=True).start()
        left, quiet = len(workers), 0
        while left:
            try:
                got = lines.get(timeout=1)
            except queue.Empty:
                quiet += 1
                if gone():
                    return
                if quiet >= 60:  # 一分鐘一手都沒補出來
                    yield b'{"error":"odds_failed"}'
                    return
                continue
            quiet = 0
            if not isinstance(got, bytes):  # 這個行程的輸出讀完了
                left -= 1
                if got.wait():
                    yield b'{"error":"no_model_input"}' if got.returncode == 3 else b'{"error":"odds_failed"}'
                    return
            elif got == b'{"gpu":true}':
                yield json.dumps({"gpu": _ODDS_GPU["card"]}, ensure_ascii=False).encode("utf-8")
            elif got:
                yield got
        yield b'{"done":true}'
    except OSError:
        yield b'{"error":"odds_failed"}'
    finally:
        for proc in workers:
            if proc.poll() is None:
                proc.kill()
        for proc in workers:
            proc.wait()


# 這次開伺服器的編號（每次啟動都換）：網頁的開場動畫照它判斷「這次啟動播過沒有」。
BOOT_ID = secrets.token_hex(6)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        # Windows Console 的 QuickEdit／文字選取會阻塞同步 WriteConsole。
        # BaseHTTPRequestHandler 又會在送 response headers 前記 access log，於是只要
        # 黑窗被選到，每個新請求都卡在這裡，連重新整理 HTML 都載不回來。一般 access
        # log 沒有診斷價值；真正未處理的例外仍由 socketserver 印出 traceback。
        return

    def handle_one_request(self) -> None:
        try:
            super().handle_one_request()
        except (ConnectionError, TimeoutError):
            # 瀏覽器取消還沒載完的圖是常態：八格牆換格、按停、關分頁都會。
            # 不擋的話 socketserver 會為每一次噴一整篇 traceback，跑一整晚就把
            # 真正該看的錯誤淹掉了。
            self.close_connection = True

    def _json(self, code: int, obj: dict, extra=None, *, cache_control="no-store", conditional=False) -> None:
        blob = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        if conditional:
            # The validator covers the complete JSON representation, regardless of transfer encoding.
            etag = f'W/"{hashlib.sha1(blob).hexdigest()}"'
            if self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", cache_control)
                self.send_header("Vary", "Accept-Encoding")
                self.end_headers()
                return
        # 跟靜態檔同一條規則：過 1 KB、客戶端收 gzip、壓完真的比較小才壓。
        # /api/loras 518 KB → 96 KB，手機開 LoRA 選單等的就是這一包。
        packed = None
        if len(blob) > 1024 and "gzip" in (self.headers.get("Accept-Encoding") or ""):
            packed = gzip.compress(blob, 5)
            if len(packed) >= len(blob):
                packed = None
        if packed is not None:
            blob = packed
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(blob)))
        self.send_header("Cache-Control", cache_control)
        if conditional:
            self.send_header("ETag", etag)
            self.send_header("Vary", "Accept-Encoding")
        if packed is not None:
            self.send_header("Content-Encoding", "gzip")
            if not conditional:
                self.send_header("Vary", "Accept-Encoding")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        # HEAD 只給標頭：主體寫出去會留在持續連線上，下一個回應就解析錯位。
        if getattr(self, "command", "GET") != "HEAD":
            self.wfile.write(blob)

    def _bytes(self, code: int, body: bytes, mime: str, extra=None) -> None:
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _serve_loras(self) -> None:
        data = lora_scan.list_loras()
        if data.get("manager"):
            data = {**data, "manager": manager_url_for(self.headers.get("Host") or "", "/loras")}
        self._json(200, data, cache_control="private, no-cache", conditional=True)

    def _serve_checkpoints(self) -> None:
        try:
            items, source = checkpoints_for_ui()
        except Exception:
            items, source = list_ckpts(), "local"
        self._json(
            200,
            {
                "ok": True,
                "dir": str(CKPT_DIR) if CKPT_DIR else "",
                "source": source,
                "current": resolve_ckpt(None, items),
                "items": items,
                # ComfyUI 有 LoRA Manager：畫面上「用 LoRA Manager 管理」連到它的 checkpoint 頁。
                "manager": manager_url_for(self.headers.get("Host") or "", "/checkpoints") if _LM_CKPT["ok"] else "",
            },
        )

    def _serve_models(self) -> None:
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        kind = ((qs.get("kind") or ["checkpoints"])[0] or "checkpoints").strip()
        try:
            names = models_from_comfy(kind)
            self._json(200, {"ok": True, "kind": kind, "items": names, "count": len(names)})
        except Exception as exc:
            self._json(502, {"ok": False, "kind": kind, "error": str(exc), "items": [], "count": 0})

    def _serve_comfy_config(self) -> None:
        env = os.environ.get("COMFY_API", "").strip()
        self._json(
            200,
            {
                "ok": True,
                "api": comfy_base(),
                "saved": workflows.saved_comfy_api(),
                "fromEnv": bool(env),
                "default": workflows.DEFAULT_COMFY_API,
            },
        )

    def _apply_comfy_config(self, payload: dict) -> None:
        try:
            if (payload or {}).get("auto") is True:
                # 畫面上的「自動找」：清掉記住的網址，回到 8188／8000 自動偵測。
                workflows.clear_comfy_api()
                saved = ""
            else:
                saved = workflows.set_comfy_api((payload or {}).get("api"))
        except workflows.WorkflowError as exc:
            self._json(400, {"ok": False, "error": str(exc), "code": exc.code})
            return
        _PING["val"] = None
        _MODEL_CACHE["t"] = 0
        _MODEL_CACHE["data"] = {}
        lora_scan.reset_cache()
        env = os.environ.get("COMFY_API", "").strip()
        self._json(
            200,
            {
                "ok": True,
                "api": comfy_base(),
                "saved": saved,
                "fromEnv": bool(env),
                "note": "目前被環境變數 COMFY_API 鎖定，畫面存的值下次沒設環境變數才會生效。" if env else "",
            },
        )

    def _workflow_pid(self, path: str):
        prefix = "/api/workflows/"
        if not path.startswith(prefix):
            return None
        rest = path[len(prefix) :].strip("/")
        if not rest or "/" in rest or rest in {".", ".."}:
            return None
        return urllib.parse.unquote(rest)

    def _serve_workflow_get(self, path: str) -> None:
        if path == "/api/workflows":
            self._json(200, {"ok": True, "items": workflows.list_profiles()})
            return
        pid = self._workflow_pid(path)
        if not pid:
            self._json(404, {"ok": False, "error": "not found"})
            return
        prof = workflows.get_profile(pid)
        if prof is None:
            self._json(404, {"ok": False, "error": "找不到這個 workflow profile。", "code": "missing_profile"})
            return
        self._json(200, workflows.profile_view(prof))

    def _serve_workflow_save(self, payload: dict) -> None:
        name = str((payload or {}).get("name") or "").strip() or "Workflow"
        wf = (payload or {}).get("workflow")
        mapping = (payload or {}).get("mapping")
        try:
            prof = workflows.save_profile(name, wf, mapping)
        except workflows.WorkflowError as exc:
            self._json(400, {"ok": False, "error": str(exc), "code": exc.code})
            return
        loaded = workflows.get_profile(prof["id"])
        self._json(200, workflows.profile_view(loaded or prof))

    def _serve_workflow_put(self, pid: str, payload: dict) -> None:
        try:
            if "mapping" in (payload or {}):
                workflows.update_mapping(pid, payload.get("mapping"))
            if payload.get("name"):
                prof = workflows.get_profile(pid)
                if prof is None:
                    raise workflows.WorkflowError("找不到這個 workflow profile。", "missing_profile")
                workflows.save_profile(str(payload.get("name")), prof["workflow"], payload.get("mapping") or prof["mapping"], pid=pid)
            loaded = workflows.get_profile(pid)
            if loaded is None:
                raise workflows.WorkflowError("找不到這個 workflow profile。", "missing_profile")
        except workflows.WorkflowError as exc:
            self._json(400, {"ok": False, "error": str(exc), "code": exc.code})
            return
        self._json(200, workflows.profile_view(loaded))

    def _recipe_pid(self, path: str):
        prefix = "/api/recipes/"
        if not path.startswith(prefix):
            return None
        rest = path[len(prefix) :].strip("/")
        if not rest or rest in {"export", "import"}:
            return None
        if rest.startswith("files/"):
            return None
        if "/image" in rest:
            return urllib.parse.unquote(rest.split("/image", 1)[0])
        if "/" in rest or rest in {".", ".."}:
            return None
        return urllib.parse.unquote(rest)

    def _recipe_missing(self, rec: dict) -> dict:
        miss = {"checkpoint": False, "loras": [], "workflow": False}
        ckpt = str(rec.get("checkpoint") or "").replace("/", "\\")
        names = set()
        try:
            items, _ = checkpoints_for_ui()
            for it in items:
                names.add(str(it.get("ckpt_name") or "").replace("/", "\\"))
                names.add(str(it.get("file") or ""))
        except Exception:
            names = set()
        if ckpt and names and ckpt not in names and ckpt.split("\\")[-1] not in names:
            miss["checkpoint"] = True
        have_lora = set()
        try:
            for it in lora_scan.list_loras().get("items") or []:
                have_lora.add(str(it.get("file") or it.get("name") or ""))
                have_lora.add(str(it.get("name") or ""))
        except Exception:
            have_lora = set()
        for lora in rec.get("loras") or []:
            fn = str(lora.get("file") or lora.get("name") or "")
            if fn and have_lora and fn not in have_lora and Path(fn).name not in have_lora:
                miss["loras"].append(fn)
        wid = str(rec.get("workflowId") or "")
        if wid:
            if workflows.get_profile(wid) is None:
                miss["workflow"] = True
        return miss

    def _serve_custom_get(self, rest: str) -> None:
        parts = rest.split("/")
        try:
            if len(parts) == 2 and parts[0] == "art":
                stored = custom_cards.art_path(urllib.parse.unquote(parts[1]))
                if stored is None:
                    self._json(404, {"ok": False, "error": "not found"})
                    return
                # 檔名帶內容雜湊（重烤換新檔名）：可以整年快取。
                self._bytes(200, stored.read_bytes(), "image/webp", {"Cache-Control": "public, max-age=31536000, immutable"})
                return
            if len(parts) == 2 and parts[0] == "preview":
                self._json(200, {"ok": True, **custom_preview_state(parts[1])}, cache_control="no-store")
                return
            if len(parts) == 2 and parts[0] == "draft":
                name = parts[1]
                thumb = name.endswith(".thumb.webp")
                draft = name[: -len(".thumb.webp")] if thumb else name[: -len(".webp")] if name.endswith(".webp") else ""
                full, small = custom_cards.draft_paths(draft)
                f = small if thumb and small.is_file() else full
                if not f.is_file():
                    self._json(404, {"ok": False, "error": "not found"})
                    return
                self._bytes(200, f.read_bytes(), "image/webp", {"Cache-Control": "no-store"})
                return
        except custom_cards.CustomError as exc:
            self._json(400, {"ok": False, "error": str(exc), "code": "invalid"})
            return
        self._json(404, {"ok": False, "error": "not found"})

    def _recipe_error(self, exc: recipes.RecipeError) -> None:
        # 狀態碼的理由在 recipes.error_status：舊分頁 409、壞檔 404、暫時讀不到 503。
        self._json(recipes.error_status(exc), {"ok": False, "error": str(exc), "code": exc.code})

    def _serve_recipe_get(self, path: str) -> None:
        if path == "/api/recipes":
            self._json(200, {"ok": True, "items": recipes.list_recipes()})
            return
        if path == "/api/recipes/export":
            self._json(200, {"ok": True, "payload": recipes.export_payload()})
            return
        if path.startswith("/api/recipes/files/"):
            name = urllib.parse.unquote(path.split("/api/recipes/files/", 1)[-1])
            stored = recipes.resolve_stored_file(name)
            if stored is None:
                self._json(404, {"ok": False, "error": "not found", "code": "path"})
                return
            raw = stored.read_bytes()
            mime = mimetypes.guess_type(stored.name)[0] or "application/octet-stream"
            # 作品冊的牆：網址帶 w=480／960 就給縮圖（webp，跟 LoRA 預覽同一套 preview_thumb），縮不了照舊給原圖。
            width = thumb_width(urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query))
            if not mime.startswith("image/"):
                width = 0
            # ETag 是內容雜湊（帶寬度：同一張的原圖和縮圖是不同的東西）。快取一律回來問（no-cache），不給 max-age：
            # 檔名是作品的 id（<id>.png、<id>.thumb.webp），刪掉一件再存一件同名的，id 會一樣、檔名一樣、內容換了 ——
            # 給了 max-age，瀏覽器會拿舊的那張頂著新作品一整天。回來問的代價只是一個 304。
            etag = f'"{hashlib.sha1(raw).hexdigest()}' + (f'-w{width}"' if width else '"')
            cache = {"ETag": etag, "Cache-Control": "private, no-cache"}
            if self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                for k, v in cache.items():
                    self.send_header(k, v)
                self.end_headers()
                return
            small = preview_thumb(raw, width) if width else None
            if small:
                self._bytes(200, small, "image/webp", cache)
            else:
                self._bytes(200, raw, mime, cache)
            return
        pid = self._recipe_pid(path)
        if not pid:
            self._json(404, {"ok": False, "error": "not found"})
            return
        try:
            rec = recipes.get_recipe(pid)
        except recipes.RecipeError as exc:
            self._recipe_error(exc)
            return
        if rec is None:
            self._json(404, {"ok": False, "error": "找不到這個配方。", "code": "missing"})
            return
        self._json(200, {"ok": True, "recipe": rec, "missing": self._recipe_missing(rec), "reproduce": recipes.reproduce_payload(rec)})

    def _serve_recipe_write(self, path: str, payload: dict) -> None:
        try:
            if path == "/api/recipes/import":
                saved = recipes.import_payload(payload)
                self._json(200, {"ok": True, "items": saved})
                return
            if path == "/api/recipes":
                rec = recipes.save_recipe(payload)
                self._json(200, {"ok": True, "recipe": rec})
                return
            if path.endswith("/image"):
                pid = self._recipe_pid(path)
                if not pid:
                    self._json(404, {"ok": False, "error": "not found"})
                    return
                fn = str((payload or {}).get("filename") or "")
                q = comfy_view_query(fn, (payload or {}).get("subfolder"), (payload or {}).get("type") or "output")
                want = str((payload or {}).get("h") or "").lower()
                if not q or (want and not valid_image_hash(want)):
                    self._json(400, {"ok": False, "error": "圖片路徑不合法。", "code": "path"})
                    return
                try:
                    raw = api("GET", f"/view?{q}", timeout=60)
                except urllib.error.HTTPError as exc:
                    if exc.code != 404:
                        raise
                    self._json(410, {"ok": False, "error": "原圖已經不在 ComfyUI 的 output 了：收不進作品冊", "code": "gone"})
                    return
                if not isinstance(raw, (bytes, bytearray)):
                    self._json(502, {"ok": False, "error": "not an image"})
                    return
                # 收進作品冊的要是畫面上那一張：檔名被別張用掉的不收（網頁那邊會把剛建的那筆刪掉）。
                if not image_matches(bytes(raw), want):
                    self._json(409, {"ok": False, "error": "這張圖在 ComfyUI 的輸出資料夾裡已經換成別張了（檔名被重用）", "code": "gone"})
                    return
                ext = Path(fn).suffix.lower() or ".png"
                # 記下原圖是哪個檔（＋指紋）：日誌認收藏時比這個，同種子重印的第二張才不會被當成已收藏。
                src = f"{str((payload or {}).get('subfolder') or '')}/{fn}" + (f"#{want}" if want else "")
                rec = recipes.save_image_bytes(pid, bytes(raw), suffix=ext, src=src)
                # 順便請 ComfyUI 轉一張 webp 當縮圖（作品冊的牆用）；轉不出來就算了，牆上用原圖。
                try:
                    thumb = api("GET", f"/view?{q}&preview=" + urllib.parse.quote("webp;82"), timeout=60)
                    if isinstance(thumb, (bytes, bytearray)) and bytes(thumb[:4]) == b"RIFF":
                        rec = recipes.save_thumbnail(pid, bytes(thumb))
                except Exception:
                    pass
                self._json(200, {"ok": True, "recipe": rec})
                return
            pid = self._recipe_pid(path)
            if not pid:
                self._json(404, {"ok": False, "error": "not found"})
                return
            rec = recipes.save_recipe(payload, rid=pid)
            self._json(200, {"ok": True, "recipe": rec})
        except recipes.RecipeError as exc:
            self._recipe_error(exc)
        except PermissionError:
            raise  # 檔案被占住：交給 do_POST 回一句白話（_store_unavailable），不要把 WinError 和路徑丟給畫面
        except Exception as exc:
            self._json(502, {"ok": False, "error": str(exc)})

    def _serve_recipe_delete(self, path: str) -> None:
        pid = self._recipe_pid(path)
        if not pid:
            self._json(404, {"ok": False, "error": "not found"})
            return
        try:
            rec = recipes.delete_recipe(pid)
        except recipes.RecipeError as exc:
            self._recipe_error(exc)
            return
        if rec is None:
            self._json(404, {"ok": False, "error": "找不到這個配方。", "code": "missing"})
            return
        self._json(200, {"ok": True, "recipe": rec})

    def _serve_ckpt_preview(self) -> None:
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        fn = ((qs.get("file") or [""])[0] or "")
        p = ckpt_preview_path(fn)
        if p is None:
            self._json(404, {"ok": False, "error": "not found"})
            return
        low = p.name.lower()
        if low.endswith(".webp"):
            mime = "image/webp"
        elif low.endswith(".png"):
            mime = "image/png"
        elif low.endswith(".jpg") or low.endswith(".jpeg"):
            mime = "image/jpeg"
        elif low.endswith(".gif"):
            mime = "image/gif"
        elif low.endswith(".mp4"):
            mime = "video/mp4"
        elif low.endswith(".webm"):
            mime = "video/webm"
        else:
            mime = "application/octet-stream"
        try:
            raw = p.read_bytes()
        except OSError as exc:
            self._json(502, {"ok": False, "error": str(exc)})
            return
        extra = {"Accept-Ranges": "bytes"} if mime.startswith("video/") else {}
        self._preview_bytes(raw, mime, thumb_width(qs), extra)

    def _preview_bytes(self, raw: bytes, mime: str, width: int, extra=None) -> None:
        """預覽圖：網址帶 w= 而且縮得了就給縮圖（webp），不然給原圖。影片照 Range 只送要的那一段。"""
        headers = {"Cache-Control": "private, max-age=86400", **(extra or {})}
        if mime.startswith("video/"):
            got = byte_range(self.headers.get("Range") or "", len(raw))
            if got == "bad":
                self._bytes(416, b"", mime, {**headers, "Content-Range": f"bytes */{len(raw)}"})
                return
            if got:
                start, end = got
                self._bytes(206, raw[start : end + 1], mime, {**headers, "Content-Range": f"bytes {start}-{end}/{len(raw)}"})
                return
        small = preview_thumb(raw, width) if width and mime.startswith("image/") else None
        if small:
            self._bytes(200, small, "image/webp", headers)
        else:
            self._bytes(200, raw, mime, headers)

    def _serve_lora_preview(self) -> None:
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)

        def one(key: str, default: str = "") -> str:
            vals = qs.get(key) or [default]
            return vals[0] if vals else default

        if one("lm"):
            self._serve_lm_preview(one("lm"), thumb_width(qs))
            return
        p = lora_scan.preview_path(one("folder"), one("file"))
        if p is None:
            self._json(404, {"ok": False, "error": "not found"})
            return
        fn = p.name.lower()
        if fn.endswith(".mp4"):
            mime = "video/mp4"
        elif fn.endswith(".webm"):
            mime = "video/webm"
        elif fn.endswith(".webp"):
            mime = "image/webp"
        elif fn.endswith(".png"):
            mime = "image/png"
        elif fn.endswith(".jpg") or fn.endswith(".jpeg"):
            mime = "image/jpeg"
        else:
            mime = "application/octet-stream"
        try:
            raw = p.read_bytes()
        except OSError as exc:
            self._json(502, {"ok": False, "error": str(exc)})
            return
        extra = {"Accept-Ranges": "bytes"} if lora_scan.is_video_preview(p.name) else {}
        self._preview_bytes(raw, mime, thumb_width(qs), extra)

    def _serve_lm_preview(self, src: str, width: int = 0) -> None:
        """轉送 ComfyUI LoRA Manager 的預覽圖（LoRA、checkpoint 都是）。

        瀏覽器不一定連得到 ComfyUI（手機走 Tailscale、ComfyUI 只聽 127.0.0.1），所以由這裡去拿。
        只轉 /api/lm/previews?…，不能拿來打 ComfyUI 的其他網址。"""
        if not src.startswith(lora_scan.LM_PREVIEW_PREFIX) or any(c in src for c in "\r\n#") or "://" in src:
            self._json(404, {"ok": False, "error": "not found"})
            return
        # 影片：瀏覽器要的是一段（Range），轉給 LoRA Manager 也只要那一段；回 206 就原樣送回，
        # 不然每一段都要先從 ComfyUI 把整支影片（實測 27MB）抓過來。
        rng = self.headers.get("Range") or ""
        try:
            req = urllib.request.Request(comfy_base() + src, method="GET", headers={"Range": rng} if byte_range(rng, 1 << 62) not in (None, "bad") else {})
            with urllib.request.urlopen(req, timeout=20) as r:
                raw = r.read()
                mime = (r.headers.get("Content-Type") or "").split(";")[0].strip()
                if r.status == 206 and mime.startswith("video/") and r.headers.get("Content-Range"):
                    self._bytes(206, raw, mime, {"Cache-Control": "private, max-age=86400", "Accept-Ranges": "bytes", "Content-Range": r.headers["Content-Range"]})
                    return
        except urllib.error.HTTPError as exc:
            self._json(404 if exc.code == 404 else 502, {"ok": False, "error": f"LoRA Manager {exc.code}"})
            return
        except (OSError, urllib.error.URLError) as exc:
            self._json(502, {"ok": False, "error": str(exc)})
            return
        if not mime.startswith(("image/", "video/")):
            self._json(502, {"ok": False, "error": "not a preview"})
            return
        extra = {"Accept-Ranges": "bytes"} if mime.startswith("video/") else {}
        self._preview_bytes(raw, mime, width, extra)

    def _lora_push_allowed(self) -> bool:
        if lora_push_origin_ok(self.headers.get("Origin") or "", self.headers.get("Host") or ""):
            return True
        self.close_connection = True
        self._json(403, {"ok": False, "error": "跨站寫入已拒絕。", "code": "forbidden"})
        return False

    def _serve_lora_push_get(self) -> None:
        if not self._lora_push_allowed():
            return
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        try:
            since = int((qs.get("since") or ["0"])[0] or 0)
        except ValueError:
            since = 0
        # wait=N：沒有新的推送就在這裡最多等 N 秒（上限 25）。網頁原本每 2.5 秒問一次，
        # 走 Tailscale 時每一次都是一趟來回；改成長輪詢之後約 25 秒一次，推送反而更快到。
        try:
            wait = max(0.0, min(LORA_PUSH_MAX_WAIT, float((qs.get("wait") or ["0"])[0] or 0)))
        except ValueError:
            wait = 0.0
        with _LORA_PUSH_COND:
            if wait > 0:
                _LORA_PUSH_COND.wait_for(lambda: _LORA_PUSH["ver"] > since, timeout=wait)
            ver, data = _LORA_PUSH["ver"], _LORA_PUSH["data"]
        out = {"ver": ver, "epoch": _LORA_PUSH_EPOCH}
        if ver > since:
            out["data"] = data
        self._json(200, out, _LORA_CORS)

    def _serve_lora_push_post(self, payload: dict) -> None:
        folder = str(payload.get("folder") or "").strip()
        name = str(payload.get("name") or "").strip()
        if not name:
            self._json(400, {"error": "缺少 name"}, _LORA_CORS)
            return
        with _LORA_PUSH_COND:
            _LORA_PUSH["ver"] += 1
            _LORA_PUSH["data"] = {"folder": folder, "name": name}
            ver = _LORA_PUSH["ver"]
            _LORA_PUSH_COND.notify_all()
        print(f"[lora-push] {folder}/{name} (ver={ver})", flush=True)
        self._json(200, {"ok": True, "ver": ver}, _LORA_CORS)

    def _host_allowed(self) -> bool:
        """見 allowed_host。只管 /api/；AI 助手那幾條自己更嚴，不走這裡。"""
        if not urllib.parse.urlparse(getattr(self, "path", "") or "").path.startswith("/api/"):
            return True
        host = self.headers.get("Host")
        if allowed_host(host):
            return True
        self.close_connection = True
        name = str(host)[:200]
        if name not in _REFUSED_SEEN and len(_REFUSED_SEEN) < 500:
            _REFUSED_SEEN.add(name)
            print(f"refused  網址 {name!r} 不在允許清單。是你自己的網域就設 ALLOW_HOST（或 config.json 的 server.allowHost）再重開墨池。", flush=True)
        self._json(403, {
            "ok": False,
            "error": f"墨池不認得這個網址：{name}。是你自己的網域，就把它加進 config.json 的 server.allowHost（或環境變數 ALLOW_HOST），再重開墨池",
            "code": "host",
        })
        return False

    def _allowed(self) -> bool:
        if allowed_client(self.client_address[0]):
            return Handler._host_allowed(self)
        self.close_connection = True
        addr = self.client_address[0]
        if addr not in _REFUSED_SEEN:
            _REFUSED_SEEN.add(addr)
            print(f"refused  {addr} 想連墨池但不在允許清單（同一個 Wi-Fi 的手機？）。用 Tailscale，或設 ALLOW_NET 加上它的網段，見那台裝置上的說明頁。")
        path = urllib.parse.urlparse(getattr(self, "path", "") or "").path
        command = getattr(self, "command", "")
        if command in ("GET", "HEAD") and path and not path.startswith("/api/"):
            body = refused_page(addr)
            self.send_response(403)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if command == "GET":
                self.wfile.write(body)
            return False
        self._json(403, {"ok": False, "error": "forbidden"})
        return False

    def _mutation_allowed(self, path: str, require_json: bool = True) -> bool:
        # LoRA manager runs on another local port and intentionally uses CORS: same host name, any port.
        if path == "/api/lora-push":
            return self._lora_push_allowed()
        error = mutation_request_error(
            self.headers.get("Origin") or "",
            self.headers.get("Host") or "",
            self.headers.get("Content-Type") or "",
            require_json,
        )
        if error is None:
            return True
        code, message = error
        self.close_connection = True
        self._json(code, {"ok": False, "error": message, "code": "forbidden" if code == 403 else "content_type"})
        return False

    def _sse_job(self, job: GenJob, since: int = 0) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("X-Gen-Job", job.id)
        self.end_headers()
        with job.cond:
            job.watchers += 1
            # 接回來的網頁說它已經收過幾則：只補後面的（重新整理後接回來的給 0，整段重播）。
            sent = max(0, min(int(since), len(job.log)))
        seen_pv = 0
        try:
            while True:
                with job.cond:
                    while (
                        sent >= len(job.log)
                        and not (job.preview and job.preview[0] > seen_pv)
                        and not job.finished
                    ):
                        if not job.cond.wait(timeout=10):
                            break
                    batch = job.log[sent:]
                    sent = len(job.log)
                    pv = job.preview if job.preview and job.preview[0] > seen_pv else None
                    fin = job.finished
                out = b""
                if pv and not fin:
                    seen_pv = pv[0]
                    out += sse("preview", pv[1])
                for event, data in batch:
                    out += sse(event, data)
                # 十秒沒有新東西也寫一行註解：斷掉的連線才會在這裡被發現，不會一直占著。
                self.wfile.write(out or b": keepalive\n\n")
                self.wfile.flush()
                if fin:
                    break
        except OSError:
            pass  # 斷線：工作留著，等網頁接回來（或 GEN_REATTACH_SEC 後自己停）
        finally:
            with job.cond:
                job.watchers -= 1
                if job.watchers <= 0:
                    job.watchers = 0
                    job.left_at = time.time()

    def _sse(self, events) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        gone = False
        # 記下這條串流正在等哪一張。不記的話下面只能送「全域中斷」，那會砍掉
        # Comfy 當下正在跑的任何東西 —— 包含這張早就結束、而使用者已經開始的
        # 下一張。A 卡跑得慢、事件之間空窗大，特別容易踩到。
        prompt_id = None
        try:
            for event, data in events:
                if isinstance(data, dict) and data.get("prompt_id"):
                    prompt_id = data["prompt_id"]
                try:
                    self.wfile.write(sse(event, data))
                    self.wfile.flush()
                except OSError:
                    # 客戶端斷線。Windows 丟的是 ConnectionAbortedError(WinError 10053)，
                    # 它和 BrokenPipeError／ConnectionResetError 是兄弟不是子類 —— 舊寫法
                    # 接不到，於是 /interrupt 不會送，Comfy 繼續把沒人要的圖算完，
                    # 佇列一路積起來，後面每一張都卡在「排隊中」。
                    gone = True
                    break
                if event in ("done", "error"):
                    break
        finally:
            # 明確關掉產生器，讓 gen_via_ws 的 finally 立刻把 websocket 收掉，
            # 而不是等 GC 幫忙。
            try:
                events.close()
            except Exception:
                pass
        if gone:
            # 還在排隊的從佇列拿掉 —— /interrupt 只砍正在畫的那張，排隊中的會被 Comfy
            # 照樣畫完，沒人要的圖把後面每一張往後推（多台裝置一起抽的時候特別明顯）。
            # 上面的 events.close() 多半已經讓 gen_via_ws 送過了（comfy_drop 同一張只送一次）。
            # 還沒拿到 prompt_id 就是還沒送進 Comfy：什麼都不做，不送全域中斷。
            comfy_drop(prompt_id)

    def _serve_comfy_image(self) -> None:
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)

        def one(key: str, default: str = "") -> str:
            vals = qs.get(key) or [default]
            return vals[0] if vals else default

        q = comfy_view_query(one("filename"), one("subfolder"), one("type") or "output")
        want = one("h").lower()
        if not q or (want and not valid_image_hash(want)):
            self._json(400, {"ok": False, "error": "bad image query"})
            return
        small_ok = one("fmt") == "webp"
        base = comfy_base()
        try:
            if small_ok and comfy_just_refused(base):
                raise ConnectionRefusedError("連不到 ComfyUI")
            raw, digest = comfy_image(q, require_body=not self.headers.get("If-None-Match") and not small_ok)
        except Exception as exc:
            note_comfy_refused(base, exc)
            # ComfyUI 沒開：小圖拿本機轉過的那份（指紋對得上才算，就是同一張）。
            # ComfyUI 有回話的（404 原檔不在了、503）不走這裡；開原圖也照舊要 ComfyUI。
            silent = isinstance(exc, OSError) and not isinstance(exc, urllib.error.HTTPError)
            kept = kept_webp_digest(want) if small_ok and silent else None
            if not kept:
                self._json(image_error_code(exc), {"ok": False, "error": str(exc)})
                return
            raw, digest = None, kept
        # 快取要用內容當鑰匙，不能用檔名。
        #
        # 以前這裡是 `max-age=86400`，而網址只有 filename/subfolder/type。ComfyUI 的
        # SaveImage 是看輸出資料夾現有的檔案來編號（prefix_00001_.png），所以只要那個
        # 資料夾被清空、或換了一台機器重裝，編號就從頭開始、檔名跟著重複 —— 瀏覽器
        # 於是拿 24 小時前的舊圖來顯示，畫面上看到的是「之前生成過的圖」。
        #
        # 所以 ETag 一律是內容雜湊；整年快取只給網址上帶著內容指紋（h=）、而且對得上的，
        # 規則在 image_cache_policy()。
        status, cache = image_cache_policy(want, digest)
        if status != 200:
            self._json(status, {"ok": False, "error": "這張圖在 ComfyUI 的輸出資料夾裡已經不在了（檔名被別張圖用掉）"})
            return
        # fmt=webp：晾紙繩、試印、成品預覽用的小檔（約原圖的 1/12）。「開原圖」不帶，拿原本的 PNG。
        webp = comfy_webp(q, digest) if one("fmt") == "webp" else None
        # 再帶 w=480：成品牆的小圖（畫出來只有約 360px 寬，整張 webp 是它的 5 倍像素）。縮好的存在 thumb-cache；
        # 縮不了（沒 Pillow、本來就小）照舊給整張 webp。
        small = preview_thumb(webp, thumb_width(qs)) if webp and thumb_width(qs) else None
        if small:
            webp = small
        etag = '"' + digest + ("-webp" if webp else "") + (f"-w{thumb_width(qs)}" if small else "") + '"'
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache)
            self.end_headers()
            return
        if not webp and raw is None:
            # 瀏覽器沒有這份 body（或 webp 失敗），仍須拿原檔；第二次讀取也要重驗身分。
            try:
                raw, digest = comfy_image(q, require_body=True)
            except Exception as exc:
                self._json(image_error_code(exc), {"ok": False, "error": str(exc)})
                return
            status, cache = image_cache_policy(want, digest)
            if status != 200:
                self._json(status, {"ok": False, "error": "這張圖在 ComfyUI 的輸出資料夾裡已經不在了（檔名被別張圖用掉）"})
                return
            etag = '"' + digest + '"'
            if self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", cache)
                self.end_headers()
                return
        body = webp or raw
        mime = "image/png"
        if body[:3] == b"\xff\xd8\xff":
            mime = "image/jpeg"
        elif body[:4] == b"RIFF":
            mime = "image/webp"
        safe = one("filename").replace('"', "")
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.send_header("ETag", etag)
        self.send_header("Content-Disposition", inline_disposition(safe))
        self.end_headers()
        try:
            self.wfile.write(body)
        except OSError:
            self.close_connection = True

    def _static_dest(self):
        path = urllib.parse.urlparse(self.path).path
        if path in ("/", ""):
            path = "/index.html"
        return static_path(urllib.parse.unquote(path).lstrip("/"))

    def _cached_file(self, dest: Path) -> dict:
        st = dest.stat()
        key = str(dest)
        hit = _STATIC.get(key)
        if hit and hit["mtime"] == st.st_mtime_ns and hit["size"] == st.st_size:
            return hit
        raw = dest.read_bytes()
        if dest.name == "manifest.json" and dest.parent.name == "cards":
            raw = slim_card_manifest(raw)
        mime = mimetypes.guess_type(dest.name)[0] or "application/octet-stream"
        base = mime.split(";")[0]
        gz = None
        if base in _GZIP_TYPES and len(raw) > 1024:
            packed = gzip.compress(raw, 5)
            if len(packed) < len(raw):
                gz = packed
        rec = {
            "mtime": st.st_mtime_ns,
            "size": st.st_size,
            "raw": raw,
            "gz": gz,
            "mime": mime,
        }
        # 圖、影片、音檔不留在記憶體：卡冊捲完一輪，六千多張縮圖（約 71 MB）加上滑過的原圖會一直留到重開
        # （2026-11-26 Grok 審查發現 _STATIC 沒有上限）。每次從磁碟讀，作業系統的檔案快取照樣接得住；
        # 程式碼、樣式、詞庫、卡面清單這些小而常用的照舊留著（還要算 gzip、?v= 指紋）。
        if base.split("/")[0] not in ("image", "video", "audio"):
            _STATIC[key] = rec
        return rec

    def _asset_version(self, rel: str) -> str | None:
        """網站上某個檔（相對路徑）的內容指紋：sha1 前 10 字。找不到就 None。"""
        dest = static_path(rel)
        if dest is None:
            return None
        rec = self._cached_file(dest)
        if "v" not in rec:
            rec["v"] = hashlib.sha1(rec["raw"]).hexdigest()[:10]
        return rec["v"]

    def _html_record(self, dest: Path, rec: dict) -> dict:
        """HTML 送出去之前換上帶版本的網址和 import map（見 versioned_html）。結果照內容快取。"""
        try:
            text = rec["raw"].decode("utf-8")
        except UnicodeDecodeError:
            return rec
        out = versioned_html(text, self._asset_version, own_js_files()).encode("utf-8")
        digest = hashlib.sha1(out).hexdigest()[:16]
        hit = _HTML_OUT.get(str(dest))
        if hit and hit["digest"] == digest:
            return hit
        gz = gzip.compress(out, 5) if len(out) > 1024 else None
        new = {
            "raw": out,
            "gz": gz if gz is not None and len(gz) < len(out) else None,
            "mime": rec["mime"],
            "size": len(out),
            "etag": f'"h{digest}"',
            "digest": digest,
        }
        _HTML_OUT[str(dest)] = new
        return new

    def _page_not_found(self, body: bool) -> None:
        """網址打錯、在瀏覽器直接開：給一頁看得懂的字和回首頁的連結，不是一行 JSON。
        網頁程式自己 fetch 的（沒有 navigate）照舊拿 JSON。"""
        html = (
            '<!doctype html><html lang="zh-Hant"><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width, initial-scale=1">'
            "<title>404 · 找不到這一頁 · Page not found</title>"
            "<body style=\"font:16px/1.7 system-ui,sans-serif;max-width:32rem;margin:18vh auto;padding:0 1.5rem;color:#222\">"
            "<h1 style=\"font-size:1.4rem;margin:0 0 .5rem\">找不到這一頁 · Page not found</h1>"
            "<p style=\"margin:0 0 1.2rem;color:#555\">網址可能打錯了 · The address may be mistyped.</p>"
            '<p><a href="/">回首頁 · Back to home</a></p></body></html>'
        ).encode("utf-8")
        self.send_response(404)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(html)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if body:
            self.wfile.write(html)

    def _wants_page(self) -> bool:
        path = urllib.parse.urlparse(self.path).path
        if path.startswith("/api/"):
            return False
        if self.headers.get("Sec-Fetch-Mode") == "navigate":
            return True
        return "text/html" in (self.headers.get("Accept") or "")

    def _boot_cookie(self, dest: Path) -> None:
        """網頁（.html）帶上這次啟動的編號：開場動畫（ink-intro.js）每次開伺服器只播一次。
        cookie 不分埠，名字帶埠號，同一台開好幾份（沙箱、開源版）才不會互相蓋掉。"""
        if dest.suffix.lower() == ".html":
            port = self.server.server_address[1]
            self.send_header("Set-Cookie", f"mochi_boot_{port}={BOOT_ID}; Path=/; SameSite=Lax")

    def _serve_static(self, body: bool) -> None:
        dest = self._static_dest()
        if dest is None:
            if self._wants_page():
                self._page_not_found(body)
                return
            self._json(404, {"ok": False, "error": "not found"})
            return
        rec = self._cached_file(dest)
        if dest.suffix.lower() == ".html":
            rec = self._html_record(dest, rec)
        mime = rec["mime"]
        if mime.split(";")[0] in _GZIP_TYPES:
            mime = f"{mime}; charset=utf-8"
        etag = rec.get("etag") or f'"{rec["mtime"]:x}-{rec["size"]:x}"'
        # 網址帶 ?v=（內容雜湊，卡面 manifest 給的）就是「這個版本永遠不會變」：
        # 內容一換網址就換，所以可以放心整年快取，不必每次回來驗證。
        # 字盒一捲就是幾百張縮圖，手機走 Tailscale 時每張一個 304 來回很有感。
        # 沒帶版本的照舊 no-cache（每次回來問，內容一樣才回 304）。
        # 自己的 .js／.css／.json 的版本是這裡算的，要對得上現在的內容才給整年快取：改檔的那一瞬間
        # 拿著舊版本號來要的，拿到的是新內容 —— 不能讓新內容被記成舊版本號（之後改回去就會拿錯）。
        # 卡面縮圖的 v 是原圖的雜湊（不是縮圖自己的），所以只驗 .js／.css／.json。
        vq = (urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).get("v") or [""])[0]
        # 要的是原圖、給的是縮圖（原圖還沒下載到）：不能讓瀏覽器把這張記一整年。
        asked = urllib.parse.unquote(urllib.parse.urlparse(self.path).path).lstrip("/")
        if card_stand_in(asked) and dest.parent.name == "thumb":
            vq = ""
        if vq and dest.suffix.lower() in (".js", ".css", ".json"):
            if "v" not in rec:
                rec["v"] = hashlib.sha1(rec["raw"]).hexdigest()[:10]
            versioned = vq == rec["v"]
        else:
            versioned = bool(vq)
        cache = "public, max-age=31536000, immutable" if versioned else "no-cache"
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache)
            self._boot_cookie(dest)
            self.end_headers()
            return
        use_gz = (
            body
            and rec["gz"] is not None
            and "gzip" in (self.headers.get("Accept-Encoding") or "")
        )
        data = rec["gz"] if use_gz else rec["raw"]
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data) if body else len(rec["raw"])))
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", cache)
        self.send_header("Vary", "Accept-Encoding")
        if use_gz:
            self.send_header("Content-Encoding", "gzip")
        self._boot_cookie(dest)
        self.end_headers()
        if body:
            self.wfile.write(data)

    def do_HEAD(self) -> None:
        if not self._allowed():
            return
        path = urllib.parse.urlparse(self.path).path
        if path == "/api/ping":
            self._json(200, ping())
            return
        self._serve_static(False)

    def _store_corrupt(self, exc: Exception) -> None:
        """存檔讀不懂、也沒備份（file_lock.StoreCorrupt）：回 503 和一句白話，不要讓連線直接斷掉、網頁看成「連不到主機」。"""
        print(f"[存檔] {exc}", flush=True)
        self._json(503, {"ok": False, "error": str(exc), "code": "store_corrupt"})

    def _store_unavailable(self, exc: OSError) -> None:
        print(f"[存檔] {exc}", flush=True)
        self._json(503, {"ok": False, "error": "伺服器暫時無法存取檔案，請稍後再試。", "code": "store_unavailable"})

    def _is_storage_route(self) -> bool:
        path = urllib.parse.urlparse(self.path).path
        return path in (
            "/api/fav-chars", "/api/fav-hand", "/api/ai-fill-skip", "/api/fav-groups", "/api/group-picks", "/api/decks",
            "/api/custom-cards", "/api/paths", "/api/negative-prompts", "/api/comfy",
            "/api/card-groups", "/api/usage", "/api/genlog", "/api/recipes", "/api/workflows",
        ) or path.startswith((
            "/api/decks/", "/api/custom-cards/", "/api/card-groups/", "/api/genlog/", "/api/recipes/", "/api/workflows/", "/api/card-art/",
        ))

    def do_GET(self) -> None:
        try:
            self._do_get()
        except file_lock.StoreCorrupt as exc:
            self._store_corrupt(exc)
        except OSError as exc:
            # 瀏覽器那端斷線（ConnectionError 也是 OSError）不是存檔讀不到：照舊往外丟。
            if isinstance(exc, ConnectionError) or (not isinstance(exc, workflows.SettingsUnavailable) and not self._is_storage_route()):
                raise
            self._store_unavailable(exc)

    def do_POST(self) -> None:
        try:
            self._do_post()
        except file_lock.StoreCorrupt as exc:
            self._store_corrupt(exc)
        except OSError as exc:
            # 瀏覽器那端斷線（ConnectionError 也是 OSError）不是存檔讀不到：照舊往外丟。
            if isinstance(exc, ConnectionError) or (not isinstance(exc, workflows.SettingsUnavailable) and not self._is_storage_route()):
                raise
            self._store_unavailable(exc)

    def _serve_assistant(self, path: str, *, post: bool) -> None:
        """先限制來源再讀 POST，遠端裝置不能藉 API 偵測主機或更改助理設定。"""
        addr = self.client_address[0]
        local = assistant.is_local(addr)
        action = path.removeprefix("/api/assistant/")
        body_pending = post
        try:
            if not local and (not allowed_client(addr) or action not in ("status", "chat")):
                raise assistant.AssistantError("local_only", status=403)
            if not local and not assistant.trusted_host(self.headers.get("Host")):
                # 遠端也擋 DNS 重綁：手機上別的網站把自己的網域指到這台，不能借用聊天室和模型額度。
                raise assistant.AssistantError("local_only", status=403)
            if local:
                # 瀏覽器經 DNS 重綁仍會送外部 Host。只信本機網址上的 loopback 連線。
                host = urllib.parse.urlsplit("//" + (self.headers.get("Host") or "")).hostname
                if host and host.rstrip(".").lower() != "localhost" and not assistant.is_local(host):
                    raise assistant.AssistantError("local_only", status=403)
            if not post and action == "status":
                self._json(200, assistant.status(local=local))
                return
            if not post and action == "config":
                self._json(200, assistant.get_config())
                return
            if not post or action not in ("config", "detect", "models", "test", "chat"):
                raise assistant.AssistantError("unavailable", "找不到這個助理功能。", status=404)
            if action == "chat" and not local and not assistant.status(local=False)["allowRemote"]:
                raise assistant.AssistantError("local_only", status=403)
            if not self._mutation_allowed(path):
                return
            payload = self._assistant_body()
            body_pending = False
            if action == "chat":
                self._assistant_sse(payload)
                return
            if action == "config":
                result = assistant.save_config(payload)
            elif action == "detect":
                result = assistant.detect()
            elif action == "models":
                result = assistant.models(payload)
            else:
                result = assistant.test_connection(disconnected=self._client_gone)
            self._json(200, result)
        except assistant.AssistantError as exc:
            self.close_connection = True
            self._json(exc.status, exc.payload())
        except file_lock.StoreCorrupt as exc:
            self._store_corrupt(exc)
        except TimeoutError:
            self.close_connection = True
            self._json(408, assistant.AssistantError("timeout", "等待資料逾時，請重新送出。").payload())
        except ValueError:
            self.close_connection = True
            self._json(400, assistant.AssistantError("format", "助理請求的網址或標頭格式有誤。").payload())
        except OSError:
            self.close_connection = True
            try:
                self._json(503, assistant.AssistantError("unavailable", "讀寫助理設定失敗，請稍後再試。").payload())
            except OSError:
                pass  # 客戶端可能已斷線，無法再回錯誤。
        finally:
            if body_pending and self.close_connection:
                self._assistant_finish_rejection()

    def _assistant_finish_rejection(self) -> None:
        """先送出 FIN 再丟掉程度有限的剩餘內容，避免 Windows 用 RST 把 403 一起丟掉。"""
        try:
            self.connection.shutdown(socket.SHUT_WR)
            remaining = assistant.MAX_CHAT_BYTES
            deadline = time.monotonic() + 0.1
            while remaining > 0:
                ready, _, _ = select.select([self.connection], [], [], max(0, deadline - time.monotonic()))
                if not ready:
                    return
                data = self.connection.recv(min(remaining, 8192))
                if not data:
                    return
                remaining -= len(data)
                if time.monotonic() >= deadline:
                    return
        except OSError:
            pass

    def _assistant_body(self) -> dict:
        """助理的上限比工作流小，超量先關連線，剩下的請求主體不能當下一個請求。"""
        lengths = self.headers.get_all("Content-Length") or []
        try:
            length = int(lengths[0]) if lengths else 0
        except ValueError:
            length = -1
        if length < 0 or len(lengths) > 1 or self.headers.get("Transfer-Encoding") is not None:
            raise assistant.AssistantError("format", "助理請求的資料長度不正確。")
        if length > assistant.MAX_CHAT_BYTES:
            raise assistant.AssistantError("too_large", status=413)
        previous = self.connection.gettimeout()
        self.connection.settimeout(15)
        try:
            raw = self.rfile.read(length) if length else b"{}"
        finally:
            self.connection.settimeout(previous)
        if length and len(raw) != length:
            raise assistant.AssistantError("format", "助理請求的資料還沒傳完。")
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (ValueError, RecursionError):
            payload = None
        if not isinstance(payload, dict):
            raise assistant.AssistantError("format", "請送出有效的 JSON 物件。")
        return payload

    def _client_gone(self) -> bool:
        """瀏覽器那端關了（關頁、按停）：socket 可讀但讀到 0 個位元組。"""
        try:
            ready, _, _ = select.select([self.connection], [], [], 0)
            return bool(ready) and not self.connection.recv(1, socket.MSG_PEEK)
        except OSError:
            return True

    def _odds(self, payload: dict) -> None:
        """查機率：補好一手就送一行 JSON，網頁邊收邊算。跟補牌解析共用一個名額，一次只有一份在算。"""
        request = odds_request(payload)
        if request is None:
            self._json(400, {"ok": False, "error": "invalid_input"})
            return
        if not _REPLAY_SLOT.acquire(blocking=False):
            self._json(429, {"ok": False, "error": "busy"})
            return
        self.close_connection = True
        rows = odds_lines(request, self._client_gone)
        try:
            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            self.connection.settimeout(10)
            for line in rows:
                self.wfile.write(line + b"\n")
                self.wfile.flush()
        except OSError:
            pass  # 網頁關了或按了停止
        finally:
            rows.close()  # 先收掉還在算的行程，再放開名額
            _REPLAY_SLOT.release()

    def _assistant_sse(self, payload: dict) -> None:
        """助理斷線要立即收掉該模型連線。生圖的 _sse 另外有自己的中斷行為。"""
        self.close_connection = True
        events = assistant.chat_events(payload, disconnected=self._client_gone)
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            self.connection.settimeout(10)
            for event, data in events:
                self.wfile.write(sse(event, data))
                self.wfile.flush()
        except OSError:
            pass  # 最後一筆寫出去前關頁也會進 finally，立即中止仍在跑的模型。
        finally:
            events.close()

    def _do_get(self) -> None:
        assistant_path = urllib.parse.urlparse(self.path).path
        if assistant_path.startswith("/api/assistant/"):
            self._serve_assistant(assistant_path, post=False)
            return
        if not self._allowed():
            return
        path = urllib.parse.urlparse(self.path).path
        if path == "/api/ping":
            self._json(200, ping())
            return
        # 卡片詳情的「相關的牌」。只讀關聯檔；沒有檔、檔壞了都回空的，不要 500。
        if path == "/api/related":
            qs = urllib.parse.urlparse(self.path).query
            self._json(200, related_payload(related_query_tags(qs)))
            return
        # AI 補牌小模型狀態（web/tag_completer.npz，純 NumPy 推論，見 tag_completer.py）。
        if path == "/api/complete/status":
            self._json(200, {"ok": True, **tag_completer.status()})
            return
        # 牌系：?tag= 一張牌的 Danbooru 數字；?posts=1 每張牌的圖數（整份，有 ETag）。只讀。
        if path == "/api/tag-links":
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            if q.get("posts"):
                self._json(200, tag_posts_payload(), cache_control="no-cache", conditional=True)
            else:
                self._json(200, tag_links_payload((q.get("tag") or [""])[0]))
            return
        # 卡冊：每張牌用過幾次（所有裝置共用一份，見 card_usage.py）。
        if path == "/api/usage":
            self._json(200, {"ok": True, **card_usage.load()})
            return
        # 牌組：取名存起來的一組牌（所有裝置共用一份，見 card_decks.py）。
        if path == "/api/decks":
            self._json(200, {"ok": True, "decks": card_decks.load()})
            return
        # 卡片群組：每一段（長相、服裝、姿勢、場景）可以有好幾組，抽牌時選要從哪幾組抽（card_groups.py）。
        if path == "/api/card-groups":
            self._json(200, {"ok": True, "groups": card_groups.load()}, cache_control="no-store")
            return
        # 自製牌（custom_cards.py）：清單、正式卡面檔、預覽進度、預覽圖。
        if path == "/api/custom-cards":
            self._json(200, {"ok": True, "cards": custom_cards.load()}, cache_control="no-store")
            return
        if path.startswith("/api/custom-cards/"):
            self._serve_custom_get(path[len("/api/custom-cards/"):])
            return
        # 偏好角色：所有裝置共用一份（card_decks.py）。
        if path == "/api/fav-chars":
            self._json(200, {"ok": True, **card_decks.load_fav_chars()}, cache_control="no-store")
            return
        # 偏好卡牌、群組勾選：所有裝置、所有房間共用一份（2026-11-18 以前只存在瀏覽器）。
        if path == "/api/fav-hand":
            self._json(200, {"ok": True, **card_decks.load_fav_hand()}, cache_control="no-store")
            return
        if path == "/api/ai-fill-skip":
            self._json(200, {"ok": True, **card_decks.load_ai_fill_skip()}, cache_control="no-store")
            return
        # 偏好卡牌的群組（托盤上方的膠囊）：所有裝置、房間共用一份（card_decks.py）。
        if path == "/api/fav-groups":
            self._json(200, {"ok": True, **card_decks.load_fav_groups()}, cache_control="no-store")
            return
        if path == "/api/group-picks":
            self._json(200, {"ok": True, **card_groups.load_picks()}, cache_control="no-store")
            return
        # 出圖日誌（作品冊的「日誌」）：新的在前，before＝從這個時間（毫秒）之前接著翻。
        # 牌的戰績（卡冊）、模型成績單（作品冊）：從日誌和作品冊算。
        # 卡冊「用它做過的圖」：日誌裡用到這張牌的每一張。
        if path == "/api/genlog/bytag":
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try:
                limit = int((qs.get("limit") or ["48"])[0])
                offset = int((qs.get("offset") or ["0"])[0])
            except ValueError:
                self._json(400, {"ok": False, "error": "limit、offset 要是數字"})
                return
            raw_rating = (qs.get("rating") or [""])[0].strip()
            # 空的＝不篩（舊卡冊沒帶這個參數）。寫了但不認得的擋下來，不要默默當成全年齡把圖藏光。
            if raw_rating and raw_rating not in ("general", "sensitive", "questionable", "explicit"):
                self._json(400, {"ok": False, "error": "分級要是 general、sensitive、questionable 或 explicit"})
                return
            self._json(200, {"ok": True, **gen_log.by_tag((qs.get("tag") or [""])[0], favorite_index(), limit, offset, alive=output_alive(), rating=raw_rating or None)})
            return
        if path == "/api/genlog/stats":
            self._json(200, {"ok": True, **genlog_stats()})
            return
        # 卡冊「提示詞」視窗：哪些牌改過、一張牌的預設／自訂提示詞與烘焙進度。
        if path == "/api/card-art/custom":
            self._json(200, {"ok": True, "tags": sorted(card_art_custom.load())})
            return
        if path == "/api/card-art/prompt":
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try:
                self._json(200, {"ok": True, **card_art_prompt_info((qs.get("tag") or [""])[0])})
            except KeyError:
                self._json(404, {"ok": False, "error": "這張牌沒有卡面", "code": "no_art"})
            return
        if path == "/api/genlog":
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try:
                limit = int((qs.get("limit") or ["200"])[0])
                before = int((qs.get("before") or ["0"])[0]) or None
            except ValueError:
                self._json(400, {"ok": False, "error": "limit、before 要是數字"})
                return
            before_id = (qs.get("beforeId") or [""])[0][:64] or None
            self._json(200, {"ok": True, **gen_log.page(limit, before, before_id)})
            return
        if path == "/api/gen/active":
            self._json(200, {"ok": True, "jobs": active_jobs(keep=urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("keep") == ["1"])})
            return
        if path == "/api/gen/recover":
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            self._json(200, recover_gen((qs.get("job") or [""])[0], (qs.get("prompt_id") or [""])[0]))
            return
        if path == "/api/gen/attach":
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            job = find_job((qs.get("job") or [""])[0])
            if job is None:
                self._json(404, {"ok": False, "error": "找不到這張（伺服器重開過，或已經結束太久）"})
                return
            try:
                since = int((qs.get("since") or ["0"])[0])
            except ValueError:
                since = 0
            self._sse_job(job, since)
            return
        if path == "/api/image":
            self._serve_comfy_image()
            return
        if path == "/api/loras":
            self._serve_loras()
            return
        if path == "/api/setup":
            # ?id=ratios：補牌解析「真實比例」的資料下載到哪了。不混在準備面板的清單裡。
            if urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("id") == ["ratios"]:
                self._json(200, {"ok": True, "download": setup_tasks.ratios_status()}, cache_control="no-store")
                return
            self._json(200, {"ok": True, **setup_tasks.snapshot()}, cache_control="no-store")
            return
        if path == "/api/import/status":
            if not assistant.is_local(self.client_address[0]):
                self._json(403, {"ok": False, "error": "從舊版搬資料只能在墨池這台電腦上操作。", "code": "local_only"})
                return
            self._json(200, {"ok": True, **data_import.status()}, cache_control="no-store")
            return
        if path == "/api/paths":
            self._json(200, paths_status(self.client_address[0]), cache_control="no-store")
            return
        if path == "/api/checkpoints":
            self._serve_checkpoints()
            return
        if path == "/api/parse":
            self._json(200, parse_options())
            return
        if path == "/api/parse/pixai":
            self._json(200, {"ok": True, **pixai_tagger.status()})
            return
        if path == "/api/sampling":
            self._json(200, sampling_defaults())
            return
        if path == "/api/negative-prompts":
            self._json(200, negative_view(), cache_control="no-store")
            return
        if path == "/api/face/status":
            # 成品上的「修臉」要不要停用：ComfyUI 有沒有 FaceDetailer、偵測器和臉部模型。
            self._json(200, {"ok": True, **face_status()}, cache_control="no-store")
            return
        if path == "/api/models":
            self._serve_models()
            return
        if path == "/api/comfy":
            self._serve_comfy_config()
            return
        if path == "/api/engine":
            self._json(200, {"ok": True, "enabled": engine_enabled(), **ENGINE.status(), "system": engine_system()}, cache_control="no-store")
            return
        if path == "/api/vram":
            try:
                self._json(200, vram_status(), cache_control="no-store")
            except Exception as exc:  # noqa: BLE001 —— ComfyUI 沒開、一下子連不上：表收起來就好
                # 回 200＋ok false：每 2 秒問一次，回 503 的話瀏覽器主控台每次記一行紅字
                self._json(200, {"ok": False, "error": str(exc)}, cache_control="no-store")
            return
        if path == "/api/workflows" or path.startswith("/api/workflows/"):
            self._serve_workflow_get(path)
            return
        if path == "/api/ckpt-preview":
            self._serve_ckpt_preview()
            return
        if path == "/api/lora-preview":
            self._serve_lora_preview()
            return
        if path == "/api/lora-push":
            self._serve_lora_push_get()
            return
        if path == "/api/telegram/config":
            self._json(200, tg_status())
            return
        if path == "/api/discord/config":
            self._json(200, dc_status())
            return
        if path == "/api/recipes" or path.startswith("/api/recipes/"):
            self._serve_recipe_get(path)
            return
        self._serve_static(True)

    def _do_post(self) -> None:
        assistant_path = urllib.parse.urlparse(self.path).path
        if assistant_path.startswith("/api/assistant/"):
            self._serve_assistant(assistant_path, post=True)
            return
        if not self._allowed():
            return
        path = urllib.parse.urlparse(self.path).path
        if not self._mutation_allowed(path):
            return
        # 負數長度會讓 rfile.read(-1) 一直等到對方關連線，佔住一條執行緒；非數字直接 400。
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        if length < 0:
            self.close_connection = True
            self._json(400, {"ok": False, "error": "Content-Length 不對。", "code": "invalid"})
            return
        if length > workflows.MAX_WORKFLOW_BYTES:
            self.close_connection = True
            self._json(413, {"ok": False, "error": "JSON 太大（上限 5MB）", "code": "too_large"})
            return
        raw = self.rfile.read(length) if length else b"{}"
        try:
            payload = json.loads(raw.decode("utf-8") or "{}")
        except (json.JSONDecodeError, UnicodeDecodeError):
            payload = None
        # 每一個 POST 端點都把 payload 當物件用；[]、"x"、1 會在 .get() 那裡炸掉連線。
        if not isinstance(payload, dict):
            self._json(400, {"ok": False, "error": "不是有效的 JSON。", "code": "invalid"})
            return
        if path == "/api/comfy":
            self._apply_comfy_config(payload)
            return
        if path == "/api/engine":
            if not isinstance(payload.get("enabled"), bool):
                self._json(400, {"ok": False, "error": "enabled 要是 true 或 false。", "code": "invalid"})
                return
            set_engine_enabled(payload["enabled"])
            self._json(200, {"ok": True, "enabled": engine_enabled(), **ENGINE.status()})
            return
        if path == "/api/vram/free":
            # 卸載顯存（抽牌那排上面的鈕）：ComfyUI、內建引擎都收 /free。正在畫的那張畫完才卸。
            try:
                vram_free()
                self._json(200, {"ok": True})
            except Exception as exc:  # noqa: BLE001
                self._json(503, {"ok": False, "error": f"卸載不了：{exc}"})
            return
        # 從舊版搬資料：先看有什麼（scan），勾好再搬（start，背景跑，進度看 /api/import/status）。
        if path in ("/api/import/scan", "/api/import/start"):
            # 會讀寫這台電腦上的資料夾：只收這台電腦的請求（跟 AI 助手設定同一條，看 TCP 對端，不看標頭）。
            if not assistant.is_local(self.client_address[0]):
                self._json(403, {"ok": False, "error": "從舊版搬資料只能在墨池這台電腦上操作。", "code": "local_only"})
                return
            try:
                if path == "/api/import/scan":
                    self._json(200, {"ok": True, **data_import.scan(payload.get("path"))})
                else:
                    data_import.start(payload.get("path"), payload.get("items"))
                    self._json(200, {"ok": True})
            except data_import.ImportError_ as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid"})
            except RuntimeError:
                self._json(409, {"ok": False, "error": "已經在搬了，等它做完。", "code": "busy"})
            return
        if path == "/api/usage":
            try:
                self._json(200, {"ok": True, **card_usage.add(payload)})
            except card_usage.UsageError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid"})
            return
        # 姿勢參考：參考圖傳進 Comfy、只跑骨架偵測給人看。
        if path in ("/api/pose/upload", "/api/pose/preview", "/api/pose/keypoints"):
            try:
                out = {"/api/pose/upload": pose_upload, "/api/pose/preview": pose_preview, "/api/pose/keypoints": pose_keypoints}[path](payload)
            except PoseError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid"})
                return
            except Exception as exc:
                self._json(502, {"ok": False, "error": f"ComfyUI 那邊出錯：{exc}"[:300]})
                return
            self._json(200, {"ok": True, **out})
            return
        # 解析池：PixAI v1.0 內建 ONNX 預先下載（不阻擋主請求）
        if path == "/api/parse/pixai/download":
            self._json(200, {"ok": True, **pixai_tagger.start_background_download()})
            return
        # 解析池：一張圖丟進 PixAI ONNX 或 ComfyUI 的 WD14 Tagger（image_parse.py）。
        if path == "/api/parse":
            try:
                self._json(200, {"ok": True, **parse_image(payload)})
            except image_parse.ParseError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": exc.code})
            except ComfyRejected as exc:
                self._json(502, {"ok": False, "error": f"ComfyUI 不收：{exc}"[:300], "code": "comfy_rejected"})
            except Exception as exc:
                self._json(502, {"ok": False, "error": f"連不到 ComfyUI：{exc}"[:300], "code": "comfy_down"})
            return
        # 出圖日誌的註記：成品牆單張拿掉（"discard"），按復原送 null 蓋掉。
        if path == "/api/genlog/mark":
            try:
                gen_log.mark(payload.get("id"), payload.get("mark"))
            except ValueError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid"})
                return
            self._json(200, {"ok": True})
            return
        if path in ("/api/card-art/prompt", "/api/card-art/reset"):
            try:
                out = save_card_prompt(payload) if path == "/api/card-art/prompt" else reset_card_prompt(str(payload.get("tag") or ""))
            except KeyError:
                self._json(404, {"ok": False, "error": "這張牌沒有卡面", "code": "no_art"})
                return
            except PromptBlocked as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "blocked"})
                return
            except card_art_custom.CustomError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid"})
                return
            self._json(200, {"ok": True, **out})
            return
        if path == "/api/fav-chars":
            try:
                self._json(200, {"ok": True, **card_decks.save_fav_chars(payload)})
            except card_decks.DeckError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid"})
            return
        if path == "/api/fav-hand":
            try:
                self._json(200, {"ok": True, **card_decks.save_fav_hand(payload)})
            except card_decks.DeckError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid"})
            return
        if path == "/api/ai-fill-skip":
            try:
                self._json(200, {"ok": True, **card_decks.save_ai_fill_skip(payload)})
            except card_decks.DeckError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid"})
            return
        if path == "/api/fav-groups":
            try:
                self._json(200, {"ok": True, **card_decks.save_fav_groups(payload)})
            except card_decks.DeckError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid"})
            return
        if path == "/api/group-picks":
            try:
                self._json(200, {"ok": True, **card_groups.save_picks(payload)})
            except card_groups.GroupError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid"})
            return
        if path == "/api/complete/ratios":
            self._json(*ratios_payload(payload))
            return
        if path == "/api/complete/odds":
            self._odds(payload)
            return
        if path == "/api/complete/replay":
            # 教學用的觀測程式只在獨立行程載入，不改正在服務其他分頁的模型。
            tags, args = payload.get("tags"), replay_args(payload)
            if args is None or not replay_hand_ok(tags):
                self._json(400, {"ok": False, "error": "invalid_input"})
                return
            # 連抽對照（避開重複關／開，V7.2／V7.3）：兩邊各帶自己的歷史，最新的在前。單手解析不收這些欄位。
            series = payload.get("series", False)
            past = {k: payload.get(k) for k in ("history72", "history73")} if series is True else {}
            if type(series) is not bool or not all(
                    isinstance(h, list) and len(h) <= HAND_HISTORY_BATCHES and
                    all(isinstance(b, list) and len(b) <= HAND_HISTORY_TAGS and
                        all(isinstance(t, str) and 0 < len(t) <= 512 for t in b) for b in h)
                    for h in past.values()):
                self._json(400, {"ok": False, "error": "invalid_input"})
                return
            script = "replay_series.py" if series else "fill_replay.py"  # 檔名只有這兩個，不從請求拿
            if not _REPLAY_SLOT.acquire(blocking=False):
                self._json(429, {"ok": False, "error": "busy"})
                return
            try:
                run = subprocess.run(
                    [sys.executable, "-B", str(ROOT / "scripts" / script)],
                    input=json.dumps(dict(args, tags=tags, **past)).encode("utf-8"),
                    cwd=ROOT, capture_output=True, timeout=60,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                if run.returncode and b"[record] no_model_input" in run.stderr:
                    self._json(422, {"ok": False, "error": "no_model_input"})
                    return
                result = json.loads(run.stdout) if run.returncode == 0 else None
            except (subprocess.TimeoutExpired, OSError, ValueError):
                result = None
            finally:
                _REPLAY_SLOT.release()
            if result is None:
                self._json(500, {"ok": False, "error": "replay_failed"})
            else:
                self._json(200, {"ok": True, "replay": result})
            return
        if path == "/api/complete":
            tags = payload.get("tags") if isinstance(payload.get("tags"), list) else []
            excl = payload.get("exclude") if isinstance(payload.get("exclude"), list) else []
            avoid = payload.get("avoid") if isinstance(payload.get("avoid"), list) else []
            reroll = bool(payload.get("reroll", False))
            # 「AI 先」只補幾張時 V6.5 用另一份避重清單、不走換批規則，網頁兩份都送。
            # V7 照樣用整批的記憶排序，但 V6.5 這時不擋的牌也不擋（reroll_guard）。
            small = isinstance(payload.get("avoidV65"), list)
            if SMART_FILL_V65 and small:
                avoid, reroll = payload["avoidV65"], False
            v7 = {}
            if not SMART_FILL_V65:
                try:
                    import scene_plan  # 用到才載入，它需要 numpy

                    v7 = {"plan": scene_plan.Config(), "reroll_guard": not small}
                except ModuleNotFoundError as err:
                    if err.name != "numpy":  # 還沒裝好 NumPy：照樣往下，complete() 會回 available False
                        raise
                hands = complete_hand_history(payload)
                if hands is not None:
                    v7["hand_history"] = hands
                # 不限制開著時，另外選的分級給模型當氛圍（不擋牌）；舊網頁不送，結果跟以前一樣。
                if payload.get("rating") == "free" and payload.get("pickedRating") in RATING_PICKS:
                    v7["picked_rating"] = payload["pickedRating"]
                    if payload.get("pickedFull") is True:
                        v7["picked_full"] = True
                v7.update(_parse_heat_ortho(payload))
                if payload.get("targetCount") is not None:
                    try:
                        tc = int(payload["targetCount"])
                        if 1 <= tc <= 60:
                            v7["target_count"] = tc
                    except (TypeError, ValueError):
                        pass
                if SMART_FILL_V7_DECODE:
                    v7["v8_decode"] = False
            res = tag_completer.complete_level(
                tags,
                payload.get("need") if isinstance(payload.get("need"), list) else None,
                heat=str(payload.get("heat") or "mixed"),
                rating=str(payload.get("rating") or "explicit"),
                era=str(payload.get("era") or "mixed"),
                quality=str(payload.get("quality") or "neutral"),
                section=str(payload.get("section") or "all"),
                mode=str(payload.get("mode") or "balanced"),
                limit=int(payload.get("limit") or 12),
                include_characters=bool(payload.get("includeCharacters", False)),
                exclude=excl,
                avoid=avoid,
                style=str(payload.get("style") or "base"),
                chain=bool(payload.get("chain", False)),
                seed=int(payload.get("seed") or 0),
                temperature=float(payload.get("temperature") or 1.0),
                keep_mutex=bool(payload.get("keepMutex", False)),
                companions=bool(payload.get("companions", True)),
                era_mix=bool(payload.get("eraMix", False)),
                reroll=reroll,
                scene_history=payload.get("sceneHistory") if isinstance(payload.get("sceneHistory"), list) else None,
                focus_tags=payload.get("focusTags") if isinstance(payload.get("focusTags"), list) else None,
                **v7,
            )
            if res.get("reason") == "numpy" and not setup_tasks.numpy_coming():
                res["reason"] = "numpy_failed"  # 不會自己好了：請使用者自己裝
            self._json(200, res)
            return
        if path == "/api/decks":
            try:
                self._json(200, {"ok": True, **card_decks.save(payload)})
            except card_decks.DeckConflict as exc:
                self._json(409, {"ok": False, "error": str(exc), "code": exc.code, "deck": exc.current})
            except card_decks.DeckError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid", **({"bad": exc.bad} if exc.bad else {})})
            return
        if path == "/api/card-groups":
            try:
                self._json(200, {"ok": True, **card_groups.save(payload)})
            except card_groups.GroupConflict as exc:
                self._json(409, {"ok": False, "error": str(exc), "code": exc.code, "group": exc.current})
            except card_groups.GroupError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid", **({"bad": exc.bad} if getattr(exc, "bad", None) else {})})
            return
        if path in ("/api/custom-cards", "/api/custom-cards/preview"):
            try:
                if path == "/api/custom-cards":
                    out = custom_cards.save(payload, banned=banned_in_prompt)
                else:
                    out = custom_preview(payload)
            except PromptBlocked as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "blocked"})
                return
            except custom_cards.CustomConflict as exc:
                self._json(409, {"ok": False, "error": str(exc), "code": exc.code, "card": exc.current})
                return
            except custom_cards.CustomError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid"})
                return
            self._json(200, {"ok": True, **out})
            return
        if path == "/api/workflows":
            self._serve_workflow_save(payload)
            return
        pid = self._workflow_pid(path)
        if pid:
            self._serve_workflow_put(pid, payload)
            return
        if path == "/api/gen":
            # retryEngine：使用者親自按的生圖才帶（連續抽不帶）。內建引擎剛開失敗過，60 秒內不會自己再試，
            # 這裡先請它再開一次、等它好，還是不行才回 503。
            retry = payload.pop("retryEngine", None) is True
            up = ping().get("ok")
            if not up and retry and engine_enabled():
                comfy_base(wait=engine_host.START_TIMEOUT)
                _PING["val"] = None
                up = ping().get("ok")
            if not up:
                # 第一次用的人最常遇到：說清楚下一步（開 ComfyUI，或改位址）。
                self._json(503, {"ok": False, "error": f"ComfyUI 連不上 {comfy_base()}：先開 ComfyUI；位址不對就點頂欄的 Comfy 燈號改"})
                return
            accept = self.headers.get("Accept") or ""
            if "text/event-stream" in accept:
                if self.headers.get("X-Gen-Resume") == "1":
                    state, job = open_gen_job(payload)
                    if job is None:
                        self._json(409, {"ok": False, "error": "這張按過停了", "code": "cancelled"})
                        return
                    self._sse_job(job)
                else:
                    self._sse(gen_events(payload))
                return
            try:
                self._json(200, gen(payload))
            except (HiresError, PromptBlocked) as exc:
                self._json(400, {"ok": False, "error": str(exc)})
            except Exception as exc:
                self._json(500, {"ok": False, "error": str(exc)})
            return
        if path == "/api/gen/cancel":
            state = cancel_job_id((payload or {}).get("job"))
            if state == "missing":
                self._json(404, {"ok": False, "error": "找不到這張（伺服器重開過，或已經結束太久）"})
                return
            self._json(200, {"ok": True, "early": state == "early"})
            return
        if path == "/api/interrupt":
            try:
                comfy_interrupt((payload or {}).get("prompt_id"))
                self._json(200, {"ok": True})
            except Exception as exc:
                self._json(500, {"ok": False, "error": str(exc)})
            return
        if path == "/api/paths":
            try:
                self._json(200, set_model_path(str(payload.get("kind") or ""), payload.get("path")))
            except ValueError as exc:
                self._json(400, {"ok": False, "error": str(exc)})
            return
        if path == "/api/negative-prompts":
            try:
                self._json(200, save_negative_rule(payload or {}))
            except ValueError as exc:
                self._json(400, {"ok": False, "error": str(exc)})
            return
        if path == "/api/paths/pick":
            # 只在這台電腦上開的網頁才跳資料夾視窗（手機上按，視窗會跳在電腦上，沒人看得到）。
            if self.client_address[0] not in ("127.0.0.1", "::1", "::ffff:127.0.0.1"):
                self._json(403, {"ok": False, "error": "只有在這台電腦上開的網頁能選資料夾；手機上請直接填路徑"})
                return
            kind = str(payload.get("kind") or "")
            title = "選 LoRA 資料夾" if kind == "lora" else "選底模資料夾"
            self._json(200, {"ok": True, "path": pick_folder(str(payload.get("initial") or ""), title)})
            return
        if path == "/api/setup":
            if payload.get("id") == "ratios":
                done, message = setup_tasks.ratios_answer(str(payload.get("answer") or ""))
                self._json(200 if done else 409, {"ok": done, "error": message, "download": setup_tasks.ratios_status()})
                return
            # 第一次使用的準備：回答詢問（姿勢參考、成人卡面）或請 ComfyUI-Manager 重開 ComfyUI。
            done, message = setup_tasks.answer(str(payload.get("id") or ""), str(payload.get("answer") or ""))
            self._json(200 if done else 409, {"ok": done, "error": message, **setup_tasks.snapshot()})
            return
        if path == "/api/lora-push":
            self._serve_lora_push_post(payload)
            return
        if path == "/api/telegram/config":
            self._json(200, tg_apply_config(payload))
            return
        if path == "/api/telegram":
            if payload.get("test"):
                # 測試是同步的：面板要當場看到 Telegram 回什麼。
                try:
                    tg_send_text("排字匣測試訊息。看得到這行就代表 token 和 chat id 都對了。")
                    self._json(200, {"ok": True})
                except Exception as exc:
                    self._json(200, {"ok": False, "error": tg_scrub(str(exc))})
                return
            self._json(200, tg_enqueue(payload))
            return
        if path == "/api/discord/config":
            self._json(200, dc_apply_config(payload))
            return
        if path == "/api/recipes" or path.startswith("/api/recipes/"):
            self._serve_recipe_write(path, payload)
            return
        if path == "/api/discord":
            if payload.get("test"):
                # 測試是同步的：面板要當場看到 Discord 回什麼。routeId：測那個頻道的 webhook。
                rid = str(payload.get("routeId") or "")
                route = dc_route(rid) if rid else None
                try:
                    if rid and not route:
                        raise RuntimeError("找不到這個頻道")
                    dc_send_text(
                        f"排字匣測試訊息（頻道「{route['name']}」）。看得到這行就代表這個 webhook 對了。"
                        if route
                        else "排字匣測試訊息。看得到這行就代表 bot token 和頻道 ID 都對了。",
                        target=rid or discord_routes.OTHER,
                    )
                    self._json(200, {"ok": True})
                except Exception as exc:
                    self._json(200, {"ok": False, "error": dc_scrub(str(exc))})
                return
            self._json(200, dc_enqueue(payload))
            return
        self._json(404, {"ok": False, "error": "not found"})

    def do_PUT(self) -> None:
        self.do_POST()

    def do_DELETE(self) -> None:
        try:
            self._do_delete()
        except file_lock.StoreCorrupt as exc:
            self._store_corrupt(exc)
        except OSError as exc:
            # 瀏覽器那端斷線（ConnectionError 也是 OSError）不是存檔讀不到：照舊往外丟。
            if isinstance(exc, ConnectionError) or (not isinstance(exc, workflows.SettingsUnavailable) and not self._is_storage_route()):
                raise
            self._store_unavailable(exc)

    def _do_delete(self) -> None:
        if not self._allowed():
            return
        path = urllib.parse.urlparse(self.path).path
        if not self._mutation_allowed(path, require_json=False):
            return
        if path.startswith("/api/recipes/"):
            self._serve_recipe_delete(path)
            return
        if path.startswith("/api/decks/"):
            try:
                self._json(200, {"ok": True, **card_decks.delete(urllib.parse.unquote(path[len("/api/decks/"):]))})
            except card_decks.DeckError as exc:
                self._json(404, {"ok": False, "error": str(exc), "code": "missing"})
            return
        if path.startswith("/api/card-groups/"):
            try:
                self._json(200, {"ok": True, **card_groups.delete(urllib.parse.unquote(path[len("/api/card-groups/"):]))})
            except card_groups.GroupError as exc:
                self._json(404, {"ok": False, "error": str(exc), "code": "missing"})
            return
        if path.startswith("/api/custom-cards/preview/"):
            try:
                self._json(200, {"ok": True, "dropped": custom_preview_drop(path[len("/api/custom-cards/preview/"):])})
            except custom_cards.CustomError as exc:
                self._json(400, {"ok": False, "error": str(exc), "code": "invalid"})
            return
        if path.startswith("/api/custom-cards/"):
            try:
                self._json(200, {"ok": True, **custom_cards.delete(urllib.parse.unquote(path[len("/api/custom-cards/"):]))})
            except custom_cards.CustomError as exc:
                self._json(404, {"ok": False, "error": str(exc), "code": "missing"})
            return
        pid = self._workflow_pid(path)
        if not pid:
            self._json(404, {"ok": False, "error": "not found"})
            return
        ok = workflows.delete_profile(pid)
        if not ok:
            self._json(404, {"ok": False, "error": "找不到這個 workflow profile。", "code": "missing_profile"})
            return
        self._json(200, {"ok": True})

    def do_OPTIONS(self) -> None:
        if not self._allowed():
            return
        path = urllib.parse.urlparse(self.path).path
        if path == "/api/lora-push":
            if not self._lora_push_allowed():
                return
            self.send_response(204)
            for k, v in _LORA_CORS.items():
                self.send_header(k, v)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(404)
        self.send_header("Content-Length", "0")
        self.end_headers()


def list_ckpts(root: Path | None = None, prefix: str | None = None) -> list[dict]:
    """Scan the Illustrious checkpoint folder. Comfy ckpt_name is prefix\\file."""
    folder = Path(root) if root is not None else CKPT_DIR
    pre = CKPT_PREFIX if prefix is None else prefix
    items = []
    if folder is None or not folder.is_dir():
        return items
    try:
        names = list(folder.iterdir())
    except OSError:
        return items
    for p in sorted(names, key=lambda x: x.name.lower()):
        if not p.is_file() or p.suffix.lower() not in CKPT_EXTS:
            continue
        if p.name.startswith("."):
            continue
        stem = p.stem
        preview = ""
        for ext in CKPT_PREVIEW_EXTS:
            cand = folder / (stem + ext)
            if cand.is_file():
                preview = cand.name
                break
        items.append(
            {
                "file": p.name,
                "ckpt_name": f"{pre}\\{p.name}" if pre else p.name,
                "title": stem,
                "preview": preview,
            }
        )
    return items


def pick_default_ckpt(names: list) -> str | None:
    """沒指定底模時用哪個。清單是空的就回 None（交給呼叫端退回 CKPT）。

    CKPT 是作者自己機器上的檔名。別台電腦從 GitHub 拉下來，ComfyUI 裡多半沒有它：
    網頁第一次生圖沒選過底模，就會送這個不存在的名字，每張都被 ComfyUI 退件（HTTP 400）。
    所以預設的在清單裡才用它；不在就挑一個看起來是 Illustrious／動漫 SDXL 的，都不像就第一個。
    """
    names = [str(n).replace("/", "\\") for n in names if n]
    if not names:
        return None
    default = str(CKPT).replace("/", "\\")
    for n in names:
        if n == default or n.split("\\")[-1] == default.split("\\")[-1]:
            return n
    anime = [n for n in names if re.search(r"illustrious|illu|noob|animagine|pony|anime", n, re.I)]
    xl = [n for n in names if re.search(r"xl", n, re.I)]
    return (anime or xl or names)[0]


def explicit_unet(name: str | None) -> str | None:
    """安全的 unet: 名字。有 ..、空段或磁碟機代號就回 None。"""
    raw = str(name or "").replace("/", "\\").strip()
    if not raw.lower().startswith(prompt_formats.UNET_PREFIX):
        return None
    rest = raw[len(prompt_formats.UNET_PREFIX):]
    if not rest or rest.startswith("\\"):
        return None
    parts = rest.split("\\")
    if any(not p or p in (".", "..") or ":" in p for p in parts):
        return None
    return prompt_formats.UNET_PREFIX + "\\".join(parts)


def _ckpt_list_known() -> bool:
    """問得到 ComfyUI（或內建引擎）有哪些底模嗎？連不上、回空的都不算。"""
    try:
        return bool(models_from_comfy("checkpoints"))
    except Exception:
        return False


def _comfy_ckpt(raw: str) -> str:
    """被偏好路徑濾掉、ComfyUI 其實有的底模：照用。先比完整路徑，再比檔名（只有一顆同名才算）。沒有回空字串。"""
    try:
        names = [str(n).replace("/", "\\") for n in models_from_comfy("checkpoints")]
    except Exception:
        return ""
    if raw in names:
        return raw
    same = [n for n in names if n.split("\\")[-1] == raw.split("\\")[-1]]
    return same[0] if len(same) == 1 else ""


def resolve_ckpt(name: str | None, items: list | None = None) -> str:
    """Allow names from the provided list (local folder or Comfy object_info).

    空清單代表「沒有白名單、但檔名仍要安全」——遠端 Comfy 的 extra_model_paths
    不會出現在本機 checkpointDir 裡，不能因此退回作者機器的預設檔名。
    """
    from_ui = items is None
    if from_ui:
        try:
            items, _ = checkpoints_for_ui()
        except Exception:
            items = list_ckpts()
    pool = items
    allowed = {}
    for it in pool:
        key = str(it.get("ckpt_name") or "").replace("/", "\\")
        fn = str(it.get("file") or "")
        if key:
            allowed[key] = key
        if fn:
            allowed[fn] = key or fn
    # 沒指定（或指定的已經不在）時退回哪個：清單裡有預設的就是它，沒有就挑一個清單裡有的。
    fallback = pick_default_ckpt([it.get("ckpt_name") or it.get("file") for it in pool]) or str(CKPT).replace("/", "\\")
    if not name:
        return allowed.get(fallback, fallback)
    raw = str(name).replace("/", "\\").strip()
    if raw.lower().startswith(prompt_formats.UNET_PREFIX):
        unet = explicit_unet(raw)
        if not unet:
            return allowed.get(fallback, fallback)
    else:
        unet = None
    if unet:
        if unet in allowed:
            return allowed[unet]
        tail = unet.split("\\")[-1]
        if tail in allowed and str(allowed[tail]).lower().startswith(prompt_formats.UNET_PREFIX):
            return allowed[tail]
        # 點名要 Anima 就不要默默換成 checkpoint：檔不在的話讓 ComfyUI 自己說。
        return unet
    parts = [p for p in raw.split("\\") if p]
    if not parts or any(p in (".", "..") for p in parts) or raw.startswith("\\"):
        return allowed.get(fallback, fallback)
    if raw in allowed:
        return allowed[raw]
    if parts[-1] in allowed:
        return allowed[parts[-1]]
    if not allowed:
        return raw
    # 不在清單裡：可能只是被偏好路徑濾掉（換過路徑之後重印舊圖），ComfyUI 有就照用，不要默默換別顆。
    found = _comfy_ckpt(raw) if from_ui else ""
    return found or allowed.get(fallback, fallback)


def ckpt_preview_path(fn: str, root: Path | None = None) -> Path | None:
    if not fn or "/" in fn or "\\" in fn or fn in (".", "..") or ".." in fn:
        return None
    if root is None:
        # 偏好路徑底下（含子資料夾）的預覽圖：只認那些底模旁邊的同名預覽。
        for model in pref_ckpt_files().values():
            if model.with_name(fn).is_file() and model.with_name(fn).name.startswith(model.stem):
                return model.with_name(fn)
        # diffusion model（anima／krea2／zimage）：一樣只認清單上那幾個模型旁邊的同名預覽。
        try:
            unets = list(models_from_comfy("diffusion_models"))
        except Exception:
            unets = []
        try:
            lm = lm_checkpoints()
        except Exception:
            lm = {}
        for raw in unets:
            raw_s = str(raw).replace("/", "\\")
            file_name = raw_s.split("\\")[-1]
            man = (lm or {}).get(file_name) or {}
            base = str(man.get("base_model") or "").strip()
            model = _diffusion_model_path(raw_s)
            if not base:
                base = metadata_base_model(model)
            if prompt_formats.listed_unet_family(raw_s, base) is None:
                continue
            if model and fn.startswith(model.stem) and model.with_name(fn).is_file():
                return model.with_name(fn)
    base = Path(root) if root is not None else CKPT_DIR
    if base is None:
        return None
    folder = base.resolve()
    p = (folder / fn).resolve()
    try:
        p.relative_to(folder)
    except ValueError:
        return None
    if not p.is_file():
        return None
    return p


def checkpoints() -> list[str]:
    info = api("GET", "/object_info/CheckpointLoaderSimple", timeout=15)
    return workflows.combo_list(info, "CheckpointLoaderSimple", "ckpt_name")


def check_ckpt() -> None:
    """A fresh clone will not have the author's checkpoint. Say so before the first gen fails."""
    try:
        have = checkpoints()
    except Exception:
        return
    if not have:
        # 剛裝好的 ComfyUI 常常一個底模都沒有：生圖一定失敗，開機就講清楚要放哪裡。
        print("ckpt     ComfyUI 沒有任何底模：把 SDXL 底模（推薦 Illustrious／WAI）放進 ComfyUI 的 models/checkpoints，重開 ComfyUI")
        print("         ComfyUI reports no checkpoints: put an SDXL checkpoint (Illustrious / WAI recommended) in ComfyUI's models/checkpoints and restart it")
        return
    if CKPT in have:
        print(f"ckpt     {CKPT}")
        return
    # 預設的底模（comfy.ckpt）這台的 ComfyUI 沒有：不是錯，生圖時會自動挑一個（pick_default_ckpt）。
    print(f"ckpt     {pick_default_ckpt(have)}（ComfyUI 沒有預設的 {CKPT}，先用這個；網頁頂欄的模型按鈕可以換，"
          "要固定就設 config.json 的 comfy.ckpt）")
    print("         using this checkpoint for now; pick another with the model button in the top bar")


class AppServer(ThreadingHTTPServer):
    # 連線排隊上限：預設 5。手機、電腦幾個分頁同時輪詢加上牌圖一起來時，排滿的新連線會被晾到下一輪（實測偶爾卡 0.5 秒）。
    request_queue_size = 64
    # Windows 的 SO_REUSEADDR 讓第二份伺服器也綁得上同一個埠，而且不報錯：啟動檔點兩次，
    # 兩份就搶同一個埠的請求，生圖佇列各記各的（進度、接回都會莫名其妙不見）。改成獨佔。
    allow_reuse_address = os.name != "nt"

    def server_bind(self) -> None:
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def open_browser(port: int, delay: float = 0.3) -> None:
    """啟動檔設了 OPEN_BROWSER=1 才開。以前 start.bat 在伺服器起來之前就開瀏覽器，
    快的電腦第一眼是「無法連上這個網站」；改成伺服器開始接連線之後再開。"""
    if os.environ.get("OPEN_BROWSER") != "1":
        return
    import webbrowser

    url = f"http://127.0.0.1:{port}/"
    threading.Timer(delay, lambda: webbrowser.open(url)).start()


def boot_comfy_report() -> None:
    """開機時要問 ComfyUI 的幾項，在背景執行緒做、做完印出來（main 不等它，伺服器先開始接連線）。"""
    try:
        base = comfy_base()
        if workflows._comfy_answers(base, 1.0):
            print(f"comfy    Comfy {base}", flush=True)
        elif not (os.environ.get("COMFY_API") or workflows.saved_comfy_api() or str(cfg("comfy.api", "", "")).strip()):
            print("comfy    Comfy 還沒開（找過 8188 和 ComfyUI Desktop 的 8000）：開好之後網頁會自動接上 / ComfyUI not found yet; the page connects when it starts", flush=True)
        else:
            print(f"comfy    Comfy 連不到 {base}：開好 ComfyUI，或在網頁頂欄的 Comfy 燈號改網址 / cannot reach ComfyUI at {base}", flush=True)
        lm_total = lora_scan.lora_manager_count()
        if lm_total is not None:
            print(f"loras    ComfyUI 的 LoRA Manager：{lm_total} 個，預覽圖和觸發詞從它來 / {lm_total} LoRAs via LoRA Manager（{lora_scan.lm_manager_url()}）", flush=True)
        elif not lora_scan.LORA_ROOT:
            print("loras    （ComfyUI 沒有 LoRA Manager、也沒設定 paths.loraRoot：LoRA 清單改問 Comfy，沒有預覽圖和觸發詞。"
                  "墨池準備面板可選擇安裝 LoRA Manager，裝完重開 ComfyUI）")
            print("         No LoRA Manager in ComfyUI: LoRAs are listed without previews; the setup panel can install it", flush=True)
        check_ckpt()
        removed = prune_hires_inputs()
        if removed:
            print(f"hires    清掉 {len(removed)} 張舊的上傳原圖，input/danbooru_hires 留下最近 {HIRES_INPUT_KEEP} 張", flush=True)
    except Exception as exc:  # noqa: BLE001 —— 開機訊息印不出來不影響伺服器
        print(f"comfy    開機檢查沒做完：{exc}", flush=True)


# 從舊版搬資料（data_import.py）：每一項寫到這邊哪個檔，照各模組自己的路徑（測試、沙盒用環境變數導開的也跟著走）。
# 卡面資料夾可以用 CARD_ART_DIR 導開（測試不能碰真的 web/cards）。
def _import_busy() -> str:
    """卡面正在下載、烘焙時不搬卡面（兩邊同時寫 manifest.json 會互蓋）。"""
    try:
        for it in setup_tasks.snapshot()["items"]:
            if it["id"] in ("cards", "bake", "bake_adult", "bake_chars") and it["state"] == "run":
                return "卡面正在下載或烘焙，等它做完再搬卡面"
    except Exception:  # noqa: BLE001
        pass
    return ""


data_import.configure({
    "cards": [Path(os.environ.get("CARD_ART_DIR") or ROOT / "web" / "cards")],
    "fav_chars": [card_decks.FAV_CHARS_PATH],
    "fav_hand": [card_decks.FAV_HAND_PATH],
    "ai_fill_skip": [card_decks.AI_FILL_SKIP_PATH],
    "fav_groups": [card_decks._fav_groups_path()],
    "groups": [card_groups.GROUPS_PATH, card_groups.PICKS_PATH],
    "decks": [card_decks.DECKS_PATH],
    "custom": [custom_cards.CARDS_PATH, custom_cards.FILES_DIR],
    "album": [recipes.DATA_DIR],
    "log": [gen_log.LOG_PATH],
    "usage": [card_usage.USAGE_PATH],
    "workflows": [workflows.DATA_DIR],
    "server": [recipes.SETTINGS_PATH, card_art_custom.PATH],
    "config": [CONFIG_PATH],
    "secrets": [DC_SECRETS, TG_SECRETS, assistant._config_path()],
}, busy=_import_busy)


def main() -> None:
    host = str(cfg("server.host", "HOST", "127.0.0.1"))
    port = int(cfg("server.port", "PORT", 8796))
    tg_load()
    dc_load()
    try:
        httpd = AppServer((host, port), Handler)
    except OSError as err:
        print(f"port     {port} 已經有程式在用（{err.strerror or err}）")
        print(f"         如果是這個伺服器已經開著：直接開 http://127.0.0.1:{port}/ 就好。")
        print("         要同時開第二份：先設 PORT=別的埠 再啟動。")
        print(f"         Port {port} is already in use. If the server is already running, open http://127.0.0.1:{port}/.")
        # 多半是同一個伺服器還開著（又點了一次啟動檔）：照樣把網頁打開。
        open_browser(port, delay=0)
        time.sleep(0.5)
        raise SystemExit(1) from None
    # 0.0.0.0 是「聽所有網卡」，不是能打開的網址：印這台自己的。
    shown = "127.0.0.1" if host in ("0.0.0.0", "::", "") else host
    name = "墨池 Mochi" if (WEB / "setup-panel.js").is_file() else "排字匣"
    print(f"{name}  http://{shown}:{port}/   畫面 {WEB.name}")
    if os.environ.get("MOCHI_TAILSCALE_IP"):  # 啟動檔問到的：手機用這個網址開
        print(f"Tailscale http://{os.environ['MOCHI_TAILSCALE_IP'].strip()}:{port}/")
    print("allow    " + ",".join(str(n) for n in ALLOW_NETS))
    print(f"設定檔  {CONFIG_PATH}" + ("" if CONFIG else "（沒有，全部用預設值 / not found, using defaults）"))
    # 第一次 clone 下來最常見的兩個「怎麼是空的」就是這兩項沒設定。
    # 與其讓使用者從空清單反推，開機就講清楚。
    if lora_scan.preferred_path():
        print(f"loras    偏好路徑 {lora_scan.preferred_path()}（在 LoRA 面板的「偏好路徑」改）")
    if ckpt_pref():
        print(f"ckpts    偏好路徑 {ckpt_pref()}（在底模面板的「偏好路徑」改）")
    if not lora_scan.LORA_ROOT:
        pass  # ComfyUI 有沒有 LoRA Manager 要問它：boot_comfy_report 在背景印
    elif not lora_scan.LORA_ROOT.is_dir():
        print(
            f"loras    {lora_scan.LORA_ROOT}（路徑不存在，LoRA 面板會是空的）\n"
            "         請把 config.json 的 paths.loraRoot 改成這台電腦的 ComfyUI\\models\\loras"
        )
    else:
        print(f"loras    {lora_scan.LORA_ROOT}")
        if lora_scan.LORA_FOLDERS:
            missing = [f for f in lora_scan.LORA_FOLDERS if not (lora_scan.LORA_ROOT / f).is_dir()]
            print(f"         只掃 paths.loraFolders：{', '.join(lora_scan.LORA_FOLDERS)}（改成 [] 就掃全部子資料夾）")
            if missing:
                print(f"         這幾個資料夾不存在：{', '.join(missing)}")
    if not _ckpt_dir:
        print("ckptdir  （未設定 config.json 的 comfy.checkpointDir，換底模清單改問 Comfy / checkpoint list comes from ComfyUI）")
    elif CKPT_DIR is not None and CKPT_DIR.is_dir():
        print(f"ckptdir  {CKPT_DIR}")
        if CKPT_DIR != _ckpt_dir_given:
            print(f"         （comfy.checkpointDir 指到整個 checkpoints，自動接上 checkpointPrefix 子資料夾 {CKPT_PREFIX}）")
    else:
        print(f"ckptdir  {_ckpt_dir}（路徑不存在，換底模清單改問 Comfy）")
    st = tg_status()
    if st["configured"]:
        print(f"telegram {st['chatId']}  token {st['tokenTail']}  自動送 {'開' if st['enabled'] else '關'}")
    ds = dc_status()
    if ds["configured"]:
        where = (
            f"webhook {ds['webhookTail']}"
            if ds["mode"] == "webhook"
            else f"{ds['channelId']}  token {ds['tokenTail']}"
        )
        print(f"discord  {where}  自動送 {'開' if ds['enabled'] else '關'}")
    # 要問 ComfyUI 的幾項（連不連得到、LoRA Manager、底模、清上傳原圖）丟到背景：
    # 以前在這裡一項一項同步問，ComfyUI 卡住時要 19 秒才開始接連線（網頁一直轉圈）。
    threading.Thread(target=boot_comfy_report, name="boot-comfy", daemon=True).start()
    if (WEB / "setup-panel.js").is_file():
        # 這個版面在網頁上顯示準備進度（web6/setup-panel.js）：卡面、LoRA Manager、放大模型、
        # 姿勢參考、烘焙都由 setup_tasks 在背景做，ComfyUI 什麼時候開都接得上。
        if setup_tasks.start(comfy_base, on_lora_ready=lora_scan.reset_cache, engine=ENGINE):
            print("setup    第一次使用的準備在背景做，進度和要回答的事在網頁上（data/setup.log 有紀錄）")
            print("         First-time setup runs in the background; progress and questions are in the page (log: data/setup.log)")
            print("         Keep this window open while you use Mochi / 用的時候這個視窗不要關")
    else:
        start_card_fetch()
    _OUTPUT_PRUNE["enabled"] = True
    if OUTPUT_KEEP > 0:
        def _startup_prune():
            n = prune_outputs()
            if n:
                print(f"output   ComfyUI 的 output/danbooru_case 只留最近 {OUTPUT_KEEP} 張：{n} 張舊的移到資源回收筒（config.json 的 output.keep 可改，0 不清）")
                print(f"         Kept the latest {OUTPUT_KEEP} images in output/danbooru_case; moved {n} older ones to the Recycle Bin (output.keep in config.json, 0 = never)")
        threading.Thread(target=_startup_prune, daemon=True, name="output-prune").start()
    # 自製牌：沒存就關掉分頁、當機留下的預覽，和刪掉超過一天的卡面檔。啟動時清一次，之後每小時。
    def _custom_prune_loop():
        while True:
            try:
                custom_cards.prune()
            except Exception as exc:  # noqa: BLE001
                print(f"[自製牌] 清暫存失敗：{exc}", flush=True)
            time.sleep(3600)
    threading.Thread(target=_custom_prune_loop, daemon=True, name="custom-card-prune").start()
    open_browser(port)
    httpd.serve_forever()


def start_card_fetch() -> None:
    """卡面插畫不在（git clone 下來的第一次）：背景把全年齡那一包抓下來（scripts/fetch_card_art.py）。

    Windows 的啟動檔會自己另開一個視窗抓，並設 CARD_FETCH_STARTED，這裡就不重複抓；
    直接 `python server.py` 的（Mac、Linux）靠這裡。NO_CARD_FETCH=1 可以關掉。網頁照常先開，抓完重新整理就有圖。"""
    if os.environ.get("NO_CARD_FETCH") or os.environ.get("CARD_FETCH_STARTED"):
        return
    try:
        sys.path.insert(0, str(ROOT / "scripts"))
        import fetch_card_art  # noqa: PLC0415 —— 只有真的要抓時才載
    except ImportError:
        return
    if fetch_card_art.have_enough():
        return
    print(f"cards    插畫還沒有：背景從 GitHub 下載全年齡那一包（縮圖約 {round(fetch_card_art.THUMBS['size'] / 1e6)} MB、大圖約 {round(fetch_card_art.FULL['size'] / 1e6)} MB），好了重新整理網頁就有圖")

    def run() -> None:
        try:
            fetch_card_art.main()
        except Exception as err:  # noqa: BLE001 —— 抓不到就維持佔位牌，不影響伺服器
            print(f"cards    下載失敗：{err}")

    threading.Thread(target=run, name="card-art-fetch", daemon=True).start()


if __name__ == "__main__":
    main()
