"""連抽對照：同一個種子各補兩手，一手關著「避開重複」（V7.2），一手開著（V7.3），並記下開著時整手避重實際扣了哪些候選。

stdin 收 {tags, seed, rating, heat, mode, exclude, history72, history73, memory, count}（歷史都是新到舊），stdout 只印 replay 物件。
history 是這次連抽自己抽過的；memory 是從墨池帶來、更早以前的，兩邊都接在後面。count 是真的會放幾張，多補的備用牌不列也不記。
補牌參數、記錄點的定位方式都沿用 fill_replay.py；只在記憶體裡加記錄，不改正式程式。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))

from fill_replay import ARGS, ROOT, Patch, die, r, recall, take  # noqa: E402  載入時會把 ROOT 放進 sys.path

MIN_COST = 0.5  # 扣這麼多才算明顯
MIN_PICKED = 0.05  # 抽中的牌扣得少也列
SCAN = 16  # 每一步最多檢查幾張扣分候選能不能放
PER_STEP = 4
MOST = 12


def patch_completer(p: Patch):
    loop = "for real_step in range(cap):"

    def above(text, code):
        """在 if 前面多插一行（if 不能跟別的敘述寫在同一行）。"""
        i = p.find(text, loop)
        pad, body = p._split(i)
        p.lines[i] = f"{pad}{code}\n{pad}{body}"

    p.head("policy = rank_policy = None", "_R.active = hand_turn is not None")
    above("if look is not None:", "_R.before(hands, _held(cur_pool) if hands is not None else None)")
    above("if rerank is not None:", "_R.after(scores, tuned)")
    p.head("_adj, p_idx, info, nt, prob_val, next_pool = chosen",
           "_R.seen(len(picked_records), len(forced), chosen, probs, floor, tags_list, _valid_info,"
           " (cur_pool, cur_excl, cur_imp, cur_has_garment))", loop)


class Recorder:
    def __init__(self, np, norm, by_tag, history):
        self.np, self.norm, self.by_tag = np, norm, by_tag
        self.past = [{norm(t) for t in b} for b in history]
        self.active = False
        self.hands = self.held = self.scores = None
        self.forced = 0
        self.lead = 0  # 先保證了一張：它是第 1 張，後面的往後一格
        self.found: dict[str, dict] = {}

    def before(self, hands, held):
        self.held = held
        if hands is not None:
            self.hands = hands

    def after(self, scores, tuned):
        # 只補一種花色走另一套補法，本來就沒有構想那一步，不是模型讀不懂。
        if not tuned and ARGS.get("section", "all") == "all":
            die("no_model_input")
        if self.held is not None:
            self.scores = scores.copy()  # 後面的 rerank.adjust 會直接改 scores

    def seen(self, at, forced, chosen, probs, floor, names, valid, hand):
        """抽完這一張、放下之前：看哪些能放的候選被整手避重扣了分。"""
        self.forced = forced
        if self.held is None:
            return
        np, cost, win = self.np, self.held, int(chosen[1])
        base = self.scores + cost  # 不扣整手避重時的分數；兩邊都有的扣分已經算在裡面
        rows = np.flatnonzero((cost >= MIN_COST) & (probs >= floor))
        rows = [int(i) for i in rows[np.argsort(-base[rows], kind="stable")][:SCAN] if i != win]
        kept = 0
        for i in ([win] if cost[win] >= MIN_PICKED else []) + rows:
            if kept >= PER_STEP:
                break
            # 扣完分常排不進正式的候選名單，所以用同一個 _valid_info 再問一次能不能放。
            info, nt = (chosen[2], chosen[3]) if i == win else valid(names[i], *hand)[:2]
            if info is None:
                continue
            kept += 1
            gap = float(base[i] - base[win])  # 不扣分的話，比抽中的那張高多少
            old = self.found.get(nt)
            if old and (old["win"], old["gap"]) >= (i == win, gap):
                continue
            self.found[nt] = {
                "at": at, "win": i == win, "gap": gap,
                "row": {"tag": info["tag"], "zh": info["zh"] or info["tag"], "before": r(base[i]), "after": r(self.scores[i]),
                        "penalty": r(cost[i]), **self.why(self.norm(names[i]), hand[0], float(cost[i]))},
            }

    def why(self, tag, pool, cost):
        """扣分是哪一手引起的：ago 幾輪前、with 當時手上跟那一手相同的牌、size 當時手上算幾張、need 是不是少扣的必備牌。"""
        mine = {t for t in pool if self.hands.counts(t)}
        # 好幾手都含這張時，照正式程式取扣最重的，也就是相同最多的那一手；一樣多就取最近的。
        same = [(len(mine & past), -n) for n, past in enumerate(self.past) if tag in past]
        most, n = max(same)
        turn = self.hands.turn
        full = turn.hand * min(turn.top, most - turn.share * len(mine))
        cards = [self.by_tag[t] for t in sorted(mine & self.past[-n])]
        return {"ago": 1 - n, "size": len(mine), "need": cost < full - 1e-3,
                "with": [{"tag": c["tag"], "zh": c["zh"] or c["tag"]} for c in cards]}

    def changes(self, total):
        """step 是成品裡的第幾張：有構想時，主題牌最後會移到最前面，構想的牌各往後一格。備用的那幾張不列。"""
        total -= self.lead
        moved = self.forced if self.forced and total > self.forced else 0

        def place(at):
            if moved and at <= moved:
                return 1 if at == moved else at + 2
            return at + 1

        out = sorted((f for f in self.found.values() if place(f["at"]) <= total), key=lambda f: (not f["win"], -f["gap"]))[:MOST]
        out.sort(key=lambda f: (place(f["at"]), not f["win"], -f["gap"]))
        return [{"step": place(f["at"]) + self.lead, **f["row"]} for f in out]


class Mute:
    """先保證的那一張（complete_level）另外抽，不列進比較。"""
    before = after = seen = lambda self, *a: None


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
    ARGS.update(request.get("fill") or {})
    size = take(request, ARGS)

    by_tag, config = tc._load_lex_meta()["by_tag"], sp.Config()
    fill = tc.complete
    own = {tc._norm(t) for t in tags}

    def past(key):
        batches = (request.get(key) or [])[: sp.HAND_SPAN]
        return [[t for t in b if isinstance(t, str) and tc._norm(t)] for b in batches if isinstance(b, list)]

    def run(history, avoid_repeats):
        avoid, scenes, hands = recall(request, size, tc._norm, history)
        rec = Recorder(np, tc._norm, by_tag, hands)

        def one(pool, **k):
            tc._R = Mute() if k.get("only") else rec
            rec.lead = int(not k.get("only") and len(pool) > len(tags))
            return fill(pool, **k)

        tc.complete = one
        res = tc.complete_level(
            list(tags), request.get("need"), plan=sp.Config(), exclude=request.get("exclude") or [], avoid=avoid, scene_history=scenes or None,
            hand_history=hands if avoid_repeats else None,
            **{**ARGS, "rating": rating, "mode": mode, "seed": request["seed"], "heat": request["heat"], "picked_rating": request.get("picked_rating"), "picked_full": bool(request.get("picked_full")), **({k: request[k] for k in ("heat_flags", "heat_cap") if k in request})},
        )
        if not res["available"]:
            die(f"模型讀不到：{tc.MODEL_PATH}")
        return [{"tag": it["tag"], "zh": it["zh"] or it["tag"]} for it in res["items"][:size]], rec, int(res.get("version") or 0)

    old, new = past("history72"), past("history73")
    on_cards, rec, ver = run(new, True)
    is_v8 = ver >= 6
    turn = config.turns[sp.rating_key(rating, v8=is_v8)]
    # 整手避重這一手沒作用、歷史又一樣，兩邊就是同一次計算，不必再跑（第一手都是這樣）。
    off_cards = on_cards if not rec.active and old == new else run(old, False)[0]

    # 哪些牌要比，兩邊用同一個標準：照開著那一手的，沒作用時只略過使用者的牌。
    counts = (rec.hands or sp.HandMemory([], {}, 0, by_tag, own, turn)).counts

    def side(cards, history):
        """size 是算進比較的張數，like 是跟前面每一輪相同的牌（新到舊）。"""
        mine = {tc._norm(c["tag"]): c["tag"] for c in cards if counts(tc._norm(c["tag"]))}
        rows = [{tc._norm(t) for t in b} for b in recall(request, size, tc._norm, history)[2]]
        return {"cards": cards, "size": len(mine), "like": [[tag for t, tag in mine.items() if t in b] for b in rows]}

    data = {
        "seed": request["seed"], "v72": side(off_cards, old),
        "v73": {**side(on_cards, new), "changes": rec.changes(len(on_cards)), "active": rec.active},
        "profile": {
            "share": turn.share, "hand": turn.hand, "top": turn.top,
            "protected": bool(config.keep_scene(own, by_tag, rating, mode, ARGS.get("style", "base"), v8=is_v8)),
        },
    }
    sys.stdout.buffer.write(json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8"))


if __name__ == "__main__":
    main()
