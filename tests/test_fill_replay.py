"""Offline checks for the learning page: single hand, the series with Avoid repeats off/on (V7.2/V7.3), and draw odds. No web server or image generation."""
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]
os.environ["OPENBLAS_NUM_THREADS"] = "1"  # 載入 numpy 之前設，跟子程序同一種算法

import numpy as np  # noqa: E402
import scene_plan  # noqa: E402
import tag_completer  # noqa: E402


def memory_of(hands):
    """墨池抽牌列帶過來的那份：最近三批的牌、最近 30 批的畫面、最近 100 手。"""
    return dict(avoid=list(dict.fromkeys(t for h in hands[:3] for t in h)), scenes=hands[:30], hands=hands[:100])


def real_fill(tags, seed, hands, on=True, limit=19, avoid=None):
    past = memory_of(hands)
    avoid = list(dict.fromkeys(t for b in avoid for t in b)) if avoid else past["avoid"]
    return tag_completer.complete(
        list(tags), limit=limit, chain=True, reroll=True, temperature=1.18, rating="general", heat="tease", mode="balanced", seed=seed,
        plan=scene_plan.Config(), scene_history=past["scenes"] or None, hand_history=(past["hands"] or None) if on else None,
        avoid=avoid[:max(40, limit * 3)])["items"]


class ReplayTest(unittest.TestCase):
    def record(self, tags, rating="general", mode="balanced", heat="tease", seed=1234, **extra):
        result = subprocess.run(
            [sys.executable, "-B", str(ROOT / "scripts" / "fill_replay.py")],
            cwd=ROOT, input=json.dumps(dict(tags=tags, seed=seed, rating=rating, mode=mode, heat=heat, **extra)).encode(),
            env={**os.environ, "OPENBLAS_NUM_THREADS": "1"}, capture_output=True, timeout=240,
        )
        self.assertEqual(result.returncode, 0, result.stderr.decode(errors="replace"))
        data = json.loads(result.stdout)
        self.assertEqual(data["meta"]["pool"], tags)
        self.assertTrue(data["meta"]["check"]["same"])
        self.assertEqual(len(data["math"]["layers"]), 4)
        self.assertEqual(len(data["final"]), len(data["steps"]))
        self.assertTrue(data["final"])
        for step in data["steps"]:
            if step["kind"] == "key":
                continue
            for row, line, reason, *_ in step["deny"]:
                self.assertFalse(step["rows"][row][1])
                self.assertIn(str(line), data["denyAt"])
                self.assertTrue(reason)
            if step["sample"]:
                self.assertAlmostEqual(sum(c[2] for c in step["sample"]["cands"]), 1.0, delta=0.001)
        return data

    def test_rain(self):
        data = self.record(["1girl", "rain", "night"])
        self.assertTrue(any(s.get("deny") for s in data["steps"]))
        self.assertTrue(any(s.get("sample") for s in data["steps"]))

    def test_other_hands(self):
        for rating, heat in zip(("general", "sensitive", "explicit", "free"), ("tease", "flash", "sex", "mixed")):
            for mode, tags, seed in zip(("safe", "balanced", "context"), (["sky", "beach"], ["1girl"], ["cat"]), (0, 12, 77)):
                with self.subTest(rating=rating, mode=mode):
                    self.record(tags, rating, mode, heat, seed)


    def test_recent_hands(self):
        """帶著墨池最近抽過的牌：錄製腳本自己核對過每一步，最後的牌也跟正式補牌逐張相同。只給人物時另有一套開場。"""
        for tags in (["1girl", "rain"], ["1girl"]):
            hands = []
            for n in range(5):
                hands.insert(0, [i["tag"] for i in real_fill(tags, 50 + n, hands)][:15])
            with self.subTest(tags=tags):
                data = self.record(tags, seed=99, memory=memory_of(hands), count=15)
                want = [i["tag"] for i in real_fill(tags, 99, hands)]
                self.assertEqual([data["tags"][c[0]][0] for c in data["final"]], want)
                self.assertEqual((data["meta"]["count"], data["meta"]["memory"]["hand_history"]), (15, 5))
                self.assertNotEqual(want, [i["tag"] for i in real_fill(tags, 99, [])], "the memory changes this hand")

    def test_no_limit_with_a_picked_rating(self):
        import tag_completer as tc

        ver = (tc._load_model(tc.MODEL_PATH) or {}).get("version", 5)
        pairs = (("general", 0), ("sensitive", 5), ("explicit", 7)) if ver >= 6 else (("general", 5), ("sensitive", 6), ("explicit", 3))
        for picked, row in pairs:
            with self.subTest(picked=picked):
                data = self.record(["1girl", "rain", "night"], "free", heat="mixed", picked_rating=picked)
                self.assertEqual((data["meta"]["args"]["picked_rating"], data["math"]["cond"]["rating"]), (picked, row))


    def test_workbench_settings(self):
        """從墨池帶過來的張數、時代、附帶、互斥：錄得起來，而且真的用上了。"""
        plain = [f[0] for f in self.record(["1girl", "rain", "night"])["final"]]
        self.assertEqual(len(plain), 19)
        for fill, size in ((dict(limit=12, reroll_guard=False), 12), (dict(limit=34, era="edo"), 34), (dict(quality="top", companions=False, keep_mutex=True, era_mix=True), 19)):
            with self.subTest(fill=fill):
                data = self.record(["1girl", "rain", "night"], fill=fill)
                self.assertEqual(len(data["final"]), size)
                self.assertEqual({k: data["meta"]["args"][k] for k in fill}, fill)
        self.record(["1girl", "rain", "some odd words"], fill=dict(limit=12))  # 自由輸入的字：不在詞庫也跑得動


class SeriesTest(unittest.TestCase):
    """連抽對照：重播的結果要跟直接呼叫正式的 complete() 一樣。"""

    CAST = ["1girl", "mature female"]

    def series(self, tags, off, on, rating="general", heat="tease", mode="balanced", seed=1234):
        body = dict(tags=tags, seed=seed, rating=rating, mode=mode, heat=heat, exclude=[], series=True, history72=off, history73=on)
        result = subprocess.run(
            [sys.executable, "-B", str(ROOT / "scripts" / "replay_series.py")],
            cwd=ROOT, input=json.dumps(body).encode(),
            env={**os.environ, "OPENBLAS_NUM_THREADS": "1"}, capture_output=True, timeout=240,
        )
        self.assertEqual(result.returncode, 0, result.stderr.decode(errors="replace"))
        data = json.loads(result.stdout)
        self.assertEqual(set(data), {"seed", "v72", "v73", "profile"})
        self.assertEqual(data["seed"], seed)
        self.assertEqual(set(data["v72"]), {"cards", "size", "like"})
        self.assertEqual(set(data["v73"]), {"cards", "size", "like", "changes", "active"})
        return data

    def direct(self, avoid_repeats, tags, history, rating="general", heat="tease", mode="balanced", seed=1234):
        """正式程式直接補一手，跟 /api/complete 一樣：開關關著就不帶整手牌記憶。"""
        res = tag_completer.complete(
            list(tags), limit=19, chain=True, reroll=True, temperature=1.18, rating=rating, heat=heat, mode=mode, seed=seed,
            exclude=[], plan=scene_plan.Config(), scene_history=history[:30] or None, hand_history=history if avoid_repeats else None,
            avoid=list(dict.fromkeys(t for b in history for t in b))[:57],
        )
        self.assertTrue(res["available"])
        return [{"tag": i["tag"], "zh": i["zh"] or i["tag"]} for i in res["items"]]

    def check_like(self, side, history):
        """跟每一輪相同的牌：新到舊，一輪一格。"""
        cards = {c["tag"] for c in side["cards"]}
        self.assertEqual(len(side["like"]), len(history))
        self.assertLessEqual(side["size"], len(cards))
        for same, batch in zip(side["like"], history):
            self.assertLessEqual(set(same), cards & set(batch))
            # 沒算進去的只會是人數牌和跟使用者的牌綁在一起的，不會多
            self.assertLessEqual(len(cards & set(batch)) - len(same), len(cards) - side["size"])

    def check_scores(self, side, history, rating):
        """每一列扣分都照公式重算一次。"""
        by_tag, norm = tag_completer._load_lex_meta()["by_tag"], tag_completer._norm
        turn = scene_plan.Config().turns[rating]
        past = [{norm(t) for t in b} for b in history]
        steps = [c["step"] for c in side["changes"]]
        self.assertEqual(steps, sorted(steps))
        for row in side["changes"]:
            with self.subTest(rating=rating, rounds=len(history), row=row):
                self.assertEqual(set(row), {"step", "tag", "zh", "before", "after", "penalty", "ago", "size", "need", "with"})
                self.assertTrue(1 <= row["step"] <= len(side["cards"]))
                tag = norm(row["tag"])
                self.assertEqual(row["zh"], by_tag[tag]["zh"] or by_tag[tag]["tag"])
                self.assertGreater(row["penalty"], 0)
                self.assertAlmostEqual(row["before"] - row["penalty"], row["after"], delta=0.001)
                # 說是哪一輪，那一輪就真的有這張、也有手上相同的那幾張。
                batch = past[row["ago"] - 1]
                self.assertIn(tag, batch)
                self.assertLessEqual({norm(c["tag"]) for c in row["with"]}, batch)
                self.assertLessEqual(len(row["with"]), row["size"])
                full = turn.hand * min(turn.top, len(row["with"]) - turn.share * row["size"])
                self.assertAlmostEqual(row["penalty"], full * (turn.must if row["need"] else 1.0), delta=0.001)

    def test_no_history(self):
        for rating, heat in zip(("general", "sensitive", "explicit", "free"), ("tease", "flash", "sex", "mixed")):
            with self.subTest(rating=rating):
                data = self.series(self.CAST, [], [], rating, heat)
                self.assertEqual(data["v72"]["cards"], data["v73"]["cards"])
                self.assertEqual((data["v73"]["changes"], data["v73"]["active"], data["v73"]["like"], data["v72"]["like"]), ([], False, [], []))
                self.assertEqual(len(data["v73"]["cards"]), 19)
                for avoid_repeats in (False, True):
                    self.assertEqual(data["v73"]["cards"], self.direct(avoid_repeats, self.CAST, [], rating, heat))
                turn = scene_plan.Config().turns[rating]
                self.assertEqual(data["profile"], dict(share=turn.share, hand=turn.hand, top=turn.top, protected=False))

    def test_rounds(self):
        """各帶自己的歷史連抽，兩邊都要跟正式程式直接補的一樣。第五輪時歷史有 76 張，用得到 57 張的避重上限。"""
        for tags, rating, heat, rounds in ((self.CAST, "general", "tease", 6), ([*self.CAST, "library"], "sensitive", "flash", 5)):
            off, on, rows, apart = [], [], [], False
            for n in range(rounds):
                opts = dict(rating=rating, heat=heat, seed=1234 + n)
                with self.subTest(rating=rating, round=n + 1):
                    data = self.series(tags, off, on, **opts)
                    old, new = data["v72"], data["v73"]
                    self.assertEqual(old["cards"], self.direct(False, tags, off, **opts))
                    self.assertEqual(new["cards"], self.direct(True, tags, on, **opts))
                    self.assertEqual(new["active"], n > 0)
                    self.assertFalse(data["profile"]["protected"])
                    self.check_like(old, off)
                    self.check_like(new, on)
                    self.check_scores(new, on, rating)
                    rows += new["changes"]
                    apart = apart or old["cards"] != new["cards"]
                off = [[c["tag"] for c in old["cards"]], *off]
                on = [[c["tag"] for c in new["cards"]], *on]
            # 真的扣過、兩邊真的不同，上面的算式才算驗到。
            self.assertTrue(rows, rating)
            self.assertTrue(apart, rating)

    def test_looks_back_100_hands(self):
        """整手牌看最近 100 輪：第 100 輪前的那一手照樣扣，第 101 輪前的不看。"""
        # 最近 57 張另有一套避重（詞庫沒有的名字佔滿它），同類畫面只看 30 輪，所以剩下的扣分只會是整手牌的。
        filler = [[f"no such card {i}" for i in range(57)], *[["no such card"]] * 98]
        hit = False
        for seed in (1234, 1235):
            hand = [c["tag"] for c in self.series(self.CAST, [], [], seed=seed)["v73"]["cards"]]
            near, far = (self.series(self.CAST, [], [*filler, *gap, hand], seed=seed) for gap in ([], [["no such card"]]))
            self.assertEqual(len(near["v73"]["like"]), 100)
            self.assertEqual((far["v73"]["changes"], len(far["v73"]["like"])), ([], 100))
            if near["v73"]["changes"]:
                self.assertEqual({c["ago"] for c in near["v73"]["changes"]}, {100})
                hit = True
                break
        self.assertTrue(hit, "100-hand lookback should record ago=100 penalties")

    def test_histories_stay_apart(self):
        """兩邊的記憶互不影響：換掉一邊的歷史，另一邊一張都不變。"""
        first = [[c["tag"] for c in self.series(self.CAST, [], [])["v73"]["cards"]]]
        other = [["beach", "reading"], ["bathroom"]]
        base = self.series(self.CAST, first, first)
        left, right = self.series(self.CAST, other, first), self.series(self.CAST, first, other)
        self.assertEqual(left["v73"], base["v73"])
        self.assertEqual(right["v72"], base["v72"])
        self.assertNotEqual(left["v72"]["cards"], base["v72"]["cards"])
        self.assertNotEqual(right["v73"]["cards"], base["v73"]["cards"])

    def test_named_scene_is_protected(self):
        """全年齡指定了地點：不套用避開重複，開和關同一手。"""
        history = [["beach", "reading"], ["bathroom", "bathing"]]
        data = self.series([*self.CAST, "library"], history, history)
        self.assertTrue(data["profile"]["protected"])
        self.assertEqual(data["v72"]["cards"], data["v73"]["cards"])
        self.assertEqual((data["v73"]["changes"], data["v73"]["active"]), ([], False))
        self.assertEqual(data["v73"]["cards"], self.direct(False, [*self.CAST, "library"], history))


class EndpointTest(unittest.TestCase):
    """/api/complete/replay 的檢查。子程序是假的，不載模型。"""

    BODY = dict(tags=["1girl"], seed=7, rating="general", heat="tease", mode="balanced", exclude=["rain"])

    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        env = patch.dict(os.environ, {
            "APP_CONFIG": str(Path(tmp.name) / "config.json"), "APP_SETTINGS": str(Path(tmp.name) / "settings.json"),
            "COMFY_API": "http://127.0.0.1:1", "CARD_USAGE_PATH": str(Path(tmp.name) / "card_usage.json"),
            "GEN_LOG_PATH": str(Path(tmp.name) / "gen_log.jsonl"), "WORKFLOW_DATA_DIR": str(Path(tmp.name) / "workflows"),
            "RECIPE_DATA_DIR": str(Path(tmp.name) / "recipes"), "NO_SETUP": "1",
        })
        env.start()
        cls.addClassCleanup(env.stop)
        import server
        cls.server = server

    def post(self, body, code=0, stdout=b'{"seed":7}', stderr=b""):
        """回 (狀態碼, 回應, 子程序的呼叫)。"""
        raw = json.dumps(body).encode()
        handler = self.server.Handler.__new__(self.server.Handler)
        handler.path, handler.command, handler.client_address = "/api/complete/replay", "POST", ("127.0.0.1", 0)
        handler.headers = {"Content-Length": str(len(raw)), "Content-Type": "application/json"}
        handler.rfile = io.BytesIO(raw)
        done = subprocess.CompletedProcess([], code, stdout, stderr)
        with patch.object(handler, "_json") as reply, patch.object(self.server.subprocess, "run", return_value=done) as run:
            handler.do_POST()
        reply.assert_called_once()
        return (*reply.call_args.args, run)

    def test_script_and_input(self):
        past = dict(history72=[["beach"], []], history73=[["reading", "sky"]])
        for extra, script, sent in (
            ({}, "fill_replay.py", {}),
            (dict(past, series=False), "fill_replay.py", {}),
            (dict(past, series=True, script="../server.py"), "replay_series.py", past),
            (dict(series=True, history72=[], history73=[]), "replay_series.py", dict(history72=[], history73=[])),
            (dict(series=True, history72=[["x" * 512] * 50] * 100, history73=[]), "replay_series.py", dict(history72=[["x" * 512] * 50] * 100, history73=[])),
        ):
            with self.subTest(script=script, extra=list(extra)):
                status, reply, run = self.post({**self.BODY, **extra})
                self.assertEqual((status, reply), (200, {"ok": True, "replay": {"seed": 7}}))
                run.assert_called_once()
                self.assertEqual(run.call_args.args[0], [sys.executable, "-B", str(ROOT / "scripts" / script)])
                self.assertEqual(json.loads(run.call_args.kwargs["input"]), {**self.BODY, **sent})

    def test_no_limit_keeps_the_picked_rating(self):
        """「不限制」疊在分級上：另外選的那一級照樣送進子程序；其他分級不理它，亂填就擋。"""
        for rating, picked, sent in (("free", "explicit", {"picked_rating": "explicit"}), ("free", None, {}), ("general", "explicit", {})):
            with self.subTest(rating=rating, picked=picked):
                status, _reply, run = self.post({**self.BODY, "rating": rating, "pickedRating": picked})
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(run.call_args.kwargs["input"]), {**self.BODY, "rating": rating, **sent})
        for bad in ("free", "", 3, ["explicit"], {}):
            status, _reply, run = self.post({**self.BODY, "rating": "free", "pickedRating": bad})
            self.assertEqual(status, 400, bad)
            run.assert_not_called()

    FILL = dict(era="edo", section="clothing", style="base", quality="top", limit=12, keepMutex=True, companions=False, eraMix=False, guard=False)

    def test_workbench_settings_reach_the_real_fill(self):
        """墨池的面板設定：換成 complete() 的參數名再送進子程序；查機率、連抽照它補，跟正式程式一樣。"""
        kw = dict(era="edo", section="clothing", style="base", quality="top", limit=12, keep_mutex=True, companions=False, era_mix=False, reroll_guard=False)
        status, _reply, run = self.post({**self.BODY, "fill": self.FILL})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(run.call_args.kwargs["input"]), {**self.BODY, "fill": kw})
        res = tag_completer.complete(
            ["1girl"], chain=True, reroll=True, temperature=1.18, rating="general", heat="tease", mode="balanced",
            seed=7, exclude=["rain"], plan=scene_plan.Config(), **kw)
        want = [i["tag"] for i in res["items"]]
        by_tag = tag_completer._load_lex_meta()["by_tag"]
        self.assertEqual({by_tag[tag_completer._norm(t)]["section"] for t in want}, {"clothing"})
        base = {k: v for k, v in self.BODY.items() if k != "tags"}
        _status, rows = self.odds(dict(base, fill=self.FILL, runs=[dict(tags=["1girl"], chains=1)]))
        self.assertEqual([r[3] for r in rows if isinstance(r, list)], [want])
        out = subprocess.run(
            [sys.executable, "-B", str(ROOT / "scripts" / "replay_series.py")], cwd=ROOT, capture_output=True, timeout=240,
            input=json.dumps(dict(self.BODY, fill=kw, history72=[], history73=[])).encode())
        self.assertEqual(out.returncode, 0, out.stderr.decode(errors="replace"))
        data = json.loads(out.stdout)
        self.assertEqual([[c["tag"] for c in data[k]["cards"]] for k in ("v72", "v73")], [want, want])

    def test_guaranteed_level_card(self):
        """墨池只選一種尺度會先保證一張：查機率、連抽跟 complete_level() 一樣；單手把那張當成已經在手上，後面錄的是同一輪。"""
        meta = tag_completer._load_lex_meta()["by_tag"]
        need = [meta[t]["tag"] for t in map(tag_completer._norm, ("from below", "looking back", "arms up", "hugging own legs")) if t in meta]
        for fill in ({}, dict(limit=12, reroll_guard=False)):
            size = min(8, fill.get("limit", 19))
            body = dict(self.BODY, seed=31, exclude=[], need=need, count=size, fill=fill, rating="sensitive", heat="flash")
            res = tag_completer.complete_level(
                ["1girl"], need, limit=fill.get("limit", 19), chain=True, reroll=True, temperature=1.18, rating="sensitive", heat="flash", mode="balanced",
                seed=31, exclude=[], plan=scene_plan.Config(), **{k: v for k, v in fill.items() if k != "limit"})
            want = [i["tag"] for i in res["items"]]
            self.assertIn(want[0], need)
            web = {k: v for k, v in body.items() if k != "fill"} | dict(fill={{"reroll_guard": "guard"}.get(k, k): v for k, v in fill.items()})
            _status, rows = self.odds({k: v for k, v in web.items() if k != "tags"} | dict(runs=[dict(tags=["1girl"], chains=1)]))
            self.assertEqual([r[3] for r in rows if isinstance(r, list)], [want[:size]])
            for script, extra in (("replay_series.py", dict(history72=[], history73=[])), ("fill_replay.py", {})):
                out = subprocess.run([sys.executable, "-B", str(ROOT / "scripts" / script)], cwd=ROOT, capture_output=True, timeout=240, input=json.dumps(dict(body, **extra)).encode())
                self.assertEqual(out.returncode, 0, out.stderr.decode(errors="replace"))
                data = json.loads(out.stdout)
                if extra:
                    self.assertEqual([c["tag"] for c in data["v73"]["cards"]], want[:size])
                else:
                    self.assertEqual((data["meta"]["lead"], data["meta"]["pool"], data["meta"]["count"]), (want[0], ["1girl", want[0]], size - 1))
                    self.assertEqual([data["tags"][x[0]][0] for x in data["final"]], want[1:])
        for bad in ("x", [1], [""], ["x"] * 5001):
            status, reply, run = self.post({**self.BODY, "need": bad})
            self.assertEqual((status, reply), (400, {"ok": False, "error": "invalid_input"}))
            run.assert_not_called()

    def test_odds_resumes_half_a_chain(self):
        """連抽到一半離開：從斷掉的那一輪接著抽，跟一次抽完一模一樣。"""
        base = {k: v for k, v in self.BODY.items() if k != "tags"}
        job = dict(tags=["1girl", "rain"], rounds=4)
        whole = {tuple(r[1:3]): r[3] for r in self.odds(dict(base, runs=[dict(job, chains=3)]))[1] if isinstance(r, list)}
        half = [[0, [whole[0, 1]]], [2, [whole[2, 1], whole[2, 2], whole[2, 3]]]]
        rows = self.odds(dict(base, runs=[dict(job, chains=0, resume=half)]))[1]
        self.assertEqual({tuple(r[1:3]): r[3] for r in rows if isinstance(r, list)}, {k: v for k, v in whole.items() if k in ((0, 2), (0, 3), (0, 4), (2, 4))})
        for bad in ("x", [], [[0, []]], [[0, [["a"]] * 4]], [[-1, [["a"]]]], [["0", [["a"]]]], [[0, [[1]]]], [[0]]):
            self.assertEqual(self.odds(dict(base, runs=[dict(job, chains=0, resume=bad)])), (400, {"ok": False, "error": "invalid_input"}))

    def test_bad_workbench_settings_never_run(self):
        for fill in (None, [], "x", dict(plan=1), dict(model_path="x"), dict(limit=0), dict(limit=51), dict(limit=True), dict(limit="12"),
                     dict(era=""), dict(era=["edo"]), dict(era="x" * 33), dict(section="quality"), dict(section=[]), dict(style="x"), dict(quality=1), dict(guard=1), dict(companions="no")):
            with self.subTest(fill=fill):
                status, reply, run = self.post({**self.BODY, "fill": fill})
                self.assertEqual((status, reply), (400, {"ok": False, "error": "invalid_input"}))
                run.assert_not_called()

    def test_bad_series_never_runs(self):
        good = dict(series=True, history72=[], history73=[])
        bad = [dict(good, series=x) for x in (1, 0, "true", None, [])]
        bad += [dict(series=True), dict(series=True, history72=[]), dict(series=True, history73=[])]
        for key in ("history72", "history73"):
            bad += [dict(good, **{key: x}) for x in (
                None, {}, "beach", ["beach"], [None], [{}], [[1]], [[None]], [[""]], [["x" * 513]], [["sky"] * 51], [["sky"]] * 101)]
        for extra in bad:
            with self.subTest(extra=str(extra)[:120]):
                status, reply, run = self.post({**self.BODY, **extra})
                self.assertEqual((status, reply), (400, {"ok": False, "error": "invalid_input"}))
                run.assert_not_called()

    def odds(self, body, script=None, gone=None):
        """/api/complete/odds：回 (狀態碼, 每一行)。script 換掉真的補牌程式。"""
        raw = json.dumps(body).encode()
        handler = self.server.Handler.__new__(self.server.Handler)
        handler.path, handler.command, handler.client_address = "/api/complete/odds", "POST", ("127.0.0.1", 0)
        handler.headers = {"Content-Length": str(len(raw)), "Content-Type": "application/json"}
        handler.rfile, handler.wfile, handler.connection = io.BytesIO(raw), io.BytesIO(), Mock()
        real = subprocess.Popen
        self.workers = []

        def spawn(cmd, **kw):
            self.assertEqual(cmd, [sys.executable, "-B", str(ROOT / "scripts" / "replay_odds.py")])
            self.workers.append(real([sys.executable, "-c", script] if script else cmd, **kw))
            return self.workers[-1]

        with patch.object(handler, "_json") as reply, patch.object(handler, "send_response") as code, patch.object(handler, "send_header"), \
                patch.object(handler, "end_headers"), patch.object(handler, "_client_gone", gone or (lambda: False)), \
                patch.object(self.server.subprocess, "Popen", spawn), patch.object(self.server.os, "cpu_count", return_value=8):
            handler.do_POST()
        self.assertTrue(all(w.poll() is not None for w in self.workers), "no worker is left behind")
        self.assertTrue(self.server._REPLAY_SLOT.acquire(blocking=False), "the slot is free again")
        self.server._REPLAY_SLOT.release()
        if reply.called:
            return reply.call_args.args
        return code.call_args.args[0], [json.loads(x) for x in handler.wfile.getvalue().splitlines()]

    def test_odds_stream_matches_the_real_fill(self):
        """每一手都跟正式程式直接補的一樣；兩個行程分著算，合起來一手不缺、不重複。"""
        base = {k: v for k, v in self.BODY.items() if k != "tags"}
        runs = [dict(tags=["1girl", "poison"], chains=3), dict(tags=["1girl"], rounds=4, chains=2, avoid=False), dict(tags=["1girl"], rounds=4, chains=2, avoid=True, **{"from": 1})]
        status, rows = self.odds(dict(base, runs=runs))
        self.assertEqual((status, len(self.workers), rows[-1]), (200, 2, {"done": True}))
        known = next(r["known"] for r in rows if isinstance(r, dict) and "known" in r)
        self.assertIn("dress", known)
        got = {tuple(r[:3]): r[3] for r in rows if isinstance(r, list)}
        want = [(0, c, 1) for c in range(3)] + [(1, c, t) for c in range(2) for t in range(1, 5)] + [(2, c, t) for c in (1, 2) for t in range(1, 5)]
        self.assertEqual(sorted(got), sorted(want))
        self.assertEqual(len([r for r in rows if isinstance(r, list)]), len(want))
        for n, job in enumerate(runs):
            for chain in range(job.get("from", 0), job.get("from", 0) + job["chains"]):
                past = []
                for turn in range(1, job.get("rounds", 1) + 1):
                    res = tag_completer.complete(
                        list(job["tags"]), limit=19, chain=True, reroll=True, temperature=1.18, rating="general", heat="tease", mode="balanced",
                        seed=7 + chain * 101 + turn - 1, exclude=["rain"], plan=scene_plan.Config(), scene_history=past or None,
                        hand_history=past if job.get("avoid", True) else None, avoid=list(dict.fromkeys(t for b in past for t in b))[:57])
                    past = [[i["tag"] for i in res["items"]], *past]
                    self.assertEqual(got[n, chain, turn], past[0], (n, chain, turn))

    def test_recent_hands_and_card_count(self):
        """連抽對照、查機率從墨池最近抽過的牌開始，只印只記真的會放的前幾張；每一手都跟正式補牌一樣。"""
        tags, count = ["1girl", "rain"], 8
        before = [["umbrella", "wet", "school uniform"], ["beach", "reading"]]
        body = {k: v for k, v in self.BODY.items() if k != "tags"} | dict(exclude=[], memory=memory_of(before), count=count)

        def follow(seed, own, on):
            return [i["tag"] for i in real_fill(tags, seed, [*own, *before], on, avoid=[*own, memory_of(before)["avoid"]])][:count]

        _status, rows = self.odds(dict(body, runs=[dict(tags=tags, rounds=3, chains=1, avoid=on) for on in (False, True)]))
        got = {tuple(r[:3]): r[3] for r in rows if isinstance(r, list)}
        for n, on in enumerate((False, True)):
            own = []
            for turn in (1, 2, 3):
                self.assertEqual(got[n, 0, turn], follow(7 + turn - 1, own, on), (on, turn))
                own.insert(0, got[n, 0, turn])
        own = [got[1, 0, 2], got[1, 0, 1]]
        out = subprocess.run(
            [sys.executable, "-B", str(ROOT / "scripts" / "replay_series.py")], cwd=ROOT, capture_output=True, timeout=240,
            input=json.dumps(dict(body, tags=tags, history72=own, history73=own)).encode())
        self.assertEqual(out.returncode, 0, out.stderr.decode(errors="replace"))
        data = json.loads(out.stdout)
        for side, on in (("v72", False), ("v73", True)):
            self.assertEqual([c["tag"] for c in data[side]["cards"]], follow(7, own, on), side)
            self.assertEqual(len(data[side]["like"]), 4)

    def test_memory_and_count_are_checked(self):
        memory = dict(avoid=["sky"], scenes=[["sky"]], hands=[["sky", "sea"]])
        status, _reply, run = self.post({**self.BODY, "memory": memory, "count": 15})
        self.assertEqual((status, json.loads(run.call_args.kwargs["input"])), (200, {**self.BODY, "memory": memory, "count": 15}))
        bad = [dict(count=x) for x in (0, 51, True, "8", None, 1.5)]
        bad += [dict(memory=x) for x in (None, [], "x", dict(plan=[]), dict(avoid="sky"), dict(avoid=[1]), dict(avoid=[""]), dict(avoid=["x" * 513]), dict(avoid=["x"] * 151),
                                         dict(scenes=["sky"]), dict(scenes=[["sky"]] * 31), dict(hands=[["sky"]] * 101), dict(hands=[["sky"] * 51]))]
        for extra in bad:
            with self.subTest(extra=str(extra)[:80]):
                status, reply, run = self.post({**self.BODY, **extra})
                self.assertEqual((status, reply), (400, {"ok": False, "error": "invalid_input"}))
                run.assert_not_called()

    def test_batched_scores_match_one_by_one(self):
        """合在一起打分跟一筆一筆打一樣：長短不同、空手、不同分級混在一批；沒有校正值的舊模型也能用。"""
        import odds_batch
        model = tag_completer._load_model(tag_completer.MODEL_PATH)
        asks = [([], 0, 0, 0, 0, 4), ([3], 0, 0, 1, 1, 4), ([3, 40, 500], 1, 1, 1, 2, 4), ([9, 80, 700], 2, 3, 0, 3, 3), (list(range(100, 130)), 0, 0, 1, 2, 4)]
        for m in (model, {k: v for k, v in model.items() if not k.startswith("cal_")}):
            rows = [(tag_completer._v4_tokens_matrix(m, ids, n), (h, r, e, q)) for ids, h, r, e, n, q in asks]
            got = odds_batch.forward(m, [np.concatenate([tag_completer._v4_queries(m, *cond), *parts]) for (parts, _n), cond in rows], [n for (_p, n), _c in rows])
            for (ids, h, r, e, n, q), row in zip(asks, got):
                self.assertLess(float(np.abs(row - tag_completer._forward_v4(m, ids, h, r, e, n, q)).max()), 1e-3, ids)

    def test_batched_hands_match_the_real_fill(self):
        """同時補的手比一批的寬度還多，記憶也不夠放，每一手還是跟正式程式單獨補的一樣。"""
        import odds_batch
        real = tag_completer._forward_v4, tag_completer._forward_v4_batch
        hand = lambda n: [i["tag"] for i in tag_completer.complete(
            ["1girl", ("fishing", "maid", "beach")[n % 3]], limit=19, chain=True, reroll=True, temperature=1.18, rating="general", heat="tease", seed=500 + n, plan=scene_plan.Config())["items"]]
        got = {}
        try:
            odds_batch.Batch(width=5, memory=4).install().run(lambda n=n: got.__setitem__(n, hand(n)) for n in range(12))
        finally:
            tag_completer._forward_v4, tag_completer._forward_v4_batch = real
        self.assertEqual(got, {n: hand(n) for n in range(12)})

    def test_one_broken_hand_fails_the_whole_request(self):
        """一手出錯，其他手還在等分數：一定要回失敗。當成抽完的話，少了幾手，機率會悄悄算錯。"""
        body = dict({k: v for k, v in self.BODY.items() if k != "tags"}, runs=[dict(tags=["1girl"], chains=30)])
        script = """import sys; sys.path[:0] = ['scripts', '.']
import replay_odds, tag_completer as tc
real = tc.complete
def broken(tags, **kw):
    if kw['seed'] == 7 + 9 * 101:
        %s
    return real(tags, **kw)
tc.complete = broken
replay_odds.main()"""
        for what in ("raise RuntimeError('boom')", "return {'available': False}"):
            with self.subTest(what):
                rows = self.odds(body, script % what)[1]
                self.assertEqual(rows[-1], {"error": "odds_failed"})
                self.assertNotIn({"done": True}, rows)

    def test_normal_fill_never_uses_the_batch(self):
        """合批只在查機率自己的行程裡：伺服器載入後，正式補牌用的還是原本的函式。"""
        code = "import sys; sys.path[:0] = ['.', 'scripts']; import server, tag_completer as t; print('odds_batch' in sys.modules, t._forward_v4.__name__, t._forward_v4_batch.__name__)"
        out = subprocess.run([sys.executable, "-B", "-c", code], cwd=ROOT, capture_output=True, text=True, timeout=240)
        self.assertEqual(out.stdout.split()[-3:], ["False", "_forward_v4", "_forward_v4_batch"], out.stderr)

    def test_odds_stops_and_fails_cleanly(self):
        body = dict({k: v for k, v in self.BODY.items() if k != "tags"}, runs=[dict(tags=["1girl"], chains=50)])
        self.assertEqual(self.odds(body, "import sys; sys.exit(3)")[1][-1], {"error": "no_model_input"})
        self.assertEqual(self.odds(body, "raise SystemExit('boom')")[1][-1], {"error": "odds_failed"})
        start = time.monotonic()
        self.assertEqual(self.odds(body, "import time; time.sleep(60)", gone=lambda: True)[1], [])
        self.assertLess(time.monotonic() - start, 30, "closing the page stops the workers")
        self.assertTrue(self.server._REPLAY_SLOT.acquire(blocking=False))
        try:
            with patch.object(self.server._REPLAY_SLOT, "acquire", return_value=False), patch.object(self.server.Handler, "_json") as reply:
                handler = self.server.Handler.__new__(self.server.Handler)
                handler._odds(body)
            self.assertEqual(reply.call_args.args[0], 429)
        finally:
            self.server._REPLAY_SLOT.release()

    def test_odds_bad_input_never_runs(self):
        base = {k: v for k, v in self.BODY.items() if k != "tags"}
        job = dict(tags=["1girl"], rounds=1, chains=1)
        bad = [dict(base), *(dict(base, runs=x) for x in (None, [], {}, [1], [job] * 13)), dict(base, runs=[job], rating="x"), dict(base, runs=[job], seed=-1)]
        bad += [dict(base, runs=[dict(job, **{k: v})]) for k, v in (
            ("tags", []), ("tags", "1girl"), ("tags", [""]), ("rounds", 0), ("rounds", 32), ("rounds", True), ("chains", 0), ("chains", 4001), ("chains", "2"), ("from", -1), ("avoid", 1))]
        bad += [dict(base, runs=[dict(job, rounds=31, chains=130)])]
        for body in bad:
            with self.subTest(body=str(body)[:140]):
                self.assertEqual(self.odds(body), (400, {"ok": False, "error": "invalid_input"}))
                self.assertEqual(self.workers, [])

    def test_failures_release_the_slot(self):
        body = dict(self.BODY, series=True, history72=[], history73=[])
        self.assertEqual(self.post(body, 1, b"", b"[record] no_model_input")[:2], (422, {"ok": False, "error": "no_model_input"}))
        self.assertEqual(self.post(body, 1, b"", b"boom")[:2], (500, {"ok": False, "error": "replay_failed"}))
        self.assertEqual(self.post(body, 0, b"not json")[:2], (500, {"ok": False, "error": "replay_failed"}))
        with self.server._REPLAY_SLOT:
            status, reply, run = self.post(body)
        self.assertEqual((status, reply), (429, {"ok": False, "error": "busy"}))
        run.assert_not_called()
        self.assertEqual(self.post(body)[0], 200)


if __name__ == "__main__":
    unittest.main()
