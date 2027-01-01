/**
 * 實驗功能的開關（AI 助手、內建生圖引擎）。
 *
 * 關著的時候墨池要跟原本一模一樣：頂欄不多一顆鈕、合成池和字盒不多「問助理」、不連任何新的網址。
 * 所以開關不放在頂欄，放在頂欄齒輪「設定」裡（screensaver.js 的設定視窗，手機、電腦都有）。
 * 墨池主頁掛上實驗功能時叫 registerLab()；其他房間沒有登記，這兩個視窗就不出現這一區。
 */
import { el } from "./ui.js";

const hosts = [];

/**
 * 登記一項實驗功能：enabled() 現在開著沒；set(on) 打開／關掉。
 * label、help、key 沒給的是 AI 助手（assistant.js，最早登記的那一項）。key 標在開關上（data-lab），測試靠它找。
 */
export function registerLab(api) {
  hosts.push(api);
}

function row(host) {
  const input = el("input", { type: "checkbox", role: "switch" });
  input.checked = !!host.enabled();
  input.addEventListener("change", () => host.set(input.checked));
  return el(
    "div",
    { class: "saver-row" },
    el("label", { class: "switch lab-switch", dataset: { lab: host.key || "assistant" } }, input, host.label || "AI 助手（聊天室）"),
    el("p", { class: "saver-help" }, host.help || "打開後頂欄多一顆朱色印章（墨池助手），可以用一句話交代助手查牌、配牌、改規則、抽一輪。關掉就跟原本一模一樣，還沒執行的助手操作都會取消。")
  );
}

/** 設定視窗裡的「實驗功能」一區；這一頁沒有實驗功能就回 null。 */
export function labSection() {
  if (!hosts.length) return null;
  return el("section", { class: "lab-section" }, el("h3", {}, "實驗功能"), ...hosts.map(row));
}
