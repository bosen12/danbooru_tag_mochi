/**
 * 智慧延遲提示氣泡（僅在支援 hover 的桌機啟用，避免手機觸控殘留）。
 *
 * - 首次 hover 延遲 650ms；若剛顯示過其他氣泡（600ms 內），移到相鄰控制項 0ms 立即切換（warm handoff）
 * - 鍵盤 :focus-visible 0ms 立即顯示
 * - 顯示期間暫時收起原生 title 避免雙重白框，隱藏時立即還原，因此動態更新的 title 不會過期，也不破壞 [title] 屬性
 * - 自動辨識結尾括號快捷鍵（如「快捷鍵（?）」「重做（Ctrl Shift Z）」）拆成獨立 <kbd> 膠囊
 */
const HOST_SEL = '[data-tip], button[title], a[title], [role="button"][title], .page-switch a[title], .mast-tools [title]';
const SKIP_SEL = '.card, [data-no-tip]';
const KBD_RE = /^(.*?)\s*[（(]((?:Ctrl|Cmd|⌘|Shift|Alt|\+|\/|\?|Esc|Enter|Delete|Space|[A-Z0-9])[^）)]{0,18})[）)]$/;

let wired = false;
let tip = null;
let target = null;
let suppressed = null;
let showTimer = 0;
let lastHideAt = 0;

function ensure() {
  if (tip && tip.isConnected) return tip;
  tip = document.createElement("div");
  tip.className = "mochi-tip";
  tip.setAttribute("role", "tooltip");
  tip.setAttribute("aria-hidden", "true");
  document.body.append(tip);
  return tip;
}

function restoreTitle() {
  if (!suppressed) return;
  const { host, title } = suppressed;
  suppressed = null;
  if (host.isConnected && !host.hasAttribute("title")) {
    host.setAttribute("title", title);
  }
}

function readTip(node) {
  if (!node || !(node instanceof Element)) return null;
  const host = (suppressed?.host && suppressed.host.contains(node) ? suppressed.host : null) || node.closest(HOST_SEL);
  if (!host || host.closest(SKIP_SEL) || host.disabled) return null;
  const raw = host.dataset.tip || (suppressed?.host === host ? suppressed.title : host.getAttribute("title"));
  if (!raw || !raw.trim()) return null;
  let text = raw.trim();
  let kbd = host.dataset.kbd || "";
  if (!kbd) {
    const m = KBD_RE.exec(text);
    if (m && m[1].trim()) {
      text = m[1].trim();
      kbd = m[2].trim();
    }
  }
  return { host, raw, text, kbd, fromTitle: !host.dataset.tip };
}

function place(host) {
  const el = ensure();
  const r = host.getBoundingClientRect();
  const tw = el.offsetWidth;
  const th = el.offsetHeight;
  const pad = 8;
  let x = r.left + (r.width - tw) / 2;
  x = Math.max(pad, Math.min(innerWidth - tw - pad, x));
  const above = r.bottom + 8 + th + pad > innerHeight;
  const y = above ? Math.max(pad, r.top - th - 8) : r.bottom + 8;
  el.dataset.above = String(above);
  el.style.left = Math.round(x) + "px";
  el.style.top = Math.round(y) + "px";
}

function showNow(info) {
  if (document.hidden || !info.host.isConnected) return;
  if (suppressed && suppressed.host !== info.host) restoreTitle();
  if (info.fromTitle && info.host.hasAttribute("title")) {
    suppressed = { host: info.host, title: info.host.getAttribute("title") };
    info.host.removeAttribute("title");
  }
  const el = ensure();
  target = info.host;
  const span = document.createElement("span");
  span.textContent = info.text;
  if (info.kbd) {
    const k = document.createElement("kbd");
    k.textContent = info.kbd;
    el.replaceChildren(span, k);
  } else {
    el.replaceChildren(span);
  }
  place(info.host);
  el.classList.add("is-shown");
  el.setAttribute("aria-hidden", "false");
}

function hide() {
  clearTimeout(showTimer);
  showTimer = 0;
  restoreTitle();
  if (tip?.classList.contains("is-shown")) {
    tip.classList.remove("is-shown");
    tip.setAttribute("aria-hidden", "true");
    lastHideAt = performance.now();
  }
  target = null;
}

export function initTooltips() {
  if (wired || typeof matchMedia !== "function" || !matchMedia("(hover: hover)").matches) return;
  wired = true;

  document.addEventListener("pointerover", (e) => {
    if (e.pointerType && e.pointerType !== "mouse") return;
    const info = readTip(e.target);
    if (!info) {
      clearTimeout(showTimer);
      showTimer = 0;
      if (target) hide();
      return;
    }
    if (info.host === target) return;
    clearTimeout(showTimer);
    const warm = performance.now() - lastHideAt < 600 || tip?.classList.contains("is-shown");
    if (warm) showNow(info);
    else showTimer = setTimeout(() => showNow(info), 650);
  }, true);

  document.addEventListener("pointerout", (e) => {
    const leaving = target || (e.target instanceof Element ? e.target.closest(HOST_SEL) : null);
    if (leaving && e.relatedTarget instanceof Node && leaving.contains(e.relatedTarget)) return;
    if (showTimer) {
      clearTimeout(showTimer);
      showTimer = 0;
    }
    if (!target) return;
    hide();
  }, true);

  document.addEventListener("focusin", (e) => {
    if (!e.target?.matches?.(":focus-visible")) return;
    const info = readTip(e.target);
    if (info) {
      clearTimeout(showTimer);
      showNow(info);
    }
  }, true);

  document.addEventListener("focusout", hide, true);
  document.addEventListener("pointerdown", hide, true);
  document.addEventListener("keydown", hide, true);
  window.addEventListener("scroll", hide, true);
  window.addEventListener("blur", hide);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hide();
  });
  document.addEventListener(
    "pointermove",
    () => {
      if (target && !target.isConnected) hide();
    },
    { passive: true }
  );
}
