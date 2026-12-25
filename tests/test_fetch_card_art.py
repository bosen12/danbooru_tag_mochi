#!/usr/bin/env python3
"""fetch_card_art.py：什麼時候要下載（缺圖、舊版的圖）、解包只換上一版公開包放的圖。不連網。"""
from __future__ import annotations

import json
import sys
import tempfile
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import fetch_card_art as fc  # noqa: E402

failed = 0


def ok(name: str, cond: bool, detail: str = "") -> None:
    global failed
    if not cond:
        failed += 1
        print(f"FAIL {name}" + (f"\n  {detail}" if detail else ""))
    else:
        print(f"ok   {name}")


# 換版時版本號、網址、標記、增量包要一起換（2026-12-02：BASE 換成 v14，標記還叫 .card-art-v13，
# 有 v13 的人永遠抓不到 v14 的增量包）。看原始碼裡寫死的網址，不看 CARD_ART_BASE。
import re  # noqa: E402
_src = (Path(__file__).resolve().parents[1] / "scripts" / "fetch_card_art.py").read_text(encoding="utf-8")
_base = re.search(r'BASE = os\.environ\.get\("CARD_ART_BASE"\) or "([^"]+)"', _src)
ok(f"網址是這一版（{fc.PACK_VERSION}）的 Release", bool(_base) and f"/card-art-{fc.PACK_VERSION}/" in _base.group(1), _base.group(1) if _base else "找不到 BASE")
ok("標記照這一版命名", fc.MARKER.name == f".card-art-{fc.PACK_VERSION}" and fc.THUMB_MARKER.name == f".card-art-{fc.PACK_VERSION}-thumbs", fc.MARKER.name)
ok("增量包是從上一版來的，不是這一版", not fc.UPDATE or fc.UPDATE["from"] != fc.PACK_VERSION, str(fc.UPDATE))


tmp = Path(tempfile.mkdtemp())
cards = tmp / "cards"
cards.mkdir()
fc.CARDS = cards
fc.JOBS = tmp / "card_jobs.json"
fc.MARKER = cards / ".card-art-test"
# 這一段也會解包：升級清單、縮圖標記、下載暫存都要在暫存資料夾（以前漏了 UPGRADE，寫進真的 web/cards，
# 剛 clone 下來沒有 web/cards 的 CI 直接炸）。
fc.UPGRADE = cards / ".card-art-upgrade.json"
fc.THUMB_MARKER = cards / ".card-art-test-thumbs"
fc.PARTS = cards / ".card-art-download"
fc.PACK_LIST = tmp / "no-pack-list.json"  # 前幾條測「沒有包內清單」的舊行為，不讀 repo 裡那份

OLD = "1girl, solo, adult, ponytail, upper body"
NEW = "1girl, solo, adult, ponytail, portrait"
jobs = [
    {"tag": "ponytail", "file": "ponytail.webp", "positive": NEW, "rating": "general"},
    {"tag": "red hair", "file": "red_hair.webp", "positive": "red hair, portrait", "rating": "general"},
    {"tag": "nsfw thing", "file": "x.webp", "positive": "x", "rating": "explicit"},
]
fc.JOBS.write_text(json.dumps(jobs), encoding="utf-8")


def manifest(m):
    (cards / "manifest.json").write_text(json.dumps(m), encoding="utf-8")


ok("缺圖：要下載", fc.have_enough() is False)
(cards / "ponytail.webp").write_bytes(b"old")
(cards / "red_hair.webp").write_bytes(b"mine")
manifest({"ponytail": {"file": "ponytail.webp", "positive": NEW}, "red hair": {"file": "red_hair.webp", "positive": "red hair, portrait"}})
ok("圖都在、提示詞都對得上：不用下載（色情分級的不算）", fc.have_enough() is True)
manifest({"ponytail": {"file": "ponytail.webp", "positive": OLD}, "red hair": {"file": "red_hair.webp", "positive": "my own red hair"}})
ok("圖都在但有舊版的（提示詞跟卡面清單不一樣）：要下載一次", fc.have_enough() is False)
fc.MARKER.write_text("x", encoding="utf-8")
ok("下載過這一版（有標記）：不再抓，不會每次啟動都重抓", fc.have_enough() is True)
fc.MARKER.unlink()

# 名字寫錯版本的標記：內容是這一版的網址就認回來，內容是別版網址（真的舊版）不動
_marker, _thumb = fc.MARKER, fc.THUMB_MARKER
fc.MARKER, fc.THUMB_MARKER = cards / f".card-art-{fc.PACK_VERSION}", cards / f".card-art-{fc.PACK_VERSION}-thumbs"
_url = f"https://github.com/x/y/releases/download/card-art-{fc.PACK_VERSION}/"
(cards / ".card-art-v13").write_text("https://github.com/x/y/releases/download/card-art-v13/\n", encoding="utf-8")
fc.fix_misnamed_markers()
ok("真的舊版標記（內容是舊版網址）：不當成這一版", not fc.MARKER.exists())
(cards / ".card-art-v13").write_text(_url + "\n", encoding="utf-8")
(cards / ".card-art-v13-thumbs").write_text(_url + "\n", encoding="utf-8")


class Listed:
    """檔案系統列檔的順序不固定（Windows 照字母，Linux、macOS 不一定）：指定先列誰，兩種順序都要測。"""
    def __init__(self, thumbs_first: bool):
        self.thumbs_first = thumbs_first

    def glob(self, pattern):
        return sorted(cards.glob(pattern), key=lambda p: p.name.endswith("-thumbs"), reverse=self.thumbs_first)


for thumbs_first in (False, True):
    how = "先列縮圖標記" if thumbs_first else "先列完成標記"
    fc.CARDS = Listed(thumbs_first)
    fc.fix_misnamed_markers()
    fc.CARDS = cards
    ok(f"名字寫成 v13、內容是這一版網址：補上這一版的標記（{how}）", fc.MARKER.exists() and fc.have_enough() is True)
    ok(f"這一版已經完成：不再補縮圖標記，不然下次以為原圖還沒抓完（{how}）", not fc.THUMB_MARKER.exists())
    fc.MARKER.unlink()
    fc.THUMB_MARKER.unlink(missing_ok=True)
(cards / ".card-art-v13").unlink()
fc.fix_misnamed_markers()
ok("只抓到一半（縮圖標記寫錯版本）：補上這一版的縮圖標記，接著抓原圖", fc.THUMB_MARKER.exists() and not fc.MARKER.exists())
fc.THUMB_MARKER.unlink()
(cards / ".card-art-v13-thumbs").unlink()
fc.MARKER, fc.THUMB_MARKER = _marker, _thumb

# 包裡有哪些卡（card_art_pack.json）：缺的、舊的都不在包裡就不下載，交給烘焙。
fc.PACK_LIST = tmp / "card_art_pack.json"
fc.PACK_LIST.write_text(json.dumps({"ponytail": OLD, "red hair": "red hair, upper body"}), encoding="utf-8")
ok("舊版的那張包裡也是舊版：下載補不到，不抓", fc.have_enough() is True)
fc.PACK_LIST.write_text(json.dumps({"ponytail": NEW}), encoding="utf-8")
ok("包裡有新版：抓", fc.have_enough() is False)
(cards / "red_hair.webp").rename(cards / "red_hair.bak")
manifest({"ponytail": {"file": "ponytail.webp", "positive": NEW}})
fc.PACK_LIST.write_text(json.dumps({"ponytail": NEW}), encoding="utf-8")
ok("缺的卡不在包裡（詞庫比包新）：不抓", fc.have_enough() is True)
fc.PACK_LIST.write_text(json.dumps({"ponytail": NEW, "red hair": "red hair, portrait"}), encoding="utf-8")
ok("缺的卡在包裡：抓", fc.have_enough() is False)
fc.PACK_LIST = tmp / "missing.json"
ok("沒有包內清單：照舊有缺就抓", fc.have_enough() is False)
(cards / "red_hair.bak").rename(cards / "red_hair.webp")
manifest({"ponytail": {"file": "ponytail.webp", "positive": OLD}, "red hair": {"file": "red_hair.webp", "positive": "my own red hair"}})

# 解包：只換上一版公開包放的（本機提示詞 = previous.json 記的），自己烘的（red hair）不碰
pack = tmp / "pack.zip"
with zipfile.ZipFile(pack, "w") as z:
    z.writestr("cards/ponytail.webp", b"new")
    z.writestr("cards/red_hair.webp", b"public red")
    z.writestr("cards/manifest.json", json.dumps({"ponytail": {"file": "ponytail.webp", "positive": NEW}, "red hair": {"file": "red_hair.webp", "positive": "red hair, portrait"}}))
    z.writestr("cards/previous.json", json.dumps({"ponytail": OLD, "red hair": "red hair, upper body"}))
fc.unpack(pack)
m = json.loads((cards / "manifest.json").read_text(encoding="utf-8"))
ok("上一版公開包放的舊圖換成新的", (cards / "ponytail.webp").read_bytes() == b"new" and m["ponytail"]["positive"] == NEW)
ok("自己烘的不被蓋（圖和 manifest 都留著）", (cards / "red_hair.webp").read_bytes() == b"mine" and m["red hair"]["positive"] == "my own red hair")


# v7：縮圖包先、原圖包後（兩包都從本機 file:// 抓，不連網）。
import hashlib  # noqa: E402
import io  # noqa: E402
import contextlib  # noqa: E402

src = tmp / "release"
src.mkdir()
with zipfile.ZipFile(src / "card-art-thumbs.zip", "w") as z:
    z.writestr("cards/thumb/ponytail.webp", b"thumb new")
    z.writestr("cards/thumb/bob.webp", b"thumb bob")
    z.writestr("cards/manifest.json", json.dumps({"ponytail": {"file": "ponytail.webp", "positive": NEW, "thumb": True}, "bob": {"file": "bob.webp", "positive": "bob, portrait", "thumb": True}}))
    z.writestr("cards/previous.json", json.dumps({"ponytail": OLD}))
with zipfile.ZipFile(src / "card-art-full.zip", "w") as z:
    z.writestr("cards/ponytail.webp", b"full new")
    z.writestr("cards/bob.webp", b"full bob")


def packinfo(name):
    data = (src / name).read_bytes()
    return {"name": name, "size": len(data), "sha256": hashlib.sha256(data).hexdigest()}


cards2 = tmp / "cards2"
cards2.mkdir()
fc.CARDS = cards2
fc.MARKER = cards2 / ".card-art-v7"
fc.THUMB_MARKER = cards2 / ".card-art-v7-thumbs"
fc.UPGRADE = cards2 / ".card-art-upgrade.json"
fc.PARTS = cards2 / ".card-art-download"
fc.PACK_LIST = tmp / "missing.json"
fc.BASE = src.as_uri() + "/"
fc.THUMBS, fc.FULL = packinfo("card-art-thumbs.zip"), packinfo("card-art-full.zip")
fc.JOBS.write_text(json.dumps([{"tag": "ponytail", "file": "ponytail.webp", "positive": NEW, "rating": "general"}, {"tag": "bob", "file": "bob.webp", "positive": "bob, portrait", "rating": "general"}]), encoding="utf-8")
# 本機原本有上一版公開包放的 ponytail（舊提示詞）：兩包都要換成新的。
(cards2 / "ponytail.webp").write_bytes(b"full old")
(cards2 / "thumb").mkdir()
(cards2 / "thumb" / "ponytail.webp").write_bytes(b"thumb old")
(cards2 / "manifest.json").write_text(json.dumps({"ponytail": {"file": "ponytail.webp", "positive": OLD}}), encoding="utf-8")

# 原圖包抓壞（雜湊對不上）：縮圖已經解好、留著標記，下次只抓原圖包。
real_full = fc.FULL
fc.FULL = {**real_full, "sha256": "0" * 64}
sys.argv = ["fetch_card_art.py"]
out = io.StringIO()
with contextlib.redirect_stdout(out):
    rc = fc.main()
text = out.getvalue()
ok("原圖包對不上：回 2，不解", rc == 2 and not (cards2 / "bob.webp").exists(), text)
ok("縮圖包先好：縮圖、manifest 都在，印出讓面板叫人重新整理的那一行", (cards2 / "thumb" / "bob.webp").read_bytes() == b"thumb bob"
   and "Card thumbnails ready" in text and json.loads((cards2 / "manifest.json").read_text(encoding="utf-8"))["bob"]["file"] == "bob.webp", text)
ok("上一版公開包放的縮圖換新；要換的原圖記下來給原圖包", (cards2 / "thumb" / "ponytail.webp").read_bytes() == b"thumb new"
   and json.loads(fc.UPGRADE.read_text(encoding="utf-8")) == ["ponytail.webp"])
ok("縮圖好了留標記（下次不重抓縮圖）、這一版還沒完成", fc.THUMB_MARKER.exists() and not fc.MARKER.exists())

fc.FULL = real_full
(src / "card-art-thumbs.zip").rename(src / "gone.zip")  # 縮圖包不見了也沒關係：這次不該再抓它
out = io.StringIO()
with contextlib.redirect_stdout(out):
    rc = fc.main()
text = out.getvalue()
(src / "gone.zip").rename(src / "card-art-thumbs.zip")
ok("下次啟動：只接著抓原圖包", rc == 0 and "Card thumbnails ready" not in text, text)
ok("原圖都到了：上一版的舊原圖也換新", (cards2 / "bob.webp").read_bytes() == b"full bob" and (cards2 / "ponytail.webp").read_bytes() == b"full new")
ok("完成：這一版的標記、縮圖標記和要換的清單都收掉", fc.MARKER.exists() and not fc.THUMB_MARKER.exists() and not fc.UPGRADE.exists())
ok("裝好之後下次啟動不再下載", fc.have_enough() is True)

# v13 起：有上一版（.card-art-<from>）的人只抓增量包，縮圖、原圖、manifest 都在同一包。
NEWER = "1girl, solo, adult, ponytail, portrait, looking at viewer"
with zipfile.ZipFile(src / "card-art-update.zip", "w") as z:
    z.writestr("cards/thumb/ponytail.webp", b"thumb v13")
    z.writestr("cards/thumb/cat.webp", b"thumb cat")
    z.writestr("cards/ponytail.webp", b"full v13")
    z.writestr("cards/cat.webp", b"full cat")
    z.writestr("cards/manifest.json", json.dumps({"ponytail": {"file": "ponytail.webp", "positive": NEWER, "thumb": True}, "cat": {"file": "cat.webp", "positive": "cat", "thumb": True}}))
    z.writestr("cards/previous.json", json.dumps({"ponytail": NEW}))
(cards2 / "bob.webp").write_bytes(b"my own bob")  # 自己重烘過的：不在增量包裡，也不能被碰
fc.MARKER.rename(cards2 / ".card-art-v12")
fc.MARKER = cards2 / ".card-art-v13"
fc.UPDATE = {**packinfo("card-art-update.zip"), "from": "v12"}
for name in ("card-art-thumbs.zip", "card-art-full.zip"):  # 增量就夠：兩個整包都不該被抓
    (src / name).rename(src / (name + ".gone"))
fc.JOBS.write_text(json.dumps([{"tag": "ponytail", "file": "ponytail.webp", "positive": NEWER, "rating": "general"}, {"tag": "bob", "file": "bob.webp", "positive": "bob, portrait", "rating": "general"}, {"tag": "cat", "file": "cat.webp", "positive": "cat", "rating": "general"}]), encoding="utf-8")
ok("有上一版、缺新的卡：要下載", fc.have_enough() is False)
out = io.StringIO()
with contextlib.redirect_stdout(out):
    rc = fc.main()
text = out.getvalue()
m = json.loads((cards2 / "manifest.json").read_text(encoding="utf-8"))
ok("只抓增量包就完成", rc == 0 and "Card art update" in text and fc.MARKER.exists(), text)
ok("增量包的新卡縮圖、原圖都到了", (cards2 / "cat.webp").read_bytes() == b"full cat" and (cards2 / "thumb" / "cat.webp").read_bytes() == b"thumb cat" and m["cat"]["positive"] == "cat")
ok("上一版放的、這一版重畫的：縮圖原圖當場換新，不留給原圖包的清單", (cards2 / "ponytail.webp").read_bytes() == b"full v13"
   and (cards2 / "thumb" / "ponytail.webp").read_bytes() == b"thumb v13" and m["ponytail"]["positive"] == NEWER and not fc.UPGRADE.exists())
ok("自己烘的不碰", (cards2 / "bob.webp").read_bytes() == b"my own bob")
ok("裝好增量包之後不再下載", fc.have_enough() is True)
fc.MARKER.unlink()
(cards2 / ".card-art-v12").unlink()
for name in ("card-art-thumbs.zip", "card-art-full.zip"):
    (src / (name + ".gone")).rename(src / name)
fc.MARKER = cards2 / ".card-art-v13"
(cards2 / "cat.webp").unlink()  # 缺一張、又沒有上一版的標記
out = io.StringIO()
with contextlib.redirect_stdout(out):
    rc = fc.main()
ok("沒有上一版的標記：照舊抓兩個整包", rc == 0 and "Card art update" not in out.getvalue() and "thumbnails first" in out.getvalue(), out.getvalue())

# 分段下載：網路一直斷，但每次都往前就抓得完；連續 4 次沒進度才放棄。
import errno  # noqa: E402

seg = tmp / "seg"
seg.mkdir()
BLOB = bytes(range(256)) * 40
calls = []


class Drop(io.BytesIO):
    status = 206


def flaky(give):
    """每次連線只給 give(第幾次) 個位元組就斷。"""
    def urlopen(req, timeout=0):
        calls.append(req.get_header("Range"))
        a = int(calls[-1].split("=")[1].split("-")[0])
        return Drop(BLOB[a:][: give(len(calls))])
    return urlopen


def segment(give, i):
    calls.clear()
    fc.urllib.request.urlopen = flaky(give)
    try:
        fc._fetch_segment("http://x.test/a", seg, i, 0, len(BLOB) - 1, [0] * 9)
        return ""
    except OSError as err:
        return str(err)


real_open, real_sleep = fc.urllib.request.urlopen, fc.time.sleep
fc.time.sleep = lambda s: None
try:
    said = segment(lambda n: 1000, 0)
    ok("分段：斷 10 次、每次都有進度，照樣抓完而且內容對", said == "" and len(calls) == 11 and (seg / "part-0").read_bytes() == BLOB, f"{said} {len(calls)}")
    said = segment(lambda n: 0, 1)
    ok("分段：連續 4 次沒進度就放棄", "segment 1" in said and len(calls) == 4, f"{said} {len(calls)}")
    said = segment(lambda n: 1000 if n == 3 else 0, 2)
    ok("分段：中間有進度就重新算 4 次", "segment 2" in said and len(calls) == 7, f"{said} {len(calls)}")
    BLOB_ALL, BLOB = BLOB, BLOB * 2
    calls.clear()
    fc.urllib.request.urlopen = flaky(lambda n: len(BLOB))
    try:
        fc._fetch_segment("http://x.test/a", seg, 3, 0, len(BLOB_ALL) - 1, [0] * 9)
        said = ""
    except OSError as err:
        said = str(err)
    ok("分段：伺服器給得比要的多，不會一直重抓", "segment 3" in said and len(calls) == 4, f"{said} {len(calls)}")

    # 磁碟滿了：不重試，退出碼 5，說原因。
    def full(req, timeout=0):
        calls.append(1)
        raise OSError(errno.ENOSPC, "No space left on device")

    calls.clear()
    fc.urllib.request.urlopen = full
    try:
        fc._fetch_segment("http://x.test/a", seg, 4, 0, 9, [0] * 9)
        said = None
    except OSError as err:
        said = err.errno
    ok("磁碟滿了：分段不重試", said == errno.ENOSPC and len(calls) == 1, f"{said} {len(calls)}")
finally:
    fc.urllib.request.urlopen, fc.time.sleep = real_open, real_sleep


def no_space(*a, **k):
    raise OSError(errno.ENOSPC, "No space left on device")


real_download, real_verify, real_unpack = fc.download, fc.verify, fc.unpack
try:
    for name, swap in (("下載", {"download": no_space}), ("解壓", {"download": lambda *a, **k: None, "verify": lambda *a: True, "unpack": no_space})):
        fc.download, fc.verify, fc.unpack = real_download, real_verify, real_unpack
        for k, v in swap.items():
            setattr(fc, k, v)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = fc.fetch_pack({"name": "a.zip"}, tmp, "")[0]
        ok(f"{name}時磁碟滿了：退出碼 5，說空間不足", rc == fc.DISK_FULL == 5 and "disk space" in out.getvalue(), f"{rc} {out.getvalue()}")
finally:
    fc.download, fc.verify, fc.unpack = real_download, real_verify, real_unpack

if failed:
    print(f"\n{failed} failed")
    sys.exit(1)
print("\nok")
