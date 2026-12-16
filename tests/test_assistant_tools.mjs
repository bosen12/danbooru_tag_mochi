import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { registerHooks } from "node:module";
import { clampTagWeight, skeletonLit, stepSkeleton, sanitizeOffGroups } from "../web/engine.js";
import { HARD_BANNED } from "../web/card-art.js";
// 這邊在 web6/，開源版（danbooru_tag_mochi）在 web/：同一支測試兩邊都能跑。
const front = existsSync(new URL("../web6/assistant-tools.js", import.meta.url)) ? "../web6/" : "../web/";
const frontUrl = new URL(front, import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(frontUrl.href) && specifier.startsWith("./") && !existsSync(new URL(specifier, context.parentURL))) {
      return next(new URL(`../web/${specifier}`, import.meta.url).href, context);
    }
    return next(specifier, context);
  },
});
const { poseHeatCellsLit, stepPickerSkeleton } = await import(new URL("skeleton-picker.js", frontUrl));
const { TEXT, TOOL_DEFS, toolSchemas, createToolRunner, fill } = await import(new URL(front + "assistant-tools.js", import.meta.url));
const { buildSystemPrompt } = await import(new URL(front + "assistant-prompt.js", import.meta.url));
const { ENGLISH_ALIASES } = await import(new URL(front + "english-names.js", import.meta.url));

test("引用作品走互斥確認和復原，原作份量照帶，沒選的段不進池", async () => {
  const ctx = world({
    cards: {
      "black hair": { section: "feature", mutex: "hair" },
      "blonde hair": { section: "feature", mutex: "hair" },
      shirt: { section: "clothing" },
      street: { section: "env" },
    },
    pool: [{ tag: "black hair", weight: 1.3 }, { tag: "shirt", weight: 1.4 }],
  });
  const reference = {
    id: "s-1",
    cards: [
      { tag: "blonde hair", section: "feature", weight: 1.2 },
      { tag: "shirt", section: "clothing", weight: 1 },
      { tag: "street", section: "env", weight: 1 },
    ],
  };
  const runner = createToolRunner(ctx);
  const options = { turn: { version: ctx.version(), referenceOf: (id) => id === reference.id ? reference : null } };
  const result = await runner.run({ name: "use_reference", args: { id: reference.id, exclude: ["env"] } }, options);
  assert.equal(result.status, "needs_confirm");
  assert.deepEqual(ctx.state().pool.map((p) => p.tag), ["black hair", "shirt"]);
  const applied = await runner.confirm(result.confirm.token);
  assert.equal(applied.status, "applied");
  assert.deepEqual(applied.forModel.reference, { id: "s-1", sections: ["feature", "clothing"], count: 2 });
  assert.deepEqual(applied.changes, { added: ["blonde hair"], removed: ["black hair"], weights: [{ tag: "blonde hair", from: 1, to: 1.2 }, { tag: "shirt", from: 1.4, to: 1 }] });
  assert.deepEqual(Object.fromEntries(ctx.state().pool.map((p) => [p.tag, p.weight])), { shirt: 1, "blonde hair": 1.2 });
  assert.equal((await applied.undo()).ok, true);
  assert.deepEqual(Object.fromEntries(ctx.state().pool.map((p) => [p.tag, p.weight])), { shirt: 1.4, "black hair": 1.3 });
});

test("引用工具拒絕不明作品、無效的段與禁牌，而且不寫入", async () => {
  const ctx = world({ cards: { loli: { section: "feature" } } });
  const runner = createToolRunner(ctx);
  const options = { turn: { version: ctx.version(), referenceOf: (id) => id === "s-1" ? { id, cards: [{ tag: "loli", section: "feature", weight: 1 }] } : null } };
  const use = (args) => runner.run({ name: "use_reference", args }, options);
  assert.equal((await use({ id: "gone" })).forModel.code, "reference_missing");
  assert.equal((await use({ id: "s-1", include: [] })).forModel.code, "bad_args");
  assert.equal((await use({ id: "s-1", include: ["feature"], exclude: ["clothing"] })).forModel.code, "bad_args");
  assert.equal((await use({ id: "s-1" })).forModel.code, "blocked");
  assert.deepEqual(ctx.state().pool, []);
});

test("引用作品擠牌或撿回廢字時先確認，復原也還原廢字簍", async () => {
  const ctx = world({
    cards: { street: { section: "env", companions: ["outdoors"] }, outdoors: { section: "env" } },
    bans: ["outdoors"],
  });
  const runner = createToolRunner(ctx);
  const reference = { id: "s-1", cards: [{ tag: "street", section: "env", weight: 1.2 }] };
  const options = { turn: { version: ctx.version(), referenceOf: () => reference } };
  const pending = await runner.run({ name: "use_reference", args: { id: reference.id } }, options);
  assert.equal(pending.status, "needs_confirm");
  assert.deepEqual(ctx.state().bans, ["outdoors"]);
  const applied = await runner.confirm(pending.confirm.token);
  assert.equal(applied.status, "applied");
  assert.deepEqual(ctx.state().bans, []);
  assert.equal((await applied.undo()).ok, true);
  assert.deepEqual(ctx.state().pool, []);
  assert.deepEqual(ctx.state().bans, ["outdoors"]);
});

// 假的工作台：互斥、附帶、廢字簍只做測試要的那一點，規則本身仍以 runner 的判斷為準。
function world(opts = {}) {
  const cards = new Map(Object.entries(opts.cards || {}));
  let pool = (opts.pool || []).map((p) => ({ weight: 1, ...p }));
  let bans = new Set(opts.bans || []);
  const settings = {
    n: 2,
    counts: { feature: 2, clothing: 2, pose: 2, env: 2 },
    rating: "general",
    ratingFree: false,
    heatCells: ["activity"],
    eras: ["modern"],
    girl: true,
    boy: false,
    samePerson: false,
    drawCharacter: false,
    groups: {},
    ...(opts.settings || {}),
  };
  settings.counts = { feature: 2, clothing: 2, pose: 2, env: 2, ...(opts.settings?.counts || {}) };
  settings.groups = { ...(opts.settings?.groups || {}) };
  let groups = (opts.groups || []).map((g) => ({ ...g, tags: [...g.tags] }));
  let version = opts.version ?? 1;
  let ready = opts.ready !== false;
  const log = [];
  const highlights = [];
  const counted = () => pool.filter((p) => !p.custom).length;
  function preview(tags) {
    const next = pool.map((p) => ({ ...p }));
    const have = new Set(next.map((p) => p.tag));
    const ban = new Set(bans);
    const added = [];
    const companions = [];
    const displaced = [];
    const unbanned = [];
    for (const tag of tags) {
      const info = cards.get(tag);
      if (ban.has(tag)) {
        ban.delete(tag);
        unbanned.push(tag);
      }
      if (info?.mutex) {
        for (const p of [...next]) {
          const other = cards.get(p.tag);
          if (p.tag !== tag && other?.mutex && other.mutex === info.mutex) {
            const at = next.findIndex((x) => x.tag === p.tag);
            if (at >= 0) next.splice(at, 1);
            have.delete(p.tag);
            if (!displaced.includes(p.tag)) displaced.push(p.tag);
          }
        }
      }
      if (!have.has(tag)) {
        next.push({ tag, zh: info?.zh || tag, weight: 1, custom: !!info?.custom, members: info?.members });
        have.add(tag);
        added.push(tag);
      }
      for (const c of info?.companions || []) {
        if (ban.has(c)) {
          ban.delete(c);
          if (!unbanned.includes(c)) unbanned.push(c);
        }
        if (!have.has(c)) {
          const ci = cards.get(c);
          next.push({ tag: c, zh: ci?.zh || c, weight: 1 });
          have.add(c);
          companions.push(c);
        }
      }
    }
    return { added, companions, displaced, unbanned, total: next.filter((p) => !p.custom).length, next, ban };
  }
  const api = {
    log,
    highlights,
    restoreReferenceBans(tags) {
      pool = pool.filter((p) => !tags.includes(p.tag));
      for (const tag of tags) bans.add(tag);
      return { version: ++version };
    },
    version: () => version,
    bump: () => { version += 1; },
    state: () => ({
      room: opts.room || "mochi",
      ready,
      lang: "zh-Hant",
      pool: pool.map((p) => ({ ...p })),
      poolCount: counted(),
      bans: [...bans],
      settings: { ...settings, counts: { ...settings.counts }, groups: structuredClone(settings.groups) },
      infinite: !!opts.infinite,
      lastBatch: opts.lastBatch || null,
    }),
    search(query, o) {
      log.push(["search", query, o]);
      return opts.search ? opts.search(query, o) : [];
    },
    cardInfo: (tag) => (cards.has(tag) ? { tag, ...cards.get(tag) } : null),
    previewPins(tags) {
      log.push(["preview", [...tags]]);
      const p = preview(tags);
      return { added: p.added, companions: p.companions, displaced: p.displaced, unbanned: p.unbanned, total: p.total };
    },
    pin(tags) {
      log.push(["pin", [...tags]]);
      const p = preview(tags);
      pool = p.next;
      bans = p.ban;
      version += 1;
      return { added: p.added, companions: p.companions, displaced: p.displaced, unbanned: p.unbanned, total: p.total, version };
    },
    unpin(tags) {
      log.push(["unpin", [...tags]]);
      const drop = new Set(tags);
      const removed = [];
      pool = pool.filter((p) => {
        if (!drop.has(p.tag)) return true;
        removed.push(p.tag);
        return false;
      });
      version += 1;
      return { removed, total: counted(), version };
    },
    setWeight(tag, w) {
      log.push(["weight", tag, w]);
      const p = pool.find((x) => x.tag === tag);
      const from = p ? p.weight : 1;
      if (p) p.weight = w;
      version += 1;
      return { tag, from, to: w, version };
    },
    setN(n) {
      log.push(["n", n]);
      const from = settings.n;
      settings.n = n;
      version += 1;
      return { from, to: n, version };
    },
    setSectionCounts(patch) {
      log.push(["counts", { ...patch }]);
      const changes = [];
      for (const [k, v] of Object.entries(patch)) {
        changes.push({ section: k, from: settings.counts[k], to: v });
        settings.counts[k] = v;
      }
      version += 1;
      return { changes: changes.map((c) => ({ ...c, fromOffGroups: [], toOffGroups: [] })), version };
    },
    setHeatCell(cell, on) {
      if (cell === "sex" && settings.rating === "general" && !settings.ratingFree) return { code: "rating" };
      const from = settings.heatCells;
      if (from.includes(cell) === on) return { from, to: from, version };
      log.push(["heat-cell", cell, on]);
      settings.heatCells = on ? [...from, cell] : from.filter((key) => key !== cell);
      return { from, to: settings.heatCells, version: ++version };
    },
    groups: () => groups.map((g) => ({
      ...g,
      tags: [...g.tags],
      picked: !!(settings.groups[g.section]?.ids || []).includes(g.id),
      mode: settings.groups[g.section]?.mode || "whole",
    })),
    setGroupPicks(section, ids, mode) {
      log.push(["picks", section, [...ids], mode]);
      const from = { ids: [...(settings.groups[section]?.ids || [])], mode: settings.groups[section]?.mode || "whole" };
      if (ids.length) settings.groups[section] = { ids: [...ids], mode };
      else delete settings.groups[section];
      version += 1;
      return { section, from, to: { ids: [...ids], mode }, version };
    },
    saveGroup({ name, section, tags }) {
      log.push(["save", name, section, [...tags]]);
      const group = { id: "g-new", name, section, tags: [...tags] };
      groups.push({ ...group, picked: false, mode: "whole" });
      return { group, skipped: [] };
    },
    draw({ n }) {
      log.push(["draw", n]);
      const requested = n;
      const made = opts.drawMade ?? requested;
      return { requested, made, shotIds: Array.from({ length: made }, (_, i) => `s${i}`), warnings: opts.warnings || [] };
    },
    highlight(target, phase) {
      highlights.push([phase, target?.area, target?.key]);
    },
    _pool: () => pool,
    _settings: () => settings,
    _bans: () => bans,
  };
  return api;
}

const beachCards = {
  beach: { zh: "海邊", section: "env", companions: ["outdoors"] },
  outdoors: { zh: "戶外", section: "env" },
  dress: { zh: "洋裝", section: "clothing", mutex: "outfit" },
  swimsuit: { zh: "泳裝", section: "clothing", mutex: "outfit" },
  hat: { zh: "帽子", section: "clothing" },
  smile: { zh: "微笑", section: "feature" },
};

function names(log, kind) {
  return log.filter((row) => row[0] === kind);
}

function plain(n, extra = {}) {
  const cards = { ...beachCards };
  const pool = [];
  for (let i = 0; i < n; i++) {
    const tag = `t${i}`;
    cards[tag] = { zh: `牌${i}`, section: "env" };
    pool.push({ tag, zh: `牌${i}`, weight: 1 });
  }
  return world({ cards, pool, ...extra });
}

const turn = (version = 1) => ({ version });

// ---------- 工具表 ----------
const namesExpected = ["use_reference", "find_works", "trace_card", "get_workspace", "paste_prompt", "find_cards", "suggest_cards", "card_info", "suggest_check", "change_pool", "set_draw_count", "set_section_counts", "set_heat_cell", "list_groups", "set_group_picks", "save_card_group", "add_to_card_group", "draw_cards"];
assert.deepEqual(TOOL_DEFS.map((t) => t.name), namesExpected);
assert.deepEqual(toolSchemas().map((t) => t.name), namesExpected);
for (const tool of TOOL_DEFS) {
  assert.equal(typeof tool.description, "string");
  assert.ok(tool.description.includes("不要"), tool.name);
  assert.ok(tool.input_schema && tool.input_schema.type === "object", tool.name);
  assert.equal(tool.input_schema.additionalProperties, false, tool.name);
  assert.ok(tool.kind === "read" || tool.kind === "write");
}
for (const tool of toolSchemas()) assert.equal("kind" in tool, false);
assert.deepEqual(TOOL_DEFS.filter((t) => t.kind === "read").map((t) => t.name), ["find_works", "trace_card", "get_workspace", "find_cards", "suggest_cards", "card_info", "suggest_check", "list_groups"]);
// 每一句給人看的字（TEXT）都要在英文版的詞表裡（web6/locales/en.js；開源版在 web/），不然英文介面會冒出中文。
const enFile = ["../web6/locales/en.js", "../web/locales/en.js"].map((p) => new URL(p, import.meta.url)).find((u) => existsSync(u));
const enLines = readFileSync(enFile, "utf8").split(/\r?\n/).filter((l) => l.includes("|") && !l.startsWith("  ") && !l.startsWith("/"));
const enLeft = new Map(enLines.map((l) => [l.slice(0, l.indexOf("|")), l.slice(l.indexOf("|") + 1)]));
const phrases = [...new Set(Object.values(TEXT))];
for (const tpl of phrases) {
  assert.ok(enLeft.has(tpl), `en.js 缺 ${tpl}`);
  assert.ok(enLeft.get(tpl).trim(), `en.js 的 ${tpl} 沒有英文`);
}
console.log("ok: schemas and phrase list");

test("the assistant sets a pose scale idempotently and respects rating and stale versions", async () => {
  const ctx = world({ settings: { counts: { pose: 5 } } });
  const runner = createToolRunner(ctx);
  const set = (args, version = ctx.version()) => runner.run({ name: "set_heat_cell", args }, { turn: turn(version) });
  assert.equal((await set({ cell: "sex", on: true })).forModel.code, "rating");
  assert.equal((await set({ cell: "missing", on: true })).forModel.code, "bad_args");
  assert.equal((await set({ cell: "tease", on: "true" })).forModel.code, "bad_args");
  assert.equal((await set({ cell: "activity", on: false })).status, "done");
  assert.deepEqual(ctx.state().settings.heatCells, []);
  ctx.bump();
  assert.equal((await set({ cell: "tease", on: true }, 1)).forModel.code, "stale");
  await set({ cell: "activity", on: false });
  assert.deepEqual(ctx.log, [["heat-cell", "activity", false]]);
});

// ---------- 讀 ----------
{
  const ctx = world({ cards: beachCards, pool: [{ tag: "beach", zh: "海邊", weight: 1.2 }], bans: ["hat"] });
  const runner = createToolRunner(ctx);
  const seen = await runner.run({ id: "w1", name: "get_workspace", args: {} }, { turn: turn(1) });
  assert.equal(seen.ok, true);
  assert.equal(seen.status, "done");
  assert.equal(seen.forModel.poolCount, 1);
  assert.equal(seen.forModel.version, 1);
  assert.deepEqual(seen.forModel.bans, ["hat"]);
  assert.deepEqual(seen.forModel.settings.heatCells, ["activity"]);
  assert.equal("heats" in seen.forModel.settings, false);
  assert.equal(seen.target.area, "pool");
  assert.deepEqual(ctx.highlights, [["read", "pool", undefined], ["clear", "pool", undefined]]);
  JSON.stringify(seen.forModel);
  const found = await runner.run({ id: "f1", name: "find_cards", args: { query: "海邊", section: "env", limit: 5 } }, { turn: turn(1) });
  assert.equal(found.ok, true);
  assert.deepEqual(ctx.log[0], ["search", "海邊", { limit: 5, section: "env", raw: "海邊" }]);
  const emptyQ = await runner.run({ name: "find_cards", args: { query: "  " } });
  assert.equal(emptyQ.ok, false);
  assert.equal(emptyQ.forModel.code, "bad_args");
  const badLimit = await runner.run({ name: "find_cards", args: { query: "帽", limit: 0 } });
  assert.equal(badLimit.ok, false);
  const badSection = await runner.run({ name: "find_cards", args: { query: "帽", section: "nope" } });
  assert.equal(badSection.ok, false);
  const defLimit = await runner.run({ name: "find_cards", args: { query: "帽" } });
  assert.equal(defLimit.ok, true);
  assert.equal(ctx.log.at(-1)[2].limit, 8);
  // 字盒照較短的片段找到的牌帶 via（「脫衣服」→「脫衣」）：回傳帶 near、步驟寫照哪段找到，模型才不會直接說沒有
  {
    const undress = { tag: "undressing", zh: "正在脫衣", section: "pose", match: "near", via: "脫衣" };
    const w = world({ cards: beachCards, search: (q) => (q === "脫衣服" ? [undress] : []) });
    const r = createToolRunner(w);
    const near = await r.run({ name: "find_cards", args: { query: "脫衣服" } });
    assert.equal(near.ok, true);
    assert.deepEqual(near.forModel.cards.map((c) => c.tag), ["undressing"]);
    assert.equal(near.forModel.near, "脫衣");
    assert.match(near.forModel.note, /脫衣服/);
    assert.equal(near.summary, "照「脫衣」找到 1 張");
    const exact = await r.run({ name: "find_cards", args: { query: "海邊" } });
    assert.equal(exact.forModel.near, undefined);
  }
  // 問某一類有幾張（溫泉、洗澡系列）：also 一次查好幾個說法、合併去重；回報總數 total（不是列出的張數）；小分類整類算進來
  {
    const card = (tag, extra = {}) => ({ tag, zh: tag, section: "env", match: "exact", ...extra });
    const withTotal = (arr, total, groups = []) => Object.assign(arr, { total, groups });
    const table = {
      溫泉: withTotal([card("onsen")], 1),
      洗浴: withTotal([card("bathing", { match: "group" }), card("bubble bath", { match: "group" }), card("onsen")], 3, ["活動・玩水洗浴"]),
      bath: withTotal([card("bath"), card("bathtub"), card("bathing")], 3),
      大海: withTotal([card("sea")], 30),
    };
    const w = world({ cards: beachCards, search: (q) => table[q] || [] });
    const r = createToolRunner(w);
    const many = await r.run({ name: "find_cards", args: { query: "溫泉", also: ["洗浴", "bath", "溫泉", " "], limit: 4 } });
    assert.equal(many.ok, true);
    assert.equal(many.forModel.total, 5);
    assert.deepEqual(many.forModel.cards.map((c) => c.tag), ["onsen", "bathing", "bubble bath", "bath"]);
    assert.equal(many.forModel.count, 4);
    assert.deepEqual(many.forModel.groups, ["活動・玩水洗浴"]);
    assert.equal(many.summary, "找到 5 張，列出 4 張");
    const searched = w.log.filter((x) => x[0] === "search");
    assert.deepEqual(searched.map((x) => x[1]), ["溫泉", "洗浴", "bath"]);
    assert.ok(searched.every((x) => x[2].limit === 40));
    const one = await r.run({ name: "find_cards", args: { query: "大海" } });
    assert.equal(one.forModel.total, 30);
    assert.equal(one.summary, "找到 30 張，列出 1 張");
    for (const also of ["bath", Array(16).fill("x"), [1]]) {
      const bad = await r.run({ name: "find_cards", args: { query: "溫泉", also } });
      assert.equal(bad.forModel.code, "bad_args", JSON.stringify(also));
    }
  }
  const info = await runner.run({ name: "card_info", args: { tag: "dress" } });
  assert.equal(info.ok, true);
  assert.equal(info.forModel.section, "clothing");
  const gone = await runner.run({ name: "card_info", args: { tag: "not_a_card" } });
  assert.equal(gone.ok, true);
  assert.equal(gone.forModel.found, false);
  assert.match(gone.summary, /詞庫沒有/);
  console.log("ok: workspace, search, card info");
}

// ---------- 推薦牌：排得出來的給畫面，其餘略過，完全不寫入 ----------
{
  const cards = {
    ...beachCards,
    loli: { zh: "蘿莉", section: "feature" },
    miku: { zh: "初音未來", section: "subject", bannedChar: true },
    veil: { zh: "面紗", section: "clothing", blocked: "heat" },
  };
  const ctx = world({ cards, pool: [{ tag: "smile", zh: "微笑", weight: 1 }] });
  const runner = createToolRunner(ctx);
  const res = await runner.run({
    name: "suggest_cards",
    args: {
      cards: [
        { tag: "smile", why: "已經在池子裡" },
        { tag: "hat", why: "遮陽" },
        { tag: "not_a_card", why: "詞庫沒有的" },
        { tag: "beach", why: "把場景定在海邊" },
        { tag: "loli", why: "未成年" },
        { tag: "hat", why: "重複不該再算一張" },
      ],
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.status, "done");
  assert.equal(res.summary, "推薦 2 張牌");
  assert.equal(res.target.area, "lib");
  assert.deepEqual(res.cards, [
    { n: 1, tag: "hat", zh: "帽子", why: "遮陽" },
    { n: 2, tag: "beach", zh: "海邊", why: "把場景定在海邊" },
  ]);
  assert.deepEqual(res.forModel, {
    ok: true,
    shown: [
      { n: 1, tag: "hat", zh: "帽子" },
      { n: 2, tag: "beach", zh: "海邊" },
    ],
    skipped: [
      { tag: "smile", reason: "in_pool" },
      { tag: "not_a_card", reason: "missing" },
      { tag: "loli", reason: "minor" },
    ],
  });
  assert.deepEqual(res.notes, ["沒排出來：微笑、not_a_card、蘿莉"]);
  assert.deepEqual(res.lines, ["沒排出來：微笑、not_a_card、蘿莉"]);
  assert.equal(res.ops, undefined);
  const whyLong = `${"晚".repeat(60)}多`;
  const trimmed = await runner.run({
    name: "suggest_cards",
    args: {
      cards: [
        { tag: "hat", why: whyLong },
        { tag: "miku", why: "禁用角色" },
        { tag: "veil", why: "尺度擋著" },
      ],
    },
  });
  assert.equal(trimmed.summary, "推薦 1 張牌");
  assert.equal(trimmed.cards[0].why, "晚".repeat(60));
  assert.equal(trimmed.cards[0].why.length, 60);
  assert.deepEqual(trimmed.forModel.skipped, [
    { tag: "miku", reason: "banned" },
    { tag: "veil", reason: "heat" },
  ]);
  assert.deepEqual(trimmed.notes, ["沒排出來：初音未來、面紗"]);
  const none = await runner.run({ name: "suggest_cards", args: { cards: [{ tag: "smile", why: "已有" }] } });
  assert.equal(none.ok, true);
  assert.equal(none.summary, "沒有可以推薦的牌");
  assert.equal(none.cards, undefined);
  assert.deepEqual(none.forModel.shown, []);
  assert.deepEqual(none.forModel.skipped, [{ tag: "smile", reason: "in_pool" }]);
  assert.deepEqual(none.notes, ["沒排出來：微笑"]);
  assert.deepEqual(none.lines, ["沒排出來：微笑"]);
  for (const args of [
    { cards: "hat" },
    { cards: { tag: "hat", why: "不是陣列" } },
    { cards: [] },
    { cards: Array.from({ length: 7 }, (_, i) => ({ tag: `extra${i}`, why: "多" })) },
  ]) {
    const bad = await runner.run({ name: "suggest_cards", args });
    assert.equal(bad.ok, false, JSON.stringify(args));
    assert.equal(bad.forModel.code, "bad_args", JSON.stringify(args));
    assert.equal(bad.cards, undefined);
    assert.equal(bad.ops, undefined);
    assert.equal(bad.notes, undefined);
  }
  // 格式不對的項目也回給模型（bad_item），不默默丟掉；被擋的字大小寫不同算同一張
  const odd = await runner.run({ name: "suggest_cards", args: { cards: [{ why: "no tag" }, "hat", null, { tag: "Loli", why: "a" }, { tag: "loli", why: "b" }] } });
  assert.equal(odd.ok, true);
  assert.deepEqual(odd.forModel.skipped.map((x) => x.reason), ["bad_item", "bad_item", "bad_item", "minor"]);
  for (const kind of ["pin", "unpin", "weight", "n", "counts", "picks", "save", "draw", "preview", "search"]) {
    assert.equal(names(ctx.log, kind).length, 0, kind);
  }
  assert.ok(ctx.highlights.every((h) => h[0] !== "write" && h[0] !== "done"));
  assert.deepEqual(ctx._pool().map((p) => p.tag), ["smile"]);
  assert.equal(ctx.version(), 1);
  console.log("ok: suggest_cards");
}

// ---------- 檢查不寫入、40 張、確認 ----------
{
  const ctx = world({
    cards: beachCards,
    pool: [{ tag: "dress", zh: "洋裝", weight: 1 }],
    bans: ["hat"],
  });
  const runner = createToolRunner(ctx);
  const check = await runner.run({ name: "suggest_check", args: { tags: ["swimsuit"] } }, { turn: turn(1) });
  assert.equal(check.ok, true);
  assert.equal(check.status, "done");
  assert.deepEqual(check.forModel.displaced, ["dress"]);
  assert.equal(names(ctx.log, "pin").length, 0);
  assert.ok(check.lines.some((l) => l.includes("洋裝")));
  const over = plain(39);
  const overRunner = createToolRunner(over);
  const looked = await overRunner.run({ name: "suggest_check", args: { tags: ["beach"] } }, { turn: turn(1) });
  assert.equal(looked.forModel.total, 41);
  assert.match(looked.summary, /超過 40/);
  assert.equal(names(over.log, "pin").length, 0);
  const blocked = await overRunner.run({ name: "change_pool", args: { add: ["beach"] } }, { turn: turn(1) });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, "failed");
  assert.equal(blocked.forModel.code, "pool_limit");
  assert.ok(blocked.forModel.replaceable.length >= 8);
  assert.equal(names(over.log, "pin").length, 0);
  assert.equal(over._pool().length, 39);
  const exact = plain(38);
  const exactRunner = createToolRunner(exact);
  const fit = await exactRunner.run({ id: "add40", name: "change_pool", args: { add: ["beach"] } }, { turn: turn(1) });
  assert.equal(fit.ok, true);
  assert.equal(fit.status, "done");
  assert.equal(exact._pool().filter((p) => !p.custom).length, 40);
  assert.equal(names(exact.log, "pin").length, 1);
  const room = plain(39);
  const roomRunner = createToolRunner(room);
  const freed = await roomRunner.run({ name: "change_pool", args: { remove: ["t0"], add: ["beach"] } }, { turn: turn(1) });
  assert.equal(freed.ok, true, freed.summary);
  assert.equal(room._pool().some((p) => p.tag === "t0"), false);
  assert.equal(room._pool().some((p) => p.tag === "beach"), true);
  assert.equal(room._pool().filter((p) => !p.custom).length, 40);
  console.log("ok: preview and pool limit");
}

{
  const ctx = world({ cards: beachCards, pool: [{ tag: "dress", zh: "洋裝", weight: 1 }] });
  const runner = createToolRunner(ctx);
  const ask = await runner.run({ id: "c-swap", name: "change_pool", args: { add: ["swimsuit"] } }, { turn: turn(1) });
  assert.equal(ask.status, "needs_confirm");
  assert.equal(ask.ok, false);
  assert.equal(names(ctx.log, "pin").length, 0);
  assert.equal(ctx._pool()[0].tag, "dress");
  assert.deepEqual(ask.confirm.choices, ["套用", "保留原狀"]);
  assert.match(ask.confirm.prompt, /洋裝/);
  assert.equal(ctx.highlights.at(-1)[0], "write");
  const again = await runner.run({ id: "c-swap", name: "change_pool", args: { add: ["swimsuit"] } }, { turn: turn(1) });
  assert.equal(again.confirm.token, ask.confirm.token);
  assert.equal(names(ctx.log, "pin").length, 0);
  const applied = await runner.confirm(ask.confirm.token);
  assert.equal(applied.ok, true);
  assert.equal(applied.status, "applied");
  assert.equal(names(ctx.log, "pin").length, 1);
  assert.equal(ctx._pool().some((p) => p.tag === "swimsuit"), true);
  assert.equal(ctx._pool().some((p) => p.tag === "dress"), false);
  const twice = await runner.confirm(ask.confirm.token);
  assert.equal(twice, applied);
  assert.equal(names(ctx.log, "pin").length, 1);
  const replay = await runner.run({ id: "c-swap", name: "change_pool", args: { add: ["swimsuit"] } }, { turn: turn(9) });
  assert.equal(replay.status, "done");
  assert.equal(names(ctx.log, "pin").length, 1);
  const unknown = await runner.confirm("nope");
  assert.equal(unknown.ok, false);
  assert.equal(unknown.forModel.code, "confirm_unknown");
  console.log("ok: confirm displace, replay, second confirm");
}

{
  const ctx = world({ cards: beachCards, pool: [], bans: ["hat"] });
  const runner = createToolRunner(ctx);
  const ask = await runner.run({ id: "c-ban", name: "change_pool", args: { add: ["hat"] } }, { turn: turn(1) });
  assert.equal(ask.status, "needs_confirm");
  assert.match(ask.confirm.prompt, /廢字簍|帽子/);
  assert.equal(ctx._bans().has("hat"), true);
  ctx.bump();
  const stale = await runner.confirm(ask.confirm.token);
  assert.equal(stale.ok, false);
  assert.equal(stale.forModel.code, "stale");
  assert.equal(names(ctx.log, "pin").length, 0);
  assert.equal(ctx._bans().has("hat"), true);
  const fresh = world({ cards: beachCards, pool: [], bans: ["hat"] });
  const runner2 = createToolRunner(fresh);
  const ask2 = await runner2.run({ id: "c-ban2", name: "change_pool", args: { add: ["hat"] } }, { turn: turn(1) });
  const done = await runner2.confirm(ask2.confirm.token);
  assert.equal(done.ok, true);
  assert.equal(fresh._bans().has("hat"), false);
  assert.equal(fresh._pool().some((p) => p.tag === "hat"), true);
  assert.equal(done.undo, undefined);
  console.log("ok: confirm unban, stale confirm");
}

// 會擠掉人、又超過 40：不能靠按套用放進去。
{
  const cards = { ...beachCards, swimsuit: { ...beachCards.swimsuit, companions: ["outdoors"] } };
  const pool = [{ tag: "dress", zh: "洋裝", weight: 1 }];
  for (let i = 0; i < 39; i++) {
    cards[`t${i}`] = { zh: `牌${i}`, section: "env" };
    pool.push({ tag: `t${i}`, zh: `牌${i}`, weight: 1 });
  }
  const ctx = world({ cards, pool });
  const runner = createToolRunner(ctx);
  const ask = await runner.run({ name: "change_pool", args: { add: ["swimsuit"] } }, { turn: turn(1) });
  assert.equal(ask.status, "failed");
  assert.equal(ask.forModel.code, "pool_limit");
  assert.equal(ask.confirm, undefined);
  assert.equal(names(ctx.log, "pin").length, 0);
  console.log("ok: over 40 is not confirmable");
}

// ---------- 版本、同一輪自己的寫入、重送 ----------
{
  const ctx = world({ cards: beachCards, pool: [{ tag: "smile", zh: "微笑", weight: 1 }] });
  const runner = createToolRunner(ctx);
  const shared = turn(1);
  const first = await runner.run({ id: "n1", name: "set_draw_count", args: { n: 4 } }, { turn: shared });
  assert.equal(first.summary, "一次 2 → 4");
  assert.equal(ctx._settings().n, 4);
  const second = await runner.run({ id: "sec1", name: "set_section_counts", args: { feature: 3 } }, { turn: shared });
  assert.equal(second.ok, true, second.summary);
  assert.equal(ctx._settings().counts.feature, 3);
  assert.equal(ctx._settings().counts.clothing, 2);
  ctx.bump();
  const third = await runner.run({ id: "sec2", name: "set_section_counts", args: { clothing: 0 } }, { turn: shared });
  assert.equal(third.ok, false);
  assert.equal(third.forModel.code, "stale");
  assert.equal(ctx._settings().counts.clothing, 2);
  assert.equal(names(ctx.log, "counts").length, 1);
  const later = await runner.run({ id: "sec3", name: "set_section_counts", args: { clothing: 0 } }, { turn: turn(ctx.version()) });
  assert.equal(later.ok, true);
  assert.equal(ctx._settings().counts.clothing, 0);
  const replay = await runner.run({ id: "n1", name: "set_draw_count", args: { n: 9 } }, { turn: turn(1) });
  assert.equal(replay.summary, "一次 2 → 4");
  assert.equal(names(ctx.log, "n").length, 1);
  const read = await runner.run({ name: "get_workspace", args: {} }, { turn: turn(1) });
  assert.equal(read.ok, true);
  assert.equal(read.forModel.settings.n, 4);
  console.log("ok: stale, own writes, same id");
}

// ---------- 復原只在值還是當初那一個 ----------
{
  const ctx = world({ cards: beachCards });
  const runner = createToolRunner(ctx);
  const set = await runner.run({ name: "set_draw_count", args: { n: 4 } }, { turn: turn(1) });
  ctx._settings().n = 9;
  const refused = await set.undo();
  assert.equal(refused.ok, false);
  assert.equal(ctx._settings().n, 9);
  assert.equal(names(ctx.log, "n").length, 1);
  const ctx2 = world({ cards: beachCards });
  const runner2 = createToolRunner(ctx2);
  const set2 = await runner2.run({ name: "set_draw_count", args: { n: 4 } }, { turn: turn(1) });
  const restored = await set2.undo();
  assert.equal(restored.ok, true);
  assert.equal(ctx2._settings().n, 2);
  const again = await set2.undo();
  assert.equal(again.ok, false);
  assert.equal(ctx2._settings().n, 2);
  const ctx3 = world({ cards: beachCards, pool: [{ tag: "smile", zh: "微笑", weight: 1 }] });
  const runner3 = createToolRunner(ctx3);
  const both = await runner3.run({ name: "set_section_counts", args: { feature: 3, clothing: 0 } }, { turn: turn(1) });
  assert.equal(both.ok, true);
  ctx3._settings().counts.clothing = 5;
  const no = await both.undo();
  assert.equal(no.ok, false);
  assert.equal(ctx3._settings().counts.feature, 3);
  assert.equal(ctx3._settings().counts.clothing, 5);
  // 撤回姿勢張數時，尺度格記憶（選格整組、自由補亮暗）一起還原（GPT Sol 第十三輪審查）
  const ctxMem = world({ cards: beachCards, pool: [] });
  const memCalls = [];
  const origCounts = ctxMem.setSectionCounts.bind(ctxMem);
  const memory = { posePickKeys: ["pose:camera", "pose:activity", "pose:tease"], poseHeatFreeOff: null };
  ctxMem.setSectionCounts = (patch, off, mem) => {
    memCalls.push(mem ?? null);
    const r = origCounts(patch, off);
    return { ...r, changes: r.changes.map((c) => (c.section === "pose" ? { ...c, fromMemory: memory } : c)) };
  };
  const runnerMem = createToolRunner(ctxMem);
  const poseStep = await runnerMem.run({ name: "set_section_counts", args: { pose: 1 } }, { turn: turn(ctxMem.version()) });
  assert.equal(poseStep.ok, true);
  const memUndo = await poseStep.undo();
  assert.equal(memUndo.ok, true);
  assert.deepEqual(memCalls.at(-1), memory);
  // 撤回前記憶已經被使用者改過：不撤回（不蓋掉後來的選格；GPT Sol 第十四輪審查）
  const ctxMoved = world({ cards: beachCards, pool: [] });
  const origMoved = ctxMoved.setSectionCounts.bind(ctxMoved);
  ctxMoved.setSectionCounts = (patch, off, mem) => {
    const r = origMoved(patch, off);
    return { ...r, changes: r.changes.map((c) => (c.section === "pose" ? { ...c, fromMemory: memory, toMemory: { posePickKeys: ["pose:activity"], poseHeatFreeOff: null } } : c)) };
  };
  const runnerMoved = createToolRunner(ctxMoved);
  const movedStep = await runnerMoved.run({ name: "set_section_counts", args: { pose: 1 } }, { turn: turn(ctxMoved.version()) });
  ctxMoved._settings().posePickKeys = ["pose:body", "pose:face", "pose:gaze", "pose:activity"];
  const movedUndo = await movedStep.undo();
  assert.equal(movedUndo.ok, false);
  // 記憶沒被改過（狀態裡的記憶跟 toMemory 一樣）：照常撤回（GPT Sol 第十五輪審查：以前狀態沒給記憶，每次都被當成改過）
  const ctxSame = world({ cards: beachCards, pool: [] });
  const origSame = ctxSame.setSectionCounts.bind(ctxSame);
  ctxSame.setSectionCounts = (patch, off, mem) => {
    const r = origSame(patch, off);
    ctxSame._settings().posePickKeys = mem ? mem.posePickKeys : ["pose:activity"];
    return { ...r, changes: r.changes.map((c) => (c.section === "pose" ? { ...c, fromMemory: memory, toMemory: { posePickKeys: ["pose:activity"], poseHeatFreeOff: null } } : c)) };
  };
  const runnerSame = createToolRunner(ctxSame);
  const sameStep = await runnerSame.run({ name: "set_section_counts", args: { pose: 1 } }, { turn: turn(ctxSame.version()) });
  assert.equal((await sameStep.undo()).ok, true);
  const ctx4 = world({ cards: beachCards, pool: [] });
  const runner4 = createToolRunner(ctx4);
  const added = await runner4.run({ name: "change_pool", args: { add: ["smile"], weights: { smile: 1.2 } } }, { turn: turn(1) });
  assert.equal(added.ok, true);
  assert.equal(ctx4._pool()[0].weight, 1.2);
  ctx4._pool()[0].weight = 1.5;
  const keepWeight = await added.undo();
  assert.equal(keepWeight.ok, false);
  assert.equal(ctx4._pool()[0].tag, "smile");
  assert.equal(ctx4._pool()[0].weight, 1.5);
  const ctx5 = world({ cards: beachCards, pool: [] });
  const runner5 = createToolRunner(ctx5);
  const added2 = await runner5.run({ name: "change_pool", args: { add: ["smile"] } }, { turn: turn(1) });
  const back = await added2.undo();
  assert.equal(back.ok, true);
  assert.equal(ctx5._pool().length, 0);
  console.log("ok: undo only when untouched");
}

// ---------- 未成年、禁用、硬封鎖 ----------
{
  const cards = {
    ...beachCards,
    loli: { zh: "蘿莉", section: "feature", minor: false },
    miku: { zh: "初音未來", section: "subject", bannedChar: true },
  };
  const ctx = world({ cards, pool: [{ tag: "smile", zh: "微笑", weight: 1 }] });
  const runner = createToolRunner(ctx);
  for (const tag of ["loli", "幼女", "pacifier", "miku"]) {
    const r = await runner.run({ name: "change_pool", args: { add: [tag] } }, { turn: turn(ctx.version()) });
    assert.equal(r.ok, false, tag);
    assert.equal(r.forModel.code, "blocked", tag);
    assert.equal(names(ctx.log, "pin").length, 0, tag);
    assert.equal(ctx._pool().length, 1, tag);
  }
  assert.ok(HARD_BANNED.includes("pacifier"));
  const mixed = await runner.run({ name: "change_pool", args: { add: ["hat", "loli"] } }, { turn: turn(ctx.version()) });
  assert.equal(mixed.forModel.code, "blocked");
  assert.equal(ctx._pool().some((p) => p.tag === "hat"), false);
  const check = await runner.run({ name: "suggest_check", args: { tags: ["loli", "hat"] } }, { turn: turn(ctx.version()) });
  assert.equal(names(ctx.log, "preview").at(-1)[1].includes("loli"), false);
  assert.ok(check.forModel.blocked.some((b) => b.tag === "loli"));
  console.log("ok: minor and banned cards");
}

// ---------- 各工具的正常與失敗 ----------
{
  const ctx = world({ cards: beachCards, pool: [{ tag: "smile", zh: "微笑", weight: 1 }] });
  const runner = createToolRunner(ctx);
  assert.equal((await runner.run({ name: "nope", args: {} })).forModel.code, "unknown_tool");
  assert.equal((await runner.run({ name: "set_draw_count", args: { n: 0 } })).summary, "一次要介於 1 到 50");
  assert.equal((await runner.run({ name: "set_draw_count", args: { n: 51 } })).ok, false);
  assert.equal((await runner.run({ name: "set_draw_count", args: { n: 1.5 } })).ok, false);
  assert.equal((await runner.run({ name: "set_draw_count", args: { n: true } })).ok, false);
  assert.equal((await runner.run({ name: "set_draw_count", args: { n: "3" } })).ok, false);
  assert.equal((await runner.run({ name: "set_draw_count", args: { n: 4, heats: ["sex"] } })).forModel.code, "bad_args");
  const same = await runner.run({ name: "set_draw_count", args: { n: 2 } }, { turn: turn(1) });
  assert.equal(same.status, "skipped");
  assert.equal(names(ctx.log, "n").length, 0);
  assert.equal((await runner.run({ name: "set_section_counts", args: {} })).forModel.code, "bad_args");
  assert.equal((await runner.run({ name: "set_section_counts", args: { feature: 11 } })).ok, false);
  assert.equal((await runner.run({ name: "set_section_counts", args: { pose: -1 } })).ok, false);
  const zero = await runner.run({ name: "set_section_counts", args: { env: 0 } }, { turn: turn(ctx.version()) });
  assert.equal(zero.ok, true);
  assert.equal(ctx._settings().counts.env, 0);
  assert.equal(names(ctx.log, "counts").at(-1)[1].feature, undefined);
  assert.equal(runner.label({ name: "set_section_counts", args: { feature: 3 } }).zh, "正在把長相補牌數改成 3");
  assert.equal(runner.label({ name: "set_section_counts", args: { feature: 3 } }).area, "rules");
  assert.equal(runner.label({ name: "set_draw_count", args: { n: 4 } }).zh, "正在把一次改成 4");
  assert.equal(runner.label({ name: "set_section_counts", args: { feature: 1, pose: 2 } }).zh, "正在調整各段補牌數");
  assert.equal((await runner.run({ name: "change_pool", args: {} })).forModel.code, "bad_args");
  assert.equal((await runner.run({ name: "change_pool", args: { add: ["smile"], remove: ["smile"] } })).forModel.code, "bad_args");
  assert.equal((await runner.run({ name: "change_pool", args: { weights: { gone: 1.2 } } }, { turn: turn(ctx.version()) })).forModel.code, "missing");
  assert.equal((await runner.run({ name: "change_pool", args: { weights: { smile: 2 } } }, { turn: turn(ctx.version()) })).summary, "份量要介於 0.6 到 1.5");
  assert.equal((await runner.run({ name: "change_pool", args: { weights: { smile: "1.2" } } }, { turn: turn(ctx.version()) })).ok, false);
  const weighted = await runner.run({ name: "change_pool", args: { weights: { smile: 1.25 } } }, { turn: turn(ctx.version()) });
  assert.equal(weighted.ok, true);
  assert.equal(names(ctx.log, "weight").at(-1)[2], clampTagWeight(1.25));
  assert.equal(ctx._pool()[0].weight, 1.3);
  const already = await runner.run({ name: "change_pool", args: { add: ["smile"] } }, { turn: turn(ctx.version()) });
  assert.equal(already.status, "skipped");
  assert.equal(names(ctx.log, "pin").length, 0);
  const absent = await runner.run({ name: "change_pool", args: { remove: ["hat"] } }, { turn: turn(ctx.version()) });
  assert.equal(absent.status, "skipped");
  assert.equal(names(ctx.log, "unpin").length, 0);
  const removed = await runner.run({ name: "change_pool", args: { remove: ["smile"] } }, { turn: turn(ctx.version()) });
  assert.equal(removed.ok, true);
  assert.equal(ctx._pool().length, 0);
  assert.equal(names(ctx.log, "pin").length, 0);
  console.log("ok: validation and simple pool edits");
}

{
  const groups = [
    { id: "a", name: "長相 A", section: "feature", tags: ["smile"] },
    { id: "b", name: "長相 B", section: "feature", tags: ["smile"] },
    { id: "c", name: "海邊服", section: "clothing", tags: ["dress"] },
  ];
  const ctx = world({
    cards: beachCards,
    groups,
    settings: { groups: { feature: { ids: ["a"], mode: "mix" } } },
  });
  const runner = createToolRunner(ctx);
  const listed = await runner.run({ name: "list_groups", args: { section: "feature" } });
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.forModel.groups.map((g) => g.id), ["a", "b"]);
  assert.equal(listed.forModel.groups[0].picked, true);
  assert.equal((await runner.run({ name: "list_groups", args: { section: "quality" } })).ok, false);
  const missing = await runner.run({ name: "set_group_picks", args: { section: "feature", ids: ["nope"] } }, { turn: turn(1) });
  assert.equal(missing.forModel.code, "group_missing");
  assert.ok(missing.forModel.candidates.some((g) => g.id === "a"));
  assert.equal(names(ctx.log, "picks").length, 0);
  const keepMode = await runner.run({ name: "set_group_picks", args: { section: "feature", ids: ["a", "b"] } }, { turn: turn(1) });
  assert.equal(keepMode.ok, true);
  assert.equal(names(ctx.log, "picks").at(-1)[3], "mix");
  assert.deepEqual(ctx._settings().groups.feature.ids, ["a", "b"]);
  const cleared = await runner.run({ name: "set_group_picks", args: { section: "clothing", ids: [], mode: "whole" } }, { turn: turn(ctx.version()) });
  assert.equal(cleared.status, "skipped");
  const picked = await runner.run({ name: "set_group_picks", args: { section: "clothing", ids: ["c"], mode: "whole" } }, { turn: turn(ctx.version()) });
  assert.equal(picked.ok, true);
  assert.equal(ctx._settings().groups.clothing.mode, "whole");
  ctx._settings().groups.clothing.ids = ["changed"];
  const undoPick = await picked.undo();
  assert.equal(undoPick.ok, false);
  assert.deepEqual(ctx._settings().groups.clothing.ids, ["changed"]);
  assert.equal((await runner.run({ name: "set_group_picks", args: { section: "feature", ids: ["a"], mode: "sideways" } }, { turn: turn(ctx.version()) })).ok, false);
  assert.equal((await runner.run({ name: "set_group_picks", args: { section: "feature", ids: Array.from({ length: 51 }, (_, i) => `g${i}`) } }, { turn: turn(ctx.version()) })).ok, false);
  const dup = await runner.run({ name: "save_card_group", args: { name: "長相 A", section: "feature", tags: ["smile"] } }, { turn: turn(ctx.version()) });
  assert.equal(dup.forModel.code, "name_taken");
  assert.equal(names(ctx.log, "save").length, 0);
  const badCard = await runner.run({ name: "save_card_group", args: { name: "海邊散步", section: "clothing", tags: ["smile", "dress"] } }, { turn: turn(ctx.version()) });
  assert.equal(badCard.ok, true);
  assert.equal(badCard.status, "partial");
  assert.deepEqual(names(ctx.log, "save").at(-1)[3], ["dress"]);
  assert.ok(badCard.lines.some((l) => l.includes("微笑")));
  const none = await runner.run({ name: "save_card_group", args: { name: "空", section: "pose", tags: ["dress"] } }, { turn: turn(ctx.version()) });
  assert.equal(none.ok, false);
  assert.equal(names(ctx.log, "save").length, 1);
  const minorGroup = await runner.run({ name: "save_card_group", args: { name: "不行", section: "feature", tags: ["loli"] } }, { turn: turn(ctx.version()) });
  assert.equal(minorGroup.forModel.code, "blocked");
  assert.equal((await runner.run({ name: "save_card_group", args: { name: "  ", section: "feature", tags: ["smile"] } })).forModel.code, "bad_args");
  assert.equal((await runner.run({ name: "save_card_group", args: { name: "很".repeat(41), section: "feature", tags: ["smile"] } }, { turn: turn(ctx.version()) })).ok, false);
  ctx.saveGroup = async () => { throw new Error("伺服器回 500"); };
  const boom = await runner.run({ name: "save_card_group", args: { name: "另一組", section: "feature", tags: ["smile"] } }, { turn: turn(ctx.version()) });
  assert.equal(boom.ok, false);
  assert.match(boom.forModel.error, /500/);
  console.log("ok: groups");
}

// 2026-11-20 專案主：「建一個現代 OOTD 服裝群組」→ 詞庫沒有 trousers、cap 就整組建不起來；「多一點」又不能加進已有的群組。
{
  const groups = [{ id: "g-ootd", name: "現代 OOTD", section: "clothing", tags: ["dress"], updatedAt: 111 }];
  const cards = { ...beachCards, pants: { zh: "長褲", section: "clothing" }, jeans: { zh: "牛仔褲", section: "clothing" } };
  const ctx = world({
    cards,
    groups,
    // 字盒搜尋：trousers 找得到長褲；cap 找到的只有別類的牌（應該跳過）；其他都找不到
    search: (q, o) => (q === "trousers" ? [{ tag: "pants" }] : q === "cap" ? [{ tag: "smile" }] : []),
  });
  const runner = createToolRunner(ctx);
  // 建立：缺的字換成相近的、找不到的跳過，不再整批失敗
  const made = await runner.run({ name: "save_card_group", args: { name: "街頭", section: "clothing", tags: ["dress", "trousers", "cap", "puffer jacket"] } }, { turn: turn(ctx.version()) });
  assert.equal(made.ok, true, JSON.stringify(made.forModel));
  assert.equal(made.status, "partial");
  assert.deepEqual(names(ctx.log, "save").at(-1)[3], ["dress", "pants"]);
  assert.deepEqual(made.forModel.swapped, [{ from: "trousers", to: "pants" }]);
  assert.deepEqual(made.forModel.missing, ["cap", "puffer jacket"]);
  assert.ok(made.lines.some((l) => l.includes("trousers") && l.includes("長褲")));
  // 全都找不到才失敗
  const nothing = await runner.run({ name: "save_card_group", args: { name: "空的", section: "clothing", tags: ["cap", "windbreaker"] } }, { turn: turn(ctx.version()) });
  assert.equal(nothing.ok, false);
  assert.equal(nothing.forModel.code, "missing");

  // 加進已有的群組：原本的留著、只加新的、帶著 id 和版本存回去
  const sent = [];
  ctx.saveGroup = async (g) => {
    sent.push(g);
    return { group: { id: g.id, name: g.name, section: g.section, tags: [...g.tags] }, skipped: [] };
  };
  const more = await runner.run({ name: "add_to_card_group", args: { name: "現代 OOTD", section: "clothing", tags: ["dress", "jeans", "trousers", "cap"] } }, { turn: turn(ctx.version()) });
  assert.equal(more.ok, true, JSON.stringify(more.forModel));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, "g-ootd");
  assert.equal(sent[0].updatedAt, 111);
  assert.deepEqual(sent[0].tags, ["dress", "jeans", "pants"]);
  assert.deepEqual(more.forModel.added, ["jeans", "pants"]);
  assert.equal(more.forModel.count, 3);
  assert.deepEqual(more.forModel.missing, ["cap"]);
  // 沒有新的牌：不存
  const same = await runner.run({ name: "add_to_card_group", args: { name: "現代 OOTD", section: "clothing", tags: ["dress"] } }, { turn: turn(ctx.version()) });
  assert.equal(same.ok, true);
  assert.equal(sent.length, 1);
  // 名字不對：說找不到，並把這類有哪些群組給模型
  const wrongName = await runner.run({ name: "add_to_card_group", args: { name: "不存在", section: "clothing", tags: ["jeans"] } }, { turn: turn(ctx.version()) });
  assert.equal(wrongName.forModel.code, "group_not_found");
  assert.ok(wrongName.forModel.names.includes("現代 OOTD"));
  // 禁的牌照樣擋
  const minor = await runner.run({ name: "add_to_card_group", args: { name: "現代 OOTD", section: "clothing", tags: ["loli"] } }, { turn: turn(ctx.version()) });
  assert.equal(minor.forModel.code, "blocked");
  assert.equal(runner.label({ name: "add_to_card_group", args: { name: "現代 OOTD", section: "clothing" } }).area, "groups");
  console.log("ok: groups substitute missing tags and add to an existing group");
}

{
  const ctx = world({ cards: beachCards, settings: { n: 2 } });
  const runner = createToolRunner(ctx);
  const drawn = await runner.run({ id: "d1", name: "draw_cards", args: {} }, { turn: turn(1) });
  assert.equal(drawn.ok, true);
  assert.deepEqual(names(ctx.log, "draw").at(-1), ["draw", 2]);
  assert.equal(names(ctx.log, "n").length, 0);
  assert.equal(ctx._settings().n, 2);
  assert.equal(drawn.target.area, "wall");
  const once = await runner.run({ name: "draw_cards", args: { n: 3 } }, { turn: turn(ctx.version()) });
  assert.equal(once.ok, true);
  assert.equal(names(ctx.log, "draw").at(-1)[1], 3);
  assert.equal(ctx._settings().n, 2);
  assert.equal(once.undo, undefined);
  const short = world({ cards: beachCards, drawMade: 1 });
  const shortRun = createToolRunner(short);
  const part = await shortRun.run({ name: "draw_cards", args: { n: 3 } }, { turn: turn(1) });
  assert.equal(part.status, "partial");
  assert.match(part.summary, /1／3/);
  const none = world({ cards: beachCards, drawMade: 0 });
  const noneRun = createToolRunner(none);
  const empty = await noneRun.run({ name: "draw_cards", args: { n: 2 } }, { turn: turn(1) });
  assert.equal(empty.ok, false);
  const staleCtx = world({ cards: beachCards });
  staleCtx.bump();
  const staleRun = createToolRunner(staleCtx);
  const staleDraw = await staleRun.run({ name: "draw_cards", args: { n: 2 } }, { turn: turn(1) });
  assert.equal(staleDraw.forModel.code, "stale");
  assert.equal(names(staleCtx.log, "draw").length, 0);
  const stopped = new AbortController();
  stopped.abort();
  const skip = await runner.run({ name: "draw_cards", args: { n: 2 } }, { signal: stopped.signal, turn: turn(ctx.version()) });
  assert.equal(skip.status, "skipped");
  assert.equal(skip.forModel.code, "aborted");
  const cold = world({ cards: beachCards, ready: false });
  const coldRun = createToolRunner(cold);
  const notReady = await coldRun.run({ name: "draw_cards", args: { n: 1 } }, { turn: turn(1) });
  assert.equal(notReady.forModel.code, "not_ready");
  assert.equal(names(cold.log, "draw").length, 0);
  const stillRead = await coldRun.run({ name: "get_workspace", args: {} });
  assert.equal(stillRead.ok, true);
  assert.match(stillRead.summary, /還沒準備好/);
  console.log("ok: draw, abort, not ready");
}

{
  const ctx = world({ cards: beachCards, pool: [{ tag: "dress", zh: "洋裝", weight: 1 }] });
  const runner = createToolRunner(ctx);
  assert.equal(runner.label({ name: "change_pool", args: { add: ["swimsuit"] } }).zh, "正在加入「泳裝」");
  assert.equal(runner.label({ name: "change_pool", args: { add: ["swimsuit"] } }).area, "pool");
  assert.equal(runner.label({ name: "find_cards", args: { query: "海邊" } }).area, "lib");
  assert.equal(runner.label({ name: "draw_cards", args: { n: 3 } }).zh, "正在抽 3 張");
  assert.equal(runner.label({ name: "save_card_group", args: { name: "海邊散步", section: "clothing" } }).area, "groups");
  const bad = await runner.run({ name: "change_pool", args: { add: "swimsuit" } });
  assert.equal(bad.forModel.code, "bad_args");
  assert.equal(ctx.highlights.length, 0);
  console.log("ok: labels and no highlight on bad args");
}

// ---------- 提示詞 ----------
{
  const zh = buildSystemPrompt({ lang: "zh-Hant", room: "mochi", now: "2026-11-18" });
  assert.match(zh, /2026-11-18/);
  assert.match(zh, /mochi|墨池/);
  assert.match(zh, /get_workspace/);
  assert.match(zh, /find_cards/);
  assert.match(zh, /40/);
  assert.match(zh, /幫我加入|交代/);
  assert.match(zh, /性侵/);
  // 2026-11-20：拿掉寫死的「成年人物游泳」例子（模型看到合成池原本的牌就照搬），改成照使用者的主題給兩個構想；
  // 也不評論使用者沒問的、池裡原本的牌。
  assert.match(zh, /照他要的主題給兩個不含這些情節的構想/);
  assert.match(zh, /原本就有的牌，使用者沒問就不要評論/);
  assert.doesNotMatch(zh, /成年人物游泳/);
  assert.match(zh, /add_to_card_group/);
  assert.match(zh, /多一點就是同一件事做更多/);
  assert.match(zh, /未成年/);
  assert.doesNotMatch(zh, /用英文回覆/);
  const en = buildSystemPrompt({ lang: "en-US", room: "fuse", now: "now-1" });
  assert.match(en, /用英文回覆/);
  assert.match(en, /fuse/);
  assert.match(en, /now-1/);
  assert.match(en, /疊印台|還沒接上|不能改這個房間/);
  const bare = buildSystemPrompt({});
  assert.match(bare, /墨池/);
  // 頁面不傳時間：系統說明每次一樣，供應商的提示詞快取才接得上（時間改寫在［目前工作台］）
  assert.doesNotMatch(bare, /現在：|不明/);
  assert.equal(buildSystemPrompt({ lang: "zh-Hant", room: "mochi" }), buildSystemPrompt({ lang: "zh-Hant", room: "mochi" }));
  assert.match(bare, /trimmed/);
  console.log("ok: system prompt");
}

// ---------- 貼上提示詞（paste_prompt）：一次排進去、沒有的到字盒找 ----------
{
  // 頁面上真的那支 parsePrompt 要 DOM；這裡照它的結果長相做一個小的：詞庫有的是牌，(tag:1.2) 帶份量，畫質詞另列。
  const withParse = (w) => {
    w.parse = (text) => {
      const res = { cards: [], quality: [], loras: [], engine: [], blocked: [], unknown: [] };
      const seen = new Set();
      for (const raw0 of String(text).split(/[,，、\n]+/)) {
        const raw = raw0.trim();
        if (!raw) continue;
        const m = raw.match(/^\((.+):([\d.]+)\)$/);
        const word = (m ? m[1] : raw).replace(/_/g, " ").trim().toLowerCase();
        if (seen.has(word)) continue;
        seen.add(word);
        const tag = [...Object.keys(beachCards)].find((t) => t === word.replace(/ /g, "_") || t === word);
        if (tag) res.cards.push({ tag, raw, w: m ? Number(m[2]) : 1, zh: beachCards[tag].zh });
        else if (/^(masterpiece|best quality)$/.test(word)) res.quality.push(raw);
        else res.unknown.push(raw);
      }
      return res;
    };
    const pin0 = w.pin;
    w.pin = (tags, o) => {
      const r = pin0(tags);
      w.log.push(["pinFrom", typeof o?.from === "function"]);
      return r;
    };
    w.stages = [];
    w.typeset = (id, sorts) => {
      w.stages.push(["typeset", id, sorts.map((s) => `${s.kind}:${s.raw}`)]);
      return { rect: (i) => ({ left: i * 10, top: 0, width: 40, height: 18 }) };
    };
    w.typesetDone = (id, sorts) => w.stages.push(["done", id, sorts.map((s) => s.state)]);
    w.lookup = (id, list) => w.stages.push(["lookup", id, list.map((l) => `${l.query}>${l.tags.join("+")}`)]);
    return w;
  };
  const search = (q) =>
    q === "sunset glow"
      ? [{ tag: "smile", zh: "微笑", section: "feature", inPool: true }, { tag: "outdoors", zh: "戶外", section: "env" }, { tag: "hat", zh: "帽子", section: "clothing", blocked: "trash" }]
      : [];
  const ctx = withParse(world({ cards: beachCards, pool: [{ tag: "smile", zh: "微笑", weight: 1 }], search }));
  const runner = createToolRunner(ctx);
  const res = await runner.run({ id: "p1", name: "paste_prompt", args: { prompt: "masterpiece, (beach:1.2), dress, sunset_glow" } }, { turn: turn(1) });
  assert.equal(res.status, "done", JSON.stringify(res));
  assert.deepEqual(names(ctx.log, "pin")[0][1], ["beach", "dress"]);
  assert.deepEqual(names(ctx.log, "pinFrom")[0], ["pinFrom", true], "牌要從排字盤上那顆字飛出去");
  assert.equal(ctx._pool().find((p) => p.tag === "beach").weight, 1.2);
  assert.ok(ctx._pool().some((p) => p.tag === "smile"), "不傳 replace 是加進去，原本的牌留著");
  // 排字盤照原本順序：畫質詞淡掉、認得的是牌、沒有的去字盒
  assert.deepEqual(ctx.stages[0], ["typeset", "p1", ["muted:masterpiece", "card:(beach:1.2)", "card:dress", "unknown:sunset_glow"]]);
  assert.deepEqual(ctx.stages[1], ["done", "p1", ["", "set", "set", "look"]]);
  // 字盒找相近的：已經在池裡的不算候選；在廢字簍的照列但標著
  assert.deepEqual(ctx.stages[2], ["lookup", "p1", ["sunset glow>outdoors+hat"]]);
  assert.deepEqual(res.forModel.pasted.unknown, [{ word: "sunset_glow", searched: true, candidates: [{ tag: "outdoors", zh: "戶外", section: "env" }, { tag: "hat", zh: "帽子", section: "clothing", blocked: "trash" }] }]);
  assert.deepEqual(res.forModel.pasted.ignored, ["masterpiece"]);
  assert.equal(res.summary, fill(TEXT.pasteSum, 3));
  assert.deepEqual(res.forModel.pasted.changes, { added: 3, weights: 0, removed: 0 });
  assert.ok(res.lines.includes(fill(TEXT.pasteCands, "sunset_glow", "戶外、帽子")), res.lines.join("|"));
  assert.ok(res.undo, "跟 change_pool 一樣可以復原");
  assert.equal(res.sorts.length, 4);

  // replace：先拿掉原本的牌
  const ctx2 = withParse(world({ cards: beachCards, pool: [{ tag: "smile", zh: "微笑", weight: 1 }, { tag: "hat", zh: "帽子", weight: 1 }] }));
  const r2 = await createToolRunner(ctx2).run({ id: "p2", name: "paste_prompt", args: { prompt: "beach, smile", replace: true } }, { turn: turn(1) });
  assert.equal(r2.status, "done");
  assert.deepEqual(ctx2._pool().map((p) => p.tag).sort(), ["beach", "outdoors", "smile"]);

  // 會擠掉已釘的牌：一樣先停下來問，排字盤上那幾顆標「等確認」
  const ctx3 = withParse(world({ cards: beachCards, pool: [{ tag: "dress", zh: "洋裝", weight: 1 }] }));
  const r3 = await createToolRunner(ctx3).run({ id: "p3", name: "paste_prompt", args: { prompt: "swimsuit, beach" } }, { turn: turn(1) });
  assert.equal(r3.status, "needs_confirm");
  assert.deepEqual(names(ctx3.log, "pin"), [], "還沒按套用就不能釘");
  assert.deepEqual(ctx3.stages.find((s) => s[0] === "done")[2], ["wait", "wait"]);
  assert.equal(r3.forModel.pasted.cards, 2);

  // 底線：整串有未成年的說法就整串不收
  const ctx4 = withParse(world({ cards: beachCards }));
  const r4 = await createToolRunner(ctx4).run({ id: "p4", name: "paste_prompt", args: { prompt: "beach, loli, smile" } }, { turn: turn(1) });
  assert.equal(r4.status, "failed");
  assert.equal(r4.forModel.code, "blocked");
  assert.deepEqual(names(ctx4.log, "pin"), []);
  assert.equal(ctx4.stages.length, 0, "不收的連排字盤都不排");

  // 參數
  const r5 = await createToolRunner(withParse(world({ cards: beachCards }))).run({ name: "paste_prompt", args: { prompt: "  " } }, { turn: turn(1) });
  assert.equal(r5.forModel.code, "bad_args");
  const r6 = await createToolRunner(withParse(world({ cards: beachCards }))).run({ name: "paste_prompt", args: { prompt: "beach", replace: "yes" } }, { turn: turn(1) });
  assert.equal(r6.forModel.code, "bad_args");
  // 全部都已經在池裡：不寫入
  const ctx7 = withParse(world({ cards: beachCards, pool: [{ tag: "smile", zh: "微笑", weight: 1 }] }));
  const r7 = await createToolRunner(ctx7).run({ name: "paste_prompt", args: { prompt: "smile" } }, { turn: turn(1) });
  assert.equal(r7.status, "skipped");
  assert.deepEqual(names(ctx7.log, "pin"), []);
  // 標籤：數有幾個字
  assert.equal(createToolRunner(ctx7).label({ name: "paste_prompt", args: { prompt: "a, b, c" } }).zh, fill(TEXT.labPaste, 3));
  console.log("ok: paste_prompt typesets, pins with flights, looks up unknown words");
  // ---- 深度檢查（Astra）的回歸 ----
  // 排字動畫期間按了停止：不能照樣寫
  {
    const ctrl = new AbortController();
    const w = withParse(world({ cards: beachCards }));
    const t0 = w.typeset;
    w.typeset = (id, sorts) => (ctrl.abort(), t0(id, sorts));
    const r = await createToolRunner(w).run({ id: "a1", name: "paste_prompt", args: { prompt: "beach, smile" } }, { turn: turn(1), signal: ctrl.signal });
    assert.equal(r.forModel.code, "aborted");
    assert.deepEqual(names(w.log, "pin"), [], "停止之後不能再釘牌");
  }
  // 排字動畫期間自己動了合成池：回 stale，replace 不能把剛放的牌當成舊的拿掉
  {
    const w = withParse(world({ cards: beachCards, pool: [{ tag: "hat", zh: "帽子", weight: 1 }] }));
    const t0 = w.typeset;
    w.typeset = (id, sorts) => (w.bump(), t0(id, sorts));
    const r = await createToolRunner(w).run({ id: "a2", name: "paste_prompt", args: { prompt: "beach", replace: true } }, { turn: turn(1) });
    assert.equal(r.forModel.code, "stale");
    assert.deepEqual(names(w.log, "unpin"), []);
    assert.deepEqual(names(w.log, "pin"), []);
  }
  // 整組換成、一張都對不上：池子不能被清空
  {
    const w = withParse(world({ cards: beachCards, pool: [{ tag: "hat", zh: "帽子", weight: 1 }] }));
    const r = await createToolRunner(w).run({ id: "a3", name: "paste_prompt", args: { prompt: "masterpiece, nothing_here", replace: true } }, { turn: turn(1) });
    assert.equal(r.status, "skipped");
    assert.deepEqual(names(w.log, "unpin"), []);
    assert.ok(w._pool().some((p) => p.tag === "hat"));
  }
  // 整組換成：份量照這串寫的（沒寫就是 1），跟「貼上」的換成一樣，舊的 1.4 不留
  {
    const w = withParse(world({ cards: beachCards, pool: [{ tag: "smile", zh: "微笑", weight: 1.4 }, { tag: "hat", zh: "帽子", weight: 1 }] }));
    const r = await createToolRunner(w).run({ id: "a4", name: "paste_prompt", args: { prompt: "smile, beach", replace: true } }, { turn: turn(1) });
    assert.equal(r.status, "done");
    assert.deepEqual(r.forModel.pasted.changes, { added: 2, weights: 1, removed: 1 });
    assert.equal(w._pool().find((p) => p.tag === "smile").weight, 1);
    assert.ok(!w._pool().some((p) => p.tag === "hat"));
  }
  // 復原舊的「移掉洋裝」：後來放了泳裝（同一格），釘回洋裝會擠掉它 → 保留現況、說為什麼
  {
    const w = world({ cards: beachCards, pool: [{ tag: "dress", zh: "洋裝", weight: 1 }] });
    const runner = createToolRunner(w);
    const rm = await runner.run({ id: "u1", name: "change_pool", args: { remove: ["dress"] } }, { turn: turn(1) });
    assert.ok(rm.undo);
    await runner.run({ id: "u2", name: "change_pool", args: { add: ["swimsuit"] } }, { turn: turn(w.version()) });
    const undone = await rm.undo();
    assert.equal(undone.ok, false);
    assert.equal(undone.reason, fill(TEXT.undoClash, "泳裝"));
    assert.ok(w._pool().some((p) => p.tag === "swimsuit") && !w._pool().some((p) => p.tag === "dress"));
  }
  console.log("ok: round-6 regressions (stop/stale during typeset, replace, undo clash)");
}

// ---------- 操作紀錄 ops（寫入結果給畫面排成「動詞　值」） ----------
{
  const addedCtx = world({ cards: beachCards });
  const added = await createToolRunner(addedCtx).run({ name: "change_pool", args: { add: ["beach"] } }, { turn: turn(1) });
  assert.equal(added.ok, true, added.summary);
  assert.deepEqual(added.ops, [
    { k: "加入", v: "海邊", raw: true },
    { k: "附帶", v: "戶外", raw: true },
  ]);
  assert.equal(added.notes, undefined);
  assert.equal(added.cards, undefined);

  const removedCtx = world({ cards: beachCards, pool: [{ tag: "smile", zh: "微笑", weight: 1 }] });
  const removed = await createToolRunner(removedCtx).run({ name: "change_pool", args: { remove: ["smile"] } }, { turn: turn(1) });
  assert.equal(removed.ok, true, removed.summary);
  assert.deepEqual(removed.ops, [{ k: "移掉", v: "微笑", raw: true }]);

  const swapCtx = world({ cards: beachCards, pool: [{ tag: "dress", zh: "洋裝", weight: 1 }] });
  const swapRun = createToolRunner(swapCtx);
  const swapAsk = await swapRun.run({ name: "change_pool", args: { add: ["swimsuit"] } }, { turn: turn(1) });
  assert.equal(swapAsk.status, "needs_confirm");
  assert.equal(swapAsk.ops, undefined);
  const swapped = await swapRun.confirm(swapAsk.confirm.token);
  assert.equal(swapped.ok, true, swapped.summary);
  assert.deepEqual(swapped.ops, [
    { k: "加入", v: "泳裝", raw: true },
    { k: "移掉", v: "洋裝", raw: true },
  ]);

  const weightCtx = world({
    cards: { ...beachCards, long_hair: { zh: "長髮", section: "feature" } },
    pool: [{ tag: "long_hair", zh: "長髮", weight: 1 }],
  });
  const weighted = await createToolRunner(weightCtx).run({ name: "change_pool", args: { weights: { long_hair: 1.2 } } }, { turn: turn(1) });
  assert.equal(weighted.ok, true, weighted.summary);
  assert.deepEqual(weighted.ops, [{ k: "份量", v: "長髮 1 → 1.2", raw: true }]);

  const manyCtx = plain(5);
  const many = await createToolRunner(manyCtx).run({
    name: "change_pool",
    args: { weights: { t0: 1.1, t1: 1.2, t2: 1.3, t3: 1.4, t4: 1.5 } },
  }, { turn: turn(1) });
  assert.equal(many.ok, true, many.summary);
  assert.deepEqual(many.ops, [
    { k: "份量", v: "牌0 1 → 1.1", raw: true },
    { k: "份量", v: "牌1 1 → 1.2", raw: true },
    { k: "份量", v: "牌2 1 → 1.3", raw: true },
    { k: "份量", v: "牌3 1 → 1.4", raw: true },
    { k: "份量", v: "還有 1 項" },
  ]);

  const banCtx = world({ cards: beachCards, bans: ["hat"] });
  const banRun = createToolRunner(banCtx);
  const banAsk = await banRun.run({ name: "change_pool", args: { add: ["hat"] } }, { turn: turn(1) });
  assert.equal(banAsk.status, "needs_confirm");
  assert.equal(banAsk.ops, undefined);
  const unbanned = await banRun.confirm(banAsk.confirm.token);
  assert.equal(unbanned.ok, true, unbanned.summary);
  assert.deepEqual(unbanned.ops, [
    { k: "加入", v: "帽子", raw: true },
    { k: "撿回", v: "帽子", raw: true },
  ]);
  assert.deepEqual(unbanned.notes, ["廢字簍裡的牌不能自動復原"]);

  const backCtx = world({ cards: beachCards, pool: [{ tag: "outdoors", zh: "戶外", weight: 1 }] });
  const back = await createToolRunner(backCtx).run({
    name: "change_pool",
    args: { add: ["beach"], remove: ["outdoors"] },
  }, { turn: turn(1) });
  assert.equal(back.ok, true, back.summary);
  assert.deepEqual(back.ops, [
    { k: "加入", v: "海邊", raw: true },
    { k: "附帶", v: "戶外", raw: true },
    { k: "移掉", v: "戶外", raw: true },
  ]);
  assert.deepEqual(back.notes, ["「戶外」是附帶的，移掉還是會跟著回來"]);

  const pasteCtx = world({ cards: beachCards });
  pasteCtx.parse = (text) => {
    const parsed = { cards: [], quality: [], unknown: [], blocked: [], loras: [], engine: [] };
    for (const raw0 of String(text).split(/[,，、\n]+/)) {
      const raw = raw0.trim();
      if (!raw) continue;
      if (beachCards[raw]) parsed.cards.push({ tag: raw, raw, w: 1, zh: beachCards[raw].zh });
      else parsed.unknown.push(raw);
    }
    return parsed;
  };
  const pasted = await createToolRunner(pasteCtx).run({ name: "paste_prompt", args: { prompt: "beach" } }, { turn: turn(1) });
  assert.equal(pasted.status, "done", pasted.summary);
  assert.deepEqual(pasted.ops, [
    { k: "加入", v: "海邊", raw: true },
    { k: "附帶", v: "戶外", raw: true },
  ]);

  const nCtx = world({ cards: beachCards, settings: { n: 1 } });
  const nRun = createToolRunner(nCtx);
  const nSet = await nRun.run({ name: "set_draw_count", args: { n: 3 } }, { turn: turn(1) });
  assert.equal(nSet.ok, true, nSet.summary);
  assert.deepEqual(nSet.ops, [{ k: "一次", v: "1 → 3", raw: true }]);
  const nSame = await nRun.run({ name: "set_draw_count", args: { n: 3 } }, { turn: turn(nCtx.version()) });
  assert.equal(nSame.status, "skipped");
  assert.equal(nSame.ops, undefined);
  assert.equal(nSame.notes, undefined);
  assert.equal(nSame.cards, undefined);

  const countCtx = world({ cards: beachCards });
  const counted = await createToolRunner(countCtx).run({ name: "set_section_counts", args: { feature: 3, pose: 4 } }, { turn: turn(1) });
  assert.equal(counted.ok, true, counted.summary);
  assert.deepEqual(counted.ops, [
    { k: "長相", v: "2 → 3", raw: true },
    { k: "姿勢", v: "2 → 4", raw: true },
  ]);

  const groupCtx = world({
    cards: beachCards,
    groups: [
      { id: "a", name: "長相 A", section: "feature", tags: ["smile"] },
      { id: "b", name: "長相 B", section: "feature", tags: ["smile"] },
      { id: "c", name: "海邊服", section: "clothing", tags: ["dress"] },
    ],
    settings: { groups: { clothing: { ids: ["c"], mode: "whole" } } },
  });
  const groupRun = createToolRunner(groupCtx);
  const picked = await groupRun.run({ name: "set_group_picks", args: { section: "feature", ids: ["a", "b"] } }, { turn: turn(1) });
  assert.equal(picked.ok, true, picked.summary);
  assert.deepEqual(picked.ops, [{ k: "長相群組", v: "長相 A、長相 B", raw: true }]);
  const cleared = await groupRun.run({ name: "set_group_picks", args: { section: "clothing", ids: [] } }, { turn: turn(groupCtx.version()) });
  assert.equal(cleared.ok, true, cleared.summary);
  assert.deepEqual(cleared.ops, [{ k: "服裝群組", v: "全部取消" }]);

  const saveCtx = world({ cards: beachCards });
  const saved = await createToolRunner(saveCtx).run({
    name: "save_card_group",
    args: { name: "海邊散步", section: "env", tags: ["beach"] },
  }, { turn: turn(1) });
  assert.equal(saved.ok, true, saved.summary);
  assert.deepEqual(saved.ops, [{ k: "建立群組", v: "海邊散步", raw: true }]);
  console.log("ok: ops");
}

// 推理強度：頁面選單跟伺服器接受的值要一樣（不然選了存不進去）
{
  const pageSrc = readFileSync(new URL(front + "assistant-settings.js", import.meta.url), "utf8");
  const pySrc = readFileSync(new URL("../assistant.py", import.meta.url), "utf8");
  const pageBlock = pageSrc.match(/const EFFORTS = \{([\s\S]*?)\};/)[1];
  const pyBlock = pySrc.match(/EFFORTS = \{([\s\S]*?)\r?\n\}/)[1];
  const parse = (s) => Object.fromEntries([...s.matchAll(/"?(\w+)"?:\s*[\[(]([^\])]*)[\])]/g)].map((m) => [m[1], [...m[2].matchAll(/"(\w+)"/g)].map((x) => x[1])]));
  const page = parse(pageBlock);
  const py = parse(pyBlock);
  assert.ok(Object.keys(py).length === 7, JSON.stringify(py));
  assert.deepEqual(page, py);
  console.log("ok: effort lists match server");
}

// 直接用頁面的橋接，只替換詞庫、設定與外部操作，不載入整頁或真資料。
function bridgeFixture({ groups = [], saveGroup, loadGroups, cards = {}, pool = [], banned = [] } = {}) {
  const app = readFileSync(new URL(front + "app.js", import.meta.url), "utf8");
  const bridge = app.slice(app.indexOf("function assistantCtx()"), app.indexOf("\nfunction drawBatch(gen"));
  const parser = readFileSync(new URL(front + "paste-prompt.js", import.meta.url), "utf8")
    .replace(/^import .*;\r?$/gm, "").replace(/^export /gm, "");
  const byTag = new Map(Object.entries(cards).map(([tag, c]) => [tag, { tag, ...c }]));
  const picks = (settings, section) => settings.groups?.[section] || { ids: [], mode: "whole" };
  return new Function("deps", `
    const { byTag, skeletonLit, poseHeatCellsLit, stepPickerSkeleton, sanitizeOffGroups, picks: pickOf, saveGroup, loadGroups, cachedGroups, HARD_BANNED, snapWeight, ENGLISH_ALIASES } = deps;
    const lib = { byTag, cards: [...byTag.values()] }, english = false;
    const data = { characterBan: deps.banned, tags: lib.cards }, lex = { byTag };
    const pool = new Set(deps.pool), bans = new Set(), weights = new Map();
    const skelPicker = null, infinite = false, lastBatch = null;
    const GROUP_SECTIONS = ["feature", "clothing", "pose", "env"];
    let settings = { n: 1, counts: { feature: 1, clothing: 1 }, offGroups: sanitizeOffGroups(["feature:hair_len", "feature:eyes", "feature:hair_color"]), groups: {} };
    let workVersion = 1;
    const setSettings = patch => { settings = { ...settings, ...patch }; workVersion++; };
    const renderGoBar = () => {}, syncGoCount = () => {}, renderRules = () => {};
    const isCustomTag = tag => tag.startsWith("custom:");
    const ratingBlocked = () => false, ratingHides = card => card.hidden, customOf = () => null;
    const zh = tag => byTag.get(tag)?.zh || tag;
    ${parser}
    ${bridge}
    return { ctx: assistantCtx(), change: setSettings, current: () => settings };
  `)({ byTag, skeletonLit, poseHeatCellsLit, stepPickerSkeleton, sanitizeOffGroups, picks, saveGroup, loadGroups, cachedGroups: () => groups, pool, banned, HARD_BANNED, snapWeight: clampTagWeight, ENGLISH_ALIASES });
}

for (const [name, args, method] of [
  ["save_card_group", { name: "海邊", section: "env", tags: ["outdoors"] }, "saveGroup"],
  ["draw_cards", { n: 1 }, "draw"],
]) {
  test(`第 2 項：${name} 等待時，下一步保留使用者改的張數`, async () => {
    const ctx = world({ cards: beachCards });
    const original = ctx[method];
    ctx[method] = async (...params) => {
      await Promise.resolve();
      ctx.setN(5);
      return original(...params);
    };
    const runner = createToolRunner(ctx);
    assert.equal((await runner.run({ name, args }, { turn: turn(1) })).ok, true);
    const next = await runner.run({ name: "set_draw_count", args: { n: 4 } }, { turn: turn(1) });
    assert.equal(next.forModel.code, "stale", name);
    assert.equal(ctx._settings().n, 5);
  });
}

test("第 2 項：真正的寫入只認領橋接回報的版本", async () => {
  const { ctx, change, current } = bridgeFixture();
  const setN = ctx.setN;
  ctx.setN = async (n) => {
    const write = setN(n);
    await Promise.resolve();
    change({ n: 3 });
    return write;
  };
  const runner = createToolRunner(ctx);
  assert.equal((await runner.run({ name: "set_draw_count", args: { n: 2 } }, { turn: turn(1) })).ok, true);
  const next = await runner.run({ name: "set_draw_count", args: { n: 4 } }, { turn: turn(1) });
  assert.equal(next.forModel.code, "stale");
  assert.equal(current().n, 3);
});

test("第 5 項：補牌復原恢復原選格，且會尊重後來換過的選格", async () => {
  const { ctx, change, current } = bridgeFixture();
  const runner = createToolRunner(ctx);
  const firstLit = skeletonLit(current(), "feature");
  assert.deepEqual(firstLit, ["feature:hair_style"]);
  const setCounts = (feature) => runner.run({ name: "set_section_counts", args: { feature } }, { turn: turn(ctx.version()) });
  const up = await setCounts(6);
  change({ offGroups: [...current().offGroups, "clothing:top"] });
  const back = await up.undo();
  assert.equal(back.ok, true);
  assert.equal(current().counts.feature, 1);
  assert.deepEqual(skeletonLit(current(), "feature"), firstLit);
  assert.ok(current().offGroups.includes("clothing:top"));
  const next = await setCounts(2);
  change({ offGroups: ["feature:hair_len"] });
  assert.equal((await next.undo()).ok, false);
  assert.equal(current().counts.feature, 2);
});

if (front === "../web6/") test("助手調低隨機補牌張數，保留面板點亮的候選格", async () => {
  const { ctx, change, current } = bridgeFixture();
  const lit = ["pose:body", "pose:face", "pose:camera", "pose:gaze"];
  const offGroups = [...current().offGroups, ...skeletonLit({}, "pose").filter((key) => !lit.includes(key))];
  change({ counts: { ...current().counts, pose: 2 }, skelRandom: ["pose"], offGroups });
  assert.deepEqual(skeletonLit(current(), "pose"), lit);
  const panel = stepSkeleton(current(), "pose", 1);
  const runner = createToolRunner(ctx);
  const result = await runner.run({ name: "set_section_counts", args: { pose: 1 } }, { turn: turn(ctx.version()) });
  assert.equal(result.ok, true, result.summary);
  assert.deepEqual(skeletonLit(current(), "pose"), lit);
  assert.deepEqual(current().offGroups, panel.offGroups);
  assert.equal(current().counts.pose, 1);
  assert.equal((await result.undo()).ok, true);
  assert.equal(current().counts.pose, 2);
  assert.deepEqual(skeletonLit(current(), "pose"), lit);
});

test("第 8 項：確認可取消、保留、套用、失效或失敗", async () => {
  for (const expected of ["cancel", "kept", "applied", "stale", "failed"]) {
    const ctx = world({ cards: beachCards, pool: [{ tag: "dress" }] });
    const runner = createToolRunner(ctx);
    const ask = () => runner.run({ name: "change_pool", args: { add: ["swimsuit"] } }, { turn: turn(1) });
    const { confirm: { token } } = await ask();
    if (expected === "cancel") {
      const second = await ask();
      runner.cancelPlans();
      const gone = await runner.confirm(token);
      assert.equal(gone.status, "stale");
      assert.equal(gone.summary, "這項確認已經失效");
      assert.equal((await runner.confirm(second.confirm.token)).status, "stale");
    } else {
      if (expected === "stale") ctx.bump();
      if (expected === "failed") ctx.pin = () => { throw new Error("測試用錯誤"); };
      const result = await runner.confirm(token, expected === "kept" ? "keep" : "apply");
      assert.equal(result.status, expected);
      assert.equal(await runner.confirm(token), result);
    }
    assert.equal(ctx._pool()[0].tag, expected === "applied" ? "swimsuit" : "dress");
  }
  const ctx = world({ cards: beachCards, pool: [{ tag: "dress" }] });
  const preview = ctx.previewPins;
  let finish;
  let begin;
  const waiting = new Promise((resolve) => { begin = resolve; });
  ctx.previewPins = async (...args) => {
    begin();
    await new Promise((resolve) => { finish = resolve; });
    return preview(...args);
  };
  const runner = createToolRunner(ctx);
  const upcoming = runner.run({ name: "change_pool", args: { add: ["swimsuit"] } }, { turn: turn(1) });
  await waiting;
  runner.cancelPlans();
  finish();
  assert.equal((await upcoming).summary, "這項確認已經失效");
  assert.equal(ctx._pool()[0].tag, "dress");
});

test("第 9 項：試算、查牌和改牌共用詞庫解析，試算分四類", async () => {
  const { ctx } = bridgeFixture({
    cards: {
      "red hair": { zh: "紅髮" },
      smile: { zh: "微笑" },
      secret: { zh: "受分級限制", hidden: true },
      cap: { zh: "帽子" },
      hat: { zh: "帽子" },
    },
    pool: ["smile"],
  });
  ctx.previewPins = (tags) => ({ added: tags, total: 2, final: true });
  const runner = createToolRunner(ctx);
  const check = await runner.run({ name: "suggest_check", args: { tags: ["RED__Hair", "紅髮", "微笑", "帽子", "none", "secret", "loli"] } });
  assert.deepEqual(check.forModel.usable, ["red hair"]);
  assert.deepEqual(check.forModel.inPool, ["smile"]);
  assert.deepEqual(check.forModel.missing, ["帽子", "none"]);
  assert.deepEqual(check.forModel.blocked, [{ tag: "secret", reason: "rating" }, { tag: "loli", reason: "minor" }]);
  assert.match(check.summary, /1.*1.*2.*2/);
  const info = await runner.run({ name: "card_info", args: { tag: "Red_Hair" } });
  assert.equal(info.forModel.tag, "red hair");
  assert.equal(info.forModel.found, true);
  const overlap = await runner.run({ name: "change_pool", args: { add: ["red_hair"], remove: ["紅髮"] } });
  assert.equal(overlap.forModel.code, "bad_args");
  const parsed = ctx.parse("(紅髮:1.4), Red__Hair, 帽子");
  assert.deepEqual(parsed.cards.map((c) => ({ tag: c.tag, w: c.w })), [{ tag: "red hair", w: 1.4 }]);
  assert.deepEqual(parsed.unknown, ["帽子"]);
});

test("第 10 項：建組回傳實際新 ID，只有明確的空陣列能清勾選", async () => {
  const group = { id: "Group_ID", name: "海邊", section: "env", tags: ["outdoors"] };
  const { ctx, change, current } = bridgeFixture({
    cards: { outdoors: { zh: "戶外", item: { section: "env" } } },
    saveGroup: async () => group,
    loadGroups: async () => [group],
  });
  const runner = createToolRunner(ctx);
  const saved = await runner.run({ name: "save_card_group", args: { name: group.name, section: "env", tags: ["outdoors"] } });
  assert.deepEqual(saved.forModel.group, group);
  change({ groups: { env: { ids: [group.id], mode: "whole" } } });
  for (const ids of [undefined, null, [" "]]) {
    const invalid = await runner.run({ name: "set_group_picks", args: { section: "env", mode: "mix", ...(ids !== undefined ? { ids } : {}) } });
    assert.equal(invalid.forModel.code, "bad_args");
    assert.deepEqual(invalid.forModel.current, { ids: [group.id], mode: "whole" });
    assert.match(invalid.forModel.message, /完整.*ID/);
    assert.deepEqual(current().groups.env.ids, [group.id]);
  }
  const cleared = await runner.run({ name: "set_group_picks", args: { section: "env", ids: [] } });
  assert.equal(cleared.ok, true);
  assert.equal(current().groups.env, undefined);
});

test("第 11 項：群組能區分未讀與失敗，重讀後回傳精簡清單及單組明細", async () => {
  const groups = Array.from({ length: 200 }, (_, i) => ({
    id: `Group_${i}`, name: `海邊 ${i}`, section: "env",
    tags: Array.from({ length: 120 }, (_, j) => `a very long danbooru setting name ${i} ${j}`),
  }));
  let reads = 0;
  const { ctx, current } = bridgeFixture({ groups: null, loadGroups: async ({ strict } = {}) => {
    assert.equal(strict, true);
    reads++;
    if (reads === 1) return null;
    if (reads === 2) throw new Error("503");
    return groups;
  } });
  const runner = createToolRunner(ctx);
  const list = (args = {}) => runner.run({ name: "list_groups", args });
  assert.equal((await list()).forModel.code, "groups_not_loaded");
  assert.equal((await list()).forModel.code, "groups_read_failed");
  const picked = await runner.run({ name: "set_group_picks", args: { section: "env", ids: ["Group_0"], mode: "mix" } });
  assert.equal(picked.ok, true);
  assert.deepEqual(current().groups.env.ids, ["Group_0"]);
  const view = (await list()).forModel.groups;
  assert.equal(view.length, 200);
  assert.deepEqual(view[0], { id: "Group_0", name: "海邊 0", section: "env", count: 120, picked: true, mode: "mix" });
  assert.ok(Buffer.byteLength(JSON.stringify(view)) < 400 * 1024);
  assert.deepEqual((await list({ id: "Group_0" })).forModel.groups[0].tags, groups[0].tags);
  const empty = await createToolRunner(bridgeFixture().ctx).run({ name: "list_groups" });
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.forModel.groups, []);
});

test("第 17 項：只改份量會列出前後值，超過六個未知字仍完整回傳", async () => {
  const ctx = world({ cards: beachCards, pool: [{ tag: "smile", weight: 1 }] });
  const unknown = Array.from({ length: 50 }, (_, i) => `unknown${i}`);
  const raw = "(smile:1.4)";
  ctx.parse = () => ({ cards: [{ tag: "smile", raw, w: 1.4 }], unknown });
  const result = await createToolRunner(ctx).run({ name: "paste_prompt", args: { prompt: [raw, ...unknown].join(", ") } });
  assert.match(result.summary, /微笑.*份量 1 → 1.4/);
  assert.deepEqual(result.forModel.pasted.unknown.map((item) => item.word), unknown);
  assert.deepEqual(result.forModel.pasted.unknown.map((item) => item.searched), unknown.map((_, i) => i < 6));
  assert.equal(result.sorts.filter((item) => item.state === "look").length, 6);
  assert.ok(result.lines.some((line) => line.includes("另 44 個尚未查找")));
});
