/** Shared same-seed draw hook. No DOM. web4 must not invent its own state machine.
 * Caller supplies the Intent snapshot (settings + pin/ban sets) and a fixed seed.
 * Uses the same drawOne shell + mulberry32 as boot batch path.
 */
import { drawOne, mulberry32, heatCellsLit, heatCellBlocked } from "./engine.js";

/**
 * 2026-11-30 專案主：尺度框拿掉了，尺度由姿勢的尺度格決定（engine.js HEAT_CELLS、heatCellsLit）。
 * effectiveHeats 留著給還沒改完的呼叫端：回傳亮著、沒被分級擋的尺度格。withEffectiveHeats 不再改設定。
 */
export function effectiveHeats(settings) {
  if (!settings) return [];
  return heatCellsLit(settings).filter((c) => !heatCellBlocked(settings, c));
}

/** 以前把尺度框換成「實際的尺度」；現在引擎自己從尺度格定方向，原樣回傳。 */
export function withEffectiveHeats(settings) {
  return settings;
}

/**
 * @param {object} lex
 * @param {object} settings — live or frozen settings object
 * @param {Set<string>} pinned
 * @param {Set<string>} banned
 * @param {number} seedNum
 * @param {object} [opts] — drawOne opts (onStage, signal, trace, presetOwned, …)
 */
export function drawWithSeed(lex, settings, pinned, banned, seedNum, opts = {}) {
  const seed = Number(seedNum) >>> 0;
  const rng = mulberry32(seed);
  return drawOne(
    lex,
    settings,
    pinned instanceof Set ? pinned : new Set(pinned || []),
    banned instanceof Set ? banned : new Set(banned || []),
    rng,
    seed,
    opts
  );
}
