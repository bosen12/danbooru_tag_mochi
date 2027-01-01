/**
 * 合成池「打字模式」（pool-type.js）：
 * - 無飛牌動畫、無彈窗干擾，直接在合成池打字輸入提示詞；
 * - 即時比對詞庫（支援英文、底線、中文名、別名、權重語法 (tag:1.2)）；
 * - 結合本地 7ms v3 模型做「語境排序補全」與「空游標 Tab 幽靈預測接龍」（Ctrl+Tab 一次補滿、Alt+] / → 換詞）；
 * - 未收錄於詞庫的詞依「自由詞」開關決定：開＝虛線自由詞膠囊並送進提示詞；關＝琥珀色疑似拼錯提示（附相近詞修正，不送出圖）。
 */
import { el, toast } from "./ui.js";
import { copyText } from "./copy-text.js";
import { parsePrompt } from "./paste-prompt.js";
import { ENGLISH_ALIASES } from "./english-names.js";
import { HARD_BANNED } from "./card-art.js";
import { t, english } from "./i18n.js";
import { reducedMotion, DUR, CURVE, css } from "./motion.js";

const SEC_DOT = {
  subject: "var(--sec-subject, #b35c44)",
  feature: "var(--sec-feature, #9e6b3b)",
  clothing: "var(--sec-clothing, #4f738a)",
  pose: "var(--sec-pose, #7a5c8a)",
  env: "var(--sec-env, #4c7c5c)",
  quality: "var(--sec-quality, #78716c)",
};

const norm = (s) => String(s || "").trim().toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ");

/** 輕量編輯距離（限制最大距離 2，專供拼錯字即時修正建議）。 */
function editDistMax2(a, b) {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 2) return 3;
  if (a === b) return 0;
  let prev = new Array(lb + 1);
  let curr = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const v = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > 2) return 3;
    [prev, curr] = [curr, prev];
  }
  return prev[lb];
}

export function mountPoolType(host, opts) {
  const {
    getState, // () => { pool: string[], weights: Map, aiFilled: Set, carriedBy: Record<string,string>, clashing: Set, freeTerms: string[], freeEnabled: boolean, blockedSet: Set }
    getLibrary, // () => { tags: string[], byTag: Map, zh: (tag)=>string, banned: string[] } | null
    onAddTag, // (tag, { weight, asAi, insertAt }) => number (added count) | boolean
    onAddBatch, // (items: { tag, weight }[], { asAi, insertAt }) => number
    onRemoveTag, // (tag) => void
    onPromoteAi, // (tag) => void
    onStepWeight, // (tag, delta) => void
    onSetFreeEnabled, // (bool) => void
    onAddFreeTerm, // (text, insertAt) => boolean
    onRemoveFreeTerm, // (text) => void
    onReplaceFreeTerm, // (oldText, newTag) => void
    onUndo, // () => boolean
    queryGhost, // async () => { items: { tag, zh, section, prob }[], available: boolean }
  } = opts;

  let active = false;
  let searchIndex = null; // 懶建立：{ entries: [{ tag, low, zh, zhLow, section }], aliasMap: Map }
  let caretPos = null; // null = 在最尾端；0..total = 介於兩顆膠囊之間的文字游標位置
  let activeMenuIdx = 0;
  let menuItems = [];
  let ghostItems = [];
  let ghostIdx = 0;
  let ghostDismissed = false;
  let ghostTimer = 0;
  let ghostSeq = 0;
  let ghostSig = "";
  let ghostAbort = null;
  let fixPop = null;
  let renderedTags = new Set();
  let renderedFree = new Set();
  let menuVisible = false;

  // --- DOM 結構 ---
  const freeToggle = el(
    "button",
    {
      class: "pt-free-toggle pressable",
      type: "button",
      "aria-pressed": "true",
      title: t("開：詞庫未收錄的字會以虛線膠囊保留並送進提示詞；關：未收錄的字只標示為疑似拼錯並提供修正建議，不送出圖"),
      onclick: () => {
        const st = getState();
        onSetFreeEnabled(!st.freeEnabled);
      },
    },
    el("span", { class: "pt-free-dot", "aria-hidden": "true" }),
    el("span", null, t("自由詞"))
  );

  const hintEl = el(
    "span",
    { class: "pt-hint" },
    english
      ? "←/→ move · Backspace/Del · Tab fill · Ctrl+Tab batch · Ctrl+Z undo"
      : "←/→ 移游標 · Backspace/Del 刪詞 · Tab 補滿 · Ctrl+Tab 整批 · Ctrl+Z 復原"
  );

  const copyBtn = el(
    "button",
    {
      class: "btn btn-small btn-ghost pressable pt-copy-btn",
      type: "button",
      title: t("複製目前合成池（含份量與已啟用的自由詞）為逗號分隔提示詞"),
      onclick: async () => {
        const txt = buildCopyString();
        if (!txt) return toast(t("目前沒有可複製的標籤"));
        await copyText(txt);
        toast(english ? "Copied prompt tags" : "已複製提示詞");
      },
    },
    t("複製")
  );

  const topBar = el("div", { class: "pt-bar" }, freeToggle, hintEl, copyBtn);

  const chipsEl = el("div", { class: "pt-chips" });
  const mirrorTyped = el("span", { class: "pt-mirror-typed", "aria-hidden": "true" });
  const mirrorGhost = el("span", { class: "pt-mirror-ghost", "aria-hidden": "true" });
  const mirrorEl = el("span", { class: "pt-mirror", "aria-hidden": "true" }, mirrorTyped, mirrorGhost);
  const input = el("input", {
    class: "pt-input",
    type: "text",
    autocomplete: "off",
    autocapitalize: "off",
    spellcheck: "false",
    "aria-label": t("直接輸入 Danbooru 標籤，按逗號或 Enter 確認，按 Tab 自動補滿"),
    placeholder: english ? "Type a tag (or press Tab to auto-fill)…" : "直接打字輸入標籤（空著按 Tab 讓 AI 補滿）…",
  });
  const inputWrap = el("span", { class: "pt-input-wrap" }, mirrorEl, input);

  const surface = el(
    "div",
    {
      class: "pt-surface",
      onclick: (e) => {
        if (e.target === surface || e.target === chipsEl) {
          const st = getState();
          moveCaret(st.pool.length + st.freeTerms.length);
        }
      },
    },
    chipsEl
  );

  const menuEl = el("div", { class: "pt-menu", role: "listbox", hidden: true });
  surface.append(menuEl); // 掛在輸入框裡：照框的下緣定位，浮在底下的東西上面
  // 面板平常會裁掉超出的部分（styles.css 的 .pool），選單開著時才放開。
  const showMenu = (on) => {
    menuEl.hidden = !on;
    host.closest(".pool")?.classList.toggle("is-menu-open", on);
  };
  const ghostStrip = el("div", { class: "pt-ghost-strip", hidden: true });
  const statusEl = el("div", { class: "pt-status", hidden: true });

  const wrap = el("div", { class: "pt-wrap" }, topBar, surface, ghostStrip, statusEl);
  host.replaceChildren(wrap);

  function ensureIndex() {
    if (searchIndex) return searchIndex;
    const L = getLibrary();
    if (!L) return null;
    const entries = [];
    for (const tag of L.tags) {
      const card = L.byTag.get(tag);
      if (!card) continue;
      const zh = L.zh(tag) || "";
      entries.push({
        tag,
        low: tag.toLowerCase(),
        zh,
        zhLow: zh.toLowerCase(),
        section: card.item?.section || "quality",
        group: card.item?.group || "",
      });
    }
    const aliasList = [];
    for (const [alias, target] of ENGLISH_ALIASES || []) {
      if (L.byTag.has(target)) {
        aliasList.push({ alias: alias.toLowerCase(), tag: target });
      }
    }
    searchIndex = { entries, aliasList };
    return searchIndex;
  }

  function buildCopyString() {
    const st = getState();
    const parts = [];
    for (const tag of st.pool) {
      const w = st.weights.get(tag);
      if (w && Math.abs(w - 1) > 1e-3) parts.push(`(${tag}:${Number(w.toFixed(2))})`);
      else parts.push(tag);
    }
    if (st.freeEnabled) {
      for (const ft of st.freeTerms) parts.push(ft);
    }
    return parts.join(", ");
  }

  function closeFixPop() {
    if (fixPop) {
      fixPop.remove();
      fixPop = null;
    }
  }

  function fuzzySuggest(raw, limit = 5) {
    const idx = ensureIndex();
    if (!idx) return [];
    const q = norm(raw);
    if (!q || q.length < 2) return [];
    const st = getState();
    const inPool = new Set(st.pool);
    const out = [];
    for (const e of idx.entries) {
      if (inPool.has(e.tag)) continue;
      let score = 99;
      if (e.low === q || e.zhLow === q) score = 0;
      else if (e.low.startsWith(q) || (e.zhLow && e.zhLow.startsWith(q))) score = 0.5;
      else if (e.low.includes(q) || (e.zhLow && e.zhLow.includes(q))) score = 1.5;
      else {
        const d = editDistMax2(q, e.low);
        if (d <= 2) score = d;
      }
      if (score <= 2) out.push({ entry: e, score });
    }
    out.sort((a, b) => a.score - b.score || a.entry.low.length - b.entry.low.length);
    return out.slice(0, limit).map((x) => x.entry);
  }

  function openFixPopover(term, anchorBtn) {
    closeFixPop();
    const sugs = fuzzySuggest(term, 5);
    const st = getState();
    const box = el(
      "div",
      { class: "pt-fix-pop" },
      el(
        "div",
        { class: "pt-fix-head" },
        sugs.length
          ? t("相近的詞庫標籤（點一下替換）")
          : st.freeEnabled
            ? t("詞庫未收錄（目前會以自由詞送進提示詞）")
            : t("詞庫未收錄（目前不會送進提示詞，可開啟「自由詞」）")
      ),
      sugs.length
        ? el(
            "div",
            { class: "pt-fix-list" },
            ...sugs.map((s) =>
              el(
                "button",
                {
                  class: "pt-fix-item pressable",
                  type: "button",
                  onclick: () => {
                    closeFixPop();
                    onReplaceFreeTerm(term, s.tag);
                    input.focus();
                  },
                },
                el("span", { class: "pt-dot", style: `background:${SEC_DOT[s.section] || SEC_DOT.quality}` }),
                el("span", { class: "pt-fix-tag" }, s.tag),
                !english && s.zh && s.zh !== s.tag ? el("span", { class: "pt-fix-zh" }, s.zh) : null
              )
            )
          )
        : null,
      el(
        "div",
        { class: "pt-fix-actions" },
        !st.freeEnabled
          ? el(
              "button",
              {
                class: "btn btn-small btn-ghost pressable",
                type: "button",
                onclick: () => {
                  closeFixPop();
                  onSetFreeEnabled(true);
                },
              },
              t("改開自由詞")
            )
          : null,
        el(
          "button",
          {
            class: "btn btn-small btn-ghost pressable",
            type: "button",
            onclick: () => {
              closeFixPop();
              onRemoveFreeTerm(term);
              input.focus();
            },
          },
          t("移除")
        )
      )
    );
    wrap.append(box);
    const wr = wrap.getBoundingClientRect();
    const ar = anchorBtn.getBoundingClientRect();
    box.style.left = `${Math.max(6, Math.min(ar.left - wr.left, wr.width - 260))}px`;
    box.style.top = `${ar.bottom - wr.top + 6}px`;
    if (!reducedMotion()) {
      box.animate(
        [
          { opacity: 0, transform: "translateY(-4px) scale(0.97)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: DUR.micro + 40, easing: css(CURVE.out) }
      );
    }
    fixPop = box;
  }

  function showInlineStatus(msg, isWarn = false) {
    statusEl.textContent = msg;
    statusEl.classList.toggle("is-warn", !!isWarn);
    statusEl.hidden = !msg;
    if (msg) {
      clearTimeout(statusEl._t);
      statusEl._t = setTimeout(() => {
        statusEl.hidden = true;
      }, 2600);
    }
  }

  function searchTags(rawQuery) {
    const idx = ensureIndex();
    if (!idx) return [];
    const q = norm(rawQuery);
    if (!q) return [];
    const st = getState();
    const inPool = new Set(st.pool);
    const ghostScore = new Map();
    ghostItems.forEach((g, i) => ghostScore.set(g.tag, (Number(g.prob) || 0.2) + (12 - i) * 0.02));

    const hits = new Map(); // tag -> { entry, rank, ai }
    const addHit = (entry, baseRank) => {
      if (inPool.has(entry.tag)) return;
      const ai = ghostScore.get(entry.tag) || 0;
      const rank = baseRank - Math.min(2.2, ai * 3.5);
      const prev = hits.get(entry.tag);
      if (!prev || rank < prev.rank) hits.set(entry.tag, { entry, rank, ai: ai > 0 });
    };

    for (const e of idx.entries) {
      if (e.low === q || (e.zhLow && e.zhLow === q)) {
        addHit(e, 0);
      } else if (e.low.startsWith(q)) {
        addHit(e, 10 + e.low.length * 0.01);
      } else if (e.zhLow && e.zhLow.startsWith(q)) {
        addHit(e, 12 + e.zhLow.length * 0.01);
      } else if (e.low.includes(" " + q)) {
        addHit(e, 20 + e.low.length * 0.01);
      } else if (e.low.includes(q)) {
        addHit(e, 30 + e.low.length * 0.01);
      } else if (e.zhLow && e.zhLow.includes(q)) {
        addHit(e, 32 + e.zhLow.length * 0.01);
      }
    }
    const L = getLibrary();
    for (const a of idx.aliasList) {
      if (a.alias === q || a.alias.startsWith(q)) {
        const card = L?.byTag.get(a.tag);
        if (card) {
          addHit(
            {
              tag: a.tag,
              low: a.tag.toLowerCase(),
              zh: L.zh(a.tag) || "",
              zhLow: (L.zh(a.tag) || "").toLowerCase(),
              section: card.item?.section || "quality",
              aliasHit: a.alias,
            },
            a.alias === q ? 4 : 15
          );
        }
      }
    }
    return [...hits.values()]
      .sort((a, b) => a.rank - b.rank)
      .slice(0, 8)
      .map((x) => ({ ...x.entry, ai: x.ai }));
  }

  function currentGhost() {
    if (ghostDismissed || !ghostItems.length) return null;
    const st = getState();
    const inPool = new Set(st.pool);
    for (let step = 0; step < ghostItems.length; step++) {
      const idx = (ghostIdx + step) % ghostItems.length;
      const g = ghostItems[idx];
      if (!inPool.has(g.tag)) {
        ghostIdx = idx;
        return g;
      }
    }
    return null;
  }

  function effectiveCaret(st = getState()) {
    const total = st.pool.length + st.freeTerms.length;
    if (caretPos === null) return total;
    return Math.max(0, Math.min(caretPos, total));
  }

  function moveCaret(nextPos) {
    const st = getState();
    const total = st.pool.length + st.freeTerms.length;
    const p = Math.max(0, Math.min(nextPos, total));
    caretPos = p >= total ? null : p;
    const chips = [...chipsEl.querySelectorAll(":scope > .pt-chip")];
    const beforeRects = !reducedMotion() ? new Map(chips.map((n) => [n, n.getBoundingClientRect()])) : null;
    inputWrap.classList.toggle("is-mid", p < chips.length);
    const refNode = chips[p] || null;
    if (refNode !== inputWrap.nextSibling) {
      chipsEl.insertBefore(inputWrap, refNode);
    }
    if (beforeRects) {
      for (const [n, r0] of beforeRects) {
        const r1 = n.getBoundingClientRect();
        const dx = r0.left - r1.left;
        const dy = r0.top - r1.top;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          n.animate(
            [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
            { duration: DUR.micro + 20, easing: css(CURVE.out) }
          );
        }
      }
    }
    paintGhostAndMirror();
    input.focus({ preventScroll: true });
  }

  // 建議列晚一拍才到（等本機模型）：出現時從 0 長出來，收起時慢慢收，不要把底下的規則、抽牌鈕一格推走（電腦 36px、手機近 100px）。
  let stripMove = null;
  function paintGhostAndMirror() {
    const shown = !ghostStrip.hidden;
    const was = shown ? ghostStrip.offsetHeight : 0;
    paintGhost();
    inputWrap.classList.toggle("has-ghost", !!mirrorGhost.textContent);
    const now = !ghostStrip.hidden;
    if (now === shown || reducedMotion() || !wrap.isConnected) return;
    stripMove?.cancel();
    const gap = parseFloat(getComputedStyle(wrap).rowGap) || 0;
    const timing = { duration: DUR.short, easing: css(CURVE.out) };
    if (now) {
      const h = ghostStrip.offsetHeight;
      stripMove = ghostStrip.animate(
        [
          { height: "0px", paddingBlock: "0px", marginTop: `${-gap}px`, opacity: 0, overflow: "hidden" },
          { height: `${h}px`, marginTop: "0px", opacity: 1, overflow: "hidden" },
        ],
        timing
      );
    } else stripMove = wrap.animate([{ marginBottom: `${was + gap}px` }, { marginBottom: "0px" }], timing);
  }

  function paintGhost() {
    const val = input.value;
    const isMid = inputWrap.classList.contains("is-mid");
    mirrorTyped.textContent = val || "\u200b";
    if (val.trim()) {
      const top = menuItems[activeMenuIdx] || menuItems[0];
      if (top) {
        const trimmedVal = val.trimStart();
        const lowVal = trimmedVal.toLowerCase().replace(/_/g, " ");
        if (top.low.startsWith(lowVal)) {
          mirrorGhost.textContent = top.tag.slice(trimmedVal.length);
        } else {
          mirrorGhost.textContent = `  → ${top.tag}`;
        }
      } else {
        mirrorGhost.textContent = "";
      }
      // 打字時建議列只藏字、位置留著（聯想選單剛好蓋在上面）：收掉的話底下又會往上跳一段。
      ghostStrip.style.visibility = "hidden";
      return;
    }
    ghostStrip.style.visibility = "";

    // 游標插在膠囊中間且空著時：收斂成俐落文字游標，不在中間撐出大空白
    if (isMid) {
      mirrorGhost.textContent = "";
      ghostStrip.hidden = true;
      return;
    }

    // 空游標在尾端：顯示 7ms 本地模型的幽靈預測
    const g = currentGhost();
    if (g && active) {
      const L = getLibrary();
      const zhTxt = !english && L ? L.zh(g.tag) : "";
      mirrorGhost.textContent = zhTxt && zhTxt !== g.tag ? `${g.tag} · ${zhTxt}  [Tab]` : `${g.tag}  [Tab]`;
      const st = getState();
      const inPool = new Set(st.pool);
      const avail = ghostItems.filter((x) => !inPool.has(x.tag)).slice(0, 6);
      if (avail.length) {
        ghostStrip.replaceChildren(
          el("span", { class: "pt-ghost-label" }, english ? "Tab fill:" : "Tab AI："),
          ...avail.map((x) => {
            const isCur = x.tag === g.tag;
            const z = !english && L ? L.zh(x.tag) : "";
            return el(
              "button",
              {
                class: `pt-ghost-pill pressable${isCur ? " is-cur" : ""}`,
                type: "button",
                title: english
                  ? `${x.tag} — click or press Tab to add`
                  : `${z || x.tag}（${x.tag}）— 點一下或按 Tab 補入`,
                onmousedown: (e) => e.preventDefault(),
                onclick: () => acceptGhostOne(x),
              },
              el("span", { class: "pt-dot", style: `background:${SEC_DOT[x.section] || SEC_DOT.quality}` }),
              el("span", null, english ? x.tag : z && z !== x.tag ? `${x.tag} · ${z}` : x.tag)
            );
          }),
          avail.length >= 2
            ? el(
                "button",
                {
                  class: "pt-ghost-all pressable",
                  type: "button",
                  title: t("一次補入這批推薦（等同 Ctrl+Tab）"),
                  onmousedown: (e) => e.preventDefault(),
                  onclick: () => acceptGhostBatch(),
                },
                english ? `Fill ${Math.min(8, avail.length)} (Ctrl+Tab)` : `全補 ${Math.min(8, avail.length)} 張`
              )
            : null
        );
        ghostStrip.hidden = false;
      } else {
        ghostStrip.hidden = true;
      }
    } else {
      mirrorGhost.textContent = "";
      ghostStrip.hidden = true;
    }
  }

  function paintMenu() {
    const val = input.value.trim();
    if (!val) {
      menuItems = [];
      showMenu(false);
      menuVisible = false;
      paintGhostAndMirror();
      return;
    }
    menuItems = searchTags(val);
    if (activeMenuIdx >= menuItems.length) activeMenuIdx = 0;

    const st = getState();
    const nodes = menuItems.map((it, i) =>
      el(
        "button",
        {
          class: `pt-menu-item${i === activeMenuIdx ? " is-active" : ""}`,
          type: "button",
          role: "option",
          "aria-selected": i === activeMenuIdx ? "true" : "false",
          onmousedown: (e) => e.preventDefault(),
          onmouseenter: () => {
            if (activeMenuIdx !== i) {
              activeMenuIdx = i;
              updateMenuActive();
              paintGhostAndMirror();
            }
          },
          onclick: () => {
            commitRecognized(it.tag, 1, false);
            input.value = "";
            activeMenuIdx = 0;
            paintMenu();
            input.focus();
          },
        },
        el("span", { class: "pt-dot", style: `background:${SEC_DOT[it.section] || SEC_DOT.quality}` }),
        el("span", { class: "pt-menu-tag" }, it.tag),
        !english && it.zh && it.zh !== it.tag ? el("span", { class: "pt-menu-zh" }, it.zh) : null,
        it.ai ? el("span", { class: "pt-menu-ai", title: t("本地 AI 模型推薦") }, "✦") : null
      )
    );

    const footerNote = menuItems.length
      ? el("div", { class: "pt-menu-foot" }, english ? "Tab / Enter to select · , to commit raw text" : "Tab／Enter 選取 · 逗號直接確認")
      : el(
          "div",
          { class: "pt-menu-foot is-empty" },
          st.freeEnabled
            ? t("詞庫未收錄 — 按 Enter 或 , 以自由詞保留並送進提示詞")
            : t("詞庫未收錄 — 按 Enter 或 , 記為待修正（不送出圖），或開啟上方「自由詞」")
        );

    const wasHidden = menuEl.hidden;
    menuEl.replaceChildren(...nodes, footerNote);
    showMenu(true);
    menuVisible = true;
    if (wasHidden) revealMenu();
    if (wasHidden && !reducedMotion()) {
      menuEl.animate(
        [
          { opacity: 0, transform: "translateY(-4px) scale(0.985)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: DUR.micro + 30, easing: css(CURVE.out) }
      );
    }
    paintGhostAndMirror();
  }

  /** 手機鍵盤開著時，選單常常整個在看得到的範圍外：捲上來一點。最多捲到輸入列貼著頁首，不把正在打的字捲走。 */
  function revealMenu() {
    if (!matchMedia("(pointer: coarse)").matches) return;
    const vv = window.visualViewport;
    const over = menuEl.getBoundingClientRect().bottom + 8 - (vv ? vv.offsetTop + vv.height : innerHeight);
    const head = Math.max(vv?.offsetTop || 0, document.querySelector(".mast")?.getBoundingClientRect().bottom || 0);
    const room = inputWrap.getBoundingClientRect().top - head - 8;
    const by = Math.min(over, room);
    if (by > 0) scrollBy({ top: by, behavior: reducedMotion() ? "auto" : "smooth" });
  }

  function updateMenuActive() {
    [...menuEl.querySelectorAll(".pt-menu-item")].forEach((n, i) => {
      n.classList.toggle("is-active", i === activeMenuIdx);
      n.setAttribute("aria-selected", i === activeMenuIdx ? "true" : "false");
    });
  }

  function cancelGhostFetch() {
    clearTimeout(ghostTimer);
    ghostTimer = 0;
    ghostSeq++;
    ghostAbort?.abort();
    ghostAbort = null;
  }

  function scheduleGhostFetch(force = false) {
    if (!active) return;
    const st = getState();
    const sig = st.pool.join("|");
    if (!force && sig === ghostSig && ghostItems.length) {
      paintGhostAndMirror();
      return;
    }
    cancelGhostFetch();
    const mySeq = ghostSeq;
    ghostTimer = setTimeout(async () => {
      ghostTimer = 0;
      if (!active || mySeq !== ghostSeq) return;
      const reqSig = getState().pool.join("|");
      const ac = (ghostAbort = new AbortController());
      try {
        const res = await queryGhost({ signal: ac.signal });
        if (mySeq !== ghostSeq || !active || reqSig !== getState().pool.join("|")) return;
        ghostSig = reqSig;
        ghostItems = Array.isArray(res?.items) ? res.items : [];
        ghostIdx = 0;
        ghostDismissed = false;
        paintGhostAndMirror();
      } catch {
        // 靜默退回，不干擾打字
      } finally {
        if (ghostAbort === ac) ghostAbort = null;
      }
    }, force ? 20 : 120);
  }

  function commitRecognized(tag, weight = 1, asAi = false) {
    const st = getState();
    const pos = effectiveCaret(st);
    const wasMid = caretPos !== null;
    const insertAt = wasMid ? Math.min(pos, st.pool.length) : undefined;
    const addedCount = onAddTag(tag, { weight, asAi, insertAt });
    const n = typeof addedCount === "number" ? addedCount : addedCount ? 1 : 0;
    if (n > 0) {
      if (wasMid) moveCaret(pos + n);
      ghostDismissed = false;
      scheduleGhostFetch(true);
    }
    return n > 0;
  }

  function acceptGhostOne(item) {
    const g = item || currentGhost();
    if (!g) return false;
    const ok = commitRecognized(g.tag, 1, true);
    if (ok) input.focus({ preventScroll: true });
    return ok;
  }

  function acceptGhostBatch() {
    const st = getState();
    const inPool = new Set(st.pool);
    const picks = ghostItems.filter((x) => !inPool.has(x.tag)).slice(0, 8);
    if (!picks.length) return false;
    const pos = effectiveCaret(st);
    const wasMid = caretPos !== null;
    const insertAt = wasMid ? Math.min(pos, st.pool.length) : undefined;
    const n = onAddBatch(
      picks.map((x) => ({ tag: x.tag, weight: 1 })),
      { asAi: true, insertAt }
    );
    if (n > 0) {
      if (wasMid) moveCaret(pos + n);
      showInlineStatus(english ? `Auto-filled ${n} tags` : `AI 已補滿 ${n} 張`);
      scheduleGhostFetch(true);
    }
    input.focus({ preventScroll: true });
    return n > 0;
  }

  function commitRawText(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return;
    const L = getLibrary();
    if (!L) return;
    const parsed = parsePrompt(text, {
      lexTags: L.tags,
      isCard: (tag) => L.byTag.has(tag),
      zh: (tag) => L.zh(tag) || tag,
      banned: L.banned || [],
    });

    if (parsed.cards.length === 1 && !parsed.unknown.length && !parsed.blocked.length) {
      const c = parsed.cards[0];
      commitRecognized(c.tag, c.w || 1, false);
      return;
    }

    if (parsed.cards.length > 0) {
      const st = getState();
      const pos = effectiveCaret(st);
      const wasMid = caretPos !== null;
      const insertAt = wasMid ? Math.min(pos, st.pool.length) : undefined;
      const n = onAddBatch(
        parsed.cards.map((c) => ({ tag: c.tag, weight: c.w || 1 })),
        { asAi: false, insertAt }
      );
      if (wasMid && n > 0) moveCaret(pos + n);
      scheduleGhostFetch(true);
    }

    const hardSet = new Set([...HARD_BANNED, ...(L.banned || [])].map((x) => x.toLowerCase()));
    for (const u of parsed.unknown) {
      const clean = u.trim();
      if (!clean) continue;
      if (hardSet.has(norm(clean))) {
        showInlineStatus(t("此標籤受安全規則限制，無法加入"), true);
        continue;
      }
      const stNow = getState();
      const posNow = effectiveCaret(stNow);
      const wasMidNow = caretPos !== null;
      const freeIdx = wasMidNow ? Math.max(0, posNow - stNow.pool.length) : undefined;
      if (onAddFreeTerm(clean, freeIdx) && wasMidNow) {
        moveCaret(posNow + 1);
      }
    }

    if (parsed.blocked.length) {
      showInlineStatus(
        english ? `Blocked by safety rules: ${parsed.blocked.join(", ")}` : `受安全規則限制已略過：${parsed.blocked.join("、")}`,
        true
      );
    } else if (parsed.quality.length && !parsed.cards.length && !parsed.unknown.length) {
      showInlineStatus(t("畫質／分級詞會由生圖規則自動套用，不需重複加入"));
    } else if (parsed.loras.length && !parsed.cards.length && !parsed.unknown.length) {
      showInlineStatus(t("LoRA 請從「選 LoRA」面板套用"));
    }
  }

  // --- 輸入與快捷鍵事件 ---
  input.addEventListener("input", () => {
    closeFixPop();
    // 打出逗號（英文或中文）立刻切分並確認前面那段
    if (/[,，\n]/.test(input.value)) {
      const parts = input.value.split(/[,，\n]/);
      const tail = parts.pop() || "";
      const head = parts.map((s) => s.trim()).filter(Boolean).join(", ");
      input.value = tail.trimStart();
      if (head) commitRawText(head);
    }
    activeMenuIdx = 0;
    paintMenu();
  });

  input.addEventListener("paste", (e) => {
    const pasted = e.clipboardData?.getData("text") || "";
    if (/[,，\n]/.test(pasted)) {
      e.preventDefault();
      const combined = (input.value ? input.value + ", " : "") + pasted;
      input.value = "";
      commitRawText(combined);
      paintMenu();
    }
  });

  input.addEventListener("focus", () => {
    if (!input.value.trim()) scheduleGhostFetch(false);
    paintMenu();
  });

  input.addEventListener("blur", () => {
    setTimeout(() => {
      if (!wrap.contains(document.activeElement)) {
        showMenu(false);
      }
    }, 120);
  });

  input.addEventListener("keydown", (e) => {
    // 中文輸入法（注音／拼音）選字組字時不攔截 Enter / Tab / 方向鍵
    if (e.isComposing || e.keyCode === 229) return;
    const val = input.value;
    const hasText = val.trim().length > 0;

    if (e.key === "Tab") {
      if (hasText && menuItems.length) {
        e.preventDefault();
        const pick = menuItems[activeMenuIdx] || menuItems[0];
        commitRecognized(pick.tag, 1, false);
        input.value = "";
        activeMenuIdx = 0;
        paintMenu();
        input.focus({ preventScroll: true });
        return;
      }
      if (!hasText && currentGhost()) {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          acceptGhostBatch();
        } else if (e.shiftKey) {
          ghostIdx = (ghostIdx + 1) % ghostItems.length;
          paintGhostAndMirror();
        } else {
          acceptGhostOne();
        }
        input.focus({ preventScroll: true });
        return;
      }
      return; // 無候選時放行 Tab 焦點移動，不造成鍵盤陷阱
    }

    if (e.key === "Enter") {
      e.preventDefault();
      if (hasText) {
        const hasWeightSyntax = /[:()[\]]/.test(val);
        if (!hasWeightSyntax && !menuEl.hidden && menuItems.length) {
          commitRecognized((menuItems[activeMenuIdx] || menuItems[0]).tag, 1, false);
        } else {
          commitRawText(val);
        }
        input.value = "";
        activeMenuIdx = 0;
        paintMenu();
        input.focus({ preventScroll: true });
      } else if (currentGhost()) {
        acceptGhostOne();
        input.focus({ preventScroll: true });
      }
      return;
    }

    if (e.key === "ArrowDown" && hasText && menuItems.length) {
      e.preventDefault();
      activeMenuIdx = (activeMenuIdx + 1) % menuItems.length;
      updateMenuActive();
      paintGhostAndMirror();
      return;
    }

    if (e.key === "ArrowUp" && hasText && menuItems.length) {
      e.preventDefault();
      activeMenuIdx = (activeMenuIdx - 1 + menuItems.length) % menuItems.length;
      updateMenuActive();
      paintGhostAndMirror();
      return;
    }

    // Ctrl+Z：空輸入時復原上一步增刪詞
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !val) {
      if (onUndo?.()) {
        e.preventDefault();
        scheduleGhostFetch(true);
        input.focus({ preventScroll: true });
      }
      return;
    }

    // 方向鍵移動游標（像注音／純文字把每個標籤當成一個字）
    if (!val && e.key === "ArrowLeft") {
      const pos = effectiveCaret();
      if (pos > 0) {
        e.preventDefault();
        moveCaret(pos - 1);
      }
      return;
    }

    if (!val && e.key === "ArrowRight") {
      const st = getState();
      const total = st.pool.length + st.freeTerms.length;
      const pos = effectiveCaret(st);
      if (pos < total) {
        e.preventDefault();
        moveCaret(pos + 1);
        return;
      }
      // 已在最尾端時，按 → 瞬切下一個 7ms 幽靈建議
      if (ghostItems.length > 1) {
        e.preventDefault();
        ghostDismissed = false;
        ghostIdx = (ghostIdx + 1) % ghostItems.length;
        paintGhostAndMirror();
        if (!reducedMotion()) {
          mirrorGhost.animate(
            [
              { opacity: 0.2, transform: "translateX(5px)" },
              { opacity: 0.55, transform: "none" },
            ],
            { duration: DUR.micro, easing: css(CURVE.out) }
          );
        }
      }
      return;
    }

    if (!val && e.key === "Home") {
      e.preventDefault();
      moveCaret(0);
      return;
    }

    if (!val && e.key === "End") {
      e.preventDefault();
      const st = getState();
      moveCaret(st.pool.length + st.freeTerms.length);
      return;
    }

    // Alt+] 隨時瞬切下一個 7ms 幽靈建議
    if (!hasText && e.altKey && e.key === "]" && ghostItems.length > 1) {
      e.preventDefault();
      ghostDismissed = false;
      ghostIdx = (ghostIdx + 1) % ghostItems.length;
      paintGhostAndMirror();
      if (!reducedMotion()) {
        mirrorGhost.animate(
          [
            { opacity: 0.2, transform: "translateX(5px)" },
            { opacity: 0.55, transform: "none" },
          ],
          { duration: DUR.micro, easing: css(CURVE.out) }
        );
      }
      return;
    }

    if (e.key === "Escape") {
      closeFixPop();
      if (!menuEl.hidden) {
        showMenu(false);
        return;
      }
      if (!hasText && !ghostDismissed && ghostItems.length) {
        ghostDismissed = true;
        paintGhostAndMirror();
      }
      return;
    }

    // Backspace：立刻刪掉游標左邊那一顆詞（一詞一字，可用 Ctrl+Z 復原）
    if (e.key === "Backspace" && !val) {
      const st = getState();
      const total = st.pool.length + st.freeTerms.length;
      const pos = effectiveCaret(st);
      if (pos <= 0) return;
      e.preventDefault();
      const idx = pos - 1;
      caretPos = idx >= total - 1 ? null : idx;
      if (idx < st.pool.length) onRemoveTag(st.pool[idx]);
      else onRemoveFreeTerm(st.freeTerms[idx - st.pool.length]);
      scheduleGhostFetch(true);
      input.focus({ preventScroll: true });
      return;
    }

    // Delete：立刻刪掉游標右邊那一顆詞（後面的詞往左補上）
    if (e.key === "Delete" && !val) {
      const st = getState();
      const total = st.pool.length + st.freeTerms.length;
      const pos = effectiveCaret(st);
      if (pos >= total) return;
      e.preventDefault();
      caretPos = pos >= total - 1 ? null : pos;
      if (pos < st.pool.length) onRemoveTag(st.pool[pos]);
      else onRemoveFreeTerm(st.freeTerms[pos - st.pool.length]);
      scheduleGhostFetch(true);
      input.focus({ preventScroll: true });
      return;
    }
  });

  document.addEventListener("pointerdown", (e) => {
    if (fixPop && !fixPop.contains(e.target)) closeFixPop();
  });

  // --- 繪製全部膠囊 ---
  function render() {
    const st = getState();
    const L = getLibrary();
    freeToggle.setAttribute("aria-pressed", st.freeEnabled ? "true" : "false");

    const chipNodes = [];
    st.pool.forEach((tag, chipIdx) => {
      const card = L?.byTag.get(tag);
      const sec = card?.item?.section || "quality";
      const zh = !english && L ? L.zh(tag) : "";
      const w = st.weights.get(tag);
      const isAi = st.aiFilled.has(tag);
      const isClash = st.clashing.has(tag);
      const isBlocked = st.blockedSet.has(tag);
      const carriedFrom = st.carriedBy[tag];

      const tipParts = [tag];
      if (zh && zh !== tag) tipParts.push(zh);
      if (carriedFrom) tipParts.push(english ? `companion of ${carriedFrom}` : `跟著「${L?.zh(carriedFrom) || carriedFrom}」附帶進來`);
      if (isClash) tipParts.push(t("與池中另一張牌互斥或衝突"));
      if (isBlocked) tipParts.push(t("目前分級會擋掉這張牌"));
      tipParts.push(t("點左右移游標 · 雙擊改字 · 滾輪調份量"));

      const chip = el(
        "span",
        {
          class: `pt-chip${isAi ? " is-ai" : ""}${isClash ? " is-clash" : ""}${isBlocked ? " is-blocked" : ""}${carriedFrom ? " is-carried" : ""}`,
          dataset: { tag },
          title: tipParts.join(" · "),
          onclick: (e) => {
            if (e.target.closest("button")) return;
            const r = chip.getBoundingClientRect();
            const placeAfter = e.clientX >= r.left + r.width / 2;
            moveCaret(placeAfter ? chipIdx + 1 : chipIdx);
          },
          ondblclick: () => {
            caretPos = chipIdx;
            onRemoveTag(tag);
            input.value = tag;
            input.focus();
            input.select();
            paintMenu();
          },
          onwheel: (e) => {
            if (!onStepWeight) return;
            e.preventDefault();
            onStepWeight(tag, e.deltaY < 0 ? 1 : -1);
          },
        },
        el("span", { class: "pt-dot", style: `background:${SEC_DOT[sec] || SEC_DOT.quality}`, "aria-hidden": "true" }),
        isAi
          ? el(
              "button",
              {
                class: "pt-ai-badge pressable",
                type: "button",
                title: t("AI補入的牌：點一下保留為自選"),
                onclick: (e) => {
                  e.stopPropagation();
                  onPromoteAi(tag);
                },
              },
              "AI"
            )
          : null,
        el("span", { class: "pt-chip-text" }, tag),
        zh && zh !== tag ? el("span", { class: "pt-chip-zh" }, zh) : null,
        w && Math.abs(w - 1) > 1e-3 ? el("span", { class: "pt-chip-w" }, Number(w.toFixed(1))) : null,
        el(
          "button",
          {
            class: "pt-chip-x",
            type: "button",
            "aria-label": `${t("移除")} ${tag}`,
            onclick: (e) => {
              e.stopPropagation();
              onRemoveTag(tag);
              scheduleGhostFetch(true);
              input.focus({ preventScroll: true });
            },
          },
          "×"
        )
      );
      chipNodes.push(chip);
    });

    for (const term of st.freeTerms) {
      const chip = el(
        "span",
        {
          class: `pt-chip ${st.freeEnabled ? "is-free" : "is-warn"}`,
          dataset: { free: term },
          title: st.freeEnabled
            ? t("自由詞：出圖時會一起送進提示詞（點一下可查看相近詞庫標籤）")
            : t("未收錄於詞庫（未送出圖）：點一下查看相近修正建議，或開啟上方「自由詞」"),
          onclick: (e) => {
            if (e.target.closest(".pt-chip-x")) return;
            openFixPopover(term, chip);
          },
        },
        el("span", { class: "pt-free-tag" }, st.freeEnabled ? t("自由") : t("未收錄")),
        el("span", { class: "pt-chip-text" }, term),
        el(
          "button",
          {
            class: "pt-chip-x",
            type: "button",
            "aria-label": `${t("移除")} ${term}`,
            onclick: (e) => {
              e.stopPropagation();
              closeFixPop();
              onRemoveFreeTerm(term);
              input.focus({ preventScroll: true });
            },
          },
          "×"
        )
      );
      chipNodes.push(chip);
    }

    // 讓 inputWrap 永遠留在 DOM 不拔插（依游標位置前後插入膠囊），連續打字／中文輸入法絕不丟失焦點
    const pos = effectiveCaret(st);
    if (caretPos !== null && pos >= chipNodes.length) caretPos = null;
    if (inputWrap.parentNode !== chipsEl) chipsEl.append(inputWrap);
    for (const old of [...chipsEl.querySelectorAll(":scope > .pt-chip")]) old.remove();
    const leftNodes = chipNodes.slice(0, pos);
    const rightNodes = chipNodes.slice(pos);
    if (leftNodes.length) inputWrap.before(...leftNodes);
    if (rightNodes.length) inputWrap.after(...rightNodes);
    inputWrap.classList.toggle("is-mid", pos < chipNodes.length);
    // 只有「剛新進來」的膠囊給一記克制的墨印微落定（不重播既有膠囊、絕無飛牌）
    if (active && !reducedMotion()) {
      let freshIdx = 0;
      for (const node of chipNodes) {
        const tg = node.dataset.tag;
        const fr = node.dataset.free;
        const isFresh = (tg && !renderedTags.has(tg)) || (fr && !renderedFree.has(fr));
        if (isFresh) {
          node.animate(
            [
              { opacity: 0, transform: "scale(0.92) translateY(3px)" },
              { opacity: 1, transform: "none" },
            ],
            {
              duration: DUR.micro + 50,
              delay: Math.min(freshIdx, 8) * 18,
              easing: css(CURVE.out),
              fill: "backwards",
            }
          );
          freshIdx++;
        }
      }
    }
    renderedTags = new Set(st.pool);
    renderedFree = new Set(st.freeTerms);
    if (active) {
      paintGhostAndMirror();
      scheduleGhostFetch(false);
    }
  }

  return {
    render,
    setActive(v) {
      const wasActive = active;
      active = !!v;
      if (!active) {
        showMenu(false);
        menuVisible = false;
        closeFixPop();
        cancelGhostFetch();
      } else {
        // 初次切入打字模式時先把既有牌記為已呈現，避免整堆既有膠囊亂跳
        if (!wasActive) {
          const st = getState();
          renderedTags = new Set(st.pool);
          renderedFree = new Set(st.freeTerms);
        }
        render();
        scheduleGhostFetch(true);
      }
    },
    focus() {
      input.focus();
    },
    invalidateGhost() {
      ghostSig = "";
      cancelGhostFetch();
      if (active) scheduleGhostFetch(true);
    },
  };
}
