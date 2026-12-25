import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const file = resolve(root, 'web/language.js');
assert.ok(existsSync(file), 'web must provide an early browser-language resolver');
const source = readFileSync(file, 'utf8');
function boot(languages, saved = null, blocked = false) {
  const values = new Map(saved ? [['mochi.language.v1', saved]] : []);
  const localStorage = {
    getItem(k) { if (blocked) throw Error('blocked'); return values.get(k) ?? null; },
    setItem(k, v) { if (blocked) throw Error('blocked'); values.set(k, v); },
    removeItem(k) { if (blocked) throw Error('blocked'); values.delete(k); },
  };
  const document = { documentElement: { lang: '', dataset: {} } };
  const ctx = { navigator: { languages, language: languages[0] }, localStorage, document };
  vm.runInNewContext(source, ctx);
  return { ...ctx, values };
}
for (const locale of ['zh-TW', 'zh-HK', 'zh-CN', 'zh-Hant']) assert.equal(boot([locale]).document.documentElement.lang, 'zh-Hant');
assert.equal(boot(['ja-JP', 'en-US', 'zh-TW']).document.documentElement.lang, 'en');
assert.equal(boot(['ja-JP', 'zh-TW', 'en']).document.documentElement.lang, 'zh-Hant');
assert.equal(boot(['fr-FR']).document.documentElement.lang, 'en');
assert.equal(boot(['zh-TW'], 'en').document.documentElement.lang, 'en');
assert.equal(boot(['en-US'], 'zh-Hant').document.documentElement.lang, 'zh-Hant');
assert.equal(boot(['en-US'], 'invalid').document.documentElement.lang, 'en');
assert.equal(boot(['zh-TW'], null, true).document.documentElement.lang, 'zh-Hant');
const ctx = boot(['en-US'], 'zh-Hant');
ctx.MochiLanguage.set('auto');
assert.equal(ctx.values.has('mochi.language.v1'), false);
assert.equal(ctx.MochiLanguage.resolve(), 'en');
ctx.MochiLanguage.set('en');
assert.equal(ctx.values.get('mochi.language.v1'), 'en');
const restricted = boot(['en-US'], null, true);
restricted.MochiLanguage.set('zh-Hant');
assert.equal(restricted.MochiLanguage.resolve(), 'zh-Hant');

globalThis.MochiLanguage = { resolve: () => 'en' };
const { t, registerLexicon, takeLanguageState } = await import(pathToFileURL(resolve(root, 'web/i18n.js')));
registerLexicon(JSON.parse(readFileSync(resolve(root, 'web/lexicon.json'), 'utf8')));
const { SKELETON } = await import(pathToFileURL(resolve(root, 'web/engine.js')));
for (const slots of Object.values(SKELETON)) for (const [, label] of slots) {
  assert.ok(!/[\u3400-\u9fff]/.test(t(label)), `Supplement kind must be translated: ${label}`);
}
assert.equal(t('紅髮'), 'red hair');
// 帶 {0} 的句子要放在 parameterized：放在一般字典裡永遠對不上（以前有 35 句這樣，英文版一直露出中文）。
const { messages: plainMessages } = await import(new URL('./locales/en.js', pathToFileURL(resolve(root, 'web/i18n.js'))));
const misplaced = Object.keys(plainMessages).filter((k) => /\{\d+!?\}/.test(k));
assert.deepEqual(misplaced, [], `templates must live in parameterized: ${misplaced.join(' / ')}`);
assert.equal(t('15.9 GB（現在可用 14.7 GB）'), '15.9 GB (14.7 GB free now)');
assert.equal(t('Hires 中，還有 2 張'), 'Upscaling · 2 images');
assert.equal(t('ComfyUI 連不上 http://127.0.0.1:8188：先開 ComfyUI；位址不對就點頂欄的 Comfy 燈號改'), 'Cannot reach ComfyUI at http://127.0.0.1:8188. Start ComfyUI, or click the Comfy indicator in the top bar to change the URL.');
assert.equal(t('紅髮 1.2'), 'red hair 1.2');
assert.equal(t('試印 C：你的 1 張，引擎補 28 張'), 'Proof C · 1 pinned · 28 engine additions');
assert.equal(t('一張圖只留一個：跟黑髮、棕髮 等 12 個互斥'), 'One per image · 12 cards share this slot, including black hair, brown hair');
assert.equal(t('牌組「紅髮」'), 'Deck “紅髮”', 'User deck names must remain intact');
// 字典左邊（中文）寫 {0!} 的模板也要對得上（2026-11-21：十幾句這樣寫，以前整句沒翻，英文版露出中文）
assert.equal(t('刪掉「長相 A」'), 'Deleted “長相 A”');
assert.equal(t('長相群組：長相 A'), 'Appearance groups: 長相 A');
assert.equal(t('牌組不能存這些牌：red hair。'), 'These cards cannot be saved in a deck: red hair.');
assert.equal(t('找不到「紅髮」'), 'No results for “紅髮”', 'Search input must remain intact');
assert.equal(t('你的 5 張・引擎補 30 張'), '5 pinned · 30 engine additions');
assert.equal(t('seed 123, (red hair:1.2), <lora:demo>'), 'seed 123, (red hair:1.2), <lora:demo>', 'Machine values must remain intact');
assert.equal(t('天氣'), 'Weather');
// 從舊版搬資料：每一項的說明是照「、」拼起來的，錯誤訊息包在「讀不到：…」裡（2026-12-25）
// 路徑從 i18n.js 旁邊找（開源版的資料夾名不一樣）；畫面用的 import 拿掉，只要裡面的純函式。
const importSource = readFileSync(new URL('./data-import.js', pathToFileURL(resolve(root, 'web/i18n.js'))), 'utf8');
const { importSummary } = await import('data:text/javascript;base64,' + Buffer.from(importSource.replace(/^import .*$/gm, '')).toString('base64'));
const deckRow = { key: 'decks', found: true, total: 9, add: 2, replace: 1, keep: 4, gone: 2 };
assert.equal(importSummary(deckRow), '9 個：新的 2 個、舊版改得比較晚的 1 個換成舊版的、兩邊都有的 4 個留新版的、搬過又在新版刪掉的 2 個不搬');
assert.equal(t(importSummary(deckRow)), '9: 2 new, 1 replaced from the old install (edited later there), 4 in both kept from this install, 2 skipped (deleted here after an earlier move)');
assert.equal(t(importSummary({ ...deckRow, total: 4, add: 0, replace: 0, gone: 0 })), '4: 0 new, 4 in both kept from this install');
assert.equal(importSummary({ ...deckRow, total: 2, replace: 0, keep: 0, gone: 0 }), '2 個，都是新的');
for (const error of ['舊版的 card_decks.json 壞了，旁邊的備份（.bak）也不能用', '舊版的 gen_log.jsonl 壞了，一行都讀不懂', '舊版有 2 個檔壞了、沒有搬，其他的都搬好了：w-1.json, w-2.json']) {
  const text = t(importSummary({ key: 'decks', found: true, error }));
  assert.ok(text.startsWith("Can't read: ") && !/[\u3400-\u9fff]/.test(text), text);
}
// 視窗裡整句的中文都要有英文（這個檔的字不會在別處被掃到）
for (const [, text] of importSource.replace(/\/\*[\s\S]*?\*\/|\/\/ .*$/gm, '').matchAll(/"([^"\n]*[\u3400-\u9fff][^"\n]*)"/g)) assert.ok(!/[\u3400-\u9fff]/.test(t(text)), `Import dialog text must be translated: ${text}`);
// 疊印台套上一組牌的提示（fuse.js 的 applyDeck）：動詞、來源、跳過幾張拼成一句，要整句對得上。
assert.equal(t('疊上AI補牌 3 張'), 'Layered 3 cards from Smart fill');
assert.equal(t('疊上AI補牌 1 張'), 'Layered 1 card from Smart fill');
assert.equal(t('換成牌組「雨夜」（2 張這一級出不了或在廢字簍，先跳過）'), 'Replaced with deck “雨夜” (2 unavailable or blocked cards skipped)');
assert.equal(t('換成從圖認出的牌'), 'Replaced with the cards from the image');
assert.equal(t('換成這 3 張牌'), 'Replace with 3 cards');
assert.equal(t('換成原本自選的 1 張'), 'Back to your 1 card');
// 疊印台「撤回」鈕的提示：動作名和來源拼成一段，要整段翻。
assert.equal(t('撤回：補牌：AI補牌（Z）'), 'Undo · Smart fill (Z)');
assert.equal(t('撤回：退回：退回自選牌（Z）'), 'Undo · Back to your picks (Z)');
assert.equal(t('撤回：牌組：雨夜（Z）'), 'Undo · Deck: 雨夜 (Z)', 'User deck names must remain intact');
assert.equal(t('等 ComfyUI 開好，還有 2 張'), 'Waiting for ComfyUI · 2 left');
// 角色名自己帶「·」：排在一串牌名裡不能從中間切開（「吉爾·斯汀雷」以前變成 gilgamesh (fate)·斯汀雷）。
const lexicon = JSON.parse(readFileSync(resolve(root, 'web/lexicon.json'), 'utf8'));
for (const { zh } of lexicon.tags.filter((x) => x.zh?.includes('·'))) {
  assert.equal(t(`雨傘・${zh}・微笑`), `umbrella · ${t(zh)} · smile`);
  assert.equal(t(`雨傘 · ${zh}、微笑…`), `umbrella · ${t(zh)}, smile…`);
  assert.equal(t(`${zh} 1.2`), `${t(zh)} 1.2`);
}
// 助手的錯誤訊息（assistant.py）：每一句都要有英文，出錯時最需要看得懂。
const assistant = readFileSync(resolve(root, 'assistant.py'), 'utf8');
const errors = [...assistant.matchAll(/AssistantError\("\w+", "([^"]+)"[,)]/g), ...assistant.slice(assistant.indexOf('ERRORS = {'), assistant.indexOf('TOOL_NAME')).matchAll(/": "([^"]+)"/g)].map((m) => m[1]);
assert.ok(errors.length > 30, `assistant messages found: ${errors.length}`);
for (const text of errors) assert.ok(!/[\u3400-\u9fff]/.test(t(text)), `Assistant error must be translated: ${text}`);
// 補牌解析自己帶英文字：花色、尺度的叫法跟這本字典同一套。
const replayHand = readFileSync(new URL('./replay-hand.js', pathToFileURL(resolve(root, 'web/i18n.js'))), 'utf8');
for (const [key, zh] of [['tease', '誘惑'], ['flash', '走光'], ['sex', '性愛'], ['cast', '人數'], ['chara', '角色'], ['look', '長相'], ['wear', '服裝'], ['pose', '姿勢'], ['scene', '場景'], ['style', '風格']]) {
  assert.ok(replayHand.includes(`${key}: "${t(zh)}"`), `replay-hand.js must call ${zh} “${t(zh)}”`);
}
// 牌系（tagmap-view.js）：牌名照詞庫翻、方位標題、擠掉幾張（2026-12-02）
assert.equal(t('擠掉 帽子'), 'Squeezes out hat');
assert.equal(t('擠掉 帽子 等 3 張'), 'Squeezes out 3, incl. hat');
assert.equal(t('先 beret，再 hat'), 'beret first, then hat');
assert.equal(t('上位 · 它帶出的、它是一種的'), "Above · what it brings in, what it's a kind of");
assert.equal(t('同格互斥（全部）'), 'Same slot (all)');
assert.equal(t('你的 1 張・引擎補 1 張'), '1 pinned · 1 engine addition', 'A lone 1 takes a singular unit');
assert.equal(t('認出 1 個字'), '1 tag found', 'Tags, characters, works and files read singular too');
assert.equal(t('1 位角色'), '1 character');
assert.equal(t('1 件作品在全年齡看不到'), '1 saved image is hidden at General', 'The verb after a lone 1 agrees');
assert.equal(t('11 件作品在全年齡看不到'), '11 saved images are hidden at General');
assert.equal(t('・293 張在全年齡看不到'), ' · 293 images hidden at General rating', 'A leading ・ inside a template slot becomes the English middle dot');
assert.equal(t('0 件作品・5 件在敏感看不到'), '0 saved images · 5 saved images hidden at Sensitive rating');
assert.equal(t('你的 11 張・引擎補 21 張'), '11 pinned · 21 engine additions');
assert.equal(t('紅髮（red hair）・長相'), 'red hair · Appearance', 'The tag is not repeated after its English name');
// 相關的牌：電腦版滑鼠提示多兩個方向的 %（2026-12-02）
assert.equal(t('相關度：兩格（0.30）・這張的圖 100% 也有它・它的圖 8.8% 有這張'), "Relatedness: two dots (0.30) · 100% of this card's images also have it · 8.8% of its images have this card");
assert.equal(t('牌組「$&紅髮」'), 'Deck “$&紅髮”', 'Replacement patterns in user content stay literal');
assert.equal(t('尺度'), 'Content level', 'Content level and rating are different controls');
assert.equal(t('分級'), 'Rating');
assert.equal(t('每張從亮著的尺度挑一個。'), 'Each draw picks one enabled content level.');
assert.match(t('全年齡不會有走光／性愛。開啟「不限制」即可選用。'), /General excludes exposure and sex/);
assert.match(t('誘惑預設只抽曖昧情境。要別的小分類，到「尺度格的小分類」勾（墨池在姿勢的群組面板，疊印台在規則底下）。'), /Sub-categories per content level/);
assert.equal(t('尺度格的小分類'), 'Sub-categories per content level');
assert.equal(t('性愛的小分類'), 'Sexual sub-categories');
assert.match(t('熄掉「誘惑」，換回基本格'), /Turn off Suggestive/);
assert.equal(t('起手：雨夜街角'), 'Starter: ' + t('雨夜街角'), 'Starter announcements must be translated');
assert.equal(t('已選試印 B，尚未生成圖片'), 'Proof B selected, no image generated yet');
assert.equal(t('正在重新讀取圖片…'), 'Reloading image…', 'Image retries expose translated waiting feedback');
assert.match(t('只補 1 種、每種一件，點一顆換過去；釘選只佔同類格'), /Add 1 type, one item/);
assert.match(t('種族需使用「多元／奇葩」場景。'), /Diverse or Weird/);
// 2026-12-06：前綴字串接錯誤訊息的三則提示整句沒翻；「標籤：」後面接另一個元素的，英文冒號後要留空格。
assert.equal(t('LoRA 清單載入失敗：Failed to fetch'), 'Could not load LoRA: Failed to fetch');
assert.equal(t('底模清單載入失敗：連不到 ComfyUI：x'), 'Could not load checkpoints: Cannot reach ComfyUI: x');
assert.equal(t('連續失敗三張，停下來了：ComfyUI 那邊出錯：x'), 'Stopped after three consecutive failures: ComfyUI error: x');
for (const label of ['舊版：', '要搬：', '正在搬：', '略過：', '失敗：', '原本的檔備份在：', '這台用主機的連線：', '烤失敗了：', '原始碼在 GitHub：']) assert.match(t(label), /: $/, label);
// 牌名自己帶括號（三百多張）：以前「{0}（{1}）」從名字中間切開，變成「上目使い (眼睛向上看）（upturned eyes)」。
assert.equal(t('上目使い（眼睛向上看）（upturned eyes）・姿勢・視線'), 'upturned eyes · Pose · Gaze');
assert.equal(t('撤回：放上「腰帶（和服）」（Z）'), 'Undo · Layered “obi” (Z)');
assert.equal(t('紅髮（red hair）・長相・髮色'), 'red hair · Appearance · Hair color');
// 同一個中文名的好幾張牌（旗袍：qipao、china dress）：寫成「名（tag）」時照括號裡那張，不是字典裡的第一張。
assert.equal(t('旗袍（china dress）・服裝'), 'china dress · Clothing');
assert.equal(t('旗袍（qipao）'), 'qipao');
assert.equal(t('從偏好角色拿掉：約兒'), 'Remove ' + t('約兒') + ' from favorite characters');
assert.equal(t('角色群組：偏好角色、角色 A'), 'Character groups: 偏好角色、角色 A', 'group names are user content; group-picks.js translates the built-in one itself');
// 幾個片段各有翻譯、拼起來的整句對不上：「{0} 張」這類短模板會吞掉整句，後半留中文。
assert.equal(t('撤回：放上自製牌「my card」（Z）'), 'Undo · Layered custom card “my card” (Z)');
assert.equal(t('12 張（2 張詞庫裡已經沒有）'), '12 cards (2 no longer in the library)');
assert.equal(t('120 張圖・先看 60 張'), '120 images · showing 60');
assert.match(t('跟著「和服」上來，2/4 張試印有它：被同一格或相剋的字擠掉'), /^Included with “.+” · In 2\/4 proofs: Replaced by a slot or tag conflict$/);
assert.equal(t('目前用的是自己的工作流：生圖照它圖裡的 steps／CFG。Hires 一律用這裡的。'), 'Your imported workflow controls generation steps and CFG. Hires always uses these settings.');
globalThis.location = { pathname: '/fuse.html' };
globalThis.history = { state: null, replaceState(value) { this.state = value; } };
const snapshots = new Map();
globalThis.sessionStorage = { getItem: (k) => snapshots.get(k), removeItem: (k) => snapshots.delete(k) };
const key = 'mochi.language.state.v1', state = { bed: { pins: ['red hair'], weights: { 'red hair': 1.2 } }, seeds: [1, 2, 3, 4], picked: 2 };
snapshots.set(key, JSON.stringify({ route: '/fuse.html', at: Date.now(), state }));
assert.deepEqual(takeLanguageState(), state);
assert.equal(takeLanguageState(), null, 'A language snapshot is consumed once');
snapshots.set(key, JSON.stringify({ route: '/', at: Date.now(), state }));
assert.equal(takeLanguageState(), null, 'Do not restore another route');
snapshots.set(key, JSON.stringify({ route: '/fuse.html', at: Date.now() - 121000, state }));
assert.equal(takeLanguageState(), null, 'Ignore expired snapshots');
sessionStorage.getItem = () => { throw Error('blocked'); };
history.state = { mochiLanguageState: { route: '/fuse.html', at: Date.now(), state }, existing: 'preserved' };
assert.deepEqual(takeLanguageState(), state);
assert.deepEqual(history.state, { existing: 'preserved' }, 'Do not alter unrelated history state');
console.log('language resolution, presentation translation, user content and composition snapshots: passed');
