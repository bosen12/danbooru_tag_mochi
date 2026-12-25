/**
 * 姿勢群組面板裡的「尺度格的小分類」（2026-11-30 專案主：群組面板可以選抽哪些小分類，可複選，從勾的裡面隨機；
 * 一格可以抽不只一張，範圍隨機）。
 *
 * 四列（活動、誘惑、走光、性愛），每列：
 *   - 一排小分類膠囊，可以勾好幾個；一個都不勾＝整組。誘惑預設只勾「曖昧情境」。勾了的群組的牌優先。
 *   - 「每張 自動｜最少～最多 張」（活動沒有：活動牌幾乎都互斥，一張圖只會有一個）。自動＝原本的抽法
 *     （選格模式一張、姿勢 5 個以上不限）；設了就照範圍：少了另外補（不佔「姿勢每段抽幾個」），多了引擎不再加。
 * 有一格設到 2 張以上才出現「多張時：不同小分類優先｜整池隨機」（跟群組的「整組一起｜混著抽」同一套樣子）。
 * 引擎那邊是 settings.poseHeatSubs／poseHeatCount／poseHeatSpread（engine.js heatSubsOf、heatCountOf…）。
 *
 * 勾了、但在現在的設定下（分級、人物、時代）一張都抽不到的小分類會標出來；整列都抽不到時列頭說一聲。
 * 「自動」的說明照現在姿勢補幾個寫結果（選格 1 張、自由補不限、0 不抽）。
 *
 * 勾了姿勢群組（2026-12-01 專案主：聯集，預設只勾群組的類）：群組有牌的格子，膠囊標「群組」的是群組有的小分類，
 * 數字寫群組裡幾張；其他的是詞庫的小分類。預設只勾群組的類，可以取消、也可以多勾詞庫的類一起抽（最後一個不能取消）。
 * 存在 settings.poseHeatGroupSubs（只記差異，engine.js heatGroupCellsOf）。群組沒放牌的格子照舊，列頭寫「群組沒放這格」。
 *
 * 用法：heatSubsBox({ settings, setSettings, options, group }) → { box, sync }
 *   options()：heatSubOptionsOf(data) —— { list, counts, items }（墨池、疊印台共用）
 *   group()：{ any: 勾了姿勢群組沒, cells: heatGroupCellsOf(...) | null }（疊印台沒有群組，不給）
 * heatSubsTuned(settings)：小分類或張數跟預設不一樣（群組膠囊上的小記號）。
 */
import { el } from "./ui.js";
import { reducedMotion, DUR, CURVE, css, swapIn } from "./motion.js";
import {
  HEAT_CELLS,
  HEAT_COUNT_CELLS,
  HEAT_COUNT_MAX,
  heatSubsOf,
  toggleHeatSub,
  heatCellsEffective,
  heatCellBlocked,
  heatCountOf,
  setHeatCount,
  clearHeatCount,
  heatCountMulti,
  skeletonCap,
  toggleHeatGroupSub,
  clearHeatGroupSubs,
} from "./engine.js";
import { heatSubOptionsOf, heatCardBlocked, heatSubsTuned } from "./heat-subs-data.js";

export { heatSubOptionsOf, heatCardBlocked, heatSubsTuned };

export const HEAT_CELL_ZH = { activity: "活動", tease: "誘惑", flash: "走光", sex: "性愛" };

/** 小分類的短名（列頭已經寫了是哪一格，膠囊上不再重複「性愛・」）。scripts/subgroups.py 的 SUB_ZH 去掉前綴。 */
export const HEAT_SUB_ZH = {
  act_daily: "日常",
  act_fun: "娛樂表演",
  act_sport: "運動",
  act_water: "玩水洗浴",
  pose_stance: "姿態",
  pose_hand: "手的位置",
  pose_sign: "比手勢",
  pose_two: "兩人互動",
  pose_act: "小動作",
  pose_hold: "手持物",
  pose_situ: "曖昧情境",
  flash_lift: "掀拉脫",
  flash_expose: "露出",
  flash_pose: "走光姿勢",
  sex_pos: "體位與情境",
  sex_oral: "口手足與磨擦",
  sex_touch: "自慰愛撫",
  sex_group: "多人",
  sex_cum: "射精",
  sex_after: "體液事後",
  sex_bdsm: "拘束支配",
  sex_inside: "內部視圖",
  sex_alien: "觸手異種",
  sex_insert: "插入擴張",
  sex_fetish: "特殊癖好",
};

const SPREAD = [
  ["spread", "不同小分類優先", "一張抽好幾張時，先挑還沒出現的小分類（口交＋射精），挑不到才同一種。"],
  ["pool", "整池隨機", "勾的小分類全部一起隨機抽：牌多的小分類比較常中，可能兩張同一種。"],
];

// 會位移的動畫都用 ease-out-cubic：收尾乾淨，不會最後幾 px 亞像素慢爬、播完跳一下。
const EASE_CLEAN = "cubic-bezier(0.33, 1, 0.68, 1)";

// 勾勾的位置一直佔著：沒勾是淡淡的小圓圈，勾了圓圈收掉、畫出勾勾 —— 字不會被推著走（長寬、內距不做過渡）。
const TICK = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><circle class="hs-ring" cx="6" cy="6" r="3.6"/><path class="hs-check" d="M2.5 6.4 5 8.8 9.6 3.6"/></svg>';

// 開著的面板（墨池的群組面板、疊印台的規則）：別的分頁改了設定時 syncHeatSubsBoxes() 叫它們重畫，
// 不然畫面還是舊數字，按一下 ＋ 就從看不到的新值往上加（2026-12-01 GPT Sol 審查）。
const liveBoxes = new Set();
/** 登記一塊開著的面板（slot-subs.js 也用）：補上 dispose，面板關掉時叫。 */
export function keepSynced(handle) {
  handle.dispose = () => liveBoxes.delete(handle);
  liveBoxes.add(handle);
  return handle;
}
export function syncHeatSubsBoxes() {
  for (const b of liveBoxes) {
    if (b.box.isConnected) b.sync();
    else liveBoxes.delete(b);
  }
}

export function heatSubsBox({ settings, setSettings, options, group }) {
  const rows = new Map();
  const motion = () => !reducedMotion();
  // 勾了的姿勢群組：這一格歸群組管就回那一格的資料（heatGroupCellsOf），不然 null。
  const groupState = () => (group ? group() : null);
  const groupCellOf = (cell) => groupState()?.cells?.[cell] || null;

  const stateOf = (cell) => {
    const s = settings();
    // 亮不亮照「這份設定實際會挑到」：選格模式亮著但沒選到、姿勢 0，都算沒亮（跟抽牌一樣）。
    return { subs: heatSubsOf(s, cell), lit: heatCellsEffective(s).includes(cell), blocked: heatCellBlocked(s, cell) };
  };

  /** 數字換掉：往上加從下面滑上來，往下減從上面滑下來。 */
  const flip = (node, value, dir) => {
    if (node.textContent === String(value)) return;
    node.textContent = String(value);
    if (motion() && dir) {
      node.animate(
        [{ transform: `translateY(${dir > 0 ? 6 : -6}px)`, opacity: 0 }, { transform: "none", opacity: 1 }],
        { duration: DUR.short, easing: EASE_CLEAN }
      );
    }
  };

  /** 「− 數字 ＋」一組。 */
  function stepper(cell, end) {
    const value = el("output", { class: "hs-step-val" }, "1");
    const minus = el("button", { class: "hs-step-btn", type: "button", "aria-label": end === "min" ? "最少少一張" : "最多少一張" }, "−");
    const plus = el("button", { class: "hs-step-btn", type: "button", "aria-label": end === "min" ? "最少多一張" : "最多多一張" }, "＋");
    const bump = (d) => {
      const cur = heatCountOf(settings(), cell) || [1, 1];
      const v = (end === "min" ? cur[0] : cur[1]) + d;
      if (v < 1 || v > HEAT_COUNT_MAX) return nudge(d > 0 ? plus : minus);
      setSettings(setHeatCount(settings(), cell, end, v));
      paintCount(cell, d);
      syncSpread();
    };
    minus.addEventListener("click", () => bump(-1));
    plus.addEventListener("click", () => bump(1));
    const box = el("span", { class: "hs-step", dataset: { end }, role: "group", "aria-label": end === "min" ? "最少幾張" : "最多幾張" }, minus, value, plus);
    return { box, value, minus, plus };
  }

  /** 到底了：左右輕輕晃一下，不是什麼都沒發生。 */
  const nudge = (btn) => {
    if (!motion()) return;
    btn.animate([{ transform: "none" }, { transform: "translateX(-2px)" }, { transform: "translateX(2px)" }, { transform: "none" }], { duration: DUR.short, easing: "linear" });
  };

  function countRow(cell) {
    const auto = el("button", { class: "hs-auto", type: "button", "aria-pressed": "true", onclick: () => toggleAuto(cell) }, "自動");
    const lo = stepper(cell, "min");
    const hi = stepper(cell, "max");
    // 單位跟數字綁在一起：窄螢幕換行時「張牌」不會自己掉到下一行。
    const range = el("span", { class: "hs-range" }, lo.box, el("span", { class: "hs-tilde", "aria-hidden": "true" }, "～"), hi.box, el("span", { class: "hs-count-unit" }, "張牌"));
    const hint = el("span", { class: "hs-count-hint" });
    const box = el("div", { class: "hs-count", dataset: { auto: "true" } }, el("span", { class: "hs-count-label" }, "每張圖"), auto, range, hint);
    return { box, auto, lo, hi, hint };
  }

  /** 自動現在等於什麼：照「姿勢每段抽幾個」直接說結果。 */
  function autoHint() {
    const n = Number(settings().counts?.pose) || 0;
    if (n <= 0) return "自動：姿勢設 0，這一格不抽";
    return n >= skeletonCap("pose") ? `自動：姿勢 ${n} 個（自由補），張數不限` : `自動：姿勢 ${n} 個（選格），挑到這格時 1 張`;
  }

  /**
   * 設了範圍時實際會怎樣：姿勢 0 這一格根本不抽；不然是「挑到這格時」——選格模式要這格被挑到，
   * 自由補每張也只挑一個亮著的尺度格（2026-11-30 檢查：姿勢 0 還寫「每張固定 2 張」，實測 40 張一張都沒有）。
   */
  function rangeHint(lo, hi) {
    if (!(Number(settings().counts?.pose) > 0)) return "姿勢設 0，這一格不抽";
    return lo === hi ? `挑到這格時每張 ${lo} 張` : `挑到這格時每張隨機 ${lo}～${hi} 張`;
  }

  function toggleAuto(cell) {
    const on = !heatCountOf(settings(), cell);
    // 自動 → 指定：從 1～1 開始（跟選格模式原本一樣），再自己往上調。
    setSettings(on ? setHeatCount(settings(), cell, "max", 1) : clearHeatCount(settings(), cell));
    paintCount(cell, 0, true);
    syncSpread();
  }

  function paintCount(cell, dir = 0, swapped = false) {
    const p = rows.get(cell)?.count;
    if (!p) return;
    const range = heatCountOf(settings(), cell);
    const auto = !range;
    p.box.dataset.auto = auto ? "true" : "false";
    p.auto.setAttribute("aria-pressed", auto ? "true" : "false");
    const [lo, hi] = range || [1, 1];
    // 最少推到最多（或反過來）時兩邊一起翻。
    flip(p.lo.value, lo, dir);
    flip(p.hi.value, hi, dir);
    for (const [s, v] of [[p.lo, lo], [p.hi, hi]]) {
      s.minus.disabled = auto || v <= 1;
      s.plus.disabled = auto || v >= HEAT_COUNT_MAX;
    }
    const hint = auto ? autoHint() : rangeHint(lo, hi);
    p.hint.textContent = hint;
    swapIn(p.hint, hint);
    if (swapped && motion()) {
      p.box.animate([{ backgroundColor: "color-mix(in oklch, var(--hs-ink) 22%, transparent)" }, { backgroundColor: "transparent" }], { duration: DUR.long, easing: css(CURVE.out) });
    }
  }

  // 一顆小分類膠囊。「群組」小章平常藏著，這一格歸群組管、這一類是群組有的才露出來。
  const makeChip = (cell, sub) =>
    el(
      "button",
      { class: "hs-chip", type: "button", dataset: { sub }, "aria-pressed": "false", onclick: (e) => toggle(cell, sub, e.currentTarget) },
      el("span", { class: "hs-tick", html: TICK }),
      el("span", { class: "hs-src", hidden: true }, "群組"),
      el("span", { class: "hs-chip-name" }, HEAT_SUB_ZH[sub] || sub),
      el("b", { class: "hs-chip-n" }, String(options().counts[cell]?.[sub] || 0))
    );

  /**
   * 群組有、但平常不列的小分類（詞庫裡不到 5 張的）補一顆；群組的類排在前面。
   * 平常不列、這次也不是群組的類：藏起來（換了群組或取消勾選群組時）。
   */
  function arrangeChips(cell, p, gc) {
    const base = new Set(options().list[cell] || []);
    if (gc) {
      for (const sub of [...gc.subs, ...gc.extra]) {
        if (p.chips.some((c) => c.dataset.sub === sub)) continue;
        const chip = makeChip(cell, sub);
        p.chips.push(chip);
        p.chipsBox.append(chip);
      }
    }
    const isGroup = (c) => !!gc && gc.subs.has(c.dataset.sub);
    for (const c of p.chips) c.hidden = !isGroup(c) && !base.has(c.dataset.sub) && !(gc && gc.extra.has(c.dataset.sub));
    const order = [...p.chips.filter(isGroup), ...p.chips.filter((c) => !isGroup(c))];
    if (order.some((c, i) => p.chipsBox.children[i] !== c)) p.chipsBox.append(...order);
  }

  function row(cell, i) {
    const { list } = options();
    const chips = (list[cell] || []).map((sub) => makeChip(cell, sub));
    const state = el("span", { class: "hs-state", "aria-live": "polite" });
    const note = el("span", { class: "hs-note" });
    const clear = el("button", { class: "hs-clear", type: "button", onclick: () => clearCell(cell) }, "改回整組");
    const warn = el("p", { class: "hs-warn", role: "status", hidden: true });
    const count = HEAT_COUNT_CELLS.includes(cell) ? countRow(cell) : null;
    const chipsBox = el("div", { class: "hs-chips", role: "group", "aria-label": `${HEAT_CELL_ZH[cell]}的小分類` }, chips);
    const r = el(
      "div",
      { class: "hs-row", dataset: { cell } },
      el("div", { class: "hs-row-head" }, el("span", { class: "hs-cell" }, HEAT_CELL_ZH[cell]), state, note, clear),
      chipsBox,
      warn,
      count?.box || null
    );
    rows.set(cell, { r, chips, chipsBox, state, note, clear, warn, count });
    // 進場：往上浮 8px、不縮放，ease-out-cubic。共用的 enter()（縮放＋expo 長尾）最後幾 px 是亞像素慢慢爬，
    // 播完字從合成層回到版面那一下會「跳」一下，看起來像抖（2026-11-30 專案主）。
    if (motion()) {
      r.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], {
        duration: DUR.medium,
        delay: 60 + i * 45,
        easing: EASE_CLEAN,
        fill: "backwards",
      });
    }
    return r;
  }

  function paint(cell, { wave = false } = {}) {
    const p = rows.get(cell);
    if (!p) return;
    const { lit, blocked } = stateOf(cell);
    const gc = groupCellOf(cell);
    arrangeChips(cell, p, gc);
    const counts = options().counts[cell] || {};
    // 歸群組管的格子：勾的是「群組的類 − 取消的 ＋ 多勾的詞庫類」，不會是整組。
    const subs = gc ? gc.eff : stateOf(cell).subs;
    const whole = subs === null;
    p.r.dataset.group = gc ? "true" : "false";
    p.r.dataset.whole = whole ? "true" : "false";
    p.r.dataset.lit = lit && !blocked ? "true" : "false";
    for (const c of p.chips) {
      const sub = c.dataset.sub;
      const fromGroup = !!gc && gc.subs.has(sub);
      c.dataset.src = gc ? (fromGroup ? "group" : "lexicon") : "";
      c.querySelector(".hs-src").hidden = !fromGroup;
      c.setAttribute("aria-pressed", !whole && subs.has(sub) ? "true" : "false");
      // 群組的類寫群組裡幾張，其他寫詞庫裡幾張。
      const n = String(fromGroup ? gc.counts[sub] || 0 : counts[sub] || 0);
      const nb = c.querySelector(".hs-chip-n");
      if (nb.textContent !== n) nb.textContent = n;
    }
    const shown = p.chips.filter((c) => !c.hidden);
    const custom = !!gc && (gc.extra.size > 0 || gc.off.size > 0);
    const text = gc ? (custom ? `${shown.filter((c) => subs.has(c.dataset.sub)).length} / ${shown.length}` : "照群組") : whole ? "整組" : `${shown.filter((c) => subs.has(c.dataset.sub)).length} / ${shown.length}`;
    p.state.textContent = text;
    swapIn(p.state, text);
    const noteText = blocked
      ? "分級擋掉"
      : !lit
        ? "這格沒亮"
        : !gc && groupState()?.any ? "群組沒放這格：照常從詞庫抽" : "";
    p.note.textContent = noteText;
    p.note.hidden = !noteText;
    p.clear.textContent = gc ? "改回照群組" : "改回整組";
    p.clear.hidden = gc ? !custom : whole;
    paintReach(cell, p, { subs, blocked, gc });
    paintCount(cell);
    // 改回整組：膠囊從左到右亮一遍，看得出「全部都算」。
    if (wave && whole && motion()) {
      p.chips.forEach((c, i) =>
        c.animate(
          [
            { boxShadow: "0 0 0 0 color-mix(in oklch, var(--gp-suit) 0%, transparent)" },
            { boxShadow: "0 0 0 3px color-mix(in oklch, var(--gp-suit) 35%, transparent)", offset: 0.4 },
            { boxShadow: "0 0 0 0 color-mix(in oklch, var(--gp-suit) 0%, transparent)" },
          ],
          { duration: DUR.long, delay: i * 28, easing: "ease-in-out" }
        )
      );
    }
  }

  /**
   * 抽不抽得到：每顆小分類看它的牌在現在的設定下還剩幾張抽得到，0 張的標起來（虛線、刪除線）。
   * 勾的（或整組）全都抽不到：列底下說原因。整格被分級擋掉時列頭已經寫了，不再一顆一顆標。
   */
  function paintReach(cell, p, { subs, blocked, gc = null }) {
    const s = settings();
    const items = options().items?.[cell] || {};
    const open = new Map();
    for (const c of p.chips) {
      // 群組的類也算詞庫同類的牌：群組的牌抽不到時，詞庫同一類會補（GPT Sol 審查：只看群組會誤報「這格會空著」）。
      const list = items[c.dataset.sub] || [];
      let n = 0;
      for (const it of list) {
        if (!heatCardBlocked(it, s)) n++;
      }
      open.set(c.dataset.sub, n);
      const out = !blocked && list.length > 0 && n === 0;
      c.dataset.out = out ? "true" : "false";
      c.title = out ? "現在的設定下抽不到（分級、人物、時代）" : "";
    }
    const picked = subs === null ? [...open.keys()] : [...open.keys()].filter((k) => subs.has(k));
    const none = !blocked && picked.length > 0 && picked.every((k) => open.get(k) === 0);
    const text = none ? "勾的小分類在現在的設定下都抽不到（分級、人物或時代擋掉）：這格會空著。" : "";
    if (p.warn.textContent !== text) {
      p.warn.textContent = text;
      const show = !!text;
      if (show && p.warn.hidden && motion()) {
        p.warn.hidden = false;
        p.warn.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: DUR.short, easing: EASE_CLEAN });
      } else p.warn.hidden = !show;
    }
  }

  function toggle(cell, sub, chip) {
    const gc = groupCellOf(cell);
    if (gc) {
      // 群組格：取消群組的類、多勾詞庫的類；最後一個勾著的不能取消（輕輕晃一下）。
      const patch = toggleHeatGroupSub(settings(), cell, sub, gc);
      if (!patch) return nudge(chip);
      setSettings(patch);
      paint(cell);
      if (motion()) chip.animate([{ transform: "scale(0.95)" }, { transform: "none" }], { duration: DUR.short, easing: EASE_CLEAN });
      return;
    }
    const wasWhole = heatSubsOf(settings(), cell) === null;
    const patch = toggleHeatSub(settings(), cell, sub);
    if (!patch) return;
    setSettings(patch);
    const nowWhole = heatSubsOf(settings(), cell) === null;
    paint(cell, { wave: nowWhole && !wasWhole });
    if (!motion()) return;
    const on = chip.getAttribute("aria-pressed") === "true";
    // 輕壓回彈：只往下壓、不放大超過原尺寸（放大再縮回字會糊一下再變清楚，看起來像抖）。
    chip.animate([{ transform: "scale(0.95)" }, { transform: "none" }], { duration: on ? DUR.medium : DUR.short, easing: EASE_CLEAN });
    // 從整組改成只勾一種：其他膠囊依序退淡，看得出「只剩這幾種」。
    if (wasWhole && !nowWhole) {
      rows.get(cell).chips
        .filter((c) => c !== chip)
        .forEach((c, i) => c.animate([{ opacity: 1 }, { opacity: 0.55 }], { duration: DUR.medium, delay: i * 18, easing: css(CURVE.out), fill: "backwards" }));
    }
  }

  function clearCell(cell) {
    if (groupCellOf(cell)) {
      setSettings(clearHeatGroupSubs(settings(), cell));
      paint(cell);
      return;
    }
    setSettings({ poseHeatSubs: { ...(settings().poseHeatSubs || {}), [cell]: [] } });
    paint(cell, { wave: true });
  }

  /** 「多張時：不同小分類優先｜整池隨機」：有一格設到 2 張以上才出現，底下一塊會滑的底。 */
  const thumb = el("span", { class: "gp-seg-thumb", "aria-hidden": "true" });
  const segBtns = SPREAD.map(([v, label]) =>
    el(
      "button",
      {
        class: "gp-seg-btn",
        type: "button",
        role: "radio",
        dataset: { v },
        onclick: () => {
          setSettings({ poseHeatSpread: v });
          syncSpread();
        },
      },
      label
    )
  );
  const seg = el("div", { class: "gp-seg", role: "radiogroup", "aria-label": "一格抽好幾張時怎麼挑" }, thumb, ...segBtns);
  seg.addEventListener("keydown", (e) => {
    const index = segBtns.indexOf(e.target);
    if (index < 0 || !["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    const next = segBtns[(index + 1) % segBtns.length];
    next.click();
    next.focus();
  });
  const spreadNote = el("p", { class: "gp-seg-note" });
  const spreadBox = el("div", { class: "gp-mode hs-spread", hidden: true }, el("span", { class: "gp-mode-label" }, "一格抽好幾張時"), seg, spreadNote);
  let placed = false;
  const place = () => {
    const on = segBtns.find((b) => b.getAttribute("aria-checked") === "true");
    if (!on || !on.offsetWidth) return;
    thumb.style.width = `${on.offsetWidth}px`;
    thumb.style.transform = `translateX(${on.offsetLeft - 2}px)`;
    if (!placed) {
      placed = true;
      requestAnimationFrame(() => (thumb.dataset.ready = "true"));
    }
  };
  function syncSpread() {
    const s = settings();
    const show = heatCountMulti(s);
    if (show && spreadBox.hidden) {
      spreadBox.hidden = false;
      if (motion()) spreadBox.animate([{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], { duration: DUR.medium, easing: EASE_CLEAN });
    } else if (!show && !spreadBox.hidden) {
      if (motion()) {
        const a = spreadBox.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(-4px)" }], { duration: DUR.short, easing: css(CURVE.exit) });
        // 收起不靠 onfinish 一條路：分頁在背景時動畫不會跑完，計時器保底。
        const done = () => (spreadBox.hidden = !heatCountMulti(settings()));
        a.onfinish = done;
        setTimeout(done, DUR.short + 40);
      } else spreadBox.hidden = true;
    }
    const mode = s.poseHeatSpread === "pool" ? "pool" : "spread";
    for (const b of segBtns) {
      b.setAttribute("aria-checked", b.dataset.v === mode ? "true" : "false");
      b.tabIndex = b.dataset.v === mode ? 0 : -1;
    }
    const note = SPREAD.find(([v]) => v === mode)[2];
    spreadNote.textContent = note;
    swapIn(spreadNote, mode);
    requestAnimationFrame(place);
  }
  if (typeof ResizeObserver === "function") new ResizeObserver(() => place()).observe(seg);

  const list = el("div", { class: "hs-rows" }, HEAT_CELLS.map((cell, i) => row(cell, i)));
  const LEAD = "每張從勾的小分類裡隨機抽；一個都不勾＝整組。勾了群組時，群組的牌優先。";
  const LEAD_GROUP = "群組有牌的格子：標「群組」的小分類從群組抽，預設只勾這些；也可以多勾詞庫的小分類一起抽。其他格子照常從詞庫抽。";
  const lead = el("p", { class: "hs-lead" }, LEAD);
  const box = el(
    "section",
    { class: "hs", dataset: { suit: "pose" }, "aria-label": "尺度格的小分類" },
    el("div", { class: "hs-head" }, el("h3", { class: "hs-title" }, "尺度格的小分類"), lead),
    list,
    spreadBox
  );
  const sync = () => {
    const text = groupState()?.cells ? LEAD_GROUP : LEAD;
    if (lead.textContent !== text) {
      lead.textContent = text;
      swapIn(lead, text);
    }
    HEAT_CELLS.forEach((cell) => paint(cell));
    syncSpread();
  };
  sync();
  return keepSynced({ box, sync });
}
