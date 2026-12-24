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
    w(old / "data" / "fav_groups.json", {"v": 1, "at": 1, "groups": [
        {"id": "fg-same", "name": "舊夏天", "color": "jade", "tags": ["smile"]},
        {"id": "fg-old", "name": "只有舊版", "color": "plum", "tags": ["1girl"]}]})
    w(old / "data" / "card_groups.json", {"v": 1, "groups": [
        {"id": "g-same", "name": "舊的名字", "section": "pose", "tags": ["sitting"]},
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
        {"id": "g-same", "name": "新的名字", "section": "pose", "tags": ["standing"]}]})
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
    ok("偵測：群組 1 張新增、1 張同 id", (found["groups"]["add"], found["groups"]["replace"]) == (1, 1))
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
    ok("偏好卡牌的群組：照 id 合併、同 id 用舊版、舊版獨有的加在後面", [(x["id"], x["name"]) for x in fg] == [("fg-same", "舊夏天"), ("fg-old", "只有舊版")])
    g = {x["id"]: x for x in r(d / "card_groups.json")["groups"]}
    ok("群組：同 id 用舊版、新版獨有的留著、舊版獨有的加進來", g["g-same"]["name"] == "舊的名字" and "g-new" in g and "g-old" in g)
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
    w(old / "data" / "group_picks.json", {"v": 1, "at": 1, "picks": {}})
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

print()
if failed:
    print(f"{failed} 項沒過")
    sys.exit(1)
print("全部通過")
