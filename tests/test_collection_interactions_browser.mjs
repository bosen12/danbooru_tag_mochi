// Browser regressions with an isolated fixture API; never contacts ComfyUI or Discord.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
const require = createRequire(import.meta.url);
const { chromium } = (() => {
  for (const name of [process.env.PLAYWRIGHT_MODULE, 'playwright', resolve(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')].filter(Boolean)) {
    try { return require(name); } catch {}
  }
  throw new Error('Playwright not found. Install playwright and its Chromium browser.');
})();
const root = resolve(import.meta.dirname, '..'), frontend = existsSync(resolve(root, 'web6/index.html')) ? 'web6' : 'web';
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="140"><rect width="100" height="140" fill="tan"/></svg>';
const work = { id: 'fixture', name: 'Fixture', createdAt: '2026-01-01', positive: '1girl, red hair', pinned: ['red hair'], width: 100, height: 140, rating: 'general', image: { file: 'fixture.svg' } };
let decks, holdGets, heldGets, failGets, holdWrites, heldWrites, writes, deferProcessing, heldProcessing, failNextWrite, imageMode, heldImages;
const json = (res, data) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/fixture.html') return res.end('<!doctype html><html lang="zh-Hant"><head><link rel="stylesheet" href="styles.css"></head><body><button id="opener">Open</button><div id="toast" class="toast" role="status"></div></body></html>');
  if (url.pathname === '/flight.svg') { heldImages.push(success => { res.setHeader('Content-Type', 'image/svg+xml'); res.end(svg); }); return; }
  // 卡冊「用它做過的圖」：work.svg 讀得到；gone.svg 是原圖不在（404，要清掉）；down.svg 是 ComfyUI 沒開（502，要留著）。
  if (url.pathname === '/api/genlog/files/work.svg') { res.setHeader('Content-Type', 'image/svg+xml'); return res.end(svg); }
  if (url.pathname === '/api/genlog/files/gone.svg') return res.writeHead(404).end();
  if (url.pathname === '/api/genlog/files/down.svg') return res.writeHead(502).end();
  if (url.pathname.startsWith('/api/recipes/files/')) {
    const send = (success) => { if (success) { res.setHeader('Content-Type', 'image/svg+xml'); res.end(svg); } else res.writeHead(404).end(); };
    if (url.searchParams.has('retry')) { if (imageMode === 'hold') heldImages.push(send); else send(imageMode === 'success'); } else send(false);
    return;
  }
  if (url.pathname === '/api/decks' && req.method === 'GET') {
    if (failGets) return res.writeHead(503).end();
    const snapshot = structuredClone(decks), send = () => json(res, { decks: snapshot });
    if (holdGets) heldGets.push(send); else send();
    return;
  }
  if (url.pathname.startsWith('/api/decks') && req.method !== 'GET') {
    let body = ''; for await (const chunk of req) body += chunk;
    const data = body ? JSON.parse(body) : {};
    writes.push({ method: req.method, ...data });
    const processWrite = () => {
      if (failNextWrite) { failNextWrite = false; res.statusCode = 503; return json(res, { ok: false, error: 'Fixture unavailable' }); }
      if (req.method === 'DELETE') decks = decks.filter(d => d.id !== decodeURIComponent(url.pathname.split('/').pop()));
      else { const d = { ...data, id: data.id || 'new-' + writes.length }; decks = [...decks.filter(x => x.id !== d.id), d]; }
      const response = structuredClone({ ok: true, decks, deck: decks.find(d => d.id === data.id) || decks.at(-1) });
      const send = () => json(res, response);
      if (holdWrites) heldWrites.push(send); else send();
    };
    if (deferProcessing) heldProcessing.push(processWrite); else processWrite();
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    json(res, ({ '/api/ping': { ok: true }, '/api/usage': { counts: {}, mine: {}, last: {} }, '/api/recipes': { items: [work] }, '/api/gen/active': { jobs: [] }, '/api/genlog/bytag': { total: 3, items: ['work', 'gone', 'down'].map((f, i) => ({ id: 'g' + i, at: Date.now() - i, positive: work.positive, image: '/api/genlog/files/' + f + '.svg', width: 100, height: 140, origin: 'mochi', mine: ['red hair'] })) }, '/api/genlog/stats': { cards: {}, models: [] } })[url.pathname] || { ok: true, items: [] }); return;
  }
  let name = decodeURIComponent(url.pathname).slice(1) || 'index.html', file = resolve(root, frontend, name);
  if (!existsSync(file)) file = resolve(root, 'web', name);
  if (!file.startsWith(root + sep)) return res.writeHead(403).end();
  try { res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml' })[extname(file)] || 'application/octet-stream'); res.end(await readFile(file)); } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
const failures = [];
async function shot(page, name) { if (process.env.BROWSER_RESULTS_DIR) { await mkdir(process.env.BROWSER_RESULTS_DIR, { recursive: true }); await page.screenshot({ path: resolve(process.env.BROWSER_RESULTS_DIR, name + '.png'), fullPage: true }); } }
async function waitFor(condition) { for (let i = 0; i < 100; i++) { if (condition()) return; await new Promise(r => setTimeout(r, 20)); } throw new Error('Fixture request did not arrive'); }
async function test(name, run, reducedMotion = 'reduce') {
  if (process.env.COLLECTION_SCENARIO && !name.includes(process.env.COLLECTION_SCENARIO)) return;
  decks = [{ id: 'old', name: 'Same', tags: ['red hair'], weights: {} }]; holdGets = false; heldGets = []; failGets = false; holdWrites = false; heldWrites = []; writes = []; deferProcessing = false; heldProcessing = []; failNextWrite = false; imageMode = 'failure'; heldImages = [];
  const context = await browser.newContext({ colorScheme: "dark",  locale: 'zh-TW', reducedMotion, viewport: { width: 1280, height: 1000 } });
  await context.route('https://**/*', r => r.abort());
  await context.addInitScript(() => {
    // 2026-10-27：卡冊的卡盒改成偏好卡牌（墨池同一份）＋牌上的「＋」送去墨池。
    localStorage.setItem('mochi.hand.v1', JSON.stringify(['red hair']));
    for (const room of ['book', 'album']) localStorage.setItem(`mochi.tour.${room}.v1`, '1');
    window.imageAnimations = 0;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) { if (this.matches('.album-big img')) window.imageAnimations++; return animate.apply(this, args); };
  });
  const page = await context.newPage();
  try { await run(page); console.log('PASS', name); } catch (e) { failures.push(`${name}: ${e.message}`); console.error('FAIL', name, e.message); }
  finally { heldProcessing.splice(0).forEach(f => f()); heldGets.splice(0).forEach(f => f()); heldWrites.splice(0).forEach(f => f()); heldImages.splice(0).forEach(f => f(false)); await context.close(); }
}
async function book(page) { await page.goto(origin + '/book.html'); await page.locator('.book-cell').first().waitFor(); }
async function quota(page) { await page.evaluate(() => { const original = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k.includes('handoff')) throw new DOMException('Full', 'QuotaExceededError'); return original.call(this, k, v); }; }); }
async function handoffStayed(page, path) { await page.waitForTimeout(600); assert.equal(new URL(page.url()).pathname, path, 'failed handoff retains the source page'); assert.match(await page.locator('.toast').last().textContent(), /無法交接選牌/); }
async function deckPanel(page, seed = false) {
  await page.goto(origin + '/fixture.html');
  await page.evaluate(async (seed) => { window.deckModule = await import('./decks.js'); if (seed) await deckModule.loadDecks(); }, seed);
  await page.evaluate(() => deckModule.openDecks({ where: '卡盒', current: () => ['red hair'], has: () => true, zh: t => t, apply: () => {} }));
}
try {
  await test('desktop toolbar folds without displacing the grid or losing selections', async page => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await book(page);
    const first = page.locator('.book-cell:not(.is-skel)').first();
    await first.hover();
    await first.locator('.box-add').click();
    await page.locator('#book-selection').click();
    const gridY = () => page.locator('#book-grid').evaluate(n => n.getBoundingClientRect().top + scrollY);
    const start = await gridY();
    await page.mouse.move(0, 0);
    await page.evaluate(() => scrollTo(0, 3000));
    const folded = page.locator('#book-tools[data-folded]');
    await folded.waitFor({ timeout: 3000 });
    assert.ok((await folded.boundingBox()).height < 85);
    assert.ok(Math.abs(await gridY() - start) < 1);
    assert.ok(await page.locator('#book-q').isVisible());
    assert.ok(await page.locator('#book-suits').isHidden());
    await page.evaluate(() => scrollBy(0, -100));
    await folded.waitFor({ state: 'detached', timeout: 3000 });
    assert.ok(await page.locator('#book-review').isVisible());
    assert.ok(Math.abs(await gridY() - start) < 1);
    await page.locator('#book-filters').click();
    await page.locator('#book-selection').click();
    assert.ok(await page.locator('#book-review').isVisible());
    assert.ok(await page.locator('#book-suits').isVisible());
    await page.evaluate(() => scrollBy(0, 800));
    await folded.waitFor({ timeout: 3000 });
    await page.locator('#book-q').fill('hair');
    await folded.waitFor({ state: 'detached', timeout: 3000 });
    const tools = await page.locator('#book-tools').boundingBox();
    assert.ok((await first.boundingBox()).y >= tools.y + tools.height, 'first match clears expanded toolbar');
  });
  await test('desktop hover, original preview keys, filter motion and detail return', async page => {
    await book(page);
    const first = page.locator('.book-cell:not(.is-skel) > .card').first();
    await first.hover();
    const preview = page.locator('#card-peek[data-show="true"]');
    await preview.waitFor({ timeout: 3000 });
    assert.equal(await preview.locator('kbd').count(), 0);
    assert.equal(await first.getAttribute('data-tilt'), 'on');
    await page.keyboard.press('NumpadAdd');
    assert.equal(await page.locator('.book-cell[data-sent="true"]').count(), 0);
    assert.ok(await preview.isVisible());
    await page.keyboard.press('Escape');
    await preview.waitFor({ state: 'detached', timeout: 1000 });
    await page.locator('.book-cell:not(.is-skel) .box-add').first().click();
    await page.locator('.book-cell[data-sent="true"]').first().waitFor({ timeout: 2500 });
    await page.evaluate(() => {
      window.motionIds = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        if (options?.id) window.motionIds.push(options.id);
        return animate.apply(this, arguments);
      };
    });
    await page.locator('#book-q').fill('kimono');
    const card = page.locator('.book-cell[data-tag="kimono"] > .card');
    await card.waitFor();
    await page.waitForFunction(() => window.motionIds.includes('card-filter'), null, { timeout: 2500 });
    await card.click();
    await page.locator('.book-detail').waitFor();
    await page.locator('body > .card-art').waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.motionIds.includes('detail-return'), null, { timeout: 2500 });
    await page.locator('body > .card-art').waitFor({ state: 'detached' });
    await page.locator('.book-detail').waitFor({ state: 'detached' });
    const reversed = await card.evaluate(node => {
      node.click();
      const flight = document.querySelector('body > .card-art')?.getAnimations().find(a => a.effect.getKeyframes().some(f => f.clipPath));
      if (!flight) return false;
      flight.currentTime = 120;
      document.querySelector('.sheet-close').click();
      return flight.playbackRate < 0 || flight.pending;
    });
    assert.ok(reversed, 'early close reverses the current flight');
    await page.locator('body > .card-art').waitFor({ state: 'detached' });
    await page.locator('.book-detail').waitFor({ state: 'detached' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => { window.motionIds = []; });
    await page.locator('#book-q').fill('red hair');
    await page.locator('.book-cell[data-tag="red hair"] > .card').click();
    await page.locator('.book-detail').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.motionIds.some(id => ['card-filter', 'detail-return'].includes(id))), false);
  }, 'no-preference');
  await test('card size transitions restart from the visible frame and respect reduced motion', async page => {
    await book(page);
    const check = await page.evaluate(() => {
      const grid = document.querySelector('#book-grid');
      const cell = grid.querySelector('.book-cell:not(.is-skel)');
      const width = () => cell.getBoundingClientRect().width;
      const change = size => document.querySelector('#book-scale [data-size="' + size + '"]').click();
      const running = () => cell.getAnimations().filter(a => a.id === 'card-resize');
      const start = width();
      change('large');
      const first = running()[0];
      const initial = width();
      first.currentTime = 95;
      const middle = width();
      change('small');
      return { start, initial, middle, restart: width(), count: running().length, target: cell.offsetWidth };
    });
    assert.ok(Math.abs(check.start - check.initial) < 1, JSON.stringify(check));
    assert.ok(check.middle > check.start && check.target < check.start);
    assert.ok(Math.abs(check.middle - check.restart) < 1);
    assert.equal(check.count, 1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => !document.getAnimations().some(a => a.id === 'card-resize'));
    await page.locator('#book-scale [data-size="medium"]').click();
    assert.equal(await page.evaluate(() => document.getAnimations().some(a => a.id === 'card-resize')), false);
  }, 'no-preference');
  await test('failed last removal keeps the card in the review and handoff', async page => {
    await book(page);
    const cell = page.locator('.book-cell:not(.is-skel)').first();
    await cell.hover();
    await cell.locator('.box-add').click();
    await page.locator('#book-selection').click();
    await page.evaluate(() => {
      const remove = Storage.prototype.removeItem;
      Storage.prototype.removeItem = function (key) {
        if (key.includes('handoff')) throw new DOMException('Denied', 'SecurityError');
        return remove.call(this, key);
      };
    });
    await page.locator('#book-sent button').click();
    assert.equal(await page.locator('#book-sent button').count(), 1);
    assert.equal(await page.locator('#book-selection b').innerText(), '1');
    assert.equal(await page.evaluate(async () => (await import('./store.js')).peekPoolHandoff('book').length), 1);
  });
  await test('desktop card size, keyboard navigation and cross-search selection', async page => {
    await book(page);
    const q = page.locator('#book-q');
    const width = () => page.locator('.book-cell:not(.is-skel)').first().evaluate(n => n.offsetWidth);
    const standard = await width();
    await page.locator('#book-scale [data-size="small"]').click();
    assert.ok(await width() < standard);
    await q.fill('red hair');
    await q.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.tag), 'red hair');
    await page.keyboard.press('ArrowUp');
    assert.ok(await q.evaluate(n => n === document.activeElement));
    for (const tag of ['red hair', 'kimono']) {
      await q.fill(tag);
      const cell = page.locator('.book-cell[data-tag="' + tag + '"]');
      await cell.hover();
      await cell.locator('.box-add').click();
    }
    await page.locator('#book-selection').click();
    assert.equal(await page.locator('#book-sent button').count(), 2);
    await page.locator('#book-sent button').first().click();
    assert.equal(await page.locator('#book-sent button').count(), 1);
    await page.locator('#book-reset').click();
    assert.equal(await q.inputValue(), '');
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight * .7));
    await page.waitForTimeout(350);
    const tag = await page.evaluate(() => {
      const edge = document.querySelector('#book-tools').getBoundingClientRect().bottom;
      return [...document.querySelectorAll('.book-cell[data-tag]')].find(n => n.getBoundingClientRect().bottom > edge + 8).dataset.tag;
    });
    await page.locator('#book-scale [data-size="large"]').click();
    assert.ok(await width() > standard);
    assert.ok(await page.locator('.book-cell[data-tag="' + tag + '"]').evaluate(n => {
      const r = n.getBoundingClientRect();
      return r.top < innerHeight && r.bottom > document.querySelector('#book-tools').getBoundingClientRect().bottom;
    }));
    await page.reload();
    await page.locator('.book-cell').first().waitFor();
    assert.equal(await page.locator('#book-scale [aria-pressed=true]').getAttribute('data-size'), 'large');
  });
  await test('transfer destinations stay distinct with favorite cards open', async page => {
    await book(page);
    await page.keyboard.press('b');
    const cell = page.locator('.book-cell:not(.is-skel)').first();
    assert.equal(await page.locator('#book-pick-hint').isVisible(), true);
    const tag = await cell.getAttribute('data-tag');
    await cell.hover();
    await cell.locator('.box-add').click();
    assert.deepEqual(await page.evaluate(() => JSON.parse((localStorage.getItem('mochi.pool.handoff.v1.' + sessionStorage.getItem('mochi.tab.id.v1')) ?? localStorage.getItem('mochi.pool.handoff.v1')))?.tags), [tag]);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('mochi.hand.v1'))), ['red hair']);
    await cell.locator('.card').click();
    assert.ok(await page.evaluate(tag => JSON.parse(localStorage.getItem('mochi.hand.v1')).includes(tag), tag));
    assert.equal(await cell.locator('.box-add').getAttribute('aria-pressed'), 'true');
    await cell.locator('.box-add').click();
    assert.equal(await page.evaluate(() => (localStorage.getItem('mochi.pool.handoff.v1.' + sessionStorage.getItem('mochi.tab.id.v1')) ?? localStorage.getItem('mochi.pool.handoff.v1'))), null);
  });
  await test('plus send stays unsent when handoff storage fails', async page => { await book(page); await quota(page); const cell = page.locator('.book-cell:not(.is-skel)').first(); await cell.hover(); await cell.locator('.box-add').click(); await handoffStayed(page, '/book.html'); assert.equal(await page.evaluate(() => (localStorage.getItem('mochi.pool.handoff.v1.' + sessionStorage.getItem('mochi.tab.id.v1')) ?? localStorage.getItem('mochi.pool.handoff.v1'))), null); assert.equal(await cell.locator('.box-add').getAttribute('aria-pressed'), 'false'); assert.equal(await page.locator('.page-switch .send-badge').count(), 0); assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('mochi.hand.v1'))), ['red hair']); });
  await test('single card handoff stays in card details on failure', async page => { await book(page); await page.locator('.book-cell .card').first().click(); await quota(page); await page.getByRole('button', { name: '加入合成池', exact: true }).click(); await handoffStayed(page, '/book.html'); assert.equal(await page.locator('.book-detail').count(), 1); });
  await test('transfer from book details keeps cards already marked for Ink Pool', async page => {
    await book(page);
    await page.locator('#book-q').fill('kimono');
    const first = page.locator('.book-cell[data-tag="kimono"]');
    await first.hover();
    await first.locator('.box-add').click();
    await page.locator('#book-q').fill('red hair');
    await page.locator('.book-cell[data-tag="red hair"] > .card').click();
    await page.getByRole('button', { name: '加入合成池', exact: true }).click();
    await page.waitForURL(origin + '/');
    await page.locator('#pool-well [data-tag="red hair"]').waitFor();
    assert.equal(await page.locator('#pool-well [data-tag="kimono"]').count(), 1);
  });
  await test('transfer review checks Ink Pool conflicts when adding a book card', async page => {
    await book(page);
    await page.evaluate(() => sessionStorage.setItem('mochi.tab.pool.v1', JSON.stringify({ tags: ['black hair', 'kimono'] })));
    await page.locator('#book-q').fill('red hair');
    const cell = page.locator('.book-cell[data-tag="red hair"]');
    await cell.hover();
    await cell.locator('.box-add').click();
    const review = page.getByRole('dialog', { name: '加入合成池時會換牌' });
    assert.match(await review.innerText(), /黑髮/);
    assert.doesNotMatch(await review.innerText(), /和服/);
    await review.getByRole('button', { name: '取消' }).click();
    assert.equal(await page.evaluate(() => (localStorage.getItem('mochi.pool.handoff.v1.' + sessionStorage.getItem('mochi.tab.id.v1')) ?? localStorage.getItem('mochi.pool.handoff.v1'))), null);
    await cell.locator('.box-add').click();
    await page.getByRole('button', { name: '確認加入' }).last().click();
    assert.equal(await cell.locator('.box-add').getAttribute('aria-pressed'), 'true');
  });
  await test('transfer review protects the previous selection before reprint', async page => {
    await page.goto(origin + '/album.html');
    await page.evaluate(() => sessionStorage.setItem('mochi.tab.pool.v1', JSON.stringify({ tags: ['red hair', 'long hair'], weights: { 'red hair': 1.4 } })));
    await page.reload();
    await page.locator('.album-tile').click();
    const reprint = page.locator('.reprint-btn');
    assert.match(await reprint.innerText(), /替換合成池的 2 張牌/);
    await reprint.click();
    const review = page.getByRole('dialog', { name: '替換合成池的選牌' });
    assert.match(await review.innerText(), /會拿下的牌/);
    assert.match(await review.innerText(), /份量變更.*1\.4 → 1/);
    await review.getByRole('button', { name: '取消' }).click();
    assert.equal(await page.evaluate(() => (localStorage.getItem('mochi.pool.handoff.v1.' + sessionStorage.getItem('mochi.tab.id.v1')) ?? localStorage.getItem('mochi.pool.handoff.v1'))), null);
    await reprint.click();
    await page.getByRole('button', { name: '確認替換' }).last().click();
    await page.waitForURL(origin + '/');
    await page.locator('#pool-well [data-tag="red hair"]').waitFor();
    assert.equal(await page.locator('#pool-well [data-tag="long hair"]').count(), 0);
  });
  await test('book work handoff preserves the open work on failure', async page => {
    await book(page); await page.locator('.book-cell .card').first().click();
    await page.locator('.book-work').first().click(); await quota(page); await page.getByRole('button', { name: /加入合成池 · .* 張牌/ }).click();
    await handoffStayed(page, '/book.html'); assert.equal(await page.locator('.book-work-full').count(), 1);
  });
  await test('book works hide only images the server says are gone', async page => {
    await book(page); await page.locator('.book-cell .card').first().click();
    await page.waitForFunction(() => document.querySelectorAll('.book-work').length === 2);
    await page.waitForTimeout(300);
    assert.deepEqual(await page.locator('.book-work img').evaluateAll(a => a.map(i => i.getAttribute('src').split('/').pop())), ['work.svg', 'down.svg'], '404 is removed; 502 (ComfyUI off) stays');
    assert.match(await page.locator('.book-works-head').textContent(), /2 張圖/);
  });
  await test('album handoff preserves details on failure', async page => { await page.goto(origin + '/album.html'); await page.locator('.album-tile').click(); await quota(page); await page.getByRole('button', { name: '照這張再印', exact: true }).click(); await handoffStayed(page, '/album.html'); assert.equal(await page.locator('.album-detail').count(), 1); });
  await test('Escape closes the picking tray and external focus is preserved', async page => { await book(page); await page.locator('.fav-hand .fav-tab').click(); assert.equal(await page.locator('.fav-hand').getAttribute('data-open'), 'true'); await page.evaluate(() => document.querySelector('#book-q').focus()); await page.keyboard.press('Escape'); assert.equal(await page.locator('.fav-hand').getAttribute('data-open'), 'false'); assert.equal(await page.evaluate(() => document.activeElement.id), 'book-q'); });
  await test('initial slow deck load resolves same-name update before saving', async page => { holdGets = true; await deckPanel(page); await waitFor(() => heldGets.length > 0); await page.locator('.deck-name').fill('Same'); await page.locator('.deck-save').dispatchEvent('submit'); await page.waitForTimeout(80); assert.equal(writes.length, 0, 'save must wait until existing names are known'); holdGets = false; heldGets.splice(0).forEach(f => f()); await waitFor(() => writes.length === 1); assert.equal(writes[0].id, 'old'); });
  await test('late GET cannot overwrite a saved deck in cache or open panel', async page => { await page.goto(origin + '/fixture.html'); await page.evaluate(async () => { window.deckModule = await import('./decks.js'); await deckModule.loadDecks(); }); await page.evaluate(() => deckModule.openDecks({ where: '卡盒', current: () => ['red hair'], has: () => true, zh: t => t, apply: () => {} })); await page.waitForTimeout(80); holdGets = true; await page.evaluate(() => { window.staleRead = deckModule.loadDecks(); }); await waitFor(() => heldGets.length > 0); await page.locator('.deck-name').fill('New'); holdWrites = true; await page.locator('.deck-save').dispatchEvent('submit'); await page.locator('.deck-save').dispatchEvent('submit'); await waitFor(() => writes.length > 0); await page.waitForTimeout(100); assert.equal(writes.length, 1, 'pending submit sends one POST'); heldWrites.splice(0).forEach(f => f()); await page.locator('.deck-title').filter({ hasText: 'New' }).waitFor(); heldGets.splice(0).forEach(f => f()); await page.waitForTimeout(120); assert.equal(await page.locator('.deck-title').filter({ hasText: 'New' }).count(), 1, 'late GET keeps saved panel row'); assert.equal(await page.evaluate(() => deckModule.cachedDecks().some(d => d.name === 'New')), true); });
  await test('late GET cannot resurrect deleted deck and pending delete sends once', async page => { await page.goto(origin + '/fixture.html'); await page.evaluate(async () => { window.deckModule = await import('./decks.js'); await deckModule.loadDecks(); }); holdGets = true; await page.evaluate(() => deckModule.openDecks({ where: '卡盒', current: () => ['red hair'], has: () => true, zh: t => t, apply: () => {} })); await waitFor(() => heldGets.length > 0); holdWrites = true; await page.locator('.deck-del').dispatchEvent('click'); await page.locator('.deck-del').dispatchEvent('click'); await waitFor(() => writes.length > 0); await page.waitForTimeout(100); assert.equal(writes.length, 1); heldWrites.splice(0).forEach(f => f()); await page.locator('.deck-row').waitFor({ state: 'detached' }); heldGets.splice(0).forEach(f => f()); await page.waitForTimeout(120); assert.equal(await page.locator('.deck-row').count(), 0); assert.equal(await page.evaluate(() => deckModule.cachedDecks().length), 0); });
  await test('deleted row refuses another click while its exit animation is running', async page => {
    await deckPanel(page, true); await page.locator('.deck-row').waitFor(); await page.locator('.deck-del').click();
    await waitFor(() => writes.length === 1); await page.waitForTimeout(40);
    await page.locator('.deck-del').dispatchEvent('click'); await page.waitForTimeout(100); assert.equal(writes.length, 1);
  }, 'no-preference');
  await test('cached names wait for pending refresh before creating a previously unknown name', async page => {
    await page.goto(origin + '/fixture.html'); await page.evaluate(async () => { window.deckModule = await import('./decks.js'); await deckModule.loadDecks(); });
    decks.push({ id: 'remote', name: 'Remote', tags: ['red hair'] }); holdGets = true;
    await page.evaluate(() => deckModule.openDecks({ where: '卡盒', current: () => ['red hair'], has: () => true, zh: t => t, apply: () => {} }));
    await waitFor(() => heldGets.length > 0); await page.locator('.deck-name').fill('Remote'); await page.locator('.deck-save').dispatchEvent('submit'); await page.waitForTimeout(100);
    assert.equal(writes.length, 0); heldGets.splice(0).forEach(f => f()); await waitFor(() => writes.length === 1); assert.equal(writes[0].id, 'remote');
  });
  await test('inverse server processing cannot lose a successfully saved deck', async page => {
    await page.goto(origin + '/fixture.html'); deferProcessing = true;
    await page.evaluate(async () => { window.deckModule = await import('./decks.js'); window.firstWrite = deckModule.saveDeck({ id: 'one', name: 'One', tags: ['red hair'] }); }); await waitFor(() => heldProcessing.length === 1);
    await page.evaluate(() => { window.secondWrite = deckModule.saveDeck({ id: 'two', name: 'Two', tags: ['red hair'] }); }); await page.waitForTimeout(100);
    if (heldProcessing.length === 2) {
      // An implementation allowing both requests can receive the second write before the first.
      heldProcessing.pop()(); await page.evaluate(() => secondWrite); heldProcessing.pop()(); await page.evaluate(() => firstWrite);
    } else {
      // Serialization prevents the inverse processing order at the API boundary.
      assert.equal(writes.length, 1); heldProcessing.shift()(); await page.evaluate(() => firstWrite);
      await waitFor(() => heldProcessing.length === 1); heldProcessing.shift()(); await page.evaluate(() => secondWrite);
    }
    assert.deepEqual(await page.evaluate(() => deckModule.cachedDecks().map(d => d.id).sort()), decks.map(d => d.id).sort());
    assert.equal(await page.evaluate(() => deckModule.cachedDecks().some(d => d.id === 'one') && deckModule.cachedDecks().some(d => d.id === 'two')), true);
  });
  await test('failed queued write rejects its caller and leaves the next write usable', async page => {
    await page.goto(origin + '/fixture.html'); failNextWrite = true;
    await page.evaluate(async () => {
      window.deckModule = await import('./decks.js');
      window.failedWrite = deckModule.saveDeck({ id: 'bad', name: 'Bad', tags: ['red hair'] }).then(() => false, () => true);
      window.nextWrite = deckModule.saveDeck({ id: 'good', name: 'Good', tags: ['red hair'] });
    });
    assert.equal(await page.evaluate(() => failedWrite), true); await page.evaluate(() => nextWrite);
    assert.equal(await page.evaluate(() => deckModule.cachedDecks().some(d => d.id === 'good')), true);
  });
  for (const target of ['detail', 'box']) await test('late card art reveals in ' + target + ' flight clone', async page => {
    await book(page);
    await page.evaluate(() => {
      const card = document.querySelector('.book-cell .card'); card.querySelector('.card-art')?.remove();
      const art = document.createElement('span'); art.className = 'card-art'; art.innerHTML = '<img src="/flight.svg" srcset="/flight.svg 1x" alt="">'; card.append(art);
    });
    await waitFor(() => heldImages.length > 0);
    if (target === 'detail') await page.locator('.book-cell .card').first().click(); else { await page.locator('.book-cell:not(.is-skel)').first().hover(); await page.locator('.book-cell .box-add').first().click(); }
    const ghost = target === 'detail' ? 'body > .card-art' : '.box-ghost';
    assert.equal(await page.locator(ghost + ' img').getAttribute('srcset'), null, 'flight uses its source selected image without a new responsive selection');
    heldImages.splice(0).forEach(f => f(true));
    await page.waitForFunction(selector => document.querySelector(selector + ' img')?.dataset.ready === '1', ghost, { timeout: 1000 });
  }, 'no-preference');
  await test('failed initial deck connection can be retried without creating a duplicate', async page => {
    failGets = true; await deckPanel(page); await page.locator('.deck-note').filter({ hasText: '讀不到牌組' }).waitFor();
    await page.locator('.deck-name').fill('Same'); await page.locator('.deck-save').dispatchEvent('submit');
    await page.locator('.toast').filter({ hasText: '讀不到牌組' }).waitFor(); assert.equal(writes.length, 0); assert.equal(await page.locator('.deck-save-btn').isEnabled(), true);
    failGets = false; await page.locator('.deck-save-btn').click(); await waitFor(() => writes.length === 1); assert.equal(writes[0].id, 'old');
  });
  await test('the latest started deck GET wins when reads resolve out of order', async page => {
    await page.goto(origin + '/fixture.html'); holdGets = true;
    await page.evaluate(async () => { window.deckModule = await import('./decks.js'); window.firstRead = deckModule.loadDecks(); }); await waitFor(() => heldGets.length === 1);
    decks = [{ id: 'fresh', name: 'Fresh', tags: ['red hair'] }];
    await page.evaluate(() => { window.secondRead = deckModule.loadDecks(); }); await waitFor(() => heldGets.length === 2);
    heldGets.pop()(); await page.evaluate(() => secondRead); heldGets.pop()(); await page.evaluate(() => firstRead);
    assert.equal(await page.evaluate(() => deckModule.cachedDecks()[0].id), 'fresh');
  });
  for (const motion of ['reduce', 'no-preference']) await test('album retry pending, failure and recovery with ' + motion, async page => {
    await page.goto(origin + '/album.html'); await page.locator('.album-tile').click();
    const retry = page.getByRole('button', { name: '重試讀取圖片', exact: true }), note = page.locator('.album-image-note');
    await retry.waitFor(); await retry.focus(); imageMode = 'hold'; await page.keyboard.press('Enter'); await waitFor(() => heldImages.length === 1);
    assert.equal(await retry.isVisible(), true, 'retry remains visible while loading'); assert.equal(await retry.isDisabled(), true); assert.equal(await note.getAttribute('aria-busy'), 'true'); assert.match(await note.textContent(), /正在重新讀取圖片/); await shot(page, 'collection-retry-pending-' + motion);
    assert.match(await page.locator('.album-big .album-noimg').textContent(), /正在重新讀取圖片/, 'Image placeholder must not keep reporting failure while a retry is pending');
    heldImages.splice(0).forEach(f => f(false)); await page.waitForFunction(() => !document.querySelector('.album-image-note button').disabled); assert.equal(await retry.isVisible(), true);
    assert.equal(await page.locator('.album-big .album-noimg').textContent(), '圖片讀取失敗');
    await shot(page, 'collection-retry-failed-' + motion);
    await retry.focus(); const before = await page.evaluate(() => imageAnimations); await page.keyboard.press('Enter'); await waitFor(() => heldImages.length === 1); heldImages.splice(0).forEach(f => f(true));
    await page.waitForFunction(() => document.querySelector('.album-big img').naturalWidth > 0 && !document.querySelector('.album-big img').hidden);
    assert.equal(await page.evaluate(() => document.activeElement.className), 'album-big', 'recovered link retains useful keyboard focus');
    assert.equal(await page.evaluate(() => imageAnimations > 0), motion === 'no-preference');
    if (motion === 'no-preference') assert.equal(await page.evaluate(before => imageAnimations > before, before), true, 'recovery fades in the image');
    await shot(page, 'collection-retry-recovered-' + motion);
  }, motion);
} finally { await browser.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); }
assert.deepEqual(failures, [], failures.join('\n'));
console.log('Collection interaction regressions passed.');
