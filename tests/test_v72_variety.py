"""V7.2 連續補牌的多樣性、指定主題與相容性。"""
from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")  # 小矩陣開多執行緒反而慢好幾倍
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import scene_plan  # noqa: E402
import tag_completer  # noqa: E402

RATINGS = ("general", "sensitive", "explicit", "free")
CAST = ["1girl", "mature female"]
WINDOW = 10


def names(res):
    return [tag_completer._norm(i["tag"]) for i in res["items"]]


class TestV72Variety(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not tag_completer.status()["available"]:
            raise unittest.SkipTest("沒有補牌模型")
        meta = tag_completer._load_lex_meta()
        cls.by_tag, cls.banned = meta["by_tag"], meta["banned"]
        cls.flash = [t for t, i in cls.by_tag.items() if i["section"] == "pose" and i["group"] == "flash"]
        cls.acts = [t for t, i in cls.by_tag.items() if i["section"] == "pose" and i["mutex"] == "sex_act"]
        cls.hot = [t for t, i in cls.by_tag.items() if i["heat_lv"] == 2]

    def level(self, rating):
        """跟網頁指定尺度時送的一樣：(heat, need, 不能超過的尺度, exclude)。全年齡沒有 need。"""
        return {
            "general": ("tease", None, 0, []),
            "sensitive": ("flash", self.flash, 1, []),
            "explicit": ("sex", self.acts, 2, []),
            "free": ("flash", self.flash, 1, self.hot),
        }[rating]

    def fill(self, pool, need=None, **kw):
        opts = dict(chain=True, reroll=True, temperature=1.18, limit=19, seed=77, plan=scene_plan.Config())
        opts.update(kw)
        return names(tag_completer.complete_level(pool, need, **opts))

    def run_of(self, count, pool, need=None, keep=15, first_seed=1, **kw):
        """無限補牌：照網頁的方式一張接一張，帶著避重名單和最近 30 批。"""
        avoid, history, out = [], [], []
        for n in range(count):
            args = dict(kw, seed=first_seed * 1000 + n * 7 + 1, avoid=list(avoid), scene_history=[list(b) for b in history])
            got = self.fill(pool, need, **args)
            batch = got[:keep]
            out.append((got, args))
            avoid = list(dict.fromkeys([*batch, *avoid]))[:max(40, keep * 3)]
            history = [batch, *history][:30]
        return out

    def test_empty_pool_rerolls_keep_the_original_fallback(self):
        for rating in RATINGS:
            for seed in (5, 41):
                opts = dict(rating=rating, seed=seed, scene_history=[["beach", "reading"], ["bathroom"]])
                self.assertEqual(self.fill([], **opts), self.fill([], plan=scene_plan.Config(turns={}), **opts))

    def test_memory_fades_without_a_cliff(self):
        # 每個分級的權重都平滑退場，連第 30 批之後的落差也要小。
        for rating in RATINGS:
            turn = scene_plan.Config().turns[rating]
            curve = [scene_plan.fade(i, turn) for i in range(30)] + [0.0]
            self.assertAlmostEqual(curve[0], 1.0)
            self.assertTrue(all(0 < a - b < 0.12 for a, b in zip(curve, curve[1:])), rating)
            self.assertGreater(curve[10], 0.5)

    def test_history_does_not_penalize_user_pins(self):
        for turn in scene_plan.Config().turns.values():
            history = [["showering"], ["beach"]]
            memory = scene_plan.LookMemory(history, ["bathroom", "beach"], self.by_tag, turn)
            self.assertGreater(memory.penalty([])[0], 0)
            self.assertEqual(memory.penalty(["bathing"])[0], 0)
            self.assertGreater(memory.penalty(["bathing"])[1], 0)

    def test_nothing_v65_allows_is_refused(self):
        """唯一的選擇最近 12 張都出過，也照樣補：V6.5 補得出來的，V7.2 不能擋。"""
        for rating in RATINGS:
            for tag in ("reading", "bathing", "forest", "2boys"):
                opts = dict(limit=1, rating=rating, heat="mixed", scene_history=[[tag]] * 12)
                self.assertEqual(self.fill(["1girl"], [tag], plan=None, **opts), [tag], (rating, tag))
                self.assertEqual(self.fill(["1girl"], [tag], **opts), [tag], (rating, tag))

    def test_a_full_batch_even_when_every_topic_was_used(self):
        """所有地點、活動、主動作都剛出過：張數跟 V6.5 一樣補滿。"""
        used = [t for t, i in self.by_tag.items() if i["group"] == "place" or i["mutex"] in ("activity", "sex_act")]
        used = list(dict.fromkeys([*used, *scene_plan.LOOK]))
        history = [used[k::12] for k in range(12)]
        for rating in RATINGS:
            heat, need, _top, exclude = self.level(rating)
            opts = dict(rating=rating, heat=heat, exclude=exclude, avoid=["smile"], scene_history=history)
            got = self.fill(CAST, need, **opts)
            self.assertEqual(len(set(got)), 19, rating)
            self.assertEqual(len(got), len(self.fill(CAST, need, plan=None, **opts)), rating)

    # ---- 真的模型 ----

    def looks(self, batch):
        """一批裡看得出是什麼畫面的部分：LOOK 的族，加上地點、活動、主動作。"""
        out = set()
        for t in batch:
            info = self.by_tag[t]
            if t in scene_plan.LOOK:
                out.add(scene_plan.LOOK[t])
            elif info["group"] == "place" or info["mutex"] in ("activity", "sex_act"):
                out.add("=" + t)
        return out

    def test_real_runs_vary_and_keep_the_rules(self):
        """四個分級各連抽 7 張：張數、尺度、擋牌、指定尺度都守住；同一畫面比關掉畫面記憶時少。"""
        def shared(batches):
            seen = [self.looks(got[:15]) for got, _args in batches]
            return sum(len(s & set().union(*seen[:n])) for n, s in enumerate(seen))

        score = {}
        for rating in RATINGS:
            heat, need, top, exclude = self.level(rating)
            opts = dict(rating=rating, heat=heat, exclude=exclude)
            on = self.run_of(7, CAST, need, **opts)
            for got, _args in on:
                self.assertEqual((len(got), len(set(got))), (19, 19), rating)
                self.assertTrue(set(got).isdisjoint({*CAST, *exclude, *self.banned}), (rating, got))
                self.assertLessEqual(max(self.by_tag[t]["heat_lv"] for t in got), top, (rating, got))
                if need:
                    self.assertIn(got[0], need, rating)
            # 每次請求獨立：中間抽過別的，同樣的請求還是同一批。
            got, args = on[3]
            self.assertEqual(self.fill(CAST, need, **args), got, rating)
            off = self.run_of(7, CAST, need, plan=scene_plan.Config(turns={}), **opts)
            score[rating] = (shared(on), shared(off))
        self.assertLess(sum(a for a, _b in score.values()), sum(b for _a, b in score.values()), score)

    def test_real_fills_follow_the_users_topic(self):
        """最近十張都在浴室：使用者放了浴室就照樣補浴室的東西，沒放才少補。"""
        bath = {t for t, n in scene_plan.LOOK.items() if n == scene_plan.LOOK["bathroom"]}
        for rating in RATINGS:
            def count(pool):
                return sum(len(bath & set(self.fill(pool, rating=rating, heat="tease" if rating == "general" else "mixed", seed=s,
                                                    scene_history=[["bathroom", "bathing"]] * WINDOW))) for s in (15, 47))
            own, other = count([*CAST, "bathroom"]), count(CAST)
            self.assertGreater(own, 0, rating)
            self.assertGreater(own, other, rating)

    @unittest.skipUnless(tag_completer.DARKROOM_MODEL_PATH.is_file(), "沒有暗房模型")
    def test_darkroom_stays_on_topic_during_a_run(self):
        """暗房模型的切題補強（不限、語境、指定尺度）在連抽時照樣有效，第一張不受它影響。"""
        hand = [*CAST, "forest"]
        dark = dict(style="darkroom", quality="top", rating="free", mode="context", heat="flash")
        history = [["beach"], ["office"], ["cafe"], ["reading"], ["rooftop"], ["cooking"], ["museum"], ["church"], ["alley"], ["library"]]

        def odds(tags):
            res = tag_completer.complete(tags, limit=50, **dark)
            return {tag_completer._norm(i["tag"]): i["prob"] for i in res["items"]}

        near, cast = odds(hand), odds(CAST)
        near = {t for t, p in near.items() if p > 2 * cast.get(t, 0.0)}  # 跟森林有關：機率比只有人物時高一倍以上
        plain = scene_plan.Config()
        plain.by_level_dark[("free", "context")].pop("topic_push")
        more = []
        for seed in (15, 47, 81, 123):
            opts = dict(dark, seed=seed, avoid=[t for b in history for t in b], scene_history=history)
            on, off = self.fill(hand, self.flash, **opts), self.fill(hand, self.flash, plan=plain, **opts)
            self.assertEqual(on[0], off[0])
            self.assertIn(on[0], self.flash)
            self.assertEqual(len(set(on)), 19)
            more.append(len(near & set(on)) - len(near & set(off)))
        self.assertGreater(sum(more), 0, more)

    # ---- 連抽以外照舊 ----

    def test_no_history_means_no_change(self):
        """沒有歷史：防撞題完全不作用，跟關掉畫面記憶逐張相同。"""
        for rating in RATINGS:
            heat, need, _top, exclude = self.level(rating)
            for want in {None, tuple(need or ())}:
                for history in (None, []):
                    opts = dict(rating=rating, heat=heat, exclude=exclude, scene_history=history)
                    self.assertEqual(self.fill([*CAST, "library"], want, **opts),
                                     self.fill([*CAST, "library"], want, plan=scene_plan.Config(turns={}), **opts), (rating, bool(want)))


if __name__ == "__main__":
    unittest.main()
