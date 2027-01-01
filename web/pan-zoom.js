/**
 * 作品大圖縮放與平移（墨池成品詳情、作品冊詳情共用）。
 *
 * 統一用 transform（translate + scale，以圖中心為原點），只動合成屬性：
 * - 桌機：游標處滾輪縮放（沒放大時先讓彈窗捲動）、左鍵點圖切換放大／還原、放大後拖曳平移、按 0 還原
 * - 手機：雙指捏合（以兩指中點為錨）、雙擊放大／還原、放大後單指拖曳
 * - 超出邊界給 35% 橡皮筋阻力，放開後以阻尼彈簧回彈；放大中標記 stage.dataset.zoomed="true"
 *   讓外部左右滑切張手勢自動讓路。
 */
import { spring, reducedMotion } from "./motion.js";
import { t } from "./i18n.js";

const MAX = 8;
const DTAP_MS = 300;

export function attachPanZoom(stage, img, { onChange } = {}) {
  if (!stage || !img) return null;
  const ac = new AbortController();
  const sig = ac.signal;
  const z = { s: 1, x: 0, y: 0 };
  let pinch = null;
  let pan = null;
  let lastTap = null;
  let lastTouchAt = 0;
  let mouse = null;
  let dragged = false;

  stage.dataset.pz = "true";
  img.classList.add("pz-img");
  img.draggable = false;

  const pill = document.createElement("button");
  pill.type = "button";
  pill.className = "pz-pill";
  pill.hidden = true;
  pill.setAttribute("aria-label", t("還原縮放"));
  stage.append(pill);

  const zoomed = () => z.s > 1.01;

  function center() {
    const r = stage.getBoundingClientRect();
    return { cx: r.left + img.offsetLeft + img.offsetWidth / 2, cy: r.top + img.offsetTop + img.offsetHeight / 2 };
  }

  function bounds(s) {
    const mx = Math.max(0, (img.offsetWidth * s - stage.clientWidth) / 2);
    const my = Math.max(0, (img.offsetHeight * s - stage.clientHeight) / 2);
    return { mx, my };
  }

  const clamp = (v, m) => Math.max(-m, Math.min(m, v));
  const rubber = (v, m) => (Math.abs(v) <= m ? v : Math.sign(v) * (m + (Math.abs(v) - m) * 0.35));

  function write() {
    const isZoomed = zoomed();
    const active = isZoomed || z.x || z.y;
    img.style.transform = active ? `translate(${z.x.toFixed(2)}px, ${z.y.toFixed(2)}px) scale(${z.s.toFixed(4)})` : "";
    img.classList.toggle("is-zoomed", isZoomed);
    stage.dataset.zoomed = isZoomed ? "true" : "false";
    pill.hidden = !isZoomed;
    if (isZoomed) pill.textContent = `${z.s.toFixed(1)}× · ${t("還原")}`;
    onChange?.(isZoomed, z.s);
  }

  function animateTo(s, x, y) {
    const from = img.style.transform || "none";
    z.s = s;
    z.x = x;
    z.y = y;
    write();
    if (!reducedMotion()) spring(img, [{ transform: from }, { transform: img.style.transform || "none" }], "snappy", { fill: "none" });
  }

  function settleBounds(anim = true) {
    let s = Math.max(1, Math.min(MAX, z.s));
    if (s < 1.05) s = 1;
    const { mx, my } = bounds(s);
    const x = s === 1 ? 0 : clamp(z.x, mx);
    const y = s === 1 ? 0 : clamp(z.y, my);
    if (anim) animateTo(s, x, y);
    else {
      Object.assign(z, { s, x, y });
      write();
    }
  }

  function zoomAt(px, py, s, anim = true) {
    const { cx, cy } = center();
    const qx = px - cx;
    const qy = py - cy;
    const k = s / z.s;
    const { mx, my } = bounds(s);
    const x = clamp(qx - (qx - z.x) * k, mx);
    const y = clamp(qy - (qy - z.y) * k, my);
    if (anim) animateTo(s, x, y);
    else {
      Object.assign(z, { s, x, y });
      write();
    }
  }

  const stepScale = () => Math.min(MAX, Math.max(2.5, (img.naturalWidth || 0) / (img.offsetWidth || 1)));

  function toggleAt(px, py) {
    if (zoomed()) animateTo(1, 0, 0);
    else zoomAt(px, py, stepScale());
  }

  function reset(anim = false) {
    pinch = pan = mouse = null;
    if (anim && zoomed()) animateTo(1, 0, 0);
    else {
      Object.assign(z, { s: 1, x: 0, y: 0 });
      img.getAnimations().forEach((a) => a.cancel());
      write();
    }
  }

  pill.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    reset(true);
  }, { signal: sig });

  /** 圖外面捲得動的那一層（彈窗）還能不能往這個方向捲。 */
  function canScroll(dy) {
    for (let n = stage.parentElement; n && n !== document.body; n = n.parentElement) {
      const room = n.scrollHeight - n.clientHeight;
      if (room < 2 || !/auto|scroll/.test(getComputedStyle(n).overflowY)) continue;
      return dy > 0 ? n.scrollTop < room - 1 : n.scrollTop > 1;
    }
    return false;
  }
  let letAt = 0;
  let zoomAtTime = 0;

  stage.addEventListener("wheel", (e) => {
    if (img.hidden || !img.naturalWidth) return;
    // 還沒放大：滾輪先歸彈窗捲動，滑鼠停在圖上也捲得下去。捲到頂再往上滾（或按著 Ctrl）才放大。
    // 同一把滾輪的尾巴不換用途：一路捲到頂不會突然放大，縮回原大也不會接著把彈窗捲走，停一下再滾才算。
    const now = e.timeStamp;
    const scrolls = e.deltaY >= 0 || canScroll(e.deltaY) || now - letAt < 300;
    if (!zoomed() && !e.ctrlKey && scrolls && now - zoomAtTime >= 300) {
      letAt = now;
      return;
    }
    zoomAtTime = now;
    e.preventDefault();
    img.getAnimations().forEach((a) => a.cancel());
    const s = Math.max(1, Math.min(MAX, z.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018))));
    if (s === z.s) return;
    if (s <= 1.001) {
      Object.assign(z, { s: 1, x: 0, y: 0 });
      write();
    } else zoomAt(e.clientX, e.clientY, s, false);
  }, { passive: false, signal: sig });

  img.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    dragged = false;
    if (!zoomed()) return;
    e.preventDefault();
    img.getAnimations().forEach((a) => a.cancel());
    mouse = { px: e.clientX, py: e.clientY, x0: z.x, y0: z.y };
    img.setPointerCapture?.(e.pointerId);
    img.classList.add("is-grabbing");
  }, { signal: sig });

  img.addEventListener("pointermove", (e) => {
    if (!mouse) return;
    const dx = e.clientX - mouse.px;
    const dy = e.clientY - mouse.py;
    if (Math.abs(dx) + Math.abs(dy) > 4) dragged = true;
    const { mx, my } = bounds(z.s);
    z.x = rubber(mouse.x0 + dx, mx);
    z.y = rubber(mouse.y0 + dy, my);
    write();
  }, { signal: sig });

  const endMouse = () => {
    if (!mouse) return;
    mouse = null;
    img.classList.remove("is-grabbing");
    settleBounds(true);
  };
  img.addEventListener("pointerup", endMouse, { signal: sig });
  img.addEventListener("pointercancel", endMouse, { signal: sig });

  img.addEventListener("click", (e) => {
    if (Date.now() - lastTouchAt < 700) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (dragged) {
      dragged = false;
      return;
    }
    if (!img.naturalWidth) return;
    toggleAt(e.clientX, e.clientY);
  }, { signal: sig });

  stage.addEventListener("touchstart", (e) => {
    lastTouchAt = Date.now();
    if (e.target.closest?.(".pz-pill, .sd-nav")) return;
    const ts = e.touches;
    if (ts.length === 2) {
      img.getAnimations().forEach((a) => a.cancel());
      const mx = (ts[0].clientX + ts[1].clientX) / 2;
      const my = (ts[0].clientY + ts[1].clientY) / 2;
      const { cx, cy } = center();
      pinch = {
        d0: Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY) || 1,
        s0: z.s, x0: z.x, y0: z.y, qx0: mx - cx, qy0: my - cy,
      };
      pan = null;
      lastTap = null;
      return;
    }
    if (ts.length === 1 && zoomed()) {
      img.getAnimations().forEach((a) => a.cancel());
      pan = { px: ts[0].clientX, py: ts[0].clientY, x0: z.x, y0: z.y, moved: false };
    }
  }, { passive: true, signal: sig });

  stage.addEventListener("touchmove", (e) => {
    const ts = e.touches;
    if (pinch && ts.length >= 2) {
      if (e.cancelable) e.preventDefault();
      const d = Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);
      let s = pinch.s0 * (d / pinch.d0);
      if (s < 1) s = 1 - (1 - s) * 0.4;
      if (s > MAX) s = MAX + (s - MAX) * 0.2;
      const mx = (ts[0].clientX + ts[1].clientX) / 2;
      const my = (ts[0].clientY + ts[1].clientY) / 2;
      const { cx, cy } = center();
      const k = s / pinch.s0;
      z.s = s;
      z.x = mx - cx - (pinch.qx0 - pinch.x0) * k;
      z.y = my - cy - (pinch.qy0 - pinch.y0) * k;
      write();
      return;
    }
    if (pan && ts.length === 1) {
      if (e.cancelable) e.preventDefault();
      const dx = ts[0].clientX - pan.px;
      const dy = ts[0].clientY - pan.py;
      if (Math.abs(dx) + Math.abs(dy) > 6) pan.moved = true;
      const { mx, my } = bounds(z.s);
      z.x = rubber(pan.x0 + dx, mx);
      z.y = rubber(pan.y0 + dy, my);
      write();
    }
  }, { passive: false, signal: sig });

  const endTouch = (e) => {
    lastTouchAt = Date.now();
    if (pinch) {
      if (e.touches.length === 1) {
        pinch = null;
        if (zoomed()) pan = { px: e.touches[0].clientX, py: e.touches[0].clientY, x0: z.x, y0: z.y, moved: true };
        return;
      }
      if (e.touches.length === 0) {
        pinch = null;
        settleBounds(true);
        lastTap = null;
      }
      return;
    }
    if (pan) {
      const moved = pan.moved;
      pan = null;
      settleBounds(true);
      if (moved) {
        lastTap = null;
        return;
      }
    }
    const c = e.changedTouches?.[0];
    if (c && e.target === img && img.naturalWidth) {
      const now = Date.now();
      if (lastTap && now - lastTap.t < DTAP_MS && Math.hypot(c.clientX - lastTap.x, c.clientY - lastTap.y) < 30) {
        lastTap = null;
        toggleAt(c.clientX, c.clientY);
        return;
      }
      lastTap = { t: now, x: c.clientX, y: c.clientY };
    }
  };
  stage.addEventListener("touchend", endTouch, { passive: true, signal: sig });
  stage.addEventListener("touchcancel", endTouch, { passive: true, signal: sig });

  document.addEventListener("keydown", (e) => {
    if (!stage.isConnected) return ac.abort();
    if (e.key === "0" && zoomed() && !e.target.closest?.("input, textarea, select")) {
      e.preventDefault();
      reset(true);
    }
  }, { signal: sig });

  write();
  return {
    z, zoomed, reset, zoomAt, toggleAt,
    destroy() {
      ac.abort();
      reset(false);
      pill.remove();
      delete stage.dataset.pz;
      delete stage.dataset.zoomed;
    },
  };
}
