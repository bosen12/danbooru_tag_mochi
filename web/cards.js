/**
 * 墨池的卡牌：整本詞庫 → 卡牌資料，以及卡面 DOM。
 * 花色、分級、插畫檔名都來自 web/card-art.js（字鋪、烘焙腳本共用同一份）。
 */
import { isCard, cardSuit, ratingTier, artFile, artSources, artUrl, groupSeal, CARD_SUIT_INFO, CARD_SUITS } from "./card-art.js";
import { searchKey, cardMatches, matchRank, searchCards, indexSearchNames, searchNoteText, warmSearchKeys } from "./card-search.js";
import { el, ICONS } from "./ui.js";
import { miniSet, bindArt, artFallback } from "./card-images.js";
import { DUR, CURVE, css, reducedMotion, rowChange, ghostOut, swapIn } from "./motion.js";
import { english, registerLexicon, t } from "./i18n.js";

export { CARD_SUIT_INFO, CARD_SUITS };
export { searchKey, cardMatches, matchRank, searchCards, indexSearchNames, searchNoteText, warmSearchKeys };

export const ERA_ZH = {
  any: "不限時代",
  // 時代「混合」抽出來的（engine 的 eraMix）：不同時代的東西一起出現。
  mixed: "混合",
  modern: "現代",
  ancient_china: "古中國",
  ancient_greece: "古希臘",
  medieval: "中世紀",
  edo: "江戶",
  victorian: "維多利亞",
};

export const RATING_ZH = { general: "全年齡", sensitive: "敏感", explicit: "色情" };

/** 詞庫 → 卡牌。順序照詞庫，所以同一類的字會排在一起。 */
export function buildLibrary(data, { ratingBlocked }) {
  registerLexicon(data);
  const cards = [];
  const byTag = new Map();
  for (const item of data.tags) {
    if (!isCard(item)) continue;
    const card = {
      tag: item.tag,
      zh: item.zh || item.tag,
      suit: cardSuit(item),
      // 字盒的分類籤照細分類（scripts/subgroups.py）；花色章仍看引擎的小分類。
      group: item.sub || item.group,
      groupZh: (data.groupZh && data.groupZh[item.sub || item.group]) || item.sub || item.group,
      seal: groupSeal(item),
      rating: ratingTier(item, ratingBlocked),
      gate: item.gate,
      eras: item.era || ["any"],
      item,
    };
    cards.push(card);
    byTag.set(card.tag, card);
  }
  // 詞庫本身是各段交錯的（每輪新字接在後面），照詞庫排的話同一類散在各處。
  // 改成花色 → 細分類（subOrder 的順序）；同一格裡維持詞庫順序（sort 是穩定的）。
  const subRank = new Map();
  for (const sec of ["subject", "clothing", "feature", "pose", "env", "quality"]) {
    for (const id of (data.subOrder && data.subOrder[sec]) || []) subRank.set(sec + ":" + id, subRank.size);
  }
  if (subRank.size) {
    // 每張先算好名次再排（以前在比較函式裡算：八千張要算二十幾萬次，每次開頁手機 4 倍降速約 50ms）。sort 是穩定的，順序不變。
    const rank = new Map(cards.map((c) => [c, CARD_SUITS.indexOf(c.suit) * 100000 + (subRank.get(c.item.section + ":" + c.group) ?? 99999)]));
    cards.sort((a, b) => rank.get(a) - rank.get(b));
  }
  // 書脊的名字：剪掉尾巴的括號說明，但剪完會跟別的字同名的保留全名（2026-10-27 那 80 個已經改成本身分得開的名字，現在沒有；以後新字撞了就保留全名）。
  const names = new Map();
  const bump = (n) => names.set(n, (names.get(n) || 0) + 1);
  for (const item of data.tags) if (item.zh) bump(item.zh);
  for (const item of data.tags) if (item.zh && spineName(item.zh) !== item.zh) bump(spineName(item.zh));
  for (const card of cards) {
    const short = spineName(card.zh);
    card.spine = short !== card.zh && names.get(short) > 1 ? card.zh : short;
  }
  // 連寫的中文要拿整本詞庫的中文名來拆（海邊夕陽），不能等搜尋當下才從篩過的 pool 學。
  indexSearchNames(cards);
  return { cards, byTag };
}

/**
 * 搜尋結果不是「每一段都有」的那種（分別找到、猜的）：牌格上面一行說清楚。grid 是牌格，沒有要說的就拿掉那一行。
 * also：lib-hint.js 的 searchAlso 給的「另有 N 張沒列出：原因［解開］」，搜得到、但還有被分級、時代…收起來的時候才有。
 * 句子本身在 card-search.js（連寫的中文用拆出來的段，不照空白切）。
 */
export function searchNote(grid, res, q, also = null) {
  if (!grid) return;
  let note = grid.previousElementSibling?.classList.contains("search-note") ? grid.previousElementSibling : null;
  const text = searchNoteText(res, q);
  // 這行出現、收起、換字都要有過渡（2026-11-21）：以前一格冒出來、一格不見，底下的牌跟著一格跳。
  // 收起：淡出（殘影），底下的牌滑上來。出現：長高淡入，牌被慢慢推下去。換字：新的字淡進來。
  if (!text && !also) {
    if (!note) return;
    const move = rowChange(note, grid);
    const ghost = ghostOut(note.parentElement, ":scope > .search-note");
    note.remove();
    ghost.done();
    move.done();
    return;
  }
  let move = null;
  if (!note) {
    note = el("p", { class: "search-note", role: "status" });
    move = rowChange(note, grid);
    grid.before(note);
  }
  // 英文版：換成英文再比（畫面上永遠是英文，直接比中文每次都不一樣）。
  const shown = t(text);
  const key = `${shown}|${also?.dataset.key || ""}`;
  if (note.dataset.key === key) return void move?.done();
  const changed = note.dataset.key !== undefined;
  note.dataset.key = key;
  note.replaceChildren(...(shown ? [el("span", {}, shown)] : []), ...(also ? [also] : []));
  if (changed) swapIn(note, key, { firstToo: true });
  move?.done();
}

/**
 * 角色頁的「性別：全部／女／男」一串籤（墨池字盒、卡冊共用）。pick(g, 按鈕)；g 是 ""、"female"、"male"。
 */
export function genderChips(current, pick) {
  const btn = (g, label) =>
    el("button", { class: "group-chip pressable", type: "button", dataset: { gender: g }, "aria-pressed": current === g ? "true" : "false", onclick: (e) => pick(g, e.currentTarget) }, label);
  return el("span", { class: "chip-run chip-gender", role: "group", "aria-label": "性別" }, el("span", { class: "chip-fam", "aria-hidden": "true" }, "性別"), btn("", "全部"), btn("female", "女"), btn("male", "男"));
}

/**
 * 一串細分類籤（groupChips 回傳的一個 fam 不是 null 的 run）。chips 是這串的籤按鈕。
 * fold：角色頁一部作品一顆籤，「動漫」「遊戲」兩串加起來七十幾顆，整排擠滿。
 * 家族名改成按鈕「動漫 41 ▸」，預設收著，點了才展開；沒動過的串，選中的作品在裡面就開著。
 * 開合只在這裡切（不重畫整排），焦點留在按鈕上；記在 famOpen，同一頁重畫也不會彈回去。
 * 開合有過場（foldMotion）；切完發一個 chipfold 事件（groupNow 要重新看選中的籤還在不在）。
 * famPick(fam)：家族名也能當篩選（卡冊：只看動漫／遊戲／其他）。按下去它回 true 表示這次換成篩這一類：
 *   收著就順便打開（要從裡面挑一部作品）、開著就維持；已經在篩這一類時再按，才是開合。
 *   famPicked：現在正在篩這一類（按鈕標成選中）。
 */
const famOpen = new Map();
export function chipRun(r, chips, { fold = false, picked = "", famPick = null, famPicked = false } = {}) {
  const name = () => [r.seal ? el("b", { class: "chip-seal", "aria-hidden": "true" }, r.seal) : null, r.fam];
  if (!fold && famPick) {
    // 不收合的串（卡冊角色以外的花色）：家族名本身是一顆篩選鈕，按了只看這一大類（2026-11-26 專案主）。
    const pick = el(
      "button",
      { class: "chip-fam chip-fold chip-fam-pick pressable", type: "button", dataset: { fam: r.fam }, "aria-pressed": famPicked ? "true" : "false", onclick: () => famPick(r.fam, pick) },
      ...name()
    );
    return el("span", { class: "chip-run", dataset: { pick: "" } }, pick, ...chips);
  }
  if (!fold) return el("span", { class: "chip-run" }, el("span", { class: "chip-fam", "aria-hidden": "true" }, ...name()), ...chips);
  const has = famPicked || r.items.some((i) => i.g === picked);
  let want = famOpen.has(r.fam) ? famOpen.get(r.fam) : has;
  const run = el("span", { class: "chip-run", dataset: { fold: want ? "open" : "shut", ...(has ? { picked: "true" } : {}) } });
  const btn = el(
    "button",
    {
      class: "chip-fam chip-fold pressable",
      type: "button",
      dataset: { fam: r.fam },
      "aria-expanded": want ? "true" : "false",
      ...(famPick ? { "aria-pressed": famPicked ? "true" : "false" } : {}),
      onclick: () => {
        const picking = !!famPick?.(r.fam, btn);
        if (picking && want) return;
        want = picking || !want;
        famOpen.set(r.fam, want);
        btn.setAttribute("aria-expanded", want ? "true" : "false");
        foldMotion(run, chips, want);
      },
    },
    ...name(),
    el("span", { class: "chip-fold-n" }, String(r.items.length)),
    el("span", { class: "chip-fold-mark", "aria-hidden": "true" }, "▸")
  );
  run.append(btn, ...chips);
  if (!want) warmChips(chips);
  return run;
}

/**
 * 收著的作品籤趁空檔先排一次字（畫面外、看不見），第一次展開就不用當場排。
 * 2026-11-25 量：沒預熱時點「動漫」同步卡 36ms（手機 CPU÷4 約 0.25 秒），預熱過只要 6ms（0.03 秒）。
 * 字型的排字結果是共用的快取：同樣的字預熱過一次，之後重畫出來的新按鈕也不用再排，所以照籤上的字記。
 * 一次只排幾顆（每顆手機上約 2ms），閒的時候做，不搶捲動和點擊。
 */
const warmed = new Set();
const warmQueue = [];
let warmBusy = false;
function warmChips(chips) {
  for (const c of chips) if (!warmed.has(c.textContent)) warmQueue.push(c);
  if (warmBusy || !warmQueue.length) return;
  warmBusy = true;
  const idle = window.requestIdleCallback || ((f) => setTimeout(() => {
    const end = performance.now() + 8;
    f({ timeRemaining: () => Math.max(0, end - performance.now()) });
  }, 60));
  const step = (deadline) => {
    let first = true;
    while (warmQueue.length && (deadline.timeRemaining() > 4 || (first && deadline.didTimeout))) {
      first = false;
      const batch = [];
      while (batch.length < 6 && warmQueue.length) {
        const c = warmQueue.shift();
        if (!c.isConnected || warmed.has(c.textContent) || c.closest('.chip-run[data-fold="open"]')) continue;
        warmed.add(c.textContent);
        batch.push(c);
      }
      if (!batch.length) continue;
      for (const c of batch) c.dataset.warm = "";
      batch[0].offsetWidth;
      for (const c of batch) delete c.dataset.warm;
    }
    if (warmQueue.length) idle(step, { timeout: 2000 });
    else warmBusy = false;
  };
  idle(step, { timeout: 2000 });
}

/**
 * 開合的過場。直接切 display 的話，幾十顆籤一下子冒出來或消失、底下的牌跟著跳，看起來像版面壞掉。
 * 整個是「抽屜」：籤列的外框長高／收矮，裡面的籤一排一排被外框的下緣揭開／蓋回去（外框裁切），
 * 底下的牌跟著外框走。所有東西用同一條曲線、同一段時間，看起來是一個動作。
 *   展開：先切成打開的版面，外框從舊高度長到新高度。
 *   收合：版面先維持打開，外框收到收起後的高度（籤從下往上被蓋回去），收完才真的切成收起。
 * 2026-11-25 專案主：電腦上展開「動漫」看起來是斷的。逐格量到三件事，這版都改掉了：
 *   - 後面那串（「遊戲」）用「先快後慢」斜飛到下一排，外框用「慢起慢停」長高：串先飛到外框還沒長到的地方被切掉，
 *     等外框長下來才又冒出來。→ 換了一排的串不再飛：舊位置留殘影淡掉，新位置等外框長到一半再淡進來；
 *     只是上下移的（例如按的這一串自己）用跟外框同一條曲線滑。
 *   - 九十幾顆籤各自依序淡入，跟斜飛的串交錯成兩股方向不同的動作。→ 不再一顆一顆淡入，只靠外框下緣揭開。
 *   - 按下去先量全部位置（38ms）、再空兩格才開始動。→ 只量會動的那幾串（三四個），起點就是畫面上現在的樣子。
 * 動到一半又按：從畫面上現在的高度、位置接著動（收到一半改展開，外框從現在的高度長回去）。
 */
/**
 * 抽屜長高、收矮時，下面整片牌格跟著往下、往上移；牌格不是獨立圖層的話，每一格都要把整片牌（帶圖）重畫一次。
 * 動畫那零點幾秒把籤列後面的兄弟（牌格、卡冊的提示）升成獨立圖層，移動就只是搬圖層、不重畫。
 * 2026-11-25 量（字盒，手機 CPU÷4）：展開一次的繪製 310～400ms → 約 65ms，收起 200～240ms → 約 45ms。
 * 平常不升：一直升著多吃顯示記憶體，而且 will-change: transform 會改變裡面 position: fixed 的參照。
 */
function liftBelow(box) {
  if (box._lifted) return;
  box._lifted = [];
  for (let n = box.nextElementSibling; n; n = n.nextElementSibling) {
    if (n.hidden || n.style.willChange) continue;
    n.style.willChange = "transform";
    box._lifted.push(n);
  }
}
function dropBelow(box) {
  for (const n of box._lifted || []) n.style.willChange = "";
  box._lifted = null;
}

const FOLD_MOVERS = ".chip-series > .chip-run[data-fold]:not([data-fold-self]), .chip-series > .group-chip";
function foldMotion(run, chips, open) {
  const box = run.closest(".group-chips") || run.parentElement;
  const setFold = (o, tell = true) => {
    if ((run.dataset.fold === "open") === o) return;
    run.dataset.fold = o ? "open" : "shut";
    if (tell) run.dispatchEvent(new Event("chipfold", { bubbles: true }));
  };
  const token = (box._foldToken = {});
  // 起點：畫面上現在的樣子（上一次動到一半也算）。量完才把上一次的動畫停掉。
  const h0 = box.getBoundingClientRect().height;
  for (const a of box._foldAnims || []) a.cancel();
  box._foldAnims = [];
  box.style.overflow = "";
  if (reducedMotion() || !box.isConnected) {
    dropBelow(box);
    return setFold(open);
  }
  // 抽屜：起步不衝（ease-out 第一格就跳四分之一的高度，看起來像頓一下才開），中段走、尾巴慢慢停。
  const ease = css(CURVE.travel);
  const dur = open ? DUR.long : DUR.medium;
  // keep：收起的第一段，後面馬上接第二段，下面的牌格先不放下來（放下再升要重畫一次整片）。
  const grow = (from, to, ms = dur, { keep = false } = {}) => {
    if (Math.abs(to - from) < 1) return null;
    box.style.overflow = "clip";
    liftBelow(box);
    const a = box.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: ms, easing: ease });
    box._foldAnims.push(a);
    a.finished.then(() => {
      if (box._foldToken !== token) return;
      box.style.overflow = "";
      if (!keep) dropBelow(box);
    }, () => {});
    return a;
  };
  // 按的那顆「遊戲 72 ▸」換了位置（展開時這串自己佔幾行、收起時回到「動漫」旁邊）：只有這顆滑過去，
  // 用同一條曲線；裡面的作品籤不跟著斜著跑，留在原位讓外框揭開／蓋回去。
  const head = run.querySelector(":scope > .chip-fold") || run;
  const slideHead = (from, ms = dur) => {
    const now = head.getBoundingClientRect();
    const dx = from.left - now.left;
    const dy = from.top - now.top;
    if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) box._foldAnims.push(head.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: ms, easing: ease }));
  };
  const headAt = head.getBoundingClientRect();
  // 其他會被擠動的串（「其他 9 ▸」）：舊位置留殘影淡掉（ghostOut），新位置晚一點淡進來；沒動的不管。
  run.dataset.foldSelf = "";
  const before = new Map([...box.querySelectorAll(FOLD_MOVERS)].map((n) => [n, n.getBoundingClientRect()]));
  const ghost = open ? ghostOut(box, FOLD_MOVERS, { key: (n) => n }) : null;
  delete run.dataset.foldSelf;
  const moved = () =>
    [...before]
      .filter(([n, a]) => {
        const b = n.getBoundingClientRect();
        return Math.abs(a.left - b.left) >= 1 || Math.abs(a.top - b.top) >= 1;
      })
      .map(([n]) => n);
  const fadeIn = (nodes, delay = 0) => {
    for (const n of nodes) box._foldAnims.push(n.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: DUR.short, delay, easing: ease, fill: "backwards" }));
  };
  if (open) {
    setFold(true);
    const h1 = box.getBoundingClientRect().height;
    run.dataset.foldSelf = "";
    ghost.done();
    delete run.dataset.foldSelf;
    // 高度沒變（動到一半又按回來、剛好一樣高）：沒有動畫會把升起的牌格放下來，這裡放。
    if (!grow(h0, h1)) dropBelow(box);
    slideHead(headAt);
    fadeIn(moved(), Math.round(dur * 0.45));
    return;
  }
  // 收合分兩段，按的那顆一直看得到：
  //   1. 版面維持打開，外框收到剛好露出「遊戲 72 ▾」那一排（作品籤從下往上被蓋回去），後面的串先淡掉。
  //   2. 切成收起，「遊戲」滑回「動漫」旁邊，外框收到最後的高度，後面的串在新位置淡進來。
  // 先量收起來會多高、誰會換位置（切過去、量、切回來，同一格裡看不到）。
  run.dataset.fold = "shut";
  const going = moved();
  run.dataset.fold = "open";
  const boxTop = box.getBoundingClientRect().top;
  const padBottom = parseFloat(getComputedStyle(box).paddingBottom) || 0;
  const hMid = Math.min(h0, headAt.bottom - boxTop + padBottom);
  const first = grow(h0, hMid, Math.round(dur * 0.75), { keep: true });
  for (const n of going) box._foldAnims.push(n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.micro, easing: css(CURVE.exit), fill: "forwards" }));
  const second = () => {
    if (box._foldToken !== token) return;
    const from = head.getBoundingClientRect();
    for (const a of box._foldAnims) a.cancel();
    box._foldAnims = [];
    box.style.overflow = "";
    setFold(false);
    const h1 = box.getBoundingClientRect().height;
    const ms = DUR.short;
    if (!grow(hMid, h1, ms)) dropBelow(box);
    slideHead(from, ms);
    for (const n of going) box._foldAnims.push(n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, delay: Math.round(ms * 0.4), easing: ease, fill: "backwards" }));
  };
  first ? first.finished.then(second, () => {}) : second();
}

/**
 * 角色頁的作品籤收成一串「系列：全部 動漫 41 ▸ 遊戲 17 ▸ …」。前面已經有「性別：全部 女 男」，
 * 不寫標頭會讀成兩個「全部」並排，看不出第二個在說作品。
 */
export function seriesRun(chips) {
  return el("span", { class: "chip-run chip-series", role: "group", "aria-label": "系列" }, el("span", { class: "chip-fam", "aria-hidden": "true" }, "系列"), ...chips);
}

/**
 * 篩了一格、往下捲到選中的籤看不見（或它那串收起來了）：籤列上面（不跟著捲的地方）露一顆「航海王」清除鈕，
 * 捲到多下面都知道在看哪一格，點一下回到全部（卡冊工具列的那一顆見 book.js）。
 * box 平常收著，看不見選中的籤才出現（styles.css 的 .group-now）。
 * 回傳 show(cur, clear)：cur 是 groupChips 的 item，沒篩就給 null。
 */
export function groupNow(box, chips) {
  let on = false;
  const check = () => {
    const sel = on && chips.querySelector('.group-chip[aria-pressed="true"]:not([data-gender])');
    let out = false;
    if (sel) {
      // 捲動層（.lib-scroll／.case-scroll）的上緣；窄螢幕那一層不捲（display: contents，量起來是 0），就看視窗上緣。
      const edge = chips.parentElement.getBoundingClientRect();
      const r = sel.getBoundingClientRect();
      out = !r.height || r.bottom <= (edge.height ? edge.top : 0) + 1;
    }
    box.dataset.out = on && (out || !sel) ? "true" : "false";
  };
  let queued = false;
  document.addEventListener("scroll", () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      check();
    });
  }, { capture: true, passive: true });
  chips.addEventListener("chipfold", check);
  return (cur, clear) => {
    on = !!cur;
    box.hidden = !cur;
    box.replaceChildren(...(cur ? [el("button", { class: "group-chip pressable", type: "button", "aria-pressed": "true", "aria-label": `${cur.zh}：清掉篩選`, onclick: clear }, cur.short, el("span", { class: "group-now-x", html: ICONS.close }))] : []));
    check();
  };
}

/**
 * 一整格同樣寬的牌（卡冊、字盒、疊印台字盒）：量一次牌寬，寫在格子上（--card-cq＝牌寬的 1%），
 * 格子裡的牌就不必各自當 container query 的容器（styles.css 的 [data-sized]）。
 * 每張牌都是容器的話，格子裡任何一張有變動（圖到了、動畫收尾），整片 grid 重排時每張牌都要把
 * 樣式重算一遍：卡冊換花色卡將近一秒。量到之前不標 data-sized，牌照舊自己量，不會一開始字級是錯的。
 * ResizeObserver 在排版之後、畫之前回報，量到的寬度當格就用上。
 */
export function sizeCards(grid) {
  if (!grid || typeof ResizeObserver !== "function") return;
  // 先用上次量到的寬度：第一次排版就不必走「每張牌各自當容器」那條慢路（卡冊開頁那一下要 200ms）。
  // 這次量到的不一樣，ResizeObserver 一樣在畫出來之前改掉。
  const key = `mochi.cardcq.${grid.id}`;
  let last = 0;
  try {
    const was = Number(localStorage.getItem(key));
    if (was > 0) {
      grid.style.setProperty("--card-cq", `${was}px`);
      grid.dataset.sized = "";
    }
  } catch {
    /* 讀不到就照舊：量到之前牌自己量 */
  }
  new ResizeObserver(() => {
    // 排版上的寬（不受發牌動畫的縮放影響，也不像 offsetWidth 四捨五入）。
    const c = grid.querySelector(".card");
    const w = c ? parseFloat(getComputedStyle(c).width) || 0 : 0;
    if (!w || w === last) return;
    last = w;
    // 卡冊換牌面大小時已經先算好寫上（book.js 的 sizeCells）：差不到 0.05px 就不再寫，省一次整片重算。
    if (grid.dataset.sized === "" && Math.abs((parseFloat(grid.style.getPropertyValue("--card-cq")) || 0) * 100 - w) < 0.05) return;
    grid.style.setProperty("--card-cq", `${w / 100}px`);
    grid.dataset.sized = "";
    try {
      localStorage.setItem(key, String(w / 100));
    } catch {
      /* 存不了就下次再量 */
    }
  }).observe(grid);
}

/**
 * 字盒的分類籤（細分類，見 scripts/subgroups.py）。
 * 同一家族（「地點・住家」的「地點」）連在一起的收成一串：家族名寫一次，籤上只寫後半，
 * 一個花色三十幾格也只佔幾行。章只在整格的牌都是同一個章時才標（細分類可能跨小分類收字）。
 * 回傳 [{ fam, seal, items: [{ g, zh, short, seal }] }]；fam 是 null 的那串就是單獨的籤。
 */
export function groupChips(cards) {
  // 章取這一格多數牌的章（過半才算）：「天空」收了一張滿月（小分類是場景雜項、沒有章），
  // 其他都是「天」章，籤上就標「天」。
  const subs = new Map();
  for (const c of cards) {
    let s = subs.get(c.group);
    if (!s) subs.set(c.group, (s = { g: c.group, zh: c.groupZh || c.group, n: 0, seals: new Map() }));
    s.n += 1;
    if (c.seal) s.seals.set(c.seal, (s.seals.get(c.seal) || 0) + 1);
  }
  for (const s of subs.values()) {
    const [top, n] = [...s.seals].sort((a, b) => b[1] - a[1])[0] || [null, 0];
    s.seal = n * 2 > s.n ? top : null;
  }
  const runs = [];
  for (const s of subs.values()) {
    const cut = s.zh.indexOf("・");
    const fam = cut > 0 ? s.zh.slice(0, cut) : null;
    const item = { g: s.g, zh: s.zh, short: fam ? s.zh.slice(cut + 1) : s.zh, seal: s.seal };
    const last = runs[runs.length - 1];
    if (fam && last && last.fam === fam) last.items.push(item);
    else runs.push({ fam, items: [item] });
  }
  for (const r of runs) {
    if (r.fam && r.items.length === 1) {
      r.items[0].short = r.items[0].zh;
      r.fam = null;
    }
    const seals = new Map();
    for (const i of r.items) if (i.seal) seals.set(i.seal, (seals.get(i.seal) || 0) + 1);
    const [top, n] = [...seals].sort((a, b) => b[1] - a[1])[0] || [null, 0];
    r.seal = r.fam && n * 2 > r.items.length ? top : null;
  }
  return runs;
}

export function createAssets(manifest) {
  const have = new Set(Object.keys(manifest || {}));
  return {
    /** 原圖：放大牌、校樣、詳情用。 */
    art(tag) {
      return have.has(tag) ? artUrl({ ...manifest[tag], file: artFile(tag) }) : null;
    },
    /** 格子用：有縮圖就給 srcset，讓瀏覽器照畫出來的大小挑。 */
    sources(tag) {
      return have.has(tag) ? artSources({ ...manifest[tag], file: artFile(tag) }) : null;
    },
    /** 牌面用的細縮圖（card-images.js 照牌實際大小 × DPR 挑）；沒有或過期回 null。 */
    mini(tag) {
      return have.has(tag) ? miniSet({ ...manifest[tag], file: artFile(tag) }) : null;
    },
    count() {
      return have.size;
    },
  };
}

// 中文名尾巴的括號說明（白色髮圈(scrunchie)、新式學校泳衣(新スク)、人族（FF14））：多半只是為了跟同名的字分開，
// 直排書脊一個字一格，擠掉前面的中文。書脊只畫前面的；詳情、搜尋照舊用全名（撞名的保留全名，見 buildLibrary）。
// 英文版不剪：畫面是拿全名去查英文的，剪掉會查到同名的另一個字。
const SPINE_TAIL = /\s*[（(][^（()）]+[)）]$/u;
export function spineName(zh) {
  const name = String(zh || "");
  if (english) return name;
  const short = name.replace(SPINE_TAIL, "");
  return /\p{Script=Han}/u.test(short) ? short : name;
}

/** 字名到幾個字就排成兩行直書（card.css 的 .card-name[data-wrap]）：一行塞九個字以上，字小到讀不出來。 */
const WRAP_LEN = 9;
/** 兩行從正中間切（右行多一個字），不靠自動換行：自動換行會切成「十個字＋一個字」。 */
function splitSpine(spine) {
  const chars = [...spine];
  const half = Math.ceil(chars.length / 2);
  return [chars.slice(0, half).join(""), el("br"), chars.slice(half).join("")];
}

/**
 * 書脊上的字名，和決定字級的那幾個值（card.css 照書脊的 data-marks、字名的 --len、data-wrap 算字級）。
 *   marks：書脊上有幾個章（r 分級、s 小分類）；size：--len；wrap：九個字以上排兩行。
 * 卡冊閒下來時照這幾個值分組，先把每種字級用到的字排一次（book.js 的 warmGlyphs）。
 */
export function spineFace(card) {
  const spine = card.spine ?? spineName(card.zh);
  const len = [...spine].length;
  const wrap = !english && len >= WRAP_LEN;
  const marks = (card.rating !== "general" ? "r" : "") + (card.seal ? "s" : "");
  return { spine, len, wrap, marks, size: wrap ? Math.ceil(len / 2) : len };
}

/** 一張牌。左邊是直排書脊（花色、字名、分級），疊起來也讀得到。 */
export function cardNode(card, assets, { tagName = "button", flag, src } = {}) {
  const { spine, len, wrap, marks, size } = spineFace(card);
  const art = assets.art(card.tag);
  const suit = CARD_SUIT_INFO[card.suit];
  // 人數的小組叫「人數・女」：開頭跟花色同名，螢幕報讀會念成「人數、人數、女」。去掉重複的那段。
  const group = card.seal ? String(card.groupZh || "").replace(new RegExp(`^${suit.zh}・`), "") : "";
  const node = el(
    tagName,
    {
      class: "card",
      type: tagName === "button" ? "button" : undefined,
      dataset: { suit: card.suit, tag: card.tag },
      // 英文版只念 tag：中文名本身不帶漢字的（OL、NTR、3P）翻譯接不到，會念成「OL（office lady）」。
      "aria-label": `${english ? card.tag : `${card.zh}（${card.tag}）`}・${suit.zh}${group ? "・" + group : ""}${card.rating !== "general" ? "・" + RATING_ZH[card.rating] : ""}`,
      role: tagName === "button" ? undefined : "img",
    },
    el(
      "span",
      // 書脊上除了字名還有幾個章（分級、小分類），字名能用的高度跟著變：card.css 照這個算字級。
      { class: "card-spine", "aria-hidden": "true", dataset: { marks } },
      el("span", { class: "card-suit" }, suit.glyph),
      el("span", { class: "card-name", dataset: wrap ? { len: "8", wrap: "" } : { len: String(Math.min(len, 8)) }, style: `--len:${size}` }, wrap ? splitSpine(spine) : spine),
      card.rating !== "general" ? el("span", { class: "card-rate", dataset: { r: card.rating } }, card.rating === "explicit" ? "色" : "敏") : null,
      card.seal ? el("span", { class: "card-seal", title: card.groupZh }, card.seal) : null
    ),
    el(
      "span",
      { class: "card-art", "aria-hidden": "true" },
      art ? artImg(assets.sources ? assets.sources(card.tag) : { src: art }, assets.mini?.(card.tag)) : el("span", { class: "card-glyph" }, english ? card.tag.slice(0, 2).toUpperCase() : [...card.zh][0]),
      flag ? el("span", { class: "card-flag", dataset: { kind: flag.kind } }, flag.text) : null,
      src ? el("span", { class: "card-flag", dataset: { kind: "src" } }, src) : null
    )
  );
  return node;
}

function artImg(sources, mini) {
  const i = bindArt(el("img", { alt: "", decoding: "async", draggable: "false" }), mini, sources);
  // 挑的細縮圖不見了就退回原圖；原圖也沒有才拿掉，露出底下的字。
  i.addEventListener("error", () => artFallback(i) || i.remove());
  // 圖晚到的（新換上來的影子、捲進來的字盒、連線慢的時候）：像印上去一樣顯影——從稍大、透明沉到定位，
  // 不要啪一下蓋上去。等的時候牌面有一道掃光（card.css 的 .card-art:has(> img:not([data-ready]))）。
  // 本來就在快取裡的（60ms 內就到）直接出現 —— 不能一律先藏起來等 load，那會讓每次重畫都閃一格空白。
  const born = performance.now();
  // 藏起來了沒：art-hold 等完 --dur-short 真的開始的那一格，瀏覽器會發 animationstart。
  // 以前圖到了才用 getAnimations() 去問，每問一次整頁樣式就重算一次：教學頁一口氣三百多張，光這裡卡 1.6 秒。
  let held = false;
  i.addEventListener("animationstart", (e) => {
    if (e.animationName === "art-hold") held = true;
  });
  i.addEventListener(
    "load",
    () => {
      // 只顯影真的被藏起來的圖（card.css 的 art-hold：晚到超過 --dur-short 才藏）。
      // 以前晚到 60ms 就顯影：60～220ms 到的那些還沒藏，瀏覽器已經把整張圖畫出一格，
      // 這裡又從透明重演一次，牌面先閃一下才淡入（2026-12-03 實測卡冊每次開頁都有）。
      // 要在標 data-ready 之前看（標了 art-hold 就拿掉了）。
      const develop = !i._quiet && i.isConnected && performance.now() - born > 60 && !reducedMotion() && held;
      // quietArt 已經標過的不再寫一次：同樣的值也會讓整格重算樣式（.card-art:has(> img:not([data-ready]))）。
      if (!i.dataset.ready) i.dataset.ready = "1";
      // 還沒接上畫面就到了的（卡冊閒下來先抓的圖）：接上時已經是好的，不必顯影。
      if (develop)
        i.animate(
          [
            { opacity: 0, transform: "scale(1.08)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: DUR.long, easing: css(CURVE.out) }
        );
    },
    { once: true }
  );
  return i;
}

/**
 * 先接在畫面外的牌（卡冊往下多接的那一屏半）：圖到的時候沒人看得到，不掃光等它、到了也不顯影。
 * 捲到眼前時圖早就到了，看起來一樣；可是一次捲進幾十張，每張各跑一段掃光、一段顯影＝每張一個合成層，
 * 手機上第一次往下快速捲，掉的格有四成是這些看不到的動畫（4 倍降速：41 → 25 格）。
 */
export function quietArt(node) {
  for (const img of node.querySelectorAll(".card-art > img")) {
    img._quiet = true;
    if (!img.dataset.ready) img.dataset.ready = "1";
  }
  return node;
}

/**
 * 會整塊重畫、又一直在畫面上的牌（卡池、合成池）：圖立刻載、同步解碼。
 * 預設的 lazy＋async 是給上千張的字盒用的；這些牌每放一張、換一張試印就重畫一次，
 * lazy 的新 <img> 要等版面排好才開始載，重畫後第一格畫面圖是空的 —— 整排牌閃一下。
 */
export function eagerArt(node) {
  for (const img of node.querySelectorAll("img")) {
    img.loading = "eager";
    img.decoding = "sync";
  }
  return node;
}

/**
 * 找牌框裡打了字：grid 裡第一張牌標成「按 Enter 就是它」—— 浮起一點、描一圈、右下角一顆 Enter 鍵。
 * on=false 把標記拿掉。兩個房間的字盒共用。
 */
export function setEnterTarget(grid, on) {
  if (!grid) return;
  for (const n of grid.querySelectorAll(".card.is-enter-target")) {
    n.classList.remove("is-enter-target");
    n.querySelector(".enter-chip")?.remove();
  }
  if (!on) return;
  const first = grid.querySelector(".card[data-tag]");
  if (!first) return;
  first.classList.add("is-enter-target");
  const chip = document.createElement("span");
  chip.className = "enter-chip";
  chip.setAttribute("aria-hidden", "true");
  chip.textContent = "Enter";
  first.append(chip);
}

export function setCardFlag(node, flag) {
  const old = node.querySelector(".card-flag:not([data-kind='src'])");
  // 沒變就不動：字盒每動一次整排重新上標，不這樣的話每個章都會重蓋一次。
  if (old && flag && old.dataset.kind === flag.kind && old.textContent === t(flag.text)) return;
  old?.remove();
  if (!flag) return;
  const stampNow = !!node.isConnected;
  const f = el("span", { class: "card-flag", dataset: { kind: flag.kind } }, flag.text);
  node.querySelector(".card-art").append(f);
  // 新蓋上去的章（放進池子、丟進廢字簍）：像橡皮章一樣從上面壓下來。第一次畫出來的不蓋。
  if (stampNow && !reducedMotion()) {
    f.classList.add("is-stamping");
    setTimeout(() => f.classList.remove("is-stamping"), 420);
  }
}

/** 卡牌的說明（提示框、詳情共用）。 */
export function cardFacts(card, lex, data) {
  // 自製牌（custom-cards.js）：沒有花色細分類、時代、同一格這些 —— 說裡面是哪幾張牌、詞庫外的字、分級。
  if (card.custom) {
    const c = card.custom;
    const names = c.members.map((m) => (lex.byTag.get(m.tag)?.zh || m.tag) + (m.w !== 1 ? ` ×${m.w}` : ""));
    return [
      ["裡面", names.length ? `${names.length} 張：${names.join("、")}` : "—"],
      ...(c.extra.length ? [["詞庫外", c.extra.map((x) => x.text).join(", ")]] : []),
      ["分級", RATING_ZH[card.rating]],
    ];
  }
  const facts = [];
  // 細分類名常以花色開頭（人數・女）：不要疊成「人數・人數・女」。
  const suitZh = CARD_SUIT_INFO[card.suit].zh;
  facts.push(["花色", card.groupZh.startsWith(suitZh + "・") ? card.groupZh : `${suitZh}・${card.groupZh}`]);
  facts.push(["分級", RATING_ZH[card.rating]]);
  facts.push(["時代", card.eras.map((e) => ERA_ZH[e] || e).join("、")]);
  if (card.gate === "female") facts.push(["人物", "只在有女性時"]);
  if (card.gate === "male") facts.push(["人物", "只在有男性時"]);
  const item = card.item;
  if (item.mutex) {
    // mutex 是內部代號（hair_length、female_count…），大半沒有中文名；
    // 舉兩個同格的字當例子，比露出代號好懂。
    const sibs = (lex.siblings && lex.siblings.get(card.tag)) || [];
    const eg = sibs.slice(0, 2).map((t) => lex.byTag.get(t)?.zh || t).join("、");
    facts.push(["同一格", sibs.length ? `一張圖只留一個：跟${eg}${sibs.length > 2 ? ` 等 ${sibs.length} 個` : ""}互斥` : "一張圖只留一個"]);
  }
  // implies 跟 bind 可能列同一張（漢服兩邊都有中式服裝）：去掉重複，不然寫成「中式服裝、中式服裝」。
  const rel = [...new Set([...(item.implies || []), ...(item.bind || [])])];
  if (rel.length) facts.push(["附帶", rel.map((t) => lex.byTag.get(t)?.zh || t).join("、")]);
  void data;
  return facts;
}
