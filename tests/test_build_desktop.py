"""桌面版打包（scripts/build_desktop.py）不用真的打包就能驗的部分，加上殼的設定檔對不對得上。

    python scripts/test_build_desktop.py
"""
from __future__ import annotations

import datetime as dt
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
# 主 repo 在 scripts/ 跑；開源版在 tests/ 跑，腳本在 scripts/
sys.path.insert(0, str(ROOT / "scripts"))
import build_desktop as bd  # noqa: E402

failed = 0


def ok(name: str, cond: bool, detail: str = "") -> None:
    global failed
    print(("ok   " if cond else "FAIL ") + name + ("" if cond or not detail else f"  ({detail})"))
    failed += 0 if cond else 1


ok("semver: v1.12 → 1.12.0", bd.semver("v1.12") == "1.12.0")
ok("semver: v1.9.1 → 1.9.1", bd.semver("v1.9.1") == "1.9.1")
ok("semver: 沒有 v 也行", bd.semver("2.0") == "2.0.0")
try:
    bd.semver("v1.12-3-gabc")
    ok("semver: 不像版本的擋下來", False)
except SystemExit:
    ok("semver: 不像版本的擋下來", True)

when = dt.datetime(2026, 12, 7, 12, 0, tzinfo=dt.timezone.utc)
data = bd.latest_json("v1.12", "SIG\n", "notes", when)
url = "https://github.com/bosen12/danbooru_tag_mochi/releases/download/v1.12/Mochi-v1.12-windows-setup.exe"
ok("latest.json: 版本是三段", data["version"] == "1.12.0")
ok("latest.json: 安裝檔網址指向同一個 Release", data["platforms"]["windows-x86_64"]["url"] == url, data["platforms"]["windows-x86_64"]["url"])
ok("latest.json: NSIS 那一格也有", data["platforms"]["windows-x86_64-nsis"] == data["platforms"]["windows-x86_64"])
ok("latest.json: 簽章去掉換行", data["platforms"]["windows-x86_64"]["signature"] == "SIG")
ok("latest.json: 時間是 UTC 的 RFC 3339", data["pub_date"] == "2026-12-07T12:00:00Z")

# 殼的設定：更新清單讀 Release「最新版」的 latest.json，檔名跟 build_desktop 寫出來的一樣
conf = json.loads((ROOT / "desktop" / "tauri.conf.json").read_bytes())
ends = conf["plugins"]["updater"]["endpoints"]
ok("tauri.conf: 更新清單在最新版 Release 的 latest.json", ends == [f"{bd.GITHUB}/releases/latest/download/latest.json"], str(ends))
ok("tauri.conf: 有公鑰", len(conf["plugins"]["updater"].get("pubkey", "")) > 40)
ok("tauri.conf: 正式版只認 https", not conf["plugins"]["updater"].get("dangerousInsecureTransportProtocol"))
ok("tauri.conf: 裝在使用者自己的資料夾（不用管理員）", conf["bundle"]["windows"]["nsis"]["installMode"] == "currentUser")
ok("tauri.conf: 會產更新檔", conf["bundle"]["createUpdaterArtifacts"] is True)
for img in ("installerIcon", "headerImage", "sidebarImage"):
    p = ROOT / "desktop" / conf["bundle"]["windows"]["nsis"][img]
    ok(f"tauri.conf: {img} 檔案在", p.is_file(), str(p))
# 殼找安裝版的程式：exe 旁邊的 app\（build_desktop 放進安裝檔的位置）
main_rs = (ROOT / "desktop" / "src" / "main.rs").read_text(encoding="utf-8")
ok("殼：安裝版的程式在 exe 旁邊的 app", 'join("app")' in main_rs)
ok("build_desktop：程式放進安裝檔的 app/", '"app/"' in (ROOT / "scripts" / "build_desktop.py").read_text(encoding="utf-8"))

if failed:
    print(f"\n{failed} failed")
    sys.exit(1)
print("\nok")
