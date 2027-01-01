/* 補牌解析的動作。走法、時間、曲線照墨池主頁（motion.js、drag.js、app.js 的 flyInto／liftOut），只多了水。
 * 按鈕的墨暈、分段鈕的滑塊由 motion.js 的 initMotion 管，這裡不做。
 *
 * 共同的規矩：
 * - 狀態先寫好、動畫只是補過程：每個函式一回來，DOM 就已經是最後的樣子，動畫中途拿掉也不會錯。
 * - 只動 translate／rotate／scale／opacity（switchView 多一個 clip-path）；演完不留動畫、不留元素、不留行內樣式。
 * - 打斷：從畫面上現在的位置（水還帶著現在的速度）接著走，不跳回起點。
 * - 減少動態，或 <html data-motion> 是 light／minimal／off：直接到最後的樣子。 */

import { CURVE, DUR, css, dropAnimated as drop, lightMotion as calm } from "./motion.js";

export { calm };
export const EASE = Object.fromEntries(Object.entries(CURVE).map(([k, c]) => [k, css(c)]));

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const mid = (r) => [r.left + r.width / 2, r.top + r.height / 2];
const onScreen = (r) => r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;

/** 一律補 backwards：瀏覽器偶爾把起點排在這一格之後，那一格會先露出終點（web6/motion.js 開頭那個坑）。 */
const play = (node, frames, opts) => node.animate(frames, { fill: "backwards", ...opts });

/** 演的時候才有的一層（position: fixed、不吃滑鼠），演完由叫的人 drop。 */
function layer(rect = null, z = 80) {
  const box = document.createElement("div");
  box.className = "mo-layer";
  box.ariaHidden = "true";
  box.inert = true;
  box.style.zIndex = String(z);
  if (rect) box.style.cssText += `;inset:auto;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
  document.body.append(box);
  return box;
}

/* ---------- 水 ----------
 * 水位是彈簧：漲的時候鬆一點（衝過頭 3～6%、晃兩下才平），退的時候剛好不過頭（慢慢起步、一路沉到底，牆上留一道水痕淡掉）。
 * 位置和速度都算得出來，所以中途換目標會從現在的高度、帶著現在的速度接著走。
 * 演的是 ::before／::after 的 translate／rotate：顯示卡自己合成，主執行緒不用每格重算、牌不用重畫。 */
const RISE = { w: 9.4, z: 0.6 };
const FALL = { w: 8, z: 1 };
const WATER_MS = 920;
const FRAMES = 16;
const ROCK = (Math.PI * 2) / 0.56; // 晃一個來回 0.56 秒
const CALM_IN = 0.26; // 晃動每 0.26 秒剩三分之一
const BODY = 100 / 1.12; // 水體高 112%：往上衝過頭時底下不會露空

const level = ({ x, v, to, spring: { w, z } }, t) => {
  const d = x - to;
  if (z >= 1) return to + (d + (v + w * d) * t) * Math.exp(-w * t);
  const wd = w * Math.sqrt(1 - z * z);
  return to + Math.exp(-z * w * t) * (d * Math.cos(wd * t) + ((v + z * w * d) / wd) * Math.sin(wd * t));
};
const tilt = ({ tilt0, amp }, t) => Math.exp(-t / CALM_IN) * (tilt0 * Math.cos(ROCK * t) + amp * Math.sin(ROCK * t));

const flowing = new WeakMap(); // 水 → 正在演的那一段
let pending = null; // 這一輪叫到的：一起量、一起開始

const waterOf = (node) => (node?.classList?.contains("water") ? node : node?.querySelector?.(".water"));

function snapshot(run) {
  const t = Math.max(0, (run.anims[0].currentTime ?? 0) - run.delay) / 1000;
  const x = level(run, t);
  return { x, v: (level(run, t + 0.004) - x) / 0.004, tilt0: tilt(run, t), moving: true };
}

/** 牌上的池水從 from 到 to（0–1）。card 是牌，或直接給 .water。--p 馬上就是 to。 */
export function water(card, from, to) {
  const el = waterOf(card);
  if (!el) return;
  to = clamp(+to || 0);
  const run = flowing.get(el);
  const waiting = pending?.get(el);
  if (run && !waiting && run.to === to && !calm()) return; // 已經在往那裡走
  const now = waiting || (run ? snapshot(run) : { x: clamp(+(from ?? el.style.getPropertyValue("--p")) || 0), v: 0, tilt0: 0 });
  el.style.setProperty("--p", String(to));
  if (calm()) {
    pending?.delete(el);
    return stopWater(el);
  }
  if (!pending) {
    pending = new Map();
    queueMicrotask(pour); // 同一輪一起排，還沒畫到畫面上
  }
  pending.set(el, now);
}

function stopWater(el) {
  const run = flowing.get(el);
  flowing.delete(el);
  for (const a of run?.anims || []) a.cancel();
}

function pour() {
  const jobs = pending;
  pending = null;
  const seen = [...jobs].map(([el, now]) => [el, now, el.getBoundingClientRect()]);
  let i = 0;
  for (const [el, now, r] of seen) {
    stopWater(el);
    const to = +el.style.getPropertyValue("--p");
    if (!onScreen(r) || (Math.abs(now.x - to) < 0.002 && !now.moving)) continue;
    // 一張接一張晚一點：一排牌的水像同一道浪從左邊推過去。正在動的不等，不然會停一下。
    flow(el, now, to, r, now.moving ? 0 : Math.min(i++ * 12, 240), i % 2 ? 1 : -1);
  }
}

function flow(el, now, to, r, delay, side) {
  const gap = to - now.x;
  const up = gap >= 0;
  // 晃多大用 px 想（邊緣上下 1～6px），再換成角度：大張小張的水看起來一樣重。
  const px = clamp(Math.abs(gap) * 13, 1, 6) * (up ? 1 : 0.4) * Math.min(1, r.width / 88);
  const amp = Math.abs(gap) < 0.012 ? 0 : (side * Math.atan(px / (r.width / 2 || 1)) * 180) / Math.PI;
  const run = { ...now, to, amp, delay, spring: up ? RISE : FALL };
  const crest = Math.min(1, Math.abs(gap) * 2.6) * 0.85;
  const [body, wave] = [[], []];
  for (let k = 0; k <= FRAMES; k++) {
    const u = k / FRAMES;
    const t = (u * WATER_MS) / 1000;
    const x = k === FRAMES ? to : level(run, t);
    const deg = k === FRAMES ? 0 : tilt(run, t);
    body.push({ translate: `0 ${((1 - x) * BODY).toFixed(3)}%`, rotate: `${deg.toFixed(3)}deg` });
    // 浪頭坐在水面上（自己的高度是牌的 9%），橫著推過去、越來越矮。
    if (up) {
      const h = crest * Math.sin(Math.PI * Math.min(1, u * 1.04) ** 0.42) * (1 - u) ** 0.6;
      wave.push({ translate: `${(side * (u ** 0.7 - 0.5) * 34).toFixed(2)}% ${((1 - x) / 0.09 - 1) * 100}%`, rotate: `${deg.toFixed(3)}deg`, scale: `1 ${Math.max(0.01, h).toFixed(3)}`, opacity: Math.min(1, h * 5) });
    }
  }
  const opts = { duration: WATER_MS, delay, easing: "linear" };
  run.anims = [play(el, body, { ...opts, pseudoElement: "::before" })];
  if (up && crest > 0.06) run.anims.push(play(el, wave, { ...opts, pseudoElement: "::after" }));
  else if (!up && -gap > 0.05) {
    // 退水：舊水位留一道濕的痕跡，慢慢淡掉。
    const y = ((1 - now.x) / 0.09 - 1) * 100;
    run.anims.push(play(el, [{ translate: `0 ${y}%`, scale: "1 .34", opacity: 0.75 }, { translate: `0 ${y + 14}%`, scale: "1 .12", opacity: 0 }], { duration: 640, delay, easing: EASE.out, pseudoElement: "::after" }));
  }
  flowing.set(el, run);
  run.anims[0].onfinish = () => flowing.get(el) === run && flowing.delete(el);
}

/** 水位不變，只晃一下（抽牌的水光經過）。 */
function rock(card, delay, power, duration = 620) {
  const el = waterOf(card);
  if (!el || flowing.has(el)) return null;
  const deg = (Math.atan((3.4 * power) / ((card.offsetWidth || 88) / 2)) * 180) / Math.PI;
  const frames = Array.from({ length: 13 }, (_, k) => ({ rotate: `${k === 12 ? 0 : (deg * Math.exp(-k / 4.5) * Math.sin((k / 12) * Math.PI * 4)).toFixed(3)}deg` }));
  return play(el, frames, { duration, delay, easing: "linear", pseudoElement: "::before" });
}

/* ---------- 重排 ---------- */
const sliding = new WeakMap();
const GHOSTS = 24;
const LEAVE = 160; // 走的比來的快，新舊疊在一起的時間短（主頁的 ghostOut 同一個數字）

/** 這一塊在畫面上真的看得到的範圍：走的牌的影子不畫到框外。 */
function shown(node) {
  let [l, t, r, b] = [0, 0, innerWidth, innerHeight];
  for (let n = node; n && n !== document.body; n = n.parentElement) {
    const s = getComputedStyle(n);
    if (s.overflowX === "visible" && s.overflowY === "visible") continue;
    const box = n.getBoundingClientRect();
    if (s.overflowX !== "visible") [l, r] = [Math.max(l, box.left), Math.min(r, box.right)];
    if (s.overflowY !== "visible") [t, b] = [Math.max(t, box.top), Math.min(b, box.bottom)];
  }
  return { left: l, top: t, width: Math.max(0, r - l), height: Math.max(0, b - t), right: r, bottom: b };
}

/** 一起移動的單位：牌加上只屬於它的外殼（.cell 的比例和說明、.pool-slot 的 ×）。 */
function unitOf(card, box) {
  const up = card.parentElement;
  return up && up !== box && box.contains(up) && up.querySelectorAll(".card").length === 1 ? up : card;
}
const taken = new WeakSet(); // 已經由影子帶走的牌（拿出池子、被抽中）：重排時不要再沉一次
function takeAway(card) {
  taken.add(card);
  setTimeout(() => taken.delete(card), 60); // 拿掉它的那次重畫就在同一輪
}

/** 牌重排。apply() 同步改好 DOM：留下的滑到新位置，新來的浮上來，走的沉下去。
 *  認人：data-tag，沒有就看是不是同一個節點。牌的外殼（比例、說明、×）跟著牌走。
 *  不是牌、也要跟著滑的（花色標題）加 data-mo="名字"。
 *  容器可以是外面那一整塊：新的一排在 apply() 裡才長出來，也找得到。 */
export function reorder(containers, apply) {
  const boxes = (containers?.nodeType ? [containers] : [...(containers || [])]).filter(Boolean);
  const list = () => {
    const map = new Map();
    for (const box of boxes) {
      if (!box.isConnected) continue;
      const put = (k, n, card) => {
        while (map.has(k)) k = `${typeof k === "string" ? k : "?"}+`; // 同一張牌出現兩次：照順序配對
        map.set(k, { n, card, box });
      };
      const used = new Set();
      for (const c of box.querySelectorAll(".card")) {
        const n = unitOf(c, box);
        used.add(n);
        put(c.dataset.tag || c, n, c);
      }
      for (const n of box.querySelectorAll("[data-mo]")) if (!used.has(n) && !n.querySelector(".card") && !n.closest(".card")) put(`mo:${n.dataset.mo}`, n, null);
    }
    return map;
  };
  if (calm()) {
    for (const { n } of list().values()) sliding.get(n)?.cancel();
    return apply();
  }
  const was = list();
  for (const it of was.values()) {
    it.r = (it.card || it.n).getBoundingClientRect(); // 量牌、不量外殼：一排只剩一張時外殼會變大
    it.u = it.n === it.card ? it.r : it.n.getBoundingClientRect();
    it.o = sliding.has(it.n) ? +getComputedStyle(it.n).opacity : 1; // 還在浮上來的，從現在的濃淡接著
  }
  // 走的牌的影子裁在它原本那一排看得到的範圍裡（橫捲的排不會露出來）。
  const clips = new Map();
  for (const it of was.values()) {
    const row = it.n.parentElement;
    if (!clips.has(row)) clips.set(row, shown(row));
    it.clip = clips.get(row);
  }
  const result = apply();

  const now = list();
  for (const { n } of now.values()) sliding.get(n)?.cancel(); // 收掉還在滑的，量到的才是真的落點
  for (const it of now.values()) it.r = (it.card || it.n).getBoundingClientRect();

  // 走的：複製一張留在原地往下沉。先做（牌的圖還在），一次最多 24 張。
  const shells = new Map();
  let gone = 0;
  for (const [k, { n, card, u: r, o, clip }] of was) {
    if (now.has(k) || n.isConnected || gone >= GHOSTS || !card || taken.has(card)) continue;
    if (r.right <= clip.left || r.left >= clip.right || r.bottom <= clip.top || r.top >= clip.bottom) continue;
    if (!shells.has(clip)) shells.set(clip, layer(clip, 1));
    const ghost = copy(n);
    ghost.style.cssText += `;position:absolute;left:${r.left - clip.left}px;top:${r.top - clip.top}px;width:${r.width}px;height:${r.height}px;margin:0;transform:none;translate:none;transition:none;--card-w:${card.offsetWidth || r.width}px`;
    shells.get(clip).append(ghost);
    play(ghost, [{ opacity: o, translate: "0 0", scale: "1" }, { opacity: 0, translate: "0 14px", scale: ".97" }], { duration: LEAVE, delay: Math.min(gone, 8) * 6, easing: EASE.exit, fill: "both" });
    gone += 1;
  }
  for (const shell of shells.values()) setTimeout(drop, LEAVE + 60, shell);

  let fresh = 0;
  for (const [k, { n, r }] of now) {
    const from = was.get(k);
    if (!onScreen(r) && !(from && onScreen(from.r))) continue;
    let a;
    if (!from && seated && n.contains(now.get(k).card) && now.get(k).card.dataset.tag === seated.tag) {
      seated.done(now.get(k).card); // 剛抽中、影子就停在這裡：直接接手，不要再浮一次
      continue;
    }
    if (from) {
      const [dx, dy] = [from.r.left - r.left, from.r.top - r.top];
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && from.o > 0.99) continue;
      a = play(n, [{ translate: `${dx}px ${dy}px`, opacity: from.o }, { translate: "0 0", opacity: 1 }], { duration: DUR.long, easing: EASE.out });
    } else {
      a = play(n, [{ opacity: 0, translate: "0 14px" }, { opacity: 1, translate: "0 0" }], { duration: DUR.long, delay: 60 + Math.min(fresh++ * 14, 200), easing: EASE.out });
    }
    sliding.set(n, a);
    a.onfinish = a.oncancel = () => sliding.get(n) === a && sliding.delete(n);
  }
  return result;
}

/* ---------- 飛牌（照 web6/motion.js 的 flight：弧 34px、途中轉 -5°、中段放大 5%、追著落點） ---------- */
function bezier([x1, y1, x2, y2]) {
  const at = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  return (x) => {
    if (x <= 0 || x >= 1) return clamp(x);
    let [lo, hi, t] = [0, 1, x];
    for (let i = 0; i < 24; i++) {
      if (at(x1, x2, t) < x) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return at(y1, y2, t);
  };
}
const travel = bezier(CURVE.travel);
const flights = new Set();
let raf = 0;
function tick(now) {
  raf = 0;
  const cache = new Map(); // 先量完全部落點再畫
  const all = [...flights].map((f) => [f, f.aim(cache)]);
  for (const [f, to] of all) if (flights.has(f)) f.paint(now, to);
  if (flights.size) raf ||= requestAnimationFrame(tick);
}

function copy(card) {
  const g = card.cloneNode(true);
  g.removeAttribute("id");
  g.classList.remove("dropped", "is-landed", "is-home", "is-pressing");
  for (const n of [g, ...g.querySelectorAll("[data-tag],[data-seed],[id]")]) for (const a of ["data-tag", "data-seed", "data-tilt", "id"]) n.removeAttribute(a);
  g.ariaHidden = "true";
  g.inert = true;
  return g;
}

function flight(card, from, target, { tilt: turn = -5, arc = 34, longest = 540, endOpacity = 1, z = 90, land } = {}) {
  const ghost = copy(card);
  ghost.style.cssText += `;position:fixed;left:${from.left}px;top:${from.top}px;width:${from.width}px;margin:0;z-index:${z};pointer-events:none;visibility:visible;opacity:1;transition:none;animation:none;translate:none;rotate:none;scale:none;will-change:transform,opacity;box-shadow:0 1px 0 var(--color-shine) inset,0 15px 25px var(--color-shade);--card-w:${from.width}px`;
  const box = layer(null, z);
  box.append(ghost);
  let last = from;
  const aim = (cache) => {
    const n = typeof target === "function" ? target() : target;
    if (!n?.getBoundingClientRect) return (last = n || last);
    if (!n.isConnected) return last;
    if (!cache?.has(n)) {
      const r = n.getBoundingClientRect();
      cache?.set(n, r);
      if (r.width) last = r;
    }
    return last;
  };
  const to0 = aim();
  const [fx, fy] = mid(from);
  const [tx, ty] = mid(to0);
  const duration = Math.min(longest, Math.round(clamp(280 + Math.hypot(tx - fx, ty - fy) * 0.22, 320, 540)));
  let t0 = null;
  let done = false;
  const f = {
    aim,
    ghost,
    duration,
    paint(now, to) {
      t0 ??= now;
      const p = clamp((now - t0) / duration);
      const e = travel(p);
      const bump = Math.sin(Math.PI * p);
      const [x, y] = mid(to);
      ghost.style.transform = `translate(${((x - fx) * e).toFixed(2)}px, ${((y - fy) * e - arc * bump).toFixed(2)}px) rotate(${(turn * bump).toFixed(2)}deg) scale(${((1 + (to.width / from.width - 1) * e) * (1 + 0.05 * bump)).toFixed(4)})`;
      if (endOpacity < 1) ghost.style.opacity = String(1 + (endOpacity - 1) * Math.max(0, (e - 0.6) / 0.4));
      if (p >= 1) f.finish();
    },
    finish() {
      if (done) return;
      done = true;
      clearTimeout(late);
      flights.delete(f);
      land?.();
      // 真的那張要在同一格接手：影子留到下一次畫之前才拿掉。
      if (f.hold) requestAnimationFrame(() => requestAnimationFrame(() => drop(box)));
      else drop(box);
    },
  };
  const late = setTimeout(() => f.finish(), duration + 300); // 分頁在背景：rAF 不跑，時間到就落地
  flights.add(f);
  raf ||= requestAnimationFrame(tick);
  return f;
}

/** 一圈墨，牌自己的花色（drag.js 的 inkRing，樣式是 card.css 的 .land-ring）。 */
function ring(target) {
  const r = target.getBoundingClientRect();
  if (!r.width) return;
  const n = document.createElement("span");
  n.className = "land-ring";
  n.ariaHidden = "true";
  const d = Math.max(r.width, r.height) * 1.1;
  const [x, y] = mid(r);
  n.style.cssText = `left:${x - d / 2}px;top:${y - d / 2}px;width:${d}px;height:${d}px;--ring:${getComputedStyle(target).getPropertyValue("--suit").trim() || "var(--color-accent)"}`;
  document.body.append(n);
  setTimeout(drop, DUR.xl + 20, n);
}

/** 牌落定：壓一下、散一圈花色的墨。 */
export function landed(el) {
  if (calm() || !el?.isConnected) return;
  play(el, [{ scale: "1.04" }, { scale: ".99" }, { scale: "1" }], { duration: DUR.short, easing: EASE.out });
  ring(el);
}

/** 「池中」章蓋下去：card.css 的 is-stamping。flag 是 .card-flag。 */
export function stamp(flag) {
  if (calm() || !flag) return;
  flag.classList.add("is-stamping");
  setTimeout(() => flag.classList.remove("is-stamping"), DUR.long);
}

const inbound = new WeakMap(); // 還在路上的牌 → 那一趟
let seated = null; // 剛抽中、影子還停在池子裡的那張：{ tag, done }
/** 收掉它（和外殼）還在演的滑動。 */
function rest(node) {
  for (let n = node, k = 0; n && k < 3; n = n.parentElement, k++) sliding.get(n)?.cancel();
}
/** 不算還在滑的那一段，牌最後會在哪。 */
function restRect(node) {
  const r = node.getBoundingClientRect();
  let [dx, dy] = [0, 0];
  for (let n = node, k = 0; n && k < 3; n = n.parentElement, k++) {
    if (!sliding.has(n)) continue;
    const [x, y] = getComputedStyle(n).translate.split(" ").map(parseFloat);
    dx += x || 0;
    dy += y || 0;
  }
  return { left: r.left - dx, top: r.top - dy, right: r.right - dx, bottom: r.bottom - dy, width: r.width, height: r.height };
}

/** 牌從 from 飛進池子。to（池子裡那張）已經在 DOM 裡：先藏著，影子落地才亮。水在路上流掉。 */
export function addCard(from, to) {
  if (!to) return;
  inbound.get(to)?.finish();
  const start = from?.getBoundingClientRect?.();
  if (calm() || !start || !onScreen(start) || !onScreen(to.getBoundingClientRect()) || flights.size >= 12) return;
  const slot = to.closest(".pool-slot") || to; // 主頁：牌和 × 一起藏、落地一起出現
  rest(to);
  slot.style.visibility = "hidden";
  if (!from.closest?.("[data-keep], .lib-grid")) takeAway(from); // 結果裡的那張等一下會被拿掉：它已經飛走了
  const f = flight(waterOf(from) ? from : to, start, to, {
    land: () => {
      inbound.delete(to);
      slot.style.visibility = "";
      if (!slot.getAttribute("style")) slot.removeAttribute("style");
      landed(to);
      const x = slot.querySelector(".pool-x");
      if (x) play(x, [{ opacity: 0, scale: ".6" }, { opacity: 1, scale: "1" }], { duration: DUR.short, delay: 60, easing: EASE.out });
    },
  });
  inbound.set(to, f);
  if (waterOf(f.ghost)) water(f.ghost, undefined, 0);
}

/** 牌拿出池子。el 還在 DOM 時叫，接著就可以拿掉。home（字盒裡那張）看得到就飛回去壓一下，沒有就往左下掉、淡掉。 */
export function removeCard(el, home) {
  if (!el) return;
  inbound.get(el)?.finish();
  const r = el.getBoundingClientRect();
  if (!calm()) takeAway(el);
  if (calm() || !onScreen(r) || flights.size >= 12) return;
  if (home?.isConnected && onScreen(home.getBoundingClientRect())) {
    flight(el, r, home, {
      tilt: 5,
      z: 80,
      land: () => home.isConnected && play(home, [{ transform: "none" }, { transform: "translateY(3px) scale(.96)" }, { transform: "translateY(-1px) scale(1.01)" }, { transform: "none" }], { duration: DUR.medium, easing: EASE.out }),
    });
    return;
  }
  const box = layer();
  const ghost = copy(el);
  ghost.style.cssText += `;position:absolute;left:${r.left}px;top:${r.top}px;width:${r.width}px;margin:0;transition:none;--card-w:${r.width}px`;
  box.append(ghost);
  play(ghost, [{ transform: "none", opacity: 1 }, { transform: "translate(-18px, 26px) rotate(-10deg)", opacity: 0 }], { duration: DUR.long, easing: EASE.in, fill: "both" });
  setTimeout(drop, DUR.long + 20, box);
}

/* ---------- 照比例抽一張 ----------
 * 不是轉盤：所有牌的比例加起來遠超過 100%，54% 的牌也只有約 4% 會中，不能演成「佔一半的格子」。
 * 演的是一道潮水：從左推到右，每張牌都被經過一次、浮一下（常見的牌只多停一點點）；
 * 潮水推到底再退回來，越退越慢，停在抽中的那張；牌浮起來，飛進池子，池面起漣漪。
 * 0–440 潮水　440–760 退回、停下　760–830 浮起　830–1220 飛　～1580 漣漪收完 */
const T = { tide: 440, back: 320, lift: 70, fly: 390, ripple: 340 };
let drawing = null;

export function draw(candidates, chosen, pool) {
  drawing?.end(); // 還在演就再叫一次：上一次直接到結果
  if (calm() || !chosen?.isConnected || !pool?.isConnected || !chosen.offsetWidth) return Promise.resolve();
  return new Promise((resolve) => {
    const [anims, timers, boxes] = [[], [], []];
    let plane = null;
    let ended = false;
    const run = {
      end() {
        if (drawing !== run) return;
        ended = true;
        drawing = null;
        timers.forEach(clearTimeout);
        for (const a of anims) a?.cancel();
        if (plane) (plane.hold = false), plane.finish();
        boxes.forEach(drop);
        resolve();
      },
    };
    drawing = run;
    const later = (ms, fn) => timers.push(setTimeout(fn, ms));
    const add = (parent, name, style) => {
      const n = document.createElement("i");
      n.className = name;
      n.style.cssText = style;
      parent.append(n);
      return n;
    };

    // 看得到的牌（橫捲排裡被裁掉的不算）；還在滑的照落定的位置算。
    const clips = new Map();
    const inRow = (n, r) => {
      const row = (n.closest(".cell") || n).parentElement;
      if (!clips.has(row)) clips.set(row, shown(row));
      const c = clips.get(row);
      const [x, y] = mid(r);
      return x > c.left && x < c.right && r.bottom > c.top + 8 && r.top < c.bottom - 8 && y > -r.height / 2;
    };
    let cards = [...new Set([...candidates, chosen])].map((n) => ({ n, r: restRect(n), p: clamp(+waterOf(n)?.style.getPropertyValue("--p") || 0) })).filter((c) => onScreen(c.r) && inRow(c.n, c.r)).slice(0, 72);
    const own = restRect(chosen);
    const me = { n: chosen, r: own, p: clamp(+waterOf(chosen)?.style.getPropertyValue("--p") || 0) };
    if (!cards.length) cards = [me];
    // 抽中的在排的外面（橫捲沒捲到）：潮水推過去的同時把那一排捲過來。
    const row = (chosen.closest(".cell") || chosen).parentElement;
    if (row.scrollWidth > row.clientWidth && !inRow(chosen, own)) {
      const c = clips.get(row);
      const from = row.scrollLeft;
      const to = clamp(from + mid(own)[0] - (c.left + c.right) / 2, 0, row.scrollWidth - row.clientWidth);
      const began = performance.now();
      const pull = (t) => {
        if (drawing !== run) return;
        const k = clamp((t - began) / (T.tide - 40));
        row.scrollLeft = from + (to - from) * (1 - (1 - k) ** 3);
        if (k < 1) requestAnimationFrame(pull);
      };
      requestAnimationFrame(pull);
      me.r = { ...own, left: own.left - (to - from), right: own.right - (to - from) };
    }
    // 在畫面上面或下面看不到：光停在那一側的邊上，牌從那裡冒出來。
    const bottom = floor(mid(me.r)[0]);
    const top = clamp(me.r.top, me.r.height * -0.45, bottom - me.r.height * 0.55);
    const visible = top === me.r.top;
    me.r = { ...me.r, top, bottom: top + me.r.height };
    const edge = shown(row);
    const area = {
      left: Math.max(0, edge.left, Math.min(...cards.map((c) => c.r.left)) - 8),
      right: Math.min(innerWidth, edge.right, Math.max(...cards.map((c) => c.r.right)) + 8),
      top: Math.max(0, Math.min(me.r.top, ...cards.map((c) => c.r.top)) - 8),
      bottom: Math.min(innerHeight, Math.max(me.r.bottom, ...cards.map((c) => c.r.bottom)) + 8),
    };
    [area.width, area.height] = [area.right - area.left, area.bottom - area.top];

    // 潮水走到每一欄的時間：每欄基本一樣久，常見的多停一點（54% 比 0% 多四成）。
    const cols = new Map();
    for (const c of cards) {
      const k = Math.round((c.r.left + c.r.width / 2) / 12);
      cols.set(k, [...(cols.get(k) || []), c]);
    }
    const order = [...cols].sort((a, b) => a[0] - b[0]).map(([, list]) => ({ x: mid(list[0].r)[0], list, w: 0.75 + 0.6 * Math.max(...list.map((c) => c.p)) }));
    const sum = order.reduce((s, c) => s + c.w, 0);
    let at = 0;
    for (const c of order) {
      c.t = (at + c.w / 2) / sum;
      at += c.w;
      for (const { n, p } of c.list) {
        const delay = Math.max(0, c.t * T.tide - 70);
        anims.push(play(n, [{ translate: "0 0" }, { translate: `0 ${(-4 - 3 * p).toFixed(1)}px`, offset: 0.36, easing: EASE.inOut }, { translate: "0 0" }], { duration: 260 + 160 * p, delay, easing: EASE.out }));
        anims.push(rock(n, delay, 0.7 + 0.6 * p));
      }
    }
    const box = layer(area, 30); // 在手機底下那條固定的抽牌列（z-index 40）後面
    boxes.push(box);
    const wide = Math.max(180, me.r.width * 2.2);
    const band = add(box, "mo-tide", `width:${wide}px;left:${-wide / 2}px`);
    const x = (v) => `${(v - area.left).toFixed(1)}px 0`;
    anims.push(play(band, [{ translate: x(area.left - wide / 2), opacity: 0 }, ...order.map((c) => ({ translate: x(c.x), opacity: 1, offset: clamp(0.04 + c.t * 0.9, 0.05, 0.95) })), { translate: x(area.right + wide / 2), opacity: 0 }], { duration: T.tide, easing: "linear", fill: "both" }));

    // 退回來的光：牌那麼大一塊，從潮水退走的那邊滑回抽中的那張，越來越慢。
    const [cx, cy] = [me.r.left - area.left, me.r.top - area.top];
    const far = clamp(area.right - me.r.left, me.r.width * 1.6, me.r.width * 7);
    const lamp = add(box, "mo-lamp", `left:${cx}px;top:${cy}px;width:${me.r.width}px;height:${me.r.height}px;border-radius:${getComputedStyle(chosen).borderRadius}`);
    anims.push(play(lamp, [{ translate: `${far}px 0`, opacity: 0 }, { opacity: 1, offset: 0.2 }, { translate: "0 0", opacity: 1 }], { duration: T.back, delay: T.tide, easing: "cubic-bezier(0.3, 0.5, 0.15, 1)", fill: "both" }));

    later(T.tide + T.back, () => {
      if (!chosen.isConnected) return run.end();
      anims.push(play(chosen, [{ scale: "1", translate: "0 0" }, { scale: "1.07", translate: "0 -4px" }], { duration: T.lift, easing: EASE.out, fill: "both" }));
      anims.push(play(lamp, [{ scale: "1", opacity: 1 }, { scale: "1.22", opacity: 0 }], { duration: 300, easing: EASE.out, fill: "both" }));
    });
    later(T.tide + T.back + T.lift, () => {
      if (!chosen.isConnected || !pool.isConnected) return run.end();
      const start = visible ? chosen.getBoundingClientRect() : me.r;
      const seat = seatIn(pool, start);
      takeAway(chosen);
      plane = flight(chosen, start, () => {
        const r = pool.getBoundingClientRect();
        return { left: r.left + seat.dx, top: r.top + seat.dy, width: seat.width, height: seat.height };
      }, {
        longest: T.fly,
        z: visible ? 90 : 35, // 從畫面邊上冒出來的：從抽牌列後面升起來
        land: () => {
          plane = null;
          drawing = drawing === run ? null : drawing;
          for (const a of anims) a?.cancel(); // 抽中的那張回到原位：影子已經替它飛走
          drop(box);
          timers.forEach(clearTimeout);
          if (ended) return resolve();
          ripples(pool, seat);
          takeAway(chosen);
          // 影子留兩格等真的那張接手；重排時看到它就直接換上去、壓一下。
          const mine = (seated = { tag: chosen.dataset.tag, done: (n) => ((seated = null), landed(n)) });
          setTimeout(() => seated === mine && (seated = null), 60);
          play(chosen, [{ opacity: 0 }, { opacity: 1 }], { duration: DUR.short, easing: EASE.out }); // 沒被拿掉的話，淡回原位
          resolve();
        },
      });
      plane.hold = true;
      if (waterOf(plane.ghost)) water(plane.ghost, me.p, 0);
      anims.push(play(chosen, [{ opacity: 0 }, { opacity: 0 }], { duration: 2000, fill: "both" })); // 飛走了，原位就空著，不要同一張看到兩張
    });
    later(T.tide + T.back + T.lift + T.fly + 900, run.end); // 保險：無論如何都會結束
  });
}
/** 還在演：直接到結果（Promise 馬上完成）。回傳有沒有真的跳過。 */
draw.skip = () => {
  const on = !!drawing;
  drawing?.end();
  return on;
};
Object.defineProperty(draw, "running", { get: () => !!drawing });

/** 畫面底：有固定在下緣的列（手機的抽牌列）就算到它的上緣。 */
function floor(x) {
  for (let n = document.elementFromPoint(clamp(x, 1, innerWidth - 2), innerHeight - 6); n; n = n.parentElement) if (getComputedStyle(n).position === "fixed") return n.getBoundingClientRect().top;
  return innerHeight;
}

/** 牌在池子裡會落在哪：接在最後一張牌後面；還沒有牌就是第一格，放不下就在中間。 */
function seatIn(pool, card) {
  const box = pool.getBoundingClientRect();
  const has = [...pool.querySelectorAll(".card")].map((n) => n.getBoundingClientRect()).filter((r) => r.width);
  const last = has.at(-1);
  const width = last?.width || Math.min(card.width, box.width * 0.4);
  const height = (width * card.height) / card.width;
  const step = has.length > 1 && Math.abs(has.at(-2).top - last.top) < 4 ? last.left - has.at(-2).left : width + 10;
  const fits = last && last.left + step + width <= box.right;
  const css = getComputedStyle(pool);
  const middle = last || css.justifyContent.includes("center");
  return { dx: fits ? last.left + (css.justifyContent.includes("center") ? step / 2 : step) - box.left : middle ? (box.width - width) / 2 : parseFloat(css.paddingLeft) + pool.clientLeft, dy: fits ? last.top - box.top : (box.height - height) / 2, width, height };
}

/** 池面兩圈漣漪，從牌落下的地方散開，裁在池子裡。 */
function ripples(pool, seat) {
  const r = pool.getBoundingClientRect();
  if (calm() || !onScreen(r)) return;
  const box = layer(r);
  box.style.borderRadius = getComputedStyle(pool).borderRadius;
  const d = clamp(r.width * 0.5, 200, 460);
  for (let k = 0; k < 2; k++) {
    const n = document.createElement("i");
    n.className = "mo-ring";
    n.style.cssText = `left:${seat.dx + seat.width / 2 - d / 2}px;top:${seat.dy + seat.height / 2 - d / 2}px;width:${d}px;height:${d}px`;
    box.append(n);
    play(n, [{ scale: ".18", opacity: 0.9 }, { scale: "1", opacity: 0 }], { duration: T.ripple - k * 60, delay: k * 60, easing: EASE.out, fill: "both" });
  }
  setTimeout(drop, T.ripple + 20, box);
}

/* ---------- 換看法 ----------
 * 照現在的補牌解析：新的一塊從按下去的地方像墨暈開，邊緣一圈水光；多了方向（內容從那一邊滑進來、舊的往另一邊讓）。 */
let pressed = null;
addEventListener("pointerdown", (e) => (pressed = { x: e.clientX, y: e.clientY, t: performance.now() }), { capture: true, passive: true });
addEventListener("keydown", () => (pressed = null), { capture: true, passive: true });

let switching = null;
export function switchView(oldEl, newEl, dir = 1) {
  switching?.();
  if (!newEl || oldEl === newEl) return;
  const parent = newEl.parentElement;
  const before = oldEl && !oldEl.hidden ? oldEl.getBoundingClientRect() : null;
  newEl.hidden = false;
  if (calm() || !before?.height || !parent) {
    if (oldEl) oldEl.hidden = true;
    return;
  }
  const home = parent.getBoundingClientRect();
  const saved = [oldEl, newEl, parent].map((n) => [n, n.getAttribute("style")]);
  // 舊的留在眼前的位置、不佔版面；新的要有底色，墨才蓋得住底下。
  oldEl.style.cssText += `;position:absolute;left:${before.left - home.left - parent.clientLeft + parent.scrollLeft}px;top:${before.top - home.top - parent.clientTop + parent.scrollTop}px;width:${before.width}px;height:${before.height}px;box-sizing:border-box;margin:0;z-index:0;pointer-events:none`;
  oldEl.inert = true;
  if (getComputedStyle(parent).overflow === "visible") parent.style.overflow = "clip";
  parent.style.minHeight = `${Math.max(parent.offsetHeight, home.height)}px`; // 新的比較矮時，舊的不要先被切掉一截
  newEl.style.cssText += `;position:relative;z-index:1;min-height:${before.height}px;background-color:${solid(newEl)}`;


  const r = newEl.getBoundingClientRect();
  const focus = document.activeElement?.getBoundingClientRect?.();
  const fresh = pressed && performance.now() - pressed.t < 700;
  const [x, y] = fresh ? [pressed.x, pressed.y] : focus?.width && focus.width < innerWidth / 2 ? mid(focus) : [r.left + r.width / 2, r.top];
  const see = { left: Math.max(0, r.left), top: Math.max(0, r.top), right: Math.min(innerWidth, r.right), bottom: Math.min(innerHeight, Math.max(r.bottom, before.bottom)) };
  [see.width, see.height] = [Math.max(0, see.right - see.left), Math.max(0, see.bottom - see.top)];
  const far = Math.hypot(Math.max(x - see.left, see.right - x), Math.max(y - see.top, see.bottom - y)) + 40;
  const near = Math.hypot(Math.max(0, see.left - x, x - see.right), Math.max(0, see.top - y, y - see.bottom)); // 按的地方到這一塊的距離：從剛碰到的大小開始，不空等
  const c = `at ${(x - r.left).toFixed(1)}px ${(y - r.top).toFixed(1)}px`;
  // 0.999：看不出來，但少了它，圓的外面會冒出一塊塊全黑 —— 裡面不透明的面板讓瀏覽器以為底下的舊畫面
  // 被擋住了、不畫，沒算到還沒被圓露出來（Edge 實際慢放看到的）。不要拿掉。
  newEl.style.opacity = "0.999";
  const opts = { duration: 560, easing: EASE.inOut, fill: "both" };
  // 邊緣的水光：兩塊純色，墊在新舊之間、圓比新的那塊大一點，只露出一圈。
  // 不用一個大圓環去縮放：那一層有兩三千 px，縮放時顯示卡來不及畫，邊上會缺一塊塊黑的。
  const rims = [[26, 0.22], [3, 0.95]].map(([more, alpha]) => {
    const n = document.createElement("i");
    n.className = "mo-rim";
    n.ariaHidden = "true";
    n.style.cssText = `left:${see.left - home.left - parent.clientLeft}px;top:${see.top - home.top - parent.clientTop}px;width:${see.width}px;height:${see.height}px`;
    parent.append(n);
    const at = `at ${(x - see.left).toFixed(1)}px ${(y - see.top).toFixed(1)}px`;
    return [n, [{ clipPath: `circle(${near}px ${at})`, opacity: alpha }, { opacity: alpha, offset: 0.55 }, { clipPath: `circle(${far + more}px ${at})`, opacity: alpha * 0.4 }]];
  });
  const live = [
    play(newEl, [{ clipPath: `circle(${near}px ${c})` }, { clipPath: `circle(${far}px ${c})` }], opts),
    play(oldEl, [{ translate: "0 0", opacity: 1 }, { translate: `${dir * -36}px 0`, opacity: 0.35 }], opts),
    ...rims.map(([n, frames]) => play(n, frames, opts)),
    ...[...newEl.children].filter((n) => onScreen(n.getBoundingClientRect())).slice(0, 8).map((n, k) => play(n, [{ translate: `${dir * (34 + k * 7)}px 0` }, { translate: "0 0" }], { duration: 520, delay: Math.min(k * 45, 200), easing: EASE.out })),
  ];
  const end = () => {
    if (switching !== end) return;
    switching = null;
    clearTimeout(late);
    oldEl.hidden = true;
    oldEl.inert = false;
    for (const [n, style] of saved) style === null ? n.removeAttribute("style") : n.setAttribute("style", style);
    for (const a of live) a.cancel();
    for (const [n] of rims) n.remove();
  };
  switching = end;
  const late = setTimeout(end, 780);
}
/** 往上找第一個不透明的底色。 */
function solid(node) {
  for (let n = node; n; n = n.parentElement) {
    const c = getComputedStyle(n).backgroundColor;
    if (c !== "transparent" && !/(,|\/) *0(\.0+)?%?\)$/.test(c)) return c;
  }
  return "var(--color-paper)";
}

/* ---------- 數字 ---------- */
const rolling = new Map();
const settled = new WeakMap();
let roll = 0;
function rollAll(now) {
  roll = 0;
  for (const [el, j] of rolling) {
    const k = clamp((now - j.start) / j.duration);
    j.now = k === 1 ? j.to : j.from + (j.to - j.from) * (1 - (1 - k) ** 4);
    const text = j.fmt(j.now);
    if (text !== el.textContent) el.textContent = text;
    if (k === 1 || !el.isConnected) {
      rolling.delete(el);
      settled.set(el, j.to);
      if (k < 1) el.textContent = j.fmt(j.to);
    }
  }
  if (rolling.size) roll = requestAnimationFrame(rollAll);
}
/** 數字滾到 value。第一次直接寫；之後從畫面上現在的數字接著滾。最後一定是 fmt(value)。 */
export function countTo(el, value, fmt = (v) => String(Math.round(v)), duration = DUR.xl) {
  const job = rolling.get(el);
  const from = job ? job.now : settled.get(el);
  if (from === undefined || calm() || from === value || document.hidden) {
    rolling.delete(el);
    settled.set(el, value);
    el.textContent = fmt(value);
    return;
  }
  if (job?.to === value) return void (job.fmt = fmt);
  rolling.set(el, { from, now: from, to: value, fmt, duration, start: performance.now() });
  roll ||= requestAnimationFrame(rollAll);
}

/* ---------- 舊的補牌解析有、新的也要有的 ---------- */

/** 字換掉：一樣就不動；不一樣時新字浮上來。 */
export function swap(el, text, dir = 1) {
  if (el.textContent === String(text)) return;
  const first = !el.textContent;
  el.textContent = text;
  if (!first && !calm()) play(el, [{ opacity: 0, translate: `0 ${dir * 0.35}em` }, { opacity: 1, translate: "0 0" }], { duration: DUR.medium, easing: EASE.out });
}

/** 一批東西進場：一個接一個浮上來（空狀態、面板、說明）。 */
export function rise(nodes, { y = 14, step = 28, delay = 0 } = {}) {
  if (!calm()) [...nodes].forEach((n, i) => play(n, [{ opacity: 0, translate: `0 ${y}px` }, { opacity: 1, translate: "0 0" }], { duration: DUR.long, delay: delay + Math.min(i * step, 280), easing: EASE.out }));
}

/** 連抽發牌：從 dir 那一邊一張接一張翻進來（照畫面上的位置，不照抽到的順序）。 */
export function deal(cards, dir = 1) {
  if (calm()) return;
  const seen = [...cards].map((n) => [n, n.getBoundingClientRect()]).filter(([, r]) => onScreen(r));
  seen.sort(([, a], [, b]) => (Math.abs(a.top - b.top) > 4 ? a.top - b.top : (a.left - b.left) * dir));
  seen.forEach(([n], i) => play(n, [{ opacity: 0, transform: `perspective(720px) translate(${dir * 30}px, 12px) rotateY(${dir * -62}deg)` }, { opacity: 1, offset: 0.45 }, { opacity: 1, transform: "perspective(720px) translate(0, 0) rotateY(0deg)" }], { duration: DUR.xl, delay: 40 + Math.min(i * 26, 300), easing: EASE.out }));
}

/** 查機率的格子：變了的才動。亮起來的彈一下；整批換（turned）由左上到右下翻過去。cells 的狀態用 data-s="hit|miss|"。 */
export function cells(nodes, states, { turned = false } = {}) {
  const quiet = calm();
  const list = [...nodes];
  const cols = turned && !quiet && list[0] ? getComputedStyle(list[0].parentElement).gridTemplateColumns.split(" ").length : 0;
  let n = 0;
  list.forEach((node, i) => {
    const [was, now] = [node.dataset.s || "", states[i] || ""];
    if (was === now) return;
    const delay = cols ? ((i % cols) + Math.floor(i / cols)) * 16 : Math.min(n++ * 14, 160);
    node.dataset.s = now;
    if (quiet) return;
    play(node, was ? [{ transform: "none" }, { transform: "scaleY(.1)", offset: 0.45 }, { transform: "none" }] : [{ transform: "scale(.2)" }, { transform: `scale(${now === "hit" ? 1.35 : 1})`, offset: 0.5 }, { transform: "none" }], { duration: was ? 300 : DUR.long, delay, easing: EASE.out });
  });
}

/** 單手解析翻頁：apply() 同步換掉 page 的內容。舊的往反方向讓開，新的一塊塊從 dir 那邊進來。 */
export function turnPage(page, apply, dir = 1) {
  if (calm() || !page.isConnected || !page.childElementCount) return apply();
  const r = page.getBoundingClientRect();
  const box = layer(shown(page), 1);
  const old = page.cloneNode(true);
  old.removeAttribute("id");
  for (const n of old.querySelectorAll("[id]")) n.removeAttribute("id");
  const at = box.getBoundingClientRect();
  old.style.cssText += `;position:absolute;left:${r.left - at.left}px;top:${r.top - at.top}px;width:${r.width}px;height:${r.height}px;margin:0;box-sizing:border-box;background:none;border-color:transparent;box-shadow:none`;
  box.append(old);
  play(old, [{ opacity: 1, translate: "0 0" }, { opacity: 0, translate: `${dir * -44}px 0` }], { duration: 130, easing: EASE.exit, fill: "both" });
  setTimeout(drop, 150, box);
  const result = apply();
  [...page.children].forEach((n, k) => play(n, [{ opacity: 0, translate: `${dir * (34 + k * 7)}px 0` }, { opacity: 1, translate: "0 0" }], { duration: 520, delay: 95 + Math.min(k * 65, 330), easing: EASE.out }));
  return result;
}

/** 單手解析的指針：el 跟軌道一樣寬，用 translate 指到 u（0–1）。先衝過一點點再退回來。 */
export function needle(el, u) {
  u = clamp(u);
  const now = getComputedStyle(el).translate;
  el.style.translate = `${u * 100}% 0`;
  if (calm()) return;
  for (const a of el.getAnimations()) a.cancel();
  const from = now === "none" ? "0 0" : now;
  play(el, [{ translate: from }, { translate: `${Math.min(100, u * 100 + 2.2)}% 0`, offset: 0.82 }, { translate: `${u * 100}% 0` }], { duration: 900, easing: "cubic-bezier(0.35, 0.05, 0.2, 1)" });
}
