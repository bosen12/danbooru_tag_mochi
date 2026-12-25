/**
 * 「每段抽幾個」底下的選格（墨池、疊印台共用）。
 *
 * 低於原來的自由補抽門檻時展開選格，亮著的格數＝數字。
 * 點暗的種類換格，數字不變；常用種類直接顯示，新增细項放「更多種類」。
 * 門檻保留舊值，避免既有預設抽牌改變。0 是整段不補。
 *
 * 切換只改那一顆的狀態、不重畫：劃線、蓋章、展開的動效才播得出來。
 *
 * 「隨機」開關（每段一顆）：開著時可以亮好幾格，點一格就是加進／拿出候選（最後一格不能拿）；
 * 每張圖從亮著的格子裡隨機挑「數字」那麼多格（引擎的 skeletonDraw，跟著種子走）。
 * 打開那一下骰子轉一圈、亮著的格子依序晃一下（像在搖）；關掉時多出來的格子照優先序熄掉。
 */
import { el, toast } from "./ui.js";
import { seat, refuse, reducedMotion } from "./motion.js";
import { SKELETON, skeletonCap, skeletonLit, stepSkeleton, swapSkeleton, toggleSkeleton, setSkelRandom, skelRandomOn, HEAT_CELLS, heatCellsLit, heatCellBlocked, toggleHeatCell, sanitizeSettings, heatCellsEffective, heatCellSwitch, stepSkeletonKeepHeat, aiActivityShut } from "./engine.js";
import { t } from "./i18n.js";
import { aiFillSectionLabel, onAiFillPrefsChange } from "./pool-complete.js";

const SECTION_ZH = { feature: "長相", clothing: "服裝", pose: "姿勢", env: "場景" };
const DICE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="9" cy="9" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="15" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="9" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="15" r="1.3" fill="currentColor" stroke="none"/></svg>';
const ORDER = ["feature", "clothing", "pose", "env"];
const COMMON = { feature: 5, clothing: 8, env: 4 };
const POSE_HEAT = new Map(HEAT_CELLS.map((cell) => [`pose:${cell}`, cell]));
const POSE_BASIC = SKELETON.pose.map(([group]) => `pose:${group}`).filter((key) => !POSE_HEAT.has(key));
const FREE_HEAT_NOTE = "每張從亮著的尺度挑一個。";
const NO_HEAT_NOTE = "沒亮任何尺度：只補身體、表情、鏡頭、視線。";
const RATING_NOTE = "全年齡不會有走光／性愛。開啟「不限制」即可選用。";
const ZERO_NOTE = "姿勢是 0：引擎不抽尺度姿勢，這裡只決定AI補牌可以補到哪些尺度。只亮一格，每張都會補到那一格。";
// 活動預設就沒亮：沒動過的不算「不要」，AI補牌照樣補得到（engine.js aiActivityShut）。
const ZERO_UNSET_NOTE = "姿勢是 0：引擎不抽尺度姿勢，這裡只決定AI補牌可以補到哪些尺度。活動還沒指定，仍可能補到；不要的話，點亮再關掉。只亮一格，每張都會補到那一格。";
const ZERO_RANDOM_NOTE = "隨機：AI補牌每張（每換一批）從亮著的挑一個當尺度，一定會補到。挑到活動就是日常，不補其他三種。";
const ZERO_RANDOM_UNSET_NOTE = "隨機：AI補牌每張（每換一批）從亮著的挑一個當尺度，一定會補到。活動還沒指定，仍可能補到；不要的話，點亮再關掉。";
// AI補牌面板選了只補場景、服裝或長相：尺度牌大多在姿勢，伺服器不保證補進那一格（tag_completer.py complete_level），
// 照寫「每張都會補到」就不對了（2026-12-24）。活動也一定補不到，不用提醒還沒指定。
const ZERO_ELSEWHERE_NOTE = "姿勢是 0：引擎不抽尺度姿勢，這裡只決定AI補牌可以補到哪些尺度。AI補牌現在設成不補姿勢，亮著的那格不一定補得到；要每張都有，把AI補牌的花色改成「全部」或「姿勢」。";
const ZERO_RANDOM_ELSEWHERE_NOTE = "隨機：AI補牌每張（每換一批）從亮著的挑一個當尺度。AI補牌現在設成不補姿勢，挑到的不一定補得到；要每張都有，把AI補牌的花色改成「全部」或「姿勢」。";
// 姿勢 0 又是全年齡：以前整排收掉，看起來像功能不見了。改成照樣顯示、變灰，寫原因。
const ZERO_LOCKED_NOTE = "全年齡時，AI補牌不看尺度，所以不能選。打開分級左邊的「不限」，或把分級調高就能選。";
const TEASE_NOTE = "誘惑預設只抽曖昧情境。要別的小分類，到「尺度格的小分類」勾（墨池在姿勢的群組面板，疊印台在規則底下）。";

// AI補牌現在設成只補姿勢以外的花色。
const aiSkipsPose = () => ![t("姿勢"), ""].includes(aiFillSectionLabel());

// 花色在AI補牌面板改，開著的選格說明要跟著換。規則區每次重畫都會做新的一份，順手把舊的放掉。
const livePickers = new Set();
onAiFillPrefsChange(() => {
  for (const p of livePickers) if (p.node.isConnected) p.repaint();
});

const freePose = (settings) => Number(settings.counts?.pose) >= skeletonCap("pose");

// 實際會挑的尺度格：跟手機、MCP、小分類面板同一個（engine.js heatCellsEffective）。
export const poseHeatCellsLit = (settings) => heatCellsEffective(settings);

// 調每段張數：跟手機同一套（engine.js stepSkeletonKeepHeat）。
export const stepPickerSkeleton = (settings, section, next) => stepSkeletonKeepHeat(settings, section, next);

export function settingsWithHeatCells(stored, data) {
  if (!stored || typeof stored !== "object" || stored.heatCellsV === 1) return stored;
  // 合併分頁儲存前，把舊設定的格子與版本一起寫入，避免全亮的設定再次被遷移。
  const { heatCellsV, offGroups } = sanitizeSettings(stored, data);
  return { ...stored, heatCellsV, offGroups };
}

// 點尺度格：跟手機、MCP 同一套（engine.js heatCellSwitch）。
const heatCellPatch = (settings, cell, on, oldest) => heatCellSwitch(settings, cell, on, oldest);

/**
 * groupKeys(section)：墨池勾了的卡片群組在這一段管到哪幾格（Set，格子的 key 跟這裡的一樣）。
 * 那幾顆用群組的顏色（那一段的花色）描一圈、右上角一個小點：看得出哪幾格會從群組抽。疊印台沒有群組，不給。
 */
export function skeletonPicker({ settings, save, groupKeys = null }) {
  // 每段記住「亮起來的先後」：換格時熄掉最早亮的那一顆（數字 1 就是單選）。
  const recent = {};
  const rows = {};

  // 姿勢 0：引擎不抽，但AI補牌照這幾格補，所以尺度照樣能選。全年齡補牌不看尺度：四格變灰、寫原因。
  const zeroPose = () => !(Number(settings().counts?.pose) > 0);
  const litOf = (section) => section === "pose" && zeroPose()
    ? heatCellsLit(settings()).map((cell) => `pose:${cell}`)
    : section === "pose" && freePose(settings())
    ? [...POSE_BASIC, ...heatCellsLit(settings()).map((cell) => `pose:${cell}`)]
    : skeletonLit(settings(), section);
  const blocked = (key) => POSE_HEAT.has(key) && heatCellBlocked(settings(), POSE_HEAT.get(key));
  const count = (section) => Number(settings().counts?.[section]) || 0;
  const zeroLocked = () => zeroPose() && blocked("pose:flash");
  const activityUnset = (lit) => zeroPose() && !lit.includes("pose:activity") && !aiActivityShut(settings()) && !aiSkipsPose();
  const open = (section) => section === "pose"
    || count(section) > 0 && count(section) < skeletonCap(section);

  const randomOf = (section) => skelRandomOn(settings(), section);
  const noteOf = (section) => {
    const n = count(section);
    if (randomOf(section)) {
      // 整句寫死（服裝說「種」、其他說「格」）：英文版照模板整句翻，數字是 {0}、{1}。
      const lit = litOf(section).filter((key) => !blocked(key)).length;
      if (section === "pose") return `候選 ${lit} 格，每張最多抽 ${n} 格`;
      if (section === "clothing")
        return lit <= n ? `隨機：亮著 ${lit} 種，多點亮幾種，每張就從裡面挑 ${n} 種` : `候選 ${lit} 種，每張抽 ${n} 種`;
      return lit <= n ? `隨機：亮著 ${lit} 格，多點亮幾格，每張就從裡面挑 ${n} 格` : `候選 ${lit} 格，每張抽 ${n} 格`;
    }
    const unit = section === "clothing" ? "種、每種一件" : "格";
    return n === 1 ? `只補 1 ${unit}，點一顆換過去；釘選只佔同類格` : `只補 ${n} ${unit}，點暗的會換掉最早選的；釘選只佔同類格`;
  };

  const syncRow = (section, { stamp = false } = {}) => {
    const row = rows[section];
    const lit = litOf(section);
    const was = row.dataset.open === "true";
    const now = open(section);
    const zero = section === "pose" && zeroPose();
    const free = section === "pose" && (zero || freePose(settings()));
    row.dataset.open = now ? "true" : "false";
    row.setAttribute("aria-hidden", now ? "false" : "true");
    row.inert = !now;
    // 剛展開：格子依序浮上來。
    if (now && !was) {
      row.classList.remove("is-opening");
      void row.offsetWidth;
      row.classList.add("is-opening");
      clearTimeout(row._openTimer);
      row._openTimer = setTimeout(() => row.classList.remove("is-opening"), 900);
    }
    const note = row.querySelector(".skel-mode-note");
    note.textContent = now && !free ? t(noteOf(section)) : "";
    note.hidden = free;
    const rnd = !free && randomOf(section);
    row.dataset.random = rnd ? "true" : "false";
    const sw = row.querySelector(".skel-rand");
    sw?.setAttribute("aria-checked", rnd ? "true" : "false");
    if (sw) sw.title = rnd ? "隨機開著：每張從亮著的格子裡隨機挑（點一下關掉）" : "打開隨機：可以亮好幾格，每張從裡面隨機挑";
    const more = row.querySelector(".skel-more");
    if (more && lit.some(k => SKELETON[section].slice(COMMON[section]).some(([g]) => k === `${section}:${g}`))) more.open = true;
    // 一開始：優先序越後面的越「舊」，先被換掉。之後按 ＋ 亮起來的算最新。
    // 姿勢的尺度格排最新：面板重建後再點第二個尺度格，換掉的是基本格，不是已經選著的尺度格
    // （Grok 4.7 第九輪審查：重畫規則區後點誘惑，活動被換掉）。
    if (!recent[section]) {
      const rev = [...lit].reverse();
      recent[section] = section === "pose" ? [...rev.filter((k) => !POSE_HEAT.has(k)), ...rev.filter((k) => POSE_HEAT.has(k))] : rev;
    }
    else {
      const keep = recent[section].filter((k) => lit.includes(k));
      for (const k of lit) if (!keep.includes(k)) keep.push(k);
      // 姿勢：每次對齊都把基本格排在尺度格前面（面板開著時調張數、熄掉一格補回的基本格，也比尺度格「舊」），
      // 點第二個尺度格換掉的是基本格（Grok 4.7 第十輪審查）。
      recent[section] = section === "pose" ? [...keep.filter((k) => !POSE_HEAT.has(k)), ...keep.filter((k) => POSE_HEAT.has(k))] : keep;
    }
    if (section === "pose") {
      row.querySelector(".skel-pose-basic").inert = free;
      row.querySelector(".skel-pose-basic").hidden = zero;
      const locked = zeroLocked();
      heatRand.hidden = !zero || locked;
      heatRand.setAttribute("aria-checked", settings().aiHeatRandom ? "true" : "false");
      const anyHeat = lit.some((key) => POSE_HEAT.has(key) && !blocked(key));
      const heatNote = row.querySelector(".skel-heat-note");
      const unset = activityUnset(lit);
      const zeroNote = aiSkipsPose()
        ? (settings().aiHeatRandom ? ZERO_RANDOM_ELSEWHERE_NOTE : ZERO_ELSEWHERE_NOTE)
        : settings().aiHeatRandom
        ? (unset ? ZERO_RANDOM_UNSET_NOTE : ZERO_RANDOM_NOTE)
        : (unset ? ZERO_UNSET_NOTE : ZERO_NOTE);
      heatNote.textContent = t(locked ? ZERO_LOCKED_NOTE : zero ? zeroNote : anyHeat ? (free ? FREE_HEAT_NOTE : "") : NO_HEAT_NOTE);
      heatNote.hidden = !locked && anyHeat && !free;
      row.querySelector(".skel-tease-note").hidden = locked;
      row.querySelector(".skel-rating-note").hidden = locked || ![...POSE_HEAT.keys()].some(blocked);
    }
    const grouped = groupKeys?.(section) || new Set();
    for (const btn of row.querySelectorAll(".skel-chip")) {
      const { key, zh } = btn.dataset;
      const cell = POSE_HEAT.get(key);
      const on = lit.includes(key);
      const before = btn.getAttribute("aria-pressed") === "true";
      const shut = !!cell && zeroLocked();
      btn.disabled = shut || blocked(key);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      const inGroup = !btn.disabled && grouped.has(key);
      const title = shut ? ZERO_LOCKED_NOTE
        : btn.disabled ? RATING_NOTE
        : zero && cell === "activity" && on ? "活動＝日常。只亮這格，AI補牌就不補其他三種尺度"
        : zero && cell === "activity" && activityUnset(lit) ? "活動還沒指定：AI補牌仍可能補到。不要的話，點亮再關掉"
        : zero ? on ? `AI補牌可以補「${zh}」（點一下關掉）` : `AI補牌不補「${zh}」（點一下打開）`
        : free && !cell ? "自由補抽時由引擎補基本姿勢格。"
        : rnd || free ? on ? `「${zh}」在隨機候選裡（點一下拿出）` : `把「${zh}」加進隨機候選`
        : cell && on ? `熄掉「${zh}」，換回基本格`
        : on ? `會補「${zh}」` : `換成「${zh}」`;
      const groupNote = on ? "（從勾的群組抽）" : "（勾的群組有這格；亮起來才會從群組抽）";
      btn.title = t(inGroup ? title + groupNote : title);
      if (inGroup) {
        btn.dataset.group = "true";
      } else delete btn.dataset.group;
      if (stamp && on && !before && !btn.disabled && !(free && !cell)) seat(btn);
      if (stamp && !on && before && !reducedMotion()) btn.animate([{ transform: "scale(0.94)" }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
    }
  };

  function setHeatCell(cell, on) {
    const s = settings();
    if (!HEAT_CELLS.includes(cell)) return { code: "bad_args" };
    if (!count("pose")) return { code: "no_pose" };
    if (heatCellBlocked(s, cell)) return { code: "rating" };
    const from = poseHeatCellsLit(s);
    if (from.includes(cell) === on) return { from, to: from };
    const patch = heatCellPatch(s, cell, on, recent.pose?.[0]);
    if (!patch) return { code: "bad_args" };
    save(patch);
    syncRow("pose", { stamp: true });
    return { from, to: poseHeatCellsLit(settings()) };
  }

  // 姿勢 0 時尺度自己的「隨機」（上面那排的隨機是抽基本格用的，那時收著）。
  const heatRand = randButton("尺度隨機", () => {
    save({ aiHeatRandom: !settings().aiHeatRandom });
    syncRow("pose", { stamp: true });
    return settings().aiHeatRandom;
  }, () => rows.pose.querySelectorAll('.skel-pose-scale .skel-chip[aria-pressed="true"]'));

  for (const section of ORDER) {
    const chips = SKELETON[section].map(([group, zh], i) =>
      el(
        "button",
        {
          class: "skel-chip pressable",
          type: "button",
          style: `--i:${i}`,
          dataset: { key: `${section}:${group}`, zh },
          "aria-pressed": "false",
          onclick: (e) => {
            const btn = e.currentTarget;
            const key = btn.dataset.key;
            const cell = POSE_HEAT.get(key);
            if (cell && zeroPose()) {
              save(toggleHeatCell(settings(), cell));
              syncRow("pose", { stamp: true });
              return;
            }
            if (cell) {
              setHeatCell(cell, !poseHeatCellsLit(settings()).includes(cell));
              return;
            }
            if (section === "pose" && freePose(settings())) return;
            // 隨機：點一下加進／拿出候選（數字不變）；最後一格不能拿。
            if (randomOf(section)) {
              const patch = toggleSkeleton(settings(), section, key);
              if (!patch) {
                refuse(btn);
                toast("隨機至少要留一格候選");
                return;
              }
              save(patch);
              syncRow(section, { stamp: true });
              return;
            }
            if (litOf(section).includes(key)) {
              // 已經亮著：數字才是「幾格」，這裡只負責「哪幾格」。
              refuse(btn);
              return;
            }
            const hasSpace = section === "pose" && litOf(section).length < count(section);
            const victim = hasSpace ? null : recent[section]?.[0];
            const patch = hasSpace
              ? toggleSkeleton(settings(), section, key)
              : swapSkeleton(settings(), section, key, victim);
            if (!patch) {
              refuse(btn);
              return;
            }
            save(patch);
            recent[section] = [...(recent[section] || []).filter((k) => k !== victim), key];
            syncRow(section, { stamp: true });
          },
        },
        el("span", { class: "skel-chip-name" }, zh)
      )
    );
    const name = el("span", { class: "skel-name" }, SECTION_ZH[section]);
    const rand = randSwitch(section);
    const chipRow = (items) => el("div", { class: "skel-chips" }, items);
    const controls = section === "pose" ? [
      el("div", { class: "skel-pose-basic" }, name, rand, chipRow(chips.filter((btn) => !POSE_HEAT.has(btn.dataset.key)))),
      el("div", { class: "skel-pose-scale", role: "group", "aria-label": "尺度" },
        el("div", { class: "skel-pose-scale-head" }, el("span", { class: "skel-name" }, "尺度"), heatRand),
        chipRow(HEAT_CELLS.map((cell) => chips.find((btn) => btn.dataset.key === `pose:${cell}`))),
        el("span", { class: "skel-note skel-heat-note", "aria-live": "polite" }),
        el("span", { class: "skel-note skel-rating-note", "aria-live": "polite" }, RATING_NOTE),
        el("span", { class: "skel-note skel-tease-note" }, TEASE_NOTE))
    ] : [
      name, rand, chipRow(chips.slice(0, COMMON[section])),
      el("details", { class: "skel-more" }, el("summary", { class: "pressable" }, "更多種類"), chipRow(chips.slice(COMMON[section])))
    ];
    rows[section] = el(
      "div",
      { class: "skel-row", dataset: { section, open: "false" } },
      el(
        "div",
        { class: "skel-inner" },
        el(
          "div",
          { class: "skel-body", role: "group", "aria-label": `${SECTION_ZH[section]}補哪幾格` },
          controls,
          el("span", { class: "skel-note skel-mode-note", "aria-live": "polite" }),
          section === "feature" ? el("span", { class: "skel-note" }, "選格時職業依這裡的選擇；自由補抽時依「抽職業」開關。體型依人物性別補。", " ", "種族需使用「多元／奇葩」場景。") : null
        )
      )
    );
  }

  function randSwitch(section) {
    return randButton(`${SECTION_ZH[section]}隨機`, () => {
      if (section === "pose" && freePose(settings())) return null;
      const on = !randomOf(section);
      save(setSkelRandom(settings(), section, on));
      syncRow(section, { stamp: true });
      return on;
    }, () => rows[section].querySelectorAll('.skel-chip[aria-pressed="true"]'));
  }

  // flip：切換並回傳現在開著沒（null＝這時不能切）；lit：亮著的格子，打開時依序晃一下。
  function randButton(label, flip, lit) {
    const b = el(
      "button",
      { class: "skel-rand pressable", type: "button", role: "switch", "aria-checked": "false", "aria-label": label },
      el("span", { class: "skel-rand-dice", html: DICE }),
      el("span", { class: "skel-rand-text" }, "隨機")
    );
    b.addEventListener("click", () => {
      const on = flip();
      if (on === null || reducedMotion()) return;
      // 打開：骰子轉一圈，亮著的格子依序晃一下（像在搖）。關掉：骰子倒轉回去。
      b.querySelector(".skel-rand-dice")?.animate(
        [{ transform: "rotate(0) scale(1)" }, { transform: `rotate(${on ? 360 : -180}deg) scale(1.15)`, offset: 0.6 }, { transform: `rotate(${on ? 360 : -180}deg) scale(1)` }],
        { duration: on ? 560 : 320, easing: "cubic-bezier(0.2, 0.9, 0.3, 1.2)" }
      );
      if (on)
        [...lit()].forEach((c, i) =>
          c.animate(
            [{ transform: "none" }, { transform: "rotate(-4deg) translateY(-2px)" }, { transform: "rotate(3deg)" }, { transform: "none" }],
            { duration: 420, delay: 80 + i * 60, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }
          )
        );
    });
    return b;
  }

  const node = el("div", { class: "skel-picker" }, el("p", { class: "skel-guide" }, "長相、服裝、姿勢設 1–4，場景設 1–3，可選擇補抽種類；更高的數字為自由補抽。釘選、指定必抽與必要附帶照樣保留。", " ", "種類仍受分級與場景限制；沒有相容牌時留空。", ...(groupKeys ? [" ", "每一格從哪幾類抽、抽幾張：點每段張數旁邊的疊牌圖示。"] : [])), ORDER.map((s) => rows[s]));
  for (const s of ORDER) syncRow(s);
  // 第一次畫出來就開著的（重新整理前設過）不要播展開。
  for (const s of ORDER) rows[s].classList.remove("is-opening");

  const picker = {
    node,
    setHeatCell,
    /** 數字改過之後叫一次：展開／收起、亮哪幾格都跟著對齊。 */
    update(section) {
      for (const s of section ? [section] : ORDER) if (rows[s]) syncRow(s, { stamp: true });
    },
    /** 群組的勾選或內容換了：重描哪幾格歸群組（不蓋章）。 */
    repaint() {
      for (const s of ORDER) if (rows[s]) syncRow(s);
    },
  };
  for (const p of livePickers) if (!p.node.isConnected) livePickers.delete(p);
  livePickers.add(picker);
  return picker;
}
