/**
 * 成品詳情「換掉這張重抽」：只換一張，其他牌都留著（app.js 的 rerollCard 用，不碰畫面）。
 *
 * 以前把留下的牌全部釘住、照原本的「每段抽幾個」再抽一次：那一段的張數早就被留下的牌佔滿，
 * 引擎不會再補，純 AI 補的成品 97% 換不掉（2026-12-27）。別段沒滿的反而多塞牌進來。現在：
 *   1. 其他段這一次都設成不補，只有那一段多補一張。先補同一格（髮色換髮色），同一格沒有才放寬到整段。
 *   2. 帶它進來的牌、被它帶進來的牌一起換（牛仔褲帶長褲：換長褲，牛仔褲也要走），使用者自己選的不動。
 *   3. 抽出來的先挑一張同段的，再拿「留下的＋這一張」重新整理一次，所以不會多出別的牌。
 *   4. 同一顆種子換不出來就換幾顆再試。留下的牌少一張都不收。
 */
import { SKELETON, applyPin, contradictions, skeletonCap, supplementKindKeys } from "./engine.js";
import { drawWithSeed } from "./draw-with-seed.js";
import { isCard } from "./card-art.js";

const SECTIONS = Object.keys(SKELETON);
const TRIES = 4; // 每一種抽法最多試幾顆種子

/** 這張牌一路帶進來的牌（不含自己）。 */
function chainOf(lex, tag) {
  const out = new Set();
  const queue = [tag];
  while (queue.length) {
    const it = lex.byTag.get(queue.shift());
    for (const d of [...(it?.implies || []), ...(it?.bind || [])]) {
      if (d === tag || out.has(d)) continue;
      out.add(d);
      queue.push(d);
    }
  }
  return out;
}

/** 換 tag 的時候要一起走的牌：帶它進來的，和只因為這些牌才在場的附帶。自己選的（mine）都不走。 */
function leavingWith(lex, tag, { mine, drawn, companions }) {
  const gone = new Set([tag]);
  // 「附帶」關掉時，每張牌都是自己在場的，沒有誰帶誰。
  if (!companions) return gone;
  for (const d of drawn) if (chainOf(lex, d.tag).has(tag)) gone.add(d.tag);
  const brought = new Set([...gone].flatMap((t) => [...chainOf(lex, t)]));
  const staying = [...mine, ...drawn.map((d) => d.tag)].filter((t) => !gone.has(t) && !brought.has(t));
  const held = new Set(staying.flatMap((t) => [...chainOf(lex, t)]));
  for (const d of drawn) if ((d.src === "implies" || d.src === "bind") && brought.has(d.tag) && !held.has(d.tag)) gone.add(d.tag);
  return gone;
}

/** 這一手裡的牌；品質詞、分級詞不是牌，不管。 */
const cardsOf = (lex, drawn) => new Set(Object.values(drawn.sections || {}).flat().filter((t) => isCard(lex.byTag.get(t))));

/**
 * settings：那張成品當時的設定（分級、時代、群組都套好）。mine／drawn：那張成品的牌（drawn 是 { tag, src }）。
 * banned：這次不能出現的牌。回傳 { drawn, src }（src：新牌 → 來歷），換不掉回 null。
 */
export function rerollOne(lex, { settings, mine, drawn, tag, banned, seed }) {
  const old = lex.byTag.get(tag);
  if (!old) return null;
  const mineSet = new Set(mine);
  const before = new Set([...mine, ...drawn.map((d) => d.tag)].filter((t) => isCard(lex.byTag.get(t))));
  const gone = leavingWith(lex, tag, { mine, drawn: drawn.filter((d) => lex.byTag.has(d.tag) && !mineSet.has(d.tag)), companions: settings.pinCompanions !== false });
  const kept = new Set([...before].filter((t) => !gone.has(t)));
  const ban = new Set([...banned, tag]);
  const section = old.section;
  const quota = SECTIONS.includes(section);
  // 引擎每次抽都會排人物，收尾還會補「焦點在一人」「風景」：這張本來沒有的，換一件衣服不要順便多一個人進來。
  if (quota) for (const t of [...lex.bySection.subject.map((it) => it.tag), "solo focus", "scenery"]) if (!before.has(t)) ban.add(t);
  const none = { ...settings.counts, ...Object.fromEntries(SECTIONS.map((s) => [s, 0])) };
  // 角色、職業、必抽都照留下的牌：設定可能是抽完那張之後才開的，不要趁換一件衣服時多抽進來。
  const still = { ...settings, counts: none, ...(quota ? { drawCharacter: false, drawJob: false, mustDraw: {} } : {}) };
  const cells = supplementKindKeys(old);
  const off = new Set(settings.offGroups || []);
  const ways = [];
  if (quota) {
    const random = (settings.skelRandom || []).filter((s) => s !== section);
    const all = SKELETON[section].map(([g]) => `${section}:${g}`);
    // 同一格：只亮那一格、只抽一張，跟那一段已經有幾張無關。
    if (cells.some((c) => all.includes(c))) {
      ways.push({ pins: kept, settings: { ...still, counts: { ...none, [section]: 1 }, skelRandom: random, offGroups: [...[...off].filter((k) => !all.includes(k)), ...all.filter((k) => !cells.includes(k))] } });
    }
    // 整段：留下的＋1。低於選格門檻時引擎只補排在前面的幾格，提高到門檻讓每一格都有機會，反正最後只收一張。
    const here = [...kept].filter((t) => lex.byTag.get(t).section === section);
    // 引擎一段最多算到 10 張。引擎先再加 AI 補的，一段常常超過，永遠是「滿了」：先藏起幾張不佔位子的，
    // 抽到之後再跟全部留下的牌一起對（fits）。
    const hidden = new Set();
    const order = [...here].sort((a, b) => !!lex.byTag.get(a).mutex - !!lex.byTag.get(b).mutex);
    while (here.length - hidden.size > 9) {
      // 還有別張帶著它的不能藏（刺青圖樣帶刺青）：引擎會照附帶把它放回來，等於沒藏。
      const t = order.find((x) => !hidden.has(x) && ![...kept].some((o) => o !== x && !hidden.has(o) && chainOf(lex, o).has(x)));
      if (!t) break;
      hidden.add(t);
    }
    ways.push({ pins: new Set([...kept].filter((t) => !hidden.has(t))), settings: { ...still, counts: { ...none, [section]: Math.min(10, Math.max(here.length + 1, skeletonCap(section))) }, skelRandom: random } });
  } else ways.push({ pins: kept, settings: still });

  // 使用者關掉的格子，放寬到整段時也不要抽進來（原本就在那一格的除外）。
  const wanted = (it) => supplementKindKeys(it).some((k) => cells.includes(k) || !off.has(k));
  const near = (it) => (it.mutex && it.mutex === old.mutex ? 0 : it.group === old.group ? 1 : 2);
  /** 抽出來的這一手能不能收：留下的一張都沒少，多出來的只有 pick 和它自己帶的。畫風、品質照設定加，不算多出來。 */
  const counted = (t) => ["subject", ...SECTIONS].includes(lex.byTag.get(t).section);
  const clean = (got, pick) => {
    const own = chainOf(lex, pick);
    return got.has(pick) && [...kept].every((t) => got.has(t)) && [...got].every((t) => kept.has(t) || t === pick || own.has(t) || !counted(t));
  };
  /** 新牌放進留下的牌裡，沒有擠掉誰、也沒有多出打架的。時代不在這裡看：引擎抽的時候已經照這張的時代挑了。 */
  const quarrels = contradictions(lex, [...kept]).length;
  const fits = (pick) => {
    const next = applyPin(lex, kept, new Set(), pick, { eraMix: true, companions: settings.pinCompanions !== false }).pinned;
    return [...kept].every((t) => next.has(t)) && contradictions(lex, [...next]).length <= quarrels;
  };
  let spare = null; // 新牌自己帶了別段的牌（舉起雨傘帶雨傘）：都試過還是只有這種才用
  for (const way of ways) {
    for (let i = 0; i < TRIES; i++) {
      const s = (seed + i * 7919) >>> 0;
      const first = drawWithSeed(lex, way.settings, way.pins, ban, s, { trace: true });
      const src = new Map((first.trace?.kept || []).map((k) => [k.tag, k.source]));
      const got = cardsOf(lex, first);
      const fresh = [...got].filter((t) => !before.has(t) && lex.byTag.get(t).section === section && wanted(lex.byTag.get(t)));
      // 新牌帶進來的附帶不當主角：換到的是「牛仔褲」，不是它帶的「長褲」。
      const roots = fresh.filter((t) => !fresh.some((o) => o !== t && chainOf(lex, o).has(t)));
      roots.sort((a, b) => near(lex.byTag.get(a)) - near(lex.byTag.get(b)));
      for (const pick of roots.slice(0, 2)) {
        if (!fits(pick)) continue;
        const drawnNow = clean(got, pick) ? first : drawWithSeed(lex, still, new Set([...kept, pick]), ban, s, { trace: true });
        const now = drawnNow === first ? got : cardsOf(lex, drawnNow);
        if (!clean(now, pick)) continue;
        if (drawnNow !== first) for (const k of drawnNow.trace?.kept || []) if (!src.has(k.tag)) src.set(k.tag, k.source);
        const out = { drawn: drawnNow, src: new Map([...now].filter((t) => !before.has(t)).map((t) => [t, src.get(t) || "random"])) };
        // 換人物、角色時，角色自帶的髮色瞳色本來就要跟著進來。
        if (!quota || [...now].every((t) => kept.has(t) || !counted(t) || lex.byTag.get(t).section === section)) return out;
        spare ||= out;
      }
    }
  }
  return spare;
}
