/**
 * 第一次使用的準備面板：伺服器在背景做的事（setup_tasks.py → /api/setup）攤在畫面左下角。
 *   卡面下載、LoRA Manager、放大模型、姿勢參考、烘焙卡面：進度一行一行跟著更新；
 *   要問的（姿勢參考、成人卡面、角色卡面）在這裡按；要重開 ComfyUI 也是這裡一顆鈕（透過 ComfyUI-Manager）。
 * 什麼都不用做的人（第二次以後）完全看不到它。四個房間共用，頁面載入就自己掛上。
 * 伺服器端的 setup_tasks 只在這個檔存在的版面才會開（server.py main）。
 */
import { el } from "./ui.js";
import { t } from "./i18n.js";
import { DUR, CURVE, css, reducedMotion } from "./motion.js";
import { engineWarm, onEngineWarm } from "./engine-warm.js";
import { onWarmStage, warmStageHolds, warmStageShows } from "./warm-stage.js";

const POLL_MS = 2500;
// 有東西在動（偵測中、帶進度條的預熱）：問快一點，進度條才跟得上
const POLL_LIVE_MS = 600;
const ICON = { wait: "…", check: "", run: "", ask: "?", restart: "↻", done: "✓", skip: "–", error: "!" };
// 一項一項亮起來的間隔：新出現的列照順序排隊進場，每列先掃描一次（「偵測中」的感覺）再落定
const REVEAL_GAP = 240;
const SCAN_MS = DUR.xl; // 跟 CSS 的 setup-scan（--dur-xl）同長
let revealUntil = 0;
// 答案按鈕的字（中文是原文，英文版由 i18n 換）。
const ANSWER = {
  lora: [["yes", "允許", true], ["no", "這次不要"], ["never", "不要再問"]],
  pose: [["yes", "安裝", true], ["no", "這次不要"], ["never", "不要再問"]],
  face: [["yes", "安裝", true], ["no", "這次不要"], ["never", "不要再問"]],
  tagger: [["yes", "安裝", true], ["no", "這次不要"], ["never", "不要再問"]],
  bake: [["yes", "烘", true], ["no", "這次不要"]],
  bake_adult: [["yes", "烘", true], ["no", "這次不要"]],
  bake_chars: [["yes", "烘", true], ["no", "這次不要"], ["never", "不要再問"]],
  civitai: [["yes", "補", true], ["no", "這次不要"], ["never", "不要再問"]],
};

let box = null;
let list = null;
let foot = null;
let note = null;
let help = null; // 有步驟沒完成時，底下那句「怎麼辦」
let quiet = null; // 第一次拿到時就已經好了（或不用做）的項目：不列出來
let timer = 0;
// 收合記在這個分頁：墨池、疊印台、卡冊、作品冊是四個頁面，不記的話每換一頁又展開
//（手機上它在最上面，會蓋住頁籤和分級）。
const COLLAPSED_KEY = "mochi.setup.collapsed";
// 收著的時候冒出新的問題（要不要烘、要不要裝）就打開：記下這個分頁看過哪些問題。
const ASKED_KEY = "mochi.setup.asked";
// 有步驟沒完成的那張：按「知道了」關掉的是哪幾項（同樣那幾項不再跳出來，四個房間都一樣；又壞了別的才再說）。
const DISMISSED_KEY = "mochi.setup.dismissed";
// 哪幾項沒完成已經打開給人看過（看過又自己收起來的，換到別的房間照樣收著）。
const BROKEN_KEY = "mochi.setup.broken";
const stored = (key) => {
  try {
    return sessionStorage.getItem(key) || "";
  } catch {
    return "";
  }
};
const store = (key, value) => {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* 存不了就只記這一頁。 */
  }
};
let collapsed = stored(COLLAPSED_KEY) === "1";
// 這個分頁自己按過收合／展開：照按的，不再自動收合或打開。
let chosen = stored(COLLAPSED_KEY) !== "";
let finishedAt = 0;
let dismissed = stored(DISMISSED_KEY);
let last = null; // 最近一次拿到的：中間的預熱畫面讓開時，馬上照它補一列

function render(snap) {
  last = snap;
  if (!snap || !snap.started) return hide();
  // 這一頁打開時就已經好了的不列：連「下載好了，重新整理就有圖」也不列 —— 這一頁本來就載到新圖了。
  if (!quiet) quiet = new Set(snap.items.filter((it) => it.state === "done" || it.state === "skip").map((it) => it.id));
  // 引擎預熱在畫面中間演（warm-stage.js）的時候，這裡不重複列；人一動手它讓開，才落到這裡來
  const centre = warmStageHolds();
  const shown = snap.items
    .filter((it) => !quiet.has(it.id) && it.state !== "idle" && !(centre && it.id === "engine_warm" && it.state !== "error"))
    .map(inStep);
  const reload = shown.some((it) => it.reload);
  // 有步驟沒完成、其他的都做完了（或只剩等 ComfyUI 開）：不能說「準備完成」就收起來，留著等人看過、按關掉。
  const errors = shown.filter((it) => it.state === "error");
  const onlyWaits = shown.some((it) => it.state === "wait") && shown.every((it) => ["error", "done", "skip", "wait"].includes(it.state));
  const broken = errors.length > 0 && (!snap.active || onlyWaits);
  const brokenSig = errors.map((it) => `${it.id} ${it.text}`).join("|");
  if (broken && dismissed === brokenSig) return hide();
  if (!snap.active && !reload && !broken) {
    if (!shown.length) return hide();
    // 都好了：說一聲再收起來。
    finishedAt ||= Date.now();
    if (Date.now() - finishedAt > 6000) return hide();
  }
  // 什麼都還沒有：中間那一池正在講（或剛打開、馬上就要講）時，角落不要先冒出一張空的「偵測中…」
  if (!shown.length && !snap.restart && (warmStageShows() || centre)) return hide();
  // 只剩在等（ComfyUI 沒開）：沒有要按的、也沒有進度可看，只留一行標題
  //（以前列八行一模一樣的「等 ComfyUI 開起來」，在電腦上蓋住半個字盒）。ComfyUI 一開、開始跑就自己打開。
  const pending = shown.filter((it) => it.state !== "done" && it.state !== "skip");
  const waiting = snap.active && pending.length > 0 && pending.every((it) => it.state === "wait");
  if (!box && !chosen) collapsed = waiting;
  if (!box) mount();
  document.documentElement.dataset.setup = "";
  // 內容沒變就不重畫：按鈕被換掉的話，滑鼠正要按、鍵盤焦點都會落空。
  const sig = JSON.stringify([snap.active, snap.restart, broken, shown]);
  if (sig === box.dataset.sig) return;
  box.dataset.sig = sig;
  const done = shown.filter((it) => it.state === "done" || it.state === "skip").length;
  // 伺服器剛開、每一步都還沒動（全是 idle）：不寫「0/0」。
  // 不用「準備好了」：導覽最後一步也是這句，英文版只能翻成同一句（Ready to create）。
  const warm = shown.find((it) => it.id === "engine_warm" && it.state === "run");
  box.querySelector(".setup-title").textContent = broken
    ? errors.length > 1 ? `有 ${errors.length} 項沒準備好` : `沒準備好：${errors[0].title}`
    : !snap.active
    ? "準備完成"
    : warm
      ? `內建引擎預熱中 ${Math.round((Number(warm.progress) || 0) * 100)}%`
      : waiting
      ? `第一次使用：${pending[0].text}（還有 ${pending.length} 項）`
      : shown.length
        ? `第一次使用：準備中 ${done}/${shown.length}`
        : "偵測中…";
  // 還沒有任何一項有結果（伺服器剛開、開著內建引擎的寬限那幾秒）：標題流光，看得出正在查
  box.dataset.scanning = shown.length ? "" : "1";
  // 標題已顯示預熱名稱與百分比，單項時只需在下方補上階段和進度條。
  box.dataset.soloWarm = warm && shown.length === 1 ? "1" : "";
  const wasBroken = stored(BROKEN_KEY) === brokenSig;
  if (broken) store(BROKEN_KEY, brokenSig);
  box.dataset.phase = broken ? "failed" : !snap.active ? "ready" : waiting ? "waiting" : "active";
  box.dataset.collapsed = collapsed ? "true" : "false";
  // 一列一列比：只有進度字變了（卡面下載 40% → 45%）就只換那行字，不重做整列 ——
  // 以前整個清單重建，旁邊詢問列的「安裝／這次不要」跟著換新，手指按下去的那顆已經不在了。
  const old = new Map([...list.children].map((n) => [n.dataset.key, n]));
  const fresh = [];
  const changed = [];
  const nodes = mergeWaits(shown).map((it) => {
    const key = it.titles.join("|");
    const shape = JSON.stringify([it.id, it.state, it.titles, typeof it.progress === "number", it.impact, it.retry]);
    const prev = old.get(key);
    if (prev && prev.dataset.shape === shape) {
      const body = prev.querySelector(".setup-body");
      let small = body.querySelector(":scope > small:not(.setup-impact)");
      if (it.text) {
        if (!small) body.insertBefore((small = el("small", {})), body.querySelector(".setup-impact, .setup-answers"));
        // 英文版畫面上是翻好的字：比的時候也要翻（web6 英文版是畫完再翻）。
        if (small.textContent !== t(it.text)) small.textContent = it.text;
      } else small?.remove();
      meter(prev, it);
      return prev;
    }
    const li = row(it);
    li.dataset.key = key;
    li.dataset.shape = shape;
    (prev ? changed : fresh).push(li);
    return li;
  });
  if (nodes.length !== list.children.length || nodes.some((n, i) => list.children[i] !== n)) {
    const was = box.getBoundingClientRect();
    list.replaceChildren(...nodes);
    choreograph(fresh, changed, was);
  }
  const acts = [];
  if (snap.restart) acts.push(el("button", { class: "btn btn-small btn-primary", type: "button", onclick: restart }, "重開 ComfyUI"));
  if (reload) acts.push(el("button", { class: "btn btn-small", type: "button", onclick: () => location.reload() }, "重新整理看新圖"));
  if (broken) acts.push(el("button", { class: "btn btn-small", type: "button", onclick: () => dismiss(brokenSig) }, "知道了"));
  foot.replaceChildren(...acts);
  foot.hidden = !acts.length;
  const how = !broken ? "" : errors.some((it) => it.retry) ? "先看網路和磁碟空間，再按「再試一次」，已經下載好的不會重抓。先關掉也可以，下次啟動墨池會再試。" : "先關掉也可以，下次啟動墨池會再檢查。";
  if (help.textContent !== t(how)) help.textContent = how;
  // 內容換好才量：展開的過場要長到新內容的大小。
  const asking = shown.filter((it) => it.state === "ask").map((it) => it.id).join();
  if (asking && asking !== stored(ASKED_KEY)) setCollapsed(false);
  // 收著的時候冒出沒完成的：跟冒出新問題一樣打開，不然只看得到一行標題。
  else if (broken && !wasBroken) setCollapsed(false);
  else if (!chosen && collapsed !== waiting) setCollapsed(waiting, false);
  store(ASKED_KEY, asking);
}

/**
 * 進場的編排（專案主 2026-12-03：照順序顯示出來、要有即時在偵測的感覺）。
 *   新出現的列：排隊一列一列進來（從左邊揭開＋往上落），進來時一道掃描線劃過整列、圖示先是轉動的偵測環，
 *     掃完才落定成它的狀態（✓、?、進度條…），圖示彈一下。後一批接在前一批後面排，不會同時冒出來。
 *   狀態換了的列（偵測中 → 好了、問題 → 跑起來）：圖示彈一下、整列亮一下底色。
 *   面板長高：從舊的大小長到新的（FLIP），不是一下跳大。
 */
function choreograph(fresh, changed, was) {
  if (reducedMotion()) return;
  const now = performance.now();
  let at = Math.max(0, revealUntil - now);
  for (const li of fresh) {
    const delay = at;
    at += REVEAL_GAP;
    li.dataset.scan = "1";
    li.style.setProperty("--scan-delay", `${delay}ms`);
    li.animate(
      [
        { opacity: 0, transform: "translateY(6px)", clipPath: "inset(0 100% 0 0)" },
        { opacity: 1, transform: "none", clipPath: "inset(0 0 0 0)" },
      ],
      { duration: DUR.xl, delay, easing: css(CURVE.out), fill: "backwards" }
    );
    setTimeout(() => {
      if (!li.isConnected) return;
      delete li.dataset.scan;
      pop(li);
    }, delay + SCAN_MS);
  }
  revealUntil = now + at;
  for (const li of changed) {
    pop(li);
    li.animate(
      [{ backgroundColor: "color-mix(in oklch, var(--color-pool) 16%, transparent)" }, { backgroundColor: "transparent" }],
      { duration: DUR.story, easing: css(CURVE.out) }
    );
  }
  const nowRect = box.getBoundingClientRect();
  if (was.width && box.dataset.collapsed !== "true" && Math.abs(nowRect.height - was.height) > 1) {
    box._size?.cancel();
    box.style.overflow = "hidden";
    box._size = box.animate([{ height: `${was.height}px` }, { height: `${nowRect.height}px` }], { duration: DUR.long, easing: css(CURVE.out) });
    box._size.onfinish = box._size.oncancel = () => (box.style.overflow = "");
  }
}

function pop(li) {
  li.querySelector(".setup-icon")?.animate(
    [{ transform: "scale(0.4)", opacity: 0.2 }, { transform: "scale(1.22)", opacity: 1, offset: 0.55 }, { transform: "scale(1)" }],
    { duration: DUR.long, easing: css(CURVE.settle) }
  );
}

/** 帶進度（內建引擎預熱）的列：一道墨線跟著 progress 走滿，右邊寫百分比。只換數字和 --setup-p，不重建。 */
function meter(li, it) {
  if (typeof it.progress !== "number") return;
  const p = Math.max(0, Math.min(1, it.progress));
  li.style.setProperty("--setup-p", String(p));
  const pct = li.querySelector(".setup-pct");
  const n = `${Math.round(p * 100)}%`;
  if (pct && pct.textContent !== n) pct.textContent = n;
}

// 等同一件事的併成一行：名字排在一起，「等 ComfyUI 開起來」只寫一次。
// 同一個原因跳過的也併（用內建引擎時，裝進 ComfyUI 的五項同一句「ComfyUI 開了會接著準備」）。
function mergeWaits(items) {
  const rows = [];
  for (const it of items) {
    const merge = it.state === "wait" || (it.state === "skip" && it.text);
    const same = merge && rows.find((r) => r.state === it.state && r.text === it.text);
    if (same) same.titles.push(it.title);
    else rows.push({ ...it, titles: [it.title] });
  }
  return rows;
}

/**
 * 收合／展開。面板大小直接跳的話（手機上寬度 359 → 202px）很突兀：從舊的大小長到新的，
 * 展開時清單跟著淡進來。量大小用 FLIP：先量、切狀態、再量，從舊的動到新的。
 */
function setCollapsed(v, remember = true) {
  const was = box.getBoundingClientRect();
  collapsed = v;
  if (remember) store(COLLAPSED_KEY, v ? "1" : "0");
  box.querySelector(".setup-head").setAttribute("aria-expanded", v ? "false" : "true");
  box.dataset.collapsed = v ? "true" : "false";
  if (reducedMotion() || !was.width) return;
  const now = box.getBoundingClientRect();
  if (Math.abs(now.width - was.width) < 1 && Math.abs(now.height - was.height) < 1) return;
  box._size?.cancel();
  box.style.overflow = "hidden";
  box._size = box.animate([{ width: `${was.width}px`, height: `${was.height}px` }, { width: `${now.width}px`, height: `${now.height}px` }], { duration: DUR.short, easing: css(CURVE.out) });
  box._size.onfinish = box._size.oncancel = () => (box.style.overflow = "");
  if (!v) for (const n of [list, help, note]) n.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: DUR.short, delay: 60, easing: css(CURVE.out), fill: "backwards" });
}

// 跑很久的（烘幾百張卡面、下載 2.5 GB）可以停；已經做好的留著，下次啟動接著做或再問。
const STOPPABLE = new Set(["bake", "bake_adult", "bake_chars", "pose", "face", "tagger", "engine", "civitai"]);
// 上面沒列到的新步驟（setup_tasks.py 加了、這裡忘了補）：照伺服器給的 answers 顯示，不能一顆鈕都沒有、答不了。
const ANSWER_FALLBACK = { yes: ["yes", "安裝", true], no: ["no", "這次不要"], never: ["never", "不要再問"] };
const RETRY = [["retry", "再試一次", true]];
const answersOf = (it) => ANSWER[it.id] || (it.answers || []).map((a) => ANSWER_FALLBACK[a]).filter(Boolean);

function row(it) {
  const answers = it.state === "ask" ? answersOf(it) : it.state === "error" && it.retry ? RETRY : it.state === "run" && STOPPABLE.has(it.id) ? [["stop", "停止"]] : [];
  const li = el(
    "li",
    { class: "setup-item", dataset: { state: it.state } },
    el("span", { class: "setup-icon", "aria-hidden": "true" }, ICON[it.state] ?? ""),
    el(
      "span",
      { class: "setup-body" },
      it.titles?.length > 1 ? el("b", { class: "setup-names" }, it.titles.map((name) => el("span", {}, name))) : el("b", {}, it.title),
      it.text ? el("small", {}, it.text) : null,
      it.impact ? el("small", { class: "setup-impact" }, it.impact) : null,
      typeof it.progress === "number"
        ? el(
            "span",
            { class: "setup-meter", dataset: { done: it.state === "done" ? "1" : "" } },
            el("span", { class: "setup-bar", "aria-hidden": "true" }, el("i")),
            el("em", { class: "setup-pct", dataset: { noI18n: "" } })
          )
        : null,
      answers.length
        ? el(
            "span",
            { class: "setup-answers" },
            answers.map(([value, label, primary]) =>
              el("button", { class: "btn btn-small" + (primary ? " btn-primary" : ""), type: "button", onclick: () => send(it.id, value) }, label)
            )
          )
        : null
    )
  );
  meter(li, it);
  return li;
}

function mount() {
  list = el("ul", { class: "setup-list" });
  foot = el("div", { class: "setup-foot" });
  note = el("p", { class: "setup-note", role: "status", "aria-live": "polite" });
  help = el("p", { class: "setup-note", role: "status", "aria-live": "polite" });
  const head = el(
    "button",
    { class: "setup-head", type: "button", "aria-expanded": collapsed ? "false" : "true", onclick: () => {
      chosen = true;
      setCollapsed(!collapsed);
    } },
    el("span", { class: "setup-drop", "aria-hidden": "true" }),
    el("b", { class: "setup-title" }),
    el("span", { class: "setup-chev", "aria-hidden": "true" })
  );
  box = el("section", { class: "setup-panel", id: "setup-panel", "aria-label": "第一次使用的準備" }, head, list, help, note, foot);
  document.body.append(box);
}

function hide() {
  clearTimeout(timer);
  timer = 0;
  box?.remove();
  box = null;
  delete document.documentElement.dataset.setup;
}

function dismiss(sig) {
  store(DISMISSED_KEY, sig);
  // 存不了的瀏覽器：至少這一頁關得掉。
  dismissed = sig;
  hide();
  // 還在等 ComfyUI 開：之後開始準備、又壞了別的，要接得上。
  if (last?.active) schedule();
}

async function send(id, answer) {
  note.textContent = "";
  // 再試一次又失敗：理由一樣也要再說一遍，不能當成已經關掉的那張。
  if (answer === "retry") {
    dismissed = "";
    store(DISMISSED_KEY, "");
    store(BROKEN_KEY, "");
  }
  let shouldSchedule = true;
  try {
    const r = await fetch("/api/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, answer }) });
    const data = await r.json();
    if (!data.ok && data.error) note.textContent = data.error;
    render(data);
    shouldSchedule = Boolean(data?.active || box);
  } catch (e) {
    note.textContent = String(e.message || e);
  }
  if (shouldSchedule) schedule();
}

function restart() {
  send("restart", "");
  note.textContent = "ComfyUI 重開中，大約半分鐘";
}

/** 預熱那一列的數字跟燈號用同一個（engine-warm.js 自己勻速走的），不要兩個地方差幾趴。 */
function inStep(it) {
  const w = it.id === "engine_warm" && it.state === "run" ? engineWarm() : null;
  return w?.label ? { ...it, progress: w.pct, text: w.label } : it;
}
onEngineWarm(() => box && last && render(last));
// 換人講的那一刻手上的可能是兩秒前的（開到一半失敗，還寫著預熱中）：先畫，馬上再問一次
onWarmStage(() => last && (render(last), schedule(100)));

// 連續幾次問不到伺服器（重開、一下子斷線）。
let misses = 0;
let waitingVisible = false;
const onSetupVisible = () => {
  if (document.hidden) return;
  waitingVisible = false;
  document.removeEventListener("visibilitychange", onSetupVisible);
  schedule(0);
};

async function poll() {
  timer = 0;
  if (document.hidden) {
    if (!waitingVisible) {
      waitingVisible = true;
      document.addEventListener("visibilitychange", onSetupVisible);
    }
    return;
  }
  let snap = null;
  try {
    const r = await fetch("/api/setup", { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    snap = await r.json();
  } catch {
    // 伺服器一下子沒回應：面板留著（不要讓進度突然消失），越等越久再問（2.5、5、10…最多 30 秒）。
    // 以前這裡寫「下一輪再問」，可是下面只有拿到資料才排下一輪：斷一次就再也不問，準備到一半的進度整塊不見。
    misses += 1;
    if (box && note) note.textContent = "連不到伺服器，等一下再問…";
    return schedule(Math.min(POLL_MS * 2 ** misses, 30000));
  }
  misses = 0;
  render(snap);
  const live = snap?.items?.some((it) => it.state === "check" || (it.state === "run" && typeof it.progress === "number"));
  if (snap && snap.started && (snap.active || box)) schedule(live ? POLL_LIVE_MS : POLL_MS);
}

function schedule(wait = POLL_MS) {
  clearTimeout(timer);
  timer = setTimeout(poll, wait);
}

if (typeof document !== "undefined" && !navigator.webdriver) poll();
