/**
 * 墨池的 localStorage：廢字簍、規則、成品、字盒的篩選。讀寫失敗就當沒有。
 * 合成池與疊印台的版不存：重新整理就是空的。明確按「帶牌」時才留下交接便條，
 * 目的頁下一次打開時拿走就刪掉，放太久（30 分鐘）也不算數。
 */
import { whenActive, KEEP_TAB_KEY } from "./prerender.js";
import { makeShelf } from "./tab-sync.js";

const KEY = {
  pool: "mochi.pool.v1", // 舊版一直存著的合成池：讀到就刪
  handoff: "mochi.pool.handoff.v1",
  fuseHandoff: "mochi.fuse.handoff.v1",
  bans: "mochi.bans.v1",
  settings: "mochi.settings.v1",
  shots: "mochi.shots.v1",
  ui: "mochi.ui.v1",
};
// 成品牆畫面上留幾張、存幾張是同一個數字（以前牆留 80、只存 60，重新整理後尾端無聲消失）。
export const SHOT_MAX = 80;
// 還排著、沒送出去的那幾張（waiting）：離開這一頁（去翻卡冊、重新整理）多久之內回來還接著印。
// 隔太久（關掉分頁、明天再開）就不自己印了，照舊清掉。
export const WAIT_KEEP_MS = 20 * 60 * 1000;
/** 存檔用：還排著、伺服器那邊還沒有工作編號的那幾張。 */
export const isWaiting = (s) => !s.job && (s.status === "queued" || s.status === "running");
/** 讀檔用：存的時候還排著、而且是剛剛的事。 */
export const stillWaiting = (s, now = Date.now()) => !!s && s.waiting === true && !s.job && now - (Number(s.waitedAt) || 0) < WAIT_KEEP_MS;

/**
 * 讀回來的東西跟預設值是不是同一種形狀：預設是清單就要是清單、是物件就要是物件（null 的話物件也收）。
 * 合法的 JSON 不代表格式對：舊版存檔、改版沒換鑰匙、外掛亂寫，以前會一路傳到 .filter、new Set，
 * 整頁停在「正在讀詞庫…」。形狀不對就當成沒存過。
 */
export function sameShape(v, fallback) {
  if (Array.isArray(fallback)) return Array.isArray(v) ? v : fallback;
  if (fallback === null || typeof fallback === "object") return v && typeof v === "object" && !Array.isArray(v) ? v : fallback;
  return typeof v === typeof fallback ? v : fallback;
}

/**
 * 設定物件逐欄看：存回來的值跟預設值同一種型別才用（花色存成數字、每排張數存成物件，以前字盒整個篩不出牌）。
 * 預設裡沒有的欄位不收。
 */
export function typedLike(defaults, saved) {
  const out = { ...defaults };
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return out;
  for (const k of Object.keys(defaults)) {
    if (k in saved && typeof saved[k] === typeof defaults[k] && saved[k] !== null) out[k] = saved[k];
  }
  return out;
}

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? sameShape(JSON.parse(raw), fallback) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // 存不了（瀏覽器儲存空間滿了、不允許存）：畫面照樣變，重新整理就不見了。說一聲（ui.js 聽 mochi-store-full，一頁只說一次）。
    globalThis.dispatchEvent?.(new CustomEvent("mochi-store-full", { detail: key }));
    return false;
  }
}

const HANDOFF_MS = 30 * 60 * 1000;
// 卡冊按「＋」的那幾張：徽章一直亮著「墨池 +N」，在卡冊逛超過半小時才過去也要送到（便條是這個分頁自己的，不會跑到別頁）。
// 以前跟別的便條一樣 30 分鐘就作廢，徽章還亮著、到了墨池卻是空的（2026-12-28）。
const BOOK_HANDOFF_MS = 24 * 60 * 60 * 1000;
const noteFresh = (note) => Date.now() - Number(note?.at) < (note?.from === "book" ? BOOK_HANDOFF_MS : HANDOFF_MS);

/*
 * 這個分頁的編號（sessionStorage：同一個分頁換房間不變，別的分頁各有自己的）。
 * 交接便條記下是哪個分頁寫的，只有同一個分頁會拿走（2026-11-20 第五輪檢查：解析池按「加入合成池」，
 * 另一個剛開的墨池分頁先開好就把牌全拿走，按的那一頁回到墨池是空池）。
 * 背後預開的頁拿到的是開它那個分頁的 sessionStorage 副本，編號一樣，照樣拿得到。舊版寫的便條沒有編號：誰都能拿。
 */
const TAB_ID_KEY = "mochi.tab.id.v1";
export const tabId = (() => {
  try {
    let id = sessionStorage.getItem(TAB_ID_KEY);
    if (!id) {
      id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      sessionStorage.setItem(TAB_ID_KEY, id);
    }
    return id;
  } catch {
    return "";
  }
})();
/*
 * 墨池頁開著的分頁拿著一把「mochi-owner-分頁編號」的鎖（Web Locks）：排著的成品記下是哪個分頁排的（owner），
 * 別的分頁重新整理時看得出那個分頁還在不在。2026-11-27 專案主：開好幾個墨池分頁，重新整理的那頁
 * 存檔裡排著的十幾張永遠「排隊中」—— 以前只有最早開的那個分頁會接著印（whenPrinter），它早就開好了不會再接；
 * 卡住的又算「在跑」不能裁，牆滿 80 張時反而把剛印好的裁掉。
 */
/** room：疊印台用自己的一把（同一個分頁換到別的房間，墨池那邊排著的就算沒人管了）。 */
export const ownerLock = (id, room = "") => `mochi-owner-${room ? room + "-" : ""}${id}`;
export function holdOwner(room = "") {
  if (!tabId || !globalThis.navigator?.locks?.request) return;
  navigator.locks.request(ownerLock(tabId, room), () => new Promise(() => {})).catch(() => {});
}
/** 現在拿著（或在等）鎖的名字；沒有 Web Locks 回 null（照舊只靠 whenPrinter）。 */
export async function heldLocks() {
  try {
    const q = await navigator.locks.query();
    return new Set([...(q.held || []), ...(q.pending || [])].map((l) => l.name));
  } catch {
    return null;
  }
}
/** 這張便條是不是給這個分頁的（沒寫分頁的舊便條、拿不到編號時都算）。 */
const forThisTab = (note) => !note || !note.tab || !tabId || note.tab === tabId;
/*
 * 每個分頁一張便條（鑰匙後面接分頁編號）：兩個卡冊分頁各按「＋」，以前寫的是同一張，後寫的蓋掉先寫的
 * （2026-11-20 第六輪檢查：第一個分頁的「+1」不見、送去的牌也沒了）。
 * 舊版寫的共用那張（沒有分頁編號）照樣認。別的分頁過期的便條順手清掉。
 */
const tabKey = (base) => (tabId ? `${base}.${tabId}` : base);
function ownNote(base) {
  const mine = tabKey(base);
  const note = read(mine, null);
  if (note || mine === base) return [mine, note];
  const legacy = read(base, null);
  return legacy && forThisTab(legacy) ? [base, legacy] : [mine, null];
}
function pruneNotes(base) {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(base + ".") || k === tabKey(base)) continue;
      const n = read(k, null);
      if (!n || !noteFresh(n)) localStorage.removeItem(k);
    }
  } catch {
    /* 清不了就算了 */
  }
}

const cleanContextList = (ctx) =>
  Array.isArray(ctx)
    ? [...new Set(ctx.filter((t) => typeof t === "string").map((t) => t.trim()).filter(Boolean))].slice(0, 24)
    : [];

/** Explicit, one-shot transfer; ordinary navigation still opens an empty bed. */
/** from：從哪裡交過來（"parse"＝解析池；墨池不寫），疊印台接到時說一聲。 */
/** context：解析池或墨池帶過來的詞庫外線索（角色、作品、細節），供 v5 AI補牌作輸入參考。 */
export const handOffFuse = (tags, weights = {}, from = "", context = []) => {
  const ctx = cleanContextList(context);
  return write(tabKey(KEY.fuseHandoff), { tags: [...tags], weights, at: Date.now(), ...(from ? { from } : {}), ...(ctx.length ? { context: ctx } : {}), ...(tabId ? { tab: tabId } : {}) });
};
export function takeFuse() {
  const [key, note] = ownNote(KEY.fuseHandoff);
  pruneNotes(KEY.fuseHandoff);
  if (!note || !forThisTab(note)) return null;
  // 背後預先開的頁（prerender.js）只讀不拿：沒點進去的話便條要留給真的打開的那一次。點進去才拿走。
  if (globalThis.document?.prerendering) {
    whenActive(() => {
      try {
        if (read(key, null)?.at === note.at) localStorage.removeItem(key);
      } catch { /* 下次再試 */ }
    });
  } else {
    try { localStorage.removeItem(key); } catch { return null; }
  }
  const age = Date.now() - Number(note?.at);
  if (!Array.isArray(note.tags) || !(age >= 0 && age < HANDOFF_MS)) return null;
  const ctx = cleanContextList(note.context);
  return {
    tags: note.tags.filter(t => typeof t === "string"),
    weights: note.weights && typeof note.weights === "object" ? note.weights : {},
    from: typeof note.from === "string" ? note.from : "",
    ...(ctx.length ? { context: ctx } : {}),
  };
}

/** 疊印台把一版牌交給墨池：寫一張便條，墨池下次打開時拿走。 */
/** from：從哪裡交過來（"fuse"、"book"），墨池接到時跟使用者說一聲。 */
/** recipe：作品冊、日誌的「照這張再印」多帶的那一份（時代、種子、底模、LoRA），見 recipeOf。 */
/** context：解析池帶過來的詞庫外線索，供 v5 AI補牌作輸入參考。 */
export const handOffPool = (tags, from = "", weights = {}, recipe = null, context = []) => {
  const ctx = cleanContextList(context);
  return write(tabKey(KEY.handoff), { tags: [...tags], at: Date.now(), from, weights, ...(recipe ? { recipe } : {}), ...(ctx.length ? { context: ctx } : {}), ...(tabId ? { tab: tabId } : {}) });
};
/** 卡冊的「＋」：看便條裡現在有哪幾張（不拿走）。不是 from 寫的、過期了就是空的。 */
export function peekPoolHandoff(from) {
  const [, note] = ownNote(KEY.handoff);
  if (!note || !forThisTab(note) || !Array.isArray(note.tags) || note.from !== from || !noteFresh(note)) return [];
  return note.tags.filter((t) => typeof t === "string");
}
/** 卡冊的「＋」全部拿回來：便條撕掉。 */
export function clearPoolHandoff() {
  try {
    const mine = tabKey(KEY.handoff);
    // 先清掉本分頁的舊版便條。若失敗，保留目前的便條，讓卡冊能重試。
    const legacy = mine !== KEY.handoff && read(KEY.handoff, null);
    if (legacy && forThisTab(legacy)) localStorage.removeItem(KEY.handoff);
    localStorage.removeItem(mine);
    return true;
  } catch {
    return false;
  }
}
/** 交接便條的 localStorage 鑰匙（卡冊看別的分頁有沒有把它拿走）。 */
export const POOL_HANDOFF_KEY = tabKey(KEY.handoff);
/** 上一次 takePool() 拿到的便條是從哪裡來的（沒有便條就是空字串）。 */
export let handoffFrom = "";
/** 上一次 takePool() 拿到的便條裡各張牌的份量（作品冊、疊印台交過來的）。 */
export let handoffWeights = {};
/** 上一次 takePool() 拿到的「照這張再印」配方（沒有就是 null）。 */
export let handoffRecipe = null;
/** 上一次 takePool() 拿到的詞庫外線索（解析池帶過來的角色、作品、細節詞）。 */
export let handoffContext = [];

/**
 * 「照這張再印」的配方：作品冊那一筆、日誌那一張、成品都可以。只留認得的欄位、型別不對的丟掉 ——
 * 便條在 localStorage 裡，別的版本、外掛寫壞了也不能讓墨池開不起來。
 *   era：抽到的時代（"mixed"＝混合）；seed：送 ComfyUI 的那顆；ckpt：底模；loras：[{ file, folder, strength, trigger }]
 *   width、height：原圖的尺寸（Hires 之前；墨池有這個尺寸就換過去）
 *   extra：那張裡詞庫沒有的字（custom-cards.js 的 outsideWords），墨池放進自由詞
 *   positive：那張記錄的提示詞，牌、份量都沒動就一字不差送出（app.js 的 exactOf）
 */
export function recipeOf(src) {
  if (!src || typeof src !== "object") return null;
  const out = {};
  if (typeof src.era === "string" && /^[a-z_]{1,40}$/.test(src.era)) out.era = src.era;
  const seed = Number(src.seed);
  if (src.seed !== null && src.seed !== "" && Number.isSafeInteger(seed) && seed >= 0) out.seed = seed;
  const w = Number(src.width);
  const h = Number(src.height);
  if (Number.isInteger(w) && Number.isInteger(h) && w >= 256 && h >= 256 && w <= 4096 && h <= 4096) Object.assign(out, { width: w, height: h });
  const ckpt = src.ckpt ?? src.checkpoint;
  if (typeof ckpt === "string" && ckpt) out.ckpt = ckpt.slice(0, 300);
  if (Array.isArray(src.loras)) {
    out.loras = src.loras
      .map((l) => (typeof l === "string" ? { file: l } : l))
      .filter((l) => l && typeof l === "object" && typeof (l.file || l.name) === "string" && (l.file || l.name))
      .slice(0, 2)
      .map((l) => ({
        file: String(l.file || l.name).slice(0, 300),
        ...(typeof l.folder === "string" ? { folder: l.folder.slice(0, 300) } : {}),
        ...(Number.isFinite(Number(l.strength)) && l.strength !== null && l.strength !== "" ? { strength: Number(l.strength) } : {}),
        ...(typeof l.trigger === "string" ? { trigger: l.trigger.slice(0, 500) } : {}),
      }));
  }
  if (Array.isArray(src.extra)) {
    const extra = src.extra.filter((x) => typeof x === "string" && x.trim()).slice(0, 200).map((x) => x.trim().slice(0, 300));
    if (extra.length) out.extra = extra;
  }
  if (typeof src.positive === "string" && src.positive.trim() && src.positive.length <= 12000) out.positive = src.positive.trim();
  return Object.keys(out).length ? out : null;
}

/**
 * 合成池、卡池跟著這個分頁走（sessionStorage）：去卡冊查一張牌再回來，組到一半的牌還在。
 * 重新整理照舊是空的（2026-09-25 的決定：重新整理＝重來），所以重新整理開的頁不拿。
 * 開新分頁也是空的（sessionStorage 每個分頁一份）。
 */
export function reloaded() {
  if (keptByGuard) return false;
  try {
    return performance.getEntriesByType("navigation")[0]?.type === "reload";
  } catch {
    return false;
  }
}
// 背後預開的頁點進去時自己重新整理了一次（prerender.js 的 guardPrerender 留了記號）：這不算使用者按的重新整理。
// 開頁時就讀掉、撕掉，之後使用者真的按重新整理照舊清空。
const keptByGuard = (() => {
  if (globalThis.document?.prerendering) return false;
  try {
    const kept = sessionStorage.getItem(KEEP_TAB_KEY) === "1";
    if (kept) sessionStorage.removeItem(KEEP_TAB_KEY);
    return kept;
  } catch {
    return false;
  }
})();
export const TAB_POOL = "mochi.tab.pool.v1";
export const TAB_FUSE = "mochi.tab.fuse.v1";
export function saveTab(key, value) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 存不了：回來就是空的，跟以前一樣 */
  }
}
export function loadTab(key) {
  if (reloaded()) return null;
  return peekTab(key);
}

// 預覽別的房間：即使本頁是重新整理，下一次換房間仍會讀取目的地的分頁存檔。
export function peekTab(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}

/** 墨池開機時呼叫：拿走交接的牌（沒有就是空的池子），順手清掉舊版一直存著的合成池。 */
export function takePool() {
  const [key, note] = ownNote(KEY.handoff);
  pruneNotes(KEY.handoff);
  // 別的分頁寫給它自己的：不拿、也不撕（handoffFrom 等照「沒有便條」）。
  if (!forThisTab(note)) {
    handoffFrom = "";
    handoffWeights = {};
    handoffRecipe = null;
    handoffContext = [];
    return [];
  }
  // 背後預先開的頁（prerender.js）只讀不拿：沒點進去的話便條要留給真的打開的那一次。點進去才拿走。
  const drop = () => {
    try {
      localStorage.removeItem(key);
      localStorage.removeItem(KEY.pool);
    } catch {
      /* 刪不了就算了：下一次還會再試 */
    }
  };
  // 點進去時只撕「讀到的那一張」：讀完之後別頁又寫了新的（卡冊再按一張 ＋、解析池帶過來），新的留著。
  if (globalThis.document?.prerendering) whenActive(() => read(key, null)?.at === note?.at && drop());
  else drop();
  if (!note || !Array.isArray(note.tags) || !noteFresh(note)) {
    handoffContext = [];
    return [];
  }
  handoffFrom = typeof note.from === "string" ? note.from : "";
  handoffWeights = note.weights && typeof note.weights === "object" ? note.weights : {};
  handoffRecipe = recipeOf(note.recipe);
  handoffContext = cleanContextList(note.context);
  return note.tags.filter((t) => typeof t === "string");
}
export const loadFuseSettings = () => read("mochi.fuse.settings.v1", null);
export const loadBans = () => read(KEY.bans, []);
export const saveBans = (tags) => write(KEY.bans, [...tags]);
export const SETTINGS_KEY = KEY.settings;
export const BANS_KEY = KEY.bans;
export const loadSettings = () => read(KEY.settings, null);
export const saveSettings = (s) => write(KEY.settings, s);
export const loadUi = () => read(KEY.ui, {});
export const saveUi = (u) => write(KEY.ui, u);

/** 成品只存得下的欄位：預覽幀（base64）很大，不存。 */
/** 做到一半的 Hires 要存的那一點（墨池、疊印台共用）。 */
export function hiresJobOf(t) {
  const hi = t && t.hi;
  // job：送出去了，接回去；只有 reserved：還排著，用同一個編號重排（hires.js 的 resume）。
  // promptId：ComfyUI 的編號，伺服器重開過還能問它做完了沒。
  return hi && (hi.job || hi.reserved) && (hi.status === "queued" || hi.status === "running")
    ? {
        job: hi.job || null,
        ...(hi.job ? { promptId: hi.promptId || null } : { reserved: hi.reserved, seed: hi.seed }),
        mode: hi.mode,
        scale: hi.scale,
        sampling: hi.sampling || {},
        ...(hi.mode === "face" ? { from: hi.from, stack: !!hi.stack } : {}),
        // 「用目前模型」的 Hires：重新整理後接回去，用的還是那組底模、LoRA 和換過觸發詞的提示詞。
        ...(hi.model ? { model: hi.model } : {}),
        // 哪個分頁做的：那個分頁重新整理時自己接回去（同成品的 owner）。
        ...(hi.owner ? { owner: hi.owner } : {}),
      }
    : null;
}

// 只抽牌、沒送去印的（status "drawn"）不存：重新整理就不見（專案主：只抽牌太佔牆面）。
// 也不再佔掉存檔的上限 —— 以前抽一輪 50 張只抽牌，就把前面印好的圖從存檔裡擠掉。按「印這張」之後才算數。
const keeps = (s) => s && typeof s === "object" && typeof s.id === "string" && s.status !== "drawn";

/** 一張成品存檔時的樣子。 */
function serShot(s) {
  return {
    id: s.id,
    seed: s.seed,
    positive: s.positive,
    mine: s.mine,
    drawn: s.drawn,
    missing: s.missing,
    era: s.era,
    heat: s.heat,
    // 成品實際的尺度（app.js makeShot）。舊存檔沒有這欄就不寫，讀回來照提示詞重算。
    ...(s.shownHeat !== undefined ? { shownHeat: s.shownHeat } : {}),
    width: s.width,
    height: s.height,
    rating: s.rating,
    loras: s.loras,
    ckpt: s.ckpt,
    workflowId: s.workflowId,
    sampling: s.sampling || {},
    // 照這張再印的：提示詞一字不差送出，伺服器也不改寫（排著的換頁回來接著印、同種子重印都要記得）。
    ...(s.keepPrompt ? { keepPrompt: true } : {}),
    // 姿勢參考（pose.js）：這張用的那一份，重印照舊。
    pose: s.pose || null,
    // 自製牌的詞庫外字（app.js 的 makeShot）：「換掉這張重抽」照這張當時的接回去。
    ...(s.extra ? { extra: s.extra } : {}),
    image: s.image || null,
    // 收進作品冊的那一筆（album-save.js）：成品上顯示「已收藏」。
    albumId: s.albumId || null,
    _albumPending: s._albumPending || null,
    weights: s.weights || null,
    // 成品詳情的「換掉這張重抽」換出來的：換了哪幾張（app.js 的 rerollCard），成品上標「換了：A → B」。
    swap: s.swap || null,
    // 卡片群組：這張用了哪幾組（當時的名字、id；換掉一張重抽時照這幾組）。
    ...(s.groups ? { groups: s.groups, groupIds: s.groupIds || null } : {}),
    // Hires 過的：image 是大圖，baseImage 是原圖（再 Hires 從原圖放大、也可以還原）。
    baseImage: s.baseImage || null,
    hires: s.hires || null,
    // 修過臉：from 是修之前那張（再修一次從它開始、拿掉修臉換回它）。
    face: s.face || null,
    // Hires 做到一半：伺服器那邊的工作編號，重新整理之後接回去。
    hiresJob: hiresJobOf(s),
    // 伺服器那邊的出圖工作。畫到一半就重新整理的話，下次打開用它接回去（gen.js 的 resume）。
    job: s.job || null,
    // ComfyUI 那邊的編號：伺服器重開過也能拿它去問這張畫完了沒（gen.js 的 recover）。
    promptId: s.job ? s.promptId || null : null,
    live: !!s.job && (s.status === "running" || s.status === "queued"),
    waiting: isWaiting(s),
    waitedAt: isWaiting(s) ? Date.now() : 0,
    // 排著的那張自己取的工作編號（gen.js 的 enqueue）：接著印時沿用，兩個分頁都接也只畫一次。
    // 別的墨池分頁排的、這頁只是從存檔讀進來顯示：記憶體裡只有存檔的 reserved（沒有 _reserved）。以前這裡寫成 null，
    // 跟存檔對不上，tab-sync 當成「這頁改過」不肯換成那邊印好的，牆上就永遠「等前面的印完」（2026-11-27 同時開好幾個墨池頁）。
    reserved: isWaiting(s) ? s._reserved || s.reserved || null : null,
    // 哪個分頁排的（gen.js 的 enqueue）：那個分頁不在了，重新整理的分頁就接過來印。
    owner: isWaiting(s) || (!!s.job && (s.status === "running" || s.status === "queued")) ? s.owner || null : null,
    status: s.status === "done" ? "done" : s.status === "drawn" ? "drawn" : s.status === "failed" ? "failed" : "stopped",
    note: s.status === "done" || s.status === "drawn" ? "" : s.note || "",
    at: s.at,
  };
}

const SHOT_FIELDS = ["promptId", "seed", "positive", "mine", "drawn", "missing", "era", "heat", "shownHeat", "width", "height", "rating", "loras", "ckpt", "workflowId", "sampling", "pose", "image", "albumId", "weights", "keepPrompt", "swap", "baseImage", "hires", "face", "at"];
/**
 * 別的分頁改過的那一份（存檔的樣子）套回記憶體裡的成品：套完 serShot(s) 跟它一樣，
 * 下次存檔才不會被當成「這邊改過」又把舊的寫回去。
 */
export function applyStored(s, t) {
  s._albumPending = t._albumPending || null;
  for (const k of SHOT_FIELDS) s[k] = t[k];
  s.job = t.job || null;
  s.status = t.status === "done" ? "done" : t.status === "failed" ? "failed" : t.live || t.waiting ? "queued" : "stopped";
  s.note = t.note || "";
  s.hi = t.hiresJob ? { ...t.hiresJob, status: "queued" } : null;
  // Hires 的工作編號也照存檔：別的分頁做完或「還原原圖」了，這邊記憶體裡舊的編號要清掉，
  // 不然輪到這邊接手時拿舊編號接回去，把已還原的原圖又蓋成 Hires 圖（2026-11-20 第五輪檢查）。
  s.hiresJob = t.hiresJob || null;
  // 排著的編號、排它的分頁也照存檔：不然套完再序列化跟存檔對不上，下一次那邊印好又不肯換（永遠「排隊中」）。
  s.reserved = t.reserved || null;
  if (t.owner) s.owner = t.owner;
  return s;
}

// 照時間新到舊排（兩個分頁交錯印的），超過上限的裁掉。
const shotWhen = (s) => Number(s.at) || Date.parse(s.at) || 0;
// 兩個墨池分頁一起開：三方比對合併，不互相蓋（tab-sync.js）。
const shotShelf = makeShelf({
  read: () => read(KEY.shots, []).filter(keeps),
  write: (v) => write(KEY.shots, v),
  max: SHOT_MAX,
  when: shotWhen,
  gone: (ids) => goneShots?.(ids),
});
// 墨池給的：現在記憶體裡的成品、把別的分頁改過的幾張換進來重畫、別的分頁撤下的從牆上拿掉。
let shotsNow = () => [];
let adoptShots = null;
let goneShots = null;
/** 墨池開機時接上：別的分頁收藏、Hires、印好了、撤下了，這邊的畫面跟著換。 */
export function syncShots({ list, adopt, gone }) {
  shotsNow = list;
  adoptShots = adopt;
  goneShots = gone;
}

export function saveShots(shots) {
  const adopted = shotShelf.save(shots.filter(keeps).slice(0, SHOT_MAX).map(serShot));
  if (adopted.length) adoptShots?.(adopted);
}

/** 開頁整理完（app.js 把排著的標成 queued 之後）叫一次：比對的基準換成這頁自己序列化的樣子（tab-sync.js 的 settle）。 */
export function settleShots(shots) {
  shotShelf.settle(shots.filter(keeps).map(serShot));
}

export function loadShots() {
  // 一筆一筆看：清單裡夾著 null、數字的話，後面 s.status 會整頁炸掉。
  // 舊版存下來的只抽牌也略過。
  return shotShelf.load(read(KEY.shots, []).filter(keeps));
}

/** 只看不記：等到輪到這個分頁印的時候（tab-sync.js 的 whenPrinter），重讀還有哪幾張要接著印。 */
export const peekShots = () => read(KEY.shots, []).filter(keeps);

if (typeof addEventListener === "function") {
  addEventListener("storage", (e) => {
    if (e.key !== KEY.shots || !adoptShots) return;
    let stored = [];
    try {
      stored = sameShape(JSON.parse(e.newValue || "[]"), []).filter(keeps);
    } catch {
      return;
    }
    const mine = new Map(shotsNow().map((s) => [s.id, s]));
    const got = shotShelf.changed(stored, (id) => {
      const s = mine.get(id);
      return s && keeps(s) ? serShot(s) : null;
    });
    if (got.length) adoptShots(got);
  });
}
