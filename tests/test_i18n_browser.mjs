// Real web6 pages with isolated API fixtures. Never sends a generation to ComfyUI.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
const require = createRequire(import.meta.url);
// Playwright: PLAYWRIGHT_MODULE, then a project/global install, then a local Codex runtime copy.
const { chromium } = (() => {
  const { homedir } = require('node:os');
  const tries = [process.env.PLAYWRIGHT_MODULE, 'playwright', resolve(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')].filter(Boolean);
  for (const name of tries) {
    try { return require(name); } catch {}
  }
  throw new Error('Playwright not found. Run: npm install --no-save playwright && npx playwright install chromium');
})();
const root = resolve(import.meta.dirname, '..'), out = process.env.BROWSER_RESULTS_DIR || await mkdtemp(resolve(tmpdir(), 'mochi-browser-'));
const frontend = existsSync(resolve(root, 'web6/index.html')) ? 'web6' : 'web';
await mkdir(out, { recursive: true });
const requests = [];
const at = Date.now(), ref = '/api/image?filename=fixture.svg&type=output';
const works = [{ id: 'fixture', name: '紅髮・我的作品', createdAt: new Date(at).toISOString(), positive: '1girl, red hair, kimono, outdoors', seed: 120, width: 832, height: 1216, rating: 'general', era: 'edo', pinned: ['red hair'], image: { file: 'fixture.svg' }, thumb: { file: 'fixture.svg' }, checkpoint: '我的底模.safetensors' }];
const history = [{ id: 'g1', at, ok: true, origin: 'fuse', positive: works[0].positive, mine: ['red hair'], seed: 120, width: 832, height: 1216, rating: 'general', era: 'edo', image: ref, ckpt: '我的底模.safetensors', drawMs: 45200, queueMs: 2300, loras: [] }, { id: 'g2', at: at - 86400000 * 5, ok: false, origin: 'mochi', positive: '1girl, red hair', seed: 123, rating: 'general', error: '' }];
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/recipes/files/') || url.pathname === '/api/image') {
    res.setHeader('Content-Type', 'image/svg+xml');
    res.end('<svg xmlns="http://www.w3.org/2000/svg" width="832" height="1216"><defs><linearGradient id="a" x2="1" y2="1"><stop stop-color="#60404b"/><stop offset="1" stop-color="#d9b17b"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#a)"/><circle cx="416" cy="430" r="190" fill="#e9d9b7"/><path d="M220 1050Q70 620 416 650Q762 620 612 1050Z" fill="#243339"/></svg>'); return;
  }
  if (url.pathname.startsWith('/api/')) {
    requests.push({ path: url.pathname, method: req.method });
    const data = {
      '/api/ping': { ok: true }, '/api/loras': { items: [], categories: [] },
      '/api/lora-push': { version: 0 }, '/api/checkpoints': { items: [] },
      '/api/workflows': { ok: true, items: [] }, '/api/comfy': { ok: true, url: 'http://127.0.0.1:8188' },
      '/api/sampling': { ok: true, base: { steps: 28, cfg: 5, sampler_name: 'euler', scheduler: 'normal' }, hires: { fast: {}, deep: {} } },
      '/api/gen/active': { ok: true, jobs: [] },
      '/api/genlog/stats': { ok: true, cards: { 'red hair': [8, 3, 2] }, models: [{ kind: 'ckpt', name: '我的底模', n: 8, fav: 3, discard: 2, failed: 1, drawMs: 45200, last: at, cards: ['red hair', 'kimono'], best: { image: ref, width: 832, height: 1216, rating: 'general' } }], total: 8, fav: 3, discard: 2 },
      '/api/genlog': { ok: true, items: history, total: history.length },
      '/api/genlog/bytag': { ok: true, items: [history[0]], total: 1 },
      '/api/recipes': { ok: true, items: works }, '/api/decks': { ok: true, decks: [{ id: 'custom', name: '紅髮・我的牌組', tags: ['red hair', 'kimono'], weights: { 'red hair': 1.2 } }] },
      '/api/negative-prompts': {
        ok: true, rules: { families: {}, ckpts: {}, workflows: {} }, guard: [],
        families: Object.fromEntries(['illustrious', 'krea2', 'zimage'].map(label =>
          [label, { label, base: ['blurry'], rating: { general: [], sensitive: [] } }])),
      },
      '/api/usage': { counts: {}, mine: {}, last: {} },
      '/api/discord/config': { ok: true, configured: false, enabled: false, mode: 'webhook' },
      // 卡冊的「提示詞」視窗（卡面自訂提示詞）：讀得到預設、標一張自訂的，不真的烘。
      '/api/card-art/custom': { ok: true, tags: ['red hair'] },
      '/api/card-art/prompt': { ok: true, tag: 'red hair', rating: 'general', kind: 'card', default: { positive: '1girl, solo, adult, red hair, portrait, simple background, sfw, general, masterpiece, best quality', negative: 'loli, shota, child, aged down, teenage, kid, toddler' }, custom: { positive: '1girl, solo, adult, red hair, braid', negative: 'blurry', at: 1 }, guard: ['loli', 'shota', 'child', 'aged down', 'teenage', 'kid', 'toddler'], baked: null, bake: { state: 'done', v: 'abc' } },
      // 解析池：GET 是設定面板的模型清單，POST 是解析結果（同一份就好；不碰 ComfyUI）。
      '/api/parse': { ok: true, installed: true, models: ['wd-vit-tagger-v3', 'wd-eva02-large-tagger-v3'], defaults: { model: 'wd-vit-tagger-v3', threshold: 0.35, characterThreshold: 0.85, exclude: '' }, sure: 0.7,
        tags: ['1girl', 'solo', 'red_hair', 'kimono', 'outdoors', 'smile', 'looking_at_viewer', 'not_a_real_tag_xyz'].map((tag, i) => ({ tag, sure: i < 4 })), settings: { model: 'wd-vit-tagger-v3', threshold: 0.35, characterThreshold: 0.85, exclude: '' }, tiers: [0.35, 0.7] },
    }[url.pathname] || { ok: true, items: [] };
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); return;
  }
  let name = decodeURIComponent(url.pathname).replace(/^\//, '') || 'index.html';
  let file = resolve(root, frontend, name);
  if (!existsSync(file)) file = resolve(root, 'web', name);
  if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
  try {
    res.setHeader('Content-Type', ({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.woff2': 'font/woff2', '.webp': 'image/webp', '.svg': 'image/svg+xml' })[extname(file)] || 'application/octet-stream');
    res.end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
const results = [], untranslated = new Set();
// 每個瀏覽器情境都封鎖生圖與中斷端點。
const newContext = browser.newContext.bind(browser);
browser.newContext = async (...args) => {
  const context = await newContext(...args);
  await context.route(/\/api\/(?:gen|interrupt)(?:\?|$)/, (route) => route.abort());
  return context;
};
async function scan(page, name) {
  await page.waitForTimeout(120);
  const data = await page.evaluate(() => {
    const han = /[\u3400-\u9fff]/, texts = [], issues = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode, p = n.parentElement;
      if (!p || p.closest('script, style, code, pre, textarea, [data-no-i18n], .language-picker') || !han.test(n.data)) continue;
      if (p.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && getComputedStyle(p).color !== 'rgba(0, 0, 0, 0)') texts.push(n.data.trim());
    }
    for (const n of document.querySelectorAll('.mast a, .language-picker, .panel-head .btn, .plate-acts button')) {
      const r = n.getBoundingClientRect();
      if (r.width && (r.left < -1 || r.right > innerWidth + 1)) issues.push({ text: n.textContent, rect: r.toJSON() });
    }
    return { texts: [...new Set(texts)].filter(Boolean), issues, lang: document.documentElement.lang, title: document.title, overflow: document.documentElement.scrollWidth > innerWidth + 1 };
  });
  data.texts.forEach((t) => untranslated.add(t));
  results.push({ name, ...data });
  return data;
}
try {
  // A fresh clone has no downloaded card manifest. The intro must still
  // initialize and show its text-card demonstration before setup finishes.
  {
    const context = await browser.newContext({ colorScheme: "dark",  locale: 'en-US', viewport: { width: 1440, height: 960 } });
    await context.route('https://**/*', (r) => r.abort());
    await context.route('**/cards/manifest.json', (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
    for (const route of ['/intro.html', '/tutorial.html']) {
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.stack || e.message));
      await page.goto(origin + route);
      try { await page.waitForFunction(() => !!window.__intro, null, { timeout: 20000 }); }
      catch (e) { console.log(JSON.stringify({ scenario: route + '-no-card-art', errors })); throw e; }
      await page.evaluate(() => document.querySelector('#gate').classList.add('is-gone'));
      if (route === '/intro.html') {
        await page.evaluate(() => __intro.seek(70));
        assert.equal(await page.locator('img[src="null"]').count(), 0, 'Image-only scenes must omit missing card-art sources');
      }
      await page.evaluate((t) => __intro.seek(t), route === '/intro.html' ? 55 : 52);
      await scan(page, route + '-no-card-art');
      assert.deepEqual(errors, [], route + ' initializes and seeks without downloaded card art');
      await page.close();
    }
    {
      // 原理頁也要在沒有卡面時打得開：範例牌改用純字的牌（2026-10-25 開源版 CI 抓到的）。
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.stack || e.message));
      await page.goto(origin + '/arch.html');
      await page.locator('#draw-tags .dtag').first().waitFor();
      for (const sel of ['#rating-ladder .rung:nth-child(1)', '#era-pick button:nth-child(1)', '#suits .suit:nth-child(3)']) await page.locator(sel).first().click();
      assert.ok(await page.locator('#hero-deck .card').count() > 0, 'Arch hero deals text cards without card art');
      assert.ok(await page.locator('#rating-cards .card').count() > 0, 'Arch rating samples fall back to text cards');
      await scan(page, '/arch.html-no-card-art');
      assert.deepEqual(errors, [], '/arch.html works without downloaded card art');
      await page.close();
    }
    {
      // 介紹頁也要在沒有卡面時打得開：扇形改用純字的牌。
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.stack || e.message));
      await page.goto(origin + '/about.html');
      await page.locator('#hero-fan .card').first().waitFor();
      await scan(page, '/about.html-no-card-art');
      assert.deepEqual(errors, [], '/about.html works without downloaded card art');
      await page.close();
    }
    await context.close();
  }
  // 工具列、空清單與各家參數使用隔離資料，涵蓋後端的新欄位。
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ colorScheme: "dark",  locale: 'en-US', viewport: { width, height: 960 }, reducedMotion: 'reduce' });
    const models = [
      { file: 'illustrious.safetensors', ckpt_name: 'illustrious.safetensors', title: 'Illustrious', format: 'illustrious', base_model: 'NoobAI' },
      { file: 'krea2.safetensors', ckpt_name: 'unet:krea2.safetensors', title: 'Krea 2', format: 'krea2', base_model: 'Krea 2' },
      { file: 'zimage.safetensors', ckpt_name: 'unet:zimage.safetensors', title: 'Z-Image', format: 'zimage', base_model: 'ZImageTurbo' },
    ];
    const loras = [
      { name: 'older.safetensors', file: 'older.safetensors', title: 'Older', folder: 'Fixture', base_model: 'Illustrious', modified: 100, usageCount: 2, favorite: false },
      { name: 'newer.safetensors', file: 'newer.safetensors', title: 'Newer', folder: 'Fixture', base_model: 'NoobAI', modified: 200, usageCount: 1, favorite: true },
      { name: 'other.safetensors', file: 'other.safetensors', title: 'Other model', folder: 'Fixture', base_model: 'Flux.1 D', modified: 150 },
      { name: 'unknown.safetensors', file: 'unknown.safetensors', title: 'Unspecified model', folder: 'Fixture', base_model: '', modified: 50 },
    ];
    const families = {
      illustrious: { steps: 25, cfg: 6.5, sampler: 'euler_ancestral', scheduler: 'normal' },
      krea2: { steps: 8, cfg: 1, sampler: 'euler', scheduler: 'simple' },
      zimage: { steps: 8, cfg: 1, sampler: 'res_multistep', scheduler: 'simple' },
    };
    await context.route('**/api/checkpoints', r => r.fulfill({ json: { items: models, current: models[0].ckpt_name } }));
    await context.route('**/api/loras', r => r.fulfill({ json: { items: loras, categories: ['Fixture'] } }));
    await context.route('**/api/sampling', r => r.fulfill({ json: { families, samplers: ['euler', 'euler_ancestral', 'res_multistep'], schedulers: ['normal', 'simple'] } }));
    await context.addInitScript(() => location.protocol === 'http:' && localStorage.setItem('mochi.tour.seen.v1', 'true'));
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    try {
      await page.goto(origin);
      await page.waitForFunction(() => !('booting' in document.documentElement.dataset));
      await page.locator('#ckpt-pick-btn').click();
      for (const family of ['krea2', 'zimage']) {
        await page.locator('#ckpt-list .lora-row').filter({ hasText: family === 'krea2' ? 'Krea 2' : 'Z-Image' }).click();
        const block = page.locator(`.fam-samp[data-family="${family}"]`);
        await block.waitFor();
        await page.waitForFunction(() => document.querySelector('.fam-samp [data-key="sampler"] select')?.options.length === 3);
        assert.equal(await block.locator('[data-key="steps"] input').inputValue(), '8');
        assert.equal(await block.locator('[data-key="cfg"] input').inputValue(), '1.0');
        assert.equal(await block.locator('[data-key="sampler"] select').inputValue(), families[family].sampler);
        assert.equal(await block.locator('[data-key="scheduler"] select').inputValue(), 'simple');
        await scan(page, `${width}-${family}-sampling`);
        await page.screenshot({ path: resolve(out, `${width}-${family}-sampling.png`) });
      }
      await page.keyboard.press('Escape');
      await page.locator('#lora-pick-btn').click();
      await page.locator('#lm-tools [data-base="match"]').waitFor();
      await scan(page, `${width}-lora-empty`);
      assert.equal(await page.locator('#lm-list .lora-empty').textContent(), 'No LoRA matches this checkpoint (Z-Image).Show all LoRA');
      await page.screenshot({ path: resolve(out, `${width}-lora-empty.png`) });
      await page.locator('#lm-search').fill('missing');
      await scan(page, `${width}-lora-search-empty`);
      assert.ok((await page.locator('#lm-list').innerText()).includes('No matching LoRA found for this checkpoint (Z-Image).'));
      await page.locator('#lm-search').fill('');
      await page.locator('#lm-tools [data-base="all"]').click();
      await page.locator('.lm-sort select').selectOption('new');
      assert.deepEqual(await page.locator('#lm-list .rt').evaluateAll(nodes => nodes.map(node => node.firstChild.textContent)), ['Newer', 'Other model', 'Older', 'Unspecified model']);
      await scan(page, `${width}-lora-tools`);
      for (const selector of ['.lm-bases', '.lm-sort select']) {
        assert.ok(!/[\u3400-\u9fff]/.test(await page.locator(selector).getAttribute('aria-label')), '工具列無障礙標籤已翻譯');
      }
      await page.screenshot({ path: resolve(out, `${width}-lora-tools.png`) });
      assert.deepEqual(errors, [], 'Checkpoint and LoRA panels must open without exceptions');
    } finally {
      await context.close();
    }
  }
  for (const width of [320, 390, 1440]) {
    const context = await browser.newContext({ colorScheme: "dark",  locale: 'en-US', viewport: { width, height: 960 }, reducedMotion: 'reduce' });
    await context.route('https://**/*', (r) => r.abort());
    await context.addInitScript(() => location.protocol === 'http:' && localStorage.setItem('mochi.settings.v1', JSON.stringify({ rating: 'general', n: 1 })));
    for (const route of ['/', '/fuse.html', '/book.html', '/album.html', '/parse.html']) {
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(origin + route + '?debug');
      await page.waitForFunction(() => !('booting' in document.documentElement.dataset));
      await page.locator('#language-select').waitFor();
      const name = `${width}-${route.replace(/\W/g, '') || 'ink'}`;
      await scan(page, name);
      await page.screenshot({ path: resolve(out, name + '.png'), fullPage: false });
      if (route === '/') {
        if (width < 1024) await page.locator('#lib-toggle').click();
        await page.locator('#lib-q').fill('紅髮');
        await page.waitForTimeout(200);
        await page.locator('#lib-grid .card[data-tag="red hair"]').click();
        if (width < 1024) await page.locator('.picker-done').click();
        assert.ok(await page.locator('#pool-well .card[data-tag="red hair"]').count(), 'Chinese search must work in English');
        await scan(page, name + '-pinned');
        await page.selectOption('#language-select', 'zh-Hant');
        await page.waitForFunction(() => document.documentElement.lang === 'zh-Hant' && document.querySelector('#pool-well .card[data-tag="red hair"]'));
        assert.equal(await page.locator('#pool-title').textContent(), '合成池');
        await page.selectOption('#language-select', 'en');
        await page.waitForFunction(() => document.documentElement.lang === 'en' && document.querySelector('#pool-well .card[data-tag="red hair"]'));
      }
      if (route === '/fuse.html') {
        await page.evaluate(() => { fuse.place('red hair'); fuse.pick(2); });
        const before = await page.evaluate(() => ({ bed: fuse.bed, proofs: fuse.trials.map((p) => p.positive) }));
        await scan(page, name + '-layers');
        await page.screenshot({ path: resolve(out, name + '-layers.png') });
        await page.selectOption('#language-select', 'zh-Hant');
        await page.waitForFunction(() => document.documentElement.lang === 'zh-Hant' && window.fuse?.bed?.pins.includes('red hair'));
        const after = await page.evaluate(() => ({ bed: fuse.bed, proofs: fuse.trials.map((p) => p.positive) }));
        assert.deepEqual(after, before, 'Language switching must preserve proof prompts and weights');
        await page.selectOption('#language-select', 'en');
        await page.waitForFunction(() => document.documentElement.lang === 'en' && window.fuse?.bed?.pins.includes('red hair'));
      }
      if (route === '/parse.html') {
        // 放一張圖：解析結果（牌、確定／可能、詞庫沒有的字、帶走的膠囊）也要是英文。
        await page.evaluate(async () => {
          const c = document.createElement('canvas'); c.width = 64; c.height = 96;
          const g = c.getContext('2d'); g.fillStyle = '#c55'; g.fillRect(0, 0, 64, 96);
          const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
          const dt = new DataTransfer(); dt.items.add(new File([blob], 'x.png', { type: 'image/png' }));
          const input = document.getElementById('parse-file'); input.files = dt.files; input.dispatchEvent(new Event('change'));
        });
        await page.waitForFunction(() => document.getElementById('parse-plate').dataset.state === 'done');
        await page.locator('.parse-more summary').click();
        await scan(page, name + '-parsed');
        await page.screenshot({ path: resolve(out, name + '-parsed.png') });
      }
      const socialMenu = page.locator('[popovertarget=social-menu]');
      for (const selector of route === '/' ? ['#pool-decks', '#pool-paste', '#wf-pick-btn', '#lora-pick-btn', '#ckpt-pick-btn', '#dc-btn', '.pose-btn'] : route === '/fuse.html' ? ['#rules-btn', '#decks-btn'] : route === '/book.html' ? ['#book-ach', '#book-grid .card:first-child'] : route === '/parse.html' ? ['#parse-gear', '#parse-trust [data-v="sure"]'] : ['.album-tile', '#album-tabs button:nth-child(2)', '#album-log .log-row', '#album-tabs button:nth-child(3)']) {
        const n = page.locator(selector).first();
        if (await n.count()) {
          // 手機上時代、人物、尺寸、姿勢、放牌收成一行摘要（app.js 的 .rule-sum）：先展開，順便掃展開後的字。
          if (selector === '.pose-btn' && await page.locator('.rule-sum').isVisible() && await page.locator('.rule-sum').getAttribute('aria-expanded') !== 'true') {
            await page.locator('.rule-sum').click(); await page.waitForTimeout(150); await scan(page, name + '-rules-open');
          }
          if (selector === '#dc-btn' && await socialMenu.isVisible()) await socialMenu.click();
          await n.click(); await page.waitForTimeout(250); await scan(page, name + selector);
          if (selector === '#book-grid .card:first-child') {
            // 詳情腳下的「提示詞」：打開卡面提示詞視窗，按修改看編輯狀態。
            await page.locator('.overlay:last-of-type .sheet button', { hasText: 'Prompt' }).last().click();
            await page.locator('.art-prompt').waitFor();
            await page.locator('.overlay:last-of-type .sheet button', { hasText: 'Edit' }).click();
            await page.waitForTimeout(200); await scan(page, name + '-art-prompt');
            await page.keyboard.press('Escape'); await page.waitForTimeout(180);
          }
          if (selector === '.album-tile') assert.equal(await page.locator('.sheet h2').textContent(), works[0].name, 'User image names must remain unchanged');
          if (selector === '.pose-btn') {
            await page.getByRole('button', { name: 'Open pose editor', exact: true }).click();
            await scan(page, name + '-pose-editor');
            await page.keyboard.press('Escape'); await page.waitForTimeout(180);
          }
          await page.keyboard.press('Escape'); await page.waitForTimeout(180);
        }
      }
      // 頂欄「社群」：加入 Discord 的小視窗（2026-10-27）。
      if (await socialMenu.isVisible()) await socialMenu.click();
      await page.locator('#community-btn').click();
      await page.locator('.community-sheet').waitFor(); await page.waitForTimeout(200); await scan(page, name + '-community');
      await page.keyboard.press('Escape'); await page.waitForTimeout(180);
      const learnMenu = page.locator('[popovertarget=learn-menu]');
      if (await learnMenu.isVisible()) await learnMenu.click();
      await page.locator('#tour-btn').click();
      await page.waitForTimeout(200); await scan(page, name + '-tour');
      await page.keyboard.press('Escape');
      if (width === 1440) {
        await page.keyboard.press('?'); await scan(page, name + '-keys'); await page.keyboard.press('Escape');
      }
      assert.deepEqual(errors, [], name + ' page errors');
      await page.close();
    }
    if (width !== 320) for (const route of ['/intro.html', '/tutorial.html']) {
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(origin + route);
      try { await page.waitForFunction(() => !!window.__intro, null, { timeout: 60000 }); }
      catch (e) { console.log(JSON.stringify({ route, errors, body: (await page.locator('body').innerText()).slice(0, 800) })); throw e; }
      await scan(page, `${width}${route}-gate`);
      await page.evaluate(() => document.querySelector('#gate').classList.add('is-gone'));
      const seconds = route === '/intro.html' ? [4, 28, 38, 55, 74, 91, 106, 128, 154, 175] : [4, 18, 35, 52, 69, 85, 101, 117, 133, 149, 166, 182, 198, 214, 230, 245, 260];
      for (const second of seconds) {
        await page.evaluate((t) => __intro.seek(t), second);
        await scan(page, `${width}${route}-${second}`);
        if (width === 1440 && [18, 128, 166].includes(second)) await page.screenshot({ path: resolve(out, route.slice(1, -5) + '-' + second + '.png') });
      }
      assert.deepEqual(errors, [], route + ' page errors');
      await page.close();
    }
    {
      // 原理頁：每一章能點的都點一遍（花色、架構圖、抽一張、互斥、附帶、分級、時代、房間），每一步都掃漏翻的中文。
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(origin + '/arch.html');
      await page.locator('#language-select').waitFor();
      await page.locator('#draw-tags .dtag').first().waitFor();
      const name = `${width}-arch`;
      await scan(page, name);
      await page.screenshot({ path: resolve(out, name + '.png'), fullPage: false });
      const clicks = ['#suits .suit:nth-child(4)', '.map-node[data-id="server"]', '#map-play', '#draw-rating button:nth-child(3)', '#draw-pins button:nth-child(2)', '#draw-go',
        '#mutex-chips button:nth-child(1)', '#mutex-chips button:nth-child(2)', '#mutex-switch', '#mutex-chips button:nth-child(3)', '#imply-pool .link-btn', '#imply-switch', '#imply-chips button:nth-child(2)',
        '#rating-ladder .rung:nth-child(2)', '#rating-ladder .rung:nth-child(3)', '#era-pick button:nth-child(1)', '#room-tabs button:nth-child(2)', '#room-tabs button:nth-child(3)', '#room-tabs button:nth-child(4)', '#room-tabs button:nth-child(5)'];
      for (const selector of clicks) {
        const n = page.locator(selector).first();
        if (!(await n.count())) continue;
        await n.scrollIntoViewIfNeeded(); await n.click(); await page.waitForTimeout(150);
        await scan(page, name + selector);
      }
      await page.locator('#draw-tags .dtag').first().hover(); await scan(page, name + '-why');
      assert.deepEqual(errors, [], name + ' page errors');
      await page.close();
    }
    {
      // 介紹頁（2026-10-27）：牌發好、每一段捲過一遍（浮上來），掃漏翻的中文和橫向捲動。
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(origin + '/about.html');
      await page.locator('#hero-fan .card').first().waitFor();
      const name = `${width}-about`;
      await scan(page, name);
      for (const id of ['rooms', 'community', 'start']) {
        await page.locator('#' + id).scrollIntoViewIfNeeded(); await page.waitForTimeout(150);
        await scan(page, `${name}-${id}`);
      }
      assert.ok(await page.locator('#discord-go a[href^="https://discord.gg/"]').count() === 1, 'About page links the Discord invite');
      assert.deepEqual(errors, [], name + ' page errors');
      await page.close();
    }
    await context.close();
  }
  const context = await browser.newContext({ colorScheme: "dark",  locale: 'zh-TW' });
  await context.route('https://**/*', (r) => r.abort());
  const page = await context.newPage(); await page.goto(origin + '/');
  assert.equal(await page.locator('html').getAttribute('lang'), 'zh-Hant');
  await page.selectOption('#language-select', 'en'); await page.waitForFunction(() => document.documentElement.lang === 'en');
  await page.goto(origin + '/book.html'); assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.selectOption('#language-select', 'auto'); await page.waitForFunction(() => document.documentElement.lang === 'zh-Hant');
  assert.equal(await page.evaluate(() => localStorage.getItem('mochi.language.v1')), null);
  await context.close();
  {
    // 放大卡（card-peek.js）：英文牌名跟 tag 一樣（1girl）時那行不再寫兩次；共用中文名的牌（旗袍：qipao、china dress）
    // 照放大卡的 data-tag 翻成自己的英文名；說明那幾行字和內容中間有空白（讀屏不會念成「CategoryWardrobe」）。
    const peekContext = await browser.newContext({ colorScheme: 'dark', locale: 'en-US' });
    await peekContext.route('https://**/*', (r) => r.abort());
    const peekPage = await peekContext.newPage();
    await peekPage.goto(origin + '/');
    await peekPage.waitForFunction(() => !('booting' in document.documentElement.dataset) && document.querySelector('.card[data-tag]'));
    const peeks = await peekPage.evaluate(async () => {
      const url = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/card-peek.js'));
      const m = await import(url);
      const anchor = document.querySelector('.card[data-tag]');
      const out = [];
      for (const [zh, tag] of [['旗袍', 'qipao'], ['旗袍', 'china dress'], ['1個女性', '1girl']]) {
        m.showPeek(anchor, { zh, tag, glyph: '衣', facts: [['花色', '服裝']] });
        await new Promise((r) => setTimeout(r, 30));
        const p = document.getElementById('card-peek');
        out.push({ name: p.querySelector('.card-peek-name').textContent, hidden: p.querySelector('.card-peek-en').hidden, fact: p.querySelector('.card-peek-facts div').textContent });
      }
      m.hidePeek(anchor);
      return out;
    });
    assert.deepEqual(peeks.map((p) => p.name), ['qipao', 'china dress', '1girl'], 'card peek names follow their own card');
    assert.deepEqual(peeks.map((p) => p.hidden), [true, true, true], 'card peek does not repeat a tag that equals the name');
    assert.ok(peeks.every((p) => /^[A-Za-z]+ \S/.test(p.fact)), 'card peek facts keep a space after the label: ' + peeks[0].fact);
    await peekContext.close();
  }
  assert.equal(requests.some((r) => ['/api/gen', '/api/discord'].includes(r.path)), false, 'Must not generate images or send messages');
  await writeFile(resolve(out, 'results.json'), JSON.stringify({ results, untranslated: [...untranslated] }, null, 2));
  const geometryIssues = results.filter((r) => r.overflow || r.issues.length).map((r) => ({ name: r.name, issues: r.issues, overflow: r.overflow }));
  const residual = [...untranslated].filter((text) => /[\u3400-\u9fff]/.test(text.replaceAll('我的底模', '')));
  console.log(JSON.stringify({ scenarios: results.length, untranslatedUI: residual, geometryIssues }, null, 2));
  assert.deepEqual(geometryIssues, [], 'No horizontal page or navigation overflow');
  assert.deepEqual(residual, [], 'All visible UI copy is translated; custom model names are preserved');
} finally {
  await writeFile(resolve(out, 'results.json'), JSON.stringify({ results, untranslated: [...untranslated] }, null, 2));
  await browser.close(); server.close();
}
