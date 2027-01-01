#!/usr/bin/env python3
"""Unit tests for tag_completer.py (local pure-NumPy AI pool completion model)."""
from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")  # 小矩陣開多執行緒反而慢好幾倍（跟別的測試一起跑時更明顯）
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import hardban  # noqa: E402
import tag_completer  # noqa: E402


class TestTagCompleter(unittest.TestCase):
    def test_status_and_model_present(self):
        st = tag_completer.status()
        self.assertTrue(st["available"], "web/tag_completer.npz should exist and load cleanly")
        self.assertGreater(st["vocab"], 10000)

    def test_without_numpy_says_so_instead_of_crashing(self):
        """新裝的 Python 沒有 NumPy：回「用不了、因為 numpy」，不丟錯；裝好後同一個行程就能用（setup_tasks 在背景裝）。"""
        from unittest import mock

        with mock.patch.dict(sys.modules, {"numpy": None}):
            for need in (None, ["leaning forward"]):
                res = tag_completer.complete_level(["1girl"], need, rating="general", limit=5, chain=True)
                self.assertFalse(res["available"])
                self.assertEqual((res["reason"], res["items"]), ("numpy", []))
        res = tag_completer.complete_level(["1girl"], None, rating="general", limit=5, chain=True)
        self.assertTrue(res["available"] and res["items"])
        self.assertNotIn("reason", res)

    def test_office_context_understanding_and_guards(self):
        res = tag_completer.complete(
            ["1girl", "office lady", "glasses", "desk", "night"],
            heat="tease",
            rating="general",
            mode="balanced",
            limit=10,
        )
        self.assertTrue(res["ok"])
        self.assertTrue(res["available"])
        self.assertGreaterEqual(len(res["items"]), 8)
        tags = [it["tag"] for it in res["items"]]
        # Context-aware check: must understand office context (not classroom/full moon)
        self.assertTrue(
            any(t in tags for t in ("office", "computer", "monitor", "office chair", "chair")),
            f"Expected office context tags, got: {tags}",
        )
        # Never returns quality tags, character tags, or pool tags
        for it in res["items"]:
            self.assertNotEqual(it["section"], "quality")
            self.assertNotEqual(it["group"], "character")
            self.assertNotIn(it["tag"], {"1girl", "office lady", "glasses", "desk", "night"})
        # Never returns hard-banned words
        hb = hardban.load_hard_ban()
        for t in tags:
            self.assertNotIn(t.lower(), hb)

    def test_section_filter_and_exclusions(self):
        res_env = tag_completer.complete(
            ["1girl", "miko", "night", "snow", "lantern"],
            heat="tease",
            rating="general",
            section="env",
            mode="context",
            limit=8,
            exclude=["torii"],
        )
        self.assertGreaterEqual(len(res_env["items"]), 5)
        for it in res_env["items"]:
            self.assertEqual(it["section"], "env")
            self.assertNotEqual(it["tag"], "torii")

    def test_multi_person_never_suggests_solo(self):
        res = tag_completer.complete(
            ["1girl", "1boy", "onsen", "steam", "towel"],
            heat="flash",
            rating="sensitive",
            mode="safe",
            limit=12,
        )
        tags = {it["tag"] for it in res["items"]}
        self.assertNotIn("solo", tags)

    def test_single_boy_can_get_solo(self):
        # 池裡只有一個男生：跟單人女生一樣補得到 solo；多了女生就不補。
        ask = lambda pool: {it["tag"] for it in tag_completer.complete(pool, heat="tease", rating="general", mode="safe", limit=60)["items"]}
        self.assertIn("solo", ask(["1boy"]))
        self.assertNotIn("solo", ask(["1boy", "1girl"]))
        self.assertNotIn("solo", ask(["1boy", "couple"]))

    def test_chain_mode_coherent_and_mutex_safe(self):
        res = tag_completer.complete(
            ["1girl", "miko", "night"],
            heat="tease",
            rating="general",
            mode="context",
            limit=12,
            chain=True,
        )
        self.assertTrue(res["ok"])
        self.assertTrue(res["chain"])
        self.assertEqual(len(res["items"]), 12)
        tags = [it["tag"] for it in res["items"]]
        self.assertEqual(len(tags), len(set(tags)), "Chained results must be unique")
        self.assertEqual([it.get("step") for it in res["items"]], list(range(1, 13)))
        # Cross-section coverage check: 12 chained cards should cover >= 3 visual sections
        secs = {it["section"] for it in res["items"]}
        self.assertGreaterEqual(len(secs), 3, f"Expected balanced cross-section coverage, got {secs}")

    def test_reroll_seed_creates_distinct_coherent_variations(self):
        r0 = tag_completer.complete(["1girl", "office lady", "desk", "night"], heat="tease", rating="general", mode="context", limit=10, chain=True, seed=0)
        r1 = tag_completer.complete(["1girl", "office lady", "desk", "night"], heat="tease", rating="general", mode="context", limit=10, chain=True, seed=101)
        r2 = tag_completer.complete(["1girl", "office lady", "desk", "night"], heat="tease", rating="general", mode="context", limit=10, chain=True, seed=202)
        t0 = [it["tag"] for it in r0["items"]]
        t1 = [it["tag"] for it in r1["items"]]
        t2 = [it["tag"] for it in r2["items"]]
        self.assertNotEqual(t0, t1)
        self.assertNotEqual(t1, t2)
        rt = tag_completer.complete(
            ["1girl", "office lady", "desk", "night"],
            heat="tease",
            rating="general",
            mode="context",
            limit=10,
            chain=True,
            seed=303,
            temperature=1.18,
        )
        self.assertTrue(rt["ok"])
        self.assertEqual(len(rt["items"]), 10)
        self.assertNotEqual(t0, [it["tag"] for it in rt["items"]])

    def test_era_conditioning_and_mixed_compatibility(self):
        lex = tag_completer._load_lex_meta()
        r_mix = tag_completer.complete(["1girl", "night", "lantern"], heat="tease", rating="general", mode="context", limit=10, era="mixed")
        r_mod = tag_completer.complete(["1girl", "night", "street"], heat="tease", rating="general", mode="context", limit=10, era="modern")
        r_edo = tag_completer.complete(["1girl", "night", "lantern"], heat="tease", rating="general", mode="context", limit=10, era="edo")
        for res in (r_mix, r_mod, r_edo):
            self.assertTrue(res["ok"])
            self.assertGreaterEqual(len(res["items"]), 8)
        for it in r_mod["items"]:
            eras = lex.get(it["tag"].lower(), {}).get("era") or ["any"]
            self.assertTrue("any" in eras or "modern" in eras, f"modern era leaked incompatible tag {it['tag']}: {eras}")
        for it in r_edo["items"]:
            eras = lex.get(it["tag"].lower(), {}).get("era") or ["any"]
            self.assertTrue("any" in eras or "edo" in eras, f"edo era leaked incompatible tag {it['tag']}: {eras}")
        # Historical era in high-heat mode must still surface authentic era clothing (not hijacked by nun/jiangshi)
        for heat, rating in (("tease", "sensitive"), ("flash", "explicit"), ("sex", "explicit")):
            for chain in (False, True):
                r_ac = tag_completer.complete(["1girl"], heat=heat, rating=rating, mode="context", limit=20, era="ancient_china", chain=chain)
                ac_tags = {it["tag"].lower() for it in r_ac["items"]}
                for bad in ("nun", "traditional nun", "nun headdress", "habit", "jiangshi", "jiangshi costume", "qingdai guanmao"):
                    self.assertNotIn(bad, ac_tags, f"Unexpected {bad} in ancient_china/{heat}/chain={chain}: {sorted(ac_tags)}")
                if heat == "sex" and chain:
                    self.assertTrue(
                        bool(ac_tags & {"chinese clothes", "hanfu", "ruqun", "qixiong ruqun", "wide sleeves"}),
                        f"Expected authentic ancient_china clothing in sex mode, got: {sorted(ac_tags)}",
                    )

        # Opt-in intent: placing ofuda / jiangshi in pool re-enables jiangshi motif family
        r_ofuda = tag_completer.complete(["1girl", "ofuda"], heat="tease", rating="sensitive", mode="context", limit=25, era="ancient_china")
        self.assertTrue(r_ofuda["ok"])
        ofuda_tags = {it["tag"].lower() for it in r_ofuda["items"]}
        self.assertTrue(
            bool(ofuda_tags & {"jiangshi", "jiangshi costume", "qingdai guanmao", "ofuda on head", "ofuda on clothes"}),
            f"Expected jiangshi/ofuda motif to remain eligible when ofuda is in pool, got: {sorted(ofuda_tags)}",
        )

        # Edo and Ancient Greece must also reject nun family
        for era_chk in ("edo", "ancient_greece"):
            r_chk = tag_completer.complete(["1girl"], heat="sex", rating="explicit", mode="context", limit=20, era=era_chk)
            chk_tags = {it["tag"].lower() for it in r_chk["items"]}
            for bad in ("nun", "traditional nun", "nun headdress", "habit"):
                self.assertNotIn(bad, chk_tags)

    def test_era_policy_integrity_and_training_classifier(self):
        import numpy as np
        import era_policy as ep
        from scripts import train_tag_completer as ttc

        by_tag = tag_completer._load_lex_meta()["by_tag"]
        for era, tag_set in ep.HISTORICAL_STRONG_ANCHORS.items():
            for t in tag_set:
                self.assertIn(t, by_tag, f"Strong anchor missing from lexicon: {era}/{t}")
        for era, fams in ep.HISTORICAL_SUPPORT_FAMILIES.items():
            for fam, tag_set in fams.items():
                for t in tag_set:
                    self.assertIn(t, by_tag, f"Support anchor missing from lexicon: {era}/{fam}/{t}")
        for era, tag_set in ep.ERA_PREFERRED_CLOTHING.items():
            for t in tag_set:
                self.assertIn(t, by_tag, f"Preferred clothing missing from lexicon: {era}/{t}")
                eras = by_tag[t]["eras"]
                self.assertTrue(era in eras or "any" in eras, f"Preferred clothing {t} incompatible with {era}: {eras}")
        for era, buckets in ep.HISTORICAL_ARCHETYPES.items():
            for b_name, tag_set in buckets:
                for t in tag_set:
                    self.assertIn(t, by_tag, f"Archetype tag missing from lexicon: {era}/{b_name}/{t}")

        # Verify positive historical evidence classifier + Leave-One-Out sole anchor detection
        vocab = [
            "nun", "pelvic curtain", "side slit", "jiangshi", "qingdai guanmao",
            "jiangshi costume", "chinese clothes", "hanfu", "courtyard",
            "frills", "lace", "corset", "pillar", "stone floor",
            "ancient greek clothes", "cat hood", "black hood",
            "kimono", "white kimono", "tatami", "cellphone", "jeans",
            "guqin", "phoenix crown", "bonnet", "dress",
        ]
        v2i = {t: i for i, t in enumerate(vocab)}
        tag_era = np.zeros(len(vocab), dtype=np.int8)
        tag_era[v2i["cellphone"]] = 1
        tag_era[v2i["jeans"]] = 1
        ev = ttc.build_era_evidence_arrays(vocab, tag_era)

        cases = [
            (["nun", "pelvic curtain", "side slit"], 0, -1),               # mixed
            (["jiangshi", "qingdai guanmao"], 0, -1),                      # mixed
            (["jiangshi costume", "chinese clothes"], 0, -1),              # mixed (costume contamination)
            (["hanfu", "courtyard"], 2, v2i["hanfu"]),                     # ancient_china, SOLE anchor = hanfu
            (["hanfu", "guqin", "phoenix crown"], 2, -1),                  # ancient_china, corroborated (2 support fams -> NOT sole!)
            (["frills", "lace", "corset"], 0, -1),                         # mixed
            (["pillar", "stone floor"], 0, -1),                            # mixed
            (["ancient greek clothes"], 3, v2i["ancient greek clothes"]),  # ancient_greece, SOLE anchor
            (["cat hood", "black hood"], 0, -1),                           # mixed
            (["kimono", "white kimono"], 0, -1),                           # mixed (1 family)
            (["kimono", "tatami"], 5, -1),                                 # edo (2 support families -> NOT sole)
            (["bonnet", "dress"], 6, v2i["bonnet"]),                       # victorian, SOLE anchor = bonnet
            (["cellphone", "jeans"], 1, -1),                               # modern
            (["hanfu", "cellphone", "jeans"], 0, -1),                      # mixed (modern conflict)
        ]
        flat = np.array([v2i[t] for tags_c, _, _ in cases for t in tags_c], dtype=np.uint16)
        lens = np.array([len(tags_c) for tags_c, _, _ in cases], dtype=np.uint16)
        got_eras, got_sole, got_arch_w = ttc.classify_training_eras_detailed(flat, lens, ev)
        for (tags_c, exp_e, exp_s), act_e, act_s in zip(cases, got_eras.tolist(), got_sole.tolist()):
            self.assertEqual(act_e, exp_e, f"Case {tags_c}: expected era={exp_e}, got {act_e}")
            self.assertEqual(act_s, exp_s, f"Case {tags_c}: expected sole={exp_s}, got {act_s}")
        self.assertEqual(len(got_arch_w), len(cases))
        lp_era = ttc.compute_era_log_priors(
            flat, lens, got_eras, np.ones(len(cases), dtype=np.float32),
            len(vocab), np.full(len(vocab), 0.05, dtype=np.float32), tau=10.0,
        )
        self.assertEqual(lp_era.shape, (7, len(vocab)))
        self.assertTrue(np.isfinite(lp_era).all())

    def test_sex_mode_clothed_nude_alignment(self):
        lex = tag_completer._load_lex_meta()["by_tag"]
        full_nude = {t for t, info in lex.items() if info["section"] == "clothing" and info["layer"] == "skin"}
        garments = {t for t, info in lex.items() if info["section"] == "clothing" and info["layer"] in ("garment", "underwear")}
        # 1) Unclothed pool in sex mode: never proactively strips to full nude
        r_bed = tag_completer.complete(["1girl", "bedroom", "night"], heat="sex", rating="explicit", mode="context", limit=20, chain=True)
        for it in r_bed["items"]:
            self.assertNotIn(it["tag"].lower(), full_nude, f"Should not proactively add full nude: {it['tag']}")
        # 2) Beach 3-card sex chain: never mixes swimsuit + nude
        r_beach = tag_completer.complete(["beach", "1girl", "large breasts"], heat="sex", rating="explicit", mode="context", limit=20, chain=True)
        for it in r_beach["items"]:
            self.assertNotIn(it["tag"].lower(), full_nude, f"Should not add full nude alongside clothing: {it['tag']}")
        # 3) Explicit nude pool: never dresses character back in full garments
        r_nude = tag_completer.complete(["1girl", "nude", "bedroom", "night"], heat="sex", rating="explicit", mode="context", limit=12, chain=True)
        for it in r_nude["items"]:
            self.assertNotIn(it["tag"].lower(), garments, f"Should not add garment onto explicit nude pool: {it['tag']}")

    def test_partly_shared_era_is_compatible(self):
        """時代只要有一個共同的就相容（跟 engine.js 一樣），不必整份清單相同；完全沒有共同的才擠掉。"""
        meta = tag_completer._load_lex_meta()
        era = {t: i["era_specific"] for t, i in meta["by_tag"].items() if i["era_specific"] and not i["is_person"]}
        tags = sorted(era)[:400]
        shared = apart = 0
        for a in tags[::8]:
            for b in tags:
                if era[a] == era[b]:
                    continue
                kept = b in tag_completer._sim_apply_pin(meta, {b}, a, keep_mutex=True, companions=False)
                self.assertEqual(kept, not era[a].isdisjoint(era[b]), (a, sorted(era[a]), b, sorted(era[b])))
                shared, apart = shared + kept, apart + (not kept)
        self.assertGreater(shared, 0)
        self.assertGreater(apart, 0)

    def test_v5_action_retention_and_parent_dedup(self):
        # 1) Concrete object+action pairs must survive chain dedup (no collapse to bare "holding")
        r_umb = tag_completer.complete(["rain", "night", "umbrella"], rating="general", mode="balanced", limit=12, chain=True)
        umb_tags = [it["tag"].lower() for it in r_umb["items"]]
        self.assertIn("holding umbrella", umb_tags[:4], f"Expected 'holding umbrella' near top: {umb_tags[:8]}")
        self.assertNotIn("holding", umb_tags, f"Bare 'holding' should be suppressed once holding umbrella is picked: {umb_tags}")

        r_lan = tag_completer.complete(["snow", "lantern", "hanfu"], rating="general", era="ancient_china", mode="balanced", limit=12, chain=True)
        lan_tags = [it["tag"].lower() for it in r_lan["items"]]
        self.assertIn("holding lantern", lan_tags[:4], f"Expected 'holding lantern' near top: {lan_tags[:8]}")
        self.assertNotIn("holding", lan_tags, f"Bare 'holding' should be suppressed: {lan_tags}")

        r_book = tag_completer.complete(["library", "book", "glasses"], rating="general", mode="balanced", limit=12, chain=True)
        book_tags = [it["tag"].lower() for it in r_book["items"]]
        self.assertIn("holding book", book_tags[:5], f"Expected 'holding book' near top: {book_tags[:8]}")
        self.assertNotIn("holding", book_tags, f"Bare 'holding' should be suppressed: {book_tags}")

        # 2) More-generic parent of an existing concrete seed must still be suppressed
        r_chair = tag_completer.complete(["office chair", "desk"], rating="general", mode="balanced", limit=12, chain=True)
        chair_tags = [it["tag"].lower() for it in r_chair["items"]]
        self.assertNotIn("chair", chair_tags, f"Generic parent 'chair' should stay suppressed for 'office chair': {chair_tags}")

    def test_v5_batch_forward_matches_single_forward(self):
        import numpy as np

        m = tag_completer._load_model(tag_completer.MODEL_PATH)
        self.assertIsNotNone(m)
        if m.get("version", 1) not in (4, 5):
            return
        t2i = m["tag2idx"]
        s1 = [t2i[t] for t in ("1girl", "beach", "bikini") if t in t2i]
        s2 = [t2i[t] for t in ("1girl", "rain", "umbrella") if t in t2i]
        self.assertEqual(len(s1), len(s2))
        z1 = tag_completer._forward_v4(m, s1, 0, 0, 0, len(s1))
        z2 = tag_completer._forward_v4(m, s2, 0, 0, 0, len(s2))
        zb = tag_completer._forward_v4_batch(m, [s1, s2], 0, 0, 0, len(s1))
        self.assertEqual(zb.shape, (2, len(m["tags"])))
        self.assertLess(float(np.max(np.abs(zb[0] - z1))), 1e-4)
        self.assertLess(float(np.max(np.abs(zb[1] - z2))), 1e-4)

    def test_v5_oov_and_quality_conditioning(self):
        st = tag_completer.status()
        self.assertTrue(st["available"])
        if st["version"] < 5:
            return
        self.assertGreaterEqual(st["oovVocab"], 1000)
        self.assertTrue(st["hasQualityCond"])
        # OOV copyright/character anchor not in lexicon must steer predictions meaningfully
        r_ba = tag_completer.complete(["blue archive", "blue_archive"], rating="general", mode="balanced", limit=8, chain=True)
        self.assertTrue(r_ba["hasQualityCond"])
        self.assertEqual(r_ba["oovUsed"], 1)
        self.assertEqual(r_ba["oovTags"], ["blue archive"])
        ba_tags = [it["tag"].lower() for it in r_ba["items"]]
        self.assertIn("halo", ba_tags[:4], f"Expected OOV 'blue archive' to surface 'halo': {ba_tags}")
        # Quality conditioning ('top' vs 'neutral') runs cleanly and stays fast
        r_top = tag_completer.complete(["1girl", "night", "city"], rating="general", quality="top", mode="balanced", limit=10, chain=True)
        self.assertEqual(len(r_top["items"]), 10)
        self.assertLess(r_top["ms"], 500.0)
        # Explicit + heat="mixed" uses UNKNOWN_HEAT instead of contradictory (explicit + flash),
        # so 1girl + 1boy + large breasts is not trapped in groping/breast-grab spam.
        r_exp = tag_completer.complete(
            ["1girl", "1boy", "large breasts"], heat="mixed", rating="explicit", mode="balanced", limit=12, chain=True
        )
        exp_tags = [it["tag"].lower() for it in r_exp["items"]]
        self.assertNotIn("groping", exp_tags[:6], f"Explicit+mixed should not force flash groping: {exp_tags}")
        self.assertNotIn("grabbing another's breast", exp_tags[:6], f"Explicit+mixed should not force breast grab: {exp_tags}")
        # rating="free" uses UNKNOWN_RATING: innocent cafe stays cafe, explicit sex stays explicit!
        r_cafe = tag_completer.complete(
            ["1girl", "1boy", "cafe"], heat="mixed", rating="free", mode="balanced", limit=10, chain=True
        )
        cafe_tags = [it["tag"].lower() for it in r_cafe["items"]]
        self.assertNotIn("sex", cafe_tags[:6], f"Free rating on innocent cafe should not force R-18 sex: {cafe_tags}")
        self.assertNotIn("penis", cafe_tags[:6], f"Free rating on innocent cafe should not force penis: {cafe_tags}")
        # 不限制＋另外選的分級（picked_rating）：只換模型讀到的分級，不擋牌；沒給、給錯、或分級不是 free，跟以前一樣。
        import numpy as np

        m = tag_completer._load_model(tag_completer.MODEL_PATH)
        rows = m["rating_emb"]
        self.assertEqual(len(rows), 8)
        if m["version"] < 6:
            for half, full in ((5, 0), (6, 1), (7, 2)):
                np.testing.assert_allclose(rows[half], (rows[full] + rows[4]) / 2, atol=1e-6)
        else:
            # V6/V8a：5..7 是原生訓練的上限分級槽（cap<=s/q/e），不再是均值補丁。
            fake_mean = (rows[:3] + rows[4:5]) / 2
            self.assertFalse(np.allclose(rows[5:8], fake_mean, atol=1e-3))
        asked = []
        real = tag_completer._v4_queries

        def spy(m_, heat_, rating_, *rest):
            asked.append(rating_)
            return real(m_, heat_, rating_, *rest)

        def fill(rating, picked=None, picked_full=False):
            asked.clear()
            kw = {} if picked is None else {"picked_rating": picked, **({"picked_full": True} if picked_full else {})}
            res = tag_completer.complete(["1girl", "large breasts"], heat="mixed", rating=rating, limit=20, chain=True, seed=101, reroll=True, **kw)
            return [it["tag"] for it in res["items"]], set(asked)

        tag_completer._v4_queries = spy
        try:
            plain = fill("free")
            self.assertEqual(plain[1], {4})
            self.assertEqual(fill("free", "nope"), plain)
            cap_pairs = (("general", 0), ("sensitive", 5), ("questionable", 6), ("explicit", 7)) if m["version"] >= 6 else (("general", 5), ("sensitive", 6), ("questionable", 7), ("explicit", 3))
            for picked, row in cap_pairs:
                got, seen = fill("free", picked)
                self.assertEqual((seen, len(got)), ({row}, 20), picked)
            for picked, row in (("general", 0), ("sensitive", 1), ("questionable", 2), ("explicit", 3)):
                got, seen = fill("free", picked, picked_full=True)
                self.assertEqual((seen, len(got)), ({row}, 20), f"full:{picked}")
            self.assertEqual(fill("general", "explicit"), fill("general"))
        finally:
            tag_completer._v4_queries = real
        # rating="sensitive" + heat="mixed" keeps hanfu clean without forcing see-through flash
        r_sens = tag_completer.complete(
            ["1girl", "hanfu"], heat="mixed", rating="sensitive", era="ancient_china", mode="balanced", limit=10, chain=True
        )
        sens_tags = [it["tag"].lower() for it in r_sens["items"]]
        self.assertNotIn("see-through clothes", sens_tags[:5], f"Sensitive+mixed should not force flash see-through: {sens_tags}")

    def test_v55_oov_priority_and_cap(self):
        m = tag_completer._load_model(tag_completer.MODEL_PATH)
        self.assertIsNotNone(m)
        if m.get("version", 1) < 5 or not m.get("oov_tags"):
            return
        sample_oov = list(m["oov_tags"][:12])
        # 1) Small formal pool + 12 OOV tags -> matched=12, fed capped to 8
        r_cap = tag_completer.complete(["1girl", "night", *sample_oov], rating="general", limit=6, chain=False)
        self.assertEqual(r_cap["oovMatched"], 12)
        self.assertEqual(r_cap["oovUsed"], 8)
        self.assertEqual(len(r_cap["oovTags"]), 8)

        # 2) Long formal pool (76 formal tags) + 12 OOV tags -> ALL 76 formal tags preserved, OOV gets only remaining 4 slots
        formal_76 = list(range(76))
        oov_12 = list(range(12))
        parts, n_tok = tag_completer._v4_tokens_matrix(m, formal_76, n_anchors=76, oov_idxs=oov_12)
        self.assertEqual(n_tok, 80)
        self.assertEqual(parts[0].shape[0], 76, "Formal anchor tags must never be truncated by OOV tokens")
        self.assertEqual(parts[1].shape[0], 4, "OOV tokens must take only the remaining budget after formal tags")

    def test_v55_no_humans_and_companion_rules(self):
        meta = tag_completer._load_lex_meta()
        by_tag = meta["by_tag"]
        # 1) User pinned 'no humans' -> zero person-dependent tags suggested
        r_nh = tag_completer.complete(["no humans", "forest"], rating="general", mode="balanced", limit=16, chain=True, era_mix=True)
        for it in r_nh["items"]:
            info = by_tag[it["tag"].lower()]
            self.assertFalse(info["is_person"], f"no humans pool suggested person tag: {it['tag']}")
        # 2) Piano with companions=True implies indoors -> never suggests outdoors
        r_piano = tag_completer.complete(["piano"], rating="general", heat="tease", mode="balanced", limit=16, chain=True, seed=303, companions=True, era_mix=True)
        piano_tags = [it["tag"].lower() for it in r_piano["items"]]
        self.assertNotIn("outdoors", piano_tags, f"piano (implies indoors) must not suggest outdoors: {piano_tags}")
        # 3) Main-slot avoid keeps rotating themes cleanly across consecutive rerolls (no single-slot monopoly)
        avoid_win: list[str] = []
        paizuri_hits = 0
        for sd in range(100, 110):
            r_rot = tag_completer.complete(
                ["1girl", "1boy", "huge breasts"],
                heat="mixed",
                rating="explicit",
                mode="balanced",
                limit=15,
                chain=True,
                seed=sd,
                temperature=1.18,
                avoid=avoid_win,
            )
            tags_r = [it["tag"].lower() for it in r_rot["items"]]
            if any("paizuri" in t for t in tags_r):
                paizuri_hits += 1
            mains_r = [t for t in tags_r if by_tag.get(t, {}).get("mutex") in tag_completer._MAIN_AVOID_MUTEX]
            avoid_win = list(dict.fromkeys([*mains_r, *tags_r[:8], *avoid_win]))[:24]
        self.assertLessEqual(paizuri_hits, 5, f"Expected main-slot avoid to prevent paizuri monopoly (got {paizuri_hits}/10)")

    def test_v55_cross_language_js_parity_and_replay(self):
        import json
        import shutil
        import subprocess

        node_bin = shutil.which("node")
        engine_js = ROOT / "web" / "engine.js"
        if not node_bin or not engine_js.is_file():
            self.skipTest("node or web/engine.js unavailable")

        meta = tag_completer._load_lex_meta()
        by_tag = meta["by_tag"]

        # Part A: Generate 60 batches (12 prompts x 5 seeds x 16 tags = 960 candidates) + 6 rule-mode stress cases
        replay_prompts = [
            (["rain", "night", "umbrella"], "mixed", True, "general", "tease", False, True),
            (["library", "book", "glasses"], "mixed", True, "general", "tease", False, True),
            (["beach", "sunset", "ocean"], "mixed", True, "general", "tease", False, True),
            (["coffee", "cafe", "window"], "mixed", True, "general", "tease", False, True),
            (["forest"], "mixed", True, "general", "tease", False, True),
            (["piano"], "mixed", True, "general", "tease", False, True),
            (["snow"], "mixed", True, "general", "tease", False, True),
            (["cityscape"], "mixed", True, "general", "tease", False, True),
            (["guitar"], "mixed", True, "general", "tease", False, True),
            (["blue archive"], "mixed", True, "general", "tease", False, True),
            (["snow", "lantern", "hanfu"], "ancient_china", False, "general", "tease", False, True),
            (["train station", "rain"], "modern", False, "general", "tease", False, True),
        ]
        seeds = [0, 101, 202, 303, 404]
        batches = []
        for pool_in, era_v, era_mix_v, rating_v, heat_v, keep_mtx_v, comp_v in replay_prompts:
            avoid_prev: list[str] = []
            for sd in seeds:
                res = tag_completer.complete(
                    pool_in,
                    rating=rating_v,
                    heat=heat_v,
                    era=era_v,
                    mode="balanced",
                    limit=16,
                    chain=True,
                    refine=True,
                    seed=sd,
                    avoid=avoid_prev,
                    keep_mutex=keep_mtx_v,
                    companions=comp_v,
                    era_mix=era_mix_v,
                )
                cands = [it["tag"] for it in res["items"]]
                avoid_prev = cands[:16]
                batches.append({
                    "pool": pool_in,
                    "cands": cands,
                    "opts": {"eraMix": era_mix_v, "keepMutex": keep_mtx_v, "companions": comp_v},
                    "seed": sd,
                })

        extra_cases = [
            (["no humans", "forest"], "mixed", True, "general", "tease", False, True, 0),
            (["1girl", "1boy", "large breasts"], "mixed", True, "explicit", "mixed", False, True, 0),
            (["1girl", "hanfu"], "ancient_china", False, "sensitive", "mixed", False, True, 101),
            (["piano"], "mixed", True, "general", "tease", False, False, 303),
            (["1girl", "long hair"], "mixed", True, "general", "tease", True, True, 202),
        ]
        for pool_in, era_v, era_mix_v, rating_v, heat_v, keep_mtx_v, comp_v, sd in extra_cases:
            res = tag_completer.complete(
                pool_in,
                rating=rating_v,
                heat=heat_v,
                era=era_v,
                mode="balanced",
                limit=16,
                chain=True,
                refine=True,
                seed=sd,
                keep_mutex=keep_mtx_v,
                companions=comp_v,
                era_mix=era_mix_v,
            )
            batches.append({
                "pool": pool_in,
                "cands": [it["tag"] for it in res["items"]],
                "opts": {"eraMix": era_mix_v, "keepMutex": keep_mtx_v, "companions": comp_v},
                "seed": sd,
            })

        py_person = {t: info["is_person"] for t, info in by_tag.items()}
        py_siblings = {t: sorted(tag_completer._mutex_siblings(meta, t)) for t in by_tag}

        js_script = r"""
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const input = JSON.parse(readFileSync(0, "utf8"));
const eng = await import(pathToFileURL(input.enginePath).href);
const raw = JSON.parse(readFileSync(input.lexPath, "utf8"));
const lex = eng.indexLexicon(raw);

const personDiffs = [];
const sibDiffs = [];
for (const item of raw.tags) {
  const norm = item.tag.trim().toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ");
  const jsP = eng.isPersonTag(lex, item.tag);
  if (input.pyPerson[norm] !== jsP) {
    personDiffs.push({ tag: item.tag, py: input.pyPerson[norm], js: jsP });
  }
  const jsSibs = eng.mutexSiblings(lex, item.tag)
    .map((s) => s.trim().toLowerCase().replace(/_/g, " ").replace(/\s+/g, " "))
    .sort();
  const pySibs = input.pySiblings[norm] || [];
  if (jsSibs.length !== pySibs.length || jsSibs.some((v, i) => v !== pySibs[i])) {
    sibDiffs.push({ tag: item.tag, pyLen: pySibs.length, jsLen: jsSibs.length });
  }
}

let totalCands = 0;
const evictions = [];
for (const b of input.batches) {
  let pinned = new Set();
  let banned = new Set();
  for (const t of b.pool) {
    if (!lex.byTag.has(t)) continue;
    ({ pinned, userBanned: banned } = eng.applyPin(lex, pinned, banned, t, b.opts));
  }
  for (let i = 0; i < b.cands.length; i++) {
    const c = b.cands[i];
    totalCands++;
    if (!lex.byTag.has(c)) {
      evictions.push({ pool: b.pool, seed: b.seed, step: i + 1, cand: c, reason: "not_in_lex" });
      continue;
    }
    const prev = [...pinned];
    const next = eng.applyPin(lex, pinned, banned, c, b.opts);
    const lost = prev.filter((x) => !next.pinned.has(x));
    if (lost.length) {
      evictions.push({ pool: b.pool, seed: b.seed, step: i + 1, cand: c, lost, opts: b.opts });
    } else {
      pinned = next.pinned;
      banned = next.userBanned;
    }
  }
}

process.stdout.write(JSON.stringify({
  checkedTags: raw.tags.length,
  personDiffs: personDiffs.slice(0, 10),
  sibDiffs: sibDiffs.slice(0, 10),
  totalCands,
  evictionCount: evictions.length,
  evictions: evictions.slice(0, 10),
}));
"""
        payload = {
            "enginePath": str(engine_js),
            "lexPath": str(tag_completer.LEXICON_PATH),
            "pyPerson": py_person,
            "pySiblings": py_siblings,
            "batches": batches,
        }
        proc = subprocess.run(
            [node_bin, "--input-type=module", "-e", js_script],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            check=True,
        )
        rep = json.loads(proc.stdout)
        self.assertGreater(rep["checkedTags"], 5000)
        self.assertEqual(rep["personDiffs"], [], f"isPersonTag mismatch between Python and engine.js: {rep['personDiffs']}")
        self.assertEqual(rep["sibDiffs"], [], f"mutexSiblings mismatch between Python and engine.js: {rep['sibDiffs']}")
        self.assertGreaterEqual(rep["totalCands"], 900)
        self.assertEqual(rep["evictionCount"], 0, f"JS applyPin evictions detected: {rep['evictions']}")

    def _rerolls(self, starters, reroll, seeds=(101, 202, 303, 404, 505), **kw):
        opts = dict(heat="tease", rating="general", chain=True, limit=16, **kw)
        last = [it["tag"] for it in tag_completer.complete(starters, **opts)["items"]][:12]
        avoid: list[str] = []
        out = []
        for seed in seeds:
            avoid = list(dict.fromkeys([*last, *avoid]))[:40]
            last = [it["tag"] for it in tag_completer.complete(starters, seed=seed, avoid=avoid, reroll=reroll, **opts)["items"]][:12]
            out.append(last)
        return out

    def test_v6_reroll_repeats_less_than_v55(self):
        """「換一批」：相鄰兩批的重複（不算人數牌）要明顯比 v5.5 少。"""
        import reroll_policy

        by_tag = tag_completer._load_lex_meta()["by_tag"]

        def repeats(batches):
            seen = [{t for t in b[:10] if not reroll_policy.is_headcount(t, by_tag[t])} for b in batches]
            return sum(len(a & b) for a, b in zip(seen, seen[1:]))

        old = new = 0
        for starters in (["fishing"], ["shrine"], ["1girl", "school uniform", "classroom"], ["holding umbrella"]):
            old += repeats(self._rerolls(starters, False))
            new += repeats(self._rerolls(starters, True))
        self.assertLess(new, old * 0.75, f"V6 reroll should repeat less (v5.5={old}, V6={new})")

    def test_v6_reroll_keeps_theme_without_restating_it(self):
        for batch in self._rerolls(["riding bicycle"], True):
            self.assertNotEqual(batch[0], "bicycle", "第 1 張不該只是重講起手牌")
        # 黑髮＋貓 → 黑貓不是重講（字要全落在同一張起手牌裡才算）
        import reroll_policy

        meta = tag_completer._load_lex_meta()
        by_tag = meta["by_tag"]
        pol = reroll_policy.RerollPolicy(["black hair", "cat"], [], by_tag, lambda t: tag_completer._imply_chain(meta, t))
        self.assertFalse(pol.restates("black cat", by_tag["black cat"]))

    def test_v6_reroll_blocks_rival_instruments_and_lettering(self):
        for batch in self._rerolls(["playing piano"], True, seeds=(101, 202, 303, 404, 505, 606, 707, 808)):
            self.assertTrue({"guitar", "violin", "drum", "artist name", "signature"}.isdisjoint(batch), batch)

    def test_v6_reroll_is_opt_in(self):
        """首批、平行模式、沒帶 reroll 的呼叫（自動連抽）都不受影響。"""
        tags = lambda r: [it["tag"] for it in r["items"]]  # noqa: E731
        base = dict(heat="tease", rating="general", limit=16)
        run = tag_completer.complete
        self.assertEqual(tags(run(["beach"], chain=True, **base)), tags(run(["beach"], chain=True, reroll=True, **base)))
        av = dict(seed=7, avoid=["sand", "ocean", "1girl"])
        self.assertEqual(tags(run(["beach"], **base, **av)), tags(run(["beach"], reroll=True, **base, **av)))

    def test_v6_reroll_edge_inputs(self):
        for starters, kw in (
            ([], {}),
            (["not a real card"], {}),
            (["1girl"], {"section": "clothing"}),
            (["1girl"], {"section": "env"}),
            (["blue archive"], {}),
        ):
            res = tag_completer.complete(starters, heat="tease", rating="general", chain=True, limit=16, seed=9, avoid=["smile"], reroll=True, **kw)
            self.assertGreaterEqual(len(res["items"]), 8, (starters, kw))

    def test_v65_scene_memory_counts_combinations_and_expires(self):
        import reroll_policy

        by_tag = tag_completer._load_lex_meta()["by_tag"]
        history = [["black hair", "forest", "from above", "forest"], ["beach", "wide shot"]]
        history += [[] for _ in range(10)] + [["shrine"]]
        pol = reroll_policy.RerollPolicy([], ["forest", "from above"], by_tag, lambda _: (), history)
        self.assertEqual(pol.last_second, "forest")
        self.assertEqual(pol.frequency["forest"], 1)
        self.assertNotIn("shrine", pol.frequency)
        self.assertNotIn("black hair", pol.frequency)
        score = lambda t: pol.adjustment(t, by_tag[t], 3, 0.0)
        before = score("from above")
        self.assertEqual(before, score("wide shot"))
        pol.record("forest", by_tag["forest"])
        self.assertLess(score("from above"), score("wide shot"))
        self.assertEqual(before, score("wide shot"))

    def test_v65_protects_explicit_intent(self):
        import reroll_policy

        by_tag = tag_completer._load_lex_meta()["by_tag"]
        def policy(*pool):
            return reroll_policy.RerollPolicy(list(pool), ["tree"], by_tag, lambda _: ())

        bike = policy("1girl", "riding bicycle")
        for a, b in (("riding bicycle", "running"), ("swimming", "walking"),
                     ("solo", "couple"), ("white background", "road")):
            self.assertTrue(bike.conflicts(a, {b}))
            self.assertTrue(bike.conflicts(b, {a}))
        self.assertFalse(bike.conflicts("walking", {"2girls", "riding bicycle"}))
        self.assertTrue(bike.conflicts("1boy", {"1girl", "solo"}))
        self.assertTrue(bike.conflicts("solo", {"1girl", "1other"}))
        self.assertFalse(bike.conflicts("1boy", {"solo"}))
        creature = "pokemon (creature)"
        self.assertTrue(bike.blocked(creature, by_tag[creature]))
        self.assertFalse(policy("riding pokemon").blocked(creature, by_tag[creature]))
        self.assertFalse(policy("playing instrument").blocked("instrument", by_tag["instrument"]))
        for t in ("instrument", "playing instrument"):
            self.assertTrue(policy("playing piano").blocked(t, by_tag[t]))

    def test_v65_rating_and_mode_isolation(self):
        import reroll_policy

        by_tag = tag_completer._load_lex_meta()["by_tag"]
        recent = ["forest", "1girl", "black hair"]
        avoid = recent + ["beach"]

        def policy(rating, mode, heat="mixed"):
            return reroll_policy.RerollPolicy(
                ["1girl", "mature female", "office"], avoid, by_tag, lambda _: (), [recent],
                rating=rating, mode=mode, heat=heat,
            )

        def penalty(p, tag):
            return p.repeat_penalty(tag, by_tag[tag], 0.0)

        normal = policy("general", "balanced")
        for rating in ("general", "safe", "sfw"):
            for mode in ("safe", "balanced", "context"):
                p = policy(rating, mode)
                self.assertFalse(p.cast_only)
                self.assertEqual(penalty(p, "forest"), reroll_policy.REPEAT_PENALTY)
        for rating in ("sensitive", "explicit", "free", "questionable", "any", "mixed"):
            penalties = []
            for mode in ("safe", "balanced", "context"):
                p = policy(rating, mode)
                self.assertIn("mature female", p.cast_only)
                self.assertNotIn("office", p.cast_only)
                self.assertGreater(penalty(p, "black hair"), penalty(normal, "black hair"))
                self.assertEqual(penalty(p, "beach"), penalty(normal, "beach"))
                self.assertEqual(penalty(p, "1girl"), 0.0)
                self.assertTrue(p.conflicts("hug from behind", {"solo"}))
                self.assertTrue(p.conflicts("solo", {"hug from behind"}))
                self.assertFalse(p.conflicts("hug from behind", {"couple"}))
                penalties.append(penalty(p, "forest"))
            self.assertGreater(penalties[0], penalties[1])
            self.assertGreater(penalties[1], penalties[2])

        act, info = next((t, v) for t, v in by_tag.items() if v["mutex"] == "sex_act")
        for rating in ("general", "sensitive", "explicit", "free"):
            def score(heat):
                return policy(rating, "context", heat).adjustment(act, info, 3, 0.0)
            if rating == "explicit":
                self.assertGreater(score("sex"), score("mixed"))
            else:
                self.assertEqual(score("sex"), score("mixed"))

    def test_v65_rating_rerolls(self):
        pool = ["1girl", "mature female", "solo", "balcony", "night"]
        meta = tag_completer._load_lex_meta()["by_tag"]
        for rating, cap in (("sensitive", 1), ("explicit", 2), ("free", 2)):
            opts = dict(chain=True, limit=25, rating=rating, heat="mixed", mode="context")
            def draw(**extra):
                return [it["tag"] for it in tag_completer.complete(pool, **opts, **extra)["items"]]
            initial = draw(reroll=True)
            self.assertEqual(initial, draw(reroll=False))
            opts.update(avoid=initial, seed=84392, scene_history=[initial], reroll=True)
            batch = draw()
            self.assertEqual(len(set(batch)), 25)
            self.assertEqual(batch, draw())
            self.assertTrue(all(meta[t]["heat_lv"] <= cap and not meta[t]["needs_company"] for t in batch))

    def test_v65_long_chain_replay_and_isolation(self):
        history = [["forest", "wide shot"], ["shrine", "from above"]]
        opts = dict(mode="context", rating="general", chain=True, seed=704, avoid=history[0],
                    reroll=True, limit=50, exclude=["smile"], scene_history=history)
        def run(**changes):
            result = tag_completer.complete(["1girl", "solo", "playing piano"], **{**opts, **changes})
            return [i["tag"] for i in result["items"]]

        first = run()
        self.assertEqual(len(set(first)), 50)
        self.assertTrue({"instrument", "playing instrument", "smile", "couple", "guitar"}.isdisjoint(first))
        run(scene_history=[["cat", None, {}], None, "invalid"])
        self.assertEqual(first, run())
        for changes in (dict(seed=0), dict(avoid=[]), dict(chain=False), dict(reroll=False)):
            self.assertEqual(run(**changes), run(scene_history=None, **changes))

    def test_v65_piano_survives_modern_era_and_refinement(self):
        for era in ("modern", "mixed", "victorian"):
            opts = dict(mode="context", rating="general", chain=True, limit=30, reroll=True, era=era)
            pool = ["1girl", "playing piano"]
            initial = [it["tag"] for it in tag_completer.complete(pool, **opts)["items"]]
            opts.update(seed=377472379, avoid=initial, scene_history=[initial])
            result = tag_completer.complete(pool, **opts)
            instruments = {"piano", "grand piano"}
            self.assertTrue(instruments.intersection(it["tag"] for it in result["items"]), era)
            excluded = tag_completer.complete(pool, exclude=sorted(instruments), **opts)
            self.assertTrue(instruments.isdisjoint(it["tag"] for it in excluded["items"]))

    def test_v65_engine_focus_only_uses_current_pins(self):
        def run(focus):
            result = tag_completer.complete(
                ["1girl", "fishing", "red dress", "long hair", "forest"], focus_tags=focus,
                seed=9001, mode="context", rating="general", limit=25, avoid=["smile", "day"],
                chain=True, reroll=True, exclude=["tree"],
            )
            return [it["tag"] for it in result["items"]]

        baseline = run(None)
        self.assertEqual(baseline, run(["1girl", "guitar"]))
        focused = run(["fishing"])
        self.assertNotEqual(baseline, focused)
        self.assertNotIn("tree", focused)
        self.assertEqual(focused, run(["fishing", "guitar", "fishing"]))

    def test_v65_engine_first_opens_with_the_users_theme(self):
        import reroll_policy

        by_tag = tag_completer._load_lex_meta()["by_tag"]
        implies = lambda t: tag_completer._imply_chain(tag_completer._load_lex_meta(), t)
        pool = ["1girl", "fishing", "maid", "maid headdress", "long hair"]
        pol = reroll_policy.RerollPolicy(pool, ["tree"], by_tag, implies)
        self.assertTrue(pol.related("maid apron", by_tag["maid apron"]))
        pol = reroll_policy.RerollPolicy(pool, ["tree"], by_tag, implies)
        pol.focus = ["fishing"]
        self.assertFalse(pol.related("maid apron", by_tag["maid apron"]))
        self.assertTrue(pol.related("fishing rod", by_tag["fishing rod"]))
        # 引擎剛好抽到吉他：第一張仍要補煮飯的牌，不是另一把樂器。
        for seed in range(1, 5):
            res = tag_completer.complete(["1girl", "cooking", "school uniform", "guitar", "black hair"], focus_tags=["1girl", "cooking"],
                                         seed=seed, mode="context", rating="general", limit=12, avoid=["smile", "day"], chain=True, reroll=True)
            first = res["items"][0]["tag"]
            self.assertNotEqual(by_tag[first]["sub"], "obj_music", (seed, first))

    def test_missing_model_graceful_fallback(self):
        res = tag_completer.complete(
            ["1girl"],
            model_path=ROOT / "web" / "__does_not_exist__.npz",
            darkroom_path=ROOT / "data" / "__does_not_exist__.npz",
        )
        self.assertTrue(res["ok"])
        self.assertFalse(res["available"])
        self.assertEqual(res["items"], [])


class TestSmartFillV7(unittest.TestCase):
    """V7（scene_plan.py）：先比較幾種整體畫面再補牌。只能影響排序，資格跟 V6.5 相同。"""

    HISTORY = [["beach", "from side", "sunset"]]

    @classmethod
    def setUpClass(cls):
        import scene_plan

        cls.sp = scene_plan
        cls.by_tag = tag_completer._load_lex_meta()["by_tag"]

    def fill(self, pool, limit=30, v7=True, **kw):
        opts = dict(mode="context", rating="general", heat="tease", chain=True, reroll=True, limit=limit, seed=77,
                    avoid=["smile", "tree"], scene_history=self.HISTORY)
        opts.update(kw)
        if v7:
            opts["plan"] = self.sp.Config()
        return [it["tag"] for it in tag_completer.complete(pool, **opts)["items"]]

    def test_changes_every_rating_and_repeats_exactly(self):
        for rating in ("general", "sensitive", "explicit", "free"):
            heat = "tease" if rating == "general" else "mixed"
            got = self.fill(["1girl", "mature female", "library"], rating=rating, heat=heat)
            self.assertEqual(got, self.fill(["1girl", "mature female", "library"], rating=rating, heat=heat))
            self.assertNotEqual(got, self.fill(["1girl", "mature female", "library"], v7=False, rating=rating, heat=heat), rating)

    def test_only_chain_whole_hand_fills_use_it(self):
        for kw in (dict(chain=False), dict(section="env"), dict(reroll=False)):
            self.assertEqual(self.fill(["1girl", "fishing"], **kw), self.fill(["1girl", "fishing"], v7=False, **kw), kw)
        self.assertEqual(self.fill([], seed=5), self.fill([], seed=5, v7=False))

    def test_first_batch_is_the_same_every_time(self):
        first = dict(seed=0, reroll=False, avoid=[], scene_history=[])
        got = self.fill(["1girl", "fishing", "night"], **first)
        self.assertEqual(got, self.fill(["1girl", "fishing", "night"], **first))
        self.assertNotEqual(got, self.fill(["1girl", "fishing", "night"], v7=False, **first))

    def test_every_v65_limit_still_holds(self):
        import random

        banned = {tag_completer._norm(t) for t in hardban.load_hard_ban()} | set(tag_completer._load_lex_meta()["banned"])
        rng = random.Random(5)
        pool = [t for t, i in self.by_tag.items() if i["heat_lv"] == 0 and i["section"] in ("env", "clothing", "pose", "feature") and t not in banned]
        for n in range(48):
            rating, top = (("general", 0), ("sensitive", 1), ("explicit", 2), ("free", 2))[n % 4]
            hand = ["1girl", "mature female", *rng.sample(pool, rng.randint(1, 3))]
            skip = self.fill(hand, 12, rating=rating)[:4]
            limit = rng.choice([5, 12, 30, 50])
            got = self.fill(hand, limit, rating=rating, heat="mixed", seed=rng.randrange(1, 2**31), exclude=skip)
            self.assertEqual(len(set(got)), limit, hand)
            self.assertTrue(set(got).isdisjoint(banned | set(skip) | set(hand)), hand)
            self.assertTrue(all(self.by_tag[t]["heat_lv"] <= top for t in got), (rating, hand))

    def test_plain_background_list_matches_the_engine(self):
        """純色背景跟哪些牌放不到一起：兩邊各有一份名單，逐張拿引擎的 contradictions 對（2026-12-24）。"""
        import json
        import shutil
        import subprocess

        node = shutil.which("node")
        if not node:
            self.skipTest("node unavailable")
        code = (
            'import{readFileSync}from"node:fs";import{pathToFileURL}from"node:url";'
            "const[e,l]=process.argv.slice(1);const m=await import(pathToFileURL(e).href);"
            'const d=JSON.parse(readFileSync(l,"utf8"));const lex=m.indexLexicon(d);const b="white background";'
            'const hit=(x,y)=>m.contradictions(lex,[x,y]).some((c)=>c[0]==="background");'
            'process.stdout.write(JSON.stringify({clash:d.tags.filter((i)=>i.mutex!=="background"&&hit(b,i.tag)).map((i)=>i.tag),'
            'bg:d.tags.map((i)=>i.tag).filter((t)=>t!=="starry sky"&&hit(t,"starry sky"))}));'
        )
        run = subprocess.run([node, "--input-type=module", "-e", code, str(ROOT / "web" / "engine.js"), str(tag_completer.LEXICON_PATH)],
                             capture_output=True, check=True)
        js = json.loads(run.stdout)
        meta = tag_completer._load_lex_meta()
        self.assertGreater(len(js["clash"]), 100)
        self.assertEqual({tag_completer._norm(t) for t in js["clash"]}, set(meta["bg_clash"]))
        self.assertEqual({tag_completer._norm(t) for t in js["bg"]}, set(meta["bg_tags"]))

    def test_plain_background_stays_away_from_scenery(self):
        """白背景跟傢俱、星空不補在同一張；附帶的牌也算，張數照樣補滿。自己放的兩張打架不管。"""
        meta = tag_completer._load_lex_meta()
        bg, clash = meta["bg_tags"], meta["bg_clash"]
        for hand in (["1girl"], ["1girl", "white background"], ["1girl", "bed"], ["1girl", "white background", "starry sky"]):
            for section, limit in (("env", 19), ("all", 12)):
                for seed in range(1, 4):
                    got = self.fill(hand, limit, section=section, seed=seed, rating="explicit", heat="mixed", avoid=[], scene_history=[])
                    self.assertEqual(len(got), limit, (hand, section, seed))
                    added = set(got).union(*(tag_completer._imply_chain(meta, t) for t in got)) - set(hand)
                    both = added | set(hand)
                    if both & bg:
                        self.assertFalse(added & clash, (hand, section, seed))
                    if both & clash:
                        self.assertFalse(added & bg, (hand, section, seed))
        # 拿蠟燭會帶出蠟燭（場景的光）：有純色背景就不補。
        self.assertEqual(self.fill(["1girl"], only={"holding candle"}), ["holding candle"])
        self.assertEqual(self.fill(["1girl", "white background"], only={"holding candle"}), [])

    def test_batch_a_direct_fill(self):
        explicit = {"breast milk", "paizuri gesture", "ass ripple", "pov crotch", "frontless outfit", "groping"}
        for rating in ("general", "sensitive", "questionable"):
            self.assertEqual(self.fill(["1girl"], only=explicit, rating=rating), [])
        self.assertEqual(self.fill(["1girl"], only={"seikan hikou"}), [])
        self.assertEqual(self.fill(["1girl"], only={"whipped cream"}), [])
        self.assertEqual(self.fill(["cake"], only={"whipped cream"}), ["whipped cream"])

    def test_scenery_stays_empty_of_people(self):
        for seed in range(1, 5):
            self.assertFalse([t for t in self.fill(["no humans", "forest"], seed=seed) if self.by_tag[t]["is_person"]])

    def test_odd_input_does_not_break_it(self):
        big = ["1girl", "library", *[t for t, i in self.by_tag.items() if i["section"] == "env" and i["group"] == "other" and i["heat_lv"] == 0][:90]]
        self.fill(big, 12)
        self.fill(["not a tag"])
        self.assertEqual(len(self.fill(["1girl", "rain"], scene_history=[None, 3, [1, None, {}], "x", ["beach"] * 300])), 30)

    def test_everyday_cards_come_back_when_missing(self):
        """第五版修過的問題：微笑這類常見牌一度完全補不出來。"""
        def smiles(avoid, history):
            return sum("smile" in self.fill(["1girl", "fishing"], seed=s, avoid=avoid, scene_history=[history] * 6) for s in range(1, 13))
        self.assertGreater(smiles([], ["fishing rod", "water"]), smiles(["smile"], ["smile", "water"]))

    def test_few_cards_do_not_plan_a_picture(self):
        """極少張數，或引擎已經抽好牌（引擎先）時不另外構思畫面；V8.5 在 4～12 張短手恢復 1 張骨架構想。"""
        is_v6 = (tag_completer._load_model(tag_completer.MODEL_PATH) or {}).get("version", 0) >= 6
        for extra, limit, planned in (([], 3, 0), ([], 12, 1 if is_v6 else 0), ([], 16, 1), (["maid", "long hair"], 30, 0)):
            log = {}
            self.fill(["1girl", "fishing", *extra], limit, focus_tags=["1girl", "fishing"] if extra else None, plan_log=log)
            self.assertEqual(len(log.get("chosen", [])), planned, (extra, limit))

    def test_chosen_level_is_always_there(self):
        """只亮走光時每張都要有走光牌；沒指定時跟原本一模一樣。"""
        want = [t for t, i in self.by_tag.items() if i["section"] == "pose" and i["group"] == "flash"]
        base = dict(heat="flash", rating="explicit", chain=True, temperature=1.18, reroll=True, limit=12, plan=self.sp.Config())
        first, past = set(), []
        for seed in range(1, 13):
            pins = ["1girl"] if seed % 2 else []
            items = tag_completer.complete_level(pins, want, seed=seed, avoid=past, **base)["items"]
            got = [tag_completer._norm(i["tag"]) for i in items]
            self.assertIn(got[0], want)
            self.assertEqual((len(got), len(set(got))), (12, 12))
            self.assertEqual([i["step"] for i in items], list(range(1, 13)))
            first.add(got[0])
            past = got + past[:24]
        self.assertGreaterEqual(len(first), 5, first)
        plain = tag_completer.complete(["1girl"], seed=5, **base)["items"]
        for need in (None, [], ["1girl", *want]):
            self.assertEqual(tag_completer.complete_level(["1girl"], need, seed=5, **base)["items"], plain)
        self.assertEqual(tag_completer.complete_level(["1girl"], ["not a tag"], seed=5, **base)["items"], plain)
        # 使用者擋掉的牌，就算在名單裡也不補。
        self.assertNotIn(tag_completer._norm(want[0]), [tag_completer._norm(i["tag"]) for i in tag_completer.complete_level([], want[:1], seed=3, exclude=want[:1], **base)["items"]])

    def test_chosen_level_keeps_the_v65_reroll_checks(self):
        """指定尺度的第一張也照 V6.5 的換批檢查；V6.5 本來就不檢查的請求，不多檢查。"""
        import reroll_policy

        def tags(res):
            return [tag_completer._norm(i["tag"]) for i in res["items"]]

        activities = [t for t, i in self.by_tag.items() if i["section"] == "pose" and i["group"] == "activity"]
        for hand, clash, seed in ((["1girl", "mature female", "walking", "bicycle", "road"], "driving", 8),
                                  (["1girl", "mature female", "running", "swimsuit", "pool"], "swimming", 3)):
            for plan in (None, self.sp.Config()):
                base = dict(rating="explicit", heat="tease", mode="context", chain=True, temperature=1.18, limit=12,
                            seed=seed, scene_history=[["smile"]], plan=plan)
                reroll = dict(base, reroll=True, avoid=["smile"])
                got = tags(tag_completer.complete_level(hand, [clash], **reroll))
                self.assertNotIn(clash, got)
                self.assertEqual(got, tags(tag_completer.complete(hand, **reroll)))
                for kw in (dict(reroll=True, avoid=[]), dict(reroll=False, avoid=["smile"]), dict(reroll=True, avoid=["smile"], chain=False)):
                    self.assertEqual(tags(tag_completer.complete_level(hand, [clash], **{**base, **kw}))[0], clash, (hand, kw))
                # 名單裡還有別的牌時，照樣保證一張，只是不挑衝突的。
                policy = reroll_policy.RerollPolicy(hand, ["smile"], self.by_tag, lambda t: (), rating="explicit", mode="context", heat="tease")
                for s in range(1, 9):
                    head = tags(tag_completer.complete_level(hand, activities, **{**reroll, "seed": s}))[0]
                    self.assertIn(head, activities)
                    self.assertFalse(policy.conflicts(head, set(hand)) or policy.blocked(head, self.by_tag[head]), (hand, s, head))

    def test_requested_level_theme_is_scoped(self):
        """不限語境的指定首張不變，原手牌加分只用在指定尺度的 12 張連鎖。"""
        enabled = self.sp.Config()
        disabled = self.sp.Config()
        disabled.by_level[("free", "context")]["own_theme"] = 0.0
        want = [t for t, i in self.by_tag.items() if i["section"] == "pose" and i["group"] == "flash"]
        def draw(plan, seed, **kw):
            opts = dict(heat="flash", rating="free", mode="context", chain=True, reroll=True,
                        seed=seed, limit=12, plan=plan)
            opts.update(kw)
            res = tag_completer.complete_level(["1girl", "mature female", "forest"], want, **opts)
            return [tag_completer._norm(t["tag"]) for t in res["items"]]

        changed = False
        for seed in (15, 47, 81):
            a, b = draw(enabled, seed), draw(disabled, seed)
            self.assertEqual(a[0], b[0])
            self.assertIn(a[0], want)
            self.assertEqual((len(a), len(set(a))), (12, 12))
            changed |= a != b
        self.assertTrue(changed)
        for opts in (dict(mode="balanced"), dict(rating="explicit"), dict(limit=8),
                     dict(limit=15), dict(chain=False), dict(reroll_guard=False)):
            self.assertEqual(draw(enabled, 15, **opts), draw(disabled, 15, **opts), opts)

    def test_section_balance_is_scoped(self):
        """牌種比例只用在不限語境、色情穩健的指定尺度：首張不變、不重複，其他情境和範圍外的張數逐張相同。

        網頁會多要 4 張：limit 19 是預設的 15 張，34 是 30 張。色情穩健只用到 20 張（limit 24）。
        """
        want = [t for t, i in self.by_tag.items() if i["section"] == "pose" and i["group"] == "flash"]

        def draw(key, on, **kw):
            plan = self.sp.Config()
            if not on:
                for k in ("balance", "balance_scene"):
                    plan.by_level[key].pop(k, None)
            opts = dict(heat="flash", rating=key[0], mode=key[1], chain=True, reroll=True, seed=15, limit=12, plan=plan)
            opts.update(kw)
            res = tag_completer.complete_level(["1girl", "mature female", "forest"], want, **opts)
            return [tag_completer._norm(t["tag"]) for t in res["items"]]

        for key, sizes, others in (
            (("free", "context"), (12, 19, 34), (dict(mode="safe"),)),
            (("explicit", "safe"), (12, 19, 24), (dict(mode="context"), dict(limit=25), dict(limit=34))),
        ):
            for size in sizes:
                changed = False
                for seed in (15, 47, 81):
                    a, b = draw(key, True, seed=seed, limit=size), draw(key, False, seed=seed, limit=size)
                    self.assertEqual(a[0], b[0])
                    self.assertIn(a[0], want)
                    self.assertEqual((len(a), len(set(a))), (size, size))
                    changed |= a != b
                self.assertTrue(changed, (key, size))
            for opts in (*others, dict(rating="sensitive"), dict(limit=8), dict(chain=False), dict(reroll_guard=False)):
                self.assertEqual(draw(key, True, **opts), draw(key, False, **opts), (key, opts))

    @unittest.skipUnless(tag_completer.DARKROOM_MODEL_PATH.is_file(), "沒有暗房模型")
    def test_darkroom_theme_weight_is_scoped(self):
        """主題加重只用在暗房模型的不限語境指定尺度；一般模型和其他情境逐張相同。"""
        want = [t for t, i in self.by_tag.items() if i["section"] == "pose" and i["group"] == "flash"]

        def draw(on, **kw):
            plan = self.sp.Config()
            if not on:
                plan.by_level_dark = {}
            opts = dict(heat="flash", rating="free", mode="context", style="darkroom", quality="top",
                        chain=True, reroll=True, seed=15, limit=19, plan=plan)
            opts.update(kw)
            res = tag_completer.complete_level(["1girl", "mature female", "forest"], want, **opts)
            return [tag_completer._norm(t["tag"]) for t in res["items"]]

        changed = False
        for seed in (15, 47, 81):
            a, b = draw(True, seed=seed), draw(False, seed=seed)
            self.assertEqual(a[0], b[0])
            self.assertEqual((len(a), len(set(a))), (19, 19))
            changed |= a != b
        self.assertTrue(changed)
        for opts in (dict(style="base"), dict(rating="explicit"), dict(mode="safe"), dict(chain=False), dict(reroll_guard=False)):
            self.assertEqual(draw(True, **opts), draw(False, **opts), opts)

    @unittest.skipUnless(tag_completer.DARKROOM_MODEL_PATH.is_file(), "沒有暗房模型")
    def test_darkroom_topic_push_is_scoped(self):
        """貼題的牌落後才補強：貼題變多、首張不變；只給人物、一般模型和其他情境逐張相同。"""
        want = [t for t, i in self.by_tag.items() if i["section"] == "pose" and i["group"] == "flash"]
        hand = ["1girl", "mature female", "forest"]

        def draw(on, own=hand, **kw):
            plan = self.sp.Config()
            if not on:
                plan.by_level_dark[("free", "context")].pop("topic_push")
            opts = dict(heat="flash", rating="free", mode="context", style="darkroom", quality="top",
                        chain=True, reroll=True, seed=15, limit=19, plan=plan)
            opts.update(kw)
            return [tag_completer._norm(t["tag"]) for t in tag_completer.complete_level(own, want, **opts)["items"]]

        # 跟「森林」有關的牌：單問模型，機率比只有人物時高一倍以上。
        def odds(tags):
            res = tag_completer.complete(tags, style="darkroom", rating="free", mode="context", quality="top", heat="flash", limit=50)
            return {tag_completer._norm(t["tag"]): t["prob"] for t in res["items"]}

        near, cast = odds(hand), odds(hand[:2])
        near = {t for t, p in near.items() if p > 2 * cast.get(t, 0.0)}
        more = []
        for size in (12, 19, 34):
            for seed in (15, 47, 81, 123):
                a, b = draw(True, seed=seed, limit=size), draw(False, seed=seed, limit=size)
                self.assertEqual(a[0], b[0])
                self.assertIn(a[0], want)
                self.assertEqual((len(a), len(set(a))), (size, size))
                self.assertFalse(set(a) & set(hand))
                more.append(len(near & set(a)) - len(near & set(b)))
        self.assertGreater(sum(more), 0, more)
        for opts in (dict(own=hand[:2]), dict(style="base"), dict(rating="explicit"), dict(rating="sensitive"),
                     dict(mode="safe"), dict(mode="balanced"), dict(chain=False), dict(reroll_guard=False)):
            self.assertEqual(draw(True, **opts), draw(False, **opts), opts)

    def test_ai_first_repeats_are_only_less_likely(self):
        """色情語境的 AI 先：近三批的牌前兩張少出現，但沒有被擋掉；其他情境逐張相同。"""
        hand = ["1girl", "mature female", "classroom"]

        def draw(on, history, seed, **kw):
            plan = self.sp.Config()
            if not on:
                plan.lead_open = {}
            opts = dict(rating="explicit", mode="context", chain=True, reroll=True, seed=seed, limit=12, temperature=1.18,
                        avoid=[t for b in history for t in b], scene_history=history, reroll_guard=False, plan=plan)
            opts.update(kw)
            return [tag_completer._norm(t["tag"]) for t in tag_completer.complete(hand, **opts)["items"]]

        history = [draw(False, [], s)[:5] for s in (3, 5, 7)]
        old = set().union(*history)
        on, off = (sum(len(set(draw(flag, history, s)[:2]) & old) for s in range(20, 44)) for flag in (True, False))
        self.assertLess(on, off)
        self.assertGreater(on, 0)
        for opts in (dict(mode="balanced"), dict(rating="free"), dict(rating="general"), dict(limit=8), dict(reroll_guard=True)):
            self.assertEqual(draw(True, history, 20, **opts), draw(False, history, 20, **opts), opts)

    def test_small_ai_first_uses_memory_for_ranking_only(self):
        # 小批 AI 先仍有整批記憶，但 V6.5 在這條路徑不會用換批規則淘汰候選。
        from unittest.mock import patch
        from reroll_policy import RerollPolicy

        hand = ["1girl", "mature female", "walking", "bicycle", "road"]
        opts = dict(rating="explicit", heat="tease", seed=8, reroll=True, chain=True, limit=5,
                    avoid=["smile"], scene_history=[["smile"]], plan=self.sp.Config())
        # 即使一般換批會擋下所有牌，小批次仍能排出整批，且使用上一批記憶。
        with patch.object(RerollPolicy, "blocked", return_value=True) as blocked, \
             patch.object(RerollPolicy, "adjustment", autospec=True, return_value=0) as adjust:
            items = tag_completer.complete_level(hand, ["driving"], reroll_guard=False, **opts)["items"]
            self.assertEqual(items[0]["tag"], "driving")
            self.assertEqual(len(items), 5)
            self.assertTrue(blocked.called)
            self.assertTrue(adjust.called)
            self.assertIn("smile", adjust.call_args.args[0].rank)
            skipped = tag_completer.complete_level(hand, ["driving"], reroll_guard=False, exclude=["driving"], **opts)
            self.assertNotIn("driving", [it["tag"] for it in skipped["items"]])
            self.assertEqual(len(skipped["items"]), 5)
        guarded = tag_completer.complete_level(hand, ["driving"], **opts)
        self.assertNotIn("driving", [it["tag"] for it in guarded["items"]])

    def test_independent_suggestions_only_move_the_requested_card(self):
        hand = ["1girl", "mature female", "park"]
        opts = dict(rating="sensitive", heat="tease", section="pose", limit=36, mode="safe", plan=self.sp.Config())
        for seed in (0, 9):
            plain = tag_completer.complete(hand, chain=False, seed=seed, **opts)["items"]
            self.assertGreater(len(plain), 2)
            for head in ("reading", plain[2]["tag"]):
                got = tag_completer.complete_level(hand, [head], chain=False, seed=seed, **opts)["items"]
                self.assertEqual(got[0]["tag"], head)
                self.assertEqual(got[1:], [it for it in plain if it["tag"] != head][:35])
            self.assertEqual(tag_completer.complete_level(hand, ["not a tag"], seed=seed, **opts)["items"], plain)

    def test_chosen_level_uses_the_chain_floor(self):
        """指定尺度的第一張：過得了接龍原本門檻的都能抽；整體機率偏低時不能只剩剛出過的那張；全都不到門檻時照樣補一張。"""
        from unittest import mock

        import numpy as np

        model = tag_completer._load_model(tag_completer.MODEL_PATH)
        want = {"walking", "running", "fishing"}

        def heads(probs, seeds, mode="context"):
            z = np.full(len(model["tags"]), -12.0, dtype=np.float32)
            for tag, p in probs.items():
                z[model["tag2idx"][tag]] = np.log(p / (1.0 - p))
            with mock.patch.dict(model, {"asl_gamma_neg": 0.0}), mock.patch.object(tag_completer, "_forward_v4", return_value=z):
                return [[i["tag"] for i in tag_completer.complete(["1girl"], only=want, chain=True, mode=mode, rating="explicit", seed=s,
                                                                  avoid=["walking"])["items"]] for s in seeds]

        self.assertEqual(tag_completer._MODE_FLOOR["context"], 0.002)
        # 0.02 不到 0.5 的 5%，但過得了門檻；0.001 過不了。
        got = heads({"walking": 0.5, "running": 0.02, "fishing": 0.001}, range(1, 61))
        self.assertTrue(all(len(g) == 1 for g in got))
        self.assertEqual({g[0] for g in got}, {"walking", "running"})
        low = heads({"walking": 0.001, "running": 0.0005, "fishing": 0.0008}, range(0, 20))
        self.assertTrue(all(len(g) == 1 and g[0] in want for g in low))
        # 只有剛出過的 walking 過門檻：running 有它的 5% 以上，照樣換得到；fishing 兩邊都不到，不抽。
        for mode, floor in tag_completer._MODE_FLOOR.items():
            self.assertTrue(0.0015 < floor < 0.01, mode)
            got = heads({"walking": 0.01, "running": 0.0015, "fishing": 0.0003}, range(1, 61), mode)
            self.assertEqual({g[0] for g in got}, {"walking", "running"}, mode)
        # 全都不到門檻：不到最可能那張的 5% 也留著。
        self.assertIn("fishing", {g[0] for g in heads({"walking": 0.0019, "fishing": 0.00009}, range(1, 61))})

    def test_hidden_eyes_and_faces_are_not_filled(self):
        """2026-12-28：頭在畫面外不補臉和眼睛，閉著眼不補瞳色和看哪裡；反過來也一樣。"""
        meta = tag_completer._load_lex_meta()
        by_tag = meta["by_tag"]
        eyes = {t for t, i in by_tag.items() if i["mutex"] in ("eye_color", "gaze")}
        self.assertIn("blue eyes", eyes)
        for pool, bad in ((["1girl", "head out of frame"], eyes | {"closed eyes", "smile", "glasses"}),
                          (["1girl", "closed eyes"], eyes - {"facing up", "facing down", "facing ahead"}),
                          (["1girl", "blue eyes"], {"closed eyes", "head out of frame"})):
            for seed in range(12):
                got = {i["tag"] for i in tag_completer.complete(pool, limit=12, chain=True, rating="general", heat="activity", seed=seed)["items"]}
                self.assertFalse(got & bad, (pool, seed, got & bad))

    def test_every_rating_and_mode_has_its_own_profile(self):
        self.assertEqual(set(self.sp.PROFILES), {"general", "sensitive", "questionable", "explicit", "free"})
        for modes in self.sp.PROFILES.values():
            self.assertEqual(set(modes), {"safe", "balanced", "context"})


if __name__ == "__main__":
    unittest.main()
