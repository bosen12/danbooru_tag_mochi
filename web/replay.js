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
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.replay) {
    if (data.error === "no_model_input") throw Error(en ? "Add a card the model recognizes, such as rain or night." : "模型無法用這組牌啟動構想，請再選一張它認得的牌，例如雨或夜晚。");
    if (response.status === 429) throw Error(en ? "Another hand is recording. Try again shortly." : "另一手牌正在錄製，請稍後再試。");
    throw Error(en ? "Recording failed. Check the model and restart the Mochi server." : "無法錄製。請確認補牌模型已安裝，並重啟墨池伺服器。");
  }
  window.fillRecording = data.replay;
  window.replayCardImage = hand.image;
  frame.src = "replay-view.html";
  showReplay(true);
});
edit.onclick = () => {
  frame.contentWindow?.postMessage("pause-replay", location.origin);
  hand.open();
  showReplay(false);
};
resume.onclick = () => showReplay(true);
