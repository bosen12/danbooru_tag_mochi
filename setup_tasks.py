#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""第一次使用的準備工作，一次啟動做完。

以前寫在啟動檔裡：bat 只跑一次，所以 ComfyUI 沒開就全部跳過、卡面下載完要「下次啟動」才烘、
裝完 LoRA Manager 要重開 ComfyUI 再跑一次 bat、兩個 Y/N 卡在黑窗裡網頁還沒開。
現在由伺服器在背景做（伺服器一直開著）：ComfyUI 什麼時候開起來就什麼時候接著做，要問的在網頁上問
（web6/setup-panel.js 讀 /api/setup），要重開 ComfyUI 也是網頁上一顆鈕（透過 ComfyUI-Manager）。

順序：
  cards       卡面插畫（全年齡包，GitHub Release）—— 不用 ComfyUI，一開機就抓
  pillow      Pillow（LoRA／底模預覽縮成小檔用）：沒裝就用跑伺服器的這個 Python 裝 —— 也是一開機就做
  numpy       NumPy（AI補牌的模型要它才算得動）：同上，沒裝就直接裝
  engine      ComfyUI 連不上且沒有可用環境：先問要不要裝墨池內建引擎及底模
  civitai     沒有 LoRA Manager（只用內建引擎）時，LoRA 的介紹、觸發詞、預覽圖從 Civitai 補：先問
  engine_warm 內建引擎預熱（每次開引擎都有：進度條跟著 engine_host 的 progress 走）
  ── 等 ComfyUI 開起來（開著內建引擎的人：等引擎預熱好，下面裝進 ComfyUI 的幾項留到 ComfyUI 開了再做，烘焙走引擎）──
  ── 等 ComfyUI 開起來 ──
  lora        ComfyUI 的 LoRA Manager：安裝或修補前先問                    （只動這台機器上的 ComfyUI）
  upscale     Hires 放大模型（RealESRGAN_x4plus_anime_6B）                  （同上）
  pose        姿勢參考（ControlNet 節點＋模型，2.5 GB）：先問               （同上）
  face        修臉（Impact Pack＋Subpack 節點、face_yolov8m 偵測模型）：先問 （同上）
  tagger      解析池（WD14 Tagger 節點＋wd-vit-tagger-v3 模型，約 380 MB）：先問（同上）
  bake        卡面下載完，全年齡缺的、提示詞改過的直接烘
  bake_adult  敏感／色情卡面不公開下載：先問（每次啟動缺的時候都問，不記答案）

另外有一項不在上面、第一次準備也不會提起：補牌解析「真實比例」要的資料（ratios_*）。使用者在那一頁按了才下載。

每一步都是現成的腳本（scripts/fetch_*.py、bake_card_art.py），用同一個 Python 開子程序跑，
輸出最後一行就是畫面上的進度。各自的環境變數（NO_CARD_FETCH…）照樣有效。
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import civitai_meta
import engine_host
import file_lock
from engine_host import gpu_probe, pick_backend as _pick_backend
from scripts.app_config import cfg
from scripts.fetch_engine_model import MANUAL_REQUIRED, MODEL_NAME, MODEL_SIZE
from scripts.fetch_engine_runtime import DISK_FULL, DOWNLOAD_GB, DOWNLOAD_GB_BY
from scripts import fetch_tag_stats as ratio_pack
import workflows

ROOT = Path(__file__).resolve().parent
SCRIPTS = ROOT / "scripts"
LOG = ROOT / "data" / "setup.log"

# 畫面上的名字（web6/locales/en.js 有英文）。
TITLES = {
    "cards": "卡面插畫",
    "pillow": "預覽縮圖（Pillow）",
    "numpy": "AI補牌（NumPy）",
    "engine": "內建生圖引擎",
    "civitai": "LoRA 介紹與預覽圖（Civitai）",
    "engine_warm": "內建引擎預熱",
    "lora": "LoRA Manager",
    "upscale": "Hires 放大模型",
    "pose": "姿勢參考",
    "face": "修臉（FaceDetailer）",
    "tagger": "圖片解析（WD14 Tagger）",
    "bake": "烘焙卡面",
    "bake_adult": "敏感、色情卡面",
    "bake_chars": "角色卡面",
}
ORDER = list(TITLES)

# 沒完成時面板接著說「影響什麼」：不說的話，使用者不知道是整個不能用，還是只少一樣。
# numpy 不在這裡：它的錯誤訊息自己就說了 AI補牌不能用。
IMPACT = {
    "cards": "還沒下載到的牌先沒有插畫；抽牌、生圖照常",
    "engine": "沒有開 ComfyUI 的話先不能生圖；抽牌照常",
    "civitai": "LoRA 先沒有介紹和預覽圖，照樣能用",
    "engine_warm": "內建引擎先不能生圖；抽牌照常",
    "lora": "LoRA 先沒有介紹和預覽圖，照樣能用",
    "upscale": "深度 Hires 先不能用，其他功能照常",
    "pose": "姿勢參考先不能用，其他功能照常",
    "face": "修臉可能先不能用，其他功能照常",
    "tagger": "圖片解析可能先不能用，其他功能照常",
    "bake": "還沒烘到的牌先沒有插畫；抽牌、生圖照常",
    "bake_adult": "還沒烘到的牌先沒有插畫；抽牌、生圖照常",
    "bake_chars": "還沒烘到的牌先沒有插畫；抽牌、生圖照常",
}

_lock = threading.Lock()
_state: dict = {k: {"state": "idle", "text": ""} for k in ORDER}
_events = {"cards_done": threading.Event()}
_started = False
_comfy_base = None  # callable → str，由 server.py 傳進來
_on_lora_ready = None  # callable，LoRA Manager 載入後清掉 LoRA 清單快取


def _set(key: str, state: str, text: str = "", **extra) -> None:
    with _lock:
        _state[key] = {"state": state, "text": text, **extra}
    _log(f"{key}: {state} {text}")


def _log(line: str) -> None:
    try:
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with LOG.open("a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + line + "\n")
    except OSError:
        pass


# 這幾項不是每個人都有：沒輪到（idle）就不列在面板上
HIDDEN_IDLE = ("engine", "civitai", "engine_warm")


def snapshot() -> dict:
    """/api/setup：每一項的狀態、要不要重開 ComfyUI、還有沒有事在做。

    state：idle 還沒輪到、wait 等 ComfyUI 開、check 偵測中、run 進行中（progress 0～1 時面板畫進度條）、ask 等你回答、restart 等重開 ComfyUI、
    done 好了、skip 不用做（或做不了，text 說為什麼）、error 失敗（下次啟動再試；retry 是現在就能再試，impact 說影響什麼）。"""
    with _lock:
        items = [{"id": k, "title": TITLES[k], **({"impact": IMPACT[k]} if _state[k]["state"] == "error" and k in IMPACT else {}),
                  **_state[k]} for k in ORDER
                 if k not in HIDDEN_IDLE or _state[k]["state"] != "idle"]
    restart = any(it["state"] == "restart" for it in items)
    active = any(it["state"] in ("idle", "wait", "check", "run", "ask", "restart") for it in items)
    return {"items": items, "active": active, "restart": restart, "started": _started}


# ---------- 跑腳本 ----------

_PROGRESS = [
    (re.compile(r"^Engine: installing Python$"), "正在安裝引擎的 Python…"),
    (re.compile(r"^Engine: downloading (torch(?:vision)?)$"), "正在下載引擎套件 {0}…"),
    (re.compile(r"^Engine: installing packages$"), "正在安裝引擎套件…"),
    (re.compile(r"^Engine: checking CUDA and imports$"), "正在確認 CUDA 與引擎能運作…"),
    (re.compile(r"^(\d+)%\s+([\d.]+/[\d.]+ [MG]B)"), "下載中 {0}%（{1}）"),
    (re.compile(r"^\[(\d+)/(\d+)\]"), "烘焙中 {0}/{1}"),
    (re.compile(r"^(?:Cloning|Downloading) (.+?)(?: \(zip\))? \.\.\."), "下載 {0}…"),
    (re.compile(r"^Installing (.+?)'s python packages"), "安裝 {0} 的 Python 套件…"),
    (re.compile(r"^checking sha256"), "檢查檔案…"),
    (re.compile(r"^Card thumbnails ready"), "縮圖好了，重新整理就有圖；大圖接著下載"),
    (re.compile(r"retrying|continuing"), "連線中斷，接著下載…"),
]


# 下載進度帶著速度（卡面包的 "45%  57.2/133.0 MB  0.25 MB/s"）：順便說還要多久。
# GitHub Release 到台灣常常只有每秒零點幾 MB，133 MB 要等快十分鐘；只看百分比不知道要等多久。
_SPEED = re.compile(r"^(\[full\]\s+)?(\d+)%\s+([\d.]+)/([\d.]+) MB\s+([\d.]+) MB/s")


def progress_text(line: str) -> str:
    """腳本印的是給終端機看的英文；畫面上只換成中文進度（英文版再由 en.js 翻）。認不得的行回空字串。"""
    m = _SPEED.search(line)
    if m:
        # 卡面的原圖包（縮圖包已經好了）：前面先說可以重新整理，字盒已經有圖。
        head = "縮圖好了，重新整理就有圖；大圖下載中" if m.group(1) else "下載中"
        pct, got, total, speed = m.group(2), float(m.group(3)), float(m.group(4)), float(m.group(5))
        size = f"{m.group(3)}/{m.group(4)} MB"
        if speed >= 0.01 and total > got:
            secs = (total - got) / speed
            if secs >= 60:
                return f"{head} {pct}%（{size}，還要約 {max(1, round(secs / 60))} 分鐘）"
            return f"{head} {pct}%（{size}，快好了）"
        return f"{head} {pct}%（{size}）"
    for pat, text in _PROGRESS:
        m = pat.search(line)
        if m:
            return text.format(*m.groups())
    return ""


def _failed(what: str) -> str:
    return what + "，詳情在 data/setup.log"


def _run(key: str, args: list[str], show: bool = True) -> int:
    """開子程序跑 scripts/ 底下的腳本。show：認得的進度行換成中文，當成畫面上的進度。"""
    env = {**os.environ, "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8", "CARD_FETCH_STARTED": "1"}
    # 下載、安裝腳本是另外開的程序：直接給它伺服器找到的 ComfyUI（例如 Desktop 的 8000），不要各自猜。
    if key not in ("engine", "ratios") and not env.get("COMFY_API") and _comfy_base:
        env["COMFY_API"] = _base()
    cmd = [sys.executable, "-u", str(SCRIPTS / args[0]), *args[1:]]
    _log("run " + " ".join(args))
    try:
        with _lock:
            if key == "engine" and key in _stopped:
                return 1
            proc = subprocess.Popen(cmd, cwd=str(ROOT), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                    stdin=subprocess.DEVNULL, text=True, encoding="utf-8", errors="replace", bufsize=1)
            if key != "check":
                _procs[key] = proc
    except OSError as err:
        _log(f"{key}: cannot start {args[0]}: {err}")
        return 1
    if key == "check":
        _tls.check_line = ""
    code = 1
    try:
        for line in proc.stdout:
            line = line.strip()
            if not line:
                continue
            _log(f"{key}> {line}")
            if key == "check":
                _tls.check_line = line
                _last_check[0] = line
            text = progress_text(line) if show else ""
            if text and key in _state:
                with _lock:
                    if _state[key]["state"] == "run":
                        _state[key]["text"] = text
                    # 卡面縮圖包好了（原圖包還在抓）：面板給「重新整理看新圖」，不必等大圖。
                    if key == "cards" and line.startswith("Card thumbnails ready"):
                        _state[key]["reload"] = True
        code = proc.wait()
    finally:
        poll_fn = getattr(proc, "poll", None)
        if poll_fn is not None and poll_fn() is None:
            try:
                proc.terminate()
                proc.wait(timeout=3)
            except Exception:  # noqa: BLE001
                try:
                    proc.kill()
                except OSError:
                    pass
        close_fn = getattr(proc.stdout, "close", None)
        if close_fn is not None:
            try:
                close_fn()
            except OSError:
                pass
        if key != "check":
            with _lock:
                if _procs.get(key) is proc:
                    _procs.pop(key)
    return code


_last_check = [""]
_tls = threading.local()


def _check_line() -> str:
    return getattr(_tls, "check_line", None) or _last_check[0]
# 正在跑的子程序（烘焙、姿勢參考下載可以按「停止」）。
_procs: dict = {}
_stopped: set = set()
STOPPABLE = ("bake", "bake_adult", "bake_chars", "pose", "face", "tagger", "engine", "civitai")


def stop(key: str) -> tuple[bool, str]:
    """網頁上按「停止」：已經烘好、下載好的留著，下次啟動會接著做或再問。"""
    with _lock:
        proc = _procs.get(key)
        # engine 換腳本之間沒有子程序、civitai 在這個程序裡跑：看狀態，不看子程序
        if key in ("engine", "civitai"):
            if _state[key]["state"] != "run":
                return False, "現在沒有在跑"
        elif key not in STOPPABLE or proc is None or proc.poll() is not None:
            return False, "現在沒有在跑"
        _stopped.add(key)
    try:
        if proc is not None:
            if key == "engine":
                engine_host.EngineHost._kill(proc)
            else:
                proc.terminate()
    except OSError:
        pass
    if key.startswith("bake") and proc is not None:
        # 直接結束的烘焙來不及刪鎖檔：留著的話下次啟動會以為「另一個視窗正在烘」。
        try:
            proc.wait(timeout=5)
        except Exception:  # noqa: BLE001
            try:
                proc.kill()
                proc.wait(timeout=2)
            except Exception:  # noqa: BLE001
                pass
        if proc.poll() is not None:
            try:
                (ROOT / "web" / "cards" / ".baking").unlink()
            except OSError:
                pass
    _log(f"{key}: stopped from the page")
    return True, ""
# 烘一張卡面大約幾秒（RTX 級顯卡實測 6.4 秒；估時用，寧可說多一點）。
BAKE_SECONDS = 7


def bake_ask_text(status_line: str) -> str:
    """問要不要烘敏感／色情卡面：張數和時間照 bake_card_art --status 實際缺的算，不寫死。"""
    m = re.search(r"(\d+) missing", status_line or "")
    if not m:
        return "不在公開下載包裡；用你的底模烘，要一段時間"
    n = int(m.group(1))
    minutes = max(1, round(n * BAKE_SECONDS / 60))
    return f"不在公開下載包裡；用你的底模烘 {n} 張，大約 {minutes} 分鐘"


def _zh_names() -> dict:
    """詞庫的 tag → 中文名（缺卡面時舉例用）。讀不到就空的，照舊寫英文 tag。"""
    try:
        data = json.loads((ROOT / "web" / "lexicon.json").read_text(encoding="utf-8"))
        return {t["tag"]: t.get("zh") or t["tag"] for t in data.get("tags", []) if isinstance(t, dict)}
    except (OSError, ValueError, KeyError):
        return {}


def cards_missing_text(status_line: str) -> str:
    """fetch_card_art --check 印的「card art check: 12 missing, 3 outdated; e.g. a | b」→ 面板上的中文。
    認不得就回空字串（面板照舊只寫「從 GitHub 下載」）。"""
    m = re.search(r"(\d+) missing, (\d+) outdated; e\.g\. (.*)$", status_line or "")
    if not m:
        return ""
    absent, stale = int(m.group(1)), int(m.group(2))
    names = _zh_names()
    examples = "、".join(names.get(t, t) for t in m.group(3).split(" | ") if t)
    parts = []
    if absent:
        parts.append(f"缺 {absent} 張全年齡卡面")
    if stale:
        parts.append(f"{stale} 張是舊版")
    if not parts:
        return ""
    return "偵測到" + "、".join(parts) + (f"（例：{examples}）" if examples else "")


# 角色卡面缺這麼多張以內（更新後多了幾個角色）直接烘，不問。再多就先問（第一次可能幾百張、一小時）。
CHARS_AUTO = 20


def chars_ask_text(status_line: str) -> str:
    """問要不要烘角色卡面：張數、時間照 bake_card_art --status --kind character 實際缺的算。"""
    m = re.search(r"(\d+) missing", status_line or "")
    if not m:
        return "版權角色不在公開下載包；用你的底模烘，要一段時間"
    n = int(m.group(1))
    minutes = max(1, round(n * BAKE_SECONDS / 60))
    return f"版權角色不在公開下載包；用你的底模烘 {n} 張，大約 {minutes} 分鐘"


def _not_now(code: int) -> str:
    """bake_card_art --status 不是 0（都有了）也不是 10（缺、可以烘）時，面板上寫的原因。"""
    if code == 12:
        return "另一個視窗正在烘；那邊烘完、重開一次就會接著檢查"
    if code == 11:
        return "ComfyUI 沒開：下次啟動再檢查"
    return _failed("檢查失敗") + "（下次啟動再檢查）"


def _missing(status_line: str) -> int:
    m = re.search(r"(\d+) missing", status_line or "")
    return int(m.group(1)) if m else 0


CHECK_KEYS = {"fetch_lora_manager.py": "lora", "fetch_upscale_model.py": "upscale", "fetch_pose_assets.py": "pose",
              "fetch_face_detailer.py": "face", "fetch_tagger.py": "tagger"}


def _check_key(script: str, args: tuple) -> str | None:
    if script == "bake_card_art.py":
        return "bake_adult" if "--adult" in args else "bake_chars" if "character" in args else "bake"
    return CHECK_KEYS.get(script)


def _check(script: str, *args: str) -> int:
    """腳本的「只看不做」：fetch_* 用 --check，bake_card_art 用 --status。回傳退出碼。
    檢查的那幾秒，那一項先寫「偵測中」（面板上一項一項亮起來；正在跑的不蓋掉）。"""
    flag = "--status" if script == "bake_card_art.py" else "--check"
    key = _check_key(script, args)
    if key:
        with _lock:
            if _state[key]["state"] in ("idle", "wait"):
                _state[key] = {"state": "check", "text": "偵測中…"}
    return _run("check", [script, flag, *args], show=False)


# ---------- ComfyUI ----------

def _base() -> str:
    return (_comfy_base() if _comfy_base else "http://127.0.0.1:8188").rstrip("/")


def _get(path: str, timeout: float = 5):
    try:
        with urllib.request.urlopen(urllib.request.Request(_base() + path), timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8") or "{}")
    except Exception:
        return None


def comfy_up() -> bool:
    """真的 ComfyUI 開著。墨池內建生圖引擎（實驗功能，ComfyUI 沒開時頂替）不算：
    這些準備（LoRA Manager、放大模型、修臉、姿勢、圖片解析）都是裝進 ComfyUI 的，引擎答了會被當成
    「裝好了卻沒載入、重開 ComfyUI」（2026-12-03 專案主：開了引擎，準備面板說 LoRA Manager 要重開 ComfyUI）。"""
    stats = _get("/system_stats")
    if not isinstance(stats, dict):
        return False
    return not (stats.get("system") or {}).get("mochi_builtin_engine")


def comfy_local() -> bool:
    host = urllib.parse.urlparse(_base()).hostname or ""
    return host in {"127.0.0.1", "localhost", "::1"}


def lora_manager_running() -> bool:
    data = _get("/api/lm/loras/list?page=1&page_size=1")
    return isinstance(data, dict) and "items" in data


def pose_node_loaded() -> bool:
    info = _get("/object_info/AIO_Preprocessor")
    return bool(info and "AIO_Preprocessor" in info)


def face_node_loaded() -> bool:
    """FaceDetailer（Impact Pack）和臉部偵測（Impact Subpack）都載入了。"""
    fd = _get("/object_info/FaceDetailer")
    det = _get("/object_info/UltralyticsDetectorProvider")
    return bool(fd and "FaceDetailer" in fd and det and "UltralyticsDetectorProvider" in det)


def tagger_node_loaded() -> bool:
    info = _get("/object_info/WD14Tagger%7Cpysssss")
    return bool(info and "WD14Tagger|pysssss" in info)


def can_restart() -> bool:
    """ComfyUI-Manager 在才重開得了（它有 /manager/reboot）。"""
    return _get("/api/manager/version") is not None


def restart_comfy() -> tuple[bool, str]:
    """請 ComfyUI-Manager 重開 ComfyUI。佇列裡還有東西在畫就不重開。"""
    q = _get("/queue") or {}
    if q.get("queue_running") or q.get("queue_pending"):
        return False, "ComfyUI 還有圖在畫，畫完再重開"
    req = urllib.request.Request(_base() + "/api/manager/reboot", data=b"{}", method="POST",
                                 headers={"Content-Type": "application/json"})
    try:
        urllib.request.urlopen(req, timeout=10).close()
    except urllib.error.HTTPError as exc:
        if exc.code in (403, 404):
            return False, "ComfyUI-Manager 不讓重開（或沒裝）：請自己重開 ComfyUI"
        return False, f"重開失敗（{exc.code}）：請自己重開 ComfyUI"
    except urllib.error.URLError:
        # urllib 只把「連線、送出請求」那一段的錯包成 URLError：請求根本沒送到（ComfyUI 沒開、被拒），
        # 不是重開中。以前照樣說「重開中」，剛裝的節點一直等不到。
        # 送出去之後連線被拆（重開的時候本來就會斷）是原樣的 OSError，走下面那條，算成功。
        return False, "連不到 ComfyUI，重開的請求沒送到：請自己開（或重開）ComfyUI"
    except Exception:
        pass  # 重開的時候連線本來就會斷
    _log("restart: asked ComfyUI-Manager to restart ComfyUI")
    return True, ""


# ---------- 各步驟 ----------

def _cards() -> None:
    try:
        if os.environ.get("NO_CARD_FETCH"):
            _set("cards", "skip", "NO_CARD_FETCH")
            return
        if _check("fetch_card_art.py") == 0:
            _set("cards", "done", "")
            return
        # 先說缺什麼、缺幾張，再說要下載：使用者才知道為什麼要抓這麼多。
        why = cards_missing_text(_check_line())
        _set("cards", "run", (why + "：" if why else "") + "從 GitHub 下載全年齡卡面：先抓縮圖（約 109 MB），再抓大圖（約 354 MB）")
        code = _run("cards", ["fetch_card_art.py"])
        if code == 0:
            _set("cards", "done", "下載好了：重新整理網頁就有圖", reload=True)
        elif code == DISK_FULL:
            _set("cards", "error", _failed("磁碟空間不足，請騰出空間後重開墨池"), retry=True)
        else:
            _set("cards", "error", _failed("下載失敗") + "（下次啟動接著抓）", retry=True)
    finally:
        _events["cards_done"].set()


def _package_ready(module: str) -> bool:
    """跑伺服器的這個 Python 載得到這個套件嗎（剛裝好的也算：重新整理匯入快取、補上使用者的套件資料夾）。"""
    import importlib  # noqa: PLC0415
    import site  # noqa: PLC0415

    importlib.invalidate_caches()
    try:
        user_site = site.getusersitepackages()
        if user_site and Path(user_site).is_dir() and user_site not in sys.path:
            site.addsitedir(user_site)
    except Exception:
        pass
    try:
        importlib.import_module(module)
        return True
    except Exception:
        return False


def pillow_ready() -> bool:
    return _package_ready("PIL.Image")


def numpy_ready() -> bool:
    return _package_ready("numpy")


def _pip(args: list[str]) -> int:
    """用跑伺服器的這個 Python 的 pip。輸出寫進 data/setup.log。"""
    cmd = [sys.executable, "-m", "pip", *args]
    _log("run " + " ".join(cmd[1:]))
    try:
        proc = subprocess.run(cmd, cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                              text=True, encoding="utf-8", errors="replace", timeout=600)
    except (OSError, subprocess.SubprocessError) as err:
        _log(f"pip failed to start: {err}")
        return 1
    for line in (proc.stdout or "").splitlines()[-15:]:
        _log("pip> " + line)
    return proc.returncode


def _pillow() -> None:
    """LoRA、底模的預覽圖縮成小檔要 Pillow。沒有也能用（給原圖，底模面板一開將近 20 MB），所以不問、直接裝；
    裝不起來（沒有 pip、系統 Python 不讓裝）就算了，畫面上說一聲。NO_PILLOW_INSTALL=1 不裝。"""
    if pillow_ready():
        _set("pillow", "done", "")
        return
    if os.environ.get("NO_PILLOW_INSTALL"):
        _set("pillow", "skip", "NO_PILLOW_INSTALL：預覽圖照舊給原圖")
        return
    _set("pillow", "run", "安裝 Pillow（約 7 MB）：LoRA、底模的預覽圖會縮成小檔，開面板快很多")
    # 先裝進這個 Python；沒有寫入權限（裝在 Program Files 之類）再裝到使用者自己的資料夾。
    for extra in ([], ["--user"]):
        if _pip(["install", "--disable-pip-version-check", "--no-input", *extra, "pillow"]) == 0 and pillow_ready():
            _set("pillow", "done", "裝好了：預覽圖從現在起縮成小檔")
            return
    _set("pillow", "skip", _failed("裝不起來（照樣能用，預覽圖給原圖）"))


def _numpy() -> None:
    """AI補牌的模型用 NumPy 算，沒有就整個不能用，所以跟 Pillow 一樣不問、直接裝。裝好當場就能用，不必重開。
    只裝現成的（--only-binary）：太新的 Python 還沒有現成檔時，不要在使用者電腦上編譯半天。NO_NUMPY_INSTALL=1 不裝。"""
    if numpy_ready():
        _set("numpy", "done", "")
        return
    if os.environ.get("NO_NUMPY_INSTALL"):
        _set("numpy", "skip", "NO_NUMPY_INSTALL：AI補牌先不能用")
        return
    _set("numpy", "run", "安裝 NumPy（約 15 MB）：裝好就能用 AI補牌")
    for extra in ([], ["--user"]):
        if _pip(["install", "--disable-pip-version-check", "--no-input", "--only-binary", "numpy", *extra, "numpy"]) == 0 and numpy_ready():
            _set("numpy", "done", "裝好了：AI補牌可以用了")
            return
    _set("numpy", "error", _failed("NumPy 裝不起來，AI補牌先不能用（其他功能照常）"), retry=True)


def numpy_coming() -> bool:
    """NumPy 還會自己裝好嗎：正在裝、或還沒輪到。裝不起來、不讓裝、沒開這套準備就不是 —— AI補牌面板照這個說話。"""
    with _lock:
        return _started and _state["numpy"]["state"] in ("idle", "run")


def _packages() -> None:
    """兩個套件排隊裝：同時開兩個 pip 會搶同一個資料夾。"""
    _pillow()
    _numpy()


ENGINE_WAIT_SEC = 30
ENGINE_MARKER = ".no-engine-fetch"


def _engine_runtime():
    return engine_host.EngineHost(cfg).runtime()


def _configured_comfy_installed() -> bool:
    root = cfg("engine.comfyRoot", "ENGINE_COMFY_ROOT", "")
    if root and (Path(root) / "main.py").is_file() and (Path(root) / "comfy").is_dir():
        return True
    checkpoint_dir = cfg("comfy.checkpointDir", "COMFY_CKPT_DIR", "")
    if checkpoint_dir:
        for parent in Path(checkpoint_dir).parents:
            if parent.name.lower() == "models":
                return (parent.parent / "main.py").is_file() and (parent.parent / "comfy").is_dir()
    return False


def _engine_comfy_up() -> bool:
    """Probe the configured endpoint even when server.comfy_base is routing to the engine."""
    try:
        base = (os.environ.get("COMFY_API", "").strip() or workflows.saved_comfy_api()
                or str(cfg("comfy.api", "", "")).strip() or workflows.detect_comfy_base())
        with urllib.request.urlopen(base.rstrip("/") + "/system_stats", timeout=1) as response:
            system = json.load(response).get("system")
        return isinstance(system, dict) and not system.get("mochi_builtin_engine")
    except (OSError, ValueError, AttributeError, file_lock.StoreCorrupt):
        return False


def _engine() -> None:
    if (ROOT / ENGINE_MARKER).exists() or _engine_comfy_up() or _configured_comfy_installed():
        _set("engine", "idle")
        return
    runtime = _engine_runtime()
    models = ROOT / "data" / "engine-models"
    if runtime and (runtime["modelsDir"] != str(models) or runtime["comfyRoot"]
                    or any(path.is_file() for path in (models / "checkpoints").rglob("*.safetensors"))):
        _set("engine", "idle")
        return
    choice = _pick_backend(gpu_probe())
    backend = choice["backend"]
    if backend is None:
        _set("engine", "error", {
            "driver": "請更新 NVIDIA 顯示卡驅動程式，再重新開啟墨池",
            "intel-mac": "內建引擎只支援 Apple 晶片（M1 以後）的 Mac；Intel Mac 請用 ComfyUI",
        }.get(choice["reason"], "內建引擎需要 Windows x64、Linux x64 或 Apple 晶片的 Mac"))
        return

    size_gb = f"{MODEL_SIZE / 1e9:.1f}"
    sizes = (f"引擎約 {DOWNLOAD_GB_BY.get(backend, DOWNLOAD_GB)} GB，存到 data/engine-runtime。"
             f"底模約 {size_gb} GB，存到 data/engine-models/checkpoints。")
    gpu_name = str((choice.get("gpu") or {}).get("name") or "").strip()
    if backend == "rocm":
        head = (f"偵測到 AMD 顯示卡（{gpu_name}）。要安裝墨池內建生圖引擎嗎？AMD 支援還在實驗階段，"
                "需要 Windows 11 和 Adrenalin 26.2.2 以上的驅動。")
    elif backend == "mps":
        head = "要安裝墨池內建生圖引擎嗎？Mac 支援還在實驗階段，用 Apple 晶片的 GPU 生圖，一張約一分鐘上下。"
    elif backend == "cpu":
        why = {"amd-old": f"這張 AMD 顯示卡（{gpu_name}）還不能用 AMD 的加速",
               "nvidia-arch": f"這張 NVIDIA 顯示卡（{gpu_name}）太舊，新版 PyTorch 不支援"}.get(choice["reason"], "沒有偵測到能加速的顯示卡")
        head = f"{why}，內建引擎只能用 CPU 生圖：一張圖要好幾分鐘到十幾分鐘。還是要安裝嗎？"
    else:
        head = "要安裝墨池內建生圖引擎嗎？"
    _set("engine", "ask", head + sizes, answers=["yes", "no", "never"])


def _engine_install() -> None:
    if _engine_comfy_up():
        _set("engine", "idle")
        return
    for script, message in (("fetch_engine_runtime.py", "正在準備內建引擎的環境…"),
                            ("fetch_engine_model.py", "正在下載預設底模…")):
        _set("engine", "run", message)
        code = _run("engine", [script])
        if "engine" in _stopped:
            _set("engine", "skip", "已停止安裝內建引擎。重開墨池後可以續傳")
            return
        if code == DISK_FULL:
            _set("engine", "error", _failed("磁碟空間不足，請騰出空間後重開墨池"), retry=True)
            return
        if code == MANUAL_REQUIRED and script == "fetch_engine_model.py":
            _set("engine", "error", f"請從 Civitai 的 WAI v17 發布頁下載底模，存成 data/engine-models/checkpoints/{MODEL_NAME}，再從設定開啟內建引擎")
            return
        if code:
            _set("engine", "error", _failed("安裝內建引擎失敗，重開墨池後可以續傳"), retry=True)
            return
    # 深度 Hires 的放大模型（約 18 MB）：抓不到不算失敗，快速 Hires 照樣能用
    _set("engine", "run", "正在下載 Hires 放大模型…")
    if _run("engine", ["fetch_upscale_model.py", "--dest", str(ROOT / "data" / "engine-models" / "upscale_models")]) != 0:
        _log("engine: upscale model download failed; deep hires unavailable until next try")
    try:
        with _lock:
            cancelled = "engine" in _stopped
            if not cancelled:
                workflows.save_settings({"builtinEngine": True})
    except (OSError, file_lock.StoreCorrupt) as exc:
        _log(f"engine: could not save builtinEngine: {exc}")
        _set("engine", "error", _failed("無法儲存內建引擎設定，請從設定開啟內建引擎"), retry=True)
        return
    if cancelled:
        _set("engine", "skip", "已停止安裝內建引擎。重開墨池後可以續傳")
        return
    _set("engine", "done", "內建引擎與底模已準備好，可以生圖了")


# ---------- LoRA 的 Civitai 資料（取代 LoRA Manager 做的那件事）----------
CIVITAI_MARKER = ".no-civitai-fetch"


def _comfy_roots() -> list[Path]:
    """這台知道的 ComfyUI 根目錄：config 指定的、內建引擎記下的（data/engine.json）。"""
    roots = []
    for raw in (cfg("engine.comfyRoot", "ENGINE_COMFY_ROOT", ""), (engine_host.EngineHost(cfg)._saved() or {}).get("comfyRoot")):
        if raw and Path(str(raw)).is_dir() and Path(str(raw)) not in roots:
            roots.append(Path(str(raw)))
    return roots


def _has_lora_manager(roots: list[Path]) -> bool:
    for root in roots:
        try:
            if any(d.is_dir() and re.search(r"lora[-_ ]?manager", d.name, re.I) for d in (root / "custom_nodes").iterdir()):
                return True
        except OSError:
            continue
    return False


def civitai_dirs() -> list[Path]:
    """要補資料的 LoRA 資料夾：config 的 paths.loraRoot、畫面上的偏好路徑、內建引擎的 data/engine-models/loras、
    記下的 ComfyUI 的 models/loras。不存在的不列。"""
    out = []
    pref = str(workflows.load_settings().get("loraPath") or "").strip()
    cands = [cfg("paths.loraRoot", "LORA_ROOT", ""), pref, str(ROOT / "data" / "engine-models" / "loras")]
    cands += [str(r / "models" / "loras") for r in _comfy_roots()]
    for raw in cands:
        if not raw:
            continue
        path = Path(str(raw))
        if path.is_dir() and not any(path.resolve() == o.resolve() for o in out):
            out.append(path)
    return out


def _civitai() -> None:
    """有 LoRA Manager 的人它自己會抓（ComfyUI 的 custom node），這裡不重做。沒有的（只用內建引擎）先問。"""
    if os.environ.get("NO_CIVITAI_FETCH") or (ROOT / CIVITAI_MARKER).exists():
        return
    if _has_lora_manager(_comfy_roots()):
        return
    dirs = civitai_dirs()
    try:
        todo = civitai_meta.missing(dirs)
    except OSError as exc:
        _log(f"civitai: cannot scan: {exc}")
        return
    if not todo:
        return
    _set("civitai", "ask", f"{len(todo)} 個 LoRA 沒有介紹、觸發詞和預覽圖：要從 Civitai 補嗎？"
         "會把檔案的指紋（SHA256）送去 Civitai 查，查到的存在 LoRA 旁邊", answers=["yes", "no", "never"])


def _civitai_install() -> None:
    dirs = civitai_dirs()
    count = {"ok": 0, "not_found": 0, "error": 0}

    def progress(info):
        if info.get("status") in count:
            count[info["status"]] += 1
        _set("civitai", "run", f"查 Civitai {info['index'] + 1}/{info['total']}…")

    _set("civitai", "run", "算 LoRA 的指紋…")
    try:
        result = civitai_meta.run(dirs, stop=lambda: "civitai" in _stopped, on_progress=progress)
    except Exception as exc:  # noqa: BLE001
        _log(f"civitai: {type(exc).__name__}: {exc}")
        _set("civitai", "error", _failed("補資料失敗"), retry=True)
        return
    if _on_lora_ready:
        _on_lora_ready()  # LoRA 清單快取清掉：面板重開就有新的介紹和預覽圖
    if result.get("stopped"):
        _set("civitai", "skip", f"停了：補好的 {count['ok']} 個留著，下次啟動會再問剩下的")
        return
    tail = f"；{count['not_found']} 個 Civitai 查不到（自己訓練的、已下架的），7 天後再查" if count["not_found"] else ""
    tail += f"；{count['error']} 個連不上 Civitai，下次啟動再試" if count["error"] else ""
    _set("civitai", "done", f"補好 {count['ok']} 個{tail}")


_engine_host = None  # server.py 的 ENGINE（engine_host.EngineHost），start() 傳進來
WARM_STAGE = {"launch": "開啟引擎", "python": "開啟 Python", "torch": "載入 PyTorch、偵測顯示卡",
              "nodes": "載入生圖節點", "server": "準備接圖"}


def _track_warm(host) -> str:
    """引擎開到一半：每 0.3 秒把進度寫進 engine_warm（不寫 setup.log，免得一秒三行）。回傳最後的狀態。"""
    _set("engine_warm", "run", WARM_STAGE["launch"], progress=0.0)
    while host.state == "starting":
        prog = host.progress() or {}
        pct = float(prog.get("pct") or 0.0)
        label = WARM_STAGE.get(prog.get("stage"), WARM_STAGE["launch"])
        with _lock:
            _state["engine_warm"] = {"state": "run", "text": label, "progress": round(pct, 3)}
        time.sleep(0.3)
    if host.state == "ready":
        _set("engine_warm", "done", "開好了，可以生圖了", progress=1.0)
    else:
        _set("engine_warm", "error", host.error or "內建引擎沒開起來，紀錄在 data/engine.log", retry=True)
    return host.state


def _watch_engine() -> None:
    """整段開機期間：引擎什麼時候開始開（ping 發現 ComfyUI 沒開、送圖、準備面板叫的），面板就畫預熱進度。"""
    while True:
        host = _engine_host
        if host is not None and host.state == "starting":
            _track_warm(host)
        time.sleep(0.5)


def _warm_engine() -> bool:
    """開著內建引擎、ComfyUI 沒開：先把引擎開起來（預熱進度由 _watch_engine 畫），等它好。"""
    host = _engine_host
    if host is None:
        return False
    if host.state != "ready":
        host.start()
        deadline = time.monotonic() + engine_host.START_TIMEOUT + 5
        while host.state == "starting" and time.monotonic() < deadline:
            time.sleep(0.3)
    # 等面板寫完「開好了」（_watch_engine 0.5 秒看一次）
    for _ in range(10):
        if _state["engine_warm"]["state"] in ("done", "error"):
            break
        time.sleep(0.2)
    return host.state == "ready"


COMFY_LATER = "正在用內建引擎：這項是裝進 ComfyUI 的，ComfyUI 開了會接著準備"


def _engine_in_use() -> bool:
    try:
        return bool(workflows.load_settings().get("builtinEngine")) and _engine_runtime() is not None
    except Exception:  # noqa: BLE001
        return False


def _wait_comfy(keys: list[str], *, offer_engine=False) -> str:
    """ComfyUI 沒開就一直等：開起來的那一刻接著做，不用再跑一次啟動檔。"""
    shown = False
    warm_tried = False
    began = time.monotonic()
    deadline = began + ENGINE_WAIT_SEC
    while not comfy_up():
        # 正在用內建引擎（開關開著、有環境可跑）：ComfyUI 可能永遠不開，不要一直掛「等 ComfyUI 開起來」
        # （2026-12-03 專案主：左下角一直顯示等 ComfyUI 開起來）。先把引擎預熱好，回傳 "engine" 讓後面走引擎。
        # 什麼時候開由 engine_host 決定（連敲 5 次沒人接就開，comfy_up 問網址時就會開始敲）；它還沒開的話，寬限過了這裡自己叫。
        # 只試一次：開不起來（面板那一項寫了原因）就照舊等 ComfyUI，不要每秒重開一次引擎
        using = not warm_tried and _engine_in_use()
        opened = getattr(_engine_host, "state", "") in ("starting", "ready")
        if using and (opened or time.monotonic() - began >= engine_host.DOWN_GRACE):
            warm_tried = True
            if _warm_engine():
                return "engine"
            using = False
        # 開著內建引擎：寬限那幾秒也不寫「等 ComfyUI」（接著就是預熱）
        if not shown and not using:
            for k in keys:
                _set(k, "wait", "等 ComfyUI 開起來")
            shown = True
        if offer_engine and time.monotonic() >= deadline:
            offer_engine = False
            _engine()
        time.sleep(0.4 if using else 5)
    with _lock:
        if _state["engine"]["state"] not in ("idle", "run", "done"):
            _state["engine"] = {"state": "idle", "text": ""}
    return "comfy"


def _lora() -> None:
    if os.environ.get("NO_LORA_MANAGER_FETCH") or (ROOT / ".no-lora-manager-fetch").exists():
        _set("lora", "skip", "")
        return
    if lora_manager_running():
        if comfy_local() and _run("check", ["fetch_lora_manager.py", "--check-patch"], show=False) == 3:
            _set("lora", "ask", "選用：修改 LoRA Manager 的 loras.js，讓詳情連結直接開啟指定 LoRA；不用重開 ComfyUI",
                 answers=["yes", "no", "never"], action="patch")
            return
        _set("lora", "done", "")
        return
    if not comfy_local():
        _set("lora", "skip", "ComfyUI 在別台電腦：請在那台裝 LoRA Manager")
        return
    code = _check("fetch_lora_manager.py")
    if code == 3:
        _set("lora", "ask", "選用：安裝 LoRA Manager 到 ComfyUI，安裝 Python 套件並加入詳情連結補丁；裝完要重開 ComfyUI",
             answers=["yes", "no", "never"], action="install")
        return
    if code == 4:
        _set("lora", "restart", "裝好了，重開 ComfyUI 才會生效")
        _thread(_wait_loaded, "lora", lora_manager_running)
        return
    _set("lora", "skip", "找不到 ComfyUI 的資料夾")


def _lora_install(action: str) -> None:
    args = ["fetch_lora_manager.py"] + (["--patch"] if action == "patch" else [])
    if _run("lora", args) != 0:
        # 只是修補沒成的話 LoRA Manager 本身好好的，影響不一樣。
        lost = {"impact": "LoRA 的詳情連結先不會直接開到那一個，其他照常"} if action == "patch" else {}
        _set("lora", "error", _failed("安裝失敗"), retry=True, action=action, **lost)
        return
    if action == "patch" or lora_manager_running():
        _set("lora", "done", "已載入")
        if _on_lora_ready:
            _on_lora_ready()
        return
    _set("lora", "restart", "裝好了，重開 ComfyUI 才會生效")
    _wait_loaded("lora", lora_manager_running)


# 等重開最多等這麼久（秒）。過了還沒載入：多半是節點自己壞了（套件沒裝好），重開幾次都一樣。
# 面板不能一直掛著「等重開」收不起來：改說一聲，背後慢慢再看，哪天載入了照樣標好。
WAIT_LOADED_SEC = 600


def _wait_loaded(key: str, loaded) -> None:
    """等 ComfyUI 重開（自己重開或按畫面上的鈕）。載入了就算好。"""
    start = time.time()
    told = False
    while not loaded():
        if not told and time.time() - start > WAIT_LOADED_SEC:
            told = True
            _set(key, "skip", "裝好了，ComfyUI 卻一直沒載入：重開 ComfyUI；還是不行，看 ComfyUI 啟動時這個節點的錯誤訊息")
        time.sleep(30 if told else 5)
    _set(key, "done", "已載入")
    if key == "lora" and _on_lora_ready:
        _on_lora_ready()


def _upscale() -> None:
    if os.environ.get("NO_UPSCALE_FETCH"):
        _set("upscale", "skip", "NO_UPSCALE_FETCH")
        return
    if _check("fetch_upscale_model.py") != 3:
        _set("upscale", "done", "")
        return
    _set("upscale", "run", "下載到 ComfyUI 的 upscale_models（約 18 MB）")
    code = _run("upscale", ["fetch_upscale_model.py"])
    if code == 0:
        _set("upscale", "done", "")
    else:
        _set("upscale", "error", _failed("下載失敗"), retry=True)


def _no_folder(key: str, code: int, loaded, node: str) -> bool:
    """這個節點沒載入，又看不到 ComfyUI 的資料夾（在別台、或找不到）：說清楚節點沒裝，不要叫人重開 ComfyUI。
    以前「不是 3」一律當成檔案都在，面板寫「節點在資料夾裡，ComfyUI 卻沒載入：重開 ComfyUI」，重開幾次都一樣（2026-12-28）。"""
    if not comfy_up() or loaded():
        return False
    if not comfy_local():
        _set(key, "skip", f"ComfyUI 在別台電腦，還沒裝 {node}：請在那台裝")
        return True
    if code == 5:
        _set(key, "skip", f"ComfyUI 還沒裝 {node}，墨池也找不到 ComfyUI 的資料夾：在 ComfyUI Manager 裡裝，"
                          "或在 config.json 的 comfy.checkpointDir 填 ComfyUI 的 models/checkpoints 資料夾，再重開墨池")
        return True
    return False


def _pose() -> None:
    if os.environ.get("NO_POSE_FETCH") or (ROOT / ".no-pose-fetch").exists():
        _set("pose", "skip", "")
        return
    code = _check("fetch_pose_assets.py")
    if _no_folder("pose", code, pose_node_loaded, "ControlNet Aux"):
        return
    if code != 3:
        _set("pose", "done", "")
        return
    _set("pose", "ask", "選用：ComfyUI 節點＋OpenPose 模型，約 2.5 GB，裝完要重開 ComfyUI", answers=["yes", "no", "never"])


def _pose_install() -> None:
    _set("pose", "run", "安裝節點、下載模型（約 2.5 GB）")
    rc = _run("pose", ["fetch_pose_assets.py"])
    if "pose" in _stopped:
        _set("pose", "skip", "停了：下次啟動會再問（下載會接著抓）")
        return
    if rc != 0:
        _set("pose", "error", _failed("安裝失敗") + "（下次啟動接著做）", retry=True)
        return
    if pose_node_loaded():
        _set("pose", "done", "")
        return
    _set("pose", "restart", "裝好了，重開 ComfyUI 才會生效")
    _wait_loaded("pose", pose_node_loaded)


def _face() -> None:
    if os.environ.get("NO_FACE_FETCH") or (ROOT / ".no-face-fetch").exists():
        _set("face", "skip", "")
        return
    code = _check("fetch_face_detailer.py")
    if _no_folder("face", code, face_node_loaded, "Impact Pack"):
        return
    if code != 3:
        # 資料夾裡都有、ComfyUI 卻沒載入：可能只是還沒重開，也可能是節點自己壞了（套件沒裝好）。
        # 不掛「重開」等它 —— 壞掉的話重開幾次都一樣，面板會永遠收不起來。說一聲就好。
        if comfy_up() and not face_node_loaded():
            _set("face", "skip", "節點在資料夾裡，ComfyUI 卻沒載入：重開 ComfyUI；還是不行，看 ComfyUI 啟動時 Impact Pack 的錯誤訊息")
            return
        _set("face", "done", "")
        return
    if "nodes ok, model ok, sam missing" in _check_line():
        # 修臉早就能用，只缺 SAM：不再講一次「多一顆修臉」，也不用重開 ComfyUI。
        _set("face", "ask", "選用：修臉加上 SAM，只重畫臉的形狀，瀏海、髮飾、耳環不會跟著變（約 375 MB）",
             answers=["yes", "no", "never"])
        return
    _set("face", "ask", "選用：成品下多一顆「修臉」，只重畫臉。要裝 Impact Pack 節點、臉部偵測模型和 SAM（約 425 MB），裝完要重開 ComfyUI",
         answers=["yes", "no", "never"])


def _face_install() -> None:
    _set("face", "run", "安裝節點、下載臉部偵測模型和 SAM（約 425 MB）")
    rc = _run("face", ["fetch_face_detailer.py"])
    if "face" in _stopped:
        _set("face", "skip", "停了：下次啟動會再問")
        return
    if rc != 0:
        _set("face", "error", _failed("安裝失敗") + "（下次啟動接著做）", retry=True)
        return
    if face_node_loaded():
        _set("face", "done", "")
        return
    _set("face", "restart", "裝好了，重開 ComfyUI 才會生效")
    _wait_loaded("face", face_node_loaded)


def _tagger() -> None:
    if os.environ.get("NO_TAGGER_FETCH") or (ROOT / ".no-tagger-fetch").exists():
        _set("tagger", "skip", "")
        return
    code = _check("fetch_tagger.py")
    if _no_folder("tagger", code, tagger_node_loaded, "WD14 Tagger"):
        return
    if code != 3:
        if comfy_up() and not tagger_node_loaded():
            _set("tagger", "skip", "節點在資料夾裡，ComfyUI 卻沒載入：重開 ComfyUI；還是不行，看 ComfyUI 啟動時 WD14 Tagger 的錯誤訊息")
            return
        _set("tagger", "done", "")
        return
    if "node ok, model missing" in _check_line():
        # 節點早就裝了（自己用 ComfyUI-Manager 裝的），只缺模型：不用重開 ComfyUI。
        _set("tagger", "ask", "選用：解析池要的 WD14 模型 wd-vit-tagger-v3（約 380 MB）。不先下載的話，第一次解析時 ComfyUI 會自己抓，要等好幾分鐘",
             answers=["yes", "no", "never"])
        return
    _set("tagger", "ask", "選用：解析池（丟一張圖、認出畫面裡的字變成牌）。要裝 WD14 Tagger 節點和 wd-vit-tagger-v3 模型（約 380 MB），裝完要重開 ComfyUI",
         answers=["yes", "no", "never"])


def _tagger_install() -> None:
    _set("tagger", "run", "安裝節點、下載 WD14 模型（約 380 MB）")
    rc = _run("tagger", ["fetch_tagger.py"])
    if "tagger" in _stopped:
        _set("tagger", "skip", "停了：下次啟動會再問（下載會接著抓）")
        return
    if rc != 0:
        _set("tagger", "error", _failed("安裝失敗") + "（下次啟動接著做）", retry=True)
        return
    if tagger_node_loaded():
        _set("tagger", "done", "")
        return
    _set("tagger", "restart", "裝好了，重開 ComfyUI 才會生效")
    _wait_loaded("tagger", tagger_node_loaded)


# 卡面一次只能烘一批（bake_card_art 用 web/cards/.baking 擋第二個）。敏感和角色兩題都答「要」時，
# 後答的那批排隊等前一批烘完，不能直接開：以前第二批碰到鎖就結束、回報成功，角色卡面標「完成」卻一張沒烘。
_bake_turn = threading.Lock()


def _bake_run(key: str, args: list[str], text: str) -> int:
    if not _bake_turn.acquire(blocking=False):
        _set(key, "wait", "等前一批卡面烘完")
        _bake_turn.acquire()
    try:
        if key in _stopped:
            return 0
        _set(key, "run", text)
        return _run(key, args)
    finally:
        _bake_turn.release()


def _bake_failed(key: str, rc: int) -> None:
    # 12：別的視窗（例如手動開的烘焙）正在烘，這次沒烘到。
    if rc == 12:
        _set(key, "skip", "另一個視窗正在烘：烘完後下次啟動會接著烘")
    else:
        _set(key, "error", _failed("烘焙失敗"), retry=True)


# 全年齡缺超過這麼多張就先問（大約 6 分鐘以上）：少量的（詞庫新加幾張、提示詞改了）直接烘。
BAKE_GENERAL_ASK_OVER = 50


def _bake_general() -> bool:
    """烘還沒有的全年齡卡面。回 False 表示沒烘完（停了、出錯）：後面的敏感、角色這次不問。"""
    rc = _bake_run("bake", ["bake_card_art.py", "--rating", "general"], "用你的 ComfyUI 烘還沒有的全年齡卡面")
    if "bake" in _stopped:
        _set("bake", "skip", "停了：已經烘好的留著；下次啟動接著烘", reload=True)
        return False
    if rc != 0:
        _bake_failed("bake", rc)
        return False
    _set("bake", "done", "烘好了：重新整理網頁就有圖", reload=True)
    return True


BAKE_NO_CARDS = "卡面還沒下載好：下次啟動接著抓，不先用你的 ComfyUI 烘"


def _bake() -> None:
    """卡面下載完接著烘：全年齡缺的、提示詞改過的直接烘；敏感／色情的先問。"""
    _events["cards_done"].wait()
    if os.environ.get("NO_CARD_BAKE") or (ROOT / ".no-card-bake").exists():
        _set("bake", "skip", "")
        _set("bake_adult", "skip", "")
        _set("bake_chars", "skip", "")
        return
    # 卡面沒下載成功（GitHub 連不上、檔案對不上）：缺的是整包兩千多張，不能自己用 ComfyUI 烘好幾個鐘頭。
    # 下次啟動接著下載；真的要烘的人可以自己跑 bake_card_art.py。
    if (_state.get("cards") or {}).get("state") == "error":
        _set("bake", "skip", BAKE_NO_CARDS)
    else:
        code = _check("bake_card_art.py", "--rating", "general")
        if code == 12:
            _set("bake", "skip", "另一個視窗正在烘")
            _set("bake_adult", "skip", "")
            _set("bake_chars", "skip", "")
            return
        line = _check_line()
        if code == 10 and _missing(line) > BAKE_GENERAL_ASK_OVER:
            # 缺很多（詞庫比公開包新很多、或圖被刪了）：要烘很久，先問；後面的敏感、角色照常問。
            _set("bake", "ask", "公開包裡沒有；" + bake_ask_text(line).split("；", 1)[-1], answers=["yes", "no"])
        elif code == 10:
            if not _bake_general():
                _set("bake_adult", "skip", "")
                _set("bake_chars", "skip", "")
                return
        else:
            _set("bake", "done", "")
    # 這一題只管敏感、色情（--adult）：全年齡沒下載好或還在問時，不能把那些也算進來、一起烘。
    code = _check("bake_card_art.py", "--adult")
    if code == 10:
        _set("bake_adult", "ask", bake_ask_text(_check_line()), answers=["yes", "no"])
    elif code == 0:
        _set("bake_adult", "done", "")
    else:
        # 12 另一個視窗正在烘、11 ComfyUI 沒開、其他是出錯：都不是「好了」，照實說，下次啟動再看。
        _set("bake_adult", "skip", _not_now(code))
    _chars()


def _chars() -> None:
    """角色卡面：每次啟動都看一遍 character_ban=false 的角色是不是都有卡面。
    缺得少（更新後多幾個）直接烘；缺得多先問（張數、時間寫在網頁的準備面板上）。"""
    if (ROOT / ".no-character-bake").exists():
        _set("bake_chars", "skip", "不再問（刪掉 .no-character-bake 就會再問）")
        return
    code = _check("bake_card_art.py", "--kind", "character")
    if code == 0:
        _set("bake_chars", "done", "")
        return
    if code != 10:
        _set("bake_chars", "skip", _not_now(code))
        return
    line = _check_line()
    if _missing(line) <= CHARS_AUTO:
        _bake_chars()
        return
    _set("bake_chars", "ask", chars_ask_text(line), answers=["yes", "no", "never"])


def _bake_chars() -> None:
    rc = _bake_run("bake_chars", ["bake_card_art.py", "--kind", "character"], "用你的 ComfyUI 烘角色卡面")
    if "bake_chars" in _stopped:
        _set("bake_chars", "skip", "停了：已經烘好的留著，重新整理就看得到；下次啟動會再問", reload=True)
        return
    if rc != 0:
        _bake_failed("bake_chars", rc)
        return
    _set("bake_chars", "done", "烘好了：重新整理網頁就有圖", reload=True)


def _bake_adult() -> None:
    rc = _bake_run("bake_adult", ["bake_card_art.py", "--adult"], "用你的 ComfyUI 烘敏感、色情卡面")
    if "bake_adult" in _stopped:
        _set("bake_adult", "skip", "停了：已經烘好的留著，重新整理就看得到；下次啟動會再問", reload=True)
        return
    if rc != 0:
        _bake_failed("bake_adult", rc)
        return
    _set("bake_adult", "done", "烘好了：重新整理網頁就有圖", reload=True)


# ---------- 補牌解析「真實比例」的資料 ----------
# 不放進 _state：它不是第一次使用的準備，左下角的面板不該列它、也不能因為它說「準備中」。
# 進度在 data/ratio-pack/state.json（scripts/fetch_tag_stats.py 寫），兩個伺服器同時開著也看到同一份。

ratios_release = None  # callable，server.py 傳進來：放開正在用的索引，Windows 才刪得掉
_ratios_on = False  # 這個伺服器開的下載還在跑（行程剛開、鎖還沒拿到的那一下也算）
_ratios_turn = threading.Lock()


def ratios_own() -> bool:
    """這台有自己的原始資料：索引自己建，不用下載。"""
    return ratio_pack.tag_stats.dataset_files(ratio_pack.tag_stats.CACHE) is not None


def ratios_status() -> dict:
    return ratio_pack.status(ratios_own(), _ratios_on)


def _ratios_fetch() -> None:
    global _ratios_on
    try:
        code = _run("ratios", ["fetch_tag_stats.py", "--from-server"], show=False)
        _log(f"ratios: exit {code}")
        left = ratio_pack.read_state()
        if (code not in (0, ratio_pack.tag_stats.EXIT_LOCKED) and left.get("state") != "error"
                and not (ratio_pack.HOME / "stop").exists() and not ratio_pack.running()):
            # 行程自己沒留下原因（開不起來、被系統殺掉）
            ratio_pack.write_state(**{**{k: v for k, v in left.items() if k != "pack"}, "state": "error", "error": "failed"})
    finally:
        _ratios_on = False


def ratios_answer(value: str) -> tuple[bool, str]:
    """網頁上的按鈕：start 開始或接著抓、stop 停、delete 刪掉下載來的。"""
    global _ratios_on
    if value not in ("start", "stop", "delete"):
        return False, "看不懂要做什麼"
    try:
        with _ratios_turn:  # 兩個分頁同時按也一個一個來
            busy = _ratios_on or ratio_pack.running()
            if value == "start":
                now = ratios_status()
                if busy or (now["state"] == "installed" and not now["update"]):
                    return True, ""
                if ratios_own():
                    return False, "這台有自己的原始資料，不用下載"
                if not ratio_pack.offered():
                    return False, "這個版本還沒提供下載"
                if not numpy_ready():
                    return False, "要先有 NumPy：等它裝好再下載"
                short = ratio_pack.check_space()
                if short:
                    return False, f"磁碟空間不夠，還缺 {max(1, round(short / 1e6))} MB"
                (ratio_pack.HOME / "stop").unlink(missing_ok=True)
                _ratios_on = True
                _thread(_ratios_fetch)
                return True, ""
            if value == "stop":
                if not busy:
                    return False, "現在沒有在下載"
                ratio_pack.HOME.mkdir(parents=True, exist_ok=True)
                (ratio_pack.HOME / "stop").write_bytes(b"")  # 別的伺服器開的行程也看得到
                pause = threading.Event()
                for _ in range(50):
                    proc = _procs.get("ratios")
                    if proc is not None and proc.poll() is None:
                        proc.terminate()
                    if not _ratios_on and not ratio_pack.running():
                        return True, ""
                    pause.wait(0.1)
                return False, "停不下來，等一下再按一次"
            if busy:
                return False, "正在下載，先按停止"
            for _ in range(20):
                if ratios_release:
                    ratios_release()
                if ratio_pack.remove():
                    return True, ""
                threading.Event().wait(0.1)
            return False, "另一個墨池正開著這份資料：關掉它再刪"
    except TimeoutError:
        return False, "正在下載，先按停止"
    except OSError as err:
        _log(f"ratios: {value}: {err}")
        return False, _failed("沒做成")


def _ratios_resume() -> None:
    if not ratios_own() and ratio_pack.interrupted():
        _log("ratios: continuing the interrupted download")
        ratios_answer("start")


def _thread(fn, *a) -> None:
    threading.Thread(target=fn, args=a, daemon=True, name="setup-" + fn.__name__).start()


def _main() -> None:
    _thread(_cards)
    _thread(_packages)
    _thread(_civitai)
    comfy_keys = ["lora", "upscale", "pose", "face", "tagger", "bake", "bake_adult", "bake_chars"]
    if _wait_comfy(comfy_keys, offer_engine=True) == "engine":
        # 內建引擎開好了：裝進 ComfyUI 的幾項留到 ComfyUI 開了再做（背景等），烘焙走引擎、照順序接著問
        for k in ("lora", "upscale", "pose", "face", "tagger"):
            _set(k, "skip", COMFY_LATER)
        _thread(_comfy_later)
        _thread(_bake)
        return
    _comfy_steps()
    _thread(_bake)


def _comfy_steps() -> None:
    if comfy_local():
        _lora()
        _upscale()
        _pose()
        _face()
        _tagger()
    else:
        for k in ("lora", "upscale", "pose", "face", "tagger"):
            _set(k, "skip", "ComfyUI 在別台電腦：這台不動它")


def _comfy_later() -> None:
    """用內建引擎開始的：ComfyUI 哪天開了，再把裝進 ComfyUI 的那幾項做完。"""
    while not comfy_up():
        time.sleep(15)
    _comfy_steps()


def _cards_again() -> None:
    """卡面再抓一次。跟烘焙排隊：兩邊都會改 web/cards/manifest.json，同時寫會蓋掉對方剛加的那幾張
    （第一次跑的時候烘焙本來就等卡面抓完，見 _bake）。"""
    with _bake_turn:
        _cards()
        if _state["cards"]["state"] == "done" and _state["bake"].get("text") == BAKE_NO_CARDS:
            _set("bake", "skip", "卡面下載好了；還缺的下次啟動再烘")


def _engine_warm_again() -> None:
    host = _engine_host
    if host is None or not _engine_in_use():  # 失敗之後把內建引擎關掉了：不用再開
        _set("engine_warm", "idle")
        return
    host.start()
    _track_warm(host)


def retry(key: str) -> tuple[bool, str]:
    """網頁上的「再試一次」：只重跑失敗的那一步。每支腳本都先看已經有什麼、從斷掉的地方接著抓，不會重頭下載。"""
    with _lock:
        cur = _state.get(key) or {}
        if cur.get("state") != "error" or not cur.get("retry"):
            return False, "這一項現在不用再試"
        _stopped.discard(key)
        # 先領走再開 worker：雙擊、另一個分頁同時按，不能開兩份。
        _state[key] = {"state": "run", "text": "再試一次…"}
    if key == "lora":
        _thread(_lora_install, cur.get("action", "install"))
    else:
        _thread({"cards": _cards_again, "numpy": _numpy, "engine": _engine_install, "civitai": _civitai_install,
                 "engine_warm": _engine_warm_again, "upscale": _upscale, "pose": _pose_install, "face": _face_install,
                 "tagger": _tagger_install, "bake": _bake_general, "bake_adult": _bake_adult, "bake_chars": _bake_chars}[key])
    return True, ""


def answer(key: str, value: str) -> tuple[bool, str]:
    """網頁上的回答：pose／face／tagger yes/no/never、bake_adult yes/no、restart；跑著的烘焙、姿勢／修臉下載可以 stop；
    失敗的可以 retry。"""
    if key == "restart":
        return restart_comfy()
    if value == "stop":
        return stop(key)
    if value == "retry":
        return retry(key)
    with _lock:
        cur = _state.get(key) or {}
        if cur.get("state") != "ask" or value not in (cur.get("answers") or []):
            return False, "現在不用回答這一項"
        # 領走問題後才開 worker：雙擊或另一分頁不能重複安裝。
        if key in ("engine", "civitai"):
            _stopped.discard(key)
        _state[key] = {**cur, "state": "run" if value == "yes" else "skip"}
    if value == "yes":
        if key == "lora":
            _thread(_lora_install, cur.get("action", "install"))
        elif key == "engine":
            _thread(_engine_install)
        elif key == "civitai":
            _thread(_civitai_install)
        else:
            _thread({"pose": _pose_install, "face": _face_install, "tagger": _tagger_install, "bake_chars": _bake_chars, "bake": _bake_general}.get(key, _bake_adult))
    elif value == "never" and key in ("pose", "face", "tagger", "lora", "bake_chars", "engine", "civitai"):
        marker = {"pose": ".no-pose-fetch", "face": ".no-face-fetch", "tagger": ".no-tagger-fetch", "lora": ".no-lora-manager-fetch",
                  "bake_chars": ".no-character-bake", "engine": ENGINE_MARKER, "civitai": CIVITAI_MARKER}[key]
        try:
            (ROOT / marker).write_bytes(b"")
        except OSError:
            _set(key, "skip", "這次先不要：無法儲存略過設定")
            return False, "無法儲存略過設定，下次啟動會再問"
        _set(key, "skip", f"不再問（刪掉 {marker} 就會再問）")
    else:
        _set(key, "skip", "這次先不要")
    return True, ""


def start(comfy_base, on_lora_ready=None, engine=None) -> bool:
    """server.py 開機時呼叫一次。NO_SETUP=1 整個關掉（測試、或想全部自己來）。engine：內建引擎（預熱進度）。
    有開始才回 True（開機訊息照這個決定要不要說「在背景準備」）。"""
    global _started, _comfy_base, _on_lora_ready, _engine_host
    if _started or os.environ.get("NO_SETUP"):
        return False
    _started = True
    _comfy_base = comfy_base
    _on_lora_ready = on_lora_ready
    _engine_host = engine
    _log("---- setup start ----")
    _thread(_main)
    _thread(_ratios_resume)
    if engine is not None:
        _thread(_watch_engine)
    return True
