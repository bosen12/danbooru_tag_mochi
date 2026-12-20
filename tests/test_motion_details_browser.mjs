// Isolated real-page motion checks; generation and Discord endpoints are never forwarded.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw;
for (const m of [process.env.PLAYWRIGHT_MODULE, 'playwright', resolve(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')].filter(Boolean)) {
  try { pw = require(m); break; } catch {}
}
assert.ok(pw, 'Playwright is installed');
const root = resolve(import.meta.dirname, '..'), web = existsSync(resolve(root, 'web6')) ? 'web6' : 'web';
const out = process.env.BROWSER_RESULTS_DIR || await mkdtemp(resolve(tmpdir(), 'mochi-motion-details-'));
await mkdir(out, { recursive: true });
const writes = [], failures = [], errors = [];
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    if (!['GET', 'HEAD'].includes(req.method)) { writes.push(url.pathname); return res.writeHead(403).end(); }
    const data = {
      '/api/ping': { ok: true }, '/api/gen/active': { ok: true, jobs: [] },
      '/api/usage': { counts: {}, mine: {}, last: {} }, '/api/decks': { ok: true, decks: [] },
      '/api/recipes': { ok: true, items: [] }, '/api/lora-push': { version: 0 },
      '/api/discord/config': { ok: true, configured: false, enabled: false },
      '/api/sampling': { ok: true, base: { steps: 28, cfg: 5, sampler_name: 'euler', scheduler: 'normal' }, hires: { fast: {}, deep: {} } },
    }[url.pathname] || { ok: true, items: [], categories: [] };
    res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(data));
  }
  let file = resolve(root, web, decodeURIComponent(url.pathname).slice(1) || 'index.html');
  if (!existsSync(file)) file = resolve(root, 'web', decodeURIComponent(url.pathname).slice(1));
  if (!file.startsWith(root + sep)) return res.writeHead(403).end();
  try {
    res.setHeader('Content-Type', ({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' })[extname(file)] || 'application/octet-stream');
    res.end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await pw.chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
async function check(name, fn) {
  try { await fn(); console.log('PASS ' + name); }
  catch (e) { failures.push(name + ': ' + e.message); console.error('FAIL ' + name + ': ' + e.message); }
}
try {
  for (const lang of ['zh-Hant', 'en']) for (const reduced of [false, true]) for (const mobile of [false, true]) {
    const context = await browser.newContext({ colorScheme: "dark",  viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
    await context.addInitScript(lang => { localStorage.setItem('mochi.tour.seen.v1', 'true'); localStorage.setItem('mochi.language.v1', lang); }, lang);
    const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
    const label = `${lang}/${reduced ? 'reduced' : 'normal'}-${mobile ? 'mobile' : 'desktop'}`;
    await page.goto(origin);
    await page.waitForSelector('.quick-starters-more');
    await page.evaluate(async () => {
      const S = await import('./store.js'), E = await import('./engine.js');
      const data = await (await fetch('./lexicon.json')).json();
      S.saveSettings(E.sanitizeSettings({ rating: 'general', counts: { feature: 1, clothing: 1, pose: 1, env: 1 } }, data));
    });
    await page.reload(); await page.waitForSelector('.quick-starters-more');
    await check(label + ' menus open and close, keyboard and motion preferences', async () => {
      const state = await page.evaluate(async mobile => {
        let panel, toggle, keyboard = true;
        const tick = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        let wrap;
        if (mobile) {
          const { footMore } = await import('./foot-more.js');
          const [b,c,d] = Array.from({length:3}, () => document.createElement('button'));
          [,wrap] = footMore(b,[c,d]);
          document.body.append(wrap);
          panel = wrap.querySelector('.foot-more-menu');
          toggle = wrap.querySelector('.foot-more-btn');
        } else {
          panel = document.getElementById('learn-menu');
          toggle = document.querySelector('[popovertarget=learn-menu]');
        }
        const animated = () => panel.getAnimations().some(a => a.transitionProperty === 'opacity');
        toggle.click();
        await tick();
        const open = animated();
        if (mobile) {
          const press = key => document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{ key, bubbles:true }));
          press('ArrowDown');
          keyboard = document.activeElement === panel.lastElementChild;
          press('Home');
          keyboard &&= document.activeElement === panel.firstElementChild;
        } else {
          const items = [...panel.querySelectorAll('a[href], button:not([disabled])')];
          const press = key => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
          press('ArrowDown');
          keyboard = document.activeElement === items[0];
          press('End');
          keyboard &&= document.activeElement === items[items.length - 1];
          press('Home');
          keyboard &&= document.activeElement === items[0];
        }
        await Promise.allSettled(panel.getAnimations().map(a => a.finished));
        window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'}));
        getComputedStyle(panel).opacity;
        const close = animated();
        await Promise.allSettled(panel.getAnimations().map(a => a.finished));
        const hidden = getComputedStyle(panel).display === 'none';
        wrap?.remove();
        document.getElementById('settings-btn').click();
        const level = document.getElementById('motion-level');
        const {reducedMotion, lightMotion, flip} = await import('./motion.js');
        const probe = document.createElement('div');
        probe.innerHTML = '<div style="height:24px">a</div><div style="height:24px">b</div>';
        document.body.append(probe);
        const unrelated = probe.firstChild.animate([{ opacity: 0.7 }, { opacity: 1 }], { duration: 10000 });
        flip(probe, () => probe.prepend(probe.lastChild));
        let minimalDur = null, offDur = null, unrelatedAfterMinimal = null;
        const settings = ['light','minimal','off','full','auto'].map(v => {
          level.value = v;
          level.dispatchEvent(new Event('change'));
          if (v === 'minimal') {
            unrelatedAfterMinimal = unrelated.playState;
            minimalDur = parseFloat(getComputedStyle(document.getElementById('settings-btn')).transitionDuration);
          }
          if (v === 'off') {
            offDur = parseFloat(getComputedStyle(document.getElementById('settings-btn')).transitionDuration);
          }
          return [lightMotion(),reducedMotion(),localStorage.getItem('mochi.motion.v1')];
        });
        unrelated.cancel();
        probe.remove();
        level.closest('.sheet').querySelector('.sheet-close').click();
        return {open, close, keyboard, hidden, unrelatedAfterMinimal, minimalHasFade: minimalDur > 0, offIsInstant: offDur === 0, settings};
      }, mobile);
      assert.deepEqual(state,{open:!reduced,close:!reduced,keyboard:true,hidden:true,
        unrelatedAfterMinimal:'running',minimalHasFade:!reduced,offIsInstant:true,
        settings:[[true,reduced,'light'],[true,true,'minimal'],[true,true,'off'],[reduced,reduced,'full'],[reduced,reduced,'auto']]});
    });
    if (!mobile) await check(label + ' remove a recent search without closing its siblings', async () => {
      const result = await page.evaluate(async () => {
        const input = document.getElementById('lib-q');
        for (const value of ['red hair', 'blue hair']) {
          input.value = value;
          input.dispatchEvent(new Event('change'));
        }
        input.value = '';
        const menu = document.getElementById('recent-queries');
        menu.showPopover();
        const row = menu.querySelector('.recent-row');
        row.lastChild.click();
        await Promise.allSettled(row.getAnimations().map(a => a.finished));
        await new Promise(r => requestAnimationFrame(r));
        const result = [menu.matches(':popover-open'),menu.querySelectorAll('.recent-row').length,
          JSON.parse(sessionStorage.getItem('mochi.cardSearch.v1'))];
        menu.querySelector(':scope > button').click();
        result.push(JSON.parse(sessionStorage.getItem('mochi.cardSearch.v1')));
        return result;
      });
      assert.deepEqual(result, [true,1,['red hair'],[]]);
    });
    await check(label + ' rapid filter reversal keeps the latest choice', async () => {
      const result = await page.evaluate(async () => {
        const {filterResults} = await import('./parse-motion.js');
        const root = document.createElement('div');
        root.style.cssText='position:fixed;inset:0 auto auto 0';
        root.innerHTML='<div class="qp-cell" data-sure="0" style="width:80px;height:60px"></div>';
        document.body.append(root);
        const cell = root.firstChild;
        filterResults(root,true,()=>cell.hidden=true);
        filterResults(root,false,()=>cell.hidden=false);
        await Promise.allSettled(cell.getAnimations().map(a=>a.finished));
        const result = [cell.hidden,cell.inert];
        root.remove();
        return result;
      });
      assert.deepEqual(result,[false,false]);
    });
    if (!mobile) await check(label + ' command palette, smart tooltip, spring settle, confirm dialog and pan-zoom', async () => {
      const result = await page.evaluate(async () => {
        const { SPRING, settle } = await import('./motion.js');
        const { confirmDialog } = await import('./ui.js');
        const { attachPanZoom } = await import('./pan-zoom.js');

        // 1. Physics spring CSS tokens + settle() safety on cancelled animation
        const springCss = getComputedStyle(document.documentElement).getPropertyValue('--spring-snappy').trim();
        const probe = document.createElement('div');
        document.body.append(probe);
        const a = probe.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1000 });
        a.cancel();
        await settle(a, 50);
        const cancelledStaysIdle = a.playState === 'idle';
        probe.remove();

        // 2. Command palette Ctrl+K open, fuzzy filter, arrow nav, Esc focus restore
        const helpBtn = document.getElementById('help-btn');
        helpBtn.focus();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
        for (let i = 0; i < 20 && !document.getElementById('mochi-palette'); i++) await new Promise(r => setTimeout(r, 20));
        const pal = document.getElementById('mochi-palette');
        const palOpen = !!pal && !pal.hidden;
        const palInput = pal.querySelector('input');
        palInput.value = 'album';
        palInput.dispatchEvent(new Event('input', { bubbles: true }));
        const palHits = pal.querySelectorAll('.pal-item').length;
        palInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await new Promise(r => setTimeout(r, 260));
        const palClosed = pal.hidden;
        const palFocusRestored = document.activeElement === helpBtn;

        // 3. Smart tooltip parses shortcut kbd and restores [title] on hide
        helpBtn.blur();
        const origTitle = helpBtn.getAttribute('title');
        helpBtn.dispatchEvent(new PointerEvent('pointerover', { pointerType: 'mouse', bubbles: true }));
        for (let i = 0; i < 40 && !document.querySelector('.mochi-tip.is-shown'); i++) await new Promise(r => setTimeout(r, 30));
        const tip = document.querySelector('.mochi-tip');
        const tipShown = !!tip?.classList.contains('is-shown');
        const tipHasKbd = !!tip?.querySelector('kbd');
        helpBtn.dispatchEvent(new PointerEvent('pointerout', { pointerType: 'mouse', bubbles: true }));
        const titleRestored = !!origTitle && helpBtn.getAttribute('title') === origTitle;

        // 4. confirmDialog defaults focus to Cancel when danger=true and resolves false on Esc
        const dlgPromise = confirmDialog({ title: '測試確認', message: '測試訊息', danger: true });
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const dlgFocusedCancel = document.activeElement?.textContent === '取消' || document.activeElement?.textContent === 'Cancel';
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        const dlgResult = await dlgPromise;
        await new Promise(r => setTimeout(r, 200));

        // 5. pan-zoom click toggle + reset pill
        const stage = document.createElement('div');
        stage.style.cssText = 'position:fixed;left:40px;top:40px;width:300px;height:300px;';
        const img = document.createElement('img');
        img.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="800" height="800" fill="#888"/></svg>');
        img.style.cssText = 'width:300px;height:300px;display:block;';
        stage.append(img);
        document.body.append(stage);
        await new Promise(r => img.complete ? r() : img.addEventListener('load', r, { once: true }));
        const pz = attachPanZoom(stage, img);
        img.dispatchEvent(new MouseEvent('click', { clientX: 190, clientY: 190, bubbles: true, cancelable: true }));
        const zoomedIn = pz.zoomed() && stage.dataset.zoomed === 'true' && !stage.querySelector('.pz-pill').hidden;
        stage.querySelector('.pz-pill').click();
        const zoomedOut = !pz.zoomed() && stage.dataset.zoomed === 'false';
        pz.destroy();
        stage.remove();

        return {
          hasSpring: Boolean(SPRING.snappy.easing && springCss),
          cancelledStaysIdle,
          palOpen, palHits: palHits >= 1, palClosed, palFocusRestored,
          tipShown, tipHasKbd, titleRestored,
          dlgFocusedCancel, dlgResult,
          zoomedIn, zoomedOut,
        };
      });
      assert.deepEqual(result, {
        hasSpring: true,
        cancelledStaysIdle: true,
        palOpen: true, palHits: true, palClosed: true, palFocusRestored: true,
        tipShown: true, tipHasKbd: true, titleRestored: true,
        dlgFocusedCancel: true, dlgResult: false,
        zoomedIn: true, zoomedOut: true,
      });
    });
    await check(label + ' starter replacement uses the existing motion rhythm', async () => {
      await page.locator('.quick-starters-more').click();
      const state = await page.locator('.quick-starters').evaluate(n => ({
        focused: n.querySelector('.quick-starters-more') === document.activeElement,
        names: [...n.querySelectorAll('[data-starter]')].map(b => getComputedStyle(b).animationName),
      }));
      assert.ok(state.focused, 'Replacement restores the reshuffle button focus');
      assert.equal(state.names.length, 3);
      assert.ok(state.names.every(n => reduced ? n === 'none' : n === 'starter-in'), JSON.stringify(state));
    });
    if (await page.locator('#more-rules-btn').getAttribute('aria-expanded') === 'false') await page.locator('#more-rules-btn').click();
    await page.waitForTimeout(380);
    const details = page.locator('.skel-row[data-section="feature"] .skel-more');
    await check(label + ' nested disclosure belongs to its own open state', async () => {
      const state = await details.evaluate(n => ({ open: n.open, rotate: getComputedStyle(n.querySelector('summary'), '::before').rotate }));
      assert.equal(state.open, false);
      assert.ok(['none', '0deg'].includes(state.rotate), 'Outer rules must not rotate a closed inner disclosure: ' + state.rotate);
      await details.locator('summary').click(); await page.waitForTimeout(40);
      const duration = await details.evaluate(n => getComputedStyle(n, '::details-content').transitionDuration);
      assert.ok(reduced ? duration.split(',').every(d => parseFloat(d) === 0) : duration.split(',').some(d => parseFloat(d) > 0), 'Disclosure transition: ' + duration);
      await details.locator('summary').click();
      await page.waitForTimeout(250);
      assert.equal(await details.evaluate(n => n.open), false);
      await details.evaluate(n => { n.open = true; n.open = false; n.open = true; });
      await page.waitForTimeout(reduced ? 20 : 380);
      assert.ok(await details.locator('.skel-chip').first().isVisible(), 'Rapid disclosure changes settle open');
    });
    await page.screenshot({ path: resolve(out, `${lang}-${reduced ? 'reduced' : 'normal'}-${mobile ? 'mobile' : 'desktop'}-rules.png`), fullPage: true });
    await page.goto(origin + '/fuse.html'); await page.waitForSelector('.trial-summary');
    await check(label + ' proof selection preserves labels and only transitions difference emphasis', async () => {
      await page.evaluate(() => { window.originalSummaryRows = [...document.querySelectorAll('.trial-summary > span')]; });
      await page.locator('#trials button').nth(1).click();
      const state = await page.evaluate(() => ({
        stable: originalSummaryRows.every((n, i) => n === document.querySelectorAll('.trial-summary > span')[i]),
        transitions: [...document.querySelectorAll('.trial-summary > span')].map(n => getComputedStyle(n).transitionProperty),
        animated: [...document.querySelectorAll('.trial-summary')].flatMap(n => n.getAnimations()).length,
      }));
      assert.ok(state.stable, 'Selecting a proof must not replace the summary labels');
      if (!reduced) assert.ok(state.transitions.every(p => p.includes('color')), 'Differences use the existing color transition');
      assert.equal(state.animated, 0, 'Reading the summaries is not interrupted by whole-block animation');
    });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label + ' no horizontal overflow');
    await context.close();
  }
  await check('generation progress times out, retries, marks stale and recovers', async () => {
    const page = await browser.newPage();
    await page.route('**/badge-fixture', route => route.fulfill({contentType:'text/html',body:'<html lang="en"><body><div id="mast-tools"></div><div id="toast"></div></body></html>'}));
    await page.goto(origin + '/badge-fixture');
    const result = await page.evaluate(async () => {
      const {mountGenStatus} = await import('./gen-status.js');
      const timers = new Map();
      let id = 0;
      window.setTimeout = (fn,ms) => { timers.set(++id,{fn,ms}); return id; };
      window.clearTimeout = id => timers.delete(id);
      let calls = 0;
      window.fetch = async (_, {signal}) => {
        calls++;
        if (calls === 2) return new Promise((_,reject) => signal.addEventListener('abort',()=>reject(signal.reason)));
        if (calls === 3) return {ok:false};
        return {ok:true,json:async()=>({jobs:[{origin:'fuse',id:'a',state:'running',progress:calls === 1 ? .3 : .8}]})};
      };
      mountGenStatus('mochi');
      const badge = document.getElementById('gen-badge');
      const step = () => {
        const timer = [...timers.values()].find(t=>t.fn.name==='poll');
        return timer.fn();
      };
      await new Promise(r=>requestAnimationFrame(r));
      const values = [badge.textContent];
      const pending = step();
      [...timers.values()].find(t=>t.ms===8000).fn();
      await pending;
      values.push([...timers.values()].find(t=>t.fn.name==='poll').ms);
      await step();
      values.push(badge.dataset.stale,badge.textContent,badge.title.includes('Last update'));
      await step();
      values.push(badge.dataset.stale,badge.textContent);
      return values;
    });
    await page.close();
    assert.deepEqual(result,['30%',4000,'true','…',true,'false','80%']);
  });
  assert.deepEqual(errors, [], 'No page errors'); assert.deepEqual(writes, [], 'No generation or external writes');
  assert.deepEqual(failures, [], 'Motion detail regressions');
  console.log('Motion details passed. Screenshots: ' + out);
} finally { await browser.close(); await new Promise(r => server.close(r)); }
