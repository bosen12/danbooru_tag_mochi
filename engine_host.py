"""墨池內建生圖引擎（engine/）的開關、啟動與換手。

實驗功能（設定視窗「實驗功能」裡的開關，預設關）。關著時這裡什麼都不做：
server.comfy_base() 照舊回 ComfyUI 的網址，不探測、不開程序。

開著時（自動模式）：
- ComfyUI 連得上就用 ComfyUI；
- 連不上（沒開、當掉）就在背景開內建引擎（engine/，模仿 ComfyUI 的 API），開好之後改送給它；
- ComfyUI 又開了，等引擎閒下來（沒有排隊、最後一次用過 60 秒以上）就關掉引擎，把顯示卡讓回去；
- 一張圖送出之後不換邊（引擎在忙、剛用過都不換），history／view 才拿得到圖。

引擎要一個裝了 torch 的 Python。可以借用使用者 ComfyUI 自己的那份：ComfyUI 開著的時候記下它的
根目錄和 Python（data/engine.json）；之後 ComfyUI 沒開也知道去哪裡找。也可以用環境變數或
config.json 指定（engine.python、engine.comfyRoot、engine.modelsDir）。沒有可借用的環境時，使用
準備面板安裝的 data/engine-runtime 與 data/engine-models。
"""
from __future__ import annotations

import json
import os
import platform
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ENGINE_DIR = ROOT / "engine"
STATE_PATH = Path(os.environ.get("ENGINE_STATE_PATH") or ROOT / "data" / "engine.json")
OUTPUT_DIR = Path(os.environ.get("ENGINE_OUTPUT_DIR") or ROOT / "data" / "engine-output")
LOG_PATH = Path(os.environ.get("ENGINE_LOG_PATH") or ROOT / "data" / "engine.log")
RUNTIME_READY = ".ready"

# 引擎開好要多久：載入 torch、CUDA，第一次約 10～20 秒
START_TIMEOUT = float(os.environ.get("ENGINE_START_TIMEOUT") or 120)
# ComfyUI 連不上多久才開引擎（伺服器剛啟動時 ComfyUI 可能也正在啟動）
DOWN_GRACE = float(os.environ.get("ENGINE_DOWN_GRACE") or 8)
# 引擎最後一次用過多久之後，ComfyUI 回來了才換回去
STICKY = float(os.environ.get("ENGINE_STICKY") or 60)
# ComfyUI 連不連得上，記幾秒
PROBE_TTL = 3.0
CREATE_NO_WINDOW = 0x08000000


def _probe_command(args: list[str]) -> str:
    try:
        done = subprocess.run(args, capture_output=True, timeout=8, check=True,
                              creationflags=CREATE_NO_WINDOW if os.name == "nt" else 0)
        return done.stdout.decode("utf-8-sig", errors="replace")
    except (OSError, subprocess.SubprocessError):
        return ""


def gpu_probe(*, run=_probe_command, system=None) -> list[dict]:
    """Read CUDA capabilities before torch is installed. Other adapters are informational."""
    system = system or platform.system()
    if system == "Darwin":
        return [dict(vendor="Apple", name="Mac", vramMB=None, driver=None, computeCap=None)]

    cards = []
    query = ["nvidia-smi", "--query-gpu=name,memory.total,driver_version,compute_cap", "--format=csv,noheader"]
    for line in run(query).splitlines():
        fields = [field.strip() for field in line.rsplit(",", 3)]
        if len(fields) != 4 or not fields[0]:
            continue
        name, memory, driver, capability = fields
        amount = re.fullmatch(r"(\d+)\s*(?:MiB)?", memory)
        cards.append(dict(vendor="NVIDIA", name=name, vramMB=int(amount[1]) if amount else None,
                          driver=driver, computeCap=capability))
    if system == "Windows":
        # PCI vendor IDs avoid matching AMD's or Intel's localized product names.
        raw = run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                   "[Console]::OutputEncoding=[Text.Encoding]::UTF8; "
                   "Get-CimInstance Win32_VideoController | Select-Object Name,PNPDeviceID,DriverVersion | ConvertTo-Json -Compress"])
        try:
            adapters = json.loads(raw)
        except ValueError:
            adapters = []
        if isinstance(adapters, dict):
            adapters = [adapters]
        for adapter in adapters if isinstance(adapters, list) else []:
            if not isinstance(adapter, dict):
                continue
            pci = str(adapter.get("PNPDeviceID") or "").upper()
            vendor = next((name for code, name in (("1002", "AMD"), ("8086", "Intel")) if "VEN_" + code in pci), None)
            if vendor:
                # Win32_VideoController.AdapterRAM is a 32-bit value and wraps on modern GPUs.
                cards.append(dict(vendor=vendor, name=adapter.get("Name"), vramMB=None,
                                  driver=adapter.get("DriverVersion"), computeCap=None))
    return cards


def engine_platform_supported() -> bool:
    return platform.system() == "Windows" and platform.machine().lower() in ("amd64", "x86_64")


def torch_cuda(gpu: dict) -> str:
    """Pick from the Windows PyTorch 2.11.0 wheels using NVIDIA's toolkit driver floors."""
    def pair(key):
        match = re.fullmatch(r"(\d+)\.(\d+)", str(gpu.get(key, "")))
        return tuple(map(int, match.groups())) if match else (0, 0)

    capability = pair("computeCap")
    driver = pair("driver")
    if capability[0] not in (5, 6, 7, 8, 9, 10, 12):
        raise ValueError("architecture")
    if capability >= (7, 5) and driver >= (572, 61):
        return "cu128"
    if capability < (10, 0) and driver >= (561, 17):
        return "cu126"
    raise ValueError("driver")


def runtime_python(directory: Path) -> Path:
    return directory / "venv" / "Scripts" / "python.exe"


def runtime_ready(directory: Path) -> bool:
    return (directory / RUNTIME_READY).is_file() and runtime_python(directory).is_file()


def _answers(base: str, timeout: float) -> bool:
    try:
        with urllib.request.urlopen(base.rstrip("/") + "/system_stats", timeout=timeout) as resp:
            body = resp.read(65536)
            return resp.status == 200 and b"system" in body
    except Exception:
        return False


def python_candidates(comfy_root: Path) -> list[Path]:
    """ComfyUI 會用哪個 Python：免安裝版的 python_embeded、自己建的 venv／.venv（ComfyUI Desktop 也是 .venv）。"""
    root = Path(comfy_root)
    exe = "python.exe" if os.name == "nt" else "python"
    sub = "Scripts" if os.name == "nt" else "bin"
    return [
        root.parent / "python_embeded" / exe,
        root / "python_embeded" / exe,
        root / ".venv" / sub / exe,
        root / "venv" / sub / exe,
        root.parent / ".venv" / sub / exe,
    ]


def _has_torch(python: Path) -> bool:
    try:
        done = subprocess.run(
            [str(python), "-s", "-c", "import torch, aiohttp, safetensors"],
            capture_output=True, timeout=120,
            creationflags=CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        return done.returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class EngineHost:
    def __init__(self, cfg=None, *, state_path: Path = STATE_PATH, output_dir: Path = OUTPUT_DIR,
                 log_path: Path = LOG_PATH, answers=_answers, clock=time.monotonic, spawn=None):
        self._cfg = cfg or (lambda key, env, default=None: os.environ.get(env) or default)
        self.state_path = Path(state_path)
        self.output_dir = Path(output_dir)
        self.log_path = Path(log_path)
        self._answers = answers
        self._clock = clock
        self._spawn = spawn or self._spawn_process
        self._lock = threading.RLock()
        self.proc = None
        self.port = None
        self.state = "off"  # off／starting／ready／failed
        self.error = ""
        self.started_at = 0.0
        self.last_used = 0.0
        self.down_since = None
        self._probe = {"base": None, "t": -1e9, "ok": False}
        self._busy = (-1e9, False)
        self._remembering = False

    # ---------- 用哪個 Python、哪個 ComfyUI 的模型 ----------
    def _saved(self) -> dict:
        try:
            data = json.loads(self.state_path.read_bytes().decode("utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def runtime(self) -> dict | None:
        """{"python", "comfyRoot", "modelsDir"}：找不到能跑引擎的 Python 回 None。"""
        saved = self._saved()
        python = str(self._cfg("engine.python", "ENGINE_PYTHON", "") or saved.get("python") or "").strip()
        root = str(self._cfg("engine.comfyRoot", "ENGINE_COMFY_ROOT", "") or saved.get("comfyRoot") or "").strip()
        models = str(self._cfg("engine.modelsDir", "ENGINE_MODELS_DIR", "") or saved.get("modelsDir") or "").strip()
        if not (ENGINE_DIR / "__main__.py").is_file():
            return None
        if root and not Path(root).is_dir():
            root = ""
        if models and not Path(models).is_dir():
            models = ""
        if python and Path(python).is_file() and (root or models):
            return {"python": python, "comfyRoot": root, "modelsDir": models}
        directory = self.state_path.parent / "engine-runtime"
        standalone_models = self.state_path.parent / "engine-models"
        if runtime_ready(directory) and standalone_models.is_dir():
            return {"python": str(runtime_python(directory)), "comfyRoot": "", "modelsDir": str(standalone_models)}
        return None

    def remember_comfy(self, comfy_root: Path | None) -> None:
        """本機 ComfyUI 開著時記下它的根目錄和 Python（背景做，第一次要試 import torch）。"""
        if comfy_root is None:
            return
        root = Path(comfy_root)
        saved = self._saved()
        if saved.get("comfyRoot") == str(root) and saved.get("python") and Path(saved["python"]).is_file():
            return
        with self._lock:
            if self._remembering:
                return
            self._remembering = True

        def work():
            try:
                for cand in python_candidates(root):
                    if cand.is_file() and _has_torch(cand):
                        data = {"comfyRoot": str(root), "python": str(cand), "t": time.time()}
                        self.state_path.parent.mkdir(parents=True, exist_ok=True)
                        tmp = self.state_path.with_name(self.state_path.name + ".tmp")
                        tmp.write_bytes(json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8"))
                        os.replace(tmp, self.state_path)
                        return
            finally:
                with self._lock:
                    self._remembering = False

        threading.Thread(target=work, name="engine-remember", daemon=True).start()

    # ---------- 開、關 ----------
    @property
    def url(self) -> str | None:
        return f"http://127.0.0.1:{self.port}" if self.port else None

    def running(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def _spawn_process(self, rt: dict, port: int):
        cmd = [rt["python"], "-B", "-s", str(ENGINE_DIR / "__main__.py"),
               "--output-dir", str(self.output_dir), "--listen", "127.0.0.1", "--port", str(port),
               "--parent-pid", str(os.getpid())]
        if rt.get("comfyRoot"):
            cmd += ["--comfy-root", rt["comfyRoot"]]
        if rt.get("modelsDir"):
            cmd += ["--models-dir", rt["modelsDir"]]
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        log = open(self.log_path, "wb")
        env = {**os.environ, "PYTHONUTF8": "1", "PYTHONUNBUFFERED": "1"}
        return subprocess.Popen(
            cmd, cwd=str(ROOT), stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, env=env,
            creationflags=CREATE_NO_WINDOW if os.name == "nt" else 0,
        )

    def start(self) -> bool:
        """在背景開引擎；已經開著、正在開回 True。找不到 Python 回 False。"""
        with self._lock:
            if self.running() and self.state in ("starting", "ready"):
                return True
            rt = self.runtime()
            if rt is None:
                self.state, self.error = "failed", "找不到可以跑內建引擎的 Python（先開一次 ComfyUI 讓墨池記下來）"
                return False
            self.port = _free_port()
            try:
                self.proc = self._spawn(rt, self.port)
            except OSError as exc:
                self.proc, self.port = None, None
                self.state, self.error = "failed", f"開不了內建引擎：{exc}"
                return False
            self.state, self.error = "starting", ""
            self.started_at = self._clock()
            proc, port = self.proc, self.port
        threading.Thread(target=self._wait_up, args=(proc, port), name="engine-start", daemon=True).start()
        return True

    def _wait_up(self, proc, port) -> None:
        deadline = time.monotonic() + START_TIMEOUT  # 真的時間（_clock 只管換手的規則，測試會凍住它）
        while time.monotonic() < deadline:
            code = proc.poll()
            if code is not None:
                with self._lock:
                    if self.proc is proc:
                        self.state = "failed"
                        self.error = f"內建引擎啟動失敗（結束碼 {code}），紀錄在 data/engine.log"
                        self.proc, self.port = None, None
                return
            if self._answers(f"http://127.0.0.1:{port}", 1.0):
                with self._lock:
                    if self.proc is proc:
                        self.state = "ready"
                        self.last_used = self._clock()
                return
            time.sleep(0.25)
        with self._lock:
            if self.proc is proc:
                self.state, self.error = "failed", f"內建引擎 {int(START_TIMEOUT)} 秒還沒開好，紀錄在 data/engine.log"
        self._kill(proc)

    @staticmethod
    def _kill(proc) -> None:
        if proc is None or proc.poll() is not None:
            return
        try:
            if os.name == "nt":
                subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True,
                               creationflags=CREATE_NO_WINDOW)
            else:
                proc.terminate()
            proc.wait(timeout=15)
        except Exception:  # noqa: BLE001
            try:
                proc.kill()
            except Exception:  # noqa: BLE001
                pass

    def stop(self) -> None:
        with self._lock:
            proc = self.proc
            self.proc, self.port, self.state = None, None, "off"
        self._kill(proc)

    def wait_ready(self, timeout: float) -> bool:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if self.state == "ready":
                return True
            if self.state != "starting":
                return False
            time.sleep(0.2)
        return self.state == "ready"

    def busy(self) -> bool:
        """引擎有正在畫或排隊的圖。問不到當成忙（寧可不換邊）。"""
        if self.state != "ready" or not self.url:
            return False
        now = self._clock()
        if now - self._busy[0] < 1.0:
            return self._busy[1]
        try:
            with urllib.request.urlopen(self.url + "/queue", timeout=2) as resp:
                q = json.loads(resp.read().decode("utf-8"))
            got = bool(q.get("queue_running") or q.get("queue_pending"))
        except Exception:  # noqa: BLE001
            got = True
        self._busy = (now, got)
        return got

    # ---------- 這一刻該送給誰 ----------
    def _comfy_up(self, base: str) -> bool:
        now = self._clock()
        p = self._probe
        if p["base"] == base and now - p["t"] < PROBE_TTL:
            return p["ok"]
        ok = self._answers(base, 0.8)
        self._probe = {"base": base, "t": now, "ok": ok}
        return ok

    def pick(self, base: str, *, wait: float = 0.0) -> str:
        """自動模式：ComfyUI 連得上用它；連不上用內建引擎（需要時開）。wait>0：引擎正在開就等它開好。"""
        now = self._clock()
        if self.running() and self.state == "ready":
            # 送出去的圖還在引擎上（正在畫、剛畫完要拿 history／view）：不換邊
            if self.busy():
                self.last_used = now
                return self.url
            if now - self.last_used < STICKY:
                return self.url
        if self._comfy_up(base):
            self.down_since = None
            if self.running():
                threading.Thread(target=self.stop, name="engine-stop", daemon=True).start()
            return base
        if self.down_since is None:
            self.down_since = now
        if not self.running() and (wait > 0 or now - self.down_since >= DOWN_GRACE):
            self.start()
        if self.state == "starting" and wait > 0:
            self.wait_ready(wait)
        if self.state == "ready" and self.url:
            self.last_used = now
            return self.url
        return base

    def status(self) -> dict:
        rt = self.runtime()
        return {
            "state": self.state,
            "error": self.error,
            "url": self.url if self.state == "ready" else None,
            "available": rt is not None,
            "comfyRoot": (rt or {}).get("comfyRoot") or "",
        }
