#!/usr/bin/env python3
"""Unit tests for tag_completer.py (local pure-NumPy AI pool completion model)."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import hardban  # noqa: E402
import tag_completer  # noqa: E402


class TestTagCompleter(unittest.TestCase):
    def test_status_and_model_present(self):
        st = tag_completer.status()
        self.assertTrue(st["available"], "web/tag_completer.npz should exist and load cleanly")
        self.assertGreater(st["vocab"], 10000)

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
        r_ba = tag_completer.complete(["blue archive"], rating="general", mode="balanced", limit=8, chain=True)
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
        # rating="sensitive" + heat="mixed" keeps hanfu clean without forcing see-through flash
        r_sens = tag_completer.complete(
            ["1girl", "hanfu"], heat="mixed", rating="sensitive", era="ancient_china", mode="balanced", limit=10, chain=True
        )
        sens_tags = [it["tag"].lower() for it in r_sens["items"]]
        self.assertNotIn("see-through clothes", sens_tags[:5], f"Sensitive+mixed should not force flash see-through: {sens_tags}")

    def test_missing_model_graceful_fallback(self):
        res = tag_completer.complete(
            ["1girl"],
            model_path=ROOT / "web" / "__does_not_exist__.npz",
            darkroom_path=ROOT / "data" / "__does_not_exist__.npz",
        )
        self.assertTrue(res["ok"])
        self.assertFalse(res["available"])
        self.assertEqual(res["items"], [])


if __name__ == "__main__":
    unittest.main()
