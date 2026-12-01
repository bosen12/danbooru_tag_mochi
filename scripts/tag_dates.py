#!/usr/bin/env python3
"""從 git 記錄寫出每張卡的加入日：web/tag_dates.json。

日期是這個字第一次出現的作者時間（YYYY-MM-DDTHH:MM，本機時區；畫面上只顯示日期）。看這些檔裡的 tag 字串：
web/lexicon.json（含 characterBan）、web/lexicon_parts、scripts/characters.json、
以及 merge／建議池腳本裡的 row()。改過名的字（lexicon 的 renamed）沿用舊名更早的那天。

禁用角色一併寫進 banned，卡冊才列得出來。不寫 cardPositive。
封鎖字（web/card-art.js 的 HARD_BANNED）不在這裡另外擋：抽牌、卡面、伺服器那幾層已經擋住。

預設只補缺的：web/tag_dates.json 裡已經有日期的牌照舊，只替還沒有日期的（新加的牌）去 git 記錄找。
開源版（danbooru_tag_mochi）的 git 記錄是從 2026-10-08 整批同步開始的，整個重算會把舊牌的日期都改成同步那天；
只補缺的，新牌拿到的是它在那邊第一次出現的日子，舊牌不動。要照這個 repo 的記錄全部重算才加 --rebuild。

    python scripts/tag_dates.py              # 加了新牌之後跑：只補缺的日期
    python scripts/tag_dates.py --rebuild    # 全部照 git 記錄重算
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "tag_dates.json"
PATHS = [
    "web/lexicon.json",
    "web/lexicon_parts",
    "scripts/characters.json",
    "scripts/merge_lexicon.py",
    "scripts/suggestion_tags.py",
    "scripts/more_tags.py",
    "scripts/focus_tags.py",
]

FAM = {"char_anime": "動漫", "char_game": "遊戲", "char_other": "其他"}

# JSON 字串裡可能有跳脫字元：\m/ 這種顏文字在檔案裡是 "\\m/"。整段抓下來再用 json 還原。
TAG_RE = re.compile(rb'"tag"\s*:\s*"((?:[^"\\]|\\.)+)"')
BAN_RE = re.compile(rb'"characterBan"\s*:\s*\[(.*?)\]', re.S)
QUOTED_RE = re.compile(rb'"((?:[^"\\]|\\.)*)"')
ROW_RE = re.compile(rb"""row\(\s*['"]([^'"]+)['"]""")


def norm(tag: str) -> str:
    return tag.replace("_", " ").strip().lower()


def wanted_now() -> tuple[dict, set[str], dict]:
    lex = json.loads((ROOT / "web" / "lexicon.json").read_text(encoding="utf-8"))
    tags = {norm(t["tag"]) for t in lex["tags"] if t.get("tag")}
    banned = {norm(t) for t in lex.get("characterBan") or [] if t}
    renamed = {}
    for old, new in (lex.get("renamed") or {}).items():
        old_n, new_n = norm(str(old)), norm(str(new))
        if old_n and new_n:
            renamed.setdefault(new_n, set()).add(old_n)
    watch = tags | banned | {old for olds in renamed.values() for old in olds}
    return lex, watch, renamed


def commits() -> list[tuple[str, str, list[str]]]:
    # 記到分鐘（本機時區）：同一天進來好幾批時（2026-10-24 一天四批 1090 張），卡冊「新到舊」才分得出先後。
    # 畫面上照樣只顯示日期（book.js 取前 10 個字）。
    raw = subprocess.check_output(
        ["git", "log", "--reverse", "--date=format-local:%Y-%m-%dT%H:%M", "--pretty=format:%H %ad", "--name-only", "--", *PATHS],
        cwd=ROOT,
    ).decode("utf-8", "replace")
    out: list[tuple[str, str, list[str]]] = []
    sha = date = None
    names: list[str] = []
    for line in raw.splitlines():
        if not line.strip():
            if sha and names:
                out.append((sha, date, names))
            sha = date = None
            names = []
            continue
        if sha is None:
            sha, _, date = line.partition(" ")
            continue
        if line.startswith(tuple(p.split("/")[0] + "/" for p in PATHS)) or line in PATHS:
            names.append(line.strip())
    if sha and names:
        out.append((sha, date, names))
    return out


def unjson(m: bytes) -> str:
    """JSON 字串的內容（不含引號）還原成原本的字。"""
    try:
        return json.loads(b'"' + m + b'"')
    except ValueError:
        return m.decode("utf-8", "replace")


def strings_of(path: str, blob: bytes) -> set[str]:
    found = {norm(unjson(m)) for m in TAG_RE.findall(blob)}
    if path.endswith(".py"):
        found.update(norm(m.decode("utf-8", "replace")) for m in ROW_RE.findall(blob))
    if path.endswith("lexicon.json"):
        ban = BAN_RE.search(blob)
        if ban:
            found.update(norm(unjson(m)) for m in QUOTED_RE.findall(ban.group(1)))
    found.discard("")
    return found


def first_dates(watch: set[str]) -> dict[str, str]:
    first: dict[str, str] = {}
    pending = set(watch)
    proc = subprocess.Popen(
        ["git", "cat-file", "--batch"],
        cwd=ROOT,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    )
    assert proc.stdin and proc.stdout
    try:
        for sha, date, names in commits():
            if not pending:
                break
            for path in names:
                proc.stdin.write(f"{sha}:{path}\n".encode())
                proc.stdin.flush()
                header = proc.stdout.readline()
                if header.endswith(b" missing\n") or b" missing" in header:
                    continue
                try:
                    size = int(header.split()[2])
                except (IndexError, ValueError):
                    continue
                blob = proc.stdout.read(size)
                proc.stdout.read(1)  # trailing newline
                if not pending:
                    continue
                for tag in strings_of(path, blob):
                    if tag in pending:
                        first[tag] = date
                        pending.discard(tag)
    finally:
        proc.stdin.close()
        proc.wait()
    return first


def fold_renames(first: dict[str, str], renamed: dict[str, set[str]]) -> None:
    for new, olds in renamed.items():
        dates = [first[n] for n in olds | {new} if n in first]
        if dates:
            first[new] = min(dates)


def banned_cards(lex: dict, first: dict[str, str]) -> list[dict]:
    sys.path.insert(0, str(ROOT / "scripts"))
    from subgroups import character_sub_id

    series_names = json.loads((ROOT / "scripts" / "character_series.json").read_text(encoding="utf-8"))
    by_tag = {}
    for c in json.loads((ROOT / "scripts" / "characters.json").read_text(encoding="utf-8")):
        tag = norm(str(c.get("tag") or ""))
        if tag:
            by_tag[tag] = c
    group_zh = lex.get("groupZh") or {}
    rows = []
    for tag in sorted(norm(t) for t in lex.get("characterBan") or [] if t):
        c = by_tag.get(tag) or {}
        series = str(c.get("series") or "")
        group = character_sub_id(series) if series else "character"
        fam = FAM.get(c.get("sub") or "", "其他")
        short = (series_names.get(series) or [series or "角色"])[0]
        gate = c.get("gender") if c.get("gender") in ("female", "male") else "any"
        rows.append({
            "tag": tag,
            "zh": c.get("zh") or tag,
            "series": series,
            "group": group,
            "groupZh": group_zh.get(group) or (f"{fam}・{short}" if series else "角色"),
            "gate": gate,
            "reason": c.get("ban_reason") or "",
            "added": first.get(tag, ""),
        })
    return rows


def previous_dates() -> dict[str, str]:
    """現在 web/tag_dates.json 裡已有的日期（牌和禁用角色）。檔案沒有或讀不了：空的。"""
    try:
        old = json.loads(OUT.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    out = {norm(k): v for k, v in (old.get("added") or {}).items() if v}
    for b in old.get("banned") or []:
        if b.get("tag") and b.get("added"):
            out.setdefault(norm(b["tag"]), b["added"])
    return out


def main() -> int:
    rebuild = "--rebuild" in sys.argv[1:]
    lex, watch, renamed = wanted_now()
    tags = [norm(t["tag"]) for t in lex["tags"]]
    bans = [norm(t) for t in lex.get("characterBan") or []]
    keep = set(tags) | set(bans)
    prev = {} if rebuild else previous_dates()
    # 只找還沒有日期的（和它們改名前的舊名）；全部都有就不必翻 git 記錄。
    todo = {t for t in keep if t not in prev}
    look = todo | {old for new in todo for old in renamed.get(new, ())}
    print(f"walk {len(look)} names …" if look else "all cards already dated", flush=True)
    first = first_dates(look) if look else {}
    fold_renames(first, renamed)
    first = {**first, **prev}
    added = {tag: first[tag] for tag in sorted(keep) if tag in first}
    missing = sorted(keep - set(added))
    banned = banned_cards(lex, first)
    # 一律寫 LF（Windows 的 write_text 會變 CRLF，同一份資料在不同系統寫出來不一樣）。
    OUT.write_bytes((json.dumps({"added": added, "banned": banned}, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
    dated_bans = sum(1 for b in banned if b["added"])
    print(f"wrote {OUT.relative_to(ROOT)}: tags {len(tags)}, dated {len(added)} ({len(added) - len(prev.keys() & added.keys())} new), banned cards {len(banned)} ({dated_bans} dated)")
    if missing:
        print(f"MISSING {len(missing)}")
        for tag in missing[:40]:
            print(" ", tag)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
