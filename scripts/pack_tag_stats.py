#!/usr/bin/env python3
"""把真實比例的索引打包給沒有原始資料的人下載（fetch_tag_stats.py 裝的就是這一包）。

    python scripts/pack_tag_stats.py OUT_DIR --version v2 --work WORK_DIR --fetch     # 從頭做：抓資料、轉換、建索引、打包
    python scripts/pack_tag_stats.py OUT_DIR --version v2 --work WORK_DIR             # 抓過了：只轉換（做過就跳過）、建索引、打包

資料來源是 Hugging Face 的 nyanko-devs/danbooru2026（標示 MIT），只讀 rating、tag_string 兩欄，連圖的編號都不讀。
WORK_DIR 要約 6 GB：parts/ 是抓下來的一段段（斷了重跑會接著抓），cache/ 是轉好的，跟 scripts/.cache_related_tags 同樣的檔。
--fetch 要 pip install pyarrow huggingface_hub；沒加 --fetch 不連網路。這支不會上傳任何東西。

在 OUT_DIR 寫兩個檔，放到同一個 Release：
    tag-stats-<版本>.bin    資料：一段一段的 xz 接在一起
    tag-stats-<版本>.json   說明：每一段的大小、sha256、放到哪個檔的哪裡，加上版本、詞庫指紋、資料來源、打包日期
印出來的 PACK = {…} 那一行貼進 fetch_tag_stats.py，再把 BASE 換成那個 Release 的網址。

重做時版本要換新的（v2…），舊版的使用者才看得到更新；Release 的標籤名也跟著換。

裡面有什麼：詞庫每張牌在每張圖有沒有出現（圖只是重新排過的序號，沒有圖的編號、網址、作者、日期）、每塊的次數、牌名和標籤別名、授權文字（LICENSE.txt）。
不能用的字（hardban、characterBan）的數字也在裡面，擋在伺服器查詢的時候（scripts/tag_stats.py），名單改了不用重發。
只放算不回來的：fwd.npy、fwd_at.npy 是 post.npy 換個方向排，使用者的電腦自己算（約 4 秒）。
打完會整包解開一次，跟原本的索引逐位元組比過才算好。

壓縮用 xz（標準庫的 lzma）：比 zlib 小一成，解開慢幾秒；下載通常才是最久的。
"""
from __future__ import annotations

import argparse
import filecmp
import hashlib
import json
import lzma
import os
import shutil
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_tag_stats as fetch  # noqa: E402
import numpy as np  # noqa: E402
import tag_stats  # noqa: E402

CHUNK = 16 << 20
SOURCE = {"dataset": "nyanko-devs/danbooru2026", "url": "https://huggingface.co/datasets/nyanko-devs/danbooru2026", "license": "MIT",
          "tags": "Tags and ratings by the Danbooru community (https://danbooru.donmai.us)",
          "contains": "只含標籤統計用的編號，不含圖片、網址、作者或上傳者。Tag statistics only: no images, URLs, artists' accounts or uploaders, and no post ids."}
SNAPSHOT = "datasets/nyanko-devs/danbooru2026/metadata/posts-snapshot.parquet"
LICENSE = """墨池「真實比例」的資料
只含標籤統計用的編號，不含圖片、網址、作者或上傳者，也沒有貼文編號。

Mochi tag statistics
Counts and bitmaps of which tags appear together. It contains no images, URLs, post ids, artists' accounts or uploaders.

Source / 來源: nyanko-devs/danbooru2026 (MIT), https://huggingface.co/datasets/nyanko-devs/danbooru2026
Tags and ratings / 標籤與分級: the Danbooru community, https://danbooru.donmai.us

來源的 README 標示「Dataset License: MIT」，沒有另外附授權檔；下面是 MIT 的標準條文，版權行依發布者的帳號名稱填寫。
The source README declares "Dataset License: MIT" and ships no separate license file. Below is the standard MIT text;
the copyright line was filled in from the publisher's account name.

MIT License

Copyright (c) 2026 nyanko-devs

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
""".encode("utf-8")


# ---------------------------------------------------------------- 來源：抓、轉換


def fetch_source(parts: Path, open_table=None, say=print) -> None:
    """一個 row group 存一個檔，寫完才改名；抓過的跳過。open_table：回一個 pyarrow ParquetFile（測試用本機的檔）。"""
    import pyarrow as pa
    import pyarrow.compute as pc
    import pyarrow.parquet as pq

    def remote():
        from huggingface_hub import HfFileSystem

        return pq.ParquetFile(HfFileSystem(token=False).open(SNAPSHOT, block_size=8 << 20))

    open_table = open_table or remote
    parts.mkdir(parents=True, exist_ok=True)
    table = open_table()
    groups = table.metadata.num_row_groups
    for g in range(groups):
        out = parts / f"{g:04}.npz"
        if out.exists():
            continue
        for attempt in range(6):
            try:
                rows = table.read_row_group(g, columns=["rating", "tag_string"])
                break
            except Exception as err:  # noqa: BLE001
                if attempt == 5:
                    raise
                say(f"第 {g + 1} 段沒抓到（{type(err).__name__}），再試")
                time.sleep(5 * (attempt + 1))
                table = open_table()
        text = pc.utf8_trim_whitespace(rows["tag_string"].combine_chunks().cast(pa.string()).fill_null(""))
        lists = pc.split_pattern(text, " ")
        seen = lists.flatten().dictionary_encode()
        half = out.with_suffix(".tmp")
        with half.open("wb") as f:
            np.savez(f, rating=np.array([r or "" for r in rows["rating"].to_pylist()], dtype="U1"),
                     lens=pc.list_value_length(lists).to_numpy(zero_copy_only=False).astype(np.uint16),
                     codes=seen.indices.to_numpy(zero_copy_only=False).astype(np.uint32),
                     names=np.frombuffer("\n".join(seen.dictionary.to_pylist()).encode("utf-8"), dtype=np.uint8))
        half.replace(out)
        if g % 10 == 9 or g == groups - 1:
            say(f"抓了 {g + 1}/{groups} 段")
    (parts / "groups").write_text(str(groups), encoding="utf-8")  # 有這個檔才算抓齊


def convert_source(parts: Path, cache: Path, names_from: Path | None = None, say=print) -> None:
    """抓下來的 → tag_stats.py 讀的那幾個檔。names_from：別名表、改名報告（舊名的牌要靠它對到現在的標籤）從哪個資料夾帶過來。"""
    files = sorted(parts.glob("*.npz"))
    if not files or not (parts / "groups").is_file() or len(files) != int((parts / "groups").read_text(encoding="utf-8")):
        raise SystemExit(f"{parts} 還沒抓齊：加 --fetch 接著抓")
    data = cache / "hf" / "data"
    data.mkdir(parents=True, exist_ok=True)
    (data / "vocab.tsv").unlink(missing_ok=True)  # 最後才寫：在的話就是轉完了
    index: dict[str, int] = {}
    counts, maps, images, total = np.zeros(0, dtype=np.int64), [], 0, 0
    for p in files:
        with np.load(p, allow_pickle=False) as z:
            names = z["names"].tobytes().decode("utf-8").split("\n")
            here = np.array([index.setdefault(t, len(index)) for t in names], dtype=np.int64)
            counts = np.concatenate((counts, np.zeros(len(index) - len(counts), dtype=np.int64)))
            np.add.at(counts, here, np.bincount(z["codes"], minlength=len(names)))
            maps.append(here)
            images, total = images + len(z["lens"]), total + len(z["codes"])
    say(f"{images:,} 張圖、{total:,} 個標籤、{len(index):,} 種")
    order = np.argsort(-counts, kind="stable")  # 編號照張數排：常見的在前面
    rank = np.empty(len(order), dtype=np.uint32)
    rank[order] = np.arange(len(order), dtype=np.uint32)
    lens, rating = np.empty(images, dtype=np.int64), np.full(images, -1, dtype=np.int8)
    tags = np.lib.format.open_memmap(data / "tag_ids.npy", "w+", np.uint32, (total,))
    a = b = 0
    for p, here in zip(files, maps):
        with np.load(p, allow_pickle=False) as z:
            k, q = len(z["lens"]), len(z["codes"])
            lens[a:a + k] = z["lens"]
            for letter, value in (("g", 0), ("s", 1), ("q", 2), ("e", 3)):
                rating[a:a + k][z["rating"] == letter] = value
            tags[b:b + q] = rank[here[z["codes"]]]
            a, b = a + k, b + q
    tags.flush()
    del tags
    np.save(data / "offsets.npy", np.concatenate(([0], np.cumsum(lens))))
    np.savez(data / "post_meta.npz", rating=rating)
    for name in ("aliases.json", "dataset_report.json"):
        if names_from and (names_from / name).is_file():
            shutil.copyfile(names_from / name, cache / name)
    tag_names = list(index)
    rows = ["tag_id\ttag\tcategory\tcount", *(f"{i}\t{tag_names[o]}\tunknown\t{counts[o]}" for i, o in enumerate(order))]
    (data / "vocab.tsv").write_bytes(("\n".join(rows) + "\n").encode("utf-8"))


# ---------------------------------------------------------------- 打包


def pack(index: Path, out: Path, version: str, workers: int = 6, say=print) -> dict:
    """回傳要貼進 fetch_tag_stats.py 的 PACK。"""
    meta = tag_stats.valid(index)
    if meta is None:
        raise SystemExit("索引不完整")
    out.mkdir(parents=True, exist_ok=True)
    cards = [t for t, _ in meta["cards"]]
    plan = [(name, how) for name, how in (("meta.json", "raw"), ("base.npy", "raw"), ("blocks.npy", "raw"), ("bits.npy", "raw"), ("post.npy", "gaps"))]
    plan += [(name, "raw") for name in tag_stats.OPT_FILES if (index / name).is_file()]
    sizes = {name: (index / name).stat().st_size for name, _ in plan} | {"LICENSE.txt": len(LICENSE)}
    head = (index / "post.npy").stat().st_size - meta_items(index / "post.npy") * 2  # npy 檔頭：gaps 只編後面的數字
    jobs = [("LICENSE.txt", "raw", 0, len(LICENSE))]
    for name, how in plan:
        size = sizes[name]
        start = 0
        if how == "gaps":
            jobs.append((name, "raw", 0, head))
            start = head
        jobs += [(name, how, at, min(CHUNK, size - at)) for at in range(start, size, CHUNK)]

    def one(job):
        name, how, at, size = job
        if name == "LICENSE.txt":
            return lzma.compress(LICENSE, preset=6)
        with (index / name).open("rb") as f:
            f.seek(at)
            raw = fetch.encode(np, f.read(size), how)
        return lzma.compress(raw, preset=6)

    data, pieces, t0 = f"tag-stats-{version}.bin", [], time.monotonic()
    with (out / data).open("wb") as f, ThreadPoolExecutor(workers) as pool:
        for (name, how, at, size), blob in zip(jobs, pool.map(one, jobs)):
            f.write(blob)
            pieces.append({"file": name, "how": how, "at": at, "raw": size, "size": len(blob), "sha256": hashlib.sha256(blob).hexdigest()})
    info = {
        "format": tag_stats.VERSION, "version": version, "built": time.strftime("%Y-%m-%d"), "data": data,
        "bytes": sum(p["size"] for p in pieces), "sha256": fetch._sha(out / data),
        "images": meta["images"], "cards": len(cards),
        "lexicon": hashlib.sha256(json.dumps(cards, ensure_ascii=False).encode("utf-8")).hexdigest(),
        "source": SOURCE, "license": LICENSE.decode("utf-8"), "files": sizes, "pieces": pieces,
    }
    raw = json.dumps(info, ensure_ascii=False, indent=1).encode("utf-8")
    (out / f"tag-stats-{version}.json").write_bytes(raw)
    say(f"壓好了：{info['bytes'] / 1e6:.1f} MB，{len(pieces)} 段，{time.monotonic() - t0:.0f} 秒")
    return {"version": version, "info": f"tag-stats-{version}.json", "sha256": hashlib.sha256(raw).hexdigest(),
            "bytes": info["bytes"], "disk": sum(p.stat().st_size for p in index.iterdir()) + len(LICENSE)}


def meta_items(path: Path) -> int:
    return len(np.load(path, mmap_mode="r", allow_pickle=False))


def check(index: Path, out: Path, pack_line: dict, say=print) -> None:
    """照使用者那邊的程式解開、重算，跟原本的逐位元組比。"""
    info = json.loads((out / pack_line["info"]).read_text(encoding="utf-8"))
    work = out / "tmp-check"
    shutil.rmtree(work, ignore_errors=True)
    parts, made = work / "parts", work / "made"
    parts.mkdir(parents=True)
    made.mkdir()
    try:
        with (out / info["data"]).open("rb") as f:
            for i, p in enumerate(info["pieces"]):
                (parts / f"part-{i}").write_bytes(f.read(p["size"]))

        class Quiet:
            def add(self, n):
                pass

        t0 = time.monotonic()
        fetch.unpack(Quiet(), info, parts, made)
        t1 = time.monotonic()
        tag_stats.write_fwd(np, made, info["images"])
        say(f"解開 {t1 - t0:.1f} 秒，重算 {time.monotonic() - t1:.1f} 秒")
        for name in (*tag_stats.FILES, "meta.json"):
            if not filecmp.cmp(index / name, made / name, shallow=False):
                raise SystemExit(f"解開之後 {name} 跟原本的不一樣：這包不能用")
        if (made / "LICENSE.txt").read_bytes() != LICENSE:
            raise SystemExit("授權文字不一樣：這包不能用")
        say("解開後跟原本的索引一模一樣")
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("out", type=Path)
    ap.add_argument("--version", required=True)
    ap.add_argument("--workers", type=int, default=max(1, min(6, (os.cpu_count() or 2) // 3)))
    ap.add_argument("--work", type=Path, required=True, help="放來源資料的資料夾")
    ap.add_argument("--fetch", action="store_true", help="先從 Hugging Face 抓（接著上次的）")
    args = ap.parse_args()
    tag_stats.reach_modules()
    cache = args.work / "cache"
    if args.fetch:
        fetch_source(args.work / "parts")
    files = tag_stats.dataset_files(cache)
    if files is None:
        convert_source(args.work / "parts", cache, tag_stats.CACHE)
        files = tag_stats.dataset_files(cache)
    fp = tag_stats.fingerprint(files, tag_stats.index_names(tag_stats.LEXICON))
    index = cache / "ratio_index" / fp
    if tag_stats.valid(index) is None and tag_stats.build(cache) != 0:
        raise SystemExit("索引沒建成")
    line = pack(index, args.out, args.version, args.workers)
    check(index, args.out, line)
    print("貼進 scripts/fetch_tag_stats.py：")
    print("PACK = " + json.dumps(line))


if __name__ == "__main__":
    main()
