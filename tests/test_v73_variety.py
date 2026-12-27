"""V7.3「避開重複」：整手牌記憶（handHistory → hand_history）的扣分、伺服器介面、跟 V7.2 的相容。

- 伺服器那段不用模型；扣分公式只要詞庫；其餘要補牌模型，沒有就跳過。
- 關掉（不送 hand_history）時要跟 V7.2 逐張相同：設環境變數 V72_ROOT 指向放著原版
  scene_plan.py、tag_completer.py 的資料夾（df7326f），沒設就跳過那幾項。
- 長連抽的輪數用 V73_ROUNDS 調（預設每級 30 輪）。
"""
from __future__ import annotations

import contextlib
import http.client
import importlib.util
import inspect
import json
import os
import random
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import reroll_policy as rp  # noqa: E402
import scene_plan  # noqa: E402
import tag_completer  # noqa: E402

RATINGS = ("general", "sensitive", "explicit", "free")
CAST = ["1girl", "large breasts"]
SHARE = {"general": 0.2, "sensitive": 0.25, "explicit": 0.3, "free": 0.3}
V72_ROOT = os.environ.get("V72_ROOT", "").strip()
ROUNDS = int(os.environ.get("V73_ROUNDS") or 30)
PATHS = dict(model_path=tag_completer.MODEL_PATH, darkroom_path=tag_completer.DARKROOM_MODEL_PATH, lex_path=tag_completer.LEXICON_PATH)


def names(res):
    return [tag_completer._norm(i["tag"]) for i in res["items"]]


def has_model():
    try:
        return bool(tag_completer.status()["available"])
    except Exception:  # noqa: BLE001
        return False


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod  # dataclass 要從 sys.modules 找得到自己
    spec.loader.exec_module(mod)
    return mod


_V72 = {}


def v72():
    """原版的 (scene_plan, tag_completer)，用別的名字載入，不蓋掉現在的。"""
    if not _V72:
        root = Path(V72_ROOT)
        _V72["sp"] = _load("v72_scene_plan", root / "scene_plan.py")
        tc = _V72["tc"] = _load("v72_tag_completer", root / "tag_completer.py")
        # 原版的資料路徑照它自己的資料夾算（ROOT / "web" / ...）。V72_ROOT 只放兩個 .py 時，
        # 模型、詞庫、tag_links.json 都不在那裡：找不到牌系檔時 _load_high_cos() 不報錯、回 {}，
        # 近義詞降權整段不作用，結果就跟 V7.2 不同（首版測試的兩項失敗）。全部指回這邊同一個相對位置的檔，
        # 連函式參數的預設值（定義時就算好了）一起換。
        for name, value in list(vars(tc).items()):
            if isinstance(value, Path):
                setattr(tc, name, _here(value))
        for fn in list(vars(tc).values()):
            if inspect.isfunction(fn) and fn.__module__ == tc.__name__:
                if fn.__defaults__:
                    fn.__defaults__ = tuple(_here(d) if isinstance(d, Path) else d for d in fn.__defaults__)
                if fn.__kwdefaults__:
                    fn.__kwdefaults__ = {k: _here(d) if isinstance(d, Path) else d for k, d in fn.__kwdefaults__.items()}
    return _V72["sp"], _V72["tc"]


def _here(path):
    """原版資料夾裡的檔 → 這邊同一個相對位置的檔；不在原版資料夾裡的照舊。"""
    try:
        return ROOT / Path(path).resolve().relative_to(Path(V72_ROOT).resolve())
    except ValueError:
        return path


def v72_paths_left():
    """原版還指向 V72_ROOT 裡的路徑（模組變數、函式預設值）。應該一個都沒有。"""
    _sp, tc = v72()
    base = Path(V72_ROOT).resolve()
    found = [(name, v) for name, v in vars(tc).items() if isinstance(v, Path)]
    for fn in vars(tc).values():
        if inspect.isfunction(fn) and fn.__module__ == tc.__name__:
            found += [(fn.__name__, d) for d in fn.__defaults__ or () if isinstance(d, Path)]
            found += [(fn.__name__, d) for d in (fn.__kwdefaults__ or {}).values() if isinstance(d, Path)]
    return [(n, v) for n, v in found if v.resolve() == base or base in v.resolve().parents]


@contextlib.contextmanager
def _as_v72():
    """原版 complete() 在函式裡 import scene_plan：呼叫期間把名字指到原版。"""
    sp, _tc = v72()
    saved = sys.modules.get("scene_plan")
    sys.modules["scene_plan"] = sp
    try:
        yield
    finally:
        sys.modules["scene_plan"] = saved


def overlap(a, b):
    return len(set(a) & set(b))


# ---- 伺服器：/api/complete 只多收一個選填的 handHistory ----

class TestServerHandHistory(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # 跟 test_server.py 一樣，真的資料都導去暫存資料夾。
        tmp = Path(tempfile.mkdtemp())
        os.environ.setdefault("NO_OUTPUT_PRUNE", "1")
        os.environ.setdefault("NO_CARD_BAKE", "1")
        os.environ.setdefault("GEN_LOG_PATH", str(tmp / "gen_log.jsonl"))
        os.environ.setdefault("APP_SETTINGS", str(tmp / "settings.json"))
        os.environ.setdefault("CARD_ART_CUSTOM_PATH", str(tmp / "card_art_custom.json"))
        os.environ.setdefault("THUMB_CACHE_DIR", str(tmp / "thumb-cache"))
        import server

        cls.server = server

    def parse(self, **payload):
        return self.server.complete_hand_history(payload)

    def test_missing_or_wrong_type_is_none(self):
        for raw in (None, "beach", 3, {"a": 1}, [], [[]], [[], None, 5], [[None, 1, ""]]):
            payload = {} if raw is None else {"handHistory": raw}
            self.assertIsNone(self.server.complete_hand_history(payload), raw)

    def test_limits_100_batches_of_50(self):
        raw = [[f"tag {b} {t}" for t in range(80)] for b in range(150)]
        got = self.parse(handHistory=raw)
        self.assertEqual(len(got), 100)
        self.assertTrue(all(len(b) == 50 for b in got))
        self.assertEqual(got[0][:2], ["tag 0 0", "tag 0 1"])  # 新到舊，留前面的
        self.assertEqual(got[-1][-1], "tag 99 49")

    def test_bad_entries_are_dropped_and_batches_keep_their_place(self):
        got = self.parse(handHistory=[["beach", 1, None, "", "x" * 513, "smile"], "bad", None, ["forest"]])
        self.assertEqual(got, [["beach", "smile"], [], [], ["forest"]])

    def test_engine_first_uses_hand_memory_too(self):
        for focus in (["1girl"], [], None):
            self.assertEqual(self.parse(handHistory=[["beach"]], focusTags=focus), [["beach"]], focus)

    # 實際打 /api/complete，換掉 complete_level，看它收到什麼。

    @staticmethod
    def on_a_port(make):
        """這台機器有一段埠會被系統擋掉（WinError 10013）：系統給的不能用，就自己挑一個再試。"""
        for left in range(30, -1, -1):
            try:
                return make(0 if left == 30 else random.randrange(20000, 45000))
            except OSError:
                if not left:
                    raise

    def post(self, body):
        seen = []
        srv = self.server

        def fake(tags, need=None, **kw):
            seen.append(dict(kw, tags=tags, need=need))
            return {"ok": True, "items": [], "ms": 0}

        def connect(port):
            conn = http.client.HTTPConnection("127.0.0.1", httpd.server_address[1], timeout=10, source_address=("127.0.0.1", port))
            conn.connect()
            return conn

        # 先開好伺服器再換掉 complete_level：開不起來時不能留著假的，後面補牌的測試會跟著紅。
        httpd = self.on_a_port(lambda port: srv.AppServer(("127.0.0.1", port), srv.Handler))
        old = srv.tag_completer.complete_level
        srv.tag_completer.complete_level = fake
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            conn = self.on_a_port(connect)
            try:
                conn.request("POST", "/api/complete", json.dumps(body).encode("utf-8"), {"Content-Type": "application/json"})
                status = conn.getresponse().status
            finally:
                conn.close()
        finally:
            httpd.shutdown()
            httpd.server_close()
            srv.tag_completer.complete_level = old
        self.assertEqual(status, 200)
        self.assertEqual(len(seen), 1)
        return seen[0]

    def base(self, **extra):
        scenes = [[f"scene {i}", "smile"] for i in range(30)]
        return dict(tags=["1girl"], rating="explicit", heat="sex", chain=True, reroll=True, seed=91, limit=24,
                    avoid=["smile"], sceneHistory=scenes, **extra)

    def v7_only(self, fn):
        old = self.server.SMART_FILL_V65
        self.server.SMART_FILL_V65 = False
        try:
            return fn()
        finally:
            self.server.SMART_FILL_V65 = old

    @staticmethod
    def same_but_plan(a, b):
        """plan 每次都是新的 Config()，比內容；其他欄位逐一相同。"""
        a, b = dict(a), dict(b)
        pa, pb = a.pop("plan", None), b.pop("plan", None)
        return a == b and (pa is None) == (pb is None) and (pa is None or pa == pb)

    def test_endpoint_without_hand_history_is_v72(self):
        def run():
            kw = self.post(self.base())
            self.assertNotIn("hand_history", kw)
            self.assertIs(kw["reroll_guard"], True)
            self.assertEqual(len(kw["scene_history"]), 30)
        self.v7_only(run)

    def test_endpoint_passes_hand_history_and_leaves_the_rest_alone(self):
        def run():
            hands = [[f"hand {b} {t}" for t in range(60)] for b in range(120)]
            plain = self.post(self.base())
            kw = self.post(self.base(handHistory=hands))
            got = kw.pop("hand_history")
            self.assertEqual((len(got), len(got[0])), (100, 50))
            self.assertTrue(self.same_but_plan(kw, plain), (kw, plain))  # sceneHistory、reroll_guard 都不受影響
            self.assertEqual(kw["scene_history"], self.base()["sceneHistory"])
            # AI 先只補幾張（avoidV65）：reroll_guard 照舊關掉，整手牌記憶照樣傳。
            small = self.post(self.base(handHistory=hands, avoidV65=["smile"]))
            self.assertIs(small["reroll_guard"], False)
            self.assertEqual(small["hand_history"], got)
        self.v7_only(run)

    def test_endpoint_engine_first_passes_hand_history(self):
        def run():
            for focus in (["1girl"], []):  # 池子空的也要送到：complete() 靠它知道哪些是使用者的牌
                with_hands = self.post(self.base(handHistory=[["beach"]], focusTags=focus))
                without = self.post(self.base(focusTags=focus))
                self.assertEqual(with_hands.pop("hand_history"), [["beach"]])
                self.assertEqual(with_hands["focus_tags"], focus)
                self.assertNotIn("hand_history", without)
                self.assertTrue(self.same_but_plan(with_hands, without))
        self.v7_only(run)

    def test_endpoint_picked_rating_only_with_no_limit(self):
        def run():
            free = dict(self.base(), rating="free")
            self.assertEqual(self.post(dict(free, pickedRating="general"))["picked_rating"], "general")
            for body in (free, dict(free, pickedRating="free"), dict(free, pickedRating=["explicit"]), self.base(pickedRating="general")):
                self.assertNotIn("picked_rating", self.post(body))
        self.v7_only(run)

    def test_endpoint_v65_never_gets_hand_history(self):
        old = self.server.SMART_FILL_V65
        self.server.SMART_FILL_V65 = True
        try:
            kw = self.post(self.base(handHistory=[["beach"]]))
        finally:
            self.server.SMART_FILL_V65 = old
        self.assertNotIn("hand_history", kw)
        self.assertNotIn("plan", kw)


# ---- 扣分公式（報告第 3 節） ----

class TestHandMemoryPenalty(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        meta = tag_completer._load_lex_meta()
        cls.by_tag = meta["by_tag"]
        cls.tags = sorted(t for t, i in cls.by_tag.items() if i["section"] == "clothing" and not rp.is_headcount(t, i))[:60]
        cls.heads = [t for t in ("1girl", "1boy", "solo") if t in cls.by_tag and rp.is_headcount(t, cls.by_tag[t])]
        cls.all = cls.tags + cls.heads
        cls.at = {t: i for i, t in enumerate(cls.all)}

    def memory(self, history, rating="explicit", given=()):
        turn = scene_plan.Config().turns[rating]
        return scene_plan.HandMemory(history, self.at, len(self.all), self.by_tag, set(given), turn)

    def cost(self, mem, pool, tag):
        return float(mem.penalty(set(pool))[self.at[tag]])

    def test_turn_settings_match_the_report(self):
        for rating, share in SHARE.items():
            turn = scene_plan.Config().turns[rating]
            self.assertAlmostEqual(turn.share, share, msg=rating)
            self.assertEqual((turn.hand, turn.top, turn.must, turn.fit), (1.0, 4.0, 0.4, 3.0), rating)
        self.assertEqual((scene_plan.HAND_SPAN, scene_plan.HAND_SIZE), (100, 50))

    def test_report_table_for_explicit(self):
        t = self.tags
        batch, rest = t[:12], t[11]
        for size, same, want in ((1, 1, 0.7), (4, 4, 2.8), (6, 6, 4.0), (10, 4, 1.0), (10, 3, 0.0)):
            pool = t[:same] + t[20:20 + size - same]
            self.assertAlmostEqual(self.cost(self.memory([batch]), pool, rest), want, places=5, msg=(size, same))

    def test_each_rating_uses_its_own_share(self):
        t = self.tags
        for rating, share in SHARE.items():
            self.assertAlmostEqual(self.cost(self.memory([t[:12]], rating), t[:5] + t[20:25], t[11]), 5 - share * 10, places=5)

    def test_given_and_headcount_neither_count_nor_pay(self):
        t, heads = self.tags, self.heads
        mem = self.memory([t[:12] + heads], given={t[0], t[1]})
        # t0、t1 是使用者的牌，人數牌也不算：手上真正算的只有 t2..t4（3 張相同、3 張裡容許 0.9）。
        pool = [t[0], t[1], *heads, t[2], t[3], t[4]]
        self.assertAlmostEqual(self.cost(mem, pool, t[11]), 3 - 0.3 * 3, places=5)
        for tag in (t[0], t[1], *heads):
            self.assertEqual(self.cost(mem, pool, tag), 0.0, tag)

    def test_worst_batch_wins_not_the_sum(self):
        t = self.tags
        a, b = t[:8] + [t[40]], t[:4] + [t[40]]
        pool = t[:6] + t[20:24]  # 10 張：跟 a 相同 6（扣 3）、跟 b 相同 4（扣 1）
        self.assertAlmostEqual(self.cost(self.memory([a, b]), pool, t[40]), 3.0, places=5)
        self.assertAlmostEqual(self.cost(self.memory([b, a]), pool, t[40]), 3.0, places=5)

    def test_only_100_batches_and_50_cards_each(self):
        t = self.tags
        far = [[t[50]]] * 100 + [t[:12]]
        self.assertEqual(self.cost(self.memory(far), t[:6], t[11]), 0.0)
        wide = [[f"zz{i}" for i in range(50)] + t[:12]]
        self.assertEqual(self.cost(self.memory(wide), t[:6], t[11]), 0.0)

    def test_no_memory_no_turn(self):
        cfg = scene_plan.Config()
        for rating in RATINGS:
            self.assertIsNone(cfg.hand_turn_for(rating, []))
            self.assertIsNone(cfg.hand_turn_for(rating, [[], []]))
            self.assertIsNotNone(cfg.hand_turn_for(rating, [["smile"]]))


# ---- 真的模型 ----

@unittest.skipUnless(has_model(), "沒有補牌模型")
class TestV73Fill(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        meta = tag_completer._load_lex_meta()
        cls.by_tag, cls.banned = meta["by_tag"], meta["banned"]
        cls.flash = [t for t, i in cls.by_tag.items() if i["section"] == "pose" and i["group"] == "flash"]
        cls.acts = [t for t, i in cls.by_tag.items() if i["section"] == "pose" and i["mutex"] == "sex_act"]
        cls.hot = [t for t, i in cls.by_tag.items() if i["heat_lv"] == 2]
        cls.place = "beach" if cls.by_tag.get("beach", {}).get("group") == "place" else next(t for t, i in cls.by_tag.items() if i["group"] == "place")
        cls.job = "nurse" if cls.by_tag.get("nurse", {}).get("group") == "job" else next(t for t, i in cls.by_tag.items() if i["group"] == "job")

    def level(self, rating):
        """跟網頁指定尺度時送的一樣：(heat, need, 不能超過的尺度, exclude)。全年齡沒有 need。"""
        return {
            "general": ("tease", None, 0, []),
            "sensitive": ("flash", self.flash, 1, []),
            "explicit": ("sex", self.acts, 2, []),
            "free": ("flash", self.flash, 1, self.hot),
        }[rating]

    def opts(self, rating, **kw):
        heat, need, _top, exclude = self.level(rating)
        out = dict(chain=True, reroll=True, temperature=1.18, limit=20, seed=77, mode="context", rating=rating, heat=heat, exclude=exclude)
        out.update(kw)
        return need, out

    def fill(self, pool, need=None, **kw):
        kw = {**PATHS, "plan": scene_plan.Config(), **kw}
        return names(tag_completer.complete_level(pool, need, **kw))

    def fill_v72(self, pool, need=None, **kw):
        sp, tc = v72()
        kw = {**PATHS, "plan": sp.Config(), **kw}
        with _as_v72():
            return names(tc.complete_level(pool, need, **kw))

    def check(self, got, rating, pool=CAST, size=20):
        heat, need, top, exclude = self.level(rating)
        self.assertEqual((len(got), len(set(got))), (size, size), (rating, got))
        self.assertTrue(set(got).isdisjoint({*pool, *exclude, *self.banned}), (rating, got))
        self.assertLessEqual(max(self.by_tag[t]["heat_lv"] for t in got), top, (rating, got))
        if need:
            self.assertIn(got[0], need, rating)

    # ---- 關掉＝V7.2 ----

    def cases(self, rating):
        """關閉時要逐張相同的情境：無歷史、有歷史、引擎先、AI 先只補幾張、手動補牌（不連鎖、只補姿勢）。"""
        need, base = self.opts(rating)
        history = [["beach", "reading", "smile"], ["bathroom", "towel"], ["forest", "sundress"]]
        avoid = [t for b in history for t in b]
        for seed in (13, 301):
            yield "none", CAST, need, dict(base, seed=seed, scene_history=None, avoid=[])
            yield "empty", CAST, need, dict(base, seed=seed, scene_history=[], avoid=[])
            yield "history", CAST, need, dict(base, seed=seed, scene_history=history, avoid=avoid)
            yield "engine", [*CAST, "library"], need, dict(base, seed=seed, scene_history=history, avoid=avoid, focus_tags=CAST)
            yield "ai-first", CAST, need, dict(base, seed=seed, limit=12, scene_history=history, avoid=avoid, reroll_guard=False)
            yield "manual", CAST, None, dict(base, seed=seed, chain=False, scene_history=history, avoid=avoid)
            yield "pose", CAST, None, dict(base, seed=seed, section="pose", scene_history=history, avoid=avoid)

    @unittest.skipUnless(V72_ROOT, "沒設 V72_ROOT")
    def test_v72_reads_the_same_data(self):
        """對照組要跟現在讀同一份模型、詞庫、牌系；少讀一份不會報錯，只會悄悄算出不同的牌。"""
        _sp, tc = v72()
        self.assertEqual(v72_paths_left(), [])
        for name in ("MODEL_PATH", "DARKROOM_MODEL_PATH", "LEXICON_PATH", "TAG_LINKS_PATH"):
            self.assertEqual(Path(getattr(tc, name)).resolve(), Path(getattr(tag_completer, name)).resolve(), name)
        sim = tag_completer._load_high_cos()
        self.assertEqual(tc._load_high_cos(), sim)
        if tag_completer.TAG_LINKS_PATH.is_file():
            self.assertTrue(sim, "tag_links.json 讀不到近義詞")
        self.assertEqual(tc._load_lex_meta()["by_tag"], tag_completer._load_lex_meta()["by_tag"])

    @unittest.skipUnless(V72_ROOT, "沒設 V72_ROOT")
    def test_off_matches_v72_card_for_card(self):
        for rating in RATINGS:
            for name, pool, need, kw in self.cases(rating):
                want = self.fill_v72(pool, need, **kw)
                self.assertEqual(self.fill(pool, need, **kw), want, (rating, name))
                if name == "history":  # 記憶是空的、全是壞資料：跟沒送一樣
                    for empty in ([], [[], []], [[None, 3]]):
                        self.assertEqual(self.fill(pool, need, hand_history=empty, **kw), want, (rating, name, empty))

    @unittest.skipUnless(V72_ROOT, "沒設 V72_ROOT")
    def test_keep_scene_ignores_hand_memory(self):
        """指定場景的複合主題：有整手牌記憶也跟 V7.2 逐張相同。引擎先看的是使用者自己的牌，一樣。"""
        hands = [[*self.flash[:3], *self.acts[:3], "smile", "beach", "bikini", "sweat"]] * 40
        for rating in RATINGS:
            need, base = self.opts(rating, scene_history=[["bathroom"], ["forest"]], avoid=["smile"])
            scene = [*CAST, self.job, self.place]
            engine = dict(base, focus_tags=scene)
            self.assertEqual(self.fill([*scene, "smile"], need, hand_history=hands, **engine),
                             self.fill_v72([*scene, "smile"], need, **engine), rating)
            self.assertEqual(self.fill(scene, need, hand_history=hands, **base), self.fill_v72(scene, need, **base), rating)
        need, base = self.opts("general", scene_history=[["bathroom"]])
        self.assertEqual(self.fill([*CAST, self.place], need, hand_history=hands, **base),
                         self.fill_v72([*CAST, self.place], need, **base))

    # ---- 開著 ----

    def test_works_without_scene_history(self):
        """畫面記憶（sceneHistory）是空的也要作用：同一個請求再送一次，帶著上一手牌就不會整套回來。"""
        worst = {}
        for rating in RATINGS:
            for seed in (5, 41, 97):
                need, kw = self.opts(rating, seed=seed, scene_history=[], avoid=[])
                prev = self.fill(CAST, need, **kw)
                self.assertEqual(self.fill(CAST, need, **kw), prev)
                got = self.fill(CAST, need, hand_history=[prev], **kw)
                self.check(got, rating)
                worst[(rating, seed)] = overlap(got, prev)
        self.assertLess(max(worst.values()), 14, worst)

    ENGINE = ["solo", "long hair", "blue eyes", "white dress", "sitting", "library", "indoors"]  # 引擎抽好的一手

    def test_engine_first_avoids_the_last_hand(self):
        """引擎先也避開重複：同一手底牌帶著上一次 AI 補的牌，不會整套再補一次；張數、分級、禁牌照舊。"""
        for rating in RATINGS:
            for own in (CAST, []):  # 合成池空的也一樣（送空的 focus_tags）
                for seed in (5, 41):
                    pool = [*CAST, *self.ENGINE]
                    need, kw = self.opts(rating, seed=seed, scene_history=[], avoid=[], focus_tags=own)
                    prev = self.fill(pool, need, **kw)
                    for empty in (None, [], [[], []]):
                        self.assertEqual(self.fill(pool, need, hand_history=empty, **kw), prev, (rating, own, seed))
                    got = self.fill(pool, need, hand_history=[prev], **kw)
                    self.check(got, rating, pool)
                    self.assertLess(overlap(got, prev), 14, (rating, own, seed))

    def test_engine_first_does_not_count_the_drawn_cards(self):
        """引擎抽好的牌是已定的：記憶裡只有它們時不算像，結果跟沒有記憶一樣。"""
        pool = [*CAST, *self.ENGINE]
        for rating in RATINGS:
            need, kw = self.opts(rating, limit=40, scene_history=[], avoid=[], focus_tags=CAST)
            self.assertEqual(self.fill(pool, None, hand_history=[self.ENGINE] * 100, **kw), self.fill(pool, None, **kw), rating)

    def test_hand_memory_never_refuses_a_card(self):
        """只扣分不擋牌：唯一的選擇在記憶裡出過 100 次，照樣補。"""
        for rating in RATINGS:
            for tag in ("reading", "bathing", "forest"):
                kw = dict(limit=1, rating=rating, heat="mixed", chain=True, reroll=True, seed=9, scene_history=[])
                self.assertEqual(self.fill(["1girl"], [tag], hand_history=[[tag, "smile"]] * 100, **kw), [tag], (rating, tag))

    def run_of(self, rating, hands, first_seed):
        """無限補牌：照網頁一張接一張，帶著避重名單、最近 30 批畫面記憶，開著再加 100 批整手牌記憶。"""
        need, base = self.opts(rating)
        avoid, scenes, memory, out = [], [], [], []
        for n in range(ROUNDS):
            kw = dict(base, seed=first_seed * 1000 + n * 7 + 1, avoid=list(avoid), scene_history=[list(b) for b in scenes])
            if hands:
                kw["hand_history"] = [list(b) for b in memory]
            got = self.fill(CAST, need, **kw)
            self.check(got, rating)
            out.append(got)
            avoid = list(dict.fromkeys([*got, *avoid]))[:60]
            scenes = [got, *scenes][:30]
            memory = [got, *memory][:100]  # 關著時網頁也記，只是不送
        return out

    @staticmethod
    def best(run):
        """每一輪跟同一串先前所有輪次比，取最像的那一輪。"""
        return [max(overlap(got, old) for old in run[:n]) for n, got in enumerate(run) if n]

    def test_long_runs_avoid_near_identical_hands(self):
        """報告的驗收：14 張以上相同為 0、10 張以上低於 5%，整體比 V7.2 不像。新種子。"""
        on_sum = off_sum = ten = total = 0
        for rating in RATINGS:
            on, off = self.best(self.run_of(rating, True, 401)), self.best(self.run_of(rating, False, 401))
            self.assertEqual(sum(x >= 14 for x in on), 0, (rating, on))
            ten += sum(x >= 10 for x in on)
            total += len(on)
            on_sum, off_sum = on_sum + sum(on), off_sum + sum(off)
        self.assertLess(ten, 0.05 * total, (ten, total))
        self.assertLess(on_sum, off_sum, (on_sum, off_sum))


if __name__ == "__main__":
    unittest.main()
