/**
 * 長相、服裝、場景群組面板裡的「每一格的小分類和張數」（2026-12-25 專案主：要像姿勢的尺度格那樣）。
 *
 * 一格一列（格子就是選格那幾格），平常收著，列上就看得到勾了幾類、每張幾張；點開才是：
 *   - 一排小分類膠囊，可以勾好幾個；一個都不勾＝整格。只有一種小分類的格子（髮長、天氣…）沒有這一排。
 *   - 「每張圖 自動｜最少～最多 張」。最少可以是 0（這格不抽）；牌互相衝突的格子（髮色、地點…）最多 1 張。
 * 群組有放牌的小分類標「群組」。補進來的算在「每段抽幾個」裡；指定的加起來比那個數字多，就照指定的抽。
 *
 * 引擎那邊是 settings.slotSubs／slotCount／slotSpread（engine.js slotSubsOf、slotCountOf…），只管引擎自己補的牌，
 * AI補牌不看。樣式沿用 heat-subs.css 的 hs-*。
 *
 * 用法：slotBox({ section, settings, setSettings, options, label, groupTags }) → { box, sync, dispose }
 *   options()：slotOptionsOf(data)；label(sub)：小分類的名字；groupTags()：這一段勾了的群組的牌（詞庫項目）
 * rangeControl(...)：「自動｜− 1 ＋ ～ − 2 ＋ 張」，群組每張抽幾張也用它。
 */
import { el } from "./ui.js";
import { reducedMotion, DUR, CURVE, css, swapIn } from "./motion.js";
import {
  SKELETON,
  skeletonCap,
  skeletonLit,
  slotKeyOf,
  slotSubsOf,
  slotCountOf,
  slotSpreadOf,
  toggleSlotSub,
  clearSlotSubs,
  setSlotCount,
  clearSlotCount,
  setSlotSpread,
} from "./engine.js";
import { heatCardBlocked } from "./heat-subs-data.js";
import { keepSynced } from "./heat-subs.js";
import { t } from "./i18n.js";

const SECTION_ZH = { feature: "長相", clothing: "服裝", env: "場景" };
const EASE = "cubic-bezier(0.33, 1, 0.68, 1)";
const TICK = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><circle class="hs-ring" cx="6" cy="6" r="3.6"/><path class="hs-check" d="M2.5 6.4 5 8.8 9.6 3.6"/></svg>';
const CHEVRON = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M4 2.5 8 6l-4 3.5"/></svg>';
const SPREAD = [
  ["spread", "不同小分類優先", "一格抽好幾張時，先挑還沒出現的小分類，挑不到才同一種。"],
  ["pool", "整池隨機", "勾的小分類全部一起隨機抽：牌多的小分類比較常中，可能兩張同一種。"],
];

const motion = () => !reducedMotion();
const press = (node) => motion() && node.animate([{ transform: "scale(0.95)" }, { transform: "none" }], { duration: DUR.short, easing: EASE });
const setText = (node, text) => {
  if (node.textContent === text) return;
  node.textContent = text;
  swapIn(node, text);
};
export const rangeText = ([lo, hi]) => (lo === hi ? `${lo} 張` : `${lo}～${hi} 張`);

/** 「自動｜最少～最多 張」。get() 回 [最少, 最多] 或 null（自動）；set(end, value)、setAuto(on) 存設定。 */
export function rangeControl({ get, set, setAuto, max, hint, onChange = () => {} }) {
  const auto = el("button", { class: "hs-auto", type: "button", "aria-pressed": "true" }, "自動");
  const side = (end) => {
    const value = el("output", { class: "hs-step-val" }, "1");
    const minus = el("button", { class: "hs-step-btn", type: "button", "aria-label": end === "min" ? "最少少一張" : "最多少一張" }, "−");
    const plus = el("button", { class: "hs-step-btn", type: "button", "aria-label": end === "min" ? "最少多一張" : "最多多一張" }, "＋");
    const bump = (d) => {
      const range = get() || [1, 1];
      set(end, range[end === "min" ? 0 : 1] + d);
      sync(d);
      onChange();
    };
    minus.addEventListener("click", () => bump(-1));
    plus.addEventListener("click", () => bump(1));
    return { value, minus, plus, box: el("span", { class: "hs-step", role: "group", "aria-label": end === "min" ? "最少幾張" : "最多幾張" }, minus, value, plus) };
  };
  const lo = side("min");
  const hi = side("max");
  const note = el("span", { class: "hs-count-hint", "aria-live": "polite" });
  const box = el(
    "div",
    { class: "hs-count", dataset: { auto: "true" } },
    el("span", { class: "hs-count-label" }, "每張圖"),
    auto,
    el("span", { class: "hs-range" }, lo.box, el("span", { class: "hs-tilde", "aria-hidden": "true" }, "～"), hi.box, el("span", { class: "hs-count-unit" }, "張牌")),
    note
  );
  auto.addEventListener("click", () => {
    setAuto(!!get());
    sync();
    press(auto);
    onChange();
  });
  function sync(dir = 0) {
    const range = get();
    box.dataset.auto = String(!range);
    auto.setAttribute("aria-pressed", String(!range));
    [lo, hi].forEach((s, i) => {
      const v = (range || [1, 1])[i];
      if (s.value.textContent !== String(v)) {
        s.value.textContent = String(v);
        if (motion() && dir) s.value.animate([{ transform: `translateY(${dir > 0 ? 6 : -6}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: DUR.short, easing: EASE });
      }
      s.minus.disabled = !range || v <= 0;
      s.plus.disabled = !range || v >= max;
    });
    setText(note, hint(range));
  }
  sync();
  return { box, sync };
}

export function slotBox({ section, settings, setSettings, options, label, groupTags }) {
  const zh = SECTION_ZH[section];
  const cells = SKELETON[section].map(([group, name]) => ({ key: `${section}:${group}`, name })).filter(({ key }) => options()[key]);
  const rows = new Map();
  const want = () => Number(settings().counts?.[section]) || 0;
  const picking = () => want() > 0 && want() < skeletonCap(section);

  /** 群組在每一格有哪些小分類、各幾張。 */
  const grouped = () => {
    const out = {};
    for (const it of groupTags()) {
      const key = slotKeyOf(it);
      if (key) ((out[key] ||= {})[it.sub] = (out[key][it.sub] || 0) + 1);
    }
    return out;
  };

  function chip(key, sub) {
    const b = el(
      "button",
      { class: "hs-chip", type: "button", dataset: { sub }, "aria-pressed": "false" },
      el("span", { class: "hs-tick", html: TICK }),
      el("span", { class: "hs-src", hidden: true }, "群組"),
      el("span", { class: "hs-chip-name", dataset: { noI18n: "" } }, label(sub)),
      el("b", { class: "hs-chip-n" }, String(options()[key].counts[sub] || 0))
    );
    b.addEventListener("click", () => {
      setSettings(toggleSlotSub(settings(), key, sub));
      sync();
      press(b);
    });
    return b;
  }

  const countHint = (key) => (range) => {
    if (!want()) return `${zh}設 0：這一段不抽`;
    const only = options()[key].max === 1 ? "（這格的牌互相衝突，最多 1 張）" : "";
    if (!range) return (picking() ? "自動：這格亮著時 1 張" : "自動：照原本的抽法，不指定") + only;
    if (!range[1]) return "這格不抽";
    return (range[0] === range[1] ? `每張 ${range[0]} 張` : `每張隨機 ${range[0]}～${range[1]} 張`) + only;
  };

  function row({ key, name }, i) {
    const id = `slot-${key.replace(":", "-")}`;
    const state = el("span", { class: "hs-state" });
    const amount = el("span", { class: "hs-state slot-amount" });
    const note = el("span", { class: "hs-note" });
    const head = el(
      "button",
      { class: "slot-head", type: "button", "aria-expanded": "false", "aria-controls": id },
      el("span", { class: "slot-chevron", html: CHEVRON }),
      el("span", { class: "hs-cell" }, name),
      state,
      amount,
      note
    );
    const chips = options()[key].subs.map((sub) => chip(key, sub));
    const clear = el("button", { class: "hs-clear", type: "button" }, "改回整格");
    clear.addEventListener("click", () => {
      setSettings(clearSlotSubs(settings(), key));
      sync();
      clear.hidden && head.focus();
    });
    const warn = el("p", { class: "hs-warn", role: "status", hidden: true });
    const count = rangeControl({
      get: () => slotCountOf(settings(), key),
      set: (end, v) => setSettings(setSlotCount(settings(), key, end, v, options()[key].max)),
      setAuto: (on) => setSettings(on ? clearSlotCount(settings(), key) : setSlotCount(settings(), key, "max", 1)),
      max: options()[key].max,
      hint: countHint(key),
      onChange: () => sync(),
    });
    const inner = el(
      "div",
      { class: "slot-inner" },
      chips.length ? el("div", { class: "slot-subs-head" }, el("span", {}, "從哪幾類抽"), clear) : null,
      chips.length ? el("div", { class: "hs-chips", role: "group", "aria-label": `${name}的小分類` }, chips) : null,
      warn,
      count.box
    );
    const body = el("div", { class: "slot-body", id }, inner);
    body.inert = true;
    const r = el("div", { class: "hs-row slot-row", dataset: { cell: key, open: "false" } }, head, body);
    head.addEventListener("click", () => {
      const open = r.dataset.open !== "true";
      r.dataset.open = String(open);
      head.setAttribute("aria-expanded", String(open));
      body.inert = !open;
      if (open && motion()) {
        [...chips, count.box].forEach((n, j) =>
          n.animate([{ opacity: 0, transform: "translateY(5px)" }, { opacity: 1, transform: "none" }], { duration: DUR.medium, delay: 40 + Math.min(j, 12) * 14, easing: EASE, fill: "backwards" })
        );
      }
    });
    rows.set(key, { r, chips, state, amount, note, clear, warn, count });
    if (motion()) {
      r.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: DUR.medium, delay: 60 + i * 24, easing: EASE, fill: "backwards" });
    }
    return r;
  }

  function paint(key, fromGroup, lit) {
    const p = rows.get(key);
    const s = settings();
    const { counts, items } = options()[key];
    const subs = slotSubsOf(s, key);
    const range = slotCountOf(s, key);
    const open = new Map(Object.keys(counts).map((sub) => [sub, items[sub].some((it) => !heatCardBlocked(it, s))]));
    p.r.dataset.whole = String(!subs);
    p.r.dataset.lit = String(lit && !(range && !range[1]));
    p.r.dataset.tuned = String(!!subs || !!range);
    for (const c of p.chips) {
      const { sub } = c.dataset;
      const inGroup = fromGroup?.[sub] || 0;
      c.setAttribute("aria-pressed", String(!!subs?.has(sub)));
      c.querySelector(".hs-src").hidden = !inGroup;
      c.querySelector(".hs-chip-n").textContent = String(inGroup || counts[sub]);
      c.dataset.out = String(!open.get(sub));
      c.title = open.get(sub) ? "" : t("現在的設定下抽不到（分級、人物、時代）");
    }
    p.state.hidden = !p.chips.length;
    setText(p.state, subs ? `${subs.size} / ${p.chips.length}` : "整格");
    p.amount.hidden = !range;
    setText(p.amount, range ? rangeText(range) : "");
    // 整格都抽不到的原因寫在列上，不用點開才知道。
    const race = key === "feature:race" && s.sceneMode === "normal";
    const noteText = !want() ? "" : !lit ? "這格沒亮" : race ? "場景設「正常」時不抽" : "";
    setText(p.note, noteText);
    p.note.hidden = !noteText;
    p.clear.hidden = !subs;
    const picked = subs ? [...subs] : [...open.keys()];
    const missed = subs && fromGroup && !Object.keys(fromGroup).some((sub) => subs.has(sub));
    const text = !picked.some((sub) => open.get(sub))
      ? "勾的小分類在現在的設定下都抽不到（分級、人物或時代擋掉）：這格會空著。"
      : missed ? "勾的群組在這格有牌，可是它的小分類沒勾：這格不會用到群組的牌。" : "";
    setText(p.warn, text);
    p.warn.hidden = !text;
    p.count.sync();
  }

  // 「一格抽好幾張時」：有一格最多 2 張以上才出現。
  const segBtns = SPREAD.map(([v, name]) => {
    const b = el("button", { class: "gp-seg-btn", type: "button", role: "radio", dataset: { v } }, name);
    b.addEventListener("click", () => (setSettings(setSlotSpread(settings(), section, v)), sync()));
    return b;
  });
  const thumb = el("span", { class: "gp-seg-thumb", "aria-hidden": "true" });
  const seg = el("div", { class: "gp-seg", role: "radiogroup", "aria-label": "一格抽好幾張時怎麼挑" }, thumb, segBtns);
  seg.addEventListener("keydown", (e) => {
    const i = segBtns.indexOf(e.target);
    if (i < 0 || !["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    segBtns[1 - i].click();
    segBtns[1 - i].focus();
  });
  const spreadNote = el("p", { class: "gp-seg-note" });
  const spreadBox = el("div", { class: "gp-mode hs-spread", hidden: true }, el("span", { class: "gp-mode-label" }, "一格抽好幾張時"), seg, spreadNote);
  const place = () => {
    const on = segBtns.find((b) => b.getAttribute("aria-checked") === "true");
    if (!on?.offsetWidth) return;
    thumb.style.width = `${on.offsetWidth}px`;
    thumb.style.transform = `translateX(${on.offsetLeft - 2}px)`;
    requestAnimationFrame(() => (thumb.dataset.ready = "true"));
  };
  if (typeof ResizeObserver === "function") new ResizeObserver(place).observe(seg);

  const total = el("p", { class: "hs-lead slot-total", "aria-live": "polite", hidden: true });
  const box = el(
    "section",
    { class: "hs slot", "aria-label": `${zh}每一格的小分類和張數` },
    el(
      "div",
      { class: "hs-head" },
      el("h3", { class: "hs-title" }, "每一格的小分類和張數"),
      el("p", { class: "hs-lead" }, "點開一格，勾要從哪幾類抽、每張抽幾張；沒動的照原本抽。合成池的牌也算進張數，牌互相衝突時會少抽。")
    ),
    el("div", { class: "hs-rows slot-rows" }, cells.map(row)),
    total,
    spreadBox
  );

  function sync() {
    const s = settings();
    const byGroup = grouped();
    const lit = new Set(picking() ? skeletonLit(s, section) : want() ? cells.map((c) => c.key) : []);
    for (const { key } of cells) paint(key, byGroup[key], lit.has(key));
    const ranges = cells.filter((c) => lit.has(c.key)).map((c) => slotCountOf(s, c.key)).filter(Boolean);
    const least = ranges.reduce((n, r) => n + r[0], 0);
    const text = !want() ? `${zh}設 0：這一段不抽，這裡設的也不會用到。` : least > want() ? `指定的加起來至少 ${least} 張，比${zh}每張抽 ${want()} 個多：照指定的抽。` : "";
    setText(total, text);
    total.hidden = !text;
    const many = cells.some((c) => (slotCountOf(s, c.key)?.[1] || 0) > 1 && rows.get(c.key).chips.length);
    if (many && spreadBox.hidden && motion()) spreadBox.animate([{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], { duration: DUR.medium, easing: css(CURVE.out) });
    spreadBox.hidden = !many;
    const mode = slotSpreadOf(s, section);
    for (const b of segBtns) {
      b.setAttribute("aria-checked", String(b.dataset.v === mode));
      b.tabIndex = b.dataset.v === mode ? 0 : -1;
    }
    setText(spreadNote, SPREAD.find(([v]) => v === mode)[2]);
    requestAnimationFrame(place);
  }
  sync();
  return keepSynced({ box, sync });
}
