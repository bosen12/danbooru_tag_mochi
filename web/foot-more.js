/**
 * 彈窗底部的按鈕：電腦上一排攤開；手機上只留主鈕＋「⋯」，其他的收進「⋯」打開的小選單。
 * 手機的彈窗底部只有一排寬，五顆按鈕會擠成兩三排、把圖往上推（作品冊、日誌的詳情）。
 *
 *   footMore(primary, rest)  回傳要放進 openSheet({ foot }) 的那一串
 * 選單從「⋯」往上長；點選單裡的按鈕照原本的動作做，做完選單收起來（「再按一次才刪」那種會留著讓人按第二次）。
 */
import { el } from "./ui.js";


export const NARROW = "(max-width: 40rem)";

export function footMore(primary, rest, { narrow = matchMedia(NARROW).matches } = {}) {
  const items = rest.filter(Boolean);
  if (!narrow || !items.length) return [primary, ...items];
  const menu = el("div", { class: "foot-more-menu", role: "menu", hidden: true }, items);
  for (const b of items) b.setAttribute("role", "menuitem");
  const btn = el(
    "button",
    { class: "btn btn-small foot-more-btn", type: "button", "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": "更多動作", title: "更多動作" },
    "⋯"
  );
  const wrap = el("div", { class: "foot-more" }, btn, menu);
  const outside = (e) => {
    if (!wrap.contains(e.target)) shut();
  };
  // Esc 先收選單、焦點還給「⋯」；第二下才關詳情。掛在 window 的捕獲階段：詳情（ui.js）掛在 document 的捕獲階段，
  // 以前它先收到，一次 Esc 選單、詳情一起關掉，焦點掉回頁面（2026-11-20 第五輪檢查）。
  const onKey = (e) => {
    if (menu.hidden || e.isComposing) return;
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      const list = items.filter(b => !b.disabled && !b.hidden && b.getAttribute("aria-disabled") !== "true");
      const i = list.indexOf(document.activeElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 :
        (i + (e.key === "ArrowUp" ? -1 : 1) + list.length) % list.length;
      list[next]?.focus();
      return;
    }
    if (e.key !== "Escape") return;
    e.stopPropagation();
    shut();
    btn.focus({ preventScroll: true });
  };
  function shut() {
    if (menu.hidden) return;
    observer.disconnect();
    menu.inert = true;
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("focusin", outside, true);
    removeEventListener("keydown", onKey, true);
  }
  function open() {
    observer.observe(document.body, { childList: true, subtree: true });
    menu.inert = false;
    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    addEventListener("keydown", onKey, true);
    items.find(b => !b.disabled && !b.hidden)?.focus({ preventScroll: true });
  }
  btn.addEventListener("click", () => (menu.hidden ? open() : shut()));
  // 切換詳情會直接替換整個 footer，無須等下一次點擊才清掉全域事件。
  const observer = new MutationObserver(() => {
    if (!wrap.isConnected) shut();
  });
  // 選單裡按下去：照原本的動作做完再收。武裝中的刪除鈕留著給第二下。
  menu.addEventListener("click", (e) => {
    const b = e.target.closest("button, a");
    if (!b) return;
    queueMicrotask(() => {
      if (b.dataset.armed === "true" || menu.hidden) return;
      const restore = menu.contains(document.activeElement);
      shut();
      if (restore && btn.isConnected) btn.focus({ preventScroll: true });
    });
  });
  return [primary, wrap];
}
