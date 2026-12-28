"""查機率：同一手起手牌補很多手，數每張牌多常出現。給網頁的 /api/complete/odds 用，伺服器會同時開好幾個、各算一份。

stdin 收 {runs: [{tags, rounds, chains, from, avoid}], rating, heat, mode, seed, exclude, picked_rating, part, parts}：
一條 chain 是連抽 rounds 輪，每輪記得同一條前面抽過的牌；rounds 是 1 就是單獨補一手。avoid 是「避開重複」。
run 的 resume 是上次抽到一半的 [第幾條, [抽好的每一手]]：從下一輪接著抽，跟一次抽完一模一樣。
外層的 memory 是從墨池帶來的最近抽過什麼：每一條都從它開始，沒帶就從沒有記憶開始。count 是真的會放幾張，多補的備用牌不印也不記。
每抽完一手印一行 JSON：[第幾組, 第幾條, 第幾輪, [牌…]]。第 0 份開頭先印一行 {"known": [模型認得的牌]}。
gpu 是顯示卡小幫手的名字（見 odds_gpu.py）：連得上就把打分交給它，真的換過去時印一行 {"gpu": true}。
同時補好幾手，模型打分合在一起算（見 odds_batch.py）；規則跟正式補牌是同一份。補牌參數跟 replay_series.py 一樣；第 c 條第 r 輪的種子固定，所以不同組可以一手對一手比。
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")  # 一份一個行程，不讓每份再各開一堆執行緒
HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))

from fill_replay import ARGS, recall, take  # noqa: E402

STRIDE = 101  # 兩條 chain 的種子隔多遠；要比輪數上限大，種子才不會重複


def seed_of(base: int, chain: int, turn: int) -> int:
    return (base + chain * STRIDE + turn - 1) & 0xFFFFFFFF or 1  # 0 是「不抽籤」，要避開


def main():
    request = json.load(sys.stdin.buffer)
    import scene_plan as sp
    import tag_completer as tc
    from odds_batch import Batch, forward

    out = sys.stdout.buffer

    def say(row):
        out.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")).encode("utf-8") + b"\n")
        out.flush()

    args = {**ARGS, **(request.get("fill") or {}), "rating": request["rating"], "heat": request["heat"], "mode": request["mode"], "picked_rating": request.get("picked_rating"), "picked_full": bool(request.get("picked_full")), **{k: request[k] for k in ("heat_flags", "heat_cap") if k in request}}
    size = take(request, args)
    exclude, part, parts = request.get("exclude") or [], request["part"], request["parts"]
    by_tag, model = tc._load_lex_meta()["by_tag"], tc._load_model(tc.MODEL_PATH)
    known = [t for t in map(tc._norm, (model or {}).get("tags", [])) if t in by_tag]
    for job in request["runs"]:
        if known and not {tc._norm(t) for t in job["tags"]} & set(known):
            sys.exit(3)  # 伺服器照這個碼說「模型讀不懂這組牌」
    if part == 0:
        say({"known": [by_tag[t]["tag"] for t in known]})
    # 各組輪流：比較好幾組牌時，結果一起慢慢變準，不必等前一組全部抽完。
    # 上次抽到一半的先接完。
    half = [(n, chain, done) for n, job in enumerate(request["runs"]) for chain, done in job.get("resume") or []]
    fresh = sorted((i, n) for n, job in enumerate(request["runs"]) for i in range(job["chains"]))
    todo = [*half, *((n, request["runs"][n]["from"] + i, []) for i, n in fresh)][part::parts]
    batch = Batch().install()
    batch.ready = part != 0  # 第 0 份先單獨補完一手，網頁才會很快就有東西看

    if request.get("gpu"):
        from odds_gpu import Client, Scorer

        batch.forward = Scorer(forward, lambda: Client(request["gpu"]), lambda: say({"gpu": True}))

    def draw(n, chain, done):
        job = request["runs"][n]
        past: list[list[str]] = done[::-1]  # 這一條自己抽過的，新到舊
        for turn in range(len(done) + 1, job["rounds"] + 1):
            avoid, scenes, hands = recall(request, size, tc._norm, past)
            res = tc.complete_level(
                list(job["tags"]), request.get("need"), plan=sp.Config(), exclude=exclude, seed=seed_of(request["seed"], chain, turn),
                avoid=avoid, scene_history=scenes or None, hand_history=(hands or None) if job["avoid"] else None, **args,
            )
            if not res["available"]:
                raise SystemExit("[odds] no_model")
            cards = [it["tag"] for it in res["items"][:size]]
            say([n, chain, turn, cards])
            batch.open()
            past.insert(0, cards)

    batch.run(lambda n=n, chain=chain, done=done: draw(n, chain, done) for n, chain, done in todo)


if __name__ == "__main__":
    main()
