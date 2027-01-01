/**
 * 生圖即時環境微光：從 ComfyUI 送來的預覽圖縮成 3×3 取主色（每 1.2 秒最多算一次），
 * 在紙面頂端鋪一層極淡的氣氛微光，讓等待時隱約看得到即將顯影的色調；
 * 停下或完成即淡回中性紙色。輕量／極簡／關閉或系統減少動態時完全停用。
 */
import { lightMotion } from "./motion.js";

let layer = null;
let canvas = null;
let lastTint = 0;
let lastSrc = "";

function ensureLayer() {
  if (layer && layer.isConnected) return layer;
  layer = document.createElement("div");
  layer.className = "mochi-safelight";
  layer.setAttribute("aria-hidden", "true");
  document.body.prepend(layer);
  return layer;
}

function sample(img) {
  const now = performance.now();
  if (now - lastTint < 1200) return;
  lastTint = now;
  try {
    canvas ||= document.createElement("canvas");
    canvas.width = 3;
    canvas.height = 3;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 3, 3);
    const d = ctx.getImageData(0, 0, 3, 3).data;
    const px = (i) => [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]];
    const avg = (...ps) => ps.reduce((a, p) => a.map((v, k) => v + p[k] / ps.length), [0, 0, 0]);
    const rgb = ([r, g, b]) => `rgb(${r | 0} ${g | 0} ${b | 0})`;
    const el = ensureLayer();
    el.style.setProperty("--amb-1", rgb(avg(px(0), px(1), px(3), px(4))));
    el.style.setProperty("--amb-2", rgb(avg(px(2), px(5), px(7), px(8))));
    el.classList.add("is-live");
  } catch {
    /* 跨網域或尚未解碼：靜默略過 */
  }
}

export function clearSafelight() {
  lastSrc = "";
  if (!layer) return;
  layer.classList.remove("is-live");
  layer.style.removeProperty("--amb-1");
  layer.style.removeProperty("--amb-2");
}

export function updateSafelight(src, active = true) {
  if (!active || !src || lightMotion() || document.hidden) {
    if (!active || lightMotion()) clearSafelight();
    return;
  }
  if (src === lastSrc) return;
  lastSrc = src;
  const img = new Image();
  img.decoding = "async";
  img.onload = () => {
    if (lastSrc === src && !lightMotion()) sample(img);
  };
  img.onerror = () => {
    if (lastSrc === src) lastSrc = "";
  };
  img.src = src;
}
