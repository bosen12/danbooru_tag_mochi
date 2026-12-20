import { el, wirePopover } from "./ui.js";
import { flip, leave, DUR } from "./motion.js";
import { t } from "./i18n.js";

// Keep completed desktop searches in this tab only. Never save IME fragments.
export function wireCardSearch(input, host) {
  const desktop = matchMedia("(min-width: 64rem)");
  const key = "mochi.cardSearch.v1";
  let recent = [];
  function loadRecent() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key));
      recent = Array.isArray(saved) ? saved.filter(v => typeof v === "string" && v.length <= 100).slice(0, 6) : [];
    } catch {}
    show.hidden = !recent.length;
  }
  const show = el("button", { type: "button", class: "search-recent", title: "最近搜尋", "aria-label": "最近搜尋", popovertarget: "recent-queries" }, "↶");
  const menu = el("div", { id: "recent-queries", class: "desk-menu", popover: "auto" });
  if (!menu.showPopover) return;
  host.append(show, menu);
  wirePopover(menu, () => input);
  loadRecent();
  addEventListener("pageshow", event => {
    if (event.persisted) {
      menu.hidePopover();
      loadRecent();
    }
  });
  const save = entries => {
    recent = entries;
    show.hidden = !recent.length;
    try { sessionStorage.setItem(key, JSON.stringify(entries)); } catch {}
  };
  function remember() {
    const word = input.value.trim();
    if (desktop.matches && word && word.length <= 100 && recent[0] !== word)
      save([word, ...recent.filter(v => v !== word)].slice(0, 6));
  }
  input.addEventListener("change", remember);
  input.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) remember();
  });
  function result(word) {
    const choose = el("button", { type: "button", "data-no-i18n": true, onclick: () => {
      menu.hidePopover();
      input.value = word;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
    } }, word);
    const remove = el("button", { type: "button", "aria-label": t("刪除") + " " + word, onclick: () => {
      if (row.inert) return;
      save(recent.filter(v => v !== word));
      if (!recent.length) {
        menu.hidePopover();
        input.focus();
        return;
      }
      row.inert = true;
      (row.nextElementSibling?.querySelector("button") || row.previousElementSibling?.querySelector("button"))?.focus();
      leave(row, () => {
        if (row.isConnected) flip(menu, () => row.remove());
      }, { duration: DUR.micro });
    } }, "×");
    const row = el("div", { class: "recent-row" }, choose, remove);
    return row;
  }
  menu.addEventListener("beforetoggle", e => {
    if (e.newState !== "open") return;
    menu.replaceChildren(el("strong", {}, "最近搜尋"), ...recent.map(result),
      el("button", { type: "button", onclick: () => {
        menu.hidePopover();
        save([]);
        input.focus();
      } }, "清除紀錄"));
  });
  const original = input.placeholder;
  if (input.id === "book-q") {
    input.addEventListener("focus", () => {
      if (desktop.matches) input.placeholder = t("Enter 開啟首張，↓ 移到牌面");
    });
    input.addEventListener("blur", sync);
  }
  function sync() {
    // 墨池字盒照最早的寫法（「…（按 / 跳到這裡）」）；卡冊用短的，游標進去時換成按鍵說明
    input.placeholder = desktop.matches && input.id === "book-q" ? t("找牌：紅髮、red hair…") : original;
    if (!desktop.matches) menu.hidePopover();
  }
  desktop.addEventListener("change", sync);
  sync();
}

export function clearSearchButton(input) {
  return el("button", { type: "button", class: "btn btn-small", onclick: () => {
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
  } }, "清除搜尋");
}

// 保留匯出介面；直排書脊不對整個卡名鋪底色（避免搜尋時像滑鼠反白）。
export function markMatch(node) {
  node?.querySelector(".card-name")?.classList.remove("search-hit");
}
