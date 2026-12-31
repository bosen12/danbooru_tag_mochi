/**
 * 墨池微互動與景深光影層（magic-fx.js）
 * 零相依、純原生 ES Module，統一掛載 8 項克制高質感互動：
 *   1. Progressive Blur   字盒／捲動區墨霧漸層（隨捲動位置智慧顯隱）
 *   2. Lens               成品牆／作品冊隨手放大鏡（按住 Alt 或點「驗圖鏡」開關，滾輪調倍率）
 *   3. Border Beam        監聽 .aif-pop[data-loading] 連動 #pool-well 水光邊框
 *   4. Dock               偏好卡牌托盤 .fav-fan 磁吸微放大
 *   5. Animated Beam      滑過合成池 .pool-slot.is-ai-fill 時，以 SVG 水光弧線連向自選錨點牌
 *   6. Magic Card         清單／面板卡片 1px 邊框游標聚光
 *   7. Shimmer Once       合成池由空 → 有牌時，主按鈕單次暖金掃光
 *   8. Blur Fade / Ink    作品冊新圖柔焦浮現 ＋ 原理／教學頁朱砂筆觸劃記
 */

import { t } from "./i18n.js";

const FINE = typeof matchMedia === "function" ? matchMedia("(hover: hover) and (pointer: fine)") : { matches: false };
const REDUCED_MQ = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

const isReduced = () =>
  REDUCED_MQ.matches || ["off", "minimal"].includes(document.documentElement.dataset.motion || "");
const isLightOrReduced = () =>
  isReduced() || document.documentElement.dataset.motion === "light";

/* ==========================================================================
 * 1. Progressive Blur（字盒與捲動容器墨霧漸層）
 * ========================================================================== */
function initProgressiveBlur() {
  const targets = document.querySelectorAll("#lib-scroll, .case-scroll");
  for (const el of targets) {
    if (el.dataset.mfxPblur === "on") continue;
    el.dataset.mfxPblur = "on";
    el.classList.add("mfx-pblur-host");

    const mk = (pos) => {
      const wrap = document.createElement("div");
      wrap.className = `mfx-pblur mfx-pblur--${pos}`;
      wrap.setAttribute("aria-hidden", "true");
      wrap.append(document.createElement("i"), document.createElement("i"));
      return wrap;
    };
    const topEl = mk("top");
    const botEl = mk("bottom");
    el.prepend(topEl);
    el.append(botEl);

    let raf = 0;
    const sync = () => {
      raf = 0;
      if (getComputedStyle(el).display === "contents") {
        topEl.dataset.on = "false";
        botEl.dataset.on = "false";
        return;
      }
      const canScroll = el.scrollHeight > el.clientHeight + 12;
      const atTop = el.scrollTop <= 8;
      const atBot = el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
      topEl.dataset.on = canScroll && !atTop ? "true" : "false";
      botEl.dataset.on = canScroll && !atBot ? "true" : "false";
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(sync);
    };
    el.addEventListener("scroll", schedule, { passive: true });
    if (typeof ResizeObserver === "function") new ResizeObserver(schedule).observe(el);
    new MutationObserver(schedule).observe(el, { childList: true });
    schedule();
  }
}

/* ==========================================================================
 * 2. Lens（成品牆與作品冊隨手放大鏡）
 * ========================================================================== */
const LENS_IMG_SEL =
  ".wall .shot-frame img:not(.shot-under):not(.is-waiting), .album-frame img, .album-big img, .fuse-wall .shot-frame img:not(.shot-under)";

function initLens() {
  if (!FINE.matches) return;
  const hasWall = Boolean(document.getElementById("wall") || document.getElementById("album-grid") || document.querySelector(".album-big"));
  if (!hasWall) return;

  const LENS_KEY = "mochi.mfx.lens.v1";
  let pinned = false;
  try {
    pinned = localStorage.getItem(LENS_KEY) === "1";
  } catch {}
  let altHeld = false;
  let zoom = 2.4;
  let activeImg = null;
  let mx = 0;
  let my = 0;
  let raf = 0;

  const lens = document.createElement("div");
  lens.className = "mfx-lens";
  lens.setAttribute("aria-hidden", "true");
  const badge = document.createElement("span");
  badge.className = "mfx-lens-badge";
  badge.textContent = "2.4×";
  lens.append(badge);
  document.body.append(lens);

  const syncHtmlFlag = () => {
    if (pinned) document.documentElement.dataset.mfxLens = "on";
    else delete document.documentElement.dataset.mfxLens;
  };
  syncHtmlFlag();

  // 在成品工具列（#wall-tools 或作品冊 .album-tools）注入克制的「驗圖鏡」開關鈕
  const mountToggle = () => {
    const host = document.getElementById("wall-tools") || document.querySelector(".album-tools");
    if (!host || host.querySelector("#mfx-lens-toggle")) return;
    const btn = document.createElement("button");
    btn.id = "mfx-lens-toggle";
    btn.type = "button";
    btn.className = "btn btn-small btn-ghost mfx-lens-btn";
    btn.setAttribute("aria-pressed", pinned ? "true" : "false");
    btn.title = t("按住 Alt 或點此開啟，滑過成品直接局部放大檢視細節（滾輪調倍率）");
    btn.innerHTML =
      '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">' +
      '<circle cx="7" cy="7" r="4.6"/><path d="M10.5 10.5L14 14"/></svg>';
    const label = document.createElement("span");
    label.textContent = t("驗圖鏡");
    btn.append(label);
    btn.addEventListener("click", () => {
      pinned = !pinned;
      btn.setAttribute("aria-pressed", pinned ? "true" : "false");
      try {
        if (pinned) localStorage.setItem(LENS_KEY, "1");
        else localStorage.removeItem(LENS_KEY);
      } catch {}
      syncHtmlFlag();
      if (!pinned && !altHeld) hide();
    });
    host.append(btn);
  };
  mountToggle();
  // #wall-tools 可能由 app.js 動態重畫，補一次觀察確保開關常在
  const wt = document.getElementById("wall-tools") || document.querySelector(".album-tools");
  if (wt) new MutationObserver(() => mountToggle()).observe(wt, { childList: true });

  const fullSrcOf = (img) => {
    const raw = img.currentSrc || img.src || "";
    // 若縮圖帶 ?w=960，驗圖時保留原網址即可（瀏覽器已快取，0 額外網路請求）
    return raw;
  };

  const hide = () => {
    activeImg = null;
    lens.dataset.open = "false";
    lens.style.transform = "translate3d(-9999px, -9999px, 0) scale(0.84)";
  };

  const paint = () => {
    raf = 0;
    if (!activeImg || !activeImg.isConnected || (!pinned && !altHeld)) {
      hide();
      return;
    }
    const r = activeImg.getBoundingClientRect();
    if (!r.width || !r.height || mx < r.left || mx > r.right || my < r.top || my > r.bottom) {
      hide();
      return;
    }
    const size = 184;
    const half = size / 2;
    const rx = (mx - r.left) / r.width;
    const ry = (my - r.top) / r.height;
    const bgW = r.width * zoom;
    const bgH = r.height * zoom;
    const bgX = -(rx * bgW - half);
    const bgY = -(ry * bgH - half);

    const src = fullSrcOf(activeImg);
    if (lens.dataset.src !== src) {
      lens.dataset.src = src;
      lens.style.backgroundImage = src ? `url("${src.replace(/"/g, '\\"')}")` : "none";
    }
    lens.style.backgroundSize = `${bgW.toFixed(1)}px ${bgH.toFixed(1)}px`;
    lens.style.backgroundPosition = `${bgX.toFixed(1)}px ${bgY.toFixed(1)}px`;

    // 貼近游標但保證不跑出視窗邊界
    const lx = Math.min(window.innerWidth - size - 8, Math.max(8, mx - half));
    const ly = Math.min(window.innerHeight - size - 8, Math.max(8, my - half));
    lens.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0) scale(1)`;
    lens.dataset.open = "true";
    badge.textContent = `${zoom.toFixed(1)}×`;
  };

  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(paint);
  };

  document.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType !== "mouse" || document.body.dataset.dragging === "true") return;
      mx = e.clientX;
      my = e.clientY;
      altHeld = e.altKey;
      const img = e.target instanceof Element ? e.target.closest(LENS_IMG_SEL) : null;
      if (img && img.complete && img.naturalWidth > 0 && (pinned || altHeld)) {
        activeImg = img;
        schedule();
      } else if (activeImg) {
        hide();
      }
    },
    { passive: true }
  );

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Alt") return;
    altHeld = true;
    const el = document.elementFromPoint(mx, my);
    const img = el instanceof Element ? el.closest(LENS_IMG_SEL) : null;
    if (img && img.complete && img.naturalWidth > 0) {
      activeImg = img;
      schedule();
    }
  });

  document.addEventListener("keyup", (e) => {
    if (e.key !== "Alt") return;
    altHeld = false;
    if (!pinned) hide();
  });

  window.addEventListener("blur", () => {
    altHeld = false;
    hide();
  });

  window.addEventListener("scroll", () => {
    if (activeImg) hide();
  }, { passive: true, capture: true });

  // 開著放大鏡時滾輪微調倍率（1.8x ～ 4.5x）
  document.addEventListener(
    "wheel",
    (e) => {
      if (!activeImg || lens.dataset.open !== "true") return;
      if (!e.altKey && !pinned) return;
      e.preventDefault();
      zoom = Math.min(4.5, Math.max(1.8, zoom + (e.deltaY < 0 ? 0.3 : -0.3)));
      schedule();
    },
    { passive: false }
  );
}

/* ==========================================================================
 * 3. Border Beam — 連動 AI 補牌運算狀態到 #pool-well
 * ========================================================================== */
function initAiBeamSync() {
  const poolWell = document.getElementById("pool-well");
  if (!poolWell) return;
  const sync = () => {
    const busy = Boolean(document.querySelector('.aif-pop[data-loading="true"]'));
    poolWell.classList.toggle("mfx-ai-busy", busy);
  };
  new MutationObserver(sync).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["data-loading"],
  });
  sync();
}

/* ==========================================================================
 * 4. Dock — 偏好卡牌托盤 .fav-fan 磁吸微放大
 * ========================================================================== */
function initFavDock() {
  if (!FINE.matches) return;

  const bindFan = (fan) => {
    if (!fan || fan.dataset.mfxDockBound === "on") return;
    fan.dataset.mfxDockBound = "on";
    fan.dataset.mfxDock = "on";
    let px = 0;
    let inside = false;
    let raf = 0;
    const RADIUS = 190;
    const MAX_SCALE = 0.18; // 最大 1.18x，克制優雅不遮頂欄
    const MAX_LIFT = 10;    // 最高上浮 10px

    const reset = () => {
      for (const slot of fan.querySelectorAll(".fav-slot")) {
        const card = slot.querySelector(".fav-card");
        if (card) {
          card.style.removeProperty("--mfx-dock-s");
          card.style.removeProperty("--mfx-dock-y");
        }
        delete slot.dataset.mfxDockHi;
      }
    };

    const paint = () => {
      raf = 0;
      if (!inside || isLightOrReduced() || document.body.dataset.dragging === "true") {
        reset();
        return;
      }
      const slots = fan.querySelectorAll(".fav-slot");
      if (slots.length < 2) return;
      let bestSlot = null;
      let bestDist = Infinity;
      for (const slot of slots) {
        const card = slot.querySelector(".fav-card");
        if (!card) continue;
        const r = slot.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const d = Math.abs(px - cx);
        if (d < bestDist) {
          bestDist = d;
          bestSlot = slot;
        }
        if (d < RADIUS) {
          const w = 0.5 * (1 + Math.cos((Math.PI * d) / RADIUS)); // 平滑餘弦鐘形曲線
          card.style.setProperty("--mfx-dock-s", (1 + MAX_SCALE * w).toFixed(3));
          card.style.setProperty("--mfx-dock-y", `${(-MAX_LIFT * w).toFixed(1)}px`);
        } else {
          card.style.removeProperty("--mfx-dock-s");
          card.style.removeProperty("--mfx-dock-y");
        }
        delete slot.dataset.mfxDockHi;
      }
      if (bestSlot && bestDist < 70) bestSlot.dataset.mfxDockHi = "true";
    };

    fan.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerType !== "mouse" || isLightOrReduced()) return;
        inside = true;
        px = e.clientX;
        if (!raf) raf = requestAnimationFrame(paint);
      },
      { passive: true }
    );
    fan.addEventListener("pointerleave", () => {
      inside = false;
      reset();
    });
  };

  const scan = () => {
    for (const f of document.querySelectorAll(".fav-fan")) bindFan(f);
  };
  scan();
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
}

/* ==========================================================================
 * 5. Animated Beam — 合成池 AI 補牌「自選錨點 → AI 補牌」水光弧線
 * ========================================================================== */
function initPoolBeams() {
  const well = document.getElementById("pool-well");
  if (!well || !FINE.matches) return;

  const SVG_NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "mfx-beam-svg");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML =
    '<defs><linearGradient id="mfx-beam-grad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="200" y2="0">' +
    '<stop offset="0%" stop-color="var(--color-pool)" stop-opacity="0.15"/>' +
    '<stop offset="55%" stop-color="var(--color-pool)" stop-opacity="0.95"/>' +
    '<stop offset="100%" stop-color="var(--color-accent-text)" stop-opacity="0.85"/>' +
    "</linearGradient></defs><g></g>";
  const group = svg.querySelector("g");

  let activeDst = null;
  let activeSrcs = [];

  const clear = () => {
    svg.dataset.on = "false";
    group.textContent = "";
    if (activeDst) activeDst.classList.remove("mfx-beam-dst");
    for (const s of activeSrcs) s.classList.remove("mfx-beam-src");
    activeDst = null;
    activeSrcs = [];
  };

  const drawFor = (dstSlot) => {
    if (isLightOrReduced() || document.body.dataset.dragging === "true") return clear();
    const anchors = [...well.querySelectorAll(".pool-slot:not(.is-ai-fill)")].filter(
      (s) => s.offsetParent !== null && s.style.visibility !== "hidden"
    );
    if (!anchors.length) return clear();

    if (!svg.isConnected) document.body.append(svg);
    const dr = dstSlot.getBoundingClientRect();
    const dx = dr.left + dr.width / 2;
    const dy = dr.top + dr.height * 0.25;

    // 挑出最具代表性的前 2～3 張自選錨點牌（最前面那張主骨架＋距離最近的 1～2 張）
    const scored = anchors.map((slot, idx) => {
      const sr = slot.getBoundingClientRect();
      const sx = sr.left + sr.width / 2;
      const sy = sr.top + sr.height * 0.25;
      const dist = Math.hypot(dx - sx, dy - sy);
      return { slot, idx, sx, sy, dist };
    });
    const picked = [];
    picked.push(scored[0]); // 第一張核心錨點永遠入選
    for (const item of scored.slice(1).sort((a, b) => a.dist - b.dist)) {
      if (picked.length >= 3) break;
      picked.push(item);
    }

    clear();
    activeDst = dstSlot;
    activeDst.classList.add("mfx-beam-dst");
    activeSrcs = picked.map((p) => p.slot);
    for (const s of activeSrcs) s.classList.add("mfx-beam-src");

    const grad = svg.querySelector("#mfx-beam-grad");
    if (grad && picked.length) {
      grad.setAttribute("x1", picked[0].sx.toFixed(1));
      grad.setAttribute("y1", picked[0].sy.toFixed(1));
      grad.setAttribute("x2", dx.toFixed(1));
      grad.setAttribute("y2", dy.toFixed(1));
    }

    for (const p of picked) {
      const mx = (p.sx + dx) / 2;
      const arch = Math.min(48, Math.max(18, Math.abs(dx - p.sx) * 0.18));
      const cy = Math.min(p.sy, dy) - arch;
      const d = `M ${p.sx.toFixed(1)} ${p.sy.toFixed(1)} Q ${mx.toFixed(1)} ${cy.toFixed(1)} ${dx.toFixed(1)} ${dy.toFixed(1)}`;

      const track = document.createElementNS(SVG_NS, "path");
      track.setAttribute("class", "mfx-beam-track");
      track.setAttribute("d", d);

      const pulse = document.createElementNS(SVG_NS, "path");
      pulse.setAttribute("class", "mfx-beam-pulse");
      pulse.setAttribute("d", d);

      const dot = document.createElementNS(SVG_NS, "circle");
      dot.setAttribute("class", "mfx-beam-dot");
      dot.setAttribute("cx", p.sx.toFixed(1));
      dot.setAttribute("cy", p.sy.toFixed(1));
      dot.setAttribute("r", "2.6");

      group.append(track, pulse, dot);
    }
    svg.dataset.on = "true";
  };

  well.addEventListener(
    "pointerover",
    (e) => {
      const slot = e.target instanceof Element ? e.target.closest(".pool-slot.is-ai-fill") : null;
      if (slot && well.contains(slot)) {
        if (slot !== activeDst) drawFor(slot);
      } else if (activeDst) {
        clear();
      }
    },
    { passive: true }
  );
  well.addEventListener("pointerleave", clear);
  well.addEventListener("pointerdown", clear, { passive: true });
  window.addEventListener("scroll", () => {
    if (activeDst) clear();
  }, { passive: true, capture: true });
  new MutationObserver(() => {
    if (activeDst && !activeDst.isConnected) clear();
  }).observe(well, { childList: true });
}

/* ==========================================================================
 * 6. Magic Card — 容器 1px 游標聚光邊框（全域事件委派）
 * ========================================================================== */
const MAGIC_CARD_SEL =
  ".deck-item, .lora-card, .model-card, .aif-pop, .album-tile, .book-card, .arch-page .boot-steps > li, .arch-page .ch .note";

function initMagicCards() {
  if (!FINE.matches) return;
  let cur = null;
  let px = 0;
  let py = 0;
  let raf = 0;

  const unlit = (el) => {
    if (!el) return;
    delete el.dataset.mfxLit;
  };

  const paint = () => {
    raf = 0;
    if (!cur || !cur.isConnected || isReduced()) return;
    const r = cur.getBoundingClientRect();
    if (!r.width || !r.height) return;
    cur.style.setProperty("--mfx-mx", `${(px - r.left).toFixed(1)}px`);
    cur.style.setProperty("--mfx-my", `${(py - r.top).toFixed(1)}px`);
    cur.dataset.mfxLit = "true";
  };

  document.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType !== "mouse" || isReduced() || document.body.dataset.dragging === "true") return;
      const hit = e.target instanceof Element ? e.target.closest(MAGIC_CARD_SEL) : null;
      if (hit !== cur) {
        unlit(cur);
        cur = hit;
        if (cur) cur.classList.add("mfx-magic-card");
      }
      if (!cur) return;
      px = e.clientX;
      py = e.clientY;
      if (!raf) raf = requestAnimationFrame(paint);
    },
    { passive: true }
  );

  document.addEventListener("pointerleave", () => {
    unlit(cur);
    cur = null;
  });
}

/* ==========================================================================
 * 7. Shimmer Button — 合成池由空 → 有牌時，主按鈕單次暖金掃光
 * ========================================================================== */
function initPrimaryShimmerOnce() {
  const well = document.getElementById("pool-well");
  if (!well) return;
  let prevCount = well.querySelectorAll(".pool-slot").length;

  const pulsePrimary = () => {
    if (isReduced()) return;
    const btn = document.querySelector("#go-bar .btn-primary:not([disabled])");
    if (!btn) return;
    btn.classList.remove("mfx-shimmer-once");
    void btn.offsetWidth;
    btn.classList.add("mfx-shimmer-once");
    btn.addEventListener("animationend", () => btn.classList.remove("mfx-shimmer-once"), { once: true });
  };

  new MutationObserver(() => {
    const now = well.querySelectorAll(".pool-slot").length;
    if (prevCount === 0 && now > 0) pulsePrimary();
    prevCount = now;
  }).observe(well, { childList: true });
}

/* ==========================================================================
 * 8. Blur Fade（作品冊新卡進場） ＋ Text Highlighter（朱砂筆觸劃記）
 * ========================================================================== */
function initInkMarksAndBlurFade() {
  // (a) 原理頁／教學頁／關於頁重點文字加上朱砂筆觸劃記
  const markTargets = document.querySelectorAll(
    ".arch-page h1 em, .arch-page .ch-head h2, .about-page h1 em, .tutorial-page h1 em"
  );
  if (markTargets.length) {
    for (const el of markTargets) el.classList.add("mfx-ink-mark");
    if (typeof IntersectionObserver === "function" && !isReduced()) {
      const io = new IntersectionObserver(
        (entries) => {
          for (const ent of entries) {
            if (ent.isIntersecting) {
              ent.target.dataset.mfxDrawn = "true";
              io.unobserve(ent.target);
            }
          }
        },
        { threshold: 0.35 }
      );
      for (const el of markTargets) io.observe(el);
    } else {
      for (const el of markTargets) el.dataset.mfxDrawn = "true";
    }
  }

  // (b) 作品冊動態載入縮圖時柔焦顯影
  const albumGrid = document.getElementById("album-grid");
  if (albumGrid && !isReduced()) {
    new MutationObserver((recs) => {
      let i = 0;
      for (const r of recs) {
        for (const n of r.addedNodes) {
          if (n instanceof HTMLElement && n.classList.contains("album-tile") && i < 12) {
            n.style.animationDelay = `${Math.min(i * 28, 260)}ms`;
            n.classList.add("mfx-blur-in");
            n.addEventListener("animationend", () => {
              n.classList.remove("mfx-blur-in");
              n.style.removeProperty("animation-delay");
            }, { once: true });
            i++;
          }
        }
      }
    }).observe(albumGrid, { childList: true });
  }
}

/* ==========================================================================
 * 統一初始化（等 DOM 就緒即可，不阻塞主線程開機）
 * ========================================================================== */
function boot() {
  initProgressiveBlur();
  initLens();
  initAiBeamSync();
  initFavDock();
  initPoolBeams();
  initMagicCards();
  initPrimaryShimmerOnce();
  initInkMarksAndBlurFade();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
