import { mountHand } from "./replay-hand.js";
import { mountSeries } from "./replay-series.js";
import { mountOdds } from "./replay-odds.js";
import * as motion from "./replay-motion.js";

const en = document.documentElement.lang === "en";
if (en) {
  document.title = "Fill analysis · Mochi";
  for (const el of document.querySelectorAll("[data-en]")) el.textContent = el.dataset.en;
}
delete document.documentElement.dataset.languagePending;
// 墨池設定裡的「動畫」這一頁也照著（theme.js 會連深淺色一起換，這頁永遠深色，所以只讀這一項）。
try {
  document.documentElement.dataset.motion = localStorage.getItem("mochi.motion.v1") || "auto";
} catch {}
window.replayMotion = motion; // 回放在 iframe 裡，從 parent 拿同一套
const start = document.querySelector("#rp-start");
const frame = document.querySelector("#rp-view");
const compare = document.querySelector("#rp-series");
const odds = document.querySelector("#rp-odds");
const edit = document.querySelector("#rp-back");
const resume = document.querySelector("#rp-return");
const panes = { start, frame, compare, odds };
const BACK = { frame: ["回到解析", "Back to analysis"], compare: ["回到連抽", "Back to draws"], odds: ["回到機率", "Back to odds"] };
const scrolls = {}; // 每一塊各記自己捲到哪
let now = "start";
let last = "frame"; // 「回到…」要回哪一塊：最後看的那個
let series = null;
let chances = null;
let moving = null; // 換畫面還在演：再換一次就先收掉
let pressed = null; // 最後按的地方：墨從那裡暈開

addEventListener("pointerdown", (e) => (pressed = [e.clientX, e.clientY]), { capture: true, passive: true });
addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const r = document.activeElement?.getBoundingClientRect();
  if (r?.width) pressed = [r.left + r.width / 2, r.top + r.height / 2];
}, { capture: true });

const layer = document.createElement("div");
layer.className = "rp-fly"; // 飛的時候才掛 .rh：牌的樣式寫在 .rh 底下
layer.ariaHidden = "true";
document.body.append(layer);

/** 起手牌在這一塊的位置：各塊把自己那幾張標上 data-seed="tag"。看不到的不算。 */
function seedsOf(name) {
  const seeds = new Map();
  let [dx, dy, root] = [0, 0, panes[name]];
  if (name === "frame") {
    root = frame.contentDocument;
    const box = frame.getBoundingClientRect();
    [dx, dy] = [box.left, box.top];
  }
  for (const node of root?.querySelectorAll("[data-seed]") || []) {
    const r = node.getBoundingClientRect();
    if (r.width && r.bottom + dy > 0 && r.top + dy < innerHeight && r.right > 0 && r.left < innerWidth) seeds.set(node.dataset.seed, { node, left: r.left + dx, top: r.top + dy, width: r.width, height: r.height });
  }
  return seeds;
}

/** 墨從按下去的地方暈開（to 換上來）、或收回去（from 讓開），起手牌飛到新的位置。底下那塊等墨蓋滿才收掉。 */
function travel(from, to, scroll, before) {
  moving?.();
  if (motion.calm() || from === to) return;
  const back = to === "start";
  const top = panes[back ? from : to];
  const under = panes[back ? to : from];
  const old = panes[from];
  const [x, y] = pressed || [innerWidth * 0.82, innerHeight * 0.86];
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 40;
  const live = [];
  old.dataset.leaving = back ? "over" : "under";
  old.inert = true;
  if (old !== frame) old.style.top = `${before.top}px`;
  const box = top.getBoundingClientRect();
  const at = `at ${x - box.left}px ${y - box.top}px`;
  const [none, full] = [`circle(0px ${at})`, `circle(${far}px ${at})`];
  top.dataset.ink = "";
  live.push(top.animate([{ clipPath: back ? full : none }, { clipPath: back ? none : full }], { duration: back ? 560 : 820, easing: motion.EASE.inout, fill: "both" }));
  live.push(under.animate(back ? [{ scale: ".985", opacity: 0.35 }, { scale: "1", opacity: 1 }] : [{ scale: "1", opacity: 1 }, { scale: ".985", opacity: 0.35 }], { duration: back ? 560 : 820, easing: motion.EASE.out, fill: "both" }));
  // 暈開的邊緣那一圈水光。
  const rim = document.createElement("i");
  rim.className = "rp-rim";
  rim.style.cssText = `left:${x - far}px;top:${y - far}px;width:${far * 2}px;height:${far * 2}px`;
  document.body.append(rim);
  live.push(rim.animate(back ? [{ scale: "1", opacity: 0 }, { opacity: 0, offset: 0.38 }, { opacity: 0.8, offset: 0.6 }, { scale: "0", opacity: 0 }] : [{ scale: "0", opacity: 1 }, { opacity: 0.7, offset: 0.4 }, { opacity: 0, offset: 0.62 }, { scale: "1", opacity: 0 }], { duration: back ? 560 : 820, easing: motion.EASE.inout, fill: "both" }));
  layer.classList.add("rh");
  const seeds = seedsOf(to);
  const pairs = [...before.seeds].filter(([tag]) => seeds.has(tag)).map(([tag, src]) => [src.ghost, src, seeds.get(tag), seeds.get(tag).node, src.size || seeds.get(tag)]);
  // 牌已經飛走，原來的位置就空著，不要同一張牌看到兩張。
  for (const [tag, src] of before.seeds) if (seeds.has(tag)) live.push(src.node.animate([{ opacity: 0 }, { opacity: 0 }], { duration: back ? 560 : 820 }));
  const flying = motion.fly(layer, pairs, { duration: back ? 560 : 760 });
  const end = () => {
    if (moving !== end) return;
    moving = null;
    delete old.dataset.leaving;
    delete top.dataset.ink;
    old.inert = false;
    old.style.top = "";
    old.hidden = true;
    for (const a of live) a.cancel();
    rim.remove();
    layer.classList.remove("rh");
    for (const ghost of [...layer.children]) motion.drop(ghost);
  };
  moving = end;
  // 分頁在背景時動畫不會走完：到時間也收。飛的牌比墨晚一點落定，留給它們。
  Promise.race([Promise.allSettled([live[0].finished, flying]), new Promise((done) => setTimeout(done, 1800))]).then(end);
}

/** 離開之前先記下起手牌長什麼樣、在哪裡。iframe 裡的牌樣式帶不出來，用選牌區那張代替。 */
function leaveFrom(name) {
  const seeds = seedsOf(name);
  const own = new Map([...start.querySelectorAll("[data-seed]")].map((n) => [n.dataset.seed, n]));
  for (const [tag, s] of seeds) {
    const node = own.get(tag);
    if (!node) {
      seeds.delete(tag);
      continue;
    }
    s.ghost = node.cloneNode(true);
    if (node.offsetWidth) s.size = { width: node.offsetWidth, height: node.offsetHeight };
    s.ghost.removeAttribute("data-seed");
    s.ghost.inert = true;
  }
  return { seeds, top: panes[name].getBoundingClientRect().top };
}

/** 換到選牌（start）、單手解析（frame）、連抽對照（compare）或查機率（odds）。離開的那塊先停下，不在背景繼續播、繼續抽。 */
function show(name) {
  if (now === "frame" && name !== "frame") frame.contentWindow?.postMessage("pause-replay", location.origin);
  if (name !== "compare") series?.stop();
  if (name !== "odds") chances?.stop();
  moving?.();
  const from = now;
  const before = motion.calm() || from === name ? null : leaveFrom(from);
  scrolls[now] = window.scrollY;
  now = name;
  document.documentElement.dataset.seen = ""; // 首頁標題只在剛打開時進場，回來不重播
  for (const [key, pane] of Object.entries(panes)) pane.hidden = key !== name && !(before && key === from);
  const picking = name === "start";
  if (!picking) {
    last = name;
    resume.textContent = BACK[name][en ? 1 : 0];
  }
  edit.hidden = picking;
  resume.hidden = !picking;
  if (before) panes[from].dataset.leaving = "";
  window.scrollTo(0, scrolls[name] || 0);
  if (before) travel(from, name, scrolls[name] || 0, before);
  if (!picking) panes[name].focus({ preventScroll: true });
}

function runSeries(request, note) {
  series?.dispose();
  scrolls.compare = 0;
  series = mountSeries(compare, request, { en, image: hand.image, nameOf: hand.nameOf, past: note.past });
  show("compare");
}

/** past：從墨池帶來的「最近抽過什麼」{ size, on }。查機率那頁自己也能切，切了就用同一手牌重抽。 */
function runOdds(request, note) {
  chances?.dispose();
  const past = note.past && {
    ...note.past,
    set(on) {
      hand.setPast(on);
      const { memory, ...bare } = request;
      runOdds(on ? { ...bare, memory: note.memory } : bare, { ...note, past: { ...note.past, on } });
    },
  };
  chances = mountOdds(odds, request, { en, image: hand.image, find: hand.find, nameOf: hand.nameOf, past, engine: note.engine });
  if (now === "odds") return;
  scrolls.odds = 0;
  show("odds");
}

/** 網址有 ?from=pool：從墨池的抽牌列過來，讀它剛存的那一手（app.js 的 replayHandoff）。少了東西就當沒有。 */
function handoff() {
  if (new URLSearchParams(location.search).get("from") !== "pool") return null;
  try {
    const from = JSON.parse(localStorage.getItem("mochi.replay.from.v1"));
    // 還沒更新的墨池分頁存的沒有這一項：當作沒抽過。
    const { avoid = [], scenes = [], hands = [] } = from.memory || {};
    from.memory = { avoid, scenes, hands };
    const lists = [from.tags, from.words, from.skip, from.heatSkip, avoid, scenes, hands];
    return lists.every(Array.isArray) && from.fill && ["general", "sensitive", "explicit", "free"].includes(from.rating) ? from : null;
  } catch {
    return null;
  }
}

const hand = mountHand(document.querySelector("#rp-hand"), async (request, note) => {
  if (request.series) return runSeries(request, note);
  if (request.odds) return runOdds(request, note);
  const post = () => fetch("/api/complete/replay", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
  }).catch(() => null);
  let response = await post();
  // 連抽、查機率中途停下時，伺服器還會把那一輪算完（一次只算一手）：等它收尾，不當成錯誤。
  for (let i = 0; (series || chances) && response?.status === 429 && i < 40; i++) {
    await new Promise((done) => setTimeout(done, 1500));
    response = await post();
  }
  // 連不上時瀏覽器丟的是英文的「Failed to fetch」，選牌區會原樣寫出來：換成看得懂的話（2026-12-24）。
  if (!response) throw Error(en ? "Can't reach the Mochi server. Make sure it is running, then try again." : "連不到主機：墨池的伺服器沒開，或網路斷了。請確認後再試一次。");
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.replay) {
    if (data.error === "no_model_input") throw Error(en ? "Add a card the model recognizes, such as rain or night." : "模型無法用這組牌啟動構想，請再選一張它認得的牌，例如雨或夜晚。");
    if (response.status === 429) throw Error(en ? "Another hand is recording. Try again shortly." : "另一手牌正在錄製，請稍後再試。");
    throw Error(en ? "Recording failed. Check the model and restart the Mochi server." : "無法錄製。請確認補牌模型已安裝，並重啟墨池伺服器。");
  }
  data.replay.meta.note = note; // 這一手照墨池的設定跑：回放的起手頁要寫出來
  window.fillRecording = data.replay;
  window.replayCardImage = hand.image;
  // 第二手起用 replace：再設一次 src 會在瀏覽器紀錄多一筆，按「上一頁」只有裡面那塊退回去、離不開這一頁（2026-12-24）。
  // 回放把 #這一格 留在自己的網址上，這裡給不帶 # 的網址，新的一手才會重新載入、從頭播。
  // 等裡面那塊畫好才換過去：墨暈開時底下就是這一手，不會先看到空的（或上一手）。
  const ready = new Promise((done) => (frame.addEventListener("load", done, { once: true }), setTimeout(done, 4000)));
  if (motion.calm()) frame.hidden = false;
  else Object.assign(frame, { hidden: false }).dataset.leaving = "wait";
  if (frame.src) frame.contentWindow.location.replace(new URL("replay-view.html", location.href));
  else frame.src = "replay-view.html";
  if (!motion.calm()) await ready;
  delete frame.dataset.leaving;
  show("frame");
}, handoff());
edit.onclick = () => {
  hand.open();
  show("start");
};
resume.onclick = () => show(last);
