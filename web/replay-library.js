/* 補牌解析的字盒和手機的挑牌抽屜。跟墨池主頁同一套結構、同一份搜尋和小分類（cards.js、card-search-ui.js、lib-hint.js），
   只差點牌放進的是這一頁自己的合成池。 */
import { ratingBlocked, RATING_LABEL } from "./rules/rating.js";
import { cardNode, setCardFlag, sizeCards, searchCards, searchNote, setEnterTarget, cardMatches, groupChips, chipRun, seriesRun, genderChips, groupNow, CARD_SUIT_INFO, CARD_SUITS } from "./cards.js";
import { searchMiss } from "./lib-hint.js";
import { createLibWindow } from "./lib-window.js";
import { wireCardSearch, clearSearchButton } from "./card-search-ui.js";
import { syncChoices, toast } from "./ui.js";
import { CURVE, DUR, css, reducedMotion, ghostOut, swapIn, rowChange, refuse, resizeCardGrid } from "./motion.js";
import { hidePeek } from "./card-peek.js";
import { t } from "./i18n.js";
import { $, h, act } from "./replay-kit.js";

const FIRST = 24;
const COMPACT = "mochi.library.compact.v1"; // 跟墨池共用
export const pickerMQ = matchMedia("(max-width: 40rem)");

/** cards：能用的牌。has(tag) 在不在池裡；toggle(tag, 節點)；wall() 現在擋到哪一級；setRating(級)；size() 池裡幾張；onPicker(開著嗎, 從上一頁來的嗎)。 */
export function mountLibrary({ cards, assets, has, toggle, wall, setRating, size, onPicker }) {
  const grid = $("lib-grid"), chips = $("group-chips"), scroller = $("lib-scroll"), q = $("lib-q"), library = $("library");
  const byTag = new Map(cards.map((c) => [c.tag, c]));
  const ui = { suit: "all", group: "", gender: "", collapsed: true };
  const nodes = new Map();
  let query = "", list = [], shown = 0, dealt = "", now = null, win = null, watch = null, timer = 0, typed = 0;
  let open = false, before = null, lastSize = 0;
  const visible = (c) => !ratingBlocked(c.item, wall());

  /* ---------- 牌 ---------- */
  function mark(node, tag) {
    const on = has(tag), had = node.dataset.state === "pinned";
    node.dataset.state = on ? "pinned" : "";
    setCardFlag(node, on ? { kind: "pool", text: "池中" } : null);
    if (on && !had && node.isConnected) act("stamp", node.querySelector(".card-flag"));
  }
  function cardOf(c) {
    let n = nodes.get(c.tag);
    if (!n) {
      n = cardNode(c, assets);
      n.tabIndex = -1;
      n.addEventListener("click", () => toggle(c.tag, n));
      nodes.set(c.tag, n);
      if (nodes.size > 600) for (const [k, x] of nodes) if (!x.isConnected && nodes.size > 400) nodes.delete(k);
    }
    mark(n, c.tag);
    return n;
  }
  function more(n = FIRST) {
    grid.querySelector(".lib-more")?.remove();
    const next = list.slice(shown, shown + n);
    shown += next.length;
    grid.append(...next.map(cardOf));
    if (!grid.querySelector('.card[tabindex="0"]')) grid.querySelector(".card")?.setAttribute("tabindex", "0");
    watch?.disconnect();
    if (shown >= list.length) return;
    const end = h("span", { class: "lib-more", "aria-hidden": "true" });
    grid.append(end);
    watch ||= new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && more(), { rootMargin: "600px 0px" });
    watch.observe(end);
  }

  /* ---------- 花色、小分類、搜尋 ---------- */
  function drawTabs() {
    const tab = (s, ...kids) => h("button", { class: "suit-tab pressable", type: "button", style: s === "all" ? null : `--suit: var(--suit-${s})`, "aria-pressed": String(ui.suit === s), onclick: () => pickSuit(s) }, ...kids);
    syncChoices($("suit-tabs"), "aria-pressed", tab("all", "全部"), ...CARD_SUITS.map((s) => tab(s, h("b", { class: "suit-glyph", "aria-hidden": "true" }, CARD_SUIT_INFO[s].glyph), CARD_SUIT_INFO[s].zh)));
  }
  function pickSuit(s) {
    ui.suit = s;
    ui.group = ui.gender = "";
    expand();
    drawTabs();
    render(true);
    scroller.scrollTop = 0;
  }
  function pickGroup(g) {
    ui.group = g;
    render();
    const top = grid.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    if (scroller.scrollHeight > scroller.clientHeight + 1 && scroller.scrollTop > top) scroller.scrollTop = top;
  }
  const reasons = () => {
    const unlock = (c) => ["general", "sensitive", "questionable", "explicit"].find((r) => !ratingBlocked(c.item, r)) || "explicit";
    return [
      { hides: (c) => visible(c) && !((ui.suit === "all" || c.suit === ui.suit) && (!ui.group || c.group === ui.group) && (!ui.gender || c.gate === ui.gender)), text: (c) => `「${c.zh}」在「${CARD_SUIT_INFO[c.suit]?.zh || c.suit}」裡`, label: () => "看全部", run: () => pickSuit("all") },
      { hides: (c) => !visible(c), text: (c) => `「${c.zh}」要在「${RATING_LABEL[unlock(c)]}」才看得到`, label: (c) => `切到${RATING_LABEL[unlock(c)]}`, run: (c) => setRating(unlock(c)) },
    ];
  };
  function render(deal = false) {
    clearTimeout(timer);
    timer = 0;
    hidePeek();
    const s = query.toLowerCase();
    const inSuit = cards.filter((c) => (ui.suit === "all" || c.suit === ui.suit) && visible(c) && (!ui.gender || c.gate === ui.gender));
    now ||= groupNow($("lib-group-now"), chips);
    const move = rowChange(chips, grid);
    if (ui.suit === "all") {
      chips.hidden = true;
      now(null);
    } else {
      const focused = chips.contains(document.activeElement);
      const runs = groupChips(inSuit);
      if (ui.group && !runs.some((r) => r.items.some((i) => i.g === ui.group))) ui.group = "";
      chips.hidden = ui.suit !== "chara" && runs.reduce((n, r) => n + r.items.length, 0) < 2;
      const chip = (i, inRun) => h("button", { class: "group-chip pressable", type: "button", "aria-pressed": String(ui.group === i.g), "aria-label": i.short === i.zh ? null : i.zh, onclick: () => pickGroup(i.g) }, i.seal && !inRun ? h("b", { class: "chip-seal", "aria-hidden": "true" }, i.seal) : null, i.short);
      const all = [h("button", { class: "group-chip pressable", type: "button", "aria-pressed": String(!ui.group), onclick: () => pickGroup("") }, "全部"), ...runs.map((r) => (r.fam ? chipRun(r, r.items.map((i) => chip(i, true)), { fold: ui.suit === "chara", picked: ui.group }) : chip(r.items[0], false)))];
      chips.replaceChildren(...(ui.suit === "chara" ? [genderChips(ui.gender, (g) => ((ui.gender = g), render())), seriesRun(all)] : all));
      if (focused) chips.querySelector(`.group-chip[aria-pressed="true"]${ui.gender || ui.group ? ":not([data-gender=''])" : ""}`)?.focus({ preventScroll: true });
      swapIn(chips, ui.suit);
      now(ui.group ? runs.flatMap((r) => r.items).find((i) => i.g === ui.group) : null, () => pickGroup(""));
    }
    const inGroup = inSuit.filter((c) => !ui.group || c.group === ui.group);
    let found = s ? searchCards(inGroup, s) : { list: inGroup, mode: "all" };
    if (found.mode !== "all" && cards.some((c) => cardMatches(c, s))) found = { list: [], mode: "none" };
    list = found.list;
    searchNote(grid, found, query);
    const count = s || ui.suit !== "all" ? `符合張數 ${list.length.toLocaleString("en-US")}` : `${list.length.toLocaleString("en-US")} 張`;
    if ($("lib-count").textContent !== t(count)) $("lib-count").textContent = count;
    const was = library.dataset.search;
    library.dataset.search = s ? (list.length ? "found" : "empty") : "idle";
    if (s && !list.length && was !== "empty") refuse(q);
    const ghost = ghostOut(grid, ".card", deal ? undefined : { key: (n) => n.dataset.tag, onlyGone: true });
    watch?.disconnect();
    if (!list.length) {
      win?.stop();
      grid.replaceChildren(s ? searchMiss({ cards, q: s, query, className: "lib-empty", reasons: reasons() }) : h("p", { class: "lib-empty" }, "這一格沒有字。"));
      if (s) grid.firstElementChild.append(clearSearchButton(q));
    } else if (pickerMQ.matches) {
      shown = list.length;
      (win ||= createLibWindow({ grid, scroller, make: cardOf, refresh: (n, c) => mark(n, c.tag), first: FIRST })).set(list);
    } else {
      win?.stop();
      shown = 0;
      grid.replaceChildren();
      more();
      if (deal && dealt && !reducedMotion()) [...grid.querySelectorAll(".card")].slice(0, 20).forEach((c, i) => (c.style.setProperty("--i", i), c.classList.add("dealt"), c.addEventListener("animationend", () => c.classList.remove("dealt"), { once: true })));
    }
    dealt = "1";
    move.done();
    ghost.done();
    enterTarget();
  }
  const enterTarget = () => setEnterTarget(grid, document.activeElement === q && !!q.value.trim());
  const flush = () => (clearTimeout(timer), (timer = 0), render());
  wireCardSearch(q, q.closest(".lib-search"));
  q.addEventListener("input", () => {
    query = q.value.trim();
    if (query) expand();
    q.closest(".lib-search").dataset.typing = String(!!query);
    const at = performance.now(), burst = at - typed < 300;
    typed = at;
    clearTimeout(timer);
    if (burst) timer = setTimeout(flush, 160);
    else flush();
  });
  q.addEventListener("focus", enterTarget);
  q.addEventListener("blur", enterTarget);
  q.title = "Enter 放進第一張，↓ 走進字盒";
  const focusCard = (n) => {
    for (const c of grid.querySelectorAll('.card[tabindex="0"]')) c.tabIndex = -1;
    n.tabIndex = 0;
    n.focus();
  };
  q.addEventListener("keydown", (e) => {
    if ((e.key !== "Enter" && e.key !== "ArrowDown") || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    if (timer) flush();
    const first = grid.querySelector(".card[data-tag]");
    if (!first) return;
    if (e.key === "ArrowDown") return focusCard(first);
    if (!q.value.trim()) return;
    const tag = first.dataset.tag;
    if (has(tag)) toast(`「${byTag.get(tag).zh}」已經在合成池裡`);
    else toggle(tag, first);
    q.select();
  });
  grid.addEventListener("keydown", (e) => {
    const all = [...grid.querySelectorAll(".card")], i = all.indexOf(document.activeElement);
    if (i < 0) return;
    let cols = 1;
    while (cols < all.length && all[cols].offsetTop === all[0].offsetTop) cols++;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols, Home: -i, End: all.length - 1 - i }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    if (e.key === "ArrowUp" && i < cols) return q.focus();
    const j = Math.max(0, Math.min(all.length - 1, i + step));
    focusCard(all[j]);
    if (j >= all.length - 3 && shown < list.length) more();
  });

  /* ---------- 緊湊、收合 ---------- */
  const compact = $("lib-compact");
  try {
    compact.setAttribute("aria-pressed", String(localStorage.getItem(COMPACT) === "true"));
  } catch {}
  compact.addEventListener("click", () => {
    const next = compact.getAttribute("aria-pressed") !== "true";
    resizeCardGrid(grid, ":scope > .card", () => scroller.getBoundingClientRect(), () => compact.setAttribute("aria-pressed", String(next)));
    try {
      localStorage.setItem(COMPACT, String(next));
    } catch {}
  });
  const toggleBtn = $("lib-toggle");
  function collapse() {
    const drawer = pickerMQ.matches;
    library.dataset.collapsed = String(!drawer && ui.collapsed);
    toggleBtn.textContent = drawer ? "挑牌" : ui.collapsed ? "展開全部" : "收起字盒";
    toggleBtn.setAttribute("aria-expanded", String(drawer ? open : !ui.collapsed));
  }
  function expand() {
    if (pickerMQ.matches || !ui.collapsed || !matchMedia("(max-width: 63.99rem)").matches) return;
    ui.collapsed = false;
    collapse();
  }
  toggleBtn.addEventListener("click", () => (pickerMQ.matches ? (open ? closePicker() : openPicker()) : ((ui.collapsed = !ui.collapsed), collapse())));

  /* ---------- 手機的挑牌抽屜 ---------- */
  const scrim = $("picker-scrim");
  function trap(e) {
    if (e.key !== "Tab") return;
    const all = [...library.querySelectorAll('button, [href], input, select, [tabindex]:not([tabindex="-1"])')].filter((n) => !n.disabled && n.tabIndex >= 0 && n.getClientRects().length);
    const to = e.shiftKey && document.activeElement === all[0] ? all.at(-1) : !e.shiftKey && document.activeElement === all.at(-1) ? all[0] : null;
    if (to) e.preventDefault(), to.focus();
  }
  function openPicker() {
    if (open || !pickerMQ.matches) return;
    open = true;
    before = document.activeElement;
    document.body.dataset.picker = "open";
    document.documentElement.style.overflow = "hidden";
    library.setAttribute("role", "dialog");
    library.setAttribute("aria-modal", "true");
    scrim.hidden = false;
    collapse();
    onPicker(true);
    if (!grid.querySelector(".card")) render();
    else if (win?.active) requestAnimationFrame(() => win.update());
    if (!reducedMotion()) {
      library.animate([{ transform: "translateY(100%)" }, { transform: "none" }], { duration: DUR.long, easing: css(CURVE.out), fill: "backwards" });
      scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.medium, easing: css(CURVE.out), fill: "backwards" });
    }
    $("picker-done").focus({ preventScroll: true });
    library.addEventListener("keydown", trap);
  }
  function closePicker(fromBack = false) {
    if (!open) return false;
    open = false;
    library.removeEventListener("keydown", trap);
    onPicker(false, fromBack);
    let over = false;
    const done = () => {
      if (over || open) return;
      over = true;
      delete document.body.dataset.picker;
      document.documentElement.style.overflow = "";
      library.removeAttribute("role");
      library.removeAttribute("aria-modal");
      library.style.transform = "";
      scrim.hidden = true;
      collapse();
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
    if (reducedMotion()) return done(), true;
    const go = [library.animate([{ transform: library.style.transform || "none" }, { transform: "translateY(100%)" }], { duration: DUR.short, easing: css(CURVE.exit), fill: "forwards" }), scrim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.short, easing: css(CURVE.exit), fill: "forwards" })];
    const finish = () => (go.forEach((a) => a.cancel()), done());
    go[0].onfinish = finish;
    setTimeout(() => !over && finish(), DUR.short + 80);
    return true;
  }
  let drag = null;
  for (const n of [library.querySelector(".picker-grip"), library.querySelector(".panel-head")]) {
    n.addEventListener("pointerdown", (e) => open && e.pointerType !== "mouse" && !e.target.closest("button") && ((drag = { id: e.pointerId, y: e.clientY, at: performance.now(), dy: 0 }), n.setPointerCapture?.(e.pointerId)));
    n.addEventListener("pointermove", (e) => {
      if (drag?.id !== e.pointerId) return;
      const raw = e.clientY - drag.y;
      library.style.transform = `translateY(${(drag.dy = raw > 0 ? raw : raw / 6)}px)`;
    });
    const end = (e) => {
      if (drag?.id !== e.pointerId) return;
      const { dy, at } = drag;
      drag = null;
      if (dy > 90 || (dy > 24 && dy / Math.max(1, performance.now() - at) > 0.6)) return closePicker();
      if (dy && !reducedMotion()) library.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: DUR.medium, easing: css(CURVE.out) });
      library.style.transform = "";
    };
    n.addEventListener("pointerup", end);
    n.addEventListener("pointercancel", end);
  }
  $("picker-done").addEventListener("click", () => closePicker());
  scrim.addEventListener("click", () => closePicker());
  $("dock-pick").addEventListener("click", openPicker);
  pickerMQ.addEventListener("change", () => (closePicker(), collapse(), render()));

  function sync() {
    for (const n of grid.querySelectorAll(".card")) mark(n, n.dataset.tag);
    const n = size(), foot = $("picker-count"), text = n ? `合成池 ${n} 張` : "合成池還是空的";
    if (foot.textContent !== t(text)) {
      foot.textContent = text;
      if (open && n !== lastSize && !reducedMotion()) foot.animate([{ transform: "translateY(5px)", opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: DUR.short, easing: css(CURVE.out) });
    }
    lastSize = n;
  }
  sizeCards(grid);
  drawTabs();
  collapse();
  sync();
  return { render, sync, openPicker, closePicker, isOpen: () => open, nodeOf: (tag) => nodes.get(tag), search: () => (openPicker(), q.focus()) };
}
