/**
 * 第一次來（還沒存過設定）時的設定（2026-11-30 專案主）：全年齡、人物不限、每段抽幾個都是 0
 * （只抽合成池裡放的牌，引擎不自己補長相、服裝、姿勢、場景）。墨池、疊印台、卡冊、手機都從這份開始，
 * 經過 sanitizeSettings 補齊其餘欄位。沒有任何相依，node 測試也能直接 import。
 */
export const FIRST_RUN_SETTINGS = Object.freeze({
  rating: "general",
  girl: true,
  boy: true,
  counts: Object.freeze({ feature: 0, clothing: 0, pose: 0, env: 0 }),
});
