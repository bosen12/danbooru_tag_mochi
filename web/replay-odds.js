/**
 * 查機率：同一手起手牌補很多手，看想要的牌下一手多常抽到；從現在往後連抽 20 次，抽不抽得到、第幾次先抽到；拿掉哪張手牌影響最大。
 * 獨立頁用（replay.html），父頁要自己載 replay-odds.css。
 *
 *   mountOdds(root, { tags, seed, rating, heat, mode, exclude, memory, count }, { en, image, find, nameOf, past, engine }) → { stop(), dispose() }
 *
 * image、find、nameOf 就是 replay-hand.js 的 hand.image／find／nameOf。
 * memory 是從墨池帶來的最近抽過什麼，每一手、每一串都從它開始；past { size, on, set(on) } 是「照我最近抽的／從頭開始」。
 * count 是墨池真的會放幾張：多補的備用牌伺服器不送，機率才不會偏高。engine：引擎先，墨池那時不用「避開重複」。
 * 每一手抽到哪些牌都留著，機率在這裡數：換一張牌查、同時查好幾張，都不用重抽。
 *
 * 連抽只跑使用者現在設定的那一邊：單張牌兩邊幾乎一樣，並排看不出東西（2026-12-25 實測）；
 * 開關真正的差別在整手牌會不會重複，另外放在「開和關差在哪」，按了才抽另一邊。
 */
import { avoidRepeats, onAvoidChange } from "./hand-memory.js";
import { calm, count, drop, DUR, EASE, flip, grow, leave, ripple, rise, swap } from "./replay-motion.js";

const FIRST = 200; // 一開始抽幾手；「再抽」也是這麼多
const DROP = 100; // 拿掉一張手牌之後各抽幾手
const DROP_MAX = 8;
const CHAINS = 40; // 連抽：一批跑幾串
const ROUNDS = 20;
const ROUNDS_MAX = 30;
const PAIRS_MIN = 10; // 關、開都抽完幾串才比
const TILES = 200; // 格子圖最多畫幾手
const LIST_STEP = 60;
const WANT_MAX = 6;
const INVITES = 5; // 還沒挑牌時，舞台上擺幾張最常抽到的
const LIST_EVERY = 650; // 抽牌中清單最快多久重排一次：比換位的動畫長，才不會抖
const ALL = "*"; // 焦點是「全部同時有」
const BUSY_WAIT = 1500;
const BUSY_TRIES = 40;

const TEXT = {
  zh: {
    title: "查機率",
    help: "怎麼算的",
    helpList: [
      ["真的去抽", "用跟墨池一樣的補牌規則，把這手牌補很多次（每手補 {n} 張），數想要的牌出現在幾手裡。"],
      ["每次都不一樣", "抽籤本來就有運氣，所以旁邊寫大概的範圍。抽越多手，範圍越小。"],
      ["是誰帶來的", "一次拿掉一張手牌再抽，看機率掉多少。掉最多的那張，就是把它帶來的牌。"],
      ["接下來 20 次", "從現在往後連抽，抽 40 串，每一串都記得自己前面抽過的牌，看有幾串抽到、第幾次先抽到。40 串的誤差最多大約 15 個百分點，再抽一批會更準。"],
      ["照我最近抽的", "先帶著你在墨池最近抽過的牌，跟你現在按下去的下一手一樣會避開它們。選「從頭開始」就當作什麼都沒抽過。"],
    ],
    close: "關閉",
    hand: "手牌",
    more: `再抽 ${FIRST} 手`,
    stop: "停止",
    retry: "再試一次",
    done: (n) => `已抽 ${n} 手`,
    drawing: (n, all) => `抽牌中 ${n}／${all} 手`,
    dropping: (n, all) => `比較手牌中 ${n}／${all} 手`,
    chaining: (n, all) => `往後連抽中 ${n}／${all} 手`,
    waiting: "上一份還在收尾，等它結束就接著抽…",
    want: "想抽到的牌",
    wantNone: "從牌的清單挑一張，這裡會寫它多常抽到。",
    drop: (n) => `不查「${n}」`,
    all: "同一手全部都有",
    past: "避開重複從哪裡算起",
    pastOn: (n) => `照我最近抽的 ${n} 手`,
    pastOff: "從頭開始",
    ofNext: (hit, n) => `下一次就抽到：試 ${n} 手，中 ${hit} 手`,
    of: (hit, n) => `${n} 手裡有 ${hit} 手抽到`,
    ofAll: (hit, n) => `${n} 手裡有 ${hit} 手同時抽到這幾張`,
    range: (a, b) => `大概在 ${a}～${b} 之間`,
    never: (n, p) => `${n} 手都沒有抽到，機率應該低於 ${p}`,
    every: (n) => `平均每 ${n} 手抽到 1 次`,
    unknown: "補牌模型沒學過這張牌，不會補出來。",
    tiles: "每一格是一手，亮的那幾格有抽到。",
    list: "每張牌的機率",
    find: "找牌：中文或英文",
    inHand: "在手牌裡",
    listNone: (q) => `找不到「${q}」。`,
    listWait: "抽出第一手就會排在這裡。",
    listMore: "再列一些",
    why: "是哪張手牌帶來的",
    whyWait: "主要的抽完之後，會一張一張拿掉手牌來比。",
    whyOne: "手牌只有一張，沒有可以比的。",
    whyPick: "先挑一張想抽到的牌。",
    now: "現在",
    without: (n) => `拿掉「${n}」`,
    less: (p) => `少 ${p}`,
    extra: (p) => `多 ${p}`,
    even: "差不多",
    whyMain: (n) => `主要是「${n}」帶來的。`,
    whyBoth: (list) => `${list.map((n) => `「${n}」`).join("和")}都很重要，少一張就掉很多。`,
    whyNever: "現在這手牌抽不到它，拿掉哪一張也一樣。",
    whyNone: "拿掉哪一張都差不多，不是單靠某一張手牌帶來的。",
    whyMore: `手牌太多，只比前 ${DROP_MAX} 張。`,
    after: (n) => `接下來 ${n} 次`,
    afterLead: { on: "從你現在的紀錄往後連抽，每一次都會避開前面出過的牌。", off: "從頭開始往後連抽，每一次都會避開前面出過的牌。" },
    rounds: "連抽幾次",
    go: "開始連抽",
    goMore: "再抽一批，更準",
    takes: (s) => `大約 ${s}`,
    secs: (n) => `${n} 秒`,
    mins: (n) => `${n} 分鐘`,
    sideLong: { off: "避開重複：關", on: "避開重複：開" },
    setting: { off: "你現在「避開重複」是關的，這裡就照關的算。", on: "你現在「避開重複」是開的，這裡就照開的算。", engine: "你在墨池選的是引擎先：底牌每次重抽，這裡只用池中的牌起手，當參考就好。" },
    diff: "開和關差在哪",
    diffLead: "「避開重複」擋的是整手牌重複，所以這裡比整手牌，不看單張。",
    diffWait: "要另外把「避開重複」關著和開著都抽過才比得出來。",
    diffGo: "兩邊都抽來比",
    diffFew: (n) => `關和開都抽完至少 ${n} 串才比得出來。`,
    diffBig: "跟前面某一手有超過一半的牌相同",
    diffOf: (hit, n) => `${n} 手裡有 ${hit} 手`,
    diffLess: "開著比較不會抽到同一套。",
    diffExtra: "這次開著反而比較常抽到同一套。",
    diffEven: "這次差不多。輪數多一點、再抽一批，會更清楚。",
    diffSame: "這組牌不套用「避開重複」，開和關抽到的牌完全一樣。手牌指定了地點時常會這樣，會優先維持場景。",
    diffSoon: "這幾輪開和關抽到的牌都一樣，多抽幾輪再看。",
    closest: { off: "關著時最像的兩手", on: "開著時最像的兩手" },
    sameN: (n, all) => `${all} 張裡 ${n} 張相同`,
    handN: (n) => `第 ${n} 手`,
    sameList: (list) => `相同的牌：${list.join("、")}`,
    sameNone: "沒有相同的牌",
    once: (n) => `${n} 次內至少抽到一次`,
    onceOf: (hit, n) => `${n} 串裡有 ${hit} 串抽到`,
    times: (n) => `${n} 次`,
    mean: (n) => `${n} 次裡平均出現`,
    firstAt: (n) => `${n} 次`,
    firstLate: (n) => `超過 ${n} 次`,
    first: "通常要抽幾次才會中",
    again: (p) => `上一次剛出過，下一次又出現的機率 ${p}。`,
    chart: "第幾次",
    chartNow: (n) => `抽到第 ${n} 次為止`,
    chartOne: (p) => `單看這一次 ${p}`,
    keyLine: "到這次為止至少抽到一次",
    keyBar: "單看那一次的機率",
    slider: "看抽到第幾次",
    errNet: "連不到墨池的伺服器。請確認它開著，再試一次。",
    errInput: "模型無法用這組牌開始，請回去再選一張它認得的牌，例如雨或夜晚。",
    errBusy: "另一份還在算，請稍後再試。",
    errRun: "沒有抽成功。請再試一次；還是不行就重開墨池伺服器。",
  },
  en: {
    title: "Draw odds",
    help: "How this works",
    helpList: [
      ["Real draws", "Your hand is filled many times with Mochi’s own rules ({n} cards each time). We count how many of those hands contain the card you want."],
      ["Luck is part of it", "Draws are random, so each figure comes with a likely range. More hands make the range narrower."],
      ["Where it comes from", "One of your cards is removed at a time. The one that lowers the odds most is the one bringing the card in."],
      ["Next 20 draws", "Forty series are drawn forward from now. Each one remembers its own earlier cards, and we count how many get the card and on which draw. With 40 series a figure can be off by up to about 15 points; another batch narrows it."],
      ["From my last hands", "Starts with the cards you recently drew in Mochi and avoids them, just like your next draw there. Start fresh ignores them."],
    ],
    close: "Close",
    hand: "Your hand",
    more: `Draw ${FIRST} more`,
    stop: "Stop",
    retry: "Try again",
    done: (n) => `${n} hands drawn`,
    drawing: (n, all) => `Drawing ${n} / ${all}`,
    dropping: (n, all) => `Comparing your cards ${n} / ${all}`,
    chaining: (n, all) => `Drawing series ${n} / ${all}`,
    waiting: "The previous run is still finishing. Drawing starts right after…",
    want: "Cards you want",
    wantNone: "Pick a card from the list to see how often it turns up.",
    drop: (n) => `Stop checking “${n}”`,
    all: "All in the same hand",
    past: "Where Avoid repeats starts from",
    pastOn: (n) => `From my last ${n} ${n === 1 ? "hand" : "hands"}`,
    pastOff: "Start fresh",
    ofNext: (hit, n) => `On your very next draw: ${hit} of ${n} tries`,
    of: (hit, n) => `In ${hit} of ${n} hands`,
    ofAll: (hit, n) => `All of them together in ${hit} of ${n} hands`,
    range: (a, b) => `Likely between ${a} and ${b}`,
    never: (n, p) => `Not once in ${n} hands, so probably below ${p}`,
    every: (n) => `About once every ${n} hands`,
    unknown: "The fill model never learned this card, so it won’t be drawn.",
    tiles: "Each square is one hand. Lit squares have the card.",
    list: "Odds for every card",
    find: "Find a card",
    inHand: "in your hand",
    listNone: (q) => `No match for “${q}”.`,
    listWait: "Cards appear here after the first hand.",
    listMore: "Show more",
    why: "Which of your cards brings it",
    whyWait: "After the main draws, your cards are removed one at a time to compare.",
    whyOne: "There is only one card in your hand, so nothing to compare.",
    whyPick: "Pick a card you want first.",
    now: "Now",
    without: (n) => `Without “${n}”`,
    less: (p) => `${p} lower`,
    extra: (p) => `${p} higher`,
    even: "similar",
    whyMain: (n) => `Mostly brought in by “${n}”.`,
    whyBoth: (list) => `${list.map((n) => `“${n}”`).join(" and ")} all matter: remove any one and the odds drop sharply.`,
    whyNever: "This hand doesn’t draw it, and removing a card doesn’t change that.",
    whyNone: "Removing any one card changes little, so no single card brings it.",
    whyMore: `Only your first ${DROP_MAX} cards are compared.`,
    after: (n) => `Next ${n} draws`,
    afterLead: { on: "Drawn forward from your current history. Each draw avoids cards that came before it.", off: "Drawn forward from a fresh start. Each draw avoids cards that came before it." },
    rounds: "Draws",
    go: "Draw the series",
    goMore: "Draw more to refine",
    takes: (s) => `About ${s}`,
    secs: (n) => `${n} s`,
    mins: (n) => `${n} min`,
    sideLong: { off: "Avoid repeats: off", on: "Avoid repeats: on" },
    setting: { off: "Avoid repeats is off in Mochi, so these figures are for off.", on: "Avoid repeats is on in Mochi, so these figures are for on.", engine: "Mochi is set to Engine first: its base hand changes every draw. This starts from your pool only, so treat it as a guide." },
    diff: "What Avoid repeats changes",
    diffLead: "Avoid repeats works on whole hands, so this compares whole hands instead of single cards.",
    diffWait: "This needs series drawn with Avoid repeats both off and on.",
    diffGo: "Draw both to compare",
    diffFew: (n) => `At least ${n} finished series on each side are needed to compare.`,
    diffBig: "share more than half their cards with an earlier hand",
    diffOf: (hit, n) => `${hit} of ${n} hands`,
    diffLess: "With it on, you get the same set less often.",
    diffExtra: "This time the same set came up more often with it on.",
    diffEven: "About the same this time. More rounds or another batch will make it clearer.",
    diffSame: "Avoid repeats is not applied to this hand: on and off draw exactly the same cards. This often happens when your hand names a place, because keeping the scene comes first.",
    diffSoon: "On and off drew the same cards in these few rounds. Try more rounds.",
    closest: { off: "Closest two hands when off", on: "Closest two hands when on" },
    sameN: (n, all) => `${n} of ${all} cards the same`,
    handN: (n) => `Hand ${n}`,
    sameList: (list) => `Same cards: ${list.join(", ")}`,
    sameNone: "No cards in common",
    once: (n) => `At least once in ${n} draws`,
    onceOf: (hit, n) => `${hit} of ${n} series got it`,
    times: (n) => `${n}×`,
    mean: (n) => `Average appearances in ${n} draws`,
    firstAt: (n) => `Draw ${n}`,
    firstLate: (n) => `After ${n}`,
    first: "Usual first hit",
    again: (p) => `Right after it appears, the chance it comes up again is ${p}.`,
    chart: "Draw",
    chartNow: (n) => `By draw ${n}`,
    chartOne: (p) => `${p} on that draw alone`,
    keyLine: "At least once by then",
    keyBar: "Chance on that draw alone",
    slider: "Draw number",
    errNet: "Can’t reach the Mochi server. Make sure it is running, then try again.",
    errInput: "The model can’t start from these cards. Go back and add one it recognizes, such as rain or night.",
    errBusy: "Another run is still going. Try again shortly.",
    errRun: "The draw failed. Try again, or restart the Mochi server if it keeps failing.",
  },
};

function fill(node, attrs, kids) {
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...kids.filter((x) => x != null));
  return node;
}
const h = (tag, attrs, ...kids) => fill(document.createElement(tag), attrs, kids);
const svg = (tag, attrs, ...kids) => fill(document.createElementNS("http://www.w3.org/2000/svg", tag), attrs, kids);

/** 機率滾到新的值；字串（樣本不夠、在手牌裡）直接換。兩種共用一格時換一個節點，滾到一半的數字不會蓋掉字。 */
function figure(node, value) {
  const kind = typeof value;
  if (node.dataset.kind !== kind) {
    node.dataset.kind = kind;
    node.replaceChildren(document.createElement("span"));
  }
  if (kind === "number") count(node.firstChild, value, pct, DUR.long);
  else swap(node.firstChild, value);
}

/** hit／n 的 95% 範圍（Wilson）：只抽幾十手、機率接近 0 或 1 時也不會跑出界。 */
export function range95(hit, n) {
  if (!n) return [0, 1];
  const z2 = 1.96 ** 2;
  const p = hit / n;
  const mid = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (1.96 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

/** 百分比的字：小於 10% 留一位小數，抽到過就不寫成 0%，沒抽滿不寫成 100%。 */
export function pct(p) {
  const v = p * 100;
  if (v > 0 && v < 0.1) return "<0.1%";
  if (v < 100 && v > 99) return ">99%";
  return `${v > 0 && v < 9.95 ? v.toFixed(1).replace(/\.0$/, "") : Math.round(v)}%`;
}

/** 兩個比例的差夠不夠大：差距小於抽籤的誤差時，不說誰高誰低。 */
export function differs(a, n, b, m) {
  if (!n || !m) return false;
  const [p, q] = [a / n, b / m];
  const all = (a + b) / (n + m);
  return Math.abs(p - q) > 1.96 * Math.sqrt(all * (1 - all) * (1 / n + 1 / m));
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });
}

let kept = []; // 使用者挑過的目標：換手牌、換起點重抽時留著，才能比

export function mountOdds(root, request, { en = false, image = null, find = () => [], nameOf = (t) => t, past = null, engine = false } = {}) {
  const T = en ? TEXT.en : TEXT.zh;
  const own = new Set(request.tags);
  const dropped = request.tags.length > 1 ? request.tags.slice(0, DROP_MAX) : [];
  // 每一份：抽到的每一手 { chain, turn, has: Set }
  const base = [];
  const without = new Map(dropped.map((t) => [t, []]));
  const chains = { off: [], on: [] };
  let known = null; // 模型認得的牌；還沒收到是 null
  let want = kept.filter((t) => !own.has(t)); // 想抽到的牌
  let auto = !want.length; // 現在這張是自動挑的，使用者一選就換掉
  let focus = want.at(-1) || ""; // 看哪一張（或 ALL）
  let depth = 0; // 往後連抽幾次
  let look = 0; // 圖上停在第幾次
  let ctl = null;
  let plan = null; // { kind, got, all }
  let waiting = false;
  let error = "";
  let again = null; // 出錯後「再試一次」要做什麼
  let speed = 0; // 每秒幾手
  let limit = LIST_STEP;
  const mine = () => (!engine && avoidRepeats() ? "on" : "off"); // 單張牌的數字算哪一邊：跟著使用者的開關
  const closest = { off: new Map(), on: new Map() }; // 一串 → 整手比對的結果；抽完的串不會再變，算一次就好

  let holdUntil = 0;

  /* ---------- 骨架 ---------- */

  const button = (cls, text, onclick) => h("button", { class: `ro-btn ${cls}`, type: "button", onclick }, text);
  const art = (tag) => h("span", { class: "ro-pic", "aria-hidden": "true" }, h("span", {}, [...nameOf(tag)][0]), image?.(tag));
  const moreBtn = button("ro-main", T.more, () => !ctl && run(drawMore));
  const stopBtn = button("", T.stop, stop);
  const status = h("p", { class: "ro-status", role: "status" });
  const errText = h("span", {});
  const errBox = h("div", { class: "ro-error", role: "alert", hidden: true }, errText, button("", T.retry, () => !ctl && again && run(again)));
  const help = h("dialog", { class: "ro-sheet", "aria-label": T.help }, h("div", { class: "ro-sheetbar" }, h("strong", {}, T.help), button("", T.close, () => help.close())), ...T.helpList.map(([name, text]) => h("p", {}, h("b", {}, name), " · ", text.replace("{n}", request.count || request.fill?.limit || 19))));
  help.addEventListener("click", (e) => {
    if (e.target !== help) return;
    const r = help.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) help.close();
  });

  const wantBox = h("div", { class: "ro-wants", role: "group", "aria-label": T.want });
  const wantNone = h("p", { class: "ro-none" }, T.wantNone);
  const invites = h("div", { class: "ro-invites", role: "group", "aria-label": T.want });
  const water = h("div", { class: "ro-water", "aria-hidden": "true" }, h("div", { class: "ro-level" }));
  const bigPic = h("div", { class: "ro-bigpic" });
  const bigName = h("h3", {});
  const bigNum = h("span", {});
  const bigUnit = h("span", { class: "ro-unit" });
  const big = h("p", { class: "ro-big" }, bigNum, bigUnit);
  const bigOf = h("p", { class: "ro-of" });
  const bigNote = h("p", { class: "ro-small" });
  const tiles = h("div", { class: "ro-tiles", "aria-hidden": "true" });
  const hero = h("div", { class: "ro-hero" }, bigPic, h("div", { class: "ro-herotext" }, bigName, big, bigOf, bigNote), h("div", { class: "ro-tilebox" }, tiles, h("p", { class: "ro-small" }, T.tiles)));

  const search = h("input", { class: "ro-input", type: "search", placeholder: T.find, "aria-label": T.find, autocomplete: "off", spellcheck: "false", oninput: () => ((limit = LIST_STEP), paintList(2)) });
  const list = h("ul", { class: "ro-list" });
  const marker = h("div", { class: "ro-marker", "aria-hidden": "true" });
  // 手指或滑鼠在清單上時不換名次：正要按的那一列不能跑掉。停下來一會兒、或離開之後才排。
  const hold = (ms) => () => (holdUntil = performance.now() + ms);
  const scroller = h("div", { class: "ro-scroll", onpointermove: hold(1200), onpointerdown: hold(1200), onpointerleave: hold(400) }, marker, list);
  const listNone = h("p", { class: "ro-none" });
  const listMore = button("ro-more", T.listMore, () => ((limit += LIST_STEP), paintList(2)));
  const rows = new Map(); // tag → 清單那一列：留著重用，數字變了不必重抓圖

  const whyText = h("p", { class: "ro-verdict" });
  const whyList = h("ul", { class: "ro-why" });
  const whyNote = h("p", { class: "ro-small" }, request.tags.length > DROP_MAX ? T.whyMore : "");

  const roundsIn = h("input", { class: "ro-input ro-rounds", id: "ro-rounds", type: "number", inputmode: "numeric", min: "2", max: String(ROUNDS_MAX), step: "1", value: String(ROUNDS), oninput: paintAfter, onchange: () => ((roundsIn.value = String(rounds())), paintAfter()) });
  const afterName = h("h3", {});
  const goBtn = button("ro-main", T.go, () => !ctl && run(drawNext));
  const takes = h("span", { class: "ro-small" });
  const fact = (cls) => {
    const [value, name, note] = [h("b", {}), h("span", {}), h("small", {})];
    return { value, name, note, node: h("div", { class: `ro-fact ${cls}` }, value, name, note) };
  };
  const [onceFact, meanFact, firstFact] = [fact("ro-once"), fact(""), fact("")];
  const facts = h("div", { class: "ro-facts" }, onceFact.node, meanFact.node, firstFact.node);
  const mark = h("div", { class: "ro-mark", "aria-hidden": "true" }, h("i", {}));
  const plot = svg("svg", { class: "ro-plot", viewBox: "0 0 600 200", preserveAspectRatio: "none", "aria-hidden": "true", onclick: (e) => {
    const box = plot.getBoundingClientRect();
    setLook(Math.ceil(((e.clientX - box.left) / box.width) * depth));
  } });
  const axisTop = h("span", { class: "ro-top" }, "100%");
  const slider = h("input", { class: "ro-slider", type: "range", min: "1", step: "1", "aria-label": T.slider, oninput: () => setLook(Number(slider.value)) });
  const axis = h("div", { class: "ro-axis", "aria-hidden": "true" });
  const readName = h("strong", {});
  const readValue = h("b", {});
  const readOne = h("span", { class: "ro-small" });
  const readout = h("p", { class: "ro-readout" }, readName, readValue, readOne);
  const setting = h("p", { class: "ro-small" });
  const chart = h("div", { class: "ro-chart" }, readout, h("div", { class: "ro-plotbox" }, axisTop, plot, mark), slider, axis,
    h("p", { class: "ro-key ro-small" }, h("span", { "data-key": "line" }, T.keyLine), h("span", { "data-key": "bar" }, T.keyBar)));
  const afterBody = h("div", { class: "ro-afterbody", hidden: true }, facts, chart, setting);

  const diffText = h("p", { class: "ro-verdict" });
  const diffBtn = button("ro-diffgo", T.diffGo, () => !ctl && run(drawDiff));
  const diffBody = h("div", { class: "ro-diffbody", hidden: true });

  // 三段說明都是左邊標題、右邊內容；還沒有內容時右邊不佔位置，只剩一行字。
  const whySec = h("section", { class: "ro-box ro-whybox", "aria-label": T.why }, h("div", { class: "ro-side-head" }, h("h3", {}, T.why), whyText, whyNote), whyList);
  const afterSec = h("section", { class: "ro-box ro-after", "aria-labelledby": "ro-next" }, h("div", { class: "ro-side-head" }, fill(afterName, { id: "ro-next" }, []), h("p", { class: "ro-small" }, T.afterLead[past?.on ? "on" : "off"]), h("div", { class: "ro-afterbar" }, h("label", { for: "ro-rounds" }, T.rounds), roundsIn, goBtn, takes)), afterBody);
  const diffSec = h("section", { class: "ro-box ro-diff", "aria-label": T.diff }, h("div", { class: "ro-side-head" }, h("h3", {}, T.diff), h("p", { class: "ro-small" }, T.diffLead), diffText, diffBtn), diffBody);

  // 照最近抽過的算，還是當作什麼都沒抽過：從墨池帶了紀錄來才有。切了就用同一手牌重抽。
  const pastBox = past && h("div", { class: "ro-past", role: "group", "aria-label": T.past }, ...[true, false].map((on) =>
    h("button", { type: "button", "aria-pressed": String(past.on === on), onclick: () => past.on !== on && past.set(on) }, on ? T.pastOn(past.size) : T.pastOff)));

  const panel = h("section", { class: "ro", lang: en ? "en" : "zh-Hant", "aria-labelledby": "ro-title" },
    h("header", { class: "ro-head" },
      h("h2", { id: "ro-title" }, T.title),
      h("div", { class: "ro-hand", role: "group", "aria-label": T.hand }, h("span", { class: "ro-label" }, T.hand), ...request.tags.map((t) => h("span", { class: "ro-chip", "data-seed": t }, art(t), nameOf(t)))),
      pastBox,
      h("div", { class: "ro-bar" }, moreBtn, stopBtn, status),
      button("ro-help", T.help, () => help.showModal()),
      h("div", { class: "ro-tide", "aria-hidden": "true" }, h("i", {}), h("b", {}))),
    errBox,
    h("div", { class: "ro-cols" },
      h("div", { class: "ro-left" },
        h("section", { class: "ro-box ro-want", "aria-label": T.want }, water, h("div", { class: "ro-wanthead" }, h("h3", {}, T.want), wantBox), h("div", { class: "ro-stage" }, h("div", { class: "ro-invite" }, wantNone, invites), hero)),
        afterSec,
        whySec,
        diffSec),
      h("section", { class: "ro-box ro-listbox", "aria-label": T.list }, h("h3", {}, T.list), search, listNone, scroller, listMore)),
    help);
  root.replaceChildren(panel);

  /* ---------- 抽牌 ---------- */

  /** 送出幾組，每收到一手就呼叫 onHand(第幾組, { chain, turn, has })。 */
  async function draw(runs, onHand, signal) {
    const body = JSON.stringify({ ...request, runs });
    let response;
    for (let i = 0; ; i++) {
      try {
        response = await fetch("/api/complete/odds", { method: "POST", headers: { "Content-Type": "application/json" }, body, signal });
      } catch (err) {
        if (signal.aborted) throw err;
        throw Error(T.errNet);
      }
      if (response.status !== 429) break;
      if (i >= BUSY_TRIES) throw Error(T.errBusy);
      waiting = true;
      paintBar();
      await sleep(BUSY_WAIT, signal);
    }
    waiting = false;
    if (!response.ok || !response.body) throw Error(T.errRun);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    let done = false;
    let first = 0;
    let since = 0;
    while (true) {
      let got;
      try {
        got = await reader.read();
      } catch (err) {
        if (signal.aborted) throw err;
        throw Error(T.errNet);
      }
      if (got.done) break;
      const lines = (rest + got.value).split("\n");
      rest = lines.pop();
      for (const line of lines) {
        const row = JSON.parse(line);
        if (Array.isArray(row)) {
          // 從第一手算到最後一手：不算開行程、讀模型那一兩秒，估時間才準。
          if (first) speed = ++since / Math.max(0.2, (performance.now() - first) / 1000);
          else first = performance.now();
          onHand(row[0], { chain: row[1], turn: row[2], has: new Set(row[3]) });
        } else if (row.known) known = new Set(row.known);
        else if (row.error) throw Error(row.error === "no_model_input" ? T.errInput : T.errRun);
        else if (row.done) done = true;
      }
      refresh();
    }
    if (!done) throw Error(T.errRun); // 送到一半斷掉
  }

  async function run(job) {
    if (ctl) return;
    const mine = (ctl = new AbortController());
    error = "";
    again = job;
    paintBar();
    try {
      await job(mine.signal);
    } catch (err) {
      if (ctl !== mine) return;
      error = err?.message || T.errRun;
    }
    if (ctl !== mine) return;
    ctl = plan = null;
    waiting = false;
    paint();
  }

  const next = (hands) => hands.reduce((n, x) => Math.max(n, x.chain + 1), 0); // 停過再抽：從沒用過的種子接著抽

  /** 下一手：各自獨立的 200 手，都從同一份記憶開始。 */
  async function drawMain(signal) {
    plan = { kind: "drawing", got: 0, all: FIRST };
    paintBar();
    await draw([{ tags: request.tags, chains: FIRST, from: next(base), avoid: mine() === "on" }], (_n, hand) => (base.push(hand), plan.got++), signal);
  }

  async function drawDrops(signal) {
    const todo = dropped.filter((t) => without.get(t).length < DROP);
    if (!todo.length) return;
    plan = { kind: "dropping", got: 0, all: todo.length * DROP };
    for (const t of todo) without.set(t, []);
    await draw(todo.map((t) => ({ tags: request.tags.filter((x) => x !== t), chains: DROP, avoid: mine() === "on" })), (n, hand) => (without.get(todo[n]).push(hand), plan.got++), signal);
  }

  /** 剛打開：下一手、接下來 20 次、是哪張手牌帶來的，一段一段抽。停過、斷過再試一次，從還沒抽的那段接著抽。 */
  async function drawFirst(signal) {
    if (base.length < FIRST) await drawMain(signal);
    if (!chains[mine()].length) await drawNext(signal);
    await drawDrops(signal);
  }

  async function drawMore(signal) {
    await drawMain(signal);
    await drawDrops(signal);
  }

  const rounds = () => Math.min(ROUNDS_MAX, Math.max(2, Math.round(Number(roundsIn.value)) || ROUNDS));

  /** 往後連抽。sides：{ 哪一邊: 要再抽幾串 }。次數改了，舊的整批不能用。 */
  async function drawChains(signal, sides) {
    const n = rounds();
    roundsIn.value = String(n);
    if (n !== depth) {
      for (const side of ["off", "on"]) {
        chains[side] = [];
        closest[side].clear();
      }
      depth = look = n;
    }
    const jobs = sides();
    plan = { kind: "chaining", got: 0, all: jobs.reduce((s, [, k]) => s + k, 0) * n };
    paint();
    await draw(jobs.map(([side, k]) => ({ tags: request.tags, rounds: n, chains: k, from: next(chains[side]), avoid: side === "on" })), (k, hand) => (chains[jobs[k][0]].push(hand), plan.got++), signal);
  }
  const drawNext = (signal) => drawChains(signal, () => [[mine(), CHAINS]]);
  /** 開和關比：同一串兩邊同種子，少的那邊補到一樣多；已經一樣多就兩邊各再抽一批。 */
  const drawDiff = (signal) => drawChains(signal, () => {
    const have = { off: next(chains.off), on: next(chains.on) };
    const to = Math.max(have.off, have.on, CHAINS) + (have.off === have.on && have.off ? CHAINS : 0);
    return ["off", "on"].map((side) => [side, to - have[side]]).filter(([, k]) => k > 0);
  });

  function stop() {
    if (!ctl) return;
    const old = ctl;
    ctl = plan = null;
    waiting = false;
    old.abort();
    paint();
  }

  /* ---------- 數 ---------- */

  const test = (key) => (key === ALL ? (x) => want.every((t) => x.has.has(t)) : (x) => x.has.has(key));
  function tally(hands, key = focus) {
    const ok = test(key);
    let hit = 0;
    for (const x of hands) if (ok(x)) hit++;
    return { hit, n: hands.length, p: hands.length ? hit / hands.length : 0 };
  }
  const label = (key) => (key === ALL ? T.all : nameOf(key));

  /* ---------- 選牌 ---------- */

  let origin = null;
  let asked = 0; // 1＝使用者剛按過：清單馬上更新，但名次照樣等手離開才換

  function toggle(tag, from = null) {
    if (own.has(tag)) return;
    asked = 1;
    origin = from?.getBoundingClientRect() || null; // 舞台那張從按下去的小圖飛過來
    if (auto) want = [];
    auto = false;
    if (want.includes(tag)) want = want.filter((t) => t !== tag);
    else want = [...want, tag].slice(-WANT_MAX);
    kept = want;
    if (want.includes(tag)) focus = tag;
    else if (focus === tag || (focus === ALL && want.length < 2)) focus = want.at(-1) || "";
    paint();
  }

  function setFocus(key) {
    focus = key;
    auto = false;
    asked = 1;
    paint();
  }

  function setLook(n) {
    look = Math.min(depth, Math.max(1, n));
    paintLook();
  }

  /* ---------- 畫 ---------- */

  let due = 0;
  function refresh() {
    // 一秒進來幾十手：合成一次畫。不用 rAF，分頁在背景時也要跟上。
    due ||= setTimeout(() => ((due = 0), paint()), 120);
  }

  function paint() {
    if (auto && base.length >= 20) {
      // 還沒選之前先看最常抽到的那張，這一頁一開始就有東西看。
      const top = ranked().find(([t]) => t !== "solo");
      // 名次還在跳：現在這張只差一點點就別換，舞台上的牌才不會換來換去。
      const now = want[0] ? tally(base, want[0]).hit : -1;
      if (top && (!want.length || (!ctl || plan?.kind !== "drawing") && top[1] > now)) want = [(focus = top[0])];
    }
    paintBar();
    paintWant();
    paintList(asked);
    origin = null;
    asked = 0;
    paintWhy();
    paintAfter();
    paintDiff();
  }

  function paintBar() {
    const busy = !!ctl;
    const off = (node, on) => node.setAttribute("aria-disabled", String(on));
    off(moreBtn, busy);
    off(goBtn, busy);
    off(diffBtn, busy);
    off(stopBtn, !busy);
    panel.setAttribute("aria-busy", String(busy));
    const text = !busy ? T.done(base.length) : waiting ? T.waiting : plan ? T[plan.kind](plan.got, plan.all) : T.drawing(0, FIRST);
    if (status.textContent !== text) status.textContent = text;
    panel.style.setProperty("--ro-done", plan ? plan.got / plan.all : busy ? 0 : 1);
    if (errBox.hidden && error) {
      errBox.hidden = false;
      rise([errBox], { y: -8 });
    } else errBox.hidden = !error;
    if (errText.textContent !== error) errText.textContent = error;
  }

  const picks = new Map(); // 上排那幾顆：留著重用，按下去的那顆焦點才不會掉
  function paintPicks() {
    const keys = want.length > 1 ? [...want, ALL] : want;
    const gone = [...picks].filter(([key]) => !keys.includes(key));
    const fresh = keys.filter((key) => !picks.has(key));
    const place = () => {
      for (const [key, x] of gone) {
        picks.delete(key);
        // 離開的那顆不佔位置，旁邊的才能馬上靠過來。
        x.node.style.cssText = `position:absolute;left:${x.node.offsetLeft}px;top:${x.node.offsetTop}px`;
        leave(x.node);
      }
      for (const key of fresh) {
        const value = h("b", {});
        const btn = h("button", { class: "ro-pickname", type: "button", "data-key": key, onclick: () => setFocus(key) }, key === ALL ? null : art(key), h("span", {}, label(key)), value);
        const node = h("span", { class: "ro-pick", "data-key": key, "data-all": key === ALL }, btn, key === ALL ? null : h("button", { class: "ro-x", type: "button", title: T.drop(label(key)), "aria-label": T.drop(label(key)), onclick: () => (toggle(key), ([...picks.values()][0]?.btn || invites.querySelector("button"))?.focus({ preventScroll: true })) }, "×"));
        picks.set(key, { node, btn, value });
      }
      keys.forEach((key, i) => {
        const { node } = picks.get(key);
        if (wantBox.children[i] !== node) wantBox.insertBefore(node, wantBox.children[i] || null);
      });
    };
    if (gone.length || fresh.length) {
      flip(wantBox, ".ro-pick", place, { duration: DUR.medium });
      rise(fresh.map((key) => picks.get(key).node), { y: 8 });
    }
    for (const key of keys) {
      const { btn, value } = picks.get(key);
      btn.setAttribute("aria-pressed", String(focus === key));
      figure(value, base.length ? tally(base, key).p : "…");
    }
  }

  const pics = new Map(); // 舞台上的大卡
  function paintPics() {
    const tags = focus === ALL ? want : [focus];
    for (const [tag, node] of pics) {
      if (tags.includes(tag)) continue;
      pics.delete(tag);
      if (calm()) drop(node);
      else node.animate([{}, { opacity: 0, translate: "-38px 14px", rotate: "-9deg", scale: "0.94" }], { duration: 300, easing: EASE.exit, fill: "forwards" }).finished.then(() => drop(node), () => drop(node));
    }
    tags.forEach((tag, i) => {
      let node = pics.get(tag);
      const isNew = !node;
      if (isNew) {
        const pic = art(tag);
        const img = pic.querySelector("img");
        if (img?.sizes) img.sizes = "200px";
        pics.set(tag, (node = h("div", { class: "ro-bigcard" }, pic)));
      }
      node.style.setProperty("--k", i - (tags.length - 1) / 2);
      node.style.setProperty("--s", tags.length > 3 ? 0.68 : tags.length > 1 ? 0.8 : 1);
      node.style.zIndex = i + 1;
      if (!isNew) return;
      bigPic.append(node);
      if (calm()) return;
      const pic = node.firstChild;
      const to = pic.getBoundingClientRect();
      const seen = origin && to.bottom > 0 && to.top < innerHeight;
      if (seen && tag === focus) {
        // 橫的、直的各走各的快慢，路線自然是弧。
        const s = origin.height / to.height;
        const dx = origin.left + origin.width / 2 - (to.left + to.width / 2);
        const dy = origin.top + origin.height / 2 - (to.top + to.height / 2);
        node.animate([{ translate: `${dx}px 0` }, { translate: "0 0" }], { duration: 680, easing: EASE.inout });
        pic.animate([{ translate: `0 ${dy}px`, scale: String(s), rotate: "0deg" }, { rotate: `${Math.sign(dx) * 7}deg`, offset: 0.4 }, { translate: "0 0", scale: "1", rotate: "0deg" }], { duration: 680, easing: EASE.travel }).finished.then(() => ripple(bigPic, { size: 420 }), () => {});
      } else {
        // 沒有來處：像發牌一樣翻過來。
        pic.animate([{ transform: "perspective(900px) rotateY(-82deg) translateY(18px)", opacity: 0 }, { opacity: 1, offset: 0.35 }, { transform: "perspective(900px) rotateY(0deg) translateY(0)", opacity: 1 }], { duration: 620, delay: i * 50, easing: EASE.out, fill: "backwards" });
      }
    });
  }

  let tilesFor = "";
  function paintTiles(turned) {
    const ok = test(focus);
    // 超過兩百手就從第一格蓋過去：每次只有新的那幾格會變。
    const hands = Array(Math.min(TILES, base.length));
    for (let i = Math.max(0, base.length - TILES); i < base.length; i++) hands[i % TILES] = base[i];
    while (tiles.children.length < TILES) tiles.append(h("i"));
    const cols = turned && !calm() ? getComputedStyle(tiles).gridTemplateColumns.split(" ").length : 0;
    let n = 0;
    [...tiles.children].forEach((node, i) => {
      const state = !hands[i] ? "" : ok(hands[i]) ? "hit" : "miss";
      const was = node.dataset.s || "";
      if (was === state) return;
      // 換一張牌：由左上到右下翻過去。新抽的：各自亮一下。
      const delay = cols ? ((i % cols) + Math.floor(i / cols)) * 16 : Math.min(n++ * 14, 160);
      node.style.transitionDelay = `${delay}ms`;
      node.dataset.s = state;
      if (calm()) return;
      node.animate(was ? [{ transform: "none" }, { transform: "scaleY(0.1)", offset: 0.45 }, { transform: "none" }] : [{ transform: "scale(0.2)" }, { transform: `scale(${state === "hit" ? 1.35 : 1})`, offset: 0.5 }, { transform: "none" }], { duration: was ? 300 : 420, delay, easing: EASE.out, fill: "backwards" });
    });
  }

  let dealt = []; // 舞台上邀請的那幾張
  function paintInvites() {
    const tags = auto ? [] : ranked().filter(([t]) => t !== "solo").slice(0, INVITES).map(([t]) => t);
    // 還沒抽到牌：先蓋著，忙的時候輕輕起伏。
    const next = tags.length ? tags : Array(INVITES).fill("");
    if (next.join() !== dealt.join()) {
      dealt = next;
      invites.replaceChildren(...next.map((t) => (t ? h("button", { class: "ro-invitecard", type: "button", "data-tag": t, onclick: (e) => toggle(t, e.currentTarget.firstChild) }, art(t), h("span", {}, nameOf(t)), h("b", {})) : h("span", { class: "ro-facedown" }))));
      if (!hero.hidden || tags.length) rise(invites.children, { y: 22, step: 55 });
    }
    for (const node of invites.children) if (node.dataset.tag) figure(node.lastChild, tally(base, node.dataset.tag).p);
  }

  let shown = ""; // 舞台上現在是哪一張（或哪幾張）
  function paintWant() {
    const invite = !want.length;
    paintPicks();
    const flipped = hero.hidden !== invite;
    hero.hidden = invite;
    wantNone.parentNode.hidden = !invite;
    if (invite) {
      paintInvites();
      if (flipped) rise([wantNone], { y: 10 });
      for (const node of pics.values()) drop(node);
      pics.clear();
      shown = tilesFor = "";
      setLevel(0);
      return;
    }

    const { hit, n, p } = tally(base);
    const key = [focus, ...(focus === ALL ? want : [])].join();
    const turned = shown !== key;
    if (turned) {
      shown = key;
      paintPics();
    }
    swap(bigName, label(focus));
    if (n) {
      count(bigNum, p, (v) => pct(v).slice(0, -1), turned ? 760 : DUR.xl);
      bigUnit.textContent = "%";
    } else bigUnit.textContent = "…";
    setLevel(p);
    const [lo, hi] = range95(hit, n);
    const lost = known && (focus === ALL ? want : [focus]).some((t) => !known.has(t));
    const of = !n ? "" : focus === ALL ? T.ofAll(hit, n) : past?.on ? T.ofNext(hit, n) : T.of(hit, n);
    // 帶著最近抽過的牌時這只是「下一手」的機率，換算成平均幾手會跟下面連抽的對不上，不寫。
    const note = !n ? "" : lost ? T.unknown : !hit ? T.never(n, pct(3 / n)) : `${T.range(pct(lo), pct(hi))}${p < 0.5 && !past?.on ? (en ? ". " : "，") + T.every(Math.round(1 / p)) : ""}`;
    // 換牌才演；抽牌中數字一直變，直接換字。
    for (const [node, text] of [[bigOf, of], [bigNote, note]]) turned && !flipped ? swap(node, text) : node.textContent !== text && (node.textContent = text);
    if (flipped) rise([bigName, big, bigOf, bigNote, tiles.parentNode], { delay: 90, step: 45 });
    paintTiles(tilesFor && tilesFor !== key);
    tilesFor = key;
  }

  /** 舞台的水位就是機率。變了就晃一次。 */
  let level = -1;
  function setLevel(p) {
    if (level === p) return;
    const big = Math.abs(level - p) > 0.04;
    level = p;
    water.style.setProperty("--level", p);
    if (big && !calm()) water.firstChild.animate([{ transform: "translateX(0)" }, { transform: "translateX(-600px)" }], { duration: 2200, easing: EASE.out, pseudoElement: "::before" });
  }

  function counts() {
    const all = new Map();
    for (const x of base) for (const t of x.has) all.set(t, (all.get(t) || 0) + 1);
    return all;
  }
  const ranked = () => [...counts()].filter(([t]) => !own.has(t)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));

  function rowOf(tag) {
    let row = rows.get(tag);
    if (!row) {
      const value = h("b", {});
      const node = h("li", { "data-key": tag }, h("button", { class: "ro-row", type: "button", title: en ? tag : `${nameOf(tag)}（${tag}）`, onclick: (e) => toggle(tag, want.includes(tag) ? null : e.currentTarget.firstChild) }, art(tag), h("span", { class: "ro-name" }, nameOf(tag)), h("span", { class: "ro-meter", "aria-hidden": "true" }, h("i", {})), value));
      rows.set(tag, (row = { node, value, btn: node.firstChild }));
    }
    return row;
  }

  let listAt = -LIST_EVERY;
  let listDue = 0;
  /** force：2＝打字找、再列一些，馬上重排；1＝按了一張，馬上更新但名次等手離開。抽牌中自己更新的（0），隔一段時間才一次。 */
  function paintList(force = 0) {
    const clock = performance.now();
    const wait = force || !ctl ? 0 : listAt + LIST_EVERY - clock;
    if (wait > 0) return void (listDue ||= setTimeout(() => paintList(), wait));
    clearTimeout(listDue);
    listDue = 0;
    listAt = clock;
    const held = force < 2 && list.children.length > 0 && clock < holdUntil;
    if (held) listDue = setTimeout(() => paintList(), holdUntil - clock + 30);

    const q = search.value.trim();
    const all = counts();
    // 找牌時沒抽到的也列出來（0%）；同機率照找到的順序。
    let tags = q ? find(q).map((c) => c.tag).map((t, i) => [t, i]).sort((a, b) => (all.get(b[0]) || 0) - (all.get(a[0]) || 0) || a[1] - b[1]).map(([t]) => t) : ranked().map(([t]) => t);
    if (held) {
      const old = [...list.children].map((n) => n.dataset.key);
      const has = new Set(old);
      tags = [...old, ...tags.filter((t) => !has.has(t))];
    }
    listNone.textContent = tags.length ? "" : q ? T.listNone(q) : T.listWait;
    listNone.hidden = !!tags.length;
    listMore.hidden = tags.length <= limit;
    const fresh = [];
    const nodes = tags.slice(0, limit).map((tag) => {
      const { node, value, btn } = rowOf(tag);
      if (!node.isConnected) fresh.push(node);
      const mine = own.has(tag);
      const p = base.length ? (all.get(tag) || 0) / base.length : 0;
      figure(value, mine ? T.inHand : base.length ? p : "…");
      btn.style.setProperty("--v", mine ? 1 : p);
      btn.toggleAttribute("data-own", mine);
      btn.setAttribute("aria-disabled", String(mine));
      btn.setAttribute("aria-pressed", String(want.includes(tag)));
      return node;
    });
    // 順序沒變就不動節點：鍵盤焦點和捲動位置才留得住。
    if (nodes.length !== list.children.length || nodes.some((n, i) => list.children[i] !== n)) {
      const on = list.contains(document.activeElement) ? document.activeElement : null;
      const top = scroller.scrollTop;
      const place = () => {
        // 還在滑的先收掉，不然新位置會量錯。
        for (const a of list.getAnimations({ subtree: true })) if (a.effect.target.parentNode === list) a.cancel();
        const keep = new Set(nodes);
        for (const node of [...list.children]) if (!keep.has(node)) node.remove();
        nodes.forEach((node, i) => list.children[i] !== node && list.insertBefore(node, list.children[i] || null));
        scroller.scrollTop = top;
      };
      flip(list, "li", place);
      if (fresh.length < 60 || force === 2) rise(fresh.slice(0, 24), { y: 10, step: 22 });
      on?.isConnected && on.focus({ preventScroll: true });
    }
    // 看的那一張：底色滑過去。
    const at = rows.get(focus)?.node;
    const on = !!at?.isConnected;
    if (on) {
      const from = marker.dataset.on ? "" : "none"; // 剛出現時直接到位，不從最上面滑下來
      marker.style.transition = from;
      marker.style.height = `${at.offsetHeight}px`;
      marker.style.translate = `0 ${at.offsetTop}px`;
      if (from) void marker.offsetWidth;
      marker.style.transition = "";
    }
    marker.toggleAttribute("data-on", on);
    if (on) marker.dataset.on = "1";
  }

  const whyRows = new Map();
  function paintWhy() {
    const ready = dropped.filter((t) => without.get(t).length >= 20);
    const before = whySec.offsetHeight;
    if (!dropped.length || !want.length || !ready.length) {
      swap(whyText, !dropped.length ? T.whyOne : !want.length ? T.whyPick : T.whyWait);
      const had = whyRows.size;
      whyRows.clear();
      whyList.replaceChildren();
      if (had) grow(whySec, before);
      return;
    }
    const now = tally(base);
    const got = ready.map((t) => ({ t, ...tally(without.get(t)) })).map((x) => ({ ...x, real: differs(now.hit, now.n, x.hit, x.n), gap: now.p - x.p }));
    got.sort((a, b) => b.gap - a.gap);
    // 100% 掉到 96% 量得出來，但不能叫「它帶來的」：要少 10 個百分點，或少掉一半。
    const matters = (gap) => gap >= 0.1 || (gap > 0 && gap >= now.p / 2);
    // 掉得跟最多的那張差不多的也算：少哪一張都抽不到時，不能只說是其中一張帶來的。
    const main = got.filter((x) => x.real && matters(x.gap) && !differs(x.hit, x.n, got[0].hit, got[0].n));
    swap(whyText, main.length > 1 ? T.whyBoth(main.map((x) => nameOf(x.t))) : main.length ? T.whyMain(nameOf(main[0].t)) : now.hit || got.some((x) => x.real) ? T.whyNone : T.whyNever);
    const fresh = [];
    const row = (key, name, p, note, kind) => {
      let x = whyRows.get(key);
      if (!x) {
        const [value, gap] = [h("b", {}), h("span", { class: "ro-gap" })];
        const node = h("li", { "data-key": key || "now" }, h("span", { class: "ro-name" }, key ? art(key) : null, name), h("span", { class: "ro-meter", "aria-hidden": "true" }, h("u", {}), h("i", {})), value, gap);
        whyRows.set(key, (x = { node, value, gap }));
        fresh.push(node);
      }
      x.node.dataset.kind = kind;
      x.node.style.setProperty("--v", p);
      x.node.style.setProperty("--now", now.p);
      figure(x.value, p);
      swap(x.gap, note);
      return x.node;
    };
    const nodes = [row("", T.now, now.p, "", "now"), ...got.map((x) => row(x.t, T.without(nameOf(x.t)), x.p, !x.real ? T.even : x.gap > 0 ? T.less(pct(x.gap)) : T.extra(pct(-x.gap)), main.includes(x) ? "main" : ""))];
    if (nodes.some((n, i) => whyList.children[i] !== n)) flip(whyList, "li", () => whyList.replaceChildren(...nodes));
    if (!fresh.length) return;
    grow(whySec, before);
    rise(fresh, { step: 60 });
    // 先跟「現在」一樣長，再縮到拿掉之後的長度：少掉多少看得見。
    if (!calm()) fresh.forEach((node, i) => {
      if (node.dataset.kind === "now") node.querySelector("i").animate([{ transform: "scaleX(0)" }, {}], { duration: DUR.xl, easing: EASE.out });
      else node.querySelector("i").animate([{ transform: `scaleX(${now.p})` }, {}], { duration: 900, delay: 320 + i * 90, easing: EASE.inout, fill: "backwards" });
    });
  }

  /* ---------- 接下來 20 次 ---------- */

  /**
   * 每一串照順序看：第 k 次有沒有抽到、第幾次先抽到。各串一起往前抽，還沒抽到底時算到大部分的串都抽到的那一次（reach），
   * 數字邊抽邊長。each[k]、upto[k] 是第 k+1 次單獨的機率、到那次為止至少一次的機率。
   */
  function chainFacts(side) {
    const ok = test(focus);
    const runs = new Map();
    for (const x of chains[side]) {
      if (!runs.has(x.chain)) runs.set(x.chain, []);
      runs.get(x.chain)[x.turn - 1] = ok(x);
    }
    const all = [...runs.values()];
    const past = (k) => all.filter((r) => r.length >= k);
    let reach = depth;
    while (reach && past(reach).length < Math.max(PAIRS_MIN, past(1).length * 0.8)) reach--;
    const [each, upto] = [[], []];
    for (let k = 1; k <= reach; k++) {
      const got = past(k);
      each.push(got.filter((r) => r[k - 1]).length / got.length);
      // 分母每一次不一定一樣，線不能往回掉。
      upto.push(Math.max(upto.at(-1) || 0, got.filter((r) => r.slice(0, k).some(Boolean)).length / got.length));
    }
    const full = past(reach);
    const firsts = full.map((r) => r.slice(0, reach).indexOf(true)).map((i) => (i < 0 ? Infinity : i + 1)).sort((a, b) => a - b);
    const hit = firsts.filter(Number.isFinite).length;
    const total = full.reduce((s, r) => s + r.slice(0, reach).filter(Boolean).length, 0);
    let [last, twice] = [0, 0];
    for (const r of all) for (let i = 1; i < r.length; i++) if (r[i - 1]) (last++, r[i] && twice++);
    return { reach, each, upto, n: full.length, hit, mean: full.length ? total / full.length : 0, first: firsts[Math.ceil(firsts.length / 2) - 1], again: { n: last, p: last ? twice / last : 0 } };
  }

  function paintAfter() {
    const n = rounds();
    swap(afterName, T.after(n));
    swap(goBtn, depth === n && chains[mine()].length ? T.goMore : T.go);
    const secs = speed ? (CHAINS * n) / speed : 0;
    const time = !secs ? "" : T.takes(secs < 90 ? T.secs(Math.max(5, Math.round(secs / 5) * 5)) : T.mins(Math.round(secs / 60)));
    if (takes.textContent !== time) takes.textContent = time;
    const side = mine();
    const got = depth && want.length ? chainFacts(side) : { reach: 0 };
    const [before, was] = [afterSec.offsetHeight, afterBody.hidden];
    afterBody.hidden = !got.reach;
    if (!got.reach) {
      drawn = "";
      curve = null;
      if (!was) grow(afterSec, before);
      return;
    }
    facts.dataset.side = side;
    const put = ctl ? (node, text) => node.textContent !== text && (node.textContent = text) : swap; // 抽牌中一直在變：直接換字
    const { reach } = got;
    const [lo, hi] = range95(got.hit, got.n);
    figure(onceFact.value, got.hit / got.n);
    put(onceFact.name, T.once(reach));
    put(onceFact.note, `${T.onceOf(got.hit, got.n)}${en ? ". " : "，"}${T.range(pct(lo), pct(hi))}`);
    put(meanFact.value, T.times(got.mean < 9.95 ? got.mean.toFixed(1).replace(/\.0$/, "") : Math.round(got.mean)));
    put(meanFact.name, T.mean(reach));
    put(firstFact.value, Number.isFinite(got.first) ? T.firstAt(got.first) : T.firstLate(reach));
    put(firstFact.name, T.first);
    put(setting, [got.again.n >= 15 ? T.again(pct(got.again.p)) : "", T.setting[engine ? "engine" : side]].filter(Boolean).join(en ? " " : ""));
    paintChart(got, side);
    if (was) {
      grow(afterSec, before);
      rise([...facts.children, chart, setting], { step: 60, delay: 80 });
    }
  }

  let drawn = ""; // 演過的是哪一張、哪一邊、幾次：同一條只演一次，抽牌中直接更新
  let curve = null;
  function paintChart(got, side) {
    const { each, upto, reach } = got;
    const w = 600 / depth;
    const x = (k) => (k - 0.5) * w; // 第 k 次在自己那一格的正中間
    const y = (p) => 197 - p * 190;
    curve = { ...got, side };
    if (axis.childElementCount !== depth) {
      const step = depth > 12 ? 5 : 1; // 只寫幾個數字，擠在一起看不清楚
      axis.replaceChildren(...Array.from({ length: depth }, (_, i) => h("span", {}, i && (i + 1) % step ? "" : String(i + 1))));
      axis.style.setProperty("--n", depth);
    }
    const points = upto.map((p, i) => `${x(i + 1)},${y(p)}`);
    const bars = svg("g", { class: "ro-bars" }, ...each.map((p, i) => svg("rect", { x: i * w + w * 0.2, y: y(p), width: w * 0.6, height: 197 - y(p) })));
    const line = svg("g", { class: "ro-curves" },
      svg("polygon", { class: "ro-under", points: `${x(1)},197 ${points.join(" ")} ${x(reach)},197` }),
      svg("polyline", { class: "ro-line", points: reach > 1 ? points.join(" ") : `${points[0]} ${points[0]}`, "vector-effect": "non-scaling-stroke" }));
    plot.dataset.side = side;
    plot.replaceChildren(...[0, 0.5, 1].map((v) => svg("line", { class: "ro-grid", x1: 0, x2: 600, y1: y(v), y2: y(v), "vector-effect": "non-scaling-stroke" })), bars, line);
    const now = [focus, side, depth].join("/");
    // 還在連抽時線一直在長，不演；抽完（或換一張牌、換一邊）從左描到右。
    if (drawn !== now && plan?.kind !== "chaining") {
      drawn = now;
      if (!calm()) {
        line.animate([{ clipPath: "inset(-20% 101% -20% -2%)" }, { clipPath: "inset(-20% -2% -20% -2%)" }], { duration: 1100, easing: EASE.inout });
        [...bars.children].forEach((bar, i) => bar.animate([{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }], { duration: DUR.long, delay: i * 26, easing: EASE.out, fill: "backwards" }));
      }
    }
    paintLook();
  }

  /** 滑桿停在第幾次：只搬標記和數字，圖不重畫。 */
  function paintLook() {
    if (!curve) return;
    const { each, upto, reach, side } = curve;
    const at = Math.min(look, reach);
    const p = upto[at - 1];
    mark.style.setProperty("--x", (at - 0.5) / depth);
    mark.style.setProperty("--y", (197 - p * 190) / 200);
    mark.dataset.side = readValue.dataset.side = side;
    slider.max = String(depth);
    slider.value = String(at);
    slider.style.setProperty("--n", depth);
    [...plot.querySelectorAll(".ro-bars rect")].forEach((bar, i) => bar.toggleAttribute("data-at", i === at - 1));
    swap(readName, T.chartNow(at));
    figure(readValue, p);
    swap(readOne, T.chartOne(pct(each[at - 1])));
    slider.setAttribute("aria-valuetext", `${T.chartNow(at)}${en ? ": " : "："}${T.keyLine} ${pct(p)}${en ? ", " : "，"}${T.chartOne(pct(each[at - 1]))}`);
  }

  /* ---------- 開和關差在哪 ---------- */

  /** 關、開都抽完的串：[[第幾串, 關的每一手, 開的每一手], …]。同一串兩邊同種子，可以一串對一串比。 */
  function pairs() {
    const byChain = (hands) => {
      const out = new Map();
      for (const x of hands) {
        if (!out.has(x.chain)) out.set(x.chain, []);
        out.get(x.chain)[x.turn - 1] = [...x.has].filter((t) => !own.has(t));
      }
      return out;
    };
    const on = byChain(chains.on);
    return [...byChain(chains.off)].map(([c, hands]) => [c, hands, on.get(c)]).filter(([, a, b]) => a.length === depth && b?.length === depth);
  }

  /** 一串裡每一手跟前面最像的那一手比：half＝幾手有超過一半相同；same、a、b＝整串最像的兩手。 */
  function likeness(side, chain, hands) {
    let got = closest[side].get(chain);
    if (got) return got;
    got = { half: 0, same: -1, a: [], b: [], from: 0, to: 0 };
    const sets = hands.map((x) => new Set(x));
    for (let i = 1; i < hands.length; i++) {
      let most = 0;
      for (let j = 0; j < i; j++) {
        const same = hands[i].filter((t) => sets[j].has(t)).length;
        most = Math.max(most, same);
        if (same > got.same) Object.assign(got, { same, a: hands[j], b: hands[i], from: j + 1, to: i + 1 });
      }
      if (most * 2 > hands[i].length) got.half++;
    }
    closest[side].set(chain, got);
    return got;
  }

  let diffShown = "";
  let diffSeen = null; // 捲到看得見才演一次
  function paintDiff() {
    const all = depth ? pairs() : [];
    const before = diffSec.offsetHeight;
    const was = diffBody.hidden;
    diffBtn.hidden = all.length >= PAIRS_MIN && all.length >= Math.max(next(chains.off), next(chains.on)); // 兩邊一樣多就沒有要補的
    if (all.length < PAIRS_MIN) {
      swap(diffText, chains.off.length && chains.on.length ? T.diffFew(PAIRS_MIN) : T.diffWait);
      diffBody.hidden = true;
      diffShown = "";
      if (!was) grow(diffSec, before);
      return;
    }
    if (diffShown === `${depth}/${all.length}`) return; // 沒有新抽完的串就不重畫
    diffShown = `${depth}/${all.length}`;
    const same = all.every(([, a, b]) => a.every((x, i) => x.join() === b[i].join()));
    diffBody.hidden = same;
    if (same) {
      swap(diffText, depth < 3 ? T.diffSoon : T.diffSame);
      return;
    }
    const got = all.map(([c, a, b]) => ({ off: likeness("off", c, a), on: likeness("on", c, b) }));
    // 一串裡的手互相有關，不能當成各自獨立：差距和誤差都以串為單位算。
    const gaps = got.map((x) => x.off.half - x.on.half);
    const mean = gaps.reduce((s, x) => s + x, 0) / gaps.length;
    const err = Math.sqrt(gaps.reduce((s, x) => s + (x - mean) ** 2, 0) / (gaps.length - 1) / gaps.length);
    swap(diffText, Math.abs(mean) <= 1.96 * err ? T.diffEven : mean > 0 ? T.diffLess : T.diffExtra);
    const n = all.length * (depth - 1); // 第一手前面沒有別手可以比
    const rates = [];
    diffBody.replaceChildren(...["off", "on"].map((side) => {
      const hit = got.reduce((s, x) => s + x[side].half, 0);
      const top = got.map((x) => x[side]).reduce((m, x) => (x.same > m.same ? x : m));
      const [a, b] = [new Set(top.a), new Set(top.b)];
      const shared = top.a.filter((t) => b.has(t));
      const strip = (turn, tags, other) => h("div", { class: "ro-striprow" }, h("span", { class: "ro-small" }, T.handN(turn)), h("div", { class: "ro-strip", "aria-hidden": "true" }, ...[...shared, ...tags.filter((t) => !other.has(t))].map((t, i) => {
        const pic = art(t);
        pic.title = nameOf(t);
        pic.toggleAttribute("data-same", i < shared.length);
        return pic;
      })));
      const rate = h("p", { class: "ro-rate", "data-side": side }, pct(hit / n));
      rates.push([rate, hit / n]);
      return h("div", { class: "ro-side", "data-kind": side },
        h("h4", { "data-side": side }, T.sideLong[side]),
        rate,
        h("p", {}, T.diffBig),
        h("p", { class: "ro-small" }, T.diffOf(hit, n)),
        h("div", { class: "ro-closest" }, h("h5", {}, T.closest[side]), h("p", {}, T.sameN(top.same, top.b.length)), strip(top.from, top.a, b), strip(top.to, top.b, a), h("p", { class: "ro-small" }, shared.length ? T.sameList(shared.map(nameOf)) : T.sameNone)));
    }));
    if (was) grow(diffSec, before);
    diffSeen?.disconnect();
    if (calm() || (ctl && !was)) return; // 還在抽、已經在畫面上的，直接換數字
    diffSeen = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      diffSeen.disconnect();
      for (const [node, p] of rates) {
        count(node, 0, pct);
        count(node, p, pct, 900);
      }
      // 上下兩手同一格一起亮。
      for (const row of diffBody.querySelectorAll(".ro-strip")) [...row.children].forEach((pic, i) => pic.animate([{ opacity: pic.hasAttribute("data-same") ? 0.3 : 0, scale: "0.86" }, {}], { duration: DUR.long, delay: 260 + i * 38, easing: EASE.out, fill: "backwards" }));
    }, { threshold: 0.25 });
    diffSeen.observe(diffBody);
  }

  // 在墨池（別的分頁）切開關：單張牌的數字跟著換。帶著整手牌記憶時，開和關的下一手不一樣，要重抽。
  const unwatch = onAvoidChange(() => (!root.contains(panel) ? unwatch() : past?.on && request.memory?.hands.length ? past.set(true) : paintAfter()));

  paint();
  run(drawFirst);
  return { stop, dispose: () => (stop(), unwatch()) };
}
