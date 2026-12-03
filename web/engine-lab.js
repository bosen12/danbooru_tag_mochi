/**
 * 實驗功能「內建生圖引擎」的開關（server 的 engine_host.py），和頂欄燈號寫「內建」時點開的面板。
 *
 * 打開後：ComfyUI 沒開（或當掉）時，墨池在背景開內建引擎改送給它；ComfyUI 開了又換回去。
 * 開關存在伺服器（所有裝置共用）。開著沒，看 /api/ping 有沒有帶 engine（關著時 ping 一個欄位都不多），
 * 所以頁面載入時不多打任何網址；只有按開關、點開面板才打 /api/engine。
 */
import { registerLab } from "./lab.js";
import { linkEngine } from "./gen.js";
import { el, openSheet, toast } from "./ui.js";

const NO_RUNTIME = "這台還沒有可以跑內建引擎的環境：先開一次 ComfyUI（墨池會記下它的 Python），或等準備面板問要不要下載內建引擎";

export function mountEngineLab() {
  registerLab({
    key: "engine",
    label: "內建生圖引擎（ComfyUI 沒開時自動用）",
    help: "打開後，ComfyUI 沒開或當掉時，墨池會自己在背景開內建引擎生圖（SDXL 底模＋LoRA，高清修復也行；不開放修臉、姿勢參考，其他底模家族還是要 ComfyUI）；ComfyUI 開了就換回去。有 ComfyUI 的要先開過一次，墨池才知道借用哪個 Python；沒有的，準備面板會問要不要下載內建引擎。",
    enabled: () => !!linkEngine(),
    async set(on) {
      try {
        const r = await fetch("/api/engine", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: !!on }),
        });
        const j = await r.json();
        if (!r.ok || !j.ok) throw new Error(j.error || r.statusText);
        // 開了卻沒有環境可以跑：不要說「開了」讓人以為好了，講下一步
        if (on && !j.available) toast(`內建生圖引擎開了，但${NO_RUNTIME}`, { ms: 9000 });
        else toast(on ? "內建生圖引擎開了：ComfyUI 沒開時會自動改用它" : "內建生圖引擎關了");
      } catch (err) {
        toast(`改不了內建引擎的設定：${err.message || err}`);
      }
      // 燈號馬上重探一次（ping 會帶上／拿掉引擎的狀態）
      dispatchEvent(new Event("online"));
    },
  });
}

const gb = (bytes) => (Number(bytes) > 0 ? `${(Number(bytes) / 1024 ** 3).toFixed(1)} GB` : "—");

function row(name, value, { mono = false } = {}) {
  return el("div", { class: "engine-row" }, el("dt", {}, name), el("dd", mono ? { dataset: { noI18n: "" }, class: "engine-mono" } : {}, value || "—"));
}

/** 頂欄燈號寫「內建」時點開：引擎偵測到的顯示卡、PyTorch、借用的 Python、模型在哪。 */
export async function openEnginePanel() {
  const body = el("div", { class: "engine-panel" }, el("p", { class: "engine-note" }, "讀取中…"));
  const sheet = openSheet("內建生圖引擎", body);
  let j = null;
  try {
    j = await (await fetch("/api/engine", { cache: "no-store" })).json();
  } catch {
    /* 下面照「讀不到」講 */
  }
  if (!sheet || !body.isConnected) return;
  body.replaceChildren();
  if (!j || !j.ok) {
    body.append(el("p", { class: "engine-note" }, "讀不到內建引擎的狀態：伺服器沒回應"));
    return;
  }
  const sys = j.system || {};
  const devices = Array.isArray(sys.devices) ? sys.devices : [];
  const state = { ready: "使用中（ComfyUI 沒開）", starting: "啟動中", failed: "沒開起來", off: "沒在跑（ComfyUI 開著時用 ComfyUI）" }[j.state] || j.state;
  const list = el("dl", { class: "engine-list" }, row("狀態", state));
  if (j.state === "failed" && j.error) list.append(row("原因", j.error));
  if (devices.length) {
    devices.forEach((d, i) => {
      list.append(row(devices.length > 1 ? `顯示卡 ${i + 1}` : "顯示卡", d.name, { mono: true }));
      list.append(row("顯示卡記憶體", `${gb(d.vramTotal)}（現在可用 ${gb(d.vramFree)}）`));
    });
  } else if (j.state === "ready") {
    list.append(row("顯示卡", "讀不到（引擎沒有回報）"));
  }
  if (sys.pytorch) list.append(row("PyTorch", sys.pytorch, { mono: true }));
  if (sys.python) list.append(row("Python", sys.python, { mono: true }));
  const pyPath = sys.pythonPath || "";
  if (pyPath) list.append(row("借用的 Python", pyPath, { mono: true }));
  if (sys.comfyRoot || j.comfyRoot) list.append(row("模型（讀 ComfyUI 的）", sys.comfyRoot || j.comfyRoot, { mono: true }));
  if (sys.modelsDir) list.append(row("模型資料夾", sys.modelsDir, { mono: true }));
  body.append(
    list,
    el("p", { class: "engine-note" }, "內建引擎支援 SDXL 底模＋LoRA 和高清修復；不開放修臉、姿勢參考，其他底模家族要開 ComfyUI。ComfyUI 一開，墨池會自動換回去。")
  );
}
