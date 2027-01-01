"""牌組（web6／web7）：把一組常用的牌取個名字存起來，墨池、疊印台一點就套用。

只存牌（詞庫裡的字）跟名字，不存規則：套用時尺度、時代、人物照當下的設定。
所有裝置（手機、電腦）共用這一份；一份 JSON，幾十組也只有幾 KB。

偏好角色（web6/fav-chars.js 的名單）也存在這裡（data/fav_chars.json）：以前只存在瀏覽器，
清掉瀏覽器資料、換台電腦就沒了。
偏好卡牌（web6/hand.js 的托盤，data/fav_hand.json）也一樣：所有裝置、墨池／卡冊／疊印台共用一份
（2026-11-18 以前只存在瀏覽器，而且疊印台自己一份）。跟偏好角色同一套存法（_load_list／_save_list），
多記一個順序（托盤可以排順序）。
"""

from __future__ import annotations

import json
import os
import re
import shutil
import threading
import time
import uuid
from pathlib import Path

import card_usage
import file_lock

ROOT = Path(__file__).resolve().parent
DECKS_PATH = Path(os.environ.get("CARD_DECKS_PATH") or ROOT / "data" / "card_decks.json")

FAV_CHARS_PATH = Path(os.environ.get("CARD_FAV_CHARS_PATH") or ROOT / "data" / "fav_chars.json")
FAV_HAND_PATH = Path(os.environ.get("CARD_FAV_HAND_PATH") or ROOT / "data" / "fav_hand.json")
AI_FILL_SKIP_PATH = Path(os.environ.get("CARD_AI_FILL_SKIP_PATH") or FAV_HAND_PATH.parent / "ai_fill_skip.json")

MAX_DECKS = 200
MAX_FAV_CHARS = 3000
MAX_TAGS = 60
MAX_NAME = 40
_ID_RE = re.compile(r"^[a-z0-9-]{4,40}$")

_LOCK = threading.Lock()


class DeckError(ValueError):
    def __init__(self, message: str, bad: list | None = None):
        super().__init__(message)
        self.bad = bad or []


class DeckConflict(DeckError):
    def __init__(self, message: str, code: str, current: dict | None):
        super().__init__(message)
        self.code = code
        self.current = current


def _coerce_decks(data):
    """舊格式能轉就轉：最外層就是陣列，或 decks 是 {id: 牌組}。轉不成的交給 _recover_shape，不能當成空的。"""
    if isinstance(data, list):
        return {"v": 1, "decks": data}
    if isinstance(data, dict) and isinstance(data.get("decks"), dict):
        vals = list(data["decks"].values())
        if all(isinstance(v, dict) for v in vals):
            return {**data, "decks": vals}
    return data


def _decks_ok(data) -> bool:
    data = _coerce_decks(data)
    return isinstance(data, dict) and isinstance(data.get("decks"), list)


def _recover_shape():
    """JSON 讀得懂、樣子卻不對（例如 {"decks": {"old": [...]}}）：不能當成沒有牌組。
    下一次存會用空的那份把正本和 .bak 一起蓋掉。壞的改名留著，試 .bak；不行就丟 StoreCorrupt，這一次不存。"""
    path = DECKS_PATH
    stamp = time.strftime("%Y%m%d-%H%M%S")
    aside = path.with_name(f"{path.name}.corrupt-{stamp}")
    n = 2
    while aside.exists():
        aside = path.with_name(f"{path.name}.corrupt-{stamp}-{n}")
        n += 1
    try:
        shutil.copyfile(path, aside)
    except OSError:
        pass
    bak = file_lock.backup_path(path)
    try:
        data = json.loads(bak.read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeDecodeError):
        data = None
    if _decks_ok(data):
        # 換回備份失敗（檔案被占用）：跟讀不到一樣回 503，這次不存；不要變成 500。
        try:
            shutil.copyfile(bak, path)
        except OSError as exc:
            raise file_lock.StoreCorrupt(f"伺服器換不回牌組的備份（{path.name}）：{exc}") from None
        print(f"[存檔] {path.name} 樣子不對，已用 {bak.name} 換回（壞的留在 {aside.name}）", flush=True)
        return _coerce_decks(data)
    try:
        path.unlink()
    except OSError:
        pass
    raise file_lock.StoreCorrupt(
        f"伺服器上的牌組存檔（{path.name}）樣子不對，也沒有能用的備份。"
        f"那份改名成 {aside.name} 留著；之後存的會從空的開始。"
    )


def _read() -> list[dict]:
    # 讀不懂的檔不能當成空的：下一次存牌組會用空的那份把整份蓋掉。先試 .bak，再不行丟 StoreCorrupt（伺服器回 503）。
    # 檔案不存在才是第一次用。讀不到（檔案被占用）這一次不存，正本和 .bak 都不動。
    try:
        data = file_lock.read_json(DECKS_PATH, label="牌組")
    except OSError as exc:
        raise file_lock.StoreCorrupt(f"伺服器讀不到牌組的存檔（{DECKS_PATH.name}）：{exc}") from None
    if data is None:
        try:
            DECKS_PATH.stat()
        except FileNotFoundError:
            return []
        except OSError as exc:
            raise file_lock.StoreCorrupt(f"伺服器讀不到牌組的存檔（{DECKS_PATH.name}）：{exc}") from None
    if not _decks_ok(data):
        data = _recover_shape()
    else:
        data = _coerce_decks(data)
    out = []
    for d in data.get("decks") or []:
        if not isinstance(d, dict) or not _ID_RE.match(str(d.get("id") or "")):
            continue
        # 詞庫換過名的字：舊名換成新名（card_usage.rename 讀 lexicon.json 的 renamed）。
        tags = list(dict.fromkeys(card_usage.rename(str(t)) for t in d.get("tags") or [] if isinstance(t, str)))[:MAX_TAGS]
        out.append({
            "id": d["id"],
            "name": str(d.get("name") or "")[:MAX_NAME] or "未命名",
            "tags": tags,
            "weights": _clean_weights(d.get("weights"), tags),
            "createdAt": int(d.get("createdAt") or 0),
            "updatedAt": int(d.get("updatedAt") or 0),
        })
    return out


def _clean_weights(raw, tags: list[str]) -> dict:
    """份量（weights.js）：只留牌組裡有的牌、0.5～1.5、一位小數、不是 1 的。"""
    out = {}
    if isinstance(raw, dict):
        keep = set(tags)
        for t, w in raw.items():
            t = card_usage.rename(str(t))
            if t not in keep or isinstance(w, bool) or not isinstance(w, (int, float)):
                continue
            n = round(float(w), 1)
            if 0.5 <= n <= 1.5 and n != 1:
                out[t] = n
    return out


def _write(decks: list[dict]) -> None:
    file_lock.write_text(DECKS_PATH, json.dumps({"v": 1, "decks": decks}, ensure_ascii=False, separators=(",", ":")))


def _sorted(decks: list[dict]) -> list[dict]:
    # 最近改過的在前；同一毫秒的（連按兩次）後存的在前。
    order = sorted(enumerate(decks), key=lambda p: (p[1]["updatedAt"], p[0]), reverse=True)
    return [d for _, d in order]


def load() -> list[dict]:
    with _LOCK, file_lock.locked(DECKS_PATH):
        return _sorted(_read())


def save(payload: dict) -> dict:
    """新建不帶 id；更新要帶讀到的 updatedAt；刪除後復原才帶 restore: true。"""
    if not isinstance(payload, dict):
        raise DeckError("要是物件")
    name = " ".join(str(payload.get("name") or "").split())[:MAX_NAME]
    if not name:
        raise DeckError("牌組要有名字")
    raw = payload.get("tags")
    if not isinstance(raw, list):
        raise DeckError("tags 要是陣列")
    known = card_usage._known_tags()
    tags, seen, bad = [], set(), []
    for t in raw:
        tag = card_usage.rename(t) if isinstance(t, str) else ""
        if not tag.strip() or tag.startswith("custom:") or (known and tag not in known):
            bad.append(t)
        elif tag not in seen:
            seen.add(tag)
            tags.append(tag)
    if bad:
        raise DeckError("牌組只能存詞庫裡的牌", bad)
    if not tags:
        raise DeckError("牌組裡至少要有一張詞庫裡的牌")
    if len(tags) > MAX_TAGS:
        raise DeckError(f"牌組最多 {MAX_TAGS} 張", tags[MAX_TAGS:])
    rid = str(payload.get("id") or "")
    if rid and not _ID_RE.fullmatch(rid):
        raise DeckError("牌組 id 不對")
    seen_at = payload.get("updatedAt")
    restore = bool(rid) and payload.get("restore") is True
    # 舊版面（web7 的牌組面板）不帶 updatedAt、也不帶 restore：照以前的規矩（有就覆寫、沒有就照 id 建回來），
    # 不然那邊改名、刪掉後按「復原」全部變成 409。帶了 updatedAt 的（web6）才嚴格核對版本。
    legacy = "updatedAt" not in payload and "restore" not in payload
    with _LOCK, file_lock.locked(DECKS_PATH):
        decks = _read()
        hit = next((d for d in decks if d["id"] == rid), None) if rid else None
        now = int(time.time() * 1000)
        weights = _clean_weights(payload.get("weights"), tags)
        if hit:
            # 復原只准補回已刪項目；重送復原也不能覆蓋目前這一組。
            if not legacy and (restore or type(seen_at) is not int or seen_at != hit["updatedAt"]):
                raise DeckConflict("這組牌已在別處變更。草稿還在，請重新載入或另存一組。", "stale", hit)
            hit.update(name=name, tags=tags, weights=weights, updatedAt=max(now, hit["updatedAt"] + 1))
            deck = hit
        else:
            if rid and not restore and not legacy:
                raise DeckConflict("這組牌已在別處刪除。草稿還在，請重新載入或另存一組。", "gone", None)
            if len(decks) >= MAX_DECKS:
                raise DeckError(f"牌組最多 {MAX_DECKS} 組，先刪掉一些")
            deck = {
                "id": rid or "d-" + uuid.uuid4().hex[:12],
                "name": name,
                "tags": tags,
                "weights": weights,
                "createdAt": int(payload.get("createdAt") or 0) or now,
                "updatedAt": max(now, seen_at + 1) if restore and type(seen_at) is int else now,
            }
            decks.append(deck)
        _write(decks)
        return {"deck": deck, "decks": _sorted(decks)}


# ---------- 偏好角色 ----------


def _clean_fav(raw, limit=MAX_FAV_CHARS) -> list[str]:
    out, seen = [], set()
    for t in raw if isinstance(raw, list) else []:
        if not isinstance(t, str):
            continue
        t = card_usage.rename(t.strip())
        if t and len(t) <= 200 and t not in seen:
            seen.add(t)
            out.append(t)
    return out[:limit]


def _read_list(path: Path, label: str) -> dict | None:
    # 只在缺檔時開放第一次搬移；讀不了時不能請瀏覽器拿舊快取補上來。
    data = file_lock.read_json(path, label=label)
    if data is None:
        # read_json 也會把 JSON 的 null 讀成 None；只有確定檔案不存在才算沒存過。
        try:
            path.stat()
        except FileNotFoundError:
            return None
    if not (isinstance(data, dict) and isinstance(data.get("tags"), list)):
        raise file_lock.StoreCorrupt(f"伺服器上的{label}存檔格式不對。")
    return data


def _load_list(path: Path, label: str, *, clean=_clean_fav) -> dict:
    with _LOCK, file_lock.locked(path):
        data = _read_list(path, label)
        if data is None:
            return {"tags": [], "saved": False, "at": 0}
        return {"tags": clean(data["tags"]), "saved": True, "at": int(data.get("at") or 0)}


def _save_list(path: Path, label: str, payload: dict, *, clean=_clean_fav) -> dict:
    """兩種：
    - {"add": [...], "remove": [...], "order": [...]?}：套在伺服器現在那份上（新加的放最前面）。手機、電腦同時改，
      兩邊的都留著；以前只有整份換掉，後送的那台把先送的那台加的蓋掉。
      order（偏好卡牌：托盤排過順序）：照它排，它裡面沒有的（別台剛加的）留在最前面。
    - {"tags": [...]}：整份名單換掉（空陣列＝清空，也算存過）。舊版網頁、第一次把這台的搬上來用。
    """
    if not isinstance(payload, dict):
        raise DeckError("要是物件")
    ops = isinstance(payload.get("add"), list) or isinstance(payload.get("remove"), list) or isinstance(payload.get("order"), list)
    if not ops and not isinstance(payload.get("tags"), list):
        raise DeckError("tags 要是陣列")
    if not ops and payload["tags"] and not clean(payload["tags"]):
        # 整份換掉卻一個能用的牌名都沒有（送成物件、數字）：多半是送錯東西，不能拿它把名單清空。
        # 要清空就送空陣列。
        raise DeckError("tags 裡沒有一個是牌名")
    now = int(time.time() * 1000)
    fresh = False
    with _LOCK, file_lock.locked(path):
        if ops:
            current = _read_list(path, label)
            # 原本沒有名單（換了一份資料夾、檔案被刪掉）卻只收到改動：回 fresh，網頁會把它那整份合起來再送一次。
            fresh = current is None
            have = [] if fresh else clean(current["tags"])
            gone = set(clean(payload.get("remove")))
            added = [t for t in clean(payload.get("add")) if t not in gone]
            tags = clean(added + [t for t in have if t not in gone])
            order = clean(payload.get("order")) if isinstance(payload.get("order"), list) else None
            if order:
                rank = {t: i for i, t in enumerate(order)}
                tags = [t for t in tags if t not in rank] + sorted((t for t in tags if t in rank), key=rank.get)
        else:
            tags = clean(payload["tags"])
        file_lock.write_text(path, json.dumps({"v": 1, "at": now, "tags": tags}, ensure_ascii=False, separators=(",", ":")))
    return {"tags": tags, "saved": True, "at": now, **({"fresh": True} if fresh else {})}


# 排除清單可跨整份詞庫，不能用偏好角色的張數上限截斷舊資料。
def _clean_skip(raw) -> list[str]:
    return _clean_fav(raw, limit=None)


def load_ai_fill_skip() -> dict:
    return _load_list(AI_FILL_SKIP_PATH, "補牌跳過清單", clean=_clean_skip)


def save_ai_fill_skip(payload: dict) -> dict:
    return _save_list(AI_FILL_SKIP_PATH, "補牌跳過清單", payload, clean=_clean_skip)


def load_fav_chars() -> dict:
    """{"tags": [...新加的在前], "saved": 伺服器上有沒有存過, "at": 最後存的時間（毫秒）}。
    沒存過才回 saved=False：瀏覽器會把它自己那份搬上來。"""
    return _load_list(FAV_CHARS_PATH, "偏好角色")


def load_fav_hand() -> dict:
    """偏好卡牌（托盤上的牌，照托盤的順序）。樣子跟 load_fav_chars 一樣。"""
    return _load_list(FAV_HAND_PATH, "偏好卡牌")


def save_fav_hand(payload: dict) -> dict:
    return _save_list(FAV_HAND_PATH, "偏好卡牌", payload)


def save_fav_chars(payload: dict) -> dict:
    """偏好角色：照增減套上去，或整份換掉（_save_list）。"""
    return _save_list(FAV_CHARS_PATH, "偏好角色", payload)


# ---------- 偏好卡牌的群組 ----------
# 托盤上方一排膠囊（2026-12-04 專案主）：偏好卡牌自己的分類，跟卡冊群組（抽牌池）無關、不影響抽牌。
# 一組可以放不同花色的牌，一張牌可以在好幾組（像標籤）。所有裝置、房間共用一份。
# 寫入一律是「改動」（ops），伺服器照順序套在它現在那份上：手機、電腦同時改，兩邊的都留著；
# 同一個改動送兩次結果一樣（斷線重送不會多出東西）。網頁那邊是同一套規則（web6/fav-groups.js 的 applyOp）。

FAV_GROUP_COLORS = ("ink", "vermilion", "indigo", "jade", "ochre", "plum", "teal", "rose")
MAX_FAV_GROUPS = 60
MAX_FAV_GROUP_TAGS = 3000
MAX_FAV_GROUP_NAME = 24
MAX_FAV_GROUP_OPS = 200


def _fav_groups_path() -> Path:
    # 沒另外指定時放在偏好卡牌旁邊：測試、沙箱把偏好卡牌指到暫存資料夾時，群組也跟著過去，不會寫到真的 data/。
    return Path(os.environ.get("CARD_FAV_GROUPS_PATH") or FAV_HAND_PATH.parent / "fav_groups.json")


def _fav_group_name(raw) -> str:
    name = " ".join(str(raw or "").split())[:MAX_FAV_GROUP_NAME]
    if not name:
        raise DeckError("群組要有名字")
    return name


def _fav_group_color(raw) -> str:
    return raw if raw in FAV_GROUP_COLORS else FAV_GROUP_COLORS[0]


def _fav_group_id(raw) -> str:
    if not isinstance(raw, str) or not _ID_RE.match(raw):
        raise DeckError("群組 id 不對")
    return raw


def _clean_fav_group(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    try:
        return {
            "id": _fav_group_id(raw.get("id")),
            "name": _fav_group_name(raw.get("name")),
            "color": _fav_group_color(raw.get("color")),
            "tags": _clean_fav(raw.get("tags"))[:MAX_FAV_GROUP_TAGS],
        }
    except DeckError:
        return None


def _clean_fav_groups(raw) -> list[dict]:
    out, seen = [], set()
    for g in raw if isinstance(raw, list) else []:
        g = _clean_fav_group(g)
        if g and g["id"] not in seen:
            seen.add(g["id"])
            out.append(g)
    return out[:MAX_FAV_GROUPS]


def _apply_fav_group_op(groups: list[dict], op) -> list[dict]:
    """套一個改動，回傳新的一份。別台已經刪掉的群組收到改名、加牌：略過（不救活）。"""
    if not isinstance(op, dict):
        raise DeckError("改動要是物件")
    kind = op.get("op")
    by_id = {g["id"]: g for g in groups}
    if kind == "create":
        gid = _fav_group_id(op.get("id"))
        if gid in by_id:
            return groups
        if len(groups) >= MAX_FAV_GROUPS:
            raise DeckError(f"群組最多 {MAX_FAV_GROUPS} 個")
        return groups + [{"id": gid, "name": _fav_group_name(op.get("name")), "color": _fav_group_color(op.get("color")), "tags": _clean_fav(op.get("tags"))[:MAX_FAV_GROUP_TAGS]}]
    if kind == "restore":
        # 刪掉之後按「復原」：整組照原本的 id 放回原本的位置。
        g = _clean_fav_group(op.get("group"))
        if not g:
            raise DeckError("要復原的群組不對")
        if g["id"] in by_id or len(groups) >= MAX_FAV_GROUPS:
            return groups
        at = op.get("at")
        at = at if isinstance(at, int) and 0 <= at <= len(groups) else len(groups)
        return groups[:at] + [g] + groups[at:]
    if kind == "delete":
        gid = _fav_group_id(op.get("id"))
        return [g for g in groups if g["id"] != gid]
    if kind == "order":
        ids = [i for i in (op.get("ids") or []) if isinstance(i, str)] if isinstance(op.get("ids"), list) else []
        rank = {gid: i for i, gid in enumerate(ids)}
        # 這台的順序裡沒有的（別台剛建的）留在最後面。
        return sorted((g for g in groups if g["id"] in rank), key=lambda g: rank[g["id"]]) + [g for g in groups if g["id"] not in rank]
    if kind == "drop":
        # 牌從托盤拿掉：從所有群組拿掉。
        gone = set(_clean_fav(op.get("tags")))
        return [{**g, "tags": [t for t in g["tags"] if t not in gone]} for g in groups]
    if kind in ("rename", "color", "add", "remove"):
        gid = _fav_group_id(op.get("id"))
        if gid not in by_id:
            return groups
        out = []
        for g in groups:
            if g["id"] == gid:
                g = dict(g)
                if kind == "rename":
                    g["name"] = _fav_group_name(op.get("name"))
                elif kind == "color":
                    g["color"] = _fav_group_color(op.get("color"))
                elif kind == "add":
                    have = set(g["tags"])
                    g["tags"] = (g["tags"] + [t for t in _clean_fav(op.get("tags")) if t not in have])[:MAX_FAV_GROUP_TAGS]
                else:
                    gone = set(_clean_fav(op.get("tags")))
                    g["tags"] = [t for t in g["tags"] if t not in gone]
            out.append(g)
        return out
    raise DeckError("不認得的改動")


def _read_fav_groups(path: Path) -> list[dict]:
    data = file_lock.read_json(path, label="偏好卡牌群組")
    if data is None:
        try:
            path.stat()
        except FileNotFoundError:
            return []
        except OSError as exc:
            raise file_lock.StoreCorrupt(f"伺服器讀不到偏好卡牌群組的存檔（{path.name}）：{exc}") from None
    if not (isinstance(data, dict) and isinstance(data.get("groups"), list)):
        raise file_lock.StoreCorrupt("伺服器上的偏好卡牌群組存檔格式不對。")
    return _clean_fav_groups(data["groups"])


def load_fav_groups() -> dict:
    """{"groups": [{id, name, color, tags}...照膠囊的順序], "colors": 可以選的顏色}"""
    path = _fav_groups_path()
    with _LOCK, file_lock.locked(path):
        return {"groups": _read_fav_groups(path), "colors": list(FAV_GROUP_COLORS)}


def save_fav_groups(payload: dict) -> dict:
    """{"ops": [改動...]}：照順序套上去，存起來，回完整的一份。有一個改動不對就整批不存。"""
    if not isinstance(payload, dict) or not isinstance(payload.get("ops"), list):
        raise DeckError("ops 要是陣列")
    if len(payload["ops"]) > MAX_FAV_GROUP_OPS:
        raise DeckError("一次送太多改動")
    path = _fav_groups_path()
    with _LOCK, file_lock.locked(path):
        groups = _read_fav_groups(path)
        for op in payload["ops"]:
            groups = _apply_fav_group_op(groups, op)
        now = int(time.time() * 1000)
        file_lock.write_text(path, json.dumps({"v": 1, "at": now, "groups": groups}, ensure_ascii=False, separators=(",", ":")))
    return {"groups": groups, "colors": list(FAV_GROUP_COLORS)}


def delete(rid: str) -> dict:
    with _LOCK, file_lock.locked(DECKS_PATH):
        decks = _read()
        gone = next((d for d in decks if d["id"] == rid), None)
        if gone is None:
            raise DeckError("找不到這組牌")
        decks = [d for d in decks if d["id"] != rid]
        _write(decks)
        return {"deck": gone, "decks": _sorted(decks)}
