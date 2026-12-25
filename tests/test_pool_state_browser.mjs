// 合成池、廢字簍、打字模式的狀態不會互相蓋掉（2026-12-24 深度檢查）。真的開網頁、API 全是假資料：不碰 data/、不連 ComfyUI。
// 失敗就多跑一次：這台電腦偶爾會擋本機埠。
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
const require = createRequire(import.meta.url);
const { chromium } = (() => {
  for (const p of [process.env.PLAYWRIGHT_MODULE, 'playwright', resolve(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')].filter(Boolean)) {
    try { return require(p); } catch {}
  }
  throw new Error('Install Playwright or set PLAYWRIGHT_MODULE');
})();
const root = resolve(import.meta.dirname, '..');
const frontend = existsSync(resolve(root, 'web6/index.html')) ? 'web6' : 'web';
const custom = { id: 'c1', name: '我的牌', rating: 'general', members: [{ tag: 'blue eyes', w: 1 }], extra: [], face: null, updatedAt: 1 };
const gens = [];
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/gen') { gens.push(1); return res.writeHead(503).end(); }
    // 自製牌慢慢才讀回來：跟真的一樣，切語言那時牌庫裡還沒有它。
    if (url.pathname === '/api/custom-cards') await new Promise((r) => setTimeout(r, 400));
    const data = {
      '/api/ping': { ok: false }, '/api/gen/active': { ok: true, jobs: [] }, '/api/custom-cards': { ok: true, cards: [custom] },
      '/api/recipes': { ok: true, items: [] }, '/api/decks': { ok: true, decks: [] }, '/api/usage': { counts: {}, mine: {}, last: {} },
      '/api/lora-push': { version: 0 }, '/api/workflows': { ok: true, items: [] }, '/api/checkpoints': { items: [] }, '/api/loras': { items: [], categories: [] },
      '/api/discord/config': { ok: true, configured: false, enabled: false, mode: 'webhook' },
      '/api/sampling': { ok: true, base: { steps: 28, cfg: 5, sampler_name: 'euler', scheduler: 'normal' }, hires: { fast: {}, deep: {} } },
    }[url.pathname] || { ok: true, items: [] };
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(data));
  }
  const name = decodeURIComponent(url.pathname).replace(/^\//, '') || 'index.html';
  let file = resolve(root, frontend, name);
  if (!existsSync(file)) file = resolve(root, 'web', name);
  if (!file.startsWith(root + sep)) return res.writeHead(403).end();
  try {
    res.setHeader('Content-Type', ({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' })[extname(file)] || 'application/octet-stream');
    res.end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
let failed = 0;
const errors = [];
async function open(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(origin + '/?debug');
  await page.waitForFunction(() => window.mochi?.lib?.() && document.querySelector('#lib-grid .card'));
  return page;
}
const jobs = [];
const check = (...a) => jobs.push(a);
async function run(name, fn, opts = {}) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'zh-TW', reducedMotion: 'reduce', ...opts });
  await context.addInitScript(() => { if (location.protocol === 'http:') { localStorage.setItem('mochi.tour.seen.v1', 'true'); if (!localStorage.getItem('mochi.language.v1')) localStorage.setItem('mochi.language.v1', 'zh-Hant'); } });
  try { await fn(context); console.log('ok  ', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n    ', String(e.message).split('\n').slice(0, 6).join('\n     ')); }
  finally { await context.close(); }
}
const pool = (p) => p.evaluate(() => [...mochi.pool]);
const bans = (p) => p.evaluate(() => [...mochi.bans]);
const pin = (p, ...tags) => p.evaluate((l) => l.forEach((t) => mochi.pin(t)), tags);

check('兩個分頁：在一頁放牌，不會沖掉另一頁剛封鎖的字', async (c) => {
  const a = await open(c), b = await open(c);
  await a.evaluate(() => mochi.ban('hat'));
  await b.waitForFunction(() => mochi.bans.has('hat'));
  await pin(b, 'red hair');
  await b.evaluate(() => mochi.ban('sword'));
  await a.waitForFunction(() => mochi.bans.has('sword'));
  assert.deepEqual((await bans(a)).sort(), ['hat', 'sword']);
  assert.deepEqual(await a.evaluate(() => JSON.parse(localStorage.getItem('mochi.bans.v1')).sort()), ['hat', 'sword']);
  // 一頁封鎖的牌正在另一頁的合成池裡：池子不動。
  await a.evaluate(() => mochi.ban('red hair'));
  await b.waitForTimeout(150);
  assert.ok((await pool(b)).includes('red hair'));
  await pin(b, 'smile');
  assert.ok(await a.evaluate(() => mochi.bans.has('red hair')), '那頁封鎖的還在');
});

check('廢字簍存不進去（儲存空間滿了）：這一頁照用，不會自己放出來', async (c) => {
  const p = await open(c);
  await p.evaluate(() => { const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'mochi.bans.v1') throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); }; });
  await p.evaluate(() => mochi.ban('hat'));
  await pin(p, 'red hair', 'smile');
  assert.deepEqual(await bans(p), ['hat']);
});

check('打字模式 Ctrl+Z：只退打字的，不動之後放的牌和封鎖的字', async (c) => {
  const p = await open(c);
  const mode = (m) => p.locator(`#pool-mode-seg [data-mode="${m}"]`).click();
  const type = async (t) => { await p.locator('.pt-input').fill(t); await p.keyboard.press('Enter'); await p.waitForFunction((x) => mochi.pool.has(x), t); };
  await mode('type');
  await type('red hair');
  await type('smile');
  await p.locator('.pt-input').press('Control+z');
  assert.deepEqual(await pool(p), ['red hair'], '平常照樣退得了');
  await mode('cards');
  await pin(p, 'hat');
  await p.evaluate(() => mochi.ban('sword'));
  await mode('type');
  await p.locator('.pt-input').press('Control+z');
  assert.deepEqual((await pool(p)).sort(), ['hat', 'red hair']);
  assert.deepEqual(await bans(p), ['sword']);
  await type('smile');
  await p.locator('.pt-input').press('Control+z');
  assert.deepEqual((await pool(p)).sort(), ['hat', 'red hair'], '之後新打的照樣退得了');
});

check('打字模式：聯想選單浮在上面，底下的抽牌鈕不會被推下去，整張選單也不會被裁掉', async (c) => {
  const p = await open(c);
  await p.locator('#pool-mode-seg [data-mode="type"]').click();
  await p.locator('.pt-input').click();
  await p.waitForTimeout(300);
  const top = () => p.evaluate(() => Math.round(document.querySelector('#go-bar .btn-primary').getBoundingClientRect().top + scrollY));
  const before = await top();
  await p.keyboard.type('s');
  await p.locator('.pt-menu-item').first().waitFor();
  assert.equal(await top(), before);
  // 每一項的正中央點下去都是它自己。
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.pt-menu-item')].filter((b) => { const r = b.getBoundingClientRect(); return !b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }).map((b) => b.textContent)), []);
  await p.locator('.pt-menu-item').last().click();
  assert.equal(await p.evaluate(() => document.querySelector('.pool').classList.contains('is-menu-open')), false);
});

check('切換中英文：合成池裡的自製牌還在', async (c) => {
  const p = await open(c);
  await p.waitForFunction(() => mochi.lib().byTag.has('custom:c1'));
  await pin(p, 'custom:c1', 'red hair');
  const before = (await pool(p)).sort();
  assert.ok(before.includes('custom:c1'));
  await p.evaluate(() => { const s = [...document.querySelectorAll('select')].find((n) => [...n.options].some((o) => o.value === 'zh-Hant')); s.value = 'en'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.waitForFunction(() => document.documentElement.lang === 'en' && window.mochi?.lib?.()?.byTag.has('custom:c1'));
  await p.waitForTimeout(200);
  assert.deepEqual((await pool(p)).sort(), before);
});

check('自由詞跟著池子：換房間回來還在、切語言還在，重新整理一起清空', async (c) => {
  const p = await open(c);
  const ready = () => p.waitForFunction(() => window.mochi?.lib?.() && document.querySelector('#lib-grid .card'));
  const free = () => p.evaluate(() => JSON.parse(sessionStorage.getItem('mochi.poolFreeTerms.v1') || '[]'));
  const pinned = () => p.locator('#pin-text').textContent();
  await pin(p, 'red hair');
  await p.locator('#pool-mode-seg [data-mode="type"]').click();
  await p.locator('.pt-input').fill('zzqqcustom');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => sessionStorage.getItem('mochi.poolFreeTerms.v1'));
  const away = async () => { await p.goto(origin + '/book.html'); await p.goto(origin + '/?debug'); await ready(); };
  await away();
  assert.match(await pinned(), /zzqqcustom/, '換房間回來');
  await p.evaluate(() => { const s = [...document.querySelectorAll('select')].find((n) => [...n.options].some((o) => o.value === 'zh-Hant')); s.value = 'en'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.waitForFunction(() => document.documentElement.lang === 'en' && window.mochi?.lib?.() && document.querySelector('#lib-grid .card'));
  assert.match(await pinned(), /zzqqcustom/, '切語言');
  await p.reload();
  await ready();
  assert.deepEqual([await pool(p), await free()], [[], []], '重新整理');
  await away();
  assert.deepEqual([await pool(p), await free()], [[], []], '重新整理後再換房間回來');
});

check('自製牌帶到疊印台：攤開成裡面的牌，詞庫外的字也找得到', async (c) => {
  const p = await open(c);
  await p.waitForFunction(() => mochi.lib().byTag.has('custom:c1'));
  await pin(p, 'custom:c1', 'red hair');
  await p.locator('#pool-to-fuse').click();
  await p.waitForURL(/fuse\.html/);
  await p.locator('#registers .card[data-tag="blue eyes"]').first().waitFor({ state: 'attached' });
  const got = await p.evaluate(async () => ({ custom: document.querySelectorAll('#registers .card[data-tag^="custom:"]').length, seen: sessionStorage.getItem('mochi.fuse.customs.v1') || JSON.stringify(Object.entries(sessionStorage)) }));
  assert.equal(got.custom, 0);
  assert.ok(got.seen.includes('custom:c1'), '詞庫外的字要靠它找回來');
});

check('貼上換成之後才封鎖的牌：按復原不會放出來', async (c) => {
  const p = await open(c);
  await pin(p, 'red hair', 'smile');
  await p.locator('#pool-paste').click();
  await p.locator('.sheet textarea').fill('hat, sword');
  await p.locator('.sheet .btn-primary').click();
  await p.waitForFunction(() => mochi.pool.has('sword') && !mochi.pool.has('red hair'));
  await p.evaluate(() => mochi.ban('smile'));
  await p.locator('.toast button', { hasText: '復原' }).first().click();
  await p.waitForFunction(() => mochi.pool.has('red hair'));
  assert.deepEqual(await pool(p), ['red hair']);
  assert.deepEqual(await bans(p), ['smile']);
});

check('LoRA 視窗開著：背後的浮動抽牌列一直鎖著，關掉才放開', async (c) => {
  const p = await open(c);
  await pin(p, 'smile');
  await p.waitForFunction(() => document.querySelector('#go-float[data-show="true"]'), null, { timeout: 5000 });
  await p.locator('button[title^="選 LoRA"]').first().click();
  await p.waitForFunction(() => document.querySelector('#go-float').inert);
  await pin(p, 'red hair'); // 會重畫浮動列
  await p.waitForTimeout(100);
  assert.equal(await p.evaluate(() => document.querySelector('#go-float').inert), true);
  for (let i = 0; i < 25; i++) {
    await p.keyboard.press('Tab');
    assert.ok(!(await p.evaluate(() => !!document.activeElement?.closest('#go-float'))), `第 ${i + 1} 下 Tab 走到背後了`);
  }
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => { const f = document.querySelector('#go-float'); return f.dataset.show !== 'true' || !f.inert; });
  assert.equal(gens.length, 0);
}, { viewport: { width: 1366, height: 520 } }); // 矮一點：主按鈕在畫面外，浮動列才會浮出來

check('清空很多張再復原：兩秒內全部看得到', async (c) => {
  const p = await open(c);
  await p.evaluate(() => { let n = 0; for (const card of mochi.lib().cards) { if (n >= 55) break; if (card.custom || card.gate !== 'any' || mochi.pool.has(card.tag)) continue; mochi.pin(card.tag); n = mochi.pool.size; } });
  const n = (await pool(p)).length;
  assert.ok(n >= 40, `只放了 ${n} 張`);
  await p.waitForTimeout(1200);
  await p.locator('#pool-clear').click();
  await p.waitForFunction(() => !mochi.pool.size);
  await p.waitForTimeout(500);
  const t0 = Date.now();
  await p.locator('.toast button', { hasText: '復原' }).first().click();
  await p.waitForFunction((k) => { const s = [...document.querySelectorAll('#pool-well .pool-slot')]; return s.length === k && s.every((x) => x.style.visibility !== 'hidden'); }, n, { polling: 50 });
  const ms = Date.now() - t0;
  assert.ok(ms < 2000, `${ms} ms`);
  assert.equal((await pool(p)).length, n);
}, { reducedMotion: 'no-preference' });

// 兩個兩個同時跑；命令列給字就只跑名字裡有那個字的。
const todo = jobs.filter(([n]) => !process.argv[2] || n.includes(process.argv[2]));
await Promise.all([0, 1].map(async () => { while (todo.length) await run(...todo.shift()); }));
await browser.close();
server.close();
assert.deepEqual(errors, []);
if (failed) process.exit(1);
console.log('pool state: passed');
