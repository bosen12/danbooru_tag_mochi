import { mountHand } from "./replay-hand.js";

const en = document.documentElement.lang === "en";
if (en) {
  document.title = "Fill replay · Mochi";
  for (const el of document.querySelectorAll("[data-en]")) el.textContent = el.dataset.en;
}
delete document.documentElement.dataset.languagePending;
const frame = document.querySelector("#rp-view");
const edit = document.querySelector("#rp-back");
const resume = document.querySelector("#rp-return");
const start = document.querySelector("#rp-start");
let scroll = 0;
function showReplay(show) {
  if (show) scroll = window.scrollY;
  frame.hidden = edit.hidden = !show;
  start.hidden = resume.hidden = show;
  window.scrollTo(0, show ? 0 : scroll);
  if (show) frame.focus();
}
const hand = mountHand(document.querySelector("#rp-hand"), async (request) => {
  const response = await fetch("/api/complete/replay", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
  }).catch(() => null);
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
  showReplay(true);
});
edit.onclick = () => {
  frame.contentWindow?.postMessage("pause-replay", location.origin);
  hand.open();
  showReplay(false);
};
resume.onclick = () => showReplay(true);
