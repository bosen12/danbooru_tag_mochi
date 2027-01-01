import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
// 開源版把 web6/ 合進 web/：兩邊都跑得動。
import { existsSync as hasPath } from "node:fs";
const W = hasPath(new URL("../web6", import.meta.url)) ? "web6" : "web";
const { resolveGroupPools, withGroupPools, loadGroups, freshGroups, saveGroup, cachedGroups, pickOf, applyChange } = await import("../" + W + "/card-groups.js");
const groups = [
  { id: "a", section: "feature", name: "A", tags: ["a"] },
  { id: "b", section: "feature", name: "B", tags: ["b"] },
  { id: "c", section: "clothing", name: "C", tags: ["c"] },
];
const settings = { groups: { feature: { ids: ["a", "b"], mode: "whole" }, clothing: { ids: ["c"] } } };
for (let seed = 0; seed < 100; seed++) {
  const opts = { usable: t => t === "b" };
  assert.deepEqual(resolveGroupPools(settings, groups, seed, opts).groupIds.feature, ["b"]);
  assert.deepEqual(resolveGroupPools(settings, groups, seed, opts), resolveGroupPools(settings, groups, seed, opts));
}
assert.deepEqual(resolveGroupPools(settings, groups, 1, { usable: () => false }).groupPools, {});
assert.deepEqual(withGroupPools({ groups: { feature: { ids: ["b"] } } }, groups, 1, { only: { feature: ["a"] } }).groupIds, { feature: ["a"] });
assert.deepEqual(withGroupPools({}, groups, 1, { only: { feature: ["a", "b"] } }).groupIds, { feature: ["a", "b"] });
assert.deepEqual(resolveGroupPools(settings, groups, 1, { feature: ["a"] }).groupIds.feature, ["a"]);
assert.deepEqual(resolveGroupPools({ groups: { feature: { ids: ["b"] } } }, groups, 1, { keep: { feature: ["a"] } }).groupIds.feature, ["b"]);
assert.deepEqual(resolveGroupPools(settings, groups, 1, { only: { feature: ["a", "gone"] } }).groupIds, { feature: ["a"] });
assert.deepEqual(resolveGroupPools({ groups: { feature: { ids: ["a", "b"], mode: "mix" } } }, groups, 1, { usable: () => false }).groupPools.feature, ["a", "b"]);
assert.deepEqual(withGroupPools({ ...settings, groupPools: { feature: ["old"] } }, groups, 1, { only: {} }).groupPools, {});
let calls = 0, release;
globalThis.fetch = () => { calls++; return new Promise(r => release = () => r({ ok: true, json: async () => ({ groups }) })); };
const one = loadGroups(); const two = loadGroups();
assert.equal(calls, 1); release(); await Promise.all([one, two]);
await freshGroups(10000); assert.equal(calls, 1);
globalThis.fetch = async () => { throw new Error("offline"); };
assert.equal(await freshGroups(-1), cachedGroups());
for (const status of [404, 409]) {
  let reads = 0;
  globalThis.fetch = async (url, opts) => opts?.method ? { ok: false, status, json: async () => ({ error: "bad", code: "stale", bad: ["a"] }) } : (reads++, { ok: true, json: async () => ({ groups: [] }) });
  await assert.rejects(saveGroup(groups[0]), e => e.status === status && e.code === "stale" && e.bad[0] === "a");
  assert.equal(reads, 1); assert.deepEqual(cachedGroups(), []);
}
console.log("all ok: group selection, cache, write errors");

// 書架以最小畫面替身測真正事件與延遲回應，不依賴瀏覽器。
// 只認得「.class」和「.class[data-id="x"]」；夠書架、標頭用（patchShelf／patchHead 換掉其中幾塊）。
const matches = (node, selector) => {
  const [, name, id] = /^\.([\w-]+)(?:\[data-id="([^"]*)"\])?/.exec(selector.trim()) || [];
  return !!name && !!node.class?.split(" ").includes(name) && (id === undefined || node.dataset.id === id);
};
class Node {
  constructor(tag, attrs = {}, children = []) {
    Object.assign(this, attrs);
    this.tag = tag;
    this.dataset ||= {};
    this.replaceChildren(children);
  }
  replaceChildren(...children) {
    this.children = children.flat(Infinity).filter(x => x != null);
    for (const c of this.children) if (c instanceof Node) c.parent = this;
  }
  append(node) { this.children.push(node); if (node instanceof Node) node.parent = this; }
  addEventListener(type, fn) { this[`on${type}`] = fn; }
  setAttribute(key, value) { this[key] = value; }
  getAttribute(key) { return this[key]; }
  click() { return this.onclick?.({ currentTarget: this }); }
  removeAttribute(key) { delete this[key]; }
  get className() { return this.class || ""; }
  get classList() { return { contains: (c) => this.className.split(" ").includes(c), add: (c) => { this.class = (this.className + " " + c).trim(); } }; }
  get childElementCount() { return this.children.filter(c => c instanceof Node).length; }
  // 內容一樣就一樣（事件處理器不算）：標頭拿它判斷哪一塊要換。
  get outerHTML() {
    const attrs = Object.entries(this).filter(([k, v]) => !["children", "parent", "tag"].includes(k) && typeof v !== "function").map(([k, v]) => `${k}=${JSON.stringify(v)}`);
    return `<${this.tag} ${attrs.join(" ")}>${this.children.map(c => c instanceof Node ? c.outerHTML : String(c)).join("")}</${this.tag}>`;
  }
  before(node) { const a = this.parent.children; a.splice(a.indexOf(this), 0, node); node.parent = this.parent; }
  remove() { const a = this.parent?.children; if (a) a.splice(a.indexOf(this), 1); this.parent = null; }
  replaceWith(node) { const a = this.parent.children; a[a.indexOf(this)] = node; node.parent = this.parent; this.parent = null; }
  querySelector(selector) {
    for (const node of this.children) {
      if (!(node instanceof Node)) continue;
      if (selector.split(",").some(s => matches(node, s))) return node;
      const found = node.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (!(c instanceof Node)) continue;
        if (selector.split(",").some(s => matches(c, s))) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  focus() {}
  select() {}
  scrollIntoView() {}
  getBoundingClientRect() { return { height: 0, ...this.rect }; }
}
const head = new Node("div"), shelf = new Node("div"), body = new Node("body");
let store = [{ id: "g-a", name: "長相 A", section: "feature", tags: [], updatedAt: 1 }];
const subscribers = [], writes = [], messages = [], scrolls = [];
let navigations = 0;
const cards = ["a", "b"].map(tag => ({ tag, zh: tag, item: { section: "feature" } }));
const context = {
  document: { body, documentElement: new Node("html"), getElementById: id => id === "book-shelf" ? shelf : head, querySelector: () => null },
  innerHeight: 844, scrollY: 0, scrollTo: to => scrolls.push(to),
  localStorage: { getItem: () => "0" }, CSS: { escape: x => x },
  el: (tag, attrs, ...children) => new Node(tag, attrs, children),
  cachedGroups: () => store, loadGroups: async () => store,
  // 這一段測「瀏覽器存不了」（keepChange 回空字串）：照舊只排在這一頁。記進瀏覽器再補送的在檔尾。
  applyChange, keepChange: () => "", changeKept: () => true, dropChange() {}, groupsFailed: () => false, onGroupsLost() {}, keepTrying: () => ({ later() {}, done() {} }),
  onGroupsChange: fn => subscribers.push(fn),
  saveGroup: group => new Promise((resolve, reject) => writes.push({ group, reject, finish() {
    store = store.map(g => g.id === group.id ? { ...group, updatedAt: g.updatedAt + 1 } : g);
    subscribers.forEach(fn => fn()); resolve(store.find(g => g.id === group.id));
  } })),
  deleteGroup: async () => {}, GROUP_SECTIONS: ["feature"],
  // 角色群組（2026-12-03）：書架多一段角色、面板第一列偏好角色
  CHARACTER_SECTION: "character", FAV_GROUP_ID: "fav-chars",
  favChars: { list: () => [], onChange() {} }, heartIcon: () => new Node("span", {}, []),
  SECTION_ZH: { feature: "長相" }, SECTION_SUIT: { feature: "look" },
  english: false, tr: x => x, toast: x => messages.push(x), friendlyError: e => e.message,
  reducedMotion: () => true, cue() {}, ghostOut: () => null, heightChange: () => null, swapIn() {}, seat() {}, enter() {}, refuse() {}, setTimeout, clearTimeout, addEventListener() {},
  groupChips: () => [], groupSlotKey: () => "slot", history: { replaceState() {} }, location: {},
};
const source = readFileSync(new URL("../" + W + "/book-groups.js", import.meta.url), "utf8")
  .replace(/^import .*;\r?$/gm, "").replace(/^export (?=function|const)/gm, "");
vm.runInNewContext(source + "\nglobalThis.mount = mountBookGroups;", context);
let gridRenders = 0;
const book = context.mount({ lib: { cards, byTag: new Map(cards.map(c => [c.tag, c])) }, assets: { art: () => null }, visible: () => true, onChange() { gridRenders++; }, toMochi: () => navigations++ });
await book.openFromHash("#groups=g-a");
await head.querySelector(".bsh-edit").onclick();
const tick = async () => { for (let n = 0; n < 15; n++) await Promise.resolve(); };
const gridBefore = gridRenders;
const nameBefore = head.querySelector(".bsh-name");
book.toggle(cards[0]); await tick();
book.toggle(cards[1]); await tick();
assert.equal(writes.length, 1);
assert.equal(book.has("b"), true);
assert.equal(head.querySelector(".bsh-save").children[0], "已儲存", "存得快：不跳「儲存中…」（存超過 400ms 才寫）");
const done = head.querySelector(".bsh-edit").onclick();
await tick(); assert.equal(book.editing(), true);
writes[0].finish(); await tick();
assert.equal(book.has("b"), true, "舊回應不能抹掉新蓋的章");
assert.equal(gridRenders, gridBefore, "加牌模式裡存好：牌格不重畫（章已經蓋好）");
assert.equal(head.querySelector(".bsh-name"), nameBefore, "標頭沒有整個重做（名字欄還是同一個）");
assert.equal(head.querySelector(".bsh-count").children[0], "長相 · 2 張", "張數跟著換");
assert.equal(writes.length, 2);
writes[1].finish(); await done;
assert.equal(book.editing(), false);
await head.querySelector(".bsh-edit").onclick();
book.toggle(cards[0]); await tick();
writes[2].reject(Object.assign(new Error("wrong section"), { bad: ["a", "b", "c", "d"] }));
await tick();
await head.querySelector(".bsh-edit").onclick();
assert.equal(book.editing(), true, "失敗時完成不能離開編輯");
assert.equal(head.querySelector(".bsh-save").children[0], "存檔失敗 · 重試");
assert.ok(messages.some(m => /a、b、c.*等 4 張/.test(m)));
assert.match(messages.at(-1), /還沒存到/, "被擋下的操作要說為什麼");
// 又點一張：先記著，也要說一聲；重試時一起存。
book.toggle(cards[1]); await tick();
assert.equal(writes.length, 3, "前面沒存到，後面的先不送");
assert.match(messages.at(-1), /先記著/);
const use = head.querySelector(".bsh-acts").children[1];
await use.onclick({ currentTarget: use });
assert.equal(navigations, 0);
head.querySelector(".bsh-save").onclick(); await tick();
assert.equal(writes.length, 4);
writes[3].finish(); await tick();
writes[4].finish(); await tick();
assert.equal(store[0].tags.join(), "", "沒存到的兩筆都存進去了");
await head.querySelector(".bsh-edit").onclick();
assert.equal(book.editing(), false);
// 牌的詳情裡加進群組，存檔失敗一次（2026-12-24）：以前沒在看任何一組時，畫面上沒有地方可以重試，
// 之後書架上每一組、＋、刪除點了都沒反應，那張牌也一直沒存到。
assert.equal(await book.clear(), true);
const retryOnShelf = () => shelf.querySelector(".bsh-save");
assert.equal(retryOnShelf(), null);
const detail = book.detailRow(cards[0]);
const chip = detail.querySelector(".bs-chip");
chip.animate = () => {};
const n0 = writes.length;
chip.onclick({ currentTarget: chip }); await tick();
writes[n0].reject(new Error("disk busy")); await tick();
assert.equal(messages.at(-1), "disk busy");
assert.equal(retryOnShelf()?.children[0], "存檔失敗 · 重試", "書架上看得到重試");
assert.equal(shelf.querySelector(".bs-count").textContent ?? shelf.querySelector(".bs-count").children[0], "1 張", "沒存到的那張還記著");
for (const act of [() => shelf.querySelector(".bs-tile").click(), () => shelf.querySelector(".bs-new").click()]) {
  messages.length = 0;
  await act();
  assert.match(messages.at(-1) || "", /還沒存到/, "點群組、＋ 要說為什麼沒反應");
}
assert.equal(book.active(), null);
assert.equal(writes.length, n0 + 1);
// 收起再展開，重試還在。
shelf.querySelector(".bs-fold").click(); shelf.querySelector(".bs-fold").click();
assert.ok(retryOnShelf());
retryOnShelf().click(); await tick();
assert.equal(retryOnShelf(), null);
writes[n0 + 1].reject(new Error("still busy")); await tick();
assert.ok(retryOnShelf(), "重試又失敗：重試鈕還在");
retryOnShelf().click(); await tick();
writes[n0 + 2].finish(); await tick();
assert.equal(store[0].tags.join(), "a", "重試成功：那張牌存進去了");
assert.equal(retryOnShelf(), null);
await shelf.querySelector(".bs-tile").click();
assert.equal(book.active().id, "g-a", "一切恢復");
assert.equal(await book.clear(), true);
// 手機書架攤開時標頭在畫面底下：點開那組要捲過去；看得到就不動，關掉也不動（2026-12-25）。
assert.equal(scrolls.length, 0);
head.rect = { top: 1254, bottom: 1300 };
await shelf.querySelector(".bs-tile").click();
assert.deepEqual(scrolls.map(x => ({ ...x })), [{ top: 1246, behavior: "auto" }], "捲到標頭；減少動態時不用滑的");
assert.equal(await book.clear(), true);
head.rect = { top: 480, bottom: 540 };
await shelf.querySelector(".bs-tile").click();
assert.equal(scrolls.length, 1, "標頭看得到就不捲");
assert.equal(await book.clear(), true);
store.push({ id: "g-c", section: "feature", name: "長相 C", tags: [] });
const row = book.detailRow(cards[0]);
row.querySelector(".bs-chip-new").onclick({ currentTarget: new Node("button") });
await tick(); assert.equal(writes.at(-1).group.name, "長相 B");
store = Array.from({ length: 26 }, (_, i) => ({ id: `g-${i}`, section: "feature", name: `長相 ${String.fromCharCode(65 + i)}`, tags: [] }));
book.detailRow(cards[0]).querySelector(".bs-chip-new").onclick({ currentTarget: new Node("button") });
await tick(); assert.equal(writes.at(-1).group.name, "長相 A2");
console.log("all ok: optimistic stamps, save barriers, retry, error cards, unused names");

// 面板的英文預覽、警告與鍵盤選項使用實際事件處理器驗證。
let sheet, current = { groups: { feature: { ids: ["g-a", "g-e"], mode: "whole" } } };
const panelGroups = [
  { id: "g-a", section: "feature", name: "原樣組名", tags: ["blue_eyes", "missing"] },
  { id: "g-e", section: "feature", name: "空組", tags: [] },
];
const slotEngine = await import("../web/engine.js").then(({ SLOT_SECTIONS, slotKeyOf, slotSubsOf, slotTuned, GROUP_COUNT_MAX, groupCountOf, setGroupCount, clearGroupCount }) =>
  ({ SLOT_SECTIONS, slotKeyOf, slotSubsOf, slotTuned, GROUP_COUNT_MAX, groupCountOf, setGroupCount, clearGroupCount }));
const panelContext = {
  ...context, english: true, cachedGroups: () => panelGroups, pickOf,
  onGroupsChange() {}, openSheet: (title, node) => { sheet = node; },
  requestAnimationFrame: fn => fn(),
  // 每張抽幾張、每格的小分類（slot-subs.js 自己的畫面由 test_slot_subs_browser 檢查）
  ...slotEngine, rangeControl: () => ({ box: new Node("div"), sync() {} }),
};
const panelSource = readFileSync(new URL("../" + W + "/group-picks.js", import.meta.url), "utf8")
  .replace(/^import .*;\r?$/gm, "").replaceAll("export const", "const").replace("export function", "function");
vm.runInNewContext(panelSource + "\nglobalThis.mount = mountGroupPicks;", panelContext);
const panel = panelContext.mount({ settings: () => current, setSettings: patch => { current = { ...current, ...patch }; }, cardOf: t => t === "blue_eyes" ? { zh: "藍眼", item: { section: "feature" } } : null, poolTags: () => [], blocked: () => "blocked" });
const pill = panel.pill("feature"); pill.click();
assert.equal(sheet.querySelector(".gp-row-name").children[0], "原樣組名");
assert.equal(sheet.querySelector(".gp-row-tags").children[0], "blue eyes, missing");
assert.equal(sheet.querySelector(".gp-row-tags").dataset.noI18n, undefined);
const texts = node => node instanceof Node ? node.children.flatMap(texts) : [String(node)];
assert.ok(texts(sheet).includes("1 張已不在詞庫中，存檔時會移除"));
assert.ok(texts(sheet).includes("1 張在現在的設定下抽不到（分級、性別、時代）"));
const seg = sheet.querySelector(".gp-seg");
const radios = seg.children.filter(x => x.role === "radio");
assert.deepEqual(radios.map(x => x.tabIndex), [0, -1]);
for (const [key, expected] of [["ArrowRight", "mix"], ["Home", "whole"], ["End", "mix"], ["ArrowDown", "whole"], ["ArrowLeft", "mix"], ["ArrowUp", "whole"]]) {
  seg.onkeydown({ key, target: radios.find(x => x.tabIndex === 0), preventDefault() {} });
  assert.equal(current.groups.feature.mode, expected);
  assert.equal(radios.filter(x => x.tabIndex === 0).length, 1);
}
current = { groups: { feature: { ids: ["g-e"] } } };
panel.paint("feature");
assert.equal(pill.querySelector(".gp-pill-more").textContent, "空");
console.log("all ok: English previews, separate warnings, empty pills, radio keys");

const events = new Map();
globalThis.document = { visibilityState: "hidden", addEventListener: (name, fn) => events.set(name, fn) };
globalThis.addEventListener = (name, fn) => events.set(name, fn);
const lifecycle = await import("../" + W + "/card-groups.js?lifecycle-test");
let refreshes = 0;
globalThis.fetch = async () => { refreshes++; return { ok: true, json: async () => ({ groups }) }; };
events.get("prerenderingchange")(); await tick(); assert.equal(refreshes, 0);
await lifecycle.loadGroups(); assert.equal(refreshes, 1);
events.get("visibilitychange")(); await tick(); assert.equal(refreshes, 1);
document.visibilityState = "visible";
events.get("visibilitychange")(); await tick(); assert.equal(refreshes, 2);
events.get("pageshow")({ persisted: false }); await tick(); assert.equal(refreshes, 2);
events.get("pageshow")({ persisted: true }); await tick(); assert.equal(refreshes, 3);
events.get("prerenderingchange")(); await tick(); assert.equal(refreshes, 4);
globalThis.fetch = async () => { throw new Error("offline"); };
await assert.rejects(lifecycle.loadGroups({ strict: true }), /offline/);
delete globalThis.document;
delete globalThis.addEventListener;
console.log("all ok: visibility, BFCache, prerender activation, strict loads");

// ---------- 讀不到會自己再試、沒存完就換房間不會掉牌（2026-12-27） ----------
// 真的 card-groups.js＋book-groups.js＋keepTrying 跑在同一個環境裡當「一頁」，接一個照 card_groups.py 規矩回的假伺服器。
// 時間縮成十分之一（每筆存檔 300ms → 30ms，3 秒後再試 → 0.3 秒）。
const strip = (file) => readFileSync(new URL("../" + W + "/" + file, import.meta.url), "utf8").replace(/^import .*;\r?$/gm, "").replace(/^export (?=async|function|const)/gm, "");
const keepTryingSource = "function keepTrying" + strip("synced-list.js").split("function keepTrying")[1];
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (ok, what) => { for (let n = 0; !ok(); n++) { assert.ok(n < 300, "等不到：" + what); await wait(10); } };

function newServer(tags = []) {
  const s = { groups: [{ id: "g-a", name: "長相 A", section: "feature", tags, createdAt: 1, updatedAt: 1 }], down: false, delay: 0, gets: 0, posts: 0, conflicts: 0, before: null };
  s.group = () => s.groups.find((g) => g.id === "g-a");
  s.edit = (patch) => Object.assign(s.group(), patch, { updatedAt: s.group().updatedAt + 1 });
  s.answer = async (url, opts = {}) => {
    const reply = (status, body) => ({ ok: status < 300, status, json: async () => structuredClone(body) });
    if (!opts.method) {
      s.gets++;
      if (s.down) throw new Error("Failed to fetch");
      return reply(200, { groups: s.groups });
    }
    s.posts++;
    if (s.delay) await wait(s.delay);
    if (s.down) throw new Error("Failed to fetch");
    s.before?.();
    const want = JSON.parse(opts.body), hit = s.groups.find((g) => g.id === want.id);
    if (!hit) return s.conflicts++, reply(409, { ok: false, code: "gone", error: "這個群組已經在別的地方刪掉了" });
    if (want.updatedAt < hit.updatedAt) return s.conflicts++, reply(409, { ok: false, code: "stale", error: "這個群組剛在別的地方改過，已經換成最新的那份" });
    Object.assign(hit, { name: want.name, tags: want.tags, updatedAt: hit.updatedAt + 1 });
    return reply(200, { ok: true, group: hit, groups: s.groups });
  };
  return s;
}
function newBrowser() {
  const map = new Map();
  const ls = { full: false, get length() { return map.size; }, key: (i) => [...map.keys()][i] ?? null, getItem: (k) => map.get(k) ?? null, removeItem: (k) => void map.delete(k), setItem(k, v) { if (ls.full) throw new Error("QuotaExceededError"); map.set(k, String(v)); } };
  ls.setItem("mochi.book.shelf.v1", "0");
  ls.ops = () => [...map.keys()].filter((k) => k.startsWith("mochi.group.op."));
  return ls;
}
const six = ["a", "b", "c", "d", "e", "f"].map((tag) => ({ tag, zh: tag, item: { section: "feature" } }));
/** 開一頁卡冊。leave()：換走 —— 之後送的都到不了伺服器，回來的也收不到。 */
function openPage(server, localStorage) {
  let gone = false;
  const never = new Promise(() => {}), events = new Map(), toasts = [];
  const on = (name, fn) => events.set(name, [...(events.get(name) || []), fn]);
  const [headEl, shelfEl] = [new Node("div"), new Node("div")];
  const ctx = vm.createContext({
    ...context, localStorage, console, structuredClone, AbortSignal: { timeout: () => undefined },
    document: { ...context.document, body: new Node("body"), documentElement: new Node("html"), visibilityState: "visible", getElementById: (id) => (id === "book-shelf" ? shelfEl : headEl), addEventListener: on },
    addEventListener: on, setTimeout: (fn, ms) => setTimeout(() => gone || fn(), ms / 10), clearTimeout,
    fetch: async (...a) => { if (gone) return never; const r = await server.answer(...a).catch((err) => { if (gone) return never; throw err; }); return gone ? never : r; },
    toast: (text, opts) => toasts.push({ text, action: opts?.action }),
  });
  for (const k of ["applyChange", "keepChange", "changeKept", "dropChange", "groupsFailed", "onGroupsLost", "keepTrying", "cachedGroups", "loadGroups", "onGroupsChange", "saveGroup", "deleteGroup", "GROUP_SECTIONS", "CHARACTER_SECTION", "FAV_GROUP_ID"]) delete ctx[k];
  vm.runInContext(keepTryingSource + strip("card-groups.js") + strip("book-groups.js") + "\nObject.assign(globalThis, { mount: mountBookGroups, api: { cachedGroups, groupsFailed } });", ctx);
  const shelfApi = ctx.mount({ lib: { cards: six, byTag: new Map(six.map((c) => [c.tag, c])) }, assets: { art: () => null }, visible: () => true, onChange() {}, toMochi() {} });
  return {
    api: ctx.api, shelf: shelfApi, toasts, head: headEl, shelfEl,
    tile: () => shelfEl.querySelector(".bs-tile"),
    async edit() { await until(() => ctx.api.cachedGroups(), "群組清單"); await shelfApi.openFromHash("#group=g-a"); await headEl.querySelector(".bsh-edit").onclick(); },
    leave() { gone = true; },
  };
}
const inGroup = (server) => [...server.group().tags].sort().join("");

{ // 每筆 300ms，連加 6 張馬上換房間：以前只剩 1～3 張
  const server = newServer(), ls = newBrowser();
  server.delay = 30;
  let page = openPage(server, ls);
  await page.edit();
  for (const c of six) page.shelf.toggle(c);
  await wait(45);
  page.leave();
  assert.ok(server.group().tags.length < 6, "換走的時候還沒存完");
  const before = server.posts;
  page = openPage(server, ls);
  await until(() => page.api.cachedGroups(), "群組清單");
  assert.equal(page.api.cachedGroups()[0].tags.length, 6, "一讀到清單就看得到 6 張，不必等補送完");
  await until(() => !ls.ops().length, "補送完");
  assert.equal(server.group().tags.length, 6, "6 張都在、沒有重複");
  assert.equal(inGroup(server), "abcdef");
  assert.ok(server.posts - before <= 3, `一組合成一次送（${server.posts - before}）`);
  // 再開一頁：已經送到的不再送
  const sent = server.posts;
  page.leave();
  page = openPage(server, ls);
  await until(() => page.api.cachedGroups(), "群組清單"); await wait(60);
  assert.equal(server.posts, sent, "補送成功後不會再送一次");
}
{ // 先失敗再成功：同一頁自己補上，不用按重試；換頁時還連不上，下一頁等得到
  const server = newServer(), ls = newBrowser();
  let page = openPage(server, ls);
  await page.edit();
  server.down = true;
  for (const c of six.slice(0, 3)) page.shelf.toggle(c);
  await until(() => page.head.querySelector(".bsh-save")?.children[0] === "存檔失敗 · 重試", "存檔失敗要看得到");
  server.down = false;
  await until(() => server.group().tags.length === 3 && !ls.ops().length, "自己再試");
  await until(() => page.head.querySelector(".bsh-save")?.children[0] === "已儲存", "存好了，重試收掉");
  server.down = true;
  for (const c of six.slice(3)) page.shelf.toggle(c);
  await wait(30);
  page.leave();
  page = openPage(server, ls);
  await until(() => page.api.groupsFailed(), "讀不到");
  server.down = false;
  await until(() => server.group().tags.length === 6 && !ls.ops().length, "下一頁讀到之後補送");
}
{ // 409：別台剛改過。同一頁、補送都要照新的那份再套，別台的改動留著
  const server = newServer(), ls = newBrowser();
  let page = openPage(server, ls);
  await page.edit();
  server.edit({ name: "別台改的", tags: ["z"] });
  for (const c of six) page.shelf.toggle(c);
  await until(() => !ls.ops().length, "409 之後存好");
  assert.ok(server.conflicts > 0);
  assert.equal(server.group().name, "別台改的");
  assert.equal(inGroup(server), "abcdefz");
  assert.ok(!page.toasts.some((t) => /剛在別的地方改過/.test(t.text)), "自己接得起來就不用打擾人");
  page.shelf.toggle(six[0]); // 拿掉一張，還沒送到就換走
  page.leave();
  await wait(20);
  server.edit({ tags: [..."abcdefz"] });
  server.conflicts = 0;
  let once = true;
  server.before = () => { if (once) { once = false; server.edit({ name: "又改了" }); } };
  page = openPage(server, ls);
  await until(() => !ls.ops().length, "補送遇到 409");
  assert.equal(server.conflicts, 1);
  assert.equal(server.group().name, "又改了");
  assert.equal(inGroup(server), "bcdefz", "拿掉的照樣拿掉");
}
{ // 兩個分頁同時改；加了又拿掉的不會照舊的重播
  const server = newServer(), ls = newBrowser();
  server.delay = 20;
  const one = openPage(server, ls), two = openPage(server, ls);
  await one.edit(); await two.edit();
  one.shelf.toggle(six[0]); two.shelf.toggle(six[1]); one.shelf.toggle(six[2]); two.shelf.toggle(six[3]);
  one.shelf.toggle(six[0]);
  await until(() => !ls.ops().length, "兩頁都存好");
  assert.equal(inGroup(server), "bcd");
  one.shelf.toggle(six[4]); one.shelf.toggle(six[4]);
  one.leave(); two.leave();
  await wait(40);
  const page = openPage(server, ls);
  await until(() => page.api.cachedGroups() && !ls.ops().length, "補送");
  assert.equal(inGroup(server), "bcd", "加了又拿掉＝沒有");
  // 這一頁沒送出去的，另一頁補送了、又拿掉：這一頁之後再試不能把它加回來
  const stay = openPage(server, ls);
  await stay.edit();
  server.down = true;
  stay.shelf.toggle(six[5]);
  await until(() => stay.head.querySelector(".bsh-save")?.children[0] === "存檔失敗 · 重試", "存檔失敗");
  server.down = false;
  await page.edit();
  await until(() => inGroup(server) === "bcdf", "另一頁補送");
  if (page.shelf.has("f")) page.shelf.toggle(six[5]);
  await until(() => inGroup(server) === "bcd", "另一頁拿掉");
  await until(() => stay.head.querySelector(".bsh-save")?.children[0] === "已儲存", "這一頁收掉重試");
  assert.equal(inGroup(server), "bcd");
  assert.equal(stay.shelf.has("f"), false);
}
{ // 群組在別處刪了：不救活，說一聲
  const server = newServer(), ls = newBrowser();
  let page = openPage(server, ls);
  await page.edit();
  server.down = true;
  page.shelf.toggle(six[0]); page.shelf.toggle(six[1]);
  await wait(20);
  page.leave();
  server.down = false;
  server.groups = [];
  page = openPage(server, ls);
  await until(() => page.toasts.some((t) => /「長相 A」有 2 筆改動沒存進去/.test(t.text)), "要說沒存進去");
  assert.deepEqual(ls.ops(), []);
  assert.equal(server.groups.length, 0);
}
{ // 瀏覽器空間滿了：照舊一筆一筆送；同一張先前記著的那一筆不能留下來重播
  const server = newServer(), ls = newBrowser();
  const page = openPage(server, ls);
  await page.edit();
  server.down = true;
  page.shelf.toggle(six[0]);
  assert.equal(ls.ops().length, 1);
  ls.full = true;
  page.shelf.toggle(six[0]);
  assert.equal(ls.ops().length, 0, "拿掉那一筆寫不進去，加的那一筆也不能留");
  page.shelf.toggle(six[1]);
  server.down = false;
  await until(() => server.group().tags.length === 1, "空間滿了照樣存得到");
  assert.equal(inGroup(server), "b");
}
{ // 開頁時讀不到：書架照上次的樣子畫，點了要說讀不到、可以重試；恢復後自己讀到。不狂打伺服器
  const server = newServer(["a"]), ls = newBrowser();
  openPage(server, ls);
  await until(() => ls.getItem("mochi.book.shelfSnap.v1"), "記下書架");
  server.down = true; server.gets = 0;
  const page = openPage(server, ls);
  await until(() => page.api.groupsFailed(), "讀不到");
  await page.tile().click();
  assert.match(page.toasts.at(-1).text, /讀不到群組/);
  assert.equal(page.toasts.at(-1).action.label, "重試");
  await wait(1000); // ＝10 秒
  assert.ok(server.gets >= 3 && server.gets <= 6, `10 秒內試 ${server.gets} 次`);
  server.down = false;
  await page.toasts.at(-1).action.run();
  assert.equal(page.shelf.active()?.id, "g-a", "按重試就打開那一組");
  server.down = true;
  const later = openPage(server, ls);
  await until(() => later.api.groupsFailed(), "讀不到");
  server.down = false;
  await until(() => later.api.cachedGroups(), "不用按，自己讀到");
  await later.tile().click();
  assert.equal(later.shelf.active()?.id, "g-a");
  // 這台沒記過書架：說讀不到，不要說「建立第一組」
  server.down = true;
  const fresh = openPage(server, newBrowser());
  await until(() => fresh.api.groupsFailed(), "讀不到"); await wait(5);
  assert.ok(texts(fresh.shelfEl).join("").includes("讀不到"));
  assert.ok(!texts(fresh.shelfEl).join("").includes("建立第一組"));
  server.down = false;
  await until(() => fresh.tile(), "讀到了自己換上");
  fresh.leave(); later.leave(); page.leave();
}
{ // 自製牌讀不到：customFailed，恢復後自己讀到、通知大家
  let down = true, asked = 0;
  const ctx = vm.createContext({ HARD_BANNED: [], ENGLISH_ALIASES: {}, CARD_SUIT_INFO: {}, console, clearTimeout, setTimeout: (fn, ms) => setTimeout(fn, ms / 10), addEventListener() {}, document: { visibilityState: "visible", addEventListener() {} }, localStorage: newBrowser(),
    fetch: async () => { asked++; if (down) throw new Error("Failed to fetch"); return { ok: true, json: async () => ({ cards: [] }) }; } });
  vm.runInContext(keepTryingSource + strip("custom-cards.js") + "\nglobalThis.api = { loadCustom, customFailed, onCustomChange };", ctx);
  let told = 0;
  ctx.api.onCustomChange(() => told++);
  assert.equal(ctx.api.customFailed(), false, "還沒讀過不算讀不到");
  await ctx.api.loadCustom();
  assert.equal(ctx.api.customFailed(), true);
  down = false;
  await until(() => told === 1, "自己再讀");
  assert.equal(ctx.api.customFailed(), false);
  assert.equal(asked, 2);
}
if (W === "web6") {
  // 卡冊開「含禁用」：禁用角色接在牌庫最後面，又從「動漫」排起。同一家族要收成一串，籤的順序不變；其他花色只併相鄰的。
  const { groupChips } = await import("../web6/sub-groups.js");
  const card = (suit, group) => ({ suit, group, groupZh: group });
  const shape = (suit, names) => groupChips(names.map((n) => card(suit, n))).map((r) => `${r.fam}:${r.items.map((i) => i.g).join()}`);
  assert.deepEqual(shape("chara", ["動漫・甲", "動漫・乙", "遊戲・丙", "動漫・丁", "遊戲・戊"]), ["動漫:動漫・甲,動漫・乙,動漫・丁", "遊戲:遊戲・丙,遊戲・戊"]);
  assert.deepEqual(shape("look", ["皮膚・甲", "皮膚・乙", "臉・丙", "皮膚・丁"]), ["皮膚:皮膚・甲,皮膚・乙", "null:臉・丙", "null:皮膚・丁"]);
  // 群組的提示只列前 12 張：幾百張全列出來，提示框跟畫面一樣高。
  const box = new Node("section");
  const many = Array.from({ length: 243 }, (_, i) => `t${i}`);
  store = [{ id: "g-many", name: "很多", section: "feature", tags: many, updatedAt: 1 }];
  context.document.getElementById = (id) => (id === "book-shelf" ? box : head);
  context.mount({ lib: { cards: [], byTag: new Map() }, assets: { art: () => null }, visible: () => true, onChange() {}, toMochi() {} });
  assert.equal(box.querySelector(".bs-tile").title, `${many.slice(0, 12).join("、")} 等 243 張`);
  console.log("all ok: character families merge, group tip length");
}
console.log("all ok: kept changes survive leaving, 409, two tabs, deleted groups, full storage; failed loads retry");
process.exit(0);
