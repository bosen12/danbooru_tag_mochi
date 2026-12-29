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
        self.assertGreaterEqual(m["version"], 6)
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
            self.assertGreaterEqual(r1["version"], 6)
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

    def test_v85_short_hand_and_context_guards(self):
        """V8.5 Stage A+B: target_count short-hand activates 1-key planning and respects portrait/no-humans guards."""
        m = tc._load_model(tc.MODEL_PATH)
        if m is None or int(m.get("version", 0)) < 6:
            self.skipTest("v6 model not present")
        # Stage A: target_count=8 with over-fetched limit=12 gets keys=1 (not tiny keys=0)
        cfg_short = scene_plan.Config().sized(8, False, "explicit", v8=True, short_plan=True)
        cfg_old = scene_plan.Config().sized(8, False, "explicit", v8=True, short_plan=False)
        self.assertEqual(cfg_short.keys, 1)
        self.assertEqual(cfg_old.keys, 0)
        # Context guards: close-up portrait & no humans must not force forbidden skeleton axes
        by_tag = tc._load_lex_meta()["by_tag"]
        dims_close = scene_plan.open_dims({"1girl", "portrait"}, ["1girl", "portrait"], by_tag, short_plan=True)
        self.assertFalse({"place", "outfit", "act", "pose"} & set(dims_close))
        dims_nh = scene_plan.open_dims({"no humans"}, ["no humans"], by_tag, short_plan=True)
        self.assertFalse({"outfit", "act", "pose"} & set(dims_nh))
        # Short-hand complete works cleanly both with reroll=True and reroll=False
        for reroll in (False, True):
            r = tc.complete(
                ["1girl", "huge breasts"], rating="explicit", heat="mixed", mode="context",
                limit=14, target_count=10, chain=True, seed=42, reroll=reroll, plan=scene_plan.Config(),
            )
            self.assertTrue(r["available"])
            self.assertEqual(len(r["items"]), 14)

    def test_v85_skeleton_pair_memory(self):
        """V8.5 Stage C: SkeletonPairMemory penalizes repeated skeleton combos across 60 hands without touching given pins."""
        m = tc._load_model(tc.MODEL_PATH)
        if m is None or int(m.get("version", 0)) < 6:
            self.skipTest("v6 model not present")
        by_tag = tc._load_lex_meta()["by_tag"]
        tag2idx = {tc._norm(t): i for i, t in enumerate(m["tags"])}
        hist = [["1girl", "classroom", "school uniform", "sitting"] for _ in range(3)]
        pm = scene_plan.SkeletonPairMemory(hist, tag2idx, len(m["tags"]), by_tag, given={"1girl"})
        self.assertTrue(pm.any)
        # Empty non-given pool -> zero penalty (no blind single-item ban)
        self.assertEqual(float(pm.penalty({"1girl"}).max()), 0.0)
        # Once classroom is placed (passed as set!), previously paired school uniform gets penalized, given pin stays 0
        pen = pm.penalty({"1girl", "classroom"})
        self.assertGreater(float(pen[tag2idx["school uniform"]]), 0.0)
        self.assertLessEqual(float(pen.max()), pm.cap + 1e-6)
        self.assertEqual(float(pen[tag2idx["1girl"]]), 0.0)
        # Unpaired outfit (e.g. bikini) gets zero penalty
        if "bikini" in tag2idx:
            self.assertEqual(float(pen[tag2idx["bikini"]]), 0.0)

    def test_v85_darkroom_v5_unchanged(self):
        """V8.5 flags must not alter version <= 5 (darkroom) outputs."""
        if not tc.DARKROOM_MODEL_PATH.is_file():
            self.skipTest("darkroom model not present")
        dm = tc._load_model(tc.DARKROOM_MODEL_PATH)
        if dm is None or int(dm.get("version", 0)) >= 6:
            self.skipTest("darkroom model is already v6+")
        r_on = tc.complete(
            ["1girl", "large breasts"], rating="explicit", heat="mixed", mode="context", style="darkroom",
            limit=12, target_count=8, chain=True, seed=7, plan=scene_plan.Config(),
            hand_history=[["1girl", "bed", "lingerie"]], v85_short=True, v85_retain=True, v85_pair_mem=True,
        )
        r_off = tc.complete(
            ["1girl", "large breasts"], rating="explicit", heat="mixed", mode="context", style="darkroom",
            limit=12, chain=True, seed=7, plan=scene_plan.Config(),
            hand_history=[["1girl", "bed", "lingerie"]], v85_short=False, v85_retain=False, v85_pair_mem=False,
        )
        self.assertEqual([i["tag"] for i in r_on["items"]], [i["tag"] for i in r_off["items"]])

    def test_v86_query_only_and_planner_cache(self):
        """V8.6-A (E1+E2): Layer-4 Query-only matches full Layer-4 (<1e-4) and Planner reuses duplicate LOO forwards."""
        m = self.m
        rng = np.random.default_rng(123)
        for n_in in (0, 3, 20, 40):
            ids = rng.choice(len(m["tags"]), size=n_in, replace=False).tolist() if n_in else []
            q = tc._v4_queries(m, (0, 4), 0, 0, 4)
            parts, _ = tc._v4_tokens_matrix(m, ids, min(3, n_in), None)
            x = np.concatenate([q, *parts], axis=0) if parts else q
            out_q = tc._run_transformer_layers(x, m, n_out=6)
            out_f = tc._run_transformer_layers(x, m, n_out=0)[:6]
            self.assertEqual(out_q.shape, (6, x.shape[1]))
            self.assertTrue(np.allclose(out_q, out_f, atol=1e-4))
            xb = np.stack([x, x], axis=0)
            bq = tc._run_transformer_layers_batch(xb, m, n_out=6)
            bf = tc._run_transformer_layers_batch(xb, m, n_out=0)[:, :6, :]
            self.assertEqual(bq.shape, (2, 6, x.shape[1]))
            self.assertTrue(np.allclose(bq, bf, atol=1e-4))

        # E2: verify Planner LOO no longer re-evaluates identical (idxs + [A]) sequences
        seen_seqs: list[tuple[int, ...]] = []
        orig_fb = tc._forward_v4_batch

        def spy_fb(mod, seqs, *a, **kw):
            for s in seqs:
                seen_seqs.append(tuple(s))
            return orig_fb(mod, seqs, *a, **kw)

        tc._forward_v4_batch = spy_fb
        try:
            res = tc.complete(
                ["1girl", "huge breasts", "1boy"], rating="explicit", heat="mixed", mode="balanced",
                limit=20, chain=True, reroll=True, seed=2026, plan=scene_plan.Config(), model_path=V8A_MODEL,
            )
        finally:
            tc._forward_v4_batch = orig_fb
        self.assertEqual(len(res["items"]), 20)
        # No sequence of length == len(in_idxs) + 1 (Planner step-1 / LOO) should be evaluated twice!
        plan_len = 4
        plan_seqs = [s for s in seen_seqs if len(s) == plan_len]
        self.assertEqual(len(plan_seqs), len(set(plan_seqs)), f"Duplicate Planner seqs evaluated: {plan_seqs}")


if __name__ == "__main__":
    unittest.main()
