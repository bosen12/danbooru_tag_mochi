// 剛打開時中間那一張預熱卡片（web6/warm-stage.js）和它的進度（engine-warm.js）。真的模組、假的 API，不開引擎、不生圖。
//   node scripts/test_mochi_warm_browser.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = (() => {
  const { homedir } = require("node:os");
  const tries = [process.env.PLAYWRIGHT_MODULE, "playwright", resolve(homedir(), ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright")].filter(Boolean);
  for (const name of tries) {
    try { return require(name); } catch {}
  }
  throw new Error("Playwright not found. Run: npm install --no-save playwright && npx playwright install chromium");
})();
const root = resolve(import.meta.dirname, ".."), frontend = existsSync(resolve(root, "web6/index.html")) ? "web6" : "web";
const TYPES = { ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2" };
const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width"><script src="/language.js"></script><link rel="stylesheet" href="/tokens.css"><link rel="stylesheet" href="/styles.css"></head>
<body><div class="ping" id="ping" data-ok="" style="position:fixed;top:12px;right:12px"><i></i><span>Comfy…</span></div><button id="mid" style="position:fixed;inset:20%">mid</button>
<script type="module" src="/i18n.js"></script><script type="module" src="/setup-panel.js"></script><script type="module">import { pingLoop } from "/ping.js"; pingLoop(() => {});</script></body></html>`;

// 每個情境自己的引擎時間表：敲門 knock 秒、開 total 秒（照這個速度走，slow 倍慢於預估）。
const plans = new Map();
function engine(plan) {
  const t = (Date.now() - plan.t0) / 1000 - plan.knock;
  if (t < 0) return { state: "knocking", progress: null };
  if (plan.found) return { state: "off", progress: null };
  if (t >= plan.total) return { state: plan.end, progress: null, error: plan.end === "failed" ? "內建引擎啟動失敗（結束碼 1），紀錄在 data/engine.log" : "" };
  const guess = plan.total / plan.slow, pct = Math.min(0.9, t / guess);
  return { state: "starting", progress: { pct, stage: pct < 0.6 ? "torch" : "nodes", eta: Math.max(guess - t, t * 0.25) } };
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const plan = plans.get((req.headers.cookie || "").match(/case=(\w+)/)?.[1] || url.searchParams.get("case"));
  const json = (o) => (res.setHeader("Content-Type", "application/json"), res.end(JSON.stringify(o)));
  if (url.pathname === "/") {
    res.setHeader("Set-Cookie", `case=${url.searchParams.get("case")}`);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.end(PAGE);
  }
  if (url.pathname === "/api/engine") return json({ ok: true, enabled: true, available: true, error: "", ...engine(plan) });
  if (url.pathname === "/api/ping") {
    const e = engine(plan);
    return json({ ok: e.state === "ready" || e.state === "off", base: "x", engine: { error: "", ...e, active: e.state === "ready" } });
  }
  if (url.pathname === "/api/setup") {
    const e = engine(plan), row = { id: "engine_warm", title: "內建引擎預熱" };
    const items = e.state === "starting" ? [{ ...row, state: "run", text: "載入生圖節點", progress: e.progress.pct }]
      : e.state === "failed" ? [{ ...row, state: "error", text: e.error }]
      : e.state === "ready" ? [{ ...row, state: "done", text: "開好了，可以生圖了", progress: 1 }] : [];
    return json({ ok: true, started: true, restart: false, active: e.state === "knocking" || e.state === "starting", items });
  }
  const name = decodeURIComponent(url.pathname).replace(/^\//, "");
  let file = resolve(root, frontend, name);
  if (!existsSync(file)) file = resolve(root, "web", name);
  if (!file.startsWith(root + sep)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.setHeader("Content-Type", TYPES[extname(file)] || "application/octet-stream");
    res.end(body);
  } catch { res.writeHead(404).end(); }
});
// 有些電腦的隨機埠會落在瀏覽器連不上的那一段：自己在低一點的範圍挑
await new Promise((ok, no) => {
  let left = 30;
  const go = () => server.listen(21000 + Math.floor(Math.random() * 20000), "127.0.0.1");
  server.on("error", (e) => (left-- ? go() : no(e))).on("listening", ok);
  go();
});
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
let failed = 0;

async function scene(name, plan, run, opts = {}) {
  const id = "c" + plans.size;
  plans.set(id, { knock: 0.8, total: 4, slow: 1, end: "ready", ...plan });
  const context = await browser.newContext({ colorScheme: "dark", locale: "zh-TW", viewport: { width: 1280, height: 800 }, ...opts });
  try {
    await context.route("https://**/*", (r) => r.abort());
    await context.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
    const page = await context.newPage(), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // 開著網路共用的 Windows 會隨機擋掉一段連線埠（ERR_NETWORK_ACCESS_DENIED）：不是網頁的錯，換一條再連
    for (let i = 0; ; i++) {
      plans.get(id).t0 = Date.now();
      try {
        await page.goto(`${origin}/?case=${id}`);
        break;
      } catch (e) {
        if (i >= 5 || !/NETWORK_ACCESS_DENIED/.test(e.message)) throw e;
        await page.waitForTimeout(700);
      }
    }
    errors.length = 0;
    await run(page, context, `${origin}/?case=${id}`);
    assert.deepEqual(errors, []);
    console.log("ok  ", name);
  } catch (e) {
    failed += 1;
    console.log("FAIL", name, "\n     ", e.message.split("\n").slice(0, 6).join(" | "));
  } finally {
    await context.close();
  }
}
const stage = (p) => p.locator(".warm-stage");
const gone = (p) => stage(p).waitFor({ state: "detached", timeout: 12000 });

const scenes = [
  ["從找 ComfyUI 到開好：都在中間，數字一格一格往前，最後收進燈號", {}, async (p) => {
    await p.waitForSelector('.warm-stage[data-stage="find"]');
    assert.notEqual(await p.locator("#ping").getAttribute("data-ok"), "0", "還在敲門：燈號先不亮紅叉");
    await p.waitForSelector('.warm-stage[data-stage="torch"]');
    const seen = await p.evaluate(async () => {
      const out = [];
      while (!document.querySelector('.warm-stage[data-stage="ready"]')) {
        const n = parseInt(document.querySelector(".warm-card .setup-title").textContent.match(/\d+/)?.[0]);
        if (n >= 0 && out.at(-1) !== n) out.push(n);
        await new Promise((r) => setTimeout(r, 16));
      }
      return out;
    });
    const steps = seen.slice(1).map((n, i) => n - seen[i]);
    assert.ok(steps.every((d) => d > 0), "不倒退 " + seen);
    // 每次最多走幾格（以前一跳 7～15 格）
    assert.ok(steps.every((d) => d <= 4), "不跳格 " + seen);
    assert.equal(await p.locator("#setup-panel").count(), 0, "角落不重複列");
    await gone(p);
    assert.equal(await p.locator("#setup-panel").count(), 0, "開好了，角落也不再冒出來");
    assert.equal(await p.evaluate(() => sessionStorage.getItem("mochi.warm.aside")), null);
  }],
  ["不擋滑鼠；一動手就讓到左下角，換頁也不再跳到中間", { total: 7 }, async (p, _c, url) => {
    await p.waitForSelector('.warm-stage[data-stage="torch"]');
    assert.equal(await p.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight * 0.465).id), "mid");
    await p.mouse.click(640, 372);
    await gone(p);
    await p.waitForSelector("#setup-panel .setup-meter");
    assert.match(await p.locator(".setup-title").textContent(), /內建引擎預熱中 \d+%/);
    await p.goto(url);
    await p.waitForSelector("#setup-panel .setup-meter");
    assert.equal(await stage(p).count(), 0);
  }],
  ["ComfyUI 敲到一半開好了：說一聲接上了就收走", { found: true, knock: 1.6 }, async (p) => {
    await p.waitForSelector('.warm-stage[data-stage="found"]');
    assert.ok((await stage(p).textContent()).includes("ComfyUI 接上了"));
    await gone(p);
    await p.waitForSelector('#ping[data-ok="1"]');
  }],
  ["比預估慢兩倍：一直在動、停在 98% 以前", { total: 5, slow: 2 }, async (p) => {
    await p.waitForSelector('.warm-stage[data-stage="nodes"]');
    const at = () => p.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector(".warm-card .setup-bar i")).transform).e);
    let last = await at();
    for (let i = 0; i < 4; i++) {
      await p.waitForTimeout(350);
      const y = await at();
      assert.ok(y > last + 0.2 && y < 0, `進度條還在往前 ${last} → ${y}`);
      last = y;
    }
    assert.ok(+((await p.locator(".warm-card .setup-title").textContent()).match(/\d+/)[0]) <= 98);
  }],
  ["開不起來：中間收走，原因寫在左下角", { total: 2.5, end: "failed" }, async (p) => {
    await p.waitForSelector('.warm-stage[data-stage="torch"]');
    await gone(p);
    await p.waitForSelector('#setup-panel [data-state="error"]');
    assert.match(await p.locator("#setup-panel").innerText(), /結束碼 1/);
  }],
  ["減少動態：進度條照數字換，沒有任何動畫在跑", { total: 5 }, async (p) => {
    await p.waitForSelector('.warm-stage[data-stage="torch"]');
    const top = () => p.locator(".warm-card .setup-bar i").evaluate((n) => n.style.transform);
    const first = await top();
    assert.equal(await stage(p).evaluate((n) => n.getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSTransition)).length), 0);
    await p.waitForTimeout(600);
    assert.notEqual(await top(), first);
  }, { reducedMotion: "reduce" }],
  ["手機：讓開時收進燈號，整頁不會往下推", { total: 7 }, async (p) => {
    await p.waitForSelector('.warm-stage[data-stage="torch"]');
    await p.touchscreen.tap(190, 600);
    await gone(p);
    await p.waitForTimeout(900);
    assert.equal(await p.locator("#setup-panel").count(), 0);
    assert.match(await p.locator("#ping .ping-pct").textContent(), /\d+%/);
  }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
  ["英文版沒有漏翻", { total: 5 }, async (p) => {
    await p.waitForSelector('.warm-stage[data-stage="find"]');
    const text = () => stage(p).evaluate((n) => n.textContent);
    assert.doesNotMatch(await text(), /[\u3400-\u9fff]/);
    await p.waitForSelector('.warm-stage[data-stage="nodes"]');
    await p.waitForTimeout(500);
    assert.doesNotMatch(await text(), /[\u3400-\u9fff]/);
    await p.waitForSelector('.warm-stage[data-stage="ready"]');
    await p.waitForTimeout(500);
    assert.doesNotMatch(await text(), /[\u3400-\u9fff]/);
  }, { locale: "en-US" }],
];
try {
  // 兩個兩個跑：都在等時間，但一次開太多會搶到掉格
  for (let i = 0; i < scenes.length; i += 2) await Promise.all(scenes.slice(i, i + 2).map((s) => scene(...s)));
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `\n${failed} failed` : "\nok");
process.exit(failed ? 1 : 0);
