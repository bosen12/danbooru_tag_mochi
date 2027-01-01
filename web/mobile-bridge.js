/**
 * 墨池 iPhone App 的抽牌橋（App 用一個看不見的 WKWebView 載入這支，透過 window.MochiBridge 呼叫）。
 *
 * 規則只有一份：這裡不寫新規則，全部照墨池網頁（app.js）的做法呼叫引擎和網頁自己的模組——
 *   放牌 applyPin、丟廢字簍 applyBan、拿掉 applyClear、份量 weights.js、每段張數 stepSkeleton、
 *   抽牌 drawWithSeed（withEffectiveHeats）、份量寫回 weightPositive、LoRA 觸發字 insertTriggerAfterCast、
 *   字盒搜尋 cards.js 的 searchCards、牌的說明 cardFacts、被拿掉的原因 trace-copy.js、英文 i18n.js 的 t()。
 * 字盒收牌跟網頁的 visible() 同一套：分級、性別（男生的牌沒開男生、女生的牌沒開女生）、只看一個時代（eraOnly）不合的收起來；已經在合成池的牌永遠看得到。
 * 墨池更新後，App 下次連線載入的就是新版（離線時 App 用上一次整份載入成功的快取）。
 *
 * 進出都是 JSON。App 那邊存的狀態：
 *   state = { settings, pins: [tag…], bans: [tag…], weights: { tag: 份量 } }
 * settings 原樣交給 sanitizeSettings；沒存過時跟網頁一樣用 FIRST_RUN_SETTINGS（first-run.js：全年齡、人物不限、每段 0）。
 *
 * 語言在載入前決定：App 先設 globalThis.MochiLanguage = { resolve: () => "en" | "zh-Hant" }，i18n.js 照它。
 */
import {
  indexLexicon,
  sanitizeSettings,
  applyPin,
  applyBan,
  applyClear,
  autoBannedFromPins,
  identityPins,
  identityBans,
  insertTriggerAfterCast,
  escapeForComfy,
  parseWeighted,
  randomSeed,
  stepSkeleton,
  skeletonCap,
  SKELETON,
  ERAS,
  ERA_LABELS,
  HEAT_CELLS,
  heatCellsLit,
  heatCellBlocked,
  heatCellsEffective,
  heatCellSwitch,
  stepSkeletonKeepHeat,
  maxShownHeat,
  heatSubsOf,
  shownHeatOfPrompt,
  RATINGS,
  RATING_LABEL,
  SCENE_MODES,
  SCENE_MODE_LABELS,
} from "./engine.js";
import { drawWithSeed, withEffectiveHeats } from "./draw-with-seed.js";
import { weightPositive, stepWeight, WEIGHTS } from "./weights.js";
import { formatTraceReason, sourceLabel } from "./trace-copy.js";
import { HARD_BANNED, artSources, CARD_SUITS, CARD_SUIT_INFO } from "./card-art.js";
import { buildLibrary, searchCards, cardMatches, matchRank, cardFacts } from "./cards.js";
import { ratingBlocked, ratingOf } from "./rules/rating.js";
import { english, t, GLYPHS } from "./i18n.js";
import { SIZES } from "./sizes.js";
import { FIRST_RUN_SETTINGS } from "./first-run.js";

// 跟 app.js 同一份（成品上小牌的來源、尺寸、尺度的字）。
const SRC_ZH = { implies: "附帶", bind: "附帶", era_anchor: "時代", repair: "補位", must_draw: "必抽", preset: "組合", fixed: "固定" };
const SECTION_ORDER = ["subject", "feature", "clothing", "pose", "env", "style", "quality"];
const HEAT_ZH = { activity: "活動", tease: "誘惑", flash: "走光", sex: "性愛" };
const COUNT_SECTIONS = [
  ["feature", "長相"],
  ["clothing", "服裝"],
  ["pose", "姿勢"],
  ["env", "場景"],
];
const BATCH_MAX = 8;
// 時代的選單（app.js 的 eraSel）：隨機＝每張一個時代；混合＝不同時代一起出現；或指定一個。
const ERA_CHOICES = [
  ["random", "隨機（每張一個時代）"],
  ["mix", "混合（不同時代一起出現）"],
];
// 畫面裡有誰（app.js 的 whoRow）。
const WHO = [
  ["girl", "女"],
  ["boy", "男"],
  ["any", "不限"],
];

let data = null;
let lex = null;
let lib = null;
let manifest = {};
let banned = new Set();

const glyphOf = (g) => (english ? GLYPHS[g] || g : g);
const zh = (tag) => lex.byTag.get(tag)?.zh || tag;
function bare(tag) {
  let s = String(tag ?? "").trim();
  // 反覆剝掉外層權重／多層括號（例如 ((tag:1.2))、[tag]、{tag}），避免包裝後的禁詞繞過比對。
  for (let i = 0; i < 8; i++) {
    const prev = s;
    const w = parseWeighted(s);
    if (w.tag !== s) s = w.tag.trim();
    if (
      s.length >= 2 &&
      ((s.startsWith("(") && s.endsWith(")")) ||
        (s.startsWith("[") && s.endsWith("]")) ||
        (s.startsWith("{") && s.endsWith("}")))
    ) {
      s = s.slice(1, -1).trim();
    }
    if (s === prev) break;
  }
  return s.replace(/\\([()[\]{}])/g, "$1").toLowerCase().replace(/_/g, " ").trim();
}

/** 抽牌的設定：跟網頁一樣，沒存過就是全年齡。 */
function settingsOf(state) {
  return sanitizeSettings((state && state.settings) || FIRST_RUN_SETTINGS, data);
}

function stateOut(settings, pins, bans, weights) {
  return { settings, pins: [...pins], bans: [...bans], weights: { ...weights } };
}

/** 放牌的選項（app.js 的 pinOpts）：時代混不混、互斥開關、附帶開關。 */
const pinOpts = (settings, extra = {}) => ({ eraMix: settings.eraMix, keepMutex: settings.pinMutex === false, companions: settings.pinCompanions !== false, ...extra });

/** 牌在 App 上要用的樣子：名字、花色、分級、時代、卡面（原圖、縮圖；相對墨池根目錄）。 */
function cardOut(card) {
  const art = artSources(manifest[card.tag]);
  const thumb = art && art.srcset ? art.srcset.split(",")[0].trim().split(" ")[0] : null;
  return {
    tag: card.tag,
    zh: t(card.zh),
    spine: t(card.spine || card.zh),
    suit: card.suit,
    suitZh: t(CARD_SUIT_INFO[card.suit]?.zh || card.suit),
    // 牌面左上那顆花色章：中文一個字；英文版照 i18n.js 換成字母（不是那個字的英文）。
    glyph: glyphOf(CARD_SUIT_INFO[card.suit]?.glyph || ""),
    group: card.group,
    groupZh: t(card.groupZh),
    seal: card.seal,
    rating: card.rating,
    eras: card.eras,
    gate: card.gate || "any",
    section: card.item.section,
    art: art ? { full: art.src, thumb: thumb || art.src } : null,
  };
}

/** 詞庫、卡面清單載入。base 是墨池根目錄（App 的 mochi-engine:// 網址）。 */
export async function boot({ base = "./" } = {}) {
  const [lexRes, manRes] = await Promise.all([fetch(base + "lexicon.json"), fetch(base + "cards/manifest.json").catch(() => null)]);
  if (!lexRes.ok) throw new Error("讀不到詞庫（lexicon.json）：" + lexRes.status);
  data = await lexRes.json();
  manifest = manRes && manRes.ok ? await manRes.json().catch(() => ({})) : {};
  lex = indexLexicon(data);
  lib = buildLibrary(data, { ratingBlocked });
  banned = new Set([...HARD_BANNED, ...(data.characterBan || [])].map(bare));
  return meta();
}

/**
 * 四個姿勢尺度格。on＝抽的時候真的會挑到（跟網頁同一個 heatCellsEffective：姿勢 0 沒有、選格模式要選到）；
 * set＝設定裡亮著（不管姿勢張數）；blocked＝分級擋掉。以前 on 只看亮暗，選格模式顯示亮著卻抽不到（GPT Sol 審查）。
 */
function heatCellsOf(settings) {
  const lit = new Set(heatCellsLit(settings));
  const active = new Set(heatCellsEffective(settings));
  return HEAT_CELLS.map((id) => {
    const blocked = heatCellBlocked(settings, id);
    return {
      id,
      label: t(HEAT_ZH[id] || id),
      on: active.has(id),
      set: lit.has(id),
      blocked,
      why: blocked ? t(`${RATING_LABEL[settings.rating]}不會出現${HEAT_ZH[id]}`) : "",
    };
  });
}

/** 規則面板要的選項和字（英文版已經翻好）。 */
export function meta() {
  return {
    english,
    cards: lib.cards.length,
    eras: ERAS.map((id) => ({ id, label: t(ERA_LABELS[id] || id) })),
    heats: heatCellsOf(settingsOf(null)),
    ratings: RATINGS.map((id) => ({ id, label: t(RATING_LABEL[id] || id) })),
    sceneModes: SCENE_MODES.map((id) => ({ id, label: t(SCENE_MODE_LABELS[id] || id) })),
    eraChoices: [...ERA_CHOICES, ...ERAS.map((e) => [e, ERA_LABELS[e]])].map(([id, label]) => ({ id, label: t(label) })),
    who: WHO.map(([id, label]) => ({ id, label: t(label) })),
    sizes: SIZES.map((s) => ({ id: s.id, label: t(s.zh), width: s.w, height: s.h })),
    counts: COUNT_SECTIONS.map(([id, label]) => ({ id, label: t(label), max: 10, skeleton: skeletonCap(id) })),
    suits: CARD_SUITS.map((id) => ({ id, label: t(CARD_SUIT_INFO[id]?.zh || id), glyph: glyphOf(CARD_SUIT_INFO[id]?.glyph || "") })),
    weights: WEIGHTS,
    skeleton: Object.fromEntries(Object.entries(SKELETON).map(([s, list]) => [s, list.map(([g, label]) => ({ id: g, label: t(label) }))])),
    defaults: settingsOf(null),
  };
}

/**
 * 字盒被什麼收起來（app.js 的 libReasons，同一句中文，t() 換成現在的語言）。
 * 順序跟網頁一樣：分級、性別、時代。花色是 App 自己傳的 suit，不是規則，這裡不收。
 * eraOnly 跟網頁的「字盒只看這個時代」一樣，而且只在正好選了一個時代時才收。
 */
function hideReasons(settings, eraOnly) {
  const rating = ratingOf(settings);
  const onlyEra = eraOnly && settings.eras.length === 1 ? settings.eras[0] : null;
  const unlock = (c) => RATINGS.find((id) => !ratingBlocked(c.item, id)) || "explicit";
  return [
    {
      kind: "rating",
      hides: (c) => ratingBlocked(c.item, rating),
      text: (c) => `「${c.zh}」要在「${RATING_LABEL[unlock(c)]}」才看得到`,
      label: (c) => `切到${RATING_LABEL[unlock(c)]}`,
      patch: (c) => ({ rating: unlock(c) }),
    },
    {
      kind: "gender",
      hides: (c) => (c.gate === "male" && !settings.boy) || (c.gate === "female" && !settings.girl),
      text: (c) => `「${c.zh}」是${c.gate === "male" ? "男生" : "女生"}的牌`,
      label: () => "人物改成不限",
      patch: () => ({ who: "any" }),
    },
    {
      kind: "era",
      hides: (c) => !!onlyEra && !c.eras.includes("any") && !c.eras.includes(onlyEra),
      text: (c) => `「${c.zh}」不屬於現在的時代`,
      label: () => "時代改成混合",
      patch: () => ({ era: "mix" }),
    },
  ];
}

/**
 * 搜尋有牌被收起來時，回第一個原因（lib-hint.js 的 searchMiss：最像的那張、reasons 依序第一個擋到它的）。
 * 已經搜到牌時不提分級（searchAlso 的 slice：分級是刻意選的尺度，不拿色情的牌來推）。
 * count 是這次會說的那些牌，不只舉例的那一張。沒有就 null。
 */
function hiddenOf(query, suit, pins, reasons, skipRating) {
  const q = String(query || "");
  if (!q.trim()) return null;
  const rating = reasons.find((r) => r.kind === "rating");
  const active = skipRating ? reasons.filter((r) => r.kind !== "rating") : reasons;
  const matches = lib.cards.filter((c) => {
    if (suit && c.suit !== suit) return false;
    if (banned.has(bare(c.tag)) || pins.has(c.tag)) return false;
    if (skipRating && rating.hides(c)) return false;
    return cardMatches(c, q);
  });
  matches.sort((a, b) => matchRank(a, q) - matchRank(b, q));
  let count = 0;
  let picked = null;
  for (const card of matches) {
    const reason = active.find((r) => r.hides(card));
    if (!reason) continue;
    count += 1;
    if (!picked) picked = { card, reason };
  }
  if (!picked) return null;
  const { card, reason } = picked;
  return { count, text: t(reason.text(card)), label: t(reason.label(card)), patch: reason.patch(card) };
}

/**
 * 字盒：搜尋（中文、英文、同義詞，cards.js 的 searchCards）＋花色篩選。
 * 收牌跟網頁 visible() 一樣：分級、性別、只看這個時代（eraOnly 預設開，跟網頁 ui.eraOnly 一樣）。
 * 合成池裡的牌不收。hidden 給第一個原因，patch 直接丟給 configure()。
 */
export function library(state, { query = "", suit = "", offset = 0, limit = 120, eraOnly = true } = {}) {
  const settings = settingsOf(state);
  const pins = new Set((state && state.pins) || []);
  const reasons = hideReasons(settings, eraOnly);
  const scope = lib.cards.filter((c) => (!suit || c.suit === suit) && !banned.has(bare(c.tag)));
  // 釘選的字永遠看得到（app.js 的 visible：先看合成池，再談分級、性別、時代）。
  const pool = scope.filter((c) => pins.has(c.tag) || !reasons.some((r) => r.hides(c)));
  let res = searchCards(pool, query);
  // 真的有牌、只是被收起來：跟 app.js 一樣不要用猜的蓋過去，交給 hidden 說明。
  if (String(query).trim() && res.mode !== "all" && scope.some((c) => cardMatches(c, query))) res = { list: [], mode: "none" };
  const list = res.list.slice(offset, offset + limit);
  return { total: res.list.length, mode: res.mode, cards: list.map(cardOut), hidden: hiddenOf(query, suit, pins, reasons, res.list.length > 0) };
}

/** 一張牌的說明（網頁卡冊、字盒的詳情那幾行）。 */
export function card(tag) {
  const c = lib.byTag.get(tag);
  if (!c) return null;
  return { ...cardOut(c), facts: cardFacts(c, lex, data).map(([k, v]) => ({ label: t(k), value: t(v) })) };
}

/** 很多張牌一次查（合成池、牌組要畫名字和卡面）。詞庫沒有的回 null。 */
export function cards(tags) {
  return (tags || []).map((tag) => (lib.byTag.has(tag) ? cardOut(lib.byTag.get(tag)) : null));
}

/**
 * 放一張牌（app.js 的 pin）：互斥的被換下來、附帶的跟著進來。gone、carried 給 App 演動畫、寫說明。
 * 分級用不了、禁用的牌不放。
 */
export function pin(state, tag) {
  const settings = settingsOf(state);
  const c = lib.byTag.get(tag);
  if (!c || banned.has(bare(tag))) return { refused: t("這張牌不能用"), state: stateOut(settings, state.pins || [], state.bans || [], state.weights || {}) };
  if (ratingBlocked(c.item, ratingOf(settings))) {
    return { refused: t(`${c.zh}：${RATING_LABEL[settings.rating]}用不了，到頂欄換分級`), state: stateOut(settings, state.pins || [], state.bans || [], state.weights || {}) };
  }
  const before = new Set(state.pins || []);
  const next = applyPin(lex, new Set(before), new Set(state.bans || []), tag, pinOpts(settings));
  const gone = [...before].filter((x) => !next.pinned.has(x));
  const carried = [...next.pinned].filter((x) => x !== tag && !before.has(x));
  const weights = Object.fromEntries(Object.entries(state.weights || {}).filter(([x]) => next.pinned.has(x)));
  return { state: stateOut(settings, next.pinned, next.userBanned, weights), gone, carried, note: gone.length ? t(replaceNote(tag, gone)) : "" };
}

/** 丟進廢字簍（app.js 的 applyBan）。 */
export function ban(state, tag) {
  const settings = settingsOf(state);
  const next = applyBan(lex, new Set(state.pins || []), new Set(state.bans || []), tag);
  const weights = Object.fromEntries(Object.entries(state.weights || {}).filter(([x]) => next.pinned.has(x)));
  return { state: stateOut(settings, next.pinned, next.userBanned, weights) };
}

/** 從合成池或廢字簍拿掉（applyClear）。 */
export function clear(state, tag) {
  const settings = settingsOf(state);
  const next = applyClear(new Set(state.pins || []), new Set(state.bans || []), tag);
  const weights = { ...(state.weights || {}) };
  delete weights[tag];
  return { state: stateOut(settings, next.pinned, next.userBanned, weights) };
}

/** 份量往上（dir 1）或往下（-1）一檔（weights.js 的五檔）。 */
export function weigh(state, tag, dir) {
  const settings = settingsOf(state);
  const weights = { ...(state.weights || {}) };
  const w = stepWeight(weights[tag] ?? 1, dir);
  if (w === 1) delete weights[tag];
  else weights[tag] = w;
  return { state: stateOut(settings, state.pins || [], state.bans || [], weights), weight: w };
}

/**
 * 改規則。patch 跟 settings 同樣的欄位；每段張數用 { count: [section, n] }（照網頁 stepSkeleton，骨架的格子跟著熄、亮），
 * 尺寸用 { size: id }。尺度格一顆一顆按：亮暗寫在 offGroups 的 pose:<格>，分級擋掉的不能按。
 */
export function configure(state, patch = {}) {
  let settings = settingsOf(state);
  const { count, size, heat, era, who, ...rest } = patch || {};
  if (Array.isArray(count) && count.length === 2) {
    // 跟網頁同一套：進出自由補時尺度格亮暗不動，回到選格時保留選到的尺度格（engine.js stepSkeletonKeepHeat）。
    const next = stepSkeletonKeepHeat(settings, count[0], count[1]);
    settings = { ...settings, ...next };
  }
  // 尺寸先套上：尺度格被擋下回傳時，同一次送來的尺寸也要在（Grok 第十八輪審查）。
  const s = SIZES.find((x) => x.id === size);
  if (s) settings = { ...settings, width: s.w, height: s.h };
  if (era === "mix") Object.assign(rest, { eras: [...ERAS], eraMix: true });
  else if (era === "random") Object.assign(rest, { eras: [...ERAS], eraMix: false });
  else if (ERAS.includes(era)) Object.assign(rest, { eras: [era], eraMix: false });
  if (who) Object.assign(rest, { girl: who !== "boy", boy: who !== "girl" });
  if (heat && HEAT_CELLS.includes(heat)) {
    // 同一次更新裡的其他欄位（分級、選格 offGroups、人物…）先套上，再從合併後的樣子判斷、切換尺度格
    // （GPT Sol 第十五輪審查：一起送色情＋走光被舊的全年齡擋下；第十七輪：一起送的選格被尺度格算出的 offGroups 蓋掉）。
    settings = sanitizeSettings({ ...settings, ...rest }, data);
    if (heatCellBlocked(settings, heat)) return { state: stateOut(settings, state.pins || [], state.bans || [], state.weights || {}), refused: t(`${RATING_LABEL[settings.rating]}不會出現${HEAT_ZH[heat]}`) };
    // 跟網頁的姿勢選格同一套：選格模式點亮會換掉一格基本格（以前只改亮暗，抽的還是基本格）。姿勢 0 不能用。
    if (!(Number(settings.counts?.pose) > 0)) return { state: stateOut(settings, state.pins || [], state.bans || [], state.weights || {}), refused: t("姿勢補牌數為 0，尺度格尚未啟用。") };
    const toggled = heatCellSwitch(settings, heat, !heatCellsEffective(settings).includes(heat));
    if (toggled) Object.assign(rest, { ...toggled, heatCellsV: 1 });
  }
  settings = sanitizeSettings({ ...settings, ...rest }, data);
  return { state: stateOut(settings, state.pins || [], state.bans || [], state.weights || {}) };
}

/**
 * 規則面板現在的樣子：四個姿勢尺度格亮不亮、哪幾格被分級擋掉和原因、時代選單、畫面裡有誰。
 */
export function rules(state) {
  const settings = settingsOf(state);
  return {
    heats: heatCellsOf(settings),
    era: settings.eraMix ? "mix" : settings.eras.length === 1 ? settings.eras[0] : "random",
    who: settings.girl && settings.boy ? "any" : settings.boy ? "boy" : "girl",
    rating: settings.rating,
    sceneMode: settings.sceneMode,
    width: settings.width,
    height: settings.height,
    counts: settings.counts,
  };
}

/** 引擎因為合成池自動擋掉的牌（字盒上標「相剋」用）。 */
export function autoBanned(state) {
  return [...autoBannedFromPins(lex, new Set(state.pins || []))];
}

/**
 * 套牌組：整組的牌照順序一張一張放（後放的跟先放的互斥時換掉先放的，跟網頁一樣），份量一起帶上。
 */
export function applyDeck(state, deck) {
  let cur = { ...state, pins: [], weights: {} };
  const gone = [];
  for (const tag of deck.tags || []) {
    const r = pin(cur, tag);
    if (r.refused) gone.push(tag);
    cur = r.state;
  }
  const weights = Object.fromEntries(Object.entries(deck.weights || {}).filter(([x]) => cur.pins.includes(x)));
  return { state: { ...cur, weights }, skipped: gone };
}

/**
 * 抽牌（app.js 的 drawBatchNow ＋ makeShot）。
 * opts：n 幾張（最多 8）、favorites 偏好角色名單（設定開了「只抽偏好角色」才用）、trigger LoRA 觸發字、
 * extras 自製牌拆出來的詞庫外字 [{text, w}]（伺服器存的時候已經擋過，這裡再擋一次）、seeds 指定抽牌種子。
 */
export function draw(state, opts = {}) {
  const settings = settingsOf(state);
  const pool = new Set(state.pins || []);
  const bans = new Set([...(state.bans || []), ...HARD_BANNED]);
  const weights = state.weights || {};
  const n = Math.max(1, Math.min(BATCH_MAX, Math.floor(Number(opts.n) || settings.n || 1)));
  const extras = (opts.extras || []).filter((x) => x && x.text && !banned.has(bare(x.text)));
  const drawSettings = withEffectiveHeats(
    settings.characterFavOnly ? { ...settings, characterFavorites: (opts.favorites || []).filter((x) => !banned.has(bare(x))) } : settings
  );
  const out = [];
  let first = null;
  for (let i = 0; i < n; i++) {
    const pins = new Set(pool);
    const bansNow = new Set(bans);
    if (settings.samePerson && first) {
      for (const x of identityPins(lex, first)) pins.add(x);
      for (const x of identityBans(lex, first)) if (!pins.has(x)) bansNow.add(x);
    }
    const seed = opts.seeds && opts.seeds[i] != null ? Number(opts.seeds[i]) >>> 0 : randomSeed();
    const drawn = drawWithSeed(lex, drawSettings, pins, bansNow, seed, { trace: true });
    if (!drawn.positive || !String(drawn.positive).trim()) continue;
    if (!first) first = drawn.positive;
    out.push(shotOf(drawn, seed, pool, weights, extras, opts.trigger, settings));
  }
  return { shots: out, settings };
}

function shotOf(drawn, seed, pool, weights, extras, trigger, settings) {
  const kept = (drawn.trace && drawn.trace.kept) || [];
  const source = new Map(kept.map((k) => [k.tag, k]));
  const inPos = new Set(String(drawn.positive).split(",").map((s) => s.trim()));
  const cardsOut = [];
  for (const sec of SECTION_ORDER) {
    for (const tag of drawn.sections[sec] || []) {
      const k = source.get(tag);
      const from = pool.has(tag) ? "pin" : (k && k.source) || "random";
      const label = from === "pin" ? "釘選" : from === "random" ? "隨機" : SRC_ZH[from] || sourceLabel(from);
      const parent = k && k.parent ? zh(k.parent) : "";
      cardsOut.push({ tag, zh: t(zh(tag)), section: sec, from, label: t(label), parent: t(parent), weight: pool.has(tag) ? weights[tag] || 1 : 1, isCard: lib.byTag.has(tag) });
    }
  }
  // 自製牌的詞庫外字：放在分級、品質字前面（跟 MCP、網頁的自製牌一樣）。
  let positive = weightPositive(drawn.positive, Object.fromEntries(Object.entries(weights).filter(([x]) => pool.has(x))));
  // 抽完才加進去的字（自製牌的詞庫外字、觸發詞）裡有姿勢牌：成品尺度跟引擎算的取高（跟墨池、疊印台一樣）。
  // 只算真的插進去的（去重時丟掉的不算），照這次設定的誘惑小分類算。
  const added = [];
  if (extras.length) {
    const tags = positive.split(",").map((s) => s.trim()).filter(Boolean);
    // 分級詞已移到主體後面，詞庫外的字仍接在尾巴品質詞前面。
    const tail = new Set(data.quality || []);
    let at = tags.findIndex((x) => tail.has(parseWeighted(x).tag));
    if (at < 0) at = tags.length;
    const add = extras.filter((x) => !tags.some((y) => parseWeighted(y).tag === x.text)).map((x) => (x.w && x.w !== 1 ? `(${x.text}:${x.w})` : x.text));
    tags.splice(at, 0, ...add);
    added.push(...add);
    positive = tags.join(", ");
  }
  positive = insertTriggerAfterCast(positive, trigger);
  const blockedTags = blocked(positive);
  if (blockedTags.length) throw new Error(t("抽出來的結果含禁用的字，已停止") + "：" + blockedTags.join(", "));
  const removed = ((drawn.trace && drawn.trace.rejected) || []).map((e) => t(formatTraceReason(e, { labelOf: zh, mode: settings.sceneMode })));
  return {
    seed,
    positive,
    comfy: escapeForComfy(positive),
    era: drawn.era,
    eraLabel: t(ERA_LABELS[drawn.era] || drawn.era || ""),
    heat: drawn.heat,
    // 成品實際的尺度（照送出的姿勢牌算）。
    shownHeat: maxShownHeat(drawn.shownHeat ?? null, shownHeatOfPrompt(lex, [...added, trigger || ""].join(", "), heatSubsOf(settings, "tease"))),
    rating: settings.rating,
    width: settings.width,
    height: settings.height,
    cards: cardsOut,
    missing: [...pool].filter((x) => !inPos.has(x)).map((x) => ({ tag: x, zh: t(zh(x)) })),
    removed,
  };
}

/** 提示詞裡有沒有不能用的字（硬封鎖、詞庫的禁用角色）。回傳擋下的字。伺服器生圖時另外會擋一次。 */
export function blocked(positive) {
  return String(positive || "")
    .split(",")
    .map((p) => bare(p))
    .filter((x) => x && banned.has(x));
}

/** 送 ComfyUI 前跳脫消歧義括號（engine 的 escapeForComfy，跟網頁 gen.js 一樣）。 */
export const toComfy = (positive) => escapeForComfy(positive);

/** 一批中文介面字換成目前的語言（英文以 locales/en.js 為準）。 */
export const translate = (list) => (list || []).map((s) => t(s));

/** 換牌時的說明（app.js 的 replaceNote，只留文字）。 */
function replaceNote(tag, gone) {
  const item = lex.byTag.get(tag);
  const eraOf = (it) => (it?.era || []).filter((e) => e !== "any");
  const clash = (o) => {
    const a = eraOf(item);
    const b = eraOf(lex.byTag.get(o));
    return a.length && b.length && !a.some((e) => b.includes(e));
  };
  const people = gone.filter((o) => tag === "no humans" || o === "no humans");
  const era = gone.filter((o) => !people.includes(o) && clash(o));
  const slot = gone.filter((o) => !people.includes(o) && !clash(o));
  const bits = [];
  if (people.length) bits.push(tag === "no humans" ? `畫面沒有人物：${people.map((x) => `「${zh(x)}」`).join("")}拿下來了` : "放了人物的牌：「沒有人物」拿下來了");
  if (slot.length) bits.push(`同一格只留一張：${slot.map((x) => `「${zh(x)}」`).join("")}換成「${zh(tag)}」`);
  if (era.length) bits.push(`${era.map((x) => `「${zh(x)}」`).join("")}跟「${zh(tag)}」不是同一個時代，先拿下來了`);
  return bits.join("；");
}

globalThis.MochiBridge = { boot, meta, rules, library, card, cards, pin, ban, clear, weigh, configure, autoBanned, applyDeck, draw, blocked, toComfy, translate };
