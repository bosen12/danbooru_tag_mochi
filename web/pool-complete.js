/**
 * 合成池的「AI 補牌」浮動面板（本地 4 MB 小模型推論，零延遲、免顯卡）：
 * 吃整個合成池目前的牌＋熱度／尺度分級，自動推薦最合拍且不撞互斥組的補牌。
 *
 * 兩種用法：
 *   1. 點任一張候選小籤：該張立刻飛進合成池，面板隨即以「最新池中牌」1.5ms 重算下一批建議（連續點超順手）。
 *   2. 按底部「補入 N 張」：一次將前 N 張互不衝突的候選牌依序飛進合成池，附「復原」提示。
 */
import { el, growPop, isNetError, toast } from "./ui.js";
import { DUR, CURVE, css, reducedMotion, dropAnimated } from "./motion.js";
import { createSyncedList } from "./synced-list.js";
import { t, english } from "./i18n.js";
import { readHandHistory, rememberHand, avoidRepeats, setAvoidRepeats, onAvoidChange } from "./hand-memory.js";

export const AI_FILL_MAX = 50;
// 保留原順序與批次邊界，讓後端分得出「曾出現」與「曾一起出現」。
export function rememberAiScene(history, tags) {
  return tags.length ? [tags.slice(0, 50), ...history.slice(0, 29)] : history;
}
const SHOW_LIMIT = 50;
const WAIT_MS = 80;
// 一次推演平常 0.1～0.6 秒。15 秒還沒回就當它不會回了，放開面板讓人再試；晚回來的丟掉。
const REPLY_MS = 15000;
// 算超過這麼久才把「補入」畫淡：多半這之前就回來了，淡一下又亮回來像閃爍。
const DIM_MS = 120;
const STORE_KEY = "mochi.aiFill.v1";
// 沿用舊鍵，首次連線會把這台原有的排除牌合併到伺服器。只影響 AI 補牌。
const skipStore = createSyncedList({
  key: "mochi.aiFillSkip.v1",
  syncedKey: "mochi.aiFillSkip.synced",
  opsKey: "mochi.aiFillSkip.ops",
  url: "/api/ai-fill-skip",
  order: true,
  onFail: () => toast("AI補牌的排除清單還沒存進伺服器：先記在這台瀏覽器，連上後會自動補存", { ms: 5000, later: true }),
});
let skipEditingActive = false;
let activeSkipSetEditor = null;

export const readAiSkip = skipStore.list;
export const hasAiSkip = skipStore.has;
export const onAiSkipChange = skipStore.onChange;

export function toggleAiSkip(tag) {
  const clean = String(tag || "").trim();
  if (!clean) return false;
  if (skipStore.has(clean)) {
    skipStore.remove(clean);
    return false;
  }
  return skipStore.add(clean);
}

export function clearAiSkip() {
  skipStore.set([]);
}

export function isAiSkipEditing() {
  return skipEditingActive;
}

export function stopAiSkipEditing() {
  if (activeSkipSetEditor) activeSkipSetEditor(false);
  else if (skipEditingActive) {
    skipEditingActive = false;
    delete document.body.dataset.aifSkipEdit;
  }
}

export function markAiSkipGrid(gridEl) {
  if (!gridEl) return;
  const set = new Set(readAiSkip());
  for (const node of gridEl.querySelectorAll(".card[data-tag]")) {
    if (set.has(node.dataset.tag)) node.dataset.aiSkip = "true";
    else delete node.dataset.aiSkip;
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === STORE_KEY) notePrefs();
  });
}

const SECTIONS = [
  ["all", "全部", "不限花色，從場景、服裝、姿勢與長相一起挑最合拍的"],
  ["env", "場景", "只補地點、背景、天氣與光影"],
  ["clothing", "服裝", "只補衣服、飾品與配件"],
  ["pose", "姿勢", "只補動作、視角與互動"],
  ["feature", "長相", "只補髮型、表情與外觀特徵"],
];

const MODES = [
  ["safe", "穩健", "照最高機率排，補最穩、百搭不踩雷的基本牌"],
  ["balanced", "平衡", "基本牌與情境細節各半（預設）"],
  ["context", "語境", "壓低萬用詞，專拉出這組牌專屬的高辨識度細節"],
];

const SEC_SHORT = {
  env: "景",
  clothing: "衣",
  pose: "勢",
  feature: "貌",
  subject: "主",
};

const SEC_SHORT_EN = {
  env: "Scene",
  clothing: "Clothing",
  pose: "Pose",
  feature: "Appearance",
  subject: "Cast",
};

// 沒算成的三種：標題那行、底下說明。跟「尚未安裝本機補牌模型」分開。
const FAULTS = {
  offline: ["連不到伺服器", "伺服器沒開，或網路斷了。接上之後按「換一批」再試一次。"],
  timeout: ["補牌模型沒有回應", "等了 15 秒還沒算好。按「換一批」再試一次。"],
  server: ["補牌推演出錯了", "伺服器沒算成這一批。按「換一批」再試一次。"],
};

// 模型用不了的原因。numpy＝第一次啟動還在背景裝 NumPy（setup_tasks.py），不是模型檔不見。
const MISSING = {
  numpy: ["AI補牌還在準備", "正在背景安裝 NumPy，裝好後按「換一批」就能用。"],
  numpy_failed: ["AI補牌缺少 NumPy", "沒辦法自動安裝。請用啟動墨池的 Python 執行 python -m pip install numpy，再按「換一批」。"],
  model: ["尚未安裝本機補牌模型", "找不到 web/tag_completer.npz 模型檔，請先執行訓練腳本。"],
};

let open = null;

function readPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (raw && typeof raw === "object") {
      return {
        section: SECTIONS.some(([k]) => k === raw.section) ? raw.section : "all",
        mode: MODES.some(([k]) => k === raw.mode) ? raw.mode : "balanced",
        max: Math.max(1, Math.min(AI_FILL_MAX, Number(raw.max) || 3)),
        style: raw.style === "darkroom" ? "darkroom" : "base",
        quality: raw.quality === "top" ? "top" : "neutral",
        chain: raw.chain !== false,
        freeRatingFull: raw.freeRatingFull === true,
      };
    }
  } catch {}
  return { section: "all", mode: "balanced", max: 3, style: "base", quality: "neutral", chain: true, freeRatingFull: false };
}

function savePrefs(p) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(p));
  } catch {}
  notePrefs();
}

const prefListeners = new Set();
function notePrefs() {
  for (const fn of prefListeners) {
    try {
      fn();
    } catch {}
  }
}

/** 面板的設定換了（這個分頁或別的分頁）：抽牌列的狀態字要跟著換。 */
export function onAiFillPrefsChange(fn) {
  prefListeners.add(fn);
  return () => prefListeners.delete(fn);
}

/** 現在只補哪個花色（翻好的字，例如「場景」）；全部時是空字串。 */
export function aiFillSectionLabel() {
  const hit = SECTIONS.find(([k]) => k === readPrefs().section);
  return hit && hit[0] !== "all" ? t(hit[1]) : "";
}

export function closePoolComplete() {
  if (!open) return;
  const o = open;
  open = null;
  o.cleanup();
  if (!o.box.isConnected) return;
  if (reducedMotion()) return void o.box.remove();
  const a = o.box.animate(
    [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-4px) scale(0.98)" }],
    { duration: DUR.micro, easing: css(CURVE.exit), fill: "forwards" }
  );
  a.onfinish = () => dropAnimated(o.box);
}

/**
 * 打開 AI 補牌面板。
 *   anchor    : 觸發按鈕（#pool-ai-fill）
 *   query     : ({ section, mode, style, limit, signal }) => Promise<{ available, hasDarkroom, ms, poolCount, items }>
 *   onPickOne : (item, rect) => boolean  // 單點一張立即飛進池子
 *   onBring   : (items, fromMap) => void // 一次補入 N 張
 *   nameOf    : (item) => string
 */
export function openPoolComplete(
  anchor,
  {
    query,
    onPickOne,
    onBring,
    onReplace = null,
    getAiCount = () => 0,
    isRatingFree = () => false,
    initialAvoid = () => [],
    onSkipEditChange = null,
    tagLabel = null,
    nameOf = (it) => (english ? String(it.tag).replace(/_/g, " ") : it.zh || it.tag),
  } = {}
) {
  if (!anchor || typeof query !== "function") return;
  if (open?.anchor === anchor) {
    closePoolComplete();
    return;
  }
  closePoolComplete();

  let state = readPrefs();
  let items = [];
  let meta = { available: true, hasDarkroom: false, hasQualityCond: false, oovUsed: 0, oovTags: [], ms: 0, poolCount: 0, aiCount: 0 };
  let seq = 0;
  // stale：花色、風格這些換了、新的一批還沒回來。畫面上那批是照舊設定算的，不給補（以前會補進錯的花色，2026-12-24）。
  let stale = false;
  let asking = null;
  let dimTimer = null;
  let dim = null;
  let shown = false;
  let stepReloadTimer = null;
  let skipReloadTimer = null;
  let skipEditing = false;
  let skipDirty = false;
  const initAv = Array.isArray(initialAvoid?.()) ? initialAvoid() : [];
  let recentAvoid = initAv.slice(0, state.chain ? AI_FILL_MAX : 40);
  let sceneHistory = rememberAiScene([], recentAvoid);
  // 若池裡已經有一批補牌，重開時自動帶著上一批作避重，第一次就能看到全新候選準備「換成這批」
  let seed = initAv.length ? (((Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0) || 1) : 0;

  const labelForTag = (tag) => {
    if (typeof tagLabel === "function") return tagLabel(tag);
    return nameOf({ tag, zh: "" });
  };

  // 直接寫「跳過」：以前是一個叉，放在面板右上角誰都當成關閉（2026-12-25）。
  const skipCountEl = el("b", { class: "aif-skip-n", hidden: true }, "0");
  const skipBtn = el(
    "button",
    {
      class: "aif-skip-btn pressable",
      type: "button",
      "aria-pressed": "false",
      "aria-label": t("補牌跳過清單"),
      title: t("補牌跳過清單：點開後可從字盒大量連點加入不算與跳過的卡牌（只影響AI補牌，不進廢字簍）"),
      onclick: () => setSkipEditing(!skipEditing),
    },
    el("span", {}, t("跳過")),
    skipCountEl
  );
  const skipClearBtn = el(
    "button",
    {
      class: "btn btn-small btn-ghost aif-skip-act",
      type: "button",
      onclick: () => {
        if (!readAiSkip().length) return;
        clearAiSkip();
      },
    },
    t("全部清空")
  );
  const skipDoneBtn = el(
    "button",
    {
      class: "btn btn-small aif-skip-act",
      type: "button",
      onclick: () => setSkipEditing(false),
    },
    t("完成")
  );
  const skipTitleCount = el("b", {}, "0");
  const skipChips = el("div", { class: "aif-skip-chips", role: "list" });
  const skipEmpty = el("p", { class: "aif-skip-empty" }, t("還沒加入跳過的牌。直接點字盒裡的牌即可連續加入。"));
  const skipDrawer = el(
    "div",
    { class: "aif-skip-drawer", hidden: true },
    el(
      "div",
      { class: "aif-skip-head" },
      el("span", { class: "aif-skip-title" }, t("不算／跳過"), " ", skipTitleCount),
      el("span", { class: "aif-skip-acts" }, skipClearBtn, skipDoneBtn)
    ),
    el("p", { class: "aif-skip-hint" }, t("點字盒裡的牌即可大量加入跳過清單，再點一次移除（只影響AI補牌）")),
    skipChips,
    skipEmpty
  );

  const sub = el("span", { class: "rf-sub" }, t("正在推演…"));
  const secBtns = SECTIONS.map(([key, label, tip]) =>
    el(
      "button",
      {
        class: "rf-seg pressable",
        type: "button",
        "aria-pressed": state.section === key ? "true" : "false",
        title: t(tip),
        onclick: () => setSection(key),
      },
      t(label)
    )
  );
  const modeBtns = MODES.map(([key, label, tip]) =>
    el(
      "button",
      {
        class: "rf-seg pressable",
        type: "button",
        "aria-pressed": state.mode === key ? "true" : "false",
        title: t(tip),
        onclick: () => setMode(key),
      },
      t(label)
    )
  );
  const chainBtn = el(
    "button",
    {
      class: "rf-seg pressable aif-style-btn",
      type: "button",
      "aria-pressed": state.chain ? "true" : "false",
      title: t("逐張接龍推演：每補一張就放回池裡再推下一張，補多張更連貫不互撞"),
      onclick: () => toggleChain(),
    },
    t("連鎖推理")
  );
  const qualBtn = el(
    "button",
    {
      class: "rf-seg pressable aif-style-btn",
      type: "button",
      hidden: true,
      "aria-pressed": state.quality === "top" ? "true" : "false",
      title: t("偏向高人氣構圖、光影與氛圍詞（套用 v5 頂尖 3% 質感條件）"),
      onclick: () => toggleQuality(),
    },
    t("熱門氛圍")
  );
  const darkroomBtn = el(
    "button",
    {
      class: "rf-seg pressable aif-style-btn",
      type: "button",
      hidden: true,
      "aria-pressed": state.style === "darkroom" ? "true" : "false",
      title: t("切換為本機暗房實戰微調權重，偏向具體場景物件與成人搭配"),
      onclick: () => toggleStyle(),
    },
    t("暗房風味")
  );
  // 避開重複（V7.3）：跟 mochi.aiFill.v1 分開存（hand-memory.js）。切換從下一批起生效，畫面上這批不重算。
  const AVOID_TIP = "連抽時少出現整套相同的牌，但搭配可能稍微沒那麼貼合。";
  const avoidBtn = el(
    "button",
    {
      class: "rf-seg pressable aif-style-btn",
      type: "button",
      "aria-pressed": avoidRepeats() ? "true" : "false",
      title: t(AVOID_TIP),
      onclick: () => {
        setAvoidRepeats(!avoidRepeats());
        paintControls();
      },
    },
    t("避開重複")
  );
  // 不限制開著時可切換「完整分級」（100% 照 Danbooru 該分級分布，仍不擋牌）；預設關著＝一半強度（50/50）。
  const FREE_FULL_OFF_TIP = "不限制開著時預設參考一半頂欄分級（跨級釘牌更自由）；點一下改為完整 100% 照 Danbooru 該分級分布（仍不擋牌）";
  const FREE_FULL_ON_TIP = "目前 100% 完整參考頂欄分級（照 Danbooru 真實分布，不擋牌）；點一下切回預設一半";
  const freeRatingBtn = el(
    "button",
    {
      class: "rf-seg pressable aif-style-btn",
      type: "button",
      hidden: !isRatingFree?.(),
      "aria-pressed": state.freeRatingFull ? "true" : "false",
      title: t(state.freeRatingFull ? FREE_FULL_ON_TIP : FREE_FULL_OFF_TIP),
      onclick: () => toggleFreeRatingFull(),
    },
    t("完整分級")
  );

  const maxOut = el("output", { class: "rf-n", title: t("一次直接補入的張數（上限 50 張）") }, String(state.max));
  const unit = el("span", { class: "rf-unit" }, t("張"));
  const minus = el(
    "button",
    {
      class: "rf-step pressable",
      type: "button",
      "aria-label": t("少一張"),
      title: t("減少補牌張數（按住 Shift 一次減 5 張）"),
      onclick: (e) => setMax(state.max - (e.shiftKey ? 5 : 1)),
    },
    "−"
  );
  const plus = el(
    "button",
    {
      class: "rf-step pressable",
      type: "button",
      "aria-label": t("多一張"),
      title: t("增加補牌張數（按住 Shift 一次加 5 張，上限 50 張）"),
      onclick: (e) => setMax(state.max + (e.shiftKey ? 5 : 1)),
    },
    "+"
  );
  const list = el("div", { class: "rf-list aif-list", "aria-live": "polite" });
  const note = el("p", { class: "rf-note" });
  const reroll = el(
    "button",
    {
      class: "btn btn-small btn-ghost pressable aif-reroll",
      type: "button",
      title: t("保留池中現有的牌，以輕量抽樣換一套全新靈感劇本"),
      onclick: () => {
        if (box.dataset.loading) return;
        // 剛才那次沒算成：照原樣再問一次。
        if (meta.fault) return void load(true, true);
        // 記住最近三輪顯示過的牌（新到舊），下一輪主動避開同主軸、逼出截然不同的新情境！
        // 只記兩輪的話，隔到第三輪很多牌又一起回來。
        // 連鎖推理一批超過 20 張時整批都記：以前只記前 20 張，後面的牌每批一直重複。
        const keep = state.chain ? Math.max(20, items.length) : 20;
        const prev = items.slice(0, keep).map((it) => it.tag);
        if (state.chain) sceneHistory = rememberAiScene(sceneHistory, prev);
        keepHand(items.slice(0, state.max).map((it) => it.tag));
        recentAvoid = [...new Set([...prev, ...recentAvoid])].slice(0, state.chain ? Math.max(40, items.length * 3) : 40);
        seed = ((Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0) || 1;
        load(true, true);
      },
    },
    `↻ ${t("換一批")}`
  );
  const appendBtn = el(
    "button",
    {
      class: "btn btn-small btn-ghost pressable aif-append",
      type: "button",
      hidden: true,
      title: t("保留上次的補牌，再額外疊加這批進去"),
      onclick: () => bringMany(false),
    },
    t("再疊加")
  );
  const go = el(
    "button",
    {
      class: "btn btn-primary rf-go",
      type: "button",
      title: t("一口氣直接補入全部，不逐張飛牌不掉幀，可復原"),
      onclick: () => bringMany(typeof onReplace === "function" && Number(getAiCount?.()) > 0),
    }
  );

  const box = el(
    "div",
    // tabindex：第一批還沒回來時「補入」還不能按，焦點先放在面板上。外框不描：整塊描一圈很吵，Tab 一下就走到裡面的鈕。
    { class: "rf-pop aif-pop edge-lit", role: "dialog", "aria-label": t("AI補牌"), tabindex: "-1", style: "outline: none" },
    el("div", { class: "rf-head aif-head" }, el("div", { class: "aif-head-row" }, el("b", {}, t("AI補牌")), skipBtn), sub),
    skipDrawer,
    el("div", { class: "rf-row" }, el("span", { class: "rf-label" }, t("花色")), el("div", { class: "rf-segs aif-segs", role: "group" }, secBtns)),
    el("div", { class: "rf-row" }, el("span", { class: "rf-label" }, t("風格")), el("div", { class: "rf-segs aif-segs", role: "group" }, ...modeBtns, chainBtn, avoidBtn, freeRatingBtn, qualBtn, darkroomBtn)),
    el("div", { class: "rf-row" }, el("span", { class: "rf-label" }, t("批次")), el("div", { class: "rf-stepper" }, minus, maxOut, plus), unit),
    list,
    note,
    el("div", { class: "rf-foot aif-foot" }, reroll, el("div", { class: "aif-foot-r" }, appendBtn, go))
  );
  box.dataset.loading = "true";

  const place = () => {
    const r = anchor.getBoundingClientRect();
    const w = box.offsetWidth;
    const h = Math.max(box.offsetHeight, 260);
    const gap = 8;
    const left = Math.min(Math.max(8, r.right - w), innerWidth - w - 8);
    box.style.left = `${Math.round(Math.max(8, left))}px`;
    if (r.bottom + gap + h <= innerHeight - 8 || r.top - gap - h < 8) {
      box.style.top = `${Math.round(Math.max(8, Math.min(r.bottom + gap, innerHeight - h - 8)))}px`;
      box.style.bottom = "auto";
      box.style.transformOrigin = "top right";
    } else {
      box.style.top = "auto";
      box.style.bottom = `${Math.round(innerHeight - (r.top - gap))}px`;
      box.style.transformOrigin = "bottom right";
    }
  };

  const resize = (from) => growPop(box, from);

  function paintSkip(listNow = readAiSkip()) {
    const n = listNow.length;
    skipCountEl.textContent = String(n);
    skipCountEl.hidden = n === 0;
    skipBtn.dataset.hasSkip = n > 0 ? "true" : "false";
    skipBtn.setAttribute("aria-pressed", skipEditing ? "true" : "false");
    skipTitleCount.textContent = String(n);
    skipClearBtn.disabled = n === 0;
    skipEmpty.hidden = n > 0;
    skipChips.hidden = n === 0;
    skipChips.replaceChildren(
      ...listNow.map((tag) =>
        el(
          "button",
          {
            class: "aif-skip-chip pressable",
            type: "button",
            role: "listitem",
            dataset: { tag },
            title: english ? `Remove ${tag} from skip list` : `移除跳過：${labelForTag(tag)}（${tag}）`,
            onclick: () => toggleAiSkip(tag),
          },
          el("span", { dataset: { noI18n: "" } }, labelForTag(tag)),
          el("span", { class: "aif-skip-x", "aria-hidden": "true" }, "×")
        )
      )
    );
  }

  function setSkipEditing(v, { silent = false } = {}) {
    const next = !!v;
    if (next === skipEditing) return;
    const from = shown ? box.offsetHeight : 0;
    skipEditing = next;
    skipEditingActive = next;
    skipDrawer.hidden = !next;
    skipBtn.setAttribute("aria-pressed", next ? "true" : "false");
    if (next) document.body.dataset.aifSkipEdit = "true";
    else delete document.body.dataset.aifSkipEdit;
    paintSkip();
    if (!silent) onSkipEditChange?.(next);
    if (shown) {
      resize(from);
    }
    if (!next && skipDirty && !silent && open?.box === box) {
      skipDirty = false;
      clearTimeout(skipReloadTimer);
      load(true);
    }
  }
  activeSkipSetEditor = (v) => setSkipEditing(v);

  const unsubSkip = onAiSkipChange((listNow) => {
    if (open?.box !== box) return;
    const from = shown ? box.offsetHeight : 0;
    paintSkip(listNow);
    skipDirty = true;
    if (shown) {
      resize(from);
    }
    clearTimeout(skipReloadTimer);
    skipReloadTimer = setTimeout(() => {
      if (open?.box !== box) return;
      skipDirty = false;
      load(false);
    }, 220);
  });

  // 只補一個花色、或合成池沒有牌時，伺服器用不到整手牌記憶（tag_completer.py 的 planned、p_empty）：
  // 「避開重複」畫淡並說明。還是可以切，存的開關不動。第一批還沒回來、沒算成時不知道池子，先不畫淡。
  function paintAvoid() {
    const idle = state.section !== "all" || (meta.answered && !meta.fault && meta.available && meta.poolCount === 0);
    avoidBtn.classList.toggle("is-idle", idle);
    avoidBtn.title = t(idle ? "現在用不到：花色選「全部」、合成池裡有牌時才有作用。" : AVOID_TIP);
  }

  function paintControls() {
    secBtns.forEach((b, i) => b.setAttribute("aria-pressed", SECTIONS[i][0] === state.section ? "true" : "false"));
    modeBtns.forEach((b, i) => b.setAttribute("aria-pressed", MODES[i][0] === state.mode ? "true" : "false"));
    chainBtn.setAttribute("aria-pressed", state.chain ? "true" : "false");
    avoidBtn.setAttribute("aria-pressed", avoidRepeats() ? "true" : "false");
    paintAvoid();
    freeRatingBtn.hidden = !isRatingFree?.();
    freeRatingBtn.setAttribute("aria-pressed", state.freeRatingFull ? "true" : "false");
    freeRatingBtn.title = t(state.freeRatingFull ? FREE_FULL_ON_TIP : FREE_FULL_OFF_TIP);
    qualBtn.hidden = !meta.hasQualityCond;
    qualBtn.setAttribute("aria-pressed", state.quality === "top" ? "true" : "false");
    darkroomBtn.hidden = !meta.hasDarkroom;
    darkroomBtn.setAttribute("aria-pressed", state.style === "darkroom" ? "true" : "false");
    maxOut.textContent = String(state.max);
    if (english) unit.textContent = state.max === 1 ? "card" : "cards";
    minus.disabled = state.max <= 1;
    plus.disabled = state.max >= AI_FILL_MAX;
  }

  function paintSub() {
    if (box.dataset.loading) {
      sub.textContent = t("正在推演…");
      return;
    }
    if (meta.fault) {
      sub.title = "";
      sub.textContent = t(FAULTS[meta.fault][0]);
      return;
    }
    if (!meta.available) {
      sub.textContent = t((MISSING[meta.reason] || MISSING.model)[0]);
      return;
    }
    const msTxt = meta.ms > 0 ? `${meta.ms.toFixed(1)}ms` : "";
    const oovTxt = meta.oovUsed > 0 ? (english ? ` + ${meta.oovUsed} clues` : ` ＋ ${meta.oovUsed} 隱藏線索`) : "";
    sub.title = meta.oovTags?.length
      ? english
        ? `Active OOV clues: ${meta.oovTags.join(", ")}`
        : `已啟用的詞庫外線索：${meta.oovTags.join("、")}`
      : "";
    const aiNow = Number(getAiCount?.()) || 0;
    if (aiNow > 0) {
      sub.textContent = english
        ? meta.poolCount > 0 || meta.oovUsed > 0
          ? `From your ${meta.poolCount} picks${oovTxt}${msTxt ? ` · ${msTxt}` : ""} · ${aiNow} filled`
          : `Starter picks${msTxt ? ` · ${msTxt}` : ""} · ${aiNow} filled`
        : meta.poolCount > 0 || meta.oovUsed > 0
          ? `依自選 ${meta.poolCount} 張${oovTxt}推演${msTxt ? ` · ${msTxt}` : ""} · 已有 ${aiNow} 張補牌`
          : `依目前熱度推演${msTxt ? ` · ${msTxt}` : ""} · 已有 ${aiNow} 張補牌`;
    } else if (meta.poolCount > 0 || meta.oovUsed > 0) {
      sub.textContent = english
        ? `Based on ${meta.poolCount} pool cards${oovTxt}${msTxt ? ` · ${msTxt}` : ""} · click any chip to add`
        : `看池中 ${meta.poolCount} 張牌${oovTxt}推演${msTxt ? ` · ${msTxt}` : ""} · 點單張立刻補入`;
    } else {
      sub.textContent = english
        ? `Starter picks from popular cards${msTxt ? ` · ${msTxt}` : ""}`
        : `依目前熱度推薦起手牌${msTxt ? ` · ${msTxt}` : ""}`;
    }
  }

  /** from：重畫之前面板多高。呼叫的人先動過面板（多了「品質」「暗房」那一排）就由他在動之前先量好傳進來。 */
  function paintList(animate, from = shown ? box.offsetHeight : 0) {
    paintSub();
    if (box.dataset.loading && !items.length) {
      list.replaceChildren(...Array.from({ length: Math.max(4, state.max) }, () => el("span", { class: "rf-chip rf-chip-ghost", "aria-hidden": "true" })));
    } else {
      const showItems = items.slice(0, SHOW_LIMIT);
      list.replaceChildren(
        ...showItems.map((it, i) => {
          const pct = Math.round((Number(it.prob) || 0) * 100);
          const secBadge = (english ? SEC_SHORT_EN[it.section] : SEC_SHORT[it.section]) || "";
          const inBatch = i < state.max;
          const btn = el(
            "button",
            {
              class: `rf-chip aif-chip pressable${inBatch ? " is-batch" : ""}`,
              type: "button",
              dataset: { tag: it.tag },
              title: english
                ? `${it.tag} (${pct}%) — click to add, right-click to skip`
                : `${it.zh || it.tag}（${it.tag} · ${pct}%）— 左鍵立刻補入，右鍵加入跳過清單`,
              style: `--i: ${i}`,
              onclick: () => pickOne(it, btn),
              oncontextmenu: (e) => {
                e.preventDefault();
                if (!hasAiSkip(it.tag)) toggleAiSkip(it.tag);
              },
            },
            secBadge ? el("span", { class: "aif-sec", "aria-hidden": "true" }, secBadge) : null,
            el("span", { class: "rf-chip-name", dataset: { noI18n: "" } }, nameOf(it)),
            pct > 0 ? el("span", { class: "aif-pct", "aria-hidden": "true" }, `${pct}%`) : null
          );
          return btn;
        })
      );
    }

    if (box.dataset.loading) note.textContent = "";
    else if (meta.fault) note.textContent = t(FAULTS[meta.fault][1]);
    else if (!meta.available) note.textContent = t((MISSING[meta.reason] || MISSING.model)[1]);
    else if (!items.length) note.textContent = t("目前條件下沒有更合拍且不衝突的補牌");
    else note.textContent = "";
    note.hidden = !note.textContent;

    const batchCount = Math.min(state.max, items.length);
    const hasReplace = typeof onReplace === "function" && Number(getAiCount?.()) > 0;
    appendBtn.hidden = !hasReplace || !batchCount;
    appendBtn.disabled = !batchCount;
    go.disabled = !batchCount;
    go.title = hasReplace
      ? t("只替換上次AI補進來的牌，完整保留你原本自選的牌（可復原）")
      : t("一口氣直接補入全部，不逐張飛牌不掉幀，可復原");
    go.textContent = batchCount
      ? hasReplace
        ? english
          ? `Swap ${batchCount}`
          : `換成這批 ${batchCount} 張`
        : english
          ? `Add top ${batchCount}`
          : `一次補入前 ${batchCount} 張`
      : box.dataset.loading
        ? t("補入")
        : t("沒有可以補入的");

    if (animate && shown && !reducedMotion()) {
      list.querySelectorAll(".aif-chip").forEach((c, i) =>
        c.animate(
          [{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }],
          { duration: DUR.short, delay: Math.min(i, 12) * 20, easing: css(CURVE.out), fill: "backwards" }
        )
      );
    }
    if (shown) resize(from);
  }

  // 舊的那批不能補的時候：鈕用 aria-disabled，不用 disabled —— disabled 會把鍵盤焦點弄掉。
  function setStale(on) {
    stale = on;
    clearTimeout(dimTimer);
    dim?.cancel();
    dim = null;
    box.toggleAttribute("data-stale", on);
    list.setAttribute("aria-busy", String(on));
    for (const b of [go, appendBtn]) {
      if (on) b.setAttribute("aria-disabled", "true");
      else b.removeAttribute("aria-disabled");
    }
    for (const chip of list.querySelectorAll(".aif-chip")) {
      if (on) chip.setAttribute("aria-disabled", "true");
      else chip.removeAttribute("aria-disabled");
    }
    if (!on) return;
    dimTimer = setTimeout(() => {
      if (!stale || open?.box !== box) return;
      paintSub();
      const all = [go, appendBtn].map((b) => b.animate([{ opacity: 1 }, { opacity: 0.5 }], { duration: DUR.short, easing: css(CURVE.out), fill: "forwards" }));
      dim = { cancel: () => all.forEach((a) => a.cancel()) };
    }, DIM_MS);
  }

  /** changed：設定換了或換一批，畫面上那批作廢。單點一張、加張數只是接著算，舊的照樣能點（連點才順手）。 */
  async function load(animate = true, changed = false) {
    const mine = ++seq;
    asking?.abort();
    const ask = (asking = new AbortController());
    if (changed && !stale) setStale(true);
    box.dataset.loading = "true";
    let res = null;
    let fault = "";
    let timer = null;
    try {
      const reqLimit = state.chain ? Math.max(12, Math.min(SHOW_LIMIT, state.max)) : Math.max(24, Math.min(SHOW_LIMIT, state.max));
      timer = setTimeout(() => {
        fault = "timeout";
        ask.abort();
      }, REPLY_MS);
      // handHistory：只有連鎖推理＋避開重複開著才給（null＝不送，跟 V7.2 一樣）；sceneHistory 清空了照樣給。
      const handHistory = state.chain && avoidRepeats() ? readHandHistory() : null;
      res = await query({ signal: ask.signal, section: state.section, mode: state.mode, style: state.style, quality: state.quality, chain: state.chain, freeRatingFull: state.freeRatingFull, seed, avoid: seed > 0 ? recentAvoid : [], sceneHistory: state.chain ? sceneHistory : [], handHistory, limit: reqLimit });
    } catch (err) {
      res = null;
      fault ||= isNetError(err) ? "offline" : "server";
    } finally {
      clearTimeout(timer);
    }
    if (mine !== seq || open?.box !== box) return;
    delete box.dataset.loading;
    setStale(false);
    if (res && typeof res === "object") {
      meta = {
        available: res.available !== false,
        reason: res.reason || "",
        hasDarkroom: !!res.hasDarkroom,
        hasQualityCond: !!res.hasQualityCond,
        oovUsed: Number(res.oovUsed) || 0,
        oovTags: Array.isArray(res.oovTags) ? res.oovTags : [],
        ms: Number(res.ms) || 0,
        poolCount: Number(res.poolCount) || 0,
        answered: true,
      };
      items = Array.isArray(res.items) ? res.items : [];
    } else {
      // 沒算成不等於沒裝模型：以前伺服器沒開也叫人去跑訓練腳本（2026-12-24）。風格那一排照舊，不要跟著收掉。
      meta = { ...meta, fault: fault || "server", available: true, oovUsed: 0, oovTags: [], ms: 0, poolCount: 0 };
      items = [];
    }
    // 要在 paintControls 之前量：它會多顯示一排（品質、暗房），之後才量的話，那 36px 一格就跳上去，後面才開始慢慢長。
    const from = shown ? box.offsetHeight : 0;
    paintControls();
    paintList(animate, from);
    focusGo();
  }

  // 打開時「補入」還不能按，焦點先停在面板上；第一批回來再移過去。使用者自己走到別處了就不搶。
  let wantGo = false;
  function focusGo() {
    if (wantGo && document.activeElement === box && !go.disabled) go.focus({ preventScroll: true });
    if (document.activeElement !== box) wantGo = false;
  }

  function pickOne(it, btnEl) {
    if (stale) return;
    const rect = btnEl.getBoundingClientRect();
    const ok = onPickOne?.(it, rect, btnEl);
    if (ok !== false) {
      // 立刻重新推演下一批建議（連續點超流暢）
      load(false);
    }
  }

  // 整手牌記憶（hand-memory.js）：換掉的那批、補進去的那批各記一次，開關關著也記。
  // 只記連鎖推理的（不連鎖時是排名清單，不是一手牌）；同一批不記兩次。換花色、風格不清它。
  let lastHand = "";
  function keepHand(tags) {
    if (!state.chain || !tags.length) return;
    const key = [...tags].sort().join("\n");
    if (key === lastHand) return;
    lastHand = key;
    rememberHand(tags);
  }

  function resetHistory() {
    seed = 0;
    recentAvoid = [];
    sceneHistory = [];
  }

  function setSection(k) {
    if (k === state.section) return;
    resetHistory();
    state = { ...state, section: k };
    savePrefs(state);
    paintControls();
    load(true, true);
  }

  function setMode(k) {
    if (k === state.mode) return;
    resetHistory();
    state = { ...state, mode: k };
    savePrefs(state);
    paintControls();
    load(true, true);
  }

  function toggleChain() {
    resetHistory();
    state = { ...state, chain: !state.chain };
    savePrefs(state);
    paintControls();
    load(true, true);
  }

  function toggleQuality() {
    resetHistory();
    state = { ...state, quality: state.quality === "top" ? "neutral" : "top" };
    savePrefs(state);
    paintControls();
    load(true, true);
  }

  function toggleStyle() {
    resetHistory();
    state = { ...state, style: state.style === "darkroom" ? "base" : "darkroom" };
    savePrefs(state);
    paintControls();
    load(true, true);
  }

  function toggleFreeRatingFull() {
    resetHistory();
    state = { ...state, freeRatingFull: !state.freeRatingFull };
    savePrefs(state);
    paintControls();
    load(true, true);
  }

  function setMax(n) {
    const v = Math.max(1, Math.min(AI_FILL_MAX, n));
    if (v === state.max) return;
    const needMore = v > items.length;
    state = { ...state, max: v };
    savePrefs(state);
    paintControls();
    if (needMore) {
      clearTimeout(stepReloadTimer);
      stepReloadTimer = setTimeout(() => load(false), 180);
    }
    paintList(false);
  }

  function bringMany(replacePrev = false) {
    if (stale) return;
    const chosen = items.slice(0, state.max);
    if (!chosen.length) return;
    const from = new Map([...list.querySelectorAll(".aif-chip")].map((c) => [c.dataset.tag, c.getBoundingClientRect()]));
    keepHand(chosen.map((it) => it.tag));
    closePoolComplete();
    if (replacePrev && typeof onReplace === "function") onReplace(chosen, from);
    else onBring?.(chosen, from);
  }

  const onKey = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      if (skipEditing) {
        setSkipEditing(false);
        return;
      }
      closePoolComplete();
      anchor.focus?.({ preventScroll: true });
    }
  };
  const onDown = (e) => {
    if (box.contains(e.target) || anchor.contains(e.target)) return;
    // 正在從字盒大量選取跳過牌時，點字盒、搜尋框、花色篩選都不關面板
    if (skipEditing && e.target?.closest?.("#library, #case, .lib, .case")) return;
    closePoolComplete();
  };
  const onResize = () => {
    if (shown && box.isConnected) place();
  };
  // 抽牌列或別的分頁切了「避開重複」：鈕跟著亮滅。
  const offAvoid = onAvoidChange(() => avoidBtn.setAttribute("aria-pressed", avoidRepeats() ? "true" : "false"));
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", onDown, true);
  addEventListener("resize", onResize);
  anchor.setAttribute("aria-expanded", "true");

  open = {
    anchor,
    box,
    cleanup() {
      clearTimeout(stepReloadTimer);
      clearTimeout(skipReloadTimer);
      clearTimeout(dimTimer);
      asking?.abort();
      unsubSkip();
      if (skipEditing) setSkipEditing(false, { silent: false });
      if (activeSkipSetEditor) activeSkipSetEditor = null;
      anchor.setAttribute("aria-expanded", "false");
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown, true);
      removeEventListener("resize", onResize);
      offAvoid();
    },
  };

  paintSkip();
  paintControls();
  paintList(false);
  const first = load(false);
  const show = () => {
    if (shown || open?.box !== box) return;
    shown = true;
    document.body.append(box);
    place();
    if (!reducedMotion()) {
      box.animate(
        [{ opacity: 0, transform: "translateY(-6px) scale(0.97)" }, { opacity: 1, transform: "none" }],
        { duration: DUR.short, easing: css(CURVE.out) }
      );
    }
    wantGo = true;
    box.focus({ preventScroll: true });
    focusGo();
  };
  Promise.race([first, new Promise((r) => setTimeout(r, WAIT_MS))]).then(show);
}
