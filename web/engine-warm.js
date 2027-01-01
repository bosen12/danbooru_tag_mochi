/**
 * 內建生圖引擎的預熱進度（實驗功能，engine_host.py 的 progress）。
 *
 * ping 帶回 engine.state 是 "knocking"（ComfyUI 沒人接，伺服器正在連敲）或 "starting" 時才開始問 /api/engine，
 * 通知中間那一張卡片（warm-stage.js）、頂欄燈號（ping.js 的小圓環）和墨池「ComfyUI 沒開」那一行（app.js）。
 * 開好（或失敗）就停，並發 online 讓燈號馬上重探、換成「內建」。開關關著時一個網址都不多打。
 *
 * 進度自己往前走：伺服器說「大概還要幾秒」（上次開機量到的），這裡照那個速度勻速走（flow），
 * 問到新的數字只修正速度，不跳格、不倒退。以前每 0.3 秒收一個數字、補一小截，看起來一頓一頓。
 */
import { DUR } from "./motion.js";

/** 引擎啟動的每一段（engine/__main__.py 的 stage()）在畫面上怎麼講。 */
export const WARM_STAGE = {
  launch: "開啟引擎",
  python: "開啟 Python",
  torch: "載入 PyTorch、偵測顯示卡",
  nodes: "載入生圖節點",
  server: "準備接圖",
};

const EVERY = 600;
const EVERY_CLOSE = 250; // 正在敲門、快開好了：問密一點，好的那一刻馬上接上
const ALMOST = 0.985; // 真的開好之前最多走到這裡
let timer = 0;
let ticker = 0;
let now = null; // {pct, stage, label}；沒在預熱是 null。stage：find（在找 ComfyUI）、found（找到了）、上面那幾段、ready
let flow = { from: 0, to: 0, t0: 0, ms: 0 };
const subs = new Set();

/** 現在的預熱進度；沒在預熱回 null。 */
export function engineWarm() {
  return now;
}

/** 進度變了（整數百分比、階段、速度）就叫 fn(warm)；warm 是 null 代表預熱結束（開好或失敗）。回傳取消訂閱。 */
export function onEngineWarm(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

/** 現在走到哪、往哪走、還要多久：{from, to, ms}。拿去做一段勻速的 transform，不用每格算。 */
export function warmFlow() {
  const t = performance.now();
  return { from: where(t), to: flow.to, ms: Math.max(0, flow.t0 + flow.ms - t) };
}

function where(t) {
  return flow.ms ? flow.from + (flow.to - flow.from) * Math.min(1, Math.max(0, (t - flow.t0) / flow.ms)) : flow.to;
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

const show = (p) => Math.floor(p * 100 + 1e-6) / 100;

/** 下一個整數百分比到的那一刻才通知（文字只在數字真的變了才重畫）。 */
function tick() {
  clearTimeout(ticker);
  if (!now || !flow.ms) return;
  const t = performance.now();
  const p = show(where(t));
  if (p > now.pct) {
    now = { ...now, pct: p };
    tell();
  }
  const left = flow.t0 + flow.ms - t;
  if (left <= 0) return;
  const next = flow.t0 + ((p + 0.01 - flow.from) / (flow.to - flow.from)) * flow.ms;
  ticker = setTimeout(tick, Math.min(left, Math.max(16, next - t)) + 1);
}

function go(to, ms) {
  const t = performance.now();
  const from = where(t);
  flow = { from, to: Math.max(from, to), t0: t, ms: to > from ? ms : 0 };
}

/** 伺服器給的進度 {pct, stage, eta}：第一次直接從那裡開始；之後只有跟自己估的差很多才改速度。 */
function follow(p, stage) {
  const eta = Math.max(400, (Number(p.eta) || 0) * 1000);
  const label = WARM_STAGE[stage] || WARM_STAGE.launch;
  const started = !!now && now.stage !== "find";
  if (!started) flow = { from: 0, to: Math.min(ALMOST, Math.max(0, Number(p.pct) || 0)), t0: 0, ms: 0 };
  const left = flow.t0 + flow.ms - performance.now();
  const off = !started || Math.abs(left - eta) > Math.max(350, eta * 0.12);
  if (off) go(ALMOST, eta);
  const changed = !started || now.stage !== stage;
  if (!off && !changed) return;
  now = { pct: Math.max(started ? now.pct : 0, show(where(performance.now()))), stage, label };
  tell();
  tick();
}

/** ping 看到引擎正在開（或正在敲 ComfyUI 的門）：開始問（已經在問就什麼都不做）。 */
export function watchEngineWarm() {
  if (timer) return;
  timer = setTimeout(poll, 0);
}

let pollMisses = 0;

/** 結束：停 hold 毫秒讓畫面演完，再變回 null。這段時間 timer 占著，伺服器記著 2 秒的舊 ping 不會讓它重來一輪。 */
function end(hold, notifyOnline = true) {
  clearTimeout(ticker);
  pollMisses = 0;
  if (notifyOnline) {
    dispatchEvent(new Event("online"));
    setTimeout(() => dispatchEvent(new Event("online")), 2500);
  }
  tell();
  timer = setTimeout(() => {
    timer = 0;
    if (!now) return;
    now = null;
    tell();
  }, hold);
}

async function poll() {
  if (document.hidden) {
    timer = setTimeout(poll, 3000);
    return;
  }
  let j = null;
  try {
    j = await (await fetch("/api/engine", { cache: "no-store", signal: AbortSignal.timeout(5000) })).json();
  } catch {
    /* 一下子問不到：下一輪再問 */
  }
  if (!j) {
    pollMisses++;
    if (pollMisses >= 15) {
      now = null;
      return end(2600, false);
    }
    timer = setTimeout(poll, Math.min(15000, EVERY * 2 * Math.min(pollMisses, 8)));
    return;
  }
  pollMisses = 0;
  if (j.ok && j.state === "knocking") {
    if (!now) {
      now = { pct: 0, stage: "find", label: "" };
      tell();
    }
    timer = setTimeout(poll, EVERY_CLOSE);
    return;
  }
  if (j.ok && j.state === "starting") {
    const p = j.progress || {};
    follow(p, p.stage || "launch");
    timer = setTimeout(poll, (Number(p.eta) || 0) < 2 ? EVERY_CLOSE : EVERY);
    return;
  }
  // 開好了：走滿、寫「開好了」，燈號馬上重探。伺服器的 ping 會記 2 秒，2.5 秒後再探一次。
  if (now && j.ok && j.state === "ready") {
    go(1, DUR.long);
    now = { pct: 1, stage: "ready", label: "" };
    return end(3200);
  }
  // 敲到一半 ComfyUI 開好了
  if (now?.stage === "find" && j.ok && j.state !== "failed" && j.state !== "ready") {
    go(1, DUR.long);
    now = { pct: 0, stage: "found", label: "" };
    return end(2600);
  }
  // 沒開起來（或開關被關掉）：直接收掉，燈號照 ping 講原因。
  const had = Boolean(now);
  now = null;
  end(2600, had);
}
