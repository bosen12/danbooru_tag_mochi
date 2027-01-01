// 2026-12-28 小毛病那一批的畫面測試（墨池優化報告第二段）：每一條都是使用者碰得到的。
// 真的頁面、假伺服器，不連 ComfyUI、不碰真的資料。
//
//   node scripts/test_web6_small_fixes_browser.mjs          # 全部
//   node scripts/test_web6_small_fixes_browser.mjs 換回 規則   # 只跑名字裡有這些字的
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, extname } from "node:path";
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
const ONLY = process.argv.slice(2);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEklEQVR4nGNkYPjPwMDAxMAAAA0/AQRVbqVUAAAAAElFTkSuQmCC", "base64");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
let printing = false; // 只有「三個分頁一起印」那條開：/api/gen 是這裡自己裝的，不會真的生圖
let live = 0; // 現在開著的印圖連線
const stream = (req, res) => {
  live++;
  res.on("close", () => live--);
  const job = new URL(req.url, "http://localhost").searchParams.get("job") || `job-${Math.random().toString(36).slice(2)}`;
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "close", "X-Gen-Job": job });
  res.write('event: queued\ndata: {"prompt_id":"p1"}\n\n');
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const API = {
  "/api/ping": { ok: true, comfy: true },
  "/api/gen/active": { ok: true, jobs: [] },
  "/api/recipes": { ok: true, items: [] },
  "/api/usage": { counts: {}, mine: {}, last: {} },
  "/api/decks": { ok: true, decks: [] },
  "/api/lora-push": { version: 0 },
  "/api/discord/config": { ok: true, configured: false, enabled: false, mode: "webhook" },
  "/api/card-groups": { ok: true, groups: [] },
  "/api/face/status": { ready: true },
  "/api/loras": { items: [], categories: [] },
  "/api/sampling": { ok: true, base: { steps: 28, cfg: 5, sampler_name: "euler", scheduler: "normal" }, hires: { fast: {}, deep: {} } },
  "/api/genlog": { ok: true, items: [] },
};
const server = createServer(async (req, res) => {
  try {
    const p = new URL(req.url, "http://localhost").pathname;
    if (p.startsWith("/api/")) {
      for await (const _ of req);
      if (printing && (p === "/api/gen" || p === "/api/gen/attach")) return stream(req, res);
      if (p === "/api/interrupt" || p === "/api/gen") return res.writeHead(403).end();
      if (p === "/api/image") return res.writeHead(200, { "Content-Type": "image/png" }).end(PNG);
      return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(API[p] || { ok: true, items: [] }));
    }
    const name = decodeURIComponent(p).replace(/^\//, "") || "index.html";
    if (name.includes("..")) return res.writeHead(403).end();
    const file = [resolve(root, "web6", name), resolve(root, "web", name)].find((f) => existsSync(f));
    if (!file) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": TYPES[extname(name)] || "application/octet-stream" }).end(await readFile(file));
  } catch {
    try {
      res.writeHead(500).end();
    } catch {}
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, args: ["--disable-features=Prerender2,SpeculationRulesPrefetchProxy"] });
let failed = 0;
const ok = (name, cond, detail = "") => {
  console.log(`${cond ? "ok  " : "FAIL"} ${name}${cond || !detail ? "" : "\n     " + String(detail).slice(0, 600)}`);
  if (!cond) failed++;
};
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });

/** 一條測試：store 是開頁前就在瀏覽器裡的東西，pool 是帶進合成池的牌，routes 蓋掉假伺服器的回答。 */
async function test(name, { path = "/", store = {}, pool = null, width = 1440, height = 900, lang = "zh-Hant", routes = {}, touch = false }, run) {
  if (ONLY.length && !ONLY.some((x) => name.includes(x))) return;
  const c = await browser.newContext({ colorScheme: "dark", viewport: { width, height }, serviceWorkers: "block", hasTouch: touch, isMobile: touch, reducedMotion: "reduce" });
  const errors = [];
  try {
    await c.addInitScript(({ store, pool, lang }) => {
      if (location.protocol !== "http:" || sessionStorage.getItem("test.seeded")) return;
      sessionStorage.setItem("test.seeded", "1");
      localStorage.setItem("mochi.language.v1", lang);
      localStorage.setItem("mochi.tour.declined.v1", "99");
      for (const [k, v] of Object.entries(store)) localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
      if (pool) localStorage.setItem("mochi.pool.handoff.v1", JSON.stringify({ tags: pool, at: Date.now(), weights: {} }));
    }, { store, pool, lang });
    const page = await c.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", (e) => errors.push(e.message));
    for (const [url, handler] of Object.entries(routes)) await page.route((u) => u.pathname === url, handler);
    for (let i = 0; ; i++) {
      try {
        await page.goto(origin + path);
        break;
      } catch (e) {
        // 本機的連接埠一陣一陣被系統擋，不是程式壞了。
        if (i >= 4 || !/ERR_NETWORK_ACCESS_DENIED|ERR_CONNECTION_REFUSED/.test(String(e))) throw e;
        await sleep(1500);
      }
    }
    await run(page, c);
    ok(`${name}：沒有錯誤`, !errors.length, errors.join("\n"));
  } catch (e) {
    ok(name, false, e.stack || e);
  } finally {
    await c.close();
  }
}
const poolTags = (page) => page.evaluate(() => [...document.querySelectorAll("#pool-well .card")].map((n) => n.dataset.tag).sort());
/** 在墨池的字盒搜一張牌、點它。 */
async function putCard(page, tag) {
  await page.locator("#lib-q").fill(tag);
  await page.locator(`#lib-grid .card[data-tag="${tag}"]`).first().click();
}

try {
  await test("換回", { pool: ["1girl", "smile", "long hair", "sky"] }, async (page) => {
    await page.locator('#pool-well .card[data-tag="smile"]').waitFor();
    const before = await poolTags(page);
    await putCard(page, "no humans");
    await page.locator("#pool-note .link-btn").waitFor();
    const during = await poolTags(page);
    ok("換回：前提，一張牌擠掉好幾張", before.filter((t) => !during.includes(t)).length >= 2, JSON.stringify({ before, during }));
    await page.locator("#pool-note .link-btn", { hasText: "換回" }).click();
    ok("換回：被擠掉的每一張都回來", JSON.stringify(await poolTags(page)) === JSON.stringify(before), JSON.stringify(await poolTags(page)));
    await putCard(page, "no humans");
    await page.waitForFunction(() => document.querySelector('#pool-well .card[data-tag="no humans"]'));
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press("z");
    ok("換回：按 Z 也一樣", JSON.stringify(await poolTags(page)) === JSON.stringify(before), JSON.stringify(await poolTags(page)));
  });

  await test("等 AI補牌的字", { store: { "mochi.ui.v1": { autoAiFill: true, autoAiFillN: 15, autoAiFillOrder: "ai" } }, pool: ["1girl"], routes: { "/api/complete": async (r) => { await sleep(2500); await r.fulfill(json({ ok: true, available: true, items: [] })).catch(() => {}); } } }, async (page) => {
    await page.locator('#pool-well .card[data-tag="1girl"]').waitFor();
    await page.locator("#go-bar .btn-primary").click();
    const seen = await page.waitForFunction(() => {
      const t = document.querySelector("#go-bar").innerText + "\n" + (document.querySelector(".go-float-state")?.textContent || "");
      return /抽牌中|下一輪/.test(t) && t;
    }).then((h) => h.jsonValue());
    ok("等 AI補牌的字：沒開無限抽，不說無限抽、下一輪", /抽牌中/.test(seen) && !/無限抽・|下一輪/.test(seen), seen);
  });

  const shot = { id: "s1", status: "done", image: "/api/image?filename=a.png&type=output", seed: 1, width: 832, height: 1216, w: 832, h: 1216, positive: "1girl, " + Array.from({ length: 60 }, () => "smile").join(", "), rating: "general", mine: ["1girl"], drawn: ["smile", "long hair", "sky", "skirt", "shirt", "sitting", "indoors", "window", "chair", "book"].map((tag) => ({ tag, section: "pose" })), at: Date.now() };
  await test("成品詳情的大圖", { store: { "mochi.shots.v1": [shot] }, height: 620 }, async (page) => {
    await page.locator("#wall .shot").first().waitFor();
    await page.locator("#wall .shot img").first().click();
    await page.locator(".sd-image[data-pz]").waitFor();
    const r = await page.evaluate(async () => {
      const img = document.querySelector(".sd-image");
      let box = img.parentElement;
      while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      const top = img.getBoundingClientRect().top;
      const room = box ? Math.min(img.parentElement.offsetHeight - img.offsetHeight, box.scrollHeight - box.clientHeight) : 0;
      if (box) box.scrollTop = Math.min(room, 200);
      await new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)));
      return { position: getComputedStyle(img).position, room, scrolled: box?.scrollTop, moved: Math.round(top - img.getBoundingClientRect().top), pad: box ? parseFloat(getComputedStyle(box).paddingTop) : 0, head: top - (box?.getBoundingClientRect().top || 0) };
    });
    ok("成品詳情的大圖：往下捲時黏在畫面上", r.position === "sticky", JSON.stringify(r));
  });
  {
    let decks = ["甲", "乙"].map((name, i) => ({ id: "d" + i, name, tags: ["smile"], updatedAt: "2026-12-0" + (i + 1) }));
    let down = false;
    const routes = { "/api/decks": async (r) => {
      if (r.request().method() !== "POST") return r.fulfill(json({ ok: true, decks }));
      if (down) return r.abort("connectionrefused");
      const d = r.request().postDataJSON();
      decks = [d, ...decks.filter((x) => x.id !== d.id)];
      return r.fulfill(json({ ok: true, deck: d, decks }));
    } };
    for (const d of decks) routes["/api/decks/" + d.id] = async (r) => {
      if (r.request().method() === "DELETE") decks = decks.filter((x) => x.id !== d.id);
      return r.fulfill(json({ ok: true, deck: d, decks }));
    };
    await test("復原", { pool: ["1girl"], routes }, async (page) => {
      await page.locator('#pool-well .card[data-tag="1girl"]').waitFor();
      await page.evaluate(async () => (await import("./decks.js")).openDecks({ where: "合成池", has: () => true, current: () => ["smile"], apply() {}, zh: (t) => t }));
      await page.locator(".deck-del").first().waitFor();
      const undo = page.locator("#toast button");
      for (let left = 1; left >= 0; left--) {
        await page.locator(".deck-del").first().click();
        await page.waitForFunction((n) => document.querySelectorAll(".deck-del").length === n, left);
      }
      ok("復原：前提，兩組都刪掉了", decks.length === 0, JSON.stringify(decks));
      down = true;
      await undo.click();
      await page.waitForFunction(() => /復原不了/.test(document.getElementById("toast").textContent));
      ok("復原：沒連上時按鈕還在，可以再按", await undo.isVisible());
      down = false;
      await undo.click();
      await page.waitForFunction(() => document.querySelectorAll(".deck-del").length === 1);
      await page.waitForFunction(() => /刪掉了牌組/.test(document.getElementById("toast").textContent) && document.getElementById("toast").dataset.show === "true");
      await undo.click();
      await page.waitForFunction(() => document.querySelectorAll(".deck-del").length === 2);
      ok("復原：連刪兩組，兩組都救得回來", decks.map((d) => d.name).sort().join() === ["甲", "乙"].sort().join(), JSON.stringify(decks));
    });
  }

  await test("卡冊送牌過了半小時", { store: { "mochi.pool.handoff.v1": { tags: ["smile", "sky"], at: Date.now() - 3 * 3600e3, weights: {}, from: "book" } } }, async (page) => {
    await page.locator('#pool-well .card[data-tag="smile"]').waitFor();
    ok("卡冊送牌過了半小時：到墨池還在", (await poolTags(page)).join() === "sky,smile", JSON.stringify(await poolTags(page)));
  });

  {
    let down = true;
    let saved = ["hatsune miku"];
    const sent = [];
    await test("偏好角色沒存到", { path: "/book.html", store: { "mochi.fav.chars.synced": "1", "mochi.fav.chars.v1": ["hatsune miku"] }, routes: { "/api/fav-chars": async (r) => {
      if (r.request().method() !== "POST") return r.fulfill(json({ ok: true, saved: true, tags: saved }));
      if (down) return r.abort("connectionrefused");
      const b = r.request().postDataJSON();
      sent.push(b);
      saved = [...b.add, ...saved.filter((t) => !b.add.includes(t))];
      return r.fulfill(json({ ok: true, saved: true, tags: saved }));
    } } }, async (page) => {
      await page.waitForLoadState("networkidle");
      await page.evaluate(async () => (await import("./fav-chars.js")).favChars.add("yor briar"));
      await page.waitForFunction(() => /還沒存進伺服器/.test(document.getElementById("toast").textContent));
      ok("偏好角色沒存到：有說一聲", true);
      down = false;
      await page.waitForFunction(() => !localStorage.getItem("mochi.fav.chars.ops"));
      ok("偏好角色沒存到：連上之後自己補存", saved.includes("yor briar") && sent.length === 1, JSON.stringify({ saved, sent }));
    });
  }

  // 手機匯入工作流失敗：說明那行在最下面，以前看不到半個字。
  for (const lang of ["zh-Hant", "en"]) {
    await test(`手機匯入工作流失敗（${lang}）`, { width: 390, height: 780, touch: true, lang, routes: { "/api/workflows": (r) => (r.request().method() === "POST" ? r.fulfill(json({ ok: false, error: "這是一般 ComfyUI workflow，不是 API 格式。請在 ComfyUI 用「檔案 → 匯出工作流 (API)」再匯入。" }, 400)) : r.fulfill(json({ ok: true, items: [] }))) } }, async (page) => {
      await page.locator("#wf-pick-btn").waitFor({ state: "attached" });
      await page.evaluate(() => document.getElementById("wf-pick-btn").click());
      await page.locator("#wf-drop").waitFor();
      await sleep(700);
      await page.locator("#wf-file").setInputFiles({ name: "a.json", mimeType: "application/json", buffer: Buffer.from('{"nodes":[]}') });
      await page.waitForFunction(() => document.getElementById("wf-msg").dataset.kind === "err");
      await sleep(500);
      const r = await page.evaluate(() => {
        const n = document.getElementById("wf-msg"), b = n.getBoundingClientRect();
        const hit = document.elementFromPoint(b.left + 20, b.top + b.height / 2);
        return { text: n.textContent, top: b.top, bottom: b.bottom, h: innerHeight, seen: hit === n || n.contains(hit) };
      });
      ok(`手機匯入工作流失敗（${lang}）：說明在畫面裡`, r.top >= 0 && r.bottom <= r.h && r.seen, JSON.stringify(r));
      if (lang === "en") ok("英文版：伺服器的說明是英文", /regular ComfyUI workflow/.test(r.text) && !/[\u3400-\u9fff]/.test(r.text), r.text);
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/wf-${lang}.png` });
    });
  }

  // 特效（magic-fx.js）只能是裝飾：漸層模糊條以前佔了高度，字盒第一排牌被往下推、疊到下一排。
  for (const [path, grid] of [["/", "#lib-grid .card"], ["/fuse.html", "#case-scroll .card"]])
    await test(`特效不佔位 ${path}`, { path }, async (page) => {
      await page.locator(grid).first().waitFor();
      await page.locator(".mfx-pblur").first().waitFor({ state: "attached" });
      const r = await page.evaluate((grid) => {
        const tops = () => [...document.querySelectorAll(grid)].slice(0, 9).map((n) => Math.round(n.getBoundingClientRect().top * 10) / 10);
        const on = tops();
        const strips = [...document.querySelectorAll(".mfx-pblur")];
        for (const s of strips) s.style.setProperty("display", "none", "important");
        const off = tops();
        for (const s of strips) s.style.removeProperty("display");
        return { on, off };
      }, grid);
      ok(`特效不佔位 ${path}：有沒有模糊條，牌的位置都一樣`, r.on.length > 0 && JSON.stringify(r.on) === JSON.stringify(r.off), JSON.stringify(r));
    });
  // 手機的「回到頂端」：往下看牌時不蓋在牌上，往回捲才出來。
  await test("手機回到頂端", { path: "/book.html", width: 390, height: 844, touch: true }, async (page) => {
    await page.locator(".card").first().waitFor();
    const shown = () => page.evaluate(() => getComputedStyle(document.getElementById("mfx-top-btn")).visibility === "visible");
    const scroll = async (dy) => {
      for (let i = 0; i < 6; i++) {
        await page.evaluate((d) => scrollBy({ top: d, behavior: "instant" }), dy);
        await sleep(60);
      }
      await sleep(500);
    };
    await scroll(300);
    ok("手機回到頂端：往下捲時不出現", !(await shown()));
    await scroll(-60);
    ok("手機回到頂端：往上捲就出現", await shown());
  });
  // 瀏覽器對同一台主機最多 6 條連線：三個分頁各印兩張，第四頁要照樣打得開。
  printing = true;
  await test("三個分頁一起印", {}, async (page, c) => {
    const start = (p) => p.evaluate(async () => {
      const { createGenerator } = await import("./gen.js");
      globalThis.seenNotes = [];
      const g = createGenerator({ payload: () => ({}), update: (s) => seenNotes.push(s.note), idle() {} });
      g.enqueue({ positive: "a", seed: 1 });
      g.enqueue({ positive: "b", seed: 2 });
    });
    const pages = [page, await c.newPage(), await c.newPage()];
    for (const p of pages.slice(1)) await p.goto(origin + "/");
    for (const p of pages) await start(p);
    await sleep(2500);
    ok("三個分頁一起印：六張都送出去了，一直開著的不超過 4 條（加上輪流看一眼的）", live >= 4 && live <= 6, String(live));
    const four = await c.newPage();
    const t = Date.now();
    await four.goto(origin + "/book.html", { timeout: 10000 });
    await four.locator(".card").first().waitFor({ timeout: 10000 });
    ok("三個分頁一起印：第四頁打得開", true);
    console.log(`     第四頁 ${Date.now() - t} ms`);
    const notes = (await Promise.all(pages.map((p) => p.evaluate(() => seenNotes)))).flat();
    ok("三個分頁一起印：沒有誤報斷線", !notes.some((n) => /斷了|連不到|沒有回應/.test(n)), JSON.stringify([...new Set(notes)]));
  });
  printing = false;
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `\n${failed} failed` : "\nok");
process.exit(failed ? 1 : 0);
