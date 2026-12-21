#!/usr/bin/env python3
"""從 Hugging Face 僅以 HTTP Range 讀取 id / score / fav_count / rating / created_at 五個欄位
（不必下載完整文字表或圖片），與本機 scripts/.cache_related_tags/hf/data/image_ids.npy 一對一對齊，
快取為 post_meta.npz（含 has_meta 旗標明確區分「真實 0 收藏」與「未匹配」）。

主來源：nyanko-devs/danbooru2026/metadata/posts-snapshot.parquet（11,740,666 筆，涵蓋至最新 ID 11,786,128）。
備援來源：Shio-Koube/Danbooru-2026-parquet-metadata（10 個 parquet，涵蓋至 ID 10,068,670）。
"""
from __future__ import annotations

import time
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
from huggingface_hub import HfFileSystem

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "scripts" / ".cache_related_tags" / "hf" / "data"
OUT_PATH = DATA_DIR / "post_meta.npz"
PRIMARY_PATH = "datasets/nyanko-devs/danbooru2026/metadata/posts-snapshot.parquet"
FALLBACK_REPO = "datasets/Shio-Koube/Danbooru-2026-parquet-metadata"
RATING_MAP = {"g": 0, "s": 1, "q": 2, "e": 3}


def _extract_year_from_ts_col(col) -> np.ndarray:
    """免 tzdata，直接把 Arrow timestamp[ms/us/s, tz=UTC] 轉為西元年份 int16（缺值為 0）。"""
    t = col.type
    unit = getattr(t, "unit", "ms")
    raw = col.cast(pa.int64(), safe=False)
    is_null = raw.is_null().to_numpy(zero_copy_only=False)
    vals = raw.fill_null(0).to_numpy(zero_copy_only=False).astype(np.int64)
    if unit == "ns":
        sec = vals // 1_000_000_000
    elif unit == "us":
        sec = vals // 1_000_000
    elif unit == "ms":
        sec = vals // 1_000
    else:
        sec = vals
    yrs = (sec.astype("datetime64[s]").astype("datetime64[Y]").astype(np.int64) + 1970).astype(np.int16)
    yrs[is_null] = 0
    return yrs


def _fetch_primary(fs: HfFileSystem, image_ids: np.ndarray):
    n_imgs = len(image_ids)
    scores = np.zeros(n_imgs, dtype=np.int32)
    favs = np.zeros(n_imgs, dtype=np.int32)
    ratings = np.full(n_imgs, -1, dtype=np.int8)
    years = np.zeros(n_imgs, dtype=np.int16)
    has_meta = np.zeros(n_imgs, dtype=np.bool_)

    cols = ["id", "score", "fav_count", "rating", "created_at"]
    with fs.open(PRIMARY_PATH, "rb") as f:
        pf = pq.ParquetFile(f)
        n_rg = pf.metadata.num_row_groups
        batch_rg = 18  # 180 row groups -> 10 batches
        matched = 0
        for s in range(0, n_rg, batch_rg):
            tp = time.monotonic()
            rgs = list(range(s, min(n_rg, s + batch_rg)))
            tbl = pf.read_row_groups(rgs, columns=cols)
            p_id = tbl["id"].to_numpy(zero_copy_only=False).astype(np.int64)
            p_sc = tbl["score"].fill_null(0).to_numpy(zero_copy_only=False).astype(np.int32)
            p_fv = tbl["fav_count"].fill_null(0).to_numpy(zero_copy_only=False).astype(np.int32)
            p_rt_raw = tbl["rating"].to_pylist()
            p_rt = np.fromiter((RATING_MAP.get(str(x or "").lower(), -1) for x in p_rt_raw), dtype=np.int8, count=len(p_id))
            p_yr = _extract_year_from_ts_col(tbl["created_at"])

            pos = np.searchsorted(image_ids, p_id)
            ok = (pos < n_imgs) & (image_ids[np.minimum(pos, n_imgs - 1)] == p_id)
            idx = pos[ok]
            scores[idx] = p_sc[ok]
            favs[idx] = p_fv[ok]
            ratings[idx] = p_rt[ok]
            years[idx] = p_yr[ok]
            has_meta[idx] = True
            matched += int(ok.sum())
            print(
                f"  rg {rgs[0]:03d}..{rgs[-1]:03d}/{n_rg-1:03d}: rows={len(p_id):,}, matched={int(ok.sum()):,} ({time.monotonic()-tp:.1f}s)",
                flush=True,
            )
    return scores, favs, ratings, years, has_meta, matched


def _fetch_fallback(fs: HfFileSystem, image_ids: np.ndarray):
    n_imgs = len(image_ids)
    scores = np.zeros(n_imgs, dtype=np.int32)
    favs = np.zeros(n_imgs, dtype=np.int32)
    ratings = np.full(n_imgs, -1, dtype=np.int8)
    years = np.zeros(n_imgs, dtype=np.int16)
    has_meta = np.zeros(n_imgs, dtype=np.bool_)
    matched = 0
    for part in range(10):
        tp = time.monotonic()
        path = f"{FALLBACK_REPO}/output_part_{part:02d}.parquet"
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
        has_meta[idx] = True
        matched += int(ok.sum())
        print(f"  part {part:02d}/09: rows={len(p_id):,}, matched={int(ok.sum()):,} ({time.monotonic()-tp:.1f}s)", flush=True)
    return scores, favs, ratings, years, has_meta, matched


def main():
    t0 = time.monotonic()
    image_ids = np.load(DATA_DIR / "image_ids.npy", allow_pickle=False)
    n_imgs = len(image_ids)
    assert np.all(image_ids[:-1] < image_ids[1:]), "image_ids.npy must be strictly sorted"

    fs = HfFileSystem()
    source_name = PRIMARY_PATH
    try:
        scores, favs, ratings, years, has_meta, matched = _fetch_primary(fs, image_ids)
    except Exception as exc:
        print(f"[WARN] Primary metadata source failed ({exc}); falling back to {FALLBACK_REPO}", flush=True)
        source_name = FALLBACK_REPO
        scores, favs, ratings, years, has_meta, matched = _fetch_fallback(fs, image_ids)

    np.savez_compressed(
        OUT_PATH,
        score=scores,
        fav_count=favs,
        rating=ratings,
        created_year=years,
        has_meta=has_meta,
    )
    sz_mb = OUT_PATH.stat().st_size / (1024 * 1024)
    r_cnts = [(k, int((ratings == v).sum())) for k, v in RATING_MAP.items()]
    tail_ok = int((ratings[-25000:] >= 0).sum())
    print(
        f"\n[DONE] Saved {OUT_PATH} ({sz_mb:.1f} MB) from {source_name} in {time.monotonic()-t0:.1f}s | "
        f"matched={int(has_meta.sum()):,}/{n_imgs:,} ({100*has_meta.mean():.2f}%) | "
        f"tail_25k_rated={tail_ok:,}/25,000 | fav>=50: {int((favs>=50).sum()):,} | "
        f"years=[{int(years[years>0].min()) if (years>0).any() else 0}..{int(years.max())}] | ratings={r_cnts}",
        flush=True,
    )


if __name__ == "__main__":
    main()
