// Focused release invariants; the larger historical engine suite is available with --full.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { indexLexicon, defaultSettings, applyPin, drawOne, mulberry32, missingPins, ratingBlocked, bringsCharacterLook, aiHeatOf, shownHeatOfItem, sanitizeSettings, SKELETON, ratingOf, toggleHeatCell, stepSkeletonKeepHeat } from '../web/engine.js';
import { genderCount } from '../web/rules/cast.js';
const data = JSON.parse(readFileSync(resolve(import.meta.dirname, '../web/lexicon.json'), 'utf8'));
const lex = indexLexicon(data);
// 抽角色時「AI 先」補牌靠這個判斷哪些長相要留給角色；服裝、場地、動作不能被誤擋。
{
  const look = (t) => bringsCharacterLook(lex, lex.byTag.get(t));
  for (const t of ['brown hair', 'blue eyes', 'long hair', 'twintails', 'cat ears']) assert.equal(look(t), true, `${t} is a character look`);
  for (const t of ['shirt', 'ocean', 'smile', 'sitting', 'fishing', 'hat']) assert.equal(look(t), false, `${t} is not a character look`);
}
// AI補牌要照使用者亮著的尺度格：熄掉的不補，沒意見和全年齡跟以前一樣。
{
  const ask = (off, { pose = 6, rating = 'explicit', pins = [], ...more } = {}) => {
    const d = defaultSettings(data);
    const others = (d.offGroups || []).filter(k => !/^pose:(activity|tease|flash|sex)$/.test(k));
    const s = sanitizeSettings({ ...d, rating, heatCellsV: 1, counts: { ...d.counts, pose }, offGroups: [...others, 'pose:activity', ...off.map(c => 'pose:' + c)], ...more }, data);
    const r = aiHeatOf(lex, s, pins);
    // 分級不收的牌一定全擋；下面只看尺度另外擋了什麼。
    const wall = data.tags.filter(it => ratingBlocked(it, ratingOf(s))).map(it => it.tag);
    assert.ok(wall.every(t => r.exclude.includes(t)), `${rating}: the AI knows the rating wall`);
    r.exclude = r.exclude.filter(t => !wall.includes(t));
    // 整格都擋才算關掉；其他格裡只有熄掉的尺度才會出現的牌也擋，日常牌一張都不能擋。
    const out = new Set(r.exclude);
    const closed = ['flash', 'sex', 'tease'].filter(c => out.size && data.tags.every(it => shownHeatOfItem(it) !== c || out.has(it.tag) || wall.includes(it.tag)) && data.tags.some(it => shownHeatOfItem(it) === c && out.has(it.tag)));
    for (const t of out) {
      const it = lex.byTag.get(t);
      assert.ok(closed.includes(shownHeatOfItem(it)) || !it.heat.includes('tease'), `${t} is an everyday card`);
    }
    return [r.heat, closed.join()];
  };
  assert.deepEqual(aiHeatOf(lex, defaultSettings(data)), { heat: 'mixed', exclude: [] }, 'Default heat keeps the old request');
  assert.deepEqual(ask([]), ['mixed', '']);
  assert.deepEqual(ask(['sex']), ['flash', 'sex']);
  assert.deepEqual(ask(['sex', 'flash']), ['tease', 'flash,sex']);
  assert.deepEqual(ask(['tease', 'flash']), ['sex', 'flash,tease']);
  assert.deepEqual(ask(['flash']), ['mixed', 'flash']);
  assert.deepEqual(ask(['sex'], { pose: 0 }), ['flash', 'sex'], 'Pose 0 keeps the cells that were switched off');
  for (const off of [[], ['sex']]) assert.deepEqual(ask(off, { rating: 'sensitive' }), ['mixed', ''], 'Sensitive has no sex cards to switch off');
  assert.deepEqual(ask(['flash'], { rating: 'sensitive' }), ['tease', 'flash']);
  for (const off of [[], ['tease'], ['tease', 'flash', 'sex']]) assert.deepEqual(ask(off, { rating: 'general' }), ['tease', ''], 'All-ages requests never change');
  assert.deepEqual(ask(['sex'], { rating: 'general', ratingFree: true }), ['flash', 'sex'], 'Unrestricted follows the cells');
  const act = data.tags.find(it => it.mutex === 'sex_act').tag;
  assert.deepEqual(ask(['sex'], { pins: [act] }), ['mixed', ''], 'A pinned card opens its own level');
  // 選格：沒選尺度＝沒意見；選了只擋更高的。
  const slots = SKELETON.pose.map(([g]) => g);
  const pick = keep => { assert.ok(slots.includes(keep), keep); return ask([], { pose: 1, offGroups: slots.filter(c => c !== keep).map(c => 'pose:' + c) }); };
  assert.deepEqual(pick(slots.find(c => !['activity', 'tease', 'flash', 'sex'].includes(c))), ['mixed', ''], 'Picking a basic slot is not switching heat off');
  assert.deepEqual(pick('tease'), ['tease', 'flash,sex']);
  // 姿勢 0 時關掉的尺度，姿勢調成 1～4（還沒選尺度格）照樣記得。
  {
    let s = sanitizeSettings({ ...defaultSettings(data), rating: 'explicit', heatCellsV: 1, counts: { ...defaultSettings(data).counts, pose: 0 } }, data);
    s = sanitizeSettings({ ...s, ...toggleHeatCell(s, 'sex') }, data);
    assert.equal(aiHeatOf(lex, s).heat, 'flash', 'Pose 0 can switch a level off');
    s = sanitizeSettings({ ...s, ...stepSkeletonKeepHeat(s, 'pose', 1) }, data);
    assert.equal(aiHeatOf(lex, s).heat, 'flash', 'Raising pose keeps it off');
  }
  // 隨機（姿勢 0）：每顆種子從亮著的挑一個，更高的不補；活動＝日常。
  {
    const d = defaultSettings(data);
    const make = (off, pose = 0) => sanitizeSettings({ ...d, rating: 'explicit', heatCellsV: 1, aiHeatRandom: true, counts: { ...d.counts, pose }, offGroups: off.map(c => 'pose:' + c) }, data);
    const levels = s => { const n = {}; for (let i = 1; i <= 400; i++) { const r = aiHeatOf(lex, s, [], i); const cells = new Set(r.exclude.map(t => shownHeatOfItem(lex.byTag.get(t)))); const k = ['sex', 'flash', 'tease'].find(c => !cells.has(c) || (c === 'flash' && data.tags.some(it => shownHeatOfItem(it) === 'flash' && !r.exclude.includes(it.tag)))) || 'everyday'; n[k] = (n[k] || 0) + 1; } return n; };
    const all = levels(make([]));
    assert.deepEqual(Object.keys(all).sort(), ['everyday', 'flash', 'sex', 'tease']);
    assert.ok(Object.values(all).every(x => x > 70 && x < 130), JSON.stringify(all));
    assert.deepEqual(Object.keys(levels(make(['activity', 'sex']))).sort(), ['flash', 'tease'], 'Only lit levels are picked');
    assert.deepEqual(aiHeatOf(lex, make([]), [], 7), aiHeatOf(lex, make([]), [], 7), 'Same seed, same level');
    assert.equal(aiHeatOf(lex, make([]), []).heat, 'mixed', 'No seed, no random');
    assert.equal(aiHeatOf(lex, make([], 6), [], 7).heat, 'mixed', 'The switch only works at pose 0');
    assert.equal(sanitizeSettings(d, data).aiHeatRandom, false);
    // 只亮一格：告訴伺服器一定要補那一格的牌（need），劃掉的活動也不補。
    const cells = ['activity', 'tease', 'flash', 'sex'];
    const only = c => cells.filter(x => x !== c);
    const levelOf = t => shownHeatOfItem(lex.byTag.get(t));
    for (const c of cells) for (const roll of [0, 7]) for (const random of [true, false]) {
      const r = aiHeatOf(lex, { ...make(only(c)), aiHeatRandom: random }, [], roll);
      const shut = new Set(r.exclude);
      assert.ok(r.need.length > 50 && r.need.every(t => levelOf(t) === c && !shut.has(t)), `${c}: every image gets this level`);
      assert.ok(data.tags.every(it => !cells.includes(levelOf(it.tag)) || levelOf(it.tag) === c || shut.has(it.tag)), `${c}: no other level`);
    }
    assert.ok(aiHeatOf(lex, make(only('activity')), [], 7).exclude.includes("grabbing another's breast"), 'Everyday has no groping');
    assert.ok(!aiHeatOf(lex, make(only('flash')), [], 7).exclude.includes("grabbing another's breast"));
    const flashCard = data.tags.find(it => levelOf(it.tag) === 'flash').tag;
    assert.equal(aiHeatOf(lex, make(only('flash')), [flashCard], 7).need, undefined, 'A pinned card already gives the level');
    assert.equal(aiHeatOf(lex, make(['activity']), []).need, undefined, 'Several lit levels stay a free choice');
    assert.equal(aiHeatOf(lex, make(only('flash'), 6), [], 7).need, undefined, 'Pose above 0 leaves the level to the engine');
  }
  assert.deepEqual(pick('flash'), ['flash', 'sex']);
  assert.deepEqual(pick('sex'), ['sex', '']);
}
// The cast may include explicitly pinned people outside the selected gender;
// automatic named characters must still respect the user's gender selection.
{
  const base = { ...defaultSettings(data), drawCharacter: true, rating: 'general', eras: ['modern'], heats: ['activity'], counts: { feature: 0, clothing: 0, pose: 0, env: 0 } };
  const femaleCharacter = data.tags.find(it => it.group === 'character' && it.gate === 'female' && it.series);
  const maleCharacter = data.tags.find(it => it.group === 'character' && it.gate === 'male' && it.series);
  assert.ok(femaleCharacter && maleCharacter, 'Both genders have character cards');
  const scenarios = [
    { name: 'Female selection, only a pinned man', girl: true, boy: false, pins: ['1boy'], female: 0, male: 0 },
    { name: 'Male selection, only a pinned woman', girl: false, boy: true, pins: ['1girl'], female: 0, male: 0 },
    { name: 'Female selection, mixed cast', girl: true, boy: false, pins: ['1girl', '1boy'], female: 1, male: 0 },
    { name: 'Male selection, mixed cast', girl: false, boy: true, pins: ['1girl', '1boy'], female: 0, male: 1 },
    { name: 'Both selected, mixed cast', girl: true, boy: true, pins: ['1girl', '1boy'], female: 1, male: 1 },
    { name: 'Female selection, manual male character', girl: true, boy: false, pins: ['1girl', '1boy', maleCharacter.tag], female: 1, male: 1 },
    { name: 'Male selection, manual female character', girl: false, boy: true, pins: ['1girl', '1boy', femaleCharacter.tag], female: 1, male: 1 },
  ];
  for (const scenario of scenarios) for (const characterSameSeries of [false, true]) for (let i = 0; i < 12; i++) {
    const seed = 711000 + i;
    const settings = { ...base, girl: scenario.girl, boy: scenario.boy, characterSameSeries };
    let pins = new Set();
    for (const tag of scenario.pins) pins = applyPin(lex, pins, new Set(), tag).pinned;
    const shot = drawOne(lex, settings, pins, new Set(), mulberry32(seed), seed);
    const tags = shot.positive.split(', ');
    const chars = tags.map(t => lex.byTag.get(t)).filter(it => it?.group === 'character');
    assert.ok(scenario.pins.every(t => tags.includes(t)), `${scenario.name}: manual pins survive`);
    assert.equal(genderCount(tags, true), scenario.pins.includes('1girl') ? 1 : 0, `${scenario.name}: character draws do not add women`);
    assert.equal(genderCount(tags, false), scenario.pins.includes('1boy') ? 1 : 0, `${scenario.name}: character draws do not add men`);
    // A pinned character's series may lack the selected gender. Never fill from another series.
    const requiredFemale = characterSameSeries && scenario.pins.includes(maleCharacter.tag) ? 0 : scenario.female;
    const requiredMale = characterSameSeries && scenario.pins.includes(femaleCharacter.tag) ? 0 : scenario.male;
    assert.ok(chars.filter(it => it.gate === 'female').length >= requiredFemale, `${scenario.name}: selected women get characters when available`);
    assert.ok(chars.filter(it => it.gate === 'male').length >= requiredMale, `${scenario.name}: selected men get characters when available`);
    assert.ok(chars.filter(it => it.gate === 'female').length <= scenario.female, `${scenario.name}: no extra female characters`);
    assert.ok(chars.filter(it => it.gate === 'male').length <= scenario.male, `${scenario.name}: no extra male characters`);
    if (!scenario.girl && !scenario.pins.includes(femaleCharacter.tag)) assert.ok(chars.every(it => it.gate !== 'female'), `${scenario.name}: no randomly added female characters`);
    if (!scenario.boy && !scenario.pins.includes(maleCharacter.tag)) assert.ok(chars.every(it => it.gate !== 'male'), `${scenario.name}: no randomly added male characters`);
    if (characterSameSeries) assert.ok(new Set(chars.map(it => it.series)).size <= 1, 'Same-series rule still applies');
  }
  const characterBans = new Set(data.tags.filter(it => it.group === 'character').map(it => it.tag));
  for (const characterSameSeries of [false, true]) {
    const seed = 711100;
    const tags = drawOne(lex, { ...base, girl: true, boy: false, characterSameSeries }, new Set(['1girl', '1boy']), characterBans, mulberry32(seed), seed).positive.split(', ');
    assert.ok(tags.includes('1girl') && tags.includes('1boy'), 'Banning characters keeps the cast');
    assert.ok(tags.every(t => !characterBans.has(t)), 'Empty eligible character pools never fall back to banned characters or other genders');
  }
  // 釘了 1girl 又釘一張要兩個人的動作（快抓胸）：開機擲的人數可能是 2girls，但畫面最後只有釘的一個女生。
  // 角色照畫面上真的有的人數抽，不照開機擲的（2026-10-14 專案主回報：一個女生卻抽了兩個角色）。
  for (const [girl, boy, girls, boys] of [[true, false, 1, 0], [true, true, 1, 1]]) {
    let pins = new Set();
    for (const tag of ['1girl', 'mature female', 'imminent breast grab']) pins = applyPin(lex, pins, new Set(), tag).pinned;
    for (let i = 0; i < 30; i++) {
      const seed = 712000 + i;
      const tags = drawOne(lex, { ...base, rating: 'explicit', heats: ['tease'], girl, boy }, pins, new Set(), mulberry32(seed), seed).positive.split(', ');
      const chars = tags.map(t => lex.byTag.get(t)).filter(it => it?.group === 'character');
      assert.equal(genderCount(tags, true), girls, 'pinned 1girl stays one woman');
      assert.ok(chars.filter(it => it.gate === 'female').length <= genderCount(tags, true), `no more female characters than women on screen (girl=${girl} boy=${boy}): ${tags.join(', ')}`);
      assert.ok(chars.filter(it => it.gate === 'male').length <= genderCount(tags, false), `no more male characters than men on screen (girl=${girl} boy=${boy})`);
      if (!boy) assert.equal(genderCount(tags, false), 0, 'girls only: no man added for the two-person act');
    }
  }
  console.log('Character gender filtering: 228 draws plus empty-pool checks passed');
}
// Selfies describe the view; they do not require a phone to be visible in the picture.
{
  const settings = { ...defaultSettings(data), girl: true, boy: false, rating: 'general', eras: ['modern'], heats: ['activity'], counts: { feature: 0, clothing: 0, pose: 0, env: 0 } };
  const tagsFor = (pins, seed) => new Set(drawOne(lex, settings, pins, new Set(), mulberry32(seed), seed).positive.split(', '));
  for (const activity of ['selfie', 'mirror selfie']) {
    const pins = applyPin(lex, new Set(), new Set(), activity).pinned;
    for (let i = 0; i < 20; i++) {
      const tags = tagsFor(pins, 441760 + i);
      assert.ok(tags.has(activity), `${activity} stays available without a phone`);
      for (const prop of ['cellphone', 'smartphone', 'camera', 'selfie stick']) assert.equal(tags.has(prop), false, `${activity} does not automatically add ${prop}`);
      if (activity === 'mirror selfie') assert.ok(tags.has('mirror'), 'Mirror selfies keep their mirror');
      const withPhone = tagsFor(applyPin(lex, pins, new Set(), 'cellphone').pinned, 441760 + i);
      assert.ok(withPhone.has(activity) && withPhone.has('cellphone'), 'An explicitly selected phone stays with the selfie');
      const restored = tagsFor(new Set([activity, 'smartphone']), 441760 + i);
      assert.ok(restored.has(activity) && restored.has('smartphone') && restored.has('cellphone'), 'Restored smartphone pins keep their cellphone dependency');
    }
  }
  const phoneOnlyBans = new Set(data.tags.filter(item => ['act_daily', 'obj_hand'].includes(item.sub) && !['selfie', 'smartphone', 'cellphone'].includes(item.tag)).map(item => item.tag));
  const mustPhone = { ...settings, heats: ['tease'], weights: { activity: 0, tease: 1, flash: 0, sex: 0 }, mustDraw: { 'pose:act_daily': 1, 'env:obj_hand': 1 } };
  for (let i = 0; i < 20; i++) {
    const tags = new Set(drawOne(lex, mustPhone, new Set(), phoneOnlyBans, mulberry32(441760 + i), 441760 + i).positive.split(', '));
    assert.ok(tags.has('selfie') && tags.has('smartphone') && tags.has('cellphone'), 'A must-draw smartphone keeps its cellphone dependency alongside the selfie');
  }
  for (const [activity, props] of [['talking on phone', ['cellphone']], ['taking picture', ['cellphone', 'camera']], ['livestream', ['cellphone']]]) {
    const pins = applyPin(lex, new Set(), new Set(), activity).pinned;
    for (let i = 0; i < 20; i++) {
      const tags = tagsFor(pins, 441860 + i);
      assert.ok(tags.has(activity) && props.some(prop => tags.has(prop)), `${activity} keeps its activity prop`);
    }
  }
}
let pinned = applyPin(lex, new Set(), new Set(), 'black hair').pinned;
pinned = applyPin(lex, pinned, new Set(), 'red hair').pinned;
assert.ok(pinned.has('red hair') && !pinned.has('black hair'), 'Selecting a hair color replaces a conflicting pin');
pinned = applyPin(lex, pinned, new Set(), 'kimono').pinned;
const banned = new Set(['black hair']);
let draws = 0;
for (const rating of ['general', 'sensitive', 'explicit']) {
  const settings = { ...defaultSettings(data), girl: true, boy: false, rating, eras: ['modern'], heats: ['tease', 'flash', 'sex'] };
  for (let i = 0; i < 12; i++) {
    const seed = 20261008 + i;
    const shot = drawOne(lex, settings, pinned, banned, mulberry32(seed), seed);
    assert.deepEqual(missingPins(shot.positive, pinned), [], 'Allowed pinned cards survive the draw');
    const tags = shot.positive.split(', ').map(tag => tag.trim());
    assert.equal(tags.includes('black hair'), false, 'Banned cards do not return');
    for (const tag of tags) {
      assert.equal(['loli', 'shota', 'teen', 'child', 'children', 'aged down', 'onee-shota', 'oppai loli', 'baby', 'kodomo doushi', 'toddlercon', 'toddlersex', 'mother and child', 'father and child', 'carrying baby', 'kindergarten uniform', 'tomoeda elementary school uniform', 'child carry', 'tokyo-3 middle school uniform', 'mitakihara school uniform', 'tokiwadai school uniform', 'nanamori school uniform', 'sakugawa school uniform', 'nanairogaoka middle school uniform', 'raimon', 'pacifier', 'diaper', 'bib', 'onesie', 'training bra', 'age progression', 'age comparison', 'parent and child', 'father and son'].includes(tag), false, 'Hard-banned tags do not enter prompts');
      const item = lex.byTag.get(tag);
      if (item) assert.equal(ratingBlocked(item, rating), false, `${tag} must obey ${rating} rating`);
    }
    if (i === 0) {
      assert.equal(drawOne(lex, settings, pinned, banned, mulberry32(seed), seed).positive, shot.positive, 'Same seed and settings produce the same prompt');
    }
    draws++;
  }
}
// Breast size is weighted by how common each size is, not uniform across six options.
{
  const settings = { ...defaultSettings(data), girl: true, boy: false, rating: 'general', eras: ['modern'], heats: ['activity'] };
  const count = new Map();
  const N = 600;
  for (let i = 1; i <= N; i++) {
    for (const tag of drawOne(lex, settings, new Set(), new Set(), mulberry32(i), i).positive.split(', ')) count.set(tag, (count.get(tag) || 0) + 1);
  }
  const share = (tag) => (count.get(tag) || 0) / N;
  assert.ok(share('huge breasts') + share('gigantic breasts') < 0.25, 'Huge and gigantic breasts stay uncommon at General');
  assert.ok(share('medium breasts') > share('gigantic breasts') * 3, 'Medium breasts are far more common than gigantic');
}
// Free feature slots add details, not new premises: in Normal scenes non-human traits stay rare.
// The real share is about 0.13-0.14; 400 draws wobble past 0.15 whenever new cards shift the random order, so sample 2000.
{
  const N = 2000;
  const nonhuman = (sceneMode) => {
    const settings = { ...defaultSettings(data), girl: true, boy: false, rating: 'general', eras: ['modern'], sceneMode };
    let n = 0;
    for (let i = 1; i <= N; i++) {
      for (const tag of drawOne(lex, settings, new Set(), new Set(), mulberry32(i), i).positive.split(', ')) if (lex.byTag.get(tag)?.sub === 'nonhuman') n++;
    }
    return n / N;
  };
  assert.ok(nonhuman('normal') < 0.15, 'Normal scenes rarely add non-human traits on their own');
  assert.ok(nonhuman('weird') > nonhuman('normal'), 'Weird scenes keep the old, uniform free-feature draw');
}
// Hand motifs (giant hand, shadow hands…) rewrite the whole picture: Normal scenes only use them when pinned.
{
  const settings = { ...defaultSettings(data), girl: true, boy: false, rating: 'general', heats: ['tease'], eras: ['modern'], sceneMode: 'normal' };
  let random = 0;
  for (let i = 1; i <= 400; i++) if (/giant hand|shadow hands|too many hands|disembodied hand/.test(drawOne(lex, settings, new Set(), new Set(), mulberry32(i), i).positive)) random++;
  assert.equal(random, 0, 'Normal scenes do not add hand motifs on their own');
  const pin = applyPin(lex, new Set(), new Set(), 'giant hand').pinned;
  assert.ok(drawOne(lex, settings, pin, new Set(), mulberry32(7), 7).positive.includes('giant hand'), 'A pinned hand motif still appears');
}
// Clothing 0 + an exposure pose slot: garment actions (skirt lift, shirt pull…) are drawable without
// adding the garment (the prompt implies it); once clothes are worn they must still match; nude still blocks them.
{
  const keys = ['body', 'face', 'camera', 'gaze', 'activity', 'tease', 'flash', 'sex'];
  const base = { ...defaultSettings(data), rating: 'sensitive', heats: ['flash'], girl: true, boy: false, counts: { feature: 0, clothing: 0, pose: 1, env: 0 }, offGroups: keys.filter(k => k !== 'flash').map(k => 'pose:' + k) };
  const lift = (t) => lex.byTag.get(t)?.sub === 'flash_lift';
  let lifts = 0, garments = 0;
  for (let i = 0; i < 200; i++) {
    const tags = drawOne(lex, base, new Set(['1girl']), new Set(), mulberry32(31000 + i), 31000 + i).positive.split(', ');
    if (tags.some(lift)) lifts++;
    // A card that itself implies its garment (hand under shirt → shirt) keeps that lexicon dependency.
    const implied = new Set(tags.flatMap(t => lex.byTag.get(t)?.implies || []));
    garments += tags.filter(t => { const it = lex.byTag.get(t); return it?.section === 'clothing' && it.layer === 'garment' && !implied.has(t); }).length;
  }
  assert.ok(lifts >= 20, `Clothing 0 still reaches lift/pull actions (${lifts}/200)`);
  assert.equal(garments, 0, 'Clothing 0 adds no garment beyond what a drawn card implies');
  const pants = applyPin(lex, new Set(['1girl']), new Set(), 'pants').pinned;
  for (let i = 0; i < 80; i++) {
    const tags = drawOne(lex, base, pants, new Set(), mulberry32(32000 + i), 32000 + i).positive.split(', ');
    assert.ok(!tags.includes('skirt lift') && !tags.includes('dress lift'), 'Worn pants still exclude skirt and dress lifts');
  }
  const nude = applyPin(lex, new Set(['1girl']), new Set(), 'completely nude').pinned;
  for (let i = 0; i < 80; i++) {
    // Explicit rating: nude is only kept there (Sensitive drops the pin).
    const tags = drawOne(lex, { ...base, rating: 'explicit' }, nude, new Set(), mulberry32(33000 + i), 33000 + i).positive.split(', ');
    const needsCloth = ['skirt lift', 'shirt lift', 'dress lift', 'clothes lift', 'clothes pull', 'pants pull', 'shirt pull', 'hand under clothes', 'hand under shirt', 'undressing', 'clothing aside'];
    assert.ok(tags.includes('completely nude') && !tags.some(t => needsCloth.includes(t)), 'Nude excludes clothing actions');
  }
  // A camisole is a top (Sensitive drops the pull itself and keeps the camisole): pulling a camisole needs one worn, and wearing one rules out bikini actions
  // (camisole was missing from the garment keys — about 1.4% of pinned draws came out "camisole | hand in bikini").
  const cami = applyPin(lex, new Set(['1girl']), new Set(), 'camisole pull').pinned;
  for (const [rating, clothing] of [['explicit', 0], ['explicit', 2], ['sensitive', 0], ['sensitive', 2]]) {
    for (let i = 0; i < 300; i++) {
      const tags = drawOne(lex, { ...base, rating, heats: ['flash', 'sex'], counts: { ...base.counts, clothing, pose: 2 } }, cami, new Set(), mulberry32(5000 + i), 5000 + i).positive.split(', ');
      assert.ok((rating !== 'explicit' || tags.includes('camisole pull')) && !tags.some(t => /bikini/.test(t)), `Camisole pull never comes with a bikini (${rating}, clothing ${clothing}): ${tags.join(', ')}`);
    }
  }
}
// Characters: never drawn unless "Draw characters" is on; banned characters (underage, real people…) are not cards.
{
  const settings = { ...defaultSettings(data), girl: true, boy: true };
  let n = 0;
  for (let i = 1; i <= 200; i++) for (const tag of drawOne(lex, settings, new Set(), new Set(), mulberry32(i), i).positive.split(', ')) if (lex.byTag.get(tag)?.group === 'character') n++;
  assert.equal(n, 0, 'Characters stay out of draws while Draw characters is off');
  const ban = new Set(data.characterBan || []);
  assert.ok(ban.has('anya (spy x family)'), 'Underage characters are on the ban list');
  assert.equal(data.tags.filter(t => ban.has(t.tag)).length, 0, 'Banned characters are not cards');
}
console.log(`Release engine invariants: ${draws} draws across three ratings passed`);
