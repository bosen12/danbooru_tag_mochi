# SPDX-License-Identifier: GPL-3.0-only
"""Install Mochi's isolated ONNX runtime for PixAI Tagger into data/tagger-runtime.

Reuses the exact uv + pinned Python 3.12 bootstrap pattern from scripts/fetch_engine_runtime.py
so both GitHub clones and Windows portable zips (which lack pip/venv) get one-click GPU
acceleration without touching system Python or requiring a system CUDA Toolkit:

  NVIDIA (Windows/Linux x64, driver >= 580)   onnxruntime-gpu[cuda,cudnn] + nvidia-cublas (CUDA 13)
  NVIDIA (Windows/Linux x64, driver >= 525)   onnxruntime-gpu[cuda,cudnn]==1.24.4 + nvidia-cublas-cu12 (CUDA 12)
  Apple Silicon Mac (arm64)                   onnxruntime (CoreML + CPU)
  Other Windows / Linux x64                   onnxruntime (CPU)

Note: nocturna/pixai-tagger-v1.0-onnx uses operators that Microsoft DirectML rejects at
graph compilation time (E_INVALIDARG 0x80070057), so NVIDIA CUDA is used for GPU acceleration
on Windows/Linux and clean CPU ONNX Runtime is used on non-NVIDIA Windows/Linux machines.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import engine_host
import file_lock
from scripts import fetch_engine_runtime as engine_rt

RUNTIME_DIR = ROOT / "data" / "tagger-runtime"
READY_FILE = ".ready"
PYTHON_VERSION = engine_rt.PYTHON_VERSION  # "3.12.12"
CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0
DISK_FULL = engine_rt.DISK_FULL

SPACE_BYTES_BY = {
    "cuda13": 4_000_000_000,
    "cuda12": 4_000_000_000,
    "coreml": 700_000_000,
    "cpu": 700_000_000,
}

DOWNLOAD_LABEL_BY = {
    "cuda13": "~1.2 GB",
    "cuda12": "~1.2 GB",
    "coreml": "~60 MB",
    "cpu": "~60 MB",
}

PROVIDER_ORDER = (
    "CUDAExecutionProvider",
    "CoreMLExecutionProvider",
    "DmlExecutionProvider",
    "CPUExecutionProvider",
)

# Minimal valid ONNX IR v7 / opset 13 Identity(float[1]) graph (74 bytes) for real EP self-check.
_TINY_IDENTITY_ONNX_HEX = (
    "080712056d6f6368693a370a100a017812017922084964656e74697479120167"
    "5a0f0a0178120a0a08080112040a020801620f0a0179120a0a08080112040a02"
    "080142040a00100d"
)

_GPU_CACHE: dict[str, Any] = {"at": 0.0, "gpus": None}


def platform_key(system: str | None = None, machine: str | None = None) -> tuple[str, str]:
    return engine_rt.platform_key(system, machine)


def can_install(system: str | None = None, machine: str | None = None) -> bool:
    return platform_key(system, machine) in engine_rt.UV_ASSETS


def _parse_ver(text: Any) -> tuple[int, int]:
    m = re.match(r"^\s*(\d+)\.(\d+)", str(text or ""))
    return (int(m.group(1)), int(m.group(2))) if m else (0, 0)


def _cached_gpus() -> list[dict]:
    import time

    now = time.monotonic()
    if _GPU_CACHE["gpus"] is not None and now - _GPU_CACHE["at"] < 60.0:
        return _GPU_CACHE["gpus"]
    try:
        gpus = engine_host.gpu_probe()
    except Exception:
        gpus = []
    _GPU_CACHE.update(at=now, gpus=gpus)
    return gpus


def pick_backend(
    gpus: list[dict] | None = None,
    *,
    system: str | None = None,
    machine: str | None = None,
) -> str:
    key = platform_key(system, machine)
    if key == ("Darwin", "arm64"):
        return "coreml"
    if key not in (("Windows", "x86_64"), ("Linux", "x86_64")):
        return ""
    cards = _cached_gpus() if gpus is None else gpus
    nv = [c for c in cards if str(c.get("vendor") or "").upper() == "NVIDIA"]
    if nv:
        best_drv = max((_parse_ver(c.get("driver")) for c in nv), default=(0, 0))
        if best_drv >= (580, 0):
            return "cuda13"
        if best_drv >= (525, 60):
            return "cuda12"
    return "cpu"


def runtime_python(directory: Path = RUNTIME_DIR) -> Path:
    if os.name == "nt":
        return directory / "venv" / "Scripts" / "python.exe"
    return directory / "venv" / "bin" / "python"


def pick_preferred_provider(providers: list[str]) -> str:
    for p in PROVIDER_ORDER:
        if p in providers:
            return p
    return providers[0] if providers else ""


def runtime_meta(directory: Path = RUNTIME_DIR) -> dict[str, Any] | None:
    ready = directory / READY_FILE
    py = runtime_python(directory)
    if not ready.is_file() or not py.is_file():
        return None
    try:
        data = json.loads(ready.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return None
        return data
    except Exception:
        return None


def runtime_ready(directory: Path = RUNTIME_DIR) -> bool:
    return runtime_meta(directory) is not None


def _packages_for(backend: str) -> list[str]:
    if backend == "cuda13":
        return ["onnxruntime-gpu[cuda,cudnn]", "nvidia-cublas", "numpy", "pillow"]
    if backend == "cuda12":
        return ["onnxruntime-gpu[cuda,cudnn]==1.24.4", "nvidia-cublas-cu12~=12.0", "numpy", "pillow"]
    return ["onnxruntime", "numpy", "pillow"]


def _fallback_chain(backend: str) -> list[str]:
    if backend == "cuda13":
        return ["cuda13", "cuda12", "cpu"]
    if backend == "cuda12":
        return ["cuda12", "cpu"]
    if backend == "coreml":
        return ["coreml", "cpu"]
    return ["cpu"]


def _ensure_uv(directory: Path, downloads: Path, key: tuple[str, str]) -> Path:
    exe_name = "uv.exe" if key[0] == "Windows" else "uv"
    uv = directory / exe_name
    if uv.is_file() and uv.stat().st_size > 1_000_000:
        return uv
    shared = ROOT / "data" / "engine-runtime" / exe_name
    if shared.is_file() and shared.stat().st_size > 1_000_000:
        shutil.copy2(shared, uv)
        if key[0] != "Windows":
            uv.chmod(0o755)
        return uv
    return engine_rt.fetch_uv(directory, downloads, key)


def _self_check(python: Path, env: dict[str, str], backend: str) -> list[str]:
    want_ep = "CUDAExecutionProvider" if backend.startswith("cuda") else ""
    code = (
        "import json, numpy as np, PIL, onnxruntime as ort\n"
        "from PIL import Image, ImageOps\n"
        "if hasattr(ort, 'preload_dlls'):\n"
        "  ort.preload_dlls()\n"
        "provs = list(ort.get_available_providers())\n"
        f"want = {want_ep!r}\n"
        "if want:\n"
        "  opts = ort.SessionOptions()\n"
        "  opts.log_severity_level = 3\n"
        f"  raw = bytes.fromhex({_TINY_IDENTITY_ONNX_HEX!r})\n"
        "  sess = ort.InferenceSession(raw, sess_options=opts, providers=[want])\n"
        "  out = sess.run(None, {'x': np.array([1.0], dtype=np.float32)})[0]\n"
        "  if want not in sess.get_providers() or float(out[0]) != 1.0:\n"
        "    raise RuntimeError(f'EP check failed: {sess.get_providers()}')\n"
        "print(json.dumps(provs))\n"
    )
    res = subprocess.run(
        [str(python), "-I", "-B", "-c", code],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        timeout=90,
        creationflags=CREATE_NO_WINDOW,
    )
    if res.returncode != 0:
        detail = (res.stderr or res.stdout or "").strip()
        raise RuntimeError(f"self-check exit {res.returncode}: {detail[-300:]}")
    for line in reversed(res.stdout.splitlines()):
        s = line.strip()
        if s.startswith("["):
            got = json.loads(s)
            if isinstance(got, list):
                return [str(x) for x in got]
    raise RuntimeError(f"Tagger runtime self-check returned unexpected output: {res.stdout.strip()!r}")


_RE_RESOLVED = re.compile(r"Resolved\s+(\d+)\s+package", re.I)
_RE_DOWNLOADING = re.compile(r"Downloading\s+([^\s(]+)(?:\s+\(([\d.]+)\s*([KMG]i?B)\))?", re.I)
_RE_DOWNLOADED = re.compile(r"Downloaded\s+([^\s(]+)", re.I)
_RE_PREPARED = re.compile(r"Prepared\s+(\d+)\s+package", re.I)
_RE_INSTALLED = re.compile(r"Installed\s+(\d+)\s+package", re.I)


def _size_to_mb(val: str, unit: str) -> float:
    n = float(val)
    u = unit.lower()
    if u.startswith("g"):
        return n * 1024.0
    if u.startswith("k"):
        return n / 1024.0
    return n


def _run_pip_streaming(
    uv: Path,
    python: Path,
    pkgs: list[str],
    env: dict[str, str],
    emit: Callable[[str, float, str], None],
    backend: str,
) -> None:
    cmd = [
        str(uv),
        "--no-config",
        "pip",
        "install",
        "--python",
        str(python),
        "--only-binary",
        ":all:",
        "--default-index",
        "https://pypi.org/simple",
        *pkgs,
    ]
    proc = subprocess.Popen(
        cmd,
        cwd=ROOT,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        creationflags=CREATE_NO_WINDOW,
    )
    tail: list[str] = []
    weights: dict[str, float] = {}
    done_pkgs: set[str] = set()
    resolved_total = max(len(pkgs), 1)
    assert proc.stdout is not None
    for raw in proc.stdout:
        line = raw.strip()
        if not line:
            continue
        tail.append(line)
        if len(tail) > 25:
            tail.pop(0)
        m = _RE_RESOLVED.search(line)
        if m:
            resolved_total = max(int(m.group(1)), 1)
            emit(f"resolving:{backend}", 34.0, f"{resolved_total}")
            continue
        m = _RE_DOWNLOADING.search(line)
        if m:
            pkg = m.group(1)
            mb = _size_to_mb(m.group(2), m.group(3)) if m.group(2) and m.group(3) else 10.0
            weights[pkg] = max(mb, 1.0)
            frac = min(len(weights) / max(resolved_total, len(weights)), 1.0)
            pct = 36.0 + frac * 6.0
            emit(f"downloading_pkg:{backend}", pct, pkg)
            continue
        m = _RE_DOWNLOADED.search(line)
        if m:
            pkg = m.group(1)
            done_pkgs.add(pkg)
            if weights:
                tot_w = sum(weights.values())
                got_w = sum(w for k, w in weights.items() if k in done_pkgs)
                frac = got_w / max(tot_w, 1.0)
                # Blend weight progress with package count so early tiny wheels still feel responsive
                cnt_frac = len(done_pkgs) / max(len(weights), 1)
                blended = 0.65 * frac + 0.35 * cnt_frac
            else:
                blended = min(len(done_pkgs) / max(resolved_total, 1), 1.0)
            pct = 42.0 + blended * 36.0
            emit(f"downloading_pkg:{backend}", min(pct, 78.0), pkg)
            continue
        if _RE_PREPARED.search(line):
            emit(f"unpacking:{backend}", 82.0, "")
            continue
        if _RE_INSTALLED.search(line):
            emit(f"installed:{backend}", 86.0, "")
            continue
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"uv pip install exited {rc}: {' | '.join(tail[-5:])}")


def install(
    directory: Path = RUNTIME_DIR,
    backend: str | None = None,
    *,
    system: str | None = None,
    machine: str | None = None,
    progress: Callable[..., None] | None = None,
) -> dict[str, Any]:
    """Create or verify data/tagger-runtime/ and return its metadata dict."""
    key = platform_key(system, machine)
    if key not in engine_rt.UV_ASSETS:
        raise OSError(f"No tagger runtime for {key[0]} {key[1]}")
    chosen = backend or pick_backend(system=system, machine=machine)
    if not chosen:
        raise OSError(f"No tagger backend for {key[0]} {key[1]}")

    def emit(stage: str, pct: float, detail: str = "") -> None:
        print(f"Tagger: {stage} ({pct:.0f}%)" + (f" {detail}" if detail else ""), flush=True)
        if progress is not None:
            try:
                progress(stage, pct, detail)
            except TypeError:
                try:
                    progress(stage, pct)
                except Exception:
                    pass
            except Exception:
                pass

    directory = directory.resolve()
    directory.mkdir(parents=True, exist_ok=True)
    ready = directory / READY_FILE
    with file_lock.locked(ready):
        existing = runtime_meta(directory)
        if existing is not None and (not backend or existing.get("backend") == backend):
            emit("ready", 100.0)
            return existing
        ready.unlink(missing_ok=True)

        downloads = directory / "downloads"
        downloads.mkdir(exist_ok=True)
        engine_rt.require_space(directory, SPACE_BYTES_BY.get(chosen, 1_500_000_000))

        emit("downloading_uv", 10.0)
        uv = _ensure_uv(directory, downloads, key)

        env = {
            k: v
            for k, v in os.environ.items()
            if not k.startswith(("UV_", "PYTHON")) and k != "VIRTUAL_ENV"
        }
        env.update(
            UV_CACHE_DIR=str(directory / "cache"),
            UV_PYTHON_INSTALL_DIR=str(directory / "python"),
            UV_NO_PROGRESS="1",
            UV_NO_MODIFY_PATH="1",
            PYTHONUTF8="1",
            PYTHONDONTWRITEBYTECODE="1",
        )

        def run(exe: Path, *args: Any, check: bool = True) -> subprocess.CompletedProcess:
            return subprocess.run(
                [str(exe), *map(str, args)],
                cwd=ROOT,
                env=env,
                check=check,
                creationflags=CREATE_NO_WINDOW,
            )

        emit("installing_python", 25.0)
        run(
            uv,
            "--no-config",
            "python",
            "install",
            "--no-bin",
            *(["--no-registry"] if key[0] == "Windows" else []),
            PYTHON_VERSION,
        )
        python = runtime_python(directory)
        venv_dir = directory / "venv"
        if not python.is_file() or not (venv_dir / "pyvenv.cfg").is_file():
            run(
                uv,
                "--no-config",
                "venv",
                "--allow-existing",
                "--managed-python",
                "--python",
                PYTHON_VERSION,
                venv_dir,
            )

        actual_backend = chosen
        providers: list[str] = []
        attempts = _fallback_chain(chosen)
        last_err: Exception | None = None

        for idx, cand in enumerate(attempts):
            emit(f"installing_packages:{cand}", 32.0 if idx == 0 else 50.0, "")
            pkgs = _packages_for(cand)
            try:
                if idx > 0 or existing is not None:
                    # Re-create clean venv on fallback or backend change so old CUDA/DML DLLs don't clash
                    run(
                        uv,
                        "--no-config",
                        "venv",
                        "--clear",
                        "--managed-python",
                        "--python",
                        PYTHON_VERSION,
                        venv_dir,
                    )
                _run_pip_streaming(uv, python, pkgs, env, emit, cand)
                emit("checking", 91.0, "")
                providers = _self_check(python, env, cand)
                actual_backend = cand
                last_err = None
                break
            except Exception as exc:
                last_err = exc
                print(f"Tagger: backend {cand} failed ({exc}); trying fallback…", flush=True)

        if last_err is not None:
            raise RuntimeError(f"Tagger runtime installation failed: {last_err}") from last_err

        shutil.rmtree(downloads, ignore_errors=True)
        shutil.rmtree(directory / "cache", ignore_errors=True)

        meta = {
            "backend": actual_backend,
            "providers": providers,
            "preferred": pick_preferred_provider(providers),
            "python": PYTHON_VERSION,
        }
        marker = ready.with_suffix(".tmp")
        marker.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(marker, ready)
        emit("ready", 100.0)
        return meta


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Return 0 if installed, 3 otherwise.")
    parser.add_argument("--runtime-dir", type=Path, default=RUNTIME_DIR)
    parser.add_argument(
        "--backend",
        choices=("cuda13", "cuda12", "coreml", "cpu"),
        help="Override auto-detected ONNX Runtime backend.",
    )
    args = parser.parse_args(argv)
    directory = args.runtime_dir.resolve()
    if args.check:
        meta = runtime_meta(directory)
        if meta is not None:
            print(f"Tagger runtime ready: {directory} ({meta.get('preferred')}, {meta.get('backend')})")
            return 0
        print(f"Tagger runtime missing: {directory}")
        return 3
    if not can_install():
        print("Isolated tagger runtime requires Windows x64, Linux x64, or Apple Silicon Mac.", file=sys.stderr)
        return 1
    try:
        meta = install(directory, args.backend)
        print(f"Tagger runtime installed: {meta.get('preferred')} ({meta.get('backend')}, {directory})")
        return 0
    except engine_rt.InsufficientSpace as exc:
        print(exc, file=sys.stderr)
        return DISK_FULL
    except (OSError, subprocess.SubprocessError, zipfile.BadZipFile, RuntimeError) as exc:
        print(f"Tagger runtime installation failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
