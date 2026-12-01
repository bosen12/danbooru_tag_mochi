/** Cast / gender / person-count rules. No UI copy. */
import { REASONS } from "../trace.js";

// 2026-11-30 專案主：5boys 跟 5girls 一樣是精確人數。1other…6+others 是看不出性別的人數，
// 以前沒進表，釘了會被當成沒有人、再補一個男生和 solo。
export const FEMALE_COUNT = new Set(["1girl", "2girls", "3girls", "4girls", "5girls", "6+girls", "multiple girls"]);
export const MALE_COUNT = new Set(["1boy", "2boys", "3boys", "4boys", "5boys", "6+boys", "multiple boys"]);
export const OTHER_COUNT = new Set(["1other", "2others", "3others", "4others", "6+others", "multiple others"]);
// 精確人數牌（概括的 multiple girls／boys／others 不算）：釘了就鎖住卡司。chooseCast 的鎖名單和五人升級共用這一份，
// 以前升級另抄一份、漏了 5boys 和 1other…6+others，釘 1other 會被升級成 3girls＋2boys＋1other（2026-12-02 GPT Sol 引擎審查 B）。
export const EXACT_COUNT = [
  "1girl", "2girls", "3girls", "4girls", "5girls", "6+girls",
  "1boy", "2boys", "3boys", "4boys", "5boys", "6+boys",
  "1other", "2others", "3others", "4others", "6+others",
];
export const COUNT_NUM = {
  "1girl": 1,
  "2girls": 2,
  "3girls": 3,
  "4girls": 4,
  "5girls": 5,
  "6+girls": 6,
  "multiple girls": 2,
  "1boy": 1,
  "2boys": 2,
  "3boys": 3,
  "4boys": 4,
  "5boys": 5,
  "6+boys": 6,
  "multiple boys": 2,
  "1other": 1,
  "2others": 2,
  "3others": 3,
  "4others": 4,
  "6+others": 6,
  "multiple others": 2,
};

export function hasFemale(cast) {
  return cast.some((t) => FEMALE_COUNT.has(t));
}
export function hasMale(cast) {
  return cast.some((t) => MALE_COUNT.has(t));
}

// 2026-11-30 專案主：2girls 跟 multiple girls 是同一批人，加在一起會變成四個人、抽出四個角色。
// 有精確人數就用精確人數；概括標籤只在沒有精確人數時當至少兩人。牌本身不在這裡拿掉。
function headcount(cast, keys, summary) {
  let exact = 0;
  let sawExact = false;
  let loose = 0;
  for (const t of cast) {
    if (!keys.has(t)) continue;
    const n = COUNT_NUM[t];
    if (!n) continue;
    if (t === summary) loose += n;
    else {
      exact += n;
      sawExact = true;
    }
  }
  return sawExact ? exact : loose;
}

export function personCount(cast) {
  return headcount(cast, FEMALE_COUNT, "multiple girls")
    + headcount(cast, MALE_COUNT, "multiple boys")
    + headcount(cast, OTHER_COUNT, "multiple others");
}

export function genderCount(cast, female) {
  return headcount(cast, female ? FEMALE_COUNT : MALE_COUNT, female ? "multiple girls" : "multiple boys");
}

export function gateOk(item, female, male) {
  if (item.gate === "female") return female;
  if (item.gate === "male") return male;
  return true;
}

export function castOk(item, female, male, people, girls = 0, boys = 0) {
  const needs = item.needs || [];
  if (needs.includes("pair") && people < 2) return false;
  if (needs.includes("group") && people < 3) return false;
  if (needs.includes("crowd") && people < 4) return false;
  if (needs.includes("five") && people < 5) return false;
  if (needs.includes("male") && !male) return false;
  if (needs.includes("female") && !female) return false;
  if (needs.includes("2male") && boys < 2) return false;
  if (needs.includes("2female") && girls < 2) return false;
  // 磨鏡的 needs 寫了 yuri。百合這個字本身的 needs 只有 pair、female，
  // 以前 1girl+1boy 也算過關。兩個都是不要男生。
  if ((needs.includes("yuri") || item.tag === "yuri") && male) return false;
  // 男同性戀題材對照百合：有女生就不成立。兄弟不是這一條。
  if ((needs.includes("yaoi") || item.tag === "yaoi") && female) return false;
  return true;
}


export function evaluateCast(item, female, male, people, girls = 0, boys = 0) {
  if (!item) return { ok: false, reason: REASONS.cast_mismatch };
  if (!gateOk(item, female, male) || !castOk(item, female, male, people, girls, boys)) {
    return { ok: false, reason: REASONS.cast_mismatch };
  }
  return { ok: true };
}
