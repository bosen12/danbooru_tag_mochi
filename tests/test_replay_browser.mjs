// 補牌解析（replay.html）的畫面測試：圖裡多常見、AI 多常補、看它補一次、避開重複，四個看法共用一手牌。
//   node scripts/test_replay_browser.mjs
//   ONLY=^ai node …        只跑名字對得上的（正則）；SKIP 反過來。拆成幾份同時跑用的
//   SHOT=資料夾 node …     順便存截圖
//
// 兩手牌先用 scripts/fill_replay.py 真的錄（跟 test_fill_replay.py 一樣要補牌模型），再由假伺服器回給頁面；不生圖。
// 避開重複的 12 次用 scripts/replay_series.py 真的錄，請求帶 series 的回這一份。圖裡的比例和 AI 補牌的結果是算好的假資料。
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { HARD_BANNED } from "../web/card-art.js";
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
const front = existsSync(resolve(root, "web6/replay.html")) ? "web6" : "web";

const once = (make) => { let v; return () => (v ??= make()); };
const record = (tags, seed, script = "fill_replay.py", past = {}) =>
  JSON.parse(execFileSync(process.env.PYTHON || "python", ["-B", resolve(root, "scripts", script)], { cwd: root, input: JSON.stringify({ tags, seed, rating: "general", mode: "balanced", heat: "tease", ...past }), env: { ...process.env, OPENBLAS_NUM_THREADS: "1" }, maxBuffer: 2 ** 26 }));
const hands = once(() => [record(["1girl", "rain", "night"], 1234), record(["1girl", "beach", "sundress"], 7)]);

const PICKS = ["1girl", "rain"];
const tagsOf = (side) => side.cards.map((c) => c.tag);
// 真的連抽 12 次。前三、四次本來就會避開最近的牌，扣分要再後面才出現：far 是第一個兩邊不同、又真的有牌被扣分的那一次。
const series = once(() => {
  const [seed, rounds] = [1234, []];
  const past = (side) => rounds.map((r) => tagsOf(r[side])).reverse();
  while (rounds.length < 12) rounds.push(record(PICKS, seed + rounds.length, "replay_series.py", { history72: past("v72"), history73: past("v73") }));
  const far = 1 + rounds.findIndex((r) => r.v73.changes.length && String(tagsOf(r.v72)) !== String(tagsOf(r.v73)));
  if (!far) throw new Error("no round gives two different hands with score changes");
  return { seed, rounds, far };
});

/* ---------- 假伺服器 ---------- */
let turn = 0, handAsked = [], asked = [], oddsAsked = [], ratiosAsked = [], setupAsked = [];
let mode = {}; // 這個測試要伺服器怎麼演：hand / series / odds / ratios
const reset = (m = {}) => { [turn, handAsked, asked, oddsAsked, ratiosAsked, setupAsked, mode, closed] = [0, [], [], [], [], [], m, []]; };
let closed = []; // 頁面自己斷掉的請求

// 圖裡：1000 張。平常的比例用 base（全部 4,227,975 張）。
const REAL = { "long hair": [530, 1500000], dress: [400, 600000], "red eyes": [80, 570000], smile: [450, 1300000], umbrella: [600, 40000], outdoors: [700, 500000], skirt: [120, 700000], "looking at viewer": [500, 2000000], hat: [90, 400000], "black hair": [300, 1000000] };
const ratios = (body) => ({ ok: true, available: true, images: mode.images ?? 1000, base: 4227975, hand: body.tags, steps: body.tags.map((_, i) => 2000000 >> (i * 4)), cards: Object.entries(mode.cards || REAL).map(([k, [n, b]]) => [k, n, b]), same: {}, unknown: mode.unknown || [], blocked: 0 });

// AI 補牌：假的結果，機率是算好的。有雨：紅眼 60%、洋裝 50%，兩張一起 30%；拿掉雨：紅眼 10%。長髮每次都有。
// 連抽：關著從第 2 次起紅眼每 5 遍有 2 遍，開著每 5 遍有 1 遍。每次另有 9 張別次沒有的牌；
// 關著時每 4 遍有 1 遍，第 8 次把第 3 次那 9 張整套抽回來。"same"＝開關不作用、"flip"＝關開對調。
// 帽子單抽一張都沒有，連抽固定在第 4 次出現；黑髮要兩張手牌都在才有。
const SETS = ["bird", "cat", "flower", "book", "sky", "tree", "cup", "chair", "window"];
function oddsHand(job, c, t) {
  const n = c % 10, many = (job.rounds || 1) > 1, two = PICKS.every((x) => job.tags.includes(x));
  const on = mode.odds === "same" ? false : mode.odds === "flip" ? !job.avoid : job.avoid;
  const red = !job.tags.includes("rain") ? n === 0 : many && t > 1 ? (c + t) % 5 < (on ? 1 : 2) : n < 6;
  const set = !on && c % 4 === 0 && t === 8 ? 3 : t;
  return [...(mode.front && (!many || t === 1 || (c + t) % 5 === 0) ? [mode.front] : []), "long hair", ...(red ? ["red eyes"] : []), ...(n % 2 ? ["dress"] : []), ...(two && n < 7 ? ["black hair"] : []), ...(many && t % 4 === 0 ? ["hat"] : []), ...(mode.extra || []), ...(many ? SETS.map((x) => `${x}#${set}`) : [])];
}
const PATHS = {
  "/api/complete/replay": async (body, res, json) => {
    if (!body.series) handAsked.push(body);
    else asked.push(body);
    if (mode.replay === "hang") return;
    if (mode.replay === "input") return res.writeHead(422, { "Content-Type": "application/json" }).end('{"error":"no_model_input"}');
    if (mode.replay === "bad") return res.writeHead(500, { "Content-Type": "application/json" }).end('{"error":"replay_failed"}');
    if (mode.replay === "busy" && handAsked.length === 1) return res.writeHead(429, { "Content-Type": "application/json" }).end('{"error":"busy"}');
    if (!body.series) return json({ ok: true, replay: (mode.hands || hands())[turn++ % 2] });
    if (mode.slow) await new Promise((r) => setTimeout(r, mode.slow));
    const got = (mode.rounds || series().rounds)[Math.min(11, body.history73.length)];
    json({ ok: true, replay: got });
  },
  "/api/complete/ratios": async (body, res, json) => {
    ratiosAsked.push(body);
    if (mode.ratios === "hang") return;
    if (mode.ratios === "bad") return res.writeHead(500, { "Content-Type": "application/json" }).end('{"error":"x"}');
    json(typeof mode.ratios === "function" ? mode.ratios(body) : ratios(body));
  },
  "/api/complete/odds": async (body, res) => {
    oddsAsked.push(body);
    if (mode.odds === "busy" && oddsAsked.length === 1) return res.writeHead(429, { "Content-Type": "application/json" }).end("{}");
    if (mode.odds === "input") return res.writeHead(200).end('{"error":"no_model_input"}\n');
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    res.write(JSON.stringify({ known: ["1girl", "rain", "red eyes", "dress", "smile", "long hair", "hat", "black hair", ...(mode.front ? [mode.front] : []), ...(mode.known || []), ...(mode.extra || [])] }) + "\n");
    if (mode.gpu) res.write(JSON.stringify({ gpu: mode.gpu }) + "\n");
    // hang：前 100 次給完就停住不動
    // half：每一遍同時抽（跟真的一樣），抽了幾輪就停住不動
    if (mode.odds === "half" && body.runs[0].rounds) {
      for (let k = 1; k <= 3; k++) for (let c = 0; c < body.runs[0].chains; c++) res.write(JSON.stringify([0, c, k, oddsHand(body.runs[0], c, k)]) + "\n");
      return;
    }
    let left = mode.odds === "hang" ? 100 : Infinity;
    body.runs.forEach((job, n) => {
      for (const [c, done] of job.resume || []) for (let k = done.length + 1; k <= job.rounds; k++) res.write(JSON.stringify([n, c, k, oddsHand(job, c, k)]) + "\n");
      for (let c = job.from || 0; c < (job.from || 0) + job.chains; c++)
        for (let k = 1; k <= (job.rounds || 1); k++) if (left-- > 0) res.write(JSON.stringify([n, c, k, oddsHand(job, c, k)]) + "\n");
    });
    if (mode.odds === "hang") return;
    res.end(mode.odds === "cut" ? "" : '{"done":true}\n');
  },
};
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const json = (v) => (res.writeHead(200, { "Content-Type": "application/json" }), res.end(JSON.stringify(v)));
  const read = async () => { const chunks = []; for await (const chunk of req) chunks.push(chunk); return JSON.parse(Buffer.concat(chunks).toString("utf8")); };
  if (PATHS[url.pathname]) {
    res.on("close", () => res.writableEnded || closed.push(url.pathname));
    return PATHS[url.pathname](await read(), res, json);
  }
  if (url.pathname === "/api/setup") {
    if (req.method === "POST") {
      const body = await read();
      setupAsked.push(body);
      mode.setup?.(body.answer);
    }
    return json({ ok: true, error: "", download: mode.dl || { offered: false, state: "own", can: [], progress: 0 } });
  }
  if (url.pathname.startsWith("/api/")) return json({ ok: true, items: [] });
  if (url.pathname === "/before") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><title>before</title>");
  const name = decodeURIComponent(url.pathname).replace(/^\//, "");
  let file = resolve(root, front, name);
  if (!existsSync(file)) file = resolve(root, "web", name);
  if (!file.startsWith(root + sep)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });

let failed = 0;
const [ONLY, SKIP] = [process.env.ONLY, process.env.SKIP].map((x) => x && new RegExp(x));
async function check(name, fn) {
  if ((ONLY && !ONLY.test(name)) || SKIP?.test(name)) return;
  // 連抽的對照資料是當場真的抽 12 手（十幾秒，整個測試程式會停住）：先備好，才不會算進等頁面的時間
  if (/series/.test(String(fn))) series();
  const at = Date.now();
  try {
    reset();
    await fn();
    console.log("ok", name, `${((Date.now() - at) / 1000).toFixed(1)}s`);
  } catch (e) {
    failed += 1;
    console.log("FAIL", name);
    console.log(String(e?.stack || e).split("\n").slice(0, 9).join("\n"));
  } finally {
    for (const c of browser.contexts()) await c.close().catch(() => {});
  }
}
// Windows 偶爾一陣一陣擋本機連線：不是測試壞，開頁重試幾次。
async function visit(page, path) {
  for (let i = 0; ; i++) {
    try {
      await page.goto(origin + path, { waitUntil: "load" });
      if (path !== "/before") await page.waitForSelector("html[data-ready] #lib-grid .card", { timeout: 15000, state: "attached" });
      return;
    } catch (e) {
      if (i >= 6) throw e;
      await page.waitForTimeout(1500);
    }
  }
}
const at = (view, tags = PICKS, more = "") => `/replay.html?view=${view}&hand=${encodeURIComponent(tags.join(","))}${more}`;
/** path 是要開的網址；m 是伺服器這次怎麼演（開頁前就要設好）。 */
async function open(path = at("real"), { width = 1280, height = 800, mobile = false, lang = "zh-Hant", theme = "light", moving = false, store = {}, before = null, app = null } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, locale: lang === "en" ? "en-US" : "zh-TW", reducedMotion: moving ? "no-preference" : "reduce" });
  await context.route(/^https:|\/api\/(?:gen|interrupt)(?:\?|$)/, (r) => r.abort());
  await context.addInitScript(([l, th, st]) => { localStorage.setItem("mochi.language.v1", l); localStorage.setItem("mochi.theme.v1", th); for (const k in st) if (localStorage.getItem(k) == null) localStorage.setItem(k, st[k]); }, [lang, theme, store]);
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  if (before) await visit(page, before);
  await visit(page, path);
  return page;
}
const txt = (page, sel) => page.locator(sel).first().textContent();
const texts = (page, sel) => page.locator(sel).allTextContents();
const tab = (page, k) => page.locator(`#tab-${k}`).click();
const main = (page) => page.locator("#go-actions .btn-primary");
/** 抽牌列上沒有「停止」：這個看法的事做完了。 */
const calm = (page, sel) => page.waitForFunction((x) => document.querySelector(x) && !document.querySelector("#go-actions .stop-btn"), sel, { timeout: 20000 });
const aiDone = async (page) => { await calm(page, ".ai-row"); await page.waitForFunction(() => document.querySelectorAll(".why-row").length || /一張|沒有關係/.test(document.querySelector(".why p")?.textContent) || document.documentElement.lang === "en"); };
const handDone = (page) => calm(page, ".leaf-open button");
const drawn = (page, n) => page.waitForFunction((want) => document.querySelectorAll(".rail button").length === want && !document.querySelector("#go-actions .stop-btn"), n, { timeout: 20000 });
const sideways = (page) => page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
/** 打開「連抽和開關比較」，等它畫好。 */
const fine = async (page) => { await page.locator("#v-ai .fine > summary").click(); await page.waitForFunction(() => document.querySelectorAll("#v-ai .next p")[1]?.textContent); };
/** 看得到的字和讀屏會念的字。 */
const words = (page, sel = "body") => page.evaluate((s) => [...document.querySelectorAll(`${s}, ${s} *`)].filter((x) => !x.closest("script, style, pre, code, [data-no-i18n], .card-seal")).flatMap((x) => [x.getAttribute("aria-label"), x.title, x.placeholder, x.getAttribute("alt"), x.getAttribute("aria-valuetext"), ...[...x.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data)]).filter((x) => typeof x === "string" && x.trim()), sel);
const chinese = async (page, sel) => (await words(page, sel)).filter((x) => /[㐀-鿿]/.test(x));
/** 伸出畫面左右的東西。本來就能橫捲的那幾排不算。 */
const outside = (page) => page.evaluate(() => [...document.querySelectorAll("#work *, #go-bar *")].filter((x) => { if (x.closest(".tide-cards > *, .strip > *, .rail > *, .like > *, .f-tabs > *, .water, .sr-only, .lot > *, table, svg, .f-scroll > *")) return false; const b = x.getBoundingClientRect(); return b.width && b.height && getComputedStyle(x).visibility !== "hidden" && (b.left < -1 || b.right > innerWidth + 1); }).map((x) => x.getAttribute("class") || x.id || x.tagName));
const shot = (page, name, o) => process.env.SHOT && page.screenshot({ path: `${process.env.SHOT}/${name}.png`, ...o });
const PHONE = { width: 390, height: 844, mobile: true };
const seedNow = (page) => page.locator(".seed-in").inputValue();
async function rules(page) { if ((await page.locator("#more-btn").getAttribute("aria-expanded")) !== "true") await page.locator("#more-btn").click(); }

try {
  /* ================= 字盒（跟墨池同一個） ================= */
  for (const [w, h, mobile] of [[768, 1024, true], [820, 1180, true], [1024, 768, true], [844, 390, true], [390, 844, true], [1366, 700, false]])
    await check(`page ${w}x${h} cannot be dragged sideways and still scrolls down`, async () => {
      const page = await open(at("real"), { width: w, height: h, mobile });
      await page.waitForSelector(".tide");
      const cdp = await page.context().newCDPSession(page);
      if (mobile) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: w * 0.7, y: 120 }] });
        for (let i = 1; i <= 12; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: w * 0.7 - i * 20, y: 120 }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else {
        await page.mouse.move(700, 300);
        await page.mouse.wheel(400, 0);
      }
      await page.waitForTimeout(400);
      const s = await page.evaluate(() => [Math.round(visualViewport.pageLeft + scrollX), Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth), innerWidth]);
      assert.deepEqual(s, [0, 0, w]);
      const down = await page.evaluate(() => { const room = document.documentElement.scrollHeight - innerHeight; scrollTo({ top: 200, behavior: "instant" }); return [room, scrollY]; });
      assert.ok(down[0] > 0 && down[1] >= Math.min(200, down[0]) - 1, `vertical scroll ${down}`);
    });

  await check("library: subcategories laid out like Mochi, keyboard focus stays, filters reset", async () => {
    const page = await open(at("real"), { width: 1440, height: 900 });
    const chip = (name) => page.locator("#group-chips .group-chip", { hasText: name }).first();
    const suit = (name) => page.locator("#suit-tabs .suit-tab", { hasText: name });
    const cards = () => page.locator("#lib-grid .card").evaluateAll((all) => all.map((x) => x.dataset.tag));
    await suit("場景").click();
    const same = await page.evaluate(async () => {
      const { groupChips, buildLibrary } = await import("./cards.js");
      const { ratingBlocked } = await import("./rules/rating.js");
      const lib = buildLibrary(await (await fetch("lexicon.json")).json(), { ratingBlocked });
      const want = groupChips(lib.cards.filter((c) => c.suit === "scene" && c.rating === "general")).flatMap((r) => r.items.map((i) => i.short));
      const got = [...document.querySelectorAll("#group-chips .group-chip")].map((x) => [...x.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join("")).slice(1);
      return [got, want];
    });
    assert.ok(same[0].length > 30);
    assert.deepEqual(same[0], same[1]);
    // 挑一類：只剩那一類，鍵盤焦點留在同一顆；再按「全部」回來。
    const all = await cards();
    await chip("住家").focus();
    await page.keyboard.press("Enter");
    assert.equal(await chip("住家").getAttribute("aria-pressed"), "true");
    assert.match(await page.evaluate(() => document.activeElement.textContent), /住家/);
    const home = await cards();
    assert.ok(home.includes("bedroom") && !home.includes("outdoors"), home.slice(0, 5).join());
    // 捲過小分類才浮出「住家 ×」，按了就回到全部。
    await page.locator("#lib-scroll").evaluate((n) => (n.scrollTop = 1200));
    const now = page.locator("#lib-group-now");
    await page.waitForFunction(() => /住家/.test(document.querySelector("#lib-group-now").textContent) && document.querySelector("#lib-group-now").getClientRects().length);
    await now.locator("button").first().click().catch(() => now.click());
    await page.waitForFunction(() => document.querySelector("#group-chips .group-chip").getAttribute("aria-pressed") === "true");
    assert.deepEqual((await cards()).slice(0, 10), all.slice(0, 10));
    // 換花色從頭來；「全部」花色沒有小分類。
    await chip("住家").click();
    await suit("服裝").click();
    assert.equal(await page.locator("#group-chips .group-chip").first().getAttribute("aria-pressed"), "true");
    await suit("全部").click();
    assert.equal(await page.locator("#group-chips").isVisible(), false);
    // 角色：性別、作品收成一串，按了才攤開。
    await suit("角色").click();
    const count = async () => Number((await txt(page, "#lib-count")).replace(/\D/g, ""));
    const everyone = await count();
    await page.locator('#group-chips [data-gender="male"]').click();
    assert.ok((await count()) < everyone, "fewer male characters");
    const gates = await page.evaluate(async () => {
      const gate = new Map((await (await fetch("lexicon.json")).json()).tags.map((x) => [x.tag, x.gate]));
      return [...new Set([...document.querySelectorAll("#lib-grid .card")].map((x) => gate.get(x.dataset.tag)))];
    });
    assert.deepEqual(gates, ["male"]);
    const fold = page.locator("#group-chips [aria-expanded='false']").first();
    await fold.click();
    assert.ok(await page.locator("#group-chips [aria-expanded='true']").count());
  });

  for (const [w, h, lang] of [[390, 844, "zh-Hant"], [360, 740, "en"]])
    await check(`library ${w}px (${lang}): the card sheet opens, subcategories scroll away, cards in view`, async () => {
      const page = await open(at("real"), { width: w, height: h, mobile: true, lang });
      await page.locator("#dock-pick").click();
      await page.waitForFunction(() => document.body.dataset.picker === "open");
      await page.locator("#suit-tabs .suit-tab").nth(6).click();
      await page.waitForTimeout(500);
      // 小分類跟墨池一樣整排攤開，往下捲就捲走。
      await page.locator("#lib-scroll").evaluate((n) => (n.scrollTop = 420));
      await page.waitForTimeout(200);
      const seen = await page.evaluate(() => { const c = document.querySelector("#lib-grid .card").getBoundingClientRect(); return [c.top < innerHeight - 60 && c.bottom > 0, document.documentElement.scrollWidth - innerWidth]; });
      await shot(page, `library-${w}-${lang}`);
      assert.deepEqual(seen, [true, 0]);
      if (lang === "en") assert.deepEqual(await chinese(page, "#library"), []);
      const before = await page.locator(".pool-slot").count();
      await page.locator("#lib-grid .card:not([data-state='pinned'])").first().click();
      await page.locator("#picker-done").click();
      await page.waitForFunction((n) => document.body.dataset.picker !== "open" && document.querySelectorAll(".pool-slot").length === n, before + 1);
    });

  /* ================= 圖裡多常見 ================= */
  await check("real: every suit in order, water at the real share, drawing by frequency", async () => {
    const page = await open(at("real"), { width: 1440, height: 900 });
    await page.waitForSelector(".tide");
    assert.deepEqual([ratiosAsked.length, ratiosAsked[0].tags, ratiosAsked[0].rating], [1, PICKS, "general"]);
    const cell = (t) => page.evaluate((x) => { const n = document.querySelector(`.tide .card[data-tag="${x}"]`).closest(".cell"); return [n.querySelector("b").textContent, n.querySelector("small").textContent, +n.querySelector(".water").style.getPropertyValue("--p")]; }, t);
    assert.deepEqual(await cell("umbrella"), ["60%", "多 63 倍", 0.6]);
    assert.deepEqual(await cell("long hair"), ["53%", "多 1.5 倍", 0.53]);
    assert.equal(await page.locator('.tide .card[data-tag="rain"]').count(), 0, "cards in hand are not listed");
    // 特別多：少見卻常一起出現的排前面，平常就多的不列。說明寫清楚。
    await page.locator("#v-real .segmented button").nth(1).click();
    assert.equal(await page.locator('.tide .card[data-tag="looking at viewer"]').count(), 0);
    assert.match(await page.locator("#v-real .segmented button").nth(1).getAttribute("title"), /又常見、又比平常多的排前面/);
    await page.locator("#v-real .segmented button").nth(0).click();
    // 照比例抽：真的照比例（固定亂數落在最常見的那一段）。
    await page.evaluate(() => (Math.random = () => 0));
    await main(page).click();
    await page.waitForFunction(() => document.querySelectorAll(".pool-slot").length === 3);
    assert.match(await txt(page, "#v-real .view-head p small"), /抽到「.+」・越常見的越容易抽到/);
    const got = await page.locator(".pool-slot .card").last().getAttribute("data-tag");
    await page.locator("#go-actions .btn-ghost").click(); // 換一張
    await page.waitForFunction((x) => document.querySelectorAll(".pool-slot").length === 3 && x, got);
    // 怎麼算的：每加一張剩多少圖
    await page.locator("#v-real details summary").click();
    assert.equal(await page.locator("#v-real .steps li").count(), 4);
    assert.deepEqual(page.errors, []);
  });

  await check("real (en): suit names stay clear of the cards", async () => {
    const page = await open(at("real"), { width: 1280, height: 800, lang: "en" });
    await page.waitForSelector(".tide");
    const over = await page.evaluate(() => [...document.querySelectorAll(".tide-head h3")].filter((x) => x.scrollWidth > x.parentElement.clientWidth || Math.max(...[...x.childNodes].map((n) => { const r = document.createRange(); r.selectNode(n); return r.getBoundingClientRect().right; })) > x.parentElement.getBoundingClientRect().right).map((x) => x.textContent));
    assert.deepEqual(over, []);
  });

  await check("real: few images, unknown cards, nothing found, empty pool", async () => {
    mode = { images: 40, unknown: ["rain"] };
    const page = await open(at("real"));
    await page.waitForSelector("#v-real .note:not([hidden])");
    assert.match(await txt(page, "#v-real .note:not([hidden])"), /只有約 40 張，不太準/);
    assert.match(await txt(page, "#v-real .real-quiet"), /「雨」.*沒有圖的資料/);
    mode = { images: 0, cards: {} };
    await page.locator('#lib-grid .card:not([data-state="pinned"])').first().click();
    await page.waitForFunction(() => /找不到同時有這幾張牌的圖/.test(document.querySelector("#v-real .note")?.textContent));
    await page.locator("#pool-clear").click();
    await page.waitForFunction(() => /先放一張牌進合成池/.test(document.querySelector("#v-real").textContent));
    assert.equal(await page.locator("#pool-count").textContent(), "");
    // 清空後加一張：張數跟池裡一樣。
    await page.locator('#lib-grid .card[data-tag="1girl"]').click();
    await page.waitForFunction(() => document.querySelectorAll(".pool-slot").length === 1);
    assert.equal(await txt(page, "#pool-count"), "1 張");
  });

  await check("real 390px: after drawing, a chip says what came and goes back to the pool", async () => {
    const page = await open(at("real"), PHONE);
    await page.waitForSelector(".tide");
    await page.evaluate(() => scrollTo(0, 500));
    await main(page).click();
    const chip = page.locator(".drawn-chip:not([hidden])");
    await chip.waitFor();
    assert.match(await chip.textContent(), /抽到「.+」/);
    const [a, b] = [await chip.boundingBox(), await page.locator("#go-bar").boundingBox()];
    assert.ok(a.x >= 0 && a.x + a.width <= 390 && a.y + a.height <= b.y, JSON.stringify([a, b]));
    await chip.click();
    await page.waitForTimeout(500);
    const well = await page.locator("#pool-well").boundingBox();
    assert.ok(well.y > 0 && well.y < 600, `pool at ${well.y}`);
  });

  /* 下載資料：每一種狀態 */
  const DL = { offered: true, bytes: 279536728, disk: 1060200356, need: 1291299948, free: 35e9, state: "none", stage: "", progress: 0, done: 0, total: 0, speed: 0, eta: null, stalled: false, error: "", short: 0, update: false, can: ["start"] };
  const run = (stage, progress, more) => ({ ...DL, state: "running", stage, progress, can: ["stop"], ...more });
  const STATES = [
    ["none", DL, /先下載圖庫的統計資料/, ["下載", "先不要，看 AI 多常補"], ["Download", "Not now, show AI"]],
    ["short", { ...DL, free: 1e9 }, /硬碟空間不夠，還缺 291 MB/, ["清好了，再看一次", "先看 AI 多常補"], ["Space freed, check again", "Show AI instead"]],
    ["downloading", run("download", 0.372, { done: 115546000, speed: 2350000, eta: 70 }), /下載中/, ["停止", "先看 AI 多常補"], ["Stop", "Show AI instead"]],
    ["reconnecting", run("download", 0.372, { done: 115546000, stalled: true }), /連線斷了，正在重連/, ["停止"], ["Stop"]],
    ["refetching", run("download", 0.91, { done: 3e6 }), /有一小段壞了，正在重抓/, ["停止"], ["Stop"]],
    ["verify", run("verify", 0.91), /正在檢查檔案/, ["停止"], ["Stop"]],
    ["unpack", run("unpack", 0.95), /正在解開/, ["停止"], ["Stop"]],
    ["rebuild", run("rebuild", 0.98), /正在整理/, ["停止"], ["Stop"]],
    ["paused", { ...DL, state: "paused", stage: "download", progress: 0.4, can: ["start", "delete"] }, /停下來了/, ["接著下載", "刪掉已下載的"], ["Continue download", "Delete download"]],
    ...[["network", /連不上下載的地方/], ["disk", /還缺 420 MB/], ["bad_file", /下載的檔案不對/], ["gone", /下載不到了/], ["failed", /沒裝成功/]].map(([e, re]) => [`error ${e}`, { ...DL, state: "error", stage: "download", progress: 0.4, error: e, short: 4.2e8, can: ["start", "delete"] }, re, ["再試一次", "刪掉已下載的"], ["Try again", "Delete download"]]),
    ["not offered", { ...DL, offered: false, can: [] }, /這台沒有圖庫的統計資料/, ["先看 AI 多常補"], ["Show AI instead"]],
  ];
  const nodata = (dl) => () => ({ ok: true, available: false, reason: "no_dataset", download: dl });
  for (const [w, h, mobile, lang] of [[1280, 800, false, "zh-Hant"], [390, 844, true, "en"]])
    await check(`download ${w}px (${lang}): every state says what is going on and what can be pressed`, async () => {
      for (const [name, dl, says, zh, en] of STATES) {
        reset({ dl, ratios: nodata(dl) });
        const page = await open(at("real"), { width: w, height: h, mobile, lang });
        await page.waitForSelector(".fill h3");
        const buttons = await texts(page, ".fill-acts .btn");
        for (const b of lang === "en" ? en : zh) assert.ok(buttons.includes(b), `${name}: ${b} in ${buttons}`);
        if (lang === "en") assert.deepEqual(await chinese(page, "#v-real"), [], name);
        else assert.match(await txt(page, ".fill"), says, name);
        assert.equal(await sideways(page), 0, name);
        assert.deepEqual(await outside(page), [], name);
        const bar = page.locator('.fill [role="progressbar"]');
        if (dl.state === "running" || dl.state === "paused") assert.equal(await bar.getAttribute("aria-valuenow"), String(Math.floor(dl.progress * 100)), name);
        await shot(page, `dl-${w}-${name}`);
        await page.context().close();
      }
    });

  await check("download: start, progress never goes back, stop, continue, delete, then the real cards", async () => {
    mode = { dl: DL, ratios: () => (mode.dl.state === "installed" ? ratios(ratiosAsked.at(-1)) : nodata(mode.dl)()) };
    mode.setup = (a) => (mode.dl = a === "start" ? run("download", 0.2, { done: 6e7, speed: 1e6, eta: 60 }) : a === "stop" ? { ...DL, state: "paused", stage: "download", progress: 0.5, can: ["start", "delete"] } : DL);
    const page = await open(at("real"));
    const press = (name) => page.locator(".fill-acts .btn", { hasText: name }).first().click();
    const percent = () => page.locator('.fill [role="progressbar"]').getAttribute("aria-valuenow").then(Number);
    const reach = (n) => page.waitForFunction((x) => +document.querySelector('.fill [role="progressbar"]')?.getAttribute("aria-valuenow") >= x, n);
    await press("下載");
    await reach(20);
    mode.dl = run("download", 0.5, { done: 1.4e8 });
    await reach(50);
    // 別的看法照常能用，看法鈕上看得到進度；切回來接得上。
    await tab(page, "hand");
    await handDone(page);
    assert.equal(await page.locator("#tab-real").getAttribute("data-dl"), "run");
    mode.dl = run("download", 0.45, { done: 1.2e8 }); // 壞的那段重抓：伺服器說少了，畫面不倒退
    await tab(page, "real");
    await page.waitForTimeout(900);
    assert.equal(await percent(), 50);
    await press("停止");
    await page.locator(".fill-acts .btn", { hasText: "接著下載" }).waitFor();
    await press("刪掉已下載的");
    await page.locator(".fill-acts .btn", { hasText: /^下載$/ }).waitFor();
    await press("下載");
    await reach(20);
    mode.dl = { ...DL, state: "installed", progress: 1, can: ["delete"] };
    await page.waitForSelector(".tide", { timeout: 8000 });
    assert.deepEqual(setupAsked.map((x) => x.answer), ["start", "stop", "delete", "start"]);
    // 裝好以後在「怎麼算的」裡刪，要再按一次確定。
    await page.locator("#v-real details summary").click();
    await page.locator(".keep-line button").click();
    assert.equal(setupAsked.length, 4, "asks before deleting");
    await page.locator(".keep-line button", { hasText: "確定刪除" }).click();
    await page.waitForSelector(".fill h3");
    assert.equal(setupAsked.at(-1).answer, "delete");
  });

  await check("real: building, NumPy missing and failed builds; the cards show up by themselves", async () => {
    mode = { ratios: () => ({ ok: true, available: false, reason: "building", progress: 0.4 }) };
    const page = await open(at("real"));
    await page.waitForFunction(() => /整理了 40%/.test(document.querySelector(".fill")?.textContent));
    mode = {};
    await page.waitForSelector(".tide", { timeout: 6000 });
    for (const [reason, says] of [["numpy", /NumPy/], ["build_failed", /沒整理成功/]]) {
      reset({ ratios: () => ({ ok: true, available: false, reason }) });
      await visit(page, at("real"));
      await page.waitForSelector(".fill h3");
      assert.match(await txt(page, ".fill"), says);
    }
  });

  /* ================= AI 多常補 ================= */
  const want = async (page, tag) => {
    await page.locator(".ai-side input").fill(tag);
    await page.locator(`.ai-list li[data-tag="${tag}"] .ai-row`).click();
    await page.locator(".ai-side input").fill("");
  };
  const big = async (page) => (await txt(page, ".ai-big")).trim();
  const line = (page) => page.locator(".ai-stage .ai-line").allTextContents().then((x) => x.join(""));

  await check("ai: percentages, several cards at once, which card brings it", async () => {
    const page = await open(at("ai"), { width: 1440, height: 900 });
    await aiDone(page);
    assert.deepEqual(oddsAsked.map((q) => q.runs), [[{ tags: PICKS, chains: 200, from: 0, avoid: true }], [{ tags: PICKS, rounds: 20, chains: 40, from: 0, avoid: true }], PICKS.map((x) => ({ tags: PICKS.filter((y) => y !== x), chains: 100, from: 0, avoid: true }))]);
    assert.ok(oddsAsked[0].exclude.length > 100 && oddsAsked[0].rating === "general");
    // 一進來先看 AI 比大家多最多的那張：黑髮平均 70%，圖裡 30%。幾乎每次都有的長髮不當第一眼。
    assert.equal(await txt(page, ".ai-stage h3"), "黑髮");
    assert.match(await txt(page, "#v-ai .view-head"), /連著按時，平均每次.*試了 800 次/);
    // 紅眼第一次按 60%，之後每次 20%：大數字、清單、評語都用連著按的平均（22%），第一次另外寫出來。
    await want(page, "red eyes");
    assert.deepEqual([await big(page), await line(page)], ["22%", "連按 20 次，大約有 4 次會補到它。第一次有 60%，之後每次約 20%。"]);
    assert.equal(await txt(page, '.ai-list li[data-tag="red eyes"] .ai-num b'), "22%");
    assert.match(await txt(page, ".ai-stage .real-line"), /圖裡 8%/);
    assert.match(await txt(page, ".ai-verdict"), /AI 比大家更常用它/);
    await fine(page);
    assert.equal(await page.locator('.tiles i[data-s="hit"]').count(), 120);
    assert.match(await txt(page, ".fine .fine-grid section:nth-child(2)"), /補到 120 次/);
    assert.match(await txt(page, ".why"), /主要是「雨」.*第一次按會補到的機會從 60% 掉到 10%/);
    assert.deepEqual(await texts(page, ".why-row b"), ["60%", "10%", "60%"]);
    // 兩張手牌都在才有的牌：不說是哪一張帶來的。
    await want(page, "black hair");
    assert.match(await txt(page, ".why"), /兩張一起才會帶出它/);
    // 好幾張一起查：同一次都有。
    await want(page, "red eyes");
    await page.locator(".want-add").click();
    await want(page, "dress");
    await page.locator(".want button", { hasText: "同一次都有" }).click();
    assert.deepEqual([await big(page), await page.locator('.tiles i[data-s="hit"]').count()], ["11%", 60], "both in the same fill");
    await page.locator(".want-x").last().click();
    await page.locator(".want-add").click();
    // 幾乎每次都有：不說是誰帶來的。沒學過的說清楚；池裡的不能查。
    await want(page, "long hair");
    assert.equal(await big(page), "幾乎每次");
    assert.match(await txt(page, ".why"), /拿掉哪一張都差不多/);
    await want(page, "blue eyes");
    assert.deepEqual([await big(page), /沒學過這張牌/.test(await line(page))], ["補不到", true]);
    await page.locator(".ai-side input").fill("rain");
    assert.equal(await page.locator('.ai-list li[data-tag="rain"] .ai-row').isDisabled(), true);
    await page.locator(".ai-side input").fill("");
    // 再補 200 次：接著沒用過的種子連著按，數字合在一起，手牌比較不重抽。
    const sent = oddsAsked.length;
    await main(page).click();
    await aiDone(page);
    assert.deepEqual(oddsAsked.slice(sent).map((q) => q.runs), [[{ tags: PICKS, rounds: 20, chains: 10, from: 40, avoid: true }]]);
    assert.match(await txt(page, "#v-ai .view-head"), /試了 1000 次/);
    assert.deepEqual(page.errors, []);
    await shot(page, "ai", { fullPage: true });
  });

  await check("ai: the big number and the verdict wait for the average; the first press is labelled until then", async () => {
    // 第一次按每次都有、之後每 5 次 1 次；圖裡 50%。只看第一次會說「AI 比大家更常用它」，其實相反。
    mode = { odds: "hang", front: "looking at viewer" };
    const page = await open(at("ai"), { width: 1440, height: 900 });
    await page.waitForFunction(() => /100／200/.test(document.querySelector(".stop-btn")?.textContent));
    await want(page, "looking at viewer");
    assert.deepEqual([await big(page), await line(page)], [">99%", "第一次按，有 >99% 會補到它。正在算連著按的平均，好了會換。"]);
    assert.equal(await page.locator(".ai-verdict").count(), 0, "no verdict from the first press");
    assert.match(await txt(page, "#v-ai .view-head"), /先看第一次按的/);
    await page.locator(".stop-btn").click();
    assert.match(await line(page), /連著按的平均還沒算完/);
    mode = { front: "looking at viewer" };
    await page.locator("#v-ai .note button", { hasText: "接著算" }).click();
    await aiDone(page);
    assert.deepEqual([await big(page), await line(page)], ["24%", "連按 20 次，大約有 5 次會補到它。第一次幾乎都有，之後每次約 20%。"]);
    assert.match(await txt(page, ".ai-verdict"), /大家比 AI 更常畫它/);
    assert.equal(await txt(page, '.ai-list li[data-tag="looking at viewer"] .ai-num b'), "24%");
    // 第一次和之後一樣的（洋裝 50%）：不提第一次。
    await want(page, "dress");
    assert.deepEqual([await big(page), await line(page)], ["50%", "連按 20 次，大約有 10 次會補到它。通常第 1 次就會補到。"]);
    assert.match(await txt(page, ".ai-verdict"), /跟大家畫的差不多/);
  });

  await check("ai: cards that never came keep one sentence, taken from the real repeated draws", async () => {
    mode = { odds: "hang" };
    const page = await open(at("ai"), { width: 1440, height: 900 });
    await page.waitForFunction(() => /100／200/.test(document.querySelector(".stop-btn")?.textContent));
    await want(page, "hat");
    // 還沒連抽：不說「通常第幾次」。
    assert.deepEqual([await big(page), await line(page)], ["這次很難", "試了 100 次都沒補到。"]);
    mode = {};
    await page.locator(".stop-btn").click();
    await page.locator("#v-ai .note button", { hasText: "接著算" }).click();
    await aiDone(page);
    assert.deepEqual([await big(page), await line(page)], ["25%", "連按 20 次，大約有 5 次會補到它。第一次不容易；通常第 4 次會補到。"]);
    assert.match(await txt(page, ".why"), /第一次按都沒補到它/);
    await want(page, "smile");
    assert.equal(await page.locator(".ai-verdict").count(), 0);
    assert.match(await line(page), /連按 20 次也多半補不到。想要就自己放進合成池/);
  });

  await check("ai: the next N presses, then off against on", async () => {
    const page = await open(at("ai"), { width: 1440, height: 900 });
    await aiDone(page);
    await want(page, "red eyes");
    await fine(page);
    const n = page.locator(".next-head input"), go = page.locator(".next-head .btn"), range = page.locator(".next input[type=range]");
    assert.equal(await n.inputValue(), "20");
    const nextSay = () => page.locator(".next p").nth(1).textContent();
    const read = () => page.locator(".next .fine-read").evaluate((x) => [x.children[1].textContent, x.children[2].textContent]);
    // 改成 10 次：重抽一批，只抽使用者現在設定的那一邊。
    await n.fill("10");
    await go.click();
    await aiDone(page);
    assert.deepEqual(oddsAsked.at(-1).runs, [{ tags: PICKS, rounds: 10, chains: 40, from: 0, avoid: true }]);
    // 假資料：第 1 次 60%，之後每次 20%。10 次平均 0.6 + 9 × 0.2。
    assert.match(await nextSay(), /連按 10 次，有 (>99%|100%) 至少補到一次.*10 次裡大概出現 2.4 次/);
    assert.deepEqual(await read(), ["幾乎一定補到過", "只看第 10 次：20%"]);
    // 滑桿：累積的和單次的分開寫。前兩次裡至少一次是 70%。
    await range.press("Home");
    assert.deepEqual(await read(), ["有 60% 補到過", "只看第 1 次：60%"]);
    await range.press("ArrowRight");
    assert.deepEqual(await read(), ["有 70% 補到過", "只看第 2 次：20%"]);
    assert.equal(await page.locator(".tank > i").count(), 10);
    await want(page, "dress");
    assert.match(await nextSay(), /有 50% 至少補到一次.*大概出現 5 次/);
    await want(page, "red eyes");
    // 別的分頁關掉「避開重複」：那一邊還沒抽，不拿開的數字充數。
    const set = (v) => page.evaluate((v) => { localStorage.setItem("mochi.avoidRepeats", v); dispatchEvent(new StorageEvent("storage", { key: "mochi.avoidRepeats", newValue: v })); }, v);
    await set("0");
    await aiDone(page);
    await page.waitForFunction(() => /關的算/.test(document.querySelector(".next").textContent) && /4.2 次/.test(document.querySelector(".next").textContent));
    assert.deepEqual(oddsAsked.at(-1).runs, [{ tags: PICKS, rounds: 10, chains: 40, from: 0, avoid: false }], "only the side that is missing");
    await set("1");
    await page.waitForFunction(() => /2.4 次/.test(document.querySelector(".next").textContent));
    // 開和關差在哪：關著 40 遍裡 10 遍有一次整套重複（360 次裡 10 次），開著沒有。
    const diff = page.locator(".ai-diff");
    assert.match(await diff.textContent(), /開著比較不會補到同一套/);
    assert.deepEqual(await texts(page, ".diff-two .ser-sum b"), ["2.8%", "0%"]);
    assert.match(await diff.textContent(), /360 次裡有 10 次/);
    assert.match(await txt(page, '.diff-two [data-side="off"]'), /第 3 和第 8 次，1\d 張一樣/);
    const sent = oddsAsked.length;
    await go.click(); // 同樣次數再抽一批：加在一起
    await aiDone(page);
    assert.deepEqual(oddsAsked.slice(sent).map((q) => q.runs.map((r) => [r.from, r.rounds, r.avoid])), [[[40, 10, true]]]);
    assert.match(await txt(page, ".next-head"), /已連抽 80 遍/);
    // 切走再回來，結果還在，不重抽。
    const all = oddsAsked.length;
    await tab(page, "real");
    await tab(page, "ai");
    await page.waitForTimeout(400);
    assert.deepEqual([await big(page), oddsAsked.length], ["24%", all]);
    await shot(page, "ai-next", { fullPage: true });
  });

  for (const [kind, rounds, says, rates] of [["same", 10, /不套用「避開重複」/, []], ["same", 2, /多抽幾次再看/, []], ["flip", 10, /開著反而/, ["0%", "2.8%"]], ["", 6, /差不多/, ["0%", "0%"]]])
    await check(`ai: on against off, ${kind || "normal"} draws, ${rounds} presses`, async () => {
      mode = { odds: kind };
      const page = await open(at("ai"));
      await aiDone(page);
      await fine(page);
      assert.match(await txt(page, ".ai-diff"), /開著和關著都連抽過才比得出來/);
      if (rounds !== 20) await page.locator(".next-head input").fill(String(rounds)), await page.locator(".next-head .btn").click(), await aiDone(page);
      await page.locator(".ai-diff button").click();
      await aiDone(page);
      assert.match(await txt(page, ".ai-diff"), says);
      assert.deepEqual(await texts(page, ".diff-two .ser-sum b"), rates);
    });

  await check("ai: says when the graphics card is helping", async () => {
    mode = { odds: "hang", gpu: "AMD Radeon RX 9070 XT" };
    const page = await open(at("ai")), chip = page.locator("#v-ai .gpu-on");
    await page.waitForFunction(() => /100／200/.test(document.querySelector(".stop-btn")?.textContent));
    assert.deepEqual([await chip.isVisible(), await chip.textContent(), await chip.getAttribute("title")], [true, "顯示卡加速中", mode.gpu]);
    await shot(page, "ai-gpu");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await chip.isVisible(), false, "a phone has no room for it");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator(".stop-btn").click();
    assert.equal(await chip.isVisible(), false, "only while it is working");
    reset({ gpu: "AMD Radeon RX 9070 XT" });
    await visit(page, at("ai"));
    await aiDone(page);
    await fine(page);
    assert.match(await page.locator("#v-ai .how").textContent(), /這次有用顯示卡加速（AMD Radeon RX 9070 XT）/);
    // 用 CPU 的時候一個字都不提。
    reset({});
    await visit(page, at("ai"));
    await aiDone(page);
    await fine(page);
    assert.equal(await chip.isVisible(), false);
    assert.doesNotMatch(await page.locator("#v-ai").textContent(), /這次有用顯示卡/);
  });

  await check("ai: busy, stop, cut off, cards the model can't read", async () => {
    mode = { odds: "busy" };
    const page = await open(at("ai"));
    await page.waitForFunction(() => /上一份還在收尾/.test(document.querySelector("#v-ai").textContent));
    await aiDone(page);
    assert.equal(await page.locator('#v-ai [role="alert"]').count(), 0, "a busy server is waited for");
    reset({ odds: "hang" });
    await visit(page, at("ai"));
    await page.waitForFunction(() => /100／200/.test(document.querySelector(".stop-btn")?.textContent));
    await page.locator(".stop-btn").click();
    assert.match(await txt(page, "#v-ai .view-head"), /試了 100 次/, "what was drawn is kept");
    assert.equal(await page.locator(".ai-row").count() > 0, true);
    for (let i = 0; i < 50 && !closed.length; i++) await page.waitForTimeout(50);
    assert.deepEqual(closed, ["/api/complete/odds"], "the request is dropped, so the server stops too");
    // 停了就不自己再開始；切走再回來也一樣。
    await tab(page, "real");
    await tab(page, "ai");
    await page.waitForTimeout(700);
    assert.equal(oddsAsked.length, 1);
    mode = { odds: "cut" };
    await page.locator("#v-ai .note button", { hasText: "接著算" }).click();
    await page.locator('#v-ai [role="alert"]').waitFor();
    assert.match(await txt(page, '#v-ai [role="alert"]'), /算到一半斷了/);
    mode = {};
    await page.locator('#v-ai [role="alert"] button').click();
    await aiDone(page);
    assert.equal(await page.locator('#v-ai [role="alert"]').count(), 0);
    reset({ odds: "input" });
    await visit(page, at("ai"));
    await page.locator('#v-ai [role="alert"]').waitFor();
    assert.match(await txt(page, '#v-ai [role="alert"]'), /沒辦法從這手牌開始/);
  });

  await check("ai: leaving half way through picks up where it stopped", async () => {
    mode = { odds: "half" };
    const page = await open(at("ai"));
    await page.waitForFunction(() => /120／800/.test(document.querySelector(".stop-btn")?.textContent));
    await tab(page, "real");
    mode = {};
    const sent = oddsAsked.length;
    await tab(page, "ai");
    for (let i = 0; i < 60 && oddsAsked.length === sent; i++) await page.waitForTimeout(50);
    await aiDone(page);
    const [job] = oddsAsked[sent].runs;
    assert.deepEqual([job.chains, job.rounds, job.resume.length], [0, 20, 40], "nothing is drawn again");
    assert.ok(job.resume.every(([c, done]) => done.length === 3 && done[1].join() === oddsHand(job, c, 2).join()), "each run brings the hands it already has");
  });

  await check("ai: a new hand drops the old request, keeps the old result until the new one is ready", async () => {
    const page = await open(at("ai"));
    await aiDone(page);
    mode = { odds: "hang" };
    await page.locator("#go-actions .btn-primary").click();
    await page.waitForSelector(".stop-btn");
    mode = {};
    const before = await txt(page, ".ai-stage h3");
    await page.locator('#lib-grid .card:not([data-state="pinned"])').first().click();
    assert.match(await txt(page, "#v-ai .note"), /合成池或規則換過了/);
    assert.equal(await txt(page, ".ai-stage h3"), before);
    await page.waitForFunction(() => !document.querySelector("#v-ai .note"));
    assert.ok(closed.includes("/api/complete/odds"));
    assert.equal(oddsAsked.at(-1).runs[0].tags.length >= 2, true);
    // 退回原來那手：算過的直接拿出來。
    const sent = oddsAsked.length;
    await aiDone(page);
    const now = oddsAsked.length;
    await page.goBack();
    await page.waitForFunction(() => document.querySelectorAll(".pool-slot").length === 2);
    await page.waitForTimeout(700);
    assert.ok(now >= sent);
    assert.equal(oddsAsked.slice(now).filter((q) => q.runs[0].chains === 200).length, 0);
  });

  for (const [w, h, mobile, lang, theme] of [[390, 844, true, "zh-Hant", "dark"], [360, 740, true, "en", "light"], [820, 1180, true, "en", "dark"], [1280, 800, false, "en", "light"]])
    await check(`ai ${w}px (${lang}): fits the screen${lang === "en" ? ", no Chinese" : ""}`, async () => {
      const page = await open(at("ai"), { width: w, height: h, mobile, lang, theme });
      await aiDone(page);
      const quick = page.locator(".ai-list li[data-tag='dress'] .ai-row");
      await quick.click();
      if (mobile && w < 700) {
        await page.waitForTimeout(700);
        const y = (await page.locator(".ai-stage").boundingBox()).y;
        assert.ok(y >= -1 && y < 300, `the big card comes back into view, ${y}`);
      }
      await fine(page);
      await page.locator(".ai-diff button").click();
      await aiDone(page);
      await page.locator("#v-ai .how summary").click();
      assert.deepEqual([await sideways(page), await outside(page)], [0, []]);
      if (lang === "en") assert.deepEqual(await chinese(page), []);
      // 「圖裡」那個小籤不能壓到字。
      const hit = await page.evaluate(() => { const a = document.querySelector(".real-line b").getBoundingClientRect(); return a.width ? [...document.querySelectorAll(".ai-big, .ai-line, .ai-verdict, .ai-stage h3")].filter((x) => { const r = document.createRange(); r.selectNodeContents(x); return [...r.getClientRects()].some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom); }).map((x) => x.className) : []; });
      assert.deepEqual(hit, []);
      await shot(page, `ai-${w}-${lang}`, { fullPage: true });
    });

  /* ================= 看它補一次 ================= */
  await check("hand: card by card, then every step of a card, all the way through", async () => {
    const page = await open(at("hand"), { width: 1440, height: 900 });
    await handDone(page);
    assert.equal(handAsked.length, 1);
    const rec = hands()[0], final = rec.steps.length;
    assert.equal(await txt(page, ".hand-count"), `第 1／${final} 張`);
    assert.equal(await txt(page, ".play-btn"), "播放", "waits for the reader");
    const [leaf, more] = [await page.locator(".leaf").boundingBox(), await page.locator(".leaf-open").boundingBox()];
    assert.ok(more.y + more.height <= 900 && leaf.y < 600, `the first card fits in the first screen, ${more.y + more.height}`);
    for (let i = 2; i <= final; i++) {
      await page.keyboard.press("ArrowRight");
      assert.equal(await txt(page, ".hand-count"), `第 ${i}／${final} 張`);
      const won = rec.tags[rec.steps[i - 1].win][1];
      assert.match(await txt(page, ".leaf h3"), new RegExp(`「${won.replace(/[()（）+^]/g, ".")}」`));
      // 抽中的那段寬度就是抽中的機會，紅線停在它上面。
      if (await page.locator(".needle").count()) assert.ok(await page.evaluate(() => { const lot = document.querySelector(".lot"), win = lot.querySelector('[data-win="true"]').getBoundingClientRect(), x = lot.getBoundingClientRect().left + lot.clientWidth * parseFloat(getComputedStyle(lot.querySelector(".needle")).translate) / 100; return x >= win.left - 2 && x <= win.right + 2; }), `needle on card ${i}`);
    }
    await page.keyboard.press("ArrowRight");
    assert.match(await txt(page, ".leaf"), new RegExp(`${rec.start.pool.length} 張補成 ${rec.start.pool.length + rec.final.length} 張`));
    assert.equal(await page.locator(".done-cards .card, .done-cards .fc").count(), rec.final.length);
    // 一格一格：按鈕釘在同一個地方，每一格都有內容，沒有破掉的數字。
    await page.keyboard.press("Home").catch(() => {});
    await page.locator(".strip button").first().click();
    await page.locator(".leaf-open button").click();
    const all = Number((await txt(page, ".hand-count")).match(/／(\d+)/)[1]);
    assert.ok(all > 100, `${all} steps`);
    await page.locator(".jump").selectOption("0");
    const seen = await page.evaluate(async (n) => {
      const next = document.querySelector(".play-btn + .step-btn"), out = { bad: [], x: new Set(), y: new Set(), kinds: new Set(), top: [] };
      for (let i = 1; i < n; i++) {
        next.click();
        await new Promise((r) => requestAnimationFrame(r));
        const b = next.getBoundingClientRect(), text = document.querySelector(".leaf").textContent;
        out.x.add(Math.round(b.left)); if (i > 2) out.y.add(Math.round(b.top));
        if (/undefined|NaN|\[object/.test(text) || text.length < 40) out.bad.push([location.hash, text.slice(0, 60)]);
        if (document.querySelector(".leaf").getBoundingClientRect().top < document.querySelector(".mast").getBoundingClientRect().bottom) out.top.push(location.hash);
        document.querySelectorAll(".f-tabs [aria-current]").forEach((x) => out.kinds.add(x.textContent));
      }
      return { bad: out.bad, x: [...out.x], y: [...out.y], kinds: [...out.kinds], top: out.top, end: next.disabled, count: document.querySelector(".hand-count").textContent };
    }, all);
    assert.deepEqual([seen.bad, seen.top, seen.end, seen.count], [[], [], true, `第 ${all}／${all} 格`]);
    assert.equal(seen.x.length, 1, `next stays put: ${seen.x}`);
    assert.ok(Math.max(...seen.y) - Math.min(...seen.y) <= 2, `next stays put: ${seen.y}`);
    for (const k of ["讀手牌", "算機率", "加減分", "擋牌", "去重複", "抽籤", "放進手牌", "八個角度"]) assert.ok(seen.kinds.includes(k), `${k} in ${seen.kinds}`);
    assert.deepEqual(page.errors, []);
  });

  for (const [w, h] of [[390, 844], [768, 900], [900, 800], [1100, 800], [1366, 800]])
    await check(`hand at ${w}px: the card that just came in is on screen at every step`, async () => {
      const page = await open(at("hand"), { width: w, height: h, mobile: w < 500 });
      await handDone(page);
      const bad = await page.evaluate(async () => {
        const out = [], strip = document.querySelector(".strip"), next = document.querySelector(".play-btn + .step-btn");
        while (!next.disabled) {
          const card = strip.querySelector('[data-s="now"]');
          if (card) { const c = card.getBoundingClientRect(), b = strip.getBoundingClientRect(); if (c.left < b.left - 1 || c.right > b.right + 1) out.push([Math.round(c.left), Math.round(c.right), Math.round(b.left), Math.round(b.right)]); }
          next.click();
          await new Promise((r) => requestAnimationFrame(r));
        }
        return out;
      });
      assert.deepEqual(bad, []);
    });

  await check("hand 390px: step buttons at the bottom, speed and jump still there, top bar gets out of the way", async () => {
    const page = await open(at("hand"), PHONE);
    await handDone(page);
    assert.deepEqual([await page.locator(".speed").isVisible(), await page.locator(".jump").isVisible()], [true, true]);
    await page.locator(".leaf-open button").click();
    const next = page.locator("#go-actions .btn-primary");
    assert.deepEqual(await texts(page, "#go-actions .btn"), ["上一格", "播放", "下一格"]);
    const spots = new Set();
    for (let i = 0; i < 12; i++) {
      const b = await next.boundingBox();
      spots.add([Math.round(b.x), Math.round(b.y)].join());
      await next.click();
      await page.waitForTimeout(60);
      const [leaf, mast] = await page.evaluate(() => [document.querySelector(".leaf").getBoundingClientRect().top, document.querySelector(".mast").getBoundingClientRect().bottom]);
      assert.ok(leaf >= Math.max(0, mast) - 1 && leaf < 700, `step ${i}: page at ${leaf}, bar ends at ${mast}`);
    }
    assert.equal(spots.size, 1, [...spots].join(" "));
    assert.deepEqual([await page.locator(".speed").isVisible(), await page.locator(".jump").isVisible(), await sideways(page), await outside(page)], [true, true, 0, []]);
    await page.locator(".f-close").click();
    assert.equal(await txt(page, "#go-actions .btn-primary"), "再補一次");
  });

  await check("hand: play goes on by itself, stops by hand, at another speed, when a card is opened", async () => {
    const page = await open(at("hand"));
    await handDone(page);
    await page.locator(".speed").selectOption({ label: "快" });
    await page.locator("body").press("Space");
    assert.equal(await txt(page, ".play-btn"), "暫停");
    await page.waitForFunction(() => /^第 [23]／/.test(document.querySelector(".hand-count").textContent), null, { timeout: 5000 });
    await page.locator(".play-btn").click();
    const at1 = await txt(page, ".hand-count");
    await page.waitForTimeout(1300);
    assert.equal(await txt(page, ".hand-count"), at1);
    // 點抽籤裡的一張：說明它的遭遇，還能跳到那一格。
    await page.locator(".lot-seg").first().click();
    await page.waitForSelector("[role='dialog'] .fate");
    assert.ok((await txt(page, "[role='dialog'] .fate")).length > 40);
    await page.keyboard.press("Escape");
    // Shift＋方向鍵在細節裡跳到下一張牌的開頭。
    await page.locator(".leaf-open button").click();
    const jump = () => page.locator(".jump").inputValue().then(Number);
    const was = await jump();
    await page.locator("body").press("Shift+ArrowRight");
    assert.equal(await jump(), was + 1);
  });

  await check("hand: fill again starts over with new cards; the address remembers the step; Back leaves the page", async () => {
    const page = await open(at("hand"), { before: "/before" });
    await handDone(page);
    const depth = await page.evaluate(() => history.length);
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
    assert.equal(new URL(page.url()).hash, "#c5");
    const first = await txt(page, ".leaf h3");
    // 換看法再回來：還在同一張，不重補。
    await tab(page, "real");
    await tab(page, "hand");
    assert.deepEqual([await txt(page, ".leaf h3"), handAsked.length], [first, 1]);
    const seed = handAsked[0].seed;
    await main(page).click();
    await page.waitForFunction(() => /^第 1／/.test(document.querySelector(".hand-count").textContent));
    await page.locator(".play-btn", { hasText: "暫停" }).click();
    assert.equal(handAsked.length, 2);
    assert.notEqual(handAsked[1].seed, seed);
    assert.equal(await page.evaluate(() => history.length), depth + 2, "steps leave no history entries, views do");
    // 直接連到某一格；舊的寫法也一樣。重新整理還在原處。
    for (const [hash, says] of [["#c3", /^第 3／/], ["#c3-draw", /格$/], ["#done", /補好了/], ["#c1-read", /格$/]]) {
      await visit(page, "/before");
      await visit(page, at("hand") + hash);
      await page.waitForFunction(() => document.querySelector(".hand-count")?.textContent && document.querySelector(".leaf")?.textContent);
      assert.match(await txt(page, ".hand-count"), says, hash);
      assert.equal(new URL(page.url()).hash, hash);
    }
    await visit(page, "/before");
    await visit(page, "/replay-view.html#c3-draw");
    await page.waitForFunction(() => location.pathname === "/replay.html" && /格$/.test(document.querySelector(".hand-count")?.textContent || ""));
    // 上一頁離得開
    await visit(page, "/before");
    await visit(page, at("hand"));
    await handDone(page);
    await page.goBack();
    assert.equal(new URL(page.url()).pathname, "/before");
    await page.goForward();
    await page.waitForSelector(".hand-count");
    await page.reload();
    await handDone(page);
  });

  await check("English: the sentence for screen readers and every step have no Chinese", async () => {
    const page = await open(at("hand"), { lang: "en" });
    await handDone(page);
    const read = (n) => page.evaluate(async (n) => {
      const out = [], next = document.querySelector(".play-btn + .step-btn");
      for (let i = 0; i < n && !next.disabled; i++) {
        next.click();
        await new Promise((r) => setTimeout(r, 30));
        out.push(document.querySelector("#v-hand [aria-live]").textContent);
        const han = [...document.querySelectorAll("#v-hand *")].filter((x) => !x.closest("pre, code, [data-no-i18n], .card-seal")).flatMap((x) => [x.title, x.getAttribute("aria-label"), ...[...x.childNodes].filter((k) => k.nodeType === 3).map((k) => k.data)]).filter((x) => x && /[㐀-鿿]/.test(x));
        if (han.length) out.push(...han.map((x) => `${location.hash} ${x}`));
      }
      return out;
    }, n);
    const cards = await read(99);
    assert.ok(cards.length > 15 && cards.slice(0, -1).every((x) => /^Card \d+ of \d+: /.test(x)), cards.find((x) => !/^(Card \d+ of|Done)/.test(x)));
    await page.locator(".strip button").first().click();
    await page.locator(".leaf-open button").click();
    await page.locator(".jump").selectOption("0");
    const steps = await read(200);
    assert.ok(steps.length > 100);
    assert.deepEqual(steps.filter((x) => /[㐀-鿿]/.test(x)), []);
    assert.ok(steps.every((x) => /^Step \d+ of \d+: /.test(x)), steps.find((x) => !/^Step/.test(x)));
  });

  await check("hand: unknown cards are named; stop, busy, failed and unreadable hands explain themselves", async () => {
    mode = { replay: "hang" };
    const page = await open(at("hand", ["1girl", "rain", "night", "hatsune miku (cosplay)"].slice(0, 3)));
    await page.locator(".stop-btn").click();
    assert.match(await txt(page, "#v-hand"), /停下來了/);
    for (let i = 0; i < 40 && !closed.length; i++) await page.waitForTimeout(50);
    assert.deepEqual(closed, ["/api/complete/replay"]);
    for (const [replay, says] of [["bad", /這次沒算出來/], ["input", /沒辦法從這手牌開始/]]) {
      reset({ replay });
      await visit(page, at("hand"));
      await page.locator('#v-hand [role="alert"]').waitFor();
      assert.match(await txt(page, '#v-hand [role="alert"]'), says);
      mode = {};
      await page.locator('#v-hand [role="alert"] button').click();
      await handDone(page);
    }
    reset({ replay: "busy" });
    await visit(page, at("hand"));
    await page.waitForFunction(() => /上一份還在收尾/.test(document.querySelector("#v-hand").textContent));
    await handDone(page);
    // 模型沒學過的牌要指名
    const rec = structuredClone(hands()[0]);
    const id = rec.start.pool.at(-1);
    rec.math.cards = rec.math.cards.filter((c) => c.t !== id);
    reset({ hands: [rec, rec] });
    await visit(page, at("hand"));
    await handDone(page);
    assert.match(await txt(page, "#v-hand .real-quiet"), new RegExp(`沒學過「${rec.tags[id][1]}」`));
  });

  await check("seed: fresh on entry and on every edit, a typed one stays and reaches the request unchanged", async () => {
    const page = await open(at("hand"));
    await handDone(page);
    await page.addInitScript(() => { Math.random = () => Number(sessionStorage.getItem("testRandom")); });
    for (const random of [0.25, 0.75]) {
      await page.evaluate((v) => sessionStorage.setItem("testRandom", String(v)), random);
      await visit(page, "/before");
      await visit(page, at("hand"));
      assert.equal(Number(await seedNow(page)), 1 + Math.floor(random * 2147483647));
    }
    await handDone(page);
    const old = await seedNow(page);
    await page.evaluate(() => { let n = 0.1; Math.random = () => (n += 0.07) % 1; });
    await page.locator('#lib-grid .card:not([data-state="pinned"])').first().click();
    assert.notEqual(await seedNow(page), old, "a new hand gets a new seed");
    await rules(page);
    const pending = page.waitForRequest((r) => r.url().includes("complete/replay") && r.postDataJSON().seed === 42);
    await page.locator(".seed-in").fill("42");
    await page.locator(".seed-in").press("Enter");
    await pending;
    await handDone(page);
    await page.locator('#lib-grid .card:not([data-state="pinned"])').nth(1).click();
    assert.equal(await seedNow(page), "42", "a typed seed is kept");
    await page.locator("#more-rules .link-btn", { hasText: "改回每次換新" }).click();
    assert.notEqual(await seedNow(page), "42");
  });

  /* ================= 分級、規則 ================= */
  for (const [w, lang] of [[1280, "zh-Hant"], [390, "en"]])
    await check(`no limit ${w}px (${lang}): keeps the rating picked before it, sends it, still fits`, async () => {
      const page = await open(at("hand"), { width: w, height: 800, mobile: w < 500, lang });
      await handDone(page);
      const picked = lang === "en" ? "sensitive" : "explicit";
      await page.locator(`#rating button[data-v="${picked}"]`).click();
      await page.locator("#rating-free button, #rating-free input, #rating-free").first().click();
      await page.waitForFunction(() => document.querySelector("#rating-free [aria-checked='true'], #rating-free[aria-checked='true'], #rating-free input:checked, #rating-free [aria-pressed='true']"));
      assert.equal(await page.locator(`#rating button[data-v="${picked}"]`).getAttribute("aria-checked"), "true");
      for (let i = 0; i < 100 && handAsked.at(-1).rating !== "free"; i++) await page.waitForTimeout(50);
      assert.deepEqual([handAsked.at(-1).rating, handAsked.at(-1).pickedRating], ["free", picked]);
      assert.deepEqual([await sideways(page), await outside(page)], [0, []]);
      await tab(page, "real");
      await page.waitForSelector(".tide");
      assert.equal(ratiosAsked.at(-1).rating, "free");
    });

  await check("rating and rules: every view follows the same hand; a change recounts, switching back does not", async () => {
    const page = await open(at("real"), { width: 1440, height: 900 });
    await page.waitForSelector(".tide");
    for (const k of ["ai", "hand", "series"]) await tab(page, k), await (k === "ai" ? aiDone(page) : k === "hand" ? handDone(page) : drawn(page, 6));
    const n = () => [ratiosAsked.length, oddsAsked.length, handAsked.length, asked.length];
    const had = n();
    for (const k of ["real", "ai", "hand", "series", "hand", "ai", "real"]) await tab(page, k), await page.waitForTimeout(120);
    await page.waitForTimeout(500);
    assert.deepEqual(n(), had, "switching asks nothing again");
    await page.locator('#rating button[data-v="sensitive"]').click();
    await page.waitForFunction(() => document.querySelector(".tide"));
    for (let i = 0; i < 40 && ratiosAsked.length === had[0]; i++) await page.waitForTimeout(50);
    assert.equal(ratiosAsked.at(-1).rating, "sensitive");
    assert.deepEqual(n().slice(1), had.slice(1), "the other views wait until they are opened");
    await tab(page, "hand");
    for (let i = 0; i < 40 && handAsked.length === had[2]; i++) await page.waitForTimeout(50);
    await handDone(page);
    assert.equal(handAsked.at(-1).rating, "sensitive");
    await rules(page);
    await page.locator("#rule-count").selectOption("8");
    for (let i = 0; i < 40 && handAsked.at(-1).count !== 8; i++) await page.waitForTimeout(50);
    await page.locator('#more-rules [role="radio"]', { hasText: "語境" }).click();
    for (let i = 0; i < 40 && handAsked.at(-1).mode !== "context"; i++) await page.waitForTimeout(50);
    await page.locator('#more-rules [role="radio"]').filter({ hasText: /^(?!.*(穩健|平衡|語境))/ }).last().click();
    await page.waitForTimeout(700);
    assert.deepEqual([handAsked.at(-1).count, handAsked.at(-1).mode], [8, "context"]);
    assert.notEqual(handAsked.at(-1).heat, handAsked[0].heat);
  });

  /* ================= 避開重複 ================= */
  // 從 PICKS、填好的種子開始。前 6 次自己抽。
  async function compare(page, seed = series().seed) {
    await drawn(page, 6);
    const mobile = page.viewportSize().width < 641;
    await rules(page);
    asked = [];
    await page.locator(".seed-in").fill(String(seed));
    await page.locator(".seed-in").press("Enter");
    if (mobile) await page.locator("#more-btn").click();
    for (let i = 0; i < 100 && asked.length < 6; i++) await page.waitForTimeout(50);
    await page.waitForFunction(() => !document.querySelector("#v-series .note"));
    await drawn(page, 6);
  }
  const shownRound = (page) => page.evaluate(() => {
    const col = (k) => [...document.querySelectorAll(`.ser-col[data-side="${k}"] .card`)].map((x) => x.dataset.tag);
    return { at: +document.querySelector('.rail button[aria-pressed="true"] > span:last-child').textContent, off: [...col("off"), ...col("both")].sort(), on: [...col("on"), ...col("both")].sort(), only: col("off").length + col("on").length, cuts: [...document.querySelectorAll(".cuts .mono")].map((x) => x.textContent) };
  });
  const isRound = (s, n, r) => assert.deepEqual([s.at, s.off, s.on], [n, tagsOf(r.v72).sort(), tagsOf(r.v73).sort()]);

  await check("series: each side keeps its own history; scores, looking back and starting over", async () => {
    const { rounds, far, seed } = series();
    const page = await open(at("series"), { width: 1440, height: 900 });
    await compare(page);
    isRound(await shownRound(page), 6, rounds[5]);
    await main(page).click();
    await drawn(page, 7);
    await page.locator("#go-actions .btn", { hasText: "抽到 12 次" }).click();
    await drawn(page, 12);
    isRound(await shownRound(page), 12, rounds[11]);
    assert.equal(asked.length, 12);
    asked.forEach((q, i) => {
      const past = (side) => Array.from({ length: i }, (_, k) => tagsOf(rounds[i - 1 - k][side]));
      assert.deepEqual([q.tags, q.seed], [PICKS, seed + i], `draw ${i + 1} cards and seed`);
      assert.deepEqual(q.history72, past("v72"), `draw ${i + 1}, off: its own history, newest first`);
      assert.deepEqual(q.history73, past("v73"), `draw ${i + 1}, on: its own history, newest first`);
    });
    // 回看有扣分的那一次。
    await page.locator(".series .fine > summary").click();
    await page.locator(".rail button").nth(far - 1).click();
    const two = rounds[far - 1], s = await shownRound(page), lone = (a, b) => a.filter((x) => !b.includes(x)).length;
    isRound(s, far, two);
    assert.equal(s.only, lone(tagsOf(two.v72), tagsOf(two.v73)) + lone(tagsOf(two.v73), tagsOf(two.v72)), "cards in one hand only stand apart");
    // 扣分：同一張只列扣最多的，扣最多的排最前面。
    const worst = [...new Map([...two.v73.changes].sort((a, b) => a.penalty - b.penalty).map((c) => [c.tag, c])).values()].sort((a, b) => b.penalty - a.penalty);
    assert.deepEqual(s.cuts, worst.map((c) => `${c.before.toFixed(1)} → ${c.after.toFixed(1)}`));
    // 像前面哪一次：跟錄到的一樣，點柱子換一次。
    const c0 = two.v73.changes[0], near = far - c0.ago;
    await page.locator(".like-col").nth(near - 1).click();
    const like = (side) => two[side].like[c0.ago - 1].filter((x) => x !== "solo").length;
    assert.match(await page.locator(".like-col").nth(near - 1).getAttribute("aria-label"), new RegExp(`關著 ${like("v72")} 張一樣，開著 ${like("v73")} 張一樣`));
    assert.equal(await page.locator(".like-col").count(), far - 1);
    assert.match(await txt(page, ".fine-read b"), new RegExp(`第 ${near} 次`));
    // 鍵盤走每一次，焦點跟著。
    await page.locator('.rail button[aria-pressed="true"]').focus();
    await page.keyboard.press("Home");
    isRound(await shownRound(page), 1, rounds[0]);
    assert.match(await txt(page, ".series .fine"), /沒有扣分/);
    await page.keyboard.press("ArrowRight");
    assert.deepEqual([(await shownRound(page)).at, await page.evaluate(() => document.activeElement.dataset.k)], [2, "r1"]);
    // 從頭抽：兩邊的歷史都清掉。
    const n = asked.length;
    await page.locator("#go-actions .btn", { hasText: "從頭抽" }).click();
    for (let i = 0; i < 60 && asked.length < n + 6; i++) await page.waitForTimeout(50);
    await drawn(page, 6);
    assert.deepEqual([asked[n].history72, asked[n].history73], [[], []]);
    assert.deepEqual(page.errors, []);
    await shot(page, "series", { fullPage: true });
  });

  await check("series: only a gap of three cards or more counts as a difference", async () => {
    const pool = ["dress", "smile", "red eyes", "hat", "skirt", "book", "cat", "flower", "tree", "chair", "bird", "cup"], solo = (i) => [["umbrella", "bag", "window"][i % 3]];
    const make = (off, on) => Array.from({ length: 12 }, (_, i) => { const side = (n) => ({ cards: [...pool.slice(0, i < 2 ? n : 0), ...solo(i)].map((tag) => ({ tag, zh: tag })), size: 9, like: [], changes: [], active: true }); return { seed: i, v72: side(off), v73: side(on), profile: { share: 0.25 } }; });
    for (const [off, on, says] of [[6, 5, /還差不多，再多抽幾次/], [7, 5, /還差不多/], [8, 5, /開著，比較不會整套重來/], [5, 7, /還差不多/], [5, 8, /開著反而比較像/]]) {
      reset({ rounds: make(off, on) });
      const page = await open(at("series"));
      await drawn(page, 6);
      assert.match(await txt(page, ".ser-say"), says, `${off} against ${on}`);
      await page.context().close();
    }
  });

  await check("series: see one draw's fill and come back to the same draw; stop keeps what was drawn", async () => {
    const { rounds } = series();
    const page = await open(at("series"));
    await compare(page);
    await page.locator(".rail button").nth(2).click();
    const n = asked.length;
    await page.locator('[data-k="see-on"]').click();
    await handDone(page);
    // 那一次的種子，加上開著那一邊之前抽過的兩手：會補出一樣的牌。
    const one = handAsked.at(-1);
    assert.deepEqual([one.tags, one.seed], [PICKS, series().seed + 2]);
    assert.deepEqual(one.memory.hands, [tagsOf(rounds[1].v73), tagsOf(rounds[0].v73)]);
    assert.match(await txt(page, "#v-hand .from-note"), /第 3 次，開著的那一手/);
    await page.locator("#v-hand .from-note button").click();
    assert.deepEqual([(await shownRound(page)).at, asked.length], [3, n], "still on the same draw, nothing drawn again");
    // 停止
    mode.slow = 400;
    await page.locator("#go-actions .btn", { hasText: "抽到 12 次" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".rail button").length === 7);
    await page.locator(".stop-btn").click();
    await page.waitForTimeout(700);
    assert.equal(await page.locator(".rail button").count(), 7);
    await tab(page, "hand");
    assert.equal(await page.locator("#v-hand .from-note").isVisible(), false, "the tab itself shows this hand's own fill");
  });

  for (const [w, h, mobile, lang] of [[390, 844, true, "zh-Hant"], [390, 844, true, "en"], [1280, 800, false, "en"]])
    await check(`series ${w}px (${lang}): fits the screen${lang === "en" ? ", no Chinese" : ""}`, async () => {
      const page = await open(at("series"), { width: w, height: h, mobile, lang });
      await compare(page);
      await page.locator("#go-actions .btn", { hasText: lang === "en" ? "Up to 12" : "抽到 12 次" }).click();
      await drawn(page, 12);
      await page.locator(".series .fine > summary").click();
      await page.locator(".rail button").nth(series().far - 1).click();
      assert.deepEqual([await sideways(page), await outside(page)], [0, []]);
      assert.equal(await page.locator(".cuts li").count(), new Set(series().rounds[series().far - 1].v73.changes.map((c) => c.tag)).size);
      if (lang === "en") assert.deepEqual(await chinese(page), []);
      if (mobile) {
        await page.locator("#more-btn").click();
        assert.equal(await page.locator("#more-view .btn").count(), 2, "start over and 30 draws are in the rules sheet");
      }
      await shot(page, `series-${w}-${lang}`, { fullPage: true });
    });

  /* ================= 從墨池過來 ================= */
  const FROM = {
    tags: ["1girl", "beach", "@custom"], words: ["soft light"], seed: 77, rating: "sensitive", picked: "sensitive", heat: "flash", mode: "context",
    skip: ["hat"], heatSkip: ["bikini"], count: 8, order: "engine", left: 3,
    fill: { era: "edo", section: "clothing", style: "base", quality: "top", limit: 12, keepMutex: false, companions: true, eraMix: false, guard: true },
  };
  const bring = (from) => ({ store: { "mochi.replay.from.v1": typeof from === "string" ? from : JSON.stringify(from) } });
  await check("from Mochi: without the picture data, open on what the AI adds, not on a 280 MB download", async () => {
    for (const [state, want] of [["none", "ai"], ["installed", "real"]]) {
      reset({ dl: { offered: true, state, bytes: 1, disk: 1, need: 1, free: 9, can: state === "none" ? ["start"] : ["delete"], progress: state === "none" ? 0 : 1 } });
      const page = await open("/replay.html?from=pool", bring({ ...FROM, need: ["looking back"] }));
      await page.waitForSelector(`#v-${want}:not([hidden])`);
      if (want === "ai") {
        await aiDone(page);
        assert.deepEqual(oddsAsked[0].need, ["looking back"], "the guaranteed card for a single content level comes along");
        await rules(page);
        await page.locator('#more-rules [role="radiogroup"][aria-label="尺度"] [role="radio"]').first().click();
        const n = oddsAsked.length;
        for (let i = 0; i < 40 && oddsAsked.length === n; i++) await page.waitForTimeout(50);
        assert.equal(oddsAsked.at(-1).need, undefined, "another content level: no longer guaranteed");
      }
      await page.context().close();
    }
  });
  await check("phone: the rules panel closes on a tap outside and on Escape", async () => {
    const page = await open(at("series"), { width: 390, height: 844, mobile: true });
    await page.waitForSelector(".ser-top");
    const isOpen = () => page.evaluate(() => document.getElementById("more-rules").dataset.open === "true");
    await page.locator("#more-btn").click();
    assert.equal(await isOpen(), true);
    await page.touchscreen.tap(195, 200);
    assert.equal(await isOpen(), false);
    await page.locator("#more-btn").click();
    await page.keyboard.press("Escape");
    assert.equal(await isOpen(), false);
  });
  await check("data: the server going away mid-download is said, and it recovers by itself", async () => {
    const dl = { offered: true, bytes: 279536728, disk: 1060200356, need: 1, free: 35e9, state: "running", stage: "download", progress: 0.4, done: 12e7, speed: 1e6, eta: 30, can: ["stop"] };
    mode = { dl, ratios: () => ({ ok: true, available: false, reason: "no_dataset", download: mode.dl }) };
    const page = await open(at("real"));
    await page.waitForFunction(() => /下載中/.test(document.querySelector(".fill h3")?.textContent));
    await page.route("**/api/setup**", (r) => r.abort());
    await page.waitForFunction(() => /連不到墨池的伺服器/.test(document.querySelector(".fill h3")?.textContent));
    assert.doesNotMatch(await txt(page, ".fill"), /大約|會繼續下載/);
    await page.unroute("**/api/setup**");
    await page.locator(".fill-acts .btn-primary").click();
    await page.waitForFunction(() => /下載中/.test(document.querySelector(".fill h3")?.textContent));
  });

  for (const [w, h, mobile, lang] of [[1280, 800, false, "zh-Hant"], [390, 844, true, "en"]])
    await check(`from Mochi ${w}px (${lang}): the pool and settings come along, and can be dropped`, async () => {
      const page = await open("/replay.html?from=pool&view=hand", { width: w, height: h, mobile, lang, ...bring(FROM) });
      await handDone(page);
      assert.equal(handAsked.length, 1, "one run, not repeated");
      const [body] = handAsked;
      assert.deepEqual([body.tags, body.seed, body.rating, body.heat, body.mode, body.count], [["1girl", "beach", "soft light"], 77, "sensitive", "flash", "context", 8]);
      assert.deepEqual(body.fill, { ...FROM.fill, section: "all" }); // 單手只能拆全部花色
      assert.ok(body.exclude.includes("hat") && body.exclude.includes("bikini"));
      await rules(page);
      const say = await txt(page, "#brought-say");
      for (const part of lang === "en" ? ["Fill 8", "Clothing only", "Edo", "Best quality", "3 ", "Engine first"] : ["補 8 張", "只補服裝", "江戶", "最高品質", "3 張不抽", "引擎先"]) assert.ok(say.includes(part) || (part === "Clothing only" && /Outfit only/.test(say)), `${part} in ${say}`);
      if (lang === "en") assert.deepEqual(await chinese(page), []);
      assert.equal(await sideways(page), 0);
      // 換尺度：帶過來那份「這個尺度不抽」就不算數，廢字簍照舊。
      await page.locator('#more-rules [role="radiogroup"]').last().locator('[role="radio"]').first().click();
      for (let i = 0; i < 40 && handAsked.length < 2; i++) await page.waitForTimeout(50);
      assert.deepEqual([handAsked[1].exclude.includes("hat"), handAsked[1].exclude.includes("bikini")], [true, false]);
      if (mobile) await page.locator("#more-btn").click();
      // AI 多常補、避開重複照原本的花色。
      await tab(page, "ai");
      await calm(page, ".ai-row");
      assert.deepEqual(oddsAsked[0].fill, FROM.fill);
      await tab(page, "hand");
      await handDone(page);
      // 不照這些：回到這一頁自己的設定，重新整理也不會再帶進來。
      const n = handAsked.length;
      await rules(page);
      await page.locator("#brought-btn").click();
      for (let i = 0; i < 40 && handAsked.length === n; i++) await page.waitForTimeout(50);
      await handDone(page);
      assert.deepEqual([handAsked.at(-1).fill, handAsked.at(-1).exclude.includes("hat")], [undefined, false]);
      await page.reload();
      await handDone(page);
      assert.equal(handAsked.at(-1).fill, undefined);
    });

  await check("ai: a card the settings rule out names the setting instead of calling it unlikely", async () => {
    const known = ["school uniform", "sundress", "1boy", "umbrella", "hat", "bikini", "scenery", "blue eyes", "smile"];
    const says = async (from, tags, lang) => {
      mode = { known };
      const page = await open("/replay.html?from=pool&view=ai", { ...bring({ ...FROM, order: "ai", rating: "general", picked: "general", heat: "tease", ...from }), lang });
      await calm(page, ".ai-row");
      const out = [];
      for (const x of tags) await want(page, x), out.push(await big(page), await line(page), await txt(page, ".why"));
      if (lang === "en") assert.deepEqual(await chinese(page), []);
      await page.context().close();
      return out;
    };
    const skip = ["school uniform", "sundress", "1boy", "umbrella", "scenery", "blue eyes"], fill = { ...FROM.fill, section: "all", era: "modern" };
    const got = await says({ skip, skipWhy: "gGmbnl", heatSkip: ["smile"], fill }, [...skip, "smile"], "zh-Hant");
    assert.ok(got.filter((_, i) => i % 3 === 0).every((x) => x === "不會補"), got.join("｜"));
    assert.ok(got.filter((_, i) => i % 3 === 2).every((x) => /是設定擋掉的/.test(x)), got.join("｜"));
    const why = got.filter((_, i) => i % 3 === 1);
    [/你勾了服裝群組，這張不在裡面，所以不會補/, /你勾了服裝群組，這張在裡面/, /你沒選男生/, /廢字簍/, /沒有人的畫面/, /抽角色/, /尺度/].forEach((re, i) => assert.match(why[i], re));
    // 舊的分頁帶來的沒寫原因：用一般說法。只補一種花色也是設定。
    assert.match((await says({ skip, fill }, ["school uniform"], "zh-Hant"))[1], /照你在墨池的設定，這張不會補/);
    assert.match((await says({ skip: [], fill: { ...fill, section: "clothing" } }, ["smile"], "zh-Hant"))[1], /你選了只補服裝/);
    // 沒有設定擋著的：照舊說很難。
    assert.equal((await says({ skip: [], heatSkip: [], fill }, ["smile"], "zh-Hant"))[0], "這次很難");
    assert.match((await says({ skip, skipWhy: "gGmbnl", fill }, skip, "en"))[1], /Your Clothing group is on/);
  });

  const MEMORY = { avoid: ["dress", "smile"], scenes: [["dress", "smile"]], hands: [["dress", "smile"], ["long hair"]] };
  for (const [w, h, mobile, lang] of [[1280, 800, false, "zh-Hant"], [390, 844, true, "en"]])
    await check(`recent hands ${w}px (${lang}): every view starts from them, and can start fresh`, async () => {
      const page = await open("/replay.html?from=pool&view=hand", { width: w, height: h, mobile, lang, ...bring({ ...FROM, order: "ai", memory: MEMORY }) });
      await handDone(page);
      assert.deepEqual([handAsked[0].memory, handAsked[0].count], [MEMORY, 8]);
      assert.match(await txt(page, "#work .workspace-purpose"), lang === "en" ? /last 2 draws/ : /最近 2 手也在/);
      const pair = () => page.locator('#more-rules [role="radiogroup"]').first().locator('[role="radio"]');
      const state = () => pair().evaluateAll((all) => all.map((b) => [b.textContent, b.getAttribute("aria-checked")]));
      const says = lang === "en" ? ["Follow my last 2 draws", "Start fresh"] : ["照我最近抽的 2 手", "從頭開始"];
      await rules(page);
      assert.deepEqual(await state(), [[says[0], "true"], [says[1], "false"]]);
      if (mobile) await page.locator("#more-btn").click();
      await tab(page, "ai");
      await calm(page, ".ai-row");
      assert.equal(oddsAsked.length, 3);
      for (const q of oddsAsked) assert.deepEqual([q.memory, q.count], [MEMORY, 8]);
      await want(page, "smile");
      // 切成從頭開始：同一手、同種子重抽，挑好的牌還在。
      const seed = oddsAsked[0].seed;
      await rules(page);
      await pair().nth(1).click();
      for (let i = 0; i < 100 && oddsAsked.length < 6; i++) await page.waitForTimeout(50);
      await calm(page, ".ai-row");
      for (const q of oddsAsked.slice(3)) assert.deepEqual([q.memory, q.count, q.seed], [undefined, 8, seed]);
      assert.match(await txt(page, ".want-chip"), lang === "en" ? /smile/i : /笑/);
      await pair().nth(0).click();
      if (mobile) await page.locator("#more-btn").click();
      await tab(page, "series");
      await drawn(page, 6);
      assert.deepEqual([asked[0].memory, asked[0].count], [MEMORY, 8]);
    });

  await check("recent hands: engine first avoids repeats too, and says where it starts", async () => {
    const page = await open("/replay.html?from=pool&view=ai", bring({ ...FROM, memory: MEMORY }));
    await calm(page, ".ai-row");
    assert.ok(oddsAsked.length === 3 && oddsAsked.every((q) => q.runs.every((r) => r.avoid === true)));
    assert.deepEqual(oddsAsked[0].memory, MEMORY);
    await fine(page);
    const says = await txt(page, ".next");
    assert.match(says, /引擎先抽：底牌每次重抽。/);
    assert.match(says, /「避開重複」現在是開的/);
    await rules(page);
    assert.match(await txt(page, "#more-rules"), /照我最近抽的 2 手.*引擎先抽：底牌每次重抽。/s);
  });

  await check("from Mochi: a broken or missing hand opens the page as usual", async () => {
    for (const raw of [null, "{", "null", '{"tags":["1girl"]}']) {
      reset();
      const page = await open("/replay.html?from=pool", raw === null ? {} : bring(raw));
      await page.waitForSelector(".tide");
      assert.deepEqual([await page.locator(".pool-slot").count(), await page.locator("#brought-btn").count(), handAsked.length], [2, 0, 0], String(raw));
      await page.context().close();
    }
  });

  await check("history: Back undoes a card and a view; on a phone it closes the card sheet first", async () => {
    const page = await open(at("real"), { ...PHONE, before: "/before" });
    const pool = () => page.locator(".pool-slot").count();
    await page.waitForSelector(".tide");
    await page.locator("#dock-pick").click();
    await page.waitForFunction(() => document.body.dataset.picker === "open");
    await page.goBack();
    await page.waitForFunction(() => document.body.dataset.picker !== "open");
    assert.deepEqual([new URL(page.url()).pathname, await pool()], ["/replay.html", 2]);
    await page.locator('.tide .card[data-tag="umbrella"]').click();
    await page.waitForFunction(() => document.querySelectorAll(".pool-slot").length === 3);
    await tab(page, "hand");
    await handDone(page);
    await page.goBack();
    await page.waitForFunction(() => document.querySelector("#tab-real").getAttribute("aria-selected") === "true");
    assert.equal(await pool(), 3);
    await page.goBack();
    await page.waitForFunction(() => document.querySelectorAll(".pool-slot").length === 2);
    await page.goBack();
    assert.equal(new URL(page.url()).pathname, "/before");
  });

  /* ================= 禁用名單 ================= */
  await check("prohibited names: no view, search, big card, draw or screen reader sentence ever shows one", async () => {
    const lex = JSON.parse(readFileSync(resolve(root, "web/lexicon.json"), "utf8")), zh = new Map(lex.tags.map((x) => [x.tag, x.zh]));
    const inLex = (lex.characterBan || []).find((x) => zh.has(x)) || lex.characterBan[0], bad = [HARD_BANNED[0], inLex, HARD_BANNED.find((x) => zh.has(x))].filter(Boolean);
    const names = [...new Set([...bad, ...bad.map((x) => x.replace(/ /g, "_")), ...bad.map((x) => zh.get(x)).filter(Boolean), "禁用測試名"])];
    const rec = structuredClone(hands()[0]);
    // 一張沒抽中的候選改成禁用的牌
    const lost = rec.steps.flatMap((x) => x.sample?.cands || []).map((c) => c[0]).find((id) => !rec.final.some((f) => f[0] === id) && !rec.steps.some((x) => x.win === id));
    rec.tags[lost] = [bad[0], "禁用測試名", ...rec.tags[lost].slice(2)];
    const rounds = structuredClone(series().rounds);
    for (const r of rounds) for (const k of ["v72", "v73"]) r[k].cards.push({ tag: bad[1], zh: "禁用測試名" });
    mode = { hands: [rec, rec], rounds, extra: bad, cards: { ...REAL, ...Object.fromEntries(bad.map((x) => [x, [900, 1000]])) } };
    const page = await open(at("real", ["1girl", "rain", ...bad]), { width: 1440, height: 900 });
    const clean = async (where) => {
      const all = (await page.evaluate(() => [...document.querySelectorAll("body, body *")].filter((x) => !x.matches("script, style, template")).flatMap((x) => [...x.attributes].filter((a) => /^(title|aria-|alt$|placeholder$|data-tag$)/.test(a.name)).map((a) => a.value).concat([...x.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data))))).map((x) => x.toLowerCase());
      for (const n of names) assert.ok(!all.some((x) => x.split(/[「」、,，()（）|]/).some((p) => p.trim() === n.toLowerCase())), `${n} shown in ${where}`);
    };
    await page.waitForSelector(".tide");
    assert.equal(await txt(page, "#pool-cut"), `有 ${new Set(bad).size} 張不能用，已拿掉`);
    assert.deepEqual([await page.locator(".pool-slot").count(), ratiosAsked[0].tags], [2, PICKS]);
    assert.ok(!bad.some((x) => new URL(page.url()).searchParams.get("hand")?.split(",").includes(x)));
    await clean("the art view");
    await page.evaluate(() => (Math.random = () => 0)); // 落在最前面那一段：禁用的比例最高，混進來一定抽到
    await main(page).click();
    await page.waitForFunction(() => document.querySelectorAll(".pool-slot").length === 3);
    await clean("drawing by frequency");
    for (const x of [bad[0], inLex]) {
      await page.locator("#lib-q").fill(x);
      await page.waitForTimeout(350);
      assert.equal(await page.locator(`#lib-grid .card[data-tag="${x}"]`).count(), 0);
    }
    await page.locator("#lib-q").fill("");
    await tab(page, "ai");
    await aiDone(page);
    await fine(page);
    await page.locator(".ai-diff button").click();
    await aiDone(page);
    await clean("the AI view");
    await page.locator(".ai-side input").fill(bad[0]);
    assert.equal(await page.locator(".ai-row").count() === 0 || !(await texts(page, ".ai-name")).some((x) => names.includes(x)), true);
    await page.locator(".ai-side input").fill("");
    await tab(page, "hand");
    await handDone(page);
    const steps = await page.evaluate(async (names) => {
      const out = [], look = () => { const t = document.querySelector("#v-hand").innerHTML.replace(/<img[^>]*>/g, ""); for (const n of names) if (t.includes(`>${n}<`) || t.includes(`「${n}」`)) out.push([location.hash, n]); };
      const next = document.querySelector(".play-btn + .step-btn");
      look();
      while (!next.disabled) next.click(), look();
      document.querySelector(".strip button").click();
      document.querySelector(".leaf-open button").click();
      const jump = document.querySelector(".jump");
      jump.value = "0"; jump.dispatchEvent(new Event("change"));
      while (!next.disabled) next.click(), look();
      return out;
    }, names);
    assert.deepEqual(steps, []);
    await clean("one fill");
    await tab(page, "series");
    await drawn(page, 6);
    await page.locator(".series .fine > summary").click();
    await clean("avoid repeats");
    // 放大卡：真的有牌的地方才放大
    await tab(page, "real");
    await page.locator(".pool-slot .card").first().click();
    await page.waitForSelector("[role='dialog']");
    await clean("the detail sheet");
  });

  await check("a brought prohibited card is counted, not named", async () => {
    const page = await open("/replay.html?from=pool", { lang: "en", ...bring({ ...FROM, tags: ["1girl", HARD_BANNED[0]], words: [HARD_BANNED[1]] }) });
    await page.waitForSelector(".tide");
    assert.equal(await txt(page, "#pool-cut"), "Took out 2 cards that cannot be used");
    await tab(page, "hand");
    await handDone(page);
    assert.deepEqual(handAsked[0].tags, ["1girl"]);
    assert.equal(await page.locator("[role='dialog']").count(), 0);
    await page.locator('#lib-grid .card:not([data-state="pinned"])').first().click();
    assert.equal(await page.locator("#pool-cut").isVisible(), false, "gone once the hand changes");
  });

  /* ================= 斷線、動態、深淺色、靜止 ================= */
  for (const lang of ["zh-Hant", "en"])
    await check(`offline (${lang}): every view says it in our own words and can retry`, async () => {
      const page = await open(at("real"), { lang });
      await page.waitForSelector(".tide");
      await page.route("**/api/complete/**", (r) => r.abort());
      for (const [k, box] of [["ai", "#v-ai [role=alert]"], ["hand", "#v-hand [role=alert]"], ["series", "#v-series [role=alert]"], ["real", ".fill"]]) {
        await tab(page, k);
        if (k === "real") await page.locator('.tide .card').first().click();
        await page.locator(box).waitFor();
        const text = await page.locator(box).textContent();
        assert.match(text, lang === "en" ? /reach the Mochi server/ : /連不到墨池的伺服器/, k);
        assert.doesNotMatch(text, /Failed to fetch/);
      }
      await page.unroute("**/api/complete/**");
      await page.locator(".fill .btn-primary").click();
      await page.waitForSelector(".tide");
    });

  for (const [w, h] of [[1280, 800], [390, 844]])
    await check(`motion ${w}px: quick taps and quick switching end where they should, nothing left behind`, async () => {
      const page = await open(at("real"), { width: w, height: h, mobile: w < 700, moving: true });
      await page.waitForSelector(".tide");
      const pool = () => page.locator(".pool-slot:not([inert]) .card").evaluateAll((all) => all.map((x) => x.dataset.tag));
      const first = await pool();
      await page.evaluate(() => [...document.querySelectorAll(".tide .card")].slice(0, 4).forEach((x) => x.click()));
      await page.waitForTimeout(150); // 飛到一半就拿掉最後兩張
      await page.evaluate(() => [...document.querySelectorAll(".pool-x")].slice(-2).forEach((x) => x.click()));
      await page.waitForTimeout(1600);
      const now = await pool();
      assert.deepEqual([now.length, now.slice(0, first.length)], [first.length + 2, first]);
      // 連續快切看法，停在最後按的那一個。
      for (const wait of [0, 90, 260]) for (const k of ["ai", "hand", "series", "real", "hand", "real"]) await page.evaluate((x) => document.querySelector(`#tab-${x}`).click(), k), await page.waitForTimeout(wait);
      await page.waitForTimeout(1500);
      const shown = await page.evaluate(() => [...document.querySelectorAll("#stage > section")].filter((x) => !x.hidden && getComputedStyle(x).display !== "none").map((x) => [x.id, x.inert, getComputedStyle(x).position === "absolute", x.style.cssText]));
      assert.deepEqual(shown.map((x) => x.slice(0, 3)), [["v-real", false, false]]);
      assert.deepEqual([await sideways(page), await pool(), page.errors], [0, now, []]);
      // 沒有停在半路的飛牌
      assert.equal(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect.getTiming().iterations === Infinity).length), 0);
    });

  for (const theme of ["light", "dark"])
    await check(`${theme}: text stays readable in all four views`, async () => {
      const page = await open(at("real"), { theme, width: 1280, height: 900 });
      await page.waitForSelector(".tide");
      const weak = [];
      for (const [k, wait, list] of [["real", null, [".view-head p", ".view-head small", ".cell-cap b", ".cell-cap small", ".tide-all"]], ["ai", aiDone, [".ai-line", ".ai-big", ".ai-num small", ".want-label", ".why p", ".view-head small"]], ["hand", handDone, [".leaf-no", ".leaf-why", ".leaf-key", ".leaf-open span", ".hand-count"]], ["series", (p) => drawn(p, 6), [".ser-say", ".ser-sum p", ".rail-now", ".ser-col h4 small"]]]) {
        await tab(page, k);
        await wait?.(page);
        weak.push(...(await page.evaluate(([k, list]) => {
          const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
          const rgb = (v, under) => { c.clearRect(0, 0, 1, 1); if (under) (c.fillStyle = `rgb(${under})`), c.fillRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
          const lum = (x) => { const [r, g, b] = x.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
          return list.flatMap((sel) => {
            const n = document.querySelector(`#v-${k} ${sel}`);
            if (!n) return [`${sel} missing`];
            const stack = [];
            for (let p = n; p; p = p.parentElement) stack.push(getComputedStyle(p).backgroundColor);
            let bg = rgb(getComputedStyle(document.documentElement).getPropertyValue("--color-paper")).slice(0, 3);
            for (const v of stack.reverse()) bg = rgb(v, bg).slice(0, 3);
            const [a, b] = [lum(rgb(getComputedStyle(n).color, bg).slice(0, 3)), lum(bg)].sort((x, y) => y - x), ratio = (a + 0.05) / (b + 0.05);
            return ratio < 4.5 ? [`${k} ${sel} ${ratio.toFixed(2)}`] : [];
          });
        }, [k, list])));
      }
      assert.deepEqual(weak, []);
    });

  await check("at rest nothing keeps moving; leaving the page drops the request", async () => {
    const page = await open(at("real"), { moving: true, width: 1440, height: 900 });
    const loops = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect.getTiming().iterations === Infinity).map((a) => `${a.animationName} ${a.effect.target.className}`));
    for (const [k, wait] of [["real", (p) => p.waitForSelector(".tide")], ["ai", aiDone], ["hand", handDone], ["series", (p) => drawn(p, 6)]]) {
      await tab(page, k);
      await wait(page);
      await page.waitForTimeout(1800);
      assert.deepEqual(await loops(), [], k);
    }
    mode = { odds: "hang", replay: "hang", ratios: "hang" };
    closed = [];
    await page.locator('#lib-grid .card:not([data-state="pinned"])').first().click();
    await tab(page, "hand");
    await page.waitForSelector(".stop-btn");
    await tab(page, "ai");
    await page.waitForFunction(() => /100／200/.test(document.querySelector(".stop-btn")?.textContent), null, { timeout: 8000 });
    assert.ok(closed.includes("/api/complete/replay"), "changing views drops the other one");
    await visit(page, "/before");
    for (let i = 0; i < 40 && !closed.includes("/api/complete/odds"); i++) await page.waitForTimeout(50);
    assert.ok(closed.includes("/api/complete/odds"));
  });

  await check("speed: switching views and changing a card answer right away", async () => {
    const page = await open(at("real"), { width: 1440, height: 900, moving: true });
    await page.waitForSelector(".tide");
    for (const k of ["ai", "hand", "series"]) await tab(page, k), await (k === "ai" ? aiDone(page) : k === "hand" ? handDone(page) : drawn(page, 6));
    const time = (sel) => page.evaluate(async (s) => { const n = document.querySelector(s), t0 = performance.now(); n.click(); const js = performance.now() - t0; await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); return [Math.round(js), Math.round(performance.now() - t0)]; }, sel);
    const out = {};
    for (const k of ["real", "ai", "hand", "series", "real", "ai", "hand", "series", "real"]) (out[k] ||= []).push(await time(`#tab-${k}`)), await page.waitForTimeout(500);
    out.card = [];
    for (let i = 0; i < 4; i++) out.card.push(await time('#lib-grid .card:not([data-state="pinned"])')), await page.waitForTimeout(700);
    console.log("   ms [script, painted]", JSON.stringify(out));
    assert.ok(Object.values(out).flat().every((x) => x[1] < 400), JSON.stringify(out));
  });
} finally {
  const cdp = await browser.newBrowserCDPSession().catch(() => null);
  await cdp?.send("Browser.close").catch(() => {});
  await browser.close().catch(() => {});
  server.closeAllConnections?.();
  server.close();
}
if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("all ok");
