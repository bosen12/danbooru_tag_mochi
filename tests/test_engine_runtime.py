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

    def test_backend_choice_for_each_kind_of_computer(self):
        pick = engine_host.pick_backend
        win = dict(system="Windows", machine="AMD64")
        nv = dict(vendor="NVIDIA", name="NVIDIA GeForce RTX 5070 Ti", driver="610.88", computeCap="12.0")
        self.assertEqual(pick([nv], **win)["backend"], "cu128")
        self.assertEqual(pick([dict(nv, driver="500.00")], **win)["reason"], "driver")
        self.assertIsNone(pick([dict(nv, driver="500.00")], **win)["backend"])
        old_nv = pick([dict(nv, name="GTX 780", computeCap="3.5")], **win)
        self.assertEqual((old_nv["backend"], old_nv["reason"]), ("cpu", "nvidia-arch"))
        # AMD 官方 Windows ROCm 名單裡的卡走 rocm（實驗），其他 AMD 退回 CPU
        for name in ("AMD Radeon RX 9070 XT", "AMD Radeon RX 9060 XT", "AMD Radeon RX 7900 XTX", "AMD Radeon RX 7800 XT",
                     "AMD Radeon RX 7700 XT", "AMD Radeon PRO W7900", "AMD Radeon AI PRO R9700"):
            got = pick([dict(vendor="AMD", name=name)], **win)
            self.assertEqual((got["backend"], got["experimental"]), ("rocm", True), name)
        for name in ("AMD Radeon RX 7600", "AMD Radeon RX 6800 XT", "AMD Radeon(TM) Graphics"):
            got = pick([dict(vendor="AMD", name=name)], **win)
            self.assertEqual((got["backend"], got["reason"]), ("cpu", "amd-old"), name)
        # NVIDIA 跟 AMD 都在（筆電內顯＋獨顯）：NVIDIA 優先
        self.assertEqual(pick([dict(vendor="AMD", name="AMD Radeon RX 9070"), nv], **win)["backend"], "cu128")
        self.assertEqual(pick([], **win)["reason"], "no-gpu")
        self.assertEqual(pick([dict(vendor="Intel", name="Intel UHD")], **win)["backend"], "cpu")
        # Linux：AMD 不走 ROCm（還沒做），NVIDIA 照 Linux 的驅動門檻
        self.assertEqual(pick([dict(vendor="AMD", name="AMD Radeon RX 9070 XT")], system="Linux", machine="x86_64")["backend"], "cpu")
        self.assertEqual(pick([dict(nv, driver="570.86")], system="Linux", machine="x86_64")["backend"], "cu128")
        # Mac
        mac = pick(system="Darwin", machine="arm64")
        self.assertEqual((mac["backend"], mac["experimental"]), ("mps", True))
        self.assertEqual(pick(system="Darwin", machine="x86_64")["reason"], "intel-mac")
        self.assertIsNone(pick([nv], system="Windows", machine="ARM64")["backend"])

    def test_engine_flags_follow_the_installed_torch(self):
        build = entry.torch_build
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("MOCHI_ENGINE_BACKEND", None)
            self.assertEqual(build(system="Windows", version="2.11.0+cu128"), "cuda")
            self.assertEqual(build(system="Windows", version="2.11.0+cpu"), "cpu")
            self.assertEqual(build(system="Windows", version="2.9.1+rocm7.2.1"), "rocm")
            self.assertEqual(build(system="Linux", version="2.11.0"), "cuda")
            self.assertEqual(build(system="Darwin", machine="arm64", version="2.11.0"), "mps")
            with patch.dict(os.environ, {"MOCHI_ENGINE_BACKEND": "cpu"}):
                self.assertEqual(build(system="Windows", version="2.11.0+cu128"), "cpu")
        with patch("importlib.util.find_spec", return_value=None):
            cuda = entry.device_defaults("cuda", [])
            if os.name == "nt":
                # NVIDIA 跟改之前一字不差
                self.assertEqual(cuda, ["--windows-standalone-build", "--reserve-vram", "1.0", "--preview-method", "latent2rgb",
                                        "--listen", "0.0.0.0", "--port", "8190", "--enable-cors-header",
                                        "--fast", "fp16_accumulation", "autotune", "--force-fp16"])
            self.assertNotIn("--fast", entry.device_defaults("cuda", [], no_fast=True))
            cpu = entry.device_defaults("cpu", [])
            self.assertIn("--cpu", cpu)
            self.assertFalse({"--force-fp16", "--fast", "--reserve-vram"} & set(cpu))
            mps = entry.device_defaults("mps", [])
            self.assertFalse({"--force-fp16", "--fast", "--cpu"} & set(mps))
            rocm = entry.device_defaults("rocm", [])
            self.assertIn("--force-fp16", rocm)
            self.assertNotIn("--fast", rocm)
            self.assertNotIn("--force-fp16", entry.device_defaults("rocm", ["--force-fp32"]))
            self.assertEqual(entry.device_defaults("cpu", ["--cpu"]).count("--cpu"), 0)

    def test_reported_output_is_where_images_are_saved(self):
        # 墨池照 /system_stats 的 argv 找成品：借用 ComfyUI 時存在它的 output，就要報它的 output（2026-12-24）
        import subprocess
        code = (
            "import json,sys; from engine import __main__ as m; m.torch_build = lambda *a, **k: 'cpu'\n"
            "args, root, out, argv = m.configure_args(); m.configure_folders(args, root, out)\n"
            "import folder_paths as f\n"
            "print(json.dumps([argv[argv.index('--output-directory') + 1], f.get_output_directory(), f.get_input_directory(), f.get_temp_directory(), argv.count('--output-directory')]))"
        )
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp).resolve()
            comfy, own = tmp / "ComfyUI", tmp / "engine-output"
            for d in ("output", "input", "models"):
                (comfy / d).mkdir(parents=True)
            (tmp / "bare" / "models").mkdir(parents=True)
            for args, images, sources in (
                (["--comfy-root", str(comfy)], comfy / "output", comfy / "input"),
                (["--comfy-root", str(tmp / "bare")], own, own / "input"),
                (["--models-dir", str(tmp / "bare" / "models")], own, own / "input"),
            ):
                with self.subTest(args=args):
                    done = subprocess.run([sys.executable, "-B", "-c", code, "--output-dir", str(own), *args],
                                          cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=60)
                    self.assertEqual(done.returncode, 0, done.stderr[-800:])
                    told, saved, inputs, temp, count = json.loads(done.stdout.strip().splitlines()[-1])
                    self.assertEqual((Path(told), Path(saved), Path(inputs)), (images, images, sources))
                    self.assertEqual((Path(temp), count), (own / "temp", 1))

    def test_runtime_python_on_each_os(self):
        root = Path("rt")
        with patch.object(engine_host.os, "name", "nt"):
            self.assertEqual(engine_host.runtime_python(root), root / "venv" / "Scripts" / "python.exe")
        with patch.object(engine_host.os, "name", "posix"):
            self.assertEqual(engine_host.runtime_python(root), root / "venv" / "bin" / "python")

    def _install(self, backend, system, machine):
        """跑一次安裝，下載、子程序都是假的：回傳執行過的指令和裝好的標記。"""
        fetch = installer()
        calls = []

        def fake_run(cmd, **kwargs):
            calls.append([str(c) for c in cmd])
            return type("Done", (), {"returncode": 0})()

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "runtime"
            with (patch.object(fetch, "download", lambda *a, **k: None),
                  patch.object(fetch, "fetch_uv", lambda d, dl, key: d / "uv"),
                  patch.object(fetch, "require_space", lambda *a: None),
                  patch.object(fetch.subprocess, "run", fake_run),
                  patch.object(fetch.engine_host, "runtime_ready", lambda d: False)):
                fetch.install(root, backend, system=system, machine=machine)
            pinned = {p.name: p.read_text() for p in (root / "downloads").glob("*.txt")} if (root / "downloads").exists() else {}
            marker = (root / engine_host.RUNTIME_READY).read_text().strip()
        return calls, marker, pinned

    def test_install_commands_for_each_backend(self):
        fetch = installer()
        captured = {}
        orig_write = Path.write_bytes

        def keep(self_path, data):
            if self_path.suffix == ".txt" and self_path.name.startswith("torch-"):
                captured[self_path.name] = data.decode()
            return orig_write(self_path, data)

        with patch.object(Path, "write_bytes", keep):
            calls, marker, _ = self._install("cpu", "Windows", "AMD64")
        self.assertEqual(marker, "cpu")
        torch_cmd = next(c for c in calls if "--require-hashes" in c)
        self.assertIn(f"{fetch.TORCH_INDEX}/cpu", torch_cmd)
        self.assertIn("1abeaa46fa7532ed35ed79146f4de5d7a9d4b30462c98052ea4ddfe781ea3eca", captured["torch-cpu.txt"])
        self.assertIn("torchvision==0.26.0+cpu", captured["torch-cpu.txt"])
        self.assertTrue(any("--no-registry" in c for c in calls))
        self.assertIn("CPU self-check", calls[-1][-1])

        calls, marker, _ = self._install("mps", "Darwin", "arm64")
        self.assertEqual(marker, "mps")
        self.assertFalse(any("--no-registry" in c for c in calls), "--no-registry 只有 Windows 有")
        self.assertTrue(any("--require-hashes" in c for c in calls))
        self.assertIn("MPS self-check", calls[-1][-1])

        calls, marker, _ = self._install("rocm", "Windows", "AMD64")
        self.assertEqual(marker, "rocm")
        sdk = next(i for i, c in enumerate(calls) if fetch.ROCM_SDK[0] in c)
        torch_i = next(i for i, c in enumerate(calls) if fetch.ROCM_TORCH[0] in c)
        self.assertLess(sdk, torch_i, "先裝 ROCm SDK 再裝 torch")
        self.assertIn("ROCm self-check", calls[-1][-1])

        calls, marker, _ = self._install("cu128", "Linux", "x86_64")
        self.assertEqual(marker, "cu128")
        self.assertTrue(any(f"{fetch.TORCH_INDEX}/cu128" in c for c in calls))

        calls, marker, _ = self._install("cu128", "Windows", "AMD64")
        self.assertTrue(any(c[-1].endswith("+cu128-cp312-cp312-win_amd64.whl") for c in calls if "--no-index" in c),
                        "Windows 的 NVIDIA 照舊用釘好、驗過的 wheel")
        with self.assertRaises(OSError):
            self._install("mps", "Darwin", "x86_64")

    def test_uv_comes_out_of_the_mac_and_linux_tarballs(self):
        import tarfile
        fetch = installer()
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            downloads = tmp / "downloads"
            downloads.mkdir()
            name = fetch.UV_ASSETS[("Darwin", "arm64")][0]
            payload = b"#!/bin/sh\necho uv\n"
            with tarfile.open(downloads / name, "w:gz") as bundle:
                info = tarfile.TarInfo("uv-aarch64-apple-darwin/uv")
                info.size = len(payload)
                bundle.addfile(info, io.BytesIO(payload))
                info = tarfile.TarInfo("uv-aarch64-apple-darwin/uvx")
                info.size = 1
                bundle.addfile(info, io.BytesIO(b"x"))
            with patch.object(fetch, "download", lambda *a, **k: None):
                uv = fetch.fetch_uv(tmp, downloads, ("Darwin", "arm64"))
            self.assertEqual(uv.name, "uv")
            self.assertEqual(uv.read_bytes(), payload)
        self.assertEqual(set(fetch.UV_ASSETS), {("Windows", "x86_64"), ("Darwin", "arm64"), ("Linux", "x86_64")})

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
