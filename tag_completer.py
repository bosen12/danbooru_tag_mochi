"""墨池本機「靈感補牌」推論引擎（純 NumPy，免 PyTorch / 免 GPU）。

支援三代模型格式（自動依 version 切換）：
- v3：Multi-Query Section-Specialist Set-Transformer（6 個花色專屬查詢向量 ＋ 4 層 Self-Attention / SwiGLU）
- v2：Set-Transformer（單一查詢向量 ＋ 3 層 Self-Attention / SwiGLU）
- v1：ResMLP（輕量平均池化）

推論時一律套用墨池的規則與品質護欄：
- 永遠擋掉 hardban.js 與 characterBan；
- 不推畫質詞（section == quality）；預設不推角色名（group == character，可顯式開啟）；
- 自動避開池裡已存在的牌、已成立的 implies 父詞、以及與池中牌衝突的 mutex 槽位；
- 連鎖推理（chain=True）內建「語意去重（父子詞 / 同小分類 / 高 cosine 近義降權）」＋「跨花色均衡」，
  讓一次補入 10～50 張牌時不會連補同類家具，而是五官、服裝、姿勢、場景均衡成套；
- 支援 seed > 0 的輕量溫度抽樣（「換一批 ↻」），同一個起手池可裂變出多套連貫劇本。
"""
from __future__ import annotations

import json
import math
import threading
import time
from collections import Counter
from pathlib import Path
from typing import Any

import hardban
import era_policy

ROOT = Path(__file__).resolve().parent
MODEL_PATH = ROOT / "web" / "tag_completer.npz"
DARKROOM_MODEL_PATH = ROOT / "data" / "tag_completer_darkroom.npz"
LEXICON_PATH = ROOT / "web" / "lexicon.json"
TAG_LINKS_PATH = ROOT / "web" / "tag_links.json"

_LOCK = threading.Lock()
_MODELS: dict[str, dict[str, Any]] = {}
_LEX_CACHE: dict[str, Any] = {"path": None, "mtime": None, "data": None}
_SIM_CACHE: dict[str, Any] = {"path": None, "mtime": None, "data": None}

_HEAT_TO_ID = {"tease": 0, "flash": 1, "sex": 2, "mixed": 1}
_RATING_TO_ID = {"general": 0, "safe": 0, "sfw": 0, "sensitive": 1, "questionable": 2, "explicit": 3, "free": 3}
_ERA_TO_ID = {
    "mixed": 0,
    "any": 0,
    "random": 0,
    "modern": 1,
    "ancient_china": 2,
    "ancient_greece": 3,
    "medieval": 4,
    "edo": 5,
    "victorian": 6,
}
_BODY_GARMENT_MUTEX = frozenset({"onepiece", "top", "bottom"})
_SCENE_GROUPS = frozenset({"place", "time", "weather", "light", "sky", "background", "inout"})
_SCENE_SUB_PREFIXES = ("pl_", "time", "weather", "light", "sky", "background", "inout")


def _is_scene_env(info: dict[str, Any]) -> bool:
    if info.get("section") != "env":
        return False
    if info.get("group") in _SCENE_GROUPS:
        return True
    sub = str(info.get("sub") or "")
    return any(sub.startswith(p) for p in _SCENE_SUB_PREFIXES)
_MODE_ALPHA = {"safe": 0.08, "balanced": 0.24, "context": 0.38}
_MODE_FLOOR = {"safe": 0.004, "balanced": 0.003, "context": 0.002}
_SEC_TO_ID = {"subject": 0, "feature": 1, "clothing": 2, "pose": 3, "env": 4, "quality": 5}
_CORE_SECS = ("feature", "clothing", "pose", "env")
_STOP_WORDS = frozenset({"a", "an", "the", "of", "in", "on", "at", "to", "with", "and", "or", "from", "by", "wearing", "holding"})
_GENERIC_SUBS = frozenset({"", "other", "extra", "misc", "acc", "body_f", "body_m", "sex", "tease"})


def _norm(tag: str) -> str:
    return " ".join(str(tag or "").strip().lower().replace("_", " ").split())


def _content_words(tag_norm: str) -> set[str]:
    clean = tag_norm.replace("(", " ").replace(")", " ").replace("-", " ")
    return {w for w in clean.split() if len(w) >= 3 and w not in _STOP_WORDS}


def _load_lex_meta(lex_path: Path = LEXICON_PATH) -> dict[str, Any]:
    key = str(lex_path)
    try:
        mtime = lex_path.stat().st_mtime
    except OSError:
        return {"by_tag": {}, "banned": frozenset()}
    with _LOCK:
        if _LEX_CACHE["path"] == key and _LEX_CACHE["mtime"] == mtime and _LEX_CACHE["data"] is not None:
            return _LEX_CACHE["data"]
    raw = json.loads(lex_path.read_text(encoding="utf-8"))
    by_tag: dict[str, dict[str, Any]] = {}
    for it in raw.get("tags") or []:
        t = _norm(it.get("tag", ""))
        if not t:
            continue
        heats = set(it.get("heat") or [])
        if "tease" in heats or not heats:
            h_lv = 0
        elif "flash" in heats:
            h_lv = 1
        else:
            h_lv = 2
        raw_eras = it.get("era") or ["any"]
        if isinstance(raw_eras, str):
            raw_eras = [raw_eras]
        by_tag[t] = {
            "tag": it["tag"],
            "zh": it.get("zh", ""),
            "section": it.get("section", ""),
            "group": it.get("group", ""),
            "layer": str(it.get("layer") or ""),
            "sub": it.get("sub") or it.get("group") or "",
            "mutex": it.get("mutex") or "",
            "implies": [_norm(x) for x in (it.get("implies") or []) if x],
            "eras": frozenset(str(e).lower() for e in raw_eras if e) or frozenset({"any"}),
            "heat_lv": h_lv,
            "words": _content_words(t),
        }
    hb = set(hardban.load_hard_ban())
    for cb in raw.get("characterBan") or []:
        hb.add(_norm(cb))
    meta = {"by_tag": by_tag, "banned": frozenset(hb)}
    with _LOCK:
        _LEX_CACHE["path"] = key
        _LEX_CACHE["mtime"] = mtime
        _LEX_CACHE["data"] = meta
    return meta


def _load_high_cos(links_path: Path = TAG_LINKS_PATH) -> dict[str, dict[str, float]]:
    """載入 tag_links.json 中 cos >= 0.50 的強近義鄰居，用於連鎖推理語意去重。"""
    key = str(links_path)
    try:
        mtime = links_path.stat().st_mtime
    except OSError:
        return {}
    with _LOCK:
        if _SIM_CACHE["path"] == key and _SIM_CACHE["mtime"] == mtime and _SIM_CACHE["data"] is not None:
            return _SIM_CACHE["data"]
    sim: dict[str, dict[str, float]] = {}
    try:
        raw = json.loads(links_path.read_text(encoding="utf-8"))
        tags = [_norm(t) for t in raw.get("tags") or []]
        links = raw.get("links") or []
        for i, arr in enumerate(links):
            if not arr or i >= len(tags):
                continue
            src = tags[i]
            nbrs = {}
            for k in range(0, len(arr) - 3, 4):
                cos_m = arr[k + 1]
                if cos_m >= 500:
                    j = arr[k]
                    if 0 <= j < len(tags):
                        nbrs[tags[j]] = cos_m / 1000.0
            if nbrs:
                sim[src] = nbrs
    except Exception:
        sim = {}
    with _LOCK:
        _SIM_CACHE["path"] = key
        _SIM_CACHE["mtime"] = mtime
        _SIM_CACHE["data"] = sim
    return sim


def _load_model(path: Path) -> dict[str, Any] | None:
    try:
        import numpy as np
    except ImportError:
        return None
    if not path.is_file():
        return None
    key = str(path.resolve())
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return None
    with _LOCK:
        cached = _MODELS.get(key)
        if cached is not None and cached["mtime"] == mtime:
            return cached["model"]

    try:
        z = np.load(path, allow_pickle=False)
        version = int(z["version"]) if "version" in z else 1
        tags = [str(t) for t in z["tags"].tolist()]
        tag2idx = {_norm(t): i for i, t in enumerate(tags)}
        emb = (z["emb_q"].astype(np.float32) * z["emb_scale"].astype(np.float32)).copy()

        if version in (2, 3, 4):
            n_layers = int(z["n_layers"])
            heads = int(z["heads"])
            ffn = int(z["ffn"])
            layers = []
            for li in range(n_layers):
                qkv = (z[f"l{li}_qkv_q"].astype(np.float32) * z[f"l{li}_qkv_s"].astype(np.float32)).T.copy()
                proj = (z[f"l{li}_proj_q"].astype(np.float32) * z[f"l{li}_proj_s"].astype(np.float32)).T.copy()
                w12 = (z[f"l{li}_w12_q"].astype(np.float32) * z[f"l{li}_w12_s"].astype(np.float32)).T.copy()
                w3 = (z[f"l{li}_w3_q"].astype(np.float32) * z[f"l{li}_w3_s"].astype(np.float32)).T.copy()
                layers.append(
                    (
                        z[f"l{li}_ln1_w"].astype(np.float32),
                        z[f"l{li}_ln1_b"].astype(np.float32),
                        qkv,
                        proj,
                        z[f"l{li}_ln2_w"].astype(np.float32),
                        z[f"l{li}_ln2_b"].astype(np.float32),
                        w12,
                        w3,
                    )
                )
            model: dict[str, Any] = {
                "version": version,
                "tags": tags,
                "tag2idx": tag2idx,
                "emb": emb,
                "heat_emb": z["heat_emb"].astype(np.float32),
                "heads": heads,
                "ffn": ffn,
                "layers": layers,
                "out_ln_w": z["out_ln_w"].astype(np.float32),
                "out_ln_b": z["out_ln_b"].astype(np.float32),
                "out_bias": z["out_bias"].astype(np.float32),
                "log_prior": z["log_prior"].astype(np.float32),
            }
            if version in (3, 4):
                tag_sec = z["tag_sec"].astype(np.int32)
                sec_indices = [np.nonzero(tag_sec == s)[0] for s in range(6)]
                model["query_embs"] = z["query_embs"].astype(np.float32)  # (6, D)
                model["rating_emb"] = z["rating_emb"].astype(np.float32)  # (4, D)
                model["sec_emb"] = z["sec_emb"].astype(np.float32)        # (6, D)
                model["tag_sec"] = tag_sec
                model["sec_indices"] = sec_indices
                model["emb_by_sec"] = [emb[idxs].copy() for idxs in sec_indices]
                if version == 4:
                    model["era_emb"] = z["era_emb"].astype(np.float32)    # (7, D)
                    model["role_emb"] = z["role_emb"].astype(np.float32)  # (2, D)
                    if "q_cond_gate" in z:
                        model["q_cond_gate"] = z["q_cond_gate"].astype(np.float32)  # (6, 3)
                    if "era_log_prior" in z:
                        model["era_log_prior"] = z["era_log_prior"].astype(np.float32)  # (7, V)
                    if "cal_scale_sparse" in z and "cal_scale_dense" in z:
                        model["cal_scale_sparse"] = z["cal_scale_sparse"].astype(np.float32)
                        model["cal_bias_sparse"] = z["cal_bias_sparse"].astype(np.float32)
                        model["cal_scale_dense"] = z["cal_scale_dense"].astype(np.float32)
                        model["cal_bias_dense"] = z["cal_bias_dense"].astype(np.float32)
            else:
                model["query_emb"] = z["query_emb"].astype(np.float32)
        else:
            n_blocks = int(z["n_blocks"])
            blocks = []
            for bi in range(n_blocks):
                blocks.append(
                    (
                        z[f"b{bi}_ln_w"].astype(np.float32),
                        z[f"b{bi}_ln_b"].astype(np.float32),
                        z[f"b{bi}_fc1_w"].astype(np.float32).T.copy(),
                        z[f"b{bi}_fc1_b"].astype(np.float32),
                        z[f"b{bi}_fc2_w"].astype(np.float32).T.copy(),
                        z[f"b{bi}_fc2_b"].astype(np.float32),
                    )
                )
            model = {
                "version": 1,
                "tags": tags,
                "tag2idx": tag2idx,
                "emb": emb,
                "heat_emb": z["heat_emb"].astype(np.float32),
                "in_ln_w": z["in_ln_w"].astype(np.float32),
                "in_ln_b": z["in_ln_b"].astype(np.float32),
                "out_ln_w": z["out_ln_w"].astype(np.float32),
                "out_ln_b": z["out_ln_b"].astype(np.float32),
                "out_bias": z["out_bias"].astype(np.float32),
                "log_prior": z["log_prior"].astype(np.float32),
                "blocks": blocks,
            }
        # 路線 1：ASL 精確數學反解校準（detached ASL gamma_neg=1.5 平衡點：logit(q) = z + gamma * log(sigmoid(z))）
        # 將膨脹 7~9 倍的原始 sigmoid 還原成真實條件機率；v1/v2 與未來 gamma_neg=0 的 v4 自動為 0。
        if "asl_gamma_neg" in z:
            model["asl_gamma_neg"] = float(z["asl_gamma_neg"])
        else:
            model["asl_gamma_neg"] = 1.5 if int(model.get("version", 1)) == 3 else 0.0
        # 僅保底極端 0 筆詞的 log_prior 避免數值下溢，另存 v4.1 有界稀有度地板（防止極冷門雜詞反殺正常場景）
        model["safe_log_prior"] = np.maximum(model["log_prior"], math.log(1e-4)).astype(np.float32)
        model["bounded_log_prior"] = np.maximum(model["log_prior"], math.log(0.0015)).astype(np.float32)
    except Exception:
        return None

    with _LOCK:
        _MODELS[key] = {"mtime": mtime, "model": model}
    return model


def _ln(x, w, b):
    m = x.mean()
    v = ((x - m) ** 2).mean()
    return (x - m) / math.sqrt(float(v) + 1e-5) * w + b


def _ln2d(x, w, b):
    import numpy as np

    m = x.mean(axis=-1, keepdims=True)
    v = ((x - m) ** 2).mean(axis=-1, keepdims=True)
    return (x - m) / np.sqrt(v + 1e-5) * w + b


def _gelu(x):
    import numpy as np

    return 0.5 * x * (1.0 + np.tanh(0.7978845608028654 * (x + 0.044715 * x * x * x)))


def _run_transformer_layers(x, m: dict[str, Any]):
    import numpy as np

    S, D = x.shape
    H = m["heads"]
    HD = D // H
    inv_sqrt_hd = 1.0 / math.sqrt(HD)
    ffn = m["ffn"]

    for ln1_w, ln1_b, qkv_wT, proj_wT, ln2_w, ln2_b, w12_wT, w3_wT in m["layers"]:
        h = _ln2d(x, ln1_w, ln1_b)
        qkv = (h @ qkv_wT).reshape(S, 3, H, HD)
        q = qkv[:, 0].transpose(1, 0, 2)
        k = qkv[:, 1].transpose(1, 0, 2)
        v = qkv[:, 2].transpose(1, 0, 2)
        att = np.matmul(q, k.transpose(0, 2, 1)) * inv_sqrt_hd
        att -= att.max(axis=-1, keepdims=True)
        w = np.exp(att)
        w /= w.sum(axis=-1, keepdims=True)
        out = np.matmul(w, v).transpose(1, 0, 2).reshape(S, D)
        x = x + (out @ proj_wT)

        h2 = _ln2d(x, ln2_w, ln2_b)
        gu = h2 @ w12_wT
        gate = gu[:, :ffn]
        up = gu[:, ffn:]
        silu_gate = gate / (1.0 + np.exp(-np.clip(gate, -20.0, 20.0)))
        x = x + ((silu_gate * up) @ w3_wT)
    return x


def _forward_v2(m: dict[str, Any], in_idxs: list[int], req_heat: int):
    import numpy as np

    cls = (m["query_emb"] + m["heat_emb"][req_heat])[None, :]
    if in_idxs:
        x = np.concatenate([cls, m["emb"][in_idxs[:80]]], axis=0)
    else:
        x = cls
    x = _run_transformer_layers(x, m)
    cls_out = _ln(x[0], m["out_ln_w"], m["out_ln_b"])
    return m["emb"] @ cls_out + m["out_bias"]


def _forward_v3(m: dict[str, Any], in_idxs: list[int], req_heat: int, req_rating: int):
    """Multi-Query Section-Specialist Set-Transformer:
    6 個查詢槽位 [Q_GLOBAL, Q_SUBJECT, Q_FEATURE, Q_CLOTHING, Q_POSE, Q_ENV]，
    各自輸出對應花色的專屬 512 維向量，零額外輸出算力而獲得 6 倍表達頻寬。
    """
    import numpy as np

    cond = m["heat_emb"][req_heat] + m["rating_emb"][req_rating]
    queries = m["query_embs"] + cond[None, :]  # (6, D)
    if in_idxs:
        use = in_idxs[:80]
        tok_e = m["emb"][use] + m["sec_emb"][m["tag_sec"][use]]
        x = np.concatenate([queries, tok_e], axis=0)
    else:
        x = queries
    x = _run_transformer_layers(x, m)

    q_global = x[0]
    # 花色 0..4 各自加上 q_global 形成專屬輸出向量；花色 5 (quality) 用 q_global
    sec_h = np.empty((6, q_global.shape[0]), dtype=np.float32)
    for s in range(5):
        sec_h[s] = _ln(q_global + x[s + 1], m["out_ln_w"], m["out_ln_b"])
    sec_h[5] = _ln(q_global, m["out_ln_w"], m["out_ln_b"])

    logits = m["out_bias"].copy()
    for s in range(6):
        idxs = m["sec_indices"][s]
        if len(idxs):
            logits[idxs] += m["emb_by_sec"][s] @ sec_h[s]
    return logits


def _forward_v4(
    m: dict[str, Any],
    in_idxs: list[int],
    req_heat: int,
    req_rating: int,
    req_era: int,
    n_anchors: int,
):
    """v4 Multi-Query Section-Specialist Set-Transformer:
    在 v3 基礎上加上 era_emb (7)、role_emb (0=anchor, 1=draft) 與雙檔位後量化階層校準。
    """
    import numpy as np

    if m.get("q_cond_gate") is not None:
        g = m["q_cond_gate"]  # (6, 3): 6 queries × [heat, rating, era]
        cond = (
            m["heat_emb"][req_heat][None, :] * g[:, 0:1]
            + m["rating_emb"][req_rating][None, :] * g[:, 1:2]
            + m["era_emb"][req_era][None, :] * g[:, 2:3]
        )
        queries = m["query_embs"] + cond
    else:
        cond = m["heat_emb"][req_heat] + m["rating_emb"][req_rating] + m["era_emb"][req_era]
        queries = m["query_embs"] + cond[None, :]
    n_tok = 0
    if in_idxs:
        use = in_idxs[:80]
        n_tok = len(use)
        roles = np.ones(n_tok, dtype=np.int32)
        roles[: min(n_anchors, n_tok)] = 0
        tok_e = m["emb"][use] + m["sec_emb"][m["tag_sec"][use]] + m["role_emb"][roles]
        x = np.concatenate([queries, tok_e], axis=0)
    else:
        x = queries
    x = _run_transformer_layers(x, m)

    q_global = x[0]
    sec_h = np.empty((6, q_global.shape[0]), dtype=np.float32)
    for s in range(5):
        sec_h[s] = _ln(q_global + x[s + 1], m["out_ln_w"], m["out_ln_b"])
    sec_h[5] = _ln(q_global, m["out_ln_w"], m["out_ln_b"])

    logits = m["out_bias"].copy()
    for s in range(6):
        idxs = m["sec_indices"][s]
        if len(idxs):
            logits[idxs] += m["emb_by_sec"][s] @ sec_h[s]

    if "cal_scale_sparse" in m and "cal_scale_dense" in m:
        t_reg = min(1.0, max(0.0, (n_tok - 3.0) / 12.0))
        cs = m["cal_scale_sparse"] * (1.0 - t_reg) + m["cal_scale_dense"] * t_reg
        cb = m["cal_bias_sparse"] * (1.0 - t_reg) + m["cal_bias_dense"] * t_reg
        logits = logits * cs + cb
    return logits


def status(model_path: Path = MODEL_PATH, darkroom_path: Path = DARKROOM_MODEL_PATH) -> dict[str, Any]:
    m = _load_model(model_path)
    return {
        "available": m is not None,
        "version": int(m.get("version", 1)) if m else 0,
        "vocab": len(m["tags"]) if m else 0,
        "hasDarkroom": darkroom_path.is_file(),
    }


def complete(
    pool_tags: list[str],
    *,
    heat: str = "tease",
    rating: str = "explicit",
    era: str = "mixed",
    section: str = "all",
    mode: str = "balanced",
    limit: int = 12,
    include_characters: bool = False,
    exclude: list[str] | None = None,
    avoid: list[str] | None = None,
    style: str = "base",
    chain: bool = False,
    seed: int = 0,
    temperature: float = 1.0,
    model_path: Path = MODEL_PATH,
    darkroom_path: Path = DARKROOM_MODEL_PATH,
    lex_path: Path = LEXICON_PATH,
) -> dict[str, Any]:
    """根據目前池中標籤，以純 NumPy 前向推論回傳最合拍的補牌建議。
    - chain=True：連鎖推理 ＋ 語意去重（父子詞/同小類/高 cosine 降權）＋ 跨花色均衡。
    - seed > 0：啟用輕量溫度抽樣（「換一批 ↻」），每次裂變出不同且連貫的新劇本。
    """
    import numpy as np

    t0 = time.monotonic()
    use_path = darkroom_path if (style == "darkroom" and darkroom_path.is_file()) else model_path
    m = _load_model(use_path)
    if m is None:
        return {
            "ok": True,
            "available": False,
            "hasDarkroom": darkroom_path.is_file(),
            "style": "base",
            "chain": bool(chain),
            "ms": 0.0,
            "items": [],
        }

    meta = _load_lex_meta(lex_path)
    by_tag = meta["by_tag"]
    banned = meta["banned"]
    tag2idx = m["tag2idx"]

    norm_pool = [_norm(t) for t in (pool_tags or []) if _norm(t)]
    pool_set = set(norm_pool)
    excl_set = {_norm(t) for t in (exclude or []) if _norm(t)} | pool_set | banned
    avoid_set = {_norm(t) for t in (avoid or []) if _norm(t)} - pool_set

    used_mutex: set[str] = set()
    implied_set: set[str] = set()
    in_idxs: list[int] = []
    max_pool_heat = 0
    pool_sec_cnt: Counter[str] = Counter()
    pool_has_nude = False
    pool_has_garment = False

    def _is_nude_clothing(info: dict[str, Any]) -> bool:
        return info["section"] == "clothing" and info["layer"] == "skin"

    def _is_garment_clothing(info: dict[str, Any]) -> bool:
        return info["section"] == "clothing" and info["layer"] in ("garment", "underwear")

    for nt in norm_pool:
        idx = tag2idx.get(nt)
        if idx is not None:
            in_idxs.append(idx)
        info = by_tag.get(nt)
        if info:
            if info["mutex"]:
                used_mutex.add(info["mutex"])
            for imp in info["implies"]:
                implied_set.add(imp)
            if info["heat_lv"] > max_pool_heat:
                max_pool_heat = info["heat_lv"]
            if info["section"]:
                pool_sec_cnt[info["section"]] += 1
            if _is_nude_clothing(info):
                pool_has_nude = True
            elif _is_garment_clothing(info):
                pool_has_garment = True

    rating_l = str(rating or "explicit").lower()
    req_rating = _RATING_TO_ID.get(rating_l, 3)
    if rating_l in ("general", "safe", "sfw"):
        max_heat_allowed = 0
    elif rating_l in ("sensitive", "questionable"):
        max_heat_allowed = 1
    else:
        max_heat_allowed = 2

    heat_l = str(heat or "tease").lower()
    req_heat = _HEAT_TO_ID.get(heat_l, 0)
    if heat_l == "mixed":
        req_heat = min(max_heat_allowed, max(max_pool_heat, 1))
    else:
        req_heat = min(max_heat_allowed, req_heat)

    era_l = str(era or "mixed").lower()
    req_era = _ERA_TO_ID.get(era_l, 0)
    n_anchors_init = len(in_idxs)
    tags_list = m["tags"]

    # v4.5 模型具備每花色可學條件閘門（q_cond_gate）＋訓練期 Condition Dropout，單次前向即可自然解耦
    # 時代服飾／場景與尺度姿勢，不再需要額外 7ms 的 z_hist_clean 雙重前向或手動服裝硬加權。
    # 舊版 v4 模型（無 q_cond_gate）仍保留 z_hist_clean 因子化融合（並拿掉過度偏態的 +0.65/+0.40 硬加權）。
    has_cond_gates = m.get("q_cond_gate") is not None
    hist_era_clo_mask = None
    hist_era_env_mask = None
    z_hist_clean = None
    suppressed_motifs = era_policy.suppressed_motif_tags(era_l, pool_set)
    suppressed_mask = None
    if suppressed_motifs:
        suppressed_mask = np.fromiter(
            (_norm(t) in suppressed_motifs for t in tags_list),
            dtype=np.bool_,
            count=len(tags_list),
        )
    gamma = float(m.get("asl_gamma_neg", 0.0))

    def _calibrate_asl(z_arr):
        if gamma <= 0.0:
            return z_arr
        p_raw = 1.0 / (1.0 + np.exp(-np.clip(z_arr, -20.0, 20.0)))
        return z_arr + gamma * np.log(np.maximum(p_raw, 1e-9))

    if req_era >= 2 and not has_cond_gates:
        hist_era_clo_mask = np.fromiter(
            (by_tag.get(_norm(t), {}).get("section") == "clothing" for t in tags_list),
            dtype=np.bool_,
            count=len(tags_list),
        )
        hist_era_env_mask = np.fromiter(
            (by_tag.get(_norm(t), {}).get("section") == "env" for t in tags_list),
            dtype=np.bool_,
            count=len(tags_list),
        )
        if m.get("version", 1) == 4 and req_heat > 0:
            z_hist_clean = _calibrate_asl(_forward_v4(m, in_idxs, 0, 0, req_era, n_anchors_init))

    # v4.1 有界條件先驗：若有分時代平滑先驗（era_log_prior），在歷史時代用 0.45 全局 + 0.55 分時代平滑插值
    era_lp_table = m.get("era_log_prior")
    if era_lp_table is not None and req_era >= 2 and req_era < len(era_lp_table):
        lp_for_score = np.maximum(
            0.45 * m["log_prior"] + 0.55 * era_lp_table[req_era],
            math.log(0.0015),
        ).astype(np.float32)
    else:
        lp_for_score = m["bounded_log_prior"]

    def _score_probs(probs_arr, alpha_val: float):
        # 信心門控稀有度加權：極低機率（0.3%）雜詞只拿極少稀有加分，中高機率詞保留完整語境區分力
        r_gate = probs_arr / (probs_arr + 0.015)
        return np.log(np.clip(probs_arr, 1e-7, 1.0)) - (alpha_val * r_gate) * lp_for_score

    def _run_logits(cur_idxs: list[int]):
        ver = m.get("version", 1)
        if ver == 4:
            z = _forward_v4(m, cur_idxs, req_heat, req_rating, req_era, n_anchors_init)
        elif ver == 3:
            z = _forward_v3(m, cur_idxs, req_heat, req_rating)
        elif ver == 2:
            z = _forward_v2(m, cur_idxs, req_heat)
        else:
            if cur_idxs:
                x = m["emb"][cur_idxs].sum(axis=0) / math.sqrt(len(cur_idxs)) + m["heat_emb"][req_heat]
            else:
                x = m["heat_emb"][req_heat].copy()
            x = _ln(x, m["in_ln_w"], m["in_ln_b"])
            for lw, lb, w1, b1, w2, b2 in m["blocks"]:
                h = _gelu(_ln(x, lw, lb) @ w1 + b1)
                x = x + (h @ w2 + b2)
            x = _ln(x, m["out_ln_w"], m["out_ln_b"])
            z = m["emb"] @ x + m["out_bias"]
        z = _calibrate_asl(z)
        if z_hist_clean is not None:
            z = z.copy()
            z[hist_era_clo_mask] = 0.45 * z[hist_era_clo_mask] + 0.55 * z_hist_clean[hist_era_clo_mask]
            z[hist_era_env_mask] = 0.65 * z[hist_era_env_mask] + 0.35 * z_hist_clean[hist_era_env_mask]
        if suppressed_mask is not None:
            z = z.copy()
            z[suppressed_mask] = -1e9
        return z

    mode_l = mode if mode in _MODE_ALPHA else "balanced"
    floor = _MODE_FLOOR[mode_l]
    sec_filter = str(section or "all").lower()
    sec_mask = None
    if sec_filter != "all":
        sec_mask = np.fromiter(
            (by_tag.get(_norm(t), {}).get("section") == sec_filter for t in m["tags"]),
            dtype=np.bool_,
            count=len(m["tags"]),
        )

    items = []
    seed_i = int(seed or 0)
    rng = np.random.default_rng(seed_i) if seed_i > 0 else None
    temp_mul = max(0.3, min(2.0, float(temperature or 1.0)))

    def _valid_info(
        raw_tag: str,
        cur_pool: set[str],
        cur_excl: set[str],
        cur_imp: set[str],
        cur_mtx: set[str],
        cur_has_garment: bool = False,
    ):
        nt = _norm(raw_tag)
        if nt in cur_excl or nt in cur_imp:
            return None, nt
        info = by_tag.get(nt)
        if not info:
            return None, nt
        if info["section"] == "quality":
            return None, nt
        if not include_characters and info["group"] == "character":
            return None, nt
        if info["heat_lv"] > max_heat_allowed:
            return None, nt
        if req_era > 0:
            if era_l not in info["eras"] and "any" not in info["eras"]:
                return None, nt
            # 對齊 web/engine.js eraOk()：歷史時代不讓未指定時代（any）的全身／上下身主衣（例如動漫制服）混入。
            if (
                req_era >= 2
                and "any" in info["eras"]
                and era_l not in info["eras"]
                and info["section"] == "clothing"
                and info["layer"] == "garment"
                and info["mutex"] in _BODY_GARMENT_MUTEX
            ):
                return None, nt
        if nt in suppressed_motifs:
            return None, nt
        if info["mutex"] and info["mutex"] in cur_mtx:
            return None, nt
        if sec_filter != "all" and info["section"] != sec_filter:
            return None, nt
        # 方案 A（對齊 Mochi engine.js 衣著層級保護）：
        # 1. 除非使用者主動把全裸（clothing:skin）放進池中，否則不主動幫人脫光；且只要有衣物就絕不補全裸。
        # 2. 若使用者主動放了全裸且沒穿衣物，則不把成套衣物（garment/underwear）穿回去（保留飾品與姿勢）。
        if _is_nude_clothing(info) and (not pool_has_nude or cur_has_garment):
            return None, nt
        if _is_garment_clothing(info) and pool_has_nude and not pool_has_garment:
            return None, nt
        if nt == "solo" and ("1boy" in cur_pool or "multiple girls" in cur_pool or "multiple boys" in cur_pool or "2girls" in cur_pool):
            return None, nt
        has_f = bool(cur_pool & {"1girl", "2girls", "3girls", "multiple girls"})
        has_m = bool(cur_pool & {"1boy", "2boys", "3boys", "multiple boys"})
        if has_f and has_m and nt in ("same-sex bathing", "yuri", "yaoi", "girls kissing", "boys kissing"):
            return None, nt
        return info, nt

    if chain:
        cap = max(1, min(50, int(limit or 12)))
        sim_map = _load_high_cos()
        cur_idxs = list(in_idxs)
        cur_pool = set(pool_set)
        cur_excl = set(excl_set)
        cur_imp = set(implied_set)
        cur_mtx = set(used_mutex)
        cur_has_garment = pool_has_garment
        chain_sec_cnt: Counter[str] = Counter()
        chain_sub_cnt: Counter[str] = Counter()
        chain_words: list[set[str]] = [by_tag[t]["words"] for t in norm_pool if t in by_tag and by_tag[t]["words"]]
        chain_cos_pen: dict[str, float] = {}
        k_step = min(len(tags_list), 240)
        z_anchor = None
        draft_beta = 0.68 if rng is not None else 0.58

        for step_i in range(cap):
            logits_cur = _run_logits(cur_idxs)
            if step_i == 0:
                if in_idxs:
                    z_anchor = logits_cur
                logits = logits_cur
            elif z_anchor is not None:
                # Anchor 錨定解碼：永遠以使用者原始骨架 z_anchor 為基準，草稿只提供適度引導，防止長鏈漂移劫持主題
                logits = z_anchor + draft_beta * (logits_cur - z_anchor)
            else:
                logits = logits_cur
            probs = 1.0 / (1.0 + np.exp(-np.clip(logits, -20.0, 20.0)))
            alpha = 0.05 if not cur_idxs else _MODE_ALPHA[mode_l]
            scores = _score_probs(probs, alpha)
            scores = np.where(probs >= floor, scores, -1e9)
            if sec_mask is not None:
                scores = np.where(sec_mask, scores, -1e9)

            cand_idxs = np.argpartition(-scores, k_step - 1)[:k_step]
            cand_idxs = cand_idxs[np.argsort(-scores[cand_idxs])]

            # 收集有效候選並套用「語意去重」與「跨花色均衡」調整分
            ranked: list[tuple[float, int, dict[str, Any], str, float]] = []
            for idx in cand_idxs:
                raw_sc = float(scores[idx])
                if raw_sc <= -1e8:
                    break
                info, nt = _valid_info(tags_list[int(idx)], cur_pool, cur_excl, cur_imp, cur_mtx, cur_has_garment)
                if info is None:
                    continue
                adj = raw_sc

                # 1a. 父子詞 / 字根包含去重（例：已補 office chair → 壓掉 chair；已補 paper stack → 壓掉 paper）
                cw = info["words"]
                if cw:
                    for pw in chain_words:
                        if cw <= pw or pw <= cw:
                            adj -= 1.85
                            break

                # 1b. 同小分類（sub）連續出現降權
                sub = info["sub"]
                if sub and sub not in _GENERIC_SUBS and chain_sub_cnt[sub] > 0:
                    adj -= 0.85 * chain_sub_cnt[sub]

                # 1c. 高 cosine 近義詞（tag_links.json）降權
                cpen = chain_cos_pen.get(nt)
                if cpen:
                    adj -= cpen

                # 1d. 跨花色均衡（只在 section == "all" 時啟用）：空花色輕微加分、連補同一花色逐步降權
                #     v4.1：env 空花色加分只給真正場景（地點／建築／自然／天氣／光線），不把小道具或圖案（如 triangle/bone）硬推成背景
                if sec_filter == "all":
                    sec = info["section"]
                    if sec in _CORE_SECS:
                        if pool_sec_cnt[sec] + chain_sec_cnt[sec] == 0:
                            if sec != "env" or _is_scene_env(info):
                                adj += 0.35
                        adj -= 0.18 * chain_sec_cnt[sec]

                # 1e. 換一批防重（avoid_set）：前幾步強力避開上一批出現過的主軸，逼模型開出全新劇本分支！
                if avoid_set and nt in avoid_set:
                    if step_i < 2:
                        adj -= 1.80
                    elif step_i < 5:
                        adj -= 1.05
                    else:
                        adj -= 0.45

                ranked.append((adj, int(idx), info, nt, float(probs[idx])))
                if len(ranked) >= 48:
                    break

            if not ranked:
                break

            ranked.sort(key=lambda x: -x[0])

            # 2. 兩段式劇本分叉抽樣（seed > 0）：
            #    - 第 1~2 步（開局定調）：在合理機率（p >= 0.025）前 16 名中寬鬆抽樣，裂變截然不同的主題場景；
            #    - 第 3~6 步（鋪陳展開）：收窄至 Top-6 順著新主軸發展；
            #    - 第 7 步起（細節收斂）：Top-3 低溫鎖定，確保整組 15~50 張牌內部高度連貫。
            if rng is not None and len(ranked) > 1:
                if step_i < 2:
                    pool_cands = [r for r in ranked if r[4] >= 0.012] or ranked
                    top_k = min(24 if temp_mul > 1.05 else 16, len(pool_cands))
                    temp = 1.05 * temp_mul
                elif step_i < 6:
                    pool_cands = ranked
                    top_k = min(8 if temp_mul > 1.05 else 6, len(pool_cands))
                    temp = 0.55 * temp_mul
                else:
                    pool_cands = ranked
                    top_k = min(3, len(pool_cands))
                    temp = 0.28 * min(1.15, temp_mul)
                top_sc = np.asarray([r[0] for r in pool_cands[:top_k]], dtype=np.float64)
                scaled = (top_sc - top_sc[0]) / temp
                w_p = np.exp(np.clip(scaled, -20.0, 0.0))
                w_p /= w_p.sum()
                pick_i = int(rng.choice(top_k, p=w_p))
                chosen = pool_cands[pick_i]
            else:
                chosen = ranked[0]

            _adj, p_idx, info, nt, prob_val = chosen
            items.append(
                {
                    "tag": info["tag"],
                    "zh": info["zh"],
                    "section": info["section"],
                    "group": info["group"],
                    "prob": round(prob_val, 4),
                    "step": step_i + 1,
                }
            )
            cur_idxs.append(p_idx)
            cur_pool.add(nt)
            cur_excl.add(nt)
            if info["mutex"]:
                cur_mtx.add(info["mutex"])
            if _is_garment_clothing(info):
                cur_has_garment = True
            for imp in info["implies"]:
                cur_imp.add(imp)
            if info["section"]:
                chain_sec_cnt[info["section"]] += 1
            if info["sub"] and info["sub"] not in _GENERIC_SUBS:
                chain_sub_cnt[info["sub"]] += 1
            if info["words"]:
                chain_words.append(info["words"])
            nbrs = sim_map.get(nt)
            if nbrs:
                for nb_tag, cos_v in nbrs.items():
                    pen = 1.35 * (cos_v - 0.42)
                    if pen > chain_cos_pen.get(nb_tag, 0.0):
                        chain_cos_pen[nb_tag] = pen
    else:
        logits = _run_logits(in_idxs)
        probs = 1.0 / (1.0 + np.exp(-np.clip(logits, -20.0, 20.0)))
        alpha = 0.05 if not in_idxs else _MODE_ALPHA[mode_l]
        scores = _score_probs(probs, alpha)
        scores = np.where(probs >= floor, scores, -1e9)
        if sec_mask is not None:
            scores = np.where(sec_mask, scores, -1e9)

        if rng is not None:
            # 平行模式換一批：對上一批看過的詞降權 ＋ 加輕微 Gumbel 雜訊重新洗牌
            if avoid_set:
                for at in avoid_set:
                    aidx = tag2idx.get(at)
                    if aidx is not None and scores[aidx] > -1e8:
                        scores[aidx] -= 1.2
            noise = rng.gumbel(0.0, 0.55 * temp_mul, size=scores.shape).astype(np.float32)
            scores = np.where(scores > -1e8, scores + noise, scores)

        k_pre = min(len(scores), 500)
        cand_idxs = np.argpartition(-scores, k_pre - 1)[:k_pre]
        cand_idxs = cand_idxs[np.argsort(-scores[cand_idxs])]

        cap = max(1, min(60, int(limit or 24)))
        for idx in cand_idxs:
            if scores[idx] <= -1e8:
                break
            info, _nt = _valid_info(tags_list[int(idx)], pool_set, excl_set, implied_set, used_mutex, pool_has_garment)
            if info is None:
                continue
            items.append(
                {
                    "tag": info["tag"],
                    "zh": info["zh"],
                    "section": info["section"],
                    "group": info["group"],
                    "prob": round(float(probs[idx]), 4),
                }
            )
            if len(items) >= cap:
                break

    elapsed_ms = (time.monotonic() - t0) * 1000.0
    return {
        "ok": True,
        "available": True,
        "version": int(m.get("version", 1)),
        "hasDarkroom": darkroom_path.is_file(),
        "style": "darkroom" if (style == "darkroom" and darkroom_path.is_file()) else "base",
        "chain": bool(chain),
        "ms": round(elapsed_ms, 2),
        "items": items,
    }
