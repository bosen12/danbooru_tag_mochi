// 第五輪檢查（2026-11-20，GPT 6.2 Astra 找、Claude 修）A 組：
//   1. 一個墨池分頁還原了原圖、關掉它，接手的分頁不能拿舊的 Hires 工作編號把 Hires 圖寫回去
//   5. 照這張再印：同名、不同資料夾的底模要看得出不一樣、能換
//   6. 卡冊帶成品回已有牌的合成池：成品的份量要帶上（不是回到 1.0）
//  12. 手機詳情的「⋯」選單開著按 Esc：只收選單、焦點回「⋯」，詳情還在
//  13. 手機英文版的種子框不裁字
//  15. 疊印台印製中：狀態字不是每一步都重播淡入
//   K. 正在畫的那張可以「跳過」：只停這一張，後面的照印（2026-12-27）
//   L. 成品看得出哪些牌是 AI 補的：排在前面、上面一條水線；重新整理還在（2026-12-27）
//   J. 畫面不閃：成品顯影前後、預覽換張、換房間的托盤（2026-12-26）
// （3. 交接便條只給寫的那個分頁：在 test_prerender_handoff.mjs）
//
//   node scripts/test_astra5_a_browser.mjs
//   NOART=1 node scripts/test_astra5_a_browser.mjs         # 沒有卡面包的電腦（CI 就是這樣）
//   BASELINE=HEAD node scripts/test_astra5_a_browser.mjs   # 拿舊版 app.js、store.js、fuse.js、foot-more.js、styles.css 對照（應該紅）
//
// 假伺服器：/api/gen 是自己的假 SSE，不連 ComfyUI；不寫 data/。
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
const front = existsSync(resolve(root, "web6/index.html")) ? "web6" : "web";
const baseline = {};
if (process.env.BASELINE) {
  for (const f of ["app.js", "store.js", "fuse.js", "foot-more.js", "styles.css", "fuse.css", "motion.js", "album.js", "album-save.js", "book.js", "book-groups.js"]) baseline[f] = execFileSync("git", ["show", `${process.env.BASELINE}:${front}/${f}`], { cwd: root, maxBuffer: 2 ** 25 });
}

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const work = (i, extra = {}) => ({ id: "work" + i, name: "Work " + i, rating: "general", positive: "red hair, standing, kimono", pinned: ["red hair"], createdAt: new Date(1700000000000 + i * 1000).toISOString(), image: { file: "fixture.png" }, width: 832, height: 1216, seed: i, ...extra });
const state = { works: [work(1)], calls: [], controllers: {} };

const server = createServer(async (req, res) => {
  try {
    const p = new URL(req.url, "http://localhost").pathname;
    if (p.startsWith("/api/")) {
      let body = "";
      for await (const part of req) body += part;
      state.calls.push({ p, method: req.method, body: body ? JSON.parse(body) : null });
      const custom = state.controllers[p];
      if (custom && (await custom(req, res, body))) return;
      if (p === "/api/gen" && req.method === "POST") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "X-Gen-Job": "fixture" });
        res.write('event: progress\ndata: {"value":1,"max":2}\n\n');
        setTimeout(() => res.end("event: done\ndata: " + JSON.stringify({ image: "data:image/png;base64," + PNG, seed: 1, width: 832, height: 1216 }) + "\n\n"), 150);
        return;
      }
      if (p === "/api/image" || p.startsWith("/api/recipes/files/")) {
        res.setHeader("Content-Type", "image/png");
        return res.end(Buffer.from(PNG, "base64"));
      }
      const data = {
        "/api/ping": { ok: true, comfy: true },
        "/api/gen/active": { ok: true, jobs: [] },
        "/api/recipes": { ok: true, items: state.works },
        "/api/usage": { counts: {}, mine: {}, last: {} },
        "/api/decks": { ok: true, decks: [] },
        "/api/lora-push": { version: 0 },
        "/api/discord/config": { ok: true, configured: false, enabled: false, mode: "webhook" },
        "/api/card-groups": { ok: true, groups: [] },
        "/api/face/status": { ready: true },
        "/api/loras": { items: [], categories: [] },
        "/api/sampling": { ok: true, base: { steps: 28, cfg: 5, sampler_name: "euler", scheduler: "normal" }, hires: { fast: {}, deep: {} } },
        "/api/genlog": { ok: true, items: [] },
      }[p] || { ok: true, items: [] };
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify(data));
    }
    const name = decodeURIComponent(p.slice(1)) || "index.html";
    if (baseline[name]) return res.writeHead(200, { "Content-Type": name.endsWith(".css") ? "text/css" : "text/javascript" }), res.end(baseline[name]);
    if (process.env.NOART && /\.webp$/.test(name)) return res.writeHead(404).end(); // 模擬沒下載卡面包（CI）
    let file = resolve(root, front, name);
    if (!existsSync(file)) file = resolve(root, "web", name);
    if (!file.startsWith(root + sep) || !existsSync(file)) return res.writeHead(404).end();
    res.setHeader("Content-Type", { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" }[extname(file)] || "application/octet-stream");
    res.end(await readFile(file));
  } catch {
    res.writeHead(500).end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
// 關掉瀏覽器的預開頁：墨池會在背後預開相鄰房間，兩個分頁、來回換頁時會互相干擾測試（預開的行為另外在 test_prerender_handoff.mjs 測）。
const browser = await chromium.launch({ headless: true, args: ["--disable-features=Prerender2,SpeculationRulesPrefetchProxy"], ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
let failed = 0;
const ok = (name, cond, detail = "") => {
  console.log(`${cond ? "ok  " : "FAIL"} ${name}${cond || !detail ? "" : "\n     " + String(detail).slice(0, 500)}`);
  if (!cond) failed++;
};
const errors = [];
async function context({ width = 1440, height = 900, lang = "zh-Hant", init } = {}) {
  const phone = width < 500;
  const c = await browser.newContext({ colorScheme: "dark",  viewport: { width, height }, hasTouch: phone, isMobile: phone, serviceWorkers: "block" });
  await c.route(/\/api\/interrupt(?:\?|$)/, (r) => r.abort());
  await c.addInitScript((lang) => {
    if (location.protocol !== "http:") return; // about:blank 讀不了 localStorage
    if (!localStorage.getItem("mochi.language.v1")) localStorage.setItem("mochi.language.v1", lang);
    localStorage.setItem("mochi.tour.declined.v1", "99");
  }, lang);
  if (init) await c.addInitScript(init);
  c.on("page", (p) => {
    p.setDefaultTimeout(20000); // 詞庫 850KB 讀進來要一點時間，忙的時候 8 秒不夠
    p.on("pageerror", (e) => errors.push(e.message));
  });
  return c;
}
// 本機的連接埠一陣一陣被系統擋（WinNAT，ERR_NETWORK_ACCESS_DENIED），不是程式壞了：換頁被擋就等一下再試。
async function go(page, url) {
  for (let i = 0; ; i++) {
    try {
      return await page.goto(url);
    } catch (e) {
      if (i >= 4 || !/ERR_NETWORK_ACCESS_DENIED|ERR_CONNECTION_REFUSED/.test(String(e))) throw e;
      await sleep(1500);
    }
  }
}
// ONLY=6 只跑名字以 6 開頭的那一步。
const step = async (name, fn) => {
  if (process.env.ONLY && !name.startsWith(process.env.ONLY)) return;
  try {
    await fn();
  } catch (e) {
    ok(name, false, String(e).split("\n")[0]);
  }
};

try {
  // 1. 雙分頁接手 Hires
  await step("1. 接手不覆寫已還原的原圖", async () => {
    const c = await context({
      init: () => {
        if (location.protocol !== "http:" || localStorage.getItem("mochi.shots.v1")) return;
        localStorage.setItem("mochi.shots.v1", JSON.stringify([{ id: "s37", status: "done", image: "/api/image?filename=base.png", positive: "red hair", mine: ["red hair"], drawn: [], width: 832, height: 1216, seed: 1, rating: "general", at: new Date().toISOString(), hiresJob: { job: "fixture-hi", mode: "quick", scale: 1.5 } }]));
      },
    });
    let attaches = 0;
    let release;
    const gate = new Promise((r) => (release = r));
    state.controllers["/api/gen/attach"] = async (q, res) => {
      const n = ++attaches;
      if (n === 1) await Promise.race([gate, sleep(11000)]);
      res.writeHead(200, { "Content-Type": "text/event-stream", "X-Gen-Job": "fixture-hi" });
      res.end("event: done\ndata: " + JSON.stringify({ image: "/api/image?filename=hi.png", width: 1248, height: 1824, seed: 1 }) + "\n\n");
      return true;
    };
    const a = await c.newPage();
    const b = await c.newPage();
    await go(a, origin + "/index.html?debug");
    await a.locator("#wall .shot").first().waitFor();
    for (let i = 0; i < 40 && !attaches; i++) await sleep(80);
    await go(b, origin + "/index.html?debug");
    await b.locator("#wall .shot").first().waitFor();
    release();
    await a.waitForFunction(() => window.mochi?.shots[0]?.image?.includes("hi.png"), null, { timeout: 8000 });
    await a.locator("#wall .shot").hover();
    await a.locator(".shot-hires").first().click();
    await a.getByText("還原原圖", { exact: true }).click();
    await a.waitForFunction(() => window.mochi?.shots[0]?.image?.includes("base.png"));
    await sleep(500);
    await a.close();
    await sleep(1800);
    const after = await b.evaluate(() => ({ image: window.mochi.shots[0].image, stored: JSON.parse(localStorage.getItem("mochi.shots.v1"))[0].image }));
    ok("1. 另一頁還原原圖後關掉：接手的那頁不再接舊的 Hires", attaches === 1, `attach ${attaches} 次`);
    ok("1. 畫面和存檔都留在原圖", after.image.includes("base.png") && after.stored.includes("base.png"), JSON.stringify(after));
    delete state.controllers["/api/gen/attach"];
    await c.close();
  });

  // U2. 「附帶」關掉（2026-12-25 專案主：「關附帶，AI 補牌上面還是會寫附帶」）：兩張牌都是自己放的，不標附帶
  await step("U2. 關附帶就不標附帶", async () => {
    const c = await context();
    const p = await c.newPage();
    await go(p, origin + "/index.html?debug");
    const put = async (word, tag) => {
      await p.fill("#lib-q", word);
      await p.locator(`#lib-grid .card[data-tag="${tag}"]`).first().click();
      await p.locator(`#pool-well .card[data-tag="${tag}"]`).waitFor();
    };
    const flags = () => p.locator('#pool-well .card-flag[data-kind="src"]').allTextContents();
    await put("sundress", "sundress");
    ok("U2. 開著：夏日洋裝帶進洋裝，標附帶", (await flags()).join() === "附帶", String(await flags()));
    const sw = p.locator('#rules .switch, #rules label').filter({ hasText: /^附帶$/ }).first();
    await sw.click();
    await sleep(300);
    ok("U2. 關掉：兩張都還在，馬上不標", !(await flags()).length && (await p.locator("#pool-well .card[data-tag]").count()) === 2, String(await flags()));
    await sw.click();
    await sleep(300);
    ok("U2. 再打開：標回來", (await flags()).join() === "附帶");
    await c.close();
  });

  // V. 抽牌列的「避開重複」（2026-12-25）：跟合成池面板、別的分頁是同一顆開關；用不到時畫淡
  await step("V. 抽牌列的避開重複", async () => {
    const c = await context();
    const a = await c.newPage();
    const b = await c.newPage();
    for (const p of [a, b]) {
      await go(p, origin + "/index.html?debug");
      await p.locator("#go-bar").waitFor();
    }
    const btn = (p) => p.locator("#go-bar .auto-aif-avoid");
    ok("V. AI補牌沒開：抽牌列看不到", !(await btn(a).isVisible()));
    await a.locator("#go-bar .auto-aif-group .switch, #go-bar .auto-aif-group label").first().click();
    await btn(a).waitFor();
    // 補牌解析：池子空的不開；有牌就開新分頁，帶著池中的牌和現在的設定。
    const learn = a.locator("#go-bar .go-replay");
    const pages = () => c.pages().length;
    const had = pages();
    await learn.click();
    await sleep(300);
    ok("V. 補牌解析：池子空的畫淡、不開新分頁", pages() === had && (await learn.evaluate((n) => n.classList.contains("is-idle"))));
    const at = (p) => btn(p).evaluate((n) => ({ on: n.getAttribute("aria-pressed"), idle: n.classList.contains("is-idle"), title: n.title }));
    let s = await at(a);
    ok("V. 預設開；池子空的畫淡、說明原因", s.on === "true" && s.idle && s.title.includes("用不到"), JSON.stringify(s));
    await a.locator('#go-bar .auto-aif-opt[data-order="engine"]').click();
    ok("V. 池子空的、引擎先：引擎會開牌，不畫淡", !(await at(a)).idle);
    await a.locator('#go-bar .auto-aif-opt[data-order="ai"]').click();
    await a.locator("#lib-grid .card[data-tag]").first().click();
    await sleep(400);
    s = await at(a);
    ok("V. 放了一張牌就用得到", !s.idle && s.title.startsWith("開："), JSON.stringify(s));
    const [popup] = await Promise.all([c.waitForEvent("page"), learn.click()]);
    const from = await a.evaluate(() => ({ ...JSON.parse(localStorage.getItem("mochi.replay.from.v1")), main: document.querySelector("#go-bar .btn-primary").getBoundingClientRect().right - document.querySelector("#go-bar .go-replay").getBoundingClientRect().right, first: document.querySelector("#lib-grid .card[data-tag]").dataset.tag }));
    ok("V. 補牌解析：有牌就開新分頁", popup.url().endsWith("/replay.html?from=pool"), popup.url());
    ok("V. 補牌解析：帶著池中的牌、張數和設定", String(from.tags) === from.first && from.count === 15 && from.fill.limit === 19 && from.fill.section === "all" && from.order === "ai" && from.seed > 0 && from.seed < 2147483648, JSON.stringify(from).slice(0, 400));
    ok("V. 補牌解析：貼齊「抽並生圖」右緣", Math.abs(from.main) < 1, String(from.main));
    await popup.close();
    await a.locator('#go-bar .auto-aif-opt[data-order="engine"]').click();
    s = await at(a);
    ok("V. 引擎先：一樣有作用，不畫淡", !s.idle && s.title.startsWith("開："), JSON.stringify(s));
    s = await at(b);
    ok("V. 別的分頁（AI先、池子空的）：畫淡", s.idle, JSON.stringify(s));
    await a.locator('#go-bar .auto-aif-opt[data-order="ai"]').click();
    ok("V. 切回 AI先：不畫淡", !(await at(a)).idle);
    await btn(a).click();
    await sleep(200);
    ok("V. 按了就關，存得住", (await at(a)).on === "false" && (await a.evaluate(() => localStorage.getItem("mochi.avoidRepeats"))) === "0");
    ok("V. 別的分頁跟著關", (await b.locator("#go-bar .auto-aif-avoid").getAttribute("aria-pressed")) === "false");
    await a.evaluate(async () => (await import("./hand-memory.js")).setAvoidRepeats(true)); // 面板那顆按下去就是叫這個
    ok("V. 面板那邊切：抽牌列跟著亮", (await at(a)).on === "true");
    if (process.env.SHOT) await a.locator("#go-bar").screenshot({ path: process.env.SHOT + "/bar-1440.png" });
    await c.close();
    for (const [width, lang] of [[390, "zh-Hant"], [375, "en"], [360, "en"]]) {
      const m = await context({ width, height: 800, lang });
      const p = await m.newPage();
      await go(p, origin + "/index.html?debug");
      await p.locator("#go-bar .auto-aif-group .switch, #go-bar .auto-aif-group label").first().click();
      await btn(p).waitFor();
      // 膠囊進場時是縮小的，動畫停了才量得到真的寬度。
      await p.evaluate(() => Promise.all(document.querySelector("#go-bar .auto-aif-bar").getAnimations().map((x) => x.finished.catch(() => {}))));
      const box = await p.evaluate(() => {
        const r = document.querySelector("#go-bar .auto-aif-bar").getBoundingClientRect();
        const [draw, learn] = [".go-actions > .btn-ghost", ".go-replay"].map((s) => document.querySelector("#go-bar " + s).getBoundingClientRect());
        const bar = document.querySelector("#go-bar"), edge = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight);
        return { fits: r.right <= edge + 0.5, pair: Math.abs(draw.top - learn.top) < 1 && Math.abs(draw.height - learn.height) < 1 && learn.left > draw.right, right: Math.round(r.right), h: Math.round(r.height), page: document.documentElement.scrollWidth, text: document.querySelector("#go-bar .auto-aif-avoid").textContent };
      });
      ok(`V. 手機 ${width}（${lang}）：膠囊一排、不撐寬頁面`, box.fits && box.right <= width && box.page <= width && box.pair && (lang !== "en" || box.text === "Avoid repeats"), JSON.stringify(box));
      if (process.env.SHOT) await p.locator("#go-bar").screenshot({ path: `${process.env.SHOT}/bar-${width}.png` });
      await m.close();
    }
  });

  // 5. 同名、不同資料夾的底模
  await step("5. 同名底模", async () => {
    state.works = [work(1, { checkpoint: "A/same.safetensors" })];
    state.controllers["/api/checkpoints"] = async (q, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ items: ["A/same.safetensors", "B/same.safetensors"].map((ckpt_name) => ({ ckpt_name })), current: "B/same.safetensors" }));
      return true;
    };
    const c = await context({ init: () => location.protocol === "http:" && localStorage.setItem("yz-ckpt", "B/same.safetensors") });
    const p = await c.newPage();
    await go(p, origin + "/album.html");
    await p.locator('[data-id="work1"]').click();
    await p.locator(".reprint-btn").click();
    await p.locator("#recipe-note").waitFor();
    await sleep(400);
    const note = await p.locator("#recipe-note").innerText();
    ok("5. 同名不同資料夾：便條說不一樣、給「換成這組模型」", !note.includes("跟現在選的一樣") && note.includes("換成這組模型"), note);
    ok("5. 便條寫出資料夾（A/same）", note.includes("A/same"), note);
    delete state.controllers["/api/checkpoints"];
    state.works = [work(1)];
    await c.close();
  });

  // 6. 卡冊帶成品回已有牌的合成池：份量
  await step("6. 卡冊帶來的份量", async () => {
    const c = await context();
    const p = await c.newPage();
    await go(p, origin + "/index.html?debug");
    await p.waitForFunction(() => document.querySelectorAll("#lib-grid .card").length > 0 && window.mochi);
    // 池裡先有一張無關的牌，再像卡冊那樣在同一分頁寫便條（成品「加入合成池」帶 1.2）
    const other = await p.evaluate(() => {
      const t = window.mochi.lib().cards.find((c) => c.suit !== "chara" && c.tag !== "red hair").tag;
      window.mochi.pin(t);
      return t;
    });
    await sleep(500);
    await p.evaluate(async () => {
      const S = await import("./store.js");
      S.handOffPool(["red hair"], "book", { "red hair": 1.2 });
    });
    await go(p, origin + "/book.html");
    await go(p, origin + "/index.html?debug");
    await p.waitForFunction(() => window.mochi?.pool?.has("red hair"));
    await sleep(300);
    const got = await p.evaluate((other) => ({ red: document.querySelector('#pool-well .card[data-tag="red hair"] .card-w')?.textContent || "1.0", other: window.mochi.pool.has(other) }), other);
    ok("6. 已有牌的池子：卡冊帶來的紅髮保留 1.2", got.red === "1.2", JSON.stringify(got));
    ok("6. 原本那張還在", got.other, JSON.stringify(got));
    await c.close();
  });

  // 12. 手機詳情的「⋯」Esc
  await step("12. ⋯ 的 Esc", async () => {
    const c = await context({ width: 390, height: 844 });
    const p = await c.newPage();
    await go(p, origin + "/album.html");
    await p.locator('[data-id="work1"]').click();
    await p.locator(".foot-more-btn").click();
    await p.locator(".foot-more-menu:not([hidden])").waitFor();
    await p.keyboard.press("Escape");
    await sleep(400);
    const s = await p.evaluate(() => ({
      menu: document.querySelector(".foot-more-menu")?.hidden,
      sheet: !!document.querySelector(".overlay .sheet"),
      focus: document.activeElement?.classList.contains("foot-more-btn"),
    }));
    ok("12. 一次 Esc 只收選單，詳情還在、焦點回「⋯」", s.menu === true && s.sheet && s.focus, JSON.stringify(s));
    await c.close();
  });

  // 13. 手機英文的種子框
  await step("13. 英文種子框", async () => {
    const c = await context({ width: 390, height: 844, lang: "en" });
    const p = await c.newPage();
    await go(p, origin + "/index.html?debug");
    // 種子框在抽牌那排：池裡有牌才一定畫出來（照檢查報告的步驟：先放一組牌）。
    // 手機的字盒是收著的抽屜，頁面上不先畫牌：等詞庫讀好就好。
    await p.waitForFunction(() => window.mochi?.lib()?.cards?.length > 0);
    await p.evaluate(() => window.mochi.pin(window.mochi.lib().cards.find((c) => c.suit !== "chara").tag));
    await p.waitForFunction(() => document.querySelector(".seed-ctl .seed-ctl-input"), null, { timeout: 15000 });
    await sleep(500);
    const m = await p.evaluate(() => {
      const i = document.querySelector(".seed-ctl .seed-ctl-input");
      const cs = getComputedStyle(i);
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      return { text: ctx.measureText(i.placeholder || i.value).width, room: i.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), placeholder: i.placeholder };
    });
    ok("13. 手機英文：種子框的提示字放得下", m.text <= m.room + 0.5, JSON.stringify(m));
    await c.close();
  });

  // 15. 疊印台印製中的狀態字
  await step("15. 疊印台淡入", async () => {
    state.controllers["/api/gen"] = async (req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream", "X-Gen-Job": "proof" });
      for (let i = 1; i <= 12; i++) {
        res.write("event: progress\ndata: " + JSON.stringify({ value: i, max: 12 }) + "\n\n");
        await sleep(95);
      }
      res.end("event: done\ndata: " + JSON.stringify({ image: "data:image/png;base64," + PNG, width: 832, height: 1216, seed: 9 }) + "\n\n");
      return true;
    };
    const c = await context({ width: 1366, height: 768 });
    const p = await c.newPage();
    await go(p, origin + "/fuse.html");
    await p.locator("#trials button").nth(1).click();
    await p.evaluate(() => {
      const original = Element.prototype.animate;
      window.repeats = [];
      Element.prototype.animate = function (f, o) {
        if (this.querySelector(".pv-state") && this.dataset.swapKey) window.repeats.push(this.dataset.swapKey);
        return original.call(this, f, o);
      };
    });
    await p.locator(".pb-go").click();
    await p.waitForFunction(() => document.querySelector(".pv-cap-state")?.dataset.state === "done", null, { timeout: 10000 });
    const repeats = await p.evaluate(() => window.repeats);
    ok("15. 12 步進度：狀態字最多在換狀態時淡入（不是每一步）", repeats.length <= 3, JSON.stringify(repeats));
    delete state.controllers["/api/gen"];
    await c.close();
  });

  // P. 背後預開的墨池不能先改共用的廢字簍（Opus 在第五輪找到）：卡冊按「＋」送來一張廢字簍裡的牌，
  //    預開的墨池開機就把它移出廢字簍；沒被點開也改掉了。現在等點進去才寫回。
  await step("P. 預開不改廢字簍", async () => {
    const c = await context({
      init: () => {
        if (location.protocol !== "http:") return;
        // 假裝這一頁在背後預開：document.prerendering 是 true，直到測試派出 prerenderingchange
        let pre = true;
        Object.defineProperty(Document.prototype, "prerendering", { configurable: true, get: () => pre });
        window.__activate = () => {
          pre = false;
          document.dispatchEvent(new Event("prerenderingchange"));
        };
        if (sessionStorage.getItem("p-setup")) return;
        sessionStorage.setItem("p-setup", "1");
        sessionStorage.setItem("mochi.tab.id.v1", "tab-p");
        sessionStorage.setItem("mochi.tab.pool.v1", JSON.stringify({ tags: ["standing"], weights: {} }));
        localStorage.setItem("mochi.bans.v1", JSON.stringify(["smile"]));
        localStorage.setItem("mochi.pool.handoff.v1", JSON.stringify({ tags: ["smile"], at: Date.now(), from: "book", weights: {}, tab: "tab-p" }));
      },
    });
    const p = await c.newPage();
    await go(p, origin + "/index.html?debug");
    await p.waitForFunction(() => window.mochi?.pool?.has("smile"), null, { timeout: 8000 }).catch(async () => {
      throw new Error("pool " + JSON.stringify(await p.evaluate(() => ({ mochi: !!window.mochi, pool: window.mochi ? [...window.mochi.pool] : null, pre: document.prerendering }))));
    });
    await sleep(400);
    const before = await p.evaluate(() => JSON.parse(localStorage.getItem("mochi.bans.v1") || "[]"));
    ok("P. 預開中：畫面上已經加進池子，但共用的廢字簍沒被改", before.includes("smile"), JSON.stringify(before));
    await p.evaluate(() => window.__activate());
    await sleep(400);
    const after = await p.evaluate(() => JSON.parse(localStorage.getItem("mochi.bans.v1") || "[]"));
    ok("P. 點進去之後：才把那張移出廢字簍", !after.includes("smile"), JSON.stringify(after));
    await c.close();
  });

  // D. 作品冊：別的分頁已經拿掉的作品，這邊再拿掉（伺服器回 404）要照拿掉處理，格子離開牆面。
  await step("D. 別處已刪的作品", async () => {
    state.works = [work(1), work(2)];
    state.controllers["/api/recipes/work1"] = async (req, res) => {
      if (req.method !== "DELETE") return false;
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "找不到這件作品" }));
      return true;
    };
    const c = await context();
    const p = await c.newPage();
    await go(p, origin + "/album.html");
    await p.locator('[data-id="work1"]').click();
    await p.locator(".album-del").click();
    await p.locator(".album-del").click();
    await p.waitForFunction(() => !document.querySelector('.album-tile[data-id="work1"]'), null, { timeout: 6000 }).catch(() => {});
    const s = await p.evaluate(() => ({ tile: !!document.querySelector('.album-tile[data-id="work1"]'), sheet: !!document.querySelector(".overlay .sheet"), toast: document.querySelector(".toast")?.textContent || "" }));
    ok("D. 伺服器說已經不在：格子離開、詳情關上、不寫「拿不掉」", !s.tile && !s.sheet && !s.toast.includes("拿不掉"), JSON.stringify(s));
    delete state.controllers["/api/recipes/work1"];
    state.works = [work(1)];
    await c.close();
  });

  // G. 卡冊群組加牌：每點一張就存一次，存完不能跳回頂端（2026-11-20 專案主：每選一個就跳到最上面）。
  await step("G. 加牌不跳頂", async () => {
    let group = { id: "g-ootd", name: "現代 OOTD", section: "clothing", tags: ["dress"], createdAt: 1, updatedAt: 1 };
    state.controllers["/api/card-groups"] = async (req, res, body) => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "POST") {
        group = { ...group, ...JSON.parse(body), updatedAt: group.updatedAt + 1 };
        await sleep(120);
        res.end(JSON.stringify({ ok: true, group, groups: [group] }));
      } else res.end(JSON.stringify({ ok: true, groups: [group] }));
      return true;
    };
    const c = await context();
    const p = await c.newPage();
    await go(p, origin + "/book.html#group=g-ootd");
    await p.locator(".bsh-edit").click();
    await sleep(800);
    await p.evaluate(() => scrollTo(0, 1500));
    await sleep(600);
    const ys = [];
    for (let i = 0; i < 3; i++) {
      await p.evaluate(() => {
        const cell = [...document.querySelectorAll("#book-grid .book-cell")].find((n) => {
          const r = n.getBoundingClientRect();
          return r.top > 120 && r.bottom < innerHeight - 120 && n.dataset.ingroup !== "true";
        });
        (cell?.querySelector(".card, [data-tag]") || cell)?.click();
      });
      await sleep(900);
      ys.push(await p.evaluate(() => scrollY));
    }
    ok("G. 加牌模式點了三張：捲動位置不變", ys.every((y) => Math.abs(y - 1500) < 4) && group.tags.length === 4, JSON.stringify({ ys, tags: group.tags.length }));
    delete state.controllers["/api/card-groups"];
    await c.close();
  });

  // H. 只抽牌（2026-12-26）：新的那張整個在偏好卡牌托盤後面，浮出「抽好了・看看」；畫面不自己捲，按了才過去。
  const poolPage = async (opts) => {
    const c = await context({
      ...opts,
      init: () => {
        if (location.protocol !== "http:" || localStorage.getItem("mochi.hand.v1")) return;
        localStorage.setItem("mochi.hand.v1", JSON.stringify(["1girl", "solo", "long hair", "dress", "outdoors", "smile"]));
        localStorage.setItem("mochi.hand.v1.open", "true");
      },
    });
    const p = await c.newPage();
    await go(p, origin + "/index.html");
    await p.locator(".starter-choice").first().click(); // CI 沒有卡面包：不能靠卡圖找
    await p.locator("#pool-well .card").first().waitFor();
    await sleep(900);
    return { c, p };
  };
  const pill = (p) =>
    p.evaluate(() => {
      const q = document.querySelector(".done-pill");
      return { show: q?.dataset.show === "true", text: q?.querySelector("b").textContent || "", art: !!q?.querySelector("img")?.getAttribute("src"), frame: !!q?.querySelector(".done-pill-art")?.checkVisibility(), y: Math.round(scrollY), open: document.body.dataset.favHandOpen };
    });
  const drawBtn = (p, re) => p.locator("#go-bar button", { hasText: re }).first();
  await step("H. 抽好了", async () => {
    const { c, p } = await poolPage();
    await p.evaluate(() => {
      window.__in = 0;
      addEventListener("animationstart", (e) => e.animationName === "done-pill-in" && window.__in++, true);
    });
    await drawBtn(p, /^只抽牌/).click();
    await p.waitForFunction(() => document.querySelector(".done-pill")?.dataset.show === "true", null, { timeout: 5000 }).catch(() => {});
    const one = await pill(p);
    ok("H. 只抽牌：托盤蓋住新的那張時浮出「抽好了」、有卡圖才留小卡面、畫面沒捲", one.show && one.text === "抽好了" && one.art === one.frame && (one.art || !existsSync(resolve(root, "web/cards/1girl.webp")) || !!process.env.NOART) && one.y === 0 && one.open === "true", JSON.stringify(one));
    for (let i = 0; i < 2; i++) {
      await drawBtn(p, /^只抽牌/).click();
      await sleep(1300);
    }
    const three = await pill(p);
    ok("H. 連抽：張數累加、進場只播一次", three.text === "抽好 3 張了" && (await p.evaluate(() => window.__in)) === 1, JSON.stringify(three));
    await p.locator(".done-pill").click();
    await sleep(900);
    const seen = await p.evaluate(() => {
      const r = document.querySelector("#wall .shot .shot-frame").getBoundingClientRect();
      const at = (y) => !!document.elementFromPoint(r.left + r.width / 2, y)?.closest("#wall .shot");
      return { top: at(r.top + 8), bottom: at(r.bottom - 8), show: document.querySelector(".done-pill").dataset.show };
    });
    ok("H. 按了膠囊：那張整張看得到，膠囊收起來", seen.top && seen.bottom && seen.show === "false", JSON.stringify(seen));
    await c.close();
  });
  await step("H2. 抽並生圖", async () => {
    let free;
    state.controllers["/api/gen"] = async (req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream", "X-Gen-Job": "fixture" });
      res.write('event: progress\ndata: {"value":1,"max":2}\n\n');
      await new Promise((r) => (free = r));
      res.end("event: done\ndata: " + JSON.stringify({ image: "data:image/png;base64," + PNG, seed: 1, width: 832, height: 1216 }) + "\n\n");
      return true;
    };
    const { c, p } = await poolPage();
    await drawBtn(p, /^抽並生圖/).click();
    await sleep(2200);
    const early = await pill(p);
    free?.();
    await p.waitForFunction(() => document.querySelector(".done-pill")?.dataset.show === "true", null, { timeout: 6000 }).catch(() => {});
    const late = await pill(p);
    ok("H2. 抽並生圖：送印時不出膠囊，印好了才說「印好了」", !early.show && late.show && late.text === "印好了", JSON.stringify({ early, late, sent: !!free }));
    delete state.controllers["/api/gen"];
    await c.close();
  });
  await step("H3. 矮螢幕", async () => {
    for (const [width, height] of [[1366, 768], [1024, 768]]) {
      const { c, p } = await poolPage({ width, height });
      await p.evaluate(() => [...document.querySelectorAll("button")].find((x) => /^只抽牌/.test(x.innerText.trim()) && x.checkVisibility()).click());
      await p.waitForFunction(() => document.querySelector(".done-pill")?.dataset.show === "true", null, { timeout: 5000 }).catch(() => {});
      await sleep(700);
      const r = await p.evaluate(() => {
        const q = document.querySelector(".done-pill").getBoundingClientRect(), t = document.querySelector(".fav-hand").getBoundingClientRect(), w = document.querySelector("#pool-well").getBoundingClientRect();
        return { pill: [q.top, q.bottom].map(Math.round), tray: Math.round(t.top), well: Math.round(w.bottom) };
      });
      ok(`H3. ${width}×${height}：膠囊在托盤標題列，沒飄到合成池的牌上`, Math.abs(r.pill[0] - r.tray) < 24 && r.pill[0] > r.well - 4, JSON.stringify(r));
      await c.close();
    }
  });
  // I. 手機合成池：按鈕一排，牌露得出來（以前兩排，牌只露 17px）。
  await step("I. 手機合成池", async () => {
    for (const width of [390, 360, 320]) {
      const { c, p } = await poolPage({ width, height: 844 });
      const r = await p.evaluate(() => {
        const btns = [...document.querySelectorAll("#work .pool > .panel-head > p:last-child > .btn")].filter((n) => n.checkVisibility());
        const hand = document.querySelector("#hand-btn");
        return { rows: new Set(btns.map((n) => Math.round(n.getBoundingClientRect().top))).size, name: hand.textContent.replace(/\s+/g, ""), wide: document.documentElement.scrollWidth - innerWidth, small: Math.min(...btns.map((n) => n.getBoundingClientRect().height)), n: btns.length };
      });
      ok(`I. ${width} 寬：${width > 340 ? "鈕一排" : "最多兩排"}、不凸出、讀屏名稱還在`, r.rows <= (width > 340 ? 1 : 2) && r.wide <= 0 && r.name.startsWith("偏好卡牌") && r.small >= 40 && r.n >= 6, JSON.stringify(r));
      await c.close();
    }
  });

  // J. 畫面閃爍（2026-12-26 專案主：「網頁有時候會閃爍」）：逐格看圖有沒有「露出來又不見」。
  const printing = async (req, res) => {
    const pic = (n) => "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="83" height="121"><rect width="83" height="121" fill="hsl(${n * 40} 60% 60%)"/></svg>`);
    res.writeHead(200, { "Content-Type": "text/event-stream", "X-Gen-Job": "flicker" });
    for (let i = 1; i <= 5; i++) {
      res.write("event: progress\ndata: " + JSON.stringify({ value: i, max: 6 }) + "\n\nevent: preview\ndata: " + JSON.stringify({ image: pic(i) }) + "\n\n");
      await sleep(330);
    }
    res.end("event: done\ndata: " + JSON.stringify({ image: pic(8), width: 832, height: 1216, seed: 9 }) + "\n\n");
    return true;
  };
  // 每一格記下：主圖看得到幾分（自己的不透明度；顯影還沒開始就整張露出來也算）、底下有沒有墊著上一幀。
  const watchFrames = (p, box, underClass) =>
    p.evaluate(([box, underClass]) => {
      window.__frames = [];
      const tick = () => {
        const host = document.querySelector(box);
        const img = host?.querySelector("img:not(." + underClass + ")");
        if (img) {
          const s = getComputedStyle(img);
          window.__frames.push({ src: img.getAttribute("src").slice(-60), o: Number(s.opacity), anim: s.animationName, under: !!host.querySelector("." + underClass), dev: host.classList.contains("is-developing"), t: Math.round(performance.now()) });
        }
        window.__raf = requestAnimationFrame(tick);
      };
      tick();
    }, [box, underClass]);
  const judge = (frames) => {
    const last = frames.at(-1).src;
    const done = frames.filter((f) => f.src === last);
    const began = done.findIndex((f) => f.dev);
    const ended = done.findLastIndex((f) => f.dev);
    return {
      developed: began >= 0 && ended > began && ended < done.length - 5,
      early: done.slice(0, Math.max(0, began)).filter((f) => f.o > 0.05).length, // 顯影前整張先露出來
      again: done.slice(ended + 1).filter((f) => f.o < 0.95).length, // 顯影完又變黑、再淡入一次
      thin: frames.filter((f) => f.src !== last && f.anim === "none" && f.o > 0.02 && f.o < 0.98).length, // 預覽自己半透明：換張時透出底下的紙
    };
  };
  await step("J. 墨池印好不閃", async () => {
    state.controllers["/api/gen"] = printing;
    const { c, p } = await poolPage();
    await watchFrames(p, "#wall .shot .shot-frame", "shot-under");
    await drawBtn(p, /^抽並生圖/).click();
    await p.waitForFunction(() => window.__frames.some((f) => f.dev), null, { timeout: 12000 });
    await sleep(2200);
    const r = judge(await p.evaluate(() => window.__frames));
    ok("J. 墨池：成品顯影前不先露出來、顯影完不會變黑再淡入一次", r.developed && !r.early && !r.again, JSON.stringify(r));
    delete state.controllers["/api/gen"];
    await c.close();
  });
  await step("J2. 疊印台印好不閃", async () => {
    state.controllers["/api/gen"] = printing;
    const c = await context({ width: 1366, height: 768 });
    const p = await c.newPage();
    await go(p, origin + "/fuse.html");
    await p.locator("#trials button").nth(1).click();
    await watchFrames(p, ".pv-sheet", "pv-under");
    await p.locator(".pb-go").click();
    await p.waitForFunction(() => window.__frames.some((f) => f.dev), null, { timeout: 12000 });
    await sleep(2200);
    const r = judge(await p.evaluate(() => window.__frames));
    ok("J2. 疊印台：同上；預覽換張時不透出底下的白紙", r.developed && !r.early && !r.again && !r.thin, JSON.stringify(r));
    delete state.controllers["/api/gen"];
    await c.close();
  });
  await step("J3. 換房間托盤不糊", async () => {
    // 轉場外框上的毛玻璃會比轉場晚幾格收掉，蓋在真的托盤上：整條糊一下。外框一格都不能有毛玻璃。
    const { c, p } = await poolPage();
    await p.addInitScript(() => {
      window.__blur = [];
      const tick = () => {
        if (document.documentElement.dataset.vt) window.__blur.push(getComputedStyle(document.documentElement, "::view-transition-group(favorite-tray)").backdropFilter);
        if (performance.now() < 4000) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await p.locator('.page-switch a[href="fuse.html"]').first().click();
    await p.waitForURL(/fuse\.html/);
    await p.waitForFunction(() => window.__blur.length && !document.documentElement.dataset.vt, null, { timeout: 8000 });
    const blur = await p.evaluate(() => window.__blur);
    ok("J3. 換房間：托盤的轉場外框沒有毛玻璃", blur.length > 2 && blur.every((b) => b === "none"), JSON.stringify({ n: blur.length, kinds: [...new Set(blur)] }));
    await c.close();
  });

  await step("J4. 動畫第一格不露出終點", async () => {
    // 起點排在這一格之後時（瀏覽器偶爾差 0.02ms），要擺在起點，不是先露出演完的樣子再跳回來。這裡直接把起點往後推，每次都重現。
    const { c, p } = await poolPage();
    const r = await p.evaluate(() => {
      const look = (options) => {
        const n = document.body.appendChild(document.createElement("div"));
        n.style.cssText = "position:fixed;height:90px;width:1px";
        const a = n.animate([{ height: "10px" }, { height: "90px" }], options);
        a.startTime = document.timeline.currentTime + 500;
        const h = getComputedStyle(n).height;
        const back = a.effect.getTiming();
        a.finish();
        const end = getComputedStyle(n).height;
        a.cancel();
        n.remove();
        return { h, end, fill: back.fill, duration: back.duration };
      };
      return { plain: look({ duration: 300 }), number: look(300), forwards: look({ duration: 300, fill: "forwards" }), delayed: look({ duration: 300, delay: 100 }) };
    });
    ok("J4. 沒有延遲的動畫：還沒開始那一格擺在起點，有延遲的照原本", r.plain.h === "10px" && r.number.h === "10px" && r.number.duration === 300 && r.forwards.h === "10px" && r.delayed.h === "90px", JSON.stringify(r));
    await c.close();
  });

  // K. 跳過正在畫的那張（2026-12-27 專案主：看預覽不喜歡可直接跳過）：只停這一張，後面的照印。
  await step("K. 跳過", async () => {
    // 拍圖時用真的卡面看：純色塊看不出按鈕擋不擋臉。
    const pic = (n) => process.env.SHOTS ? `cards/${["smile", "scarf", "kimono", "reading", "umbrella"][n % 5]}.webp` : "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="83" height="121"><rect width="83" height="121" fill="hsl(${n * 40} 60% 60%)"/></svg>`);
    let sent = [];
    // 送來的每一張都一直出預覽、不會自己印完；finish 裡的那幾張才印完。
    const finish = new Set();
    state.controllers["/api/gen"] = async (req, res, body) => {
      const job = JSON.parse(body).job;
      const at = sent.push({ job, seed: JSON.parse(body).seed }) - 1;
      res.writeHead(200, { "Content-Type": "text/event-stream", "X-Gen-Job": job });
      for (let i = 1; !res.destroyed && !finish.has(at); i = Math.min(i + 1, 19)) {
        res.write("event: progress\ndata: " + JSON.stringify({ value: i, max: 20, prompt_id: "P" + at }) + "\n\nevent: preview\ndata: " + JSON.stringify({ image: pic(at + 1) }) + "\n\n");
        await sleep(120);
      }
      if (!res.destroyed) res.end("event: done\ndata: " + JSON.stringify({ image: pic(at + 5), width: 832, height: 1216, seed: 9 }) + "\n\n");
      return true;
    };
    state.controllers["/api/gen/cancel"] = async (req, res) => (res.writeHead(200, { "Content-Type": "application/json" }), res.end('{"ok":true}'), true);
    // 捲到畫面中間偏上：底下浮著偏好卡牌的托盤，會蓋住圖的正中間。
    const lift = (tile) => tile.evaluate(async (n) => { const f = n.querySelector(".shot-frame").getBoundingClientRect(); scrollBy({ top: f.top + f.height / 2 - 330, behavior: "instant" }); await new Promise((r) => setTimeout(r, 200)); });
    const cancels = () => state.calls.filter((x) => x.p === "/api/gen/cancel").map((x) => x.body.job);
    const wall = (p) => p.evaluate(() => [...document.querySelectorAll("#wall .shot")].map((n) => ({ id: n.dataset.id, st: n.dataset.status, drawing: n.hasAttribute("data-drawing") })));
    const shows = (p) => p.evaluate(() => {
      const n = document.querySelector("#wall .shot[data-drawing]"), b = n.querySelector(".shot-skip"), f = n.querySelector(".shot-frame").getBoundingClientRect(), r = b.getBoundingClientRect(), s = getComputedStyle(b);
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      return { on: s.visibility === "visible" && Number(s.opacity) > 0.95, hit: b.contains(document.elementFromPoint(cx, cy)), dx: Math.round(cx - f.left - f.width / 2), dy: Math.round(cy - f.top - f.height / 2), size: Math.round(r.width) };
    });

    for (const lang of ["zh-Hant", "en"]) {
      sent = [];
      finish.clear();
      const before = cancels().length;
      const { c, p } = await poolPage({ lang });
      const print = p.locator("#go-bar .btn-primary").first();
      await print.click();
      await p.locator("#wall .shot[data-drawing]").waitFor();
      await print.click(); // 第二張：第一張進了 ComfyUI，它馬上提早送過去排著
      await p.waitForFunction(() => document.querySelectorAll("#wall .shot").length === 2);
      for (let i = 0; i < 40 && sent.length < 2; i++) await sleep(50);
      const first = await p.evaluate(() => [...document.querySelectorAll("#wall .shot")].at(-1).dataset.id);
      const tile = p.locator(`#wall .shot[data-id="${first}"]`);
      await lift(tile);
      await p.mouse.move(2, 2);
      await sleep(500);
      const idle = await tile.locator(".shot-skip").evaluate((n) => getComputedStyle(n).visibility);
      await tile.hover();
      await sleep(400);
      if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/skip-${lang}.png` });
      const look = await tile.evaluate((n) => {
        const b = n.querySelector(".shot-skip"), f = n.querySelector(".shot-frame").getBoundingClientRect(), r = b.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        return { o: Number(getComputedStyle(b).opacity), hit: b.contains(document.elementFromPoint(cx, cy)), dx: Math.round(cx - f.left - f.width / 2), dy: Math.round(cy - f.top - f.height / 2), text: b.querySelector("span").textContent, w: Math.round(r.width) };
      });
      ok(`K. ${lang}：滑鼠沒在上面時不出現；移上去浮在畫框正中間、按得到`, idle === "hidden" && look.o > 0.95 && look.hit && Math.abs(look.dx) <= 1 && Math.abs(look.dy) <= 1 && look.text === (lang === "en" ? "SkipX" : "跳過X"), JSON.stringify({ idle, look }));
      // 三個樣子：指到展開成膠囊；停住 1.2 秒退成一個淡叉（底散掉、不擋臉），原地還按得到；一動就回來。
      const face = () => tile.locator(".shot-skip").evaluate((b) => {
        const r = b.getBoundingClientRect(), bg = getComputedStyle(b, "::before");
        return { w: Math.round(r.width), disc: Number(bg.opacity), color: bg.backgroundColor, hit: b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)), live: document.querySelector("#wall").hasAttribute("data-live") };
      });
      const at = await tile.locator(".shot-frame").boundingBox();
      const mid = [at.x + at.width / 2, at.y + at.height / 2];
      await p.mouse.move(mid[0] + 70, mid[1] + 60);
      await sleep(450);
      const small = await face();
      if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/skip-${lang}-small.png` });
      await p.mouse.move(...mid);
      await sleep(500);
      const open = await face();
      await sleep(1500);
      const quiet = await face();
      if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/skip-${lang}-quiet.png` });
      await p.mouse.move(mid[0] + 4, mid[1] + 3);
      await sleep(450);
      const again = await face();
      ok(`K. ${lang}：滑鼠在動是小圓、指到展開、停住退成淡叉、一動又展開`, small.w === 44 && small.disc > 0.95 && open.w > 80 && open.disc > 0.95 && open.color !== small.color && quiet.w === 44 && quiet.disc < 0.05 && quiet.hit && !quiet.live && again.w === open.w, JSON.stringify({ small, open, quiet, again }));
      // 一排擠很多張、圖很窄：還是在正中間，不壓到上面那排按鈕。
      const tight = await tile.evaluate(async (n) => {
        const pick = document.querySelector("select.wall-cols"), was = pick.value;
        pick.value = [...pick.options].at(-1).value;
        pick.dispatchEvent(new Event("change", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 900));
        const r = n.querySelector(".shot-skip").getBoundingClientRect(), f = n.querySelector(".shot-frame").getBoundingClientRect();
        const over = [...n.querySelectorAll(".shot-actions .btn")].filter((b) => b.checkVisibility({ visibilityProperty: true })).map((b) => b.getBoundingClientRect()).filter((b) => b.width && b.bottom > r.top && b.top < r.bottom && b.right > r.left && b.left < r.right).length;
        window.__was = was;
        return { w: Math.round(f.width), over, dx: Math.round(r.left + r.width / 2 - f.left - f.width / 2), dy: Math.round(r.top + r.height / 2 - f.top - f.height / 2) };
      });
      if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/skip-${lang}-tight.png` });
      ok(`K. ${lang}：圖很窄時也在正中間、不壓到按鈕`, tight.w < 250 && !tight.over && Math.abs(tight.dx) <= 1 && Math.abs(tight.dy) <= 1, JSON.stringify(tight));
      await p.evaluate(() => { const pick = document.querySelector("select.wall-cols"); pick.value = window.__was; pick.dispatchEvent(new Event("change", { bubbles: true })); });
      await sleep(900);
      // 縮掉的時候預覽要留著：不能先變成空框。
      await p.evaluate((id) => {
        window.__empty = 0;
        const n = document.querySelector(`#wall .shot[data-id="${id}"]`);
        const tick = () => n.isConnected && ((window.__empty += n.querySelector(".shot-frame img") ? 0 : 1), requestAnimationFrame(tick));
        tick();
      }, first);
      await lift(tile);
      const hot = await tile.locator(".shot-frame").boundingBox();
      const spot = [hot.x + hot.width / 2 + 3, hot.y + hot.height / 2 + 2];
      await p.mouse.move(spot[0] - 40, spot[1]);
      await p.mouse.move(...spot);
      await sleep(300);
      if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/skip-${lang}-hot.png` });
      await p.mouse.click(...spot);
      if (process.env.SHOTS) for (let i = 1; i <= 3; i++) await p.screenshot({ path: `${process.env.SHOTS}/skip-${lang}-ink${i}.png` });
      const inked = process.env.SHOTS || (await p.locator("#wall .ink-swallow").count().catch(() => 0)) === 1;
      ok(`K. ${lang}：按下去墨把圖吞掉`, inked);
      await tile.waitFor({ state: "detached" });
      await sleep(1700); // 過了收「取消了」的那 1.2 秒
      const left = await wall(p);
      const got = { left, cancelled: cancels().slice(before), jobs: sent.map((s) => s.job), empty: await p.evaluate(() => window.__empty), toast: await p.locator("#toast").innerText().catch(() => "") };
      ok(`K. ${lang}：只停這一張（伺服器收到它的編號）、從牆上收走、另一張照印，縮掉時不變空框`, left.length === 1 && left[0].drawing && got.cancelled.length === 1 && got.cancelled[0] === sent[0].job && !got.empty && got.toast.includes(lang === "en" ? "Image skipped" : "跳過了一張"), JSON.stringify(got));
      // 復原：同一顆種子重新排進來，放回原位。
      await p.locator("#toast button").first().click();
      await p.waitForFunction(() => document.querySelectorAll("#wall .shot").length === 2);
      finish.add(1);
      for (let i = 0; i < 60 && sent.length < 3; i++) await sleep(50);
      const order = await p.evaluate(() => [...document.querySelectorAll("#wall .shot")].map((n) => n.dataset.id));
      ok(`K. ${lang}：復原＝同一顆種子重新排進來、回到原位`, order.at(-1) === first && sent.length === 3 && sent[2].seed === sent[0].seed && sent[2].job !== sent[0].job, JSON.stringify({ order, first, sent }));
      // 印好的那張沒有「跳過」。
      await p.locator('#wall .shot[data-status="done"]').first().waitFor();
      await p.locator('#wall .shot[data-status="done"]').first().hover();
      await sleep(400);
      ok(`K. ${lang}：印好就沒有「跳過」`, (await p.locator('#wall .shot[data-status="done"] .shot-skip').first().evaluate((n) => getComputedStyle(n).visibility)) === "hidden");
      await c.close();
    }

    // 無限抽開著：跳過一張，照樣接著抽下一張，開關不會關掉。
    {
      sent = [];
      finish.clear();
      const { c, p } = await poolPage();
      const loop = p.locator("#go-bar").getByRole("switch", { name: /無限抽/ }).or(p.locator("#go-bar").getByRole("checkbox", { name: /無限抽/ })).first();
      await loop.evaluate((n) => n.click());
      await p.locator("#go-bar .btn-primary").first().click();
      const seen = [];
      for (let i = 0; i < 3; i++) {
        const tile = p.locator("#wall .shot[data-drawing]").last();
        await tile.waitFor();
        const id = await tile.getAttribute("data-id");
        seen.push(id);
        await sleep(650); // 下一張的預覽要看得到一下子才按得動
        await tile.locator(".shot-skip").evaluate((n) => n.click());
        await p.locator(`#wall .shot[data-id="${id}"]`).waitFor({ state: "detached" });
      }
      await p.locator("#wall .shot[data-drawing]").first().waitFor();
      const on = await loop.evaluate((n) => n.checked ?? n.getAttribute("aria-checked") === "true");
      ok("K. 無限抽：連跳三張都接著抽下一張，開關還開著", on && new Set(seen).size === 3 && sent.length >= 4, JSON.stringify({ on, seen, sent: sent.length }));
      // 手快連點：只跳過一張。下一張滑到滑鼠底下時不展開（滑鼠沒動）、也不會點開詳情。
      const now = () => p.locator("#wall .shot[data-drawing]").last();
      await now().waitFor();
      await sleep(900);
      await lift(now());
      const box = await now().locator(".shot-frame").boundingBox();
      const xy = [box.x + box.width / 2, box.y + box.height / 2];
      await p.mouse.move(xy[0] - 30, xy[1]);
      await p.mouse.move(...xy);
      await sleep(400);
      let had = cancels().length;
      for (const gap of [90, 120, 130, 0]) (await p.mouse.click(...xy), await sleep(gap));
      await sleep(1500);
      const rapid = { cancelled: cancels().length - had, sheet: await p.locator(".overlay").count(), live: await p.evaluate(() => document.querySelector("#wall").hasAttribute("data-live")) };
      if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/skip-next.png` });
      ok("K. 連點四下只跳過一張，不會誤傷下一張、不會點開詳情，按鈕不展開擋臉", rapid.cancelled === 1 && !rapid.sheet && !rapid.live, JSON.stringify(rapid));
      // X：跳過正在畫的那張；按住不放只算一下；在搜尋框裡打 x 不算。
      had = cancels().length;
      await p.mouse.move(2, 2);
      await p.keyboard.down("x");
      for (let i = 0; i < 8; i++) (await p.keyboard.down("x"), await sleep(150));
      await p.keyboard.up("x");
      await sleep(900);
      const byKey = cancels().length - had;
      await p.locator("#lib-q").evaluate((n) => n.focus({ preventScroll: true }));
      await p.keyboard.press("x");
      await sleep(300);
      const typed = cancels().length - had;
      await p.locator("#lib-q").evaluate((n) => ((n.value = ""), n.blur()));
      // 捲到別處、看不到那張：第一下只捲回去，第二下才跳。
      await now().waitFor();
      await p.evaluate(() => scrollTo(0, 0));
      await sleep(700);
      const off = await now().evaluate((n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2 > innerHeight; });
      await p.keyboard.press("x");
      await sleep(1200);
      const peek = cancels().length - had;
      await p.keyboard.press("x");
      await sleep(400);
      const second = cancels().length - had;
      ok("K. 按 X 跳過；按住只算一下、打字時不算、看不到那張時先捲過去再說", byKey === 1 && typed === 1 && (!off || (peek === 1 && second === 2)), JSON.stringify({ byKey, typed, off, peek, second }));
      await c.close();
    }

    // 手機：沒有懸停，畫的時候固定在右上角，不蓋在圖中間。
    sent = [];
    finish.clear();
    const { c, p } = await poolPage({ width: 390, height: 844 });
    await p.evaluate(() => document.querySelector("#go-bar .btn-primary").click());
    await p.locator("#wall .shot[data-drawing]").waitFor();
    await p.locator("#wall .shot[data-drawing]").scrollIntoViewIfNeeded();
    await sleep(700);
    const m = await shows(p);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/skip-phone.png` });
    ok("K. 手機：一直看得到、在右上角、夠大按得到", m.on && m.hit && m.dx > 40 && m.dy < -40 && m.size >= 44, JSON.stringify(m));
    await p.locator("#wall .shot[data-drawing] .shot-skip").tap();
    await p.waitForFunction(() => !document.querySelector("#wall .shot"), null, { timeout: 5000 });
    ok("K. 手機：按了就收走", true);
    await c.close();
    delete state.controllers["/api/gen"];
    delete state.controllers["/api/gen/cancel"];
  });

  // L. 成品標出 AI 補的牌
  await step("L. 成品標出 AI 補的牌", async () => {
    const AI = ["1girl", "solo", "smile", "looking at viewer", "outdoors", "sky", "hair ribbon"];
    state.controllers["/api/complete"] = async (q, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ok: true, items: AI.map((tag) => ({ tag, score: 1 })) }));
      return true;
    };
    const look = (p) =>
      p.evaluate(() => {
        const w = [...document.querySelectorAll(".shot-cards")].at(-1);
        const R = (n) => n.getBoundingClientRect();
        const fans = [...w.querySelectorAll(".fan")].map((f) => {
          const cards = [...f.querySelectorAll(".card")];
          const line = f.querySelector(".fan-ai");
          const m = Number(f.style.getPropertyValue("--m")) || 0;
          return { tags: cards.map((c) => c.dataset.tag), m, line: !!line, off: line ? Math.max(Math.abs(R(line).right - R(cards[m - 1]).right), Math.abs(R(line).left - R(cards[0]).left)) : 0, above: !line || R(line).bottom <= R(cards[0]).top, inside: R(cards.at(-1)).right <= R(f).right + 1 };
        });
        return { fans, note: w.querySelector(".deal-ai")?.textContent || "", key: w.querySelector(".deal-ai")?.dataset.line, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
    const open = async (p) => {
      await p.locator("#wall .shot-toggle").first().click();
      await p.locator(".shot-cards .fan").first().waitFor();
      await sleep(900);
    };
    for (const [order, count, size] of [["ai", 2, { width: 1366, height: 900 }], ["engine", 5, { width: 390, height: 844 }], ["ai", 0, { width: 1366, height: 900 }]]) {
      const name = `L. ${order === "ai" ? "AI 先" : "引擎先"}、每類抽 ${count} 張`;
      const c = await context({ ...size, init: `if (location.protocol === "http:") localStorage.getItem("mochi.settings.v1") || localStorage.setItem("mochi.settings.v1", '${JSON.stringify({ rating: "general", counts: { feature: count, clothing: count, pose: count, env: count } })}')` });
      const p = await c.newPage();
      await go(p, origin + "/index.html?debug");
      await p.evaluate(() => { const x = [...document.querySelectorAll("#go-bar label, #go-bar button, #go-bar [role=switch]")].find((e) => e.textContent.trim() === "AI補牌"); (x.querySelector("input") || x).click(); });
      await sleep(300);
      await p.evaluate((i) => document.querySelectorAll("#go-bar .auto-aif-opt")[i].click(), order === "ai" ? 0 : 1);
      await p.evaluate(() => document.querySelector("#go-bar .btn-primary").click());
      await p.waitForFunction(() => window.mochi.shots[0]?.status === "done", null, { timeout: 15000 });
      const src = await p.evaluate(() => Object.fromEntries(window.mochi.shots[0].drawn.map((d) => [d.tag, d.src])));
      const marked = Object.keys(src).filter((t) => src[t] === "ai");
      ok(`${name}：記得哪些是 AI 補的`, marked.length > 0 && marked.every((t) => AI.includes(t)), JSON.stringify(src));
      await open(p);
      const a = await look(p);
      ok(`${name}：標題寫 AI 補的張數`, a.note === `AI 補的 ${marked.length} 張`, a.note);
      if (count) {
        ok(`${name}：AI 補的排在前面、上面有水線，別的沒有`, a.key === "true" && a.fans.some((f) => f.m) && a.fans.every((f) => f.line === f.tags.some((t) => marked.includes(t)) && f.tags.every((t, i) => marked.includes(t) === i < f.m)), JSON.stringify(a.fans));
        ok(`${name}：水線剛好蓋住那幾張、牌沒超出去`, a.wide <= 0 && a.fans.every((f) => f.off <= 1.5 && f.above && f.inside), JSON.stringify(a.fans.map((f) => [f.tags.length, f.m, f.off, f.above, f.inside])));
      } else ok(`${name}：全是 AI 補的就不畫線`, a.key === "false" && a.fans.every((f) => !f.line), JSON.stringify(a));
      await p.reload();
      await p.waitForFunction(() => window.mochi?.shots?.length, null, { timeout: 15000 });
      await sleep(600);
      await open(p);
      ok(`${name}：重新整理後標記還在`, JSON.stringify(await look(p)) === JSON.stringify(a));
      await c.close();
    }
    delete state.controllers["/api/complete"];
  });

  ok("沒有頁面錯誤", !errors.length, errors.join("\n"));
} finally {
  await browser.close();
  server.closeAllConnections?.();
  server.close();
}
console.log(failed ? `\n${failed} 項沒過` : "\n全部通過");
process.exit(failed ? 1 : 0);
