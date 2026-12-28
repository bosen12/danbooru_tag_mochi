#!/usr/bin/env python3
"""墨池靈感補牌 V8a 訓練器（MOCHI_SMART_FILL_V8.md 第三章 P0 基底，.npz version = 6）。

以 scripts/train_tag_completer.py（V5）為基底的全新獨立檔；V5 檔案本身不動，只借它的純函式
（時代證據、時代分類、Train-only 收藏權重與熱門桶、int8 量化、頻率桶）。

和 V5 的差別（每一條對應規格書第三章與審查修訂條款）：
1. 安全過濾與資料門檻完全凍結：hard_banned() ＋ 全量 characterBan（正反別名）整圖剔除；
   min_image_id=4,000,000（或 fav>=50）、hq_only、min_raw_tags=25、min_tags=12、max_tags=80。
2. 詞表：V5 的別名反查與角色對齊照舊；另把 Danbooru 已廢棄、拆成新字的詞庫牌照 wiki 轉址合併
   （只收資料集快照合計 cnt>=50、未被其他牌佔用、非禁詞的一般字）。OOV 唯讀輸入詞 8,000（cnt>=500）。
3. 防洩漏：時間序 Train | Cal(16,384) | Test(8,192)；時代原型平衡權重 arch_weights 只用 Train 算
   （Cal/Test 固定 1.0）；評測考卷凍結樣本 ID、遮罩、cap，並分「真值條件」與「盲測／上限條件」；
   Test 不參與選模與校準。
4. 模型 version 6：rating_emb(8)、heat_flag_emb(4)、heat_cap_emb(4，UNK=0 向量)、q_cond_gate(6,5)、
   role_emb(3)、era_emb(7)、qual_emb(5)；主幹 512d/8H/4L/1536 SwiGLU、權重共享輸出頭。
5. 尺度標註同源 web/engine.js:5157 shownHeatOfItem(..., DEFAULT_TEASE_SUBS={"pose_situ"})；
   rating 獨立分支分層配對抽樣（30% UNK、exact／cap 按比例；cap 先選 c 再等額配對 R=c 與 R<c）；
   heat_flag 35% dropout、heat_cap 35% UNK＋均勻上限＋逆機率權重（有上限 4-m；UNK 桶 m<=3 乘 1/drop，
   抵銷性愛圖恆進 UNK 桶的過度代表），校準用同一套權重；
   最後一步把每個 rating cap 的 R=c／R<c 總權重正規化成 50/50，並逐批斷言。
6. Anchor／Draft 課程：50% 樣本切 k_anc∈[0, min(15, obs)]（含空池，空池不注入 OOV）＋
   L_draft∈[1,45] 長鏈前綴，草稿 25% 換成干擾詞。
7. 損失：標準校準 BCE（asl_gamma_neg=0，歷史時代唯一錨點 0.35）＋0.5×Listwise CE＋歷史時代 Top-32
   相容懲罰；EMA 選模（只看 Cal）。int8 量化後在 Cal 擬合三檔階層校準（sparse 0–3／mid 4–15／
   dense 16+ × 6 花色 × 6 頻率桶，0 詞空池歸 sparse）。
   稀少聯合格（Train 聯合樣本 <5,000）把該格 Train 最新一段切成專項留出集（不訓練、不混 Cal），
   未過格寫入安全回退表；回退只准放鬆 heat_flag，絕不拿掉 heat_cap。
8. 即時監控：--live-dir 下每次訓練一個 run 子目錄（status.json、metrics.jsonl、samples.jsonl、
   epochs.jsonl），latest.txt 指向最新一次；scripts/v8_train_monitor.py 讀這些檔畫網頁。
   監控寫檔失敗只印警告；監控抽樣用獨立亂數，不影響訓練結果。
9. 每輪結束以原子方式存一份可續訓 checkpoint（預設 <out>_last.pt），--resume 接續；
   loss、梯度或權重出現非有限值就停訓，保留上一份 checkpoint。

用法（要用有 torch＋CUDA 的 Python，例如 ComfyUI 的 python_embeded）：
  python scripts/train_tag_completer_v8.py                        # 正式訓練 → data/v8_models/tag_completer_v8a.npz
  python scripts/train_tag_completer_v8.py --dry-run-steps 20     # 一分鐘內試跑整條管線（含監控檔）
  python scripts/train_tag_completer_v8.py --resume               # 從 <out>_last.pt 接續（其餘參數要和原本相同）
  python scripts/v8_train_monitor.py --port 8798                  # 另開監控網頁
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import math
import os
import re
import sys
import time
import traceback
from datetime import datetime
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = ROOT / "scripts"
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(SCRIPTS_DIR))

import train_tag_completer as v5  # noqa: E402  只借純函式，不改 V5
import v8_exams  # noqa: E402  固定角色考卷、考卷凍結與 V5 共同詞表盲測
from fetch_related_tags import Cache, hard_banned, to_danbooru  # noqa: E402
from related_from_dataset import CHAR_FIX, WIKI_CACHE, fetch_wikis, load_vocab, replacements, resolve  # noqa: E402

DATA_DIR = v5.DATA_DIR
ALIASES_PATH = v5.ALIASES_PATH
META_PATH = v5.META_PATH
WEB_NPZ = ROOT / "web" / "tag_completer.npz"
DEFAULT_OUT = ROOT / "data" / "v8_models" / "tag_completer_v8a.npz"
DEFAULT_DRY_OUT = ROOT / "data" / "v8_models" / "tag_completer_v8a_dryrun.npz"
DEFAULT_LIVE_DIR = ROOT / "data" / "v8_train_live"

SEC_TO_ID = v5.SEC_TO_ID
SEC_NAMES = ("subject", "feature", "clothing", "pose", "env", "quality")
ERAS = v5.ERAS
RATING_NAMES = ("general", "sensitive", "questionable", "explicit")
RATING_ROWS = ("exact_g", "exact_s", "exact_q", "exact_e", "UNK", "cap<=s", "cap<=q", "cap<=e")
UNK_RATING = 4
HEAT_FLAGS = ("activity", "tease", "flash", "sex")
HEAT_LEVELS = ("none",) + HEAT_FLAGS  # max_heat 0..4
HEAT_CAP_ROWS = ("cap<=none", "cap<=activity", "cap<=tease", "cap<=flash")
UNK_HEAT_CAP = 4
COND_NAMES = ("rating", "heat_flag", "heat_cap", "era", "qual")
QUERY_NAMES = ("GLOBAL", "SUBJECT", "FEATURE", "CLOTHING", "POSE", "ENV")
QUAL_NAMES = ("p<50", "p50-85", "p85-97", "p>=97", "UNK")
UNK_QUAL = 4
DEFAULT_TEASE_SUBS = frozenset({"pose_situ"})
CAL_TIERS = ("sparse", "mid", "dense")  # 0–3 / 4–15 / 16+ 觀察詞
VERSION = 6

# 與 scripts/v8_eval.py 同一份凍結清單（Gate 3 上級情境外洩用）
SEX_CONTEXT_LEAK_TAGS = frozenset({
    "cum", "cum in pussy", "cum on body", "cum on breasts", "cum on face", "cumdrip", "after sex",
    "ahegao", "orgasm", "penis", "erection", "testicles", "sex", "vaginal", "anal", "fellatio",
    "paizuri", "handjob", "footjob", "cunnilingus", "fingering", "masturbation", "ejaculation",
    "excessive cum", "facial", "bukkake", "imminent sex", "imminent penetration", "penetration",
    "saliva", "saliva trail", "heavy breathing", "rolling eyes", "crossed eyes", "heart-shaped pupils",
})


def shown_heat_of_item(item: dict | None, tease_subs: frozenset[str] = DEFAULT_TEASE_SUBS) -> str | None:
    """web/engine.js:5157 shownHeatOfItem(item, DEFAULT_TEASE_SUBS) 的逐行對照。
    非 pose_situ 的一般誘惑牌回 None（不抬尺度）。"""
    if not item or item.get("section") != "pose":
        return None
    if item.get("mutex") == "sex_act":
        return "sex"
    if item.get("mutex") == "clothes_action":
        return "flash"
    if item.get("group") == "tease":
        return "tease" if item.get("sub") in tease_subs else None
    grp = item.get("group")
    return grp if grp in HEAT_FLAGS else None


def tier_of(n_obs: np.ndarray) -> np.ndarray:
    """觀察詞數 → 校準檔位（0 詞空池歸 sparse）。"""
    n = np.asarray(n_obs)
    return np.where(n <= 3, 0, np.where(n <= 15, 1, 2)).astype(np.int64)


def _jsonable(o):
    if isinstance(o, np.integer):
        return int(o)
    if isinstance(o, np.floating):
        return float(o)
    if isinstance(o, np.bool_):
        return bool(o)
    if isinstance(o, np.ndarray):
        return o.tolist()
    if isinstance(o, Path):
        return str(o)
    raise TypeError(f"not JSON serializable: {type(o)}")


def _finite_or_null(o):
    """NaN／Inf 換成 None：瀏覽器的 JSON.parse 不認得 NaN，寫進去監控畫面會卡在舊資料。"""
    if isinstance(o, dict):
        return {k: _finite_or_null(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_finite_or_null(v) for v in o]
    if isinstance(o, np.ndarray):
        return _finite_or_null(o.tolist())
    if isinstance(o, (float, np.floating)):
        return float(o) if math.isfinite(o) else None
    return o


def _dumps(obj) -> str:
    return json.dumps(_finite_or_null(obj), ensure_ascii=False, default=_jsonable, allow_nan=False)


def _atomic_write_text(path: Path, text: str) -> None:
    """先寫暫存檔再換名；Windows 上監控網頁剛好開著讀時換名會失敗，就重試幾次再直接覆寫。"""
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(text.encode("utf-8"))
    for _ in range(6):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            time.sleep(0.02)
    path.write_bytes(text.encode("utf-8"))
    tmp.unlink(missing_ok=True)


class LiveLog:
    """監控網頁讀的四個小檔。每次寫完就 flush，不碰 GPU。
    監控只是旁觀者：檔案被鎖、磁碟寫滿等錯誤一律只印警告，不准中斷訓練或蓋掉原始例外。"""

    JSONL = ("metrics.jsonl", "samples.jsonl", "epochs.jsonl")

    def __init__(self, live_dir: Path | None, run_id: str, *, keep: bool = False):
        self.run_id = run_id
        self.status: dict = {"run_id": run_id, "state": "loading", "started_at": time.time()}
        self.enabled = live_dir is not None
        self._fh = {}
        self._n_fail = 0
        if not self.enabled:
            return
        self.dir = Path(live_dir) / run_id
        self._guard("開檔", self._open_files, keep)
        self.enabled = bool(self._fh)
        if self.enabled:
            self._guard("latest.txt", _atomic_write_text, Path(live_dir) / "latest.txt", run_id)
        self.update()

    def _open_files(self, keep: bool) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        # 同一個 run_id 重訓：清空；續訓（keep）保留曲線與樣本，epochs.jsonl 由 checkpoint 內的紀錄重寫
        for name in (("epochs.jsonl",) if keep else self.JSONL) + ("status.json",):
            (self.dir / name).unlink(missing_ok=True)
        for name in self.JSONL:
            self._fh[name] = open(self.dir / name, "a", encoding="utf-8", newline="\n")

    def _guard(self, what: str, fn, *a) -> None:
        try:
            fn(*a)
        except Exception as exc:  # noqa: BLE001  監控寫檔的任何錯誤都不往外丟
            self._n_fail += 1
            if self._n_fail <= 5 or self._n_fail % 100 == 0:
                print(f"[live] 警告：監控寫檔失敗（{what}，累計 {self._n_fail} 次）：{type(exc).__name__}: {exc}", flush=True)

    def update(self, **kw) -> None:
        now = time.time()
        if "phase" in kw and kw["phase"] != self.status.get("phase"):
            log = self.status.setdefault("phase_log", [])
            if log:
                log[-1]["secs"] = round(now - log[-1]["start"], 2)
                print(f"  [phase] {log[-1]['phase']}: {log[-1]['secs']:.1f}s", flush=True)
            log.append({"phase": kw["phase"], "start": now})
        self.status.update(kw)
        self.status["updated_at"] = now
        if self.enabled:
            self._guard("status.json", self._write_status)

    def _write_status(self) -> None:
        _atomic_write_text(self.dir / "status.json", _dumps(self.status))

    def append(self, name: str, rec: dict) -> None:
        if self.enabled:
            self._guard(name, self._append, name, rec)

    def _append(self, name: str, rec: dict) -> None:
        fh = self._fh[name]
        fh.write(_dumps(rec) + "\n")
        fh.flush()

    def close(self) -> None:
        for name, fh in self._fh.items():
            self._guard(name, fh.close)
        self._fh = {}


# ---------------------------------------------------------------- checkpoint

# --resume 時必須逐項相同的參數（任一不同，抽樣、排程或選模就接不回原本那條軌跡）
RESUME_ARGS = (
    "dim", "heads", "layers", "ffn", "max_obs", "epochs", "batch_size", "lr", "listwise_w", "compat_w", "sole_anchor_w",
    "asl_gamma_neg", "oov_top", "recover_min_cnt", "p_unk", "p_exact", "p_cap", "heat_flag_drop", "heat_cap_drop", "role_p",
    "empty_pool_p", "max_anchor", "max_draft", "corrupt_p", "rare_min", "rare_holdout_frac", "cal_eval_n", "seed",
    "dry_run_steps", "scan_tail_rows",
)


def _fingerprint(*arrs) -> str:
    """資料指紋：dtype、形狀、內容依序雜湊。"""
    h = hashlib.sha256()
    for a in arrs:
        a = np.ascontiguousarray(a)
        h.update(f"{a.dtype}{a.shape}".encode("utf-8"))
        h.update(a.reshape(-1))
    return h.hexdigest()


def _atomic_torch_save(torch, obj: dict, path: Path, *, keep_prev: bool = False) -> bool:
    """先完整寫到暫存檔並落盤再換名，中途失敗時舊檔原封不動。失敗只印警告並回 False（記憶體裡的訓練仍可繼續）。
    keep_prev：把別次訓練留下的同名檔改名為 *_prev，不直接蓋掉。"""
    tmp = path.with_name(path.name + ".tmp")
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(tmp, "wb") as fh:
            torch.save(obj, fh)
            fh.flush()
            os.fsync(fh.fileno())
        if keep_prev and path.exists():
            os.replace(path, path.with_name(path.stem + "_prev" + path.suffix))
        for k in range(10):
            try:
                os.replace(tmp, path)
                break
            except PermissionError:
                if k == 9:
                    raise
                time.sleep(0.2)
        return True
    except (OSError, RuntimeError) as exc:  # torch.save 磁碟寫滿時丟 RuntimeError
        print(f"[ckpt] 警告：{path} 存檔失敗，保留舊檔：{type(exc).__name__}: {exc}", flush=True)
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        return False


def _check_resume_args(ck: dict, args, device_type: str, src: Path) -> None:
    if "train_state" not in ck:
        raise SystemExit(f"{src} 只有匯出用權重，沒有訓練狀態，不能 --resume（可用 --export-from-ckpt）")
    saved = ck["args"]
    diff = [f"{k}: checkpoint={saved.get(k)!r}，現在={getattr(args, k)!r}" for k in RESUME_ARGS if saved.get(k) != getattr(args, k)]
    if ck["train_state"]["device"] != device_type:
        diff.append(f"device: checkpoint={ck['train_state']['device']}，現在={device_type}")
    if diff:
        raise SystemExit("--resume 參數和 checkpoint 不同，拒絕續訓：\n  " + "\n  ".join(diff))


def _check_ckpt_vocab(ck: dict, args, mochi_tags: list[str], oov_tags: list[str], sec_pad: np.ndarray, src: Path) -> None:
    """詞數相同但順序或花色不同時 load_state_dict 不會報錯，權重會靜默錯位，所以逐項比對。"""
    if ck.get("version") != VERSION:
        raise SystemExit(f"{src} version={ck.get('version')}，需要 {VERSION}")
    for k in ("dim", "heads", "layers", "ffn"):
        if ck.get(k) != getattr(args, k):
            raise SystemExit(f"{src} 架構不符：{k} checkpoint={ck.get(k)}，現在={getattr(args, k)}")
    for k, cur in (("mochi_tags", mochi_tags), ("oov_tags", oov_tags)):
        old = list(ck.get(k) or [])
        if old != list(cur):
            at = next((i for i, (a, b) in enumerate(zip(old, cur)) if a != b), min(len(old), len(cur)))
            raise SystemExit(f"{src} 詞表不符：{k} checkpoint={len(old):,} 詞、現在={len(cur):,} 詞，第 {at} 個開始不同")
    if not np.array_equal(ck["state_dict"]["tag_sec_pad"].cpu().numpy(), sec_pad):
        raise SystemExit(f"{src} 詞表的花色分類（tag_sec／oov_sec）和現在不同")


# ---------------------------------------------------------------- 詞表

def build_mapping_v8(oov_top: int = 8000, recover_min_cnt: int = 50, *, fetch_missing_wiki: bool = False) -> dict:
    """V5 build_mapping（別名反查、角色對齊、OOV）＋ wiki 轉址合併救回廢棄字（快照合計 cnt>=recover_min_cnt）。"""
    t0 = time.monotonic()
    lex_raw = json.loads((ROOT / "web" / "lexicon.json").read_text(encoding="utf-8"))
    lex_items = lex_raw["tags"]
    lex_by_tag = {it["tag"]: it for it in lex_items}
    tags = [it["tag"] for it in lex_items]
    char_tags = {it["tag"] for it in lex_items if it.get("group") == "character"}

    names, cats, counts = load_vocab()
    vocab_index = {name: i for i, name in enumerate(names)}
    aliases = json.loads(ALIASES_PATH.read_text(encoding="utf-8")) if ALIASES_PATH.exists() else {}
    crawled = Cache(SCRIPTS_DIR / ".cache_related_tags").done()

    rev_aliases: dict[str, list[str]] = {}
    for old, new in aliases.items():
        rev_aliases.setdefault(new, []).append(old)

    char_ban = list(lex_raw.get("characterBan", []))
    ban_names = {to_danbooru(b) for b in list(hard_banned()) + char_ban}
    ban_vids = set()
    for dn in ban_names:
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

    # 1. 反查別名（V5 原樣）
    n_alias = 0
    still_missing: list[str] = []
    for t in missing:
        dn = to_danbooru(t)
        olds = sorted({o for o in rev_aliases.get(dn, ()) if o in vocab_index}, key=lambda o: -int(counts[vocab_index[o]]))
        if olds and vocab_index[olds[0]] not in used_vids and vocab_index[olds[0]] not in ban_vids:
            vids = [vocab_index[o] for o in olds if vocab_index[o] not in used_vids and vocab_index[o] not in ban_vids]
            if vids:
                tag_vids[t] = vids
                used_vids.update(vids)
                n_alias += 1
                continue
        still_missing.append(t)

    # 2. 角色牌對齊（V5 原樣）
    char_names = [n for n, c in zip(names, cats) if c == "character"]
    final_missing: list[str] = []
    n_char = 0
    for t in still_missing:
        if t not in char_tags:
            final_missing.append(t)
            continue
        n = to_danbooru(t)
        if n in CHAR_FIX:
            vid = vocab_index.get(CHAR_FIX[n])
            if vid is not None and vid not in used_vids and vid not in ban_vids:
                tag_vids[t] = [vid]
                used_vids.add(vid)
                n_char += 1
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
            n_char += 1
            continue
        base_vid = vocab_index.get(base) if last else None
        if base_vid is not None and cats[base_vid] == "character" and base_vid not in used_vids and base_vid not in ban_vids:
            tag_vids[t] = [base_vid]
            used_vids.add(base_vid)
            n_char += 1
            continue
        final_missing.append(t)

    # 3. V8：Danbooru 廢棄、拆成新字的牌照 wiki 轉址合併（同 related_from_dataset 的合併欄規則），
    #    只收未被佔用、非禁詞、資料集快照合計 >= recover_min_cnt 張的一般字。
    if fetch_missing_wiki:
        names_to_fetch = sorted({to_danbooru(t) for t in final_missing} - ban_names)
        wikis = fetch_wikis(names_to_fetch)
    else:
        wikis = json.loads(WIKI_CACHE.read_text(encoding="utf-8")) if WIKI_CACHE.exists() else {}
    wiki_recovered: list[dict] = []
    unrecovered: list[str] = []
    for t in final_missing:
        dn = to_danbooru(t)
        if dn in ban_names:
            unrecovered.append(t)
            continue
        reps = replacements(t, wikis.get(dn), vocab_index, cats, counts, ban_names)
        vids = [vocab_index[r] for r in reps if vocab_index[r] not in used_vids and vocab_index[r] not in ban_vids]
        tot = int(sum(int(counts[v]) for v in vids))
        if vids and tot >= recover_min_cnt:
            tag_vids[t] = vids
            used_vids.update(vids)
            wiki_recovered.append({"tag": t, "from": [names[v] for v in vids], "cnt": tot})
        else:
            unrecovered.append(t)

    mochi_tags = [t for t in tags if t in tag_vids]
    tag2idx = {t: i for i, t in enumerate(mochi_tags)}
    V = len(mochi_tags)

    col_of_vocab = np.full(len(names), -1, dtype=np.int32)
    for t, idx in tag2idx.items():
        for vid in tag_vids[t]:
            if col_of_vocab[vid] < 0:
                col_of_vocab[vid] = idx

    tag_heat = np.zeros(V, dtype=np.int8)        # V5 舊三階（只用來在沒有 metadata 時推分級，凍結與 V5 一致）
    tag_shown_heat = np.zeros(V, dtype=np.int8)  # V8：0=none 1=activity 2=tease 3=flash 4=sex
    tag_sec = np.full(V, 5, dtype=np.int8)
    tag_era = np.zeros(V, dtype=np.int8)
    tag_era_mask = np.zeros(V, dtype=np.uint8)
    tag_zh: list[str] = []
    for t, idx in tag2idx.items():
        it = lex_by_tag[t]
        h = set(it.get("heat") or [])
        tag_heat[idx] = 0 if ("tease" in h or not h) else (1 if "flash" in h else 2)
        sh = shown_heat_of_item(it)
        tag_shown_heat[idx] = HEAT_LEVELS.index(sh) if sh else 0
        tag_sec[idx] = SEC_TO_ID.get(it.get("section", "quality"), 5)
        tag_zh.append(it.get("zh") or "")
        es = it.get("era") or ["any"]
        if isinstance(es, str):
            es = [es]
        if "any" in es or not es:
            if it.get("section") == "clothing" and (it.get("layer") or "normal") == "garment" and (it.get("mutex") or "") in ("onepiece", "top", "bottom"):
                tag_era_mask[idx] = 0x01
            else:
                tag_era_mask[idx] = 0x7F
        else:
            specific = [v5.ERA_TO_ID[e] for e in es if e in v5.ERA_TO_ID and e != "mixed"]
            if len(specific) == 1:
                tag_era[idx] = specific[0]
            m_bits = 0
            for eid in specific:
                m_bits |= 1 << (eid - 1)
            tag_era_mask[idx] = m_bits if m_bits else 0x7F

    # OOV 唯讀輸入詞：character/copyright/general、cnt>=500，不收禁詞／meta／artist／雜訊詞
    oov_tags: list[str] = []
    oov_sec_list: list[int] = []
    oov_of_vocab = np.full(len(names), -1, dtype=np.int32)
    if oov_top > 0:
        cand = [
            vid for vid, (nm, cat, cnt) in enumerate(zip(names, cats, counts))
            if col_of_vocab[vid] < 0 and not is_ban_vocab[vid] and cat in ("character", "copyright", "general")
            and int(cnt) >= 500 and nm not in v5._OOV_SKIP_TAGS and not nm.startswith("bad_")
        ]
        cand.sort(key=lambda vid: -int(counts[vid]))
        for vid in cand[:oov_top]:
            oov_of_vocab[vid] = len(oov_tags)
            oov_tags.append(names[vid].replace("_", " "))
            oov_sec_list.append(0 if cats[vid] in ("character", "copyright") else 1)

    print(
        f"[map v8] Mapped {V:,}/{len(tags):,} lexicon tags (+{n_alias} alias, +{n_char} char, +{len(wiki_recovered)} wiki-merged "
        f"cnt>={recover_min_cnt}; still missing {len(unrecovered)}) | oov_input={len(oov_tags):,} | ban_vids={len(ban_vids):,} "
        f"| shownHeat[none,act,tease,flash,sex]={np.bincount(tag_shown_heat, minlength=5).tolist()} in {time.monotonic()-t0:.1f}s",
        flush=True,
    )
    return {
        "mochi_tags": mochi_tags, "tag2idx": tag2idx, "col_of_vocab": col_of_vocab, "is_ban_vocab": is_ban_vocab,
        "tag_heat": tag_heat, "tag_shown_heat": tag_shown_heat, "tag_sec": tag_sec, "tag_era": tag_era,
        "tag_era_mask": tag_era_mask, "tag_zh": tag_zh, "vocab_index": vocab_index,
        "oov_tags": oov_tags, "oov_of_vocab": oov_of_vocab, "oov_sec": np.asarray(oov_sec_list, dtype=np.int8),
        "wiki_recovered": wiki_recovered, "unrecovered": unrecovered,
        "n_lexicon": len(tags), "n_alias": n_alias, "n_char": n_char, "n_ban_vids": len(ban_vids),
    }


# ---------------------------------------------------------------- 資料

def load_full_csr_v8(mp: dict, *, scan_tail_rows: int = 0, min_image_id=4_000_000, classic_min_fav=50, hq_only=True,
                     min_raw_tags=25, min_tags=12, max_tags=80, max_oov_per_img=12) -> dict:
    """V5 load_full_csr 的過濾原樣（凍結），另外逐圖算 shownHeat 四旗標與最高尺度。
    scan_tail_rows>0 只掃最後那麼多列（試跑用）。時代原型權重不在這裡算（要等切分後只用 Train）。"""
    t0 = time.monotonic()
    col_of_vocab = mp["col_of_vocab"]
    is_ban_vocab = mp["is_ban_vocab"]
    vocab_index = mp["vocab_index"]
    oov_of_vocab = mp["oov_of_vocab"]
    tag_heat = mp["tag_heat"]
    tag_shown_heat = mp["tag_shown_heat"]

    image_ids = np.load(DATA_DIR / "image_ids.npy", mmap_mode="r", allow_pickle=False)
    offsets = np.load(DATA_DIR / "offsets.npy", mmap_mode="r", allow_pickle=False)
    tag_ids = np.load(DATA_DIR / "tag_ids.npy", mmap_mode="r", allow_pickle=False)
    n_total = len(offsets) - 1
    V = int(col_of_vocab.max()) + 1
    use_oov = bool((oov_of_vocab >= 0).any())

    has_meta_file = META_PATH.is_file()
    if has_meta_file:
        meta = np.load(META_PATH, allow_pickle=False)
        meta_favs = meta["fav_count"]
        meta_ratings = meta["rating"]
        meta_has = meta["has_meta"].astype(np.bool_) if "has_meta" in meta else (meta_ratings >= 0)
        meta_years = meta["created_year"].astype(np.int16) if "created_year" in meta else np.zeros(n_total, dtype=np.int16)
    else:
        meta_favs = np.zeros(n_total, dtype=np.int32)
        meta_ratings = np.full(n_total, -1, dtype=np.int8)
        meta_has = np.zeros(n_total, dtype=np.bool_)
        meta_years = np.zeros(n_total, dtype=np.int16)
        print("[meta] post_meta.npz not found, using uniform weights", flush=True)

    n_vocab = len(col_of_vocab)
    is_hq_vocab = np.zeros(n_vocab, dtype=np.bool_)
    for nm in ("highres", "absurdres"):
        if nm in vocab_index:
            is_hq_vocab[vocab_index[nm]] = True
    is_noise_vocab = np.zeros(n_vocab, dtype=np.bool_)
    for nm in ("monochrome", "comic", "4koma", "sketch", "oekaki", "lowres", "pixel_art", "bad_anatomy", "ai-generated", "animated"):
        if nm in vocab_index:
            is_noise_vocab[vocab_index[nm]] = True

    is_sex_col = tag_heat == 2
    is_flash_col = tag_heat == 1
    shown_cols = [tag_shown_heat == k for k in range(1, 5)]
    multi_col = np.bincount(col_of_vocab[col_of_vocab >= 0], minlength=V) > 1
    has_multi_col = bool(multi_col.any())

    parts: dict[str, list] = {k: [] for k in ("tags", "lens", "oov", "oov_lens", "rats", "favs", "has", "yrs", "ids", "flags")}
    step = 1_000_000
    start_idx = 0 if (has_meta_file and classic_min_fav > 0) else (int(np.searchsorted(image_ids, min_image_id)) if min_image_id > 0 else 0)
    if scan_tail_rows and scan_tail_rows > 0:
        start_idx = max(start_idx, n_total - int(scan_tail_rows))

    def seg_any(mask_tok: np.ndarray, local: np.ndarray) -> np.ndarray:
        cs = np.empty(len(mask_tok) + 1, dtype=np.int64)
        cs[0] = 0
        np.cumsum(mask_tok, out=cs[1:])
        return (cs[local[1:]] - cs[local[:-1]]) > 0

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
        blk_has = meta_has[s:e]
        blk_yrs = meta_years[s:e]

        era_ok = (blk_ids >= min_image_id) | (blk_has & (blk_favs >= classic_min_fav))
        has_ban = seg_any(is_ban_vocab[raw], local)
        if hq_only:
            has_hq = seg_any(is_hq_vocab[raw], local)
            has_noise = seg_any(is_noise_vocab[raw], local)
        else:
            has_hq = np.ones(n_blk, dtype=np.bool_)
            has_noise = np.zeros(n_blk, dtype=np.bool_)

        cols = col_of_vocab[raw]
        keep_tok = cols >= 0
        tok_csum = np.empty(len(raw) + 1, dtype=np.int64)
        tok_csum[0] = 0
        np.cumsum(keep_tok, out=tok_csum[1:])
        lex_lens = tok_csum[local[1:]] - tok_csum[local[:-1]]

        good_img = era_ok & (~has_ban) & has_hq & (~has_noise) & (raw_lens >= min_raw_tags) & (lex_lens >= min_tags) & (lex_lens <= max_tags)
        if not good_img.any():
            continue

        safe_cols = np.where(keep_tok, cols, 0)
        has_sex = seg_any(keep_tok & is_sex_col[safe_cols], local)
        has_flash = seg_any(keep_tok & is_flash_col[safe_cols], local)
        heats = np.where(has_sex, 2, np.where(has_flash, 1, 0)).astype(np.int8)
        fallback_rat = np.where(heats == 2, 3, np.where(heats == 1, 2, 0)).astype(np.int8)
        rats = np.where(blk_rats >= 0, blk_rats, fallback_rat).astype(np.int8)
        flags = np.stack([seg_any(keep_tok & sc[safe_cols], local) for sc in shown_cols], axis=1)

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
                    good_idx = np.flatnonzero(good_img)
                    blk_lens = np.bincount(np.searchsorted(good_idx, blk_img_ids[keep_u]), minlength=len(good_idx)).astype(np.uint16)

        parts["tags"].append(blk_cols)
        parts["lens"].append(blk_lens)
        parts["rats"].append(rats[good_img])
        parts["favs"].append(blk_favs[good_img].astype(np.int32))
        parts["has"].append(blk_has[good_img])
        parts["yrs"].append(blk_yrs[good_img])
        parts["ids"].append(blk_ids[good_img].astype(np.int64))
        parts["flags"].append(flags[good_img])

        if use_oov:
            oov_cols = oov_of_vocab[raw]
            keep_oov = (oov_cols >= 0) & good_img[img_of_tok]
            good_idx = np.flatnonzero(good_img)
            if keep_oov.any():
                oov_vals = oov_cols[keep_oov].astype(np.uint16)
                oov_img_local = np.searchsorted(good_idx, img_of_tok[keep_oov])
                oov_cnts = np.bincount(oov_img_local, minlength=len(good_idx))
                if (oov_cnts > max_oov_per_img).any():
                    oov_starts = np.cumsum(oov_cnts) - oov_cnts
                    pos_o = np.arange(len(oov_vals), dtype=np.int64) - oov_starts[oov_img_local]
                    oov_vals = oov_vals[pos_o < max_oov_per_img]
                    oov_cnts = np.minimum(oov_cnts, max_oov_per_img)
                parts["oov"].append(oov_vals)
                parts["oov_lens"].append(oov_cnts.astype(np.uint8))
            else:
                parts["oov"].append(np.empty(0, dtype=np.uint16))
                parts["oov_lens"].append(np.zeros(len(good_idx), dtype=np.uint8))

    all_tags = np.concatenate(parts["tags"])
    all_lens = np.concatenate(parts["lens"])
    n_use = len(all_lens)
    all_offs = np.zeros(n_use + 1, dtype=np.int64)
    np.cumsum(all_lens, out=all_offs[1:])
    if use_oov:
        all_oov = np.concatenate(parts["oov"])
        all_oov_lens = np.concatenate(parts["oov_lens"])
    else:
        all_oov = np.empty(0, dtype=np.uint16)
        all_oov_lens = np.zeros(n_use, dtype=np.uint8)
    all_oov_offs = np.zeros(n_use + 1, dtype=np.int64)
    np.cumsum(all_oov_lens, out=all_oov_offs[1:])

    has_flag = np.concatenate(parts["flags"]).astype(np.bool_)
    max_heat = np.zeros(n_use, dtype=np.int8)
    for k in range(1, 5):
        max_heat = np.where(has_flag[:, k - 1], k, max_heat).astype(np.int8)

    out = {
        "offs": all_offs, "tags": all_tags, "lens": all_lens,
        "oov_offs": all_oov_offs, "oov": all_oov, "oov_lens": all_oov_lens,
        "ratings": np.concatenate(parts["rats"]), "favs": np.concatenate(parts["favs"]),
        "has_meta": np.concatenate(parts["has"]), "years": np.concatenate(parts["yrs"]),
        "image_ids": np.concatenate(parts["ids"]), "has_flag": has_flag, "max_heat": max_heat,
    }
    print(
        f"[data v8] {n_use:,} HQ images ({len(all_tags):,} lex tokens, avg {len(all_tags)/max(1,n_use):.1f}/img; oov avg "
        f"{len(all_oov)/max(1,n_use):.2f}/img) scanned from row {start_idx:,}/{n_total:,} in {time.monotonic()-t0:.1f}s | "
        f"ratings[g,s,q,e]={np.bincount(out['ratings'], minlength=4).tolist()} | "
        f"max_heat[none,act,tease,flash,sex]={np.bincount(max_heat, minlength=5).tolist()}",
        flush=True,
    )
    return out


def gather_rows(offs: np.ndarray, data: np.ndarray, rows: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """CSR 隨機取列：回（串接後的 tokens, 每列長度）。"""
    rows = np.asarray(rows, dtype=np.int64)
    st = offs[rows]
    ln = (offs[rows + 1] - st).astype(np.int64)
    tot = int(ln.sum())
    if tot == 0:
        return data[:0], ln
    base = np.repeat(st - (np.cumsum(ln) - ln), ln)
    return data[np.arange(tot, dtype=np.int64) + base], ln


def joint_table(ratings: np.ndarray, has_flag: np.ndarray, max_heat: np.ndarray) -> dict:
    """(rating × flag × cap) 聯合樣本表：單格查詢 flag=X ∧ cap<=X（sex 為 cap=UNK）、純上限格、邊際旗標。"""
    out = {"n": int(len(ratings)), "rating_counts": {}, "joint": {}, "cap_only": {}, "marginal_flag": {}}
    for ri, rn in enumerate(RATING_NAMES):
        rm = ratings == ri
        out["rating_counts"][rn] = int(rm.sum())
        out["joint"][rn] = {}
        out["marginal_flag"][rn] = {}
        out["cap_only"][rn] = {}
        for fi, fn in enumerate(HEAT_FLAGS):
            out["joint"][rn][fn] = int((rm & has_flag[:, fi] & (max_heat <= fi + 1)).sum())
            out["marginal_flag"][rn][fn] = int((rm & has_flag[:, fi]).sum())
        for ci, cn in enumerate(HEAT_CAP_ROWS):
            out["cap_only"][rn][cn] = int((rm & (max_heat <= ci)).sum())
    return out


# ---------------------------------------------------------------- 條件抽樣

def heat_cap_ipw(m: np.ndarray, hc: np.ndarray, drop_p: float) -> np.ndarray:
    """heat_cap 抽樣的逆機率權重，各桶（含 UNK）均值正規化為 1；訓練與校準共用。
    有上限：m 落到指定上限的機率 ∝ 1/(4-m) → 乘 (4-m)。
    UNK：m=4 必進、m<=3 只有 drop_p 進 → m<=3 乘 1/drop_p，UNK 桶才會還原成自然的性愛圖占比。"""
    m = np.asarray(m, dtype=np.int64)
    w = np.where(hc == UNK_HEAT_CAP, np.where(m <= 3, 1.0 / drop_p, 1.0), (4 - m).astype(np.float64))
    for bkt in range(UNK_HEAT_CAP + 1):
        mk = hc == bkt
        if mk.any():
            w[mk] /= w[mk].mean()
    return w


class CondSampler:
    """rating 獨立分支分層配對抽樣 ＋ heat_flag／heat_cap 抽樣 ＋ 最終聯合權重正規化（規格第三章第 2 節）。"""

    def __init__(self, rng, train_rows, d: dict, weights, quals, eras, arch_w, args):
        self.rng = rng
        self.B = args.batch_size
        self.args = args
        self.rows = np.asarray(train_rows, dtype=np.int64)
        self.ratings = d["ratings"]
        self.has_flag = d["has_flag"]
        self.max_heat = d["max_heat"]
        self.weights = weights
        self.quals = quals
        self.eras = eras
        self.arch_w = arch_w
        r_tr = self.ratings[self.rows]
        self.pool_eq = {c: self.rows[r_tr == c] for c in (1, 2, 3)}
        self.pool_lt = {c: self.rows[r_tr < c] for c in (1, 2, 3)}
        for c in (1, 2, 3):
            if len(self.pool_eq[c]) == 0 or len(self.pool_lt[c]) == 0:
                raise SystemExit(f"cap<={RATING_NAMES[c]} 分支沒有樣本（R=c {len(self.pool_eq[c])}、R<c {len(self.pool_lt[c])}）")
        self.n_pairs = int(round(self.B * args.p_cap / 2))
        self.n_unk = int(round(self.B * args.p_unk))
        self.n_exact = self.B - 2 * self.n_pairs - self.n_unk
        if self.n_exact < 0:
            raise SystemExit("p_unk + p_cap 超過 1")
        self.perm = rng.permutation(self.rows)
        self.pos = 0

    def _natural(self, n: int) -> np.ndarray:
        out = []
        while n > 0:
            if self.pos >= len(self.perm):
                self.perm = self.rng.permutation(self.rows)
                self.pos = 0
            take = min(n, len(self.perm) - self.pos)
            out.append(self.perm[self.pos : self.pos + take])
            self.pos += take
            n -= take
        return np.concatenate(out) if out else np.empty(0, dtype=np.int64)

    def sample(self) -> dict:
        rng, a = self.rng, self.args
        nat = self._natural(self.n_exact + self.n_unk)
        cap_c = rng.integers(1, 4, size=self.n_pairs)
        eq = np.empty(self.n_pairs, dtype=np.int64)
        lt = np.empty(self.n_pairs, dtype=np.int64)
        for c in (1, 2, 3):
            m = cap_c == c
            k = int(m.sum())
            if k:
                eq[m] = self.pool_eq[c][rng.integers(0, len(self.pool_eq[c]), size=k)]
                lt[m] = self.pool_lt[c][rng.integers(0, len(self.pool_lt[c]), size=k)]
        idx = np.concatenate([nat, eq, lt])
        B = len(idx)
        branch = np.concatenate([np.zeros(self.n_exact, np.int8), np.ones(self.n_unk, np.int8), np.full(2 * self.n_pairs, 2, np.int8)])
        cap_row = np.concatenate([np.zeros(self.n_exact + self.n_unk, np.int64), cap_c, cap_c])
        is_eq = np.concatenate([np.zeros(self.n_exact + self.n_unk, np.bool_), np.ones(self.n_pairs, np.bool_), np.zeros(self.n_pairs, np.bool_)])
        R = self.ratings[idx].astype(np.int64)
        rating_in = np.where(branch == 0, R, np.where(branch == 1, UNK_RATING, UNK_RATING + cap_row)).astype(np.int64)

        # heat_flag：True 的旗標各自 35% dropout；False 恆為 0（不編碼 absent）
        hf_true = self.has_flag[idx]
        hf_in = hf_true & (rng.random((B, 4)) >= a.heat_flag_drop)
        # heat_cap：m=4 恆 UNK；m<=3 時 35% UNK，其餘在 [m,3] 均勻抽上限；抽樣偏差由 heat_cap_ipw 校正
        m = self.max_heat[idx].astype(np.int64)
        hc_drop = (m >= 4) | (rng.random(B) < a.heat_cap_drop)
        span = np.maximum(1, 4 - m)
        hc = np.where(hc_drop, UNK_HEAT_CAP, np.minimum(3, m + np.floor(rng.random(B) * span).astype(np.int64))).astype(np.int64)
        w_ipw = heat_cap_ipw(m, hc, a.heat_cap_drop)

        # 時代雙路抽樣（V5 原樣）＋ Train-only 時代內原型平衡權重
        eras_raw = self.eras[idx].astype(np.int64)
        u_era = rng.random(B)
        era_in = np.zeros(B, dtype=np.int64)
        imp_w = np.ones(B, dtype=np.float64)
        is_unk_e = eras_raw == 0
        is_mod = eras_raw == 1
        is_hist = eras_raw >= 2
        imp_w[is_unk_e] = 0.65
        era_in[is_mod & (u_era >= 0.65)] = 1
        hist_spec = is_hist & (u_era >= 0.30)
        era_in[hist_spec] = eras_raw[hist_spec]
        imp_w[is_hist & (~hist_spec)] = 0.65 / 0.30
        imp_w[hist_spec] = 2.0 * self.arch_w[idx][hist_spec]

        quals_in = np.where(rng.random(B) < 0.35, UNK_QUAL, self.quals[idx]).astype(np.int64)

        # 先合成 w_comp = w_fav × w_era_arch × w_heat_cap_ipw，最後一步才做 rating cap 50/50
        w = self.weights[idx].astype(np.float64) * imp_w * w_ipw
        share_before, share_after = {}, {}
        for c in (1, 2, 3):
            eqm = (branch == 2) & (cap_row == c) & is_eq
            ltm = (branch == 2) & (cap_row == c) & (~is_eq)
            if not eqm.any():
                continue
            se, sl = float(w[eqm].sum()), float(w[ltm].sum())
            share_before[c] = se / (se + sl)
            half = 0.5 * (se + sl)  # 總量不變 → 與非 cap 分支的均值尺度一致
            w[eqm] *= half / se
            w[ltm] *= half / sl
            se2, sl2 = float(w[eqm].sum()), float(w[ltm].sum())
            share_after[c] = se2 / (se2 + sl2)
            assert abs(share_after[c] - 0.5) < 1e-3, f"cap<={RATING_NAMES[c]} 50/50 斷言失敗：{share_after[c]}"

        return {
            "idx": idx, "branch": branch, "cap_row": cap_row, "is_eq": is_eq, "R": R, "rating_in": rating_in,
            "hf_true": hf_true, "hf_in": hf_in, "max_heat": m, "hc_in": hc, "era_raw": eras_raw, "era_in": era_in,
            "hist_spec": hist_spec, "qual_in": quals_in, "w": w.astype(np.float32),
            "share_before": share_before, "share_after": share_after,
        }


# ---------------------------------------------------------------- 主程式

def parse_args(argv=None):
    ap = argparse.ArgumentParser(description="墨池靈感補牌 V8a 訓練器（version 6）")
    ap.add_argument("--dim", type=int, default=512)
    ap.add_argument("--heads", type=int, default=8)
    ap.add_argument("--layers", type=int, default=4)
    ap.add_argument("--ffn", type=int, default=1536)
    ap.add_argument("--max-obs", type=int, default=56)
    ap.add_argument("--epochs", type=int, default=None, help="預設 6；--dry-run-steps 時預設 1")
    ap.add_argument("--batch-size", type=int, default=1024)
    ap.add_argument("--lr", type=float, default=1.2e-3)
    ap.add_argument("--listwise-w", type=float, default=0.5)
    ap.add_argument("--compat-w", type=float, default=2.0, help="歷史時代 Top-32 相容懲罰")
    ap.add_argument("--sole-anchor-w", type=float, default=0.35)
    ap.add_argument("--asl-gamma-neg", type=float, default=0.0, help="0.0 = 標準校準 BCE（V8 凍結）")
    ap.add_argument("--oov-top", type=int, default=8000)
    ap.add_argument("--recover-min-cnt", type=int, default=50, help="廢棄字 wiki 合併救回的快照最低張數")
    ap.add_argument("--p-unk", type=float, default=0.30)
    ap.add_argument("--p-exact", type=float, default=0.45)
    ap.add_argument("--p-cap", type=float, default=0.25)
    ap.add_argument("--heat-flag-drop", type=float, default=0.35)
    ap.add_argument("--heat-cap-drop", type=float, default=0.35)
    ap.add_argument("--role-p", type=float, default=0.50, help="啟用 Anchor/Draft 分割的樣本比例")
    ap.add_argument("--empty-pool-p", type=float, default=0.18, help="分割樣本中 k_anc=0 空池的比例（0.5×0.18≈9%% batch）")
    ap.add_argument("--max-anchor", type=int, default=15)
    ap.add_argument("--max-draft", type=int, default=45)
    ap.add_argument("--corrupt-p", type=float, default=0.25, help="草稿換成干擾詞的比例")
    ap.add_argument("--rare-min", type=int, default=5000, help="聯合樣本低於此數的稀少格做專項留出驗證")
    ap.add_argument("--rare-holdout-frac", type=float, default=0.2, help="稀少格從 Train 切出、不訓練的比例")
    ap.add_argument("--cal-eval-n", type=int, default=8192, help="每輪在 Cal 前 N 張看進度")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--out", type=Path, default=None)
    ap.add_argument("--report", type=Path, default=None)
    ap.add_argument("--save-ckpt", type=Path, default=None, help="訓練完另存選模後的匯出用權重（不含訓練狀態）")
    ap.add_argument("--epoch-ckpt", type=Path, default=None, help="每輪覆寫的可續訓 checkpoint，預設 <out>_last.pt")
    ap.add_argument("--no-epoch-ckpt", action="store_true", help="不存每輪 checkpoint")
    ap.add_argument("--resume", type=Path, nargs="?", const=Path("auto"), default=None,
                    help="從每輪 checkpoint 接續；不給路徑就用 --epoch-ckpt 的位置")
    ap.add_argument("--export-from-ckpt", type=Path, default=None, help="跳過訓練，用 checkpoint 的 state_dict 重做校準與匯出")
    ap.add_argument("--allow-web-out", action="store_true", help="允許 --out 指到 web/tag_completer.npz（預設拒絕）")
    ap.add_argument("--live-dir", type=Path, default=DEFAULT_LIVE_DIR)
    ap.add_argument("--no-live", action="store_true")
    ap.add_argument("--run-id", type=str, default=None)
    ap.add_argument("--log-every", type=int, default=25)
    ap.add_argument("--sample-every", type=int, default=50)
    ap.add_argument("--dry-run-steps", type=int, default=0, help="只跑 N 個 step，小量 Cal/Test 走完整條管線")
    ap.add_argument("--scan-tail-rows", type=int, default=None, help="只掃資料集最後 N 列（試跑預設 1,500,000）")
    ap.add_argument("--exam-file", type=Path, default=None, help="凍結並核對 Cal/Test 固定考卷（.npz，不覆蓋不同版本）")
    ap.add_argument("--base-model", type=Path, default=None, help="選填 V5 權重路徑（如 web/tag_completer.npz），於 Test 算共同詞表三釘盲測對照")
    ap.add_argument("--fetch-wiki", action="store_true", help="下載詞表中尚未快取的 Danbooru wiki 轉址頁")
    ap.add_argument("--prep-only", action="store_true", help="準備 V8 詞表與 wiki 快取，完成後離開")
    args = ap.parse_args(argv)

    dry = args.dry_run_steps > 0
    if args.epochs is None:
        args.epochs = 1 if dry else 6
    if args.scan_tail_rows is None:
        args.scan_tail_rows = 1_500_000 if dry else 0
    if args.out is None:
        args.out = DEFAULT_DRY_OUT if dry else DEFAULT_OUT
    if args.report is None:
        args.report = args.out.with_name(args.out.stem + "_report.json")
    if args.epoch_ckpt is None:
        args.epoch_ckpt = args.out.with_name(args.out.stem + "_last.pt")
    if args.resume == Path("auto"):
        args.resume = args.epoch_ckpt
    if args.resume and args.export_from_ckpt:
        raise SystemExit("--resume 和 --export-from-ckpt 只能擇一")
    if args.resume and not args.resume.is_file():
        raise SystemExit(f"--resume 找不到 checkpoint：{args.resume}")
    if args.save_ckpt and args.save_ckpt.resolve() == args.epoch_ckpt.resolve():
        raise SystemExit("--save-ckpt 不能和每輪 checkpoint 同一個檔（會蓋掉訓練狀態）")
    if args.out.resolve() == WEB_NPZ.resolve() and not args.allow_web_out:
        raise SystemExit("拒絕覆蓋 web/tag_completer.npz（正式版）；真的要覆蓋請加 --allow-web-out")
    if abs(args.p_unk + args.p_exact + args.p_cap - 1.0) > 1e-6:
        raise SystemExit("--p-unk + --p-exact + --p-cap 必須等於 1")
    if not 0.0 < args.heat_cap_drop <= 1.0:
        raise SystemExit("--heat-cap-drop 必須在 (0, 1]：0 會讓 UNK 桶只剩性愛圖，無法用權重校正")
    if args.run_id is None:
        args.run_id = datetime.now().strftime("v8a-%Y%m%d-%H%M%S") + ("-dry" if dry else "")
    return args


def main(argv=None):
    args = parse_args(argv)
    if args.prep_only:
        build_mapping_v8(oov_top=args.oov_top, recover_min_cnt=args.recover_min_cnt, fetch_missing_wiki=True)
        return
    live = LiveLog(None if args.no_live else args.live_dir, args.run_id, keep=args.resume is not None)
    try:
        _train(args, live)
    except BaseException as exc:
        live.update(state="error", error=f"{type(exc).__name__}: {exc}", traceback=traceback.format_exc()[-4000:])
        raise
    finally:
        live.close()


def _train(args, live: LiveLog):
    import torch
    import torch.nn as nn
    import torch.nn.functional as F

    dry = args.dry_run_steps > 0
    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    torch.backends.cuda.matmul.allow_tf32 = True
    torch.backends.cudnn.allow_tf32 = True
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    gpu_name = torch.cuda.get_device_name(0) if torch.cuda.is_available() else "cpu"
    print(f"Device: {device} ({gpu_name}) | run_id={args.run_id} | dry_run={dry}", flush=True)
    hp = {k: (str(v) if isinstance(v, Path) else v) for k, v in vars(args).items()}
    live.update(state="loading", phase="詞表", gpu=gpu_name, hyper=hp, dry_run=dry)

    # checkpoint 先讀進 CPU（亂數狀態必須留在 CPU），參數不合在掃資料前就擋下
    ck_path = args.resume or args.export_from_ckpt
    ck = torch.load(ck_path, map_location="cpu", weights_only=False) if ck_path else None
    if args.resume:
        _check_resume_args(ck, args, device.type, ck_path)

    # ---------------- 詞表與資料
    mp = build_mapping_v8(oov_top=args.oov_top, recover_min_cnt=args.recover_min_cnt, fetch_missing_wiki=args.fetch_wiki)
    mochi_tags = mp["mochi_tags"]
    tag_sec = mp["tag_sec"]
    tag_era = mp["tag_era"]
    tag_era_mask = mp["tag_era_mask"]
    tag_zh = mp["tag_zh"]
    tag_shown_heat = mp["tag_shown_heat"]
    oov_tags = mp["oov_tags"]
    oov_sec = mp["oov_sec"]
    V, O = len(mochi_tags), len(oov_tags)
    pad_id = V + O
    if ck is not None:
        _check_ckpt_vocab(ck, args, mochi_tags, oov_tags, np.concatenate([tag_sec, oov_sec, [6]]).astype(np.int64), ck_path)
    live.update(phase="資料", vocab={"V": V, "O": O, "lexicon": mp["n_lexicon"], "alias": mp["n_alias"], "char": mp["n_char"],
                                     "wiki_merged": len(mp["wiki_recovered"]), "still_missing": len(mp["unrecovered"])})

    d = load_full_csr_v8(mp, scan_tail_rows=args.scan_tail_rows)
    all_offs, all_tags, all_lens = d["offs"], d["tags"], d["lens"]
    all_ratings, has_flag, max_heat = d["ratings"], d["has_flag"], d["max_heat"]
    all_image_ids = d["image_ids"]
    n_use = len(all_lens)

    # ---------------- 嚴格時間序三切分
    test_n = min(8192, max(2048, n_use // 50))
    cal_n = min(16384, max(4096, n_use // 30))
    train_n = n_use - cal_n - test_n
    cal_start, test_start = train_n, train_n + cal_n
    split = {
        "train": int(train_n), "cal": int(cal_n), "test": int(test_n), "total": int(n_use),
        "train_id_range": [int(all_image_ids[0]), int(all_image_ids[train_n - 1])],
        "cal_id_range": [int(all_image_ids[cal_start]), int(all_image_ids[test_start - 1])],
        "test_id_range": [int(all_image_ids[test_start]), int(all_image_ids[-1])],
        "cal_meta_cov": float(d["has_meta"][cal_start:test_start].mean()),
        "test_meta_cov": float(d["has_meta"][test_start:].mean()),
    }
    print(f"[split] Train={train_n:,} | Cal={cal_n:,} | Test={test_n:,} (ids {split['test_id_range']})", flush=True)

    all_weights, all_quals = v5.compute_train_only_weights_and_quals(all_ratings, d["favs"], d["has_meta"], d["years"], train_n)

    # 時代：逐圖分類（eras、唯一錨點）是單張圖自己的特徵；原型平衡權重要跨圖數，只用 Train 算（修 V5:685 洩漏）
    era_ev = v5.build_era_evidence_arrays(mochi_tags, tag_era)
    all_eras, all_sole, _leaky = v5.classify_training_eras_detailed(all_tags, all_lens, era_ev)
    del _leaky
    tr_tok_end = int(all_offs[train_n])
    tr_eras, _tr_sole, tr_arch_w = v5.classify_training_eras_detailed(all_tags[:tr_tok_end], all_lens[:train_n], era_ev)
    assert np.array_equal(tr_eras, all_eras[:train_n]), "時代分類應該是逐圖的"
    all_arch_w = np.ones(n_use, dtype=np.float32)
    all_arch_w[:train_n] = tr_arch_w
    print(f"[era] eras={np.bincount(all_eras, minlength=7).tolist()} | Train-only arch_w range "
          f"[{float(tr_arch_w.min()):.2f}, {float(tr_arch_w.max()):.2f}] (Cal/Test=1.0)", flush=True)

    # ---------------- 聯合樣本表與稀少格留出
    jt_train = joint_table(all_ratings[:train_n], has_flag[:train_n], max_heat[:train_n])
    jt_cal = joint_table(all_ratings[cal_start:test_start], has_flag[cal_start:test_start], max_heat[cal_start:test_start])
    jt_test = joint_table(all_ratings[test_start:], has_flag[test_start:], max_heat[test_start:])
    # 稀少格留出：取該格 Train 裡時間最新的一段（列序＝image_id 序），不隨機抽，避免同時期相近圖同時落在兩邊；
    # Cal 要拿來選模與擬合校準，不再當稀少格的驗證樣本，只記張數。
    train_ok = np.ones(train_n, dtype=np.bool_)
    rare_cells = []
    for ri, rn in enumerate(RATING_NAMES):
        for fi, fn in enumerate(HEAT_FLAGS):
            cnt = jt_train["joint"][rn][fn]
            if cnt >= args.rare_min or cnt == 0:
                continue
            in_cell = (all_ratings == ri) & has_flag[:, fi] & (max_heat <= fi + 1)
            tr_rows = np.flatnonzero(in_cell[:train_n])
            n_hold = int(round(len(tr_rows) * args.rare_holdout_frac)) if args.rare_holdout_frac > 0 else 0
            n_hold = min(n_hold, 1000)
            hold = tr_rows[len(tr_rows) - n_hold :]
            train_ok[hold] = False
            rare_cells.append({"rating": rn, "rating_id": ri, "flag": fn, "flag_id": fi, "train_joint": int(cnt),
                               "marginal_flag": jt_train["marginal_flag"][rn][fn], "holdout_rows": hold,
                               "cal_n": int(in_cell[cal_start:test_start].sum())})
    train_rows = np.flatnonzero(train_ok)
    print("[rare] joint cells < {:,}: ".format(args.rare_min)
          + ", ".join(f"{c['rating']}+{c['flag']}={c['train_joint']:,} (holdout {len(c['holdout_rows'])}, cal {c['cal_n']} unused)" for c in rare_cells),
          flush=True)

    # 資料指紋：詞表相同但資料、權重或留出列變了，續訓就不是同一次訓練
    data_fp = _fingerprint(all_image_ids, all_offs, all_tags, d["oov_offs"], d["oov"], all_ratings, has_flag, max_heat,
                           all_weights, all_quals, all_eras, all_sole, all_arch_w, train_rows, tag_era_mask)
    if ck is not None and ck.get("data_fp") != data_fp:
        if args.resume:
            raise SystemExit(f"{ck_path} 的資料指紋和現在不同（資料集、metadata、過濾或留出列變了），拒絕續訓")
        print(f"[ckpt] 警告：{ck_path} 沒有資料指紋或和現在不同；目前的 Cal／Test／稀少格留出列可能被它訓練過，相關成績不可當獨立驗證", flush=True)

    # ---------------- 先驗（只用 Train，排除留出）
    w_tr = all_weights[:train_n].astype(np.float64) * train_ok
    tok_ok = np.repeat(train_ok, all_lens[:train_n])
    train_toks = all_tags[:tr_tok_end]
    raw_counts = np.bincount(train_toks[tok_ok], minlength=V).astype(np.float64)
    raw_tag_prior = np.clip(raw_counts / max(1, len(train_rows)), 1e-6, 1.0 - 1e-6)
    w_counts = np.bincount(train_toks, weights=np.repeat(w_tr, all_lens[:train_n]), minlength=V)
    tag_prior = np.clip(w_counts / max(1e-6, float(w_tr.sum())), 1e-6, 1.0 - 1e-6)
    del tok_ok

    # ---------------- 條件抽樣器與開訓前 50/50 斷言
    rng = np.random.default_rng(args.seed)
    rng_mon = np.random.default_rng(args.seed + 31)  # 監控抽樣專用：改 --sample-every 不會動到訓練亂數
    sampler = CondSampler(rng, train_rows, d, all_weights, all_quals, all_eras, all_arch_w, args)
    chk = CondSampler(np.random.default_rng(args.seed + 99), train_rows, d, all_weights, all_quals, all_eras, all_arch_w, args)
    sums = {c: [0.0, 0.0, []] for c in (1, 2, 3)}
    n_chk = 16 if dry else 128
    for _ in range(n_chk):
        bt = chk.sample()
        for c in (1, 2, 3):
            eqm = (bt["branch"] == 2) & (bt["cap_row"] == c) & bt["is_eq"]
            ltm = (bt["branch"] == 2) & (bt["cap_row"] == c) & (~bt["is_eq"])
            sums[c][0] += float(bt["w"][eqm].sum())
            sums[c][1] += float(bt["w"][ltm].sum())
            if c in bt["share_before"]:
                sums[c][2].append(bt["share_before"][c])
    cap_assert = {}
    for c in (1, 2, 3):
        share = sums[c][0] / max(1e-12, sums[c][0] + sums[c][1])
        ok = abs(share - 0.5) < 1e-3
        cap_assert[RATING_ROWS[UNK_RATING + c]] = {"eq_share": round(share, 6), "before_norm_mean": round(float(np.mean(sums[c][2])), 4) if sums[c][2] else None,
                                                  "abs_err": abs(share - 0.5), "passed": ok}
        assert ok, f"開訓前 50/50 斷言失敗 cap<={RATING_NAMES[c]}: {share}"
    del chk
    print("[assert 50/50] " + " | ".join(f"{k}: eq={v['eq_share']:.6f} (before {v['before_norm_mean']})" for k, v in cap_assert.items()), flush=True)

    # ---------------- 凍結考卷
    t_pack = time.monotonic()
    tag_sec_np = tag_sec.astype(np.int64)
    env_mask_np = tag_sec == 4
    rare_mask_np = raw_tag_prior < 0.002
    max_obs = args.max_obs

    def build_eval_pack(rows: np.ndarray, seed: int) -> dict:
        """凍結考卷：樣本 ID、遮罩、cap 全由 seed 決定。tgt 不存稠密矩陣，評分時由 tokens − obs 重建。"""
        rows = np.asarray(rows, dtype=np.int64)
        n = len(rows)
        erng = np.random.default_rng(seed)
        pk = {"rows": rows, "image_ids": all_image_ids[rows], "n": n}
        for vn in ("50", "sp", "env", "kobs"):
            pk[f"obs_{vn}"] = np.full((n, max_obs), pad_id, dtype=np.int64)
            pk[f"len_{vn}"] = np.zeros(n, dtype=np.int64)
        pk["obs_1a"] = np.full((n, 1), pad_id, dtype=np.int64)
        pk["len_1a"] = np.ones(n, dtype=np.int64)
        pk["valid_env"] = np.zeros(n, dtype=np.bool_)
        for i, iid in enumerate(rows):
            t = all_tags[all_offs[iid] : all_offs[iid + 1]].astype(np.int64)
            L = len(t)
            p = erng.permutation(L)
            n_m = max(1, min(L - 1, L // 2))
            o = t[p[n_m:]][:max_obs]
            pk["obs_50"][i, : len(o)] = o
            pk["len_50"][i] = len(o)
            p2 = erng.permutation(L)
            picked, seen = [], set()
            for j in p2:
                sv = int(tag_sec_np[t[j]])
                if sv not in seen and sv != 5:
                    picked.append(j)
                    seen.add(sv)
                    if len(picked) == 3:
                        break
            for j in p2:
                if len(picked) >= min(3, L - 1):
                    break
                if j not in picked:
                    picked.append(j)
            pk["obs_sp"][i, : len(picked)] = t[picked]
            pk["len_sp"][i] = len(picked)
            core = [j for j in p2 if int(tag_sec_np[t[j]]) in (1, 2, 3, 4)]
            pk["obs_1a"][i, 0] = t[core[0] if core else p2[0]]
            is_env = tag_sec_np[t] == 4
            if is_env.sum() >= 2 and (~is_env).sum() >= 4:
                eo = t[~is_env][:max_obs]
                pk["obs_env"][i, : len(eo)] = eo
                pk["len_env"][i] = len(eo)
                pk["valid_env"][i] = True
            # 校準檔位考卷：三分之一各落在 sparse 0–3 / mid 4–15 / dense 16+
            hi = min(L - 1, max_obs)
            tr = i % 3
            k = int(erng.integers(0, 4)) if tr == 0 else (int(erng.integers(4, 16)) if tr == 1 else int(erng.integers(16, max(17, hi + 1))))
            k = min(k, hi)
            p3 = erng.permutation(L)
            pk["obs_kobs"][i, :k] = t[p3[:k]]
            pk["len_kobs"][i] = k
        # 條件：truth（真值 exact＋真尺度）、blind（全 UNK）、cap（上限條件，凍結 c）、mix（訓練同分布，校準用）
        R = all_ratings[rows].astype(np.int64)
        hf = has_flag[rows]
        mh = max_heat[rows].astype(np.int64)
        crng = np.random.default_rng(seed + 1)
        cap_c = crng.integers(np.maximum(R, 1), 4)
        span = np.maximum(1, 4 - mh)
        hc_cap = np.where(mh <= 3, np.minimum(3, mh + np.floor(crng.random(n) * span).astype(np.int64)), UNK_HEAT_CAP)
        u = crng.random(n)
        mix_r = np.where(u < args.p_unk, UNK_RATING, np.where(u < args.p_unk + args.p_exact, R, UNK_RATING + cap_c))
        mix_hf = hf & (crng.random((n, 4)) >= args.heat_flag_drop)
        mix_drop = (mh >= 4) | (crng.random(n) < args.heat_cap_drop)
        mix_hc = np.where(mix_drop, UNK_HEAT_CAP, np.minimum(3, mh + np.floor(crng.random(n) * span).astype(np.int64)))
        zf = np.zeros((n, 4), dtype=np.float32)
        pk["cond"] = {
            "truth": (R, hf.astype(np.float32), np.where(mh <= 3, mh, UNK_HEAT_CAP)),
            "blind": (np.full(n, UNK_RATING, np.int64), zf, np.full(n, UNK_HEAT_CAP, np.int64)),
            "cap": (UNK_RATING + cap_c, zf, hc_cap),
            "mix": (mix_r.astype(np.int64), mix_hf.astype(np.float32), mix_hc.astype(np.int64)),
        }
        pk["mix_w"] = heat_cap_ipw(mh, mix_hc, args.heat_cap_drop).astype(np.float32)  # 校準要和訓練用同一套去偏權重
        pk["R"] = R
        pk["eras"] = all_eras[rows].astype(np.int64)
        v8_exams.add_role_cases(pk, d, V, pad_id, max_obs, seed + 2)
        return pk

    cal_rows_eval = np.arange(cal_start, test_start) if not dry else np.arange(cal_start, cal_start + min(cal_n, 1024))
    test_rows_eval = np.arange(test_start, n_use) if not dry else np.arange(test_start, test_start + min(test_n, 512))
    cal_pack = build_eval_pack(cal_rows_eval, seed=12345)
    test_pack = build_eval_pack(test_rows_eval, seed=67890)
    exam_info = v8_exams.freeze_exams(args.exam_file, {"cal": cal_pack, "test": test_pack}, d, mochi_tags, oov_tags) if args.exam_file else None
    print(f"[packs] Cal {cal_pack['n']:,} / Test {test_pack['n']:,} frozen in {time.monotonic()-t_pack:.1f}s"
          + (f" | exam={exam_info['sha256'][:12]}" if exam_info else ""), flush=True)

    live.update(
        phase="模型", split=split, rating_dist={"train": np.bincount(all_ratings[:train_n], minlength=4).tolist()},
        joint_table={"train": jt_train, "cal": jt_cal, "test": jt_test, "rare_min": args.rare_min},
        rare_cells=[{k: v for k, v in c.items() if k not in ("holdout_rows", "cal_n")} | {"holdout": len(c["holdout_rows"]), "cal": c["cal_n"]} for c in rare_cells],
        cap_50_50_assert={"passed": all(v["passed"] for v in cap_assert.values()), "tol": 1e-3, "per_cap": cap_assert},
        batch_layout={"B": args.batch_size, "exact": sampler.n_exact, "unk": sampler.n_unk, "cap_pairs": sampler.n_pairs},
    )

    # ---------------- 模型
    tag_sec_t = torch.from_numpy(tag_sec_np).to(device)
    oov_sec_t = torch.from_numpy(oov_sec.astype(np.int64)).to(device)
    sec_idx_list = [torch.nonzero(tag_sec_t == s, as_tuple=True)[0] for s in range(6)]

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

        def forward(self, x, attn_mask):
            B, S, D = x.shape
            h = self.ln1(x)
            qkv = self.qkv(h).view(B, S, 3, self.heads, self.head_dim).permute(2, 0, 3, 1, 4)
            out = F.scaled_dot_product_attention(qkv[0], qkv[1], qkv[2], attn_mask=attn_mask, dropout_p=self.drop if self.training else 0.0)
            out = out.transpose(1, 2).contiguous().view(B, S, D)
            x = x + F.dropout(self.proj(out), p=self.drop, training=self.training)
            gate, up = self.w12(self.ln2(x)).chunk(2, dim=-1)
            return x + F.dropout(self.w3(F.silu(gate) * up), p=self.drop, training=self.training)

    class SetCompleterV8(nn.Module):
        """V8a（version 6）：6 查詢槽 × 條件閘門 q_cond_gate (6, 5) × [rating, heat_flag, heat_cap, era, qual]。"""

        def __init__(self, vocab_size, oov_size, dim, heads, layers, ffn):
            super().__init__()
            self.vocab_size = vocab_size
            self.pad_id = vocab_size + oov_size
            self.emb = nn.Embedding(self.pad_id + 1, dim, padding_idx=self.pad_id)
            nn.init.normal_(self.emb.weight[: self.pad_id], std=0.04)
            self.query_embs = nn.Parameter(torch.randn(1, 6, dim) * 0.04)
            self.rating_emb = nn.Embedding(8, dim)                       # exact_g/s/q/e, UNK, cap<=s/q/e
            self.heat_flag_emb = nn.Parameter(torch.randn(4, dim) * 0.04)  # activity/tease/flash/sex，多標籤加總
            self.heat_cap_emb = nn.Embedding(5, dim, padding_idx=UNK_HEAT_CAP)  # cap<=none/act/tease/flash，UNK=0
            self.era_emb = nn.Embedding(7, dim)
            self.qual_emb = nn.Embedding(5, dim)
            self.q_cond_gate = nn.Parameter(torch.ones(6, 5))
            self.sec_emb = nn.Embedding(7, dim, padding_idx=6)
            self.role_emb = nn.Embedding(3, dim, padding_idx=2)
            for em in (self.rating_emb, self.heat_cap_emb, self.era_emb, self.qual_emb, self.sec_emb, self.role_emb):
                nn.init.normal_(em.weight, std=0.04)
            with torch.no_grad():
                self.emb.weight[self.pad_id].zero_()
                self.heat_cap_emb.weight[UNK_HEAT_CAP].zero_()
                self.sec_emb.weight[6].zero_()
                self.role_emb.weight[2].zero_()
            self.blocks = nn.ModuleList([SetTransformerBlock(dim, heads, ffn) for _ in range(layers)])
            self.out_ln = nn.LayerNorm(dim)
            self.out_bias = nn.Parameter(torch.zeros(vocab_size))
            self.register_buffer("tag_sec_pad", torch.cat([tag_sec_t, oov_sec_t, torch.tensor([6], device=device)]))

        def forward(self, obs_pad, ratings, heat_flags, heat_caps, eras, quals=None, roles=None):
            B = obs_pad.shape[0]
            valid = obs_pad != self.pad_id
            if roles is None:
                roles = torch.where(valid, torch.zeros_like(obs_pad), torch.full_like(obs_pad, 2))
            if quals is None:
                quals = torch.full((B,), UNK_QUAL, dtype=torch.long, device=obs_pad.device)
            tok_e = self.emb(obs_pad) + self.sec_emb(self.tag_sec_pad[obs_pad]) + self.role_emb(roles)
            g = self.q_cond_gate
            hf = heat_flags.to(self.heat_flag_emb.dtype) @ self.heat_flag_emb
            cond = (
                self.rating_emb(ratings)[:, None, :] * g[None, :, 0:1]
                + hf[:, None, :] * g[None, :, 1:2]
                + self.heat_cap_emb(heat_caps)[:, None, :] * g[None, :, 2:3]
                + self.era_emb(eras)[:, None, :] * g[None, :, 3:4]
                + self.qual_emb(quals)[:, None, :] * g[None, :, 4:5]
            )
            x = torch.cat([self.query_embs.expand(B, 6, -1) + cond, tok_e], dim=1)
            key_ok = torch.cat([torch.ones((B, 6), dtype=torch.bool, device=obs_pad.device), valid], dim=1)[:, None, None, :]
            for blk in self.blocks:
                x = blk(x, key_ok)
            q_global = x[:, 0, :]
            sec_h = torch.stack([self.out_ln(q_global + x[:, s + 1, :]) for s in range(5)] + [self.out_ln(q_global)], dim=1)
            logits = torch.empty((B, self.vocab_size), dtype=torch.float32, device=obs_pad.device)
            E_w = self.emb.weight[: self.vocab_size]
            for s in range(6):
                s_idx = sec_idx_list[s]
                if s_idx.numel():
                    logits[:, s_idx] = F.linear(sec_h[:, s, :], E_w[s_idx], self.out_bias[s_idx]).float()
            return logits

    model = SetCompleterV8(V, O, args.dim, args.heads, args.layers, args.ffn).to(device)
    with torch.no_grad():
        model.out_bias.copy_(torch.from_numpy(np.log(tag_prior / (1.0 - tag_prior)).astype(np.float32)).to(device))
    ema_model = copy.deepcopy(model).eval()
    for p in ema_model.parameters():
        p.requires_grad_(False)
    ema_decay = 0.9985
    n_params = sum(p.numel() for p in model.parameters())
    print(f"[model v8a] dim={args.dim} heads={args.heads} layers={args.layers} ffn={args.ffn} vocab={V:,}+oov={O:,} params={n_params:,}", flush=True)

    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-2, betas=(0.9, 0.95))
    steps_per_epoch = len(train_rows) // args.batch_size
    if dry:
        steps_per_epoch = min(steps_per_epoch, args.dry_run_steps)
    total_steps = max(1, args.epochs * steps_per_epoch)
    warmup_steps = min(500, max(1, total_steps // 15))

    def lr_lambda(step):
        if step < warmup_steps:
            return (step + 1) / max(1, warmup_steps)
        prog = (step - warmup_steps) / max(1, total_steps - warmup_steps)
        return 0.04 + 0.96 * 0.5 * (1.0 + math.cos(math.pi * prog))

    sched = torch.optim.lr_scheduler.LambdaLR(opt, lr_lambda)

    # ---------------- 評測工具
    is_sexctx_np = np.array([(t in SEX_CONTEXT_LEAK_TAGS) or tag_shown_heat[i] == 4 for i, t in enumerate(mochi_tags)], dtype=np.bool_)

    def dense_tgt(rows, obs, variant):
        toks, ln = gather_rows(all_offs, all_tags, rows)
        n = len(rows)
        gt = np.zeros((n, V), dtype=np.bool_)
        gt[np.repeat(np.arange(n), ln), toks] = True
        if variant == "env":
            gt &= env_mask_np[None, :]
        om = np.zeros((n, V), dtype=np.bool_)
        rr, cc = np.nonzero(obs < V)
        om[rr, obs[rr, cc]] = True
        return gt & ~om, om

    def forward_pack(mod, pk, variant, cond, sel=None, era_override=None, as_torch=False, bs=1024):
        mod.eval()
        sel = np.arange(pk["n"]) if sel is None else np.asarray(sel)
        obs, lens = pk[f"obs_{variant}"], pk[f"len_{variant}"]
        roles_arr = pk.get(f"roles_{variant}")
        r, f, h = pk["cond"][cond]
        outs = []
        with torch.no_grad(), torch.amp.autocast("cuda", dtype=torch.bfloat16, enabled=device.type == "cuda"):
            for s in range(0, len(sel), bs):
                ii = sel[s : s + bs]
                mx = max(1, int(lens[ii].max()))
                o_t = torch.from_numpy(obs[ii, :mx]).to(device)
                e_np = np.zeros(len(ii), np.int64) if era_override is None else era_override[ii]
                rol_t = torch.from_numpy(roles_arr[ii, :mx]).to(device) if roles_arr is not None else None
                z = mod(o_t, torch.from_numpy(r[ii]).to(device), torch.from_numpy(f[ii]).to(device),
                        torch.from_numpy(h[ii]).to(device), torch.from_numpy(e_np).to(device), roles=rol_t)
                outs.append(z.half() if as_torch else z.float().cpu().numpy())
        if as_torch:
            return torch.cat(outs, 0)
        return np.concatenate(outs, 0)

    disc = 1.0 / np.log2(np.arange(2, 22, dtype=np.float64))
    cumd = np.cumsum(disc)

    def eval_rows(z, pk, variant, sel=None, cal=None, sec_only=None, chunk=1024):
        """逐列指標（之後可任意子集合聚合）。z 與 sel 對齊；cal=(S(3,V), B(3,V)) 依觀察詞數分檔套用。"""
        sel = np.arange(pk["n"]) if sel is None else np.asarray(sel)
        n = len(sel)
        res = {k: np.zeros(n) for k in ("r10", "r20", "ndcg", "nll", "brier", "pv", "ts", "rp", "rt", "rc")}
        res["top20"] = np.zeros((n, 20), dtype=np.int32)
        tiers = tier_of(pk[f"len_{variant}"][sel])
        for s in range(0, n, chunk):
            jj = np.arange(s, min(n, s + chunk))
            ii = sel[jj]
            zc = np.asarray(z[jj], dtype=np.float32).copy()
            if cal is not None:
                zc = zc * cal[0][tiers[jj]] + cal[1][tiers[jj]]
            tgt, om = dense_tgt(pk["rows"][ii], pk[f"obs_{variant}"][ii], variant)
            tf = tgt.astype(np.float32)
            if sec_only is None:
                p = 1.0 / (1.0 + np.exp(-np.clip(zc, -20.0, 20.0)))
                vf = (~om).astype(np.float32)
                pc = np.clip(p, 1e-7, 1 - 1e-7)
                res["nll"][jj] = (-(tf * np.log(pc) + (1 - tf) * np.log(1 - pc)) * vf).sum(1)
                res["brier"][jj] = (((pc - tf) ** 2) * vf).sum(1)
                res["pv"][jj] = (p * vf).sum(1)
                res["ts"][jj] = tf.sum(1)
                rm = rare_mask_np[None, :] & ~om
                res["rp"][jj] = (p * rm).sum(1)
                res["rt"][jj] = (tf * rm).sum(1)
                res["rc"][jj] = rm.sum(1)
                del p, pc, vf, rm
            zc[om] = -1e9
            if sec_only is not None:
                zc[:, ~sec_only] = -1e9
            top = np.argpartition(-zc, 20, axis=1)[:, :20]
            ridx = np.arange(len(jj))[:, None]
            top = top[ridx, np.argsort(-zc[ridx, top], axis=1)]
            hits = tf[ridx, top]
            nt = tf.sum(1)
            res["r10"][jj] = hits[:, :10].sum(1) / np.maximum(1, nt)
            res["r20"][jj] = hits.sum(1) / np.maximum(1, nt)
            ki = np.minimum(20, nt.astype(np.int32))
            res["ndcg"][jj] = (hits * disc[None, :]).sum(1) / np.where(ki > 0, cumd[np.maximum(0, ki - 1)], 1.0)
            res["top20"][jj] = top
        return res

    def agg(res, mask=None, with_nll=True):
        m = np.ones(len(res["r10"]), dtype=np.bool_) if mask is None else np.asarray(mask)
        n = int(m.sum())
        if n == 0:
            return {"n": 0}
        out = {"n": n, "r10": float(res["r10"][m].mean()), "r20": float(res["r20"][m].mean()), "ndcg": float(res["ndcg"][m].mean())}
        if with_nll:
            out["nll"] = float(res["nll"][m].mean())
            out["brier"] = float(res["brier"][m].mean())
            out["mass"] = float(res["pv"][m].sum() / max(1.0, res["ts"][m].sum()))
            rt = res["rt"][m].sum()
            out["rare"] = float(res["rp"][m].sum() / rt) if rt > 0 else 1.0
        return out

    def eval_era_violation(mod, pk):
        idx_spec = np.flatnonzero(pk["eras"] > 0)[:4096]
        if len(idx_spec) == 0:
            return 0.0, 0.0
        z = forward_pack(mod, pk, "sp", "truth", sel=idx_spec, era_override=pk["eras"])
        res = eval_rows(z, pk, "sp", sel=idx_spec, sec_only=np.ones(V, np.bool_))  # sec_only 全開＝只算排名，不算 NLL
        eras_sub = pk["eras"][idx_spec]
        e_bits = (1 << (eras_sub - 1)).astype(np.uint8)[:, None]
        viol = (~((tag_era_mask[res["top20"]] & e_bits) > 0)).mean(axis=1)
        mod_v = float(viol[eras_sub == 1].mean()) if (eras_sub == 1).any() else 0.0
        hv = [float(viol[eras_sub == e].mean()) for e in range(2, 7) if (eras_sub == e).any()]
        return mod_v, (float(np.mean(hv)) if hv else 0.0)

    def epoch_eval(mod, n_max):
        sel = np.arange(min(cal_pack["n"], n_max))
        out = {}
        z = forward_pack(mod, cal_pack, "50", "truth", sel)
        r = eval_rows(z, cal_pack, "50", sel)
        out["mask50"] = agg(r)
        out["per_rating"] = {rn: agg(r, cal_pack["R"][sel] == ri) for ri, rn in enumerate(RATING_NAMES)}
        del z
        for cond in ("blind", "cap"):
            out[f"mask50_{cond}"] = agg(eval_rows(forward_pack(mod, cal_pack, "50", cond, sel), cal_pack, "50", sel))
        out["anc3"] = agg(eval_rows(forward_pack(mod, cal_pack, "sp", "truth", sel), cal_pack, "sp", sel))
        out["anc3_blind"] = agg(eval_rows(forward_pack(mod, cal_pack, "sp", "blind", sel), cal_pack, "sp", sel))
        out["anc1"] = agg(eval_rows(forward_pack(mod, cal_pack, "1a", "truth", sel), cal_pack, "1a", sel))
        env_sel = sel[cal_pack["valid_env"][sel]]
        if len(env_sel):
            out["env"] = agg(eval_rows(forward_pack(mod, cal_pack, "env", "truth", env_sel), cal_pack, "env", env_sel, sec_only=env_mask_np), with_nll=False)
        else:
            out["env"] = {"n": 0}
        return out

    def cal_score(e):
        """選模用的 Cal 分數：（真值 50%＋3-Anc 的 NDCG 均值, 真值 50%＋3-Anc＋盲測 50% 的 NLL 均值）。"""
        return 0.5 * (e["mask50"]["ndcg"] + e["anc3"]["ndcg"]), (e["mask50"]["nll"] + e["anc3"]["nll"] + e["mask50_blind"]["nll"]) / 3.0

    # ---------------- 訓練
    era_compat_np = np.ones((7, V), dtype=np.bool_)
    for eid in range(1, 7):
        era_compat_np[eid] = (tag_era_mask & (1 << (eid - 1))) > 0
    era_compat_t = torch.from_numpy(era_compat_np).to(device)
    valid_decoy = tag_sec != 5
    freq_p = np.where(valid_decoy, np.power(raw_tag_prior, 0.75), 0.0)
    freq_p /= freq_p.sum()
    freq_cdf_t = torch.from_numpy(np.cumsum(freq_p).astype(np.float32)).to(device)
    sec_pools_t = []
    for s_id in range(6):
        s_arr = np.flatnonzero(tag_sec == s_id)
        sec_pools_t.append(torch.from_numpy((s_arr if len(s_arr) else np.arange(V)).astype(np.int64)).to(device))

    def tag_info(tid: int) -> dict:
        if tid < V:
            return {"tag": mochi_tags[tid], "zh": tag_zh[tid], "sec": SEC_NAMES[int(tag_sec[tid])]}
        return {"tag": oov_tags[tid - V], "zh": "", "sec": "oov", "oov": True}

    def heat_cap_name(h):
        return HEAT_CAP_ROWS[h] if h < 4 else "UNK"

    def rating_mode(r_in):
        if r_in < 4:
            return "exact", RATING_NAMES[r_in]
        if r_in == 4:
            return "UNK", "UNK"
        return "cap", f"cap<={RATING_NAMES[r_in - 4]}"

    epoch_eval_secs = 30.0 if not dry else 5.0
    step_secs_ema = None
    t_train0 = time.monotonic()
    global_step = 0
    acc_loss = torch.zeros(4, device=device)
    acc_n = 0
    win_t0 = time.monotonic()
    win_imgs = 0
    win_stats: list[dict] = []
    last_cap_share: dict = {}
    start_ep = 1
    prev_secs = 0.0          # 續訓前已花的訓練秒數
    history: list[dict] = []  # 每輪紀錄，續訓時重寫到新的 epochs.jsonl
    best = {"epoch": 0, "nll": math.inf, "ndcg": 0.0, "model": None, "state": None}  # Cal NLL 最低的一輪
    last_ckpt = None
    script_sha = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    ckpt_base = {"arch": "set_completer_v8a", "version": VERSION, "mochi_tags": mochi_tags, "oov_tags": oov_tags,
                 "dim": args.dim, "heads": args.heads, "layers": args.layers, "ffn": args.ffn,
                 "args": {k: getattr(args, k) for k in RESUME_ARGS}, "data_fp": data_fp, "run_id": args.run_id}
    if args.export_from_ckpt:
        model.load_state_dict(ck["state_dict"])
        ema_model.load_state_dict(ck["state_dict"])
        print(f"[ckpt] loaded {args.export_from_ckpt} (skip training)", flush=True)
    elif args.resume:
        ts = ck["train_state"]
        if ts["script_sha"] != script_sha or ts["torch_version"] != str(torch.__version__):
            print("[ckpt] 警告：訓練腳本或 PyTorch 版本和存檔時不同，可以續訓，但不保證和不中斷的結果一致", flush=True)
        model.load_state_dict(ts["model"])
        ema_model.load_state_dict(ts["ema"])
        opt.load_state_dict(ts["opt"])
        sched.load_state_dict(ts["sched"])
        best = {**ts["best"], "state": ck["state_dict"]}
        start_ep, global_step, prev_secs = ts["epoch"] + 1, ts["global_step"], ts["train_secs"]
        history = list(ts["history"])
        for rec in history:
            live.append("epochs.jsonl", rec)
        sampler.perm, sampler.pos = ts["perm"], ts["perm_pos"]
        # 亂數最後還原：前面建模型、考卷用掉的不算
        rng.bit_generator.state = ts["rng"]
        rng_mon.bit_generator.state = ts["rng_mon"]
        np.random.set_state(ts["np_rng"])
        torch.set_rng_state(ts["torch_rng"])
        if device.type == "cuda":
            torch.cuda.set_rng_state(ts["cuda_rng"], device)
        last_ckpt = args.resume
        print(f"[resume] {args.resume}（run {ck['run_id']}）：已完成 {ts['epoch']}/{args.epochs} 輪，global_step={global_step:,}，"
              f"best=第 {best['epoch']} 輪 NLL {best['nll']:.2f}", flush=True)
        live.update(resumed_from=str(args.resume), resumed_run_id=ck["run_id"], resumed_epoch=ts["epoch"])
        del ts
    ck = None
    n_epochs_run = 0 if args.export_from_ckpt else args.epochs
    live.update(state="training", phase="訓練", epoch=start_ep - 1, epochs=n_epochs_run, step=0, steps_per_epoch=steps_per_epoch,
                global_step=global_step, total_steps=n_epochs_run * steps_per_epoch, params=int(n_params))

    for ep in range(start_ep, n_epochs_run + 1):
        model.train()
        ep_t0 = time.monotonic()
        loss_sum_t = torch.zeros((), device=device)
        for step in range(steps_per_epoch):
            t_step0 = time.monotonic()
            bt = sampler.sample()
            idx = bt["idx"]
            B = len(idx)
            flat_np, lens_np = gather_rows(all_offs, all_tags, idx)

            # Anchor/Draft 課程（CPU 先決定每列 k_anc 與 L_draft）
            role_np = rng.random(B) < args.role_p
            cap_tot = np.minimum(lens_np - 1, max_obs)
            empty_np = role_np & (rng.random(B) < args.empty_pool_p)
            k_hi = np.maximum(1, np.minimum(args.max_anchor, cap_tot - 1))
            k_anc_np = np.where(empty_np, 0, rng.integers(1, k_hi + 1))
            k_anc_np = np.where(role_np, np.minimum(k_anc_np, np.maximum(0, cap_tot - 1)), 0)
            l_hi = np.maximum(1, np.minimum(args.max_draft, cap_tot - k_anc_np))
            l_draft_np = np.where(role_np, rng.integers(1, l_hi + 1), 0)
            n_obs_role_np = k_anc_np + l_draft_np
            empty_np = role_np & (k_anc_np == 0)

            toks_t = torch.from_numpy(flat_np.astype(np.int64)).to(device)
            lens_t = torch.from_numpy(lens_np).to(device)
            role_t = torch.from_numpy(role_np).to(device)
            kanc_t = torch.from_numpy(k_anc_np.astype(np.int64)).to(device)
            nobs_role_t = torch.from_numpy(n_obs_role_np.astype(np.int64)).to(device)
            rats_t = torch.from_numpy(bt["rating_in"]).to(device)
            hf_t = torch.from_numpy(bt["hf_in"].astype(np.float32)).to(device)
            hc_t = torch.from_numpy(bt["hc_in"]).to(device)
            eras_t = torch.from_numpy(bt["era_in"]).to(device)
            quals_t = torch.from_numpy(bt["qual_in"]).to(device)
            sole_t = torch.from_numpy(all_sole[idx].astype(np.int64)).to(device)
            w_t = torch.from_numpy(bt["w"]).to(device)

            N_tok = toks_t.shape[0]
            row_ids = torch.repeat_interleave(torch.arange(B, device=device), lens_t)
            row_starts = torch.cumsum(lens_t, 0) - lens_t
            tok_secs = tag_sec_t[toks_t]
            gt_mat = torch.zeros((B, V), dtype=torch.bool, device=device)
            gt_mat[row_ids, toks_t] = True

            # 非分割列：V5 三段遮罩課程原樣；分割列：依隨機排名取 k_anc 個 anchor ＋ L_draft 個 draft
            not_role = ~role_t
            reg_u = torch.rand(B, device=device)
            is_one = (reg_u < 0.10) & not_role
            is_sparse = (reg_u < 0.35) & not_role
            is_sec_reg = (reg_u >= 0.70) & not_role
            tok_rand = torch.rand(N_tok, device=device)
            mask_ratio = torch.empty(B, device=device).uniform_(0.20, 0.92)
            mask_ratio = torch.where(is_sec_reg, torch.empty(B, device=device).uniform_(0.10, 0.40), mask_ratio)
            empty_p = (torch.rand(B, device=device) < 0.015) & not_role
            mask_ratio = torch.where(empty_p, torch.ones_like(mask_ratio), mask_ratio)
            is_obs = tok_rand >= mask_ratio[row_ids]

            k_sp = torch.where(is_one, torch.ones(B, dtype=torch.long, device=device), torch.randint(2, 6, (B,), device=device))
            k_sp = torch.minimum(k_sp, (lens_t - 1).clamp(min=1))
            tok_key = torch.where(is_one[row_ids] & (tok_secs >= 1) & (tok_secs <= 4), tok_rand - 1.5, tok_rand)
            cross_sec = is_sparse & (~is_one) & (torch.rand(B, device=device) < 0.60)
            if bool(cross_sec.any()):
                rs_id = row_ids * 6 + tok_secs
                min_key = torch.full((B * 6,), 2.0, device=device)
                min_key.scatter_reduce_(0, rs_id, tok_rand, reduce="amin", include_self=True)
                is_first_sec = (tok_rand <= min_key[rs_id] + 1e-7) & (tok_secs != 5)
                tok_key = torch.where(cross_sec[row_ids] & is_first_sec, tok_key - 2.0, tok_key)
            order = torch.argsort(row_ids.to(torch.float64) * 10.0 + tok_key.to(torch.float64))
            rank_sorted = torch.arange(N_tok, device=device) - row_starts[row_ids[order]]
            tok_rank = torch.empty_like(rank_sorted)
            tok_rank[order] = rank_sorted
            is_obs = torch.where(is_sparse[row_ids] & (~empty_p[row_ids]), tok_rank < k_sp[row_ids], is_obs)
            is_obs = torch.where(role_t[row_ids], tok_rank < nobs_role_t[row_ids], is_obs)
            drop_sec_1 = torch.randint(1, 5, (B,), device=device)
            drop_sec_2 = torch.randint(1, 5, (B,), device=device)
            drop_two = torch.rand(B, device=device) < 0.35
            sec_dropped = is_sec_reg[row_ids] & ((tok_secs == drop_sec_1[row_ids]) | (drop_two[row_ids] & (tok_secs == drop_sec_2[row_ids])))
            is_obs = is_obs & (~sec_dropped)

            obs_rows = row_ids[is_obs]
            obs_toks = toks_t[is_obs]
            obs_rank = tok_rank[is_obs]
            obs_counts = torch.bincount(obs_rows, minlength=B)
            obs_starts = torch.cumsum(obs_counts, 0) - obs_counts
            pos_in_row = torch.arange(obs_toks.shape[0], device=device) - obs_starts[obs_rows]
            keep_pos = pos_in_row < max_obs
            obs_rows_k, obs_toks_k, pos_k, rank_k = obs_rows[keep_pos], obs_toks[keep_pos], pos_in_row[keep_pos], obs_rank[keep_pos]

            # OOV 唯讀輸入詞（role=anchor）：空池（k_anc=0）與刻意全空列嚴禁注入
            no_oov_row = empty_p | (role_t & (kanc_t == 0))
            oov_counts_kept = torch.zeros(B, dtype=torch.long, device=device)
            oov_rows_k = oov_toks_k = oov_pos_k = None
            if O > 0:
                oflat, olens = gather_rows(d["oov_offs"], d["oov"], idx)
                if olens.any():
                    olens_t = torch.from_numpy(olens).to(device)
                    otoks_t = torch.from_numpy(oflat.astype(np.int64) + V).to(device)
                    orow = torch.repeat_interleave(torch.arange(B, device=device), olens_t)
                    use_row = (torch.rand(B, device=device) < 0.65) & (olens_t > 0) & (~no_oov_row)
                    ostarts = torch.cumsum(olens_t, 0) - olens_t
                    opos = torch.arange(otoks_t.shape[0], device=device) - ostarts[orow]
                    okeep = use_row[orow] & (opos < 6)
                    if bool(okeep.any()):
                        oov_rows_k, oov_toks_k, oov_pos_k = orow[okeep], otoks_t[okeep], opos[okeep]
                        oov_counts_kept = torch.bincount(oov_rows_k, minlength=B)

            L_max = max(1, int((oov_counts_kept + obs_counts.clamp(max=max_obs)).max().item()))
            obs_pad = torch.full((B, L_max), pad_id, dtype=torch.long, device=device)
            obs_roles = torch.full((B, L_max), 2, dtype=torch.long, device=device)
            if oov_rows_k is not None:
                obs_pad[oov_rows_k, oov_pos_k] = oov_toks_k
                obs_roles[oov_rows_k, oov_pos_k] = 0
            lex_pos_k = oov_counts_kept[obs_rows_k] + pos_k
            obs_pad[obs_rows_k, lex_pos_k] = obs_toks_k
            is_draft_tok = role_t[obs_rows_k] & (rank_k >= kanc_t[obs_rows_k])
            obs_roles[obs_rows_k, lex_pos_k] = torch.where(is_draft_tok, 1, 0)

            # Corrupted Draft：草稿 25% 換成高難度干擾詞（30% 均勻 / 40% 頻率 / 30% 同花色），原詞回到 target
            dec_rows = dec_orig = dec_new = None
            corrupt_mask = is_draft_tok & (torch.rand(obs_toks_k.shape[0], device=device) < args.corrupt_p)
            c_idx = torch.nonzero(corrupt_mask, as_tuple=True)[0]
            if c_idx.numel() > 0:
                n_c = c_idx.numel()
                c_rows, c_pos, c_orig = obs_rows_k[c_idx], lex_pos_k[c_idx], obs_toks_k[c_idx]
                c_orig_sec = tag_sec_t[c_orig]
                src_u = torch.rand(n_c, device=device)
                decoys = torch.randint(0, V, (n_c,), device=device)
                m_freq = (src_u >= 0.30) & (src_u < 0.70)
                if bool(m_freq.any()):
                    decoys[m_freq] = torch.searchsorted(freq_cdf_t, torch.rand(int(m_freq.sum().item()), device=device)).clamp(max=V - 1)
                m_sec = src_u >= 0.70
                for s_id in range(5):
                    ms = m_sec & (c_orig_sec == s_id)
                    if bool(ms.any()):
                        pool_s = sec_pools_t[s_id]
                        decoys[ms] = pool_s[torch.randint(0, pool_s.numel(), (int(ms.sum().item()),), device=device)]
                bad = gt_mat[c_rows, decoys]
                if bool(bad.any()):
                    decoys[bad] = torch.randint(0, V, (int(bad.sum().item()),), device=device)
                keep_d = ~gt_mat[c_rows, decoys]
                obs_pad[c_rows[keep_d], c_pos[keep_d]] = decoys[keep_d]
                dec_rows, dec_orig, dec_new = c_rows[keep_d], c_orig[keep_d], decoys[keep_d]

            obs_mat = torch.zeros((B, V), dtype=torch.bool, device=device)
            v_r, v_c = torch.nonzero(obs_pad < V, as_tuple=True)
            obs_mat[v_r, obs_pad[v_r, v_c]] = True
            tgt_mat = gt_mat & (~obs_mat)

            opt.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", dtype=torch.bfloat16, enabled=device.type == "cuda"):
                logits = model(obs_pad, rats_t, hf_t, hc_t, eras_t, quals_t, obs_roles)

            compat_b = era_compat_t[eras_t]
            tgt_eff = tgt_mat & compat_b
            tgt_f = tgt_eff.to(torch.float32)
            bce_raw = F.binary_cross_entropy_with_logits(logits, tgt_f, reduction="none")
            pos_cell_w = torch.ones((B, V), dtype=torch.float32, device=device)
            sole_apply = (eras_t >= 2) & (sole_t >= 0)
            if bool(sole_apply.any()):
                s_rows = torch.nonzero(sole_apply, as_tuple=True)[0]
                pos_cell_w[s_rows, sole_t[s_rows]] = args.sole_anchor_w
            if args.asl_gamma_neg > 0.0:
                with torch.no_grad():
                    cell_w = torch.where(tgt_eff, pos_cell_w, torch.sigmoid(logits).pow(args.asl_gamma_neg))
            else:
                cell_w = torch.where(tgt_eff, pos_cell_w, torch.ones_like(pos_cell_w))
            cell_w.masked_fill_(obs_mat, 0.0)
            loss_bce = (bce_raw * cell_w).sum(dim=-1)
            del bce_raw, cell_w
            if args.listwise_w > 0.0:
                log_soft = F.log_softmax(logits.masked_fill(obs_mat, -1e4), dim=-1)
                lw_tgt = tgt_f * pos_cell_w
                loss_list = -(lw_tgt * log_soft).sum(dim=-1) / lw_tgt.sum(dim=-1).clamp(min=1.0)
                del log_soft, lw_tgt
            else:
                loss_list = torch.zeros_like(loss_bce)
            loss_comp = torch.zeros_like(loss_bce)
            if args.compat_w > 0.0:
                spec_rows = eras_t >= 1
                if bool(spec_rows.any()):
                    incompat_z = logits.masked_fill(~((~compat_b) & (~obs_mat)), -1e4)
                    l_comp = F.softplus(torch.topk(incompat_z, k=32, dim=-1).values).mean(dim=-1)
                    loss_comp = torch.where(spec_rows, l_comp, torch.zeros_like(l_comp))
                    del incompat_z, l_comp
            per_img = loss_bce + args.listwise_w * loss_list + args.compat_w * loss_comp
            loss = (per_img * w_t).mean()

            is_log = (global_step + 1) % args.log_every == 0 or step == steps_per_epoch - 1
            is_sample = (global_step + 1) % args.sample_every == 0 or step == steps_per_epoch - 1
            sample_rec = None
            if is_sample:
                sample_rec = _capture_samples(
                    torch, ep, step + 1, global_step + 1, bt, role_np, k_anc_np, l_draft_np, logits, obs_pad, obs_roles,
                    obs_mat, tgt_mat, dec_rows, dec_orig, dec_new, all_image_ids, tag_info, heat_cap_name, rating_mode, rng_mon,
                )
            empty_oov_bad = None
            if is_log:
                empty_oov_bad = int((((obs_pad >= V) & (obs_pad < pad_id)) & (role_t & (kanc_t == 0))[:, None]).sum().item())
                assert empty_oov_bad == 0, "空池分支被注入了 OOV"

            del pos_cell_w, compat_b, tgt_eff, tgt_f, gt_mat, obs_mat, tgt_mat
            loss.backward()
            grad_norm = torch.nn.utils.clip_grad_norm_(model.parameters(), 1.5)
            if not bool(torch.isfinite(loss.detach()) & torch.isfinite(grad_norm)):  # 更新權重前就停，壞值不會進模型或 EMA
                raise FloatingPointError(
                    f"第 {ep} 輪 step {step + 1}（global_step {global_step + 1}）出現非有限值，停訓："
                    f"loss={loss.item()} bce={loss_bce.mean().item()} list={loss_list.mean().item()} compat={loss_comp.mean().item()} "
                    f"grad_norm={grad_norm.item()} lr={sched.get_last_lr()[0]:.3e}；上一份 checkpoint：{last_ckpt or '無'}")
            opt.step()
            sched.step()
            global_step += 1
            with torch.no_grad():
                dcy = min(ema_decay, (1.0 + global_step) / (10.0 + global_step))
                for ep_p, p in zip(ema_model.parameters(), model.parameters()):
                    ep_p.mul_(dcy).add_(p, alpha=1.0 - dcy)
                acc_loss += torch.stack([loss.detach(), (loss_bce * w_t).mean().detach(), (loss_list * w_t).mean().detach(), (loss_comp * w_t).mean().detach()])
                loss_sum_t += loss.detach()
            acc_n += 1
            win_imgs += B
            win_stats.append({
                "exact": float((bt["branch"] == 0).mean()), "unk": float((bt["branch"] == 1).mean()), "cap": float((bt["branch"] == 2).mean()),
                "empty_pool": float(empty_np.mean()), "draft_ratio": float(role_np.mean()),
                "heat_flag_active": float(bt["hf_in"].any(1).mean()), "heat_cap_active": float((bt["hc_in"] != UNK_HEAT_CAP).mean()),
            })
            for c, v in bt["share_after"].items():
                last_cap_share.setdefault(c, []).append((v, bt["share_before"][c]))

            if sample_rec is not None:
                live.append("samples.jsonl", sample_rec)
            if is_log:
                vals = (acc_loss / max(1, acc_n)).tolist()
                now = time.monotonic()
                dt = now - win_t0
                st = time.monotonic() - t_step0
                step_secs_ema = dt / max(1, acc_n) if step_secs_ema is None else 0.7 * step_secs_ema + 0.3 * dt / max(1, acc_n)
                remaining = (n_epochs_run * steps_per_epoch - global_step) * step_secs_ema + (n_epochs_run - ep + 1) * epoch_eval_secs + 60.0
                ratios = {k: round(float(np.mean([w[k] for w in win_stats])), 4) for k in win_stats[0]}
                cap_share = {RATING_NAMES[c]: round(float(np.mean([a for a, _ in v])), 6) for c, v in sorted(last_cap_share.items())}
                cap_before = {RATING_NAMES[c]: round(float(np.mean([b for _, b in v])), 4) for c, v in sorted(last_cap_share.items())}
                vram = torch.cuda.max_memory_allocated(device) / 1024**3 if device.type == "cuda" else 0.0
                rec = {
                    "epoch": ep, "step": step + 1, "global_step": global_step, "t": round(prev_secs + now - t_train0, 2),
                    "loss_total": vals[0], "loss_bce": vals[1], "loss_list": vals[2], "loss_compat": vals[3],
                    "lr": float(sched.get_last_lr()[0]), "img_per_sec": round(win_imgs / max(1e-6, dt), 1),
                    "vram_gb": round(vram, 3), "branch_ratios": ratios, "cap_50_50_actual": cap_share,
                    "cap_50_50_before_norm": cap_before, "empty_pool_oov_tokens": empty_oov_bad, "last_step_sec": round(st, 4),
                }
                live.append("metrics.jsonl", rec)
                live.update(state="training", epoch=ep, step=step + 1, global_step=global_step, eta_sec=round(remaining, 1),
                            img_per_sec=rec["img_per_sec"], vram_gb=rec["vram_gb"], last_loss=vals[0], lr=rec["lr"])
                if global_step == args.log_every or (step + 1) % 200 == 0 or step == steps_per_epoch - 1 or dry:
                    print(f"  [ep {ep} step {step+1}/{steps_per_epoch}] loss={vals[0]:.3f} bce={vals[1]:.2f} list={vals[2]:.3f} "
                          f"comp={vals[3]:.4f} | {rec['img_per_sec']:.0f} img/s | VRAM {vram:.2f} GB | cap50/50={cap_share}", flush=True)
                acc_loss.zero_()
                acc_n = 0
                win_t0 = time.monotonic()
                win_imgs = 0
                win_stats = []
                last_cap_share = {}

        # 每輪在 Cal 前 N 張看進度（絕不看 Test）
        live.update(state="evaluating", phase=f"第 {ep} 輪 Cal 評估")
        bad = [f"{tn}.{pn}" for tn, md in (("raw", model), ("ema", ema_model)) for pn, p in md.named_parameters() if not bool(torch.isfinite(p).all())]
        if bad:
            raise FloatingPointError(f"第 {ep} 輪結束時權重含非有限值，停訓且不存檔：{bad[:8]}；上一份 checkpoint：{last_ckpt or '無'}")
        t_ev = time.monotonic()
        ev_name, ev_mod = ("ema", ema_model) if ep >= 3 else ("raw", model)
        ev = epoch_eval(ev_mod, 1024 if dry else args.cal_eval_n)
        epoch_eval_secs = time.monotonic() - t_ev
        gate = model.q_cond_gate.detach().float().cpu().numpy()
        train_loss = float(loss_sum_t.item()) / max(1, steps_per_epoch)
        ev_ndcg, ev_nll = cal_score(ev)
        if best["state"] is None or ev_nll < best["nll"]:
            best = {"epoch": ep, "nll": ev_nll, "ndcg": ev_ndcg, "model": ev_name,
                    "state": {k: v.detach().cpu().clone() for k, v in ev_mod.state_dict().items()}}
        ep_rec = {
            "epoch": ep, "train_loss": train_loss, "secs": round(time.monotonic() - ep_t0, 1), "eval_secs": round(epoch_eval_secs, 1),
            "eval_model": ev_name, "cal": ev, "best_epoch": best["epoch"], "q_cond_gate": np.round(gate, 4).tolist(),
            "q_cond_gate_rows": list(QUERY_NAMES), "q_cond_gate_cols": list(COND_NAMES),
        }
        history.append(ep_rec)
        live.append("epochs.jsonl", ep_rec)
        if not args.no_epoch_ckpt:
            live.update(phase=f"第 {ep} 輪存檔")
            own_file = last_ckpt is not None and Path(last_ckpt).resolve() == args.epoch_ckpt.resolve()
            saved = _atomic_torch_save(torch, {
                **ckpt_base, "state_dict": best["state"],  # best 權重放在 state_dict，--export-from-ckpt 可直接用
                "train_state": {
                    "epoch": ep, "global_step": global_step, "train_secs": prev_secs + time.monotonic() - t_train0,
                    "model": model.state_dict(), "ema": ema_model.state_dict(), "opt": opt.state_dict(), "sched": sched.state_dict(),
                    "best": {k: v for k, v in best.items() if k != "state"}, "history": history,
                    "perm": sampler.perm, "perm_pos": sampler.pos,
                    "rng": rng.bit_generator.state, "rng_mon": rng_mon.bit_generator.state, "np_rng": np.random.get_state(),
                    "torch_rng": torch.get_rng_state(), "cuda_rng": torch.cuda.get_rng_state(device) if device.type == "cuda" else None,
                    "device": device.type, "torch_version": str(torch.__version__), "script_sha": script_sha,
                },
            }, args.epoch_ckpt, keep_prev=not own_file)
            if saved:
                last_ckpt = args.epoch_ckpt
                print(f"[ckpt] 第 {ep} 輪已存 {args.epoch_ckpt}（best=第 {best['epoch']} 輪）", flush=True)
            live.update(ckpt={"path": str(last_ckpt) if last_ckpt else None, "last_save_ok": saved, "epoch": ep, "best_epoch": best["epoch"]})
        print(f"Epoch {ep}/{n_epochs_run} ({time.monotonic()-ep_t0:.1f}s) loss={train_loss:.3f} | 50%: R@10={100*ev['mask50']['r10']:.1f}% "
              f"NDCG={100*ev['mask50']['ndcg']:.1f}% NLL={ev['mask50']['nll']:.1f} mass={ev['mask50']['mass']:.2f}x | 3-Anc NDCG="
              f"{100*ev['anc3']['ndcg']:.1f}% | 1-Anc NDCG={100*ev['anc1']['ndcg']:.1f}% | blind50 NDCG={100*ev['mask50_blind']['ndcg']:.1f}%",
              flush=True)
        if ep < n_epochs_run:
            live.update(state="training", phase="訓練")
        win_t0 = time.monotonic()  # 評估與存檔時間不算進下一輪的速度和 ETA

    train_secs = prev_secs + time.monotonic() - t_train0
    print(f"[DONE TRAINING] {train_secs:.1f}s", flush=True)

    # ---------------- 選模（只看 Cal：真值 50%＋3-Anc＋盲測 50%）
    live.update(state="calibrating", phase="選模（Cal）")
    n_sel = 512 if dry else min(cal_pack["n"], 8192)

    def sel_score(mod):
        return cal_score(epoch_eval(mod, n_sel))

    ndcg_raw, nll_raw = sel_score(model)
    ndcg_ema, nll_ema = sel_score(ema_model)
    best_mod = ema_model if (nll_ema <= nll_raw + 0.35 and ndcg_ema >= ndcg_raw - 0.001) else model
    chosen = "ema" if best_mod is ema_model else "raw"
    print(f"[select on Cal] raw NDCG={100*ndcg_raw:.2f}% NLL={nll_raw:.2f} vs EMA NDCG={100*ndcg_ema:.2f}% NLL={nll_ema:.2f} -> {chosen}", flush=True)
    if best["state"] is not None and best["epoch"] < n_epochs_run:  # 最佳輪不是最後一輪：同一份 Cal 再比一次
        best_ep_model = copy.deepcopy(ema_model)
        best_ep_model.load_state_dict(best["state"])
        ndcg_best, nll_best = sel_score(best_ep_model)
        ndcg_cur, nll_cur = (ndcg_ema, nll_ema) if best_mod is ema_model else (ndcg_raw, nll_raw)
        if nll_best < nll_cur and ndcg_best >= ndcg_cur - 0.001:
            best_mod, chosen = best_ep_model, f"best_ep{best['epoch']}_{best['model']}"
        print(f"[select on Cal] best epoch {best['epoch']} NDCG={100*ndcg_best:.2f}% NLL={nll_best:.2f} -> {chosen}", flush=True)
    del opt
    if device.type == "cuda":
        torch.cuda.empty_cache()

    if args.save_ckpt:
        if _atomic_torch_save(torch, {**ckpt_base, "state_dict": best_mod.state_dict(), "selected": chosen}, args.save_ckpt):
            print(f"[ckpt] saved {args.save_ckpt}", flush=True)

    # ---------------- int8 量化（寫回 best_mod，校準對真實 int8 logits 做）
    live.update(phase="int8 量化")
    w_prior = all_weights.astype(np.float64).copy()
    w_prior[:train_n] *= train_ok
    era_log_prior = v5.compute_era_log_priors(all_tags[:tr_tok_end], all_lens[:train_n], all_eras[:train_n], w_prior[:train_n].astype(np.float32), V, tag_prior, tau=1000.0)
    sd = {k: v.detach().float().cpu().numpy() for k, v in best_mod.state_dict().items()}
    out = {
        "version": np.int32(VERSION),
        "asl_gamma_neg": np.float32(args.asl_gamma_neg),
        "dim": np.int32(args.dim), "heads": np.int32(args.heads), "n_layers": np.int32(args.layers), "ffn": np.int32(args.ffn),
        "tags": np.asarray(mochi_tags, dtype="U"),
        "tag_sec": tag_sec.astype(np.int8),
        "tag_shown_heat": tag_shown_heat.astype(np.int8),
        "query_embs": sd["query_embs"][0].astype(np.float16),
        "rating_emb": sd["rating_emb.weight"].astype(np.float16),                 # (8, D)
        "rating_rows": np.asarray(RATING_ROWS, dtype="U"),
        "heat_flag_emb": sd["heat_flag_emb"].astype(np.float16),                  # (4, D)
        "heat_flag_rows": np.asarray(HEAT_FLAGS, dtype="U"),
        "heat_cap_emb": sd["heat_cap_emb.weight"][:4].astype(np.float16),         # (4, D)，UNK = 0 向量（不存）
        "heat_cap_rows": np.asarray(HEAT_CAP_ROWS, dtype="U"),
        "era_emb": sd["era_emb.weight"].astype(np.float16),
        "qual_emb": sd["qual_emb.weight"].astype(np.float16),
        "q_cond_gate": sd["q_cond_gate"].astype(np.float16),                      # (6, 5)
        "q_cond_cols": np.asarray(COND_NAMES, dtype="U"),
        "sec_emb": sd["sec_emb.weight"][:6].astype(np.float16),
        "role_emb": sd["role_emb.weight"][:3].astype(np.float16),                 # (3, D) anchor/draft/pad
        "out_ln_w": sd["out_ln.weight"].astype(np.float16),
        "out_ln_b": sd["out_ln.bias"].astype(np.float16),
        "out_bias": sd["out_bias"].astype(np.float16),
        "log_prior": np.log(tag_prior).astype(np.float16),
        "raw_log_prior": np.log(raw_tag_prior).astype(np.float16),
        "era_log_prior": era_log_prior.astype(np.float16),
        "cal_tier_edges": np.asarray([3, 15], dtype=np.int32),
    }
    emb_q, emb_sc = v5.quantize_row_int8(sd["emb.weight"][:V])
    out["emb_q"], out["emb_scale"] = emb_q, emb_sc
    deq = np.zeros((pad_id + 1, args.dim), dtype=np.float32)
    deq[:V] = emb_q.astype(np.float32) * emb_sc.astype(np.float32)
    if O > 0:
        oq, osc = v5.quantize_row_int8(sd["emb.weight"][V : V + O])
        out["oov_tags"] = np.asarray(oov_tags, dtype="U")
        out["oov_sec"] = oov_sec.astype(np.int8)
        out["oov_emb_q"], out["oov_emb_s"] = oq, osc
        deq[V : V + O] = oq.astype(np.float32) * osc.astype(np.float32)
    with torch.no_grad():
        best_mod.emb.weight.copy_(torch.from_numpy(deq).to(device))
    del deq
    for li in range(args.layers):
        for nm in ("ln1", "ln2"):
            out[f"l{li}_{nm}_w"] = sd[f"blocks.{li}.{nm}.weight"].astype(np.float16)
            out[f"l{li}_{nm}_b"] = sd[f"blocks.{li}.{nm}.bias"].astype(np.float16)
        for wn in ("qkv", "proj", "w12", "w3"):
            q, sc = v5.quantize_row_int8(sd[f"blocks.{li}.{wn}.weight"])
            out[f"l{li}_{wn}_q"], out[f"l{li}_{wn}_s"] = q, sc
            with torch.no_grad():
                getattr(best_mod.blocks[li], wn).weight.copy_(torch.from_numpy(q.astype(np.float32) * sc.astype(np.float32)).to(device))

    # ---------------- 三檔階層校準（Cal、真實 int8 logits、訓練同分布條件 mix）
    live.update(phase="三檔校準（Cal）")
    t_cal = time.monotonic()
    freq_bkt = v5.make_freq_buckets(raw_tag_prior, n_buckets=6)
    group_of_tag = (tag_sec.astype(np.int64) * 6 + freq_bkt).astype(np.int64)
    group_t = torch.from_numpy(group_of_tag).to(device)
    z_parts, y_parts, v_parts, tier_parts, w_parts = [], [], [], [], []
    for variant in ("kobs", "50", "sp", "1a"):
        sel = np.arange(cal_pack["n"]) if variant in ("kobs", "50") else np.arange(min(cal_pack["n"], 4096))
        z_parts.append(forward_pack(best_mod, cal_pack, variant, "mix", sel, as_torch=True))
        for s in range(0, len(sel), 4096):
            ii = sel[s : s + 4096]
            tg, om = dense_tgt(cal_pack["rows"][ii], cal_pack[f"obs_{variant}"][ii], variant)
            y_parts.append(torch.from_numpy(tg).to(device))
            v_parts.append(torch.from_numpy(~om).to(device))
        tier_parts.append(tier_of(cal_pack[f"len_{variant}"][sel]))
        w_parts.append(cal_pack["mix_w"][sel])
    w_all = torch.from_numpy(np.concatenate(w_parts)).to(device)
    z_all = torch.cat(z_parts, 0)
    y_all = torch.cat(y_parts, 0)
    v_all = torch.cat(v_parts, 0)
    tier_all = np.concatenate(tier_parts)
    del z_parts, y_parts, v_parts

    cal_S = np.ones((3, V), dtype=np.float32)
    cal_B = np.zeros((3, V), dtype=np.float32)
    cal_rows_per_tier = {}
    for ti, tn in enumerate(CAL_TIERS):
        rows_t = torch.from_numpy(np.flatnonzero(tier_all == ti)).to(device)
        cal_rows_per_tier[tn] = int(rows_t.numel())
        if rows_t.numel() == 0:
            continue
        log_a = torch.zeros(36, device=device, requires_grad=True)
        b_p = torch.zeros(36, device=device, requires_grad=True)
        c_opt = torch.optim.Adam([log_a, b_p], lr=0.05)
        Nt = rows_t.numel()
        Wt = float(w_all[rows_t].sum())
        for _ in range(40):
            c_opt.zero_grad(set_to_none=True)
            for s in range(0, Nt, 2048):
                rr = rows_t[s : s + 2048]
                zc = z_all[rr].float() * torch.exp(log_a.clamp(-0.6, 0.6))[group_t][None, :] + b_p[group_t][None, :]
                bce = F.binary_cross_entropy_with_logits(zc, y_all[rr].float(), reduction="none") * v_all[rr].float()
                ((bce.sum(dim=1) * w_all[rr]).sum() / Wt).backward()
            (0.02 * (log_a.pow(2).sum() + b_p.pow(2).sum())).backward()
            c_opt.step()
        cal_S[ti] = torch.exp(log_a.detach().clamp(-0.6, 0.6)).cpu().numpy()[group_of_tag]
        cal_B[ti] = b_p.detach().cpu().numpy()[group_of_tag]
        print(f"[cal {tn}] rows={Nt:,} scale=[{cal_S[ti].min():.3f},{cal_S[ti].max():.3f}] bias=[{cal_B[ti].min():+.3f},{cal_B[ti].max():+.3f}]", flush=True)
    del z_all, y_all, v_all
    if device.type == "cuda":
        torch.cuda.empty_cache()
    for ti, tn in enumerate(CAL_TIERS):
        out[f"cal_scale_{tn}"] = cal_S[ti].astype(np.float16)
        out[f"cal_bias_{tn}"] = cal_B[ti].astype(np.float16)
    cal_tuple = (cal_S, cal_B)
    print(f"[cal] three-tier calibration in {time.monotonic()-t_cal:.1f}s", flush=True)

    # ---------------- 稀少聯合格專項留出驗證（只用 Train 最新一段的留出列；Cal 已用於校準、Test 不看）
    live.update(phase="稀少格留出驗證")
    rare_report = []
    for ci, cell in enumerate(rare_cells):
        rows = cell["holdout_rows"].astype(np.int64)
        if dry:
            rows = rows[:96]  # 試跑只走流程
        rec = {"rating": cell["rating"], "flag": cell["flag"], "train_joint": cell["train_joint"], "marginal_flag": cell["marginal_flag"],
               "holdout_n": int(len(cell["holdout_rows"])), "cal_n": cell["cal_n"], "cal_used": False, "eval_n": int(len(rows)),
               "holdout_id_range": [int(all_image_ids[rows[0]]), int(all_image_ids[rows[-1]])] if len(rows) else None}
        if len(rows) < 30:
            rec.update(status="insufficient", recommended="hard_filter",
                       note="留出樣本不足 30 張，不信任模型排序：heat_flag 送 UNK、保留 heat_cap，交由 _valid_info 硬過濾＋complete_level() 單格保底")
            rare_report.append(rec)
            continue
        pk = build_eval_pack(rows, seed=4242 + ci)
        n = pk["n"]
        ri, fi = cell["rating_id"], cell["flag_id"]
        cap_level = fi + 1  # act=1 tease=2 flash=3 sex=4
        one_f = np.zeros((n, 4), np.float32)
        one_f[:, fi] = 1.0
        zf = np.zeros((n, 4), np.float32)
        hc = np.full(n, fi if fi < 3 else UNK_HEAT_CAP, np.int64)
        unk_hc = np.full(n, UNK_HEAT_CAP, np.int64)
        rr = np.full(n, ri, np.int64)
        conds = {"full": (rr, one_f, hc), "relax_flag": (rr, zf, hc), "relax_cap": (rr, one_f, unk_hc), "both_unk": (rr, zf, unk_hc)}
        res = {}
        for cname, cv in conds.items():
            pk["cond"][cname] = cv
            m_out = {}
            for variant in ("sp", "50"):
                z = forward_pack(best_mod, pk, variant, cname)
                r = eval_rows(z, pk, variant, cal=cal_tuple)
                a = agg(r)
                top = r["top20"]
                a["above_cap_leak20"] = float((tag_shown_heat[top] > cap_level).mean()) if cap_level < 4 else 0.0
                a["sex_ctx_leak20"] = float(is_sexctx_np[top].mean())
                m_out[variant] = {k: (round(v, 5) if isinstance(v, float) else v) for k, v in a.items()}
            res[cname] = m_out
        rec["metrics"] = res
        # relax_cap／both_unk 只當診斷對照，不能被選為回退：拿掉上限等於放行更高尺度
        loose, full = res["both_unk"], res["full"]

        def passes(c):
            ok = True
            for variant in ("sp", "50"):
                m_c, m_r, m_f = res[c][variant], loose[variant], full[variant]
                if cap_level < 4:
                    for lk in ("above_cap_leak20", "sex_ctx_leak20"):
                        ok &= m_c[lk] <= m_r[lk] + 0.005  # 不比完全不設限更差
                        ok &= m_c[lk] <= m_f[lk]          # 回退不得比 full 更容易外洩（不給容許差）
                ok &= m_c["ndcg"] >= m_r["ndcg"] - 0.01
                ok &= 0.80 <= m_c["mass"] <= 1.25
            return bool(ok)

        if passes("full"):
            rec.update(status="pass", recommended="full")
        elif passes("relax_flag"):
            rec.update(status="fallback", recommended="relax_flag",
                       note="推論端此格自動回退：heat_flag 送 UNK、保留 heat_cap，並保留 _valid_info 硬過濾＋complete_level() 單格保底")
        else:
            rec.update(status="fail", recommended="hard_filter",
                       note="full 與 relax_flag 都不合格：heat_flag 送 UNK、heat_cap 仍要保留，不信任模型排序，交由 _valid_info 硬過濾＋complete_level() 單格保底")
        rare_report.append(rec)
        print(f"[rare] {cell['rating']}+{cell['flag']}: n={n} -> {rec['status']} ({rec['recommended']})", flush=True)
    fallback_table = {f"{r['rating']}|flag={r['flag']}|cap<={r['flag'] if r['flag'] != 'sex' else 'UNK'}": r["recommended"] for r in rare_report}

    # ---------------- 嚴格未見 Test（只報告）
    live.update(phase="Test 報告")
    test_res = {}
    for variant, cond in (("50", "truth"), ("sp", "truth"), ("1a", "truth"), ("kobs", "truth"), ("50", "blind"), ("50", "cap"), ("sp", "cap")):
        z = forward_pack(best_mod, test_pack, variant, cond)
        r0 = eval_rows(z, test_pack, variant)
        r1 = eval_rows(z, test_pack, variant, cal=cal_tuple)
        key = f"{'mask50' if variant == '50' else {'sp': 'anc3', '1a': 'anc1', 'kobs': 'kobs'}[variant]}_{cond}"
        test_res[key] = {"pre_cal": agg(r0), "post_cal": agg(r1)}
        if variant == "kobs":
            tiers = tier_of(test_pack["len_kobs"])
            test_res[key]["post_cal_tier"] = {tn: agg(r1, tiers == ti) for ti, tn in enumerate(CAL_TIERS)}
        if variant == "50" and cond == "truth":
            test_res["per_rating_truth"] = {rn: agg(r1, test_pack["R"] == ri) for ri, rn in enumerate(RATING_NAMES)}
        del z
    env_sel = np.flatnonzero(test_pack["valid_env"])
    if len(env_sel):
        test_res["env_truth"] = agg(eval_rows(forward_pack(best_mod, test_pack, "env", "truth", env_sel), test_pack, "env", env_sel, sec_only=env_mask_np), with_nll=False)
    mod_viol, hist_viol = eval_era_violation(best_mod, test_pack)
    test_res["modern_viol20"], test_res["hist_macro_viol20"] = mod_viol, hist_viol
    # 四種角色固定考卷（空池 / 三釘長草稿 / 含干擾草稿 / 含 OOV 三釘）
    role_res = {}
    for rk in v8_exams.ROLE_CASES:
        rsel = np.flatnonzero(test_pack[f"valid_{rk}"])
        if not len(rsel):
            continue
        for cond in ("blind", "truth"):
            z_r = forward_pack(best_mod, test_pack, rk, cond, sel=rsel)
            r_post = eval_rows(z_r, test_pack, rk, sel=rsel, cal=cal_tuple)
            role_res[f"{rk}_{cond}"] = agg(r_post)
            del z_r
    test_res["role_cases"] = role_res
    if args.base_model:
        def _score_common(sel_idx, shared_mask, z_v5):
            r_v5 = eval_rows(z_v5, test_pack, "sp", sel=sel_idx, sec_only=shared_mask)
            z_v8 = forward_pack(best_mod, test_pack, "sp", "blind", sel=sel_idx)
            r_v8 = eval_rows(z_v8, test_pack, "sp", sel=sel_idx, cal=cal_tuple, sec_only=shared_mask)
            return {"v5": agg(r_v5, with_nll=False), "v8": agg(r_v8, with_nll=False)}
        test_res["v5_common_vocab_blind"] = v8_exams.blind_baseline(
            args.base_model, test_pack, mochi_tags, _score_common, limit=min(2048, test_pack["n"])
        )

    # ---------------- 匯出
    meta = {
        "version": VERSION, "run_id": args.run_id, "dry_run": dry, "selected": chosen,
        "exam_file": exam_info,
        "rating_rows": RATING_ROWS, "heat_flag_rows": HEAT_FLAGS, "heat_cap_rows": HEAT_CAP_ROWS, "heat_cap_unk": "zero vector",
        "q_cond_cols": COND_NAMES, "query_rows": QUERY_NAMES, "cal_tiers": {"sparse": "0-3", "mid": "4-15", "dense": "16+", "empty_pool": "sparse"},
        "shown_heat_source": "web/engine.js:5157 shownHeatOfItem(item, DEFAULT_TEASE_SUBS={pose_situ})",
        "split": split, "vocab": {"V": V, "O": O, "wiki_merged": mp["wiki_recovered"], "still_missing": mp["unrecovered"]},
        "sampling": {"p_unk": args.p_unk, "p_exact": args.p_exact, "p_cap": args.p_cap, "heat_flag_drop": args.heat_flag_drop,
                     "heat_cap_drop": args.heat_cap_drop, "heat_cap_unk_ipw": "m<=3: 1/heat_cap_drop", "role_p": args.role_p, "empty_pool_p": args.empty_pool_p,
                     "max_anchor": args.max_anchor, "max_draft": args.max_draft, "corrupt_p": args.corrupt_p},
        "cap_50_50_assert": cap_assert, "rare_cells": rare_report, "rare_fallback": fallback_table,
        "cal_rows_per_tier": cal_rows_per_tier,
    }
    out["meta_json"] = np.asarray(_dumps(meta))
    out["rare_fallback_json"] = np.asarray(_dumps(fallback_table))
    args.out.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(args.out, **out)
    sz = args.out.stat().st_size / 1024**2
    print(f"\n[EXPORT v8a] {args.out} ({sz:.2f} MiB, version={VERSION})", flush=True)
    for k in ("mask50_truth", "anc3_truth", "anc1_truth", "mask50_blind", "mask50_cap"):
        a, b = test_res[k]["pre_cal"], test_res[k]["post_cal"]
        print(f"  Test {k:13s}: R@10={100*b['r10']:.1f}% NDCG={100*b['ndcg']:.1f}% NLL {a['nll']:.2f}->{b['nll']:.2f} mass {a['mass']:.2f}x->{b['mass']:.2f}x", flush=True)
    print(f"  Modern Viol@20={100*mod_viol:.2f}% | Hist Macro Viol@20={100*hist_viol:.2f}%", flush=True)

    rep = {
        "version": VERSION, "run_id": args.run_id, "dry_run": dry, "out": str(args.out), "size_mib": round(sz, 3), "params": int(n_params),
        "arch": {"dim": args.dim, "heads": args.heads, "layers": args.layers, "ffn": args.ffn, "vocab": V, "oov": O},
        "train_secs": round(train_secs, 1), "seed": args.seed, "selected": chosen,
        "q_cond_gate": np.round(sd["q_cond_gate"].astype(np.float64), 4).tolist(),
        "split": split, "joint_table_train": jt_train, "cap_50_50_assert": cap_assert,
        "rare_cells": rare_report, "rare_fallback": fallback_table, "test": test_res, "meta": meta,
    }
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_bytes(_dumps(rep).encode("utf-8"))
    print(f"[report] {args.report}", flush=True)
    live.update(state="done", phase="完成", out=str(args.out), size_mib=round(sz, 3), report=str(args.report), test=test_res,
                rare_report=rare_report, rare_fallback=fallback_table, selected=chosen, train_secs=round(train_secs, 1), eta_sec=0)


def _capture_samples(torch, ep, step, gstep, bt, role_np, k_anc_np, l_draft_np, logits, obs_pad, obs_roles, obs_mat, tgt_mat,
                     dec_rows, dec_orig, dec_new, all_image_ids, tag_info, heat_cap_name, rating_mode, rng) -> dict:
    """抽 3 張：空池／釘牌＋草稿、上限分級、一般；記錄條件、四色牌面、Top-15 與正解排名。"""
    B = len(bt["idx"])
    branch = bt["branch"]
    pools = [
        np.flatnonzero(role_np & (k_anc_np == 0)), np.flatnonzero(role_np & (k_anc_np > 0)),
        np.flatnonzero((branch == 2) & ~role_np), np.flatnonzero((branch != 2) & ~role_np),
    ]  # 上限、一般兩格只從沒切 Anchor/Draft 的列挑，三張才會各是一種情境
    picks: list[tuple[int, str]] = []
    first = pools[0] if (len(pools[0]) and rng.random() < 0.5) or not len(pools[1]) else pools[1]
    for pool, kind in ((first, "anchor_draft"), (pools[2], "cap"), (pools[3], "natural")):
        cand = [int(x) for x in pool if int(x) not in {p for p, _ in picks}]
        if not cand:
            cand = [x for x in range(B) if x not in {p for p, _ in picks}]
        r = int(rng.choice(cand))
        picks.append((r, "empty_pool" if role_np[r] and k_anc_np[r] == 0 else ("anchor_draft" if role_np[r] else kind)))
    rows_t = torch.tensor([p for p, _ in picks], device=logits.device)
    with torch.no_grad():
        lg = logits[rows_t].float()
        om = obs_mat[rows_t]
        tg = tgt_mat[rows_t]
        z = lg.masked_fill(om, float("-inf"))
        order = torch.argsort(z, dim=1, descending=True)
        rank_of = torch.empty_like(order)
        rank_of.scatter_(1, order, torch.arange(order.shape[1], device=order.device).unsqueeze(0).expand_as(order).contiguous())
        top_idx = order[:, :15].cpu().numpy()
        top_p = torch.sigmoid(torch.gather(lg, 1, order[:, :15])).cpu().numpy()
        tg_np = tg.cpu().numpy()
        rank_np = rank_of.cpu().numpy()
        obs_np = obs_pad[rows_t].cpu().numpy()
        role_np_rows = obs_roles[rows_t].cpu().numpy()
        dec = []
        if dec_rows is not None and dec_rows.numel() > 0:
            dec = list(zip(dec_rows.cpu().tolist(), dec_orig.cpu().tolist(), dec_new.cpu().tolist()))
    samples = []
    for j, (r, kind) in enumerate(picks):
        decoy_ids = {nw for rr, _, nw in dec if rr == r}
        anchors, drafts = [], []
        for tid, rl in zip(obs_np[j], role_np_rows[j]):
            if rl == 2:
                continue
            if rl == 0:
                anchors.append(tag_info(int(tid)))
            elif int(tid) not in decoy_ids:
                drafts.append(tag_info(int(tid)))
        decoys = []
        for rr, orig, nw in dec:
            if rr == r:
                o_i, n_i = tag_info(orig), tag_info(nw)
                decoys.append({"orig": o_i["tag"], "orig_zh": o_i["zh"], "decoy": n_i["tag"], "decoy_zh": n_i["zh"], "sec": o_i["sec"]})
        tgt_ids = np.flatnonzero(tg_np[j])
        targets = [tag_info(int(t)) for t in tgt_ids]
        ranks = rank_np[j][tgt_ids] + 1
        preds = []
        for k in range(15):
            info = tag_info(int(top_idx[j, k]))
            preds.append({"tag": info["tag"], "zh": info["zh"], "section": info["sec"], "prob": round(float(top_p[j, k]), 4), "hit": bool(tg_np[j, top_idx[j, k]])})
        hits = int(sum(p["hit"] for p in preds))
        mode, mode_label = rating_mode(int(bt["rating_in"][r]))
        hc = int(bt["hc_in"][r])
        samples.append({
            "slot": j, "kind": kind, "epoch": ep, "step": step, "global_step": gstep,
            "image_id": int(all_image_ids[bt["idx"][r]]),
            "conditions": {
                "rating_mode": mode, "rating_label": mode_label, "rating_true": RATING_NAMES[int(bt["R"][r])],
                "heat_flags": [HEAT_FLAGS[i] for i in range(4) if bt["hf_in"][r, i]],
                "heat_flags_true": [HEAT_FLAGS[i] for i in range(4) if bt["hf_true"][r, i]],
                "heat_cap": heat_cap_name(hc), "max_heat_true": HEAT_LEVELS[int(bt["max_heat"][r])],
                "era": ERAS[int(bt["era_in"][r])], "era_true": ERAS[int(bt["era_raw"][r])],
                "qual": QUAL_NAMES[int(bt["qual_in"][r])], "weight": round(float(bt["w"][r]), 4),
                "cap_pair": ("R=c" if bt["is_eq"][r] else "R<c") if bt["branch"][r] == 2 else None,
            },
            "k_anc": int(k_anc_np[r]), "L_draft": int(l_draft_np[r]),
            "anchor_tags": anchors, "draft_tags": drafts, "decoy_replacements": decoys,
            "masked_targets": targets, "top15_preds": preds,
            "target_ranks": {
                "n_targets": int(len(tgt_ids)), "mean": round(float(ranks.mean()), 1) if len(ranks) else None,
                "median": float(np.median(ranks)) if len(ranks) else None, "hits_at_15": hits,
                "recall_at_15": round(hits / max(1, len(tgt_ids)), 4),
            },
        })
    return {"epoch": ep, "step": step, "global_step": gstep, "samples": samples}


if __name__ == "__main__":
    main()
