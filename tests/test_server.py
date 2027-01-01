#!/usr/bin/env python3
"""SSE / Comfy binary preview helpers. Failures print and exit 1."""
from __future__ import annotations

import inspect
import json
import re
import socket
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import os as _env_os  # noqa: E402
import tempfile as _env_tmp  # noqa: E402

# ComfyUI 的 output 一張都不能被測試清掉（印好一張會排清理；這裡造的假工作也算）。
_env_os.environ["NO_OUTPUT_PRUNE"] = "1"
# 出圖日誌（gen_log.py）：這裡會造假的出圖工作，不能寫進真的 data/gen_log.jsonl。
_env_os.environ["GEN_LOG_PATH"] = str(Path(_env_tmp.mkdtemp()) / "gen_log.jsonl")
# 使用者在網頁上選的偏好路徑、底模（data/settings.json）不能影響測試，也不能被測試改到。
_env_os.environ["APP_SETTINGS"] = str(Path(_env_tmp.mkdtemp()) / "settings.json")
# 預覽縮圖的快取（data/thumb-cache）不能被測試寫進去。
# 卡面自訂提示詞（data/card_art_custom.json）不能被測試寫進去，也不能真的烘卡。
_env_os.environ["CARD_ART_CUSTOM_PATH"] = str(Path(_env_tmp.mkdtemp()) / "card_art_custom.json")
_env_os.environ["NO_CARD_BAKE"] = "1"
_env_os.environ["THUMB_CACHE_DIR"] = str(Path(_env_tmp.mkdtemp()) / "thumb-cache")
from server import (  # noqa: E402
    CKPT,
    Handler,
    allowed_client,
    build_workflow,
    ckpt_preview_path,
    comfy_view_query,
    convert_loras,
    first_image_src,
    image_error_code,
    inject_lora,
    list_ckpts,
    mask_ws,
    parse_allow_nets,
    parse_comfy_binary,
    resolve_ckpt,
    sse,
    ws_frame,
)
from lora_scan import preview_path, strip_angle_tags  # noqa: E402
import shutil  # noqa: E402
import server  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]

failed = 0


def ok(name: str, cond: bool, detail: str = "") -> None:
    global failed
    if not cond:
        failed += 1
        print(f"FAIL {name}" + (f"\n  {detail}" if detail else ""))
    else:
        print(f"ok   {name}")


blob = sse("progress", {"value": 3, "max": 25})
ok("sse is bytes", isinstance(blob, bytes))
text = blob.decode("utf-8")
ok("sse has event line", "event: progress\n" in text)
ok("sse has blank terminator", text.endswith("\n\n"))
payload = json.loads(text.split("data: ", 1)[1].strip())
ok("sse data json", payload == {"value": 3, "max": 25})

raw = struct.pack(">II", 1, 1) + b"\xff\xd8fakejpeg"
parsed = parse_comfy_binary(raw)
ok("jpeg preview parsed", parsed == ("image/jpeg", b"\xff\xd8fakejpeg"), str(parsed))

png = struct.pack(">II", 1, 2) + b"\x89PNG"
ok("png preview parsed", parse_comfy_binary(png) == ("image/png", b"\x89PNG"))
ok("short buffer ignored", parse_comfy_binary(b"xxxx") is None)
ok("unknown event ignored", parse_comfy_binary(struct.pack(">II", 9, 1) + b"x") is None)

frame = ws_frame(b"hello", opcode=1)
ok("client frame is masked", frame[1] & 0x80 == 0x80)
ok("unmask roundtrip", mask_ws(frame) == (1, b"hello"), str(mask_ws(frame)))


class _Req:
    def __init__(self, path: str) -> None:
        self.path = path


ok("static allows styles.css", Handler._static_dest(_Req("/styles.css")) is not None)
import mimetypes as _mt  # noqa: E402
ok("fonts are served as font/woff2 (Windows often lacks the type)", _mt.guess_type("x.woff2")[0] == "font/woff2" and _mt.guess_type("x.webp")[0] == "image/webp")
ok("static allows rules/rating.js", Handler._static_dest(_Req("/rules/rating.js")) is not None)
ok("static allows trace.js", Handler._static_dest(_Req("/trace.js")) is not None)
ok("static blocks ../web2", Handler._static_dest(_Req("/../web2/styles.css")) is None)
ok("static blocks encoded ..", Handler._static_dest(_Req("/%2e%2e/web2/styles.css")) is None)
# 靜態檔快取（_STATIC）沒有上限：圖、影片、音檔不留，卡冊捲完一輪才不會多佔七十幾 MB 到重開（2026-11-26）。
import server as _srv  # noqa: E402
_tmpd = Path(_env_tmp.mkdtemp())
(_tmpd / "a.webp").write_bytes(b"RIFF0000WEBPVP8 " + b"x" * 2000)
(_tmpd / "b.css").write_text("body{}" * 400, encoding="utf-8")
_h = Handler.__new__(Handler)
_img, _css = _h._cached_file(_tmpd / "a.webp"), _h._cached_file(_tmpd / "b.css")
ok("static cache: 圖照樣回得出內容，但不留在記憶體", _img["raw"].startswith(b"RIFF") and str(_tmpd / "a.webp") not in _srv._STATIC, str(list(_srv._STATIC)[-3:]))
ok("static cache: 樣式、程式照舊留著（還有 gzip）", str(_tmpd / "b.css") in _srv._STATIC and _css["gz"] is not None)

ok("view query ok", comfy_view_query("ComfyUI_1.png") == "filename=ComfyUI_1.png&subfolder=&type=output")
ok("view query keeps subfolder", comfy_view_query("a.png", "batch/out") == "filename=a.png&subfolder=batch%2Fout&type=output")
ok("view query rejects slash in name", comfy_view_query("a/b.png") is None)
ok("view query rejects .. name", comfy_view_query("..") is None)
ok("view query rejects .. subfolder", comfy_view_query("a.png", "../x") is None)
ok("view query rejects type", comfy_view_query("a.png", type_="etc") is None)
ok("view query rejects CR in name", comfy_view_query("a.png\r\nX-Injected: yes") is None)
ok("view query rejects NUL in subfolder", comfy_view_query("a.png", "out\x00") is None)
ok("http/1.1", Handler.protocol_version == "HTTP/1.1")
ok(
    "history becomes /api/image url",
    first_image_src({"outputs": {"9": {"images": [{"filename": "x.png", "type": "output"}]}}})
    == "/api/image?filename=x.png&subfolder=&type=output",
)
ok("empty history has no image", first_image_src({"outputs": {}}) is None)


class _Http:
    def __init__(self, code: int) -> None:
        self.code = code


ok("missing image is 404", image_error_code(_Http(404)) == 404)
ok("comfy down is 502", image_error_code(OSError("refused")) == 502)

nets = parse_allow_nets("")
ok("loopback allowed", allowed_client("127.0.0.1", nets))
ok("loopback net allowed", allowed_client("127.0.0.2", nets))
ok("tailscale allowed", allowed_client("100.79.212.103", nets))

# ComfyUI 退件（/prompt 400）翻成看得懂的話，不是「HTTP Error 400: Bad Request」。
_rej = server.comfy_rejection_text({
    "error": {"type": "prompt_outputs_failed_validation", "message": "Prompt outputs failed validation"},
    "node_errors": {"4": {"class_type": "CheckpointLoaderSimple", "errors": [
        {"type": "value_not_in_list", "message": "Value not in list", "details": "ckpt_name: 'gone.safetensors' not in ['a.safetensors']"}]}},
})
ok("comfy rejection: missing model named", "gone.safetensors" in _rej and "CheckpointLoaderSimple" in _rej and "#4" in _rej, _rej)
_rej2 = server.comfy_rejection_text({"error": {"type": "missing_node_type", "message": "Node 'FooNode' not found.", "extra_info": {"class_type": "FooNode"}}, "node_errors": {}})
ok("comfy rejection: missing custom node named", "FooNode" in _rej2 and "Install Missing Custom Nodes" in _rej2, _rej2)
_rej3 = server.comfy_rejection_text({"error": {"type": "prompt_outputs_failed_validation"}, "node_errors": {"13": {"class_type": "CheckpointLoaderSimple", "errors": [{"type": "value_not_in_list", "details": "ckpt_name: 'x.safetensors' not in []"}]}}})
ok("comfy rejection: no checkpoints at all says download one", "還沒有任何底模" in _rej3 and "x.safetensors" not in _rej3, _rej3)
_oom = server.comfy_exec_error_text({"node_type": "KSampler", "exception_message": "Allocation on device 0 would exceed allowed memory. (out of memory)\nCurrently allocated: 7.2 GiB"})
ok("comfy exec error: out of memory explained", "顯示卡記憶體不夠" in _oom and "KSampler" in _oom, _oom)
ok("comfy exec error: other errors keep the first line", server.comfy_exec_error_text({"node_type": "VAEDecode", "exception_message": "boom\nstack"}) == "ComfyUI 跑到一半出錯（VAEDecode）：boom")

# 卡面 manifest 送給瀏覽器時拿掉烘焙用的欄位，畫面要的欄位全留著。
_slim = json.loads(server.slim_card_manifest(json.dumps({
    "red hair": {"file": "red_hair.webp", "seed": 7, "positive": "1girl, red hair", "negative": "x", "rating": "general",
                 "thumb": True, "v": "abc", "mini": {"src": "abc", "w": {"160": "d"}}},
}).encode()))
ok("card manifest: build-only fields dropped", set(_slim["red hair"]) == {"file", "rating", "thumb", "v", "mini"}, str(_slim))
ok("card manifest: invalid JSON passes through", server.slim_card_manifest(b"not json") == b"not json")
ok("cgnat low allowed", allowed_client("100.64.0.1", nets))
ok("cgnat high allowed", allowed_client("100.127.255.254", nets))
ok("wifi blocked", not allowed_client("192.168.1.101", nets))
ok("hotspot blocked", not allowed_client("192.168.137.1", nets))
ok("wsl blocked", not allowed_client("172.17.64.1", nets))

ok("convert empty", convert_loras(None) == [])
ok("convert skips blank file", convert_loras([{"folder": "style", "file": ""}]) == [])
ok(
    "convert max two",
    len(convert_loras([
        {"folder": "style", "file": "a.safetensors"},
        {"folder": "Character", "file": "b.safetensors"},
        {"folder": "illus", "file": "c.safetensors"},
    ])) == 2,
)
ok(
    "convert subfolder uses backslash",
    convert_loras([{"folder": "Character/other", "file": "x.safetensors", "strength": 0.5}])
    == [(r"Character\other\x.safetensors", 0.5)],
)
ok("strip angle tags", strip_angle_tags("foo, <lora:bar:1>, baz") == "foo, baz")
ok("preview rejects slash in file", preview_path("style", "a/b.png") is None)
ok("preview rejects dotdot folder", preview_path("style/../Character", "a.png") is None)
ok("preview rejects unknown category", preview_path("not-a-folder", "a.png") is None)

wf = build_workflow("1girl", 1024, 1024, 1, [{"folder": "style", "file": "a.safetensors", "strength": 0.8}])
loaders = [n for n in wf.values() if n.get("class_type") == "LoraLoader"]
ok("workflow injects one lora", len(loaders) == 1)
ok("lora name has backslash", loaders[0]["inputs"]["lora_name"] == r"style\a.safetensors")
ok("sampler model is lora not ckpt", wf["35"]["inputs"]["model"][0] != "13")
ok("vae still ckpt", wf["85"]["inputs"]["vae"] == ["13", 2])
ok("clip encode uses lora", wf["36"]["inputs"]["clip"][0] != "13")

wf2 = {"13": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "x"}}}
wf2["36"] = {"class_type": "CLIPTextEncode", "inputs": {"text": "a", "clip": ["13", 1]}}
inject_lora(wf2, r"style\a.safetensors", 0.8)
inject_lora(wf2, r"Character\b.safetensors", 0.6)
lora_ids = [nid for nid, n in wf2.items() if n.get("class_type") == "LoraLoader"]
ok("two loras chained", len(lora_ids) == 2)
first, second = lora_ids
ok("second lora eats ckpt", wf2[second]["inputs"]["model"] == ["13", 0])
ok("first lora eats second", wf2[first]["inputs"]["model"] == [second, 0])
ok("cgnat below blocked", not allowed_client("100.63.255.255", nets))
ok("mapped tailscale allowed", allowed_client("::ffff:100.79.212.103", nets))
ok("mapped wifi blocked", not allowed_client("::ffff:192.168.1.101", nets))
ok("garbage blocked", not allowed_client("not-an-ip", nets))
ok("allow-all env", allowed_client("192.168.1.101", parse_allow_nets("0.0.0.0/0")))


class _BlockedConsole:
    def write(self, _text):
        raise AssertionError("HTTP access log touched the blocking console")


_handler = Handler.__new__(Handler)
_handler.address_string = lambda: "client"
_old_stderr = server.sys.stderr
try:
    server.sys.stderr = _BlockedConsole()
    try:
        _handler.log_message('"%s" %s', "GET /", "200")
    except AssertionError as exc:
        ok("HTTP requests never write to the Windows console", False, str(exc))
    else:
        ok("HTTP requests never write to the Windows console", True)
finally:
    server.sys.stderr = _old_stderr

import tempfile

td = Path(tempfile.mkdtemp())
(td / "alpha.safetensors").write_bytes(b"x")
(td / "beta.safetensors").write_bytes(b"x")
(td / "alpha.png").write_bytes(b"png")
(td / "notes.txt").write_text("no")
found = list_ckpts(td, "illurtrious")
ok("list skips non-ckpt", [x["file"] for x in found] == ["alpha.safetensors", "beta.safetensors"])
ok("list ckpt_name prefix", found[0]["ckpt_name"] == r"illurtrious\alpha.safetensors")
ok("list preview next to weights", found[0]["preview"] == "alpha.png")

_old_list_ckpts = server.list_ckpts
_old_models_from_comfy = server.models_from_comfy
try:
    server.list_ckpts = lambda: [
        {
            "file": "alpha.safetensors",
            "ckpt_name": r"illurtrious\alpha.safetensors",
            "title": "Alpha local title",
            "preview": "alpha.png",
        }
    ]
    server.models_from_comfy = lambda kind: [
        r"illurtrious\alpha.safetensors",
        r"extra\remote.safetensors",
    ]
    merged_ckpts, merged_source = server.checkpoints_for_ui()
    ok(
        "local previews do not hide Comfy extra_model_paths",
        [x["ckpt_name"] for x in merged_ckpts]
        == [r"illurtrious\alpha.safetensors", r"extra\remote.safetensors"],
        str(merged_ckpts),
    )
    ok("Comfy checkpoint source is reported", merged_source == "comfy", merged_source)
    ok("local checkpoint preview is attached", merged_ckpts[0]["preview"] == "alpha.png", str(merged_ckpts[0]))
finally:
    server.list_ckpts = _old_list_ckpts
    server.models_from_comfy = _old_models_from_comfy

ok("resolve by file", resolve_ckpt("beta.safetensors", found) == r"illurtrious\beta.safetensors")
ok("resolve by full name", resolve_ckpt(r"illurtrious\beta.safetensors", found) == r"illurtrious\beta.safetensors")
ok("resolve rejects parent", resolve_ckpt(r"..\evil.safetensors", found) == resolve_ckpt(None, found))
ok("preview rejects slash", ckpt_preview_path("a/b.png", td) is None)
ok("preview rejects dotdot", ckpt_preview_path("..", td) is None)
ok("preview allows sibling png", ckpt_preview_path("alpha.png", td) is not None)

# 舊 config.json：checkpointDir 指整個 checkpoints、另填 checkpointPrefix。
_ck_root = Path(tempfile.mkdtemp()) / "checkpoints"
(_ck_root / "illurtrious").mkdir(parents=True)
ok("old checkpointDir gains prefix subfolder", server._prefix_subdir(_ck_root, "illurtrious") == _ck_root / "illurtrious")
ok("checkpointDir already at prefix stays", server._prefix_subdir(_ck_root / "illurtrious", "illurtrious") == _ck_root / "illurtrious")
ok("checkpointDir without prefix subfolder stays", server._prefix_subdir(_ck_root, "other") == _ck_root)
ok("missing checkpointDir stays", server._prefix_subdir(td / "nope", "illurtrious") == td / "nope")


class _Client:
    def __init__(self, ip: str) -> None:
        self.client_address = (ip, 9)
        self.close_connection = False
        self.dumped = None

    def _json(self, code, obj):
        self.dumped = (code, obj)


wifi = _Client("192.168.1.101")
ok(
    "wifi handler 403",
    Handler._allowed(wifi) is False
    and wifi.close_connection
    and wifi.dumped == (403, {"ok": False, "error": "forbidden"}),
)
loop = _Client("127.0.0.1")
ok("loopback handler ok", Handler._allowed(loop) is True and loop.dumped is None)



# --- Telegram -------------------------------------------------------------

tg_dir = Path(tempfile.mkdtemp())
server._tg.update({"token": "", "chatId": "", "enabled": False, "sent": 0, "failed": 0, "lastError": ""})
server.TG_SECRETS = tg_dir / ".secrets" / "telegram.json"

st = server.tg_apply_config({"token": "123456:SECRET-TOKEN", "chatId": "@chan", "enabled": True})
ok("config saves", st["ok"] and st["configured"] and st["chatId"] == "@chan")
ok("config hides token", "token" not in st and st["tokenTail"] == "…OKEN")
ok("config never returns token body", "SECRET-TOKEN" not in json.dumps(st))
ok("secrets file written", server.TG_SECRETS.is_file())
ok(
    "secrets file holds token",
    json.loads(server.TG_SECRETS.read_text(encoding="utf-8"))["token"] == "123456:SECRET-TOKEN",
)

# 留空的 token 代表「沿用已存的」，不是「清掉」。
st = server.tg_apply_config({"token": "", "chatId": "@other", "enabled": False})
ok("blank token keeps old", server._tg["token"] == "123456:SECRET-TOKEN")
ok("blank token updates rest", st["chatId"] == "@other" and st["enabled"] is False)

ok("scrub hides token", server.tg_scrub("boom https://x/bot123456:SECRET-TOKEN/send") ==
   "boom https://x/bot***/send")

# 重讀檔案要拿回一樣的東西。
server._tg.update({"token": "", "chatId": "", "enabled": False})
server.tg_load()
ok("reload restores", server._tg["token"] == "123456:SECRET-TOKEN" and server._tg["chatId"] == "@other")

# caption：短的一則解決，長的把英文 POS 切出去。
short = server.tg_caption({"seed": 7, "width": 1024, "height": 1024, "zh": "藍髮", "en": "blue hair"})
ok("short caption one message", short == ("seed 7 · 1024x1024\n藍髮\nblue hair", ""))

long_en = ", ".join(["long english tag"] * 120)
cap, tail = server.tg_caption({"seed": 7, "width": 1024, "height": 1024, "zh": "藍髮", "en": long_en})
ok("long caption splits", tail == long_en and len(cap) <= server.TG_CAPTION_MAX)
ok("long caption keeps zh", cap == "seed 7 · 1024x1024\n藍髮")

# 中文 POS 自己就爆掉時要截斷，不能超過上限。
huge_zh = "字" * 3000
cap, tail = server.tg_caption({"seed": 1, "zh": huge_zh, "en": "x"})
ok("huge zh truncated", len(cap) <= server.TG_CAPTION_MAX and cap.endswith("…"))
ok("huge zh still tails en", tail == "x")

body, boundary = server.tg_multipart({"chat_id": "@chan", "caption": "hi"}, "a.png", b"\x89PNG", "image/png")
ok("multipart boundary used", body.startswith(("--" + boundary).encode()))
ok("multipart has chat_id", b'name="chat_id"' in body and b"@chan" in body)
ok("multipart has caption", b'name="caption"' in body and b"hi" in body)
ok("multipart has photo part", b'name="photo"; filename="a.png"' in body and b"\x89PNG" in body)
ok("multipart closes", body.endswith(("--" + boundary + "--\r\n").encode()))

# 路徑白名單：../ 這種進不了佇列。
server._tg.update({"token": "t", "chatId": "@c", "enabled": True})
ok("enqueue rejects bad name", server.tg_enqueue({"filename": "../etc/passwd"})["ok"] is False)
ok("enqueue rejects empty name", server.tg_enqueue({"filename": ""})["ok"] is False)

server._tg["enabled"] = False
ok("enqueue refuses when off", server.tg_enqueue({"filename": "a.png"})["ok"] is False)
server._tg.update({"token": "", "chatId": "", "enabled": True})
ok("enqueue refuses unconfigured", server.tg_enqueue({"filename": "a.png"})["ok"] is False)

server._tg.update({"token": "", "chatId": "", "enabled": False, "sent": 0, "failed": 0, "lastError": ""})
shutil.rmtree(tg_dir, ignore_errors=True)

# --- websocket 幀解析：逾時落在幀中間也不能掉格 ---------------------------
# Comfy 的預覽是幾百 KB 的二進位幀，會跨好幾個 TCP segment。取樣忙起來時
# gen_via_ws 的 2 秒 socket timeout 很容易剛好落在幀中間；舊的 _read() 是一個
# byte 一個 byte 從 buf 吃掉，逾時丟出去時已經吃掉的幀頭就永遠消失，之後每一幀
# 都錯位解讀 —— 那張圖不是超時十分鐘就是整條串流無聲卡死。


class ScriptedSock:
    """照劇本吐資料。bytes 就送出去，None 代表這一刻卡住（socket.timeout）。"""

    def __init__(self, script):
        self.script = list(script)

    def recv(self, _n):
        if not self.script:
            return b""
        item = self.script.pop(0)
        if item is None:
            raise socket.timeout()
        return item

    def settimeout(self, _t):
        pass


def server_frame(payload: bytes, opcode: int = 2) -> bytes:
    """Comfy → 我們的方向不遮罩，所以不能用 ws_frame()（那支是我們送出去用的）。"""
    n = len(payload)
    head = bytes([0x80 | opcode])
    if n < 126:
        head += bytes([n])
    elif n < 65536:
        head += bytes([126]) + struct.pack(">H", n)
    else:
        head += bytes([127]) + struct.pack(">Q", n)
    return head + payload


def drain(ws, tries: int = 200):
    """像 gen_via_ws 那樣：逾時就接住重來。"""
    for _ in range(tries):
        try:
            return ws.recv()
        except socket.timeout:
            continue
    raise AssertionError("recv 一直逾時")


preview = struct.pack(">II", 1, 1) + (b"\xff\xd8" + b"J" * 400)
wire = server_frame(preview)

ok("ws frame in one piece", drain(server.Ws(ScriptedSock([wire]))) == (2, preview))

# 每一個 byte 之間都卡一次 —— 幀頭、126 長度欄位、payload 全都被逾時切開。
split = []
for b in wire[:8]:
    split += [bytes([b]), None]
split += [wire[8:200], None, wire[200:]]
ok(
    "ws frame survives mid-frame timeouts",
    drain(server.Ws(ScriptedSock(split))) == (2, preview),
    "逾時落在幀中間時幀頭被吃掉了",
)

# 兩幀擠在同一個 TCP 段裡：第二幀要留在 buf 等下一次 recv。
two = server.Ws(ScriptedSock([server_frame(b"AA", 1) + server_frame(b"BBB", 1)]))
ok("ws two frames one chunk #1", drain(two) == (1, b"AA"))
ok("ws two frames one chunk #2", drain(two) == (1, b"BBB"))

# 長度欄位被讀成天文數字時要當場報錯，不能一路吞資料把記憶體吃光。
huge = bytes([0x82, 127]) + struct.pack(">Q", server.WS_FRAME_MAX + 1)
try:
    server.Ws(ScriptedSock([huge])).recv()
    ok("ws rejects absurd frame length", False, "沒有擋下來")
except ConnectionError as exc:
    ok("ws rejects absurd frame length", "too big" in str(exc), str(exc))

# 遮罩過的幀（我們自己送出去的格式）照樣解得開。
masked = ws_frame(b"hello", opcode=1)
ok("ws parses masked frame", drain(server.Ws(ScriptedSock([masked]))) == (1, b"hello"))

# 對面收線：讀不到東西要報 ws closed，不是安靜地回空幀。
try:
    server.Ws(ScriptedSock([])).recv()
    ok("ws closed raises", False, "沒有報錯")
except ConnectionError as exc:
    ok("ws closed raises", "closed" in str(exc), str(exc))


class HandshakeSock:
    def __init__(self):
        self.sent = []
        self.replied = False

    def settimeout(self, _t):
        pass

    def sendall(self, data):
        self.sent.append(data)

    def recv(self, _n):
        if self.replied:
            return b""
        self.replied = True
        return b"HTTP/1.1 101 Switching Protocols\r\n\r\n"


_raw_tls_sock = HandshakeSock()
_tls_wrapped = []


class FakeSslContext:
    def wrap_socket(self, sock, server_hostname=None):
        _tls_wrapped.append((sock, server_hostname))
        return sock


class FakeSslModule:
    @staticmethod
    def create_default_context():
        return FakeSslContext()


_old_create_connection = server.socket.create_connection
_had_ssl = hasattr(server, "ssl")
_old_ssl = getattr(server, "ssl", None)
try:
    server.socket.create_connection = lambda *_a, **_k: _raw_tls_sock
    server.ssl = FakeSslModule()
    server.ws_connect("https://gpu.example:8188", "client", timeout=1)
    ok(
        "https Comfy websocket is wrapped in TLS",
        _tls_wrapped == [(_raw_tls_sock, "gpu.example")],
        str(_tls_wrapped),
    )
finally:
    server.socket.create_connection = _old_create_connection
    if _had_ssl:
        server.ssl = _old_ssl
    else:
        del server.ssl

_proxy_sock = HandshakeSock()
try:
    server.socket.create_connection = lambda *_a, **_k: _proxy_sock
    server.ws_connect("http://[::1]:8188/comfy", "client id", timeout=1)
    request = b"".join(_proxy_sock.sent).decode("ascii")
    ok("websocket keeps reverse-proxy base path", request.startswith("GET /comfy/ws?clientId=client%20id HTTP/1.1"), request)
    ok("IPv6 websocket Host header is bracketed", "Host: [::1]:8188\r\n" in request, request)
finally:
    server.socket.create_connection = _old_create_connection

multi_history = {
    "outputs": {
        "2": {"images": [{"filename": "preview.png", "subfolder": "", "type": "temp"}]},
        "9": {"images": [{"filename": "final.png", "subfolder": "", "type": "output"}]},
    }
}
ok(
    "preferred output node returns the final image",
    "filename=final.png" in (first_image_src(multi_history, {"9"}) or ""),
    str(first_image_src(multi_history, {"9"})),
)

# === /api/image 的快取：鑰匙必須是內容，不能是檔名 =============================
# ComfyUI 的 SaveImage 依輸出資料夾現有檔案編號，資料夾清空後編號從頭開始，
# 檔名就會重複。舊版送的是一天份的 max-age，於是瀏覽器連問都不問，直接拿同檔名
# 的舊圖顯示 —— 使用者看到的是「之前生成過的圖」。
# 現在的規則：ETag 一律是內容雜湊；整年快取只給網址上帶著內容指紋（h=）而且對得上的
# —— 內容一換網址就換，不會再拿到舊圖；指紋對不上（檔名被別張圖用掉）回 404，不拿別張頂替。
_img_src = inspect.getsource(server.Handler._serve_comfy_image)
_img_headers = [
    ln for ln in _img_src.splitlines()
    if "send_header" in ln and not ln.lstrip().startswith("#")
]
_img_joined = chr(10).join(_img_headers)
ok("handler 裡不另寫 max-age：快取規則只走 image_cache_policy()", "max-age" not in _img_joined, _img_joined)
ok("有回 ETag", "ETag" in _img_joined)
ok("有處理 If-None-Match", "If-None-Match" in _img_src)
ok("ETag 算在內容上而不是檔名上", "image_digest(raw)" in inspect.getsource(server.comfy_image) and "image_cache_policy(want, digest)" in _img_src)

_d = server.image_digest(b"same bytes")
ok("沒帶指紋的舊網址：每次回來驗證", server.image_cache_policy("", _d) == (200, "private, no-cache"))
_st, _cc = server.image_cache_policy(_d[: server.IMAGE_HASH_LEN], _d)
ok("帶著對得上的指紋：整年快取", _st == 200 and "immutable" in _cc and "max-age=31536000" in _cc, _cc)
ok(
    "指紋對不上（輸出資料夾清過、檔名換成別張）：404，不拿別張頂替",
    server.image_cache_policy(server.image_digest(b"other")[: server.IMAGE_HASH_LEN], _d)[0] == 404,
)
ok(
    "指紋只收 8～40 個十六進位字",
    server.valid_image_hash(_d[:16]) and not server.valid_image_hash("zz" * 8) and not server.valid_image_hash("abc123"),
)

_real_api = server.api
_real_webp_dir = server.WEBP_DIR
import tempfile as _tempfile  # noqa: E402

server.WEBP_DIR = Path(_tempfile.mkdtemp(prefix="webp-cache-test-"))
try:
    server.api = lambda method, path, data=None, timeout=60: b"PNG BYTES" if path.startswith("/view?") else None
    _src = "/api/image?filename=x.png&subfolder=&type=output"
    _got = server.with_content_hash(_src)
    ok("出圖完成的網址帶上內容指紋", _got == _src + "&h=" + server.image_digest(b"PNG BYTES")[:16], _got)
    ok("已經帶指紋的不再加一次", server.with_content_hash(_got) == _got)
    ok("_job 送出去的網址就是帶指紋的", server._job(1, 64, 64, "p", _src)["image"] == _got)

    def _down(*a, **k):
        raise OSError("comfy down")

    server.api = _down
    ok("拿不到圖就照舊回原本的網址，不擋住出圖", server.with_content_hash(_src) == _src)
    ok("webp 轉不出來就回 None（改送原圖）", server.comfy_webp("filename=x.png&subfolder=&type=output", "f" * 40) is None)

    _calls = []

    def _webp(method, path, data=None, timeout=60):
        _calls.append(path)
        return b"RIFF....WEBPVP8 "

    server.api = _webp
    _q = "filename=y.png&subfolder=&type=output"
    _a = server.comfy_webp(_q, "a" * 40)
    _b = server.comfy_webp(_q, "a" * 40)
    ok("webp 用 ComfyUI 的 preview 轉", _a == b"RIFF....WEBPVP8 " and "preview=webp%3B85" in _calls[0], str(_calls))
    ok("同一張圖只轉一次（快取鑰匙是內容雜湊）", _a == _b and len(_calls) == 1, str(_calls))
    ok("轉好的存到硬碟", (server.WEBP_DIR / ("a" * 40 + ".webp")).read_bytes() == _a)
    server._WEBP_CACHE.clear()  # 當作伺服器重開：記憶體裡的沒了
    _c = server.comfy_webp(_q, "a" * 40)
    ok("伺服器重開後從硬碟拿，不再請 ComfyUI 轉", _c == _a and len(_calls) == 1, str(_calls))

    # ComfyUI 沒開：成品小圖拿本機轉過的那份；剛確認過沒開的幾秒內不再每張各等 2 秒。
    import io as _io0  # noqa: E402
    import urllib.error as _ue  # noqa: E402

    def _image_try(query):
        h = server.Handler.__new__(server.Handler)
        h.path, h.headers, h.wfile, h.close_connection = "/api/image?filename=y.png&subfolder=&type=output" + query, {}, _io0.BytesIO(), False
        got = {}
        h._json = lambda code, body, *a, **k: got.update(code=code)
        h.send_response = lambda code, *a: got.update(code=code)
        h.send_header = lambda k, v: got.update({k: v})
        h.end_headers = lambda: None
        h._serve_comfy_image()
        return got, h.wfile.getvalue()

    _asked = []

    def _comfy_says(exc):
        def view(q, **k):
            _asked.append(q)
            raise exc
        return view

    _saved_img = (server.comfy_image, server.comfy_base)
    try:
        server.comfy_base = lambda *a, **k: "http://comfy.test"
        server.comfy_image = _comfy_says(_ue.URLError(ConnectionRefusedError("refused")))
        _g, _body = _image_try("&fmt=webp&h=" + "a" * 16)
        ok("ComfyUI 沒開：小圖用本機轉過的那份，照樣整年快取", _g["code"] == 200 and _body == _a and "immutable" in _g["Cache-Control"] and len(_calls) == 1, str(_g))
        _g, _ = _image_try("&fmt=webp&h=" + "b" * 16)
        ok("ComfyUI 沒開、本機也沒有：502（不是 404，不算刪掉）", _g["code"] == 502, str(_g))
        ok("剛確認過沒開：後面的小圖不再去連", len(_asked) == 1, str(_asked))
        ok("沒帶指紋的舊網址不猜", _image_try("&fmt=webp")[0]["code"] == 502)
        ok("開原圖照舊去問 ComfyUI", _image_try("&h=" + "a" * 16)[0]["code"] == 502 and len(_asked) == 2, str(_asked))
        server._COMFY_REFUSED["t"] = -1e9
        for _code, _want in ((404, 404), (503, 502)):
            server.comfy_image = _comfy_says(_ue.HTTPError("http://comfy.test/view", _code, "x", {}, None))
            ok(f"ComfyUI 回 {_code}：不拿本機那份頂替", _image_try("&fmt=webp&h=" + "a" * 16)[0]["code"] == _want)
        ok("ComfyUI 有回話就不算沒開", not server.comfy_just_refused("http://comfy.test"))
    finally:
        server.comfy_image, server.comfy_base = _saved_img
        server._COMFY_REFUSED.update(base="", t=-1e9)
finally:
    server.api = _real_api
    server._WEBP_CACHE.clear()
    shutil.rmtree(server.WEBP_DIR, ignore_errors=True)
    server.WEBP_DIR = _real_webp_dir


# === 不能用的角色、未成年字：伺服器最後一道 ====================================
_bip = server.banned_in_prompt
_ban = server.character_ban()
ok("詞庫的 characterBan 讀得到", "anya (spy x family)" in _ban, str(len(_ban)))
ok("跳脫括號、底線、權重括號都認得出被 ban 的角色",
   _bip(r"1girl, anya \(spy x family\), smile") == ["anya (spy x family)"]
   and _bip("(anya_(spy_x_family):1.2)") == ["anya (spy x family)"], str(_bip("(anya_(spy_x_family):1.2)")))
ok("loli、shota 照擋", _bip("1girl, loli, shota") == ["loli", "shota"])
_minor = [
    "aged down", "onee-shota", "oppai loli", "baby", "kodomo doushi",
    "toddlercon", "toddlersex", "mother and child", "father and child",
    "carrying baby", "kindergarten uniform", "tomoeda elementary school uniform",
    "tokyo-3 middle school uniform",
    "mitakihara school uniform",
    "tokiwadai school uniform",
    "nanamori school uniform",
    "sakugawa school uniform",
    "nanairogaoka middle school uniform",
    "raimon",
    "pacifier",
    "diaper",
    "bib",
    "onesie",
    "training bra",
    "age progression",
    "age comparison",
    "parent and child",
    "father and son",
    "children",
    "child carry",
    "child",
]
_minor_prompt = "1girl, " + ", ".join(f"({t.replace(' ', '_')}:1.1)" for t in _minor)
ok("十五個新封鎖字都擋得到（底線、權重括號），含 children、child", _bip(_minor_prompt) == _minor, str(_bip(_minor_prompt)))
# 半形逗號以外的分隔（2026-12-24）：全形逗號、分號、換行、直線、BREAK 都切得開；句點、BREAK 黏在字裡不切。
_sep_missed = [p for p in (
    "1girl，pacifier，smile", "1girl；pacifier；smile", "1girl; pacifier; smile", "1girl\npacifier\nsmile", "1girl, smile\r\npacifier, hat",
    "1girl BREAK pacifier, smile", "smile BREAK\npacifier", "[pacifier|hat]", "hat|(pacifier:1.2)", "(smile; pacifier:1.2)", "1girl，(((pacifier)))；hat",
    "smile;Pacifier", "1girl BREAK (pacifier:1.3) BREAK smile",
) if _bip(p) != ["pacifier"]]
ok("禁用字用別的符號隔開也擋得到", _sep_missed == [], str(_sep_missed))
ok("別的符號隔開：底線、跳脫括號、權重照樣還原", _bip("1girl；(anya_\\(spy_x_family\\):1.2)\nTraining_Bra") == ["anya (spy x family)", "training bra"], str(_bip("1girl；(anya_\\(spy_x_family\\):1.2)\nTraining_Bra")))
ok("換行斷在字中間照舊認得；同一個字只報一次", _bip("training\nbra, pacifier; pacifier") == ["training bra", "pacifier"], str(_bip("training\nbra, pacifier; pacifier")))
ok("句點、句子裡的字、BREAK 黏在字裡：不切、不比整串", _bip("a girl with a pacifier. smile, xBREAKpacifier, chain-link fence, baby bottle, race bib") == [])
# 正常的牌一張都不能因為分隔符號被擋（表情牌有分號、直線）：原樣、帶權重、跳脫括號、底線都比過。
_lex_tags = [x["tag"] for x in json.loads((ROOT / "web" / "lexicon.json").read_text(encoding="utf-8"))["tags"]]
_hurt = []
for _t in _lex_tags:
    if _t.replace("_", " ").strip().lower() in server._HARD_BANNED or _t.replace("_", " ").strip().lower() in _ban:
        continue
    _esc = _t.replace("(", "\\(").replace(")", "\\)")
    _hurt += [w for w in (_t, f"({_esc}:1.2)", f"(({_esc}))", _esc.replace(" ", "_")) if _bip(w)]
ok("詞庫裡沒封鎖的牌，一張都不會被擋", len(_lex_tags) > 5000 and _hurt == [], f"{len(_lex_tags)} {_hurt[:8]}")
ok("babydoll 不會被 baby 誤擋", _bip("1girl, babydoll") == [])
ok("carrying、carrying person、princess carry、piggyback 照舊能送", _bip("carrying, carrying person, princess carry, piggyback") == [])
ok("mother and daughter、sisters、family 不是封鎖字", _bip("mother and daughter, sisters, family") == [])
ok("child's drawing、miniboy、mini person、brother and sister、teacher and student 不是封鎖字", _bip("child's drawing, miniboy, mini person, brother and sister, teacher and student") == [])
ok("school uniform、serafuku、gakuran 照舊能送", _bip("school uniform, serafuku, gakuran") == [])
ok("能用的角色不擋（自己的括號留著）", _bip("((makima (chainsaw man))), yor briar") == [])
try:
    server.prepare_workflow({"positive": "1girl, anya (spy x family)"})
    ok("被 ban 的角色送不出去", False)
except server.PromptBlocked as exc:
    ok("被 ban 的角色送不出去，訊息寫出是哪個字", "anya (spy x family)" in str(exc), str(exc))

# === HTML 裡自己的程式檔帶版本（versioned_html）==================================
# 走 Tailscale 時每次重新整理要把二十幾個 .js 逐一回來問；換成帶內容雜湊的網址就整年快取。
_V = {"boot.js": "aaaaaaaaaa", "engine.js": "bbbbbbbbbb", "app.js": "cccccccccc", "styles.css": "dddddddddd"}
_html = (
    '<!doctype html><html><head><meta charset="utf-8" />'
    '<link rel="icon" href="logo.svg" />'
    '<link rel="modulepreload" href="boot.js" />'
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=X" />'
    '<link rel="stylesheet" href="styles.css" />'
    '<link rel="stylesheet" href="missing.css" />'
    '<script type="importmap">{"imports": {"three": "./vendor/three.js"}}</script>'
    '</head><body><script type="module" src="app.js"></script></body></html>'
)
_out = server.versioned_html(_html, lambda rel: _V.get(rel), ["boot.js", "engine.js", "app.js"])
_maps = re.findall(r'<script type="importmap">(.*?)</script>', _out)
ok("import map 只有一份（原本的合併進來）", len(_maps) == 1, _out)
_m = json.loads(_maps[0]) if _maps else {}
ok("模組彼此 import 的網址對到帶版本的", _m.get("imports", {}).get("/engine.js") == "/engine.js?v=bbbbbbbbbb", str(_m))
ok("原本的 three.js 對照保留", _m.get("imports", {}).get("three") == "./vendor/three.js", str(_m))
ok(
    "import map 在所有 <link>／<script> 前面（預載的模組才不會先用舊網址載一份）",
    _out.find('type="importmap"') < _out.find("<link") and _out.find('type="importmap"') < _out.find('rel="modulepreload"'),
    _out,
)
ok("modulepreload、入口模組、樣式表都換成帶版本的網址",
   'href="boot.js?v=aaaaaaaaaa"' in _out and 'src="app.js?v=cccccccccc"' in _out and 'href="styles.css?v=dddddddddd"' in _out, _out)
ok("外部網址、找不到的檔、icon 都不動",
   'href="https://fonts.googleapis.com/css2?family=X"' in _out and 'href="missing.css"' in _out and 'href="logo.svg"' in _out, _out)
_classic = server.versioned_html('<head><script src="language.js"></script><script>var x=1</script></head>', lambda r: "eeeeeeeeee" if r == "language.js" else None, [])
ok("一般的 <script src> 也帶版本（擋在 head 裡，沒版本每次換頁都要回去問）；行內 script 不動",
   'src="language.js?v=eeeeeeeeee"' in _classic and "<script>var x=1</script>" in _classic, _classic)
ok("看不懂原本的 import map 就整頁照舊", server.versioned_html('<head><script type="importmap">{bad</script></head>', lambda r: "x", ["a.js"]) == '<head><script type="importmap">{bad</script></head>')
ok("第三方的 vendor 不收進 import map", not any(f.startswith("vendor/") or "/vendor/" in f for f in server.own_js_files()), str([f for f in server.own_js_files() if "vendor" in f][:3]))

# --- Discord embed ---------------------------------------------------------

NL = chr(10)
FENCE = "```"

dc_job = {
    "filename": "ComfyUI_00042_.png",
    "seed": 786465539,
    "width": 1024,
    "height": 1216,
    "zh": "1個女性、單人、長髮、排球服",
    "en": "1girl, solo, long hair, volleyball uniform, masterpiece",
}

# 檔名清洗：attachment:// 必須和上傳的檔名一字不差
ok("safe filename keeps a normal comfy name", server.dc_safe_filename("ComfyUI_00042_.png") == "ComfyUI_00042_.png")
ok("safe filename drops spaces and punctuation", " " not in server.dc_safe_filename("a b!c.png"))
ok("safe filename falls back when empty", server.dc_safe_filename("") == "shot.png")
ok("safe filename falls back when all stripped", server.dc_safe_filename("!!!") == "shot.png")

# code block 圍籬
fenced = server.dc_fence("abc", 100)
ok("fence wraps in a code block", fenced.startswith(FENCE + NL) and fenced.endswith(NL + FENCE))
ok("fence keeps short text intact", "abc" in fenced)
tight = server.dc_fence("x" * 500, 40)
ok("fence never exceeds the limit", len(tight) <= 40, f"len={len(tight)}")
ok("fence marks truncation", "…" in tight)
ok("fence still closed when truncated", tight.startswith(FENCE + NL) and tight.endswith(NL + FENCE))

# 版面：圖在第一個 embed，分欄與英文在第二個（Discord 把文字排在圖上面，拆開圖才會在最上面）
dc_full = dict(
    dc_job,
    source="墨池",
    rating="general",
    ckpt="Illustrious\\waiNSFWIllustrious_v140.safetensors",
    loras=[{"file": "style/ink_v2.safetensors", "strength": 0.8}],
)
pay = server.dc_payload(dc_full, server.dc_safe_filename(dc_full["filename"]))
hero = pay["embeds"][0]
ok("payload has no message content above the image", "content" not in pay)
ok("hero embed carries the accent colour", hero["color"] == server.DC_COLOR)
ok("hero embed shows the image inline", hero["image"]["url"] == "attachment://ComfyUI_00042_.png", hero["image"]["url"])
ok("hero embed has no text block above the image", "description" not in hero and "fields" not in hero)
ok("hero author line names the page and rating", hero["author"]["name"] == "墨池 · 全年齡", hero["author"]["name"])
foot = hero["footer"]["text"]
ok("footer has seed and size", foot.startswith("seed 786465539 · 1024×1216"), foot)
ok("footer drops model folder and extension", "waiNSFWIllustrious_v140" in foot and ".safetensors" not in foot and "Illustrious\\" not in foot, foot)
ok("footer lists lora with strength", "LoRA ink_v2 ×0.8" in foot, foot)
ok("embeds never share a url (would merge into a gallery)", all("url" not in e for e in pay["embeds"]))

detail = pay["embeds"][1]
names = [f["name"] for f in detail["fields"]]
ok("detail groups follow lexicon sections", names[:3] == ["人物", "外觀", "服裝"], str(names))
ok("detail puts the english pos last", names[-1] == "英文提示詞", str(names))
ok("english pos is copy-friendly in a code block", detail["fields"][-1]["value"].startswith(FENCE + NL))
ok("quality tags land in their own field", "畫質" in names, str(names))

# 權重、查不到的字
grouped = dict(server.dc_groups("(red hair:1.2), my_lora_trigger"))
ok("weights are stripped before lookup", grouped.get("外觀") == ["紅髮"], str(grouped))
ok("unknown tags go to 其他 as-is", grouped.get("其他") == ["my_lora_trigger"], str(grouped))

# 精簡：只剩圖那塊
compact = server.dc_payload(dc_full, "x.png", True)
ok("compact sends only the hero embed", len(compact["embeds"]) == 1 and "image" in compact["embeds"][0])

# Hires：金色、標題標出模式和倍率
hi = server.dc_payload(dict(dc_full, hires="Hires 深度 1.5×"), "x.png")
ok("hires uses the gold colour", all(e["color"] == server.DC_COLOR_HIRES for e in hi["embeds"]))
ok("hires label is the hero title", hi["embeds"][0]["title"] == "Hires 深度 1.5×")
ok("non-hires has no title", "title" not in hero)

# attachment:// 一定要對得上實際上傳的檔名
dirty = dict(dc_job, filename="a b!c.png")
fn = server.dc_safe_filename(dirty["filename"])
ok("attachment url matches the uploaded name", server.dc_payload(dirty, fn)["embeds"][0]["image"]["url"] == "attachment://" + fn)

# 沒有 seed / 尺寸 / 來源時的退路
bare = server.dc_payload({"filename": "x.png"}, "x.png")
ok("missing source falls back to 排字匣", bare["embeds"][0]["author"]["name"] == "排字匣")
ok("no footer when nothing to say", "footer" not in bare["embeds"][0])
ok("no detail embed when there is no text", len(bare["embeds"]) == 1)

# 上限
long_en = ", ".join(["some very long danbooru tag"] * 200)
big = server.dc_payload({"en": long_en}, "x.png")["embeds"][1]
ok("too-long english moves to the description", big["description"].startswith(FENCE + NL) and len(big["description"]) <= server.DC_DESC_MAX)
ok("every field stays under the field limit", all(len(f["value"]) <= server.DC_FIELD_MAX for f in big.get("fields", [])))

def dc_text_len(p):
    # Discord 的 6000 字算的是 title、description、欄位名與值、頁尾、作者名。
    n = 0
    for e in p["embeds"]:
        n += len(e.get("title", "")) + len(e.get("description", ""))
        n += len(e.get("footer", {}).get("text", "")) + len(e.get("author", {}).get("name", ""))
        n += sum(len(f["name"]) + len(f["value"]) for f in e.get("fields", []))
    return n


worst = server.dc_payload(dict(dc_full, en=long_en), "x.png")
ok("all embeds stay under discord's 6000 total", dc_text_len(worst) <= 6000, str(dc_text_len(worst)))

# multipart 仍然用 Discord 要的欄位名
dc_body, dc_boundary = server.tg_multipart(
    {"payload_json": "{}"}, "ComfyUI_00042_.png", b"\x89PNG", "image/png", field="files[0]"
)
ok("discord multipart uses files[0]", b'name="files[0]"' in dc_body)
ok("discord multipart carries payload_json", b'name="payload_json"' in dc_body)
ok("discord multipart keeps the filename", b'filename="ComfyUI_00042_.png"' in dc_body)
ok("discord multipart closes", dc_body.endswith(("--" + dc_boundary + "--" + chr(13) + NL).encode()))


# --- Discord webhook 模式 ------------------------------------------------
# 先把設定檔導去暫存目錄，跟上面 Telegram 同一個做法。這一段會改 server._dc，
# 而 dc_apply_config() 會寫檔 —— 現在的測試沒呼叫它，但只要有人補一條就會直接
# 蓋掉使用者真正的 .secrets/discord.json。這條防線要在那之前就先架好。
dc_dir = Path(tempfile.mkdtemp())
server.DC_SECRETS = dc_dir / ".secrets" / "discord.json"

# webhook 網址整條都是憑證，而且它決定圖送去哪台主機，所以驗證那一關是安全問題
# 不是體驗問題：貼錯一行的後果是成圖被 POST 到別人家。
GOOD_HOOK = "https://discord.com/api/webhooks/1234567890/abcdefghijklmnopqrstuvwxyz"
ok("webhook 收下正常的網址", server.dc_webhook_ok(GOOD_HOOK) == GOOD_HOOK)
ok("webhook 砍掉查詢字串與結尾斜線", server.dc_webhook_ok(GOOD_HOOK + "/?wait=true") == GOOD_HOOK)
ok("webhook 接受 discordapp.com", server.dc_webhook_ok(GOOD_HOOK.replace("discord.com", "discordapp.com")).endswith("uvwxyz"))
ok("webhook 空字串當作沒填", server.dc_webhook_ok("") == "")


def dc_rejects(url: str) -> bool:
    try:
        server.dc_webhook_ok(url)
        return False
    except RuntimeError:
        return True


ok("webhook 擋掉 http", dc_rejects(GOOD_HOOK.replace("https://", "http://")))
ok("webhook 擋掉別人的網域", dc_rejects(GOOD_HOOK.replace("discord.com", "evil.example")))
ok("webhook 擋掉相似網域", dc_rejects(GOOD_HOOK.replace("discord.com", "discord.com.evil.example")))
ok("webhook 擋掉不是 webhook 的路徑", dc_rejects("https://discord.com/api/v10/channels/1/messages"))
ok("webhook 擋掉少了 token 的網址", dc_rejects("https://discord.com/api/webhooks/1234567890"))

_dc_backup = dict(server._dc)
try:
    # webhook 模式：送到那個網址，而且**不可以**帶 Authorization。
    server._dc.update({"mode": "webhook", "webhook": GOOD_HOOK, "token": "botsecret", "channelId": "999"})
    url, headers = server.dc_endpoint()
    ok("webhook 模式送到 webhook 網址", url == GOOD_HOOK, url)
    ok("webhook 模式不帶 Authorization", "Authorization" not in headers, str(sorted(headers)))
    ok("webhook 模式仍帶 User-Agent", "User-Agent" in headers)
    ok("webhook 模式算設定好了", server.dc_status()["configured"] is True)

    # 佇列的「設定好了沒」必須和面板同一份。分兩份寫過一次就出事：面板用模式判斷、
    # 佇列寫死 bot 的條件，於是 webhook 模式下面板說「已設定」，每張圖卻被擋在
    # 佇列外，錯誤訊息還說「還沒設定」。這裡用空的 job：過得了設定這一關就會
    # 倒在「bad image query」，不會真的啟動背景執行緒。
    # 必須把 bot 的欄位清空才隔離得出 webhook 模式 —— 第一版沒清，
    # 舊的 bot 條件照樣成立，於是把判斷改回寫死也還是綠的（假綠）。
    server._dc.update({"token": "", "channelId": "", "enabled": True})
    queued = server.dc_enqueue({})
    ok(
        "webhook 模式的圖排得進佇列",
        queued.get("error") != "Discord 還沒設定或沒開",
        str(queued),
    )
    server._dc.update({"token": "botsecret", "channelId": "999", "enabled": False})

    # bot 模式：走 API 路徑，帶 Bot 認證。
    server._dc.update({"mode": "bot"})
    url, headers = server.dc_endpoint()
    ok("bot 模式走 channels 路徑", url == f"{server.DC_API}/channels/999/messages", url)
    ok("bot 模式帶 Bot 認證", headers.get("Authorization") == "Bot botsecret")

    # 設定不全時要講得出是缺什麼，而不是送出去才錯。
    server._dc.update({"mode": "webhook", "webhook": ""})
    ok("webhook 模式沒網址就不算設定好", server.dc_status()["configured"] is False)
    try:
        server.dc_endpoint()
        ok("webhook 模式沒網址會擋下來", False)
    except RuntimeError:
        ok("webhook 模式沒網址會擋下來", True)

    # 憑證不可以從錯誤訊息漏回前端 —— webhook 的 token 就在網址最後一段。
    server._dc.update({"mode": "webhook", "webhook": GOOD_HOOK})
    scrubbed = server.dc_scrub(f"HTTP 401 from {GOOD_HOOK}")
    ok("dc_scrub 遮掉整條 webhook 網址", GOOD_HOOK not in scrubbed, scrubbed)
    ok("dc_scrub 遮掉 webhook 的 token 段", "abcdefghijklmnopqrstuvwxyz" not in scrubbed, scrubbed)
    ok("dc_scrub 仍遮掉 bot token", "botsecret" not in server.dc_scrub("boom botsecret"))
finally:
    server._dc.clear()
    server._dc.update(_dc_backup)
# 這一段**必須排在下面的 sys.exit(1) 之前**。它原本寫在檔尾，也就是腳本已經
# 印完 ok、決定通過之後才跑 —— 印了 FAIL 也不會讓測試失敗。實際踩到了：
# 負向詞加了 cross-section／x-ray／uterus／inset 之後備援脫節，這條印了紅字，
# 整支卻還是 exit 0。它自己的註解說「沒有人會自然發現它壞掉」，
# 而它本身就待在沒有人會發現它壞掉的位置。
# 2026-09-28：基礎負面補上 loli、child、aged down。卡面本來就有這幾個字，
# 生圖用的這條以前沒有。順序接在 inset 後面。
# --- 備援負面字串不能跟 lexicon.json 脫節 -------------------------------------
# server._negative() 讀不到 lexicon.json 時會退回一個寫死的字串，而它的註解一直
#宣稱 merge_lexicon.NEGATIVE 是唯一來源。實際上它脫節了：正式那份已經把
# censor / extra fingers / fused fingers / missing fingers / extra limbs /
# disfigured / ugly 換成 Danbooru 的正名，備援還留著舊的，還多塞了
# loli / shota / teen / child —— 備援比正式嚴格，是最難查的那種不一致。
#
# 這條直接比對兩者。只有在檔案真的不見時才會用到備援，所以沒有人會自然發現它壞掉。
def _fallback_negative() -> str:
    src = (ROOT / "server.py").read_text(encoding="utf-8")
    at = src.index("# Last resort if lexicon.json is missing")
    ret = src.index("return (", at)
    end = src.index(chr(10) + "    )", ret)
    q = chr(34)
    return "".join(re.findall(q + "([^" + q + "]*)" + q, src[ret:end]))


_fb = [t.strip() for t in _fallback_negative().split(",") if t.strip()]
_live = [t.strip() for t in server.NEGATIVE.split(",") if t.strip()]
_requested_base_negative = [
    "worst quality", "bad quality", "worst detail", "sketch", "bad hands", "extra digits",
    "censored", "bar censor", "mosaic censoring", "watermark", "signature", "english text",
    "speech bubble", "3d", "photorealistic", "inset",
    "loli", "child", "aged down",
]
ok(
    "基礎 negative prompt 使用指定的 19 個 tag 且順序一致",
    _live == _requested_base_negative,
    f"實際為 {_live}",
)
ok(
    "server.py 的備援負面字串跟 lexicon.json 一致",
    _fb == _live,
    f"備援多了 {[t for t in _fb if t not in _live]}，少了 {[t for t in _live if t not in _fb]}",
)

# --- user workflow profiles -----------------------------------------------
import workflows as wfmod

wf_td = Path(tempfile.mkdtemp())
wfmod.DATA_DIR = wf_td / "workflows"
wfmod.SETTINGS_PATH = wf_td / "settings.json"

# LoRA discovery must use the same saved Comfy URL as ping/checkpoints/generation.
import os as _os  # noqa: E402
import urllib.request as _urllib_request  # noqa: E402

_old_comfy_env = _os.environ.pop("COMFY_API", None)
_old_urlopen = _urllib_request.urlopen
_lora_urls = []

class _LoraResponse:
    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self):
        return json.dumps({"LoraLoader": {"input": {"required": {"lora_name": [["style\\saved.safetensors"], {}]}}}}).encode()

def _lora_urlopen(req, timeout=0):
    _lora_urls.append((req.full_url, timeout))
    return _LoraResponse()

try:
    wfmod.set_comfy_api("http://saved.example:9191/base")
    _urllib_request.urlopen = _lora_urlopen
    names = server.lora_scan.lora_names_from_comfy()
    ok("LoRA discovery uses saved Comfy URL", _lora_urls == [("http://saved.example:9191/base/object_info/LoraLoader", 10)], str(_lora_urls))
    ok("LoRA discovery still parses names", names == ["style\\saved.safetensors"], str(names))

    # ComfyUI 的 LoRA Manager：分頁抓完、對成 /api/loras 的格式；lora_name = folder\檔名。
    _lm_pages = {
        1: {"items": [
            {"model_name": "Pretty Name", "file_name": "b", "file_path": "E:/loras/Character/sub/b.safetensors", "folder": "Character/sub",
             "preview_url": "/api/lm/previews?path=E%3A%2Floras%2FCharacter%2Fsub%2Fb.preview.mp4", "base_model": "Illustrious",
             "civitai": {"id": 22, "modelId": 11, "trainedWords": ["<lora:b:1> girl b, red dress", "smile"]}},
            {"model_name": "Hidden", "file_path": "E:/loras/style/x.safetensors", "folder": "style", "exclude": True},
        ], "total_pages": 2},
        2: {"items": [{"model_name": "", "file_path": "E:/loras/a.safetensors", "folder": "", "preview_url": "", "civitai": {}}], "total_pages": 2},
    }
    _lm_seen = []

    class _JsonResp:
        def __init__(self, data):
            self._b = json.dumps(data).encode()

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def read(self):
            return self._b

    def _lm_urlopen(req, timeout=0):
        url = req.full_url
        _lm_seen.append(url)
        page = int(url.split("page=")[1].split("&")[0])
        return _JsonResp(_lm_pages[page])

    _urllib_request.urlopen = _lm_urlopen
    raw = server.lora_scan.lora_manager_list("loras", "http://lm.example:8188")
    ok("LoRA Manager: every page is fetched", len(raw or []) == 3 and len(_lm_seen) == 2, str(_lm_seen))
    _keep_folders = list(server.lora_scan.LORA_FOLDERS)
    server.lora_scan.LORA_FOLDERS[:] = []
    lm = server.lora_scan.from_lora_manager(raw)
    server.lora_scan.LORA_FOLDERS[:] = _keep_folders
    names = [((i["folder"].replace("/", "\\") + "\\") if i["folder"] else "") + i["file"] for i in lm["items"]]
    ok("LoRA Manager: lora_name is folder\\file, excluded ones dropped", names == ["a.safetensors", "Character\\sub\\b.safetensors"], str(names))
    b = lm["items"][1]
    ok("LoRA Manager: trigger words without <lora:…>", b["trainedWords"] == ["girl b, red dress", "smile"], str(b["trainedWords"]))
    ok("LoRA Manager: title, base model, Civitai ids", (b["title"], b["base_model"], b["civitai"]) == ("Pretty Name", "Illustrious", {"modelId": 11, "versionId": 22}), str(b))
    ok("LoRA Manager: preview goes through this server, name keeps the video extension",
       b["previewUrl"].startswith("/api/lora-preview?lm=%2Fapi%2Flm%2Fpreviews%3F") and b["preview"] == "b.preview.mp4", str(b))
    ok("LoRA Manager: no preview, no previewUrl", lm["items"][0]["previewUrl"] is None and lm["items"][0]["preview"] is None)
    ok("LoRA Manager: only its preview endpoint is proxied",
       server.lora_scan.lm_preview_src("/api/lm/previews?path=x.png") and not server.lora_scan.lm_preview_src("/prompt") and not server.lora_scan.lm_preview_src("http://evil/api/lm/previews?"))

    def _lm_missing(req, timeout=0):
        raise _urllib_request.HTTPError(req.full_url, 404, "Not Found", {}, None)

    # LoRA Manager 的連結要是開網頁那台裝置連得到的：ComfyUI 只聽 127.0.0.1 時，手機（Tailscale）點了打不開 → 不給。
    import socket as _socket  # noqa: E402

    _only_local = _socket.socket()
    _only_local.bind(("127.0.0.1", 0))
    _only_local.listen()
    _lp = _only_local.getsockname()[1]
    _old_base = server.comfy_base
    server.comfy_base = lambda: f"http://127.0.0.1:{_lp}"
    server._REACH.clear()
    try:
        ok("LoRA Manager link: same machine uses 127.0.0.1", server.manager_url_for(f"127.0.0.1:8796", "/loras") == f"http://127.0.0.1:{_lp}/loras")
        _remote = server.manager_url_for("192.0.2.10:8796", "/loras")
        ok("LoRA Manager link: ComfyUI only on 127.0.0.1 → no link for another device", _remote == "", _remote)
    finally:
        server.comfy_base = _old_base
        _only_local.close()
        server._REACH.clear()

    _urllib_request.urlopen = _lm_missing
    ok("LoRA Manager not installed: list is None (falls back)", server.lora_scan.lora_manager_list("loras", "http://lm.example:8188") is None)
    ok("LoRA Manager not installed: count is None", server.lora_scan.lora_manager_count("http://lm.example:8188") is None)
finally:
    _urllib_request.urlopen = _old_urlopen
    if _old_comfy_env is not None:
        _os.environ["COMFY_API"] = _old_comfy_env

_PROFILE_WF = {
    "4": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "kept.safetensors"}},
    "6": {"class_type": "CLIPTextEncode", "inputs": {"text": "OLD POS", "clip": ["4", 1]}},
    "7": {"class_type": "CLIPTextEncode", "inputs": {"text": "OLD NEG", "clip": ["4", 1]}},
    "3": {
        "class_type": "KSampler",
        "inputs": {
            "seed": 1,
            "steps": 20,
            "cfg": 7,
            "sampler_name": "euler",
            "scheduler": "normal",
            "denoise": 1,
            "model": ["4", 0],
            "positive": ["6", 0],
            "negative": ["7", 0],
            "latent_image": ["5", 0],
        },
    },
    "5": {"class_type": "EmptyLatentImage", "inputs": {"width": 512, "height": 512, "batch_size": 1}},
    "8": {"class_type": "VAEDecode", "inputs": {"samples": ["3", 0], "vae": ["4", 2]}},
    "9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "x", "images": ["8", 0]}},
    "40": {"class_type": "ControlNetLoader", "inputs": {"control_net_name": "keep_me.safetensors"}},
}

builtin_wf, builtin_meta = server.prepare_workflow(
    {"positive": "1girl", "width": 512, "height": 512, "seed": 7}
)
ok("no workflowId uses builtin SaveImage 200", builtin_wf.get("200", {}).get("class_type") == "SaveImage")
ok("no workflowId uses builtin ckpt node 13", builtin_wf.get("13", {}).get("class_type") == "CheckpointLoaderSimple")
ok("builtin meta kind", builtin_meta.get("kind") == "builtin", str(builtin_meta))
ok("blank workflowId still builtin", server.prepare_workflow({"positive": "1girl", "workflowId": ""})[1].get("kind") == "builtin")

_prof = wfmod.save_profile(
    "case",
    _PROFILE_WF,
    {
        "positive": {"node": "6", "input": "text", "mode": "control"},
        "negative": {"node": "7", "input": "text", "mode": "keep"},
        "seed": {"node": "3", "input": "seed", "mode": "keep"},
        "checkpoint": {"node": "4", "input": "ckpt_name", "mode": "keep"},
    },
)
user_wf, user_meta = server.prepare_workflow(
    {
        "positive": "1girl, from profile",
        "negative": "SHOULD NOT",
        "seed": 99,
        "ckpt": "other.safetensors",
        "workflowId": _prof["id"],
        "width": 1024,
        "height": 1024,
    }
)
ok("profile kind", user_meta.get("kind") == "profile", str(user_meta))
ok("profile injects positive", user_wf["6"]["inputs"]["text"] == "1girl, from profile")
ok("profile keeps negative", user_wf["7"]["inputs"]["text"] == "OLD NEG")
ok("profile keeps seed", user_wf["3"]["inputs"]["seed"] == 1)
ok("profile keeps checkpoint", user_wf["4"]["inputs"]["ckpt_name"] == "kept.safetensors")
# 第五輪 Astra：種子設「不改」：完成資料、日誌記工作流裡真的那顆（1），不是墨池要求的 99。
ok("profile kept seed is what the log records", user_meta.get("seed") == 1, str(user_meta.get("seed")))
_latent = next((n for n in user_wf.values() if isinstance(n, dict) and n.get("class_type") == "EmptyLatentImage"), None)
ok("profile kept size is what the log records", _latent is None or (user_meta.get("width"), user_meta.get("height")) == (_latent["inputs"].get("width"), _latent["inputs"].get("height")), str((user_meta.get("width"), user_meta.get("height"), _latent and _latent["inputs"])))
ok("profile keeps ControlNet", user_wf["40"]["inputs"]["control_net_name"] == "keep_me.safetensors")
ok("profile does not grow builtin node 200", "200" not in user_wf)
ok(
    "on-disk original still OLD POS",
    json.loads((wfmod.DATA_DIR / _prof["id"] / "workflow.json").read_text(encoding="utf-8"))["6"]["inputs"]["text"]
    == "OLD POS",
)

_bare = wfmod.save_profile("bare", _PROFILE_WF, {})
ok("import without mapping auto-detects positive", wfmod.mapping_ready(wfmod.get_profile(_bare["id"])["mapping"]))
wfmod.update_mapping(_bare["id"], {})
try:
    server.prepare_workflow({"positive": "1girl", "workflowId": _bare["id"]})
    ok("unmapped profile refused", False)
except Exception as exc:
    ok("unmapped profile refused", "Positive" in str(exc) or "positive" in str(exc).lower() or "節點" in str(exc), str(exc))

try:
    server.prepare_workflow({"positive": "1girl", "workflowId": "no-such"})
    ok("missing profile refused", False)
except Exception as exc:
    ok("missing profile refused", True, str(exc))

# 種子：KSamplerAdvanced（noise_seed）、兩段式、Primitive 接過來的種子都要換；舊版存檔沒有 seed 設定的自動補。
import copy as _copy
_adv = _copy.deepcopy(_PROFILE_WF)
_adv["3"] = {"class_type": "KSamplerAdvanced", "inputs": {**{k: v for k, v in _PROFILE_WF["3"]["inputs"].items() if k != "seed"}, "noise_seed": 5}}
ok("seed: noise_seed detected", wfmod.suggest_mapping(_adv).get("seed", {}).get("input") == "noise_seed", str(wfmod.suggest_mapping(_adv).get("seed")))
_two = _copy.deepcopy(_PROFILE_WF)
_two["30"] = {"class_type": "KSampler", "inputs": {**_PROFILE_WF["3"]["inputs"], "seed": 7, "latent_image": ["3", 0]}}
_two["8"]["inputs"]["samples"] = ["30", 0]
_two_seed = wfmod.suggest_mapping(_two).get("seed") or {}
ok("seed: two samplers both controlled", _two_seed.get("mode") == "control" and len(_two_seed.get("also") or []) == 1, str(_two_seed))
_prim = _copy.deepcopy(_PROFILE_WF)
_prim["50"] = {"class_type": "PrimitiveInt", "inputs": {"value": 3}}
_prim["3"]["inputs"]["seed"] = ["50", 0]
ok("seed: linked primitive followed", (wfmod.suggest_mapping(_prim).get("seed") or {}).get("node") == "50", str(wfmod.suggest_mapping(_prim).get("seed")))
_legacy_map = wfmod.suggest_mapping(_two)
_legacy_map.pop("seed")
_legacy = wfmod.save_profile("legacy-two-pass", _two, _legacy_map)
_lw, _ = server.prepare_workflow({"positive": "1girl", "seed": 4242, "workflowId": _legacy["id"]})
ok("seed: legacy profile without seed setting gets every sampler seeded", _lw["3"]["inputs"]["seed"] == 4242 and _lw["30"]["inputs"]["seed"] == 4242, str((_lw["3"]["inputs"]["seed"], _lw["30"]["inputs"]["seed"])))
_lw2, _ = server.prepare_workflow({"positive": "1girl", "seed": 4242, "workflowId": _prof["id"]})
ok("seed: an explicit keep is still respected", _lw2["3"]["inputs"]["seed"] == 1)

# LoRA：沒有指定 LoRA 節點時，LoRA 面板選的接在底模後面；指定了就照指定。
_lr, _ = server.prepare_workflow({"positive": "1girl", "workflowId": _legacy["id"], "loras": [{"file": "a.safetensors", "strength": 0.6}]})
_lora_nodes = [k for k, n in _lr.items() if n["class_type"] == "LoraLoader"]
ok("lora: inserted after the checkpoint", len(_lora_nodes) == 1 and _lr[_lora_nodes[0]]["inputs"]["model"] == ["4", 0], str(_lora_nodes))
ok("lora: samplers and text encoders use the LoRA", _lr["3"]["inputs"]["model"] == [_lora_nodes[0], 0] and _lr["6"]["inputs"]["clip"] == [_lora_nodes[0], 1])
ok("lora: VAE still from the checkpoint", _lr["8"]["inputs"]["vae"] == ["4", 2])
_nolora, _ = server.prepare_workflow({"positive": "1girl", "workflowId": _legacy["id"]})
ok("lora: nothing inserted when none picked", not any(n["class_type"] == "LoraLoader" for n in _nolora.values()))

ok(
    "empty ckpt pool accepts a Comfy-style name",
    server.resolve_ckpt(r"extra\remote.safetensors", []) == r"extra\remote.safetensors",
)
ok(
    "empty ckpt pool still rejects parent",
    server.resolve_ckpt(r"..\evil.safetensors", []) == str(server.CKPT).replace("/", "\\"),
)

# === 沒選底模時：預設的不在這台 ComfyUI 就挑一個有的 ==============================
# 別台電腦從 GitHub 拉下來，ComfyUI 裡沒有作者的底模檔名，網頁第一次生圖沒選過底模就會被退件。
_pool = [
    {"ckpt_name": r"sd15\dreamshaper_8.safetensors", "file": "dreamshaper_8.safetensors"},
    {"ckpt_name": r"SDXL\animagineXL40_v4.safetensors", "file": "animagineXL40_v4.safetensors"},
]
ok("預設的底模不在：沒選時挑動漫 XL 的那個", server.resolve_ckpt(None, _pool) == r"SDXL\animagineXL40_v4.safetensors", server.resolve_ckpt(None, _pool))
ok("指定的底模已經不在：也退回挑出來的那個", server.resolve_ckpt(r"gone\old.safetensors", _pool) == r"SDXL\animagineXL40_v4.safetensors")
_withdef = _pool + [{"ckpt_name": str(server.CKPT).replace("/", "\\"), "file": str(server.CKPT).replace("/", "\\").split("\\")[-1]}]
ok("預設的底模在清單裡就用預設的", server.resolve_ckpt(None, _withdef) == str(server.CKPT).replace("/", "\\"))
ok("都不像動漫底模就用第一個", server.pick_default_ckpt([r"a\x.safetensors", r"b\y.safetensors"]) == r"a\x.safetensors")
ok("清單是空的回 None（呼叫端退回預設）", server.pick_default_ckpt([]) is None)

# === 預覽幀節流：遠端連線不被 2.5 MB 的預覽塞住 =====================================
ok("第一幀一定送", server.preview_due(0.0, 100.0, 0.6))
ok("間隔不到就不送", not server.preview_due(100.0, 100.3, 0.6))
ok("間隔到了就送", server.preview_due(100.0, 100.6, 0.6))
ok("gap=0 每一步都送", server.preview_due(100.0, 100.01, 0))
_ws_src = (ROOT / "server.py").read_text(encoding="utf-8")
ok("gen_via_ws 的預覽走 preview_due", "if not preview_due(last_pv, now):" in _ws_src)
ok("斷線時排隊中的那張從佇列拿掉", _ws_src.count('api("POST", "/queue", {"delete": [prompt_id]}') >= 1)

# === lora-push 長輪詢 ===============================================================
_ws_src2 = (ROOT / "server.py").read_text(encoding="utf-8")
ok("lora-push 有長輪詢（wait=N，最多 25 秒）", "_LORA_PUSH_COND.wait_for(" in _ws_src2 and "LORA_PUSH_MAX_WAIT = 25.0" in _ws_src2)
ok("推送一進來就叫醒等著的人", "_LORA_PUSH_COND.notify_all()" in _ws_src2)
ok("沒人接回的工作也從佇列拿掉（不只按停的）", "沒人接回來的也一樣要從佇列拿掉" in _ws_src2 and "                if self.cancelled:\n                    try:\n                        api(\"POST\", \"/queue\"" not in _ws_src2)

src = (ROOT / "server.py").read_text(encoding="utf-8")
ok(
    "gen no longer waits only on node 200",
    'd.get("node") not in (None, "200")' not in src,
)

# --- JSON API 也要 gzip -------------------------------------------------------
# 靜態檔早就有 gzip + ETag，JSON 這條路漏了：/api/loras 實測 518 KB（938 顆 LoRA，
# trainedWords 佔一半），gzip 5 級壓到 96 KB，花 5 ms。手機走 Tailscale 開 LoRA 選單
# 等的就是這 518 KB。小回應不壓（標頭比省下的還多），沒說收 gzip 的客戶端照原樣給。
import gzip as _gzip
import io as _io


class _JsonProbe:
    def __init__(self, accept):
        self.headers = {"Accept-Encoding": accept} if accept else {}
        self.sent = {}
        self.code = None
        self.wfile = _io.BytesIO()

    def send_response(self, code):
        self.code = code

    def send_header(self, k, v):
        self.sent[k] = v

    def end_headers(self):
        pass


def _json_via(accept, obj):
    probe = _JsonProbe(accept)
    Handler._json(probe, 200, obj)
    return probe, probe.wfile.getvalue()


_big = {"items": [{"file": f"lora_{i}.safetensors", "trainedWords": ["alpha beta gamma"] * 6} for i in range(400)]}
_probe, _body = _json_via("gzip, deflate, br", _big)
_gz = _probe.sent.get("Content-Encoding") == "gzip"
ok("大的 JSON 回應在客戶端收 gzip 時壓縮", _gz, str(_probe.sent))
if _gz:
    _plain = _gzip.decompress(_body)
    ok("壓縮後解開跟原本一模一樣", json.loads(_plain) == _big)
    ok("Content-Length 是壓縮後的長度", _probe.sent.get("Content-Length") == str(len(_body)))
    ok("壓縮後的回應標明 Vary: Accept-Encoding", _probe.sent.get("Vary") == "Accept-Encoding")
    ok("壓縮真的有省", len(_body) < len(_plain) / 3, f"{len(_body)} vs {len(_plain)}")

_probe, _body = _json_via(None, _big)
ok("客戶端沒說收 gzip 就不壓", "Content-Encoding" not in _probe.sent and json.loads(_body) == _big)

_probe, _body = _json_via("gzip", {"ok": True})
ok("小回應不壓", "Content-Encoding" not in _probe.sent and json.loads(_body) == {"ok": True})
ok("JSON 仍然不准快取", _probe.sent.get("Cache-Control") == "no-store")


def _ihdr(width: int, height: int) -> bytes:
    return (
        b"\x89PNG\r\n\x1a\n"
        + struct.pack(">I", 13)
        + b"IHDR"
        + struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    )


# === Hires：內建圖、倍率、上限、路徑、放大模型 =================================
_q = server.build_hires_workflow("1girl", 7, "quick", 1.5, "danbooru_hires/a.png", rating="explicit")
ok("quick LoadImage", _q["50"]["class_type"] == "LoadImage" and _q["50"]["inputs"]["image"] == "danbooru_hires/a.png")
ok("quick VAEEncode then LatentUpscaleBy", _q["51"]["class_type"] == "VAEEncode" and _q["52"]["class_type"] == "LatentUpscaleBy")
ok("quick nearest-exact", _q["52"]["inputs"]["upscale_method"] == "nearest-exact" and _q["52"]["inputs"]["scale_by"] == 1.5)
ok("quick has no pixel upscale nodes", "53" not in _q and "54" not in _q)
_ks = _q["60"]["inputs"]
ok(
    "quick sampler",
    _q["60"]["class_type"] == "KSampler"
    and _ks["steps"] == 20
    and _ks["cfg"] == 5
    and _ks["sampler_name"] == "euler_ancestral"
    and _ks["scheduler"] == "normal"
    and _ks["denoise"] == 0.5
    and _ks["latent_image"] == ["52", 0]
    and _ks["seed"] == 7,
    str(_ks),
)
ok("quick decode and save", _q["61"]["class_type"] == "VAEDecode" and _q["62"]["inputs"]["filename_prefix"] == "danbooru_case/hires")
ok("quick negative follows rating", _q["37"]["inputs"]["text"] == server.negative_for("explicit"))

_d = server.build_hires_workflow(
    "1girl",
    9,
    "deep",
    2.0,
    "danbooru_hires/b.png",
    upscale_model="RealESRGAN_x4plus_anime_6B.pth",
    loras=[{"file": "a.safetensors", "strength": 0.4}],
)
ok("deep loader", _d["51"]["class_type"] == "UpscaleModelLoader" and _d["51"]["inputs"]["model_name"].endswith("6B.pth"))
ok("deep ImageUpscaleWithModel", _d["52"]["class_type"] == "ImageUpscaleWithModel")
ok(
    "deep lanczos scale/4",
    _d["53"]["class_type"] == "ImageScaleBy"
    and _d["53"]["inputs"]["upscale_method"] == "lanczos"
    and _d["53"]["inputs"]["scale_by"] == 0.5,
    str(_d["53"]["inputs"]),
)
ok("deep encode after the pixel scale", _d["54"]["class_type"] == "VAEEncode" and _d["60"]["inputs"]["latent_image"] == ["54", 0])
ok("deep denoise 0.4", _d["60"]["inputs"]["denoise"] == 0.4 and _d["60"]["inputs"]["steps"] == 20 and _d["60"]["inputs"]["cfg"] == 5)
ok("deep lora rewires model and clip, not vae", _d["201"]["class_type"] == "LoraLoader" and _d["60"]["inputs"]["model"] == ["201", 0])
ok("deep clip goes through the lora", _d["36"]["inputs"]["clip"] == ["201", 1] and _d["54"]["inputs"]["vae"] == ["13", 2])

_old_cfg = server.CONFIG
server.CONFIG = {"hires": {"steps": 11, "cfg": 3, "denoise": 0.25}}
try:
    _over = server.build_hires_workflow("1girl", 1, "quick", 1.5, "danbooru_hires/a.png")
    _ok = _over["60"]["inputs"]
    ok("hires steps/cfg/denoise settings", _ok["steps"] == 11 and _ok["cfg"] == 3 and _ok["denoise"] == 0.25, str(_ok))
finally:
    server.CONFIG = _old_cfg

_hi = server.parse_hires({"mode": "quick", "scale": 9, "image": "/api/image?filename=a.png&type=output&h=abcdabcdabcdabcd"})
_lo = server.parse_hires({"mode": "deep", "scale": 0.2, "image": "/api/image?filename=a.png"})
_mid = server.parse_hires({"mode": "quick", "scale": "1.5", "image": "/api/image?filename=a.png&subfolder=batch&type=output"})
ok("scale clamps high", _hi["scale"] == 3.0, str(_hi))
ok("scale clamps low", _lo["scale"] == 1.25, str(_lo))
ok("scale keeps a number inside the range", _mid["scale"] == 1.5 and "subfolder=batch" in _mid["view"], str(_mid))
for _bad, _label in (("nope", "text"), (None, "none"), (float("nan"), "nan")):
    try:
        server.parse_hires({"mode": "quick", "scale": _bad, "image": "/api/image?filename=a.png"})
        ok(f"scale {_label} rejected", False)
    except server.HiresError as exc:
        ok(f"scale {_label} rejected", "不是數字" in str(exc), str(exc))
try:
    server.parse_hires({"mode": "fast", "scale": 1.5, "image": "/api/image?filename=a.png"})
    ok("mode rejected", False)
except server.HiresError as exc:
    ok("mode rejected", "quick" in str(exc), str(exc))
try:
    server.parse_hires({"mode": "quick", "scale": 1.5, "image": "https://evil.example/a.png"})
    ok("non /api/image rejected", False)
except server.HiresError as exc:
    ok("non /api/image rejected", "/api/image" in str(exc), str(exc))
for _bad_image, _label in (
    ("/api/image?filename=../a.png", "slash name"),
    ("/api/image?filename=a.png&subfolder=../x", "dotdot subfolder"),
    ("/api/image?filename=%2e%2e", "encoded dotdot"),
    ("/api/image?filename=a%2Fb.png", "encoded slash"),
):
    try:
        server.parse_hires({"mode": "quick", "scale": 1.5, "image": _bad_image})
        ok(f"path {_label} rejected", False)
    except server.HiresError as exc:
        ok(f"path {_label} rejected", "不合法" in str(exc), str(exc))

# 修臉（FaceDetailer）：走 hires 這條路的第三種方式；尺寸不變、欄位照 ComfyUI 說的填。
_fp = server.parse_hires({"mode": "face", "image": "/api/image?filename=a.png&type=output", "denoise": 0.3})
ok("face parses without a scale", _fp["mode"] == "face" and _fp["scale"] == 1.0 and _fp["sampling"] == {"denoise": 0.3}, str(_fp))
ok("face denoise default is gentler than hires", server.hires_defaults("face")["denoise"] < server.hires_defaults("deep")["denoise"])
_dets = ["bbox/hand_yolov8s.pt", "bbox/face_yolov8n.pt", "bbox/face_yolov8m.pt", "segm/person_yolov8m-seg.pt"]
ok("face detector prefers face_yolov8m", server.pick_face_detector(_dets) == "bbox/face_yolov8m.pt")
ok("face detector falls back to a smaller face model", server.pick_face_detector(["bbox/face_yolov8n_v2.pt", "bbox/hand_yolov8s.pt"]) == "bbox/face_yolov8n_v2.pt")
try:
    server.pick_face_detector(["bbox/hand_yolov8s.pt"])
    ok("face detector needs a face model", False)
except server.HiresError:
    ok("face detector needs a face model", True)
_fd_info = {"FaceDetailer": {"input": {"required": {}}}}
_det_info = {"UltralyticsDetectorProvider": {"input": {"required": {"model_name": [_dets]}}}}
_fs = server.face_status(lambda path: _fd_info if "FaceDetailer" in path else _det_info)
ok("face status ready with both nodes and a face model", _fs["ready"] and _fs["detector"] == "bbox/face_yolov8m.pt" and not _fs["why"], str(_fs))
_fs2 = server.face_status(lambda path: {} if "FaceDetailer" in path else _det_info)
ok("face status names the missing Impact Pack", not _fs2["ready"] and any("Impact Pack" in m for m in _fs2["missing"]), str(_fs2))
_fs3 = server.face_status(lambda path: _fd_info if "FaceDetailer" in path else {"UltralyticsDetectorProvider": {"input": {"required": {"model_name": [["bbox/hand_yolov8s.pt"]]}}}})
ok("face status names the missing face model", not _fs3["ready"] and any("face_yolov8m" in m for m in _fs3["missing"]), str(_fs3))
_fs4 = server.face_status(lambda path: {} if "FaceDetailer" in path else {})
ok("face status names the missing Subpack", any("Impact Subpack" in m for m in _fs4["missing"]), str(_fs4))
def _down(path):
    raise OSError("refused")
import json as _json_tags  # noqa: E402
import gen_log as _gl_tags  # noqa: E402
_lex_tags = [t["tag"] for t in _json_tags.loads((Path(__file__).resolve().parents[1] / "web" / "lexicon.json").read_text(encoding="utf-8"))["tags"]]
_esc = lambda t: t.replace("(", "\\(").replace(")", "\\)")  # noqa: E731
_bad_tags = []
for _t in _lex_tags:
    if _t in ("1girl", "smile"):
        continue
    for _form in (_t, f"({_t}:1.2)", _esc(_t), f"({_esc(_t)}:0.8)"):
        if _gl_tags.tags_of(f"1girl, {_form}, smile") != ["1girl", _t, "smile"]:
            _bad_tags.append(_form)
ok("gen_log.tags_of: every lexicon tag survives plain / weighted / escaped (star (sky), characters)", not _bad_tags, str(_bad_tags[:5]))
import server as _srv_h  # noqa: E402
_png_a = b"\x89PNG\r\n\x1a\n" + b"image a"
_ha = _srv_h.image_digest(_png_a)[:16]
ok("image_matches: same bytes / old URL without h pass, other bytes fail", _srv_h.image_matches(_png_a, _ha) and _srv_h.image_matches(b"x", "") and not _srv_h.image_matches(b"other", _ha))
ok("parse_hires keeps the fingerprint (h)", _srv_h.parse_hires({"mode": "face", "image": "/api/image?filename=a.png&h=" + _ha})["h"] == _ha)
try:
    _srv_h.parse_hires({"mode": "face", "image": "/api/image?filename=a.png&h=zz"})
    ok("parse_hires rejects a malformed fingerprint", False)
except _srv_h.HiresError:
    ok("parse_hires rejects a malformed fingerprint", True)
_cd = [_srv_h.inline_disposition(n) for n in ("case_00001_.png", "作品_00001_.png", "絵🎨.png")]
ok("Content-Disposition: ASCII names unchanged", _cd[0] == 'inline; filename="case_00001_.png"', _cd[0])
ok("Content-Disposition: CJK / emoji names encode to Latin-1 with filename*", all(c.encode("latin-1") for c in _cd) and "filename*=UTF-8''%E4%BD%9C%E5%93%81" in _cd[1], str(_cd))
import gen_log as _gl_page  # noqa: E402
_saved_load = _gl_page._load
_rows = [{"id": i, "at": 1000} for i in ("a", "b", "c")] + [{"id": "z", "at": 900}]
_gl_page._load = lambda: sorted(_rows, key=lambda r: (r["at"], r["id"]), reverse=True)
try:
    _p1 = _gl_page.page(2)
    _last = _p1["items"][-1]
    _p2 = _gl_page.page(2, _last["at"], _last["id"])
    _seen = [r["id"] for r in _p1["items"] + _p2["items"]]
    ok("genlog paging: same-millisecond entries across a page break are not skipped", sorted(_seen) == ["a", "b", "c", "z"] and len(_seen) == 4, str(_seen))
finally:
    _gl_page._load = _saved_load
_blocked = {r: _srv_h.blocked_asset(r) for r in ("cards/loli.webp", "cards/thumb/shota.webp", "cards/mini/LOLI.webp", "cards/mini/160/shota-243bdc4095.webp", "cards/_hard_banned/a.webp", "cards\\shota.webp", "cards/baby.webp", "cards/mini/160/oppai_loli-abcd1234.webp", "cards/lolita_fashion.webp", "cards/smile.webp", "cards/babydoll.webp", "cards/school_uniform.webp", "engine.js")}
ok("banned card art is never served (loli/shota/baby/oppai_loli, _hard_banned), lolita fashion and school uniform still are",
   all(_blocked[r] for r in list(_blocked)[:8]) and not any(_blocked[r] for r in list(_blocked)[8:]), str(_blocked))
ok("static_path refuses banned card art even if the file exists", _srv_h.static_path("cards/loli.webp") is None and _srv_h.static_path("cards/_hard_banned/loli.webp") is None)
for _tag in ["loli", "shota", *_minor]:
    _file = _tag.replace(" ", "_")
    for _rel in (f"cards/{_file}.webp", f"cards/thumb/{_file}.webp", f"cards/mini/160/{_file}-abcd1234.webp"):
        ok(f"banned card path is blocked: {_rel}", _srv_h.blocked_asset(_rel))
_slim = json.loads(_srv_h.slim_card_manifest(json.dumps({"loli": {"v": "a"}, "shota": {"v": "b"}, "children": {"v": "e"}, "oppai_loli": {"v": "f"}, "lolita fashion": {"v": "c"}, "smile": {"v": "d", "prompt": "x"}}).encode()))
ok("served card manifest drops banned entries, keeps the rest", sorted(_slim) == ["lolita fashion", "smile"], str(_slim))
import tempfile as _tf_si  # noqa: E402
# resolve()：macOS 的 /var 其實是 /private/var、Windows CI 的暫存路徑是短檔名（RUNNER~1）；
# 伺服器的 WEB 本來就是 resolve 過的，測試造的也要一樣，不然「在不在 WEB 裡」永遠對不上。
_si_web = Path(_tf_si.mkdtemp()).resolve()
(_si_web / "cards" / "thumb").mkdir(parents=True)
(_si_web / "cards" / "thumb" / "bob.webp").write_bytes(b"thumb")
(_si_web / "cards" / "thumb" / "both.webp").write_bytes(b"thumb")
(_si_web / "cards" / "both.webp").write_bytes(b"full")
_saved_web = (_srv_h.WEB, _srv_h.SHARED)
_srv_h.WEB = _srv_h.SHARED = _si_web
try:
    ok("card art: full image not downloaded yet -> its thumbnail stands in", _srv_h.static_path("cards/bob.webp") == (_si_web / "cards" / "thumb" / "bob.webp").resolve())
    ok("card art: full image present -> the full image", _srv_h.static_path("cards/both.webp") == (_si_web / "cards" / "both.webp").resolve())
    ok("card art: no full, no thumb -> 404 as before; non-card paths never stand in", _srv_h.static_path("cards/none.webp") is None and _srv_h.card_stand_in("engine.js") is None and _srv_h.card_stand_in("cards/thumb/a.webp") is None)
finally:
    _srv_h.WEB, _srv_h.SHARED = _saved_web
import struct as _st_nf  # noqa: E402
import zlib as _zl_nf  # noqa: E402


def _png_nf(w, h):
    ihdr = _st_nf.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    chunk = _st_nf.pack(">I", len(ihdr)) + b"IHDR" + ihdr + _st_nf.pack(">I", _zl_nf.crc32(b"IHDR" + ihdr))
    return b"\x89PNG\r\n\x1a\n" + chunk


_nf_entry = lambda n: {"outputs": {"62": {"images": [{"filename": "face_1.png", "subfolder": "danbooru_case", "type": "output"}]},
                                   _srv_h.FACE_CROPS_NODE: {"images": [{"filename": f"c{i}.png", "subfolder": "", "type": "temp"} for i in range(n)]}}}  # noqa: E731
ok("face fix: no face found -> the 64x64 empty crop is recognised", _srv_h.face_missed(_nf_entry(1), lambda q: _png_nf(64, 64)))
ok("face fix: a real crop (or several faces) is not 'missed'", not _srv_h.face_missed(_nf_entry(1), lambda q: _png_nf(768, 1024)) and not _srv_h.face_missed(_nf_entry(2), lambda q: _png_nf(64, 64)))
_saved_missed = _srv_h.face_missed
_srv_h.face_missed = lambda entry, fetch=None: True
try:
    try:
        _srv_h.finished_image(_nf_entry(1), {"62"}, {"mode": "face"})
        ok("face fix: no face -> error with the reason, not a fake 'done'", False)
    except RuntimeError as _e:
        ok("face fix: no face -> error with the reason, not a fake 'done'", "沒找到臉" in str(_e), str(_e))
    ok("Hires jobs are never checked for faces", _srv_h.finished_image(_nf_entry(1), {"62"}, {"mode": "quick"}).startswith("/api/image?filename=face_1.png"))
finally:
    _srv_h.face_missed = _saved_missed
ok("face workflow previews the refined crops (to tell 'no face found')", server.build_face_workflow("x", 1, "a.png", {}, "bbox/face_yolov8m.pt")[_srv_h.FACE_CROPS_NODE]["inputs"]["images"] == ["60", 1])
ok("SAM: prefer vit_b, then l, then h; none -> empty", _srv_h.pick_sam(["sam_vit_h_4b8939.pth", "sam_vit_b_01ec64.pth"]) == "sam_vit_b_01ec64.pth"
   and _srv_h.pick_sam(["sam_vit_l_0b3195.pth"]) == "sam_vit_l_0b3195.pth" and _srv_h.pick_sam([]) == "")
_wf_sam = server.build_face_workflow("x", 1, "a.png", {"sam_dilation": ["INT", {"default": 0}]}, "bbox/face_yolov8m.pt", sam="sam_vit_b_01ec64.pth")
_wf_nosam = server.build_face_workflow("x", 1, "a.png", {"sam_dilation": ["INT", {"default": 0}]}, "bbox/face_yolov8m.pt")
ok("SAM wired in with a dilated mask when ComfyUI has one",
   _wf_sam["56"]["class_type"] == "SAMLoader" and _wf_sam["60"]["inputs"]["sam_model_opt"] == ["56", 0] and _wf_sam["60"]["inputs"]["sam_dilation"] == _srv_h.SAM_DILATION)
ok("no SAM model: the face fix still works on the whole box", "56" not in _wf_nosam and "sam_model_opt" not in _wf_nosam["60"]["inputs"] and _wf_nosam["60"]["inputs"]["sam_dilation"] == 0)
# 修臉細節（工作流面板，2026-10-14）：預設、夾範圍、只在修臉時收、沒有 SAM 時不給 sam_*。
_fd_spec = {k: ["FLOAT" if isinstance(v["default"], float) else "INT", {"default": 0}] for k, v in _srv_h.FACE_DETAIL.items()}
_fd_def = server.build_face_workflow("x", 1, "a.png", _fd_spec, "bbox/face_yolov8m.pt", sam="sam_vit_b_01ec64.pth")["60"]["inputs"]
ok("face detail defaults reach FaceDetailer (threshold 0.45, crop 1.6, drop 12, SAM 16 / 0.93)",
   (_fd_def["bbox_threshold"], _fd_def["bbox_crop_factor"], _fd_def["drop_size"], _fd_def["bbox_dilation"], _fd_def["sam_dilation"], _fd_def["sam_threshold"]) == (0.45, 1.6, 12, 10, 16, 0.93))
_fd_set = server.build_face_workflow("x", 1, "a.png", _fd_spec, "bbox/face_yolov8m.pt", sampling={"bbox_threshold": 0.3, "bbox_crop_factor": 99, "drop_size": "x", "sam_dilation": 8}, sam="sam_vit_b_01ec64.pth")["60"]["inputs"]
ok("face detail overrides are used and clamped; junk falls back to the default",
   _fd_set["bbox_threshold"] == 0.3 and _fd_set["bbox_crop_factor"] == 5.0 and _fd_set["drop_size"] == 12 and _fd_set["sam_dilation"] == 8)
_fd_nosam = server.build_face_workflow("x", 1, "a.png", _fd_spec, "bbox/face_yolov8m.pt", sampling={"sam_dilation": 30})["60"]["inputs"]
ok("no SAM model: sam_* stay at the node default even if the page sent them", _fd_nosam["sam_dilation"] == 0 and _fd_nosam["sam_threshold"] == 0)
_img = "/api/image?filename=a.png&type=output"
ok("face detail is read only for the face fix, not for Hires",
   server.parse_hires({"mode": "face", "image": _img, "bbox_threshold": 0.4})["sampling"].get("bbox_threshold") == 0.4
   and "bbox_threshold" not in server.parse_hires({"mode": "quick", "scale": 1.5, "image": _img, "bbox_threshold": 0.4})["sampling"])
ok("/api/sampling tells the panel the face detail defaults and ranges",
   server.sampling_defaults()["faceDetail"]["bbox_crop_factor"] == 1.6 and server.sampling_defaults()["faceDetailLimits"]["sam_threshold"] == [0.5, 0.99])
import os as _os_op  # noqa: E402
import tempfile as _tf_op  # noqa: E402
_op_dir = Path(_tf_op.mkdtemp()) / "danbooru_case"
_op_dir.mkdir()
for _i, _name in enumerate(["case_00001_.png", "case_00002_.png", "hires_00001_.png", "face_00001_.png", "case_00003_.png", "mine_00001_.png", "case_00004_.webp"]):
    (_op_dir / _name).write_bytes(b"x")
    _os_op.utime(_op_dir / _name, (1000 + _i, 1000 + _i))
_old = [p.name for p in _srv_h.old_outputs(_op_dir, 3)]
ok("output: keep the newest N of our own images (case_/hires_/face_ .png), oldest go", _old == ["case_00002_.png", "case_00001_.png"], str(_old))
ok("output: other workflows' files and non-png are never touched; keep 0 = never", "mine_00001_.png" not in _old and "case_00004_.webp" not in _old and _srv_h.old_outputs(_op_dir, 0) == [])
# 留下的修臉 face_00001 是從 hires_00001 做的、hires_00001 是從 case_00001 做的：一路往回都留著。
_chain = _srv_h.old_outputs(_op_dir, 3, {"face_00001_.png": "hires_00001_.png", "hires_00001_.png": "case_00001_.png"})
ok("output: originals behind a kept Hires / face fix are kept too (restore, redo from original)", [p.name for p in _chain] == ["case_00002_.png"], str([p.name for p in _chain]))
ok("output: log entries point at danbooru_case files only", _srv_h._output_name("/api/image?filename=a.png&subfolder=danbooru_case&type=output") == "a.png"
   and _srv_h._output_name("/api/image?filename=a.png&subfolder=other&type=output") == "")
_saved_api_od, _saved_root_od, _saved_local_od = _srv_h.api, _srv_h.comfy_root_dir, _srv_h.comfy_is_local
_srv_h.comfy_is_local = lambda: True
# 絕對路徑照這台的作業系統寫（Windows 是 D:/…，macOS／Linux 是 /…）：CI 三種系統都跑。
_od_root = Path(Path.cwd().anchor) / "Comfy"
_od_abs = Path(Path.cwd().anchor) / "renders"
_srv_h.comfy_root_dir = lambda: _od_root
try:
    _srv_h.api = lambda m, p, timeout=None, **k: {"system": {"argv": ["main.py", "--output-directory", str(_od_abs)]}}
    _abs = _srv_h.comfy_output_dir()
    _srv_h.api = lambda m, p, timeout=None, **k: {"system": {"argv": ["main.py", "--output-directory", "out2"]}}
    _rel = _srv_h.comfy_output_dir()
    ok("output dir: --output-directory absolute is used as is, relative resolves against ComfyUI's root (not our cwd)", _abs == _od_abs and _rel == _od_root / "out2", str((_abs, _rel)))
finally:
    _srv_h.api, _srv_h.comfy_root_dir, _srv_h.comfy_is_local = _saved_api_od, _saved_root_od, _saved_local_od
_saved_op = (_srv_h.comfy_output_dir, _srv_h.move_to_trash, _srv_h.OUTPUT_KEEP)
_trashed = []
_srv_h.comfy_output_dir = lambda: _op_dir.parent
_srv_h.move_to_trash = lambda ps: _trashed.extend(p.name for p in ps) or len(ps)
_srv_h.OUTPUT_KEEP = 3
try:
    _os_op.environ.pop("NO_OUTPUT_PRUNE", None)
    ok("output: prune moves the old ones to the trash", _srv_h.prune_outputs() == 2 and sorted(_trashed) == sorted(_old), str(_trashed))
    _os_op.environ["NO_OUTPUT_PRUNE"] = "1"
    _trashed.clear()
    ok("output: NO_OUTPUT_PRUNE (tests) never touches output", _srv_h.prune_outputs() == 0 and not _trashed)
    _srv_h.schedule_output_prune(0)
    ok("output: a finished job only schedules a prune inside a real server (main), never on import", _srv_h._OUTPUT_PRUNE["timer"] is None)
finally:
    _srv_h.comfy_output_dir, _srv_h.move_to_trash, _srv_h.OUTPUT_KEEP = _saved_op
    _os_op.environ["NO_OUTPUT_PRUNE"] = "1"
ok("face status when ComfyUI is down", server.face_status(_down)["ready"] is False and "ComfyUI" in server.face_status(_down)["why"])
_saved_base, _saved_root = server.comfy_base, server.ROOT
_hint_root = Path(tempfile.mkdtemp())
server.ROOT = _hint_root
server.comfy_base = lambda: "http://127.0.0.1:8188"
_h1 = server.face_fix_hint()
(_hint_root / ".no-face-fetch").write_text("")
_h2 = server.face_fix_hint()
server.comfy_base = lambda: "http://100.64.0.2:8188"
_h3 = server.face_fix_hint()
server.comfy_base, server.ROOT = _saved_base, _saved_root
ok("face hint: local ComfyUI points to first-run setup", "第一次準備" in _h1 and "重開 ComfyUI" in _h1, _h1)
ok("face hint: chose never -> delete .no-face-fetch", ".no-face-fetch" in _h2, _h2)
ok("face hint: remote ComfyUI -> install on that computer", "別台" in _h3, _h3)
_spec = {
    "image": ["IMAGE"], "model": ["MODEL"], "clip": ["CLIP"], "vae": ["VAE"],
    "guide_size": ["FLOAT", {"default": 512}], "seed": ["INT", {"default": 0}], "steps": ["INT", {"default": 20}],
    "cfg": ["FLOAT", {"default": 8.0}], "sampler_name": [["euler", "euler_ancestral"]],
    "scheduler": ["COMBO", {"options": ["simple", "normal"]}], "positive": ["CONDITIONING"], "negative": ["CONDITIONING"],
    "denoise": ["FLOAT", {"default": 0.5}], "sam_detection_hint": [["center-1", "none"]], "bbox_detector": ["BBOX_DETECTOR"],
    "wildcard": ["STRING", {"multiline": True}], "brand_new_flag": ["BOOLEAN", {"default": True}],
}
_fw = server.build_face_workflow("1girl, smile", 9, "danbooru_hires/f.png", _spec, "bbox/face_yolov8m.pt",
                                 loras=[{"folder": "", "file": "style.safetensors", "strength": 0.7}], rating="general")
_fi = _fw["60"]["inputs"]
ok("face graph fills exactly the required inputs", set(_fi) == set(_spec), str(sorted(set(_fi) ^ set(_spec))))
ok("face graph wires image and detector", _fi["image"] == ["50", 0] and _fi["bbox_detector"] == ["55", 0] and _fw["55"]["inputs"]["model_name"] == "bbox/face_yolov8m.pt")
ok("face graph uses our widgets and its own defaults", _fi["guide_size"] == 768 and _fi["sampler_name"] == "euler_ancestral" and _fi["scheduler"] == "normal" and _fi["sam_detection_hint"] == "center-1" and _fi["brand_new_flag"] is True and _fi["wildcard"] == "", str(_fi))
ok("face graph keeps the seed and gentle denoise", _fi["seed"] == 9 and _fi["denoise"] == server.hires_defaults("face")["denoise"])
ok("face graph saves under danbooru_case/face", _fw["62"]["inputs"]["filename_prefix"] == "danbooru_case/face" and _fw["62"]["inputs"]["images"] == ["60", 0])
_lora_ids = [k for k, n in _fw.items() if n["class_type"] == "LoraLoader"]
ok("face graph runs the shot's LoRA on the detailer model", len(_lora_ids) == 1 and _fi["model"] == [_lora_ids[0], 0] and _fi["clip"] == [_lora_ids[0], 1], str(_fi.get("model")))

_pool = [
    "4x-UltraSharp.pth",
    "packs/4x-AnimeSharp.pth",
    r"esrgan\RealESRGAN_x4plus_anime_6B.pth",
]
ok(
    "model pick prefers the configured name",
    server.pick_upscale_model(_pool, "4x-UltraSharp.pth") == "4x-UltraSharp.pth",
)
ok(
    "model pick then the 6B file",
    server.pick_upscale_model(_pool, "") == r"esrgan\RealESRGAN_x4plus_anime_6B.pth",
)
ok(
    "model pick then an anime 4x",
    server.pick_upscale_model(["4x-UltraSharp.pth", "packs/4x-AnimeSharp.pth"], "") == "packs/4x-AnimeSharp.pth",
)
ok(
    "model pick then any 4x",
    server.pick_upscale_model(["2x.pth", "foo/4x-UltraSharp.pth"], "") == "foo/4x-UltraSharp.pth",
)
try:
    server.pick_upscale_model(["2x.pth"], "")
    ok("model pick explains when nothing matches", False)
except server.HiresError as exc:
    ok(
        "model pick explains when nothing matches",
        str(exc) == "Comfy 沒有放大模型，深度 Hires 做不了；快速 Hires 不需要",
        str(exc),
    )

for _w, _h, _scale, _mode in ((1024, 1024, 1.25, "quick"), (1000, 803, 1.37, "quick"), (832, 1216, 1.5, "deep"), (640, 480, 2.0, "deep")):
    _ow, _oh = server.hires_output_size(_w, _h, _scale, _mode)
    ok(f"output multiple of 8 {_mode} {_w}x{_h}", _ow % 8 == 0 and _oh % 8 == 0 and _ow >= 8 and _oh >= 8, f"{_ow}x{_oh}")

_saved_api = server.api
_saved_upload = server.comfy_upload_image
_saved_models = server.models_from_comfy
_saved_hires_dir = server.hires_input_dir
# 放大測試會順手清上傳目錄。指到暫存，不要碰到本機 Comfy 的 input。
server.hires_input_dir = lambda checkpoint_dir=None: Path(_tempfile.mkdtemp(prefix="hires-prune-test-"))


class _HiresHold:
    png = _ihdr(64, 64)
    uploads = 0
    model_calls = 0


def _hires_api(method, path, data=None, timeout=60):
    if method == "GET" and str(path).startswith("/view?"):
        return _HiresHold.png
    if method == "GET" and path == "/queue":
        return {"queue_running": [], "queue_pending": []}
    raise AssertionError((method, path))


def _hires_upload(raw, filename):
    _HiresHold.uploads += 1
    return "danbooru_hires/" + filename


def _hires_models(kind):
    # resolve_ckpt 也會來問 checkpoints。這裡只計深度放大要的那一份。
    if kind != "upscale":
        return ["fake.safetensors"]
    _HiresHold.model_calls += 1
    return [r"esrgan\RealESRGAN_x4plus_anime_6B.pth", "4x-UltraSharp.pth"]


server.api = _hires_api
server.comfy_upload_image = _hires_upload
server.models_from_comfy = _hires_models
try:
    _HiresHold.png = _ihdr(32, 48)
    _wf, _meta = server.prepare_workflow(
        {
            "positive": "1girl",
            "seed": 4,
            "workflowId": "no-such-profile",
            "hires": {"mode": "quick", "scale": 1.25, "image": "/api/image?filename=out.png&type=output"},
        }
    )
    ok("hires ignores workflowId", _meta.get("kind") == "hires" and _wf["50"]["class_type"] == "LoadImage", str(_meta))
    ok("quick output size is the upscaled size", (_meta["width"], _meta["height"]) == (40, 64), str(_meta))
    ok("quick meta hires", _meta.get("hires") == {"mode": "quick", "scale": 1.25}, str(_meta.get("hires")))
    ok("quick does not ask for an upscale model", _HiresHold.model_calls == 0, str(_HiresHold.model_calls))
    _uploads_before_limit = _HiresHold.uploads
    _HiresHold.png = _ihdr(1024, 1024)
    try:
        server.prepare_workflow(
            {
                "positive": "1girl",
                "seed": 1,
                "hires": {"mode": "quick", "scale": 3, "image": "/api/image?filename=big.png"},
            }
        )
        ok("over-limit quick says the max scale", False)
    except server.HiresError as exc:
        ok("over-limit quick says the max scale", str(exc).startswith("這張最多放大到 ×"), str(exc))
    _HiresHold.png = _ihdr(4000, 4000)
    try:
        server.prepare_workflow(
            {
                "positive": "1girl",
                "seed": 1,
                "hires": {"mode": "quick", "scale": 1.25, "image": "/api/image?filename=huge.png"},
            }
        )
        ok("already over the cap", False)
    except server.HiresError as exc:
        ok("already over the cap", "已經到放大上限" in str(exc), str(exc))
    _before_uploads = _HiresHold.uploads
    ok("limit errors do not upload", _before_uploads == _uploads_before_limit, str(_before_uploads))
    _HiresHold.png = _ihdr(64, 64)
    _wf, _meta = server.prepare_workflow(
        {
            "positive": "1girl",
            "seed": 5,
            "workflowId": "no-such-profile",
            "rating": "general",
            "hires": {"mode": "deep", "scale": 2, "image": "/api/image?filename=out.png"},
        }
    )
    ok("deep uses the 6B model", _wf["51"]["inputs"]["model_name"].endswith("6B.pth"), str(_wf["51"]))
    ok("deep meta size", (_meta["width"], _meta["height"]) == server.hires_output_size(64, 64, 2, "deep", 4), str(_meta))
    ok("deep negative follows rating", _wf["37"]["inputs"]["text"] == server.negative_for("general"))
    ok("deep uploads the source image", _HiresHold.uploads == _before_uploads + 1, str(_HiresHold.uploads))
    server.models_from_comfy = lambda kind: ["2x.pth"]
    try:
        server.prepare_workflow(
            {
                "positive": "1girl",
                "seed": 1,
                "hires": {"mode": "deep", "scale": 1.5, "image": "/api/image?filename=out.png"},
            }
        )
        ok("deep without a model", False)
    except server.HiresError as exc:
        ok(
            "deep without a model",
            str(exc) == "Comfy 沒有放大模型，深度 Hires 做不了；快速 Hires 不需要",
            str(exc),
        )
    _HiresHold.png = b"GIF89a"
    try:
        server.prepare_workflow(
            {
                "positive": "1girl",
                "seed": 1,
                "hires": {"mode": "quick", "scale": 1.5, "image": "/api/image?filename=a.png"},
            }
        )
        ok("non-png explains itself", False)
    except server.HiresError as exc:
        ok("non-png explains itself", "PNG" in str(exc) or "IHDR" in str(exc), str(exc))
finally:
    server.api = _saved_api
    server.comfy_upload_image = _saved_upload
    server.models_from_comfy = _saved_models
    server.hires_input_dir = _saved_hires_dir


# ---- WebSocket 連不上時的退路（gen_via_poll）：一送出就報 prompt_id、有心跳、按停找得到這張 ----
import time as _time_poll  # noqa: E402

_saved = (server.api, server.comfy_interrupt, server.POLL_EVERY, server.GEN_TIMEOUT)
_calls = []
_done_flag = {"v": False}


def _poll_api(method, path, body=None, timeout=None):
    _calls.append((method, path, body))
    if path == "/prompt":
        return {"prompt_id": "poll-1"}
    if path.startswith("/history/"):
        if _done_flag["v"]:
            return {"poll-1": {"outputs": {"9": {"images": [{"filename": "p.png", "subfolder": "", "type": "output"}]}}, "status": {"completed": True}}}
        return {}
    return {}


server.api = _poll_api
server.comfy_interrupt = lambda pid=None: _calls.append(("interrupt", pid, None))
server.POLL_EVERY = 0.02
try:
    _wf = {"9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "x", "images": ["8", 0]}}}
    _job = server.GenJob(server.gen_via_poll(64, 64, 1, "1girl", _wf), {"positive": "1girl"}).start()
    for _ in range(200):
        if _job.prompt_id:
            break
        _time_poll.sleep(0.01)
    ok("poll fallback: prompt_id reaches the job right after queueing", _job.prompt_id == "poll-1")
    _time_poll.sleep(0.1)
    ok("poll fallback: heartbeats while waiting", sum(1 for ev, _ in _job.log if ev == "ping") >= 2, str(_job.log[:4]))
    _job.cancel()
    for _ in range(200):
        if _job.finished:
            break
        _time_poll.sleep(0.01)
    ok("poll fallback: stop removes this prompt from the queue and interrupts only it",
       ("POST", "/queue", {"delete": ["poll-1"]}) in _calls and ("interrupt", "poll-1", None) in _calls, str(_calls[-4:]))
    ok("poll fallback: stopped job never reports done", not any(ev == "done" for ev, _ in _job.log))
    _calls.clear()
    _done_flag["v"] = True
    _events = list(server.gen_via_poll(64, 64, 1, "1girl", _wf))
    ok("poll fallback: finishes with done when history has the image", _events[-1][0] == "done" and "p.png" in _events[-1][1]["image"], str(_events[-1:]))
    server.GEN_TIMEOUT = 0.05
    _done_flag["v"] = False
    try:
        list(server.gen_via_poll(64, 64, 1, "1girl", _wf))
        ok("poll fallback: honours comfy.genTimeoutSec", False)
    except TimeoutError:
        ok("poll fallback: honours comfy.genTimeoutSec", True)
finally:
    server.api, server.comfy_interrupt, server.POLL_EVERY, server.GEN_TIMEOUT = _saved


# ---- 取樣參數（工作流面板）：payload 指定 steps／CFG／denoise，夾在範圍裡，沒給用預設 ----
sv = server.sampling_value
ok("sampling: 沒給用預設", sv(None, "steps", 25) == 25 and sv("", "cfg", 6.5) == 6.5 and sv(True, "steps", 25) == 25)
ok("sampling: 夾在範圍裡", sv(500, "steps", 25) == 80 and sv(0, "cfg", 6.5) == 1.0 and sv(3, "denoise", 0.5) == 1.0 and sv(0, "denoise", 0.5) == 0.05)
ok("sampling: 不是數字用預設", sv("abc", "steps", 25) == 25 and sv(float("nan"), "cfg", 6.5) == 6.5)
ok("sampling: steps 是整數", sv("30.6", "steps", 25) == 31 and isinstance(sv(30.6, "steps", 25), int))
wf_b = server.build_workflow("1girl", 1024, 1024, 1, steps=30, cfg_scale=4.5)
ok("sampling: 內建生圖套用 steps／CFG", wf_b["35"]["inputs"]["steps"] == 30 and wf_b["35"]["inputs"]["cfg"] == 4.5)
wf_d = server.build_workflow("1girl", 1024, 1024, 1)
ok("sampling: 沒給就是設定檔的", wf_d["35"]["inputs"]["steps"] == server.STEPS and wf_d["35"]["inputs"]["cfg"] == server.CFG)
st, cf, dn = server.hires_sampler("quick", {"steps": 12, "cfg": 7, "denoise": 0.35})
ok("sampling: Hires 套用這次指定的", (st, cf, dn) == (12, 7.0, 0.35), str((st, cf, dn)))
st, cf, dn = server.hires_sampler("deep", {"denoise": 9})
ok("sampling: Hires 沒給的用預設、給的夾範圍", st == server.hires_defaults("deep")["steps"] and dn == 1.0, str((st, cf, dn)))
spec = server.parse_hires({"mode": "deep", "scale": 2, "image": "/api/image?filename=a.png&type=output", "steps": 25, "denoise": 0.3})
ok("sampling: parse_hires 帶出取樣參數", spec["sampling"] == {"steps": 25, "denoise": 0.3}, str(spec.get("sampling")))
d = server.sampling_defaults()
ok("sampling: /api/sampling 給兩種 Hires 各自的預設", d["hires"]["quick"]["denoise"] != d["hires"]["deep"]["denoise"] and d["base"]["steps"] == server.STEPS)
ok("sampling: /api/sampling 也給修臉的預設（工作流面板的修臉那一行）", d["hires"]["face"] == server.hires_defaults("face") and set(d["hires"]["face"]) == {"steps", "cfg", "denoise"}, str(d["hires"].get("face")))

# ---- /api/ 的 Host 檢查：擋 DNS 重綁（2026-12-24；以前只有 AI 助手擋）----
_ah = server.allowed_host
ok("host: 本機、區網 IP、Tailscale、單字名、.local 照過",
   all(_ah(h) for h in ("127.0.0.1:8796", "localhost:8796", "[::1]:8796", "192.168.1.20:8796", "100.101.102.103:8796", "MYPC:8796", "mypc.tail1234.ts.net", "mypc.local:8796", "mypc.lan:8796", "mochi.localhost:1", "nas.home.arpa")))
ok("host: 沒帶 Host（腳本、舊工具）照過", _ah(None) and _ah(""))
ok("host: 別人的網域、亂寫的不過", not any(_ah(h) for h in ("evil.example.com", "evil.example.com:8796", "127.0.0.1.evil.com", "ts.net.evil.com", "[::1", "evil.com.")))
_hosts = server.parse_allow_hosts(" mochi.example.com, *.my.net ,https://Pic.Example.org:8443/x, , ")
ok("host: server.allowHost 的寫法（單一個、*.網域、貼整個網址）", _hosts == ("mochi.example.com", ".my.net", "pic.example.org"), str(_hosts))
ok("host: 設定放行的過、沒列的不過", all(_ah(h, _hosts) for h in ("MOCHI.example.com:8796", "a.my.net", "pic.example.org")) and not any(_ah(h, _hosts) for h in ("example.com", "x.mochi.example.com", "evilmy.net", "my.net")))
ok("host: 沒設定就沒有額外放行", server.parse_allow_hosts("") == ())


def _host_try(method, path, host, addr="127.0.0.1", origin=None):
    """走真的 do_GET／do_POST…，回 (狀態碼, 內容)；放行的話跑到端點自己的回應。"""
    import io as _io

    h = server.Handler.__new__(server.Handler)
    h.path, h.command, h.client_address = path, method, (addr, 0)
    h.headers = {"Content-Length": "2", "Content-Type": "application/json", **({"Host": host} if host else {}), **({"Origin": origin} if origin else {})}
    h.rfile, h.wfile = _io.BytesIO(b"{}"), _io.BytesIO()
    h.request_version, h.requestline, h.close_connection = "HTTP/1.1", "", False
    got = []
    h._json = lambda code, body, *a, **k: got.append((code, body))
    h.send_response = lambda code, *a: got.append((code, None))
    h.send_header = lambda *a: None
    h.end_headers = lambda: None
    getattr(h, f"do_{method}")()
    return got[0]


for _m, _p in (("GET", "/api/lora-push?since=0"), ("GET", "/api/usage"), ("POST", "/api/lora-push"), ("POST", "/api/comfy"), ("PUT", "/api/workflows/x"), ("DELETE", "/api/decks/x"), ("OPTIONS", "/api/lora-push"), ("HEAD", "/api/ping")):
    _code, _body = _host_try(_m, _p, "evil.example.com")
    ok(f"host: {_m} {_p} 帶別人的網域擋下，說清楚怎麼放行", _code == 403 and _body and _body["code"] == "host" and "evil.example.com" in _body["error"] and "server.allowHost" in _body["error"] and "ALLOW_HOST" in _body["error"], str((_code, _body)))
_lm = _host_try("POST", "/api/lora-push", "127.0.0.1:8796")
ok("host: LoRA Manager 推送（本機網址）照舊走到端點", _lm[0] == 400 and "name" in _lm[1]["error"], str(_lm))
ok("host: LoRA Manager 的 CORS 預檢照舊", _host_try("OPTIONS", "/api/lora-push", "localhost:8796")[0] == 204)
ok("host: 沒帶 Host 照舊", _host_try("GET", "/api/lora-push?since=0", None)[0] == 200)
# LoRA 推送只收同主機名的來源（LoRA Manager 是同一台的另一個埠）；別的網站推不進來、也讀不到推了什麼。
for _host, _from, _pass in (
    ("127.0.0.1:8796", "http://127.0.0.1:7861", True), ("localhost:8796", "http://localhost:7861", True),
    ("MyPC.tail1234.ts.net:8796", "https://mypc.tail1234.ts.net", True), ("[::1]:8796", "http://[::1]:7861", True),
    ("127.0.0.1:8796", "https://evil.example", False), ("127.0.0.1:8796", "http://203.0.113.9", False),
    ("127.0.0.1:8796", "null", False), ("127.0.0.1:8796", "http://127.0.0.1.evil.example:8796", False), ("127.0.0.1:8796", "http://[::1", False),
):
    _codes = [_host_try(_m, "/api/lora-push?since=0" if _m == "GET" else "/api/lora-push", _host, origin=_from)[0] for _m in ("POST", "GET", "OPTIONS")]
    ok(f"lora-push: {_from} → {_host} {'照收' if _pass else '擋下'}", _codes == ([400, 200, 204] if _pass else [403, 403, 403]), str(_codes))
ok("host: 網頁本身不擋（只管 /api/）", _host_try("GET", "/no-such-page", "evil.example.com")[0] == 404)

# ---- 頂欄的生圖進度：GET /api/gen/active（gen-status.js）----
import threading as _th  # noqa: E402
import time as _time  # noqa: E402

_gate = _th.Event()


def _events():
    yield ("progress", {"value": 5, "max": 20})
    _gate.wait(5)
    yield ("done", {"image": "/api/image?filename=x.png"})


_job = server.GenJob(_events(), {"origin": "mochi", "positive": r"1girl, ganyu \(genshin impact\), (smile:1.2)", "seed": 7, "width": 832, "height": 1216, "ckpt": "a.safetensors", "loras": [{"folder": "style", "file": "ink.safetensors", "strength": 0.8}], "steps": 30}).start()
for _ in range(200):
    if _job.started:
        break
    _time.sleep(0.01)
_act = {j["id"]: j for j in server.active_jobs()}.get(_job.id) or {}
ok("active: 畫到一半的看得到（哪一頁送的、畫到幾成）", _act.get("state") == "running" and _act.get("progress") == 0.25 and _act.get("origin") == "mochi" and _act.get("kind") == "gen", str(_act))
_job.left_at = _time.time() - server.GEN_REATTACH_SEC - 1
ok("active: 沒人接、也沒有頁面在問：照舊算放棄", _job.abandoned())
server.active_jobs()
ok("active: 只是看看（沒帶 keep）不續命", _job.abandoned())
server.active_jobs(keep=True)
ok("active: 還有頁面開著（keep）就不砍", not _job.abandoned())
_gate.set()
for _ in range(200):
    if _job.finished:
        break
    _time.sleep(0.01)
_act = {j["id"]: j for j in server.active_jobs()}.get(_job.id) or {}
ok("active: 印好的留著給別頁說「印好了」", _act.get("state") == "done" and _act.get("finishedAt", 0) > 0, str(_act))
_job.finished_at -= server.GEN_KEEP_DONE_SEC + 1
ok("active: 太久以前印好的不列", _job.id not in {j["id"] for j in server.active_jobs()})
_fj = server.GenJob(_events(), {"origin": "mochi", "positive": "x", "hires": {"mode": "face", "image": "/api/image?filename=a.png"}})
_hj = server.GenJob(_events(), {"origin": "mochi", "positive": "x", "hires": {"mode": "quick", "scale": 1.5, "image": "/api/image?filename=a.png"}})
ok("active: 修臉日誌照舊記 hires，另外標 face（頂欄寫「修臉中」）", _fj.kind == "hires" and _fj.face is True and _hj.kind == "hires" and _hj.face is False)

# ---- 出圖日誌（gen_log.py）：做完記一行，按停的不記；拿掉的註記、復原 ----
import gen_log as _gl  # noqa: E402

ok("genlog: 測試寫在暫存，不碰真的 data/", "gen_log.jsonl" in str(_gl.LOG_PATH) and str(server.ROOT / "data") not in str(_gl.LOG_PATH), str(_gl.LOG_PATH))
for _ in range(200):
    _row = next((r for r in _gl.all_items() if r["id"] == _job.id), None) or {}
    if _row:
        break
    _time.sleep(0.01)
ok("genlog: 印好的記一行（哪一頁、配方、耗時、圖）", _row.get("ok") is True and _row.get("origin") == "mochi" and _row.get("image") == "/api/image?filename=x.png" and _row.get("width") == 832 and _row.get("steps") == 30 and isinstance(_row.get("ms"), int) and _row.get("drawMs") is not None, str(_row))
ok("genlog: 提示詞還原成牌的寫法（Comfy 的跳脫拿掉）", _row.get("positive") == "1girl, ganyu (genshin impact), (smile:1.2)", str(_row.get("positive")))
ok("genlog: LoRA 記資料夾／檔名和強度", _row.get("loras") == [{"folder": "style", "file": "ink.safetensors", "strength": 0.8}], str(_row.get("loras")))


def _bad():
    yield ("error", {"error": "Comfy 爆了"})


_b = server.GenJob(_bad(), {"origin": "fuse", "positive": "x", "seed": 1}).start()
# 日誌在放開鎖之後才寫：等那一行出現，不是等 finished。
for _ in range(200):
    _brow = next((r for r in _gl.all_items() if r["id"] == _b.id), None) or {}
    if _brow:
        break
    _time.sleep(0.01)
ok("genlog: 印壞的也記（帶原因）", _brow.get("ok") is False and _brow.get("error") == "Comfy 爆了" and _brow.get("origin") == "fuse", str(_brow))
_cg = _th.Event()


def _slow():
    _cg.wait(5)
    yield ("done", {"image": "/y"})


_cj = server.GenJob(_slow(), {"origin": "mochi", "positive": "x"}).start()
_cj.cancelled = True
_cj.push("error", {"error": "已取消"})
_cg.set()
ok("genlog: 按停的不記", not any(r["id"] == _cj.id for r in _gl.all_items()))
_gl.mark(_job.id, "discard")
ok("genlog: 單張拿掉記成 discard", next(r for r in _gl.all_items() if r["id"] == _job.id).get("mark") == "discard")
_gl.mark(_job.id, None)
ok("genlog: 復原蓋掉 discard", not next(r for r in _gl.all_items() if r["id"] == _job.id).get("mark"))
try:
    _gl.mark(_job.id, "love")
    ok("genlog: 不認得的註記擋掉", False)
except ValueError:
    ok("genlog: 不認得的註記擋掉", True)
_pg = _gl.page(1)
ok("genlog: 新的在前、分頁有 more", len(_pg["items"]) == 1 and _pg["more"] and _pg["total"] >= 2 and _pg["items"][0]["at"] >= _gl.page(1, _pg["items"][0]["at"])["items"][0]["at"])
with open(_gl.LOG_PATH, "a", encoding="utf-8") as _f:
    _f.write("{壞掉的一行" + chr(10))
ok("genlog: 壞一行不連累整份", len(_gl.all_items()) >= 2)

# ---- 統計：牌的戰績、模型成績單 ----
_saved_log = _gl.LOG_PATH
_gl.LOG_PATH = Path(_env_tmp.mkdtemp()) / "stats.jsonl"
_t0 = _time.time()


def _put(i, positive, ok=True, ckpt="m/a.safetensors", loras=(), kind="gen", seed=None):
    p = {"positive": positive, "seed": seed if seed is not None else i, "ckpt": ckpt, "loras": list(loras)}
    if kind == "hires":
        p["hires"] = {"mode": "quick", "scale": 1.5, "image": "/x"}
    d = {"image": f"/api/image?filename={i}.png", "seed": p["seed"]} if ok else {"error": "x"}
    _gl.record(_gl.entry_of(f"s{i}", p, ok, d, origin="mochi", kind=kind, created_at=_t0 - 30, started_at=_t0 - 20, finished_at=_t0 + i))


_put(1, "1girl, kimono, (rain:1.2)")
_put(2, "1girl, kimono, night")
_put(3, "1girl, school uniform", loras=[{"folder": "s", "file": "ink.safetensors", "strength": 1}])
_put(4, "1girl, kimono", ok=False)
_put(5, "1girl, kimono, (rain:1.2)", kind="hires", seed=1)
_put(6, "1girl, school uniform", ckpt="m/b.safetensors")
_gl.mark("s2", "discard")
_known = frozenset({"1girl", "kimono", "rain", "night", "school uniform"})
_st = _gl.stats(_known, [{"id": "w1", "seed": 1, "positive": "1girl, kimono, (rain:1.2)"}, {"id": "w9", "seed": 999, "positive": "1girl"}])
ok("stats: 每張牌 [印好幾張, 收藏, 撤下]（Hires、印壞的不算）", _st["cards"].get("kimono") == [2, 1, 1] and _st["cards"].get("rain") == [1, 1, 0] and _st["cards"].get("1girl") == [4, 1, 1] and _st["total"] == 4 and _st["fav"] == 1 and _st["discard"] == 1, str(_st["cards"]))
ok("stats: 收藏靠種子＋牌對上（權重寫法不影響）", _st["cards"]["rain"][1] == 1)
ok("stats: 成就用的每天張數、24 小時分布、作品冊件數", sum(_st["days"].values()) == 4 and len(_st["hours"]) == 24 and sum(_st["hours"]) == 4 and _st["works"] == 2, str((_st["days"], _st["works"])))
_ma = next((m for m in _st["models"] if m["kind"] == "ckpt" and m["name"] == "a"), {})
_ml = next((m for m in _st["models"] if m["kind"] == "lora" and m["name"] == "ink"), {})
ok("stats: 底模成績（張數、收藏、撤下、印壞、平均畫多久、常配的牌、代表作先挑收藏的）", _ma.get("n") == 3 and _ma.get("fav") == 1 and _ma.get("discard") == 1 and _ma.get("failed") == 1 and _ma.get("drawMs") == 22000 and _ma.get("cards", [None])[0] == "1girl" and (_ma.get("best") or {}).get("id") == "s1", str(_ma))
ok("stats: LoRA 也各算一份；多的排前面", _ml.get("n") == 1 and _st["models"][0]["name"] == "a", str(_st["models"]))
_fi = {"_known": _known, _gl.fav_key(1, ["1girl", "kimono", "rain"]): {"id": "w1", "thumb": "/api/recipes/files/w1.webp"}}
_bt = _gl.by_tag("kimono", _fi)
ok("bytag: 用到這張牌、印好的才算（Hires、印壞的不算）", _bt["total"] == 2 and {r["id"] for r in _bt["items"]} == {"s1", "s2"}, str(_bt))
ok("bytag: 收藏過的排第一、帶作品冊的縮圖；撤下的排最後", _bt["items"][0]["id"] == "s1" and _bt["items"][0]["fav"] == "w1" and _bt["items"][0]["albumThumb"].endswith("w1.webp") and _bt["items"][-1]["mark"] == "discard")
ok("bytag: 分頁", _gl.by_tag("kimono", _fi, limit=1, offset=1)["items"][0]["id"] == "s2" and _gl.by_tag("", _fi)["total"] == 0)
_dead = _gl.by_tag("kimono", _fi, alive=lambda src: False)
ok("bytag: 原圖已被清掉的不列、不算張數；收藏過的照列（作品冊有自己的一份）", _dead["total"] == 1 and _dead["items"][0]["id"] == "s1", str(_dead))
ok("bytag: 查不到 output（alive=None）就不過濾", _gl.by_tag("kimono", _fi, alive=None)["total"] == 2)
# 同種子重印（牌一樣）：記著原圖檔的作品只認那個檔，第二張不算收藏；舊的沒記照舊比種子＋牌。
_put(7, "1girl, kimono, (rain:1.2)", seed=1)
_w_src = {"id": "w1", "seed": 1, "positive": "1girl, kimono, (rain:1.2)", "image": {"file": "w1.png", "src": "/1.png"}}
_w_old = {"id": "w1", "seed": 1, "positive": "1girl, kimono, (rain:1.2)", "image": {"file": "w1.png"}}
ok("stats: 記著原圖檔的作品只算那一張（同種子重印的不算收藏）", _gl.stats(_known, [_w_src])["cards"]["rain"][1] == 1)
ok("stats: 舊作品沒記原圖檔，照舊比種子＋牌", _gl.stats(_known, [_w_old])["cards"]["rain"][1] == 2)
_fx = _gl.FavIndex()
_fx.add(_w_src, _gl.fav_key(1, ["1girl", "kimono", "rain"]), {"id": "w1", "thumb": None})
_bt2 = _gl.by_tag("rain", {"_known": _known, "_src": _fx})
ok("bytag: 同種子重印的那張不標收藏", {r["id"]: r["fav"] for r in _bt2["items"]} == {"s1": "w1", "s7": None}, str(_bt2["items"]))
_fh = _gl.FavIndex()
_fh.add({"image": {"src": "/1.png#aaaa"}}, "k", "w")
ok("FavIndex: 檔名被重用（指紋不同）不算同一張；沒指紋的照檔名", _fh.find("/api/image?filename=1.png&h=bbbb", "x") is None and _fh.find("/api/image?filename=1.png&h=aaaa", "x") == "w" and _fh.find("/api/image?filename=1.png", "x") == "w")
_oa_dir = Path(tempfile.mkdtemp())
(_oa_dir / "danbooru_case").mkdir()
(_oa_dir / "danbooru_case" / "here.png").write_bytes(b"x")
_saved_oa = (server.comfy_output_dir, dict(server._OUTPUT_DIR_CACHE))
try:
    server.comfy_output_dir = lambda: _oa_dir
    server._OUTPUT_DIR_CACHE.update(at=0.0, dir=None)
    _alive = server.output_alive()
    ok("output_alive: 在 output 裡的算在、被清掉的不算、別的來源與跳出資料夾的不判（算在）",
       _alive("/api/image?filename=here.png&subfolder=danbooru_case&type=output") and not _alive("/api/image?filename=gone.png&subfolder=danbooru_case&type=output")
       and _alive("/api/recipes/files/w1.webp") and _alive("/api/image?filename=x.png&subfolder=..&type=output") and _alive("/api/image?filename=x.png&type=temp"))
    server.comfy_output_dir = lambda: None
    server._OUTPUT_DIR_CACHE.update(at=0.0, dir=None)
    ok("output_alive: 不知道 output 在哪（Comfy 在別台、沒開）回 None，不過濾", server.output_alive() is None)
finally:
    server.comfy_output_dir = _saved_oa[0]
    server._OUTPUT_DIR_CACHE.clear()
    server._OUTPUT_DIR_CACHE.update(_saved_oa[1])
ok("stats: 提示詞拆字跟 usage.js 一樣", _gl.tags_of("(smile:1.2), 1girl,1girl ,  (a (b):0.9)") == ["smile", "1girl", "a (b)"])
_gl.LOG_PATH = _saved_log

# ---- 姿勢參考：parse_pose、接進內建工作流、上傳（Comfy 用假的）----
_pn = "danbooru_pose/pose_0123456789abcdef.png"
ok("pose: 沒給、亂給的名字當沒有", server.parse_pose(None) is None and server.parse_pose({"name": "../x.png"}) is None and server.parse_pose({"name": "danbooru_hires/a.png"}) is None)
_pp = server.parse_pose({"name": _pn, "strength": 9, "end": "x"})
ok("pose: 強度夾在範圍裡、壞的用預設（end 預設 1，照專案主的工作流）", _pp == {"name": _pn, "strength": 1.2, "end": 1.0, "skeleton": False}, str(_pp))
ok("pose: 沒給強度就是 1", server.parse_pose({"name": _pn})["strength"] == 1.0)
_saved_models = server.models_from_comfy
_saved_ready = server.pose_node_ready
server.pose_node_ready = lambda: None
try:
    server.models_from_comfy = lambda kind: ["SDXL\\controlnet-union-sdxl-1.0\\promax.safetensors", "Illustrious-XL ControlNet Openpose\\illustriousXL_v10.safetensors"] if kind == "controlnet" else []
    ok("pose: 先挑 Illustrious 的 OpenPose", server.pose_controlnet() == "Illustrious-XL ControlNet Openpose\\illustriousXL_v10.safetensors")
    _wf0 = server.build_workflow("1girl", 832, 1216, 1)
    _wfp = server.build_workflow("1girl", 832, 1216, 1, loras=[{"folder": "", "file": "a.safetensors", "strength": 1}], pose=server.parse_pose({"name": _pn, "strength": 0.6}))
    _ks = _wfp["35"]["inputs"]
    ok("pose: 沒給姿勢，工作流一點都沒變", not any(n in _wf0 for n in ("300", "301", "302", "303", "305")))
    ok("pose: KSampler 的正負提示詞改走 ControlNet", _ks["positive"] == ["305", 0] and _ks["negative"] == ["305", 1] and _wfp["305"]["inputs"]["positive"][0] in ("36",) and _wfp["305"]["inputs"]["strength"] == 0.6)
    ok("pose: 參考圖先裁成這張的比例再抓骨架", _wfp["301"]["inputs"]["width"] == 832 and _wfp["301"]["inputs"]["height"] == 1216 and _wfp["301"]["inputs"]["crop"] == "center" and _wfp["302"]["class_type"] == "AIO_Preprocessor" and _wfp["302"]["inputs"]["preprocessor"] == "OpenposePreprocessor" and _wfp["302"]["inputs"]["resolution"] == 512 and _wfp["300"]["inputs"]["image"] == _pn)
    ok("pose: 跟專案主的工作流一樣接 SetUnionControlNetType=openpose", _wfp["304"]["inputs"] == {"control_net": ["303", 0], "type": "openpose"} and _wfp["305"]["inputs"]["control_net"] == ["304", 0])
    _wfs = server.build_workflow("1girl", 832, 1216, 1, pose=server.parse_pose({"name": _pn, "skeleton": True}))
    ok("pose: 編輯器畫的骨架不再抓一次，直接進 ControlNet", "302" not in _wfs and _wfs["305"]["inputs"]["image"] == ["301", 0] and _wfp["305"]["inputs"]["image"] == ["302", 0])
    ok("pose: skeleton 只認真的 true", server.parse_pose({"name": _pn, "skeleton": "yes"})["skeleton"] is False and server.parse_pose({"name": _pn, "skeleton": True})["skeleton"] is True)
    server.models_from_comfy = lambda kind: ["SDXL\\controlnet-union-sdxl-1.0\\promax.safetensors"] if kind == "controlnet" else []
    _wfu = server.build_workflow("1girl", 1024, 1024, 1, pose=server.parse_pose({"name": _pn}))
    ok("pose: 沒有 OpenPose 專用的就退到 Union", _wfu["303"]["inputs"]["control_net_name"].endswith("promax.safetensors") and _wfu["304"]["inputs"]["type"] == "openpose")
    server.models_from_comfy = lambda kind: []
    try:
        server.build_workflow("1girl", 1024, 1024, 1, pose=server.parse_pose({"name": _pn}))
        ok("pose: 沒有 ControlNet 就明講", False)
    except server.PoseError as exc:
        ok("pose: 沒有 ControlNet 就明講", "ControlNet" in str(exc))
    _wfw, _ = server.prepare_workflow({"positive": "1girl", "seed": 1, "pose": {"name": "evil/../x.png"}})
    ok("pose: prepare_workflow 不認得的參考圖直接忽略", "300" not in _wfw)
finally:
    server.models_from_comfy = _saved_models
    server.pose_node_ready = _saved_ready
# ---- 從參考圖抓骨架：openpose_json → 編輯器的點 ----
_k = [0.0] * 54
for _i, (_x, _y) in enumerate([(0.5, 0.1), (0.5, 0.2), (0.4, 0.2), (0.35, 0.35), (0.3, 0.5)]):
    _k[_i * 3:_i * 3 + 3] = [_x, _y, 1.0]
_ppl = server._kps_people([{"people": [{"pose_keypoints_2d": _k}], "canvas_width": 512, "canvas_height": 768}], 832, 1216)
ok("pose: 抓到的骨架（0～1 的比例）換成這張畫布的像素", len(_ppl) == 1 and _ppl[0][1][:2] == [416.0, 243.20000000000002] and _ppl[0][1][2] is True, str(_ppl[:1]))
ok("pose: 沒抓到的點放在脖子、標成藏起來", _ppl[0][10] == [416.0, 243.20000000000002, False])
_kp = [v * (512 if i % 3 == 0 else 768) if i % 3 != 2 else v for i, v in enumerate(_k)]
_ppx = server._kps_people([{"people": [{"pose_keypoints_2d": _kp}], "canvas_width": 512, "canvas_height": 768}], 832, 1216)
ok("pose: 像素座標也照比例換", abs(_ppx[0][1][0] - 416) < 0.01 and abs(_ppx[0][1][1] - 243.2) < 0.01, str(_ppx[0][1]))
ok("pose: 沒有人、點太少就不算", server._kps_people([], 832, 1216) == [] and server._kps_people([{"people": [{"pose_keypoints_2d": [0.0] * 54}]}], 832, 1216) == [])

# ---- 姿勢參考圖只留最近幾張 ----
_pd = Path(_env_tmp.mkdtemp())
import os as _os2  # noqa: E402

for _i in range(5):
    _f = _pd / f"pose_{_i:016x}.png"
    _f.write_bytes(b"x")
    _os2.utime(_f, (1000 + _i, 1000 + _i))
(_pd / "other.png").write_bytes(b"x")
_gone = server.prune_pose_inputs(keep=2, folder=_pd, protect={f"pose_{0:016x}.png"})
ok("pose: 參考圖留最近幾張，佇列裡用著的不刪，別的檔不碰", sorted(_gone) == [f"pose_{1:016x}.png", f"pose_{2:016x}.png"] and (_pd / "other.png").exists(), str(_gone))

# ---- 統計：資料沒變就用上一次的 ----
_calls = []
_saved_stats = server.gen_log.stats
server.gen_log.stats = lambda known, favs: _calls.append(1) or {"total": len(_calls)}
try:
    server._STATS_CACHE.update(key=None, value=None)
    _a = server.genlog_stats()
    _b = server.genlog_stats()
    ok("stats: 日誌、作品冊沒變就不重算", _a is _b and len(_calls) == 1)
    with open(server.gen_log.LOG_PATH, "a", encoding="utf-8") as _f:
        _f.write("{}" + chr(10))
    server.genlog_stats()
    ok("stats: 日誌多一行就重算", len(_calls) == 2)
finally:
    server.gen_log.stats = _saved_stats
    server._STATS_CACHE.update(key=None, value=None)

_saved_api3 = server.api
try:
    server._POSE_NODE_CACHE.update(t=0.0, ok=False)
    server.api = lambda method, path, body=None, timeout=0: {}
    try:
        server.pose_node_ready()
        ok("pose: ComfyUI 沒裝節點就明講怎麼補", False)
    except server.PoseError as exc:
        ok("pose: ComfyUI 沒裝節點就明講怎麼補", "AIO Aux Preprocessor" in str(exc) and "啟動檔" in str(exc))
    server.api = lambda method, path, body=None, timeout=0: {"AIO_Preprocessor": {}}
    server.pose_node_ready()
    ok("pose: 有節點就放行（記一分鐘）", server._POSE_NODE_CACHE["ok"] is True)
finally:
    server.api = _saved_api3
    server._POSE_NODE_CACHE.update(t=0.0, ok=False)
_saved_upload2 = server.comfy_upload_image
_got = {}
try:
    def _fake_upload(data, name, subfolder="danbooru_hires", mime="image/png"):
        _got.update(name=name, subfolder=subfolder, mime=mime, n=len(data))
        return f"{subfolder}/{name}"

    server.comfy_upload_image = _fake_upload
    import base64 as _b64  # noqa: E402

    _r = server.pose_upload({"image": "data:image/jpeg;base64," + _b64.b64encode(b"\xff\xd8fakejpeg").decode()})
    ok("pose: 上傳到 input/danbooru_pose、檔名是內容雜湊", server.POSE_NAME_RE.match(_r["name"]) is not None and _got["subfolder"] == "danbooru_pose" and _got["mime"] == "image/jpeg" and _r["name"].endswith(".jpg"), str((_r, _got)))
    for _bad in ({"image": "data:text/html;base64,PGI+"}, {"image": ""}, {}):
        try:
            server.pose_upload(_bad)
            ok("pose: 不是圖片擋掉", False)
            break
        except server.PoseError:
            pass
    else:
        ok("pose: 不是圖片擋掉", True)
    try:
        server.pose_preview({"name": "../../secret.png"})
        ok("pose: 骨架預覽只收姿勢參考圖", False)
    except server.PoseError:
        ok("pose: 骨架預覽只收姿勢參考圖", True)
    # 佇列裡還有圖在印：骨架偵測插到最前面；等太久就說人話，並從 ComfyUI 拿掉。
    _saved_pose = (server.api, server.pose_node_ready, server.comfy_drop, server.POSE_WAIT_SEC)
    try:
        for _i, _fn in enumerate((server.pose_preview, server.pose_keypoints)):
            _posted, _dropped = [], []
            server.api = lambda method, path, body=None, timeout=60: (_posted.append(body), {"prompt_id": f"pose-{_i}"})[1] if path == "/prompt" else {}
            server.pose_node_ready = lambda: None
            server.comfy_drop = _dropped.append
            server.POSE_WAIT_SEC = 0.05
            try:
                _fn({"name": _r["name"]})
                _said = ""
            except server.PoseError as exc:
                _said = str(exc)
            ok(f"pose: {_fn.__name__} 插隊送出", len(_posted) == 1 and _posted[0].get("front") is True, str(_posted))
            ok(f"pose: {_fn.__name__} 等太久說人話，並從佇列拿掉", "太久" in _said and "pose-" not in _said and _dropped == [f"pose-{_i}"], str((_said, _dropped)))
    finally:
        server.api, server.pose_node_ready, server.comfy_drop, server.POSE_WAIT_SEC = _saved_pose
finally:
    server.comfy_upload_image = _saved_upload2
_h = server.GenJob(iter(()), {"origin": "evil", "hires": {"mode": "quick"}})
ok("active: 不認得的 origin 當空的；Hires 標出來", _h.origin == "" and _h.kind == "hires")
_c = server.GenJob(iter(()), {"origin": "fuse"})
_c.cancelled = True
with server._JOBS_LOCK:
    server._JOBS[_c.id] = _c
ok("active: 按停的不列", _c.id not in {j["id"] for j in server.active_jobs()})
with server._JOBS_LOCK:
    server._JOBS.pop(_c.id, None)
    server._JOBS.pop(_job.id, None)

# --- 偏好路徑（畫面上選 LoRA／底模資料夾，不必碰 config.json） ---
_pref_td = Path(tempfile.mkdtemp())
_lroot = _pref_td / "loras"
(_lroot / "A").mkdir(parents=True)
(_lroot / "B").mkdir()
(_lroot / "A" / "x.safetensors").write_bytes(b"")
(_lroot / "A" / "x.preview.png").write_bytes(b"png")
(_lroot / "B" / "y.safetensors").write_bytes(b"")
_ls = server.lora_scan
_saved = (_ls.lora_manager_list, _ls.comfy_model_dirs, server.models_from_comfy, server.lm_checkpoints)
_ls.lora_manager_list = lambda *a, **k: None
_ls.comfy_model_dirs = lambda kind: [_lroot] if kind == "loras" else []
try:
    got = server.set_model_path("lora", str(_lroot / "A"))
    ok("preferred path: LoRA folder saved with its count", got["count"] == 1 and wfmod.load_settings().get("loraPath") == str((_lroot / "A").resolve()), str(got))
    _ls.reset_cache()
    _d = _ls.build_lora_list()
    _names = [((i["folder"] + "\\") if i["folder"] else "") + i["file"] for i in _d["items"]]
    ok("preferred path: a subfolder still names LoRAs from ComfyUI's loras root", _names == ["A\\x.safetensors"], str(_names))
    ok("preferred path: previews inside the folder are served", _ls.preview_path("A", "x.preview.png") is not None)
    ok("preferred path: files outside the folder are not", _ls.preview_path("B", "y.safetensors") is None and _ls.preview_path("..", "x.png") is None)
    # 偏好路徑選在 loras 底下的子資料夾、分類裡又有兩層：前端靠 catFolder 切子分類名（以前切成「s/Character」）。
    _nest = _pref_td / "nest-loras"
    (_nest / "Illustrious" / "Character" / "Genshin").mkdir(parents=True)
    (_nest / "Illustrious" / "Character" / "a.safetensors").write_bytes(b"")
    (_nest / "Illustrious" / "Character" / "Genshin" / "b.safetensors").write_bytes(b"")
    _ls.comfy_model_dirs = lambda kind: [_nest] if kind == "loras" else []
    server.set_model_path("lora", str(_nest / "Illustrious"))
    _ls.reset_cache()
    _nd = _ls.build_lora_list()
    _rows = sorted((i["category"], i["folder"], i.get("catFolder")) for i in _nd["items"])
    ok("preferred path: catFolder is the category's own folder, same root as folder (local scan)",
       _rows == [("Character", "Illustrious/Character", "Illustrious/Character"), ("Character", "Illustrious/Character/Genshin", "Illustrious/Character")], str(_rows))
    # LoRA Manager 那條路：folder 一樣從 loras 根算
    _lm = [{"file_path": str(_nest / "Illustrious" / "Character" / "Genshin" / "b.safetensors"), "folder": "Illustrious/Character/Genshin"},
           {"file_path": str(_nest / "Illustrious" / "Character" / "a.safetensors"), "folder": "Illustrious/Character"}]
    _lmd = _ls.from_lora_manager(_lm)
    _lrows = sorted((i["category"], i["folder"], i.get("catFolder")) for i in _lmd["items"])
    ok("preferred path: catFolder is the category's own folder (LoRA Manager)",
       _lrows == [("Character", "Illustrious/Character", "Illustrious/Character"), ("Character", "Illustrious/Character/Genshin", "Illustrious/Character")], str(_lrows))
    # loras 是捷徑／符號連結（CI 的暫存路徑也有別名：macOS /var → /private/var、Windows RUNNER~1）：偏好路徑存的是
    # 真正的路徑，LoRA Manager 回的是捷徑那邊的路徑。以前字面比對不上，整份 LoRA 都被濾掉（GitHub CI 上面那項一直紅）。
    _real_loras = _pref_td / "real-loras"
    (_real_loras / "Illustrious" / "Character").mkdir(parents=True)
    (_real_loras / "Illustrious" / "Character" / "c.safetensors").write_bytes(b"")
    _link_loras = _pref_td / "link-loras"
    try:
        if _os.name == "nt":
            import _winapi
            _winapi.CreateJunction(str(_real_loras), str(_link_loras))
        else:
            _os.symlink(_real_loras, _link_loras, target_is_directory=True)
        _linked = True
    except (OSError, AttributeError, ImportError):
        _linked = False
    if _linked:
        _ls.comfy_model_dirs = lambda kind: [_link_loras] if kind == "loras" else []
        server.set_model_path("lora", str(_link_loras / "Illustrious"))
        _ls.reset_cache()
        _alias = _ls.from_lora_manager([{"file_path": str(_link_loras / "Illustrious" / "Character" / "c.safetensors"), "folder": "Illustrious/Character"}])
        ok("preferred path: a linked loras folder still lists LoRA Manager's LoRAs",
           [(i["category"], i["folder"], i["catFolder"], i["file"]) for i in _alias["items"]] == [("Character", "Illustrious/Character", "Illustrious/Character", "c.safetensors")], str(_alias["items"]))
        ok("preferred path: is_under sees through the link both ways",
           _ls.is_under(_link_loras / "Illustrious" / "Character" / "c.safetensors", (_real_loras / "Illustrious").resolve())
           and _ls.is_under((_real_loras / "Illustrious" / "Character" / "c.safetensors").resolve(), _link_loras / "Illustrious")
           and not _ls.is_under(_link_loras / "Illustrious" / "Character" / "c.safetensors", _lroot))
    _ls.comfy_model_dirs = lambda kind: [_lroot] if kind == "loras" else []
    server.set_model_path("lora", str(_lroot / "A"))
    _ls.reset_cache()
    _alias = _pref_td / "lora-root-alias"
    try:
        _alias.symlink_to(_lroot, target_is_directory=True)
    except OSError:
        print("skip preferred path symlink fixture (not permitted on this system)")
    else:
        _ls.comfy_model_dirs = lambda kind: [_alias] if kind == "loras" else []
        _ls.reset_cache()
        _alias_items = _ls.build_lora_list()["items"]
        _alias_names = [((i["folder"] + "\\") if i["folder"] else "") + i["file"] for i in _alias_items]
        ok("preferred path: aliased ComfyUI root keeps model names", _alias_names == ["A\\x.safetensors"], str(_alias_names))
        ok("preferred path: aliased root serves only selected previews", _ls.preview_path("A", "x.preview.png") is not None and _ls.preview_path("B", "y.safetensors") is None)
        _ls.comfy_model_dirs = lambda kind: [_lroot] if kind == "loras" else []
    try:
        server.set_model_path("lora", str(_pref_td / "missing"))
        ok("preferred path: a missing folder is refused", False)
    except ValueError:
        ok("preferred path: a missing folder is refused", True)
    ok("preferred path: empty clears it", server.set_model_path("lora", "")["path"] == "" and not wfmod.load_settings().get("loraPath"))

    _croot = _pref_td / "ckpt"
    (_croot / "sub").mkdir(parents=True)
    (_croot / "sub" / "m1.safetensors").write_bytes(b"")
    server.models_from_comfy = lambda kind: ["sub\\m1.safetensors", "other\\m2.safetensors"]
    server.lm_checkpoints = lambda: {}
    server.set_model_path("ckpt", str(_croot))
    _items, _ = server.checkpoints_for_ui()
    ok("preferred path: checkpoints outside the folder are hidden", [i["ckpt_name"] for i in _items] == ["sub\\m1.safetensors"], str(_items))
    server.set_model_path("ckpt", "")
    _items, _ = server.checkpoints_for_ui()
    ok("preferred path: cleared shows every checkpoint again", len(_items) == 2, str(_items))
    ok("preferred path: folder window only for a page opened on this computer", server.paths_status("100.64.0.9")["pick"] is False)
finally:
    _ls.lora_manager_list, _ls.comfy_model_dirs, server.models_from_comfy, server.lm_checkpoints = _saved
    _ls.reset_cache()

# 沒設定 ComfyUI 位址時自動找：8188 沒有就試 ComfyUI Desktop 的 8000（這裡用假的伺服器代替）。
import http.server as _hs
class _FakeComfy(_hs.BaseHTTPRequestHandler):
    def do_GET(self):
        body = b'{"system": {"os": "test"}}' if self.path == "/system_stats" else b"{}"
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a):
        pass
_fake = _hs.HTTPServer(("127.0.0.1", 0), _FakeComfy)
_th.Thread(target=_fake.serve_forever, daemon=True).start()
_dead = socket.socket(); _dead.bind(("127.0.0.1", 0)); _dead_port = _dead.getsockname()[1]; _dead.close()
_old_cands = wfmod.COMFY_CANDIDATES
wfmod.COMFY_CANDIDATES = (f"http://127.0.0.1:{_dead_port}", f"http://127.0.0.1:{_fake.server_port}")
wfmod._DETECT.update(base="", t=0.0, ok=False)
ok("comfy detect: finds the second address when the first is down", wfmod.detect_comfy_base() == f"http://127.0.0.1:{_fake.server_port}", wfmod.detect_comfy_base())
_fake.shutdown()
wfmod.COMFY_CANDIDATES = _old_cands
wfmod._DETECT.update(base="", t=0.0, ok=False)

# 啟動檔設 OPEN_BROWSER=1：伺服器開始接連線之後才開瀏覽器（以前 start.bat 先開，快的電腦會撲空）。
import webbrowser as _wb
_opened = []
_old_open = _wb.open
_wb.open = lambda url, *a, **k: _opened.append(url)
_env_os.environ.pop("OPEN_BROWSER", None)
server.open_browser(8796, delay=0)
_th.Event().wait(0.2)
ok("open browser: off unless the launcher asks", _opened == [], str(_opened))
_env_os.environ["OPEN_BROWSER"] = "1"
server.open_browser(8796, delay=0)
_th.Event().wait(0.3)
ok("open browser: opens the local page", _opened == ["http://127.0.0.1:8796/"], str(_opened))
_env_os.environ.pop("OPEN_BROWSER", None)
_wb.open = _old_open

# 不在允許清單的裝置（同一個 Wi-Fi 的手機）打開網頁：拿到說明頁（為什麼、怎麼開），API 照舊回 JSON 403。
import urllib.request as _ur, urllib.error as _ue
_old_nets = server.ALLOW_NETS
server.ALLOW_NETS = parse_allow_nets("10.0.0.0/8")
_srv = server.AppServer(("127.0.0.1", 0), server.Handler)
_th.Thread(target=_srv.serve_forever, daemon=True).start()
_base_url = f"http://127.0.0.1:{_srv.server_address[1]}"
try:
    _ur.urlopen(_base_url + "/", timeout=5)
    ok("refused page: blocked device gets 403", False)
except _ue.HTTPError as _e:
    _body = _e.read().decode("utf-8")
    ok("refused page: blocked device gets an explanation page", _e.code == 403 and "Tailscale" in _body and "ALLOW_NET=" in _body and "127.0.0.0/24" in _body, _body[:200])
try:
    _ur.urlopen(_base_url + "/api/ping", timeout=5)
    ok("refused page: API stays JSON", False)
except _ue.HTTPError as _e:
    ok("refused page: API stays JSON", _e.code == 403 and json.loads(_e.read()).get("error") == "forbidden")
_srv.shutdown()
_srv.server_close()
server.ALLOW_NETS = _old_nets

# 開場動畫（web6/ink-intro.js）：網頁帶這次啟動的編號（cookie 名字帶埠號），304 也帶；js、API 不帶。
_srv = server.AppServer(("127.0.0.1", 0), server.Handler)
_th.Thread(target=_srv.serve_forever, daemon=True).start()
_port = _srv.server_address[1]
_base_url = f"http://127.0.0.1:{_port}"
try:
    _r = _ur.urlopen(_base_url + "/", timeout=5)
    _ck = _r.headers.get("Set-Cookie") or ""
    ok("boot cookie: page carries this run's id", _ck.startswith(f"mochi_boot_{_port}={server.BOOT_ID};") and "Path=/" in _ck, _ck)
    _etag = _r.headers.get("ETag")
    try:
        _ur.urlopen(_ur.Request(_base_url + "/", headers={"If-None-Match": _etag}), timeout=5)
        ok("boot cookie: 304 carries it too", False, "expected 304")
    except _ue.HTTPError as _e:
        ok("boot cookie: 304 carries it too", _e.code == 304 and server.BOOT_ID in (_e.headers.get("Set-Cookie") or ""), str(_e.code))
    _js = _ur.urlopen(_base_url + "/engine.js", timeout=5)
    ok("boot cookie: scripts don't carry it", _js.headers.get("Set-Cookie") is None)
    ok("boot cookie: id is fresh hex", len(server.BOOT_ID) == 12 and all(c in "0123456789abcdef" for c in server.BOOT_ID), server.BOOT_ID)
finally:
    _srv.shutdown()
    _srv.server_close()

# 出圖日誌：上次寫到半行就斷電，下一筆不能黏在殘行後面一起丟掉。
import gen_log as _gl
_glp = _gl._path()
with _glp.open("a", encoding="utf-8") as _f:
    _f.write('{"t":"gen","id":"torn-half","at":1,"pos')
_gl._append({"t": "gen", "id": "after-torn", "at": 2})
ok("gen log: entry after a torn line survives", any(r.get("id") == "after-torn" for r in _gl._load()))

# LoRA／底模預覽的縮圖：網址 w= 只收 480、960；有 Pillow 就縮成 webp、存快取，沒 Pillow 或不必縮就回 None（給原圖）。
ok("thumb width: only 480 / 960", server.thumb_width({"w": ["480"]}) == 480 and server.thumb_width({"w": ["960"]}) == 960 and server.thumb_width({"w": ["123"]}) == 0 and server.thumb_width({"w": ["x"]}) == 0 and server.thumb_width({}) == 0)
ok("thumb: not an image → None (serve the original)", server.preview_thumb(b"not an image", 480) is None)
if server._pil_image() is not None:
    import io as _io
    from PIL import Image as _Img

    _buf = _io.BytesIO()
    _Img.effect_noise((832, 1216), 60).convert("RGB").save(_buf, "PNG")
    _big = _buf.getvalue()
    _t = server.preview_thumb(_big, 480)
    ok("thumb: big PNG becomes a 480-wide webp, much smaller", bool(_t) and _t[:4] == b"RIFF" and _Img.open(_io.BytesIO(_t)).size[0] == 480 and len(_t) < len(_big) / 3, f"{len(_big)} -> {len(_t or b'')}")
    ok("thumb: cached on disk (second call reads the file)", any(server.THUMB_DIR.glob("*-480.webp")) and server.preview_thumb(_big, 480) == _t)
    _buf2 = _io.BytesIO()
    _Img.new("RGB", (300, 400), "red").save(_buf2, "PNG")
    ok("thumb: already smaller than the width → None", server.preview_thumb(_buf2.getvalue(), 480) is None)
    _old_pil = server._pil_image
    server._pil_image = lambda: None
    _b3 = _io.BytesIO()
    _Img.effect_noise((900, 900), 40).convert("RGB").save(_b3, "PNG")
    ok("thumb: no Pillow → None (original is served)", server.preview_thumb(_b3.getvalue(), 480) is None)
    server._pil_image = _old_pil
else:
    print("skip thumb tests: Pillow not installed")

# 生成中的預覽：ComfyUI 啟動參數沒開預覽（ComfyUI Desktop 預設）就替這一張要 latent2rgb；自己設過的照他的。
ok("preview: no --preview-method -> not set", not server.comfy_sets_preview(["main.py", "--listen"]))
ok("preview: --preview-method latent2rgb / taesd / auto -> set", all(server.comfy_sets_preview(["main.py", "--preview-method", m]) for m in ("latent2rgb", "taesd", "auto")) and server.comfy_sets_preview(["main.py", "--preview-method=taesd"]))
ok("preview: --preview-method none -> not set", not server.comfy_sets_preview(["main.py", "--preview-method", "none"]))
_saved_pv = (server.api, server.comfy_base, server.PREVIEW_METHOD, dict(server._PREVIEW_ARGV))
try:
    server.comfy_base = lambda: "http://127.0.0.1:8000"
    server.PREVIEW_METHOD = ""
    server._PREVIEW_ARGV.update(base=None, t=0.0, set=False)
    server.api = lambda m, p, timeout=None, **k: {"system": {"argv": ["main.py", "--port", "8000"]}}
    ok("preview: Desktop-style launch (no preview arg) asks for latent2rgb per prompt", server.preview_extra() == {"preview_method": "latent2rgb"})
    server._PREVIEW_ARGV.update(base=None)
    server.api = lambda m, p, timeout=None, **k: {"system": {"argv": ["main.py", "--preview-method", "taesd"]}}
    ok("preview: user's own --preview-method is respected (nothing sent)", server.preview_extra() == {})
    server.PREVIEW_METHOD = "none"
    ok("preview: comfy.previewMethod in config wins", server.preview_extra() == {"preview_method": "none"})
    server.PREVIEW_METHOD = ""
    server._PREVIEW_ARGV.update(base=None)
    server.api = lambda *a, **k: (_ for _ in ()).throw(OSError("down"))
    ok("preview: ComfyUI unreachable -> still asks for latent2rgb (harmless on old ComfyUI)", server.preview_extra() == {"preview_method": "latent2rgb"})
finally:
    server.api, server.comfy_base, server.PREVIEW_METHOD = _saved_pv[0], _saved_pv[1], _saved_pv[2]
    server._PREVIEW_ARGV.clear()
    server._PREVIEW_ARGV.update(_saved_pv[3])

# 作品冊的圖 /api/recipes/files/<name>：?w=480／960 給縮圖（webp），ETag 是內容雜湊帶寬度，If-None-Match 對上回 304。
# 作品冊的檔案導去暫存資料夾：這支測試沒設 RECIPE_DATA_DIR，不能讀寫真的 data/recipes。
import hashlib  # noqa: E402
import recipes as _rc  # noqa: E402

_saved_rc = _rc.FILES_DIR
_rc.FILES_DIR = Path(_env_tmp.mkdtemp()) / "files"
_rsrv = server.AppServer(("127.0.0.1", 0), server.Handler)
_th.Thread(target=_rsrv.serve_forever, daemon=True).start()
_rbase = f"http://127.0.0.1:{_rsrv.server_address[1]}/api/recipes/files/"


def _rget(name, query="", etag=None):
    req = _ur.Request(_rbase + name + query, headers={"If-None-Match": etag} if etag else {})
    try:
        with _ur.urlopen(req, timeout=10) as r:
            return r.status, dict(r.headers), r.read()
    except _ue.HTTPError as e:
        return e.code, dict(e.headers), e.read()


try:
    _rc.files_dir().mkdir(parents=True, exist_ok=True)
    if server._pil_image() is not None:
        import io as _io2
        from PIL import Image as _Img2

        _b = _io2.BytesIO()
        _Img2.effect_noise((1024, 1024), 60).convert("RGB").save(_b, "PNG")
        _orig = _b.getvalue()
        (_rc.files_dir() / "album-a.png").write_bytes(_orig)
        _st, _h, _body = _rget("album-a.png", "?w=480")
        ok("album files: ?w=480 → 480 寬的 webp、比原圖小很多", _st == 200 and _h.get("Content-Type") == "image/webp" and _body[:4] == b"RIFF" and _Img2.open(_io2.BytesIO(_body)).size[0] == 480 and len(_body) < len(_orig) / 3, f"{_st} {_h.get('Content-Type')} {len(_body)} / {len(_orig)}")
        _tag = _h.get("ETag") or ""
        ok("album files: ETag 是內容 sha1 帶寬度", _tag == '"' + hashlib.sha1(_orig).hexdigest() + '-w480"', _tag)
        ok("album files: 快取每次回來問（檔名會被同名的新作品重用）", _h.get("Cache-Control") == "private, no-cache", str(_h.get("Cache-Control")))
        _st2, _h2, _body2 = _rget("album-a.png", "?w=480", _tag)
        ok("album files: 第二次帶 If-None-Match 回 304、沒有本體", _st2 == 304 and _body2 == b"" and _h2.get("ETag") == _tag, f"{_st2} {len(_body2)}")
        _st3, _h3, _body3 = _rget("album-a.png")
        ok("album files: 沒帶 w 給原圖，ETag 不帶寬度", _st3 == 200 and _body3 == _orig and _h3.get("ETag") == '"' + hashlib.sha1(_orig).hexdigest() + '"')
        ok("album files: 原圖的 ETag 拿去問縮圖不算數", _rget("album-a.png", "?w=480", _h3.get("ETag"))[0] == 200)
        _st4, _h4, _ = _rget("album-a.png", "?w=123")
        ok("album files: 不認得的寬度給原圖", _st4 == 200 and _h4.get("Content-Type") == "image/png")
        (_rc.files_dir() / "album-a.png").write_bytes(_orig[:-16] + b"x" * 16)
        ok("album files: 同名換了內容，舊 ETag 不再 304", _rget("album-a.png", "?w=480", _tag)[0] == 200)
    else:
        print("skip album thumb tests: Pillow not installed")
    _b2 = b"\x89PNG small"
    (_rc.files_dir() / "tiny.png").write_bytes(_b2)
    _st5, _h5, _body5 = _rget("tiny.png", "?w=480")
    ok("album files: 縮不了（不是真的圖）照舊給原圖", _st5 == 200 and _body5 == _b2 and _h5.get("Content-Type") == "image/png", f"{_st5} {_h5.get('Content-Type')}")
    ok("album files: 找不到回 404", _rget("nope.png")[0] == 404)
    # 網址打錯、瀏覽器直接開：給看得懂的 404 頁；網頁程式 fetch、/api/ 照舊回 JSON。
    _root = f"http://127.0.0.1:{_rsrv.server_address[1]}"
    def _nf(path, headers):
        try:
            with _ur.urlopen(_ur.Request(_root + path, headers=headers), timeout=10) as r:
                return r.status, r.headers.get("Content-Type", ""), r.read()
        except _ue.HTTPError as e:
            return e.code, e.headers.get("Content-Type", ""), e.read()
    _s, _ct, _b = _nf("/no-such-page", {"Sec-Fetch-Mode": "navigate", "Accept": "text/html"})
    ok("404：瀏覽器開打錯的網址給 HTML 頁和回首頁連結", _s == 404 and _ct.startswith("text/html") and b'href="/"' in _b, f"{_s} {_ct}")
    _s, _ct, _b = _nf("/no-such.js", {"Accept": "*/*"})
    ok("404：程式抓檔照舊回 JSON", _s == 404 and _ct.startswith("application/json"), f"{_s} {_ct}")
    _s, _ct, _b = _nf("/api/no-such", {"Sec-Fetch-Mode": "navigate", "Accept": "text/html"})
    ok("404：/api/ 就算是瀏覽器直接開也回 JSON", _s == 404 and _ct.startswith("application/json"), f"{_s} {_ct}")
finally:
    _rsrv.shutdown()
    _rsrv.server_close()
    _rc.FILES_DIR = _saved_rc

# Telegram 設定檔也是安全寫入：正本＋.bak、不留暫存檔；正本壞了用 .bak 換回。
import contextlib as _ctx  # noqa: E402

_tgd = Path(_env_tmp.mkdtemp())
_saved_tg = (server.TG_SECRETS, dict(server._tg))
server.TG_SECRETS = _tgd / ".secrets" / "telegram.json"
try:
    server.tg_apply_config({"token": "123:SAFE", "chatId": "@c", "enabled": True})
    _tbak = server.TG_SECRETS.with_name("telegram.json.bak")
    ok("telegram 存檔：正本和 .bak、沒有暫存檔", server.TG_SECRETS.is_file() and _tbak.is_file() and not list(server.TG_SECRETS.parent.glob("*.tmp")))
    server.TG_SECRETS.write_text("", encoding="utf-8")  # 0 位元組：停電時 write_text 留下的樣子
    server._tg.update(token="", chatId="")
    with _ctx.redirect_stdout(_io.StringIO()):
        server.tg_load()
    ok("telegram 讀檔：正本壞了用 .bak", server._tg["token"] == "123:SAFE" and server._tg["chatId"] == "@c")
finally:
    server.TG_SECRETS = _saved_tg[0]
    server._tg.clear()
    server._tg.update(_saved_tg[1])

# 開機時問 ComfyUI 的幾項在背景執行緒做：main() 不同步等（ComfyUI 卡住時要 19 秒才開始接連線）。
_main_src = inspect.getsource(server.main)
ok("boot: main 把問 ComfyUI 的檢查丟到背景", "threading.Thread(target=boot_comfy_report" in _main_src and "check_ckpt()" not in _main_src and "_comfy_answers" not in _main_src and "lora_manager_count" not in _main_src and "prune_hires_inputs" not in _main_src)
_saved_boot = (server.comfy_base, wfmod._comfy_answers, server.lora_scan.lora_manager_count, server.check_ckpt, server.prune_hires_inputs)
try:
    server.comfy_base = lambda: "http://127.0.0.1:1"
    wfmod._comfy_answers = lambda base, timeout=0.6: True
    server.lora_scan.lora_manager_count = lambda *a, **k: 7
    server.check_ckpt = lambda: print("ckpt     fake")
    server.prune_hires_inputs = lambda: []
    _out = _io.StringIO()
    with _ctx.redirect_stdout(_out):
        server.boot_comfy_report()
    ok("boot: 背景檢查照樣印 Comfy、LoRA Manager、底模", "Comfy http://127.0.0.1:1" in _out.getvalue() and "LoRA Manager：7 個" in _out.getvalue() and "ckpt     fake" in _out.getvalue(), _out.getvalue())
    server.check_ckpt = lambda: (_ for _ in ()).throw(RuntimeError("boom"))
    with _ctx.redirect_stdout(_io.StringIO()) as _o2:
        server.boot_comfy_report()
    ok("boot: 背景檢查出錯不會丟出去", "開機檢查沒做完" in _o2.getvalue())
finally:
    server.comfy_base, wfmod._comfy_answers, server.lora_scan.lora_manager_count, server.check_ckpt, server.prune_hires_inputs = _saved_boot

# 送印的工作編號由網頁取（gen.js）：還沒建起來就按停，晚到的同編號送印擋掉；同編號重送接回同一張，不畫兩次。
_saved_job = (server.GenJob.start, server.find_job)
try:
    server.GenJob.start = lambda self: self
    _made = {}
    server.find_job = lambda jid: _made.get(str(jid or ""))
    ok("job id: 編號格式不對就不收", server.client_job_id("a b") is None and server.client_job_id("x" * 65) is None and server.client_job_id("abcDEF12_-") == "abcDEF12_-")
    ok("job id: 還沒建起來就按停 → 記下編號", server.cancel_job_id("early000001") == "early")
    _state, _job = server.open_gen_job({"job": "early000001", "positive": "x"})
    ok("job id: 晚到的同編號送印擋掉", _state == "cancelled" and _job is None)
    _state, _job = server.open_gen_job({"job": "fresh000001", "positive": "x"})
    ok("job id: 新的編號照用，payload 裡不留 job", _state == "new" and _job.id == "fresh000001" and "job" not in _job.payload)
    _made["fresh000001"] = _job
    _state2, _job2 = server.open_gen_job({"job": "fresh000001", "positive": "x"})
    ok("job id: 同編號重送接回同一張", _state2 == "again" and _job2 is _job)
    ok("job id: 編號亂打的停回 missing", server.cancel_job_id("??") == "missing")
    # 按停時 ComfyUI 沒回應：下一張照樣送得出去；重複按停只跟 ComfyUI 說一次。
    import threading as _th0  # noqa: E402

    _entered, _release, _sent = _th0.Event(), _th0.Event(), []
    _saved_api0 = server.api

    def _hung_api(method, path, body=None, timeout=60):
        _sent.append(path)
        _entered.set()
        _release.wait(10)
        return {}

    try:
        server.api = _hung_api
        _job.prompt_id = "pid-hung-0001"
        _stops = []
        _t0 = _th0.Thread(target=lambda: _stops.append(server.cancel_job_id("fresh000001")), daemon=True)
        _t0.start()
        _entered.wait(5)
        _opened = []
        _t1 = _th0.Thread(target=lambda: _opened.append(server.open_gen_job({"job": "after000001", "positive": "x"})), daemon=True)
        _t1.start()
        _t1.join(3)
        ok("job id: 停的那張還在等 ComfyUI，下一張照樣送得出去", _t0.is_alive() and bool(_opened) and _opened[0][0] == "new", str(_opened))
        ok("job id: 停到一半再按一次，不重複取消", server.cancel_job_id("fresh000001") == "cancelled" and _sent == ["/queue"], str(_sent))
        _release.set()
        _t0.join(5)
        ok("job id: ComfyUI 回來後停完，佇列和中斷各一次", _stops == ["cancelled"] and _job.cancelled and _sent == ["/queue", "/interrupt"], str((_stops, _sent)))
    finally:
        _release.set()
        server.api = _saved_api0
    _state3, _job3 = server.open_gen_job({"positive": "x"})
    ok("job id: 舊網頁沒帶編號照舊由伺服器取", _state3 == "new" and len(_job3.id) == 16)
finally:
    server.GenJob.start, server.find_job = _saved_job

# 伺服器重開過：網頁拿工作編號、prompt_id 回來問這張後來怎麼了（/api/gen/recover）。
_saved_rec = (server.gen_log.all_items, server.api)
try:
    server.gen_log.all_items = lambda: [{"id": "logged00001", "ok": True, "image": "/api/image?filename=a.png", "seed": 7}, {"id": "bad00000001", "ok": False, "error": "顯示卡記憶體不夠"}]
    ok("recover: 出圖日誌有就直接給成品", server.recover_gen("logged00001", "") == {"ok": True, "state": "done", "image": "/api/image?filename=a.png", "seed": 7})
    ok("recover: 日誌記成失敗就說原因", server.recover_gen("bad00000001", "")["state"] == "failed")
    _hist = {"pid-done-01": {"outputs": {"9": {"images": [{"filename": "b.png", "subfolder": "", "type": "output"}]}}, "status": {"completed": True}}}
    _queue = {"queue_running": [[0, "pid-run-001"]], "queue_pending": []}
    server.api = lambda method, path, *a, **k: (_hist if path.startswith("/history/") else _queue)
    _r = server.recover_gen("gone0000001", "pid-done-01")
    ok("recover: ComfyUI 畫完了就給成品", _r["state"] == "done" and "b.png" in _r["image"], str(_r))
    # 多輸出工作流：PreviewImage（temp）排在 SaveImage 前面，照送出去的工作流認成品（第五輪 Astra）。
    _wf = {"5": {"class_type": "PreviewImage", "inputs": {}}, "9": {"class_type": "SaveImage", "inputs": {}}}
    _hist["pid-multi-01"] = {"prompt": [0, "pid-multi-01", _wf, {}, ["5", "9"]], "outputs": {"5": {"images": [{"filename": "mid.png", "subfolder": "", "type": "temp"}]}, "9": {"images": [{"filename": "final.png", "subfolder": "", "type": "output"}]}}, "status": {"completed": True}}
    _r = server.recover_gen("gone0000001", "pid-multi-01")
    ok("recover: 多輸出工作流挑 SaveImage 的成品，不是排在前面的預覽", "final.png" in (_r.get("image") or ""), str(_r))
    _hist["pid-multi-02"] = {"outputs": {"5": {"images": [{"filename": "mid.png", "subfolder": "", "type": "temp"}]}, "9": {"images": [{"filename": "final.png", "subfolder": "", "type": "output"}]}}, "status": {"completed": True}}
    _r = server.recover_gen("gone0000001", "pid-multi-02")
    ok("recover: 認不出工作流時 output 的圖先於 temp", "final.png" in (_r.get("image") or ""), str(_r))
    ok("recover: 還在 ComfyUI 佇列裡就等", server.recover_gen("gone0000001", "pid-run-001")["state"] == "pending")
    ok("recover: 兩邊都沒有就是不見了", server.recover_gen("gone0000001", "pid-none-01")["state"] == "gone")
    ok("recover: prompt_id 格式不對不去問 ComfyUI", server.recover_gen("gone0000001", "../x")["state"] == "gone")
    server.api = lambda *a, **k: (_ for _ in ()).throw(ConnectionRefusedError())
    ok("recover: ComfyUI 連不上回 unknown（網頁等一下再問）", server.recover_gen("gone0000001", "pid-run-001")["state"] == "unknown")
finally:
    server.gen_log.all_items, server.api = _saved_rec

# ---------- 收藏索引的快取（第五輪 Astra：快取鍵在迴圈裡被蓋掉，卡冊每查一張牌就重讀整本作品冊） ----------
_calls = {"n": 0}
_real_list = server.recipes.list_recipes
def _counting_list(*a, **k):
    _calls["n"] += 1
    return [{"id": "fav1", "seed": 7, "positive": "1girl, red hair", "image": {"file": "a.png"}}]
server.recipes.list_recipes = _counting_list
try:
    server._FAV_CACHE.update(key=None, value=None)
    server.favorite_index()
    server.favorite_index()
    server.favorite_index()
    ok("收藏索引：作品冊沒變，連查三次只讀一次", _calls["n"] == 1, str(_calls["n"]))
finally:
    server.recipes.list_recipes = _real_list
    server._FAV_CACHE.update(key=None, value=None)

# ---------- 卡面自訂提示詞（卡冊的「提示詞」視窗，2026-10-26） ----------
import card_art_custom as _cac  # noqa: E402

# 存檔讀壞：存一張不能把其他的自訂整份蓋掉（第五輪 Astra 找到）。有 .bak 就從備份接著存；沒備份就不存、壞檔留著。
_cac.save("cardA", "1girl, a", "")
_cac.save("cardB", "1girl, b", "")
_good = _cac.PATH.read_text(encoding="utf-8")
_cac.PATH.write_text(_good[: len(_good) // 2], encoding="utf-8")
_cac.save("cardC", "1girl, c", "")
ok("卡面自訂：正本讀壞、有備份：從備份接著存，三張都在", set(_cac.load()) >= {"cardA", "cardB", "cardC"}, str(sorted(_cac.load())))
_cac.PATH.write_text("{broken", encoding="utf-8")
_cac.backup_bak = _cac.PATH.with_name(_cac.PATH.name + ".bak")
_cac.backup_bak.write_text("{also broken", encoding="utf-8")
try:
    _cac.save("cardD", "1girl, d", "")
    ok("卡面自訂：正本、備份都壞：不存、說出來（StoreCorrupt）", False)
except server.file_lock.StoreCorrupt:
    ok("卡面自訂：正本、備份都壞：不存、說出來（StoreCorrupt）", True)
ok("卡面自訂：壞掉的那份改名留著", any(p.name.startswith(_cac.PATH.name + ".corrupt-") for p in _cac.PATH.parent.iterdir()))
for _p in list(_cac.PATH.parent.iterdir()):
    if _p.name.startswith(_cac.PATH.name):
        _p.unlink()

_job_tag = next(iter(server.card_job_defaults()), "")
ok("卡面自訂：預設提示詞讀 card_jobs.json", bool(_job_tag) and server.card_art_prompt_info(_job_tag)["default"]["positive"])
try:
    server.card_art_prompt_info("no such card at all")
    ok("卡面自訂：沒有卡面的牌回 KeyError（404）", False)
except KeyError:
    ok("卡面自訂：沒有卡面的牌回 KeyError（404）", True)
try:
    server.save_card_prompt({"tag": _job_tag, "positive": "1girl, (loli:1.2), smile", "negative": ""})
    ok("卡面自訂：正面有封鎖字（含權重括號）擋下", False)
except server.PromptBlocked:
    ok("卡面自訂：正面有封鎖字（含權重括號）擋下", True)
ok("卡面自訂：被擋的沒有存", _job_tag not in _cac.load())
_saved = server.save_card_prompt({"tag": _job_tag, "positive": " 1girl ,  adult , red sweater ,", "negative": "blurry"})
ok("卡面自訂：存下（逗號、空白整理過）", _saved["custom"] and _saved["custom"]["positive"] == "1girl, adult, red sweater", str(_saved["custom"]))
ok("卡面自訂：NO_CARD_BAKE 只記下、不烘", _saved["bake"]["state"] == "saved")
_jobs = _cac.apply([{"tag": _job_tag, "positive": "x", "negative": ""}])
ok("卡面自訂：烘卡清單換成自訂的正面", _jobs[0]["positive"] == "1girl, adult, red sweater" and _jobs[0]["custom"])
ok("卡面自訂：負面一定接上擋未成年的那串", all(t in _jobs[0]["negative"].split(", ") for t in _cac.AGE_GUARD) and _jobs[0]["negative"].startswith("blurry"))
ok("卡面自訂：負面已經有的不重複接", _cac.guard_negative("loli, child, blurry").count("loli") == 1)
_default = server.card_art_prompt_info(_job_tag)["default"]
_same = server.save_card_prompt({"tag": _job_tag, "positive": _default["positive"], "negative": _default["negative"]})
ok("卡面自訂：存成跟預設一樣就是恢復預設", _same["custom"] is None and _job_tag not in _cac.load())
server.save_card_prompt({"tag": _job_tag, "positive": "1girl, adult, blue sweater", "negative": ""})
ok("卡面自訂：恢復預設刪掉自訂", server.reset_card_prompt(_job_tag)["custom"] is None and not _cac.load())
try:
    server.save_card_prompt({"tag": _job_tag, "positive": "  ,  ", "negative": ""})
    ok("卡面自訂：正面空的不收", False)
except _cac.CustomError:
    ok("卡面自訂：正面空的不收", True)
sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_card_art as _fca  # noqa: E402
_cac.save(_job_tag, "1girl, adult, green sweater", "")
ok("卡面自訂：第一次準備的卡面檢查照自訂的比對（不會當成舊版再抓公開包）",
   any(j.get("tag") == _job_tag and j.get("positive") == "1girl, adult, green sweater" for j in _fca.load_jobs()))
_cac.remove(_job_tag)

# === 底模格式：Illustrious／Pony／Anima（不連 ComfyUI） ============================
import prompt_formats as _pf

_ill = _pf.convert_positive("1girl, masterpiece, best quality, amazing quality, nsfw, explicit", _pf.ILLUSTRIOUS, "general")
ok("format: illustrious rating after cast, quality at the end", _ill == "1girl, general, masterpiece, best quality, amazing quality", _ill)
_ill_q = _pf.convert_positive("1girl, solo, long hair, smile", _pf.ILLUSTRIOUS, "questionable")
ok("format: illustrious questionable writes nsfw after cast", _ill_q == "1girl, solo, nsfw, long hair, smile, masterpiece, best quality, amazing quality", _ill_q)
_ill_char = _pf.convert_positive("1girl, solo, hatsune miku, vocaloid, explicit, long hair", _pf.ILLUSTRIOUS, "questionable")
ok("format: illustrious preserves rating slot after character and series", _ill_char == "1girl, solo, hatsune miku, vocaloid, nsfw, long hair, masterpiece, best quality, amazing quality", _ill_char)
_pony = _pf.convert_positive(_ill, _pf.PONY, "sensitive")
ok(
    "format: pony prefix, old quality removed",
    _pony == "score_9, score_8_up, score_7_up, score_6_up, source_anime, rating_questionable, 1girl",
    _pony,
)
_anima_pos = _pf.convert_positive(_pony, _pf.ANIMA, "explicit")
ok(
    "format: anima prefix, score and rating words removed",
    _anima_pos == "masterpiece, best quality, explicit, 1girl",
    _anima_pos,
)
ok("format: converting again changes nothing", _pf.convert_positive(_anima_pos, _pf.ANIMA, "explicit") == _anima_pos)
ok("format: illustrious twice changes nothing", _pf.convert_positive(_ill, _pf.ILLUSTRIOUS, "general") == _ill)
_weighted = _pf.convert_positive("(masterpiece:1.2), (best quality:1.1), 1girl, (nsfw:1.3)", _pf.PONY, "explicit")
ok(
    "format: weighted quality tags are stripped",
    _weighted == "score_9, score_8_up, score_7_up, score_6_up, source_anime, rating_explicit, 1girl",
    _weighted,
)
# 照這張再印（keepPrompt）：同一家的寫法一字不動（舊的分級放尾巴、有 sfw 的也照當時的），別家的照樣轉。
_old = "1girl, red hair, kimono, sfw, general, masterpiece, best quality, amazing quality"
ok("reprint: old illustrious prompt is sent word for word", _pf.positive_for(_old, _pf.ILLUSTRIOUS, "general", keep=True) == _old)
ok("reprint: weights and escapes stay", _pf.positive_for(_w := r"1girl, (kimono:1.2), saber \(fate\), nsfw, explicit, ink, masterpiece, best quality, amazing quality", _pf.ILLUSTRIOUS, "sensitive", keep=True) == _w)
ok("reprint: a normal draw is still rewritten", _pf.positive_for(_old, _pf.ILLUSTRIOUS, "general") == "1girl, general, red hair, kimono, masterpiece, best quality, amazing quality")
ok("reprint: pony and anima keep their own prompts", all(_pf.positive_for(t, f, "general", keep=True) == t for t, f in ((_pony, _pf.PONY), (_anima_pos, _pf.ANIMA))))
ok("reprint: another family's model still converts", _pf.positive_for(_pony, _pf.ILLUSTRIOUS, "general", keep=True) == "1girl, general, masterpiece, best quality, amazing quality"
   and _pf.positive_for(_anima_pos, _pf.ILLUSTRIOUS, "general", keep=True) == "1girl, general, masterpiece, best quality, amazing quality"
   and _pf.positive_for(_old, _pf.PONY, "general", keep=True).startswith("score_9, "))
ok("reprint: a prompt with no quality words gets them", _pf.positive_for("1girl, smile", _pf.ILLUSTRIOUS, "general", keep=True) == "1girl, general, smile, masterpiece, best quality, amazing quality")
ok("format_of: unet is anima", _pf.format_of(r"unet:anima\anima-base-v1.0.safetensors") == "anima")
ok("format_of: filename pony", _pf.format_of(r"SDXL\ponyDiffusionV6XL.safetensors") == "pony")
ok("format_of: other is illustrious", _pf.format_of(r"illurtrious\wai.safetensors") == "illustrious")
ok("format_of: config fragment wins over unet", _pf.format_of("unet:anima-base.safetensors", {"anima-base": "pony"}) == "pony")
ok(
    "resolve keeps an explicit unet name",
    server.resolve_ckpt(r"unet:anima\anima-base-v1.0.safetensors", []) == r"unet:anima\anima-base-v1.0.safetensors",
)
ok("resolve rejects a unet path that climbs out", server.resolve_ckpt(r"unet:..\evil.safetensors", []) == str(server.CKPT).replace("/", "\\"))

_fmt_ckpts = server.checkpoints_for_ui
_fmt_models = server.models_from_comfy
_fmt_lm = server.lm_checkpoints
_fmt_cfg = server.CONFIG
server.checkpoints_for_ui = lambda: ([
    {"file": "wai.safetensors", "ckpt_name": r"illurtrious\wai.safetensors", "title": "WAI"},
    {"file": "ponyDiffusionV6XL.safetensors", "ckpt_name": "ponyDiffusionV6XL.safetensors", "title": "Pony"},
    {"file": "anima-base-v1.0.safetensors", "ckpt_name": "unet:anima-base-v1.0.safetensors", "title": "Anima"},
], "comfy")
try:
    _iw = server.build_workflow("1girl", 1024, 1024, 1, ckpt=r"illurtrious\wai.safetensors", rating="explicit")
    ok("illustrious workflow is still a checkpoint", _iw["13"]["class_type"] == "CheckpointLoaderSimple" and "14" not in _iw)
    ok("illustrious negative is unchanged", _iw["37"]["inputs"]["text"] == server.negative_for("explicit"))
    _pw = server.build_workflow(
        "1girl", 1024, 1024, 1,
        [{"folder": "style", "file": "a.safetensors", "strength": 0.5}],
        ckpt="ponyDiffusionV6XL.safetensors", rating="explicit",
    )
    ok(
        "pony inserts CLIPSetLastLayer before the text encode",
        _pw["14"]["class_type"] == "CLIPSetLastLayer"
        and _pw["14"]["inputs"]["stop_at_clip_layer"] == -2
        and _pw["14"]["inputs"]["clip"] == ["201", 1]
        and _pw["36"]["inputs"]["clip"] == ["14", 0]
        and _pw["35"]["inputs"]["model"] == ["201", 0],
        str(_pw.get("14")),
    )
    ok("pony negative adds the low scores", _pw["37"]["inputs"]["text"].startswith("score_6, score_5, score_4, source_pony, source_furry, source_cartoon"))
    _aw = server.build_workflow(
        "1girl, red hair", 832, 1216, 3,
        [{"file": "style.safetensors", "strength": 0.7}],
        ckpt="unet:anima-base-v1.0.safetensors", rating="general",
    )
    ok(
        "anima UNET CLIP VAE",
        _aw["13"]["class_type"] == "UNETLoader"
        and _aw["13"]["inputs"] == {"unet_name": "anima-base-v1.0.safetensors", "weight_dtype": "default"}
        and _aw["14"]["class_type"] == "CLIPLoader"
        and _aw["14"]["inputs"]["clip_name"] == "qwen_3_06b_base.safetensors"
        and _aw["14"]["inputs"]["type"] == "stable_diffusion"
        and _aw["14"]["inputs"]["device"] == "default"
        and _aw["15"]["class_type"] == "VAELoader"
        and _aw["15"]["inputs"]["vae_name"] == "qwen_image_vae.safetensors",
        str((_aw["13"], _aw["14"], _aw["15"])),
    )
    _ks = _aw["35"]["inputs"]
    ok(
        "anima sampler matches the blueprint",
        _ks["steps"] == 30 and _ks["cfg"] == 4 and _ks["sampler_name"] == "er_sde" and _ks["scheduler"] == "simple" and _ks["denoise"] == 1
        and _aw["200"]["inputs"]["filename_prefix"] == "danbooru_case/case"
        and _aw["85"]["inputs"]["vae"] == ["15", 0],
        str(_ks),
    )
    ok(
        "anima lora sits between UNET/CLIP and the rest",
        _aw["201"]["class_type"] == "LoraLoader"
        and _aw["201"]["inputs"]["model"] == ["13", 0]
        and _aw["201"]["inputs"]["clip"] == ["14", 0]
        and _ks["model"] == ["201", 0]
        and _aw["36"]["inputs"]["clip"] == ["201", 1],
    )
    _aneg = _aw["37"]["inputs"]["text"]
    ok(
        "anima negative adds the model page words once without rating negatives",
        all(w in _aneg.split(", ") for w in ("low quality", "score_1", "score_2", "score_3", "artist name", "jpeg artifacts", "chromatic aberration", "sepia", "worst quality"))
        and "sensitive" not in _aneg.split(", ")
        and "explicit" not in _aneg.split(", ")
        and _aneg.split(", ").count("worst quality") == 1,
        _aneg[:180],
    )
    ok("ckpt_name_of reads UNETLoader", wfmod.ckpt_name_of(_aw) == "unet:anima-base-v1.0.safetensors", wfmod.ckpt_name_of(_aw))
    _payload = {
        "positive": "1girl, masterpiece, best quality, amazing quality, nsfw, explicit",
        "seed": 9, "width": 832, "height": 1216,
        "ckpt": "unet:anima-base-v1.0.safetensors", "rating": "general",
    }
    _aw2, _meta = server.prepare_workflow(_payload)
    ok(
        "prepare rewrites payload positive to the anima prompt",
        _payload["positive"] == _meta["positive"] == "masterpiece, best quality, safe, 1girl"
        and _aw2["36"]["inputs"]["text"] == _payload["positive"],
        _payload["positive"],
    )
    try:
        server.build_workflow("1girl", 832, 1216, 1, ckpt="unet:anima-base-v1.0.safetensors", pose={"name": "x"})
        ok("anima pose is refused", False)
    except ValueError as exc:
        ok("anima pose is refused", "姿勢" in str(exc), str(exc))
    try:
        server.build_hires_workflow("1girl", 1, "quick", 1.5, "danbooru_hires/a.png", ckpt="unet:anima-base-v1.0.safetensors")
        ok("anima hires is refused", False)
    except server.HiresError as exc:
        ok("anima hires is refused", str(exc) == "Anima 的圖還不能 Hires／修臉", str(exc))
    try:
        server.build_face_workflow("1girl", 1, "a.png", {}, "bbox/face_yolov8m.pt", ckpt="unet:anima-base-v1.0.safetensors")
        ok("anima face fix is refused", False)
    except server.HiresError as exc:
        ok("anima face fix is refused", str(exc) == "Anima 的圖還不能 Hires／修臉", str(exc))
    server.CONFIG = {"models": {"anima": {"steps": 20, "cfg": 3.5, "sampler": "euler", "scheduler": "normal", "textEncoder": "te.safetensors", "vae": "vae.safetensors"}, "pony": {"clipSkip": 1}}}
    _tuned = server.build_workflow("1girl", 832, 1216, 1, ckpt="unet:anima-base-v1.0.safetensors", rating="general")
    ok(
        "anima config overrides the blueprint",
        _tuned["35"]["inputs"]["steps"] == 20 and _tuned["35"]["inputs"]["cfg"] == 3.5
        and _tuned["35"]["inputs"]["sampler_name"] == "euler" and _tuned["14"]["inputs"]["clip_name"] == "te.safetensors"
        and _tuned["15"]["inputs"]["vae_name"] == "vae.safetensors",
        str(_tuned["35"]["inputs"]),
    )
    _skip = server.build_workflow("1girl", 1024, 1024, 1, ckpt="ponyDiffusionV6XL.safetensors", rating="explicit")
    ok("pony clip skip follows config", _skip["14"]["inputs"]["stop_at_clip_layer"] == -1, str(_skip.get("14")))
finally:
    server.checkpoints_for_ui = _fmt_ckpts
    server.models_from_comfy = _fmt_models
    server.lm_checkpoints = _fmt_lm
    server.CONFIG = _fmt_cfg

server.models_from_comfy = lambda kind: (
    [r"anima\anima-base-v1.0.safetensors", "other-unet.safetensors"] if kind == "diffusion_models"
    else [r"illurtrious\wai.safetensors", "ponyDiffusionV6XL.safetensors"]
)
server.lm_checkpoints = lambda: {}
try:
    _listed, _src = server.checkpoints_for_ui()
    _by = {it["ckpt_name"]: it for it in _listed}
    ok("checkpoint list adds anima diffusion models only", "unet:" + r"anima\anima-base-v1.0.safetensors" in _by and "unet:other-unet.safetensors" not in _by, str(list(_by)))
    ok(
        "checkpoint list stamps format",
        _by[r"illurtrious\wai.safetensors"]["format"] == "illustrious"
        and _by["ponyDiffusionV6XL.safetensors"]["format"] == "pony"
        and _by["unet:" + r"anima\anima-base-v1.0.safetensors"]["format"] == "anima"
        and _by["unet:" + r"anima\anima-base-v1.0.safetensors"]["file"] == "anima-base-v1.0.safetensors",
        str({k: v.get("format") for k, v in _by.items()}),
    )
    ok("anima still listed when checkpoints come from Comfy", _src == "comfy")
finally:
    server.models_from_comfy = _fmt_models
    server.lm_checkpoints = _fmt_lm


# ---------- 影片預覽：Range 只送那一段；底模的影片預覽不再丟掉；Anima 找模型旁邊的預覽 ----------
ok("byte_range: no header", server.byte_range("", 100) is None)
ok("byte_range: a-b", server.byte_range("bytes=0-9", 100) == (0, 9))
ok("byte_range: open end", server.byte_range("bytes=90-", 100) == (90, 99))
ok("byte_range: end clamps to size", server.byte_range("bytes=50-500", 100) == (50, 99))
ok("byte_range: suffix", server.byte_range("bytes=-10", 100) == (90, 99))
ok("byte_range: start past end is bad", server.byte_range("bytes=100-", 100) == "bad")
ok("byte_range: multi-range ignored", server.byte_range("bytes=0-1,5-6", 100) is None)
ok("checkpoint previews include video and gif", all(e in server.CKPT_PREVIEW_EXTS for e in (".mp4", ".webm", ".gif"))
   and server.CKPT_PREVIEW_EXTS.index(".mp4") > server.CKPT_PREVIEW_EXTS.index(".jpeg"))

import tempfile as _tf
_saved2 = (server.models_from_comfy, server.lm_checkpoints, _ls.comfy_model_dirs)
with _tf.TemporaryDirectory() as _d:
    _dm = Path(_d) / "diffusion_models"
    (_dm / "anima").mkdir(parents=True)
    (_dm / "anima" / "anima-x.safetensors").write_bytes(b"x")
    (_dm / "anima" / "anima-x.jpeg").write_bytes(b"\xff\xd8\xff")
    (_dm / "anima" / "secret.txt").write_bytes(b"no")
    server.models_from_comfy = lambda kind: [r"anima\anima-x.safetensors"] if kind == "diffusion_models" else []
    server.lm_checkpoints = lambda: {}
    _ls.comfy_model_dirs = lambda kind: [_dm] if kind == "diffusion_models" else []
    try:
        _items = []
        server._append_anima_models(_items)
        ok("anima gets the preview next to its model", _items and _items[0]["preview"] == "anima-x.jpeg"
           and _items[0]["previewUrl"] == "/api/ckpt-preview?file=anima-x.jpeg", str(_items))
        ok("ckpt-preview serves the anima preview", server.ckpt_preview_path("anima-x.jpeg") == _dm / "anima" / "anima-x.jpeg")
        ok("ckpt-preview won't serve other files beside it", server.ckpt_preview_path("secret.txt") is None)
        server.lm_checkpoints = lambda: {"anima-x.safetensors": {"title": "Anima X", "previewUrl": "/api/lora-preview?lm=x", "preview": "anima-x.mp4"}}
        _items = []
        server._append_anima_models(_items)
        ok("anima prefers LoRA Manager's preview and title", _items[0]["previewUrl"] == "/api/lora-preview?lm=x" and _items[0]["title"] == "Anima X")
    finally:
        server.models_from_comfy, server.lm_checkpoints, _ls.comfy_model_dirs = _saved2


# ---------- 底模家族：base_model 判斷、Krea 2／Z-Image 工作流、每家取樣參數、LoRA 排序欄位 ----------
import prompt_formats as _pf  # noqa: E402

for _base, _want in [
    ("Illustrious", "illustrious"), ("NoobAI", "illustrious"), ("SDXL 1.0", "illustrious"), ("Pony", "pony"),
    ("Anima", "anima"), ("Krea 2", "krea2"), ("ZImageTurbo", "zimage"), ("Flux.1 Krea", None), ("Flux.1 D", None),
    ("Flux.2 Klein 4B", None), ("SD 1.5", None), ("Wan Video 2.2 I2V-A14B", None), ("Other", None), ("Unknown", None), ("", None),
]:
    ok(f"family_of_base({_base!r}) = {_want}", _pf.family_of_base(_base) == _want, str(_pf.family_of_base(_base)))

ok("format_of: config overrides beat base_model", _pf.format_of("abc.safetensors", {"abc": "pony"}, "Illustrious") == "pony")
ok("format_of: base_model beats file name", _pf.format_of("noobaiXL.safetensors", None, "Pony") == "pony"
   and _pf.format_of("unet:redzit.safetensors", None, "ZImageTurbo") == "zimage"
   and _pf.format_of("unet:redcraft30Krea2.safetensors", None, "Krea 2") == "krea2")
ok("format_of: file name fallback for unet", _pf.format_of("unet:x_Krea2.safetensors") == "krea2"
   and _pf.format_of("unet:z_image_turbo.safetensors") == "zimage" and _pf.format_of("unet:WAI-ANIMA1.safetensors") == "anima")
ok("format_of: unknown base falls back to the name", _pf.format_of("waiPONY.safetensors", None, "Unknown") == "pony"
   and _pf.format_of("wai.safetensors", None, "Other") == "illustrious")

ok("listed_unet_family: Flux Klein is not listed", _pf.listed_unet_family("flux-2-klein-4b.safetensors", "Flux.2 Klein 4B") is None)
ok("listed_unet_family: Krea 2, Z-Image, Anima by base_model",
   _pf.listed_unet_family("redcraft23INT8INT4FP8_30Krea2.safetensors", "Krea 2") == "krea2"
   and _pf.listed_unet_family("pornmasterZImage_turboV35Bf16.safetensors", "ZImageTurbo") == "zimage"
   and _pf.listed_unet_family("redcraft23INT8INT4FP8_redzit222026HD.safetensors", "ZImageTurbo") == "zimage"
   and _pf.listed_unet_family("WAI-ANIMA1.safetensors", "Anima") == "anima")
ok("listed_unet_family: SDXL-family unet is not listed", _pf.listed_unet_family("anima-but-illustrious.safetensors", "Illustrious") is None)
ok("listed_unet_family: no metadata → name", _pf.listed_unet_family("anima-base.safetensors", "") == "anima"
   and _pf.listed_unet_family("mystery.safetensors", "") is None)

_ill = "1girl, smile, (red hair:1.2), nsfw, explicit, masterpiece, best quality, amazing quality"
for _fmt in ("krea2", "zimage"):
    _once = _pf.convert_positive(_ill, _fmt, "explicit")
    ok(f"{_fmt}: drops quality/rating words, keeps content and weights", _once == "1girl, smile, (red hair:1.2)", _once)
    ok(f"{_fmt}: converting twice is the same", _pf.convert_positive(_once, _fmt, "explicit") == _once)
    _from_pony = _pf.convert_positive(_pf.convert_positive(_ill, "pony", "explicit"), _fmt, "explicit")
    ok(f"{_fmt}: Pony prompt converts cleanly", _from_pony == "1girl, smile, (red hair:1.2)", _from_pony)
    _neg = _pf.negative_for(_fmt, "general", "nsfw, lowres")
    ok(f"{_fmt}: negative adds its own words before the base", _neg.startswith("worst quality, low quality, blurry") and _neg.endswith("nsfw, lowres"), _neg)
ok("existing formats updated cleanly", _pf.convert_positive("1girl, smile", "illustrious", "general") == "1girl, general, smile, masterpiece, best quality, amazing quality"
   and _pf.convert_positive("1girl", "anima", "sensitive") == "masterpiece, best quality, sensitive, 1girl"
   and _pf.convert_positive("1girl", "anima", "questionable") == "masterpiece, best quality, questionable, 1girl")

_saved3 = (server.ksampler_choices, server.menu_names)
try:
    server.ksampler_choices = lambda: (["euler", "euler_ancestral", "res_multistep", "er_sde"], ["normal", "simple", "karras"])
    _r = server.resolve_sampling("zimage", None, None, {"zimage": {"steps": 12, "sampler": "bogus", "scheduler": "karras"}})
    ok("resolve_sampling: family override + unknown sampler falls back", _r == {"steps": 12, "cfg": 1, "sampler": "res_multistep", "scheduler": "karras"}, str(_r))
    _r = server.resolve_sampling("krea2", 20, 2.5, None)
    ok("resolve_sampling: old top-level steps/cfg still work", _r["steps"] == 20 and _r["cfg"] == 2.5 and _r["sampler"] == "euler", str(_r))
    _r = server.resolve_sampling("krea2", 20, None, {"krea2": {"steps": 6}, "anima": {"steps": 50}})
    ok("resolve_sampling: family value beats top-level, other families ignored", _r["steps"] == 6, str(_r))
    _r = server.resolve_sampling("anima", None, None, {"anima": {"steps": 999, "cfg": "x"}})
    ok("resolve_sampling: clamps steps, ignores junk cfg", _r["steps"] == 80 and _r["cfg"] == server.family_sampling_defaults("anima")["cfg"], str(_r))
    server.ksampler_choices = lambda: None
    _r = server.resolve_sampling("pony", None, None, {"pony": {"sampler": "dpmpp_2m"}})
    ok("resolve_sampling: no ComfyUI → sampler not checked", _r["sampler"] == "dpmpp_2m", str(_r))

    server.menu_names = lambda ct, field: {
        ("CLIPLoader", "clip_name"): ["qwen3vl_4b_fp8_scaled.safetensors", "qwen_3_4b_fp8_mixed.safetensors", "qwen_3_06b_base.safetensors"],
        ("VAELoader", "vae_name"): ["qwen_image_vae.safetensors", "zimage\\ae.safetensors", "ae.safetensors"],
        ("KSampler", "sampler_name"): ["euler", "res_multistep"],
        ("KSampler", "scheduler"): ["simple", "normal"],
    }.get((ct, field), [])
    ok("natural_files: Krea 2 picks qwen3vl + qwen_image_vae", server.natural_files("krea2") == ("qwen3vl_4b_fp8_scaled.safetensors", "qwen_image_vae.safetensors", "krea2"), str(server.natural_files("krea2")))
    ok("natural_files: Z-Image picks qwen_3_4b (not qwen3vl) + ae", server.natural_files("zimage") == ("qwen_3_4b_fp8_mixed.safetensors", "ae.safetensors", "lumina2"), str(server.natural_files("zimage")))

    _samp = {"steps": 8, "cfg": 1, "sampler": "res_multistep", "scheduler": "simple"}
    _wf = server.build_natural_workflow("zimage", "1girl", 832, 1216, 7, [{"file": "zlora.safetensors", "strength": 0.7}], "unet:pornmasterZImage_turboV35Bf16.safetensors", sampling=_samp)
    _ct = {k: v["class_type"] for k, v in _wf.items()}
    _lora = next((k for k, v in _ct.items() if v == "LoraLoaderModelOnly"), None)
    ok("Z-Image workflow nodes", _ct.get("13") == "UNETLoader" and _wf["13"]["inputs"]["unet_name"] == "pornmasterZImage_turboV35Bf16.safetensors"
       and _wf["14"]["inputs"]["type"] == "lumina2" and _ct.get("16") == "ModelSamplingAuraFlow" and _wf["16"]["inputs"]["shift"] == 3
       and _ct.get("119") == "EmptySD3LatentImage" and _ct.get("37") == "ConditioningZeroOut" and _wf["35"]["inputs"]["model"] == ["16", 0], str(_ct))
    ok("Z-Image LoRA is model-only and sits between UNET and AuraFlow", _lora and _wf[_lora]["inputs"]["model"] == ["13", 0]
       and _wf["16"]["inputs"]["model"] == [_lora, 0] and "LoraLoader" not in _ct.values(), str(_wf.get(_lora)))
    _wf = server.build_natural_workflow("krea2", "1girl", 1024, 1024, 7, [], "unet:redcraft23INT8INT4FP8_30Krea2.safetensors", rating="general",
                                       sampling={"steps": 8, "cfg": 3, "sampler": "euler", "scheduler": "simple"})
    _ct = {k: v["class_type"] for k, v in _wf.items()}
    ok("Krea 2 workflow nodes; CFG > 1 uses a real negative", _wf["14"]["inputs"]["type"] == "krea2" and _ct.get("119") == "EmptyLatentImage"
       and "16" not in _wf and _ct.get("37") == "CLIPTextEncode" and "watermark" in _wf["37"]["inputs"]["text"]
       and _wf["35"]["inputs"]["model"] == ["13", 0] and _wf["35"]["inputs"]["cfg"] == 3, str(_ct))

    _d = server.sampling_defaults()
    ok("/api/sampling has families, samplers, schedulers", set(_d["families"]) == {"illustrious", "pony", "anima", "krea2", "zimage", "moss"}
       and _d["families"]["krea2"] == {"steps": 8, "cfg": 1, "sampler": "euler", "scheduler": "simple"}
       and _d["families"]["zimage"]["sampler"] == "res_multistep" and _d["samplers"] == ["euler", "res_multistep"] and _d["schedulers"] == ["simple", "normal"]
       and "base" in _d and "hires" in _d, str(_d.get("families")))
finally:
    server.ksampler_choices, server.menu_names = _saved3

# ---------- MOSS-Image（2026-10，OpenMOSS）----------
ok("family_of_base: Moss", _pf.family_of_base("MOSS-Image") == "moss" and _pf.family_of_base("Moss Image Base") == "moss")
ok("format_of: unet moss by name", _pf.format_of("unet:PornMaster_Moss_MIX_V2_int8_convrot.safetensors") == "moss")
ok("listed_unet_family: moss", _pf.listed_unet_family("moss_image_sft_int8_convrot.safetensors", "") == "moss")
ok("moss: natural prompt", _pf.convert_positive("1girl, smile, nsfw, masterpiece", "moss", "explicit") == "1girl, smile")
_saved5 = (server.menu_names, server.ksampler_choices)
try:
    server.ksampler_choices = lambda: None
    server.menu_names = lambda ct, field: {
        ("CLIPLoader", "clip_name"): ["qwen_3_4b_fp8_mixed.safetensors", "qwen3.5_9b_w4a8_gptq.safetensors"],
        ("VAELoader", "vae_name"): ["ae.safetensors", "flux2-vae.safetensors", "flux2-vae_small.safetensors"],
    }.get((ct, field), [])
    ok("natural_files: Moss picks qwen3.5 + flux2-vae_small", server.natural_files("moss") == ("qwen3.5_9b_w4a8_gptq.safetensors", "flux2-vae_small.safetensors", "moss_image"), str(server.natural_files("moss")))
    _wf = server.build_natural_workflow("moss", "1girl", 832, 1216, 3, [{"file": "m.safetensors", "strength": 0.8}], "unet:PornMaster_Moss_MIX_V2_int8_convrot.safetensors",
                                       rating="general", sampling=server.resolve_sampling("moss"))
    _ct = {k: v["class_type"] for k, v in _wf.items()}
    _lora = next((k for k, v in _ct.items() if v == "LoraLoaderModelOnly"), None)
    ok("Moss workflow follows the official template", _ct.get("119") == "EmptyFlux2LatentImage" and _ct.get("16") == "SkipLayerGuidanceDiTSimple"
       and _wf["16"]["inputs"]["single_layers"] == "22" and _wf["16"]["inputs"]["end_percent"] == 0.5 and _wf["35"]["inputs"]["model"] == ["16", 0]
       and _wf["35"]["inputs"]["steps"] == 25 and _wf["35"]["inputs"]["cfg"] == 2.5 and _wf["35"]["inputs"]["sampler_name"] == "er_sde"
       and _ct.get("37") == "CLIPTextEncode" and _lora and _wf["16"]["inputs"]["model"] == [_lora, 0], str(_ct))
    server.menu_names = lambda ct, field: {("VAELoader", "vae_name"): ["flux2-vae.safetensors"]}.get((ct, field), [])
    ok("natural_files: Moss falls back to flux2-vae", server.natural_files("moss")[1] == "flux2-vae.safetensors")
finally:
    server.menu_names, server.ksampler_choices = _saved5
ok("ComfyUI too old for MOSS-Image says so", "update_comfyui" in server.comfy_rejection_text({"node_errors": {"14": {"class_type": "CLIPLoader", "errors": [
    {"type": "value_not_in_list", "message": "Value not in list", "details": "type: 'moss_image' not in ['stable_diffusion']"}]}}}), server.comfy_rejection_text({"node_errors": {"14": {"class_type": "CLIPLoader", "errors": [
    {"type": "value_not_in_list", "message": "Value not in list", "details": "type: 'moss_image' not in ['stable_diffusion']"}]}}}))

_nn = _pf.negative_for("moss", "general", "low quality, 3d, photorealistic, loli, child, nsfw")
ok("natural negatives drop anime-only style words, keep safety words", "photorealistic" not in _nn and "3d" not in _pf.split_tags(_nn) and "loli" in _nn and "child" in _nn and "nsfw" in _nn, _nn)
ok("illustrious negative untouched", _pf.negative_for("illustrious", "general", "3d, photorealistic") == "3d, photorealistic")

_saved4 = (_ls.preferred_path, _ls.LORA_FOLDERS)
_ls.preferred_path, _ls.LORA_FOLDERS = (lambda: None), ["Style"]
try:
    _lm_items = _ls.from_lora_manager([{"file_path": "E:/l/Style/a.safetensors", "folder": "Style", "file_name": "a", "model_name": "A",
                                        "base_model": "ZImageTurbo", "modified": "1783284833.5", "usage_count": "3", "favorite": True}])["items"]
    ok("LoRA Manager items carry sort fields", _lm_items and _lm_items[0]["modified"] == 1783284833.5 and _lm_items[0]["usageCount"] == 3
       and _lm_items[0]["favorite"] is True and _lm_items[0]["base_model"] == "ZImageTurbo", str(_lm_items))
finally:
    _ls.preferred_path, _ls.LORA_FOLDERS = _saved4

# 解析池換圖：同一個分頁上一張還沒解析完的，從 ComfyUI 拿掉；等它的那條請求不再空等十分鐘。別的分頁的不動。
_saved5 = (server.api, server.comfy_drop)
_pq_ids = iter(["p1", "p2", "p3"])
_pq_dropped = []
server.api = lambda method, path, body=None, timeout=None: {"prompt_id": next(_pq_ids)} if path == "/prompt" else {}
server.comfy_drop = lambda pid: _pq_dropped.append(pid)
try:
    _p1 = server._queue_parse({}, "tabA")
    _p2 = server._queue_parse({}, "tabB")
    _p3 = server._queue_parse({}, "tabA")
    ok("parse: 同一頁換一張，上一張從 ComfyUI 拿掉；別的分頁的不動", _pq_dropped == ["p1"], str(_pq_dropped))
    try:
        server._wait_parse("p1", timeout=5)
        ok("parse: 被換掉的那張不再等", False)
    except server.image_parse.ParseError as exc:
        ok("parse: 被換掉的那張不再等", exc.code == "replaced")
    server._parse_done("p1", "tabA")
    server._parse_done("p3", "tabA")
    server._parse_done("p2", "tabB")
    ok("parse: 做完就清掉記錄", not server._PARSE_BY_TAB and not server._PARSE_CANCELLED, str((server._PARSE_BY_TAB, server._PARSE_CANCELLED)))
finally:
    server.api, server.comfy_drop = _saved5

# ---------- 顯存那行的 GPU 使用率、溫度（nvidia-smi）----------
_rows = server.parse_gpu_load("NVIDIA GeForce RTX 5070 Ti, 37, 46\nNVIDIA RTX A2000, [N/A], 51\n\ngarbage\n")
ok("gpu load: 一行一張卡，[N/A] 是 None", _rows == [
    {"name": "NVIDIA GeForce RTX 5070 Ti", "util": 37, "temp": 46},
    {"name": "NVIDIA RTX A2000", "util": None, "temp": 51}], str(_rows))
_saved6 = (server.api, server.comfy_base, server.engine_enabled, server.gpu_load)
try:
    server.engine_enabled = lambda: False
    server.api = lambda *a, **k: {"devices": [{"name": "cuda:0 NVIDIA GeForce RTX 5070 Ti : cudaMallocAsync", "type": "cuda",
                                               "vram_total": 16 * 1024 ** 3, "vram_free": 12 * 1024 ** 3}]}
    _asked = []
    server.gpu_load = lambda name: _asked.append(name) or {"util": 37, "temp": 46}
    server.comfy_base = lambda *a, **k: "http://127.0.0.1:8188"
    _v = server.vram_status()
    ok("gpu load: ComfyUI 在本機才問，照卡名挑", _v.get("util") == 37 and _v.get("temp") == 46 and _asked == ["NVIDIA GeForce RTX 5070 Ti"], str(_v))
    _asked.clear()
    server.comfy_base = lambda *a, **k: "http://192.168.1.20:8188"
    _v = server.vram_status()
    ok("gpu load: ComfyUI 在別台不問（問到的會是這台的卡）", "util" not in _v and not _asked and _v.get("used") == 4 * 1024 ** 3, str(_v))
finally:
    server.api, server.comfy_base, server.engine_enabled, server.gpu_load = _saved6
_saved7 = dict(server._GPU_LOAD)
try:
    server._GPU_LOAD.update(t=_time.monotonic(), off=False, rows=[{"name": "A", "util": 5, "temp": 40}, {"name": "B", "util": 90, "temp": 88}])
    ok("gpu load: 好幾張卡照名稱挑", server.gpu_load("B") == {"util": 90, "temp": 88})
    ok("gpu load: 好幾張卡卻對不上名稱就不猜", server.gpu_load("C") == {})
    server._GPU_LOAD.update(rows=[{"name": "A", "util": None, "temp": 40}])
    ok("gpu load: 只有一張卡時名稱不同也用它，讀不到的欄位不放", server.gpu_load("A (laptop)") == {"temp": 40})
finally:
    server._GPU_LOAD.clear()
    server._GPU_LOAD.update(_saved7)

# 只寫測試目錄，確認排除清單不會沿用偏好角色的張數上限。
with _env_tmp.TemporaryDirectory() as tmp_skip:
    decks = server.card_decks
    skip_path = decks.AI_FILL_SKIP_PATH
    try:
        decks.AI_FILL_SKIP_PATH = Path(tmp_skip) / "skip.json"
        ok("skip: empty", not decks.load_ai_fill_skip()["saved"])
        cards = [f"tag{i}" for i in range(3005)]
        decks.save_ai_fill_skip({"add": cards + cards[:1]})
        ok("skip: migrate without truncation", decks.load_ai_fill_skip()["tags"] == cards)
        decks.save_ai_fill_skip({"add": ["sky"], "remove": cards[1:]})
        ok("skip: delta", decks.load_ai_fill_skip()["tags"] == ["sky", "tag0"])
        decks.save_ai_fill_skip({"remove": ["sky", "tag0"]})
        ok("skip: saved empty", decks.load_ai_fill_skip()["saved"] and not decks.load_ai_fill_skip()["tags"])
    finally:
        decks.AI_FILL_SKIP_PATH = skip_path

if failed:
    print(f"\n{failed} failed")
    sys.exit(1)
print("\nok")
