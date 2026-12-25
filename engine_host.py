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
import random
import re
import socket
import subprocess
import threading
import time
import urllib.parse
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
# 那個埠根本沒人接：隔 0.3 秒連敲 5 次（約 1.5 秒）都沒人就開引擎（2026-12-24 專案主：以前固定等 8 秒，像愣住）。
# 正在一起開的 ComfyUI 好了，照 pick 的規則換回去。
KNOCKS = int(os.environ.get("ENGINE_KNOCKS") or 5)
KNOCK_GAP = 0.3
# 接得上、只是沒回話（ComfyUI 在忙、正在載節點）：它在，多等一下才開引擎
DOWN_GRACE = float(os.environ.get("ENGINE_DOWN_GRACE") or 8)
# 引擎自己開到一半掛掉：這麼久之後才自己再試一次（送圖還是馬上再開）。以前每次 ping 都重開一次，一直失敗、一直占顯示卡
RETRY_AFTER = 60.0
# 引擎最後一次用過多久之後，ComfyUI 回來了才換回去
STICKY = float(os.environ.get("ENGINE_STICKY") or 60)
# ComfyUI 連不連得上，記幾秒
PROBE_TTL = 3.0
CREATE_NO_WINDOW = 0x08000000

# ---------- 預熱進度（頂欄的進度條）----------
# 引擎啟動時在紀錄檔印「[mochi-stage] 名字」（engine/__main__.py 的 stage()）。每一段從開程序算起第幾秒開始：
# 每次真的開好時量到的跟之前的平均起來，存進 data/engine.json 的 startup（同一台冷開、熱開可以差三倍：
# 2026-12-03 量到 24 秒和 8 秒）。還沒量過用下面這組（RTX 5070 Ti、SSD 冷熱之間）。
STAGES = ("launch", "python", "torch", "nodes", "server", "ready")
STAGE_RE = re.compile(rb"^\[mochi-stage\] ([a-z]+)\s*$", re.M)
DEFAULT_STARTUP = {"launch": 0.0, "python": 0.2, "torch": 0.3, "nodes": 12.0, "server": 14.5, "ready": 15.0}


def startup_timeline(startup: dict | None = None) -> dict:
    """每一段從第幾秒開始：上次量到的；沒量過或不合理就用預設。"""
    at = dict(DEFAULT_STARTUP)
    if isinstance(startup, dict):
        got = {k: float(v) for k, v in startup.items() if k in at and isinstance(v, (int, float)) and v >= 0}
        # 每段都要有、而且照順序遞增，不然整組不用
        if all(k in got for k in STAGES) and all(got[a] <= got[b] for a, b in zip(STAGES, STAGES[1:])) and got["ready"] > 0:
            at = got
    return at


def startup_eta(stage: str, since_stage: float, startup: dict | None = None) -> float:
    """大概還要幾秒。網頁照這個勻速往前走（web6/engine-warm.js），不必每次問到才跳一格。
    這一段已經超過預計：當作還要再等超過的四分之一，數字不會停住、也不會一直說「快好了」。"""
    at = startup_timeline(startup)
    if stage not in at:
        return at["ready"]
    if stage == "ready":
        return 0.0
    nxt = STAGES[STAGES.index(stage) + 1]
    span, since = at[nxt] - at[stage], max(0.0, since_stage)
    return max(span - since, since * 0.25, 0.1) + at["ready"] - at[nxt]


def startup_progress(stage: str, since_stage: float, startup: dict | None = None) -> float:
    """這一段開始後過了 since_stage 秒，整體到幾成（0～1）。

    每段照上次量到的長度走；超過預計時間就越走越慢、停在這一段的盡頭前面，不會跑到 100% 又卡住。"""
    at = startup_timeline(startup)
    total = max(at["ready"], 0.1)
    if stage not in at or stage == "ready":
        return 1.0 if stage == "ready" else 0.0
    nxt = STAGES[STAGES.index(stage) + 1]
    lo, hi = at[stage] / total, at[nxt] / total
    span = max(at[nxt] - at[stage], 0.05)
    f = max(0.0, since_stage) / span
    if f > 0.85:
        import math
        f = 0.85 + 0.14 * (1 - math.exp(-(f - 0.85) / 0.6))
    return lo + (hi - lo) * min(f, 0.99)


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


def _arch(machine: str | None = None) -> str:
    m = (machine if machine is not None else platform.machine()).lower()
    return {"amd64": "x86_64", "x64": "x86_64", "aarch64": "arm64"}.get(m, m)


def engine_platform_supported(system: str | None = None, machine: str | None = None) -> bool:
    """這台電腦裝得了獨立的引擎環境嗎：Windows／Linux x64、Apple Silicon Mac。"""
    system = system or platform.system()
    arch = _arch(machine)
    if system == "Darwin":
        return arch == "arm64"
    return system in ("Windows", "Linux") and arch == "x86_64"


def torch_cuda(gpu: dict, system: str = "Windows") -> str:
    """Pick from the PyTorch 2.11.0 CUDA wheels using NVIDIA's toolkit driver floors (Windows／Linux 的驅動版本號不同)."""
    def pair(key):
        match = re.fullmatch(r"(\d+)\.(\d+)", str(gpu.get(key, "")))
        return tuple(map(int, match.groups())) if match else (0, 0)

    capability = pair("computeCap")
    driver = pair("driver")
    floors = {"cu128": (570, 26), "cu126": (560, 28)} if system == "Linux" else {"cu128": (572, 61), "cu126": (561, 17)}
    if capability[0] not in (5, 6, 7, 8, 9, 10, 12):
        raise ValueError("architecture")
    if capability >= (7, 5) and driver >= floors["cu128"]:
        return "cu128"
    if capability < (10, 0) and driver >= floors["cu126"]:
        return "cu126"
    raise ValueError("driver")


# AMD 官方 Windows PyTorch（ROCm 7.2.1）列出的卡：RX 9000（gfx1200／1201）、RX 7900／7800／7700（gfx1100／1101）、
# Radeon PRO W7900／W7800、AI PRO R9700。RX 7600（gfx1102）和更舊的不在名單裡，改用 CPU。
ROCM_WINDOWS_GPU = re.compile(r"RX\s*9\d{3}|RX\s*7[789]\d{2}|PRO\s*W7[89]\d{2}|AI\s*PRO\s*R9\d{3}", re.I)


def pick_backend(gpus: list[dict] | None = None, *, system: str | None = None, machine: str | None = None) -> dict:
    """內建引擎在這台要裝哪一種 PyTorch。

    回 {"backend", "gpu", "experimental", "reason"}；backend 是 cu128／cu126（NVIDIA）、rocm（AMD，Windows）、
    mps（Apple Silicon）、cpu（沒有能用的顯示卡），裝不了是 None（reason 說為什麼）。
    """
    system = system or platform.system()
    arch = _arch(machine)
    if system == "Darwin":
        if arch == "arm64":
            return dict(backend="mps", gpu=dict(vendor="Apple", name="Apple Silicon"), experimental=True, reason="")
        return dict(backend=None, gpu=None, experimental=False, reason="intel-mac")
    if not engine_platform_supported(system, machine):
        return dict(backend=None, gpu=None, experimental=False, reason="platform")
    cards = gpu_probe(system=system) if gpus is None else gpus
    nvidia = next((g for g in cards if g.get("vendor") == "NVIDIA"), None)
    if nvidia:
        try:
            return dict(backend=torch_cuda(nvidia, system), gpu=nvidia, experimental=False, reason="")
        except ValueError as exc:
            if str(exc) == "driver":
                return dict(backend=None, gpu=nvidia, experimental=False, reason="driver")
            return dict(backend="cpu", gpu=nvidia, experimental=False, reason="nvidia-arch")
    amd = next((g for g in cards if g.get("vendor") == "AMD"), None)
    if amd and system == "Windows" and ROCM_WINDOWS_GPU.search(str(amd.get("name") or "")):
        return dict(backend="rocm", gpu=amd, experimental=True, reason="")
    return dict(backend="cpu", gpu=amd, experimental=False, reason="amd-old" if amd else "no-gpu")


def runtime_python(directory: Path) -> Path:
    if os.name == "nt":
        return directory / "venv" / "Scripts" / "python.exe"
    return directory / "venv" / "bin" / "python"


def runtime_ready(directory: Path) -> bool:
    return (directory / RUNTIME_READY).is_file() and runtime_python(directory).is_file()


def _answers(base: str, timeout: float) -> bool:
    try:
        with urllib.request.urlopen(base.rstrip("/") + "/system_stats", timeout=timeout) as resp:
            body = resp.read(65536)
            return resp.status == 200 and b"system" in body
    except Exception:
        return False


def _knock(base: str) -> str:
    """敲一次 ComfyUI 的門："up" 有回話；"silent" 接得上、沒回（在忙、正在載節點）；"refused" 沒人接。

    Windows 連一個沒人聽的本機埠，要過 2 秒才說「拒絕連線」（2026-12-24 量），所以不等它說：
    本機有人在聽的話不到 1 毫秒就接上，0.25 秒還沒接上就是沒開。"""
    try:
        at = urllib.parse.urlsplit(base)
        host = at.hostname or "127.0.0.1"
        port = at.port or (443 if at.scheme == "https" else 80)
        local = host in ("127.0.0.1", "localhost", "::1")
        socket.create_connection((host, port), timeout=0.25 if local else 0.8).close()
    except (OSError, ValueError):
        return "refused"
    return "up" if _answers(base, 0.8) else "silent"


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
    """系統給的隨機埠；給到 Windows 不准用的那一段（WinError 10013，開著網路共用的電腦會有）就自己在低一點的範圍找。"""
    for port in (0, 0, *random.sample(range(21000, 45000), 40)):
        try:
            with socket.socket() as s:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
        except OSError:
            continue
    raise OSError("這台電腦現在沒有可以用的連線埠")


class EngineHost:
    def __init__(self, cfg=None, *, state_path: Path = STATE_PATH, output_dir: Path = OUTPUT_DIR,
                 log_path: Path = LOG_PATH, answers=_answers, clock=time.monotonic, spawn=None, knock=None,
                 enabled=None):
        self._cfg = cfg or (lambda key, env, default=None: os.environ.get(env) or default)
        # 「內建生圖引擎」的開關現在是不是開著（server.engine_enabled）：真的要開之前再問一次
        self._enabled = enabled or (lambda: True)
        self.state_path = Path(state_path)
        self.output_dir = Path(output_dir)
        self.log_path = Path(log_path)
        self._answers = answers
        self._knock = knock or (_knock if answers is _answers else lambda base: "up" if answers(base, 0.8) else "silent")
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
        self._probe = {"base": None, "t": -1e9, "got": ""}
        self.failed_at = None
        # 正在連敲 ComfyUI：敲了幾下（0＝沒在敲）。round 換了代表這一輪作廢（關掉開關、停掉引擎）
        self.knocks = 0
        self._round = 0
        self._busy = (-1e9, False)
        self._remembering = False
        # 預熱進度：開程序的時刻（真的時間）、看到的每一段、讀到紀錄檔第幾個 byte
        self._now = time.monotonic
        self._stage_lock = threading.Lock()
        self._boot = {"t0": 0.0, "stage": "launch", "seen": {"launch": 0.0}, "pos": 0, "pct": 0.0}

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
        # 上一份紀錄留成 engine.log.1：引擎當掉後兩秒左右就會重開，直接開新檔會把當掉的原因蓋掉（2026-12-25）。
        # 不能改成接著寫：_read_stages 從頭讀這個檔算預熱進度。檔案被占用就算了，不擋開引擎。
        try:
            if self.log_path.stat().st_size:
                os.replace(self.log_path, self.log_path.with_name(self.log_path.name + ".1"))
        except OSError:
            pass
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
            try:
                self.port = _free_port()
                self.proc = self._spawn(rt, self.port)
            except OSError as exc:
                self.proc, self.port = None, None
                self.state, self.error = "failed", f"開不了內建引擎：{exc}"
                return False
            self.state, self.error = "starting", ""
            self.started_at = self._clock()
            self._boot = {"t0": self._now(), "stage": "launch", "seen": {"launch": 0.0}, "pos": 0, "pct": 0.0}
            proc, port = self.proc, self.port
        threading.Thread(target=self._wait_up, args=(proc, port), name="engine-start", daemon=True).start()
        return True

    def _start_for(self, mine: int) -> bool:
        """pick、敲門要開引擎走這裡：這一輪還算數、開關還開著才開。
        問 ComfyUI 要零點幾秒，使用者剛好在這中間關掉開關的話，不能又把它開起來（沒人會再去關它，2026-12-24）。"""
        with self._lock:
            if mine != self._round or not self._enabled():
                return False
            return self.start()

    def _wait_up(self, proc, port) -> None:
        deadline = time.monotonic() + START_TIMEOUT  # 真的時間（_clock 只管換手的規則，測試會凍住它）
        while time.monotonic() < deadline:
            code = proc.poll()
            if code is not None:
                with self._lock:
                    if self.proc is proc:
                        self.state = "failed"
                        self.failed_at = self._clock()
                        self.error = f"內建引擎啟動失敗（結束碼 {code}），紀錄在 data/engine.log"
                        self.proc, self.port = None, None
                return
            self._read_stages()
            if self._answers(f"http://127.0.0.1:{port}", 1.0):
                self._read_stages()
                with self._lock:
                    if self.proc is proc:
                        self.state = "ready"
                        self.last_used = self._clock()
                        self._boot["seen"]["ready"] = self._now() - self._boot["t0"]
                        seen = dict(self._boot["seen"])
                    else:
                        seen = None
                if seen:
                    self._save_startup(seen)
                return
            time.sleep(0.25)
        with self._lock:
            if self.proc is proc:
                self.state, self.error = "failed", f"內建引擎 {int(START_TIMEOUT)} 秒還沒開好，紀錄在 data/engine.log"
                self.failed_at = self._clock()
        self._kill(proc)

    def _read_stages(self) -> None:
        """讀紀錄檔新寫的部分，找「[mochi-stage] 名字」。
        ping 問進度（progress）和等引擎開好（_wait_up）兩條執行緒都會叫：鎖起來，不然兩邊各把讀到的位置往後推一次，
        後面幾段就漏掉（測試偶爾紅：預熱時間沒存起來）。"""
        with self._stage_lock:
            self._read_stages_locked()

    def _read_stages_locked(self) -> None:
        boot = self._boot
        try:
            with open(self.log_path, "rb") as fh:
                fh.seek(boot["pos"])
                chunk = fh.read()
        except OSError:
            return
        # 只處理到最後一個換行（半行留到下次）
        cut = chunk.rfind(b"\n") + 1
        if not cut:
            return
        boot["pos"] += cut
        now = self._now() - boot["t0"]
        for m in STAGE_RE.finditer(chunk[:cut]):
            name = m.group(1).decode("ascii")
            if name in STAGES and name not in boot["seen"]:
                # 一次讀到好幾段（0.25 秒讀一次）：前面幾段也記在同一刻
                boot["seen"][name] = now
                if STAGES.index(name) > STAGES.index(boot["stage"]):
                    boot["stage"] = name

    def _save_startup(self, seen: dict) -> None:
        """這次每一段幾秒開始，跟之前的平均起來存著給下次的進度條用。少了哪段（舊版引擎）就不存。"""
        if not all(k in seen for k in STAGES):
            return
        try:
            data = self._saved()
            old = data.get("startup")
            ok = isinstance(old, dict) and all(isinstance(old.get(k), (int, float)) for k in STAGES)
            data["startup"] = {k: round((float(old[k]) + float(seen[k])) / 2 if ok else float(seen[k]), 2) for k in STAGES}
            self.state_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.state_path.with_name(self.state_path.name + ".startup.tmp")
            tmp.write_bytes(json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8"))
            os.replace(tmp, self.state_path)
        except OSError:
            pass

    def progress(self) -> dict | None:
        """開到一半時的預熱進度 {pct, stage, eta}（eta：大概還要幾秒）；沒在開回 None。"""
        if self.state != "starting":
            return None
        self._read_stages()
        boot = self._boot
        stage = boot["stage"]
        since = self._now() - boot["t0"] - boot["seen"].get(stage, 0.0)
        startup = self._saved().get("startup")
        pct = startup_progress(stage, since, startup)
        boot["pct"] = max(boot["pct"], pct)  # 不倒退
        return {"pct": round(boot["pct"], 3), "stage": stage, "eta": round(startup_eta(stage, since, startup), 2)}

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
            self.failed_at = None
            self._round += 1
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
            return p["got"] == "up"
        got = self._knock(base)
        self._probe = {"base": base, "t": now, "got": got}
        return got == "up"

    def comfy_down(self, base: str) -> bool:
        """剛剛才敲過、那個埠沒人接：不必再去連一次（Windows 要等 2 秒才說拒絕連線）。"""
        p = self._probe
        return p["base"] == base and p["got"] == "refused" and self._clock() - p["t"] < PROBE_TTL

    def _knock_on(self, base: str, mine: int) -> None:
        """第一下沒人接：在背景接著敲，連 KNOCKS 下都沒人就開引擎。不等下一次有人問（ping 斷著時 6 秒才一次）。
        mine：這一輪從 pick 一開始算（以前到這裡才記，敲第一下的時候關掉開關就漏掉了）。"""
        with self._lock:
            if self.knocks or mine != self._round:
                return
            self.knocks = 1
        threading.Thread(target=self._knock_loop, args=(base, mine), name="engine-knock", daemon=True).start()

    def _knock_loop(self, base: str, mine: int) -> None:
        try:
            began = time.monotonic()
            while self.knocks < KNOCKS:
                time.sleep(max(0.0, KNOCK_GAP - (time.monotonic() - began)))
                began = time.monotonic()
                got = self._knock(base)
                with self._lock:
                    if mine != self._round or self.running():
                        return
                    self._probe = {"base": base, "t": self._clock(), "got": got}
                    if got == "up":
                        self.down_since = None
                    if got != "refused":  # 接得上只是沒回：照 DOWN_GRACE 等它
                        return
                    self.knocks += 1
            with self._lock:
                if not self.running():
                    self._start_for(mine)
        finally:
            self.knocks = 0

    def _wait_silent(self, base: str, mine: int, left: float) -> bool:
        """送圖時 ComfyUI 接得上、只是這一下沒回（在忙、正在載節點）：最多再等 left 秒。回 True：它回話了，送給它。
        以前一次沒回就開引擎，兩邊一起占顯示卡、圖也送錯邊（2026-12-24）。沒人接的照舊馬上開。"""
        end = time.monotonic() + left  # 真的時間（_clock 只管換手的規則，測試會凍住它）
        got = self._probe["got"]
        while got == "silent":
            rest = end - time.monotonic()
            if rest <= 0 or mine != self._round or self.running():
                return False
            time.sleep(min(KNOCK_GAP, rest))
            got = self._knock(base)
            self._probe = {"base": base, "t": self._clock(), "got": got}
        return got == "up"

    def pick(self, base: str, *, wait: float = 0.0) -> str:
        """自動模式：ComfyUI 連得上用它；連不上用內建引擎（需要時開）。wait>0：引擎正在開就等它開好。"""
        mine = self._round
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
        since = self.down_since
        if since is None:
            since = self.down_since = now
        if not self.running():
            resting = self.failed_at is not None and now - self.failed_at < RETRY_AFTER
            if wait > 0 and self._wait_silent(base, mine, min(wait, DOWN_GRACE - (now - since))):
                self.down_since = None
                return base
            if wait > 0 or (not resting and now - since >= DOWN_GRACE):
                self._start_for(mine)
            elif self.state != "failed" and self.comfy_down(base):
                self._knock_on(base, mine)
        if self.state == "starting" and wait > 0:
            self.wait_ready(wait)
        if self.state == "ready" and self.url:
            self.last_used = now
            return self.url
        return base

    def status(self) -> dict:
        rt = self.runtime()
        return {
            # knocking：ComfyUI 沒人接，正在連敲確認（1.5 秒左右），接著就會開引擎
            "state": "knocking" if self.knocks and rt is not None and self.state == "off" else self.state,
            "error": self.error,
            "url": self.url if self.state == "ready" else None,
            "available": rt is not None,
            "comfyRoot": (rt or {}).get("comfyRoot") or "",
            "progress": self.progress(),
        }
