#!/usr/bin/env python3
"""真實比例：同時有這些標籤的圖裡，每張牌出現幾次（/api/complete/ratios）。數字是全站精確值，不抽樣。

原始資料是 related_from_dataset.py 下載的那份（1,174 萬張圖、4.47 億個標籤）加上 fetch_danbooru_meta.py 的分級。
直接掃一次要好幾秒，所以先整理成一份索引（scripts/.cache_related_tags/ratio_index/<指紋>/，約 1 GB，不進 git），查的時候用 mmap 讀。

索引怎麼排（建一次一、兩分鐘，在低優先權的子行程裡做，伺服器不佔記憶體）：
- 圖重新排過：先照分級（全年齡、敏感、色情＝存疑＋色情、沒分級），再照最常見的幾個標籤有沒有。
  同一個分級是連續的一段；1girl、solo 這種大組合會變成一整塊一整塊都是。
- 每 32,768 張圖一塊。blocks.npy：每一塊裡每個標籤幾張。整塊都符合時直接用這個加，不必一張一張看。
- 最常見的 DENSE 個標籤（佔六成的次數）存 bitmap：bits.npy[塊][標籤][512 個 uint64]。
- 其他標籤存兩份 uint16：fwd（每張圖有哪些標籤，算次數用）、post（每個標籤有哪些圖，取交集用；存塊內序號）。

查一次：每張牌換成 bitmap 做 AND 得到符合的圖；整塊符合的查表，其他的 bitmap 用 popcount、少見的標籤用 fwd 數。
塊裡過半符合時改數「不符合」的那一半再減掉。

不能用的字（hardban、詞庫的 characterBan）數字照收（2026-12-27 專案主決定），擋在查詢：query 的 banned 每次都是現在的名單，
手牌裡的只算進 blocked，結果、unknown、same 都不寫名字；另外只列現在詞庫裡有的牌，等於擋兩次。名單改了不必重建、重新下載。
meta.json 的 alias 是 Danbooru 的別名（舊名 → 現名），用來認出不能用的字的別種寫法。

詞庫的牌對到資料集的哪個標籤：跟 related_from_dataset.py 同一套（別名表、它的報告裡記的改名和合併），牌名不動。

指紋＝資料檔的大小和時間＋詞庫的牌名和 characterBan（不管在哪一邊），任何一個變了就重建。建在 tmp-* 資料夾，全部寫完、fsync 之後才改名，
所以有正式名字的一定是完整的；建到一半被關掉，下一次會先清掉那個 tmp-*。同時只有一個行程在建（build.lock）。

沒有原始資料的人可以下載做好的（scripts/fetch_tag_stats.py，放在 data/ratio-pack/<版本>/）：檔案一模一樣，只是牌名的清單
停在打包那天。詞庫後來多的牌列在 unknown，不會因此失效。這台有原始資料時一律用自己建的。

  python scripts/tag_stats.py --build          # 手動先建好（伺服器第一次用到時會自己在背景建）
  python scripts/tag_stats.py 1girl "school uniform" --rating general     # 查一次看看

這個檔載入時不需要 NumPy：沒裝也不能讓伺服器起不來。
"""

from __future__ import annotations

import argparse
import gc
import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from collections import OrderedDict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = Path(os.environ.get("TAG_STATS_CACHE") or ROOT / "scripts" / ".cache_related_tags")
LEXICON = ROOT / "web" / "lexicon.json"
# 下載來的索引。放 data/：桌面版更新不會動它。測試用環境變數導開。
PACK_DIR = Path(os.environ.get("TAG_STATS_DIR") or ROOT / "data" / "ratio-pack")
VERSION = 2
COMPAT_VERSIONS = (1, 2)
DENSE = 256  # 存 bitmap 的標籤數
LEAD = 10  # 排圖用的標籤數
BLOCK = 32768  # 一塊幾張圖：塊內序號、每塊的次數都放得進 uint16
WORDS = BLOCK // 64
NONE = 0xFFFF
RATINGS = {"general": (0, 1), "sensitive": (1, 2), "questionable": (2, 3), "explicit": (3, 4), "free": (0, 5)}  # 分級 → 第幾段到第幾段
# post_meta.npz 的 rating（fetch_danbooru_meta.py 的 RATING_MAP）：0 全年齡、1 敏感、2 情色、3 色情、-1 不知道 → 第幾段。
CLASS_OF_RATING = {0: 0, 1: 1, 2: 2, 3: 3}
POP_TIERS = (("hot", 80), ("top", 97))  # 人氣檔位：(名稱, fav_count 百分位) → 前 20%、前 3%（對齊熱門氛圍）
FILES = ("bits.npy", "fwd.npy", "fwd_at.npy", "post.npy", "blocks.npy", "base.npy")
OPT_FILES = ("pop_bits.npy", "pop_base.npy")
EXIT_LOCKED = 75
KEEP_RESULTS = 48  # 記住最近幾種組合（一種約 50 KB）
RETRY_AFTER = 600  # 建失敗了，隔幾秒才再試


def norm(tag) -> str:
    return " ".join(str(tag or "").replace("_", " ").split()).lower()


class Busy(Exception):
    """排隊的人太多，或等太久。"""


# ---------------------------------------------------------------- 資料檔、指紋


def dataset_files(cache: Path) -> dict | None:
    """資料集的檔。少一個就是沒有資料集（回 None）。別名表、改名報告是選用的。"""
    data = cache / "hf" / "data"
    out = {"offsets": data / "offsets.npy", "tag_ids": data / "tag_ids.npy", "meta": data / "post_meta.npz",
           "vocab": data / "vocab.tsv" if (data / "vocab.tsv").is_file() else data.parent / "vocab.tsv"}
    if not all(p.is_file() for p in out.values()):
        return None
    for key, name in (("aliases", "aliases.json"), ("report", "dataset_report.json")):
        if (cache / name).is_file():
            out[key] = cache / name
    return out


def lexicon_cards(lexicon: Path) -> list[str]:
    raw = json.loads(Path(lexicon).read_text(encoding="utf-8")).get("tags") or []
    return list(dict.fromkeys(str(t["tag"]) for t in raw if isinstance(t, dict) and norm(t.get("tag"))))


def index_names(lexicon: Path) -> list[str]:
    """索引要收的名字：詞庫的牌，後面接 characterBan（數字先收著，查的時候才擋）。"""
    cards = lexicon_cards(lexicon)
    ban = json.loads(Path(lexicon).read_text(encoding="utf-8")).get("characterBan") or []
    have = {norm(t) for t in cards}
    return cards + [t for t in dict.fromkeys(str(t) for t in ban) if norm(t) and norm(t) not in have]


def fingerprint(files: dict, names: list[str]) -> str:
    stats = [(k, p.stat().st_size, p.stat().st_mtime_ns) for k, p in sorted(files.items())]
    text = json.dumps([VERSION, "pop_per_rating", DENSE, LEAD, BLOCK, stats, sorted(names)], ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:20]


def valid(folder: Path) -> dict | None:
    """這個索引完整嗎：meta.json 在，每個檔的大小都對得上。相容 v1（無人氣檔）與 v2（含人氣檔）。"""
    try:
        meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
        sizes = meta["sizes"]
        return meta if all(n in sizes for n in FILES) and all((folder / n).stat().st_size == sz for n, sz in sizes.items()) else None
    except (OSError, ValueError, KeyError, TypeError):
        return None


def drop(folder: Path) -> bool:
    """刪掉不要的索引。先改名再刪：有人還開著（Windows）就改不了名，整份留著，不會刪到一半。回傳刪了沒。"""
    try:
        gone = folder.with_name(f"tmp-gone-{folder.name}-{os.getpid()}")
        folder.rename(gone)
    except OSError:
        return False
    shutil.rmtree(gone, ignore_errors=True)
    return True


def installed_packs(home: Path) -> list[Path]:
    """下載來、裝好的索引，新的在前面。"""
    try:
        found = [p for p in home.iterdir() if p.is_dir() and p.name != "parts" and not p.name.startswith("tmp-")]
        found.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    except OSError:
        return []
    return [p for p in found if (valid(p) or {}).get("version") in COMPAT_VERSIONS]


# ---------------------------------------------------------------- 建索引（子行程）


def reach_modules() -> None:
    """建索引、命令列要用專案的其他模組。伺服器只查，不動它的匯入路徑。"""
    for p in (str(ROOT / "scripts"), str(ROOT)):
        if p not in sys.path:
            sys.path.insert(0, p)


def match_cards(cards: list[str], files: dict):
    """詞庫的牌 → 資料集的 tag_id（一個，或合併的好幾個）。回 (每張牌的 id 組或 None, 每個 id 的張數, id 數)。"""
    from fetch_related_tags import to_danbooru
    from related_from_dataset import resolve

    index, counts = {}, []
    with files["vocab"].open(encoding="utf-8") as f:
        next(f)
        for n, line in enumerate(f):
            tid, tag, _cat, count = line.rstrip("\n").split("\t")
            if int(tid) != n:
                raise SystemExit("vocab.tsv 的 tag_id 不連續")
            index[tag] = n
            counts.append(int(count))

    def load(key):
        return json.loads(files[key].read_text(encoding="utf-8")) if key in files else {}

    aliases, report = load("aliases"), load("report")
    renamed, merged = report.get("renamed") or {}, report.get("merged") or {}
    old_names: dict[str, list[str]] = {}
    for old, new in aliases.items():
        old_names.setdefault(new, []).append(old)
    found, _missing = resolve(cards, index, aliases, {})
    out = []
    for t in cards:
        # 廢棄、拆成好幾個新字的牌：圖裡有其中任何一個就算有。
        ids = {index[n] for n in (merged.get(t) or {}).get("from") or [] if n in index}
        if not ids and t in found:
            ids = {found[t][0]}
        if not ids and renamed.get(t) in index:
            ids = {index[renamed[t]]}
        if not ids:
            # 資料集用的是舊名、詞庫用新名：別名表反過來查。
            ids = {index[o] for o in old_names.get(to_danbooru(t), []) if o in index}
        out.append(tuple(sorted(ids)) or None)
    return out, counts, len(index)


def alias_names(cards: list[str], files: dict) -> dict[str, str]:
    """別名 → 現名（norm 過的），只留跟這些名字、hardban 的字有關的。"""
    import hardban

    if "aliases" not in files:
        return {}
    table = {norm(k): norm(v) for k, v in json.loads(files["aliases"].read_text(encoding="utf-8")).items()}
    want = {table.get(t, t) for t in {norm(c) for c in cards} | {norm(t) for t in hardban.load_hard_ban()}}
    return {k: v for k, v in table.items() if v in want}


def spans(np, starts, lens):
    """每一段 [starts, starts+lens) 的位置接成一串。"""
    ends = np.cumsum(lens, dtype=np.int64)
    out = np.arange(int(ends[-1]) if len(ends) else 0, dtype=np.int64)
    out += np.repeat(starts - (ends - lens), lens)
    return out


def distinct(np, keys):
    """排好、拿掉重複的。np.unique 在新版 NumPy 改用雜湊，這個量慢十倍。"""
    keys = np.sort(keys)
    return keys[np.concatenate(([True], keys[1:] != keys[:-1]))] if len(keys) else keys


def write_index(np, tmp: Path, files: dict, cards: list[str], tell) -> dict:
    matched, vocab_counts, n_vocab = match_cards(cards, files)
    tell(0.02)
    offsets = np.load(files["offsets"], mmap_mode="r", allow_pickle=False)
    tag_ids = np.load(files["tag_ids"], mmap_mode="r", allow_pickle=False)
    with np.load(files["meta"], allow_pickle=False) as z:
        rating = z["rating"]
        fav = z["fav_count"] if "fav_count" in z else None
    n = len(offsets) - 1
    if len(rating) != n:
        raise SystemExit("post_meta.npz 跟資料集的圖數不一樣：重跑 fetch_danbooru_meta.py")
    if fav is not None and len(fav) != n:
        fav = None

    # 一種 id 組一欄（兩張牌對到同一個標籤共用一欄），多的在前面。
    groups = sorted({g for g in matched if g}, key=lambda g: (-sum(vocab_counts[i] for i in g), g))
    c = len(groups)
    if c >= NONE:
        raise SystemExit("詞庫的牌太多，uint16 放不下")
    column = {g: i for i, g in enumerate(groups)}
    one = np.full(n_vocab, NONE, dtype=np.uint16)
    pairs = []  # 合併的牌：(tag_id, 欄)
    for g, i in column.items():
        if len(g) == 1:
            one[g[0]] = i
        else:
            pairs += [(t, i) for t in g]
    pairs.sort()
    many_id = np.array([p[0] for p in pairs], dtype=np.int64)
    many_col = np.array([p[1] for p in pairs], dtype=np.int64)
    many_n = np.bincount(many_id, minlength=n_vocab) if pairs else np.zeros(n_vocab, dtype=np.int64)
    many_at = np.cumsum(many_n) - many_n

    # 1. 排圖：分級，再照前 LEAD 個標籤有沒有。
    lead = min(LEAD, c)
    sig = np.zeros(n, dtype=np.uint32)
    step = 250_000
    for s in range(0, n, step):
        e = min(n, s + step)
        at = np.asarray(offsets[s:e + 1], dtype=np.int64)
        col = one[np.asarray(tag_ids[at[0]:at[-1]])]
        hit = np.flatnonzero(col < lead)
        row = np.searchsorted(at - at[0], hit, side="right") - 1
        keys = distinct(np, row * lead + col[hit])
        sig[s:e] = np.bincount(keys // lead, weights=np.left_shift(1, lead - 1 - keys % lead), minlength=e - s)
        tell(0.02 + 0.18 * e / n)
    n_cls = 5
    klass = np.full(n, 4, dtype=np.uint32)
    for value, k in CLASS_OF_RATING.items():
        klass[rating == value] = k
    order = np.argsort((klass << lead) | ((1 << lead) - 1 - sig), kind="stable")
    bounds = np.concatenate(([0], np.cumsum(np.bincount(klass, minlength=n_cls))))
    del sig, klass, rating
    tell(0.22)

    # 2. 照新的順序寫 bitmap 和 fwd；有 fav_count 就順便算人氣 bitmap 與各分級總數。
    dense = min(DENSE, c)
    nb = max(1, -(-n // BLOCK))
    pop_meta = None
    pop_mask = None
    pop_base = None
    if fav is not None and n > 0:
        fav_ord = fav[order]
        pop_mask = np.zeros((len(POP_TIERS), n), dtype=np.bool_)
        pop_totals = np.zeros((len(POP_TIERS), n_cls), dtype=np.int64)
        ths_by_cls = [[0] * n_cls for _ in POP_TIERS]
        has_any = False
        for k in range(n_cls):
            a, b = int(bounds[k]), int(bounds[k + 1])
            if b <= a:
                continue
            seg = fav_ord[a:b]
            vf = seg[seg >= 0]
            if not len(vf):
                continue
            has_any = True
            for ti, (_, pct) in enumerate(POP_TIERS):
                th = int(np.percentile(vf, pct))
                ths_by_cls[ti][k] = th
                m = seg >= th
                pop_mask[ti, a:b] = m
                pop_totals[ti, k] = int(m.sum())
        if has_any:
            pop_bits = np.zeros((len(POP_TIERS), nb, WORDS), dtype=np.uint64)
            for ti in range(len(POP_TIERS)):
                padded = np.zeros(nb * BLOCK, dtype=np.bool_)
                padded[:n] = pop_mask[ti]
                pop_bits[ti] = np.packbits(padded, bitorder="little").view(np.uint64).reshape(nb, WORDS)
            np.save(tmp / "pop_bits.npy", pop_bits)
            del pop_bits
            pop_base = np.zeros((len(POP_TIERS), n_cls, c), dtype=np.int64)
            pop_meta = {"tiers": [name for name, _ in POP_TIERS], "thresholds": ths_by_cls, "totals": pop_totals.tolist()}
        else:
            pop_mask = None
        del fav_ord, fav
    bits = np.lib.format.open_memmap(tmp / "bits.npy", "w+", np.uint64, (nb, dense, WORDS))
    blocks = np.zeros((nb, c), dtype=np.uint16)
    base = np.zeros((n_cls, c), dtype=np.int64)
    fwd_n = np.zeros(n, dtype=np.uint8 if c <= dense else np.int64)
    raw = tmp / "fwd.raw"
    with raw.open("wb") as out:
        for b0 in range(0, nb, 4):
            s, e = b0 * BLOCK, min(n, (b0 + 4) * BLOCK)
            old = order[s:e]
            starts = np.asarray(offsets[old], dtype=np.int64)
            lens = np.asarray(offsets[old + 1], dtype=np.int64) - starts
            ids = np.asarray(tag_ids[spans(np, starts, lens)])
            row = np.repeat(np.arange(e - s, dtype=np.int64), lens)
            col = one[ids]
            keep = col != NONE
            key = row[keep] * c + col[keep]
            hit = np.flatnonzero(many_n[ids])
            if len(hit):
                k = many_n[ids[hit]]
                key = np.concatenate((key, np.repeat(row[hit], k) * c + many_col[spans(np, many_at[ids[hit]], k)]))
            key = distinct(np, key)  # 照圖、欄排好；同一張圖有合併牌的兩個字只算一次
            row, col = np.divmod(key, c)
            blocks[b0:b0 + 4] = np.bincount((row // BLOCK) * c + col, minlength=len(range(b0, min(nb, b0 + 4))) * c).reshape(-1, c)
            for k in range(n_cls):
                a, z = np.searchsorted(row, [bounds[k] - s, bounds[k + 1] - s])
                if a < z:
                    base[k] += np.bincount(col[a:z], minlength=c)
                    if pop_mask is not None:
                        rows_k = row[a:z] + s
                        cols_k = col[a:z]
                        for ti in range(len(POP_TIERS)):
                            pm = pop_mask[ti, rows_k]
                            if pm.any():
                                pop_base[ti, k] += np.bincount(cols_k[pm], minlength=c)
            common = col < dense
            for b in range(b0, min(nb, b0 + 4)):
                a, z = np.searchsorted(row, [(b - b0) * BLOCK, (b - b0 + 1) * BLOCK])
                grid = np.zeros((dense, BLOCK), dtype=np.bool_)
                m = common[a:z]
                grid[col[a:z][m], row[a:z][m] - (b - b0) * BLOCK] = True
                bits[b] = np.packbits(grid, axis=1, bitorder="little").view(np.uint64)
            rare = ~common
            if c > dense:
                fwd_n[s:e] = np.bincount(row[rare], minlength=e - s)
            out.write((col[rare] - dense).astype(np.uint16).tobytes())
            tell(0.22 + 0.55 * e / max(1, n))
    bits.flush()
    del bits
    fwd_at = np.concatenate(([0], np.cumsum(fwd_n, dtype=np.int64)))
    total = int(fwd_at[-1])
    fwd = np.fromfile(raw, dtype=np.uint16)
    if len(fwd) != total:
        raise SystemExit("fwd 沒寫完整")
    np.save(tmp / "fwd.npy", fwd)
    del fwd
    raw.unlink()
    np.save(tmp / "fwd_at.npy", fwd_at.astype(np.uint32 if total < 2 ** 32 else np.int64))
    np.save(tmp / "blocks.npy", blocks)
    np.save(tmp / "base.npy", base)
    if pop_base is not None:
        np.save(tmp / "pop_base.npy", pop_base)
        del pop_base, pop_mask

    # 3. 每個少見的標籤有哪些圖（塊內序號），一個標籤一段，照塊排。
    rare_n = blocks[:, dense:].astype(np.int64)
    first = np.concatenate(([0], np.cumsum(rare_n.sum(axis=0))))[:-1]
    write_at = first + np.cumsum(rare_n, axis=0) - rare_n
    post = np.lib.format.open_memmap(tmp / "post.npy", "w+", np.uint16, (total,)) if total else None
    fwd = np.load(tmp / "fwd.npy", mmap_mode="r", allow_pickle=False)
    for b in range(nb if total else 0):
        s, e = b * BLOCK, min(n, (b + 1) * BLOCK)
        col = np.asarray(fwd[fwd_at[s]:fwd_at[e]])
        row = np.repeat(np.arange(e - s, dtype=np.uint16), np.diff(fwd_at[s:e + 1]))
        post[spans(np, write_at[b], rare_n[b])] = row[np.argsort(col, kind="stable")]
        tell(0.78 + 0.19 * (b + 1) / nb)
    if post is None:
        np.save(tmp / "post.npy", np.zeros(0, dtype=np.uint16))
    else:
        post.flush()
    del post, fwd
    out_meta = {"version": VERSION, "images": n, "columns": c, "dense": dense, "bounds": [int(x) for x in bounds],
                "cards": [[t, column[g] if g else -1] for t, g in zip(cards, matched)], "alias": alias_names(cards, files)}
    if pop_meta is not None:
        out_meta["pop"] = pop_meta
    return out_meta


def settle(tmp: Path, folder: Path) -> None:
    """寫完的暫存資料夾換成正式名字。先進磁碟再改名：停電也不會留下有名字的壞檔。"""
    for p in tmp.iterdir():
        with p.open("r+b") as fh:
            os.fsync(fh.fileno())
    for attempt in range(20):
        try:
            tmp.rename(folder)
            return
        except OSError:  # 防毒正在看剛寫好的檔
            if attempt == 19:
                raise
            time.sleep(0.5)


def write_fwd(np, folder: Path, images: int, tell=lambda _done: None) -> None:
    """從 post.npy 重算 fwd.npy、fwd_at.npy（下載的包不放這兩個，小四成）。算出來跟建索引時寫的一個位元組都不差。"""
    blocks = np.load(folder / "blocks.npy", allow_pickle=False)
    dense = np.load(folder / "bits.npy", mmap_mode="r", allow_pickle=False).shape[1]
    rare_n = blocks[:, dense:].astype(np.int64)
    first = np.concatenate(([0], np.cumsum(rare_n.sum(axis=0))))[:-1]
    read_at = first + np.cumsum(rare_n, axis=0) - rare_n
    post = np.load(folder / "post.npy", mmap_mode="r", allow_pickle=False)
    total, nb, done = len(post), len(blocks), 0
    fwd = np.lib.format.open_memmap(folder / "fwd.npy", "w+", np.uint16, (total,)) if total else np.zeros(0, dtype=np.uint16)
    fwd_n = np.zeros(images, dtype=np.int64)
    ids = np.arange(rare_n.shape[1], dtype=np.uint16)
    for b in range(nb):
        s, e = b * BLOCK, min(images, (b + 1) * BLOCK)
        row = np.asarray(post[spans(np, read_at[b], rare_n[b])])
        fwd[done:done + len(row)] = np.repeat(ids, rare_n[b])[np.argsort(row, kind="stable")]
        fwd_n[s:e] = np.bincount(row, minlength=e - s)
        done += len(row)
        tell((b + 1) / nb)
    if total:
        fwd.flush()
    else:
        np.save(folder / "fwd.npy", fwd)
    del fwd, post
    fwd_at = np.concatenate(([0], np.cumsum(fwd_n)))
    np.save(folder / "fwd_at.npy", fwd_at.astype(np.uint32 if total < 2 ** 32 else np.int64))


def build(cache: Path = CACHE, lexicon: Path = LEXICON, say=lambda _msg: None) -> int:
    """建索引（已經有就不動）。回離開碼：0 好了、EXIT_LOCKED 別的行程正在建。"""
    reach_modules()
    import file_lock

    root = Path(cache) / "ratio_index"
    root.mkdir(parents=True, exist_ok=True)
    try:
        with file_lock.locked(root / "build", timeout=0):
            return _build(Path(cache), Path(lexicon), root, say)
    except TimeoutError:
        return EXIT_LOCKED


def _build(cache: Path, lexicon: Path, root: Path, say) -> int:
    import numpy as np

    files = dataset_files(cache)
    if files is None:
        raise SystemExit("沒有資料集：先跑 related_from_dataset.py --download 和 fetch_danbooru_meta.py")
    cards = index_names(lexicon)
    fp = fingerprint(files, cards)
    for old in root.glob("tmp-*"):  # 上一次建到一半、刪到一半的
        shutil.rmtree(old, ignore_errors=True)
    if valid(root / fp):
        return 0
    # 索引約是 tag_ids 的 0.6 倍（最少 1 MB）；空間不夠就別把使用者的磁碟塞滿。
    need = int(files["tag_ids"].stat().st_size * 0.9) + (1 << 20)
    if shutil.disk_usage(root).free < need * 2:
        raise SystemExit(f"磁碟空間不夠：要留 {need * 2 / 2**30:.1f} GB")
    t0, last = time.monotonic(), [-1.0]

    def tell(done: float) -> None:
        if done - last[0] < 0.01:
            return
        last[0] = done
        say(f"  {done:.0%}（{time.monotonic() - t0:.0f} 秒）")
        try:
            note = root / "progress.tmp"
            note.write_text(json.dumps({"fp": fp, "progress": round(done, 2)}), encoding="utf-8")
            os.replace(note, root / "progress.json")
        except OSError:
            pass  # 伺服器剛好在讀：下一次再寫

    tell(0.0)
    tmp = root / f"tmp-{os.getpid()}"
    tmp.mkdir()
    try:
        meta = write_index(np, tmp, files, cards, tell)
        present = list(FILES) + [name for name in OPT_FILES if (tmp / name).is_file()]
        meta["sizes"] = {name: (tmp / name).stat().st_size for name in present}
        (tmp / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        if fingerprint(dataset_files(cache) or {}, cards) != fp:
            raise SystemExit("建到一半資料換了")
        settle(tmp, root / fp)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
        try:
            (root / "progress.json").unlink()
        except OSError:
            pass
    for old in root.iterdir():
        if old.is_dir() and old.name != fp:
            drop(old)
    size = sum(p.stat().st_size for p in (root / fp).iterdir())
    say(f"索引好了：{size / 2**20:.0f} MB，{time.monotonic() - t0:.0f} 秒")
    return 0


# ---------------------------------------------------------------- 查


class Index:
    def __init__(self, folder: Path, meta: dict):
        import numpy as np

        self.np, self.name, self.folder = np, folder.name, folder

        def load(name, mode="r"):
            return np.asarray(np.load(folder / name, mmap_mode=mode, allow_pickle=False))

        self.bits, self.fwd, self.post = load("bits.npy"), load("fwd.npy"), load("post.npy")
        self.fwd_at = load("fwd_at.npy")
        self.blocks, self.base = load("blocks.npy", None), load("base.npy", None)
        pop_info = meta.get("pop") if isinstance(meta.get("pop"), dict) else None
        if pop_info and (folder / "pop_bits.npy").is_file() and (folder / "pop_base.npy").is_file():
            self.pop_bits = load("pop_bits.npy", None)
            self.pop_base = load("pop_base.npy", None)
            self.pop_tiers = {name: i for i, name in enumerate(pop_info.get("tiers") or ())}
            self.pop_totals = pop_info.get("totals") or []
            self.pop_thresholds = dict(zip(pop_info.get("tiers") or (), pop_info.get("thresholds") or ()))
        else:
            self.pop_bits = self.pop_base = None
            self.pop_tiers, self.pop_totals, self.pop_thresholds = {}, [], {}
        self.n, self.c, self.dense, self.bounds = meta["images"], meta["columns"], meta["dense"], meta["bounds"]
        self.cards = [t for t, _ in meta["cards"]]
        self.col_of_card = [i for _, i in meta["cards"]]
        self.at = {norm(t): i for i, t in reversed(list(enumerate(self.cards)))}
        self.alias = meta.get("alias") or {}
        self.nb = len(self.blocks)
        self.size = np.minimum(BLOCK, self.n - np.arange(self.nb) * BLOCK)  # 每一塊幾張圖
        self.post_at = np.concatenate(([0], np.cumsum(self.blocks[:, self.dense:].sum(axis=0, dtype=np.int64))))
        self.ramp = np.arange(1 << 17, dtype=np.int64)
        if hasattr(np, "bitwise_count"):
            self.ones = np.bitwise_count
        else:  # NumPy 1.x
            table = np.array([bin(i).count("1") for i in range(256)], dtype=np.uint8)
            table = (table[:, None] + table[None, :]).ravel()
            self.ones = lambda a: table[np.ascontiguousarray(a).view(np.uint16)]

    def is_banned(self, names, banned) -> bool:
        """這幾種寫法裡有沒有不能用的字，或它的別名、現名。"""
        same = {self.alias.get(t, t) for t in names}
        return any(t in banned for t in names) or not same.isdisjoint({self.alias.get(t, t) for t in banned})

    def images_of(self, col: int):
        """有這個標籤的圖，(塊, 512 字) 的 bitmap。"""
        np = self.np
        if col < self.dense:
            return np.array(self.bits[:, col])
        k = col - self.dense
        at = np.repeat(np.arange(self.nb, dtype=np.int64) * BLOCK, self.blocks[:, col]) + self.post[self.post_at[k]:self.post_at[k + 1]]
        mark = np.zeros(self.nb * BLOCK, dtype=np.bool_)
        mark[at] = True
        return np.packbits(mark, bitorder="little").view(np.uint64).reshape(self.nb, WORDS)

    def classes_of(self, rating) -> tuple[int, ...]:
        """分級（單一字串或複選清單）→ 對應的索引段編號（排序不重複）。相容 4 段 v1（q+e 合併）與 5 段 v2（q/e 分開）。"""
        n_cls = len(self.bounds) - 1
        table = (
            {"general": (0,), "sensitive": (1,), "questionable": (2,), "explicit": (3,), "free": (0, 1, 2, 3, 4)}
            if n_cls >= 5
            else {"general": (0,), "sensitive": (1,), "questionable": (2,), "explicit": (2,), "free": (0, 1, 2, 3)}
        )
        if isinstance(rating, str):
            return table[rating]
        got = set()
        for r in rating:
            got.update(table[r])
        return tuple(sorted(got))

    def in_rating(self, rating):
        """這個分級（或複選分級）的圖。"""
        np = self.np
        mark = np.zeros(self.nb * BLOCK, dtype=np.bool_)
        for c in self.classes_of(rating):
            mark[self.bounds[c]:self.bounds[c + 1]] = True
        return np.packbits(mark, bitorder="little").view(np.uint64).reshape(self.nb, WORDS)

    def in_scope(self, rating, quality: str = "all"):
        hits = self.in_rating(rating)
        if self.pop_bits is not None and quality in self.pop_tiers:
            hits &= self.pop_bits[self.pop_tiers[quality]]
        return hits

    def base_of(self, rating, quality: str = "all"):
        cls = self.classes_of(rating)
        if self.pop_base is not None and quality in self.pop_tiers:
            ti = self.pop_tiers[quality]
            return self.pop_base[ti, list(cls)].sum(axis=0), int(sum(self.pop_totals[ti][c] for c in cls))
        return self.base[list(cls)].sum(axis=0), int(sum(self.bounds[c + 1] - self.bounds[c] for c in cls))

    def _rare_counts(self, bitmap, which):
        """這幾塊裡 bitmap 標到的圖，少見的標籤各幾次。
        一次 4,096 張：陣列小、放得進快取，比一大段一大段快四成，別的請求也插得進來。"""
        np = self.np
        out, ramp = np.zeros(self.c - self.dense, dtype=np.int64), self.ramp
        for b in which:
            rows = np.flatnonzero(np.unpackbits(bitmap[b].view(np.uint8), bitorder="little")) + b * BLOCK
            for j in range(0, len(rows), 4096):
                r = rows[j:j + 4096]
                start = self.fwd_at[r].astype(np.int64)
                lens = self.fwd_at[r + 1] - start
                ends = np.cumsum(lens)
                k = int(ends[-1])
                at = np.repeat(start - (ends - lens), lens)
                at += ramp[:k] if k <= len(ramp) else np.arange(k, dtype=np.int64)
                out += np.bincount(self.fwd[at], minlength=len(out))
        return out

    def _dense_counts(self, bitmap, which):
        """常見的標籤：bitmap 做 AND 再數 1。兩塊暫存重複用，不然每次要新記憶體會慢三倍。"""
        np = self.np
        out = np.zeros(self.dense, dtype=np.int64)
        both = np.empty((self.dense, WORDS), dtype=np.uint64)
        for b in which:
            np.bitwise_and(self.bits[b], bitmap[b], out=both)
            out += self.ones(both).sum(axis=1, dtype=np.uint32)
        return out

    def count(self, cols: list[int], rating, quality: str = "all"):
        """(每張牌加進去之後剩幾張, 每一欄幾張)。"""
        np = self.np
        hits, steps = self.in_scope(rating, quality), []
        for col in cols:
            hits &= self.images_of(col)
            steps.append(int(self.ones(hits).sum(dtype=np.int64)))
            if not steps[-1]:
                return steps + [0] * (len(cols) - len(steps)), np.zeros(self.c, dtype=np.int64)
        each = self.ones(hits).reshape(self.nb, -1).sum(axis=1, dtype=np.int64)
        whole = each == self.size
        out = self.blocks[whole].sum(axis=0, dtype=np.int64)
        part = np.flatnonzero((each > 0) & ~whole)
        out[:self.dense] += self._dense_counts(hits, part)
        if self.c > self.dense:
            most = part[(each[part] * 2 > BLOCK) & (self.size[part] == BLOCK)]
            few = np.setdiff1d(part, most, assume_unique=True)
            out[self.dense:] += self._rare_counts(hits, few)
            if len(most):  # 過半都符合：數不符合的，從整塊的次數減掉
                out[self.dense:] += self.blocks[most, self.dense:].sum(axis=0, dtype=np.int64) - self._rare_counts(~hits, most)
        return steps, out


class Stats:
    """伺服器用的那一份：需要時載入索引、沒有就在背景建、記住最近的結果、一次只算一個。"""

    def __init__(self, cache: Path = CACHE, packs: Path = PACK_DIR):
        self.cache, self.packs = Path(cache), Path(packs)
        self.index: Index | None = None
        self.proc: subprocess.Popen | None = None
        self.proc_fp, self.wait_until, self.failed = "", 0.0, ""
        self._cards = (None, [], frozenset())
        self._seen: OrderedDict = OrderedDict()
        self._state, self._work, self._queue = threading.Lock(), threading.Lock(), threading.BoundedSemaphore(8)

    def ready(self, lexicon: Path) -> tuple[Index | None, dict]:
        """(索引, 還不能用的話回給網頁的內容)。"""
        files = dataset_files(self.cache)
        pack = None
        if files is None:
            pack = next(iter(installed_packs(self.packs)), None)
            if pack is None:
                self.index = None
                return None, {"reason": "no_dataset"}
        try:
            import numpy  # noqa: F401
        except ModuleNotFoundError:
            return None, {"reason": "numpy"}
        with self._state:
            stamp = (str(lexicon), Path(lexicon).stat().st_mtime_ns)
            if self._cards[0] != stamp:
                self._cards = (stamp, index_names(lexicon), frozenset(norm(t) for t in lexicon_cards(lexicon)))
            if files is None:
                if self.index is None or self.index.folder != pack:
                    self.index = None
                    self._seen.clear()
                    self.index = Index(pack, valid(pack))
                    for old in installed_packs(self.packs)[1:]:  # 更新過：放開舊的才刪得掉
                        drop(old)
                return self.index, {}
            fp = fingerprint(files, self._cards[1])
            if self.index is not None and self.index.name == fp:
                return self.index, {}
            self.index = None
            self._seen.clear()
            folder = self.cache / "ratio_index" / fp
            code = self.proc.poll() if self.proc is not None else None  # 先看建好了沒再看檔案，順序反過來會漏接剛好建完的
            meta = valid(folder)
            if code is not None:
                self.proc = None
            if meta is not None:
                self.index = Index(folder, meta)
                for old in folder.parent.iterdir():
                    if old.is_dir() and old.name != fp and not old.name.startswith("tmp-"):
                        drop(old)
                return self.index, {}
            return None, self._build_soon(fp, lexicon, code)

    def _build_soon(self, fp: str, lexicon: Path, code: int | None) -> dict:
        now = time.monotonic()
        if code == EXIT_LOCKED:  # 別的伺服器正在建：等它，過幾秒再看
            self.wait_until = now + 5
        elif code is not None and self.proc_fp == fp:  # 建的行程結束了，索引卻還不在
            self.failed, self.wait_until = fp, now + RETRY_AFTER
            print(f"[真實比例] 索引沒建好（代碼 {code}）：手動跑 python scripts/tag_stats.py --build 看原因", flush=True)
        if self.proc is None:
            if now < self.wait_until and self.failed == fp:
                return {"reason": "build_failed"}
            if now >= self.wait_until or self.failed:
                self.failed, self.proc_fp = "", fp
                flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)
                self.proc = subprocess.Popen(
                    [sys.executable, "-B", str(Path(__file__).resolve()), "--build", "--cache", str(self.cache), "--lexicon", str(lexicon)],
                    cwd=ROOT, creationflags=flags, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            note = json.loads((self.cache / "ratio_index" / "progress.json").read_text(encoding="utf-8"))
            progress = float(note["progress"]) if note["fp"] == fp else 0.0
        except (OSError, ValueError, KeyError, TypeError):
            progress = 0.0
        return {"reason": "building", "progress": progress}

    def release(self) -> None:
        """放開下載來的索引（要刪掉它了）。正在算的先讓它算完：Windows 上 mmap 還開著就刪不掉。"""
        with self._work, self._state:
            if self.index is not None and self.index.folder.parent == self.packs:
                self.index = None
                self._seen.clear()
        gc.collect()

    def _count(self, index: Index, cols: tuple, rating, quality: str = "all"):
        q = quality if quality in index.pop_tiers else "all"
        key = (index.name, index.classes_of(rating), q, cols)
        with self._state:
            if key in self._seen:
                self._seen.move_to_end(key)
                return self._seen[key]
        if not self._queue.acquire(blocking=False):
            raise Busy
        try:
            if not self._work.acquire(timeout=10):
                raise Busy
            try:
                with self._state:
                    got = self._seen.get(key)  # 排隊時前一個人剛好算了同一組
                if got is None:
                    got = index.count(list(cols), rating, q)
                    with self._state:
                        self._seen[key] = got
                        while len(self._seen) > KEEP_RESULTS:
                            self._seen.popitem(last=False)
                return got
            finally:
                self._work.release()
        finally:
            self._queue.release()

    def query(self, tags: list[str], rating, lexicon: Path = LEXICON, banned=frozenset(), keep=lambda _norm: True,
              spell=lambda raw: [norm(raw)], quality: str = "all") -> dict:
        """banned（norm 過的名字，每次都傳現在的名單）兩邊都擋：手牌裡的不參與、名字也不寫回去，只說擋了幾張。
        keep(名字) 決定一張牌給不給（分級）；spell(原文) 給出這段字拆掉權重、括號之後的寫法，認不得的字用它再比一次名單。"""
        index, why = self.ready(lexicon)
        if index is None:
            return {"ok": True, "available": False, **why}
        known = self._cards[2]  # 現在詞庫裡有的牌。索引裡還有別的（characterBan、詞庫後來拿掉的），一律不列
        hand, cols, unknown, blocked, seen = [], [], [], 0, set()
        for raw in tags:
            name = norm(raw)
            if not name or name in seen:
                continue
            seen.add(name)
            if name in banned:
                blocked += 1
                continue
            card = index.at.get(name) if name in known else None
            if card is None and index.is_banned([name, *spell(raw)], banned):
                blocked += 1
                continue
            if card is None or index.col_of_card[card] < 0:
                unknown.append(raw if card is None else index.cards[card])
                continue
            hand.append(index.cards[card])
            cols.append(index.col_of_card[card])
        q = quality if quality in index.pop_tiers else "all"
        alone, total = index.base_of(rating, q)
        out = {"ok": True, "available": True, "images": 0, "steps": [], "base": total, "hand": hand,
               "cards": [], "same": {}, "unknown": unknown, "blocked": blocked, "mergedQE": len(index.bounds) < 6,
               "hasPop": index.pop_bits is not None, "popThresholds": index.pop_thresholds}
        if not cols:
            return out
        steps, counts = self._count(index, tuple(cols), rating, q)
        used, first = set(cols), {}
        rows = []
        got, alone = counts.tolist(), alone.tolist()
        for card, col in zip(index.cards, index.col_of_card):
            # 跟手牌同一個標籤的另一張牌（see-through 跟 see-through clothes）等於手牌自己，也不列。
            if col < 0 or col in used or not got[col]:
                continue
            name = norm(card)
            if name in banned or name not in known or not keep(name):
                continue
            rows.append([card, got[col], alone[col]])
            main = first.setdefault(col, card)
            if main is not card:
                out["same"][card] = main
        rows.sort(key=lambda r: (-r[1], r[0]))
        return dict(out, images=steps[-1], steps=steps, cards=rows)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("tags", nargs="*")
    ap.add_argument("--build", action="store_true", help="建索引")
    ap.add_argument("--rating", choices=sorted(RATINGS), default="free")
    ap.add_argument("--cache", type=Path, default=CACHE)
    ap.add_argument("--lexicon", type=Path, default=LEXICON)
    args = ap.parse_args()
    if args.build:
        if hasattr(os, "nice"):
            os.nice(10)
        raise SystemExit(build(args.cache, args.lexicon, lambda msg: print(msg, flush=True)))
    reach_modules()
    import hardban

    ban = json.loads(args.lexicon.read_text(encoding="utf-8")).get("characterBan") or []
    got = Stats(args.cache).query(args.tags, args.rating, args.lexicon, hardban.load_hard_ban() | {norm(t) for t in ban})
    got["cards"] = got.get("cards", [])[:30]
    print(json.dumps(got, ensure_ascii=False))


if __name__ == "__main__":
    main()
