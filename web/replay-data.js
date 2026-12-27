/* 圖庫的統計資料：這台有沒有、要不要下載、下載到哪。畫面只有「圖裡多常見」用得到。
   伺服器的欄位見 setup_tasks.ratios_status（state、stage、progress、can…）；能按哪些鈕只看 can。 */
import { toast } from "./ui.js";
import { t } from "./i18n.js";
import { h, btn, mb } from "./replay-kit.js";
import { calm } from "./replay-motion.js";

const STAGES = [["download", "下載", 0.9], ["verify", "檢查", 0.92], ["unpack", "解開", 0.97], ["rebuild", "整理", 1]];
const GHOST = ["skirt", "long hair", "sailor collar", "smile", "outdoors"]; // 示意用的五張
const DEMO = [0.54, 0.4, 0.3, 0.36, 0.16];
const ERR = { network: "failed", disk: "full", bad_file: "badfile", gone: "gone", failed: "setupfail" };
const NO_BAR = ["offer", "short", "unavailable", "building", "numpy", "broken-build", "net", "error"];

/** onReady()：資料裝好了，重新去數；onChange()：狀態換了，抽牌列要跟著換。retry()：再數一次。 */
export function mountData(ctx, { onReady, onChange, retry }) {
  let kind = ""; // 現在是哪一種畫面；"" 是有資料
  let dl = null, timer = 0, busy = false, drawn = "", say = "", build = 0, best = 0;
  const box = h("div", { class: "fill" });
  const live = h("p", { class: "sr-only", role: "status", "aria-live": "polite" });
  const running = () => dl?.state === "running";
  let misses = 0; // 下載途中問不到伺服器幾次了
  const lost = () => running() && misses >= 3; // 伺服器關了：下載也跟著停了，不要一直寫「下載中」

  function kindOf() {
    if (!dl) return "unavailable";
    if (lost()) return "lost";
    if (dl.state === "running") {
      if (dl.stalled) return "offline";
      if (dl.stage === "download" && dl.progress >= 0.9) return "broken";
      return { download: "downloading", verify: "checking", unpack: "unpacking", rebuild: "preparing" }[dl.stage] || "downloading";
    }
    if (dl.state === "paused") return "canceled";
    if (dl.state === "error") return ERR[dl.error] || "setupfail";
    if (dl.state === "installed" || dl.state === "own") return "";
    return !dl.offered ? "unavailable" : dl.free < dl.need ? "short" : "offer";
  }
  const left = () => (dl.eta == null ? "" : dl.eta > 75 ? `大約 ${Math.round(dl.eta / 60)} 分鐘` : dl.eta > 12 ? `大約 ${Math.ceil(dl.eta / 10) * 10} 秒` : "快好了");
  const size = () => mb(dl.bytes), disk = () => (dl.disk >= 1e9 ? `${(dl.disk / 1e9).toFixed(1)} GB` : `${mb(dl.disk)} MB`);
  const got = () => (dl.stage === "download" && dl.done ? mb(dl.done) : Math.round(Math.min(1, dl.progress / 0.9) * size()));
  const TEXT = {
    offer: ["先下載圖庫的統計資料", () => "有了它，就知道大家畫這種圖時還會畫什麼，每張牌的水位就是它多常出現。不下載的話，另外三種看法照常能用。"],
    short: [() => `硬碟空間不夠，還缺 ${mb(dl.need - dl.free)} MB`, () => `要下載 ${size()} MB，裝好佔 ${disk()}。清出空間再下載；另外三種看法不需要它，照常能用。`],
    downloading: ["下載中", () => [`${got()}／${size()} MB`, dl.speed ? `${(dl.speed / 1e6).toFixed(1)} MB/s` : "", left()].filter(Boolean).join("・")],
    checking: ["正在檢查檔案", () => `${size()} MB 都下載好了，確認沒有壞掉。`],
    unpacking: ["正在解開", () => `解開後佔 ${disk()}。`],
    preparing: ["正在整理", () => "排成查得快的樣子，只要做這一次。"],
    done: ["好了", () => "馬上換成真的牌。"],
    canceled: ["停下來了", () => `已下載的 ${got()} MB 留著，隨時可以接著下載。`],
    offline: ["連線斷了，正在重連…", () => `已下載的 ${got()} MB 還在，接上就會繼續。`],
    lost: ["連不到墨池的伺服器", () => `下載停在這裡。重新打開墨池就能接著下載，已下載的 ${got()} MB 還在。`],
    broken: ["有一小段壞了，正在重抓", () => "只重抓壞掉的那一段，抓好就繼續。"],
    failed: ["連不上下載的地方", () => `檢查網路後再試一次。已下載的 ${got()} MB 還在，會從這裡接著下載。`],
    full: [() => `硬碟空間不夠，還缺 ${Math.max(1, mb(dl.short))} MB`, () => "清出空間再按一次，不用重新下載。"],
    badfile: ["下載的檔案不對", () => "重抓幾次內容還是不對，晚點再試。"],
    gone: ["這個版本的資料下載不到了", () => "更新墨池再試一次。"],
    setupfail: ["沒裝成功", () => "再試一次；還是不行，詳情在 data/setup.log。"],
    unavailable: ["這台沒有圖庫的統計資料", () => "另外三種看法不需要它，現在就能用。"],
    building: ["正在整理這台的圖庫資料", () => (build ? `整理了 ${Math.floor(build * 100)}%。` : "") + "只要做這一次，好了會自己出現。可以先看別的。"],
    numpy: ["這台少了計算用的套件", () => "裝好 NumPy，再打開墨池就能用。另外三種看法照常能用。"],
    "broken-build": ["圖庫資料沒整理成功", () => "重開墨池會再整理一次。另外三種看法照常能用。"],
    net: ["連不到墨池的伺服器", () => "確認它開著，再試一次。手上的牌都還在。"],
    error: ["這次沒算出來", () => "手上的牌都還在，再算一次就好。"],
  };

  async function api(answer) {
    try {
      const r = await fetch(answer ? "/api/setup" : "/api/setup?id=ratios", answer ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: "ratios", answer }) } : { cache: "no-store" });
      const got = await r.json();
      misses = 0;
      if (got.download) take(got.download);
      if (answer && got.error) toast(got.error);
      return got;
    } catch {
      if (answer) toast("連不到墨池的伺服器。確認它開著，再試一次。");
      if (++misses === 3 && running()) take(dl);
    }
    return null;
  }
  async function press(answer) {
    if (busy) return;
    busy = true;
    if (answer === "delete") best = 0;
    const done = await api(answer);
    busy = false;
    if (answer === "delete" && done?.ok) onReady(false);
    if (running()) poll();
  }
  function poll() {
    clearTimeout(timer);
    if (!running()) return;
    timer = setTimeout(async () => ((await api()), poll()), document.hidden || lost() ? 4000 : 600);
  }
  document.addEventListener("visibilitychange", () => !document.hidden && dl?.offered && api().then(poll));

  function take(next) {
    const was = dl?.state, updating = kind === "";
    dl = next;
    best = dl.state === "none" ? 0 : Math.max(best, dl.progress || 0);
    tab();
    if (was === "running" && dl.state === "installed") {
      if (updating) return toast("圖庫資料更新好了。"), line(), onReady(false);
      kind = "done";
      best = 1;
      draw();
      tab();
      return void setTimeout(() => ((kind = ""), tab(), onReady(true)), calm() ? 0 : 1100);
    }
    if (updating || kind === "done") return line();
    if (["building", "numpy", "broken-build", "net", "error"].includes(kind)) return;
    set(kindOf());
  }
  function set(next) {
    if (kind === next && !box.isConnected) return;
    const changed = kind !== next;
    kind = next;
    if (kind) draw();
    tab();
    if (changed) onChange();
  }

  /** 看法鈕上的小進度：人在別的看法也看得到。 */
  function tab() {
    const n = ctx.tab("real");
    if (!n) return;
    const on = dl && (running() || kind === "done" || (["paused", "error"].includes(dl.state) && best > 0));
    n.dataset.dl = on ? ((running() && !lost()) || kind === "done" ? "run" : "stop") : "";
    n.style.setProperty("--dl", best);
    const tip = on ? `圖庫資料 ${Math.floor(best * 100)}%` : "大家畫這種圖時，還會畫什麼";
    if (n.title !== t(tip)) n.title = tip;
  }

  function buttons() {
    const can = new Set(dl?.can || []);
    const ai = btn("btn-ghost", kind === "offer" ? "先不要，看 AI 多常補" : "先看 AI 多常補", () => ctx.go("ai", { focus: true }));
    const drop = can.has("delete") && btn("btn-ghost", "刪掉已下載的", () => press("delete"));
    const start = (text) => can.has("start") && btn("btn-primary", text, () => press("start"));
    if (kind === "offer") return [start("下載"), ai];
    if (kind === "short") return [btn("btn-primary", "清好了，再看一次", () => api()), ai];
    if (kind === "canceled") return [start("接著下載"), drop, ai];
    if (["failed", "full", "badfile", "gone", "setupfail"].includes(kind)) return [start("再試一次"), drop, ai];
    if (kind === "net" || kind === "error") return [btn("btn-primary", "再試一次", retry), ai];
    if (kind === "done") return [];
    if (kind === "lost") return [btn("btn-primary", "再試一次", () => api()), ai];
    if (running()) return [can.has("stop") && btn("btn-ghost", "停止", () => press("stop")), ai];
    return [ai];
  }
  const word = (x) => (typeof x === "function" ? x() : x);
  function draw() {
    const [title, text] = TEXT[kind] || TEXT.error, bar = !NO_BAR.includes(kind), percent = Math.floor(best * 100), able = kind + (dl?.can || []);
    if (drawn !== able) {
      const stage = kind === "done" ? 9 : kind === "broken" ? 0 : STAGES.findIndex((x) => x[0] === dl?.stage), old = box.style.getPropertyValue("--p"), focus = box.contains(document.activeElement);
      box.dataset.state = kind;
      box.dataset.bar = String(bar);
      box.replaceChildren(h("i", { class: "water", "aria-hidden": "true" }),
        h("div", { class: "fill-say" },
          bar ? h("ol", { class: "fill-stages" }, STAGES.map((x, n) => h("li", { "data-s": n < stage ? "past" : n === stage ? "now" : "" }, x[1]))) : "",
          h("h3", {}, word(title)),
          bar ? h("p", { class: "fill-num", role: "progressbar", "aria-label": "圖庫資料的進度", "aria-valuemin": 0, "aria-valuemax": 100 }, h("span", { "data-no-i18n": "" }), h("small", { "data-no-i18n": "" }, "%"), h("em", {}, "全部進度")) : "",
          h("p", { class: "fill-text" }),
          kind === "offer" ? h("p", { class: "quiet" }, `下載 ${size()} MB，會佔硬碟 ${disk()}。之後可以在「怎麼算的」裡刪掉。`) : "",
          h("div", { class: "fill-acts" }, buttons()),
          running() && kind !== "lost" ? h("p", { class: "quiet" }, "可以離開這頁，或關掉網頁，會繼續下載。") : ""),
        h("div", { class: "fill-cards", "aria-hidden": "true" }, GHOST.filter((x) => ctx.lib.byTag.has(x)).map((x, n) => ctx.card(x, { as: "div", p: DEMO[n] })), kind === "offer" ? h("span", {}, "示意") : ""));
      if (old) box.style.setProperty("--p", old);
      if (focus) box.querySelector(".fill-acts .btn")?.focus({ preventScroll: true });
      if (say !== kind) live.textContent = word(title);
      say = kind;
      drawn = able;
    }
    box.style.setProperty("--p", bar ? best : 0);
    const line = box.querySelector(".fill-text"), words = text();
    if (line.textContent !== t(words)) line.textContent = words;
    if (bar) {
      const n = box.querySelector(".fill-num");
      n.firstChild.textContent = percent;
      n.setAttribute("aria-valuenow", percent);
    }
  }

  /* ---------- 已經有資料：在「怎麼算的」最下面 ---------- */
  const keep = h("p", { class: "keep-line" });
  let asking = false;
  function line() {
    if (!dl || dl.state === "own") return keep.replaceChildren();
    if (lost()) return keep.replaceChildren("連不到墨池的伺服器，更新先停在這裡。現在的照常能看。");
    if (running()) {
      const n = Math.floor(best * 100);
      return keep.replaceChildren(h("span", { class: "mini-bar", role: "progressbar", "aria-valuenow": n, "aria-label": "更新圖庫資料", style: `--v:${best}` }), `更新中 ${n}%，照常能看。`, dl.can.includes("stop") ? btn("btn-small btn-ghost", "停止", () => press("stop")) : "");
    }
    if (asking) {
      const no = btn("btn-small btn-ghost", "留著", () => ((asking = false), line()));
      return keep.replaceChildren("刪了就看不到這一頁，要看得再下載一次。", btn("btn-small btn-ghost", "確定刪除", () => ((asking = false), press("delete"))), no);
    }
    const update = dl.update && dl.can.includes("start");
    keep.replaceChildren(update ? h("span", {}, dl.state === "error" || dl.state === "paused" ? "更新停在一半，現在的照常能看。" : `有新的圖庫資料（${size()} MB）。`) : "", update ? h("button", { class: "link-btn", type: "button", onclick: () => press("start") }, "更新") : "",
      dl.can.includes("delete") ? h("span", {}, `下載的圖庫資料佔 ${disk()}。`) : "", dl.can.includes("delete") ? h("button", { class: "link-btn", type: "button", onclick: () => ((asking = true), line(), keep.querySelector("button").focus()) }, "刪除下載的資料") : "");
  }
  let known = false;
  return {
    box, live, keep,
    kind: () => kind,
    /** 伺服器說沒有資料可用。 */
    missing(reply) {
      clearTimeout(timer);
      if (reply.reason === "building") {
        build = reply.progress || 0;
        set("building");
      } else if (reply.reason === "no_dataset") {
        kind = kind || "?";
        dl = reply.download || null;
        best = Math.max(dl?.state === "none" ? 0 : best, dl?.progress || 0);
        set(kindOf() || "unavailable");
        poll();
      } else set(reply.reason === "numpy" ? "numpy" : reply.reason === "build_failed" ? "broken-build" : reply.reason === "numpy_failed" ? "numpy" : "error");
    },
    fail: (k) => set(k === "net" ? "net" : "error"),
    /** 有資料：問一次能不能更新、能不能刪。 */
    ok() {
      kind = "";
      if (!known) known = true, api().then(poll);
      else line();
    },
    stop: () => clearTimeout(timer),
    resume: () => poll(),
  };
}
