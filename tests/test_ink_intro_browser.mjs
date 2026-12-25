// 墨池開場（web6/ink-intro.js）什麼時候播、什麼時候不播。
//   node scripts/test_ink_intro_browser.mjs
// 用自己的小伺服器送 web6（網頁帶 mochi_boot_<埠> cookie，跟 server.py 一樣），API 一律 404。
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { homedir } from "node:os";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
function loadPlaywright() {
  for (const name of [process.env.PLAYWRIGHT_MODULE, "playwright", resolve(homedir(), ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright")].filter(Boolean)) {
    try { return require(name); } catch {}
  }
  throw new Error("Install Playwright or set PLAYWRIGHT_MODULE");
}
const { chromium } = loadPlaywright();
const root = resolve(import.meta.dirname, "..");
const web = existsSync(resolve(root, "web6", "index.html")) ? resolve(root, "web6") : resolve(root, "web");
const shared = resolve(root, "web");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp" };
let boot = "aaaaaaaaaaaa";

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (path.startsWith("/api/")) return res.writeHead(404, { "content-type": "application/json" }), res.end("{}");
  const rel = path === "/" ? "index.html" : path.slice(1);
  for (const base of [web, shared]) {
    const file = resolve(base, rel);
    if (!file.startsWith(base + sep) || !existsSync(file)) continue;
    try {
      const body = await readFile(file);
      const head = { "content-type": types[extname(file)] || "application/octet-stream", "cache-control": "no-store" };
      if (extname(file) === ".html") head["set-cookie"] = `mochi_boot_${port}=${boot}; Path=/; SameSite=Lax`;
      res.writeHead(200, head);
      return res.end(body);
    } catch {}
  }
  res.writeHead(404);
  res.end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const origin = `http://127.0.0.1:${port}`;

const browser = await chromium.launch({ headless: true });
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log("ok  ", name);
  } catch (e) {
    failed++;
    console.log("FAIL", name, "\n     ", e.message.split("\n").filter(Boolean).slice(0, 5).join(" | "), "\n     ", (e.stack || "").split("\n").find((l) => l.includes("test_ink_intro")) || "");
  }
}
async function fresh({ reduced = false, flag = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: reduced ? "reduce" : "no-preference", locale: "zh-TW" });
  if (flag) await ctx.addInitScript(() => { try { localStorage.setItem("mochi.intro.test", "1"); } catch {} });
  // 開場有沒有出現過（收尾只演 1 秒，網頁慢的時候等不到它還在）
  await ctx.addInitScript(() => {
    new MutationObserver(() => { if (document.querySelector("canvas.ink-intro")) globalThis.__sawIntro = true; }).observe(document, { childList: true, subtree: true });
  });
  return ctx;
}
const hasCanvas = (p) => p.evaluate(() => !!document.querySelector("canvas.ink-intro"));
const sawIntro = (p) => p.evaluate(() => !!globalThis.__sawIntro || !!document.querySelector("canvas.ink-intro"));
// 等開場收掉，而且要是「略過」淡掉的（只有略過會把畫布調成透明；自己演完是直接拿掉）。
// 不看花了多久：GitHub 的機器慢，首頁載入會把畫面卡住兩秒以上（2026-12-25）。
// 畫布一出現就回來，不等網頁載完：慢的機器上，載完時開場可能已經自己演完了。
const openIntro = async (p) => {
  await p.goto(origin + "/", { waitUntil: "commit" });
  await p.waitForFunction(() => (globalThis.__canvas = document.querySelector("canvas.ink-intro")), null, { timeout: 15000 });
};
const skipped = async (p) => {
  await p.waitForFunction(() => !document.querySelector("canvas.ink-intro"), null, { timeout: 15000 });
  assert.equal(await p.evaluate(() => globalThis.__canvas?.style.opacity), "0");
};
const covered = (p) => p.evaluate(() => document.documentElement.dataset.intro ?? null);

try {
  await check("第一次打開：播（一開頁就蓋住，不會先看到網頁）", async () => {
    const ctx = await fresh();
    const p = await ctx.newPage();
    await p.goto(origin + "/", { waitUntil: "domcontentloaded" });
    assert.equal(await hasCanvas(p), true);
    assert.equal(await p.evaluate(() => localStorage.getItem("mochi.intro.boot.v1")), boot);
    // 播完自己拿掉
    await p.waitForFunction(() => !document.querySelector("canvas.ink-intro"), null, { timeout: 15000 });
    assert.equal(await covered(p), null);
    // 重新整理：同一次啟動不再播
    await p.reload({ waitUntil: "domcontentloaded" });
    assert.equal(await sawIntro(p), false);
    // 換房間也不播
    await p.goto(origin + "/book.html", { waitUntil: "domcontentloaded" });
    assert.equal(await sawIntro(p), false);
    // bat 重開（啟動編號換了）：再播一次
    boot = "bbbbbbbbbbbb";
    await p.goto(origin + "/fuse.html", { waitUntil: "domcontentloaded" });
    assert.equal(await hasCanvas(p), true);
    await ctx.close();
  });

  await check("按任意鍵略過：淡掉、拿掉", async () => {
    boot = "cccccccccccc";
    const ctx = await fresh();
    const p = await ctx.newPage();
    await openIntro(p);
    await p.keyboard.press("Escape");
    await skipped(p);
    assert.equal(await covered(p), null);
    await ctx.close();
  });

  await check("略過用的那一鍵不傳到底下的頁面（按 G 略過不會生圖），演完之後按鍵照常", async () => {
    boot = "cccccccccccd";
    const ctx = await fresh();
    const p = await ctx.newPage();
    await openIntro(p);
    await p.evaluate(() => { globalThis.__keys = []; document.addEventListener("keydown", (e) => __keys.push(e.key)); });
    await p.keyboard.press("g");
    await skipped(p);
    assert.deepEqual(await p.evaluate(() => __keys), []);
    await p.keyboard.press("ArrowDown");
    assert.deepEqual(await p.evaluate(() => __keys), ["ArrowDown"]);
    await ctx.close();
  });

  await check("減少動態：不播", async () => {
    boot = "dddddddddddd";
    const ctx = await fresh({ reduced: true });
    const p = await ctx.newPage();
    await p.goto(origin + "/", { waitUntil: "domcontentloaded" });
    assert.equal(await hasCanvas(p), false);
    assert.equal(await covered(p), null);
    await ctx.close();
  });

  await check("自動化的瀏覽器（其他測試）預設不播", async () => {
    boot = "eeeeeeeeeeee";
    const ctx = await fresh({ flag: false });
    const p = await ctx.newPage();
    await p.goto(origin + "/", { waitUntil: "domcontentloaded" });
    assert.equal(await hasCanvas(p), false);
    await ctx.close();
  });

  await check("桌面版接著演 ?intro=reveal：只演墨退開（約 1 秒），網址拿掉參數", async () => {
    const ctx = await fresh();
    await ctx.addInitScript(() => { globalThis.__MOCHI_DESKTOP = "1.12.0"; });
    const p = await ctx.newPage();
    await p.goto(origin + "/?intro=reveal", { waitUntil: "domcontentloaded" });
    assert.equal(await sawIntro(p), true, await p.evaluate(() => `MochiInk=${typeof globalThis.MochiInk} url=${location.href}`));
    assert.equal(new URL(p.url()).search, "");
    const t0 = Date.now();
    await p.waitForFunction(() => !document.querySelector("canvas.ink-intro"), null, { timeout: 6000 });
    assert.ok(Date.now() - t0 < 4000, `took ${Date.now() - t0}ms`);
    // 桌面版的網頁不照啟動編號另外播
    boot = "ffffffffffff";
    await p.reload({ waitUntil: "domcontentloaded" });
    assert.equal(await hasCanvas(p), false);
    await ctx.close();
  });
} finally {
  await browser.close();
  server.close();
}
if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nok");
