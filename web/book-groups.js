/**
 * 卡冊的群組書架（卡片群組，資料在 card-groups.js）：所有群組都看得到、改得到的地方。
 *
 * 書架：卡冊上方一排「疊起來的牌」，一組一疊（前三張牌的縮圖扇開、組名、張數），照段落排（長相｜服裝｜姿勢｜場景），
 *   每段尾巴一顆「＋」新增。點一疊：卡冊收成那組的牌（照舊的 FLIP 滑位），書架底下出現那組的標頭。
 * 標頭：組名（點了直接改）、張數、「加牌」、「在墨池用這組」、刪除（可復原）。
 * 加牌模式：卡冊列出那一段所有的牌，點一張蓋章加入、再點拿掉；牌上蓋著群組的章。完成就回到那組。
 * 牌的詳情：多一列「群組」，那張牌那一段的所有群組各一顆膠囊，亮的是已經在裡面，點了加入／拿掉。
 *
 * 用法：const shelf = mountBookGroups({ lib, assets, onChange, toMochi })
 *   shelf.active()  現在篩的群組（沒有是 null）；shelf.editing() 在加牌模式
 *   shelf.keep(card) 這張牌在不在現在的清單裡（群組模式；沒有群組模式回 null 照舊篩）
 *   shelf.has(tag)   這張牌在不在現在選的群組裡（蓋章用）
 *   shelf.toggle(card, node) 加牌模式點一張牌
 *   shelf.detailRow(card) 牌的詳情裡那一列
 *   shelf.clear()   回到全部（換花色時；回傳 false＝有一筆沒存到、還在這組）；shelf.openFromHash(hash)
 */
import { el, toast, undoToast, friendlyError } from "./ui.js";
import { cue, reducedMotion, DUR, CURVE, css, swapIn, enter, seat, refuse, heightChange, flipBy, dropAnimated, ghostOut } from "./motion.js";
import { loadGroups, cachedGroups, onGroupsChange, saveGroup, deleteGroup, GROUP_SECTIONS, CHARACTER_SECTION, groupsFailed, applyChange, keepChange, changeKept, dropChange, onGroupsLost } from "./card-groups.js";
import { keepTrying } from "./synced-list.js";
import { SECTION_ZH, SECTION_SUIT } from "./group-picks.js";
import { t as tr, english } from "./i18n.js";
import { groupSlotKey } from "./engine.js";
import { groupChips } from "./cards.js";

// 書架的段落：四段之外多一段角色（2026-12-03 角色群組；偏好角色在愛心那邊管，不在這裡）。
const BOOK_SECTIONS = [...GROUP_SECTIONS, CHARACTER_SECTION];
// 角色數「個」，牌數「張」
// 角色群組數的是角色：字典裡「{0} 個」是 items，英文版改用「位」那句（{0} characters）。
const unitOf = (g) => (g.section === CHARACTER_SECTION ? (english ? "位" : "個") : "張");

// 跟 card_groups.py 一樣：實際上不限（整類的牌全放進一組也放得下），以前是 120。
const MAX_TAGS = 5000;

const FOLD_KEY = "mochi.book.shelf.v1";
// "1" 收起、"0" 攤開；沒存過是 null（交給視窗寬度，或「一個群組都沒有」那一行）。
const storedFold = () => {
  try {
    const v = localStorage.getItem(FOLD_KEY);
    return v === "1" ? true : v === "0" ? false : null;
  } catch {
    return null;
  }
};

// 書架上次畫的樣子（組名、段落、牌）。開頁先照它畫，清單讀回來有變才換：
// 以前清單還沒回來就畫成「0 組」（說明＋五顆 ＋），讀回來才換成一疊疊的群組，閃一下；
// 等讀回來才畫的話，書架晚一步插進來，把已經在淡入的工具列和牌往下推（2026-12-03 實測）。
const SNAP_KEY = "mochi.book.shelfSnap.v1";
const shelfSnap = () => {
  try {
    const v = JSON.parse(localStorage.getItem(SNAP_KEY) || "null");
    return Array.isArray(v) ? v.filter((g) => g && typeof g.id === "string" && Array.isArray(g.tags)) : null;
  } catch {
    return null;
  }
};

/** 這台記過書架的樣子（shelfSnap）：開頁可以先照它畫，不必等群組清單。 */
export const knowsShelf = () => shelfSnap() !== null;

/**
 * 沒存過：手機先收著（四段直排會把牌推出第一屏），電腦攤開。
 * 清單已經讀回來、而且一個群組都沒有：收成一行。清單還沒回來時不收，
 * 免得有群組的書架先被收成「建立第一組」。
 */
function desiredFold(count) {
  const stored = storedFold();
  if (stored !== null) return stored;
  if ((cachedGroups() !== null || shelfSnap()) && count === 0) return true;
  try {
    return matchMedia("(max-width: 34rem)").matches;
  } catch {
    return false;
  }
}

export function mountBookGroups({ lib, assets, onChange, toMochi, visible, data }) {
  const shelf = document.getElementById("book-shelf");
  const head = document.getElementById("book-shelf-head");
  let activeId = "";
  let editing = false;
  // 看一組時，標頭的小分類籤挑的那一格（只看這組裡那一格的牌）；空字串是整組。
  let sub = "";
  let saving = Promise.resolve();
  let saveError = null;
  const pending = [];
  // 「儲存中…」存超過 SLOW_SAVE_MS 才露出來：本機一筆十幾毫秒就存好，以前每點一張牌標頭就
  // 「已儲存 → 儲存中… → 已儲存」跳一次（2026-11-22 專案主：上方還是會閃）。慢網路照樣看得到在存。
  const SLOW_SAVE_MS = 400;
  let slowSave = false;
  let slowTimer = 0;
  let folded = desiredFold(0);
  // 加牌時浮在畫面底下的「完成」：手機上工具列不黏，捲到多下面都按得到。
  const float = el("button", { class: "btn btn-primary bsh-float pressable", type: "button", hidden: true, onclick: () => setEditing(false) });
  document.body.append(float);

  // 回應只更新底稿，尚未完成的操作疊在上面，舊回應不會抹掉新蓋的章。
  const groups = () => (cachedGroups() || []).map(g => pending.filter(p => p.id === g.id).reduce((cur, p) => p.change(cur), g));
  const active = () => (activeId && groups().find((g) => g.id === activeId)) || null;
  // 角色牌在詞庫裡是 subject 段、group character：書架上自成一段
  const sectionOf = (card) => (card?.item?.group === "character" ? CHARACTER_SECTION : card?.item?.section);
  const zhOf = (t) => lib.byTag.get(t)?.zh || t;
  const errorText = err => {
    const names = (err.bad || []).slice(0, 3).map(t => english ? t.replaceAll("_", " ") : zhOf(t)).join(english ? ", " : "、");
    return friendlyError(err) + (names ? `：${names}` + (err.bad.length > 3 ? ` ${tr(`等 ${err.bad.length} 張`)}` : "") : "");
  };
  const nextName = section => {
    const names = new Set(groups().filter(g => g.section === section).map(g => g.name));
    for (let n = 0; ; n++) {
      const suffix = String.fromCharCode(65 + n % 26) + (n < 26 ? "" : Math.floor(n / 26) + 1);
      const name = `${tr(SECTION_ZH[section])} ${suffix}`;
      if (!names.has(name)) return name;
    }
  };
  async function waitSaved() {
    try {
      // 等待期間仍可繼續加牌，必須等到最後一次排隊的操作。
      let last;
      do {
        last = saving;
        try { await last; }
        catch (err) { if (pending.length || saveError) throw err; }
      } while (last !== saving);
      if (saveError) throw saveError;
      return true;
    } catch { return false; }
  }

  /**
   * 換組、刪除這些要等前面的存完才能做。存不進去就說為什麼、給「重試」：以前什麼都不說，
   * 在牌的詳情裡存失敗一次，之後書架上每一組、＋、刪除點了都沒反應（2026-12-24）。
   */
  const retryAction = () => ({ action: { label: "重試", run: retry } });
  async function readyFor(from) {
    if (await waitSaved()) return true;
    refuse(from);
    toast("上次改的群組還沒存到：先按「重試」", retryAction());
    return false;
  }
  /**
   * 開頁時沒讀到群組（伺服器剛重開、斷線）：點的當下再讀一次，還是讀不到就說清楚、給「重試」。
   * 書架是照上次的樣子先畫的，以前點了每一組都沒反應，要重新整理才好。
   */
  async function haveGroups(from, again) {
    if (cachedGroups() !== null) return true;
    const slow = setTimeout(() => toast("讀取群組…"), SLOW_SAVE_MS);
    await loadGroups();
    clearTimeout(slow);
    if (cachedGroups() !== null) return true;
    refuse(from);
    toast("讀不到群組：網路斷了，或伺服器沒開", { action: { label: "重試", run: again } });
    return false;
  }
  const reload = async (from) => (await haveGroups(from, () => reload())) && toast("群組讀到了");

  // keepScroll：只是存好了（加牌模式每點一張就存一次），牌還是同一批，不要捲回頂端。
  // 2026-11-20 專案主：加牌時每選一張就跳到最上面，很不好用。
  // 現在畫面上這一組的牌。別的裝置改了內容才重畫牌格；自己這台還在存的那一筆不要在這裡再畫一次。
  let shownSig = "";
  const groupSig = (g) => (g ? `${g.id}\0${editing ? 1 : 0}\0${g.tags.join("\0")}` : "");
  function changed({ grid = true, keepScroll = false } = {}) {
    if (!pending.length) {
      slowSave = false;
      clearTimeout(slowTimer);
      slowTimer = 0;
    }
    renderShelf();
    renderHead();
    if (grid) {
      shownSig = groupSig(active());
      onChange({ keepScroll });
    }
  }

  /** 一疊牌：前三張的縮圖扇開；沒有縮圖的那張用花色底寫字。 */
  function stack(g) {
    const tags = g.tags.slice(0, 3);
    const leaves = tags.length
      ? tags.map((t, i) => {
          const src = assets.art(t);
          return el(
            "span",
            { class: "bs-leaf", style: `--i: ${i}; --n: ${tags.length}` },
            src ? el("img", { src, alt: "", loading: "lazy", decoding: "async" }) : el("span", { class: "bs-leaf-zh", dataset: { noI18n: "" } }, zhOf(t).slice(0, 4))
          );
        })
      : [el("span", { class: "bs-leaf bs-leaf-empty", style: "--i: 0; --n: 1" }, "空")];
    return el("span", { class: "bs-stack", "aria-hidden": "true" }, leaves);
  }

  const leavesOf = (g) => g.tags.slice(0, 3).join("\n");
  // 只列前幾張：群組可以放幾百張，以前全列出來，提示框跟畫面一樣高（243 張 845px，2027-01-01）。
  const TITLE_MAX = 12;
  const tileTitle = (g) => {
    if (!g.tags.length) return "空的群組";
    const names = g.tags.slice(0, TITLE_MAX).map((t) => (english ? t.replaceAll("_", " ") : zhOf(t))).join(english ? ", " : "、");
    return g.tags.length > TITLE_MAX ? `${names} ${tr(`等 ${g.tags.length} ${unitOf(g)}`)}` : names;
  };

  function tile(g) {
    const on = g.id === activeId;
    return el(
      "button",
      {
        class: "bs-tile pressable",
        type: "button",
        // leaves：這一疊扇開的是哪三張（patchShelf 比對，變了才換縮圖）。
        dataset: { suit: SECTION_SUIT[g.section], id: g.id, leaves: leavesOf(g) },
        "aria-pressed": on ? "true" : "false",
        title: tileTitle(g),
        onclick: (e) => pick(g.id === activeId ? "" : g.id, e.currentTarget),
      },
      stack(g),
      el("span", { class: "bs-name", dataset: { noI18n: "" } }, g.name),
      // 名字和張數中間的空白：grid 裡看不出來，讀屏才不會念成「長相 A20 cards」。
      " ",
      el("span", { class: "bs-count" }, `${g.tags.length} ${unitOf(g)}`)
    );
  }

  /**
   * 架子的樣子沒變（組數、組名、收合、選中的那組都一樣）：只換每一疊的張數和滑鼠提示，扇開的前三張變了才換那一疊的縮圖。
   * 以前加牌每點一張，整個架子重做三次（點下去、伺服器回來、存好）：縮圖是新的 <img>，要重新解碼，
   * 上方那排會白一下（2026-11-22 專案主：群組加牌上方還是會閃）。
   */
  let shelfSig = "";
  // 架上有哪幾組、照什麼順序：變了（新增、刪除、別台改的）其他格才要滑過去，只是換選中的那組不演。
  let shelfOrder = null;
  let slideUntil = 0;
  const SHELF_ITEMS = ".bs-tile, .bs-new, .bs-lane-label, .bs-chip";
  const shelfKey = (n) => n.dataset.id || n.dataset.at;

  /** 放不下、要橫捲的那幾排：捲得過去的那一頭淡出（groups.css 讀 data-more），看得出後面還有。放得下的不裁切。 */
  const SCROLL_ROWS = ".bs-lane-row, .bs-compact";
  function syncEdges() {
    if (!edgeWatch) return;
    const rows = [...shelf.querySelectorAll(SCROLL_ROWS)].map((row) => [row, row.scrollWidth - row.clientWidth, row.scrollLeft]);
    for (const [row, max, left] of rows) {
      row.dataset.scroll = max > 2 ? "true" : "false";
      row.dataset.more = max > 2 ? [left > 2 && "left", left < max - 2 && "right"].filter(Boolean).join(" ") : "";
    }
  }
  let edgeWidth = 0;
  const edgeWatch = shelf && typeof ResizeObserver === "function"
    ? new ResizeObserver(() => {
        if (edgeWidth === shelf.clientWidth) return;
        edgeWidth = shelf.clientWidth;
        syncEdges();
      })
    : null;
  edgeWatch?.observe(shelf);
  if (edgeWatch) shelf.addEventListener("scroll", syncEdges, { capture: true, passive: true });

  function patchShelf(all) {
    for (const g of all) {
      const t = shelf.querySelector(`.bs-tile[data-id="${CSS.escape(g.id)}"]`);
      if (!t) continue;
      const title = tileTitle(g);
      if (t.title !== title && t.title !== tr(title)) t.title = title;
      const count = t.querySelector(".bs-count");
      const n = `${g.tags.length} ${unitOf(g)}`;
      // 英文版畫面上是翻過的字：比對要過 t()，不然每次都重寫一次。
      if (count && count.textContent !== tr(n)) {
        count.textContent = n;
        cue(count);
      }
      const leaves = leavesOf(g);
      if (t.dataset.leaves !== leaves) {
        t.dataset.leaves = leaves;
        const next = stack(g);
        t.querySelector(".bs-stack")?.replaceWith(next);
        cue(next);
      }
    }
  }

  function renderShelf({ animate = false } = {}) {
    if (!shelf) return;
    const loaded = cachedGroups() !== null;
    const all = loaded ? groups() : shelfSnap() || [];
    // 這台沒記過書架的樣子、也讀不到：說讀不到，不要畫成「一個群組都沒有」。
    const unread = groupsFailed() && !all.length;
    if (loaded) {
      try {
        localStorage.setItem(SNAP_KEY, JSON.stringify(all.map(({ id, section, name, tags }) => ({ id, section, name, tags }))));
      } catch {
        /* 存不了：下次開頁照舊等清單 */
      }
    }
    // 人剛按的那一下用記憶裡的收合（存檔失敗也要在這一頁生效）。其餘重畫再跟存檔、群組數對一次。
    if (!animate) folded = desiredFold(all.length);
    const sig = JSON.stringify([folded, activeId, english, unread, all.map((g) => [g.id, g.section, g.name])]);
    if (!animate && sig === shelfSig && !shelf.hidden && shelf.childElementCount) return patchShelf(all), paintShelfSave();
    shelfSig = sig;
    // 人按了展開／收起、或架上多一組少一組才演：高度慢慢變，其他格滑到新位置。讀清單、換選中的那組不演。
    const order = BOOK_SECTIONS.map((s) => all.filter((g) => g.section === s).map((g) => g.id).join()).join("|");
    const moved = !animate && shelfOrder !== null && order !== shelfOrder && !shelf.hidden && !reducedMotion() && !("booting" in document.documentElement.dataset);
    shelfOrder = order;
    const grow = animate || moved ? heightChange(shelf) : null;
    if (unread) {
      shelf.dataset.emptyLine = "true";
      shelf.dataset.folded = "true";
      shelf.hidden = false;
      shelf.replaceChildren(el("button", { class: "bs-empty pressable", type: "button", onclick: (e) => reload(e.currentTarget) }, el("b", {}, "群組"), " · 讀不到，按這裡重試"));
      grow?.done();
      return;
    }
    if (!all.length && folded) {
      shelf.dataset.emptyLine = "true";
      shelf.dataset.folded = "true";
      shelf.hidden = false;
      shelf.replaceChildren(
        el(
          "button",
          {
            class: "bs-empty pressable",
            type: "button",
            onclick: () => {
              try {
                localStorage.setItem(FOLD_KEY, "0");
              } catch {
                /* 存不了就只記在這一頁 */
              }
              folded = false;
              renderShelf({ animate: true });
            },
          },
          el("b", {}, "群組"),
          " · 建立第一組"
        )
      );
      grow?.done();
      return;
    }
    delete shelf.dataset.emptyLine;
    const lanes = BOOK_SECTIONS.map((section) => {
      const mine = all.filter((g) => g.section === section);
      return el(
        "div",
        { class: "bs-lane", dataset: { suit: SECTION_SUIT[section] } },
        el("span", { class: "bs-lane-label", dataset: { at: "label:" + section } }, SECTION_ZH[section]),
        el(
          "div",
          { class: "bs-lane-row" },
          ...mine.map(tile),
          el(
            "button",
            { class: "bs-new pressable", type: "button", dataset: { at: "new:" + section }, "aria-label": `新增${SECTION_ZH[section]}群組`, title: `新增${SECTION_ZH[section]}群組`, onclick: (e) => create(section, e.currentTarget) },
            el("span", { "aria-hidden": "true" }, "＋")
          )
        )
      );
    });
    const intro = all.length
      ? null
      : el("p", { class: "bs-intro" }, "卡片群組：長相、服裝、姿勢、場景、角色各自可以建好幾組牌，墨池抽牌時選要從哪幾組抽。按「＋」建一組，再點牌加進去。");
    const fold = el(
      "button",
      {
        class: "bs-fold pressable",
        type: "button",
        "aria-expanded": folded ? "false" : "true",
        onclick: () => {
          folded = !folded;
          try {
            localStorage.setItem(FOLD_KEY, folded ? "1" : "0");
          } catch {
            /* 存不了就只記在這一頁 */
          }
          renderShelf({ animate: true });
        },
      },
      folded ? "展開" : "收起"
    );
    // 收著：一排小籤（組名），點了一樣打開那組；攤開才是一疊一疊的牌。
    // 人按了展開／收起：要收走的那一排（攤開的一疊疊、或收著的小籤）淡出（殘影），不是一格換掉（2026-11-21）。
    const leaving = animate && !reducedMotion() ? ghostOut(shelf, folded ? ":scope > .bs-lanes, :scope > .bs-intro" : ":scope > .bs-compact") : null;
    const compact = el(
      "div",
      { class: "bs-compact" },
      // 跟攤開時同一個順序（照段落），不是建立的先後。
      ...BOOK_SECTIONS.flatMap((s) => all.filter((g) => g.section === s)).map((g) =>
        el(
          "button",
          { class: "bs-chip pressable", type: "button", dataset: { suit: SECTION_SUIT[g.section], id: g.id }, "aria-pressed": g.id === activeId ? "true" : "false", onclick: (e) => pick(g.id === activeId ? "" : g.id, e.currentTarget) },
          el("span", { dataset: { noI18n: "" } }, g.name)
        )
      )
    );
    // 整個重做時橫捲到哪裡要留著，不然點了後面那組就彈回開頭。
    const rowAt = (row) => row.closest(".bs-lane")?.dataset.suit || "compact";
    const scrolled = edgeWatch ? new Map([...shelf.querySelectorAll(SCROLL_ROWS)].map((row) => [rowAt(row), row.scrollLeft])) : null;
    const gone = moved ? ghostOut(shelf, ".bs-tile, .bs-chip", { key: shelfKey, onlyGone: true }) : null;
    const build = () => shelf.replaceChildren(
      ...[
        el("div", { class: "bs-title" }, el("b", {}, "群組"), " ", el("span", { class: "bs-sub" }, all.length ? `${all.length} 組` : ""), " ", fold),
        folded ? null : intro,
        folded ? (all.length ? compact : null) : el("div", { class: "bs-lanes" }, lanes),
      ].filter(Boolean)
    );
    const fill = () => {
      build();
      shelf.dataset.folded = folded ? "true" : "false";
      shelf.hidden = false;
      syncEdges();
      if (!scrolled) return;
      for (const row of shelf.querySelectorAll(SCROLL_ROWS)) row.scrollLeft = scrolled.get(rowAt(row)) || 0;
      syncEdges();
    };
    // 建好一組會連畫兩次（清單變了、接著選中它）：第二次還在滑的，從滑到一半的位置接著滑。
    const now = Date.now();
    if (moved) slideUntil = now + DUR.medium;
    if (now < slideUntil && !animate && !reducedMotion()) flipBy(shelf, SHELF_ITEMS, shelfKey, fill);
    else fill();
    gone?.done();
    paintShelfSave();
    if (animate && !folded && !reducedMotion()) shelf.querySelector(".bs-lanes")?.animate([{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], { duration: DUR.medium, easing: css(CURVE.out) });
    if (animate && folded && !reducedMotion()) shelf.querySelector(".bs-compact")?.animate([{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { duration: DUR.medium, delay: DUR.micro, easing: css(CURVE.out), fill: "backwards" });
    leaving?.done();
    grow?.done();
  }

  /** 沒在看任何一組時標頭收著：存失敗的「重試」改放書架標題旁（在牌的詳情裡存失敗，關掉詳情就看得到）。只加減這一顆，架子不重做。 */
  function paintShelfSave() {
    const title = shelf?.querySelector(".bs-title");
    const old = title?.querySelector(".bsh-save");
    if (!title || !!old === (!!saveError && !active())) return;
    if (old) return old.remove();
    title.querySelector(".bs-fold")?.before(
      el("button", { class: "bsh-save", type: "button", title: errorText(saveError), onclick: retry }, "存檔失敗 · 重試")
    );
  }

  function renderHead() {
    if (!head) return;
    const g = active();
    if (!g) {
      // 不看這組了：標頭收矮、淡出，底下的花色列和牌跟著滑上來；以前一格不見，整片跳 185px（2027-01-01）。
      if (!head.hidden && !reducedMotion()) foldHeadAway();
      head.hidden = true;
      head.replaceChildren();
      float.hidden = true;
      document.documentElement.removeAttribute("data-book-group");
      head._key = "";
      return;
    }
    float.hidden = !editing;
    const floatText = `完成 · ${g.tags.length} ${unitOf(g)}`;
    if (float.textContent !== tr(floatText)) float.textContent = floatText;
    document.documentElement.dataset.bookGroup = editing ? "edit" : "view";
    const name = el("input", {
      class: "bsh-name",
      type: "text",
      maxlength: "40",
      value: g.name,
      // 名字是使用者的，整格標了 noI18n，標籤要自己翻。
      "aria-label": tr("群組名字（直接改）"),
      dataset: { noI18n: "" },
    });
    const rename = () => {
      const v = name.value.trim();
      if (!v || v === g.name) return (name.value = g.name);
      write(g.id, { rename: v }, "改好名字了").catch(() => {});
    };
    name.addEventListener("change", rename);
    name.addEventListener("keydown", (e) => {
      if (e.key === "Enter") name.blur();
      if (e.key === "Escape") {
        name.value = g.name;
        name.blur();
      }
    });
    const count = el("span", { class: "bsh-count" }, `${SECTION_ZH[g.section]} · ${g.tags.length} ${unitOf(g)}`);
    const edit = el(
      "button",
      { class: editing ? "btn btn-primary bsh-edit" : "btn bsh-edit", type: "button", onclick: () => setEditing(!editing) },
      editing ? "完成" : "加牌"
    );
    const use = el(
      "button",
      {
        class: "btn btn-ghost",
        type: "button",
        title: `墨池的${SECTION_ZH[g.section]}勾上這組（原本勾的照留），然後換到墨池`,
        // 剛點進去的牌還在存：等存完再換頁，墨池讀到的才是最新的那組。
        onclick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          if (await readyFor(btn)) {
            const current = active();
            if (current?.id === g.id) toMochi(current);
          }
          btn.disabled = false;
        },
      },
      "在墨池用這組"
    );
    const del = el("button", { class: "btn btn-ghost bsh-del", type: "button", onclick: () => remove(g) }, "刪除");
    const close = el("button", { class: "bsh-close pressable", type: "button", "aria-label": "回到全部的牌", title: "回到全部的牌", onclick: () => pick("") }, "✕");
    // 組員被分級、性別篩掉的：照樣不畫（分級是看圖的選擇），但說一聲有幾張收起來。
    const hidden = g.tags.filter((t) => {
      const c = lib.byTag.get(t);
      return !c || !visible(c);
    }).length;
    const hint = editing
      ? el("p", { class: "bsh-hint" }, `點${SECTION_ZH[g.section]}的牌加進「${g.name}」，再點一次拿掉。`)
      : g.tags.length
        ? null
        : el("p", { class: "bsh-hint" }, "這組還是空的：按「加牌」挑幾張進來。");
    // 這組管哪幾格：有互斥的照互斥那一格算（披髮跟雙馬尾都佔「髮型」，一張圖只會有一個），
    // 其他格子照常抽。字盒上的細分類跟這個不一定一樣，寫出來免得以為只加了一個小細節。
    const slots = [];
    const seen = new Set();
    for (const t of g.tags) {
      const it = lib.byTag.get(t)?.item;
      if (!it) continue;
      const key = groupSlotKey(it);
      if (seen.has(key)) continue;
      seen.add(key);
      const zh = it.mutex ? data?.groupZh?.[it.group] || data?.groupZh?.[it.sub] : data?.groupZh?.[it.sub] || data?.groupZh?.[it.group];
      if (zh && !slots.includes(zh)) slots.push(zh);
    }
    // 角色沒有「格子」：抽角色是照人物的性別從勾的組裡挑，不寫「管的格子…其他照常抽」
    const slotNote = slots.length && g.section !== CHARACTER_SECTION
      ? el("p", { class: "bsh-hint bsh-slots" }, el("span", {}, "管的格子："), ...slots.flatMap((z, i) => [i ? (english ? ", " : "、") : null, el("b", {}, z)]), el("span", {}, "（其他照常抽）"))
      : null;
    // 這一段所有的小分類（跟卡冊的小分類籤同一套），一格一顆：這組有放牌的亮著、寫張數，點了只看那一格；
    // 沒放的劃掉 ——那幾格抽牌時照常從整個詞庫抽。加牌時籤在工具列那一排（點了只看那一格的牌）。
    const subRow = editing ? null : subChips(g);
    const hiddenNote = hidden && !editing ? el("p", { class: "bsh-hint bsh-hidden" }, `${hidden} 張被目前的分級、性別收起來了`) : null;
    // 存檔狀態只在加牌時、或還在存／存失敗時露出來：平常看一組不必一直掛著「已儲存」。
    // 「儲存中…」存超過 SLOW_SAVE_MS 才寫（slowSave），存得快就一直是「已儲存」。
    const savingNow = pending.length > 0 && slowSave;
    const status = !editing && !saveError && !savingNow ? null : el("button", {
      class: "bsh-save", type: "button", disabled: !saveError,
      "aria-live": "polite", title: saveError ? errorText(saveError) : "", onclick: retry,
    }, saveError ? "存檔失敗 · 重試" : savingNow ? "儲存中…" : "已儲存");
    const row = el("div", { class: "bsh-row", dataset: { suit: SECTION_SUIT[g.section] } }, name, count, status, el("span", { class: "bsh-acts" }, edit, use, del, close));
    const parts = [row, subRow, slotNote, hint, hiddenNote].filter(Boolean);
    const key = JSON.stringify([g.id, g.name, editing, english]);
    if (head._key === key && !head.hidden && patchHead(parts)) return;
    head._key = key;
    for (const p of parts) signPart(p);
    // 標頭出現、換一組、進出加牌：高度慢慢變，底下的花色列和牌被它推著走，不是一格跳過去。
    const opening = head.hidden;
    const grow = opening ? null : heightChange(head);
    head.replaceChildren(...parts);
    head.hidden = false;
    head.dataset.suit = SECTION_SUIT[g.section];
    grow?.done();
    if (opening && !reducedMotion() && !("booting" in document.documentElement.dataset)) {
      headShell?.();
      slideHead(head, true);
    }
    swapIn(head, g.id + (editing ? ":e" : ""), { firstToo: true });
  }

  /**
   * 標頭攤開（open）、收掉：在版面裡長高、收矮，下面的東西自然跟著走。外層格線的間隔由下一排的負上緣抵掉
   * （標頭自己的負留白抵不掉：格線的列高最小是 0），不然一開始或最後會跳 12px。
   */
  function slideHead(node, open) {
    const cs = getComputedStyle(node);
    const gap = parseFloat(getComputedStyle(node.parentElement).rowGap) || 0;
    let next = node.nextElementSibling;
    while (next && !next.offsetHeight) next = next.nextElementSibling;
    const full = { height: node.offsetHeight + "px", paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, marginTop: cs.marginTop, marginBottom: cs.marginBottom, borderTopWidth: cs.borderTopWidth, borderBottomWidth: cs.borderBottomWidth, opacity: 1, overflow: "hidden" };
    const none = { height: "0px", paddingTop: "0px", paddingBottom: "0px", marginTop: "0px", marginBottom: "0px", borderTopWidth: "0px", borderBottomWidth: "0px", opacity: 0, overflow: "hidden" };
    const timing = { duration: DUR.medium, easing: css(CURVE.out), fill: open ? "none" : "forwards" };
    const shut = { marginTop: `${-gap}px` };
    const rest = { marginTop: "0px" };
    // 下一排的抵銷演完就放掉（收掉時跟殼同一刻拿掉，版面不變）。
    const pull = next?.animate(open ? [shut, rest] : [rest, shut], timing);
    const a = node.animate(open ? [none, full] : [full, none], timing);
    return { a, release: () => pull?.cancel() };
  }

  /** 收掉標頭：內容搬進一塊佔位子的殼，在版面裡從原本的高度收到 0（下面的東西自然跟著走），演完拿掉。 */
  let headShell = null;
  function foldHeadAway() {
    const shell = el("div", { class: "book-shelf-head", "aria-hidden": "true", dataset: { suit: head.dataset.suit || "" } });
    shell.inert = true;
    shell.append(...head.childNodes);
    head.after(shell);
    const { a, release } = slideHead(shell, false);
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      release();
      dropAnimated(shell);
    };
    a.onfinish = a.oncancel = end;
    setTimeout(end, DUR.medium + 200);
    // 收到一半又打開：新的標頭從頭長，舊殼先讓開，兩塊不要同時佔高度。
    headShell?.();
    headShell = end;
  }

  // 每一塊記下剛做出來（還沒翻譯）時的樣子：英文版畫面上是翻過的字，拿這個比才知道內容有沒有變。
  // 第一排只記會變的張數、存檔字樣（名字欄、按鈕不換）；其他每一塊整塊記。
  function signPart(node) {
    const targets = node.classList.contains("bsh-row") ? node.querySelectorAll(".bsh-count, .bsh-save") : [node];
    for (const n of targets) n.dataset.sig = n.outerHTML;
  }

  /**
   * 標頭還是這一組、同一個模式（加牌／看）：只換內容真的變了的那幾塊（張數、存檔字樣、管的格子、提示）。
   * 名字欄和按鈕留著。以前加牌每點一張，整個標頭重做三次，存檔字樣「已儲存 → 儲存中… → 已儲存」跟著跳。
   * 有一塊出現或消失（例如被分級收起來的那行）就回 false，整個重做。
   */
  function patchHead(parts) {
    const old = [...head.children];
    if (old.length !== parts.length || parts.some((p, i) => p.className !== old[i].className)) return false;
    const [row, ...rest] = parts;
    const oldRow = old[0];
    // a：畫面上那一塊（data-sig 是它剛做出來時的樣子）；b：剛做的新的一塊。一樣就留著舊的。
    const swap = (a, b) => {
      const sig = b.outerHTML;
      if (a.dataset.sig === sig) return;
      b.dataset.sig = sig;
      a.replaceWith(b);
    };
    const count = row.querySelector(".bsh-count");
    const oldCount = oldRow.querySelector(".bsh-count");
    if (count && oldCount) swap(oldCount, count);
    const status = row.querySelector(".bsh-save");
    const oldStatus = oldRow.querySelector(".bsh-save");
    if (status && oldStatus) swap(oldStatus, status);
    else if (oldStatus) oldStatus.remove();
    else if (status) {
      status.dataset.sig = status.outerHTML;
      oldRow.querySelector(".bsh-acts")?.before(status);
    }
    rest.forEach((p, i) => swap(old[i + 1], p));
    return true;
  }

  /** 標頭裡的小分類籤：這一段所有的小分類，這組有的亮、沒有的劃掉。 */
  function subChips(g) {
    // 角色只有一個小分類（角色）：籤只會有一顆，不畫
    if (g.section === CHARACTER_SECTION) return null;
    const all = lib.cards.filter((c) => c.item?.section === g.section && !c.custom && visible(c));
    const runs = groupChips(all);
    const inGroup = new Map();
    for (const t of g.tags) {
      const c = lib.byTag.get(t);
      if (c) inGroup.set(c.group, (inGroup.get(c.group) || 0) + 1);
    }
    if (sub && !inGroup.has(sub)) sub = "";
    const chip = (i) => {
      const n = inGroup.get(i.g) || 0;
      return el(
        "button",
        {
          class: "bsh-sub pressable",
          type: "button",
          dataset: { has: n ? "true" : "false" },
          "aria-pressed": n && sub === i.g ? "true" : "false",
          disabled: n ? null : true,
          title: n ? `只看這組裡「${i.zh}」的 ${n} 張` : `這組沒有「${i.zh}」：抽牌時照常抽`,
          onclick: () => {
            sub = sub === i.g ? "" : i.g;
            renderHead();
            onChange();
          },
        },
        i.short,
        n ? el("b", { class: "bsh-sub-n" }, String(n)) : null
      );
    };
    const parts = runs.map((r) =>
      r.fam
        ? el("span", { class: "bsh-sub-run" }, el("span", { class: "bsh-sub-fam" }, r.fam), ...r.items.map(chip))
        : chip(r.items[0])
    );
    return el(
      "div",
      { class: "bsh-subs", role: "group", "aria-label": "這組有哪些小分類" },
      el("button", { class: "bsh-sub pressable", type: "button", dataset: { has: "true" }, "aria-pressed": sub ? "false" : "true", onclick: () => ((sub = ""), renderHead(), onChange()) }, "整組", el("b", { class: "bsh-sub-n" }, String(g.tags.length))),
      ...parts
    );
  }

  /**
   * 點開、新增一組之後，標頭（名字、加牌）在畫面底下就捲過去。
   * 手機書架攤開時標頭在一屏半以外：以前只有那一格變色，看起來像沒反應。已經看得到就不動（電腦幾乎都是）。
   */
  function revealHead() {
    if (!activeId || !head || head.hidden) return;
    const r = head.getBoundingClientRect();
    if (!(r.bottom > innerHeight)) return;
    // 手機的頂欄往下捲就收走（motion.js 的 watchMastPeek，同一個寬度）；寬一點的一直黏著，要讓開。
    const mast = document.querySelector(".mast");
    const top = mast && !matchMedia("(max-width: 44rem)").matches && getComputedStyle(mast).position === "sticky" ? mast.offsetHeight : 0;
    scrollTo({ top: scrollY + r.top - top - 8, behavior: reducedMotion() ? "auto" : "smooth" });
  }

  async function pick(id, from) {
    if (!(await haveGroups(from, () => pick(id)))) return;
    if (!(await readyFor(from))) return;
    // 書架是照上次的樣子畫的，那組可能已經在別的地方刪掉了。
    if (id && !groups().some((g) => g.id === id)) return toast("這個群組已經在別的地方刪掉了");
    activeId = id;
    editing = false;
    sub = "";
    changed();
    const sel = shelf?.querySelector(`.bs-tile[data-id="${CSS.escape(id)}"]`);
    if (sel) seat(sel);
    if (from && document.activeElement === from) sel?.focus({ preventScroll: true });
    revealHead();
  }

  async function setEditing(on) {
    if (!on && !(await readyFor())) return;
    editing = on;
    sub = "";
    changed();
    // 剛進加牌模式：畫面上已在組裡的牌一起蓋一次章（之後重排不再重蓋）。
    if (on && typeof document.querySelectorAll === "function") for (const cell of document.querySelectorAll('#book-grid .book-cell[data-ingroup="true"]')) freshStamp(cell);
  }

  /** 這一格的章要演蓋下去那一下：標一下，播完拿掉（groups.css 只給標著的播）。 */
  function freshStamp(cell) {
    cell.dataset.stamp = "fresh";
    clearTimeout(cell._stampT);
    cell._stampT = setTimeout(() => {
      if (cell.dataset.stamp === "fresh") delete cell.dataset.stamp;
    }, DUR.medium + 120);
  }

  /**
   * 改一組。op 是改了什麼（card-groups.js 的 applyChange：{ tag, on } 加／拿掉一張，{ rename } 改名），不是整份。
   * 先記在這個瀏覽器（keepChange）：還沒輪到就換房間、關掉，下一頁會補送，牌不會不見。
   * 依序送，而且每一筆在送出那一刻才從最新的清單算 —— 連點好幾張牌時，第二筆不會拿第一筆存好之前的舊版去存。
   */
  function write(id, op, done) {
    const g = groups().find((x) => x.id === id);
    const entry = { id, change: (cur) => applyChange(cur, op), done, kept: g ? keepChange(g, op) : "" };
    pending.push(entry);
    // 前面有一筆沒存到：這筆先排著、不會送出去，要說一聲（重試時一起存）。
    if (saveError) toast("上次改的群組還沒存到，這次的先記著：按「重試」一起存", retryAction());
    if (!slowTimer && !slowSave)
      slowTimer = setTimeout(() => {
        slowTimer = 0;
        if (!pending.length) return;
        slowSave = true;
        renderHead();
      }, SLOW_SAVE_MS);
    saving = saving.catch(() => {}).then(() => {
      if (saveError) throw saveError;
      return send(entry);
    });
    saving.catch(() => {});
    changed({ grid: false });
    return saving;
  }

  /** 別台剛改過（409）：card-groups.js 已經讀回最新的那份，照新的再套一次。改的是「加這張」，不會蓋掉別台的。 */
  async function saveLatest(entry) {
    for (let tries = 0; ; tries++) {
      const cur = (cachedGroups() || []).find(g => g.id === entry.id);
      if (!cur) throw new Error("這個群組已經在別的地方刪掉了");
      try {
        return await saveGroup(entry.change(cur));
      } catch (err) {
        if (err.code !== "stale" || tries >= 5) throw err;
      }
    }
  }

  async function send(entry, quietly = false) {
    // 重試也可能已經送過這筆；等在佇列後面的工作不要重送。
    if (!pending.includes(entry)) return;
    try {
      // 記著的那一筆不在了：別頁已經補送到，或同一張後來又改了主意 —— 不照舊的重送。
      const moot = !changeKept(entry.kept);
      const g = moot ? null : await saveLatest(entry);
      pending.splice(pending.indexOf(entry), 1);
      dropChange(entry.kept);
      if (moot && !pending.some((p) => p.id === entry.id)) await loadGroups();
      if (entry.done && !moot) toast(entry.done);
      // 加牌模式裡存好這一組：牌格不用重畫 —— 顯示的是這一段所有的牌（跟組裡有誰無關），章在點下去那一下已經蓋好。
      // 以前每存一筆就整格重畫、工具列那排小分類籤淡出再重做：手機（CPU÷4）每點一張卡 100ms，上方那排閃一下。
      const quiet = editing && entry.id === activeId;
      changed({ keepScroll: true, grid: !quiet });
      // 牌格上的章就是這一組現在的樣子：記成已經畫過，之後讀清單（切回分頁）不會因為「沒畫過」再整格重畫。
      if (quiet) shownSig = groupSig(active());
      return g;
    } catch (err) {
      saveError = err;
      // 別台刪掉的組沒有重試對象，也不能讓失敗佇列擋住其他群組。
      if (!(cachedGroups() || []).some(g => g.id === entry.id)) {
        for (let i = pending.length - 1; i >= 0; i--) if (pending[i].id === entry.id) dropChange(pending.splice(i, 1)[0].kept);
        if (!pending.length) saveError = null;
      }
      // 自己再試的那幾次失敗不用每次都跳出來：「存檔失敗 · 重試」還掛著。
      if (!quietly || !saveError) toast(errorText(err), saveError ? retryAction() : undefined);
      changed({ keepScroll: true });
      autoRetry.later();
      throw err;
    }
  }

  function retry({ quietly = false } = {}) {
    saving = saving.catch(() => {}).then(async () => {
      if (quietly) {
        // 還連不上就先不動，「重試」不要一下消失一下又出現。
        try {
          await loadGroups({ strict: true });
        } catch {
          return autoRetry.later();
        }
      }
      saveError = null;
      changed({ grid: false });
      if (!quietly) await loadGroups();
      for (const entry of [...pending]) await send(entry, quietly);
      autoRetry.done();
    });
    saving.catch(() => {});
  }
  // 連不上、伺服器暫時出錯：隔幾秒、網路回來、切回這一頁自己再試。伺服器看過說不收的（4xx）再送也一樣，等人按。
  const autoRetry = keepTrying(() => retry({ quietly: true }), () => !!saveError && !(saveError.status >= 400 && saveError.status < 500));

  async function create(section, from) {
    // 沒讀到清單就不知道哪些名字用過了。
    if (!(await haveGroups(from, () => create(section)))) return;
    if (!(await readyFor(from))) return;
    const zh = SECTION_ZH[section];
    // 預設名字：段落＋A、B、C（英文版是 Appearance A）；建好就能在標頭直接改。
    const name = nextName(section);
    try {
      const g = await saveGroup({ name, section, tags: [] });
      activeId = g.id;
      editing = true;
      changed();
      const t = shelf?.querySelector(`.bs-tile[data-id="${CSS.escape(g.id)}"]`);
      // 那一段已經長到要橫捲：捲到剛建的這一組。
      const row = t?.closest(".bs-lane-row");
      if (row) row.scrollLeft = row.scrollWidth;
      if (t) enter(t);
      head?.querySelector(".bsh-name")?.select();
      revealHead();
      toast(`建好「${g.name}」：點${zh}的牌加進去，名字可以直接改`);
    } catch (err) {
      refuse(from);
      toast(errorText(err));
    }
  }

  async function remove(g) {
    if (!(await readyFor())) return;
    g = groups().find(cur => cur.id === g.id) || g;
    const before = { ...g };
    deleteGroup(g.id).then(
      () => {
        if (activeId === g.id) {
          activeId = "";
          editing = false;
        }
        changed();
        undoToast(`刪掉「${before.name}」`, async () => {
          const back = await saveGroup({ ...before, restore: true });
          activeId = back.id;
          changed();
          const t = shelf?.querySelector(`.bs-tile[data-id="${CSS.escape(back.id)}"]`);
          if (t) enter(t);
        });
      },
      (err) => toast(errorText(err))
    );
  }

  /** 加牌模式點一張牌：在群組裡就拿掉，不在就加進去。牌上的章跟著蓋上／掀掉。 */
  function toggle(card, node) {
    const g = active();
    if (!g || !editing) return false;
    if (sectionOf(card) !== g.section) {
      refuse(node);
      toast(`「${card.zh}」不是${SECTION_ZH[g.section]}的牌`);
      return true;
    }
    const had = g.tags.includes(card.tag);
    if (!had && g.tags.length >= MAX_TAGS) {
      refuse(node);
      toast(`一個群組最多 ${MAX_TAGS} 張`);
      return true;
    }
    // 先蓋章，待存操作會疊在伺服器底稿上。
    const cell = node?.closest?.(".book-cell");
    if (cell) {
      cell.dataset.ingroup = had ? "false" : "true";
      if (!had) freshStamp(cell);
      // 章是 CSS 畫的（groups.css：加牌模式裡 data-ingroup 的牌）；蓋上去的那一下牌也被壓一下。
      if (!had && !reducedMotion()) node.animate([{ transform: "scale(0.96)" }, { transform: "none" }], { duration: DUR.short, easing: css(CURVE.out) });
    }
    const tag = card.tag;
    write(g.id, { tag, on: !had }).catch(() => {});
    return true;
  }

  /** 牌的詳情裡的「群組」那一列。 */
  function detailRow(card) {
    const section = sectionOf(card);
    if (!BOOK_SECTIONS.includes(section) || card.banned || card.custom) return null;
    const box = el("div", { class: "bs-detail", dataset: { suit: SECTION_SUIT[section] } });
    const paint = () => {
      if (cachedGroups() === null) {
        // 還沒讀到：說在讀、或讀不到（可以重試），不要畫得像這一段沒有群組。
        const note = groupsFailed()
          ? el("button", { class: "bs-chip pressable", type: "button", onclick: async (e) => { if (await haveGroups(e.currentTarget, () => loadGroups())) paint(); } }, "讀不到群組 · 重試")
          : el("span", { class: "bs-detail-label" }, "讀取群組…");
        return box.replaceChildren(el("span", { class: "bs-detail-label" }, "群組"), note);
      }
      const mine = groups().filter((g) => g.section === section);
      box.replaceChildren(
        el("span", { class: "bs-detail-label" }, "群組"),
        ...mine.map((g) => {
          const on = g.tags.includes(card.tag);
          return el(
            "button",
            {
              class: "bs-chip pressable",
              type: "button",
              "aria-pressed": on ? "true" : "false",
              title: on ? `從「${g.name}」拿掉` : `加進「${g.name}」`,
              onclick: async (e) => {
                const btn = e.currentTarget;
                // 連點時 paint() 還沒重畫，閉包裡的 on 仍是上一格。跟加牌模式一樣，用現在的群組（含還沒送完的）重算。
                const now = groups().find((x) => x.id === g.id);
                const onNow = !!now?.tags.includes(card.tag);
                if (!onNow && (now?.tags.length || 0) >= MAX_TAGS) return refuse(btn), toast(`一個群組最多 ${MAX_TAGS} 張`);
                btn.setAttribute("aria-pressed", onNow ? "false" : "true");
                if (!reducedMotion()) btn.animate([{ transform: "scale(0.96)" }, { transform: "none" }], { duration: DUR.short, easing: css(CURVE.settle) });
                const tag = card.tag;
                try {
                  await write(g.id, { tag, on: !onNow }, onNow ? `從「${g.name}」拿掉了` : `加進「${g.name}」了`);
                  changed();
                } catch {
                  /* write 已經說了 */
                }
                paint();
              },
            },
            el("span", { dataset: { noI18n: "" } }, g.name)
          );
        }),
        el(
          "button",
          {
            class: "bs-chip bs-chip-new pressable",
            type: "button",
            onclick: async (e) => {
              try {
                const g = await saveGroup({ name: nextName(section), section, tags: [card.tag] });
                toast(`建好「${g.name}」，放進這張了`);
                changed();
                paint();
              } catch (err) {
                refuse(e.currentTarget);
                toast(errorText(err));
              }
            },
          },
          "＋ 新群組"
        )
      );
    };
    paint();
    if (cachedGroups() === null) {
      const stop = onGroupsChange(() => (stop(), paint()));
      loadGroups().then(() => cachedGroups() === null && paint());
    }
    return box;
  }

  /** 回到全部。回傳 false＝前面有一筆沒存到、這組還開著（已經跳提示）。 */
  async function clear() {
    if (!(await readyFor())) return false;
    if (!activeId) return true;
    activeId = "";
    editing = false;
    changed({ grid: false });
    return true;
  }

  /** #groups=feature（從墨池的面板來）：捲到書架、那一段沒有群組就直接建一組。#group=<id>：打開那一組。 */
  async function openFromHash(hash) {
    const m = /^#groups?=(.+)$/.exec(hash || "");
    if (!m) return false;
    history.replaceState(null, "", location.pathname + location.search);
    await loadGroups();
    if (cachedGroups() === null) toast("讀不到群組：網路斷了，或伺服器沒開", { action: { label: "重試", run: () => openFromHash(hash) } });
    const v = decodeURIComponent(m[1]);
    const byId = groups().find((g) => g.id === v);
    if (byId) await pick(byId.id);
    else changed({ grid: false });
    // 打開了某一組、標頭跟書架開頭擠不進同一屏（手機）：停在標頭，不要又捲回書架。
    const far = byId && head && !head.hidden && head.getBoundingClientRect().bottom - (shelf?.getBoundingClientRect().top || 0) > innerHeight;
    if (far) revealHead();
    else shelf?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
    const lane = BOOK_SECTIONS.includes(v) ? shelf?.querySelector(`.bs-lane[data-suit="${SECTION_SUIT[v]}"]`) : null;
    if (lane && !reducedMotion()) lane.animate([{ backgroundColor: "color-mix(in oklch, var(--gp-suit) 22%, transparent)" }, { backgroundColor: "transparent" }], { duration: DUR.breath, easing: css(CURVE.out) });
    return true;
  }

  onGroupsChange(() => {
    if (activeId && !active()) {
      activeId = "";
      editing = false;
      changed();
      return;
    }
    const g = active();
    const next = groupSig(g);
    // 自己按下的那筆還在佇列裡：send 收尾會 changed。這裡再畫一次，牌格會跳兩次。
    const external = !g || !pending.some((p) => p.id === g.id);
    renderShelf();
    renderHead();
    if (g && external && next !== shownSig) {
      shownSig = next;
      // 別的裝置改了這一組的牌：摘要已經會變，牌格也要跟著（FLIP，不把整頁拉回頂）。
      onChange({ keepScroll: true });
    }
  });
  onGroupsLost(({ name, count }) => toast(`「${name}」有 ${count} 筆改動沒存進去：這組可能已經在別的地方刪掉了`, { later: true }));
  // 清單已經在、或有上次的樣子（shelfSnap）：馬上畫。都沒有（第一次開卡冊）才等清單，不先畫一個「0 組」。
  // 讀回來 onGroupsChange 會畫（跟上次一樣就只換張數、縮圖）；讀不到（斷線）說讀不到，之後會自己再試。
  if (cachedGroups() !== null || shelfSnap()) renderShelf();
  loadGroups().then(() => {
    if (cachedGroups() === null) renderShelf();
  });
  // 記下書架多高，下次開頁先留好位子（book.html 開頭讀）。離開時再記一次：中途可能收起、展開過。
  // 空書架在電腦上跟標題共用一行，不佔高度，不用留；找牌時書架先藏起來（高 0），照舊留著上次的。
  const rememberShelf = () => {
    const h = Math.round(shelf.getBoundingClientRect().height);
    const empty = shelf.dataset.emptyLine === "true";
    if (!h && !empty) return;
    try {
      localStorage.setItem("mochi.book.shelfSize.v1", JSON.stringify({ w: innerWidth, lang: document.documentElement.lang, h: empty ? 0 : h }));
    } catch {
      /* 無痕模式：下次照舊等它畫好 */
    }
  };
  setTimeout(rememberShelf, 1500);
  addEventListener("pagehide", rememberShelf);

  return {
    active,
    editing: () => editing && !!active(),
    shown: () => !!active(),
    keep(card) {
      const g = active();
      if (!g) return null;
      if (editing) return sectionOf(card) === g.section;
      return g.tags.includes(card.tag);
    },
    has: (tag) => !!active()?.tags.includes(tag),
    /** 看一組時挑的小分類（空字串＝整組）。 */
    sub: () => (editing ? "" : sub),
    toggle,
    detailRow,
    clear,
    openFromHash,
  };
}
