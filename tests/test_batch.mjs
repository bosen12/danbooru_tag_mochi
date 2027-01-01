import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";
import { registerHooks } from "node:module";
import { test } from "node:test";

// AI補牌照「人物」擋（ai-cast.js）：用真的那一支。開源版的檔在 web/。
const castFile = new URL("../web6/ai-cast.js", import.meta.url);
const cast = await import(existsSync(castFile) ? castFile : new URL("../web/ai-cast.js", import.meta.url));
// 「換掉這張重抽」怎麼換（reroll-card.js）：用真的引擎和詞庫。web6 裡沒有的共用檔（engine.js…）指回 web/。
const rerollFile = new URL("../web6/reroll-card.js", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === rerollFile.href && specifier.startsWith("./")) return next(new URL(`../web/${specifier}`, import.meta.url).href, context);
    return next(specifier, context);
  },
});
const { rerollOne } = await import(existsSync(rerollFile) ? rerollFile : new URL("../web/reroll-card.js", import.meta.url));
const engine = await import("../web/engine.js");
const { drawWithSeed } = await import("../web/draw-with-seed.js");
const { HARD_BANNED, isCard } = await import("../web/card-art.js");

// 避開重複（hand-memory.js）的替身：照它的約定，最多 100 批、每批 50 個字串、最新在前；開關預設開。
// 真的那一支（localStorage、跨分頁合併）由 test_hand_memory.mjs、test_v73_browser.mjs 測。
function handMemory() {
  const calls = [];
  let list = [], on = true;
  return {
    calls,
    readHandHistory: () => list.map((b) => [...b]),
    rememberHand(tags) {
      const hand = [...tags].filter((t) => typeof t === "string").slice(0, 50);
      calls.push(hand);
      if (hand.length) list = [hand, ...list].slice(0, 100);
    },
    avoidRepeats: () => on,
    setAvoidRepeats(v) { on = !!v; },
  };
}

function harness() {
  const source = new URL("../web6/app.js", import.meta.url);
  const text = readFileSync(existsSync(source) ? source : new URL("../web/app.js", import.meta.url), "utf8");
  const begin = text.indexOf("function drawBatch(");
  const end = text.indexOf("\nfunction makeShot(", begin);
  // Keep the batch's private state with its actual function, independently of page boot.
  const declarations = text.slice(text.lastIndexOf("let shotSeq", begin), begin);
  const frames = new Map(), timers = new Map(), records = [], nodes = [], sent = [], wall = { prepend(n) { nodes.unshift(n); } };
  const bar = { dataset: {}, children: [], querySelector() { return null; }, querySelectorAll() { return []; }, get childElementCount() { return this.children.length; }, replaceChildren(...children) { this.children = children; } };
  const wallHead = { dataset: {} }, wallEmpty = { hidden: false };
  // 「成品」那列右邊的「印製中…／停」（app.js renderWallBusy）。
  const wallBusy = { dataset: {}, isConnected: true, children: [], querySelector(sel) { return this.children.find(c => c.attrs?.class?.split(" ").includes(sel.slice(1))) || null; }, append(...children) { this.children.push(...children); }, replaceChildren(...children) { this.children = children; } };
  let clock = 0, seed = 0, sequence = 0;
  const hands = handMemory();
  const ctx = {
    readHandHistory: hands.readHandHistory, rememberHand: hands.rememberHand, avoidRepeats: hands.avoidRepeats, setAvoidRepeats: hands.setAvoidRepeats,
    console, Date, Math, Promise, Set, Map, structuredClone,
    performance: { now: () => clock },
    requestAnimationFrame: fn => { const id = ++sequence; frames.set(id, fn); return id; },
    cancelAnimationFrame: id => frames.delete(id),
    setTimeout: fn => { const id = ++sequence; timers.set(id, fn); return id; },
    clearTimeout: id => timers.delete(id),
    document: { hidden: false, activeElement: null, getElementById: () => ({ scrollIntoView() {} }) },
    settings: { n: 12, samePerson: true, width: 832 }, orderedPins: false, recipeLive: null, pool: new Set(["pinned"]), bans: new Set(["blocked"]),
    lex: {}, HARD_BANNED: [], stopAsked: false, shots: [],
    haptic() {}, randomSeed: () => ++seed, genSeed: value => value,
    identityPins: () => new Set(["identity"]), identityBans: () => new Set(["other"]),
    drawWithSeed(lex, settings, pins, banned, seed) {
      clock += 5;
      records.push({ settings: structuredClone(settings), pins: [...pins], banned: [...banned], seed });
      return { positive: "draw" + seed };
    },
    makeShot(drawn, seed, pins, snapshot, info, byAi) { return { byAi: Object.fromEntries(byAi || []), id: "s" + seed, positive: drawn.positive, seed, width: snapshot?.width ?? ctx.settings.width, pins: [...pins], mine: [...pins], drawn: [] }; },
    currentTriggerText: () => "trigger", currentLorasPayload: () => [], currentCkpt: () => "model", currentWorkflowId: () => "wf", currentSampling: () => ({ steps: 19, cfg: 4 }),
    // 後來加的：姿勢參考、偏好角色、實際尺度、背景執行緒抽牌（這裡回 null，照舊在這邊抽，才數得到每一張）。
    currentPose: () => null, withFavChars: s => s, withEffectiveHeats: s => s, drawInWorker: async () => null, hasDrawWorker: () => false, renderOverreach() {}, syncHandBtn() {}, afterPaint: fn => fn(), matchMedia: () => ({ matches: false }), innerHeight: 800, flip: (n, f) => f(), wallFlip: f => f(), noteDrawn() {},
    // 卡片群組（card-groups.js）：這裡沒勾群組。
    cachedGroups: () => null, loadGroups: async () => null, freshGroups: async () => null, withGroupPools: s => s, groupCardBlocked: () => null,
    $: id => id === "wall" ? wall : id === "go-bar" ? bar : id === "wall-head" ? wallHead : id === "wall-empty" ? wallEmpty : {},
    t: s => s, cue() {}, refuse() {}, toast() {}, clearSafelight() {}, sfx: { deal() {}, roll() {} }, recordUses() {}, tagsOfPositive: () => [],
    shotNode: shot => ({ id: shot.id, querySelector: () => null }), enter() {}, trimWall() {},
    S: { saveShots() {} }, generator: { busy: false, pending: 0, enqueue: shot => sent.push(shot.id), stop() {} }, renderGoBar() {}, reducedMotion: () => false, DUR: { micro: 120, short: 220 }, CURVE: {}, css: () => "ease",
    looping: false, infinite: false, comfyHeld: false, hand: null, seedNode: null, discord: null, weights: new Map(), wallBusy,
    // 無限抽「印幾張停」（ui.loopMax，0＝不限）：這裡不限。
    ui: { loopMax: 0 }, loopSent: 0, loopMaxPicker: () => ({}),
    autoAiFillBar: () => null, autoAiFillHintText: () => "", replayButton: () => null,
    stepper: () => ({}), switchBox: () => ({}), mountSeedControl: () => ({}), renderGoFloat() {}, syncAvoidBtn() {},
    el: (tag, attrs, ...children) => ({ tag, attrs, children: children.flat().filter(x => x && typeof x === "object"), text: children.filter(x => typeof x === "string").join(""), animate() {} }),
    handleLoraKeys: () => false, wfHandleKeys: () => false, anyOverlay: () => false, trashPanel: null,
    // 自製牌（custom-cards.js）：池子裡沒有自製牌，詞庫外的字是空的；觸發字照 lora.js 的接法。
    isCustomTag: (t) => typeof t === "string" && t.startsWith("custom:"), poolExtras: () => "", goCount: (n) => `×${n}`, liftTrash() {},
    joinTriggerParts: (parts) => parts.filter(Boolean).join(", "),
    // Hires／修臉（hires.js）：這裡沒有在跑的。
    hiresBusy: () => false, faceBusy: () => false,
    aiEraOf: () => "modern", aiHeatOf: () => ({ heat: "mixed", exclude: [] }), ...cast, AbortController,
  };
  vm.createContext(ctx);
  // Read the same history helper as the page, without loading its DOM dependencies.
  const panel = readFileSync(new URL("pool-complete.js", existsSync(source) ? source : new URL("../web/app.js", import.meta.url)), "utf8");
  const helper = panel.match(/export (function rememberAiScene\([^]*?\n})/);
  if (helper) vm.runInContext(helper[1], ctx);
  const prefStart = text.indexOf("function aiFillPrefs(");
  vm.runInContext(text.slice(prefStart, text.indexOf("\n}", prefStart) + 2), ctx);
  const syncStart = text.indexOf("function syncWallEmpty(");
  vm.runInContext(text.slice(syncStart, text.indexOf("\n}", syncStart) + 2), ctx);
  vm.runInContext(declarations + text.slice(begin, end) + "\nthis.drawBatch = drawBatch", ctx);
  // 「忙不忙」（printBusy、busyNow：Hires 也算忙）照 app.js 那幾行，跟 drawBatch 共用 drawingRounds。
  const busyStart = text.indexOf("const printBusy = ");
  const busyEnd = text.indexOf("\n}", text.indexOf("function hiresStatusText(", busyStart)) + 2;
  vm.runInContext(text.slice(busyStart, busyEnd), ctx);
  return {
    ctx, records, frames, timers, sent, nodes, bar, wallBusy, hands,
    wireControls() { for (const name of ["settleText", "goStatusText", "renderGoStatus", "renderGoBar", "renderWallBusy", "stopAll", "onKey"]) { /* 只抓最外層那一支（詳情視窗裡也有一支同名的 onKey） */ const start = text.indexOf("\nfunction " + name + "(") + 1; const finish = text.indexOf("\n}", start); vm.runInContext(text.slice(start, finish + 2), ctx); } },
    async drain() { for (let i = 0; i < 200; i++) { const pending = [...frames.values()]; frames.clear(); for (const fn of pending) fn(clock); await Promise.resolve(); } },
  };
}

// 抽牌列的按鈕不一定在最外層（「停」放在 go-actions 那一小段裡）：往下層找。
const findText = (nodes, text) => { for (const n of nodes || []) { if (n && n.text === text) return n; const c = n && findText(n.children, text); if (c) return c; } return null; };
// 按下去到真的開始抽之間有幾個非同步的步（排進抽牌佇列、等按下的樣子畫出來 afterPaint）：
// 等到第一張抽出來為止，不寫死只等一拍。
const settle = async (h) => { for (let i = 0; i < 20 && !h.records.length; i++) await Promise.resolve(); };

test("large batches yield to the next painted frame instead of blocking the whole round", async () => {
  const h = harness();
  const pending = h.ctx.drawBatch(false);
  assert(h.records.length < 12, "all draws ran synchronously before returning");
  await h.drain(); await pending;
  assert.equal(h.records.length, 12);
});

test("Smart Fill keeps 30 ordered batches separate from look-filtered avoid and sends the original pins", async () => {
  const h = harness();
  const queries = [];
  const card = t => ({ tag: t, section: "env" });
  Object.assign(h.ctx, {
    recentAiFill: [], recentAutoAiAvoid: [], recentAiScenes: [],
    readAiSkip: () => [], ratingOf: () => "general", ratingBlocked: () => false,
    lib: { byTag: { has: () => true, get: t => ({ item: card(t) }) } },
    lex: { byTag: { get: card } }, SECTION_ORDER: ["env"],
    isCharacter: item => item.tag === "character", bringsCharacterLook: (_, item) => item.tag === "black hair",
    drawWithSeed: () => ({ positive: "draw", sections: { env: ["pinned", "character"] } }),
    applyPin: (_, pins, banned, tag) => ({ pinned: new Set([...pins, tag]), userBanned: banned }),
    pinOpts: () => ({}), maxShownHeat() {}, shownHeatOfPrompt() {}, heatSubsOf() {},
    fetch: async (_, req) => {
      queries.push(JSON.parse(req.body));
      const items = ["black hair", "forest", "camera" + queries.length].map(card);
      return { ok: true, json: async () => ({ items }) };
    },
  });
  Object.assign(h.ctx.ui, { autoAiFill: true, autoAiFillOrder: "engine", autoAiFillN: 30 });
  h.ctx.settings.samePerson = false;
  await h.ctx.drawBatch(false, { n: 1 });
  await h.ctx.drawBatch(false, { n: 31 });
  assert.equal(queries.length, 32);
  assert.deepEqual(queries[0].sceneHistory, []);
  const last = queries.at(-1);
  assert.deepEqual(last.focusTags, ["pinned"]);
  assert(!last.avoid.includes("black hair"));
  assert.equal(last.sceneHistory.length, 30);
  assert.deepEqual(last.sceneHistory[0], ["black hair", "forest", "camera31"]);
  assert.deepEqual(last.sceneHistory.at(-1), ["black hair", "forest", "camera2"]);
  // 引擎先也送整手牌記憶（2026-12-27 專案主：跟 AI 先吃同一套設定）。
  assert.equal(last.handHistory.length, 31);
  assert.deepEqual(last.handHistory[0], ["black hair", "forest", "camera31"]);
});

// ── V7.3 避開重複 ──────────────────────────────────────────────
// AI 先、每張補 5 張、每次回 12 張不重複的牌（第 k 次回 `${k}-0`…`${k}-11`）。
function handFill(h, { order = "ai", onQuery = () => {} } = {}) {
  const queries = [];
  const card = t => ({ tag: t, section: "env" });
  Object.assign(h.ctx, {
    recentAiFill: [], recentAutoAiAvoid: [], recentAiScenes: [], readAiSkip: () => [], ratingOf: () => "general", ratingBlocked: () => false,
    lib: { byTag: { has: () => true, get: t => ({ item: card(t) }) } }, lex: { byTag: { get: card } }, SECTION_ORDER: ["env"],
    isCharacter: () => false, bringsCharacterLook: () => false, maxShownHeat() {}, shownHeatOfPrompt() {}, heatSubsOf() {},
    applyPin: (_, pins, banned, tag) => ({ pinned: new Set([...pins, tag]), userBanned: banned }), pinOpts: () => ({}),
    drawWithSeed: () => ({ positive: "draw", sections: { env: ["pinned"] } }),
    fetch: async (_, req) => {
      const body = JSON.parse(req.body);
      queries.push(body);
      onQuery(body, queries.length, h);
      return { ok: true, json: async () => ({ items: Array.from({ length: 12 }, (_, i) => card(`${queries.length}-${i}`)) }) };
    },
  });
  Object.assign(h.ctx.ui, { autoAiFill: true, autoAiFillOrder: order, autoAiFillN: 5 });
  h.ctx.settings.samePerson = false;
  return queries;
}
const withoutHands = (q) => { const { handHistory, ...rest } = q; return rest; };

test("Avoid repeats on: AI first sends up to 100 whole hands, separate from the 30-batch sceneHistory", async () => {
  const h = harness();
  const queries = handFill(h);
  await h.ctx.drawBatch(false, { n: 35 });
  assert.equal(queries.length, 35);
  assert.equal(h.hands.calls.length, 35, "every shot that got cards is remembered once");
  for (let k = 1; k < queries.length; k++) {
    const sent = queries[k].handHistory;
    assert(Array.isArray(sent), `shot ${k + 1} sends handHistory`);
    assert.equal(sent.length, k);
    assert.deepEqual(sent[0], h.hands.calls[k - 1], "newest first");
    for (let i = 0; i < 5; i++) assert(sent[0].includes(`${k}-${i}`), "the remembered hand holds the cards the AI added");
    assert(sent.every((b) => b.length <= 50 && b.every((t) => typeof t === "string")));
  }
  const last = queries.at(-1);
  assert.equal(last.sceneHistory.length, 30, "sceneHistory stays at 30 batches");
  assert.equal(last.handHistory.length, 34, "handHistory keeps more than 30");
  // 只扣分，不加禁牌：記憶裡的牌不能出現在 exclude。
  const remembered = new Set(last.handHistory.flat());
  assert(queries.every((q) => !q.exclude.some((t) => remembered.has(t))), "handHistory must not turn into bans");
});

test("Avoid repeats off: no handHistory field, every request and draw matches the on run, and hands are still remembered", async () => {
  const run = async (on) => {
    const h = harness();
    h.ctx.setAvoidRepeats(on);
    const queries = handFill(h);
    await h.ctx.drawBatch(false, { n: 6 });
    await h.ctx.drawBatch(false, { n: 6 });
    return { h, queries };
  };
  const on = await run(true), off = await run(false);
  assert(off.queries.every((q) => !("handHistory" in q)), "off must not send handHistory");
  assert.deepEqual(off.queries, on.queries.map(withoutHands), "apart from handHistory the requests are identical");
  assert.deepEqual(off.h.records, on.h.records, "the engine draws are identical");
  assert.deepEqual(off.h.hands.calls, on.h.hands.calls, "memory keeps recording while off");
  // 打開後馬上接上關著時記的牌。
  off.h.ctx.setAvoidRepeats(true);
  await off.h.ctx.drawBatch(false, { n: 1 });
  assert.equal(off.queries.at(-1).handHistory.length, 12);
});

test("Avoid repeats: switching applies from the next shot, even inside a running batch", async () => {
  const h = harness();
  const flips = { 2: false, 4: true };
  const queries = handFill(h, { onQuery: (_, k, hh) => { if (k in flips) hh.ctx.setAvoidRepeats(flips[k]); } });
  await h.ctx.drawBatch(false, { n: 6 });
  const has = queries.map((q) => "handHistory" in q);
  assert.deepEqual(has.slice(1), [true, false, false, true, true], JSON.stringify(has));
});

test("Avoid repeats: engine first uses the same switch and memory as AI first, and remembers only the cards the AI picked", async () => {
  const run = async (on, order = "engine") => {
    const h = harness();
    for (let i = 0; i < 3; i++) h.ctx.rememberHand([`old-${i}`, "forest"]);
    h.ctx.setAvoidRepeats(on);
    h.ctx.pool.clear();
    const queries = handFill(h, { order });
    // 每張都帶一張附帶的牌進來：圖上有，記憶不記（AI 先也只記挑的）。
    h.ctx.applyPin = (_, pins, banned, tag) => ({ pinned: new Set([...pins, tag, `${tag}-dep`]), userBanned: banned });
    await h.ctx.drawBatch(false, { n: 4 });
    assert.equal(queries.length, 4);
    return { h, queries };
  };
  const on = await run(true), off = await run(false), ai = await run(true, "ai");
  assert.deepEqual(on.queries.map((q) => q.handHistory.length), [3, 4, 5, 6]);
  assert.deepEqual(on.queries[0].handHistory[0], ["old-2", "forest"], "hands remembered by AI first count too");
  const remembered = on.queries[1].handHistory[0];
  assert(remembered.length && remembered.every((t) => /^1-\d+$/.test(t)), JSON.stringify(remembered));
  assert.deepEqual(on.queries.map((q) => q.focusTags), Array(4).fill([]), "an empty pool is still sent, so the server knows nothing is the user's own");
  assert(ai.queries.every((q) => !("focusTags" in q)), "AI first has no focusTags");
  assert(off.queries.every((q) => !("handHistory" in q)));
  assert.deepEqual(off.queries, on.queries.map(withoutHands), "apart from handHistory the requests are identical");
  assert.deepEqual(off.h.records, on.h.records);
  assert.deepEqual(off.h.hands.calls, on.h.hands.calls, "memory keeps recording while off");
});

test("Finished images remember which cards the AI picked, in both orders; cards that came along are marked as included", async () => {
  for (const order of ["ai", "engine"]) {
    const h = harness();
    h.ctx.pool.clear();
    handFill(h, { order });
    h.ctx.settings.samePerson = true;
    h.ctx.identityPins = () => new Set(["1-0", "1-0-dep", "pinned"]);
    h.ctx.identityBans = () => new Set();
    h.ctx.applyPin = (_, pins, banned, tag) => ({ pinned: new Set([...pins, tag, `${tag}-dep`]), userBanned: banned });
    await h.ctx.drawBatch(false, { n: 2 });
    const [second, one] = h.ctx.shots;
    const of = (s, src) => Object.keys(s.byAi).filter((t) => s.byAi[t] === src);
    assert(of(one, "ai").length && of(one, "ai").every((t) => /^1-\d+$/.test(t)), order + JSON.stringify(one.byAi));
    assert(of(one, "implies").every((t) => /-dep$/.test(t)) && of(one, "implies").length === of(one, "ai").length, order);
    assert(!("pinned" in one.byAi), order + ": the engine's card is not the AI's");
    // 同一個人：第一張 AI 補的長相帶到第二張，還是 AI 補的。
    assert.equal(second.byAi["1-0"], "ai", order);
    assert.equal(second.byAi["1-0-dep"], "implies", order);
    assert(of(second, "ai").some((t) => /^2-/.test(t)), order);
    assert(!("pinned" in second.byAi), order);
  }
});

test("Avoid repeats: the page uses hand-memory.js and the switch has its Chinese and English copy", () => {
  const read = (name) => { const url = new URL("../web6/" + name, import.meta.url); return readFileSync(existsSync(url) ? url : new URL("../web/" + name, import.meta.url), "utf8"); };
  assert.match(read("app.js"), /from "\.\/hand-memory\.js"/);
  const mem = read("hand-memory.js");
  for (const name of ["readHandHistory", "rememberHand", "avoidRepeats", "setAvoidRepeats"]) assert.match(mem, new RegExp(`export (?:async )?function ${name}\\(`), name);
  const ui = ["app.js", "pool-complete.js", "fuse.js"].map(read).join("\n");
  assert(ui.includes("避開重複"), "switch label");
  assert(ui.includes("連抽時少出現整套相同的牌，但搭配可能稍微沒那麼貼合。"), "switch hint");
  const en = read("locales/en.js");
  assert(en.includes("Avoid repeats"));
  assert(en.includes("Fewer near-identical sets in long runs, but cards may match a little less closely."));
});

test("a small AI-first fill sends the batch memory, plus the old avoid list for servers set to V6.5", async () => {
  const h = harness();
  const queries = [];
  const card = t => ({ tag: t, section: "env" });
  Object.assign(h.ctx, {
    recentAiFill: [], recentAutoAiAvoid: [], recentAiScenes: [], readAiSkip: () => [], ratingOf: () => "general", ratingBlocked: () => false,
    lib: { byTag: { has: () => true, get: t => ({ item: card(t) }) } }, lex: { byTag: { get: card } }, SECTION_ORDER: ["env"],
    isCharacter: () => false, bringsCharacterLook: () => false, maxShownHeat() {}, shownHeatOfPrompt() {}, heatSubsOf() {},
    applyPin: (_, pins, banned, tag) => ({ pinned: new Set([...pins, tag]), userBanned: banned }), pinOpts: () => ({}),
    drawWithSeed: () => ({ positive: "draw" }),
    fetch: async (_, req) => {
      queries.push(JSON.parse(req.body));
      return { ok: true, json: async () => ({ items: Array.from({ length: 12 }, (_, i) => card(`${queries.length}-${i}`)) }) };
    },
  });
  Object.assign(h.ctx.ui, { autoAiFill: true, autoAiFillOrder: "ai", autoAiFillN: 5 });
  h.ctx.settings.samePerson = false;
  await h.ctx.drawBatch(false, { n: 4 });
  const last = queries.at(-1);
  assert.equal(last.reroll, true);
  assert.equal(last.limit, 12);
  assert.equal(last.avoid.length, 15);
  assert.equal(last.avoid[0], "3-0");
  assert.deepEqual(last.sceneHistory.map((b) => b.length), [5, 5, 5]);
  assert.equal(last.avoidV65.length, 12);
  h.ctx.ui.autoAiFillN = 8;
  await h.ctx.drawBatch(false, { n: 1 });
  assert.equal("avoidV65" in queries.at(-1), false);
});

test("draw-and-generate fills the suit picked in the pool's Smart Fill panel; only the count is its own", async () => {
  const h = harness();
  const queries = [];
  Object.assign(h.ctx, {
    recentAiFill: [], recentAutoAiAvoid: [], recentAiScenes: [], readAiSkip: () => [], ratingOf: () => "general",
    lib: { byTag: { has: () => false, get: () => undefined } }, lex: { byTag: { get: () => undefined } }, SECTION_ORDER: ["env"],
    isCharacter: () => false, bringsCharacterLook: () => false, maxShownHeat() {}, shownHeatOfPrompt() {}, heatSubsOf() {},
    drawWithSeed: () => ({ positive: "draw", sections: { env: [] } }),
    fetch: async (_, req) => { queries.push(JSON.parse(req.body)); return { ok: true, json: async () => ({ items: [] }) }; },
  });
  h.ctx.settings.samePerson = false;
  for (const order of ["ai", "engine"]) for (const [saved, want] of [["env", "env"], ["feature", "feature"], ["all", "all"], ["bogus", "all"], [undefined, "all"]]) {
    Object.assign(h.ctx.ui, { autoAiFill: true, autoAiFillOrder: order, autoAiFillN: 30 });
    h.ctx.localStorage = { getItem: () => JSON.stringify({ section: saved, mode: "context", max: 10 }) };
    await h.ctx.drawBatch(false, { n: 1 });
    assert.equal(queries.at(-1).section, want, `${order} ${saved}`);
    assert.equal(queries.at(-1).mode, "context");
    assert.equal(queries.at(-1).limit, 34);
  }
});

test("Smart Fill avoids the last three batches, newest first", async () => {
  const h = harness();
  const queries = [];
  const card = t => ({ tag: t, section: "env" });
  Object.assign(h.ctx, {
    recentAiFill: [], recentAutoAiAvoid: [], recentAiScenes: [], readAiSkip: () => [], ratingOf: () => "general", ratingBlocked: () => false,
    lib: { byTag: { has: () => true, get: t => ({ item: card(t) }) } }, lex: { byTag: { get: card } }, SECTION_ORDER: ["env"],
    isCharacter: () => false, bringsCharacterLook: () => false, maxShownHeat() {}, shownHeatOfPrompt() {}, heatSubsOf() {},
    applyPin: (_, pins, banned, tag) => ({ pinned: new Set([...pins, tag]), userBanned: banned }), pinOpts: () => ({}),
    drawWithSeed: () => ({ positive: "draw" }),
    fetch: async (_, req) => {
      queries.push(JSON.parse(req.body));
      return { ok: true, json: async () => ({ items: Array.from({ length: 30 }, (_, i) => card(`${queries.length}-${i}`)) }) };
    },
  });
  Object.assign(h.ctx.ui, { autoAiFill: true, autoAiFillOrder: "ai", autoAiFillN: 30 });
  h.ctx.settings.samePerson = false;
  await h.ctx.drawBatch(false, { n: 6 });
  const { avoid } = queries.at(-1);
  assert.equal(avoid.length, 90);
  assert.deepEqual([avoid[0], avoid[30], avoid[60]], ["5-0", "4-0", "3-0"]);
});

test("Smart Fill sends the lit heat and never asks for cards of a dark one", async () => {
  const h = harness();
  const queries = [], asked = [];
  Object.assign(h.ctx, {
    recentAiFill: [], recentAutoAiAvoid: [], recentAiScenes: [], readAiSkip: () => ["skipped"], ratingOf: () => "explicit",
    aiHeatOf: (_, settings, pins, roll) => { assert(roll > 0, "each shot rolls its own level"); asked.push([settings.offGroups, [...pins]]); return { heat: "tease", exclude: ["too hot"], need: ["must have"] }; },
    lib: { byTag: { has: () => false, get: () => undefined } }, lex: { byTag: { get: () => undefined } }, SECTION_ORDER: ["env"],
    isCharacter: () => false, bringsCharacterLook: () => false, maxShownHeat() {}, shownHeatOfPrompt() {}, heatSubsOf() {},
    fetch: async (_, req) => { queries.push(JSON.parse(req.body)); return { ok: true, json: async () => ({ items: [] }) }; },
  });
  Object.assign(h.ctx.ui, { autoAiFill: true, autoAiFillOrder: "ai", autoAiFillN: 30 });
  Object.assign(h.ctx.settings, { samePerson: false, offGroups: ["pose:sex"] });
  await h.ctx.drawBatch(false, { n: 1 });
  assert.equal(JSON.stringify(asked), JSON.stringify([[["pose:sex"], ["pinned"]]]));
  assert.equal(queries[0].heat, "tease");
  assert.deepEqual(queries[0].need, ["must have"]);
  assert.deepEqual(queries[0].exclude, ["blocked", "skipped", "too hot"]);
  // 面板、字盒提示和疊印台走各自的請求，不能漏接。
  for (const [name, n] of [["app.js", 3], ["fuse.js", 1]]) {
    const url = new URL("../web6/" + name, import.meta.url);
    // 「補牌解析」帶過去的那份不是請求，不算（它的內容由 test_astra5_a_browser、test_replay_browser 檢查）。
    const text = readFileSync(existsSync(url) ? url : new URL("../web/" + name, import.meta.url), "utf8").replace(/\nfunction replayHandoff\([^]*?\n\}/, "");
    for (const part of ["fetch(\"/api/complete\"", "aiEraOf(lex, ", "heat: aiHeat.heat,", "need: aiHeat.need,", "ratingFree ? { pickedRating: ratingOf({ ...", "...aiHeat.exclude", "...castExclude(lex, "]) assert.equal(text.split(part).length - 1, n, `${name}: ${part}`);
  }
});

// 選「男」時 AI 補牌以前照樣補出女生（2026-12-24）：沒開的那個性別要送進 exclude。
const PEOPLE = [{ tag: "1girl", gate: "female" }, { tag: "skirt", gate: "female" }, { tag: "1boy", gate: "male" }, { tag: "beard", gate: "male" }, { tag: "hetero", gate: "any", needs: ["pair", "female", "male"] }, { tag: "beach", gate: "any" }];
const peopleLex = () => ({ data: { tags: PEOPLE }, byTag: new Map(PEOPLE.map((it) => [it.tag, it])) });
test("Smart Fill's cast filter follows the People setting but never fights a card you placed", () => {
  const lex = peopleLex();
  assert.deepEqual(cast.castExclude(lex, { boy: true }), ["1girl", "skirt", "hetero"]);
  assert.deepEqual(cast.castExclude(lex, { girl: true }), ["1boy", "beard", "hetero"]);
  assert.deepEqual(cast.castExclude(lex, { boy: true }, ["1girl"]), [], "池裡自己放了女生：不擋");
  assert.deepEqual(cast.castExclude(lex, { girl: true, boy: true }), []);
  assert.deepEqual(cast.castExclude(lex, {}), []);
  assert.deepEqual(cast.castOf(lex, ["1girl", "beach"]), { girl: true, boy: false });
  assert.equal(cast.castOf(lex, ["beach"]), null);
});
// 開了女或男，AI 補牌還補「沒有人物」，整張變成沒有人的風景圖（2026-12-27：女＋公園 20 手有 16 手）。
test("Smart Fill never empties the picture of people unless you placed No humans yourself", () => {
  const tags = [...PEOPLE, { tag: "no humans", gate: "any" }, { tag: "scenery", gate: "any" }];
  const lex = { data: { tags }, byTag: new Map(tags.map((it) => [it.tag, it])) };
  for (const who of [{ girl: true }, { boy: true }, { girl: true, boy: true }]) {
    const label = JSON.stringify(who);
    assert(cast.castExclude(lex, who, ["beach"]).includes("no humans"), label);
    assert(!cast.castExclude(lex, who, ["beach"]).includes("scenery"), label + "：風景跟人物不衝突，不擋");
    assert(!cast.castExclude(lex, who, ["no humans", "beach"]).includes("no humans"), label + "：自己放的不擋");
  }
  assert.deepEqual(cast.castExclude(lex, { girl: true }, ["1boy"]), ["no humans"], "兩邊的人都在場：只擋沒有人物");
  assert.deepEqual(cast.castExclude(lex, {}, ["beach"]), [], "兩邊都沒開：不擋");
});

function fillHarness(fetch, order = "ai") {
  const h = harness();
  const lex = peopleLex(), toasts = [];
  Object.assign(h.ctx, {
    recentAiFill: [], recentAutoAiAvoid: [], recentAiScenes: [], readAiSkip: () => [], ratingOf: () => "general", lex, fetch,
    lib: { byTag: { has: (t) => lex.byTag.has(t), get: (t) => lex.byTag.has(t) ? { item: lex.byTag.get(t) } : undefined } }, SECTION_ORDER: ["subject"],
    isCharacter: () => false, bringsCharacterLook: () => false, maxShownHeat() {}, shownHeatOfPrompt() {}, heatSubsOf() {}, toast: (s) => toasts.push(s),
  });
  Object.assign(h.ctx.ui, { autoAiFill: true, autoAiFillOrder: order, autoAiFillN: 5 });
  Object.assign(h.ctx.settings, { samePerson: false, girl: true, boy: true });
  return Object.assign(h, { toasts });
}
test("AI first follows the setting; engine first follows who was actually drawn", async () => {
  const asked = [];
  const ok = async (_, req) => { asked.push(JSON.parse(req.body).exclude); return { ok: true, json: async () => ({ items: [] }) }; };
  const a = fillHarness(ok);
  Object.assign(a.ctx.settings, { girl: false });
  await a.ctx.drawBatch(false, { n: 1 });
  assert(asked[0].includes("1girl") && !asked[0].includes("1boy"));
  const b = fillHarness(ok, "engine");
  b.ctx.drawWithSeed = () => ({ positive: "1girl", sections: { subject: ["1girl"] } });
  await b.ctx.drawBatch(false, { n: 1 });
  assert(asked[1].includes("beard") && !asked[1].includes("skirt"), "兩個性別都開、這張只有女生：不補男生的牌");
});
// 補牌面板單點一張之後，建議要照新的池子重算（2026-12-25）：以前單點的牌被當成上次的補牌排除掉，每次送出的都一樣。
// 直接拿 app.js、fuse.js 開面板那一段來跑，openPoolComplete 換成把選項留下來。
function panelOf(file) {
  const url = new URL("../web6/" + file, import.meta.url);
  const text = readFileSync(existsSync(url) ? url : new URL("../web/" + file, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const fuse = file === "fuse.js";
  const begin = text.indexOf(fuse ? '$("ai-fill-btn")?.addEventListener("click"' : '$("pool-ai-fill")?.addEventListener("click"');
  const close = fuse ? "\n  });\n" : "\n});\n";
  assert(begin > 0, file);
  const block = text.slice(begin, text.indexOf(close, begin) + close.length);
  const all = ["1girl", "beach", "old-ai", "sunset", "new"];
  const byTag = new Map(all.map((t) => [t, { tag: t, item: { tag: t } }]));
  const add = (_, pins, banned, tag) => ({ pinned: new Set([...pins, tag]), userBanned: banned });
  const sent = [], got = {}, filled = new Set(["old-ai"]);
  const start = ["1girl", "beach", "old-ai"];
  const ctx = {
    $: () => ({ addEventListener: (_, fn) => { got.click = fn; }, querySelectorAll: () => [] }),
    openPoolComplete: (_, options) => { got.panel = options; },
    data: {}, lib: { byTag }, lex: {}, settings: {}, bans: new Set(), weights: new Map(), english: false, orderedPins: false, poolNote: null,
    pool: new Set(start), bed: { pins: start, weights: {} }, aiFilled: filled, aiFilledFuse: filled, saveAiFilled() {}, saveAiFilledFuse() {},
    randomSeed: () => 1, ratingOf: () => "general", ratingBlocked: () => false, rankOk: () => true, cardOf: () => ({}), isCustomTag: () => false,
    aiHeatOf: () => ({ heat: "mixed", exclude: [] }), aiEraOf: () => "modern", aiContextTags: () => [], fuseAiContextTags: () => [], readAiSkip: () => [], castExclude: () => [],
    applyPin: add, pinFor: add, pinOpts: () => ({}), deps: () => ({}), flyInto() {}, commitPins() {}, poolUndoToast() {}, reducedMotion: () => true, t: (s) => s,
    placeCard: (bed, tag) => ({ bed: { ...bed, pins: [...bed.pins, tag] } }),
    pin: (tag) => ctx.pool.add(tag), place: (tag) => { ctx.bed = { ...ctx.bed, pins: [...ctx.bed.pins, tag] }; }, applyDeck: (deck) => { ctx.bed = { pins: deck.tags, weights: {} }; },
    fetch: async (_, req) => { sent.push(JSON.parse(req.body).tags); return { ok: true, json: async () => ({ items: [{ tag: "sunset" }, { tag: "new" }] }) }; },
  };
  vm.createContext(ctx);
  vm.runInContext(block, ctx);
  got.click();
  return { panel: got.panel, sent, filled, now: () => [...(fuse ? ctx.bed.pins : ctx.pool)], ask: () => got.panel.query({ section: "all", chain: true, limit: 12 }) };
}
for (const file of ["app.js", "fuse.js"]) {
  test(`Smart Fill panel (${file}): a card picked from the list feeds the next suggestions and survives a swap`, async () => {
    const p = panelOf(file);
    await p.ask();
    assert.deepEqual(p.sent[0], ["1girl", "beach"], "上次的補牌照舊不算進來");
    assert.equal(p.panel.onPickOne({ tag: "sunset" }), true);
    const next = await p.ask();
    assert.deepEqual(p.sent[1], ["1girl", "beach", "sunset"]);
    assert.deepEqual([...next.items].map((it) => it.tag), ["new"], "點過的不再列出來");
    assert.equal(p.panel.getAiCount(), 1, "剛點的不算在要換掉的那幾張");
    p.panel.onReplace([{ tag: "new" }]);
    assert.deepEqual(p.now(), ["1girl", "beach", "sunset", "new"], "只換掉上次那批");
    assert.deepEqual([...p.filled].sort(), ["new", "sunset"], "兩張都還有 AI 記號，清掉補牌清得到");
  });
  test(`Smart Fill panel (${file}): without a single pick, a swap still replaces the whole previous fill`, async () => {
    const p = panelOf(file);
    p.panel.onReplace([{ tag: "new" }]);
    assert.deepEqual(p.now(), ["1girl", "beach", "new"]);
    assert.deepEqual([...p.filled], ["new"]);
  });
}

// 補牌伺服器不回應，以前整個抽不了，按停也沒用。
const never = (calls) => (_, req) => new Promise((_, reject) => { calls.push(1); req.signal.addEventListener("abort", () => reject(new Error("abort"))); });
test("a silent Smart Fill times out once, then the whole batch draws without it", async () => {
  const calls = [], h = fillHarness(never(calls));
  const pending = h.ctx.drawBatch(false, { n: 3 });
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(h.records.length, 0);
  for (const [id, fn] of [...h.timers]) { h.timers.delete(id); fn(); }
  await h.drain(); await pending;
  assert.equal(calls.length, 1, "後面幾張不再各等一次");
  assert.equal(h.records.length, 3);
  assert.deepEqual(h.toasts, ["AI補牌沒有回應，先照常抽牌"]);
});
test("Stop releases a draw that is waiting for Smart Fill", async () => {
  const calls = [], h = fillHarness(never(calls)); h.wireControls();
  const pending = h.ctx.drawBatch(true, { n: 3 });
  for (let i = 0; i < 20; i++) await Promise.resolve();
  h.ctx.stopAll();
  await h.drain(); await pending;
  assert.equal(h.sent.length, 0);
  assert(!h.toasts.some((s) => s.includes("AI補牌")));
});

// 勾了群組的那幾段留給引擎照群組抽（2026-12-25）：AI 先補的牌算釘選，會把那一格佔滿。
test("AI first leaves the sections with a ticked card group to the engine", async () => {
  const asked = [];
  const run = async (order, more) => {
    const h = fillHarness(async (_, req) => { asked.push(JSON.parse(req.body).exclude); return { ok: true, json: async () => ({ items: [] }) }; }, order);
    for (const it of h.ctx.lex.data.tags) it.section = it.tag === "skirt" || it.tag === "beard" ? "clothing" : "env";
    h.ctx.drawWithSeed = () => ({ positive: "1girl", sections: { subject: ["1girl"] } });
    Object.assign(h.ctx, more);
    await h.ctx.drawBatch(false, { n: 1 });
    return asked.at(-1);
  };
  const group = (n) => ({ withGroupPools: (s) => ({ ...s, counts: { clothing: n }, groupPools: { clothing: ["skirt"] } }) });
  const plain = await run("ai", {});
  assert.deepEqual(plain, ["blocked"], "沒勾群組：照舊");
  assert.deepEqual(await run("ai", group(3)), ["blocked", "skirt", "beard"]);
  assert.deepEqual(await run("ai", group(0)), plain, "那一段 0 張：引擎不抽，照舊讓 AI 補");
  assert.deepEqual(await run("engine", group(3)), await run("engine", {}), "引擎先：照舊");
});

test("a yielded batch freezes its intent, model fields and pinned identity", async () => {
  const h = harness();
  const pending = h.ctx.drawBatch(true);
  h.ctx.settings.width = 1216;
  h.ctx.pool.add("late-pin"); h.ctx.bans.add("late-ban");
  await h.drain(); await pending;
  assert(h.records.every(r => r.settings.width === 832));
  assert(h.records.every(r => !r.pins.includes("late-pin") && !r.banned.includes("late-ban")));
  assert(h.ctx.shots.every(s => s.width === 832));
  assert(h.records.slice(1).every(r => r.pins.includes("identity") && r.banned.includes("other")));
  assert.deepEqual(h.sent, Array.from({ length: 12 }, (_, i) => "s" + (i + 1)));
  assert.deepEqual(h.nodes.map(n => n.id), Array.from({ length: 12 }, (_, i) => "s" + (i + 1)));
});

test("continuous generation with a count limit: a manual press starts the count and the last round only draws what is left", async () => {
  const h = harness();
  h.ctx.infinite = true;
  h.ctx.ui.loopMax = 10;
  h.ctx.loopSent = 7; // 上一趟剩下的數字：自己按的那一下從 0 算起
  let pending = h.ctx.drawBatch(true);
  await h.drain(); await pending;
  assert.equal(h.sent.length, 10, "12 per round is capped to the 10 that were set");
  assert.equal(h.ctx.loopSent, 10);
  h.ctx.ui.loopMax = 20;
  h.ctx.loopSent = 16;
  pending = h.ctx.drawBatch(true, { auto: true });
  await h.drain(); await pending;
  assert.equal(h.sent.length, 14, "an automatic round draws only the 4 left");
  assert.equal(h.ctx.loopSent, 20);
  h.ctx.infinite = false;
  pending = h.ctx.drawBatch(true);
  await h.drain(); await pending;
  assert.equal(h.sent.length, 26, "without continuous generation the limit does not apply");
});

test("rapid round requests run in order without interleaving seeded draws", async () => {
  const h = harness();
  h.ctx.settings.n = 8;
  const first = h.ctx.drawBatch(false);
  h.ctx.pool = new Set(["second-round"]);
  const second = h.ctx.drawBatch(false);
  await h.drain(); await Promise.all([first, second]);
  assert.equal(h.records.length, 16);
  assert(h.records.slice(0, 8).every(r => r.pins.includes("pinned") && !r.pins.includes("second-round")));
  assert(h.records.slice(8).every(r => r.pins.includes("second-round") && !r.pins.includes("pinned")));
});

test("a frame wait has a task fallback if the tab becomes hidden", async () => {
  const h = harness();
  const pending = h.ctx.drawBatch(false);
  await settle(h);
  assert(h.frames.size > 0);
  h.ctx.document.hidden = true;
  assert(h.timers.size > 0, "rAF alone can stall when the tab is hidden during its wait");
  for (let i = 0; i < 100; i++) {
    const timers = [...h.timers.values()]; h.timers.clear();
    for (const fn of timers) fn();
    await Promise.resolve();
  }
  await pending;
  assert.equal(h.records.length, 12);
  assert.equal(h.frames.size, 0);
});

test("stop during an unfinished round does not submit jobs or start queued rounds", async () => {
  const h = harness();
  const a = h.ctx.drawBatch(true), b = h.ctx.drawBatch(true);
  await settle(h);
  assert(h.records.length > 0 && h.records.length < 12);
  vm.runInContext("drawEpoch++", h.ctx);
  await h.drain(); await Promise.all([a, b]);
  assert.equal(h.sent.length, 0);
  assert(h.records.length < 12);
});

test("the actual idle-page Stop button cancels preparation before generation", async () => {
  const h = harness(); h.wireControls();
  h.ctx.renderGoBar();
  assert(!!!findText(h.wallBusy.children, "停"));
  const pending = h.ctx.drawBatch(true);
  await settle(h);
  // 「停」在「成品」那列（renderWallBusy），不在抽牌那排：那排印的時候一顆都不多，按鈕不會被擠到下一行。
  assert(!!!findText(h.bar.children, "停"), "The draw bar must not grow a Stop button while printing");
  const stop = findText(h.wallBusy.children, "停");
  assert(stop, "Stop must be available while draws are being prepared");
  stop.attrs.onclick();
  await h.drain(); await pending;
  assert.equal(h.sent.length, 0);
  assert(!!!findText(h.wallBusy.children, "停"));
});

test("reprinting an image adds nothing: AI fill and section counts sit out that round", async () => {
  const h = harness();
  const text = readFileSync(existsSync(new URL("../web6/app.js", import.meta.url)) ? new URL("../web6/app.js", import.meta.url) : new URL("../web/app.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const from = text.indexOf("const asPrinted = ");
  h.ctx.normTag = (s) => s.trim().toLowerCase();
  h.ctx.lib = { byTag: new Map([["pinned", {}], ["1boy", {}]]) };
  vm.runInContext(text.slice(from, text.indexOf("\n/**\n * 照這張再印（作品冊", from)), h.ctx);
  Object.assign(h.ctx.settings, { n: 4, counts: { env: 3, pose: 2 } });
  Object.assign(h.ctx.ui, { autoAiFill: true, autoAiFillN: 15, autoAiFillOrder: "ai" });
  let asked = 0;
  Object.assign(h.ctx, { fetch: async () => { asked++; throw new Error("offline"); }, genSeed: () => 7, recipeLive: { key: "", sent: false }, currentTriggerText: () => "Pinned, glow", poolExtras: () => "glow, moon gate" });
  const draw = h.ctx.drawWithSeed, triggers = [];
  h.ctx.drawWithSeed = (...a) => ({ ...draw(...a), positive: "pinned, 1boy, masterpiece", sections: { subject: ["pinned", "1boy"] } });
  const make = h.ctx.makeShot;
  h.ctx.makeShot = (drawn, seed, pins, snapshot, ...rest) => { triggers.push(snapshot.trigger); return make(drawn, seed, pins, snapshot, ...rest); };
  h.ctx.shots.push({ status: "done" });
  h.ctx.PRINTED = new Set(["done"]);
  h.ctx.printKey = () => "same";
  const pending = h.ctx.drawBatch(true);
  await h.drain(); const made = await pending;
  assert.equal(asked, 0, "AI fill is not asked");
  assert.deepEqual({ ...h.records[0].settings.counts }, { env: 0, pose: 0 });
  assert.deepEqual({ ...h.ctx.settings.counts }, { env: 3, pose: 2 }, "the user's own counts stay");
  assert.equal(made.length, 1, "a fixed seed prints one, not four copies");
  assert.equal(made[0].positive, "pinned, masterpiece", "cards the engine slipped in are taken out");
  assert.deepEqual(triggers, ["glow, moon gate"], "words already in the cards or trigger are sent once");
  assert.equal(h.sent.length, 1, "the first reprint is sent even though the original is still on the wall");
});

test("reprinting sends the recorded prompt word for word, until you change something", async () => {
  const text = readFileSync(existsSync(new URL("../web6/app.js", import.meta.url)) ? new URL("../web6/app.js", import.meta.url) : new URL("../web/app.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const from = text.indexOf("/** 合成池現在的牌（照順序）和份量");
  const ctx = vm.createContext({
    pool: new Set(["kimono", "nude"]), weights: new Map([["kimono", 1.2]]), settings: { rating: "explicit" }, RATINGS: ["general", "sensitive", "questionable", "explicit"],
    ratingOf: (s) => (s.ratingFree ? "explicit" : s.rating), lib: { byTag: new Map([["kimono", { item: "ok" }], ["nude", { item: "hot" }]]) },
    ratingBlocked: (item, r) => item === "hot" && r !== "explicit", parseWeighted: (x) => ({ tag: x.trim().replace(/^\((.+):[\d.]+\)$/, "$1") }), normTag: (x) => x.trim().toLowerCase(),
  });
  vm.runInContext(text.slice(from, text.indexOf("\n/**\n * 照這張再印（作品冊", from)) + "\nglobalThis.exact = exactOf; globalThis.asIs = poolAsIs;", ctx);
  const line = "1girl, (kimono:1.2), nude, nsfw, explicit, masterpiece";
  const recipe = { exact: line, pool: ctx.asIs() };
  assert.equal(ctx.exact(recipe), line, "untouched: word for word");
  ctx.settings.rating = "general";
  assert.equal(ctx.exact(recipe), "", "a lower content level follows today's rules");
  ctx.settings.ratingFree = true;
  assert.equal(ctx.exact(recipe), line, "No limit allows every word");
  ctx.weights.set("kimono", 1.4);
  assert.equal(ctx.exact(recipe), "", "a changed weight is used");
  ctx.weights.set("kimono", 1.2);
  ctx.pool = new Set(["nude", "kimono"]);
  assert.equal(ctx.exact(recipe), "", "a changed order is used");
  assert.equal(ctx.exact({ key: "" }), "", "old notes have no prompt");
});

test("waiting for ComfyUI is not reported as printing", () => {
  const h = harness(); h.wireControls();
  Object.assign(h.ctx.generator, { busy: true, pending: 3 });
  const said = () => h.ctx.goStatusText(true);
  assert.equal(said(), "印製中，還有 3 張");
  h.ctx.comfyHeld = true;
  assert.equal(said(), "等 ComfyUI 開好，還有 3 張");
  h.ctx.renderWallBusy();
  const key = h.wallBusy.dataset.key;
  h.ctx.comfyHeld = false;
  h.ctx.renderWallBusy();
  assert.notEqual(h.wallBusy.dataset.key, key, "the status line repaints when ComfyUI comes back");
});

test("the actual Escape handler cancels an idle-page draw round", async () => {
  const h = harness(); h.wireControls();
  const pending = h.ctx.drawBatch(true);
  await settle(h);
  h.ctx.onKey({ key: "Escape", target: { tagName: "BUTTON" } });
  await h.drain(); await pending;
  assert.equal(h.sent.length, 0);
  assert(h.records.length < 12);
});

/* ---------- 換掉這張重抽（reroll-card.js） ---------- */
const realData = JSON.parse(readFileSync(new URL("../web/lexicon.json", import.meta.url), "utf8"));
const realLex = engine.indexLexicon(realData);
const NONE = { feature: 0, pose: 0, clothing: 0, env: 0 };
const cardsIn = (d) => new Set(Object.values(d.sections).flat().filter((t) => isCard(realLex.byTag.get(t))));
const sectionOf = (t) => realLex.byTag.get(t).section;
const swapSettings = (raw) => engine.sanitizeSettings({ rating: "general", girl: true, boy: false, ...raw }, realData);
/** 引擎抽一手當成品；now：換牌時的設定。 */
function handOf(seed, raw = {}, pool = [], now = raw) {
  const d = drawWithSeed(realLex, swapSettings(raw), new Set(pool), new Set(HARD_BANNED), seed, { trace: true });
  const src = new Map(d.trace.kept.map((k) => [k.tag, k.source]));
  const tags = [...cardsIn(d)];
  return {
    seed, tags, banned: [...HARD_BANNED],
    settings: swapSettings({ ...now, eras: [d.era] }),
    mine: tags.filter((t) => pool.includes(t)),
    drawn: tags.filter((t) => !pool.includes(t)).map((tag) => ({ tag, src: src.get(tag) || "random" })),
  };
}
const quotaCards = (hand) => hand.drawn.map((d) => d.tag).filter((t) => sectionOf(t) !== "subject");
// 以前照原本的張數再抽一次，那一段早就滿了：純 AI 補（每段 0 張）97% 換不掉（2026-12-27）。
for (const [name, now] of [["Smart Fill only (0 per section)", { counts: NONE }], ["default counts", {}], ["3 per section", { counts: { feature: 3, pose: 3, clothing: 3, env: 3 } }]]) {
  test(`Swap this card (${name}): nearly always finds another card of the same section and keeps the rest`, () => {
    let tried = 0, stuck = 0;
    for (const seed of [11, 222, 3333]) {
      const hand = handOf(seed, {}, ["red hair"], now);
      for (const tag of quotaCards(hand)) {
        tried += 1;
        const got = rerollOne(realLex, { ...hand, tag });
        if (!got) { stuck += 1; continue; }
        const after = cardsIn(got.drawn);
        const added = [...after].filter((t) => !hand.tags.includes(t));
        const lost = hand.tags.filter((t) => !after.has(t));
        assert(lost.includes(tag), `${tag} 還在`);
        assert(after.has("red hair"), `換 ${tag} 把自己選的牌換掉了`);
        assert(added.length && added.every((t) => sectionOf(t) === sectionOf(tag)), `${tag} → ${added.join("、")}：塞了別段的牌`);
        assert.deepEqual([...got.src.keys()].sort(), added.sort(), "新牌都有來歷");
        // 一起走的只能是帶它進來、或它帶進來的那一串。
        const chain = (t, out = new Set()) => { const it = realLex.byTag.get(t); for (const d of [...(it.implies || []), ...(it.bind || [])]) if (!out.has(d)) { out.add(d); chain(d, out); } return out; };
        const tops = lost.filter((t) => t === tag || chain(t).has(tag));
        assert(lost.every((t) => tops.includes(t) || tops.some((p) => chain(p).has(t))), `換 ${tag}，不相干的牌掉了：${lost.join("、")}`);
      }
    }
    assert(tried > 50 && stuck / tried < 0.05, `${stuck}/${tried} 換不掉`);
  });
}
test("Swap this card: cards that came together leave together, your own cards never do", () => {
  const base = { settings: swapSettings({ counts: NONE }), banned: [...HARD_BANNED], seed: 7 };
  const cards = ["1girl", "solo", "jeans", "pants", "long hair", "classroom", "indoors"];
  const drawn = (own) => cards.filter((t) => !own.includes(t)).map((tag) => ({ tag, src: tag === "pants" || tag === "indoors" ? "implies" : "ai" }));
  const swap = (tag, own = []) => cardsIn(rerollOne(realLex, { ...base, mine: own, drawn: drawn(own), tag }).drawn);
  for (const tag of ["jeans", "pants"]) {
    const after = swap(tag);
    assert(!after.has("jeans") && !after.has("pants"), `換 ${tag}：牛仔褲和它帶的長褲一起走`);
    assert(["1girl", "solo", "long hair", "classroom", "indoors"].every((t) => after.has(t)));
  }
  assert(swap("pants", ["jeans"]).has("jeans"), "牛仔褲是自己選的：留著");
  assert.equal(rerollOne(realLex, { ...base, mine: [], drawn: drawn([]), tag: "solo" }), null, "只開女生的單人圖：單人沒有別張可以換");
});
