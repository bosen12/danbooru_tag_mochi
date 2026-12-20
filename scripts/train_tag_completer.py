#!/usr/bin/env python3
"""訓練墨池本機「靈感補牌」v4 終極校準大腦（Multi-Query Section-Specialist Set-Transformer → web/tag_completer.npz）。

v4 核心升級（雙 AI 審查定案，相較 v3）：
1. 根治機率膨脹（標準 BCE + 0.5 × Multi-Positive Listwise CE，停用 detached ASL）：
   - 徹底消除 v3 稀有詞 24×～35× 機率虛高與 7×～9× 總機率質量膨脹，並嚴格於 training split 計算
     fav-weighted tag_prior（同時輸出 raw_log_prior 供離線分析）。
2. 三段真實使用課程（30% 1～5 牌稀疏起手 ＋ 40% 隨機遮罩 ＋ 30% 整段花色全遮）：
   - 稀疏起手分支含 1/3 跨花色抽樣（貼合玩家「海邊＋1個女性＋巨乳」真實習慣）。
3. 時代條件向量（era_emb，7 槽位：mixed ＋ 墨池 6 時代）：
   - 依 web/lexicon.json 的官方 era 欄位推導高信心時代標籤，mixed 分支以逆抽樣比例加權保住全站自然分布，
     單一時代精準鎖畫風、混合時代完全自由混搭。
4. 骨架 vs 草稿角色向量（role_emb）＋ Corrupted Draft 訓練：
   - 25% 樣本切出 anchor (role=0) 與 draft (role=1)，將 25% draft 替換成高難度干擾詞（30% 均勻 /
     40% 頻率加權 / 30% 同花色）並確保被替換原詞回到 target、干擾詞遮蔽於 obs_mat，專治長鏈主題劫持。
5. int8 量化後「雙檔位階層校準」（sparse 3-anchor 與 dense 50%-mask × 6 花色 × 6 頻率桶）：
   - 在獨立 16,384 張校準集上對量化後真實 logits 擬合正斜率校準，嚴格保留最新 8,192 張作未見測試集。

用法：
  python scripts/train_tag_completer.py                                        # 訓 v4 正式版（dim=512, 4 layers）
  python scripts/train_tag_completer.py --save-ckpt data/tag_completer_v4.pt   # 另存全精度 .pt 供微調
"""
from __future__ import annotations

import argparse
import copy
import json
import math
import re
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = ROOT / "scripts"
DATA_DIR = SCRIPTS_DIR / ".cache_related_tags" / "hf" / "data"
ALIASES_PATH = SCRIPTS_DIR / ".cache_related_tags" / "aliases.json"
META_PATH = DATA_DIR / "post_meta.npz"
DEFAULT_OUT = ROOT / "web" / "tag_completer.npz"

SEC_TO_ID = {"subject": 0, "feature": 1, "clothing": 2, "pose": 3, "env": 4, "quality": 5}
ERAS = ("mixed", "modern", "ancient_china", "ancient_greece", "medieval", "edo", "victorian")
ERA_TO_ID = {e: i for i, e in enumerate(ERAS)}

sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(SCRIPTS_DIR))
import era_policy  # noqa: E402
from fetch_related_tags import Cache, hard_banned, to_danbooru  # noqa: E402
from related_from_dataset import CHAR_FIX, load_vocab, resolve  # noqa: E402


def build_era_evidence_arrays(mochi_tags: list[str], tag_era: np.ndarray) -> dict[str, np.ndarray]:
    """Build vectorized positive historical evidence arrays from era_policy.

    Decouples training era labeling from lexicon compatibility so generic tailoring/prop
    tags (pelvic curtain, side slit, frills, lace, hood, pillar) and costume motifs
    (jiangshi + qingdai guanmao) cannot pollute historical era conditioning.
    """
    V = len(mochi_tags)
    strong_era = np.zeros(V, dtype=np.int8)      # 2..6 if strong anchor else 0
    support_era = np.zeros(V, dtype=np.int8)     # 2..6 if supporting anchor else 0
    support_bit = np.zeros(V, dtype=np.uint16)   # 1 << fam_idx per era
    costume_era = np.zeros(V, dtype=np.int8)     # 2..6 if costume contamination motif else 0
    modern_vote = (tag_era == 1).astype(np.bool_)

    # Pre-build lookup maps
    strong_map: dict[str, int] = {}
    for era_name, tag_set in era_policy.HISTORICAL_STRONG_ANCHORS.items():
        eid = ERA_TO_ID[era_name]
        for t in tag_set:
            strong_map[t] = eid

    support_map: dict[str, tuple[int, int]] = {}
    for era_name, fams in era_policy.HISTORICAL_SUPPORT_FAMILIES.items():
        eid = ERA_TO_ID[era_name]
        for fam_idx, (_fam_name, tag_set) in enumerate(fams.items()):
            bit = 1 << fam_idx
            for t in tag_set:
                support_map[t] = (eid, bit)

    costume_map: dict[str, int] = {}
    for era_name, tag_set in era_policy.COSTUME_CONTAMINATION_TAGS.items():
        eid = ERA_TO_ID[era_name]
        for t in tag_set:
            costume_map[t] = eid

    # Per-tag archetype bucket IDs (1..K per historical era; 0 = none)
    arch_era = np.zeros(V, dtype=np.int8)
    arch_prio = np.zeros(V, dtype=np.int8)  # higher number = higher priority (rarer/more-specific archetype wins)
    for era_name, buckets in era_policy.HISTORICAL_ARCHETYPES.items():
        eid = ERA_TO_ID[era_name]
        n_b = len(buckets)
        for b_idx, (_b_name, tag_set) in enumerate(buckets):
            prio = n_b - b_idx  # first listed bucket gets highest priority
            for raw_idx, raw_t in enumerate(mochi_tags):
                nt = " ".join(str(raw_t or "").strip().lower().replace("_", " ").split())
                if nt in tag_set and prio > arch_prio[raw_idx]:
                    arch_era[raw_idx] = eid
                    arch_prio[raw_idx] = prio

    for idx, raw_t in enumerate(mochi_tags):
        nt = " ".join(str(raw_t or "").strip().lower().replace("_", " ").split())
        if nt in strong_map:
            strong_era[idx] = strong_map[nt]
        if nt in support_map:
            eid, bit = support_map[nt]
            support_era[idx] = eid
            support_bit[idx] = bit
        if nt in costume_map:
            costume_era[idx] = costume_map[nt]

    return {
        "strong_era": strong_era,
        "support_era": support_era,
        "support_bit": support_bit,
        "costume_era": costume_era,
        "modern_vote": modern_vote,
        "arch_era": arch_era,
        "arch_prio": arch_prio,
    }


def classify_training_eras_detailed(
    all_tags: np.ndarray,
    all_lens: np.ndarray,
    ev: dict[str, np.ndarray],
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Vectorized positive historical evidence classifier with v4.5 debiasing signals.

    Returns:
      - all_eras (int8[n_use]): 0=mixed, 1=modern, 2..6=historical era
      - sole_anchor_tag (int32[n_use]): -1 unless image qualified for historical era e SOLELY via
        a single strong anchor tag (strong_hits==1 and sup_fams<2), in which case its tag idx is
        recorded for Leave-One-Out reconstruction downweighting (0.35x) on the specific-era branch.
      - arch_weights (float32[n_use]): capped [0.5, 3.0] inverse-sqrt archetype balancing weight
        within each historical era (1.0 for mixed/modern).
    """
    n_use = len(all_lens)
    img_of_all = np.repeat(np.arange(n_use, dtype=np.int32), all_lens)

    strong_e = ev["strong_era"][all_tags]
    nz_s = strong_e >= 2
    strong_hits = np.zeros((n_use, 5), dtype=np.int16)
    strong_tok = np.full((n_use, 5), -1, dtype=np.int32)
    if nz_s.any():
        np.add.at(strong_hits, (img_of_all[nz_s], strong_e[nz_s] - 2), 1)
        np.maximum.at(strong_tok, (img_of_all[nz_s], strong_e[nz_s] - 2), all_tags[nz_s].astype(np.int32))

    sup_e = ev["support_era"][all_tags]
    nz_u = sup_e >= 2
    sup_bits = np.zeros((n_use, 5), dtype=np.uint16)
    if nz_u.any():
        np.bitwise_or.at(sup_bits, (img_of_all[nz_u], sup_e[nz_u] - 2), ev["support_bit"][all_tags[nz_u]])
    popcnt = np.array([bin(x).count("1") for x in range(256)], dtype=np.int8)
    sup_fams = popcnt[sup_bits & 0xFF] + popcnt[sup_bits >> 8]

    cost_e = ev["costume_era"][all_tags]
    nz_c = cost_e >= 2
    costume_hits = np.zeros((n_use, 5), dtype=np.int16)
    if nz_c.any():
        np.add.at(costume_hits, (img_of_all[nz_c], cost_e[nz_c] - 2), 1)

    is_mod = ev["modern_vote"][all_tags]
    modern_votes = np.zeros(n_use, dtype=np.int16)
    if is_mod.any():
        np.add.at(modern_votes, img_of_all[is_mod], 1)

    eligible = (strong_hits >= 1) | ((sup_fams >= 2) & (costume_hits == 0))
    n_hist = eligible.sum(axis=1)
    top_hist = eligible.argmax(axis=1) + 2
    has_mod = modern_votes >= 2

    all_eras = np.where(
        (n_hist == 1) & (~has_mod),
        top_hist,
        np.where((n_hist == 0) & has_mod, 1, 0),
    ).astype(np.int8)

    # Leave-One-Out sole strong-anchor detection
    sole_anchor_tag = np.full(n_use, -1, dtype=np.int32)
    hist_idx = np.flatnonzero(all_eras >= 2)
    if len(hist_idx):
        h_col = (all_eras[hist_idx] - 2).astype(np.int32)
        is_sole = (strong_hits[hist_idx, h_col] == 1) & (sup_fams[hist_idx, h_col] < 2)
        sole_rows = hist_idx[is_sole]
        if len(sole_rows):
            sole_anchor_tag[sole_rows] = strong_tok[sole_rows, h_col[is_sole]]

    # Capped [0.5, 3.0] inverse-sqrt archetype balancing within each historical era
    arch_weights = np.ones(n_use, dtype=np.float32)
    if "arch_era" in ev and "arch_prio" in ev and len(hist_idx):
        a_e = ev["arch_era"][all_tags]
        a_p = ev["arch_prio"][all_tags]
        nz_a = (a_e >= 2) & (all_eras[img_of_all] == a_e)
        img_arch = np.zeros(n_use, dtype=np.int8)
        if nz_a.any():
            np.maximum.at(img_arch, img_of_all[nz_a], a_p[nz_a])
        for eid in range(2, 7):
            rows_e = np.flatnonzero(all_eras == eid)
            if len(rows_e) < 20:
                continue
            ar = img_arch[rows_e]
            uniq_a, inv_a, cnt_a = np.unique(ar, return_inverse=True, return_counts=True)
            if len(uniq_a) <= 1:
                continue
            w_a = 1.0 / np.sqrt(cnt_a.astype(np.float64))
            w_a /= (w_a * cnt_a).sum() / cnt_a.sum()
            w_a = np.clip(w_a, 0.5, 3.0)
            w_a /= (w_a * cnt_a).sum() / cnt_a.sum()
            arch_weights[rows_e] = w_a[inv_a].astype(np.float32)

    return all_eras, sole_anchor_tag, arch_weights


def classify_training_eras(all_tags: np.ndarray, all_lens: np.ndarray, ev: dict[str, np.ndarray]) -> np.ndarray:
    """Backwards-compatible wrapper returning only all_eras (int8[n_use])."""
    all_eras, _, _ = classify_training_eras_detailed(all_tags, all_lens, ev)
    return all_eras


def compute_era_log_priors(
    all_tags: np.ndarray,
    all_lens: np.ndarray,
    all_eras: np.ndarray,
    all_weights: np.ndarray,
    vocab_size: int,
    global_prior: np.ndarray,
    tau: float = 1000.0,
) -> np.ndarray:
    """Empirical-Bayes smoothed per-era log priors (7, V) for v4.1/v4.5 inference."""
    img_of_all = np.repeat(np.arange(len(all_lens), dtype=np.int32), all_lens)
    tok_eras = all_eras[img_of_all]
    tok_w = all_weights[img_of_all].astype(np.float64)
    out = np.empty((7, vocab_size), dtype=np.float32)
    out[0] = np.log(np.maximum(global_prior, 1e-7)).astype(np.float32)
    for eid in range(1, 7):
        im_mask = all_eras == eid
        n_e = float(all_weights[im_mask].sum()) if im_mask.any() else 0.0
        if n_e <= 0.0:
            out[eid] = out[0]
            continue
        t_mask = tok_eras == eid
        c_e = np.bincount(all_tags[t_mask], weights=tok_w[t_mask], minlength=vocab_size).astype(np.float64)
        p_e = (c_e + tau * global_prior.astype(np.float64)) / (n_e + tau)
        out[eid] = np.log(np.maximum(p_e, 1e-7)).astype(np.float32)
    return out


def build_mapping():
    t0 = time.monotonic()
    lex_raw = json.loads((ROOT / "web" / "lexicon.json").read_text(encoding="utf-8"))
    lex_items = lex_raw["tags"]
    tags = [it["tag"] for it in lex_items]
    heat_map = {it["tag"]: it.get("heat", []) for it in lex_items}
    sec_map = {it["tag"]: it.get("section", "quality") for it in lex_items}
    era_map = {it["tag"]: it.get("era", ["any"]) for it in lex_items}
    layer_map = {it["tag"]: it.get("layer") or "normal" for it in lex_items}
    mutex_map = {it["tag"]: it.get("mutex") or "" for it in lex_items}
    char_tags = {it["tag"] for it in lex_items if it.get("group") == "character"}

    names, cats, counts = load_vocab()
    vocab_index = {name: i for i, name in enumerate(names)}
    aliases = json.loads(ALIASES_PATH.read_text(encoding="utf-8")) if ALIASES_PATH.exists() else {}
    crawled = Cache(SCRIPTS_DIR / ".cache_related_tags").done()

    rev_aliases: dict[str, list[str]] = {}
    for old, new in aliases.items():
        rev_aliases.setdefault(new, []).append(old)

    ban_vids = set()
    for b in list(hard_banned()) + list(lex_raw.get("characterBan", [])):
        dn = to_danbooru(b)
        if dn in vocab_index:
            ban_vids.add(vocab_index[dn])
        if dn in aliases and aliases[dn] in vocab_index:
            ban_vids.add(vocab_index[aliases[dn]])
        for o in rev_aliases.get(dn, ()):
            if o in vocab_index:
                ban_vids.add(vocab_index[o])
    is_ban_vocab = np.zeros(len(names), dtype=np.bool_)
    for vid in ban_vids:
        is_ban_vocab[vid] = True

    found, missing = resolve(tags, vocab_index, aliases, crawled)
    tag_vids: dict[str, list[int]] = {}
    used_vids: set[int] = set()
    for t in tags:
        if t in found:
            vid = found[t][0]
            tag_vids[t] = [vid]
            used_vids.add(vid)

    # 1. 反查別名（資料集快照之後才改名的牌：新名 → 舊名），主舊名未被其他墨池牌佔用才補回
    n_recovered = 0
    still_missing: list[str] = []
    for t in missing:
        dn = to_danbooru(t)
        olds = sorted(
            {o for o in rev_aliases.get(dn, ()) if o in vocab_index},
            key=lambda o: -int(counts[vocab_index[o]]),
        )
        if olds and vocab_index[olds[0]] not in used_vids and vocab_index[olds[0]] not in ban_vids:
            vids = [vocab_index[o] for o in olds if vocab_index[o] not in used_vids and vocab_index[o] not in ban_vids]
            if vids:
                tag_vids[t] = vids
                used_vids.update(vids)
                n_recovered += 1
                continue
        still_missing.append(t)

    # 2. 角色牌對齊（CHAR_FIX + 靈基/形態細分合併 + 去作品名括號）
    char_names = [n for n, c in zip(names, cats) if c == "character"]
    final_missing: list[str] = []
    for t in still_missing:
        if t not in char_tags:
            final_missing.append(t)
            continue
        n = to_danbooru(t)
        if n in CHAR_FIX:
            target = CHAR_FIX[n]
            vid = vocab_index.get(target)
            if vid is not None and vid not in used_vids and vid not in ban_vids:
                tag_vids[t] = [vid]
                used_vids.add(vid)
                n_recovered += 1
                continue
            final_missing.append(t)
            continue
        m = re.match(r"^(.*)(_\([^)]*\))$", n)
        base, last = (m.group(1), m.group(2)) if m else (n, "")
        parts = [c for c in char_names if c.startswith(n + "_(")]
        if not parts and last:
            parts = [c for c in char_names if c.startswith(base + "_(") and c.endswith(last)]
        vids = [vocab_index[c] for c in parts if vocab_index[c] not in used_vids and vocab_index[c] not in ban_vids]
        if vids:
            tag_vids[t] = vids
            used_vids.update(vids)
            n_recovered += 1
            continue
        base_vid = vocab_index.get(base) if last else None
        if base_vid is not None and cats[base_vid] == "character" and base_vid not in used_vids and base_vid not in ban_vids:
            tag_vids[t] = [base_vid]
            used_vids.add(base_vid)
            n_recovered += 1
            continue
        final_missing.append(t)

    mochi_tags = [t for t in tags if t in tag_vids]
    tag2idx = {t: i for i, t in enumerate(mochi_tags)}
    V = len(mochi_tags)

    col_of_vocab = np.full(len(names), -1, dtype=np.int32)
    for t, idx in tag2idx.items():
        for vid in tag_vids[t]:
            if col_of_vocab[vid] < 0:
                col_of_vocab[vid] = idx

    tag_heat = np.zeros(V, dtype=np.int8)
    tag_sec = np.full(V, 5, dtype=np.int8)
    tag_era = np.zeros(V, dtype=np.int8)  # 0=any/multi, 1..6=單一專屬時代
    tag_era_mask = np.zeros(V, dtype=np.uint8)  # bit (e-1) for e in 1..6; bit 6 = any
    for t, idx in tag2idx.items():
        h = set(heat_map.get(t) or [])
        if "tease" in h or not h:
            tag_heat[idx] = 0
        elif "flash" in h:
            tag_heat[idx] = 1
        else:
            tag_heat[idx] = 2
        tag_sec[idx] = SEC_TO_ID.get(sec_map.get(t, "quality"), 5)

        es = era_map.get(t) or ["any"]
        if isinstance(es, str):
            es = [es]
        if "any" in es or not es:
            # 對齊 engine.js eraOk()：未指定時代的全身／上下身主衣（onepiece/top/bottom）不進五大歷史時代
            if sec_map.get(t) == "clothing" and layer_map.get(t) == "garment" and mutex_map.get(t) in ("onepiece", "top", "bottom"):
                tag_era_mask[idx] = 0x01  # 僅 modern (+ mixed) 相容
            else:
                tag_era_mask[idx] = 0x7F  # 全部時代皆相容
        else:
            specific = [ERA_TO_ID[e] for e in es if e in ERA_TO_ID and e != "mixed"]
            if len(specific) == 1:
                tag_era[idx] = specific[0]
            m_bits = 0
            for eid in specific:
                m_bits |= 1 << (eid - 1)
            tag_era_mask[idx] = m_bits if m_bits else 0x7F

    print(
        f"[map] Mapped {V:,}/{len(tags):,} lexicon tags (+{n_recovered} recovered, missing {len(final_missing)}), "
        f"ban_vids={len(ban_vids):,} in {time.monotonic()-t0:.1f}s",
        flush=True,
    )
    return mochi_tags, tag2idx, col_of_vocab, is_ban_vocab, tag_heat, tag_sec, tag_era, tag_era_mask, vocab_index


def load_full_csr(
    col_of_vocab,
    is_ban_vocab,
    tag_heat,
    tag_era,
    mochi_tags,
    vocab_index,
    *,
    min_image_id=4_000_000,
    classic_min_fav=50,
    hq_only=True,
    min_raw_tags=25,
    min_tags=12,
    max_tags=80,
):
    """全向量化掃描 1,174 萬張圖，結合 post_meta.npz 與 lexicon era 建立高質感資料集。"""
    t0 = time.monotonic()
    image_ids = np.load(DATA_DIR / "image_ids.npy", mmap_mode="r", allow_pickle=False)
    offsets = np.load(DATA_DIR / "offsets.npy", mmap_mode="r", allow_pickle=False)
    tag_ids = np.load(DATA_DIR / "tag_ids.npy", mmap_mode="r", allow_pickle=False)
    n_total = len(offsets) - 1
    V = int(col_of_vocab.max()) + 1

    has_meta = META_PATH.is_file()
    if has_meta:
        meta = np.load(META_PATH, allow_pickle=False)
        meta_favs = meta["fav_count"]
        meta_ratings = meta["rating"]
        print(f"[meta] Loaded {META_PATH.name}: fav>=50 count={int((meta_favs>=50).sum()):,}", flush=True)
    else:
        meta_favs = np.zeros(n_total, dtype=np.int32)
        meta_ratings = np.full(n_total, -1, dtype=np.int8)
        print("[meta] post_meta.npz not found, using uniform weights", flush=True)

    n_vocab = len(col_of_vocab)
    is_hq_vocab = np.zeros(n_vocab, dtype=np.bool_)
    for nm in ("highres", "absurdres"):
        vid = vocab_index.get(nm)
        if vid is not None:
            is_hq_vocab[vid] = True

    is_noise_vocab = np.zeros(n_vocab, dtype=np.bool_)
    for nm in (
        "monochrome",
        "comic",
        "4koma",
        "sketch",
        "oekaki",
        "lowres",
        "pixel_art",
        "bad_anatomy",
        "ai-generated",
        "animated",
    ):
        vid = vocab_index.get(nm)
        if vid is not None:
            is_noise_vocab[vid] = True

    is_sex_col = tag_heat == 2
    is_flash_col = tag_heat == 1
    multi_col = np.bincount(col_of_vocab[col_of_vocab >= 0], minlength=V) > 1
    has_multi_col = bool(multi_col.any())

    kept_tags_parts = []
    kept_lens_parts = []
    kept_heats_parts = []
    kept_ratings_parts = []
    kept_favs_parts = []
    step = 1_000_000

    start_idx = 0 if (has_meta and classic_min_fav > 0) else (int(np.searchsorted(image_ids, min_image_id)) if min_image_id > 0 else 0)

    for s in range(start_idx, n_total, step):
        e = min(n_total, s + step)
        a, b = int(offsets[s]), int(offsets[e])
        raw = np.asarray(tag_ids[a:b])
        local = np.asarray(offsets[s : e + 1], dtype=np.int64) - a
        raw_lens = np.diff(local)
        n_blk = e - s

        blk_ids = np.asarray(image_ids[s:e])
        blk_favs = meta_favs[s:e]
        blk_rats = meta_ratings[s:e]

        era_ok = (blk_ids >= min_image_id) | (blk_favs >= classic_min_fav)

        ban_csum = np.empty(len(raw) + 1, dtype=np.int32)
        ban_csum[0] = 0
        np.cumsum(is_ban_vocab[raw], out=ban_csum[1:])
        has_ban = (ban_csum[local[1:]] - ban_csum[local[:-1]]) > 0

        if hq_only:
            hq_csum = np.empty(len(raw) + 1, dtype=np.int32)
            hq_csum[0] = 0
            np.cumsum(is_hq_vocab[raw], out=hq_csum[1:])
            has_hq = (hq_csum[local[1:]] - hq_csum[local[:-1]]) > 0

            ns_csum = np.empty(len(raw) + 1, dtype=np.int32)
            ns_csum[0] = 0
            np.cumsum(is_noise_vocab[raw], out=ns_csum[1:])
            has_noise = (ns_csum[local[1:]] - ns_csum[local[:-1]]) > 0
        else:
            has_hq = np.ones(n_blk, dtype=np.bool_)
            has_noise = np.zeros(n_blk, dtype=np.bool_)

        cols = col_of_vocab[raw]
        keep_tok = cols >= 0
        tok_csum = np.empty(len(raw) + 1, dtype=np.int64)
        tok_csum[0] = 0
        np.cumsum(keep_tok, out=tok_csum[1:])
        lex_lens = tok_csum[local[1:]] - tok_csum[local[:-1]]

        good_img = (
            era_ok
            & (~has_ban)
            & has_hq
            & (~has_noise)
            & (raw_lens >= min_raw_tags)
            & (lex_lens >= min_tags)
            & (lex_lens <= max_tags)
        )
        if not good_img.any():
            continue

        safe_cols = np.where(keep_tok, cols, 0)
        sex_csum = np.empty(len(raw) + 1, dtype=np.int32)
        sex_csum[0] = 0
        np.cumsum(keep_tok & is_sex_col[safe_cols], out=sex_csum[1:])
        has_sex = (sex_csum[local[1:]] - sex_csum[local[:-1]]) > 0

        fl_csum = np.empty(len(raw) + 1, dtype=np.int32)
        fl_csum[0] = 0
        np.cumsum(keep_tok & is_flash_col[safe_cols], out=fl_csum[1:])
        has_flash = (fl_csum[local[1:]] - fl_csum[local[:-1]]) > 0

        heats = np.where(has_sex, 2, np.where(has_flash, 1, 0)).astype(np.int8)
        fallback_rat = np.where(heats == 2, 3, np.where(heats == 1, 2, 0)).astype(np.int8)
        rats = np.where(blk_rats >= 0, blk_rats, fallback_rat).astype(np.int8)

        img_of_tok = np.repeat(np.arange(n_blk, dtype=np.int32), raw_lens)
        tok_mask = keep_tok & good_img[img_of_tok]
        blk_cols = cols[tok_mask].astype(np.uint16)
        blk_lens = lex_lens[good_img].astype(np.uint16)

        if has_multi_col and len(blk_cols) > 0:
            m_pos = np.flatnonzero(multi_col[blk_cols])
            if len(m_pos) > 1:
                blk_img_ids = img_of_tok[tok_mask]
                keys = (blk_img_ids[m_pos].astype(np.int64) << 16) | blk_cols[m_pos].astype(np.int64)
                _, uniq_idx = np.unique(keys, return_index=True)
                if len(uniq_idx) < len(m_pos):
                    keep_u = np.ones(len(blk_cols), dtype=np.bool_)
                    dup_mask = np.ones(len(m_pos), dtype=np.bool_)
                    dup_mask[uniq_idx] = False
                    keep_u[m_pos[dup_mask]] = False
                    blk_cols = blk_cols[keep_u]
                    kept_img_ids = blk_img_ids[keep_u]
                    good_idx = np.flatnonzero(good_img)
                    blk_lens = np.bincount(
                        np.searchsorted(good_idx, kept_img_ids), minlength=len(good_idx)
                    ).astype(np.uint16)

        kept_tags_parts.append(blk_cols)
        kept_lens_parts.append(blk_lens)
        kept_heats_parts.append(heats[good_img])
        kept_ratings_parts.append(rats[good_img])
        kept_favs_parts.append(blk_favs[good_img].astype(np.int32))

    all_tags = np.concatenate(kept_tags_parts)
    all_lens = np.concatenate(kept_lens_parts)
    all_heats = np.concatenate(kept_heats_parts)
    all_ratings = np.concatenate(kept_ratings_parts)
    all_favs = np.concatenate(kept_favs_parts)

    n_use = len(all_lens)
    all_offs = np.zeros(n_use + 1, dtype=np.int64)
    np.cumsum(all_lens, out=all_offs[1:])

    # 正向高純度時代標註 ＋ v4.5 留一法唯一錨點追蹤 ＋ 時代內原型平衡權重（見 era_policy.py）
    era_ev = build_era_evidence_arrays(mochi_tags, tag_era)
    all_eras, all_sole_anchor, all_arch_w = classify_training_eras_detailed(all_tags, all_lens, era_ev)

    # 分級各自標準化的 fav_count 品質權重（保住 R-18 與 SFW 公平性，上限 2.8x，均值 1.0）
    all_weights = np.ones(n_use, dtype=np.float32)
    if has_meta:
        for r_id in range(4):
            mask_r = all_ratings == r_id
            if not mask_r.any():
                continue
            f_r = all_favs[mask_r].astype(np.float64)
            pos_f = f_r[f_r > 0]
            med = float(np.median(pos_f)) if len(pos_f) else 15.0
            med = max(5.0, med)
            w_r = 0.8 + 0.55 * np.log1p(np.maximum(0.0, f_r) / med)
            w_r = np.clip(w_r, 0.75, 2.8)
            w_r /= w_r.mean()
            all_weights[mask_r] = w_r.astype(np.float32)

    heat_dist = np.bincount(all_heats, minlength=3)
    rat_dist = np.bincount(all_ratings, minlength=4)
    era_dist = np.bincount(all_eras, minlength=7)
    n_sole = int((all_sole_anchor >= 0).sum())
    print(
        f"[data] Prepared {n_use:,} HQ images ({len(all_tags):,} tokens, avg {len(all_tags)/n_use:.1f}/img) "
        f"in {time.monotonic()-t0:.1f}s | fav>=50: {int((all_favs>=50).sum()):,} | "
        f"heats={heat_dist.tolist()} | ratings[g,s,q,e]={rat_dist.tolist()} | eras={era_dist.tolist()} | sole_anchor={n_sole:,}",
        flush=True,
    )
    return all_offs, all_tags, all_lens, all_heats, all_ratings, all_eras, all_weights, all_favs, all_sole_anchor, all_arch_w


def quantize_row_int8(arr: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    a = arr.astype(np.float32)
    sc = np.maximum(np.max(np.abs(a), axis=-1, keepdims=True) / 127.0, 1e-8)
    q = np.clip(np.round(a / sc), -127, 127).astype(np.int8)
    return q, sc.astype(np.float16)


def make_freq_buckets(prior: np.ndarray, n_buckets: int = 6) -> np.ndarray:
    """依對數頻率切出 6 個校準桶（從極稀有 <0.05% 到超高頻 >10%）。"""
    edges = np.array([0.0005, 0.002, 0.008, 0.03, 0.10], dtype=np.float64)
    return np.digitize(prior, edges).astype(np.int32)  # 0..5


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dim", type=int, default=512)
    ap.add_argument("--heads", type=int, default=8)
    ap.add_argument("--layers", type=int, default=4)
    ap.add_argument("--ffn", type=int, default=1536)
    ap.add_argument("--max-obs", type=int, default=56)
    ap.add_argument("--epochs", type=int, default=6)
    ap.add_argument("--batch-size", type=int, default=1024)
    ap.add_argument("--lr", type=float, default=1.2e-3)
    ap.add_argument("--min-id", type=int, default=4_000_000)
    ap.add_argument("--classic-min-fav", type=int, default=50)
    ap.add_argument("--min-raw-tags", type=int, default=25)
    ap.add_argument("--listwise-w", type=float, default=0.5, help="Weight of Multi-Positive Listwise CE vs BCE")
    ap.add_argument("--compat-w", type=float, default=2.0, help="Weight of Top-32 era-incompatibility penalty on specific eras (v4.5)")
    ap.add_argument("--sole-anchor-w", type=float, default=0.35, help="Leave-one-out reconstruction weight for sole historical anchors (v4.5)")
    ap.add_argument("--asl-gamma-neg", type=float, default=0.0, help="0.0 = exact calibrated BCE (v4 default)")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--save-ckpt", type=Path, default=None)
    ap.add_argument("--export-from-ckpt", type=Path, default=None, help="Skip training and quantize/calibrate/export from a saved .pt checkpoint")
    args = ap.parse_args()

    import torch
    import torch.nn as nn
    import torch.nn.functional as F

    torch.backends.cuda.matmul.allow_tf32 = True
    torch.backends.cudnn.allow_tf32 = True
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"Device: {device} ({torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'cpu'})", flush=True)

    mochi_tags, tag2idx, col_of_vocab, is_ban_vocab, tag_heat, tag_sec, tag_era, tag_era_mask, vocab_index = build_mapping()
    V = len(mochi_tags)

    all_offs, all_tags, all_lens, all_heats, all_ratings, all_eras, all_weights, all_favs, all_sole_anchor, all_arch_w = load_full_csr(
        col_of_vocab,
        is_ban_vocab,
        tag_heat,
        tag_era,
        mochi_tags,
        vocab_index,
        min_image_id=args.min_id,
        classic_min_fav=args.classic_min_fav,
        min_raw_tags=args.min_raw_tags,
    )
    n_use = len(all_lens)

    # 嚴格三切分（零洩漏）：Train | Cal (16,384 供選模與 int8 校準) | Test (最新 8,192 絕不參與選模或校準)
    test_n = min(8192, max(2048, n_use // 50))
    cal_n = min(16384, max(4096, n_use // 30))
    train_n = n_use - cal_n - test_n
    cal_start = train_n
    test_start = train_n + cal_n
    print(
        f"[split] Train={train_n:,} | Cal={cal_n:,} (selection & int8 calibration) | Test={test_n:,} newest strict holdout",
        flush=True,
    )

    # 只在 Train split 計算 weighted 與 unweighted prior（完全避免 cal/test 洩漏）
    train_tok_end = int(all_offs[train_n])
    train_toks = all_tags[:train_tok_end]
    raw_counts = np.bincount(train_toks, minlength=V).astype(np.float64)
    raw_tag_prior = np.clip(raw_counts / max(1, train_n), 1e-6, 1.0 - 1e-6)

    train_w = all_weights[:train_n].astype(np.float64)
    tok_w = np.repeat(train_w, all_lens[:train_n])
    w_counts = np.bincount(train_toks, weights=tok_w, minlength=V).astype(np.float64)
    tag_prior = np.clip(w_counts / max(1e-6, float(train_w.sum())), 1e-6, 1.0 - 1e-6)
    del tok_w

    # 預建 decoy 抽樣池（30% 均勻 / 40% 頻率加權 / 30% 同花色，排除 quality）
    valid_decoy_mask = tag_sec != 5
    freq_p = np.where(valid_decoy_mask, np.power(raw_tag_prior, 0.75), 0.0)
    freq_p /= freq_p.sum()
    freq_cdf_t = torch.from_numpy(np.cumsum(freq_p).astype(np.float32)).to(device)
    sec_pools_t = []
    for s_id in range(6):
        s_arr = np.flatnonzero(tag_sec == s_id)
        if len(s_arr) == 0:
            s_arr = np.arange(V, dtype=np.int64)
        sec_pools_t.append(torch.from_numpy(s_arr.astype(np.int64)).to(device))

    # 建置標準化考卷工具（同時給 Cal 與 Test 用）
    def build_eval_pack(start_idx: int, count: int, seed: int):
        erng = np.random.default_rng(seed)
        obs_50 = np.full((count, args.max_obs), V, dtype=np.int64)
        len_50 = np.zeros(count, dtype=np.int64)
        tgt_50 = np.zeros((count, V), dtype=np.bool_)
        omask_50 = np.zeros((count, V), dtype=np.bool_)

        obs_sp = np.full((count, args.max_obs), V, dtype=np.int64)
        len_sp = np.zeros(count, dtype=np.int64)
        tgt_sp = np.zeros((count, V), dtype=np.bool_)
        omask_sp = np.zeros((count, V), dtype=np.bool_)

        obs_env = np.full((count, args.max_obs), V, dtype=np.int64)
        len_env = np.zeros(count, dtype=np.int64)
        tgt_env = np.zeros((count, V), dtype=np.bool_)
        omask_env = np.zeros((count, V), dtype=np.bool_)
        valid_env = np.zeros(count, dtype=np.bool_)

        heats = all_heats[start_idx : start_idx + count].astype(np.int64)
        rats = all_ratings[start_idx : start_idx + count].astype(np.int64)
        eras = all_eras[start_idx : start_idx + count].astype(np.int64)

        for i in range(count):
            iid = start_idx + i
            t = all_tags[all_offs[iid] : all_offs[iid + 1]]
            L = len(t)
            # 1) 50% 隨機遮罩
            n_m = max(1, min(L - 1, L // 2))
            p = erng.permutation(L)
            m_t = t[p[:n_m]]
            o_t = t[p[n_m:]][: args.max_obs]
            obs_50[i, : len(o_t)] = o_t
            len_50[i] = len(o_t)
            tgt_50[i, m_t] = True
            omask_50[i, o_t] = True

            # 2) 真實 3-Anchor 稀疏起手（優先跨花色抽 3 張）
            p2 = erng.permutation(L)
            picked = []
            seen_s = set()
            for idx_p in p2:
                s_val = int(tag_sec[t[idx_p]])
                if s_val not in seen_s and s_val != 5:
                    picked.append(idx_p)
                    seen_s.add(s_val)
                    if len(picked) == 3:
                        break
            for idx_p in p2:
                if len(picked) >= min(3, L - 1):
                    break
                if idx_p not in picked:
                    picked.append(idx_p)
            p_set = set(picked)
            o_sp = t[picked]
            m_sp = np.array([t[j] for j in range(L) if j not in p_set], dtype=t.dtype)
            obs_sp[i, : len(o_sp)] = o_sp
            len_sp[i] = len(o_sp)
            tgt_sp[i, m_sp] = True
            omask_sp[i, o_sp] = True

            # 3) 整段 env 遮罩
            is_env = tag_sec[t] == 4
            if is_env.sum() >= 2 and (~is_env).sum() >= 4:
                eo = t[~is_env][: args.max_obs]
                em = t[is_env]
                obs_env[i, : len(eo)] = eo
                len_env[i] = len(eo)
                tgt_env[i, em] = True
                omask_env[i, eo] = True
                valid_env[i] = True

        return {
            "n": count,
            "heats": heats,
            "rats": rats,
            "eras": eras,
            "obs_50": obs_50,
            "len_50": len_50,
            "tgt_50": tgt_50,
            "omask_50": omask_50,
            "obs_sp": obs_sp,
            "len_sp": len_sp,
            "tgt_sp": tgt_sp,
            "omask_sp": omask_sp,
            "obs_env": obs_env,
            "len_env": len_env,
            "tgt_env": tgt_env,
            "omask_env": omask_env,
            "valid_env": valid_env,
        }

    cal_pack = build_eval_pack(cal_start, cal_n, seed=12345)
    test_pack = build_eval_pack(test_start, test_n, seed=67890)

    tag_sec_t = torch.from_numpy(tag_sec.astype(np.int64)).to(device)
    sec_idx_list = [torch.nonzero(tag_sec_t == s, as_tuple=True)[0] for s in range(6)]
    env_mask_np = tag_sec == 4
    rare_mask_np = raw_tag_prior < 0.002

    class SetTransformerBlock(nn.Module):
        def __init__(self, dim: int, heads: int, ffn: int, dropout: float = 0.08):
            super().__init__()
            self.heads = heads
            self.head_dim = dim // heads
            self.ln1 = nn.LayerNorm(dim)
            self.qkv = nn.Linear(dim, dim * 3, bias=False)
            self.proj = nn.Linear(dim, dim, bias=False)
            self.ln2 = nn.LayerNorm(dim)
            self.w12 = nn.Linear(dim, ffn * 2, bias=False)
            self.w3 = nn.Linear(ffn, dim, bias=False)
            self.drop = dropout

        def forward(self, x: torch.Tensor, attn_mask: torch.Tensor):
            B, S, D = x.shape
            h = self.ln1(x)
            qkv = self.qkv(h).view(B, S, 3, self.heads, self.head_dim).permute(2, 0, 3, 1, 4)
            out = F.scaled_dot_product_attention(
                qkv[0], qkv[1], qkv[2], attn_mask=attn_mask, dropout_p=self.drop if self.training else 0.0
            )
            out = out.transpose(1, 2).contiguous().view(B, S, D)
            x = x + F.dropout(self.proj(out), p=self.drop, training=self.training)
            h2 = self.ln2(x)
            gate, up = self.w12(h2).chunk(2, dim=-1)
            return x + F.dropout(self.w3(F.silu(gate) * up), p=self.drop, training=self.training)

    class MultiQuerySetCompleterV4(nn.Module):
        """v4.5 Multi-Query Section-Specialist Set-Transformer:
        - 6 查詢槽位 [GLOBAL, SUBJECT, FEATURE, CLOTHING, POSE, ENV]
        - 每花色可學條件閘門 q_cond_gate (6, 3) × [heat(3+UNK), rating(4+UNK), era(7)]
        - 輸入角色：sec_emb (6+pad) + role_emb (0=anchor, 1=draft, 2=pad)
        """

        def __init__(self, vocab_size: int, dim: int, heads: int, layers: int, ffn: int):
            super().__init__()
            self.vocab_size = vocab_size
            self.dim = dim
            self.emb = nn.Embedding(vocab_size + 1, dim, padding_idx=vocab_size)
            nn.init.normal_(self.emb.weight[:vocab_size], std=0.04)
            with torch.no_grad():
                self.emb.weight[vocab_size].zero_()
            self.query_embs = nn.Parameter(torch.randn(1, 6, dim) * 0.04)
            self.heat_emb = nn.Embedding(4, dim)      # 0..2 + 3=UNKNOWN_HEAT
            self.rating_emb = nn.Embedding(5, dim)    # 0..3 + 4=UNKNOWN_RATING
            self.era_emb = nn.Embedding(7, dim)       # 0=mixed, 1..6=specific
            self.q_cond_gate = nn.Parameter(torch.ones(6, 3))  # 6 queries x [heat, rating, era]
            self.sec_emb = nn.Embedding(7, dim, padding_idx=6)
            self.role_emb = nn.Embedding(3, dim, padding_idx=2)
            for em in (self.heat_emb, self.rating_emb, self.era_emb):
                nn.init.normal_(em.weight, std=0.04)
            nn.init.normal_(self.sec_emb.weight[:6], std=0.04)
            nn.init.normal_(self.role_emb.weight[:2], std=0.04)
            with torch.no_grad():
                self.sec_emb.weight[6].zero_()
                self.role_emb.weight[2].zero_()
            self.blocks = nn.ModuleList([SetTransformerBlock(dim, heads, ffn) for _ in range(layers)])
            self.out_ln = nn.LayerNorm(dim)
            self.out_bias = nn.Parameter(torch.zeros(vocab_size))
            self.register_buffer("tag_sec_pad", torch.cat([tag_sec_t, torch.tensor([6], device=device)]))

        def forward(
            self,
            obs_pad: torch.Tensor,
            heats: torch.Tensor,
            ratings: torch.Tensor,
            eras: torch.Tensor,
            roles: torch.Tensor | None = None,
        ):
            B, L = obs_pad.shape
            valid = obs_pad != self.vocab_size
            tok_sec = self.tag_sec_pad[obs_pad]
            if roles is None:
                roles = torch.where(valid, torch.zeros_like(obs_pad), torch.full_like(obs_pad, 2))
            tok_e = self.emb(obs_pad) + self.sec_emb(tok_sec) + self.role_emb(roles)

            g = self.q_cond_gate  # (6, 3)
            cond = (
                self.heat_emb(heats)[:, None, :] * g[None, :, 0:1]
                + self.rating_emb(ratings)[:, None, :] * g[None, :, 1:2]
                + self.era_emb(eras)[:, None, :] * g[None, :, 2:3]
            )  # (B, 6, D)
            queries = self.query_embs.expand(B, 6, -1) + cond
            x = torch.cat([queries, tok_e], dim=1)

            q_ok = torch.ones((B, 6), dtype=torch.bool, device=obs_pad.device)
            key_ok = torch.cat([q_ok, valid], dim=1)[:, None, None, :]

            for blk in self.blocks:
                x = blk(x, key_ok)

            q_global = x[:, 0, :]
            sec_h = torch.stack(
                [self.out_ln(q_global + x[:, s + 1, :]) for s in range(5)] + [self.out_ln(q_global)],
                dim=1,
            )

            logits = torch.empty((B, self.vocab_size), dtype=torch.float32, device=obs_pad.device)
            E_w = self.emb.weight[: self.vocab_size]
            for s in range(6):
                s_idx = sec_idx_list[s]
                if s_idx.numel():
                    logits[:, s_idx] = F.linear(sec_h[:, s, :], E_w[s_idx], self.out_bias[s_idx]).float()
            return logits

    model = MultiQuerySetCompleterV4(V, args.dim, args.heads, args.layers, args.ffn).to(device)
    with torch.no_grad():
        init_b = np.log(tag_prior / (1.0 - tag_prior)).astype(np.float32)
        model.out_bias.copy_(torch.from_numpy(init_b).to(device))

    ema_model = copy.deepcopy(model).eval()
    for p in ema_model.parameters():
        p.requires_grad_(False)
    ema_decay = 0.9985

    n_params = sum(p.numel() for p in model.parameters())
    print(
        f"[model v4] Multi-Query Set-Transformer dim={args.dim}, heads={args.heads}, layers={args.layers}, ffn={args.ffn} "
        f"| loss=BCE(gamma={args.asl_gamma_neg})+{args.listwise_w}*Listwise | Params={n_params:,} (~{n_params/1e6:.2f} MB int8)",
        flush=True,
    )

    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-2, betas=(0.9, 0.95))
    blk_sz = 64
    n_blks = train_n // blk_sz
    blks_per_batch = max(1, args.batch_size // blk_sz)
    steps_per_epoch = n_blks // blks_per_batch
    total_steps = args.epochs * steps_per_epoch
    warmup_steps = min(500, total_steps // 15)

    def lr_lambda(step):
        if step < warmup_steps:
            return (step + 1) / max(1, warmup_steps)
        prog = (step - warmup_steps) / max(1, total_steps - warmup_steps)
        return 0.04 + 0.96 * 0.5 * (1.0 + math.cos(math.pi * prog))

    sched = torch.optim.lr_scheduler.LambdaLR(opt, lr_lambda)

    def eval_full(logits_np, tgt_bool, omask_bool, sec_only_mask=None, row_mask=None, cal_s=None, cal_b=None):
        z = logits_np
        if cal_s is not None and cal_b is not None:
            z = z * cal_s[None, :] + cal_b[None, :]
        scores = z.copy()
        scores[omask_bool] = -1e9
        if sec_only_mask is not None:
            scores[:, ~sec_only_mask] = -1e9
        if row_mask is not None:
            scores = scores[row_mask]
            tgt_b = tgt_bool[row_mask]
            om_b = omask_bool[row_mask]
            z_sub = z[row_mask]
        else:
            tgt_b = tgt_bool
            om_b = omask_bool
            z_sub = z

        B = scores.shape[0]
        tgt_f = tgt_b.astype(np.float32)
        top20 = np.argpartition(-scores, 20, axis=1)[:, :20]
        ridx = np.arange(B)[:, None]
        ord20 = np.argsort(-scores[ridx, top20], axis=1)
        top20 = top20[ridx, ord20]
        hits = tgt_f[ridx, top20]
        n_true = tgt_f.sum(axis=1)
        r10 = float((hits[:, :10].sum(axis=1) / np.maximum(1.0, n_true)).mean())
        r20 = float((hits[:, :20].sum(axis=1) / np.maximum(1.0, n_true)).mean())
        disc = 1.0 / np.log2(np.arange(2, 22, dtype=np.float64))
        dcg = (hits * disc[None, :]).sum(axis=1)
        cum = np.cumsum(disc)
        ki = np.minimum(20, n_true.astype(np.int32))
        idcg = np.where(ki > 0, cum[np.maximum(0, ki - 1)], 1.0)
        ndcg = float((dcg / idcg).mean())

        # Calibration metrics (only when evaluating full vocab)
        if sec_only_mask is None:
            p = 1.0 / (1.0 + np.exp(-np.clip(z_sub, -20.0, 20.0)))
            valid_f = (~om_b).astype(np.float32)
            pc = np.clip(p, 1e-7, 1.0 - 1e-7)
            nll = float((-(tgt_f * np.log(pc) + (1.0 - tgt_f) * np.log(1.0 - pc)) * valid_f).sum(axis=1).mean())
            brier = float((((pc - tgt_f) ** 2) * valid_f).sum(axis=1).mean())
            mass_ratio = float((p * valid_f).sum() / max(1.0, float(tgt_f.sum())))
            rm = rare_mask_np[None, :] & (~om_b)
            rare_ratio = float(p[rm].mean() / max(1e-8, float(tgt_f[rm].mean()))) if rm.any() else 1.0
        else:
            nll, brier, mass_ratio, rare_ratio = 0.0, 0.0, 1.0, 1.0
        return r10, r20, ndcg, nll, brier, mass_ratio, rare_ratio

    def run_pack(eval_mod, pack, force_mixed_era: bool = True, max_n: int | None = None):
        eval_mod.eval()
        N = min(pack["n"], max_n) if max_n else pack["n"]
        h_t = torch.from_numpy(pack["heats"][:N]).to(device)
        r_t = torch.from_numpy(pack["rats"][:N]).to(device)
        e_t = torch.zeros(N, dtype=torch.long, device=device) if force_mixed_era else torch.from_numpy(pack["eras"][:N]).to(device)
        o50_t = torch.from_numpy(pack["obs_50"][:N]).to(device)
        osp_t = torch.from_numpy(pack["obs_sp"][:N]).to(device)
        oenv_t = torch.from_numpy(pack["obs_env"][:N]).to(device)

        out50, outsp, outenv = [], [], []
        with torch.no_grad(), torch.amp.autocast("cuda", dtype=torch.bfloat16):
            for s in range(0, N, 1024):
                e = min(N, s + 1024)
                mx50 = max(1, int(pack["len_50"][s:e].max()))
                out50.append(eval_mod(o50_t[s:e, :mx50], h_t[s:e], r_t[s:e], e_t[s:e]).float().cpu().numpy())
                mxsp = max(1, int(pack["len_sp"][s:e].max()))
                outsp.append(eval_mod(osp_t[s:e, :mxsp], h_t[s:e], r_t[s:e], e_t[s:e]).float().cpu().numpy())
                mxenv = max(1, int(pack["len_env"][s:e].max()))
                outenv.append(eval_mod(oenv_t[s:e, :mxenv], h_t[s:e], r_t[s:e], e_t[s:e]).float().cpu().numpy())
        return np.concatenate(out50, axis=0), np.concatenate(outsp, axis=0), np.concatenate(outenv, axis=0)

    def eval_era_violation(eval_mod, pack):
        """分別評測 modern 與五大歷史時代的 Macro Violation@20（不再被 97% 現代圖淹沒）。"""
        eval_mod.eval()
        idx_spec = np.flatnonzero(pack["eras"] > 0)
        if len(idx_spec) == 0:
            return 0.0, 0.0
        sub = idx_spec[:4096]
        o_t = torch.from_numpy(pack["obs_sp"][sub, :5]).to(device)
        h_t = torch.from_numpy(pack["heats"][sub]).to(device)
        r_t = torch.from_numpy(pack["rats"][sub]).to(device)
        e_t = torch.from_numpy(pack["eras"][sub]).to(device)
        outs = []
        with torch.no_grad(), torch.amp.autocast("cuda", dtype=torch.bfloat16):
            for s in range(0, len(sub), 1024):
                e = min(len(sub), s + 1024)
                outs.append(eval_mod(o_t[s:e], h_t[s:e], r_t[s:e], e_t[s:e]).float().cpu().numpy())
        z = np.concatenate(outs, axis=0)
        z[pack["omask_sp"][sub]] = -1e9
        top20 = np.argpartition(-z, 20, axis=1)[:, :20]
        eras_sub = pack["eras"][sub]
        e_bits = (1 << (eras_sub - 1)).astype(np.uint8)[:, None]
        viol = (~((tag_era_mask[top20] & e_bits) > 0)).mean(axis=1)
        mod_m = eras_sub == 1
        mod_viol = float(viol[mod_m].mean()) if mod_m.any() else 0.0
        hist_viols = [float(viol[eras_sub == eid].mean()) for eid in range(2, 7) if (eras_sub == eid).any()]
        hist_macro_viol = float(np.mean(hist_viols)) if hist_viols else 0.0
        return mod_viol, hist_macro_viol

    # 預建 GPU 時代相容矩陣 era_compat_t (7, V)：row 0 (mixed) 全 True，rows 1..6 對應 tag_era_mask
    era_compat_np = np.ones((7, V), dtype=np.bool_)
    for eid in range(1, 7):
        era_compat_np[eid] = (tag_era_mask & (1 << (eid - 1))) > 0
    era_compat_t = torch.from_numpy(era_compat_np).to(device)

    rng = np.random.default_rng(42)
    blk_img_starts = np.arange(n_blks, dtype=np.int64) * blk_sz
    blk_tok_starts = all_offs[blk_img_starts]
    blk_tok_ends = all_offs[blk_img_starts + blk_sz]

    t_train0 = time.monotonic()
    global_step = 0
    if args.export_from_ckpt:
        ckpt_loaded = torch.load(args.export_from_ckpt, map_location=device, weights_only=False)
        model.load_state_dict(ckpt_loaded["state_dict"])
        ema_model.load_state_dict(ckpt_loaded["state_dict"])
        print(f"[ckpt] Loaded PyTorch checkpoint from {args.export_from_ckpt} (skipping training)", flush=True)
    for ep in range(1, (0 if args.export_from_ckpt else args.epochs) + 1):
        model.train()
        ep_t0 = time.monotonic()
        blk_order = rng.permutation(n_blks)
        loss_sum = 0.0

        for step in range(steps_per_epoch):
            chosen_blks = blk_order[step * blks_per_batch : (step + 1) * blks_per_batch]
            tok_chunks = [all_tags[blk_tok_starts[b] : blk_tok_ends[b]] for b in chosen_blks]
            len_chunks = [all_lens[b * blk_sz : (b + 1) * blk_sz] for b in chosen_blks]
            heat_chunks = [all_heats[b * blk_sz : (b + 1) * blk_sz] for b in chosen_blks]
            rat_chunks = [all_ratings[b * blk_sz : (b + 1) * blk_sz] for b in chosen_blks]
            era_chunks = [all_eras[b * blk_sz : (b + 1) * blk_sz] for b in chosen_blks]
            w_chunks = [all_weights[b * blk_sz : (b + 1) * blk_sz] for b in chosen_blks]
            sole_chunks = [all_sole_anchor[b * blk_sz : (b + 1) * blk_sz] for b in chosen_blks]
            arch_chunks = [all_arch_w[b * blk_sz : (b + 1) * blk_sz] for b in chosen_blks]

            flat_toks_np = np.concatenate(tok_chunks)
            lens_np = np.concatenate(len_chunks).astype(np.int64)
            heats_np = np.concatenate(heat_chunks).astype(np.int64)
            rats_np = np.concatenate(rat_chunks).astype(np.int64)
            eras_raw_np = np.concatenate(era_chunks).astype(np.int64)
            w_np = np.concatenate(w_chunks).astype(np.float32)
            sole_np = np.concatenate(sole_chunks).astype(np.int64)
            arch_w_np = np.concatenate(arch_chunks).astype(np.float32)
            B = len(lens_np)

            # 時代雙路抽樣＋無偏 mixed 權重校正（Fix A）＋ v4.5 時代內原型平衡與溫和 2x 歷史增強
            u_era = rng.random(B)
            era_in_np = np.zeros(B, dtype=np.int64)
            imp_w_np = np.ones(B, dtype=np.float32)
            is_unk = eras_raw_np == 0
            is_mod = eras_raw_np == 1
            is_hist = eras_raw_np >= 2
            # unknown -> 100% mixed (權重 0.65)
            imp_w_np[is_unk] = 0.65
            # modern -> 65% mixed (權重 1.00), 35% modern (權重 1.00)
            mod_spec = is_mod & (u_era >= 0.65)
            era_in_np[mod_spec] = 1
            # historical -> 30% mixed (權重 0.65/0.30=2.167 保住全站分布), 70% specific (2.0x * 原型平衡權重)
            hist_spec = is_hist & (u_era >= 0.30)
            era_in_np[hist_spec] = eras_raw_np[hist_spec]
            imp_w_np[is_hist & (~hist_spec)] = 0.65 / 0.30
            imp_w_np[hist_spec] = 2.0 * arch_w_np[hist_spec]
            w_final_np = w_np * imp_w_np

            # v4.5 Condition Dropout：訓練時隨機把 heat/rating 換成獨立 UNKNOWN 嵌入（3 / 4），
            # 讓歷史時代服飾／場景能在所有尺度圖上共享學習，徹底告別推論期雙重前向混算！
            drop_p = np.where(hist_spec, 0.30, 0.15)
            heats_in_np = np.where(rng.random(B) < drop_p, 3, heats_np)
            rats_in_np = np.where(rng.random(B) < drop_p, 4, rats_np)

            toks_t = torch.from_numpy(flat_toks_np.astype(np.int64)).to(device, non_blocking=True)
            lens_t = torch.from_numpy(lens_np).to(device, non_blocking=True)
            heats_t = torch.from_numpy(heats_in_np).to(device, non_blocking=True)
            rats_t = torch.from_numpy(rats_in_np).to(device, non_blocking=True)
            eras_t = torch.from_numpy(era_in_np).to(device, non_blocking=True)
            sole_t = torch.from_numpy(sole_np).to(device, non_blocking=True)
            w_t = torch.from_numpy(w_final_np).to(device, non_blocking=True)

            row_ids = torch.repeat_interleave(torch.arange(B, device=device), lens_t)
            tok_secs = tag_sec_t[toks_t]

            # 建立完整真實標籤矩陣 gt_mat (B, V)
            gt_mat = torch.zeros((B, V), dtype=torch.bool, device=device)
            gt_mat[row_ids, toks_t] = True

            # 三段真實遮罩課程：30% 稀疏 1~5 牌起手 / 40% 隨機遮罩 / 30% 整段花色全遮
            reg_u = torch.rand(B, device=device)
            is_sparse = reg_u < 0.30
            is_sec_reg = reg_u >= 0.70

            # 每個 token 產生隨機排序鍵：稀疏分支中 1/3 優先跨花色抽樣
            tok_rand = torch.rand(toks_t.shape[0], device=device)
            cross_sec = is_sparse & (torch.rand(B, device=device) < 0.34)
            # 對每個 (row, sec) 給第一個命中的 token 加優先權（-1.0），達成向量化跨花色起手
            if cross_sec.any():
                # 簡易向量化：按隨機鍵排序即可，跨花色以小偏移打散同花色群聚
                sec_jitter = (tok_secs.to(torch.float32) * 0.13 + torch.rand(toks_t.shape[0], device=device)) % 1.0
                tok_rand = torch.where(cross_sec[row_ids], sec_jitter, tok_rand)

            # 1) 隨機遮罩分支 (40%) + 1.5% 空池起手
            mask_ratio = torch.empty(B, device=device).uniform_(0.20, 0.92)
            # 2) 整段花色分支 (30%)：其餘花色做輕微隨機遮罩 0.10..0.40
            sec_base_mask = torch.empty(B, device=device).uniform_(0.10, 0.40)
            mask_ratio = torch.where(is_sec_reg, sec_base_mask, mask_ratio)
            empty_p = torch.rand(B, device=device) < 0.015
            mask_ratio = torch.where(empty_p, torch.ones_like(mask_ratio), mask_ratio)
            is_obs = tok_rand >= mask_ratio[row_ids]

            # 3) 稀疏起手分支 (30%)：保留 k ~ UniformInt(1, 5) 張
            if is_sparse.any():
                k_sp = torch.randint(1, 6, (B,), device=device).to(torch.float32)
                sp_thresh = (k_sp / lens_t.to(torch.float32).clamp(min=1.0)).clamp(max=0.9)
                is_obs_sp = tok_rand < sp_thresh[row_ids]
                is_obs = torch.where(is_sparse[row_ids] & (~empty_p[row_ids]), is_obs_sp, is_obs)

            # 整段花色分支全遮 1~2 個核心花色 (1..4)
            drop_sec_1 = torch.randint(1, 5, (B,), device=device)
            drop_sec_2 = torch.randint(1, 5, (B,), device=device)
            drop_two = torch.rand(B, device=device) < 0.35
            sec_dropped = is_sec_reg[row_ids] & (
                (tok_secs == drop_sec_1[row_ids]) | (drop_two[row_ids] & (tok_secs == drop_sec_2[row_ids]))
            )
            is_obs = is_obs & (~sec_dropped)

            obs_rows = row_ids[is_obs]
            obs_toks = toks_t[is_obs]
            obs_counts = torch.bincount(obs_rows, minlength=B)
            obs_starts = torch.cumsum(obs_counts, dim=0) - obs_counts
            pos_in_row = torch.arange(obs_toks.shape[0], device=device) - obs_starts[obs_rows]

            keep_pos = pos_in_row < args.max_obs
            obs_rows_k = obs_rows[keep_pos]
            obs_toks_k = obs_toks[keep_pos]
            pos_k = pos_in_row[keep_pos]

            L_max = max(1, int(obs_counts.clamp(max=args.max_obs).max().item())) if obs_toks_k.numel() else 1
            obs_pad = torch.full((B, L_max), V, dtype=torch.long, device=device)
            obs_pad[obs_rows_k, pos_k] = obs_toks_k

            # Role Embedding (0=anchor, 1=draft, 2=pad) ＋ Corrupted Draft Training（Fix B）
            obs_roles = torch.full((B, L_max), 2, dtype=torch.long, device=device)
            obs_roles[obs_rows_k, pos_k] = 0

            do_corrupt = (torch.rand(B, device=device) < 0.25) & (obs_counts >= 6)
            if do_corrupt.any():
                # 每筆要損壞的圖隨機留 1~4 張為 anchor (role=0)，其餘為 draft (role=1)
                k_anc = torch.randint(1, 5, (B,), device=device)
                is_draft_tok = do_corrupt[obs_rows_k] & (pos_k >= k_anc[obs_rows_k])
                if is_draft_tok.any():
                    obs_roles[obs_rows_k[is_draft_tok], pos_k[is_draft_tok]] = 1
                    # 25% draft 槽位替換成高難度干擾詞（30% 均勻 / 40% 頻率加權 / 30% 同花色）
                    corrupt_mask = is_draft_tok & (torch.rand(obs_toks_k.shape[0], device=device) < 0.25)
                    c_idx = torch.nonzero(corrupt_mask, as_tuple=True)[0]
                    if c_idx.numel() > 0:
                        n_c = c_idx.numel()
                        c_rows = obs_rows_k[c_idx]
                        c_pos = pos_k[c_idx]
                        c_orig_sec = tag_sec_t[obs_toks_k[c_idx]]
                        src_u = torch.rand(n_c, device=device)

                        decoys = torch.randint(0, V, (n_c,), device=device)
                        # 40% 頻率加權干擾詞
                        m_freq = (src_u >= 0.30) & (src_u < 0.70)
                        if m_freq.any():
                            u_f = torch.rand(int(m_freq.sum().item()), device=device)
                            decoys[m_freq] = torch.searchsorted(freq_cdf_t, u_f).clamp(max=V - 1)
                        # 30% 同花色干擾詞
                        m_sec = src_u >= 0.70
                        if m_sec.any():
                            for s_id in range(5):
                                ms = m_sec & (c_orig_sec == s_id)
                                if ms.any():
                                    pool_s = sec_pools_t[s_id]
                                    decoys[ms] = pool_s[torch.randint(0, pool_s.numel(), (int(ms.sum().item()),), device=device)]
                        # 確保 decoy 不在該圖 GT 裡（避免與原標籤衝突）
                        bad_d = gt_mat[c_rows, decoys]
                        if bad_d.any():
                            decoys[bad_d] = torch.randint(0, V, (int(bad_d.sum().item()),), device=device)
                            bad_d2 = gt_mat[c_rows, decoys]
                            # 仍撞到就保留原 token 不替換
                            keep_d = ~bad_d2
                            obs_pad[c_rows[keep_d], c_pos[keep_d]] = decoys[keep_d]
                        else:
                            obs_pad[c_rows, c_pos] = decoys

            # Fix B：一律由「最終 obs_pad」重建 obs_mat，並令 tgt_mat = gt_mat & ~obs_mat！
            # 這樣：(1) 被替換掉的真實標籤自動回到 target；(2) decoy 自動被 obs_mat 遮住不進 loss；(3) 截斷安全！
            obs_mat = torch.zeros((B, V), dtype=torch.bool, device=device)
            valid_final = obs_pad != V
            v_r, v_c = torch.nonzero(valid_final, as_tuple=True)
            obs_mat[v_r, obs_pad[v_r, v_c]] = True
            tgt_mat = gt_mat & (~obs_mat)

            opt.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", dtype=torch.bfloat16):
                logits = model(obs_pad, heats_t, rats_t, eras_t, obs_roles)

            # 1. v4.5 相容性感知目標 ＋ Leave-One-Out 唯一錨點去偏權重
            compat_b = era_compat_t[eras_t]  # (B, V), mixed 行全 True
            tgt_eff = tgt_mat & compat_b
            tgt_f = tgt_eff.to(torch.float32)
            bce_raw = F.binary_cross_entropy_with_logits(logits, tgt_f, reduction="none")
            # 唯一強錨點（僅限特定歷史時代分支）：降權至 sole_anchor_w (0.35)，打破「維多利亞=軟帽、古中國=漢服」循環監督
            pos_cell_w = torch.ones((B, V), dtype=torch.float32, device=device)
            sole_apply = (eras_t >= 2) & (sole_t >= 0)
            if sole_apply.any():
                s_rows = torch.nonzero(sole_apply, as_tuple=True)[0]
                s_toks = sole_t[s_rows]
                pos_cell_w[s_rows, s_toks] = args.sole_anchor_w
            if args.asl_gamma_neg > 0.0:
                with torch.no_grad():
                    neg_w = torch.sigmoid(logits).pow(args.asl_gamma_neg)
                    cell_w = torch.where(tgt_eff, pos_cell_w, neg_w)
                    cell_w.masked_fill_(obs_mat, 0.0)
                loss_bce = (bce_raw * cell_w).sum(dim=-1)
                del cell_w, neg_w
            else:
                cell_w = torch.where(tgt_eff, pos_cell_w, torch.ones_like(pos_cell_w))
                cell_w.masked_fill_(obs_mat, 0.0)
                loss_bce = (bce_raw * cell_w).sum(dim=-1)
                del cell_w
            del bce_raw

            # 2. 溫和 Multi-Positive Listwise CE（套用留一法去偏權重）
            if args.listwise_w > 0.0:
                log_soft = F.log_softmax(logits.masked_fill(obs_mat, -1e4), dim=-1)
                lw_tgt = tgt_f * pos_cell_w
                n_pos = lw_tgt.sum(dim=-1).clamp(min=1.0)
                loss_list = -(lw_tgt * log_soft).sum(dim=-1) / n_pos
                del log_soft, lw_tgt
                per_img_loss = loss_bce + args.listwise_w * loss_list
            else:
                per_img_loss = loss_bce

            # 3. v4.5 相容性感知懲罰：對特定時代 Top-32 分數最高的不相容詞加 softplus 懲罰（從神經網路本體抑制穿越）
            if args.compat_w > 0.0:
                spec_rows = eras_t >= 1
                if spec_rows.any():
                    incompat_b = (~compat_b) & (~obs_mat)
                    incompat_z = logits.masked_fill(~incompat_b, -1e4)
                    top_inc = torch.topk(incompat_z, k=32, dim=-1).values
                    l_comp = F.softplus(top_inc).mean(dim=-1)
                    per_img_loss = per_img_loss + args.compat_w * torch.where(spec_rows, l_comp, torch.zeros_like(l_comp))
                    del incompat_b, incompat_z, top_inc, l_comp

            del pos_cell_w, compat_b, tgt_eff, tgt_f, gt_mat, obs_mat, tgt_mat

            loss = (per_img_loss * w_t).mean()

            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.5)
            opt.step()
            sched.step()
            global_step += 1

            with torch.no_grad():
                d = min(ema_decay, (1.0 + global_step) / (10.0 + global_step))
                for ep_p, p in zip(ema_model.parameters(), model.parameters()):
                    ep_p.mul_(d).add_(p, alpha=1.0 - d)

            loss_sum += float(loss.item())
            if step == 50 and ep == 1:
                vram_gb = torch.cuda.max_memory_allocated(device) / (1024**3)
                print(f"  [warmup check] step 50/{steps_per_epoch} | {time.monotonic()-ep_t0:.1f}s | peak VRAM={vram_gb:.2f} GB", flush=True)

        # 每輪在 Cal 集的前 8,192 張監控進度（絕不偷看 Test 集）
        c50, csp, cenv = run_pack(ema_model if ep >= 3 else model, cal_pack, force_mixed_era=True, max_n=8192)
        r10, r20, ndcg, nll, brier, mrat, _ = eval_full(c50, cal_pack["tgt_50"][:8192], cal_pack["omask_50"][:8192])
        sr10, sr20, sndcg, snll, _, smrat, srrat = eval_full(csp, cal_pack["tgt_sp"][:8192], cal_pack["omask_sp"][:8192])
        er10, _, endcg, _, _, _, _ = eval_full(
            cenv, cal_pack["tgt_env"][:8192], cal_pack["omask_env"][:8192], sec_only_mask=env_mask_np, row_mask=cal_pack["valid_env"][:8192]
        )
        print(
            f"Epoch {ep}/{args.epochs} ({time.monotonic()-ep_t0:.1f}s) | loss={loss_sum/steps_per_epoch:.2f} | "
            f"50%-Mask: R@10={100*r10:.1f}% NDCG={100*ndcg:.1f}% NLL={nll:.1f} mass={mrat:.2f}x | "
            f"3-Anc: R@10={100*sr10:.1f}% NDCG={100*sndcg:.1f}% NLL={snll:.1f} mass={smrat:.2f}x rare={srrat:.2f}x | "
            f"Env: R@10={100*er10:.1f}%",
            flush=True,
        )

    print(f"\n[DONE TRAINING] Total GPU train time: {time.monotonic()-t_train0:.1f}s", flush=True)

    # 在 Cal 集比較 raw vs EMA（綜合 50%-Mask 與 3-Anchor NDCG 與 NLL）
    c50_raw, csp_raw, _ = run_pack(model, cal_pack, force_mixed_era=True, max_n=8192)
    c50_ema, csp_ema, _ = run_pack(ema_model, cal_pack, force_mixed_era=True, max_n=8192)
    _, _, ndcg_raw, nll_raw, _, _, _ = eval_full(c50_raw, cal_pack["tgt_50"][:8192], cal_pack["omask_50"][:8192])
    _, _, ndcg_ema, nll_ema, _, _, _ = eval_full(c50_ema, cal_pack["tgt_50"][:8192], cal_pack["omask_50"][:8192])
    best_mod = ema_model if (nll_ema <= nll_raw + 0.3 and ndcg_ema >= ndcg_raw - 0.001) else model
    print(
        f"[select on Cal] raw NDCG={100*ndcg_raw:.2f}% NLL={nll_raw:.2f} vs EMA NDCG={100*ndcg_ema:.2f}% NLL={nll_ema:.2f} "
        f"-> using {'EMA' if best_mod is ema_model else 'raw'}",
        flush=True,
    )

    if args.save_ckpt:
        args.save_ckpt.parent.mkdir(parents=True, exist_ok=True)
        torch.save(
            {
                "arch": "multi_query_transformer_v4",
                "state_dict": best_mod.state_dict(),
                "mochi_tags": mochi_tags,
                "tag_prior": tag_prior,
                "raw_tag_prior": raw_tag_prior,
                "tag_sec": tag_sec,
                "tag_era": tag_era,
                "dim": args.dim,
                "heads": args.heads,
                "layers": args.layers,
                "ffn": args.ffn,
            },
            args.save_ckpt,
        )
        print(f"[ckpt] Saved PyTorch checkpoint to {args.save_ckpt}", flush=True)

    # 1) 全權重 per-row int8 量化並先寫回 best_mod（校準必須對真實 int8 logits 做！）
    era_log_prior = compute_era_log_priors(
        all_tags[: all_offs[train_n]],
        all_lens[:train_n],
        all_eras[:train_n],
        all_weights[:train_n],
        V,
        tag_prior,
        tau=1000.0,
    )
    sd = {k: v.detach().cpu().numpy() for k, v in best_mod.state_dict().items()}
    print(f"[v4.5 gates] q_cond_gate (6 queries x [heat, rating, era]):\n{np.round(sd['q_cond_gate'], 3)}", flush=True)
    out_dict = {
        "version": np.int32(4),
        "asl_gamma_neg": np.float32(args.asl_gamma_neg),
        "dim": np.int32(args.dim),
        "heads": np.int32(args.heads),
        "n_layers": np.int32(args.layers),
        "ffn": np.int32(args.ffn),
        "tags": np.asarray(mochi_tags, dtype="U"),
        "tag_sec": tag_sec.astype(np.int8),
        "query_embs": sd["query_embs"][0].astype(np.float16),       # (6, D)
        "heat_emb": sd["heat_emb.weight"].astype(np.float16),       # (4, D)
        "rating_emb": sd["rating_emb.weight"].astype(np.float16),   # (5, D)
        "era_emb": sd["era_emb.weight"].astype(np.float16),         # (7, D)
        "q_cond_gate": sd["q_cond_gate"].astype(np.float16),        # (6, 3)
        "sec_emb": sd["sec_emb.weight"][:6].astype(np.float16),     # (6, D)
        "role_emb": sd["role_emb.weight"][:2].astype(np.float16),   # (2, D)
        "out_ln_w": sd["out_ln.weight"].astype(np.float16),
        "out_ln_b": sd["out_ln.bias"].astype(np.float16),
        "out_bias": sd["out_bias"].astype(np.float16),
        "log_prior": np.log(tag_prior).astype(np.float16),
        "raw_log_prior": np.log(raw_tag_prior).astype(np.float16),
        "era_log_prior": era_log_prior.astype(np.float16),          # (7, V)
    }

    emb_q, emb_sc = quantize_row_int8(sd["emb.weight"][:V])
    out_dict["emb_q"] = emb_q
    out_dict["emb_scale"] = emb_sc
    with torch.no_grad():
        deq_emb = np.zeros((V + 1, args.dim), dtype=np.float32)
        deq_emb[:V] = emb_q.astype(np.float32) * emb_sc.astype(np.float32)
        best_mod.emb.weight.copy_(torch.from_numpy(deq_emb).to(device))

    for li in range(args.layers):
        out_dict[f"l{li}_ln1_w"] = sd[f"blocks.{li}.ln1.weight"].astype(np.float16)
        out_dict[f"l{li}_ln1_b"] = sd[f"blocks.{li}.ln1.bias"].astype(np.float16)
        out_dict[f"l{li}_ln2_w"] = sd[f"blocks.{li}.ln2.weight"].astype(np.float16)
        out_dict[f"l{li}_ln2_b"] = sd[f"blocks.{li}.ln2.bias"].astype(np.float16)
        for wn, key_sub in [("qkv", "qkv.weight"), ("proj", "proj.weight"), ("w12", "w12.weight"), ("w3", "w3.weight")]:
            q, sc = quantize_row_int8(sd[f"blocks.{li}.{key_sub}"])
            out_dict[f"l{li}_{wn}_q"] = q
            out_dict[f"l{li}_{wn}_s"] = sc
            with torch.no_grad():
                mod = getattr(best_mod.blocks[li], wn)
                mod.weight.copy_(torch.from_numpy(q.astype(np.float32) * sc.astype(np.float32)).to(device))

    # 2) Post-Int8 雙檔位階層校準（Fix D：sparse 3-anchor 與 dense 50%-mask × 6 花色 × 6 頻率桶 = 144 參數）
    t_cal = time.monotonic()
    cal_50_z, cal_sp_z, _ = run_pack(best_mod, cal_pack, force_mixed_era=True)
    freq_bkt = make_freq_buckets(raw_tag_prior, n_buckets=6)
    group_of_tag = (tag_sec.astype(np.int32) * 6 + freq_bkt).astype(np.int64)  # 0..35
    group_t = torch.from_numpy(group_of_tag).to(device)

    def fit_regime_cal(z_np: np.ndarray, tgt_bool: np.ndarray, omask_bool: np.ndarray, label: str):
        log_a = torch.zeros(36, dtype=torch.float32, device=device, requires_grad=True)  # exp(log_a) > 0 保證正斜率
        b_p = torch.zeros(36, dtype=torch.float32, device=device, requires_grad=True)
        c_opt = torch.optim.Adam([log_a, b_p], lr=0.05)
        N_c = z_np.shape[0]
        for _ in range(40):
            c_opt.zero_grad(set_to_none=True)
            tot = 0.0
            for s in range(0, N_c, 2048):
                e = min(N_c, s + 2048)
                zt = torch.from_numpy(z_np[s:e]).to(device)
                yt = torch.from_numpy(tgt_bool[s:e].astype(np.float32)).to(device)
                vt = torch.from_numpy((~omask_bool[s:e]).astype(np.float32)).to(device)
                a_v = torch.exp(log_a.clamp(-0.6, 0.6))[group_t]
                b_v = b_p[group_t]
                zc = zt * a_v[None, :] + b_v[None, :]
                bce = F.binary_cross_entropy_with_logits(zc, yt, reduction="none") * vt
                l_blk = bce.sum() / (N_c)
                l_blk.backward()
                tot += float(l_blk.item())
            reg = 0.02 * (log_a.pow(2).sum() + b_p.pow(2).sum())
            reg.backward()
            c_opt.step()
        a_final = torch.exp(log_a.detach().clamp(-0.6, 0.6)).cpu().numpy()[group_of_tag]
        b_final = b_p.detach().cpu().numpy()[group_of_tag]
        print(
            f"[cal {label}] scale=[{a_final.min():.3f}, {a_final.max():.3f}] bias=[{b_final.min():+.3f}, {b_final.max():+.3f}]",
            flush=True,
        )
        return a_final.astype(np.float32), b_final.astype(np.float32)

    cal_s_dense, cal_b_dense = fit_regime_cal(cal_50_z, cal_pack["tgt_50"], cal_pack["omask_50"], "dense")
    cal_s_sparse, cal_b_sparse = fit_regime_cal(cal_sp_z, cal_pack["tgt_sp"], cal_pack["omask_sp"], "sparse")
    print(f"[cal] Post-int8 hierarchical calibration finished in {time.monotonic()-t_cal:.1f}s", flush=True)

    out_dict["cal_scale_dense"] = cal_s_dense.astype(np.float16)
    out_dict["cal_bias_dense"] = cal_b_dense.astype(np.float16)
    out_dict["cal_scale_sparse"] = cal_s_sparse.astype(np.float16)
    out_dict["cal_bias_sparse"] = cal_b_sparse.astype(np.float16)

    # 3) 嚴格未見 Test 集（8,192 最新圖）完整評測（校準前後對比 ＋ 時代穿幫率）
    t50, tsp, tenv = run_pack(best_mod, test_pack, force_mixed_era=True)
    r10_0, r20_0, ndcg_0, nll_0, bri_0, mr_0, _ = eval_full(t50, test_pack["tgt_50"], test_pack["omask_50"])
    r10_c, r20_c, ndcg_c, nll_c, bri_c, mr_c, _ = eval_full(
        t50, test_pack["tgt_50"], test_pack["omask_50"], cal_s=cal_s_dense, cal_b=cal_b_dense
    )
    sr10_0, sr20_0, sndcg_0, snll_0, sbri_0, smr_0, srr_0 = eval_full(tsp, test_pack["tgt_sp"], test_pack["omask_sp"])
    sr10_c, sr20_c, sndcg_c, snll_c, sbri_c, smr_c, srr_c = eval_full(
        tsp, test_pack["tgt_sp"], test_pack["omask_sp"], cal_s=cal_s_sparse, cal_b=cal_b_sparse
    )
    er10_c, _, endcg_c, _, _, _, _ = eval_full(
        tenv, test_pack["tgt_env"], test_pack["omask_env"], sec_only_mask=env_mask_np, row_mask=test_pack["valid_env"]
    )
    mod_viol, hist_viol = eval_era_violation(best_mod, test_pack)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(args.out, **out_dict)
    sz_mb = args.out.stat().st_size / (1024 * 1024)
    print(f"\n[EXPORT v4.5] {args.out} ({sz_mb:.2f} MB) | Strict Unseen Test ({test_n:,} newest images):", flush=True)
    print(
        f"  50%-Mask (pre-cal -> post-cal): R@10={100*r10_c:.1f}% R@20={100*r20_c:.1f}% NDCG={100*ndcg_c:.1f}% | "
        f"NLL {nll_0:.2f}->{nll_c:.2f} | Brier {bri_0:.2f}->{bri_c:.2f} | mass {mr_0:.2f}x->{mr_c:.2f}x",
        flush=True,
    )
    print(
        f"  3-Anchor (pre-cal -> post-cal): R@10={100*sr10_c:.1f}% R@20={100*sr20_c:.1f}% NDCG={100*sndcg_c:.1f}% | "
        f"NLL {snll_0:.2f}->{snll_c:.2f} | Brier {sbri_0:.2f}->{sbri_c:.2f} | mass {smr_0:.2f}x->{smr_c:.2f}x | rare {srr_0:.2f}x->{srr_c:.2f}x",
        flush=True,
    )
    print(
        f"  Env-Only: R@10={100*er10_c:.1f}% NDCG={100*endcg_c:.1f}% | "
        f"Modern Viol@20={100*mod_viol:.2f}% | Historical Macro Viol@20={100*hist_viol:.2f}%",
        flush=True,
    )


if __name__ == "__main__":
    main()
