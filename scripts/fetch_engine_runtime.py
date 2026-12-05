# SPDX-License-Identifier: GPL-3.0-only
"""Install Mochi's standalone inference environment into data/engine-runtime.

Which PyTorch comes from engine_host.pick_backend():
  cu128／cu126  NVIDIA. Windows: pinned wheels with resumable, verified downloads. Linux: the PyTorch CUDA index.
  rocm          AMD Radeon RX 9000／7900／7800／7700 on Windows 11 (AMD's official ROCm 7.2.1 wheels, experimental).
  mps           Apple Silicon Macs (PyTorch's macOS arm64 wheels, experimental).
  cpu           No usable GPU. Works everywhere, but an SDXL image takes minutes.
"""
from __future__ import annotations

import argparse
import hashlib
import http.client
import os
from pathlib import Path
import re
import shutil
import platform
import subprocess
import sys
import tarfile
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
# 準備面板那句「引擎約幾 GB」：各種 PyTorch 差很多（CUDA 的 torch 一個檔就 2.7 GB，CPU、Mac 的不到 300 MB）。
DOWNLOAD_GB_BY = {"cu128": 3, "cu126": 3, "rocm": 4, "mps": 1, "cpu": 1}
# 安裝途中要留的空間（解開的 DLL、uv 的快取）。
SPACE_BY = {"cu128": 11_000_000_000, "cu126": 11_000_000_000, "rocm": 12_000_000_000, "mps": 4_000_000_000, "cpu": 4_000_000_000}
UV_VERSION = "0.9.18"
UV_ARCHIVE = "uv-x86_64-pc-windows-msvc.zip"
UV_URL = f"https://github.com/astral-sh/uv/releases/download/{UV_VERSION}/{UV_ARCHIVE}"
UV_SIZE = 21509695
UV_SHA256 = "28cbe5d30907a774bfe27a517a39b494ec6f7d3816bda8bbf6f9645490449182"
# 各平台的 uv（大小、sha256 照 GitHub 發布頁的 API）。
UV_ASSETS = {
    ("Windows", "x86_64"): (UV_ARCHIVE, UV_SIZE, UV_SHA256),
    ("Darwin", "arm64"): ("uv-aarch64-apple-darwin.tar.gz", 18986443,
                          "dc3bee4abbb3bac267a3985a23ea7617d19d41ff381dbaf560ba415ad65af68f"),
    ("Linux", "x86_64"): ("uv-x86_64-unknown-linux-gnu.tar.gz", 22270189,
                          "c2def3db178ade63933fa15ffc96e882c196ce53e06173dcee05b36c5f6f68f5"),
}
PYTHON_VERSION = "3.12.12"
TORCH_INDEX = "https://download.pytorch.org/whl"
# CPU（Windows、Linux x64）和 Mac（arm64）：PyTorch 自己的索引，照 sha256 驗。
# 同一個檔名在 PyPI 和 PyTorch 索引上的 sha256 不一樣，這裡的是 PyTorch 索引那份，所以一定從那裡裝。
HASHED_TORCH = {
    "cpu": (f"{TORCH_INDEX}/cpu", (
        ("torch==2.11.0+cpu", ("1abeaa46fa7532ed35ed79146f4de5d7a9d4b30462c98052ea4ddfe781ea3eca",
                               "f82e2ae20c1545bb03997d1cc3143d94e14b800038669ee1aca45808a9acc338")),
        ("torchvision==0.26.0+cpu", ("52aa8401850a9792e71a8a1e65ac004e2b23622a6b6fd278cd11179efbefc65b",
                                     "cf547dc0975eb40bc3249be4ccbeb736597d2c3ece305b1c4e5b7a5dd7363567")),
    )),
    "mps": (f"{TORCH_INDEX}/cpu", (
        ("torch==2.11.0", ("43b35116802c85fb88d99f4a396b8bd4472bfca1dd82e69499e5a4f9b8b4e252",)),
        ("torchvision==0.26.0", ("c409e1c3fdebec7a3834465086dbda8bf7680eff79abf7fd2f10c6b59520a7a4",)),
    )),
}
# AMD 官方 Windows PyTorch（ROCm 7.2.1，只有 Python 3.12）。AMD 沒公布 sha256，靠 HTTPS 和它自己的網址。
ROCM_BASE = "https://repo.radeon.com/rocm/windows/rocm-rel-7.2.1"
ROCM_SDK = (f"{ROCM_BASE}/rocm_sdk_core-7.2.1-py3-none-win_amd64.whl",
            f"{ROCM_BASE}/rocm_sdk_devel-7.2.1-py3-none-win_amd64.whl",
            f"{ROCM_BASE}/rocm_sdk_libraries_custom-7.2.1-py3-none-win_amd64.whl",
            f"{ROCM_BASE}/rocm-7.2.1.tar.gz")
ROCM_TORCH = (f"{ROCM_BASE}/torch-2.9.1%2Brocm7.2.1-cp312-cp312-win_amd64.whl",
              f"{ROCM_BASE}/torchvision-0.24.1%2Brocm7.2.1-cp312-cp312-win_amd64.whl")


def platform_key(system: str | None = None, machine: str | None = None) -> tuple[str, str]:
    return (system or platform.system(), engine_host._arch(machine))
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


def self_check(backend: str) -> str:
    """裝好之後在新環境裡跑一次：引擎的開機順序（含裝置參數）、import、在選定的裝置上算一個數。"""
    if backend.startswith("cu"):
        device = f"""
if not torch.cuda.is_available() or torch.version.cuda != {backend[2:4] + '.' + backend[4:]!r}:
    raise RuntimeError('The installed PyTorch cannot use the selected CUDA runtime')
torch.ones(1, device='cuda').add_(1).cpu()
print('CUDA self-check:', torch.__version__, torch.cuda.get_device_name())
"""
    elif backend == "rocm":
        device = """
if not torch.cuda.is_available() or not getattr(torch.version, 'hip', None):
    raise RuntimeError('The installed PyTorch cannot see the AMD GPU (needs Windows 11 and Adrenalin 26.2.2 or newer)')
torch.ones(1, device='cuda').add_(1).cpu()
print('ROCm self-check:', torch.__version__, torch.cuda.get_device_name())
"""
    elif backend == "mps":
        device = """
if not torch.backends.mps.is_available():
    raise RuntimeError('This Mac cannot use the Apple GPU (MPS)')
torch.ones(1, device='mps').add_(1).cpu()
print('MPS self-check:', torch.__version__)
"""
    else:
        device = """
torch.ones(1).add_(1)
print('CPU self-check:', torch.__version__)
"""
    return f"""
import os, sys
sys.path.insert(0, {str(ROOT)!r})
from engine import __main__ as entry
args, _, _, _ = entry.configure_args()
entry.configure_compute(args)
import torch
import engine.api
import engine.runtime
{device}"""


def fetch_uv(directory: Path, downloads: Path, key: tuple[str, str]) -> Path:
    name, size, sha256 = UV_ASSETS[key]
    archive = downloads / name
    download(f"https://github.com/astral-sh/uv/releases/download/{UV_VERSION}/{name}", archive, size, sha256)
    exe_name = "uv.exe" if key[0] == "Windows" else "uv"
    uv = directory / exe_name
    if name.endswith(".zip"):
        with zipfile.ZipFile(archive) as bundle, uv.open("wb") as out:
            member = next(n for n in bundle.namelist() if n.rsplit("/", 1)[-1] == exe_name)
            with bundle.open(member) as exe:
                shutil.copyfileobj(exe, out)
    else:
        with tarfile.open(archive) as bundle, uv.open("wb") as out:
            member = next(m for m in bundle.getmembers() if m.isfile() and m.name.rsplit("/", 1)[-1] == exe_name)
            shutil.copyfileobj(bundle.extractfile(member), out)
        uv.chmod(0o755)
    return uv


def install(directory: Path, backend: str, *, system: str | None = None, machine: str | None = None) -> None:
    key = platform_key(system, machine)
    if key not in UV_ASSETS:
        raise OSError(f"No engine runtime for {key[0]} {key[1]}")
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
        require_space(directory, SPACE_BY.get(backend, 11_000_000_000) - min(reusable, 3_000_000_000))

        uv = fetch_uv(directory, downloads, key)

        env = {k: v for k, v in os.environ.items()
               if not k.startswith(("UV_", "PYTHON")) and k != "VIRTUAL_ENV"}
        env.update(UV_CACHE_DIR=str(directory / "cache"), UV_PYTHON_INSTALL_DIR=str(directory / "python"),
                   UV_NO_PROGRESS="1", UV_NO_MODIFY_PATH="1", PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1")

        def run(exe, *args, check=True):
            return subprocess.run([str(exe), *map(str, args)], cwd=ROOT, env=env, check=check).returncode

        print("Engine: installing Python", flush=True)
        # --no-registry 只有 Windows 有（不寫進 Windows 登錄檔）。
        run(uv, "--no-config", "python", "install", "--no-bin", *(["--no-registry"] if key[0] == "Windows" else []), PYTHON_VERSION)
        python = engine_host.runtime_python(directory)
        if not python.is_file() or not (python.parent.parent / "pyvenv.cfg").is_file():
            run(uv, "--no-config", "venv", "--allow-existing", "--managed-python", "--python", PYTHON_VERSION, python.parent.parent)

        wheels = []
        if backend in WHEELS and key[0] == "Windows":
            for name, version, size, sha256 in WHEELS[backend]:
                filename = f"{name}-{version}+{backend}-cp312-cp312-win_amd64.whl"
                wheel = downloads / filename
                url = f"https://download-r2.pytorch.org/whl/{backend}/{filename.replace('+', '%2B')}"
                print(f"Engine: downloading {name}", flush=True)
                download(url, wheel, size, sha256)
                wheels.append(wheel)

        print("Engine: installing packages", flush=True)
        run(uv, "--no-config", "pip", "sync", "--python", python, "--only-binary", ":all:",
            "--default-index", "https://pypi.org/simple", REQUIREMENTS)
        print(f"Engine: installing PyTorch ({backend})", flush=True)
        if wheels:
            run(uv, "--no-config", "pip", "install", "--python", python, "--no-index", "--no-deps", *wheels)
        elif backend in HASHED_TORCH:
            index, pins = HASHED_TORCH[backend]
            pinned = downloads / f"torch-{backend}.txt"
            pinned.write_bytes("".join(
                spec + "".join(f" --hash=sha256:{h}" for h in hashes) + "\n" for spec, hashes in pins).encode("ascii"))
            run(uv, "--no-config", "pip", "install", "--python", python, "--no-deps", "--only-binary", ":all:",
                "--require-hashes", "--index-url", index, "-r", pinned)
        elif backend == "rocm":
            # AMD 的說明：先裝 ROCm SDK（其中 rocm 是原始碼包，要讓 uv 自己建），再裝 torch。
            run(uv, "--no-config", "pip", "install", "--python", python, "--no-deps", *ROCM_SDK)
            run(uv, "--no-config", "pip", "install", "--python", python, "--no-deps", *ROCM_TORCH)
        else:
            # Linux 的 NVIDIA：PyTorch 的 CUDA 索引（沒有釘 sha256 的那組只有 Windows）。
            run(uv, "--no-config", "pip", "install", "--python", python, "--no-deps", "--only-binary", ":all:",
                "--index-url", f"{TORCH_INDEX}/{backend}", "torch==2.11.0", "torchvision==0.26.0")
        if run(uv, "--no-config", "pip", "check", "--python", python, check=backend != "rocm"):
            # AMD 的 torch 2.9.1 跟釘好的其他套件（照 2.11 選的）版本要求可能對不齊；能不能跑交給下面的自我檢查。
            print("Engine: pip check reported version mismatches; relying on the self-check", flush=True)
        print(f"Engine: checking {backend} and imports", flush=True)
        run(python, "-I", "-B", "-c", self_check(backend))
        # A successful run no longer needs the archives or the uv cache. Interrupted runs do.
        shutil.rmtree(downloads)
        shutil.rmtree(directory / "cache", ignore_errors=True)
        marker = ready.with_suffix(".tmp")
        marker.write_bytes((backend + "\n").encode("ascii"))
        os.replace(marker, ready)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Return 0 if installed, 3 otherwise.")
    parser.add_argument("--runtime-dir", type=Path, default=RUNTIME_DIR)
    parser.add_argument("--backend", choices=sorted(DOWNLOAD_GB_BY),
                        help="Install this PyTorch instead of the detected one (e.g. cpu when the GPU path fails).")
    args = parser.parse_args(argv)
    directory = args.runtime_dir.resolve()
    if engine_host.runtime_ready(directory):
        print(f"Engine runtime ready: {directory}")
        return 0
    if args.check:
        print(f"Engine runtime missing: {directory}")
        return 3
    choice = engine_host.pick_backend()
    if args.backend:
        choice = dict(choice, backend=args.backend)
    backend = choice["backend"]
    if backend is None:
        print({"driver": "Update the NVIDIA driver and try again.",
               "intel-mac": "The built-in engine supports Apple Silicon Macs only.",
               }.get(choice["reason"], "The standalone engine needs Windows x64, Linux x64 or an Apple Silicon Mac."),
              file=sys.stderr)
        return 1
    try:
        name = (choice.get("gpu") or {}).get("name") or "CPU"
        print(f"Engine runtime: {name} / {backend}", flush=True)
        install(directory, backend)
    except InsufficientSpace as exc:
        print(exc, file=sys.stderr)
        return DISK_FULL
    except (OSError, subprocess.SubprocessError, zipfile.BadZipFile) as exc:
        print(f"Engine installation failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
