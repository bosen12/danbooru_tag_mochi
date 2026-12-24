"""Offline checks for the learning page: single hand and the V7.1/V7.2 series. No web server or image generation."""
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ["OPENBLAS_NUM_THREADS"] = "1"  # 載入 numpy 之前設，跟子程序同一種算法

import scene_plan  # noqa: E402
import tag_completer  # noqa: E402


class ReplayTest(unittest.TestCase):
    def record(self, tags, rating="general", mode="balanced", heat="tease", seed=1234, **extra):
        result = subprocess.run(
            [sys.executable, "-B", str(ROOT / "scripts" / "fill_replay.py")],
            cwd=ROOT, input=json.dumps(dict(tags=tags, seed=seed, rating=rating, mode=mode, heat=heat, **extra)).encode(),
            env={**os.environ, "OPENBLAS_NUM_THREADS": "1"}, capture_output=True, timeout=60,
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


    def test_no_limit_with_a_picked_rating(self):
        for picked, row in (("general", 5), ("sensitive", 6), ("explicit", 3)):
            with self.subTest(picked=picked):
                data = self.record(["1girl", "rain", "night"], "free", heat="mixed", picked_rating=picked)
                self.assertEqual((data["meta"]["args"]["picked_rating"], data["math"]["cond"]["rating"]), (picked, row))


class SeriesTest(unittest.TestCase):
    """連抽對照：重播的結果要跟直接呼叫正式的 complete() 一樣。"""

    CAST = ["1girl", "mature female"]

    def series(self, tags, h71, h72, rating="general", heat="tease", mode="balanced", seed=1234):
        body = dict(tags=tags, seed=seed, rating=rating, mode=mode, heat=heat, exclude=[], series=True, history71=h71, history72=h72)
        result = subprocess.run(
            [sys.executable, "-B", str(ROOT / "scripts" / "replay_series.py")],
            cwd=ROOT, input=json.dumps(body).encode(),
            env={**os.environ, "OPENBLAS_NUM_THREADS": "1"}, capture_output=True, timeout=60,
        )
        self.assertEqual(result.returncode, 0, result.stderr.decode(errors="replace"))
        data = json.loads(result.stdout)
        self.assertEqual(set(data), {"seed", "v71", "v72", "profile"})
        self.assertEqual(data["seed"], seed)
        for side in ("v71", "v72"):
            self.assertEqual(set(data[side]), {"cards", "changes", "active"})
        return data

    def direct(self, config, tags, history, rating="general", heat="tease", mode="balanced", seed=1234):
        """正式程式直接補一手。回 (牌, 頻率扣分的底數)。"""
        over = {}

        def spy(hands, names, by_tag, due):
            out = real(hands, names, by_tag, due)
            over.update((t, float(x)) for t, x in zip(names, out) if x)
            return out

        real = scene_plan.overused
        with patch.object(scene_plan, "overused", spy):
            res = tag_completer.complete(
                list(tags), limit=19, chain=True, reroll=True, temperature=1.18, rating=rating, heat=heat, mode=mode, seed=seed,
                exclude=[], plan=config, scene_history=history or None, avoid=list(dict.fromkeys(t for b in history for t in b))[:57],
            )
        self.assertTrue(res["available"])
        return [{"tag": i["tag"], "zh": i["zh"] or i["tag"]} for i in res["items"]], over

    def check_scores(self, side, history, rating, over, weight):
        """每一列扣分都照公式重算一次。"""
        by_tag, norm = tag_completer._load_lex_meta()["by_tag"], tag_completer._norm
        turn = scene_plan.Config().turns[rating]
        hands = [[norm(t) for t in b] for b in history]
        memory = scene_plan.LookMemory(hands, [], by_tag, turn)
        raw = {t for b in history for t in b}

        def worn(name, tag, most):
            """同一種畫面最近一次在幾批前，就照那一批的衰減扣。"""
            kind = name(tag)
            age = next((n for n, b in enumerate(hands) if kind and kind in map(name, b)), None)
            return 0.0 if age is None else most * scene_plan.fade(age, turn)

        steps = [c["step"] for c in side["changes"]]
        self.assertEqual(steps, sorted(steps))
        for row in side["changes"]:
            with self.subTest(rating=rating, rounds=len(history), row=row):
                self.assertEqual(set(row), {"step", "tag", "zh", "before", "after", "penalty", "detail", "reason"})
                self.assertTrue(1 <= row["step"] <= len(side["cards"]))
                tag = norm(row["tag"])
                self.assertEqual(row["zh"], by_tag[tag]["zh"] or by_tag[tag]["tag"])
                self.assertGreater(row["penalty"] + row["detail"], 0)
                self.assertAlmostEqual(row["before"] - row["penalty"] - row["detail"], row["after"], delta=0.001)
                # 手上已有同一種的那一項不扣；模型認為這個主題該有的牌減半。
                family, frame = worn(memory.name, tag, turn.strength), worn(memory.frame, tag, turn.frame)
                allowed = [half * (a * family + b * frame) for half in (1.0, 0.5) for a in (0, 1) for b in (0, 1)]
                self.assertLess(min(abs(row["penalty"] - x) for x in allowed), 0.001, allowed)
                self.assertAlmostEqual(row["detail"], weight * over.get(tag, 0.0), delta=0.001)
                # 有扣分就說得出是歷史裡的哪一張：同一種畫面，或同一張牌。
                self.assertIn(row["reason"], raw)
                why = norm(row["reason"])
                self.assertTrue(why == tag or any(name(tag) and name(why) == name(tag) for name in (memory.name, memory.frame)))

    def test_no_history(self):
        for rating, heat in zip(("general", "sensitive", "explicit", "free"), ("tease", "flash", "sex", "mixed")):
            with self.subTest(rating=rating):
                data = self.series(self.CAST, [], [], rating, heat)
                self.assertEqual(data["v71"], data["v72"])
                self.assertEqual((data["v72"]["changes"], data["v72"]["active"]), ([], False))
                self.assertEqual(len(data["v72"]["cards"]), 19)
                for config in (scene_plan.Config(turns={}), scene_plan.Config()):
                    self.assertEqual(data["v72"]["cards"], self.direct(config, self.CAST, [], rating, heat)[0])
                turn, profile = scene_plan.Config().turns[rating], data["profile"]
                self.assertEqual((profile["strength"], profile["hold"], profile["soft"], profile["protected"]), (turn.strength, turn.hold, turn.soft, False))
                self.assertEqual(profile["curve"], [round(scene_plan.fade(n, turn), 4) for n in range(30)])
                self.assertTrue(all(0 <= x <= 1 for x in profile["curve"]))

    def test_rounds(self):
        """各帶自己的歷史連抽。第五輪時歷史有 76 張，用得到 57 張的避重上限。"""
        for tags, rating, heat, weight, rounds in (
            (self.CAST, "general", "tease", 6.0, 5),
            ([*self.CAST, "library"], "sensitive", "flash", scene_plan.Config().detail_repeat["sensitive", False][0], 3),
        ):
            h71, h72, rows = [], [], []
            for n in range(rounds):
                opts = dict(rating=rating, heat=heat, seed=1234 + n)
                with self.subTest(rating=rating, round=n + 1):
                    data = self.series(tags, h71, h72, **opts)
                    old, new = data["v71"], data["v72"]
                    self.assertEqual(old["cards"], self.direct(scene_plan.Config(turns={}), tags, h71, **opts)[0])
                    cards, over = self.direct(scene_plan.Config(), tags, h72, **opts)
                    self.assertEqual(new["cards"], cards)
                    self.assertEqual((old["changes"], old["active"]), ([], False))
                    self.assertEqual(new["active"], n > 0)
                    self.assertFalse(data["profile"]["protected"])
                    self.check_scores(new, h72, rating, over, weight)
                    rows += new["changes"]
                h71 = [[c["tag"] for c in old["cards"]], *h71][:30]
                h72 = [[c["tag"] for c in new["cards"]], *h72][:30]
            # 兩種扣分都真的出現過，上面的算式才算驗到。指定地點後能撞的畫面不多，那一組只要求頻率扣分。
            self.assertTrue(any(r["detail"] for r in rows), rating)
            if rating == "general":
                self.assertTrue(any(r["penalty"] for r in rows), rating)

    def test_histories_stay_apart(self):
        """兩版的記憶互不影響：換掉一邊的歷史，另一邊一張都不變。"""
        first = [[c["tag"] for c in self.series(self.CAST, [], [])["v72"]["cards"]]]
        other = [["beach", "reading"], ["bathroom"]]
        base = self.series(self.CAST, first, first)
        left, right = self.series(self.CAST, other, first), self.series(self.CAST, first, other)
        self.assertEqual(left["v72"], base["v72"])
        self.assertEqual(right["v71"], base["v71"])
        self.assertNotEqual(left["v71"]["cards"], base["v71"]["cards"])
        self.assertNotEqual(right["v72"]["cards"], base["v72"]["cards"])

    def test_named_scene_is_protected(self):
        """全年齡指定了地點：V7.2 不避重，跟 V7.1 同一手。"""
        history = [["beach", "reading"], ["bathroom", "bathing"]]
        data = self.series([*self.CAST, "library"], history, history)
        self.assertTrue(data["profile"]["protected"])
        self.assertEqual(data["v71"], data["v72"])
        self.assertEqual((data["v72"]["changes"], data["v72"]["active"]), ([], False))
        self.assertEqual(data["v72"]["cards"], self.direct(scene_plan.Config(turns={}), [*self.CAST, "library"], history)[0])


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
        past = dict(history71=[["beach"], []], history72=[["reading", "sky"]])
        for extra, script, sent in (
            ({}, "fill_replay.py", {}),
            (dict(past, series=False), "fill_replay.py", {}),
            (dict(past, series=True, script="../server.py"), "replay_series.py", past),
            (dict(series=True, history71=[], history72=[]), "replay_series.py", dict(history71=[], history72=[])),
            (dict(series=True, history71=[["x" * 512] * 19] * 30, history72=[]), "replay_series.py", dict(history71=[["x" * 512] * 19] * 30, history72=[])),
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

    def test_bad_series_never_runs(self):
        good = dict(series=True, history71=[], history72=[])
        bad = [dict(good, series=x) for x in (1, 0, "true", None, [])]
        bad += [dict(series=True), dict(series=True, history71=[]), dict(series=True, history72=[])]
        for key in ("history71", "history72"):
            bad += [dict(good, **{key: x}) for x in (
                None, {}, "beach", ["beach"], [None], [{}], [[1]], [[None]], [[""]], [["x" * 513]], [["sky"] * 20], [["sky"]] * 31)]
        for extra in bad:
            with self.subTest(extra=str(extra)[:120]):
                status, reply, run = self.post({**self.BODY, **extra})
                self.assertEqual((status, reply), (400, {"ok": False, "error": "invalid_input"}))
                run.assert_not_called()

    def test_failures_release_the_slot(self):
        body = dict(self.BODY, series=True, history71=[], history72=[])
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
