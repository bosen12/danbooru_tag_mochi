import { lightMotion, reducedMotion, trackMotion, CURVE, DUR, css } from "./motion.js";

// 解析池和小面板都保留原本的牌。只接管外層格子和花色標題，牌本身的傾斜、按壓不受影響。
const items = ".parse-cell, .qp-cell, .parse-suit-head";
const pending = new WeakMap();

export function stopFilter(root) {
  pending.delete(root);
  const nodes = [...root.querySelectorAll(items)];
  const animations = nodes.flatMap(node => node.getAnimations());
  for (const node of nodes) if (node.inert) node.inert = false;
  for (const a of animations) if (a.id === "parse-deal" || a.id === "parse-filter") a.cancel();
}

export function filterResults(root, sureOnly, update) {
  if (lightMotion()) {
    stopFilter(root);
    update();
    return;
  }
  const nodes = [...root.querySelectorAll(items)];
  const exits = [];
  if (sureOnly) {
    // 只接管退場牌，其他牌可以繼續先前的發牌或讓位。
    const leaving = nodes.filter(node => node.dataset.sure === "0" && !node.hidden).map(node => {
      const rect = node.getBoundingClientRect();
      const { opacity, transform } = getComputedStyle(node);
      return { node, rect, opacity, transform };
    });
    for (const { node, rect, opacity, transform } of leaving) {
      node.inert = true;
      if (rect.bottom < 0 || rect.top > innerHeight) continue;
      exits.push(trackMotion(node.animate([{ opacity, transform }, { opacity: 0, transform: "scale(.86)" }],
        { id: "parse-filter", duration: DUR.short, easing: css(CURVE.exit), fill: "forwards" })));
    }
  }
  const layout = () => {
    if (pending.get(root) !== layout) return;
    // 先量畫面當下的位置、透明度，再取消動作。快速反向時也能接著演。
    const before = new Map();
    for (const node of nodes) {
      if (sureOnly && node.dataset.sure === "0") continue;
      const rect = node.getBoundingClientRect();
      if (!rect.width) continue;
      const { opacity, transform } = getComputedStyle(node);
      before.set(node, { rect, opacity, transform });
    }
    stopFilter(root);
    update();
    if (lightMotion() || !root.isConnected) return;
    const after = nodes.map(node => [node, node.getBoundingClientRect()]);
    for (const [node, rect] of after) {
      if (!rect.width || rect.bottom < -200 || rect.top > innerHeight + 200) continue;
      const was = before.get(node);
      let first = { opacity: 0, transform: "translateY(10px) scale(.92)" };
      if (was) {
        const dx = was.rect.left - rect.left + (was.rect.width - rect.width) / 2;
        const dy = was.rect.top - rect.top + (was.rect.height - rect.height) / 2;
        if (Math.abs(dx) + Math.abs(dy) < 1 && was.transform === "none" && was.opacity === "1") continue;
        first = { opacity: was.opacity, transform: `translate(${dx}px, ${dy}px) scale(${was.rect.width / rect.width})` };
      }
      trackMotion(node.animate([first, { opacity: 1, transform: "none" }],
        { id: "parse-filter", duration: DUR.long, easing: css(CURVE.out), delay: was ? 0 : DUR.micro, fill: "backwards" }));
    }
  };
  pending.set(root, layout);
  if (exits.length) Promise.allSettled(exits.map(a => a.finished)).then(layout);
  else layout();
}

export function countChange(node, n) {
  const prev = node.dataset.count;
  if (prev === String(n)) return;
  node.dataset.count = String(n);
  for (const a of node.getAnimations()) if (a.id === "parse-count") a.cancel();
  if (prev === undefined || reducedMotion()) return;
  trackMotion(node.animate([{ opacity: .55, transform: `translateY(${n > Number(prev) ? 4 : -4}px)` }, { opacity: 1, transform: "none" }],
    { id: "parse-count", duration: DUR.short, easing: css(CURVE.out) }));
}
