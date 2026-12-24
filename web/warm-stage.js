/**
 * 剛打開時，內建引擎的預熱放在畫面中間講（2026-12-24 專案主：啟動也要是一種體驗，不要縮在角落）。
 *
 * 長相就是左下角準備面板那一張（styles.css 的 .setup-*：墨滴、標題百分比、階段、進度條），只是擺在中間、
 * 進度條勻速往前走。畫成一池水的那版專案主說醜，退掉了：不要再另外設計一種樣子。
 *
 *   找 ComfyUI　標題流光；找到了就說一聲，收進右上角的燈號
 *   預熱引擎　　標題的百分比和進度條一起走
 *   開好了　　　墨滴轉綠，縮進右上角的燈號
 *
 * 不壓暗、不擋滑鼠。人一動手（點、打字、捲動）就讓開：電腦版滑到左下角、變成準備面板的那一張；手機收進燈號。
 * 只在「剛打開、還沒動手」時出現；用到一半 ComfyUI 當掉的預熱，照舊只在燈號和左下角講。
 * 動的全是 transform／opacity，交給合成器：開機時主執行緒和顯示卡都在忙，它也不頓。
 */
import { CURVE, DUR, css, dropAnimated, reducedMotion, settle } from "./motion.js";
import { engineWarm, onEngineWarm, warmFlow } from "./engine-warm.js";
import { el } from "./ui.js";
import { t } from "./i18n.js";

const ASIDE_KEY = "mochi.warm.aside"; // 這次預熱已經讓開過：換房間不要又跳到中間
let soon = 4000; // 打開這一頁到這時候之前，可以等中間那一張出來（開場演完再往後算）
const LEAST = 1500; // 剩不到這麼久就開好：不出來了，免得一閃
let mode = "none"; // none／center（在中間）／leaving（正在飛走）／aside（讓開了，交給左下角）／done（在中間演到完）
let root = null;
let parts = null;
let run = null; // 進度條那一段動畫
let plan = 0; // 現在這一段走到幾點（performance.now），跟新的差不多就不重排
let touched = false;
const subs = new Set();

const introOn = () => !!document.querySelector("canvas.ink-intro");
const small = () => matchMedia("(max-width: 40rem)").matches;
const stored = () => {
  try {
    return sessionStorage.getItem(ASIDE_KEY) === "1";
  } catch {
    return false;
  }
};
const store = (on) => {
  try {
    on ? sessionStorage.setItem(ASIDE_KEY, "1") : sessionStorage.removeItem(ASIDE_KEY);
  } catch {
    /* 存不了就只記這一頁。 */
  }
};

/**
 * 預熱由中間這一張在講（或剛打開、馬上就要出來）：左下角的準備面板先不要列同一件事。
 * 手機讓開之後也不列：面板在手機上會把整頁往下推一格，正要按的東西就跑掉了；燈號上有一樣的數字。
 */
export function warmStageHolds() {
  if (mode === "aside") return small() && !!engineWarm();
  return mode !== "none" || (free() && (introOn() || performance.now() < soon));
}
/** 中間正在演、正在飛走、演完了：左下角不要跟著冒出一張空的「偵測中…」。 */
export function warmStageShows() {
  return mode === "center" || mode === "leaving" || mode === "done";
}
/** 換人講的時候（讓開了、演完了）叫 fn()。 */
export function onWarmStage(fn) {
  subs.add(fn);
}

const free = () => !touched && !stored() && !document.querySelector("dialog[open]");

function set(next) {
  if (mode === next) return;
  mode = next;
  if (next === "center") document.documentElement.dataset.warmStage = "";
  else delete document.documentElement.dataset.warmStage;
  for (const fn of subs) fn();
}

/* ---------- 卡片 ---------- */

function build() {
  const title = el("b", { class: "setup-title" });
  const note = el("small", {});
  const bar = el("i", {});
  const card = el(
    "div",
    { class: "setup-panel warm-card", dataset: { soloWarm: "1", phase: "active" } },
    el("div", { class: "setup-head" }, el("span", { class: "setup-drop" }), title),
    el("div", { class: "setup-item" }, el("span", { class: "setup-body" }, note, el("span", { class: "setup-meter" }, el("span", { class: "setup-bar" }, bar))))
  );
  const slide = el("div", { class: "warm-slide" }, card);
  root = el("div", { class: "warm-stage", "aria-hidden": "true" }, slide); // 燈號和抽牌列那行會唸，這裡不重複唸
  parts = { slide, card, title, note, bar };
}

const say = (node, text) => {
  // 英文版畫面上是翻好的字：比的時候也要翻
  if (node.textContent !== t(text)) node.textContent = text;
};

const at = (p) => `translateX(${((p - 1) * 100).toFixed(3)}%)`;

/** 進度條照預估勻速走；跟手上這一段差不多就不重排。 */
function fill() {
  const f = warmFlow();
  if (reducedMotion()) return void (parts.bar.style.transform = at(f.to === 1 ? 1 : f.from)); // 減少動態：數字變了才跟著換一次
  const end = performance.now() + f.ms;
  if (run && Math.abs(end - plan) < 40) return;
  plan = end;
  const old = run;
  parts.bar.style.transform = at(f.to);
  run = f.ms ? parts.bar.animate([{ transform: at(f.from) }, { transform: at(f.to) }], { duration: f.ms, easing: "linear" }) : null;
  old?.cancel();
}

function paint(w) {
  root.dataset.stage = w.stage;
  const over = w.stage === "ready" || w.stage === "found";
  parts.card.dataset.scanning = w.stage === "find" ? "1" : "";
  parts.card.dataset.phase = over ? "ready" : "active";
  if (w.stage === "find") {
    say(parts.title, "正在找 ComfyUI");
    say(parts.note, "沒開的話，換內建引擎上場");
    return;
  }
  say(parts.title, w.stage === "found" ? "ComfyUI 接上了" : w.stage === "ready" ? "內建引擎開好了" : `內建引擎預熱中 ${Math.round(w.pct * 100)}%`);
  say(parts.note, over ? "可以生圖了" : w.label);
  fill();
}

/* ---------- 出場、讓開、收尾 ---------- */

function enter(w) {
  build();
  document.body.append(root);
  set("center");
  paint(w);
  if (reducedMotion()) return;
  parts.card.animate([{ transform: "translateY(18px) scale(0.97)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: DUR.xl, easing: css(CURVE.out) });
}

function clear() {
  dropAnimated(root);
  root = parts = run = null;
}

/** 縮進右上角的燈號，燈號接住、亮一下。hurry：人在等著用，一開始就快。 */
function home(next, hurry = false) {
  if (!root) return;
  const r = document.querySelector("#ping i")?.getBoundingClientRect();
  set("leaving");
  if (!r?.width || reducedMotion()) {
    return settle(root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.short, fill: "forwards" })).then(() => (clear(), set(next)));
  }
  const me = parts.card.getBoundingClientRect();
  const dx = r.left + r.width / 2 - (me.left + me.width / 2);
  const dy = r.top + r.height / 2 - (me.top + me.height / 2);
  const opts = { duration: hurry ? DUR.xl : DUR.story, fill: "forwards" };
  // 左右和上下走不同的曲線，合起來是一道弧；大小跟著上下那一層。
  parts.slide.animate([{ transform: "none" }, { transform: `translateX(${dx}px)` }], { ...opts, easing: css(hurry ? CURVE.out : CURVE.inOut) });
  settle(
    parts.card.animate([{ transform: "none", opacity: 1 }, { opacity: 0.9, offset: 0.7 }, { transform: `translateY(${dy}px) scale(0.04)`, opacity: 0 }], {
      ...opts,
      easing: css(hurry ? CURVE.out : CURVE.travel),
    })
  ).then(() => {
    clear();
    set(next);
    document.querySelector("#ping i")?.animate([{ transform: "scale(1)" }, { transform: "scale(1.9)" }, { transform: "scale(1)" }], { duration: DUR.xl, easing: css(CURVE.out) });
  });
}

/** 人動手了：讓開。滑到左下角，停在準備面板的位置，換成那一張（同一個長相，看起來就是它自己滑過去）。 */
function aside() {
  if (mode !== "center") return;
  store(true);
  const w = engineWarm();
  if (small() || !w || w.stage === "find" || w.stage === "found") return home("aside", true);
  set("leaving");
  const from = parts.card.getBoundingClientRect();
  root.dataset.docked = "";
  const to = parts.card.getBoundingClientRect();
  const hand = () => {
    const mine = root;
    set("aside"); // 準備面板這時補上那一列，在同一個位置淡進來
    setTimeout(() => root === mine && clear(), DUR.medium);
  };
  if (reducedMotion()) return hand();
  settle(parts.slide.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: "none" }], { duration: DUR.xl, easing: css(CURVE.out) })).then(hand);
}

function finish(w) {
  paint(w);
  const mine = root;
  setTimeout(() => root === mine && mode === "center" && home("done"), DUR.breath);
}

function change(w) {
  if (!w) {
    // 演完了（done）不動；開到一半失敗、開關被關掉：收掉，原因由左下角和燈號講。
    store(false);
    if (mode === "center") home("aside");
    else if (mode === "none") set("aside");
    return;
  }
  if (mode === "center") return w.stage === "ready" || w.stage === "found" ? finish(w) : paint(w);
  if (mode === "leaving" && parts && "docked" in root.dataset) return paint(w);
  if (mode !== "none" || introOn() || document.prerendering) return;
  if (!free()) return set("aside");
  start(w);
}

function start(w) {
  if (w.stage === "ready" || w.stage === "found" || (w.stage !== "find" && warmFlow().ms < LEAST)) return;
  enter(w);
}

if (typeof document !== "undefined") {
  onEngineWarm(change);
  // 開場的墨退開一個洞、或開場結束：接著登場。
  for (const name of ["mochi:intro-ebb", "mochi:intro-done"])
    addEventListener(name, () => {
      soon = performance.now() + 1500;
      const w = engineWarm();
      if (mode === "none" && w && free() && !(name === "mochi:intro-done" && introOn())) start(w);
    });
  const KINDS = ["pointerdown", "keydown", "wheel"];
  const hand = () => {
    if (introOn()) return; // 略過開場的那一下不算
    touched = true;
    if (mode === "center") aside();
    else if (mode === "none") set("aside");
    for (const type of KINDS) removeEventListener(type, hand, true);
  };
  for (const type of KINDS) addEventListener(type, hand, { capture: true, passive: true });
}
