"""打墨池桌面版的安裝檔（Windows）：Mochi-<版本>-windows-setup.exe，加上自動更新要的簽章與 latest.json。

    python scripts/build_desktop.py --version v1.12                  # 在 danbooru_tag_mochi 裡跑
    python scripts/build_desktop.py --repo ../danbooru_tag_mochi --version v1.12

裝好的樣子（每個使用者自己的資料夾，不用管理員）：
    %LOCALAPPDATA%\\Mochi\\mochi.exe        殼（desktop/，Tauri）：開視窗、開伺服器、檢查更新
    %LOCALAPPDATA%\\Mochi\\app\\            墨池的程式＋附的 Python（跟免安裝包同一份）
    %LOCALAPPDATA%\\Mochi\\app\\data\\      使用者的資料：更新、解除安裝都不會動（安裝檔只刪它自己裝的檔）

做的事：
  1. 跟 build_portable.py 一樣備好程式（git archive）＋免安裝 Python＋Pillow、NumPy，用包裡的 Python 試跑伺服器一次；
     試跑時多出來的檔（__pycache__、.secrets）清掉。桌面版用不到的 desktop/、tests/、.github/ 不放進去。
  2. 在 <repo>/desktop 跑 Tauri 的打包（npx @tauri-apps/cli），程式放進安裝檔的 app\\。
  3. 用 ~/.tauri/mochi-updater.key（或環境變數 TAURI_SIGNING_PRIVATE_KEY）簽更新檔，寫出 latest.json：
     已裝的墨池開起來會讀 Release「最新版」的 latest.json，版本比較新、簽章對得上才更新。
     沒有金鑰就只打安裝檔（裝得起來，但不能當自動更新的來源）。
  4. 檔案放到 <out>（預設 repo 旁邊的 mochi-desktop/），印出大小和 SHA-256。

發版：三個檔（setup.exe、setup.exe.sig、latest.json）都傳到同一個 Release，那個 Release 要是「最新版」（Latest）。
卡面包的 Release 要用 --latest=false 發，不然「最新版」變成卡面包，已裝的墨池讀不到 latest.json（只是不提示更新，不會壞）。
金鑰弄丟就再也發不了已裝的墨池認得的更新：~/.tauri/mochi-updater.key 要備份。
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_portable as bp  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TAURI_CLI = "@tauri-apps/cli@2.13.0"
KEY = Path.home() / ".tauri" / "mochi-updater.key"
GITHUB = "https://github.com/bosen12/danbooru_tag_mochi"
# 桌面版用不到的（殼的原始碼、測試、CI）
SKIP = ("desktop", "tests", ".github")


def semver(tag: str) -> str:
    """v1.12 → 1.12.0、v1.9.1 → 1.9.1。Tauri 和更新比較版本都要三段。"""
    m = re.fullmatch(r"v?(\d+)\.(\d+)(?:\.(\d+))?", tag.strip())
    if not m:
        raise SystemExit(f"版本要長得像 v1.12 或 v1.9.1（拿到 {tag!r}）")
    return f"{m[1]}.{m[2]}.{m[3] or 0}"


def asset_name(tag: str) -> str:
    return f"Mochi-{tag}-windows-setup.exe"


def latest_json(tag: str, signature: str, notes: str, when: dt.datetime | None = None, base: str = "") -> dict:
    """已裝的墨池讀的更新清單（Tauri updater 的格式）。網址指向同一個 Release 上的安裝檔（base：測試時換成本機）。"""
    url = (base.rstrip("/") + "/" if base else f"{GITHUB}/releases/download/{tag}/") + asset_name(tag)
    entry = {"signature": signature.strip(), "url": url}
    return {
        "version": semver(tag),
        "notes": notes,
        "pub_date": (when or dt.datetime.now(dt.timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": {"windows-x86_64": entry, "windows-x86_64-nsis": entry},
    }


def stage_app(repo: Path, stage: Path, python: str, smoke: bool) -> None:
    bp.git_files(repo, stage)
    for name in SKIP:
        shutil.rmtree(stage / name, ignore_errors=True)
    py_dir = bp.add_python(stage, python)
    bp.add_packages(py_dir, python)
    before = {p for p in stage.rglob("*")}
    if smoke and os.name == "nt":
        bp.smoke(stage)
    # 試跑留下的（__pycache__、.secrets、鎖檔）不進安裝檔
    for p in sorted(set(stage.rglob("*")) - before, key=lambda p: len(p.parts), reverse=True):
        if p.is_dir():
            shutil.rmtree(p, ignore_errors=True)
        else:
            p.unlink(missing_ok=True)


def signing_env() -> dict | None:
    if os.environ.get("TAURI_SIGNING_PRIVATE_KEY"):
        return {}
    if KEY.is_file():
        return {"TAURI_SIGNING_PRIVATE_KEY": KEY.read_text(encoding="utf-8").strip(), "TAURI_SIGNING_PRIVATE_KEY_PASSWORD": os.environ.get("TAURI_SIGNING_PRIVATE_KEY_PASSWORD", "")}
    return None


def tauri_build(desktop: Path, stage: Path, version: str, signed: dict | None, allow_http: bool = False) -> Path:
    config = {"version": version, "bundle": {"resources": {stage.as_posix() + "/": "app/"}}}
    if signed is None:
        config["bundle"]["createUpdaterArtifacts"] = False
    if allow_http:
        config["plugins"] = {"updater": {"dangerousInsecureTransportProtocol": True}}
    env = {**os.environ, **(signed or {})}
    npx = shutil.which("npx") or shutil.which("npx.cmd")
    if not npx:
        raise SystemExit("找不到 npx（要裝 Node.js）")
    cmd = [npx, "--yes", TAURI_CLI, "build", "--bundles", "nsis", "--config", json.dumps(config)]
    bp.log("tauri build …（第一次要編譯 Rust，幾分鐘）")
    subprocess.run(cmd, cwd=desktop, env=env, check=True)
    exe = desktop / "target" / "release" / "bundle" / "nsis" / f"Mochi_{version}_x64-setup.exe"
    if not exe.is_file():
        raise SystemExit(f"打包完找不到 {exe}")
    return exe


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", default=str(ROOT), help="要打包的 repo（預設：這支腳本所在的 repo；發版用 danbooru_tag_mochi）")
    ap.add_argument("--version", required=True, help="Release 的 tag，例如 v1.12")
    ap.add_argument("--notes", default="", help="更新說明（已裝的人看得到；預設帶 Release 頁的連結）")
    ap.add_argument("--python", default=bp.PY_VERSION)
    ap.add_argument("--out", default="", help="放哪（預設：repo 旁邊的 mochi-desktop/）")
    ap.add_argument("--no-smoke", action="store_true", help="不開伺服器試跑")
    # 只給測試更新流程用（本機開 http 伺服器放 latest.json 和安裝檔）：不要拿來發版
    ap.add_argument("--test-allow-http", action="store_true", help=argparse.SUPPRESS)
    ap.add_argument("--test-base-url", default="", help=argparse.SUPPRESS)
    args = ap.parse_args()
    repo = Path(args.repo).resolve()
    desktop = repo / "desktop"
    if not (repo / "server.py").is_file() or not (desktop / "tauri.conf.json").is_file():
        raise SystemExit(f"{repo} 不是墨池的 repo（要有 server.py 和 desktop/tauri.conf.json）")
    tag = args.version if args.version.startswith("v") else "v" + args.version
    version = semver(tag)
    signed = signing_env()
    if signed is None:
        bp.log(f"WARN 沒有更新簽章金鑰（{KEY}）：只打安裝檔，不產 latest.json")
    out = Path(args.out).resolve() if args.out else repo.parent / "mochi-desktop"
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="mochi-desktop-") as tmp:
        stage = Path(tmp) / "app"
        stage.mkdir()
        stage_app(repo, stage, args.python, not args.no_smoke)
        built = tauri_build(desktop, stage, version, signed, args.test_allow_http)
    setup = out / asset_name(tag)
    shutil.copy2(built, setup)
    bp.log(f"done  {setup}  {setup.stat().st_size / 1e6:.1f} MB  sha256 {sha256(setup)}")
    sig = built.with_name(built.name + ".sig")
    if signed is not None:
        if not sig.is_file():
            raise SystemExit(f"有金鑰卻沒有簽章檔 {sig}")
        shutil.copy2(sig, out / (setup.name + ".sig"))
        notes = args.notes or f"{GITHUB}/releases/tag/{tag}"
        data = latest_json(tag, sig.read_text(encoding="utf-8"), notes, base=args.test_base_url)
        (out / "latest.json").write_bytes((json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        bp.log(f"done  {out / 'latest.json'}（{version}）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
