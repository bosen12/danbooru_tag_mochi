/**
 * 內建生圖引擎的預熱進度（實驗功能，engine_host.py 的 progress）。
 *
 * ping 帶回 engine.state === "starting" 時才開始：每 0.3 秒問一次 /api/engine 拿 {pct, stage}，
 * 通知頂欄燈號（ping.js 的小圓環）和墨池「ComfyUI 沒開」那一行（app.js 的進度條）。
 * 開好（或失敗）就停，並發 online 讓燈號馬上重探、換成「內建」。開關關著時一個網址都不多打。
 */

/** 引擎啟動的每一段（engine/__main__.py 的 stage()）在畫面上怎麼講。 */
export const WARM_STAGE = {
  launch: "開啟引擎",
  python: "開啟 Python",
  torch: "載入 PyTorch、偵測顯示卡",
  nodes: "載入生圖節點",
  server: "準備接圖",
};

const EVERY = 300;
let timer = 0;
let now = null; // {pct, stage, label}；沒在預熱是 null
const subs = new Set();

/** 現在的預熱進度；沒在預熱回 null。 */
export function engineWarm() {
  return now;
}

/** 進度變了就叫 fn(warm)；warm 是 null 代表預熱結束（開好或失敗）。回傳取消訂閱。 */
export function onEngineWarm(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

function tell() {
  for (const fn of subs) {
    try {
      fn(now);
    } catch (err) {
      console.error(err);
    }
  }
}

/** ping 看到引擎正在開：開始輪詢（已經在輪詢就什麼都不做）。 */
export function watchEngineWarm() {
  if (timer) return;
  timer = setTimeout(poll, 0);
}

async function poll() {
  let j = null;
  try {
    j = await (await fetch("/api/engine", { cache: "no-store", signal: AbortSignal.timeout(5000) })).json();
  } catch {
    /* 一下子問不到：下一輪再問 */
  }
  if (j && j.ok && j.state === "starting") {
    const p = j.progress || {};
    const pct = Math.max(now?.pct || 0, Math.min(1, Number(p.pct) || 0));
    const stage = p.stage || "launch";
    if (now?.pct !== pct || now.stage !== stage) {
      now = { pct, stage, label: WARM_STAGE[stage] || WARM_STAGE.launch };
      tell();
    }
    timer = setTimeout(poll, EVERY);
    return;
  }
  if (!j) {
    timer = setTimeout(poll, EVERY * 4);
    return;
  }
  // 開好了：環填滿、那一行寫「開好了」，燈號馬上重探。伺服器的 ping 會記 2 秒，2.5 秒後再探一次；
  // 這 3 秒裡 timer 還佔著，舊的 ping（還說 starting）叫 watchEngineWarm 也不會重來一輪。
  // 沒開起來（或開關被關掉）：直接收掉，燈號照 ping 講原因。
  dispatchEvent(new Event("online"));
  if (now && j.state === "ready") {
    now = { ...now, pct: 1, stage: "ready", label: "" };
    tell();
    setTimeout(() => dispatchEvent(new Event("online")), 2500);
    timer = setTimeout(() => {
      now = null;
      timer = 0;
      tell();
    }, 3200);
    return;
  }
  now = null;
  timer = 0;
  tell();
}
