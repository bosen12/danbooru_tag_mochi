"""Smart Fill V7: compare a few whole pictures first, then let the fill follow the chosen one.

plan() returns the key cards of the chosen picture, or [] to fall back to V6.5. It only uses the model and the lexicon.
Every limit (rating, bans, skips, exclusive slots, era, company) is the caller's own `valid` check, applied to each card before it can join.
"""
from __future__ import annotations

import math
import zlib
from collections import Counter
from dataclasses import dataclass, field, replace
from typing import Any, Callable

import numpy as np

import reroll_policy as rp

MAX_HAND = 60  # 再多，模型就看不完整手牌，比較沒有意義；沿用 V6.5
DIMS = ("place", "act", "pose", "view", "air", "prop")
SHORT_DIMS = ("place", "act", "outfit", "pose", "view", "air", "prop")
# 一眼看得出來的程度；背景色、髮飾不在裡面。
WEIGHT = {"place": 1.0, "act": 1.0, "outfit": 0.85, "pose": 0.5, "view": 0.6, "air": 0.6, "prop": 0.25}
P_MIN = {"safe": 0.035, "balanced": 0.022, "context": 0.014}
_NOT_A_VIEW = ("out of frame", "cropped", "fake", "focus", "mugshot", "viewfinder", "censoring", "crotch", " only")
_CLOSE = frozenset({"portrait", "close-up", "head only"})
_NUDE_TAGS = frozenset({"completely nude", "nude", "topless", "bottomless", "no clothes"})
_DULL = rp._LOW_INFORMATION | {"nature", "building", "lamp", "shade", "different shadow", "sky focus", "people", "crowd", "official alternate costume"}


# 看起來是同一種畫面的說法；記憶和候選比較都照「族」算。
FAMILY = {t: n for n, ts in {
    "side": "from side,profile,sideways,facing to the side,three quarter profile,three quarter view", "back": "from behind,facing away,over shoulder",
    "above": "from above,bird's eye view", "below": "from below,worm's eye view", "wide": "wide shot,very wide shot", "near": "close-up,portrait,head only",
    "plain": "upper body,cowboy shot,full body,straight-on,lower body", "pov": "pov,pov hands,pov across table,female pov,pov doorway",
    "night": "night,night sky,starry sky,starry sky background,moon,moonlight,crescent moon,milky way,black sky,city lights,star (sky),constellation",
    "dusk": "sunset,sunrise,dusk,dawn,twilight,evening,orange sky,red sky,gradient sky,purple sky,pink sky,morning", "wet": "rain,storm,overcast,grey sky,gray sky,dark clouds,cloudy sky",
    "snow": "snow,snowing", "stand": "standing,walking,walking away,standing split,legs apart", "sit": "sitting,seiza,wariza,indian style,yokozuwari,sitting on object,sitting on stairs,knees to chest,kneeling,squatting,on one knee,crossed ankles,butterfly sitting",
    "lie": "lying,on back,on side,on stomach,reclining,sleeping,fetal position,curled up", "leaf": "autumn leaves,maple leaf", "dark": "dark,darkness,dim lighting,dark room,candlelight,silhouette,backlighting,spotlight,screen light,stage lights,lantern,candle",
}.items() for t in ts.split(",")}
# 幾乎每張白天的圖都有，換了也看不出差別：可以補，但不拿來當構想的關鍵。
_PLAIN_AIR = frozenset("day,sky,blue sky,cloud,sunlight,shadow,clear sky,sun,ceiling light,lamppost,desk lamp,wall lamp,hanging light,light rays,dappled sunlight,sunbeam,tree shade,window light,lights,white sky,lamp".split(","))


# 連抽時一眼就覺得「又是這張」的畫面（2026-12-24 專案主：無限抽十張左右就有相似的）。
# 跟上面的 FAMILY 分開：這裡連道具、互動都算，記 30 批；同一批裡已經有這一族（或使用者自己放了）就不扣，畫面才湊得齊。
LOOK = {t: n for n, ts in {
    "bath": "bath,bathroom,bathtub,bathhouse,bathing,shared bathing,mixed-sex bathing,same-sex bathing,after bathing,bubble bath,onsen,showering,shower (place),shower head,holding shower head,naked towel,towel,holding towel,wet towel,towel on head,towel around neck,towel around waist,partially submerged,soap,soap bubbles,bath stool,tile wall,washing hair,steaming body",
    "bed": "bed,bedroom,on bed,bed sheet,bed frame,pillow,head on pillow,holding pillow,pillow hug,pillow grab,face in pillow,futon,canopy bed,bunk bed,blanket,under covers",
    "couch": "couch,on couch",
    "phone": "selfie,mirror selfie,taking picture,phone,cellphone,smartphone,iphone,holding phone,looking at phone,talking on phone,cellphone photo,fake phone screenshot,selfie stick,mirror,full-length mirror,looking at mirror,against mirror,hand mirror,reflection",
    "glass": "against glass,breasts on glass,hand on glass,belly on glass,against window",
    "sea": "beach,ocean,shore,pool,poolside,pool ladder,wading,wading pool,underwater,partially underwater shot,beach umbrella,beach towel,beach chair,innertube,beachball",
    "paizuri": "paizuri,paizuri under clothes,straddling paizuri,perpendicular paizuri,folding paizuri,handsfree paizuri,cooperative paizuri,assisted paizuri,nursing paizuri,implied paizuri,paizuri gesture,paizuri invitation,after paizuri,breasts squeezed together,cum on breasts",
    "ride": "cowgirl position,reverse cowgirl position,squatting cowgirl position,reverse squatting cowgirl position,girl on top,straddling,upright straddle,reverse upright straddle",
    "rear": "sex from behind,doggystyle,standing doggystyle,standing sex,prone bone,arm held back",
    "oral": "fellatio,oral,licking penis,deepthroat,irrumatio,implied fellatio,after fellatio,imminent fellatio,reverse fellatio",
    "grope": "groping,grabbing another's breast,guided breast grab,grabbing from behind,imminent grope,guiding hand,torso grab,disembodied hand",
    "solo": "masturbation,female masturbation,masturbation through clothes,clothed masturbation,implied masturbation,fingering,vibrator,dildo,egg vibrator",
    "lift": "clothes lift,shirt lift,skirt lift,dress lift,sweater lift,bra lift,lifting own clothes,clothes pull,shirt pull,pulling own clothes",
    "undress": "undressing,unzipping,open clothes,open shirt",
    "wedge": "between breasts,clothes between breasts,necktie between breasts,strap between breasts",
    "bunny": "playboy bunny,rabbit ears,fake animal ears,wrist cuffs,detached collar",
    "nun": "nun,nun headdress,habit,pelvic curtain", "mask": "mouth mask,surgical mask,mask",
    "gym": "gym,gym uniform,exercise,exercising,yoga pants,sports bra,stretching,yoga",
    "school": "classroom,school,school desk,chalkboard,school chair", "kitchen": "kitchen,cooking,stove,frying pan,ladle,cooking pot",
    "popsicle": "sexually suggestive,popsicle,holding popsicle,popsicle in mouth,banana,holding food,eating,food in mouth",
    "feet": "foot focus,feet,soles,toes,toenails,spread toes,toe ring,soaking feet",
    "smoke": "smoking,cigarette,holding cigarette,smoke",
}.items() for t in ts.split(",")}


def rating_key(rating: str, *, v8: bool = False) -> str:
    """跟 tag_completer 同一套歸類；V5（v8=False）維持 questionable 折回 sensitive，V6/V8（v8=True）獨立成 questionable。"""
    r = str(rating or "explicit").lower()
    if v8 and r in ("questionable", "nsfw"):
        return "questionable"
    return {"safe": "general", "sfw": "general", "questionable": "sensitive", "nsfw": "sensitive", "any": "free", "mixed": "free"}.get(r, r if r in ("general", "sensitive", "free") else "explicit")


@dataclass(frozen=True)
class Turn:
    """連抽避重，每個分級各一份。全是有限的加減分，不擋牌。"""
    strength: float  # 上一批剛出過的同一種畫面（LOOK）扣多少
    hold: float      # 大約隔幾批扣到一半
    soft: float      # 變淡的快慢，越大越緩
    frame: float     # 鏡頭、天色、躺姿重複扣多少
    flat: float      # 抽首張時，各種畫面之間機率差距縮小的次方，1 是照模型
    wide: float      # 構想候選的機率門檻倍率，小於 1 就多開幾張
    concept: float   # 選構想時，再扣幾成舊畫面的分數
    topic: float     # 首張偏向使用者主題的力道，只加不扣
    dark: float      # 暗房模型的首張再多加多少
    # 避開重複（V7.3，HandMemory）：只在有整手牌記憶時用，跟上面的畫面記憶各自獨立。
    share: float = 0.25  # 手上有幾成跟過去同一批相同以內都不扣
    hand: float = 1.0    # 超過以後，每多一張相同的扣多少；0 就是關
    top: float = 4.0     # 每張最多扣多少
    must: float = 0.4    # 題材幾乎必備的牌只扣這麼多成
    fit: float = 3.0     # 整批搭配（Profile.fit）的倍率：換上來的牌要跟手上的牌搭


@dataclass
class Config:
    concepts: int = 3
    keys: int = 2
    memory: bool = True  # D：跟最近 12 批比畫面
    anchor: float = 0.6  # 後面補牌有多聽構想的
    novelty: float = 1.6
    temp: float = 0.9
    support: float = 0.45  # 細節偏向「有了這個構想才變合理」的牌
    theme: float = 0.8  # 細節多顧一點主題
    need_p: float = 0.3  # 模型認為這個主題多半會有的東西（野餐籃、釣竿）
    need_rep: float = 0.0  # 它們重複出現是應該的
    need_few: float = 0.8  # 只補幾張時名額少，必備牌也別每批都佔滿
    few: int = 20
    mix: float = 0.3  # 各段的比例往真實作品靠
    # 補不到 few 張：只定一張關鍵牌，重複扣重一點，名額才夠變化。
    small: dict = field(default_factory=lambda: dict(keys=1, need_few=2.0, plain=0.15, spare=2.4))
    # AI 先只補 8 張以下（頁面固定要 12 個候選）：名額太少，不構思，只用補牌規則。
    tiny: dict = field(default_factory=lambda: dict(keys=0))
    fair: float = 1.0  # 重複扣分的下限倍率：最近出現得比真實作品少的牌（微笑、看向觀眾）少扣，1 表示不調整
    fair_p: float = 0.1  # 模型認為出現率至少這麼高的牌才適用
    stale: float = 1.2  # 整手牌的感覺跟最近幾批像的牌扣多少；用模型自己的牌向量比
    stale_fade: float = 0.85
    plain: float = 0.3  # 到處都有的表情、視線、衣服細節：不因為跟主題無關被扣，並補到該有的出現率
    away: float = 5.0  # 明顯離題的牌多扣多少
    # 引擎先：引擎給的牌已經在搭了，不再擋「離題」的牌，否則會拆散它們。
    engine_first: dict = field(default_factory=lambda: dict(theme=0.6, guard=0.0, mix=0.18, stale=0.3, plain=0.15, away=2.0))
    first: bool = True  # 第一次打開面板（還沒有種子）也用：同一手牌每次打開結果一樣
    calm: float = 0.6  # 第一批挑得保守一點
    # 連抽避重（V7.2）：有最近幾批的記錄才用。拿掉某個分級，它就回到逐張相同的 V7.1。
    turns: dict = field(default_factory=lambda: {
        "general": Turn(7.0, 13.0, 2.6, frame=0.9, flat=0.55, wide=0.75, concept=0.30, topic=0.35, dark=0.25, share=0.2),
        "sensitive": Turn(6.5, 13.0, 2.6, frame=0.6, flat=0.50, wide=0.65, concept=0.35, topic=0.30, dark=0.30, share=0.25),
        "questionable": Turn(6.7, 13.5, 2.6, frame=0.45, flat=0.55, wide=0.60, concept=0.37, topic=0.28, dark=0.32, share=0.28),
        "explicit": Turn(7.0, 14.0, 2.6, frame=0.25, flat=0.60, wide=0.55, concept=0.40, topic=0.25, dark=0.35, share=0.3),
        "free": Turn(6.5, 14.0, 2.6, frame=0.45, flat=0.55, wide=0.60, concept=0.35, topic=0.30, dark=0.35, share=0.3),
    })
    # 暗房連抽：換畫面時容易離題，貼題的不夠就加分（見 topic_goal）。by_level_dark 已經調過的情境照它的。
    turn_dark: dict = field(default_factory=lambda: {
        "general": dict(topic_goal=0.45, topic_push=0.6, topic_ramp=0.02),
        "sensitive": dict(topic_goal=0.45, topic_push=0.7, topic_ramp=0.02),
        "questionable": dict(topic_goal=0.40, topic_push=0.7, topic_ramp=0.02),
        "explicit": dict(topic_goal=0.35, topic_push=0.7, topic_ramp=0.02),
        "free": dict(topic_goal=0.5, topic_push=0.8, topic_ramp=0.02),
    })
    # 指定地點時，次要細節過度集中的扣分強度、預期出現率倍率。只動排序。
    detail_repeat: dict = field(default_factory=lambda: {
        ("sensitive", False): (7.0, 0.30),
        ("questionable", False): (6.0, 0.25),
        ("explicit", True): (5.0, 0.20),
        ("free", False): (4.0, 1.00),
    })
    engine: bool = True  # 引擎先：畫面由引擎決定，不構思，只把細節拉回使用者自選的主題
    guard: float = 1.5  # 跟主題沒什麼關係、模型也沒把握的動物、道具、奇幻特徵，少補
    legible: float = 1.0  # 主題是動作時，少用看不清楚在做什麼的鏡頭
    face: float = 1.4  # 其他有人物的圖也少用臉太小、看不到臉的鏡頭
    view_cost: float = 0.8  # 有人物時，一般正面是預設；換成側面、俯視、遠景要有足夠理由
    fill_view: float = 1.0  # 補細節時也一樣少用
    plain_view: float = 0.25  # 這麼多比例的構想不指定鏡頭，留給一般的正面構圖
    scene: float = 0.7  # 後面補的地點、鏡頭、光線、姿勢，最近用過也要扣
    spare: float = 1.8  # 非必要的牌重複時多扣

    # 哪些分級用 V7。拿掉某一個，它就回到逐張相同的 V6.5。
    ratings: tuple = ("general", "sensitive", "questionable", "explicit", "free")
    keep_main: float = 0.0  # 色情分級的主動作不算離題：0 照扣，1 完全不扣（也不因「整體感覺像」被扣）
    # 各分級跟全年齡不同的參數；沒列的沿用上面的值。
    by_rating: dict = field(default_factory=lambda: {"explicit": dict(keep_main=1.0), "free": dict(keep_main=1.0)})
    echo: float = 1.0   # 近三批重複扣分（Profile.recent）的倍率
    blend: float = 1.0  # 整批搭配（Profile.fit）的倍率
    rare: float = 1.0   # 冷門牌加分（_MODE_ALPHA）的倍率
    level_mix: float = 0.0  # 指定尺度時，各段往真實比例靠的力道
    # 指定尺度的整批補牌：不限的語境模式重複扣太重、又偏愛冷門牌，常一起出現的牌回不來。
    # 兩者都放輕，改聽整批搭配和各段比例；主題加重一點，免得換成到處都有的牌。
    by_level: dict = field(default_factory=lambda: {
        ("free", "context"): dict(echo=0.6, blend=1.35, rare=0.8, theme=0.95, level_mix=0.6, own_theme=0.35, balance=1.4, balance_scene=0.8),
        ("explicit", "safe"): dict(balance=1.3, balance_most=24),
    })
    # 暗房模型再蓋掉的值：指定的首張常跟主題無關，段落比例又把場景牌壓得比較重，切題補不回來，所以主題再加重。
    by_level_dark: dict = field(default_factory=lambda: {("free", "context"): dict(theme=1.2, topic_goal=0.6, topic_push=1.0, topic_ramp=0.03)})
    # 邊補邊看貼題的牌夠不夠：只跟使用者自己的牌比關聯，不含指定的首張。
    # 已補的牌裡，貼題的不到 topic_goal 這個比例，就照落後幾張給貼題的候選加分，跟上了就不加；不扣分。topic_push=0 就是關。
    topic_goal: float = 0.0
    topic_push: float = 0.0
    topic_ramp: float = 0.0  # 每多補一張，加分多幾成；張數多時越後面越容易離題
    # 指定尺度整批補牌（要求 12 張以上）的比例力道，取代 level_mix：指定的首張也算一張，各段該有幾張跟著目前手牌估。0 就是關。
    balance: float = 0.0
    balance_most: int = 60  # 要求的張數超過這個就不套用；網頁會多要 4 張備用。色情穩健 30 張以上量不到好處
    balance_live: float = 0.5  # 該有幾張：模型看手牌估的佔幾成，其餘用該分級的真實比例
    # 使用者自己放了場景牌：場景段該有幾張，有幾成聽模型看那些牌的估計；只會調高。0 就是關。
    balance_scene: float = 0.0
    balance_scene_max: float = 0.34  # 上面的估計最多算到這麼高
    # 指定尺度的第一張是模型挑的，會混進主題。跟使用者自己的牌有關的，另外加一點分；只加不扣，0 就是關。
    own_theme: float = 0.0
    # AI 先只取最前面幾張：每一張都往該分級真實作品的各段比例靠；近三批出過的再多扣。全年齡不用。
    lead_mix: dict = field(default_factory=lambda: {"explicit": 0.8})
    lead_blend: dict = field(default_factory=lambda: {"explicit": 1.6})  # 靠比例補進來的牌，也要跟已選的牌搭
    lead_repeat: dict = field(default_factory=lambda: {"sensitive": 0.8, "questionable": 0.8, "explicit": 0.8, "free": 1.0})
    lead_relief: float = 0.4  # 貼題的牌重複時，上面那項最多少扣幾成
    # 前兩張抽樣時，近三批出過的牌每出過一次，中選的權重乘一次（分級, 模式）：
    # keep 是一般的倍率；swap 是有一樣貼題的新牌可換時的倍率。候選照舊，權重不會變成 0。
    lead_open: dict = field(default_factory=lambda: {("explicit", "context"): dict(keep=0.6, swap=0.3)})
    lead_open_gap: float = 2.0  # 新牌的分數最多低多少，才算可以換

    def covers(self, rating: str, pool=(), *, v8: bool = False) -> bool:
        """分級開關只控制排序策略。保留 pool 參數以相容原有呼叫。"""
        return rating_key(rating, v8=v8) in self.ratings

    def turn_for(self, rating: str, history, *, v8: bool = False) -> "Turn | None":
        """這次補牌用哪一份連抽避重；沒有記錄、或這個分級沒開，就是 None（V7.1）。"""
        return self.turns.get(rating_key(rating, v8=v8)) if any(history or []) and self.covers(rating, v8=v8) else None

    def hand_turn_for(self, rating: str, hands, *, v8: bool = False) -> "Turn | None":
        """避開重複（V7.3）用哪一份；跟 turn_for 分開，畫面記憶是空的也照樣能用。沒有整手牌記憶、或這個分級沒開，就是 None。"""
        turn = self.turns.get(rating_key(rating, v8=v8)) if any(hands or []) and self.covers(rating, v8=v8) else None
        return turn if turn is not None and turn.hand > 0.0 else None

    def keep_scene(self, tags, by_tag, rating, mode, style, *, v8: bool = False):
        """明確指定場景的複合主題：優先保留 V7.1 的切題排序。"""
        cards = [by_tag[t] for t in tags if t in by_tag]
        if not any(card["group"] == "place" for card in cards):
            return False
        if any(card["group"] == "job" for card in cards):
            return True
        # 全年齡的場景探索只用於未指定的畫面。暗房有專門的語境設定時也沿用它。
        key = rating_key(rating, v8=v8)
        return key == "general" or (style == "darkroom" and (key, mode) in self.by_level_dark)

    def sized(self, limit: int, engine_first: bool, rating: str = "general", *, v8: bool = False, short_plan: bool = False) -> "Config":
        base = replace(self, **self.by_rating.get(rating_key(rating, v8=v8), {}))
        if short_plan and 4 <= limit <= 12:
            cfg = replace(base, **base.small)
        else:
            cfg = replace(base, **{**base.small, **(base.tiny if limit < 13 else {})}) if limit < base.few else base
        return replace(cfg, **self.engine_first) if engine_first else cfg


@dataclass
class Concept:
    lead: str
    idxs: list[int] = field(default_factory=list)
    tags: list[str] = field(default_factory=list)
    dims: dict[str, str] = field(default_factory=dict)
    state: Any = None
    theme: float = 0.0
    joint: float = 0.0
    fresh: float = 0.0
    score: float = 0.0
    out: str = ""
    skip: set = field(default_factory=set)
    rng: Any = None


def dim_of(tag: str, info: dict[str, Any], *, short_plan: bool = False, allow_sex_act: bool = False) -> str | None:
    if tag in _DULL and tag not in _BASIC_POSE:
        return None
    g, mx, sub = info["group"], info["mutex"], info["sub"]
    if g == "place":
        return "place"
    if mx == "activity" or (allow_sex_act and mx == "sex_act"):
        return "act"
    if short_plan and info["section"] == "clothing" and info["layer"] == "garment" and mx in rp._OUTFIT:
        return "outfit"
    if mx == "body_pose":
        return "pose"
    if g == "camera":
        return "view" if sub in ("cam_angle", "cam_frame") and not any(w in tag for w in _NOT_A_VIEW) else None
    if g in ("time", "weather", "light", "sky"):
        return None if tag in _PLAIN_AIR else "air"
    if info["section"] == "env" and g == "other" or sub == "pose_hold":
        return "prop"
    return None


def picture(tags, by_tag, *, short_plan: bool = False, allow_sex_act: bool = False) -> dict[str, set[str]]:
    out: dict[str, set[str]] = {}
    for t in tags:
        info = by_tag.get(t)
        d = dim_of(t, info, short_plan=short_plan, allow_sex_act=allow_sex_act) if info else None
        if d:
            out.setdefault(d, set()).add(t)
    return out


# 主題是動作時，這些鏡頭常看不出在做什麼。
_HARD_TO_READ = {"very wide shot": 1.0, "bird's eye view": 0.8, "facing away": 0.7, "from behind": 0.5, "wide shot": 0.25}


_BASIC_POSE = frozenset({"standing", "sitting", "lying", "kneeling"})
# 本身就是這張圖在做的事；再配另一個活動會變成兩個主題。
_POSE_IS_ACTION = frozenset({"dancing", "running", "jumping", "sleeping", "fighting stance", "kicking", "swinging"})


_SPECIAL_VIEW = frozenset(t for t, f in FAMILY.items() if f in ("side", "back", "above", "below", "wide", "pov")) | {"dutch angle", "from outside", "fisheye"}


# 423 萬張全年齡作品裡，有人物的圖各段標籤的平均比例。沒有人物時不套用。
REAL_MIX = {"env": 0.18, "pose": 0.17, "clothing": 0.39, "feature": 0.26}
# 其他分級（ratemix.py，抽樣 240 萬張，排除含禁用標籤的作品）。不限是全部分級照張數平均。
MIX_BY_RATING = {
    "general": REAL_MIX,
    "sensitive": {"env": 0.12, "pose": 0.17, "clothing": 0.35, "feature": 0.36},
    "questionable": {"env": 0.09, "pose": 0.20, "clothing": 0.30, "feature": 0.41},
    "explicit": {"env": 0.06, "pose": 0.28, "clothing": 0.21, "feature": 0.45},
    "free": {"env": 0.13, "pose": 0.18, "clothing": 0.33, "feature": 0.36},
}


def stable_seed(pool) -> int:
    """同一手牌永遠同一個種子，跟放牌順序無關。"""
    return zlib.crc32("\n".join(sorted(pool)).encode("utf-8")) or 1


import threading

_UNIT_LOCK = threading.Lock()
_UNIT: dict[int, tuple[object, np.ndarray]] = {}


def _unit_emb(emb: np.ndarray) -> np.ndarray:
    key = id(emb)
    with _UNIT_LOCK:
        hit = _UNIT.get(key)
        if hit is not None and hit[0] is emb:
            return hit[1]
    u = emb - emb.mean(0)
    unit = u / (np.linalg.norm(u, axis=1, keepdims=True) + 1e-9)
    with _UNIT_LOCK:
        if len(_UNIT) >= 4:
            _UNIT.clear()
        _UNIT[key] = (emb, unit)
    return unit


def look_back(cfg: Config, history, tags_list, emb, p_starters, p_empty, pins: list[int]):
    """最近幾批留下的兩件事：每張牌重複扣分的倍率、每張牌跟那幾手整體感覺有多像。"""
    n = len(tags_list)
    hands = [h for h in history[:12] if h]
    if not hands or cfg.fair >= 1.0 and cfg.stale <= 0.0:
        return np.ones(n, dtype=np.float32), None
    at = {t: i for i, t in enumerate(tags_list)}
    rows = [[at[t] for t in dict.fromkeys(h) if t in at] for h in hands]
    seen = np.zeros(n, dtype=np.float32)
    for r in rows[:6]:
        seen[r] += 1.0 / min(6, len(rows))
    ease = np.where(p_starters >= cfg.fair_p, np.clip(seen / np.maximum(p_starters, 1e-3), cfg.fair, 1.0), 1.0).astype(np.float32)
    if cfg.stale <= 0.0:
        return ease, None
    unit = _unit_emb(emb)
    rare = -np.log(np.asarray(p_empty) + 0.002)  # 到處都有的牌不代表一手牌的感覺
    base = unit[pins].sum(0) if pins else np.zeros(unit.shape[1], dtype=unit.dtype)
    base = base / (np.linalg.norm(base) + 1e-9)
    mood = np.zeros(unit.shape[1], dtype=np.float32); total = 0.0
    for age, r in enumerate(rows):
        r = [i for i in r if i not in pins]
        if not r:
            continue
        v = (unit[r] * rare[r, None]).sum(0)
        v = v - base * float(v @ base)
        w = cfg.stale_fade ** age
        mood += w * v / (np.linalg.norm(v) + 1e-9); total += w
    return ease, np.clip(unit @ (mood / max(total, 1e-9)), 0.0, None) * 5.0


def everyday(history, tags_list, by_tag, p_starters, p_empty):
    """微笑、看向觀眾、長袖這類到處都有的牌，以及它們最近比該有的少多少（0～1）。"""
    mask = np.asarray(p_empty) >= 0.15
    for i in np.flatnonzero(mask):
        info = by_tag.get(tags_list[i])
        mask[i] = bool(info) and (info["section"] == "pose" and info["group"] in ("face", "gaze") or info["section"] == "clothing")
    due = 0.5 * (np.asarray(p_starters) + np.asarray(p_empty))
    hands = [set(h) for h in history[:6] if h]
    lack = np.zeros(len(tags_list), dtype=np.float32)
    for i in np.flatnonzero(mask):
        seen = sum(tags_list[i] in h for h in hands) / len(hands) if hands else 0.0
        lack[i] = min(1.0, max(0.0, 1.0 - seen / float(due[i])))
    return mask, lack


def attention_mask(tags_list, by_tag):
    """會搶走焦點的牌：動物、道具、奇幻特徵。衣服、頭髮、表情、天氣不算。"""
    def grabs(t):
        i = by_tag.get(t)
        return bool(i) and (i["section"] == "env" and i["group"] == "other" or i["section"] == "feature" and (i["group"] == "race" or i["sub"] == "nonhuman") or i["group"] == "effect")
    return np.fromiter((grabs(t) for t in tags_list), dtype=np.bool_, count=len(tags_list))


def alike(a: str, b: str, by_tag) -> bool:
    ia, ib = by_tag[a], by_tag[b]
    fa = FAMILY.get(a)
    if fa or b in FAMILY:
        return a == b or fa == FAMILY.get(b)
    return a == b or a in ib["implies"] or b in ia["implies"] or a in ib["kin"] or b in ia["kin"] or bool(ia["words"] & ib["words"] - rp._GENERIC_WORDS)


def distance(p: dict[str, set[str]], q: dict[str, set[str]], dims, by_tag) -> float:
    d = 0.0
    for k in dims:
        a, b = p.get(k), q.get(k)
        if a and b:
            d += 0.0 if any(alike(x, y, by_tag) for x in a for y in b) else WEIGHT[k]
        elif a or b:
            d += 0.5 * WEIGHT[k]
    return d


def used_scenes(past, tags_list):
    """最近幾批畫面用過的牌（連同看起來一樣的說法）各扣多少，越近越多。"""
    at = {t: i for i, t in enumerate(tags_list)}
    kin: dict[str, list[str]] = {}
    for t, f in FAMILY.items():
        kin.setdefault(f, []).append(t)
    out = np.zeros(len(tags_list), dtype=np.float32)
    for age, pic in enumerate(past):
        hit = {u for d, ts in pic.items() if d != "prop" for t in ts for u in (kin[FAMILY[t]] if t in FAMILY else (t,))}
        for u in hit:
            if u in at:
                out[at[u]] += 0.9 * 0.8 ** age
    return np.minimum(out, 2.2)


SPAN = 30  # 連抽避重往回看幾批
_FRAMES = frozenset("side,back,above,below,wide,pov,night,dusk,wet,snow,leaf,dark,lie".split(","))  # 一般正面、站、坐不算重複


def overused(history, tags_list, by_tag, due):
    """最近 12 批實際出現的比例，比模型認為該有的（due）多出多少。人數牌不算。"""
    hands = [set(b) for b in history if b][:12]
    out = np.zeros(len(tags_list), dtype=np.float32)
    if not hands:
        return out
    n = Counter(t for h in hands for t in h)
    for i, t in enumerate(tags_list):
        if t in n and t in by_tag and not rp.is_headcount(t, by_tag[t]):
            out[i] = max(0.0, n[t] / len(hands) - max(0.15, 1.25 * float(due[i])))
    return out * min(1.0, len(hands) / 6)


def compose(*, turn: Turn, share: float, rng, own, pool, idxs, state, by_tag, tags_list, logits: Callable, valid: Callable, apply: Callable, p_pool, p_empty, history):
    """只給人物、長相、衣服的連抽：先決定這張要不要有地方、有事做，再挑兩張定構圖的牌。回傳 (牌的索引, 機率)；不適用就回空的。

    先抽「有沒有場景」再抽是哪一個：一個一個比，每個地點都不到 1%，永遠輪不到。最近場景出得少就多給，出得多就少給。"""
    past = [picture((t for t in b if t in by_tag), by_tag) for b in history if b][:12]
    theme = [t for t in own if t in by_tag and not rp.is_headcount(t, by_tag[t])]
    if not past or "no humans" in pool or any(by_tag[t]["section"] not in ("subject", "feature", "clothing") or by_tag[t]["group"] == "character" for t in theme):
        return []
    have = picture(pool, by_tag)
    if _CLOSE & pool or "place" in have or "act" in have:
        return []
    dressed = any(by_tag[t]["section"] == "clothing" for t in theme)  # 衣服會決定去哪裡（護士在醫院）；長相不會
    cost: dict[tuple[str, str], float] = {}  # 每一類各記各的：越近扣越多
    for age, pic in enumerate(past):
        for d, ts in pic.items():
            for f in {LOOK.get(t) or FAMILY.get(t, t) for t in ts}:
                cost[d, f] = cost.get((d, f), 0.0) + 2.4 * (1.0 - age / 14)

    # 地點與道具可以描述同一個畫面（床、枕頭）。看整批，別只看同一維度。
    recent = {}
    for age, batch in enumerate(history[:SPAN]):
        for tag in batch:
            if tag in LOOK:
                recent.setdefault(LOOK[tag], turn.strength * fade(age, turn))

    def pick(p, base, want, st, least, top):
        lift = np.log((p + 0.0005) / (base + 0.0005))
        s = 0.6 * np.log(p + 1e-5) + 0.6 * np.clip(lift, -1.5, 2.0)
        rows = []
        for i in np.flatnonzero(p >= least):
            t = tags_list[i]
            d = dim_of(t, by_tag[t]) if t in by_tag else None
            if d not in want:
                continue
            seen = min(5.0, cost.get((d, LOOK.get(t) or FAMILY.get(t, t)), 0.0))
            if d == "place" and lift[i] >= 1.5:
                seen *= 0.4
            seen = max(seen, recent.get(LOOK.get(t), 0.0))
            rows.append((float(s[i]) + (min(0.0, float(lift[i])) if dressed else 0.0) - seen, int(i)))
        rows.sort(reverse=True)
        out = []
        for sc, i in rows:
            nxt = valid(i, st)
            if nxt is not None:
                out.append((sc, i, nxt))
                if len(out) >= top:
                    break
        if not out:
            return None
        w = np.exp((np.array([r[0] for r in out]) - out[0][0]) / 0.8)
        return out[int(rng.choice(len(out), p=w / w.sum()))]

    shown = sum(bool(q.get("place") or q.get("act")) for q in past) / len(past)
    scene = rng.random() < min(0.95, max(0.05, share + 2.0 * (share - shown)))
    free = {d for d in ("pose", "view") if d not in have}
    first = pick(p_pool, p_empty, {"place", "act"} if scene else free, state, 0.0004 if scene else 0.004, 24)
    if first is None:
        return []
    keys = [(first[1], float(p_pool[first[1]]))]
    state = apply(state, first[2])
    p = logits([[*idxs, first[1]]])[0]
    left = free | ({"place", "act", "air"} if scene else set())
    second = pick(p, p_pool, left - set(picture(state["pool"], by_tag)), state, 0.01, 10)
    if second is not None:
        keys.append((second[1], float(p[second[1]])))
    return keys


def fade(age: int, turn: Turn) -> float:
    """隔了 age 批還扣幾成：前十批幾乎不減，之後平滑變淡，到第 30 批接近 0。"""
    def s(a):
        return 1.0 / (1.0 + math.exp((a - turn.hold) / turn.soft))
    return s(age) / s(0)


def deal(picks, memory, rng, turn: Turn, pool=(), avoid=(), lift=None):
    """從 picks [(機率, info, tag)] 抽這一張的主題。memory 是 LookMemory(tags 照 picks 的順序)。
    先把同一種畫面收成一疊再抽，舊的疊只是權重變小，不會抽不到。"""
    p = np.array([x[0] for x in picks], dtype=np.float64)
    r = p / max(float(p.max()), 1e-12)
    cost = memory.penalty(pool).astype(np.float64)
    lift = np.zeros(len(picks)) if lift is None else np.asarray(lift, dtype=np.float64)
    groups: dict[int, list[int]] = {}
    for k, n in enumerate(memory.of):
        groups.setdefault(int(n) or -1 - k, []).append(k)
    piles = list(groups.values())
    lead = [max(ks, key=lambda k: r[k]) for ks in piles]
    best = r[lead]
    wear = np.array([cost[ks].min() for ks in piles])
    # 沒出過又說得通的疊越少，冷門的就開得越寬。
    fresh = float((np.minimum(1.0, best / 0.03) * np.exp(-wear)).sum())
    low = 0.012 + 0.018 * min(1.0, fresh / 3.0)
    w = best ** turn.flat * (best / (best + low)) ** 2 * np.exp(lift[lead] - wear)
    ks = piles[int(rng.choice(len(piles), p=w / w.sum()))]
    w = np.array([p[k] * (0.15 if picks[k][2] in avoid else 1.0) for k in ks]) * np.exp(lift[ks] - cost[ks])
    return picks[ks[int(rng.choice(len(ks), p=w / w.sum()))]]


class LookMemory:
    """最近 30 批出過哪些畫面。penalty(pool) 給每張牌的扣分：越近越多，手上已經有的那一族不扣。
    every=True：沒歸族的牌也照字面記（挑「這張的尺度牌」用，整張圖都跟著它）。"""

    def __init__(self, history, tags_list, by_tag, turn: Turn, every=False):
        self.by_tag, self.every = by_tag, every
        hands = [set(b) for b in history if b][:SPAN]
        self.rows = [
            self._row(hands, tags_list, turn, self.name, turn.strength, by_tag, "look_every" if every else "look"),
            self._row(hands, tags_list, turn, self.frame, turn.frame, None, "look_frame"),
        ]
        self.of = self.rows[0][0]
        self.any = any(bool(cost.any()) for _of, _names, cost, _name in self.rows)

    @staticmethod
    def _row(hands, tags_list, turn, name, weight, by_tag=None, kind=""):
        def build():
            names: dict[str, int] = {}
            of = np.zeros(len(tags_list), dtype=np.int32)  # 0：不記
            for i, t in enumerate(tags_list):
                n = name(t)
                if n:
                    of[i] = names.setdefault(n, len(names) + 1)
            of.setflags(write=False)
            return of, names
        of, names = _tag_index(tags_list, by_tag, kind, build) if kind else build()
        cost = np.zeros(len(names) + 1, dtype=np.float32)
        for age in reversed(range(len(hands))):  # 出過好幾次的，照最近那次算
            for n in {name(t) for t in hands[age]}:
                if n in names:
                    cost[names[n]] = weight * fade(age, turn)
        return of, names, cost, name

    def name(self, t):
        if t in LOOK:
            return LOOK[t]
        info = self.by_tag.get(t)
        # 沒列到的地點、活動、主動作：照字面記。
        return "=" + t if info and t not in _DULL and (self.every or info["group"] == "place" or info["mutex"] in ("activity", "sex_act")) else None

    def frame(self, t):
        f = FAMILY.get(t)
        return f if f in _FRAMES else None

    def penalty(self, pool):
        out = np.zeros(len(self.of), dtype=np.float32)
        for of, names, cost, name in self.rows:
            cost = cost.copy()
            for t in pool:
                n = name(t)
                if n in names:
                    cost[names[n]] = 0.0
            out += cost[of]
        return out


HAND_SPAN = 100  # 避開重複往回看幾批整手牌
HAND_SIZE = 50   # 每批最多看幾張


class HandMemory:
    """最近 100 批整手牌（V7.3）。手上這一套越像其中哪一批，那一批的其他牌就扣越多；相同的比例不高就不扣。
    同時像好幾批時取扣最重的，不累加。只扣分，不擋牌。
    given：使用者自己的牌（和附帶的），不算也不扣；人數牌也是。at：牌名 → 模型索引。"""

    def __init__(self, history, at, size, by_tag, given, turn: Turn):
        self.size, self.turn, self.by_tag, self.given = size, turn, by_tag, frozenset(given)
        self._ok: dict[str, bool] = {}
        self.rows = []
        for b in history[:HAND_SPAN]:
            hand = frozenset(t for t in b[:HAND_SIZE] if self.counts(t))
            ids = np.fromiter(sorted({at[t] for t in hand if t in at}), dtype=np.int64)
            if ids.size:
                self.rows.append((hand, ids))
        self.any = bool(self.rows)

    def counts(self, t) -> bool:
        ok = self._ok.get(t)
        if ok is None:
            info = self.by_tag.get(t)
            ok = self._ok[t] = bool(info) and t not in self.given and not rp.is_headcount(t, info)
        return ok

    def penalty(self, pool):
        out = np.zeros(self.size, dtype=np.float32)
        mine = {t for t in pool if self.counts(t)}
        if not mine:
            return out
        free = self.turn.share * len(mine)
        for hand, ids in self.rows:
            over = min(self.turn.top, len(hand & mine) - free)
            if over > 0.0:
                out[ids] = np.maximum(out[ids], self.turn.hand * over)
        return out


class SkeletonPairMemory:
    """V8.5 長期核心骨架搭配記憶（60 手）：補齊 LookMemory 在 17～52 輪快速衰減後的空窗。
    只在這一手已經選了某個骨架元素（地點／主服裝／主動作／畫面族）時，輕度壓低過去常跟它配成同一套的另一個骨架元素；
    單獨同件衣服換新場景不扣分。不碰髮色、瞳色、人數、角色或使用者釘選（given）。"""

    PAIR_SPAN = 60

    def __init__(
        self,
        history,
        at: dict[str, int],
        size: int,
        by_tag: dict[str, dict[str, Any]],
        given,
        *,
        decay: float = 0.985,
        pair_weight: float = 0.55,
        cap: float = 1.2,
    ):
        self.size = size
        self.by_tag = by_tag
        self.given = frozenset(given)
        self.pair_weight = pair_weight
        self.cap = cap
        self.pairs: dict[tuple[str, str], dict[tuple[str, str], float]] = {}
        seen_keys: set[tuple[str, str]] = set()
        for age, batch in enumerate(history[: self.PAIR_SPAN]):
            keys = self._hand_keys(batch)
            if len(keys) < 2:
                continue
            w = decay ** age
            for i in range(len(keys)):
                ka = keys[i]
                for j in range(i + 1, len(keys)):
                    kb = keys[j]
                    if ka == kb or (ka[0] == kb[0] and ka[0] == "fam"):
                        continue
                    self.pairs.setdefault(ka, {})[kb] = self.pairs.get(ka, {}).get(kb, 0.0) + w
                    self.pairs.setdefault(kb, {})[ka] = self.pairs.get(kb, {}).get(ka, 0.0) + w
                    seen_keys.add(ka)
                    seen_keys.add(kb)
        self.key_ids: dict[tuple[str, str], np.ndarray] = {}
        if seen_keys:
            buckets: dict[tuple[str, str], list[int]] = {k: [] for k in seen_keys}
            for t, idx in at.items():
                if t in self.given:
                    continue
                info = by_tag.get(t)
                if not info:
                    continue
                k = self._key_of(t, info)
                if k in buckets:
                    buckets[k].append(idx)
            for k, idxs in buckets.items():
                if idxs:
                    self.key_ids[k] = np.asarray(sorted(idxs), dtype=np.int64)
        self.any = bool(self.pairs and self.key_ids)
        self._zero = np.zeros(self.size, dtype=np.float32)
        self._zero.setflags(write=False)
        self._cache_keys: tuple[tuple[str, str], ...] | None = None
        self._cache_out: np.ndarray | None = None

    @staticmethod
    def _key_of(tag: str, info: dict[str, Any]) -> tuple[str, str] | None:
        lk = LOOK.get(tag)
        if lk:
            return ("look", lk)
        sec, grp, mx = info["section"], info["group"], info["mutex"]
        if sec == "env" and grp == "place":
            return ("place", tag)
        if sec == "clothing" and info["layer"] == "garment" and mx in rp._OUTFIT:
            return ("outfit", tag)
        if sec == "pose" and mx in ("activity", "sex_act"):
            return ("act", tag)
        if sec == "pose":
            fm = FAMILY.get(tag)
            if fm:
                return ("fam", fm)
        return None

    def _hand_keys(self, tags) -> list[tuple[str, str]]:
        primary: list[tuple[str, str]] = []
        secondary: list[tuple[str, str]] = []
        seen: set[tuple[str, str]] = set()
        seq = tags[:HAND_SIZE] if isinstance(tags, (list, tuple)) else tags
        for t in seq:
            if t in self.given:
                continue
            info = self.by_tag.get(t)
            if not info or rp.is_headcount(t, info):
                continue
            k = self._key_of(t, info)
            if k is None or k in seen:
                continue
            seen.add(k)
            (secondary if k[0] == "fam" else primary).append(k)
        return (primary + secondary)[:4]

    def penalty(self, pool) -> np.ndarray:
        if not self.any:
            return self._zero
        active = self._hand_keys(pool)
        if not active:
            return self._zero
        cache_k = tuple(sorted(active))
        if cache_k == self._cache_keys and self._cache_out is not None:
            return self._cache_out
        out = np.zeros(self.size, dtype=np.float32)
        active_set = set(active)
        for ka in active:
            mates = self.pairs.get(ka)
            if not mates:
                continue
            for kb, weight in mates.items():
                if kb in active_set:
                    continue
                ids = self.key_ids.get(kb)
                if ids is None:
                    continue
                pen = min(self.cap, self.pair_weight * weight)
                if pen > 0.0:
                    out[ids] = np.maximum(out[ids], pen)
        out.setflags(write=False)
        self._cache_keys = cache_k
        self._cache_out = out
        return out


def _tag_index(tags_list, by_tag, kind: str, build: Callable):
    """跟整份牌名表（和詞庫）綁在一起、每次補牌都一樣的索引（V8 S1-D）。
    只認 tag_completer 傳來的同一個 tuple（不會被改）；牌名表或詞庫換了一份就重算，其他型別照舊每次現算。"""
    if not isinstance(tags_list, tuple):
        return build()
    key = (kind, id(tags_list), id(by_tag))
    hit = _TAG_INDEX.get(key)
    if hit is not None and hit[0] is tags_list and hit[1] is by_tag:
        return hit[2]
    if len(_TAG_INDEX) > 32:
        _TAG_INDEX.clear()
    out = build()
    _TAG_INDEX[key] = (tags_list, by_tag, out)
    return out


_TAG_INDEX: dict[tuple, tuple] = {}


def hard_views(tags_list, weight, cost=0.0):
    def build():
        hard = np.fromiter((_HARD_TO_READ.get(t, 0.0) for t in tags_list), dtype=np.float64, count=len(tags_list))
        special = np.fromiter((t in _SPECIAL_VIEW for t in tags_list), dtype=np.bool_, count=len(tags_list))
        hard.setflags(write=False)
        special.setflags(write=False)
        return hard, special
    hard, special = _tag_index(tags_list, None, "views", build)
    # 跟逐張算 weight * 難讀 + (cost 或 0) 一樣：先用 float64 算完再轉 float32。
    return (weight * hard + np.where(special, cost, 0.0)).astype(np.float32)


def theme_is_look(pins, by_tag) -> bool:
    theme = [t for t in pins if t in by_tag and not rp.is_headcount(t, by_tag[t])]
    return bool(theme) and all(by_tag[t]["section"] in ("subject", "feature", "clothing") for t in theme)


def open_dims(pool: set[str], pins: list[str], by_tag, *, short_plan: bool = False, allow_sex_act: bool = False) -> list[str]:
    """使用者（或引擎）還沒決定、可以探索的部分。"""
    have = picture(pool, by_tag, short_plan=short_plan, allow_sex_act=allow_sex_act)
    theme = [t for t in pins if t in by_tag and not rp.is_headcount(t, by_tag[t])]
    dim_list = SHORT_DIMS if short_plan else DIMS
    dims = [d for d in dim_list if d == "prop" or d not in have]
    # 只指定人物、長相、衣服：他們就是主體，不要替使用者加一個搶戲的活動（短手且允許性愛主動作時保留 act）。
    if theme and all(by_tag[t]["section"] in ("subject", "feature", "clothing") for t in theme) and not allow_sex_act:
        dims = [d for d in dims if d != "act"]
    if _CLOSE & pool:  # 臉部特寫看不到這些
        dims = [d for d in dims if d not in ("act", "pose", "place", "outfit")]
    if "no humans" in pool:
        dims = [d for d in dims if d not in ("act", "pose", "outfit")]
    if _NUDE_TAGS & pool:
        dims = [d for d in dims if d != "outfit"]
    if _POSE_IS_ACTION & pool:
        dims = [d for d in dims if d != "act"]
    if any(by_tag[t]["group"] == "character" for t in pool if t in by_tag):  # 指定了角色：要看得到是誰，鏡頭不替使用者決定
        dims = [d for d in dims if d != "view"]
    if "act" in have:  # 動作已定，再指定姿勢常互相打架，讓模型自己補
        dims = [d for d in dims if d != "act"]
    return dims


def plan(*, cfg: Config, seed: int, mode: str, limit: int, pool: set[str], pins: list[str], idxs: list[int], state, by_tag, tags_list,
         logits: Callable, valid: Callable, apply: Callable, score: Callable, p_pool, p_empty, history: list[list[str]],
         log: dict | None = None, worn=None, wide: float = 1.0, worn_weight: float = 0.0,
         short_plan: bool = False, allow_sex_act: bool = False) -> tuple[list[tuple[int, float]], Any]:
    past = [picture((t for t in b if t in by_tag), by_tag, short_plan=short_plan, allow_sex_act=allow_sex_act) for b in history[:12]]
    people = "no humans" not in pool
    acting = any(by_tag[t]["mutex"] == "activity" for t in pool if t in by_tag)
    # 沒有構思空間時，細節照樣避開最近用過的場景。
    spent = used_scenes(past, tags_list) + (hard_views(tags_list, cfg.legible if acting else cfg.face, cfg.view_cost) * cfg.fill_view if people else 0.0)
    dims = open_dims(pool, pins, by_tag, short_plan=short_plan, allow_sex_act=allow_sex_act)
    main = [d for d in dims if d != "prop"]
    if cfg.keys <= 0:
        return [], spent
    if len(idxs) + cfg.keys > MAX_HAND:
        return [], None
    if not main or limit < 3:
        return [], spent
    n_keys = min(cfg.keys, max(1, limit // 3), len(main) + 1)
    lift = np.log((p_pool + 0.015) / (p_empty + 0.015))
    pmin = P_MIN.get(mode, 0.022)
    # 只指定人物外貌時，模型對背景本來就沒把握；門檻照降，不然永遠是素色背景。
    floor_p = pmin * wide * (0.45 if theme_is_look(pins, by_tag) else 1.0)
    seen: dict[str, list[tuple[int, str]]] = {}
    for age, pic in enumerate(past):
        for d, ts in pic.items():
            seen.setdefault(d, []).extend((age, t) for t in ts)
    pen_cache: dict[int, float] = {}

    def staleness(i, t, d):
        """最近幾批用過同一種畫面，越近扣越多。"""
        if i not in pen_cache:
            pen_cache[i] = min(2.2, sum(0.9 * 0.8 ** age for age, u in seen.get(d, ()) if alike(t, u, by_tag)))
        return pen_cache[i]

    dim_cache: dict[int, str | None] = {}

    def rows(p, st, want, base_p=None, k=220):
        """可用的牌，分好類；分數＝模型分數＋跟主題的關聯－最近出現過。"""
        s = score(p) + 0.45 * np.clip(lift, -1.5, 2.5)
        if base_p is not None:
            s = s + 0.55 * np.clip(np.log((p + 0.01) / (base_p + 0.01)), -1.5, 1.5)
        s = np.where((p >= floor_p) & (lift > -0.35), s, -1e9)
        out: dict[str, list] = {}
        for i in np.argsort(-s)[:k]:
            if s[i] <= -1e8:
                break
            i = int(i)
            if i not in dim_cache:
                t = tags_list[i]
                dim_cache[i] = dim_of(t, by_tag[t], short_plan=short_plan, allow_sex_act=allow_sex_act) if t in by_tag else None
            d = dim_cache[i]
            if d not in want or len(out.get(d, ())) >= 10:
                continue
            row = valid(i, st)
            if row is None:
                continue
            t = tags_list[i]
            if d == "prop" and (lift[i] < 1.0 or p[i] < 0.05):
                continue  # 道具要跟主題真的有關
            if d == "view" and people:
                s_i = float(s[i]) - (cfg.legible if acting else cfg.face) * _HARD_TO_READ.get(t, 0.0) - (cfg.view_cost if t in _SPECIAL_VIEW else 0.0)
            else:
                s_i = float(s[i])
            out.setdefault(d, []).append((s_i - staleness(i, t, d) * (1.0 if cfg.memory else 0.5) + 0.5 * WEIGHT[d], i, t, row))
        for v in out.values():
            v.sort(key=lambda r: -r[0])
        return out

    def draw(rng, cands, temp):
        sc = np.array([c[0] for c in cands]); w = np.exp((sc - sc.max()) / temp); return cands[int(rng.choice(len(cands), p=w / w.sum()))]

    first = rows(p_pool, state, set(main))
    if not first:
        return [], spent
    # 每個構想從不同的地方出發：先換類別，類別不夠再換牌。
    order = sorted(first, key=lambda d: -(first[d][0][0] + WEIGHT[d]))
    concepts: list[Concept] = []
    used: list[str] = []
    for c in range(cfg.concepts):
        rng = np.random.default_rng([seed, 7, c])
        d = order[c % len(order)] if cfg.concepts > 1 else order[int(rng.integers(len(order)))]
        cands = [r for r in first[d] if not any(alike(r[2], u, by_tag) for u in used)]
        if not cands:
            continue
        _s, i, t, row = draw(rng, cands[:8], cfg.temp)
        used.append(t)
        con = Concept(lead=t, idxs=[i], tags=[t], dims={d: t}); con.state = apply(state, row); con.rng = rng
        con.skip = {"view"} if people and d != "view" and rng.random() < cfg.plain_view else set()
        concepts.append(con)
    for step in range(1, n_keys):
        live = [c for c in concepts if len(c.idxs) == step]
        if not live:
            break
        P = logits([idxs + c.idxs for c in live])
        for c, p in zip(live, P):
            want = {d for d in dims if d not in c.skip and d not in c.dims and d not in picture(c.state["pool"], by_tag, short_plan=short_plan, allow_sex_act=allow_sex_act) or d == "prop" and d not in c.dims}
            got = rows(p, c.state, want, base_p=p_pool)
            flat = sorted((r for v in got.values() for r in v[:4]), key=lambda r: -r[0])[:8]
            if not flat:
                continue
            _s, i, t, row = draw(c.rng, flat, cfg.temp * 0.6)
            c.idxs.append(i); c.tags.append(t); c.dims[dim_cache[i]] = t; c.state = apply(c.state, row)
    # 整套比較：每張關鍵牌在「其他關鍵牌都在」的時候，模型還支不支持它。
    # 單 key 構想拿掉自己就是原起手 idxs，直接重用 p_pool 省去重複前向（V8.5）。
    seqs, where = [], []
    loo: dict[tuple[int, int], float] = {}
    for ci, c in enumerate(concepts):
        if len(c.idxs) == 1:
            loo[ci, 0] = float(p_pool[c.idxs[0]])
        else:
            for k in range(len(c.idxs)):
                seqs.append(idxs + c.idxs[:k] + c.idxs[k + 1:]); where.append((ci, k))
    for n in {len(s) for s in seqs}:
        sel = [j for j, s in enumerate(seqs) if len(s) == n]
        for j, p in zip(sel, logits([seqs[j] for j in sel])):
            ci, k = where[j]; loo[ci, k] = float(p[concepts[ci].idxs[k]])
    free = [d for d in dims if d != "prop"]
    for ci, c in enumerate(concepts):
        ps = [loo[ci, k] for k in range(len(c.idxs))]
        c.theme = float(np.mean([np.clip(lift[i], -1.5, 2.0) for i in c.idxs]))
        c.joint = float(min(math.log((a + 0.004) / (float(p_pool[i]) + 0.004)) for a, i in zip(ps, c.idxs)))
        pic = picture(c.state["pool"], by_tag, short_plan=short_plan, allow_sex_act=allow_sex_act)
        c.fresh = min((distance(pic, q, free, by_tag) + 0.05 * age for age, q in enumerate(past)), default=1.5)
        c.score = 0.5 * c.theme + 0.6 * min(c.joint, 0.6) + 0.12 * float(np.mean([math.log(a + 0.004) for a in ps])) + 0.12 * len(c.idxs)
        if cfg.memory:
            c.score += cfg.novelty * min(c.fresh, 1.5)
        if worn is not None:  # 某一類只剩舊畫面時，讓別類的構想勝出
            c.score -= worn_weight * max(float(worn[i]) for i in c.idxs)
        if c.joint < -1.1:
            c.out = "關鍵牌互相不支持"
    ok = [c for c in concepts if not c.out]
    if ok:
        best_theme = max(c.theme for c in ok)
        for c in ok:
            if c.theme < best_theme - 1.0:
                c.out = "離主題比其他構想遠"
        ok = [c for c in ok if not c.out]
    win = max(ok, key=lambda c: c.score) if ok else None
    if log is not None:
        log.update(open=dims, chosen=win.tags if win else None, concepts=[dict(keys=c.tags, theme=round(c.theme, 2), joint=round(c.joint, 2), fresh=round(c.fresh, 2), score=round(c.score, 2), out=c.out or ("選中" if c is win else "分數較低")) for c in concepts])
    return ([(i, float(p_pool[i])) for i in win.idxs] if win else []), spent


# 第五版只改排名，不改候選牌的資格。各分級與補牌模式可獨立調整。
@dataclass(frozen=True)
class Profile:
    focus: float     # 與起手人物、道具不合的焦點
    recent: float    # 近三批的牌
    fit: float       # 整批搭配對候選的支持
    conflict: float  # 起手線索對候選的反證
    main: float      # 主動作
    review: bool     # 補牌途中再看一次各張牌的支持度
    common: float = 1.0  # 到處都有的牌（微笑、長袖、長髮）少扣多少：0 照扣，1 不扣


PROFILES = {
    "general": {
        "safe": Profile(3.1, 1.85, .35, 1.50, 0, True),
        "balanced": Profile(2.8, .95, .30, .80, 0, False),
        "context": Profile(3.6, 1.55, .45, 1.75, 0, True),
    },
    "sensitive": {
        "safe": Profile(2.7, 1.25, .33, 1.42, 0, True),
        "balanced": Profile(3.0, 1.20, .38, 1.56, 0, True),
        "context": Profile(3.3, 1.16, .41, 1.70, 0, True),
    },
    "questionable": {
        "safe": Profile(2.6, 1.22, .32, 1.38, 0, True),
        "balanced": Profile(2.9, 1.16, .37, 1.50, 0, True),
        "context": Profile(3.2, 1.10, .40, 1.64, 0, True),
    },
    "explicit": {
        "safe": Profile(2.4, 1.20, .30, 1.30, 1.45, True),
        "balanced": Profile(2.7, 1.12, .35, 1.42, 1.36, True),
        "context": Profile(3.0, 1.00, .38, 1.56, 1.25, True),
    },
    "free": {
        "safe": Profile(2.6, 1.32, .32, 1.40, 1.0, True),
        "balanced": Profile(2.9, 1.22, .36, 1.52, 1.0, True),
        "context": Profile(3.2, 1.12, .40, 1.65, 1.0, True),
    },
}


def _ranking_index(tags, meta) -> dict[str, Any]:
    """Ranking 用的逐牌索引：牌名 → 位置、主動作、會被焦點規則扣分的牌（male focus、topic_focus、cast_mix、pairing／relation）。"""
    acts = np.fromiter((meta.get(t, {}).get("mutex") == "sex_act" for t in tags), dtype=np.bool_, count=len(tags))
    acts.setflags(write=False)
    pos: dict[str, list[int]] = {}
    focus: list[int] = []
    for i, t in enumerate(tags):
        pos.setdefault(t, []).append(i)
        info = meta.get(t)
        if info and (t == "male focus" or info["mutex"] == "topic_focus" or info["sub"] == "cast_mix" and "other" in t
                     or info["sub"] in ("pairing", "relation")):
            focus.append(i)
    return {"acts": acts, "act_idx": np.flatnonzero(acts).tolist(), "pos": pos, "focus": focus}


class Ranking:
    """只加減有限分數。所有狀態只存在這一次補牌，沒有全域換批記憶。"""

    def __init__(self, cfg, rating, mode, heat, size, engine, tags, meta, pool, prior, theme, history, evidence, common=None, *, v8: bool = False):
        key = rating_key(rating, v8=v8)
        profile = PROFILES[key][mode]
        # 短補牌改用較溫和的排序。語境模式 10 張在重扣時容易偏離主題。
        if key == "general" and mode == "context" and not engine and size < cfg.few:
            profile = Profile(3.2, .85, .33, .90, 0, False)
        recent = profile.recent * cfg.echo
        self.fit = profile.fit * cfg.blend
        self.conflict = profile.conflict
        self.review = profile.review
        if engine:
            recent *= .85
            self.fit *= .75
            self.conflict *= .75
        elif size < cfg.few:
            recent *= 1.30
            self.fit *= .65
        self.prior = prior
        self.tension = 0.
        self.bias = np.zeros(len(tags), dtype=np.float32)
        # 取最強反證時，本來就常見的牌幾乎一定會遇到一張不支持它的牌，所以按常見程度少扣。
        self.ease = np.ones(len(tags), dtype=np.float32)
        lack = None
        if common is not None:
            _mask, lack, base = common
            ok = np.where(_mask, np.clip(4.0 * lack, 0., 1.), 1.)  # 表情、視線、衣服：最近補得不夠才放寬，補夠了照扣
            self.ease -= profile.common * np.clip((np.asarray(base) - .03) / .12, 0., 1.) * ok
        index = _tag_index(tags, meta, "ranking", lambda: _ranking_index(tags, meta))
        acts = index["acts"]
        wanted = heat == "sex" or heat == "mixed" and key == "explicit"
        self.quiet = acts if key in ("explicit", "free") and heat not in ("sex", "mixed") else None
        if profile.main and wanted:
            self.ease[acts] = 0.
        if evidence is not None:
            self.bias -= self.ease * self.conflict * np.clip(-evidence - .60, 0.0, 1.8)

        # 越靠近上一批，重複的代價越高。必備道具少扣，人數牌不扣。
        decay = (1., .74, .52) if self.review else (1., .50, .28)
        seen = {}
        for age, batch in enumerate(history[:3]):
            for t in batch[:50]:
                seen.setdefault(t, decay[age])
        men = any(meta.get(t, {}).get("group") == "count_m" for t in pool)
        mixed = men and any(meta.get(t, {}).get("group") == "count_f" for t in pool)
        people = "no humans" not in pool
        # 下面逐張的計算只會動到三種牌：近三批出過的、（要加主動作分時）主動作、焦點類。其餘每張都是 continue，
        # 只走這幾張，每張的算法照舊（V8 S1-D：以前每次補牌掃一萬多張）。
        visit = {i for t in seen for i in index["pos"].get(t, ())}
        visit.update(index["focus"])
        if profile.main and wanted:
            visit.update(index["act_idx"])
        for i in sorted(visit):
            t = tags[i]
            info = meta.get(t)
            if not info:
                continue
            if t in seen and not rp.is_headcount(t, info):
                essential = prior[i] >= cfg.need_p and theme[i] >= 1.2
                back = self.ease[i] if not acts[i] else 1.
                if lack is not None and lack[i] > 0:
                    back *= 1. - lack[i]  # 最近出現得比該有的少，就讓它回來
                self.bias[i] -= back * recent * seen[t] * ((.45 if self.review else .30) if essential else 1.)
            if profile.main and wanted and acts[i]:
                sex_weight = 0.6 if self.review else 1.20
                self.bias[i] += profile.main * (sex_weight if heat == "sex" else 1.)
            if t == "male focus":
                cost = 1.40 if not men or mixed else .45
            elif info["mutex"] == "topic_focus":
                cost = .06 if t.removesuffix(" focus") in pool else 1.15 if people else .30
            elif info["sub"] == "cast_mix" and "other" in t:
                cost = .12 if any("other" in p for p in pool) else 1.
            elif info["sub"] in ("pairing", "relation") and "solo" in pool:
                cost = .95
            else:
                continue
            self.bias[i] -= profile.focus * cost / (1. + max(0., float(theme[i]) - .80))

    def observe(self, predictions, baseline):
        """每個檢查點只看剛選的牌。取最強反證，上限固定，不累加。"""
        surprise = np.log((baseline + .004) / (predictions.min(axis=0) + .004))
        self.tension = np.maximum(self.tension, np.clip(surprise - .75, 0., 1.6))

    def adjust(self, scores, probs, step):
        scores += self.bias - self.conflict * self.ease * self.tension
        if step > 1:
            fit = self.fit * np.clip(np.log((probs + .012) / (self.prior + .012)), -1.8, 1.)
            if self.quiet is not None:  # 沒選主動作時，不因整批搭配而額外加分
                fit = np.where(self.quiet, np.minimum(fit, 0.), fit)
            scores += fit

