# SPDX-License-Identifier: GPL-3.0-only
"""Offline checks for Mochi's standalone engine setup."""
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import engine_host
from engine import __main__ as entry


def installer():
    from scripts import fetch_engine_runtime
    return fetch_engine_runtime


class RuntimeTests(unittest.TestCase):
    def test_probe(self):
        nvidia = ('NVIDIA GeForce RTX 5070 Ti, 16303 MiB, 610.88, 12.0\n'
                  'NVIDIA GeForce RTX 3060, 12288 MiB, 561.17, 8.6')
        amd = '[{"Name":"AMD Radeon RX 7800 XT","PNPDeviceID":"PCI\\\\VEN_1002"}]'
        probe = engine_host.gpu_probe
        cards = probe(run=lambda args: nvidia, system="Windows")
        self.assertEqual(cards[0], dict(vendor="NVIDIA", name="NVIDIA GeForce RTX 5070 Ti",
                                        vramMB=16303, driver="610.88", computeCap="12.0"))
        self.assertEqual(cards[1]["vramMB"], 12288)
        self.assertEqual(probe(run=lambda args: "No devices were found", system="Windows"), [])
        self.assertEqual(probe(run=lambda args: amd if args[0] == "powershell.exe" else "",
                               system="Windows")[0]["vendor"], "AMD")
        self.assertEqual(probe(run=lambda args: '[{"Name":"Intel UHD","PNPDeviceID":"PCI\\\\VEN_8086"}]'
                               if args[0] == "powershell.exe" else "", system="Windows")[0]["vendor"], "Intel")
        self.assertEqual(probe(system="Darwin")[0]["vendor"], "Apple")

    def test_cuda_selection_matches_architecture_and_driver(self):
        choose = engine_host.torch_cuda
        for cc, driver, expected in [("12.0", "610.88", "cu128"), ("8.6", "572.61", "cu128"),
                                     ("8.6", "561.17", "cu126"), ("6.1", "610.88", "cu126")]:
            self.assertEqual(choose(dict(computeCap=cc, driver=driver)), expected)
        for cc, driver, reason in [("12.0", "561.17", "driver"), ("8.6", "500.00", "driver"),
                                  ("3.5", "610.88", "architecture")]:
            with self.assertRaisesRegex(ValueError, reason):
                choose(dict(computeCap=cc, driver=driver))

    def test_check_only_accepts_a_complete_install(self):
        fetch = installer()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "runtime"
            args = ["--check", "--runtime-dir", str(root)]
            with patch.object(engine_host, "gpu_probe", side_effect=AssertionError("unexpected GPU probe")):
                self.assertEqual(fetch.main(args), 3)
                self.assertFalse(root.exists())
                exe = engine_host.runtime_python(root)
                exe.parent.mkdir(parents=True)
                exe.touch()
                self.assertEqual(fetch.main(args), 3)
                (root / engine_host.RUNTIME_READY).write_bytes(b"ready\n")
                self.assertEqual(fetch.main(args), 0)
                exe.unlink()
                self.assertEqual(fetch.main(args), 3)

    def test_host_prefers_configured_then_saved_then_standalone(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            runtime = data / "engine-runtime"
            exe = engine_host.runtime_python(runtime)
            exe.parent.mkdir(parents=True)
            exe.touch()
            (runtime / engine_host.RUNTIME_READY).touch()
            models = data / "engine-models"
            models.mkdir()
            state = data / "engine.json"
            host = engine_host.EngineHost(state_path=state)
            with patch.dict(os.environ, {}, clear=True):
                self.assertEqual(host.runtime(), {"python": str(exe), "comfyRoot": "", "modelsDir": str(models)})
                borrowed = data / "borrowed.exe"
                borrowed.touch()
                state.write_bytes(json.dumps({"python": str(borrowed), "comfyRoot": str(data)}).encode())
                self.assertEqual(host.runtime()["python"], str(borrowed))
                configured = data / "configured.exe"
                configured.touch()
                with patch.dict(os.environ, {"ENGINE_PYTHON": str(configured)}):
                    self.assertEqual(host.runtime()["python"], str(configured))
                self.assertEqual(host.runtime()["python"], str(borrowed))
                borrowed.unlink()
                self.assertEqual(host.runtime()["python"], str(exe))

    def test_sage_default_requires_the_package(self):
        # 只看裝了沒有（find_spec），不 import：import 會提早載入 torch
        with patch("importlib.util.find_spec", return_value=None):
            self.assertEqual(entry.attention_args([]), [])
        with patch("importlib.util.find_spec", return_value=object()) as found, patch("builtins.__import__", wraps=__import__) as imported:
            self.assertEqual(entry.attention_args([]), ["--use-sage-attention"])
            self.assertFalse(any(c.args and c.args[0] == "sageattention" for c in imported.call_args_list))
            found.reset_mock()
            self.assertEqual(entry.attention_args(["--use-pytorch-cross-attention"]), [])
            found.assert_not_called()

    def test_resumes_the_model_and_publishes_only_verified_bytes(self):
        from scripts import fetch_engine_model as model

        class RangeResponse(io.BytesIO):
            status = 206
            headers = {"Content-Range": "bytes 5-12/13"}

        payload = b"example model"
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            path = tmp / "checkpoints" / model.MODEL_NAME
            path.parent.mkdir()
            part = path.with_name(path.name + ".part")
            part.write_bytes(payload[:5])
            with (patch.object(model, "MODEL_SIZE", len(payload)),
                  patch.object(model, "MODEL_SHA256", hashlib.sha256(payload).hexdigest()),
                  patch.object(installer().urllib.request, "urlopen", return_value=RangeResponse(payload[5:])) as fetch):
                self.assertEqual(model.main(["--check", "--models-dir", str(tmp)]), 3)
                fetch.assert_not_called()
                self.assertEqual(model.main(["--models-dir", str(tmp)]), 0)
                self.assertEqual(fetch.call_args.args[0].get_header("Range"), "bytes=5-")
                self.assertEqual(path.read_bytes(), payload)
                self.assertFalse(part.exists())
                self.assertTrue((tmp / "loras").is_dir())
                self.assertEqual(model.main(["--check", "--models-dir", str(tmp)]), 0)


if __name__ == "__main__":
    unittest.main()
