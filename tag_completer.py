"""墨池本機「AI補牌」推論引擎（純 NumPy，免 PyTorch / 免 GPU）。

支援三代模型格式（自動依 version 切換）：
- v3：Multi-Query Section-Specialist Set-Transformer（6 個花色專屬查詢向量 ＋ 4 層 Self-Attention / SwiGLU）
- v2：Set-Transformer（單一查詢向量 ＋ 3 層 Self-Attention / SwiGLU）
- v1：ResMLP（輕量平均池化）

推論時一律套用墨池的規則與品質護欄：
- 永遠擋掉 hardban.js 與 characterBan；
- 不推畫質詞（section == quality）；預設不推角色名（group == character，可顯式開啟）；
- 自動避開池裡已存在的牌、已成立的 implies 父詞、以及與池中牌衝突的 mutex 槽位；
- 連鎖推理（chain=True）內建「語意去重（父子詞 / 同小分類 / 高 cosine 近義降權）」＋「跨花色均衡」，
  讓一次補入 10～50 張牌時不會連補同類家具，而是五官、服裝、姿勢、場景均衡成套；
- 支援 seed > 0 的輕量溫度抽樣（「換一批 ↻」），同一個起手池可裂變出多套連貫劇本。
"""
from __future__ import annotations

import json
import math
import os
import re
import threading
import time
from collections import Counter, deque
from pathlib import Path
from typing import Any

# 在匯入 numpy 前預設將 OpenBLAS/OMP 執行緒數限制在 4 以內，避免小型矩陣多核搶鎖造成 20× 減速。
_DEFAULT_BLAS_THREADS = str(min(4, os.cpu_count() or 1))
for _blas_var in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ.setdefault(_blas_var, _DEFAULT_BLAS_THREADS)

import hardban
import era_policy
import reroll_policy

ROOT = Path(__file__).resolve().parent
MODEL_PATH = ROOT / "web" / "tag_completer.npz"
DARKROOM_MODEL_PATH = ROOT / "data" / "tag_completer_darkroom.npz"
LEXICON_PATH = ROOT / "web" / "lexicon.json"
TAG_LINKS_PATH = ROOT / "web" / "tag_links.json"

_LOCK = threading.Lock()
_FWD_LOCK = threading.Lock()
_THREAD_STATE = threading.local()
_MODELS: dict[str, dict[str, Any]] = {}
_LEX_CACHE: dict[str, Any] = {"path": None, "mtime": None, "data": None}
_SIM_CACHE: dict[str, Any] = {"path": None, "mtime": None, "data": None}
_FWD_MEMO_SIZE = 96  # 單張前向的結果，連抽時空池、起手池那幾次每批都一樣（V8 S1-D）

_HEAT_TO_ID = {"tease": 0, "flash": 1, "sex": 2, "mixed": 1}
# 與 web/rules/rating.js 和 engine.js 一致。直接呼叫補牌 API 時也可能沒有前端 exclude。
_EXPLICIT_ONLY_TAGS = frozenset({"breast milk", "paizuri gesture", "ass ripple", "pov crotch", "frontless outfit", "groping"})
_FOOD_CONTEXT = frozenset({"eating", "cooking", "baking", "holding food", "holding cake", "cafe", "restaurant", "kitchen", "bakery"})
_RATING_TO_ID = {"general": 0, "safe": 0, "sfw": 0, "sensitive": 1, "questionable": 2, "nsfw": 2, "explicit": 3, "free": 3}
# V5（version <= 5）：分級「不限制」只放行牌，另外選的分級照樣告訴模型（picked_rating，2026-12-25）。
# 色情完整給；全年齡、敏感、情色跟「未知」各一半（_load_model 加在 rating_emb 第 5、6、7 列），完整給的話開放的牌幾乎不會自己補出來。
_FREE_RATING_TO_ID = {"general": 5, "sensitive": 6, "questionable": 7, "nsfw": 7, "explicit": 3}
# V6/V8a（version >= 6）：原生訓練的上限分級槽 [0:exact_g, 1:exact_s, 2:exact_q, 3:exact_e, 4:UNK, 5:cap<=s, 6:cap<=q, 7:cap<=e]。
_V6_CAP_RATING_TO_ID = {"general": 0, "safe": 0, "sfw": 0, "sensitive": 5, "questionable": 6, "nsfw": 6, "explicit": 7}
_V6_HEAT_FLAG_NAMES = ("activity", "tease", "flash", "sex")
_V6_HEAT_FLAG_TO_ID = {n: i for i, n in enumerate(_V6_HEAT_FLAG_NAMES)}
_V6_HEAT_CAP_NAMES = ("none", "activity", "tease", "flash", "UNK")
_V6_HEAT_CAP_TO_ID = {"none": 0, "activity": 1, "tease": 2, "flash": 3, "sex": 4, "unk": 4, "mixed": 4}
_V6_RATING_NAMES = ("general", "sensitive", "questionable", "explicit")
_QUAL_TO_ID = {"low": 0, "normal": 1, "high": 2, "top": 3, "neutral": 4, "auto": 4, "unknown": 4}
_ERA_TO_ID = {
    "mixed": 0,
    "any": 0,
    "random": 0,
    "modern": 1,
    "ancient_china": 2,
    "ancient_greece": 3,
    "medieval": 4,
    "edo": 5,
    "victorian": 6,
}
_BODY_GARMENT_MUTEX = frozenset({"onepiece", "top", "bottom"})
# 換一批／連抽避重時需全程維持強避重的「主軸槽位」（避免主菜在第 3 步起又捲土重來），配菜維持輕量避重：
_MAIN_AVOID_MUTEX = frozenset({"sex_act", "place", "onepiece", "top", "activity", "body_pose", "job"})
_SCENE_GROUPS = frozenset({"place", "time", "weather", "light", "sky", "background", "inout"})
_SCENE_SUB_PREFIXES = ("pl_", "time", "weather", "light", "sky", "background", "inout")


def _is_scene_env(info: dict[str, Any]) -> bool:
    if info.get("section") != "env":
        return False
    if info.get("group") in _SCENE_GROUPS:
        return True
    sub = str(info.get("sub") or "")
    return any(sub.startswith(p) for p in _SCENE_SUB_PREFIXES)
_MODE_ALPHA = {"safe": 0.08, "balanced": 0.24, "context": 0.38}
_MODE_FLOOR = {"safe": 0.004, "balanced": 0.003, "context": 0.002}
_SEC_TO_ID = {"subject": 0, "feature": 1, "clothing": 2, "pose": 3, "env": 4, "quality": 5}
_CORE_SECS = ("feature", "clothing", "pose", "env")
# 不將 holding / wearing 視為停用詞：否則 holding umbrella 會退化成 umbrella，在連鎖去重中被誤殺成泛用 holding。
_STOP_WORDS = frozenset({"a", "an", "the", "of", "in", "on", "at", "to", "with", "and", "or", "from", "by"})
_GENERIC_SUBS = frozenset({"", "other", "extra", "misc", "acc", "body_f", "body_m", "sex", "tease"})
_MAX_MODEL_TOKENS = 80
_MAX_OOV_FED = 8

# 與 web/engine.js 完全對齊的規則集合（由跨語言測試逐詞比對 100% 鎖死一致）：
_SCENERY_CAMERA = frozenset({"wide shot", "very wide shot", "from above", "from below", "dutch angle", "fisheye"})
_PERSON_ENV = frozenset({"crowd", "people", "silhouette", "audience", "crowded"})
_BOTH_IO = frozenset({
    "onsen", "bath", "dojo", "pool", "castle", "shrine", "temple", "church",
    "palace", "mansion", "ruins", "greenhouse", "ryokan", "courtyard",
    "cafe", "bar (place)", "restaurant", "izakaya", "tavern",
})
_LEAN_POSE = frozenset({"leaning forward", "leaning back", "leaning to the side", "leaning on object"})
_ARM_POSE = frozenset({
    "arms up", "arms behind back", "arm held back", "arms behind head", "crossed arms",
    "heart hands", "v", "reaching towards viewer", "hands on own hips", "hand on own hip",
    "hands on own breasts", "hand in pocket", "index fingers together", "beckoning",
    "arm up", "hand up", "hands up", "outstretched arms", "arm behind head",
    "arm support", "arms at sides", "hands in pockets",
})
_LEG_EXTRA = frozenset({"crossed legs", "legs up", "m legs", "leg lift"})
_HAIR_TEXTURE = frozenset({"straight hair", "wavy hair", "curly hair"})
_PENIS_SIZE = frozenset({"small penis", "large penis", "huge penis"})
_TESTICLE_SIZE = frozenset({"small testicles", "large testicles", "huge testicles"})
_BOTH_ARMS = frozenset({
    "arms up", "hands up", "outstretched arms", "arms behind back", "arm held back",
    "arms behind head", "crossed arms", "heart hands", "hands on own hips",
    "hands on own breasts", "index fingers together", "paizuri gesture", "spread cleavage",
    "breast hold", "arms under breasts", "v arms", "double v", "w arms", "arms at sides",
    "hands in pockets", "own hands together", "interlocked fingers", "dual wielding",
    "aiming", "tying hair", "shrugging", "hugging book", "hugging viewer", "firing",
})
_HAND_GESTURE = frozenset({
    "finger to mouth", "hand on own hip", "hand on own chest", "adjusting hair",
    "adjusting clothes", "clothes tug", "paizuri gesture", "breast hold",
    "hands on own breasts", "pointing at viewer", "ojou-sama pose", "grabbing own breast",
    "holding hands", "recording", "spread cleavage", "breasts squeezed together",
    "clothes pull", "panty pull", "bra pull", "wedgie", "salute", "outstretched hand",
    "hand on own cheek", "hand on own chin", "thumbs up", "finger gun", "ok sign",
    "covering own eyes", "finger heart", "hand on own face", "hand in own hair",
    "hand on own thigh", "hand on own knee", "hand on own neck", "holding own wrist",
    "paw pose", "shushing", "adjusting eyewear", "adjusting gloves", "holding weapon",
    "holding sword", "holding gun", "holding knife", "holding staff", "pointing",
    "index finger raised", "reaching", "waving", "punching", "hand on another's shoulder",
    "hand on another's face", "hand on another's cheek", "feeding", "between fingers",
    "clenched hand", "holding cup", "holding phone", "holding umbrella", "holding fan",
    "pointing forward", "arm on knee", "hand on table", "finger to another's mouth",
    "holding bow (music)", "holding cake", "holding mirror", "holding photo",
    "holding scroll", "holding shirt", "holding fish", "holding flute", "holding shovel",
    "holding lipstick tube", "leaf umbrella", "biting own finger",
    "covering another's eyes", "holding another's horns",
})
_BAG_SLOT = frozenset({"bag", "handbag", "shoulder bag", "pouch", "suitcase"})
_NECKWEAR_RE = re.compile(r"\b(necktie|bowtie)\b")
# 純色／圖樣背景（mutex background）放不到一起的牌：跟 web/engine.js 的 bgClash 同一條、同樣兩份名單，
# 引擎抽牌一直有擋，AI補牌以前沒有，白背景跟傢俱、星空補在同一張（2026-12-24）。
# 改名單要兩邊一起改：scripts/test_tag_completer.py 會逐張比對。
_BG_OK_LIGHT = frozenset({"backlighting", "sidelighting", "spotlight", "shadow", "light rays", "dim lighting", "silhouette"})
_BG_SCENERY = frozenset({
    "veranda", "wooden floor", "stone lantern", "koi", "noren", "fusuma", "rock garden", "arch",
    "stone wall", "greco-roman architecture", "tower", "windmill", "bamboo", "pillar", "stone floor",
    "shouji", "tatami", "lotus", "willow", "pine tree", "water", "curtains", "tree", "carpet", "bush",
    "locker", "campfire", "stained glass", "iron bars", "railing", "tiles", "rubble", "crowd", "people", "audience", "crowded", "grass",
    "sand", "moss", "full moon", "falling leaves",
})


def _bg_clash(tag_norm: str, group: str, mutex: str) -> bool:
    """天空、天氣、傢俱格、景物、來自場景的光源（web/engine.js bgClash）。"""
    if group in ("sky", "furniture") or mutex == "weather" or tag_norm in _BG_SCENERY:
        return True
    return group == "light" and tag_norm not in _BG_OK_LIGHT


# 看不看得到臉、眼睛（web/engine.js 的 FACELESS_CAM、EYELESS_CAM、CLOSED_EYES、EYE_EXTRA）。
# 2026-12-28：引擎先抽到「頭在畫面外」，AI 40 手有 18 手又補閉眼。
_FACELESS = frozenset({"head out of frame", "lower body"})
_EYELESS = frozenset({"eyes out of frame"})
_EYES_SHUT = frozenset({"closed eyes", "^ ^", "> <", "= =", "facing up", "facing down", "facing ahead", "x3"})
_EYE_EXTRA = frozenset({"one eye closed", "empty eyes", "sparkling eyes", "half-closed eyes", "rolling eyes", "crazy eyes"})


def _needs_open_eyes(tag_norm: str, mutex: str) -> bool:
    """睜著眼才看得到的：瞳色、看哪裡、半閉眼這些。"""
    return tag_norm not in _EYES_SHUT and (mutex in ("gaze", "eye_color") or tag_norm in _EYE_EXTRA or tag_norm.startswith("looking "))


def _needs_eyes(tag_norm: str, group: str, mutex: str) -> bool:
    return mutex in ("gaze", "eye_color") or group == "eyes" or tag_norm in _EYE_EXTRA or tag_norm in ("closed eyes", "glasses") or tag_norm.startswith("looking ")


def _needs_face(tag_norm: str, group: str, mutex: str) -> bool:
    return _needs_eyes(tag_norm, group, mutex) or mutex == "expression" or group == "face" or tag_norm in ("tears", "closed mouth")


def _compute_extra_mutex(tag_norm: str, mutex: str, mutex_extra: list[str]) -> tuple[str, ...]:
    groups: list[str] = []
    if mutex:
        groups.append(mutex)
    for g in mutex_extra:
        if g and g not in groups:
            groups.append(g)
    if tag_norm in _LEAN_POSE:
        groups.append("lean")
    if tag_norm in _ARM_POSE:
        groups.append("arms")
    if tag_norm in _BOTH_ARMS:
        groups.append("both_arms")
    if tag_norm in _LEG_EXTRA:
        groups.append("legs")
    if tag_norm in _HAIR_TEXTURE:
        groups.append("hair_texture")
    if tag_norm in _PENIS_SIZE:
        groups.append("penis_size")
    if tag_norm in _TESTICLE_SIZE:
        groups.append("testicle_size")
    if tag_norm in _HAND_GESTURE and tag_norm != "holding hands":
        groups.append("hand_g")
    if tag_norm in ("navel", "covered navel"):
        groups.append("navel")
    if tag_norm in ("pale skin", "dark skin", "very dark skin", "black skin"):
        groups.append("skin_tone")
    if tag_norm in ("nipples", "covered nipples"):
        groups.append("nipple_show")
    if _NECKWEAR_RE.search(tag_norm):
        groups.append("neckwear")
    if mutex in ("held_prop", "sport_prop"):
        groups.append("held")
    if tag_norm in _BAG_SLOT and "bag" not in groups:
        groups.append("bag")
    if tag_norm == "coke-bottle glasses" and "eyewear" not in groups:
        groups.append("eyewear")
    if tag_norm in ("pasties", "nipple tassels") and "chest_cover" not in groups:
        groups.append("chest_cover")
    return tuple(groups)


_OTHER_COUNT = frozenset({"1other", "2others", "3others", "4others", "5others", "6+others", "multiple others"})


def _compute_is_person(tag_norm: str, section: str, group: str, gate: str, needs: list[Any]) -> bool:
    if tag_norm in ("no humans", "scenery"):
        return False
    if section in ("subject", "feature", "clothing"):
        return True
    if section == "pose":
        return tag_norm not in _SCENERY_CAMERA
    if section == "env":
        if tag_norm in _PERSON_ENV or group == "furniture":
            return True
        if gate and gate != "any":
            return True
        return bool(needs)
    return False


_NORM_CACHE: dict[str, str] = {}  # 補一手牌會問同一批牌名六萬多次


def _norm(tag: str) -> str:
    if type(tag) is str:
        hit = _NORM_CACHE.get(tag)
        if hit is not None:
            return hit
    out = " ".join(str(tag or "").strip().lower().replace("_", " ").split())
    if type(tag) is str and len(tag) <= 200 and len(_NORM_CACHE) < 100_000:  # 外面送來的怪字串不讓它無限長大
        _NORM_CACHE[tag] = out
    return out


def _tag_static(m: dict[str, Any], by_tag: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """跟模型詞表、詞庫綁在一起，每次補牌都一樣的東西：正規化後的牌名、各種逐牌遮罩（V8 S1-D）。

    以前每次補牌對一萬多張牌各重算好幾遍。掛在模型上，模型換檔就跟著丟；詞庫重新載入（by_tag 換了一份）就整份重算。
    陣列一律唯讀，誰改到會直接報錯，不會悄悄改到下一次補牌。"""
    st = m.get("_static")
    if st is not None and st["by_tag"] is by_tag:
        return st
    import numpy as np
    import reroll_policy as rp

    norm = tuple(_norm(t) for t in m["tags"])
    n = len(norm)
    filler_set = rp._LOW_INFORMATION | frozenset({
        "blush", "open mouth", "looking at viewer", "parted lips", "smile",
        "light smile", "closed mouth", "nose blush", "sweat", "sweatdrop",
        "collarbone", "cleavage", "bare shoulders",
    })

    def mask(pred):
        out = np.fromiter((pred(by_tag.get(t)) for t in norm), dtype=np.bool_, count=n)
        out.setflags(write=False)
        return out

    filler_mask = np.fromiter((t in filler_set for t in norm), dtype=np.bool_, count=n)
    filler_mask.setflags(write=False)

    st = {
        "by_tag": by_tag,
        "norm": norm,
        "sex_act": mask(lambda i: bool(i) and i["mutex"] == "sex_act"),
        "skel_setting": mask(lambda i: bool(i) and i["section"] == "env" and i["group"] == "place"),
        "skel_outfit": mask(lambda i: bool(i) and i["section"] == "clothing" and i["layer"] == "garment" and i["mutex"] in rp._OUTFIT),
        "skel_action": mask(lambda i: bool(i) and i["section"] == "pose" and (i["mutex"] in rp._ACTION or i["mutex"] in ("body_pose", "sex_act"))),
        "low_info_filler": filler_mask,
        "sec": {},
    }
    m["_static"] = st
    return st


def _sec_mask(st: dict[str, Any], section: str):
    """只補某一段時（section），哪些牌屬於那一段。"""
    hit = st["sec"].get(section)
    if hit is None:
        import numpy as np

        by_tag = st["by_tag"]
        hit = np.fromiter((by_tag.get(t, {}).get("section") == section for t in st["norm"]), dtype=np.bool_, count=len(st["norm"]))
        hit.setflags(write=False)
        if hit.any():
            st["sec"][section] = hit
    return hit


def _content_words(tag_norm: str) -> set[str]:
    clean = tag_norm.replace("(", " ").replace(")", " ").replace("-", " ")
    return {w for w in clean.split() if len(w) >= 3 and w not in _STOP_WORDS}


def _load_lex_meta(lex_path: Path = LEXICON_PATH) -> dict[str, Any]:
    key = str(lex_path)
    try:
        mtime = lex_path.stat().st_mtime
    except OSError:
        return {"by_tag": {}, "banned": frozenset()}
    with _LOCK:
        if _LEX_CACHE["path"] == key and _LEX_CACHE["mtime"] == mtime and _LEX_CACHE["data"] is not None:
            return _LEX_CACHE["data"]
    raw = json.loads(lex_path.read_text(encoding="utf-8"))
    by_tag: dict[str, dict[str, Any]] = {}
    mutex_of: dict[str, list[str]] = {}
    for it in raw.get("tags") or []:
        t = _norm(it.get("tag", ""))
        if not t:
            continue
        heats = set(it.get("heat") or [])
        if "tease" in heats or not heats:
            h_lv = 0
        elif "flash" in heats:
            h_lv = 1
        else:
            h_lv = 2
        raw_eras = it.get("era") or ["any"]
        if isinstance(raw_eras, str):
            raw_eras = [raw_eras]
        eras_fs = frozenset(str(e).lower() for e in raw_eras if e) or frozenset({"any"})
        era_specific = None if "any" in eras_fs else eras_fs
        mutex_s = str(it.get("mutex") or "")
        mx_extra = [str(g) for g in (it.get("mutexExtra") or []) if g]
        mx_groups = _compute_extra_mutex(t, mutex_s, mx_extra)
        implies_l = [_norm(x) for x in (it.get("implies") or []) if x]
        bind_l = [_norm(x) for x in (it.get("bind") or []) if x]
        kin_fs = frozenset(_norm(x) for x in (it.get("kin") or []) if x)
        sec_s = str(it.get("section") or "")
        grp_s = str(it.get("group") or "")
        gate_s = str(it.get("gate") or "")
        needs_l = it.get("needs") or []
        by_tag[t] = {
            "tag": it["tag"],
            "zh": it.get("zh", ""),
            "section": sec_s,
            "group": grp_s,
            "series": it.get("series", ""),
            "layer": str(it.get("layer") or ""),
            "sub": it.get("sub") or grp_s or "",
            "mutex": mutex_s,
            "mx_groups": mx_groups,
            "implies": implies_l,
            "bind": bind_l,
            "rel": frozenset(implies_l) | frozenset(bind_l),
            "kin": kin_fs,
            "eras": eras_fs,
            "era_specific": era_specific,
            "is_person": _compute_is_person(t, sec_s, grp_s, gate_s, needs_l),
            # 會把女生帶進來的牌（裙子、女角色…），跟 web6/ai-cast.js 同一個判斷。
            "girl_side": gate_s == "female" or not {"female", "2female", "yuri"}.isdisjoint(needs_l),
            "needs_company": not {"pair", "group", "crowd", "five", "2male", "2female"}.isdisjoint(needs_l),
            "heat_lv": h_lv,
            "words": _content_words(t),
        }
        for g in mx_groups:
            mutex_of.setdefault(g, []).append(t)
    hb = set(hardban.load_hard_ban())
    for cb in raw.get("characterBan") or []:
        hb.add(_norm(cb))
    meta = {
        "by_tag": by_tag,
        "banned": frozenset(hb),
        "mutex_of": mutex_of,
        "bg_tags": frozenset(t for t, i in by_tag.items() if i["mutex"] == "background"),
        "bg_clash": frozenset(t for t, i in by_tag.items() if _bg_clash(t, i["group"], i["mutex"])),
        # 兩邊不能在同一張：（鏡頭或閉眼，看不到的那些牌）。
        "unseen": tuple((left & by_tag.keys(), frozenset(t for t, i in by_tag.items() if t not in left and hidden(t, i))) for left, hidden in (
            (_FACELESS, lambda t, i: _needs_face(t, i["group"], i["mutex"])),
            (_EYELESS, lambda t, i: _needs_eyes(t, i["group"], i["mutex"])),
            (_EYES_SHUT, lambda t, i: _needs_open_eyes(t, i["mutex"])),
        )),
        "imply_chain": {},
        "siblings": {},
    }
    with _LOCK:
        _LEX_CACHE["path"] = key
        _LEX_CACHE["mtime"] = mtime
        _LEX_CACHE["data"] = meta
    return meta


def _parent_child(by_tag: dict[str, dict[str, Any]], a: str, b: str) -> bool:
    ia = by_tag.get(a)
    if ia and b in ia["rel"]:
        return True
    ib = by_tag.get(b)
    return bool(ib and a in ib["rel"])


def _pin_compatible(by_tag: dict[str, dict[str, Any]], a: str, b: str) -> bool:
    if _parent_child(by_tag, a, b):
        return True
    ia = by_tag.get(a)
    if ia and b in ia["kin"]:
        return True
    ib = by_tag.get(b)
    return bool(ib and a in ib["kin"])


def _imply_chain(meta: dict[str, Any], tag: str) -> tuple[str, ...]:
    cache = meta["imply_chain"]
    hit = cache.get(tag)
    if hit is not None:
        return hit
    by_tag = meta["by_tag"]
    out: list[str] = []
    seen: set[str] = set()
    q: deque[str] = deque([tag])
    while q:
        cur = q.popleft()
        info = by_tag.get(cur)
        if not info:
            continue
        for d in (*info["implies"], *info["bind"]):
            if d == tag or d in seen:
                continue
            seen.add(d)
            out.append(d)
            q.append(d)
    res = tuple(out)
    cache[tag] = res
    return res


def _same_chain(meta: dict[str, Any], a: str, b: str) -> bool:
    return (b in _imply_chain(meta, a)) or (a in _imply_chain(meta, b))


def _mutex_siblings(meta: dict[str, Any], tag: str) -> frozenset[str]:
    cache = meta["siblings"]
    hit = cache.get(tag)
    if hit is not None:
        return hit
    by_tag = meta["by_tag"]
    info = by_tag.get(tag)
    if not info or not info["mx_groups"]:
        res = frozenset()
        cache[tag] = res
        return res
    related = info["rel"]
    mutex_of = meta["mutex_of"]
    out: set[str] = set()
    for g in info["mx_groups"]:
        for t in mutex_of.get(g) or ():
            if t == tag or t in related or _pin_compatible(by_tag, tag, t):
                continue
            out.add(t)
    res = frozenset(out)
    cache[tag] = res
    return res


def _era_compatible(by_tag: dict[str, dict[str, Any]], a: str, b: str) -> bool:
    ia = by_tag.get(a)
    ib = by_tag.get(b)
    ea = ia["era_specific"] if ia else None
    eb = ib["era_specific"] if ib else None
    if ea is None or eb is None:
        return True
    return not ea.isdisjoint(eb)


def _keep_place_side(tag: str, dep: str, cur_pool: set[str]) -> bool:
    if dep == "indoors":
        other = "outdoors"
    elif dep == "outdoors":
        other = "indoors"
    else:
        return False
    return tag in _BOTH_IO and other in cur_pool


def _yields_to_pinned_kin(meta: dict[str, Any], root: str, dep: str, pins: set[str]) -> bool:
    by_tag = meta["by_tag"]
    chain = _imply_chain(meta, root)
    for sib in _mutex_siblings(meta, dep) & pins:
        if sib == root or sib in chain:
            continue
        if _pin_compatible(by_tag, root, sib):
            return True
        if dep in _imply_chain(meta, sib):
            return True
    return False


def _sim_apply_pin(
    meta: dict[str, Any],
    pinned: set[str],
    tag: str,
    *,
    keep_mutex: bool = False,
    companions: bool = True,
    era_mix: bool = False,
) -> set[str]:
    """與 web/engine.js applyPin() 逐行對齊的純 Python 模擬，用於提前排除會擠掉已有牌的候選。"""
    by_tag = meta["by_tag"]
    next_pin = set(pinned)
    if tag == "no humans":
        for t in list(next_pin):
            ti = by_tag.get(t)
            if ti and ti["is_person"]:
                next_pin.discard(t)
    elif "no humans" in next_pin:
        ti = by_tag.get(tag)
        if ti and ti["is_person"]:
            next_pin.discard("no humans")

    if not keep_mutex:
        sibs = _mutex_siblings(meta, tag)
        if sibs:
            for sib in list(next_pin & sibs):
                if not _same_chain(meta, tag, sib):
                    next_pin.discard(sib)

    # 這張牌不限時代（絕大多數）時跟誰都相容，_era_compatible 一律 True，不用逐張比（V8 S1-D：補一手牌會比幾十萬次）。
    tag_info = by_tag.get(tag)
    if not era_mix and tag_info and tag_info["era_specific"] is not None:
        ea = tag_info["era_specific"]
        for other in list(next_pin):
            if other == tag:
                continue
            oi = by_tag.get(other)
            if oi is not None and oi["era_specific"] is not None and oi["era_specific"] != ea:
                next_pin.discard(other)

    next_pin.add(tag)
    info = tag_info if companions else None
    if info:
        for b in info["bind"]:
            next_pin.add(b)
        chain = _imply_chain(meta, tag)
        chain_set = set(chain)
        root_mx = info["mutex"]
        for dep in chain:
            if _keep_place_side(tag, dep, next_pin):
                continue
            dep_info = by_tag.get(dep)
            if (
                dep_info
                and root_mx
                and dep_info["mutex"] == root_mx
                and not _parent_child(by_tag, tag, dep)
            ):
                continue
            if not keep_mutex and _yields_to_pinned_kin(meta, tag, dep, next_pin):
                continue
            next_pin.add(dep)
            if not keep_mutex:
                dep_sibs = _mutex_siblings(meta, dep)
                if dep_sibs:
                    for sib in list(next_pin & dep_sibs):
                        if sib != tag and sib not in chain_set and not _same_chain(meta, dep, sib):
                            next_pin.discard(sib)
    return next_pin


def _load_high_cos(links_path: Path = TAG_LINKS_PATH) -> dict[str, dict[str, float]]:
    """載入 tag_links.json 中 cos >= 0.50 的強近義鄰居，用於連鎖推理語意去重。"""
    key = str(links_path)
    try:
        mtime = links_path.stat().st_mtime
    except OSError:
        return {}
    with _LOCK:
        if _SIM_CACHE["path"] == key and _SIM_CACHE["mtime"] == mtime and _SIM_CACHE["data"] is not None:
            return _SIM_CACHE["data"]
    sim: dict[str, dict[str, float]] = {}
    try:
        raw = json.loads(links_path.read_text(encoding="utf-8"))
        tags = [_norm(t) for t in raw.get("tags") or []]
        links = raw.get("links") or []
        for i, arr in enumerate(links):
            if not arr or i >= len(tags):
                continue
            src = tags[i]
            nbrs = {}
            for k in range(0, len(arr) - 3, 4):
                cos_m = arr[k + 1]
                if cos_m >= 500:
                    j = arr[k]
                    if 0 <= j < len(tags):
                        nbrs[tags[j]] = cos_m / 1000.0
            if nbrs:
                sim[src] = nbrs
    except Exception:
        sim = {}
    with _LOCK:
        _SIM_CACHE["path"] = key
        _SIM_CACHE["mtime"] = mtime
        _SIM_CACHE["data"] = sim
    return sim


def _load_model(path: Path) -> dict[str, Any] | None:
    try:
        import numpy as np
    except ImportError:
        return None
    if not path.is_file():
        return None
    key = str(path.resolve())
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return None
    with _LOCK:
        cached = _MODELS.get(key)
        if cached is not None and cached["mtime"] == mtime:
            return cached["model"]

    z = None
    try:
        z = np.load(path, allow_pickle=False)
        version = int(z["version"]) if "version" in z else 1
        tags = [str(t) for t in z["tags"].tolist()]
        tag2idx = {_norm(t): i for i, t in enumerate(tags)}
        emb = (z["emb_q"].astype(np.float32) * z["emb_scale"].astype(np.float32)).copy()

        if version >= 2:
            n_layers = int(z["n_layers"])
            heads = int(z["heads"])
            ffn = int(z["ffn"])
            layers = []
            for li in range(n_layers):
                qkv = np.asfortranarray((z[f"l{li}_qkv_q"].astype(np.float32) * z[f"l{li}_qkv_s"].astype(np.float32)).T)
                proj = (z[f"l{li}_proj_q"].astype(np.float32) * z[f"l{li}_proj_s"].astype(np.float32)).T.copy()
                w12 = np.asfortranarray((z[f"l{li}_w12_q"].astype(np.float32) * z[f"l{li}_w12_s"].astype(np.float32)).T)
                w3 = np.asfortranarray((z[f"l{li}_w3_q"].astype(np.float32) * z[f"l{li}_w3_s"].astype(np.float32)).T)
                layers.append(
                    (
                        z[f"l{li}_ln1_w"].astype(np.float32),
                        z[f"l{li}_ln1_b"].astype(np.float32),
                        qkv,
                        proj,
                        z[f"l{li}_ln2_w"].astype(np.float32),
                        z[f"l{li}_ln2_b"].astype(np.float32),
                        w12,
                        w3,
                    )
                )
            model: dict[str, Any] = {
                "version": version,
                "tags": tags,
                "tag2idx": tag2idx,
                "emb": emb,
                "heads": heads,
                "ffn": ffn,
                "layers": layers,
                "out_ln_w": z["out_ln_w"].astype(np.float32),
                "out_ln_b": z["out_ln_b"].astype(np.float32),
                "out_bias": z["out_bias"].astype(np.float32),
                "log_prior": z["log_prior"].astype(np.float32),
            }
            if layers:
                _last_qkv = layers[-1][2]
                _d = _last_qkv.shape[0]
                model["last_q_wT"] = _last_qkv[:, :_d]
                model["last_kv_wT"] = _last_qkv[:, _d:]
            if version >= 6:
                hf_emb = z["heat_flag_emb"].astype(np.float32)            # (4, D)
                hc_raw = z["heat_cap_emb"].astype(np.float32)             # (4, D)
                hc_emb = np.concatenate([hc_raw, np.zeros((1, hc_raw.shape[1]), dtype=np.float32)], axis=0)  # +UNK=0
                model["heat_flag_emb"] = hf_emb
                lut = np.zeros((16, hf_emb.shape[1]), dtype=np.float32)
                for mask in range(1, 16):
                    for bi in range(4):
                        if mask & (1 << bi):
                            lut[mask] += hf_emb[bi]
                model["heat_flag_lut"] = lut
                model["heat_cap_emb"] = hc_emb
                if "tag_shown_heat" in z:
                    model["tag_shown_heat"] = z["tag_shown_heat"].astype(np.int8)
                if "rare_fallback_json" in z:
                    try:
                        model["rare_fallback"] = json.loads(str(z["rare_fallback_json"]))
                    except (ValueError, TypeError):
                        model["rare_fallback"] = {}
            else:
                model["heat_emb"] = z["heat_emb"].astype(np.float32)
            if version >= 3:
                tag_sec = z["tag_sec"].astype(np.int32)
                sec_indices = [np.nonzero(tag_sec == s)[0] for s in range(6)]
                model["query_embs"] = z["query_embs"].astype(np.float32)  # (6, D)
                rating_emb = z["rating_emb"].astype(np.float32)  # V5: (4 or 5, D); V6: (8, D)
                if version < 6 and len(rating_emb) == 5:  # 5、6、7：全年齡、敏感、情色各跟「未知」平均，見 _FREE_RATING_TO_ID
                    rating_emb = np.concatenate([rating_emb, (rating_emb[:3] + rating_emb[4:5]) / 2])
                model["rating_emb"] = rating_emb
                model["sec_emb"] = z["sec_emb"].astype(np.float32)        # (6, D)
                model["tag_sec"] = tag_sec
                model["sec_indices"] = sec_indices
                model["emb_by_sec"] = [emb[idxs].copy() for idxs in sec_indices]
                if version >= 4:
                    model["era_emb"] = z["era_emb"].astype(np.float32)    # (7, D)
                    model["role_emb"] = z["role_emb"].astype(np.float32)  # (2 or 3, D)
                    if "q_cond_gate" in z:
                        model["q_cond_gate"] = z["q_cond_gate"].astype(np.float32)  # V5: (6, 3/4); V6: (6, 5)
                    if "qual_emb" in z:
                        model["qual_emb"] = z["qual_emb"].astype(np.float32)  # (5, D)
                    if "era_log_prior" in z:
                        model["era_log_prior"] = z["era_log_prior"].astype(np.float32)  # (7, V)
                    if "oov_tags" in z and "oov_emb_q" in z and "oov_emb_s" in z:
                        oov_tags = [str(t) for t in z["oov_tags"].tolist()]
                        if oov_tags:
                            model["oov_tags"] = oov_tags
                            model["oov2idx"] = {_norm(t): i for i, t in enumerate(oov_tags)}
                            model["oov_emb"] = (z["oov_emb_q"].astype(np.float32) * z["oov_emb_s"].astype(np.float32)).copy()
                            if "oov_sec" in z:
                                model["oov_sec"] = z["oov_sec"].astype(np.int32)
                            else:
                                model["oov_sec"] = np.zeros(len(oov_tags), dtype=np.int32)
                    if "cal_scale_sparse" in z and "cal_scale_dense" in z:
                        model["cal_scale_sparse"] = z["cal_scale_sparse"].astype(np.float32)
                        model["cal_bias_sparse"] = z["cal_bias_sparse"].astype(np.float32)
                        if "cal_scale_mid" in z and "cal_bias_mid" in z:
                            model["cal_scale_mid"] = z["cal_scale_mid"].astype(np.float32)
                            model["cal_bias_mid"] = z["cal_bias_mid"].astype(np.float32)
                        model["cal_scale_dense"] = z["cal_scale_dense"].astype(np.float32)
                        model["cal_bias_dense"] = z["cal_bias_dense"].astype(np.float32)
                        if "cal_tier_edges" in z:
                            model["cal_tier_edges"] = z["cal_tier_edges"].astype(np.int32)
                    if version >= 7:
                        if "cal_cont_mode" in z and "cal_cont_wa" in z and "cal_cont_wb" in z and "cal_tag_group" in z:
                            model["cal_cont_mode"] = str(z["cal_cont_mode"].item() if getattr(z["cal_cont_mode"], "ndim", 0) == 0 else z["cal_cont_mode"])
                            model["cal_cont_wa"] = z["cal_cont_wa"].astype(np.float32)
                            model["cal_cont_wb"] = z["cal_cont_wb"].astype(np.float32)
                            model["cal_tag_group"] = z["cal_tag_group"].astype(np.int32)
                        if "rank_wg" in z and "rank_bg" in z and "rank_wv" in z:
                            model["rank_wg"] = z["rank_wg"].astype(np.float32)
                            model["rank_bg"] = z["rank_bg"].astype(np.float32)
                            model["rank_wv"] = z["rank_wv"].astype(np.float32)
                            model["rank_c"] = float(z["rank_c"]) if "rank_c" in z else 0.6
                            model["_rank_ev"] = (emb @ model["rank_wv"]).astype(np.float32)
                        if "pair_wu" in z and "pair_wv" in z and "pair_wg" in z and "pair_bg" in z:
                            model["pair_wu"] = z["pair_wu"].astype(np.float32)
                            model["pair_wv"] = z["pair_wv"].astype(np.float32)
                            model["pair_wg"] = z["pair_wg"].astype(np.float32)
                            model["pair_bg"] = z["pair_bg"].astype(np.float32)
            else:
                model["query_emb"] = z["query_emb"].astype(np.float32)
        else:
            n_blocks = int(z["n_blocks"])
            blocks = []
            for bi in range(n_blocks):
                blocks.append(
                    (
                        z[f"b{bi}_ln_w"].astype(np.float32),
                        z[f"b{bi}_ln_b"].astype(np.float32),
                        z[f"b{bi}_fc1_w"].astype(np.float32).T.copy(),
                        z[f"b{bi}_fc1_b"].astype(np.float32),
                        z[f"b{bi}_fc2_w"].astype(np.float32).T.copy(),
                        z[f"b{bi}_fc2_b"].astype(np.float32),
                    )
                )
            model = {
                "version": 1,
                "tags": tags,
                "tag2idx": tag2idx,
                "emb": emb,
                "heat_emb": z["heat_emb"].astype(np.float32),
                "in_ln_w": z["in_ln_w"].astype(np.float32),
                "in_ln_b": z["in_ln_b"].astype(np.float32),
                "out_ln_w": z["out_ln_w"].astype(np.float32),
                "out_ln_b": z["out_ln_b"].astype(np.float32),
                "out_bias": z["out_bias"].astype(np.float32),
                "log_prior": z["log_prior"].astype(np.float32),
                "blocks": blocks,
            }
        # 路線 1：ASL 精確數學反解校準（detached ASL gamma_neg=1.5 平衡點：logit(q) = z + gamma * log(sigmoid(z))）
        # 將膨脹 7~9 倍的原始 sigmoid 還原成真實條件機率；v1/v2 與未來 gamma_neg=0 的 v4 自動為 0。
        if "asl_gamma_neg" in z:
            model["asl_gamma_neg"] = float(z["asl_gamma_neg"])
        else:
            model["asl_gamma_neg"] = 1.5 if int(model.get("version", 1)) == 3 else 0.0
        # 僅保底極端 0 筆詞的 log_prior 避免數值下溢，另存 v4.1 有界稀有度地板（防止極冷門雜詞反殺正常場景）
        model["safe_log_prior"] = np.maximum(model["log_prior"], math.log(1e-4)).astype(np.float32)
        model["bounded_log_prior"] = np.maximum(model["log_prior"], math.log(0.0015)).astype(np.float32)
    except Exception:
        return None
    finally:
        if z is not None:
            z.close()

    with _LOCK:
        _MODELS[key] = {"mtime": mtime, "model": model}
    return model


def _ln(x, w, b):
    m = x.mean()
    v = ((x - m) ** 2).mean()
    return (x - m) / math.sqrt(float(v) + 1e-5) * w + b


def _ln2d(x, w, b):
    import numpy as np

    n = x.shape[-1]
    d = x - np.add.reduce(x, axis=-1, keepdims=True) / n
    v = np.add.reduce(d * d, axis=-1, keepdims=True) / n
    d /= np.sqrt(v + 1e-5)
    d *= w
    d += b
    return d


def _gelu(x):
    import numpy as np

    return 0.5 * x * (1.0 + np.tanh(0.7978845608028654 * (x + 0.044715 * x * x * x)))


def _run_transformer_layers(x, m: dict[str, Any], n_out: int = 0):
    import numpy as np

    S, D = x.shape
    H = m["heads"]
    HD = D // H
    inv_sqrt_hd = 1.0 / math.sqrt(HD)
    ffn = m["ffn"]
    layers = m["layers"]
    last_i = len(layers) - 1

    for li, (ln1_w, ln1_b, qkv_wT, proj_wT, ln2_w, ln2_b, w12_wT, w3_wT) in enumerate(layers):
        h = _ln2d(x, ln1_w, ln1_b)
        if li == last_i and 0 < n_out < S:
            lq, lkv = m.get("last_q_wT"), m.get("last_kv_wT")
            if lq is not None and lkv is not None and (isinstance(qkv_wT, np.ndarray) or not isinstance(lq, np.ndarray)):
                q = (h[:n_out] @ lq).reshape(n_out, H, HD).transpose(1, 0, 2)
                kv = (h @ lkv).reshape(S, 2, H, HD)
                k = kv[:, 0].transpose(1, 0, 2)
                v = kv[:, 1].transpose(1, 0, 2)
            elif isinstance(qkv_wT, np.ndarray):
                q = (h[:n_out] @ qkv_wT[:, :D]).reshape(n_out, H, HD).transpose(1, 0, 2)
                kv = (h @ qkv_wT[:, D:]).reshape(S, 2, H, HD)
                k = kv[:, 0].transpose(1, 0, 2)
                v = kv[:, 1].transpose(1, 0, 2)
            else:
                qkv = (h @ qkv_wT).reshape(S, 3, H, HD)
                q = qkv[:n_out, 0].transpose(1, 0, 2)
                k = qkv[:, 1].transpose(1, 0, 2)
                v = qkv[:, 2].transpose(1, 0, 2)
            x = x[:n_out]
            S = n_out
        else:
            qkv = (h @ qkv_wT).reshape(S, 3, H, HD)
            q = qkv[:, 0].transpose(1, 0, 2)
            k = qkv[:, 1].transpose(1, 0, 2)
            v = qkv[:, 2].transpose(1, 0, 2)
        att = np.matmul(q, k.transpose(0, 2, 1)) * inv_sqrt_hd
        att -= att.max(axis=-1, keepdims=True)
        w = np.exp(att)
        w /= w.sum(axis=-1, keepdims=True)
        out = np.matmul(w, v).transpose(1, 0, 2).reshape(S, D)
        x = x + (out @ proj_wT)

        h2 = _ln2d(x, ln2_w, ln2_b)
        gu = h2 @ w12_wT
        gate = gu[:, :ffn]
        up = gu[:, ffn:]
        s = np.clip(gate, -20.0, 20.0)
        np.negative(s, out=s)
        np.exp(s, out=s)
        s += 1.0
        np.divide(gate, s, out=s)
        s *= up
        x = x + (s @ w3_wT)
    return x


def _run_transformer_layers_batch(x, m: dict[str, Any], n_out: int = 0):
    """批次版 Transformer 前向（x shape = (B, S, D)），供單批次留一法草稿自檢使用。"""
    import numpy as np

    B, S, D = x.shape
    H = m["heads"]
    HD = D // H
    inv_sqrt_hd = 1.0 / math.sqrt(HD)
    ffn = m["ffn"]
    layers = m["layers"]
    last_i = len(layers) - 1

    for li, (ln1_w, ln1_b, qkv_wT, proj_wT, ln2_w, ln2_b, w12_wT, w3_wT) in enumerate(layers):
        h = _ln2d(x, ln1_w, ln1_b)
        if li == last_i and 0 < n_out < S:
            lq, lkv = m.get("last_q_wT"), m.get("last_kv_wT")
            if lq is not None and lkv is not None and (isinstance(qkv_wT, np.ndarray) or not isinstance(lq, np.ndarray)):
                q = (h[:, :n_out, :].reshape(B * n_out, D) @ lq).reshape(B, n_out, H, HD).transpose(0, 2, 1, 3)
                kv = (h.reshape(B * S, D) @ lkv).reshape(B, S, 2, H, HD)
                k = kv[:, :, 0].transpose(0, 2, 1, 3)
                v = kv[:, :, 1].transpose(0, 2, 1, 3)
            elif isinstance(qkv_wT, np.ndarray):
                q = (h[:, :n_out, :].reshape(B * n_out, D) @ qkv_wT[:, :D]).reshape(B, n_out, H, HD).transpose(0, 2, 1, 3)
                kv = (h.reshape(B * S, D) @ qkv_wT[:, D:]).reshape(B, S, 2, H, HD)
                k = kv[:, :, 0].transpose(0, 2, 1, 3)
                v = kv[:, :, 1].transpose(0, 2, 1, 3)
            else:
                qkv = (h.reshape(B * S, D) @ qkv_wT).reshape(B, S, 3, H, HD)
                q = qkv[:, :n_out, 0].transpose(0, 2, 1, 3)
                k = qkv[:, :, 1].transpose(0, 2, 1, 3)
                v = qkv[:, :, 2].transpose(0, 2, 1, 3)
            x = x[:, :n_out, :]
            S = n_out
        else:
            qkv = (h.reshape(B * S, D) @ qkv_wT).reshape(B, S, 3, H, HD)
            q = qkv[:, :, 0].transpose(0, 2, 1, 3)
            k = qkv[:, :, 1].transpose(0, 2, 1, 3)
            v = qkv[:, :, 2].transpose(0, 2, 1, 3)
        att = np.matmul(q, k.transpose(0, 1, 3, 2)) * inv_sqrt_hd
        att -= att.max(axis=-1, keepdims=True)
        w = np.exp(att)
        w /= w.sum(axis=-1, keepdims=True)
        out = np.matmul(w, v).transpose(0, 2, 1, 3).reshape(B * S, D)
        x = x + (out @ proj_wT).reshape(B, S, D)

        h2 = _ln2d(x, ln2_w, ln2_b)
        gu = h2.reshape(B * S, D) @ w12_wT
        gate = gu[:, :ffn]
        up = gu[:, ffn:]
        s = np.clip(gate, -20.0, 20.0)
        np.negative(s, out=s)
        np.exp(s, out=s)
        s += 1.0
        np.divide(gate, s, out=s)
        s *= up
        x = x + (s @ w3_wT).reshape(B, S, D)
    return x


def _forward_v2(m: dict[str, Any], in_idxs: list[int], req_heat: int):
    import numpy as np

    cls = (m["query_emb"] + m["heat_emb"][req_heat])[None, :]
    if in_idxs:
        x = np.concatenate([cls, m["emb"][in_idxs[:80]]], axis=0)
    else:
        x = cls
    x = _run_transformer_layers(x, m, n_out=1)
    cls_out = _ln(x[0], m["out_ln_w"], m["out_ln_b"])
    return m["emb"] @ cls_out + m["out_bias"]


def _forward_v3(m: dict[str, Any], in_idxs: list[int], req_heat: int, req_rating: int):
    """Multi-Query Section-Specialist Set-Transformer:
    6 個查詢槽位 [Q_GLOBAL, Q_SUBJECT, Q_FEATURE, Q_CLOTHING, Q_POSE, Q_ENV]，
    各自輸出對應花色的專屬 512 維向量，零額外輸出算力而獲得 6 倍表達頻寬。
    """
    import numpy as np

    cond = m["heat_emb"][req_heat] + m["rating_emb"][req_rating]
    queries = m["query_embs"] + cond[None, :]  # (6, D)
    if in_idxs:
        use = in_idxs[:80]
        tok_e = m["emb"][use] + m["sec_emb"][m["tag_sec"][use]]
        x = np.concatenate([queries, tok_e], axis=0)
    else:
        x = queries
    x = _run_transformer_layers(x, m, n_out=6)

    q_global = x[0]
    # 花色 0..4 各自加上 q_global 形成專屬輸出向量；花色 5 (quality) 用 q_global
    sec_h = np.empty((6, q_global.shape[0]), dtype=np.float32)
    for s in range(5):
        sec_h[s] = _ln(q_global + x[s + 1], m["out_ln_w"], m["out_ln_b"])
    sec_h[5] = _ln(q_global, m["out_ln_w"], m["out_ln_b"])
    _THREAD_STATE.last_h = sec_h[5]

    logits = m["out_bias"].copy()
    for s in range(6):
        idxs = m["sec_indices"][s]
        if len(idxs):
            logits[idxs] += m["emb_by_sec"][s] @ sec_h[s]
    return logits


def _resolve_v6_heat(
    heat_l: str,
    rating_l: str,
    max_heat_allowed: int,
    rare_fallback: dict[str, str] | None = None,
    *,
    heat_flags: list[str] | tuple[str, ...] | None = None,
    heat_cap: str | None = None,
) -> tuple[int, int]:
    """將 UI／API 的尺度設定對映到 V6/V8a 的正交雙條件 (flag_mask, cap_id)。
    - flag_mask：4-bit（bit 0=activity, 1=tease, 2=flash, 3=sex）
    - cap_id：0=cap<=none, 1=cap<=activity, 2=cap<=tease, 3=cap<=flash, 4=UNK（無上限）
    """
    rating_cap = 2 if max_heat_allowed == 0 else (3 if max_heat_allowed == 1 else 4)
    flag_mask = 0
    cap_id = rating_cap

    if heat_flags is not None or heat_cap is not None:
        if heat_flags:
            for fl in heat_flags:
                bit = _V6_HEAT_FLAG_TO_ID.get(str(fl).lower())
                if bit is not None:
                    flag_mask |= 1 << bit
        if heat_cap is not None:
            cap_id = min(rating_cap, _V6_HEAT_CAP_TO_ID.get(str(heat_cap).lower(), 4))
    elif heat_l == "mixed" or (heat_l == "tease" and max_heat_allowed == 0):
        flag_mask = 0
        cap_id = rating_cap
    elif heat_l == "none":
        flag_mask = 0
        cap_id = 0
    elif heat_l in _V6_HEAT_FLAG_TO_ID:
        bit = _V6_HEAT_FLAG_TO_ID[heat_l]
        want_cap = bit + 1 if bit < 3 else 4
        if want_cap <= rating_cap:
            flag_mask = 1 << bit
            cap_id = want_cap
        else:
            flag_mask = 0
            cap_id = rating_cap

    # 若分級上限比 flag 還低，清掉超過上限的 flag（例如 general 不可送 flash/sex）
    if cap_id < 4:
        flag_mask &= (1 << cap_id) - 1

    # 稀少格安全回退表（MOCHI_SMART_FILL_V8.md §3.2）：若此單格被標為 relax_flag 或 hard_filter，放鬆 flag、保留 cap
    if rare_fallback and flag_mask and (flag_mask & (flag_mask - 1)) == 0:
        rid = _RATING_TO_ID.get(rating_l, -1)
        if 0 <= rid < 4 and rating_l not in ("free", "any", "mixed"):
            fi = flag_mask.bit_length() - 1
            fn = _V6_HEAT_FLAG_NAMES[fi]
            cn = _V6_HEAT_CAP_NAMES[cap_id]
            fb = rare_fallback.get(f"{_V6_RATING_NAMES[rid]}|flag={fn}|cap<={cn}")
            if fb in ("relax_flag", "hard_filter"):
                flag_mask = 0
    return (flag_mask, cap_id)


def _cal_weights_3tier(n_tok: int) -> tuple[float, float, float]:
    """V6 三檔平滑插值權重 (w_sparse, w_mid, w_dense)：0–3 全走 sparse、9.5 走 mid、18+ 全走 dense。"""
    n = float(n_tok)
    if n <= 3.0:
        return (1.0, 0.0, 0.0)
    if n <= 9.5:
        t = (n - 3.0) / 6.5
        return (1.0 - t, t, 0.0)
    if n < 18.0:
        t = (n - 9.5) / 8.5
        return (0.0, 1.0 - t, t)
    return (0.0, 0.0, 1.0)


def _cal_params(m: dict[str, Any], n_tok: int):
    if "cal_scale_sparse" not in m or "cal_scale_dense" not in m:
        return None
    if "cal_scale_mid" in m:
        ws, wm, wd = _cal_weights_3tier(n_tok)
        cs = m["cal_scale_sparse"] * ws + m["cal_scale_mid"] * wm + m["cal_scale_dense"] * wd
        cb = m["cal_bias_sparse"] * ws + m["cal_bias_mid"] * wm + m["cal_bias_dense"] * wd
        return cs, cb, wd + 0.5 * wm
    t_reg = min(1.0, max(0.0, (n_tok - 3.0) / 12.0))
    cs = m["cal_scale_sparse"] * (1.0 - t_reg) + m["cal_scale_dense"] * t_reg
    cb = m["cal_bias_sparse"] * (1.0 - t_reg) + m["cal_bias_dense"] * t_reg
    return cs, cb, t_reg


def _apply_cal(logits, m: dict[str, Any], n_tok: int):
    cal = _cal_params(m, n_tok)
    if cal is None:
        return logits
    cs, cb, _t_reg = cal
    return logits * cs + cb


def _apply_cal_batch(logits, m: dict[str, Any], ntoks):
    if "cal_scale_sparse" not in m or "cal_scale_dense" not in m:
        return logits
    for i, n in enumerate(ntoks):
        logits[i] = _apply_cal(logits[i], m, int(n))
    return logits


def _v4_queries(
    m: dict[str, Any],
    req_heat: int | tuple[int, int],
    req_rating: int,
    req_era: int,
    req_qual: int = 4,
):
    import numpy as np

    if m.get("version", 1) >= 6:
        if isinstance(req_heat, tuple):
            flag_mask, cap_id = req_heat
        else:
            # 舊呼叫端傳 int（0=tease, 1=flash, 2=sex, 3=UNK）的相容換算
            flag_mask, cap_id = {0: (1 << 1, 2), 1: (1 << 2, 3), 2: (1 << 3, 4)}.get(int(req_heat), (0, 4))
        hf_vec = m["heat_flag_lut"][flag_mask & 15]
        g = m["q_cond_gate"]  # (6, 5): [rating, heat_flag, heat_cap, era, qual]
        qual_emb = m["qual_emb"]
        q_id = min(max(0, int(req_qual)), len(qual_emb) - 1)
        cond = (
            m["rating_emb"][req_rating][None, :] * g[:, 0:1]
            + hf_vec[None, :] * g[:, 1:2]
            + m["heat_cap_emb"][cap_id][None, :] * g[:, 2:3]
            + m["era_emb"][req_era][None, :] * g[:, 3:4]
            + qual_emb[q_id][None, :] * g[:, 4:5]
        )
        return m["query_embs"] + cond
    g = m.get("q_cond_gate")
    qual_emb = m.get("qual_emb")
    if g is not None:
        cond = (
            m["heat_emb"][req_heat][None, :] * g[:, 0:1]
            + m["rating_emb"][req_rating][None, :] * g[:, 1:2]
            + m["era_emb"][req_era][None, :] * g[:, 2:3]
        )
        if qual_emb is not None and g.shape[1] >= 4:
            q_id = min(max(0, int(req_qual)), len(qual_emb) - 1)
            cond = cond + qual_emb[q_id][None, :] * g[:, 3:4]
        return m["query_embs"] + cond
    cond = m["heat_emb"][req_heat] + m["rating_emb"][req_rating] + m["era_emb"][req_era]
    if qual_emb is not None:
        q_id = min(max(0, int(req_qual)), len(qual_emb) - 1)
        cond = cond + qual_emb[q_id]
    return m["query_embs"] + cond[None, :]


def _v4_tokens_matrix(
    m: dict[str, Any],
    in_idxs: list[int],
    n_anchors: int,
    oov_idxs: list[int] | None = None,
):
    import numpy as np

    parts = []
    n_tok = 0
    # v5.5：永遠優先保留正式起手牌與草稿位置（上限 80），OOV 唯讀線索排在剩餘空位並對齊訓練上限（<= 8），
    # 避免長池或高密度解析線索把後段使用者自選牌截斷。
    if in_idxs:
        use = in_idxs[:_MAX_MODEL_TOKENS]
        if use:
            n_lex = len(use)
            roles = np.ones(n_lex, dtype=np.int32)
            roles[: min(n_anchors, n_lex)] = 0
            tok_e = m["emb"][use] + m["sec_emb"][m["tag_sec"][use]] + m["role_emb"][roles]
            parts.append(tok_e)
            n_tok += n_lex
    if oov_idxs and m.get("oov_emb") is not None:
        cap_oov = min(_MAX_OOV_FED, max(0, _MAX_MODEL_TOKENS - n_tok))
        oov_use = oov_idxs[:cap_oov]
        if oov_use:
            oov_e = m["oov_emb"][oov_use] + m["sec_emb"][m["oov_sec"][oov_use]] + m["role_emb"][0][None, :]
            parts.append(oov_e)
            n_tok += len(oov_use)
    return parts, n_tok


def _forward_v4(
    m: dict[str, Any],
    in_idxs: list[int],
    req_heat: int,
    req_rating: int,
    req_era: int,
    n_anchors: int,
    req_qual: int = 4,
    oov_idxs: list[int] | None = None,
):
    """v4/v5 Multi-Query Section-Specialist Set-Transformer:
    支援 era_emb (7)、role_emb (0=anchor, 1=draft)、花色條件閘門 q_cond_gate (6, 3/4)、
    熱門條件 qual_emb (5)、唯讀詞庫外輸入 oov_emb，以及雙檔位後量化階層校準。
    """
    import numpy as np

    queries = _v4_queries(m, req_heat, req_rating, req_era, req_qual)
    parts, n_tok = _v4_tokens_matrix(m, in_idxs, n_anchors, oov_idxs)
    x = np.concatenate([queries, *parts], axis=0) if parts else queries
    x = _run_transformer_layers(x, m, n_out=6)

    q_global = x[0]
    sec_h = np.empty((6, q_global.shape[0]), dtype=np.float32)
    for s in range(5):
        sec_h[s] = _ln(q_global + x[s + 1], m["out_ln_w"], m["out_ln_b"])
    sec_h[5] = _ln(q_global, m["out_ln_w"], m["out_ln_b"])
    _THREAD_STATE.last_h = sec_h[5]

    logits = m["out_bias"].copy()
    for s in range(6):
        idxs = m["sec_indices"][s]
        if len(idxs):
            logits[idxs] += m["emb_by_sec"][s] @ sec_h[s]

    cal = _cal_params(m, n_tok)
    if cal is not None:
        cs, cb, t_reg = cal
        logits = logits * cs + cb
    return logits


def _forward_v4_memo(
    m: dict[str, Any],
    in_idxs: list[int],
    req_heat: int,
    req_rating: int,
    req_era: int,
    n_anchors: int,
    req_qual: int = 4,
    oov_idxs: list[int] | None = None,
):
    """_forward_v4 加上記憶：輸入（牌序、條件、起手張數、唯讀線索）一模一樣才拿上次的結果，差一張就重算（V8 S1-D）。

    連抽時空池、起手池的前向每批都一樣。記憶掛在模型上，模型換檔就整份丟；_forward_v4 被換掉（測試替身、計次包裝）也整份丟。
    回傳的陣列唯讀，呼叫端只能讀。"""
    fwd = _forward_v4
    key = (tuple(in_idxs), req_heat, req_rating, req_era, n_anchors, req_qual, tuple(oov_idxs or ()))
    with _FWD_LOCK:
        memo = m.get("_fwd_memo")
        if memo is None or m.get("_fwd_memo_fn") is not fwd:
            memo = m["_fwd_memo"] = {}
            m["_fwd_h_memo"] = {}
            m["_fwd_memo_fn"] = fwd
        h_memo = m.setdefault("_fwd_h_memo", {})
        hit = memo.pop(key, None)
        if hit is not None:
            memo[key] = hit  # 移到最新
            h_hit = h_memo.pop(key, None)
            if h_hit is not None:
                h_memo[key] = h_hit
            _THREAD_STATE.last_h = h_hit
            return hit
    _THREAD_STATE.last_h = None
    z = fwd(m, in_idxs, req_heat, req_rating, req_era, n_anchors, req_qual, oov_idxs)
    h_last = getattr(_THREAD_STATE, "last_h", None)
    z.setflags(write=False)
    if h_last is not None:
        h_last = h_last.copy()
        h_last.setflags(write=False)
    with _FWD_LOCK:
        memo[key] = z
        if h_last is not None:
            h_memo[key] = h_last
        while len(memo) > _FWD_MEMO_SIZE:
            old_k = next(iter(memo))
            memo.pop(old_k, None)
            h_memo.pop(old_k, None)
    return z


def _v9_cont_cal_row(z, m: dict[str, Any], cur_idxs: list[int], n_anchors: int, oov_idxs: list[int] | None):
    """V9.0 零神經參數連續殘差校準（疊在 C0 之上，W=0 時與 V8a 逐位元相同）。
    三邊一致契約：計數照截斷上限（詞庫 <=80、OOV <=min(8, 80-n_lex)），M_0 用 C0 後未壓制 logits 扣掉輸入詞以 float64 累加。
    """
    mode = m.get("cal_cont_mode")
    if mode not in ("c1", "c2"):
        return z
    wa = m.get("cal_cont_wa")
    wb = m.get("cal_cont_wb")
    grp = m.get("cal_tag_group")
    if wa is None or wb is None or grp is None:
        return z
    import numpy as np

    n_lex = min(len(cur_idxs), _MAX_MODEL_TOKENS)
    n_anc = min(max(0, int(n_anchors)), n_lex)
    n_draft = n_lex - n_anc
    n_oov = min(_MAX_OOV_FED, max(0, _MAX_MODEL_TOKENS - n_lex), len(oov_idxs or ()))
    if mode == "c2" and wa.shape[1] >= 5:
        zf = np.asarray(z, dtype=np.float32)
        p0 = 1.0 / (1.0 + np.exp(-np.clip(zf, -20.0, 20.0)))
        m0 = float(p0.sum(dtype=np.float64))
        if n_lex:
            seen_u = {int(i) for i in cur_idxs[:n_lex] if 0 <= int(i) < len(p0)}
            if seen_u:
                m0 -= float(p0[list(seen_u)].sum(dtype=np.float64))
        s = np.array([1.0, math.log1p(n_anc), math.log1p(n_draft), math.log1p(n_oov), math.log1p(max(0.0, m0))], dtype=np.float32)
    else:
        s = np.array([1.0, math.log1p(n_anc), math.log1p(n_draft), math.log1p(n_oov)], dtype=np.float32)
    scale_g = np.exp(np.clip(wa[:, : len(s)] @ s, -0.6, 0.6)).astype(np.float32)
    bias_g = (wb[:, : len(s)] @ s).astype(np.float32)
    return z * scale_g[grp] + bias_g[grp]


def _v9_rank_delta(m: dict[str, Any], h_norm, cand_idxs=None, scale: float = 1.0):
    """V9.1 Salience Rank Residual（僅供 scores 空間使用，絕不改寫 probs/logits）。"""
    import numpy as np

    wg = m.get("rank_wg")
    if wg is None or h_norm is None or scale == 0.0:
        return None
    g = np.tanh(h_norm @ wg + m["rank_bg"])
    inv_sr = 1.0 / math.sqrt(float(g.shape[0]))
    if cand_idxs is not None:
        v = m["emb"][cand_idxs] @ m["rank_wv"]
    else:
        ev = m.get("_rank_ev")
        v = ev if ev is not None else (m["emb"] @ m["rank_wv"])
    return (float(m.get("rank_c", 0.6)) * float(scale)) * np.tanh((v @ g) * inv_sr).astype(np.float32)


def _v9_pair_delta(m: dict[str, Any], h_norm, i_idx: int, cand_idxs):
    """V9.2 有向 Rank-32 Pair Compatibility 位移預測（僅用於 raw logits 空間近似）。"""
    import numpy as np

    wg = m.get("pair_wg")
    if wg is None or h_norm is None:
        return None
    g = np.tanh(h_norm @ wg + m["pair_bg"])
    u_i = m["emb"][i_idx] @ m["pair_wu"]
    v_j = m["emb"][cand_idxs] @ m["pair_wv"]
    return (3.0 * np.tanh((v_j @ (u_i * g)) / (3.0 * math.sqrt(float(g.shape[0]))))).astype(np.float32)


def _forward_v4_batch(
    m: dict[str, Any],
    seq_idxs_list: list[list[int]],
    req_heat: int,
    req_rating: int,
    req_era: int,
    n_anchors: int,
    req_qual: int = 4,
    oov_idxs: list[int] | None = None,
):
    """等長批次前向（seq_idxs_list 各列等長），供單批次 Top-3 留一法草稿自檢。"""
    import numpy as np

    B = len(seq_idxs_list)
    if B == 0:
        return np.empty((0, len(m["out_bias"])), dtype=np.float32)
    queries = _v4_queries(m, req_heat, req_rating, req_era, req_qual)
    rows = []
    n_tok = 0
    for seq in seq_idxs_list:
        parts, n_tok = _v4_tokens_matrix(m, seq, n_anchors, oov_idxs)
        rows.append(np.concatenate([queries, *parts], axis=0) if parts else queries)
    x = np.stack(rows, axis=0)  # (B, S, D)
    x = _run_transformer_layers_batch(x, m, n_out=6)

    q_global = x[:, 0, :]  # (B, D)
    D = q_global.shape[1]
    V = len(m["out_bias"])
    logits = np.broadcast_to(m["out_bias"][None, :], (B, V)).copy()
    for s in range(6):
        idxs = m["sec_indices"][s]
        if not len(idxs):
            continue
        raw_h = q_global if s == 5 else (q_global + x[:, s + 1, :])
        sec_h = _ln2d(raw_h, m["out_ln_w"], m["out_ln_b"])  # (B, D)
        logits[:, idxs] += sec_h @ m["emb_by_sec"][s].T

    if "cal_scale_sparse" in m and "cal_scale_dense" in m:
        if "cal_scale_mid" in m:
            ws, wm, wd = _cal_weights_3tier(n_tok)
            cs = m["cal_scale_sparse"] * ws + m["cal_scale_mid"] * wm + m["cal_scale_dense"] * wd
            cb = m["cal_bias_sparse"] * ws + m["cal_bias_mid"] * wm + m["cal_bias_dense"] * wd
        else:
            t_reg = min(1.0, max(0.0, (n_tok - 3.0) / 12.0))
            cs = m["cal_scale_sparse"] * (1.0 - t_reg) + m["cal_scale_dense"] * t_reg
            cb = m["cal_bias_sparse"] * (1.0 - t_reg) + m["cal_bias_dense"] * t_reg
        logits = logits * cs[None, :] + cb[None, :]
    return logits


def status(model_path: Path = MODEL_PATH, darkroom_path: Path = DARKROOM_MODEL_PATH) -> dict[str, Any]:
    m = _load_model(model_path)
    return {
        "available": m is not None,
        "version": int(m.get("version", 1)) if m else 0,
        "vocab": len(m["tags"]) if m else 0,
        "oovVocab": len(m.get("oov_tags") or ()) if m else 0,
        "layers": len(m.get("layers") or ()) if m else 0,
        "hasQualityCond": bool(m and m.get("qual_emb") is not None),
        "hasDarkroom": darkroom_path.is_file(),
    }


def _v8_min_p(pool_cands: list, step_i: int, temp_mul: float):
    """V8 兩段式 min-p 校準解碼（S1-Best 勝出參數：前 4 步寬探索、第 5 步起穩收斂）。
    權重 exp((score - max) / T) 低於 min_p 倍最高權重即截斷，至少留 1 張。"""
    import numpy as np

    early = step_i < 4
    temp = (1.0 * temp_mul) if early else (0.65 * min(1.15, temp_mul))
    sc = np.asarray([r[0] for r in pool_cands], dtype=np.float64)
    order = np.argsort(-sc, kind="stable")
    w = np.exp(np.clip((sc[order] - sc[order[0]]) / temp, -20.0, 0.0))
    top_k = max(1, int((w >= (0.06 if early else 0.18)).sum()))
    return [pool_cands[int(j)] for j in order], top_k, temp


def complete_level(pool_tags: list[str], need: list[str] | None = None, **kw) -> dict[str, Any]:
    """跟 complete() 一樣，但保證補進一張 need 裡的牌（使用者選定的尺度），放在最前面。

    模型收到尺度後，那一級的牌加起來的機率確實會變高，但分散在一兩百張牌上（走光最高的一張只有 10%），
    一張一張比永遠輸給微笑、看向觀眾，連抽時一半以上的圖一張都沒有（2026-12-22 實測 30 張只有 16 張）。
    先照模型的機率從那一級抽一張。只有開啟連鎖推理時，才把這張放進池裡推下一張。
    沒給 need、只補別的花色、或一張都放不進去時，就是原本的 complete()。
    """
    want = {_norm(t) for t in need or [] if isinstance(t, str)}
    if not want or str(kw.get("section") or "all").lower() not in ("all", "pose") or want & {_norm(t) for t in pool_tags or []}:
        return complete(pool_tags, **kw)
    limit = max(1, int(kw.get("limit") or 12))
    fill = {**kw, "level_fill": True}  # 只調整批補牌的排序，第一張照舊
    # 性愛牌的機率很集中，V7 也專門調過主動作：照原本的補，真的漏了才走下面。
    plain = None
    cfg = kw.get("plan")
    sex = str(kw.get("heat") or "").lower() == "sex"
    # 連抽時性愛也先抽首張再補；整批先補的話，開場兩張幾乎都是同一兩種動作。
    # turns 只看 scene_history：hand_history（V7.3）不影響走哪條路，只在 complete() 裡照常扣分。
    dark = kw.get("darkroom_path", DARKROOM_MODEL_PATH)
    path = dark if kw.get("style") == "darkroom" and dark.is_file() else kw.get("model_path", MODEL_PATH)
    mod_ver = (_load_model(path) or {}).get("version", 1)
    is_v6 = mod_ver >= 6
    turns = (cfg is not None and str(kw.get("section") or "all").lower() == "all" and kw.get("chain") and kw.get("reroll") and int(kw.get("seed") or 0) > 0
             and cfg.turn_for(kw.get("rating") or "explicit", kw.get("scene_history"), v8=is_v6) is not None)
    if sex and turns:
        own = {_norm(t) for t in kw.get("focus_tags") or pool_tags or [] if isinstance(t, str)}
        meta = _load_lex_meta(kw.get("lex_path", LEXICON_PATH))
        turns = not cfg.keep_scene(own, meta["by_tag"], kw.get("rating", "explicit"), kw.get("mode"), kw.get("style"), v8=is_v6)
    if sex and turns:
        turns = mod_ver >= 4
    if sex and not turns:
        plain = complete(pool_tags, **fill)
        hit = next((i for i, it in enumerate(plain["items"]) if _norm(it["tag"]) in want), None)
        if hit is not None:
            plain["items"].insert(0, plain["items"].pop(hit))  # 網頁只拿前幾張，別被切掉
            return plain
    first = complete(pool_tags, **{**kw, "only": want, "plan_log": None})
    if not first["items"]:
        return plain if plain is not None else complete(pool_tags, **(fill if turns and sex else kw))
    head = first["items"][0]
    if limit == 1:
        return first
    if kw.get("chain"):
        tc = kw.get("target_count")
        extra_tc = {"target_count": max(1, int(tc) - 1)} if tc is not None else {}
        res = complete([*(pool_tags or []), head["tag"]], **{**fill, "limit": limit - 1, "theme_tags": pool_tags, **extra_tc})
        res["items"] = [head, *res["items"]]
    else:
        # 關閉連鎖推理時每張建議各自獨立：其他牌照原本的池算，不能被第一張擋掉或改順序。
        res = plain if plain is not None else complete(pool_tags, **kw)
        rest = [it for it in res["items"] if _norm(it["tag"]) != _norm(head["tag"])]
        res["items"] = [head, *rest][:min(limit, 60)]  # 60 是 complete() 自己的上限
    for step, item in enumerate(res["items"], 1):
        if "step" in item:
            item["step"] = step
    res["ms"] = round(res["ms"] + first["ms"], 2)
    return res


def complete(
    pool_tags: list[str],
    *,
    heat: str = "tease",
    heat_flags: list[str] | tuple[str, ...] | None = None,
    heat_cap: str | None = None,
    rating: str = "explicit",
    era: str = "mixed",
    quality: str = "neutral",
    section: str = "all",
    mode: str = "balanced",
    limit: int = 12,
    include_characters: bool = False,
    exclude: list[str] | None = None,
    avoid: list[str] | None = None,
    style: str = "base",
    chain: bool = False,
    refine: bool = True,
    seed: int = 0,
    temperature: float = 1.0,
    keep_mutex: bool = False,
    companions: bool = True,
    era_mix: bool = False,
    reroll: bool = False,
    reroll_guard: bool = True,
    scene_history: list[list[str]] | None = None,
    hand_history: list[list[str]] | None = None,
    picked_rating: str | None = None,
    picked_full: bool = False,
    focus_tags: list[str] | None = None,
    only: set[str] | None = None,
    level_fill: bool = False,
    theme_tags: list[str] | None = None,
    plan: "scene_plan.Config | None" = None,
    plan_log: dict | None = None,
    target_count: int | None = None,
    v8_decode: bool = True,
    v85_short: bool = True,
    v85_retain: bool = True,
    v85_pair_mem: bool = True,
    v9_cont_cal: bool = True,
    v9_rank: bool = True,
    v9_rank_scale: float = 1.0,
    v9_rank_full: bool = True,
    model_path: Path = MODEL_PATH,
    darkroom_path: Path = DARKROOM_MODEL_PATH,
    lex_path: Path = LEXICON_PATH,
) -> dict[str, Any]:
    """根據目前池中標籤，以純 NumPy 前向推論回傳最合拍的補牌建議。
    - chain=True：連鎖推理 ＋ 語意去重（父子詞/同小類/高 cosine 降權）＋ 跨花色均衡。
    - seed > 0：啟用輕量溫度抽樣（「換一批 ↻」），每次裂變出不同且連貫的新劇本。
    - reroll=True：chain 且 seed > 0、有 avoid（新到舊）時使用 V6.5。
      scene_history 是最近 30 批的牌序（新到舊；V7.1 以前的算法只看前 12 批），focus_tags 標示引擎抽牌前使用者指定的主題。
    - hand_history：避開重複（V7.3）的整手牌記憶，最近 100 批（新到舊，每批看前 50 張），跟 scene_history 各自獨立。
      None、空的、或沒有一張算得上的，輸出跟沒給一樣。引擎先（focus_tags 不是 None，空的也算）一樣用，只看 AI 補的牌。
    - picked_rating：rating 是 free（不限制）時，使用者另外選的分級（general／sensitive／explicit）。只當模型的氛圍條件，
      不擋牌，補牌規則也照 free 那一套；沒給、或 rating 不是 free，輸出跟以前一樣。
    - reroll_guard=False：保留換批記憶，一般候選改用排序扣分（「AI 先」只補幾張時，V6.5 本來就不檢查）。
    - plan=scene_plan.Config()：chain 時改用 V7（先比較幾種整體畫面再補牌）；None 就是 V6.5。
      只影響排序，能不能補仍由 _valid_info 決定。plan_log 給測試看選了哪個構想。
    - only：只從這些牌裡照模型的機率抽一張（seed 0 取最高的），給 complete_level() 用。
    - level_fill：complete_level() 的整批補牌，套用 plan.by_level 的排序倍率；AI 先（reroll_guard=False）不套。
    - theme_tags：指定尺度的第一張放進池裡之前，使用者原本的牌；只用來算 plan.own_theme 的加分。
    """
    try:
        import numpy as np
        import scene_plan  # 它一載入就要 numpy；放這裡，沒裝 numpy 時伺服器照樣開得起來
    except ModuleNotFoundError as err:
        if err.name != "numpy":
            raise
        np = None

    t0 = time.monotonic()
    use_path = darkroom_path if (style == "darkroom" and darkroom_path.is_file()) else model_path
    m = _load_model(use_path) if np is not None else None
    if m is None:
        return {
            "ok": True,
            "available": False,
            # 缺 NumPy 跟缺模型檔是兩回事：網頁照這個說「正在準備」，不要叫人去跑訓練腳本。
            **({"reason": "numpy"} if np is None else {}),
            "hasDarkroom": darkroom_path.is_file(),
            "hasQualityCond": False,
            "oovUsed": 0,
            "oovMatched": 0,
            "oovTags": [],
            "style": "base",
            "chain": bool(chain),
            "ms": 0.0,
            "items": [],
        }

    meta = _load_lex_meta(lex_path)
    by_tag = meta["by_tag"]
    banned = meta["banned"]
    bg_tags = meta.get("bg_tags", frozenset())
    bg_clash = meta.get("bg_clash", frozenset())
    unseen = meta.get("unseen", ())
    tag2idx = m["tag2idx"]

    norm_pool = [_norm(t) for t in (pool_tags or []) if _norm(t)]
    pool_set = set(norm_pool)
    user_excl_only = ({_norm(t) for t in (exclude or []) if _norm(t)} - pool_set) | banned
    rating_l = str(rating or "explicit").lower()
    if _RATING_TO_ID.get(rating_l, 3) < 3:
        user_excl_only |= _EXPLICIT_ONLY_TAGS - pool_set
    if _RATING_TO_ID.get(rating_l, 3) == 0:
        user_excl_only |= {"seikan hikou"} - pool_set
    excl_set = user_excl_only | pool_set
    avoid_set = {_norm(t) for t in (avoid or []) if _norm(t)} - pool_set
    avoid_main_words: list[tuple[set[str], str]] = []
    for at in avoid_set:
        ai = by_tag.get(at)
        if ai and ai["mutex"] in _MAIN_AVOID_MUTEX and ai["words"]:
            avoid_main_words.append((ai["words"], ai["mutex"]))

    init_lex_pool: set[str] = set()
    implied_set: set[str] = set()
    in_idxs: list[int] = []
    seen_in: set[int] = set()
    oov_idxs: list[int] = []
    seen_oov: set[int] = set()
    oov2idx = m.get("oov2idx") or {}
    max_pool_heat = 0
    pool_sec_cnt: Counter[str] = Counter()
    pool_has_nude = False
    pool_has_garment = False

    def _is_nude_clothing(info: dict[str, Any]) -> bool:
        return info["section"] == "clothing" and info["layer"] == "skin"

    def _is_garment_clothing(info: dict[str, Any]) -> bool:
        return info["section"] == "clothing" and info["layer"] in ("garment", "underwear")

    for nt in norm_pool:
        if nt in banned:
            continue
        idx = tag2idx.get(nt)
        if idx is not None:
            if idx not in seen_in:
                seen_in.add(idx)
                in_idxs.append(idx)
        else:
            oidx = oov2idx.get(nt)
            if oidx is not None and oidx not in seen_oov and len(oov_idxs) < 24:
                seen_oov.add(oidx)
                oov_idxs.append(oidx)
        info = by_tag.get(nt)
        if info:
            init_lex_pool.add(nt)
            for imp in info["implies"]:
                implied_set.add(imp)
            if info["heat_lv"] > max_pool_heat:
                max_pool_heat = info["heat_lv"]
            if info["section"]:
                pool_sec_cnt[info["section"]] += 1
            if _is_nude_clothing(info):
                pool_has_nude = True
            elif _is_garment_clothing(info):
                pool_has_garment = True

    # v5.5：以與 engine.js applyPin() 相同的附帶展開初始化詞庫池，絕不移除使用者原本的牌，
    # 即使起手池同時含兩張同格牌（如 cafe + window），各自不與池衝突的附帶（indoors）仍會正確展開。
    if companions and init_lex_pool:
        for nt in list(init_lex_pool):
            info = by_tag.get(nt)
            if not info:
                continue
            cand_comps: list[str] = list(info["bind"])
            root_mx = info["mutex"]
            for dep in _imply_chain(meta, nt):
                if _keep_place_side(nt, dep, init_lex_pool):
                    continue
                dep_info = by_tag.get(dep)
                if dep_info and root_mx and dep_info["mutex"] == root_mx and not _parent_child(by_tag, nt, dep):
                    continue
                if not keep_mutex and _yields_to_pinned_kin(meta, nt, dep, init_lex_pool):
                    continue
                cand_comps.append(dep)
            for comp in cand_comps:
                if comp in init_lex_pool or comp in banned:
                    continue
                sim_c = _sim_apply_pin(meta, init_lex_pool, comp, keep_mutex=keep_mutex, companions=False, era_mix=era_mix)
                if init_lex_pool.issubset(sim_c):
                    init_lex_pool.add(comp)
                    ci = by_tag.get(comp)
                    if ci:
                        for imp in ci["implies"]:
                            implied_set.add(imp)
                        if _is_nude_clothing(ci):
                            pool_has_nude = True
                        elif _is_garment_clothing(ci):
                            pool_has_garment = True
        excl_set = excl_set | init_lex_pool

    is_v6 = m.get("version", 1) >= 6
    if rating_l in ("free", "any", "mixed"):
        # 自由尺度（不限制分級）：允許全部尺度牌，並改用 UNKNOWN_RATING (4) 交給池中骨架牌自然決定，
        # 避免把「一男一女在咖啡廳」等日常題硬逼成 100% R-18。
        max_heat_allowed = 2
        req_rating = 4 if (m.get("rating_emb") is not None and m["rating_emb"].shape[0] >= 5) else 3
        if req_rating == 4 and picked_rating:
            pr = str(picked_rating).lower()
            if is_v6:
                cand = _RATING_TO_ID.get(pr, 4) if picked_full else _V6_CAP_RATING_TO_ID.get(pr, 4)
            elif picked_full:
                cand = _RATING_TO_ID.get(pr, 4)
            elif m["rating_emb"].shape[0] >= 7:
                cand = _FREE_RATING_TO_ID.get(pr, 4)
            else:
                cand = 4
            if cand < m["rating_emb"].shape[0]:
                req_rating = cand
    else:
        req_rating = _RATING_TO_ID.get(rating_l, 3)
        if rating_l in ("general", "safe", "sfw"):
            max_heat_allowed = 0
        elif rating_l in ("sensitive", "questionable", "nsfw"):
            max_heat_allowed = 1
        else:
            max_heat_allowed = 2

    heat_l = str(heat or "tease").lower()
    if is_v6:
        req_heat: int | tuple[int, int] = _resolve_v6_heat(
            heat_l, rating_l, max_heat_allowed, m.get("rare_fallback"),
            heat_flags=heat_flags, heat_cap=heat_cap,
        )
    else:
        req_heat = _HEAT_TO_ID.get(heat_l, 0)
        if heat_l == "mixed":
            # v4.5/v5 具備獨立 UNKNOWN_HEAT (idx 3) 嵌入：
            # 在 explicit / sensitive 混合尺度下不再硬轉成 heat=1 (flash)，
            # 避免送出「rating=explicit + heat=flash（無 sex）」的矛盾條件而狂抽抓胸／亂摸；
            # 改用 UNKNOWN_HEAT 交給 rating 與池中骨架牌自然決定（max_heat_allowed 護欄仍嚴格生效）。
            if max_heat_allowed == 0:
                req_heat = 0
            elif m["heat_emb"].shape[0] >= 4:
                req_heat = 3
            else:
                req_heat = min(max_heat_allowed, max(max_pool_heat, 2 if max_heat_allowed >= 2 else 1))
        else:
            req_heat = min(max_heat_allowed, req_heat)

    era_l = str(era or "mixed").lower()
    req_era = _ERA_TO_ID.get(era_l, 0)
    qual_l = str(quality or "neutral").lower()
    req_qual = _QUAL_TO_ID.get(qual_l, 4)
    n_anchors_init = len(in_idxs)
    tags_list = m["tags"]
    st = _tag_static(m, by_tag)
    norm_tags = st["norm"]  # tags_list 逐張 _norm 過，唯讀

    # v4.5 模型具備每花色可學條件閘門（q_cond_gate）＋訓練期 Condition Dropout，單次前向即可自然解耦
    # 時代服飾／場景與尺度姿勢，不再需要額外 7ms 的 z_hist_clean 雙重前向或手動服裝硬加權。
    # 舊版 v4 模型（無 q_cond_gate）仍保留 z_hist_clean 因子化融合（並拿掉過度偏態的 +0.65/+0.40 硬加權）。
    has_cond_gates = m.get("q_cond_gate") is not None
    hist_era_clo_mask = None
    hist_era_env_mask = None
    z_hist_clean = None
    suppressed_motifs = era_policy.suppressed_motif_tags(era_l, pool_set)
    suppressed_mask = None
    if suppressed_motifs:
        suppressed_mask = np.fromiter(
            (t in suppressed_motifs for t in norm_tags),
            dtype=np.bool_,
            count=len(tags_list),
        )
    gamma = float(m.get("asl_gamma_neg", 0.0))

    def _calibrate_asl(z_arr):
        if gamma <= 0.0:
            return z_arr
        p_raw = 1.0 / (1.0 + np.exp(-np.clip(z_arr, -20.0, 20.0)))
        return z_arr + gamma * np.log(np.maximum(p_raw, 1e-9))

    if req_era >= 2 and not has_cond_gates:
        hist_era_clo_mask = np.fromiter(
            (by_tag.get(_norm(t), {}).get("section") == "clothing" for t in tags_list),
            dtype=np.bool_,
            count=len(tags_list),
        )
        hist_era_env_mask = np.fromiter(
            (by_tag.get(_norm(t), {}).get("section") == "env" for t in tags_list),
            dtype=np.bool_,
            count=len(tags_list),
        )
        if m.get("version", 1) in (4, 5) and req_heat > 0:
            z_hist_clean = _calibrate_asl(_forward_v4(m, in_idxs, 0, 0, req_era, n_anchors_init, req_qual, oov_idxs))

    # v4.1 有界條件先驗：若有分時代平滑先驗（era_log_prior），在歷史時代用 0.45 全局 + 0.55 分時代平滑插值
    era_lp_table = m.get("era_log_prior")
    if era_lp_table is not None and req_era >= 2 and req_era < len(era_lp_table):
        lp_for_score = np.maximum(
            0.45 * m["log_prior"] + 0.55 * era_lp_table[req_era],
            math.log(0.0015),
        ).astype(np.float32)
    else:
        lp_for_score = m["bounded_log_prior"]

    def _score_probs(probs_arr, alpha_val: float):
        # 信心門控稀有度加權：極低機率（0.3%）雜詞只拿極少稀有加分，中高機率詞保留完整語境區分力
        r_gate = probs_arr / (probs_arr + 0.015)
        return np.log(np.clip(probs_arr, 1e-7, 1.0)) - (alpha_val * r_gate) * lp_for_score

    def _run_logits(cur_idxs: list[int]):
        ver = m.get("version", 1)
        if ver >= 4:
            z = _forward_v4_memo(m, cur_idxs, req_heat, req_rating, req_era, n_anchors_init, req_qual, oov_idxs)
            if v9_cont_cal and ver >= 7:
                z = _v9_cont_cal_row(z, m, cur_idxs, n_anchors_init, oov_idxs)
        elif ver == 3:
            _THREAD_STATE.last_h = None
            z = _forward_v3(m, cur_idxs, req_heat, req_rating)
        elif ver == 2:
            _THREAD_STATE.last_h = None
            z = _forward_v2(m, cur_idxs, req_heat)
        else:
            _THREAD_STATE.last_h = None
            if cur_idxs:
                x = m["emb"][cur_idxs].sum(axis=0) / math.sqrt(len(cur_idxs)) + m["heat_emb"][req_heat]
            else:
                x = m["heat_emb"][req_heat].copy()
            x = _ln(x, m["in_ln_w"], m["in_ln_b"])
            for lw, lb, w1, b1, w2, b2 in m["blocks"]:
                h = _gelu(_ln(x, lw, lb) @ w1 + b1)
                x = x + (h @ w2 + b2)
            x = _ln(x, m["out_ln_w"], m["out_ln_b"])
            z = m["emb"] @ x + m["out_bias"]
        z = _calibrate_asl(z)
        if z_hist_clean is not None:
            z = z.copy()
            z[hist_era_clo_mask] = 0.45 * z[hist_era_clo_mask] + 0.55 * z_hist_clean[hist_era_clo_mask]
            z[hist_era_env_mask] = 0.65 * z[hist_era_env_mask] + 0.35 * z_hist_clean[hist_era_env_mask]
        if suppressed_mask is not None:
            z = z.copy()
            z[suppressed_mask] = -1e9
        return z

    mode_l = mode if mode in _MODE_ALPHA else "balanced"
    floor = _MODE_FLOOR[mode_l]
    sec_filter = str(section or "all").lower()
    sec_mask = None
    if sec_filter != "all":
        sec_mask = _sec_mask(st, sec_filter)

    items = []
    seed_i = int(seed or 0)
    planned = (plan is not None and chain and sec_filter == "all"
               and m.get("version", 1) >= 4 and plan.covers(rating_l, v8=is_v6))
    opening_batch = planned and plan.first and seed_i <= 0 and bool(norm_pool)
    if opening_batch:
        seed_i = scene_plan.stable_seed(norm_pool)
    rng = np.random.default_rng(seed_i) if seed_i > 0 else None
    temp_mul = max(0.3, min(2.0, float(temperature or 1.0)))
    if opening_batch:
        temp_mul *= plan.calm

    # 連抽避重（V7.2）：沒有最近幾批的記錄、或不是連抽，就是 None，照 V7.1。
    turn = (plan.turn_for(rating_l, scene_history, v8=is_v6)
            if planned and reroll and seed_i > 0 and rng is not None and not opening_batch else None)
    if turn is not None:
        own = {_norm(t) for t in (focus_tags or (norm_pool if theme_tags is None else theme_tags)) if isinstance(t, str)}
        if plan.keep_scene(own, by_tag, rating_l, mode_l, style, v8=is_v6):
            turn = None
    turn_hands = [[_norm(t) for t in b if isinstance(t, str)] for b in scene_history[:scene_plan.SPAN] if isinstance(b, list)] if turn is not None else []
    turn_dark = turn is not None and style == "darkroom" and use_path == darkroom_path

    # 避開重複（V7.3）：整手牌記憶另外傳，不靠 scene_history。指定場景的複合主題照舊不用。
    # hand_pins：使用者自己的牌。引擎先只看 focus_tags（沒放牌就是空的），引擎抽到的場景不算他指定的。
    hand_turn = None
    hand_rows: list[list[str]] = []
    hand_pins = [t for t in (focus_tags if focus_tags is not None else norm_pool if theme_tags is None else theme_tags) if isinstance(t, str)]
    if planned and reroll and seed_i > 0 and rng is not None and not opening_batch and isinstance(hand_history, (list, tuple)):
        hand_rows = [[t for t in (_norm(x) for x in b if isinstance(x, str)) if t][:scene_plan.HAND_SIZE]
                     for b in hand_history[:scene_plan.HAND_SPAN] if isinstance(b, (list, tuple))]
        hand_rows = [b for b in hand_rows if b]
        hand_turn = plan.hand_turn_for(rating_l, hand_rows, v8=is_v6)
        if hand_turn is not None and plan.keep_scene({_norm(t) for t in hand_pins}, by_tag, rating_l, mode_l, style, v8=is_v6):
            hand_turn = None

    policy = rank_policy = None
    if chain and (reroll or opening_batch) and rng is not None and (avoid_set or planned):
        avoid_order = [t for t in dict.fromkeys(_norm(t) for t in avoid or []) if t in avoid_set]
        rank_policy = reroll_policy.RerollPolicy(
            norm_pool, avoid_order, by_tag, lambda t: _imply_chain(meta, t), scene_history,
            rating=rating_l, mode=mode_l, heat=heat_l,
        )
        # 只有原始換批請求才讓 _valid_info 套用 V6.5 的換批檢查；指定尺度的第一張（only）也照這個條件。
        if reroll and reroll_guard and not opening_batch and avoid_set:
            policy = rank_policy

    # AI 先的小批次仍可選這些牌。只在整批記憶參與排序時，沿用主軸避重的扣分幅度。
    soft_policy = rank_policy if reroll and not reroll_guard and not opening_batch and avoid_set else None

    def _reroll_penalty(nt, info, pool, next_pool):
        if soft_policy is not None and (
            soft_policy.blocked(nt, info)
            or soft_policy.conflicts(nt, pool)
            or any(soft_policy.conflicts(c, next_pool - {c}) for c in next_pool - pool if c != nt)
        ):
            return 2.45
        return 0.0

    def _valid_info(
        raw_tag: str,
        cur_pool: set[str],
        cur_excl: set[str],
        cur_imp: set[str],
        cur_has_garment: bool = False,
    ):
        nt = _norm(raw_tag)
        if nt in cur_excl or nt in cur_imp:
            return None, nt, None
        info = by_tag.get(nt)
        if not info:
            return None, nt, None
        if info["section"] == "quality":
            return None, nt, None
        if not include_characters and info["group"] == "character":
            return None, nt, None
        if info["heat_lv"] > max_heat_allowed:
            return None, nt, None
        if req_era > 0:
            if era_l not in info["eras"] and "any" not in info["eras"]:
                return None, nt, None
            # 對齊 web/engine.js eraOk()：歷史時代不讓未指定時代（any）的全身／上下身主衣（例如動漫制服）混入。
            if (
                req_era >= 2
                and "any" in info["eras"]
                and era_l not in info["eras"]
                and info["section"] == "clothing"
                and info["layer"] == "garment"
                and info["mutex"] in _BODY_GARMENT_MUTEX
            ):
                return None, nt, None
        if nt in suppressed_motifs:
            return None, nt, None
        if sec_filter != "all" and info["section"] != sec_filter:
            return None, nt, None
        # 方案 A（對齊 Mochi engine.js 衣著層級保護）：
        # 1. 除非使用者主動把全裸（clothing:skin）放進池中，否則不主動幫人脫光；且只要有衣物就絕不補全裸。
        # 2. 若使用者主動放了全裸且沒穿衣物，則不把成套衣物（garment/underwear）穿回去（保留飾品與姿勢）。
        if _is_nude_clothing(info) and (not pool_has_nude or cur_has_garment):
            return None, nt, None
        if _is_garment_clothing(info) and pool_has_nude and not pool_has_garment:
            return None, nt, None
        if nt == "solo" and ("multiple girls" in cur_pool or "multiple boys" in cur_pool or "2girls" in cur_pool):
            return None, nt, None
        # 只有一個男生時可以補 solo；有女生、會把女生帶進來的牌、看不出性別的人在場就不行。補了 solo 之後，那些牌也不再補。
        if "1boy" in cur_pool:
            if nt == "solo" and any(t in _OTHER_COUNT or by_tag.get(t, {}).get("girl_side") for t in cur_pool):
                return None, nt, None
            if "solo" in cur_pool and (nt in _OTHER_COUNT or info["girl_side"]) and "1girl" not in cur_pool:
                return None, nt, None
        has_f = bool(cur_pool & {"1girl", "2girls", "3girls", "multiple girls"})
        has_m = bool(cur_pool & {"1boy", "2boys", "3boys", "multiple boys"})
        if has_f and has_m and nt in ("same-sex bathing", "yuri", "yaoi", "girls kissing", "boys kissing"):
            return None, nt, None
        # v5.5：提前以與 web/engine.js applyPin() 完全一致的規則模擬加入此牌，
        # 只要會擠掉任何已有牌（含 no humans ↔ 人物、extraMutex、附帶 bind/implies 衝突、時代衝突）立即拒絕。
        next_pool = _sim_apply_pin(
            meta,
            cur_pool,
            nt,
            keep_mutex=keep_mutex,
            companions=companions,
            era_mix=era_mix,
        )
        if not cur_pool.issubset(next_pool):
            return None, nt, None
        added_tags = next_pool - cur_pool
        if "whipped cream" in added_tags and _FOOD_CONTEXT.isdisjoint(cur_pool) and not any(
            by_tag.get(t, {}).get("sub") == "obj_food" for t in cur_pool
        ):
            return None, nt, None
        if not added_tags.isdisjoint(banned):
            return None, nt, None
        # 手上有純色背景就不補天空、天氣、傢俱、景物，反過來也一樣；附帶的牌一起看（拿蠟燭會帶出蠟燭）。
        # 只看要補的這張跟手上的牌：使用者自己放的牌之間怎麼配都不管。
        if not bg_tags.isdisjoint(cur_pool) and not bg_clash.isdisjoint(added_tags):
            return None, nt, None
        if not bg_tags.isdisjoint(added_tags) and not bg_clash.isdisjoint(cur_pool):
            return None, nt, None
        # 頭在畫面外就不補臉和眼睛，閉著眼不補瞳色和看哪裡，反過來也一樣。
        for left, right in unseen:
            if not left.isdisjoint(cur_pool) and not right.isdisjoint(added_tags):
                return None, nt, None
            if not left.isdisjoint(added_tags) and not right.isdisjoint(cur_pool):
                return None, nt, None
        if policy is not None and (policy.blocked(nt, info) or policy.conflicts(nt, cur_pool)):
            return None, nt, None
        for comp in added_tags:
            if comp == nt:
                continue
            if policy is not None and policy.conflicts(comp, next_pool - {comp}):
                return None, nt, None
            if comp in user_excl_only:
                return None, nt, None
            cinfo = by_tag.get(comp)
            if cinfo:
                if cinfo["heat_lv"] > max_heat_allowed:
                    return None, nt, None
                if _is_nude_clothing(cinfo) and (not pool_has_nude or cur_has_garment):
                    return None, nt, None
                if _is_garment_clothing(cinfo) and pool_has_nude and not pool_has_garment:
                    return None, nt, None
        return info, nt, next_pool

    if only is not None:
        # 剛出過的打折，不要連著幾張同一個主題。過得了接龍原本門檻（_MODE_FLOOR）的都能抽；那一級整體機率偏低時，
        # 常常只剩一張過門檻，換幾批都是它，所以有最可能那張 5% 以上的也留著。全都不到門檻就照樣從裡面挑。
        probs = 1.0 / (1.0 + np.exp(-np.clip(_run_logits(in_idxs), -20.0, 20.0)))
        picks = []
        for idx, nt_i in enumerate(norm_tags):
            if nt_i in only:
                info, nt, _next_p = _valid_info(tags_list[idx], init_lex_pool, excl_set, implied_set, pool_has_garment)
                if info is not None:
                    picks.append((float(probs[idx]), info, nt))
        if picks:
            top = max(p for p, _i, _n in picks)
            if turn is not None:
                # 門檻比下面的 5% 寬，差距交給 deal() 的權重。
                if top >= floor:
                    picks = [x for x in picks if x[0] >= min(floor, top * 0.012)]
                own = ({_norm(t) for t in focus_tags or [] if isinstance(t, str)} & init_lex_pool) or set(norm_pool)
                ids = [i for i in in_idxs if _norm(tags_list[i]) in own]
                lift = None
                if any((oi := by_tag.get(_norm(tags_list[i]))) and not reroll_policy.is_headcount(_norm(tags_list[i]), oi) for i in ids):
                    p_own = probs if len(ids) == len(in_idxs) else 1.0 / (1.0 + np.exp(-np.clip(_run_logits(ids), -20.0, 20.0)))
                    p_none = 1.0 / (1.0 + np.exp(-np.clip(_run_logits([]), -20.0, 20.0)))
                    near = np.clip(np.log((p_own + 0.002) / (p_none + 0.002)), 0.0, 1.0)
                    at = tag2idx
                    lift = (turn.topic + (turn.dark if turn_dark else 0.0)) * near[[at[x[2]] for x in picks]]
                memory = scene_plan.LookMemory(turn_hands, [x[2] for x in picks], by_tag, turn, every=True)
                best = scene_plan.deal(picks, memory, rng, turn, pool=init_lex_pool, avoid=avoid_set, lift=lift)
            else:
                if top >= floor:
                    picks = [x for x in picks if x[0] >= min(floor, top * 0.05)]
                if rng is None:
                    best = max(picks, key=lambda x: x[0])
                else:
                    w = np.array([p * (0.15 if nt in avoid_set else 1.0) for p, _i, nt in picks], dtype=np.float64)
                    best = picks[int(rng.choice(len(picks), p=w / w.sum()))]
            items.append({"tag": best[1]["tag"], "zh": best[1]["zh"], "section": best[1]["section"],
                          "group": best[1]["group"], "prob": round(best[0], 4), **({"step": 1} if chain else {})})
    elif chain:
        cap = max(1, min(50, int(limit or 12)))
        eff_cap = max(1, min(cap, int(target_count))) if target_count is not None else cap
        sim_map = _load_high_cos()
        cur_idxs = list(in_idxs)
        cur_pool = set(init_lex_pool)
        cur_excl = set(excl_set)
        cur_imp = set(implied_set)
        cur_has_garment = pool_has_garment
        chain_sec_cnt: Counter[str] = Counter()
        chain_sub_cnt: Counter[str] = Counter()
        # (words, section, is_user_seed)：區分方向性與起手來源，避免壓掉具體動作與細節修飾
        chain_words: list[tuple[set[str], str, bool]] = [
            (by_tag[t]["words"], by_tag[t]["section"], True)
            for t in norm_pool
            if t in by_tag and by_tag[t]["words"]
        ]
        chain_cos_pen: dict[str, float] = {}
        k_step = min(len(tags_list), 240)
        z_anchor = None
        p_starters = p_empty = p_blank = None
        theme_scores = None
        focus_bonus = None
        p_opening = None
        if rank_policy is not None:
            if rank_policy.starters and in_idxs:
                p_empty = p_blank = 1.0 / (1.0 + np.exp(-np.clip(_run_logits([]), -20.0, 20.0)))
                # 引擎先：另算使用者自選牌的關聯度，避免隨機抽到的角色與服裝蓋掉主題。
                # 僅取本次池內已知的牌，維持原本的禁牌、角色與分級約束。
                focus = {_norm(t) for t in (focus_tags or []) if isinstance(t, str)} & init_lex_pool
                if any(not reroll_policy.is_headcount(t, by_tag[t]) for t in focus):
                    ids = [i for i in in_idxs if _norm(tags_list[i]) in focus]
                    if ids and len(ids) < len(in_idxs):
                        p_focus = 1.0 / (1.0 + np.exp(-np.clip(_run_logits(ids), -20.0, 20.0)))
                        focus_bonus = np.clip(np.log((p_focus + 0.015) / (p_empty + 0.015)), 0.0, 2.5)
                        # 前兩張只跟自選牌比有沒有關，不然容易被隨機抽到的角色、衣服帶走。
                        # V6.5 在非全年齡保留完整焦點，V7 的自選焦點只用來排序。
                        if not rank_policy.recent or planned:
                            p_opening = p_focus
                            if rank_policy.recent and policy is not None:
                                rank_policy = reroll_policy.RerollPolicy(
                                    norm_pool, avoid_order, by_tag, lambda t: _imply_chain(meta, t), scene_history,
                                    rating=rating_l, mode=mode_l, heat=heat_l,
                                )
                            rank_policy.focus = [t for t in rank_policy.starters if t in focus]
                # 扣除單靠人物就能預測的高頻特徵，凸顯場景與動作。保留部分空池基準，
                # 避免把合理的人物關係全部抵消。自選牌的 focus_bonus 仍用空池計算。
                if rank_policy.cast_only:
                    cast_ids = [i for i in in_idxs if _norm(tags_list[i]) in rank_policy.cast_only]
                    if cast_ids and len(cast_ids) < len(in_idxs):
                        p_cast = 1.0 / (1.0 + np.exp(-np.clip(_run_logits(cast_ids), -20.0, 20.0)))
                        p_empty = 0.25 * p_empty + 0.75 * p_cast
        draft_beta = 0.68 if rng is not None else 0.58
        picked_records: list[tuple[int, dict[str, Any], str, float]] = []

        def _place(p_idx, info, nt, prob_val, next_pool, step_no):
            nonlocal cur_pool, cur_excl, cur_has_garment
            if rank_policy is not None:
                rank_policy.record(nt, info)
            picked_records.append((p_idx, info, nt, prob_val))
            items.append(
                {
                    "tag": info["tag"],
                    "zh": info["zh"],
                    "section": info["section"],
                    "group": info["group"],
                    "prob": round(prob_val, 4),
                    "step": step_no + 1,
                }
            )
            added_now = next_pool - cur_pool
            cur_idxs.append(p_idx)
            cur_pool = next_pool
            cur_excl |= added_now
            for at in added_now:
                ai = by_tag.get(at)
                if ai:
                    if _is_garment_clothing(ai):
                        cur_has_garment = True
                    for imp in ai["implies"]:
                        cur_imp.add(imp)
            if info["section"]:
                chain_sec_cnt[info["section"]] += 1
            if info["sub"] and info["sub"] not in _GENERIC_SUBS:
                chain_sub_cnt[info["sub"]] += 1
            if info["words"]:
                chain_words.append((info["words"], info["section"], False))
            nbrs = sim_map.get(nt)
            if nbrs:
                for nb_tag, cos_v in nbrs.items():
                    pen = 1.35 * (cos_v - 0.42)
                    if pen > chain_cos_pen.get(nb_tag, 0.0):
                        chain_cos_pen[nb_tag] = pen

        def _lean(z_now):
            p_now = 1.0 / (1.0 + np.exp(-np.clip(z_now, -20.0, 20.0)))
            return (np.clip(np.log((p_now + 0.01) / (p_starters + 0.01)), -0.8, 1.5), (p_starters >= plan.need_p) & (theme_scores >= 1.2),
                    attention & (p_now < 0.06) & (theme_scores < 0.9))

        use_v8_decode = is_v6 and bool(v8_decode)
        probe_batch = rerank = None
        review_starts = {} if use_v8_decode else {4: 0, 10: 4, 18: 10, 26: 18}

        def _plan_keys():
            nonlocal rerank, probe_batch
            z0 = _run_logits(cur_idxs)
            h0 = getattr(_THREAD_STATE, "last_h", None)
            p0 = 1.0 / (1.0 + np.exp(-np.clip(z0, -20.0, 20.0)))
            ts = np.clip(np.log((p0 + 0.015) / (p_empty + 0.015)), -1.5, 2.0)
            nonlocal attention, ease, mood, lack, everyday, must
            norm_list = norm_tags
            attention = st.get("attention")
            if attention is None:
                attention = scene_plan.attention_mask(norm_list, by_tag)
                attention.setflags(write=False)
                st["attention"] = attention
            past = [[_norm(t) for t in b if isinstance(t, str)] for b in (scene_history or []) if isinstance(b, list)]
            ease, mood = scene_plan.look_back(plan, past, norm_list, m["emb"], p0 if p_opening is None else p_opening, p_empty, list(in_idxs))
            nonlocal far
            if plan.away > 0.0:
                far = np.clip(-0.25 - np.log((p0 + 0.001) / (p_empty + 0.001)), 0.0, 2.0)  # 冷門牌也要看得出離題
            if plan.plain > 0.0:
                everyday, lack = scene_plan.everyday(past, norm_list, by_tag, p0, p_empty)
                if mood is not None:
                    mood = np.where(everyday, 0.0, mood)

            def valid(i, st):
                info_, nt_, nxt_ = _valid_info(tags_list[i], st["pool"], st["excl"], st["imp"], st["garment"])
                return None if info_ is None or nxt_ is None else nxt_

            def apply(st, nxt_):
                added_ = nxt_ - st["pool"]
                imp_, garment_ = set(st["imp"]), st["garment"]
                for at_ in added_:
                    ai_ = by_tag.get(at_)
                    if ai_:
                        garment_ = garment_ or _is_garment_clothing(ai_)
                        imp_.update(ai_["implies"])
                return {"pool": nxt_, "excl": st["excl"] | added_, "imp": imp_, "garment": garment_}

            batch_prob_cache: dict[tuple[int, ...], Any] = {}

            def probs_of(seqs):
                if not seqs:
                    return np.empty((0, len(tags_list)), dtype=np.float32)
                miss_seqs: list[list[int]] = []
                miss_keys: list[tuple[int, ...]] = []
                seen_miss: set[tuple[int, ...]] = set()
                keys = []
                for seq in seqs:
                    k = tuple(seq)
                    keys.append(k)
                    if k not in batch_prob_cache and k not in seen_miss:
                        seen_miss.add(k)
                        miss_keys.append(k)
                        miss_seqs.append(seq)
                if miss_seqs:
                    z_raw = _forward_v4_batch(m, miss_seqs, req_heat, req_rating, req_era, n_anchors_init, req_qual, oov_idxs)
                    if v9_cont_cal and m.get("version", 1) >= 7 and m.get("cal_cont_mode") in ("c1", "c2"):
                        z_raw = z_raw.copy()
                        for bi, sq in enumerate(miss_seqs):
                            z_raw[bi] = _v9_cont_cal_row(z_raw[bi], m, sq, n_anchors_init, oov_idxs)
                    z_ = _calibrate_asl(z_raw)
                    if suppressed_mask is not None:
                        z_[:, suppressed_mask] = -1e9
                    p_ = 1.0 / (1.0 + np.exp(-np.clip(z_, -20.0, 20.0)))
                    for k, row in zip(miss_keys, p_):
                        batch_prob_cache[k] = row
                return np.stack([batch_prob_cache[k] for k in keys], axis=0)

            # 以獨立起手線索看搭配。沿用相同模型，不使用評分資料。
            probe_batch = probs_of
            relevant = set(rank_policy.focus)
            probes = [i for i in in_idxs if norm_list[i] in relevant][:5]
            evidence = None
            if len(probes) > 1:
                pp = probs_of([[i] for i in probes])
                evidence = np.log((np.min(pp, axis=0) + .006) / (p_empty + .006))
            if p_opening is not None:
                ts = np.clip(np.log((p_opening + .015) / (p_empty + .015)), -1.5, 2.0)
            if hands is not None:
                must = (p0 >= plan.need_p) & (ts >= 1.2)  # 看到首牌就幾乎一定會有的牌少扣
            rerank = scene_plan.Ranking(
                plan, rating_l, mode_l, heat_l, cap, p_opening is not None,
                norm_list, by_tag, init_lex_pool, p0, ts, past, evidence, (everyday, lack, p_empty) if lack is not None else None,
                v8=is_v6,
            )
            if p_opening is not None:  # 引擎先
                return [], scene_plan.hard_views(norm_list, plan.face, plan.view_cost) if "no humans" not in cur_pool else None, z0, p0, ts
            share = 0.65 if turn is not None and rating_k == "general" and plan.keys and cap >= 12 and len(cur_idxs) + 2 <= scene_plan.MAX_HAND else 0.0
            if share and past:
                own_ = {_norm(t) for t in (norm_pool if theme_tags is None else theme_tags) if isinstance(t, str)}
                keys_ = scene_plan.compose(
                    turn=turn, share=share, rng=np.random.default_rng([seed_i, 11]), own=own_, pool=set(cur_pool), idxs=list(cur_idxs),
                    state={"pool": set(cur_pool), "excl": set(cur_excl), "imp": set(cur_imp), "garment": cur_has_garment},
                    by_tag=by_tag, tags_list=norm_list, logits=probs_of, valid=valid, apply=apply, p_pool=p0, p_empty=p_empty, history=past,
                )
                if keys_:
                    if far is not None:  # 定了場景以後才合理的牌（樹、天空、書）不算離題
                        p1 = probs_of([[*cur_idxs, *(k[0] for k in keys_)]])[0]
                        far = np.clip(-0.25 - np.log((np.maximum(p0, p1) + 0.001) / (p_empty + 0.001)), 0.0, 2.0)
                    if plan_log is not None:
                        plan_log.update(composed=[norm_list[k[0]] for k in keys_])
                    pics_ = [scene_plan.picture((t for t in b if t in by_tag), by_tag) for b in past[:12]]
                    return keys_, scene_plan.used_scenes(pics_, norm_list) + scene_plan.hard_views(norm_list, plan.face, plan.view_cost) * plan.fill_view, z0, p0, ts
            worn = look.penalty(cur_pool) if look is not None else None
            if worn is not None and look_need is not None:
                worn *= np.where(look_need & ~look_acts, 0.5, 1.0)
            if hands is not None:
                held = _held(cur_pool)
                worn = held if worn is None else worn + held
            turn_ = turn if turn is not None else hand_turn
            extra = dict(worn=worn, wide=turn_.wide, worn_weight=turn_.concept) if worn is not None else {}
            _rd_plan = (
                _v9_rank_delta(m, h0, None, scale=v9_rank_scale)
                if (v9_rank and v9_rank_full and m.get("version", 1) >= 7 and m.get("rank_wg") is not None and v9_rank_scale != 0.0)
                else None
            )
            keys = scene_plan.plan(
                cfg=plan, seed=seed_i, mode=mode_l, limit=eff_cap if use_v85_short else cap, pool=set(cur_pool), pins=list(rank_policy.focus), idxs=list(cur_idxs),
                state={"pool": set(cur_pool), "excl": set(cur_excl), "imp": set(cur_imp), "garment": cur_has_garment},
                by_tag=by_tag, tags_list=norm_list, logits=probs_of, valid=valid, apply=apply,
                score=lambda p: _score_probs(p, _MODE_ALPHA[mode_l]) + rerank.bias + (0.0 if _rd_plan is None else _rd_plan) - (0.0 if worn is None else worn), p_pool=p0, p_empty=p_empty,
                history=past, log=plan_log, short_plan=use_v85_short, **extra,
            )
            return keys[0], keys[1], z0, p0, ts

        attention = ease = mood = lack = far = everyday = must = essential = None
        tuned = False
        people = "no humans" not in cur_pool
        use_v85_short = is_v6 and use_v8_decode and v85_short and (4 <= eff_cap <= 12) and p_opening is None
        use_v85_retain = is_v6 and use_v8_decode and v85_retain and sec_filter == "all" and (4 <= eff_cap <= 12)
        use_v85_pair_mem = is_v6 and use_v8_decode and v85_pair_mem
        if planned:
            rating_k = scene_plan.rating_key(rating_l, v8=is_v6)
            plan = plan.sized(eff_cap if (is_v6 and use_v8_decode and v85_short) else cap, p_opening is not None, rating_l, v8=is_v6, short_plan=use_v85_short)
            if reroll and not reroll_guard:
                plan = scene_plan.replace(plan, blend=plan.lead_blend.get(rating_k, 1.0))
            elif level_fill and reroll_guard and p_opening is None:
                plan = scene_plan.replace(plan, **plan.by_level.get((rating_k, mode_l), {}))
                if style == "darkroom" and use_path == darkroom_path:
                    plan = scene_plan.replace(plan, **plan.by_level_dark.get((rating_k, mode_l), {}))
            # 已有專屬調校的暗房組合沿用原本的開關與強度，連抽只放大既有的補強。
            dark_profile = (turn_dark and level_fill and reroll_guard and p_opening is None
                            and (rating_k, mode_l) in plan.by_level_dark)
            if turn_dark and not dark_profile and p_opening is None and plan.topic_push == 0.0:
                own = {_norm(t) for t in (norm_pool if theme_tags is None else theme_tags) if isinstance(t, str)}
                if any(t in by_tag and not reroll_policy.is_headcount(t, by_tag[t]) for t in own):
                    plan = scene_plan.replace(plan, **plan.turn_dark.get(rating_k, {}))
            # 有明確場景或動作時，額外鼓勵跟玩家原始主題相合的牌。
            if turn is not None and p_opening is None:
                pins = theme_tags if theme_tags is not None else norm_pool
                if any(by_tag.get(_norm(t), {}).get("section") in ("env", "pose") for t in pins if isinstance(t, str)):
                    push = plan.topic_push * 1.5 if dark_profile else max(plan.topic_push, 2.2 if turn_dark and rating_k == "explicit" else 1.5)
                    plan = scene_plan.replace(plan, topic_push=push, topic_goal=max(plan.topic_goal, 0.65))
            real_mix = scene_plan.MIX_BY_RATING[rating_k]
        forced: list[tuple[int, float]] = []
        # 最近 30 批出過的同一種畫面（浴室、床、手機自拍…）少補；構想、補牌、自檢都用這一份。
        look = None
        if planned and turn is not None and p_empty is not None and (p_opening is None or plan.engine):
            look = scene_plan.LookMemory(turn_hands, norm_tags, by_tag, turn)
            if not look.any:
                look = None
        # 模型認為這個主題多半會有的減半，只看使用者自己的牌（護士 → 醫院）；指定尺度的首張是這次抽的，不算。
        # 主動作不減：不然「巨乳」每次都給乳交優惠，連抽一半都是它。
        look_need = look_acts = p_own = None
        if look is not None:
            look_acts = st["sex_act"]
            if theme_tags is not None:
                own = {_norm(t) for t in theme_tags if isinstance(t, str)}
                ids = [i for i in in_idxs if _norm(tags_list[i]) in own]
                look_need = np.zeros(len(tags_list), dtype=np.bool_)
                if any(_norm(tags_list[i]) not in rank_policy.cast_only for i in ids):
                    p_own = 1.0 / (1.0 + np.exp(-np.clip(_run_logits(ids), -20.0, 20.0)))
                    look_need = (p_own >= plan.need_p) & (np.log((p_own + 0.015) / (p_empty + 0.015)) >= 1.2)
        # 避開重複（V7.3）：最近 100 批的整手牌。題材回來時，別把那一次的細節也整套帶回來。構想、補牌、自檢都用這一份。
        # 使用者的牌、附帶的和人數牌不算也不扣，引擎先時引擎抽好的牌也是；指定尺度的首張是這次抽的，算。
        hands = None
        scene_own = False
        if planned and hand_turn is not None and p_empty is not None and (p_opening is None or plan.engine):
            given = init_lex_pool - (set(norm_pool) - {_norm(t) for t in theme_tags if isinstance(t, str)}) if theme_tags is not None else init_lex_pool
            # 使用者放了場景或動作牌（跟 topic_push 同一個條件）：跟他的牌綁在一起的固定內容（規格 D.3「彈鋼琴時保留鋼琴」）
            # 跟他的牌一樣不算相同、也不扣。定義照 look_need、must：模型看他自己的牌，多半會有、而且明顯是因為他的牌。
            # 其餘照報告全額扣。只給人物、長相、衣服時不走這條。
            scene_own = any(by_tag.get(_norm(t), {}).get("section") in ("env", "pose") for t in hand_pins)
            if scene_own:
                own = {_norm(t) for t in hand_pins}
                ids = [i for i in in_idxs if _norm(tags_list[i]) in own]
                if any(_norm(tags_list[i]) not in rank_policy.cast_only for i in ids):
                    if p_opening is None and p_own is None:  # 跟下面 topic、own_bonus 同一組牌，算出來一樣，共用
                        p_own = 1.0 / (1.0 + np.exp(-np.clip(_run_logits(ids), -20.0, 20.0)))
                    p_pins = p_own if p_opening is None else p_opening  # 引擎先：p_opening 就是只看他自己的牌
                    bound = (p_pins >= plan.need_p) & (np.log((p_pins + 0.015) / (p_empty + 0.015)) >= 1.2)
                    given = given | {_norm(tags_list[i]) for i in np.flatnonzero(bound)}
            hands = scene_plan.HandMemory(hand_rows, tag2idx, len(tags_list), by_tag, given, hand_turn)
            if not hands.any:
                hands = None
        pair_mem = None
        if use_v85_pair_mem and hands is not None and len(hand_rows) >= 10:
            pair_mem = scene_plan.SkeletonPairMemory(hand_rows, tag2idx, len(tags_list), by_tag, given)
            if not pair_mem.any:
                pair_mem = None

        def _held(pool):
            """整手牌記憶的扣分：必備牌只扣幾成。構想、補牌、自檢共用。"""
            return np.where(must, hand_turn.must, 1.0) * hands.penalty(pool)

        # 分級開關只調整規劃與排序，不改候選准入。
        if planned and rank_policy is not None and (p_opening is None or plan.engine) and p_empty is not None:
            forced, used, z_pool, p_starters, theme_scores = _plan_keys()
            tuned = True
            # 整批搭配加重（報告 §5.2），換上來的牌要跟手上的牌搭。
            if hands is not None and reroll_guard and not scene_own:
                rerank.fit *= hand_turn.fit
        if not tuned:
            hands = None

        # 外貌題常反覆補同一批表情。指定地點時也要讓次要細節輪替，
        # 只調低比模型預期更常出現的牌，不動使用者已釘選的主題。
        over = None
        if tuned and turn is not None and p_opening is None:
            weight, expected = 0.0, 1.0
            if rating_k == "general" and scene_plan.theme_is_look(norm_pool, by_tag):
                weight = 6.0
            elif (rating_k, turn_dark) in plan.detail_repeat:
                pins = norm_pool if theme_tags is None else theme_tags
                if any(by_tag.get(_norm(t), {}).get("group") == "place" for t in pins if isinstance(t, str)):
                    weight, expected = plan.detail_repeat[rating_k, turn_dark]
            if weight:
                over = weight * scene_plan.overused(turn_hands, norm_tags, by_tag, p_starters * expected)

        def _look_cost(pool):
            cost = None
            if look is not None:
                need = essential if look_need is None else look_need
                cost = np.where(need & ~look_acts, 0.5, 1.0) * look.penalty(pool)
            if pair_mem is not None:
                pm = np.where(must, hand_turn.must, 1.0) * pair_mem.penalty(pool)
                cost = pm if cost is None else np.maximum(cost, pm)
            if hands is not None:
                held = _held(pool)
                cost = held if cost is None else cost + held
            return cost

        # 指定尺度的 12 張：第一張以外，再看一次候選跟使用者自己的牌有多合，只加分。其餘計算照整手牌。
        own_bonus = None
        if tuned and theme_tags and plan.own_theme > 0.0 and cap == 11:
            own = {_norm(t) for t in theme_tags if isinstance(t, str)}
            ids = [i for i in in_idxs if _norm(tags_list[i]) in own]
            if ids and len(ids) < len(in_idxs):
                if p_own is None:
                    p_own = 1.0 / (1.0 + np.exp(-np.clip(_run_logits(ids), -20.0, 20.0)))
                # 使用者只給人物時，p_empty 幾乎就是人物本身，比不出差別，改跟空池比。
                base = p_blank if all(_norm(tags_list[i]) in rank_policy.cast_only for i in ids) else p_empty
                own_bonus = plan.own_theme * np.clip(np.log((p_own + 0.015) / (base + 0.015)), 0.0, 2.0)

        # 每張候選跟使用者自己的牌有多合，不含指定的首張；底數取小，冷門但貼題的牌也看得出來。只給人物時沒有主題可比。
        topic = None
        facets = []
        if tuned and plan.topic_push > 0.0:
            own = {_norm(t) for t in (norm_pool if theme_tags is None else theme_tags) if isinstance(t, str)}
            ids = [i for i in in_idxs if _norm(tags_list[i]) in own]
            if any(_norm(tags_list[i]) not in rank_policy.cast_only for i in ids):
                if p_own is None:
                    p_own = 1.0 / (1.0 + np.exp(-np.clip(_run_logits(ids), -20.0, 20.0)))
                topic = np.clip(np.log((p_own + 0.001) / (p_empty + 0.001)), 0.0, 1.0)
                # 同時指定場景和服裝、職業時，兩個主題可能只有其中一個一直得到呼應。
                # 拿掉單張釘選再比較機率，找出哪幾張候選特別能呼應它。
                if not use_v8_decode and turn is not None and p_opening is None:
                    anchors = [i for i in ids if by_tag.get(_norm(tags_list[i]), {}).get("section") in ("env", "clothing", "pose")]
                    if 2 <= len(anchors) <= 4:
                        for anchor in anchors:
                            rest = [i for i in ids if i != anchor]
                            p_rest = 1.0 / (1.0 + np.exp(-np.clip(_run_logits(rest), -20.0, 20.0)))
                            facets.append(np.clip(np.log((p_own + 0.002) / (p_rest + 0.002)), 0.0, 2.0))

        # AI 先（reroll_guard=False）只用最前面幾張，名額少，段落比例和重複要從前幾張就顧到。只加減分數。
        lead_mix = lead_repeat = 0.0
        lead_seen: set[str] = set()
        if tuned and reroll and not reroll_guard:
            lead_mix = plan.lead_mix.get(rating_k, 0.0) if people else 0.0
            lead_repeat = plan.lead_repeat.get(rating_k, 0.0)
            lead_seen = {_norm(t) for b in (scene_history or [])[:3] if isinstance(b, list) for t in b if isinstance(t, str)}
        elif tuned and people:
            lead_mix = plan.level_mix

        def _on_theme(i):
            return max(0.0, min(1.0, float(theme_scores[i])))

        # 色情語境的 AI 先：重複幾乎都在前兩張，又都很貼題，扣分壓不住，改成抽樣時照近三批出過幾次打折。指定尺度不套。
        lead_open = None
        lead_times: Counter[str] = Counter()
        if tuned and lead_seen and cap == 12 and not level_fill and p_opening is None:
            lead_open = plan.lead_open.get((rating_k, mode_l))
            for b in (scene_history or [])[:3]:
                if isinstance(b, list):
                    lead_times.update({_norm(t) for t in b if isinstance(t, str)})

        def _open_odds(rows_now):
            """前兩張各候選的抽樣倍率。貼題程度用沒截斷的 theme_scores 比，0.7 約是機率變兩倍。"""
            fresh = [(r[0], float(theme_scores[r[1]])) for r in rows_now if not lead_times[r[3]]]
            odds = []
            for r in rows_now:
                near = float(theme_scores[r[1]])
                swap = any(a >= r[0] - plan.lead_open_gap and n >= 0.7 and n >= near - 0.6 for a, n in fresh)
                odds.append(lead_open["swap" if swap else "keep"] ** lead_times[r[3]])
            return np.asarray(odds, dtype=np.float64)

        # 指定尺度的整批補牌。首張另外抽的（有 theme_tags）cap 少 1，加回來才是要求的張數。
        balance = 0.0
        if (
            tuned and people and level_fill and reroll_guard and p_opening is None
            and 12 <= cap + (theme_tags is not None) <= plan.balance_most
        ):
            balance = plan.balance
        sec_have: Counter[str] = Counter()  # 指定的首張算在哪一段
        sec_rows: dict[str, Any] = {}
        sec_goal: dict[str, float] = {}
        if balance:
            lead_mix = 0.0  # 換成下面的算法，不重複加分
            if theme_tags is not None:
                own_tags = {_norm(t) for t in theme_tags if isinstance(t, str)}
                sec_have.update(by_tag[t]["section"] for t in dict.fromkeys(norm_pool) if t in by_tag and t not in own_tags)
            rows: dict[str, list[int]] = {s: [] for s in real_mix}
            for i, nt in enumerate(norm_tags):
                info = by_tag.get(nt)
                if (
                    info and info["section"] in rows and nt not in user_excl_only and info["heat_lv"] <= max_heat_allowed
                    and (include_characters or info["group"] != "character")
                    and (req_era <= 0 or era_l in info["eras"] or "any" in info["eras"])
                ):
                    rows[info["section"]].append(i)
            sec_rows = {s: np.asarray(ids, dtype=np.int64) for s, ids in rows.items()}

        def _sec_more(z_now):
            """模型覺得各段還會有幾張牌（手上已有的不算）。"""
            p_now = 1.0 / (1.0 + np.exp(-np.clip(z_now, -20.0, 20.0)))
            for t in cur_pool | cur_imp:
                i = tag2idx.get(t)
                if i is not None:
                    p_now[i] = 0.0
            return {s: float(p_now[ids].sum()) for s, ids in sec_rows.items()}

        # 使用者自己放了場景牌：只看場景牌、和看他全部的牌，兩種估計平均，當作場景段該有的比例。
        scene_share = 0.0
        if balance and plan.balance_scene > 0.0:
            own_now = {_norm(t) for t in theme_tags if isinstance(t, str)} if theme_tags is not None else set(norm_pool)
            own_ids = [i for i in in_idxs if _norm(tags_list[i]) in own_now]
            scene_ids = [
                i for i in own_ids
                if (si := by_tag.get(_norm(tags_list[i]))) and si["section"] == "env" and _is_scene_env(si)
            ]
            if scene_ids:
                shares = []
                for ids in (scene_ids, own_ids):
                    more = _sec_more(_run_logits(ids))
                    shares.append(more["env"] / (sum(more.values()) or 1.0))
                scene_share = min(plan.balance_scene_max, sum(shares) / len(shares))

        def _sec_goal(z_now):
            """各段該佔幾成：已補的牌＋模型看目前手牌覺得還會有的牌，再跟真實比例折衷。"""
            est = {s: sec_have[s] + chain_sec_cnt[s] + x for s, x in _sec_more(z_now).items()}
            total = sum(est.values()) or 1.0
            goal = {
                s: (1.0 - plan.balance_live) * r + plan.balance_live * max(0.6 * r, min(1.6 * r, est[s] / total))
                for s, r in real_mix.items()
            }
            total = sum(goal.values())
            goal = {s: v / total for s, v in goal.items()}
            if scene_share > goal["env"]:
                env = goal["env"] + plan.balance_scene * (scene_share - goal["env"])
                rest = (1.0 - env) / (1.0 - goal["env"])  # 其他段落照比例讓出來
                goal = {s: env if s == "env" else v * rest for s, v in goal.items()}
            return goal

        def _balance_adj(i, sec, gone=None):
            """補進這張後，該段還差幾張就加分，超過就扣分；gone 是自檢時要換掉的那張的段落。"""
            if not balance or sec not in sec_goal:
                return 0.0
            have = {s: sec_have[s] + chain_sec_cnt[s] - (s == gone) for s in sec_goal}
            due = max(-1.5, min(1.5, sec_goal[sec] * (sum(have.values()) + 1) - have[sec]))
            near = _on_theme(i)
            return balance * due * (0.6 + 0.4 * near if due > 0.0 else 1.0 - 0.5 * near)

        main_ease = None
        if tuned and plan.keep_main > 0.0:
            main_ease = np.where(st["sex_act"], np.float32(plan.keep_main), np.float32(0.0))
            if far is not None:
                far = far * (1.0 - main_ease)
            if mood is not None:
                mood = mood * (1.0 - main_ease)

        _h_last_chain = None
        for real_step in range(cap):
            # 構想的關鍵牌先放；接著第一張補主題（step 0 的規則），其餘照原本的步數。
            step_i = real_step
            if real_step < len(forced):
                p_idx, prob_val = forced[real_step]
                info, nt, next_pool = _valid_info(tags_list[p_idx], cur_pool, cur_excl, cur_imp, cur_has_garment)
                if info is None or next_pool is None:
                    continue
                _place(p_idx, info, nt, prob_val, next_pool, real_step)
                continue
            logits_cur = _run_logits(cur_idxs)
            _h_cur = getattr(_THREAD_STATE, "last_h", None)
            _h_last_chain = _h_cur
            if balance:
                sec_goal = _sec_goal(logits_cur)
            if forced:
                step_i = 0 if real_step == len(forced) else max(2, real_step - 1)
                if step_i == 0:
                    support, essential, stray = _lean(logits_cur)
                    z_anchor = (1.0 - plan.anchor) * z_pool + plan.anchor * logits_cur
            if step_i == 0 and forced:
                logits = z_anchor
            elif step_i == 0:
                if in_idxs or oov_idxs:
                    z_anchor = logits_cur
                logits = logits_cur
            elif z_anchor is not None:
                # Anchor 錨定解碼：永遠以使用者原始骨架 z_anchor 為基準，草稿只提供適度引導，防止長鏈漂移劫持主題
                logits = z_anchor + draft_beta * (logits_cur - z_anchor)
            else:
                logits = logits_cur
            probs = 1.0 / (1.0 + np.exp(-np.clip(logits, -20.0, 20.0)))
            if step_i == 0 and p_empty is not None and not tuned:
                p_starters = probs
                theme_scores = np.clip(np.log((probs + 0.015) / (p_empty + 0.015)), -1.5, 2.0)
            alpha = 0.05 if (not cur_idxs and not oov_idxs) else _MODE_ALPHA[mode_l]
            if tuned:
                alpha *= plan.rare
            scores = _score_probs(probs, alpha)
            if v9_rank and m.get("version", 1) >= 7 and m.get("rank_wg") is not None and v9_rank_scale != 0.0:
                _rd = _v9_rank_delta(m, _h_cur, None, scale=v9_rank_scale)
                if _rd is not None:
                    scores = scores + _rd
            if focus_bonus is not None:
                scores += (0.85 if step_i < 3 else 0.40) * focus_bonus
            if tuned:
                if step_i == 0 and not forced:
                    support, essential, stray = _lean(logits_cur)
                scores = scores + plan.support * support + plan.theme * theme_scores - plan.guard * stray - (plan.scene * np.where(essential, 0.0, used) if used is not None else 0.0)
                if own_bonus is not None:
                    scores = scores + own_bonus
                if topic is not None:  # 0.7 約是機率變兩倍，算貼題
                    behind = plan.topic_goal * (real_step + 1) - sum(float(topic[r[0]]) > 0.7 for r in picked_records)
                    scores = scores + plan.topic_push * (1.0 + plan.topic_ramp * real_step) * max(0.0, min(2.0, behind)) * topic
                    for facet in facets:
                        if not any(facet[r[0]] >= 1.0 for r in picked_records):
                            scores = scores + 0.75 * facet
                if far is not None:
                    scores = scores - plan.away * (far if lack is None else np.where(everyday, 0.0, far))
                if lack is not None and not (use_v85_retain and real_step < min(6, eff_cap)):
                    scores = scores + plan.plain * lack + plan.theme * np.maximum(0.0, -theme_scores) * (lack > 0.0)
                if main_ease is not None:
                    scores = scores + main_ease * (plan.theme * np.maximum(0.0, -theme_scores) + plan.support * np.maximum(0.0, -support))
                if mood is not None:
                    scores = scores - plan.stale * np.where(essential, 0.0, mood)
                # _look_cost 已把畫面記憶與手牌記憶加在一起，兩支只會走一支、只扣一次。
                # 「if look is not None:」是教學回放（scripts/replay_series.py）的記錄點，改寫時那邊要跟著改。
                if look is not None:
                    scores = scores - _look_cost(cur_pool)
                elif hands is not None:
                    scores = scores - _look_cost(cur_pool)
                if over is not None:
                    scores = scores - over
            if rerank is not None:
                if rerank.review and real_step in review_starts:
                    start = review_starts[real_step]
                    chunk = cur_idxs[len(in_idxs) + start:]
                    if chunk:
                        rerank.observe(probe_batch([[i] for i in chunk]), p_empty)
                rerank.adjust(scores, probs, real_step)
            missing_axes: list[str] = []
            v85_damp = None
            if use_v85_retain and real_step < min(6, eff_cap):
                is_close = bool(scene_plan._CLOSE & cur_pool)
                has_solid_bg = not bg_tags.isdisjoint(cur_pool)
                is_nude = bool(scene_plan._NUDE_TAGS & cur_pool)
                has_setting = any(by_tag.get(t, {}).get("section") == "env" and by_tag[t]["group"] == "place" for t in cur_pool)
                has_outfit = any(
                    by_tag.get(t, {}).get("section") == "clothing" and by_tag[t]["layer"] == "garment" and by_tag[t]["mutex"] in reroll_policy._OUTFIT
                    for t in cur_pool
                )
                has_action = any(
                    by_tag.get(t, {}).get("section") == "pose" and (by_tag[t]["mutex"] in reroll_policy._ACTION or by_tag[t]["mutex"] in ("body_pose", "sex_act"))
                    for t in cur_pool
                )
                if not has_setting and not is_close and not has_solid_bg:
                    missing_axes.append("setting")
                if not has_outfit and people and not is_close and not is_nude:
                    missing_axes.append("outfit")
                if not has_action and people and not is_close:
                    missing_axes.append("action")
                if len(missing_axes) >= 2 or (len(missing_axes) >= 1 and real_step < 5):
                    damp_mask = st["low_info_filler"] if essential is None else (st["low_info_filler"] & ~essential)
                    v85_damp = np.where(damp_mask, 0.65, 0.0).astype(np.float32)
                    scores = scores - v85_damp
            scores = np.where(probs >= floor, scores, -1e9)
            if sec_mask is not None:
                scores = np.where(sec_mask, scores, -1e9)

            cand_idxs = np.argpartition(-scores, k_step - 1)[:k_step]
            cand_idxs = cand_idxs[np.argsort(-scores[cand_idxs])]

            # 收集有效候選並套用「方向性語意去重」與「跨花色均衡」調整分
            ranked: list[tuple[float, int, dict[str, Any], str, float, set[str]]] = []
            for idx in cand_idxs:
                raw_sc = float(scores[idx])
                if raw_sc <= -1e8:
                    break
                info, nt, next_pool = _valid_info(tags_list[int(idx)], cur_pool, cur_excl, cur_imp, cur_has_garment)
                if info is None or next_pool is None:
                    continue
                adj = raw_sc

                # 1a. 方向性父子詞 / 字根去重：
                #     - cw <= pw（候選更泛用：已有 office chair → 壓掉 chair；已有 holding umbrella → 壓掉 holding）扣 1.85
                #     - pw <= cw（候選更具體：已有 umbrella → 補 holding umbrella / transparent umbrella）
                #       跨花色或細化使用者起手牌不扣分；僅對 AI 同花色連補變體做溫和防重（-0.95）。
                cw = info["words"]
                if cw:
                    for pw, prev_sec, prev_is_seed in chain_words:
                        if cw <= pw:
                            adj -= 1.85
                            break
                        if pw <= cw:
                            if (not prev_is_seed) and info["section"] == prev_sec:
                                adj -= 0.95
                                break

                # 1b. 同小分類（sub）連續出現降權
                sub = info["sub"]
                if sub and sub not in _GENERIC_SUBS and chain_sub_cnt[sub] > 0:
                    adj -= 0.85 * chain_sub_cnt[sub]

                # 1c. 高 cosine 近義詞（tag_links.json）降權
                cpen = chain_cos_pen.get(nt)
                if cpen:
                    adj -= cpen

                # 1d. 跨花色均衡（只在 section == "all" 時啟用）：空花色輕微加分、連補同一花色逐步降權
                #     v4.1：env 空花色加分只給真正場景（地點／建築／自然／天氣／光線），不把小道具或圖案（如 triangle/bone）硬推成背景
                if sec_filter == "all":
                    sec = info["section"]
                    if sec in _CORE_SECS:
                        if pool_sec_cnt[sec] + chain_sec_cnt[sec] == 0:
                            if sec != "env" or _is_scene_env(info):
                                adj += 0.35
                        if tuned and people:
                            # 場景主題的場景段放寬到同一個目標，不然這裡會把調高的比例又扣回去。
                            share = max(real_mix[sec], sec_goal[sec]) if scene_share and sec == "env" else real_mix[sec]
                            adj -= plan.mix * chain_sec_cnt[sec] * 0.25 / share
                        else:
                            adj -= 0.18 * chain_sec_cnt[sec]
                        # 前兩張仍由主題決定；之後看補到這一張時，該段照真實比例還差幾張。
                        # 還差的段落，貼題的牌加滿、無關的加一半；已經夠的段落，只扣不貼題的牌。
                        if lead_mix and step_i >= 2:
                            due = max(-1.0, min(1.0, real_mix[sec] * (real_step + 1) - chain_sec_cnt[sec]))
                            near = _on_theme(idx)
                            adj += lead_mix * due * (0.5 + 0.5 * near if due > 0.0 else 1.0 - near)
                        if balance and step_i >= 2:
                            adj += _balance_adj(idx, sec)

                if lead_repeat and nt in lead_seen:
                    adj -= lead_repeat * (1.0 - plan.lead_relief * _on_theme(idx))

                # 1e. 換一批／連抽避重（avoid_set）：
                #     - 主軸槽（體位玩法／場地／主衣／活動／主姿勢）：全程維持強扣分並連帶壓同字根變體（如 paizuri → straddling paizuri），
                #       避免前兩步避開後第 3 步又被單一高分主菜劫持；仍為軟扣分，滑動窗口輪替一圈後可自然回歸。
                #     - 一般配菜詞：維持原本分段輕量避重，不破壞畫面連貫感。
                if avoid_set:
                    if nt in avoid_set:
                        if info["mutex"] in _MAIN_AVOID_MUTEX:
                            rep = 2.45
                        elif step_i < 2:
                            rep = 1.80
                        elif step_i < 5:
                            rep = 1.05
                        else:
                            rep = 0.45
                        if rank_policy is not None and step_i >= 2:
                            rep = rank_policy.repeat_penalty(nt, info, rep)
                            if tuned:
                                spare = plan.spare if main_ease is None else 1.0 + (plan.spare - 1.0) * (1.0 - float(main_ease[idx]))
                                rep *= (plan.need_rep if cap >= plan.few else plan.need_few) if essential[idx] else spare * float(ease[idx])
                        adj -= rep
                    elif avoid_main_words and info["mutex"] in _MAIN_AVOID_MUTEX and cw:
                        for aw, amx in avoid_main_words:
                            if info["mutex"] == amx and aw <= cw:
                                adj -= 1.85
                                break

                if rank_policy is not None:
                    adj += rank_policy.adjustment(nt, info, step_i, float(theme_scores[idx]) if theme_scores is not None else 0.0)
                    # 「彈鋼琴」仍需要實體鋼琴。開場之後抵銷泛稱與避重扣分，
                    # 已有 grand piano（implies piano）時則沿用上方的排除規則。
                    if step_i >= 2 and nt in rank_policy.instruments:
                        adj = max(adj, raw_sc + 1.0)
                if soft_policy is not None:
                    adj -= _reroll_penalty(nt, info, cur_pool, next_pool)
                ranked.append((adj, int(idx), info, nt, float(probs[idx]), next_pool))
                if len(ranked) >= 48:
                    break

            if missing_axes:
                decay_ax = max(0.45, 1.0 - 0.10 * real_step)
                ax_boost = {"setting": 0.90 * decay_ax, "outfit": 0.60 * decay_ax, "action": 0.55 * decay_ax}
                ax_floor = {"setting": max(floor, 0.008), "outfit": max(floor, 0.012), "action": max(floor, 0.012)}
                ax_masks = {"setting": st["skel_setting"], "outfit": st["skel_outfit"], "action": st["skel_action"]}
                seen_ranked = {r[1] for r in ranked}
                ax_counts = {ax: 0 for ax in missing_axes}
                boosted_ranked = []
                for adj_r, idx_r, info_r, nt_r, prob_r, np_r in ranked:
                    b_add = 0.0
                    for ax in missing_axes:
                        if ax_masks[ax][idx_r]:
                            ax_counts[ax] += 1
                            b_add = max(b_add, ax_boost[ax])
                    boosted_ranked.append((adj_r + b_add, idx_r, info_r, nt_r, prob_r, np_r))
                ranked = boosted_ranked
                for ax in missing_axes:
                    if ax_counts[ax] >= 2:
                        continue
                    elig = ax_masks[ax] & (probs >= ax_floor[ax]) & (scores > -1e8)
                    if theme_scores is not None:
                        elig = elig & (theme_scores > -0.45)
                    cand_ax = np.flatnonzero(elig)
                    if not cand_ax.size:
                        continue
                    order_ax = cand_ax[np.argsort(-scores[cand_ax])[:10]]
                    added_ax = 0
                    for idx_a in order_ax:
                        ia = int(idx_a)
                        if ia in seen_ranked:
                            continue
                        info_a, nt_a, next_pool_a = _valid_info(tags_list[ia], cur_pool, cur_excl, cur_imp, cur_has_garment)
                        if info_a is None or next_pool_a is None:
                            continue
                        adj_a = float(scores[ia]) + ax_boost[ax]
                        cw_a = info_a["words"]
                        if cw_a:
                            for pw, prev_sec, prev_is_seed in chain_words:
                                if cw_a <= pw:
                                    adj_a -= 1.85
                                    break
                                if pw <= cw_a and (not prev_is_seed) and info_a["section"] == prev_sec:
                                    adj_a -= 0.95
                                    break
                        sub_a = info_a["sub"]
                        if sub_a and sub_a not in _GENERIC_SUBS and chain_sub_cnt[sub_a] > 0:
                            adj_a -= 0.85 * chain_sub_cnt[sub_a]
                        cpen_a = chain_cos_pen.get(nt_a)
                        if cpen_a:
                            adj_a -= cpen_a
                        if avoid_set and nt_a in avoid_set:
                            rep_a = 2.45 if info_a["mutex"] in _MAIN_AVOID_MUTEX else (1.80 if step_i < 2 else (1.05 if step_i < 5 else 0.45))
                            if rank_policy is not None and step_i >= 2:
                                rep_a = rank_policy.repeat_penalty(nt_a, info_a, rep_a)
                            adj_a -= rep_a
                        if rank_policy is not None:
                            adj_a += rank_policy.adjustment(nt_a, info_a, step_i, float(theme_scores[ia]) if theme_scores is not None else 0.0)
                        if soft_policy is not None:
                            adj_a -= _reroll_penalty(nt_a, info_a, cur_pool, next_pool_a)
                        ranked.append((adj_a, ia, info_a, nt_a, float(probs[ia]), next_pool_a))
                        seen_ranked.add(ia)
                        added_ax += 1
                        if ax_counts[ax] + added_ax >= 3:
                            break

            if not ranked:
                break

            ranked.sort(key=lambda x: -x[0])

            # 2. 兩段式劇本分叉抽樣（seed > 0）：
            #    - 第 1~2 步（開局定調）：在合理機率（p >= 0.025）前 16 名中寬鬆抽樣，裂變截然不同的主題場景；
            #    - 第 3~6 步（鋪陳展開）：收窄至 Top-6 順著新主軸發展；
            #    - 第 7 步起（細節收斂）：Top-3 低溫鎖定，確保整組 15~50 張牌內部高度連貫。
            opening: list = []
            if p_empty is not None and step_i < 2:
                opening = rank_policy.opening(
                    step_i, ranked, picked_records[0][2] if picked_records else None,
                    p_starters if p_opening is None else p_opening, p_empty,
                )
                if opening and look is not None:
                    # 開場候選常只有兩三張，剛好都出過就只能重複：後面幾名低一點分也列進來。
                    have = {r[1] for r in opening}
                    more = [r for r in ranked if r[4] >= 0.012][:8]
                    opening = sorted([*opening, *((r[0] - 2.0, *r[1:]) for r in more if r[1] not in have)], key=lambda r: -r[0])
            if rng is not None and len(ranked) > 1:
                if opening:
                    pool_cands = opening
                    top_k = len(pool_cands)
                    temp = 1.05 * temp_mul
                elif step_i < 2:
                    pool_cands = [r for r in ranked if r[4] >= 0.012] or ranked
                    top_k = min(24 if temp_mul > 1.05 else 16, len(pool_cands))
                    temp = 1.05 * temp_mul
                elif over is not None and rating_k in ("general", "sensitive") and step_i < 12:
                    pool_cands = ranked
                    top_k = min(10 if step_i < 6 else 6, len(pool_cands))
                    temp = (0.80 if step_i < 6 else 0.45) * min(1.15, temp_mul)
                elif step_i < 6:
                    pool_cands = ranked
                    top_k = min(8 if temp_mul > 1.05 else 6, len(pool_cands))
                    temp = 0.55 * temp_mul
                else:
                    pool_cands = ranked
                    top_k = min(3, len(pool_cands))
                    temp = 0.28 * min(1.15, temp_mul)
                if use_v8_decode:
                    pool_cands, top_k, temp = _v8_min_p(pool_cands, step_i, temp_mul)
                top_sc = np.asarray([r[0] for r in pool_cands[:top_k]], dtype=np.float64)
                scaled = (top_sc - top_sc[0]) / temp
                w_p = np.exp(np.clip(scaled, -20.0, 0.0))
                if lead_open and step_i < 2:
                    w_p *= _open_odds(pool_cands[:top_k])
                w_p /= w_p.sum()
                pick_i = int(rng.choice(top_k, p=w_p))
                chosen = pool_cands[pick_i]
            else:
                chosen = ranked[0]

            _adj, p_idx, info, nt, prob_val, next_pool = chosen
            _place(p_idx, info, nt, prob_val, next_pool, real_step)

        # v5.5 單批次 Top-3 留一法草稿自檢（僅針對第 3 步後的 AI 草稿牌，絕不動使用者起手牌或前 2 步定調骨幹）：
        # 1. 優先檢查「與同組其他牌構成泛稱重疊（cw <= pw）」的草稿，再依原始機率由低到高補滿 3 張；
        # 2. 以完整 _sim_apply_pin 重建剩餘池約束（附帶牌保底不丟）；
        # 3. 每輪最多套用 1 筆最高增益的語意替換，避免根據舊草稿同時換多張造成二次衝突。
        if (
            refine
            and m.get("version", 1) >= 4
            and len(picked_records) >= 5
            and len(cur_idxs) <= _MAX_MODEL_TOKENS
            and len(picked_records) > max(2, len(forced))
        ):
            def _is_redundant_generic(pos_i: int) -> bool:
                cw = picked_records[pos_i][1]["words"]
                if not cw:
                    return False
                for t in init_lex_pool:
                    ti = by_tag.get(t)
                    if ti and ti["words"] and cw <= ti["words"]:
                        return True
                for oj, (_oidx, oinfo, _ont, _op) in enumerate(picked_records):
                    if oj != pos_i and oinfo["words"] and cw <= oinfo["words"]:
                        return True
                return False

            suspect_order = sorted(
                range(max(2, len(forced)), len(picked_records)),
                key=lambda i: (0 if _is_redundant_generic(i) else 1, picked_records[i][3]),
            )[:3]
            loo_seqs = []
            for pos in suspect_order:
                rm_at = n_anchors_init + pos
                loo_seqs.append(cur_idxs[:rm_at] + cur_idxs[rm_at + 1 :])
            z_batch = _forward_v4_batch(
                m, loo_seqs, req_heat, req_rating, req_era, n_anchors_init, req_qual, oov_idxs
            )
            if v9_cont_cal and m.get("version", 1) >= 7 and m.get("cal_cont_mode") in ("c1", "c2"):
                z_batch = z_batch.copy()
                for bi, sq in enumerate(loo_seqs):
                    z_batch[bi] = _v9_cont_cal_row(z_batch[bi], m, sq, n_anchors_init, oov_idxs)
            z_batch = _calibrate_asl(z_batch)
            if suppressed_mask is not None:
                z_batch[:, suppressed_mask] = -1e9
            if z_anchor is not None:
                z_batch = z_anchor[None, :] + draft_beta * (z_batch - z_anchor[None, :])
            p_batch = 1.0 / (1.0 + np.exp(-np.clip(z_batch, -20.0, 20.0)))
            alpha_ref = _MODE_ALPHA[mode_l]
            _rd_ref = (
                _v9_rank_delta(m, _h_last_chain, None, scale=v9_rank_scale)
                if (v9_rank and v9_rank_full and m.get("version", 1) >= 7 and m.get("rank_wg") is not None and v9_rank_scale != 0.0)
                else None
            )

            best_swap = None  # (gain, pos, new_idx, new_info, new_nt, new_p)
            for bi, pos in enumerate(suspect_order):
                old_idx, old_info, old_nt, _old_prob = picked_records[pos]
                # 自檢會把 playing piano 中的 piano 判成泛稱，不能讓它又被換掉。
                if rank_policy is not None and rank_policy.instruments and (
                    old_nt in rank_policy.instruments or not rank_policy.instruments.isdisjoint(old_info["implies"])
                ):
                    continue
                p_loo = float(p_batch[bi, old_idx])
                is_gen_dup = _is_redundant_generic(pos)
                if (not is_gen_dup) and p_loo >= 0.012:
                    continue
                if is_gen_dup and p_loo >= 0.12:
                    continue
                # 以「其餘所有牌」重建完整 applyPin 合法約束（含共享附帶牌），只換成顯著更合理且通過全部護欄的候選
                other_pool = set(init_lex_pool)
                other_excl = set(excl_set)
                other_imp = set(implied_set)
                other_has_garment = pool_has_garment
                other_words: list[tuple[set[str], str, bool]] = [
                    (by_tag[t]["words"], by_tag[t]["section"], True)
                    for t in norm_pool
                    if t in by_tag and by_tag[t]["words"]
                ]
                for oj, (_oidx, oinfo, ont, _op) in enumerate(picked_records):
                    if oj == pos:
                        continue
                    sim_o = _sim_apply_pin(
                        meta,
                        other_pool,
                        ont,
                        keep_mutex=keep_mutex,
                        companions=companions,
                        era_mix=era_mix,
                    )
                    added_o = sim_o - other_pool
                    other_pool = sim_o
                    other_excl |= added_o
                    for at in added_o:
                        ai = by_tag.get(at)
                        if ai:
                            if _is_garment_clothing(ai):
                                other_has_garment = True
                            for imp in ai["implies"]:
                                other_imp.add(imp)
                    if oinfo["words"]:
                        other_words.append((oinfo["words"], oinfo["section"], False))
                other_excl.add(old_nt)

                pb = p_batch[bi]
                sc_b = _score_probs(pb, alpha_ref)
                if _rd_ref is not None:
                    sc_b = sc_b + _rd_ref
                min_rep_p = max(floor, 0.10, p_loo * (3.0 if is_gen_dup else 6.0))
                sc_b = np.where(pb >= min_rep_p, sc_b, -1e9)
                if sec_mask is not None:
                    sc_b = np.where(sec_mask, sc_b, -1e9)
                if rerank is not None:
                    rerank.adjust(sc_b, pb, pos)
                worn = _look_cost(other_pool) if look is not None or hands is not None else None
                if worn is not None:
                    sc_b = sc_b - worn
                top_r = np.argpartition(-sc_b, min(len(sc_b) - 1, 96))[:96]
                top_r = top_r[np.argsort(-sc_b[top_r])]
                best_rep = None
                for cidx in top_r:
                    if sc_b[cidx] <= -1e8:
                        break
                    cinfo, cnt, cnext = _valid_info(
                        tags_list[int(cidx)], other_pool, other_excl, other_imp, other_has_garment
                    )
                    if cinfo is None:
                        continue
                    adj_r = float(sc_b[cidx])
                    cw_r = cinfo["words"]
                    if cw_r:
                        for pw, psec, pseed in other_words:
                            if cw_r <= pw:
                                adj_r -= 1.85
                                break
                            if pw <= cw_r and (not pseed) and cinfo["section"] == psec:
                                adj_r -= 0.95
                                break
                    if avoid_set:
                        if cnt in avoid_set:
                            rep = 2.45 if cinfo["mutex"] in _MAIN_AVOID_MUTEX else 0.90
                            adj_r -= rank_policy.repeat_penalty(cnt, cinfo, rep) if rank_policy is not None else rep
                        elif avoid_main_words and cinfo["mutex"] in _MAIN_AVOID_MUTEX and cw_r:
                            for aw, amx in avoid_main_words:
                                if cinfo["mutex"] == amx and aw <= cw_r:
                                    adj_r -= 1.85
                                    break
                    if lead_repeat and cnt in lead_seen:
                        adj_r -= lead_repeat * (1.0 - plan.lead_relief * _on_theme(cidx))
                    if balance:
                        adj_r += _balance_adj(cidx, cinfo["section"], old_info["section"])
                    if soft_policy is not None:
                        adj_r -= _reroll_penalty(cnt, cinfo, other_pool, cnext)
                    cand_tuple = (adj_r, int(cidx), cinfo, cnt, float(pb[cidx]))
                    if best_rep is None or cand_tuple[0] > best_rep[0]:
                        best_rep = cand_tuple
                if best_rep is not None:
                    _radj, new_idx, new_info, new_nt, new_p = best_rep
                    gain = (new_p / max(p_loo, 1e-4)) * (1.5 if is_gen_dup else 1.0)
                    if worn is not None:  # 換掉舊畫面多加分，換成舊畫面少加分；不划算就不換
                        gain *= math.exp(float(worn[old_idx] - worn[new_idx]))
                        if gain <= 1.0:
                            continue
                    if best_swap is None or gain > best_swap[0]:
                        best_swap = (gain, pos, new_idx, new_info, new_nt, new_p)

            if best_swap is not None:
                _gain, pos, new_idx, new_info, new_nt, new_p = best_swap
                picked_records[pos] = (new_idx, new_info, new_nt, new_p)
                cur_idxs[n_anchors_init + pos] = new_idx
                items[pos] = {
                    "tag": new_info["tag"],
                    "zh": new_info["zh"],
                    "section": new_info["section"],
                    "group": new_info["group"],
                    "prob": round(new_p, 4),
                    "step": pos + 1,
                    "refined": True,
                }
    else:
        logits = _run_logits(in_idxs)
        _h_cur = getattr(_THREAD_STATE, "last_h", None)
        probs = 1.0 / (1.0 + np.exp(-np.clip(logits, -20.0, 20.0)))
        alpha = 0.05 if (not in_idxs and not oov_idxs) else _MODE_ALPHA[mode_l]
        scores = _score_probs(probs, alpha)
        if v9_rank and m.get("version", 1) >= 7 and m.get("rank_wg") is not None and v9_rank_scale != 0.0:
            _rd = _v9_rank_delta(m, _h_cur, None, scale=v9_rank_scale)
            if _rd is not None:
                scores = scores + _rd
        scores = np.where(probs >= floor, scores, -1e9)
        if sec_mask is not None:
            scores = np.where(sec_mask, scores, -1e9)

        if rng is not None:
            # 平行模式換一批：對上一批看過的詞降權 ＋ 加輕微 Gumbel 雜訊重新洗牌
            if avoid_set:
                for at in avoid_set:
                    aidx = tag2idx.get(at)
                    if aidx is not None and scores[aidx] > -1e8:
                        scores[aidx] -= 1.2
            noise = rng.gumbel(0.0, 0.55 * temp_mul, size=scores.shape).astype(np.float32)
            scores = np.where(scores > -1e8, scores + noise, scores)

        k_pre = min(len(scores), 500)
        cand_idxs = np.argpartition(-scores, k_pre - 1)[:k_pre]
        cand_idxs = cand_idxs[np.argsort(-scores[cand_idxs])]

        cap = max(1, min(60, int(limit or 24)))
        for idx in cand_idxs:
            if scores[idx] <= -1e8:
                break
            info, _nt, _next_p = _valid_info(tags_list[int(idx)], init_lex_pool, excl_set, implied_set, pool_has_garment)
            if info is None:
                continue
            items.append(
                {
                    "tag": info["tag"],
                    "zh": info["zh"],
                    "section": info["section"],
                    "group": info["group"],
                    "prob": round(float(probs[idx]), 4),
                }
            )
            if len(items) >= cap:
                break

    if only is None and plan is not None and chain and forced and len(items) > len(forced):
        items.insert(0, items.pop(len(forced)))  # 主題牌排最前面
    elapsed_ms = (time.monotonic() - t0) * 1000.0
    oov_names = m.get("oov_tags")
    cap_oov_init = min(_MAX_OOV_FED, max(0, _MAX_MODEL_TOKENS - min(len(in_idxs), _MAX_MODEL_TOKENS)))
    oov_fed = oov_idxs[:cap_oov_init]
    oov_matched = [str(oov_names[i]) for i in oov_fed] if (oov_names is not None and oov_fed) else []
    return {
        "ok": True,
        "available": True,
        "version": int(m.get("version", 1)),
        "hasDarkroom": darkroom_path.is_file(),
        "hasQualityCond": bool(m.get("qual_emb") is not None),
        "oovUsed": len(oov_fed),
        "oovMatched": len(oov_idxs),
        "oovTags": oov_matched,
        "style": "darkroom" if (style == "darkroom" and darkroom_path.is_file()) else "base",
        "chain": bool(chain),
        "ms": round(elapsed_ms, 2),
        "items": items,
    }
