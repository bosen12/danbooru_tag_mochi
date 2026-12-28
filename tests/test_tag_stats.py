"""真實比例（scripts/tag_stats.py、/api/complete/ratios）：小的假資料集跟暴力算逐張比；有真資料集和索引時再抽三組比。
下載：小的假包放在這台電腦上的假伺服器，測斷線、壞檔、停止、空間不夠、重開後接續、刪除。不連外面、不生圖。"""
import contextlib
import gc
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

import numpy as np  # noqa: E402
import hardban  # noqa: E402
import pack_tag_stats  # noqa: E402
import setup_tasks  # noqa: E402
import tag_stats  # noqa: E402

fetch = setup_tasks.ratio_pack

RATING_OF = {"general": (0,), "sensitive": (1,), "questionable": (2,), "explicit": (3,), "free": (-1, 0, 1, 2, 3)}
BANNED = sorted(hardban.load_hard_ban())[0]
ROLE = "banned test role"

# 資料集的標籤（vocab.tsv 的寫法）
VOCAB = ["1girl", "solo", "smile", "long_hair", "see-through_clothes", "china_dress", "black_shoes", "black_boots", "rain",
         "bikini", "nude", BANNED.replace(" ", "_"), ROLE.replace(" ", "_"), "not_a_card", "never_used", *[f"extra_{i}" for i in range(20)]]
# 詞庫的牌 → 資料集裡哪幾個標籤算有它（暴力算用）
CARDS = {
    "1girl": ["1girl"], "solo": ["solo"], "smile": ["smile"], "long hair": ["long_hair"], "rain": ["rain"],
    "see-through": ["see-through_clothes"], "see-through clothes": ["see-through_clothes"],  # 舊名、現名兩張牌同一個標籤
    "qipao": ["china_dress"],  # 資料集用舊名
    "black footwear": ["black_shoes", "black_boots"], "black boots": ["black_boots"],  # 合併的牌
    "bikini": ["bikini"], "nude": ["nude"], BANNED: [BANNED.replace(" ", "_")], ROLE: [ROLE.replace(" ", "_")],
    "never used": ["never_used"], "Missing Card": [], **{f"extra {i}": [f"extra_{i}"] for i in range(20)},
}
HEAT = {"bikini": ["flash", "sex"], "nude": ["sex"]}
LEVEL = {"general": 0, "sensitive": 1, "questionable": 1, "explicit": 2, "free": 2}


def make_dataset(cache: Path, lexicon: Path, n=3000, seed=5):
    """隨機的假資料集。回每張圖的標籤集合和分級。"""
    rng = np.random.default_rng(seed)
    chance = np.array([.7, .55, .4, .4, .1, .05, .06, .06, .02, .1, .1, .03, .03, .2, 0, *[.03] * 20])
    has = rng.random((n, len(VOCAB))) < chance
    has[n // 2] = False  # 一張完全沒有標籤的圖
    rating = rng.choice([-1, 0, 1, 2, 3], n, p=[.05, .35, .3, .15, .15]).astype(np.int8)
    fav_count = rng.integers(0, 300, n, dtype=np.int32)
    data = cache / "hf" / "data"
    data.mkdir(parents=True)
    np.save(data / "image_ids.npy", np.arange(1, n + 1, dtype=np.uint32))
    np.save(data / "offsets.npy", np.concatenate(([0], np.cumsum(has.sum(axis=1)))).astype(np.uint32))
    np.save(data / "tag_ids.npy", np.concatenate([rng.permutation(np.flatnonzero(r)) for r in has]).astype(np.uint32))
    np.savez_compressed(data / "post_meta.npz", rating=rating, fav_count=fav_count)
    rows = [f"{i}\t{t}\tgeneral\t{int(has[:, i].sum())}" for i, t in enumerate(VOCAB)]
    (data / "vocab.tsv").write_text("\n".join(["tag_id\ttag\tcategory\tcount", *rows]) + "\n", encoding="utf-8")
    (cache / "aliases.json").write_text(json.dumps({
        "see-through": "see-through_clothes", "china_dress": "qipao", "old_role_name": ROLE.replace(" ", "_"), "odd_old_name": "nobody_uses_this"}), encoding="utf-8")
    (cache / "dataset_report.json").write_text(json.dumps({"merged": {"black footwear": {"from": ["black_shoes", "black_boots"]}}}), encoding="utf-8")
    lexicon.write_text(json.dumps({"characterBan": [ROLE], "tags": [
        dict(tag=t, section="env", group="x", heat=HEAT.get(t, ["tease", "flash", "sex"]), zh="") for t in CARDS]}), encoding="utf-8")
    return has, rating


def brute(has, rating, hand, level):
    """一張圖一張圖看。回 (steps, 分級總張數, {牌: (張數, 單獨張數)})。"""
    def having(card):
        return has[:, [VOCAB.index(v) for v in CARDS[card]]].any(axis=1)

    scope = np.isin(rating, RATING_OF[level])
    steps, now = [], scope
    for card in hand:
        now = now & having(card)
        steps.append(int(now.sum()))
    used = {tuple(CARDS[c]) for c in hand}
    cards = {c: (int((now & having(c)).sum()), int((scope & having(c)).sum())) for c, v in CARDS.items() if v and tuple(v) not in used}
    return steps, int(scope.sum()), {c: v for c, v in cards.items() if v[0]}


HANDS = [["1girl"], ["1girl", "solo"], ["smile", "1girl"], ["rain"], ["1girl", "rain", "long hair"], ["see-through"], ["see-through clothes", "solo"],
         ["qipao"], ["black footwear"], ["black boots", "1girl"], ["never used"], ["extra 3", "extra 4", "extra 5", "extra 6"], ["1girl", "solo", "smile", "long hair"]]


def let_go(stats):
    """放開 mmap：Windows 上還開著就刪不掉暫存資料夾。"""
    stats.index = None
    gc.collect()


class CountTest(unittest.TestCase):
    """直接在這個行程建索引。塊、bitmap 標籤數改小，才走得到每一條路（整塊、過半、少見的標籤、最後不滿的一塊）。"""

    def check(self, n=3000, **sizes):
        with tempfile.TemporaryDirectory() as tmp, patch.multiple(tag_stats, **sizes):
            cache, lexicon = Path(tmp) / "cache", Path(tmp) / "lexicon.json"
            has, rating = make_dataset(cache, lexicon, n)
            self.assertEqual(tag_stats.build(cache, lexicon), 0)
            stats = tag_stats.Stats(cache)
            for level in RATING_OF:
                for hand in HANDS:
                    with self.subTest(level=level, hand=hand, sizes=sizes):
                        got = stats.query(hand, level, lexicon)
                        steps, base, cards = brute(has, rating, hand, level)
                        self.assertEqual((got["steps"], got["images"], got["base"], got["hand"]), (steps, steps[-1], base, hand))
                        self.assertEqual({c[0]: tuple(c[1:]) for c in got["cards"]}, cards)
                        self.assertEqual([c[1] for c in got["cards"]], sorted((c[1] for c in got["cards"]), reverse=True))
            let_go(stats)

    def test_matches_brute_force(self):
        self.check(BLOCK=256, WORDS=4, DENSE=5, LEAD=3)
        self.check(BLOCK=64, WORDS=1, DENSE=2, LEAD=2)
        self.check(BLOCK=256, WORDS=4, DENSE=100, LEAD=10)  # 每個標籤都存 bitmap
        self.check(n=256, BLOCK=256, WORDS=4, DENSE=3, LEAD=1)
        self.check(LEAD=tag_stats.LEAD)  # 真的在用的大小

    def test_old_numpy_counts_the_same(self):
        """NumPy 1.x 沒有 bitwise_count：改用查表。"""
        if hasattr(np, "bitwise_count"):
            real = np.bitwise_count
            del np.bitwise_count
            self.addCleanup(setattr, np, "bitwise_count", real)
        self.check(BLOCK=256, WORDS=4, DENSE=5, LEAD=3)


class IndexFilesTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cache, self.lexicon = Path(tmp.name) / "cache", Path(tmp.name) / "lexicon.json"
        make_dataset(self.cache, self.lexicon, 500)
        self.root = self.cache / "ratio_index"
        self.stats = tag_stats.Stats(self.cache)
        self.addCleanup(let_go, self.stats)

    def folders(self):
        return sorted(p.name for p in self.root.iterdir() if p.is_dir())

    def test_interrupted_build_leaves_nothing_usable(self):
        """寫到一半被關掉：沒有正式名字的索引，下次會清掉殘骸重建。"""
        code = ("import sys, os; sys.path[:0] = ['scripts']; import tag_stats as t; from pathlib import Path\n"
                "def stop(done):\n    os._exit(9) if done > 0.5 else None\n"
                "real = t.write_index\n"
                "t.write_index = lambda np, tmp, files, cards, tell: real(np, tmp, files, cards, stop)\n"
                "t.build(Path(sys.argv[1]), Path(sys.argv[2]))")
        out = subprocess.run([sys.executable, "-B", "-c", code, str(self.cache), str(self.lexicon)], cwd=ROOT, capture_output=True, timeout=60)
        self.assertEqual(out.returncode, 9, out.stderr.decode(errors="replace"))
        self.assertTrue(self.folders() and all(n.startswith("tmp-") for n in self.folders()))
        with patch.object(tag_stats.subprocess, "Popen"):
            self.assertEqual(self.stats.query(["1girl"], "free", self.lexicon)["reason"], "building")
        self.assertEqual(tag_stats.build(self.cache, self.lexicon), 0)
        self.assertEqual([n.startswith("tmp-") for n in self.folders()], [False])
        self.stats.proc = None
        self.assertTrue(self.stats.query(["1girl"], "free", self.lexicon)["available"])

    def test_short_file_is_not_used(self):
        tag_stats.build(self.cache, self.lexicon)
        with next(self.root.glob("*/fwd.npy")).open("r+b") as fh:
            fh.truncate(100)
        with patch.object(tag_stats.subprocess, "Popen"):
            self.assertEqual(self.stats.query(["1girl"], "free", self.lexicon)["reason"], "building")

    def test_changes_rebuild(self):
        """詞庫多一張牌、資料換了：舊索引不再用；只改中文不用重建。"""
        tag_stats.build(self.cache, self.lexicon)
        self.assertTrue(self.stats.query(["1girl"], "free", self.lexicon)["available"])
        raw = json.loads(self.lexicon.read_text(encoding="utf-8"))
        raw["tags"][0]["zh"] = "一個女生"
        self.lexicon.write_text(json.dumps(raw), encoding="utf-8")
        self.assertTrue(self.stats.query(["1girl"], "free", self.lexicon)["available"])
        raw["tags"].append(dict(tag="not a card", section="env", group="x", heat=["tease"], zh=""))
        self.lexicon.write_text(json.dumps(raw), encoding="utf-8")
        with patch.object(tag_stats.subprocess, "Popen"):
            self.assertEqual(self.stats.query(["1girl"], "free", self.lexicon)["reason"], "building")
        tag_stats.build(self.cache, self.lexicon)
        self.assertEqual(len(self.folders()), 1, "the old index is gone")
        self.stats.proc = None
        self.assertIn("not a card", [c[0] for c in self.stats.query(["1girl"], "free", self.lexicon)["cards"]])
        self.stats.index = None
        os.utime(self.cache / "hf" / "data" / "tag_ids.npy", (1, 1))
        with patch.object(tag_stats.subprocess, "Popen"):
            self.assertEqual(self.stats.query(["1girl"], "free", self.lexicon)["reason"], "building")

    def test_two_builders(self):
        import file_lock
        self.root.mkdir()
        with file_lock.locked(self.root / "build"):
            self.assertEqual(tag_stats.build(self.cache, self.lexicon), tag_stats.EXIT_LOCKED)

    def test_results_are_remembered_with_a_limit(self):
        tag_stats.build(self.cache, self.lexicon)
        self.stats.ready(self.lexicon)
        with patch.object(tag_stats, "KEEP_RESULTS", 3), patch.object(self.stats.index, "count", wraps=self.stats.index.count) as count:
            for _ in range(2):
                self.stats.query(["1girl", "rain"], "free", self.lexicon)
            self.assertEqual(count.call_count, 1)
            for i in range(6):
                self.stats.query([f"extra {i}"], "free", self.lexicon)
            self.assertEqual(len(self.stats._seen), 3)

    def test_same_question_at_once_is_counted_once(self):
        tag_stats.build(self.cache, self.lexicon)
        self.stats.ready(self.lexicon)
        real, got = self.stats.index.count, []

        def slow(*a):
            time.sleep(0.2)
            return real(*a)

        with patch.object(self.stats.index, "count", side_effect=slow) as count:
            threads = [threading.Thread(target=lambda: got.append(self.stats.query(["rain"], "free", self.lexicon)["images"])) for _ in range(6)]
            [t.start() for t in threads]
            [t.join() for t in threads]
        self.assertEqual((count.call_count, len(got), len(set(got))), (1, 6, 1))


class EndpointTest(unittest.TestCase):
    """/api/complete/ratios：真的經過伺服器的檢查；資料集是假的，索引由伺服器自己開的子行程建。"""

    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.tmp = Path(tmp.name)
        env = patch.dict(os.environ, {
            "APP_CONFIG": str(cls.tmp / "config.json"), "APP_SETTINGS": str(cls.tmp / "settings.json"),
            "COMFY_API": "http://127.0.0.1:1", "CARD_USAGE_PATH": str(cls.tmp / "card_usage.json"),
            "GEN_LOG_PATH": str(cls.tmp / "gen_log.jsonl"), "WORKFLOW_DATA_DIR": str(cls.tmp / "workflows"),
            "RECIPE_DATA_DIR": str(cls.tmp / "recipes"), "NO_SETUP": "1",
        })
        env.start()
        cls.addClassCleanup(env.stop)
        import server
        cls.server = server
        cls.cache, lexicon = cls.tmp / "cache", cls.tmp / "lexicon.json"
        cls.has, cls.rating = make_dataset(cls.cache, lexicon)
        cls.stats = server.tag_stats.Stats(cls.cache)
        cls.addClassCleanup(let_go, cls.stats)
        for name, value in (("_TAG_STATS", cls.stats), ("_lexicon_file", lambda: lexicon)):
            p = patch.object(server, name, value)
            p.start()
            cls.addClassCleanup(p.stop)
        cls.first = cls.post(dict(tags=["1girl"], rating="free"))
        cls.waited = [cls.first]
        until = time.monotonic() + 60
        while not cls.waited[-1][1].get("available") and time.monotonic() < until:
            time.sleep(0.1)
            cls.waited.append(cls.post(dict(tags=["1girl"], rating="free")))

    @classmethod
    def post(cls, body, addr="127.0.0.1", **headers):
        raw = json.dumps(body).encode()
        handler = cls.server.Handler.__new__(cls.server.Handler)
        handler.path, handler.command, handler.client_address = "/api/complete/ratios", "POST", (addr, 0)
        handler.headers = {"Content-Length": str(len(raw)), "Content-Type": "application/json", **headers}
        handler.rfile = io.BytesIO(raw)
        with patch.object(handler, "_json") as reply:
            handler.do_POST()
        reply.assert_called_once()
        json.dumps(reply.call_args.args[1])  # 回得出去：沒有 NumPy 的數字混在裡面
        return reply.call_args.args

    def test_builds_in_the_background_then_answers(self):
        self.assertEqual((self.first[0], self.first[1]["ok"], self.first[1]["available"], self.first[1]["reason"]), (200, True, False, "building"))
        for status, reply in self.waited[:-1]:
            self.assertEqual((status, reply["reason"]), (200, "building"))
            self.assertTrue(0 <= reply["progress"] <= 1)
        status, reply = self.waited[-1]
        self.assertEqual((status, reply["available"]), (200, True))
        self.assertEqual(set(reply), {"ok", "available", "images", "steps", "base", "hand", "cards", "same", "unknown", "blocked", "mergedQE", "hasPop", "popThresholds"})
        self.assertFalse(reply["mergedQE"])
        self.assertTrue(reply["hasPop"])

    def test_counts_and_ratings(self):
        """數字跟暴力算一樣；分級不合的牌不給（跟 AI補牌同一套），手牌自己照算。"""
        for level in RATING_OF:
            for hand in (["1girl", "smile"], ["nude"], ["qipao", "1girl"], ["black footwear"]):
                with self.subTest(level=level, hand=hand):
                    status, got = self.post(dict(tags=hand, rating=level))
                    steps, base, cards = brute(self.has, self.rating, hand, level)
                    want = {c: v for c, v in cards.items() if c not in (BANNED, ROLE) and {"bikini": 1, "nude": 2}.get(c, 0) <= LEVEL[level]}
                    self.assertEqual((status, got["steps"], got["images"], got["base"]), (200, steps, steps[-1], base))
                    self.assertEqual({c[0]: tuple(c[1:]) for c in got["cards"]}, want)

    def test_multi_select_ratings(self):
        """分級複選：總張數與各牌張數等於個別分級之和，亂填擋 400。"""
        g = self.post(dict(tags=["1girl", "smile"], rating="general", ratings=["general"]))[1]
        s = self.post(dict(tags=["1girl", "smile"], rating="general", ratings=["sensitive"]))[1]
        e = self.post(dict(tags=["1girl", "smile"], rating="general", ratings=["explicit"]))[1]
        gs = self.post(dict(tags=["1girl", "smile"], rating="general", ratings=["general", "sensitive"]))[1]
        ge = self.post(dict(tags=["1girl", "smile"], rating="general", ratings=["general", "explicit"]))[1]
        self.assertEqual((gs["base"], gs["images"]), (g["base"] + s["base"], g["images"] + s["images"]))
        self.assertEqual((ge["base"], ge["images"]), (g["base"] + e["base"], g["images"] + e["images"]))
        self.assertEqual(self.post(dict(tags=["1girl"], rating="general", ratings=[]))[0], 400)
        self.assertEqual(self.post(dict(tags=["1girl"], rating="general", ratings=["nope"]))[0], 400)

    def test_popularity_tiers(self):
        """人氣篩選（hot 前 20%、top 前 3%）：樣本遞減且合乎範圍，亂填擋 400。"""
        all_r = self.post(dict(tags=["1girl", "smile"], rating="free", quality="all"))[1]
        hot_r = self.post(dict(tags=["1girl", "smile"], rating="free", quality="hot"))[1]
        top_r = self.post(dict(tags=["1girl", "smile"], rating="free", quality="top"))[1]
        self.assertGreaterEqual(all_r["base"], hot_r["base"])
        self.assertGreaterEqual(hot_r["base"], top_r["base"])
        self.assertGreater(top_r["base"], 0)
        self.assertGreaterEqual(all_r["images"], hot_r["images"])
        self.assertGreaterEqual(hot_r["images"], top_r["images"])
        self.assertEqual(self.post(dict(tags=["1girl"], rating="free", quality="bad"))[0], 400)

    def test_two_cards_for_one_tag(self):
        """兩張牌同一個標籤：都列、數字一樣、same 說是同一個；手牌有其中一張，另一張不會變成 100% 的推薦。"""
        got = self.post(dict(tags=["1girl"], rating="free"))[1]
        rows = {c[0]: c[1:] for c in got["cards"]}
        self.assertEqual(rows["see-through"], rows["see-through clothes"])
        self.assertEqual(got["same"], {"see-through clothes": "see-through"})
        got = self.post(dict(tags=["see-through clothes"], rating="free"))[1]
        self.assertNotIn("see-through", [c[0] for c in got["cards"]])

    def test_unknown_blocked_and_spelling(self):
        plain = self.post(dict(tags=["1girl", "smile"], rating="free"))[1]
        got = self.post(dict(tags=["1girl", "missing_card", "some odd words", BANNED, ROLE.upper(), " Smile ", "1GIRL"], rating="free"))[1]
        self.assertEqual((got["unknown"], got["blocked"], got["hand"]), (["Missing Card", "some odd words"], 2, ["1girl", "smile"]))
        self.assertEqual((got["steps"], got["cards"]), (plain["steps"], plain["cards"]))
        for level in RATING_OF:
            text = json.dumps(self.post(dict(tags=["1girl", BANNED, ROLE], rating=level))[1])
            self.assertNotIn(json.dumps(BANNED), text)
            self.assertNotIn(ROLE, text)
        got = self.post(dict(tags=["1girl", f"({BANNED}:1.2)", f"sky, {ROLE}"], rating="free"))[1]
        self.assertEqual((got["unknown"], got["blocked"], got["hand"]), ([], 2, ["1girl"]))
        got = self.post(dict(tags=[BANNED, "nothing here"], rating="free"))[1]
        self.assertEqual((got["images"], got["steps"], got["cards"], got["unknown"], got["blocked"]), (0, [], [], ["nothing here"], 1))

    def test_bad_input(self):
        good = dict(tags=["1girl"], rating="free")
        bad = [{}, dict(tags=["1girl"]), dict(rating="free")]
        bad += [dict(good, tags=x) for x in (None, [], "1girl", {}, [1], [None], [""], ["x" * 513], ["x"] * 41)]
        bad += [dict(good, rating=x) for x in (None, "", "x", "FREE", 0, ["free"], {})]
        with patch.object(self.stats, "query") as query:
            for body in bad:
                with self.subTest(body=str(body)[:80]):
                    self.assertEqual(self.post(body), (400, {"ok": False, "error": "invalid_input"}))
            query.assert_not_called()
        self.assertEqual(self.post(dict(good, tags=["1girl"] * 40))[0], 200)

    def test_same_checks_as_other_routes(self):
        body = dict(tags=["1girl"], rating="free")
        with patch.object(self.stats, "query") as query:
            self.assertEqual(self.post(body, addr="8.8.8.8")[0], 403)
            self.assertEqual(self.post(body, Host="127.0.0.1:8787", Origin="http://evil.example")[0], 403)
            self.assertNotEqual(self.post(body, **{"Content-Type": "text/plain"})[0], 200)
            query.assert_not_called()

    def test_no_dataset_no_numpy_no_module(self):
        body = dict(tags=["1girl"], rating="free")
        empty = self.server.tag_stats.Stats(self.tmp / "nothing", self.tmp / "no packs")
        off = lambda reason, **more: (200, {"ok": True, "available": False, "reason": reason, **more})  # noqa: E731
        with patch.dict(sys.modules, {"numpy": None}):
            with patch.object(self.server, "_TAG_STATS", empty), patch.object(tag_stats, "CACHE", self.tmp / "nothing"), \
                    patch.object(fetch, "HOME", self.tmp / "no packs"):
                got = self.post(body)
                self.assertEqual(got, off("no_dataset", download=got[1]["download"]))
                self.assertEqual((got[1]["download"]["state"], got[1]["download"]["bytes"]), ("none", fetch.PACK["bytes"]))
            self.assertEqual(self.post(body), off("numpy_failed"))
            with patch.object(self.server.setup_tasks, "numpy_coming", return_value=True):
                self.assertEqual(self.post(body), off("numpy"))
        self.assertFalse((self.tmp / "nothing").exists() or (self.tmp / "no packs").exists())

    def test_server_starts_without_numpy(self):
        code = "import sys; sys.modules['numpy'] = None; sys.path[:0] = ['.']; import server; print(server._TAG_STATS is not None)"
        out = subprocess.run([sys.executable, "-B", "-c", code], cwd=ROOT, capture_output=True, text=True, timeout=60)
        self.assertEqual(out.stdout.split()[-1:], ["True"], out.stderr)

    def test_busy(self):
        with patch.object(self.stats, "_queue", threading.BoundedSemaphore(1)) as queue:
            queue.acquire()
            self.stats._seen.clear()
            self.assertEqual(self.post(dict(tags=["rain", "smile"], rating="free")), (429, {"ok": False, "error": "busy"}))

    def test_failed_build_is_not_retried_every_time(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp)
            make_dataset(cache, cache / "lexicon.json", 50)
            np.savez(cache / "hf" / "data" / "post_meta.npz", rating=np.zeros(3, dtype=np.int8))  # 張數對不上：建不起來
            with patch.object(self.server, "_TAG_STATS", self.server.tag_stats.Stats(cache)) as stats, patch("builtins.print"):
                body, seen = dict(tags=["1girl"], rating="free"), []
                until = time.monotonic() + 60
                while time.monotonic() < until and (not seen or seen[-1] == "building"):
                    seen.append(self.post(body)[1]["reason"])
                    time.sleep(0.05)
                self.assertEqual((seen[0], seen[-1]), ("building", "build_failed"))
                self.assertEqual(self.post(body)[1]["reason"], "build_failed")
                self.assertIsNone(stats.proc)


class Shelf(BaseHTTPRequestHandler):
    """假的下載伺服器。srv.play 決定怎麼搗蛋：cut 每次回應最多給幾個位元組就斷、bad 這幾段第一次給壞的、gone 404、down 直接斷、quota 總共給這麼多就斷線、nap 每 2 KB 停多久。"""

    def do_GET(self):  # noqa: N802
        srv, play = self.server, self.server.play
        srv.asked.append((self.path, self.headers.get("Range")))
        if play.get("down") or play.get("quota", 1e9) < srv.sent:
            return self.connection.close()
        path = srv.folder / self.path.lstrip("/")
        if play.get("gone") or not path.is_file():
            return self.send_error(404)
        raw, start = path.read_bytes(), 0
        if self.headers.get("Range"):
            a, b = self.headers["Range"].removeprefix("bytes=").split("-")
            start, raw = int(a), raw[int(a):int(b) + 1]
            self.send_response(206)
        else:
            self.send_response(200)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        if path.suffix == ".bin" and len(raw) > 1 and play.get("bad"):
            play["bad"] -= 1
            raw = bytes([raw[0] ^ 255]) + raw[1:]
        if path.suffix == ".bin" and play.get("cut"):
            raw = raw[:play["cut"]]
        with contextlib.suppress(OSError):
            for i in range(0, len(raw), 2048):
                if play.get("quota", 1e9) < srv.sent:
                    break
                self.wfile.write(raw[i:i + 2048])
                srv.sent += len(raw[i:i + 2048])
                time.sleep(play.get("nap", 0))

    def log_message(self, *_):
        pass


class DownloadTest(unittest.TestCase):
    """fetch_tag_stats.py、setup_tasks.ratios_*、/api/setup?id=ratios。每支測試自己的 ratio-pack 資料夾。"""

    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.tmp = Path(tmp.name)
        cls.cache, cls.lexicon = cls.tmp / "cache", cls.tmp / "lexicon.json"
        cls.has, cls.rating = make_dataset(cls.cache, cls.lexicon, 40000)  # 兩塊，第二塊不滿
        raw = json.loads(cls.lexicon.read_text(encoding="utf-8"))
        raw["tags"] = [t for t in raw["tags"] if t["tag"] != ROLE]  # 跟真的一樣：characterBan 的角色不是詞庫的牌
        cls.lexicon.write_text(json.dumps(raw), encoding="utf-8")
        cls.sizes = dict(DENSE=5, LEAD=3)
        with patch.multiple(tag_stats, **cls.sizes):
            tag_stats.build(cls.cache, cls.lexicon)
        cls.index = next(p for p in (cls.cache / "ratio_index").iterdir() if p.is_dir())
        cls.shelf = cls.tmp / "shelf"
        with patch.object(pack_tag_stats, "CHUNK", 16384):
            cls.pack = pack_tag_stats.pack(cls.index, cls.shelf, "v9", 2, say=lambda _m: None)
        pack_tag_stats.check(cls.index, cls.shelf, cls.pack, say=lambda _m: None)
        cls.info = json.loads((cls.shelf / cls.pack["info"]).read_text(encoding="utf-8"))
        (cls.tmp / "pack.json").write_text(json.dumps(cls.pack), encoding="utf-8")

    def setUp(self):
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), Shelf)
        self.srv.folder, self.srv.play, self.srv.asked, self.srv.sent = self.shelf, {}, [], 0
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.addCleanup(self.srv.server_close)
        self.addCleanup(self.srv.shutdown)
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name) / "ratio-pack"
        base = f"http://127.0.0.1:{self.srv.server_port}/"
        self.stats = tag_stats.Stats(self.tmp / "no dataset", self.home)
        self.addCleanup(let_go, self.stats)
        quick = SimpleNamespace(sleep=lambda _s: time.sleep(0.01), time=time.time)
        for p in (patch.multiple(fetch, HOME=self.home, BASE=base, OPEN=True, PACK=self.pack, WAIT=0.01),
                  patch.object(sys.modules[fetch._fetch_segment.__module__], "time", quick),
                  patch.object(tag_stats, "CACHE", self.tmp / "no dataset"),
                  patch.object(setup_tasks, "LOG", Path(tmp.name) / "setup.log"),
                  patch.object(setup_tasks, "ratios_release", self.stats.release),
                  patch.dict(os.environ, TAG_STATS_DIR=str(self.home), TAG_STATS_BASE=base, TAG_STATS_PACK=str(self.tmp / "pack.json"))):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(self.quiet)

    def quiet(self):
        if setup_tasks._ratios_on or fetch.running():
            setup_tasks.ratios_answer("stop")

    def run_here(self):
        """在這個行程跑一次下載。回 (退出碼, 每次寫的狀態)。"""
        notes, real = [], fetch.write_state
        with patch.object(fetch, "write_state", lambda **k: (notes.append(k), real(**k))), contextlib.redirect_stdout(io.StringIO()):
            return fetch.run(), notes

    def wait(self, until, seconds=30):
        end, seen = time.monotonic() + seconds, []
        while time.monotonic() < end:
            seen.append(setup_tasks.ratios_status())
            if until(seen[-1]):
                return seen
            time.sleep(0.05)
        self.fail(f"等不到：{seen[-1]}")

    def rises(self, seen):
        got = [s["progress"] for s in seen if "progress" in s]
        self.assertEqual(got, sorted(got))
        self.assertTrue(all(0 <= g <= 1 for g in got))

    def same_as_index(self):
        """裝好的跟原本的索引一個位元組都不差，查出來的數字跟暴力算一樣。"""
        for name in tag_stats.FILES:
            self.assertEqual((self.home / "v9" / name).read_bytes(), (self.index / name).read_bytes(), name)
        for level in RATING_OF:
            for hand in HANDS:
                got = self.stats.query(hand, level, self.lexicon)
                steps, base, cards = brute(self.has, self.rating, hand, level)
                self.assertEqual((got["steps"], got["base"]), (steps, base))
                cards.pop(ROLE, None)
                self.assertEqual({c[0]: tuple(c[1:]) for c in got["cards"]}, cards)

    def test_pack_says_where_it_came_from(self):
        self.assertEqual((self.info["source"]["dataset"], self.info["source"]["license"]), ("nyanko-devs/danbooru2026", "MIT"))
        self.assertIn("Permission is hereby granted, free of charge", self.info["license"])
        self.assertEqual({p["file"] for p in self.info["pieces"]}, {"meta.json", "base.npy", "blocks.npy", "bits.npy", "post.npy", "pop_bits.npy", "pop_base.npy", "LICENSE.txt"})
        self.assertGreater(len(self.info["pieces"]), 6)
        self.assertEqual(self.pack["bytes"], (self.shelf / "tag-stats-v9.bin").stat().st_size)

    def test_whole_download(self):
        self.assertEqual(self.stats.query(["1girl"], "free", self.lexicon)["reason"], "no_dataset")
        code, notes = self.run_here()
        self.assertEqual(code, 0)
        self.rises(notes)
        self.assertEqual(list(dict.fromkeys(n["stage"] for n in notes)), ["download", "verify", "unpack", "rebuild"])
        self.assertEqual(sorted(p.name for p in self.home.iterdir()), ["run.lock", "v9"])
        self.assertIn(b"MIT License", (self.home / "v9" / "LICENSE.txt").read_bytes())
        self.same_as_index()
        self.assertEqual((fetch.status()["state"], fetch.status()["can"]), ("installed", ["delete"]))
        asked = len(self.srv.asked)
        self.assertEqual((self.run_here()[0], len(self.srv.asked)), (0, asked), "裝好了就不再抓")

    def test_connection_keeps_dropping(self):
        self.srv.play["cut"] = 6000
        code, notes = self.run_here()
        self.assertEqual(code, 0)
        self.rises(notes)
        starts = {int(r.split("=")[1].split("-")[0]) for _p, r in self.srv.asked if r}
        self.assertGreater(len(starts), len(self.info["pieces"]), "從斷的地方接，不是整段重抓")
        self.same_as_index()

    def test_damaged_piece_is_fetched_again(self):
        self.srv.play["bad"] = 2
        code, notes = self.run_here()
        self.assertEqual(code, 0)
        self.rises(notes)
        self.assertEqual([n["stage"] for n in notes].count("verify") >= 2, True)
        self.assertLess(self.srv.sent, self.pack["bytes"] * 2, "只重抓壞的那幾段")
        self.same_as_index()

    def test_always_damaged_leaves_nothing_usable(self):
        self.srv.play["bad"] = 10 ** 6
        code, _ = self.run_here()
        self.assertEqual((code, fetch.status()["state"], fetch.status()["error"]), (fetch.BAD_FILE, "error", "bad_file"))
        self.assertEqual(tag_stats.installed_packs(self.home), [])
        with patch.object(fetch, "PACK", dict(self.pack, sha256="0" * 64)):
            self.assertEqual(self.run_here()[0], fetch.BAD_FILE, "說明檔不對也不收")

    def test_offline_then_continue(self):
        self.srv.play["quota"] = self.pack["bytes"] // 2
        code, notes = self.run_here()
        got = fetch.status()
        self.assertEqual((code, got["state"], got["error"], got["can"]), (fetch.NETWORK, "error", "network", ["start", "delete"]))
        have = sum(p.stat().st_size for p in fetch.parts_dir().glob("part-*"))
        self.assertGreater(have, 0)
        self.srv.play.clear()
        self.srv.sent = 0
        code, more = self.run_here()
        self.assertEqual(code, 0)
        self.rises(notes + more)
        self.assertLessEqual(self.srv.sent, self.pack["bytes"] - have + 10, "抓過的不再抓")
        self.same_as_index()

    def test_file_not_on_the_server(self):
        self.srv.play["gone"] = True
        self.assertEqual((self.run_here()[0], fetch.status()["error"]), (fetch.GONE, "gone"))

    def test_not_enough_space(self):
        with patch.object(fetch, "_free", return_value=1000):
            done, message = setup_tasks.ratios_answer("start")
            got = setup_tasks.ratios_status()
            self.assertEqual((done, got["state"], got["error"], got["short"]), (False, "error", "disk", got["need"] - 1000))
            self.assertIn("還缺", message)
            self.assertEqual((self.run_here()[0], self.srv.asked), (fetch.DISK_FULL, []))
        # 抓到一半才滿
        with patch.object(fetch, "_fetch_segment", side_effect=OSError(28, "No space left on device")):
            self.assertEqual(self.run_here()[0], fetch.DISK_FULL)
        self.assertEqual(setup_tasks.ratios_status()["error"], "disk")
        self.assertEqual(self.run_here()[0], 0)

    def test_broken_unpack_leaves_nothing(self):
        with patch.object(tag_stats, "write_fwd", side_effect=ValueError("x")):
            self.assertEqual((self.run_here()[0], fetch.status()["error"]), (3, "failed"))
        self.assertEqual((tag_stats.installed_packs(self.home), list(self.home.glob("tmp-*"))), ([], []))
        self.srv.sent = 0
        self.assertEqual((self.run_here()[0], self.srv.sent <= 1), (0, True), "壓縮檔還在，不用重抓")

    def test_buttons_start_stop_continue_delete(self):
        """真的開子行程：按兩次只有一份、停止、重開伺服器後的樣子、接著抓、刪除。"""
        self.srv.play["nap"] = 0.3
        self.assertEqual(setup_tasks.ratios_answer("stop")[0], False)
        answers = []
        both = [threading.Thread(target=lambda: answers.append(setup_tasks.ratios_answer("start"))) for _ in range(4)]
        [t.start() for t in both]
        [t.join() for t in both]
        self.assertEqual(answers, [(True, "")] * 4)
        seen = self.wait(lambda s: s["done"] > 20000)
        self.assertEqual({s["state"] for s in seen}, {"running"})
        self.assertEqual(sum(p == "/" + self.pack["info"] for p, _ in self.srv.asked), 1, "只有一份在抓")
        self.assertEqual(setup_tasks.ratios_answer("delete")[0], False)
        with patch.object(setup_tasks, "_ratios_on", False):  # 另一個伺服器看到的
            self.assertEqual(setup_tasks.ratios_status()["state"], "running")
        self.assertEqual(setup_tasks.ratios_answer("stop"), (True, ""))
        got = setup_tasks.ratios_status()
        self.assertEqual((got["state"], got["can"], got["stage"]), ("paused", ["start", "delete"], "download"))
        self.assertGreaterEqual(got["progress"], seen[-1]["progress"])
        self.assertFalse(fetch.interrupted(), "自己按停的，重開墨池不自動接")
        self.srv.play.clear()
        self.assertEqual(setup_tasks.ratios_answer("start"), (True, ""))
        more = self.wait(lambda s: s["state"] == "installed")
        self.rises([got, *more])
        self.same_as_index()
        self.assertEqual(setup_tasks.ratios_answer("start"), (True, ""))
        self.assertEqual(setup_tasks.ratios_answer("delete"), (True, ""), "索引還開著也刪得掉")
        self.assertEqual((sorted(p.name for p in self.home.iterdir()), setup_tasks.ratios_status()["state"]), (["run.lock"], "none"))
        self.assertEqual(self.stats.query(["1girl"], "free", self.lexicon)["reason"], "no_dataset")

    def test_progress_holds_while_the_download_closes(self):
        """裝好、狀態檔剛刪、行程還沒結束的那一下：進度停在快滿，不掉回 0。"""
        self.assertEqual(self.run_here()[0], 0)
        self.assertFalse((self.home / "state.json").exists())
        with patch.object(setup_tasks, "_ratios_on", True):
            got = setup_tasks.ratios_status()
        self.assertEqual((got["state"], got["stage"], got["progress"]), ("running", "rebuild", 0.999))
        self.assertEqual(setup_tasks.ratios_status()["progress"], 1.0)

    def test_server_closed_then_opened_again(self):
        """墨池關掉：下載跟著停、留著抓好的；下次開自己接著抓。"""
        self.srv.play["nap"] = 0.3
        host = "import sys, time; sys.path[:0] = ['.', 'scripts']; import setup_tasks as s; s.LOG = s.Path(sys.argv[1]); s.ratios_own = lambda: False\n" \
               "print(s.ratios_answer('start'), flush=True); time.sleep(60)"
        proc = subprocess.Popen([sys.executable, "-B", "-c", host, str(self.home.parent / "setup.log")], cwd=ROOT, stdout=subprocess.PIPE, text=True)
        self.addCleanup(proc.stdout.close)
        self.assertEqual(proc.stdout.readline().strip(), "(True, '')")
        self.wait(lambda s: s["done"] > 20000)
        proc.kill()
        proc.wait()
        left = self.wait(lambda s: s["state"] == "paused", 10)[-1]
        self.assertTrue(fetch.interrupted())
        self.assertGreater(left["progress"], 0)
        self.srv.play.clear()
        setup_tasks._ratios_resume()
        self.rises([left, *self.wait(lambda s: s["state"] == "installed")])
        self.same_as_index()

    def test_never_starts_by_itself(self):
        setup_tasks._ratios_resume()
        self.assertEqual((self.srv.asked, self.home.exists()), ([], False))
        self.assertNotIn("ratios", [i["id"] for i in setup_tasks.snapshot()["items"]])

    def test_not_offered_or_not_needed(self):
        with patch.object(fetch, "OPEN", False):
            got = setup_tasks.ratios_status()
            self.assertEqual((got["offered"], got["can"], setup_tasks.ratios_answer("start")[0]), (False, [], False))
        with patch.object(tag_stats, "CACHE", self.cache):
            self.assertEqual((setup_tasks.ratios_status()["state"], setup_tasks.ratios_answer("start")[0]), ("own", False))
        self.assertEqual(self.srv.asked, [])

    def test_new_version(self):
        self.assertEqual(self.run_here()[0], 0)
        self.assertTrue(self.stats.query(["1girl"], "free", self.lexicon)["available"])
        with patch.object(pack_tag_stats, "CHUNK", 16384):
            newer = pack_tag_stats.pack(self.index, self.shelf, "v10", 2, say=lambda _m: None)
        with patch.object(fetch, "PACK", newer):
            got = fetch.status()
            self.assertEqual((got["state"], got["update"], got["can"]), ("installed", True, ["start", "delete"]))
            self.assertEqual(self.run_here()[0], 0)
            self.assertTrue(self.stats.query(["1girl"], "free", self.lexicon)["available"])
            self.assertEqual((self.stats.index.name, fetch.status()["update"]), ("v10", False))
            self.stats.query(["solo"], "free", self.lexicon)
        self.assertEqual([p.name for p in self.home.iterdir() if p.is_dir()], ["v10"])

    def test_own_data_wins(self):
        self.assertEqual(self.run_here()[0], 0)
        mine = tag_stats.Stats(self.cache, self.home)
        self.addCleanup(let_go, mine)
        with patch.multiple(tag_stats, **self.sizes):
            self.assertTrue(mine.query(["1girl"], "free", self.lexicon)["available"])
        self.assertEqual(mine.index.folder, self.index)

    def test_lists_are_checked_at_query_time(self):
        """不能用的字：索引裡有數字、查不出來；詞庫多了新牌、名單改了，都不用重裝。"""
        self.assertEqual(self.run_here()[0], 0)
        self.stats.query(["1girl"], "free", self.lexicon)
        at = self.stats.index
        for name in (BANNED, ROLE):
            self.assertGreater(int(at.base_of("free")[0][at.col_of_card[at.at[name]]]), 0, "數字收在索引裡")
        folder, stamp = at.folder, at.folder.stat().st_mtime_ns
        import server
        lexicon = self.tmp / "moving.json"
        raw = json.loads(self.lexicon.read_text(encoding="utf-8"))
        hard = self.tmp / "hardban.js"

        def words(*names):
            hard.write_text("export const HARD_BAN = Object.freeze([\n" + "".join(f'  "{n}",\n' for n in names) + "]);\n", encoding="utf-8")

        def ask(tags):
            os.utime(lexicon, ns=(time.time_ns(), time.time_ns()))
            return server.ratios_payload(dict(tags=tags, rating="free"))[1]

        def save():
            lexicon.write_text(json.dumps(raw), encoding="utf-8")

        words(BANNED)
        save()
        spelled = [ROLE, ROLE.upper(), ROLE.replace(" ", "_"), f"({ROLE}:1.3)", "old_role_name", "Old Role Name", "((old_role_name:1.2))", BANNED, f"[{BANNED}]"]
        with patch.object(server, "_TAG_STATS", self.stats), patch.object(server, "_lexicon_file", lambda: lexicon), \
                patch.object(server.hardban, "HARD_BAN_FILE", hard), patch.dict(server._HARD_NOW, mtime=None):
            for word in spelled:
                got = ask(["1girl", word])
                self.assertEqual((got["blocked"], got["hand"], got["unknown"]), (1, ["1girl"], []), word)
                self.assertNotRegex(json.dumps(got).lower().replace("_", " "), f"{ROLE}|old role|\"{BANNED}\"")
            self.assertEqual(ask(["1girl", "odd_old_name"])["unknown"], ["odd_old_name"])
            # 移出名單、還不是詞庫的牌：照樣不列；放進詞庫：馬上有數字
            raw["characterBan"] = []
            save()
            got = ask(["1girl", ROLE])
            self.assertEqual((got["unknown"], ROLE in [c[0] for c in got["cards"]]), ([ROLE], False))
            raw["tags"] += [dict(tag=t, section="env", group="x", heat=["tease", "flash", "sex"], zh="") for t in (ROLE, "brand new card")]
            save()
            got = ask(["1girl", "brand new card"])
            want = brute(self.has, self.rating, ["1girl"], "free")[2]
            self.assertEqual({c[0]: tuple(c[1:]) for c in got["cards"]}[ROLE], want[ROLE])
            self.assertEqual((got["unknown"], got["available"]), (["brand new card"], True))
            self.assertEqual(ask(["1girl", ROLE])["steps"], brute(self.has, self.rating, ["1girl", ROLE], "free")[0])
            # 名單新加一個字：下一次查就擋
            self.assertIn("rain", [c[0] for c in ask(["1girl"])["cards"]])
            words(BANNED, "rain")
            os.utime(hard, (1, 1))
            got = ask(["1girl", "(rain:1.1)"])
            self.assertEqual((got["blocked"], "rain" in [c[0] for c in got["cards"]]), (1, False))
            hard.write_text("broken", encoding="utf-8")
            self.assertEqual(ask(["1girl", "rain"])["blocked"], 1, "名單讀壞了：用上一次的，不會放行")
        self.assertEqual((self.stats.index.folder, folder.stat().st_mtime_ns), (folder, stamp), "沒有重裝")

    def test_routes(self):
        import server

        def call(method, body=None):
            handler = server.Handler.__new__(server.Handler)
            raw = json.dumps(body or {}).encode()
            handler.path, handler.command, handler.client_address = "/api/setup" + ("" if body else "?id=ratios"), method, ("127.0.0.1", 0)
            handler.headers = {"Content-Length": str(len(raw)), "Content-Type": "application/json"}
            handler.rfile = io.BytesIO(raw)
            with patch.object(handler, "_json") as reply:
                getattr(handler, f"do_{method}")()
            return reply.call_args.args

        fields = {"offered", "bytes", "disk", "need", "free", "state", "stage", "progress", "done", "total", "speed", "eta", "stalled", "error", "short", "update", "can"}
        status, got = call("GET")
        self.assertEqual((status, set(got), set(got["download"])), (200, {"ok", "download"}, fields))
        status, got = call("POST", dict(id="ratios", answer="stop"))
        self.assertEqual((status, got["ok"], bool(got["error"]), set(got["download"])), (409, False, True, fields))
        self.assertEqual(call("POST", dict(id="ratios", answer="start"))[:1], (200,))
        self.wait(lambda s: s["state"] == "installed")
        self.assertEqual(call("POST", dict(id="ratios", answer="delete"))[1]["download"]["state"], "none")


class RealDataTest(unittest.TestCase):
    """真的資料集：三組手牌，一張一張跟直接掃描比。沒有資料集或索引還沒建就跳過（不在測試裡建）。"""

    HANDS = ((["1girl", "school uniform"], "general"), (["rain", "umbrella", "night"], "free"), (["1girl", "solo", "long sleeves"], "explicit"))

    def test_matches_a_direct_scan(self):
        files = tag_stats.dataset_files(tag_stats.CACHE)
        if files is None:
            self.skipTest("沒有資料集")
        fp = tag_stats.fingerprint(files, tag_stats.index_names(tag_stats.LEXICON))
        if not tag_stats.valid(tag_stats.CACHE / "ratio_index" / fp):
            self.skipTest("索引還沒建")
        vocab = {}
        with files["vocab"].open(encoding="utf-8") as fh:
            next(fh)
            for line in fh:
                tid, tag = line.split("\t")[:2]
                vocab[tag] = int(tid)
        merged = json.loads(files["report"].read_text(encoding="utf-8"))["merged"] if "report" in files else {}
        # 每張牌的標籤在這裡自己查一次：名字對得上的，和報告裡寫明合併的（別名的由假資料集那幾支測）。
        ids = {}
        for card in tag_stats.lexicon_cards(tag_stats.LEXICON):
            names = merged[card]["from"] if card in merged else [card.replace(" ", "_")]
            if all(n in vocab for n in names):
                ids[card] = [vocab[n] for n in names]
        self.assertGreater(len(ids), 11000)
        offsets, tag_ids = (np.load(files[k], mmap_mode="r") for k in ("offsets", "tag_ids"))
        with np.load(files["meta"]) as z:
            rating = z["rating"]

        def images(tid):
            size = 50_000_000
            at = np.concatenate([np.flatnonzero(tag_ids[s:s + size] == tid) + s for s in range(0, len(tag_ids), size)])
            return np.searchsorted(offsets, at, side="right") - 1

        stats = tag_stats.Stats()
        for hand, level in self.HANDS:
            scope = np.isin(rating, RATING_OF[level])
            now, steps = scope.copy(), []
            for card in hand:
                mark = np.zeros(len(rating), dtype=bool)
                mark[images(ids[card][0])] = True
                now &= mark
                steps.append(int(now.sum()))
            rows = np.flatnonzero(now)
            count, wide = np.zeros(len(vocab), dtype=np.int64), {c: 0 for c in merged if c in ids}
            for s in range(0, len(rows), 20000):
                per = [np.asarray(tag_ids[offsets[r]:offsets[r + 1]]) for r in rows[s:s + 20000]]
                flat, owner = np.concatenate(per), np.repeat(np.arange(len(per)), [len(p) for p in per])
                count += np.bincount(flat, minlength=len(vocab))
                for c in wide:
                    wide[c] += len(np.unique(owner[np.isin(flat, ids[c])]))
            got = stats.query(hand, level)
            self.assertEqual((got["steps"], got["base"]), (steps, int(scope.sum())))
            rows = {c[0]: c[1] for c in got["cards"]}
            wrong = [(c, rows.get(c, 0), n) for c, i in ids.items() if c not in hand
                     for n in [wide[c] if c in wide else int(count[i[0]])] if rows.get(c, 0) != n]
            self.assertEqual(wrong[:5], [], (hand, level))


if __name__ == "__main__":
    unittest.main()
