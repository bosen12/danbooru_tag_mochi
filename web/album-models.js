import { dateLocale, english, t } from "./i18n.js";
/**
 * 作品冊的「模型」：每個底模、每個 LoRA 一張成績單（伺服器 /api/genlog/stats 從出圖日誌算）。
 *   代表作（收藏過的優先）、印好幾張、收藏幾成、撤下幾成、印壞幾張、平均畫多久、常配的牌、最近一次。
 *   點一張：跳到「日誌」，只看用它印的。
 * 只算有日誌之後印的；Hires 是同一張再放大，不重複算。
 */
import { el } from "./ui.js";
import { enter, reducedMotion, DUR } from "./motion.js";
import { viewSrc } from "./gen.js";
import { secs } from "./album-log.js";

const RANK = { general: 0, sensitive: 1, questionable: 2, explicit: 3 };
const pct = (k, n) => (n ? Math.round((k / n) * 100) : 0);

function ago(at) {
  if (!at) return "—";
  const d = Math.floor((Date.now() - at) / 86400000);
  return d <= 0 ? "今天" : d === 1 ? "昨天" : d < 30 ? `${d} 天前` : new Date(at).toLocaleDateString(dateLocale, { month: "numeric", day: "numeric" });
}

/** ctx：{ zh, isCard, sectionOf(tag), openLogFor(name) } */
export function createModels(ctx) {
  let stats = null;
  let failed = false;

  async function load() {
    try {
      const r = await fetch("/api/genlog/stats", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      stats = await r.json();
      failed = false;
    } catch {
      stats = null;
      failed = true;
    }
  }

  function card(m, rating) {
    const best = m.best && m.best.image && (RANK[m.best.rating] ?? 0) <= RANK[rating] ? m.best : null;
    const art = best
      ? el("span", { class: "model-art", style: best.width && best.height ? `aspect-ratio: ${best.width} / ${best.height}` : "" }, el("img", { src: viewSrc(best.image), alt: "", loading: "lazy", decoding: "async", onerror: (e) => e.currentTarget.parentElement.replaceChildren(el("small", {}, "原圖不在了")) }))
      : el("span", { class: "model-art is-empty" }, el("small", {}, m.best ? "代表作在這一級分級看不到" : "還沒有印好的"));
    // 數字和單位放在同一格：英文的單數要自己判斷（1 image），也要有千分位。
    const imgs = (n) => (english ? `${n.toLocaleString(dateLocale)} ${n === 1 ? "image" : "images"}` : `${n.toLocaleString(dateLocale)} 張`);
    const facts = [
      ["印好", imgs(m.n)],
      ["收藏", `${pct(m.fav, m.n)}%`, m.fav ? "good" : ""],
      ["撤下", `${pct(m.discard, m.n)}%`, m.discard ? "bad" : ""],
      ["印壞", imgs(m.failed), m.failed ? "bad" : ""],
      ["平均畫", m.drawMs ? secs(m.drawMs) : "—"],
      ["最近", ago(m.last)],
    ];
    // 常配的牌：跳過每張都有的人數牌（1個女性、單人），看得出這個模型常拿來畫什麼。
    const known = (m.cards || []).filter(ctx.isCard);
    const telling = known.filter((t) => ctx.sectionOf(t) !== "subject");
    const cards = (telling.length ? telling : known).slice(0, 6);
    // 空底模在成績單上叫「預設」。這兩個字要給英文版翻成 Default；真的模型名仍不進字典，免得被誤翻。
    const bareDefault = m.kind === "ckpt" && m.name === "預設";
    // 同名、不同資料夾的兩個底模（A/same、B/same）：伺服器分開算，label 帶資料夾，畫面上才分得出來。
    // 點進日誌用完整路徑找（只用檔名會把兩個資料夾的都找出來）。舊伺服器沒有 label、path 就照舊。
    const shown = m.label || m.name;
    const byPath = !bareDefault && m.label && m.label !== m.name && m.path;
    const titleName = bareDefault ? t("預設") : shown;
    const node = el(
      "button",
      { class: "model-card pressable", type: "button", role: "listitem", dataset: { kind: m.kind }, title: `看用「${titleName}」印的（日誌）` },
      art,
      el(
        "span",
        { class: "model-body" },
        el("b", { class: "model-name", ...(bareDefault ? {} : { dataset: { noI18n: "" } }) }, bareDefault ? m.name : shown),
        el("span", { class: "model-facts" }, facts.map(([k, v, tone]) => el("span", { class: "model-fact", dataset: tone ? { tone } : {} }, el("small", {}, k), el("b", {}, v)))),
        cards.length ? el("span", { class: "model-cards" }, el("small", {}, "常配的牌"), el("span", { class: "album-chips" }, cards.map((t) => el("span", { class: "album-chip", title: t }, ctx.zh(t))))) : null
      )
    );
    node.addEventListener("click", () => {
      // 空底模不要把中文「預設」拿去當搜尋字（日誌裡這欄是空的，英文畫面上它也叫 Default）。
      if (m.kind === "ckpt" && m.name === "預設") ctx.openLogFor({ emptyCkpt: true });
      else if (byPath) ctx.openLogFor(m.path);
      else ctx.openLogFor(m.name);
    });
    return node;
  }

  function section(title, note, list, rating) {
    return el(
      "section",
      { class: "model-section" },
      // 標題和張數中間要有空白：flex 裡看不出來，讀屏才不會念成「Checkpoint16 items」。
      el("h3", { class: "log-day-head" }, title, " ", el("small", {}, note)),
      el("div", { class: "model-grid", role: "list" }, list.map((m) => card(m, rating)))
    );
  }

  function render(container, { query = "", rating = "general" } = {}, { deal = false } = {}) {
    if (failed) {
      container.replaceChildren(el("p", { class: "album-empty" }, "讀不到統計：伺服器沒開、或還是舊版（重開一次伺服器）。"));
      return { shown: 0 };
    }
    if (!stats) {
      container.replaceChildren(el("p", { class: "album-empty" }, "讀取統計…"));
      return { shown: 0 };
    }
    const all = (stats.models || []).filter((m) => m.n + m.failed > 0 && (!query || [m.name, m.label, m.path].some((x) => String(x || "").toLowerCase().includes(query))));
    const ckpts = all.filter((m) => m.kind === "ckpt");
    const loras = all.filter((m) => m.kind === "lora");
    if (!stats.models?.length) {
      container.replaceChildren(
        el("p", { class: "album-hint" }, el("b", {}, "還沒有成績。"), el("span", {}, "從現在起印的每一張都會記下用了哪個底模、哪些 LoRA；收藏喜歡的、撤下不要的，這裡就看得出哪個模型最合你。"), el("a", { class: "btn btn-small", href: "./" }, "去墨池"))
      );
      return { shown: 0 };
    }
    const out = [];
    // 英文版「16 個」會翻成 16 items，跟下面 LoRA 的「19 models」不一樣：直接寫 models。
    const ckptNote = english ? `${ckpts.length} ${ckpts.length === 1 ? "model" : "models"}` : `${ckpts.length} 個`;
    if (ckpts.length) out.push(section("底模", ckptNote, ckpts, rating));
    if (loras.length) out.push(section("LoRA", `${loras.length} 個・一張圖掛幾個就各算一次`, loras, rating));
    if (!out.length) out.push(el("p", { class: "album-empty" }, `找不到「${query}」`));
    container.replaceChildren(...out);
    if (deal && !reducedMotion()) [...container.querySelectorAll(".model-card")].slice(0, 12).forEach((n, i) => enter(n, { delay: DUR.micro + i * 30 }));
    return { shown: all.length, total: stats.total || 0 };
  }

  return {
    load,
    render,
    get loaded() {
      return !!stats || failed;
    },
  };
}
