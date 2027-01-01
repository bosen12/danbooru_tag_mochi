// 詞庫換過名的字：存著的舊名先換成新名（一定要第一個 import，見 tag-renames.js）。
import "./tag-renames.js";
import { wireCardSearch, clearSearchButton, markMatch } from "./card-search-ui.js";
import { guardPrerender, prerenderNeighbors, whenActive } from "./prerender.js";
import { dateLocale, english, t } from "./i18n.js";
import { danbooruLinks } from "./danbooru-link.js";
import { cloneCard } from "./card-images.js";
/**
 * 卡冊：每張牌進過幾張圖。
 *
 * 次數由墨池、疊印台記（usage.js）：墨池每抽出一張、疊印台每付印一張，用到的牌各加一。
 * 這一頁只讀、排、看：
 *   - 多到少／少到多、新到舊／舊到新，花色、細分類、找字、只看用過的、含禁用。
 *   - 換排序、換花色時，還在畫面上的牌從舊位置滑到新位置（FLIP），新來的錯開浮上來。
 *   - 點一張牌：牌飛進詳情，大數字從 0 數上來，看你親手放幾次、引擎補幾次、最近一次。
 *     「帶去墨池」把它放進墨池的合成池（store.js 的交接便條）再換版過去。
 *   - 別的分頁抽完牌：這裡的數字跟著跳一下（storage 事件），排序不自己亂動，給一顆「重新排序」。
 */
import { HARD_BANNED } from "./card-art.js";
import { reviewTransfer } from "./transfer.js";
import { applyPin, indexLexicon, sanitizeSettings, stepSkeletonKeepHeat } from "./engine.js";
import { FIRST_RUN_SETTINGS } from "./first-run.js";
import { ratingBlocked, RATING_LABEL } from "./rules/rating.js";
import { mountRatingFree } from "./rating-free.js";
import { buildLibrary, sizeCards, groupChips, genderChips, chipRun, seriesRun, createAssets, cardNode, quietArt, spineFace, cardFacts, setCardFlag, cardMatches, searchCards, searchNote, matchRank, CARD_SUIT_INFO, CARD_SUITS } from "./cards.js";
import { el, openSheet, swapSheet, toast, undoToast, syncChoices, bootFailed, friendlyError, isNetError } from "./ui.js";
import { copyText } from "./copy-text.js";
import { zoomFromThumb } from "./zoom.js";
import { mountKeysHelp } from "./keys-help.js";
import { mountTour } from "./tour.js";
import { mountScreensaver } from "./screensaver.js";
import { mountGenStatus } from "./gen-status.js";
import { createHand, HAND_ICON } from "./hand.js";
import { handStore } from "./hand-store.js";
import { handTools } from "./hand-tools.js";
import { measure, evaluate, announce, openWall } from "./achievements.js";
import { initMotion, settleMotion, settleGrid, cue, flipBy, filterCard, resizeCardGrid, seat, refuse, flight, reducedMotion, swapIn, rowChange, heightChange, ghostOut, holdWidth, CURVE, DUR, css, cropFlipStart, cropFlipEnd, dropAnimated, detailFlight } from "./motion.js";
import { mountRelated, refreshRelated, relatedTrail, trailTo, tagMapButton } from "./related.js";
import { waitImage, unwaitImage, retrySrc } from "./img-wait.js";
import { holdArt, resumeArt } from "./card-images.js";
import { viewSrc } from "./gen.js";
import { pingLoop } from "./ping.js";
import { getSfx } from "./sfx.js";
import { attachPeek, hidePeek } from "./card-peek.js";
import { attachTilt } from "./card-tilt.js";
import { loadCustom, customFailed, addCustomToLib, withCustomArt, onCustomChange, setCharacterBan, customOf, deleteCustom, saveCustom, shareCode, readShareCode, startFromPrompt, takeCustomStart, fillText, RATING_NAME } from "./custom-cards.js";
import { openCustomEditor } from "./custom-editor.js";
import { createDrag } from "./drag.js";
import { favChars, paintFavChar, favZone, dropToFav, flyToFav, heartIcon, paintHeart, favOnlyChip, paintFavOnlyChip, favOnlyCount, favOnlyEmpty } from "./fav-chars.js";
import * as S from "./store.js";
import { USAGE_KEY, loadUsage, seedUsage, fetchUsage, tagsOfPositive } from "./usage.js";
import { weightsOfPositive } from "./weights.js";
import { mountBookGroups, knowsShelf } from "./book-groups.js";
import { loadGroups } from "./card-groups.js";

// 背後預先開好的這一頁（prerender.js）：點進去之前這個房間讀的存檔被別頁改過，就重新整理。
guardPrerender("book");

const sfx = getSfx();
const HARD_BAN = new Set(HARD_BANNED);
const $ = (id) => document.getElementById(id);
const UI_KEY = "mochi.book.v1";
// 只畫看得到的那幾排（2026-10-24）：以前一批批往下補、從不拿掉，捲到底一千多格、兩萬多個節點，
// 手機（CPU 降速 4 倍）捲 2 秒卡 23 次。現在格子固定高度，照捲動位置算該畫第幾排到第幾排，
// 上下各一塊空白撐住高度；捲出去的格子拿掉（節點留著，捲回來直接接上）。
// 畫面上方多留半屏、下方多留一屏半：往下捲時下一排已經在了，圖也先開始抓。
const BEHIND = 0.5;
const AHEAD = 1.5;
// 一格畫面最多花幾毫秒做新的牌：做不完的先放空位撐住版面，下一格接著換（以前一次 24 張，手機 50～70ms）。
const BUDGET_MS = 6;
// 做好的格子最多留幾個：捲很遠之後最久沒看到的放掉，記憶體不會一直長。
const CACHE_MAX = 900;
// 牌圖什麼時候抓（2026-11-21 慢網路，pumpArt）：以前格子一接上就抓、甩過去也不撤，連甩一大段就排出幾百張
// （電腦慢網路實測 773 個請求），停下來那一屏的圖排在最後面，等 5 秒以上。現在：
//   看得到的那幾排隨時可以抓；看不到的（上下多接的那幾排）同時最多 ART_MAX 張；閒下來往下預抓只在抓的不多時（ART_SOFT）。
//   格子捲出去時圖還沒到：撤掉（card-images.js 的 holdArt），捲回來再放回去。
//   最近常撤（網路跟不上這個捲法，artMiss 超過 ART_MISS）又捲得比 FLING_SPEED 快：先都不抓，慢下來、停下來再抓。
//   不用「一張圖等多久」判斷網路慢：慢網路不排隊時一張也只要 60ms，家用 Wi-Fi 開頁一次抓上百張反而排到 400ms，分不出來。
// 網路快的時候圖在格子捲出去之前就到了，從來不撤，跟以前一樣接上就抓。
const ART_MAX = 24;
const ART_SOFT = 8;
const ART_MISS = 0.3;
const FLING_SPEED = 2;
// 電腦（滑鼠）：「＋」、愛心等滑鼠移過去才做（每格少四五個節點）；觸控一直看得到，照舊一開始就做。
const HOVER = matchMedia("(hover: hover) and (pointer: fine)");
const ORDER_ZH = { desc: "多到少", asc: "少到多", good: "出好圖", bad: "常撤下", new: "新到舊", old: "舊到新" };
const ORDER_MARK = { desc: "↓", asc: "↑", good: "★", bad: "✕", new: "↓", old: "↑" };
// 禁用角色的原因（跟詞庫表同一套說法）。
const BAN_REASON = {
  minor: "未滿 18 歲",
  student: "學生",
  childlike: "外觀像兒童",
  real_person: "真人／VTuber",
  non_human: "非人形",
  unsure: "年齡查不到或沒把握",
};
const banReason = (card) => BAN_REASON[card.reason] || "禁用";
// 牌的戰績（出好圖／常撤下）：印好的圖裡，用了這張牌的有幾成被收藏、幾成被單張撤下。
// 從出圖日誌算（server.py 的 /api/genlog/stats），所以只算有日誌之後印的。
// 少於 WAR_MIN 張的不排（印 1 張收 1 張就 100%，沒意義）；排的時候用信賴下界，
// 印得多又穩定的排在「偶爾一次」前面。
const WAR_MIN = 3;
let war = null;
const warOf = (tag) => (war && war.cards[tag]) || [0, 0, 0];
const isWar = () => ui.order === "good" || ui.order === "bad";
const isDate = () => ui.order === "new" || ui.order === "old";
function lowerBound(k, n, z = 1.28) {
  if (!n) return 0;
  const p = k / n;
  return (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
}
const warScore = (tag) => {
  const [n, fav, drop] = warOf(tag);
  return lowerBound(ui.order === "good" ? fav : drop, n);
};
const pct = (k, n) => (n ? Math.round((k / n) * 100) : 0);

let warRetry = 0;
async function fetchWar() {
  try {
    const r = await fetch("/api/genlog/stats", { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    war = { cards: j.cards || {}, total: j.total || 0, fav: j.fav || 0, discard: j.discard || 0, since: j.since || 0 };
    warRetry = 0;
  } catch {
    war = war || { cards: {}, total: 0, since: 0, failed: true };
    // 一時讀不到（伺服器剛開、正忙）：過幾秒再問，讀到了把畫面上的戰績補上。
    // 以前開頁那一次失敗，整頁就一直寫「讀不到出圖日誌」，要重新整理才有（2026-11-21）。
    if (war.failed && warRetry < 5) setTimeout(() => fetchWar().then((w) => !w.failed && warArrived()), 2000 * 2 ** warRetry++);
  }
  return war;
}

/** 戰績晚到：照戰績排的整格重排，摘要和開著的詳情裡那一行補上。 */
function warArrived() {
  if (!lib) return;
  if (isWar()) render({ animate: false });
  renderSummary();
  for (const dd of document.querySelectorAll("dd.book-war[data-war-of]")) {
    const text = warText(dd.dataset.warOf);
    if (dd.textContent !== t(text)) {
      dd.textContent = text;
      swapIn(dd, `war:${text}`, { firstToo: true });
    }
  }
}

let data = null;
let lex = null;
// 詞庫索引（cardFacts 用）：開頁不建，第一次打開詳情、浮空放大卡才建。
const lexNow = () => (lex ||= indexLexicon(data));
let lib = null;
let assets = null;
let usage = null;
let rating = "general";
// 分級「不限制」（rating-free.js，跟墨池同一份設定）：開著所有牌都看得到，當色情處理。
let free = false;
const seeRating = () => (free ? "explicit" : rating);
let ratingFreePaint = null;
let list = [];
// 搜尋框按 Enter：打開這次排第一的那張（wireSearch 接上；小工具列也用）。
let openTopMatch = () => {};
// 牌的節點留著重用：換排序時同一張牌是同一個節點，才滑得過去，圖也不必重載。
const cells = new Map();
// 卡面用自訂提示詞的牌（/api/card-art/custom）：格子上標「自訂」。
let customArt = new Set();
let shelf = null;
const ui = S.typedLike({ suit: "all", group: "", query: "", order: "desc", usedOnly: false, showBanned: false, charGender: "", favOnly: false }, readUi());
// 搜尋字跟著這個分頁走（store.js 的 saveTab／loadTab，跟合成池同一套）：去墨池放一張牌再回來，剛才找的字還在，
// 「回到剛才看的地方」（spotSig 裡有搜尋字）也對得上。重新整理照舊是空的；離開太久（半小時）不帶回來。
const QUERY_TAB = "mochi.book.query.v1";
{
  const back = S.loadTab(QUERY_TAB);
  if (back && typeof back.q === "string" && Date.now() - (Number(back.at) || 0) < 30 * 60 * 1000) ui.query = back.q;
}
addEventListener("pagehide", () => S.saveTab(QUERY_TAB, { q: ui.query, at: Date.now() }));
// 存檔裡的花色不是現在有的（改版、壞掉）：回到「全部」，不然卡冊整片是空的。
// 「自製」不在共用的 CARD_SUITS 裡（只有 web6 有）：卡冊自己多一格。
const BOOK_SUITS = [...CARD_SUITS, "custom"];
if (ui.suit !== "all" && !BOOK_SUITS.includes(ui.suit)) ui.suit = "all";

function readUi() {
  try {
    const u = JSON.parse(localStorage.getItem(UI_KEY) || "{}");
    return u && typeof u === "object" ? u : {};
  } catch {
    return {};
  }
}
function saveUi() {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify({ suit: ui.suit, group: ui.group, order: ui.order, usedOnly: ui.usedOnly, showBanned: ui.showBanned, charGender: ui.charGender, favOnly: ui.favOnly }));
  } catch {
    /* 存不了就算了 */
  }
}

/** 加入日（web/tag_dates.json）貼到牌上，並把禁用角色補進卡冊。不進詞庫的抽牌清單。 */
function attachDates(lib, dates) {
  const added = (dates && dates.added) || {};
  // 加入時間記到分鐘（scripts/tag_dates.py）：addedAt 拿來排（同一天的照先後），added 只留日期給畫面用。
  // 舊版的 tag_dates.json 只有日期，一樣能用。
  for (const card of lib.cards) {
    card.addedAt = added[card.tag] || "";
    card.added = card.addedAt.slice(0, 10);
  }
  for (const row of (dates && dates.banned) || []) {
    const tag = row && row.tag;
    if (!tag || lib.byTag.has(tag) || HARD_BAN.has(tag)) continue;
    const gate = row.gate === "female" || row.gate === "male" ? row.gate : "any";
    const card = {
      tag,
      zh: row.zh || tag,
      suit: "chara",
      group: row.group || "character",
      groupZh: row.groupZh || "角色",
      seal: null,
      rating: "general",
      gate,
      eras: ["any"],
      addedAt: row.added || added[tag] || "",
      added: (row.added || added[tag] || "").slice(0, 10),
      banned: true,
      reason: row.reason || "",
      item: {
        tag,
        zh: row.zh || tag,
        section: "subject",
        group: "character",
        sub: row.group || "character",
        series: row.series || "",
        gate,
        era: ["any"],
        heat: ["tease"],
        implies: [],
        bind: [],
        mutex: null,
      },
    };
    lib.cards.push(card);
    lib.byTag.set(tag, card);
  }
}

const countOf = (tag) => usage.counts[tag] || 0;
// 這台第一次開、伺服器的使用次數還沒回來：這時的 0 是「還不知道」，不能寫成「沒用過」「還沒有使用紀錄」。
let usagePending = false;
const USE_WAIT = "讀取使用次數…";
const lastOf = (tag) => usage.last[tag] || 0;
// 數字格式器建一次重用：toLocaleString 每次都建一個，開頁時手機（降速 4 倍）光這個 32ms。
const numFmt = new Intl.NumberFormat(dateLocale);
const fmt = (n) => numFmt.format(n);

/* ================= 開機 ================= */

async function boot() {
  initMotion();
  // 快捷鍵說明（電腦）：頂欄的「?」、按 ? 打開（keys-help.js）。
  mountKeysHelp("book");
  // 新手導覽（頂欄「教學」右邊的「導覽」；第一次來會問要不要走一遍）：tour.js。
  mountTour("book");
  mountScreensaver();
  // 墨池、疊印台正在印的：頂欄看得到，點了回去（gen-status.js）。
  mountGenStatus("book");
  // 加入日（852KB）跟詞庫一起開始抓，但不等它：先畫第一屏，到了再補上日期。
  // 現在就要用到的（照日期排、含禁用）才等它，不然要整格重畫一次。
  const datesP = fetch(document.querySelector('link[rel="preload"][href^="tag_dates.json"]')?.href || "tag_dates.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  let datesLate = false;
  // 自製牌（custom-cards.js）跟詞庫一起抓。
  const customP = loadCustom();
  // 群組也一起抓：以前牌都畫好了才去要，書架晚一步插進來，第一次開卡冊整片牌往下掉 270px。
  const groupsP = loadGroups();
  try {
    const [lexicon, manifest] = await Promise.all([
      fetch(document.querySelector('link[rel="preload"][href^="lexicon.json"]')?.href || "lexicon.json").then((r) => r.json()),
      fetch(document.querySelector('link[rel="preload"][href^="cards/manifest.json"]')?.href || "cards/manifest.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    ]);
    data = lexicon;
    lib = buildLibrary(data, { ratingBlocked });
    setCharacterBan(data.characterBan);
    addCustomToLib(lib, await customP);
    if (isDate() || ui.showBanned) attachDates(lib, await datesP);
    else datesLate = true;
    assets = withCustomArt(createAssets(manifest));
  } catch (err) {
    // 連線問題（手機網路斷一下、伺服器沒開）：說「連不到主機」、給重試；不是叫人用 start.bat 開。
    if (isNetError(err)) return bootFailed(err);
    $("book").replaceChildren(el("p", { class: "book-empty" }, "讀不到詞庫。請用 start.bat 開，而不是直接點 HTML。", el("br"), String(err)));
    return;
  }
  rating = (S.loadSettings() || {}).rating || "general";
  free = (S.loadSettings() || {}).ratingFree === true;
  // 第一次打開：從成品牆、晾紙繩補算（只做一次）。
  usage = seedUsage((t) => lib.byTag.has(t));
  if (!ORDER_ZH[ui.order]) ui.order = "desc";
  // 戰績排序：先等一下日誌的統計（畫兩次會整片跳）；伺服器慢就先畫、回來再排。
  const warReady = fetchWar();
  if (isWar()) await Promise.race([warReady, new Promise((r) => setTimeout(r, 900))]);
  // 這個瀏覽器還沒跟伺服器對過（新手機、清過資料）：本機的排序跟正本差很多，
  // 先畫本機的、正本一到整格重排，第一批牌的圖白載、版面也多排一次。等正本一下下再畫，
  // 伺服器慢（或沒開）就不等了，照舊先畫本機的、回來再換。
  let first = null;
  if (!usage.synced) {
    first = fetchUsage();
    const u = await Promise.race([first, new Promise((r) => setTimeout(r, 700))]);
    if (u) {
      usage = u;
      first = Promise.resolve(null); // 已經是正本了，下面不用再問一次
    } else usagePending = true;
  }

  // 這台沒記過書架的樣子（第一次開）：等群組回來再一起畫；伺服器慢就不等了，照舊晚一步補上。
  if (!knowsShelf()) await Promise.race([groupsP, new Promise((r) => setTimeout(r, 1200))]);

  watchMast();
  buildHand();
  renderRating();
  ratingFreePaint = mountRatingFree({
    get: () => free,
    set: (on) => {
      free = on;
      S.saveSettings({ ...(S.loadSettings() || {}), ratingFree: on });
      refreshRelated();
      renderSuits();
      render();
      renderSummary();
    },
  });
  renderSort();
  renderUsedToggle();
  renderBannedToggle();
  renderSuits();
  wireSearch();
  wireBookDesk();
  mountMiniBar();
  sizeCells($("book-grid"));
  wireGrid();
  // 卡片群組的書架（book-groups.js）：所有群組都在這裡看、建、加牌。
  shelf = mountBookGroups({
    lib,
    assets,
    onChange: ({ keepScroll = false } = {}) => {
      bookFold?.open();
      renderSuits({ groups: false });
      renderGroups();
      if (!keepScroll) backToTop();
      render();
      renderSummary();
    },
    toMochi: async (g) => {
      // 墨池的那一段勾上這組：原本勾的照留、抽法照舊，寫進墨池的設定再換過去（墨池開的時候照存檔讀）。
      const s = S.loadSettings() || {};
      const cur = s.groups?.[g.section] || {};
      // 角色：舊設定開著「只抽偏好角色」＝偏好角色本來就勾著，加這組時照留；「抽角色」關著就一起打開（跟墨池規則一樣）
      const chara = g.section === "character";
      const had = Array.isArray(cur.ids) && cur.ids.length ? cur.ids : chara && s.characterFavOnly ? ["fav-chars"] : [];
      const ids = [...new Set([...had, g.id])];
      const groups = { ...(s.groups || {}), [g.section]: { ids, mode: cur.mode === "mix" ? "mix" : "whole" } };
      // 這一段每張抽 0 個的話群組用不到：跟在墨池勾群組一樣，調成每張抽 1 個。
      const asleep = !chara && s.counts && !(Number(s.counts[g.section]) > 0);
      S.saveSettings({ ...s, ...(asleep ? stepSkeletonKeepHeat(sanitizeSettings(s, data), g.section, 1) : {}), groups, ...(chara ? { characterFavOnly: false, drawCharacter: true } : {}) });
      // 勾選是所有裝置共用一份（group-picks-sync.js）：墨池一開會拿伺服器那份。只改這台的設定的話，
      // 一換過去就被伺服器的舊勾選蓋回去（2026-12-03 實測：剛加的組不見了）。先送上去再換頁；送不出去照樣換。
      try {
        await fetch("/api/group-picks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ picks: groups }), signal: AbortSignal.timeout(4000) });
      } catch {
        /* 斷線：墨池那邊會以伺服器的為準，下次再勾 */
      }
      location.href = "./";
    },
    visible: (c) => visibleCard(c) && genderOk(c),
    data,
  });
  render({ animate: false, deal: true });
  restoreSpot();
  watchScroll();
  if (datesLate)
    datesP.then((dates) => {
      attachDates(lib, dates);
      // 日期到了：畫面上的格子補上那一行。等的時候已經切到照日期排、含禁用的話，整格照新的重排一次。
      if (isDate() || ui.showBanned) render({ animate: false });
      else repaintLive();
      renderSummary();
      // 已經開著的詳情（作品冊、日誌點牌名過來，開頁就打開）：那一行「加入」也補上。
      for (const dd of document.querySelectorAll("dd[data-added-of]")) {
        const added = lib.byTag.get(dd.dataset.addedOf)?.added;
        if (added && dd.textContent !== dayOf(added)) {
          dd.textContent = dayOf(added);
          swapIn(dd, `added:${added}`, { firstToo: true });
        }
      }
    });
  addEventListener("pagehide", saveSpot);
  renderSummary({ count: true });
  pingLoop();
  wireSound();
  watchOtherTabs();
  // 先用這個瀏覽器的快取畫，伺服器的正本（所有裝置共用）回來再換上；之後定時問一次。
  (first || fetchUsage()).then((u) => applyUsage(u, { quiet: true }));
  watchServer();
  warReady.then(() => {
    if (isWar()) (render(), renderSummary());
    // 日誌的統計到了，成就才算得完整：這時才比對、跳「解鎖」。
    renderAch({ announceNew: true });
  });
  $("book-ach").addEventListener("click", openAch);
  renderAch();
  // 哪些牌的卡面用自訂提示詞：回來再補標，不擋第一屏。
  fetch("/api/card-art/custom", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (!Array.isArray(j?.tags) || !j.tags.length) return;
      customArt = new Set(j.tags);
      repaintLive();
    })
    .catch(() => {});
  // 滑鼠停在牌上：跟墨池、疊印台同一張浮空放大卡，多一行用過幾次。
  attachPeek($("book-grid"), ".card[data-tag]", peekInfo, 350);
  attachTilt($("book-grid"));
  sizeCards($("book-grid"));
  settleMotion();
  // 開好了：左右相鄰的房間在背後先開好，換過去不用再等開頁（prerender.js）。
  whenActive(prerenderNeighbors);
  // 自製牌存了、刪了（這一頁或別的分頁）：牌庫換新、重畫。
  onCustomChange(() => {
    addCustomToLib(lib);
    for (const tag of [...cells.keys()]) if (tag.startsWith("custom:")) cells.delete(tag);
    renderSuits();
    render({ animate: false });
    renderSummary();
    hand?.update?.();
  });
  // 作品冊、成品上點牌名過來（book.html#card=red%20hair）：直接打開那張牌的詳情。
  openFromHash();
  addEventListener("hashchange", openFromHash);
}

/** 網址帶 #card=<tag>：打開那張牌的詳情（作品冊的牌名籤點過來的）。打開後把 #card 拿掉，重新整理不會又開。
 *  #custom-new：墨池、疊印台的成品、牌組、作品冊按「做成自製牌」過來 —— 帶著便條打開新增自製牌。 */
function openFromHash() {
  if (/^#groups?=/.test(location.hash)) return void shelf?.openFromHash(location.hash);
  if (location.hash === "#custom-new") {
    history.replaceState(null, "", location.pathname + location.search);
    if (ui.suit !== "custom") pickSuit("custom");
    return openEditor(null, takeCustomStart());
  }
  const m = /^#card=(.+)$/.exec(location.hash);
  if (!m) return;
  let tag = "";
  try {
    tag = decodeURIComponent(m[1]);
  } catch {
    return;
  }
  history.replaceState(null, "", location.pathname + location.search);
  const card = lib.byTag.get(tag);
  if (!card) return toast("詞庫裡沒有這張牌了");
  // 牌在清單裡（沒被篩掉）：捲到那一排、接上，從它飛進詳情；不在（被篩掉）照樣打開詳情。
  const i = list.indexOf(card);
  if (i >= 0 && rowH) {
    scrollTo({ top: gridTopY() + Math.floor(i / cols) * rowH - innerHeight / 3, behavior: "instant" });
    layoutWindow();
  }
  const node = cells.get(tag)?.isConnected ? cells.get(tag).querySelector(".card") : null;
  openCard(card, node);
}

/* ================= 頂欄 ================= */

function renderRating() {
  const box = $("rating");
  syncChoices(box, "aria-checked",
    ...["general", "sensitive", "questionable", "explicit"].map((r) =>
      el(
        "button",
        {
          type: "button",
          role: "radio",
          "aria-checked": rating === r ? "true" : "false",
          dataset: { v: r },
          onclick: (e) => {
            if (rating === r) return;
            const focused = document.activeElement === e.currentTarget;
            rating = r;
            // 卡冊和墨池共用分級。
            S.saveSettings({ ...(S.loadSettings() || {}), rating: r });
            refreshRelated();
            renderRating();
            const selected = box.querySelector('[aria-checked="true"]');
            if (focused) selected?.focus({ preventScroll: true });
            seat(selected);
            renderSuits();
            render();
            renderSummary();
          },
        },
        RATING_LABEL[r]
      )
    )
  );
  ratingFreePaint?.();
}


function wireSound() {
  const snd = $("sound-btn");
  const sync = () => {
    snd.setAttribute("aria-pressed", sfx.on ? "true" : "false");
    const label = sfx.on ? "聲音：開（點一下關掉）" : "聲音：關（點一下打開）";
    snd.setAttribute("aria-label", label);
    snd.title = label;
    snd.innerHTML = sfx.on
      ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>`
      : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9.5l5 5M22 9.5l-5 5"/></svg>`;
  };
  sync();
  snd.addEventListener("click", () => {
    sfx.on = !sfx.on;
    sync();
    if (sfx.on) sfx.deal(3);
  });
}

/* ================= 摘要：用過幾張、共幾次 ================= */

let sumShown = { used: 0, total: 0 };
function renderSummary({ count = false } = {}) {
  const pool = lib.cards.filter(drawable);
  const used = pool.filter((c) => countOf(c.tag) > 0).length;
  const total = pool.reduce((n, c) => n + countOf(c.tag), 0);
  const box = $("book-sum");
  if (isWar()) {
    // 戰績排序：摘要換成整體的比例——每張牌跟它比，才知道算好還是算差。
    clearInterval(box._tick);
    const t = war?.total || 0;
    box.replaceChildren(
      el("span", {}, "日誌裡印好 "),
      el("b", { class: "book-sum-n" }, fmt(t)),
      el("span", {}, " 張"),
      // 原生 replaceChildren 會把 null 寫成「null」字樣，不放東西要給空字串。
      t ? el("span", { class: "book-sum-dot", "aria-hidden": "true" }, "・") : "",
      t ? el("span", {}, `整體收藏 ${pct(war.fav, t)}%・撤下 ${pct(war.discard, t)}%`) : ""
    );
    sumShown = { used: -1, total: -1 };
    return;
  }
  // 換分級後牌的總數變了：那一段淡進來（數字自己會數過去）。
  const poolChanged = box._poolLen !== undefined && box._poolLen !== pool.length;
  box._poolLen = pool.length;
  // 一行只建一次，數字數上去時只換數字：那一段的淡入不會被每一格重畫打斷。
  // 沒連上伺服器、這台又沒有快取：寫「讀不到」，不要寫「0 次」（看起來像紀錄被清掉了）。
  if (usage?.unreachable && !total) {
    clearInterval(box._tick);
    box.replaceChildren(el("span", {}, "讀不到伺服器上的使用次數：伺服器沒開，或連不到主機"));
    sumShown = { used: -1, total: -1 };
    return;
  }
  if (usagePending && !total) {
    clearInterval(box._tick);
    box.replaceChildren(el("span", {}, USE_WAIT));
    sumShown = { used: 0, total: 0 };
    return;
  }
  const nU = el("b", { class: "book-sum-n" });
  const nT = el("b", { class: "book-sum-n" });
  const of = el("span", {}, ` ／ ${fmt(pool.length)} 張用過`);
  box.replaceChildren(nU, of, el("span", { class: "book-sum-dot", "aria-hidden": "true" }, "・"), el("span", {}, "共 "), nT, el("span", {}, " 次"));
  if (poolChanged && !reducedMotion()) of.animate([{ opacity: 0, transform: "translateY(-3px)" }, { opacity: 1, transform: "none" }], { duration: DUR.short, easing: css(CURVE.out) });
  const paint = (u, t) => {
    nU.textContent = fmt(u);
    nT.textContent = fmt(t);
  };
  const from = count ? { used: 0, total: 0 } : sumShown;
  sumShown = { used, total };
  // 從戰績換回來（from 是 -1）：直接寫上，不從 0 數。
  if (reducedMotion() || from.used < 0 || (from.used === used && from.total === total)) return paint(used, total);
  // 數字從舊值數到新值（開頁時從 0）：用計時器不用 rAF，分頁在背景也會停在對的數字。
  const t0 = performance.now();
  const dur = count ? DUR.develop : DUR.long;
  const ease = (x) => 1 - Math.pow(1 - x, 3);
  clearInterval(box._tick);
  // 兩個數字數的時候各自留好寬度：「181 ／ 7,042 張用過・共 284 次」後面的字不跟著位數跳。
  const releaseU = holdWidth(nU, fmt(from.used), fmt(used));
  const releaseT = holdWidth(nT, fmt(from.total), fmt(total));
  box._tick = setInterval(() => {
    const k = Math.min(1, (performance.now() - t0) / dur);
    const e = ease(k);
    paint(Math.round(from.used + (used - from.used) * e), Math.round(from.total + (total - from.total) * e));
    if (k >= 1) {
      clearInterval(box._tick);
      releaseU();
      releaseT();
    }
  }, 33);
}

/* ================= 工具列：花色、排序、只看用過的、找字 ================= */

function renderSuits({ groups = true } = {}) {
  const tabs = $("book-suits");
  // 每個花色點亮幾張、共幾張：整副牌只掃一遍。以前每個花色各篩四遍（標題、圖章外圈各算一次），
  // 九個花色 × 六千九百張 × 四遍，手機（CPU 降速 4 倍）換一次花色光這裡就 56ms。
  const tally = {};
  for (const c of lib.cards) {
    if (!visibleCard(c)) continue;
    const t = (tally[c.suit] ||= { used: 0, total: 0 });
    t.total++;
    if (countOf(c.tag) > 0) t.used++;
  }
  const usedIn = (s) => tally[s]?.used || 0;
  const totalIn = (s) => tally[s]?.total || 1;
  tabs.replaceChildren(
    // 正在看一個群組：花色一個都不亮（現在照群組篩，不是照花色）。
    el("button", { class: "suit-tab pressable", type: "button", "aria-pressed": ui.suit === "all" && !shelf?.active() ? "true" : "false", onclick: (e) => pickSuit("all", e.currentTarget) }, "全部"),
    ...BOOK_SUITS.map((s) =>
      el(
        "button",
        {
          class: "suit-tab pressable",
          type: "button",
          // --lit：這個花色點亮了幾成，畫成圖章外圈的一圈（book.css）。
          style: `--suit: var(--suit-${s}); --lit: ${(usedIn(s) / totalIn(s)).toFixed(3)}`,
          "aria-pressed": ui.suit === s && !shelf?.active() ? "true" : "false",
          title: `${CARD_SUIT_INFO[s].zh}：點亮 ${fmt(usedIn(s))} / ${fmt(totalIn(s))} 張`,
          onclick: (e) => pickSuit(s, e.currentTarget),
        },
        el("b", { "aria-hidden": "true" }, CARD_SUIT_INFO[s].glyph),
        CARD_SUIT_INFO[s].zh
      )
    )
  );
  if (groups) renderGroups();
}

/**
 * 篩選、排序換了：捲過頭的話捲回來，換好的牌從第一張開始看。
 *   電腦（工具列黏在頂欄底下）：捲到牌格頂端剛好貼著工具列；還沒捲到牌格就不動。
 *   手機（工具列不黏，跟著捲走）：換排序（always）回卡冊頂端，跟以前一樣。
 *     捲到很下面、用跟著頂欄的小工具列找牌：結果從第一張開始看（捲到牌格頂端、讓開小工具列）。
 *     以前畫面停在原本的深度，看到的是排很後面的牌，最相符的那張在畫面外。
 */
function backToTop({ always = false, find = false } = {}) {
  // 找牌時工具列收著就照收著：結果多露出兩排。
  if (!find) bookFold?.open();
  const tools = $("book-tools");
  const gridTop = $("book-grid").getBoundingClientRect().top;
  // 找牌：第一張牌還在畫面三分之一以下（上面有群組、工具列），往下捲到搜尋列貼著頂端，結果馬上看得到。
  const far = find && gridTop > innerHeight / 3;
  if (getComputedStyle(tools).position === "sticky") {
    const below = (bookFold?.height() ?? tools.getBoundingClientRect().height) + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--mast-h")) || 0);
    const top = gridTop + scrollY - below - 8;
    if (scrollY > top || far) scrollTo({ top, behavior: "instant" });
    bookFold?.settle();
    return;
  }
  const mini = $("book-mini");
  if (!always && mini?.dataset.show === "true") {
    const top = $("book-grid").getBoundingClientRect().top + scrollY - mini.getBoundingClientRect().bottom - 8;
    if (scrollY > top) scrollTo({ top, behavior: "instant" });
    return;
  }
  if (far) {
    const top = $("book-q").getBoundingClientRect().top + scrollY - 8;
    if (scrollY < top) scrollTo({ top, behavior: "instant" });
    return;
  }
  if (!always) return;
  const top = $("book").getBoundingClientRect().top + scrollY - 8;
  if (scrollY > top) scrollTo({ top, behavior: "instant" });
}

/** 頂欄的高度放進 --mast-h（工具列黏在它底下）。頂欄換行、字級跟著螢幕放大時會變。 */
function watchMast() {
  const mast = document.querySelector(".mast");
  if (!mast) return;
  const put = () => document.documentElement.style.setProperty("--mast-h", mast.getBoundingClientRect().height + "px");
  put();
  if (typeof ResizeObserver === "function") new ResizeObserver(put).observe(mast);
}

/**
 * 等這一格畫出來再做（墨池 app.js 的同一招）：按下去的回饋（花色籤亮起來、底色滑過去）先上畫面，
 * 重建小分類籤和牌格放到下一格。以前整塊一起做，手機上點了要 100～170ms 才看到有反應。
 * 背景分頁不跑 rAF：用 setTimeout 保底。
 */
function afterPaint(fn) {
  if (document.hidden) return setTimeout(fn, 0);
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    fn();
  };
  requestAnimationFrame(() => setTimeout(run, 0));
  setTimeout(run, 120);
}

let suitWork = 0;
function pickSuit(s, from) {
  // 正在看一個群組：點花色就回到一般的卡冊（點的是同一個花色也一樣）。
  // clear() 要等前面的存完才真的離開那一組：等它好了再畫，不然標頭收了、牌格還是那一組（2026-12-24）。
  // 有一筆沒存到就不離開（clear 自己會說），花色也不換。
  if (shelf?.active()) {
    const left = shelf.clear();
    if (from || ui.suit === s) {
      left.then((ok) => {
        if (!ok || shelf.active()) return;
        if (ui.suit !== s) return pickSuit(s, from);
        renderSuits();
        backToTop();
        render();
      });
      return;
    }
    // 程式自己切換的（#custom-new、做好自製牌）底下照舊當下換花色；離開那一組之後花色籤、牌格再對一次。
    left.then((ok) => {
      if (!ok || shelf.active()) return;
      renderSuits();
      render();
    });
  }
  if (ui.suit === s) return;
  const focused = document.activeElement === from;
  ui.suit = s;
  ui.group = "";
  saveUi();
  const rest = () => {
    renderGroups();
    backToTop();
    render();
  };
  // 程式自己切換（做好自製牌、#custom-new）：後面緊接著要用到牌格，當下做完。
  if (!from) {
    renderSuits();
    const sel = $("book-suits").querySelector('[aria-pressed="true"]');
    seat(sel);
    backToTop();
    render();
    return;
  }
  renderSuits({ groups: false });
  const selected = $("book-suits").querySelector('[aria-pressed="true"]');
  if (focused) selected?.focus({ preventScroll: true });
  seat(selected);
  // 連點好幾個花色：只做最後那一個。
  const id = ++suitWork;
  afterPaint(() => id === suitWork && rest());
}

// 角色的小分類是作品（七十幾部），黏在工具列裡會佔掉半個畫面：只有角色這頁把籤放在牌上面跟著捲。
const FLOW_GROUP_SUITS = new Set(["chara"]);

/** 現在放小分類籤的那一格：籤少黏在工具列裡，籤多跟著捲。 */
function groupsBox() {
  const flow = $("book-groups-flow");
  return flow && !flow.hidden ? flow : $("book-groups");
}

function renderGroups() {
  const sticky = $("book-groups");
  const flow = $("book-groups-flow");
  const now = $("book-group-now");
  // 籤列出現、收起、變高變矮時，下面的牌滑過去，不是一格跳（rowChange）。
  const rowMove = rowChange(flow, $("book-grid"));
  // 黏在工具列裡那一排也一樣；收起或換一批籤時，舊的那排淡出（殘影），不是一格不見（2026-11-21）。
  const stickyMove = rowChange(sticky, $("book-grid"));
  const stickyGhost = sticky && !sticky.hidden ? ghostOut(sticky.parentElement, ":scope > #book-groups") : null;
  // 長出來的那一排先算（高度從 0 開始），另一個才量得到牌格現在的位置。順序反過來，牌格會先往上彈一排高再滑下來
  // （全部 → 服裝：520 → 428 → 624，2026-12-16 量）。
  const finish = () => {
    for (const move of sticky?.hidden ? [rowMove, stickyMove] : [stickyMove, rowMove]) move.done();
    stickyGhost?.done();
  };
  for (const b of [sticky, flow, now]) {
    if (!b) continue;
    b.hidden = true;
    b.replaceChildren();
  }
  // 看一個群組：沒有小分類籤（照群組篩）。替群組加牌：籤是那一段的小分類，方便一類一類挑。
  const editing = !!shelf?.editing();
  // 「全部」沒有小分類：加牌時挑的那一格不能帶回來篩全部的牌。
  if (ui.suit === "all" && !editing) {
    if (ui.group) {
      ui.group = "";
      saveUi();
    }
    return finish();
  }
  if (shelf?.active() && !editing) return finish();
  if (ui.suit === "custom" && !editing) {
    sticky.hidden = false;
    sticky.replaceChildren(
      el("button", { class: "group-chip pressable cc-new", type: "button", onclick: () => openEditor(null, null) }, el("b", { "aria-hidden": "true" }, "＋"), " 新增自製牌"),
      el("button", { class: "group-chip pressable", type: "button", onclick: pasteShare }, "貼上分享碼")
    );
    swapIn(sticky, "custom", { firstToo: !("booting" in document.documentElement.dataset) });
    return finish();
  }
  const runs = groupChips(lib.cards.filter((c) => (editing ? shelf.keep(c) : c.suit === ui.suit) && visibleCard(c) && genderOk(c) && favOk(c)));
  if (ui.group && !runs.some((r) => (r.fam && famKey(r.fam) === ui.group) || r.items.some((i) => i.g === ui.group))) ui.group = "";
  groupRuns = runs;
  const count = runs.reduce((n, r) => n + r.items.length, 0);
  // 替角色群組加牌也一樣放在跟著捲的那一格：以前放進黏住的工具列，展開「動漫」三百多部作品，
  // 往下捲時整排黏在頂欄底下、把牌全蓋住（2026-12-03 專案主：捲動後被擋住）。
  const many = !!flow && (editing ? charaEditing() : FLOW_GROUP_SUITS.has(ui.suit));
  const box = many ? flow : sticky;
  // 角色頁一律留著：性別籤在這一排，篩到沒牌時也要能切回來。
  box.hidden = (editing ? !charaEditing() : ui.suit !== "chara") && count < 2;
  if (many) paintGroupNow();
  const chip = (i, inRun) =>
    el(
      "button",
      { class: "group-chip pressable", type: "button", dataset: { g: i.g }, "aria-pressed": ui.group === i.g ? "true" : "false", "aria-label": i.short === i.zh ? null : i.zh, onclick: (e) => pickGroup(i.g, e.currentTarget) },
      i.seal && !inRun ? el("b", { class: "chip-seal", "aria-hidden": "true" }, i.seal) : null,
      i.short
    );
  const all = [
    el("button", { class: "group-chip pressable", type: "button", dataset: { g: "" }, "aria-pressed": ui.group === "" ? "true" : "false", onclick: (e) => pickGroup("", e.currentTarget) }, "全部"),
    ...runs.map((r) =>
      r.fam
        ? chipRun(r, r.items.map((i) => chip(i, true)), {
            // 角色的作品籤（動漫底下兩百多部）收起來、點了才開。角色群組加牌時也一樣：那時 ui.suit 不一定是角色頁，
            // 以前照 ui.suit 判斷，作品全部攤開、把牌擠到畫面外（2026-12-03 專案主：點加牌展開一堆動漫，看不到卡牌）。
            fold: ui.suit === "chara" || (editing && shelf?.active()?.section === "character"),
            picked: ui.group,
            // 角色頁：「動漫」「遊戲」「其他」本身也能篩（只看這一類），按下去順便打開挑作品。
            // 其他花色的大分類（長相的「頭髮」、環境的「地點」…）也一樣能點，看那一大類全部（2026-11-26 專案主）。
            ...(!editing ? { famPick: pickFam, famPicked: ui.group === famKey(r.fam) } : {}),
          })
        : chip(r.items[0], false)
    ),
  ];
  box.replaceChildren(...((ui.suit === "chara" && !editing) || charaEditing() ? [genderChips(ui.charGender, pickGender), favChip(), seriesRun(all)] : all));
  // 第一次換到有籤的花色也要淡進來（以前第一次沒有記號，swapIn 當成開頁不演）；開頁時照舊不演。
  swapIn(box, editing ? "group:" + shelf.active().id : ui.suit, { firstToo: !("booting" in document.documentElement.dataset) });
  finish();
}

/* ---------- 角色頁：整類（動漫／遊戲／其他）、只看偏好 ---------- */

// 籤上的「動漫」「遊戲」「其他」：ui.group 存成 "fam:動漫"（一部作品存的是細分類 id，例如 char_one_piece）。
const famKey = (fam) => "fam:" + fam;
const famOfCard = (c) => {
  const cut = c.groupZh.indexOf("・");
  return cut > 0 ? c.groupZh.slice(0, cut) : null;
};
const groupOk = (c) => !ui.group || c.group === ui.group || (ui.group.startsWith("fam:") && famKey(famOfCard(c)) === ui.group);
// 這次畫籤列用的 groupChips 結果（家族籤換篩選時不重畫整排，照它補上「現在篩的這一格」）。
let groupRuns = [];

/** 籤跟著捲走了：黏住的工具列留一顆「現在篩的這一格 ✕」，捲到多下面都知道在看哪一格，點一下回到全部。 */
function paintGroupNow() {
  const now = $("book-group-now");
  if (!now) return;
  const fam = ui.group.startsWith("fam:") ? groupRuns.find((r) => r.fam && famKey(r.fam) === ui.group) : null;
  const cur = fam ? { zh: fam.fam, short: fam.fam } : ui.group ? groupRuns.flatMap((r) => r.items).find((i) => i.g === ui.group) : null;
  now.hidden = !cur;
  now.replaceChildren(
    ...(cur ? [el("button", { class: "group-chip pressable", type: "button", "aria-pressed": "true", "aria-label": `${cur.zh}：清掉篩選`, onclick: (e) => pickGroup("", e.currentTarget) }, cur.short, el("span", { "aria-hidden": "true" }, " ✕"))] : [])
  );
}

/**
 * 按「動漫」：只看動漫的角色（chipRun 的 famPick）。籤列不重畫（重畫的話正在打開的抽屜會一下子跳開），
 * 只把選中的標記換過來；回 true 告訴 chipRun 這次是換篩選（收著就順便打開）。已經在篩這一類就回 false（照舊開合）。
 */
function pickFam(fam) {
  const g = famKey(fam);
  if (ui.group === g) return false;
  ui.group = g;
  saveUi();
  paintPicked();
  backToTop();
  // 抽屜先開始動，牌下一格才換（同一格做的話，篩牌那一下會讓抽屜晚一兩格才起步）。連點只做最後一次。
  const id = ++famWork;
  afterPaint(() => id === famWork && render());
  return true;
}
let famWork = 0;

/** 只看偏好角色：跟性別一樣只是瀏覽篩選；看一個群組時不算。 */
// 角色群組加牌時：跟角色頁一樣有性別、「♥ 偏好」、作品籤（2026-12-03 專案主：編輯角色群組也要能用偏好篩選）
const charaEditing = () => !!shelf?.editing() && shelf.active()?.section === "character";
const favOk = (c) => !((ui.suit === "chara" && !shelf?.active()) || charaEditing()) || !ui.favOnly || favChars.has(c.tag);
const favCount = () => favOnlyCount(lib.byTag, visibleCard);

const favChip = () => favOnlyChip(ui.favOnly, favCount(), pickFav);

function pickFav(from) {
  const focused = document.activeElement === from;
  ui.favOnly = !ui.favOnly;
  saveUi();
  renderGroups();
  if (focused) groupsBox().querySelector("[data-fav-chip]")?.focus({ preventScroll: true });
  backToTop();
  render();
}

/**
 * 換了篩的那一格：籤列不重畫，只把「選中」的標記換過來（籤、家族鈕、收著的那串的墨色框、工具列那顆 ✕）。
 * 以前點一部作品就整排重做一百七十幾顆籤（手機 CPU÷4 點下去同步卡約 57ms）。
 * 籤列上沒有這一格（換了花色還沒畫、群組加牌的另一排）：照舊整排重畫。
 */
function paintPicked() {
  const box = groupsBox();
  const chips = box.querySelectorAll(".group-chip[data-g]");
  if (!chips.length || ![...chips].some((b) => b.dataset.g === ui.group) && !ui.group.startsWith("fam:")) return renderGroups();
  for (const b of chips) b.setAttribute("aria-pressed", b.dataset.g === ui.group ? "true" : "false");
  for (const run of box.querySelectorAll(".chip-run[data-fold], .chip-run[data-pick]")) {
    const fam = run.querySelector(":scope > .chip-fold[data-fam]");
    const famOn = !!fam && famKey(fam.dataset.fam) === ui.group;
    if (fam?.hasAttribute("aria-pressed")) fam.setAttribute("aria-pressed", famOn ? "true" : "false");
    if (famOn || run.querySelector(':scope > .group-chip[aria-pressed="true"]')) run.dataset.picked = "true";
    else delete run.dataset.picked;
  }
  if (box.id === "book-groups-flow") paintGroupNow();
}

function pickGroup(g, from) {
  if (ui.group === g) return;
  ui.group = g;
  saveUi();
  paintPicked();
  const selected = [...groupsBox().querySelectorAll(".group-chip[data-g]")].find((b) => b.getAttribute("aria-pressed") === "true");
  if (from && document.activeElement === from) selected?.focus({ preventScroll: true });
  seat(selected);
  backToTop();
  render();
}

function renderSort() {
  const box = $("book-sort");
  const select = $("book-order");
  const orders = Object.keys(ORDER_ZH);
  if (!select.options.length) {
    select.append(...orders.map(value => el("option", { value }, ORDER_ZH[value])));
    select.onchange = () => box.children[orders.indexOf(select.value)]?.click();
  }
  select.value = ui.order;
  syncChoices(box, "aria-checked",
    ...Object.keys(ORDER_ZH).map((o) =>
      el(
        "button",
        {
          type: "button",
          role: "radio",
          "aria-checked": ui.order === o ? "true" : "false",
          onclick: (e) => {
            if (ui.order === o) return;
            const focused = document.activeElement === e.currentTarget;
            ui.order = o;
            saveUi();
            renderSort();
            const selected = box.querySelector('[aria-checked="true"]');
            if (focused) selected?.focus({ preventScroll: true });
            seat(selected);
            // 換排序：先回到頂端，讓「最多／最少」的那幾張在眼前排好。
            backToTop({ always: true });
            render({ shuffle: true });
            renderSummary();
            // 戰績要日誌：還沒讀到（或讀過一陣子了）就問一次，回來再排。
            if (isWar()) fetchWar().then(() => isWar() && (render(), renderSummary()));
          },
        },
        el("span", { class: "sort-arrow", "aria-hidden": "true" }, ORDER_MARK[o]),
        ORDER_ZH[o]
      )
    )
  );
}

function renderBannedToggle() {
  const b = $("book-banned");
  b.setAttribute("aria-pressed", ui.showBanned ? "true" : "false");
  b.onclick = () => {
    ui.showBanned = !ui.showBanned;
    saveUi();
    b.setAttribute("aria-pressed", ui.showBanned ? "true" : "false");
    seat(b);
    backToTop();
    renderSuits();
    render();
  };
}

function renderUsedToggle() {
  const b = $("book-used");
  b.setAttribute("aria-pressed", ui.usedOnly ? "true" : "false");
  b.onclick = () => {
    ui.usedOnly = !ui.usedOnly;
    saveUi();
    b.setAttribute("aria-pressed", ui.usedOnly ? "true" : "false");
    seat(b);
    backToTop();
    render();
  };
}

const desktopBook = matchMedia("(min-width: 64rem)");

// 工具列收起、打開（wireBookFold 填）：open() 打開、height() 收放完會是多高、settle() 程式自己捲過之後對一下位置。
let bookFold = null;
const FOLD_ROWS = ".book-bar, #book-groups, #book-group-now, #book-review";
function wireBookFold() {
  const tools = $("book-tools");
  const inner = tools.firstElementChild;
  const toggle = $("book-filters");
  const review = $("book-review");
  let last = scrollY;
  let frame = 0;
  let restoreReview = false;
  let anims = [];
  let target = 0;
  const look = () => {
    const cs = getComputedStyle(inner);
    return { h: inner.getBoundingClientRect().height, top: cs.paddingTop, bottom: cs.paddingBottom, gap: getComputedStyle(tools).marginBottom };
  };
  /**
   * 收起、打開：高度慢慢變，底下的牌跟著滑，裡面幾排淡出／淡入（2026-12-16 專案主：點篩選會跳、沒有過渡。
   * 以前一格內直接換高度，牌格一下跳 58px，選了花色、有小分類時跳 162px）。
   * 捲到中間收起時把少掉的高度留在工具列後面（marginBottom），牌不動；兩個一起變，加起來一直一樣高。
   * 上一段還沒走完又按：從畫面上那一刻的高度接著走。
   */
  function fold(small, { still = false } = {}) {
    if (small === tools.hasAttribute("data-folded")) return;
    // 鍵盤使用者仍在操作篩選時留下焦點。滑鼠點過花色後則能照常往下收起。
    if (small && (shelf?.editing() || tools.querySelector(":is(.book-bar, #book-groups, #book-group-now, #book-review) :focus-visible"))) return;
    const motion = !still && desktopBook.matches && !reducedMotion() && !("booting" in document.documentElement.dataset);
    const from = motion ? look() : null;
    const seen = motion && anims.length ? Number(getComputedStyle(tools.querySelector(".book-bar")).opacity) : small ? 1 : 0;
    for (const a of anims) a.cancel();
    anims = [];
    delete tools.dataset.folding;
    const before = tools.getBoundingClientRect().height;
    const reserve = small && $("book-grid").getBoundingClientRect().top < 0;
    if (small) {
      restoreReview = !review.hidden;
      if (restoreReview) setReview(false);
    } else if (restoreReview && sending.length && desktopBook.matches) setReview(true);
    tools.toggleAttribute("data-folded", small);
    toggle.setAttribute("aria-expanded", String(!small));
    tools.style.marginBottom = reserve ? Math.max(0, before - tools.getBoundingClientRect().height) + "px" : "";
    if (!motion) return;
    const to = look();
    target = to.h;
    // 收起的那一段：幾排還要看得到（book.css 的 [data-folding]），被高度裁掉、同時淡掉。
    if (small) tools.dataset.folding = "";
    const time = { duration: DUR.medium, easing: css(CURVE.out) };
    const size = (s) => ({ height: s.h + "px", paddingTop: s.top, paddingBottom: s.bottom, overflow: "hidden" });
    const main = inner.animate([size(from), size(to)], time);
    anims = [main, tools.animate([{ marginBottom: from.gap }, { marginBottom: to.gap }], time)];
    for (const row of tools.querySelectorAll(FOLD_ROWS)) {
      if (row.hidden) continue;
      anims.push(
        small
          ? row.animate([{ opacity: seen, transform: "none" }, { opacity: 0, transform: "translateY(-6px)" }], { duration: DUR.short, easing: css(CURVE.out), fill: "forwards" })
          : row.animate([{ opacity: seen, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], time)
      );
    }
    const mine = anims;
    main.onfinish = () => {
      if (anims !== mine) return;
      delete tools.dataset.folding;
      for (const a of mine) a.cancel();
      anims = [];
    };
  }
  bookFold = {
    open: () => fold(false),
    height: () => (anims.length ? target : tools.getBoundingClientRect().height),
    settle: () => { last = scrollY; },
  };
  toggle.onclick = () => {
    fold(!tools.hasAttribute("data-folded"));
    last = scrollY;
  };
  $("book-selection").addEventListener("click", () => { restoreReview = false; fold(false); });
  addEventListener("resize", () => { fold(false, { still: true }); last = scrollY; });
  addEventListener("scroll", () => {
    if (!desktopBook.matches || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!desktopBook.matches) return;
      const delta = scrollY - last;
      if (scrollY < 100) fold(false);
      else if (delta <= -32) fold(false);
      else if (delta >= 64 && $("book-grid").getBoundingClientRect().top < 0) fold(true);
      else return;
      last = scrollY;
    });
  }, { passive: true });
}

function wireBookDesk() {
  wireBookFold();
  const input = $("book-q");
  const home = input.parentElement;
  const moveSearch = () => {
    const focused = document.activeElement === input;
    if (desktopBook.matches) $("book-search-slot").prepend(input);
    else home.append(input);
    input.title = desktopBook.matches ? t("按 ↓ 瀏覽牌面，Enter 開啟第一張") : "";
    if (focused) input.focus({ preventScroll: true });
    if (!desktopBook.matches) setReview(false);
  };
  moveSearch();
  desktopBook.addEventListener("change", moveSearch);
  $("book-reset").onclick = async () => {
    if (shelf?.active() && !shelf.editing()) await shelf.clear();
    clearFilters();
    backToTop();
    input.focus({ preventScroll: true });
  };
  $("book-selection").onclick = () => setReview($("book-review").hidden);
  $("book-review").onkeydown = e => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    setReview(false);
    $("book-selection").focus();
  };
}

function setReview(open) {
  const row = $("book-review");
  if (row.hidden === !open) return;
  const change = rowChange(row, $("book-grid"));
  $("book-selection").setAttribute("aria-expanded", String(open));
  row.hidden = !open;
  if (open) paintReview();
  change.done();
}

function paintReview() {
  const toggle = $("book-selection");
  const count = toggle.querySelector("b");
  if (count.textContent !== String(sending.length)) {
    const dir = sending.length > Number(count.textContent) ? 1 : -1;
    count.textContent = sending.length;
    if (desktopBook.matches) cue(count, dir);
  }
  toggle.disabled = !sending.length;
  if (!sending.length) setReview(false);
  const box = $("book-sent");
  if ($("book-review").hidden) return;
  const names = sending.map(tag => {
    const card = lib.byTag.get(tag);
    return card && !card.banned && !blocked(card, seeRating())
      ? (english && card.suit !== "custom" ? tag : card.zh) : t("分級擋掉");
  });
  // 飛到頁籤後還會再畫一次。保留原籤和焦點，分級變動時才換字。
  const old = new Map([...box.children].map(n => [n._tag, n]));
  const chips = sending.map((tag, i) => {
    const name = names[i];
    if (old.get(tag)?.firstChild?.textContent === name) return old.get(tag);
    const remove = el("button", {
      type: "button", "aria-label": t("取消送出") + " " + name,
      onclick: () => {
        const index = sending.indexOf(tag);
        if (index < 0) return;
        updateSend({ tag }, remove, null, false);
        if (!sending.length) $("book-q").focus({ preventScroll: true });
        else box.children[Math.min(index, sending.length - 1)]?.querySelector("button")?.focus();
      }
    }, "×");
    const chip = el("span", { dataset: { noI18n: "" } }, name, remove);
    chip._tag = tag;
    return chip;
  });
  if (chips.length === old.size && chips.every((n, i) => n === box.children[i])) return;
  flipBy(box, ":scope > span", n => n._tag, () => box.replaceChildren(...chips));
  for (const chip of chips) if (!old.has(chip._tag)) seat(chip);
}

/** 找牌中（book.css 的 html[data-book-find]）：手機先收起群組、排序，牌格至少一個畫面高（結果只有一兩張時也捲得上來）。 */
function markFinding() {
  document.documentElement.toggleAttribute("data-book-find", !!ui.query);
}

function wireSearch() {
  const q = $("book-q");
  markFinding();
  wireCardSearch(q, $("book-search-slot"));
  q.value = ui.query;
  let timer = 0;
  const apply = () => {
    clearTimeout(timer);
    if (ui.query === q.value.trim()) return;
    ui.query = q.value.trim();
    find();
  };
  // 開始找、找完：標題、群組、工具列滑到新位置（牌格自己會滑，見 render），不是整頁跳一下。
  const find = () => {
    const blocks = reducedMotion() ? [] : [document.querySelector(".book-head"), $("book-shelf"), $("book-tools")];
    const was = blocks.map((n) => (n.offsetHeight ? n.getBoundingClientRect().top : null));
    // 清掉搜尋字：牌還沒重排、最小高度先拿掉的話，頁面會短一下、捲動位置被夾回最上面。
    const grid = $("book-grid");
    grid.style.minHeight = "100dvh";
    markFinding();
    render({ resetSearch: true });
    grid.style.minHeight = "";
    blocks.forEach((n, i) => {
      if (was[i] == null || !n.offsetHeight) return;
      const d = was[i] - n.getBoundingClientRect().top;
      if (Math.abs(d) > 1) n.animate([{ transform: `translateY(${d.toFixed(1)}px)` }, { transform: "none" }], { duration: DUR.medium, easing: css(CURVE.out) });
    });
  };
  q.addEventListener("input", (e) => {
    clearTimeout(timer);
    // 注音、倉頡組字中不排：每按一鍵就用半個字搜一次，整片閃「沒有符合」，看起來像在等。選完字（compositionend）立刻排。
    if (e.isComposing) return;
    // 打字時等一下下再排：每打一個字就整片滑一次太吵。
    timer = setTimeout(apply, 140);
  });
  q.addEventListener("compositionend", apply);
  // 按 Enter：打開這次搜尋排第一的那張（完全相符、開頭相符的在最前面）。
  // 以前點的是畫面上第一張牌：打完馬上按（清單還沒換）開到舊的；人捲在中間開到那一段的第一張。
  openTopMatch = (from) => {
    apply();
    const card = list[0];
    if (card) openCard(card, $("book-grid").querySelector(`.book-cell[data-tag="${CSS.escape(card.tag)}"] .card`) || undefined);
    else refuse(from);
  };
  q.addEventListener("keydown", (e) => {
    // 注音、倉頡選字的 Enter 是在選字：以前直接打開第一張牌（墨池字盒的搜尋框一樣這樣擋）。
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape" && q.value) {
      q.value = "";
      ui.query = "";
      find();
    } else if (e.key === "ArrowDown" && desktopBook.matches) {
      e.preventDefault();
      apply();
      focusBookCard(0);
    } else if (e.key === "Enter") openTopMatch(q);
  });
  addEventListener("keydown", (e) => {
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey &&
        !e.target.closest?.("input, textarea, select, [contenteditable]") && !document.querySelector(".overlay, .tmv")) {
      e.preventDefault();
      q.focus();
      q.select();
    }
  });
}

/* ================= 手機：頂欄往上滑回來時多接一條小工具列 =================
 * 手機的工具列不黏（兩三行高，加上頂欄會佔掉四分之一個螢幕），捲到中間想換花色、排序、找別的牌
 * 得一路捲回頂端。頂欄往上滑冒出來（motion.js 的 watchMastPeek，html[data-mast="peek"]）而工具列已經捲走時，
 * 頂欄底下多接一條 44px：找牌、花色、排序、清除篩選；頂欄收回去它也跟著收。
 * 花色、排序按的是工具列上原本那幾顆（同一套規則、同一個畫面）。 */
const MINI_MQ = "(max-width: 40rem)";

function filtersOn() {
  return ui.suit !== "all" || !!ui.group || !!ui.query || ui.usedOnly || ui.showBanned || !!ui.charGender || ui.favOnly;
}

/** 搜尋字留著，其他篩選（花色、小分類、性別、只看用過的）拿掉：找的那張在別的花色時用。 */
function showAllKeepQuery() {
  ui.suit = "all";
  ui.group = "";
  ui.usedOnly = false;
  ui.charGender = "";
  ui.favOnly = false;
  saveUi();
  renderSuits();
  renderUsedToggle();
  render();
  renderSummary();
  $("book-mini")?._sync?.();
}

function clearFilters() {
  ui.suit = "all";
  ui.group = "";
  ui.query = "";
  ui.usedOnly = false;
  ui.showBanned = false;
  ui.charGender = "";
  ui.favOnly = false;
  $("book-q").value = "";
  markFinding();
  saveUi();
  renderSuits();
  renderUsedToggle();
  renderBannedToggle();
  render();
  renderSummary();
}

function mountMiniBar() {
  const mq = matchMedia(MINI_MQ);
  const q = el("input", { class: "book-mini-q", type: "search", placeholder: "找牌", "aria-label": "找牌", autocomplete: "off", enterkeyhint: "search" });
  const suitBtn = el("button", { class: "book-mini-btn pressable", type: "button", "aria-haspopup": "menu", "aria-expanded": "false", dataset: { menu: "suit" } });
  const sortBtn = el("button", { class: "book-mini-btn pressable", type: "button", "aria-haspopup": "menu", "aria-expanded": "false", dataset: { menu: "sort" } });
  const clear = el("button", { class: "book-mini-btn book-mini-clear pressable", type: "button", title: "清除篩選", "aria-label": "清除篩選" }, "清除");
  const menu = el("div", { class: "book-mini-menu", role: "menu", hidden: true });
  const bar = el("div", { class: "book-mini", id: "book-mini", role: "toolbar", "aria-label": "卡冊工具", dataset: { show: "false" }, inert: true }, el("div", { class: "book-mini-in" }, q, suitBtn, sortBtn, clear), menu);
  document.body.append(bar);
  const sync = () => {
    if (document.activeElement !== q) q.value = ui.query;
    const s = ui.suit === "all" ? null : CARD_SUIT_INFO[ui.suit];
    suitBtn.replaceChildren(s ? el("b", { class: "suit-glyph", "aria-hidden": "true", style: `color: var(--suit-${ui.suit})` }, s.glyph) : "", el("span", {}, s ? s.zh : "全部花色"));
    suitBtn.setAttribute("aria-label", t(`花色：${s ? s.zh : "全部"}`));
    sortBtn.replaceChildren(el("span", { class: "sort-arrow", "aria-hidden": "true" }, ORDER_MARK[ui.order]), el("span", {}, ORDER_ZH[ui.order]));
    sortBtn.setAttribute("aria-label", t(`排序：${ORDER_ZH[ui.order]}`));
    clear.hidden = !filtersOn();
  };
  bar._sync = sync;
  let shown = false;
  const show = (on) => {
    if (on === shown) return;
    shown = on;
    if (on) sync();
    else shutMenu();
    bar.dataset.show = on ? "true" : "false";
    bar.inert = !on;
  };
  function shutMenu() {
    if (menu.hidden) return;
    if (menu.contains(document.activeElement)) (menu.dataset.kind === "suit" ? suitBtn : sortBtn).focus({ preventScroll: true });
    menu.inert = true;
    menu.hidden = true;
    for (const b of [suitBtn, sortBtn]) b.setAttribute("aria-expanded", "false");
  }
  function openMenu(kind, btn) {
    if (!menu.hidden && menu.dataset.kind === kind) return shutMenu();
    menu.dataset.kind = kind;
    // 選單裡的每一顆按的是工具列上原本那一顆：規則、存檔、動畫都是同一套。
    const source = kind === "suit" ? [...$("book-suits").querySelectorAll(".suit-tab")] : [...$("book-sort").querySelectorAll("button")];
    menu.replaceChildren(
      ...source.map((orig) =>
        el(
          "button",
          {
            class: "book-mini-item pressable",
            type: "button",
            role: "menuitemradio",
            "aria-checked": orig.getAttribute("aria-pressed") === "true" || orig.getAttribute("aria-checked") === "true" ? "true" : "false",
            style: orig.getAttribute("style") || undefined,
            onclick: () => {
              shutMenu();
              orig.click();
              // 換了花色、排序：從第一張開始看（手機的工具列不黏，回到牌格頂端）。
              const top = $("book-grid").getBoundingClientRect().top + scrollY - bar.getBoundingClientRect().bottom - 8;
              if (scrollY > top) scrollTo({ top, behavior: "instant" });
              sync();
            },
          },
          [...orig.childNodes].map((n) => n.cloneNode(true))
        )
      )
    );
    menu.inert = false;
    menu.hidden = false;
    for (const b of [suitBtn, sortBtn]) b.setAttribute("aria-expanded", b === btn ? "true" : "false");
    (menu.querySelector('[aria-checked="true"]') || menu.firstElementChild)?.focus({ preventScroll: true });
  }
  bar.addEventListener("keydown", e => {
    if (menu.hidden || e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      shutMenu();
      return;
    }
    if (!menu.contains(e.target)) return;
    const items = [...menu.children];
    const i = items.indexOf(e.target);
    const next = { Home: 0, End: items.length - 1, ArrowUp: i - 1, ArrowLeft: i - 1,
      ArrowDown: i + 1, ArrowRight: i + 1 }[e.key];
    if (!Number.isInteger(next)) return;
    e.preventDefault();
    e.stopPropagation();
    items[(next + items.length) % items.length]?.focus();
  });
  bar.addEventListener("focusin", e => {
    if (!menu.hidden && !menu.contains(e.target) && e.target !== suitBtn && e.target !== sortBtn) shutMenu();
  });
  suitBtn.addEventListener("click", () => openMenu("suit", suitBtn));
  sortBtn.addEventListener("click", () => openMenu("sort", sortBtn));
  clear.addEventListener("click", () => {
    shutMenu();
    clearFilters();
    sync();
    toast("篩選都清掉了");
  });
  // 找牌：跟上面那個搜尋框同一份（打在這裡等於打在那裡，排法、組字規則都一樣）。
  q.addEventListener("input", (e) => {
    const main = $("book-q");
    main.value = q.value;
    main.dispatchEvent(new InputEvent("input", { isComposing: e.isComposing }));
    clear.hidden = !filtersOn() && !q.value.trim();
  });
  q.addEventListener("compositionend", () => $("book-q").dispatchEvent(new Event("compositionend")));
  q.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    // 跟上面的搜尋框一樣打開排第一的那張（先收鍵盤）。
    if (e.key === "Enter") {
      q.blur();
      openTopMatch(q);
    }
    else if (e.key === "Escape" && q.value) {
      q.value = "";
      q.dispatchEvent(new Event("input"));
    }
  });
  document.addEventListener("pointerdown", (e) => {
    if (!bar.contains(e.target)) shutMenu();
  }, true);
  // 跟著頂欄：頂欄冒出來（peek）、而且原本那排工具列已經捲到頂欄後面去了，才接上來。
  // 捲回工具列看得到的地方就收（上面就有原本那排）；正在打字、選單開著時不收。
  const root = document.documentElement;
  const update = () => {
    if (!mq.matches) return show(false);
    const mastH = parseFloat(getComputedStyle(root).getPropertyValue("--mast-h")) || 0;
    const past = $("book-tools").getBoundingClientRect().bottom < mastH;
    // 正在這裡打字、選單開著：不收（找牌時捲回牌格頂端，原本那排工具列可能露出來；收掉的話焦點被拿走、鍵盤跟著收）。
    if (shown && (document.activeElement === q || !menu.hidden)) return;
    show(past && root.dataset.mast === "peek");
  };
  new MutationObserver(update).observe(root, { attributes: true, attributeFilter: ["data-mast"] });
  let ticking = false;
  addEventListener("scroll", () => {
    if (!shown || ticking) return;
    ticking = true;
    requestAnimationFrame(() => ((ticking = false), update()));
  }, { passive: true });
  mq.addEventListener("change", update);
}

/* ================= 牌格 ================= */

/** 能拿去抽的牌。禁用角色只在卡冊裡查日期，不進使用統計、名次、成就。 */
// 分級擋不擋：每張牌、每一檔各算一次就記住（規則是固定的）。以前每次排、篩都把 7238 張重算一遍。
const blockedMemo = new Map();
function blocked(card, level) {
  let m = blockedMemo.get(card);
  if (!m) blockedMemo.set(card, (m = {}));
  return (m[level] ??= ratingBlocked(card.item, level));
}
const drawable = (card) => !card.banned && !blocked(card, seeRating());

function visibleCard(card) {
  if (card.banned) return ui.showBanned;
  // 自己做的牌一律看得到（超過現在分級的蓋「分級擋掉」，見 paintCell）：做好卻找不到，像沒存到。
  if (card.suit === "custom") return true;
  return !blocked(card, seeRating());
}

/** 角色頁的「性別：全部／女／男」：只是瀏覽篩選，不影響花色的點亮數。 */
const genderOk = (c) => !(ui.suit === "chara" || charaEditing()) || !ui.charGender || c.gate === ui.charGender;

function pickGender(g, from) {
  if (ui.charGender === g) return;
  const focused = document.activeElement === from;
  ui.charGender = g;
  saveUi();
  renderGroups();
  if (focused) groupsBox().querySelector(`[data-gender="${g}"]`)?.focus({ preventScroll: true });
  backToTop();
  render();
}

// 上一次 listNow 的搜尋結果是哪一種（searchCards 的 mode）：牌格上面那一行說明要用。
let lastFound = { list: [], mode: "all" };

function listNow() {
  const q = ui.query.toLowerCase();
  const order = new Map(lib.cards.map((c, i) => [c.tag, i]));
  const base = lib.cards.filter(
    (c) =>
      visibleCard(c) &&
      genderOk(c) &&
      favOk(c) &&
      // 看一個群組（或替它加牌）：照群組篩，不看花色和小分類。
      (shelf?.active()
        ? shelf.keep(c) && (shelf.editing() ? !ui.group || c.group === ui.group : !shelf.sub() || c.group === shelf.sub())
        : (ui.suit === "all" || c.suit === ui.suit) && groupOk(c)) &&
      // 看一個群組時「只看用過的」不算：組員一律列出。
      (!ui.usedOnly || shelf?.active() || countOf(c.tag) > 0) &&
      (!isWar() || warOf(c.tag)[0] >= WAR_MIN)
  );
  // 搜尋（cards.js 的 searchCards）：分別找到的、猜的照它的順序；每段都有的照下面的排序，
  // 再讓完全相符、開頭相符的排前面（按 Enter 打開的就是它）。
  lastFound = q ? searchCards(base, q) : { list: base, mode: "all" };
  // 整盒找得到、只是被分級擋住：交給 emptyNote 說清楚，不要用猜的蓋過去。
  if (lastFound.mode !== "all" && lib.cards.some((c) => cardMatches(c, q))) lastFound = { list: [], mode: "none" };
  if (lastFound.mode !== "all") return lastFound.list;
  const out = lastFound.list.slice();
  if (isWar()) out.sort((a, b) => warScore(b.tag) - warScore(a.tag) || warOf(b.tag)[0] - warOf(a.tag)[0] || order.get(a.tag) - order.get(b.tag));
  // 沒有日期的排最後。同一天維持字盒順序（花色 → 細分類）。
  // 沒有日期的：詞庫剛加、還沒重跑 scripts/tag_dates.py 的字，其實是最新的。新到舊排最前面，舊到新排最後。
  // 同一天的照加入的時間先後（一天可能進好幾批）。
  else if (ui.order === "new") out.sort((a, b) => (b.addedAt || "9999-99-99").localeCompare(a.addedAt || "9999-99-99") || order.get(a.tag) - order.get(b.tag));
  else if (ui.order === "old") out.sort((a, b) => (a.addedAt || "9999-99-99").localeCompare(b.addedAt || "9999-99-99") || order.get(a.tag) - order.get(b.tag));
  // 次數一樣時：多到少看誰最近用過，少到多照字盒的順序（花色 → 細分類）。
  else if (ui.order === "desc") out.sort((a, b) => countOf(b.tag) - countOf(a.tag) || lastOf(b.tag) - lastOf(a.tag) || order.get(a.tag) - order.get(b.tag));
  else out.sort((a, b) => countOf(a.tag) - countOf(b.tag) || order.get(a.tag) - order.get(b.tag));
  if (q) {
    const rank = new Map(out.map((c) => [c, matchRank(c, q)]));
    out.sort((a, b) => rank.get(a) - rank.get(b));
  }
  return out;
}

/** 一張牌的格子：牌＋底下的次數。名次（前三）、沒用過的樣子每次排完重上。 */
function cellOf(card) {
  let cell = cells.get(card.tag);
  if (cell) {
    // 最近用到的排到後面（Map 照放進去的順序）：快取滿了先放掉最久沒看到的。
    cells.delete(card.tag);
    cells.set(card.tag, cell);
    markMatch(cell, ui.query);
    return cell;
  }
  // 禁用角色不接卡面：舊圖就算還在磁碟上，也不在卡冊裡顯示。
  const node = cardNode(card, card.banned ? { art: () => null, sources: () => null, mini: () => null } : assets);
  markMatch(node, ui.query);
  // 圖先收著（還沒開始抓：格子沒接上、又是 lazy），輪到它才放出去抓（pumpArt）。
  for (const img of node.querySelectorAll(".card-art > img")) holdArt(img);
  // 點牌打開詳情：整格網格一個監聽（wireGrid），不再每張牌各掛一個。
  const n = el("b", { class: "book-n" });
  // 中間的空白：inline-flex 看不出來，讀屏才不會念成「1,376uses2026-09-06」。
  const meta = el("span", { class: "book-meta" }, n, " ", el("span", { class: "book-unit" }), " ", el("span", { class: "book-when" }));
  cell = el("div", { class: "book-cell", role: "listitem", dataset: { tag: card.tag } }, node, meta);
  cell._card = card;
  // 禁用角色沒有「＋」、也沒有愛心：不能帶去抽。電腦上等滑鼠移過去才做（wireGrid）。
  // 偏好角色例外，一開始就做：它的愛心是實心、一直亮著的（看得出加了），等滑過去才做的話，
  // 愛心要滑過一次才突然冒出來（2026-11-25 專案主回報）。
  if (!card.banned) {
    if (HOVER.matches && !(card.suit === "chara" && favChars.has(card.tag))) cell._lazyButtons = true;
    else addButtons(cell, card);
  }
  // 角色牌：左下角一顆愛心（點一下加進偏好角色），也可以直接拖到畫面右緣的愛心。
  if (card.suit === "chara" && !card.banned) {
    paintFavChar(node, card.tag);
    favDrag().attach(node, { tag: card.tag, from: "book" });
  }
  cells.set(card.tag, cell);
  if (cells.size > CACHE_MAX) {
    for (const [tag, c] of cells) {
      if (cells.size <= CACHE_MAX * 0.8) break;
      if (!c.isConnected) cells.delete(tag);
    }
  }
  return cell;
}

/** 送墨池的「＋」、角色的愛心。 */
function addButtons(cell, card) {
  cell._lazyButtons = false;
  cell.append(plusButton(card));
  if (card.suit === "chara") cell.append(favAddButton(card));
  paintMark(cell, card.tag);
}

/** 網格上的事件：點牌開詳情；滑鼠移到（或 Tab 到）一格才做那一格的按鈕。 */
// 虛擬牌格只掛載視窗附近的牌。先捲到目標列，再把鍵盤焦點交給牌面。
function focusBookCard(index) {
  if (!list[index] || !rowH) return;
  const top = gridTopY() + Math.floor(index / cols) * rowH;
  const edge = $("book-tools").getBoundingClientRect().bottom + 8;
  const y = top - scrollY;
  const bottom = innerHeight - 68;
  if (y < edge || y + rowH > bottom) {
    scrollTo({ top: top - (y < edge ? edge : Math.max(edge, bottom - rowH)), behavior: "instant" });
    layoutWindow();
  }
  const k = index - winStart;
  if (live[k]?._skel) {
    const node = nodeAt(index, Infinity);
    live[k].replaceWith(node);
    live[k] = node;
    pumpArt();
  }
  live[k]?.querySelector(".card")?.focus({ preventScroll: true });
}

function wireGrid() {
  const grid = $("book-grid");
  grid.addEventListener("keydown", e => {
    if (!desktopBook.matches || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || !e.target.matches(".book-cell > .card")) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    if (!step) return;
    e.preventDefault();
    const index = e.target.parentElement._i;
    if (e.key === "ArrowUp" && index < cols) $("book-q").focus({ preventScroll: true });
    else focusBookCard(index + step);
  });
  grid.addEventListener("click", (e) => {
    const node = e.target.closest?.(".book-cell > .card");
    const cell = node?.parentElement;
    if (!cell?._card || !grid.contains(cell)) return;
    // 替群組加牌：點牌是加進／拿掉（蓋章），不開詳情。
    if (shelf?.editing() && shelf.toggle(cell._card, node)) return;
    // 偏好卡牌展開著：點牌是挑牌（飛進托盤），不開詳情。
    if (picking()) return pickHand(cell._card, node);
    openCard(cell._card, node);
  });
  const arm = (e) => {
    const cell = e.target.closest?.(".book-cell");
    if (cell?._lazyButtons && cell._card) addButtons(cell, cell._card);
  };
  grid.addEventListener("pointerover", arm, { passive: true });
  grid.addEventListener("focusin", arm);
}

function paintCell(cell, card, rank) {
  const c = countOf(card.tag);
  cell.dataset.unused = c ? "false" : "true";
  cell.dataset.banned = card.banned ? "true" : "false";
  // 替群組加牌時，已經在群組裡的牌蓋章（groups.css）。
  cell.dataset.ingroup = shelf?.has(card.tag) ? "true" : "false";
  const n = cell.querySelector(".book-n");
  const unit = cell.querySelector(".book-unit");
  const when = cell.querySelector(".book-when");
  if (isWar()) {
    // 戰績：大字是幾成，小字是「收藏（撤下）・印過幾張」。日期留在第三行。
    const [w, fav, drop] = warOf(card.tag);
    const k = ui.order === "good" ? fav : drop;
    cell.dataset.war = ui.order;
    cell.dataset.warZero = k ? "false" : "true";
    delete cell.dataset.face;
    n.textContent = `${pct(k, w)}%`;
    unit.textContent = `${ui.order === "good" ? "收藏" : "撤下"}・${fmt(w)} 張`;
    when.textContent = card.added || "";
  } else if (isDate()) {
    delete cell.dataset.war;
    delete cell.dataset.warZero;
    cell.dataset.face = "date";
    n.textContent = card.added || "—";
    unit.textContent = card.added ? "加入" : "沒有日期";
    when.textContent = c ? `${fmt(c)} 次` : usagePending ? "" : "未使用";
  } else {
    delete cell.dataset.war;
    delete cell.dataset.warZero;
    delete cell.dataset.face;
    n.textContent = c ? fmt(c) : "—";
    unit.textContent = !c && !usagePending ? "未使用" : english && c === 1 ? "use" : "次";
    when.textContent = card.added || "";
  }
  const old = cell.querySelector(".book-rank");
  if (rank) {
    if (!old || old.textContent !== String(rank)) {
      old?.remove();
      const seal = el("span", { class: "book-rank", dataset: { r: String(rank) }, "aria-label": `第 ${rank} 名` }, String(rank));
      cell.querySelector(".card").append(seal);
      cell._stampRank = true;
    }
  } else old?.remove();
  if (card.banned) setCardFlag(cell.querySelector(".card"), { kind: "ban", text: "禁用" });
  else paintMark(cell, card.tag);
  // 自製牌一律列出來（visibleCard）：超過現在分級的蓋章，墨池那邊也抽不到。
  if (card.suit === "custom" && blocked(card, seeRating())) setCardFlag(cell.querySelector(".card"), { kind: "ban", text: "分級擋掉" });
  paintCustom(cell, card.tag);
  const [w, fav, drop] = warOf(card.tag);
  const addedNote = card.added ? `，${dayOf(card.added)} 加入` : "";
  cell
    .querySelector(".card")
    .setAttribute(
      "aria-description",
      isWar()
        ? `印過 ${fmt(w)} 張，收藏 ${fmt(fav)} 張、撤下 ${fmt(drop)} 張${rank ? `，第 ${fmt(rank)} 名` : ""}${addedNote}`
        : c
          ? `用過 ${fmt(c)} 次${rank ? `，第 ${fmt(rank)} 名` : ""}${addedNote}`
          : card.added
            ? `還沒用過，${dayOf(card.added)} 加入`
            : "還沒用過"
    );
}

/* ================= 只畫看得到的那幾排 =================
 * list 是整份排好的牌；畫面上只接 list[winStart..winEnd) 這一段（live），上下各一塊空白（book-pad）撐住高度。
 * 格子固定高（--book-cell-h，第一次畫好量一次，格寬變了再量），所以第 i 張在第 floor(i / cols) 排、
 * 離網格頂端 排數 × rowH，不用一格格量。 */
let cols = 1;
let rowH = 0;
let gapY = 0;
let padY = 0;
let padTop = null;
let padBottom = null;
let tail = null;
let live = [];
let winStart = 0;
let winEnd = 0;
let scrollFrame = 0;
let fillFrame = 0;
let aheadId = 0;
let prepTimer = 0;
// 最後一次捲動的時間：捲動中不預排（buildAhead）。
let scrolledAt = 0;
// 上一次照捲動位置接牌時，畫面頂端那一排的第一張（換寬時捲回它）。
let topIndex = 0;
// 上一次接牌時看得到的排：[第一排, 最後一排的下一排)。還沒量過格高是 null（第一次畫，全當看得到）。
let seenRows = null;
// 正在抓的牌圖（<img>）：到了、失敗、撤掉就拿掉。
// artMiss：最近捲出去還沒到、被撤掉的比例（撤一次往 1 拉兩成，到一張往 0 拉兩成）。
const artBusy = new Set();
let artMiss = 0;
let artSoon = false;
let artSettle = 0;
// 捲的方向（1 往下、-1 往上）、速度（px/ms）：windowNow 每一格量一次。
let scrollDir = 1;
let scrollSpeed = 0;
let lastTop = 0;
let lastTopAt = 0;

/**
 * 卡冊的格寬（book.css 的 .book-grid 改成一排排折行）：跟 grid 的 repeat(auto-fill, minmax(最小, 1fr)) 同一個算法，
 * 能放幾欄就放幾欄、平分剩下的寬。視窗一變就重算，格高跟著重量。
 */
function sizeCells(grid) {
  let lastW = 0;
  const fit = (spot = null) => {
    // 網格的高一直在變（捲動時上下的空白）：寬沒變就不重算。
    if (grid.clientWidth === lastW) return;
    lastW = grid.clientWidth;
    const cs = getComputedStyle(grid);
    const w = grid.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    if (!(w > 0)) return;
    // 換寬之前畫面頂端是第幾張（上一次捲動時記下的；這時版面已經照新寬度排過，現量會量錯）：
    // 換完捲回那張牌所在的那一排，不然排數變了，看到的是別處。
    const anchor = live.length && rowH && topIndex > 0 ? topIndex : -1;
    const min = parseFloat(cs.getPropertyValue("--book-min")) || 104;
    const gap = parseFloat(cs.columnGap) || 0;
    cols = Math.max(1, Math.floor((w + gap) / (min + gap)));
    gapY = parseFloat(cs.rowGap) || 0;
    padY = parseFloat(cs.paddingTop) || 0;
    // 往下取到 0.01px：四捨五入多出一點點，最後一欄就會被擠到下一排。
    const cell = `${Math.floor(((w - gap * (cols - 1)) / cols) * 100) / 100}px`;
    if (grid.style.getPropertyValue("--book-cell-w") !== cell) {
      grid.style.setProperty("--book-cell-w", cell);
      // 牌跟格子一樣寬：字級用的牌寬一起換，不等 ResizeObserver 再讓整片重算一次（cards.js 的 sizeCards）。
      if (grid.dataset.sized === "") grid.style.setProperty("--card-cq", `${parseFloat(cell) / 100}px`);
    }
    // 欄數、格寬變了：格高跟著變。拿畫面上的格子（已經是新寬度）直接重量，捲回剛才那張，再重接這一段。
    // 以前先清掉 rowH 重畫：中間那一下網格只剩前幾排，頁面變短、捲動位置被瀏覽器夾掉，畫面一片空白。
    if (!live.length) {
      grid.style.removeProperty("--book-cell-h");
      rowH = 0;
    } else if (measureRow()) {
      if (spot || anchor >= 0) {
        // 放大或縮窄重排時先撐出新的總高度，避免瀏覽器把捲動位置截在舊頁尾。
        setPad(padTop, Math.floor(winStart / cols));
        setPad(padBottom, Math.ceil(list.length / cols) - Math.ceil(winEnd / cols));
      }
      if (spot) scrollTo({ top: gridTopY() + Math.floor(spot.index / cols) * rowH - spot.y, behavior: "instant" });
      else if (anchor >= 0) scrollTo({ top: gridTopY() + Math.floor(anchor / cols) * rowH, behavior: "instant" });
      layoutWindow(true);
    }
  };
  const key = "mochi.book.scale.v1";
  let scale = "medium";
  try { scale = localStorage.getItem(key) || scale; } catch {}
  const buttons = [...$("book-scale").children];
  if (!buttons.some(b => b.dataset.size === scale)) scale = "medium";
  const applyScale = () => {
    const edge = $("book-tools").getBoundingClientRect().bottom + 8;
    const cell = live.find(c => !c._skel && c.getBoundingClientRect().bottom > edge);
    const index = cell ? list.indexOf(cell._card) : -1;
    const spot = index >= 0 && scrollY > 0 ? { index, y: Math.max(edge, cell.getBoundingClientRect().top) } : null;
    grid.dataset.size = scale;
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.size === scale));
    lastW = 0;
    fit(spot);
  };
  for (const b of buttons) b.onclick = () => {
    if (scale === b.dataset.size) return;
    scale = b.dataset.size;
    try { localStorage.setItem(key, scale); } catch {}
    resizeCardGrid(grid, ":scope > .book-cell:not(.is-skel)", () => ({
      top: $("book-tools").getBoundingClientRect().bottom,
      bottom: innerHeight,
    }), applyScale);
  };
  applyScale();
  if (typeof ResizeObserver === "function") new ResizeObserver(() => fit()).observe(grid);
}

/** 網格內容（第一排）在整頁的哪個高度。 */
const gridTopY = () => $("book-grid").getBoundingClientRect().top + scrollY + padY;

/** 量一排多高：拿現在畫好的格子（不是空位）裡最高的，定成全部格子的高。 */
function measureRow() {
  const grid = $("book-grid");
  const probes = live.filter((n) => !n._skel).slice(0, cols * 2);
  if (!probes.length) return false;
  grid.style.removeProperty("--book-cell-h");
  let h = 0;
  for (const c of probes) h = Math.max(h, c.offsetHeight);
  if (!h) return false;
  grid.style.setProperty("--book-cell-h", `${h}px`);
  rowH = h + gapY;
  return true;
}

/** 現在該畫哪一段：[開始, 結束)，都是整排。 */
function windowNow() {
  if (!list.length) return [0, 0];
  if (!rowH) return [0, Math.min(list.length, cols * 6)];
  const top = scrollY - gridTopY();
  const now = performance.now();
  const dt = now - lastTopAt;
  if (top !== lastTop) scrollDir = top > lastTop ? 1 : -1;
  scrollSpeed = dt > 0 && dt < 250 ? Math.abs(top - lastTop) / dt : 0;
  lastTop = top;
  lastTopAt = now;
  topIndex = Math.max(0, Math.floor(top / rowH)) * cols;
  seenRows = [Math.floor(top / rowH), Math.ceil((top + innerHeight) / rowH)];
  const r0 = Math.max(0, Math.floor((top - innerHeight * BEHIND) / rowH));
  const r1 = Math.max(r0 + 1, Math.ceil((top + innerHeight * (1 + AHEAD)) / rowH));
  return [Math.min(list.length, r0 * cols), Math.min(list.length, r1 * cols)];
}

/** 空白撐住跳過的排數：n 排 = n × rowH（空白本身跟第一排之間還有一個列間距）。0 排就拿掉，不留間距。 */
function setPad(pad, rows) {
  const h = rows > 0 && rowH ? rows * rowH - gapY : 0;
  pad.hidden = !(h > 0);
  pad.style.height = `${Math.max(0, h)}px`;
}

/** 第 i 張牌的格子：做過的直接拿來、重上次數；這一格畫面的時間用完了就先放空位。 */
function nodeAt(i, t0) {
  const card = list[i];
  if (!cells.has(card.tag) && performance.now() - t0 > BUDGET_MS) {
    const s = el("div", { class: "book-cell is-skel", "aria-hidden": "true" });
    s._skel = true;
    return s;
  }
  const cell = cellOf(card);
  // 接上畫面就會排版：之後不必再進預排區（buildAhead）。
  cell._laid = true;
  cell._i = i;
  paintCell(cell, card, rankAt(card, i));
  // 接上畫面的格子（看得到的和下方一屏半）：圖照順序開始抓（layoutWindow 最後的 pumpArt；網路快時就是立刻），
  // 不等捲到眼前（通常閒下來時 buildAhead 已經先抓了）。
  // 接在畫面外的（捲動時頭尾多接的那幾排）：圖在那裡就到了，不必掃光、顯影給沒人看（cards.js 的 quietArt）。
  const row = Math.floor(i / cols);
  if (seenRows && (row < seenRows[0] || row >= seenRows[1])) quietArt(cell);
  return cell;
}

/**
 * parent.replaceChildren(...nodes) 的省事版：已經在對的位置的不動，只拿掉不要的、補上新的、搬動換了位置的。
 * 整段重接（換分級、只看用過的、看群組）以前把留下來的格子整批拔下來再接回去：每一格都要重算樣式、重新排版，
 * 手機（CPU÷4）一次 60～140ms 的長任務，格子其實一樣（2026-11-22 量：只看用過的 36 格全部重接）。
 */
function placeChildren(parent, nodes) {
  const keep = new Set(nodes);
  for (const c of [...parent.childNodes]) if (!keep.has(c)) c.remove();
  let ref = parent.firstChild;
  for (const n of nodes) {
    if (n === ref) {
      ref = ref.nextSibling;
      continue;
    }
    parent.insertBefore(n, ref);
  }
}

/**
 * 照捲動位置接上該畫的那一段。force：整段重接（換排序、換篩選、格寬變了）。
 * 一般捲動只在頭尾加減幾排：留下來的格子不動，不必整片重新算樣式。
 */
function layoutWindow(force = false) {
  const grid = $("book-grid");
  if (!padTop) return;
  const [s, e] = windowNow();
  // 同一段：格子不動，可是捲的速度變了（甩慢下來）可能就輪到圖了。
  if (!force && s === winStart && e === winEnd) return pumpArt();
  const t0 = performance.now();
  if (force || e <= winStart || s >= winEnd) {
    const old = live;
    live = [];
    for (let i = s; i < e; i++) live.push(nodeAt(i, t0));
    placeChildren(grid, [padTop, ...live, padBottom, ...(tail ? [tail] : [])]);
    for (const c of old) if (!c.isConnected) dropArt(c, false);
    // 換排序、換篩選、跳很遠：先前往下預抓、還沒到的也撤掉（index 已經不是那一份 list 的了）。
    for (const img of [...artBusy]) {
      const c = img.closest(".book-cell");
      if (c && !c.isConnected) dropArt(c, false);
    }
  } else {
    for (; winStart < s; winStart++) {
      const c = live.shift();
      c.remove();
      dropArt(c);
    }
    for (; winEnd > e; winEnd--) {
      const c = live.pop();
      c.remove();
      dropArt(c);
    }
    const head = [];
    for (let i = s; i < winStart; i++) head.push(nodeAt(i, t0));
    if (head.length) {
      padTop.after(...head);
      live.unshift(...head);
    }
    const more = [];
    for (let i = winEnd; i < e; i++) more.push(nodeAt(i, t0));
    if (more.length) {
      padBottom.before(...more);
      live.push(...more);
    }
  }
  winStart = s;
  winEnd = e;
  setPad(padTop, Math.floor(s / cols));
  setPad(padBottom, Math.ceil(list.length / cols) - Math.ceil(e / cols));
  // 第一次畫：量好一排多高，照真的捲動位置再接一次。
  if (!rowH && live.length && measureRow()) return layoutWindow(true);
  pumpArt();
  if (live.some((n) => n._skel)) fillSoon();
  else buildAhead();
}

/**
 * 牌面圖開始抓：卡冊的圖先收著（cellOf 的 holdArt），輪到了才放回網址、改成立刻抓。
 * 改的那一下瀏覽器就發出請求（手機上一張零點幾毫秒）：能在閒下來時做（buildAhead）就別等到捲動的那一格。
 * 圖在格子還沒接上時就到了，也不必在捲動中為了圖重排版面。seen：看得到的那一格，跟瀏覽器說先抓它。
 */
function startArt(cell, seen = false) {
  if (cell._art) return;
  cell._art = true;
  const img = cell.querySelector(".card-art > img");
  if (!img) return;
  const resumed = resumeArt(img);
  if (img.loading !== "eager") img.loading = "eager";
  // 本來就在快取裡的當場就好了，不佔名額。
  if (!resumed || (img.complete && img.naturalWidth)) return;
  if (seen) img.fetchPriority = "high";
  artBusy.add(img);
  img.addEventListener("load", artDone);
  img.addEventListener("error", artDone);
}

/** 一張圖到了（或失敗）：記下等了多久，空出名額給下一張。 */
function artDone(e) {
  const img = e.currentTarget;
  img.removeEventListener("load", artDone);
  img.removeEventListener("error", artDone);
  if (!artBusy.delete(img)) return;
  if (e.type === "load") artMiss *= 0.8;
  if (!artSoon) {
    artSoon = true;
    queueMicrotask(() => ((artSoon = false), pumpArt()));
  }
}

/** 格子離開畫面（或預抓的已經用不到）：圖還沒到就撤掉，捲回來再抓。miss：是捲出去的（算進 artMiss）。 */
function dropArt(cell, miss = true) {
  if (cell._art !== true) return;
  const img = cell.querySelector(".card-art > img");
  if (!img || !artBusy.has(img)) return;
  artBusy.delete(img);
  img.removeEventListener("load", artDone);
  img.removeEventListener("error", artDone);
  holdArt(img);
  img.fetchPriority = "auto";
  cell._art = false;
  if (miss) artMiss = artMiss * 0.8 + 0.2;
}

/** 網路慢、又捲得很快（甩）：這時抓的圖還沒到，格子就捲走了，先都不抓。 */
const flinging = () => artMiss > ART_MISS && scrollSpeed > FLING_SPEED && performance.now() - scrolledAt < 100;

/**
 * 輪到誰抓圖：看得到的那幾排全部，再來是往捲的方向多接的那幾排、背後的那幾排（這兩種同時最多 ART_MAX 張）。
 * 甩的時候（flinging）先不抓；停下來之後（watchScroll 的 artSettle）再排一次。
 * 停下來時，看得到的牌如果是在畫面外先接上的（quietArt：到了不顯影、不掃光），圖還沒到就改回會掃光、會顯影。
 */
function pumpArt() {
  if (!live.length || flinging()) return;
  const settled = performance.now() - scrolledAt >= 100;
  const [r0, r1] = seenRows || [0, Infinity];
  const above = [];
  const below = [];
  for (let k = 0; k < live.length; k++) {
    const c = live[k];
    if (c._skel) continue;
    const row = Math.floor((winStart + k) / cols);
    if (row < r0) above.push(c);
    else if (row >= r1) below.push(c);
    else {
      if (!c._art) startArt(c, true);
      if (settled) wakeArt(c);
    }
  }
  const rest = scrollDir > 0 ? below.concat(above.reverse()) : above.reverse().concat(below);
  for (const c of rest) {
    if (artBusy.size >= ART_MAX) break;
    if (!c._art) startArt(c);
  }
}

/** 看得到、圖還沒到、又被標成安靜（quietArt）的牌：改回等的時候掃光、到了顯影（cards.js 的 artImg）。 */
function wakeArt(cell) {
  const img = cell.querySelector(".card-art > img");
  if (!img?._quiet || img.naturalWidth || !artBusy.has(img)) return;
  img._quiet = false;
  delete img.dataset.ready;
}

/** 空位一格畫面換幾張成真的牌（同樣的時間預算），換完為止。 */
function fillSoon() {
  if (fillFrame) return;
  fillFrame = requestAnimationFrame(() => {
    fillFrame = 0;
    const t0 = performance.now();
    for (let k = 0; k < live.length; k++) {
      if (!live[k]._skel) continue;
      if (performance.now() - t0 > BUDGET_MS) break;
      const cell = nodeAt(winStart + k, Infinity);
      live[k].replaceWith(cell);
      live[k] = cell;
    }
    pumpArt();
    if (live.some((n) => n._skel)) fillSoon();
    else buildAhead();
  });
}

// Safari 沒有 requestIdleCallback：隔一下再做，每次給 8ms（要真的倒數，不然 buildAhead 的迴圈停不下來，一次把幾屏的牌全排完）。
const idle =
  typeof requestIdleCallback === "function"
    ? requestIdleCallback
    : (fn) =>
        setTimeout(() => {
          const end = performance.now() + 8;
          fn({ timeRemaining: () => Math.max(0, end - performance.now()) });
        }, 60);
// 閒下來先做好、先排過一次版的範圍：接上畫面的那一段再往下幾屏，最多幾張（電腦一排十幾張，8 屏太多）。
const PREP_SCREENS = 8;
const PREP_MAX = 160;
// 預排一張大概要幾毫秒（量上一批的，下一批照這個決定放幾張，不超過閒置的時間）。
let prepCost = 1;
// 閒置一次最多用幾毫秒就交還（還閒著瀏覽器馬上再叫一次）。卡冊有攔得下來的 touchmove（拖愛心時不讓頁面捲，drag.js），
// 手指放上去要等主執行緒空下來才開始捲：瀏覽器給的空檔最長 50ms，整段用完的話，剛好那時摸螢幕就要多等那麼久。
const SLICE_MS = 12;
let stage = null;

/**
 * 預排區：網格旁邊一塊看不到、點不到、不佔位的地方（book.css 的 .book-stage），牌寬、格高、字級的變數跟網格一樣。
 * 牌名第一次排版最貴（字的整形；同樣 30 格，新字是排過的字的 4～7 倍，手機第一次往下快速捲掉格的大宗），
 * 排過一次瀏覽器就記住了，格子拿出來也還在。所以閒下來時把下方幾屏的格子放進來排一次就拿出來，捲到時接上去跟第二趟一樣快。
 * 不放在網格裡：網格裡好幾處照 tag 找牌、找畫面上第一格，不能多出看不見的格子。
 */
function stageNow() {
  const grid = $("book-grid");
  if (!stage) stage = el("div", { class: "book-stage", "aria-hidden": "true" });
  if (stage.previousElementSibling !== grid) grid.after(stage);
  for (const k of ["--book-cell-w", "--book-cell-h", "--card-cq"]) {
    const v = grid.style.getPropertyValue(k);
    if (stage.style.getPropertyValue(k) !== v) {
      if (v) stage.style.setProperty(k, v);
      else stage.style.removeProperty(k);
    }
  }
  stage.toggleAttribute("data-sized", grid.hasAttribute("data-sized"));
  return stage;
}

/** 閒下來時先把下方幾屏的格子做好、排過一次版（不接上畫面）：捲下去時直接接上，不用當場做、當場排字。 */
/** 閒下來往下預抓（還沒接上的格子）：只在網路跟得上（抓的不多）、也沒在甩的時候。 */
function aheadArt(cell, i) {
  if (cell._art || artBusy.size >= ART_SOFT || flinging()) return;
  cell._i = i;
  startArt(cell);
}

function buildAhead() {
  if (aheadId || !rowH) return;
  aheadId = idle((idleDeadline) => {
    aheadId = 0;
    const until = performance.now() + Math.min(SLICE_MS, idleDeadline.timeRemaining());
    const deadline = { timeRemaining: () => Math.max(0, until - performance.now()) };
    const end = Math.min(list.length, winEnd + Math.min(Math.ceil((innerHeight * PREP_SCREENS) / rowH) * cols, Math.ceil(PREP_MAX / cols) * cols));
    // 正在捲（250ms 內捲過）：只做格子、不排版。這時版面上常有這一格還沒排的新牌，在這裡逼排版會連那些一起排掉，
    // 閒置的空檔只有幾毫秒，一次卻花掉 25ms（手機 4 倍降速），反而卡到下一格。停下來再排。
    const busy = performance.now() - scrolledAt < 250;
    // 圖先抓到接上畫面那一段再往下一屏：捲到時圖已經在了（再往下的只做格子、排版，不抓圖，省流量）。
    const artEnd = Math.min(end, winEnd + Math.ceil(innerHeight / rowH) * cols);
    let i = winEnd;
    while (i < end) {
      // 留 2ms 給瀏覽器。剩下的不夠做一張就等下一次閒下來（最多要 4ms：某一批剛好很慢、量到的時間比一次閒置還長，也不會從此一張都不做）。
      const room = deadline.timeRemaining() - 2;
      if (room < (busy ? 0 : Math.min(prepCost, 4))) return buildAhead();
      // 捲動中：做一張就看一次時間。停著：一批最多一排（照上一批每張的時間），放進預排區排一次版。
      const want = busy ? 1 : Math.max(1, Math.min(cols, Math.floor(room / prepCost)));
      const t0 = performance.now();
      const batch = [];
      for (let made = 0; i < end && made < want; i++) {
        const known = cells.get(list[i].tag);
        // 接在畫面上的、排過的：字已經整形過了，不算在這一批。
        if (known && (known._laid || known.isConnected)) {
          known._laid = true;
          if (i < artEnd) aheadArt(known, i);
          continue;
        }
        made++;
        const cell = cellOf(list[i]);
        if (i < artEnd) aheadArt(cell, i);
        if (!busy) batch.push(cell);
      }
      if (!batch.length) continue;
      const box = stageNow();
      box.append(...batch);
      void box.offsetHeight;
      for (const cell of batch) {
        cell._laid = true;
        cell.remove();
      }
      // 每張的時間（做格子＋排版）。變慢立刻跟上（手機降頻、背景在忙），變快慢慢降：寧可一批少放幾張，也不要超出閒置時間卡到下一格。
      const each = (performance.now() - t0) / batch.length;
      prepCost = Math.max(0.2, each > prepCost ? each : prepCost * 0.7 + each * 0.3);
    }
    // 捲動中只做了格子：停下來再回來排版。
    if (busy) {
      clearTimeout(prepTimer);
      prepTimer = setTimeout(buildAhead, 300);
      return;
    }
    // 下方幾屏的格子做好了：接著把整本牌名的字排一次（這次做不完，下次閒下來接著做）。
    if (!warmGlyphs(deadline)) return buildAhead();
    // 都做完了，再閒下來就先建詞庫索引：第一次打開詳情不必當場建（電腦 60ms、手機 0.25 秒，飛出去的牌會晚一拍）。
    if (!lex && data) idle(() => lexNow());
  });
}

// 牌名的字預熱（warmGlyphs）：哪些字在哪種字級排過了；看的是哪一份 list、從第幾張開始、看了幾張；一個字大概幾毫秒。
const glyphsDone = new Set();
let glyphList = null;
let glyphFrom = 0;
let glyphSeen = 0;
let glyphCost = 0.5;
// 每種（章、--len、兩行與否）的字名實際是幾 px：短的名字不管有幾個章都是 1.12em，同一個字級只排一次（整本 8219 組 → 3022 組）。
// 量一次記住；牌寬（--card-cq）變了全部重量、整份重看。
const glyphPx = new Map();
let glyphCq = null;

/** 預排區裡的一個字名：跟牌上的同一套樣式（.book-cell .card > .card-spine > .card-name）。 */
const glyphNode = (f, text) =>
  el(
    "div",
    { class: "book-cell" },
    el("span", { class: "card" }, el("span", { class: "card-spine", dataset: { marks: f.marks } }, el("span", { class: "card-name", dataset: f.wrap ? { wrap: "" } : {}, style: `--len:${f.size}` }, text)))
  );

function glyphSize(f) {
  const k = `${f.marks}|${f.wrap ? "w" : ""}${f.size}`;
  let px = glyphPx.get(k);
  if (!px) {
    const probe = glyphNode(f, "");
    stageNow().append(probe);
    px = getComputedStyle(probe.querySelector(".card-name")).fontSize;
    probe.remove();
    glyphPx.set(k, px);
  }
  return `${f.wrap ? "w" : ""}${px}|`;
}

/**
 * 整本牌名的字，閒下來時先排一次。
 * 牌名第一次排版貴在「每個字在那個字級第一次直排」，跟是哪張牌、字怎麼排都無關：同樣 30 格沒出現過的牌名，
 * 先把用到的字照字級分組排一次（順序打亂也一樣），接上去就跟排過的一樣快（手機 4 倍降速 68 → 19ms）；
 * 橫排、別的字級排過沒什麼用。預排區（buildAhead）只顧得到下方幾屏，再往下捲又是當場排新字（往下甩六次掉 65 格，預熱後 36）。
 * 幾千張牌名，每種字級不重複的字加起來只有幾千個：照字級分組，每組只放還沒排過的字，放進預排區排一次就拿掉。
 * 從接上畫面那段的下面開始看（捲下去最先碰到），看到底再從頭。英文版書脊是英文，字母就那幾個，不必。
 * 回傳 true＝整份 list 都看過了。
 */
function warmGlyphs(deadline) {
  if (english || !list.length) return true;
  const cq = $("book-grid").style.getPropertyValue("--card-cq");
  if (cq !== glyphCq) {
    glyphCq = cq;
    glyphPx.clear();
    glyphList = null;
  }
  if (glyphList !== list) {
    glyphList = list;
    glyphFrom = winEnd;
    glyphSeen = 0;
  }
  const n = list.length;
  while (glyphSeen < n) {
    // 留 2ms 給瀏覽器；剩下的時間照上一批每個字的時間決定放幾個字（至少 4 個，同 buildAhead 不會卡住不做）。
    const room = deadline.timeRemaining() - 2;
    if (room < Math.min(glyphCost * 4, 4)) return false;
    const want = Math.max(4, Math.floor(room / glyphCost));
    const groups = new Map();
    let chars = 0;
    for (; glyphSeen < n && chars < want; glyphSeen++) {
      // 看一張很快，可是排過的字一多（換篩選、排序後整份重看一遍）一次看幾千張也會超時：每 128 張對一次時間，
      // 不夠排已經挑出來的字就先排這些。
      if (glyphSeen % 128 === 127 && deadline.timeRemaining() - 2 < chars * glyphCost) break;
      const f = spineFace(list[(glyphFrom + glyphSeen) % n]);
      const size = glyphSize(f);
      for (const ch of f.spine) {
        if (glyphsDone.has(size + ch)) continue;
        glyphsDone.add(size + ch);
        let g = groups.get(size);
        if (!g) groups.set(size, (g = { f, text: "" }));
        g.text += ch;
        chars++;
      }
    }
    if (!chars) continue;
    const t0 = performance.now();
    // 一種字級一個字名（用那組第一張牌的章、--len）。
    const nodes = [...groups.values()].map(({ f, text }) => glyphNode(f, text));
    const box = stageNow();
    box.append(...nodes);
    void box.offsetHeight;
    for (const node of nodes) node.remove();
    // 變慢立刻跟上，變快慢慢降（跟 prepCost 一樣）。
    const each = (performance.now() - t0) / chars;
    glyphCost = Math.max(0.02, each > glyphCost ? each : glyphCost * 0.7 + each * 0.3);
  }
  return true;
}

/** 捲動、視窗高度變了：下一格畫面換那一段。 */
function watchScroll() {
  const soon = () => {
    scrolledAt = performance.now();
    if (!scrollFrame) scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      layoutWindow();
    });
    // 停下來：甩的時候沒抓的圖現在抓（看得到的先）。
    clearTimeout(artSettle);
    // 110ms 沒再捲＝停了（手機慢的時候捲動中兩格畫面也可能隔 80ms，再短會在甩到一半時當成停下）。
    artSettle = setTimeout(pumpArt, 110);
  };
  addEventListener("scroll", soon, { passive: true });
  // 只有高度變（手機網址列收起來）才在這裡接；寬度變了交給 sizeCells（要先重量格高），
  // 不然這裡先用舊的格高算一次，記下的頂端那張就錯了。
  let w = innerWidth;
  addEventListener("resize", () => {
    if (innerWidth !== w) return void (w = innerWidth);
    soon();
  }, { passive: true });
}

/** 畫面上的格子重上一次（日期到了、次數變了）。 */
// Keep the collapsed summary and empty-result actions in sync with the actual filters.
function renderFilterSummary(empty) {
  const character = (ui.suit === "chara" && !shelf?.active()) || charaEditing();
  const group = ui.group && (ui.group.startsWith("fam:") ? ui.group.slice(4)
    : groupsBox().querySelector('.group-chip[data-g][aria-pressed="true"]')?.textContent);
  const filters = [
    [ui.suit !== "all" && !shelf?.active() && CARD_SUIT_INFO[ui.suit]?.zh, () => pickSuit("all")],
    [group, () => pickGroup("")],
    [ui.usedOnly && "只看用過的", () => $("book-used").click()],
    [ui.showBanned && "含禁用", () => $("book-banned").click()],
    [character && ui.favOnly && "偏好角色", () => pickFav()],
    [character && ui.charGender && (ui.charGender === "male" ? "男" : "女"), () => pickGender("")],
  ].filter(([label]) => label);
  const summary = $("book-active");
  summary.textContent = [...filters.map(([label]) => t(label)), t(ORDER_ZH[ui.order])].join(" · ");
  summary.title = summary.textContent;
  if (!empty || (!ui.query && !filters.length)) return;
  const actions = el("div", { class: "book-empty-acts" });
  if (ui.query) actions.append(clearSearchButton($("book-q")));
  for (const [label, remove] of filters) {
    actions.append(el("button", { type: "button", class: "btn btn-small", onclick: remove },
      el("span", {}, label), " ×"));
  }
  if (filters.length > 1 || (ui.query && filters.length)) {
    actions.append(el("button", { type: "button", class: "btn btn-small", onclick: () => $("book-reset").click() }, "清除篩選"));
  }
  empty.append(actions);
}

function repaintLive() {
  live.forEach((n, k) => {
    if (!n._skel && n._card) paintCell(n, n._card, rankAt(n._card, winStart + k));
  });
}

/**
 * 依目前的篩選與排序畫牌。
 *   animate：還在畫面上的牌從舊位置滑過去（FLIP），新來的錯開浮上來。
 *   shuffle：換排序的那一下，連移動也錯開一點點，看得出「重新洗過」。
 *   deal：第一次畫（開頁）：交給開版動畫，不另外動。
 */
// 上一次畫牌格時的分級：調低時不做殘影。
let gridRatingShown = null;
function render({ animate = true, shuffle = false, deal = false, resetSearch = false } = {}) {
  const grid = $("book-grid");
  const motion = animate && !reducedMotion();
  // 改之前：畫面上（含上下各一點）的牌在哪。
  const before = new Map();
  if (motion) {
    for (const cell of grid.querySelectorAll(".book-cell:not(.is-skel)")) {
      const r = cell.getBoundingClientRect();
      if (r.bottom > -80 && r.top < innerHeight + 80) before.set(cell.dataset.tag, r);
    }
  }
  // 這次被拿掉的牌淡出（殘影）：留下來的自己滑到新位置，新的淡入；以前拿掉的一格就不見（motion.js ghostOut）。
  // 重新發牌（換花色）：留下來的也會從頭發一次，整片都要殘影，不然那幾張先閃不見才發進來。
  // 分級往下調的那一次不做殘影：擋掉的牌要立刻看不到。
  const rankNow = WORK_RANK[seeRating()] ?? 3;
  const lowered = gridRatingShown != null && rankNow < gridRatingShown;
  gridRatingShown = rankNow;
  const ghost = !motion || lowered ? null : deal ? ghostOut(grid, ".book-cell:not(.is-skel)") : ghostOut(grid, ".book-cell:not(.is-skel)", { key: (n) => n.dataset.tag, onlyGone: true });
  hidePeek();
  settleGrid(grid);
  list = listNow();
  $("book-results").textContent = fmt(list.length);
  $("book-reset").disabled = !filtersOn() && !(shelf?.active() && !shelf.editing());
  if (!$("book-review").hidden) paintReview();
  searchNote($("book-grid"), lastFound, ui.query);
  padTop ||= el("div", { class: "book-pad", "aria-hidden": "true" });
  padBottom ||= el("div", { class: "book-pad", "aria-hidden": "true" });
  tail = list.length ? null : emptyNote();
  renderFilterSummary(tail);
  // 有沒有任何使用紀錄：有的話沒用過的牌才褪色；一筆都沒有就在上面放一行引導。
  const any = Object.values(usage.counts).some((n) => n > 0);
  grid.dataset.any = any ? "true" : "false";
  // 戰績排序看的是日誌，不是使用次數：「還沒有使用紀錄」的引導不出現（沒資料時格子裡自己會說）。
  $("book-hint").hidden = any || usagePending || isWar() || !!ui.query;
  // 搜尋會改變提示列與工具列高度，分頁視窗要按最終位置從第一排開始。
  if (resetSearch) backToTop({ find: !!ui.query });
  layoutWindow(true);
  ghost?.done();
  if (!motion) return;
  if (tail && before.size) cue(tail);
  if (deal) return;
  let entering = 0;
  let moving = 0;
  for (const cell of grid.querySelectorAll(".book-cell:not(.is-skel)")) {
    const r = cell.getBoundingClientRect();
    if (r.top > innerHeight + 40) break;
    if (r.bottom < -40) continue;
    const was = before.get(cell.dataset.tag);
    filterCard(cell, was, r, was ? moving++ : entering++, shuffle);
  }
  // 名次章新蓋上去的那一下：跟池子裡蓋章同一個手感。
  for (const cell of grid.querySelectorAll(".book-cell")) {
    if (!cell._stampRank) continue;
    cell._stampRank = false;
    const seal = cell.querySelector(".book-rank");
    seal?.animate(
      [{ transform: "scale(1.8) rotate(-18deg)", opacity: 0 }, { transform: "scale(0.92) rotate(-8deg)", opacity: 1, offset: 0.7 }, { transform: "rotate(-8deg)", opacity: 1 }],
      { duration: DUR.medium, delay: DUR.short, easing: css(CURVE.out), fill: "backwards" }
    );
  }
  if (shuffle && moving + entering > 3) sfx.deal(Math.min(6, 2 + Math.round((moving + entering) / 10)));
}

/** 前三名蓋章：只在「多到少」、而且真的用過的時候。看全部花色時是總名次，選了花色是花色裡的名次。 */
function rankAt(card, i) {
  if (isWar()) return i < 3 && warScore(card.tag) > 0 ? i + 1 : 0;
  return ui.order === "desc" && i < 3 && countOf(card.tag) > 0 ? i + 1 : 0;
}

function emptyNote() {
  if (ui.suit === "custom" && !lib.cards.some((c) => c.suit === "custom")) {
    // 伺服器剛重開、斷線：是讀不到，不是還沒有。讀到了 onCustomChange 會重畫（custom-cards.js 隔幾秒自己再試）。
    if (customFailed())
      return el(
        "div",
        { class: "book-empty" },
        el("b", {}, "讀不到自製牌"),
        el("span", {}, "網路斷了，或伺服器沒開。讀到了就會自己出現。"),
        el("div", { class: "book-empty-acts" }, el("button", { class: "btn btn-small btn-primary", type: "button", onclick: (e) => { const b = e.currentTarget; b.disabled = true; loadCustom().then(() => (b.disabled = false)); } }, "重試"))
      );
    return el(
      "div",
      { class: "book-empty" },
      el("b", {}, "還沒有自製牌"),
      el("span", {}, "把常用的幾張牌（可以調權重）加上詞庫沒有的字，包成一張自己的牌；墨池、疊印台放進去就是那幾張。"),
      el("div", { class: "book-empty-acts" }, el("button", { class: "btn btn-small btn-primary", type: "button", onclick: () => openEditor(null, null) }, "新增自製牌"), el("button", { class: "btn btn-small", type: "button", onclick: pasteShare }, "貼上分享碼"))
    );
  }
  // 只看偏好：一個都還沒挑、或這一類（性別、作品）裡沒有挑過的。
  if (ui.suit === "chara" && ui.favOnly && !shelf?.active() && !ui.query) {
    const { title, detail } = favOnlyEmpty(favCount());
    return el(
      "div",
      { class: "book-empty" },
      el("b", {}, title),
      el("span", {}, detail),
      el("div", { class: "book-empty-acts" }, el("button", { class: "btn btn-small", type: "button", onclick: (e) => pickFav(e.currentTarget) }, "看全部角色"))
    );
  }
  if (isWar()) {
    const total = war?.total || 0;
    return el(
      "div",
      { class: "book-empty" },
      el("b", {}, war?.failed ? "讀不到出圖日誌" : total ? "這一區還排不出來" : "出圖日誌還是空的"),
      el(
        "span",
        {},
        war?.failed
          ? "伺服器沒開、或還是舊版（重開一次伺服器）。"
          : total
            ? `一張牌要在 ${WAR_MIN} 張以上印好的圖裡出現過才排：換個花色、清掉搜尋，或多印幾張、收藏喜歡的、撤下不要的。`
            : "從現在起，墨池、疊印台印好的每一張都會記下來；收藏喜歡的、撤下不要的，這裡就排得出哪些牌常出好圖。"
      )
    );
  }
  const any = Object.keys(usage.counts).length;
  // 搜得到、只是被分級擋住：以前只說「沒有符合的牌」，看起來像詞庫裡沒有這張。
  const q = ui.query.toLowerCase();
  const hidden = q ? lib.cards.filter((c) => !c.banned && blocked(c, seeRating()) && cardMatches(c, q)) : [];
  const bannedHits = q && !ui.showBanned ? lib.cards.filter((c) => c.banned && cardMatches(c, q)) : [];
  // 整本找得到、只是被花色、小分類、性別、「只看用過的」篩掉：說在哪一格，給「看全部」（搜尋字留著）。
  // 以前只寫「沒有符合的牌」，看起來像詞庫裡沒有這張。別的花色看得到的優先講（不然一張露骨的和服敞開，
  // 就說「kimono 在全年齡看不到」，明明服裝裡一整排和服）。
  const elsewhere = q && !shelf?.active() ? lib.cards.filter((c) => visibleCard(c) && cardMatches(c, q)) : [];
  if (elsewhere.length) {
    const first = elsewhere[0];
    return el(
      "div",
      { class: "book-empty" },
      el("b", {}, `「${first.zh || first.tag}」在「${CARD_SUIT_INFO[first.suit]?.zh || first.suit}」裡`),
      el("span", {}, "在目前篩選條件下找不到這張牌"),
      el("div", { class: "book-empty-acts" }, el("button", { class: "btn btn-small", type: "button", onclick: showAllKeepQuery }, "看全部"))
    );
  }
  if (!hidden.length && bannedHits.length) {
    const first = bannedHits[0];
    return el(
      "div",
      { class: "book-empty" },
      el("b", {}, bannedHits.length > 1 ? `一共 ${bannedHits.length} 張禁用角色被藏著` : `「${first.zh}」是禁用角色`),
      el("span", {}, "打開「含禁用」才看得到。"),
      el("div", { class: "book-empty-acts" }, el("button", { class: "btn btn-small", type: "button", onclick: () => $("book-banned")?.click() }, "含禁用"))
    );
  }
  if (hidden.length) {
    const need = ["sensitive", "questionable", "explicit"].find((r) => hidden.some((c) => !ratingBlocked(c.item, r))) || "explicit";
    const first = hidden[0];
    return el(
      "div",
      { class: "book-empty" },
      el("b", {}, `「${first.zh || first.tag}」在${RATING_LABEL[rating]}看不到`),
      el(
        "span",
        {},
        // 色情已經是最高一級，不說「色情以上」。
        hidden.length > 1
          ? `一共 ${hidden.length} 張搜得到的被擋住；${need === "explicit" ? `${RATING_LABEL[need]}才有` : `${RATING_LABEL[need]}以上才有`}，或打開分級左邊的「不限制」。`
          : `${need === "explicit" ? `${RATING_LABEL[need]}才有` : `${RATING_LABEL[need]}以上才有`}，或打開分級左邊的「不限制」。`
      ),
      el(
        "div",
        { class: "book-empty-acts" },
        el("button", { class: "btn btn-small", type: "button", onclick: () => $("rating")?.querySelector(`[data-v="${need}"]`)?.click() }, `切到${RATING_LABEL[need]}`),
        el("button", { class: "btn btn-small btn-ghost", type: "button", onclick: () => $("rating-free")?.click() }, "打開不限制")
      )
    );
  }
  return el(
    "div",
    { class: "book-empty" },
    el("b", {}, ui.usedOnly && !any ? usagePending ? USE_WAIT : (usage.unreachable ? "讀不到使用紀錄" : "還沒有使用紀錄") : "沒有符合的牌"),
    el(
      "span",
      {},
      ui.usedOnly && !any
        ? usagePending
          ? "伺服器還沒回，讀到就會自己出現。"
          : usage.unreachable
          ? "伺服器沒開，或連不到主機。紀錄都還在伺服器上，連上之後就會出來。"
          : "去墨池抽幾張、或在疊印台付印一張，用到的牌就會記在這裡。"
        : q ? "試試其他關鍵字" : "在目前篩選條件下找不到這張牌"
    ),
    ui.usedOnly && !any && !usagePending ? el("a", { class: "btn btn-small", href: "./" }, "去墨池") : null
  );
}

/* ================= 回來時停在剛才看的地方 =================
 * 從墨池、疊印台切回卡冊以前一律回到第一張，捲很深的話得重新找。離開時記下畫面最上面那張牌
 * （不是捲軸位置：使用次數一變排序會挪，跟著牌走比較準）和它離頂端多遠；回來時篩選、排序都
 * 一樣、半小時內，就把牌畫到那一張、捲回去。分頁自己一份（sessionStorage）。 */
const SPOT_KEY = "mochi.book.spot.v1";
const SPOT_TTL = 30 * 60 * 1000;
const spotSig = () => JSON.stringify([ui.suit, ui.group, ui.order, ui.usedOnly, ui.showBanned, ui.query, seeRating(), ui.favOnly]);

function saveSpot() {
  // 手機的頂欄不黏，捲下去就離開畫面（底緣變負的）：最少從畫面頂端算。
  const mast = Math.max(0, document.querySelector(".mast")?.getBoundingClientRect().bottom || 0);
  const tools = $("book-tools");
  const under = getComputedStyle(tools).position === "sticky" ? tools.getBoundingClientRect().bottom : mast;
  // 最上面那張「看得到」的牌：底緣在頂欄（電腦是黏住的工具列）下面的第一張。
  const cell = [...$("book-grid").querySelectorAll(".book-cell:not(.is-skel)")].find((c) => c.getBoundingClientRect().bottom > under + 8);
  try {
    if (!cell || scrollY < 80) return sessionStorage.removeItem(SPOT_KEY);
    sessionStorage.setItem(SPOT_KEY, JSON.stringify({ tag: cell.dataset.tag, top: cell.getBoundingClientRect().top, sig: spotSig(), at: Date.now() }));
  } catch {
    /* 存不了就算了：回來從第一張看 */
  }
}

function restoreSpot() {
  let spot = null;
  try {
    spot = JSON.parse(sessionStorage.getItem(SPOT_KEY) || "null");
  } catch {
    return;
  }
  if (!spot || spot.sig !== spotSig() || Date.now() - spot.at > SPOT_TTL) return;
  const i = list.findIndex((c) => c.tag === spot.tag);
  if (i < 0 || !rowH) return;
  // 那張牌在第幾排就直接算得出來：捲過去，再接上那一段。
  scrollTo({ top: gridTopY() + Math.floor(i / cols) * rowH - spot.top, behavior: "instant" });
  layoutWindow();
}



function peekInfo(node) {
  const card = lib.byTag.get(node.dataset.tag);
  if (!card) return null;
  const c = countOf(card.tag);
  const facts = cardFacts(card, lexNow(), data).filter(([k]) => k !== "分級");
  if (!card.custom) facts.unshift(["加入", card.added ? dayOf(card.added) : "沒有日期"]);
  if (card.banned) facts.unshift(["禁用", banReason(card)]);
  facts.unshift(["用過", c ? `${fmt(c)} 次・最近 ${ago(lastOf(card.tag))}` : "還沒用過"]);
  return {
    zh: card.zh,
    tag: card.tag,
    glyph: CARD_SUIT_INFO[card.suit].glyph,
    seal: card.seal,
    sealTitle: card.groupZh,
    suitColor: `var(--suit-${card.suit})`,
    art: card.banned ? null : assets.art(card.tag),
    rating: card.rating,
    facts: facts.slice(0, 5),
  };
}

/* ================= 自製牌 ================= */

/** 打開編輯面板。card：要改的那張（null＝新的）；start：先填好的內容（成品、牌組、分享碼帶來的）。 */
function openEditor(card, start) {
  openCustomEditor({
    card,
    start,
    lib,
    lex: lexNow(),
    assets,
    data,
    renamed: data.renamed || {},
    onSaved: (c) => {
      // 做好多半是要馬上用：提示上給「帶去墨池」（放進合成池、切過去）。
      const tag = "custom:" + c.id;
      const go = () => addToPool([tag]);
      toast(card ? `「${c.name}」存好了` : `「${c.name}」做好了：墨池、疊印台的字盒「自製」裡找得到`, { action: { label: "加入合成池", run: go } });
      if (ui.suit !== "custom") pickSuit("custom");
      // 面板收起來之後，那張牌在格子裡「蓋」下去（捲到看得到的地方）。
      setTimeout(() => stampCard(tag), reducedMotion() ? 0 : DUR.medium);
    },
  });
}

/** 一張牌在卡冊格子裡蓋章落下：從上面一點、稍大、斜一點壓下來，回彈一下，蓋章聲。 */
function stampCard(tag) {
  const node = $("book-grid").querySelector(`.card[data-tag="${CSS.escape(tag)}"]`);
  if (!node) return;
  node.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
  sfx.stamp?.();
  if (reducedMotion()) return;
  node.animate(
    [
      { transform: "translateY(-18px) scale(1.16) rotate(-5deg)", opacity: 0, filter: "drop-shadow(0 18px 18px var(--color-shade))" },
      { transform: "translateY(2px) scale(0.97) rotate(0.6deg)", opacity: 1, filter: "drop-shadow(0 2px 3px var(--color-shade))", offset: 0.62 },
      { transform: "none", opacity: 1, filter: "none" },
    ],
    { duration: DUR.xl, easing: css(CURVE.settle) }
  );
}

/** 分享碼 → 打開編輯面板給人看過再存。讀不懂就說原因、回 false。 */
function openShareCode(text) {
  let got;
  try {
    got = readShareCode(text);
  } catch (err) {
    toast(String(err.message || err));
    return false;
  }
  // 分享碼裡的牌照樣走一次拆提示詞：詞庫沒有的變成詞庫外、封鎖的拿掉。
  const start = startFromPrompt([...got.members.map((m) => (m.w !== 1 ? `(${m.tag}:${m.w})` : m.tag)), ...got.extra.map((x) => (x.w !== 1 ? `(${x.text}:${x.w})` : x.text))].join(", "), { lib, renamed: data.renamed || {}, rating: got.rating, name: got.name });
  openEditor(null, start);
  return true;
}

/**
 * 貼上分享碼。剪貼簿一下子就讀到碼（電腦上常見）：跟以前一樣直接打開編輯面板，不多按一次。
 * 讀不到、要問權限、讀到的不是碼（手機上常見）：打開頁面上的輸入框讓人自己貼。以前用 prompt()，
 * 手機上等剪貼簿回來時手勢已經結束，prompt 常常不出來，按了像沒反應（2026-11-20 第六輪檢查）。
 * 剪貼簿晚一點才回來、使用者還沒打字，就把碼填進輸入框。
 */
async function pasteShare() {
  const read = Promise.resolve()
    // 沒有 clipboard（http 開的手機）會丟錯，接到下面的 catch，當成讀不到。
    .then(() => navigator.clipboard.readText())
    .catch(() => "");
  const quick = await Promise.race([read, new Promise((r) => setTimeout(() => r(null), 300))]);
  if (quick && /mochi-card:/.test(quick)) {
    openShareCode(quick);
    return;
  }
  const hint = "把分享碼貼在這裡（mochi-card: 開頭）";
  const input = el("textarea", { class: "cce-paste", rows: "4", spellcheck: "false", placeholder: hint, "aria-label": hint });
  const submit = () => {
    const text = input.value.trim();
    if (!text) return;
    if (openShareCode(text)) sheet.close();
  };
  const go = el("button", { class: "btn btn-primary", type: "button", onclick: submit }, "貼上");
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit();
    }
  });
  // 按下當下就開。等剪貼簿（會失敗、會問權限）再 prompt，手機上那一下手勢已經沒了。
  const sheet = openSheet(t("貼上分享碼"), el("div", {}, input), { foot: [go] });
  const focusInput = () => {
    if (input.isConnected) input.focus({ preventScroll: true });
  };
  // openSheet 會在兩格之後把焦點放上主鈕。再排一次，焦點才留在輸入框。
  requestAnimationFrame(() => requestAnimationFrame(focusInput));
  read.then((text) => {
    if (!input.isConnected || input.value || !/mochi-card:/.test(text || "")) return;
    input.value = String(text).trim();
  });
}

/** 自製牌的詳情：卡面、裡面的牌、送去生圖的那段；編輯、複製分享碼、刪除（可復原）。 */
function openCustomCard(card, srcNode) {
  sfx.tap?.();
  const c = card.custom;
  const art = assets.art(card.tag);
  const zh = (tag) => lib.byTag.get(tag)?.zh || tag;
  const members = el(
    "div",
    { class: "cc-members" },
    c.members.map((m) => {
      const mc = lib.byTag.get(m.tag);
      return el("span", { class: "cc-member", style: mc ? `--suit: var(--suit-${mc.suit})` : "" }, zh(m.tag), m.w !== 1 ? el("small", {}, ` ×${m.w}`) : null);
    }),
    c.extra.map((x) => el("span", { class: "cc-member is-extra", dataset: { noI18n: "" } }, x.text, x.w !== 1 ? el("small", {}, ` ×${x.w}`) : null))
  );
  const sheet = openSheet(
    c.name,
    el(
      "div",
      { class: "detail book-detail" },
      art ? el("div", { class: "detail-art" }, el("img", { src: art, alt: c.name })) : cardNode(card, assets, { tagName: "div" }),
      el(
        "div",
        {},
        el("p", { class: "tag-en" }, `自製・${RATING_NAME[c.rating]}・${c.members.length} 張牌${c.extra.length ? `・詞庫外 ${c.extra.length} 個` : ""}`),
        members,
        el("dl", {}, el("dt", {}, "填入"), el("dd", { class: "cc-fill", dataset: { noI18n: "" } }, fillText(c)), c.face?.seed != null ? [el("dt", {}, "卡面種子"), el("dd", {}, String(c.face.seed))] : null),
        el("p", { class: "cc-how" }, "墨池、疊印台放進去，就是裡面這幾張牌（照樣補其他段、照樣檢查互斥）；詞庫外的字接在提示詞裡。")
      )
    ),
    {
      translateTitle: false,
      foot: [
        el(
          "button",
          {
            class: "btn btn-ghost",
            type: "button",
            onclick: async () => {
              const gone = await deleteCustom(c.id).catch((err) => (toast(String(err.message || err)), null));
              if (!gone) return;
              sheet.close();
              if (hand?.has(card.tag)) hand.remove(card.tag, { quiet: true });
              undoToast(`「${c.name}」刪掉了`, () => saveCustom({ ...gone, restore: true }), { key: "Z" });
            },
          },
          "刪除"
        ),
        el(
          "button",
          {
            class: "btn",
            type: "button",
            title: "一行文字，貼到 Discord 給別人；對方在卡冊「自製」按「貼上分享碼」就拿到同一張",
            onclick: async () => {
              const ok = await copyText(shareCode(c));
              if (ok) toast("分享碼複製好了：貼給別人，對方在卡冊「自製」按「貼上分享碼」");
              else prompt(t("複製這段分享碼"), shareCode(c));
            },
          },
          "複製分享碼"
        ),
        el(
          "button",
          {
            class: "btn",
            type: "button",
            title: "長期常用的牌放進偏好卡牌（墨池底下那排）",
            onclick: (e) => {
              const had = hand.has(card.tag);
              if (had) hand.remove(card.tag, { quiet: true });
              else hand.add(card.tag, srcNode?.getBoundingClientRect() || null);
              e.currentTarget.textContent = hand.has(card.tag) ? "從偏好卡牌拿掉" : "加進偏好卡牌";
            },
          },
          hand?.has(card.tag) ? "從偏好卡牌拿掉" : "加進偏好卡牌"
        ),
        el("button", { class: "btn btn-primary", type: "button", onclick: () => (sheet.close(), openEditor(customOf(card.tag) || c, null)) }, "編輯"),
      ],
    }
  );
  flyToDetail(srcNode, sheet.sheet || document.querySelector(".overlay:last-of-type .sheet"));
}

/* ================= 單張牌的詳情 ================= */

function rankIn(card, cards) {
  const c = countOf(card.tag);
  if (!c) return 0;
  return cards.filter((x) => countOf(x.tag) > c).length + 1;
}

// 加入日（2026-09-06）照「最近一次」那一行的寫法（2026/9/6、9/6/2026）：同一張表裡兩種日期格式。
// 只用在詳情、滑過的小卡；卡冊格子上的短日期照舊。
const dayOf = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`).toLocaleDateString(dateLocale, { timeZone: "UTC" }) : iso);

function ago(ms) {
  if (!ms) return "還沒用過";
  const d = Date.now() - ms;
  const m = Math.round(d / 60000);
  if (m < 1) return "剛剛";
  if (m < 60) return `${m} 分鐘前`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} 小時前`;
  const days = Math.round(h / 24);
  if (days < 31) return `${days} 天前`;
  return new Date(ms).toLocaleDateString(dateLocale);
}

// into：同一個詳情視窗換成這張（從相關的牌點進來、或麵包屑回去）；trail：這個視窗之前看過的牌（舊→新）。
/** 詳情裡跟使用次數有關的那幾格。次數晚到、或別台剛用了這張牌，照這份原地換掉（refreshDetailUse）。 */
function useFacts(card) {
  const c = countOf(card.tag);
  const mine = usage.mine[card.tag] || 0;
  const wait = usagePending && !c;
  const pool = lib.cards.filter(drawable);
  const top = c && sumShown.total ? Math.max(...pool.map((x) => countOf(x.tag)), 1) : 0;
  return {
    c,
    share: top ? Math.min(1, c / top) : 0,
    say: wait ? USE_WAIT : !c ? "還沒進過任何一張圖" : english && c === 1 ? "image used this card" : "張圖用過它",
    rank: wait ? "—" : c ? `全部第 ${fmt(rankIn(card, pool))} 名・${CARD_SUIT_INFO[card.suit].zh}第 ${fmt(rankIn(card, pool.filter((x) => x.suit === card.suit)))} 名` : "還沒上榜",
    mine: wait ? "—" : `${mine} 次`,
    auto: wait ? "—" : `${Math.max(0, c - mine)} 次`,
    last: wait ? "—" : ago(usage.last[card.tag] || 0),
  };
}

/** 詳情開著時次數變了：只換有變的那幾格，視窗不重畫、不重播進場。 */
function refreshDetailUse() {
  for (const box of document.querySelectorAll(".book-big[data-use-of]")) {
    const card = lib.byTag.get(box.dataset.useOf);
    if (!card) continue;
    const f = useFacts(card);
    for (const node of box.parentElement.querySelectorAll("[data-use]")) {
      const text = f[node.dataset.use];
      if (text == null || node.textContent === t(text)) continue;
      node.textContent = text;
      swapIn(node, `use:${text}`, { firstToo: true });
    }
    const was = Number(box.dataset.n) || 0;
    if (was === f.c) continue;
    box.dataset.n = f.c;
    box.style.setProperty("--share", f.share);
    const big = box.querySelector(".book-big-n");
    if (f.c && !was) countUp(big, f.c);
    else (big.textContent = f.c ? fmt(f.c) : "—"), cue(big);
    const bar = box.querySelector(".book-bar-fill");
    if (f.c && !bar) box.append(el("i", { class: "book-bar-fill", "aria-hidden": "true" }));
    else if (!f.c) bar?.remove();
  }
}

function openCard(card, srcNode, { into = null, trail = [] } = {}) {
  if (card.custom) return openCustomCard(card, srcNode);
  // 牌飛進詳情：先趁來源還在畫面上量好（同一個視窗換牌時，被點的小牌會跟著舊內容拿掉）。
  // 關詳情時縮回來源：從卡冊格子點開的，格子重畫過就找同一張牌現在的那一格。
  const fromGrid = !into && !!srcNode?.closest?.(".book-cell");
  const flight = detailFlight(srcNode, { back: fromGrid ? () => (cells.get(card.tag)?.isConnected ? cells.get(card.tag).querySelector(".card") : null) : null });
  const show = into ? (title, body, opts) => swapSheet(into, title, body, opts.foot) : openSheet;
  const nameOf = (t) => (english ? String(t).replace(/_/g, " ") : lib.byTag.get(t)?.zh || t);
  const goTo = (next, nextTrail, node) => {
    const item = lib.byTag.get(next);
    if (item) openCard(item, node, { into: sheet, trail: trailTo(next, nextTrail) });
  };
  // 翻開一張牌：跟墨池開詳情同一個聲音。
  sfx.tap?.();
  const use = useFacts(card);
  const c = use.c;
  const art = card.banned ? null : assets.art(card.tag);
  const detailImg = art ? el("img", { src: art, alt: card.zh }) : null;
  const big = el("b", { class: "book-big-n" }, c ? "0" : "—");
  const stats = el(
    "dl",
    { class: "book-stats" },
    el("dt", {}, "名次"),
    el("dd", { dataset: { use: "rank" } }, use.rank),
    el("dt", {}, "你親手放"),
    el("dd", { dataset: { use: "mine" } }, use.mine),
    el("dt", {}, "引擎補的"),
    el("dd", { dataset: { use: "auto" } }, use.auto),
    el("dt", {}, "最近一次"),
    el("dd", { dataset: { use: "last" } }, use.last),
    el("dt", {}, "加入"),
    // 標著牌名：加入日晚到（網址 #card= 直接開詳情時還沒讀到）就補上，不留著「沒有日期」。
    el("dd", { dataset: { addedOf: card.tag } }, card.added ? dayOf(card.added) : "沒有日期"),
    card.banned ? el("dt", {}, "禁用") : null,
    card.banned ? el("dd", {}, banReason(card)) : null,
    el("dt", {}, "戰績"),
    el("dd", { class: "book-war", dataset: { warOf: card.tag } }, warText(card.tag))
  );
  const works = worksOf(card);
  const sheet = show(
    card.zh,
    el(
      "div",
      { class: "detail book-detail" },
      // 從相關的牌一路點下來：「← 制服 › 水手服 › 這張」，點哪張回哪張，全在同一個視窗裡。
      relatedTrail(trail, card.tag, { nameOf, go: (i) => goTo(trail[i], trail.slice(0, i)) }),
      detailImg ? el("div", { class: "detail-art" }, detailImg) : cardNode(card, assets, { tagName: "div" }),
      el(
        "div",
        {},
        // 英文版的標題就是 tag：不再印一次。旁邊兩顆 Danbooru：看圖照現在的分級篩，禁用的牌只看全年齡。
        el(
          "div",
          { class: "tag-line" },
          english ? null : el("p", { class: "tag-en" }, card.tag),
          card.suit === "custom" ? null : danbooruLinks(card.tag, { rating: seeRating(), safe: !!card.banned }),
          card.banned ? null : tagMapButton(() => openCardMap(card.tag, { sheet, trail, goTo, nameOf, from: sheet?.sheet?.querySelector(".detail-art, .detail > .card") }))
        ),
        el(
          "div",
          { class: "book-big", style: `--share: ${use.share}`, dataset: { useOf: card.tag, n: String(c) } },
          big,
          el("span", { dataset: { use: "say" } }, use.say),
          // 跟用最多的那張比的長條：一眼看出它算常用還是冷門。
          c ? el("i", { class: "book-bar-fill", "aria-hidden": "true" }) : null
        ),
        stats,
        // 卡片群組：這張牌那一段的群組，點了加入／拿掉（book-groups.js）。
        shelf?.detailRow(card),
        el("dl", {}, cardFacts(card, lexNow(), data).map(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])),
        card.banned ? el("p", { class: "book-ban-note" }, "這張是禁用角色，不能帶去墨池，也不能加進偏好卡牌。") : null
      ),
      works
    ),
    {
      foot: card.banned ? [] : [
        el(
          "button",
          {
            class: "btn btn-primary",
            type: "button",
            onclick: (e) => addToPool([card.tag], e.currentTarget),
          },
          "加入合成池"
        ),
        el(
          "button",
          {
            class: "btn",
            type: "button",
            title: "長期常用的牌放進偏好卡牌（墨池底下那排）",
            onclick: (e) => {
              const had = hand.has(card.tag);
              if (had) hand.remove(card.tag, { quiet: true });
              else hand.add(card.tag, srcNode?.getBoundingClientRect() || null);
              e.currentTarget.textContent = hand.has(card.tag) ? "從偏好卡牌拿掉" : "加進偏好卡牌";
            },
          },
          hand.has(card.tag) ? "從偏好卡牌拿掉" : "加進偏好卡牌"
        ),
        el("button", { class: "btn btn-ghost", type: "button", title: "看、改這張牌卡面的正負面提示詞；改了就重烤", onclick: () => openCardPrompt(card, detailImg) }, "提示詞"),
      ],
    }
  );
  // 相關的牌在說明下面、「用它做過的圖」上面。沒有資料就整區不出現。＋照卡冊自己的送去墨池。
  mountRelated(sheet.sheet.querySelector(".detail"), {
    tag: card.tag,
    before: works,
    assets,
    context: () => ({
      card: (name) => lib.byTag.get(name),
      hardBanned: HARD_BANNED,
      characterBan: data?.characterBan || [],
      trash: () => S.loadBans(),
      ratingBlocked: (item) => blocked(item, seeRating()),
      custom: (item) => !!(item.custom || item.suit === "custom"),
    }),
    flag: (item) => (inSend(item.tag) ? { kind: "send", text: "送墨池" } : null),
    pressed: (item) => inSend(item.tag),
    addLabel: (item) => (inSend(item.tag) ? `不送了，拿回來：${item.zh}` : `送去墨池合成池：${item.zh}`),
    onAdd: (item, node) => toggleSend(item, node),
    onOpen: (item, node) => goTo(item.tag, [...trail, card.tag], node),
  });
  if (sheet.sheet) flight?.(sheet.sheet);
  if (c) countUp(big, c);
}

/**
 * 詳情攤開成牌系（tagmap-view.js，用到才載）。卡冊的＋跟相關的牌一樣是「送去墨池」；
 * 會擠掉誰照墨池現在的合成池加上送過去的牌算（跟 reviewBookAddition 同一套放牌選項）。
 */
function bookPinOpts() {
  const settings = sanitizeSettings(S.loadSettings() || FIRST_RUN_SETTINGS, data);
  return { eraMix: settings.eraMix, keepMutex: settings.pinMutex === false, companions: settings.pinCompanions !== false };
}

function openCardMap(tag, { sheet, trail, goTo, nameOf, from }) {
  const inMochi = () => new Set(S.peekTab(S.TAB_POOL)?.tags || []);
  import("./tagmap-view.js")
    .then((m) =>
      m.openTagMap({
        tag,
        lex: lexNow(),
        data,
        assets,
        from,
        trail,
        context: () => ({
          card: (name) => lib.byTag.get(name),
          hardBanned: HARD_BANNED,
          characterBan: data?.characterBan || [],
          trash: () => S.loadBans(),
          ratingBlocked: (item) => blocked(item, seeRating()),
          custom: (item) => !!(item.custom || item.suit === "custom"),
        }),
        pool: () => new Set([...inMochi(), ...sending]),
        tray: () => [...sending],
        trayName: "送去墨池",
        bans: () => new Set(S.loadBans()),
        pinOpts: bookPinOpts,
        nameOf,
        flag: (item) => (inSend(item.tag) ? { kind: "send", text: "送墨池" } : inMochi().has(item.tag) ? { kind: "pool", text: "池中" } : null),
        pressed: (item) => inSend(item.tag),
        addLabel: (item) => (inSend(item.tag) ? `不送了，拿回來：${item.zh}` : `送去墨池合成池：${item.zh}`),
        // 卡冊自己的「飛到頂欄墨池」被牌系蓋住，不給來源（只跳數字）；牌系自己飛進托盤。
        onAdd: (item) => toggleSend(item, null, null),
        onClose: ({ tag: last, trail: path }) => {
          if (last !== tag && sheet?.sheet?.isConnected) goTo(last, path);
        },
      })
    )
    .catch((err) => toast(friendlyError(err)));
}

/* ---------- 卡面提示詞（card_art_custom.py、/api/card-art/*） ---------- */

const cleanPrompt = (s) =>
  String(s || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
    .join(", ");

const BAKE_TEXT = {
  saved: "存下了。下次烘焙卡面時（開墨池的第一次準備）會照這段提示詞烤。",
  queued: "排隊中…別的卡面正在烤，輪到它就烤。",
  baking: "烤卡面中…大約 6 秒。",
  done: "烤好了，卡面換成新的。",
  comfy_down: "ComfyUI 沒開，先存著；下次開墨池時會照這段提示詞烤。",
  failed: "烤失敗了，提示詞有存下來，可以再按一次存下並重烤。",
};

/** 卡面換新：重新讀卡面清單，這一格重做，畫面上的牌跟著換。回傳新的大圖網址。 */
async function refreshArt(tag) {
  const m = await fetch(`cards/manifest.json?r=${Date.now()}`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  if (!m) return null;
  // 自製牌的圖要包回去（跟開頁同一行）：以前重烤一張之後，自製牌的卡面全變成字牌。
  assets = withCustomArt(createAssets(m));
  cells.delete(tag);
  render({ animate: false });
  return assets.art(tag);
}

/** 一張牌的卡面提示詞：看現在的正負面提示詞，按「修改」改，存下就馬上重烤；也可以恢復預設。 */
async function openCardPrompt(card, detailImg) {
  sfx.tap?.();
  let info;
  try {
    const r = await fetch(`/api/card-art/prompt?${new URLSearchParams({ tag: card.tag })}`, { cache: "no-store" });
    if (r.status === 404) return toast("這張牌沒有卡面（純字牌），沒有提示詞可以改。");
    if (!r.ok) throw new Error(String(r.status));
    info = await r.json();
  } catch (err) {
    return toast(`提示詞讀不到：${friendlyError(err)}`);
  }
  const pos = el("textarea", { class: "art-prompt-text", rows: 6, readonly: true, spellcheck: false, "aria-label": "正面提示詞" });
  const neg = el("textarea", { class: "art-prompt-text", rows: 3, readonly: true, spellcheck: false, "aria-label": "負面提示詞" });
  const from = el("span", { class: "art-prompt-from" });
  const state = el("p", { class: "art-prompt-state", role: "status", "aria-live": "polite" });
  const preview = el("img", { class: "art-prompt-preview", alt: "", src: assets.art(card.tag) || "" });
  const current = () => info.custom || info.default;
  const fill = () => {
    pos.value = current().positive;
    neg.value = current().negative;
    from.textContent = info.custom ? "自訂" : "預設";
    from.dataset.custom = info.custom ? "true" : "false";
  };
  const changed = () => cleanPrompt(pos.value) !== cleanPrompt(current().positive) || cleanPrompt(neg.value) !== cleanPrompt(current().negative);
  const edit = el("button", { class: "btn", type: "button" }, "修改");
  const save = el("button", { class: "btn btn-primary", type: "button", disabled: true }, "存下並重烤");
  const reset = el("button", { class: "btn btn-ghost", type: "button", hidden: !info.custom }, "恢復預設");
  const lock = (on) => {
    pos.readOnly = neg.readOnly = on;
    edit.hidden = !on;
  };
  const markCustom = () => {
    if (info.custom) customArt.add(card.tag);
    else customArt.delete(card.tag);
    const cell = cells.get(card.tag);
    if (cell) paintCustom(cell, card.tag);
  };
  let polling = 0;
  const follow = async () => {
    const mine = ++polling;
    for (;;) {
      const st = info.bake?.state;
      state.dataset.state = st || "";
      state.textContent = st ? BAKE_TEXT[st] || "" : "";
      if (st !== "queued" && st !== "baking") break;
      await new Promise((r) => setTimeout(r, 1500));
      if (mine !== polling || !sheet.sheet?.isConnected) return;
      try {
        const r = await fetch(`/api/card-art/prompt?${new URLSearchParams({ tag: card.tag })}`, { cache: "no-store" });
        if (r.ok) info = await r.json();
      } catch {
        // 伺服器一時連不到：下一輪再問
      }
    }
    if (info.bake?.state === "done") {
      const src = await refreshArt(card.tag);
      if (src) {
        preview.src = src;
        if (detailImg) detailImg.src = src;
      }
    }
    save.disabled = !changed();
    reset.disabled = false;
  };
  const submit = async (url, body) => {
    save.disabled = reset.disabled = true;
    state.dataset.state = "queued";
    state.textContent = "存下了，送去烤…";
    let j = {};
    let ok = false;
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      j = await r.json().catch(() => ({}));
      ok = r.ok;
    } catch (err) {
      j = { error: friendlyError(err) };
    }
    if (!ok) {
      state.dataset.state = "failed";
      state.textContent = j.error || "存不了";
      refuse(save);
      save.disabled = !changed();
      reset.disabled = false;
      return;
    }
    info = j;
    fill();
    lock(true);
    reset.hidden = !info.custom;
    markCustom();
    sfx.tap?.();
    follow();
  };
  edit.addEventListener("click", () => {
    lock(false);
    pos.focus();
  });
  for (const box of [pos, neg]) box.addEventListener("input", () => (save.disabled = !changed()));
  save.addEventListener("click", () => submit("/api/card-art/prompt", { tag: card.tag, positive: pos.value, negative: neg.value }));
  reset.addEventListener("click", () => submit("/api/card-art/reset", { tag: card.tag }));
  fill();
  const sheet = openSheet(
    `卡面提示詞・${card.zh}`,
    el(
      "div",
      { class: "art-prompt" },
      el("div", { class: "art-prompt-side" }, preview, el("p", { class: "art-prompt-rating" }, RATING_LABEL[info.rating] || "")),
      el(
        "div",
        { class: "art-prompt-main" },
        el("p", { class: "art-prompt-head" }, "現在用的是", from, "提示詞"),
        el("label", { class: "art-prompt-label" }, "正面"),
        pos,
        el("label", { class: "art-prompt-label" }, "負面"),
        neg,
        el("p", { class: "art-prompt-guard" }, `烤的時候負面詞一定會接上 ${info.guard.join(", ")}，避免畫成未成年的樣子；正面不能寫封鎖字。`),
        state
      )
    ),
    { foot: [edit, save, reset] }
  );
  // 上次存的還在烤：打開就接著看進度。
  if (info.bake && ["queued", "baking"].includes(info.bake.state)) follow();
}

/** 格子右下角的「自訂」：卡面用的是自訂提示詞。 */
function paintCustom(cell, tag) {
  const mark = cell.querySelector(".book-custom");
  if (customArt.has(tag)) {
    if (!mark) cell.querySelector(".book-meta")?.append(el("span", { class: "book-custom", title: "卡面用的是自訂提示詞" }, "自訂"));
  } else mark?.remove();
}

/* ---------- 成就牆（achievements.js） ---------- */

function achNow() {
  const f = measure({ cards: lib.cards.filter(drawable), usage, war });
  return [f, evaluate(f)];
}

function openAch() {
  sfx.open?.();
  delete $("book-ach").dataset.fresh;
  const [f, list] = achNow();
  openWall(f, list);
}

/** 標題旁那顆鈕寫上解鎖幾項；announceNew：跟上次比，新解鎖的跳提示。 */
function renderAch({ announceNew = false } = {}) {
  const [, list] = achNow();
  const done = list.filter((a) => a.level > 0).length;
  const b = $("book-ach");
  b.textContent = `成就 ${done} / ${list.length}`;
  b.setAttribute("aria-label", `成就牆：解鎖 ${done} / ${list.length} 項，還有每個花色的收集進度`);
  if (announceNew) announce(list, openAch, { button: b });
}

/** 詳情裡的戰績：出圖日誌裡用了這張牌的、印好的圖，收藏幾張、撤下幾張。 */
function warText(tag) {
  if (!war || war.failed) return "讀不到出圖日誌";
  const [n, fav, drop] = warOf(tag);
  if (!n) return "日誌裡還沒有用它印好的圖";
  return `印好 ${fmt(n)} 張・收藏 ${fav}（${pct(fav, n)}%）・撤下 ${drop}（${pct(drop, n)}%）${n < WAR_MIN ? "・張數還太少，不排名" : ""}`;
}

/* ---------- 用這張牌做過的圖 ----------
 * 從出圖日誌撈（server.py 的 /api/genlog/bytag）：這張牌出現過、印好的每一張都看得到，
 * 收藏過的排前面（用作品冊另存的那份圖，ComfyUI 那邊刪了也還在），撤下過的排最後。
 * 日誌以前印的：成品牆（墨池）、晾紙繩（疊印台）上還留著的照樣併進來。 */

const WORKS_PAGE = 48;
const ROOM_ZH = { mochi: "墨池", fuse: "疊印台" };

function readList(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

// 成品的分級跟作品冊日誌同一套：沒寫的舊圖當全年齡（作品冊沒寫的那份是當色情，那是另一份名單）。
const WORK_RANK = { general: 0, sensitive: 1, questionable: 2, explicit: 3 };
const withinRating = (r) => (WORK_RANK[r] ?? 0) <= WORK_RANK[seeRating()];

/** 成品牆、晾紙繩上還留著、用到這張牌的（日誌以前的也在這裡）。這一級看不到的不放進來。 */
function localWorks(card) {
  const has = (x) => x.image && tagsOfPositive(x.positive).includes(card.tag) && withinRating(x.rating);
  return [
    ...readList("mochi.shots.v1").filter(has).map((x) => ({ ...x, room: "墨池", at: Date.parse(x.at) || 0, fav: x.albumId || null })),
    ...readList("mochi.fuse.prints.v1").filter(has).map((x) => ({ ...x, room: "疊印台", at: Date.parse(x.at) || 0, fav: x.albumId || null })),
  ].sort((a, b) => b.at - a.at);
}

// 列表、探圖只要 480 寬（作品冊日誌 listSrc 同一套，伺服器 THUMB_WIDTHS）。點開放大才拿沒帶 w 的那張。
function thumbSrc(src) {
  if (!src || /[?&]w=/.test(src)) return src;
  if (src.startsWith("/api/image?") || src.startsWith("/api/recipes/files/")) return `${src}${src.includes("?") ? "&" : "?"}w=480`;
  return src;
}

const workSrc = (x) => thumbSrc(x.albumThumb || viewSrc(x.image));

/**
 * 這張作品的原圖還在不在。ComfyUI 那邊把原圖刪了（又沒收藏）就不顯示、張數也不算它（2026-10-26 專案主：自己清掉）。
 * 只認 404（伺服器說原圖不在了）；ComfyUI 沒開是 502，那時候圖都還在，不能整排清掉。
 */
const goneChecks = new Map();
function workGone(src) {
  let p = goneChecks.get(src);
  if (!p) {
    p = fetch(src, { cache: "no-store" })
      .then((r) => {
        r?.body?.cancel().catch(() => {});
        return r?.status === 404;
      })
      .catch(() => false)
      .finally(() => goneChecks.delete(src));
    goneChecks.set(src, p);
  }
  return p;
}

// 前幾張在背景確認原圖還在不在。格子先佔好長寬比，不等這幾張（以前等探完，一張慢圖拖住整排）。
const WORKS_PROBE_N = 12;
const WORKS_PROBE_MS = 1500;

/** 縮圖讀到了才淡入。格位先在，不要等整排到齊才出現。 */
function revealWorkImg(img) {
  if (!img || img.dataset.shown === "1") return;
  img.dataset.shown = "1";
  if (reducedMotion()) {
    img.style.opacity = "";
    return;
  }
  img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.medium, easing: css(CURVE.out), fill: "forwards" });
}

/** 探一張：讀得到（或等太久、讀不到但不是 404）→ true；原圖已刪 → false。同一張只探一次。 */
const probed = new Map();
function workAlive(x) {
  const src = workSrc(x);
  if (!probed.has(src)) {
    probed.set(src, new Promise((done) => {
      const im = new Image();
      const late = setTimeout(() => done(true), WORKS_PROBE_MS);
      im.onload = () => (clearTimeout(late), done(true));
      im.onerror = async () => {
        clearTimeout(late);
        done(!(await workGone(src)));
      };
      im.decoding = "async";
      im.src = src;
    }));
  }
  return probed.get(src);
}

function workTile(x, i, onGone, onWait) {
  const src = workSrc(x);
  // 暫時讀不到（ComfyUI 沒開）：這格標成等候，ComfyUI 回來就自己重讀（img-wait.js）。以前一整排空灰格、也不說為什麼。
  const waiter = { node: null, src, reload: (n) => (img.src = retrySrc(src, n)) };
  const img = el("img", {
    alt: "",
    loading: "lazy",
    decoding: "async",
    onload: (e) => {
      revealWorkImg(e.currentTarget);
      unwaitImage(waiter);
      const tile = e.currentTarget.closest(".book-work");
      if (tile?.classList.contains("is-wait")) {
        tile.classList.remove("is-wait");
        onWait?.();
      }
    },
    // 讀圖失敗：原圖被刪了就把這一格拿掉；只是暫時讀不到就等。
    onerror: async (e) => {
      const tile = e.currentTarget.closest(".book-work");
      if (!tile?.isConnected) return;
      if (await workGone(src)) return onGone?.(x, tile);
      if (!tile.isConnected) return;
      waiter.node = tile;
      tile.classList.add("is-wait");
      waitImage(waiter);
      onWait?.();
    },
  });
  // 先藏著，src 要在 onload 之後才設：快取裡的圖可能同步載完，監聽還沒掛上就不會淡入。
  if (!reducedMotion()) img.style.opacity = "0";
  img.src = src;
  if (img.complete && img.naturalWidth) revealWorkImg(img);
  return el(
    "button",
    {
      class: "book-work",
      type: "button",
      dataset: { fav: x.fav ? "true" : "false", discard: x.mark === "discard" ? "true" : "false" },
      style: `--i: ${Math.min(i, 12)}; aspect-ratio: ${x.width || 1} / ${x.height || 1}`,
      "aria-label": `${x.room}的成品${x.fav ? "（收藏過）" : x.mark === "discard" ? "（撤下過）" : ""}，${new Date(x.at).toLocaleString(dateLocale)}，點一下放大`,
      onclick: (e) => openWork(x, e.currentTarget),
    },
    img,
    el("span", { class: "book-work-room" }, x.room),
    x.fav ? el("span", { class: "book-work-badge is-fav", "aria-hidden": "true" }, "★") : x.mark === "discard" ? el("span", { class: "book-work-badge", "aria-hidden": "true" }, "撤下") : null
  );
}

function worksOf(card) {
  const local = localWorks(card);
  const count = el("span", {});
  const head = el("h3", { class: "book-works-head" }, "用它做過的圖", count);
  const grid = el("div", { class: "book-works-grid" });
  const more = el("button", { class: "btn btn-small book-works-more", type: "button", hidden: true }, "再多看一些");
  // 還在探圖時：沒有格子、也還不說「沒有成品」。
  const note = el("p", { class: "book-works-empty", hidden: true });
  // 有格子在等（ComfyUI 沒開）：整區說一次，不是每格各寫一句。
  const waitNote = el("p", { class: "book-works-wait", hidden: true }, "圖暫時讀不到（ComfyUI 沒開？），開好就會自己出現。");
  const onWait = () => {
    const n = grid.querySelectorAll(".book-work.is-wait").length;
    if (!n === waitNote.hidden) return;
    const grow = heightChange(box);
    waitNote.hidden = !n;
    grow.done();
  };
  const box = el("section", { class: "book-works" }, head, waitNote, grid, note, more);
  let items = [];
  let total = 0;
  let fromLog = 0;
  // 原圖已經不在的（讀圖失敗）：不顯示、不算張數。
  const gone = new Set();
  let shown = 0;
  let extraN = 0;
  // 日誌回來（或確定拿不到）之前不說「還沒有成品」：不然常常先閃一下這句，接著才換成作品。
  let settled = false;

  const showCount = () => {
    const n = Math.max(shown, total + extraN - gone.size);
    count.textContent = shown || n ? `${n} 張圖${total > fromLog ? `・先看 ${shown} 張` : ""}` : "";
    grid.hidden = !shown;
    note.hidden = !!shown || !settled;
  };
  // 捲下去才讀的格子讀不到（原圖被刪）：收一下，0.25 秒內的一起拿掉，面板只縮一次，不是一格縮一次。
  let dying = [];
  let dyingTimer = 0;
  const onGone = (x, tile) => {
    gone.add(x.image);
    dying.push(tile);
    clearTimeout(dyingTimer);
    dyingTimer = setTimeout(() => {
      const grow = heightChange(box);
      for (const t of dying) t?.remove();
      dying = [];
      shown = grid.children.length;
      showCount();
      grow.done();
    }, 250);
  };
  // 原圖被刪的作品以前先排上去、讀圖失敗才一格格拿掉：面板一縮再縮，底下的按鈕跟著跳好幾下
  // （2026-10-29 專案主：3個女性 打開時按鈕會抖。它 10 張裡 9 張的原圖已經被 ComfyUI 清掉）。
  // 格位先佔著（長寬比固定），縮圖讀到的各自淡入。前幾張在背景探，確定 404 的整批收掉，不讓一張慢圖拖住整排。
  let painting = 0;
  const paint = () => {
    const turn = ++painting;
    // 日誌那邊有的就不重複放（同一張圖的網址一樣）；日誌以前的接在後面。
    const seen = new Set(items.map((x) => x.image));
    const extra = local.filter((x) => !seen.has(x.image));
    const all = [...items, ...extra].filter((x) => !gone.has(x.image));
    extraN = extra.length;
    const head = all.slice(0, WORKS_PROBE_N);
    const grow = heightChange(box);
    // 詳情視窗本身有高度上限：裡面慢慢長、外框卻第一格就撐到上限，底下的按鈕一格跳一大段（2026-11-21 逐格量到 188px）。
    // 外框也跟著慢慢長。
    const growSheet = heightChange(box.closest(".sheet"));
    const tiles = all.map((x, i) => workTile(x, i, onGone, onWait));
    grid.replaceChildren(...tiles);
    shown = all.length;
    note.textContent = "還沒有用到它的成品。從現在起印的每一張都會記下來，這裡就看得到。";
    showCount();
    more.hidden = fromLog >= total;
    grow.done();
    growSheet.done();
    // 畫面上的 workTile <img> 自己就會載入並在 onerror 呼叫 workGone → onGone，不必再另外建 new Image() 重複請求。
  };

  const load = async (offset) => {
    const r = await fetch(`/api/genlog/bytag?${new URLSearchParams({ tag: card.tag, limit: String(WORKS_PAGE), offset: String(offset), rating: seeRating() })}`, { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    total = j.total || 0;
    // 伺服器分頁前已篩過。回應裡仍帶著比這一級高的（舊伺服器沒篩），這裡再拿掉。沒寫分級的當全年齡。
    const add = (j.items || []).filter((x) => withinRating(x.rating)).map((x) => ({ ...x, room: ROOM_ZH[x.origin] || "成品" }));
    items = offset ? items.concat(add) : add;
    fromLog = items.length;
  };

  more.addEventListener("click", async () => {
    more.disabled = true;
    try {
      await load(fromLog);
      paint();
    } catch {
      refuse(more);
    } finally {
      more.disabled = false;
    }
  });
  paint();
  // 先畫本機還留著的，日誌回來再補齊（伺服器沒開就只有本機的）。
  load(0)
    .catch(() => {})
    .then(() => {
      settled = true;
      return paint();
    });
  return box;
}

/** 放大看一張成品：從縮圖的位置長出來（跟牌飛進詳情同一個手法）。可以看提示詞、把牌帶回墨池。 */
function openWork(x, thumb) {
  sfx.tap?.();
  const src = x.albumThumb && !x.image ? x.albumThumb : viewSrc(x.image);
  const cards = tagsOfPositive(x.positive).filter((t) => lib.byTag.has(t));
  // 原圖讀不到（ComfyUI 那邊刪了）：收藏過的換成作品冊那份。
  let fellBack = false;
  const big = el("img", {
    src,
    alt: "",
    decoding: "async",
    onerror: (e) => {
      if (fellBack || !x.albumThumb) return;
      fellBack = true;
      e.currentTarget.src = x.albumThumb;
    },
  });
  const sheet = openSheet(
    `${x.room}的成品`,
    el(
      "div",
      { class: "book-work-full" },
      big,
      el("p", { class: "tag-en" }, [x.width && x.height ? `${x.width}×${x.height}` : "", x.seed != null ? `seed ${x.seed}` : "", new Date(x.at).toLocaleString(dateLocale), x.fav ? "★ 收藏過" : x.mark === "discard" ? "撤下過" : ""].filter(Boolean).join("・")),
      // 牌名是籤：點了關掉這張、打開那張牌的詳情。
      cards.length
        ? el(
            "p",
            { class: "book-work-cards" },
            cards.map((t) =>
              el("button", { class: "book-work-chip pressable", type: "button", title: `${t}・看這張牌`, onclick: () => (sheet.close(), setTimeout(() => openCard(lib.byTag.get(t), $("book-grid").querySelector(`.card[data-tag="${CSS.escape(t)}"]`)), reducedMotion() ? 0 : DUR.short)) }, lib.byTag.get(t).zh)
            )
          )
        : null
    ),
    {
      wide: true,
      foot: [
        cards.length
          ? el(
              "button",
              {
                class: "btn btn-small btn-primary",
                type: "button",
                onclick: (e) => {
                  // 份量（weights.js）從提示詞讀回來：帶回去還是那個份量。
                  const all = weightsOfPositive(x.positive);
                  addToPool(cards, e.currentTarget, Object.fromEntries(cards.filter(t => all[t]).map(t => [t, all[t]])));
                },
              },
              `加入合成池 · ${cards.length} 張牌`
            )
          : null,
        x.fav ? el("a", { class: "btn btn-small", href: `album.html#${encodeURIComponent(x.fav)}` }, "打開作品冊") : null,
        x.image ? el("a", { class: "btn btn-small", href: x.image, target: "_blank", rel: "noopener" }, "開原圖") : null,
      ],
    }
  );
  // 圖從那一格長大到彈窗中間、關掉時縮回去（zoom.js）。
  zoomFromThumb({ from: () => thumb.querySelector("img"), sheet: sheet.sheet, to: big, aspect: x.width && x.height ? x.width / x.height : 0 });
}

/** 大數字從 0 數上去（牌飛進來的同時）。 */
function countUp(node, to) {
  if (reducedMotion()) return void (node.textContent = fmt(to));
  const t0 = performance.now() + DUR.short;
  const dur = Math.min(DUR.story, 300 + to * 40);
  const ease = (x) => 1 - Math.pow(1 - x, 3);
  const release = holdWidth(node, fmt(0), fmt(to));
  const tick = setInterval(() => {
    const k = Math.max(0, Math.min(1, (performance.now() - t0) / dur));
    node.textContent = fmt(Math.round(to * ease(k)));
    if (k >= 1) {
      clearInterval(tick);
      release();
      node.animate([{ transform: "scale(1.12)" }, { transform: "none" }], { duration: DUR.short, easing: css(CURVE.settle) });
    }
  }, 33);
}

/** 牌從格子飛進詳情的大圖（跟墨池的詳情同一個手法：落點放複製品，FLIP 縮放過去）。 */
function flyToDetail(src, sheetEl) {
  // 跟字盒共用 motion.js 的 detailFlight（先量來源、再飛進詳情的大圖）。
  if (sheetEl) detailFlight(src)?.(sheetEl);
}

/* ================= 偏好卡牌、送去墨池 =================
 * 卡冊底下是墨池的偏好卡牌（hand.js，同一份 mochi.hand.v1；長期常用的牌，不限張數）。
 *   托盤展開：點卡冊的牌就飛進托盤，再點一次拿出來 —— 跟墨池字盒的挑牌一樣；
 *     要看詳情先收起托盤。
 *   任何時候：牌上的「＋」把牌送去墨池合成池（這次要用的）：寫進交接便條（store.js 的 handOffPool，
 *     from "book"），人留在卡冊繼續挑；頂欄「墨池」分頁上掛「+3」，回到墨池時牌已經加進剛才那一池。
 *     再按一次「＋」拿回來。托盤上的牌點一下也是送去墨池。
 * 以前的卡盒（mochi.book.box.v1）：第一次打開新版時併進偏好卡牌。 */

const HAND_KEY = "mochi.hand.v1";
const OLD_BOX_KEY = "mochi.book.box.v1";
let hand = null;
// 送去墨池的牌：交接便條裡那一份（別的分頁拿走、過期了就重讀）。
let sending = S.peekPoolHandoff("book");

/** 托盤展開＝在挑偏好卡牌。 */
const picking = () => !!hand?.open;
const inSend = (tag) => sending.includes(tag);

function reviewBookAddition(tags, proceed, incoming = {}) {
  const previous = S.peekTab(S.TAB_POOL);
  if (!Array.isArray(previous?.tags) || !previous.tags.length) return proceed();
  const settings = sanitizeSettings(S.loadSettings() || FIRST_RUN_SETTINGS, data);
  const opts = { eraMix: settings.eraMix, keepMutex: settings.pinMutex === false, companions: settings.pinCompanions !== false };
  let pinned = new Set(previous.tags);
  let userBanned = new Set(S.loadBans());
  const pin = tag => { ({ pinned, userBanned } = applyPin(lexNow(), pinned, userBanned, tag, opts)); };
  for (const tag of tags) pin(tag);
  for (const tag of [...pinned]) {
    for (const member of customOf(tag)?.members || []) {
      if (!pinned.has(member.tag) && lib.byTag.has(member.tag) && !HARD_BANNED.includes(member.tag)) pin(member.tag);
    }
  }
  // 跟墨池接收同一套：池裡本來的牌留原份量，這次成品帶來的牌用成品份量。
  // 同一張兩邊不一樣，確認窗才列「份量變更」（reviewTransfer 比的是這份合併後的）。
  const merged = { ...(previous.weights || {}) };
  for (const [tag, w] of Object.entries(incoming || {})) {
    if (!pinned.has(tag)) continue;
    const n = Number(w);
    if (Number.isFinite(n)) merged[tag] = n;
  }
  return reviewTransfer("pool", pinned, merged, tag => lib.byTag.get(tag)?.zh || tag, proceed, { merge: true });
}

function addToPool(selected, button, weights = {}) {
  // 卡冊右下角已勾的牌也在這次交接中。這次點的牌最後放，互斥時沿用放牌順序。
  const tags = [...sending.filter(tag => !selected.includes(tag)), ...selected];
  // 預告要看到這次成品的份量：池裡同一張不一樣才列出來。確定之後便條也帶這一份。
  reviewBookAddition(tags, () => {
    // weights 是這次成品的份量（含調過的）。空池、池裡已有別張牌，都要帶進便條。
    if (!S.handOffPool(tags, "book", weights)) {
      if (button) refuse(button);
      return toast("牌沒帶過去：瀏覽器存不了資料。要留的牌先加進偏好卡牌，再存成牌組。", { ms: 6000 });
    }
    if (button) button.textContent = "帶過去了…";
    sfx.tap?.();
    setTimeout(() => (location.href = "./"), reducedMotion() ? 0 : DUR.short);
  }, weights);
}

/* ---------- 偏好角色（fav-chars.js；墨池、疊印台同一份名單） ---------- */

let favDragging = null;
/** 卡冊只有角色牌能拖、只有一個落點（畫面右緣的愛心）。用到才建。 */
function favDrag() {
  return (favDragging ||= createDrag({
    zones: () => [favZone((t) => lib.byTag.get(t)?.suit === "chara")],
    onDrop: (p, zone) => (zone === "favchars" ? dropToFav(p.tag, lib.byTag.get(p.tag)?.zh || p.tag) : null),
  }));
}

function favAddButton(card) {
  const b = el("button", { class: "fav-add", type: "button" }, heartIcon());
  paintFavButton(b, card);
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    const added = favChars.toggle(card.tag);
    toast(added ? `「${card.zh}」加進偏好角色` : `「${card.zh}」拿出偏好角色`);
    if (added) flyToFav(cells.get(card.tag)?.querySelector(".card"));
  });
  return b;
}

function paintFavButton(b, card) {
  const on = favChars.has(card.tag);
  paintHeart(b, on);
  b.setAttribute("aria-label", `${on ? "從偏好角色拿掉" : "加入偏好角色"}：${card.zh}`);
}

// 名單一變（這一頁點的、墨池那邊加的、另一個分頁改的）：牌上的愛心和按鈕跟著換。
favChars.onChange(() => {
  for (const [tag, cell] of cells) {
    const card = lib.byTag.get(tag);
    if (card?.suit !== "chara" || card.banned) continue;
    // 電腦上按鈕要滑鼠移過去才做；別處（墨池、另一個分頁）剛加進偏好的，現在就做，實心愛心才看得到。
    if (cell._lazyButtons && favChars.has(tag)) addButtons(cell, card);
    const b = cell.querySelector(".fav-add");
    if (b) paintFavButton(b, card);
    paintFavChar(cell.querySelector(".card"), tag);
  }
  // 「♥ 偏好 N」的數字跟著換。只看偏好時拿掉的那張不從牌格消失：留在原位、愛心變空，按回來就好（換篩選才真的不見）。
  if (lib) paintFavOnlyChip(groupsBox(), favCount());
});

/** 牌格右下角的「＋」一律送去墨池；再按一次拿回。 */
function plusButton(card) {
  const b = el("button", { class: "box-add", type: "button", "aria-pressed": "false" });
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleSend(card, cells.get(card.tag)?.querySelector(".card"));
  });
  return b;
}


/** 挑偏好卡牌：牌從格子飛進托盤；已經在就拿出來。 */
function pickHand(card, node) {
  if (card.banned) {
    toast("禁用角色不能加進偏好卡牌");
    return refuse(node);
  }
  const r = node?.getBoundingClientRect();
  hand.toggle(card.tag, r && r.width ? r : null);
}

/** 送墨池和偏好是兩個獨立狀態。 */
function paintMark(cell, tag) {
  const zh = lib.byTag.get(tag)?.zh || tag;
  const sent = inSend(tag);
  const b = cell.querySelector(".box-add");
  if (b) {
    b.setAttribute("aria-pressed", String(sent));
    b.setAttribute("aria-label", `${sent ? "不送了，拿回來" : "送去墨池合成池"}：${zh}`);
    b.title = "送去墨池合成池，留在卡冊繼續挑（再按一次拿回來）";
  }
  cell.dataset.sent = sent ? "true" : "false";
  const node = cell.querySelector(".card");
  setCardFlag(node, sent ? { kind: "send", text: "送墨池" } : null);
  if (hand?.has(tag)) node.dataset.inHand = "true";
  else delete node.dataset.inHand;
}

function repaintMarks() {
  for (const [tag, cell] of cells) if (!lib.byTag.get(tag)?.banned) paintMark(cell, tag);
}

/** 送去墨池（或拿回來）：便條整份重寫；全部拿回來就撕掉。 */
function toggleSend(card, node, rect = null) {
  const adding = !inSend(card.tag);
  const apply = () => updateSend(card, node, rect, adding);
  if (adding) reviewBookAddition([...sending, card.tag], apply);
  else apply();
}

function updateSend(card, node, rect, adding) {
  const was = sending;
  sending = adding ? [...sending, card.tag] : sending.filter((t) => t !== card.tag);
  const ok = sending.length ? S.handOffPool(sending, "book") : S.clearPoolHandoff();
  if (!ok) {
    sending = was;
    refuse(node);
    return toast("牌沒帶過去：瀏覽器存不了資料。要留的牌先加進偏好卡牌，再存成牌組。", { ms: 6000 });
  }
  const cell = cells.get(card.tag);
  if (cell) paintMark(cell, card.tag);
  if (adding && !reducedMotion()) paintReview();
  refreshRelated();
  // 開著的牌系（確認窗按了確定才送出去的也一樣）：章、＋、托盤跟著換。
  document.dispatchEvent(new Event("mochi:pool-changed"));
  if (adding) {
    sfx.tap?.();
    flyToMochi(node, rect);
  } else renderSendBadge();
}

/** 頂欄「墨池」分頁：送過去的張數「+3」。 */
function mochiTab() {
  return document.querySelector('.page-switch a[href="./"]');
}
function renderSendBadge({ bump = false } = {}) {
  paintReview();
  const a = mochiTab();
  if (!a) return;
  let badge = a.querySelector(".send-badge");
  if (!sending.length) {
    badge?.remove();
    a.removeAttribute("title");
    return;
  }
  if (!badge) a.append((badge = el("b", { class: "send-badge" })));
  badge.textContent = `+${sending.length}`;
  a.title = `${sending.length} 張送去墨池合成池了：回墨池就在池裡`;
  if (bump && !reducedMotion()) {
    badge.animate([{ transform: "none" }, { transform: "translateY(-3px) scale(1.25)" }, { transform: "none" }], { duration: DUR.medium, easing: css(CURVE.settle) });
  }
}

/** 牌的影子沿弧線飛到頂欄的「墨池」，落地時數字跳一下。 */
function flyToMochi(fromNode, rect = null) {
  const a = mochiTab();
  const r = rect || fromNode?.getBoundingClientRect();
  const visible = r && r.width && r.bottom > 0 && r.top < innerHeight;
  if (!a || !visible || reducedMotion()) return renderSendBadge({ bump: true });
  const ghost = cloneCard(fromNode || hand.nodeOf(sending[sending.length - 1]) || cellOf(lib.byTag.get(sending[sending.length - 1])).querySelector(".card"));
  ghost.classList.add("box-ghost");
  ghost.classList.remove("fav-card");
  ghost.querySelector(".book-rank")?.remove();
  document.body.append(ghost);
  flight(ghost, { left: r.left, top: r.top, width: r.width, height: r.height }, () => a.querySelector(".send-badge") || a, {
    endScale: 0.22,
    endOpacity: 0.3,
    arc: 90,
    tilt: -8,
    zIndex: 120,
    onLand: () => renderSendBadge({ bump: true }),
  });
}

/** 偏好卡牌（hand.js）：墨池同一份。卡冊不量自己的牌（noSample），托盤的牌跟墨池那邊一樣大。 */
function buildHand() {
  const hint = $("book-pick-hint");
  hint.insertAdjacentHTML("afterbegin", HAND_ICON);
  function showMode() {
    hint.hidden = !picking();
    document.body.dataset.handEdit = String(picking());
  }
  mergeOldBox();
  hand = createHand({
    key: HAND_KEY,
    store: handStore,
    where: "卡冊",
    openPicks: true,
    keepTab: true,
    // 開不開卡冊自己記（墨池的托盤常開著）；第一次來收著：「＋」是送去墨池。
    openKey: "mochi.book.hand.open",
    startOpen: false,
    makeNode: (t) => cardNode(lib.byTag.get(t), assets),
    inPool: () => false,
    known: (t) => lib.byTag.has(t) && !lib.byTag.get(t).banned,
    blocked: (t) => (!free && lib.byTag.get(t) && blocked(lib.byTag.get(t), rating) ? "分級擋掉" : null),
    // 托盤上的牌點一下：這次要用 —— 送去墨池合成池（已經送了就不重複）。
    onPlay: (t, r) => {
      const card = lib.byTag.get(t);
      if (!card) return;
      if (inSend(t)) {
        renderSendBadge({ bump: true });
        return toast(`「${card.zh}」已經送去墨池了`);
      }
      const node = hand.nodeOf(t);
      toggleSend(card, node, r);
    },
    onChange: () => {
      if (!hand) return;
      showMode();
      hand.mark($("book-grid"));
      repaintMarks();
    },
    onRemoved: (t, undo) => toast(`「${lib.byTag.get(t)?.zh || t}」拿出偏好卡牌`, { action: { label: "復原", key: "Z", run: undo } }),
    tools: handTools({ hand: () => hand, data: () => data, isCard: (t) => lib.byTag.has(t) && !lib.byTag.get(t).banned, zh: (t) => lib.byTag.get(t)?.zh || t }),
    // 照花色分段；群組選單（右鍵、長按：卡冊的托盤沒有拖曳，長按托盤自己接）。「看詳情」開這張牌的詳情。
    suitOf: (t) => lib.byTag.get(t)?.suit,
    nameOf: (t) => lib.byTag.get(t)?.zh || t,
    holdMenu: true,
    onDetails: (t, node) => {
      const card = lib.byTag.get(t);
      if (card) openCard(card, node);
    },
  });
  showMode();
  renderSendBadge();
  addEventListener("keydown", (e) => {
    // B：開關偏好卡牌（在找字的框裡打字時不算）。以前是卡盒。
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
    if ((e.key === "b" || e.key === "B") && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !document.querySelector(".overlay")) {
      e.preventDefault();
      hand.toggleOpen();
    }
    if (e.key === "Escape" && picking() && !document.querySelector(".overlay")) hand.setOpen(false);
  });
  // 別的房間、分頁、裝置改了偏好卡牌（hand-store.js 收到）：托盤照新的那份重擺。
  handStore.onChange(() => hand.reload());
  // 墨池（或另一個卡冊分頁）拿走了便條：照存檔重讀。
  addEventListener("storage", (e) => {
    if (e.key === S.POOL_HANDOFF_KEY) refreshSending();
  });
  // 便條會過期、會被墨池拿走：回到這一頁時重讀一次。
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshSending();
  });
}

function refreshSending() {
  const now = S.peekPoolHandoff("book");
  if (now.join("\n") === sending.join("\n")) return;
  sending = now;
  repaintMarks();
  renderSendBadge();
}

/** 以前的卡盒：併進偏好卡牌（重複的不加），卡盒撕掉。只做一次。 */
function mergeOldBox() {
  let old = [];
  try {
    old = JSON.parse(localStorage.getItem(OLD_BOX_KEY) || "[]");
  } catch {
    old = [];
  }
  if (!Array.isArray(old)) old = [];
  old = old.filter((t) => typeof t === "string" && lib.byTag.has(t) && !lib.byTag.get(t).banned);
  try {
    if (old.length) {
      const mine = handStore.list();
      const add = old.filter((t) => !mine.includes(t));
      if (add.length) handStore.set([...mine, ...add]);
      if (add.length) setTimeout(() => toast(`卡盒改成偏好卡牌了：原本卡盒裡的 ${add.length} 張已經放進偏好卡牌`), 600);
    }
    localStorage.removeItem(OLD_BOX_KEY);
  } catch {
    /* 存不了就下次再併 */
  }
}

/* ================= 別的分頁、別的裝置抽完牌 ================= */

function watchServer() {
  // 別的裝置（手機、另一台電腦）抽的牌只有伺服器知道：頁面在前面時每 20 秒問一次。
  const tick = () => {
    if (document.hidden) return;
    fetchUsage().then((u) => applyUsage(u));
  };
  setInterval(tick, 20000);
  document.addEventListener("visibilitychange", tick);
  // 網路、主機回來（ping.js 也會發）：馬上補，不等下一個 20 秒。
  addEventListener("online", tick);
}

function sameUsage(a, b) {
  const ka = Object.keys(a.counts);
  if (ka.length !== Object.keys(b.counts).length) return false;
  return ka.every((t) => a.counts[t] === b.counts[t]) && Object.keys(a.mine).every((t) => a.mine[t] === b.mine[t]);
}

/**
 * 換上新的紀錄。quiet：開頁時快取換成伺服器正本那一下 —— 有差就靜靜重排（牌照樣滑過去），不跳提示。
 * 平常：數字原地跳一下，排序不自己動，給一顆「重新排序」。
 */
function applyUsage(next, { quiet = false } = {}) {
  // 第一次的答案到了（讀到、或確定讀不到）：這時才知道是不是真的沒有紀錄。
  const waited = usagePending && !!(next?.synced || next?.unreachable);
  if (waited) usagePending = false;
  if (!next || sameUsage(usage, next)) {
    // 數字一樣、但連線狀態變了（讀不到 ⇄ 讀到）：摘要那行要換。
    const flip = next && !!next.unreachable !== !!usage?.unreachable;
    if (next) usage = next;
    if (flip || waited) renderSummary();
    if (waited) render({ animate: false }), refreshDetailUse();
    return;
  }
  if (quiet || waited) {
    usage = next;
    renderSummary();
    renderSuits();
    render();
    refreshDetailUse();
    renderAch({ announceNew: !!war });
    return;
  }
  bumpTo(next);
  refreshDetailUse();
  renderAch({ announceNew: !!war });
}

function watchOtherTabs() {
  // 別的分頁每抽一張就寫一次次數：卡冊在背景時只記「有變」，回到這一頁再一次更新；在前景也併到下一格才更新。
  // 以前每一次都整格重算（每格 indexOf），墨池抽 30 張，開著的卡冊分頁耗掉 5.7 秒。
  let stale = false;
  let frame = 0;
  const refresh = () => {
    frame = 0;
    stale = false;
    applyUsage(loadUsage());
  };
  addEventListener("storage", (e) => {
    if (e.key !== USAGE_KEY) return;
    stale = true;
    if (!document.hidden && !frame) frame = requestAnimationFrame(refresh);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && stale && !frame) frame = requestAnimationFrame(refresh);
  });
}

function bumpTo(next) {
  {
    const before = usage;
    usage = next;
    // 數字原地跳一下；排序不自己動（牌在手底下跑掉很煩），給一顆「重新排序」。
    let changed = 0;
    for (const cell of $("book-grid").querySelectorAll(".book-cell:not(.is-skel)")) {
      const t = cell.dataset.tag;
      if ((before.counts[t] || 0) === countOf(t)) continue;
      changed += 1;
      const card = lib.byTag.get(t);
      paintCell(cell, card, rankAt(card, list.indexOf(card)));
      if (!reducedMotion()) {
        cell.querySelector(".book-meta").animate(
          [{ transform: "translateY(-6px) scale(1.25)", color: "var(--color-accent)" }, { transform: "none" }],
          { duration: DUR.long, easing: css(CURVE.settle) }
        );
      }
    }
    renderSummary();
    renderSuits();
    // 提示算的是全部變了的牌（不只畫面上那幾張）。
    const bumped = Object.keys(usage.counts).filter((t) => (before.counts[t] || 0) !== countOf(t)).length;
    if (bumped) {
      toast(`剛剛又記了 ${bumped} 張牌的使用次數`, { action: { label: "重新排序", run: () => render({ shuffle: true }) } });
    }
    void changed;
  }
}

// 開機到一半出錯（本機存檔讀不懂、連不到主機）：不要停在「正在讀詞庫…」，說清楚、給重試或重設（ui.js 的 bootFailed）。
boot().catch(bootFailed);
