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
