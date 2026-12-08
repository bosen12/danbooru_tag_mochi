/**
 * 顯存用量表（墨池抽牌那排上面、疊印台付印列裡；連不到 ComfyUI 時那裡改寫「ComfyUI 沒開…」，連上了換成這張表）。
 *
 * 每 2 秒問一次 /api/vram（伺服器去問現在送圖的那一邊：ComfyUI 或內建引擎的 /system_stats）。
 * 一條墨線是整張顯示卡用掉的（含其他程式；ComfyUI 自己佔多少量不準，見 server.vram_status），右邊寫「用掉／總共」，
 * 快滿了轉黃、轉紅。後面接 GPU 使用率和溫度（只有 NVIDIA、ComfyUI 在這台電腦時才有；溫度高了轉黃、轉紅）。
 * 旁邊「卸載顯存」：兩邊都是 POST /free（卸下模型、清快取），正在畫的那張畫完才卸；卸完墨線退回去。
 * 分頁在背景時不問；表從畫面拿掉（ComfyUI 斷了）就停。
 */
import { el, toast } from "./ui.js";
import { t } from "./i18n.js";
import { DUR, CURVE, css } from "./motion.js";

const EVERY = 2000;
const FAST = 400;
const GB = 1024 ** 3;
const gb = (n) => `${(n / GB).toFixed(1)} GB`;

let node = null;
let timer = 0;
let freeing = null; // 卸載中：{ before, until }
let opts = {};

/** 掛在 before 前面（墨池的 #go-bar）。已經掛著就只回傳它。busy()：正在畫圖（卸載會等這張畫完）。 */
export function mountVram(before, opts = {}) {
  const n = vramMeter(opts);
  if (n.nextElementSibling !== before) before.before(n);
  return n;
}

/**
 * 表本身（同一個節點，第一次叫才做、開始輪詢）。疊印台的付印列換試印時整排重畫：每次重畫把這個節點放回去，
 * 數字和墨線的補間就不會每換一張試印都從 0 重來。表從畫面拿掉超過一輪（2 秒）沒放回去，就停止輪詢。
 */
export function vramMeter({ busy } = {}) {
  opts = { busy };
  if (node) return node;
  const bar = el("span", { class: "vram-bar", "aria-hidden": "true" }, el("i", { class: "vram-used" }));
  const btn = el("button", { class: "btn btn-small btn-ghost vram-free", type: "button", onclick: unload }, "卸載顯存");
  node = el(
    "div",
    { id: "go-vram", class: "vram-meter", role: "group", "aria-label": "顯存" },
    // 字和數字中間的空白：flex 裡看不出來，讀屏才不會念成「VRAM1.2 / 15.9 GBFree VRAM」。
    el("span", { class: "vram-label" }, "顯存"),
    " ",
    bar,
    el("span", { class: "vram-num", dataset: { noI18n: "" }, "aria-live": "off" }, "—"),
    " ",
    // 使用率、溫度：伺服器問不到（AMD、ComfyUI 在別台）就整格不出現
    el(
      "span",
      { class: "vram-load", hidden: true, dataset: { noI18n: "" }, "aria-live": "off" },
      // 「GPU」窄的時候（手機）收掉，只留百分比（styles.css 的 @container vram）
      el("span", { class: "vram-util" }, el("span", { class: "vram-k" }, "GPU "), el("span", { class: "vram-v" })),
      " ",
      el("span", { class: "vram-temp" })
    ),
    " ",
    btn
  );
  node.hidden = true; // 第一次讀到數字才出現
  schedule(0);
  return node;
}

/** 拿掉（ComfyUI 斷了、改寫別的提示）。 */
export function unmountVram() {
  clearTimeout(timer);
  timer = 0;
  node?.remove();
  node = null;
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(poll, ms);
}

async function poll() {
  timer = 0;
  if (!node?.isConnected) return unmountVram();
  if (document.hidden) {
    // 背景分頁不問：回到前面時馬上補一次
    document.addEventListener("visibilitychange", () => node && schedule(0), { once: true });
    return;
  }
  let j = null;
  try {
    const r = await fetch("/api/vram", { cache: "no-store", signal: AbortSignal.timeout(5000) });
    j = await r.json();
  } catch {
    /* 一下子問不到：下一輪 */
  }
  // 問的這段時間被拿掉了（斷線改寫原因）：整個收掉；不然 node 還在、卻再也沒人排下一輪，放回去也不會動
  if (!node?.isConnected) return unmountVram();
  if (j?.ok && j.gpu && j.total > 0) paint(j);
  else if (j?.ok && !j.gpu) node.hidden = true; // 沒有顯示卡（CPU 跑）：不顯示
  settleFree(j);
  schedule(freeing ? FAST : EVERY);
}

function paint(j) {
  if (node.hidden) {
    node.hidden = false;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      node.animate([{ opacity: 0, transform: "translateY(-3px)" }, { opacity: 1, transform: "none" }], { duration: DUR.medium, easing: css(CURVE.out) });
    }
  }
  node.style.setProperty("--vram-used", String(j.used / j.total));
  node.dataset.level = j.used / j.total >= 0.92 ? "full" : j.used / j.total >= 0.75 ? "high" : "";
  const num = node.querySelector(".vram-num");
  // 「1.2 / 15.9 GB」：單位寫一次就好（等寬字很佔位，手機上墨線才留得下長度）
  const text = `${(j.used / GB).toFixed(1)} / ${gb(j.total)}`;
  if (num.textContent !== text) num.textContent = text;
  const load = node.querySelector(".vram-load");
  const hasUtil = Number.isFinite(j.util);
  const hasTemp = Number.isFinite(j.temp);
  load.hidden = !hasUtil && !hasTemp;
  const util = load.querySelector(".vram-util");
  const temp = load.querySelector(".vram-temp");
  const utilText = hasUtil ? `${j.util}%` : "";
  const tempText = hasTemp ? `${j.temp}°C` : "";
  const utilV = util.querySelector(".vram-v");
  if (utilV.textContent !== utilText) utilV.textContent = utilText;
  if (temp.textContent !== tempText) temp.textContent = tempText;
  util.hidden = !hasUtil;
  temp.hidden = !hasTemp;
  // 80°C 起轉黃、87°C 起轉紅（多數 NVIDIA 卡 83～90°C 開始降頻）
  temp.dataset.level = !hasTemp ? "" : j.temp >= 87 ? "hot" : j.temp >= 80 ? "warm" : "";
  let tip = `${j.engine ? "內建引擎" : "ComfyUI"}所在的顯示卡：用掉 ${gb(j.used)}（含其他程式）・可用 ${gb(j.total - j.used)}`;
  if (hasUtil && hasTemp) tip += `・使用率 ${j.util}%・溫度 ${j.temp}°C`;
  if (node.title !== t(tip)) node.title = tip;
  const label = node.querySelector(".vram-label");
  if (j.name && label.title !== j.name) label.title = j.name;
  node._last = j;
}

async function unload() {
  if (!node || freeing) return;
  const btn = node.querySelector(".vram-free");
  const before = node._last?.used ?? 0;
  btn.disabled = true;
  btn.textContent = "卸載中…";
  node.dataset.freeing = "1";
  try {
    const r = await fetch("/api/vram/free", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || r.statusText);
  } catch (err) {
    doneFree();
    toast(String(err.message || err));
    return;
  }
  if (opts.busy?.()) toast("正在畫的這張畫完就卸載");
  // 正在畫的話要等那張畫完：最多看 90 秒，掉下來就停
  freeing = { before, last: null, until: performance.now() + (opts.busy?.() ? 90000 : 8000) };
  schedule(0);
}

function settleFree(j) {
  if (!freeing) return;
  const now = j?.ok && j.gpu ? j.used : null;
  const dropped = now != null && freeing.before - now > 256 * 1024 ** 2;
  // 卸到一半就報會報少（實測先看到 0.3 GB，兩秒後才降完 2.4 GB）：等連續兩次讀數差不到 64 MB 才算卸完
  const steady = dropped && freeing.last != null && Math.abs(freeing.last - now) < 64 * 1024 ** 2;
  freeing.last = now;
  if (!steady && performance.now() < freeing.until) return;
  const was = freeing.before;
  doneFree();
  if (dropped) toast(`卸載了 ${gb(was - now)}`);
  else toast("顯存裡沒有模型可以卸載了");
}

function doneFree() {
  freeing = null;
  if (!node) return;
  delete node.dataset.freeing;
  const btn = node.querySelector(".vram-free");
  btn.disabled = false;
  btn.textContent = "卸載顯存";
}
