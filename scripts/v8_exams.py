"""V8 固定考卷。題目、角色與標準答案均獨立於訓練和監控亂數。"""
import hashlib
import os
from pathlib import Path

import numpy as np

ROLE_CASES = ("empty", "draft", "noise", "oov")


def add_role_cases(pk, data, vocab_size, pad_id, max_obs, seed):
    """真正的空輸入、三釘長草稿、相同草稿換入干擾詞，以及有實際詞表外輸入的三釘題。"""
    n = pk["n"]
    rng = np.random.default_rng(seed)
    for key in ROLE_CASES:
        width = 1 if key == "empty" else min(max_obs, 9 if key == "oov" else 48)
        pk["obs_" + key] = np.full((n, width), pad_id, np.int64)
        pk["roles_" + key] = np.full((n, width), 2, np.int64)
        pk["len_" + key] = np.zeros(n, np.int64)
        pk["valid_" + key] = np.ones(n, bool)
    for i, row in enumerate(pk["rows"]):
        a, b = data["offs"][row:row + 2]
        truth = data["tags"][a:b]
        anchors = pk["obs_sp"][i, :3]
        pool = set(map(int, truth))
        rest = [int(t) for t in truth if t not in anchors]
        rng.shuffle(rest)
        draft = rest[:min(45, max_obs - 3, len(rest) - 1)]
        count = len(draft) + 3
        for key in ("draft", "noise"):
            pk["obs_" + key][i, :count] = [*anchors, *draft]
            pk["roles_" + key][i, :3] = 0
            pk["roles_" + key][i, 3:count] = 1
            pk["len_" + key][i] = count
        for j in rng.choice(len(draft), max(1, len(draft) // 4), replace=False):
            decoy = int(rng.integers(vocab_size))
            while decoy in pool:
                decoy = int(rng.integers(vocab_size))
            pool.add(decoy)
            pk["obs_noise"][i, 3 + j] = decoy
        a, b = data["oov_offs"][row:row + 2]
        k = min(int(b - a), 6, max_obs - 3)
        if not k:
            pk["valid_oov"][i] = False
            continue
        pk["obs_oov"][i, :3] = anchors
        pk["obs_oov"][i, 3:3+k] = data["oov"][a:a+k].astype(np.int64) + vocab_size
        pk["roles_oov"][i, :3+k] = 0
        pk["len_oov"][i] = 3 + k


def freeze_exams(path, packs, data, tags, oov_tags):
    """存下完整題目，若已有同名考卷就逐欄核對。拒絕覆蓋不同版本。"""
    arrays = {"tags": np.asarray(tags, dtype="U"), "oov_tags": np.asarray(oov_tags, dtype="U")}
    for label, pk in packs.items():
        for key, val in pk.items():
            if isinstance(val, np.ndarray):
                arrays[label + "_" + key] = val
        for mode, cond in pk["cond"].items():
            for name, val in zip(("rating", "flags", "cap"), cond):
                arrays[f"{label}_{mode}_{name}"] = val
        lo, hi = data["offs"][pk["rows"][0]], data["offs"][pk["rows"][-1] + 1]
        arrays[label + "_tokens"] = data["tags"][lo:hi]
        arrays[label + "_lengths"] = data["lens"][pk["rows"]]
    digest = hashlib.sha256()
    for name, arr in sorted(arrays.items()):
        digest.update(f"{name}:{arr.dtype}:{arr.shape}".encode())
        digest.update(arr.tobytes())
    if path.exists():
        with np.load(path, allow_pickle=False) as saved:
            if set(saved.files) != set(arrays) or any(not np.array_equal(saved[k], v) for k, v in arrays.items()):
                raise SystemExit(f"固定考卷不同，請檢查資料或改用新的 --exam-file：{path}")
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(path.name + ".tmp")
        with tmp.open("wb") as fh:
            np.savez_compressed(fh, **arrays)
        os.replace(tmp, path)
    return {"path": str(path), "sha256": digest.hexdigest()}


def blind_baseline(path, pk, tags, score, limit):
    """V5 與 V8 同一批三釘盲測，只計雙方共有詞彙。保留基準權重摘要。"""
    import tag_completer as tc
    model = tc._load_model(Path(path))
    if not model or model["version"] != 5:
        raise SystemExit(f"--base-model 需要可讀的 V5 權重：{path}")
    ids = np.array([model["tag2idx"].get(tc._norm(t), -1) for t in tags])
    shared = ids >= 0
    anchors = ids[pk["obs_sp"][:, :3]]
    sel = np.flatnonzero((anchors >= 0).all(1))[:limit]
    if not len(sel) or shared.sum() < 24:
        raise SystemExit("V5 與 V8 的共同詞表或共同三釘題不足")
    logits = np.zeros((len(sel), len(tags)), np.float32)
    for i in range(0, len(sel), 32):
        rows = anchors[sel[i:i+32]].tolist()
        z = tc._forward_v4_batch(model, rows, req_heat=3, req_rating=4, req_era=0, n_anchors=3)
        gamma = model.get("asl_gamma_neg", 0.)
        if gamma:
            z -= gamma * np.logaddexp(0., -z)
        logits[i:i+len(rows), shared] = z[:, ids[shared]]
    return {"sha256": hashlib.sha256(Path(path).read_bytes()).hexdigest(), "common_vocab": int(shared.sum()),
            "eligible": int((anchors >= 0).all(1).sum()), **score(sel, shared, logits)}
