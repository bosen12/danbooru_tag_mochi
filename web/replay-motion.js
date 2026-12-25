/* 補牌解析共用的動作。只做「變了的演一次」：值沒變就不動，演完不留東西。
   不用 motion.js：那支會帶進音效、提示框和整套介面。
   減少動態、或墨池設定把動畫關掉（minimal／off）時，全部直接到定位。 */

const OUT = "cubic-bezier(0.16, 1, 0.3, 1)";
const EXIT = "cubic-bezier(0.4, 0, 1, 1)";
const TRAVEL = "cubic-bezier(0.22, 0.06, 0.08, 1)";
const INOUT = "cubic-bezier(0.65, 0, 0.35, 1)";
export const EASE = { out: OUT, exit: EXIT, travel: TRAVEL, inout: INOUT };
export const DUR = { micro: 120, short: 220, medium: 320, long: 420, xl: 540, story: 800 };

export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches || ["minimal", "off"].includes(document.documentElement.dataset.motion);

/** 先收動畫再拿掉：停在最後一格的動畫掛在拿掉的元素上，抽久了會越來越卡。 */
export function drop(node) {
  const running = node.getAnimations?.({ subtree: true }) || [];
  node.remove();
  for (const a of running) a.cancel();
}

/** 一批東西進場：往上浮、依序晚一點，總共最多晚 280 毫秒。只給新出現的，不要整批重演。 */
export function rise(nodes, { y = 14, step = 28, delay = 0, duration = DUR.long, scale = 1 } = {}) {
  if (calm()) return;
  [...nodes].forEach((node, i) => node.animate([{ opacity: 0, translate: `0 ${y}px`, scale: String(scale) }, { opacity: 1, translate: "0 0", scale: "1" }], { duration, delay: delay + Math.min(i * step, 280), easing: OUT, fill: "backwards" }));
}

/** 離開：比進來快。演完才拿掉。 */
export function leave(node, { y = -6, duration = 160, done = () => drop(node) } = {}) {
  if (calm() || !node.isConnected) return done();
  node.inert = true;
  node.animate([{ opacity: 1, translate: "0 0" }, { opacity: 0, translate: `0 ${y}px` }], { duration, easing: EXIT, fill: "forwards" }).finished.then(done, done);
}

/** 字換掉：一樣就不動；不一樣時新字從 dir 那邊浮上來。 */
export function swap(node, text, { dir = 1 } = {}) {
  text = String(text);
  if (node.textContent === text) return;
  const first = !node.textContent;
  node.textContent = text;
  if (!first && !calm()) node.animate([{ opacity: 0, translate: `0 ${dir * 0.35}em`, filter: "blur(3px)" }, { opacity: 1, translate: "0 0", filter: "blur(0)" }], { duration: DUR.medium, easing: OUT });
}

/** 數字滾到新的值。連續呼叫會從畫面上現在的數字接著滾，不會跳回去。最後一格一定是 fmt(to)。 */
const rolling = new WeakMap();
export function count(node, to, fmt = (v) => String(Math.round(v)), duration = DUR.xl) {
  const old = rolling.get(node);
  if (old?.to === to && node.textContent) return;
  if (old) cancelAnimationFrame(old.id);
  const from = old ? old.now : to;
  const job = { to, now: from, id: 0 };
  rolling.set(node, job);
  if (from === to || calm()) return (job.now = to), (node.textContent = fmt(to));
  const start = performance.now();
  const tick = (t) => {
    const k = Math.min(1, Math.max(0, t - start) / duration);
    job.now = k === 1 ? to : from + (to - from) * (1 - (1 - k) ** 4);
    node.textContent = fmt(job.now);
    if (k < 1 && node.isConnected) job.id = requestAnimationFrame(tick);
  };
  job.id = requestAnimationFrame(tick);
}

/** 重排：mutate() 改完 DOM，還在的那幾個從舊位置滑到新位置。用 key 認人，節點重建也接得上。最多 60 個，看不到的不演。
   上一次還沒滑完就再排：從畫面上現在的位置接著滑。 */
const sliding = new WeakMap();
export function flip(container, selector, mutate, { key = (n) => n.dataset.key, duration = DUR.long } = {}) {
  if (calm()) return mutate();
  const was = new Map([...container.querySelectorAll(selector)].slice(0, 200).map((n) => [key(n), n.getBoundingClientRect()]));
  const result = mutate();
  let n = 0;
  // 先收掉還在滑的，量到的才是真正的新位置。
  for (const node of container.querySelectorAll(selector)) sliding.get(node)?.cancel();
  for (const node of container.querySelectorAll(selector)) {
    const from = was.get(key(node));
    if (!from || n >= 60) continue;
    const to = node.getBoundingClientRect();
    const [dx, dy] = [from.left - to.left, from.top - to.top];
    if ((!dx && !dy) || ((to.bottom < 0 || to.top > innerHeight) && (from.bottom < 0 || from.top > innerHeight))) continue;
    n += 1;
    sliding.set(node, node.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], { duration, easing: TRAVEL }));
  }
  return result;
}

/** 高度變了：從舊高度長到新高度（面板展開、空狀態變成內容）。before 是改之前量的 offsetHeight。 */
export function grow(node, before, { duration = DUR.long } = {}) {
  const after = node.offsetHeight;
  if (calm() || !before || before === after) return;
  node.animate([{ height: `${before}px`, overflow: "hidden" }, { height: `${after}px`, overflow: "hidden" }], { duration, easing: OUT });
}

/** 一圈水紋：從 node 中間（或指定的點，畫面座標）擴散一次。color 用 CSS 顏色。 */
export function ripple(node, { x, y, size = 220, color = "var(--color-pool)" } = {}) {
  if (calm() || !node.isConnected) return;
  const r = node.getBoundingClientRect();
  const ring = document.createElement("i");
  ring.ariaHidden = "true";
  ring.style.cssText = `position:absolute;z-index:0;pointer-events:none;width:${size}px;height:${size}px;left:${(x ?? r.left + r.width / 2) - r.left - size / 2}px;top:${(y ?? r.top + r.height / 2) - r.top - size / 2}px;border:1.5px solid ${color};border-radius:50%;opacity:0`;
  node.append(ring);
  ring.animate([{ scale: "0.08", opacity: 0.9 }, { scale: "1", opacity: 0 }], { duration: 900, easing: OUT }).finished.then(() => drop(ring), () => drop(ring));
}

/** 牌從一處飛到另一處：pairs 是 [來源元素的複本, 起點 rect, 終點 rect, 終點元素, 複本原本的大小]。
   大小照高度縮放、不壓扁；複本原本的大小沒給就當作起點那麼大。橫的走一種快慢、直的走另一種，路線自然是弧。 */
export function fly(layer, pairs, { duration = 640, step = 45 } = {}) {
  if (calm()) return Promise.resolve();
  return Promise.all(
    pairs.slice(0, 14).map(([ghost, from, to, target, size = from], i) => {
      const opts = { duration, delay: i * step, fill: "both" };
      const wrap = document.createElement("div");
      wrap.style.cssText = `position:absolute;left:${from.left}px;top:${from.top}px;width:${size.width}px;height:${size.height}px`;
      ghost.style.cssText += ";position:absolute;inset:0;width:100%;height:100%;margin:0;transform-origin:0 0";
      wrap.append(ghost);
      layer.append(wrap);
      const [s0, s] = [from.height / size.height, to.height / size.height];
      const x0 = (from.width - size.width * s0) / 2;
      const dx = to.left - from.left + (to.width - size.width * s) / 2;
      const dy = to.top - from.top;
      const tilt = Math.max(-7, Math.min(7, dx / 60));
      const all = [
        wrap.animate([{ translate: `${x0}px 0` }, { translate: `${dx}px 0` }], { ...opts, easing: INOUT }),
        ghost.animate([{ translate: "0 0", scale: String(s0), rotate: "0deg" }, { rotate: `${tilt}deg`, offset: 0.45 }, { translate: `0 ${dy}px`, scale: String(s), rotate: "0deg" }], { ...opts, easing: TRAVEL }),
        ghost.animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], opts),
      ];
      target?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.78 }, { opacity: 1 }], opts).finished.then((a) => a.cancel(), () => {});
      return Promise.allSettled(all.map((a) => a.finished)).then(() => drop(wrap));
    })
  );
}
