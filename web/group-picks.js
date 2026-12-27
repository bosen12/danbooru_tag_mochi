/**
 * 墨池「每段抽幾個」旁邊的群組膠囊與勾選面板（卡片群組，資料在 card-groups.js）。
 *
 * 膠囊：沒勾是一顆淡淡的小疊牌；勾了亮那一段的花色，寫組名（兩組以上「A 等 2 組」）。
 * 點開：這一段的群組一組一列，勾選要從哪幾組抽；勾兩組以上出現「整組一起｜混著抽」。
 * 底下：把合成池裡這一段的牌存成一組（存好自動勾上）、到卡冊管理群組（編輯、加牌都在卡冊）。
 *
 * 姿勢那一段另外有「尺度格的小分類」（heat-subs.js）：四個尺度格各自勾抽哪些小分類。
 * 長相、服裝、場景（2026-12-25）：每一格一樣能勾小分類、設抽幾張（slot-subs.js）。四段勾了的群組都能設「每張抽幾張」。
 * 角色（2026-12-03）：規則的角色那排一顆同樣的膠囊。清單第一個是「偏好角色」（愛心名單，保留 id fav-chars，
 *   在偏好角色彈窗管，不在卡冊編）；抽法一樣兩種，整組一起挑哪一組由引擎照種子決定（fav-chars.js withFavChars）。
 *
 * 每段抽 0 張時群組用不到：膠囊變淡、說明寫清楚；這時勾上群組，順便把這一段調成每張抽 1 個（2026-12-16：以前膠囊照樣亮著，
 *   抽了四次一張群組的牌都沒有，看不出為什麼）。
 *
 * 用法：mountGroupPicks({ settings, setSettings, setCount, cardOf, poolTags, blocked, heatSubs, slotOptions, subLabel }) → { pill(section) }
 *   setCount(section, n)：調這一段每張抽幾個（規則上的數字跟著換）
 *   settings()：目前的墨池設定；setSettings(patch)：存設定（不重畫規則區）
 *   cardOf(tag)：字盒那張牌（zh、item）；poolTags()：合成池現在的牌
 *   blocked(tag)：這張牌在目前的設定下一定抽不到的原因（分級、性別…），沒有就 null
 *   heatSubs()：尺度格能勾的小分類 { list, counts }（沒給就不顯示小分類那一區）
 *   slotOptions()：其他三段每一格的小分類（engine.js slotOptionsOf）；subLabel(sub)：小分類的名字
 */
import { el, openSheet, toast, friendlyError } from "./ui.js";
import { reducedMotion, DUR, CURVE, css, swapIn, enter } from "./motion.js";
import { cachedGroups, loadGroups, onGroupsChange, pickOf, saveGroup, CHARACTER_SECTION, FAV_GROUP_ID, groupsFailed, onGroupsLost } from "./card-groups.js";
import { favChars, heartIcon } from "./fav-chars.js";
import { groupSlotKey, heatGroupCellsOf, SLOT_SECTIONS, slotKeyOf, slotSubsOf, slotTuned, GROUP_COUNT_MAX, groupCountOf, setGroupCount, clearGroupCount } from "./engine.js";
import { english, t } from "./i18n.js";
import { heatSubsBox, heatSubsTuned } from "./heat-subs.js";
import { slotBox, rangeControl } from "./slot-subs.js";

export const SECTION_ZH = { feature: "長相", clothing: "服裝", pose: "姿勢", env: "場景", character: "角色" };
export const SECTION_SUIT = { feature: "look", clothing: "wear", pose: "pose", env: "scene", character: "chara" };

/** 這張牌屬不屬於這一段：角色牌在詞庫裡是 subject 段、group character。 */
const inSection = (item, section) => !!item && (section === CHARACTER_SECTION ? item.group === "character" : item.section === section);

const STACK_ICON =
  '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect x="4.75" y="1.75" width="6.5" height="9.5" rx="1.3" transform="rotate(-20 8 14)"/><rect x="4.75" y="1.75" width="6.5" height="9.5" rx="1.3" transform="rotate(20 8 14)"/><rect x="4.75" y="1.25" width="6.5" height="9.5" rx="1.3"/></svg>';

export function mountGroupPicks({ settings, setSettings, setCount = null, cardOf, poolTags, blocked, heatSubs, slotOptions, subLabel }) {
  const pills = new Map();

  // 角色的「偏好角色」：愛心名單當成一組（不存在伺服器的群組裡，名單一變就是最新的）。
  const favGroup = () => ({ id: FAV_GROUP_ID, name: "偏好角色", section: CHARACTER_SECTION, tags: favChars.list(), fav: true });
  const groupsOf = (section) => {
    const own = (cachedGroups() || []).filter((g) => g.section === section);
    return section === CHARACTER_SECTION ? [favGroup(), ...own] : own;
  };

  /** 勾了、而且還在的群組（群組清單還沒讀到：照設定裡的 id，不當成被刪掉）。 */
  const pickedOf = (section) => {
    const { ids, mode } = pickOf(settings(), section);
    const all = cachedGroups();
    if (!all) return { ids, groups: null, mode };
    const pool = section === CHARACTER_SECTION ? [favGroup(), ...all] : all;
    const groups = ids.map((id) => pool.find((g) => g.id === id && g.section === section)).filter(Boolean);
    return { ids: groups.map((g) => g.id), groups, mode };
  };

  /** 一組牌照小分類（字盒那套）數張數：[[小分類名, 張數]…]，照第一次出現的順序。
   * 角色牌全是同一個小分類：改照作品（系列）數，最多列 6 部。 */
  const subsOf = (tags) => {
    const m = new Map();
    for (const t of tags) {
      const c = cardOf(t);
      if (!c) continue;
      const zh = c.item?.group === "character" ? c.item.series || "其他作品" : c.groupZh || c.group;
      m.set(zh, (m.get(zh) || 0) + 1);
    }
    const out = [...m];
    return out.length && cardOf(tags.find((t) => cardOf(t)))?.item?.group === "character" ? out.sort((a, b) => b[1] - a[1]).slice(0, 6) : out;
  };

  /** 這一段每張抽 0 個：勾了群組也用不到（角色看的是「抽角色」，另外處理）。 */
  const resting = (section) => section !== CHARACTER_SECTION && !(Number(settings().counts?.[section]) > 0);
  const wake = (section) => {
    setCount(section, 1);
    toast(`「${SECTION_ZH[section]}」也調成每張抽 1 個`);
  };

  const setPick = (section, ids, mode) => {
    const before = pickOf(settings(), section).ids;
    const next = { ...(settings().groups || {}) };
    if (ids.length) next[section] = { ids, mode };
    else delete next[section];
    if (section !== CHARACTER_SECTION) {
      setSettings({ groups: next });
      if (setCount && resting(section) && ids.some((id) => !before.includes(id))) wake(section);
      return paint(section);
    }
    // 角色：舊的「只抽偏好角色」由勾選取代，一律關掉；勾了群組而「抽角色」還關著，跟以前一樣一起打開。
    const turnOn = ids.length > 0 && !settings().drawCharacter;
    setSettings({ groups: next, characterFavOnly: false, ...(turnOn ? { drawCharacter: true } : {}) });
    if (turnOn) toast("「抽角色」也一起打開了");
    paint(section);
  };

  function paint(section) {
    const p = pills.get(section);
    if (!p) return;
    const { ids, groups } = pickedOf(section);
    const on = ids.length > 0;
    p.btn.dataset.on = on ? "true" : "false";
    // 組名可以被截短，「＋幾組」另一顆小章不截：手機上窄也看得出勾了幾組。
    const empty = on && groups && groups.every(g => !g.tags.length);
    const text = on && groups ? groups[0].name : on ? `${ids.length} 組` : "";
    const more = on && groups && groups.length > 1 ? `${english ? "+" : "＋"}${groups.length - 1}` : "";
    p.name.textContent = text;
    p.name.hidden = !on;
    // 勾的組全是空的：小章寫「空」，完整的話在 title。
    p.more.textContent = empty ? "空" : more;
    p.more.hidden = !more && !empty;
    const idle = on && !empty && resting(section);
    p.btn.dataset.idle = String(idle);
    const label = empty
      ? `${SECTION_ZH[section]}群組：空的，本輪不使用`
      : idle ? `${SECTION_ZH[section]}設 0：這一段不抽，群組也不會用到。`
      : on ? `${SECTION_ZH[section]}群組：${(groups || []).map((g) => (g.fav ? t(g.name) : g.name)).join("、") || text}` : `${SECTION_ZH[section]}群組：沒有勾`;
    // 姿勢：尺度格的小分類或張數調過，膠囊右上角一個小點（關掉面板也看得出來）。
    // 其他三段：小分類或張數調過；四段都算：勾的群組有設張數。
    const counted = section !== CHARACTER_SECTION && ids.some((id) => groupCountOf(settings(), id));
    const tuned = counted || (section === "pose" ? !!heatSubs && heatSubsTuned(settings()) : slotTuned(settings(), section));
    p.btn.dataset.tuned = String(tuned);
    p.btn.title = label;
    p.btn.setAttribute("aria-label", !tuned ? label : section === "pose" ? `${label}（尺度格有調過）` : `${label}（小分類或張數有調過）`);
    swapIn(p.name, text);
    swapIn(p.more, more);
  }

  onGroupsChange(() => {
    for (const section of pills.keys()) paint(section);
  });
  // 在卡冊加的牌還沒存完就換過來，由這一頁補送（card-groups.js）：送不進去的要說。
  onGroupsLost(({ name, count }) => toast(`「${name}」有 ${count} 筆改動沒存進去：這組可能已經在別的地方刪掉了`, { later: true }));
  // 偏好角色的名單變了（這一頁或別的分頁）：角色膠囊（空的時寫「空」）和開著的面板跟著換
  favChars.onChange(() => {
    if (pills.has(CHARACTER_SECTION)) paint(CHARACTER_SECTION);
    openRender?.();
  });

  // 開著的群組面板重畫（勾選框、抽法、摘要）：沒開就是 null。
  let openRender = null;
  /** 勾選從外面換了（別的分頁、伺服器那份）：膠囊和開著的面板都跟著換（GPT Sol 第二十輪審查：面板還顯示已勾）。 */
  function refresh() {
    for (const section of pills.keys()) paint(section);
    openRender?.();
  }

  function pill(section) {
    const name = el("span", { class: "gp-pill-name", hidden: true, dataset: { noI18n: "" } });
    const more = el("span", { class: "gp-pill-more", hidden: true });
    const btn = el(
      "button",
      { class: "gp-pill pressable", type: "button", dataset: { suit: SECTION_SUIT[section], on: "false" }, onclick: () => openPicker(section, btn) },
      el("span", { class: "gp-pill-icon", html: STACK_ICON }),
      name,
      more
    );
    pills.set(section, { btn, name, more });
    paint(section);
    return btn;
  }

  function openPicker(section, from) {
    const zh = SECTION_ZH[section];
    const chara = section === CHARACTER_SECTION;
    const list = el("div", { class: "gp-list", role: "group", "aria-label": `${zh}群組` });
    const seg = modeSeg(section, () => paintSum());
    const lead = el(
      "p",
      { class: "gp-lead" },
      chara
        ? "勾了的群組：抽角色只從這幾組裡抽（照「人物」的性別，一張最多三個）。釘的角色不受影響；勾的組裡沒有那個性別的角色，那個人就是一般人物。"
        : `勾了的群組：${zh}只從這幾組裡抽。群組沒放到的格子照常抽。`
    );
    const saveBox = el("div", { class: "gp-save" });
    // 勾了的組加起來管幾格、跟這段每張抽幾個比：決定「每段抽幾個」要調多少。
    const sum = el("div", { class: "gp-sum", "aria-live": "polite" });
    const paintSum = () => {
      const { groups } = pickedOf(section);
      const tags = [...new Set((groups || []).flatMap((x) => x.tags))];
      if (!tags.length) {
        sum.hidden = true;
        return;
      }
      if (chara) {
        // 角色不照格子算：寫勾的組加起來幾個角色、女幾個男幾個（抽得到的才算）
        const ok = tags.filter((t) => cardOf(t) && !blocked(t));
        const girls = ok.filter((t) => cardOf(t).item?.gate !== "male").length;
        const { mode } = pickedOf(section);
        sum.hidden = false;
        sum.replaceChildren(
          el("span", { class: "gp-sum-subs" }, el("span", { class: "gp-sum-label" }, "勾了的組管："), subsOf(tags).map(([name, n]) => el("span", { class: "gp-sub", dataset: { noI18n: "" } }, name, el("b", {}, String(n))))),
          el(
            "p",
            { class: "gp-sum-note" },
            `抽得到 ${ok.length} 個角色（女 ${girls}・男 ${ok.length - girls}）` +
              (mode === "whole" && groups.length > 1 ? "；每張圖先挑一組，這張的角色都從那組出。" : "。")
          )
        );
        swapIn(sum, `${ok.length}|${girls}|${mode}`);
        return;
      }
      const slotsOf = (list) => new Set(list.map((t) => cardOf(t)?.item).filter(Boolean).map(groupSlotKey)).size;
      // 整組一起：每張只用其中一組，格數照單一組算（最少～最多）；混著抽才是全部加起來。
      const { mode } = pickedOf(section);
      const each = mode === "whole" && groups.length > 1 ? groups.map((x) => slotsOf(x.tags)) : null;
      const slots = each ? Math.max(...each) : slotsOf(tags);
      const range = each && Math.min(...each) !== slots ? `${Math.min(...each)}～${slots}` : String(slots);
      const want = Number(settings().counts?.[section]) || 0;
      sum.hidden = false;
      sum.replaceChildren(
        el("span", { class: "gp-sum-subs" }, el("span", { class: "gp-sum-label" }, "勾了的組管："), subsOf(tags).map(([zh, n]) => el("span", { class: "gp-sub" }, zh, el("b", {}, String(n))))),
        el(
          "p",
          { class: "gp-sum-note" },
          want <= 0
            ? `${zh}設 0：這一段不抽，群組也不會用到。`
            : each
              ? `每張只用其中一組（一組管 ${range} 格）；${zh}每張抽 ${want} 個，其他照常抽。`
              : slots >= want
                ? `共 ${slots} 格；${zh}每張抽 ${want} 個，名額先給群組的格子，可能輪不到群組外的。`
                : `共 ${slots} 格；${zh}每張抽 ${want} 個：群組的 ${slots} 格從群組抽，其他 ${want - slots} 個照常抽。`
        ),
        ...(want <= 0 && setCount
          ? [el("button", { class: "btn btn-small gp-wake", type: "button", onclick: () => (setCount(section, 1), paint(section), paintSum(), subsBox?.sync()) }, "改成每張抽 1 個")]
          : [])
      );
      swapIn(sum, `${range}|${want}|${tags.length}|${mode}`);
    };
    // 尺度格的小分類照勾的姿勢群組分「群組」「詞庫」（整組一起、混著抽都一樣：勾的每一組都算，哪一組都可能被抽到）。
    const cardLex = { byTag: { get: (t) => cardOf(t)?.item } };
    const poseGroup = () => {
      const { groups } = pickedOf("pose");
      // 兩組都放的牌只算一次（抽的時候也是合在一起去重）。
      const tags = [...new Set((groups || []).flatMap((g) => g.tags))];
      return { any: !!groups?.length, cells: tags.length ? heatGroupCellsOf(cardLex, tags, settings()) : null };
    };
    const subsBox = section === "pose" && heatSubs
      ? heatSubsBox({ settings, setSettings: (patch) => { setSettings(patch); paint("pose"); }, options: heatSubs, group: poseGroup })
      : SLOT_SECTIONS.includes(section) && slotOptions
        ? slotBox({
            section,
            settings,
            setSettings: (patch) => { setSettings(patch); paint(section); },
            options: slotOptions,
            label: subLabel,
            groupTags: () => (pickedOf(section).groups || []).flatMap((g) => g.tags).map((t) => cardOf(t)?.item).filter(Boolean),
          })
        : null;
    const sheetBody = el("div", { class: "gp-sheet", dataset: { suit: SECTION_SUIT[section] } }, lead, sum, list, seg.box, subsBox?.box || null, saveBox);

    const render = (fresh = null) => {
      const groups = groupsOf(section);
      const { ids } = pickedOf(section);
      // 讀不到（伺服器剛重開、斷線）：說讀不到、可以重試，不要一直寫「讀取群組…」。讀到了 onGroupsChange 會重畫。
      const unread = groupsFailed()
        ? el("p", { class: "gp-empty" }, "讀不到群組：網路斷了，或伺服器沒開", " ", el("button", { class: "btn btn-small", type: "button", onclick: (e) => { e.currentTarget.disabled = true; loadGroups().then(() => render()); } }, "重試"))
        : null;
      list.replaceChildren(
        ...(unread ? [unread] : []),
        ...(groups.length
          ? groups.map((g, i) => row(g, ids.includes(g.id), i, fresh === g.id))
          : unread ? [] : [el("p", { class: "gp-empty" }, cachedGroups() ? `還沒有${zh}群組。到卡冊挑牌建立，或把合成池裡的牌存成一組。` : "讀取群組…")])
      );
      seg.sync();
      renderSave();
      paintSum();
      subsBox?.sync();
    };

    function row(g, on, i, fresh) {
      const names = g.tags.map((t) => english ? t.replaceAll("_", " ") : cardOf(t)?.zh || t);
      if (g.fav && !g.tags.length) names.length = 0;
      // 偏好角色不存檔，也不會「移除」：字盒沒載入的（分級收起來的角色）算進這份設定下抽不到的
      const missing = g.fav ? [] : g.tags.filter(t => !cardOf(t));
      const out = g.tags.filter((t) => (g.fav && !cardOf(t)) || (cardOf(t) && blocked(t)));
      const box = el("input", { type: "checkbox", class: "gp-check", checked: on || null });
      const r = el(
        "label",
        { class: "gp-row", dataset: { on: on ? "true" : "false" } },
        box,
        el("span", { class: "gp-mark", "aria-hidden": "true" }),
        el(
          "span",
          { class: "gp-row-main" },
          // 偏好角色：組名照常翻（不是使用者取的名字），前面一顆愛心
          g.fav
            ? el("span", { class: "gp-row-name gp-row-fav" }, heartIcon("gp-fav-heart"), "偏好角色")
            : el("span", { class: "gp-row-name", dataset: { noI18n: "" } }, g.name),
          el("span", { class: "gp-row-meta" }, g.tags.length ? (chara ? `${g.tags.length} 個` : `${g.tags.length} 張`) : "空的"),
          // 這組有哪些小分類（跟字盒、卡冊的小分類同一套），一格一顆、寫張數：看了就知道勾它會管到哪幾格。
          subsOf(g.tags).length
            ? el("span", { class: "gp-row-subs" }, subsOf(g.tags).map(([zh, n]) => el("span", { class: "gp-sub" }, zh, el("b", {}, String(n)))))
            : null,
          el("span", { class: "gp-row-tags" }, names.slice(0, 8).join(english ? ", " : "、") + (names.length > 8 ? "…" : "")),
          // 只說設定上一定抽不到的（分級、性別、時代）；抽牌途中才決定的（互斥、場景）不先保證。
          out.length
            ? el(
                "span",
                { class: "gp-row-warn" },
                out.length === g.tags.length
                  ? chara ? "這組的角色在現在的設定下都抽不到（分級、性別）" : "這組的牌在現在的設定下都抽不到（分級、性別、時代）"
                  : chara ? `${out.length} 個在現在的設定下抽不到（分級、性別）` : `${out.length} 張在現在的設定下抽不到（分級、性別、時代）`
              )
            : null,
          missing.length ? el("span", { class: "gp-row-warn" }, `${missing.length} 張已不在詞庫中，存檔時會移除`) : null,
          !g.tags.length ? el("span", { class: "gp-row-warn" }, g.fav ? "還沒有偏好角色：在字盒、卡冊按角色牌的愛心加進來" : "空的，本輪不使用") : null
        )
      );
      box.addEventListener("change", () => {
        const { ids, mode } = pickedOf(section);
        const next = box.checked ? [...ids, g.id] : ids.filter((x) => x !== g.id);
        r.dataset.on = box.checked ? "true" : "false";
        if (box.checked && !reducedMotion()) r.animate([{ backgroundPosition: "100% 0" }, { backgroundPosition: "0 0" }], { duration: DUR.long, easing: css(CURVE.out) });
        setPick(section, next, mode);
        seg.sync();
        paintSum();
        // 勾的群組換了：尺度格哪幾格歸群組、哪幾類是群組的跟著換。
        subsBox?.sync();
      });
      const count = chara ? null : groupCount(g.id);
      if (count) count.box.hidden = !on;
      box.addEventListener("change", () => {
        if (!count) return;
        count.box.hidden = !box.checked;
        if (box.checked && !reducedMotion()) count.box.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: DUR.short, easing: css(CURVE.out) });
        if (box.checked) includeSubs(g);
      });
      const item = el("div", { class: "gp-item" }, r, count?.box);
      if (!reducedMotion()) enter(item, { delay: fresh ? 0 : Math.min(i, 8) * 35 });
      return item;
    }

    /** 勾了的群組：每張從這組抽幾張（自動＝原本的抽法）。 */
    function groupCount(id) {
      const save = (patch) => { setSettings(patch); paint(section); };
      const c = rangeControl({
        get: () => groupCountOf(settings(), id),
        set: (end, v) => save(setGroupCount(settings(), id, end, v)),
        setAuto: (on) => save(on ? clearGroupCount(settings(), id) : setGroupCount(settings(), id, "max", 1)),
        max: GROUP_COUNT_MAX,
        hint: (r) => !r ? "自動：不指定，照原本的抽法"
          : !r[1] ? "這組不抽"
          : (r[0] === r[1] ? `這組每張抽 ${r[0]} 張` : `這組每張隨機抽 ${r[0]}～${r[1]} 張`) + "，衝突的會少抽",
      });
      c.box.classList.add("gp-count");
      return c;
    }

    /** 新勾的群組在某一格有牌、那一格卻只勾了別的小分類：把群組的類也勾上，不然勾了沒作用。 */
    function includeSubs(g) {
      if (!SLOT_SECTIONS.includes(section)) return;
      const next = { ...(settings().slotSubs || {}) };
      let added = false;
      for (const tag of g.tags) {
        const it = cardOf(tag)?.item;
        const key = slotKeyOf(it);
        const subs = key && slotSubsOf({ slotSubs: next }, key);
        if (!subs || subs.has(it.sub) || !slotOptions?.()[key]?.subs.includes(it.sub)) continue;
        next[key] = [...subs, it.sub];
        added = true;
      }
      if (!added) return;
      setSettings({ slotSubs: next });
      subsBox?.sync();
      toast("這組的小分類也一起勾上了");
    }

    function renderSave() {
      const mine = poolTags().filter((t) => inSection(cardOf(t)?.item, section));
      if (!mine.length) {
        saveBox.replaceChildren();
        return;
      }
      const name = el("input", {
        class: "gp-save-name",
        type: "text",
        maxlength: "40",
        placeholder: "取個名字",
        "aria-label": "群組名字",
        value: mine.slice(0, 2).map((t) => cardOf(t)?.zh || t).join("・"),
      });
      const go = el("button", { class: "btn btn-primary gp-save-btn", type: "submit" }, "存成群組");
      const form = el(
        "form",
        { class: "gp-save-form" },
        el(
          "p",
          { class: "gp-save-lead" },
          chara
            ? `把合成池裡的 ${mine.length} 個角色存成群組（以後抽角色從勾的群組裡抽，合成池不會被換掉）：`
            : `把合成池裡的 ${mine.length} 張${zh}牌存成群組（以後這一格從勾的群組裡抽，合成池不會被換掉）：`
        ),
        el("div", { class: "gp-save-row" }, name, go)
      );
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!name.value.trim()) return name.focus();
        go.disabled = true;
        try {
          const g = await saveGroup({ name: name.value.trim(), section, tags: mine });
          const { ids, mode } = pickedOf(section);
          setPick(section, [...ids, g.id], mode);
          toast(`存好了，已勾上「${g.name}」`);
          render(g.id);
        } catch (err) {
          toast(friendlyError(err));
          go.disabled = false;
        }
      });
      saveBox.replaceChildren(form);
    }

    const toBook = el(
      "a",
      { class: "btn btn-ghost gp-to-book", href: `book.html#groups=${section}` },
      el("span", { class: "gp-pill-icon", html: STACK_ICON }),
      "到卡冊管理群組"
    );
    const stop = onGroupsChange(() => render());
    openRender = () => render();
    const mine = openRender;
    openSheet(`${zh}群組`, sheetBody, { foot: [toBook], onClose: () => { stop(); subsBox?.dispose(); if (openRender === mine) openRender = null; } });
    render();
    if (!cachedGroups()) loadGroups().then(() => render());
    from?.blur?.();
  }

  /** 「整組一起｜混著抽」：勾兩組以上才出現，底下一塊會滑的底。 */
  function modeSeg(section, onMode) {
    const items = section === CHARACTER_SECTION
      ? [
          ["whole", "整組一起", "每張圖先挑一組，這張的角色都從那組出：適合要同框的陣容（例如同一部作品的三人組）。"],
          ["mix", "混著抽", "勾到的組合成一個池子：不同組的角色可能同框。"],
        ]
      : [
          ["whole", "整組一起", "每張圖先挑一組，再從那組裡抽：同一張不會把兩組拆開來混。開「同一個人」時，第 2 張起長相沿用第 1 張那組。"],
          ["mix", "混著抽", "勾到的組合在一起抽：變化最多，會跨組混搭。"],
        ];
    const thumb = el("span", { class: "gp-seg-thumb", "aria-hidden": "true" });
    const btns = items.map(([v, label]) =>
      el(
        "button",
        {
          class: "gp-seg-btn",
          type: "button",
          role: "radio",
          dataset: { v },
          onclick: () => {
            const { ids } = pickedOf(section);
            setPick(section, ids, v);
            sync();
            onMode?.();
          },
        },
        label
      )
    );
    const note = el("p", { class: "gp-seg-note" });
    const seg = el("div", { class: "gp-seg", role: "radiogroup", "aria-label": "勾了好幾組時怎麼抽" }, thumb, ...btns);
    seg.addEventListener("keydown", e => {
      const index = btns.indexOf(e.target);
      if (index < 0) return;
      let next;
      if (["ArrowRight", "ArrowDown"].includes(e.key)) next = (index + 1) % btns.length;
      else if (["ArrowLeft", "ArrowUp"].includes(e.key)) next = (index + btns.length - 1) % btns.length;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = btns.length - 1;
      else return;
      e.preventDefault();
      btns[next].click();
      btns[next].focus();
    });
    const box = el("div", { class: "gp-mode", hidden: true }, el("span", { class: "gp-mode-label" }, "勾了好幾組時"), seg, note);
    let placed = false;
    const place = () => {
      const on = btns.find((b) => b.getAttribute("aria-checked") === "true");
      if (!on || !on.offsetWidth) return;
      thumb.style.width = `${on.offsetWidth}px`;
      thumb.style.transform = `translateX(${on.offsetLeft - 2}px)`;
      if (!placed) {
        placed = true;
        requestAnimationFrame(() => (thumb.dataset.ready = "true"));
      }
    };
    function sync() {
      const { ids, mode } = pickedOf(section);
      const show = ids.length > 1;
      if (show && box.hidden) {
        box.hidden = false;
        if (!reducedMotion()) box.animate([{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], { duration: DUR.medium, easing: css(CURVE.out) });
      } else if (!show) box.hidden = true;
      for (const b of btns) {
        b.setAttribute("aria-checked", b.dataset.v === mode ? "true" : "false");
        b.tabIndex = b.dataset.v === mode ? 0 : -1;
      }
      note.textContent = items.find(([v]) => v === mode)[2];
      swapIn(note, mode);
      requestAnimationFrame(place);
    }
    if (typeof ResizeObserver === "function") new ResizeObserver(() => place()).observe(seg);
    return { box, sync };
  }

  return { pill, paint, refresh };
}
