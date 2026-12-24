// 偏好角色跟伺服器同步（web6/fav-chars.js、card_decks.save_fav_chars）。
// 2026-10-21：換了一份資料夾跑伺服器（那份沒有 fav_chars.json），這台瀏覽器以前已經對過一次，
// 就只送了新加的兩位；伺服器建了一份只有那兩位的名單，回來把這台整份名單蓋掉。這裡用假的伺服器重演那幾種情況。
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { register } from "node:module";
import { test } from "node:test";

register(
  "data:text/javascript," +
    encodeURIComponent(`
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
export async function resolve(spec, ctx, next) {
  if (ctx.parentURL && ctx.parentURL.includes("/web6/") && (spec.startsWith("./") || spec.startsWith("../"))) {
    const u = new URL(spec, ctx.parentURL);
    if (u.protocol === "file:" && !existsSync(fileURLToPath(u))) return next(u.href.replace("/web6/", "/web/"), ctx);
  }
  return next(spec, ctx);
}`)
);

const dir = existsSync(new URL("../web6/fav-chars.js", import.meta.url)) ? "../web6/" : "../web/";
// 等到「一段時間沒有請求」才算安靜：push 等 250ms 才送，伺服器回 fresh 時還會再送一次（再等 250ms）。
// 以前固定等 300ms，CI 的機器慢一點，第二次送就跑到下一個測試裡去了（2026-10-24：GitHub Actions 每次都紅）。
let inflight = 0;
let lastActivity = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = async () => {
  const start = Date.now();
  lastActivity = Date.now();
  while (Date.now() - start < 8000) {
    await sleep(50);
    if (inflight === 0 && Date.now() - lastActivity > 700) return;
  }
};

/** 一台瀏覽器（localStorage）＋一個伺服器（file＝null 表示沒有檔案），照 card_decks.save_fav_chars 的規則回。 */
function world({ local, synced, file }) {
  const store = new Map();
  store.set("mochi.fav.chars.v1", JSON.stringify(local));
  if (synced) store.set("mochi.fav.chars.synced", "1");
  const server = { file };
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  globalThis.addEventListener = () => {};
  // readyState loading：i18n.js 等 DOMContentLoaded 才開始翻譯（這裡不會來），不去碰不存在的畫面。
  globalThis.document = { hidden: false, readyState: "loading", addEventListener() {}, querySelector: () => null, getElementById: () => null };
  globalThis.fetch = async (url, opts = {}) => {
    lastActivity = Date.now();
    inflight++;
    try {
      return await answer(url, opts);
    } finally {
      inflight--;
      lastActivity = Date.now();
    }
  };
  const answer = async (url, opts) => {
    if (!String(url).startsWith("/api/fav-chars")) return { ok: false, json: async () => ({}) };
    if (!opts.method) {
      if (server.gate) await server.gate;
      return { ok: true, json: async () => (server.file ? { tags: server.file, saved: true, at: 1 } : { tags: [], saved: false, at: 0 }) };
    }
    const p = JSON.parse(opts.body);
    let fresh = false;
    if (Array.isArray(p.add) || Array.isArray(p.remove)) {
      fresh = !server.file;
      const have = server.file || [];
      const gone = new Set(p.remove || []);
      const added = (p.add || []).filter((t) => !gone.has(t));
      let tags = [...new Set([...added, ...have.filter((t) => !gone.has(t))])];
      // order（偏好角色、偏好卡牌）：照它排，它裡面沒有的（別台剛加的）留在最前面。
      if (Array.isArray(p.order)) {
        const rank = new Map(p.order.map((t, i) => [t, i]));
        tags = [...tags.filter((t) => !rank.has(t)), ...tags.filter((t) => rank.has(t)).sort((a, b) => rank.get(a) - rank.get(b))];
      }
      server.file = tags;
    } else server.file = [...new Set(p.tags)];
    return { ok: true, json: async () => ({ tags: server.file, saved: true, at: 2, ...(fresh ? { fresh: true } : {}) }) };
  };
  return { store, server, local: () => JSON.parse(store.get("mochi.fav.chars.v1") || "[]") };
}

let n = 0;
const load = async () => (await import(new URL(dir + "fav-chars.js?case=" + ++n, import.meta.url))).favChars;

test("server never saved, this browser already synced once: the whole list goes up first", async () => {
  const w = world({ local: ["yor briar", "tatsumaki", "mount lady"], synced: true, file: null });
  const fav = await load();
  await settle();
  assert.deepEqual(w.server.file, ["yor briar", "tatsumaki", "mount lady"]);
  fav.add("android 18");
  await settle();
  assert.deepEqual(new Set(w.server.file), new Set(["android 18", "yor briar", "tatsumaki", "mount lady"]));
  assert.deepEqual(new Set(w.local()), new Set(w.server.file), "nothing was lost in the browser");
});

test("server file disappears while the page is open: adding still keeps the whole list (fresh)", async () => {
  const w = world({ local: ["yor briar", "tatsumaki"], synced: true, file: ["yor briar", "tatsumaki"] });
  const fav = await load();
  await settle();
  w.server.file = null; // 換了資料夾、檔案被刪
  fav.add("hado nejire");
  await settle();
  assert.deepEqual(new Set(w.server.file), new Set(["hado nejire", "yor briar", "tatsumaki"]));
  assert.deepEqual(new Set(w.local()), new Set(w.server.file));
});

test("tapping a heart before the first pull returns does not wipe what another device added", async () => {
  // 手機上次只對到 A；電腦後來加了 B。手機重開卡冊、名單還在路上就替 C 按愛心（第五輪 Astra 找到：以前整份 [C, A] 蓋掉 B）。
  const w = world({ local: ["yor briar"], synced: true, file: ["yor briar", "frieren"] });
  let open;
  w.server.gate = new Promise((r) => (open = r));
  const fav = await load();
  fav.add("tatsumaki");
  await sleep(50);
  open();
  w.server.gate = null;
  await settle();
  assert.deepEqual(new Set(w.server.file), new Set(["tatsumaki", "yor briar", "frieren"]));
  assert.deepEqual(new Set(w.local()), new Set(w.server.file));
});

test("normal sync still sends only the change and adopts the server list", async () => {
  const w = world({ local: ["yor briar"], synced: true, file: ["yor briar", "frieren"] });
  const fav = await load();
  await settle();
  assert.deepEqual(w.local(), ["yor briar", "frieren"], "another device added frieren");
  fav.add("tatsumaki");
  await settle();
  assert.deepEqual(w.server.file, ["tatsumaki", "yor briar", "frieren"]);
});

test("a favorite removed by mistake and put back returns to its place, on the server too", async () => {
  // 2026-11-23：第 169 位按錯拿掉、再按回來，變成第 1 位（伺服器把它當新加的排最前面）。
  const w = world({ local: ["yor briar", "tatsumaki", "mount lady", "frieren"], synced: true, file: ["yor briar", "tatsumaki", "mount lady", "frieren"] });
  const fav = await load();
  await settle();
  assert.equal(fav.toggle("mount lady"), false);
  assert.equal(fav.toggle("mount lady"), true);
  assert.deepEqual(fav.list(), ["yor briar", "tatsumaki", "mount lady", "frieren"], "back in the same spot right away");
  await settle();
  assert.deepEqual(w.server.file, ["yor briar", "tatsumaki", "mount lady", "frieren"]);
  assert.deepEqual(w.local(), w.server.file);
  // 拿掉、等送出去、再加回來：一樣放回原位
  fav.remove("tatsumaki");
  await settle();
  fav.add("tatsumaki");
  await settle();
  assert.deepEqual(w.server.file, ["yor briar", "tatsumaki", "mount lady", "frieren"]);
});

test("putting one back while another device added someone: theirs stays first, mine goes back in place", async () => {
  const w = world({ local: ["yor briar", "tatsumaki", "frieren"], synced: true, file: ["yor briar", "tatsumaki", "frieren"] });
  const fav = await load();
  await settle();
  w.server.file = ["android 18", "yor briar", "tatsumaki", "frieren"]; // 別台剛加的
  fav.toggle("tatsumaki");
  fav.toggle("tatsumaki");
  await settle();
  assert.deepEqual(w.server.file, ["android 18", "yor briar", "tatsumaki", "frieren"]);
  assert.deepEqual(w.local(), w.server.file, "the browser shows the other device's addition first, like the server");
  // 真的新加的照舊排最前面
  fav.add("hado nejire");
  await settle();
  assert.equal(w.server.file[0], "hado nejire");
});

// ---------- 偏好卡牌（hand-store.js，2026-11-18 改成伺服器共用）：同一套同步，多一個順序 ----------
/** 跟 card_decks._save_list 一樣的規則（add／remove／order，或整份 tags）。 */
function handWorld({ local, synced, file, fuse }) {
  const w = world({ local: [], synced: false, file: null });
  w.store.delete("mochi.fav.chars.v1");
  w.store.set("mochi.hand.v1", JSON.stringify(local));
  if (synced) w.store.set("mochi.hand.synced", "1");
  if (fuse) w.store.set("mochi.fuse.hand.v1", JSON.stringify(fuse));
  const server = { file, posts: [] };
  const plain = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    if (!String(url).startsWith("/api/fav-hand")) return plain(url, opts);
    lastActivity = Date.now();
    inflight++;
    try {
      if (!opts.method) {
        if (server.gate) await server.gate;
        return { ok: true, json: async () => (server.file ? { tags: server.file, saved: true, at: 1 } : { tags: [], saved: false, at: 0 }) };
      }
      const p = JSON.parse(opts.body);
      server.posts.push(p);
      let fresh = false;
      if (Array.isArray(p.add) || Array.isArray(p.remove) || Array.isArray(p.order)) {
        fresh = !server.file;
        const have = server.file || [];
        const gone = new Set(p.remove || []);
        const added = (p.add || []).filter((t) => !gone.has(t));
        let tags = [...new Set([...added, ...have.filter((t) => !gone.has(t))])];
        if (Array.isArray(p.order) && p.order.length) {
          const rank = new Map(p.order.map((t, i) => [t, i]));
          tags = [...tags.filter((t) => !rank.has(t)), ...tags.filter((t) => rank.has(t)).sort((a, b) => rank.get(a) - rank.get(b))];
        }
        server.file = tags;
      } else server.file = [...new Set(p.tags)];
      return { ok: true, json: async () => ({ tags: server.file, saved: true, at: 2, ...(fresh ? { fresh: true } : {}) }) };
    } finally {
      inflight--;
      lastActivity = Date.now();
    }
  };
  return { ...w, server, hand: () => JSON.parse(w.store.get("mochi.hand.v1") || "[]") };
}
const loadHand = async () => await import(new URL(dir + "hand-store.js?case=" + ++n, import.meta.url));

test("hand: the first sync merges this browser's cards into the server list (both kept)", async () => {
  const w = handWorld({ local: ["red hair", "kimono"], synced: false, file: ["smile"] });
  await loadHand();
  await settle();
  assert.deepEqual(w.server.file, ["smile", "red hair", "kimono"]);
  assert.deepEqual(w.hand(), ["smile", "red hair", "kimono"]);
});

test("hand: two devices migrating at once both keep their cards (astra-6: the later whole list replaced the earlier)", async () => {
  // 這台讀到伺服器 [kimono]、併上自己的 red hair；送出去之前另一台（也是第一次）已經把 blue hair 併上去了。
  const w = handWorld({ local: ["kimono", "red hair"], synced: false, file: ["kimono"] });
  let open;
  w.server.gate = new Promise((r) => (open = r));
  await loadHand();
  await sleep(30);
  open();
  w.server.gate = null;
  await sleep(100);
  w.server.file = ["kimono", "blue hair"];
  await settle();
  assert.deepEqual(new Set(w.server.file), new Set(["kimono", "red hair", "blue hair"]));
  assert.deepEqual(new Set(w.hand()), new Set(w.server.file));
  assert.ok(w.server.posts.every((p) => !Array.isArray(p.tags)), "never sends a whole list that replaces the server's");
});

test("hand: reordering sends the order; a card another device just added stays (first)", async () => {
  const w = handWorld({ local: ["a1", "b1", "c1"], synced: true, file: ["a1", "b1", "c1"] });
  const { handStore } = await loadHand();
  await settle();
  w.server.file = ["d1", "a1", "b1", "c1"]; // 手機剛加了 d1，這台還不知道
  handStore.set(["c1", "a1", "b1"]);
  await settle();
  assert.deepEqual(w.server.file, ["d1", "c1", "a1", "b1"]);
  assert.deepEqual(w.hand(), ["d1", "c1", "a1", "b1"], "this browser picks up d1 too");
});

test("hand: a new card goes to the end, the same on the server", async () => {
  const w = handWorld({ local: ["a1", "b1"], synced: true, file: ["a1", "b1"] });
  const { handStore } = await loadHand();
  await settle();
  handStore.add("e1");
  await settle();
  assert.deepEqual(w.hand(), ["a1", "b1", "e1"]);
  assert.deepEqual(w.server.file, ["a1", "b1", "e1"]);
});

test("hand: the Fuse Bed's old separate list is merged in once and its key removed", async () => {
  const w = handWorld({ local: ["a1"], synced: true, file: ["a1"], fuse: ["a1", "z1"] });
  const { handStore, mergeLegacyHand } = await loadHand();
  await settle();
  assert.equal(mergeLegacyHand("mochi.fuse.hand.v1"), 1);
  await settle();
  assert.deepEqual(handStore.list(), ["a1", "z1"]);
  assert.deepEqual(w.server.file, ["a1", "z1"]);
  assert.equal(w.store.has("mochi.fuse.hand.v1"), false);
});

// ---------- 群組勾選（group-picks-sync.js）：所有裝置共用一份，最後存的算 ----------
function picksWorld({ file, saved = !!file }) {
  world({ local: [], synced: false, file: null });
  const server = { file, saved, posts: [] };
  globalThis.fetch = async (url, opts = {}) => {
    lastActivity = Date.now();
    inflight++;
    try {
      if (!String(url).startsWith("/api/group-picks")) return { ok: false, json: async () => ({}) };
      if (!opts.method) return { ok: true, json: async () => ({ picks: server.file || {}, saved: server.saved, at: 1 }) };
      const p = JSON.parse(opts.body);
      server.posts.push(p);
      server.file = p.picks;
      server.saved = true;
      return { ok: true, json: async () => ({ picks: server.file, saved: true, at: 2 }) };
    } finally {
      inflight--;
      lastActivity = Date.now();
    }
  };
  return server;
}
const loadPicks = async () => await import(new URL(dir + "group-picks-sync.js?case=" + ++n, import.meta.url));

test("group picks: another device's ticks replace this browser's", async () => {
  const server = picksWorld({ file: { feature: { ids: ["g-aaaa"], mode: "whole" } } });
  const { syncGroupPicks } = await loadPicks();
  let local;
  syncGroupPicks({ get: () => local, apply: (p) => (local = p) });
  await settle();
  assert.deepEqual(local, { feature: { ids: ["g-aaaa"], mode: "whole" } });
  assert.equal(server.posts.length, 0, "nothing sent back");
});

test("group picks: the server never saved any: this browser's ticks go up", async () => {
  const server = picksWorld({ file: null });
  const { syncGroupPicks } = await loadPicks();
  const local = { clothing: { ids: ["g-bbbb", "g-cccc"], mode: "mix" } };
  syncGroupPicks({ get: () => local, apply: () => assert.fail("must not replace") });
  await settle();
  assert.deepEqual(server.file, local);
});

test("group picks: ticking here sends the whole set; ticking before the server answered wins", async () => {
  const server = picksWorld({ file: { env: { ids: ["g-old1"], mode: "whole" } } });
  const { syncGroupPicks } = await loadPicks();
  let local = { pose: { ids: ["g-new1"], mode: "whole" } };
  const sync = syncGroupPicks({ get: () => local, apply: (p) => (local = p) });
  sync.push(); // 伺服器那份還沒回來就勾了
  await settle();
  assert.deepEqual(server.file, { pose: { ids: ["g-new1"], mode: "whole" } });
  assert.deepEqual(local, { pose: { ids: ["g-new1"], mode: "whole" } }, "not flipped back to the old server copy");
  local = {};
  sync.push();
  // 全部清空是馬上送的，不等 300ms（Grok 第十九輪審查：空檔裡別的分頁去問伺服器會拿到舊勾選）。
  assert.deepEqual(server.posts.at(-1), { picks: {} }, "clearing is sent at once");
  await settle();
  assert.deepEqual(server.file, {}, "unticking everything is saved too");
});

// ---------- 第六輪（Astra）：同步的競賽 ----------
test("group picks: a slow read that comes back after you ticked B does not flip it back to A, and B is what gets sent", async () => {
  const server = picksWorld({ file: { feature: { ids: ["g-a"], mode: "whole" } } });
  const { syncGroupPicks } = await loadPicks();
  let local = { feature: { ids: ["g-a"], mode: "whole" } };
  const sync = syncGroupPicks({ get: () => local, apply: (p) => (local = p) });
  await settle();
  // 切回分頁：讀伺服器的那一次慢一點，回來之前改勾 B
  const plain = globalThis.fetch;
  let open;
  const gate = new Promise((r) => (open = r));
  globalThis.fetch = async (url, opts = {}) => {
    if (!opts.method) {
      const res = await plain(url, opts);
      const body = await res.json();
      await gate;
      return { ok: true, json: async () => body };
    }
    return plain(url, opts);
  };
  const reading = sync.pull();
  await sleep(30);
  local = { feature: { ids: ["g-b"], mode: "whole" } };
  sync.push();
  open();
  await reading;
  await settle();
  assert.deepEqual(local, { feature: { ids: ["g-b"], mode: "whole" } }, "the late read must not put A back");
  assert.deepEqual(server.file, { feature: { ids: ["g-b"], mode: "whole" } }, "B is saved, not A");
  assert.ok(server.posts.every((p) => p.picks.feature.ids[0] === "g-b"), JSON.stringify(server.posts));
});

test("group picks: a save that gets 503 is retried on the next read instead of being replaced by the server copy", async () => {
  const server = picksWorld({ file: { feature: { ids: ["g-a"], mode: "whole" } } });
  const plain = globalThis.fetch;
  let fail = true;
  globalThis.fetch = async (url, opts = {}) => {
    if (opts.method === "POST" && fail) {
      fail = false;
      lastActivity = Date.now();
      return { ok: false, status: 503, json: async () => ({ error: "busy" }) };
    }
    return plain(url, opts);
  };
  const { syncGroupPicks } = await loadPicks();
  let local = { feature: { ids: ["g-a"], mode: "whole" } };
  const sync = syncGroupPicks({ get: () => local, apply: (p) => (local = p) });
  await settle();
  local = { feature: { ids: ["g-b"], mode: "whole" } };
  sync.push();
  await settle();
  assert.deepEqual(server.file, { feature: { ids: ["g-a"], mode: "whole" } }, "the 503 save did not land");
  await sync.pull();
  await settle();
  assert.deepEqual(local, { feature: { ids: ["g-b"], mode: "whole" } }, "not flipped back to A");
  assert.deepEqual(server.file, { feature: { ids: ["g-b"], mode: "whole" } }, "B was sent again and saved");
});

// ---------- GPT Sol 第二十輪：同一台兩個分頁，清空群組的競賽 ----------
// 兩個分頁共用一份 localStorage（假的）和伺服器；B 分頁的勾選照跨分頁同步跟著 A（app.js onOtherTab）。
function twoTabs(server) {
  const mem = new Map();
  const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  const plain = globalThis.fetch;
  const held = [];
  let holdPosts = false;
  let holdGets = false;
  globalThis.fetch = async (url, opts = {}) => {
    if (opts.method === "POST" && holdPosts) await new Promise((r) => held.push(r));
    if (!opts.method && holdGets) {
      const res = await plain(url, opts); // 伺服器當下就讀了，只是回應晚到
      const body = await res.json();
      await new Promise((r) => held.push(r));
      return { ok: true, json: async () => body };
    }
    return plain(url, opts);
  };
  return {
    store,
    hold: (posts, gets) => ((holdPosts = posts), (holdGets = gets)),
    release: () => held.splice(0).forEach((r) => r()),
  };
}
const wariza = { pose: { ids: ["g-wariza"], mode: "whole" } };

test("group picks (two tabs): clearing in A, then B reads the server before A's save lands: B keeps the cleared picks", async () => {
  const server = picksWorld({ file: wariza });
  const t = twoTabs(server);
  const { syncGroupPicks } = await loadPicks();
  let a = wariza, bLocal = wariza;
  const A = syncGroupPicks({ get: () => a, apply: (p) => (a = p), store: t.store });
  const B = syncGroupPicks({ get: () => bLocal, apply: (p) => (bLocal = p), store: t.store });
  await settle();
  t.hold(true, false);
  a = {};
  A.push();
  bLocal = {}; // 跨分頁同步
  await B.pull();
  assert.deepEqual(bLocal, {}, "B must not put the old picks back");
  t.hold(false, false);
  t.release();
  await settle();
  assert.deepEqual(server.file, {});
  assert.deepEqual(a, {});
});

test("group picks (two tabs): B's read that started before A cleared and came back after A's save does not put the old picks back", async () => {
  const server = picksWorld({ file: wariza });
  const t = twoTabs(server);
  const { syncGroupPicks } = await loadPicks();
  let a = wariza, bLocal = wariza;
  const A = syncGroupPicks({ get: () => a, apply: (p) => (a = p), store: t.store });
  const B = syncGroupPicks({ get: () => bLocal, apply: (p) => (bLocal = p), store: t.store });
  await settle();
  t.hold(false, true);
  const reading = B.pull();
  await sleep(20);
  t.hold(false, false);
  a = {};
  A.push();
  bLocal = {};
  await settle();
  assert.deepEqual(server.file, {}, "A's save landed first");
  t.release();
  await reading;
  await settle();
  assert.deepEqual(bLocal, {}, "the late read is older than A's change");
  assert.deepEqual(server.file, {});
});

test("group picks (two tabs): clearing while A's previous save is still on its way ends with the empty picks on the server", async () => {
  const server = picksWorld({ file: wariza });
  const t = twoTabs(server);
  const { syncGroupPicks } = await loadPicks();
  let a = wariza, bLocal = wariza;
  const A = syncGroupPicks({ get: () => a, apply: (p) => (a = p), store: t.store });
  const B = syncGroupPicks({ get: () => bLocal, apply: (p) => (bLocal = p), store: t.store });
  await settle();
  t.hold(true, false);
  a = { pose: { ids: ["g-other"], mode: "whole" } };
  A.push();
  await sleep(350); // 300ms 後送出，卡在路上
  a = {};
  A.push(); // 前一份還在路上：排隊
  bLocal = {};
  await B.pull();
  assert.deepEqual(bLocal, {}, "B must not put the old picks back");
  t.hold(false, false);
  t.release();
  await settle();
  assert.deepEqual(server.posts.at(-1), { picks: {} }, JSON.stringify(server.posts));
  assert.deepEqual(server.file, {});
  assert.deepEqual(a, {});
});

test("favorites: adding then removing quickly, with the add's answer arriving last, does not bring the card back", async () => {
  const w = world({ local: [], synced: true, file: [] });
  const fav = await load();
  await settle();
  const plain = globalThis.fetch;
  let releaseAdd;
  let held = false;
  globalThis.fetch = async (url, opts = {}) => {
    // 第一個 POST（加入）的回應晚到：伺服器先處理它，但回應等到最後才放
    if (opts.method === "POST" && !held) {
      held = true;
      // 伺服器當下就處理了（回應內容是那一刻的名單），只是回應晚到
      const res = await plain(url, opts);
      const body = await res.json();
      await new Promise((r) => (releaseAdd = r));
      return { ok: true, json: async () => body };
    }
    return plain(url, opts);
  };
  fav.add("frieren");
  await sleep(400);
  fav.remove("frieren");
  await sleep(400);
  releaseAdd();
  await settle();
  assert.deepEqual(w.server.file, [], "the server ends empty");
  assert.deepEqual(w.local(), [], "and the browser agrees (the late answer did not re-add it)");
});

test("AI skip: merge old local cards, sync edits, retry offline changes and keep a cleared list empty", async () => {
  const w = handWorld({ local: [], file: ["sky"] });
  const key = "mochi.aiFillSkip.v1";
  w.store.set(key, JSON.stringify(["rain", "rain"]));
  const send = globalThis.fetch;
  let online, offline = false;
  globalThis.addEventListener = (event, fn) => { if (event === "online") online = fn; };
  globalThis.fetch = async (url, opts) => {
    if (url !== "/api/ai-fill-skip") return send(url, opts);
    if (offline) throw Error("offline");
    return send("/api/fav-hand", opts);
  };
  const load = () => import(new URL(dir + "pool-complete.js?skip=" + ++n, import.meta.url));
  const panel = await load();
  await settle();
  assert.deepEqual(w.server.file, ["sky", "rain"]);
  assert.deepEqual(panel.readAiSkip(), w.server.file);
  offline = true;
  panel.toggleAiSkip("snow");
  panel.toggleAiSkip("sky");
  await settle();
  assert.deepEqual(w.server.file, ["sky", "rain"]);
  assert.deepEqual(JSON.parse(w.store.get(key)), ["snow", "rain"]);
  offline = false;
  online();
  await settle();
  assert.deepEqual(w.server.file, ["snow", "rain"]);
  panel.clearAiSkip();
  await settle();
  assert.deepEqual(w.server.file, []);
  assert.equal(w.store.has("mochi.aiFillSkip.ops"), false);
  w.server.file = ["cloud"];
  const next = await load();
  await settle();
  assert.deepEqual(next.readAiSkip(), ["cloud"]);
  w.store.delete("mochi.aiFillSkip.synced");
  let release;
  w.server.gate = new Promise((r) => { release = r; });
  const first = await load();
  first.toggleAiSkip("cloud");
  release();
  await settle();
  assert.deepEqual(w.server.file, []);
  assert.deepEqual(first.readAiSkip(), []);
});
