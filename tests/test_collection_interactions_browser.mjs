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
async function handoffStayed(page, path) { await page.waitForTimeout(600); assert.equal(new URL(page.url()).pathname, path, 'failed handoff retains the source page'); assert.match(await page.locator('.toast').last().textContent(), /牌沒帶過去/); }
async function deckPanel(page, seed = false) {
  await page.goto(origin + '/fixture.html');
  await page.evaluate(async (seed) => { window.deckModule = await import('./decks.js'); if (seed) await deckModule.loadDecks(); }, seed);
  await page.evaluate(() => deckModule.openDecks({ where: '卡盒', current: () => ['red hair'], has: () => true, zh: t => t, apply: () => {} }));
}
// 逐格記下 fn 回傳的數字：看一下子跳多遠。
const frames = (page, act, fn, ms = 600) => page.evaluate(([act, fn, ms]) => new Promise(done => {
  const read = (0, eval)(fn), out = [read()];
  (0, eval)(act)();
  const t0 = performance.now();
  const tick = () => { out.push(read()); if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done(out); };
  requestAnimationFrame(tick);
}), [act, fn, ms]);
const biggestStep = list => Math.max(...list.slice(1).map((v, i) => Math.abs(v - list[i])));
try {
  // 2026-12-16：少載到一支模組，整頁只剩頂欄、按鈕沒反應，沒有說明也沒有重試（各頁 <head> 的開頁守門）。
  await test('every room carries the same boot guard', async () => {
    const guards = await Promise.all(['index', 'fuse', 'book', 'album', 'parse'].map(async name => {
      const html = (await readFile(resolve(root, frontend, name + '.html'), 'utf8')).replaceAll('\r\n', '\n');
      const at = html.indexOf('<!-- 開頁守門');
      assert.ok(at > 0 && at < html.indexOf('src='), name + ' puts the guard before the first file');
      return html.slice(at, html.indexOf('</script>', at));
    }));
    assert.equal(new Set(guards).size, 1);
  });
  for (const [file, what] of [['engine.js', 'module'], ['lexicon.json', 'card library']]) await test(`a ${what} lost once reloads by itself`, async page => {
    let lost = 0;
    await page.route('**/' + file + '*', route => lost++ ? route.continue() : route.abort());
    await page.goto(origin + '/book.html');
    await page.locator('.book-cell:not(.is-skel)').first().waitFor({ timeout: 15000 });
    assert.equal(await page.locator('#boot-failed').count(), 0);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('mochi.bootretry.v1')), null, 'the retry count starts over');
  });
  await test('a module that never loads explains itself instead of reloading forever', async page => {
    let loads = 0;
    page.on('framenavigated', f => { if (f === page.mainFrame()) loads++; });
    await page.route('**/engine.js*', route => route.abort());
    await page.goto(origin + '/book.html');
    await page.locator('#boot-failed button').waitFor({ timeout: 15000 });
    await page.waitForTimeout(800);
    assert.equal(loads, 3, 'two automatic retries, then stop');
    assert.match(await page.locator('#boot-failed').textContent(), /沒載完整.*重試/);
    await page.unroute('**/engine.js*');
    await page.locator('#boot-failed button').click();
    await page.locator('.book-cell:not(.is-skel)').first().waitFor({ timeout: 15000 });
  });
  // 2026-12-16 專案主：卡冊點「篩選」會跳、沒有過渡（一格跳 58px，有小分類時 162px）。
  await test('the filter button slides the grid instead of jumping', async page => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await book(page);
    await page.waitForTimeout(600);
    const top = `() => document.querySelector('#book-grid').getBoundingClientRect().top`;
    const press = `() => document.querySelector('#book-filters').click()`;
    const pick = name => `() => [...document.querySelectorAll('#book-suits button')].find(b => b.textContent.includes('${name}')).click()`;
    // 換到有小分類的花色：小分類長出來，牌格只往下，不先往上彈。
    const grown = await frames(page, pick('服裝'), top, 900);
    assert.ok(Math.min(...grown) >= grown[0] - 1, 'the grid never bounces up: ' + grown.map(Math.round).join(' '));
    for (const step of ['fold', 'unfold']) {
      const list = await frames(page, press, top);
      const total = Math.abs(list.at(-1) - list[0]);
      assert.ok(total > 60, step + ' changes the height');
      assert.ok(new Set(list.map(Math.round)).size > 5 && biggestStep(list) < total * 0.75, step + ' moves over several frames: ' + list.map(Math.round).join(' '));
    }
    // 捲到中間：工具列自己收放，牌不動。
    await page.evaluate(() => scrollTo(0, 900));
    await page.waitForTimeout(500);
    for (const step of ['first', 'second']) assert.ok(biggestStep(await frames(page, press, top)) < 1, step + ' press keeps the cards still while scrolled');
  }, 'no-preference');
  for (const [kind, size, limit] of [['desktop', { width: 1440, height: 900 }, 300], ['phone', { width: 390, height: 844 }, 260]]) await test(`searching the book brings the first match up on ${kind}`, async page => {
    await page.setViewportSize(size);
    await book(page);
    await page.waitForTimeout(500);
    await page.locator('#book-q').fill('帽子');
    await page.waitForTimeout(900);
    const first = page.locator('.book-cell:not(.is-skel)').first();
    assert.ok((await first.boundingBox()).y < limit, 'first match sits near the top');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'book-q', 'typing keeps focus');
    // 只剩幾張、一張都沒有：搜尋框不會掉回原位。
    const y = (await page.locator('#book-q').boundingBox()).y;
    await page.locator('#book-q').fill('zzzzz');
    await page.waitForTimeout(500);
    assert.ok(Math.abs((await page.locator('#book-q').boundingBox()).y - y) < 2);
    await page.locator('#book-q').fill('');
    await page.waitForTimeout(500);
    assert.ok(Math.abs((await page.locator('#book-q').boundingBox()).y - y) < 2);
  });
  // 2026-12-16：打開的偏好卡牌托盤蓋住抽並生圖、付印鈕（1366 寬只露出四成、兩成）。
  await test('an open favorites tray never hides the print buttons', async page => {
    const tags = ['1girl', 'red hair', 'long hair', 'smile', 'kimono', 'glasses', 'hat', 'dress', 'beach', 'night', 'standing', 'ponytail'];
    await page.route('**/api/fav-hand', route => route.fulfill({ json: { ok: true, tags, rev: 1 } }));
    await page.addInitScript(tags => { for (const k of ['mochi.hand.v1', 'mochi.fuse.hand.v1']) { localStorage.setItem(k, JSON.stringify(tags)); localStorage.setItem(k + '.open', 'true'); } }, tags);
    const shown = selectors => page.evaluate(selectors => Math.max(0, ...selectors.map(s => {
      const n = document.querySelector(s), r = n?.getBoundingClientRect();
      if (!r?.width) return 0;
      let seen = 0;
      for (let i = 0.05; i < 1; i += 0.1) for (let j = 0.1; j < 1; j += 0.2) if (n.contains(document.elementFromPoint(r.left + r.width * i, r.top + r.height * j))) seen++;
      return seen / 50;
    })), selectors);
    for (const [width, height] of [[1280, 720], [1366, 768], [1440, 900], [1920, 950]]) {
      await page.setViewportSize({ width, height });
      await page.goto(origin + '/index.html');
      await page.locator('.fav-hand[data-open="true"] .fav-card').first().waitFor();
      await page.waitForTimeout(900);
      assert.ok(await shown(['#go-bar .btn-primary', '#go-float .btn-primary']) > 0.95, `draw button at ${width}×${height}`);
      // 2026-12-17 專案主：墨池的托盤照最早的位置，置中（不再靠右讓開字盒）；收著的標籤才會跟抽牌列對齊。
      const off = await page.evaluate(() => { const r = document.querySelector('.fav-hand').getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - document.documentElement.clientWidth / 2); });
      assert.ok(off < 8, `the tray stays centred at ${width}`);
      await page.goto(origin + '/fuse.html');
      await page.locator('.fav-hand[data-open="true"] .fav-card').first().waitFor();
      await page.waitForTimeout(900);
      const tray = await page.evaluate(() => document.querySelector('.fav-hand').getBoundingClientRect().right - document.querySelector('.side').getBoundingClientRect().left);
      assert.ok(tray <= 0, `the tray stays off the print column at ${width}`);
    }
  });
  await test('fuse fine edits undo in order without losing pins or proof swaps', async page => {
    await page.goto(origin + '/fuse.html?debug');
    await page.waitForFunction(() => window.fuse?.trials.length === 4);
    await page.evaluate(() => window.fuse.place('red hair'));
    await page.waitForFunction(() => window.fuse.trials.every(t => t.mine.includes('red hair')));
    const proofs = () => page.evaluate(() => window.fuse.trials.map(t => [t.seed, t.positive]));
    const before = await proofs();
    const card = page.locator('.plate-card[data-tag="red hair"]').first();
    await card.press('+');
    await card.press('+');
    assert.ok(await page.evaluate(() => window.fuse.bed.weights?.['red hair'] > 1));
    await page.keyboard.press('z');
    assert.equal(await page.evaluate(() => window.fuse.bed.weights?.['red hair'] ?? 1), 1);
    assert.deepEqual(await proofs(), before);
    for (const ghost of await page.locator('#plate .ghost-card').all()) {
      await ghost.evaluate(n => n.click());
      await page.locator('.swap-ghost').evaluate(n => n.click());
      if (JSON.stringify(await proofs()) !== JSON.stringify(before)) break;
    }
    const swapped = await proofs();
    assert.notDeepEqual(swapped, before);
    assert.ok(await page.evaluate(() => document.activeElement.matches('.swap-ghost')));
    await page.keyboard.press('Escape');
    assert.ok(await page.evaluate(() => document.activeElement.matches('.ghost-card')));
    await page.evaluate(() => window.fuse.reroll());
    await page.waitForFunction(seed => window.fuse.trials[0].seed !== seed, before[0][0]);
    await page.locator('#undo').evaluate(n => n.click());
    assert.deepEqual(await proofs(), swapped);
    await page.locator('#undo').evaluate(n => n.click());
    assert.deepEqual(await proofs(), before);
    await page.keyboard.press('Control+Shift+z');
    assert.deepEqual(await proofs(), swapped);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await proofs(), before);
    assert.deepEqual(await page.evaluate(() => window.fuse.bed.pins), ['red hair']);
    await page.fill('#case-q', 'hair');
    await page.keyboard.press('Escape');
    assert.equal(await page.inputValue('#case-q'), '');
    assert.ok(await page.evaluate(() => document.activeElement.id === 'case-q'));
  });
  await test('another room finishing never grows the header', async page => {
    let jobs = [];
    await page.route('**/api/gen/active*', route => route.fulfill({ json: { jobs } }));
    for (const width of [1280, 1366, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      jobs = [];
      await page.goto(origin + '/index.html');
      await page.locator('#ping').waitFor();
      await page.waitForTimeout(700);
      const before = await page.locator('.mast').evaluate(n => n.offsetHeight);
      jobs = Array.from({ length: 12 }, (_, i) => ({ id: 'f' + i, origin: 'fuse', state: 'done', finishedAt: i + 1 }));
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.locator('#gen-badge').waitFor();
      assert.equal((await page.locator('#gen-badge').textContent()).trim(), '12');
      assert.match(await page.locator('#gen-badge').getAttribute('title'), /疊印台.*印好了 12 張/);
      assert.equal(await page.locator('.mast').evaluate(n => n.offsetHeight), before, `header height at ${width}`);
    }
  });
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
    // 收著的時候找牌：照收著（結果多露兩排），第一張在工具列底下、不用再捲。
    await page.locator('#book-q').fill('hair');
    await page.waitForFunction(() => document.getElementById('book-results').textContent !== '' && scrollY < 700);
    await page.waitForTimeout(500);
    assert.equal(await folded.count(), 1, 'searching keeps the toolbar folded');
    const tools = await page.locator('#book-tools').boundingBox();
    const hit = (await first.boundingBox()).y;
    assert.ok(hit >= tools.y + tools.height && hit < 200, 'first match sits right under the toolbar');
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
  // 群組書架：假的 /api/card-groups（box.fail：接下來幾次存檔回 500；box.wait：存檔要等多久才回）。
  const groupBook = async page => {
    const box = { fail: 0, wait: 0, posts: 0, groups: [{ id: 'g1', name: '長相 A', section: 'feature', tags: ['red hair', 'long hair', 'blue eyes'], updatedAt: 1 }, { id: 'g2', name: '場景 A', section: 'env', tags: ['beach'], updatedAt: 1 }] };
    await page.route('**/api/card-groups', async route => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ json: { ok: true, groups: box.groups } });
      box.posts++;
      if (box.fail > 0) { box.fail--; return route.fulfill({ status: 500, json: { ok: false, error: '磁碟忙' } }); }
      if (box.wait) await new Promise(r => setTimeout(r, box.wait));
      const g = req.postDataJSON(), group = { ...g, id: g.id || 'new' + box.posts, updatedAt: Date.now() };
      box.groups = box.groups.some(x => x.id === group.id) ? box.groups.map(x => x.id === group.id ? group : x) : [...box.groups, group];
      return route.fulfill({ json: { ok: true, group, groups: box.groups } });
    });
    await book(page);
    box.tab = name => page.locator('#book-suits .suit-tab', { hasText: name });
    box.tile = id => page.locator(`.bs-tile[data-id="${id}"]`);
    box.look = () => page.evaluate(() => ({
      head: !document.querySelector('#book-shelf-head').hidden,
      shown: document.querySelector('#book-results').textContent,
      suit: document.querySelector('#book-suits [aria-pressed="true"]')?.textContent || '',
      group: document.querySelector('.bs-tile[aria-pressed="true"]')?.dataset.id || '',
    }));
    await box.tab('全部').click();
    await box.tile('g1').click();
    await page.waitForFunction(() => document.querySelector('#book-results').textContent === '3');
    return box;
  };
  await test('leaving a group by its suit tab redraws the cards and lights the tab', async page => {
    const box = await groupBook(page);
    // 跟原本同一個花色（全部）：以前標頭收了，下面還是那一組的三張（2026-12-24）。
    await box.tab('全部').click();
    await page.waitForTimeout(300);
    const all = await box.look();
    assert.deepEqual([all.head, all.group, all.suit], [false, '', '全部']);
    assert.ok(Number(all.shown.replace(/\D/g, '')) > 1000, 'all cards are back: ' + all.shown);
    // 別的花色：牌換了，那顆籤也要亮。
    await box.tile('g1').click();
    await page.waitForFunction(() => document.querySelector('#book-results').textContent === '3');
    await box.tab('服裝').click();
    await page.waitForTimeout(300);
    const wear = await box.look();
    assert.deepEqual([wear.head, wear.group], [false, '']);
    assert.match(wear.suit, /服裝/, 'the tab that was clicked is lit');
    assert.ok(Number(wear.shown.replace(/\D/g, '')) > 100 && wear.shown !== all.shown);
  });
  await test('leaving a group while a card is still being saved waits for it, then shows the suit', async page => {
    const box = await groupBook(page);
    box.wait = 500;
    await page.locator('.bsh-edit').click();
    await page.locator('.book-cell:not([data-ingroup="true"]):not(.is-skel) .card').first().click();
    await box.tab('服裝').click();
    await box.tab('場景').click();
    await page.waitForFunction(() => document.querySelector('#book-shelf-head').hidden);
    await page.waitForTimeout(300);
    const now = await box.look();
    assert.match(now.suit, /場景/, 'the last tab clicked wins');
    assert.equal(await page.locator('.book-cell:not(.is-skel) .card').first().getAttribute('data-suit'), 'scene');
    assert.equal(box.groups[0].tags.length, 4, 'the card was saved');
  });
  await test('a group save that failed in card details can be retried from the shelf', async page => {
    const box = await groupBook(page);
    await page.locator('.bsh-close').click();
    await page.locator('#book-q').fill('kimono');
    const cell = page.locator('.book-cell[data-tag="kimono"] > .card');
    await cell.waitFor();
    box.groups.push({ id: 'g3', name: '服裝 A', section: 'clothing', tags: [], updatedAt: 1 });
    await page.evaluate(async () => { await (await import('./card-groups.js')).loadGroups(); });
    await cell.click();
    box.fail = 1;
    await page.locator('.bs-detail .bs-chip', { hasText: '服裝 A' }).click();
    await page.waitForFunction(() => /磁碟忙/.test(document.querySelector('#toast').textContent));
    await page.keyboard.press('Escape');
    await page.locator('.sheet').waitFor({ state: 'detached' });
    await page.locator('#book-q').fill('');
    const retry = page.locator('#book-shelf .bsh-save');
    await retry.waitFor();
    assert.equal(await retry.innerText(), '存檔失敗 · 重試');
    const fits = await page.evaluate(() => { const r = document.querySelector('#book-shelf .bsh-save').getBoundingClientRect(), f = document.querySelector('.bs-fold').getBoundingClientRect(); return r.right <= f.left && r.height > 0; });
    assert.ok(fits, 'the retry button sits beside the fold button');
    // 以前點群組、＋ 都沒反應也沒說。
    for (const target of [box.tile('g2'), page.locator('.bs-new').first()]) {
      await page.evaluate(() => { document.querySelector('#toast').textContent = ''; });
      await target.click();
      await page.waitForFunction(() => /還沒存到/.test(document.querySelector('#toast').textContent));
    }
    assert.equal(box.posts, 1);
    await retry.click();
    await retry.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.querySelector('.bs-tile[data-id="g3"] .bs-count')?.textContent.startsWith('1'));
    // 張數在存好之前就先加上去了：等伺服器真的收到。
    await waitFor(() => box.groups.find(g => g.id === 'g3').tags.join() === 'kimono');
    await box.tile('g2').click();
    await page.waitForFunction(() => document.querySelector('#book-results').textContent === '1');
  });
  await test('a failed save keeps the group open when a suit tab is clicked', async page => {
    const box = await groupBook(page);
    await page.locator('.bsh-edit').click();
    box.fail = 1;
    await page.locator('.book-cell:not([data-ingroup="true"]):not(.is-skel) .card').first().click();
    await page.locator('#book-shelf-head .bsh-save', { hasText: '重試' }).waitFor();
    assert.equal(await page.locator('#book-shelf .bsh-save').count(), 0, 'the header already shows it');
    for (const name of ['全部', '服裝']) {
      await page.evaluate(() => { document.querySelector('#toast').textContent = ''; });
      await box.tab(name).click();
      await page.waitForFunction(() => /還沒存到/.test(document.querySelector('#toast').textContent));
      const now = await box.look();
      assert.deepEqual([now.head, now.group, now.suit], [true, 'g1', ''], name + ' leaves everything as it was');
    }
    // 提示上的「重試」：存好就能照常離開。
    await page.locator('#toast .toast-action').click();
    await waitFor(() => box.groups[0].tags.length === 4);
    await page.locator('#book-shelf-head .bsh-save', { hasText: '已儲存' }).waitFor();
    await box.tab('服裝').click();
    await page.waitForFunction(() => /服裝/.test(document.querySelector('#book-suits [aria-pressed="true"]')?.textContent || ''));
    assert.equal((await box.look()).head, false);
  });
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
  // 2026-12-16：「更多規則」併進規則那排；顯存從抽牌列上面搬到頂欄 Comfy 燈旁，點開才看細節。
  const GB = 1024 ** 3;
  const vramRoute = async (page, state) => {
    await page.route('**/api/vram', r => r.fulfill({ json: state.cpu ? { ok: true, gpu: false } : { ok: true, gpu: true, engine: false, name: 'RTX Test', total: 16 * GB, used: state.used * GB, util: 33, temp: 43 } }));
    await page.route('**/api/vram/free', r => { state.freed = (state.freed || 0) + 1; state.used = 1.5; return r.fulfill({ json: { ok: true } }); });
  };
  await test('more rules sits on the rules row and folds without leaving focusable controls', async page => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin + '/'); const btn = page.locator('#more-rules-btn'); await btn.waitFor();
    const rows = () => page.evaluate(() => [document.querySelector('.rule-main').offsetHeight, document.querySelector('#more-rules').offsetHeight]);
    const [row, closed] = await rows();
    assert.ok(row < 50, 'rules stay on one line at 1440: ' + row); assert.equal(closed, 0, 'folded panel takes no room');
    assert.equal(await page.locator('#draw-summary').isVisible(), false, 'nothing to list while every count is 0');
    await btn.focus(); await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('#more-rules')), false, 'Tab skips the folded panel');
    await btn.click(); assert.equal(await btn.getAttribute('aria-expanded'), 'true');
    const plus = page.locator('#more-rules .count-cell .stepper button:last-of-type'); await plus.first().waitFor();
    for (let i = 0; i < 4; i++) await plus.nth(i).click();
    await btn.click(); await page.waitForFunction(() => document.querySelector('#more-rules').offsetHeight === 0);
    assert.equal((await rows())[0], row, 'listing the counts must not push the row onto a second line');
    assert.equal(await page.locator('#draw-summary').isVisible(), true); assert.match(await btn.textContent(), /4/);
  });
  await test('VRAM lives beside the Comfy light and Escape closes only its panel', async page => {
    const state = { used: 7.5 }; await vramRoute(page, state); let link = true;
    await page.route('**/api/ping', r => r.fulfill({ json: { ok: link } }));
    await page.goto(origin + '/'); const chip = page.locator('#vram-chip'), pop = page.locator('#vram-pop');
    await page.waitForFunction(() => document.querySelector('.vram-chip-num')?.textContent === '7.5 GB');
    assert.equal(await page.evaluate(() => document.querySelector('#vram-chip').nextElementSibling.id), 'ping');
    assert.equal(await page.locator('#ping .ping-name').isVisible(), false, 'the reading replaces the Comfy label');
    await chip.click(); assert.equal(await pop.isVisible(), true); assert.match(await pop.textContent(), /RTX Test.*7\.5 \/ 16\.0 GB.*8\.5 GB.*33%.*43°C/);
    await page.keyboard.press('Enter'); assert.equal(state.freed || 0, 0, 'opening the panel must not arm the unload button');
    await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.vram-chip-num').textContent === '1.5 GB' && !document.querySelector('#vram-pop').dataset.freeing, null, { timeout: 5000 });
    assert.equal(state.freed, 1, 'a second press while freeing is ignored');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'ghost vram-unload', 'focus stays on the button');
    await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('#vram-pop').hidden);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'vram-chip');
    await chip.click(); link = false; await page.evaluate(() => dispatchEvent(new Event('online')));
    await page.waitForFunction(() => !document.querySelector('#vram-chip') && !document.querySelector('#vram-pop'));
    assert.equal(await page.locator('#ping .ping-name').isVisible(), true, 'offline shows the Comfy label again');
    assert.match(await page.locator('#go-offline').textContent(), /ComfyUI/);
    link = true; await page.evaluate(() => dispatchEvent(new Event('online'))); await chip.waitFor();
    state.cpu = true; await page.waitForFunction(() => document.querySelector('#vram-chip').hidden, null, { timeout: 5000 });
  });
  // 2026-12-17 專案主：淺色主題下圖上的按鈕看不到字；抽牌列、偏好卡牌、廢字簍要照最早的位置。
  const wall = async (page, theme) => {
    await page.addInitScript(t => {
      localStorage.setItem('mochi.theme.v1', t); localStorage.setItem('mochi.hand.v1.open', 'false');
      localStorage.setItem('mochi.shots.v1', JSON.stringify(Array.from({ length: 12 }, (_, i) => ({ id: 's' + i, status: 'done', seed: i + 1, pos: 'red hair', mine: ['red hair'], drawn: [], width: 832, height: 1216, rating: 'general', era: 'modern', image: '/api/recipes/files/x.svg?retry=' + i }))));
    }, theme);
    await page.goto(origin + '/'); await page.locator('#wall .shot').first().waitFor(); await page.waitForFunction(() => document.querySelector('#trash').textContent.includes('廢字簍'));
  };
  for (const theme of ['light', 'dark']) await test('buttons on a picture stay readable in the ' + theme + ' theme', async page => {
    imageMode = 'success'; await page.setViewportSize({ width: 1440, height: 900 }); await wall(page, theme);
    const shot = page.locator('#wall .shot').first(); await shot.scrollIntoViewIfNeeded(); await shot.hover();
    const low = await shot.locator('.shot-actions .btn').evaluateAll(list => list.filter(n => n.getClientRects().length).map(n => {
      const s = getComputedStyle(n), c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgba = v => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
      const lum = v => { const [r, g, b] = v.map(x => (x /= 255) <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
      const bg = rgba(s.backgroundColor), fg = rgba(s.color), a = bg[3] / 255, f = fg[3] / 255;
      // 圖可能全白、也可能全黑：兩種底都要看得清
      return Math.min(...[0, 255].map(under => { const back = bg.slice(0, 3).map(x => x * a + under * (1 - a)), ink = fg.slice(0, 3).map((x, i) => x * f + back[i] * (1 - f)), [hi, lo] = [lum(ink), lum(back)].sort((x, y) => y - x); return (hi + .05) / (lo + .05); }));
    }));
    assert.ok(low.length >= 5 && low.every(x => x >= 3), 'contrast ' + low.map(x => x.toFixed(1)).join(' '));
  });
  await test('floating bar, favorites and bin keep their original places', async page => {
    imageMode = 'success';
    for (const [width, height] of [[1280, 720], [1440, 900], [1990, 950]]) {
      await page.setViewportSize({ width, height }); await wall(page, 'light');
      const read = () => page.evaluate(() => { const box = s => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.left + b.width / 2, l: b.left, t: b.top, r: b.right, b: b.bottom }; }; return { go: box('#go-float'), tab: box('.fav-hand'), trash: box('#trash'), lib: box('#library'), w: document.documentElement.clientWidth }; });
      const home = await read();
      assert.ok(Math.abs(home.tab.x - home.w / 2) < 8 && width - home.trash.r < 40 && height - home.trash.b < 40, 'favorites centred, bin bottom right ' + JSON.stringify(home));
      await page.evaluate(() => { document.querySelector('#wall').style.minHeight = '3000px'; scrollTo(0, document.querySelector('#wall').getBoundingClientRect().top + scrollY + 300); });
      await page.waitForFunction(() => document.querySelector('#go-float').dataset.show === 'true'); await page.waitForTimeout(400);
      const r = await read();
      assert.ok(Math.abs(r.go.x - r.tab.x) < 2, 'favorites sit centred above the draw buttons'); assert.ok(r.tab.b <= r.go.t + 1 && r.go.r < r.trash.l);
      assert.deepEqual([r.trash.l, r.trash.t], [home.trash.l, home.trash.t], 'the bin never moves');
    }
  });
  for (const lang of ['zh-Hant', 'en']) await test('masthead stays on one row with the VRAM reading and a progress badge in ' + lang, async page => {
    await vramRoute(page, { used: 10.2 }); await page.addInitScript(l => localStorage.setItem('mochi.language.v1', l), lang);
    for (const path of ['/', '/fuse.html']) {
      await page.setViewportSize({ width: 1920, height: 900 }); await page.goto(origin + path);
      await page.waitForFunction(() => document.querySelector('.vram-chip-num')?.textContent === '10.2 GB' && document.querySelector('#gen-badge') && document.querySelector('#ckpt-pick-btn'));
      for (const width of [1280, 1320, 1360, 1366, 1400, 1401, 1420, 1440, 1500, 1536, 1600, 1760, 1920]) {
        await page.setViewportSize({ width, height: 900 }); await page.waitForTimeout(80);
        // 沒有徽章（平常）也要一排：以前只量有徽章的，1440～1480 平常反而是兩排。
        const bare = await page.evaluate(() => document.querySelector('.mast').offsetHeight);
        assert.ok(bare < 70, `${path} at ${width} without a badge: masthead ${bare}px`);
        const height = await page.evaluate(async () => { const b = document.querySelector('#gen-badge'); b.hidden = false; b.querySelector('.gen-badge-text').textContent = '99%'; await null; return document.querySelector('.mast').offsetHeight; });
        assert.ok(height < 70, `${path} at ${width}: masthead ${height}px`);
        await page.evaluate(() => { document.querySelector('#gen-badge').hidden = true; });
      }
      // 徽章走了，底模名要放回來（收起的淡出演完才量得到）。
      await page.setViewportSize({ width: 1536, height: 900 }); await page.waitForTimeout(900);
      const tight = () => page.evaluate(() => document.querySelector('.mast').dataset.tight || '');
      const before = await tight();
      await page.evaluate(() => { document.querySelector('#gen-badge').hidden = false; }); await page.waitForTimeout(400);
      await page.evaluate(() => { document.querySelector('#gen-badge').hidden = true; });
      await page.waitForFunction(t => (document.querySelector('.mast').dataset.tight || '') === t, before, { timeout: 3000 });
    }
  });
  await test('fuse library search folds the chips to one row and clearing it returns to the same place', async page => {
    await page.setViewportSize({ width: 1440, height: 900 }); await page.goto(origin + '/fuse.html');
    await page.locator('#case-tabs [data-tab="wear"]').click(); await page.locator('#case-grid .card').first().waitFor();
    const at = () => page.evaluate(() => [Math.round(document.querySelector('#case-scroll').scrollTop), document.querySelector('#case-groups').offsetHeight]);
    for (let i = 0; i < 4; i++) { await page.evaluate(() => { document.querySelector('#case-scroll').scrollTop += 500; }); await page.waitForTimeout(150); }
    const before = await at(); assert.ok(before[0] > 1000, 'scrolled down first: ' + before);
    await page.locator('#case-q').fill('red'); await page.waitForFunction(() => document.querySelector('#case-groups').dataset.slim !== undefined);
    const during = await at(); assert.equal(during[0], 0); assert.ok(during[1] < 44, 'chips stay on one row: ' + during[1]);
    await page.locator('#case-q').press('Escape'); await page.waitForFunction(() => document.querySelector('#case-groups').dataset.slim === undefined);
    assert.deepEqual(await at(), before);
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
