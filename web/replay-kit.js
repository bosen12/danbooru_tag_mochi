/* 補牌解析的共用小工具：建節點、把數字寫成人話、跟伺服器要資料。 */
import * as M from "./replay-motion.js";
import { english, t } from "./i18n.js";

export const $ = (id) => document.getElementById(id);
export const h = (tag, props, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else if (k === "html") n.innerHTML = v;
    else n.setAttribute(k, v === true ? (k.startsWith("data-") ? "true" : "") : v);
  }
  n.append(...kids.flat(3).filter((x) => x != null && x !== false && x !== ""));
  return n;
};
/** 換成這幾個、照這個順序，已經在對的位置的不碰：整批拆下來再裝回去，瀏覽器要全部重新排版。 */
export const put = (box, nodes) => {
  const keep = new Set(nodes);
  for (const n of [...box.childNodes]) if (!keep.has(n)) n.remove();
  let at = box.firstChild;
  for (const n of nodes) {
    if (n === at) at = at.nextSibling;
    else box.insertBefore(n, at);
  }
};
/** 動畫壞了也不能擋住內容。 */
export const act = (name, ...a) => {
  try {
    return M[name](...a);
  } catch (err) {
    console.warn("motion", name, err);
  }
};
/** 字沒變就不動節點（讀螢幕的不會重念、選到的字不會掉）。英文版畫面上是翻好的字，要先翻再比。 */
export const say = (node, text) => {
  if (node.textContent !== text && node.textContent !== t(text)) node.textContent = text;
};

/* ---------- 數字 ---------- */
export const pct = (p) => (p >= 0.995 ? ">99%" : p >= 0.1 ? `${Math.round(p * 100)}%` : p >= 0.0095 ? `${+(p * 100).toFixed(1)}%` : p > 0 ? "<1%" : "0%");
export const pctN = (p) => (p > 0 && p < 0.005 ? "<1%" : `${Math.round(p * 100)}%`);
export const inHundred = (p) => (p >= 0.995 ? "幾乎每張都有它" : p >= 0.01 ? `100 張裡有 ${Math.round(p * 100)} 張有它` : p > 0 ? `1000 張裡有 ${Math.max(1, Math.round(p * 1000))} 張有它` : "幾乎沒有");
export const bigN = (n) => (english ? Number(n >= 200 ? n.toPrecision(2) : n).toLocaleString("en-US") : n >= 1e4 ? `${n >= 1e5 ? Math.round(n / 1e4) : +(n / 1e4).toFixed(1)} 萬` : n >= 1000 ? `${Math.round(n / 100) * 100}` : n >= 200 ? `${Math.round(n / 10) * 10}` : `${n}`);
export const mb = (n) => Math.round(n / 1e6);
/** 次數有限，真正大概在哪裡（95%）。 */
export const wilson = (k, n) => {
  const z = 1.96, p = k / n, d = 1 + (z * z) / n, m = (p + (z * z) / (2 * n)) / d, e = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, m - e), Math.min(1, m + e)];
};
/** 兩邊的比例真的不一樣，還是次數太少看不出來。 */
export const differs = (a, n, b, m) => {
  if (!n || !m) return false;
  const all = (a + b) / (n + m);
  return Math.abs(a / n - b / m) > 1.96 * Math.sqrt(all * (1 - all) * (1 / n + 1 / m));
};

/* ---------- 伺服器 ---------- */
const BUSY_WAIT = 1500;
const BUSY_TRIES = 40; // 停下來時伺服器還會把手上那一輪算完；單手最久一分鐘。
/** 算不出來的原因：net 連不到、busy 有別人在算、cut 算到一半斷了、run 沒算出來、input 模型認不得這手牌。 */
export class Fail extends Error {
  constructor(kind) {
    super(kind);
    this.kind = kind;
  }
}
const sleep = (ms, signal) => new Promise((ok, no) => {
  const timer = setTimeout(ok, ms);
  signal?.addEventListener("abort", () => (clearTimeout(timer), no(signal.reason)), { once: true });
});
/** 送出去；有別的在算（429）就等它收尾再送。onWait(true) 是正在等。 */
export async function post(path, body, { signal, onWait } = {}) {
  const text = JSON.stringify(body);
  for (let i = 0; ; i++) {
    let r;
    try {
      r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: text, signal });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new Fail("net");
    }
    if (r.status !== 429) return onWait?.(false), r;
    if (i >= BUSY_TRIES) throw new Fail("busy");
    onWait?.(true);
    await sleep(BUSY_WAIT, signal);
  }
}
export async function replay(body, opt) {
  const r = await post("/api/complete/replay", body, opt);
  const data = await r.json().catch(() => ({}));
  if (opt?.signal?.aborted) throw opt.signal.reason;
  if (data.error === "no_model_input") throw new Fail("input");
  if (!r.ok || !data.replay) throw new Fail("run");
  return data.replay;
}
/** 補很多手：一收到就交給 onHand(第幾組, { chain, turn, has })。 */
export async function odds(body, { signal, onWait, onHand, onKnown, onGpu }) {
  const r = await post("/api/complete/odds", body, { signal, onWait });
  if (!r.ok || !r.body) throw new Fail("run");
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "", done = false;
  while (true) {
    let got;
    try {
      got = await reader.read();
    } catch (err) {
      if (signal.aborted) throw err;
      throw new Fail("cut");
    }
    if (got.done) break;
    const lines = (rest + got.value).split("\n");
    rest = lines.pop();
    for (const line of lines) {
      if (!line) continue;
      const row = JSON.parse(line);
      if (Array.isArray(row)) onHand(row[0], { chain: row[1], turn: row[2], has: new Set(row[3]) });
      else if (row.known) onKnown?.(new Set(row.known));
      else if (row.gpu) onGpu?.(row.gpu);
      else if (row.error) throw new Fail(row.error === "no_model_input" ? "input" : "run");
      else if (row.done) done = true;
    }
  }
  if (!done) throw new Fail("cut");
}

/** 停止鈕：進度直接漲在按鈕裡，三個地方同一個樣子。 */
export const stopBtn = (text, v, fn) => h("button", { class: "btn stop-btn pressable", type: "button", style: `--v:${v}`, title: "停下來，已算好的留著", onclick: fn }, h("b", {}, "停止"), h("span", {}, text));
export const btn = (cls, text, fn, x = {}) => h("button", { class: `btn ${cls} pressable`, type: "button", onclick: fn, ...x }, text);
export const viewHead = (title, lead, small, tools) => h("div", { class: "wall-head view-head", "data-has-shots": "true" }, h("h2", {}, title), h("p", {}, lead, small), tools);
export const seg = (label, options, on, pick) => {
  const box = h("div", { class: "segmented", role: "radiogroup", "aria-label": label });
  const move = (e, n) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const b = box.children[(n + d + options.length) % options.length];
    b.focus();
    b.click();
  };
  box.append(...options.map(([k, text, title], n) => h("button", { type: "button", role: "radio", "data-v": k, title, "aria-checked": String(k === on), tabindex: k === on ? 0 : -1, onkeydown: (e) => move(e, n), onclick: () => (box.set(k), pick(k)) }, text)));
  box.set = (k) => {
    for (const b of box.children) {
      const yes = b.dataset.v === String(k);
      b.setAttribute("aria-checked", String(yes));
      b.tabIndex = yes ? 0 : -1;
    }
  };
  return box;
};
/** 最近算過的幾份，按上一頁、切回來不用重算。 */
export function memo(size = 6) {
  const all = new Map();
  return {
    get(k) {
      const v = all.get(k);
      if (v !== undefined) all.delete(k), all.set(k, v);
      return v;
    },
    set(k, v) {
      all.delete(k);
      all.set(k, v);
      if (all.size > size) all.delete(all.keys().next().value);
      return v;
    },
  };
}
