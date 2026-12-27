/**
 * 補牌解析的起手牌選擇器：從真的牌庫挑幾張、選分級／尺度／模式／種子，按下去交給外面推演。
 * 獨立頁用，不載 app.js、cards.js（會一起帶進整套介面、翻譯和動畫）；牌庫、搜尋、卡面跟墨池同一份。
 *
 *   mountHand(root, async ({ tags, seed, rating, heat, mode, exclude, series }) => { ... }) → { open(), close() }
 *
 * 三個入口共用同一組設定：「查機率」（#rp-odds-run）多帶 odds: true，補很多手由 replay-odds.js 管。
 * 「單手解析」照舊送；「連抽對照」（#rp-compare）多帶 series: true，兩邊的歷史由外面記。
 * 「不限制」跟墨池一樣疊在分級上：先選的那一級（pickedRating）照樣告訴模型，摘要寫成「不限制（色情）」。
 * rating／heat／mode 就是 /api/complete 收的值。分級降下來時，超過的牌留在手上但不送出，調回去就恢復。
 */
import { isCard, cardSuit, ratingTier, artFile, artSources, groupSeal, CARD_SUIT_INFO, CARD_SUITS } from "./card-art.js";
import { miniSet, bindArt, artFallback } from "./card-images.js";
import { searchCards, indexSearchNames } from "./card-search.js";
import { groupChips } from "./sub-groups.js";
import { ratingBlocked } from "./rules/rating.js";
import { calm, rise, leave, swap, count as roll, flip, ripple, fly, drop, EASE, DUR } from "./replay-motion.js";
import { groups as GROUP_EN } from "./locales/groups.js";
import { avoidRepeats, onAvoidChange } from "./hand-memory.js";

const SAMPLE = ["1girl", "rain", "night"];
const DEFAULTS = { rating: "general", heat: "tease", mode: "balanced" };
const SEED_MAX = 2147483647;
function randomSeed(previous = 0) {
  const n = 1 + Math.floor(Math.random() * (previous > 0 ? SEED_MAX - 1 : SEED_MAX));
  return previous > 0 && n >= previous ? n + 1 : n;
}
const PAGE = 48;

// 每一級點得到的尺度，跟 engine.js 的 aiHeatOf 一致：全年齡只送 tease；敏感沒有性愛的牌。
const HEATS_OF = {
  general: ["tease"],
  sensitive: ["tease", "flash", "mixed"],
  explicit: ["tease", "flash", "sex", "mixed"],
  free: ["tease", "flash", "sex", "mixed"],
};

const TEXT = {
  zh: {
    title: "起手牌",
    count: (n) => `${n} 張`,
    open: "展開選牌",
    close: "收起",
    sample: "雨夜範例",
    clear: "清空",
    empty: "還沒有牌，從下面的牌庫點一張。",
    emptyShut: "還沒有牌，展開選牌挑一張。",
    remove: (n) => `拿掉「${n}」`,
    handList: "手上的牌",
    rating: "分級",
    heat: "尺度",
    mode: "模式",
    ratings: { general: "全年齡", sensitive: "敏感", explicit: "色情", free: "不限制" },
    heats: { tease: "誘惑", flash: "走光", sex: "性愛", mixed: "混合" },
    modes: { safe: "穩健", balanced: "平衡", context: "語境" },
    modeTips: { safe: "補最穩、百搭的基本牌", balanced: "基本牌與情境細節各半", context: "專補這組牌專屬的細節" },
    heatOff: "這個分級沒有這種牌",
    suits: "花色",
    all: "全部",
    search: "找牌：中文或英文",
    group: "小分類",
    gender: "性別",
    genders: { "": "全部", female: "女", male: "男" },
    moreSubs: "更多小分類",
    lessSubs: "收起小分類",
    ungroup: (n) => `取消「${n}」，看全部`,
    grid: "牌庫",
    loading: "正在攤開牌庫…",
    loadFail: "讀不到牌庫。",
    retry: "再試一次",
    none: "這裡沒有牌。",
    noHit: (q) => `找不到「${q}」。`,
    any: (terms) => `沒有一張同時有「${terms.join("」「")}」，分別找到這些`,
    guess: (q) => `找不到「${q}」，你是不是要找這幾張？`,
    near: (q, near) => `找不到「${q}」，照「${near}」找到這些`,
    seed: "種子",
    dice: "換一顆種子",
    settings: "設定",
    guide: "怎麼開始",
    steps: [
      ["挑起手牌", "從牌庫點幾張，再點一次就拿掉。"],
      ["定條件", "分級、尺度、模式、種子，兩邊都用同一組。"],
      ["選看法"],
    ],
    compareHow: "「避開重複」關著、開著同種子連抽，各自只記得自己抽過的牌。",
    runHow: "只補一手，一步步看每張牌怎麼選出來。",
    compare: "連抽對照",
    compareSub: "避開重複 關／開",
    odds: "查機率",
    oddsHow: "補幾百次，看想要的牌多常抽到、接下來 20 次抽不抽得到。",
    oddsSub: "多常抽到它",
    run: "單手解析",
    runSub: "一步步看",
    running: "推演中…",
    needCard: "先挑至少一張牌",
    from: "照墨池現在的設定",
    fromOff: "不照墨池的設定",
    fromCount: (n) => `補 ${n} 張`,
    fromSpare: (n) => `解析會多算 ${n} 張：墨池也會先多抽幾張備用，有的牌跟規則衝突就換下一張。`,
    fromEngine: "引擎先：底牌每次重抽，這裡用池中的牌起手",
    fromSkip: (n) => `${n} 張不抽`,
    fromSkipTip: "廢字簍和補牌跳過清單裡的牌",
    fromSection: { env: "只補場景", clothing: "只補服裝", pose: "只補姿勢", feature: "只補長相" },
    fromSectionTip: "查機率、連抽對照照這個花色跑。單手解析只能拆「全部」花色的補法，會改用全部花色。",
    fromEra: { modern: "現代", ancient_china: "古中國", ancient_greece: "古希臘", medieval: "中世紀", edo: "江戶", victorian: "維多利亞" },
    fromMix: "時代混合",
    fromTop: "最高品質",
    fromDark: "暗房風格",
    fromAlone: "不補附帶的牌",
    past: "避開重複從哪裡算起",
    pastOn: (n) => `照我最近抽的 ${n} 手`,
    pastOnTip: "跟在墨池按下去的下一手一樣，會避開你最近抽過的牌。三種看法都照這個。",
    pastOff: "從頭開始",
    pastOffTip: "當作什麼都還沒抽過。",
    over: (n) => `${n} 張超過這個分級，這次不送出`,
    fail: "沒有跑成功，再按一次試試。",
  },
  en: {
    title: "Opening hand",
    count: (n) => `${n} ${n === 1 ? "card" : "cards"}`,
    open: "Choose cards",
    close: "Collapse",
    sample: "Rainy night",
    clear: "Clear",
    empty: "No cards yet. Pick one from the library below.",
    emptyShut: "No cards yet. Open the library to pick one.",
    remove: (n) => `Remove “${n}”`,
    handList: "Cards in hand",
    rating: "Rating",
    heat: "Content level",
    mode: "Mode",
    ratings: { general: "General", sensitive: "Sensitive", explicit: "Explicit", free: "No limit" },
    heats: { tease: "Suggestive", flash: "Exposure", sex: "Sexual", mixed: "Mixed" },
    modes: { safe: "Classic", balanced: "Balanced", context: "Context" },
    modeTips: { safe: "Dependable basics that go with anything", balanced: "Half basics, half scene details", context: "Details specific to this hand" },
    heatOff: "This rating has no such cards",
    suits: "Suits",
    all: "All",
    search: "Search cards, English or Chinese",
    group: "Subcategories",
    gender: "Gender",
    genders: { "": "All", female: "Female", male: "Male" },
    from: "Using your Mochi settings",
    fromOff: "Stop using Mochi settings",
    fromCount: (n) => `Fill ${n}`,
    fromSpare: (n) => `The analysis draws ${n} extra: Mochi also draws a few spares, and moves on to the next one when a card breaks a rule.`,
    fromEngine: "Engine first: the base hand changes every draw, so this starts from your pool",
    fromSkip: (n) => `${n} cards left out`,
    fromSkipTip: "Cards in your discard basket and the Smart Fill skip list",
    fromSection: { env: "Scene only", clothing: "Clothing only", pose: "Pose only", feature: "Looks only" },
    fromSectionTip: "Draw odds and Compare draws follow this category. Single hand can only take apart fills from all categories, so it uses All.",
    fromEra: { modern: "Modern", ancient_china: "Ancient China", ancient_greece: "Ancient Greece", medieval: "Medieval", edo: "Edo", victorian: "Victorian" },
    fromMix: "Mixed eras",
    fromTop: "Top quality",
    fromDark: "Darkroom style",
    fromAlone: "No companion cards",
    past: "Where Avoid repeats starts from",
    pastOn: (n) => `From my last ${n} ${n === 1 ? "hand" : "hands"}`,
    pastOnTip: "Same as your next draw in Mochi: it avoids the cards you drew recently. All three views follow this.",
    pastOff: "Start fresh",
    pastOffTip: "As if you had not drawn anything yet.",
    moreSubs: "More subcategories",
    lessSubs: "Fewer subcategories",
    ungroup: (n) => `Clear “${n}” and show all`,
    grid: "Card library",
    loading: "Laying out the library…",
    loadFail: "Could not load the library.",
    retry: "Try again",
    none: "No cards here.",
    noHit: (q) => `Nothing found for “${q}”.`,
    any: (terms) => `No single card matches ${terms.map((x) => `“${x}”`).join(" and ")}; showing each separately`,
    guess: (q) => `Nothing found for “${q}”. Did you mean one of these?`,
    near: (q, near) => `Nothing found for “${q}”; showing matches for “${near}”`,
    seed: "Seed",
    dice: "Roll a new seed",
    settings: "Settings",
    guide: "How to start",
    steps: [
      ["Pick your cards", "Tap cards in the library. Tap again to remove."],
      ["Set the rules", "Rating, content level, mode and seed are the same for both sides."],
      ["Choose a view"],
    ],
    compareHow: "Keep drawing from the same seed with Avoid repeats off and on. Each side remembers only its own cards.",
    runHow: "One hand, step by step, to see how each card was chosen.",
    compare: "Compare draws",
    compareSub: "Avoid repeats off / on",
    odds: "Draw odds",
    oddsHow: "Fill the hand hundreds of times: how often a card turns up, and whether you get it in your next 20 draws.",
    oddsSub: "How often it appears",
    run: "Single hand",
    runSub: "Step by step",
    running: "Working…",
    needCard: "Pick at least one card first",
    over: (n) => `${n} ${n === 1 ? "card is" : "cards are"} above this rating and won’t be sent`,
    fail: "That didn’t work. Try again.",
  },
};
// 跟 locales/en.js 同一套叫法（人數、角色、長相、服裝、姿勢、場景、風格），尺度的 heats 也是。
const SUIT_EN = { cast: "Cast", chara: "Characters", look: "Appearance", wear: "Clothing", pose: "Pose", scene: "Scene", style: "Style" };
const SUIT_GLYPH_EN = { cast: "C", chara: "R", look: "A", wear: "W", pose: "P", scene: "S", style: "F" };

let mounted = 0;

function h(tag, attrs, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...kids.filter((x) => x != null));
  return node;
}

/** 上一次還沒滑完就又重排：先收掉舊的滑動，新位置才量得準。飛行中「先藏起來」的透明度不動。 */
const halt = (nodes) => {
  for (const node of nodes) for (const a of node.getAnimations?.() || []) if (!(a instanceof CSSAnimation) && !(a instanceof CSSTransition) && a.effect?.getKeyframes().some((k) => "translate" in k)) a.cancel();
};
/** 高度長到新的樣子（三排 ↔ 全部、作品收合）。收成三排時 max-height 也要一起放開，不然一開始就被切短。 */
function stretch(node, before) {
  const after = node.offsetHeight;
  if (calm() || !before || Math.abs(before - after) < 2) return;
  const at = (v) => ({ height: `${v}px`, maxHeight: `${v}px`, overflow: "hidden" });
  node.animate([at(before), at(after)], { duration: DUR.medium, easing: EASE.out });
}
const preload = (name) => document.querySelector(`link[rel="preload"][href^="${name}"]`)?.href || name;

async function loadLibrary(en) {
  const [data, manifest] = await Promise.all([
    fetch(preload("lexicon.json")).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }),
    // 沒有卡面清單照樣能挑：牌面改用字。
    fetch(preload("cards/manifest.json")).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
  ]);
  const banned = new Set((data.characterBan || []).map((x) => String(x).toLowerCase()));
  const cards = [];
  for (const item of data.tags) {
    if (!isCard(item) || banned.has(item.tag.toLowerCase())) continue;
    const group = item.sub || item.group;
    const groupZh = data.groupZh?.[group] || group;
    const groupEn = GROUP_EN[group] || data.groupEn?.[group] || String(group).replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    const zh = item.zh || item.tag;
    // zh、tag、suit、groupZh、item 是 card-search.js 要讀的欄位。
    cards.push({ tag: item.tag, zh, name: en ? item.tag : zh, suit: cardSuit(item), group, groupZh, seal: en ? null : groupSeal(item), groupName: en ? groupEn : groupZh, tier: ratingTier(item, ratingBlocked), item });
  }
  // 花色 → 細分類（subOrder），跟墨池字盒同一個順序。
  const sub = new Map();
  for (const [section, ids] of Object.entries(data.subOrder || {})) for (const id of ids) sub.set(`${section}:${id}`, sub.size);
  const rank = new Map(cards.map((c) => [c, CARD_SUITS.indexOf(c.suit) * 100000 + (sub.get(`${c.item.section}:${c.group}`) ?? 99999)]));
  cards.sort((a, b) => rank.get(a) - rank.get(b));
  indexSearchNames(cards);
  return { cards, byTag: new Map(cards.map((c) => [c.tag, c])), manifest: manifest || {}, entries: data.tags };
}

/** from：從墨池按「補牌解析」帶過來的池中牌和設定（app.js 的 replayHandoff）；牌庫讀好就直接跑單手解析。 */
export function mountHand(root, onRun, from = null) {
  const en = (document.documentElement.lang || "").toLowerCase().startsWith("en");
  const T = en ? TEXT.en : TEXT.zh;
  const uid = `rh${++mounted}`;
  const state = { ...DEFAULTS, picked: DEFAULTS.rating, seed: randomSeed(), hand: [...SAMPLE], suit: "scene", group: "", gender: "", q: "", open: true, busy: false, kind: "hand", guide: false, sheet: false, error: "" };
  if (from) Object.assign(state, { hand: [...from.tags], rating: from.rating, picked: from.picked, heat: HEATS_OF[from.rating].includes(from.heat) ? from.heat : "tease", mode: from.mode, seed: from.seed });
  let lib = null;
  let shown = [];
  let drawn = 0;
  const cells = new Map(); // 牌格裡畫出來的牌：tag → 按鈕
  const chips = new Map(); // 手上的牌：tag → 按鈕
  const old = new Map(); // 上一次畫的牌：重新篩選時還在的直接拿來用，圖不會閃

  const suitName = (s) => (en ? SUIT_EN[s] : CARD_SUIT_INFO[s].zh);
  const suitGlyph = (s) => (en ? SUIT_GLYPH_EN[s] : CARD_SUIT_INFO[s].glyph);
  const allowed = (card) => !ratingBlocked(card.item, state.rating === "free" ? "explicit" : state.rating);
  // 牌庫還沒讀到時照名字送（一開始那三張本來就在詞庫裡）。
  const sendable = () => state.hand.filter((tag) => !lib || (lib.byTag.has(tag) && allowed(lib.byTag.get(tag))));

  /* ---------- 骨架 ---------- */

  const count = h("span", { class: "rh-count" });
  const summary = h("span", { class: "rh-summary" });
  const toggle = h("button", { class: "rh-btn rh-toggle", type: "button", "aria-controls": `${uid}-drawer`, onclick: () => setOpen(!state.open) });
  const way = (kind, name, text) => h("p", { class: "rh-way", "data-way": kind }, h("b", {}, name), h("span", {}, text));
  // 只有手機看得到這顆：說明先收著，牌庫才會在第一屏。
  const help = h("button", { class: "rh-btn rh-help", type: "button", title: T.guide, "aria-label": T.guide, "aria-controls": `${uid}-guide`, onclick: () => ((state.guide = !state.guide), paint()) }, "?");
  const guide = h(
    "div",
    { class: "rh-guide", id: `${uid}-guide` },
    h("div", { class: "rh-guide-in" }, h("ol", { "aria-label": T.guide }, ...T.steps.map(([name, text]) => h("li", {}, h("h3", {}, name), ...(text ? [h("p", {}, text)] : [way("series", T.compare, T.compareHow), way("odds", T.odds, T.oddsHow), way("hand", T.run, T.runHow)])))))
  );

  const chipBox = h("div", { class: "rh-chips", role: "group", "aria-label": T.handList });
  const emptyLine = h("p", { class: "rh-empty" });
  const sampleBtn = h("button", { class: "rh-btn", type: "button", onclick: () => setHand([...SAMPLE]) }, T.sample);
  const clearBtn = h("button", { class: "rh-btn", type: "button", onclick: () => setHand([]) }, T.clear);
  // 飛行中的牌和沉下去的牌都畫在這層，不佔位置、點不到。
  const air = h("div", { class: "rh-air", "aria-hidden": "true" });
  const tray = h("div", { class: "rh-tray" }, h("div", { class: "rh-chipwrap" }, chipBox, emptyLine), h("div", { class: "rh-tools" }, sampleBtn, clearBtn));

  // 從墨池帶過來的設定：這一頁調得到的（分級、尺度、模式、種子）直接填好，其他的寫在這一條。
  const fromBox = h("div", { class: "rh-from", role: "group", "aria-label": T.from, hidden: true });
  let pastOn = true; // 帶過來的「最近抽過什麼」用不用
  /** 帶過來的有幾手：整手牌記憶跟著「避開重複」的開關，開關關著時只剩這次打開墨池之後抽的。 */
  const pastSize = () => (from ? Math.max(avoidRepeats() ? from.memory.hands.length : 0, from.memory.scenes.length) : 0);
  const pastBtns = [true, false].map((on) => h("button", { type: "button", title: on ? T.pastOnTip : T.pastOffTip, onclick: () => setPast(on) }));
  const pastBox = h("div", { class: "rh-past", role: "group", "aria-label": T.past }, ...pastBtns);
  function setPast(on) {
    pastOn = on;
    paintPast();
  }
  function paintPast() {
    const n = pastSize();
    pastBox.hidden = !n;
    pastBtns.forEach((btn, i) => {
      btn.textContent = i ? T.pastOff : T.pastOn(n);
      btn.setAttribute("aria-pressed", String(pastOn === !i));
    });
  }
  onAvoidChange(paintPast);
  function paintFrom() {
    fromBox.hidden = !from;
    if (!from) return;
    const { fill } = from;
    const tag = (text, tip) => h("li", { title: tip }, text);
    fromBox.replaceChildren(
      h("strong", {}, T.from),
      h("ul", {}, ...[
        tag(T.fromCount(from.count), T.fromSpare(fill.limit - from.count)),
        fill.section !== "all" && tag(T.fromSection[fill.section], T.fromSectionTip),
        fill.eraMix ? tag(T.fromMix) : T.fromEra[fill.era] && tag(T.fromEra[fill.era]),
        fill.style === "darkroom" && tag(T.fromDark),
        fill.quality === "top" && tag(T.fromTop),
        !fill.companions && tag(T.fromAlone),
        from.left > 0 && tag(T.fromSkip(from.left), T.fromSkipTip),
        from.order === "engine" && tag(T.fromEngine),
      ].filter(Boolean)),
      pastBox,
      h("button", { class: "rh-from-x", type: "button", title: T.fromOff, "aria-label": T.fromOff, onclick: dropFrom }, "×")
    );
    paintPast();
  }
  function dropFrom() {
    from = null;
    history.replaceState(history.state, "", location.pathname);
    toggle.focus();
    leave(fromBox, { y: -8, done: paintFrom });
  }

  /** 把亮底／底線放到 node 底下。第一次、或版面變動時不演。 */
  function putUnder(mark, node, still = false) {
    still ||= !mark.dataset.on;
    if (still) mark.style.transition = "none";
    mark.style.width = `${node.offsetWidth}px`;
    mark.style.translate = `${node.offsetLeft}px 0`;
    mark.dataset.on = "1";
    if (still) {
      void mark.offsetWidth;
      mark.style.transition = "";
    }
  }
  const seg = (key, label, options, tips = {}) => {
    const inputs = new Map();
    const box = h("fieldset", { class: "rh-seg" }, h("legend", {}, label));
    const row = h("div", { class: "rh-seg-row" });
    for (const [value, text] of Object.entries(options)) {
      const input = h("input", { type: "radio", name: `${uid}-${key}`, value, onchange: () => pickOption(key, value) });
      inputs.set(value, input);
      row.append(h("label", { title: tips[value] }, input, h("span", {}, text)));
    }
    const thumb = h("i", { class: "rh-thumb", "aria-hidden": "true" });
    row.prepend(thumb);
    box.append(row);
    // 選中的亮底是一塊會滑的牌子；版面寬度變了就直接到位。
    const slide = (still) => {
      const label = [...inputs.values()].find((x) => x.checked)?.parentElement;
      if (label?.offsetWidth) putUnder(thumb, label, still);
    };
    new ResizeObserver(() => slide(true)).observe(row);
    return { box, inputs, slide };
  };
  const segs = { rating: seg("rating", T.rating, T.ratings), heat: seg("heat", T.heat, T.heats), mode: seg("mode", T.mode, T.modes, T.modeTips) };

  const tabs = new Map();
  const tabRow = h("div", { class: "rh-tabs", role: "group", "aria-label": T.suits });
  for (const s of ["all", ...CARD_SUITS]) {
    const num = h("small", {});
    const btn = h("button", { class: "rh-tab", type: "button", "data-suit": s, onclick: () => pickSuit(s) }, s === "all" ? null : h("i", { "aria-hidden": "true" }, suitGlyph(s)), s === "all" ? T.all : suitName(s), num);
    tabs.set(s, { btn, num });
    tabRow.append(btn);
  }
  const line = h("i", { class: "rh-line", "aria-hidden": "true" });
  tabRow.append(line);
  const slideLine = (still) => {
    const { btn } = tabs.get(state.suit);
    line.dataset.suit = state.suit;
    if (btn.offsetWidth) putUnder(line, btn, still);
  };
  new ResizeObserver(() => slideLine(true)).observe(tabRow);
  const search = h("input", { class: "rh-input rh-search", type: "search", placeholder: T.search, "aria-label": T.search, autocomplete: "off", spellcheck: "false", enterkeyhint: "search" });
  // 小分類跟字盒一樣攤開、跟牌一起捲。高到看不見牌時（手機）先收成三排，按「更多小分類」才全部攤開。
  const subs = h("div", { class: "rh-subs", id: `${uid}-subs`, role: "group", "aria-label": T.group });
  const subsMore = h("button", { class: "rh-submore", type: "button", hidden: true, "aria-controls": `${uid}-subs`, onclick: () => unfold(() => ((subsOpen = !subsOpen), fitSubs())) });
  let subsOpen = false;
  const famOpen = new Map(); // 角色的「動漫 105 ▸」：使用者開過、收過的照他的
  // 捲過小分類之後，浮在牌格上緣的「住家 ×」。
  const now = h("button", { class: "rh-now", type: "button", hidden: true, onclick: () => pickGroup("") });
  let subsSeen = true;
  let nowOn = false;
  let subsSuit = "";
  const note = h("p", { class: "rh-note", role: "status" });
  const grid = h("div", { class: "rh-grid", role: "group", "aria-label": T.grid });
  const more = h("div", { class: "rh-more", "aria-hidden": "true" });
  const scroller = h("div", { class: "rh-scroll", tabindex: "-1" }, h("div", { class: "rh-nowrow" }, now), subs, subsMore, grid, more);
  const gone = h("div", { class: "rh-gone", "aria-hidden": "true" }); // 被換掉的那幾排牌，淡掉就收
  const opts = h("div", { class: "rh-opts" }, segs.rating.box, segs.heat.box, segs.mode.box);
  const drawerIn = h("div", { class: "rh-drawer-in" }, tabRow, h("div", { class: "rh-find" }, search), note, scroller, gone);
  const drawer = h("div", { class: "rh-drawer", id: `${uid}-drawer` }, drawerIn);

  const seed = h("input", { class: "rh-input rh-seed", id: `${uid}-seed`, type: "number", inputmode: "numeric", min: "0", max: String(SEED_MAX), step: "1", value: String(state.seed) });
  const dice = h("button", { class: "rh-btn rh-dice", type: "button", title: T.dice, "aria-label": T.dice, onclick: () => setSeed(randomSeed(state.seed)) }, "↻");
  const hint = h("p", { class: "rh-hint", role: "status" });
  const error = h("p", { class: "rh-error", role: "alert" });
  const runName = h("span", {}, T.run);
  const runBtn = h("button", { class: "rh-run", type: "button", onclick: () => run() }, runName, h("small", {}, T.runSub));
  // 不掛 rh-run：那個 class 只認單手這顆。
  const compareName = h("span", {}, T.compare);
  const compareBtn = h("button", { class: "rh-compare", id: "rp-compare", type: "button", onclick: () => run("series") }, compareName, h("small", {}, T.compareSub));
  const oddsName = h("span", {}, T.odds);
  const oddsBtn = h("button", { class: "rh-odds", id: "rp-odds-run", type: "button", onclick: () => run("odds") }, oddsName, h("small", {}, T.oddsSub));
  const seedBox = h("div", { class: "rh-seedbox" }, h("label", { for: `${uid}-seed` }, T.seed), seed, dice);
  const sheetIn = h("div", { class: "rh-sheet-in" });
  const sheet = h("div", { class: "rh-sheet", id: `${uid}-sheet`, role: "group", "aria-label": T.settings }, sheetIn);
  const setNow = h("small", {});
  const setBtn = h("button", { class: "rh-set", type: "button", "aria-controls": `${uid}-sheet`, onclick: () => setSheet(!state.sheet) }, h("span", {}, T.settings), setNow);
  const msg = h("div", { class: "rh-msg" }, hint, error);
  const bar = h("footer", { class: "rh-bar" }, sheet, msg, setBtn, h("div", { class: "rh-runs" }, runBtn, oddsBtn, compareBtn));

  // 手機把條件和種子搬進操作列的「設定」；真的搬節點，Tab 順序才跟畫面一樣。寬度要跟 replay-hand.css 的手機那段一致。
  const phone = matchMedia("(max-width: 640px)");
  function place() {
    if (phone.matches) sheetIn.append(opts, seedBox);
    else {
      drawerIn.append(opts);
      bar.insertBefore(seedBox, msg);
    }
  }
  phone.addEventListener("change", place);
  place();

  const panel = h(
    "section",
    { class: "rh", lang: en ? "en" : "zh-Hant", "aria-labelledby": `${uid}-title` },
    h("header", { class: "rh-head" }, h("h2", { id: `${uid}-title` }, T.title), count, summary, help, toggle),
    guide,
    fromBox,
    tray,
    drawer,
    bar,
    air
  );
  root.replaceChildren(panel);

  /* ---------- 卡面 ---------- */

  function artOf(card, kind) {
    const box = h("span", { class: "rh-art", "aria-hidden": "true" }, h("span", { class: "rh-glyph" }, en ? card.tag.slice(0, 2).toUpperCase() : [...card.zh][0]));
    const entry = lib.manifest[card.tag];
    if (!entry) return box;
    // 字墊在圖底下：圖還沒到、或原圖也讀不到（拿掉 <img>）時露出來。
    const img = h("img", { alt: "", decoding: "async", draggable: "false" });
    img.addEventListener("load", () => (img.dataset.ready = "1"));
    img.addEventListener("error", () => artFallback(img) || img.remove());
    const file = { ...entry, file: artFile(card.tag) };
    bindArt(img, miniSet(file), artSources(file), kind);
    box.append(img);
    return box;
  }

  function spineOf(card) {
    if (en) return h("span", { class: "rh-name" }, card.tag);
    const short = card.zh.replace(/\s*[（(][^（()）]+[)）]$/u, "");
    const chars = [...(/\p{Script=Han}/u.test(short) ? short : card.zh)];
    // 九個字以上從中間切成兩行直書，跟墨池的書脊一樣。
    const wrap = chars.length >= 9;
    const half = wrap ? Math.ceil(chars.length / 2) : chars.length;
    return h("span", { class: "rh-name", "data-wrap": wrap, style: `--len:${half}` }, chars.slice(0, half).join(""), wrap ? h("br") : null, chars.slice(half).join(""));
  }

  function cellOf(card) {
    const label = en ? card.tag : `${card.zh}（${card.tag}）`;
    const tier = card.tier === "general" ? null : h("span", { class: "rh-tier", "data-r": card.tier }, en ? card.tier[0].toUpperCase() : card.tier === "explicit" ? "色" : "敏");
    return h(
      "button",
      { class: "rh-card", type: "button", "data-suit": card.suit, title: label, "aria-label": `${label}・${suitName(card.suit)}${tier ? "・" + T.ratings[card.tier] : ""}`, "aria-pressed": String(state.hand.includes(card.tag)), onclick: (e) => toggleCard(card.tag, e.currentTarget) },
      h("span", { class: "rh-spine", "aria-hidden": "true" }, h("span", { class: "rh-suit" }, suitGlyph(card.suit)), spineOf(card), tier),
      artOf(card, "card")
    );
  }

  /* ---------- 牌庫 ---------- */

  function renderGrid() {
    if (!lib) return;
    const base = lib.cards.filter(allowed);
    const res = state.q ? searchCards(base, state.q) : { list: base, mode: "all" };
    const nums = new Map();
    for (const c of res.list) nums.set(c.suit, (nums.get(c.suit) || 0) + 1);
    for (const [s, { btn, num }] of tabs) {
      const n = s === "all" ? res.list.length : nums.get(s) || 0;
      roll(num, n);
      btn.setAttribute("aria-pressed", String(state.suit === s));
      btn.toggleAttribute("data-none", !n);
    }
    let list = state.suit === "all" ? res.list : res.list.filter((c) => c.suit === state.suit);
    slideLine();
    if (state.suit === "chara" && state.gender) list = list.filter((c) => c.item.gate === state.gender);
    renderSubs(list);
    if (state.group) list = list.filter((c) => c.group === state.group);

    note.textContent = res.mode === "any" ? T.any(res.terms) : res.mode === "guess" ? T.guess(state.q) : res.mode === "near" ? T.near(state.q, res.near) : "";
    const view = scroller.getBoundingClientRect();
    const was = new Map();
    if (!calm()) for (const [tag, node] of cells) {
      const r = node.getBoundingClientRect();
      if (r.bottom > view.top && r.top < view.bottom) was.set(tag, { node, r });
    }
    shown = list;
    drawn = 0;
    old.clear();
    for (const [tag, node] of cells) old.set(tag, node);
    halt(old.values());
    cells.clear();
    grid.replaceChildren();
    scroller.scrollTop = 0;
    if (!list.length) grid.append(h("p", { class: "rh-void" }, state.q && !res.list.length ? T.noHit(state.q) : T.none));
    drawMore();
    old.clear();
    if (!calm()) shuffle(was, view);
  }

  /** 換一批牌：不要的整排一起淡掉，還在的滑到新位置，新的一排一排浮上來。只演看得到的。 */
  function shuffle(was, view) {
    const out = [...was].filter(([tag]) => !cells.has(tag));
    if (out.length) {
      for (const kid of [...gone.children]) drop(kid);
      Object.assign(gone.style, { left: `${scroller.offsetLeft}px`, top: `${scroller.offsetTop}px`, width: `${scroller.clientWidth}px`, height: `${scroller.clientHeight}px` });
      const sheet = h("div", {});
      sheet.inert = true;
      for (const [, { node, r }] of out) {
        node.style.cssText = `position:absolute;left:${r.left - view.left}px;top:${r.top - view.top}px;width:${r.width}px;height:${r.height}px`;
        sheet.append(node);
      }
      gone.append(sheet);
      leave(sheet, { y: 10, duration: 170 });
    }
    const rects = [];
    for (const [tag, node] of cells) {
      const r = node.getBoundingClientRect();
      if (r.top > view.bottom) break;
      rects.push([tag, node, r]);
    }
    const first = rects[0]?.[2];
    for (const [tag, node, r] of rects) {
      const from = was.get(tag)?.r;
      if (from) {
        const [dx, dy] = [from.left - r.left, from.top - r.top];
        if (dx || dy) node.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], { duration: DUR.long, easing: EASE.travel });
        continue;
      }
      const row = Math.round((r.top - first.top) / (r.height + 8));
      const col = Math.round((r.left - first.left) / r.width);
      node.animate([{ opacity: 0, translate: "0 26px", rotate: `${col % 2 ? 1.6 : -1.6}deg`, scale: ".95" }, { opacity: 1, translate: "0 0", rotate: "0deg", scale: "1" }], { duration: DUR.long, delay: 50 + Math.min(row * 60 + col * 14, 300), easing: EASE.out, fill: "backwards" });
    }
    const empty = grid.querySelector(".rh-void");
    if (empty) rise([empty], { delay: 80 });
  }

  function renderSubs(list) {
    const runs = state.suit === "all" ? [] : groupChips(list.map((c) => ({ group: c.group, groupZh: c.groupName, seal: c.seal })));
    const items = runs.flatMap((r) => r.items);
    const picked = items.find((i) => i.g === state.group);
    if (!picked) state.group = "";
    const chara = state.suit === "chara";
    const lit = new Map(calm() || subs.hidden ? [] : [...subs.querySelectorAll('[aria-pressed="true"]')].map((n) => [n.dataset.k[0], { k: n.dataset.k, r: n.getBoundingClientRect() }]));
    const before = new Set([...subs.querySelectorAll("[data-k]")].map((n) => n.dataset.k));
    // 重畫之後焦點放回同一顆，鍵盤才能接著按。
    const had = subs.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    const chip = (k, on, text, onclick, full) => h("button", { class: "rh-sub", type: "button", "data-k": k, "aria-pressed": String(on), "aria-label": full === text ? null : full, onclick }, text);
    const seal = (s) => (s ? h("b", { class: "rh-seal", "aria-hidden": "true" }, s) : null);
    const item = (i, alone) => {
      const node = chip(`g:${i.g}`, i === picked, i.short, () => pickGroup(i.g), i.zh);
      if (alone && i.seal) node.prepend(seal(i.seal));
      return node;
    };
    const run = (r) => {
      if (!r.fam) return item(r.items[0], true);
      if (!chara) return h("span", { class: "rh-run-of" }, h("span", { class: "rh-fam", "aria-hidden": "true" }, seal(r.seal), r.fam), ...r.items.map((i) => item(i)));
      const open = famOpen.get(r.fam) ?? r.items.includes(picked);
      const fold = h("button", { class: "rh-sub rh-fold", type: "button", "data-k": `f:${r.fam}`, "aria-expanded": String(open), "data-has": r.items.includes(picked), onclick: () => unfold(() => (famOpen.set(r.fam, !open), (subsOpen ||= !open), renderSubs(list)), `f:${r.fam}`) }, r.fam, h("small", {}, String(r.items.length)), h("i", { "aria-hidden": "true" }, "▸"));
      return h("span", { class: "rh-run-of" }, fold, ...(open ? r.items.map((i) => item(i)) : []));
    };
    subs.hidden = !chara && items.length < 2;
    subs.replaceChildren(
      ...(chara ? [h("span", { class: "rh-run-of rh-genders", role: "group", "aria-label": T.gender }, h("span", { class: "rh-fam", "aria-hidden": "true" }, T.gender), ...Object.entries(T.genders).map(([g, text]) => chip(`s:${g}`, state.gender === g, text, () => ((state.gender = g), renderGrid()))))] : []),
      chip("g:", !picked, T.all, () => pickGroup("")),
      ...runs.map(run)
    );
    if (had != null) [...subs.querySelectorAll("[data-k]")].find((n) => n.dataset.k === had)?.focus({ preventScroll: true });
    if (picked) {
      now.replaceChildren(picked.short, h("i", { "aria-hidden": "true" }, "×"));
      now.setAttribute("aria-label", T.ungroup(picked.zh));
      now.title = T.ungroup(picked.zh);
    }
    fitSubs();
    if (calm() || subs.hidden) return;
    const kids = [...subs.querySelectorAll("[data-k]")];
    const added = kids.filter((n) => !before.has(n.dataset.k));
    // 整批換掉（換花色）就一串一串浮上來；只多幾顆（攤開作品）才一顆一顆。
    const whole = subsSuit !== state.suit;
    subsSuit = state.suit;
    if (whole) rise(subs.children, { y: 8, step: 26, duration: DUR.medium });
    else rise(added, { y: 6, step: 4, duration: DUR.medium });
    for (const node of kids) {
      const from = node.getAttribute("aria-pressed") === "true" && lit.get(node.dataset.k[0]);
      if (from && from.k !== node.dataset.k && kids.length - added.length > 2) slideLit(node, from.r);
    }
  }

  /** 選中的亮底從上一顆滑到這一顆，不是一顆熄一顆亮。 */
  function slideLit(node, from) {
    const to = node.getBoundingClientRect();
    const box = subs.getBoundingClientRect();
    if (!to.width || to.top > box.bottom) return;
    const lamp = h("i", { class: "rh-lamp", "aria-hidden": "true", style: `left:${to.left - box.left}px;top:${to.top - box.top}px;width:${to.width}px;height:${to.height}px` });
    subs.append(lamp);
    node.dataset.sliding = "";
    const end = () => (drop(lamp), delete node.dataset.sliding);
    node.animate([{ color: "var(--rh-ink-2)" }, { color: "var(--rh-stock-ink)" }], { duration: 200, easing: "ease-in" });
    lamp.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})` }, { transform: "none" }], { duration: 300, easing: EASE.travel }).finished.then(end, end);
  }

  /** 展開／收合：高度長過去，下面的牌跟著移，不是跳。 */
  function unfold(change, k) {
    const h0 = subs.offsetHeight;
    change();
    stretch(subs, h0);
    if (!k || calm()) return;
    const arrow = [...subs.querySelectorAll("[data-k]")].find((n) => n.dataset.k === k)?.querySelector("i");
    const open = arrow?.parentElement.getAttribute("aria-expanded") === "true";
    arrow?.animate([{ rotate: open ? "0deg" : "90deg" }, { rotate: open ? "90deg" : "0deg" }], { duration: DUR.short, easing: EASE.out });
  }

  /** 攤開後底下剩不到半排牌，就先收成三排。 */
  function fitSubs() {
    delete subs.dataset.short;
    const tall = subs.offsetHeight > scroller.clientHeight - 70;
    subsMore.hidden = !tall;
    subsMore.textContent = subsOpen ? T.lessSubs : T.moreSubs;
    subsMore.setAttribute("aria-expanded", String(subsOpen));
    if (tall && !subsOpen) subs.dataset.short = "";
    subs.scrollTop = 0;
    paintNow();
  }
  // 用鍵盤走到收著的那幾排：打開，不要焦點停在看不見的地方。
  subs.addEventListener("focusin", (e) => {
    if (!("short" in subs.dataset) || e.target.getBoundingClientRect().top < subs.getBoundingClientRect().bottom - 8) return;
    subsOpen = true;
    fitSubs();
  });
  new ResizeObserver(() => lib && fitSubs()).observe(scroller);

  function pickGroup(g) {
    if (now.contains(document.activeElement)) scroller.focus({ preventScroll: true });
    subsOpen = false; // 挑好就收回去，看得到牌
    state.group = g;
    renderGrid();
  }

  /** 選中的那顆看得到就不用浮：捲過去了、或收在三排以外才浮出來。 */
  function paintNow() {
    const on = state.group ? subs.querySelector('[aria-pressed="true"][data-k^="g:"]') : null;
    const cut = on && "short" in subs.dataset && on.getBoundingClientRect().top >= subs.getBoundingClientRect().bottom - 8;
    const show = !!state.group && (!subsSeen || !!cut);
    if (show === nowOn) return;
    nowOn = show;
    for (const a of now.getAnimations()) a.cancel();
    now.inert = false;
    if (show) {
      now.hidden = false;
      rise([now], { y: -14, duration: DUR.medium, scale: 0.9 });
    } else if (!now.hidden) {
      leave(now, { y: -10, done: () => {
        if (nowOn) return;
        now.hidden = true;
        for (const a of now.getAnimations()) a.cancel();
      } });
    }
  }
  new IntersectionObserver((all) => ((subsSeen = all.at(-1).isIntersecting), paintNow()), { root: scroller, rootMargin: "-40px 0px 0px" }).observe(subs);

  // 一次接一頁，捲到底附近才接下一頁；圖本身也是 lazy，不會把整盒卡面抓下來。
  const watcher = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && drawMore(), { root: scroller, rootMargin: "320px" });
  function drawMore() {
    watcher.unobserve(more);
    const page = shown.slice(drawn, drawn + PAGE);
    const nodes = page.map((card) => {
      const node = old.get(card.tag) || cellOf(card);
      cells.set(card.tag, node);
      return node;
    });
    drawn += page.length;
    grid.append(...nodes);
    // 重新觀察一次：接完還看得到底，才會再通知。
    if (drawn < shown.length) watcher.observe(more);
  }

  function pickSuit(s) {
    state.suit = s;
    state.group = "";
    state.gender = "";
    subsOpen = false;
    renderGrid();
  }

  let typing = 0;
  function applySearch() {
    clearTimeout(typing);
    const q = search.value.trim();
    if (q === state.q) return;
    // 開始打字就整盒找，再用花色縮小。
    if (q && !state.q) state.suit = "all";
    state.q = q;
    renderGrid();
  }
  search.addEventListener("input", (e) => {
    clearTimeout(typing);
    if (!e.isComposing) typing = setTimeout(applySearch, 140);
  });
  search.addEventListener("compositionend", () => {
    clearTimeout(typing);
    typing = setTimeout(applySearch, 140);
  });
  search.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    applySearch();
    if (state.q && shown[0] && !state.hand.includes(shown[0].tag)) toggleCard(shown[0].tag, cells.get(shown[0].tag));
  });

  /* ---------- 手上的牌 ---------- */

  function toggleCard(tag, from) {
    setHand(state.hand.includes(tag) ? state.hand.filter((x) => x !== tag) : [...state.hand, tag], from);
  }

  /** from：從牌庫的哪一張飛過來。拿掉的沉進水裡，其他牌滑過來補。 */
  function setHand(next, from) {
    if (state.busy) return;
    const added = next.filter((tag) => !state.hand.includes(tag));
    const removed = state.hand.filter((tag) => !next.includes(tag));
    state.hand = next;
    state.error = "";
    if (calm()) {
      paint();
      if (added.length) toEnd();
      return;
    }
    const start = from?.isConnected && added.length === 1 ? from.getBoundingClientRect() : null;
    const ghost = start && from.cloneNode(true);
    const sinking = removed.map((tag) => chips.get(tag)).filter(Boolean).map((node) => [node, node.getBoundingClientRect()]);
    flip(chipBox, ".rh-chip", () => {
      halt(chipBox.children);
      paint();
      if (added.length) toEnd();
    }, { key: (n) => n.dataset.seed });
    sinking.forEach(([node, r], i) => sink(node, r, i));
    const landing = added.map((tag) => chips.get(tag));
    if (!landing.length) return void (!next.length && rise([emptyLine], { delay: 160 }));
    if (!ghost) return landing.forEach((node, i) => splash(node, i));
    const to = landing[0].getBoundingClientRect();
    ghost.removeAttribute("title");
    ghost.dataset.fly = "";
    fly(air, [[ghost, start, to, landing[0]]], { duration: 620 });
    setTimeout(() => landing[0].isConnected && ripple(tray, { ...middle(landing[0]), size: 300, color: "color-mix(in oklch, var(--rh-pool) 60%, white)" }), 440);
  }

  const middle = (node) => {
    const r = node.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };

  /** 手機只有一列、電腦最多兩列多：新牌要看得到。還在飛的牌跟著盤子一起移。 */
  function toEnd() {
    const [x, y] = [chipBox.scrollLeft, chipBox.scrollTop];
    chipBox.scrollLeft = chipBox.scrollWidth;
    chipBox.scrollTop = chipBox.scrollHeight;
    const [dx, dy] = [chipBox.scrollLeft - x, chipBox.scrollTop - y];
    if (dx || dy) for (const node of air.children) {
      node.dataset.x = Number(node.dataset.x || 0) - dx;
      node.dataset.y = Number(node.dataset.y || 0) - dy;
      node.style.margin = `${node.dataset.y}px 0 0 ${node.dataset.x}px`;
    }
  }

  /** 沒有從牌庫飛過來的（雨夜範例）：從上面放進水裡。 */
  function splash(node, i) {
    const delay = i * 70;
    node.animate([{ opacity: 0, translate: "0 -46px", rotate: "-6deg", scale: "1.08" }, { opacity: 1, offset: 0.5 }, { opacity: 1, translate: "0 0", rotate: "0deg", scale: "1" }], { duration: DUR.xl, delay, easing: EASE.out, fill: "backwards" });
    if (i < 6) setTimeout(() => node.isConnected && ripple(tray, { ...middle(node), size: 220, color: "color-mix(in oklch, var(--rh-pool) 60%, white)" }), delay + 180);
  }

  /** 拿掉的牌沉下去：往下、變小、被水蓋掉。 */
  function sink(node, r, i) {
    if (i >= 14) return;
    node.removeAttribute("data-seed");
    node.style.cssText = `position:absolute;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
    node.inert = true;
    air.append(node);
    const end = () => drop(node);
    node.animate([{ opacity: 1, translate: "0 0", scale: "1", filter: "brightness(1)" }, { opacity: 0, translate: "0 22px", scale: ".8", filter: "brightness(.35)" }], { duration: 300, delay: i * 26, easing: EASE.exit, fill: "both" }).finished.then(end, end);
    if (i < 4) ripple(tray, { x: r.left + r.width / 2, y: r.top + r.height / 2, size: 150 });
  }

  function removeChip(tag) {
    const order = [...state.hand];
    const next = order[order.indexOf(tag) + 1] || order[order.indexOf(tag) - 1];
    const focused = chips.get(tag) === document.activeElement;
    toggleCard(tag);
    if (focused) (chips.get(next) || sampleBtn).focus();
  }

  function chipOf(tag) {
    const card = lib?.byTag.get(tag);
    const name = card ? card.name : tag;
    const node = h("button", { class: "rh-chip", type: "button", "data-seed": tag, "data-suit": card?.suit, title: T.remove(name), "aria-label": T.remove(name), onclick: () => removeChip(tag) }, card ? artOf(card, "hand") : null, h("span", { class: "rh-chip-name" }, name), h("span", { class: "rh-x", "aria-hidden": "true" }, "×"));
    return node;
  }

  function paintChips() {
    for (const [tag, node] of chips) {
      if (state.hand.includes(tag)) continue;
      chips.delete(tag);
      node.remove();
    }
    for (const tag of state.hand) {
      let node = chips.get(tag);
      if (!node) {
        node = chipOf(tag);
        chips.set(tag, node);
        chipBox.append(node);
      }
      const card = lib?.byTag.get(tag);
      node.toggleAttribute("data-over", !!card && !allowed(card));
    }
  }

  /* ---------- 設定 ---------- */

  function pickOption(key, value) {
    if (state.busy) return paint();
    state[key] = value;
    state.error = "";
    if (from && key !== "mode") {
      from.heatSkip = []; // 帶過來的「這個尺度不抽」是照原本的分級、尺度算的，換了就不算數
      paintFrom();
    }
    if (key === "rating") {
      if (value !== "free") state.picked = value;
      if (!HEATS_OF[value].includes(state.heat)) state.heat = "tease";
      renderGrid();
    }
    paint();
  }

  function setSeed(value) {
    const n = Math.trunc(Number(value));
    state.seed = String(value).trim() !== "" && Number.isFinite(n) ? Math.min(SEED_MAX, Math.max(0, n)) : randomSeed(state.seed);
    seed.value = String(state.seed);
  }
  seed.addEventListener("change", () => setSeed(seed.value));
  seed.addEventListener("keydown", (e) => {
    if (e.key === "Enter") run();
  });

  function setOpen(on) {
    if (!on && drawer.contains(document.activeElement)) toggle.focus();
    state.open = on;
    paint();
  }

  function setSheet(on) {
    if (!on && sheet.contains(document.activeElement)) setBtn.focus();
    state.sheet = on;
    paint();
  }
  bar.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.sheet) setSheet(false);
  });

  /* ---------- 畫面跟著狀態 ---------- */

  const ratingText = () => (state.rating !== "free" ? T.ratings[state.rating] : en ? `${T.ratings.free} (${T.ratings[state.picked]})` : `${T.ratings.free}（${T.ratings[state.picked]}）`);

  function paint() {
    const n = state.hand.length;
    const ready = sendable().length;
    panel.dataset.open = String(state.open);
    panel.toggleAttribute("data-busy", state.busy);
    panel.setAttribute("aria-busy", String(state.busy));
    swap(count, T.count(n));
    summary.textContent = [ratingText(), T.heats[state.heat], T.modes[state.mode]].join(en ? " · " : "・");
    toggle.textContent = state.open ? T.close : T.open;
    toggle.setAttribute("aria-expanded", String(state.open));
    panel.toggleAttribute("data-guide", state.guide);
    help.setAttribute("aria-expanded", String(state.guide));
    panel.toggleAttribute("data-sheet", state.sheet);
    setBtn.setAttribute("aria-expanded", String(state.sheet));
    setBtn.setAttribute("aria-label", `${T.settings}${en ? ": " : "："}${summary.textContent}`);
    setNow.textContent = ratingText();
    drawer.inert = !state.open || state.busy;
    opts.inert = state.busy;
    tray.inert = state.busy;
    seedBox.inert = state.busy;

    paintChips();
    emptyLine.hidden = n > 0;
    emptyLine.textContent = state.open ? T.empty : T.emptyShut;
    clearBtn.disabled = !n;
    sampleBtn.disabled = n === SAMPLE.length && SAMPLE.every((tag) => state.hand.includes(tag));
    for (const [tag, node] of cells) node.setAttribute("aria-pressed", String(state.hand.includes(tag)));

    for (const [key, { inputs }] of Object.entries(segs)) for (const [value, input] of inputs) input.checked = state[key] === value;
    for (const { slide } of Object.values(segs)) slide();
    for (const [value, input] of segs.heat.inputs) {
      input.disabled = !HEATS_OF[state.rating].includes(value);
      input.parentElement.title = input.disabled ? T.heatOff : "";
    }

    hint.textContent = state.error || state.busy ? "" : n > ready ? T.over(n - ready) : ready ? "" : T.needCard;
    error.textContent = state.error;
    for (const [btn, label, name, kind] of [[runBtn, runName, T.run, "hand"], [oddsBtn, oddsName, T.odds, "odds"], [compareBtn, compareName, T.compare, "series"]]) {
      const running = state.busy && state.kind === kind;
      label.textContent = running ? T.running : name;
      btn.toggleAttribute("data-running", running);
      // 用 aria-disabled：真的 disabled 會把鍵盤焦點弄丟。擋重複按在 run() 裡。
      btn.setAttribute("aria-disabled", String(state.busy || !ready));
    }
  }

  async function run(kind = "hand") {
    if (state.busy) return;
    setSeed(seed.value);
    const tags = sendable();
    if (!tags.length) return;
    setSheet(false);
    state.busy = true;
    state.kind = kind;
    state.error = "";
    paint();
    try {
      if (!lib) throw Error(T.loading);
      const exclude = lib.entries.filter(item => ratingBlocked(item, state.rating === "free" ? "explicit" : state.rating)).map(item => item.tag);
      if (from) {
        const known = new Set(exclude);
        for (const tag of [...from.skip, ...from.heatSkip]) if (!known.has(tag) && !tags.includes(tag)) known.add(tag) && exclude.push(tag);
        tags.push(...from.words.filter((w) => !tags.includes(w)));
      }
      // 單手解析只會拆全部花色的補法（fill_replay.py）。
      const fill = from && { ...from.fill, ...(kind === "hand" ? { section: "all" } : {}) };
      const request = { tags, seed: state.seed, rating: state.rating, heat: state.heat, mode: state.mode, exclude, ...(state.rating === "free" ? { pickedRating: state.picked } : {}), ...(fill ? { fill, count: Math.min(from.count, fill.limit) } : {}) };
      const note = { from: !!from, allSuits: kind === "hand" && !!from && from.fill.section !== "all", engine: from?.order === "engine" };
      if (pastSize()) {
        // 連抽對照、查機率自己分「避開重複」關和開；單手解析照使用者現在的開關。
        note.memory = kind === "hand" && !avoidRepeats() ? { ...from.memory, hands: [] } : from.memory;
        note.past = { size: pastSize(), on: pastOn };
        if (pastOn) request.memory = note.memory;
      }
      await onRun(kind === "hand" ? request : { ...request, [kind]: true }, note);
    } catch (err) {
      state.error = (typeof err === "string" ? err : err?.message) || T.fail;
    }
    state.busy = false;
    paint(); // 牌庫留著不收：墨還在暈開，先收掉的話底下會先空一塊
  }

  async function load() {
    // 牌還沒到：先擺一排排空牌，到了直接換上。
    grid.replaceChildren(h("p", { class: "rh-wait", role: "status" }, T.loading), ...Array.from({ length: 33 }, (_, i) => h("span", { class: "rh-bone", "aria-hidden": "true", style: `--i:${i % 11}` })));
    try {
      lib = await loadLibrary(en);
    } catch (err) {
      console.error(err);
      grid.replaceChildren(h("div", { class: "rh-void", role: "alert" }, h("p", {}, T.loadFail), h("button", { class: "rh-btn", type: "button", onclick: load }, T.retry)));
      return;
    }
    // 讀到之前先用英文名頂著的牌，換成有卡面的。
    for (const [tag, old] of chips) {
      const node = chipOf(tag);
      // 只換裡面：牌正落進水裡、或焦點在上面，都不會斷。
      for (const name of ["data-suit", "title", "aria-label"]) if (node.hasAttribute(name)) old.setAttribute(name, node.getAttribute(name));
      old.replaceChildren(...node.childNodes);
    }
    renderGrid();
    paint();
    if (from && !ran) {
      ran = true;
      run();
    }
  }

  let ran = false; // 帶過來的那一手只自動跑一次
  paintFrom();
  paint();
  load();
  // 進場：水面先亮，牌落下，再來才是牌庫。全程可以操作。
  rise([guide, tray], { y: 18, step: 60 });
  if (!calm()) [...chips.values()].forEach((node, i) => splash(node, i + 1));
  rise([tabRow, search.parentElement, scroller], { y: 16, step: 60, delay: 160 });
  for (const btn of [runBtn, oddsBtn, compareBtn]) btn.addEventListener("pointerdown", (e) => btn.getAttribute("aria-disabled") !== "true" && ripple(btn, { x: e.clientX, y: e.clientY, size: 320, color: "currentColor" }));
  return {
    setPast,
    open() {
      // 只有「重新選牌」換種子，收合牌庫或回看舊結果不改這一手。
      setSeed(randomSeed(state.seed));
      setOpen(true);
    },
    close: () => setOpen(false),
    /** 查機率用：這個分級放得進來的牌，照牌庫的順序；q 是搜尋字，跟牌庫同一套找法。 */
    find(q = "") {
      const base = (lib?.cards || []).filter(allowed);
      return q ? searchCards(base, q).list : base;
    },
    nameOf: (tag) => lib?.byTag.get(tag)?.name || tag,
    image(tag) {
      const card = lib?.byTag.get(tag);
      return card ? artOf(card, "card").querySelector("img") : null;
    },
  };
}
