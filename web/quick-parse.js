/**
 * 從圖變成牌（墨池、疊印台共用）：不用換到解析池，在原地把一張圖丟給 WD14 Tagger（/api/parse），
 * 認出來的字變成牌，放進合成池／卡池。
 *
 *   - 入口：圖拖進頁面任何地方（整頁蓋一層「放開」）、在空白處 Ctrl+V 貼圖（貼文字照舊是貼上提示詞）、
 *     或按房間上的「從圖」選一張（手機上就是這顆）。
 *   - 小面板：圖上一道朱光掃描、數秒數；解析完牌從圖裡飛出來，照花色排好。確定的預設帶、可能的看上面的切換；
 *     分級擋住、在廢字簍的標出來不帶。點一張就不帶它。
 *   - 放進去：「加進合成池」（主要）或「換成這些牌」，兩邊房間原本的復原照舊。
 *   - 解析完怎麼辦可以自己設（mochi.parse.after.v1，這台記著）：先讓我挑／確定的直接放／全部直接放。
 *     直接放的也先讓牌飛出來看一眼，一秒多後自己放進去；這中間碰一下面板就停下來，改成自己挑。
 *   - 「在解析池打開」：把這張和結果交給解析池（同一份分頁紀錄 mochi.parse.tab.v1），不必重跑。
 *   - 解析設定（模型、門檻、不要的字）跟解析池同一份（mochi.parse.v1）。
 */
import { el, openSheet, toast, friendlyError } from "./ui.js";
import { parsePrompt } from "./paste-prompt.js";
import { cardNode, eagerArt, CARD_SUITS } from "./cards.js";
import { filterResults, stopFilter, countChange } from "./parse-motion.js";
import { confirmButton, refuse, lightMotion, reducedMotion, CURVE, DUR, css } from "./motion.js";
import { copyText } from "./copy-text.js";
import * as S from "./store.js";
import { PIXAI_MODEL, isPixaiBusy, createPixaiMeter, autoTagger, askPixai } from "./pixai-progress.js";

const SETTINGS_KEY = "mochi.parse.v1";
const AFTER_KEY = "mochi.parse.after.v1";
const TAB_KEY = "mochi.parse.tab.v1";
const SEND_EDGE = 1024;
const KEEP_EDGE = 640;
const SLOW_MS = 7000;
// 直接放的模式：牌飛出來之後等多久自己放進去（碰一下面板就停）。
const AUTO_MS = 1500;
export const AFTER_MODES = [
  ["pick", "先讓我挑"],
  ["sure", "確定的直接放"],
  ["all", "全部直接放"],
];

export function parseAfter() {
  try {
    const v = JSON.parse(localStorage.getItem(AFTER_KEY) || "null");
    return AFTER_MODES.some(([k]) => k === v) ? v : "pick";
  } catch {
    return "pick";
  }
}
export function setParseAfter(v) {
  try {
    localStorage.setItem(AFTER_KEY, JSON.stringify(v));
  } catch {
    /* 存不了：這次照樣用 */
  }
}
function taggerSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

/** 圖 → 長邊 edge 的 data URL（WebP，瀏覽器不會存 WebP 的話用 JPEG）。透明的地方墊白（Tagger 自己也是墊白）。 */
export async function shrinkImage(blob, edge) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, edge / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k));
  const h = Math.max(1, Math.round(bmp.height * k));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, w, h);
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  let url = c.toDataURL("image/webp", 0.92);
  if (!url.startsWith("data:image/webp")) url = c.toDataURL("image/jpeg", 0.92);
  return { url, w, h };
}

const isImage = (f) => !!f && typeof f.type === "string" && f.type.startsWith("image/");
const hasFile = (e) => [...(e.dataTransfer?.types || [])].includes("Files");

/**
 * 掛上「從圖變成牌」。
 *   where：「合成池」「卡池」。button：房間上的「從圖」按鈕（可省略）。
 *   lexTags、isCard、zh、banned：同 parsePrompt。card(tag)：字盒的牌（畫牌、看花色）；assets：牌面。
 *   off(tag)：這張現在用不了的原因（分級、廢字簍），沒有就 null。用不了的不帶。
 *   apply(tags, { replace })：放進去（面板先收起來再叫）。ready()：房間準備好了沒（詞庫還沒讀完不收）。
 *   blocked()：現在不收圖（例如挑牌、別的面板開著）。
 */
export function mountQuickParse({ where, button = null, lexTags, isCard, zh, banned = () => [], card, assets, off = () => null, apply, ready = () => true, blocked = () => false }) {
  const tabId = Math.random().toString(36).slice(2, 12);
  const file = el("input", { type: "file", accept: "image/*", hidden: "", "aria-hidden": "true", tabindex: "-1" });
  document.body.append(file);
  file.addEventListener("change", () => {
    const f = file.files?.[0];
    file.value = "";
    if (f) take(f);
  });
  button?.addEventListener("click", () => {
    if (!ready()) return refuse(button);
    file.click();
  });

  // 拖一張圖進來：整頁蓋一層，說放開就解析。只認檔案（拖牌是自己的拖曳，不經過這裡）。
  const veil = el("div", { class: "qp-veil", "aria-hidden": "true" }, el("div", { class: "qp-veil-card" }, el("span", { class: "qp-veil-icon" }), el("b", {}, "放開：從這張圖變成牌"), el("span", {}, `認出來的字放進${where}`)));
  let depth = 0;
  const showVeil = (on) => {
    if (on && !veil.isConnected) document.body.append(veil);
    veil.dataset.on = on ? "true" : "false";
  };
  addEventListener("dragenter", (e) => {
    if (!hasFile(e) || blocked() || document.querySelector(".overlay")) return;
    depth += 1;
    showVeil(true);
  });
  addEventListener("dragleave", (e) => {
    if (!hasFile(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) showVeil(false);
  });
  addEventListener("dragover", (e) => {
    if (!hasFile(e) || blocked() || document.querySelector(".overlay")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });
  addEventListener("drop", (e) => {
    if (!hasFile(e)) return;
    const was = depth;
    depth = 0;
    showVeil(false);
    if (blocked() || (!was && document.querySelector(".overlay"))) return;
    e.preventDefault();
    const f = [...(e.dataTransfer.files || [])].find(isImage);
    if (f) take(f);
    else toast("要一張圖（PNG、JPEG、WebP）");
  });
  // 貼圖：抓在捕捉階段，比「貼上提示詞」（listenPaste）先看到；剪貼簿裡有圖才接手，文字照舊交給它。
  document.addEventListener(
    "paste",
    (e) => {
      const t = e.target;
      if (t?.closest?.("input, textarea, select, [contenteditable]") || document.querySelector(".overlay") || blocked()) return;
      const f = [...(e.clipboardData?.items || [])].find((x) => x.kind === "file" && isImage(x))?.getAsFile();
      if (!f) return;
      e.preventDefault();
      e.stopPropagation();
      take(f);
    },
    true
  );

  let live = null; // 開著的那一個面板

  async function take(blob) {
    if (!isImage(blob)) return toast("要一張圖（PNG、JPEG、WebP）");
    if (!ready()) return toast("字盒還在準備，等一下再放圖");
    let img;
    try {
      img = await shrinkImage(blob, SEND_EDGE);
    } catch {
      return toast("這張圖打不開，換一張試試");
    }
    live?.close();
    live = openPanel(img);
  }

  function openPanel(img) {
    const shot = { ...img, tags: null, settings: null, secs: 0 };
    let parsed = null; // { cards: [{ tag, sure }], unknown: [] }
    let failed = ""; // 解析失敗的原因：「在解析池打開」帶過去，那邊可以調門檻、換模型再試
    let trust = parseAfter() === "all" ? "all" : "sure";
    const offSet = new Set();
    let ac = null;
    let tick = 0;
    let autoT = 0;
    let closed = false;
    const cells = new Map();

    const imgEl = el("img", { class: "qp-img", src: shot.url, alt: "要解析的圖", width: shot.w, height: shot.h });
    const frame = el("div", { class: "qp-frame" }, imgEl, el("span", { class: "qp-scan", "aria-hidden": "true" }), el("span", { class: "qp-grain", "aria-hidden": "true" }));
    const statusEl = el("p", { class: "qp-status", "aria-live": "polite" });
    const grid = el("div", { class: "qp-cards", role: "list", "aria-label": "認出來的牌" });
    const extra = el("p", { class: "qp-extra" });
    const trustBtns = [
      ["sure", "只要確定的"],
      ["all", "也要可能的"],
    ].map(([v, label]) => {
      const b = el("button", { class: "qp-seg pressable", type: "button", dataset: { v } }, label);
      b.addEventListener("click", () => {
        stopAuto();
        if (!parsed || trust === v) return;
        trust = v;
        paintTrust();
        paintCount();
        filterResults(grid, v === "sure", paintFilter);
      });
      return b;
    });
    const afterSel = el(
      "select",
      { class: "qp-after", "aria-label": "解析完怎麼放" },
      AFTER_MODES.map(([v, label]) => el("option", { value: v }, label))
    );
    afterSel.value = parseAfter();
    afterSel.addEventListener("change", () => setParseAfter(afterSel.value));
    const tools = el(
      "div",
      { class: "qp-tools", hidden: "" },
      el("div", { class: "qp-segs", role: "group", "aria-label": "可能的字帶不帶" }, trustBtns),
      el("label", { class: "qp-after-wrap" }, el("span", {}, "解析完"), afterSel)
    );
    const addLabel = el("span", {}, `加進${where}`);
    const addBtn = el("button", { class: "btn btn-primary qp-add", type: "button", disabled: "" }, addLabel);
    const replaceBtn = el("button", { class: "btn", type: "button", disabled: "" }, "換成這些牌");
    const moreBtn = el("button", { class: "link-btn pressable qp-more", type: "button", disabled: "" }, "在解析池打開");
    const body = el("div", { class: "qp", dataset: { state: "loading" } }, el("div", { class: "qp-shot" }, frame, statusEl), el("div", { class: "qp-side" }, tools, grid, extra));
    const sheet = openSheet("從圖變成牌", body, {
      wide: true,
      foot: [addBtn, replaceBtn, moreBtn],
      onClose: () => {
        closed = true;
        stopFilter(grid);
        clearInterval(tick);
        clearTimeout(autoT);
        // 還在解析就關掉：請求中止，伺服器照 tab 拿掉這一張（不碰正在印的圖）。
        ac?.abort();
        if (live === panel) live = null;
      },
    });
    // 碰一下面板（自動放進去的倒數中）：停下來，改成自己挑。
    body.closest(".sheet")?.addEventListener("pointerdown", (e) => {
      if (autoT && !e.target.closest(".qp-add")) stopAuto();
    });

    const shown = (c) => trust === "all" || c.sure;
    const why = (tag) => off(tag);
    const picked = () => (parsed ? parsed.cards.filter((c) => shown(c) && !offSet.has(c.tag) && !why(c.tag)).map((c) => c.tag) : []);

    function status(...kids) {
      statusEl.replaceChildren(...kids.filter(Boolean));
    }

    async function run() {
      ac?.abort();
      const mine = (ac = new AbortController());
      body.dataset.state = "loading";
      // 再試一次：解析中不交給解析池（跟第一次一樣），上一次的失敗原因也作廢
      failed = "";
      if (!shot.tags) moreBtn.disabled = true;
      const t0 = performance.now();
      let curCfg = taggerSettings();
      let isPixai = curCfg.model === PIXAI_MODEL;
      let qpPixBox = null;
      let qpPixMeter = null;
      let qpPixSawBusy = false;
      let qpPixPoll = 0;
      const stopQpPixPoll = () => {
        clearInterval(qpPixPoll);
        qpPixPoll = 0;
      };
      const pollQpPix = async () => {
        if (closed || ac !== mine || mine.signal.aborted) return stopQpPixPoll();
        try {
          const r = await fetch("/api/parse/pixai", { cache: "no-store", signal: mine.signal });
          const px = await r.json();
          if (!px?.ok || closed || ac !== mine) return;
          if (isPixaiBusy(px)) {
            qpPixSawBusy = true;
            if (!qpPixBox) {
              qpPixMeter = createPixaiMeter({ compact: true, firstUse: true });
              qpPixBox = el("div", { class: "qp-pixai-live" }, qpPixMeter.root);
              status(qpPixBox);
              if (!reducedMotion()) {
                qpPixBox.animate(
                  [{ opacity: 0, transform: "translateY(5px)" }, { opacity: 1, transform: "none" }],
                  { duration: DUR.short, easing: css(CURVE.out) }
                );
              }
            }
            qpPixMeter.update(px.download);
          } else if (qpPixSawBusy && qpPixMeter) {
            qpPixMeter.finish("下載完成，正在解析圖片…");
            stopQpPixPoll();
          }
        } catch {
          /* ignore */
        }
      };
      const say = () => {
        if (closed || ac !== mine) return;
        if (qpPixBox) return;
        const s = (performance.now() - t0) / 1000;
        status(
          el("span", {}, s * 1000 >= SLOW_MS ? "還在解析…" : "解析中…"),
          el("b", { class: "qp-secs" }, `${s.toFixed(0)} 秒`),
          s * 1000 >= SLOW_MS
            ? el(
                "span",
                { class: "qp-why" },
                isPixai
                  ? "首次使用內建 PixAI 模型會自動準備獨立環境與下載模型，之後每張不到一秒。"
                  : "ComfyUI 可能正在印別張（等那張印完就輪到），或第一次用這個模型、正在下載。"
              )
            : null
        );
      };
      say();
      clearInterval(tick);
      tick = setInterval(say, 1000);
      // 沒存過模型：跟解析池一樣，PixAI 裝好了就用它（以前送空的設定，伺服器一律去找 ComfyUI）。
      if (!curCfg.model) {
        curCfg = { ...autoTagger(await askPixai(mine.signal)), ...curCfg };
        if (mine.signal.aborted || closed || ac !== mine) return;
        isPixai = curCfg.model === PIXAI_MODEL;
      }
      if (isPixai) {
        pollQpPix();
        qpPixPoll = setInterval(pollQpPix, 300);
      }
      let j = null;
      let err = null;
      try {
        const r = await fetch("/api/parse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image: shot.url, settings: curCfg, tab: tabId }),
          signal: mine.signal,
        });
        j = await r.json().catch(() => ({ ok: false, error: `伺服器回 ${r.status}` }));
        if (!r.ok || !j.ok) err = j;
      } catch (e) {
        stopQpPixPoll();
        if (mine.signal.aborted || closed) return;
        err = { error: friendlyError(e) };
      }
      stopQpPixPoll();
      if (mine.signal.aborted || closed || ac !== mine) return;
      clearInterval(tick);
      if (err) {
        body.dataset.state = "error";
        failed = err.error || "解析失敗";
        moreBtn.disabled = false;
        const retry = el("button", { class: "link-btn pressable", type: "button", onclick: () => run() }, "再試一次");
        status(el("span", { class: "qp-err" }, err.error || "解析失敗"), " ", err.code === "no_tagger" ? null : retry);
        return;
      }
      failed = "";
      shot.tags = j.tags || [];
      shot.settings = j.settings || curCfg;
      shot.secs = (performance.now() - t0) / 1000;
      digest();
      body.dataset.state = "done";
      frame.dataset.flash = "";
      setTimeout(() => delete frame.dataset.flash, 1300);
      render();
      deal();
      const mode = afterSel.value;
      if (mode !== "pick" && picked().length) startAuto();
    }

    function digest() {
      const sureOf = new Map(shot.tags.map((x) => [x.tag, !!x.sure]));
      const res = parsePrompt(shot.tags.map((x) => x.tag).join("\n"), { lexTags: lexTags(), banned: banned(), isCard, zh });
      const rank = (t) => {
        const i = CARD_SUITS.indexOf(card(t)?.suit);
        return i < 0 ? CARD_SUITS.length : i;
      };
      const cards = res.cards.map(({ tag, raw }, i) => ({ tag, sure: sureOf.get(raw) ?? true, i }));
      cards.sort((a, b) => rank(a.tag) - rank(b.tag) || a.i - b.i);
      parsed = { cards, unknown: [...res.unknown, ...res.engine] };
    }

    function cellOf(c) {
      let cell = cells.get(c.tag);
      if (cell) return cell;
      const node = eagerArt(cardNode(card(c.tag), assets(), { tagName: "button" }));
      node.classList.add("pressable");
      node.addEventListener("click", () => {
        if (why(c.tag)) return refuse(node);
        stopAuto();
        if (offSet.has(c.tag)) offSet.delete(c.tag);
        else offSet.add(c.tag);
        paintCell(c);
        paintCount();
      });
      cell = el(
        "div",
        { class: "qp-cell", role: "listitem", dataset: { tag: c.tag } },
        node,
        el("span", { class: "qp-tick", "aria-hidden": "true" }),
        el("span", { class: "qp-conf" }, el("i", { "aria-hidden": "true" }), el("i", { "aria-hidden": "true" }), el("span", { class: "qp-conf-text" }))
      );
      cells.set(c.tag, cell);
      return cell;
    }

    function render() {
      tools.hidden = !parsed.cards.length;
      grid.replaceChildren(...parsed.cards.map(cellOf));
      for (const c of parsed.cards) paintCell(c);
      paintTrust();
      paintFilter();
      paintCount();
      renderExtra();
    }

    function paintCell(c) {
      const cell = cellOf(c);
      const w = why(c.tag);
      const on = !offSet.has(c.tag) && !w;
      cell.dataset.sure = c.sure ? "1" : "0";
      cell.dataset.on = on ? "1" : "0";
      if (w) cell.dataset.lock = "";
      else delete cell.dataset.lock;
      cell.querySelector(".qp-conf-text").textContent = w || (c.sure ? "確定" : "可能");
      const btn = cell.querySelector(".card");
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      const name = zh(c.tag);
      btn.title = w ? w : on ? `${name}：會帶走，點一下不帶` : `${name}：不帶，點一下帶走`;
    }

    function paintCount() {
      const n = picked().length;
      addBtn.disabled = !n;
      replaceBtn.disabled = !n;
      moreBtn.disabled = false;
      if (!autoT) {
        addLabel.textContent = n ? `加進${where}・${n} 張` : `加進${where}`;
        countChange(addLabel, n);
      }
    }

    function paintTrust() {
      for (const b of trustBtns) b.setAttribute("aria-pressed", b.dataset.v === trust ? "true" : "false");
    }

    function paintFilter() {
      for (const c of parsed.cards) if (!c.sure) cells.get(c.tag).hidden = !shown(c);
      const hiddenMaybe = trust === "sure" ? parsed.cards.filter((c) => !c.sure).length : 0;
      status(
        el("span", {}, `認出 ${shot.tags.length} 個字`),
        el("b", {}, `${parsed.cards.length} 張是牌`),
        hiddenMaybe ? el("span", {}, `${hiddenMaybe} 張可能的先藏著`) : null,
        el("span", {}, `${shot.secs.toFixed(1)} 秒`)
      );
    }

    function renderExtra() {
      if (!parsed.cards.length) grid.replaceChildren(el("p", { class: "qp-none" }, shot.tags.length ? "認出來的字詞庫都沒有。換一張輪廓清楚的圖，或到解析池調低門檻。" : "這張圖認不出字。換一張輪廓清楚的圖試試。"));
      const copy = parsed.unknown.length
        ? el(
            "button",
            {
              class: "link-btn pressable",
              type: "button",
              onclick: async (e) => {
                const b = e.currentTarget;
                if (await copyText(parsed.unknown.join(", "))) confirmButton(b, "複製了");
                else refuse(b);
              },
            },
            "複製"
          )
        : null;
      extra.replaceChildren(...(parsed.unknown.length ? [el("span", {}, `詞庫沒有的字 ${parsed.unknown.length} 個`), " ", copy] : []));
    }

    /** 牌從圖裡飛出來：從圖的正中間縮小、飛到自己那一格，一張接一張。 */
    function deal() {
      if (lightMotion()) return;
      const from = frame.getBoundingClientRect();
      const fx = from.left + from.width / 2;
      const fy = from.top + from.height / 2;
      const cellsShown = parsed.cards.filter(shown).map((c) => cells.get(c.tag));
      const rects = cellsShown.map(cell => cell.getBoundingClientRect());
      cellsShown.forEach((cell, i) => {
        const r = rects[i];
        const dx = fx - (r.left + r.width / 2);
        const dy = fy - (r.top + r.height / 2);
        cell.animate(
          [
            { transform: `translate(${dx}px, ${dy}px) scale(0.35) rotate(${i % 2 ? 8 : -8}deg)`, opacity: 0 },
            { opacity: 1, offset: 0.35 },
            { transform: "none", opacity: 1 },
          ],
          { id: "parse-deal", duration: DUR.long, delay: Math.min(i, 14) * 38, easing: css(CURVE.settle), fill: "backwards" }
        );
      });
    }

    /** 直接放的模式：主按鈕上一條進度跑完就放進去。 */
    function startAuto() {
      const n = picked().length;
      const wait = (lightMotion() ? 0 : Math.min(parsed.cards.length, 14) * 38) + AUTO_MS;
      addLabel.textContent = `${n} 張馬上放進${where}`;
      addBtn.dataset.auto = "";
      addBtn.style.setProperty("--qp-auto", `${wait}ms`);
      body.dataset.auto = "";
      autoT = setTimeout(() => {
        autoT = 0;
        go(false);
      }, wait);
    }
    function stopAuto() {
      if (!autoT) return;
      clearTimeout(autoT);
      autoT = 0;
      delete addBtn.dataset.auto;
      delete body.dataset.auto;
      paintCount();
    }

    function go(replace) {
      stopAuto();
      const tags = picked();
      if (!tags.length) return refuse(replace ? replaceBtn : addBtn);
      const context = Array.isArray(parsed?.unknown)
        ? parsed.unknown.filter((x) => typeof x === "string" && x.trim()).slice(0, 24)
        : [];
      sheet.close();
      setTimeout(() => apply(tags, { replace, context }), DUR.short);
    }
    addBtn.addEventListener("click", () => go(false));
    replaceBtn.addEventListener("click", () => go(true));

    // 交給解析池：同一份分頁紀錄（parse.js 的 restore 讀這個），換頁過去不必重跑。
    moreBtn.addEventListener("click", async () => {
      stopAuto();
      const snap = shot.tags ? { tags: shot.tags, settings: shot.settings, secs: shot.secs, off: [...offSet], trust } : { error: failed || "解析未完成" };
      let url = shot.url;
      try {
        url = (await shrinkImage(await (await fetch(shot.url)).blob(), KEEP_EDGE)).url;
      } catch {
        /* 縮不了就放原本那張 */
      }
      S.saveTab(TAB_KEY, { url, w: shot.w, h: shot.h, ...snap, at: Date.now() });
      location.href = "parse.html";
    });

    const panel = { close: () => sheet.close() };
    run();
    return panel;
  }

  return { take };
}
