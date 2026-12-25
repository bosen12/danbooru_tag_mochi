/**
 * 從舊版搬資料（設定 → 從舊版搬資料，2026-12-01 專案主）。
 *
 * 一個視窗、五步，換步驟時同一個視窗換內容（swapSheet，高度滑過去）：
 *   1. 貼上舊版的資料夾 → 偵測（/api/import/scan）
 *   2. 勾要搬的（偵測到幾個、會新增幾個、兩邊都有的留哪邊；舊版沒有的灰掉；金鑰、config.json 預設不勾）
 *   3. 確認：合併規則、會先備份、卡面只補缺的
 *   4. 進度條：伺服器在背景搬（/api/import/start），這邊每 300ms 問一次 /api/import/status
 *   5. 好了：每一項結果、備份在哪；重新整理網頁；搬了 config.json 的話提示重開墨池
 * 規則都在伺服器那邊（data_import.py）。瀏覽器裡的東西（規則、成品牆、廢字簍）不是檔案，搬不了：第 2 步寫明。
 */
import { el, openSheet, swapSheet } from "./ui.js";
import { reducedMotion, DUR, CURVE, css, swapIn } from "./motion.js";

const LAST_KEY = "mochi.import.lastPath";

export const IMPORT_ITEM_ZH = {
  cards: "卡面",
  fav_chars: "偏好角色",
  ai_fill_skip: "補牌跳過清單",
  fav_hand: "偏好卡牌",
  fav_groups: "偏好卡牌的群組",
  groups: "卡片群組（含每段勾的群組）",
  decks: "牌組",
  custom: "自製牌",
  album: "作品冊",
  log: "出圖日誌",
  usage: "卡冊的使用次數",
  workflows: "自訂工作流程",
  server: "伺服器設定（ComfyUI 位址、負面提示詞、卡面提示詞）",
  config: "config.json（埠、路徑等）",
  secrets: "金鑰（Discord、Telegram）與 AI 助手連線設定",
};

const MB = (b) => (b / 1048576).toFixed(b >= 10485760 ? 0 : 1);

/** 偵測結果寫成一句話。 */
export function importSummary(it) {
  if (!it.found) return "舊版沒有";
  if (it.error) return `讀不到：${it.error}`;
  switch (it.key) {
    case "cards":
      if (it.busy) return it.busy;
      // replace：新版是舊提示詞、舊版已經照新詞庫重烘的那幾張（換成舊版的，新版就不用再烘）
      if (it.add && it.replace) return `補 ${it.add} 張新版沒有的卡面、換掉 ${it.replace} 張新版還是舊提示詞的（${MB(it.bytes)} MB）`;
      if (it.replace) return `換掉 ${it.replace} 張新版還是舊提示詞的卡面（${MB(it.bytes)} MB），舊版已經照新詞庫烘好`;
      return it.add ? `補 ${it.add} 張新版沒有的卡面（${MB(it.bytes)} MB），已有的不動` : "新版都有了，不用補";
    case "fav_chars":
    case "ai_fill_skip":
    case "fav_hand":
      return `${it.total} 張，新的 ${it.add} 張`;
    case "groups":
    case "fav_groups":
    case "decks":
    case "custom":
      // 兩邊都有的留改得比較晚的（data_import.py 的 plan_by_id）。只寫有的那幾段；英文版照「、」一段一段翻。
      if (it.total === it.add) return `${it.total} 個，都是新的`;
      return [
        `${it.total} 個：新的 ${it.add} 個`,
        it.replace ? `舊版改得比較晚的 ${it.replace} 個換成舊版的` : "",
        it.keep ? `兩邊都有的 ${it.keep} 個留新版的` : "",
        it.gone ? `搬過又在新版刪掉的 ${it.gone} 個不搬` : "",
      ].filter(Boolean).join("、");
    case "album":
    case "workflows":
      return it.replace ? `${it.total} 個檔：新的 ${it.add} 個、同名的 ${it.replace} 個用舊版的` : `${it.total} 個檔，都是新的`;
    case "log":
      return `${it.total} 筆，新的 ${it.add} 筆`;
    case "usage":
      return `${it.total} 張牌的次數，兩邊都有的取大的`;
    case "config":
      return "兩邊都有的設定用舊版的；要重開墨池才會套用";
    case "secrets":
      return "兩邊都有的用舊版的；要重開墨池才會套用。AI 助手的金鑰不存在檔案裡，搬完要到 AI 助手設定重新貼上";
    default:
      return "兩邊都有的設定用舊版的";
  }
}

async function post(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

const getStatus = async () => {
  const r = await fetch("/api/import/status", { cache: "no-store" });
  return r.json();
};

export async function openDataImport() {
  let handle = null;
  let path = "";
  try {
    path = localStorage.getItem(LAST_KEY) || "";
  } catch {}
  let scanned = null;
  let picked = new Set();
  let poll = 0;
  // 關掉視窗：停止問進度（晚到的回應也不再排下一次）。
  let closed = false;
  const stopPoll = () => {
    closed = true;
    clearTimeout(poll);
  };

  const show = (title, body, foot) => {
    if (closed) return;
    if (!handle) handle = openSheet(title, body, { wide: true, foot, onClose: stopPoll });
    else swapSheet(handle, title, body, foot);
  };

  // ---------- 1. 貼路徑
  function stepPath(error = "") {
    const input = el("input", { class: "input di-path", type: "text", value: path, placeholder: "例如 D:\\Mochi-v1.9", "aria-label": "舊版墨池的資料夾", spellcheck: "false" });
    // 不標 data-no-i18n：路徑是使用者打的（值不會被翻），提示字和無障礙標籤要照常翻成英文。
    const err = el("p", { class: "di-error", role: "alert", hidden: !error }, error);
    const go = el("button", { class: "btn btn-primary", type: "button" }, "偵測");
    const run = async () => {
      path = input.value.trim();
      if (!path) {
        input.focus();
        return;
      }
      go.disabled = true;
      go.textContent = "偵測中…";
      try {
        scanned = await post("/api/import/scan", { path });
        try {
          localStorage.setItem(LAST_KEY, path);
        } catch {}
        picked = new Set(scanned.items.filter((it) => it.found && it.on && !it.error && !(it.key === "cards" && (it.busy || !(it.add || it.replace)))).map((it) => it.key));
        stepPick();
      } catch (e) {
        go.disabled = false;
        go.textContent = "偵測";
        err.textContent = e.message;
        err.hidden = false;
        swapIn(err, e.message);
      }
    };
    go.addEventListener("click", run);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") run();
    });
    show(
      "從舊版搬資料",
      el(
        "div",
        { class: "di" },
        el("p", { class: "di-lead" }, "裝了新版之後，把舊版的卡面、偏好角色、偏好卡牌、群組、牌組、自製牌、作品冊搬過來。貼上舊版墨池的資料夾（有 start.bat、server.py 的那一層；桌面版貼安裝資料夾 Mochi），先看看有哪些可以搬。"),
        el("label", { class: "di-label" }, "舊版的資料夾", input),
        err
      ),
      [go]
    );
    requestAnimationFrame(() => input.focus({ preventScroll: true }));
  }

  // ---------- 2. 勾要搬的
  function stepPick() {
    const rows = scanned.items.map((it) => {
      const usable = it.found && !it.error && !(it.key === "cards" && (it.busy || !(it.add || it.replace)));
      const box = el("input", { type: "checkbox", class: "di-check", checked: picked.has(it.key) || null, disabled: !usable || null });
      box.addEventListener("change", () => {
        if (box.checked) picked.add(it.key);
        else picked.delete(it.key);
        row.dataset.on = String(box.checked);
        start.disabled = !picked.size;
      });
      const row = el(
        "label",
        { class: "di-row", dataset: { on: String(picked.has(it.key)), off: String(!usable), key: it.key } },
        box,
        el(
          "span",
          { class: "di-row-main" },
          el("span", { class: "di-row-name" }, IMPORT_ITEM_ZH[it.key] || it.key, it.secret ? el("span", { class: "di-tag di-tag-warn" }, "金鑰") : null, it.restart ? el("span", { class: "di-tag" }, "要重開") : null),
          el("span", { class: "di-row-sum" }, importSummary(it))
        )
      );
      return row;
    });
    const start = el("button", { class: "btn btn-primary", type: "button", disabled: !picked.size || null, onclick: stepConfirm }, "下一步");
    show(
      "要搬哪些",
      el(
        "div",
        { class: "di" },
        el("p", { class: "di-from" }, "舊版：", el("code", { dataset: { noI18n: "" } }, scanned.root)),
        el("div", { class: "di-list", role: "group", "aria-label": "要搬的項目" }, rows),
        el("p", { class: "di-note" }, "墨池的規則（每段抽幾個、尺度格）、成品牆、廢字簍存在瀏覽器裡，不是檔案，這裡搬不了。用同一個瀏覽器、同一個網址（同一個埠）開新版會自動沿用；桌面版有自己的儲存區，跟瀏覽器互相讀不到，要重新設定。")
      ),
      [el("button", { class: "btn", type: "button", onclick: () => stepPath() }, "換一個資料夾"), start]
    );
  }

  // ---------- 3. 確認
  function stepConfirm() {
    const names = scanned.items.filter((it) => picked.has(it.key)).map((it) => IMPORT_ITEM_ZH[it.key]);
    // 讀不到的那幾項勾不了、結果也不會列出來：這裡先講，不然會以為全搬完了、把舊版刪掉。
    const unread = scanned.items.filter((it) => it.found && it.error).map((it) => IMPORT_ITEM_ZH[it.key] || it.key);
    const secret = scanned.items.some((it) => picked.has(it.key) && it.secret);
    show(
      "確定要搬嗎？",
      el(
        "div",
        { class: "di" },
        el("p", { class: "di-lead" }, "要搬：", el("b", {}, names.join("、"))),
        el(
          "ul",
          { class: "di-warn" },
          el("li", {}, "合併，不是整份蓋掉：新版自己有的都留著。"),
          el("li", {}, "牌組、群組、自製牌兩邊都有的，留改得比較晚的那個；看不出先後就留新版的。以前搬過、在新版刪掉的不會搬回來。"),
          el("li", {}, "作品、工作流程、日誌、設定兩邊都有的，換成舊版的。"),
          el("li", {}, "會動到的檔先備份到旁邊的 import-backup-日期時間 資料夾，搬壞了可以拿回來。"),
          el("li", {}, "卡面只補新版沒有的，新版已有的不會被蓋掉。"),
          el("li", {}, "搬的時候先不要在別的分頁改偏好、群組、牌組。"),
          unread.length ? el("li", { class: "di-warn-strong" }, "有讀不到的，這次不搬，先別刪掉舊版的資料夾：", el("b", {}, unread.join("、"))) : null,
          secret ? el("li", { class: "di-warn-strong" }, "勾了金鑰：舊版的 Discord、Telegram、AI 助手金鑰會換掉新版的。") : null
        )
      ),
      [el("button", { class: "btn", type: "button", onclick: stepPick }, "回上一步"), el("button", { class: "btn btn-primary", type: "button", onclick: (e) => run(e.currentTarget) }, "確定，開始搬")]
    );
  }

  async function run(btn) {
    // 按下去就停用：連按不會送出兩次（伺服器那邊也會擋）。
    if (btn) btn.disabled = true;
    try {
      await post("/api/import/start", { path, items: [...picked] });
    } catch (e) {
      stepPath(e.message);
      return;
    }
    stepProgress();
  }

  // ---------- 4. 進度條
  function stepProgress(initial = null) {
    const fill = el("span", { class: "di-bar-fill" });
    const bar = el("div", { class: "di-bar", role: "progressbar", "aria-label": "搬資料的進度", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0" }, fill);
    const pct = el("b", { class: "di-pct", dataset: { noI18n: "" } }, "0%");
    const now = el("span", { class: "di-now" }, "準備中…");
    const list = el("ul", { class: "di-steps" });
    const lines = new Map();
    show("搬資料中", el("div", { class: "di" }, el("div", { class: "di-bar-row" }, bar, pct), now, list), []);
    let shown = 0;
    const paint = (s) => {
      const p = s.total ? Math.round((s.done / s.total) * 100) : 0;
      if (p !== shown) {
        shown = p;
        fill.style.transform = `scaleX(${p / 100})`;
        pct.textContent = `${p}%`;
        bar.setAttribute("aria-valuenow", String(p));
      }
      // 「正在搬：」和項目名分兩段字（英文版各自翻）。
      const key = s.item || (s.state === "run" ? "-" : "");
      if (now.dataset.key !== key) {
        now.dataset.key = key;
        now.replaceChildren(...(s.item ? ["正在搬：", el("b", {}, IMPORT_ITEM_ZH[s.item] || s.item)] : key ? ["準備中…"] : []));
        swapIn(now, key);
      }
      for (const [key, v] of Object.entries(s.items || {})) {
        let li = lines.get(key);
        if (!li) {
          li = el("li", { class: "di-step", dataset: { state: v.state } }, el("span", { class: "di-step-dot", "aria-hidden": "true" }), el("span", {}, IMPORT_ITEM_ZH[key] || key));
          lines.set(key, li);
          list.append(li);
        }
        li.dataset.state = v.state;
      }
    };
    const tick = async () => {
      if (closed) return;
      let s;
      try {
        s = await getStatus();
      } catch {
        if (!closed) poll = setTimeout(tick, 1000);
        return;
      }
      if (closed) return;
      paint(s);
      if (s.state === "run" || s.state === "starting") poll = setTimeout(tick, 300);
      else setTimeout(() => stepDone(s), reducedMotion() ? 0 : DUR.medium);
    };
    if (initial) paint(initial);
    tick();
  }

  // ---------- 5. 好了
  function stepDone(s) {
    const items = Object.entries(s.items || {});
    const bad = items.filter(([, v]) => v.state !== "done");
    // 一項都沒搬成：不能寫「搬好了」。
    const none = items.length > 0 && bad.length === items.length;
    const res = items.map(([key, v]) =>
      el(
        "li",
        { class: "di-step", dataset: { state: v.state } },
        el("span", { class: "di-step-dot", "aria-hidden": "true" }),
        el("span", {}, IMPORT_ITEM_ZH[key] || key),
        v.state === "skip" || v.state === "error" ? el("span", { class: "di-step-why" }, v.state === "skip" ? "略過：" : "失敗：", el("span", {}, v.text || "")) : null
      )
    );
    const backups = (s.backups || []).map((b) => el("code", { dataset: { noI18n: "" } }, b));
    const reload = el("button", { class: "btn btn-primary", type: "button", onclick: () => location.reload() }, "重新整理網頁");
    show(
      s.state === "error" ? "搬到一半出錯了" : none ? "沒有搬成" : bad.length ? "搬好了（有幾項沒搬）" : "搬好了",
      el(
        "div",
        { class: "di" },
        s.state === "error" ? el("p", { class: "di-error", role: "alert" }, s.error || "") : null,
        el("ul", { class: "di-steps" }, res),
        backups.length ? el("p", { class: "di-note" }, "原本的檔備份在：", ...backups) : null,
        el("p", { class: "di-lead" }, "重新整理網頁就會看到搬過來的東西。開著的別的墨池分頁也要重新整理。"),
        s.restart ? el("p", { class: "di-restart", role: "status" }, "搬了 config.json 或金鑰：要重開墨池才會套用。關掉墨池的黑色視窗，再雙擊 start.bat。") : null
      ),
      [el("button", { class: "btn", type: "button", onclick: () => stepPath() }, "再搬一次"), el("button", { class: "btn", type: "button", onclick: () => handle?.close() }, "關閉"), reload]
    );
    if (!reducedMotion()) handle?.sheet.querySelector(".di")?.animate([{ opacity: 0.6 }, { opacity: 1 }], { duration: DUR.medium, easing: css(CURVE.out) });
  }

  // 已經在搬（別的分頁按的、或關掉視窗又打開）：直接看進度。
  let s0 = null;
  try {
    s0 = await getStatus();
  } catch {}
  if (s0?.state === "run" || s0?.state === "starting") stepProgress(s0);
  // 剛搬完（半小時內）又打開：先看上一輪的結果、備份在哪、要不要重開（有「再搬一次」可以重來）。
  else if ((s0?.state === "done" || s0?.state === "error") && s0.finished && Date.now() / 1000 - s0.finished < 1800) stepDone(s0);
  else stepPath();
}

/** 設定視窗裡的一區：說一句、一顆按鈕。 */
export function dataImportSection(beforeOpen) {
  return el(
    "section",
    { class: "settings-section di-section" },
    el("h3", {}, "從舊版搬資料"),
    el("p", { class: "saver-lead" }, "換了新版：把舊版的卡面、偏好、群組、牌組、自製牌、作品冊搬過來。"),
    el("button", { class: "btn", type: "button", onclick: () => { beforeOpen?.(); openDataImport(); } }, "選擇舊版資料夾…")
  );
}
