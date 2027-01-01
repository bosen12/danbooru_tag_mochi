/** 墨池的畫面零件：建元素、遮罩、提示、滑鼠停留說明。只產生 DOM，不管流程。 */
import { lockScroll, unlockScroll } from "./scroll-lock.js";
import { DUR, CURVE, css, reducedMotion, dropAnimated, spring, settle, trackMotion } from "./motion.js";
import { translateTree, t } from "./i18n.js";

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "style") node.style.cssText = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (k === "html") node.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, "");
    else node.setAttribute(k, String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return translateTree(node);
}

/**
 * 一排選項（分級、花色籤、排序、分頁）重畫：同樣的按鈕都還在，就只換選中的那個屬性，不整排換新的。
 * 換新的按鈕沒有「之前的樣子」，選中的字色、底色會一格跳；留著舊的，CSS 過渡才淡得過去，
 * 焦點、滑過的狀態也不會斷。按鈕不一樣了（第一次、選項變了）才整排換。
 * 會滑的底（.seg-thumb）不算在選項裡，留著讓它滑過去。
 */
export function syncChoices(box, attr, ...nodes) {
  nodes = nodes.flat(Infinity).filter(Boolean);
  const keyOf = (n) => {
    const c = n.cloneNode(true);
    c.removeAttribute(attr);
    c.removeAttribute("tabindex");
    return c.outerHTML;
  };
  const keys = nodes.map(keyOf);
  const old = [...box.children].filter((n) => !n.classList.contains("seg-thumb"));
  if (old.length === nodes.length && old.every((o, i) => o._choiceKey === keys[i])) {
    old.forEach((o, i) => {
      for (const a of [attr, "tabindex"]) {
        const v = nodes[i].getAttribute(a);
        if (v === null) o.removeAttribute(a);
        else if (o.getAttribute(a) !== v) o.setAttribute(a, v);
      }
    });
    return;
  }
  nodes.forEach((n, i) => (n._choiceKey = keys[i]));
  box.replaceChildren(...nodes);
}

export const ICONS = {
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/></svg>',
};

/* ---------- 遮罩 ---------- */

let openOverlays = [];

function sheetTabStops(sheet) {
  // 沒有 href 的 <a>（作品圖讀取失敗時拿掉連結）tabIndex 仍是 0，但拿不到焦點，不能當頭尾。
  // checkVisibility 舊版 Safari 沒有，那時只靠 getClientRects 判斷。
  return [...sheet.querySelectorAll("*")].filter((n) =>
    n.tabIndex >= 0 && !n.matches(":disabled, a:not([href]), area:not([href])") && !n.closest("[inert]") &&
    n.getClientRects().length && (n.checkVisibility?.({ visibilityProperty: true }) ?? true)
  ).sort((a, b) => (a.tabIndex || Infinity) - (b.tabIndex || Infinity));
}

export function openSheet(title, body, { wide = false, onClose, foot, translateTitle = true } = {}) {
  const lastFocus = document.activeElement;
  const titleId = "sheet-" + Math.random().toString(36).slice(2, 8);
  const closeBtn = el("button", { class: "sheet-close", type: "button", "aria-label": "關閉", html: ICONS.close });
  // 手機上彈窗是一張從底部拉上來的紙：上緣一條握把，往下拉就收起來（見 swipeToClose）。
  const grip = el("div", { class: "sheet-grip", "aria-hidden": "true" });
  const sheet = el(
    "div",
    { class: wide ? "sheet sheet-wide edge-lit" : "sheet edge-lit", role: "dialog", tabindex: "-1", "aria-modal": "true", "aria-labelledby": titleId },
    grip,
    el("h2", { id: titleId, dataset: translateTitle ? {} : { noI18n: "" } }, title),
    closeBtn,
    body,
    foot && foot.filter(Boolean).length ? el("div", { class: "sheet-foot" }, foot) : null
  );
  // 捲動鎖在 html 上、背景設成 inert —— 跟排字匣、導影台同一把鎖（web/scroll-lock.js），
  // 開彈窗時背景不會跳，鍵盤也 Tab 不到被蓋住的東西。
  const overlayId = "overlay-" + titleId;
  // swapSheet 換內容時要找回內文那一塊。
  sheet._body = body;
  const overlay = el("div", { class: "overlay", id: overlayId }, sheet);
  const close = () => {
    if (!overlay.isConnected || overlay.dataset.closing) return;
    overlay.dataset.closing = "true";
    // 點縮圖放大的圖（zoom.js）聽這個，從大圖縮回縮圖那一格。
    sheet.dispatchEvent(new Event("sheet-close"));
    // 拉紙時停掉的 CSS 進場，關閉時交回 closing 的離場；回彈本身不重播進場。
    sheet.style.animation = "";
    document.removeEventListener("keydown", onKey, true);
    openOverlays = openOverlays.filter((o) => o !== overlay);
    unlockScroll(overlayId);
    setTimeout(() => overlay.remove(), 170);
    if (lastFocus && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
    onClose && onClose();
  };
  closeBtn.addEventListener("click", close);
  swipeToClose(sheet, close);
  // 點遮罩關閉：按下也要按在遮罩上才算。手機長按一張牌放開會開詳情，瀏覽器接著補發的 click
  // 落在剛出現的遮罩上（按下是在牌上）——以前那一下就把詳情關掉，看起來像閃一下就壞了。
  let downOnOverlay = false;
  overlay.addEventListener("pointerdown", (e) => (downOnOverlay = e.target === overlay));
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay && downOnOverlay) close();
    downOnOverlay = false;
  });
  const onKey = (e) => {
    if (openOverlays.at(-1) !== overlay) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      const f = sheetTabStops(sheet);
      if (!f.length) {
        e.preventDefault();
        sheet.focus({ preventScroll: true });
        return;
      }
      const at = f.indexOf(document.activeElement);
      if (e.shiftKey && at <= 0) {
        e.preventDefault();
        f.at(-1).focus();
      } else if (!e.shiftKey && (at === -1 || at === f.length - 1)) {
        e.preventDefault();
        f[0].focus();
      }
    }
  };
  document.addEventListener("keydown", onKey, true);
  document.body.append(overlay);
  openOverlays.push(overlay);
  autoHeight(sheet, overlay);
  // 背景的 inert 等進場動畫（sheet-in，DUR.long）播完再設：當下設要把整頁樣式重算一次（手機 40ms），
  // 正好卡在「按下去 → 視窗出來」那一格。這個視窗自己會把 Tab 留在裡面（onKey），背景被遮罩蓋著點不到。
  lockScroll(overlayId, { deferInert: DUR.long + 60 });
  // 焦點等視窗畫出來的下一格才移進去：剛插進來就 focus()，瀏覽器要當場把整個視窗排版好才能移，
  // 開成品詳情光這一下 281ms（手機 CPU 降速 4 倍）。畫完版面已經排好，移過去不花錢。
  // 這一格裡按 Esc／Tab 照樣歸這個視窗（onKey 在 capture 階段接）。
  const focusFirst = () => {
    if (!overlay.isConnected || overlay.dataset.closing || sheet.contains(document.activeElement)) return;
    (sheet.querySelector(".sheet-foot .btn-primary") || closeBtn).focus({ preventScroll: true });
  };
  requestAnimationFrame(() => requestAnimationFrame(focusFirst));
  return { close, sheet };
}

/**
 * 同一個視窗換成另一份內容（卡片詳情點相關的牌）：標題、內文、底部按鈕列都換新的、捲回最上面，
 * 視窗不關不開 —— 以前每點一張就疊一個新視窗，疊多了吃記憶體，也要按很多次 Esc 才關得完（2026-11-28 專案主）。
 * 高度交給 autoHeight 從原本的慢慢變過去；新內文淡入。焦點移到新的主要按鈕（被點的那張小牌已經不在了）。
 */
export function swapSheet(handle, title, body, foot) {
  const sheet = handle?.sheet;
  if (!sheet || !sheet.isConnected) return handle;
  // 換之前量高度、換完當下就開始變（autoHeight 要等下一格才動，那一格已經畫成新的高度 —— 實測一格跳 145px）。
  const finish = resizeSheet(sheet);
  const h2 = sheet.querySelector(":scope > h2");
  if (h2) h2.textContent = title;
  const old = sheet._body;
  if (old && old.parentNode === sheet) {
    old.before(body);
    dropAnimated(old);
  } else {
    sheet.append(body);
  }
  sheet._body = body;
  const oldFoot = sheet.querySelector(":scope > .sheet-foot");
  const nextFoot = foot && foot.filter(Boolean).length ? el("div", { class: "sheet-foot" }, foot) : null;
  if (oldFoot) {
    if (nextFoot) oldFoot.before(nextFoot);
    dropAnimated(oldFoot);
  } else if (nextFoot) {
    sheet.append(nextFoot);
  }
  sheet.scrollTop = 0;
  finish();
  if (!reducedMotion()) {
    body.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: DUR.short, easing: css(CURVE.out) });
  }
  (nextFoot?.querySelector(".btn-primary") || sheet).focus({ preventScroll: true });
  return handle;
}

/**
 * 視窗要變高、變矮（換成另一張牌、晚到的說明和相關的牌塞進來）：先 const done = resizeSheet(視窗) 量好現在的高度，
 * 改完內容馬上 done()，從舊的高度平順地變到新的（視窗是置中的，上緣跟著一格一格移）。
 *   - 新高度已經被最大高度（88dvh）夾過：不會長到一半突然頓住。
 *   - 曲線慢起步、慢收尾（CURVE.travel，DUR.long）：CURVE.out 第一格就走掉三成，實測一格跳 73px，看起來還是跳。
 *   - 上一段還沒播完又變：offsetHeight 讀得到動畫中的高度，從那裡接著變。
 *   - 記在 sheet._grow：autoHeight 看到就不重演。
 */
export function resizeSheet(sheet) {
  if (!sheet || reducedMotion()) return () => {};
  const from = sheet.offsetHeight;
  return () => {
    if (!sheet.isConnected) return;
    sheet._grow?.cancel();
    const to = sheet.offsetHeight;
    if (Math.abs(to - from) < 2) return;
    const a = sheet.animate([{ height: `${from}px`, overflow: "hidden" }, { height: `${to}px`, overflow: "hidden" }], {
      duration: DUR.long,
      easing: css(CURVE.travel),
    });
    sheet._grow = a;
    a.onfinish = a.oncancel = () => {
      if (sheet._grow === a) sheet._grow = null;
    };
  };
}

/**
 * 視窗的內容變了（換頁籤、篩選、搜尋、清單讀回來、圖載好）：視窗從原本的高度慢慢變到新的高度，不是一格就跳過去
 * （2026-11-23 專案主：偏好角色從全部切到小分類，視窗一下就縮小）。
 *   - ResizeObserver 一直記著畫面上的高度（只記，不在裡面改大小：在裡面改會「ResizeObserver loop」報錯）。
 *   - MutationObserver 看到內容變了、或裡面的圖載好：下一格畫之前量新的高度，從記著的高度動過去。
 *     一格裡改了好幾次只量一次。正在變到一半又變：從現在看到的高度接著變。
 *   - 呼叫端自己用 heightChange 演的（sheet._grow，卡冊詳情、偏好角色）：不重演。
 *   - 視窗大小變了（轉手機、拉視窗）、減少動態、正在關：直接換。開窗那一刻還沒記到高度，交給進場動畫。
 */
function autoHeight(sheet, overlay) {
  if (typeof MutationObserver !== "function" || typeof ResizeObserver !== "function") return;
  let shown = 0;
  let anim = null;
  let view = `${innerWidth}x${innerHeight}`;
  let queued = false;
  const ro = new ResizeObserver(() => {
    shown = sheet.offsetHeight;
  });
  const settle = () => {
    queued = false;
    if (!sheet.isConnected || overlay.dataset.closing) return stop();
    const own = sheet._grow && sheet._grow.playState === "running";
    const running = anim && anim.playState === "running" ? anim : null;
    const from = running ? sheet.offsetHeight : shown;
    running?.cancel();
    const to = sheet.offsetHeight;
    const now = `${innerWidth}x${innerHeight}`;
    const resized = now !== view;
    view = now;
    if (own || resized || !from || reducedMotion() || Math.abs(to - from) < 4) return;
    anim = sheet.animate([{ height: `${from}px`, overflow: "hidden" }, { height: `${to}px`, overflow: "hidden" }], {
      duration: DUR.medium,
      easing: css(CURVE.out),
    });
  };
  const later = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(settle);
  };
  const mo = new MutationObserver(later);
  mo.observe(sheet, { childList: true, subtree: true, characterData: true, attributes: true });
  sheet.addEventListener("load", later, true);
  const stop = () => {
    mo.disconnect();
    ro.disconnect();
    sheet.removeEventListener("load", later, true);
  };
  sheet.addEventListener("sheet-close", stop, { once: true });
  ro.observe(sheet);
}

/**
 * 手機：按住抽屜頂端（握把或標題）往下拉，紙跟著手指走；拉超過 90px 或往下甩就收起來，
 * 不到就彈回去。只認觸控、只在內容捲在最上面時 —— 不跟捲動內文搶。
 * 握把和標題設了 touch-action: none（styles.css），瀏覽器才不會把這一下當成捲動拿走。
 */
function swipeToClose(sheet, close) {
  if (!matchMedia("(max-width: 40rem)").matches) return;
  let drag = null;
  sheet.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || sheet.scrollTop > 0) return;
    if (!e.target.closest(".sheet-grip, h2") || e.target.closest("button, a")) return;
    drag = { id: e.pointerId, y: e.clientY, t: performance.now(), dy: 0 };
    try {
      sheet.setPointerCapture(e.pointerId);
    } catch {
      /* 指標已經不在：照樣處理 */
    }
  });
  sheet.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    // 往上拉只給一點點阻力，不讓紙離開底邊。
    const raw = e.clientY - drag.y;
    drag.dy = raw > 0 ? raw : raw / 6;
    sheet.style.animation = "none";
    sheet.style.transform = `translateY(${drag.dy.toFixed(1)}px)`;
  });
  const end = (e, cancelled = false) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { dy, t } = drag;
    drag = null;
    const speed = dy / Math.max(1, performance.now() - t);
    if (!cancelled && (dy > 90 || (dy > 24 && speed > 0.6))) {
      if (!reducedMotion()) {
        sheet.animate([{ transform: `translateY(${dy}px)` }, { transform: "translateY(100%)" }], {
          duration: DUR.short,
          easing: css(CURVE.exit),
          fill: "forwards",
        });
      }
      close();
      return;
    }
    if (dy && !reducedMotion()) {
      sheet.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: DUR.medium, easing: css(CURVE.settle) });
    }
    sheet.style.transform = "";
  };
  sheet.addEventListener("pointerup", end);
  sheet.addEventListener("pointercancel", (e) => end(e, true));
}

// 桌面選單開著時，Esc 只關這一層；.desk-menu 補齊上下方向鍵與 Home/End，保留瀏覽器內建的焦點還原與 Tab 導覽。
export function wirePopover(panel, anchor) {
  if (!panel.showPopover) return;
  const close = () => panel.hidePopover();
  const isMenu = () => panel.classList.contains("desk-menu");
  const primaryItems = () => {
    const out = [];
    for (const child of panel.children) {
      if (child.hidden || child.inert) continue;
      if (child.classList.contains("recent-row")) {
        const btn = child.querySelector("button:not([disabled]):not([hidden])");
        if (btn) out.push(btn);
      } else if (child.matches("a[href], button:not([disabled])")) {
        out.push(child);
      }
    }
    return out;
  };
  const keys = e => {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      close();
      return;
    }
    if (!isMenu() || e.altKey || e.ctrlKey || e.metaKey) return;
    const active = document.activeElement;
    const row = active?.closest?.(".recent-row");
    if (row && panel.contains(row) && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      const pair = [...row.querySelectorAll("button:not([disabled]):not([hidden])")];
      if (pair.length > 1) {
        e.preventDefault();
        e.stopPropagation();
        const idx = pair.indexOf(active);
        pair[(idx + (e.key === "ArrowRight" ? 1 : -1) + pair.length) % pair.length]?.focus({ preventScroll: true });
      }
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const items = primaryItems();
    if (!items.length) return;
    e.preventDefault();
    e.stopPropagation();
    const cur = row ? items.indexOf(row.querySelector("button")) : items.indexOf(active);
    let next;
    if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else if (cur < 0) next = e.key === "ArrowUp" ? items.length - 1 : 0;
    else next = (cur + (e.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
    items[next]?.focus({ preventScroll: true });
  };
  panel.addEventListener("beforetoggle", e => {
    panel.inert = e.newState !== "open";
    if (e.newState === "open") {
      addEventListener("keydown", keys, true);
      addEventListener("resize", close);
      const r = anchor().getBoundingClientRect();
      const estH = panel._lastH || 180;
      const above = r.bottom + 5 + estH > innerHeight - 8;
      panel.dataset.above = String(above);
      panel.style.top = Math.max(8, above ? r.top - estH - 5 : r.bottom + 5) + "px";
      panel.style.left = Math.max(8, r.left) + "px";
    } else {
      removeEventListener("keydown", keys, true);
      removeEventListener("resize", close);
    }
  });
  panel.addEventListener("toggle", e => {
    if (e.newState !== "open") return;
    const r = anchor().getBoundingClientRect();
    panel._lastH = panel.offsetHeight;
    panel.style.left = Math.max(8, Math.min(r.left, innerWidth - panel.offsetWidth - 8)) + "px";
    const above = r.bottom + 5 + panel.offsetHeight > innerHeight - 8;
    panel.dataset.above = String(above);
    const y = above ? r.top - panel.offsetHeight - 5 : r.bottom + 5;
    panel.style.top = Math.max(8, y) + "px";
  });
}

export function anyOverlay() {
  return openOverlays.length > 0;
}

export function isTopOverlay(node) {
  return openOverlays.at(-1) === node;
}

/**
 * 不是 openSheet 開的全螢幕層（牌系 tagmap-view.js）疊在彈窗上面：登記成最上層，
 * 底下的彈窗就不接 Esc、Tab（onKey 只理最上層），anyOverlay() 也算它。回傳拿掉登記的函式。
 */
export function holdOverlay(node) {
  openOverlays.push(node);
  return () => {
    openOverlays = openOverlays.filter((o) => o !== node);
  };
}

/* ---------- 提示 ---------- */

let toastTimer = null;
let toastLaterTimer = 0;
// 帶按鈕的提示還剩多久：滑鼠移過去、鍵盤走到按鈕上就先停住倒數（伸手去按的時候不會剛好消失）。
let toastDeadline = 0;
let toastLeft = 0;
let toastNow = null;
let toastWired = false;

function hideToast() {
  const t = document.getElementById("toast");
  clearTimeout(toastTimer);
  clearTimeout(toastLaterTimer);
  toastLaterTimer = 0;
  toastNow = null;
  if (!t) return;
  t.dataset.show = "false";
  // 收起來只是變透明，「復原」鈕還在：以前 Tab 走得到、按 Enter 照樣復原，會把後來做的事蓋掉。
  t.inert = true;
  // 等「復原」收掉才輪到的背景消息（見 toast 的 later）。
  const next = toastLater;
  toastLater = null;
  if (next) toastLaterTimer = setTimeout(() => toast(next.text, { ms: next.ms, action: next.action }), 180);
}

/** 背景來的消息（Hires 好了、網路回來了…）碰上還掛著「復原」的那則：先排著，等它收掉再出；只留最新一則。 */
let toastLater = null;

function wireToast(t) {
  if (toastWired) return;
  toastWired = true;
  watchOverlays();
  const hold = () => {
    if (!toastNow || t.dataset.paused === "true") return;
    clearTimeout(toastTimer);
    toastLeft = Math.max(0, toastDeadline - Date.now());
    t.dataset.paused = "true";
  };
  const release = () => {
    if (!toastNow || t.dataset.paused !== "true" || t.matches(":hover") || t.contains(document.activeElement)) return;
    t.dataset.paused = "false";
    // 放開之後至少再留一秒多，不要一移開就不見。
    const ms = Math.max(toastLeft, 1400);
    toastDeadline = Date.now() + ms;
    toastTimer = setTimeout(hideToast, ms);
  };
  t.addEventListener("pointerenter", hold);
  t.addEventListener("focusin", hold);
  t.addEventListener("pointerleave", release);
  t.addEventListener("focusout", () => setTimeout(release, 0));
}

/** 有彈窗開著（正在關的不算）：提示放上面，不蓋彈窗底部的按鈕。 */
const toastPlace = () => (document.querySelector('body > .overlay:not([data-closing="true"])') ? "top" : "bottom");
/**
 * 寫上位置。手機的彈窗從底下拉上來、標題就在頂端，提示放上面會蓋住標題：手機版（styles.css）改浮在彈窗按鈕列的上緣。
 * 記的是按鈕列多高（offsetHeight，不受進場動畫影響），不是它現在的位置。
 */
function placeToast(t, at) {
  if (at === "top") {
    const foot = [...document.querySelectorAll('body > .overlay:not([data-closing="true"]) .sheet-foot')].at(-1);
    t.style.setProperty("--toast-foot", (foot?.offsetHeight || 0) + "px");
  }
  t.dataset.at = at;
}

/**
 * 提示放哪裡在跳出來的那一刻決定，掛著的時候彈窗關了也留在原位（以前照 <html data-overlay> 走：刪掉作品、詳情一收，
 * 「復原」從頂端一格跳到底部）。反過來，提示還在底下、彈窗才打開：會壓到它的按鈕列，原地淡掉再從上面浮出來。
 */
function liftToast() {
  const t = document.getElementById("toast");
  if (t?.dataset.show !== "true" || t.dataset.at === "top" || toastPlace() !== "top") return;
  if (reducedMotion()) return placeToast(t, "top");
  const out = trackMotion(t.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.micro, easing: css(CURVE.exit) }));
  out.onfinish = () => {
    if (t.dataset.show !== "true") return;
    placeToast(t, "top");
    trackMotion(t.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: DUR.short, easing: css(CURVE.out) }));
  };
}

/**
 * 有彈窗開著（body 底下有 .overlay，openSheet 接上去、關掉 170ms 後拿掉）：<html data-overlay>（magic-fx.css 用）。
 * 以前 CSS 直接寫 body:has(> .overlay)：body 當 :has 的主體，頁面上任何地方插入、拿掉一個元素，瀏覽器都把所有 :has 規則
 * 牽涉到的元素重算一次樣式（卡冊捲動每接上、拿掉一排就 150 個）。只看 body 自己的子元素，第一次跳提示時才開始看。
 */
function watchOverlays() {
  const sync = () => {
    document.documentElement.toggleAttribute("data-overlay", !!document.querySelector("body > .overlay"));
    liftToast();
  };
  sync();
  new MutationObserver(sync).observe(document.body, { childList: true });
}

/**
 * 畫面下方的提示。action：{ label, run, key? } 帶一顆按鈕（例如「復原」），這時提示多留一會兒、
 * 可以點；按了就收起來。底下一條線倒數還剩多久；key 是鍵盤上也能按的那個字（見 runToastAction）。
 * 沒帶 action 的跟以前一樣 2.6 秒自己消失。
 */
export function toast(text, { action = null, ms = action ? 5200 : 2600, later = false, thumb = null } = {}) {
  const t = document.getElementById("toast");
  if (!t) return;
  wireToast(t);
  clearTimeout(toastLaterTimer);
  toastLaterTimer = 0;
  // later：不是使用者剛按的、是背景自己發生的事。現在掛著一則帶「復原」的，就別把它擠掉 ——
  // 以前無限抽、Hires 跑著時撤下一張，「復原」幾秒內就被「Hires 好了」蓋掉，按 Z 也沒用了。
  if (later && toastNow && t.dataset.show === "true") {
    toastLater = { text, ms, action };
    return;
  }
  // 上一則還掛著就換下一則（複製完馬上撤下一張）：字和寬度不要一格就換掉，蓋一下章表示是新的一則。
  const replacing = t.dataset.show === "true";
  const parts = [];
  if (thumb) {
    const img = document.createElement("img");
    img.className = "toast-thumb";
    img.src = thumb;
    img.alt = "";
    img.decoding = "async";
    parts.push(img);
  }
  parts.push(document.createTextNode(text));
  t.replaceChildren(...parts);
  toastNow = action;
  if (action) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "toast-action pressable";
    b.textContent = action.label;
    if (action.key) {
      const k = document.createElement("kbd");
      k.textContent = action.key;
      b.append(k);
      b.setAttribute("aria-keyshortcuts", action.key);
    }
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      hideToast();
      action.run();
    });
    t.append(b);
  }
  // 倒數線：每次都是新的一條，動畫從頭跑（CSS 用 --toast-ms）。
  const clock = document.createElement("i");
  clock.className = "toast-clock";
  clock.setAttribute("aria-hidden", "true");
  t.append(clock);
  t.onclick = action ? null : () => hideToast();
  t.style.setProperty("--toast-ms", ms + "ms");
  t.inert = false;
  t.dataset.action = action ? "true" : "false";
  t.dataset.paused = "false";
  placeToast(t, toastPlace());
  t.dataset.show = "true";
  if (replacing && !reducedMotion()) {
    trackMotion(t.animate([{ scale: 0.96, opacity: 0.4 }, { scale: 1, opacity: 1 }], { duration: DUR.short, easing: css(CURVE.out) }));
  }
  clearTimeout(toastTimer);
  toastDeadline = Date.now() + ms;
  toastTimer = setTimeout(hideToast, ms);
}

/** 紙墨風格確認對話框：危險操作預設聚焦「取消」防誤按 Enter，支援 Esc／Tab 焦點循環與彈簧進退場。 */
let activeConfirmClose = null;
let confirmSeq = 0;
export function confirmDialog({
  title = "確認操作",
  message = "",
  confirmLabel = "確定",
  cancelLabel = "取消",
  danger = true,
} = {}) {
  if (activeConfirmClose) activeConfirmClose(false);
  const returnFocus = document.activeElement;
  return new Promise((resolve) => {
    let closed = false;
    const idBase = `mochi-dlg-${Date.now().toString(36)}-${++confirmSeq}`;
    const btnCancel = el("button", { type: "button", class: "btn btn-small pressable" }, cancelLabel);
    const btnOk = el("button", { type: "button", class: `btn btn-small pressable ${danger ? "btn-danger" : "btn-primary"}` }, confirmLabel);
    const bg = el("div", { class: "mochi-dlg-bg" });
    const panel = el(
      "div",
      { class: "mochi-dlg-panel edge-lit", role: "alertdialog", "aria-modal": "true", "aria-labelledby": `${idBase}-t`, "aria-describedby": `${idBase}-b` },
      el("h3", { class: "mochi-dlg-title", id: `${idBase}-t` }, title),
      el("p", { class: "mochi-dlg-body", id: `${idBase}-b` }, message),
      el("div", { class: "mochi-dlg-acts" }, btnCancel, btnOk)
    );
    const root = el("div", { class: "mochi-dlg", id: idBase }, bg, panel);
    document.body.append(root);
    const release = holdOverlay(root);
    lockScroll(idBase);

    const finish = (result) => {
      if (closed) return;
      closed = true;
      if (activeConfirmClose === finish) activeConfirmClose = null;
      document.removeEventListener("keydown", onKey, true);
      release();
      unlockScroll(idBase);
      root.inert = true;
      const done = () => {
        root.remove();
        try { returnFocus?.focus?.({ preventScroll: true }); } catch {}
      };
      if (reducedMotion()) done();
      else {
        trackMotion(bg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.micro, easing: css(CURVE.exit), fill: "forwards" }));
        const a = trackMotion(panel.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(0.95) translateY(4px)" }], { duration: DUR.micro, easing: css(CURVE.exit), fill: "forwards" }));
        settle(a).then(done);
      }
      resolve(result);
    };

    const onKey = (e) => {
      if (openOverlays.at(-1) !== root) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      } else if (e.key === "Tab") {
        e.preventDefault();
        (document.activeElement === btnOk ? btnCancel : btnOk).focus();
      }
    };

    activeConfirmClose = finish;
    document.addEventListener("keydown", onKey, true);
    bg.addEventListener("click", () => finish(false));
    btnCancel.addEventListener("click", () => finish(false));
    btnOk.addEventListener("click", () => finish(true));

    if (!reducedMotion()) {
      trackMotion(bg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.short, easing: css(CURVE.out) }));
      spring(panel, [{ opacity: 0, transform: "translateY(12px) scale(0.95)" }, { opacity: 1, transform: "none" }], "snappy");
    }
    requestAnimationFrame(() => (danger ? btnCancel : btnOk).focus({ preventScroll: true }));
  });
}

// 伺服器的存檔壞了（server.py 回 503 store_corrupt，usage.js 這類背景存檔丟 mochi-store-corrupt）：
// 說一次就好，留久一點，讓人看得到壞掉的檔改名成什麼。
let storeCorruptSaid = false;
globalThis.addEventListener?.("mochi-store-corrupt", (e) => {
  if (storeCorruptSaid) return;
  storeCorruptSaid = true;
  toast(String(e.detail || "伺服器的存檔壞了"), { ms: 15000 });
});

// 瀏覽器的儲存空間滿了、或不允許存（store.js、hand.js 寫 localStorage 失敗）：以前「存不了就算了」，畫面照樣變，
// 重新整理才發現成品牆、偏好卡牌、設定都沒留下。一頁說一次，留久一點。
let storeFullSaid = false;
globalThis.addEventListener?.("mochi-store-full", () => {
  if (storeFullSaid) return;
  storeFullSaid = true;
  toast("瀏覽器存不了資料（滿了或被擋），剛才的變更重新整理就會不見。要留的牌先存成牌組。別清網站資料，廢字簍和規則會一起不見。", { ms: 12000 });
});

// 拖一個檔案進來放開，頁面上沒人接（卡冊、作品冊；墨池、疊印台開著視窗或在挑牌時）：瀏覽器會直接打開那個檔、離開墨池
// （桌面版整個視窗換成那張圖，沒有上一頁可按）。這裡先擋下來，游標顯示不能放。要收圖的地方（quick-parse.js、parse.js）
// 也掛在 window 上、比這裡晚掛，收的時候把 dropEffect 改回 copy、自己處理 drop。
const dragsFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
globalThis.addEventListener?.("dragover", (e) => {
  if (!dragsFiles(e) || e.defaultPrevented) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "none";
});
globalThis.addEventListener?.("drop", (e) => {
  if (dragsFiles(e)) e.preventDefault();
});

/** 那則提示的按鈕已經不對了（它講的那一步之後又動過）：提示還掛著就收掉。換成別則了就不動。 */
export function dropToastAction(action) {
  if (action && toastNow === action) hideToast();
}

// 還救得回來的那幾步，新的在後。上一則「復原」還掛著時又刪一個：先前那個接在後面，復原完這個再輪到它
// （2026-12-28：以前連刪兩個，第一個的「復原」被蓋掉就救不回來）。提示收掉就整疊算了。
let undoStack = [];
let undoPending = 0;
/**
 * 帶「復原」的提示。run 丟錯就說原因、「復原」留著可以再按（以前失敗一次就沒有按鈕了）。
 * key：這一頁有接快捷鍵才給（墨池、卡冊的 Z）。
 */
export function undoToast(text, run, { key } = {}) {
  if (!toastNow?.undo && !undoPending) undoStack = [];
  const item = { text, run, key };
  undoStack.push(item);
  showUndo(item, text);
}
function showUndo(item, text, ms) {
  toast(text, {
    ms,
    action: {
      label: "復原",
      key: item.key,
      undo: true,
      run: async () => {
        undoStack = undoStack.filter((x) => x !== item);
        undoPending++;
        try {
          await item.run();
        } catch (err) {
          undoStack.push(item);
          return showUndo(item, `復原不了：${friendlyError(err)}`, 9000);
        } finally {
          undoPending--;
        }
        // 途中又刪了別的：那則正掛著，不蓋掉。
        const left = undoStack.at(-1);
        if (left && !toastNow) showUndo(left, left.text);
      },
    },
  });
}

/** 提示上那顆按鈕的快捷鍵（墨池的 Z＝復原）：提示還在、快捷鍵對得上就按它，回傳有沒有按到。 */
export function runToastAction(key) {
  const t = document.getElementById("toast");
  const a = toastNow;
  if (!a || !a.key || a.key.toLowerCase() !== String(key).toLowerCase() || !t || t.dataset.show !== "true") return false;
  hideToast();
  a.run();
  return true;
}

/* ---------- 滑鼠停留說明：滑鼠停 800ms，鍵盤聚焦立刻 ---------- */

let tip = null;
let tipTimer = null;
const FINE = typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;

export function attachTip(node, build) {
  node.addEventListener("focus", () => {
    if (node.matches(":focus-visible")) showTip(node, build());
  });
  node.addEventListener("blur", hideTip);
  if (!FINE) return;
  node.addEventListener("pointerenter", () => {
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => showTip(node, build()), 800);
  });
  node.addEventListener("pointerleave", hideTip);
  node.addEventListener("pointerdown", hideTip);
}

function showTip(node, content) {
  if (!node.isConnected || !content || document.body.dataset.dragging === "true") return;
  if (!tip) {
    tip = el("div", { class: "hover-tip", role: "tooltip" });
    document.body.append(tip);
  }
  tip.replaceChildren(content);
  const r = node.getBoundingClientRect();
  const w = 240;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
  tip.style.left = left + "px";
  tip.dataset.show = "true";
  const h = tip.offsetHeight;
  let top = r.top - h - 10;
  if (top < 8) top = r.bottom + 10;
  tip.style.top = top + "px";
}

export function hideTip() {
  clearTimeout(tipTimer);
  if (tip) tip.dataset.show = "false";
}

/**
 * 軟鍵盤擋住的高度放進 --kb。iPhone Safari 的鍵盤蓋在畫面底部，position: fixed; bottom: 0 的東西不會讓位：
 * 手機挑牌抽屜點了搜尋框，底下「合成池 N 張・完成」整條在鍵盤後面按不到。抽屜用它把底邊抬到鍵盤上面。
 * 放大縮小（雙指）時 visualViewport 也會變小，那不是鍵盤：只在沒放大時算。小於 80px 的是網址列伸縮。
 */
function watchKeyboard() {
  const vv = globalThis.visualViewport;
  if (!vv || typeof document === "undefined") return;
  let frame = 0;
  const put = () => {
    frame = 0;
    const kb = Math.abs(vv.scale - 1) < 0.01 ? Math.round(innerHeight - vv.height - vv.offsetTop) : 0;
    const v = kb > 80 ? `${kb}px` : "0px";
    const root = document.documentElement;
    if (root.style.getPropertyValue("--kb") !== v) root.style.setProperty("--kb", v);
  };
  const soon = () => (frame ||= requestAnimationFrame(put));
  vv.addEventListener("resize", soon);
  vv.addEventListener("scroll", soon);
}
watchKeyboard();

/**
 * 浮動小面板（.rf-pop）內容變了：從舊高度平順變過去。長高後會超出畫面就一起往回讓
 * （以前只變高不讓位，手機上 AI補牌的「補入」整顆掉到畫面外）；比畫面還高由 CSS 捲。
 */
export function growPop(box, from) {
  if (!box.isConnected) return;
  box._grow?.cancel();
  const to = box.offsetHeight;
  const side = box.style.top && box.style.top !== "auto" ? "top" : "bottom";
  const at = parseFloat(box.style[side]) || 8;
  const next = Math.max(8, Math.min(at, innerHeight - 8 - to));
  if (next !== at) box.style[side] = `${Math.round(next)}px`;
  const dy = Math.round((at - next) * (side === "top" ? 1 : -1));
  if (reducedMotion() || (Math.abs(to - from) < 2 && !dy)) return;
  box._grow = box.animate(
    [
      { height: `${from}px`, transform: `translateY(${dy}px)`, overflow: "hidden" },
      { height: `${to}px`, transform: "none", overflow: "hidden" },
    ],
    { duration: DUR.short + 60, easing: css(CURVE.travel) }
  );
}

/**
 * 連線錯誤講人話：瀏覽器的「Failed to fetch」這類換成「連不到主機…」，其他的照原樣。
 * 收藏、存牌組、讀詞庫這些地方共用（以前直接把 err.message 貼在提示上）。
 */
export function friendlyError(err) {
  const msg = String(err && err.message ? err.message : err || "");
  if (/failed to fetch|load failed|networkerror|network request failed/i.test(msg)) return "連不到主機：網路斷了，或伺服器沒開";
  // 伺服器轉述的連線錯誤（<urlopen error [WinError 10061] …>）：連不上的一律是 ComfyUI。
  if (/urlopen error/i.test(msg)) return "連不到 ComfyUI";
  return msg;
}
export const isNetError = (err) => friendlyError(err) !== String(err && err.message ? err.message : err || "");

/**
 * 開機到一半出錯（各頁的 boot().catch）：以前整頁停在「正在讀詞庫…」，看不出發生什麼事、也沒辦法自己救。
 * 連不到主機：說清楚、給「重試」。其他（多半是這台瀏覽器的本機存檔讀不懂）：給「重設本機存檔」，
 * 只清 mochi. 開頭的本機資料（成品牆、規則、篩選、偏好卡牌），語言保留；伺服器上的牌組、作品冊、次數不受影響。
 */
export async function bootFailed(err) {
  console.error(err);
  // 主機還在、只是詞庫那一次斷了：各頁 <head> 的開頁守門自動重新載入（最多兩次），不用人按重試。
  if (isNetError(err) && (await globalThis.__bootRetry?.())) return;
  delete document.documentElement.dataset.booting;
  delete document.documentElement.dataset.entering;
  if (document.getElementById("boot-failed")) return;
  const net = isNetError(err);
  const retry = el("button", { class: "btn btn-primary", type: "button", onclick: () => location.reload() }, "重試");
  const reset = el(
    "button",
    {
      class: "btn btn-ghost",
      type: "button",
      onclick: () => {
        if (!confirm(t("清掉這台瀏覽器裡墨池的本機存檔（成品牆、規則、篩選、偏好卡牌）？伺服器上的牌組、作品冊、使用次數不會動。"))) return;
        try {
          for (const k of Object.keys(localStorage)) if (k.startsWith("mochi.") && k !== "mochi.language.v1") localStorage.removeItem(k);
          for (const k of Object.keys(sessionStorage)) if (k.startsWith("mochi.")) sessionStorage.removeItem(k);
        } catch {
          /* 清不了：重新整理照樣試一次 */
        }
        location.reload();
      },
    },
    "重設本機存檔"
  );
  const box = el(
    "div",
    { class: "boot-failed", id: "boot-failed", role: "alert" },
    el("h2", {}, net ? "連不到主機" : "這一頁開不起來"),
    el("p", {}, net ? "網路斷了，或伺服器沒開。網路回來（或開好伺服器）之後按重試。" : "多半是這台瀏覽器裡墨池的本機存檔讀不懂（舊版留下的、或被別的程式改過）。先按重試；還是不行就重設本機存檔。"),
    el("p", { class: "boot-failed-acts" }, retry, net ? null : reset),
    el("details", {}, el("summary", {}, "詳細"), el("pre", { dataset: { noI18n: "" } }, String(err && err.stack ? err.stack : err)))
  );
  document.body.append(box);
  retry.focus({ preventScroll: true });
}
