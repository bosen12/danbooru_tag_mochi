/**
 * 墨池、疊印台共用的小動作：分段選項的滑塊、數字增減的滾動、清單增減時旁邊的讓位（FLIP）。
 *
 * 前兩個是自動的：initMotion() 之後，頁面上任何 .segmented 和 .stepper output 改了，
 * 這裡看得到（MutationObserver）就補上動作，各個 render 函式不必各自記得呼叫。
 * 這兩個房間的控制項大多是「點了就整組重畫」，所以滑塊記的是上一次的位置（依那一組的
 * aria-label），新畫出來的那一組從舊位置滑過去。
 */

import { getSfx } from "./sfx.js";
import { cloneCard } from "./card-images.js";
import { initTooltips } from "./tooltip.js";

const motionMode = () => globalThis.document?.documentElement?.dataset?.motion;
export const reducedMotion = () => ["minimal", "off"].includes(motionMode()) ||
  (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
export const lightMotion = () => motionMode() === "light" || reducedMotion();

/* ---------- 動畫的第一格不露出終點 ----------
 * 瀏覽器偶爾把動畫的起點排在這一格之後（量到 currentTime 是 -0.02ms）：那一格動畫不算開始，畫面直接露出演完的樣子，
 * 下一格才跳回起點。卡冊往下捲、工具列收起來時，整面牌往下跳 50px 再跳回來（2026-12-26 專案主：整個網頁有時候會閃一下）。
 * 沒有延遲的動畫一律補上 backwards：還沒開始的那一格先擺在起點。有延遲的照原本寫的，等待時要長什麼樣是各處自己決定的。 */
if (typeof Element === "function" && Element.prototype.animate) {
  const animate = Element.prototype.animate;
  const FILL = { none: "backwards", auto: "backwards", forwards: "both" };
  Element.prototype.animate = function (frames, options) {
    const o = typeof options === "number" ? { duration: options } : options || {};
    const fill = !o.delay && FILL[o.fill || "none"];
    return animate.call(this, frames, fill ? { ...o, fill } : options);
  };
}

/* ---------- 動態詞彙：兩個房間的曲線與時間（跟 tokens.css 的 --ease-*／--dur-* 同一套） ---------- */

/**
 * out     進場、落定、回彈之後的收尾：一開始就快、長長地停下來。
 * in      離場（長的、≥ 300ms）：慢慢起步、越走越快，走的時候不拖泥帶水。
 * exit    短的離場（< 250ms）：in 太陡，短時間裡前半段幾乎不動、最後一下才消失；這條一開始就在走。
 * inOut   原地的狀態轉換（展開、收合）。
 * travel  牌飛越畫面：從靜止加速（不會瞬間移位），大半段在減速、輕輕落下。
 * settle  落地那一下的回彈（略過頭再回來）。
 */
export const CURVE = {
  out: [0.16, 1, 0.3, 1],
  in: [0.7, 0, 0.84, 0],
  exit: [0.4, 0, 1, 1],
  inOut: [0.65, 0, 0.35, 1],
  travel: [0.22, 0.06, 0.08, 1],
  settle: [0.2, 0.9, 0.3, 1.2],
};
export const DUR = { micro: 120, short: 220, medium: 320, long: 420, xl: 540, story: 800, develop: 1200, breath: 1400 };
export const css = (c) => `cubic-bezier(${c.join(", ")})`;

/* 阻尼彈簧 → CSS linear() 取樣。stiffness / damping 以質量 1 計，自動算出實際靜止時間。
   CSS 端使用 var(--spring-snappy / bouncy / gentle) 與 var(--spring-*-dur)，與 JS 端完全同一條曲線。 */
function springCurve(stiffness, damping, samples = 48) {
  const w0 = Math.sqrt(stiffness);
  const zeta = damping / (2 * w0);
  const x = (t) => {
    if (zeta < 1) {
      const wd = w0 * Math.sqrt(1 - zeta * zeta);
      return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
    }
    return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  };
  let end = 0;
  for (let t = 0; t < 4; t += 1 / 240) {
    if (Math.abs(1 - x(t)) > 0.001) end = t;
  }
  end = Math.max(end, 0.2);
  const pts = [];
  for (let i = 0; i <= samples; i++) pts.push(+x((end * i) / samples).toFixed(4));
  pts[pts.length - 1] = 1;
  return { easing: `linear(${pts.join(", ")})`, duration: Math.round(end * 1000) };
}

const LINEAR_SPRING_OK =
  typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("transition-timing-function", "linear(0, 1)");

const makeSpring = (k, d, fallbackCurve) => {
  const s = springCurve(k, d);
  return LINEAR_SPRING_OK ? s : { easing: css(fallbackCurve), duration: Math.min(s.duration, DUR.xl) };
};

export const SPRING = {
  snappy: makeSpring(420, 34, CURVE.out),
  bouncy: makeSpring(260, 18, CURVE.settle),
  gentle: makeSpring(170, 26, CURVE.out),
};

const rootStyle = globalThis.document?.documentElement?.style;
if (rootStyle && typeof rootStyle.setProperty === "function") {
  for (const [k, v] of Object.entries(SPRING)) {
    rootStyle.setProperty(`--spring-${k}`, v.easing);
    rootStyle.setProperty(`--spring-${k}-dur`, `${v.duration}ms`);
  }
}

/** 物理彈簧 WAAPI 包裝：自動登記 trackMotion，減少動態時略過位移。 */
export function spring(node, keyframes, kind = "gentle", extra = {}) {
  if (!node?.animate || reducedMotion()) return null;
  const s = SPRING[kind] || SPRING.gentle;
  const timing = { duration: s.duration, easing: s.easing, fill: "backwards", ...extra };
  try {
    return trackMotion(node.animate(keyframes, timing));
  } catch {
    return null;
  }
}

/** 等待動畫結束的保底工具：背景分頁 rAF 暫停時不會永久掛起，也不會重啟已 cancel 的動畫。 */
export function settle(anim, ms) {
  if (!anim) return Promise.resolve();
  const timing = anim.effect?.getTiming?.() || {};
  const wait = ms ?? (Number(timing.duration) || DUR.long) + (Number(timing.delay) || 0) + 250;
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        if (anim.playState === "running" || anim.playState === "paused") anim.finish();
      } catch {}
      resolve();
    };
    const timer = setTimeout(finish, wait);
    anim.finished?.then(finish, finish);
  });
}

/** 頁面／面板層級的請求生命週期（相容無 AbortSignal.any 的 Safari）：離開或切換時自動中止未完成請求。 */
export function createPageScope() {
  const lifetime = new AbortController();
  return {
    get active() { return !lifetime.signal.aborted; },
    get signal() { return lifetime.signal; },
    dispose() { lifetime.abort(); },
    async fetch(url, opts = {}, timeout = 8000) {
      if (lifetime.signal.aborted) throw lifetime.signal.reason;
      const req = new AbortController();
      const abort = () => req.abort(lifetime.signal.reason);
      lifetime.signal.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(() => req.abort(new DOMException("Request timed out", "TimeoutError")), timeout);
      try {
        return await fetch(url, { ...opts, signal: req.signal });
      } finally {
        clearTimeout(timer);
        lifetime.signal.removeEventListener("abort", abort);
      }
    },
  };
}

/** cubic-bezier 曲線 → 函式 t(0..1) → 進度。JS 自己算位置的動畫（飛行）跟 CSS 用同一條曲線。 */
export function bezier([x1, y1, x2, y2]) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (t) => ((ax * t + bx) * t + cx) * t;
  const sy = (t) => ((ay * t + by) * t + cy) * t;
  const dx = (t) => (3 * ax * t + 2 * bx) * t + cx;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const e = sx(t) - x;
      if (Math.abs(e) < 1e-5) return sy(t);
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= e / d;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 24; i++) {
      const v = sx(t);
      if (Math.abs(v - x) < 1e-5) break;
      if (v < x) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return sy(t);
  };
}

/** 飛行要多久：照距離，近的快、遠的慢一點（300px 約 350ms，1000px 約 500ms）。 */
export function travelTime(dist) {
  return Math.round(Math.max(320, Math.min(540, 280 + dist * 0.22)));
}

// 同一格先量完所有落點再畫影子；每張仍逐格追落點、沿用原本的時間與阻尼。
// 多張追同一個元素時只量一次，避免影子的樣式寫入夾在別張的量測之間。
const flightFrames = new Set();
let flightRaf = 0;
function scheduleFlights() {
  if (flightRaf || !flightFrames.size) return;
  flightRaf = requestAnimationFrame((now) => {
    flightRaf = 0;
    const cache = new Map();
    const measured = [...flightFrames].map((frame) => [frame, frame.measure(cache)]);
    for (const [frame, rect] of measured) if (flightFrames.has(frame)) frame.paint(now, rect);
    scheduleFlights();
  });
}

/**
 * 牌飛過去（會追落點）：影子 ghost 從 from 飛到 target() 「現在」的位置。
 * 每一格重量一次落點，所以路上版面動了（整列重排、托盤變寬、捲動）也剛好落在牌上，
 * 不會飛到舊位置、落地再跳一下。路徑往上拱成弧、途中微微轉、中段稍微放大（像被拿起來），
 * 兩端都是正的、原尺寸。ghost 由呼叫端做好（通常是那張牌的複製），落地後這裡拿掉。
 *
 * from：{ left, top, width[, height] }。target：() => Element 或 rect（拿不到就沿用上一次的）。
 * 選項：duration（預設照距離）、delay、curve、arc（弧高 px）、tilt（最大轉角）、
 *       startScale（出發時的縮放）、endScale（落地大小／落點寬）、endOpacity、startRotate／endRotate（起飛、落地的角度）、
 *       scaleLate（大小晚點才變）、
 *       zIndex、onLand。回傳 { cancel, duration }。
 */
export function flight(ghost, from, target, opts = {}) {
  const { delay = 0, curve = CURVE.travel, arc = 34, tilt = -5, lift = 0.05, endScale = 1, endOpacity = 1, endRotate = 0, startRotate = 0, startScale = 1, scaleLate = 0, zIndex = 90, onLand = null } = opts;
  const fh = from.height || from.width * 1.4625;
  Object.assign(ghost.style, {
    position: "fixed",
    left: from.left + "px",
    top: from.top + "px",
    width: from.width + "px",
    margin: "0",
    zIndex: String(zIndex),
    pointerEvents: "none",
    transformOrigin: "50% 50%",
    willChange: "transform, opacity",
    // 影子是牌的複製，牌本身有 transform 的過渡（hover 浮起用）：每一格改位置都被過渡拖著走，
    // 一路落後在曲線後面，最後一格離落點還差 15～20px 就被拿掉，真的那張在落點冒出來 —— 看得到一跳。
    // 位置、大小、影子、透明度每一格都由這裡算好，不要再過渡一次。
    transition: "none",
    // 影子在起飛時畫一次就不動（拿起來的那個高度）。以前每一格照弧高改 box-shadow：box-shadow 不是合成屬性，
    // 改一次整張牌（連插畫）要重畫 —— 抽並生圖時十幾張一起飛，每一格十幾張重畫，生圖時跟 ComfyUI 搶顯示卡就掉幀
    // （2026-11-19 專案主：「池中牌移動下來時似乎有掉幀」）。現在途中只改 transform、opacity，顯示卡直接合成；
    // 被拿起來的感覺靠弧線、中段微微放大和轉角。
    boxShadow: "0 1px 0 var(--color-shine) inset, 0 15px 25px var(--color-shade)",
  });
  ghost.style.setProperty("--card-w", from.width + "px");
  ghost.setAttribute("aria-hidden", "true");
  let last = null;
  const resolve = (cache = null) => {
    const n = typeof target === "function" ? target() : target;
    if (n && typeof n.getBoundingClientRect === "function") {
      if (!n.isConnected) return last;
      // 落點是元素：中心用外框的中心，大小用它自己的寬高（托盤的牌是轉過的，外框比牌大一圈）。
      let rect = cache?.get(n);
      if (!rect) {
        const r = n.getBoundingClientRect();
        const w = n.offsetWidth || r.width;
        const h = n.offsetHeight || r.height;
        rect = w ? { left: r.left + r.width / 2 - w / 2, top: r.top + r.height / 2 - h / 2, width: w, height: h } : null;
        if (cache) cache.set(n, rect);
      }
      if (rect) last = rect;
      return last;
    }
    if (n && n.width) last = { left: n.left, top: n.top, width: n.width, height: n.height || n.width * 1.4625 };
    return last;
  };
  const first = resolve() || { left: from.left, top: from.top, width: from.width, height: fh };
  const fcx = from.left + from.width / 2;
  const fcy = from.top + fh / 2;
  const duration = opts.duration || travelTime(Math.hypot(first.left + first.width / 2 - fcx, first.top + first.height / 2 - fcy));
  const ease = bezier(curve);
  let done = false;
  let fallback = 0;
  let t0 = null;
  // 瞄準點：跟著落點走但有阻尼（落點突然跳一大段，影子不會跟著瞬移），最後一段完全換成真的落點，
  // 所以一定剛好落在牌上。
  let aim = { ...first };
  let lastNow = null;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(fallback);
    flightFrames.delete(frame);
    if (!flightFrames.size) {
      cancelAnimationFrame(flightRaf);
      flightRaf = 0;
    }
    dropAnimated(ghost);
    if (onLand) onLand();
  };
  const paint = (p, dt = 16, raw = resolve() || first) => {
    const e = ease(p);
    const k = 1 - Math.exp(-dt / 70);
    for (const key of ["left", "top", "width", "height"]) aim[key] += (raw[key] - aim[key]) * k;
    const w = e * e * e * e;
    const to = {};
    for (const key of ["left", "top", "width", "height"]) to[key] = aim[key] + (raw[key] - aim[key]) * w;
    const tcx = to.left + to.width / 2;
    const tcy = to.top + to.height / 2;
    const bump = Math.sin(Math.PI * p);
    const x = fcx + (tcx - fcx) * e - fcx;
    const y = fcy + (tcy - fcy) * e - arc * bump - fcy;
    // scaleLate：大小晚一點才變（0＝跟位置一起變；1＝幾乎到了才縮）—— 飛進小東西（標籤）時，
    // 一路都還是一張牌、最後一段才被收進去，不是一出發就縮成一個點。
    const se = scaleLate ? Math.pow(e, 1 + scaleLate * 3) : e;
    // startScale：出發時比 from 小（從標籤裡長出來）。影子本身永遠是一張正常大小的牌，只用 scale 縮放
    // —— 用寬度縮成一點點再放大，牌上固定 px 的東西（墨點、框線）會跟著被放大好幾倍。
    const s = (startScale + ((to.width * endScale) / from.width - startScale) * se) * (1 + lift * bump);
    // 轉角：途中微微轉（tilt），落地時轉到落點自己的角度（endRotate，托盤那把扇形每張斜一點）。
    ghost.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${(tilt * bump + startRotate * (1 - e) + endRotate * e).toFixed(2)}deg) scale(${s.toFixed(4)})`;
    if (endOpacity !== 1) ghost.style.opacity = String(1 + (endOpacity - 1) * Math.max(0, (e - 0.6) / 0.4));
  };
  paint(0);
  document.body.append(ghost);
  const frame = {
    finish,
    measure: (cache) => resolve(cache) || first,
    paint(now, raw) {
      if (done) return;
      if (t0 === null) t0 = now + delay;
      const p = Math.max(0, Math.min(1, (now - t0) / duration));
      paint(p, lastNow === null ? 16 : Math.max(1, now - lastNow), raw);
      lastNow = now;
      if (p >= 1) finish();
    },
  };
  // 輕量模式只保留少量飛牌；同一批其餘牌仍走正常落地清理。
  if (reducedMotion() || (motionMode() === "light" && flightFrames.size >= 3)) {
    ghost.style.visibility = "hidden";
    queueMicrotask(finish);
    return { cancel: finish, duration: 0 };
  }
  flightFrames.add(frame);
  scheduleFlights();
  // 分頁在背景時 rAF 不跑：時間到了直接落地，不會卡一張影子在畫面上。
  fallback = setTimeout(finish, delay + duration + 300);
  return { cancel: finish, duration };
}

/* ---------- 分段選項：選到的那一格底下有一塊會滑的底 ---------- */

const thumbAt = new Map();

function segKey(seg) {
  return seg.getAttribute("aria-label") || seg.dataset.kind || [...seg.children].map((b) => b.textContent).join("|");
}

function syncThumbs(root = document) {
  const reads = [];
  for (const seg of root.querySelectorAll(".segmented")) {
    const on = seg.querySelector(':scope > [aria-checked="true"], :scope > [aria-pressed="true"]');
    const thumb = seg.querySelector(":scope > .seg-thumb");
    if (!on || !seg.offsetWidth) {
      if (thumb) reads.push({ remove: thumb });
      continue;
    }
    const key = segKey(seg);
    const to = { x: on.offsetLeft, w: on.offsetWidth, h: on.offsetHeight, y: on.offsetTop };
    reads.push({ seg, on, thumb, key, to, fresh: !thumb, from: thumbAt.get(key) });
  }
  const needSlide = [];
  const reduced = reducedMotion();
  for (const item of reads) {
    if (item.remove) {
      item.remove.remove();
      continue;
    }
    let { seg, on, thumb, key, to, fresh, from } = item;
    if (fresh) {
      thumb = document.createElement("span");
      thumb.className = "seg-thumb";
      thumb.setAttribute("aria-hidden", "true");
      seg.prepend(thumb);
      seg.classList.add("has-thumb");
      if (from && !reduced) {
        place(thumb, from, false);
        needSlide.push({ thumb, to });
      } else {
        place(thumb, to, false);
      }
    }
    thumb.dataset.v = on.dataset.v || "";
    if (!fresh && (!from || from.x !== to.x || from.y !== to.y || from.w !== to.w)) {
      place(thumb, to, !reduced);
    }
    thumbAt.set(key, to);
  }
  if (needSlide.length) {
    void needSlide[0].thumb.offsetWidth;
    for (const { thumb, to } of needSlide) place(thumb, to, true);
  }
}

function place(thumb, r, animate) {
  thumb.style.transition = animate ? "" : "none";
  thumb.style.width = r.w + "px";
  thumb.style.height = r.h + "px";
  thumb.style.transform = `translate(${r.x}px, ${r.y}px)`;
}

/* ---------- 數字增減：往上加從底下滾上來，往下減從上面滾下來 ---------- */

const stepAt = new Map();

function stepKey(out) {
  return out.closest(".stepper")?.querySelector(".stepper-label")?.textContent || out.getAttribute("aria-label") || "";
}

function syncSteppers(root = document) {
  for (const out of root.querySelectorAll(".stepper output")) {
    const key = stepKey(out);
    const v = Number(out.textContent);
    const was = stepAt.get(key);
    stepAt.set(key, v);
    if (was === undefined || Number.isNaN(v) || v === was || reducedMotion()) continue;
    const up = v > was;
    trackMotion(
      out.animate(
        [
          { transform: `translateY(${up ? 60 : -60}%)`, opacity: 0 },
          { transform: "none", opacity: 1 },
        ],
        { duration: DUR.short, easing: css(CURVE.out) }
      )
    );
  }
}

/* ---------- 自動：DOM 一變就補上 ---------- */

let scheduled = false;
let syncing = false;
let ready = false;
function schedule() {
  // 開機過程一直在改 DOM。這時候量滑塊會逼整頁同步排版，算進同一個長任務。
  // 等這一格排完、畫上去，settleMotion() 才把 ready 打開。
  if (!ready || scheduled || syncing) return;
  scheduled = true;
  const run = () => {
    scheduled = false;
    syncing = true;
    try {
      syncThumbs();
      syncSteppers();
    } finally {
      syncing = false;
    }
  };
  // 分頁在背景時 rAF 不跑，那時仍用微任務，滑塊才不會停在半路。
  if (document.hidden) queueMicrotask(run);
  else requestAnimationFrame(run);
}

/**
 * 記下這一頁頂欄多高（這個寬度、這種語言），下次開頁先照這個高度留位子（各頁 <head> 開頭讀 --boot-mast-h）。
 * 等工具都插進來（Discord、社群、安裝鈕有的晚一點）再量：先把預留拿掉、量頂欄自己多高。高度沒變就不會動。
 */
function rememberMast() {
  const root = document.documentElement;
  const mast = document.querySelector(".mast");
  if (!mast) return;
  root.style.removeProperty("--boot-mast-h");
  requestAnimationFrame(() => {
    try {
      const all = JSON.parse(localStorage.getItem("mochi.mastsize.v1") || "{}");
      all[location.pathname] = { w: innerWidth, lang: root.lang, h: Math.round(mast.getBoundingClientRect().height) };
      localStorage.setItem("mochi.mastsize.v1", JSON.stringify(all));
    } catch {
      /* 無痕模式：下次照預設 */
    }
  });
}

/** 開機的 DOM 都放好了：下一格排完版、畫上去之後再量滑塊。 */
export function settleMotion() {
  delete document.documentElement.dataset.booting;
  // 各頁 <head> 的開頁守門：開好了，自動重試的次數歸零。
  globalThis.__bootDone?.();
  setTimeout(rememberMast, 1500);
  // 換版的轉場停著在等這一版（<head> 的 pagereveal 掛了 data-vt-hold）：內容剛放上去，
  // 畫面上看得到的圖也解碼好、下一格畫出來才放行。以前牌面在轉場演完後才一張張從灰變成圖（卡冊最明顯）。
  // 最多等到 <head> 的 900ms 保底。
  if ("vtHold" in document.documentElement.dataset) {
    const seen = [...document.images].filter((img) => {
      const r = img.getBoundingClientRect();
      return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    });
    Promise.all(seen.slice(0, 80).map((img) => img.decode().catch(() => {}))).then(() =>
      requestAnimationFrame(() => window.__vtRelease?.())
    );
  }
  playPageEntrance();
  if (document.hidden) {
    ready = true;
    schedule();
    return;
  }
  requestAnimationFrame(() => setTimeout(() => {
    ready = true;
    schedule();
  }, 0));
}

/* ---------- 開版：直接開啟／重新整理，從頁首到首屏的牌依序落定 ---------- */

let pageEntered = false;
export function playPageEntrance() {
  if (pageEntered) return;
  pageEntered = true;
  const root = document.documentElement;
  // <head> 先把要演的幾塊藏著（html[data-entering]）；演不了或不演時要記得露出來。
  const unveil = () => delete root.dataset.entering;
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  // scrollY 留到下一格（rAF）才看：開機中間讀它會逼瀏覽器當場把整頁排一次（電腦約 45ms），
  // 接著開機又改 DOM，第一格畫面得再排一次。rAF 裡讀不多花：那一格本來就要排。畫之前就判斷完，看不出差別。
  const skip = (late) => lightMotion() || media.matches || document.hidden || (late && window.scrollY > 24) ||
    performance.getEntriesByType("navigation")[0]?.type === "back_forward" ||
    "enterLate" in root.dataset ||
    root.dataset.vt || root.dataset.vtIn || root.dataset.vtPlayed;
  if (skip(false)) return unveil();

  let frame = 0;
  let stopped = false;
  const animations = new Set();
  // 先落定再讓點擊／拖曳讀尺寸；不攔截事件、不鎖操作。固定的托盤與操作列不參與。
  const inputs = ["pointerdown", "keydown", "wheel", "touchstart", "scroll", "pagehide"];
  const stop = () => {
    if (stopped) return;
    stopped = true;
    unveil();
    cancelAnimationFrame(frame);
    for (const animation of animations) animation.cancel();
    animations.clear();
    for (const event of inputs) window.removeEventListener(event, stop, true);
    document.removeEventListener("visibilitychange", visibility);
    media.removeEventListener?.("change", preference);
    window.removeEventListener("mochi:motionchange", preference);
  };
  const preference = () => { if (media.matches || lightMotion()) stop(); };
  const visibility = () => { if (document.hidden) stop(); };
  for (const event of inputs) window.addEventListener(event, stop, { capture: true, passive: true });
  document.addEventListener("visibilitychange", visibility, { passive: true });
  media.addEventListener?.("change", preference);
  window.addEventListener("mochi:motionchange", preference);

  frame = requestAnimationFrame(() => {
    if (stopped || skip(true)) {
      unveil();
      return stop();
    }
    // 頂欄不演：它從第一個畫面就在（開機的掃光掛在它底下），演了反而會先消失再浮上來。
    const groups = [
      [".library .panel-head, .case-head", 40, 8],
      [".lib-search, #case-q", 65, 8],
      [".suit-tabs, .case-tabs", 85, 8],
      ["#pool > .panel-head, .plate-head", 60, 10],
      [".pool-well, .register", 100, 14],
      [".rules, .trials-head, .preview", 140, 10],
      [".go-bar, .trials, .print-bar", 170, 10],
      [".wall-head, .wall-empty, .line-title, .line-empty", 190, 8],
      // 卡冊（book.html）：標題列、工具列，牌照下面那條一張張落定。
      [".book-head", 40, 8],
      [".book-bar", 70, 8],
      // 作品冊（album.html）：標題列；牆上的圖自己會錯開浮上來（album.js）。
      [".album-head", 40, 8],
    ];
    const candidates = [];
    const seen = new Set();
    for (const [selector, delay, rise] of groups) {
      for (const node of document.querySelectorAll(selector)) {
        if (seen.has(node) || candidates.length >= 20) continue;
        seen.add(node);
        candidates.push({ node, delay, rise, card: false });
      }
    }
    // 首屏看得到的牌全部一起進場：以前只帶前 18 張，卡冊一排 12 張，第 19 張以後先直接出現、
    // 前面的才淡進來，看起來是後面的先到（2026-10-14）。照畫面上的位置由上往下、由左往右錯開。
    const cards = document.querySelectorAll(".lib-grid > .card:nth-child(-n+60), .case-grid > .card:nth-child(-n+60), .book-grid > .book-cell:nth-child(-n+60)");
    const onScreen = [...cards]
      .map((node) => ({ node, r: node.getBoundingClientRect() }))
      .filter(({ r }) => r.width && r.bottom > 0 && r.top < innerHeight)
      .sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
    onScreen.forEach(({ node }, i) => candidates.push({ node, delay: 100 + Math.min(i * 10, 420), rise: 14, card: true }));
    // 首屏之外不量更多牌；所有幾何讀取先一起做完，才開始寫入動畫。
    const visible = candidates.filter(({ node }) => {
      const r = node.getBoundingClientRect();
      return r.width && r.height && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    });
    for (const { node, delay, rise, card } of visible) {
      if (typeof node.animate !== "function") continue;
      const animation = node.animate(
        [{ opacity: 0, translate: `0 ${rise}px`, ...(card ? { scale: "0.985" } : {}) },
          { opacity: 1, translate: "0 0", ...(card ? { scale: "1" } : {}) }],
        { id: "web6-page-enter", duration: card ? DUR.medium : DUR.long, delay, easing: css(CURVE.out), fill: "both" }
      );
      animations.add(animation);
      const release = () => {
        animation.cancel();
        animations.delete(animation);
        if (!animations.size) stop();
      };
      animation.finished.then(release, release);
    }
    // 動畫都已經從透明那一格開始（fill: both），這時拿掉遮罩不會閃。
    unveil();
    if (!animations.size) stop();
  });
}

/** 重播整把牌原有的 deal：一次重設、一次排版，保留各張的 --i 錯開。 */
export function replayDeal(container) {
  const cards = [...container.querySelectorAll(".card")];
  if (!cards.length) return;
  cards.forEach((card, i) => {
    card.classList.remove("dealt");
    card.style.setProperty("--i", String(i));
  });
  void container.offsetWidth;
  for (const card of cards) card.classList.add("dealt");
}

/* ---------- 按下去的手感：墨暈、蓋章、搖頭 ---------- */

// 同一套手感的東西。其他元件要一樣：加 class="pressable" 或 data-press。
// 不能叫 .press：疊印台整個印刷機的外框就是 .press，按住裡面任何一張牌整塊都會被壓小。
const PRESS = ".btn, .mast-tools .ghost, .pressable, [data-press]";

/** 從 (x, y)（視窗座標；沒給就是正中間）暈開一圈墨。重複按會從頭再暈一次。 */
export function inkPress(el, x, y) {
  if (!el || reducedMotion()) return;
  const r = el.getBoundingClientRect();
  const px = x === undefined ? r.width / 2 : x - r.left;
  const py = y === undefined ? r.height / 2 : y - r.top;
  el.style.setProperty("--px", `${px}px`);
  el.style.setProperty("--py", `${py}px`);
  // 暈到最遠的那個角：大按鈕、小按鈕都剛好蓋滿。
  el.style.setProperty("--ink-reach", `${Math.ceil(Math.hypot(Math.max(px, r.width - px), Math.max(py, r.height - py)))}px`);
  el.classList.remove("is-inking");
  void el.offsetWidth;
  el.classList.add("is-inking");
  clearTimeout(el._inkTimer);
  el._inkTimer = setTimeout(() => el.classList.remove("is-inking"), DUR.xl + 40);
}

/**
 * 墨把一塊東西吞掉（成品牆的「跳過」）：從 (x, y)（視窗座標；沒給就是正中間）暈開，蓋滿整塊。
 * 只負責畫墨；那塊什麼時候收走由呼叫的人排（不等這裡：分頁在背景時 rAF 不會走）。墨畫在 el 最上層，跟著 el 一起被拿掉。
 */
export function inkSwallow(el, x, y, duration = INK_SWALLOW) {
  const r = el.getBoundingClientRect();
  if (reducedMotion() || !r.width || !r.height) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const canvas = document.createElement("canvas");
  canvas.className = "ink-swallow";
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  const g = canvas.getContext("2d");
  if (!g) return;
  el.append(canvas);
  g.scale(dpr, dpr);
  const cx = x === undefined ? r.width / 2 : x - r.left;
  const cy = y === undefined ? r.height / 2 : y - r.top;
  // 邊緣最多往內凹兩成：半徑多給一點，四個角都蓋得到。
  const reach = Math.hypot(Math.max(cx, r.width - cx), Math.max(cy, r.height - cy)) * 1.25;
  const phase = Array.from({ length: 6 }, () => Math.random() * Math.PI * 2);
  const edge = (a, drift) =>
    1 + 0.055 * Math.sin(2 * a + phase[0]) + 0.05 * Math.sin(3 * a + phase[1]) + 0.035 * Math.sin(7 * a + phase[2] + drift) + 0.022 * Math.sin(13 * a + phase[3] - drift) + 0.014 * Math.sin(29 * a + phase[4]) + 0.009 * Math.sin(53 * a + phase[5]);
  const drops = Array.from({ length: 22 }, () => ({ a: Math.random() * Math.PI * 2, d: 1.06 + Math.random() * 0.3, r: 0.8 + Math.random() ** 3 * 7 }));
  const born = performance.now();
  const paint = () => {
    if (!canvas.isConnected) return;
    const u = Math.min(1, Math.max(0, (performance.now() - born) / duration));
    const radius = 14 + reach * (1 - (1 - u) ** 2.1);
    g.clearRect(0, 0, r.width, r.height);
    g.fillStyle = g.shadowColor = "#07090d";
    // 由外到內：淡淡的水痕、濃一點的暈、實心的墨。
    for (const [scale, alpha, blur] of [[1.1, 0.16, 16], [1.045, 0.38, 8], [1, 1, 2.5]]) {
      g.globalAlpha = alpha;
      g.shadowBlur = blur * dpr;
      g.beginPath();
      for (let a = 0; a < Math.PI * 2; a += 0.03) {
        const d = radius * scale * edge(a, u * 1.6 + scale * 5);
        g.lineTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d);
      }
      g.closePath();
      g.fill();
    }
    g.shadowBlur = 0;
    g.globalAlpha = 0.92;
    for (const p of drops) {
      g.beginPath();
      g.arc(cx + Math.cos(p.a) * radius * p.d, cy + Math.sin(p.a) * radius * p.d, p.r * (1 - u * 0.4), 0, Math.PI * 2);
      g.fill();
    }
    if (u < 1) requestAnimationFrame(paint);
  };
  paint();
}
export const INK_SWALLOW = 280;

/** 狀態換過去了（開／關、選中）：蓋一下章。 */
export function seat(el) {
  if (!el || reducedMotion()) return;
  // 同一下被叫兩次（頁面自己蓋一次、上面的觀察器又蓋一次）：第二次不重播，不然要多量一次版面、章跳兩下。
  const now = performance.now();
  if (el._seatAt && now - el._seatAt < 32) return;
  el._seatAt = now;
  // 章本來沒蓋過：直接掛上就會從第一格開始播。為了重播去讀 offsetWidth 會逼整頁排版，
  // 載入時每顆選中的按鈕都這樣一次，長任務就從這裡來。只有章還在、要重頭播，才讀一次。
  const replay = el.classList.contains("is-seated");
  if (replay) {
    el.classList.remove("is-seated");
    void el.offsetWidth;
  }
  el.classList.add("is-seated");
  clearTimeout(el._seatTimer);
  el._seatTimer = setTimeout(() => el.classList.remove("is-seated"), DUR.medium + 40);
}

/** 這一下做不了：輕輕搖頭（按鈕還在、只是現在不行，比什麼都不發生好懂）。 */
export function refuse(el) {
  if (!el || reducedMotion()) return;
  el.classList.remove("is-refused");
  void el.offsetWidth;
  el.classList.add("is-refused");
  clearTimeout(el._refuseTimer);
  el._refuseTimer = setTimeout(() => el.classList.remove("is-refused"), DUR.medium + 40);
}

let pressWired = false;
function wirePress() {
  if (pressWired) return;
  pressWired = true;
  // 墨在「放開」那一刻暈開（按住時是壓痕，放開才是印上去）。只認按下去的那一顆，拖出去放開不算。
  let down = null;
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0) return;
      const el = e.target.closest?.(PRESS);
      down = el && !el.disabled ? { el, id: e.pointerId } : null;
    },
    { capture: true, passive: true }
  );
  document.addEventListener(
    "pointerup",
    (e) => {
      if (!down || down.id !== e.pointerId) return;
      const { el } = down;
      down = null;
      if (el.disabled || !el.isConnected) return;
      // 用位置判斷放開時還在不在按鈕上：有的按鈕按下去會重寫自己的內容（偏好卡牌的標籤），e.target 已經不在了。
      const r = el.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
      inkPress(el, e.clientX, e.clientY);
      if (el.dataset.sfx !== "off") getSfx().tap();
    },
    { capture: true, passive: true }
  );
  document.addEventListener("pointercancel", () => (down = null), { capture: true, passive: true });
  // 鍵盤按 Enter／空白鍵：從正中間暈開，手感跟滑鼠一樣。
  document.addEventListener(
    "keydown",
    (e) => {
      if ((e.key !== "Enter" && e.key !== " ") || e.repeat) return;
      const el = e.target.closest?.(PRESS);
      if (el && el === e.target && !el.disabled) {
        inkPress(el);
        if (el.dataset.sfx !== "off") getSfx().tap();
      }
    },
    { capture: true }
  );
  // aria-pressed 換了（開關按鈕）：蓋一下章。
  // 第一次寫上屬性是畫出來，不是使用者切換。那時蓋章會為了重播動畫去量版面，載入就多一次整頁排版。
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.oldValue === null || r.oldValue === r.target.getAttribute("aria-pressed")) continue;
      // 只有變成「按下」的那一顆蓋章；被取消的那顆也縮一下的話，看起來像兩顆都被按了。
      if (r.target.getAttribute("aria-pressed") !== "true") continue;
      if (r.target.matches?.(PRESS)) seat(r.target);
    }
  }).observe(document.body, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ["aria-pressed"] });
}

/* ---------- 手機：頂欄往上滑就冒出來 ----------
 * 手機的頂欄將近 100px，一直黏著太佔地方，以前是跟著頁面捲走；可是捲深了要切頁、換分級，
 * 得一路滑回最上面。現在：往下捲它照樣離開（滑上去），往上滑一小段就從上面滑下來，
 * 回到頂端就是原本的樣子。html[data-mast]：away 收起、peek 冒出來（styles.css）。
 * 小抖動不算：往下累積 12px 才收、往上累積 24px 才出來（iOS 捲到底的回彈不會把它叫出來）。 */
function watchMastPeek() {
  const mast = document.querySelector(".mast");
  if (!mast) return;
  const phone = matchMedia("(max-width: 44rem)");
  const root = document.documentElement;
  let lastY = scrollY;
  let down = 0;
  let up = 0;
  let ticking = false;
  const set = (v) => {
    if ((root.dataset.mast || "") === v) return;
    if (v) root.dataset.mast = v;
    else delete root.dataset.mast;
  };
  const update = () => {
    ticking = false;
    const y = scrollY;
    const dy = y - lastY;
    lastY = y;
    // 鍵盤走在頂欄裡、頂欄的選單開著：不收。
    if (!phone.matches || y <= 8 || mast.contains(document.activeElement)) {
      down = up = 0;
      return set(y <= 8 || !phone.matches ? "" : root.dataset.mast === "away" ? "peek" : root.dataset.mast || "");
    }
    if (dy > 0) {
      down += dy;
      up = 0;
      if (down > 12 && y > mast.offsetHeight / 2) set("away");
    } else if (dy < 0) {
      up -= dy;
      down = 0;
      if (up > 24) set("peek");
    }
  };
  addEventListener("scroll", () => {
    // 電腦上頂欄不收：連捲動位置都不讀（讀 scrollY 會在捲動的那一格多逼一次排版，卡冊實測每格 18ms）。
    if (!phone.matches) return;
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(update);
  }, { passive: true });
  // 分頁在背景時 rAF 不跑：回來時對一次。
  document.addEventListener("visibilitychange", () => { if (!document.hidden) update(); });
  phone.addEventListener?.("change", () => set(""));
}

/**
 * 捲動中標 <html data-scrolling>（停下來 180ms 後拿掉）：固定在畫面上的毛玻璃（偏好卡牌托盤、印好了的膠囊）
 * 底下的內容每一格都在動，模糊就要每一格重算 —— 生圖時顯示卡被 ComfyUI 佔滿，捲動跟著掉幀。
 * 捲動時換成幾乎不透明的底，停下來再淡回毛玻璃（card.css、styles.css）。
 * 只在開始、停下各寫一次屬性；不讀任何位置（不逼排版）。任何一塊捲動都算（字盒、聊天室也是捲動）。
 */
function watchScrolling() {
  const root = document.documentElement;
  let timer = 0;
  addEventListener(
    "scroll",
    () => {
      if (!("scrolling" in root.dataset)) root.dataset.scrolling = "";
      clearTimeout(timer);
      timer = setTimeout(() => delete root.dataset.scrolling, 180);
    },
    { passive: true, capture: true }
  );
}

// 同一個節點只留最後一次回饋。用獨立 translate / scale，不覆蓋 FLIP 的 transform。
const cues = new WeakMap();
const activeCues = new Set();
const ownedAnimations = new Set();

/** 登記由墨池動畫系統建立的有限 WAAPI 動畫，切換到極簡／關閉或系統減少動態時只收尾自家動畫，不碰外部動畫。 */
export function trackMotion(animation) {
  if (!animation) return animation;
  ownedAnimations.add(animation);
  const drop = () => ownedAnimations.delete(animation);
  animation.finished?.then(drop, drop);
  return animation;
}

export function cue(node, direction = 1, delay = 0) {
  if (!node) return;
  const prev = cues.get(node);
  if (prev) {
    prev.cancel();
    activeCues.delete(prev);
  }
  if (node.hidden || !node.isConnected || document.hidden || reducedMotion()) return;
  const a = node.animate([
    { opacity: 0.42, translate: "0 " + 4 * direction + "px", scale: "0.98" },
    { opacity: 1, translate: "0 0", scale: "1" },
  ], { duration: DUR.short, delay, easing: css(CURVE.out), fill: "backwards" });
  cues.set(node, a);
  activeCues.add(a);
  a.onfinish = a.oncancel = () => {
    if (cues.get(node) === a) cues.delete(node);
    activeCues.delete(a);
  };
}

let paletteShortcutWired = false;
function wirePaletteShortcut() {
  if (paletteShortcutWired || typeof document === "undefined") return;
  paletteShortcutWired = true;
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "k" || e.key === "K")) {
      e.preventDefault();
      e.stopPropagation();
      import("./palette.js").then((m) => m.togglePalette());
    }
  }, true);
}

let preferenceWired = false;
function settlePreference() {
  if (!lightMotion()) return;
  for (const frame of [...flightFrames]) frame.finish();
  if (!reducedMotion()) return;
  for (const node of [...activeFlips.values()]) cancelFlip(node);
  for (const a of [...activeCues]) a.cancel();
  activeCues.clear();
  for (const a of [...ownedAnimations]) {
    ownedAnimations.delete(a);
    try {
      if (a.playState === "running" || a.playState === "pending") {
        if (Number.isFinite(a.effect?.getComputedTiming().endTime) && a.playbackRate) a.finish();
        else a.cancel();
      }
    } catch {
      try { a.cancel(); } catch {}
    }
  }
}

export function initMotion() {
  if (!preferenceWired) {
    preferenceWired = true;
    addEventListener("mochi:motionchange", settlePreference);
    matchMedia("(prefers-reduced-motion: reduce)").addEventListener?.("change", settlePreference);
  }
  document.addEventListener("keydown", e => {
    const row = e.target.closest?.(".weight-seg");
    if (!row) return;
    if (e.altKey || e.metaKey || e.ctrlKey || e.isComposing) return;
    const buttons = [...row.querySelectorAll("button")];
    const i = buttons.indexOf(e.target);
    if (i < 0) return;
    const next = { Home: 0, End: buttons.length - 1, ArrowLeft: i - 1, ArrowDown: i - 1,
      ArrowRight: i + 1, ArrowUp: i + 1 }[e.key];
    if (!Number.isInteger(next)) return;
    e.preventDefault();
    e.stopPropagation();
    const button = buttons[Math.min(buttons.length - 1, Math.max(0, next))];
    button.focus({ preventScroll: true });
    button.click();
  });
  wirePress();
  initTooltips();
  wirePaletteShortcut();
  watchMastPeek();
  watchScrolling();
  // 發牌（.dealt）的動畫是 fill: both，播完如果 class 還掛著，那個「已結束」的動畫就一直留著：
  // 墨池抽 50 次牌留下 1350 個，而且它的 transform: none 壓過牌 hover 時的抬起。
  // 播完就拿掉 class，最後一格本來就等於牌的原樣，看不出差別。
  document.addEventListener("animationend", (e) => {
    const t = e.target;
    if ((e.animationName === "deal" || e.animationName === "fade-in") && t.classList?.contains("dealt")) t.classList.remove("dealt");
  });
  // 只在分段選項、數字步進器真的有變的時候才量：以前頁面上任何 DOM 一動（放一張牌、飛行的影子、
  // 成品的進度）都排一次，下一格就把每一組滑塊量一遍 —— 每次都逼整頁排版，牆上成品多的時候一次 40ms。
  const WATCH = ".segmented, .stepper";
  const relevant = (r) => {
    const t = r.target.nodeType === 1 ? r.target : r.target.parentElement;
    if (t && t.closest && t.closest(WATCH)) return true;
    for (const n of r.addedNodes) if (n.nodeType === 1 && (n.matches(WATCH) || n.querySelector(WATCH))) return true;
    return false;
  };
  new MutationObserver((records) => {
    if (records.some(relevant)) schedule();
  }).observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["aria-checked", "aria-pressed"],
  });
  let resizeRaf = 0;
  window.addEventListener("resize", () => {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      thumbAt.clear();
      for (const t of document.querySelectorAll(".seg-thumb")) t.remove();
      schedule();
    });
  });
  schedule();
}

/* ---------- FLIP：清單增減時，旁邊的東西滑到新位置，不是一格一格跳 ---------- */

const flipAnimations = new WeakMap();
const activeFlips = new Map();
let flipMedia = null;
function stopFlipWatch() {
  if (activeFlips.size || !flipMedia) return;
  flipMedia.removeEventListener?.("change", settleFlips);
  flipMedia = null;
}
function settleFlips() {
  if (!reducedMotion()) return;
  for (const node of [...activeFlips.values()]) cancelFlip(node);
}
function cancelFlip(node) {
  const animation = flipAnimations.get(node);
  if (!animation) return;
  animation.cancel();
  flipAnimations.delete(node);
  activeFlips.delete(animation);
  stopFlipWatch();
}
function animateFlip(node, from, to, duration) {
  const dx = from.left - to.left;
  const dy = from.top - to.top;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
  const animation = node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration, easing: css(CURVE.out) });
  trackFlip(node, animation);
}
function trackFlip(node, animation) {
  flipAnimations.set(node, animation);
  activeFlips.set(animation, node);
  if (!flipMedia) {
    flipMedia = matchMedia("(prefers-reduced-motion: reduce)");
    flipMedia.addEventListener?.("change", settleFlips);
  }
  const release = () => {
    if (flipAnimations.get(node) === animation) flipAnimations.delete(node);
    activeFlips.delete(animation);
    stopFlipWatch();
  };
  animation.onfinish = release;
  animation.oncancel = release;
}

// 連續打字時先量上一格畫面，再撤銷尚未跑完的動畫，避免舊動畫干擾新落點。
export function settleGrid(grid) {
  for (const node of activeFlips.values()) if (grid.contains(node)) cancelFlip(node);
}

// 同一張牌短程滑動；跨越太多欄會蓋住閱讀中的牌，改在新位置浮入。
export function filterCard(node, from, to, index, shuffle = false) {
  const dx = from ? from.left - to.left : 0;
  const dy = from ? from.top - to.top : 0;
  const distance = Math.hypot(dx, dy);
  if (from && distance < 1) return;
  const move = from && (shuffle || distance <= 3 * to.width);
  const first = move ? { translate: `${dx}px ${dy}px` } : { translate: "0 7px", opacity: 0 };
  const last = move ? { translate: "0 0" } : { translate: "0 0", opacity: 1 };
  trackFlip(node, node.animate([first, last], {
    id: "card-filter",
    duration: shuffle ? DUR.long : move ? DUR.medium : DUR.short,
    delay: shuffle ? Math.min(index, 16) * 12 : move ? 0 : Math.min(index, 8) * 9,
    fill: "backwards",
    easing: css(shuffle ? CURVE.travel : CURVE.out),
  }));
}

/** 換牌面大小：先記下眼前的位置（含上次尚未跑完的動畫），排好整張網格後只動畫可見的牌。
 * 一次跨過很多欄的牌就近浮入，避免大量交叉飛行。不要逐格改寬度，虛擬牌格需要穩定的列高。 */
export function resizeCardGrid(container, selector, viewport, arrange) {
  const reduce = reducedMotion();
  const visible = () => {
    const { top, bottom } = viewport();
    const rects = new Map();
    for (const node of container.querySelectorAll(selector)) {
      const r = node.getBoundingClientRect();
      if (r.top >= bottom) break;
      if (r.width && r.bottom > top) rects.set(node, r);
    }
    return rects;
  };
  const before = reduce ? null : visible();
  // 首屏進場同樣寫入 scale / translate。先量呈現中的尺寸再取消，才不會把 0.985 倍當成新格寬。
  for (const node of before?.keys() || []) {
    for (const a of node.getAnimations()) if (a.id === "web6-page-enter") a.cancel();
  }
  settleGrid(container);
  arrange();
  if (reduce || !before.size) return;
  for (const [node, r] of visible()) {
    const old = before.get(node);
    const dx = old ? old.left + old.width / 2 - r.left - r.width / 2 : 0;
    const ratio = old ? old.width / r.width : 1;
    const dy = old ? old.top - r.top + (ratio - 1) * r.height / 2 : 0;
    const near = old && Math.hypot(dx, dy) < 3 * Math.max(old.width, r.width);
    const first = near
      ? { translate: `${dx}px ${dy}px`, scale: String(ratio), opacity: 1 }
      : { translate: "0 8px", scale: "0.92", opacity: 0 };
    const animation = node.animate(
      [first, { translate: "0 0", scale: "1", opacity: 1 }],
      { id: "card-resize", duration: near ? DUR.long : DUR.medium, easing: css(CURVE.out) }
    );
    trackFlip(node, animation);
  }
}
// 偏好在讓位途中改成減少動作：直接落定，只取消這兩個 helper 自己開的動畫。
// change 只在有讓位動畫時監聽，全部落定就放掉。

/**
 * flip(container, () => { ...改 DOM... })：改之前量一次每個子元素的位置，改完再量一次，
 * 位置變了的從舊位置滑過去。新加進來的不管（呼叫端自己決定它怎麼進場）。
 */
export function flip(container, mutate, { duration = DUR.medium } = {}) {
  if (!container) {
    mutate();
    return;
  }
  const nodes = [...container.children];
  if (reducedMotion()) {
    for (const n of nodes) cancelFlip(n);
    mutate();
    return;
  }
  const before = new Map();
  // 先量所有「現在看見」的位置，再取消舊讓位；落點不能混到上一段的 transform。
  for (const n of nodes) before.set(n, n.getBoundingClientRect());
  for (const n of nodes) cancelFlip(n);
  mutate();
  const after = [...container.children].filter((n) => before.has(n)).map((n) => [n, n.getBoundingClientRect()]);
  // 前後都在畫面外的不演：滑過去也沒人看得到。成品牆滿 80 張時，抽一張以前 80 張都開一段動畫。
  const vh = globalThis.innerHeight || 0;
  const off = (r) => vh > 0 && (r.bottom < -vh * 0.5 || r.top > vh * 1.5);
  for (const [n, b] of after) if (!(off(before.get(n)) && off(b))) animateFlip(n, before.get(n), b, duration);
}

/**
 * flipBy：整塊重畫（replaceChildren）也能讓位 —— 節點換了新的，就用 key（牌名）認人。
 * 重畫前記下每張的位置，重畫後同一張從舊位置滑到新位置。
 * alias(key) 回傳「沒有舊位置時可以借用的 key」：疊印台的影子被收下變成正式的牌，
 * 就從影子的位置滑進去。
 */
export function flipBy(container, selector, key, mutate, { duration = DUR.medium, alias = null } = {}) {
  if (!container) {
    mutate();
    return;
  }
  const nodes = [...container.querySelectorAll(selector)];
  if (reducedMotion()) {
    for (const n of nodes) cancelFlip(n);
    mutate();
    return;
  }
  const before = new Map();
  for (const n of nodes) {
    const k = key(n);
    if (k && !before.has(k)) before.set(k, n.getBoundingClientRect());
  }
  for (const n of nodes) cancelFlip(n);
  mutate();
  if (!before.size) return;
  const after = [];
  for (const n of container.querySelectorAll(selector)) {
    const k = key(n);
    const a = before.get(k) || (alias && before.get(alias(k)));
    if (!a) continue;
    after.push([n, a, n.getBoundingClientRect()]);
  }
  for (const [n, a, b] of after) animateFlip(n, a, b, duration);
}

/**
 * 一疊牌收回去：先從各自的位置滑到 pile 疊成一疊（每張錯開一點、歪一點），
 * 再整疊一起飛到 home 縮小淡掉。一張張各飛各的回字盒，牌多的時候路線交叉、看起來在亂飛；
 * 收成一疊再一起走，是「把桌上的牌掃成一堆收起來」。
 *
 * snaps：[{ node, rect }]（拿掉之前量的）。pile、home：{ x, y } 視窗座標（中心點）；home 可以是 null
 * （字盒不在畫面上）：那就疊好之後原地淡掉。cls：飛行影子要加的 class（疊印台是 "flying"）。
 * 回傳整段要多久（毫秒），呼叫端用來排「字盒收下」那一下。
 */
export function gatherHome(snaps, pile, home, { cls = "", duration = DUR.xl, start = 0 } = {}) {
  if (reducedMotion() || !snaps.length || !pile) return 0;
  const n = snaps.length;
  snaps.forEach((snap, i) => {
    const r = snap.rect;
    if (!r.width) return;
    const g = cloneCard(snap.node);
    if (cls) g.classList.add(cls);
    g.classList.remove("is-related", "is-stamped", "is-clash", "is-returned");
    Object.assign(g.style, { position: "fixed", left: r.left + "px", top: r.top + "px", width: r.width + "px", margin: "0", zIndex: String(80 + i), pointerEvents: "none" });
    g.style.setProperty("--card-w", r.width + "px");
    document.body.append(g);
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    // 疊成一疊：越後面的越往上一點、角度錯開（像手收牌）。
    const k = i - (n - 1) / 2;
    const px = pile.x - cx + k * 1.5;
    const py = pile.y - cy - i * 1.2;
    const rot = k * 3;
    const s1 = Math.min(1, 96 / r.width);
    // 兩段各用各的曲線（整段只給一條曲線會把兩段一起扭曲）：
    // 聚攏＝減速停進那一疊（out，視覺上大約 110ms 就疊好）；收走＝帶一點初速離開、進字盒前放慢。
    // 中間不另外停：out 的尾巴本身就是那一拍「疊好了」。
    const frames = [
      { transform: "none", opacity: 1, easing: css(CURVE.out) },
      { transform: `translate(${px}px, ${py}px) scale(${s1}) rotate(${rot}deg)`, opacity: 1, offset: 0.3, easing: css([0.3, 0.1, 0.4, 1]) },
      // 飛的路上是實的，快進字盒才淡掉（只寫 opacity：transform 照上下兩格接著走）。
      { opacity: 1, offset: 0.78 },
    ];
    if (home) {
      frames.push({ transform: `translate(${home.x - cx}px, ${home.y - cy}px) scale(${s1 * 0.35}) rotate(${rot - 12}deg)`, opacity: 0 });
    } else {
      frames.push({ transform: `translate(${px}px, ${py + 10}px) scale(${s1 * 0.9}) rotate(${rot}deg)`, opacity: 0 });
    }
    // 聚攏那段各自出發（最多差 80ms），之後同一時間一起走。
    const delay = start + Math.min(80, i * 14);
    trackMotion(g.animate(frames, { duration: duration - (delay - start), delay, easing: "linear", fill: "both" }));
    setTimeout(() => dropAnimated(g), start + duration + 40);
  });
  return start + duration;
}

/**
 * 拿掉一個演完動畫的節點（連同裡面的）：先拿掉、再把上面的動畫取消。
 * fill: "forwards" 的動畫演完會一直掛在元素上；元素拿掉了、還沒被回收之前，瀏覽器每一格畫面都還要照顧它。
 * 2026-11-27 量：無限抽印 22 張，已經拿掉的元素上還掛著 526 個動畫（合牌的星火、牌、光），
 * 越印越多，主執行緒每 20 秒忙的時間從 9 秒爬到 14.5 秒，等瀏覽器回收一次才掉回來。
 * 先收集再拿掉（拿掉之後 getAnimations 找不到），拿掉之後才取消（不會閃回動畫前的樣子）。
 */
export function dropAnimated(node) {
  if (!node) return;
  let anims = [];
  try {
    anims = node.getAnimations({ subtree: true });
  } catch {}
  node.remove();
  for (const a of anims) a.cancel();
}

/**
 * 裝飾用的漣漪、浮動：CSS 只播幾輪就停。滑鼠移到 host 上再動起來，移開時把這一輪播完才停（不會一格不見）。
 * 不能一直播：無限動畫只要在畫面上，頁面放著不動顯示卡也得每一格重新合成。
 * 演完的 CSS 動畫 getAnimations() 就找不到了，所以開播時先記著。
 */
export function restingWaves(host, names = /-(ripple|breathe)$/) {
  if (!host?.getAnimations || reducedMotion()) return;
  const waves = new Set();
  const collect = () => {
    for (const a of host.getAnimations({ subtree: true })) if (names.test(a.animationName || "")) waves.add(a);
    for (const a of waves) if (a.playState === "idle") waves.delete(a);
  };
  collect();
  host.addEventListener("animationstart", collect);
  host.addEventListener("pointerenter", () => {
    collect();
    if (reducedMotion()) return;
    // 全停了才從頭來（各圈的先後靠 delay，一起歸零才錯得開）；還有在播的就接著播。
    const resting = [...waves].every((a) => a.playState === "finished");
    for (const a of waves) {
      a.effect.updateTiming({ iterations: Infinity });
      if (resting) a.currentTime = 0;
    }
  });
  host.addEventListener("pointerleave", () => {
    for (const a of waves) {
      const { duration, delay } = a.effect.getTiming();
      a.effect.updateTiming({ iterations: Math.max(1, Math.ceil(((a.currentTime || 0) - delay) / duration)) });
    }
  });
}

/** 一個東西離場：縮一點、淡掉，結束後才真的拿掉（done 裡做 DOM 移除，通常配 flip）。 */
export function leave(node, done, { duration = DUR.short } = {}) {
  if (!node || reducedMotion()) {
    done();
    return;
  }
    const a = trackMotion(
      node.animate(
        [
          { transform: "none", opacity: 1 },
          { transform: "scale(0.92)", opacity: 0 },
        ],
        { duration, easing: css(CURVE.exit), fill: "forwards" }
      )
    );
  let finished = false;
  const end = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    done();
    // 演完就拿掉的（大多數）：動畫也一起放掉，不要掛在拿掉的節點上（見 dropAnimated）。
    if (!node.isConnected) a.cancel();
  };
  a.onfinish = end;
  a.oncancel = end;
  const timeout = setTimeout(end, duration + 150);
}

/**
 * 數字一格一格數上去（0 → 1,234）之前，先把寬度留成頭尾裡寬的那個、靠右對齊：
 * 不然位數一變多，後面的字就被往右推一下，數字一路數、旁邊的字一路跳（2026-10-29 專案主：卡冊詳情會抖）。
 * texts 是頭尾兩個要顯示的字；數完呼叫回傳的 release() 拿掉保留的寬度。
 */
export function holdWidth(node, ...texts) {
  if (!node) return () => {};
  const was = node.textContent;
  const inline = getComputedStyle(node).display === "inline";
  if (inline) node.style.display = "inline-block";
  let w = 0;
  for (const t of texts) {
    node.textContent = t;
    w = Math.max(w, node.getBoundingClientRect().width);
  }
  node.textContent = was;
  node.style.minWidth = `${Math.ceil(w)}px`;
  node.style.textAlign = "right";
  return () => {
    node.style.minWidth = "";
    node.style.textAlign = "";
    if (inline) node.style.display = "";
  };
}

/**
 * 一整塊內容換成另一組（換花色後的分類籤）：淡進來、落一點點，跟底下發牌同一拍。
 * key 沒變（點分類籤、打字搜尋時整排重畫）就不演，免得每按一下整排閃一次。第一次畫也不演（開頁有自己的進場）。
 */
export function swapIn(node, key, { firstToo = false } = {}) {
  if (!node || node.dataset.swapKey === key) return;
  const first = node.dataset.swapKey === undefined;
  node.dataset.swapKey = key;
  if ((first && !firstToo) || node.hidden || reducedMotion()) return;
  trackMotion(
    node.animate(
      [{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }],
      { duration: DUR.short, easing: css(CURVE.out) }
    )
  );
}

/**
 * 一排會出現、收起、變高變矮的東西（花色底下的細分類籤這類），下面的內容不要一格跳過去。
 * 先 const t = rowChange(row, below)，改完 DOM（連 below 裡面重畫）再 t.done()：
 * - 這排剛出現：高度從 0 長出來、淡入，下面的東西被它慢慢推下去；
 * - 收起來或高度變了：下面的東西從原本的位置滑到新位置（FLIP，只動 transform）。
 * 量的是 below 的位置；捲動容器裡也行（量畫面座標，前後都在同一個捲動位置）。
 */
export function rowChange(row, below) {
  // 開機中（詞庫還在讀、第一次畫）：不演，也不量。量就是逼瀏覽器先把整頁排一次（手機降速 4 倍約 0.12 秒），
  // 第一格畫面時又要再排一次；開頁本來就有自己的進場（playPageEntrance）。
  if ("booting" in document.documentElement.dataset) return { done() {} };
  const shown = (n) => !!n && !n.hidden && n.offsetHeight > 0;
  const was = shown(row);
  const top = below && below.isConnected ? below.getBoundingClientRect().top : null;
  return {
    done() {
      if (!row || reducedMotion()) return;
      if (shown(row) && !was) {
        const cs = getComputedStyle(row);
        const h = row.offsetHeight;
        trackMotion(
          row.animate(
            [
              // flexShrink 0：放在直式 flex 捲動盒裡（疊印台的字盒）時，overflow hidden 讓它可以被壓到 0，整段動畫都是 0 高。
              { height: "0px", paddingTop: "0px", paddingBottom: "0px", marginTop: "0px", marginBottom: "0px", opacity: 0, overflow: "hidden", flexShrink: 0 },
              { height: h + "px", paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, marginTop: cs.marginTop, marginBottom: cs.marginBottom, opacity: 1, overflow: "hidden", flexShrink: 0 },
            ],
            { duration: DUR.medium, easing: css(CURVE.out) }
          )
        );
        return;
      }
      if (top == null || !below.isConnected) return;
      const d = top - below.getBoundingClientRect().top;
      if (Math.abs(d) < 1) return;
      trackMotion(below.animate([{ transform: `translateY(${d.toFixed(1)}px)` }, { transform: "none" }], { duration: DUR.medium, easing: css(CURVE.out) }));
    },
  };
}

/**
 * 一塊東西自己變高變矮（內容換了：空白的版換成一張紙、晾紙繩從收起變成掛著作品）：
 * 高度從原本的樣子長到新的，底下的東西跟著被慢慢推過去；在上面長高時，捲動錨點讓畫面跟著慢慢走，不是一格被推走。
 * 動的是 height（每格重排版），只用在小塊、偶爾才變的地方。用法同 rowChange：先 const g = heightChange(node)，改完再 g.done()。
 * 上一段還沒長完又變：從那一刻的高度接著長。
 */
export function heightChange(node) {
  // 不在畫面上（手機的疊印台，預覽在卡池底下好幾百 px）：看不到長高，也不必量。量一次要整頁同步排版 ——
  // 手機放一張牌，光這裡 165ms（CPU 降速 4 倍）。在不在畫面上靠 IntersectionObserver 記著，問它不用排版。
  if (node && offscreen(node)) return { done() {} };
  const from = node && node.isConnected ? node.getBoundingClientRect().height : 0;
  return {
    done() {
      if (!node || !node.isConnected || reducedMotion() || !from) return;
      // minHeight 0：放在直式 flex 裡（疊印台寬螢幕的右欄）時，項目的最小高度是內容高，height 往下壓不動。
      // 同一段裡又叫到一次（印製進度每一下都會重畫）：剛開始的動畫還沒套上去，量到的已經是新高度，
      // 不能拿它重來 —— 看上一段長到哪裡、要長到多高，自己算。
      const prev = node._grow;
      // 播到哪裡要在 cancel 之前記：cancel 之後 currentTime 變 null，底下「接著播」會從頭來 ——
      // 疊印台付印時每一格進度都叫一次，預覽一直從 191px 重長、底下的試印列上下跳（2026-10-30 修）。
      const prevTime = prev ? prev.currentTime || 0 : 0;
      const at = prev ? Math.min(1, prevTime / DUR.medium) : 0;
      prev?.cancel();
      const to = node.getBoundingClientRect().height;
      const start = prev ? prev.from + (prev.to - prev.from) * bezier(CURVE.out)(at) : from;
      if (!to || Math.abs(to - start) < 2) return;
      const a = trackMotion(node.animate([{ height: start + "px", minHeight: "0px", overflow: "hidden" }, { height: to + "px", minHeight: "0px", overflow: "hidden" }], { duration: DUR.medium, easing: css(CURVE.out) }));
      if (prev && Math.abs(to - prev.to) < 2) {
        // 目標沒變：接著原本那一段播，不重頭。
        a.effect.setKeyframes([{ height: prev.from + "px", minHeight: "0px", overflow: "hidden" }, { height: to + "px", minHeight: "0px", overflow: "hidden" }]);
        a.currentTime = prevTime;
      }
      node._grow = Object.assign(a, { from: prev && Math.abs(to - prev.to) < 2 ? prev.from : start, to });
      a.onfinish = a.oncancel = () => {
        if (node._grow === a) node._grow = null;
      };
    },
  };
}

// heightChange 用：第一次被叫到就開始看它在不在畫面上（上下各多看半屏，快捲進來的照樣演）。
// 還沒回報過的當作在畫面上，照舊量。
// 看過的都記著：已經拿掉的（關掉的卡冊詳情、裡面整片作品圖）下次就不看了，不然觀察器一直抱著整棵舊的樹。
let viewIO = null;
const viewed = new Set();
function offscreen(node) {
  if (typeof IntersectionObserver !== "function") return false;
  if (!node._view) {
    viewIO ||= new IntersectionObserver((entries) => {
      for (const e of entries) e.target._view = e.isIntersecting ? "in" : "out";
    }, { rootMargin: "50% 0px" });
    for (const old of viewed) {
      if (old.isConnected) continue;
      viewIO.unobserve(old);
      viewed.delete(old);
      old._view = undefined;
    }
    node._view = "unknown";
    viewIO.observe(node);
    viewed.add(node);
  }
  return node._view === "out";
}

/**
 * 一整片內容換掉（字盒換花色、搜尋、換時代；卡冊換排序、找牌；日誌篩選；作品分輯）：舊的那一片不要一格不見。
 * 重畫之前 const g = ghostOut(container, ".card", { key })，重畫完 g.done()：
 * 畫面上看得到的舊項目各複製一份蓋在原位，淡出、往下沉一點；新的照原本的方式進場（發牌、淡入、滑過去）。
 * 兩層疊著就是交叉淡化。以前舊的一格全不見、畫面空一下，新的才發進來（2026-11-21 專案主：切換不能生硬）。
 *
 * - key(node)：同一項的識別（牌名）。重畫後同一項還在原位：不做殘影（新舊一樣，疊了看不出來，省事）。
 * - onlyGone：只替這次被拿掉的做殘影（卡冊：留下來的牌自己會滑到新位置，不能再多一份舊的）。
 * - after：重畫後找「還在不在」用的選擇器（預設同 selector）。疊印台：影子牌被收成正式的牌，換了 class 但還在。
 * - 殘影放在一層 position: fixed 的殼裡，殼掛在 container 後面（同一個父層：靠祖先選擇器的樣式照樣套到），
 *   殼的 class 跟 container 一樣但沒有 id、加 inert：程式和測試用 #id 找的、用 container.querySelector 找的都找不到殘影。
 *   殼裁成 container 在畫面上真的看得到的那一塊（捲動盒、視窗），殘影不會畫到框外。
 */
// 殘影淡出的時間：比進場短，新舊疊在一起的時間短，不會看起來兩層打架。
const GHOST_MS = 160;
export function ghostOut(container, selector, { key = null, onlyGone = false, max = 48, after = null } = {}) {
  const none = { done() {} };
  if (!container || !container.isConnected || !container.parentNode || reducedMotion() || "booting" in document.documentElement.dataset) return none;
  const clip = shownRect(container);
  if (!clip) return none;
  const items = [];
  for (const n of container.querySelectorAll(selector)) {
    const r = n.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom <= clip.top || r.top >= clip.bottom || r.right <= clip.left || r.left >= clip.right) continue;
    items.push({ n, r, k: key ? key(n) : null });
    if (items.length >= max) break;
  }
  if (!items.length) return none;
  // 現在就複製（重畫之後舊的節點可能被改掉、拿掉）。
  for (const it of items) it.c = ghostClone(it.n);
  return {
    done() {
      if (!container.isConnected || !container.parentNode) return;
      let now = null;
      if (key) {
        now = new Map();
        for (const n of container.querySelectorAll(after || selector)) now.set(key(n), n);
      }
      const keep = items.filter((it) => {
        if (!now) return true;
        const n = now.get(it.k);
        if (!n) return true;
        if (onlyGone) return false;
        const r = n.getBoundingClientRect();
        return Math.abs(r.left - it.r.left) > 1 || Math.abs(r.top - it.r.top) > 1 || Math.abs(r.width - it.r.width) > 1;
      });
      if (!keep.length) return;
      const shell = document.createElement(container.tagName === "UL" || container.tagName === "OL" ? "div" : container.tagName);
      shell.className = container.className;
      shell.classList.add("ghost-layer");
      shell.setAttribute("aria-hidden", "true");
      shell.inert = true;
      Object.assign(shell.style, { position: "fixed", left: clip.left + "px", top: clip.top + "px", width: clip.right - clip.left + "px", height: clip.bottom - clip.top + "px", margin: "0", padding: "0", border: "0", overflow: "hidden", pointerEvents: "none", display: "block", zIndex: "1", background: "none", boxShadow: "none", transform: "none", contain: "layout paint" });
      container.after(shell);
      // 祖先有 transform／filter 時 fixed 是對它定位：量一下實際落在哪，差多少補多少。
      const at = shell.getBoundingClientRect();
      const fx = clip.left - at.left;
      const fy = clip.top - at.top;
      if (Math.abs(fx) > 0.5 || Math.abs(fy) > 0.5) {
        shell.style.left = clip.left + fx + "px";
        shell.style.top = clip.top + fy + "px";
      }
      for (const it of keep) {
        // 量到的位置已經含原本的 transform／translate：複本的位移歸零，才會落在原位。
        Object.assign(it.c.style, { position: "absolute", left: it.r.left - clip.left + "px", top: it.r.top - clip.top + "px", width: it.r.width + "px", height: it.r.height + "px", margin: "0", boxSizing: "border-box", transform: "none", translate: "none", scale: "none", rotate: "none" });
        shell.append(it.c);
      }
      const anims = keep.map((it, i) =>
        trackMotion(
          it.c.animate(
            [
              { opacity: 1, transform: "none" },
              { opacity: 0, transform: "translateY(6px) scale(0.98)" },
            ],
            { duration: GHOST_MS, delay: Math.min(i, 8) * 6, easing: css(CURVE.exit), fill: "forwards" }
          )
        )
      );
      let gone = false;
      const end = () => {
        if (gone) return;
        gone = true;
        dropAnimated(shell);
      };
      Promise.all(anims.map((a) => a.finished.catch(() => {}))).then(end);
      setTimeout(end, GHOST_MS + 8 * 6 + 200);
    },
  };
}

/** container 在畫面上真的看得到的那一塊：跟視窗、每一層會裁切的祖先（捲動盒）取交集。看不到就回 null。 */
function shownRect(node) {
  const r = node.getBoundingClientRect();
  let left = Math.max(0, r.left);
  let top = Math.max(0, r.top);
  let right = Math.min(innerWidth, r.right);
  let bottom = Math.min(innerHeight, r.bottom);
  for (let p = node.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (cs.overflowX === "visible" && cs.overflowY === "visible") continue;
    const pr = p.getBoundingClientRect();
    left = Math.max(left, pr.left);
    top = Math.max(top, pr.top);
    right = Math.min(right, pr.right);
    bottom = Math.min(bottom, pr.bottom);
  }
  return right - left > 1 && bottom - top > 1 ? { left, top, right, bottom } : null;
}

/** 殘影用的複本：拿掉 id、data-tag、data-id（不讓程式、測試把它當成真的那張），圖立刻要、動畫不重播。 */
function ghostClone(node) {
  const c = node.cloneNode(true);
  for (const n of [c, ...c.querySelectorAll("*")]) {
    n.removeAttribute("id");
    // 程式、測試用 data-tag／data-id 找那一張：殘影改名，找不到它。
    for (const k of ["tag", "id"]) {
      if (!n.dataset || !(k in n.dataset)) continue;
      n.dataset["ghost" + k[0].toUpperCase() + k.slice(1)] = n.dataset[k];
      delete n.dataset[k];
    }
    if (n.tagName === "IMG") {
      n.loading = "eager";
      // 殘影第一格就要有圖：複製來的 decoding="async" 可能先畫一格空白再淡出（看起來閃一下）。
      // 這張圖原本就在畫面上、解碼過了，同步拿不花時間。
      n.decoding = "sync";
    }
  }
  c.classList.add("ghost-item");
  return c;
}

/** 一個東西進場：從上面一點浮下來。 */
export function enter(node, { delay = 0 } = {}) {
  if (!node || reducedMotion()) return;
  trackMotion(
    node.animate(
      [
        { transform: "translateY(-12px) scale(0.97)", opacity: 0 },
        { transform: "none", opacity: 1 },
      ],
      { duration: DUR.long, delay, easing: css(CURVE.out), fill: "backwards" }
    )
  );
}

/** 按鈕自己說「好了」：字換成 done 一下子再換回來（複製、存檔這種看不到結果的動作）。 */
export function confirmButton(btn, done = "已複製", ms = 1400) {
  if (!btn) return;
  if (!btn.dataset.label) btn.dataset.label = btn.textContent;
  btn.textContent = done;
  btn.classList.add("is-confirmed");
  clearTimeout(btn._confirmTimer);
  btn._confirmTimer = setTimeout(() => {
    btn.textContent = btn.dataset.label;
    btn.classList.remove("is-confirmed");
  }, ms);
}

/** object-position 換成 0～1 的比例（50% 22% → [0.5, 0.22]）；讀不懂的當置中。 */
function objectPos(img) {
  const word = { left: 0, top: 0, center: 0.5, right: 1, bottom: 1 };
  const parts = (img ? getComputedStyle(img).objectPosition : "").split(/\s+/);
  return [0, 1].map((i) => {
    const v = parts[i] || "";
    if (v in word) return word[v];
    return v.endsWith("%") ? Math.min(1, Math.max(0, parseFloat(v) / 100)) : 0.5;
  });
}

/**
 * 牌飛進詳情大圖（FLIP）的起點 keyframe。格子裡的牌只露出插畫中間一段（object-fit: cover），
 * 詳情是整張圖：長、寬各縮各的會把整張擠扁再彈開，人多的圖（6人以上女性、3個女性）看起來像在抖。
 * 這裡等比縮放，再用 clip-path 只露出格子裡看得到的那段；落地時裁切框打開成整張。
 * img 是格子裡那張插畫，照它的 object-position 決定裁哪邊。終點用 cropFlipEnd。
 * shown：牌只露出一部分（被捲動的框切掉一截，shownRect 量的）：裁切框再往內縮到看得到的那塊。
 */
export function cropFlipStart(from, to, img = null, shown = null) {
  const s = Math.max(from.width / to.width, from.height / to.height);
  const ex = Math.max(0, to.width - from.width / s);
  const ey = Math.max(0, to.height - from.height / s);
  const [px, py] = objectPos(img);
  const l = ex * px;
  const t = ey * py;
  const cut = (v) => Math.max(0, v) / s;
  const [ct, cr, cb, cl] = shown ? [cut(shown.top - from.top), cut(from.right - shown.right), cut(from.bottom - shown.bottom), cut(shown.left - from.left)] : [0, 0, 0, 0];
  return {
    transform: `translate(${(from.left - to.left - l * s).toFixed(1)}px, ${(from.top - to.top - t * s).toFixed(1)}px) scale(${s.toFixed(4)})`,
    clipPath: `inset(${(t + ct).toFixed(1)}px ${(ex - l + cr).toFixed(1)}px ${(ey - t + cb).toFixed(1)}px ${(l + cl).toFixed(1)}px round ${(6 / s).toFixed(1)}px)`,
  };
}

/**
 * 詳情關掉（ui.js 的 close() 發 sheet-close）時演最後登記的那一段：sheetEl._detailBack。
 * 換牌時 detailFlight 會蓋掉它；換過去的那張沒有飛（找不到來源），舊的那段量到的大圖已經不在視窗裡，自己不演。
 * 按底部按鈕關的（放進合成池、丟廢字簍、加偏好……）不演：那些自己把牌飛去別的地方，或本來就只是收起來。
 * 一個視窗只接一次。
 */
function armDetailBack(sheetEl) {
  if (sheetEl._detailBackArmed) return;
  sheetEl._detailBackArmed = true;
  let acted = false;
  // capture：比按鈕自己的 onclick 早。同一輪事件結束就清掉：之後才關的（帶入相關牌的小面板）照常縮回去。
  sheetEl.addEventListener(
    "click",
    (e) => {
      if (!e.target.closest?.(".sheet-foot")) return;
      acted = true;
      setTimeout(() => (acted = false));
    },
    true
  );
  sheetEl.addEventListener("sheet-close", () => sheetEl._detailBack?.(acted), { once: true });
}

/**
 * 關詳情：大圖縮回打開它的那張牌（detailFlight 倒過來）。來源先用當初點的那張；它被拿掉、藏起來了，
 * 再問 back()（重畫過的格子裡同一張牌）。來源不在畫面上、被捲動框切掉一大半，或大圖已經捲出視窗：不飛，照舊只淡掉。
 * 真的牌不藏：它一直在遮罩底下看得到，藏了會閃一下。複製品落地前一小段淡掉，交回底下那張（份量、池中章在真牌上）。
 */
function detailBack(sheetEl, dst, src, back) {
  if (reducedMotion() || !dst.isConnected || !sheetEl.contains(dst)) return;
  const usable = (n) => n?.isConnected && !sheetEl.contains(n) && n.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false;
  const node = usable(src) ? src : back?.();
  if (!usable(node)) return;
  const art = node.querySelector?.(".card-art") || node;
  const from = art.getBoundingClientRect();
  const shown = shownRect(art);
  if (!from.width || !from.height || !shown || (shown.right - shown.left) * (shown.bottom - shown.top) < from.width * from.height * 0.5) return;
  const to = dst.getBoundingClientRect();
  const seen = shownRect(dst);
  if (!to.width || !seen) return;
  const f = cloneCard(art);
  for (const n of f.querySelectorAll(".card-w, .card-flag")) n.remove();
  Object.assign(f.style, { position: "fixed", left: to.left + "px", top: to.top + "px", width: to.width + "px", height: to.height + "px", margin: "0", zIndex: "200", pointerEvents: "none", overflow: "hidden", borderRadius: "6px", transformOrigin: "0 0", willChange: "transform" });
  document.body.append(f);
  dst.style.visibility = "hidden";
  // 起點是大圖在視窗裡露出來的那塊（捲到一半只露出下半張，就從下半張開始收）。
  const start = {
    transform: "none",
    clipPath: `inset(${(seen.top - to.top).toFixed(1)}px ${(to.right - seen.right).toFixed(1)}px ${(to.bottom - seen.bottom).toFixed(1)}px ${(seen.left - to.left).toFixed(1)}px round 6px)`,
  };
  const reach = Math.hypot(from.left + from.width / 2 - (to.left + to.width / 2), from.top + from.height / 2 - (to.top + to.height / 2)) + Math.abs(to.height - from.height);
  // 收回去比打開快一成；travel 曲線：從靜止起步、大半段在減速，輕輕落回格子裡。
  const ms = Math.round(travelTime(reach) * 0.9);
  const fade = Math.min(DUR.micro, Math.round(ms / 4));
  const anim = trackMotion(f.animate([start, cropFlipStart(from, to, node.querySelector?.(".card-art img") || null, shown)], { id: "detail-return", duration: ms, easing: css(CURVE.travel), fill: "forwards" }));
  trackMotion(f.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fade, delay: ms - fade, easing: "linear", fill: "forwards" }));
  const done = () => dropAnimated(f);
  anim.onfinish = done;
  // 保險：分頁在背景時動畫不跑，回來不要留一張複製品蓋著。
  setTimeout(done, ms + 400);
}

/**
 * 打開（或同一個視窗換成）某張牌的詳情：圖從點的那張牌飛進詳情的大圖。
 * 分兩步：detailFlight(來源牌) 趁牌還在畫面上量位置、做好複製品；回傳的函式在詳情畫好後叫，
 * 量落點、飛過去。同一個視窗換牌時，被點的小牌會跟著舊內容拿掉，所以一定要先量。
 * 落點量的是視窗動畫（進場、長高）播完的位置。字盒（app.js）、卡冊（book.js）共用。
 * 關詳情時大圖縮回來源那張（detailBack）；還在飛進來就原路倒回去。
 * back：來源被拿掉、藏起來時（格子重畫過）重新找同一張牌的函式；沒有就只認當初點的那張。
 */
export function detailFlight(src, { back = null } = {}) {
  if (!src || reducedMotion()) return null;
  const art = src.querySelector?.(".card-art") || src;
  const from = art.getBoundingClientRect();
  if (!from.width || from.bottom < 0 || from.top > innerHeight) return null;
  const img = src.querySelector?.(".card-art img") || null;
  const f = cloneCard(art);
  // 牌上的小標（右下角的份量、池中／封鎖章）是貼在牌面上的，不是圖：複製品不要帶，不然跟著圖一起放大、
  // 落地才消失（2026-11-28 專案主：從合成池點開，右下角的份量跟著放大然後不見）。
  for (const n of f.querySelectorAll(".card-w, .card-flag")) n.remove();
  return (sheetEl) => {
    sheetEl?._detailCancel?.();
    const dst = sheetEl?.querySelector(".detail-art, .detail > .card");
    if (!dst) return;
    const savedAnims = sheetEl.getAnimations().map((a) => [a, a.currentTime, a.effect?.getComputedTiming?.().endTime]);
    for (const [a, , end] of savedAnims) {
      if (Number.isFinite(end)) a.currentTime = end;
    }
    const to = dst.getBoundingClientRect();
    for (const [a, saved, end] of savedAnims) {
      if (Number.isFinite(end) && saved !== null) a.currentTime = saved;
    }
    if (!to.width) return;
    // 複製品直接放在落點、用落點的大小，從起點「縮放＋位移」過去（FLIP）：transform 交給合成器，
    // 主執行緒忙也不掉格；用大的尺寸往小的縮，圖不會在放大途中糊掉。
    Object.assign(f.style, { position: "fixed", left: to.left + "px", top: to.top + "px", width: to.width + "px", height: to.height + "px", margin: "0", zIndex: "200", pointerEvents: "none", overflow: "hidden", borderRadius: "6px", transformOrigin: "0 0", willChange: "transform" });
    document.body.append(f);
    dst.style.visibility = "hidden";
    // 等比縮放＋裁切框打開（cropFlipStart）：長寬各縮各的會把多人的圖擠扁再彈開。
    const anim = trackMotion(f.animate([cropFlipStart(from, to, img), cropFlipEnd], { duration: DUR.long, easing: css(CURVE.out), fill: "forwards" }));
    let landed = false;
    const land = () => {
      if (landed) return;
      landed = true;
      clearTimeout(fallback);
      dropAnimated(f);
      dst.style.visibility = "";
      if (sheetEl._detailCancel === land) sheetEl._detailCancel = null;
    };
    anim.onfinish = land;
    const fallback = setTimeout(land, 700);
    sheetEl._detailCancel = land;
    armDetailBack(sheetEl);
    sheetEl._detailBack = (acted) => {
      clearTimeout(fallback);
      if (acted || reducedMotion() || !sheetEl.contains(dst)) return land();
      // 還在飛進來就關：原路倒回去（倒帶的時間跟已經飛了多久一樣）。
      if (f.isConnected && anim.playState === "running" && src.isConnected && shownRect(src)) {
        const revTimer = setTimeout(() => dropAnimated(f), DUR.long + 300);
        anim.onfinish = () => {
          clearTimeout(revTimer);
          dropAnimated(f);
        };
        anim.reverse();
        return;
      }
      if (f.isConnected) land();
      detailBack(sheetEl, dst, src, back);
    };
  };
}

export const cropFlipEnd = { transform: "none", clipPath: "inset(0px 0px 0px 0px round 6px)" };
