"""從舊版墨池搬資料過來（設定 → 從舊版搬資料，2026-12-01 專案主）。

貼上舊版的安裝資料夾，先照相對路徑看有哪些東西可以搬（卡面、偏好角色、偏好卡牌、群組、牌組、自製牌、作品冊…），
勾好再搬。規則：
  - 合併，不是整份蓋掉：新版自己有的照留，兩邊都有的同一筆看是哪一種（2026-12-25 專案主：搬第二次時，後來在新版改的不能退回去）：
      牌組、群組、自製牌：留改得比較晚的那個（updatedAt）；一樣晚、有一邊沒記時間，留新版的。
      偏好卡牌的群組：每一組沒有自己的時間，看整份檔的 at：舊版那份存得比較晚才換成舊版的，不然留新版的。
      每段勾的群組：整份看 at，新版存過、而且沒有比較舊，就留新版的。
      之前搬過、在新版刪掉的不再搬回來（搬過哪些記在 import_seen.json）；舊版後來又改過的照搬。
      作品、工作流程、日誌、設定：用舊版的（設定沒有時間可比；剛裝好的新版有預設值，留新版的等於沒搬）。
  - 卡面只補新版完全沒有的牌（新版 manifest 有記的都不碰，連縮圖也不蓋；規則借 card_tool/merge_cards.py）。
    例外：新版那張是舊提示詞、舊版那張已經照新版現在的詞庫重烘：換成舊版的（不然新版會再烘一次）。
    新版正在下載、烘焙卡面時不搬卡面；搬卡面時自己拿著烘焙的鎖（web/cards/.baking），烘焙那邊會等。
  - 每一份檔都在它自己的鎖裡讀、合併、備份、寫（跟各模組同一把 file_lock；日誌用 gen_log 的鎖），
    搬的途中伺服器剛存的東西不會被蓋掉。
  - 動到的檔先備份到旁邊的 import-backup-日期時間-編號/（每次搬一個新的資料夾），搬壞了可以拿回來。
  - 金鑰（Discord、Telegram）、AI 助手連線設定、config.json 預設不勾；搬了要重開墨池才會套用。
  - 瀏覽器裡的東西（墨池的規則、成品牆、廢字簍）不是檔案，搬不了；同一個瀏覽器、同一個埠開新版會沿用，
    桌面版（WebView2 自己的資料夾）跟瀏覽器互相讀不到。
  - 偵測（scan）只讀、不修任何檔；新版壞掉的存檔留到真的搬時才在鎖裡處理，處理不了那一項標失敗、不當成空的。
  - 舊版的存檔壞了：改讀旁邊的 .bak；也不行就標「讀不到」、那一項不搬，不當成空的（_read_source）。舊版的檔一律不改。

寫到哪裡照各模組自己的路徑（server.py 呼叫 configure() 傳進來），測試、沙盒用環境變數導開的路徑也跟著走。

API（server.py，只收這台電腦的請求）：
  POST /api/import/scan   {path}          → {ok, root, items:[{key, found, total, add, replace, keep, gone, files, bytes, error?}]}
  POST /api/import/start  {path, items}   → {ok}；已經在搬：409
  GET  /api/import/status                 → {state, done, total, item, items:{key: 狀態}, backups, restart, error}
"""
from __future__ import annotations

import importlib.util
import json
import os
import shutil
import threading
import time
from pathlib import Path

import card_decks
import card_usage
import file_lock
import gen_log

ROOT = Path(__file__).resolve().parent

# key、來源（舊版安裝裡的相對路徑）、合併方式、預設勾不勾、是不是金鑰、要不要重開墨池
ITEMS = [
    {"key": "cards", "src": ["web/cards"], "kind": "cards", "on": True},
    {"key": "fav_chars", "src": ["data/fav_chars.json"], "kind": "taglist", "on": True},
    {"key": "ai_fill_skip", "src": ["data/ai_fill_skip.json"], "kind": "taglist", "on": True},
    {"key": "fav_hand", "src": ["data/fav_hand.json"], "kind": "taglist", "on": True},
    # 偏好卡牌的群組（托盤上方的膠囊，2026-12-04）：照 id 合併。
    {"key": "fav_groups", "src": ["data/fav_groups.json"], "kind": "favgroups", "on": True},
    {"key": "groups", "src": ["data/card_groups.json", "data/group_picks.json"], "kind": "groups", "on": True},
    {"key": "decks", "src": ["data/card_decks.json"], "kind": "decks", "on": True},
    {"key": "custom", "src": ["data/custom_cards.json", "data/custom_cards"], "kind": "custom", "on": True},
    {"key": "album", "src": ["data/recipes"], "kind": "dir", "on": True},
    {"key": "log", "src": ["data/gen_log.jsonl"], "kind": "jsonl", "on": True},
    {"key": "usage", "src": ["data/card_usage.json"], "kind": "usage", "on": True},
    {"key": "workflows", "src": ["data/workflows"], "kind": "dir", "on": True},
    {"key": "server", "src": ["data/settings.json", "data/card_art_custom.json"], "kind": "dict", "on": True},
    {"key": "config", "src": ["config.json"], "kind": "dict", "on": False, "restart": True},
    {"key": "secrets", "src": [".secrets/discord.json", ".secrets/telegram.json", "data/assistant.json"], "kind": "dict", "on": False, "secret": True, "restart": True},
]
BY_KEY = {it["key"]: it for it in ITEMS}
FIELD = {"groups": "groups", "decks": "decks", "custom": "cards", "favgroups": "groups"}

_targets: dict[str, list[Path]] = {}
_busy = lambda: ""  # noqa: E731  卡面正在下載、烘焙時回原因（server.py 給）
_lock = threading.Lock()
_state: dict = {"state": "idle"}


class ImportError_(Exception):
    """路徑不對、項目不對、存檔壞掉：訊息直接給使用者看。"""


def configure(targets: dict[str, list[Path]], busy=None) -> None:
    """server.py 開起來時給：每一項的來源對到這邊哪個檔（照 ITEMS 的 src 順序），和卡面忙不忙。"""
    global _targets, _busy
    _targets = {k: [Path(p) for p in v] for k, v in targets.items()}
    if busy:
        _busy = busy


def default_targets(root: Path = ROOT) -> dict[str, list[Path]]:
    """沒有環境變數導開時，這一份安裝自己的位置（測試直接用來指到暫存資料夾）。"""
    return {it["key"]: [root / rel for rel in it["src"]] for it in ITEMS}


def _dsts(key: str) -> list[Path]:
    return _targets.get(key) or default_targets()[key]


# ---------------------------------------------------------------- 路徑

def clean_path(raw) -> Path:
    """貼上的路徑：去掉前後空白和引號（檔案總管「複製路徑」會帶雙引號）。"""
    s = str(raw or "").strip().strip('"').strip("'").strip()
    if not s:
        raise ImportError_("請貼上舊版墨池的資料夾路徑。")
    return Path(s).expanduser()


def _is_mochi(root: Path) -> bool:
    """墨池的安裝：有 server.py（裡面寫著墨池或排字匣）和 data 或 web 資料夾。"""
    try:
        head = (root / "server.py").read_bytes()[:20000].decode("utf-8", "replace")
    except OSError:
        return False
    return ("墨池" in head or "排字匣" in head or "Mochi" in head) and ((root / "data").is_dir() or (root / "web").is_dir())


def _overlaps(a: Path, b: Path) -> bool:
    a, b = a.resolve(), b.resolve()
    return a == b or a in b.parents or b in a.parents


def find_root(raw) -> Path:
    """貼的可以是安裝資料夾（桌面版：外面那層）、裡面的 data 或 web 資料夾。來源不能跟這一份墨池、或這邊要寫的地方重疊。"""
    p = clean_path(raw)
    if not p.is_dir():
        raise ImportError_(f"找不到這個資料夾：{p}")
    for cand in (p, p / "app", p.parent):  # 桌面版裝在 Mochi\app\，貼外面那層也認得
        if (cand / "server.py").is_file() and _is_mochi(cand):
            root = cand.resolve()
            if _overlaps(root, ROOT):
                raise ImportError_("這是現在開著的這一份墨池，請貼上舊版的資料夾。")
            for dsts in (_targets or default_targets()).values():
                for d in dsts:
                    if _overlaps(root, d):
                        raise ImportError_("這是現在開著的這一份墨池，請貼上舊版的資料夾。")
            return root
    raise ImportError_("這個資料夾看起來不是墨池（裡面沒有 server.py）。請貼上舊版墨池的安裝資料夾。")


def _inside(p: Path, base: Path) -> bool:
    """解析過連結之後還在 base 裡（符號連結、目錄接合點指到外面的不搬）。"""
    try:
        return not p.is_symlink() and base.resolve() in p.resolve().parents
    except OSError:
        return False


def _skip_name(rel: Path) -> bool:
    """資料夾裡不搬的：鎖檔、暫存、備份、壞檔留底、隱藏資料夾（作品冊的 files/.trash）、之前搬資料的備份。"""
    for part in rel.parts:
        if part.startswith(".") or part.startswith("import-backup-"):
            return True
    name = rel.name
    return name.endswith((".lock", ".tmp", ".bak")) or ".tmp" in name or ".corrupt-" in name or ".bak-" in name


def _files_under(d: Path) -> list[Path]:
    if not d.is_dir() or d.is_symlink():
        return []
    out = []
    for p in d.rglob("*"):
        rel = p.relative_to(d)
        if _skip_name(rel) or not p.is_file() or not _inside(p, d):
            continue
        out.append(p)
    return out


# ---------------------------------------------------------------- 讀檔

def _read_json(path: Path):
    """只讀、不修（偵測、讀舊版用）。讀不懂回 None。"""
    try:
        if not path.is_file() or path.is_symlink():
            return None
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeDecodeError):
        return None


def _source_ok(kind: str, data) -> bool:
    """舊版存檔的樣子對不對（JSON 讀得懂、樣子不對也算壞了，跟各模組自己的讀法一樣）。"""
    if kind == "decks":
        return card_decks._decks_ok(data)
    if kind == "usage":
        return card_usage._usage_ok(data)
    if not isinstance(data, dict):
        return False
    if kind == "taglist":
        return isinstance(data.get("tags"), list)
    if kind == "picks":
        return isinstance(data.get("picks"), dict)
    return isinstance(data.get(FIELD[kind]), list) if kind in FIELD else True


def _read_source(path: Path, kind: str):
    """讀舊版的存檔：沒有檔回 None；壞了改讀旁邊的 .bak；也不行就丟錯，不能當成空的（2026-12-25：截斷的牌組搬 0 組也寫「搬好了」）。
    只讀：file_lock.read_json 會改名、換回壞檔，不能拿來讀舊版的資料夾。"""
    if not path.is_file() or path.is_symlink():
        return None
    for cand in (path, file_lock.backup_path(path)):
        data = _read_json(cand)
        if data is not None and _source_ok(kind, data):
            return data
    raise ImportError_(f"舊版的 {path.name} 壞了，旁邊的備份（.bak）也不能用")


def _source_log(path: Path) -> list[str]:
    """舊版的日誌：壞掉的行照舊跳過；有內容卻沒有一行讀得懂，就是整份壞了。"""
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    body = [x for x in lines if x.strip()]
    if body and not any(_is_row(x) for x in body):
        raise ImportError_(f"舊版的 {path.name} 壞了，一行都讀不懂")
    return lines


def _is_row(line: str) -> bool:
    try:
        return isinstance(json.loads(line), dict)
    except ValueError:
        return False


def _read_target_locked(path: Path):
    """搬的時候（已經拿著鎖）讀這邊的檔：照各模組的讀法（壞了試 .bak）。救不回來就丟錯，不能當成空的蓋掉。"""
    try:
        return file_lock.read_json(path)
    except file_lock.StoreCorrupt as exc:
        raise ImportError_(f"新版的 {path.name} 壞了、也沒有能用的備份，這一項不搬：{exc}") from None


def _merge_cards_module():
    """card_tool/merge_cards.py（卡面合併，雙擊版和這裡同一套規則）。"""
    path = ROOT / "card_tool" / "merge_cards.py"
    spec = importlib.util.spec_from_file_location("mochi_merge_cards", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _cards_plan(old: Path, new: Path):
    """要從舊版補過來的卡：(新版 manifest, [(牌, 那一筆, [相對檔名])], 舊版張數)。
    新版 manifest 有記的牌一律不碰（縮圖包先到、原圖還在下載的也算有），只補新版完全沒有的；
    禁止的字、詞庫沒有的不搬；檔名照 merge_cards.files_of（只收 .webp、不能有路徑）。
    merge_cards 出錯是 SystemExit：換成 ImportError_，背景執行緒才接得到。"""
    mc = _merge_cards_module()
    try:
        old_m = mc.load_manifest(old)
        new_m = mc.load_manifest(new) if (new / "manifest.json").is_file() else {}
        banned, chars, lex_tags = mc.hardban(new)
    except SystemExit as exc:
        raise ImportError_(str(exc)) from None
    try:
        import card_art_custom
        custom = card_art_custom.apply
    except Exception:  # noqa: BLE001
        custom = lambda jobs: jobs  # noqa: E731
    cur = mc.current_prompts(new, apply=custom) or {}
    take, refresh = [], set()
    for tag, entry in old_m.items():
        if not isinstance(entry, dict):
            continue
        stale = False
        if tag in new_m:
            # 新版那張是舊提示詞（例如公開卡面包比詞庫舊）、舊版這張照現在的詞庫烘過：換成舊版的
            want = cur.get(tag)
            mine = new_m[tag]
            if not (want and not mc.up_to_date(mine, want) and mc.up_to_date(entry, want)):
                continue
            stale = True
        key = str(tag).lower()
        if key in banned or key in chars or (lex_tags is not None and key not in lex_tags):
            continue
        files = [f for f in mc.files_of(entry) if f.endswith(".webp") and (old / f).is_file() and _inside(old / f, old)]
        if files and files[0] == entry.get("file"):
            take.append((tag, entry, files))
            if stale:
                refresh.add(tag)
    return new_m, take, len(old_m), refresh


# ---------------------------------------------------------------- 合併規則（純函式，測試直接用）

def merge_taglist(new, old) -> dict:
    """偏好角色、偏好卡牌：兩邊的聯集，舊版的順序在前。"""
    old_tags = [t for t in (old or {}).get("tags") or [] if isinstance(t, str)] if isinstance(old, dict) else []
    new_tags = [t for t in (new or {}).get("tags") or [] if isinstance(t, str)] if isinstance(new, dict) else []
    seen = set()
    tags = []
    for t in old_tags + new_tags:
        if t not in seen:
            seen.add(t)
            tags.append(t)
    return {"v": 1, "at": int(time.time() * 1000), "tags": tags}


def _ms(data, field: str) -> int:
    """存檔裡的時間（毫秒）。沒有、不是數字：0（看不出先後）。"""
    v = data.get(field) if isinstance(data, dict) else None
    return int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and 0 < v < 1e15 else 0


def _with_id(rows) -> list:
    return [x for x in rows or [] if isinstance(x, dict) and isinstance(x.get("id"), str) and x["id"]]


def plan_by_id(new_list, old_list, *, seen=None, file_at=(0, 0)) -> dict:
    """群組、牌組、自製牌：舊版的每一個要怎麼處理，{add, replace, keep, gone} 各是一串 id。
    replace：兩邊都有、舊版改得比較晚。keep：兩邊都有、留新版的（一樣晚、有一邊沒記時間也是）。
    gone：之前搬過（seen：{id: 那時舊版的 updatedAt}）、現在新版沒有＝在新版刪掉了，舊版也沒再改過：不搬回來。
    file_at：(新版, 舊版) 整份檔的時間，兩邊都沒有自己的 updatedAt 時（偏好卡牌的群組）拿它比。"""
    seen = seen or {}
    new_by = {x["id"]: x for x in _with_id(new_list)}
    out = {"add": [], "replace": [], "keep": [], "gone": []}
    for x in _with_id(old_list):
        mine, at = new_by.get(x["id"]), _ms(x, "updatedAt")
        if mine is None:
            out["gone" if x["id"] in seen and at <= seen[x["id"]] else "add"].append(x["id"])
            continue
        here = _ms(mine, "updatedAt")
        if not at and not here:
            here, at = file_at
        out["replace" if here and at > here else "keep"].append(x["id"])
    return out


def merge_by_id(new_list, old_list, **kw) -> list:
    """照 plan_by_id 合併：換成舊版的放在新版原本的位置，只有新版有的照留，舊版多的接在後面。"""
    plan = plan_by_id(new_list, old_list, **kw)
    old_by = {x["id"]: x for x in _with_id(old_list)}
    take, add = set(plan["replace"]), set(plan["add"])
    return [old_by[x["id"]] if x["id"] in take else x for x in _with_id(new_list)] + [x for i, x in old_by.items() if i in add]


def _seen_path(dst: Path) -> Path:
    return dst.with_name("import_seen.json")


def _seen(key: str, dst: Path) -> dict:
    """這一項以前從舊版搬過哪些：{id: 那時舊版的 updatedAt}。
    新版的存檔不見了、或記下之後壞過（旁邊有 .corrupt-…）：少掉的不是使用者刪的，當成沒搬過，可以整份再搬回來。"""
    data = _read_json(_seen_path(dst))
    rec = data.get(key) if isinstance(data, dict) else None
    if not isinstance(rec, dict) or not isinstance(rec.get("ids"), dict) or not dst.is_file():
        return {}
    for p in dst.parent.glob(dst.name + ".corrupt-*"):
        try:
            if p.stat().st_mtime * 1000 >= _ms(rec, "at"):
                return {}
        except OSError:
            pass
    return {i: _ms(rec["ids"], i) for i in rec["ids"]}


def _remember_seen(key: str, dst: Path, old_list) -> None:
    """記下這次搬了哪些。寫不了不算這一項失敗：頂多下次刪掉的又搬回來。"""
    path = _seen_path(dst)
    try:
        ids = _seen(key, dst)
        for x in _with_id(old_list):
            ids[x["id"]] = max(ids.get(x["id"], 0), _ms(x, "updatedAt"))
        with file_lock.locked(path):
            data = _read_json(path)
            data = data if isinstance(data, dict) else {"v": 1}
            data[key] = {"at": int(time.time() * 1000), "ids": ids}
            file_lock.write_text(path, json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    except OSError as exc:
        print(f"[搬資料] 記不下搬過哪些（{path.name}）：{exc}", flush=True)


def list_of(kind: str, data) -> list:
    """群組、牌組、自製牌存檔裡的那一串。牌組照 card_decks 認得的舊格式先轉（最外層是陣列、decks 是 {id: 牌組}）。"""
    if kind == "decks":
        data = card_decks._coerce_decks(data)
    if not isinstance(data, dict):
        return []
    got = data.get(FIELD[kind])
    return got if isinstance(got, list) else []


def merge_jsonl(new_lines, old_lines) -> list[str]:
    """日誌：出圖（t=gen）照 id 合併、同一張用舊版的；註記（t=mark）跟出圖同一個 id、要全部留著（照時間最後一筆算），
    只去掉一模一樣的重複行（GPT Sol 審查：以前照 id 只留一行，有註記的出圖整筆不見）。照時間排。"""
    rows: dict[str, tuple] = {}
    for src_i, src in enumerate((new_lines, old_lines)):
        for n, line in enumerate(src):
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except ValueError:
                continue
            if isinstance(obj, dict) and obj.get("t") == "gen" and obj.get("id") is not None:
                key = "gen:" + str(obj["id"])
            else:
                key = "line:" + line
            at = obj.get("at") if isinstance(obj, dict) and isinstance(obj.get("at"), (int, float)) else 0
            rows[key] = (at, src_i, n, line)
    return [r[3] for r in sorted(rows.values(), key=lambda r: (r[0], r[1], r[2]))]


def norm_usage(data) -> dict:
    """使用次數存檔照 card_usage 的讀法整理：舊的平面格式轉過來、換過名的字併進新名（同一邊相加、最近取晚的）。"""
    data = card_usage._coerce_usage(data) if data is not None else {}
    out = {"counts": {}, "mine": {}, "last": {}}
    if not isinstance(data, dict):
        return {**out, "seen": [], "updated": 0}
    for key in out:
        val = data.get(key)
        if not isinstance(val, dict):
            continue
        got = out[key]
        for k, v in val.items():
            if not isinstance(v, (int, float)) or isinstance(v, bool) or v <= 0:
                continue
            name = card_usage.rename(str(k))
            got[name] = max(got.get(name, 0), int(v)) if key == "last" else got.get(name, 0) + int(v)
    seen = data.get("seen") if isinstance(data.get("seen"), list) else []
    return {**out, "seen": [s for s in seen if isinstance(s, str)], "updated": int(data.get("updated") or 0) if isinstance(data.get("updated"), (int, float)) else 0}


def merge_usage(new, old) -> dict:
    """使用次數：兩邊各自整理好，每張牌取大的（同一張牌兩邊都算過時不重複加）；看過的聯集。"""
    a, b = norm_usage(new), norm_usage(old)
    out = {"v": 1}
    for key in ("counts", "mine", "last"):
        merged = dict(a[key])
        for t, v in b[key].items():
            if v > merged.get(t, 0):
                merged[t] = v
        out[key] = merged
    seen = list(a["seen"])
    have = set(seen)
    seen += [s for s in b["seen"] if s not in have]
    out["seen"] = seen
    out["updated"] = max(a["updated"], b["updated"], int(time.time() * 1000))
    return out


def merge_dict(new, old):
    """設定、金鑰：一層一層合併，兩邊都有的用舊版的。"""
    if not isinstance(new, dict) or not isinstance(old, dict):
        return old if old is not None else new
    out = dict(new)
    for k, v in old.items():
        out[k] = merge_dict(new.get(k), v) if isinstance(v, dict) and isinstance(new.get(k), dict) else v
    return out


# ---------------------------------------------------------------- 偵測（只讀）

def _scan_one(it: dict, root: Path) -> dict:
    key, kind = it["key"], it["kind"]
    srcs = [root / rel for rel in it["src"]]
    dsts = _dsts(key)
    info = {"key": key, "on": it["on"], "secret": bool(it.get("secret")), "restart": bool(it.get("restart")),
            "found": any(p.exists() and _inside(p, root) for p in srcs), "total": 0, "add": 0, "replace": 0, "keep": 0, "gone": 0, "files": 0, "bytes": 0}
    if not info["found"]:
        return info
    try:
        if kind == "cards":
            if not (srcs[0] / "manifest.json").is_file():
                info["found"] = False
                return info
            _new_m, take, n_old, refresh = _cards_plan(srcs[0], dsts[0])
            info.update(total=n_old, add=len(take) - len(refresh), replace=len(refresh), files=sum(len(f) for _, _, f in take),
                        bytes=sum((srcs[0] / rel).stat().st_size for _, _, fs in take for rel in fs))
            busy = _busy() or _baking(dsts[0])
            if busy:
                info["busy"] = busy
        elif kind == "taglist":
            old, new = _read_source(srcs[0], kind) or {}, _read_json(dsts[0]) or {}
            have = set(new.get("tags") or []) if isinstance(new, dict) else set()
            tags = old.get("tags") or [] if isinstance(old, dict) else []
            info.update(total=len(tags), add=sum(1 for t in tags if t not in have))
        elif kind in FIELD:
            new, old = _read_json(dsts[0]), _read_source(srcs[0], kind)
            plan = plan_by_id(list_of(kind, new), list_of(kind, old), seen=_seen(key, dsts[0]), file_at=(_ms(new, "at"), _ms(old, "at")))
            info.update({k: len(v) for k, v in plan.items()}, total=sum(len(v) for v in plan.values()))
            if kind == "groups":
                _read_source(srcs[1], "picks")  # 只看讀不讀得到
            if kind == "custom":
                files = _files_under(srcs[1])
                info.update(files=len(files), bytes=sum(p.stat().st_size for p in files))
        elif kind == "dir":
            files = _files_under(srcs[0])
            info.update(total=len(files), files=len(files), bytes=sum(p.stat().st_size for p in files),
                        replace=sum(1 for p in files if (dsts[0] / p.relative_to(srcs[0])).exists()))
            info["add"] = info["total"] - info["replace"]
        elif kind == "jsonl":
            old_lines = _source_log(srcs[0])
            new_lines = dsts[0].read_text(encoding="utf-8", errors="replace").splitlines() if dsts[0].is_file() else []
            old_g, new_g = _gen_ids(old_lines), _gen_ids(new_lines)
            info.update(total=len(old_g), add=len(old_g - new_g))
        elif kind == "usage":
            info.update(total=len(norm_usage(_read_source(srcs[0], kind))["counts"]))
        elif kind == "dict":
            info.update(total=sum(1 for p in srcs if _read_source(p, kind) is not None))
    except Exception as exc:  # noqa: BLE001  一項讀不懂只標那一項，其他照常偵測
        info["error"] = str(exc) or type(exc).__name__
    return info


def _gen_ids(lines) -> set:
    out = set()
    for line in lines:
        try:
            obj = json.loads(line)
        except ValueError:
            continue
        if isinstance(obj, dict) and obj.get("t") == "gen" and obj.get("id") is not None:
            out.add(str(obj["id"]))
    return out


def scan(raw_path) -> dict:
    root = find_root(raw_path)
    return {"root": str(root), "items": [_scan_one(it, root) for it in ITEMS]}


# ---------------------------------------------------------------- 搬

def _set(**kw) -> None:
    with _lock:
        _state.update(kw)


def _tick(n: int = 1) -> None:
    with _lock:
        _state["done"] = min(_state.get("total", 0), _state.get("done", 0) + n)


def _item(key: str, state: str, text: str = "") -> None:
    with _lock:
        _state.setdefault("items", {})[key] = {"state": state, **({"text": text} if text else {})}


def status() -> dict:
    with _lock:
        return json.loads(json.dumps(_state))


def _backup_dir(base: Path, stamp: str) -> Path:
    d = base / f"import-backup-{stamp}"
    with _lock:
        _state.setdefault("backups", [])
        if str(d) not in _state["backups"]:
            _state["backups"].append(str(d))
    return d


def _backup(path: Path, stamp: str, base_dir: Path | None = None) -> None:
    """動到之前先複製一份到旁邊的 import-backup-…/。資料夾裡的檔（作品冊、工作流程）照相對路徑放。"""
    if not path.exists():
        return
    if base_dir is None:
        dest = _backup_dir(path.parent, stamp) / path.name
    else:
        dest = _backup_dir(base_dir.parent, stamp) / base_dir.name / path.relative_to(base_dir)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if path.is_dir():
        shutil.copytree(path, dest, dirs_exist_ok=True)
    else:
        shutil.copy2(path, dest)


def _copy_file(src: Path, dst: Path) -> None:
    """先寫暫存檔再換上：搬到一半斷掉，正在用的檔不會只剩半個。"""
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_name(f"{dst.name}.import-{os.getpid()}.tmp")
    try:
        shutil.copy2(src, tmp)
        os.replace(tmp, dst)
    finally:
        if tmp.exists():
            tmp.unlink()


def _commit_json(path: Path, merge, stamp: str, *, secret: bool = False) -> None:
    """在這一份檔的鎖裡讀新版、合併、備份、寫（跟各模組同一把鎖：搬的途中別人剛存的不會被蓋掉）。"""
    with file_lock.locked(path):
        data = merge(_read_target_locked(path))
        if data is None:
            return
        _backup(path, stamp)
        file_lock.write_text(path, json.dumps(data, ensure_ascii=False, separators=(",", ":") if not secret else None, indent=2 if secret else None))
        if secret:
            for p in (path, file_lock.backup_path(path)):
                try:
                    os.chmod(p, 0o600)
                except OSError:
                    pass


def _copy_dir(src: Path, dst: Path, stamp: str) -> None:
    """整個資料夾照相對路徑搬。壞掉的 .json（作品）改用旁邊的 .bak，沒有就不搬那一個、不蓋掉新版好的；其他的照搬，最後說壞了幾個。"""
    bad = []
    for p in _files_under(src):
        target = dst / p.relative_to(src)
        if p.suffix.lower() == ".json" and _read_json(p) is None:
            p = file_lock.backup_path(p)
            if _read_json(p) is None:
                bad.append(target.name)
                _tick()
                continue
        if target.exists():
            _backup(target, stamp, dst)
        _copy_file(p, target)
        _tick()
    if bad:
        raise ImportError_(f"舊版有 {len(bad)} 個檔壞了、沒有搬，其他的都搬好了：{', '.join(bad[:3])}{'…' if len(bad) > 3 else ''}")


def _baking(cards: Path) -> str:
    """烘焙那邊的鎖（scripts/bake_card_art.py 的 .baking，十分鐘沒心跳就當死了）。"""
    lock = cards / ".baking"
    try:
        if time.time() - lock.stat().st_mtime < 600:
            return "卡面正在下載或烘焙，等它做完再搬卡面"
    except OSError:
        pass
    return ""


def _run_cards(srcs, dsts, stamp) -> str:
    busy = _busy() or _baking(dsts[0])
    if busy:
        return "skip:" + busy
    cards = dsts[0]
    cards.mkdir(parents=True, exist_ok=True)
    lock = cards / ".baking"
    lock.write_text(str(os.getpid()), encoding="utf-8")  # 搬的時候烘焙先等（bake_card_art 看到會略過）
    try:
        new_m, take, _n, refresh = _cards_plan(srcs[0], cards)
        if not take:
            return "done"
        if (cards / "manifest.json").is_file():
            # 跟 merge_cards 一樣備份在原地（manifest.json.bak-…），也寫進結果畫面。
            bak = cards / f"manifest.json.bak-{stamp}"
            shutil.copy2(cards / "manifest.json", bak)
            with _lock:
                _state.setdefault("backups", []).append(str(bak))
        for tag, entry, files in take:
            for rel in files:
                d = cards / rel
                if not d.exists() or tag in refresh:  # 新版已經有的檔不蓋（換成舊版重烘的那幾張除外）
                    _copy_file(srcs[0] / rel, d)
                _tick()
            new_m[tag] = entry
            lock.write_text(str(os.getpid()), encoding="utf-8")  # 心跳
        tmp = cards / f"manifest.json.import-{os.getpid()}.tmp"
        try:
            tmp.write_bytes(json.dumps(new_m, ensure_ascii=False, indent=0).encode("utf-8"))
            os.replace(tmp, cards / "manifest.json")
        finally:
            try:
                tmp.unlink(missing_ok=True)
            except OSError:
                pass
        return "done"
    finally:
        try:
            lock.unlink()
        except OSError:
            pass


def _run_one(it: dict, root: Path, stamp: str) -> str:
    key, kind = it["key"], it["kind"]
    srcs = [root / rel for rel in it["src"]]
    dsts = _dsts(key)
    if kind == "cards":
        return _run_cards(srcs, dsts, stamp)
    if kind == "taglist":
        old = _read_source(srcs[0], kind)
        _commit_json(dsts[0], lambda new: merge_taglist(new, old), stamp)
    elif kind in FIELD:
        field = FIELD[kind]
        # 舊版的先全部讀好：有一份壞了又沒有備份，這一項整個不動。
        old = _read_source(srcs[0], kind)
        old_picks = _read_source(srcs[1], "picks") if kind == "groups" else None
        # 自製牌：先把圖檔搬好，再寫牌（後面失敗時不會留下指到缺檔的牌）。
        if kind == "custom" and srcs[1].is_dir():
            _copy_dir(srcs[1], dsts[1], stamp)
        merged_ids = None
        if old is not None:
            old_list, seen = list_of(kind, old), _seen(key, dsts[0])

            def merge(new):
                nonlocal merged_ids
                out = merge_by_id(list_of(kind, new), old_list, seen=seen, file_at=(_ms(new, "at"), _ms(old, "at")))
                merged_ids = {x["id"] for x in out}
                # 偏好卡牌的群組要記整份的時間（跟 card_decks 存的一樣），下次搬才比得出先後。
                return {"v": 1, **({"at": int(time.time() * 1000)} if kind == "favgroups" else {}), field: out}

            _commit_json(dsts[0], merge, stamp)
            _remember_seen(key, dsts[0], old_list)
            _tick()
        if old_picks is not None:
            # 每段勾的群組：整份比時間，舊版存得比較晚才換（存過空的＝清空，也照搬），只留合併後還在的群組。
            if merged_ids is None:
                with file_lock.locked(dsts[0]):
                    merged_ids = {g.get("id") for g in list_of("groups", _read_target_locked(dsts[0])) if isinstance(g, dict)}
            picks = {}
            for sec, p in old_picks["picks"].items():
                if isinstance(p, dict):
                    keep = [i for i in p.get("ids") or [] if i in merged_ids]
                    if keep:
                        picks[sec] = {**p, "ids": keep}

            def merge_picks(new):
                if _source_ok("picks", new) and not (_ms(new, "at") and _ms(old_picks, "at") > _ms(new, "at")):
                    return None  # 新版的比較晚（或看不出先後）：不動
                return {"v": 1, "at": int(time.time() * 1000), "picks": picks}

            _commit_json(dsts[1], merge_picks, stamp)
            _tick()
        return "done"
    elif kind == "dir":
        _copy_dir(srcs[0], dsts[0], stamp)
        return "done"
    elif kind == "jsonl":
        # 日誌用 gen_log 自己的鎖（出圖途中的追加寫在這把鎖裡），寫完讓它的快取重讀。
        with gen_log._LOCK:
            dst = dsts[0]
            new_lines = dst.read_text(encoding="utf-8", errors="replace").splitlines() if dst.is_file() else []
            old_lines = _source_log(srcs[0])
            merged = merge_jsonl(new_lines, old_lines)
            _backup(dst, stamp)
            dst.parent.mkdir(parents=True, exist_ok=True)
            tmp = dst.with_name(f"{dst.name}.import-{os.getpid()}.tmp")
            try:
                tmp.write_bytes(("\n".join(merged) + ("\n" if merged else "")).encode("utf-8"))
                os.replace(tmp, dst)
            finally:
                try:
                    tmp.unlink(missing_ok=True)
                except OSError:
                    pass
            gen_log._cache["key"] = None
            gen_log._lines["n"] = -1
    elif kind == "usage":
        old = _read_source(srcs[0], kind)
        _commit_json(dsts[0], lambda new: merge_usage(new, old), stamp)
    elif kind == "dict":
        # 先全部讀好再寫：有一份壞了又沒有備份，這一項整個不動。
        for old, dst in [(_read_source(src, kind), dst) for src, dst in zip(srcs, dsts)]:
            if old is None:
                continue
            _commit_json(dst, lambda new, old=old: merge_dict(new if isinstance(new, dict) else {}, old), stamp, secret=bool(it.get("secret")))
    _tick()
    return "done"


def _units(info: dict) -> int:
    """進度條的格數：一個檔一格，合併一份 JSON 一格。"""
    return max(1, info.get("files") or 0) + 1


def start(raw_path, keys) -> None:
    keys = [k for k in keys or [] if k in BY_KEY]
    if not keys:
        raise ImportError_("請至少勾一項要搬的。")
    # 先佔住（同一把鎖裡判斷、設定），兩個請求同時進來只會有一個開始。
    with _lock:
        if _state.get("state") in ("run", "starting"):
            raise RuntimeError("busy")
        _state.clear()
        _state.update({"state": "starting"})
    try:
        root = find_root(raw_path)
        info = {k: _scan_one(BY_KEY[k], root) for k in keys}
        keys = [k for k in keys if info[k]["found"]]
        if not keys:
            raise ImportError_("勾的項目舊版裡都沒有。")
    except BaseException:
        _set(state="idle")
        raise
    stamp = time.strftime("%Y%m%d-%H%M%S") + f"-{os.getpid()}-{int(time.time() * 1000) % 100000}"
    total = sum(_units(info[k]) for k in keys)
    with _lock:
        _state.clear()
        _state.update({"state": "run", "root": str(root), "done": 0, "total": total, "item": None,
                       "items": {k: {"state": "wait"} for k in keys}, "backups": [], "restart": False, "started": time.time()})

    def work():
        try:
            for k in keys:
                _set(item=k)
                _item(k, "run")
                before = status().get("done", 0)
                try:
                    res = _run_one(BY_KEY[k], root, stamp)
                except Exception as exc:  # noqa: BLE001  一項失敗不影響別項
                    _item(k, "error", str(exc) or type(exc).__name__)
                    res = "error"
                if res == "done":
                    _item(k, "done")
                    if BY_KEY[k].get("restart"):
                        _set(restart=True)
                elif res.startswith("skip:"):
                    _item(k, "skip", res[5:])
                with _lock:
                    _state["done"] = max(_state["done"], min(_state["total"], before + _units(info[k])))
            _set(state="done", item=None, done=status()["total"], finished=time.time())
        except Exception as exc:  # noqa: BLE001
            _set(state="error", error=str(exc))

    threading.Thread(target=work, name="data-import", daemon=True).start()
