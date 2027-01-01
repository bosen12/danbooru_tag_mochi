/**
 * 新手導覽（頂欄「教學」右邊的「導覽」）：一步一步帶你用這一頁。
 *   - 畫面變暗、只亮出這一步要看的那一塊，旁邊一個文字小視窗（第幾步、說明、上一步／下一步／結束）。
 *   - 有的步驟要你真的動手（點一張牌、打開字盒…）：做到了打勾、自動到下一步；也可以「跳過這步」。
 *   - 每個房間自己的步驟（tour-steps.js）；手機和電腦指的地方不一樣，找不到目標的步驟自動略過。
 *   - 第一次來這個房間：角落冒出一張小卡「第一次來？一步一步帶你走一遍」，關掉或走完就不再出現。
 *     兩個房間都按了「不用了」，其他房間也不再冒出來（五個房間各問一次太煩）；頂欄的「導覽」照樣在。
 *     自動化測試（navigator.webdriver）不出現，免得擋到別的測試。
 *   - 鍵盤：→／Enter 下一步、← 上一步、Esc 結束（彈窗開著時 Esc 讓給彈窗）。
 * 導覽層的 id 是 "tour"：web/scroll-lock.js 的 NEVER_INERT 有它，彈窗開著時小視窗照樣按得到。
 */
import { el, anyOverlay, wirePopover } from "./ui.js";
import { STEPS, ROOM_ZH } from "./tour-steps.js";
import { DUR, CURVE, css, reducedMotion } from "./motion.js";
import { communityButton } from "./community.js";

const SEEN_KEY = (room) => `mochi.tour.${room}.v1`;
// 按過幾次「不用了」：到 DECLINE_LIMIT 次，還沒去過的房間也不再問。
const DECLINED_KEY = "mochi.tour.declined.v1";
const DECLINE_LIMIT = 2;
const PAD = 8;
const phoneMQ = matchMedia("(max-width: 40rem)");

const icon = (paths) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
/** 桌面選單的一列：圖示、名稱、一句點下去是什麼。 */
const menuRow = (paths, name, note) => [
  el("span", { class: "nav-ico", "aria-hidden": "true", html: icon(paths) }),
  el("span", { class: "nav-text" }, el("b", {}, name), el("small", {}, note)),
];
const ICON = {
  film: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M10.3 9.2v5.6l4.6-2.8z"/>',
  lesson: '<path d="M12 7.2C10.2 5.7 7.4 5 3.5 5v12.6c3.9 0 6.7.7 8.5 2.2 1.8-1.5 4.6-2.2 8.5-2.2V5c-3.9 0-6.7.7-8.5 2.2zM12 7.2v12.6"/>',
  tour: '<path d="M9 3.5H5.5a2 2 0 0 0-2 2V9M15 3.5h3.5a2 2 0 0 1 2 2V9M3.5 15v3.5a2 2 0 0 0 2 2H9"/><path d="M12.2 12.2l8 3-3.5 1.5-1.5 3.5z"/>',
  how: '<circle cx="12" cy="5.5" r="2.3"/><circle cx="6" cy="18.5" r="2.3"/><circle cx="18" cy="18.5" r="2.3"/><path d="M12 7.8V12M6 16.2V14a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2.2"/>',
  odds: '<rect x="3.5" y="4" width="9.5" height="14" rx="2"/><path d="M6.5 8.5h3.5M6.5 11.5h2"/><circle cx="15.5" cy="14.5" r="3.7"/><path d="M18.2 17.2l3 3"/>',
  talk: '<path d="M4 4.5h10.5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H8.5L5 16.5v-3H4A1.5 1.5 0 0 1 2.5 12V6A1.5 1.5 0 0 1 4 4.5z"/><path d="M19 9h1a1.5 1.5 0 0 1 1.5 1.5v6A1.5 1.5 0 0 1 20 18h-1v2.5L15.8 18H12a1.5 1.5 0 0 1-1.4-1"/>',
};

function seen(room) {
  try {
    return localStorage.getItem(SEEN_KEY(room)) === "1";
  } catch {
    return true;
  }
}

function declinedEnough() {
  try {
    return Number(localStorage.getItem(DECLINED_KEY) || 0) >= DECLINE_LIMIT;
  } catch {
    return false;
  }
}

function noteDecline() {
  try {
    localStorage.setItem(DECLINED_KEY, String(Number(localStorage.getItem(DECLINED_KEY) || 0) + 1));
  } catch {
    /* 存不了：照舊每個房間問一次 */
  }
}

function markSeen(room) {
  try {
    localStorage.setItem(SEEN_KEY(room), "1");
  } catch {
    /* 存不了：下次再問一次而已 */
  }
}

const visible = (n) => {
  if (!n || !n.isConnected) return false;
  const r = n.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const s = getComputedStyle(n);
  return s.visibility !== "hidden" && s.display !== "none";
};

/**
 * 這一塊真的看得到的範圍：捲動框裡捲走的、被黏在頂端的頂欄蓋住的都不算。
 * 以前直接拿 getBoundingClientRect：字盒的牌往上捲進頂欄底下，亮框跟著圈到頂欄左半邊。
 * pinned：頂欄裡的、或黏在畫面上的（手機抽屜、浮動鈕）：捲動頁面也不會動，不必為它捲。
 */
function seenRect(node) {
  const r = node.getBoundingClientRect();
  let { top, bottom } = r;
  const mast = document.querySelector(".mast");
  let pinned = !!mast?.contains(node);
  for (let p = node; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.position === "fixed") pinned = true;
    if (p === node || s.overflowY === "visible") continue;
    const b = p.getBoundingClientRect();
    top = Math.max(top, b.top);
    bottom = Math.min(bottom, b.bottom);
  }
  const floor = pinned ? 0 : Math.max(0, mast?.getBoundingClientRect().bottom || 0);
  return { left: r.left, right: r.right, width: r.width, top: Math.max(top, floor), bottom, full: r.height, floor, pinned };
}

/** 要看的那一塊沒露出來才捲，捲到頂欄和底下托盤之間。 */
function reveal(node) {
  const r = seenRect(node);
  if (r.pinned) {
    // 黏在畫面上的不必捲；只有手機往下捲、頂欄收起來的時候要捲回來。
    if (r.bottom < 8) node.scrollIntoView({ block: "center", behavior: "instant" });
    return;
  }
  let low = innerHeight - 40;
  // 很高的（字盒、整本卡冊）看得到六成就夠；不夠就捲到它的開頭，不是捲到一萬張牌的正中間。
  const tall = r.full > (low - r.floor) * 0.6;
  const tray = document.querySelector(".fav-hand")?.getBoundingClientRect();
  // 攤開的偏好卡牌托盤蓋著頁面下緣：規則、成品那幾步以前亮框圈到的是托盤上的牌。
  if (!tall && tray && tray.height > 80 && tray.left < r.right && tray.right > r.left) low = Math.min(low, tray.top - PAD);
  const need = (tall ? (low - r.floor) * 0.6 : r.full) - 4;
  if (Math.min(r.bottom, low) - r.top >= need) return;
  const top = node.getBoundingClientRect().top;
  scrollBy({ top: tall ? top - r.floor - PAD * 2 : top + r.full / 2 - (r.floor + low) / 2, behavior: "instant" });
}

let active = null;

/** 開始這一頁的導覽。from：第幾步開始。 */
export function startTour(room, from = 0) {
  if (active) active.end(false);
  const phone = phoneMQ.matches;
  const steps = (STEPS[room] || []).filter((s) => !s.when || s.when({ phone }));
  if (!steps.length) return;
  markSeen(room);
  document.getElementById("tour-offer")?.remove();

  // 結束時焦點交回打開導覽的那顆（2026-11-20 外部檢查：Esc 結束後焦點掉到 body，下一個 Tab 不知道從哪接）。
  const opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
  const ring = el("div", { class: "tour-ring", "aria-hidden": "true" });
  const dim = el("div", { class: "tour-dim", "aria-hidden": "true" });
  const count = el("span", { class: "tour-count" });
  const title = el("h2", { class: "tour-title", id: "tour-title" });
  const text = el("p", { class: "tour-text" });
  const todo = el("p", { class: "tour-todo" });
  const prev = el("button", { class: "btn btn-small tour-prev", type: "button" }, "上一步");
  const next = el("button", { class: "btn btn-small btn-primary tour-next", type: "button" }, "下一步");
  const skip = el("button", { class: "btn btn-small tour-skip", type: "button" }, "跳過這步");
  const quit = el("button", { class: "tour-quit", type: "button", "aria-label": "結束導覽", title: "結束導覽（Esc）" }, "✕");
  const card = el(
    "div",
    { class: "tour-card", role: "dialog", "aria-modal": "false", "aria-labelledby": "tour-title" },
    el("div", { class: "tour-head" }, count, quit),
    title,
    text,
    todo,
    el("div", { class: "tour-foot" }, prev, skip, next)
  );
  const layer = el("div", { class: "tour", id: "tour" }, dim, ring, card);
  document.body.append(layer);

  let i = -1;
  let timer = 0;
  let doneAt = 0;
  let target = null;
  const still = reducedMotion();

  // 暗幕、亮框換來換去（開場整片暗 → 亮出某一塊）：新出現的那層淡進來，不要一格就換。
  function showLayer(n, on) {
    if (n.hidden !== on) return;
    n.hidden = !on;
    if (on && !still && i >= 0) n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.short, easing: css(CURVE.out) });
  }

  function place() {
    const step = steps[i];
    target = step?.target ? step.target({ phone }) : null;
    const show = target && visible(target);
    const vw = innerWidth;
    const vh = innerHeight;
    const r = show && step.spot !== false ? seenRect(target) : null;
    if (r) {
      const x = Math.max(4, r.left - PAD);
      const y = Math.max(4, r.floor, r.top - PAD);
      ring.style.cssText = `left:${x}px;top:${y}px;width:${Math.min(vw - x - 4, r.width + PAD * 2)}px;height:${Math.max(0, Math.min(vh - 4, r.bottom + PAD) - y)}px`;
      showLayer(ring, true);
      showLayer(dim, false);
    } else {
      showLayer(ring, false);
      // 沒有要亮的東西（開場、結尾）：整片變暗；步驟說「不要暗」（彈窗開著時）就不蓋。
      showLayer(dim, step?.dim !== false);
    }
    // 小視窗：手機貼在上或下（避開亮的那塊）；電腦放在目標下面，放不下就上面，再不行就旁邊，都夾在畫面裡。
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    let left;
    let top;
    if (!r) {
      left = (vw - cw) / 2;
      top = phone ? vh - ch - 12 : (vh - ch) / 2;
    } else {
      const mid = (r.top + Math.min(vh, r.bottom)) / 2;
      if (phone) {
        left = (vw - cw) / 2;
        top = mid > vh / 2 ? 12 : vh - ch - 12;
      } else if (r.bottom + PAD + 12 + ch < vh) {
        left = r.left + r.width / 2 - cw / 2;
        top = r.bottom + PAD + 12;
      } else if (r.top - PAD - 12 - ch > r.floor) {
        left = r.left + r.width / 2 - cw / 2;
        top = r.top - PAD - 12 - ch;
      } else if (r.right + PAD + 16 + cw < vw) {
        left = r.right + PAD + 16;
        top = mid - ch / 2;
      } else {
        left = r.left - PAD - 16 - cw;
        top = mid - ch / 2;
      }
    }
    card.style.left = `${Math.round(Math.max(8, Math.min(vw - cw - 8, left)))}px`;
    card.style.top = `${Math.round(Math.max(8, Math.min(vh - ch - 8, top)))}px`;
  }

  function go(n) {
    if (n < 0) n = 0;
    if (n >= steps.length) return end(true);
    // 找不到目標的步驟（這個畫面沒有那個東西）往同一個方向略過。
    const dir = n >= i ? 1 : -1;
    const shows = (s) => !s.target || visible(s.target({ phone }));
    while (n >= 0 && n < steps.length && !shows(steps[n])) n += dir;
    if (n >= steps.length) return end(true);
    if (n < 0) n = 0;
    i = n;
    doneAt = 0;
    const step = steps[i];
    step.enter?.({ phone });
    count.textContent = `${ROOM_ZH[room]}導覽・${i + 1} / ${steps.length}`;
    title.textContent = step.title;
    text.textContent = step.text;
    todo.textContent = step.wait ? `👉 ${step.todo || "做做看，做到了會自動到下一步。"}` : "";
    todo.hidden = !step.wait;
    card.dataset.wait = step.wait ? "true" : "false";
    card.dataset.done = "false";
    prev.disabled = i === 0;
    skip.hidden = !step.wait;
    next.hidden = !!step.wait;
    next.textContent = i === steps.length - 1 ? "完成" : "下一步";
    const t = step.target ? step.target({ phone }) : null;
    if (t && visible(t)) reveal(t);
    const was = card.isConnected && card.style.left ? card.getBoundingClientRect() : null;
    place();
    // 換一步：小視窗從原本的位置滑到新位置，字淡進來（只動 translate／opacity）。
    if (was && !still) {
      const now = card.getBoundingClientRect();
      const dx = was.left - now.left;
      const dy = was.top - now.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) card.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], { duration: DUR.medium, easing: css(CURVE.out) });
      for (const n of [title, text, todo]) n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.short, easing: css(CURVE.out) });
    }
    (step.wait ? skip : next).focus({ preventScroll: true });
  }

  function tick() {
    if (i < 0) return;
    const step = steps[i];
    // 分頁在背景：位置不用每 250ms 量、寫一次（看不到）；「做到了沒」照樣檢查，回到前景再對一次位置。
    if (!document.hidden) place();
    if (step.wait && !doneAt && step.wait({ phone })) {
      doneAt = performance.now();
      card.dataset.done = "true";
      todo.textContent = "✓ 做到了！";
    }
    if (doneAt && performance.now() - doneAt > 650) go(i + 1);
  }

  function end(done) {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onShow);
    removeEventListener("keydown", onKey, true);
    removeEventListener("resize", place);
    removeEventListener("scroll", onScroll, true);
    active = null;
    const focusNow = document.activeElement;
    if (!focusNow || focusNow === document.body || layer.contains(focusNow)) {
      const back = opener?.isConnected && !layer.contains(opener) ? opener : document.getElementById("tour-btn");
      back?.focus({ preventScroll: true });
    }
    // 收掉：整層淡出、小視窗往下沉一點，再拿掉。
    if (still) layer.remove();
    else {
      layer.style.pointerEvents = "none";
      card.style.pointerEvents = "none";
      card.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(6px) scale(0.98)" }], { duration: DUR.short, easing: css(CURVE.exit), fill: "forwards" });
      let removed = false;
      const cleanup = () => {
        if (removed) return;
        removed = true;
        clearTimeout(dropTimer);
        layer.remove();
      };
      const dropTimer = setTimeout(cleanup, DUR.short + 250);
      layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.short, easing: css(CURVE.exit), fill: "forwards" }).finished.then(cleanup, cleanup);
    }
    if (done) markSeen(room);
  }

  const onScroll = () => place();
  const onShow = () => !document.hidden && place();
  const onKey = (e) => {
    if (anyOverlay() && !e.target?.closest?.("#tour")) return; // 彈窗開著：鍵盤讓給彈窗
    if (e.target?.closest?.("input, textarea, select, [contenteditable]")) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      end(false);
    } else if (e.key === "ArrowRight" && !steps[i]?.wait) {
      e.preventDefault();
      e.stopPropagation();
      go(i + 1);
    } else if (e.key === "ArrowLeft" && i > 0) {
      e.preventDefault();
      e.stopPropagation();
      go(i - 1);
    }
  };
  prev.addEventListener("click", () => go(i - 1));
  next.addEventListener("click", () => go(i + 1));
  skip.addEventListener("click", () => go(i + 1));
  quit.addEventListener("click", () => end(false));
  addEventListener("keydown", onKey, true);
  addEventListener("resize", place);
  addEventListener("scroll", onScroll, true);
  // 用計時器（不靠 rAF）：分頁在背景、版面在動（抽屜滑出、牌飛進池子）時照樣跟得上。
  timer = setInterval(tick, 250);
  document.addEventListener("visibilitychange", onShow);
  active = { end };
  go(from);
  // 開場：暗幕淡進來，小視窗往上浮出來（若 go(from) 已立即結束導覽則不再淡入）。
  if (!still && active?.end === end) {
    layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.short, easing: css(CURVE.out) });
    card.animate([{ opacity: 0, transform: "translateY(10px) scale(0.98)" }, { opacity: 1, transform: "none" }], { duration: DUR.medium, easing: css(CURVE.out) });
  }
  return active;
}

/** 頂欄「教學」右邊的「導覽」，加上第一次來的邀請卡。 */
export function mountTour(room) {
  const learn = document.querySelector('.mast-extra[href="tutorial.html"]');
  if (learn && !document.getElementById("tour-btn")) {
    const b = el("button", { class: "mast-extra tour-btn", id: "tour-btn", type: "button", title: `一步一步帶你用${ROOM_ZH[room]}（文字導覽，配合畫面操作）` }, "導覽");
    b.addEventListener("click", () => startTour(room));
    learn.after(b);
    // 介紹影片、教學、導覽、原理包成一組：窄螢幕放不下時整組一起換行，不會只有「導覽」自己掉到下一行。
    const links = el("span", { class: "mast-links" });
    const intro = document.querySelector('.mast-extra[href="intro.html"]');
    const arch = document.querySelector('.mast-extra[href="arch.html"]');
    (intro && intro.parentElement === learn.parentElement ? intro : learn).before(links);
    const items = [intro, learn, b, arch].filter(n => n && n.parentElement === links.parentElement);
    const replay = el("a", { class: "mast-extra", href: "replay.html", target: "_blank", rel: "noopener", title: "補牌解析：一步步看 AI 怎麼選牌，也能比較「避開重複」關和開" });
    items.push(replay);
    const community = communityButton();
    // 桌面選單裡每一列多圖示和說明；窄螢幕照舊是一排只有名字的字連結。
    const rows = [
      [intro, "介紹影片", ICON.film, "三分鐘看完墨池能做什麼"],
      [learn, "教學", ICON.lesson, "看影片學放牌、抽牌、付印"],
      [b, "導覽", ICON.tour, "跟著畫面，一步一步動手做"],
      [arch, "原理", ICON.how, "一張圖是怎麼抽出來的"],
      [replay, "補牌解析", ICON.odds, "看 AI 怎麼選牌、多常抽到"],
      [community, "加入 Discord", ICON.talk, "分享作品、問用法，也有 GitHub"],
    ].filter(([n]) => n);
    // 手機第一排只有三百多 px：六個連結照全名放不下，整排掉到第二行，分頁鈕開頁時往下跳 38px
    // （390 寬，2026-12-24）。連結一個都不少，只把最長的兩個字改短；轉成橫的就換回全名。
    const phone = matchMedia("(max-width: 34rem)");
    const short = new Map([[replay, "解析"], [intro, "影片"]]);
    const inSocial = room === "mochi" || room === "fuse";
    const label = (inMenu) => {
      for (const [n, name, paths, note] of rows) {
        // 只有墨池、疊印台有社群選單；其他房間它一直是頂欄上的字連結。
        if (inMenu && (n !== community || inSocial)) n.replaceChildren(...menuRow(paths, name, note));
        else n.textContent = n === community ? "社群" : (phone.matches && short.get(n)) || name;
      }
    };
    label(false);
    if (!("showPopover" in HTMLElement.prototype)) {
      phone.addEventListener("change", () => label(false));
      links.append(...items, community);
    } else {
      // Keep the original controls and listeners when crossing the desktop breakpoint.
      const menu = (id, label, children) => {
        const trigger = el("button", { type: "button", class: "desk-trigger", popovertarget: id }, label,
          el("span", { class: "desk-caret", "aria-hidden": "true", html: icon('<path d="M7 10l5 5 5-5"/>') }));
        const panel = el("div", { id, class: "desk-menu nav-menu", popover: "auto" });
        wirePopover(panel, () => trigger);
        panel.addEventListener("beforetoggle", e => trigger.toggleAttribute("data-open", e.newState === "open"));
        panel.addEventListener("click", e => {
          if (e.target.closest("a,button")) panel.hidePopover();
        }, true);
        links.append(trigger, panel);
        return { panel, children };
      };
      const menus = [menu("learn-menu", "學習", items)];
      const social = inSocial ? menu("social-menu", "社群", [community]) : null;
      if (social) menus.push(social);
      const desktop = matchMedia("(min-width: 64rem)");
      function layout() {
        label(desktop.matches);
        for (const {panel, children} of menus) {
          panel.hidePopover();
          (desktop.matches ? panel : links).append(...children);
        }
        if (!social) return links.append(community);
        const dc = document.getElementById("dc-btn");
        if (dc) (desktop.matches ? social.panel : document.getElementById("mast-tools")).append(dc);
      }
      desktop.addEventListener("change", layout);
      phone.addEventListener("change", layout);
      layout();
    }
  }
  if (navigator.webdriver) return;
  // 第一次來：等頁面安定一下再冒出來，不跟開場動畫搶。角落的小卡，不搶焦點、不擋操作。
  // 2026-11-20 外部檢查：以前先跳 Discord 邀請（蓋住操作區、搶走焦點），關掉才輪到導覽；
  // 第一件事應該是挑牌。Discord 改成印好第一張圖、閒下來之後才問（askCommunityAfterFirstImage）。
  setTimeout(() => {
    if (seen(room) || declinedEnough() || active || document.getElementById("tour-offer")) return;
    offerTour(room);
  }, 1400);
}

/** 第一次來這個房間的邀請卡（角落）。 */
function offerTour(room) {
  const close = () => {
    markSeen(room);
    noteDecline();
    if (reducedMotion()) return offer.remove();
    offer.style.pointerEvents = "none";
    offer.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(8px)" }], { duration: DUR.short, easing: css(CURVE.exit), fill: "forwards" }).finished.then(() => offer.remove(), () => offer.remove());
  };
  const offer = el(
    "div",
    { class: "tour-offer", id: "tour-offer", role: "dialog", "aria-label": "新手導覽" },
    el("p", {}, el("b", {}, `第一次來${ROOM_ZH[room]}？`), el("span", {}, "一步一步帶你走一遍，邊看邊操作，大約一分鐘。")),
    el(
      "div",
      { class: "tour-offer-foot" },
      el("button", { class: "btn btn-small btn-primary", type: "button", onclick: () => startTour(room) }, "開始導覽"),
      el("button", { class: "btn btn-small", type: "button", onclick: close }, "不用了")
    )
  );
  document.body.append(offer);
}
