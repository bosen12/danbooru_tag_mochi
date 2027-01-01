/**
 * 顯存（墨池、疊印台共用）：頂欄 Comfy 燈旁一顆小鈕「7.5 GB」加一條細墨線，點開小窗看整張卡用了多少、還剩多少、
 * GPU 使用率、溫度，和「卸載顯存」。連不到 ComfyUI 時整顆不在，燈號照舊寫「Comfy ✕」。
 * （2026-12-16 以前是抽牌那排上面、疊印台付印列裡自己佔一整列，成品被往下推；專案主看過示意圖改成這樣。）
 *
 * 每 2 秒問一次 /api/vram（伺服器去問現在送圖的那一邊：ComfyUI 或內建引擎的 /system_stats）。
 * 墨線是整張顯示卡用掉的（含其他程式；ComfyUI 自己佔多少量不準，見 server.vram_status），快滿了轉黃、轉紅。
 * GPU 使用率和溫度只有 NVIDIA、ComfyUI 在這台電腦時才有；溫度高了轉黃、轉紅。
 * 「卸載顯存」：兩邊都是 POST /free（卸下模型、清快取），正在畫的那張畫完才卸；卸完墨線退回去。
 * 分頁在背景時不問；小鈕從畫面拿掉（ComfyUI 斷了）就停。
 */
import { el, toast } from "./ui.js";
import { t } from "./i18n.js";
import { DUR, CURVE, css, reducedMotion } from "./motion.js";

const EVERY = 2000;
const FAST = 400;
const GB = 1024 ** 3;
const gb = (n) => `${(n / GB).toFixed(1)} GB`;

// 上次的讀數：開頁就先照它放好小鈕（淡一階），連上、問到了才換成真的。不然開頁、換房間時頂欄的工具都會被它往左推一下。
const LAST = "mochi.vram.v1";

let chip = null;
let pop = null;
let timer = 0;
let pollCtrl = null;
let hiddenWait = false;
let freeing = null; // 卸載中：{ before, until }
let last = null; // 最近一次讀數
let opts = {};

const onVramVisible = () => {
  if (document.hidden) return;
  hiddenWait = false;
  document.removeEventListener("visibilitychange", onVramVisible);
  if (chip?.isConnected) schedule(0);
};

/** 頂欄的小鈕，放在 Comfy 燈左邊。已經在就只換 busy。busy()：正在畫圖（卸載會等這張畫完）。 */
export function mountVram({ busy } = {}) {
  opts = { busy };
  const ping = document.getElementById("ping");
  if (!ping) return;
  if (!chip) build();
  if (chip.nextElementSibling !== ping) ping.before(chip);
  if (!timer) schedule(0);
}

/** 開頁時先佔好位子（還不知道連不連得上）：上次有讀數才放，數字先寫上次的。之後由 mountVram／unmountVram 決定。 */
export function reserveVram() {
  let was = null;
  try {
    was = JSON.parse(localStorage.getItem(LAST) || "null");
  } catch {
    /* 無痕模式：不先佔 */
  }
  const ping = document.getElementById("ping");
  if (!ping || chip || !(was?.total > 0) || !(was.used >= 0)) return;
  build();
  chip.dataset.stale = "1";
  chip.hidden = false;
  paintUse(was);
  ping.before(chip);
}

/** 拿掉（ComfyUI 斷了）。 */
export function unmountVram() {
  clearTimeout(timer);
  timer = 0;
  pollCtrl?.abort();
  pollCtrl = null;
  if (hiddenWait) {
    hiddenWait = false;
    document.removeEventListener("visibilitychange", onVramVisible);
  }
  closePop(false);
  chip?.remove();
  pop?.remove();
  chip = pop = last = null;
  freeing = null;
}

const bar = () => el("span", { class: "vram-bar", "aria-hidden": "true" }, el("i", { class: "vram-used" }));

function build() {
  chip = el(
    "button",
    { id: "vram-chip", class: "vram-chip", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => (popOpen() ? closePop() : openPop()) },
    el("span", { class: "vram-chip-num", dataset: { noI18n: "" } }, "—"),
    bar()
  );
  chip.hidden = true; // 第一次讀到數字才出現
  const fact = (key, label) => el("div", { class: `vram-fact vram-${key}` }, el("dt", {}, label), el("dd", { dataset: { noI18n: "" } }));
  pop = el(
    "div",
    { id: "vram-pop", class: "comfy-pop vram-pop", role: "dialog", "aria-labelledby": "vram-pop-title", tabindex: "-1" },
    el("h2", { class: "comfy-pop-title", id: "vram-pop-title" }, "顯存"),
    el("p", { class: "vram-name", dataset: { noI18n: "" } }),
    el("p", { class: "vram-num", dataset: { noI18n: "" } }),
    bar(),
    // 使用率、溫度：伺服器問不到（AMD、ComfyUI 在別台）就整格不出現
    el("dl", { class: "vram-facts" }, fact("free", "可用"), fact("util", "使用率"), fact("temp", "溫度")),
    el("p", { class: "comfy-pop-hint" }, "用掉的包含其他程式。卸載後，下一張圖要重新載入模型。"),
    el("div", { class: "comfy-pop-acts" }, el("button", { class: "ghost vram-unload", type: "button", onclick: unload }, "卸載顯存"))
  );
  pop.hidden = true;
}

/* ---------- 小窗：跟點 Comfy 燈號跳出來的那個（workflow.js 的 comfy-pop）同一個樣子、同一種收法 ---------- */

const popOpen = () => !!pop && pop.isConnected && !pop.hidden && !pop.classList.contains("is-closing");

function place() {
  const r = chip.getBoundingClientRect();
  if (r.bottom < 0) return closePop(false);
  const w = pop.offsetWidth;
  const left = Math.max(12, Math.min(r.right + 24 - w, document.documentElement.clientWidth - w - 12));
  pop.style.top = `${Math.round(r.bottom + 10)}px`;
  pop.style.left = `${Math.round(left)}px`;
}

function openPop() {
  // 燈號的小窗用鍵盤打開著時，先收掉：兩個會疊在同一個位置
  const ping = document.getElementById("ping");
  if (ping?.getAttribute("aria-expanded") === "true") ping.click();
  if (!pop.isConnected) document.body.append(pop);
  pop.classList.remove("is-closing");
  pop.hidden = false;
  chip.setAttribute("aria-expanded", "true");
  place();
  // 焦點放在小窗本身，不放在「卸載顯存」上：連按兩下 Enter 不該把模型卸掉
  pop.focus({ preventScroll: true });
  addEventListener("pointerdown", onOutside, true);
  addEventListener("focusin", onOutside, true);
  addEventListener("keydown", onKey, true);
  addEventListener("resize", place);
  addEventListener("scroll", place, { passive: true });
}

function closePop(back = true) {
  if (!popOpen()) return;
  const box = pop;
  if (back && box.contains(document.activeElement)) chip.focus({ preventScroll: true });
  box.classList.add("is-closing");
  chip.setAttribute("aria-expanded", "false");
  removeEventListener("pointerdown", onOutside, true);
  removeEventListener("focusin", onOutside, true);
  removeEventListener("keydown", onKey, true);
  removeEventListener("resize", place);
  removeEventListener("scroll", place);
  setTimeout(
    () => {
      if (!box.classList.contains("is-closing")) return;
      box.classList.remove("is-closing");
      box.hidden = true;
    },
    reducedMotion() ? 0 : 160
  );
}

function onOutside(e) {
  if (!e.target.closest?.("#vram-pop, #vram-chip")) closePop(false);
}

function onKey(e) {
  if (e.key === "Escape") {
    // 只收小窗：同一下 Esc 不要連生圖一起停掉
    e.preventDefault();
    e.stopImmediatePropagation();
    closePop();
  }
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(poll, ms);
}

async function poll() {
  timer = 0;
  if (!chip?.isConnected) return unmountVram();
  if (document.hidden) {
    // 背景分頁不問：回到前面時馬上補一次
    if (!hiddenWait) {
      hiddenWait = true;
      document.addEventListener("visibilitychange", onVramVisible);
    }
    return;
  }
  pollCtrl?.abort();
  const ac = (pollCtrl = new AbortController());
  const timeout = setTimeout(() => ac.abort(), 5000);
  let j = null;
  try {
    const r = await fetch("/api/vram", { cache: "no-store", signal: ac.signal });
    j = await r.json();
  } catch {
    /* 一下子問不到或已中止：下一輪 */
  } finally {
    clearTimeout(timeout);
  }
  if (pollCtrl !== ac) return;
  pollCtrl = null;
  // 問的這段時間被拿掉了（斷線）：整個收掉；不然小鈕還在、卻再也沒人排下一輪
  if (!chip?.isConnected) return unmountVram();
  if (j?.ok && j.gpu && j.total > 0) paint(j);
  else if (j?.ok && !j.gpu) {
    // 沒有顯示卡（CPU 跑）：不顯示
    closePop(false);
    chip.hidden = true;
    remember(null);
  }
  settleFree(j);
  schedule(freeing ? FAST : EVERY);
}

const put = (n, text) => n.textContent !== text && (n.textContent = text);

function remember(j) {
  try {
    if (j) localStorage.setItem(LAST, JSON.stringify({ used: j.used, total: j.total }));
    else localStorage.removeItem(LAST);
  } catch {
    /* 無痕模式：下次開頁不先佔位子 */
  }
}

/** 墨線、深淺、小鈕上的數字。 */
function paintUse(j) {
  const part = j.used / j.total;
  for (const n of [chip, pop]) {
    n.style.setProperty("--vram-used", String(part));
    n.dataset.level = part >= 0.92 ? "full" : part >= 0.75 ? "high" : "";
  }
  const num = chip.querySelector(".vram-chip-num");
  const text = gb(j.used);
  if (num.textContent === text) return false;
  num.textContent = text;
  return true;
}

function paint(j) {
  delete chip.dataset.stale;
  if (chip.hidden) {
    chip.hidden = false;
    if (!reducedMotion()) chip.animate([{ opacity: 0, transform: "translateY(-3px)" }, { opacity: 1, transform: "none" }], { duration: DUR.medium, easing: css(CURVE.out) });
  }
  if (paintUse(j)) remember(j);
  const hasUtil = Number.isFinite(j.util);
  const hasTemp = Number.isFinite(j.temp);
  put(pop.querySelector(".vram-name"), j.name || "");
  put(pop.querySelector(".vram-num"), `${(j.used / GB).toFixed(1)} / ${gb(j.total)}`);
  const row = (key, text) => {
    const n = pop.querySelector(`.vram-${key}`);
    n.hidden = !text;
    put(n.querySelector("dd"), text);
    return n;
  };
  row("free", gb(j.total - j.used));
  row("util", hasUtil ? `${j.util}%` : "");
  // 80°C 起轉黃、87°C 起轉紅（多數 NVIDIA 卡 83～90°C 開始降頻）
  row("temp", hasTemp ? `${j.temp}°C` : "").dataset.level = !hasTemp ? "" : j.temp >= 87 ? "hot" : j.temp >= 80 ? "warm" : "";
  let tip = `${j.engine ? "內建引擎" : "ComfyUI"}所在的顯示卡：用掉 ${gb(j.used)}（含其他程式）・可用 ${gb(j.total - j.used)}`;
  if (hasUtil && hasTemp) tip += `・使用率 ${j.util}%・溫度 ${j.temp}°C`;
  if (chip.title !== t(tip)) chip.title = tip;
  const label = `顯存 ${gb(j.used)}`;
  if (chip.getAttribute("aria-label") !== t(label)) chip.setAttribute("aria-label", label);
  last = j;
}

async function unload() {
  if (!chip || chip.dataset.freeing) return;
  const btn = pop.querySelector(".vram-unload");
  const before = last?.used ?? 0;
  // 不用 disabled：按鈕一停用，鍵盤焦點就掉到頁面上
  btn.setAttribute("aria-disabled", "true");
  btn.textContent = "卸載中…";
  chip.dataset.freeing = pop.dataset.freeing = "1";
  try {
    const r = await fetch("/api/vram/free", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || r.statusText);
  } catch (err) {
    doneFree();
    toast(String(err.message || err));
    return;
  }
  if (!chip?.isConnected) return;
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
  if (!chip) return;
  delete chip.dataset.freeing;
  delete pop.dataset.freeing;
  const btn = pop.querySelector(".vram-unload");
  btn.removeAttribute("aria-disabled");
  btn.textContent = "卸載顯存";
}
