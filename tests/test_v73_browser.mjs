// V7.3「避開重複」的整手牌記憶（web6/hand-memory.js）在真瀏覽器裡的存取，和它接到補牌請求的地方：
//   - 預設開、沒記憶時是空的；最多 100 批、每批 50 張、最新在前；重新整理還在。
//   - 每批一個 localStorage 鍵（HAND_PREFIX 開頭）：超過 100 批從最舊的刪，存的鍵也不超過 100 個。
//   - 兩個分頁輪流記：誰都不會蓋掉另一邊剛寫的；不用重新整理就讀得到對方的。
//   - 兩個分頁同時狂記：一批不少（60/60），格式、上限、各自的順序都對。
//   - 開關：關著照樣記；別的分頁、關掉瀏覽器再開都還是關的；打開馬上接上。
//   - 存的東西壞了（不是 JSON、不是陣列、混了別的型別、太長）：讀出來是乾淨的，接著記得進去，壞的會被清掉。
//   - 手動補牌面板（pool-complete.js，真的模組、假的 query）：開時給 handHistory、關或沒連鎖時給 null；
//     sceneHistory 照舊 30 批、跟 handHistory 各算各的；切換從下一批生效；換一批、補入各記一次。
//   - 疊印台（fuse.js）、墨池手動面板與連抽（app.js）的 /api/complete 請求：直接拿原始碼那段 body 來跑（契約測試）。
//     null 不送欄位、其餘欄位逐字相同；記憶不會跑進 exclude；引擎先、浮字提示不送。
//
//   node scripts/test_v73_browser.mjs        （從專案根目錄跑）
//
// 不開整頁墨池、不打補牌和生圖（/api/* 一律回空的）。
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { createRequire } from "node:module";
import { homedir } from "node:os";
const require = createRequire(import.meta.url);
const { chromium } = (() => {
  for (const p of [process.env.PLAYWRIGHT_MODULE, "playwright", resolve(homedir(), ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright")].filter(Boolean)) {
    try {
      return require(p);
    } catch {}
  }
  throw new Error("Install Playwright or set PLAYWRIGHT_MODULE");
})();
const root = resolve(import.meta.dirname, "..");
const front = existsSync(resolve(root, "web6/hand-memory.js")) ? "web6" : "web";

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log("ok", name);
  } catch (e) {
    failed += 1;
    console.log("FAIL", name);
    console.log(String(e?.stack || e).split("\n").slice(0, 8).join("\n"));
  }
}

// ---- 契約：fuse.js、app.js 送出去的 /api/complete body（不用瀏覽器） ----

// 從 at 之後找 what（以「(」結尾），回傳括號裡的原始碼。略過字串和註解裡的括號。
function callArgs(src, at, what = "body: JSON.stringify(") {
  const start = src.indexOf(what, at);
  assert(start >= 0 && at >= 0, `${what} not found`);
  let i = start + what.length;
  const begin = i;
  let depth = 1;
  while (i < src.length && depth) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      i++;
      while (i < src.length && src[i] !== c) i += src[i] === "\\" ? 2 : 1;
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      i = src.indexOf("\n", i);
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      i = src.indexOf("*/", i) + 2;
      continue;
    }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    i++;
  }
  return src.slice(begin, i - 1);
}
// 沒給的變數（settings、bans、aiHeat…）都換成「什麼都是空的」替身：可呼叫、可展開（空的）、屬性也是替身，JSON 裡消失。
function makeStub() {
  const s = new Proxy(function () {}, {
    get(_, k) {
      if (k === Symbol.iterator) return function* () {};
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === "length") return 0;
      if (k === "toJSON") return undefined;
      return s;
    },
    apply: () => s,
    has: () => false,
  });
  return s;
}
// 照原始碼那段物件實字算出 body（JSON 來回一次＝真的送出去的樣子）。
function runBody(text, vars) {
  const stub = makeStub();
  const scope = new Proxy(vars, {
    has: (t, k) => typeof k === "string" && (k in t || !(k in globalThis)),
    get: (t, k) => (k === Symbol.unscopables ? undefined : k in t ? t[k] : stub),
  });
  // eslint-disable-next-line no-new-func
  return JSON.parse(JSON.stringify(new Function("scope", `with (scope) { return (${text}); }`)(scope)));
}
// 面板交給 query 的那個函式：參數裡有 handHistory 的，每個檔恰好一個。
function panelQuery(src, file) {
  const hits = [...src.matchAll(/query: async \(\{([^}]*)\}\) =>/g)].filter((m) => /\bhandHistory\b/.test(m[1]));
  assert.equal(hits.length, 1, `${file}: one panel query takes handHistory`);
  assert.match(hits[0][1], /\bsceneHistory\b/, `${file}: panel query still takes sceneHistory`);
  const at = hits[0].index;
  const end = src.indexOf("onPickOne:", at);
  assert(end > at, `${file}: panel query is followed by onPickOne`);
  return { at, block: src.slice(at, end) };
}
const withoutHands = (b) => {
  const { handHistory, ...rest } = b;
  return rest;
};
const HANDS = [["beach", "smile", "bikini"], ["forest", "dress"]];
const SCENES30 = Array.from({ length: 30 }, (_, i) => [`scene-${i}`, "sky"]);
const srcOf = (name) => readFileSync(resolve(root, front, name), "utf8");

await check("contract: fuse.js and app.js open the shared pool-complete panel", () => {
  for (const file of ["fuse.js", "app.js"]) {
    assert.match(srcOf(file), /import \{[^}]*\bopenPoolComplete\b[^}]*\} from "\.\/pool-complete\.js"/, file);
    assert.match(srcOf(file), /openPoolComplete\(anchor, \{/, file);
  }
});

for (const file of ["fuse.js", "app.js"]) {
  await check(`contract: ${file} panel request — null drops handHistory, array is sent as-is, nothing else changes`, () => {
    const src = srcOf(file);
    const { at, block } = panelQuery(src, file);
    // 開關只看面板給的 handHistory：這段自己不讀記憶、不看開關（不然手動面板跟疊印台會各記各的）。
    assert.doesNotMatch(block, /readHandHistory\(|avoidRepeats\(/, `${file}: panel query reads only what the panel passes`);
    const text = callArgs(src, at);
    assert(src.indexOf("body: JSON.stringify(", at) < at + block.length, `${file}: body is inside the panel query`);
    const base = { section: "all", mode: "balanced", style: "base", quality: "neutral", chain: true, seed: 7, avoid: ["prev-0"], limit: 12 };
    const off = runBody(text, { ...base, sceneHistory: [], handHistory: null });
    assert(!("handHistory" in off), `${file}: null must not send handHistory (V7.2 request)`);
    assert.deepEqual(off.sceneHistory, []);
    // sceneHistory 空、只有整手牌記憶：照樣送（伺服器靠它跑 V7.3）。
    const on = runBody(text, { ...base, sceneHistory: [], handHistory: HANDS });
    assert.deepEqual(on.handHistory, HANDS, `${file}: handHistory sent unchanged`);
    assert.deepEqual(on.sceneHistory, [], `${file}: empty sceneHistory stays empty`);
    assert.deepEqual(withoutHands(on), off, `${file}: apart from handHistory the request is identical`);
    const remembered = new Set(HANDS.flat());
    assert(Array.isArray(on.exclude) && !on.exclude.some((t) => remembered.has(t)), `${file}: memory never becomes a ban`);
    assert(!on.avoid.some((t) => remembered.has(t)), `${file}: memory is not merged into avoid`);
    // 兩份記憶各算各的：30 批 sceneHistory 原樣送，不跟 handHistory 混。
    const both = runBody(text, { ...base, sceneHistory: SCENES30, handHistory: HANDS });
    assert.deepEqual(both.sceneHistory, SCENES30);
    assert.deepEqual(both.handHistory, HANDS);
    // 連鎖推理關著：面板給 null。
    const flat = runBody(text, { ...base, chain: false, sceneHistory: [], handHistory: null });
    assert(!("handHistory" in flat));
  });
}

await check("contract: app.js batch fill — AI first and engine first both follow the switch", () => {
  const src = srcOf("app.js");
  const mark = src.indexOf("{ focusTags: [...intent.pool] }");
  assert(mark > 0, "batch request has focusTags");
  const text = callArgs(src, src.lastIndexOf("body: JSON.stringify(", mark));
  const run = (order, on, recentAiScenes = []) =>
    runBody(text, { aiFillOrder: order, avoidRepeats: () => on, readHandHistory: () => HANDS.map((b) => [...b]), recentAiScenes, aiFillV6: true, aiSeed: 9, aiFillCount: 6, recentAiFill: [] });
  assert.deepEqual(run("engine", true).handHistory, HANDS, "engine first: memory sent");
  assert(!("handHistory" in run("engine", false)));
  assert("focusTags" in run("engine", true) && !("focusTags" in run("ai", true)), "only engine first marks the user's own cards");
  const off = run("ai", false);
  const on = run("ai", true);
  assert(!("handHistory" in off), "switch off: no handHistory");
  assert.deepEqual(on.handHistory, HANDS, "switch on: memory sent");
  assert.deepEqual(on.sceneHistory, [], "sceneHistory empty, handHistory still sent");
  assert.deepEqual(withoutHands(on), off, "apart from handHistory the request is identical");
  assert.deepEqual(run("ai", true, SCENES30).sceneHistory, SCENES30);
  const remembered = new Set(HANDS.flat());
  assert(!on.exclude.some((t) => remembered.has(t)), "memory never becomes a ban");
});

await check("contract: app.js ghost suggestions stay V7.2 (no handHistory)", () => {
  const src = srcOf("app.js");
  const at = src.indexOf("queryGhost: async");
  assert(at > 0, "queryGhost exists");
  const body = runBody(callArgs(src, at), { handHistory: HANDS, sceneHistory: SCENES30 });
  assert(!("handHistory" in body));
});

// ---- 真瀏覽器 ----

const page = (mods) => `<!doctype html><meta charset="utf-8"><title>v73</title>
<script type="module">
try {
  window.mem = await import("/hand-memory.js");
  ${mods}
  window.memReady = true;
} catch (e) {
  window.memError = String((e && e.stack) || e);
}
</script>`;
const MEM_PAGE = page("");
// 手動補牌面板：真的 pool-complete.js，query 換成記下參數、回 12 張假候選（same：每次都同一批）。
const PANEL_PAGE = page(`
  window.pc = await import("/pool-complete.js");
  window.openPanel = ({ same = false } = {}) => {
    window.calls = [];
    window.brought = [];
    // 上一個面板還在淡出：先關、直接拿掉，不然 .aif-pop 會抓到舊的。
    window.pc.closePoolComplete();
    document.querySelectorAll(".aif-pop").forEach((b) => b.remove());
    document.querySelector("#anchor")?.remove();
    const anchor = Object.assign(document.createElement("button"), { id: "anchor", textContent: "AI" });
    document.body.append(anchor);
    window.pc.openPoolComplete(anchor, {
      query: async ({ signal, ...rest }) => {
        const name = same ? "same" : "c" + window.calls.length;
        window.calls.push(JSON.parse(JSON.stringify(rest)));
        return { available: true, ms: 1, poolCount: window.poolCount ?? 1, items: Array.from({ length: 12 }, (_, i) => ({ tag: name + "-" + i, zh: "", prob: 0.5, section: "env" })) };
      },
      onPickOne: () => true,
      onBring: (chosen) => window.brought.push(chosen.map((it) => it.tag)),
    });
  };`);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css" };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/v73.html") return res.writeHead(200, { "Content-Type": TYPES[".html"] }).end(MEM_PAGE);
  if (url.pathname === "/panel.html") return res.writeHead(200, { "Content-Type": TYPES[".html"] }).end(PANEL_PAGE);
  if (url.pathname.startsWith("/api/")) return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, items: [], tags: [] }));
  const name = decodeURIComponent(url.pathname).replace(/^\//, "");
  let file = resolve(root, front, name);
  if (!existsSync(file)) file = resolve(root, "web", name);
  if (!file.startsWith(root + sep)) return res.writeHead(403).end();
  try {
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" }).end(await readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });

async function ready(p) {
  await p.waitForFunction(() => window.memReady === true || !!window.memError, null, { timeout: 15000 });
  const err = await p.evaluate(() => window.memError || "");
  if (err) throw new Error(`module failed to load: ${err}`);
  return p;
}
// Windows 偶爾一陣一陣擋本機連線：不是測試壞，開頁重試幾次。模組本身載不起來就直接失敗。
async function visit(p, path = "/v73.html") {
  for (let i = 0; ; i++) {
    try {
      await p.goto(origin + path, { waitUntil: "load" });
    } catch (e) {
      if (i >= 6) throw e;
      await p.waitForTimeout(1500);
      continue;
    }
    // Windows 本機連線也可能在載入模組時才中斷。只重試網路載入錯誤，語法與測試失敗照常拋出。
    try {
      return await ready(p);
    } catch (err) {
      if (i >= 3 || !String(err).includes("Failed to fetch dynamically imported module")) throw err;
      await p.waitForTimeout(350);
    }
  }
}
async function reload(p) {
  await p.reload();
  return ready(p);
}
async function context(storageState) {
  const ctx = await browser.newContext(storageState ? { storageState } : {});
  await ctx.route(/^https:|\/api\/(?:gen|interrupt)(?:\?|$)/, (r) => r.abort());
  return ctx;
}
const tab = async (ctx, path) => visit(await ctx.newPage(), path);
const read = (p) => p.evaluate(() => window.mem.readHandHistory());
const remember = (p, tags) => p.evaluate((t) => { window.mem.rememberHand(t); }, tags);
const on = (p) => p.evaluate(() => window.mem.avoidRepeats());
const setOn = (p, v) => p.evaluate((x) => { window.mem.setAvoidRepeats(x); }, v);
const handKeys = (p) => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith(window.mem.HAND_PREFIX)).sort());
const hand = (name, n = 6) => Array.from({ length: n }, (_, i) => `${name}-${i}`);
// 格式約定：陣列、最多 100 批、每批是 1～50 個字串的陣列。
function wellFormed(list) {
  assert(Array.isArray(list), "readHandHistory() returns an array");
  assert(list.length <= 100, `at most 100 hands, got ${list.length}`);
  for (const b of list) {
    assert(Array.isArray(b), "each hand is an array");
    assert(b.length >= 1 && b.length <= 50, `1..50 cards per hand, got ${b.length}`);
    assert(b.every((t) => typeof t === "string" && t.length > 0), "cards are non-empty strings");
  }
}

await check("fresh browser: switch on, memory empty", async () => {
  const ctx = await context();
  const p = await tab(ctx);
  assert.equal(await on(p), true, "Avoid repeats is on by default");
  assert.deepEqual(await read(p), []);
  await remember(p, []);
  assert.deepEqual(await read(p), [], "an empty hand is not remembered");
  assert.deepEqual(await handKeys(p), [], "an empty hand writes nothing");
  await ctx.close();
});

await check("panel: Avoid repeats looks idle for one category or an empty pool, and still keeps its setting", async () => {
  const ctx = await context();
  const p = await tab(ctx, "/panel.html");
  await p.evaluate(() => window.openPanel());
  const btn = p.locator(".aif-pop .aif-style-btn", { hasText: "避開重複" });
  const idle = () => btn.evaluate((b) => b.classList.contains("is-idle"));
  const suit = async (name) => {
    const n = await p.evaluate(() => window.calls.length);
    await p.locator(".aif-pop .rf-seg", { hasText: name }).first().click();
    await p.waitForFunction((k) => window.calls.length > k && !document.querySelector(".aif-pop").dataset.loading, n);
  };
  await p.waitForFunction(() => window.calls.length && document.querySelector(".aif-pop") && !document.querySelector(".aif-pop").dataset.loading);
  assert.equal(await idle(), false, "全部花色、有牌：照常");
  assert.match(await btn.getAttribute("title"), /^連抽時少出現/);
  await suit("場景");
  assert.equal(await idle(), true);
  assert.match(await btn.getAttribute("title"), /^現在用不到/);
  assert.equal(await btn.getAttribute("aria-pressed"), "true");
  assert.equal(await on(p), true, "存的開關不動");
  await btn.click();
  assert.equal(await on(p), false, "還是可以切");
  await btn.click();
  await suit("全部");
  assert.equal(await idle(), false);
  await p.evaluate(() => { window.poolCount = 0; });
  await p.evaluate(() => window.openPanel());
  await p.waitForFunction(() => window.calls.length && document.querySelector(".aif-pop") && !document.querySelector(".aif-pop").dataset.loading);
  assert.equal(await idle(), true, "合成池沒有牌");
  assert.equal(await on(p), true);
  await ctx.close();
});

await check("caps at 100 hands × 50 cards, newest first, survives reload", async () => {
  const ctx = await context();
  const p = await tab(ctx);
  for (let i = 0; i < 105; i++) await remember(p, hand(`h${i}`, 60));
  let list = await read(p);
  wellFormed(list);
  assert.equal(list.length, 100);
  assert.deepEqual(list[0], hand("h104", 50), "newest first, first 50 cards kept in order");
  assert.deepEqual(list.at(-1), hand("h5", 50), "the oldest 5 fell off");
  assert.equal((await handKeys(p)).length, 100, "storage is pruned to 100 keys");
  await reload(p);
  list = await read(p);
  assert.equal(list.length, 100);
  assert.deepEqual(list[0], hand("h104", 50));
  assert.deepEqual(list.at(-1), hand("h5", 50));
  await ctx.close();
});

await check("two tabs taking turns never overwrite each other", async () => {
  const ctx = await context();
  // 兩邊都先開好，各自手上的是「還沒記任何東西」的狀態：只靠快取寫回去的話會互蓋。
  const a = await tab(ctx), b = await tab(ctx);
  await remember(a, hand("a1"));
  await remember(b, hand("b1"));
  await remember(a, hand("a2"));
  await remember(b, hand("b2"));
  const want = [hand("b2"), hand("a2"), hand("b1"), hand("a1")];
  assert.deepEqual(await read(a), want, "tab A sees B's hands without reloading");
  assert.deepEqual(await read(b), want);
  for (let i = 0; i < 20; i++) {
    await remember(a, hand(`a-run${i}`));
    await remember(b, hand(`b-run${i}`));
  }
  const list = await read(a);
  wellFormed(list);
  assert.equal(list.length, 44, "nothing lost");
  assert.deepEqual(list.slice(0, 2), [hand("b-run19"), hand("a-run19")]);
  assert.deepEqual(await read(b), list);
  await ctx.close();
});

await check("two tabs writing at the same moment keep all 60 hands, well-formed", async () => {
  const ctx = await context();
  const a = await tab(ctx), b = await tab(ctx);
  const burst = (p, who) => p.evaluate(async (w) => {
    for (let i = 0; i < 30; i++) {
      window.mem.rememberHand(Array.from({ length: 6 }, (_, j) => `${w}${i}-${j}`));
      await new Promise((r) => setTimeout(r, 0));
    }
  }, who);
  await Promise.all([burst(a, "x"), burst(b, "y")]);
  // 每批自己一個鍵、只新增不改寫：同時寫也不會少（V7.3 驗收要 60/60）。
  for (const p of [a, b, await tab(ctx)]) {
    const list = await read(p);
    wellFormed(list);
    const names = list.map((h) => h[0].split("-")[0]);
    assert.equal(list.length, 60, `kept ${list.length}/60 hands from a simultaneous burst`);
    assert.equal(new Set(names).size, 60, "no hand stored twice");
    for (const w of ["x", "y"]) {
      const mine = names.filter((n) => n[0] === w).map((n) => Number(n.slice(1)));
      assert.deepEqual(mine, Array.from({ length: 30 }, (_, i) => 29 - i), `${w}: all 30 kept, newest first`);
    }
    for (const h of list) assert.equal(h.length, 6, "hands are not mixed up");
  }
  assert.equal((await handKeys(a)).length, 60);
  console.log("   kept 60/60 hands from a simultaneous burst");
  await ctx.close();
});

await check("switch: still records while off, persists across tabs and a browser restart", async () => {
  const ctx = await context();
  const a = await tab(ctx), b = await tab(ctx);
  await setOn(a, false);
  assert.equal(await on(a), false);
  assert.equal(await on(b), false, "another open tab reads the switch without reloading");
  await reload(b);
  assert.equal(await on(b), false, "another tab reads the switch after reload");
  await remember(b, hand("while-off"));
  assert.deepEqual((await read(a))[0], hand("while-off"), "memory keeps recording while off");
  const state = await ctx.storageState();
  await ctx.close();
  // 關掉瀏覽器再開（同一份 localStorage）。
  const again = await context(state);
  const c = await tab(again);
  assert.equal(await on(c), false, "switch survives a restart");
  assert.deepEqual((await read(c))[0], hand("while-off"), "memory survives a restart");
  await setOn(c, true);
  assert.equal(await on(c), true);
  assert.deepEqual((await read(c))[0], hand("while-off"), "turning it on keeps what was recorded");
  await again.close();
});

await check("broken storage reads as clean data, recovers, and gets cleaned up", async () => {
  const ctx = await context();
  const p = await tab(ctx);
  const prefix = await p.evaluate(() => window.mem.HAND_PREFIX);
  assert(typeof prefix === "string" && prefix.length > 0, "HAND_PREFIX is exported");
  await remember(p, ["probe-card"]);
  const probe = await handKeys(p);
  assert.equal(probe.length, 1, "one key per hand");
  assert(await p.evaluate((k) => localStorage.getItem(k).includes("probe-card"), probe[0]), "the hand is stored under HAND_PREFIX");
  await p.evaluate(() => localStorage.setItem("other.key", "keep"));
  for (const junk of ["{oops", "null", "42", '"str"', JSON.stringify({ hands: 1 }), "[]", '[1,null,""]']) {
    // 每一批都換成壞的（最新、最舊各一個鍵），整份記憶才該讀成空的。
    const bad = [prefix + "zzzzzzzzz.junk00.0000", prefix + "000000001.junk00.0000"];
    await p.evaluate(([pre, keys, v]) => {
      for (const k of Object.keys(localStorage)) if (k.startsWith(pre)) localStorage.removeItem(k);
      for (const k of keys) localStorage.setItem(k, v);
    }, [prefix, bad, junk]);
    await reload(p);
    const list = await read(p);
    wellFormed(list);
    assert.deepEqual(list, [], `junk ${junk} reads as empty`);
    await remember(p, hand("after-junk"));
    assert.deepEqual(await read(p), [hand("after-junk")], `recovers after ${junk}`);
    const left = await handKeys(p);
    assert.equal(left.length, 1, `junk ${junk} is cleaned up on the next write`);
    assert(!bad.includes(left[0]));
  }
  // 鍵對、內容不乾淨：混了數字、null、空字串、重複、不是陣列、太長的批、太多批。
  await p.evaluate((pre) => {
    for (const k of Object.keys(localStorage)) if (k.startsWith(pre)) localStorage.removeItem(k);
  }, prefix);
  const at = (i, tag = "dirty0") => prefix + (1e12 + i).toString(36).padStart(9, "0") + "." + tag + ".0000";
  const dirty = [
    [at(200), JSON.stringify(["ok-0", 1, null, "", " ok-1 ", "ok-1"])],
    [at(199), JSON.stringify("not-a-hand")],
    [at(198), JSON.stringify(hand("long", 80))],
    ...Array.from({ length: 130 }, (_, i) => [at(i), JSON.stringify(hand(`d${i}`, 3))]),
  ];
  await p.evaluate((pairs) => pairs.forEach(([k, v]) => localStorage.setItem(k, v)), dirty);
  await reload(p);
  let list = await read(p);
  wellFormed(list);
  assert.equal(list.length, 100, "dirty memory still caps at 100");
  assert.deepEqual(list[0], ["ok-0", "ok-1"], "strings kept, junk dropped, trimmed and de-duplicated");
  assert.deepEqual(list[1], hand("long", 50), "a long hand is cut to 50");
  assert.deepEqual(list[2], hand("d129", 3), "a non-array entry is skipped");
  assert.deepEqual(list[99], hand("d32", 3));
  await remember(p, hand("fresh"));
  list = await read(p);
  wellFormed(list);
  // 壞的不佔名額（hand-memory.js 自己的約定）：清掉壞的那筆，不能連帶少掉一批好的。
  assert.equal(list.length, 100, "a broken entry must not push out a good hand");
  assert.deepEqual(list[0], hand("fresh"));
  assert.deepEqual(list[1], ["ok-0", "ok-1"]);
  assert.deepEqual(list[99], hand("d33", 3));
  const keys = await handKeys(p);
  assert(keys.length <= 100, `stored keys pruned to 100, got ${keys.length}`);
  assert(!keys.includes(at(199)), "the broken entry is removed");
  assert.equal(await p.evaluate(() => localStorage.getItem("other.key")), "keep", "other keys are left alone");
  await reload(p);
  assert.deepEqual(await read(p), list, "clean after reload");
  await ctx.close();
});

// ---- 手動補牌面板（pool-complete.js） ----

const AVOID = "避開重複";
const CHAIN = "連鎖推理";
const settled = (p, n) =>
  p.waitForFunction((k) => {
    const box = document.querySelector(".aif-pop");
    return window.calls.length >= k && !!box && !box.dataset.loading;
  }, n, { timeout: 10000 });
const calls = (p) => p.evaluate(() => window.calls);
const callCount = (p) => p.evaluate(() => window.calls.length);
async function openPanel(p, opts = {}) {
  await p.evaluate((o) => window.openPanel(o), opts);
  await settled(p, 1);
}
// 點之前先數：load() 在第一個 await 之前就同步呼叫 query，點完再數會把這次也算進去，永遠等不到 n+1。
async function reroll(p) {
  const n = await p.evaluate(() => {
    const before = window.calls.length;
    document.querySelector(".aif-pop .aif-reroll").click();
    return before;
  });
  await settled(p, n + 1);
  assert.equal(await callCount(p), n + 1, "one reroll asks exactly once");
}
const button = (p, label, act = false) =>
  p.evaluate(([l, click]) => {
    const b = [...document.querySelectorAll(".aif-pop button")].find((x) => x.textContent.trim() === l);
    if (!b) throw new Error(`no button ${l}`);
    if (click) b.click();
    return b.getAttribute("aria-pressed");
  }, [label, act]);
const press = (p, label) => button(p, label, true);
const top3 = (name) => hand(name, 3);

await check("panel: switch on sends handHistory; sceneHistory stays 30 batches and separate; memory is no ban", async () => {
  const ctx = await context();
  const p = await tab(ctx, "/panel.html");
  for (let i = 0; i < 35; i++) await remember(p, hand(`old${i}`, 4));
  const before = await read(p);
  await openPanel(p);
  assert.equal(await button(p, AVOID), "true", "switch shows on by default");
  let c = (await calls(p))[0];
  assert.equal(c.chain, true);
  assert.deepEqual(c.handHistory, before, "first batch sends the stored memory");
  assert.deepEqual(c.sceneHistory, [], "sceneHistory empty, handHistory still sent");
  for (let i = 1; i <= 32; i++) {
    await reroll(p);
    c = (await calls(p))[i];
    // 換一批：畫面上前 3 張（一次補入的張數）記成一手；sceneHistory 記整批 12 張。
    assert.deepEqual(c.handHistory[0], top3(`c${i - 1}`), `reroll ${i} remembers the shown hand`);
    assert.equal(c.handHistory.length, 35 + i, `reroll ${i}: handHistory keeps more than 30`);
    assert.deepEqual(c.handHistory, await read(p), `reroll ${i}: sends exactly the stored memory`);
    assert.equal(c.sceneHistory.length, Math.min(i, 30), `reroll ${i}: sceneHistory stays V7.2 (max 30)`);
    assert.deepEqual(c.sceneHistory[0], hand(`c${i - 1}`, 12));
  }
  const old = new Set(before.flat());
  for (const q of await calls(p)) {
    assert(!q.avoid.some((t) => old.has(t)), "memory is not merged into avoid");
    assert(!q.sceneHistory.flat().some((t) => old.has(t)), "memory is not merged into sceneHistory");
    assert(!("exclude" in q), "the panel adds no bans");
  }
  await ctx.close();
});

await check("panel: switch takes effect from the next batch, records while off, syncs across tabs", async () => {
  const ctx = await context();
  const a = await tab(ctx, "/panel.html");
  await openPanel(a);
  assert.deepEqual((await calls(a))[0].handHistory, [], "on with no memory: an empty list");
  assert.equal(await press(a, AVOID), "false");
  assert.equal(await on(a), false);
  assert.equal(await a.evaluate(() => localStorage.getItem("mochi.avoidRepeats")), "0");
  await a.waitForTimeout(400);
  assert.equal(await callCount(a), 1, "switching does not recompute the batch on screen");
  await reroll(a);
  let list = await calls(a);
  assert.equal(list[1].handHistory, null, "off: null (the page drops the field)");
  assert.deepEqual(Object.keys(list[1]).sort(), Object.keys(list[0]).sort(), "off: same request shape");
  assert.deepEqual(await read(a), [top3("c0")], "off: still records the hand");
  assert.equal(await press(a, AVOID), "true");
  await reroll(a);
  list = await calls(a);
  assert.deepEqual(list[2].handHistory, [top3("c1"), top3("c0")], "on again: picks up what was recorded while off");
  // 別的分頁：開著的面板跟著亮滅，下一批照新的開關。
  const b = await tab(ctx, "/panel.html");
  await openPanel(b);
  assert.equal(await button(b, AVOID), "true");
  await press(a, AVOID);
  await b.waitForFunction((l) => [...document.querySelectorAll(".aif-pop button")].find((x) => x.textContent.trim() === l)?.getAttribute("aria-pressed") === "false", AVOID, { timeout: 5000 });
  await reroll(b);
  assert.equal((await calls(b))[1].handHistory, null, "other tab: next batch follows the switch");
  await ctx.close();
});

await check("panel: without chain reasoning nothing is sent or recorded; turning chain on sends it", async () => {
  const ctx = await context();
  const p = await tab(ctx, "/panel.html");
  await remember(p, hand("kept"));
  await p.evaluate(() => localStorage.setItem("mochi.aiFill.v1", JSON.stringify({ chain: false })));
  await openPanel(p);
  assert.equal(await button(p, CHAIN), "false");
  assert.equal(await button(p, AVOID), "true");
  assert.equal((await calls(p))[0].handHistory, null, "chain off: null even with the switch on");
  await reroll(p);
  assert.equal((await calls(p))[1].handHistory, null);
  assert.deepEqual(await read(p), [hand("kept")], "chain off: a ranked list is not a hand, not recorded");
  const n = await callCount(p);
  await press(p, CHAIN);
  await settled(p, n + 1);
  assert.deepEqual((await calls(p))[n].handHistory, [hand("kept")], "chain on: memory sent again");
  await p.evaluate(() => localStorage.setItem("mochi.aiFill.v1", JSON.stringify({ chain: false })));
  await openPanel(p);
  await p.evaluate(() => document.querySelector(".aif-pop .rf-go").click());
  assert.equal(await p.evaluate(() => window.brought.length), 1);
  assert.deepEqual(await read(p), [hand("kept")], "chain off: bringing cards in records nothing");
  await ctx.close();
});

await check("panel: bringing cards in records that hand once; the same hand is not recorded twice", async () => {
  const ctx = await context();
  const p = await tab(ctx, "/panel.html");
  await openPanel(p);
  await p.evaluate(() => document.querySelector(".aif-pop .rf-go").click());
  assert.deepEqual(await p.evaluate(() => window.brought), [top3("c0")]);
  assert.deepEqual(await read(p), [top3("c0")], "the hand brought in is remembered");
  await openPanel(p, { same: true });
  await reroll(p);
  await reroll(p);
  assert.deepEqual(await read(p), [top3("same"), top3("c0")], "the same hand comes back: recorded once");
  await p.evaluate(() => document.querySelector(".aif-pop .rf-go").click());
  assert.deepEqual(await read(p), [top3("same"), top3("c0")], "bringing that same hand in: still once");
  await ctx.close();
});

await browser.close();
server.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
