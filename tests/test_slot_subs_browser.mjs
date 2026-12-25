// 長相、服裝、場景群組面板的「每一格的小分類和張數」，和勾了的群組「每張抽幾張」（2026-12-25）。
//   node scripts/test_slot_subs_browser.mjs
// SHOTS=資料夾：順便把電腦、手機、中英文的畫面拍下來。假伺服器，不連 ComfyUI、不寫 data/。
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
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
const front = existsSync(resolve(root, "web6/index.html")) ? "web6" : "web";
const GROUPS = [
  { id: "hats", name: "帽子組", section: "clothing", tags: ["witch hat", "beret", "baseball cap"] },
  { id: "tees", name: "拿著的", section: "pose", tags: ["holding book"] },
];
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webp": "image/webp", ".png": "image/png" };
const server = createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  if (p.startsWith("/api/")) {
    const data = {
      "/api/ping": { ok: true, comfy: false },
      "/api/usage": { counts: {}, mine: {}, last: {} },
      "/api/decks": { ok: true, decks: [] },
      "/api/card-groups": { ok: true, groups: GROUPS },
      "/api/loras": { items: [], categories: [] },
    }[p] || { ok: true, items: [] };
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify(data));
  }
  for (const dir of [front, "web"]) {
    const file = resolve(root, dir, "." + (p === "/" ? "/index.html" : p));
    if (!file.startsWith(resolve(root, dir) + sep) || !existsSync(file)) continue;
    try {
      const body = await readFile(file);
      res.setHeader("Content-Type", TYPES[extname(file)] || "application/octet-stream");
      return res.end(body);
    } catch {}
  }
  res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });

const saved = (page) => page.evaluate(async () => JSON.parse(localStorage.getItem((await import("./store.js")).SETTINGS_KEY)));
const row = (page, cell) => page.locator(`.slot-row[data-cell="${cell}"]`);
async function open({ lang = "zh-Hant", size = [1440, 900], motion = "reduce", counts = { feature: 5, clothing: 5, pose: 5, env: 6 }, section = 1 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: motion, hasTouch: size[0] < 600 });
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  await page.addInitScript((l) => localStorage.setItem("mochi.language.v1", l), lang);
  await page.goto(origin + "/");
  await page.waitForSelector("#more-rules-btn");
  await page.waitForSelector(".card", { state: "attached" });
  await page.evaluate(async (c) => {
    const { SETTINGS_KEY } = await import("./store.js");
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"), counts: c }));
  }, counts);
  await page.reload();
  await page.waitForSelector("#more-rules-btn");
  if ((await page.locator("#more-rules-btn").getAttribute("aria-expanded")) !== "true") await page.locator("#more-rules-btn").click();
  await page.locator(".count-cell .gp-pill").nth(section).click();
  await page.waitForSelector(".slot .slot-row");
  return { ctx, page };
}
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    console.log("PASS", name);
  } catch (err) {
    failures.push(name);
    console.log("FAIL", name, "\n ", String(err.message || err).split("\n").slice(0, 6).join("\n  "));
  }
}

const tests = [
  ["ticking sub-categories and a count saves them and shows on the closed row", async () => {
    const { ctx, page } = await open();
    const acc = row(page, "clothing:acc");
    assert.equal(await page.locator(".slot-row").count(), 10);
    assert.equal(await acc.locator(".slot-body").evaluate((n) => n.inert), true, "closed rows are out of the tab order");
    await acc.locator(".slot-head").click();
    await acc.locator('.hs-chip[data-sub="acc_neck"]').click();
    await acc.locator('.hs-chip[data-sub="acc_hand"]').click();
    await acc.locator(".hs-auto").click();
    await acc.getByRole("button", { name: "最多多一張" }).click();
    let s = await saved(page);
    assert.deepEqual(s.slotSubs, { "clothing:acc": ["acc_neck", "acc_hand"] });
    assert.deepEqual(s.slotCount, { "clothing:acc": [1, 2] });
    assert.match(await acc.locator(".slot-head").innerText(), /2 \/ 10[\s\S]*1～2 張/);
    // 有一格能抽好幾張才問怎麼挑；選了整池隨機要存下來
    await page.locator('.hs-spread .gp-seg-btn[data-v="pool"]').click();
    assert.deepEqual((await saved(page)).slotSpread, { clothing: "pool" });
    assert.equal(await page.locator('.count-cell .gp-pill[data-suit="wear"]').getAttribute("data-tuned"), "true");
    // 重新整理還在
    await page.reload();
    await page.waitForSelector("#more-rules-btn");
    s = await saved(page);
    assert.deepEqual(s.slotCount, { "clothing:acc": [1, 2] });
    await page.locator(".count-cell .gp-pill").nth(1).click();
    const again = row(page, "clothing:acc");
    await again.locator(".slot-head").click();
    // 全部改回去：設定整個拿掉，跟沒設過一樣
    await again.getByRole("button", { name: "改回整格" }).click();
    await again.locator(".hs-auto").click();
    s = await saved(page);
    assert.equal(s.slotSubs, undefined);
    assert.equal(s.slotCount, undefined);
    assert.deepEqual(page.errors, []);
    await ctx.close();
  }],
  ["a slot whose cards exclude each other stops at one, and zero turns it off", async () => {
    const { ctx, page } = await open();
    const top = row(page, "clothing:top");
    await top.locator(".slot-head").click();
    await top.locator(".hs-auto").click();
    assert.equal(await top.getByRole("button", { name: "最多多一張" }).isDisabled(), true);
    await top.getByRole("button", { name: "最多少一張" }).click();
    assert.deepEqual((await saved(page)).slotCount, { "clothing:top": [0, 0] });
    assert.equal(await top.locator(".hs-count-hint").innerText(), "這格不抽");
    assert.equal(await top.getAttribute("data-lit"), "false");
    await ctx.close();
  }],
  ["a ticked group takes a count, and its sub-categories join the ticked ones", async () => {
    const { ctx, page } = await open();
    const acc = row(page, "clothing:acc");
    await acc.locator(".slot-head").click();
    await acc.locator('.hs-chip[data-sub="acc_neck"]').click();
    const item = page.locator(".gp-item").first();
    assert.equal(await item.locator(".gp-count").isVisible(), false, "no count until the group is ticked");
    await item.locator(".gp-row").click();
    assert.equal(await item.locator(".gp-count").isVisible(), true);
    assert.deepEqual((await saved(page)).slotSubs["clothing:acc"].sort(), ["acc_head", "acc_neck"]);
    assert.equal(await acc.locator('.hs-chip[data-sub="acc_head"] .hs-src').isVisible(), true);
    await item.locator(".hs-auto").click();
    await item.getByRole("button", { name: "最少多一張" }).click();
    const s = await saved(page);
    assert.deepEqual(s.groupCount, { hats: [2, 2] });
    assert.deepEqual(s.groups.clothing.ids, ["hats"], "pressing the stepper leaves the group ticked");
    // 把群組的類取消勾：要說這格用不到群組的牌
    await acc.locator('.hs-chip[data-sub="acc_head"]').click();
    assert.match(await acc.locator(".hs-warn").innerText(), /這格不會用到群組的牌/);
    await ctx.close();
  }],
  ["counts that add up past the section total say so, and a section at 0 says so", async () => {
    const { ctx, page } = await open({ counts: { feature: 5, clothing: 0, pose: 0, env: 4 }, section: 3 });
    for (const cell of ["env:props", "env:effect"]) {
      const r = row(page, cell);
      await r.locator(".slot-head").click();
      await r.locator(".hs-auto").click();
      for (let i = 0; i < 2; i += 1) await r.getByRole("button", { name: "最少多一張" }).click();
    }
    assert.match(await page.locator(".slot-total").innerText(), /至少 6 張，比場景每張抽 4 個多/);
    await page.keyboard.press("Escape");
    await page.locator(".slot").waitFor({ state: "detached" });
    await page.locator(".count-cell .gp-pill").nth(1).click();
    assert.match(await page.locator(".slot-total").innerText(), /服裝設 0/);
    await ctx.close();
  }],
  ["the pose panel keeps its own content-level box and its groups take a count", async () => {
    const { ctx, page } = await open();
    await page.keyboard.press("Escape");
    await page.locator(".slot").waitFor({ state: "detached" });
    await page.locator(".count-cell .gp-pill").nth(2).click();
    await page.waitForSelector('.hs-row[data-cell="tease"]');
    assert.equal(await page.locator(".slot-row").count(), 0);
    const item = page.locator(".gp-item").first();
    await item.locator(".gp-row").click();
    await item.locator(".hs-auto").click();
    assert.deepEqual((await saved(page)).groupCount, { tees: [1, 1] });
    await ctx.close();
  }],
  ...[["zh-Hant", [1440, 900]], ["en", [1280, 800]], ["zh-Hant", [390, 844]], ["en", [390, 844]]].map(([lang, size]) => [
    `nothing overflows or stays untranslated: ${lang} ${size[0]}`,
    async () => {
      for (const section of [0, 1, 3]) {
        const { ctx, page } = await open({ lang, size, section });
        for (const i of [1, 5]) await page.locator(".slot-head").nth(i).click();
        await page.locator(".slot-row").nth(5).locator(".hs-auto").click();
        if (section === 1) {
          await page.locator(".gp-item .gp-row").first().click();
          assert.match(await page.locator(".gp-sum-note").innerText(), lang === "en" ? /the other 4 draw/ : /其他 4 個照常抽/);
        }
        await page.waitForTimeout(120);
        const bad = await page.evaluate((en) => {
          const box = document.querySelector(".slot"), edge = box.getBoundingClientRect().right + 1, out = [];
          for (const n of box.querySelectorAll("button, span, p")) if (n.getClientRects().length && n.getBoundingClientRect().right > edge) out.push("wide: " + n.className);
          if (en) for (const n of [...box.querySelectorAll("*"), ...document.querySelectorAll(".gp-count *, .skel-guide")]) for (const c of n.childNodes) if (c.nodeType === 3 && /[\u4e00-\u9fff]/.test(c.textContent)) out.push("untranslated: " + c.textContent);
          return out;
        }, lang === "en");
        assert.deepEqual([...new Set(bad)], []);
        assert.deepEqual(page.errors, []);
        if (process.env.SHOTS) {
          await page.screenshot({ path: `${process.env.SHOTS}/slot-${section}-${lang}-${size[0]}.png` });
          await page.locator(".slot").scrollIntoViewIfNeeded();
          await page.locator(".slot").screenshot({ path: `${process.env.SHOTS}/box-${section}-${lang}-${size[0]}.png` });
        }
        await ctx.close();
      }
    },
  ]),
];
// 各開各的頁，兩個兩個一起跑
const queue = [...tests];
await Promise.all([0, 1].map(async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await test(...next);
}));
await browser.close();
server.close();
if (failures.length) {
  console.error(failures.length + " failed");
  process.exitCode = 1;
}
