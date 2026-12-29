// Focused release invariants; the larger historical engine suite is available with --full.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { indexLexicon, defaultSettings, applyPin, drawOne, mulberry32, missingPins, ratingBlocked, bringsCharacterLook, aiEraOf, aiHeatOf, aiActivityShut, shownHeatOfItem, sanitizeSettings, SKELETON, ratingOf, toggleHeatCell, heatCellSwitch, stepSkeletonKeepHeat } from '../web/engine.js';
import { genderCount } from '../web/rules/cast.js';
import { explicitOnly, explicitStrictOnly, hasExplicitContent } from '../web/rules/rating.js';
const data = JSON.parse(readFileSync(resolve(import.meta.dirname, '../web/lexicon.json'), 'utf8'));
const lex = indexLexicon(data);
// Batch A：嚴格色情閘必須同時通過普通色情判定，否則敏感、情色都會漏掉。
{
  assert.deepEqual(data.tags.filter(t => explicitStrictOnly(t) && !explicitOnly(t)).map(t => t.tag), []);
  for (const tag of ['breast milk', 'paizuri gesture', 'ass ripple', 'pov crotch', 'frontless outfit', 'groping']) {
    const item = lex.byTag.get(tag);
    assert.ok(hasExplicitContent(item), tag);
    assert.deepEqual(['general', 'sensitive', 'questionable', 'explicit'].map(r => ratingBlocked(item, r)),
      [true, true, true, false], tag);
    for (const rating of ['general', 'sensitive', 'questionable']) {
      const s = { ...defaultSettings(data), rating, relatedFill: { on: true, max: 1, tags: [tag] } };
      for (const pins of [[], [tag]]) {
        const got = drawOne(lex, s, new Set(pins), new Set(), mulberry32(7), 7).positive.split(', ');
        assert.ok(!got.includes(tag), rating + ' ' + tag);
        if (tag === 'breast milk') assert.ok(!got.includes('lactation'));
      }
    }
  }
  assert.equal(shownHeatOfItem(lex.byTag.get('groping')), 'sex');
  for (const [tag, sub] of [['seikan hikou', 'pose_sign'], ['shoujo kitou-chuu', 'fx_comic'], ['whipped cream', 'obj_food']]) {
    const t = lex.byTag.get(tag);
    assert.equal(t.sub, sub);
    assert.equal(shownHeatOfItem(t), null);
    assert.ok(!t.implies.includes('masturbation'));
  }
  const sign = lex.byTag.get('seikan hikou');
  assert.equal(sign.zh, '星間飛行手勢');
  assert.ok(ratingBlocked(sign, 'general') && !ratingBlocked(sign, 'sensitive'));
  const food = { ...defaultSettings(data), rating: 'general', era: 'modern', relatedFill: { on: true, max: 1, tags: ['whipped cream'] } };
  const cream = pins => drawOne(lex, food, new Set(pins), new Set(), mulberry32(7), 7).positive.split(', ').includes('whipped cream');
  assert.ok(!cream([]) && cream(['cake']) && cream(['whipped cream']));
}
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
  assert.doesNotThrow(() => aiHeatOf(lex, { ...defaultSettings(data), poseHeatSubs: { tease: [] } }), 'Empty tease subs (null Set) must not throw');
  {
    const d = defaultSettings(data);
    const others = (d.offGroups || []).filter(k => !/^pose:(activity|tease|flash|sex)$/.test(k));
    const s = sanitizeSettings({ ...d, rating: 'explicit', heatCellsV: 1, counts: { ...d.counts, pose: 0 }, poseHeatSubs: { tease: [] }, offGroups: [...others, 'pose:sex'] }, data);
    const r = aiHeatOf(lex, s);
    assert.equal(r.heatCap, 'flash', 'Custom tease subs still keep flash cap when sex is off');
  }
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
    // 只亮一格：告訴伺服器一定要補那一格的牌（need），其他尺度不補；活動要自己關過才不補。
    const cells = ['activity', 'tease', 'flash', 'sex'];
    const only = c => cells.filter(x => x !== c);
    const levelOf = t => shownHeatOfItem(lex.byTag.get(t));
    for (const c of cells) for (const roll of [0, 7]) for (const random of [true, false]) for (const aiActivityOff of [false, true]) {
      const r = aiHeatOf(lex, { ...make(only(c)), aiHeatRandom: random, aiActivityOff }, [], roll);
      const unset = it => levelOf(it.tag) === 'activity' && !aiActivityOff;
      const shut = new Set(r.exclude);
      assert.ok(r.need.length > 50 && r.need.every(t => levelOf(t) === c && !shut.has(t)), `${c}: every image gets this level`);
      assert.ok(data.tags.every(it => !cells.includes(levelOf(it.tag)) || levelOf(it.tag) === c || unset(it) || shut.has(it.tag)), `${c}: no other level`);
      assert.ok(data.tags.every(it => !unset(it) || !shut.has(it.tag) || (it.heat?.length && !it.heat.includes('tease'))), `${c}: activity was never switched off`);
    }
    // 活動＝日常：只亮活動、四格全亮隨機挑到活動都一樣，特徵段的牌只照自己標的尺度擋，不整類擋。
    {
      const tagOf = f => data.tags.find(f).tag;
      const open = ["grabbing another's breast", 'breast bondage', tagOf(it => it.sub === 'bf_touch' && it.group !== 'sex' && (!it.heat?.length || it.heat.includes('tease')))];
      const closed = [...only('activity').map(c => tagOf(it => levelOf(it.tag) === c)), tagOf(it => !cells.includes(levelOf(it.tag)) && it.heat?.length && it.heat.every(h => h === 'flash' || h === 'sex'))];
      const walled = tagOf(it => ratingBlocked(it, 'sensitive'));
      const everyday = rating => {
        const lone = { ...make(only('activity')), aiHeatRandom: false, rating };
        const all = { ...make([]), rating };
        const seed = Array.from({ length: 40 }, (_, i) => i + 1).find(i => levelOf(aiHeatOf(lex, all, [], i).need[0]) === 'activity');
        assert.ok(seed, `${rating}: random picks activity`);
        return [aiHeatOf(lex, lone).exclude, aiHeatOf(lex, all, [], seed).exclude];
      };
      for (const shut of everyday('explicit')) {
        for (const t of open) assert.ok(!shut.includes(t), `Everyday may use ${t}`);
        for (const t of closed) assert.ok(shut.includes(t), `Everyday still blocks ${t}`);
      }
      for (const shut of everyday('sensitive')) assert.ok(shut.includes(walled), 'Everyday keeps the rating wall');
    }
    assert.ok(!aiHeatOf(lex, make(only('flash')), [], 7).exclude.includes("grabbing another's breast"));
    const flashCard = data.tags.find(it => levelOf(it.tag) === 'flash').tag;
    assert.equal(aiHeatOf(lex, make(only('flash')), [flashCard], 7).need, undefined, 'A pinned card already gives the level');
    assert.equal(aiHeatOf(lex, make(['activity']), []).need, undefined, 'Several lit levels stay a free choice');
    assert.equal(aiHeatOf(lex, make(only('flash'), 6), [], 7).need, undefined, 'Pose above 0 leaves the level to the engine');
  }
  // 姿勢 0 的活動：預設就沒亮，沒動過的不算「不要」；自己關過的，亮幾格都不補。
  {
    const d = defaultSettings(data);
    const cells = ['activity', 'tease', 'flash', 'sex'];
    const start = (more = {}) => sanitizeSettings({ ...d, rating: 'explicit', heatCellsV: 1, counts: { ...d.counts, pose: 0 }, ...more }, data);
    const tap = (s, ...list) => list.reduce((now, c) => sanitizeSettings({ ...now, ...toggleHeatCell(now, c) }, data), s);
    const activities = data.tags.filter(it => shownHeatOfItem(it) === 'activity').map(it => it.tag);
    const noActivity = (s, pins = [], roll = 0) => { const shut = new Set(aiHeatOf(lex, s, pins, roll).exclude); return activities.every(t => shut.has(t)); };
    const everyday = ['fishing', 'swimming', 'driving'];
    const anyActivity = (s, pins = [], roll = 0) => { const shut = new Set(aiHeatOf(lex, s, pins, roll).exclude); return everyday.every(t => !shut.has(t)); };
    assert.ok(activities.length > 50 && everyday.every(t => activities.includes(t)));
    // 沒動過、舊設定（沒有這個欄位）：跟以前一樣什麼都不多擋。
    const { aiActivityOff: _unset, ...old } = start();
    assert.equal(start().aiActivityOff, false);
    for (const s of [start(), sanitizeSettings(old, data)]) {
      assert.deepEqual(aiHeatOf(lex, s), { heat: 'mixed', exclude: [] }, 'Untouched settings ask for the same as before');
      assert.equal(aiActivityShut(s), false);
    }
    assert.ok(anyActivity(tap(start(), 'sex')), 'Switching another level off says nothing about activity');
    assert.equal(tap(start(), 'sex', 'sex', 'flash').aiActivityOff, false);
    // 點亮再關掉＝不要：三格、兩格、一格、隨機都不補活動，方向不變。
    const shut = tap(start(), 'activity', 'activity');
    assert.deepEqual(shut.offGroups, start().offGroups);
    assert.equal(shut.aiActivityOff, true);
    assert.equal(sanitizeSettings(JSON.parse(JSON.stringify(shut)), data).aiActivityOff, true, 'Saved and loaded');
    assert.equal(aiHeatOf(lex, shut).heat, 'mixed');
    assert.equal(aiHeatOf(lex, shut).need, undefined, 'Several lit levels stay a free choice');
    assert.ok(aiHeatOf(lex, shut).exclude.every(t => activities.includes(t)), 'Only activity cards are held back');
    for (const s of [shut, tap(shut, 'sex'), tap(shut, 'tease', 'sex'), { ...shut, rating: 'sensitive' }]) for (const aiHeatRandom of [false, true]) for (const roll of [0, 7, 8, 9]) {
      assert.equal(aiActivityShut({ ...s, aiHeatRandom }), true);
      assert.ok(noActivity({ ...s, aiHeatRandom }, [], roll), `${s.offGroups} random ${aiHeatRandom} ${roll}`);
      const before = new Set(aiHeatOf(lex, { ...s, aiHeatRandom, aiActivityOff: false }, [], roll).exclude);
      assert.ok(aiHeatOf(lex, { ...s, aiHeatRandom }, [], roll).exclude.every(t => before.has(t) || activities.includes(t)), 'Switching activity off only adds activity cards');
    }
    // 沒關過活動：只亮一格、隨機挑到哪格都不算不要，活動照樣補得到。
    for (const s of [start(), sanitizeSettings(old, data)]) {
      const lone = tap(s, 'tease', 'sex');
      assert.equal(aiActivityShut(lone), false);
      assert.ok(anyActivity(lone));
      for (let roll = 1; roll <= 20; roll++) for (const x of [s, lone]) assert.ok(anyActivity({ ...x, aiHeatRandom: true }, [], roll), `random ${roll}`);
    }
    // 開著隨機但沒給種子（app.js 的淡色建議）：沒真的挑尺度，跟沒開隨機一樣，不多擋活動。
    for (const s of [start({ aiHeatRandom: true }), sanitizeSettings({ ...old, aiHeatRandom: true }, data)]) {
      assert.deepEqual(aiHeatOf(lex, s), { heat: 'mixed', exclude: [] }, 'No seed, no random, no extra limit');
      assert.deepEqual(aiHeatOf(lex, tap(s, 'sex')), aiHeatOf(lex, tap(start(), 'sex')));
      assert.ok(anyActivity(tap(s, 'sex')));
      assert.ok(anyActivity(tap(s, 'tease', 'sex')), 'One lit level says nothing about activity');
      assert.ok(noActivity(tap(s, 'activity', 'activity')), 'Switched off by hand still counts');
    }
    // 再點亮就補得到，也不再算關過。
    const again = tap(shut, 'activity');
    assert.equal(again.aiActivityOff, false);
    assert.equal(aiActivityShut(again), false);
    assert.deepEqual(aiHeatOf(lex, again), { heat: 'mixed', exclude: [] });
    // 姿勢有張數、全年齡也照自己關掉的（2026-12-24）：以前只有姿勢 0 才看，引擎不抽、補牌又補回來。沒關過的一字不變。
    for (const pose of [2, 5, 6]) for (const rating of ['general', 'sensitive', 'explicit']) {
      const at = (s) => ({ ...s, rating, counts: { ...s.counts, pose } });
      const now = aiHeatOf(lex, at(shut));
      const before = aiHeatOf(lex, at({ ...shut, aiActivityOff: false }));
      assert.ok(noActivity(at(shut)), `pose ${pose} ${rating}`);
      assert.deepEqual([now.heat, now.need], [before.heat, before.need]);
      assert.ok(now.exclude.every(t => before.exclude.includes(t) || activities.includes(t)), 'Only activity cards are added');
      assert.deepEqual(aiHeatOf(lex, at(start())), before, 'Untouched settings are not limited');
      assert.ok(anyActivity(at(shut), ['fishing']), 'A pinned activity card still allows more');
      assert.ok(anyActivity(at(tap(shut, 'activity'))), 'Lit again');
    }
    assert.ok(anyActivity({ ...shut, rating: 'general' }), 'General with pose 0 is locked and ignores the row');
    // 姿勢 1 換掉活動只是換格，不是不要。
    {
      const step = (s, n) => sanitizeSettings({ ...s, ...stepSkeletonKeepHeat(s, 'pose', n) }, data);
      const swap = (s, on) => sanitizeSettings({ ...s, ...heatCellSwitch(s, 'activity', on) }, data);
      const picked = swap(step(start(), 1), true);
      assert.ok(!picked.offGroups.includes('pose:activity'));
      const back = step(swap(picked, false), 0);
      assert.ok(back.offGroups.includes('pose:activity'));
      assert.equal(back.aiActivityOff, false);
      assert.ok(anyActivity(back));
    }
    // 姿勢 6 時關的，當下就算，調到 0 也照樣算。
    const at6 = tap(start({ counts: { ...d.counts, pose: 6 } }), 'activity', 'activity');
    assert.ok(noActivity(at6));
    assert.ok(noActivity(sanitizeSettings({ ...at6, ...stepSkeletonKeepHeat(at6, 'pose', 0) }, data)));
    // 起手自己放了活動牌：活動照樣補得到，選定的尺度也照樣保證。
    for (const aiHeatRandom of [false, true]) for (const roll of [0, 7]) {
      assert.ok(anyActivity({ ...shut, aiHeatRandom }, ['playing piano'], roll), 'A pinned activity opens its own level');
      const flash = { ...start({ offGroups: cells.filter(c => c !== 'flash').map(c => 'pose:' + c) }), aiActivityOff: true, aiHeatRandom };
      assert.ok(anyActivity(flash, ['playing piano'], roll));
      assert.ok(aiHeatOf(lex, flash, ['playing piano'], roll).need.every(t => shownHeatOfItem(lex.byTag.get(t)) === 'flash'));
    }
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
// 1boy + solo with both sexes on: that one boy, not a girl added next to him.
{
  const settings = { ...defaultSettings(data), girl: true, boy: true, rating: 'general' };
  for (let i = 1; i <= 15; i++) {
    const tags = drawOne(lex, settings, new Set(['1boy', 'solo']), new Set(), mulberry32(i), i).positive.split(', ');
    assert.ok(tags.includes('1boy') && tags.includes('solo') && !tags.includes('1girl'), `1boy + solo stays one boy: ${tags.slice(0, 8).join(', ')}`);
  }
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
// Smart Fill with several eras ticked: settle on one ticked era first, like a draw does.
{
  const at = (eras, over = {}) => ({ ...defaultSettings(data), eras, ...over });
  assert.equal(aiEraOf(lex, at(['edo']), ['1girl'], 7), 'edo', 'One era: unchanged');
  assert.equal(aiEraOf(lex, at(['edo'], { eraMix: true }), [], 7), 'mixed');
  assert.equal(aiEraOf(lex, at(['edo', 'medieval'], { eraMix: true }), [], 7), 'mixed', 'Mixed eras stay open');
  const seen = new Set();
  for (let i = 1; i <= 40; i++) seen.add(aiEraOf(lex, at(['edo', 'medieval']), ['1girl'], i));
  assert.deepEqual([...seen].sort(), ['edo', 'medieval'], 'Only ticked eras, and both get their turn');
  assert.equal(aiEraOf(lex, at(['edo', 'medieval']), [], 9), aiEraOf(lex, at(['edo', 'medieval']), [], 9), 'Same seed, same era');
  const edoOnly = data.tags.find(t => t.era?.length === 1 && t.era[0] === 'edo').tag;
  for (let i = 1; i <= 20; i++) assert.equal(aiEraOf(lex, at(['edo', 'medieval']), [edoOnly], i), 'edo', 'A placed card decides');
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
// Pinned cards that need a partner (couple, kiss…) with a single headcount: never add solo on our own.
{
  const settings = { ...defaultSettings(data), girl: true, boy: false, rating: 'general' };
  const solos = (pins) => {
    let n = 0;
    for (let i = 1; i <= 15; i++) if (drawOne(lex, settings, new Set(pins), new Set(), mulberry32(i), i).positive.split(', ').includes('solo')) n++;
    return n;
  };
  for (const partner of ['couple', 'kiss', 'hug']) assert.equal(solos(['1girl', partner]), 0, `1girl + ${partner} is not written as solo`);
  assert.equal(solos(['1girl']), 15, 'One person alone still gets solo');
  assert.equal(solos(['1girl', 'couple', 'solo']), 15, 'A solo card you pinned stays');
}
// 2026-12-28: closed eyes have no eye color to see; a pinned color stays. Outdoor scenes get no wall lamps.
{
  const many = (pins, extra, n) => Array.from({ length: n }, (_, i) => drawOne(lex, { ...defaultSettings(data), girl: true, boy: false, rating: 'general', ...extra }, new Set(pins), new Set(), mulberry32(i + 1), i + 1).positive.split(', '));
  const colored = (tags) => tags.some(t => lex.byTag.get(t)?.mutex === 'eye_color');
  assert.equal(many(['1girl', 'closed eyes'], {}, 60).filter(colored).length, 0, 'closed eyes: no eye color');
  assert.equal(many(['1girl', 'closed eyes', 'blue eyes'], {}, 10).filter(t => t.includes('blue eyes')).length, 10, 'a pinned eye color stays');
  const indoor = ['wall lamp', 'screen light', 'fluorescent lamp', 'lampshade'];
  for (const place of ['park', 'beach', 'forest']) assert.equal(many(['1girl', place], { rating: 'general' }, 60).filter(t => indoor.some(x => t.includes(x))).length, 0, `${place}: no indoor lamps`);
}
// 2026-12-29: pinCompanions=false suppresses engine-drawn companion (implies/bind) cards too, without breaking conflict rules.
{
  const base = { ...defaultSettings(data), pinCompanions: false };
  for (const rating of ['general', 'explicit']) {
    for (let i = 1; i <= 20; i++) {
      const dt = drawOne(lex, { ...base, rating }, new Set(['1girl']), new Set(), mulberry32(i), i, { trace: true });
      const df = drawOne(lex, { ...base, rating }, new Set(['1girl']), new Set(), mulberry32(i), i, { trace: false });
      assert.equal(dt.positive, df.positive, `pinCompanions=false trace parity (${rating}#${i})`);
      assert.deepEqual((dt.trace?.kept || []).filter(k => k.source === 'implies' || k.source === 'bind'), [], `pinCompanions=false emits no engine companions (${rating}#${i})`);
      assert.deepEqual(dt.conflicts, [], `pinCompanions=false keeps conflict rules intact (${rating}#${i})`);
    }
  }
}
console.log(`Release engine invariants: ${draws} draws across three ratings passed`);
