"""AI補牌「換一批」與連抽的挑牌規則（V6.5）。

連鎖推理、有近期牌單且啟用 reroll 時使用。首批與平行模式維持原樣。

1. 第 1 張先保住主題：挑跟起手牌有關的牌，但不准只是重講起手牌（riding bicycle → bicycle 不算）。
2. 第 2 張換方向：從場地／氣氛／主衣／動作／鏡頭／相關道具挑，避開上一批第 2 張用過的類別。
3. 第 3 張起：剛出現過的牌扣最重，越久以前的扣越少。人數牌照 v5.5。
4. 整批檢查動作、人數、背景與道具衝突。第 16 張起加重起手牌的關聯分數。

每次請求獨立。avoid 是去重後的短期記憶，scene_history 則保留每批的順序和組合。
"""
from __future__ import annotations

import math
from collections import Counter
from typing import Any, Callable

# (adj, model_index, info, tag, prob, next_pool)：tag_completer 連鎖迴圈裡的候選列
Row = tuple[float, int, dict[str, Any], str, float, set[str]]

REPEAT_PENALTY = 1.95  # 上一批第一張牌再出現時的扣分
REPEAT_FADE = 0.60  # 避重清單最舊那端少扣的比例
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
_FOOT_TRAVEL = frozenset({"walking", "running", "sprinting", "jogging"})
_OTHER_TRAVEL = frozenset({"riding bicycle", "riding animal", "driving", "swimming", "skiing", "skating"})
_MULTIPLE = frozenset({"2girls", "2boys", "3girls", "3boys", "4girls", "4boys", "5girls", "5boys",
                       "6+girls", "6+boys", "multiple girls", "multiple boys", "couple", "group"})
_MUSIC_PARENTS = frozenset({"instrument", "playing instrument"})
_PLAIN = frozenset({"simple background", "transparent background", "white background"})
_SCENERY = frozenset({"scenery", "sky", "cloud", "sunset", "road", "street", "ocean", "forest", "city", "mountain"})
_PAIR = frozenset({"couple", "looking at another", "holding hands", "hetero", "hug", "kiss"})
_SINGLES = frozenset({"1girl", "1boy", "1other"})
_NOT_SOLO = _PAIR | _MULTIPLE

# 上一批的額外扣分。穩健易反覆補入高頻牌，語境則保留更多主題訊號。
# 全年齡沿用原本的 V6.5，不啟用以下校正。
_RECENT = {
    "sensitive": {"safe": 0.85, "balanced": 0.75, "context": 0.65},
    "explicit": {"safe": 1.10, "balanced": 1.00, "context": 0.95},
    "free": {"safe": 0.95, "balanced": 0.85, "context": 0.75},
}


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
        scene_history: list[list[str]] | None = None,
        *, rating: str = "general", mode: str = "balanced", heat: str = "mixed",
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
        self.focus = self.starters  # 「有關」跟誰比；引擎先時換成使用者自選的牌
        self.instruments = {
            t[8:] for t in self.starters if t.startswith("playing ") and t != "playing instrument"
            and by_tag.get(t[8:], {}).get("sub") == "obj_music"
        }
        self.pokemon_context = any("pokemon" in t or by_tag.get(t, {}).get("series") == "pokemon" for t in starters)
        self.scenes: list[set[str]] = []
        self.frequency: Counter[str] = Counter()
        self.pairs: Counter[str] = Counter()
        self.used_kinds: set[str] = set()
        rating = {"questionable": "sensitive", "nsfw": "sensitive", "any": "free", "mixed": "free"}.get(rating, rating)
        self.recent = _RECENT.get(rating, {}).get(mode, 0.0)
        self.previous: set[str] = set()
        self.cast_only = {
            t for t in self.starters if by_tag[t]["section"] in {"subject", "feature"}
        } if self.recent else set()
        self.emphasize_action = rating == "explicit" and heat == "sex"
        for i, batch in enumerate((scene_history or [])[:12]):
            if not isinstance(batch, list):
                continue
            tags = [t for t in batch[:50] if isinstance(t, str) and t in by_tag]
            if i == 0:
                self.last_second = tags[1] if len(tags) > 1 else None
                self.previous = set(tags)
            scene = {t for t in tags if self.scene_kind(t, by_tag[t])}
            self.scenes.append(scene)
            self.frequency.update(scene)

    @staticmethod
    def scene_kind(tag: str, info: dict[str, Any]) -> str | None:
        if tag in _LOW_INFORMATION or tag in _MUSIC_PARENTS:
            return None
        return visual_class(info, 0.0)

    def record(self, tag: str, info: dict[str, Any]) -> None:
        kind = self.scene_kind(tag, info)
        if kind:
            self.used_kinds.add(kind)
            for scene in self.scenes:
                if tag in scene:
                    self.pairs.update(scene)

    def conflicts(self, tag: str, pool: set[str]) -> bool:
        if (tag in _PLAIN and not _SCENERY.isdisjoint(pool)) or (tag in _SCENERY and not _PLAIN.isdisjoint(pool)):
            return True
        if tag == "animal focus" and ("1girl" in pool or "1boy" in pool):
            return True
        if tag == "solo":
            if self.recent and any(self.by_tag.get(t, {}).get("needs_company") for t in pool):
                return True
            return not _NOT_SOLO.isdisjoint(pool) or len(_SINGLES & pool) > 1
        if "solo" in pool:
            if self.recent and self.by_tag.get(tag, {}).get("needs_company"):
                return True
            if tag in _NOT_SOLO or (tag in _SINGLES and not _SINGLES.isdisjoint(pool)):
                return True
        # 多人可以各自做不同動作。只防止模型自動配上不相容的移動方式。
        if (tag in _FOOT_TRAVEL and not _OTHER_TRAVEL.isdisjoint(pool)) or (
            tag in _OTHER_TRAVEL and not _FOOT_TRAVEL.isdisjoint(pool)
        ):
            return _MULTIPLE.isdisjoint(pool) and len(_SINGLES & pool) <= 1
        return False

    def adjustment(self, tag: str, info: dict[str, Any], step: int, theme_score: float) -> float:
        kind = self.scene_kind(tag, info)
        delta = 0.0
        if kind:
            # 已見過的搭配比單張重複扣得重。分數有上限，避免把合理場景排光。
            delta -= min(1.25, 0.14 * self.frequency[tag] + 0.35 * self.pairs[tag])
            if kind not in self.used_kinds and step >= 1:
                delta += 0.90 if step < 10 else 0.60
        if step >= 2 and not is_headcount(tag, info):
            if self.recent and info["section"] not in {"subject", "feature"}:
                delta += 0.40 * max(0.0, theme_score)
            # 長鏈中繼續參照起手牌的機率增益，避免只顧變化而偏離主題。
            delta += theme_score * (0.45 if step >= 15 else 0.18)
        if self.recent and info["mutex"] == "sex_act":
            if self.emphasize_action:
                delta += 0.45
            if step < 2 and tag in self.previous and tag in self.rank:
                delta -= self.recent
        return delta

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
                for t in self.focus
            )
        return self._related[tag]

    def blocked(self, tag: str, info: dict[str, Any]) -> bool:
        if self.instruments and tag in _MUSIC_PARENTS:
            return True
        # 資料裡的單車與寶可夢常一起出現。只有角色或起手牌提供該系列線索才引入。
        if not self.pokemon_context and tag in {"pokemon (creature)", "pokemon focus", "riding pokemon"}:
            return True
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
        penalty = max(base, REPEAT_PENALTY * (1.0 - REPEAT_FADE * self.rank[tag] / self.span))
        # 舊客戶端沒有逐批紀錄時，按 avoid 由新到舊的順序估計最近一批。
        if self.recent and (tag in self.previous or (not self.previous and self.rank[tag] <= self.span // 2)):
            penalty += self.recent * (1.5 if info["mutex"] == "sex_act" else 1.0)
        return penalty

    def opening(self, step: int, ranked: list[Row], first: str | None, p_starters, p_empty) -> list[Row]:
        """前兩張的候選，分數高到低；回空清單表示沒有合適的，沿用 v5.5 抽法。

        p_starters／p_empty：起手牌對基準的機率增益。基準預設為空池，部分分級混入人物條件。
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
            score += 0.80 * max(-1.5, min(2.5, math.log(lift))) + 0.40 * related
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
