# SPDX-License-Identifier: GPL-3.0-only
"""Fetch the default WAI v17 checkpoint from the uploader's Civitai release."""
from __future__ import annotations

import argparse
import http.client
from pathlib import Path
import sys
import urllib.error

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

import file_lock
from scripts.fetch_engine_runtime import DISK_FULL, InsufficientSpace, download, file_size, matches, require_space

MODELS_DIR = ROOT / "data" / "engine-models"
MODEL_NAME = "waiIllustriousSDXL_v170.safetensors"
MODEL_URL = "https://civitai.com/api/download/models/2883731?fileId=2763986"
MODEL_PAGE = "https://civitai.com/models/827184?modelVersionId=2883731"
MODEL_SIZE = 6938040682
MODEL_SHA256 = "f116b0c78ff441467b0cdc8f1936e1ed18ea31e9997c7b132b1b8db533f0bd04"
MANUAL_REQUIRED = 4


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Return 0 if verified, 3 otherwise.")
    parser.add_argument("--models-dir", type=Path, default=MODELS_DIR)
    args = parser.parse_args(argv)
    directory = args.models_dir.resolve()
    target = directory / "checkpoints" / MODEL_NAME
    try:
        if args.check:
            return 0 if matches(target, MODEL_SIZE, MODEL_SHA256) else 3
        target.parent.mkdir(parents=True, exist_ok=True)
        (directory / "loras").mkdir(exist_ok=True)
        with file_lock.locked(target):
            if matches(target, MODEL_SIZE, MODEL_SHA256):
                return 0
            part = target.with_name(target.name + ".part")
            remaining = MODEL_SIZE - file_size(part)
            require_space(target.parent, remaining if remaining >= 0 else MODEL_SIZE)
            download(MODEL_URL, target, MODEL_SIZE, MODEL_SHA256)
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            print(f"Download access denied. Download {MODEL_PAGE} manually and save it as {target}", file=sys.stderr)
            return MANUAL_REQUIRED
        print(f"Model download failed: {exc}", file=sys.stderr)
        return 1
    except InsufficientSpace as exc:
        print(exc, file=sys.stderr)
        return DISK_FULL
    except (OSError, http.client.HTTPException) as exc:
        print(f"Model download failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
