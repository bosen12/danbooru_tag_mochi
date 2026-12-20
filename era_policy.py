"""Shared historical-era policy for Mochi tag completion and model training.

Separates four concepts that were previously coupled to lexicon `era`:
  1. Era compatibility (still owned by web/lexicon.json `era`)
  2. Training era evidence (HISTORICAL_STRONG_ANCHORS / HISTORICAL_SUPPORT_FAMILIES /
     COSTUME_CONTAMINATION_TAGS) — high-precision positive allowlists so generic tailoring
     tags (pelvic curtain, side slit, frills, lace, hood, pillar) and costume motifs
     (jiangshi + qingdai guanmao) never pollute historical era labels during training.
  3. Inference era preference (ERA_PREFERRED_CLOTHING) — curated authentic garments
     boosted in historical eras without artificially boosting motif costumes.
  4. Conditional motif intent (CONDITIONAL_MOTIFS) — opt-in supernatural/costume motifs
     that are only suggested in a historical era when the user's original pool expresses
     intent (e.g. jiangshi / ofuda / zombie / halloween).
"""
from __future__ import annotations

ERAS = (
    "mixed",
    "modern",
    "ancient_china",
    "ancient_greece",
    "medieval",
    "edo",
    "victorian",
)
ERA_TO_ID = {e: i for i, e in enumerate(ERAS)}
HISTORICAL_ERAS = frozenset(ERAS[2:])

# 1. Strong historical training evidence: 1 hit (with no conflicting era or costume
#    contamination) is sufficient to label an image with that historical era.
HISTORICAL_STRONG_ANCHORS: dict[str, frozenset[str]] = {
    "ancient_china": frozenset({
        "hanfu",
        "white hanfu",
        "ruqun",
        "qixiong ruqun",
        "chinese armor",
    }),
    "ancient_greece": frozenset({
        "ancient greek clothes",
        "greco-roman architecture",
        "greco-roman clothes",
        "roman clothes",
        "chiton",
        "peplos",
        "himation",
        "toga",
        "gladiator",
    }),
    "medieval": frozenset({
        "medieval",
        "knight",
        "viking",
        "gambeson",
    }),
    "edo": frozenset({
        "samurai",
        "oiran",
        "shinsengumi",
        "kariginu",
        "kataginu",
        "uchikake",
    }),
    "victorian": frozenset({
        "victorian",
        "hoop skirt",
        "petticoat",
        "tailcoat",
        "bonnet",
        "white bonnet",
        "top hat",
        "carriage",
        "ballroom",
        "frilled shawl",
    }),
}

# 2. Supporting historical training evidence grouped into distinct semantic families.
#    Requires >= 2 distinct families (e.g., kimono + tatami, or plate armor + castle)
#    so redundant variants like kimono + white kimono count as only 1 family.
HISTORICAL_SUPPORT_FAMILIES: dict[str, dict[str, frozenset[str]]] = {
    "ancient_china": {
        "cn_clothes": frozenset({"chinese clothes", "changpao", "dudou"}),
        "cn_instrument": frozenset({"guqin", "erhu"}),
        "cn_headwear": frozenset({"phoenix crown", "xiao guan (headdress)"}),
        "cn_prop": frozenset({"incense burner"}),
    },
    "ancient_greece": {
        "gr_prop": frozenset({"amphora", "lyre"}),
        "gr_crown": frozenset({"laurel crown"}),
        "gr_arch": frozenset({"column"}),
    },
    "medieval": {
        "med_armor": frozenset({
            "plate armor", "chainmail", "leather armor", "cuirass",
            "armored boots", "gauntlets", "pauldrons", "greaves", "vambraces", "faulds",
        }),
        "med_garment": frozenset({"tabard", "blue tabard", "red tabard", "purple tabard", "tunic", "blue tunic", "green tunic", "white tunic"}),
        "med_arch": frozenset({"gothic architecture", "castle"}),
    },
    "edo": {
        "edo_kimono": frozenset({
            "kimono", "japanese clothes", "yukata", "furisode", "open kimono",
            "white kimono", "blue kimono", "purple kimono", "black kimono", "red kimono",
            "pink kimono", "green kimono", "yellow kimono", "orange kimono", "brown kimono",
            "grey kimono", "aqua kimono", "print kimono", "floral print kimono",
            "short kimono", "sleeveless kimono", "short yukata", "layered kimono",
            "kimono lift", "kimono pull",
        }),
        "edo_hakama": frozenset({
            "hakama", "red hakama", "black hakama", "blue hakama",
            "green hakama", "pink hakama", "purple hakama", "white hakama",
            "brown hakama", "grey hakama", "hakama pants",
        }),
        "edo_outer": frozenset({"haori", "obi", "obiage", "obidome", "kanzashi", "tsumami kanzashi"}),
        "edo_feet": frozenset({"geta", "zouri", "tabi", "okobo"}),
        "edo_arch": frozenset({"tatami", "fusuma", "shouji", "torii", "multiple torii", "veranda", "stone lantern", "noren", "rock garden"}),
        "edo_job": frozenset({"ninja", "onmyouji"}),
    },
    "victorian": {
        "vic_suit": frozenset({
            "waistcoat", "ascot", "white ascot", "black ascot", "red ascot",
            "blue ascot", "yellow ascot", "green ascot", "brown ascot", "grey ascot",
            "orange ascot", "pink ascot", "purple ascot", "frilled ascot",
        }),
        "vic_corset": frozenset({
            "corset", "black corset", "white corset", "brown corset",
            "red corset", "blue corset", "purple corset",
        }),
        "vic_head": frozenset({"mini top hat"}),
        "vic_scene": frozenset({"mansion"}),
        "vic_prop": frozenset({
            "pocket watch", "holding pocket watch", "cane", "holding cane",
            "smoking pipe", "holding smoking pipe",
        }),
    },
}

# Explicit costume/supernatural motifs that should NOT push an image into an ordinary
# historical era during training unless backed by an independent strong anchor.
COSTUME_CONTAMINATION_TAGS: dict[str, frozenset[str]] = {
    "ancient_china": frozenset({"jiangshi", "jiangshi costume", "qingdai guanmao"}),
}

# 3. Curated authentic garments that receive the historical-era clothing logit boost
#    at inference time (never boosts motif costumes like jiangshi costume / qingdai guanmao
#    or generic tailoring like pelvic curtain / side slit).
ERA_PREFERRED_CLOTHING: dict[str, frozenset[str]] = {
    "ancient_china": frozenset({
        "hanfu",
        "white hanfu",
        "ruqun",
        "qixiong ruqun",
        "chinese clothes",
        "chinese armor",
        "changpao",
        "dudou",
    }),
    "ancient_greece": frozenset({
        "ancient greek clothes",
        "greco-roman clothes",
        "roman clothes",
        "chiton",
        "peplos",
        "himation",
        "toga",
    }),
    "medieval": frozenset({
        "plate armor",
        "chainmail",
        "tabard",
        "gambeson",
        "leather armor",
        "cuirass",
    }),
    "edo": frozenset({
        "kimono",
        "yukata",
        "hakama",
        "furisode",
        "uchikake",
        "japanese clothes",
        "haori",
    }),
    "victorian": frozenset({
        "hoop skirt",
        "petticoat",
        "tailcoat",
        "waistcoat",
        "bonnet",
    }),
}

# 4. Intent-aware conditional motif gates: suppressed in the scoped era unless the
#    user's original input pool contains at least one intent trigger tag.
JIANGSHI_OUTPUTS = frozenset({
    "jiangshi",
    "jiangshi costume",
    "qingdai guanmao",
})

JIANGSHI_INTENT = JIANGSHI_OUTPUTS | frozenset({
    "zombie",
    "undead",
    "ofuda",
    "ofuda on head",
    "ofuda on clothes",
    "ofuda between fingers",
    "halloween",
})

CONDITIONAL_MOTIFS: dict[str, tuple[tuple[frozenset[str], frozenset[str]], ...]] = {
    "ancient_china": (
        (JIANGSHI_OUTPUTS, JIANGSHI_INTENT),
    ),
}


def suppressed_motif_tags(era: str, original_pool: set[str]) -> frozenset[str]:
    """Return normalized tags to suppress for `era` given the user's original pool."""
    rules = CONDITIONAL_MOTIFS.get(era)
    if not rules:
        return frozenset()
    blocked: set[str] = set()
    for outputs, intent in rules:
        if not (original_pool & intent):
            blocked.update(outputs)
    return frozenset(blocked)


# 5. Historical archetype buckets for v4.5 capped inverse-sqrt archetype balancing
#    within each historical era (prevents hanfu / bonnet / miko+hakama collapse).
#    Ordered from rarer/more-specific archetypes to common default archetypes;
#    first matching bucket wins when labeling an image's primary archetype.
HISTORICAL_ARCHETYPES: dict[str, tuple[tuple[str, frozenset[str]], ...]] = {
    "ancient_china": (
        ("cn_armor", frozenset({"chinese armor"})),
        ("cn_ruqun", frozenset({"ruqun", "qixiong ruqun"})),
        ("cn_hanfu", frozenset({"hanfu", "white hanfu"})),
        ("cn_other", frozenset({"chinese clothes", "changpao", "dudou", "guqin", "erhu", "phoenix crown", "xiao guan (headdress)"})),
    ),
    "ancient_greece": (
        ("gr_gladiator", frozenset({"gladiator"})),
        ("gr_arch", frozenset({"greco-roman architecture", "column"})),
        ("gr_drape", frozenset({"toga", "chiton", "peplos", "himation"})),
        ("gr_clothes", frozenset({"ancient greek clothes", "greco-roman clothes", "roman clothes"})),
    ),
    "medieval": (
        ("med_viking", frozenset({"viking"})),
        ("med_garment", frozenset({"gambeson", "tabard", "blue tabard", "red tabard", "purple tabard", "tunic"})),
        ("med_scene", frozenset({"medieval", "gothic architecture", "castle"})),
        ("med_knight", frozenset({"knight", "plate armor", "chainmail", "cuirass"})),
    ),
    "edo": (
        ("edo_court", frozenset({"samurai", "oiran", "shinsengumi", "kariginu", "kataginu", "uchikake", "ninja", "onmyouji"})),
        ("edo_hakama", frozenset({"hakama", "red hakama", "black hakama", "blue hakama", "green hakama", "pink hakama", "purple hakama", "white hakama", "brown hakama", "grey hakama", "hakama pants"})),
        ("edo_kimono", frozenset({"kimono", "yukata", "furisode", "japanese clothes"})),
    ),
    "victorian": (
        ("vic_scene", frozenset({"victorian", "carriage", "ballroom", "mansion"})),
        ("vic_skirt", frozenset({"hoop skirt", "petticoat", "frilled shawl"})),
        ("vic_suit", frozenset({"tailcoat", "top hat", "waistcoat", "ascot", "white ascot", "black ascot", "red ascot"})),
        ("vic_corset", frozenset({"corset", "black corset", "white corset", "brown corset", "red corset", "blue corset", "purple corset"})),
        ("vic_bonnet", frozenset({"bonnet", "white bonnet"})),
    ),
}

