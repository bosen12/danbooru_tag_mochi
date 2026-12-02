/**
 * 實驗功能「內建生圖引擎」的開關（server 的 engine_host.py）。
 *
 * 打開後：ComfyUI 沒開（或當掉）時，墨池在背景開內建引擎改送給它；ComfyUI 開了又換回去。
 * 開關存在伺服器（所有裝置共用）。開著沒，看 /api/ping 有沒有帶 engine（關著時 ping 一個欄位都不多），
 * 所以頁面載入時不多打任何網址；只有按開關才 POST /api/engine。
 */
import { registerLab } from "./lab.js";
import { linkEngine } from "./gen.js";
import { toast } from "./ui.js";

export function mountEngineLab() {
  registerLab({
    key: "engine",
    label: "內建生圖引擎（ComfyUI 沒開時自動用）",
    help: "打開後，ComfyUI 沒開或當掉時，墨池會自己在背景開內建引擎生圖（SDXL 底模＋LoRA；高清修復、修臉、其他底模家族還是要 ComfyUI）；ComfyUI 開了就換回去。要先開過一次 ComfyUI，墨池才知道借用哪個 Python。",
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
        toast(on ? "內建生圖引擎開了：ComfyUI 沒開時會自動改用它" : "內建生圖引擎關了");
      } catch (err) {
        toast(`改不了內建引擎的設定：${err.message || err}`);
      }
      // 燈號馬上重探一次（ping 會帶上／拿掉引擎的狀態）
      dispatchEvent(new Event("online"));
    },
  });
}
