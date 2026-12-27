#!/usr/bin/env python3
"""setup_tasks.py：第一次使用的準備一次做完。腳本、ComfyUI 都是假的，不下載、不烘、不碰真的 ComfyUI。"""
from __future__ import annotations

import os
import re
import sys
import tempfile
import threading
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
for k in ("NO_CARD_FETCH", "NO_LORA_MANAGER_FETCH", "NO_UPSCALE_FETCH", "NO_POSE_FETCH", "NO_FACE_FETCH", "NO_CARD_BAKE", "NO_SETUP"):
    os.environ.pop(k, None)
import setup_tasks as st  # noqa: E402
_REAL_RUN = st._run  # reset() 會換成假的；1d 要用真的那支讀進度行

failed = 0


def ok(name: str, cond: bool, detail: str = "") -> None:
    global failed
    if not cond:
        failed += 1
        print(f"FAIL {name}" + (f"\n  {detail}" if detail else ""))
    else:
        print(f"ok   {name}")


_tmp_context = tempfile.TemporaryDirectory()
tmp = Path(_tmp_context.name)
st.ROOT = tmp  # .no-pose-fetch／.no-card-bake 寫在這裡，不碰專案
st.LOG = tmp / "setup.log"
st.time.sleep = lambda s: None
# 這台真的開著內建引擎（data/settings.json）：測試不讀真的設定，要用的那幾項自己換
st._engine_in_use = lambda: False


def reset(codes: dict, comfy=True, local=True, lm=False, pose_loaded=False) -> list:
    """codes：('fetch_card_art.py','--check') → 退出碼。回傳跑過的指令。"""
    ran = []
    world = {"lm": lm, "pose": pose_loaded, "face": False, "tagger": False}

    def fake_run(key, args, show=True):
        ran.append(tuple(args))
        code = codes.get(tuple(args), 0)
        if args[0] == "fetch_lora_manager.py" and len(args) == 1 and code == 0:
            codes[("fetch_lora_manager.py", "--check")] = 4  # 裝好了，還沒重開
        return code

    st._run = fake_run
    st.comfy_up = lambda: comfy
    st.comfy_local = lambda: local
    st.lora_manager_running = lambda: world["lm"]
    st.pose_node_loaded = lambda: world["pose"]
    st.face_node_loaded = lambda: world["face"]
    st.tagger_node_loaded = lambda: world["tagger"]  # 沒換掉會真的去連 ComfyUI：沒開 ComfyUI 的機器（CI）會一直等
    st._events["cards_done"] = threading.Event()
    for k in st.ORDER:
        st._state[k] = {"state": "idle", "text": ""}
    reset.world = world
    return ran


def state(k):
    return st._state[k]["state"]


# 1. 第一次：卡面要下載，下載完接著烘全年齡、成人卡面先問。
ran = reset({("fetch_card_art.py", "--check"): 3, ("bake_card_art.py", "--status", "--rating", "general"): 10, ("bake_card_art.py", "--status", "--adult"): 10})
st._cards()
ok("卡面：缺就下載，好了提示重新整理", state("cards") == "done" and st._state["cards"].get("reload") and ("fetch_card_art.py",) in ran, str(st._state["cards"]))
st._bake()
ok("卡面下載完：全年齡缺的直接烘（同一次啟動）", ("bake_card_art.py", "--rating", "general") in ran and state("bake") == "done", str(ran))
ok("成人卡面：先問，不自己烘", state("bake_adult") == "ask" and ("bake_card_art.py", "--adult") not in ran, str(st._state["bake_adult"]))
ok("回答「烘」才烘", st.answer("bake_adult", "yes")[0])
threading.Event().wait(0.2)
ok("烘成人卡面", ("bake_card_art.py", "--adult") in ran and state("bake_adult") == "done", str(ran))

# 1b. 敏感和角色兩題都答「要」：後答的排隊，等前一批烘完才烘，不是碰到鎖就標完成（2026-10-12 專案主回報）。
ran = reset({})
gate = threading.Event()
plain_run = st._run


def slow_run(key, args, show=True):
    if key == "bake_adult":
        gate.wait(5)
    return plain_run(key, args, show)


st._run = slow_run
st._state["bake_adult"] = {"state": "ask", "text": "", "answers": ["yes", "no"]}
st._state["bake_chars"] = {"state": "ask", "text": "", "answers": ["yes", "no", "never"]}
st.answer("bake_adult", "yes")
for _ in range(50):
    if state("bake_adult") == "run":
        break
    threading.Event().wait(0.02)
st.answer("bake_chars", "yes")
for _ in range(50):
    if state("bake_chars") == "wait":
        break
    threading.Event().wait(0.02)
ok("敏感在烘時答應角色：角色排隊等，不會先標完成", state("bake_chars") == "wait" and ("bake_card_art.py", "--kind", "character") not in ran, str(st._state["bake_chars"]))
gate.set()
for _ in range(100):
    if state("bake_chars") == "done":
        break
    threading.Event().wait(0.02)
ok("前一批烘完，角色接著烘", state("bake_adult") == "done" and state("bake_chars") == "done" and ran.index(("bake_card_art.py", "--adult")) < ran.index(("bake_card_art.py", "--kind", "character")), str(ran))
ran = reset({("bake_card_art.py", "--kind", "character"): 12})
st._state["bake_chars"] = {"state": "ask", "text": "", "answers": ["yes", "no", "never"]}
st.answer("bake_chars", "yes")
for _ in range(100):
    if state("bake_chars") not in ("ask", "run", "wait"):
        break
    threading.Event().wait(0.02)
ok("別的視窗正在烘（12）：照實說沒烘，不標完成", state("bake_chars") == "skip" and "另一個視窗" in st._state["bake_chars"]["text"], str(st._state["bake_chars"]))

# 2. 烘焙要等卡面下載完（不能先烘下載包裡就有的卡）。
ran = reset({("fetch_card_art.py", "--check"): 3})
t = threading.Thread(target=st._bake)
t.start()
t.join(0.3)
ok("下載還沒好：烘焙在等", t.is_alive() and not any(a[0] == "bake_card_art.py" for a in ran), str(ran))
st._events["cards_done"].set()
t.join(2)
ok("下載好了才檢查要不要烘", not t.is_alive() and ("bake_card_art.py", "--status", "--rating", "general") in ran, str(ran))

# 3. LoRA Manager：安裝/修補先問；不妨礙其他準備步驟。
ran = reset({("fetch_lora_manager.py", "--check"): 3})
reloaded = []
st._on_lora_ready = lambda: reloaded.append(1)
def wait_for(predicate):
    for _ in range(200):
        if predicate():
            return True
        threading.Event().wait(0.01)
    return False


t = threading.Thread(target=st._lora, daemon=True)
t.start()
# 卡在等回答就永遠不會結束；給 2 秒是怕機器忙（同時跑別的測試）時 0.2 秒來不及，誤報失敗。
t.join(2)
ok("LoRA Manager：沒有先問、不自動裝", state("lora") == "ask" and ("fetch_lora_manager.py",) not in ran, str(st._state["lora"]))
ok("安裝問題不阻擋其餘準備步驟", not t.is_alive())
if state("lora") == "ask":
    ok("回答安裝才裝", st.answer("lora", "yes")[0])
    ok("連按兩次也只接受一次", not st.answer("lora", "yes")[0])
wait_for(lambda: state("lora") == "restart")
ok("裝完：等重開 ComfyUI（畫面上有重開鈕）", state("lora") == "restart" and st.snapshot()["restart"], str(st._state["lora"]))
reset.world["lm"] = True
t.join(2)
wait_for(lambda: state("lora") == "done")
ok("重開後載入了：算好、清掉 LoRA 清單快取", state("lora") == "done" and reloaded == [1], str(st._state["lora"]))

ran = reset({}, lm=True)
st._lora()
ok("已經有補丁：只讀檢查，不改檔", state("lora") == "done" and ran == [("fetch_lora_manager.py", "--check-patch")], str(ran))
ran = reset({("fetch_lora_manager.py", "--check-patch"): 3}, lm=True)
st._lora()
ok("第三方檔需要補：先問，不自動修補", state("lora") == "ask" and ("fetch_lora_manager.py", "--patch") not in ran, str(ran))
if state("lora") == "ask":
    st.answer("lora", "no")
ok("略過修補：不改檔", state("lora") == "skip" and ("fetch_lora_manager.py", "--patch") not in ran, str(ran))
ran = reset({("fetch_lora_manager.py", "--check-patch"): 3}, lm=True)
st._lora()
if state("lora") == "ask":
    st.answer("lora", "yes")
    wait_for(lambda: state("lora") == "done")
ok("同意修補：只補 JS，不安裝也不重開", state("lora") == "done" and ("fetch_lora_manager.py", "--patch") in ran and ("fetch_lora_manager.py",) not in ran, str(ran))
ran = reset({("fetch_lora_manager.py", "--check-patch"): 3, ("fetch_lora_manager.py", "--patch"): 1}, lm=True)
st._lora()
st.answer("lora", "yes")
wait_for(lambda: state("lora") == "error")
ok("修補失敗：顯示錯誤，不假報已完成", state("lora") == "error", str(st._state["lora"]))
ran = reset({("fetch_lora_manager.py", "--check"): 3})
t = threading.Thread(target=st._lora, daemon=True)
t.start()
t.join(0.2)
if state("lora") == "ask":
    st.answer("lora", "never")
else:
    reset.world["lm"] = True
    t.join(2)
ok("LoRA 不要再問：寫本機記號", (tmp / ".no-lora-manager-fetch").exists())
ran = reset({("fetch_lora_manager.py", "--check"): 3})
t = threading.Thread(target=st._lora, daemon=True)
t.start()
t.join(0.2)
ok("LoRA 有略過記號：不安裝也不問", state("lora") == "skip" and ran == [], str(ran))
reset.world["lm"] = True
t.join(2)
if (tmp / ".no-lora-manager-fetch").exists():
    (tmp / ".no-lora-manager-fetch").unlink()
ran = reset({}, local=False)
st._lora()
ok("ComfyUI 在別台：不裝", state("lora") == "skip" and ran == [], str(ran))

# 1b. 卡面沒下載成功：不能自己用 ComfyUI 烘兩千多張（以前會直接開烘，好幾個鐘頭）。
ran = reset({("fetch_card_art.py", "--check"): 3, ("fetch_card_art.py",): 1, ("bake_card_art.py", "--status", "--rating", "general"): 10, ("bake_card_art.py", "--status", "--adult"): 10})
st._cards()
st._bake()
ok("下載失敗：全年齡不自己烘，說下次接著抓", state("cards") == "error" and state("bake") == "skip" and ("bake_card_art.py", "--rating", "general") not in ran
   and "下載" in st._state["bake"]["text"], str((st._state["bake"], ran)))
ok("下載失敗：敏感、色情照樣只是問", state("bake_adult") == "ask")
ok("下載失敗：那一題的張數只數敏感、色情（--adult），不把沒下載到的全年齡算進去", ("bake_card_art.py", "--status", "--adult") in ran and ("bake_card_art.py", "--status") not in ran, str(ran))
st.answer("bake_adult", "yes")
threading.Event().wait(0.2)
ok("下載失敗後答應烘敏感、色情：只烘那兩級", any(tuple(a) == ("bake_card_art.py", "--adult") for a in ran), str(ran))

ran = reset({("fetch_card_art.py", "--check"): 3, ("fetch_card_art.py",): st.DISK_FULL})
st._cards()
ok("磁碟滿了：說原因，不只說下載失敗", state("cards") == "error" and "磁碟空間不足" in st._state["cards"]["text"], str(st._state["cards"]))

# 1c. 下載好了但全年齡缺很多（詞庫比公開包新很多）：先問，答「烘」才烘。
ran = reset({("fetch_card_art.py", "--check"): 0, ("bake_card_art.py", "--status", "--rating", "general"): 10, ("bake_card_art.py", "--status", "--adult"): 0})
_real_fake = st._run


def _with_status(key, args, show=True):
    if tuple(args) == ("bake_card_art.py", "--status", "--rating", "general"):
        st._last_check[0] = "card art (general): 2000/2564 ready, 564 missing; ComfyUI is running"
    return _real_fake(key, args, show)


st._run = _with_status
st._cards()
st._bake()
ok("全年齡缺很多：先問，寫張數和時間，不自己烘", state("bake") == "ask" and "564" in st._state["bake"]["text"]
   and ("bake_card_art.py", "--rating", "general") not in ran, str((st._state["bake"], ran)))
ok("回答「烘」才烘全年齡", st.answer("bake", "yes")[0])
threading.Event().wait(0.2)
ok("答了之後：烘全年齡、烘好提示重新整理", ("bake_card_art.py", "--rating", "general") in ran and state("bake") == "done" and st._state["bake"].get("reload"), str((st._state["bake"], ran)))
st._run = _real_fake

# 1d. 卡面縮圖包先到：面板馬上給「重新整理」，原圖包的進度前面寫縮圖好了。
reset({})
st._set("cards", "run", "x")


class _P:
    def __init__(self, lines):
        self.stdout = iter(lines)

    def wait(self):
        return 0

    def poll(self):
        return 0


_saved_popen = st.subprocess.Popen
st.subprocess.Popen = lambda *a, **k: _P([
    "50%   15.0/29.9 MB  0.30 MB/s\n",
    "Card thumbnails ready. Reload the page to see them; full-size images continue in the background.\n",
    "[full]  10%   10.3/103.1 MB  0.30 MB/s\n",
])
try:
    _REAL_RUN("cards", ["fetch_card_art.py"])
finally:
    st.subprocess.Popen = _saved_popen
ok("縮圖包好了：面板馬上給重新整理（不等大圖）", st._state["cards"].get("reload") is True, str(st._state["cards"]))
ok("大圖下載中：前面寫縮圖好了、還要幾分鐘", st._state["cards"]["text"].startswith("縮圖好了，重新整理就有圖；大圖下載中 10%") and "分鐘" in st._state["cards"]["text"], st._state["cards"]["text"])

# 4. 姿勢參考：先問；never 寫記號、下次不問。
ran = reset({("fetch_pose_assets.py", "--check"): 3})
st._pose()
ok("姿勢參考：先問", state("pose") == "ask" and ("fetch_pose_assets.py",) not in ran)
ok("回答不在選項裡：不接受", not st.answer("pose", "maybe")[0])
st.answer("pose", "never")
ok("不要再問：寫 .no-pose-fetch", state("pose") == "skip" and (tmp / ".no-pose-fetch").exists())
ran = reset({("fetch_pose_assets.py", "--check"): 3})
st._pose()
ok("有 .no-pose-fetch：不問", state("pose") == "skip" and ran == [], str(ran))
(tmp / ".no-pose-fetch").unlink()
ran = reset({("fetch_pose_assets.py", "--check"): 3})
st._pose()
st.answer("pose", "yes")
threading.Event().wait(0.2)
ok("回答安裝：裝完沒載入就等重開", ("fetch_pose_assets.py",) in ran and state("pose") == "restart", str(st._state["pose"]))
reset.world["pose"] = True
threading.Event().wait(0.2)
ok("重開後載入了：算好", state("pose") == "done")

# 4b. 修臉（FaceDetailer）：跟姿勢參考一樣先問；never 寫 .no-face-fetch。
ran = reset({("fetch_face_detailer.py", "--check"): 3})
st._face()
ok("修臉：缺節點先問", state("face") == "ask" and ("fetch_face_detailer.py",) not in ran, str(st._state["face"]))
st.answer("face", "never")
ok("修臉不要再問：寫 .no-face-fetch", state("face") == "skip" and (tmp / ".no-face-fetch").exists())
ran = reset({("fetch_face_detailer.py", "--check"): 3})
st._face()
ok("有 .no-face-fetch：不問也不檢查", state("face") == "skip" and ran == [], str(ran))
(tmp / ".no-face-fetch").unlink()
ran = reset({("fetch_face_detailer.py", "--check"): 3})
st._face()
st.answer("face", "yes")
threading.Event().wait(0.2)
ok("修臉回答安裝：裝完沒載入就等重開", ("fetch_face_detailer.py",) in ran and state("face") == "restart", str(st._state["face"]))
reset.world["face"] = True
threading.Event().wait(0.2)
ok("修臉重開後載入了：算好", state("face") == "done")
ran = reset({("fetch_face_detailer.py", "--check"): 0})
st._face()
ok("修臉檔案都在、ComfyUI 沒載入：說一聲，不掛著等（壞掉的節點重開也不會好）", state("face") == "skip" and "重開" in st._state["face"]["text"] and not st.snapshot()["restart"], str(st._state["face"]))
ran = reset({("fetch_face_detailer.py", "--check"): 0})
reset.world["face"] = True
st._face()
ok("修臉早就裝好：直接完成", state("face") == "done")
ran = reset({("fetch_face_detailer.py", "--check"): 3})
st._last_check[0] = "face detailer check: nodes ok, model ok, sam missing"
_real_check = st._check
for key, run, node in (("face", st._face, "Impact Pack"), ("tagger", st._tagger, "WD14 Tagger"), ("pose", st._pose, "ControlNet Aux")):
    reset({})
    st._check = lambda script, *a: 5
    run()
    text = st._state[key]["text"]
    ok(f"找不到 ComfyUI 資料夾、節點沒裝（{key}）：說沒裝，不是叫人重開", state(key) == "skip" and f"還沒裝 {node}" in text and "重開 ComfyUI" not in text, text)
    reset.world[key] = True
    run()
    ok(f"找不到資料夾、但節點載入了（{key}）：照樣算好", state(key) == "done", str(st._state[key]))
st._check = _real_check
ran = reset({("fetch_face_detailer.py", "--check"): 3})
st._last_check[0] = "face detailer check: nodes ok, model ok, sam missing"
st._check = lambda script, *a: 3
st._face()
st._check = _real_check
ok("修臉早就能用、只缺 SAM：問的是加 SAM，不再講多一顆修臉", state("face") == "ask" and "SAM" in st._state["face"]["text"] and "多一顆" not in st._state["face"]["text"], st._state["face"]["text"])
st._last_check[0] = "face detailer check: nodes missing, model missing, sam missing"
st._check = lambda script, *a: 3
st._face()
st._check = _real_check
ok("什麼都沒有：問整套（寫大小）", "多一顆" in st._state["face"]["text"] and "425 MB" in st._state["face"]["text"], st._state["face"]["text"])
ok("修臉排在姿勢參考後面、可以停", st.ORDER.index("face") == st.ORDER.index("pose") + 1 and "face" in st.STOPPABLE)

# 4c. 網頁面板（setup-panel.js）跟這裡對得上：會問的每一步都有答案鈕、能停的都有「停止」。
import re as _re  # noqa: E402
_panel_path = next(p for p in (ROOT / "web6" / "setup-panel.js", ROOT / "web" / "setup-panel.js") if p.exists())
_panel = _panel_path.read_text(encoding="utf-8")
_src = (ROOT / "setup_tasks.py").read_text(encoding="utf-8")
_asks = set(_re.findall(r'_set\("(\w+)", "ask"', _src))
_answer_block = _panel[_panel.index("const ANSWER = {"):_panel.index("};", _panel.index("const ANSWER = {"))]
_answer_keys = set(_re.findall(r"^\s*(\w+): \[", _answer_block, _re.M))
_fallback = _panel.split("const ANSWER_FALLBACK = ", 1)[1].split(";", 1)[0]
_uses_fallback = "(it.answers || []).map((a) => ANSWER_FALLBACK[a])" in _panel
ok("面板：每個會問的步驟都有答案鈕，內建引擎用通用答案鈕",
   _asks - {"engine"} <= _answer_keys and _uses_fallback
   and all(f'{answer}: ["{answer}"' in _fallback for answer in ("yes", "no", "never")),
   f"缺 {_asks - _answer_keys - {'engine'}}")
_stop_js = set(_re.findall(r'"(\w+)"', _panel[_panel.index("const STOPPABLE = new Set(["):].split("]", 1)[0]))
# 內建引擎目前能走 API 停止，現行面板的停止清單只列既有項目。
ok("面板：既有的停止按鈕仍與後端一致", _stop_js - {"engine"} == set(st.STOPPABLE) - {"engine"},
   f"{_stop_js} vs {set(st.STOPPABLE)}")

# 5. ComfyUI 沒開：不跳過，等它開（同一次啟動接著做）。
ran = reset({})
st.comfy_up = lambda: False
calls = {"n": 0}


def comes_up():
    calls["n"] += 1
    return calls["n"] > 2


st.comfy_up = comes_up
st._wait_comfy(["lora", "pose"])
ok("ComfyUI 沒開：顯示在等，開了就往下", state("lora") == "wait" and calls["n"] == 3, str(calls))

# 5b. Pillow（預覽縮圖）：有了就好；沒有就用這個 Python 的 pip 裝，裝不進去改裝到使用者資料夾；都不行就跳過（照舊能用）。
_pip_calls = []
_have = {"pil": True}
st.pillow_ready = lambda: _have["pil"]
st._pip = lambda args: (_pip_calls.append(args), 0)[1]
st._pillow()
ok("Pillow 已經有：直接好、不裝", state("pillow") == "done" and not _pip_calls)
_have["pil"] = False
_codes = iter([1, 0])


def _fake_pip(args):
    _pip_calls.append(args)
    code = next(_codes)
    if code == 0:
        _have["pil"] = True
    return code


st._pip = _fake_pip
st._pillow()
ok("Pillow 沒有：先裝、失敗再用 --user，裝好就好", state("pillow") == "done" and len(_pip_calls) == 2 and "--user" in _pip_calls[1] and "pillow" in _pip_calls[0], str(_pip_calls))
_have["pil"] = False
st._pip = lambda args: 1
st._pillow()
ok("Pillow 裝不起來：跳過、說照樣能用（不是錯誤）", state("pillow") == "skip" and "照樣能用" in st._state["pillow"]["text"], str(st._state["pillow"]))
os.environ["NO_PILLOW_INSTALL"] = "1"
st._pip = lambda args: (_ for _ in ()).throw(AssertionError("不該裝"))
st._pillow()
ok("NO_PILLOW_INSTALL=1：不裝", state("pillow") == "skip")
del os.environ["NO_PILLOW_INSTALL"]

# 5c. NumPy（AI補牌）：跟 Pillow 同一套裝法；裝不起來是錯誤（AI補牌整個不能用），要說得出來。兩個排隊裝，不同時開 pip。
_np = {"ok": True}
_np_calls = []
st.numpy_ready = lambda: _np["ok"]
_was = st._started
_coming = []
for _on, _s in ((True, "idle"), (True, "run"), (True, "error"), (True, "skip"), (False, "idle")):
    st._started = _on
    st._set("numpy", _s)
    _coming.append(st.numpy_coming())
st._started = _was
ok("NumPy 還會不會自己好：排隊、正在裝才算", _coming == [True, True, False, False, False], str(_coming))
st._pip = lambda args: (_np_calls.append(args), 0)[1]
st._numpy()
ok("NumPy 已經有：直接好、不裝", state("numpy") == "done" and not _np_calls)
_np["ok"] = False
_np_codes = iter([1, 0])


def _fake_np_pip(args):
    _np_calls.append(args)
    code = next(_np_codes)
    if code == 0:
        _np["ok"] = True
    return code


st._pip = _fake_np_pip
st._numpy()
ok("NumPy 沒有：先裝、失敗再用 --user，只裝現成的", state("numpy") == "done" and len(_np_calls) == 2 and "--user" in _np_calls[1]
   and all(a[-1] == "numpy" and "--only-binary" in a for a in _np_calls), str(_np_calls))
_np["ok"] = False
st._pip = lambda args: 1
st._numpy()
ok("NumPy 裝不起來：是錯誤，說 AI補牌不能用", state("numpy") == "error" and "AI補牌" in st._state["numpy"]["text"], str(st._state["numpy"]))
st._pip = lambda args: 0
st._numpy()
ok("pip 說裝好了但載不進來：不算好", state("numpy") == "error")
os.environ["NO_NUMPY_INSTALL"] = "1"
st._pip = lambda args: (_ for _ in ()).throw(AssertionError("不該裝"))
st._numpy()
ok("NO_NUMPY_INSTALL=1：不裝", state("numpy") == "skip")
del os.environ["NO_NUMPY_INSTALL"]
_turns = []
_keep = st._pillow, st._numpy
st._pillow, st._numpy = (lambda: _turns.append("pillow")), (lambda: _turns.append("numpy"))
st._packages()
st._pillow, st._numpy = _keep
ok("兩個套件照順序裝", _turns == ["pillow", "numpy"], str(_turns))

# 6. 不用做的事都不出現在畫面上：active=False。
ran = reset({}, lm=True)
for k in st.ORDER:
    st._set(k, "done", "")
snap = st.snapshot()
ok("全部好了：沒有進行中的事", not snap["active"] and not snap["restart"], str(snap))

# 8. 烘幾百張卡面、下載 2.5 GB 可以停：子程序收到 terminate，已經做好的留著，狀態寫「停了」。
ran = reset({})
st._stopped.clear()
ok("沒在跑的不能停", st.answer("bake_adult", "stop")[0] is False)
class _FakeProc:
    terminated = False
    def poll(self):
        return None
    def terminate(self):
        _FakeProc.terminated = True
st._procs["bake_adult"] = _FakeProc()
ok("跑著的可以停", st.answer("bake_adult", "stop")[0] and _FakeProc.terminated)
st._procs.clear()
st._stopped.clear()
st._run = lambda key, args, show=True: (st._stopped.add(key), 1)[1]  # 跑到一半被按了停止
st._bake_adult()
ok("停了：不算失敗，提示重新整理看已烘好的", state("bake_adult") == "skip" and st._state["bake_adult"].get("reload"), str(st._state["bake_adult"]))
st._stopped.clear()

# 9. 角色卡面：每次啟動都看；缺得少直接烘，缺得多先問；不要再問寫記號。
def chars_world(missing):
    ran = reset({})
    def fake(key, args, show=True):
        ran.append(tuple(args))
        if args[:3] == ["bake_card_art.py", "--status", "--kind"]:
            st._last_check[0] = f"character art: 0/430 ready, {missing} missing; ComfyUI is running" if missing else "character art: 430/430 ready"
            return 10 if missing else 0
        return 0
    st._run = fake
    return ran
ran = chars_world(5)
st._chars()
ok("角色卡面缺 5 張：直接烘，不問", ("bake_card_art.py", "--kind", "character") in ran and state("bake_chars") == "done", str(ran))
ran = chars_world(430)
st._chars()
ok("角色卡面缺 430 張：先問，寫出張數和時間", state("bake_chars") == "ask" and "430 張" in st._state["bake_chars"]["text"]
   and ("bake_card_art.py", "--kind", "character") not in ran, str(st._state["bake_chars"]))
ok("回答「烘」才烘", st.answer("bake_chars", "yes")[0])
threading.Event().wait(0.2)
ok("烘角色卡面", ("bake_card_art.py", "--kind", "character") in ran and state("bake_chars") == "done", str(ran))
ran = chars_world(430)
st._chars()
st.answer("bake_chars", "never")
ok("不要再問：寫 .no-character-bake", state("bake_chars") == "skip" and (tmp / ".no-character-bake").exists())
ran = chars_world(430)
st._chars()
ok("有 .no-character-bake：不檢查也不問", state("bake_chars") == "skip" and ran == [], str(ran))
(tmp / ".no-character-bake").unlink()
ran = chars_world(0)
st._chars()
ok("角色卡面都有了：算好", state("bake_chars") == "done" and ("bake_card_art.py", "--kind", "character") not in ran, str(ran))

# 11. 按停止後留下的鎖檔：寫它的程式已經不在了，就不算「另一個視窗正在烘」。
sys.path.insert(0, str(ROOT / "scripts"))
import bake_card_art as bca  # noqa: E402
lock_dir = tmp / "lockcheck"
lock_dir.mkdir()
(lock_dir / bca.LOCK_NAME).write_text("999999", encoding="utf-8")
ok("鎖檔的程式已經結束：不算正在烘", not bca.lock_state(lock_dir))
(lock_dir / bca.LOCK_NAME).write_text(str(os.getpid()), encoding="utf-8")
ok("鎖檔的程式還在：算正在烘", bca.lock_state(lock_dir))

# 12. 角色、成人卡面：只有「都有了」才算好；另一個視窗正在烘、ComfyUI 沒開要照實寫，不能寫完成。
ran = reset({("bake_card_art.py", "--status", "--kind", "character"): 12})
st._chars()
ok("角色卡面：另一個視窗正在烘 → 不算完成", state("bake_chars") == "skip" and "另一個視窗" in st._state["bake_chars"]["text"], str(st._state["bake_chars"]))
ran = reset({("bake_card_art.py", "--status", "--kind", "character"): 11})
st._chars()
ok("角色卡面：ComfyUI 沒開 → 不算完成", state("bake_chars") == "skip" and "ComfyUI" in st._state["bake_chars"]["text"], str(st._state["bake_chars"]))

# 10. 要下載卡面時先說缺什麼、缺幾張。
cm = st.cards_missing_text
ok("缺卡面：寫張數和例子", cm("card art check: 12 missing, 3 outdated; e.g. red hair | rain").startswith("偵測到缺 12 張全年齡卡面、3 張是舊版（例："), cm("card art check: 12 missing, 3 outdated; e.g. red hair | rain"))
ok("只有舊版：不寫缺 0 張", cm("card art check: 0 missing, 4 outdated; e.g. rain").startswith("偵測到4 張是舊版"), cm("card art check: 0 missing, 4 outdated; e.g. rain"))
ok("認不得的行：不加說明", cm("garbage") == "")

# 7. 腳本印給終端機的英文不上畫面：進度換成中文（英文版再由 en.js 翻），其他行不顯示。
pt = st.progress_text
ok("下載進度換成中文", pt("45%   12.3/100.0 MB") == "下載中 45%（12.3/100.0 MB）" and pt("45%   12.3/100.0 MB  2.31 MB/s") == "下載中 45%（12.3/100.0 MB，快好了）", pt("45%   12.3/100.0 MB  2.31 MB/s"))
ok("烘焙進度換成中文", pt("[3/60] ok   red_hair  4.1s") == "烘焙中 3/60")
ok("認不得的英文不顯示", pt("Card illustrations are missing. Downloading ...") == "")
ok("有速度就說還要多久（卡面包很慢的時候）", pt("43%   57.2/133.0 MB  0.25 MB/s") == "下載中 43%（57.2/133.0 MB，還要約 5 分鐘）", pt("43%   57.2/133.0 MB  0.25 MB/s"))
ok("剩不到一分鐘：快好了", pt("99%  132.0/133.0 MB  0.50 MB/s") == "下載中 99%（132.0/133.0 MB，快好了）")
ok("速度還沒量到（0）：照舊只寫進度", pt("0%    0.0/133.0 MB  0.00 MB/s") == "下載中 0%（0.0/133.0 MB）")

# 8. 重開 ComfyUI：連不上時不能說「重開中」；裝好卻一直沒載入，面板不能永遠掛著等。
import urllib.error as _ue  # noqa: E402
_real_get, _real_open = st._get, st.urllib.request.urlopen
st._get = lambda path, *a, **k: {}
def _refused(*a, **k):
    raise _ue.URLError(ConnectionRefusedError(10061, "refused"))
st.urllib.request.urlopen = _refused
r_ok, r_msg = st.restart_comfy()
ok("ComfyUI 連不上：重開回失敗、請人自己開", r_ok is False and "連不到" in r_msg, r_msg)
def _dropped(*a, **k):
    raise ConnectionResetError(10054, "reset")
st.urllib.request.urlopen = _dropped
ok("送出去之後連線被拆：照舊算重開成功", st.restart_comfy()[0] is True)
st._get, st.urllib.request.urlopen = _real_get, _real_open
_calls = {"n": 0}
def _late():
    _calls["n"] += 1
    return _calls["n"] > 3
_real_sleep, _real_wait = st.time.sleep, st.WAIT_LOADED_SEC
_seen = []
_real_set = st._set
st._set = lambda key, state, text="": _seen.append((key, state))
st.time.sleep = lambda s: None
st.WAIT_LOADED_SEC = -1
st._wait_loaded("pose", _late)
st.time.sleep, st.WAIT_LOADED_SEC, st._set = _real_sleep, _real_wait, _real_set
ok("等太久先改成略過（面板收得起來），之後載入了照樣標好", _seen[:1] == [("pose", "skip")] and _seen[-1] == ("pose", "done"), str(_seen))

# 下載卡面那句話寫的大小要跟 fetch_card_art.py 真正抓的包一樣（2026-11-26：包換到 v13 是 75／244 MB，面板還寫 30／103 MB）。
# 換新卡面包改了 THUMBS／FULL 的 size，這裡會紅：記得一起改 setup_tasks.py 的那句和 web6/locales/en.js。
# 上游在 scripts/、開源版在 tests/：都從 repo 根目錄找。
_fca = (Path(__file__).resolve().parent.parent / "scripts" / "fetch_card_art.py").read_text(encoding="utf-8")
_sizes = [round(int(re.search(r'^' + k + r' = \{[^}]*"size": (\d+)', _fca, re.M).group(1)) / 1e6) for k in ("THUMBS", "FULL")]
_setup_src = (Path(__file__).resolve().parent.parent / "setup_tasks.py").read_text(encoding="utf-8")
ok("卡面下載那句話的大小跟真正的包一樣", f"先抓縮圖（約 {_sizes[0]} MB），再抓大圖（約 {_sizes[1]} MB）" in _setup_src, str(_sizes))

# 墨池內建生圖引擎頂替 ComfyUI 時，準備步驟（都是裝進 ComfyUI 的）照舊等真的 ComfyUI，
# 不要把引擎當成「裝好了卻沒載入、重開 ComfyUI」（2026-12-03）
import importlib.util as _ilu  # noqa: E402
_spec = _ilu.spec_from_file_location("setup_tasks_fresh", Path(__file__).resolve().parent.parent / "setup_tasks.py")
_fresh = _ilu.module_from_spec(_spec)
_spec.loader.exec_module(_fresh)  # 上面的測試把 st.comfy_up 換成假的；另外載一份拿真的
_fresh._get = lambda path, timeout=5: {"system": {"comfyui_version": "0.45.2", "mochi_builtin_engine": True}} if path == "/system_stats" else None
ok("內建引擎答的不算 ComfyUI 開著", _fresh.comfy_up() is False)
_fresh._get = lambda path, timeout=5: {"system": {"comfyui_version": "0.45.2"}} if path == "/system_stats" else None
ok("真的 ComfyUI 開著", _fresh.comfy_up() is True)
_fresh._get = lambda path, timeout=5: None
ok("都沒開", _fresh.comfy_up() is False)

# 內建引擎準備只在 ComfyUI 等不到時評估，並以假的偵測、腳本及設定儲存驗證流程。
ran = reset({})
st._engine_comfy_up = lambda: True
st._engine_runtime = lambda: None
st._configured_comfy_installed = lambda: False
st._engine()
ok("ComfyUI 開著：準備面板沒有內建引擎項目", all(it["id"] != "engine" for it in st.snapshot()["items"]) and not ran)
st._engine_comfy_up = lambda: False
with patch.object(st, "_configured_comfy_installed", lambda: True):
    st._engine()
    ok("已設定本機 ComfyUI 路徑、目前還沒開：不顯示內建引擎", all(it["id"] != "engine" for it in st.snapshot()["items"]))
# 哪一種顯示卡：用假的偵測結果（這台只有 NVIDIA，AMD、Mac 測不到真的）。平台固定成 Windows x64。
_real_pick = st._pick_backend
st._pick_backend = lambda gpus: _real_pick(gpus, system="Windows", machine="AMD64")
st.gpu_probe = lambda: [{"vendor": "AMD", "name": "AMD Radeon RX 9070 XT"}]
st._engine()
ok("AMD RX 9000：詢問，說是實驗、要 Windows 11 和新驅動",
   state("engine") == "ask" and "實驗" in st._state["engine"]["text"] and "Adrenalin 26.2.2" in st._state["engine"]["text"]
   and "RX 9070 XT" in st._state["engine"]["text"] and "引擎約 4 GB" in st._state["engine"]["text"] and not ran, st._state["engine"]["text"])
st.gpu_probe = lambda: [{"vendor": "AMD", "name": "AMD Radeon RX 6600"}]
st._engine()
ok("舊 AMD：詢問用 CPU，先說很慢", state("engine") == "ask" and "CPU" in st._state["engine"]["text"]
   and "好幾分鐘" in st._state["engine"]["text"] and "引擎約 1 GB" in st._state["engine"]["text"], st._state["engine"]["text"])
st.gpu_probe = lambda: []
st._engine()
ok("沒有顯示卡：詢問用 CPU", state("engine") == "ask" and "沒有偵測到能加速的顯示卡" in st._state["engine"]["text"])
st.gpu_probe = lambda: [{"vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 3060", "driver": "500.00", "computeCap": "8.6"}]
st._engine()
ok("NVIDIA 驅動太舊：叫人更新，不詢問", state("engine") == "error" and "更新 NVIDIA" in st._state["engine"]["text"])
st._pick_backend = lambda gpus: _real_pick(gpus, system="Darwin", machine="arm64")
st._engine()
ok("Apple Silicon：詢問，說是實驗", state("engine") == "ask" and "Mac 支援還在實驗" in st._state["engine"]["text"], st._state["engine"]["text"])
st._pick_backend = lambda gpus: _real_pick(gpus, system="Darwin", machine="x86_64")
st._engine()
ok("Intel Mac：說只支援 Apple 晶片，不詢問", state("engine") == "error" and "Apple 晶片" in st._state["engine"]["text"] and not ran)
st._pick_backend = lambda gpus: _real_pick(gpus, system="Windows", machine="AMD64")
st.gpu_probe = lambda: [{"vendor": "NVIDIA", "driver": "610.88", "computeCap": "12.0"}]
st._engine()
ok("可裝內建引擎：先詢問，寫清楚大小和路徑", state("engine") == "ask" and "GB" in st._state["engine"]["text"] and "data/engine-runtime" in st._state["engine"]["text"])
with patch.object(st, "_thread", lambda fn, *args: fn(*args)), patch.object(st.workflows, "save_settings", lambda data: ran.append(data)):
    ok("同意內建引擎：先裝環境、再下載底模、深度 Hires 的放大模型放進 data/engine-models，最後啟用", st.answer("engine", "yes")[0]
       and ran == [("fetch_engine_runtime.py",), ("fetch_engine_model.py",),
                   ("fetch_upscale_model.py", "--dest", str(st.ROOT / "data" / "engine-models" / "upscale_models")), {"builtinEngine": True}]
       and state("engine") == "done", str(ran))
st._engine()
ok("內建引擎不再問：寫 .no-engine-fetch", st.answer("engine", "never")[0] and (tmp / ".no-engine-fetch").is_file())
st._engine()
ok("先前選不再問：這次不顯示內建引擎", all(it["id"] != "engine" for it in st.snapshot()["items"]))
(tmp / ".no-engine-fetch").unlink()

ran = reset({})
st._engine()
def stop_engine(key, args, show=True):
    ran.append(tuple(args))
    assert st.answer("engine", "stop")[0]
    return 1
st._run = stop_engine
with patch.object(st, "_thread", lambda fn, *args: fn(*args)), patch.object(st.workflows, "save_settings", lambda data: ran.append(data)):
    ok("停止內建引擎：保留續傳狀態，不開始底模下載或啟用開關", st.answer("engine", "yes")[0]
       and ran == [("fetch_engine_runtime.py",)] and state("engine") == "skip", str(ran))
st._stopped.discard("engine")

ran = reset({})
st._engine_runtime = lambda: {"python": "borrowed.exe", "comfyRoot": str(tmp), "modelsDir": ""}
st._engine()
ok("已有可借用的 ComfyUI Python：不顯示內建引擎", all(it["id"] != "engine" for it in st.snapshot()["items"]))

ran = reset({}, comfy=False)
st._engine_runtime = lambda: None
wait_clock = iter([100, 100, 115, 130])
comfy_checks = iter([False, False, False, True])
st.comfy_up = lambda: next(comfy_checks)
offered = []
with patch.object(st.time, "monotonic", lambda: next(wait_clock)), patch.object(st, "_engine", lambda: offered.append("offer")):
    st._wait_comfy([], offer_engine=True)
ok("ComfyUI 連不上滿 30 秒才評估一次內建引擎", offered == ["offer"], str(offered))

# 正在用內建引擎：不要一直掛「等 ComfyUI 開起來」（2026-12-03 左下角一直顯示）。寬限幾秒後先預熱引擎，好了就走引擎。
class FakeHost:
    def __init__(self, steps, end="ready"):
        self.steps = list(steps)  # 每次 progress() 吐一個 (stage, pct)
        self.state = "off"
        self.error = ""
        self.end = end
        self.started = 0

    def start(self):
        self.started += 1
        self.state = "starting"
        return True

    def progress(self):
        if not self.steps:
            self.state = self.end
            self.error = "" if self.end == "ready" else "內建引擎啟動失敗（結束碼 1）"
            return None
        stage, pct = self.steps.pop(0)
        return {"stage": stage, "pct": pct}


ran = reset({}, comfy=False)
host = FakeHost([("launch", 0.0), ("torch", 0.4), ("nodes", 0.85)])
st._engine_host = host
seen_warm = []
clock = iter([0, 0, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10] + [10] * 200)
_orig_sleep = st.time.sleep


def warm_sleep(sec):
    # 預熱時面板畫進度（_watch_engine 在背景做；這裡同步代替它）
    if host.state == "starting" and st._state["engine_warm"]["state"] != "run":
        st._track_warm(host)
    seen_warm.append(dict(st._state["engine_warm"]))


st.time.sleep = warm_sleep
with patch.object(st, "_engine_in_use", lambda: True), patch.object(st.time, "monotonic", lambda: next(clock)):
    route = st._wait_comfy(["lora", "pose"])
st.time.sleep = _orig_sleep
ok("用內建引擎：寬限過了先預熱引擎、回傳走引擎", route == "engine" and host.started == 1, f"{route} {host.started}")
runs = [w for w in seen_warm if w.get("state") == "run"]
ok("預熱：面板那一項有進度、寫在哪一段", any(w.get("progress") == 0.4 and "PyTorch" in w.get("text", "") for w in runs), str(runs[:4]))
ok("預熱：開好了寫「開好了」、進度滿", st._state["engine_warm"]["state"] == "done" and st._state["engine_warm"].get("progress") == 1.0, str(st._state["engine_warm"]))
ok("用內建引擎：沒有掛「等 ComfyUI 開起來」", state("lora") != "wait", state("lora"))

ran = reset({}, comfy=False)
host = FakeHost([("launch", 0.1)], end="failed")
st._engine_host = host
st.time.sleep = lambda sec: None
host.start()
st._track_warm(host)
ok("預熱失敗：那一項寫原因", st._state["engine_warm"]["state"] == "error" and "結束碼" in st._state["engine_warm"]["text"], str(st._state["engine_warm"]))

# _main 走引擎：裝進 ComfyUI 的幾項留到 ComfyUI 開了再做，烘焙照順序走引擎
ran = reset({}, comfy=False)
threads = []
with patch.object(st, "_wait_comfy", lambda keys, offer_engine=False: "engine"), patch.object(st, "_thread", lambda fn, *a: threads.append(fn.__name__)):
    st._main()
ok("走引擎：LoRA Manager、放大模型、姿勢、修臉、圖片解析說 ComfyUI 開了會接著準備",
   all(st._state[k]["state"] == "skip" and "ComfyUI 開了會接著準備" in st._state[k]["text"] for k in ("lora", "upscale", "pose", "face", "tagger")))
ok("走引擎：背景等 ComfyUI、烘焙照常接著做", "_comfy_later" in threads and "_bake" in threads, str(threads))
st._engine_host = None

# 偵測中：每一項開始檢查時先亮「偵測中」（面板上一項一項在查）
ran = reset({})
seen_check = []
st._run = lambda key, args, show=True: (seen_check.append(state("upscale")), 0)[1]
st._check("fetch_upscale_model.py")
ok("偵測中：檢查放大模型那幾秒寫「偵測中」", seen_check == ["check"] and "偵測中" in st._state["upscale"]["text"], str(seen_check))
st._state["bake_adult"] = {"state": "run", "text": "烘"}
st._check("bake_card_art.py", "--adult")
ok("偵測中：正在跑的不蓋掉", state("bake_adult") == "run")
ok("偵測中：算進面板的「還在準備」", st.snapshot()["active"])

ran = reset({}, comfy=False)
checks = iter([False, True])
st.comfy_up = lambda: next(checks)
with patch.object(st, "_engine_in_use", lambda: False):
    st._wait_comfy(["lora"])
ok("沒用內建引擎：照舊顯示在等 ComfyUI", state("lora") == "wait")

# Civitai：沒有 LoRA Manager、有 LoRA 缺資料才問；有 LoRA Manager 不問；答應了在背景補、可以停
ran = reset({})
lora_dir = tmp / "loras"
lora_dir.mkdir(exist_ok=True)
(lora_dir / "a.safetensors").write_bytes(b"x")
(lora_dir / "b.safetensors").write_bytes(b"y")
st.civitai_dirs = lambda: [lora_dir]
st._comfy_roots = lambda: []
st._civitai()
ok("Civitai：沒有 LoRA Manager、2 個 LoRA 缺資料：問要不要補，講會送指紋", state("civitai") == "ask" and "2 個 LoRA" in st._state["civitai"]["text"] and "SHA256" in st._state["civitai"]["text"], str(st._state["civitai"]))
ok("Civitai：在面板上列出來", any(it["id"] == "civitai" for it in st.snapshot()["items"]))
croot = tmp / "ComfyUI_lm"
(croot / "custom_nodes" / "ComfyUI-Lora-Manager").mkdir(parents=True, exist_ok=True)
ran = reset({})
st._comfy_roots = lambda: [croot]
st._civitai()
ok("Civitai：ComfyUI 裝了 LoRA Manager（它自己會抓）：不問、不列", state("civitai") == "idle" and all(it["id"] != "civitai" for it in st.snapshot()["items"]))
ran = reset({})
st._comfy_roots = lambda: []
(tmp / st.CIVITAI_MARKER).write_bytes(b"")
st._civitai()
ok("Civitai：選過不要再問：不問", state("civitai") == "idle")
(tmp / st.CIVITAI_MARKER).unlink()
st._civitai()
fake_runs = []
lora_ready = []


def fake_civitai_run(dirs, *, stop=None, on_progress=None, http_get=None):
    fake_runs.append(dirs)
    on_progress({"path": "a", "index": 0, "total": 2, "status": "ok"})
    on_progress({"path": "b", "index": 1, "total": 2, "status": "not_found"})
    return {"total": 2, "done": 2, "stopped": False, "results": []}


with patch.object(st.civitai_meta, "run", fake_civitai_run), patch.object(st, "_thread", lambda fn, *a: fn(*a)), patch.object(st, "_on_lora_ready", lambda: lora_ready.append(1)):
    ok("Civitai：答應了就補", st.answer("civitai", "yes")[0])
ok("Civitai：補完講補好幾個、幾個查不到", state("civitai") == "done" and st._state["civitai"]["text"].startswith("補好 1 個；1 個 Civitai 查不到"), str(st._state["civitai"]))
ok("Civitai：補完清 LoRA 清單快取", lora_ready == [1])
ran = reset({})
st._civitai()


def stopping_run(dirs, *, stop=None, on_progress=None, http_get=None):
    st._state["civitai"]["state"] = "run"
    assert st.answer("civitai", "stop")[0]
    return {"total": 2, "done": 0, "stopped": bool(stop()), "results": []}


with patch.object(st.civitai_meta, "run", stopping_run), patch.object(st, "_thread", lambda fn, *a: fn(*a)), patch.object(st, "_on_lora_ready", None):
    st.answer("civitai", "yes")
ok("Civitai：可以停，停了留著補好的", state("civitai") == "skip" and "停了" in st._state["civitai"]["text"], str(st._state["civitai"]))
st._stopped.discard("civitai")

# 有步驟失敗：說影響什麼、現在就能再試的標 retry；「再試一次」只重跑那一步（2026-12-27，以前面板寫「準備完成」就收走）。
CARDS_BAD = {("fetch_card_art.py", "--check"): 3, ("fetch_card_art.py",): 1}


def item(k):
    return next(it for it in st.snapshot()["items"] if it["id"] == k)


ran = reset(dict(CARDS_BAD))
ok("沒有失敗：不寫影響、不能再試", all("impact" not in it and "retry" not in it for it in st.snapshot()["items"]))
st._cards()
st._bake()
ok("下載失敗：說影響什麼、可以再試一次", "沒有插畫" in item("cards").get("impact", "") and item("cards").get("retry") is True, str(item("cards")))
ran.clear()
queued = []
with patch.object(st, "_thread", lambda fn, *a: queued.append((fn, a))):
    ok("再試一次：馬上變成進行中", st.answer("cards", "retry")[0] and state("cards") == "run" and "impact" not in item("cards"))
    ok("再試一次：連按兩下（或另一個分頁）只開一份", not st.answer("cards", "retry")[0] and len(queued) == 1)
for fn, a in queued:
    fn(*a)
ok("再試還是失敗：照樣說、照樣能再試，沒有動別的步驟", state("cards") == "error" and item("cards").get("retry") is True
   and {r[0] for r in ran} == {"fetch_card_art.py"}, str(ran))
with patch.object(st, "_thread", lambda fn, *a: fn(*a)):
    CARDS_NOW = {("fetch_card_art.py", "--check"): 3}
    st._run = lambda key, args, show=True: (ran.append(tuple(args)), CARDS_NOW.get(tuple(args), 0))[1]
    st.answer("cards", "retry")
    ok("再試成功：卡面好了，烘焙那一項不再說還沒下載好", state("cards") == "done" and "還沒下載好" not in st._state["bake"]["text"], str(st._state["bake"]))
    ok("好了的、沒問過的：不能按再試", not st.answer("cards", "retry")[0] and not st.answer("pose", "retry")[0])
    # 每一個能再試的步驟都接得到自己的工作（漏一個會在按下去時出錯）。
    for key, script in {"upscale": "fetch_upscale_model.py", "pose": "fetch_pose_assets.py", "face": "fetch_face_detailer.py", "tagger": "fetch_tagger.py",
                        "lora": "fetch_lora_manager.py", "bake": "bake_card_art.py", "bake_adult": "bake_card_art.py", "bake_chars": "bake_card_art.py"}.items():
        ran = reset({("fetch_upscale_model.py", "--check"): 3})
        done_run = st._run
        st._run = lambda key, args, show=True: 3 if "--check" in args else 1
        {"upscale": st._upscale, "pose": st._pose_install, "face": st._face_install, "tagger": st._tagger_install, "lora": lambda: st._lora_install("patch"),
         "bake": st._bake_general, "bake_adult": st._bake_adult, "bake_chars": st._bake_chars}[key]()
        bad = item(key)
        st._run = done_run
        reset.world.update(lm=True, pose=True, face=True, tagger=True)
        good = st.answer(key, "retry")[0]
        ok(f"再試一次：{key} 說得出影響，只重跑自己那支", bad["state"] == "error" and bad.get("impact") and good and {r[0] for r in ran} == {script}
           and state(key) != "error", f"{bad} {ran} {st._state[key]}")
    ran = reset({("fetch_lora_manager.py", "--patch"): 1}, lm=True)
    st._lora_install("patch")
    ran.clear()
    st.answer("lora", "retry")
    ok("再試一次：LoRA 修補失敗，再試的還是修補（不是重裝）", ran == [("fetch_lora_manager.py", "--patch")], str(ran))
    # 內建引擎沒開起來：再開一次；失敗之後把開關關掉了就不開。
    reset({}, comfy=False)
    host = FakeHost([], end="failed")
    st._engine_host = host
    host.start()
    st._track_warm(host)
    host.end = "ready"
    with patch.object(st, "_engine_in_use", lambda: True):
        ok("再試一次：內建引擎再開一次", item("engine_warm").get("retry") and st.answer("engine_warm", "retry")[0] and host.started == 2 and state("engine_warm") == "done")
    st._set("engine_warm", "error", "x", retry=True)
    st.answer("engine_warm", "retry")
    ok("再試一次：內建引擎已經關掉就不開", host.started == 2 and state("engine_warm") == "idle")
    st._engine_host = None
with patch.object(st, "_pick_backend", lambda gpu: {"backend": None, "reason": "driver"}), patch.object(st, "_engine_runtime", lambda: None), \
        patch.object(st, "_engine_comfy_up", lambda: False), patch.object(st, "_configured_comfy_installed", lambda: False):
    st._engine()
ok("驅動太舊：再試也沒用，不給再試", item("engine")["state"] == "error" and "retry" not in item("engine") and not st.answer("engine", "retry")[0], str(st._state["engine"]))

print()
print("ok" if not failed else f"{failed} failed")

sys.exit(1 if failed else 0)
