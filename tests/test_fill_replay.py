"""Offline checks for the V7.1 learning page. No web server or image generation."""
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]


class ReplayTest(unittest.TestCase):
    def record(self, tags, rating="general", mode="balanced", heat="tease", seed=1234):
        result = subprocess.run(
            [sys.executable, "-B", str(ROOT / "scripts" / "fill_replay.py")],
            cwd=ROOT, input=json.dumps(dict(tags=tags, seed=seed, rating=rating, mode=mode, heat=heat)).encode(),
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


if __name__ == "__main__":
    unittest.main()
