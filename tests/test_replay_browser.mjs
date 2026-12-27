// 補牌解析（replay.html＋裡面那塊 replay-view.html）的畫面測試。
//   - 選牌頁任何寬度都不能往旁邊拖（標題後面的漣漪伸出畫面右邊）。
//   - 斷線時講站內的話，不露出瀏覽器的「Failed to fetch」。
//   - 補了牌，剛進手牌的那張看得到（以前捲到最右邊的空格）。
//   - 錄第二手：從頭播、內容是新的；瀏覽器「上一頁」離得開這一頁。
//   - 英文版讀屏那句沒有中文。
//   - 連抽對照：兩版各記各的歷史、分數跟錄到的一樣、回看、清空、跟選牌和單手解析來回切；手機、桌面、英文。
//
//   node scripts/test_replay_browser.mjs
//   BASELINE=HEAD node scripts/test_replay_browser.mjs   # 拿某一版的 replay.js、replay-view.js、replay.css 對照（舊版應該紅）
//
// 兩手牌先用 scripts/fill_replay.py 真的錄（跟 test_fill_replay.py 一樣要補牌模型），再由假伺服器回給頁面；不生圖。
// 連抽對照的 12 輪用 scripts/replay_series.py 真的錄，請求帶 series 的回這一份。
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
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
const OLD = new Set(["replay.js", "replay-view.js", "replay.css"]);
const old = (name) => (process.env.BASELINE && OLD.has(name) ? execFileSync("git", ["show", `${process.env.BASELINE}:${front}/${name}`], { cwd: root, maxBuffer: 2 ** 24 }) : null);

const record = (tags, seed, script = "fill_replay.py", past = {}) =>
  JSON.parse(execFileSync(process.env.PYTHON || "python", ["-B", resolve(root, "scripts", script)], { cwd: root, input: JSON.stringify({ tags, seed, rating: "general", mode: "balanced", heat: "tease", ...past }), env: { ...process.env, OPENBLAS_NUM_THREADS: "1" }, maxBuffer: 2 ** 26 }));
const hands = [record(["1girl", "rain", "night"], 1234), record(["1girl", "beach", "sundress"], 7)];
let turn = 0;

const PICKS = ["1girl", "rain"];
const tagsOf = (side) => side.cards.map((c) => c.tag);
// 真的連抽 12 輪。前三、四輪本來就會避開最近的牌，扣分要再後面才出現：far 是第一個兩邊不同、又真的有牌被扣分的那一輪。
function recordSeries() {
  const [seed, rounds] = [1234, []];
  const past = (side) => rounds.map((r) => tagsOf(r[side])).reverse();
  while (rounds.length < 12) rounds.push(record(PICKS, seed + rounds.length, "replay_series.py", { history72: past("v72"), history73: past("v73") }));
  const far = 1 + rounds.findIndex((r) => r.v73.changes.length && String(tagsOf(r.v72)) !== String(tagsOf(r.v73)));
  if (!far) throw new Error("no round gives two different hands with score changes");
  return { seed, rounds, far };
}
const series = recordSeries();
let handAsked = []; // 單手解析送來的請求
let asked = []; // 連抽對照送來的請求，每個測試開始時清掉
const served = (i) => series.rounds[i];

// 查機率：假的抽牌結果，機率是算好的。有雨：紅眼 60%、洋裝 50%，兩張一起 30%；拿掉雨：紅眼 10%。長髮每手都有。
// 連抽：關著從第 2 輪起紅眼每 5 條有 2 條，開著每 5 條有 1 條。每手另有 9 張別手沒有的牌；
// 關著時每 4 條有 1 條，第 8 手把第 3 手那 9 張整套抽回來。oddsMode "same"＝開關不作用、"flip"＝關開對調。
let oddsAsked = [];
let oddsMode = "";
let oddsClosed = false;
function oddsHand(job, c, t) {
  const n = c % 10;
  const series = (job.rounds || 1) > 1;
  const on = oddsMode === "same" ? false : oddsMode === "flip" ? !job.avoid : job.avoid;
  const red = !job.tags.includes("rain") ? n === 0 : series && t > 1 ? (c + t) % 5 < (on ? 1 : 2) : n < 6;
  const set = !on && c % 4 === 0 && t === 8 ? 3 : t;
  return ["long hair", ...(red ? ["red eyes"] : []), ...(n % 2 ? ["dress"] : []), ...(series ? Array.from({ length: 9 }, (_, i) => `set ${set}-${i}`) : [])];
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const json = (v) => (res.writeHead(200, { "Content-Type": "application/json" }), res.end(JSON.stringify(v)));
  if (url.pathname === "/api/complete/replay") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body.series) return handAsked.push(body), json({ ok: true, replay: hands[turn++ % hands.length] });
    asked.push(body);
    return json({ ok: true, replay: served(body.history73.length) });
  }
  if (url.pathname === "/api/complete/odds") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    oddsAsked.push(body);
    if (oddsMode === "busy" && oddsAsked.length === 1) return res.writeHead(429, { "Content-Type": "application/json" }), res.end("{}");
    if (oddsMode === "input") return res.writeHead(200), res.end('{"error":"no_model_input"}\n');
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    res.on("close", () => (oddsClosed ||= !res.writableEnded));
    res.write(JSON.stringify({ known: ["red eyes", "dress", "smile", "long hair"] }) + "\n");
    body.runs.forEach((job, n) => {
      for (let c = job.from || 0; c < (job.from || 0) + job.chains; c++)
        for (let t = 1; t <= (job.rounds || 1); t++) res.write(JSON.stringify([n, c, t, oddsHand(job, c, t)]) + "\n");
    });
    if (oddsMode === "hang") return;
    res.end(oddsMode === "cut" ? "" : '{"done":true}\n');
    return;
  }
  if (url.pathname.startsWith("/api/")) return json({ ok: true, items: [] });
  if (url.pathname === "/before") return res.writeHead(200, { "Content-Type": "text/html" }), res.end("<!doctype html><title>before</title>");
  const name = decodeURIComponent(url.pathname).replace(/^\//, "");
  let file = resolve(root, front, name);
  if (!existsSync(file)) file = resolve(root, "web", name);
  if (!file.startsWith(root + sep)) return res.writeHead(403).end();
  try {
    const body = old(name) || (await readFile(file));
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });

let failed = 0;
// ONLY=odds 只跑名字對得上的（正則）；SKIP 反過來。拆成幾份同時跑用的。
const [ONLY, SKIP] = [process.env.ONLY, process.env.SKIP].map((x) => x && new RegExp(x));
async function check(name, fn) {
  if ((ONLY && !ONLY.test(name)) || SKIP?.test(name)) return;
  try {
    await fn();
    console.log("ok", name);
  } catch (e) {
    failed += 1;
    console.log("FAIL", name);
    console.log(String(e?.message || e).split("\n").slice(0, 6).join("\n"));
  }
}
// Windows 偶爾一陣一陣擋本機連線：不是測試壞，開頁重試幾次。
async function visit(page, path) {
  for (let i = 0; ; i++) {
    try {
      await page.goto(origin + path, { waitUntil: "load" });
      if (path !== "/before") await page.waitForSelector(".rh-card", { timeout: 15000 });
      return;
    } catch (e) {
      if (i >= 6) throw e;
      await page.waitForTimeout(1500);
    }
  }
}
async function open({ width = 1280, height = 800, mobile = false, lang = "zh-Hant", from = null, moving = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, locale: lang === "en" ? "en-US" : "zh-TW", reducedMotion: moving ? "no-preference" : "reduce" });
  await context.route(/^https:|\/api\/(?:gen|interrupt)(?:\?|$)/, (r) => r.abort());
  await context.addInitScript((l) => localStorage.setItem("mochi.language.v1", l), lang);
  const page = await context.newPage();
  if (from) await visit(page, from);
  await visit(page, "/replay.html");
  return page;
}
const view = (page) => page.frames().find((f) => f.url().includes("replay-view"));
async function run(page) {
  const seen = turn;
  await page.locator(".rh-run").click();
  await page.waitForSelector("#rp-view:not([hidden])");
  for (let i = 0; i < 60; i++) {
    const f = view(page);
    const ready = f && (await f.evaluate(() => !!window.REPLAY && window.REPLAY === parent.fillRecording && !!document.querySelector("#count")?.textContent).catch(() => false));
    if (ready) return f;
    await page.waitForTimeout(100);
  }
  throw new Error(`replay ${seen} did not load`);
}

/* 連抽對照 */
const drawn = (page, n) => page.waitForFunction((want) => document.querySelectorAll(".rs-tick").length === want && document.querySelector(".rs").getAttribute("aria-busy") === "false", n);
const drawNext = (page) => page.locator(".rs-bar .rs-main").click();
async function drawTo(page, n) {
  for (let i = 1 + (await page.locator(".rs-tick").count()); i <= n; i++) {
    await drawNext(page);
    await drawn(page, i);
  }
}
// 清空範例、從牌庫挑 PICKS、填種子，按連抽對照，等第一輪抽完。
async function compare(page) {
  asked = [];
  await page.locator(".rh-tools .rh-btn").last().click();
  for (const tag of PICKS) {
    await page.locator(".rh-search").fill(tag);
    await page.locator(`.rh-card[title="${tag}"], .rh-card[title$="（${tag}）"]`).click();
  }
  const settings = page.locator(".rh-set");
  const mobile = await settings.isVisible();
  if (mobile) {
    await settings.click();
    assert.equal(await settings.getAttribute("aria-expanded"), "true");
  }
  await page.locator(".rh-seed").fill(String(series.seed));
  if (mobile) {
    await page.keyboard.press("Escape");
    assert.equal(await settings.getAttribute("aria-expanded"), "false");
  }
  await page.locator("#rp-compare").click();
  await drawn(page, 1);
}
const shownRound = (page) =>
  page.evaluate(() => {
    const text = (sel) => [...document.querySelectorAll(sel)].map((x) => x.textContent);
    const hand = (side) => [...document.querySelectorAll(`.rs-hand[data-side="${side}"] .rs-face`)].map((x) => x.dataset.tag);
    return { tick: text(".rs-tick[aria-current] > span:last-child").join(), seed: text(".rs-seed").join(), v72: hand("v72"), v73: hand("v73"), only: document.querySelectorAll(".rs-card[data-only]").length, rows: text(".rs-row .rs-move"), slip: text(".rs-slip dd b") };
  });
const score = (v) => (v < 0 && Number(Math.abs(v).toFixed(2)) ? "−" : "") + Math.abs(v).toFixed(2);

try {
  for (const [w, h, mobile] of [[768, 1024, true], [820, 1180, true], [1024, 768, true], [844, 390, true], [390, 844, true], [1366, 700, false]])
    await check(`picker ${w}x${h} cannot be dragged sideways and still scrolls down`, async () => {
      const page = await open({ width: w, height: h, mobile });
      const state = () => page.evaluate(() => ({ x: Math.round(visualViewport.pageLeft + scrollX), inner: innerWidth, scale: visualViewport.scale, extra: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
      const cdp = await page.context().newCDPSession(page);
      if (mobile) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: w * 0.7, y: 120 }] });
        for (let i = 1; i <= 12; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: w * 0.7 - i * 20, y: 120 }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else {
        await page.mouse.move(300, 300);
        await page.mouse.wheel(400, 0);
      }
      await page.waitForTimeout(400);
      const s = await state();
      assert.deepEqual([s.x, s.extra, s.inner], [0, 0, w]);
      const down = await page.evaluate(async () => {
        const room = document.documentElement.scrollHeight - innerHeight;
        scrollTo({ top: 200, behavior: "instant" });
        return [room, scrollY];
      });
      if (down[0] > 0) assert.ok(down[1] >= Math.min(200, down[0]) - 1, `vertical scroll ${down}`);
      await page.context().close();
    });

  for (const [lang, want] of [["zh-Hant", /連不到主機/], ["en", /reach the Mochi server/]])
    await check(`offline (${lang}): says it in our own words`, async () => {
      const page = await open({ lang });
      await page.route("**/api/complete/replay", (r) => r.abort());
      await page.locator(".rh-run").click();
      await page.waitForFunction(() => document.querySelector(".rh-error").textContent);
      const text = await page.locator(".rh-error").textContent();
      assert.match(text, want);
      assert.doesNotMatch(text, /Failed to fetch/);
      await page.context().close();
    });

  for (const [w, h] of [[390, 844], [768, 900], [900, 800], [1100, 800], [1366, 800]])
    await check(`hand at ${w}px: the card that just came in is on screen at every step`, async () => {
      turn = 0;
      const page = await open({ width: w, height: h });
      const f = await run(page);
      const bad = await f.evaluate(async () => {
        const out = [];
        const next = document.querySelector("#next");
        for (let k = 1; !next.disabled; k++) {
          next.click();
          const card = document.querySelector("#hand .new");
          if (!card) continue;
          const c = card.getBoundingClientRect();
          const box = document.querySelector("#hand").getBoundingClientRect();
          if (c.left < box.left - 1 || c.right > box.right + 1) out.push([k + 1, Math.round(c.left), Math.round(c.right), Math.round(box.left), Math.round(box.right)]);
        }
        return out;
      });
      assert.deepEqual(bad, []);
      await page.context().close();
    });

  await check("second hand: starts over with the new cards; Back leaves the page", async () => {
    turn = 0;
    const page = await open({ from: "/before" });
    const depth = await page.evaluate(() => history.length);
    const read = (f) => f.evaluate(() => ({ count: document.querySelector("#count").textContent, hash: location.hash, run: document.querySelector("#run").textContent }));
    let f = await run(page);
    await f.evaluate(() => { for (let i = 0; i < 5; i++) document.querySelector("#next").click(); });
    const first = await read(f);
    assert.match(first.count, /^6 /);
    assert.ok(first.hash, "the replay keeps its step in its own address");
    await page.locator("#rp-back").click();
    await page.locator("#rp-return").click();
    assert.equal((await read(view(page))).count, first.count, "going back to the replay keeps the step");
    await page.locator("#rp-back").click();
    f = await run(page);
    const second = await read(f);
    assert.match(second.count, /^1 /, "the second hand starts from its first step");
    assert.notEqual(second.run, first.run, "and shows the new hand");
    assert.equal(await page.evaluate(() => history.length), depth, "no extra history entries");
    await page.goBack();
    assert.equal(new URL(page.url()).pathname, "/before");
    await page.goForward();
    await page.waitForSelector(".rh-card");
    await page.reload();
    await page.waitForSelector(".rh-card");
    assert.equal(await page.locator("#rp-view").isHidden(), true, "reload goes back to picking a hand");
    await page.context().close();
  });

  await check("English: the sentence for screen readers has no Chinese in it", async () => {
    turn = 0;
    const page = await open({ lang: "en" });
    const f = await run(page);
    // 英文字典是模組，比播放器晚一點到：等畫面換成英文再開始。
    await f.waitForFunction(() => !/[㐀-鿿]/.test(document.querySelector("#next").textContent));
    const said = await f.evaluate(async () => {
      const out = [];
      const next = document.querySelector("#next");
      while (!next.disabled) {
        next.click();
        await new Promise((r) => setTimeout(r, 0));
        out.push(document.querySelector("#say").textContent);
      }
      return out;
    });
    assert.ok(said.length > 20);
    assert.ok(said.every((s) => /^Step \d+: /.test(s)), said.find((s) => !/^Step \d+: /.test(s)));
    assert.deepEqual(said.filter((s) => /[㐀-鿿]/.test(s)), []);
    await page.context().close();
  });

  await check("picker: subcategories laid out like the library", async () => {
    const page = await open({ width: 1440, height: 900 });
    const now = page.locator(".rh-now");
    const sub = (k) => page.locator(`[data-k="${k}"]`);
    const cards = () => page.locator(".rh-card").evaluateAll((all) => all.map((x) => x.title));
    // 跟字盒的分類完全一樣：同一份資料、同一套分法。
    const same = await page.evaluate(async () => {
      const { groupChips, buildLibrary } = await import("./cards.js");
      const { ratingBlocked } = await import("./rules/rating.js");
      const lib = buildLibrary(await (await fetch("lexicon.json")).json(), { ratingBlocked });
      const want = groupChips(lib.cards.filter((c) => c.suit === "scene" && c.rating === "general")).flatMap((r) => [...(r.fam ? [(r.seal || "") + r.fam] : []), ...r.items.map((i) => (r.fam ? "" : i.seal || "") + i.short)]);
      const got = [...document.querySelectorAll(".rh-subs .rh-fam, .rh-subs .rh-sub")].map((x) => x.textContent).slice(1);
      return [got, want];
    });
    assert.ok(same[0].length > 30);
    assert.deepEqual(same[0], same[1]);
    // 挑一類：只剩那一類，鍵盤焦點留在同一顆；再按「全部」回來。
    const all = await cards();
    await sub("g:pl_home").focus();
    await page.keyboard.press("Enter");
    assert.equal(await sub("g:pl_home").getAttribute("aria-pressed"), "true");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.k), "g:pl_home");
    const home = await cards();
    assert.ok(home.length && home[0].includes("bedroom") && !home.some((x) => x.includes("（outdoors）")), home.slice(0, 3).join());
    // 捲過小分類才浮出「住家 ×」，按了就回到全部。
    assert.equal(await now.isVisible(), false);
    await page.locator(".rh-scroll").evaluate((n) => (n.scrollTop = 400));
    await now.waitFor();
    assert.match(await now.textContent(), /住家/);
    await now.click();
    assert.deepEqual(await cards(), all);
    // 換花色從頭來；「全部」花色沒有小分類。
    await sub("g:pl_home").click();
    await page.locator('.rh-tab[data-suit="wear"]').click();
    assert.equal(await sub("g:").getAttribute("aria-pressed"), "true");
    await page.locator('.rh-tab[data-suit="all"]').click();
    assert.equal(await page.locator(".rh-subs").isVisible(), false);
    // 角色：性別、作品收成一串，按了才攤開。
    await page.locator('.rh-tab[data-suit="chara"]').click();
    const everyone = await page.locator('.rh-fold small').first().textContent();
    assert.equal(await page.locator('.rh-fold[aria-expanded="true"]').count(), 0);
    await sub("s:male").click();
    assert.ok(Number(await page.locator(".rh-fold small").first().textContent()) < Number(everyone), "fewer series have male characters");
    await page.locator(".rh-fold").first().click();
    await page.locator('.rh-run-of:has(.rh-fold[aria-expanded="true"]) .rh-sub:not(.rh-fold)').first().click();
    assert.equal(await page.locator('.rh-fold[aria-expanded="true"]').count(), 1);
    assert.equal(await sub("s:male").getAttribute("aria-pressed"), "true");
    const gates = await page.evaluate(async () => {
      const gate = new Map((await (await fetch("lexicon.json")).json()).tags.map((x) => [x.tag, x.gate]));
      return [...new Set([...document.querySelectorAll(".rh-card")].map((x) => gate.get(/（([^（）]+(?:\([^()]*\))?[^（）]*)）$/.exec(x.title)[1])))];
    });
    assert.deepEqual(gates, ["male"]);
    await page.context().close();
  });

  for (const [w, h, lang] of [[390, 844, "zh-Hant"], [360, 740, "en"]])
    await check(`picker ${w}px (${lang}): three rows of subcategories first, cards stay in view`, async () => {
      const page = await open({ width: w, height: h, mobile: true, lang });
      const seen = () => page.evaluate(() => {
        const box = document.querySelector(".rh-scroll").getBoundingClientRect();
        const card = document.querySelector(".rh-card").getBoundingClientRect();
        return { cards: box.bottom - card.top > 60, extra: document.documentElement.scrollWidth - innerWidth };
      });
      const more = page.locator(".rh-submore");
      assert.deepEqual([await more.getAttribute("aria-expanded"), await seen()], ["false", { cards: true, extra: 0 }]);
      await more.click();
      assert.equal(await more.getAttribute("aria-expanded"), "true");
      await page.locator('[data-k="g:obj_music"]').click(); // 原本收在三排以外
      assert.deepEqual([await more.getAttribute("aria-expanded"), await seen()], ["false", { cards: true, extra: 0 }]);
      assert.match(await page.locator(".rh-now").textContent(), lang === "en" ? /Instruments/ : /樂器/);
      if (lang === "en") assert.deepEqual(await page.locator(".rh-drawer *").evaluateAll((all) => all.flatMap((x) => [x.getAttribute("aria-label"), x.title, x.children.length ? "" : x.textContent]).filter((x) => x && /[㐀-鿿]/.test(x))), []);
      await page.context().close();
    });

  for (const [w, h] of [[1280, 800], [390, 844]])
    await check(`motion ${w}px: quick taps and quick switching end where they should, nothing left behind`, async () => {
      const page = await open({ width: w, height: h, mobile: w < 700, moving: true });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const hand = () => page.locator(".rh-chip:not([inert])").evaluateAll((all) => all.map((x) => x.dataset.seed));
      const [first, start] = [await hand(), page.locator(".rh-card:not([aria-pressed='true'])")];
      const added = await start.evaluateAll((all) => all.slice(0, 4).map((x) => (x.click(), x.title)));
      assert.equal(added.length, 4);
      // 飛到一半就拿掉最後兩張。
      await page.waitForTimeout(150);
      await page.locator(".rh-chip:not([inert])").evaluateAll((all) => all.slice(-2).forEach((x) => x.click()));
      await page.waitForTimeout(1600);
      const now = await hand();
      assert.deepEqual([now.length, now.slice(0, first.length)], [first.length + 2, first]);
      assert.equal(await page.locator(".rh-chip").count(), now.length);
      // 換畫面換到一半又換回來。
      for (const [open, pane] of [["#rp-odds-run", "rp-odds"], ["#rp-compare", "rp-series"], [".rh-run", "rp-view"]]) {
        await page.locator(open).click();
        await page.locator("#rp-back").waitFor();
        for (const wait of [100, 0, 260]) {
          await page.locator("#rp-back").click();
          await page.waitForTimeout(wait);
          await page.locator("#rp-return").click();
          await page.waitForTimeout(wait);
        }
        const settled = () => page.waitForFunction(() => !document.querySelector("[data-leaving], [data-ink], .rp-rim, .rp-fly > *"), null, { timeout: 5000 });
        const shown = () => page.evaluate(() => [...document.querySelectorAll("#rp-start, #rp-view, #rp-series, #rp-odds")].filter((x) => !x.hidden).map((x) => [x.id, x.inert, getComputedStyle(x).position === "fixed"]));
        await settled();
        assert.deepEqual(await shown(), [[pane, false, false]]);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
        await page.locator("#rp-back").click();
        await settled();
        assert.deepEqual(await shown(), [["rp-start", false, false]]);
        assert.deepEqual(await hand(), now);
      }
      assert.deepEqual(errors, []);
      await page.context().close();
    });

  await check("seed: fresh on entry and edit, manual input reaches the replay unchanged", async () => {
    const page = await open();
    const seed = page.locator(".rh-seed");
    await page.addInitScript(() => { Math.random = () => Number(sessionStorage.getItem("testRandom")); });
    for (const random of [0.25, 0.75]) {
      await page.evaluate((v) => sessionStorage.setItem("testRandom", String(v)), random);
      await visit(page, "/replay.html");
      assert.equal(Number(await seed.inputValue()), 1 + Math.floor(random * 2147483647));
    }
    await seed.fill("42");
    const pending = page.waitForRequest("**/api/complete/replay");
    await run(page);
    assert.equal((await pending).postDataJSON().seed, 42);
    await page.locator("#rp-back").click();
    assert.notEqual(await seed.inputValue(), "42");
    await page.context().close();
  });

  for (const [w, lang, label] of [[1280, "zh-Hant", "不限制（色情）"], [390, "en", "No limit (Sensitive)"]])
    await check(`no limit ${w}px (${lang}): keeps the rating picked before it, sends it, still fits`, async () => {
      const page = await open({ width: w, height: 800, mobile: w < 500, lang });
      const picked = lang === "en" ? "sensitive" : "explicit";
      const choose = (v) => page.evaluate((x) => document.querySelector(`.rh-opts input[value="${x}"]`).click(), v);
      await choose(picked);
      await choose("free");
      const s = await page.evaluate(() => ({
        small: document.querySelector(".rh-set small").textContent,
        summary: document.querySelector(".rh-summary").textContent,
        extra: document.documentElement.scrollWidth - innerWidth,
        cut: [...document.querySelectorAll(".rh-set, .rh-run, .rh-run *")].filter((x) => x.getClientRects().length && (x.scrollWidth > x.clientWidth + 1 && x.clientWidth || x.getBoundingClientRect().right > innerWidth + 1)).map((x) => x.className || x.tagName),
      }));
      assert.equal(s.small, label);
      assert(s.summary.startsWith(label), s.summary);
      assert.deepEqual([s.extra, s.cut], [0, []]);
      const pending = page.waitForRequest("**/api/complete/replay");
      await page.locator(".rh-run").click();
      const body = (await pending).postDataJSON();
      assert.deepEqual([body.rating, body.pickedRating], ["free", picked]);
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/nolimit-${w}.png` });
      await page.context().close();
    });

  await check("series: each version keeps its own history; scores, looking back and clearing", async () => {
    const page = await open();
    await compare(page);
    const one = series.rounds[0];
    const n = series.far;
    const two = series.rounds[n - 1];
    const isRound = (s, n, r) => {
      assert.equal(s.tick, String(n));
      assert.match(s.seed, new RegExp(`\\b${r.seed}$`));
      assert.deepEqual([s.v72, s.v73], [tagsOf(r.v72), tagsOf(r.v73)]);
    };
    isRound(await shownRound(page), 1, one);
    await page.locator(".rs-summary").first().click();
    assert.equal(await page.locator(".rs-none").isVisible(), true, "round 1 has no penalties");
    await page.keyboard.press("Escape");

    await drawTo(page, n);
    const s = await shownRound(page);
    isRound(s, n, two);
    const lone = (a, b) => a.filter((t) => !b.includes(t)).length;
    assert.equal(s.only, lone(s.v72, s.v73) + lone(s.v73, s.v72), "cards in one hand only are marked");
    // 扣最多的排最前面；算式紙跟著點的那一筆。
    const changes = [...two.v73.changes].sort((a, b) => b.before - b.after - (a.before - a.after));
    const sum = (c) => [c.before, -c.penalty, c.after].map(score);
    assert.deepEqual(s.rows, changes.map((c) => `${score(c.before)} → ${score(c.after)}`));
    assert.deepEqual(s.slip, sum(changes[0]));
    await page.locator(".rs-summary").first().click();
    await page.locator(".rs-row").last().click();
    assert.deepEqual((await shownRound(page)).slip, sum(changes.at(-1)));
    // 鍵盤按另一張：以前座標是 0,0，被當成點在視窗外面，整個關掉。
    await page.locator(".rs-row").first().press("Enter");
    assert.equal(await page.locator("dialog[open]").count(), 1, "choosing a row with the keyboard keeps the sheet open");
    assert.deepEqual((await shownRound(page)).slip, sum(changes[0]));
    await page.keyboard.press("Escape");

    // 算式說的那一輪，就是「最像哪一輪」那張圖跳到的那一輪，牌也對得上。
    await page.locator(".rs-summary").last().click();
    const near = n - changes[0].ago;
    assert.match(await page.locator(".rs-now").textContent(), new RegExp(`第 ${near} 輪`));
    const lines = await page.locator(".rs-batch p").allTextContents();
    for (const [i, side] of ["v72", "v73"].entries()) {
      const same = two[side].like[changes[0].ago - 1];
      assert.ok(same.length ? lines[i].includes(`${same.length} 張相同`) : lines[i].includes("沒有相同"), lines[i]);
    }
    assert.equal(await page.locator('.rs-plot rect[data-side="v73"]').count(), n - 1, "one bar per earlier round");
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/series-like.png` });
    await page.locator(".rs-slider").press("End");
    assert.equal(await page.locator(".rs-batch p").count(), 0, "rounds that were not drawn list nothing");
    await page.keyboard.press("Escape");

    await page.locator(".rs-tick").first().click();
    isRound(await shownRound(page), 1, one);
    await page.locator(".rs-step").last().click();
    isRound(await shownRound(page), 2, series.rounds[1]);
    await page.locator(".rs-tick").last().click(); // 停在最新一輪，後面抽到的才會跟上

    await page.locator(".rs-bar .rs-btn").nth(1).click(); // 連抽到 12 輪
    await drawn(page, 12);
    assert.equal((await shownRound(page)).tick, "12", "the newest round is on screen");
    assert.equal(asked.length, 12);
    asked.forEach((q, i) => {
      const past = (side) => Array.from({ length: i }, (_, k) => tagsOf(served(i - 1 - k)[side]));
      assert.deepEqual([q.tags, q.seed], [PICKS, series.seed + i], `round ${i + 1} cards and seed`);
      assert.deepEqual(q.history72, past("v72"), `round ${i + 1} V7.2 history, newest first`);
      assert.deepEqual(q.history73, past("v73"), `round ${i + 1} V7.3 history, newest first`);
    });

    await page.locator(".rs-bar .rs-btn").last().click(); // 清空
    await drawn(page, 0);
    assert.equal(await page.locator(".rs-view").isHidden(), true);
    await drawNext(page);
    await drawn(page, 1);
    const again = asked.at(-1);
    assert.deepEqual([again.seed, again.history72, again.history73], [series.seed, [], []], "clearing forgets both histories");
    await page.context().close();
  });

  await check("series: back to the hand, return to the same round, then a single hand", async () => {
    turn = 0;
    const page = await open();
    await compare(page);
    await drawNext(page);
    await drawn(page, 2);
    await page.locator(".rs-tick").first().click();
    await page.locator("#rp-back").click();
    const nextSeed = await page.locator(".rh-seed").inputValue();
    assert.notEqual(nextSeed, String(series.seed));
    assert.deepEqual([await page.locator(".rh").isVisible(), await page.locator(".rs").isVisible()], [true, false]);
    await page.locator("#rp-return").click();
    assert.equal(await page.locator(".rs").isVisible(), true);
    assert.equal((await shownRound(page)).tick, "1", "still on the round being looked at");
    assert.equal(asked.length, 2, "coming back draws nothing");
    await page.locator("#rp-back").click();
    assert.notEqual(await page.locator(".rh-seed").inputValue(), nextSeed);
    await run(page);
    assert.equal(await page.locator(".rs").isVisible(), false, "the single hand replaces the series");
    await page.context().close();
  });

  for (const [w, h, mobile, lang] of [[390, 844, true, "zh-Hant"], [390, 844, true, "en"], [1280, 800, false, "en"]])
    await check(`series ${w}px (${lang}): fits the screen${lang === "en" ? ", no Chinese" : ""}`, async () => {
      const page = await open({ width: w, height: h, mobile, lang });
      await compare(page);
      await drawTo(page, series.far);
      if (process.env.SHOT) {
        const shot = (name) => page.screenshot({ path: `${process.env.SHOT}/series-${w}-${lang}-${name}.png` });
        await shot("hands");
        for (const [i, name] of ["scores", "like"].entries()) {
          await page.locator(".rs-summary").nth(i).click();
          await shot(name);
          await page.keyboard.press("Escape");
        }
      }
      const s = await page.evaluate((width) => {
        const all = [...document.querySelectorAll(".rs, .rs *")];
        const out = all.filter((x) => {
          if (x.closest(".rs-rail > *")) return false; // 每一輪那條本來就能橫捲
          const b = x.getBoundingClientRect();
          return b.width && (b.left < -1 || b.right > width + 1);
        });
        const words = all.flatMap((x) => [x.getAttribute("aria-label"), x.title, x.getAttribute("aria-valuetext"), x.children.length ? "" : x.textContent]);
        return { extra: document.documentElement.scrollWidth - width, out: out.map((x) => x.getAttribute("class") || x.tagName), chinese: words.filter((x) => typeof x === "string" && /[㐀-鿿]/.test(x)), rows: document.querySelectorAll(".rs-row").length };
      }, w);
      assert.deepEqual([s.extra, s.out], [0, []]);
      assert.equal(s.rows, series.rounds[series.far - 1].v73.changes.length);
      if (lang === "en") assert.deepEqual(s.chinese, []);
      await page.context().close();
    });
  /* ---------- 查機率 ---------- */

  async function odds(page, picks = PICKS) {
    oddsAsked = [];
    oddsClosed = false;
    await page.locator(".rh-tools .rh-btn").last().click();
    for (const tag of picks) {
      await page.locator(".rh-search").fill(tag);
      await page.locator(`.rh-card[title$="${tag}"], .rh-card[title$="（${tag}）"]`).first().click();
    }
    await page.locator("#rp-odds-run").click();
  }
  const settled = (page) => page.waitForFunction(() => document.querySelector(".ro")?.getAttribute("aria-busy") === "false");
  const want = async (page, tag) => {
    await page.locator(".ro-listbox .ro-input").fill(tag);
    await page.locator(`.ro-row[title$="${tag}"], .ro-row[title$="（${tag}）"]`).first().click();
    await page.locator(".ro-listbox .ro-input").fill("");
  };
  const texts = (page, sel) => page.locator(sel).allTextContents();
  oddsMode = "";

  await check("odds: percentages, several cards at once, which card brings it", async () => {
    const page = await open({ width: 1440, height: 900 });
    await odds(page);
    await settled(page);
    assert.deepEqual(oddsAsked.map((q) => q.runs), [[{ tags: PICKS, chains: 200, from: 0, avoid: true }], [{ tags: PICKS, rounds: 20, chains: 40, from: 0, avoid: true }], PICKS.map((t) => ({ tags: PICKS.filter((x) => x !== t), chains: 100, avoid: true }))]);
    assert.ok(oddsAsked[0].exclude.length > 100 && oddsAsked[0].rating === "general");
    assert.equal(await page.locator(".ro-pickname").count(), 1, "one card is shown before anything is picked");
    await want(page, "red eyes");
    assert.deepEqual(await texts(page, ".ro-pickname b"), ["60%"], "the first pick replaces the automatic one");
    assert.equal(await page.locator(".ro-big").textContent(), "60%");
    assert.match(await page.locator(".ro-of").textContent(), /200 手裡有 120 手/);
    assert.equal(await page.locator('.ro-tiles i[data-s="hit"]').count(), 120);
    assert.match(await page.locator(".ro-box:not(.ro-after, .ro-diff) .ro-verdict").textContent(), /主要是「.*雨.*」/);
    assert.deepEqual((await texts(page, ".ro-why li b")).slice(0, 2), ["60%", "10%"]);
    assert.match((await texts(page, ".ro-gap"))[1], /少 50%/);
    await want(page, "dress");
    await page.locator(".ro-pickname").last().click();
    assert.deepEqual([await page.locator(".ro-big").textContent(), await page.locator('.ro-tiles i[data-s="hit"]').count()], ["30%", 60], "both in the same hand");
    // 沒抽到的牌也查得到；模型沒學過的說清楚；手牌裡的不能查。
    await want(page, "smile");
    assert.equal(await page.locator(".ro-big").textContent(), "0%");
    assert.match(await page.locator(".ro-hero .ro-herotext .ro-small").textContent(), /200 手都沒有抽到/);
    await want(page, "blue eyes");
    assert.match(await page.locator(".ro-hero .ro-herotext .ro-small").textContent(), /沒學過/);
    await page.locator(".ro-listbox .ro-input").fill("rain");
    assert.equal(await page.locator('.ro-row[title*="（rain）"]').getAttribute("aria-disabled"), "true");
    await page.locator(".ro-listbox .ro-input").fill("");
    // 拿掉哪張都一樣：不說是誰帶來的；本來就抽不到的，說抽不到。
    await want(page, "smile");
    if ((await page.locator(".ro-big").textContent()) !== "0%") await want(page, "smile");
    assert.match(await page.locator(".ro-box:not(.ro-after, .ro-diff) .ro-verdict").textContent(), /抽不到它/);
    await want(page, "long hair");
    assert.match(await page.locator(".ro-box:not(.ro-after, .ro-diff) .ro-verdict").textContent(), /拿掉哪一張都差不多/);
    // 再抽 200 手：接著沒用過的種子，數字合在一起，手牌比較不重抽。
    await page.locator(".ro-bar .ro-main").click();
    await settled(page);
    assert.deepEqual(oddsAsked.slice(3).map((q) => q.runs), [[{ tags: PICKS, chains: 200, from: 200, avoid: true }]]);
    assert.match(await page.locator(".ro-status").textContent(), /400/);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/odds.png`, fullPage: true });
    await page.context().close();
  });

  await check("odds: the next draws, then off against on", async () => {
    const page = await open({ width: 1440, height: 900 });
    await odds(page);
    await settled(page);
    await want(page, "red eyes");
    assert.match(await page.locator(".ro-after h3").textContent(), /接下來 20 次/);
    const facts = () => texts(page, ".ro-fact b");
    const readout = () => page.locator(".ro-readout").evaluate((n) => [...n.children].slice(1).map((x) => x.textContent));
    // 改成 10 次：重抽一批，只抽使用者現在設定的那一邊。
    await page.locator(".ro-rounds").fill("10");
    await page.locator(".ro-afterbar .ro-main").click();
    await settled(page);
    assert.deepEqual(oddsAsked.at(-1).runs, [{ tags: PICKS, rounds: 10, chains: 40, from: 0, avoid: true }]);
    assert.match(await page.locator(".ro-after h3").textContent(), /接下來 10 次/);
    // 假資料：第 1 次 60%，之後每次 20%。10 次平均 0.6 + 9 × 0.2。
    assert.deepEqual(await facts(), ["100%", "2.4 次", "1 次"]);
    assert.match(await page.locator(".ro-once small").textContent(), /40 串裡有 40 串/);
    assert.deepEqual(await readout(), ["100%", "單看這一次 20%"]);
    // 滑桿：累積的和單次的分開寫。前兩次裡至少一次是 70%（第 2 次多了每十串裡的一串）。
    await page.locator(".ro-slider").press("Home");
    assert.deepEqual(await readout(), ["60%", "單看這一次 60%"]);
    await page.locator(".ro-slider").press("ArrowRight");
    assert.deepEqual(await readout(), ["70%", "單看這一次 20%"]);
    assert.equal(await page.locator(".ro-bars rect").count(), 10);
    // 一半的串每次都有、另一半從來沒有；完全抽不到的寫「超過 10 次」。
    await want(page, "dress");
    assert.deepEqual((await facts()).slice(0, 2), ["50%", "5 次"]);
    await want(page, "smile");
    assert.deepEqual(await facts(), ["0%", "0 次", "超過 10 次"]);
    // 兩張同一手都要有。
    await page.locator(".ro-pickname").last().click();
    assert.equal((await facts())[0], "0%");
    await page.locator(".ro-pickname").first().click();
    assert.equal((await facts())[0], "100%");
    // 別的分頁關掉「避開重複」：那一邊還沒抽，不拿開的數字充數，也不自己重抽。
    const set = (v) => page.evaluate((v) => {
      localStorage.setItem("mochi.avoidRepeats", v);
      dispatchEvent(new StorageEvent("storage", { key: "mochi.avoidRepeats", newValue: v }));
    }, v);
    const asked = oddsAsked.length;
    await set("0");
    assert.equal(await page.locator(".ro-afterbody").isVisible(), false);
    await set("1");
    assert.equal(await page.locator(".ro-afterbody").isVisible(), true);
    assert.equal(oddsAsked.length, asked, "switching never draws again");
    // 開和關比：只補還沒抽的那一邊，同樣的串。
    await page.locator(".ro-diffgo").click();
    await settled(page);
    assert.deepEqual(oddsAsked.at(-1).runs, [{ tags: PICKS, rounds: 10, chains: 40, from: 0, avoid: false }]);
    await set("0");
    assert.equal((await facts())[1], "4.2 次");
    assert.equal(await page.locator(".ro-plot").getAttribute("data-side"), "off");
    await set("1");
    assert.equal(await page.locator(".ro-diffgo").isVisible(), false);
    // 開和關差在哪：關著 40 串裡 10 串有一手整套重複（360 手裡 10 手），開著沒有。
    assert.match(await page.locator(".ro-diff .ro-verdict").textContent(), /開著比較不會抽到同一套/);
    assert.deepEqual(await texts(page, ".ro-rate"), ["2.8%", "0%"]);
    assert.match(await page.locator('.ro-side[data-kind="off"]').textContent(), /360 手裡有 10 手/);
    const off = page.locator('.ro-side[data-kind="off"] .ro-closest');
    assert.match(await off.textContent(), /第 3 手.*第 8 手/);
    const lit = await off.locator(".ro-strip").evaluateAll((all) => all.map((x) => [...x.children].filter((n) => n.hasAttribute("data-same")).map((n) => n.title)));
    assert.deepEqual(lit[0], lit[1], "the same cards line up in both hands");
    assert.ok(lit[0].includes("set 3-0") && lit[0].length >= 10);
    assert.match(await off.locator("p").first().textContent(), new RegExp(`${lit[0].length} 張相同`));
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/odds-series.png`, fullPage: true });
    await page.locator(".ro-afterbar .ro-main").click(); // 同樣次數再抽一批：加在一起
    await settled(page);
    assert.deepEqual(oddsAsked.at(-1).runs.map((r) => [r.from, r.avoid]), [[40, true]]);
    assert.match(await page.locator(".ro-once small").textContent(), /80 串裡有 80 串/);
    // 回去選牌再回來，結果還在，不重抽。
    const sent = oddsAsked.length;
    await page.locator("#rp-back").click();
    await page.locator("#rp-return").click();
    assert.deepEqual([await page.locator(".ro-big").textContent(), oddsAsked.length], ["60%", sent]);
    await page.context().close();
  });

  for (const [mode, rounds, says, rates] of [["same", 10, /不套用「避開重複」/, []], ["same", 2, /多抽幾輪再看/, []], ["flip", 10, /開著反而/, ["0%", "2.8%"]], ["", 6, /差不多/, ["0%", "0%"]]])
    await check(`odds: on against off, ${mode || "normal"} draws, ${rounds} rounds`, async () => {
      const page = await open();
      await odds(page);
      await settled(page);
      assert.match(await page.locator(".ro-diff .ro-verdict").textContent(), /關著和開著都抽過/);
      oddsMode = mode;
      await page.locator(".ro-rounds").fill(String(rounds));
      await page.locator(".ro-diffgo").click();
      await settled(page);
      oddsMode = "";
      assert.match(await page.locator(".ro-diff .ro-verdict").textContent(), says);
      assert.deepEqual([await texts(page, ".ro-rate"), await page.locator(".ro-diffbody").isVisible()], [rates, rates.length > 0]);
      await page.context().close();
    });

  await check("odds: busy, stop, cut off, cards the model can't read", async () => {
    const page = await open();
    oddsMode = "busy";
    await odds(page);
    await settled(page);
    assert.equal(await page.locator(".ro-error").isVisible(), false, "a busy server is waited for");
    await page.locator("#rp-back").click();
    oddsMode = "hang";
    await odds(page);
    await page.waitForFunction(() => /200／200/.test(document.querySelector(".ro-status").textContent));
    await page.locator(".ro-bar .ro-btn").nth(1).click();
    await settled(page);
    assert.match(await page.locator(".ro-status").textContent(), /已抽 200 手/, "what was drawn is kept");
    for (let i = 0; i < 50 && !oddsClosed; i++) await page.waitForTimeout(50);
    assert.equal(oddsClosed, true, "the request is dropped, so the server stops too");
    oddsMode = "cut";
    await page.locator(".ro-bar .ro-main").click();
    await page.locator(".ro-error").waitFor();
    oddsMode = "";
    await page.locator(".ro-error .ro-btn").click();
    await settled(page);
    assert.equal(await page.locator(".ro-error").isVisible(), false);
    await page.locator("#rp-back").click();
    oddsMode = "input";
    await odds(page);
    await page.locator(".ro-error").waitFor();
    assert.match(await page.locator(".ro-error").textContent(), /模型無法用這組牌開始/);
    oddsMode = "";
    await page.context().close();
  });

  for (const [w, h, mobile, lang] of [[390, 844, true, "zh-Hant"], [360, 740, true, "en"], [820, 1180, true, "en"], [1280, 800, false, "en"]])
    await check(`odds ${w}px (${lang}): fits the screen${lang === "en" ? ", no Chinese" : ""}`, async () => {
      const page = await open({ width: w, height: h, mobile, lang });
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/odds-pick-${w}-${lang}.png` });
      await odds(page);
      await settled(page);
      await want(page, "red eyes");
      await page.locator(".ro-diffgo").click();
      await settled(page);
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/odds-${w}-${lang}.png`, fullPage: true });
      const s = await page.evaluate((width) => {
        const all = [...document.querySelectorAll(".ro, .ro *")];
        const out = all.filter((x) => {
          const b = x.getBoundingClientRect();
          return b.width && (b.left < -1 || b.right > width + 1);
        });
        const words = all.flatMap((x) => [x.getAttribute("aria-label"), x.title, x.placeholder, x.getAttribute("aria-valuetext"), x.children.length ? "" : x.textContent]);
        return { extra: document.documentElement.scrollWidth - width, out: out.map((x) => x.getAttribute("class") || x.tagName), chinese: words.filter((x) => typeof x === "string" && /[㐀-鿿]/.test(x)) };
      }, w);
      assert.deepEqual([s.extra, s.out], [0, []]);
      if (lang === "en") assert.deepEqual(s.chinese, []);
      await page.context().close();
    });

  // 從墨池的抽牌列按「補牌解析」過來（app.js 的 replayHandoff）：帶著牌和設定，不用再按就開始。
  const FROM = {
    tags: ["1girl", "beach", "@custom"], words: ["soft light"], seed: 77, rating: "sensitive", picked: "sensitive", heat: "flash", mode: "context",
    skip: ["hat"], heatSkip: ["bikini"], count: 8, order: "engine", left: 3,
    fill: { era: "edo", section: "clothing", style: "base", quality: "top", limit: 12, keepMutex: false, companions: true, eraMix: false, guard: true },
  };
  for (const [w, h, mobile, lang] of [[1280, 800, false, "zh-Hant"], [390, 844, true, "en"]])
    await check(`from the workbench ${w}px (${lang}): starts by itself with the pool and settings`, async () => {
      const page = await open({ width: w, height: h, mobile, lang });
      [handAsked, asked, oddsAsked] = [[], [], []];
      await page.evaluate((from) => localStorage.setItem("mochi.replay.from.v1", JSON.stringify(from)), FROM);
      await visit(page, "/replay.html?from=pool").catch(() => {}); // 牌庫一好就換到解析那塊，選牌區看不到了
      await page.waitForSelector("#rp-view:not([hidden])");
      assert.equal(handAsked.length, 1, "one run, not repeated");
      const [body] = handAsked;
      assert.deepEqual([body.tags, body.seed, body.rating, body.heat, body.mode], [["1girl", "beach", "soft light"], 77, "sensitive", "flash", "context"]);
      assert.deepEqual(body.fill, { ...FROM.fill, section: "all" }); // 單手只能拆全部花色
      assert.ok(body.exclude.includes("hat") && body.exclude.includes("bikini"));
      await view(page).locator(".suits", { hasText: lang === "en" ? "uses All" : "改用全部花色" }).waitFor({ timeout: 5000 }); // 英文是畫完才翻
      await page.locator("#rp-back").click();
      const strip = page.locator(".rh-from");
      const text = await strip.textContent();
      for (const part of lang === "en" ? ["Fill 8", "Clothing only", "Edo", "Top quality", "3 cards left out", "Engine first"] : ["補 8 張", "只補服裝", "江戶", "最高品質", "3 張不抽", "引擎先"]) assert.ok(text.includes(part), `${part} in ${text}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      // 連抽、查機率照原本的花色。
      await page.locator("#rp-odds-run").click();
      await settled(page);
      assert.deepEqual(oddsAsked[0].fill, FROM.fill);
      await page.locator("#rp-back").click();
      // 換尺度：帶過來那份「這個尺度不抽」就不算數，廢字簍照舊。
      if (mobile) await page.locator(".rh-set").click();
      await page.locator('.rh-seg input[value="tease"]').check({ force: true });
      if (mobile) await page.keyboard.press("Escape");
      await run(page);
      assert.deepEqual([handAsked[1].exclude.includes("hat"), handAsked[1].exclude.includes("bikini")], [true, false]);
      // 按 ×：回到這一頁自己的設定，重新整理也不會再帶進來。
      await page.locator("#rp-back").click();
      assert.equal(await page.locator(".rh-past").isVisible(), false, "nothing drawn yet, nothing to switch");
      await strip.locator(".rh-from-x").click();
      await strip.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => location.search), "");
      await run(page);
      assert.deepEqual([handAsked[2].fill, handAsked[2].exclude.includes("hat")], [undefined, false]);
      await page.context().close();
    });

  // 帶著最近抽過的牌：三種看法都從它開始算，隨時能切回「從頭開始」。
  const MEMORY = { avoid: ["dress", "smile"], scenes: [["dress", "smile"]], hands: [["dress", "smile"], ["long hair"]] };
  const NONE = { avoid: [], scenes: [], hands: [] };
  for (const [w, h, mobile, lang] of [[1280, 800, false, "zh-Hant"], [390, 844, true, "en"]])
    await check(`recent hands ${w}px (${lang}): every view starts from them, and can start fresh`, async () => {
      const page = await open({ width: w, height: h, mobile, lang });
      [handAsked, asked, oddsAsked] = [[], [], []];
      await page.evaluate((from) => localStorage.setItem("mochi.replay.from.v1", JSON.stringify(from)), { ...FROM, order: "ai", memory: MEMORY });
      await visit(page, "/replay.html?from=pool").catch(() => {});
      await page.waitForSelector("#rp-view:not([hidden])");
      assert.deepEqual([handAsked[0].memory, handAsked[0].count], [MEMORY, 8]);
      await page.locator("#rp-back").click();
      const strip = page.locator(".rh-past button");
      const on = (sel) => page.locator(`${sel} button`).evaluateAll((all) => all.map((b) => [b.textContent, b.getAttribute("aria-pressed")]));
      const says = lang === "en" ? ["From my last 2 hands", "Start fresh"] : ["照我最近抽的 2 手", "從頭開始"];
      assert.deepEqual(await on(".rh-past"), [[says[0], "true"], [says[1], "false"]]);
      // 查機率：200 手、接下來 20 次、逐張拿掉，每一種都帶著。
      await page.locator("#rp-odds-run").click();
      await settled(page);
      assert.equal(oddsAsked.length, 3);
      for (const q of oddsAsked) assert.deepEqual([q.memory, q.count], [MEMORY, 8]);
      assert.deepEqual(await on(".ro-past"), [[says[0], "true"], [says[1], "false"]]);
      await want(page, "red eyes");
      assert.doesNotMatch(await page.locator(".ro-herotext .ro-small").textContent(), /平均每|once every/, "a next-draw chance is not an average over many draws");
      await page.locator(".ro-pickname").first().waitFor();
      await page.locator(".ro-pick button").last().click();
      await want(page, "smile");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      // 在這一頁切成從頭開始：同一手、同種子重抽，挑好的牌還在；選牌頁那條也跟著。
      await page.locator(".ro-past button").nth(1).click();
      await page.waitForFunction(() => document.querySelector(".ro-past button:nth-child(2)")?.getAttribute("aria-pressed") === "true");
      await settled(page);
      assert.equal(oddsAsked.length, 6);
      for (const q of oddsAsked.slice(3)) assert.deepEqual([q.memory ?? NONE, q.count, q.seed], [NONE, 8, oddsAsked[0].seed]);
      assert.equal(await page.locator(".ro-pickname").count(), 1);
      assert.match(await page.locator(".ro-pickname").textContent(), lang === "en" ? /smile/i : /笑/);
      // 切換「避開重複」：從頭開始時不重抽；照最近抽的時，下一手本來就不同，要重抽。
      await page.locator("#rp-back").click();
      assert.deepEqual((await on(".rh-past")).map((x) => x[1]), ["false", "true"]);
      await strip.first().click();
      await page.locator("#rp-compare").click();
      await page.waitForSelector(".rs-tick, .rs-pend");
      for (let i = 0; i < 60 && !asked.length; i++) await page.waitForTimeout(50);
      assert.deepEqual([asked[0].memory, asked[0].count], [MEMORY, 8]);
      if (lang !== "en") assert.match(await page.locator(".rs-past").textContent(), /最近抽的 2 手/);
      await page.context().close();
    });

  await check("recent hands: engine first draws without Avoid repeats, and says so", async () => {
    const page = await open();
    oddsAsked = [];
    await page.evaluate((from) => localStorage.setItem("mochi.replay.from.v1", JSON.stringify(from)), { ...FROM, memory: { ...MEMORY, hands: [] } });
    await visit(page, "/replay.html?from=pool").catch(() => {});
    await page.waitForSelector("#rp-view:not([hidden])");
    await page.locator("#rp-back").click();
    await page.locator("#rp-odds-run").click();
    await settled(page);
    assert.ok(oddsAsked.length === 3 && oddsAsked.every((q) => q.runs.every((r) => r.avoid === false)));
    assert.match(await page.locator(".ro-afterbody > .ro-small").textContent(), /引擎先/);
    await page.context().close();
  });

  await check("from the workbench: a broken or missing hand opens the page as usual", async () => {
    const page = await open();
    for (const raw of [null, "{", "null", '{"tags":["1girl"]}']) {
      handAsked = [];
      await page.evaluate((v) => (v === null ? localStorage.removeItem("mochi.replay.from.v1") : localStorage.setItem("mochi.replay.from.v1", v)), raw);
      await visit(page, "/replay.html?from=pool");
      assert.deepEqual([await page.locator(".rh-chip").count(), await page.locator(".rh-from").isVisible(), handAsked.length], [3, false, 0], String(raw));
    }
    await page.context().close();
  });
} finally {
  await browser.close();
  server.close();
}
if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("all ok");
