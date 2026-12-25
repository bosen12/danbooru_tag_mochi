/**
 * PixAI Tagger 獨立環境安裝與首次下載模型的進度條元件與動效編排。
 *
 * 設計重點：
 *   - 進度條主體用 transform: scaleX(var(--p))（純 GPU 合成、不觸發 reflow）。
 *   - 外層展開／收合用 grid-template-rows: 0fr → 1fr，搭配柔滑淡入，不跳版。
 *   - 原地更新 DOM（不重建節點），讓 CSS transition 與流光掃描不中斷。
 *   - 尊重 prefers-reduced-motion（reducedMotion()）。
 */
import { el } from "./ui.js";
import { reducedMotion, CURVE, DUR, css } from "./motion.js";

export const PIXAI_MODEL = "pixai-tagger-v1.0";
// PixAI 的預設門檻（解析設定上寫的推薦範圍內）。以前拿 WD14 的 0.35／0.85 來用，分數 0.45～0.85 的角色都不會列出來。
export const PIXAI_MIN = { threshold: 0.25, characterThreshold: 0.45 };

/** 沒存過解析模型的人用哪一套：PixAI 裝好了就用它。解析池、墨池和疊印台的「從圖」同一個規則。 */
export const autoTagger = (px) => (px?.ready ? { model: PIXAI_MODEL, ...PIXAI_MIN } : {});

/** 只問 PixAI 裝好沒（不碰 ComfyUI，所以很快；/api/parse 沒開 ComfyUI 時要等兩秒）。問不到回 null。 */
export async function askPixai(signal) {
  try {
    const j = await (await fetch("/api/parse/pixai", { cache: "no-store", signal })).json();
    return j?.ok ? j : null;
  } catch {
    return null;
  }
}

export const isPixaiBusy = (px) =>
  px?.download?.state === "installing_runtime" || px?.download?.state === "downloading";

export function pixaiStageText(dl, { firstUse = false } = {}) {
  if (!dl) return "安裝獨立環境中…";
  if (dl.state === "installing_runtime") {
    const st = String(dl.stage || "");
    if (st === "downloading_uv") return "下載安裝工具…";
    if (st === "installing_python") return "安裝獨立 Python 3.12…";
    if (st.startsWith("resolving")) return "解析加速套件相依…";
    if (st.startsWith("downloading_pkg") || st.startsWith("installing_packages")) {
      return st.includes("cuda") ? "下載 GPU 加速套件…" : "下載 ONNX 套件…";
    }
    if (st.startsWith("unpacking") || st.startsWith("installed")) return "解壓與設定套件…";
    if (st === "checking") return "驗證顯卡加速…";
    return firstUse ? "首次使用・正在安裝獨立環境…" : "安裝獨立環境中…";
  }
  if (dl.state === "downloading") {
    if (dl.file === "config.json") return "下載標籤詞表…";
    return firstUse ? "首次使用・正在下載模型…" : "下載 PixAI 模型…";
  }
  return "準備完成";
}

function formatDetail(dl) {
  if (!dl) return "";
  if (dl.state === "downloading" && Number(dl.total) > 0) {
    const got = (Number(dl.downloaded || 0) / 1e6).toFixed(0);
    const tot = (Number(dl.total || 0) / 1e6).toFixed(0);
    const spd = Number(dl.speed_mbps || 0);
    return spd >= 0.1 ? `${got} / ${tot} MB · ${spd.toFixed(1)} MB/s` : `${got} / ${tot} MB`;
  }
  if (dl.state === "installing_runtime") {
    return dl.detail ? String(dl.detail) : "獨立環境（不影響系統 Python）";
  }
  return "";
}

/**
 * 建立一個可原地更新的流暢進度條元件。
 * @param {{ compact?: boolean, firstUse?: boolean }} [opts]
 */
export function createPixaiMeter({ compact = false, firstUse = false } = {}) {
  const dot = el("span", { class: "pixai-meter-dot", "aria-hidden": "true" });
  const labelEl = el("span", { class: "pixai-meter-label" });
  const pctEl = el("span", { class: "pixai-meter-pct" });
  const sheen = el("span", { class: "pixai-meter-sheen", "aria-hidden": "true" });
  const fill = el("div", { class: "pixai-meter-fill" }, sheen);
  const track = el(
    "div",
    {
      class: "pixai-meter-track",
      role: "progressbar",
      "aria-valuemin": "0",
      "aria-valuemax": "100",
      "aria-valuenow": "0",
    },
    fill
  );
  const stepEl = el("span", { class: "pixai-meter-step", hidden: true });
  const detailEl = el("span", { class: "pixai-meter-detail" });
  const sub = el("div", { class: "pixai-meter-sub" }, stepEl, detailEl);
  const inner = el(
    "div",
    { class: "pixai-meter-inner" },
    el("div", { class: "pixai-meter-head" }, dot, labelEl, pctEl),
    track,
    sub
  );
  const root = el("div", {
    class: compact ? "pixai-meter-wrap is-compact" : "pixai-meter-wrap",
    dataset: { open: "false", done: "false", active: "false" },
  }, inner);

  let lastPhase = "";
  let visualPct = 0;

  const setProgress = (pct, { snap = false } = {}) => {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    visualPct = clamped;
    if (snap) {
      fill.style.transition = "none";
      fill.style.setProperty("--p", String(clamped / 100));
      void fill.offsetWidth;
      fill.style.transition = "";
    } else {
      fill.style.setProperty("--p", String(clamped / 100));
    }
    track.setAttribute("aria-valuenow", String(Math.round(clamped)));
  };

  const open = () => {
    if (root.dataset.open === "true") return;
    root.dataset.open = "true";
  };

  const close = () => {
    root.dataset.open = "false";
    root.dataset.active = "false";
  };

  const update = (dl, { labelOverride = "" } = {}) => {
    if (!dl) return;
    open();
    root.dataset.done = "false";
    root.dataset.active = "true";
    dot.textContent = "";

    const phaseKey = `${dl.state}:${dl.phase_step || 1}`;
    const switchedPhase = lastPhase && lastPhase !== phaseKey;
    lastPhase = phaseKey;

    const rawPct = Math.max(0, Math.min(100, Number(dl.pct) || 0));
    // 同階段單調遞增，不往回跳；切換階段（如步驟 1/2 → 步驟 2/2）時俐落歸零重跑。
    const nextPct = switchedPhase ? rawPct : Math.max(visualPct, rawPct);
    setProgress(nextPct, { snap: switchedPhase });

    const txt = labelOverride || pixaiStageText(dl, { firstUse });
    if (labelEl.textContent !== txt) labelEl.textContent = txt;

    const pctStr =
      dl.state === "downloading"
        ? `${nextPct.toFixed(1)}%`
        : `${Math.round(nextPct)}%`;
    if (pctEl.textContent !== pctStr) pctEl.textContent = pctStr;

    const totalPhases = Number(dl.phase_total || 1);
    const stepNum = Number(dl.phase_step || 1);
    if (totalPhases > 1) {
      const sTxt = `步驟 ${stepNum}/${totalPhases}`;
      if (stepEl.textContent !== sTxt) stepEl.textContent = sTxt;
      stepEl.hidden = false;
    } else {
      stepEl.hidden = true;
    }

    const dTxt = formatDetail(dl);
    if (detailEl.textContent !== dTxt) detailEl.textContent = dTxt;
    sub.hidden = stepEl.hidden && !dTxt;
  };

  const finish = (label = "準備完成") => {
    open();
    root.dataset.done = "true";
    root.dataset.active = "false";
    setProgress(100);
    labelEl.textContent = label;
    pctEl.textContent = "100%";
    dot.textContent = "✓";
    stepEl.hidden = true;
    detailEl.textContent = "";
    sub.hidden = true;
    if (!reducedMotion()) {
      dot.animate(
        [
          { transform: "scale(0.45)", opacity: 0.2 },
          { transform: "scale(1.18)", opacity: 1, offset: 0.58 },
          { transform: "scale(1)", opacity: 1 },
        ],
        { duration: DUR.long, easing: css(CURVE.settle) }
      );
    }
  };

  const reset = () => {
    lastPhase = "";
    visualPct = 0;
    root.dataset.done = "false";
    root.dataset.active = "false";
    setProgress(0, { snap: true });
    dot.textContent = "";
  };

  return { root, open, close, update, finish, reset };
}
