/**
 * 卡片群組：長相、服裝、姿勢、場景各自可以有好幾組牌（A、B、C），抽牌時選每一段要從哪幾組抽。
 * 存在伺服器（/api/card-groups，card_groups.py），手機、電腦共用一份。
 *
 * 跟牌組不一樣：牌組是「這幾張全部帶上」，群組是「這一段從這裡面挑」。群組只管它有放牌的小類，
 * 沒放的照常從整個詞庫補（設計：docs/superpowers/specs/2026-11-16-card-groups-design.md）。
 *
 * 這一支只有資料和抽牌前的解析，不碰畫面（node 測試直接 import）。
 *   settings.groups = { feature: { ids: [...], mode: "whole" | "mix" }, ... }   哪一段勾了哪幾組（墨池的設定）
 *   withGroupPools(settings, groups, seed) → 多了 groupPools／groupNames 的 settings（引擎只認這兩個）
 */

import { keepTrying } from "./synced-list.js";

export const GROUP_SECTIONS = ["feature", "clothing", "pose", "env"];
export const GROUP_MODES = ["whole", "mix"];
// 角色群組（2026-12-03，docs/superpowers/specs/2026-12-03-character-groups-design.md）：不在 GROUP_SECTIONS 裡 ——
// 那四段在抽牌前照種子解析成 groupPools；角色是交給引擎（characterGroups），疊印台四張試印一次丟給背景執行緒也能各自挑組。
export const CHARACTER_SECTION = "character";
// 勾選裡的「偏好角色」（愛心名單，fav-chars.js）：保留的 id，不是存在伺服器的群組。
export const FAV_GROUP_ID = "fav-chars";

let server = null; // 伺服器上那份（原樣）
let cache = null; // 給畫面、抽牌用的：server 疊上還沒送到的改動
let failed = false; // 上一次讀取沒讀到
let revision = 0;
let loadRequest = 0;
let loading = null;
let loadedAt = 0;
let writeQueue = Promise.resolve();
const listeners = new Set();

const notify = () => {
  for (const fn of listeners) {
    try {
      fn(cache);
    } catch (err) {
      console.error(err);
    }
  }
};

/** 群組清單變了（讀到新的、存了、刪了）就叫 fn(groups)；回傳取消訂閱。 */
export function onGroupsChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function loadGroups({ strict = false, force = false } = {}) {
  if (force || !loading) {
    const p = readGroups().finally(() => {
      if (loading === p) loading = null;
    });
    loading = p;
  }
  try { return await loading; }
  catch (err) { if (strict) throw err; return cache; }
}

/** 試過、但從來沒讀到過（伺服器重開、斷線）：畫面要說「讀不到」，不是「沒有群組」。 */
export const groupsFailed = () => failed && cache === null;
// 從來沒讀到過、或有改動補送不出去：隔幾秒自己再試（讀到了就接著補送）。
let stuck = false;
const again = keepTrying(() => loadGroups(), () => groupsFailed() || stuck);

async function readGroups() {
  const request = ++loadRequest, startedAt = revision;
  let groups;
  try {
    // 卡住不回的也算讀不到：不設時限的話，之後每一次都在等這一個，永遠不會再試。
    const r = await fetch("/api/card-groups", { cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(String(r.status));
    groups = (await r.json()).groups || [];
  } catch (err) {
    failed = true;
    again.later();
    throw err;
  }
  failed = false;
  if (!stuck) again.done();
  // 較晚開始的讀取，或已完成的增刪，才代表目前的群組。
  if (request === loadRequest && startedAt === revision) {
    server = groups;
    cache = withKept(server);
    loadedAt = Date.now();
    notify();
  }
  void sendKept();
  return cache;
}

export async function freshGroups(maxAgeMs) {
  if (cache !== null && Date.now() - loadedAt <= maxAgeMs) return cache;
  return loadGroups();
}

// 背後先開好的頁：點進來時先把前一頁剛記下的改動疊上，不必等伺服器回來才對。
const refresh = () => { if (cache !== null) { repaint(); void loadGroups(); } };
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refresh(); });
  document.addEventListener("prerenderingchange", refresh);
}
if (typeof addEventListener === "function") addEventListener("pageshow", e => { if (e.persisted) refresh(); });

/** 上一次讀到的群組（還沒讀過是 null）。 */
export const cachedGroups = () => cache;

function call(url, method, body) {
  // 伺服器每次回完整清單。增刪（含復原）依序送出，回應跟實際寫入的順序才一致。
  const pending = writeQueue.then(() => requestWrite(url, method, body));
  writeQueue = pending.catch(() => {});
  return pending;
}

async function requestWrite(url, method, body) {
  const r = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) {
    const err = Object.assign(new Error(j.error || `伺服器回 ${r.status}`), { bad: j.bad || [], code: j.code, status: r.status });
    if (r.status === 404 || r.status === 409) await loadGroups({ force: true });
    throw err;
  }
  revision++;
  server = j.groups || server;
  cache = server && withKept(server);
  loadedAt = Date.now();
  notify();
  return j.group;
}

export const saveGroup = (group) => call("/api/card-groups", "POST", group);
export async function deleteGroup(id) {
  const gone = await call(`/api/card-groups/${encodeURIComponent(id)}`, "DELETE");
  // 自己刪的組：還沒送到的改動不用送了，也不要之後才說「沒存到」。
  for (const op of keptOps()) if (op.id === id) forget(op);
  return gone;
}

/* ---------- 還沒送到伺服器的改動（加牌、拿掉、改名） ----------
 * 以前只排在那一頁的記憶裡，一筆一筆送：連加 6 張馬上換房間，還沒輪到的就不見了（每筆 300ms 時只剩 1～3 張）。
 * 現在先記在這個瀏覽器，送到了才拿掉；下一頁（哪一間房都一樣）讀到群組就補送。做法照 synced-list.js：送的是改動，不是整份。
 *   - 一張牌在一組裡只留最後一次的決定（加、或拿掉），一把鑰匙記一筆：加了又拿掉不會照舊的重播，
 *     兩個分頁同時改也各寫各的，不會一個把另一個的整份蓋掉。
 *   - 補送是「照伺服器現在那份套上改動」：已經在裡面的就不送，不會重複；409（別台剛改過）讀新的那份再套一次。
 *   - 群組在別處刪了、伺服器不收：拿掉，並說一聲（onGroupsLost），不救活別人刪掉的組。
 *   - 瀏覽器存不了（空間滿了、無痕模式）：keepChange 回空字串，照舊只排在這一頁。
 */
const OP = "mochi.group.op.v1/";
const opKey = (op) => `${OP}${op.id}/${typeof op.rename === "string" ? "name" : `tag/${op.tag}`}`;
let opCount = 0;
// 這一頁自己排著要送的（book-groups.js 的佇列）：代號 → 鑰匙。補送時略過，不然同一筆送兩次。
const mine = new Map();

function keptOps() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(OP)) continue;
      try {
        const op = JSON.parse(localStorage.getItem(key));
        if (op && typeof op.id === "string" && typeof op.n === "string") out.push(op);
      } catch {
        /* 讀不懂的那一筆略過 */
      }
    }
  } catch {
    /* 沒有 localStorage：當成沒有 */
  }
  return out.sort((a, b) => a.at - b.at || a.seq - b.seq);
}

/** 一筆改動套上去：{ tag, on } 加／拿掉一張，{ rename } 改名。已經是那樣就原封不動回傳同一個物件。 */
export function applyChange(g, op) {
  if (typeof op.rename === "string") return g.name === op.rename ? g : { ...g, name: op.rename };
  if (g.tags.includes(op.tag) === op.on) return g;
  return { ...g, tags: op.on ? [...g.tags, op.tag] : g.tags.filter((t) => t !== op.tag) };
}

function withKept(groups) {
  const ops = keptOps();
  return ops.length ? groups.map((g) => ops.filter((op) => op.id === g.id).reduce(applyChange, g)) : groups;
}

/** 先記在這個瀏覽器。回傳這一筆的代號；存不了回空字串。g：改的那組（名字留著，之後送不到時說得出是哪一組）。 */
export function keepChange(g, change) {
  const at = Date.now(), seq = opCount++;
  const n = `${at.toString(36)}-${seq}-${Math.random().toString(36).slice(2, 8)}`;
  const op = { ...change, id: g.id, name: g.name, at, seq, n };
  const key = opKey(op);
  try {
    // 先拿掉同一張牌上一次的：這次寫不進去的話，也不能留著相反的那一筆，下次開頁照它重播。
    localStorage.removeItem(key);
    localStorage.setItem(key, JSON.stringify(op));
  } catch {
    return "";
  }
  mine.set(n, key);
  return n;
}

/**
 * 這一筆還要不要送：記著的不在了＝別頁已經補送到；換成別頁的另一筆＝在那邊又改了主意，都不用再送。
 * 換成這一頁後來的那筆照樣送（後面那筆會接著送，順序不會錯）；沒記進瀏覽器的（空字串）一律要送。
 */
export function changeKept(n) {
  if (!mine.has(n)) return true;
  try {
    const now = JSON.parse(localStorage.getItem(mine.get(n)))?.n;
    return !!now && mine.has(now);
  } catch {
    return true;
  }
}

/** 送到了（或不用送了）。只拿掉這一筆，後來又改的那一筆留著。 */
export function dropChange(n) {
  if (mine.has(n)) forget({ n }, mine.get(n));
  mine.delete(n);
  repaint();
}

function forget(op, key = opKey(op)) {
  try {
    if (JSON.parse(localStorage.getItem(key))?.n === op.n) localStorage.removeItem(key);
  } catch {
    /* 拿不掉：下次補送時看到已經在裡面，不會重複 */
  }
}

/** 記著的改動變了：疊好的那份跟著換；真的不一樣才通知。 */
function repaint() {
  if (!server) return;
  const next = withKept(server);
  if (JSON.stringify(next) === JSON.stringify(cache)) return;
  cache = next;
  notify();
}

const lostListeners = new Set();
const lost = [];
/** 補送不進去的（群組刪了、伺服器不收）：fn({ name, count })。還沒人聽時先留著。 */
export function onGroupsLost(fn) {
  lostListeners.add(fn);
  for (const x of lost.splice(0)) fn(x);
  return () => lostListeners.delete(fn);
}
function giveUp(ops) {
  for (const op of ops) forget(op);
  const x = { name: ops.at(-1).name || "", count: ops.length };
  if (lostListeners.size) for (const fn of lostListeners) fn(x);
  else lost.push(x);
}

let sending = false;
/** 把上一頁沒送到的補上：每次讀到群組之後叫。背後預先開著的、看不到的分頁不送（前面那頁正在送）。 */
async function sendKept() {
  if (sending || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
  const left = (id) => keptOps().filter((op) => !mine.has(op.n) && (!id || op.id === id));
  sending = true;
  stuck = false;
  try {
    for (const id of new Set(left().map((op) => op.id))) {
      for (let tries = 0; ; tries++) {
        // 每一趟都重看記著的、伺服器那份：等的時候別頁可能已經送到，或又改了。
        const ops = left(id);
        if (!ops.length) break;
        const cur = server?.find((g) => g.id === id);
        if (!cur) {
          giveUp(ops);
          break;
        }
        const next = ops.reduce(applyChange, cur);
        try {
          if (next !== cur) await saveGroup(next);
          for (const op of ops) forget(op);
          break;
        } catch (err) {
          // 409：call 已經重讀過（刪掉的那組就不在了），照新的那份再套一次。
          if (err.status === 409 && tries < 5) continue;
          if (err.status === 400) {
            giveUp(ops);
            break;
          }
          stuck = true;
          again.later();
          return;
        }
      }
    }
    again.done();
  } finally {
    sending = false;
    repaint();
  }
}

/** 設定裡一段的勾選，整理成 { ids, mode }（壞的、重複的拿掉）。
 * 角色：舊設定的「只抽偏好角色」（characterFavOnly）當成只勾了偏好角色、混著抽 —— 跟以前抽出來一樣，不用改存檔。 */
export function pickOf(settings, section) {
  const raw = settings?.groups?.[section];
  const ids = Array.isArray(raw?.ids) ? [...new Set(raw.ids.filter((x) => typeof x === "string" && x))] : [];
  if (section === CHARACTER_SECTION && !ids.length && settings?.characterFavOnly) return { ids: [FAV_GROUP_ID], mode: "mix" };
  return { ids, mode: GROUP_MODES.includes(raw?.mode) ? raw.mode : "whole" };
}

/**
 * 角色群組抽牌那一刻的樣子（給引擎的 settings.characterGroups）：{ mode, pools: [[tag…]…], names, ids }。
 * 偏好角色展開成 favList；勾了但刪掉、空的組略過；一組都沒有回 null（引擎照舊從所有角色抽）。
 * 群組清單還沒讀到（groups 是 null）時只算得出偏好角色那一組。
 */
export function characterGroupsOf(settings, groups, favList) {
  const { ids, mode } = pickOf(settings, CHARACTER_SECTION);
  if (!ids.length) return null;
  const byId = new Map((groups || []).map((g) => [g.id, g]));
  const pools = [];
  const names = [];
  const used = [];
  for (const id of ids) {
    const g = id === FAV_GROUP_ID ? { name: "偏好角色", tags: favList || [] } : byId.get(id);
    if (!g || (id !== FAV_GROUP_ID && g.section !== CHARACTER_SECTION) || !g.tags?.length) continue;
    pools.push([...g.tags]);
    names.push(g.name);
    used.push(id);
  }
  return pools.length ? { mode, pools, names, ids: used } : null;
}

// 跟引擎同一個 mulberry32；挑「整組一起」用哪一組用種子派生的獨立亂數，主亂數一次都不多吃。
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SECTION_SALT = { feature: 0x0c4a7d11, clothing: 0x1b93e5a7, pose: 0x2f6c0b39, env: 0x3d18f4c5 };

/**
 * 這一張要用的群組牌：{ groupPools: { section: [tags] }, groupNames: { section: [名字] }, groupIds: { section: [id] } }。
 * 勾了但已經刪掉、或是空的群組略過；一段整個沒有東西就不放那一段（引擎照舊抽）。
 * 整組一起：每一段各自用 (seed ^ 段落的鹽) 挑一組，同一顆種子永遠挑同一組。
 * keep（{ section: [id] }）：這幾段直接用這幾組，不再挑 —— 「同一個人」第 2 張起沿用第 1 張挑中的長相群組。
 * options.only：只用該張圖原本的群組，忽略目前勾選；沒列的段落不使用群組。
 * 勾的組有設張數的（settings.groupCount）：這張真的用到的那幾組列在 groupCounts，引擎照它抽。
 * options.usable：整組一起先排除沒有任何可用牌的群組；舊的第四參數仍可直接傳 keep。
 */
export function resolveGroupPools(settings, groups, seed, options = null) {
  const { keep, only, usable } = options && ["keep", "only", "usable"].some(k => k in options) ? options : { keep: options };
  const byId = new Map((groups || []).map((g) => [g.id, g]));
  const groupPools = {};
  const groupNames = {};
  const groupIds = {};
  // 所有勾的群組的牌（不管這張挑到哪一組）：尺度格的群組格照這份算，跟面板同一份（engine.js heatGroupCellsOf）。
  const groupPoolsAll = {};
  const groupCounts = [];
  for (const section of GROUP_SECTIONS) {
    const pick = pickOf(settings, section);
    const ids = only != null ? only[section] || [] : pick.ids;
    const mode = pick.mode;
    let chosen = ids.map((id) => byId.get(id)).filter((g) => g && g.section === section && g.tags?.length);
    if (mode === "whole" && usable) chosen = chosen.filter(g => g.tags.some(usable));
    if (!chosen.length) continue;
    let use = chosen;
    const kept = keep?.[section] ? chosen.filter((g) => keep[section].includes(g.id)) : [];
    if (only != null) use = chosen;
    else if (kept.length) use = kept;
    else if (mode === "whole" && chosen.length > 1) {
      const rand = mulberry32((((Number(seed) >>> 0) ^ SECTION_SALT[section]) >>> 0));
      use = [chosen[Math.floor(rand() * chosen.length)]];
    }
    groupPools[section] = [...new Set(use.flatMap((g) => g.tags))];
    groupPoolsAll[section] = [...new Set(chosen.flatMap((g) => g.tags))];
    groupNames[section] = use.map((g) => g.name);
    groupIds[section] = use.map((g) => g.id);
    for (const g of use) {
      const range = settings.groupCount?.[g.id];
      if (range) groupCounts.push({ section, tags: [...g.tags], range });
    }
  }
  return { groupPools, groupNames, groupIds, groupPoolsAll, groupCounts };
}

/** 給引擎的 settings：多了這一張的 groupPools／groupNames／groupIds。沒勾群組就原封不動回傳同一個物件。 */
export function withGroupPools(settings, groups, seed, options = null) {
  if (!settings?.groups && options?.only == null) return settings;
  const { groupPools, groupNames, groupIds, groupPoolsAll, groupCounts } = resolveGroupPools(settings, groups, seed, options);
  if (!Object.keys(groupPools).length && options?.only == null) return settings;
  return { ...settings, groupPools, groupNames, groupIds, groupPoolsAll, ...(groupCounts.length ? { groupCounts } : {}) };
}
