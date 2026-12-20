#!/usr/bin/env python3
"""Unit tests for pixai_tagger.py (local pure-ONNX PixAI Tagger v1.0 engine)."""
from __future__ import annotations

import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import pixai_tagger as pt  # noqa: E402


class TestPixAITagger(unittest.TestCase):
    def test_preprocess_aspect_black_pad_and_alpha_white_composite(self):
        # 200x100 RGBA image: pure red opaque center + transparent edge
        im = Image.new("RGBA", (200, 100), (255, 0, 0, 0))
        for y in range(100):
            for x in range(50, 150):
                im.putpixel((x, y), (255, 0, 0, 255))
        buf = io.BytesIO()
        im.save(buf, format="PNG")
        t = pt.preprocess(buf.getvalue(), size=1008)
        self.assertEqual(t.shape, (1, 3, 1008, 1008))
        self.assertEqual(t.dtype, np.float32)
        # Top black padding bar: (0 / 127.5 - 1.0) == -1.0
        self.assertAlmostEqual(float(t[0, 0, 0, 504]), -1.0, places=5)
        self.assertAlmostEqual(float(t[0, 1, 0, 504]), -1.0, places=5)
        self.assertAlmostEqual(float(t[0, 2, 0, 504]), -1.0, places=5)
        # Transparent left strip composited onto white -> (255,255,255) -> +1.0
        self.assertAlmostEqual(float(t[0, 0, 504, 10]), 1.0, places=4)
        self.assertAlmostEqual(float(t[0, 1, 504, 10]), 1.0, places=4)
        self.assertAlmostEqual(float(t[0, 2, 504, 10]), 1.0, places=4)
        # Opaque red center -> R=+1.0, G=-1.0, B=-1.0
        self.assertAlmostEqual(float(t[0, 0, 504, 504]), 1.0, places=4)
        self.assertAlmostEqual(float(t[0, 1, 504, 504]), -1.0, places=4)
        self.assertAlmostEqual(float(t[0, 2, 504, 504]), -1.0, places=4)

    def test_postprocess_categories_thresholds_excludes_and_sorting(self):
        meta = {
            "tags": [
                "1girl", "long_hair", "simple_background", "smile",  # general (4)
                "nami_(one_piece)", "rem_(re:zero)",                 # character (2)
                "one_piece",                                         # copyright (1)
                "anime_coloring",                                    # style (1)
                "highres",                                           # meta (1)
                "general", "sensitive",                              # rating (2)
            ],
            "slices": {
                "general": (0, 4),
                "character": (4, 6),
                "copyright": (6, 7),
                "style": (7, 8),
                "meta": (8, 9),
                "rating": (9, 11),
            },
            "best_thresholds": {"general": 0.17, "character": 0.27, "style": 0.15, "copyright": 0.24, "meta": 0.17, "rating": 0.41},
            "img_size": 1008,
        }
        probs = np.array([0.95, 0.55, 0.90, 0.10, 0.88, 0.30, 0.72, 0.42, 0.81, 0.15, 0.85], dtype=np.float32)
        settings = {"threshold": 0.35, "characterThreshold": 0.50, "exclude": "Simple Background"}
        items, extra = pt.postprocess(probs, meta, settings)
        # Character comes first (nami >= 0.50; rem 0.30 filtered), then general sorted by score (simple_background excluded, smile < 0.35)
        self.assertEqual([x["tag"] for x in items], ["nami_(one_piece)", "1girl", "long_hair"])
        self.assertTrue(items[0]["sure"])
        self.assertEqual(items[0]["category"], "character")
        self.assertTrue(items[1]["sure"])
        self.assertFalse(items[2]["sure"])  # 0.55 < 0.70
        self.assertAlmostEqual(items[1]["score"], 0.95, places=3)
        self.assertEqual(extra["rating"], "sensitive")
        self.assertEqual(extra["style"][0]["tag"], "anime_coloring")
        self.assertEqual(extra["copyright"][0]["tag"], "one_piece")

    def test_postprocess_auto_sigmoid_on_raw_logits(self):
        meta = {
            "tags": ["1girl", "solo"],
            "slices": {"general": (0, 2)},
            "best_thresholds": {"general": 0.17},
            "img_size": 1008,
        }
        logits = np.array([3.0, -3.0], dtype=np.float32)
        items, _ = pt.postprocess(logits, meta, {"threshold": 0.35, "characterThreshold": 0.85, "exclude": ""})
        self.assertEqual([x["tag"] for x in items], ["1girl"])
        self.assertGreater(items[0]["score"], 0.9)

    def test_load_meta_from_config_json(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            (d / "config.json").write_text(
                json.dumps(
                    {
                        "img_size": 1008,
                        "tags": ["1girl", "nami"],
                        "tags_split": [["general", 1], ["character", 1]],
                        "category_best_threshold": {"general": 0.17, "character": 0.27},
                    }
                ),
                encoding="utf-8",
            )
            m = pt.load_meta(d)
            self.assertEqual(m["img_size"], 1008)
            self.assertEqual(m["slices"], {"general": (0, 1), "character": (1, 2)})

    def test_status_structure(self):
        with tempfile.TemporaryDirectory() as td:
            st = pt.status(Path(td), runtime_dir=Path(td) / "rt")
            self.assertEqual(st["model"], pt.MODEL_ID)
            self.assertFalse(st["downloaded"])
            self.assertFalse(st["runtime_ready"])
            self.assertFalse(st["isolated"])
            self.assertIn("available", st)
            self.assertIn("ready", st)
            self.assertIn("can_install", st)
            self.assertIn("download", st)

    def test_isolated_runtime_meta_detection(self):
        from scripts import fetch_tagger_runtime as ftr

        with tempfile.TemporaryDirectory() as td:
            rt_dir = Path(td) / "tagger-runtime"
            self.assertFalse(ftr.runtime_ready(rt_dir))
            py = ftr.runtime_python(rt_dir)
            py.parent.mkdir(parents=True, exist_ok=True)
            py.write_bytes(b"")
            (rt_dir / ftr.READY_FILE).write_text(
                json.dumps(
                    {
                        "backend": "cuda13",
                        "providers": ["CUDAExecutionProvider", "CPUExecutionProvider"],
                        "preferred": "CUDAExecutionProvider",
                        "python": "3.12.12",
                    }
                ),
                encoding="utf-8",
            )
            self.assertTrue(ftr.runtime_ready(rt_dir))
            info = pt.runtime_info(rt_dir)
            self.assertTrue(info["available"])
            self.assertTrue(info["runtime_ready"])
            self.assertTrue(info["isolated"])
            self.assertFalse(info["can_upgrade_gpu"])
            self.assertEqual(info["preferred"], "CUDAExecutionProvider")
            nv_new = [{"vendor": "NVIDIA", "driver": "610.88"}]
            nv_old = [{"vendor": "NVIDIA", "driver": "561.17"}]
            amd = [{"vendor": "AMD", "driver": "32.0"}]
            self.assertEqual(ftr.pick_backend(nv_new, system="Windows", machine="AMD64"), "cuda13")
            self.assertEqual(ftr.pick_backend(nv_old, system="Windows", machine="AMD64"), "cuda12")
            self.assertEqual(ftr.pick_backend(amd, system="Windows", machine="AMD64"), "cpu")
            self.assertEqual(ftr.pick_backend([], system="Darwin", machine="arm64"), "coreml")
            self.assertEqual(ftr.pick_backend([], system="Linux", machine="x86_64"), "cpu")


if __name__ == "__main__":
    unittest.main()
