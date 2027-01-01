/**
 * 頂欄的連線燈號（「Comfy 已連／未連／連不到主機」）：墨池、疊印台、卡冊、作品冊共用。
 * 以前四頁各寫一份，斷線時有的播「落定」、有的播「拒絕」、有的不播。
 * 第一次畫不演；之後連上播 seat，斷掉播 refuse。onChange(st, ok) 只在狀態真的變了才叫。
 */
import { watchLink, LINK_LABEL, linkEngine } from "./gen.js";
import { openEnginePanel } from "./engine-lab.js";
import { watchEngineWarm, onEngineWarm } from "./engine-warm.js";
import "./warm-stage.js"; // 剛打開時，預熱在畫面中間講
import { seat, refuse } from "./motion.js";
import { el } from "./ui.js";
import { t } from "./i18n.js";

/**
 * 樣子（2026-11-18）：一律寫「Comfy」，旁邊連上是綠點、沒連上是紅叉；完整的狀態（已連、未連、連不到主機）
 * 放在滑鼠提示和讀屏。以前窄一點的螢幕只剩一顆小點，看不出那是 ComfyUI 的燈。
 */
function dress(p) {
  if (p.querySelector(".ping-name")) return;
  p.prepend(el("b", { class: "ping-name", "aria-hidden": "true" }, "Comfy"));
}

/**
 * 正在用內建引擎時，點燈號打開引擎的面板（偵測到的顯示卡）；不然照舊（workflow.js：改 ComfyUI 網址）。
 * 捕獲階段先攔：同一個元素上，捕獲的監聽比 workflow.js 的冒泡監聽先跑。
 */
let viaEngineNow = false;
function hookEnginePanel(p) {
  if (p.dataset.enginePanel) return;
  p.dataset.enginePanel = "1";
  const go = (e) => {
    if (!viaEngineNow) return;
    if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    openEnginePanel();
  };
  p.addEventListener("click", go, true);
  p.addEventListener("keydown", go, true);
}

/**
 * 內建引擎預熱中：紅叉換成一圈慢慢填滿的小圓環，名字寫「內建」、旁邊百分比（engine-warm.js 報）。
 * 開好了圓環填滿、交給下一次 ping 換成綠點和「內建」。
 */
let warmHooked = false;
function hookWarm() {
  if (warmHooked) return;
  warmHooked = true;
  onEngineWarm((w) => {
    const p = document.getElementById("ping");
    if (!p) return;
    dress(p);
    let pct = p.querySelector(".ping-pct");
    // 還在找 ComfyUI（1.5 秒左右）：燈號照舊，不要先寫「內建」；結束預熱時重置 prevKey 讓下一輪 ping 正確重畫。
    if (!w || w.stage === "find" || w.stage === "found") {
      if (p.dataset.warm) prevKey = null;
      delete p.dataset.warm;
      p.style.removeProperty("--warm");
      pct?.remove();
      return;
    }
    p.dataset.warm = w.stage === "ready" ? "done" : "1";
    p.style.setProperty("--warm", String(w.pct));
    const name = p.querySelector(".ping-name");
    const builtIn = t("內建");
    if (name.textContent !== builtIn) name.textContent = builtIn;
    if (!pct) {
      pct = el("b", { class: "ping-pct", "aria-hidden": "true" });
      name.after(pct);
    }
    const n = `${Math.round(w.pct * 100)}%`;
    if (pct.textContent !== n) pct.textContent = n;
    const label = w.stage === "ready" ? "內建引擎開好了" : `內建引擎預熱中：${w.label}`;
    const span = p.querySelector("span");
    const shown = t(label);
    if (span && span.textContent !== shown) span.textContent = shown;
    const title = w.stage === "ready" ? shown : t(`${label}（${n}）`);
    if (p.title !== title) p.title = title;
  });
}

export function pingLoop(onChange) {
  let prev = null;
  let prevKey = null;
  watchLink((st) => {
    const p = document.getElementById("ping");
    // 實驗功能「內建生圖引擎」：正在用它時燈號寫「內建」、開到一半時提示寫「啟動中」（關著時 eng 是 null，跟原本一樣）
    const eng = linkEngine();
    const viaEngine = st === "ok" && !!eng?.active;
    const starting = st === "comfy" && eng?.state === "starting";
    // 開關開著卻開不起來（找不到 Python、啟動失敗）：燈號照舊是 Comfy 未連，提示寫原因
    const failed = st === "comfy" && eng?.state === "failed";
    viaEngineNow = viaEngine;
    if (p) hookEnginePanel(p);
    const knocking = st === "comfy" && eng?.state === "knocking";
    if (starting || knocking) {
      hookWarm();
      watchEngineWarm();
    }
    // 伺服器正在連敲 ComfyUI 的門（1.5 秒左右就有答案）：先不要亮紅叉、寫「沒開」，免得一閃就換成預熱
    if (knocking) return;
    const key = st + (viaEngine ? ":engine" : starting ? ":starting" : failed ? ":failed:" + (eng.error || "") : "");
    if (!p || key === prevKey) return;
    prevKey = key;
    dress(p);
    const ok = st === "ok";
    const wasOk = prev === "ok";
    p.dataset.ok = ok ? "1" : "0";
    p.dataset.link = st;
    // 旁邊有顯存小鈕時（vram-meter.js）「Comfy」兩個字收起來、只留綠點；用內建引擎時名字照寫（styles.css）
    p.toggleAttribute("data-engine", viaEngine || starting);
    // 連不到的是墨池的伺服器（不是 ComfyUI）：燈號的名字跟著寫「主機」。以前照樣寫「Comfy ✕」，
    // 電腦版只看得到這兩個字，會以為是 ComfyUI 沒開、跑去重開 ComfyUI。
    p.querySelector(".ping-name").textContent = st === "net" ? "主機" : viaEngine || starting ? "內建" : "Comfy";
    const label = viaEngine ? "內建引擎已連（點一下看顯示卡）" : starting ? "Comfy 未連，內建引擎預熱中" : failed ? "Comfy 未連，內建引擎沒開起來" : LINK_LABEL[st];
    p.querySelector("span").textContent = label;
    p.title = failed && eng.error ? `${label}：${eng.error}` : label;
    if (prev !== null && ok !== wasOk) (ok ? seat : refuse)(p);
    if (prev === st) return; // 只有引擎換手（燈號字樣變了），連線狀態沒變：不叫 onChange
    const back = prev === "net";
    prev = st;
    onChange?.(st, ok);
    // 主機回來了（伺服器重開、手機的 Tailscale 接回來）：瀏覽器自己的網路一直是通的，不會發 online。
    // 這裡替它發一次 —— 等著重送的偏好名單、群組勾選（synced-list、group-picks-sync）、暫時讀不到的圖（img-wait）、
    // 作品冊、卡冊的次數都聽 online，不用等切分頁才補上（2026-11-22 走查：作品冊的模型頁一直停在「讀不到統計」）。
    if (back) dispatchEvent(new Event("online"));
  });
}
