// 角色群組（2026-12-03，docs/superpowers/specs/2026-12-03-character-groups-design.md）。
// 引擎：沒勾角色群組時同一顆種子一字不差；混著抽只出群組裡的角色；整組一起同一張圖的角色都來自同一組、
// 照種子挑組、跳過抽不到的組；跟「只抽同系列」取交集；湊不齊不跨出群組；釘的照留；出處記成 group。
// 解析：web6/card-groups.js 的 characterGroupsOf、pickOf（偏好角色、舊的 characterFavOnly）。
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { indexLexicon, defaultSettings, sanitizeSettings, drawOne, mulberry32, sanitizeCharacterGroups, sanitizeGroupPick } from "../web/engine.js";

// 開源版把 web6/ 合進 web/：兩邊都跑得動。
const groupsJs = existsSync(resolve(import.meta.dirname, "../web6/card-groups.js")) ? "../web6/card-groups.js" : "../web/card-groups.js";
const { characterGroupsOf, pickOf, FAV_GROUP_ID } = await import(new URL(groupsJs, import.meta.url));

const data = JSON.parse(readFileSync(resolve(import.meta.dirname, "../web/lexicon.json"), "utf8"));
const lex = indexLexicon(data);
let failed = 0;
const ok = (name, cond, got) => {
  console.log((cond ? "ok   " : "FAIL ") + name + (cond || got === undefined ? "" : `  got=${JSON.stringify(got)}`));
  if (!cond) failed++;
};
const chars = data.tags.filter((t) => t.group === "character" && t.rating !== "explicit");
const bySeries = new Map();
for (const c of chars) {
  if (!c.series) continue;
  if (!bySeries.has(c.series)) bySeries.set(c.series, []);
  bySeries.get(c.series).push(c);
}
// 兩部女角夠多的作品當兩組
const [seriesA, seriesB] = [...bySeries.entries()].filter(([, l]) => l.filter((c) => c.gate === "female").length >= 4).slice(0, 2);
assert.ok(seriesA && seriesB, "詞庫要有兩部女角夠多的作品");
const groupA = seriesA[1].filter((c) => c.gate === "female").slice(0, 4).map((c) => c.tag);
const groupB = seriesB[1].filter((c) => c.gate === "female").slice(0, 4).map((c) => c.tag);
const isChar = (t) => lex.byTag.get(t)?.group === "character";

const base = (patch = {}) => sanitizeSettings({ ...defaultSettings(data), drawCharacter: true, girl: true, boy: false, ...patch }, data);
const draw = (settings, seed, pins = []) => drawOne(lex, settings, new Set(pins), new Set(), mulberry32(seed), seed, { trace: true });
const tagsOf = (out) => out.positive.split(",").map((t) => t.trim());
const SEEDS = Array.from({ length: 120 }, (_, i) => 4242 + i * 13);
// 「2girls」：每張至少兩個女生，看得出整組一起有沒有拆組
const two = (patch = {}) => base({ cast: "2girls", castMode: "fixed", ...patch });

// 1. 沒勾角色群組：同一顆種子一字不差（characterGroups 缺、空的、壞的都一樣）
{
  const s = base();
  let same = 0;
  for (const seed of SEEDS.slice(0, 60)) {
    const a = draw(s, seed).positive;
    const b = draw(base({ characterGroups: { mode: "mix", pools: [] } }), seed).positive;
    const c = draw(base({ characterGroups: { mode: "whole", pools: [[], ["not a tag"].slice(1)] } }), seed).positive;
    if (a === b && a === c) same++;
  }
  ok(`沒勾角色群組時同一顆種子一字不差（${same}/60）`, same === 60);
}

// 2. 混著抽：抽到的角色都在兩組的聯集裡，而且兩組都抽得到
{
  const s = base({ characterGroups: { mode: "mix", pools: [groupA, groupB], names: ["A", "B"] } });
  const union = new Set([...groupA, ...groupB]);
  let outside = 0, fromA = 0, fromB = 0, any = 0;
  for (const seed of SEEDS) {
    const got = tagsOf(draw(s, seed)).filter(isChar);
    if (got.length) any++;
    outside += got.filter((t) => !union.has(t)).length;
    if (got.some((t) => groupA.includes(t))) fromA++;
    if (got.some((t) => groupB.includes(t))) fromB++;
  }
  ok("混著抽：抽到的角色都在勾的群組裡", outside === 0 && any > 0, { outside, any });
  ok("混著抽：兩組都抽得到", fromA > 0 && fromB > 0, { fromA, fromB });
}

// 3. 整組一起：同一張圖的角色都來自同一組；照種子挑（同種子同組）；兩組都輪得到
{
  const s = two({ characterGroups: { mode: "whole", pools: [groupA, groupB], names: ["A", "B"] } });
  let split = 0, multi = 0, gotA = 0, gotB = 0, stable = 0;
  for (const seed of SEEDS) {
    const out = draw(s, seed);
    const got = tagsOf(out).filter(isChar);
    if (got.length >= 2) multi++;
    const inA = got.filter((t) => groupA.includes(t)).length;
    const inB = got.filter((t) => groupB.includes(t)).length;
    if (inA && inB) split++;
    if (inA) gotA++;
    if (inB) gotB++;
    if (draw(s, seed).positive === out.positive) stable++;
  }
  ok("整組一起：同一張圖不會把兩組拆開來混", split === 0 && multi > 0, { split, multi });
  ok("整組一起：兩組都輪得到", gotA > 0 && gotB > 0, { gotA, gotB });
  ok("整組一起：同一顆種子挑同一組、結果一樣", stable === SEEDS.length);
}

// 4. 出處：從角色群組抽的記成 group，結果帶挑中的組名
{
  const s = two({ characterGroups: { mode: "whole", pools: [groupA, groupB], names: ["甲組", "乙組"] } });
  let src = 0, named = 0, n = 0;
  for (const seed of SEEDS.slice(0, 40)) {
    const out = draw(s, seed);
    const kept = new Map(out.trace.kept.map((k) => [k.tag, k.source]));
    const got = tagsOf(out).filter(isChar);
    if (!got.length) continue;
    n++;
    if (got.every((t) => kept.get(t) === "group")) src++;
    if (Array.isArray(out.characterGroup) && out.characterGroup.length === 1 && ["甲組", "乙組"].includes(out.characterGroup[0])) named++;
  }
  ok("出處：角色記成「群組」", n > 0 && src === n, { src, n });
  ok("出處：結果帶挑中的那一組名字", named === n, { named, n });
  const plain = draw(base(), SEEDS[0]);
  ok("沒用角色群組：結果沒有 characterGroup", !("characterGroup" in plain));
}

// 5. 整組一起：抽不到的組（只有男角、但人物只開女）先跳過
{
  const males = chars.filter((c) => c.gate === "male").slice(0, 4).map((c) => c.tag);
  const s = base({ characterGroups: { mode: "whole", pools: [males, groupA], names: ["男", "A"] } });
  let hitA = 0, n = 0;
  for (const seed of SEEDS.slice(0, 60)) {
    const got = tagsOf(draw(s, seed)).filter(isChar);
    if (!got.length) continue;
    n++;
    if (got.every((t) => groupA.includes(t))) hitA++;
  }
  ok("整組一起：一個都抽不到的組先跳過（只開女生時不挑全男的組）", n > 0 && hitA === n, { hitA, n });
}

// 6. 跟「只抽同系列」取交集：群組跨兩部作品，同一張只出其中一部
{
  const s = two({ characterSameSeries: true, characterGroups: { mode: "mix", pools: [[...groupA, ...groupB]], names: ["跨作品"] } });
  let mixed = 0, n = 0;
  for (const seed of SEEDS) {
    const got = tagsOf(draw(s, seed)).filter(isChar);
    if (got.length < 2) continue;
    n++;
    const series = new Set(got.map((t) => lex.byTag.get(t).series));
    if (series.size > 1) mixed++;
  }
  ok("只抽同系列＋群組：同一張只出一部作品的角色（取交集）", n > 0 && mixed === 0, { mixed, n });
}

// 7. 湊不齊不跨出群組：群組只有一個女角、要兩個女生 → 最多一個角色
{
  const s = two({ characterGroups: { mode: "mix", pools: [[groupA[0]]], names: ["一人"] } });
  let over = 0;
  for (const seed of SEEDS.slice(0, 40)) {
    const got = tagsOf(draw(s, seed)).filter(isChar);
    if (got.some((t) => t !== groupA[0])) over++;
  }
  ok("群組湊不齊：不跨出群組補別的角色", over === 0, over);
}

// 8. 釘的角色照留，不受群組限制
{
  const pinned = groupB[0];
  const s = base({ characterGroups: { mode: "mix", pools: [groupA], names: ["A"] } });
  let kept = 0;
  for (const seed of SEEDS.slice(0, 30)) if (tagsOf(draw(s, seed, [pinned])).includes(pinned)) kept++;
  ok("釘的角色不在群組裡也照留", kept === 30, kept);
}

// 9. 舊的「只抽偏好角色」（沒有 characterGroups）照舊（MCP、Discord、舊頁面）
{
  const s = base({ characterFavOnly: true, characterFavorites: groupA });
  let outside = 0, any = 0;
  for (const seed of SEEDS.slice(0, 60)) {
    const got = tagsOf(draw(s, seed)).filter(isChar);
    if (got.length) any++;
    outside += got.filter((t) => !groupA.includes(t)).length;
  }
  ok("舊的只抽偏好角色照舊", any > 0 && outside === 0, { any, outside });
}

// 9b. 只勾一組、混著抽＝舊的只抽偏好角色（同一份名單）：抽出來一字不差。
// 2026-12-03 專案主回報「有時候抽到一堆」：抽角色時把出處整個換成 group、沒換回來，後面的補牌全繞過
// 「每段抽幾個 0」「群組格」的關卡。這裡比對整串提示詞，角色之後的補牌只要多一張就抓得到。
{
  let same = 0, withChar = 0, leaked = 0;
  for (const patch of [{}, { counts: { feature: 0, clothing: 0, pose: 0, env: 0 } }, { counts: { feature: 2, clothing: 3, pose: 1, env: 1 } }]) {
    for (const seed of SEEDS.slice(0, 40)) {
      const legacy = draw(base({ ...patch, characterFavOnly: true, characterFavorites: groupA }), seed);
      const grouped = draw(base({ ...patch, characterGroups: { mode: "mix", pools: [groupA], names: ["A"] } }), seed);
      if (legacy.positive === grouped.positive) same++;
      if (tagsOf(grouped).some(isChar)) withChar++;
      // 角色以外的牌不會標成「群組」（沒勾長相、服裝…群組）
      leaked += grouped.trace.kept.filter((k) => k.source === "group" && !isChar(k.tag)).length;
    }
  }
  ok(`只勾一組角色群組＝舊的只抽偏好角色（${same}/120，其中 ${withChar} 張有角色）`, same === 120 && withChar > 0, { same, withChar });
  ok("角色以外的牌不會被標成「群組」", leaked === 0, leaked);
}

// 10. 設定整理：characterGroups、groups.character 留得下來
{
  const g = sanitizeCharacterGroups({ mode: "mix", pools: [["a", "a", 3], [], "x", ["b"]], names: ["甲", "空", "壞", "乙"] });
  ok("sanitizeCharacterGroups：去重、拿掉空的組、名字對齊", JSON.stringify(g) === JSON.stringify({ mode: "mix", pools: [["a"], ["b"]], names: ["甲", "乙"] }), g);
  ok("sanitizeCharacterGroups：沒有組回 undefined", sanitizeCharacterGroups({ pools: [[]] }) === undefined);
  const pick = sanitizeGroupPick({ character: { ids: [FAV_GROUP_ID, "g-1234"], mode: "mix" } });
  ok("sanitizeGroupPick：角色的勾選（含偏好角色）留得下來", pick?.character?.ids?.join() === `${FAV_GROUP_ID},g-1234` && pick.character.mode === "mix", pick);
  const s = base({ characterGroups: { mode: "whole", pools: [groupA] } });
  ok("sanitizeSettings：characterGroups 留得下來", s.characterGroups?.pools?.[0]?.length === groupA.length);
}

// 11. 解析（web6/card-groups.js）：偏好角色展開、刪掉的濾掉、舊設定轉換
{
  const groups = [
    { id: "g-a", section: "character", name: "A", tags: groupA },
    { id: "g-b", section: "character", name: "B", tags: groupB },
    { id: "g-f", section: "feature", name: "長相", tags: ["blonde hair"] },
    { id: "g-empty", section: "character", name: "空", tags: [] },
  ];
  const fav = [groupB[1], groupB[2]];
  const r = characterGroupsOf({ groups: { character: { ids: [FAV_GROUP_ID, "g-a", "gone", "g-f", "g-empty"], mode: "whole" } } }, groups, fav);
  ok("解析：偏好角色展開成愛心名單、刪掉／別段／空的組略過", JSON.stringify(r) === JSON.stringify({ mode: "whole", pools: [fav, groupA], names: ["偏好角色", "A"], ids: [FAV_GROUP_ID, "g-a"] }), r);
  ok("解析：沒勾回 null", characterGroupsOf({}, groups, fav) === null);
  ok("解析：群組清單還沒讀到也算得出偏好角色", JSON.stringify(characterGroupsOf({ groups: { character: { ids: [FAV_GROUP_ID, "g-a"] } } }, null, fav)?.pools) === JSON.stringify([fav]));
  const legacy = pickOf({ characterFavOnly: true }, "character");
  ok("舊設定：只抽偏好角色＝只勾偏好角色、混著抽", JSON.stringify(legacy) === JSON.stringify({ ids: [FAV_GROUP_ID], mode: "mix" }), legacy);
  ok("舊設定：勾了別的組就照勾的（不再看 characterFavOnly）", pickOf({ characterFavOnly: true, groups: { character: { ids: ["g-a"] } } }, "character").ids.join() === "g-a");
  ok("偏好角色名單是空的：等於沒勾", characterGroupsOf({ characterFavOnly: true }, groups, []) === null);
}

console.log(failed ? `${failed} failed` : "all ok");
process.exit(failed ? 1 : 0);
