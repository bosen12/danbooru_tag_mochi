"""靈感補牌「換一批」的挑牌規則（V6）。

只在連鎖模式、面板按「換一批」時啟用（`tag_completer.complete(reroll=True)`）；首批與自動連抽維持 v5.5。

1. 第 1 張先保住主題：挑跟起手牌有關的牌，但不准只是重講起手牌（riding bicycle → bicycle 不算）。
2. 第 2 張換方向：從場地／氣氛／主衣／動作／鏡頭／相關道具挑，避開上一批第 2 張用過的類別。
3. 第 3 張起：剛出現過的牌扣最重，越久以前的扣越少。人數牌照 v5.5。
4. 整批都擋：畫面文字牌（繪師名、簽名…），以及起手牌已指定樂器時的其他樂器。

不留狀態：要用的都從網頁送來的 `avoid`（新到舊、上一批在最前面）讀出來。
"""
from __future__ import annotations

import math
from typing import Any, Callable

# (adj, model_index, info, tag, prob, next_pool)：tag_completer 連鎖迴圈裡的候選列
Row = tuple[float, int, dict[str, Any], str, float, set[str]]

REPEAT_PENALTY = 1.5  # 上一批第一張牌再出現時的扣分
REPEAT_FADE = 0.65  # 避重清單最舊那端少扣的比例
MIN_PROB = 0.035
MAX_SCORE_GAP = 2.75
THEME_LIFT = 2.0  # 有起手牌時的機率是空池的幾倍，才算「跟主題有關」
PROP_LIFT = 1.5

_HEADCOUNT_GROUPS = frozenset({"count_f", "count_m"})
_HEADCOUNT_TAGS = frozenset({"solo", "male focus", "multiple girls", "multiple boys", "no humans", "solo focus"})
_LETTERING = frozenset({
    "artist name", "signature", "watermark", "web address", "dated", "twitter username",
    "copyright name", "character name",
})
_LOW_INFORMATION = frozenset({
    "day", "night", "outdoors", "indoors", "simple background", "landscape",
    "scenery", "holding", "sky", "smile", "standing", "sitting",
})
# 只有這些字相同，不代表兩張牌有關（holding cat 和 holding sword）
_GENERIC_WORDS = frozenset({
    "playing", "holding", "riding", "sitting", "standing", "outdoors",
    "indoors", "looking", "another", "from", "solo", "humans",
})
_AMBIENCE = frozenset({"time", "weather", "light", "sky", "background"})
_OUTFIT = frozenset({"onepiece", "top", "outer", "bottom"})
_ACTION = frozenset({"activity", "body_pose", "sex_act"})


def is_headcount(tag: str, info: dict[str, Any]) -> bool:
    return info["group"] in _HEADCOUNT_GROUPS or tag in _HEADCOUNT_TAGS


def visual_class(info: dict[str, Any], lift: float) -> str | None:
    """會讓整張圖看起來不一樣的類別；襪子、髮飾這類小細節回 None。"""
    if info["section"] == "env":
        if info["group"] == "place":
            return "setting"
        if info["group"] in _AMBIENCE:
            return "ambience"
        return "prop" if lift >= PROP_LIFT else None
    if info["section"] == "clothing":
        return "outfit" if info["layer"] == "garment" and info["mutex"] in _OUTFIT else None
    if info["section"] == "pose":
        if info["mutex"] in _ACTION:
            return "action"
        if info["group"] == "camera":
            return "camera"
    return None


class RerollPolicy:
    def __init__(
        self,
        starters: list[str],
        avoid: list[str],
        by_tag: dict[str, dict[str, Any]],
        implies: Callable[[str], tuple[str, ...]],
    ) -> None:
        self.by_tag = by_tag
        self.implies = implies
        self.starters = [t for t in starters if t in by_tag]
        self.rank = {t: i for i, t in enumerate(avoid)}
        self.span = max(1, len(avoid) - 1)
        self.last_second = avoid[1] if len(avoid) > 1 else None
        self.implied = {i for t in self.starters for i in implies(t)}
        self.names_instrument = any(
            by_tag[t]["sub"] == "obj_music"
            or any(w in by_tag and by_tag[w]["sub"] == "obj_music" for w in by_tag[t]["words"] - _GENERIC_WORDS)
            for t in self.starters
        )
        self._related: dict[str, bool] = {}

    def restates(self, tag: str, info: dict[str, Any]) -> bool:
        words = info["words"]
        return tag in self.implied or (bool(words) and any(words <= self.by_tag[t]["words"] for t in self.starters))

    def related(self, tag: str, info: dict[str, Any]) -> bool:
        if tag not in self._related:
            self._related[tag] = any(
                bool((self.by_tag[t]["words"] - _GENERIC_WORDS) & info["words"])
                or t in self.implies(tag)
                or tag in self.by_tag[t]["kin"]
                or t in info["kin"]
                for t in self.starters
            )
        return self._related[tag]

    def blocked(self, tag: str, info: dict[str, Any]) -> bool:
        if tag in _LETTERING:
            return True
        return (
            self.names_instrument
            and info["sub"] == "obj_music"
            and tag != "instrument"
            and not self.related(tag, info)
        )

    def repeat_penalty(self, tag: str, info: dict[str, Any], base: float) -> float:
        """第 3 張起的避重扣分；base 是 v5.5 原本要扣的，只會加重、不會減輕。"""
        if tag not in self.rank or is_headcount(tag, info):
            return base
        return max(base, REPEAT_PENALTY * (1.0 - REPEAT_FADE * self.rank[tag] / self.span))

    def opening(self, step: int, ranked: list[Row], first: str | None, p_starters, p_empty) -> list[Row]:
        """前兩張的候選，分數高到低；回空清單表示沒有合適的，沿用 v5.5 抽法。

        p_starters／p_empty：有起手牌、空池時每個詞的機率，兩者相除就是「跟主題有多相關」。
        """
        floor = ranked[0][0] - MAX_SCORE_GAP
        rows: list[tuple[Row, bool, float]] = []
        for r in ranked:
            score, idx, info, tag, prob, _pool = r
            if score < floor or prob < MIN_PROB:
                continue
            if self.restates(tag, info) or is_headcount(tag, info):
                continue
            related = self.related(tag, info)
            lift = (float(p_starters[idx]) + 0.015) / (float(p_empty[idx]) + 0.015)
            score += 0.55 * max(-1.5, min(2.5, math.log(lift))) + 0.40 * related
            rows.append(((score, *r[1:]), related, lift))
        rows.sort(key=lambda x: -x[0][0])
        picks = self._theme(rows) if step == 0 else self._new_direction(rows, first)
        return sorted(picks, key=lambda r: -r[0])

    def _theme(self, rows: list[tuple[Row, bool, float]]) -> list[Row]:
        rows = [x for x in rows if x[0][3] not in _LOW_INFORMATION]
        cues = [r for r, related, lift in rows if related or lift >= THEME_LIFT]
        if len(cues) >= 2:
            return cues[:6]
        return cues + [r for r, _rel, lift in rows if r not in cues and visual_class(r[2], lift)][:8]

    def _new_direction(self, rows: list[tuple[Row, bool, float]], first: str | None) -> list[Row]:
        used = {
            visual_class(self.by_tag[t], PROP_LIFT)
            for t in (first, self.last_second) if t in self.by_tag
        }
        by_class: dict[str, list[Row]] = {}
        for r, _related, lift in rows:
            kind = None if r[3] in _LOW_INFORMATION else visual_class(r[2], lift)
            if kind and len(by_class.setdefault(kind, [])) < 2:
                by_class[kind].append(r)
        fresh = [r for kind, picks in by_class.items() if kind not in used for r in picks]
        return fresh or [r for picks in by_class.values() for r in picks]
