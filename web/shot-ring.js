/**
 * 畫的時候沿著畫框走一圈的光（成品牆，app.js paintShot）。
 *
 * 以前是一塊 conic-gradient，角度寫在 --ring-p 上補間：每一格都要重畫整圈（2026-12-24 量：生圖中每秒重畫 125 次，
 * 正好是顯示卡最忙的時候），而且一步補一截，看起來一頓一頓。
 * 現在是兩個半圈加一個亮點，畫好就不變，只轉它們（transform），交給合成器；中間用遮罩挖空，只露出外框那 2px。
 *
 * 光不追在百分比後面：量前幾步各隔多久，用同樣的速度先往下一步走。步數準時到的話，光剛好走到那裡；
 * 卡住的話最多超前一步，停在那裡等。
 */
import { CURVE, DUR, css, dropAnimated, reducedMotion, settle } from "./motion.js";

const states = new WeakMap(); // 光圈 → { from, to, t0, ms, seen, at, gap, anims }
const MAX_GAP = 15000;

const clamp = (n) => Math.min(1, Math.max(0, n));
// 右半圈管 0～50%，左半圈管 50～100%：-180° 整片躲在另一半（被裁掉），0° 剛好蓋滿自己這一半。
const turn = {
  right: (p) => -180 + 360 * Math.min(p, 0.5),
  left: (p) => -180 + 360 * Math.max(0, p - 0.5),
  head: (p) => 360 * p,
};
const rotate = (deg) => `rotate(${deg.toFixed(2)}deg)`;

function build(shot) {
  const span = (cls, child) => {
    const n = document.createElement("span");
    n.className = cls;
    if (child) n.append(child);
    return n;
  };
  const ring = span("shot-ring");
  ring.setAttribute("aria-hidden", "true");
  const right = span("sr-fill");
  const left = span("sr-fill");
  const head = span("sr-head");
  ring.append(span("sr-half is-right", right), span("sr-half is-left", left), head);
  // 轉起來要蓋得到四個角：邊長是畫框的對角線。
  const w = shot.width || 1;
  ring.style.setProperty("--diag", `${((Math.hypot(w, shot.height || w) / w) * 100).toFixed(2)}cqi`);
  states.set(ring, { from: 0, to: 0, t0: 0, ms: 0, seen: 0, at: 0, gap: 0, anims: [], parts: { right, left, head } });
  return ring;
}

/** 光現在走到哪（勻速，自己算，不必去讀畫面）。 */
function where(s, now) {
  return s.ms ? s.from + (s.to - s.from) * Math.min(1, (now - s.t0) / s.ms) : s.to;
}

function run(s, to, ms, now) {
  const from = where(s, now);
  const old = s.anims;
  Object.assign(s, { from, to, t0: now, ms, anims: [] });
  for (const [name, node] of Object.entries(s.parts)) {
    node.style.transform = rotate(turn[name](to));
    if (!ms || from === to) continue;
    const frames = [{ transform: rotate(turn[name](from)) }, { transform: rotate(turn[name](to)) }];
    // 這一段跨過正下方：右半圈先走完，左半圈才開始。
    if ((from - 0.5) * (to - 0.5) < 0) frames.splice(1, 0, { transform: rotate(turn[name](0.5)), offset: (0.5 - from) / (to - from) });
    s.anims.push(node.animate(frames, { duration: ms, easing: "linear" }));
  }
  for (const a of old) a.cancel();
}

/** 有新的進度。同一步的預覽圖也會叫到這裡：進度沒變就不動。 */
export function paintRing(frame, shot) {
  const p = clamp(shot.progress || 0);
  let ring = frame.querySelector(":scope > .shot-ring:not(.is-done)");
  if (!ring) {
    if (!p) return; // 還沒開始走步數：先不要有光
    ring = build(shot);
    frame.append(ring);
    // 中途才看到的（重新整理接回來、捲回來重建）：直接從那裡開始，不從頭掃一遍。
    if (p > 0.15) states.get(ring).to = p;
    if (!reducedMotion()) ring.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.medium, easing: css(CURVE.out) });
  }
  const s = states.get(ring);
  if (!s || s.seen === p) return;
  const now = performance.now();
  const step = p - s.seen;
  if (reducedMotion()) {
    run(s, p, 0, now);
  } else if (step < 0 || !s.at) {
    // 第一步，或換了一段從頭數（Hires 第二段）：還不知道一步多久，先走到那裡。
    s.gap = 0;
    run(s, p, DUR.medium, now);
  } else {
    const gap = Math.min(MAX_GAP, now - s.at);
    s.gap = s.gap ? s.gap * 0.5 + gap * 0.5 : gap;
    run(s, clamp(p + step), Math.max(DUR.micro, s.gap), now);
  }
  s.seen = p;
  s.at = now;
}

/** 不畫了：印好的把最後一小段走完、整圈淡掉；印壞、取消的直接淡掉。 */
export function endRing(frame, done) {
  const ring = frame.querySelector(":scope > .shot-ring:not(.is-done)");
  if (!ring) return;
  const s = states.get(ring);
  ring.classList.add("is-done");
  if (!s || reducedMotion() || document.hidden) return void dropAnimated(ring);
  if (done) run(s, 1, DUR.short, performance.now());
  const fade = ring.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.long, delay: done ? DUR.short : 0, easing: css(CURVE.out), fill: "forwards" });
  settle(fade).then(() => dropAnimated(ring));
}
