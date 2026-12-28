#!/usr/bin/env python3
"""V8a (version=6) inference contract, 3-tier calibration, condition mapping, and engine.js applyPin parity tests."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

import odds_batch  # noqa: E402
import scene_plan  # noqa: E402
import tag_completer as tc  # noqa: E402

V8A_MODEL = ROOT / "data" / "v8_models" / "tag_completer_v8a.npz"
if not V8A_MODEL.is_file():
    V8A_MODEL = tc.MODEL_PATH
_HAS_V6_MODEL = V8A_MODEL.is_file() and (tc._load_model(V8A_MODEL) or {}).get("version", 0) >= 6


class V8ConditionAndCalibrationTest(unittest.TestCase):
    def test_v6_heat_resolution(self):
        # Single cells under explicit
        self.assertEqual(tc._resolve_v6_heat("activity", "explicit", 2), (1 << 0, 1))
        self.assertEqual(tc._resolve_v6_heat("tease", "explicit", 2), (1 << 1, 2))
        self.assertEqual(tc._resolve_v6_heat("flash", "explicit", 2), (1 << 2, 3))
        self.assertEqual(tc._resolve_v6_heat("sex", "explicit", 2), (1 << 3, 4))
        self.assertEqual(tc._resolve_v6_heat("mixed", "explicit", 2), (0, 4))
        self.assertEqual(tc._resolve_v6_heat("none", "explicit", 2), (0, 0))
        # Rating ceiling clamps
        self.assertEqual(tc._resolve_v6_heat("mixed", "general", 0), (0, 2))
        self.assertEqual(tc._resolve_v6_heat("flash", "general", 0), (0, 2))
        self.assertEqual(tc._resolve_v6_heat("sex", "general", 0), (0, 2))
        self.assertEqual(tc._resolve_v6_heat("mixed", "sensitive", 1), (0, 3))
        self.assertEqual(tc._resolve_v6_heat("mixed", "questionable", 1), (0, 3))
        self.assertEqual(tc._resolve_v6_heat("sex", "questionable", 1), (0, 3))
        # Multi-select OR semantics via explicit heat_flags / heat_cap
        self.assertEqual(tc._resolve_v6_heat("mixed", "explicit", 2, heat_flags=[], heat_cap="flash"), (0, 3))
        self.assertEqual(tc._resolve_v6_heat("mixed", "explicit", 2, heat_flags=["activity", "flash"], heat_cap="flash"), ((1 << 0) | (1 << 2), 3))
        # Rare-cell fallback drops flag while preserving cap
        fb = {"explicit|flag=tease|cap<=tease": "relax_flag", "explicit|flag=activity|cap<=activity": "hard_filter"}
        self.assertEqual(tc._resolve_v6_heat("tease", "explicit", 2, fb), (0, 2))
        self.assertEqual(tc._resolve_v6_heat("activity", "explicit", 2, fb), (0, 1))
        self.assertEqual(tc._resolve_v6_heat("flash", "explicit", 2, fb), (1 << 2, 3))

    def test_3tier_calibration_weights(self):
        for n in (0, 1, 2, 3):
            self.assertEqual(tc._cal_weights_3tier(n), (1.0, 0.0, 0.0))
        ws, wm, wd = tc._cal_weights_3tier(10)
        self.assertEqual(ws, 0.0)
        self.assertAlmostEqual(wm + wd, 1.0, places=6)
        self.assertGreater(wm, 0.9)
        for n in (18, 25, 56):
            self.assertEqual(tc._cal_weights_3tier(n), (0.0, 0.0, 1.0))
        for n in range(0, 40):
            w = tc._cal_weights_3tier(n)
            self.assertAlmostEqual(sum(w), 1.0, places=6)
            self.assertTrue(all(0.0 <= x <= 1.0 for x in w))

    def test_scene_plan_questionable_split(self):
        self.assertEqual(scene_plan.rating_key("questionable", v8=False), "sensitive")
        self.assertEqual(scene_plan.rating_key("nsfw", v8=False), "sensitive")
        self.assertEqual(scene_plan.rating_key("questionable", v8=True), "questionable")
        self.assertEqual(scene_plan.rating_key("nsfw", v8=True), "questionable")
        cfg = scene_plan.Config()
        self.assertTrue(cfg.covers("questionable", v8=True))
        self.assertIn("questionable", scene_plan.MIX_BY_RATING)
        self.assertIn("questionable", scene_plan.PROFILES)
        self.assertIn("questionable", cfg.turns)


@unittest.skipUnless(_HAS_V6_MODEL, "V6/V8a model not present")
class V8aModelInferenceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.m = tc._load_model(V8A_MODEL)

    def test_model_contract_and_no_mean_hack(self):
        m = self.m
        self.assertIsNotNone(m)
        self.assertEqual(m["version"], 6)
        self.assertEqual(m["rating_emb"].shape, (8, 512))
        self.assertEqual(m["heat_flag_emb"].shape, (4, 512))
        self.assertEqual(m["heat_cap_emb"].shape, (5, 512))
        self.assertTrue(np.all(m["heat_cap_emb"][4] == 0.0))
        self.assertEqual(m["q_cond_gate"].shape, (6, 5))
        self.assertIn("cal_scale_mid", m)
        self.assertIn("cal_bias_mid", m)
        # Rows 5..7 must be trained cap embeddings, not V5's (exact[:3] + UNK)/2 mean
        fake_mean = (m["rating_emb"][:3] + m["rating_emb"][4:5]) / 2.0
        self.assertFalse(np.allclose(m["rating_emb"][5:8], fake_mean, atol=1e-3))

    def test_forward_parity_single_batch_odds(self):
        m = self.m
        ids = [m["tag2idx"]["1girl"], m["tag2idx"]["beach"], m["tag2idx"]["bikini"]]
        cond_heat = (1 << 2, 3)
        z1 = tc._forward_v4(m, ids, cond_heat, 2, 0, 3, 4, None)
        zb = tc._forward_v4_batch(m, [ids, ids], cond_heat, 2, 0, 3, 4, None)
        parts, ntok = tc._v4_tokens_matrix(m, ids, 3, None)
        xs = [np.concatenate([tc._v4_queries(m, cond_heat, 2, 0, 4), *parts])]
        zo = odds_batch.forward(m, xs, [ntok])[0]
        self.assertTrue(np.allclose(z1, zb[0], atol=1e-4))
        self.assertTrue(np.allclose(z1, zo, atol=1e-4))
        # Empty pool forward (n_tok = 0 -> sparse tier)
        z0 = tc._forward_v4(m, [], (0, 4), 4, 0, 0, 4, None)
        self.assertEqual(z0.shape, (len(m["tags"]),))
        self.assertTrue(np.all(np.isfinite(z0)))

    def test_determinism_and_engine_applypin_zero_evictions(self):
        node_bin = shutil.which("node")
        batches = []
        for idx, (pool, rating, heat, pr, pf) in enumerate([
            (["1girl", "large breasts"], "general", "mixed", None, False),
            (["1girl", "large breasts"], "sensitive", "mixed", None, False),
            (["1girl", "large breasts"], "questionable", "mixed", None, False),
            (["1girl", "large breasts"], "explicit", "mixed", None, False),
            (["1girl", "large breasts"], "explicit", "flash", None, False),
            (["1girl", "large breasts"], "free", "mixed", "explicit", False),
            (["1girl", "large breasts"], "free", "mixed", "explicit", True),
            ([], "sensitive", "activity", None, False),
        ]):
            kw = dict(rating=rating, heat=heat, mode="context", limit=20, chain=True, reroll=True,
                      seed=2026 + idx, plan=scene_plan.Config(), model_path=V8A_MODEL)
            if pr:
                kw["picked_rating"] = pr
                kw["picked_full"] = pf
            r1 = tc.complete(pool, **kw)
            r2 = tc.complete(pool, **kw)
            self.assertEqual(r1["version"], 6)
            t1 = [it["tag"] for it in r1["items"]]
            t2 = [it["tag"] for it in r2["items"]]
            self.assertEqual(t1, t2, f"Non-deterministic V6 output for {rating}/{heat}")
            self.assertEqual(len(t1), 20, f"Short fill for {rating}/{heat}: {len(t1)}")
            batches.append({"pool": pool, "cands": t1, "seed": 2026 + idx, "opts": {"keepMutex": False, "companions": True, "eraMix": False}})

        if node_bin:
            js = r"""
import fs from "node:fs";
import { pathToFileURL } from "node:url";
const payload = JSON.parse(fs.readFileSync(0, "utf8"));
const eng = await import(pathToFileURL(payload.enginePath).href);
const raw = JSON.parse(fs.readFileSync(payload.lexPath, "utf8"));
const lex = eng.indexLexicon(raw);
const evictions = [];
for (const b of payload.batches) {
  let pinned = new Set(b.pool), banned = new Set();
  for (let i = 0; i < b.cands.length; i++) {
    const c = b.cands[i];
    const prev = [...pinned];
    const next = eng.applyPin(lex, pinned, banned, c, b.opts);
    const lost = prev.filter((x) => !next.pinned.has(x));
    if (lost.length) evictions.push({ seed: b.seed, step: i + 1, cand: c, lost });
    else { pinned = next.pinned; banned = next.userBanned; }
  }
}
process.stdout.write(JSON.stringify({ evictions }));
"""
            proc = subprocess.run(
                [node_bin, "--input-type=module", "-e", js],
                input=json.dumps({"enginePath": str(ROOT / "web" / "engine.js"), "lexPath": str(tc.LEXICON_PATH), "batches": batches}),
                text=True, capture_output=True, check=True,
            )
            rep = json.loads(proc.stdout)
            self.assertEqual(rep["evictions"], [], f"V8a JS applyPin evictions: {rep['evictions']}")


if __name__ == "__main__":
    unittest.main()
