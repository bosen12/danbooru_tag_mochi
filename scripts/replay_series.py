"""連抽對照：同一個種子各補一手 V7.1、V7.2，並記下 V7.2 避重實際扣了哪些候選。

stdin 收 {tags, seed, rating, heat, mode, exclude, history71, history72}（歷史都是新到舊），stdout 只印 replay 物件。
補牌參數、記錄點的定位方式都沿用 fill_replay.py；只在記憶體裡加記錄，不改正式程式。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))

from fill_replay import ARGS, ROOT, Patch, die, r  # noqa: E402  載入時會把 ROOT 放進 sys.path

AVOID = 57  # 最近幾張不重複的牌要避開，跟網頁連抽一樣是三手
MIN_COST = 0.5  # 扣這麼多才算明顯
MIN_PICKED = 0.05  # 抽中的牌扣得少也列
SCAN = 16  # 每一步最多檢查幾張扣分候選能不能放
PER_STEP = 4
PER_LOOK = 2  # 同一種畫面最多列幾張，不然整排都是床
MOST = 12


def patch_completer(p: Patch):
    loop = "for real_step in range(cap):"

    def above(text, code):
        """在 if 前面多插一行（if 不能跟別的敘述寫在同一行）。"""
        i = p.find(text, loop)
        pad, body = p._split(i)
        p.lines[i] = f"{pad}{code}\n{pad}{body}"

    p.head("turn_dark = ", "_R.start(turn)")
    above("if look is not None:", "_R.before(scores)")
    p.swap("scores = scores - _look_cost(", "_look_cost(cur_pool)", "_R.look_cost(look, _look_cost(cur_pool))", loop)
    p.swap("scores = scores - over", "- over", "- _R.over_cost(over)", loop)
    above("if rerank is not None:", "_R.after(scores, tuned)")
    p.head("_adj, p_idx, info, nt, prob_val, next_pool = chosen",
           "_R.seen(len(picked_records), len(forced), chosen, probs, floor, tags_list, _valid_info,"
           " (cur_pool, cur_excl, cur_imp, cur_has_garment))", loop)


class Recorder:
    def __init__(self, np, norm, history):
        self.np, self.norm = np, norm
        # 每一批：整理過的寫法 → 歷史裡原本的寫法
        self.hands = [{norm(t): t for t in b} for b in history if b]
        self.active = False
        self.look = self.worn = self.over = self.sc0 = self.sc1 = None
        self.forced = 0
        self.found: dict[str, dict] = {}

    def start(self, turn):
        self.active = turn is not None

    def before(self, scores):
        self.sc0, self.worn, self.over = scores, None, None  # 扣分會建新陣列，這份不會被改

    def look_cost(self, look, cost):
        self.look, self.worn = look, cost
        return cost

    def over_cost(self, cost):
        self.over = cost
        return cost

    def after(self, scores, tuned):
        if not tuned:
            die("no_model_input")
        if self.worn is not None or self.over is not None:
            self.sc1 = scores.copy()  # 後面的 rerank.adjust 會直接改 scores

    def seen(self, at, forced, chosen, probs, floor, names, valid, hand):
        """抽完這一張、放下之前：看哪些能放的候選被避重扣了分。"""
        self.forced = forced
        if self.worn is None and self.over is None:
            return
        np = self.np
        zero = np.zeros_like(probs)
        worn = zero if self.worn is None else self.worn
        over = zero if self.over is None else self.over
        cost, win = worn + over, int(chosen[1])
        rows = np.flatnonzero((cost >= MIN_COST) & (probs >= floor))
        rows = [int(i) for i in rows[np.argsort(-self.sc0[rows], kind="stable")][:SCAN] if i != win]
        kept = 0
        for i in ([win] if cost[win] >= MIN_PICKED else []) + rows:
            if kept >= PER_STEP:
                break
            # 扣完分常排不進正式的候選名單，所以用同一個 _valid_info 再問一次能不能放。
            info, nt = (chosen[2], chosen[3]) if i == win else valid(names[i], *hand)[:2]
            if info is None:
                continue
            kept += 1
            gap = float(self.sc0[i] - self.sc0[win])  # 不扣分的話，比抽中的那張高多少
            old = self.found.get(nt)
            if old and (old["win"], old["gap"]) >= (i == win, gap):
                continue
            family, reason = self.why(nt, hand[0], float(worn[i]), float(over[i]))
            self.found[nt] = {
                "at": at, "win": i == win, "gap": gap, "family": family,
                "row": {"tag": info["tag"], "zh": info["zh"] or info["tag"], "before": r(self.sc0[i]), "after": r(self.sc1[i]),
                        "penalty": r(worn[i]), "detail": r(over[i]), "reason": reason},
            }

    def why(self, nt, pool, worn, over):
        """扣分是哪一批的哪張牌引起的。回 (同一種畫面的名字, 歷史裡的牌)。"""
        if worn > 0.0 and worn >= over:
            hits = []
            for _of, names, cost, name in self.look.rows:
                n = name(nt)
                # 手上已經有同一種畫面時，這一項沒有扣
                if n in names and cost[names[n]] > 0.0 and not any(name(t) == n for t in pool):
                    hits.append((float(cost[names[n]]), n, name))
            if hits:
                _cost, n, name = max(hits, key=lambda h: h[0])
                for batch in self.hands:  # 扣分照最近一次算，所以由新到舊找第一批
                    same = [t for t in batch if name(t) == n]
                    if same:
                        return n, batch[nt if nt in same else same[0]]
            return nt, ""
        # 頻率扣分只看同一張牌
        return nt, next((b[nt] for b in self.hands if nt in b), "")

    def changes(self, total):
        """step 是成品裡的第幾張：有構想時，主題牌最後會移到最前面，構想的牌各往後一格。"""
        moved = self.forced if self.forced and total > self.forced else 0

        def place(at):
            if moved and at <= moved:
                return 1 if at == moved else at + 2
            return at + 1

        out, families = [], {}
        for f in sorted(self.found.values(), key=lambda f: (not f["win"], -f["gap"])):
            if not f["win"] and families.get(f["family"], 0) >= PER_LOOK:
                continue
            families[f["family"]] = families.get(f["family"], 0) + 1
            out.append(f)
            if len(out) >= MOST:
                break
        out.sort(key=lambda f: (place(f["at"]), not f["win"], -f["gap"]))
        return [{"step": place(f["at"]), **f["row"]} for f in out]


def main():
    request = json.load(sys.stdin.buffer)
    try:
        import numpy as np
    except ImportError:
        die("這個 Python 沒有 numpy。請用平常開墨池伺服器的那個 Python。")
    import scene_plan as sp

    src = Patch(ROOT / "tag_completer.py")
    patch_completer(src)
    tc = src.load("tag_completer", None)
    tags, rating, mode = request["tags"], request["rating"], request["mode"]

    def past(key):
        batches = (request.get(key) or [])[: sp.SPAN]
        return [[t for t in b if isinstance(t, str) and tc._norm(t)] for b in batches if isinstance(b, list)]

    def run(config, history):
        rec = tc._R = Recorder(np, tc._norm, history)
        avoid = list(dict.fromkeys(tc._norm(t) for b in history for t in b))[:AVOID]
        res = tc.complete(
            list(tags), plan=config, exclude=request.get("exclude") or [], avoid=avoid, scene_history=history or None,
            **{**ARGS, "rating": rating, "mode": mode, "seed": request["seed"], "heat": request["heat"], "picked_rating": request.get("picked_rating")},
        )
        if not res["available"]:
            die(f"模型讀不到：{tc.MODEL_PATH}")
        cards = [{"tag": it["tag"], "zh": it["zh"] or it["tag"]} for it in res["items"]]
        return {"cards": cards, "changes": rec.changes(len(cards)), "active": rec.active}

    old, new = past("history71"), past("history72")
    config = sp.Config()
    v72 = run(config, new)
    # turns 只決定要不要避重；這一手沒啟用、歷史又一樣，兩版就是同一次計算，不必再跑（第一手都是這樣）。
    v71 = dict(v72) if not v72["active"] and old == new else run(sp.Config(turns={}), old)

    turn = config.turns[sp.rating_key(rating)]
    own = {tc._norm(t) for t in tags}
    data = {
        "seed": request["seed"], "v71": v71, "v72": v72,
        "profile": {
            "strength": turn.strength, "hold": turn.hold, "soft": turn.soft,
            "curve": [r(sp.fade(age, turn)) for age in range(sp.SPAN)],
            "protected": bool(config.keep_scene(own, tc._load_lex_meta()["by_tag"], rating, mode, "base")),
        },
    }
    sys.stdout.buffer.write(json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8"))


if __name__ == "__main__":
    main()
