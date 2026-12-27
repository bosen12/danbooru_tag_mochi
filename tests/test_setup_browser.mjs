// Real setup panel and translations, fake API. Never installs nodes or generates images.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { createRequire } from 'node:module';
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
const root = resolve(import.meta.dirname, '..'), frontend = existsSync(resolve(root, 'web6/index.html')) ? 'web6' : 'web';
const texts = {
  install: '選用：安裝 LoRA Manager 到 ComfyUI，安裝 Python 套件並加入詳情連結補丁；裝完要重開 ComfyUI',
  patch: '選用：修改 LoRA Manager 的 loras.js，讓詳情連結直接開啟指定 LoRA；不用重開 ComfyUI',
};
let snap, answers = [], afterRetry = null;
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/setup') {
    if (req.method === 'POST') {
      let raw = ''; for await (const part of req) raw += part;
      const answer = JSON.parse(raw); answers.push(answer);
      snap = answer.answer === 'retry' ? afterRetry : { ...snap, active: false, items: snap.items.map(it => ({ ...it, state: 'skip', text: '這次先不要' })) };
    }
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ok: true, ...snap })); return;
  }
  if (url.pathname === '/') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><html><head><script src="/language.js"></script><link rel="stylesheet" href="/tokens.css"><link rel="stylesheet" href="/styles.css"></head><body><script type="module" src="/i18n.js"></script><script type="module" src="/setup-panel.js"></script></body></html>'); return;
  }
  const name = decodeURIComponent(url.pathname).replace(/^\//, '');
  let file = resolve(root, frontend, name);
  if (!existsSync(file)) file = resolve(root, 'web', name);
  if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
  try {
    res.setHeader('Content-Type', ({ '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.woff2': 'font/woff2' })[extname(file)] || 'application/octet-stream');
    res.end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  for (const locale of ['en-US', 'zh-TW']) for (const action of ['install', 'patch']) {
    snap = { started: true, active: true, restart: false, items: [{ id: 'lora', title: 'LoRA Manager', state: 'ask', action, text: texts[action], answers: ['yes', 'no', 'never'] }] };
    answers = [];
    const context = await browser.newContext({ colorScheme: "dark",  locale, viewport: { width: 390, height: 844 } });
    await context.route('https://**/*', r => r.abort());
    await context.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const panel = page.locator('#setup-panel');
    await panel.waitFor();
    assert.equal(await panel.locator('.setup-answers button').count(), 3);
    assert.deepEqual(answers, [], 'Showing the question must not send an installation answer');
    const buttons = await panel.locator('.setup-answers button').allTextContents();
    assert.deepEqual(buttons, locale === 'en-US' ? ['Allow', 'Not now', 'Never ask'] : ['允許', '這次不要', '不要再問']);
    if (locale === 'en-US') assert.equal(/[\u3400-\u9fff]/.test(await panel.innerText()), false, 'Setup copy is translated');
    const answer = action === 'patch' ? 'never' : 'no';
    await panel.getByRole('button', { name: buttons[answer === 'never' ? 2 : 1], exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('.setup-answers'));
    assert.deepEqual(answers, [{ id: 'lora', answer }]);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Setup panel: installation/patch choices in English/Traditional Chinese passed');
  // ComfyUI not running: only waits left -> one title line, the eight identical waits merged into one row;
  // a choice made in this tab is kept; once ComfyUI starts and work begins, the panel opens by itself.
  const waitTitles = ['LoRA Manager', 'Hires 放大模型', '姿勢參考', '修臉（FaceDetailer）', '圖片解析（WD14 Tagger）', '烘焙卡面', '敏感、色情卡面', '角色卡面'];
  const waitingSnap = () => ({ started: true, active: true, restart: false, items: [
    { id: 'cards', title: '卡面插畫', state: 'done', text: '' },
    ...waitTitles.map((title, i) => ({ id: 'w' + i, title, state: 'wait', text: '等 ComfyUI 開起來' })),
  ] });
  const openPage = async (locale) => {
    const context = await browser.newContext({ colorScheme: "dark",  locale, viewport: { width: 1440, height: 900 } });
    await context.route('https://**/*', r => r.abort());
    await context.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const panel = page.locator('#setup-panel');
    await panel.waitFor();
    return { context, page, panel, errors };
  };
  for (const locale of ['en-US', 'zh-TW']) {
    snap = waitingSnap();
    const { context, page, panel, errors } = await openPage(locale);
    assert.equal(await panel.getAttribute('data-collapsed'), 'true', 'Waiting for ComfyUI starts collapsed');
    assert.equal(await panel.locator('.setup-head').getAttribute('aria-expanded'), 'false');
    await page.waitForFunction(() => !/[\u3400-\u9fff]/.test(document.querySelector('.setup-title').textContent) || document.documentElement.lang !== 'en');
    assert.equal(await panel.locator('.setup-title').textContent(), locale === 'en-US' ? 'First-time setup: waiting for ComfyUI (8 left)' : '第一次使用：等 ComfyUI 開起來（還有 8 項）');
    await panel.locator('.setup-head').click();
    assert.equal(await panel.getAttribute('data-collapsed'), 'false');
    assert.equal(await panel.locator('.setup-item').count(), 1, 'Eight identical waits become one row');
    assert.equal(await panel.locator('.setup-names > span').count(), 8);
    if (locale === 'en-US') assert.equal(/[\u3400-\u9fff]/.test(await panel.innerText()), false, 'Waiting copy is translated');
    await page.reload();
    await panel.waitFor();
    assert.equal(await panel.getAttribute('data-collapsed'), 'false', 'A choice made in this tab is kept');
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    snap = waitingSnap();
    const { context, page, panel, errors } = await openPage('zh-TW');
    assert.equal(await panel.getAttribute('data-collapsed'), 'true');
    snap = { ...snap, items: snap.items.map(it => it.id === 'w0' ? { ...it, state: 'run', text: '安裝到 ComfyUI 的 custom_nodes' } : it) };
    await page.waitForFunction(() => document.querySelector('#setup-panel')?.dataset.collapsed === 'false', null, { timeout: 10000 });
    assert.match(await panel.locator('.setup-title').textContent(), /^第一次使用：準備中 0\/8$/);
    assert.equal(await panel.locator('.setup-item').count(), 2, 'The running step gets its own row; the rest still share one');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Setup panel: waiting for ComfyUI stays one collapsed line and opens when work starts');
  {
    snap = { started: true, active: true, items: [{ id: 'engine_warm', state: 'run', title: '內建引擎預熱', text: '載入模型', progress: 0.62 }] };
    const { context, page, panel, errors } = await openPage('zh-TW');
    await page.setViewportSize({ width: 320, height: 640 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await panel.locator('.setup-bar').waitFor();
    assert.equal((await panel.innerText()).match(/62%/g)?.length, 1);
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
    snap.items[0].progress = 0.82;
    await page.waitForFunction(() => document.querySelector('.setup-title')?.textContent.includes('82%'));
    assert.equal(await panel.locator('.setup-item').evaluate(el => el.style.getPropertyValue('--setup-p')), '0.82');
    await panel.locator('.setup-head').click();
    assert.match(await panel.innerText(), /82%/);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Setup panel: mobile warmup progress stays visible without duplicate percentages');
  // A step failed: the panel used to say "Setup complete" and vanish after about 8 seconds (2026-12-27).
  const failedSnap = () => ({ started: true, active: false, restart: false, items: [
    { id: 'pillow', title: '預覽縮圖（Pillow）', state: 'done', text: '' },
    { id: 'cards', title: '卡面插畫', state: 'error', text: '下載失敗，詳情在 data/setup.log（下次啟動接著抓）', impact: '還沒下載到的牌先沒有插畫；抽牌、生圖照常', retry: true },
    { id: 'engine', title: '內建生圖引擎', state: 'error', text: '請更新 NVIDIA 顯示卡驅動程式，再重新開啟墨池', impact: '沒有開 ComfyUI 的話先不能生圖；抽牌照常' },
  ] });
  for (const locale of ['zh-TW', 'en-US']) for (const width of [1440, 390, 360]) for (const colorScheme of ['light', 'dark']) {
    // Every combination only when taking screenshots (SHOT_DIR=…); three of them cover the behaviour.
    if (!process.env.SHOT_DIR && !['zh-TW 1440 light', 'en-US 390 light', 'en-US 360 dark'].includes(`${locale} ${width} ${colorScheme}`)) continue;
    snap = failedSnap(); answers = [];
    const { context, page, panel, errors } = await openPage(locale);
    await page.emulateMedia({ colorScheme });
    await page.evaluate((c) => { document.documentElement.dataset.theme = c; }, colorScheme);
    await page.setViewportSize({ width, height: 844 });
    // Only the first pass sits through the old auto-hide time.
    await page.waitForTimeout(width === 1440 && colorScheme === 'light' && locale === 'zh-TW' ? 9500 : 900);
    assert.ok(await panel.isVisible(), 'A failed step does not vanish on its own');
    const text = await panel.innerText();
    if (locale === 'zh-TW') {
      assert.match(text, /有 2 項沒準備好/);
      assert.doesNotMatch(text, /準備完成/);
      assert.match(text, /下載失敗[\s\S]*沒有插畫/, 'Says what is affected');
    } else assert.equal(/[\u3400-\u9fff]/.test(text), false, 'Failure copy is translated: ' + text);
    assert.equal(await panel.locator('.setup-answers button').count(), 1, 'Only the step that can be retried has a button');
    assert.ok(await panel.evaluate((n) => n.scrollWidth <= n.clientWidth), 'Nothing is cut off sideways');
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/setup-${locale}-${width}-${colorScheme}.png` });
    if (width === 390) {
      // Retry sends one request for that step; a second failure with the same reason is still shown; success clears it.
      afterRetry = { ...failedSnap(), active: true, items: failedSnap().items.map((it) => it.id === 'cards' ? { id: it.id, title: it.title, state: 'run', text: '再試一次…' } : it) };
      await panel.locator('.setup-answers button').click();
      await page.waitForFunction(() => document.querySelector('#setup-panel')?.dataset.phase === 'active');
      assert.deepEqual(answers, [{ id: 'cards', answer: 'retry' }]);
      snap = failedSnap();
      await page.waitForFunction(() => document.querySelector('#setup-panel')?.dataset.phase === 'failed', null, { timeout: 8000 });
    }
    await panel.locator('.setup-foot button').last().click();
    await page.waitForFunction(() => !document.querySelector('#setup-panel'));
    // Closed stays closed in this tab (the four rooms are separate pages); a different failure is shown again.
    await page.reload();
    await page.waitForTimeout(500);
    assert.equal(await panel.count(), 0, 'Closed stays closed after changing rooms');
    if (width === 360) {
      snap.items.push({ id: 'face', title: '修臉（FaceDetailer）', state: 'error', text: '安裝失敗，詳情在 data/setup.log（下次啟動接著做）', retry: true });
      await page.reload();
      await panel.waitFor();
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    // Everything succeeded: unchanged, says so and leaves by itself.
    snap = { started: true, active: true, restart: false, items: [{ id: 'cards', title: '卡面插畫', state: 'run', text: '檢查檔案…' }] };
    const { context, page, panel } = await openPage('zh-TW');
    snap = { started: true, active: false, restart: false, items: [{ id: 'cards', title: '卡面插畫', state: 'done', text: '' }] };
    await page.waitForFunction(() => document.querySelector('.setup-title')?.textContent === '準備完成', null, { timeout: 8000 });
    assert.equal(await panel.locator('.setup-foot').isVisible(), false);
    await page.waitForFunction(() => !document.querySelector('#setup-panel'), null, { timeout: 12000 });
    await context.close();
  }
  {
    // ComfyUI never opened, card art failed: only waits are left, so say what failed instead of "in progress" forever.
    snap = { ...waitingSnap() };
    snap.items = snap.items.map((it) => it.id === 'cards' ? { ...failedSnap().items[1] } : it);
    const { context, page, panel } = await openPage('zh-TW');
    assert.equal(await panel.locator('.setup-title').textContent(), '沒準備好：卡面插畫');
    // Collapsed by hand, then another step fails: opens like it does for a new question.
    await panel.locator('.setup-head').click();
    assert.equal(await panel.getAttribute('data-collapsed'), 'true');
    snap = { ...snap, items: [...snap.items, failedSnap().items[2]] };
    await page.waitForFunction(() => document.querySelector('#setup-panel')?.dataset.collapsed === 'false', null, { timeout: 8000 });
    await panel.locator('.setup-foot button').last().click();
    await page.waitForFunction(() => !document.querySelector('#setup-panel'));
    snap = { ...snap, items: snap.items.map((it) => it.id === 'w0' ? { ...it, state: 'run', text: '安裝到 ComfyUI 的 custom_nodes' } : it) };
    await panel.waitFor({ timeout: 10000 });
    assert.equal(await panel.getAttribute('data-phase'), 'active', 'Comes back once ComfyUI starts and work begins');
    await context.close();
  }
  console.log('Setup panel: failed steps stay, say what is affected, can be retried or closed');
} finally {
  await browser?.close();
  await new Promise(r => server.close(r));
}
