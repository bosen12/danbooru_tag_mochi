// 避開重複（V7.3）：最近 100 批 AI 補牌的整手牌，存在 localStorage，跨分頁、重開都在。
// 每批一個 key（時間在 key 裡），寫入只新增、不改別人的，好幾個分頁同時抽不會互相蓋掉；
// 超過 100 批從最舊的刪。開關關著也照記，打開馬上接得上。存不進去（禁用、滿了）時記在這一頁。

export const HAND_PREFIX = "mochi.hand.v1.";
export const AVOID_KEY = "mochi.avoidRepeats";
export const HAND_LIMIT = 100;
export const HAND_SIZE = 50;

// key：前綴＋時間（base36 九位）＋分頁代號（六位）＋序號（四位）。格式不對的當壞掉的清掉。
const KEY = /^mochi\.hand\.v1\.[0-9a-z]{9}\.[0-9a-z]{6}\.[0-9a-z]{4}$/;
const MAX_T = 36 ** 9 - 1; // 時間封頂：被亂改成超大的 key 也不會讓新的 key 爆出九位、被當壞的清掉
const TAB = Math.random().toString(36).slice(2, 8).padEnd(6, "0");
let seq = 0;
let last = 0;
let avoidLocal = null;
let avoidPinned = false; // 開關寫不進儲存（或寫了讀不回來）：這一頁照自己記的
const local = new Map(); // 這一頁自己記的：存不進去時還讀得到

function store() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function clean(tags) {
  const out = [];
  const seen = new Set();
  for (const t of Array.isArray(tags) ? tags : []) {
    const s = typeof t === "string" ? t.trim() : "";
    if (!s || s.length > 200 || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= HAND_SIZE) break;
  }
  return out;
}

// 存著的每一批：good 由新到舊；bad 是前綴對、格式不對的。不是我們的不碰。
function scan(ls) {
  const good = [];
  const bad = [];
  try {
    for (let i = 0, n = ls.length; i < n; i++) {
      const k = ls.key(i);
      if (typeof k === "string" && k.startsWith(HAND_PREFIX)) (KEY.test(k) ? good : bad).push(k);
    }
  } catch {}
  return { good: good.sort().reverse(), bad };
}

function parse(raw) {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? clean(v) : null;
  } catch {
    return null;
  }
}

function entries() {
  const all = new Map(local);
  const ls = store();
  if (ls) {
    for (const k of scan(ls).good) {
      if (all.has(k)) continue;
      let tags = null;
      try {
        tags = parse(ls.getItem(k));
      } catch {}
      if (tags && tags.length) all.set(k, tags);
    }
  }
  return [...all.entries()].sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
}

/** 最近 100 批，最新在前；每批是字串陣列（最多 50 張）。 */
export function readHandHistory() {
  return entries().slice(0, HAND_LIMIT).map(([, tags]) => tags.slice());
}

function prune(ls) {
  // 由新到舊數到 100 批好的；內容壞的不佔名額、一起清掉（先截 100 再清壞的會少一批）
  const { good, bad } = scan(ls);
  let kept = 0;
  for (const k of good) {
    let ok = false;
    if (kept < HAND_LIMIT) {
      try {
        ok = !!parse(ls.getItem(k))?.length;
      } catch {
        ok = true; // 讀不到不代表壞，別刪
      }
    }
    if (ok) kept++;
    else bad.push(k);
  }
  for (const k of bad) {
    try {
      ls.removeItem(k);
    } catch {}
  }
}

/** 記一批整手牌（不管開關）。回傳實際記下的牌；空的不記，回傳 null。 */
export function rememberHand(tags) {
  const hand = clean(tags);
  if (!hand.length) return null;
  const ls = store();
  // 時間不倒退：電腦時間被調回去，新的一批還是排在最前面
  const now = Date.now();
  const newest = entries()[0]?.[0];
  const seen = newest ? parseInt(newest.slice(HAND_PREFIX.length, HAND_PREFIX.length + 9), 36) || 0 : 0;
  last = Math.min(MAX_T, Math.max(now, last + 1, seen + 1));
  const key = HAND_PREFIX + last.toString(36).padStart(9, "0") + "." + TAB + "." + (seq++ % 36 ** 4).toString(36).padStart(4, "0");
  local.set(key, hand);
  if (local.size > HAND_LIMIT) local.delete([...local.keys()].sort()[0]);
  if (ls) {
    const value = JSON.stringify(hand);
    for (let i = 0; i < 2; i++) {
      try {
        ls.setItem(key, value);
        break;
      } catch {
        prune(ls); // 滿了：先清舊的再試一次
      }
    }
    prune(ls);
  }
  return hand.slice();
}

/** 「避開重複」開關，預設開。 */
export function avoidRepeats() {
  if (!avoidPinned) {
    try {
      const v = store()?.getItem(AVOID_KEY);
      if (v === "0") return false;
      if (v === "1") return true;
    } catch {}
  }
  return avoidLocal ?? true;
}

export function setAvoidRepeats(on) {
  avoidLocal = !!on;
  const want = on ? "1" : "0";
  let ok = false;
  try {
    const ls = store();
    if (ls) {
      ls.setItem(AVOID_KEY, want);
      ok = ls.getItem(AVOID_KEY) === want;
    }
  } catch {}
  avoidPinned = !ok; // 寫不進去時別讓儲存裡的舊值蓋掉剛切的
  tellAvoid();
  return avoidLocal;
}

// 同一顆開關有兩個地方：合成池的AI補牌面板、抽牌列。一邊切（或別的分頁切），另一邊的鈕跟著亮滅。
const avoidListeners = new Set();
function tellAvoid() {
  for (const fn of [...avoidListeners]) fn();
}
export function onAvoidChange(fn) {
  avoidListeners.add(fn);
  return () => avoidListeners.delete(fn);
}
globalThis.addEventListener?.("storage", (e) => {
  if (e.key === null || e.key === AVOID_KEY) tellAvoid();
});
