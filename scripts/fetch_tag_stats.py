#!/usr/bin/env python3
"""真實比例的資料：下載做好的索引（scripts/pack_tag_stats.py 打的包），解開、重算，裝到 data/ratio-pack/<版本>/。

只有使用者在網頁上按了才下載（setup_tasks.ratios_answer）。也可以手動：
    python scripts/fetch_tag_stats.py            # 下載、裝好；上次沒抓完就接著抓
    python scripts/fetch_tag_stats.py --status   # 印出現在的狀態（跟網頁讀到的一樣）

data/ratio-pack/ 裡：
    run.lock     有行程正在抓（作業系統的鎖，行程一結束就放開，不會留下死鎖）
    state.json   進度。每個伺服器、每個分頁都讀這一份，所以關掉網頁、重開伺服器都接得上
    stop         使用者按了停止（重開墨池時不自動接著抓）
    parts/       抓到一半的，一段一個檔，斷了從斷的地方接
    tmp-*        解到一半的；下次開始時清掉
    <版本>/      裝好的。全部寫完才改成這個名字

四段：download 下載 → verify 對 sha256 → unpack 解開 → rebuild 重算 fwd。壞的段只重抓那一段。
退出碼：0 好了、1 連不上、2 檔案不對、4 伺服器上沒有、5 磁碟不夠、75 別的行程正在抓、76 按了停止、其他是沒料到的錯。
這個檔載入時不需要 NumPy（伺服器要讀狀態）。
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for _p in (str(ROOT), str(ROOT / "scripts")):
    if _p not in sys.path:
        sys.path.append(_p)

import file_lock  # noqa: E402
import tag_stats  # noqa: E402
from fetch_card_art import DISK_FULL, UA, WORKERS, _disk_full, _fetch_segment  # noqa: E402

# 資料另外放一個 Release（跟程式、卡面包分開），兩個 repo 共用開源版那一份。
BASE = "https://github.com/bosen12/danbooru_tag_mochi/releases/download/tag-stats-v1/"
# 檔案真的上傳了、抓得到，才改成 True。False＝這個版本還沒提供下載，網頁不會放下載鈕。
OPEN = True
# pack_tag_stats.py 打包完會印出這一行，整行換掉。info 是說明檔（每一段的大小、sha256），它自己的 sha256 寫在這裡。
PACK = {"version": "v1", "info": "tag-stats-v1.json", "sha256": "4e08bead6ad764e9b96bd256f9cf42cc853bea2ac4cdb30d398c68c52470880f", "bytes": 279536920, "disk": 1060200700}
if os.environ.get("TAG_STATS_BASE"):  # 測試、自己架的鏡像
    BASE, OPEN = os.environ["TAG_STATS_BASE"], True
if os.environ.get("TAG_STATS_PACK"):
    PACK = json.loads(Path(os.environ["TAG_STATS_PACK"]).read_text(encoding="utf-8"))

HOME = tag_stats.PACK_DIR
SPAN = {"download": (0.0, 0.90), "verify": (0.90, 0.92), "unpack": (0.92, 0.97), "rebuild": (0.97, 1.0)}
SPARE = 64 << 20  # 磁碟多留一點，不要剛好塞滿
STALL = 8  # 幾秒沒收到東西算斷線中
NETWORK, BAD_FILE, GONE, STOPPED = 1, 2, 4, 76
ROUNDS = 3  # 壞的段最多重抓幾輪
TRIES = 4  # 連不上時整段再試幾次（_fetch_segment 自己每次還會試 4 次）
WAIT = 5


class Trouble(Exception):
    def __init__(self, code: int, name: str, detail: str = "", short: int = 0):
        super().__init__(detail or name)
        self.code, self.name, self.short = code, name, short


# ---------------------------------------------------------------- 狀態（伺服器也用）


def offered() -> bool:
    return bool(OPEN and BASE and PACK["sha256"])


def parts_dir() -> Path:
    return HOME / "parts" / (PACK["sha256"][:16] or "none")


def _size(folder: Path) -> int:
    total = 0
    try:
        for p in folder.rglob("*"):
            try:
                total += p.stat().st_size if p.is_file() else 0
            except OSError:
                pass
    except OSError:
        pass
    return total


def _free() -> int:
    at = HOME
    while not at.exists() and at != at.parent:
        at = at.parent
    return shutil.disk_usage(at).free


def needed() -> int:
    """從現在到裝好還要用掉多少：沒抓的＋解開後的（壓縮的要等裝好才刪）。"""
    have = _size(parts_dir()) if parts_dir().is_dir() else 0
    opened = sum(_size(p) for p in HOME.glob("tmp-*")) if HOME.is_dir() else 0
    return max(0, PACK["bytes"] - have) + max(0, PACK["disk"] - opened) + SPARE


def running() -> bool:
    if not (HOME / "run.lock").exists():
        return False
    try:
        # 稍等一下：別的分頁也正好在問的話，那一下的鎖不算有人在抓
        with file_lock.locked(HOME / "run", timeout=0.05):
            return False
    except (TimeoutError, OSError):
        return True


def read_state() -> dict:
    """state.json。剛好在換檔讀不到就再試幾次：當成沒有的話，進度會閃回 0。"""
    for _ in range(5):
        try:
            got = json.loads((HOME / "state.json").read_text(encoding="utf-8"))
            return got if isinstance(got, dict) and got.get("pack") == PACK["sha256"] else {}
        except FileNotFoundError:
            return {}
        except (OSError, ValueError):
            time.sleep(0.01)
    return {}


def write_state(**what) -> None:
    HOME.mkdir(parents=True, exist_ok=True)
    note = HOME / f"state.{os.getpid()}-{threading.get_ident()}.tmp"
    note.write_text(json.dumps({"pack": PACK["sha256"], **what}), encoding="utf-8")
    for _ in range(50):
        try:
            os.replace(note, HOME / "state.json")
            return
        except OSError:  # 伺服器剛好在讀
            time.sleep(0.01)
    note.unlink(missing_ok=True)


def status(own: bool = False, starting: bool = False) -> dict:
    """給網頁的狀態，格式見 /api/setup?id=ratios。own：這台有自己的原始資料；starting：剛按，行程還沒開好。"""
    busy = starting or running()
    note, packs = read_state(), tag_stats.installed_packs(HOME)
    current = any(p.name == PACK["version"] for p in packs)
    out = {"offered": offered(), "bytes": PACK["bytes"], "disk": PACK["disk"], "need": 0, "free": _free(), "state": "none", "stage": "",
           "progress": 0.0, "done": 0, "total": 0, "speed": 0, "eta": None, "stalled": False, "error": "", "short": 0,
           "update": bool(packs) and not current and offered(), "can": []}
    if busy or (note and not current):
        out.update({k: note[k] for k in ("stage", "progress", "done", "total") if k in note})
        out["stage"] = out["stage"] or "download"
        out["total"] = out["total"] or PACK["bytes"]
    if busy and current and not note:  # 裝好了、state.json 剛收掉，行程還沒結束的那一下：不是從頭來
        out.update(stage="rebuild", progress=0.999, done=out["total"])
    if busy:
        out.update({k: note[k] for k in ("speed", "eta", "stalled") if k in note} if note.get("state") == "running" else {})
        out.update(state="running", need=needed(), can=["stop"])
    elif current:
        out.update(state="installed", progress=1.0, can=["delete"])
    elif note.get("state") == "error":
        out.update(state="error", error=note.get("error") or "failed", short=note.get("short") or 0, need=needed(), can=["start", "delete"])
    elif note:
        out.update(state="paused", need=needed(), can=["start", "delete"])
    elif packs:
        out.update(state="installed", progress=1.0, need=needed(), can=["start", "delete"])
    else:
        out.update(need=needed(), can=["start"])
    if not out["offered"] and "start" in out["can"]:
        out["can"].remove("start")
    if own and not busy:
        out.update(state="own", stage="", progress=0.0, error="", update=False, can=["delete"] if packs or note else [])
    return out


def interrupted() -> bool:
    """上次抓到一半墨池被關掉（不是使用者按停止、也不是失敗）：下次開墨池接著抓。"""
    return offered() and read_state().get("state") == "running" and not (HOME / "stop").exists() and not running()


def check_space() -> int:
    """還缺多少位元組；夠就是 0。不夠時把狀態寫成 disk。"""
    short = max(0, needed() - _free())
    if short:
        old = read_state()
        write_state(**{k: old[k] for k in ("stage", "progress", "done", "total") if k in old}, state="error", error="disk", short=short)
    return short


def remove() -> bool:
    """刪掉下載來的（裝好的、抓到一半的）。只動 data/ratio-pack 裡面自己放的。回傳刪乾淨了沒；正在抓丟 TimeoutError。"""
    if not HOME.is_dir():
        return True
    with file_lock.locked(HOME / "run", timeout=1):
        clean = True
        for p in HOME.iterdir():
            if p.is_dir() and p.name != "parts" and not p.name.startswith("tmp-") and (p / "meta.json").is_file():
                clean = tag_stats.drop(p) and clean
        shutil.rmtree(HOME / "parts", ignore_errors=True)
        for p in HOME.glob("tmp-*"):
            shutil.rmtree(p, ignore_errors=True)
        for name in ("state.json", "stop"):
            (HOME / name).unlink(missing_ok=True)
    return clean


# ---------------------------------------------------------------- 下載行程


class Job:
    """一次下載。每半秒把進度寫進 state.json；順便看有沒有人按停止、開它的伺服器還在不在。"""

    def __init__(self, served: bool = False):
        self.served = served
        old = read_state()
        # 只增不減的底：上次停在哪。片段都不在了（被手動清掉）就從頭算。
        self.floor = float(old.get("progress") or 0) if parts_dir().is_dir() else 0.0
        self.stage, self.done, self.total = old.get("stage") or "download", 0, PACK["bytes"]
        self.pieces: list[int] = []
        self.seen: deque = deque()
        self.moved = time.monotonic()
        self.lock, self.over = threading.Lock(), threading.Event()

    def enter(self, stage: str, total: int) -> None:
        with self.lock:
            self.stage, self.done, self.total = stage, 0, total
            self.seen.clear()
            self.moved = time.monotonic()
        self.write()
        print(f"stage {stage}", flush=True)

    def add(self, n: int) -> None:
        with self.lock:
            self.done += n

    def snapshot(self, **extra) -> dict:
        with self.lock:
            now = time.monotonic()
            done = min(self.total, sum(self.pieces) if self.stage == "download" else self.done)
            a, b = SPAN[self.stage]
            self.floor = max(self.floor, min(0.999, a + (b - a) * done / max(1, self.total)))
            speed, eta = 0, None
            stalled = False
            if self.stage == "download":
                if not self.seen or done != self.seen[-1][1]:
                    self.moved = now
                self.seen.append((now, done))
                while now - self.seen[0][0] > 6:
                    self.seen.popleft()
                span = now - self.seen[0][0]
                if span >= 1:
                    speed = max(0, int((done - self.seen[0][1]) / span))
                stalled = now - self.moved > STALL
                eta = round((self.total - done) / speed) if speed > 1000 and not stalled else None
            return {"state": "running", "stage": self.stage, "progress": round(self.floor, 4), "done": done, "total": self.total,
                    "speed": speed, "eta": eta, "stalled": stalled, **extra}

    def write(self, **extra) -> None:
        write_state(**self.snapshot(**extra))

    def watch(self) -> None:
        while not self.over.wait(0.5):
            if (HOME / "stop").exists():
                os._exit(STOPPED)
            try:
                self.write()
            except OSError:
                pass  # 磁碟剛好滿了：下載那邊會丟出來
            if not self.served:
                continue
            try:
                print("", flush=True)  # 開它的伺服器關了，管線就斷：跟著停，下次開墨池接著抓
            except (OSError, ValueError):
                os._exit(NETWORK)


def _get(url: str) -> bytes:
    for attempt in range(TRIES):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return r.read()
        except urllib.error.HTTPError as err:
            if err.code in (404, 410):
                raise Trouble(GONE, "gone", f"{url}: HTTP {err.code}") from err
            last = err
        except (urllib.error.URLError, OSError) as err:
            last = err
        print(f"cannot reach the server ({last}); retrying", flush=True)
        time.sleep(WAIT)
    raise Trouble(NETWORK, "network", str(last))


def _url(name: str) -> str:
    return urllib.parse.urljoin(BASE, urllib.parse.quote(name))


def _sha(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def load_info(parts: Path) -> dict:
    """說明檔。sha256 對得上 PACK 才用（每一段的 sha256 都寫在裡面，所以整包都信得過）。"""
    path = parts / "info.json"
    for _ in range(ROUNDS):
        raw = path.read_bytes() if path.is_file() else b""
        if hashlib.sha256(raw).hexdigest() == PACK["sha256"]:
            info = json.loads(raw)
            if info.get("format") not in tag_stats.COMPAT_VERSIONS:
                raise Trouble(BAD_FILE, "bad_file", f"format {info.get('format')}")
            return info
        path.write_bytes(_get(_url(PACK["info"])))
    path.unlink(missing_ok=True)
    raise Trouble(BAD_FILE, "bad_file", "info file does not match")


def fetch_pieces(job: Job, info: dict, parts: Path) -> None:
    url, pieces = _url(info["data"]), info["pieces"]
    ends = [0]
    for p in pieces:
        ends.append(ends[-1] + p["size"])
    # 上次抓好的先算進去，進度才不會從 0 爬起
    job.pieces = [min(p["size"], (parts / f"part-{i}").stat().st_size if (parts / f"part-{i}").exists() else 0) for i, p in enumerate(pieces)]
    job.enter("download", ends[-1])
    missing = [i for i, p in enumerate(pieces) if job.pieces[i] != p["size"]]
    if not missing:
        return
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={**UA, "Range": "bytes=0-0"}), timeout=30):
            pass
    except urllib.error.HTTPError as err:
        if err.code in (404, 410):
            raise Trouble(GONE, "gone", f"{url}: HTTP {err.code}") from err
    except (urllib.error.URLError, OSError):
        pass  # 連不上：下面會重試
    failed = threading.Event()

    def one(i: int) -> None:
        for attempt in range(TRIES):
            if failed.is_set():
                return
            try:
                return _fetch_segment(url, parts, i, ends[i], ends[i + 1] - 1, job.pieces)
            except OSError as err:
                if _disk_full(err) or attempt == TRIES - 1:
                    failed.set()
                    raise
                print(f"connection lost ({err}); retrying", flush=True)
                time.sleep(WAIT)

    with ThreadPoolExecutor(WORKERS) as pool:
        jobs = [pool.submit(one, i) for i in missing]
    for j in jobs:
        err = j.exception()
        if err is not None:
            if _disk_full(err):
                raise err
            raise Trouble(NETWORK, "network", str(err)) from err


def bad_pieces(job: Job, info: dict, parts: Path) -> list[int]:
    job.enter("verify", sum(p["size"] for p in info["pieces"]))
    bad = []
    for i, p in enumerate(info["pieces"]):
        if _sha(parts / f"part-{i}") != p["sha256"]:
            bad.append(i)
        job.add(p["size"])
    return bad


def decode(np, raw: bytes, how: str):
    """一段還原成檔案裡的內容。gaps：排好的序號存前後差（16 位元繞回），低、高位元組分開放，壓得比較小。"""
    if how == "raw":
        return np.frombuffer(raw, dtype=np.uint8)
    half = np.frombuffer(raw, dtype=np.uint8).reshape(2, -1)
    return np.cumsum(half[0].astype(np.uint16) | (half[1].astype(np.uint16) << 8), dtype=np.uint16).view(np.uint8)


def encode(np, data: bytes, how: str) -> bytes:
    if how == "raw":
        return data
    got = np.frombuffer(data, dtype=np.uint16)
    gap = np.diff(got, prepend=np.uint16(0)).astype(np.uint16)
    return (gap & 255).astype(np.uint8).tobytes() + (gap >> 8).astype(np.uint8).tobytes()


def unpack(job, info: dict, parts: Path, tmp: Path) -> None:
    """每一段自己是一個 xz，解開寫到檔案的固定位置：可以同時解幾段，記憶體只要幾段的大小。"""
    import lzma

    import numpy as np

    base_names = {"bits.npy", "post.npy", "blocks.npy", "base.npy", "meta.json", "LICENSE.txt"}
    allowed_names = base_names | set(tag_stats.OPT_FILES)
    have_pieces, have_files = {p["file"] for p in info["pieces"]}, set(info["files"])
    if have_pieces != have_files or not base_names <= have_files or not have_files <= allowed_names:
        raise Trouble(BAD_FILE, "bad_file", "unexpected files in the pack")
    for name, size in info["files"].items():
        with (tmp / name).open("wb") as f:
            f.truncate(size)

    def one(i: int) -> None:
        p = info["pieces"][i]
        out = decode(np, lzma.decompress((parts / f"part-{i}").read_bytes()), p["how"])
        if len(out) != p["raw"]:
            raise Trouble(BAD_FILE, "bad_file", f"piece {i} has the wrong length")
        with (tmp / p["file"]).open("r+b") as f:
            f.seek(p["at"])
            f.write(out)
        job.add(p["raw"])

    with ThreadPoolExecutor(max(1, min(3, (os.cpu_count() or 2) // 2))) as pool:
        for fut in [pool.submit(one, i) for i in range(len(info["pieces"]))]:
            fut.result()


def tidy() -> None:
    shutil.rmtree(HOME / "parts", ignore_errors=True)
    (HOME / "state.json").unlink(missing_ok=True)


def install(job: Job) -> None:
    import numpy as np

    parts = parts_dir()
    parts.mkdir(parents=True, exist_ok=True)
    for old in HOME.glob("tmp-*"):  # 上次解到一半的
        shutil.rmtree(old, ignore_errors=True)
    for old in (HOME / "parts").iterdir():  # 別版的片段，接不上
        if old != parts:
            shutil.rmtree(old, ignore_errors=True)
    short = check_space()
    if short:
        raise Trouble(DISK_FULL, "disk", short=short)
    info = load_info(parts)
    for _ in range(ROUNDS):
        fetch_pieces(job, info, parts)
        bad = bad_pieces(job, info, parts)
        if not bad:
            break
        print(f"{len(bad)} damaged pieces; downloading them again", flush=True)
        for i in bad:
            (parts / f"part-{i}").unlink(missing_ok=True)
    else:
        raise Trouble(BAD_FILE, "bad_file", "sha256 mismatch")
    tmp = HOME / f"tmp-{os.getpid()}"
    tmp.mkdir()
    try:
        job.enter("unpack", sum(info["files"].values()))
        unpack(job, info, parts, tmp)
        meta = json.loads((tmp / "meta.json").read_text(encoding="utf-8"))
        job.enter("rebuild", 1000)
        tag_stats.write_fwd(np, tmp, meta["images"], lambda f: setattr(job, "done", int(f * 990)))
        meta["sizes"] = {n: (tmp / n).stat().st_size for n in tag_stats.FILES}
        (tmp / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        goal = HOME / PACK["version"]
        if goal.exists():
            tag_stats.drop(goal)  # 同名但不完整的
        tag_stats.settle(tmp, goal)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if tag_stats.valid(goal) is None:
        raise Trouble(BAD_FILE, "bad_file", "the installed index is incomplete")


def run(served: bool = False) -> int:
    if not offered():
        print("No download address in this version.", flush=True)
        return GONE
    HOME.mkdir(parents=True, exist_ok=True)
    try:
        with file_lock.locked(HOME / "run", timeout=3):
            if any(p.name == PACK["version"] for p in tag_stats.installed_packs(HOME)):
                tidy()  # 上次裝好、還沒收拾就被關掉
                return 0
            job = Job(served)
            watcher = threading.Thread(target=job.watch, daemon=True)
            watcher.start()
            try:
                install(job)
            except Exception as err:  # noqa: BLE001
                job.over.set()
                watcher.join()
                if _disk_full(err):
                    err = Trouble(DISK_FULL, "disk", str(err), max(1, needed() - _free()))
                elif not isinstance(err, Trouble):
                    err = Trouble(3, "failed", f"{type(err).__name__}: {err}")
                print(f"failed: {err.name}: {err}", flush=True)
                job.write(state="error", error=err.name, short=err.short, speed=0, eta=None, stalled=False)
                return err.code
            job.over.set()
            watcher.join()  # 不然它最後一筆會把 state.json 寫回來
            tidy()
            for old in tag_stats.installed_packs(HOME):
                if old.name != PACK["version"]:
                    tag_stats.drop(old)  # 伺服器還開著舊的就刪不掉，它換到新的之後會自己刪
            print("Ready.", flush=True)
            return 0
    except TimeoutError:
        return tag_stats.EXIT_LOCKED


if __name__ == "__main__":
    if "--status" in sys.argv:
        print(json.dumps(status(tag_stats.dataset_files(tag_stats.CACHE) is not None), ensure_ascii=False, indent=1))
    else:
        if hasattr(os, "nice"):
            os.nice(5)
        served = "--from-server" in sys.argv  # 伺服器開之前就清過 stop；這裡再清會吃掉剛按的停止
        if not served:
            (HOME / "stop").unlink(missing_ok=True)
        # os._exit：還有連線卡著的執行緒不用等
        code = run(served)
        sys.stdout.flush()
        os._exit(code)
