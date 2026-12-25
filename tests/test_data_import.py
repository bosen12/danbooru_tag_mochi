"""從舊版搬資料（data_import.py）：偵測、合併規則、備份、卡面只補缺的、進度。

全部在暫存資料夾裡做（舊版、新版都是假的安裝），不碰真的 data/、web/cards。

    python scripts/test_data_import.py
"""
from __future__ import annotations

import json
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import data_import as di  # noqa: E402

failed = 0


def ok(name, cond, detail=""):
    global failed
    print(("ok   " if cond else "FAIL ") + name + ("" if cond or not detail else f"  {detail}"))
    if not cond:
        failed += 1


def w(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes((data if isinstance(data, str) else json.dumps(data, ensure_ascii=False)).encode("utf-8"))


def r(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def wait_done(timeout=30):
    t0 = time.time()
    seen = []
    while time.time() - t0 < timeout:
        s = di.status()
        seen.append((s.get("done"), s.get("total")))
        if s.get("state") in ("done", "error"):
            return s, seen
        time.sleep(0.02)
    return di.status(), seen


def card(tag):
    name = tag.replace(" ", "_") + ".webp"
    return name, {"file": name, "rating": "general"}


with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)
    old, new = tmp / "old", tmp / "new"
    for root in (old, new):
        w(root / "server.py", "# 墨池 server")
        (root / "data").mkdir(parents=True, exist_ok=True)

    # ---- 舊版
    w(old / "data" / "fav_chars.json", {"v": 1, "at": 1, "tags": ["makima", "yor briar"]})
    w(old / "data" / "ai_fill_skip.json", {"v": 1, "tags": ["snow", "rain"]})
    w(new / "data" / "ai_fill_skip.json", {"v": 1, "tags": ["rain", "sky"]})
    w(old / "data" / "fav_hand.json", {"v": 1, "at": 1, "tags": ["smile", "1girl"]})
    w(old / "data" / "fav_groups.json", {"v": 1, "at": 3, "groups": [
        {"id": "fg-same", "name": "舊夏天", "color": "jade", "tags": ["smile"]},
        {"id": "fg-old", "name": "只有舊版", "color": "plum", "tags": ["1girl"]}]})
    w(old / "data" / "card_groups.json", {"v": 1, "groups": [
        {"id": "g-same", "name": "舊的名字", "section": "pose", "tags": ["sitting"], "updatedAt": 20},
        {"id": "g-old", "name": "只有舊版", "section": "feature", "tags": ["long hair"]}]})
    w(old / "data" / "group_picks.json", {"v": 1, "at": 1, "picks": {"pose": {"ids": ["g-same", "g-gone"], "mode": "whole"}}})
    w(old / "data" / "card_decks.json", {"v": 1, "decks": [{"id": "d-old", "name": "舊牌組", "tags": ["smile"]}]})
    w(old / "data" / "custom_cards.json", {"v": 1, "cards": [{"id": "c-old", "name": "舊自製牌"}]})
    w(old / "data" / "custom_cards" / "art" / "c-old.webp", "OLDART")
    w(old / "data" / "recipes" / "w-1.json", {"id": "w-1", "v": "old"})
    w(old / "data" / "recipes" / "files" / "w-1.png", "OLDPNG")
    w(old / "data" / "recipes" / "w-2.json", {"id": "w-2"})
    w(old / "data" / "gen_log.jsonl", "\n".join(json.dumps(x) for x in [{"t": "gen", "id": "a", "at": 1, "v": "old"}, {"t": "gen", "id": "c", "at": 3}]) + "\n")
    w(old / "data" / "card_usage.json", {"v": 1, "counts": {"smile": 9, "1girl": 1}, "last": {"smile": 50}, "seen": ["smile"], "updated": 5})
    w(old / "data" / "settings.json", {"comfyApi": "http://old:8188", "negativePrompts": {"a": "old"}})
    w(old / ".secrets" / "discord.json", {"token": "OLD-SECRET"})
    oc = old / "web" / "cards"
    man = {}
    for tag in ("smile", "1girl", "long hair"):
        name, entry = card(tag)
        man[tag] = entry
        w(oc / name, "OLD-" + tag)
        w(oc / "thumb" / name, "OLDTHUMB-" + tag)
    w(oc / "manifest.json", man)

    # ---- 新版
    w(new / "data" / "fav_chars.json", {"v": 1, "at": 2, "tags": ["yor briar", "maomao (kusuriya no hitorigoto)"]})
    w(new / "data" / "fav_groups.json", {"v": 1, "at": 2, "groups": [{"id": "fg-same", "name": "新夏天", "color": "ink", "tags": []}]})
    w(new / "data" / "card_groups.json", {"v": 1, "groups": [
        {"id": "g-new", "name": "只有新版", "section": "env", "tags": ["beach"]},
        {"id": "g-same", "name": "新的名字", "section": "pose", "tags": ["standing"], "updatedAt": 10}]})
    w(new / "data" / "recipes" / "w-1.json", {"id": "w-1", "v": "new"})
    w(new / "data" / "recipes" / "w-9.json", {"id": "w-9"})
    w(new / "data" / "gen_log.jsonl", "\n".join(json.dumps(x) for x in [{"t": "gen", "id": "a", "at": 1, "v": "new"}, {"t": "gen", "id": "b", "at": 2}]) + "\n")
    w(new / "data" / "card_usage.json", {"v": 1, "counts": {"smile": 4, "1girl": 7, "beach": 2}, "last": {"smile": 60}, "seen": ["beach"], "updated": 9})
    w(new / "data" / "settings.json", {"comfyApi": "http://new:8188", "loraPath": "D:/lora", "negativePrompts": {"b": "new"}})
    nc = new / "web" / "cards"
    name, entry = card("smile")
    w(nc / name, "NEW-smile")
    w(nc / "manifest.json", {"smile": entry})

    di.configure(di.default_targets(new), busy=lambda: "")

    # ---- 路徑
    for raw, why in (("", "空的"), (str(tmp / "nope"), "不存在"), (str(tmp), "不是墨池"), (str(ROOT), "是自己")):
        try:
            di.find_root(raw)
            ok(f"路徑擋下：{why}", False)
        except di.ImportError_:
            ok(f"路徑擋下：{why}", True)
    ok("貼 data 資料夾、帶引號也找得到安裝資料夾", di.find_root(f'"{old / "data"}"') == old.resolve())

    # ---- 偵測
    found = {it["key"]: it for it in di.scan(str(old))["items"]}
    ok("偵測：卡面缺 2 張（smile 新版已有）", found["cards"]["add"] == 2 and found["cards"]["files"] == 4, json.dumps(found["cards"]))
    ok("偵測：群組 1 張新增、1 張同 id（舊版改得比較晚：換）", [found["groups"][k] for k in ("add", "replace", "keep", "gone")] == [1, 1, 0, 0])
    ok("偵測：偏好角色多 1 個", found["fav_chars"]["add"] == 1)
    ok("偵測：作品冊 3 個檔、1 個同名", (found["album"]["total"], found["album"]["replace"]) == (3, 1))
    ok("偵測：舊版沒有的項目 found=false", found["workflows"]["found"] is False)
    ok("偵測：金鑰預設不勾、config 要重開", found["secrets"]["on"] is False and found["secrets"]["secret"] and found["config"]["restart"])

    # ---- 搬（金鑰不勾）
    keys = [k for k, it in found.items() if it["found"] and it["on"]]
    di.start(str(old), keys)
    try:
        di.start(str(old), keys)
        ok("搬的途中再按一次：擋下", False)
    except RuntimeError:
        ok("搬的途中再按一次：擋下", True)
    st, seen = wait_done()
    ok("搬完", st["state"] == "done" and st["done"] == st["total"], json.dumps(st)[:300])
    ok("進度只往前走", all(b[0] >= a[0] for a, b in zip(seen, seen[1:]) if a[0] is not None and b[0] is not None))
    ok("每一項都做完", all(v["state"] == "done" for v in st["items"].values()), json.dumps(st["items"]))

    d = new / "data"
    ok("偏好角色：聯集、舊版順序在前", r(d / "fav_chars.json")["tags"] == ["makima", "yor briar", "maomao (kusuriya no hitorigoto)"])
    ok("補牌跳過清單：保留原順序、合併去重", r(d / "ai_fill_skip.json")["tags"] == ["snow", "rain", "sky"])
    ok("偏好卡牌：新版沒有就整份搬來", r(d / "fav_hand.json")["tags"] == ["smile", "1girl"])
    fg = r(d / "fav_groups.json")["groups"]
    ok("偏好卡牌的群組：照 id 合併、舊版那份存得比較晚就用舊版、舊版獨有的加在後面", [(x["id"], x["name"]) for x in fg] == [("fg-same", "舊夏天"), ("fg-old", "只有舊版")])
    g = {x["id"]: x for x in r(d / "card_groups.json")["groups"]}
    ok("群組：同 id 用改得比較晚的（舊版）、新版獨有的留著、舊版獨有的加進來", g["g-same"]["name"] == "舊的名字" and "g-new" in g and "g-old" in g)
    ok("群組勾選：用舊版的、已經沒有的群組拿掉", r(d / "group_picks.json")["picks"] == {"pose": {"ids": ["g-same"], "mode": "whole"}})
    ok("牌組搬過來", [x["id"] for x in r(d / "card_decks.json")["decks"]] == ["d-old"])
    ok("自製牌和圖檔搬過來", [x["id"] for x in r(d / "custom_cards.json")["cards"]] == ["c-old"] and (d / "custom_cards" / "art" / "c-old.webp").read_text() == "OLDART")
    ok("作品冊：同名用舊版的、新版獨有的留著", r(d / "recipes" / "w-1.json")["v"] == "old" and (d / "recipes" / "w-9.json").exists() and (d / "recipes" / "files" / "w-1.png").exists())
    log = [json.loads(x) for x in (d / "gen_log.jsonl").read_text().splitlines()]
    ok("日誌：照 id 合併、同一筆用舊版、照時間排", [x["id"] for x in log] == ["a", "b", "c"] and log[0]["v"] == "old")
    u = r(d / "card_usage.json")
    ok("使用次數：每張取大的", u["counts"] == {"smile": 9, "1girl": 7, "beach": 2} and u["last"]["smile"] == 60 and set(u["seen"]) == {"smile", "beach"})
    s = r(d / "settings.json")
    ok("伺服器設定：一層層合併，兩邊都有用舊版", s["comfyApi"] == "http://old:8188" and s["loraPath"] == "D:/lora" and s["negativePrompts"] == {"b": "new", "a": "old"})
    ok("金鑰沒勾就不搬", not (new / ".secrets" / "discord.json").exists())
    nm = r(nc / "manifest.json")
    ok("卡面：補上缺的兩張", set(nm) == {"smile", "1girl", "long hair"} and (nc / "1girl.webp").read_text() == "OLD-1girl" and (nc / "thumb" / "long_hair.webp").exists())
    ok("卡面：新版已有的不蓋", (nc / "smile.webp").read_text() == "NEW-smile")
    ok("卡面：manifest 有備份", any(p.name.startswith("manifest.json.bak-") for p in nc.iterdir()))
    backups = list(d.glob("import-backup-*"))
    ok("動到的檔先備份", len(backups) == 1 and (backups[0] / "fav_chars.json").exists() and r(backups[0] / "recipes" / "w-1.json")["v"] == "new", str(backups))
    ok("備份路徑寫在狀態裡", st["backups"] and all(Path(b).exists() for b in st["backups"]))
    ok("沒勾 config：不用重開", st["restart"] is False)

    # ---- 再搬一次：備份、合併不會越疊越多
    di.start(str(old), ["fav_chars", "groups", "album"])
    st2, _ = wait_done()
    ok("再搬一次：偏好角色不重複", r(d / "fav_chars.json")["tags"] == ["makima", "yor briar", "maomao (kusuriya no hitorigoto)"])
    ok("再搬一次：作品冊備份資料夾不會被當成作品搬來搬去", not any("import-backup-" in str(p.relative_to(d / "recipes")) for p in (d / "recipes").rglob("*")))

    # ---- 卡面正在烘：不搬卡面
    di.configure(di.default_targets(new), busy=lambda: "卡面正在下載或烘焙")
    (nc / "1girl.webp").unlink()
    m2 = r(nc / "manifest.json")
    m2.pop("1girl")
    w(nc / "manifest.json", m2)
    di.start(str(old), ["cards"])
    st3, _ = wait_done()
    ok("卡面正在烘：這一項略過、說原因", st3["items"]["cards"]["state"] == "skip" and "烘焙" in st3["items"]["cards"]["text"] and not (nc / "1girl.webp").exists())

    # ---- config：要重開
    w(old / "config.json", {"server": {"port": 9000}})
    di.configure(di.default_targets(new), busy=lambda: "")
    di.start(str(old), ["config"])
    st4, _ = wait_done()
    ok("搬了 config.json：提示要重開墨池", st4["restart"] is True and r(new / "config.json")["server"]["port"] == 9000)

# ---------------------------------------------------------------- GPT Sol 審查（2026-12-01）的回歸
def fresh_pair(tmp: Path, name: str):
    old, new = tmp / f"{name}-old", tmp / f"{name}-new"
    for root in (old, new):
        w(root / "server.py", "# 墨池 server")
        (root / "data").mkdir(parents=True, exist_ok=True)
    di.configure(di.default_targets(new), busy=lambda: "")
    return old, new


with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)

    # 不像墨池的 server.py 不收
    other = tmp / "other"
    w(other / "server.py", "print('hello')")
    (other / "data").mkdir()
    try:
        di.find_root(str(other))
        ok("server.py 不是墨池的：擋下", False)
    except di.ImportError_:
        ok("server.py 不是墨池的：擋下", True)

    # 日誌：有註記的出圖不能不見
    old, new = fresh_pair(tmp, "log")
    w(new / "data" / "gen_log.jsonl", "\n".join(json.dumps(x) for x in [
        {"t": "gen", "id": "a", "at": 1}, {"t": "gen", "id": "b", "at": 2}, {"t": "mark", "id": "a", "mark": "discard", "at": 3}]) + "\n")
    w(old / "data" / "gen_log.jsonl", json.dumps({"t": "gen", "id": "c", "at": 4}) + "\n")
    di.start(str(old), ["log"])
    wait_done()
    rows = [json.loads(x) for x in (new / "data" / "gen_log.jsonl").read_text().splitlines()]
    ok("日誌：出圖 a 和它的註記都還在", [r["id"] for r in rows if r["t"] == "gen"] == ["a", "b", "c"] and any(r["t"] == "mark" and r["id"] == "a" for r in rows))

    # 搬的途中伺服器剛存的偏好不能被蓋掉（讀新版、合併、寫都在鎖裡）
    old, new = fresh_pair(tmp, "race")
    w(old / "data" / "fav_chars.json", {"v": 1, "at": 1, "tags": ["makima"]})
    w(new / "data" / "fav_chars.json", {"v": 1, "at": 1, "tags": ["yor briar"]})
    real_read = di._read_json

    def racing_read(path):
        out = real_read(path)
        if path.name == "fav_chars.json" and "race-old" in str(path):
            w(new / "data" / "fav_chars.json", {"v": 1, "at": 2, "tags": ["yor briar", "just saved"]})
        return out

    di._read_json = racing_read
    try:
        di.start(str(old), ["fav_chars"])
        wait_done()
    finally:
        di._read_json = real_read
    ok("搬的途中剛存的偏好留著", r(new / "data" / "fav_chars.json")["tags"] == ["makima", "yor briar", "just saved"], str(r(new / "data" / "fav_chars.json")))

    # 舊格式的牌組：最外層就是陣列
    old, new = fresh_pair(tmp, "decks")
    w(old / "data" / "card_decks.json", [{"id": "d-legacy", "name": "舊格式", "tags": ["smile"]}])
    found = {it["key"]: it for it in di.scan(str(old))["items"]}
    ok("舊格式牌組：偵測不會整個壞掉、算得到 1 個", found["decks"].get("add") == 1 and "error" not in found["decks"], json.dumps(found["decks"]))
    di.start(str(old), ["decks"])
    wait_done()
    ok("舊格式牌組：搬過來", [d["id"] for d in r(new / "data" / "card_decks.json")["decks"]] == ["d-legacy"])

    # 使用次數：舊的平面格式、改過名的字不重複加
    old, new = fresh_pair(tmp, "usage")
    w(old / "data" / "card_usage.json", {"colonnade": 9})
    w(new / "data" / "card_usage.json", {"v": 1, "counts": {"column": 4}})
    di.start(str(old), ["usage"])
    wait_done()
    ok("使用次數：舊格式＋改名，取大的（9，不是 13）", r(new / "data" / "card_usage.json")["counts"] == {"column": 9}, str(r(new / "data" / "card_usage.json")))

    # 卡面：新版 manifest 已經記著（縮圖先到、原圖還沒到）就不碰
    old, new = fresh_pair(tmp, "cards")
    oc, nc = old / "web" / "cards", new / "web" / "cards"
    name, entry = card("smile")
    w(oc / name, "OLD")
    w(oc / "thumb" / name, "OLDTHUMB")
    w(oc / "manifest.json", {"smile": entry})
    w(nc / "thumb" / name, "NEWTHUMB")
    w(nc / "manifest.json", {"smile": entry})
    di.start(str(old), ["cards"])
    wait_done()
    ok("卡面：新版已經記著的牌，縮圖不蓋、原圖不補", (nc / "thumb" / name).read_text() == "NEWTHUMB" and not (nc / name).exists())
    # 正在烘焙（.baking 心跳）：略過
    del_entry = {}
    w(nc / "manifest.json", del_entry)
    w(nc / ".baking", "999999")
    di.start(str(old), ["cards"])
    st, _ = wait_done()
    ok("卡面：烘焙的鎖還新就略過", st["items"]["cards"]["state"] == "skip" and not (nc / name).exists())
    (nc / ".baking").unlink()

    # 卡面：新版那張是舊提示詞（公開卡面包比詞庫舊）、舊版已經照新版現在的詞庫重烘 → 換成舊版的（2026-12-02 專案主：
    # 舊版烘好了，新版偵測不到）。兩邊都舊、新版已經是新的：照舊不動。
    old, new = fresh_pair(tmp, "stale")
    oc, nc = old / "web" / "cards", new / "web" / "cards"
    jobs, om, nm0 = [], {}, {}
    for tag, new_p, old_p in (("smile", "smile, v14", "smile, now"), ("1girl", "1girl, v14", "1girl, v13"), ("long hair", "long hair, now", "long hair, now")):
        name = tag.replace(" ", "_") + ".webp"
        jobs.append({"tag": tag, "file": name, "positive": tag + ", now", "rating": "general"})
        om[tag] = {"file": name, "positive": old_p, "rating": "general"}
        nm0[tag] = {"file": name, "positive": new_p, "rating": "general"}
        w(oc / name, "OLD-" + tag)
        w(oc / "thumb" / name, "OLDTHUMB-" + tag)
        w(nc / name, "NEW-" + tag)
        w(nc / "thumb" / name, "NEWTHUMB-" + tag)
    w(new / "scripts" / "card_jobs.json", jobs)
    w(oc / "manifest.json", om)
    w(nc / "manifest.json", nm0)
    import importlib.util as _iu
    _spec = _iu.spec_from_file_location("merge_cards_t", ROOT / "card_tool" / "merge_cards.py")
    mc = _iu.module_from_spec(_spec)
    _spec.loader.exec_module(mc)
    *_rest, kept, refresh = mc.plan(oc.resolve(), nc.resolve())
    ok("雙擊版（merge_cards）：只換新版舊、舊版新的那張", refresh == {"smile"} and kept == 2, f"{refresh} kept={kept}")
    found = {it["key"]: it for it in di.scan(str(old))["items"]}
    ok("偵測：要換 1 張、補 0 張", (found["cards"]["add"], found["cards"]["replace"]) == (0, 1), json.dumps(found["cards"]))
    di.start(str(old), ["cards"])
    st, _ = wait_done()
    nm = r(nc / "manifest.json")
    ok("換成舊版重烘的那張：原圖、縮圖、manifest 都換", (nc / "smile.webp").read_text() == "OLD-smile" and (nc / "thumb" / "smile.webp").read_text() == "OLDTHUMB-smile" and nm["smile"]["positive"] == "smile, now", json.dumps(nm))
    ok("兩邊都舊、新版已經是新的：不動", (nc / "1girl.webp").read_text() == "NEW-1girl" and nm["1girl"]["positive"] == "1girl, v14" and (nc / "long_hair.webp").read_text() == "NEW-long hair")
    found = {it["key"]: it for it in di.scan(str(old))["items"]}
    ok("換完再偵測：沒有要換的", (found["cards"]["add"], found["cards"]["replace"]) == (0, 0), json.dumps(found["cards"]))

    # 偵測不修檔：新版的偏好壞了、.bak 是好的，按偵測不能動到它
    old, new = fresh_pair(tmp, "scan")
    w(old / "data" / "fav_chars.json", {"v": 1, "at": 1, "tags": ["makima"]})
    w(new / "data" / "fav_chars.json", "{broken")
    w(new / "data" / "fav_chars.json.bak", {"v": 1, "at": 1, "tags": ["yor briar"]})
    di.scan(str(old))
    ok("偵測不修檔", (new / "data" / "fav_chars.json").read_text() == "{broken" and not list((new / "data").glob("*.corrupt-*")))

    # 連按兩次：第二次擋下；每次搬一個新的備份資料夾
    old, new = fresh_pair(tmp, "twice")
    w(old / "data" / "fav_hand.json", {"v": 1, "at": 1, "tags": ["smile"]})
    w(new / "data" / "fav_hand.json", {"v": 1, "at": 1, "tags": ["1girl"]})
    di.start(str(old), ["fav_hand"])
    try:
        di.start(str(old), ["fav_hand"])
        ok("連按兩次：第二次擋下", False)
    except RuntimeError:
        ok("連按兩次：第二次擋下", True)
    wait_done()
    time.sleep(0.01)
    di.start(str(old), ["fav_hand"])
    wait_done()
    ok("每次搬一個新的備份資料夾", len(list((new / "data").glob("import-backup-*"))) == 2)

    # 舊版存過清空的群組勾選：照搬（清空）
    old, new = fresh_pair(tmp, "picks")
    w(old / "data" / "group_picks.json", {"v": 1, "at": 2, "picks": {}})
    w(new / "data" / "group_picks.json", {"v": 1, "at": 1, "picks": {"pose": {"ids": ["g-x"], "mode": "whole"}}})
    di.start(str(old), ["groups"])
    wait_done()
    ok("舊版清空的群組勾選照搬", r(new / "data" / "group_picks.json")["picks"] == {})

    # 金鑰：要重開
    old, new = fresh_pair(tmp, "secrets")
    w(old / ".secrets" / "discord.json", {"token": "x"})
    di.start(str(old), ["secrets"])
    st, _ = wait_done()
    ok("搬了金鑰：提示要重開", st["restart"] is True and r(new / ".secrets" / "discord.json")["token"] == "x")

    # 作品冊：不搬備份、壞檔留底、垃圾桶
    old, new = fresh_pair(tmp, "album")
    for rel in ("w-1.json", "w-1.json.bak", "w-2.json.corrupt-20261201", "files/.trash/x.png", "files/ok.png"):
        w(old / "data" / "recipes" / rel, "{}")
    found = {it["key"]: it for it in di.scan(str(old))["items"]}
    ok("作品冊：只算正常的檔（2 個）", found["album"]["total"] == 2, json.dumps(found["album"]))

    # 符號連結指到外面的不搬（建不了連結的系統略過）
    old, new = fresh_pair(tmp, "link")
    outside = tmp / "outside.txt"
    w(outside, "SECRET")
    (old / "data" / "workflows").mkdir(parents=True)
    try:
        (old / "data" / "workflows" / "evil.json").symlink_to(outside)
        made = True
    except OSError:
        made = False
    if made:
        found = {it["key"]: it for it in di.scan(str(old))["items"]}
        ok("符號連結指到外面的不搬", found["workflows"]["total"] == 0)

    # ------------------------------------------------------------ 2026-12-25：壞檔、搬第二次、桌面版外層資料夾
    def scan1(root, key):
        return {it["key"]: it for it in di.scan(str(root))["items"]}[key]

    def move(root, *keys):
        di.start(str(root), list(keys))
        return wait_done()[0]

    def snap(root):
        return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob("*") if p.is_file()}

    # 舊版的檔壞了、.bak 是好的：讀 .bak，舊版的資料夾一個位元組都不動
    deck = {"id": "d-1", "name": "海邊", "tags": ["smile"], "updatedAt": 5}
    good = {
        "decks": ("card_decks.json", {"v": 1, "decks": [deck]}),
        "groups": ("card_groups.json", {"v": 1, "groups": [{"id": "g-1", "name": "群", "section": "pose", "tags": ["sitting"], "updatedAt": 5}]}),
        "fav_groups": ("fav_groups.json", {"v": 1, "at": 5, "groups": [{"id": "f-1", "name": "夏", "color": "ink", "tags": []}]}),
        "custom": ("custom_cards.json", {"v": 1, "cards": [{"id": "c_1", "name": "自製", "updatedAt": 5}]}),
        "fav_chars": ("fav_chars.json", {"v": 1, "at": 5, "tags": ["makima"]}),
        "usage": ("card_usage.json", {"v": 1, "counts": {"smile": 3}}),
        "server": ("settings.json", {"comfyApi": "http://old:8188"}),
    }
    for why, broken in (("截斷", None), ("空檔", ""), ("樣子不對", "1")):
        for with_bak in (True, False):
            old, new = fresh_pair(tmp, f"broken-{why}-{with_bak}")
            for key, (name, data) in good.items():
                text = json.dumps(data, ensure_ascii=False)
                w(old / "data" / name, text[: len(text) // 2] if broken is None else broken)
                if with_bak:
                    w(old / "data" / (name + ".bak"), text)
                w(new / "data" / name, data if key == "server" else {"v": 1, "decks": [], "groups": [], "cards": [], "tags": [], "counts": {}})
            before, mine = snap(old), snap(new)
            errs = {k: scan1(old, k).get("error") for k in good}
            st = move(old, *good)
            states = {k: v["state"] for k, v in st["items"].items()}
            if with_bak:
                ok(f"舊檔{why}、有 .bak：偵測讀得到、七項都搬好", not any(errs.values()) and set(states.values()) == {"done"}, f"{errs} {st['items']}")
                ok(f"舊檔{why}、有 .bak：牌組真的搬過來", [x["id"] for x in r(new / "data" / "card_decks.json")["decks"]] == ["d-1"] and r(new / "data" / "fav_chars.json")["tags"] == ["makima"])
            else:
                ok(f"舊檔{why}、沒有 .bak：偵測標出讀不到、說是哪個檔", all(e and good[k][0] in e for k, e in errs.items()), str(errs))
                ok(f"舊檔{why}、沒有 .bak：每一項都標失敗，不算搬好", set(states.values()) == {"error"}, str(st["items"]))
                after = {k: v for k, v in snap(new).items() if not k.endswith(".lock")}
                ok(f"舊檔{why}、沒有 .bak：這邊的檔都沒動", after == mine, str(set(after) ^ set(mine)))
            ok(f"舊檔{why}（.bak {with_bak}）：舊版資料夾一個位元組都沒動", snap(old) == before)

    # 檔案不存在＝沒有，不是錯誤（只有 .bak 也一樣）
    old, new = fresh_pair(tmp, "missing")
    ok("舊版沒有這個檔：found=false、沒有錯誤", not any(it["found"] or it.get("error") for it in di.scan(str(old))["items"]))

    # 一項裡有兩個檔，壞一個：整項不動；別項照搬
    old, new = fresh_pair(tmp, "half")
    w(old / "data" / "card_groups.json", good["groups"][1])
    w(old / "data" / "group_picks.json", "{broken")
    w(old / "data" / "card_decks.json", good["decks"][1])
    st = move(old, "groups", "decks")
    ok("群組勾選壞了：群組整項標失敗、沒寫一半；牌組照搬", st["items"]["groups"]["state"] == "error" and not (new / "data" / "card_groups.json").exists() and st["items"]["decks"]["state"] == "done", str(st["items"]))
    ok("群組勾選壞了：偵測就看得到", "group_picks.json" in (scan1(old, "groups").get("error") or ""))

    # 日誌：整份讀不懂才算壞；壞幾行照舊跳過
    old, new = fresh_pair(tmp, "badlog")
    w(old / "data" / "gen_log.jsonl", "\x00\x00\x00\n")
    ok("日誌整份讀不懂：讀不到、不算搬好", scan1(old, "log").get("error") and move(old, "log")["items"]["log"]["state"] == "error")
    w(old / "data" / "gen_log.jsonl", json.dumps({"t": "gen", "id": "a", "at": 1}) + "\n{\"t\": \"gen")
    ok("日誌最後一行斷掉：其他照搬", not scan1(old, "log").get("error") and move(old, "log")["items"]["log"]["state"] == "done")

    # 作品：壞的那一件用 .bak；沒有 .bak 就不搬那一件、不蓋掉這邊好的，並且說出來
    old, new = fresh_pair(tmp, "badalbum")
    w(old / "data" / "recipes" / "w-1.json", "{broken")
    w(old / "data" / "recipes" / "w-2.json", "{broken")
    w(old / "data" / "recipes" / "w-2.json.bak", {"id": "w-2"})
    w(old / "data" / "recipes" / "w-3.json", {"id": "w-3"})
    w(new / "data" / "recipes" / "w-1.json", {"id": "w-1", "v": "good"})
    st = move(old, "album")
    rec = new / "data" / "recipes"
    ok("作品壞一件：標失敗、說哪一件，這邊好的沒被蓋", st["items"]["album"]["state"] == "error" and "w-1.json" in st["items"]["album"]["text"] and r(rec / "w-1.json")["v"] == "good", str(st["items"]))
    ok("作品壞一件：其他照搬、有 .bak 的用 .bak", r(rec / "w-2.json") == {"id": "w-2"} and r(rec / "w-3.json") == {"id": "w-3"} and st["done"] == st["total"])

    # 搬第二次：留改得比較晚的、刪掉的不回來
    now = int(time.time() * 1000)
    for key, name, field in (("decks", "card_decks.json", "decks"), ("groups", "card_groups.json", "groups"), ("custom", "custom_cards.json", "cards")):
        old, new = fresh_pair(tmp, "again-" + key)
        mk = lambda i, n, at=0: {"id": i, "name": n, **({"updatedAt": at} if at else {})}  # noqa: E731
        op, np = old / "data" / name, new / "data" / name
        w(op, {"v": 1, field: [mk("a", "a", 100), mk("b", "b", 100), mk("c", "c", 100), mk("n", "n"), mk("d", "d", 100), mk("e", "e", 100)]})
        ok(f"{key} 第一次：六個都是新的", scan1(old, key)["add"] == 6)
        move(old, key)
        # 這邊：a 改過、b 沒動、n 改過（沒有時間欄位）、d 和 e 刪掉、自己新建 z。舊版：b、e 又改過
        w(np, {"v": 1, field: [mk("z", "z", now), mk("a", "a 新版改的", now), mk("b", "b", 100), mk("c", "c", 100), mk("n", "n 新版改的")]})
        w(op, {"v": 1, field: [mk("a", "a", 100), mk("b", "b 舊版後來改的", 200), mk("c", "c", 100), mk("n", "n"), mk("d", "d", 100), mk("e", "e 舊版後來改的", 200)]})
        s = scan1(old, key)
        ok(f"{key} 第二次：偵測數得對", [s[k] for k in ("total", "add", "replace", "keep", "gone")] == [6, 1, 1, 3, 1], json.dumps(s))
        move(old, key)
        got = [x["name"] for x in r(np)[field]]
        ok(f"{key} 第二次：新版改過的留著、舊版比較晚的換過來、刪掉的不回來", got == ["z", "a 新版改的", "b 舊版後來改的", "c", "n 新版改的", "e 舊版後來改的"], str(got))
        move(old, key)
        ok(f"{key} 第三次：結果一樣", [x["name"] for x in r(np)[field]] == got)
        # 這邊的檔不見、或壞掉重來過：不是使用者刪的，整份搬回來
        np.unlink()
        ok(f"{key}：這邊的檔不見了，整份再搬回來", scan1(old, key)["add"] == 6)
        w(np, {"v": 1, field: [mk("z", "z", now)]})
        w(np.with_name(np.name + ".corrupt-20261225-000000"), "{broken")
        ok(f"{key}：這邊的檔壞過，不把少掉的當成刪掉的", (scan1(old, key)["add"], scan1(old, key)["gone"]) == (6, 0), json.dumps(scan1(old, key)))

    # 偏好卡牌的群組：每組沒有時間，看整份檔的 at
    old, new = fresh_pair(tmp, "again-fav")
    fg = lambda i, n: {"id": i, "name": n, "color": "ink", "tags": []}  # noqa: E731
    op, np = old / "data" / "fav_groups.json", new / "data" / "fav_groups.json"
    w(op, {"v": 1, "at": 100, "groups": [fg("a", "a"), fg("b", "b")]})
    move(old, "fav_groups")
    ok("偏好群組：搬完記下整份的時間", r(np).get("at", 0) >= now)
    w(np, {"v": 1, "at": now + 1000, "groups": [fg("a", "a 新版改的")]})
    move(old, "fav_groups")
    ok("偏好群組第二次：新版改過的留著、刪掉的不回來", [x["name"] for x in r(np)["groups"]] == ["a 新版改的"], str(r(np)))
    w(op, {"v": 1, "at": now + 9_000_000, "groups": [fg("a", "a 舊版後來改的")]})
    move(old, "fav_groups")
    ok("偏好群組：舊版那份存得比較晚就換", [x["name"] for x in r(np)["groups"]] == ["a 舊版後來改的"])
    w(np, {"v": 1, "groups": [fg("a", "沒記時間")]})
    move(old, "fav_groups")
    ok("偏好群組：這邊沒記時間就留這邊的", [x["name"] for x in r(np)["groups"]] == ["沒記時間"])

    # 每段勾的群組：新版後來改的勾選留著
    old, new = fresh_pair(tmp, "again-picks")
    w(old / "data" / "card_groups.json", good["groups"][1])
    w(old / "data" / "group_picks.json", {"v": 1, "at": 100, "picks": {"pose": {"ids": ["g-1"], "mode": "whole"}}})
    move(old, "groups")
    ok("群組勾選第一次：照搬", r(new / "data" / "group_picks.json")["picks"] == {"pose": {"ids": ["g-1"], "mode": "whole"}})
    w(new / "data" / "group_picks.json", {"v": 1, "at": now + 1000, "picks": {}})
    st = move(old, "groups")
    ok("群組勾選第二次：新版後來清空的留著", st["items"]["groups"]["state"] == "done" and r(new / "data" / "group_picks.json")["picks"] == {})

    # 桌面版：外面那層資料夾（裡面的 app\\ 才是墨池）
    desk = tmp / "Local" / "Mochi"
    w(desk / "app" / "server.py", "# 墨池 server")
    w(desk / "app" / "data" / "card_decks.json", good["decks"][1])
    w(desk / "mochi.exe", "")
    inner = (desk / "app").resolve()
    ok("桌面版：貼外層、app、app\\data 都找得到", [di.find_root(str(p)) for p in (desk, desk / "app", desk / "app" / "data")] == [inner] * 3)
    di.configure(di.default_targets(desk / "app"), busy=lambda: "")
    try:
        di.find_root(str(desk))
        ok("桌面版：貼自己的外層也擋下", False)
    except di.ImportError_ as exc:
        ok("桌面版：貼自己的外層也擋下", "現在開著" in str(exc), str(exc))

print()
if failed:
    print(f"{failed} 項沒過")
    sys.exit(1)
print("全部通過")
