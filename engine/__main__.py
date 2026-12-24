# SPDX-License-Identifier: GPL-3.0-only
import argparse
import logging
import os
from pathlib import Path
import sys


ENGINE_DIR = Path(__file__).resolve().parent
VENDOR_DIR = ENGINE_DIR / "vendor"


def stage(name):
    """墨池開引擎時的預熱進度：engine_host 讀紀錄檔裡的這一行，換算成頂欄的進度條。"""
    print(f"[mochi-stage] {name}", flush=True)


def attention_args(core_args):
    choices = {"--use-sage-attention", "--use-split-cross-attention", "--use-quad-cross-attention",
               "--use-pytorch-cross-attention", "--use-flash-attention", "--use-ck-attention"}
    if choices.intersection(core_args):
        return []
    # 只看裝了沒有，不 import：sageattention 會連帶載入 torch，要等 configure_compute 先設好
    # cuda_malloc 等環境變數（ComfyUI main.py 也是先設環境、後載 torch）。
    import importlib.util

    try:
        found = importlib.util.find_spec("sageattention") is not None
    except (ImportError, ValueError):
        found = False
    return ["--use-sage-attention"] if found else []


BACKENDS = ("cuda", "rocm", "mps", "cpu")


def torch_build(system=None, machine=None, version=None):
    """裝的是哪一種 PyTorch：cuda／rocm／mps／cpu。不 import torch（要等 configure_compute 先設好環境變數），
    讀 torch/version.py 的版本字串：+cpu、+rocm…；Mac 的 arm64 是 MPS。MOCHI_ENGINE_BACKEND 可以手動指定。"""
    import platform

    forced = os.environ.get("MOCHI_ENGINE_BACKEND", "").strip().lower()
    if forced.startswith("cu"):
        forced = "cuda"
    if forced in BACKENDS:
        return forced
    system = system or platform.system()
    if system == "Darwin":
        return "mps" if (machine or platform.machine()).lower() in ("arm64", "aarch64") else "cpu"
    if version is None:
        version = ""
        import importlib.util
        import re

        try:
            spec = importlib.util.find_spec("torch")
            where = list(spec.submodule_search_locations or []) if spec else []
            if where:
                text = (Path(where[0]) / "version.py").read_text(encoding="utf-8", errors="replace")
                got = re.search(r"""__version__\s*=\s*['"]([^'"]+)['"]""", text)
                version = got.group(1) if got else ""
        except (ImportError, ValueError, OSError):
            version = ""
    version = str(version).lower()
    if "rocm" in version or "hip" in version:
        return "rocm"
    if "+cpu" in version:
        return "cpu"
    return "cuda"


def device_defaults(backend, core_args, no_fast=False):
    """依顯示卡種類給 ComfyUI 核心的預設參數。NVIDIA（cuda）跟以前一模一樣。
    - CPU：--cpu（不然核心會去找 CUDA），不強制 fp16（CPU 上 fp16 很慢、有些運算不支援），不加 --fast。
    - Mac（MPS）：精度讓核心自己挑（它知道 MPS 哪些能用 fp16），不加 --fast（fp16_accumulation 只有 CUDA）。
    - AMD（ROCm）：照樣 fp16，不加 --fast。"""
    defaults = []
    if os.name == "nt":
        defaults.append("--windows-standalone-build")
    if backend != "cpu":
        defaults += ["--reserve-vram", "1.0"]
    defaults += [
        "--preview-method", "latent2rgb",
        "--listen", "0.0.0.0",
        "--port", "8190",
        "--enable-cors-header",
    ]
    if backend == "cpu" and "--cpu" not in core_args:
        defaults.append("--cpu")
    if backend == "cuda" and not no_fast and "--fast" not in core_args:
        defaults += ["--fast", "fp16_accumulation", "autotune"]
    if backend in ("cuda", "rocm") and "--force-fp32" not in core_args:
        defaults.append("--force-fp16")
    if backend in ("cuda", "rocm"):
        defaults += attention_args(core_args)
    return defaults


def image_folder(root, output):
    """成品存哪裡。借用本機 ComfyUI 時，成品和上傳的原圖跟 ComfyUI 放同一個地方（output、input）：
    兩邊輪流畫，墨池的圖（成品牆、Hires 的原圖、清舊圖）不管哪邊開著都找得到，檔名編號也接著 ComfyUI 的往下排。"""
    if root is not None and (root / "output").is_dir():
        return root / "output"
    return output


def configure_args():
    local = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
    local.add_argument("--comfy-root", type=Path, help="Read models and extra_model_paths.yaml from this ComfyUI root.")
    local.add_argument("--models-dir", type=Path, help="Model directory. Overrides the models folder under --comfy-root.")
    local.add_argument("--output-dir", type=Path, default=ENGINE_DIR / "output", help="Engine output and runtime files.")
    local.add_argument("--no-fast", action="store_true", help="Do not add the default --fast fp16_accumulation autotune (reproducible runs).")
    local.add_argument("--parent-pid", type=int, help="Exit when this process (the Mochi server that started the engine) is gone.")
    local_args, core_args = local.parse_known_args()
    root = local_args.comfy_root.resolve() if local_args.comfy_root else None
    output = local_args.output_dir.resolve()
    models = (local_args.models_dir or (root or ENGINE_DIR) / "models").resolve()
    if "--help" in core_args or "-h" in core_args:
        print(local.format_help(), end="\n")
    else:
        if root is not None and not root.is_dir():
            local.error(f"--comfy-root is not a directory: {root}")
        if local_args.models_dir and not models.is_dir():
            local.error(f"--models-dir is not a directory: {models}")
        if root is not None and output.is_relative_to(root):
            local.error("--output-dir must be outside --comfy-root")

    # The portable Python's _pth file can place the installed ComfyUI first.
    # Drop that path so only the pinned modules can satisfy upstream imports.
    installed_root = Path(sys.executable).resolve().parent.parent / "ComfyUI"
    excluded = {installed_root}
    if root is not None:
        excluded.add(root)
    sys.path[:] = [str(VENDOR_DIR), str(ENGINE_DIR.parent)] + [
        item for item in sys.path if Path(item).resolve() not in excluded
    ]

    import comfy.options

    comfy.options.enable_args_parsing()
    backend = torch_build()
    defaults = device_defaults(backend, core_args, no_fast=local_args.no_fast)
    original_argv = sys.argv[:]
    try:
        sys.argv[1:] = [*defaults, *core_args]
        from comfy.cli_args import args
    finally:
        sys.argv[:] = original_argv
    # All of folder_paths' writable roots stay in our output directory.
    args.base_directory = str(output)
    args.models_directory = str(models)
    # 墨池照這個去找成品（server.comfy_output_dir：卡冊「用它做過的圖」、清舊圖）：報真的存圖的地方。
    # 以前一律報自己的 output，借用 ComfyUI 的時候就找錯資料夾（2026-12-24）。
    effective_argv = [original_argv[0], "--output-directory", str(image_folder(root, output)),
                      "--preview-method", args.preview_method.value, *defaults, *core_args]
    args.mochi_parent_pid = local_args.parent_pid
    args.mochi_backend = backend
    return args, root, output, effective_argv


def configure_compute(args):
    """Mirror the compute-related startup sequence in ComfyUI main.py at 6e8488ef9."""
    from comfy.cli_args import enables_dynamic_vram
    import cuda_malloc

    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["DO_NOT_TRACK"] = "1"
    if os.name == "nt" and args.cuda_device is None and args.default_device is None:
        os.environ.setdefault("CUDA_VISIBLE_DEVICES", "0")

    # comfy-aimdo（DynamicVRAM）只管 NVIDIA／AMD 的顯示卡記憶體。CPU、Mac 不載入：Mac 上只有純 Python 版，
    # 它找不到原生函式庫會丟例外，引擎整個開不起來。
    gpu_backend = getattr(args, "mochi_backend", "cuda") in ("cuda", "rocm")
    aimdo = None
    if gpu_backend:
        import comfy_aimdo.control as aimdo

    if aimdo is not None and enables_dynamic_vram():
        headroom = None if args.reserve_vram is None else int(args.reserve_vram * 1024 ** 3)
        aimdo.init(simple_vram_headroom=headroom, nvml_pressure=not args.disable_nvml_pressure)

    if os.name == "nt":
        os.environ["MIMALLOC_PURGE_DELAY"] = "0"
    os.environ["TORCH_ROCM_AOTRITON_ENABLE_EXPERIMENTAL"] = "1"
    if args.default_device is not None and args.cuda_device != "all":
        gpu = args.default_device
        devices = ",".join(map(str, [gpu, *(index for index in range(32) if index != gpu)]))
        os.environ.update(CUDA_VISIBLE_DEVICES=devices, HIP_VISIBLE_DEVICES=devices)
    if args.cuda_device not in (None, "all"):
        devices = str(args.cuda_device)
        os.environ.update(CUDA_VISIBLE_DEVICES=devices, HIP_VISIBLE_DEVICES=devices, ASCEND_RT_VISIBLE_DEVICES=devices)
    if args.oneapi_device_selector is not None:
        os.environ["ONEAPI_DEVICE_SELECTOR"] = args.oneapi_device_selector
    if args.deterministic:
        os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")
    if "rocm" in cuda_malloc.get_torch_version_noimport():
        os.environ["OCL_SET_SVM_SIZE"] = "4194304"

    import comfy.utils
    import comfy.memory_management
    import comfy.model_management as management
    import comfy.model_patcher

    # ComfyUI loads its node inference modules before activating DynamicVRAM.
    stage("nodes")
    import engine.nodes

    supported = management.is_nvidia() or (management.is_amd() and management.rocm_version >= (7, 14))
    if aimdo is not None and (args.enable_dynamic_vram or (enables_dynamic_vram() and supported)):
        if not args.enable_dynamic_vram and management.torch_version_numeric < (2, 8):
            logging.warning("DynamicVRAM requires PyTorch 2.8 or newer. Using legacy ModelPatcher.")
        else:
            devices = management.get_all_torch_devices()
            headroom = int(args.vram_headroom * 1024 ** 3)
            try:
                active = aimdo.init_devices((device.index, headroom) for device in devices)
            except TypeError:
                active = aimdo.init_devices(device.index for device in devices)
            if active:
                aimdo.set_log_info()
                comfy.model_patcher.CoreModelPatcher = comfy.model_patcher.ModelPatcherDynamic
                comfy.memory_management.aimdo_enabled = True
                logging.info("DynamicVRAM support detected and enabled")
            else:
                logging.warning("No working comfy-aimdo install detected. Using legacy ModelPatcher.")


def configure_folders(args, root, output):
    import folder_paths
    from utils.extra_config import load_extra_path_config

    if root is not None:
        config = root / "extra_model_paths.yaml"
        if config.is_file():
            load_extra_path_config(str(config))
    for configs in args.extra_model_paths_config or ():
        for config in configs:
            load_extra_path_config(config)
    images = image_folder(root, output)
    folder_paths.set_output_directory(str(images))
    if images != output and (root / "input").is_dir():
        folder_paths.set_input_directory(str(root / "input"))
    folder_paths.set_temp_directory(str(output / "temp"))
    (output / "temp").mkdir(parents=True, exist_ok=True)
    for category in ("checkpoints", "clip", "vae", "diffusion_models", "loras"):
        if root is not None:
            folder_paths.add_model_folder_path(category, str(root / "output" / category))
        folder_paths.add_model_folder_path(category, str(output / category))


def watch_parent(pid):
    """墨池伺服器開的引擎：伺服器不在了（關掉、當掉）就自己結束，不留在背景占顯示卡。"""
    import threading
    import time

    import psutil

    def loop():
        while True:
            time.sleep(2)
            try:
                alive = psutil.pid_exists(pid) and psutil.Process(pid).status() != psutil.STATUS_ZOMBIE
            except psutil.Error:
                alive = False
            if not alive:
                logging.info("Parent process %s is gone; engine exiting", pid)
                os._exit(0)

    threading.Thread(target=loop, name="parent-watch", daemon=True).start()


def main():
    stage("python")
    args, root, output, effective_argv = configure_args()
    if args.mochi_parent_pid:
        watch_parent(args.mochi_parent_pid)
    from comfy.cli_args import get_console_log_level
    import comfy.internal_logging  # Registers ComfyUI's DETAIL level.
    logging.basicConfig(level=get_console_log_level(args.verbose), format="%(levelname)s %(message)s")
    configure_folders(args, root, output)
    stage("torch")
    configure_compute(args)

    from aiohttp import web
    import comfy.model_management

    from engine.api import create_app
    from engine.runtime import ComfyBackend

    stage("server")
    comfy.model_management.set_cudnn_benchmark()
    backend = ComfyBackend(effective_argv, cache_enabled=not args.cache_none)
    app = create_app(backend, cors=args.enable_cors_header)
    web.run_app(app, host=args.listen.split(","), port=args.port, access_log=None)


if __name__ == "__main__":
    main()
