#!/usr/bin/env python3
"""從 Hugging Face (Shio-Koube/Danbooru-2026-parquet-metadata) 僅以 HTTP Range 讀取
id / score / fav_count / rating 四個欄位（~150 MB，不必下載完整 6 GB 文字表），
與本機 scripts/.cache_related_tags/hf/data/image_ids.npy 一對一對齊並快取為 post_meta.npz。
"""
from __future__ import annotations

import time
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
from huggingface_hub import HfFileSystem

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "scripts" / ".cache_related_tags" / "hf" / "data"
OUT_PATH = DATA_DIR / "post_meta.npz"
REPO = "datasets/Shio-Koube/Danbooru-2026-parquet-metadata"
RATING_MAP = {"g": 0, "s": 1, "q": 2, "e": 3}


def main():
    t0 = time.monotonic()
    image_ids = np.load(DATA_DIR / "image_ids.npy", allow_pickle=False)
    n_imgs = len(image_ids)
    # 確認 image_ids 已遞增排序以使用超快 searchsorted O(N log N)
    assert np.all(image_ids[:-1] < image_ids[1:]), "image_ids.npy must be strictly sorted"

    scores = np.zeros(n_imgs, dtype=np.int32)
    favs = np.zeros(n_imgs, dtype=np.int32)
    ratings = np.full(n_imgs, -1, dtype=np.int8)

    fs = HfFileSystem()
    matched = 0
    for part in range(10):
        tp = time.monotonic()
        path = f"{REPO}/output_part_{part:02d}.parquet"
        with fs.open(path, "rb") as f:
            tbl = pq.read_table(f, columns=["id", "score", "fav_count", "rating"])
        p_id = tbl["id"].to_numpy(zero_copy_only=False).astype(np.int64)
        p_sc = tbl["score"].fill_null(0).to_numpy(zero_copy_only=False).astype(np.int32)
        p_fv = tbl["fav_count"].fill_null(0).to_numpy(zero_copy_only=False).astype(np.int32)
        p_rt_raw = tbl["rating"].to_pylist()
        p_rt = np.fromiter((RATING_MAP.get(str(x or "").lower(), -1) for x in p_rt_raw), dtype=np.int8, count=len(p_id))

        pos = np.searchsorted(image_ids, p_id)
        ok = (pos < n_imgs) & (image_ids[np.minimum(pos, n_imgs - 1)] == p_id)
        idx = pos[ok]
        scores[idx] = p_sc[ok]
        favs[idx] = p_fv[ok]
        ratings[idx] = p_rt[ok]
        matched += int(ok.sum())
        print(f"  part {part:02d}/09: rows={len(p_id):,}, matched={int(ok.sum()):,} ({time.monotonic()-tp:.1f}s)", flush=True)

    np.savez_compressed(OUT_PATH, score=scores, fav_count=favs, rating=ratings)
    sz_mb = OUT_PATH.stat().st_size / (1024 * 1024)
    r_cnts = [(k, int((ratings == v).sum())) for k, v in RATING_MAP.items()]
    print(
        f"\n[DONE] Saved {OUT_PATH} ({sz_mb:.1f} MB) in {time.monotonic()-t0:.1f}s | "
        f"matched={matched:,}/{n_imgs:,} ({100*matched/n_imgs:.1f}%) | "
        f"fav>=50: {int((favs>=50).sum()):,} | fav>=200: {int((favs>=200).sum()):,} | ratings={r_cnts}",
        flush=True,
    )


if __name__ == "__main__":
    main()
