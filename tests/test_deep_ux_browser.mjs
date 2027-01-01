// 深度檢查第二批的操作改善，真的頁面＋假的 API（不連 ComfyUI、Discord，/api/gen、/api/interrupt 一律擋）：
//   照這張再印（作品冊、日誌 → 墨池：牌、時代、種子、模型）、手機的「⋯」、牌名籤開卡冊、
//   手機卡冊往上滑的小工具列、成品詳情「換掉這張重抽」、疊印台影子「換一張」、試印摘要略過釘住的牌。
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
const require = createRequire(import.meta.url);
const { chromium } = (() => {
  for (const p of [process.env.PLAYWRIGHT_MODULE, 'playwright', resolve(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')].filter(Boolean)) {
    try { return require(p); } catch {}
  }
  throw new Error('Install Playwright or set PLAYWRIGHT_MODULE');
})();
const root = resolve(import.meta.dirname, '..');
const frontend = existsSync(resolve(root, 'web6/index.html')) ? 'web6' : 'web';
const out = process.env.BROWSER_RESULTS_DIR || await mkdtemp(resolve(tmpdir(), 'mochi-deep-ux-'));
await mkdir(out, { recursive: true });
const svg = (fill) => `<svg xmlns="http://www.w3.org/2000/svg" width="832" height="1216"><rect width="832" height="1216" fill="${fill}"/></svg>`;
const now = new Date().toISOString();
const work = {
  id: 'w-fixture', name: '紅髮・和服', rating: 'general', era: 'edo', seed: 4242, width: 832, height: 1216,
  positive: '1girl, inkwashstyle, zigzag moon gate, red hair, kimono, standing, street, sfw, general, masterpiece, best quality, amazing quality', pinned: ['red hair'],
  checkpoint: 'beta.safetensors', loras: [{ folder: 'loras', file: 'inkwash.safetensors', strength: 0.7, trigger: 'inkwashstyle' }],
  image: { file: 'fixture.png' }, createdAt: now,
};
const logEntry = {
  t: 'gen', id: 'job-fixture', at: Date.now(), ms: 9000, origin: 'mochi', kind: 'gen', ok: true, era: 'mixed',
  positive: '1girl, blonde hair, school uniform, sitting, classroom', seed: 777, width: 832, height: 1216,
  ckpt: 'alpha.safetensors', loras: [], rating: 'general', image: '/api/image?filename=log.png&type=output',
};
const blocked = [];
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/recipes/files/') || url.pathname === '/api/image') {
    res.setHeader('Content-Type', 'image/svg+xml');
    return res.end(svg(url.pathname === '/api/image' ? '#6a7f96' : '#a3655a'));
  }
  if (url.pathname.startsWith('/api/')) {
    const data = {
      '/api/ping': { ok: true }, '/api/gen/active': { ok: true, jobs: [] },
      '/api/recipes': { ok: true, items: [work] }, '/api/decks': { ok: true, decks: [] },
      '/api/genlog': { ok: true, items: [logEntry], more: false, total: 1 },
      '/api/usage': { counts: { 'red hair': 3, kimono: 2 }, mine: {}, last: {} }, '/api/lora-push': { version: 0 },
      '/api/discord/config': { ok: true, configured: false, enabled: false, mode: 'webhook' },
      '/api/workflows': { ok: true, items: [] },
      '/api/checkpoints': { items: [{ ckpt_name: 'alpha.safetensors', file: 'alpha.safetensors', title: 'Alpha' }, { ckpt_name: 'beta.safetensors', file: 'beta.safetensors', title: 'Beta' }], current: 'alpha.safetensors' },
      '/api/loras': { items: [{ folder: 'loras', file: 'inkwash.safetensors', name: 'inkwash', title: 'Ink Wash', trainedWords: ['inkwashstyle'] }], categories: [] },
      '/api/complete': { available: true, items: ['outdoors', 'blush', 'geta', 'tree', 'sky'].map((tag) => ({ tag })) },
      '/api/sampling': { ok: true, base: { steps: 28, cfg: 5, sampler_name: 'euler', scheduler: 'normal' }, hires: { fast: {}, deep: {} } },
    }[url.pathname] || { ok: true, items: [] };
    res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(data));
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
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
const errors = [];
async function newPage(viewport, extra = {}) {
  const context = await browser.newContext({ colorScheme: "dark",  viewport, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'], ...extra });
  // 生圖、中斷一律擋：測試絕不送東西給 ComfyUI。
  await context.route(/\/api\/(gen|gen\/cancel|interrupt)(\?|$)/, (route) => {
    blocked.push(route.request().url());
    return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'blocked in test' }) });
  });
  await context.addInitScript(() => localStorage.setItem('mochi.tour.seen.v1', 'true'));
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.message));
  return { context, page };
}
const contexts = [];
const timings = {};
const shot = async (page, name) => page.screenshot({ path: resolve(out, name), fullPage: false });
try {
  /* ---------- 1. 作品冊：照這張再印 → 墨池套好牌、時代、種子，問要不要換模型 ---------- */
  {
    const { context, page } = await newPage({ width: 1440, height: 960 });
    contexts.push(context);
    // 抽了沒印的成品不存檔，要從 window.mochi（?debug）讀：交牌過去的網址沒帶，開頁前先補上。
    await context.addInitScript(() => { if (location.pathname === '/' && !location.search) history.replaceState(null, '', '/?debug'); });
    const atMochi = (url) => url.pathname === '/';
    // 最容易多塞牌的設定：AI補牌開著、每段都要補，池裡還留著上次打的自由詞、自由詞開關關著。
    await page.goto(origin + '/?debug');
    await page.waitForFunction(() => window.mochi?.lib());
    await page.evaluate(() => {
      localStorage.setItem('mochi.settings.v1', JSON.stringify({ ...window.mochi.settings, rating: 'general', n: 2, counts: { feature: 3, clothing: 3, pose: 2, env: 3 } }));
      localStorage.setItem('mochi.ui.v1', JSON.stringify({ autoAiFill: true, autoAiFillN: 5, autoAiFillOrder: 'ai' }));
      localStorage.setItem('mochi.poolFree.v1', 'false');
      sessionStorage.setItem('mochi.poolFreeTerms.v1', JSON.stringify(['old leftover words']));
    });
    await page.goto(origin + '/album.html');
    await page.locator('.album-tile').first().click();
    const again = page.locator('.sheet-foot .btn-primary');
    assert.equal(await again.innerText(), '照這張再印', 'primary action reprints the work');
    const chips = page.locator('.album-detail a.album-chip');
    assert.ok(await chips.count() >= 4, 'card names are clickable chips');
    assert.match(await page.locator('.album-facts').innerText(), /inkwash 0\.7/, 'LoRA name and strength, not [object Object]');
    assert.equal(await chips.first().getAttribute('href'), 'book.html#card=red%20hair', 'your pinned card comes first');
    assert.equal(await page.locator('.sheet-foot .foot-more-btn').count(), 0, 'desktop keeps every action in the row');
    assert.ok(await page.locator('.sheet-foot').getByText('只帶你選的牌').isVisible());
    await shot(page, 'album-detail-desktop.png');
    const a0 = Date.now();
    await again.click();
    await page.waitForURL(atMochi);
    await page.locator('#recipe-note').waitFor();
    timings.reprintToNoteMs = Date.now() - a0;
    const pool = await page.locator('#pool-well .card[data-tag]').evaluateAll((n) => n.map((x) => x.dataset.tag));
    for (const tag of ['red hair', 'kimono', 'standing', 'street']) assert.ok(pool.includes(tag), `pool has ${tag}`);
    const state = await page.evaluate(() => ({ s: JSON.parse(localStorage.getItem('mochi.settings.v1')), seed: JSON.parse(localStorage.getItem('seedControl.v1')) }));
    assert.deepEqual(state.s.eras, ['edo'], 'era follows the work');
    assert.deepEqual([state.s.width, state.s.height], [832, 1216], 'size follows the work');
    assert.equal(state.s.eraMix, false);
    assert.deepEqual(state.seed, { mode: 'fixed', value: 4242 }, 'seed is fixed to the work');
    const note = await page.locator('#recipe-note').innerText();
    assert.match(note, /照這張再印/);
    assert.match(note, /種子固定 4242/);
    // 檔名換成清單上的名字（LoRA 的檔名常是亂碼）。
    await page.waitForFunction(() => /這張用 Beta＋Ink Wash/.test(document.querySelector('#recipe-note')?.textContent || ''));
    await shot(page, 'mochi-recipe-note.png');
    await page.getByRole('button', { name: '換成這組模型' }).click();
    await page.waitForFunction(() => localStorage.getItem('yz-ckpt') === 'beta.safetensors');
    await page.waitForFunction(() => /Ink Wash/.test(document.querySelector('#lora-pick-btn')?.textContent || ''));
    // 便條在畫面上（以前在二十幾張牌底下），換好模型也不自己收：開著＝照那張印。
    const box = await page.locator('#recipe-note').boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= 960, 'note is on screen');
    assert.match(await page.locator('#recipe-note').innerText(), /詞庫沒有的字也帶來了：zigzag moon gate/);
    // 照這張抽：跟原來一字不差（引擎、AI補牌不多補，舊的自由詞不混進來，觸發詞只有一次）。
    const words = () => page.evaluate(() => window.mochi.shots.map((s) => s.positive.split(',').map((x) => x.trim())));
    const drawOnly = page.locator('#go-bar').getByText('只抽牌', { exact: true });
    await drawOnly.click();
    await page.waitForFunction(() => window.mochi.shots.length > 0);
    const made = await words();
    assert.equal(made.length, 1, 'same cards and seed: one image, not two copies');
    assert.deepEqual(made[0], work.positive.split(', '), 'reprint has exactly the original words, in order');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('mochi.ui.v1')).autoAiFill), true, 'the AI fill switch is untouched');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('mochi.settings.v1')).counts.env), 3, 'the per-section counts are untouched');
    // 送去印的那一份也一字不差，而且叫伺服器不要改寫。
    const sent = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/gen');
    await page.locator('#go-bar .btn-primary').first().click();
    const body = (await sent).postDataJSON();
    assert.equal(body.positive, work.positive, 'the request carries the original prompt');
    assert.equal(body.keepPrompt, true, 'the server is told not to rewrite it');
    await page.waitForFunction(() => window.mochi.shots.length === 2);
    // 收起便條：恢復平常的抽法。
    await page.locator('.recipe-note-x').click();
    await page.locator('#recipe-note').waitFor({ state: 'detached' });
    await drawOnly.click();
    await page.waitForFunction(() => window.mochi.shots.length === 4);
    const usual = (await words())[0];
    assert.ok(usual.length > made[0].length, 'closing the note draws as usual again');
    assert.ok(!usual.includes('sfw') && usual.indexOf('general') < usual.indexOf('masterpiece') - 1, 'a normal draw uses the current rating style');
    assert.equal(await page.evaluate(() => !!window.mochi.shots[0].keepPrompt), false, 'a normal draw lets the server write the rating');
    // 原本打的自由詞按「復原」拿得回來，便條跟著收。
    await page.goto(origin + '/album.html');
    await page.evaluate(() => sessionStorage.setItem('mochi.poolFreeTerms.v1', JSON.stringify(['old leftover words'])));
    await page.locator('.album-tile').first().click();
    await page.locator('.sheet-foot .btn-primary').click();
    await page.waitForURL(atMochi);
    await page.locator('#toast .toast-action').click();
    await page.locator('#recipe-note').waitFor({ state: 'detached' });
    assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem('mochi.poolFreeTerms.v1'))), ['old leftover words'], 'undo brings the free words back');
    await context.close();
  }
  /* ---------- 2. 日誌：照這張再印（混合時代）；手機底部只有主鈕＋⋯ ---------- */
  {
    const { context, page } = await newPage({ width: 390, height: 844 }, { hasTouch: true, isMobile: true });
    contexts.push(context);
    await page.goto(origin + '/album.html');
    await page.locator('.album-tile').first().click();
    const foot = page.locator('.sheet-foot');
    assert.equal(await foot.locator(':scope > *').count(), 2, 'phone: primary + more');
    assert.equal(await foot.locator(':scope > .btn-primary').innerText(), '照這張再印');
    await foot.locator('.foot-more-btn').click();
    const items = await page.locator('.foot-more-menu > *').evaluateAll((n) => n.map((x) => x.textContent.trim()));
    assert.deepEqual(items, ['只帶你選的牌', '做成自製牌', '複製提示詞', '開原圖', '從作品冊拿掉']);
    await shot(page, 'album-detail-phone-more.png');
    const del = page.locator('.foot-more-menu .album-del');
    await del.click();
    assert.equal(await page.locator('.foot-more-menu').isVisible(), true, 'armed delete keeps the menu open for the second press');
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('.foot-more-menu').evaluate(n => n.hidden && n.inert), 'Escape disables the menu immediately');
    await page.locator('.foot-more-menu').waitFor({state:'hidden',timeout:1500});
    await page.keyboard.press('Escape');
    await page.goto(origin + '/album.html?tab=log');
    await page.locator('.log-row').first().click();
    assert.equal(await page.locator('.sheet-foot > .btn-primary').innerText(), '照這張再印');
    assert.ok(await page.locator('.album-detail a.album-chip[href="book.html#card=blonde%20hair"]').count(), 'log chips link to the card book');
    await page.locator('.sheet-foot > .btn-primary').click();
    await page.waitForURL(origin + '/');
    await page.locator('#recipe-note').waitFor();
    const s = await page.evaluate(() => JSON.parse(localStorage.getItem('mochi.settings.v1')));
    assert.equal(s.eraMix, true, 'mixed era stays mixed');
    assert.match(await page.locator('#recipe-note').innerText(), /時代：混合/);
    await shot(page, 'mochi-recipe-note-phone.png');
    await context.close();
  }
  /* ---------- 3. 牌名籤 → 卡冊打開那張；4. 手機卡冊往上滑的小工具列 ---------- */
  {
    const { context, page } = await newPage({ width: 390, height: 844 }, { hasTouch: true, isMobile: true });
    contexts.push(context);
    await page.goto(origin + '/book.html#card=red%20hair');
    await page.locator('.sheet h2').filter({ hasText: '紅髮' }).waitFor();
    assert.equal(new URL(page.url()).hash, '', '#card is removed after opening');
    await shot(page, 'book-card-from-hash.png');
    await page.keyboard.press('Escape');
    await page.locator('.overlay').waitFor({ state: 'detached' });
    // 關掉詳情時焦點交回那張牌、頁面平滑捲過去：等它停下來再自己捲（2026-11-20：以前沒等，
    // 還在跑的平滑捲動蓋掉下面的 scrollTo，看起來像頂欄沒冒出來，這支一直紅在這裡）。
    const settle = () => page.waitForFunction(() => new Promise((r) => {
      let last = scrollY, same = 0;
      const check = () => (scrollY === last ? ++same : ((last = scrollY), (same = 0)), same >= 6 ? r(true) : requestAnimationFrame(check));
      requestAnimationFrame(check);
    }), null, { timeout: 5000 }).catch(() => {});
    await settle();
    const mini = page.locator('#book-mini');
    // 往下捲一段再往上滑一點：頂欄冒出來，小工具列接在底下。
    const peek = async (y) => {
      const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      // 換排序、花色之後頁面也會自己平滑捲動：先等它停。
      await settle();
      // 牌格可能比 y 矮（排序、篩選之後）：從捲得到的最底往上滑。
      const low = await page.evaluate((y) => Math.min(y + 400, document.documentElement.scrollHeight - innerHeight), y);
      await page.evaluate((v) => scrollTo(0, v), low);
      await frames();
      await page.evaluate((v) => scrollTo(0, v), low - 300);
      await frames();
      await page.waitForFunction(() => document.querySelector('#book-mini').dataset.show === 'true', null, { timeout: 3000 }).catch(async () => {
        throw new Error('mini toolbar did not show: ' + JSON.stringify(await page.evaluate(() => ({ y: scrollY, h: document.documentElement.scrollHeight, mast: document.documentElement.dataset.mast, tools: document.querySelector('#book-tools').getBoundingClientRect().bottom }))));
      });
    };
    assert.equal(await mini.getAttribute('data-show'), 'false');
    await page.evaluate(() => scrollTo(0, 1500));
    await page.waitForTimeout(80);
    await page.evaluate(() => scrollTo(0, 3000));
    await page.waitForTimeout(120);
    assert.equal(await mini.getAttribute('data-show'), 'false', 'scrolling down keeps it away');
    await page.evaluate(() => scrollTo(0, 2900));
    await page.waitForTimeout(120);
    assert.equal(await mini.getAttribute('data-show'), 'true', 'scrolling up brings the toolbar back');
    const box = await mini.locator('.book-mini-in').boundingBox();
    assert.equal(Math.round(box.height), 44, 'toolbar is 44px');
    const mastBox = await page.locator('.mast').boundingBox();
    await page.waitForTimeout(400);
    const placed = await mini.boundingBox();
    assert.ok(Math.abs(placed.y - (mastBox.y + mastBox.height)) <= 2, `toolbar hangs right under the peeking header (${placed.y} vs ${mastBox.y + mastBox.height})`);
    await shot(page, 'book-mini-toolbar.png');
    await mini.locator('[data-menu="sort"]').click();
    await mini.locator('.book-mini-item').filter({ hasText: '少到多' }).click();
    assert.match(await page.locator('#book-sort [aria-checked="true"]').innerText(), /少到多/, 'mini sort drives the real sort');
    await peek(2900);
    await mini.locator('[data-menu="suit"]').click();
    await mini.locator('.book-mini-item').filter({ hasText: '髮色' }).first().click().catch(async () => mini.locator('.book-mini-item').nth(2).click());
    assert.notEqual(await page.locator('#book-suits [aria-pressed="true"]').innerText(), '全部', 'mini suit drives the real suit tabs');
    await peek(1200);
    assert.equal(await mini.locator('.book-mini-clear').isVisible(), true, 'clear shows when filtered');
    await shot(page, 'book-mini-filtered.png');
    await mini.locator('.book-mini-clear').click();
    assert.match(await page.locator('#book-suits [aria-pressed="true"]').innerText(), /全部/, 'clear resets the suit');
    await page.setViewportSize({ width: 1280, height: 900 });
    assert.equal(await mini.isVisible(), false, 'desktop never shows the mini toolbar');
    await context.close();
  }
  /* ---------- 2b. 墨池成品詳情：點抽到的牌 → 換掉這張重抽 ---------- */
  {
    const { context, page } = await newPage({ width: 1440, height: 960 });
    contexts.push(context);
    await page.goto(origin + '/');
    await page.locator('.quick-starters [data-starter]').first().waitFor();
    const before = await page.evaluate(async () => {
      const S = await import('./store.js'), E = await import('./engine.js'), D = await import('./draw-with-seed.js');
      const data = await (await fetch('./lexicon.json')).json();
      const lex = E.indexLexicon(data);
      const settings = E.sanitizeSettings({ rating: 'general' }, data);
      S.saveSettings(settings);
      const d = D.drawWithSeed(lex, settings, new Set(), new Set(), 12345, { trace: true });
      // 跟墨池的成品一樣只收牌：品質詞、分級詞不算（app.js 的 makeShot）。
      const tags = [...new Set(['subject', 'feature', 'clothing', 'pose', 'env', 'style'].flatMap((k) => d.sections[k] || []))];
      S.saveShots([{ id: 'fx-done', seed: 12345, positive: d.positive, mine: [], drawn: tags.map((tag, i) => ({ tag, src: i % 2 ? 'ai' : 'random' })), era: d.era, rating: 'general', width: 832, height: 1216, loras: [], ckpt: '', status: 'done', image: '/api/image?filename=fx.png&type=output', at: new Date().toISOString() }]);
      // 要換的那張：自己抽到、也沒帶別張進來的。荷葉邊枕頭會帶出枕頭：換枕頭會再被帶回來，換荷葉邊枕頭則是枕頭已經佔著那一格。
      const source = new Map(d.trace.kept.map((k) => [k.tag, k.source]));
      const parents = new Set(d.trace.kept.map((k) => k.parent).filter(Boolean));
      return { tags, swap: ['clothing', 'env'].flatMap((k) => d.sections[k] || []).filter((t) => source.get(t) === 'random' && !parents.has(t)).at(-1) };
    });
    await page.reload();
    await page.locator('.shot .shot-toggle').first().click();
    // 點一張衣服或場景牌（人數牌由規則決定，換掉它不是常見的用法）。
    const target = page.locator(`.sheet-shot .fans .card[data-tag="${before.swap}"]`);
    const tag = await target.getAttribute('data-tag');
    await target.click();
    const reroll = page.locator('.sheet .reroll-card');
    assert.equal(await reroll.innerText(), '換掉這張重抽');
    assert.ok(await reroll.evaluate((n) => n.classList.contains('btn-primary')), 'reroll is the primary action');
    await shot(page, 'mochi-card-reroll.png');
    const r0 = Date.now();
    await reroll.click();
    await page.locator('#wall .shot .shot-swap').first().waitFor();
    timings.rerollMs = Date.now() - r0;
    const swapText = await page.locator('#wall .shot .shot-swap').first().innerText();
    assert.match(swapText, /^⇄換了：.+ → .+/);
    assert.ok(!/masterpiece|sfw|general/.test(swapText), 'only cards are listed as swapped');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mochi.shots.v1')));
    const fresh = saved.find((s) => s.swap);
    assert.ok(fresh, 'the swapped shot is saved with its swap');
    assert.ok(fresh.swap.from.includes(tag), 'the clicked card was swapped out');
    assert.equal(fresh.seed, 12345, 'same seed');
    const after = [...fresh.mine, ...fresh.drawn.map((d) => d.tag)];
    assert.ok(!after.includes(tag), 'the clicked card is gone');
    const kept = before.tags.filter((t) => t !== tag && !fresh.swap.from.includes(t));
    assert.ok(kept.every((t) => after.includes(t)), 'every other card stays');
    // 留下的牌照舊標「AI 補」，換上來的是引擎抽的，不標。
    const srcOf = new Map(fresh.drawn.map((d) => [d.tag, d.src]));
    assert.ok(kept.every((t) => (srcOf.get(t) === 'ai') === (before.tags.indexOf(t) % 2 === 1)), 'Smart Fill marks stay on the kept cards');
    assert.ok(fresh.swap.to.every((t) => srcOf.has(t) && srcOf.get(t) !== 'ai'), 'the new card is not marked as Smart Fill');
    assert.ok(blocked.some((u) => new URL(u).pathname === '/api/gen'), 'a printed shot is sent to print again (blocked in test)');
    await page.waitForTimeout(300);
    await shot(page, 'mochi-wall-swapped.png');
    await context.close();
  }
  /* ---------- 2c. 疊印台：影子小視窗的「換一張」；5. 試印摘要略過釘住的牌 ---------- */
  {
    const { context, page } = await newPage({ width: 1440, height: 960 });
    contexts.push(context);
    await page.goto(origin + '/');
    await page.evaluate(async () => {
      const S = await import('./store.js'), E = await import('./engine.js');
      const data = await (await fetch('./lexicon.json')).json();
      const settings = E.sanitizeSettings({ rating: 'general', counts: { feature: 2, clothing: 2, pose: 1, env: 1 } }, data);
      localStorage.setItem('mochi.fuse.settings.v1', JSON.stringify(settings));
      S.handOffFuse(['red hair', 'kimono']);
    });
    await page.goto(origin + '/fuse.html?debug');
    await page.locator('.trial-summary').first().waitFor();
    await page.waitForFunction(() => window.fuse?.trials?.length === 4 && window.fuse.trials.every(Boolean));
    const summaries = await page.locator('.trial-summary').allInnerTexts();
    assert.ok(summaries.every((t) => !/紅髮|和服/.test(t)), 'pinned cards are not repeated in each proof summary');
    const same = await page.locator('.trials-same').count() ? await page.locator('.trials-same').innerText() : '';
    if (same) assert.match(same, /^四張都一樣：/);
    await shot(page, 'fuse-trials-summary.png');
    // 試印的種子每次開頁都不一樣：有的位置規則上真的換不出別張（會說「抽不出別張」），換下一張影子試。
    let swappedOnce = false;
    for (let k = 0; k < 6 && !swappedOnce; k++) {
      const ghost = page.locator('#plate .ghost-card').nth(k);
      const gtag = await ghost.getAttribute('data-tag');
      const picked = await page.evaluate(() => { const i = [...document.querySelectorAll('#trials .trial')].findIndex((n) => n.getAttribute('aria-checked') === 'true'); return { i, others: window.fuse.trials.map((t) => t.positive), was: window.fuse.trials[i].positive }; });
      await ghost.click();
      await page.locator('.pop .swap-ghost').waitFor();
      if (k === 0) await shot(page, 'fuse-ghost-pop.png');
      const g0 = Date.now();
      await page.locator('.pop .swap-ghost').click();
      timings.swapGhostMs = Date.now() - g0;
      const res = await page.evaluate(() => window.fuse.trials.map((t) => ({ extra: t.extra, positive: t.positive, swapped: t.swapped || null })));
      const t = res[picked.i];
      res.forEach((x, j) => j !== picked.i && assert.equal(x.positive, picked.others[j], 'other proofs are untouched'));
      const toastText = await page.locator('#toast').innerText();
      if (t.positive === picked.was) {
        assert.match(toastText, /抽不出別張/, 'a slot that cannot change says so');
        continue;
      }
      swappedOnce = true;
      assert.ok(t.swapped && t.swapped.from.includes(gtag), 'the swap records the old card');
      assert.ok(!t.extra.includes(gtag), 'the swapped ghost is gone from the selected proof');
      assert.match(toastText, /試印 [A-D] 換了：/);
    }
    assert.ok(swappedOnce, 'at least one ghost could be swapped');
    await page.waitForTimeout(200);
    await shot(page, 'fuse-ghost-swapped.png');
    await context.close();
  }
  /* ---------- 6. AI補牌面板（2026-12-24）：鍵盤焦點、換設定時舊結果不給補、連不上不說成沒裝模型、照人物設定 ---------- */
  for (const [path, anchor, bed] of [['/', '#pool-ai-fill', '#pool-well'], ['/fuse.html', '#ai-fill-btn', '#registers']]) {
    const { context, page } = await newPage({ width: 1440, height: 960 });
    contexts.push(context);
    // 等不到回應的上限是 15 秒：測試裡縮成 0.7 秒。
    await page.addInitScript(() => { const real = window.setTimeout; window.setTimeout = (fn, ms, ...a) => real(fn, ms === 15000 ? 700 : ms, ...a); });
    const bySection = { all: ['smile', 'hat'], env: ['library', 'rain'], clothing: ['kimono', 'scarf'] };
    let how = 'ok', wait = 400, last = null;
    await context.route(/\/api\/complete$/, async (route) => {
      const body = last = route.request().postDataJSON();
      const mode = how;
      await new Promise((r) => setTimeout(r, wait));
      const answer = mode === 'nomodel' ? { available: false, items: [] } : { available: true, ms: 1, items: bySection[body.section].map((tag) => ({ tag, prob: 0.5, section: body.section })) };
      if (mode === 'offline') await route.abort('connectionrefused').catch(() => {});
      else if (mode !== 'hang') await route.fulfill({ status: mode === 'error' ? 500 : 200, contentType: 'application/json', body: JSON.stringify(answer) }).catch(() => {});
    });
    await context.route(/\/api\/custom-cards$/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, cards: [{ id: 'c1', name: '自製裙', rating: 'general', members: [{ tag: 'pleated skirt', w: 1 }], extra: [] }] }) }));
    await page.goto(origin + path);
    await page.evaluate(async () => {
      const E = await import('./engine.js');
      const data = await (await fetch('./lexicon.json')).json();
      const s = JSON.stringify(E.sanitizeSettings({ rating: 'general', girl: false, boy: true }, data));
      localStorage.setItem('mochi.settings.v1', s); localStorage.setItem('mochi.fuse.settings.v1', s);
    });
    await page.reload();
    await page.locator(path === '/' ? '.quick-starters [data-starter]' : '#registers .starter').first().waitFor();
    const pop = page.locator('.aif-pop'), go = pop.locator('.rf-go'), sub = pop.locator('.rf-sub');
    const at = () => page.evaluate(() => { const n = document.activeElement; return n.classList.contains('aif-pop') ? 'panel' : n.classList.contains('rf-go') ? 'go' : n.id ? '#' + n.id : n.textContent; });
    const ready = () => page.waitForFunction(() => { const p = document.querySelector('.aif-pop'); return p && !p.dataset.loading; });
    const blockedGo = () => go.evaluate((n) => n.disabled || n.getAttribute('aria-disabled') === 'true');
    const shownTags = () => pop.locator('.aif-chip').evaluateAll((n) => n.map((x) => x.dataset.tag));
    const suit = (name) => pop.getByRole('button', { name, exact: true }).click();

    await page.locator(anchor).focus();
    await page.keyboard.press('Enter');
    await pop.waitFor();
    assert.equal(await at(), 'panel', `${path}: focus enters the panel while the first batch is on its way`);
    assert.equal(await pop.evaluate((n) => getComputedStyle(n).outlineStyle), 'none', 'no ring around the whole panel');
    await ready();
    assert.equal(await at(), 'go', `${path}: then moves to the main button`);
    if (path !== '/') assert.ok(last.exclude.includes('1girl') && last.exclude.includes('pleated skirt') && !last.exclude.includes('1boy'), 'fuse: a boy-only setting keeps girls out of the request');
    await page.keyboard.press('Escape');
    await pop.waitFor({ state: 'detached' });
    assert.equal(await at(), anchor, `${path}: Escape gives focus back`);

    await page.keyboard.press('Enter');
    await pop.waitFor();
    await pop.locator('.rf-step').last().focus();
    await ready();
    assert.equal(await at(), '+', `${path}: focus the user moved is left alone`);

    // 換花色還在算：舊的那批不給補；慢的舊回應晚到要丟掉。
    wait = 600;
    await suit('場景');
    assert.equal(await blockedGo(), true, `${path}: the old batch cannot be added while the new suit is loading`);
    await go.evaluate((n) => n.click());
    await pop.locator('.aif-chip').first().evaluate((n) => n.click());
    assert.equal(await pop.count(), 1);
    assert.equal(await page.locator(`${bed} .card[data-tag="smile"]`).count(), 0, 'nothing from the old suit landed');
    await page.waitForFunction(() => /推演/.test(document.querySelector('.aif-pop .rf-sub').textContent));
    await ready();
    assert.deepEqual(await shownTags(), bySection.env);
    assert.equal(await blockedGo(), false);
    await suit('服裝');
    await page.waitForTimeout(60);
    wait = 40;
    await suit('場景');
    await ready();
    await page.waitForTimeout(800);
    assert.deepEqual(await shownTags(), bySection.env, `${path}: a late answer for the previous suit is dropped`);

    // 失敗：說清楚是哪一種，按「換一批」就能再試。
    for (const [mode, said] of [['offline', /連不到伺服器/], ['error', /出錯/], ['hang', /沒有回應/], ['nomodel', /尚未安裝/]]) {
      how = mode;
      await pop.locator('.aif-reroll').click();
      await ready();
      assert.match(await sub.innerText(), said, `${path}: ${mode}`);
      if (mode !== 'nomodel') assert.doesNotMatch(await pop.innerText(), /尚未安裝|tag_completer/, `${mode} is not blamed on a missing model`);
      assert.equal(await go.isDisabled(), true);
      how = 'ok';
      await pop.locator('.aif-reroll').click();
      await ready();
      assert.deepEqual(await shownTags(), bySection.env, `${path}: works again after ${mode}`);
      assert.equal(await blockedGo(), false);
    }
    // 連點兩張：第一張放進去、面板還在重算時，第二張照樣收。
    wait = 300;
    await pop.locator('.aif-chip[data-tag="library"]').click();
    await pop.locator('.aif-chip[data-tag="rain"]').evaluate((n) => n.click());
    await page.waitForFunction((b) => ['library', 'rain'].every((t) => document.querySelector(`${b} .card[data-tag="${t}"]`)), bed);
    if (path !== '/') {
      // 版上有女生的牌（自己放的、自製牌裡面的）：不擋女生，補牌要配得上手上的。解析池帶來的詞庫外字，切語言也要還在。
      for (const pins of [['1girl', 'library'], ['custom:c1', 'library']]) {
        await page.evaluate(async (pins) => (await import('./store.js')).handOffFuse(pins, {}, 'parse', ['glowing teapot']), pins);
        await page.reload();
        await page.locator('#registers .card[data-tag="library"]').waitFor();
        await page.locator(anchor).click();
        await ready();
        assert.ok(!last.exclude.includes('1girl') && !last.exclude.includes('pleated skirt'), `fuse: ${pins[0]} on the bed keeps girls allowed`);
        assert.ok(last.tags.includes('glowing teapot'), 'the parsed clue is sent');
      }
      await page.keyboard.press('Escape');
      last = null;
      await page.locator('#language-select').selectOption('en');
      await page.waitForFunction(() => document.documentElement.lang.startsWith('en') && document.querySelector('#registers .card[data-tag="library"]'));
      await page.locator(anchor).click();
      await ready();
      assert.ok(last.tags.includes('glowing teapot'), 'the parsed clue survives a language switch');
      assert.ok(!last.exclude.includes('1girl'), 'and so does the custom card');
    }
    await context.close();
  }
  /* ---------- 7. 疊印台套大牌組（2026-12-24）：套完馬上清版或撤回，不能再響 ---------- */
  {
    const { context, page } = await newPage({ width: 1440, height: 960 }, { reducedMotion: 'no-preference' });
    contexts.push(context);
    const lexicon = JSON.parse(await readFile(resolve(root, 'web/lexicon.json'), 'utf8'));
    const pools = ['feature', 'clothing', 'pose', 'env'].map((s) => lexicon.tags.filter((t) => t.section === s && (!t.rating || t.rating === 'general')).map((t) => t.tag));
    const tags = Array.from({ length: 50 }, (_, i) => pools[i % 4][(i * 37 + 3) % pools[i % 4].length]);
    await context.route(/\/api\/decks$/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, decks: [{ id: 'd1', name: '大牌組', tags, weights: {}, createdAt: 1, updatedAt: 1 }] }) }));
    // 蓋印是有音高的（振盪器），清版的掀紙聲不是：數振盪器就知道蓋了幾聲。
    await context.addInitScript(() => { window.notes = []; const real = AudioContext.prototype.createOscillator; AudioContext.prototype.createOscillator = function () { notes.push(performance.now()); return real.call(this); }; });
    await page.goto(origin + '/fuse.html');
    await page.locator('#registers .starter').first().waitFor();
    const quietAfter = async (button) => {
      await page.locator('#decks-btn').click();
      await page.locator('.deck-row').getByRole('button', { name: '套用' }).click();
      await page.waitForFunction(() => document.querySelectorAll('#registers .plate-card').length > 10);
      await page.waitForTimeout(80);
      const t = await page.evaluate((b) => { document.querySelector(b).click(); return performance.now(); }, button);
      assert.ok(await page.evaluate(() => notes.length) > 0, 'it was stamping');
      await page.waitForTimeout(1300);
      return page.evaluate((t) => notes.filter((x) => x > t + 100).length, t);
    };
    assert.equal(await quietAfter('#clear'), 0, 'no stamping on an empty bed after Clear');
    assert.equal(await page.locator('#registers .plate-card').count(), 0);
    assert.equal(await quietAfter('#undo'), 0, 'undo stops the stamping too');
    await context.close();
  }
  assert.deepEqual(errors, [], 'no page errors');
  console.log(`Deep UX checks passed; timings ${JSON.stringify(timings)}; screenshots in ${out}`);
} finally {
  for (const c of contexts) await c.close().catch(() => {});
  await browser.close();
  await new Promise((r) => server.close(r));
}
