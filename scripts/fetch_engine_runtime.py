# SPDX-License-Identifier: GPL-3.0-only
"""Install Mochi's standalone Windows x64 inference environment into data/engine-runtime."""
from __future__ import annotations

import argparse
import hashlib
import http.client
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

import engine_host
import file_lock

RUNTIME_DIR = ROOT / "data" / "engine-runtime"
REQUIREMENTS = ROOT / "engine" / "requirements-runtime.txt"
DOWNLOAD_GB = 3
UV_VERSION = "0.9.18"
UV_ARCHIVE = "uv-x86_64-pc-windows-msvc.zip"
UV_URL = f"https://github.com/astral-sh/uv/releases/download/{UV_VERSION}/{UV_ARCHIVE}"
UV_SIZE = 21509695
UV_SHA256 = "28cbe5d30907a774bfe27a517a39b494ec6f7d3816bda8bbf6f9645490449182"
PYTHON_VERSION = "3.12.12"
WHEELS = {
    "cu126": (
        ("torch", "2.11.0", 2596453924, "1b7d728ddcf84b12f64ca10ec5f6ce91dd9edcc5e62ed5f0a7260ca00f029e8b"),
        ("torchvision", "0.26.0", 8745815, "10cc643e8c01634728e4f96b725a6096ea8cec423f2b8ba234ad139947b2ae17"),
    ),
    "cu128": (
        ("torch", "2.11.0", 2753189216, "7c78215c3af4f62e63f2b2e360f1722fc719b0853c7ac22666483d9810613a4c"),
        ("torchvision", "0.26.0", 9585013, "8c0d1c4fbb2c9a4d5d41d0aaa87da20e525bcb2a154ce405725b0be59456804b"),
    ),
}
DISK_FULL = 5


class InsufficientSpace(OSError):
    pass


def require_space(directory: Path, needed: int) -> None:
    available = shutil.disk_usage(directory).free
    if available < needed:
        raise InsufficientSpace(f"Need {needed / 1e9:.1f} GB free at {directory}; have {available / 1e9:.1f} GB")


def file_size(path: Path) -> int:
    try:
        return path.stat().st_size
    except FileNotFoundError:
        return 0


def matches(path: Path, size: int, sha256: str) -> bool:
    if file_size(path) != size:
        return False
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(4 * 1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest() == sha256


def download(url: str, dest: Path, size: int, sha256: str) -> None:
    """Keep incomplete bytes next to the target. Publish only a verified complete file."""
    if dest.exists():
        print(f"checking sha256: {dest.name}", flush=True)
        if matches(dest, size, sha256):
            return
    part = dest.with_name(dest.name + ".part")
    transferred = 0
    started = time.monotonic()
    last_log = 0.0
    for attempt in range(4):
        try:
            have = file_size(part)
            if have > size:
                part.unlink()
                have = 0
            if have < size:
                headers = {"User-Agent": "Mochi engine setup", "Accept-Encoding": "identity",
                           "Range": f"bytes={have}-"}
                with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=45) as response:
                    if response.status == 206:
                        got = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", response.headers.get("Content-Range", ""))
                        if not got or tuple(map(int, got.groups())) != (have, size - 1, size):
                            raise OSError("Unexpected Content-Range from download server")
                    elif response.status == 200:
                        have = 0  # The server ignored Range. Start over instead of appending.
                    else:
                        raise OSError(f"Unexpected HTTP status {response.status}")
                    # Check again if Range was ignored or another process used disk space.
                    require_space(dest.parent, size - have)
                    with part.open("ab" if have else "wb") as out:
                        while have < size:
                            chunk = response.read(min(1024 * 1024, size - have))
                            if not chunk:
                                raise OSError("Download ended early")
                            out.write(chunk)
                            have += len(chunk)
                            transferred += len(chunk)
                            now = time.monotonic()
                            if now - last_log >= 1 or have == size:
                                speed = transferred / max(0.01, now - started) / 1e6
                                print(f"{have * 100 // size}%   {have / 1e6:.1f}/{size / 1e6:.1f} MB  {speed:.2f} MB/s", flush=True)
                                last_log = now
            print(f"checking sha256: {dest.name}", flush=True)
            if not matches(part, size, sha256):
                part.unlink()
                raise OSError(f"SHA256 mismatch: {dest.name}")
            os.replace(part, dest)
            print(f"Downloaded {dest.name}: {transferred} bytes this run", flush=True)
            return
        except InsufficientSpace:
            raise
        except (OSError, http.client.HTTPException) as exc:
            if attempt == 3:
                raise
            print(f"{exc}; retrying {dest.name}…", flush=True)
            time.sleep(2 ** attempt)


def install(directory: Path, cuda: str) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    ready = directory / engine_host.RUNTIME_READY
    with file_lock.locked(ready):
        if engine_host.runtime_ready(directory):
            return
        ready.unlink(missing_ok=True)
        downloads = directory / "downloads"
        downloads.mkdir(exist_ok=True)
        # Allow room for PyTorch's expanded DLLs and uv's cache during installation.
        reusable = sum(path.stat().st_size for path in downloads.iterdir() if path.is_file())
        require_space(directory, 11_000_000_000 - min(reusable, 3_000_000_000))

        archive = downloads / UV_ARCHIVE
        download(UV_URL, archive, UV_SIZE, UV_SHA256)
        uv = directory / "uv.exe"
        with zipfile.ZipFile(archive) as bundle, uv.open("wb") as out:
            member = next(name for name in bundle.namelist() if name.rsplit("/", 1)[-1] == "uv.exe")
            with bundle.open(member) as exe:
                shutil.copyfileobj(exe, out)

        env = {key: value for key, value in os.environ.items()
               if not key.startswith(("UV_", "PYTHON")) and key != "VIRTUAL_ENV"}
        env.update(UV_CACHE_DIR=str(directory / "cache"), UV_PYTHON_INSTALL_DIR=str(directory / "python"),
                   UV_NO_PROGRESS="1", UV_NO_MODIFY_PATH="1", PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1")

        def run(exe, *args):
            subprocess.run([str(exe), *map(str, args)], cwd=ROOT, env=env, check=True)

        print("Engine: installing Python", flush=True)
        run(uv, "--no-config", "python", "install", "--no-bin", "--no-registry", PYTHON_VERSION)
        python = engine_host.runtime_python(directory)
        if not python.is_file() or not (python.parent.parent / "pyvenv.cfg").is_file():
            run(uv, "--no-config", "venv", "--allow-existing", "--managed-python", "--python", PYTHON_VERSION, python.parent.parent)

        wheels = []
        for name, version, size, sha256 in WHEELS[cuda]:
            filename = f"{name}-{version}+{cuda}-cp312-cp312-win_amd64.whl"
            wheel = downloads / filename
            url = f"https://download-r2.pytorch.org/whl/{cuda}/{filename.replace('+', '%2B')}"
            print(f"Engine: downloading {name}", flush=True)
            download(url, wheel, size, sha256)
            wheels.append(wheel)

        print("Engine: installing packages", flush=True)
        run(uv, "--no-config", "pip", "sync", "--python", python, "--only-binary", ":all:",
            "--default-index", "https://pypi.org/simple", REQUIREMENTS)
        run(uv, "--no-config", "pip", "install", "--python", python, "--no-index", "--no-deps", *wheels)
        run(uv, "--no-config", "pip", "check", "--python", python)
        print("Engine: checking CUDA and imports", flush=True)
        run(python, "-I", "-B", "-c", f"""
import os, sys
sys.path.insert(0, {str(ROOT)!r})
from engine import __main__ as entry
args, _, _, _ = entry.configure_args()
entry.configure_compute(args)
import torch
import engine.api
import engine.runtime
if not torch.cuda.is_available() or torch.version.cuda != {cuda[2:4] + '.' + cuda[4:]!r}:
    raise RuntimeError('The installed PyTorch cannot use the selected CUDA runtime')
torch.ones(1, device='cuda').add_(1).cpu()
print('CUDA self-check:', torch.__version__, torch.cuda.get_device_name())
""")
        # A successful run no longer needs the archives or the uv cache. Interrupted runs do.
        shutil.rmtree(downloads)
        shutil.rmtree(directory / "cache", ignore_errors=True)
        marker = ready.with_suffix(".tmp")
        marker.write_bytes((cuda + "\n").encode("ascii"))
        os.replace(marker, ready)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Return 0 if installed, 3 otherwise.")
    parser.add_argument("--runtime-dir", type=Path, default=RUNTIME_DIR)
    args = parser.parse_args(argv)
    directory = args.runtime_dir.resolve()
    if engine_host.runtime_ready(directory):
        print(f"Engine runtime ready: {directory}")
        return 0
    if args.check:
        print(f"Engine runtime missing: {directory}")
        return 3
    if not engine_host.engine_platform_supported():
        print("The standalone engine requires Windows x64 and an NVIDIA GPU.", file=sys.stderr)
        return 1
    gpu = next((gpu for gpu in engine_host.gpu_probe() if gpu["vendor"] == "NVIDIA"), None)
    if gpu is None:
        print("No NVIDIA GPU was detected.", file=sys.stderr)
        return 1
    try:
        cuda = engine_host.torch_cuda(gpu)
        print(f"Engine runtime: {gpu['name']} / {cuda}", flush=True)
        install(directory, cuda)
    except ValueError as exc:
        print("Update the NVIDIA driver and try again." if str(exc) == "driver" else
              "The GPU architecture is not supported by these PyTorch wheels.", file=sys.stderr)
        return 1
    except InsufficientSpace as exc:
        print(exc, file=sys.stderr)
        return DISK_FULL
    except (OSError, subprocess.SubprocessError, zipfile.BadZipFile) as exc:
        print(f"Engine installation failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
