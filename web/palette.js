/**
 * 全站指令面板（Ctrl+K / ⌘+K）：跨房間快速跳轉、切換外觀與動效強度、觸發本頁常用工具。
 *
 * - 依紙墨視覺語言設計，套用 .edge-lit 1px 高光描邊與滑動選取指示器（.pal-ind）
 * - 支援中英文關鍵字與中文子序列比對（如「測詞」→「解析池」、「深」→「深色」），命中字以 <mark> 標亮
 * - 掛進 ui.js 的 holdOverlay 堆疊，Esc 只關面板並還原原焦點
 */
import { el, holdOverlay } from "./ui.js";
import { spring, trackMotion, settle, reducedMotion, DUR, CURVE, css } from "./motion.js";
import { t } from "./i18n.js";

const PAGES = [
  { id: "mochi", href: "./", label: "墨池", hint: "抽牌與生圖", kw: "mochi index draw pool 墨池 抽牌 生圖 合成池 主頁" },
  { id: "fuse", href: "fuse.html", label: "疊印台", hint: "四張試印與微調", kw: "fuse proof overprint 疊印台 試印 付印" },
  { id: "book", href: "book.html", label: "卡冊", hint: "翻牌、分組與自製牌", kw: "book library cards 卡冊 牌庫 自製牌 偏好" },
  { id: "album", href: "album.html", label: "作品冊", hint: "收藏、出圖日誌與模型", kw: "album gallery works log 作品冊 收藏 日誌 模型" },
  { id: "parse", href: "parse.html", label: "解析池", hint: "從圖片認出提示詞", kw: "parse tagger wd14 image 解析池 認圖 圖片" },
];

const MOTION_OPTS = [
  ["auto", "跟隨系統", "system auto 跟隨 系統"],
  ["full", "完整", "full motion 完整 動效"],
  ["light", "輕量", "light motion 輕量 省電"],
  ["minimal", "極簡", "minimal motion 極簡"],
  ["off", "關閉", "off reduce none 關閉 無動效"],
];

let currentRoom = null;
let wired = false;
let root = null;
let list = [];
let sel = 0;
let isOpen = false;
let releaseOverlay = null;
let returnFocus = null;

function detectRoom() {
  if (currentRoom) return currentRoom;
  const p = String(globalThis.location?.pathname || "").toLowerCase();
  if (p.endsWith("fuse.html")) return "fuse";
  if (p.endsWith("book.html")) return "book";
  if (p.endsWith("album.html")) return "album";
  if (p.endsWith("parse.html")) return "parse";
  return "mochi";
}

function clickIf(selector) {
  const node = document.querySelector(selector);
  if (!node || node.disabled || node.hidden) return false;
  node.click();
  return true;
}

function visibleEl(selector) {
  const node = document.querySelector(selector);
  if (!node || node.disabled || node.hidden) return null;
  if (node.closest?.("[hidden]")) return null;
  return node;
}

function buildEntries() {
  const out = [];
  const room = detectRoom();
  for (const p of PAGES) {
    const here = p.id === room;
    out.push({
      label: t(p.label),
      hint: here ? t("目前頁面") : t(p.hint),
      badge: here ? t("目前") : "",
      hay: `${p.label} ${t(p.label)} ${p.hint} ${t(p.hint)} ${p.kw}`.toLowerCase(),
      run: () => { if (!here) location.href = p.href; },
    });
  }

  const searchInput = visibleEl("#lib-q, #case-q, #book-q, #album-q");
  if (searchInput) {
    out.push({
      label: t("跳到搜尋框"),
      hint: "/",
      hay: `search find 搜尋 找牌 找作品 ${t("跳到搜尋框")}`.toLowerCase(),
      run: () => { searchInput.focus(); searchInput.select?.(); },
    });
  }

  if (visibleEl(".go-stop")) {
    out.push({
      label: t("停止生圖"),
      hint: "Esc",
      hay: `stop cancel interrupt 停止 中斷 生圖 ${t("停止生圖")}`.toLowerCase(),
      run: () => clickIf(".go-stop"),
    });
  }
  if (visibleEl("#go-btn")) {
    out.push({
      label: t("抽並生圖"),
      hint: "G",
      hay: `generate draw go 抽並生圖 生圖 付印 ${t("抽並生圖")}`.toLowerCase(),
      run: () => clickIf("#go-btn"),
    });
  }
  if (visibleEl("#draw-only-btn")) {
    out.push({
      label: t("只抽牌"),
      hint: "P",
      hay: `draw cards only 只抽牌 抽牌 ${t("只抽牌")}`.toLowerCase(),
      run: () => clickIf("#draw-only-btn"),
    });
  }
  if (visibleEl("#reroll")) {
    out.push({
      label: t("換一批試印"),
      hint: "R",
      hay: `reroll proof 換一批 試印 ${t("換一批試印")}`.toLowerCase(),
      run: () => clickIf("#reroll"),
    });
  }
  if (visibleEl("#pool-ai-fill, #ai-fill-btn")) {
    out.push({
      label: t("AI補牌"),
      hint: t("動作"),
      hay: `smart fill ai complete suggest 靈感 補牌 推薦 ${t("AI補牌")}`.toLowerCase(),
      run: () => clickIf("#pool-ai-fill") || clickIf("#ai-fill-btn"),
    });
  }
  if (visibleEl("#decks-btn")) {
    out.push({
      label: t("打開牌組"),
      hint: t("動作"),
      hay: `decks preset 牌組 ${t("打開牌組")}`.toLowerCase(),
      run: () => clickIf("#decks-btn"),
    });
  }
  if (visibleEl("#image-btn")) {
    out.push({
      label: t("從圖片解析成牌"),
      hint: t("動作"),
      hay: `image parse wd14 從圖 解析 ${t("從圖片解析成牌")}`.toLowerCase(),
      run: () => clickIf("#image-btn"),
    });
  }
  if (visibleEl("#lora-pick-btn")) {
    out.push({
      label: t("選 LoRA"),
      hint: "L",
      hay: `lora model 選 lora ${t("選 LoRA")}`.toLowerCase(),
      run: () => clickIf("#lora-pick-btn"),
    });
  }
  if (visibleEl("#ckpt-pick-btn")) {
    out.push({
      label: t("選底模"),
      hint: "M",
      hay: `checkpoint ckpt model 底模 ${t("選底模")}`.toLowerCase(),
      run: () => clickIf("#ckpt-pick-btn"),
    });
  }
  if (visibleEl("#ai-chat-btn")) {
    out.push({
      label: t("開關 AI 助手"),
      hint: t("動作"),
      hay: `ai assistant chat 助手 助理 對話 ${t("開關 AI 助手")}`.toLowerCase(),
      run: () => clickIf("#ai-chat-btn"),
    });
  }

  const themeBtn = document.getElementById("theme-btn") || document.querySelector(".theme-btn, [data-theme-toggle]");
  if (themeBtn) {
    out.push({
      label: t("切換深淺外觀"),
      hint: t("外觀"),
      hay: `theme dark light appearance 深色 淺色 外觀 主題 ${t("切換深淺外觀")}`.toLowerCase(),
      run: () => themeBtn.click(),
    });
  }

  if (typeof globalThis.setMochiMotion === "function") {
    const curMotion = document.documentElement.dataset.motion || "auto";
    for (const [val, label, kw] of MOTION_OPTS) {
      out.push({
        label: `${t("動效強度")}：${t(label)}`,
        hint: curMotion === val ? t("目前") : t("動效"),
        hay: `motion 動效 ${label} ${t(label)} ${kw}`.toLowerCase(),
        run: () => globalThis.setMochiMotion(val),
      });
    }
  }

  if (visibleEl("#settings-btn")) {
    out.push({
      label: t("打開設定"),
      hint: t("動作"),
      hay: `settings preferences 設定 聲音 螢幕保護 動效 ${t("打開設定")}`.toLowerCase(),
      run: () => clickIf("#settings-btn"),
    });
  }
  if (visibleEl("#help-btn")) {
    out.push({
      label: t("快捷鍵說明"),
      hint: "?",
      hay: `keys shortcuts help 快捷鍵 說明 ${t("快捷鍵說明")}`.toLowerCase(),
      run: () => clickIf("#help-btn"),
    });
  }
  out.push({
    label: t("回到頂端"),
    hint: t("動作"),
    hay: `top scroll 頂端 回到上面 ${t("回到頂端")}`.toLowerCase(),
    run: () => window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" }),
  });
  return out;
}

function score(item, q) {
  if (!q) return 1;
  const low = item.label.toLowerCase();
  if (low.startsWith(q)) return 4;
  if (low.includes(q)) return 3;
  if (item.hay.includes(q)) return 2;
  let k = 0;
  for (const ch of low) if (ch === q[k]) k++;
  return k === q.length ? 0.5 : 0;
}

function highlightNode(text, q) {
  const span = el("span", { class: "pal-label", "data-no-i18n": "" });
  if (!q) {
    span.textContent = text;
    return span;
  }
  const idx = text.toLowerCase().indexOf(q);
  if (idx < 0) {
    span.textContent = text;
    return span;
  }
  if (idx > 0) span.append(document.createTextNode(text.slice(0, idx)));
  span.append(el("mark", {}, text.slice(idx, idx + q.length)));
  if (idx + q.length < text.length) span.append(document.createTextNode(text.slice(idx + q.length)));
  return span;
}

function moveInd(jump) {
  if (!root) return;
  const ul = root.querySelector(".pal-list");
  const ind = ul.querySelector(".pal-ind");
  const it = ul.querySelector(`.pal-item[data-i="${sel}"]`);
  for (const node of ul.querySelectorAll(".pal-item")) {
    node.setAttribute("aria-selected", String(Number(node.dataset.i) === sel));
  }
  root.querySelector("input").setAttribute("aria-activedescendant", it ? it.id : "");
  if (!ind || !it) {
    if (ind) ind.style.opacity = "0";
    return;
  }
  ind.style.opacity = "1";
  ind.classList.toggle("is-jump", !!jump || reducedMotion());
  ind.style.transform = `translateY(${it.offsetTop}px)`;
  ind.style.height = `${it.offsetHeight}px`;
  const top = it.offsetTop;
  const bot = top + it.offsetHeight;
  if (top < ul.scrollTop) ul.scrollTop = Math.max(0, top - 6);
  else if (bot > ul.scrollTop + ul.clientHeight) ul.scrollTop = bot - ul.clientHeight + 6;
}

function renderList() {
  const q = root.querySelector("input").value.trim().toLowerCase();
  list = buildEntries()
    .map((e) => ({ e, s: score(e, q) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.e);
  sel = Math.min(sel, Math.max(0, list.length - 1));
  const ul = root.querySelector(".pal-list");
  const ind = el("li", { class: "pal-ind", "aria-hidden": "true" });
  if (!list.length) {
    const empty = el("li", { class: "pal-empty", "data-no-i18n": "" }, `${t("找不到符合的指令")}「${q}」`);
    ul.replaceChildren(ind, empty);
    moveInd(true);
    return;
  }
  const rows = list.map((item, i) =>
    el(
      "li",
      {
        class: "pal-item",
        role: "option",
        id: `pal-o-${i}`,
        dataset: { i: String(i) },
        "aria-selected": String(i === sel),
      },
      highlightNode(item.label, q),
      el("span", { class: "pal-hint", "data-no-i18n": "" }, item.hint)
    )
  );
  ul.replaceChildren(ind, ...rows);
  moveInd(true);
}

function runAt(index) {
  const item = list[index];
  if (!item) return;
  closePalette({ restoreFocus: false });
  item.run();
}

function build() {
  const input = el("input", {
    type: "text",
    class: "pal-input",
    placeholder: t("前往房間或執行動作…"),
    "aria-label": t("指令面板搜尋"),
    role: "combobox",
    "aria-expanded": "true",
    "aria-controls": "mochi-pal-list",
    autocomplete: "off",
    spellcheck: "false",
  });
  const ul = el("ul", { class: "pal-list", id: "mochi-pal-list", role: "listbox" });
  const bg = el("div", { class: "pal-bg" });
  const panel = el(
    "div",
    { class: "pal-panel edge-lit", role: "dialog", "aria-modal": "true", "aria-label": t("快速指令") },
    el("div", { class: "pal-search" }, input, el("kbd", {}, "Esc")),
    ul,
    el(
      "div",
      { class: "pal-foot" },
      el("span", {}, el("kbd", {}, "↑"), el("kbd", {}, "↓"), " ", t("選擇")),
      el("span", {}, el("kbd", {}, "Enter"), " ", t("執行"))
    )
  );
  root = el("div", { class: "pal", id: "mochi-palette", hidden: true }, bg, panel);
  document.body.append(root);

  input.addEventListener("input", () => {
    sel = 0;
    renderList();
  });
  input.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!list.length) return;
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
      moveInd(false);
    } else if (e.key === "Home") {
      e.preventDefault();
      if (!list.length) return;
      sel = 0;
      moveInd(false);
    } else if (e.key === "End") {
      e.preventDefault();
      if (!list.length) return;
      sel = list.length - 1;
      moveInd(false);
    } else if (e.key === "Enter") {
      e.preventDefault();
      runAt(sel);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closePalette();
    } else if (e.key === "Tab") {
      e.preventDefault();
    }
  });
  ul.addEventListener("pointermove", (e) => {
    const it = e.target.closest?.(".pal-item");
    if (it && Number(it.dataset.i) !== sel) {
      sel = Number(it.dataset.i);
      moveInd(false);
    }
  });
  ul.addEventListener("click", (e) => {
    const it = e.target.closest?.(".pal-item");
    if (it) runAt(Number(it.dataset.i));
  });
  bg.addEventListener("click", () => closePalette());
}

export function openPalette() {
  if (!root) build();
  if (isOpen) return;
  isOpen = true;
  returnFocus = document.activeElement;
  releaseOverlay = holdOverlay(root);
  root.inert = false;
  root.hidden = false;
  const input = root.querySelector("input");
  input.placeholder = t("前往房間或執行動作…");
  input.value = "";
  sel = 0;
  renderList();
  input.focus({ preventScroll: true });
  const panel = root.querySelector(".pal-panel");
  const bg = root.querySelector(".pal-bg");
  panel.getAnimations().forEach((a) => a.cancel());
  bg.getAnimations().forEach((a) => a.cancel());
  if (!reducedMotion()) {
    spring(panel, [{ opacity: 0, transform: "translateY(-10px) scale(0.97)" }, { opacity: 1, transform: "none" }], "snappy");
    trackMotion(bg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.short, easing: css(CURVE.out) }));
  }
}

export function closePalette({ restoreFocus = true } = {}) {
  if (!isOpen) return;
  isOpen = false;
  releaseOverlay?.();
  releaseOverlay = null;
  root.inert = true;
  const panel = root.querySelector(".pal-panel");
  const bg = root.querySelector(".pal-bg");
  panel.getAnimations().forEach((a) => a.cancel());
  bg.getAnimations().forEach((a) => a.cancel());
  const finish = () => {
    if (isOpen) return;
    root.hidden = true;
    panel.getAnimations().forEach((a) => a.cancel());
    bg.getAnimations().forEach((a) => a.cancel());
    if (restoreFocus) {
      try { returnFocus?.focus?.({ preventScroll: true }); } catch {}
    }
  };
  if (reducedMotion()) return finish();
  trackMotion(bg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.micro, easing: css(CURVE.exit), fill: "forwards" }));
  const anim = trackMotion(panel.animate(
    [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(0.98) translateY(-4px)" }],
    { duration: DUR.micro, easing: css(CURVE.exit), fill: "forwards" }
  ));
  settle(anim).then(finish);
}

export function togglePalette() {
  if (isOpen) closePalette();
  else openPalette();
}

export function initPalette(room = null) {
  if (room) currentRoom = room;
  if (wired || typeof document === "undefined") return;
  wired = true;
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "k" || e.key === "K")) {
      e.preventDefault();
      e.stopPropagation();
      isOpen ? closePalette() : openPalette();
    }
  }, true);
}
