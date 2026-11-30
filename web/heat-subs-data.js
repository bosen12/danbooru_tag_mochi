/**
 * 尺度格的小分類：不碰畫面的部分（墨池、疊印台的 heat-subs.js 用；node 測試直接測這裡）。
 */
import { ratingBlocked, ratingOf } from "./rules/rating.js";
import { HEAT_CELLS, heatSubOptions } from "./engine.js";

/** 每格能勾的小分類、各幾張牌、各有哪些牌（判斷抽不抽得到）。照詞庫算一次就記著。 */
const optionsCache = new WeakMap();
export function heatSubOptionsOf(data) {
  if (!data) return { list: {}, counts: {}, items: {} };
  let out = optionsCache.get(data);
  if (out) return out;
  const counts = {};
  const items = {};
  for (const t of data.tags || []) {
    if (t.section !== "pose" || !t.sub || !HEAT_CELLS.includes(t.group)) continue;
    ((counts[t.group] ||= {})[t.sub] = (counts[t.group][t.sub] || 0) + 1);
    ((items[t.group] ||= {})[t.sub] ||= []).push(t);
  }
  out = { list: heatSubOptions(data), counts, items };
  optionsCache.set(data, out);
  return out;
}

/** 這張牌在這份設定下一定抽不到的原因（分級、人物、時代）；抽得到回 null。跟群組面板同一套判斷。 */
export function heatCardBlocked(it, s) {
  if (ratingBlocked(it, ratingOf(s))) return "分級";
  const needs = it.needs || [];
  if ((it.gate === "female" || needs.includes("female")) && s.girl === false) return "人物";
  if ((it.gate === "male" || needs.includes("male")) && !s.boy) return "人物";
  const eras = Array.isArray(it.era) ? it.era : [];
  if (!s.eraMix && s.eras?.length && eras.length && !eras.includes("any") && !s.eras.some((e) => eras.includes(e))) return "時代";
  return null;
}

const DEFAULT_SUBS_KEY = JSON.stringify({ tease: ["pose_situ"] });
/** 小分類或張數有調過（跟預設不一樣）。 */
export function heatSubsTuned(s) {
  const subs = {};
  for (const c of HEAT_CELLS) {
    const v = s?.poseHeatSubs?.[c];
    if (Array.isArray(v)) subs[c] = [...v].sort();
  }
  if (!s?.poseHeatSubs) subs.tease = ["pose_situ"];
  return JSON.stringify(subs) !== DEFAULT_SUBS_KEY || Object.keys(s?.poseHeatCount || {}).length > 0;
}
