"""Isolated single-hand learning replay. JSON input/output on stdio, no persisted hands.
Only the installed model sources are instrumented. Request fields are data, never code.
Compare each trace against unmodified inference before returning it to the UI.
"""
from __future__ import annotations

import ast
import copy
import hashlib
import json
import platform
import sys
import time
import types
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent

sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT))

POOL = []
ARGS = dict(limit=19, chain=True, reroll=True, temperature=1.18)

TERMS = ["prob", "rare", "support", "theme", "stray", "scene", "far", "plain", "clue", "focus", "tension", "fit", "rest"]
ADJ = ["words", "sub", "cos", "empty", "mix", "avoid", "fresh", "chain", "other"]
TOL = 2e-3  # 分項加總跟程式分數最多差多少（float32 捨入）


def die(msg: str):
    raise SystemExit(f"[record] {msg}")


def r(x, n=4):
    return round(float(x), n)


# ── 在記憶體裡加記錄 ─────────────────────────────────────────────

class Patch:
    """每一處都用原始碼的文字定位；對不上就停，不會默默錄錯地方。"""

    def __init__(self, path: Path):
        self.path = path
        self.src = path.read_text(encoding="utf-8")
        self.orig = self.src.split("\n")
        self.lines = list(self.orig)

    def find(self, text: str, after: str | None = None) -> int:
        start = self.find(after) + 1 if after else 0
        hits = [i for i in range(start, len(self.orig)) if self.orig[i].strip().startswith(text)]
        if not hits or (after is None and len(hits) > 1):
            die(f"{self.path.name} 找不到唯一的「{text}」（{len(hits)} 處）。正式程式改過了，記錄點要跟著改。")
        return hits[0]

    def _split(self, i: int) -> tuple[str, str]:
        line = self.lines[i]
        body = line.lstrip()
        return line[: len(line) - len(body)], body

    def head(self, text, code, after=None):
        i = self.find(text, after)
        pad, body = self._split(i)
        self.lines[i] = f"{pad}{code}; {body}"

    def tail(self, text, code, after=None):
        i = self.find(text, after)
        if "#" in self.lines[i]:
            die(f"{self.path.name}:{i + 1} 有行尾註解，不能接在後面。")
        self.lines[i] = f"{self.lines[i]}; {code}"

    def note(self, text, code, after=None):
        """把一行註解換成記錄。"""
        i = self.find(text, after)
        pad, body = self._split(i)
        if not body.startswith("#"):
            die(f"{self.path.name}:{i + 1} 不是註解。")
        self.lines[i] = pad + code

    def swap(self, text, old, new, after=None):
        i = self.find(text, after)
        if self.lines[i].count(old) != 1:
            die(f"{self.path.name}:{i + 1} 的內容跟預期不同。")
        self.lines[i] = self.lines[i].replace(old, new)

    def load(self, name: str, rec):
        mod = types.ModuleType(name)
        mod.__file__ = str(self.path)
        mod.__dict__["_R"] = rec
        code = compile("\n".join(self.lines), str(self.path), "exec", dont_inherit=True)
        sys.modules[name] = mod  # dataclass 會回頭找自己的模組
        exec(code, mod.__dict__)
        return mod

    def snip(self, first: str, last: str, after: str | None = None) -> dict:
        a = self.find(first, after)
        b = next((i for i in range(a, len(self.orig)) if self.orig[i].strip().startswith(last)), None)
        if b is None:
            die(f"{self.path.name} 找不到片段結尾「{last}」。")
        return {"file": self.path.name, "line": a + 1, "text": self.orig[a: b + 1]}


# 擋牌的理由直接對應 _valid_info 裡的條件；由上往下，先對到的算。
DENY_KEYS = [
    ("comp in user_excl_only", "comp"), ("cinfo", "comp"), ("policy.conflicts(comp", "policy"),
    ("cur_excl", "held"), ("'quality'", "quality"), ("'character'", "character"), ("info['heat_lv']", "heat"),
    ("era_l", "era"), ("req_era", "era"), ("suppressed_motifs", "era"), ("sec_filter", "section"),
    ("_is_nude_clothing", "wear"), ("_is_garment_clothing", "wear"), ("nt == 'solo'", "cast"), ("same-sex", "cast"),
    ("issubset", "clash"), ("isdisjoint(banned)", "bannedcomp"), ("policy", "policy"),
    ("bg_clash", "backdrop"),
]


def deny_sites(patch: Patch) -> dict[int, dict]:
    fn = next(n for n in ast.walk(ast.parse(patch.src)) if isinstance(n, ast.FunctionDef) and n.name == "_valid_info")
    sites: dict[int, dict] = {}

    def walk(node, test):
        for child in ast.iter_child_nodes(node):
            if isinstance(child, ast.Return) and isinstance(child.value, ast.Tuple):
                first = child.value.elts[0]
                if isinstance(first, ast.Constant) and first.value is None:
                    text = ast.unparse(test)
                    key = "unknown" if text == "not info" else next((k for s, k in DENY_KEYS if s in text), "code")
                    sites[child.lineno] = {"key": key, "line": test.lineno, "text": patch.orig[test.lineno - 1: child.lineno]}
            walk(child, child.test if isinstance(child, ast.If) else test)

    walk(fn, None)
    if len(sites) < 10:
        die("_valid_info 的結構變了，擋牌點只找到 %d 個。" % len(sites))
    for line in sites:
        body = patch.lines[line - 1]
        patch.lines[line - 1] = f"{body[: len(body) - len(body.lstrip())]}return _R.deny({line}, nt, locals())"
    return sites


def patch_completer(p: Patch):
    fn = "def _run_transformer_layers(x"
    p.tail("att = np.matmul(", "_R.att(q, k, att)", fn)
    p.tail("w /= w.sum(", "_R.soft(w)", fn)
    fn = "def _forward_v4("
    p.tail("t_reg = min(", "_R.keep_raw(logits)", fn)
    p.head("return logits", "_R.forward(locals())", fn)
    p.head("return logits", "_R.batch(len(seq_idxs_list), n_tok)", "def _forward_v4_batch(")

    p.head("rating_l = str(rating", "_R.init(locals())")
    p.head("keys = scene_plan.plan(", "_R.prep(locals())")
    p.tail("added_now = next_pool - cur_pool", "_R.placed(step_no, nt, p_idx, added_now)")

    loop = "for real_step in range(cap):"
    p.head("_place(p_idx, info, nt, prob_val, next_pool, real_step)", "_R.forced(real_step, nt, prob_val)", loop)
    p.tail("cand_idxs = cand_idxs[np.argsort(", "_R.step(locals())", loop)
    p.tail("adj = raw_sc", "_R.cand(int(idx), adj)", loop)
    p.tail("adj -= 1.85", "_R.why('broad', pw)", "# 1a.")
    p.tail("adj -= 0.95", "_R.why('narrow', pw)", "# 1a.")
    p.note("# 1b.", "_R.mark('words', adj)")
    p.note("# 1c.", "_R.mark('sub', adj)")
    p.note("# 1d.", "_R.mark('cos', adj)")
    p.note("# 場景主題的場景段放寬", "_R.mark('empty', adj)")
    p.note("# 前兩張仍由主題決定；之後看補到", "_R.mark('mix', adj)")
    p.head("adj += rank_policy.adjustment(", "_R.mark('avoid', adj)")
    p.note("# 「彈鋼琴」仍需要", "_R.mark('policy', adj)")
    p.tail("ranked.append((adj, int(idx)", "_R.ranked(adj, int(idx), nt, info)")
    p.tail("w_p /= w_p.sum()", "_R.odds(ranked, pool_cands[:top_k], w_p, temp, bool(opening), rng)")
    p.tail("pick_i = int(rng.choice(", "_R.pick(pick_i)")

    ref = "suspect_order = sorted("
    p.tail(")[:3]", "_R.ref_start(suspect_order, picked_records, [_is_redundant_generic(i) for i in suspect_order])", ref)
    p.tail("is_gen_dup = _is_redundant_generic(pos)", "_R.ref(pos, p_loo, is_gen_dup)")
    p.tail("min_rep_p = max(", "_R.ref_min(min_rep_p)")
    p.tail("cand_tuple = (adj_r", "_R.ref_cand(cand_tuple)")
    p.tail("gain = (new_p", "_R.ref_gain(gain, new_nt)")
    p.tail("_gain, pos, new_idx, new_info, new_nt, new_p = best_swap", "_R.ref_swap(pos, new_nt, new_p)")


def patch_plan(p: Patch):
    p.head("continue", "_R.plan_skip(i, d in want)", "if d not in want or len(out.get(d")
    p.head("return out", "_R.rows(locals())", "def rows(")
    p.swap("sc = np.array([c[0] for c in cands])", "return cands[int(rng.choice(len(cands), p=w / w.sum()))]",
           "return cands[_R.draw(rng, cands, w / w.sum(), temp)]")
    p.tail("order = sorted(first", "_R.order(order)")
    p.tail('con.skip = {"view"}', "_R.concept(c, d, t)")
    p.head("return ([(i, float(p_pool[i]))", "_R.plan_end(locals())")


# ── 記錄 ───────────────────────────────────────────────────────

class Recorder:
    def __init__(self, np, rp, sites):
        self.np, self.rp, self.sites = np, rp, sites
        self.ctx = "plan"
        self.tags = [["（不列名稱）", "禁用牌", "", "", ""]]
        self.tag_ix: dict[str, int] = {}
        self.layers: list[dict] = []
        self.raw = None
        self.passes: list[list] = []
        self.math = None
        self.out: dict = {"steps": [], "refine": None}
        self.plan: dict = {"first": [], "skipped": [], "deny": [], "draws": [], "concepts": []}
        self.err = {"terms": 0.0, "dot": 0.0, "attention": 0.0, "concept": 0.0, "draws": 0}

    # 共用
    def tid(self, tag: str) -> int:
        if tag in self.banned:
            return 0  # 禁用牌不寫進頁面，只留「被禁用清單擋下」這件事
        if tag not in self.tag_ix:
            info = self.by_tag.get(tag) or {}
            self.tag_ix[tag] = len(self.tags)
            self.tags.append([tag, info.get("zh") or tag, info.get("section", ""), info.get("group", ""), info.get("sub", "")])
        return self.tag_ix[tag]

    def check(self, kind: str, diff: float, limit: float):
        self.err[kind] = max(self.err[kind], float(diff))
        if not diff <= limit:
            die(f"{kind} 對不上：差 {diff}，上限 {limit}。不寫出資料。")

    def peek(self, rng, p):
        """複製一份亂數產生器先看下一個數，原本那份不會前進。"""
        u = float(copy.deepcopy(rng).random())
        cdf = self.np.cumsum(self.np.asarray(p, dtype=self.np.float64))
        return u, int(self.np.searchsorted(cdf / cdf[-1], u, side="right"))

    # 起手
    def init(self, L):
        self.m, self.meta, self.banned = L["m"], L["meta"], L["banned"]
        self.rating_wall = L["user_excl_only"] - self.banned
        self.by_tag = self.meta["by_tag"]
        self.names = [" ".join(t.strip().lower().replace("_", " ").split()) for t in self.m["tags"]]
        self.pool_idxs = list(L["in_idxs"])
        self.oov = list(L["oov_idxs"])
        pool = L["norm_pool"]
        self.out["start"] = {
            "pool": [self.tid(t) for t in pool],
            "brought": [self.tid(t) for t in sorted(L["init_lex_pool"] - set(pool))],
            "implied": [self.tid(t) for t in sorted(L["implied_set"])],
        }

    # 模型
    def att(self, q, k, att):
        self.layers.append({"q": q.copy(), "k": k.copy(), "att": att.copy()})

    def soft(self, w):
        self.layers[-1]["w"] = w.copy()

    def keep_raw(self, logits):
        self.raw = logits  # 下一行會建新陣列，這份不會被改

    def batch(self, n, n_tok):
        self.passes.append(["batch", int(n), int(n_tok)])

    def forward(self, L):
        idxs = list(L["in_idxs"])
        kind = "empty" if not idxs else "pool" if idxs == self.pool_idxs else "hand"
        self.passes.append([kind, 1, int(L["n_tok"])])
        shape = L["logits"].shape
        raw = self.raw if self.raw is not None else L["logits"]
        self.last = {
            "idxs": idxs, "sec_h": L["sec_h"], "raw": raw, "logits": L["logits"],
            "cs": self.np.broadcast_to(L.get("cs", 1.0), shape), "cb": self.np.broadcast_to(L.get("cb", 0.0), shape),
            "dense": r(L.get("t_reg", 0.0), 3), "attn": self.layers[-1]["w"].mean(axis=0)[:6],
        }
        if idxs == self.pool_idxs and self.math is None:
            self.math = self._math(L, self.layers)
        self.layers, self.raw = [], None

    def _math(self, L, layers):
        """起手牌那一次前向的局部運算：向量相加、每層一個頭的 Q·K，整張注意力表。"""
        np, m = self.np, self.m
        cards = []
        for n, i in enumerate(self.pool_idxs[:L["n_tok"]]):
            parts = [m["emb"][i], m["sec_emb"][m["tag_sec"][i]], m["role_emb"][0]]
            total = parts[0] + parts[1] + parts[2]
            self.check("dot", float(np.abs(total - L["parts"][0][n]).max()), 1e-5)
            cards.append({"t": self.tid(self.names[i]), "parts": [[r(x) for x in v[:12]] for v in (*parts, total)]})
        # The model appends read-only clues after the vocabulary cards, up to its input capacity.
        for n, i in enumerate(self.oov[:L["n_tok"] - len(cards)]):
            parts = [m["oov_emb"][i], m["sec_emb"][m["oov_sec"][i]], m["role_emb"][0]]
            total = parts[0] + parts[1] + parts[2]
            self.check("dot", float(np.abs(total - L["parts"][-1][n]).max()), 1e-5)
            cards.append({"t": self.tid(str(m["oov_tags"][i])), "parts": [[r(x) for x in v[:12]] for v in (*parts, total)]})
        out = []
        for lay in layers:
            head = int(np.argmax(lay["w"][:, 5, 6:].sum(axis=1)))
            q, k, hd = lay["q"][head], lay["k"][head], lay["q"].shape[-1]
            self.check("attention", float(np.abs((q @ k.T) / hd ** 0.5 - lay["att"][head]).max()), 1e-3)
            out.append({
                "head": head, "w": [[[r(x) for x in row] for row in h] for h in lay["w"]],
                "q": [[r(x) for x in row] for row in q], "k": [[r(x) for x in row] for row in k],
                "score": [[r(x) for x in row] for row in lay["att"][head]],
            })
        gate = m.get("q_cond_gate")
        return {
            "dim": int(m["emb"].shape[1]), "heads": int(m["heads"]), "headDim": int(layers[0]["q"].shape[-1]), "ffn": int(m["ffn"]),
            "cards": cards, "layers": out,
            "gate": None if gate is None else [[r(x) for x in row] for row in gate],
            "cond": {"heat": int(L["req_heat"]), "rating": int(L["req_rating"]), "era": int(L["req_era"]), "quality": int(L["req_qual"])},
        }

    def dot(self, ps, i: int):
        """一張牌的原始分：牌向量和它那一段的輸出向量，逐格相乘再加總。"""
        np, m = self.np, self.m
        s = int(m["tag_sec"][i])
        e, h = m["emb"][i], ps["sec_h"][s]
        pr = e * h
        total, bias, raw = float(pr.sum()), float(m["out_bias"][i]), float(ps["raw"][i])
        cs, cb, z = float(ps["cs"][i]), float(ps["cb"][i]), float(ps["logits"][i])
        self.check("dot", max(abs(total + bias - raw), abs(raw * cs + cb - z)), 5e-3)
        top = [int(d) for d in np.argsort(-np.abs(pr))[:8]]
        return {
            "sec": s, "dims": [[d, r(e[d]), r(h[d]), r(pr[d])] for d in top], "rest": r(total - float(pr[top].sum())),
            "sum": r(total), "bias": r(bias), "raw": r(raw), "cs": r(cs), "cb": r(cb), "z": r(z),
        }

    # 補牌前的準備
    def prep(self, L):
        np = self.np
        self.p0, self.pe, self.rerank = L["p0"], L["p_empty"], L["rerank"]
        ev, rk = L["evidence"], self.rerank
        self.clue = np.zeros_like(rk.bias) if ev is None else -rk.ease * rk.conflict * np.clip(-ev - 0.60, 0.0, 1.8)
        lift = np.log((self.p0 + 0.015) / (self.pe + 0.015))
        show = [int(i) for arr in (self.p0, self.pe, np.where(self.p0 >= 0.02, lift, -9)) for i in np.argsort(-arr)[:16]]
        show = [i for i in dict.fromkeys(show) if self.names[i] not in self.banned]
        pp = L.get("pp")
        self.out["prep"] = {
            "probes": [self.tid(self.names[i]) for i in L["probes"]],
            "rows": [[self.tid(self.names[i]), r(self.p0[i], 5), r(self.pe[i], 5), r(lift[i], 3), r(self.clue[i], 3),
                      [] if pp is None else [r(x, 5) for x in pp[:, i]]] for i in show],
        }
        best = max((i for i in show if self.p0[i] >= 0.1 and i not in self.pool_idxs), key=lambda i: lift[i], default=show[0])
        self.math["dot"] = {"t": self.tid(self.names[best]), **self.dot(self.last, best)}
        self.config = {k: v for k, v in vars(L["plan"]).items() if isinstance(v, (int, float, bool))}

    # 構想
    def plan_skip(self, i, full):
        self.plan["skipped"].append([self.tid(self.names[i]), 1 if full else 0])

    def rows(self, L):
        np, s, lift, W = self.np, L["s"], L["lift"], sys.modules["scene_plan"].WEIGHT
        rows = []
        for d, v in L["out"].items():
            for score, i, t, _pool in v:
                p, theme = float(L["p"][i]), 0.45 * float(np.clip(lift[i], -1.5, 2.5))
                logp, bias = float(np.log(p)), float(self.rerank.bias[i])
                # view：鏡頭的看不清楚扣分（這次沒有歷史，重複扣分是 0）
                rows.append([self.tid(t), d, r(p, 5), r(self.pe[i], 5), r(score, 3), r(logp, 3), r(s[i] - theme - logp - bias, 3),
                             r(bias, 3), r(theme, 3), r(score - s[i] - 0.5 * W[d], 3), r(0.5 * W[d], 3)])
        self.plan["first"].append({"rows": rows, "floor": r(L["floor_p"], 5), "pass": int((s > -1e8).sum()), "dims": sorted(L["want"])})

    def order(self, order):
        self.plan["order"] = list(order)

    def draw(self, rng, cands, p, temp):
        u, guess = self.peek(rng, p)
        j = int(rng.choice(len(cands), p=p))
        self._drawn(guess, j)
        self.plan["draws"].append({"cands": [[self.tid(c[2]), r(c[0], 3), r(x, 5)] for c, x in zip(cands, p)], "u": r(u, 6), "pick": j, "temp": r(temp, 3)})
        return j

    def _drawn(self, guess, j):
        if guess != j:
            die("亂數落點跟抽到的牌對不上，numpy 的抽法可能改了。")
        self.err["draws"] += 1

    def concept(self, c, d, t):
        self.plan["concepts"].append({"n": c, "dim": d, "lead": self.tid(t), "draw": len(self.plan["draws"]) - 1})

    def plan_end(self, L):
        import math

        cfg, win = L["cfg"], L["win"]
        for ci, (c, rec) in enumerate(zip(L["concepts"], self.plan["concepts"])):
            loo = [L["loo"][ci, k] for k in range(len(c.idxs))]
            parts = {
                "theme": 0.5 * c.theme, "joint": 0.6 * min(c.joint, 0.6),
                "prob": 0.12 * sum(math.log(a + 0.004) for a in loo) / len(loo), "count": 0.12 * len(c.idxs),
                "novel": cfg.novelty * min(c.fresh, 1.5) if cfg.memory else 0.0,
            }
            self.check("concept", abs(sum(parts.values()) - c.score), TOL)
            rec.update(keys=[self.tid(t) for t in c.tags], theme=r(c.theme, 3), joint=r(c.joint, 3), fresh=r(c.fresh, 3), score=r(c.score, 3),
                       loo=[r(a, 5) for a in loo], parts={k: r(v, 3) for k, v in parts.items()}, out=c.out, win=c is win)
        self.plan.update(open=list(L["dims"]), keys=int(L["n_keys"]))

    # 擋牌：正式程式在這一行 return None
    def deny(self, line, nt, L):
        key, pool, who, groups = self.sites[line]["key"], L["cur_pool"], [], []
        if nt in self.banned:
            key = "banned"
        elif key == "held" and nt in self.rating_wall:
            key = "rating"
        elif key == "held" and nt not in L["cur_excl"]:
            key, who = "implied", [t for t in sorted(pool) if t in self.by_tag and nt in self.by_tag[t]["implies"]]
        elif key == "clash":
            who = sorted(pool - L["next_pool"])
            side = [nt, *sorted(L["next_pool"] - pool - {nt})]
            groups = sorted({g for a in side for b in who if a in self.by_tag and b in self.by_tag
                             for g in set(self.by_tag[a]["mx_groups"]) & set(self.by_tag[b]["mx_groups"])})
        elif key == "comp":
            who = [L["comp"]]
        row = [line, key, [self.tid(t) for t in who], groups]
        if self.ctx == "step":
            self.denied[nt] = row
        elif self.ctx == "plan":
            self.plan["deny"].append([self.tid(nt), *row])
        elif self.ref_now is not None:
            self.ref_now["deny"].append([self.tid(nt), *row])
        return None, nt, None

    # 每一張
    def forced(self, real_step, nt, prob):
        self.cur = None
        self.out["steps"].append({"kind": "key", "n": real_step, "p": r(prob, 5)})

    def step(self, L):
        np = self.np
        if not L["tuned"]:
            die("no_model_input")
        self.ctx, self.L, self.cur_pass = "step", L, self.last
        self.denied, self.kept, self.sample = {}, {}, None
        plan, sc, probs, rk = L["plan"], L["scores"], L["probs"], self.rerank
        idx = L["cand_idxs"]
        idx = idx[sc[idx] > -1e8]
        p, theme, lack, zero = probs[idx], L["theme_scores"][idx], L["lack"], np.zeros(len(idx))
        T = dict.fromkeys(TERMS, zero)
        T["prob"] = np.log(np.clip(p, 1e-7, 1.0))
        T["rare"] = -(L["alpha"] * p / (p + 0.015)) * L["lp_for_score"][idx]
        T["support"] = plan.support * L["support"][idx]
        T["theme"] = plan.theme * theme
        T["stray"] = -plan.guard * L["stray"][idx].astype(np.float32)
        if L["main_ease"] is not None:
            T["rest"] = L["main_ease"][idx] * (
                plan.theme * np.maximum(0.0, -theme) + plan.support * np.maximum(0.0, -L["support"][idx]))
        if L["used"] is not None:
            T["scene"] = -plan.scene * np.where(L["essential"][idx], 0.0, L["used"][idx])
        if L["far"] is not None:
            T["far"] = -plan.away * (L["far"][idx] if lack is None else np.where(L["everyday"][idx], 0.0, L["far"][idx]))
        if lack is not None:
            T["plain"] = plan.plain * lack[idx] + plan.theme * np.maximum(0.0, -theme) * (lack[idx] > 0.0)
        T["clue"] = self.clue[idx]
        T["focus"] = rk.bias[idx] - self.clue[idx]
        T["tension"] = -rk.conflict * rk.ease[idx] * (rk.tension if np.isscalar(rk.tension) else rk.tension[idx])
        if L["real_step"] > 1:
            fit = rk.fit * np.clip(np.log((p + 0.012) / (rk.prior[idx] + 0.012)), -1.8, 1.0)
            T["fit"] = fit if rk.quiet is None else np.where(rk.quiet[idx], np.minimum(fit, 0.0), fit)
        rest = sc[idx] - sum(T.values())
        self.check("terms", float(np.abs(rest).max(initial=0.0)), TOL)
        self.cur = {"idx": [int(i) for i in idx], "terms": np.stack([T[k] for k in TERMS], axis=1)}
        n_tokens = len(self.last["attn"][0]) - 6
        hand = [self.tid(self.names[i]) for i in L["cur_idxs"][:n_tokens]]
        hand += [self.tid(str(self.m["oov_tags"][i])) for i in self.oov[:n_tokens - len(hand)]]
        first = bool(L["forced"]) and L["step_i"] == 0
        self.out["steps"].append({
            "kind": "draw", "n": int(L["real_step"]), "rule": int(L["step_i"]),
            "hand": hand,
            "attn": [[r(x, 3) for x in row] for row in self.last["attn"]], "dense": self.last["dense"],
            "blend": {"first": first, "w": r(plan.anchor if first else (1.0 if L["step_i"] == 0 else L["draft_beta"]), 3)},
            "vocab": len(self.names), "floor": r(L["floor"], 5), "pass": int((probs >= L["floor"]).sum()), "alpha": r(L["alpha"], 3),
        })

    def cand(self, i, adj):
        self._last, self._marks, self._why = adj, dict.fromkeys([*ADJ, "policy"], 0.0), None

    def mark(self, name, adj):
        self._marks[name] += adj - self._last
        self._last = adj

    def why(self, kind, words):
        self._why = [kind, " ".join(sorted(words))]

    def ranked(self, adj, i, nt, info):
        m, L = self._marks, self.L
        m["other"] = adj - self._last
        pol, si = L["rank_policy"], L["step_i"]
        kind = pol.scene_kind(nt, info)
        if kind and kind not in pol.used_kinds and si >= 1:
            m["fresh"] = 0.90 if si < 10 else 0.60
        m["chain"] = m.pop("policy") - m["fresh"]
        near = None
        if m["cos"]:
            sim = L["sim_map"]
            near = max(((sim.get(t[2], {}).get(nt, 0.0), t[2]) for t in L["picked_records"]), default=None)
        self.kept[i] = {"marks": [r(m[k], 3) for k in ADJ], "adj": r(adj, 4), "why": self._why,
                        "near": [self.tid(near[1]), r(near[0], 3)] if near and near[0] else None}

    def odds(self, ranked, cands, w, temp, opening, rng):
        u, guess = self.peek(rng, w)
        self.sample = {"temp": r(temp, 4), "u": r(u, 6), "opening": opening, "guess": guess,
                       "cands": [[self.tid(c[3]), r(c[0], 4), r(x, 5)] for c, x in zip(cands, w)]}
        if opening:
            pol = self.L["rank_policy"]
            for row, c in zip(self.sample["cands"], cands):
                rel = 0.40 * pol.related(c[3], c[2])
                row += [r(c[0] - self.kept[c[1]]["adj"] - rel, 3), r(rel, 3)]
            self.sample["out"] = self._opening_out(ranked, {c[3] for c in cands})

    def _opening_out(self, ranked, opened):
        """主題牌的候選為什麼進不了抽籤桶。用 reroll_policy.opening 同一組條件重算，並跟真正的結果核對。"""
        rp, pol, out = self.rp, self.L["rank_policy"], {}
        for sc, i, info, t, p, _pool in ranked:
            lift = (float(self.p0[i]) + 0.015) / (float(self.pe[i]) + 0.015)
            if sc < ranked[0][0] - rp.MAX_SCORE_GAP:
                why = "gap"
            elif p < rp.MIN_PROB:
                why = "low"
            elif pol.restates(t, info):
                why = "restate"
            elif rp.is_headcount(t, info):
                why = "count"
            elif t in rp._LOW_INFORMATION:
                why = "vague"
            elif t not in opened:
                why = "quota" if pol.related(t, info) or lift >= rp.THEME_LIFT else "nocue"
            else:
                continue
            if t in opened:
                die(f"開場規則重算不符：{t}")
            out[self.tid(t)] = why
        return out

    def pick(self, i):
        self._drawn(self.sample.pop("guess"), i)
        self.sample["pick"] = i

    def placed(self, step_no, nt, p_idx, added):
        st = self.out["steps"][-1]
        st.update(win=self.tid(nt), added=[self.tid(t) for t in sorted(added - {nt})])
        if self.cur is None:
            return
        zc, z, sc = self.L["logits_cur"], self.L["logits"], self.L["scores"]
        rows, deny = [], []
        for i, terms in zip(self.cur["idx"], self.cur["terms"]):
            k, nt_i = self.kept.get(i), self.names[i]
            if k is None and nt_i not in self.denied:
                break  # 已經留滿 48 張，後面的沒有檢查
            if k is None:
                deny.append([len(rows), *self.denied[nt_i]])
            rows.append([self.tid(nt_i), 1 if k else 0, r(zc[i], 3), r(z[i], 3), r(self.L["probs"][i], 5), r(self.p0[i], 5), r(self.pe[i], 5),
                         r(sc[i], 4), [r(x, 3) for x in terms], *([k["marks"], k["adj"], k["why"], k["near"]] if k else [])])
        st.update(rows=rows, deny=deny, unchecked=len(self.cur["idx"]) - len(rows), sample=self.sample,
                  dot=self.dot(self.cur_pass, p_idx), anchor=r((self.L["z_pool"] if st["blend"]["first"] else self.L["z_anchor"])[p_idx]),
                  zc=r(zc[p_idx]), z=r(z[p_idx]), p=r(self.L["probs"][p_idx], 5))

    # 自檢
    def ref_start(self, order, picked, dup):
        self.ctx, self.ref_now = "refine", None
        self.out["refine"] = {"order": [{"n": int(i), "t": self.tid(picked[i][2]), "p": r(picked[i][3], 5), "dup": bool(d)} for i, d in zip(order, dup)], "swap": None}

    def ref(self, pos, p_loo, dup):
        self.ref_now = next(x for x in self.out["refine"]["order"] if x["n"] == pos)
        limit = 0.12 if dup else 0.012
        self.ref_now.update(loo=r(p_loo, 5), limit=limit, keep=p_loo >= limit, deny=[], cands=[])

    def ref_min(self, v):
        if self.ref_now["keep"]:
            die("自檢門檻跟正式程式不同，要更新 Recorder.ref。")
        self.ref_now["need"] = r(v, 5)

    def ref_cand(self, c):
        self.ref_now["cands"].append([self.tid(c[3]), r(c[0], 3), r(c[4], 5)])

    def ref_gain(self, gain, nt):
        self.ref_now.update(best=self.tid(nt), gain=r(gain, 3))

    def ref_swap(self, pos, nt, p):
        self.out["refine"]["swap"] = {"n": int(pos), "t": self.tid(nt), "p": r(p, 5)}


def snippets(tc: Patch, sp: Patch, rp: Patch) -> dict:
    loop = "for real_step in range(cap):"
    return {
        "tokens": tc.snip("tok_e = m[", "parts.append(tok_e)", "def _v4_tokens_matrix("),
        "queries": tc.snip("g = m.get(", 'return m["query_embs"] + cond', "def _v4_queries("),
        "attention": tc.snip("h = _ln2d(x, ln1_w", "x = x + (out @ proj_wT)", "def _run_transformer_layers(x"),
        "logits": tc.snip('logits = m["out_bias"].copy()', "return logits", "def _forward_v4("),
        "score0": tc.snip("def _score_probs(", "return np.log("),
        "lift": tc.snip("z0 = _run_logits(cur_idxs)", "ts = np.clip("),
        "blend": tc.snip("if step_i == 0 and forced:", "probs = 1.0", loop),
        "score": tc.snip("alpha = 0.05 if", "scores = np.where(probs >= floor", loop),
        "scan": tc.snip("cand_idxs = np.argpartition(", "if info is None or next_pool is None:", loop),
        "adjust": tc.snip("# 1a.", "adj -= 0.18 * chain_sec_cnt[sec]"),
        "sample": tc.snip("if rng is not None and len(ranked) > 1:", "_place(p_idx", loop),
        "place": tc.snip("def _place(", "chain_words.append("),
        "forced": tc.snip("if real_step < len(forced):", "continue", loop),
        "refine": tc.snip("p_loo = float(", "# 以「其餘所有牌」"),
        "reorder": tc.snip("if only is None and plan is not None", "items.insert("),
        "opening": rp.snip("floor = ranked[0][0] - MAX_SCORE_GAP", "return sorted(picks"),
        "theme": rp.snip("def _theme(", "return cues + "),
        "rows": sp.snip("def rows(p, st", "return out"),
        "draw": sp.snip("def draw(rng", "sc = np.array("),
        "concept": sp.snip("ps = [loo[ci, k]", "win = max(ok"),
    }


def main():
    request = json.load(sys.stdin.buffer)
    POOL.extend(request["tags"])
    ARGS.update({k:request[k] for k in ("rating","mode","seed","heat")})
    ARGS.update(request.get("fill") or {})  # 從墨池帶過來的面板設定（server.py 的 replay_fill 檢查過）
    if request.get("picked_rating"):
        ARGS["picked_rating"] = request["picked_rating"]
    exclude = request.get("exclude", [])

    try:
        import numpy as np
    except ImportError:
        die("這個 Python 沒有 numpy。請用平常開墨池伺服器的那個 Python。")
    import reroll_policy as rp
    import scene_plan as sp
    import tag_completer as tc

    def run(mod, plan_mod):
        log: dict = {}
        res = mod.complete(list(POOL), plan=plan_mod.Config(), plan_log=log, exclude=exclude, **ARGS)
        return {k: v for k, v in res.items() if k != "ms"}, log, res.get("ms", 0)

    before = run(tc, sp)
    if not before[0]["available"]:
        die(f"模型讀不到：{tc.MODEL_PATH}")

    src_tc, src_sp, src_rp = (Patch(ROOT / f"{n}.py") for n in ("tag_completer", "scene_plan", "reroll_policy"))
    sites = deny_sites(src_tc)
    patch_completer(src_tc)
    patch_plan(src_sp)
    rec = Recorder(np, rp, sites)
    try:
        sp_traced = src_sp.load("scene_plan", rec)
        tc_traced = src_tc.load("tag_completer", rec)
        traced = run(tc_traced, sp_traced)
    finally:
        sys.modules["scene_plan"], sys.modules["tag_completer"] = sp, tc
    after = run(tc, sp)

    for name, other in (("加了記錄之後", traced), ("錄完再跑一次", after)):
        if other[0] != before[0] or other[1] != before[1]:
            die(f"{name}的結果跟正式程式不同，不寫出資料。\n正式：{before[0]['items']}\n這次：{other[0]['items']}")

    used = {line: s for line, s in sites.items()}
    files = [ROOT / "tag_completer.py", ROOT / "scene_plan.py", ROOT / "reroll_policy.py", tc.MODEL_PATH, tc.LEXICON_PATH]
    m = rec.m
    data = {
        "meta": {
            "when": time.strftime("%Y-%m-%d %H:%M"), "python": platform.python_version(), "numpy": np.__version__,
            "pool": POOL, "args": ARGS, "version": before[0]["version"], "layers": len(m["layers"]), "vocab": len(m["tags"]),
            "ms": before[2], "files": [{"name": f.relative_to(ROOT).as_posix(), "bytes": f.stat().st_size,
                                       "sha256": hashlib.sha256(f.read_bytes()).hexdigest()} for f in files],
            "check": {"same": True, "runs": 3, **{k: (v if isinstance(v, int) else float(f"{v:.2g}")) for k, v in rec.err.items()}},
            "config": rec.config,
        },
        "cols": {"terms": TERMS, "adj": ADJ},
        "tags": rec.tags, **rec.out, "plan": rec.plan, "math": rec.math, "passes": rec.passes,
        "final": [[rec.tid(tc._norm(it["tag"])), it["prob"], 1 if it.get("refined") else 0, it["step"]] for it in before[0]["items"]],
        "mix": sp.MIX_BY_RATING[ARGS["rating"]], "denyAt": {str(k): v for k, v in used.items()},
        "code": snippets(src_tc, src_sp, src_rp),
    }
    data["tags"] = rec.tags
    sys.stdout.buffer.write(json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8"))


if __name__ == "__main__":
    main()
