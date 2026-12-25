// 長相、服裝、場景每一格的小分類和張數、群組每張抽幾張（2026-12-25）：引擎和存檔。
//   node scripts/test_slot_subs.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
const here = (p) => new URL(p, import.meta.url);
const E = await import(here("../web/engine.js"));
const front = existsSync(here("../web6/card-groups.js")) ? "../web6/" : "../web/";
const { withGroupPools } = await import(here(front + "card-groups.js"));
const data = JSON.parse(readFileSync(here("../web/lexicon.json"), "utf8"));
const lex = E.indexLexicon(data);
const N = 40;
const NONE = new Set();
const make = (patch = {}) => E.sanitizeSettings({ ...E.defaultSettings(data), ...patch }, data);
const draw = (s, i, pins = NONE) => E.drawOne(lex, s, pins, NONE, E.mulberry32(7000 + i), 7000 + i);
const tags = (d) => d.positive.split(", ");
const cell = (d, key) => E.slotCellCards(lex, tags(d), key);
/** 抽 N 張，回每張這一格有幾張。 */
const spread = (s, key, pins) => Array.from({ length: N }, (_, i) => cell(draw(s, i, pins), key).length);
const share = (list, ok) => list.filter(ok).length / list.length;

test("settings: only real slots, real sub-categories and possible counts are kept; nothing set means no field", () => {
  const plain = make();
  for (const k of ["slotSubs", "slotCount", "slotSpread", "groupCount"]) assert.equal(k in plain, false, k);
  const s = make({
    slotSubs: { "clothing:acc": ["acc_head", "nope", "acc_head"], "pose:tease": ["pose_situ"], "env:props": [] },
    slotCount: { "clothing:acc": [3, 1], "clothing:top": [0, 4], "clothing:nope": [1, 1], "env:props": "x" },
    slotSpread: { clothing: "pool", env: "spread" },
    groupCount: { a: [2, 99], b: null },
  });
  assert.deepEqual(s.slotSubs, { "clothing:acc": ["acc_head"] });
  assert.deepEqual(s.slotCount, { "clothing:acc": [3, 3], "clothing:top": [0, 1] }, "a slot whose cards exclude each other holds one");
  assert.deepEqual(s.slotSpread, { clothing: "pool" });
  assert.deepEqual(s.groupCount, { a: [2, E.GROUP_COUNT_MAX] });
  assert.deepEqual(E.sanitizeSettings(s, data), s, "reading it back changes nothing");
});

test("helpers: ticking, stepping and clearing return a patch; the last one off removes the field", () => {
  let s = make();
  s = make({ ...s, ...E.toggleSlotSub(s, "clothing:acc", "acc_head") });
  assert.deepEqual([...E.slotSubsOf(s, "clothing:acc")], ["acc_head"]);
  assert.equal(E.slotTuned(s, "clothing"), true);
  assert.equal(E.slotTuned(s, "env"), false);
  assert.equal(E.toggleSlotSub(s, "clothing:acc", "acc_head").slotSubs, undefined);
  assert.deepEqual(E.setSlotCount({ slotCount: { "clothing:acc": [1, 1] } }, "clothing:acc", "min", 3).slotCount["clothing:acc"], [3, 3]);
  assert.equal(E.clearSlotCount({ slotCount: { "clothing:acc": [1, 1] } }, "clothing:acc").slotCount, undefined);
});

test("a count of zero never lets the engine add to that slot; a count fills it", () => {
  // 活動自己帶的道具（麥克風…）不歸這裡管，所以用腿襪、天空量。
  assert.ok(spread(make({ slotCount: { "clothing:legs": [0, 0] } }), "clothing:legs").every((n) => n === 0));
  assert.ok(share(spread(make({ slotCount: { "env:sky": [2, 2] } }), "env:sky"), (n) => n === 2) >= 0.9);
  const two = spread(make({ slotCount: { "clothing:acc": [2, 2] } }), "clothing:acc");
  assert.ok(share(two, (n) => n >= 2) >= 0.8, two.join());
  const range = spread(make({ slotCount: { "feature:skin": [1, 3] } }), "feature:skin");
  assert.ok(range.every((n) => n >= 1 && n <= 3), range.join());
  assert.equal(new Set(range).size, 3, "the range is rolled per image");
});

test("ticked sub-categories are the only ones drawn", () => {
  const s = make({ slotSubs: { "env:place": ["pl_nature"], "clothing:acc": ["acc_neck", "acc_hand"] }, slotCount: { "clothing:acc": [2, 2] } });
  const seen = { place: new Set(), acc: new Set() };
  for (let i = 0; i < N; i += 1) {
    const d = E.drawOne(lex, s, NONE, NONE, E.mulberry32(7000 + i), 7000 + i, { trace: true });
    const mine = new Set((d.trace?.kept || []).filter((k) => k.source === "random").map((k) => k.tag));
    for (const it of cell(d, "env:place")) if (!d.trace?.kept || mine.has(it.tag)) seen.place.add(it.sub);
    for (const it of cell(d, "clothing:acc")) if (["acc_neck", "acc_hand"].includes(it.sub)) seen.acc.add(it.sub);
  }
  assert.ok(seen.place.has("pl_nature"));
  assert.ok(seen.place.size <= 2, [...seen.place].join());
  assert.equal(seen.acc.size, 2);
});

test("pinned cards count towards the number, and are never dropped for it", () => {
  const pins = new Set(["witch hat", "necklace"]);
  const s = make({ slotCount: { "clothing:acc": [2, 2] }, rating: "general" });
  for (let i = 0; i < 12; i += 1) {
    const d = draw(s, i, pins);
    for (const p of pins) assert.ok(tags(d).includes(p));
    assert.ok(cell(d, "clothing:acc").length <= 3, cell(d, "clothing:acc").map((x) => x.tag).join());
  }
  const zero = draw(make({ slotCount: { "clothing:acc": [0, 0] } }), 1, pins);
  assert.ok(tags(zero).includes("witch hat"));
});

test("with slot picks, a lit slot can hold several and an unlit one stays empty", () => {
  const s = make({
    counts: { feature: 5, clothing: 2, pose: 5, env: 6 },
    offGroups: ["pose:activity", "clothing:legs"],
    slotCount: { "clothing:acc": [3, 3], "clothing:legs": [1, 1] },
  });
  assert.ok(share(spread(s, "clothing:acc"), (n) => n >= 2) >= 0.85);
  assert.ok(spread(s, "clothing:legs").every((n) => n === 0));
});

test("a section at 0 stays at 0 whatever the slots ask for", () => {
  const s = make({ counts: { feature: 0, clothing: 0, pose: 0, env: 0 }, slotCount: { "clothing:acc": [2, 2], "env:props": [2, 2] } });
  for (let i = 0; i < 10; i += 1) assert.equal(draw(s, i).sections.env.length, 0);
});

test("a group with a count gives that many cards; without one nothing changes", () => {
  const jewels = data.tags.filter((t) => t.sub === "acc_jewel").map((t) => t.tag);
  const socks = data.tags.filter((t) => t.sub === "legs").slice(0, 20).map((t) => t.tag);
  const groups = [{ id: "a", section: "clothing", name: "A", tags: jewels }, { id: "b", section: "clothing", name: "B", tags: socks }];
  const pick = { groups: { clothing: { ids: ["a", "b"], mode: "mix" } } };
  const auto = make(pick);
  assert.equal("groupCounts" in withGroupPools(auto, groups, 1), false);
  const s = make({ ...pick, groupCount: { a: [0, 0], b: [1, 1] } });
  let used = 0;
  for (let i = 0; i < N; i += 1) {
    const t = tags(E.drawOne(lex, withGroupPools(s, groups, 7000 + i), NONE, NONE, E.mulberry32(7000 + i), 7000 + i));
    if (t.some((x) => socks.includes(x))) used += 1;
  }
  assert.ok(used >= N * 0.8, `group B in ${used} of ${N}`);
  // 整組一起：只有這張挑中的那組帶著張數
  const whole = withGroupPools(make({ groups: { clothing: { ids: ["a", "b"], mode: "whole" } }, groupCount: { a: [1, 1], b: [2, 2] } }), groups, 3);
  assert.equal(whole.groupCounts.length, 1);
  assert.deepEqual(whole.groupCounts[0].tags, whole.groupPools.clothing);
});

test("the same seed draws the same picture, and unset settings draw exactly as before", () => {
  const s = make({ slotSubs: { "env:props": ["obj_food"] }, slotCount: { "env:props": [1, 3] } });
  assert.equal(draw(s, 5).positive, draw(s, 5).positive);
  for (let i = 0; i < 8; i += 1) assert.equal(draw(make({ slotSubs: {}, slotCount: {}, slotSpread: {}, groupCount: {} }), i).positive, draw(make(), i).positive);
});
