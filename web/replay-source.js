// 回放只讀取同源選牌頁剛錄完的那一手，不寫入網址、硬碟或其他分頁。
if (parent === window) location.replace("replay.html");
else {
  window.REPLAY = parent.fillRecording;
  addEventListener("message", e => {
    if (e.origin !== location.origin || e.source !== parent || e.data !== "pause-replay") return;
    const play = document.querySelector("#play");
    if (play.getAttribute("aria-pressed") === "true") play.click();
  });
}
