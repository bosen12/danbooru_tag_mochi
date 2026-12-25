import { mountHand } from "./replay-hand.js";
import { mountSeries } from "./replay-series.js";
import { mountOdds } from "./replay-odds.js";

const en = document.documentElement.lang === "en";
if (en) {
  document.title = "Fill analysis · Mochi";
  for (const el of document.querySelectorAll("[data-en]")) el.textContent = el.dataset.en;
}
delete document.documentElement.dataset.languagePending;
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

/** 換到選牌（start）、單手解析（frame）、連抽對照（compare）或查機率（odds）。離開的那塊先停下，不在背景繼續播、繼續抽。 */
function show(name) {
  if (now === "frame" && name !== "frame") frame.contentWindow?.postMessage("pause-replay", location.origin);
  if (name !== "compare") series?.stop();
  if (name !== "odds") chances?.stop();
  scrolls[now] = window.scrollY;
  now = name;
  for (const [key, pane] of Object.entries(panes)) pane.hidden = key !== name;
  const picking = name === "start";
  if (!picking) {
    last = name;
    resume.textContent = BACK[name][en ? 1 : 0];
  }
  edit.hidden = picking;
  resume.hidden = !picking;
  window.scrollTo(0, scrolls[name] || 0);
  if (!picking) panes[name].focus({ preventScroll: true });
}

function runSeries(request) {
  series?.dispose();
  scrolls.compare = 0;
  series = mountSeries(compare, request, { en, image: hand.image });
  show("compare");
}

function runOdds(request) {
  chances?.stop();
  scrolls.odds = 0;
  chances = mountOdds(odds, request, { en, image: hand.image, find: hand.find, nameOf: hand.nameOf });
  show("odds");
}

const hand = mountHand(document.querySelector("#rp-hand"), async (request) => {
  if (request.series) return runSeries(request);
  if (request.odds) return runOdds(request);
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
  window.fillRecording = data.replay;
  window.replayCardImage = hand.image;
  // 第二手起用 replace：再設一次 src 會在瀏覽器紀錄多一筆，按「上一頁」只有裡面那塊退回去、離不開這一頁（2026-12-24）。
  // 回放把 #這一格 留在自己的網址上，這裡給不帶 # 的網址，新的一手才會重新載入、從頭播。
  if (frame.src) frame.contentWindow.location.replace(new URL("replay-view.html", location.href));
  else frame.src = "replay-view.html";
  show("frame");
});
edit.onclick = () => {
  hand.open();
  show("start");
};
resume.onclick = () => show(last);
