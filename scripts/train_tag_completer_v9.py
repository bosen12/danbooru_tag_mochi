#!/usr/bin/env python3
"""墨池 AI 補牌 V9 兩階段訓練器（V9 Architecture Specification v1.1，三方共識定案，.npz version = 7）。

三方共識核心設計（Antigravity × Claude Opus High × GPT-6.3-Astra High）：
1. 安全過濾 100% 沿用 V8a（hard_banned + 全量 characterBan 整圖剔除，絕不放寬）。
2. 兩階段凍結主幹訓練（徹底消除移動 EMA 老師與 int8 出貨權重失配）：
   - Stage 1（V9.0）：4 層 6 專家 Set-Transformer 主幹（或 --stage2-only 直接沿用凍結的 V8a 出貨大腦），
     選模並 int8 量化成精確凍結出貨權重。
   - Stage 1.5（V9.0 零神經參數連續校準）：在凍結 int8 出貨權重上，於全深度／全角色分桶 Cal 集
     （empty / 1-Anc / 3-Anc / short 4-12 / mid / dense / draft / noise / oov）擬合疊在 C0 之上的
     零初始化 float32 連續殘差校準（C1 三計數 vs C2 加上現成未觀察機率總量 M_0，自動擇優）。
   - Stage 2A（V9.1 Salience Rank Residual Head，FP16 ~64 KiB）：凍結主幹、eval FP32（allow_tf32=False），
     以 normalized h_global (sec_h[5]) 與候選 embedding 做低秩雙線性殘差，嚴格在推論同源的 scores 空間
     （抽樣 alpha ∈ {0.05, 0.08, 0.24, 0.38}）做 Salience-Weighted Listwise 訓練，絕不汙染 probs/logits。
   - Stage 2B（V9.2 選配 Rank-32 Directed Pair Compatibility Head，FP16 ~96 KiB，預設關閉、--train-pair 開啟）：
     以凍結 int8 出貨權重為精確靜態 FP32 Teacher，蒸餾 clip(l^Q_j(X+i) - l^Q_j(X), -3, 3)，
     i=50% GT + 50% 合法 Top-48，j=合法工作區 Top-96 ∪ 剩餘 GT（--pair-raw-top96 對照 E6a）。
3. 即時監控（data/v9_train_live/<run_id>/）：
   除 V8a 原有 status.json / metrics.jsonl / samples.jsonl / epochs.jsonl 外，另寫
   stage2_metrics.jsonl（Stage 2A/2B 指標）與 rank_samples.jsonl（Top-15 排序前後對照），
   供 scripts/v9_train_monitor.py（預設 http://127.0.0.1:8799/）即時繪圖。

用法：
  python scripts/train_tag_completer_v9.py                                       # 完整 V9（Stage 1 + Cal + Stage 2A）
  python scripts/train_tag_completer_v9.py --stage2-only --base-model web/tag_completer.npz  # 20 分鐘快訓 Stage 2（凍結 V8a）
  python scripts/train_tag_completer_v9.py --train-pair                          # 連同 Stage 2B Pair Head 一起訓
  python scripts/train_tag_completer_v9.py --dry-run-steps 15                    # 一分鐘試跑全管線（含監控與匯出）
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
import traceback
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = ROOT / "scripts"
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(SCRIPTS_DIR))

import tag_completer as tc  # noqa: E402
import train_tag_completer as v5  # noqa: E402
import train_tag_completer_v8 as v8  # noqa: E402

VERSION = 7
DEFAULT_OUT = ROOT / "data" / "v9_models" / "tag_completer_v9.npz"
DEFAULT_DRY_OUT = ROOT / "data" / "v9_models" / "tag_completer_v9_dryrun.npz"
DEFAULT_LIVE_DIR = ROOT / "data" / "v9_train_live"
WEB_NPZ = ROOT / "web" / "tag_completer.npz"
LEX_PATH = ROOT / "web" / "lexicon.json"

# 與 tag_completer.py _MODE_ALPHA 完全對齊的訓練抽樣表
MODE_ALPHAS = (0.08, 0.24, 0.38)
EMPTY_ALPHA = 0.05

# 低資訊裝飾碎詞（對齊 v8_eval.FROZEN_PASSIVE_EXCLUDE，再補高頻泛動詞；Salience 權重 0.65）
SALIENCE_FILLER = frozenset({
    "1girl", "2girls", "3girls", "multiple girls", "1boy", "2boys", "multiple boys", "solo", "solo focus",
    "looking at viewer", "looking back", "looking away", "looking to the side", "looking down", "looking up",
    "smile", "open mouth", "closed mouth", "blush", "parted lips", "grin", "light smile", "closed eyes", "one eye closed",
    "simple background", "white background", "grey background", "black background", "gradient background",
    "upper body", "portrait", "cowboy shot", "full body", "from side", "from behind",
    "long hair", "short hair", "medium hair", "very long hair", "bangs", "blunt bangs",
    "blonde hair", "brown hair", "black hair", "blue hair", "white hair", "silver hair", "pink hair", "red hair",
    "blue eyes", "red eyes", "green eyes", "brown eyes", "yellow eyes", "purple eyes",
    "breasts", "large breasts", "medium breasts", "small breasts", "huge breasts",
    "cleavage", "thighhighs", "bare shoulders", "collarbone", "navel", "midriff", "barefoot",
    "standing", "sitting", "outdoors", "indoors", "holding",
})

# 非視覺元資訊／畫質詞與邊框詞（Stage 2A 排除在工作區外，絕不佔用排序頭容量）
NON_VISUAL_BORDER_TAGS = frozenset({
    "white border", "black border", "grey border", "outside border", "border", "letterboxed",
    "pillarboxed", "borderless panels", "faux traditional media", "out-of-frame censoring",
})


class V9LiveLog(v8.LiveLog):
    """擴充 V8 LiveLog：多支援 stage2_metrics.jsonl 與 rank_samples.jsonl。
    keep=True 時（Stage 1 結束接續 Stage 1.5/2A/2B）保留既有的 status.json、metrics.jsonl、
    samples.jsonl 與 epochs.jsonl，只清空 stage2_metrics.jsonl 與 rank_samples.jsonl。
    """

    JSONL = ("metrics.jsonl", "samples.jsonl", "epochs.jsonl", "stage2_metrics.jsonl", "rank_samples.jsonl")

    def __init__(self, live_dir: Path | None, run_id: str, *, keep: bool = False):
        prev_status = None
        if keep and live_dir is not None:
            st_path = Path(live_dir) / run_id / "status.json"
            if st_path.is_file():
                try:
                    prev_status = json.loads(st_path.read_bytes().decode("utf-8"))
                except (OSError, ValueError):
                    prev_status = None
        self._keep_stage1 = keep
        self.run_id = run_id
        self.status = dict(prev_status) if prev_status else {"run_id": run_id, "state": "loading", "started_at": time.time()}
        self.status["run_id"] = run_id
        self.enabled = live_dir is not None
        self._fh = {}
        self._n_fail = 0
        if not self.enabled:
            return
        self.dir = Path(live_dir) / run_id
        self._guard("開檔", self._open_files, keep)
        self.enabled = bool(self._fh)
        if self.enabled:
            self._guard("latest.txt", v8._atomic_write_text, Path(live_dir) / "latest.txt", run_id)
        self.update()

    def _open_files(self, keep: bool) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        if keep:
            to_clear = ("stage2_metrics.jsonl", "rank_samples.jsonl")
        else:
            to_clear = self.JSONL + ("status.json",)
        for name in to_clear:
            (self.dir / name).unlink(missing_ok=True)
        for name in self.JSONL:
            self._fh[name] = open(self.dir / name, "a", encoding="utf-8", newline="\n")


def build_salience_weights(mochi_tags: list[str], lex_by_tag: dict[str, dict[str, Any]], raw_prior: np.ndarray) -> np.ndarray:
    """Train-only Salience 權重（V9.2b 乾淨版，排除畫質/邊框汙染，不用無上限 IDF）：
    - quality/boost（highres/absurdres…）與邊框詞：0.00（完全排除出 Stage 2A 監督工作區）
    - Place / 具體服裝（prior < 0.15）/ 主動作（sex_act, activity, grp=sex）：1.40
    - 次要核心視覺（光影/天氣/鏡頭/動作，排除高頻泛詞）：1.15
    - 低資訊裝飾碎詞：0.65；其餘超高頻泛詞（prior >= 0.15）：0.85
    - 一般視覺內容：1.00
    """
    V = len(mochi_tags)
    w = np.ones(V, dtype=np.float32)
    for i, t in enumerate(mochi_tags):
        nt = tc._norm(t)
        it = lex_by_tag.get(t) or lex_by_tag.get(nt)
        sec = (it.get("section") or "") if it else ""
        grp = (it.get("group") or "") if it else ""
        mtx = (it.get("mutex") or "") if it else ""
        layer = (it.get("layer") or "normal") if it else "normal"
        if (sec == "quality" and grp == "boost") or nt in NON_VISUAL_BORDER_TAGS:
            w[i] = 0.0
            continue
        if nt in SALIENCE_FILLER:
            w[i] = 0.65
            continue
        if not it:
            continue
        is_sex_main = sec == "pose" and (mtx in ("sex_act", "activity") or grp == "sex")
        is_garment = sec == "clothing" and (layer == "garment" or mtx in ("onepiece", "top", "bottom", "swimsuit", "costume", "uniform", "dress"))
        if (sec == "env" and grp == "place") or is_sex_main or (is_garment and raw_prior[i] < 0.15):
            w[i] = 1.40
        elif (
            (sec == "env" and grp in ("light", "weather", "sky", "time", "effect", "furniture"))
            or (sec == "pose" and raw_prior[i] < 0.12 and (grp in ("camera", "angle", "flash", "tease", "action") or mtx in ("clothes_action", "body_pose", "camera")))
        ):
            w[i] = 1.15
        elif raw_prior[i] >= 0.15:
            w[i] = 0.85
    return w


def build_skeleton_mask(mochi_tags: list[str], lex_by_tag: dict[str, dict[str, Any]]) -> np.ndarray:
    """標記場景／服裝／主動作骨架詞（用於 Stage 2A 監控與 Pair i 採樣優先權）。"""
    V = len(mochi_tags)
    mask = np.zeros(V, dtype=np.bool_)
    for i, t in enumerate(mochi_tags):
        it = lex_by_tag.get(t) or lex_by_tag.get(tc._norm(t))
        if not it:
            continue
        sec = it.get("section") or ""
        grp = it.get("group") or ""
        mtx = it.get("mutex") or ""
        layer = it.get("layer") or "normal"
        if (
            (sec == "env" and grp == "place")
            or (sec == "clothing" and (layer == "garment" or mtx in ("onepiece", "top", "bottom", "swimsuit", "costume", "uniform", "dress")))
            or (sec == "pose" and (mtx in ("sex_act", "activity", "body_pose", "clothes_action") or grp in ("activity", "sex", "flash")))
        ):
            mask[i] = True
    return mask


def classify_replay_draft(orig_tags, draft_tags, lex_by_tag: dict[str, dict[str, Any]]) -> str:
    """Opus T2 凍結規則（開訓前寫死）：依 lexicon 互斥與地點衝突分類 replay 草稿。
    - 'diverged'  : 草稿出現與原圖衝突的地點或同 mutex 互斥骨架（絕不拿原圖完整 GT 做 BCE 監督）
    - 'noisy'     : 無場景轉向，但有 >=30% 額外非原圖詞
    - 'compatible': 與原圖高度相容
    """
    orig_set = {tc._norm(t) for t in orig_tags}
    orig_places = {t for t in orig_set if (lex_by_tag.get(t) or {}).get("group") == "place"}
    orig_mutex: dict[str, set[str]] = {}
    for t in orig_set:
        mx = (lex_by_tag.get(t) or {}).get("mutex") or ""
        if mx in ("place", "in_out", "time", "sex_act", "onepiece"):
            orig_mutex.setdefault(mx, set()).add(t)

    draft_set = {tc._norm(t) for t in draft_tags}
    draft_places = {t for t in draft_set if (lex_by_tag.get(t) or {}).get("group") == "place"}
    if orig_places and draft_places and orig_places.isdisjoint(draft_places):
        return "diverged"
    for t in draft_set:
        if t in orig_set:
            continue
        mx = (lex_by_tag.get(t) or {}).get("mutex") or ""
        if mx in orig_mutex and t not in orig_mutex[mx]:
            return "diverged"
    if not draft_set:
        return "compatible"
    off_ratio = len(draft_set - orig_set) / len(draft_set)
    return "noisy" if off_ratio >= 0.30 else "compatible"


def load_frozen_backbone_torch(npz_path: Path, torch, device):
    """Opus Catch #5：直接呼叫 tag_completer._load_model() 讀取已量化並去量化後的精確出貨權重，
    建立凍結 FP32 PyTorch 模型（exact population LayerNorm eps=1e-5、gate clamp ±20 SwiGLU、shared emb）。
    """
    import torch.nn as nn
    import torch.nn.functional as F

    m = tc._load_model(npz_path)
    if m is None:
        raise RuntimeError(f"無法用 tag_completer._load_model 載入：{npz_path}")
    ver = int(m.get("version", 1))
    if ver < 6:
        raise ValueError(f"V9 Stage 2 需要 version >= 6 的基底模型，但 {npz_path} 是 version={ver}")

    V = len(m["tags"])
    O = len(m.get("oov_tags") or ())
    D = int(m["emb"].shape[1])
    H = int(m["heads"])
    ffn = int(m["ffn"])
    n_layers = len(m["layers"])
    pad_id = V + O

    tag_sec_np = m["tag_sec"].astype(np.int64)
    oov_sec_np = m["oov_sec"].astype(np.int64) if O > 0 else np.zeros(0, dtype=np.int64)
    sec_idx_list = [torch.from_numpy(m["sec_indices"][s].astype(np.int64)).to(device) for s in range(6)]

    class ExactNumpyBlock(nn.Module):
        def __init__(self, ln1_w, ln1_b, qkv_wT, proj_wT, ln2_w, ln2_b, w12_wT, w3_wT):
            super().__init__()
            self.heads = H
            self.hd = D // H
            self.inv_sqrt_hd = 1.0 / math.sqrt(self.hd)
            self.ffn = ffn
            self.register_buffer("ln1_w", torch.from_numpy(ln1_w.copy()))
            self.register_buffer("ln1_b", torch.from_numpy(ln1_b.copy()))
            self.register_buffer("qkv_wT", torch.from_numpy(np.ascontiguousarray(qkv_wT)))
            self.register_buffer("proj_wT", torch.from_numpy(np.ascontiguousarray(proj_wT)))
            self.register_buffer("ln2_w", torch.from_numpy(ln2_w.copy()))
            self.register_buffer("ln2_b", torch.from_numpy(ln2_b.copy()))
            self.register_buffer("w12_wT", torch.from_numpy(np.ascontiguousarray(w12_wT)))
            self.register_buffer("w3_wT", torch.from_numpy(np.ascontiguousarray(w3_wT)))

        @staticmethod
        def _ln(x, w, b):
            mean = x.mean(dim=-1, keepdim=True)
            var = ((x - mean) ** 2).mean(dim=-1, keepdim=True)
            return (x - mean) / torch.sqrt(var + 1e-5) * w + b

        def forward(self, x, key_ok, q_only: int = 0):
            B, S, _D = x.shape
            h = self._ln(x, self.ln1_w, self.ln1_b)
            qkv = torch.matmul(h, self.qkv_wT).view(B, S, 3, self.heads, self.hd)
            if 0 < q_only < S:
                q = qkv[:, :q_only, 0].transpose(1, 2)
                x_res = x[:, :q_only, :]
                S_out = q_only
            else:
                q = qkv[:, :, 0].transpose(1, 2)
                x_res = x
                S_out = S
            k = qkv[:, :, 1].transpose(1, 2)
            v = qkv[:, :, 2].transpose(1, 2)
            att = torch.matmul(q, k.transpose(-2, -1)) * self.inv_sqrt_hd
            att = att.masked_fill(~key_ok, float("-inf"))
            w = torch.softmax(att, dim=-1)
            out = torch.matmul(w, v).transpose(1, 2).contiguous().view(B, S_out, _D)
            x_out = x_res + torch.matmul(out, self.proj_wT)

            h2 = self._ln(x_out, self.ln2_w, self.ln2_b)
            gu = torch.matmul(h2, self.w12_wT)
            gate = gu[:, :, : self.ffn]
            up = gu[:, :, self.ffn :]
            s = gate / (1.0 + torch.exp(-gate.clamp(-20.0, 20.0)))
            return x_out + torch.matmul(s * up, self.w3_wT)

    class FrozenBackboneV9(nn.Module):
        def __init__(self):
            super().__init__()
            self.vocab_size = V
            self.oov_size = O
            self.dim = D
            self.pad_id = pad_id
            emb_full = np.zeros((pad_id + 1, D), dtype=np.float32)
            emb_full[:V] = m["emb"]
            if O > 0:
                emb_full[V : V + O] = m["oov_emb"]
            self.register_buffer("emb", torch.from_numpy(emb_full))
            self.register_buffer("query_embs", torch.from_numpy(m["query_embs"].copy()))
            self.register_buffer("rating_emb", torch.from_numpy(m["rating_emb"].copy()))
            self.register_buffer("heat_flag_emb", torch.from_numpy(m["heat_flag_emb"].copy()))
            self.register_buffer("heat_cap_emb", torch.from_numpy(m["heat_cap_emb"].copy()))
            self.register_buffer("era_emb", torch.from_numpy(m["era_emb"].copy()))
            self.register_buffer("qual_emb", torch.from_numpy(m["qual_emb"].copy()))
            self.register_buffer("q_cond_gate", torch.from_numpy(m["q_cond_gate"].copy()))
            sec_pad = np.zeros((7, D), dtype=np.float32)
            sec_pad[: len(m["sec_emb"])] = m["sec_emb"]
            self.register_buffer("sec_emb", torch.from_numpy(sec_pad))
            role_pad = np.zeros((3, D), dtype=np.float32)
            role_pad[: len(m["role_emb"])] = m["role_emb"]
            self.register_buffer("role_emb", torch.from_numpy(role_pad))
            self.register_buffer("out_ln_w", torch.from_numpy(m["out_ln_w"].copy()))
            self.register_buffer("out_ln_b", torch.from_numpy(m["out_ln_b"].copy()))
            self.register_buffer("out_bias", torch.from_numpy(m["out_bias"].copy()))
            self.register_buffer("tag_sec_pad", torch.from_numpy(np.concatenate([tag_sec_np, oov_sec_np, np.array([6], dtype=np.int64)])))
            self.blocks = nn.ModuleList([ExactNumpyBlock(*layer) for layer in m["layers"]])
            # C0 校準表（方便在 GPU 上算與 NumPy 100% 一致的 C0 logits）
            self.has_c0 = "cal_scale_sparse" in m and "cal_scale_dense" in m
            if self.has_c0:
                self.register_buffer("cal_s_sp", torch.from_numpy(m["cal_scale_sparse"].copy()))
                self.register_buffer("cal_b_sp", torch.from_numpy(m["cal_bias_sparse"].copy()))
                mid_s = m.get("cal_scale_mid", 0.5 * (m["cal_scale_sparse"] + m["cal_scale_dense"]))
                mid_b = m.get("cal_bias_mid", 0.5 * (m["cal_bias_sparse"] + m["cal_bias_dense"]))
                self.register_buffer("cal_s_md", torch.from_numpy(mid_s.copy()))
                self.register_buffer("cal_b_md", torch.from_numpy(mid_b.copy()))
                self.register_buffer("cal_s_dn", torch.from_numpy(m["cal_scale_dense"].copy()))
                self.register_buffer("cal_b_dn", torch.from_numpy(m["cal_bias_dense"].copy()))

        def forward_raw_and_h(self, obs_pad, ratings, heat_flags, heat_caps, eras, quals=None, roles=None):
            """回傳 (raw_logits (B, V) float32, h_norm (B, D) float32 = sec_h[5] = _ln(q_global))。"""
            B = obs_pad.shape[0]
            valid = obs_pad != self.pad_id
            if roles is None:
                roles = torch.where(valid, torch.zeros_like(obs_pad), torch.full_like(obs_pad, 2))
            if quals is None:
                quals = torch.full((B,), v8.UNK_QUAL, dtype=torch.long, device=obs_pad.device)
            tok_e = self.emb[obs_pad] + self.sec_emb[self.tag_sec_pad[obs_pad]] + self.role_emb[roles]
            g = self.q_cond_gate
            hf = torch.matmul(heat_flags.float(), self.heat_flag_emb)
            cond = (
                self.rating_emb[ratings][:, None, :] * g[None, :, 0:1]
                + hf[:, None, :] * g[None, :, 1:2]
                + self.heat_cap_emb[heat_caps][:, None, :] * g[None, :, 2:3]
                + self.era_emb[eras][:, None, :] * g[None, :, 3:4]
                + self.qual_emb[quals][:, None, :] * g[None, :, 4:5]
            )
            x = torch.cat([self.query_embs[None, :, :].expand(B, 6, -1) + cond, tok_e], dim=1)
            key_ok = torch.cat([torch.ones((B, 6), dtype=torch.bool, device=obs_pad.device), valid], dim=1)[:, None, None, :]
            last_i = len(self.blocks) - 1
            for li, blk in enumerate(self.blocks):
                x = blk(x, key_ok, q_only=6 if li == last_i else 0)
            q_global = x[:, 0, :]
            sec_h = [ExactNumpyBlock._ln(q_global + x[:, s + 1, :], self.out_ln_w, self.out_ln_b) for s in range(5)]
            h_norm = ExactNumpyBlock._ln(q_global, self.out_ln_w, self.out_ln_b)
            sec_h.append(h_norm)
            logits = self.out_bias[None, :].expand(B, -1).clone()
            E_w = self.emb[: self.vocab_size]
            for s in range(6):
                s_idx = sec_idx_list[s]
                if s_idx.numel():
                    logits[:, s_idx] = logits[:, s_idx] + F.linear(sec_h[s], E_w[s_idx])
            return logits, h_norm

        def apply_c0(self, raw_logits, n_tok_t):
            """在 GPU 上對每個樣本套用與 tag_completer._cal_weights_3tier 完全一致的 C0 三檔校準。"""
            if not self.has_c0:
                return raw_logits
            n = n_tok_t.float()
            ws = torch.where(n <= 3.0, torch.ones_like(n), torch.where(n <= 9.5, 1.0 - (n - 3.0) / 6.5, torch.zeros_like(n)))
            wm = torch.where(
                n <= 3.0,
                torch.zeros_like(n),
                torch.where(n <= 9.5, (n - 3.0) / 6.5, torch.where(n < 18.0, 1.0 - (n - 9.5) / 8.5, torch.zeros_like(n))),
            )
            wd = torch.where(n < 18.0, torch.where(n <= 9.5, torch.zeros_like(n), (n - 9.5) / 8.5), torch.ones_like(n))
            cs = ws[:, None] * self.cal_s_sp[None, :] + wm[:, None] * self.cal_s_md[None, :] + wd[:, None] * self.cal_s_dn[None, :]
            cb = ws[:, None] * self.cal_b_sp[None, :] + wm[:, None] * self.cal_b_md[None, :] + wd[:, None] * self.cal_b_dn[None, :]
            return raw_logits * cs + cb

    mod = FrozenBackboneV9().to(device).eval()
    for p in mod.parameters():
        p.requires_grad_(False)
    return mod, m


def verify_teacher_parity(frozen_mod, m_np: dict[str, Any], torch, device) -> float:
    """驗證 GPU 凍結 FP32 Teacher 與 NumPy tag_completer._forward_v4 數值等價（目標 < 1e-4）。"""
    V = len(m_np["tags"])
    rng = np.random.default_rng(2029)
    max_err = 0.0
    with torch.no_grad():
        for n_anc, n_dr in ((0, 0), (3, 0), (3, 12), (5, 25)):
            n_tot = n_anc + n_dr
            ids = rng.choice(V, size=n_tot, replace=False).tolist() if n_tot else []
            z_np = tc._forward_v4(m_np, ids, (1 << 2, 3), 2, 0, n_anc, 4, None)
            S = max(1, n_tot)
            obs = np.full((1, S), frozen_mod.pad_id, dtype=np.int64)
            roles = np.full((1, S), 2, dtype=np.int64)
            if n_tot:
                obs[0, :n_tot] = ids
                roles[0, :n_anc] = 0
                roles[0, n_anc:n_tot] = 1
            hf = np.zeros((1, 4), dtype=np.float32)
            hf[0, 2] = 1.0
            raw_t, _h = frozen_mod.forward_raw_and_h(
                torch.from_numpy(obs).to(device),
                torch.tensor([2], dtype=torch.long, device=device),
                torch.from_numpy(hf).to(device),
                torch.tensor([3], dtype=torch.long, device=device),
                torch.tensor([0], dtype=torch.long, device=device),
                torch.tensor([4], dtype=torch.long, device=device),
                torch.from_numpy(roles).to(device),
            )
            z_gpu = frozen_mod.apply_c0(raw_t, torch.tensor([n_tot], device=device))[0].cpu().numpy()
            max_err = max(max_err, float(np.abs(z_gpu - z_np).max()))
    return max_err


def build_depth_bucket_cal_samples(
    rows: np.ndarray,
    all_offs: np.ndarray,
    all_tags: np.ndarray,
    all_oov_offs: np.ndarray,
    all_oov_tags: np.ndarray,
    all_ratings: np.ndarray,
    has_flag: np.ndarray,
    max_heat: np.ndarray,
    all_eras: np.ndarray,
    V: int,
    O: int,
    pad_id: int,
    seed: int = 9001,
    max_per_bucket: int = 1200,
) -> dict[str, Any]:
    """建立覆蓋 9 個真實使用分桶的 Cal 樣本集（Opus T1 要求含 short 4-12、empty、draft、noise、oov）。"""
    rng = np.random.default_rng(seed)
    n_src = len(rows)
    buckets = ("empty", "anc1", "anc3", "short", "mid", "dense", "draft", "noise", "oov")
    obs_list, role_list, n_anc_l, n_dr_l, n_oov_l, bkt_l = [], [], [], [], [], []
    r_l, hf_l, hc_l, era_l, row_idx_l = [], [], [], [], []

    for bi, bname in enumerate(buckets):
        take = min(max_per_bucket, n_src)
        pick = rng.choice(n_src, size=take, replace=False)
        for pi in pick:
            ri = int(rows[pi])
            t = all_tags[all_offs[ri] : all_offs[ri + 1]]
            L = len(t)
            if L < 5:
                continue
            ov = all_oov_tags[all_oov_offs[ri] : all_oov_offs[ri + 1]] if O > 0 else np.zeros(0, dtype=np.int32)
            perm = rng.permutation(L)
            oov_ids: list[int] = []
            if bname == "empty":
                anc, dr = [], []
            elif bname == "anc1":
                anc, dr = t[perm[:1]].tolist(), []
            elif bname == "anc3":
                k = min(3, L - 1)
                anc, dr = t[perm[:k]].tolist(), []
            elif bname == "short":
                k = int(rng.integers(4, min(13, L)))
                ka = min(3, k)
                anc, dr = t[perm[:ka]].tolist(), t[perm[ka:k]].tolist()
            elif bname == "mid":
                k = min(L - 1, int(rng.integers(13, max(14, min(21, L)))))
                ka = min(3, k)
                anc, dr = t[perm[:ka]].tolist(), t[perm[ka:k]].tolist()
            elif bname == "dense":
                k = min(L - 1, int(rng.integers(21, max(22, min(40, L)))))
                ka = min(5, k)
                anc, dr = t[perm[:ka]].tolist(), t[perm[ka:k]].tolist()
            elif bname == "draft":
                k = min(L - 1, int(rng.integers(max(6, L // 2), max(7, L))))
                ka = min(3, k)
                anc, dr = t[perm[:ka]].tolist(), t[perm[ka:k]].tolist()
            elif bname == "noise":
                k = min(L - 1, int(rng.integers(8, max(9, min(32, L)))))
                ka = min(3, k)
                anc = t[perm[:ka]].tolist()
                dr = t[perm[ka:k]].tolist()
                if dr:
                    n_cor = max(1, len(dr) // 4)
                    for ci in rng.choice(len(dr), size=n_cor, replace=False):
                        dr[int(ci)] = int(rng.integers(0, V))
            elif bname == "oov":
                if len(ov) == 0:
                    continue
                k = min(3, L - 1)
                anc, dr = t[perm[:k]].tolist(), []
                oov_ids = [V + int(x) for x in ov[: min(8, len(ov))]]
            else:
                continue

            lex_ids = (anc + dr)[:80]
            n_lex = len(lex_ids)
            n_anc_eff = min(len(anc), n_lex)
            n_dr_eff = n_lex - n_anc_eff
            cap_oov = min(8, max(0, 80 - n_lex))
            oov_use = oov_ids[:cap_oov]
            seq = lex_ids + oov_use
            rl = [0] * n_anc_eff + [1] * n_dr_eff + [0] * len(oov_use)
            obs_list.append(seq)
            role_list.append(rl)
            n_anc_l.append(n_anc_eff)
            n_dr_l.append(n_dr_eff)
            n_oov_l.append(len(oov_use))
            bkt_l.append(bi)
            row_idx_l.append(ri)

            # 混合條件（exact / cap / UNK）
            R_i = int(all_ratings[ri])
            mh_i = int(max_heat[ri])
            u = rng.random()
            if u < 0.30:
                r_in = v8.UNK_RATING
            elif u < 0.65:
                r_in = R_i
            else:
                cap_c = int(rng.integers(max(R_i, 1), 4))
                r_in = v8.UNK_RATING + cap_c
            hf_in = (has_flag[ri] & (rng.random(4) >= 0.35)).astype(np.float32)
            if mh_i >= 4 or rng.random() < 0.35:
                hc_in = v8.UNK_HEAT_CAP
            else:
                hc_in = int(rng.integers(mh_i, 4))
            r_l.append(r_in)
            hf_l.append(hf_in)
            hc_l.append(hc_in)
            era_l.append(int(all_eras[ri]) if rng.random() < 0.5 else 0)

    N = len(obs_list)
    max_s = max(1, max((len(s) for s in obs_list), default=1))
    obs_pad = np.full((N, max_s), pad_id, dtype=np.int64)
    role_pad = np.full((N, max_s), 2, dtype=np.int64)
    for i, (sq, rl) in enumerate(zip(obs_list, role_list)):
        if sq:
            obs_pad[i, : len(sq)] = sq
            role_pad[i, : len(rl)] = rl
    return {
        "n": N,
        "buckets": buckets,
        "obs_pad": obs_pad,
        "role_pad": role_pad,
        "n_anc": np.asarray(n_anc_l, dtype=np.int64),
        "n_draft": np.asarray(n_dr_l, dtype=np.int64),
        "n_oov": np.asarray(n_oov_l, dtype=np.int64),
        "bucket": np.asarray(bkt_l, dtype=np.int64),
        "row_idx": np.asarray(row_idx_l, dtype=np.int64),
        "R_in": np.asarray(r_l, dtype=np.int64),
        "hf_in": np.asarray(hf_l, dtype=np.float32),
        "hc_in": np.asarray(hc_l, dtype=np.int64),
        "era_in": np.asarray(era_l, dtype=np.int64),
    }


def fit_continuous_calibration(
    frozen_mod,
    cal_data: dict[str, Any],
    all_offs: np.ndarray,
    all_tags: np.ndarray,
    group_of_tag: np.ndarray,
    V: int,
    torch,
    device,
    cal_mode_arg: str = "auto",
) -> dict[str, Any]:
    """V9.0 零神經參數連續校準（Opus Catch #2 & #3）：
    - 疊在 C0 之上，零初始化（W_a = W_b = 0 時與 V8a/C0 逐位元相同）
    - 同時評比 C0 vs C1 (4特) vs C2 (+M_0 5特) 於 25% 留出 Cal-val，覆蓋全 9 分桶！
    """
    import torch.nn.functional as F

    N = cal_data["n"]
    obs_pad = cal_data["obs_pad"]
    role_pad = cal_data["role_pad"]
    n_tok = cal_data["n_anc"] + cal_data["n_draft"] + cal_data["n_oov"]
    group_t = torch.from_numpy(group_of_tag.astype(np.int64)).to(device)

    # 1. 前向算精確 C0 logits（float32，無 TF32）並算 M_0（扣掉 obs < V，float64 累加）
    z_c0_list = []
    m0_arr = np.zeros(N, dtype=np.float64)
    bs = 512
    with torch.no_grad():
        for s in range(0, N, bs):
            e = min(N, s + bs)
            raw_t, _h = frozen_mod.forward_raw_and_h(
                torch.from_numpy(obs_pad[s:e]).to(device),
                torch.from_numpy(cal_data["R_in"][s:e]).to(device),
                torch.from_numpy(cal_data["hf_in"][s:e]).to(device),
                torch.from_numpy(cal_data["hc_in"][s:e]).to(device),
                torch.from_numpy(cal_data["era_in"][s:e]).to(device),
                roles=torch.from_numpy(role_pad[s:e]).to(device),
            )
            zc0 = frozen_mod.apply_c0(raw_t, torch.from_numpy(n_tok[s:e]).to(device))
            # M_0：C0 後、扣掉 obs < V，float64 精確加總
            p0 = torch.sigmoid(zc0.clamp(-20.0, 20.0)).double()
            o_sub = obs_pad[s:e]
            om_b = torch.zeros((e - s, V), dtype=torch.bool, device=device)
            rr, cc = np.nonzero(o_sub < V)
            if len(rr):
                om_b[torch.from_numpy(rr).to(device), torch.from_numpy(o_sub[rr, cc]).to(device)] = True
            m0_arr[s:e] = (p0 * (~om_b).double()).sum(dim=1).cpu().numpy()
            z_c0_list.append(zc0.cpu())
    z_c0_cpu = torch.cat(z_c0_list, dim=0)  # (N, V) float32 on CPU

    # 建 ground truth 與 unobserved mask（CPU bool）
    y_cpu = np.zeros((N, V), dtype=np.bool_)
    v_cpu = np.ones((N, V), dtype=np.bool_)
    for i in range(N):
        ri = int(cal_data["row_idx"][i])
        gt = all_tags[all_offs[ri] : all_offs[ri + 1]]
        y_cpu[i, gt] = True
        obs_row = obs_pad[i]
        lex_obs = obs_row[obs_row < V]
        if len(lex_obs):
            y_cpu[i, lex_obs] = False
            v_cpu[i, lex_obs] = False

    # 75% fit / 25% held-out Cal-val（各桶分層切分）
    rng = np.random.default_rng(9099)
    fit_mask = np.zeros(N, dtype=np.bool_)
    for bi in range(len(cal_data["buckets"])):
        idxs = np.flatnonzero(cal_data["bucket"] == bi)
        if len(idxs):
            rng.shuffle(idxs)
            cut = max(1, int(0.75 * len(idxs)))
            fit_mask[idxs[:cut]] = True
    fit_idx = np.flatnonzero(fit_mask)
    val_idx = np.flatnonzero(~fit_mask)

    feats_c1 = np.stack(
        [
            np.ones(N, dtype=np.float32),
            np.log1p(cal_data["n_anc"].astype(np.float32)),
            np.log1p(cal_data["n_draft"].astype(np.float32)),
            np.log1p(cal_data["n_oov"].astype(np.float32)),
        ],
        axis=1,
    )
    feats_c2 = np.concatenate([feats_c1, np.log1p(np.maximum(0.0, m0_arr)).astype(np.float32)[:, None]], axis=1)

    def eval_mode(wa_np: np.ndarray, wb_np: np.ndarray, feats_np: np.ndarray, idxs: np.ndarray) -> dict[str, Any]:
        wa_t = torch.from_numpy(wa_np).to(device)
        wb_t = torch.from_numpy(wb_np).to(device)
        nlls = np.zeros(len(idxs), dtype=np.float64)
        pred_m = np.zeros(len(idxs), dtype=np.float64)
        true_m = np.zeros(len(idxs), dtype=np.float64)
        with torch.no_grad():
            for s in range(0, len(idxs), 512):
                ii = idxs[s : s + 512]
                zc = z_c0_cpu[ii].to(device)
                sf = torch.from_numpy(feats_np[ii]).to(device)
                sc_g = torch.exp((sf @ wa_t.T).clamp(-0.6, 0.6))  # (b, 36)
                bi_g = sf @ wb_t.T  # (b, 36)
                z_out = zc * sc_g[:, group_t] + bi_g[:, group_t]
                yt = torch.from_numpy(y_cpu[ii]).to(device).float()
                vt = torch.from_numpy(v_cpu[ii]).to(device).float()
                bce = F.binary_cross_entropy_with_logits(z_out, yt, reduction="none") * vt
                nlls[s : s + len(ii)] = bce.sum(dim=1).cpu().numpy()
                p = torch.sigmoid(z_out.clamp(-20.0, 20.0)) * vt
                pred_m[s : s + len(ii)] = p.sum(dim=1).cpu().numpy()
                true_m[s : s + len(ii)] = yt.sum(dim=1).cpu().numpy()
        by_bkt = {}
        b_arr = cal_data["bucket"][idxs]
        for bi, bn in enumerate(cal_data["buckets"]):
            m_b = b_arr == bi
            if not m_b.any():
                continue
            tm = float(true_m[m_b].sum())
            by_bkt[bn] = {
                "n": int(m_b.sum()),
                "nll": round(float(nlls[m_b].mean()), 3),
                "mass": round(float(pred_m[m_b].sum() / max(1e-6, tm)), 4),
            }
        tot_tm = float(true_m.sum())
        return {
            "overall_nll": round(float(nlls.mean()), 4),
            "overall_mass": round(float(pred_m.sum() / max(1e-6, tot_tm)), 4),
            "buckets": by_bkt,
        }

    def fit_linear(feats_np: np.ndarray, steps: int = 80) -> tuple[np.ndarray, np.ndarray]:
        F_dim = feats_np.shape[1]
        wa = torch.zeros((36, F_dim), dtype=torch.float32, device=device, requires_grad=True)
        wb = torch.zeros((36, F_dim), dtype=torch.float32, device=device, requires_grad=True)
        opt = torch.optim.Adam([wa, wb], lr=0.03)
        nf = len(fit_idx)
        for _ in range(steps):
            opt.zero_grad(set_to_none=True)
            for s in range(0, nf, 1024):
                ii = fit_idx[s : s + 1024]
                zc = z_c0_cpu[ii].to(device)
                sf = torch.from_numpy(feats_np[ii]).to(device)
                sc_g = torch.exp((sf @ wa.T).clamp(-0.6, 0.6))
                bi_g = sf @ wb.T
                z_out = zc * sc_g[:, group_t] + bi_g[:, group_t]
                yt = torch.from_numpy(y_cpu[ii]).to(device).float()
                vt = torch.from_numpy(v_cpu[ii]).to(device).float()
                bce = F.binary_cross_entropy_with_logits(z_out, yt, reduction="none") * vt
                (bce.sum(dim=1).sum() / float(nf)).backward()
            (0.015 * (wa.pow(2).sum() + wb.pow(2).sum())).backward()
            opt.step()
        return wa.detach().cpu().numpy().astype(np.float32), wb.detach().cpu().numpy().astype(np.float32)

    z0_wa = np.zeros((36, 4), dtype=np.float32)
    z0_wb = np.zeros((36, 4), dtype=np.float32)
    res_c0 = eval_mode(z0_wa, z0_wb, feats_c1, val_idx)
    c1_wa, c1_wb = fit_linear(feats_c1)
    res_c1 = eval_mode(c1_wa, c1_wb, feats_c1, val_idx)
    c2_wa, c2_wb = fit_linear(feats_c2)
    res_c2 = eval_mode(c2_wa, c2_wb, feats_c2, val_idx)

    candidates = {
        "c0": (res_c0, z0_wa, z0_wb),
        "c1": (res_c1, c1_wa, c1_wb),
        "c2": (res_c2, c2_wa, c2_wb),
    }

    def _max_bkt_reg(cand_res: dict[str, Any]) -> float:
        worst = 0.0
        for bn, b0 in res_c0["buckets"].items():
            bc = cand_res["buckets"].get(bn)
            if bc:
                worst = max(worst, float(bc["nll"]) - float(b0["nll"]))
        return worst

    if cal_mode_arg in candidates:
        chosen = cal_mode_arg
    else:
        # 嚴格擇優：C1/C2 必須整體 NLL 贏過 C0 至少 0.005 且任一分桶不可惡化超過 0.35 NLL，否則安全回退 C0
        chosen = "c0"
        best_nll = float(res_c0["overall_nll"])
        for ck in ("c1", "c2"):
            cres = candidates[ck][0]
            cnll = float(cres["overall_nll"])
            if cnll <= best_nll - 0.005 and _max_bkt_reg(cres) <= 0.35:
                chosen = ck
                best_nll = cnll
    _, best_wa, best_wb = candidates[chosen]

    return {
        "chosen": chosen,
        "wa": best_wa,
        "wb": best_wb,
        "comparison": {"c0": res_c0, "c1": res_c1, "c2": res_c2},
        "fit_n": int(len(fit_idx)),
        "val_n": int(len(val_idx)),
    }


def apply_v9_cont_cal_torch(zc0, obs_pad, n_anc_t, n_draft_t, n_oov_t, cal_mode: str, wa_t, wb_t, group_t, V: int, torch):
    """GPU 版 V9.0 連續殘差校準（與 tag_completer._v9_cont_cal_row 數學 100% 等價）。"""
    if cal_mode not in ("c1", "c2"):
        return zc0
    B = zc0.shape[0]
    ones = torch.ones((B,), dtype=torch.float32, device=zc0.device)
    parts = [ones, torch.log1p(n_anc_t.float()), torch.log1p(n_draft_t.float()), torch.log1p(n_oov_t.float())]
    if cal_mode == "c2" and wa_t.shape[1] >= 5:
        p0 = torch.sigmoid(zc0.clamp(-20.0, 20.0)).double()
        valid_lex = torch.ones((B, V), dtype=torch.bool, device=zc0.device)
        in_lex = obs_pad < V
        rr, cc = torch.nonzero(in_lex, as_tuple=True)
        if rr.numel():
            valid_lex[rr, obs_pad[rr, cc]] = False
        m0 = (p0 * valid_lex.double()).sum(dim=1).clamp(min=0.0).float()
        parts.append(torch.log1p(m0))
    sf = torch.stack(parts, dim=1)
    sc_g = torch.exp((sf @ wa_t.T).clamp(-0.6, 0.6))
    bi_g = sf @ wb_t.T
    return zc0 * sc_g[:, group_t] + bi_g[:, group_t]


def train_stage2a_salience_rank(
    frozen_mod,
    m_np: dict[str, Any],
    cal_res: dict[str, Any],
    train_rows: np.ndarray,
    all_offs: np.ndarray,
    all_tags: np.ndarray,
    all_oov_offs: np.ndarray,
    all_oov_tags: np.ndarray,
    all_ratings: np.ndarray,
    has_flag: np.ndarray,
    max_heat: np.ndarray,
    all_eras: np.ndarray,
    all_image_ids: np.ndarray,
    group_of_tag: np.ndarray,
    sal_w_np: np.ndarray,
    skel_mask_np: np.ndarray,
    tag_info_fn,
    args,
    live: V9LiveLog,
    torch,
    device,
) -> dict[str, Any]:
    """V9.1 Stage 2A：凍結主幹上訓練 FP16 Salience Rank Residual Head（嚴格對齊 scores 空間）。"""
    import torch.nn as nn
    import torch.nn.functional as F

    V = frozen_mod.vocab_size
    O = frozen_mod.oov_size
    D = frozen_mod.dim
    R = int(args.rank_dim)
    c_val = float(args.rank_c)
    pad_id = frozen_mod.pad_id

    class SalienceRankHead(nn.Module):
        def __init__(self):
            super().__init__()
            self.wg = nn.Parameter(torch.randn(D, R) * (0.02 / math.sqrt(D)))
            self.bg = nn.Parameter(torch.zeros(R))
            self.wv = nn.Parameter(torch.randn(D, R) * (0.02 / math.sqrt(D)))

        def forward(self, h_norm, E_cand):
            # h_norm: (B, D), E_cand: (B, K, D) -> delta: (B, K)
            g = torch.tanh(h_norm @ self.wg + self.bg)  # (B, R)
            v = torch.matmul(E_cand, self.wv)           # (B, K, R)
            dot = (v * g[:, None, :]).sum(dim=-1) / math.sqrt(float(R))
            return c_val * torch.tanh(dot)

    head = SalienceRankHead().to(device)
    opt = torch.optim.AdamW(head.parameters(), lr=args.rank_lr, weight_decay=1e-2)
    steps = min(args.rank_steps, args.dry_run_steps) if args.dry_run_steps > 0 else args.rank_steps
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=max(1, steps), eta_min=args.rank_lr * 0.1)

    sal_w_t = torch.from_numpy(sal_w_np).to(device)
    skel_t = torch.from_numpy(skel_mask_np).to(device)
    bounded_lp_t = torch.from_numpy(m_np["bounded_log_prior"].copy()).to(device)
    # 與 tag_completer.py 對齊：歷史時代（era >= 2）使用 0.45*log_prior + 0.55*era_log_prior 下界 log(0.0015)
    era_lp_np = m_np.get("era_log_prior")
    if era_lp_np is not None:
        n_eras = len(era_lp_np)
        lp_by_era_np = np.repeat(m_np["bounded_log_prior"][None, :], n_eras, axis=0).astype(np.float32)
        for ei in range(2, n_eras):
            lp_by_era_np[ei] = np.maximum(
                0.45 * m_np["log_prior"] + 0.55 * era_lp_np[ei],
                math.log(0.0015),
            ).astype(np.float32)
        lp_by_era_t = torch.from_numpy(lp_by_era_np).to(device)
    else:
        lp_by_era_t = None
    group_t = torch.from_numpy(group_of_tag.astype(np.int64)).to(device)
    cal_mode = cal_res["chosen"]
    wa_t = torch.from_numpy(cal_res["wa"]).to(device)
    wb_t = torch.from_numpy(cal_res["wb"]).to(device)
    E_vocab = frozen_mod.emb[:V]  # frozen (V, D)

    rng = np.random.default_rng(args.seed + 2100)
    bs = args.stage2_batch_size
    n_tr = len(train_rows)
    K_cand = 128

    t0 = time.monotonic()
    last_loss = 0.0
    last_skel_before = 0.0
    last_skel_after = 0.0
    log_every = max(1, min(20, steps // 10))
    sample_every = max(1, min(100, steps // 4))

    for step in range(1, steps + 1):
        pick = rng.choice(n_tr, size=bs, replace=False)
        rows = train_rows[pick]

        # 建真實混合觀察（1-5 Anc / 短手 4-12 / 中長草稿 13-30 / 隨機遮罩）
        obs_l, role_l = [], []
        n_anc_a = np.zeros(bs, dtype=np.int64)
        n_dr_a = np.zeros(bs, dtype=np.int64)
        n_oov_a = np.zeros(bs, dtype=np.int64)
        gt_mat = np.zeros((bs, V), dtype=np.bool_)
        obs_mat = np.zeros((bs, V), dtype=np.bool_)
        alpha_a = np.zeros(bs, dtype=np.float32)

        for i, ri in enumerate(rows):
            ri = int(ri)
            t = all_tags[all_offs[ri] : all_offs[ri + 1]]
            L = len(t)
            gt_mat[i, t] = True
            perm = rng.permutation(L)
            u = rng.random()
            if u < 0.08:
                ka, kd = 0, 0
                alpha_a[i] = EMPTY_ALPHA
            elif u < 0.45:
                ka = min(L - 1, int(rng.integers(1, 6)))
                kd = 0
                alpha_a[i] = float(MODE_ALPHAS[int(rng.integers(0, 3))])
            elif u < 0.75:
                k = min(L - 1, int(rng.integers(4, min(13, max(5, L)))))
                ka = min(3, k)
                kd = k - ka
                alpha_a[i] = float(MODE_ALPHAS[int(rng.integers(0, 3))])
            else:
                k = min(L - 1, int(rng.integers(13, max(14, min(32, L)))))
                ka = min(4, k)
                kd = k - ka
                alpha_a[i] = float(MODE_ALPHAS[int(rng.integers(0, 3))])
            anc = t[perm[:ka]].tolist()
            dr = t[perm[ka : ka + kd]].tolist()
            lex_ids = (anc + dr)[:80]
            if lex_ids:
                obs_mat[i, lex_ids] = True
                gt_mat[i, lex_ids] = False
            oov_ids = []
            if O > 0 and ka > 0 and rng.random() < 0.35:
                ov = all_oov_tags[all_oov_offs[ri] : all_oov_offs[ri + 1]]
                if len(ov):
                    oov_ids = [V + int(x) for x in ov[: min(8, max(0, 80 - len(lex_ids)), len(ov))]]
            seq = lex_ids + oov_ids
            rl = [0] * min(ka, len(lex_ids)) + [1] * max(0, len(lex_ids) - ka) + [0] * len(oov_ids)
            obs_l.append(seq)
            role_l.append(rl)
            n_anc_a[i] = min(ka, len(lex_ids))
            n_dr_a[i] = max(0, len(lex_ids) - ka)
            n_oov_a[i] = len(oov_ids)

        mx = max(1, max((len(s) for s in obs_l), default=1))
        obs_pad = np.full((bs, mx), pad_id, dtype=np.int64)
        role_pad = np.full((bs, mx), 2, dtype=np.int64)
        for i, (sq, rl) in enumerate(zip(obs_l, role_l)):
            if sq:
                obs_pad[i, : len(sq)] = sq
                role_pad[i, : len(rl)] = rl

        R_true = all_ratings[rows].astype(np.int64)
        u_rat = rng.random(bs)
        # 混入 exact (70%) / UNK (15%) / cap (15%) 以對齊推論分級條件分布
        cap_id_arr = np.where(R_true == 0, 5, np.minimum(7, R_true + 4))
        R_in = np.where(u_rat < 0.70, R_true, np.where(u_rat < 0.85, v8.UNK_RATING, cap_id_arr))
        hf_in = (has_flag[rows] & (rng.random((bs, 4)) >= 0.35)).astype(np.float32)
        mh_r = max_heat[rows].astype(np.int64)
        hc_in = np.where((mh_r >= 4) | (rng.random(bs) < 0.35), v8.UNK_HEAT_CAP, mh_r)
        era_in = np.where(rng.random(bs) < 0.5, all_eras[rows].astype(np.int64), 0)

        obs_t = torch.from_numpy(obs_pad).to(device)
        role_t = torch.from_numpy(role_pad).to(device)
        n_anc_t = torch.from_numpy(n_anc_a).to(device)
        n_dr_t = torch.from_numpy(n_dr_a).to(device)
        n_oov_t = torch.from_numpy(n_oov_a).to(device)
        obs_m_t = torch.from_numpy(obs_mat).to(device)
        gt_m_t = torch.from_numpy(gt_mat).to(device)
        alpha_t = torch.from_numpy(alpha_a).to(device)

        with torch.no_grad():
            raw_z, h_norm = frozen_mod.forward_raw_and_h(
                obs_t,
                torch.from_numpy(R_in).to(device),
                torch.from_numpy(hf_in).to(device),
                torch.from_numpy(hc_in).to(device),
                torch.from_numpy(era_in).to(device),
                roles=role_t,
            )
            zc0 = frozen_mod.apply_c0(raw_z, n_anc_t + n_dr_t + n_oov_t)
            zcal = apply_v9_cont_cal_torch(zc0, obs_t, n_anc_t, n_dr_t, n_oov_t, cal_mode, wa_t, wb_t, group_t, V, torch)
            probs = torch.sigmoid(zcal.clamp(-20.0, 20.0))
            r_gate = probs / (probs + 0.015)
            if lp_by_era_t is not None:
                era_idx_t = torch.from_numpy(np.clip(era_in, 0, lp_by_era_t.shape[0] - 1)).to(device)
                lp_row_t = lp_by_era_t[era_idx_t]
            else:
                lp_row_t = bounded_lp_t[None, :]
            base_scores = torch.log(probs.clamp(1e-7, 1.0)) - (alpha_t[:, None] * r_gate) * lp_row_t
            # 排除畫質元詞（highres/absurdres）與邊框詞（sal_w == 0），避免吃掉排序頭容量
            valid_vocab_m = (sal_w_t > 0.0)[None, :]
            base_masked = base_scores.masked_fill(obs_m_t | (~valid_vocab_m), -1e9)
            # 候選工作區：Top-128 ∪ 該圖剩餘有效視覺 GT（最多取 K_work = 160）
            top_idx = torch.topk(base_masked, k=K_cand, dim=1).indices  # (B, 128)
            work_mask = torch.zeros((bs, V), dtype=torch.bool, device=device)
            work_mask.scatter_(1, top_idx, True)
            work_mask = (work_mask | gt_m_t) & (~obs_m_t) & valid_vocab_m
            # 固定寬度打包（把 work_mask 內依 base_masked 排前 K_pack=160）
            K_pack = 160
            pack_scores = torch.where(work_mask, base_masked, torch.full_like(base_masked, -1e9))
            cand_idx = torch.topk(pack_scores, k=K_pack, dim=1).indices  # (B, K_pack)
            cand_valid = torch.gather(work_mask, 1, cand_idx)
            cand_base = torch.gather(base_scores, 1, cand_idx)
            cand_gt = torch.gather(gt_m_t, 1, cand_idx)
            # 保留先驗排序的 Salience 目標（q_i ∝ gt_i * sal_w_i * softmax(cand_base)_i）：
            # 嚴格保留 base_scores 的 -alpha*log_prior 稀有度平衡（絕不讓 solo/highres/shirt 反推銷 prior 罰分），
            # 純粹壓低 Top-128 假正例並將真實骨架視覺詞往上提！
            base_prob = F.softmax(cand_base.masked_fill(~cand_valid, -1e9), dim=1)
            cand_sw = sal_w_t[cand_idx] * cand_gt.float() * base_prob
            row_has_gt = cand_sw.sum(dim=1) > 0

        E_cand = E_vocab[cand_idx]  # (B, K_pack, D)
        delta = head(h_norm, E_cand)  # (B, K_pack)
        r_scores = (cand_base + delta).masked_fill(~cand_valid, -1e9)
        log_sm = F.log_softmax(r_scores, dim=1)
        sw_norm = cand_sw / cand_sw.sum(dim=1, keepdim=True).clamp(min=1e-6)
        loss_per = -(sw_norm * log_sm.masked_fill(~cand_gt, 0.0)).sum(dim=1)
        loss_ce = loss_per[row_has_gt].mean() if row_has_gt.any() else delta.pow(2).mean() * 0.0
        # 溫和殘差正則：維持 Recall@20 不掉，只在真正有把握的骨架詞上施加排序殘差
        loss = loss_ce + 0.05 * (delta.pow(2) * cand_valid.float()).sum(dim=1).mean() / float(K_pack)

        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(head.parameters(), 1.0)
        opt.step()
        sched.step()

        last_loss = float(loss.item())
        if step == 1 or step % log_every == 0 or step == steps:
            with torch.no_grad():
                top10_b = torch.topk(cand_base.masked_fill(~cand_valid, -1e9), k=10, dim=1).indices
                top10_a = torch.topk(r_scores, k=10, dim=1).indices
                ids_b = torch.gather(cand_idx, 1, top10_b)
                ids_a = torch.gather(cand_idx, 1, top10_a)
                last_skel_before = float(skel_t[ids_b].float().mean().item())
                last_skel_after = float(skel_t[ids_a].float().mean().item())
                mean_abs_d = float(delta.abs().mean().item())
            dt = max(1e-6, time.monotonic() - t0)
            live.append(
                "stage2_metrics.jsonl",
                {
                    "stage": "2A",
                    "step": step,
                    "total_steps": steps,
                    "loss": round(last_loss, 4),
                    "skel_top10_before": round(last_skel_before, 4),
                    "skel_top10_after": round(last_skel_after, 4),
                    "mean_abs_delta": round(mean_abs_d, 4),
                    "img_per_sec": round((step * bs) / dt, 1),
                    "ts": time.time(),
                },
            )
            live.update(stage2_step=step, stage2_total=steps, stage2_stage="2A")

        if step == 1 or step % sample_every == 0 or step == steps:
            # 擷取 1 筆 Top-15 排序前後對照快照（probs 不變，只看 scores vs scores+delta）
            with torch.no_grad():
                j0 = 0
                c_ids = cand_idx[j0].cpu().numpy()
                c_b = cand_base[j0].masked_fill(~cand_valid[j0], -1e9).cpu().numpy()
                c_d = delta[j0].cpu().numpy()
                c_a = (cand_base[j0] + delta[j0]).masked_fill(~cand_valid[j0], -1e9).cpu().numpy()
                c_p = probs[j0, cand_idx[j0]].cpu().numpy()
                c_gt = cand_gt[j0].cpu().numpy()
                ord_b = np.argsort(-c_b)[:15]
                ord_a = np.argsort(-c_a)[:15]
                rank_b_map = {int(c_ids[p]): rk + 1 for rk, p in enumerate(np.argsort(-c_b))}

                def pack_row(pos_idx, rk_after=None):
                    tid = int(c_ids[pos_idx])
                    info = tag_info_fn(tid)
                    out_r = {
                        "tag": info["tag"],
                        "zh": info["zh"],
                        "sec": info["sec"],
                        "prob": round(float(c_p[pos_idx]), 4),
                        "base_score": round(float(c_b[pos_idx]), 3),
                        "delta": round(float(c_d[pos_idx]), 3),
                        "hit": bool(c_gt[pos_idx]),
                        "skel": bool(skel_mask_np[tid]),
                    }
                    if rk_after is not None:
                        rb = rank_b_map.get(tid, 999)
                        out_r["shift"] = int(rb - rk_after)
                    return out_r

                anc_tids = [int(x) for x, rl in zip(obs_pad[j0], role_pad[j0]) if rl == 0 and x < V]
                dr_tids = [int(x) for x, rl in zip(obs_pad[j0], role_pad[j0]) if rl == 1 and x < V]
                live.append(
                    "rank_samples.jsonl",
                    {
                        "step": step,
                        "image_id": int(all_image_ids[int(rows[j0])]),
                        "alpha": round(float(alpha_a[j0]), 2),
                        "anchors": [tag_info_fn(t) for t in anc_tids],
                        "drafts": [tag_info_fn(t) for t in dr_tids[:12]],
                        "before": [pack_row(int(p)) for p in ord_b],
                        "after": [pack_row(int(p), rk_after=k + 1) for k, p in enumerate(ord_a)],
                    },
                )

    secs = time.monotonic() - t0
    print(
        f"[Stage 2A] Salience Rank (R={R}, c={c_val}) done in {secs:.1f}s | loss={last_loss:.4f} | "
        f"skel@10 {100*last_skel_before:.1f}% -> {100*last_skel_after:.1f}%",
        flush=True,
    )
    return {
        "rank_wg": head.wg.detach().cpu().numpy().astype(np.float16),
        "rank_bg": head.bg.detach().cpu().numpy().astype(np.float16),
        "rank_wv": head.wv.detach().cpu().numpy().astype(np.float16),
        "rank_c": np.float32(c_val),
        "summary": {
            "rank_dim": R,
            "rank_c": c_val,
            "steps": steps,
            "secs": round(secs, 1),
            "final_loss": round(last_loss, 4),
            "skel_top10_before": round(last_skel_before, 4),
            "skel_top10_after": round(last_skel_after, 4),
        },
    }


def train_stage2b_pair_head(
    frozen_mod,
    train_rows: np.ndarray,
    all_offs: np.ndarray,
    all_tags: np.ndarray,
    all_ratings: np.ndarray,
    has_flag: np.ndarray,
    max_heat: np.ndarray,
    all_eras: np.ndarray,
    skel_mask_np: np.ndarray,
    tag_shown_heat: np.ndarray,
    args,
    live: V9LiveLog,
    torch,
    device,
) -> dict[str, Any]:
    """V9.2 Stage 2B（選配，預設關閉、--train-pair 開啟）：
    凍結 int8 出貨主幹作精確靜態 FP32 Teacher（雙端同源、raw logits 做差），
    i = 50% 未觀察 GT（優先骨架）+ 50% 合法 Top-48；j = 合法工作區 Top-96 ∪ 剩餘 GT。
    """
    import torch.nn as nn
    import torch.nn.functional as F

    V = frozen_mod.vocab_size
    D = frozen_mod.dim
    R = 32
    pad_id = frozen_mod.pad_id

    class DirectedPairHead(nn.Module):
        def __init__(self):
            super().__init__()
            self.wu = nn.Parameter(torch.randn(D, R) * (0.02 / math.sqrt(D)))
            self.wv = nn.Parameter(torch.randn(D, R) * (0.02 / math.sqrt(D)))
            self.wg = nn.Parameter(torch.randn(D, R) * (0.02 / math.sqrt(D)))
            self.bg = nn.Parameter(torch.zeros(R))

        def forward(self, h_norm, e_i, E_j):
            # h_norm: (B, D), e_i: (B, D), E_j: (B, K, D) -> delta: (B, K)
            g = torch.tanh(h_norm @ self.wg + self.bg)          # (B, R)
            u = (e_i @ self.wu) * g                             # (B, R)
            v = torch.matmul(E_j, self.wv)                      # (B, K, R)
            return 3.0 * torch.tanh((v * u[:, None, :]).sum(dim=-1) / (3.0 * math.sqrt(float(R))))

    head = DirectedPairHead().to(device)
    opt = torch.optim.AdamW(head.parameters(), lr=args.pair_lr, weight_decay=1e-2)
    E_vocab = frozen_mod.emb[:V]
    tsh_t = torch.from_numpy(tag_shown_heat.astype(np.int64)).to(device)

    rng = np.random.default_rng(args.seed + 2200)
    steps = min(args.pair_steps, args.dry_run_steps) if args.dry_run_steps > 0 else args.pair_steps
    bs = max(32, args.stage2_batch_size // 2)  # 雙序列 Teacher
    n_tr = len(train_rows)
    log_every = max(1, min(20, steps // 10))
    t0 = time.monotonic()

    last_stats = {"loss": 0.0, "mae_all": 0.0, "mae_zero": 0.0, "mae_pos": 0.0, "mae_neg": 0.0}
    for step in range(1, steps + 1):
        pick = rng.choice(n_tr, size=bs, replace=False)
        rows = train_rows[pick]

        obs_l, role_l = [], []
        gt_mat = np.zeros((bs, V), dtype=np.bool_)
        obs_mat = np.zeros((bs, V), dtype=np.bool_)
        for i, ri in enumerate(rows):
            ri = int(ri)
            t = all_tags[all_offs[ri] : all_offs[ri + 1]]
            L = len(t)
            gt_mat[i, t] = True
            k = min(L - 2, max(1, int(rng.integers(3, max(4, min(28, L - 1))))))
            perm = rng.permutation(L)
            ka = min(3, k)
            seq = t[perm[:k]].tolist()
            obs_mat[i, seq] = True
            gt_mat[i, seq] = False
            obs_l.append(seq)
            role_l.append([0] * ka + [1] * (k - ka))

        mx = max(1, max(len(s) for s in obs_l))
        obs_pad = np.full((bs, mx), pad_id, dtype=np.int64)
        role_pad = np.full((bs, mx), 2, dtype=np.int64)
        for i, (sq, rl) in enumerate(zip(obs_l, role_l)):
            obs_pad[i, : len(sq)] = sq
            role_pad[i, : len(rl)] = rl

        R_true = all_ratings[rows].astype(np.int64)
        u_rat = rng.random(bs)
        # 混入 exact (70%) / UNK (15%) / cap (15%) 以對齊推論分級條件分布
        cap_id_arr = np.where(R_true == 0, 5, np.minimum(7, R_true + 4))
        R_in = np.where(u_rat < 0.70, R_true, np.where(u_rat < 0.85, v8.UNK_RATING, cap_id_arr))
        hf_in = (has_flag[rows] & (rng.random((bs, 4)) >= 0.35)).astype(np.float32)
        mh_r = max_heat[rows].astype(np.int64)
        hc_in = np.where((mh_r >= 4) | (rng.random(bs) < 0.35), v8.UNK_HEAT_CAP, mh_r)
        era_in = np.where(rng.random(bs) < 0.5, all_eras[rows].astype(np.int64), 0)

        obs_t = torch.from_numpy(obs_pad).to(device)
        role_t = torch.from_numpy(role_pad).to(device)
        r_t = torch.from_numpy(R_in).to(device)
        hf_t = torch.from_numpy(hf_in).to(device)
        hc_t = torch.from_numpy(hc_in).to(device)
        era_t = torch.from_numpy(era_in).to(device)
        obs_m_t = torch.from_numpy(obs_mat).to(device)
        gt_m_t = torch.from_numpy(gt_mat).to(device)

        with torch.no_grad():
            z_base, h_norm = frozen_mod.forward_raw_and_h(obs_t, r_t, hf_t, hc_t, era_t, roles=role_t)
            # 向量化合法遮罩（未觀察 & 不超過 heat_cap）
            if args.pair_raw_top96:
                elig_m = ~obs_m_t
            else:
                cap_lim = torch.where(hc_t >= v8.UNK_HEAT_CAP, torch.full_like(hc_t, 4), hc_t)
                elig_m = (~obs_m_t) & (tsh_t[None, :] <= cap_lim[:, None])
            z_elig = z_base.masked_fill(~elig_m, -1e9)
            top48 = torch.topk(z_elig, k=48, dim=1).indices.cpu().numpy()
            top96 = torch.topk(z_elig, k=96, dim=1).indices

            # 採樣 i：50% GT 未觀察（優先骨架），50% 合法 Top-48
            i_sel = np.zeros(bs, dtype=np.int64)
            for b in range(bs):
                gt_u = np.flatnonzero(gt_mat[b])
                if rng.random() < 0.5 and len(gt_u):
                    sk = gt_u[skel_mask_np[gt_u]]
                    pool_i = sk if (len(sk) and rng.random() < 0.7) else gt_u
                    i_sel[b] = int(rng.choice(pool_i))
                else:
                    i_sel[b] = int(rng.choice(top48[b]))

            # 建 X ∪ {i_draft}（Opus Catch #5：i 必以 role=1 加入且不被截斷）
            obs_plus = np.full((bs, mx + 1), pad_id, dtype=np.int64)
            role_plus = np.full((bs, mx + 1), 2, dtype=np.int64)
            for b, (sq, rl) in enumerate(zip(obs_l, role_l)):
                L_b = min(len(sq), 79)
                obs_plus[b, :L_b] = sq[:L_b]
                role_plus[b, :L_b] = rl[:L_b]
                obs_plus[b, L_b] = i_sel[b]
                role_plus[b, L_b] = 1

            z_plus, _ = frozen_mod.forward_raw_and_h(
                torch.from_numpy(obs_plus).to(device), r_t, hf_t, hc_t, era_t, roles=torch.from_numpy(role_plus).to(device)
            )
            delta_true = (z_plus.float() - z_base.float()).clamp(-3.0, 3.0)

            # 工作區 j：合法 Top-96 ∪ 剩餘 GT \ {i}
            i_t = torch.from_numpy(i_sel).to(device)
            j_mask = torch.zeros((bs, V), dtype=torch.bool, device=device)
            j_mask.scatter_(1, top96, True)
            j_mask = (j_mask | gt_m_t) & (~obs_m_t)
            j_mask.scatter_(1, i_t[:, None], False)
            K_j = 128
            j_scores = torch.where(j_mask, z_base, torch.full_like(z_base, -1e9))
            j_idx = torch.topk(j_scores, k=K_j, dim=1).indices
            j_valid = torch.gather(j_mask, 1, j_idx)
            target_d = torch.gather(delta_true, 1, j_idx)

        pred_d = head(h_norm, E_vocab[i_t], E_vocab[j_idx])
        loss_el = F.huber_loss(pred_d, target_d, reduction="none", delta=0.5) * j_valid.float()
        loss = loss_el.sum() / j_valid.float().sum().clamp(min=1.0)

        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(head.parameters(), 1.0)
        opt.step()

        if step == 1 or step % log_every == 0 or step == steps:
            with torch.no_grad():
                err = (pred_d - target_d).abs()
                m_all = j_valid
                m_pos = m_all & (target_d > 0.5)
                m_neg = m_all & (target_d < -0.5)
                last_stats = {
                    "loss": round(float(loss.item()), 4),
                    "mae_all": round(float(err[m_all].mean().item()), 4),
                    "mae_zero": round(float(target_d.abs()[m_all].mean().item()), 4),
                    "mae_pos": round(float(err[m_pos].mean().item()), 4) if m_pos.any() else None,
                    "mae_neg": round(float(err[m_neg].mean().item()), 4) if m_neg.any() else None,
                }
            dt = max(1e-6, time.monotonic() - t0)
            live.append(
                "stage2_metrics.jsonl",
                {
                    "stage": "2B",
                    "step": step,
                    "total_steps": steps,
                    **last_stats,
                    "img_per_sec": round((step * bs) / dt, 1),
                    "ts": time.time(),
                },
            )
            live.update(stage2_step=step, stage2_total=steps, stage2_stage="2B")

    secs = time.monotonic() - t0
    print(
        f"[Stage 2B] Pair Head (R=32) done in {secs:.1f}s | MAE={last_stats['mae_all']} vs zero={last_stats['mae_zero']} | "
        f"pos={last_stats['mae_pos']} neg={last_stats['mae_neg']}",
        flush=True,
    )
    return {
        "pair_wu": head.wu.detach().cpu().numpy().astype(np.float16),
        "pair_wv": head.wv.detach().cpu().numpy().astype(np.float16),
        "pair_wg": head.wg.detach().cpu().numpy().astype(np.float16),
        "pair_bg": head.bg.detach().cpu().numpy().astype(np.float16),
        "summary": {"rank_dim": R, "steps": steps, "secs": round(secs, 1), **last_stats},
    }


_V9_OWNED_NPZ_KEYS = (
    "cal_cont_mode", "cal_cont_wa", "cal_cont_wb", "cal_tag_group",
    "rank_wg", "rank_bg", "rank_wv", "rank_c",
    "pair_wu", "pair_wv", "pair_wg", "pair_bg",
    "v9_meta_json",
)


def evaluate_v9_on_test(
    frozen_mod,
    m_np: dict[str, Any],
    cal_res: dict[str, Any],
    rank_res: dict[str, Any] | None,
    pair_res: dict[str, Any] | None,
    test_rows: np.ndarray,
    all_offs: np.ndarray,
    all_tags: np.ndarray,
    all_oov_offs: np.ndarray,
    all_oov_tags: np.ndarray,
    all_ratings: np.ndarray,
    has_flag: np.ndarray,
    max_heat: np.ndarray,
    all_eras: np.ndarray,
    group_of_tag: np.ndarray,
    skel_mask_np: np.ndarray,
    tag_shown_heat: np.ndarray,
    seed: int,
    dry: bool,
    torch,
    device,
) -> dict[str, Any]:
    """嚴格留出集（Test rows）驗收：所有 V9 放行門檻一律在從未參與 Stage 1 / Cal / Stage 2 的 Test 上量測。"""
    import torch.nn.functional as F

    V = frozen_mod.vocab_size
    O = frozen_mod.oov_size
    pad_id = frozen_mod.pad_id
    group_t = torch.from_numpy(group_of_tag.astype(np.int64)).to(device)
    cal_mode = cal_res["chosen"]
    wa_t = torch.from_numpy(cal_res["wa"]).to(device)
    wb_t = torch.from_numpy(cal_res["wb"]).to(device)

    # 1. Test 9 分桶連續校準驗收（C0 vs chosen）
    test_cal_data = build_depth_bucket_cal_samples(
        test_rows, all_offs, all_tags, all_oov_offs, all_oov_tags,
        all_ratings, has_flag, max_heat, all_eras, V, O, pad_id,
        seed=seed + 9100, max_per_bucket=120 if dry else 500,
    )
    N_tc = int(test_cal_data["n"])
    z_c0_nlls, z_ch_nlls = np.zeros(N_tc, dtype=np.float64), np.zeros(N_tc, dtype=np.float64)
    c0_pm, ch_pm, true_m = np.zeros(N_tc, dtype=np.float64), np.zeros(N_tc, dtype=np.float64), np.zeros(N_tc, dtype=np.float64)
    bs_eval = 256
    with torch.no_grad():
        for s in range(0, N_tc, bs_eval):
            e = min(N_tc, s + bs_eval)
            obs_t = torch.from_numpy(test_cal_data["obs_pad"][s:e]).to(device)
            role_t = torch.from_numpy(test_cal_data["role_pad"][s:e]).to(device)
            raw_z, _ = frozen_mod.forward_raw_and_h(
                obs_t,
                torch.from_numpy(test_cal_data["R_in"][s:e]).to(device),
                torch.from_numpy(test_cal_data["hf_in"][s:e]).to(device),
                torch.from_numpy(test_cal_data["hc_in"][s:e]).to(device),
                torch.from_numpy(test_cal_data["era_in"][s:e]).to(device),
                roles=role_t,
            )
            n_anc_t = torch.from_numpy(test_cal_data["n_anc"][s:e]).to(device)
            n_dr_t = torch.from_numpy(test_cal_data["n_draft"][s:e]).to(device)
            n_oov_t = torch.from_numpy(test_cal_data["n_oov"][s:e]).to(device)
            zc0 = frozen_mod.apply_c0(raw_z, n_anc_t + n_dr_t + n_oov_t)
            zch = apply_v9_cont_cal_torch(zc0, obs_t, n_anc_t, n_dr_t, n_oov_t, cal_mode, wa_t, wb_t, group_t, V, torch)

            y_b = np.zeros((e - s, V), dtype=np.bool_)
            v_b = np.ones((e - s, V), dtype=np.bool_)
            for k in range(e - s):
                ri = int(test_cal_data["row_idx"][s + k])
                y_b[k, all_tags[all_offs[ri] : all_offs[ri + 1]]] = True
                sq = test_cal_data["obs_pad"][s + k]
                lx = sq[sq < V]
                if len(lx):
                    v_b[k, lx] = False
                    y_b[k, lx] = False
            yt = torch.from_numpy(y_b).to(device).float()
            vt = torch.from_numpy(v_b).to(device).float()
            z_c0_nlls[s:e] = (F.binary_cross_entropy_with_logits(zc0, yt, reduction="none") * vt).sum(dim=1).cpu().numpy()
            z_ch_nlls[s:e] = (F.binary_cross_entropy_with_logits(zch, yt, reduction="none") * vt).sum(dim=1).cpu().numpy()
            c0_pm[s:e] = (torch.sigmoid(zc0.clamp(-20.0, 20.0)) * vt).sum(dim=1).cpu().numpy()
            ch_pm[s:e] = (torch.sigmoid(zch.clamp(-20.0, 20.0)) * vt).sum(dim=1).cpu().numpy()
            true_m[s:e] = yt.sum(dim=1).cpu().numpy()

    bkt_ids = test_cal_data["bucket"]
    cal_bkts = {}
    max_bkt_reg = 0.0
    for bi, bn in enumerate(test_cal_data["buckets"]):
        mb = bkt_ids == bi
        if not mb.any():
            continue
        n0 = float(z_c0_nlls[mb].mean())
        nc = float(z_ch_nlls[mb].mean())
        max_bkt_reg = max(max_bkt_reg, nc - n0)
        tm = max(1e-6, float(true_m[mb].sum()))
        cal_bkts[bn] = {
            "n": int(mb.sum()),
            "c0_nll": round(n0, 3),
            "chosen_nll": round(nc, 3),
            "c0_mass": round(float(c0_pm[mb].sum() / tm), 4),
            "chosen_mass": round(float(ch_pm[mb].sum() / tm), 4),
        }
    out_eval: dict[str, Any] = {
        "n_test_rows": int(len(test_rows)),
        "cal": {
            "chosen": cal_mode,
            "c0_nll": round(float(z_c0_nlls.mean()), 4),
            "chosen_nll": round(float(z_ch_nlls.mean()), 4),
            "max_bucket_regression": round(float(max_bkt_reg), 4),
            "buckets": cal_bkts,
        },
    }

    # 2. Held-out Test Stage 2A（scores 空間：skel@10, recall@10, recall@20，Before vs After）
    if rank_res is not None:
        rng = np.random.default_rng(seed + 9200)
        n_ev = min(len(test_rows), 512 if dry else 2048)
        ev_rows = test_rows[rng.choice(len(test_rows), size=n_ev, replace=False)]
        wg_t = torch.from_numpy(rank_res["rank_wg"].astype(np.float32)).to(device)
        bg_t = torch.from_numpy(rank_res["rank_bg"].astype(np.float32)).to(device)
        wv_t = torch.from_numpy(rank_res["rank_wv"].astype(np.float32)).to(device)
        ev_all = frozen_mod.emb[:V] @ wv_t  # (V, R)
        inv_sr = 1.0 / math.sqrt(float(wg_t.shape[1]))
        rc_val = float(rank_res["rank_c"])
        skel_t = torch.from_numpy(skel_mask_np).to(device)
        bounded_lp_t = torch.from_numpy(m_np["bounded_log_prior"].copy()).to(device)
        era_lp_np = m_np.get("era_log_prior")
        if era_lp_np is not None:
            lp_by_era_np = np.repeat(m_np["bounded_log_prior"][None, :], len(era_lp_np), axis=0).astype(np.float32)
            for ei in range(2, len(era_lp_np)):
                lp_by_era_np[ei] = np.maximum(0.45 * m_np["log_prior"] + 0.55 * era_lp_np[ei], math.log(0.0015)).astype(np.float32)
            lp_by_era_t = torch.from_numpy(lp_by_era_np).to(device)
        else:
            lp_by_era_t = None

        sk_b_sum = sk_a_sum = r10_b_sum = r10_a_sum = r20_b_sum = r20_a_sum = 0.0
        cnt_ev = 0
        with torch.no_grad():
            for s in range(0, n_ev, bs_eval):
                rows = ev_rows[s : s + bs_eval]
                bs = len(rows)
                obs_l, role_l = [], []
                n_anc_a = np.zeros(bs, dtype=np.int64)
                n_dr_a = np.zeros(bs, dtype=np.int64)
                n_oov_a = np.zeros(bs, dtype=np.int64)
                obs_m = np.zeros((bs, V), dtype=np.bool_)
                gt_m = np.zeros((bs, V), dtype=np.bool_)
                alpha_a = np.zeros(bs, dtype=np.float32)
                for i, ri in enumerate(rows):
                    ri = int(ri)
                    t = all_tags[all_offs[ri] : all_offs[ri + 1]]
                    L = len(t)
                    gt_m[i, t] = True
                    perm = rng.permutation(L)
                    u = rng.random()
                    if u < 0.45:
                        ka = min(L - 1, int(rng.integers(1, 5)))
                        kd = 0
                    else:
                        k = min(L - 1, int(rng.integers(5, max(6, min(20, L)))))
                        ka = min(3, k)
                        kd = k - ka
                    lex_ids = t[perm[: ka + kd]].tolist()[:80]
                    obs_m[i, lex_ids] = True
                    gt_m[i, lex_ids] = False
                    alpha_a[i] = float(MODE_ALPHAS[int(rng.integers(0, 3))])
                    obs_l.append(lex_ids)
                    role_l.append([0] * min(ka, len(lex_ids)) + [1] * max(0, len(lex_ids) - ka))
                    n_anc_a[i] = min(ka, len(lex_ids))
                    n_dr_a[i] = max(0, len(lex_ids) - ka)
                mx = max(1, max(len(sq) for sq in obs_l))
                obs_pad = np.full((bs, mx), pad_id, dtype=np.int64)
                role_pad = np.full((bs, mx), 2, dtype=np.int64)
                for i, (sq, rl) in enumerate(zip(obs_l, role_l)):
                    if sq:
                        obs_pad[i, : len(sq)] = sq
                        role_pad[i, : len(rl)] = rl
                R_in = all_ratings[rows].astype(np.int64)
                hf_in = (has_flag[rows] & (rng.random((bs, 4)) >= 0.35)).astype(np.float32)
                mh_r = max_heat[rows].astype(np.int64)
                hc_in = np.where((mh_r >= 4) | (rng.random(bs) < 0.35), v8.UNK_HEAT_CAP, mh_r)
                era_in = np.where(rng.random(bs) < 0.5, all_eras[rows].astype(np.int64), 0)

                obs_t = torch.from_numpy(obs_pad).to(device)
                n_anc_t = torch.from_numpy(n_anc_a).to(device)
                n_dr_t = torch.from_numpy(n_dr_a).to(device)
                n_oov_t = torch.from_numpy(n_oov_a).to(device)
                raw_z, h_norm = frozen_mod.forward_raw_and_h(
                    obs_t, torch.from_numpy(R_in).to(device), torch.from_numpy(hf_in).to(device),
                    torch.from_numpy(hc_in).to(device), torch.from_numpy(era_in).to(device),
                    roles=torch.from_numpy(role_pad).to(device),
                )
                zc0 = frozen_mod.apply_c0(raw_z, n_anc_t + n_dr_t + n_oov_t)
                zcal = apply_v9_cont_cal_torch(zc0, obs_t, n_anc_t, n_dr_t, n_oov_t, cal_mode, wa_t, wb_t, group_t, V, torch)
                probs = torch.sigmoid(zcal.clamp(-20.0, 20.0))
                r_gate = probs / (probs + 0.015)
                lp_row = lp_by_era_t[torch.from_numpy(np.clip(era_in, 0, lp_by_era_t.shape[0] - 1)).to(device)] if lp_by_era_t is not None else bounded_lp_t[None, :]
                sc_b = torch.log(probs.clamp(1e-7, 1.0)) - (torch.from_numpy(alpha_a).to(device)[:, None] * r_gate) * lp_row
                g_r = torch.tanh(h_norm @ wg_t + bg_t)
                delta = rc_val * torch.tanh((g_r @ ev_all.T) * inv_sr)
                obs_mt = torch.from_numpy(obs_m).to(device)
                gt_mt = torch.from_numpy(gt_m).to(device)
                sc_b_m = sc_b.masked_fill(obs_mt, -1e9)
                sc_a_m = (sc_b + delta).masked_fill(obs_mt, -1e9)

                t20_b = torch.topk(sc_b_m, k=20, dim=1).indices
                t20_a = torch.topk(sc_a_m, k=20, dim=1).indices
                gt_cnt = gt_mt.float().sum(dim=1).clamp(min=1.0)
                sk_b_sum += float(skel_t[t20_b[:, :10]].float().mean(dim=1).sum().item())
                sk_a_sum += float(skel_t[t20_a[:, :10]].float().mean(dim=1).sum().item())
                r10_b_sum += float((torch.gather(gt_mt, 1, t20_b[:, :10]).float().sum(dim=1) / torch.minimum(gt_cnt, torch.full_like(gt_cnt, 10.0))).sum().item())
                r10_a_sum += float((torch.gather(gt_mt, 1, t20_a[:, :10]).float().sum(dim=1) / torch.minimum(gt_cnt, torch.full_like(gt_cnt, 10.0))).sum().item())
                r20_b_sum += float((torch.gather(gt_mt, 1, t20_b).float().sum(dim=1) / torch.minimum(gt_cnt, torch.full_like(gt_cnt, 20.0))).sum().item())
                r20_a_sum += float((torch.gather(gt_mt, 1, t20_a).float().sum(dim=1) / torch.minimum(gt_cnt, torch.full_like(gt_cnt, 20.0))).sum().item())
                cnt_ev += bs
        denom = max(1, cnt_ev)
        out_eval["rank"] = {
            "n": cnt_ev,
            "skel_top10_before": round(sk_b_sum / denom, 4),
            "skel_top10_after": round(sk_a_sum / denom, 4),
            "recall10_before": round(r10_b_sum / denom, 4),
            "recall10_after": round(r10_a_sum / denom, 4),
            "recall20_before": round(r20_b_sum / denom, 4),
            "recall20_after": round(r20_a_sum / denom, 4),
        }

    # 3. Held-out Test Stage 2B（凍結靜態 Teacher 雙前向差值 MAE vs zero-baseline）
    if pair_res is not None:
        rng = np.random.default_rng(seed + 9300)
        n_ev = min(len(test_rows), 256 if dry else 1024)
        ev_rows = test_rows[rng.choice(len(test_rows), size=n_ev, replace=False)]
        wu_t = torch.from_numpy(pair_res["pair_wu"].astype(np.float32)).to(device)
        wv_t = torch.from_numpy(pair_res["pair_wv"].astype(np.float32)).to(device)
        wg_t = torch.from_numpy(pair_res["pair_wg"].astype(np.float32)).to(device)
        bg_t = torch.from_numpy(pair_res["pair_bg"].astype(np.float32)).to(device)
        inv_3sr = 1.0 / (3.0 * math.sqrt(float(wu_t.shape[1])))
        E_vocab = frozen_mod.emb[:V]
        ae_sum = z_sum = n_el = 0.0
        with torch.no_grad():
            for s in range(0, n_ev, 128):
                rows = ev_rows[s : s + 128]
                bs = len(rows)
                obs_l, role_l = [], []
                obs_m = np.zeros((bs, V), dtype=np.bool_)
                gt_m = np.zeros((bs, V), dtype=np.bool_)
                for i, ri in enumerate(rows):
                    ri = int(ri)
                    t = all_tags[all_offs[ri] : all_offs[ri + 1]]
                    L = len(t)
                    gt_m[i, t] = True
                    perm = rng.permutation(L)
                    k = min(L - 2, int(rng.integers(2, max(3, min(14, L - 1)))))
                    ka = min(3, k)
                    lex_ids = t[perm[:k]].tolist()
                    obs_m[i, lex_ids] = True
                    gt_m[i, lex_ids] = False
                    obs_l.append(lex_ids)
                    role_l.append([0] * ka + [1] * (k - ka))
                mx = max(1, max(len(sq) for sq in obs_l))
                obs_pad = np.full((bs, mx), pad_id, dtype=np.int64)
                role_pad = np.full((bs, mx), 2, dtype=np.int64)
                for i, (sq, rl) in enumerate(zip(obs_l, role_l)):
                    obs_pad[i, : len(sq)] = sq
                    role_pad[i, : len(rl)] = rl
                R_t = torch.from_numpy(all_ratings[rows].astype(np.int64)).to(device)
                hf_t = torch.from_numpy((has_flag[rows] & (rng.random((bs, 4)) >= 0.35)).astype(np.float32)).to(device)
                mh_r = max_heat[rows].astype(np.int64)
                hc_t = torch.from_numpy(np.where((mh_r >= 4) | (rng.random(bs) < 0.35), v8.UNK_HEAT_CAP, mh_r)).to(device)
                era_t = torch.from_numpy(np.where(rng.random(bs) < 0.5, all_eras[rows].astype(np.int64), 0)).to(device)
                obs_t = torch.from_numpy(obs_pad).to(device)
                role_t = torch.from_numpy(role_pad).to(device)
                z_base, h_norm = frozen_mod.forward_raw_and_h(obs_t, R_t, hf_t, hc_t, era_t, roles=role_t)
                obs_mt = torch.from_numpy(obs_m).to(device)
                z_masked = z_base.masked_fill(obs_mt, -1e9)
                top48 = torch.topk(z_masked, k=48, dim=1).indices.cpu().numpy()
                pick_i = np.zeros(bs, dtype=np.int64)
                for idx_b in range(bs):
                    rem = np.flatnonzero(gt_m[idx_b])
                    pick_i[idx_b] = int(rem[int(rng.integers(0, len(rem)))]) if (len(rem) and rng.random() < 0.5) else int(top48[idx_b, int(rng.integers(0, 48))])
                obs_plus = np.full((bs, mx + 1), pad_id, dtype=np.int64)
                role_plus = np.full((bs, mx + 1), 2, dtype=np.int64)
                for idx_b, (sq, rl) in enumerate(zip(obs_l, role_l)):
                    n0 = len(sq)
                    obs_plus[idx_b, :n0] = sq
                    role_plus[idx_b, :n0] = rl
                    obs_plus[idx_b, n0] = pick_i[idx_b]
                    role_plus[idx_b, n0] = 1
                z_plus, _ = frozen_mod.forward_raw_and_h(
                    torch.from_numpy(obs_plus).to(device), R_t, hf_t, hc_t, era_t, roles=torch.from_numpy(role_plus).to(device)
                )
                pick_t = torch.from_numpy(pick_i).to(device)
                obs_m_plus = obs_mt.clone()
                obs_m_plus.scatter_(1, pick_t[:, None], True)
                j_idx = torch.topk(z_base.masked_fill(obs_m_plus, -1e9), k=96, dim=1).indices
                target = (torch.gather(z_plus, 1, j_idx) - torch.gather(z_base, 1, j_idx)).clamp(-3.0, 3.0)
                g_p = torch.tanh(h_norm @ wg_t + bg_t)
                u_p = (E_vocab[pick_t] @ wu_t) * g_p
                v_p = torch.matmul(E_vocab[j_idx], wv_t)
                pred = 3.0 * torch.tanh((v_p * u_p[:, None, :]).sum(dim=-1) * inv_3sr)
                ae_sum += float((pred - target).abs().sum().item())
                z_sum += float(target.abs().sum().item())
                n_el += float(target.numel())
        out_eval["pair"] = {
            "n": n_ev,
            "mae_all": round(ae_sum / max(1.0, n_el), 4),
            "mae_zero": round(z_sum / max(1.0, n_el), 4),
        }
    return out_eval


def export_v7_npz(
    base_npz_path: Path,
    out_npz_path: Path,
    cal_res: dict[str, Any],
    group_of_tag: np.ndarray,
    rank_res: dict[str, Any] | None,
    pair_res: dict[str, Any] | None,
    v9_meta: dict[str, Any],
    *,
    allow_web_out: bool = False,
) -> float:
    """從 Stage 1 / base 的 .npz 封裝出乾淨的 version 7 .npz（先清舊 V9 鍵、拒絕誤蓋 web/tag_completer.npz）。"""
    if not allow_web_out and out_npz_path.resolve() == WEB_NPZ.resolve():
        raise ValueError(f"拒絕直接覆蓋線上模型 {WEB_NPZ}（如確定要覆蓋請明確加上 --allow-web-out）")
    with np.load(base_npz_path, allow_pickle=False) as src:
        out = {k: src[k] for k in src.files if k not in _V9_OWNED_NPZ_KEYS}
    out["version"] = np.int32(VERSION)
    out["cal_cont_mode"] = np.asarray(str(cal_res["chosen"]), dtype="U")
    out["cal_cont_wa"] = cal_res["wa"].astype(np.float32)
    out["cal_cont_wb"] = cal_res["wb"].astype(np.float32)
    out["cal_tag_group"] = group_of_tag.astype(np.int8)
    if rank_res is not None:
        out["rank_wg"] = rank_res["rank_wg"]
        out["rank_bg"] = rank_res["rank_bg"]
        out["rank_wv"] = rank_res["rank_wv"]
        out["rank_c"] = np.float32(rank_res["rank_c"])
    if pair_res is not None:
        out["pair_wu"] = pair_res["pair_wu"]
        out["pair_wv"] = pair_res["pair_wv"]
        out["pair_wg"] = pair_res["pair_wg"]
        out["pair_bg"] = pair_res["pair_bg"]
    out["v9_meta_json"] = np.asarray(v8._dumps(v9_meta))
    out_npz_path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(out_npz_path, **out)
    return out_npz_path.stat().st_size / (1024.0 ** 2)


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description="墨池 AI 補牌 V9 兩階段訓練器（NPZ version 7）")
    ap.add_argument("--out", type=Path, default=None, help="輸出 .npz 路徑（預設 data/v9_models/tag_completer_v9.npz）")
    ap.add_argument("--report", type=Path, default=None, help="輸出 JSON 報告路徑")
    ap.add_argument("--live-dir", type=Path, default=DEFAULT_LIVE_DIR, help="V9 監控網頁資料目錄")
    ap.add_argument("--no-live", action="store_true", help="關閉監控寫檔")
    ap.add_argument("--run-id", type=str, default=None)
    ap.add_argument("--stage2-only", action="store_true", help="跳過 Stage 1，直接凍結 --base-model 跑連續校準與 Stage 2（約 20 分鐘）")
    ap.add_argument("--base-model", type=Path, default=WEB_NPZ, help="Stage 2-only 基底模型，或完整訓練後的 E0 對照基準")
    ap.add_argument("--epochs", type=int, default=None, help="Stage 1 主幹訓練輪數（預設 6；--dry-run-steps 時預設 1）")
    ap.add_argument("--batch-size", type=int, default=1024, help="Stage 1 batch size")
    ap.add_argument("--lr", type=float, default=1.2e-3, help="Stage 1 learning rate")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--cal-mode", choices=("auto", "c0", "c1", "c2"), default="c0", help="連續校準模式（預設 c0：實測長鏈 Core-P 最穩；可選 auto/c1/c2 實驗）")
    ap.add_argument("--skip-rank", action="store_true", help="跳過 Stage 2A Salience Rank Head")
    ap.add_argument("--rank-dim", type=int, default=16, help="Stage 2A Rank 維度（預設 16，挑戰組 32）")
    ap.add_argument("--rank-c", type=float, default=0.30, help="Stage 2A 殘差上限（預設 0.30：實測 Core-P 與多樣性／貼題率最佳平衡點）")
    ap.add_argument("--rank-steps", type=int, default=600, help="Stage 2A 訓練步數（預設 600）")
    ap.add_argument("--rank-lr", type=float, default=1.5e-3, help="Stage 2A learning rate（預設 1.5e-3）")
    ap.add_argument("--train-pair", action="store_true", help="開啟 Stage 2B Rank-32 Pair Compatibility Head（三方 T4 預設關閉）")
    ap.add_argument("--pair-steps", type=int, default=800, help="Stage 2B 訓練步數（預設 800）")
    ap.add_argument("--pair-lr", type=float, default=2e-3, help="Stage 2B learning rate")
    ap.add_argument("--pair-raw-top96", action="store_true", help="E6a 對照：Pair j 使用原始 Top-96（預設使用合法工作區 Top-96）")
    ap.add_argument("--stage2-batch-size", type=int, default=256, help="Stage 2 batch size")
    ap.add_argument("--dry-run-steps", type=int, default=0, help="快速試跑整條 V9 管線（例如 15）")
    ap.add_argument("--exam-file", type=Path, default=ROOT / "data" / "v9_models" / "v9_frozen_exams.npz")
    ap.add_argument("--fetch-wiki", action="store_true", help="補抓 Danbooru wiki 轉址快取")
    ap.add_argument("--prep-only", action="store_true", help="只下載／整理詞表與快取，不開訓")
    ap.add_argument("--resume", nargs="?", const="auto", default=None, help="接續 Stage 1 checkpoint")
    ap.add_argument("--allow-web-out", action="store_true", help="明確允許直接覆蓋 web/tag_completer.npz")
    ap.add_argument("--strict-gates", action="store_true", default=None, help="任一留出集門檻未過即寫 gate_failed 並以 exit code 2 結束（正式訓練預設開啟）")
    ap.add_argument("--no-strict-gates", dest="strict_gates", action="store_false", help="即使門檻未過也僅標記警告不以非 0 退出")
    return ap


def main(argv=None):
    args = build_parser().parse_args(argv)
    dry = args.dry_run_steps > 0
    if args.epochs is None:
        args.epochs = 1 if dry else 6
    strict_gates = (not dry) if args.strict_gates is None else bool(args.strict_gates)
    if args.out is None:
        args.out = DEFAULT_DRY_OUT if dry else DEFAULT_OUT
    if not args.allow_web_out and args.out.resolve() == WEB_NPZ.resolve():
        raise SystemExit(f"[ERROR] 拒絕直接覆蓋線上模型 {WEB_NPZ}（請改用 --out data\\v9_models\\... 或加 --allow-web-out）")
    if args.report is None:
        args.report = args.out.with_name(args.out.stem + "_report.json")
    if not args.run_id:
        args.run_id = f"v9-{datetime.now().strftime('%Y%m%d-%H%M%S')}" + ("-dry" if dry else "") + ("-s2" if args.stage2_only else "")

    if args.prep_only:
        v8.main(["--prep-only"] + (["--fetch-wiki"] if args.fetch_wiki else []))
        return

    import torch

    # Opus Catch #5：Stage 2 Teacher 嚴格 FP32，關閉 TF32 避免兩大 logit 相減誤差放大
    torch.backends.cuda.matmul.allow_tf32 = False
    torch.backends.cudnn.allow_tf32 = False
    if hasattr(torch, "set_float32_matmul_precision"):
        torch.set_float32_matmul_precision("highest")
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    gpu_name = torch.cuda.get_device_name(0) if device.type == "cuda" else "CPU"

    live = V9LiveLog(None if args.no_live else args.live_dir, args.run_id, keep=bool(args.resume))
    stages = {
        "prep": "running",
        "stage1": "skipped" if args.stage2_only else "pending",
        "cal": "pending",
        "stage2a": "skipped" if args.skip_rank else "pending",
        "stage2b": "pending" if args.train_pair else "skipped",
        "export": "pending",
    }
    live.update(
        state="loading",
        phase="V9 初始化",
        arch_version=VERSION,
        gpu=gpu_name,
        dry_run=dry,
        stage2_only=args.stage2_only,
        stages=stages,
        v9_config={
            "epochs": args.epochs,
            "cal_mode": args.cal_mode,
            "rank_dim": args.rank_dim,
            "rank_c": args.rank_c,
            "train_pair": args.train_pair,
            "base_model": str(args.base_model) if args.base_model else None,
        },
    )

    t_all = time.monotonic()
    try:
        # ---------------- Stage 1（完整訓練或凍結基底）
        if args.stage2_only:
            if not args.base_model or not args.base_model.is_file():
                raise FileNotFoundError(f"--stage2-only 找不到基底模型：{args.base_model}")
            stage1_npz = args.base_model
            print(f"[V9 Stage 1] SKIPPED (--stage2-only), freezing base model: {stage1_npz}", flush=True)
            stages["prep"] = "done"
            live.update(stages=stages, phase="載入凍結基底與資料集")
        else:
            stage1_npz = args.out.with_name(args.out.stem + "_stage1.npz")
            stage1_rep = args.out.with_name(args.out.stem + "_stage1_report.json")
            stages["prep"] = "done"
            stages["stage1"] = "running"
            live.update(state="training", phase="Stage 1 主幹訓練", stages=stages)
            v8_argv = [
                "--out", str(stage1_npz),
                "--report", str(stage1_rep),
                "--run-id", args.run_id,
                "--epochs", str(args.epochs),
                "--batch-size", str(args.batch_size),
                "--lr", str(args.lr),
                "--seed", str(args.seed),
                "--exam-file", str(args.exam_file),
            ]
            if args.no_live:
                v8_argv.append("--no-live")
            else:
                v8_argv += ["--live-dir", str(args.live_dir)]
            if dry:
                v8_argv += ["--dry-run-steps", str(args.dry_run_steps)]
            if args.fetch_wiki:
                v8_argv.append("--fetch-wiki")
            if args.resume:
                v8_argv += ["--resume"] if args.resume == "auto" else ["--resume", str(args.resume)]
            if args.base_model and args.base_model.is_file():
                # v8.main --base-model 僅接受 V5 (version<=5) 權重做盲測對照；若預設指向 v6/v7 則略過以免匯出階段報錯
                try:
                    with np.load(args.base_model, allow_pickle=False) as _bm:
                        _bm_ver = int(_bm["version"]) if "version" in _bm else 1
                except Exception:
                    _bm_ver = 99
                if _bm_ver <= 5:
                    v8_argv += ["--base-model", str(args.base_model)]
            print(f"[V9 Stage 1] Running backbone training -> {stage1_npz}", flush=True)
            # 先關閉外層檔案控制代碼，避免 Windows 下 v8.main() 開啟同目錄 JSONL 時檔案被鎖
            live.close()
            v8.main(v8_argv)
            # 以 keep=True 接續同一個 run_id，完整保留 Stage 1 的 status.json / metrics / samples / epochs
            live = V9LiveLog(None if args.no_live else args.live_dir, args.run_id, keep=True)
            stages["stage1"] = "done"
            live.update(
                state="calibrating",
                phase="載入凍結 Stage 1 主幹",
                stages=stages,
                arch_version=VERSION,
                dry_run=dry,
                stage2_only=False,
                v9_config={
                    "epochs": args.epochs,
                    "cal_mode": args.cal_mode,
                    "rank_dim": args.rank_dim,
                    "rank_c": args.rank_c,
                    "train_pair": args.train_pair,
                    "base_model": str(args.base_model) if args.base_model else None,
                },
            )

        # ---------------- 載入凍結出貨權重＋驗證 GPU vs NumPy 等價（Opus Catch #5）
        # 務必在 v8.main() 結束後再次關閉 TF32（v8.main 會打開 TF32 加速 Stage 1）
        torch.backends.cuda.matmul.allow_tf32 = False
        torch.backends.cudnn.allow_tf32 = False
        if hasattr(torch, "set_float32_matmul_precision"):
            torch.set_float32_matmul_precision("highest")
        frozen_mod, m_np = load_frozen_backbone_torch(stage1_npz, torch, device)
        if float(m_np.get("asl_gamma_neg", 0.0)) != 0.0:
            raise ValueError(f"V9 Stage 2 要求主幹 asl_gamma_neg == 0，但基底為 {m_np.get('asl_gamma_neg')}")
        parity_err = verify_teacher_parity(frozen_mod, m_np, torch, device)
        print(f"[V9 Frozen Teacher] loaded {stage1_npz.name} (V={frozen_mod.vocab_size:,}, O={frozen_mod.oov_size:,}) | GPU vs NumPy max_err={parity_err:.2e}", flush=True)
        if parity_err > 1e-3:
            raise RuntimeError(f"GPU Teacher 與 NumPy 誤差過大：{parity_err:.2e}")
        live.update(teacher_parity_err=round(parity_err, 7))

        # ---------------- 載入資料集（嚴格沿用 V8a 安全過濾：hard_banned + characterBan）
        lex_raw = json.loads(LEX_PATH.read_text(encoding="utf-8"))
        lex_by_tag = {it["tag"]: it for it in lex_raw["tags"]}
        lex_by_norm = {tc._norm(it["tag"]): it for it in lex_raw["tags"]}
        lex_by_tag.update(lex_by_norm)

        mp = v8.build_mapping_v8(oov_top=8000, fetch_missing_wiki=args.fetch_wiki)
        # 對齊基底模型的詞表順序（若 --stage2-only 用的是舊詞表，以基底詞表為主）
        mochi_tags = m_np["tags"]
        V = len(mochi_tags)
        O = len(m_np.get("oov_tags") or ())
        vocab_index = mp["vocab_index"]
        col_of_vocab = np.full(len(vocab_index), -1, dtype=np.int32)
        tag2idx_m = {tc._norm(t): i for i, t in enumerate(mochi_tags)}
        for vi, orig_col in enumerate(mp["col_of_vocab"]):
            if orig_col >= 0:
                tname = tc._norm(mp["mochi_tags"][orig_col])
                if tname in tag2idx_m:
                    col_of_vocab[vi] = tag2idx_m[tname]
        oov_of_vocab = np.full(len(vocab_index), -1, dtype=np.int32)
        if O > 0:
            oov2idx_m = {tc._norm(t): i for i, t in enumerate(m_np["oov_tags"])}
            for vi, orig_o in enumerate(mp["oov_of_vocab"]):
                if orig_o >= 0:
                    oname = tc._norm(mp["oov_tags"][orig_o])
                    if oname in oov2idx_m:
                        oov_of_vocab[vi] = oov2idx_m[oname]

        tag_heat = np.zeros(V, dtype=np.int8)
        tag_shown_heat = np.zeros(V, dtype=np.int8)
        for i, t in enumerate(mochi_tags):
            it = lex_by_tag.get(t) or {}
            h_set = set(it.get("heat") or [])
            tag_heat[i] = 0 if ("tease" in h_set or not h_set) else (1 if "flash" in h_set else 2)
            sh = v8.shown_heat_of_item(it)
            if sh:
                tag_shown_heat[i] = v8.HEAT_FLAGS.index(sh) + 1

        mp_aligned = {
            "col_of_vocab": col_of_vocab,
            "is_ban_vocab": mp["is_ban_vocab"],
            "vocab_index": vocab_index,
            "oov_of_vocab": oov_of_vocab,
            "tag_heat": tag_heat,
            "tag_shown_heat": tag_shown_heat,
        }
        d = v8.load_full_csr_v8(
            mp_aligned,
            scan_tail_rows=1_500_000 if dry else 0,
            min_image_id=4_000_000, classic_min_fav=50, hq_only=True, min_raw_tags=25, min_tags=12, max_tags=80,
        )
        n_use = len(d["lens"])
        # 與 v8.main() 切分公式完全一致，確保 Stage 2 絕不誤踩 Stage 1 的 Cal/Test 列
        test_n = min(8192, max(2048, n_use // 50))
        cal_n = min(16384, max(4096, n_use // 30))
        train_n = n_use - cal_n - test_n
        train_rows = np.arange(0, train_n, dtype=np.int64)
        cal_rows = np.arange(train_n, train_n + cal_n, dtype=np.int64)
        test_rows = np.arange(train_n + cal_n, n_use, dtype=np.int64)
        has_flag = d["has_flag"]
        max_heat = d["max_heat"]

        # 群組與 Salience（全部 Train-only）
        tr_tok_end = int(d["offs"][train_n])
        raw_cnt = np.bincount(d["tags"][:tr_tok_end], minlength=V).astype(np.float64)
        raw_tag_prior = np.clip(raw_cnt / max(1, train_n), 1e-6, 1.0 - 1e-6)
        freq_bkt = v5.make_freq_buckets(raw_tag_prior, n_buckets=6)
        group_of_tag = (m_np["tag_sec"].astype(np.int64) * 6 + freq_bkt).astype(np.int64)
        sal_w_np = build_salience_weights(mochi_tags, lex_by_tag, raw_tag_prior)
        skel_mask_np = build_skeleton_mask(mochi_tags, lex_by_tag)

        # 時代推導（簡化版：沿用 V5 era_evidence）
        tag_era = np.zeros(V, dtype=np.int8)
        era_id_map = {e: i for i, e in enumerate(v8.ERAS)}
        for i, t in enumerate(mochi_tags):
            it = lex_by_tag.get(t) or {}
            er = it.get("era")
            if isinstance(er, list) and len(er) == 1 and er[0] in era_id_map:
                tag_era[i] = era_id_map[er[0]]
            elif isinstance(er, str) and er in era_id_map:
                tag_era[i] = era_id_map[er]
        era_ev = v5.build_era_evidence_arrays(mochi_tags, tag_era)
        all_eras, _, _ = v5.classify_training_eras_detailed(d["tags"], d["lens"], era_ev)

        def tag_info(tid: int) -> dict[str, Any]:
            t = mochi_tags[tid]
            it = lex_by_tag.get(t) or {}
            return {"tag": t, "zh": it.get("zh") or t, "sec": it.get("section") or v8.SEC_NAMES[int(m_np["tag_sec"][tid])]}

        # 若是 --stage2-only（未跑 Stage 1），補寫 split / vocab / joint_table 讓 V9 監控頁底欄資訊完整
        if args.stage2_only:
            joint_tr = {rn: {} for rn in v8.RATING_NAMES}
            marg_tr = {rn: {} for rn in v8.RATING_NAMES}
            r_tr = d["ratings"][:train_n]
            hf_tr = has_flag[:train_n]
            mh_tr = max_heat[:train_n]
            for ri_k, rn in enumerate(v8.RATING_NAMES):
                rmask = r_tr == ri_k
                for fk, fn in enumerate(v8.HEAT_FLAGS):
                    joint_tr[rn][fn] = int((rmask & hf_tr[:, fk] & (mh_tr <= fk + 1)).sum())
                    marg_tr[rn][fn] = int((rmask & hf_tr[:, fk]).sum())
            live.update(
                split={
                    "train": int(train_n),
                    "cal": int(cal_n),
                    "test": int(test_n),
                    "test_id_range": [int(d["image_ids"][train_n + cal_n]), int(d["image_ids"][-1])],
                },
                vocab={"V": int(V), "O": int(O), "wiki_merged": len(mp.get("wiki_recovered") or ()), "still_missing": len(mp.get("unrecovered") or ())},
                joint_table={"train": {"joint": joint_tr, "marginal_flag": marg_tr}, "rare_min": 5000},
                hyper={
                    "dim": int(frozen_mod.dim),
                    "heads": int(m_np["heads"]),
                    "layers": int(len(m_np["layers"])),
                    "ffn": int(m_np["ffn"]),
                    "epochs": 0,
                    "lr": args.rank_lr,
                    "out": str(args.out),
                },
            )

        # ---------------- Stage 1.5：零參數連續校準（C0 vs C1 vs C2，全 9 分桶）
        stages["cal"] = "running"
        live.update(state="calibrating", phase="Stage 1.5 連續校準（C0 vs C1 vs C2）", stages=stages)
        cal_data = build_depth_bucket_cal_samples(
            cal_rows, d["offs"], d["tags"], d["oov_offs"], d["oov"],
            d["ratings"], has_flag, max_heat, all_eras, V, O, frozen_mod.pad_id,
            seed=args.seed + 1500, max_per_bucket=180 if dry else 1200,
        )
        cal_res = fit_continuous_calibration(
            frozen_mod, cal_data, d["offs"], d["tags"], group_of_tag, V, torch, device, cal_mode_arg=args.cal_mode
        )
        stages["cal"] = "done"
        print(
            f"[V9 Cal] C0={cal_res['comparison']['c0']['overall_nll']:.3f} | "
            f"C1={cal_res['comparison']['c1']['overall_nll']:.3f} | "
            f"C2={cal_res['comparison']['c2']['overall_nll']:.3f} -> chosen={cal_res['chosen']}",
            flush=True,
        )
        live.update(stages=stages, v9_cal=cal_res["comparison"], v9_cal_chosen=cal_res["chosen"])

        # ---------------- Stage 2A：Salience Rank Residual Head（FP16 ~64 KiB）
        rank_res = None
        if not args.skip_rank:
            stages["stage2a"] = "running"
            live.update(state="training", phase="Stage 2A 輕重排序頭（凍結主幹）", stages=stages)
            rank_res = train_stage2a_salience_rank(
                frozen_mod, m_np, cal_res, train_rows, d["offs"], d["tags"], d["oov_offs"], d["oov"],
                d["ratings"], has_flag, max_heat, all_eras, d["image_ids"], group_of_tag,
                sal_w_np, skel_mask_np, tag_info, args, live, torch, device,
            )
            stages["stage2a"] = "done"
            live.update(stages=stages, v9_stage2a=rank_res["summary"])

        # ---------------- Stage 2B：選配 Pair Compatibility Head（FP16 ~96 KiB）
        pair_res = None
        if args.train_pair:
            stages["stage2b"] = "running"
            live.update(state="training", phase="Stage 2B Pair 蒸餾（凍結主幹）", stages=stages)
            pair_res = train_stage2b_pair_head(
                frozen_mod, train_rows, d["offs"], d["tags"],
                d["ratings"], has_flag, max_heat, all_eras, skel_mask_np, tag_shown_heat,
                args, live, torch, device,
            )
            stages["stage2b"] = "done"
            live.update(stages=stages, v9_stage2b=pair_res["summary"])

        # ---------------- 留出集 Test 驗收 + 匯出 version 7 .npz + 放行門檻判定
        stages["export"] = "running"
        live.update(state="evaluating", phase="留出集 Test 驗收與匯出 version 7", stages=stages)
        test_eval = evaluate_v9_on_test(
            frozen_mod, m_np, cal_res, rank_res, pair_res, test_rows,
            d["offs"], d["tags"], d["oov_offs"], d["oov"], d["ratings"], has_flag, max_heat, all_eras,
            group_of_tag, skel_mask_np, tag_shown_heat, args.seed, dry, torch, device,
        )
        v9_meta = {
            "spec": "V9 Architecture Specification v1.1 (3-Way Consensus)",
            "run_id": args.run_id,
            "stage2_only": args.stage2_only,
            "base_model": str(stage1_npz),
            "teacher_parity_err": round(parity_err, 7),
            "cal_chosen": cal_res["chosen"],
            "cal_comparison": cal_res["comparison"],
            "stage2a": rank_res["summary"] if rank_res else None,
            "stage2b": pair_res["summary"] if pair_res else None,
            "test_eval": test_eval,
        }
        sz_mib = export_v7_npz(
            stage1_npz, args.out, cal_res, group_of_tag, rank_res, pair_res, v9_meta, allow_web_out=args.allow_web_out
        )

        # 動態驗證 tag_completer._load_model 與 complete() 正常跑通 version 7
        m_v7 = tc._load_model(args.out)
        smoke_items = []
        smoke_ok = False
        if m_v7 is not None and int(m_v7.get("version", 0)) == VERSION:
            smoke = tc.complete(["1girl", "rain"], limit=10, chain=True, seed=7, rating="general", heat="tease", model_path=args.out)
            smoke_items = list(smoke.get("items") or ())
            smoke_ok = bool(smoke.get("available")) and len(smoke_items) > 0

        total_secs = time.monotonic() - t_all
        tc_cal = test_eval["cal"]
        cal_gate_ok = (tc_cal["chosen_nll"] <= tc_cal["c0_nll"] + 1e-6) and (tc_cal["max_bucket_regression"] <= 0.35)
        gates = {
            "npz_under_32mib": {"pass": sz_mib <= 32.0, "val": f"{sz_mib:.2f} MiB", "target": "≤ 32 MiB"},
            "teacher_parity": {"pass": parity_err <= 1e-4, "val": f"{parity_err:.2e}", "target": "≤ 1e-4"},
            "test_cal_non_regression": {
                "pass": cal_gate_ok,
                "val": f"{tc_cal['chosen']} Test NLL {tc_cal['chosen_nll']:.3f} vs C0 {tc_cal['c0_nll']:.3f} (最差桶 {tc_cal['max_bucket_regression']:+.3f})",
                "target": "Test ≤ C0 且單桶惡化 ≤ 0.35",
            },
            "v7_load_smoke": {
                "pass": smoke_ok,
                "val": f"v{m_v7['version'] if m_v7 else 0} / {len(smoke_items)} items",
                "target": "version 7 推論正常",
            },
        }
        if "rank" in test_eval:
            tr = test_eval["rank"]
            gates["test_skel_lift"] = {
                "pass": (
                    (tr["skel_top10_after"] >= tr["skel_top10_before"])
                    and (tr["recall10_after"] >= tr["recall10_before"] - 0.003)
                    and (tr["recall20_after"] >= tr["recall20_before"] - 0.005)
                ),
                "val": (
                    f"Test 骨架 {100*tr['skel_top10_before']:.1f}%→{100*tr['skel_top10_after']:.1f}% | "
                    f"R@10 {100*tr['recall10_before']:.1f}%→{100*tr['recall10_after']:.1f}% | "
                    f"R@20 {100*tr['recall20_before']:.1f}%→{100*tr['recall20_after']:.1f}%"
                ),
                "target": "Test 骨架提升且 R@10 降幅 ≤ 0.3%、R@20 降幅 ≤ 0.5%",
            }
        if "pair" in test_eval:
            tp = test_eval["pair"]
            gates["test_pair_beats_zero"] = {
                "pass": tp["mae_all"] < tp["mae_zero"],
                "val": f"Test MAE {tp['mae_all']:.4f} vs zero {tp['mae_zero']:.4f}",
                "target": "Test MAE < zero-baseline",
            }

        all_passed = all(g["pass"] for g in gates.values())
        rep = {
            "version": VERSION,
            "run_id": args.run_id,
            "dry_run": dry,
            "strict_gates": strict_gates,
            "gates_passed": all_passed,
            "out": str(args.out),
            "size_mib": round(sz_mib, 3),
            "total_secs": round(total_secs, 1),
            "gates": gates,
            "test_eval": test_eval,
            "meta": v9_meta,
        }
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_bytes(v8._dumps(rep).encode("utf-8"))
        stages["export"] = "done" if all_passed else "error"
        final_state = "done" if (all_passed or not strict_gates) else "gate_failed"
        live.update(
            state=final_state,
            phase="V9 完成（門檻全過）" if all_passed else "V9 門檻未過（禁止上線）",
            stages=stages,
            out=str(args.out),
            size_mib=round(sz_mib, 3),
            report=str(args.report),
            v9_gates=gates,
            v9_test_eval=test_eval,
            total_secs=round(total_secs, 1),
            eta_sec=0,
        )
        print(f"\n[EXPORT v9] {args.out} ({sz_mib:.2f} MiB, version={VERSION}) in {total_secs:.1f}s | gates_passed={all_passed}", flush=True)
        for gk, gv in gates.items():
            print(f"  [gate {'PASS' if gv['pass'] else 'FAIL'}] {gk}: {gv['val']} (target: {gv['target']})", flush=True)
        print(f"[report] {args.report}", flush=True)
        if not all_passed and strict_gates:
            print("[ERROR] V9 留出集門檻未全數通過，以 exit code 2 攔截（不應覆蓋 web/tag_completer.npz）", file=sys.stderr, flush=True)
            sys.exit(2)
    except Exception as exc:
        tb = traceback.format_exc()
        print(tb, file=sys.stderr, flush=True)
        live.update(state="error", phase="發生錯誤", error=f"{type(exc).__name__}: {exc}\n{tb}")
        raise
    finally:
        live.close()


if __name__ == "__main__":
    main()
