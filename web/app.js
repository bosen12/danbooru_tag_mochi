/**
 * 墨池：排字匣的卡牌版。
 *
 * 字盒裡每個字是一張牌。拖進合成池 = 釘選；拖進廢字簍 = 封鎖。
 * 按「抽並生圖」，引擎用同一套抽牌邏輯（engine.js 的 drawOne，跟原版、暗房、中控室共用）
 * 把合成池以外的格子補齊，送 ComfyUI。每張成品底下攤開這張用了哪些牌：
 * 你放進池子的、引擎抽到的（附帶、時代錨、補位也標出來），都可以再拖回池子或丟進簍子。
 *
 * 這裡不寫任何抽牌規則。釘選、封鎖、互斥換位全部呼叫 engine 的 applyPin / applyBan。
 */
// 詞庫換過名的字：存著的舊名先換成新名（一定要第一個 import，見 tag-renames.js）。
import "./tag-renames.js";
import { wireCardSearch, clearSearchButton, markMatch } from "./card-search-ui.js";
import { guardPrerender, prerenderNeighbors, whenActive } from "./prerender.js";
import { vibrate } from "./haptic.js";
import {
  indexLexicon,
  sanitizeSettings,
  applyPin,
  applyBan,
  identityPins,
  identityBans,
  isCharacter,
  bringsCharacterLook,
  aiEraOf,
  aiHeatOf,
  insertTriggerAfterCast,
  parseWeighted,
  randomSeed,
  ERAS,
  ERA_LABELS,
  contradictions,
  ACT_PLACE,
  SKELETON,
  skeletonCap,
  skeletonLit,
  supplementKindKeys,
  shownHeatOfPrompt,
  maxShownHeat,
  heatSubsOf,
  slotOptionsOf,
} from "./engine.js";
import { heatSubOptionsOf, syncHeatSubsBoxes } from "./heat-subs.js";
import { skeletonPicker, poseHeatCellsLit, stepPickerSkeleton, settingsWithHeatCells } from "./skeleton-picker.js";
import { compareThumb } from "./compare.js";
import { watchGone, sweepGone } from "./gone.js";
import { relationsOf } from "./fuse-bed.js";
import { drawWithSeed } from "./draw-with-seed.js";
import { zoomFromThumb } from "./zoom.js";
import { attachPanZoom } from "./pan-zoom.js";
import { updateSafelight, clearSafelight } from "./safelight.js";
import { favChars, withFavChars, paintFavChar, paintFavChars, favCharsButton, openFavChars, favZone, dropToFav, flyToFav, heartIcon, favOnlyChip, paintFavOnlyChip, favOnlyCount, favOnlyEmpty, favOnlyReason } from "./fav-chars.js";
import { ratingBlocked, ratingOf, RATINGS, RATING_LABEL } from "./rules/rating.js";
import { mountRatingFree } from "./rating-free.js";
import { whenPrinter, settingsToWrite, onOtherTab, mergeOtherTabSettings } from "./tab-sync.js";
import { createLibWindow } from "./lib-window.js";
import { warmDrawWorker, drawInWorker, hasDrawWorker } from "./draw-pool.js";
import { copyText } from "./copy-text.js";
import { footMore } from "./foot-more.js";
import { searchMiss, searchAlso } from "./lib-hint.js";
import { SCENE_MODES, SCENE_MODE_LABELS } from "./scene-policy.js";
import { initLoraPicker, currentLorasPayload, currentTriggerText, currentCkpt, handleLoraKeys, applyRecipeModels, joinTriggerParts, modelTitles } from "./lora.js";
import { initWorkflow, currentWorkflowId, currentSampling, wfHandleKeys } from "./workflow.js";
import { HARD_BANNED } from "./card-art.js";
import { buildLibrary, sizeCards, groupChips, genderChips, chipRun, seriesRun, groupNow, createAssets, cardNode, setCardFlag, setEnterTarget, eagerArt, cardFacts, cardMatches, searchCards, searchNote, warmSearchKeys, CARD_SUIT_INFO, CARD_SUITS, RATING_ZH } from "./cards.js";
import { bindArt, artFallback } from "./card-images.js";
import { el, openSheet, swapSheet, wirePopover, anyOverlay, toast, runToastAction, dropToastAction, ICONS, syncChoices, bootFailed, friendlyError, isNetError } from "./ui.js";
import { mountKeysHelp } from "./keys-help.js";
import { mountTour } from "./tour.js";
import { mountScreensaver } from "./screensaver.js";
import { mountGenStatus } from "./gen-status.js";
import { currentPose, poseButton } from "./pose.js";
import { openDecks } from "./decks.js";
import { SIZES, ratioBox, sizeTip } from "./sizes.js";
import { pickTrim, shotBusy } from "./wall-trim.js";
import { mountMasonry } from "./wall-masonry.js";
import { loadGroups, freshGroups, cachedGroups, withGroupPools, onGroupsChange, saveGroup, pickOf, GROUP_SECTIONS } from "./card-groups.js";
import { mountAssistant } from "./assistant.js";
import { mountEngineLab } from "./engine-lab.js";
import { engineWarm, onEngineWarm } from "./engine-warm.js";
import { mountVram, reserveVram, unmountVram } from "./vram-meter.js";
import { mountGroupPicks } from "./group-picks.js";
import { syncGroupPicks, picksKey } from "./group-picks-sync.js";
import { handTools } from "./hand-tools.js";
import { openPaste, listenPaste, parsePrompt } from "./paste-prompt.js";
import { ENGLISH_ALIASES } from "./english-names.js";
import { mountQuickParse } from "./quick-parse.js";
import { paintWeight, wireWeightInput, weightRow, weightPositive, stepWeight } from "./weights.js";
import { favButton } from "./album-save.js";
import { createDrag, inkRing } from "./drag.js";
import { cue, initMotion, settleMotion, settleGrid, filterCard, resizeCardGrid, replayDeal, flip, flipBy, leave, enter, confirmButton, gatherHome, flight, seat, refuse, reducedMotion, settle, swapIn, rowChange, ghostOut, heightChange, CURVE, DUR, css, cropFlipStart, cropFlipEnd, dropAnimated, detailFlight, inkSwallow, INK_SWALLOW } from "./motion.js";
import { cloneCard } from "./card-images.js";
import { createHand } from "./hand.js";
import { paintRing, endRing } from "./shot-ring.js";
import { handStore } from "./hand-store.js";
import { createTrashPanel } from "./trash-panel.js";
import { createGenerator, comfyOnline, viewSrc, tabTitle, markGenLog } from "./gen.js";
import { pingLoop } from "./ping.js";
import { genSeed, mountSeedControl, onSeedChange, seedUseButton, useSeed } from "./seed-control.js";
import { attachPeek, hidePeek } from "./card-peek.js";
import { attachTilt } from "./card-tilt.js";
import { loadCustom, addCustomToLib, withCustomArt, onCustomChange, setCharacterBan, isCustomTag, customOf, customTag, customList, extraText, handOffCustom, isBannedWord, normTag, startFromPrompt, fillText, usablePrompt, RATING_NAME } from "./custom-cards.js";
// 牌庫裡現在放的是哪一份自製牌清單（onCustomChanged 用來判斷有沒有換）。
let customShown = null;
import { askCommunityAfterFirstImage } from "./community.js";
import { createHires, openHiresPicker, openFacePicker, paintHiresVeil, hiresBusy, faceBusy, faceDepth, HIRES_MODES, modelLine } from "./hires.js";
import { reviewFuseTransfer } from "./fuse-transfer.js";
import { transferLabel } from "./transfer.js";
import * as S from "./store.js";
import { FIRST_RUN_SETTINGS } from "./first-run.js";
import { recordUses, loadUsage } from "./usage.js";
import { getSfx } from "./sfx.js";
import { mountDiscord, openRouteFromShot } from "./discord-link.js";
import { english, t, takeLanguageState, dateLocale } from "./i18n.js";
import { danbooruLinks } from "./danbooru-link.js";
import { mountRelated, refreshRelated, relatedTrail, installRelatedPrefetch, trailTo, pickRelated, tagMapButton } from "./related.js";
import { openRelatedFill, closeRelatedFill, FILL_MAX } from "./related-fill.js";
import { castExclude, castOf } from "./ai-cast.js";
import { rerollOne } from "./reroll-card.js";
import { scrollLocked } from "./scroll-lock.js";
import { openPoolComplete, rememberAiScene, readAiSkip, hasAiSkip, toggleAiSkip, isAiSkipEditing, stopAiSkipEditing, markAiSkipGrid, onAiSkipChange, onAiFillPrefsChange, aiFillSectionLabel } from "./pool-complete.js";
import { readHandHistory, rememberHand, avoidRepeats, setAvoidRepeats, onAvoidChange } from "./hand-memory.js";
import { mountPoolType } from "./pool-type.js";
import { pickStarters, refreshStarters } from "./starters.js";

// 背後預先開好的這一頁（prerender.js）：點進去之前這個房間讀的存檔被別頁改過，就重新整理。
guardPrerender("index");

const sfx = getSfx();
// 聲音引擎第一次建立要幾十毫秒：第一個手勢時先在下一輪建好，等真的要出聲時已經在了。
for (const type of ["pointerdown", "keydown"]) {
  addEventListener(type, () => setTimeout(() => sfx.warm(), 0), { once: true, capture: true, passive: true });
}
// 放牌的聲音等牌落定才響（點字盒的牌會先飛一段、拖曳放開也要落一下）。
const LAND_SFX_MS = DUR.long;

const HEAT_ZH = { activity: "活動", tease: "誘惑", flash: "走光", sex: "性愛" };
// 成品標的尺度：照實際送出的姿勢牌（2026-11-30 專案主）。新成品存了 shownHeat（null＝沒有尺度姿勢、不標）；
// 舊成品沒有這個欄位，從它的提示詞重算（不再用抽之前定的方向 heat，那個可能跟畫面對不上）。
const shotHeat = (shot) => (shot.shownHeat !== undefined ? shot.shownHeat : lex ? shownHeatOfPrompt(lex, shot.positive) : null);
const SRC_ZH = { implies: "附帶", bind: "附帶", era_anchor: "時代", repair: "補位", must_draw: "必抽", preset: "組合", fixed: "固定", group: "群組", related: "補相關" };
const SECTION_ORDER = ["subject", "feature", "clothing", "pose", "env", "style", "quality"];

let data = null;
let lex = null;
let lib = null;
let assets = null;
let settings = null;
let pool = new Set();
let orderedPins = false;
// 從卡冊帶來的牌加進了剛才那一池（不是換掉）：歡迎詞照這個說。
let handoffMerged = false;
// 疊印台、作品冊帶來的牌換掉了原本那一池：原本的那一池（greetHandoff 的「復原」用）。
let handoffReplaced = null;
// 作品冊、日誌按「照這張再印」帶來的配方（store.js 的 recipeOf）：時代、種子開機時套好，底模、LoRA 問一聲（greetRecipe）。
let handoffRecipe = null;
// 照這張再印還算數的時候（便條開著）：抽出來就是那張原來的牌，引擎、AI補牌都不多補（drawBatch）。
// key：帶過來時的牌、自由詞、種子；對不上了就收掉，恢復平常的抽法（syncRecipe）。sent：已經送印過一張。
let recipeLive = null;
// 解析池／從圖帶來的詞庫外線索（角色、作品、細節詞）：只給 v5 AI補牌作輸入參考，清空合成池時自動清掉。
let parseContext = [];
// 空池抽一次，普通重畫保留；放牌後重設，清空時再抽。
let starterPick = null;
// 合成池裡每張牌的份量（weights.js）：只記調過的（不是 1.0 的）。
let weights = new Map();
// 被同一格擠掉的牌原本的份量：按「換回」時一起回來。
const parkedWeights = new Map();
let bans = new Set();
let shots = [];
let infinite = false;
// 工作台的版本：合成池、規則每變一次加一（AI 助手用它認「模型想事情的時候，使用者自己動過了」，舊的操作不照做）。
let workVersion = 0;
// 最近一輪抽出來的成品（AI 助手的「最近一輪」）。
let lastBatch = null;
// 群組勾選跟伺服器同步（group-picks-sync.js；開頁讀完設定後才建）。
let groupPicksSync = null;
// 連線狀態（ping.js）：ok／comfy（ComfyUI 沒開）／net（連不到主機）。抽牌列的狀態字用，跟疊印台付印鈕底下那行一樣先說。
let linkNow = "ok";
// 佇列正停著等 ComfyUI 開好（gen.js 的 waitComfy）：狀態字寫「等 ComfyUI」，不寫「印製中」。不看 linkNow：燈號 6～15 秒才探一次，會慢半拍。
let comfyHeld = false;
let stopAsked = false;
// 無限抽印完一輪、還沒排下一輪的那一小段空檔：照樣算「在忙」，「停」不能在這時候閃掉。
let looping = false;
// 無限抽這一趟送出去幾張（打開開關、或開著時自己按「抽並生圖」從 0 算起）；到 ui.loopMax 就停（0＝不限）。
let loopSent = 0;
const LOOP_MAX_CHOICES = [0, 10, 20, 50, 100, 200];
const AUTO_AI_FILL_CHOICES = [5, 8, 12, 15, 20, 30, 40, 50];
const ui = S.typedLike({ suit: "all", group: "", query: "", eraOnly: true, charGender: "", favOnly: false, collapsed: matchMedia("(max-width: 63.99rem)").matches, wallCols: "auto", loopMax: 0, rulesOpen: false, autoAiFill: false, autoAiFillN: 15, autoAiFillOrder: "ai" }, S.loadUi());
if (!LOOP_MAX_CHOICES.includes(ui.loopMax)) ui.loopMax = 0;
if (!AUTO_AI_FILL_CHOICES.includes(ui.autoAiFillN)) ui.autoAiFillN = 15;
if (ui.autoAiFillOrder !== "ai" && ui.autoAiFillOrder !== "engine") ui.autoAiFillOrder = "ai";
let recentAutoAiAvoid = [];
// 抽牌時自動補過的牌，新到舊（V6 換一批規則照這個順序決定扣多少分）。
let recentAiFill = [];
let recentAiScenes = [];
// 存檔裡的花色不是現在有的（改版、壞掉）：回到「全部」，不然字盒整盒是空的。
// 「自製」不在共用的 CARD_SUITS 裡（只有 web6 有）：字盒自己多一格（有自製牌才出現）。
const MOCHI_SUITS = [...CARD_SUITS, "custom"];
if (ui.suit !== "all" && !MOCHI_SUITS.includes(ui.suit)) ui.suit = "all";
// 成品牆每排幾張：自動（照寬度，每張至少約 19rem）或固定 3～6 張（視窗太窄時自己少幾欄，每張不小於 140px）。
const WALL_COLS = ["auto", "3", "4", "5", "6"];
const $ = (id) => document.getElementById(id);

// 數字換版時只讓字面輕輕落定，讀屏仍直接讀到最後的數值。
function settleText(node, text) {
  text = t(text);
  if (!node || node.textContent === text) return;
  const delta = parseInt(text, 10) - parseInt(node.textContent, 10);
  node.textContent = text;
  cue(node, delta < 0 ? -1 : 1);
}

/* ================= 開機 ================= */

async function boot() {
  initMotion();
  // 快捷鍵說明（電腦）：頂欄的「?」、按 ? 打開（keys-help.js）。
  mountKeysHelp("mochi");
  // 新手導覽（頂欄「教學」右邊的「導覽」；第一次來會問要不要走一遍）：tour.js。
  mountTour("mochi");
  mountScreensaver();
  mountGenStatus("mochi");
  const lexUrl = document.querySelector('link[rel="preload"][href^="lexicon.json"]')?.href || "lexicon.json";
  // 自製牌（custom-cards.js）跟詞庫一起抓。
  const customP = loadCustom();
  // 卡片群組（card-groups.js）：背景讀，抽牌時用；讀不到也照常開（勾選不會被清掉）。
  loadGroups();
  onGroupsChange(() => skelPicker?.repaint());
  try {
    const [lexicon, manifest] = await Promise.all([
      fetch(lexUrl).then((r) => r.json()),
      fetch(document.querySelector('link[rel="preload"][href^="cards/manifest.json"]')?.href || "cards/manifest.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    ]);
    data = lexicon;
    // 抽牌在背景執行緒做（draw-pool.js）。詞庫這邊抓到了（進了瀏覽器快取）才叫它去讀：同時抓會下載兩次。
    warmDrawWorker(new URL(lexUrl, location.href).href);
    lex = indexLexicon(data);
    lib = buildLibrary(data, { ratingBlocked });
    setCharacterBan(data.characterBan);
    // 自製牌不擋開頁：已經讀到的先放進牌庫，還沒回來的到了再補（見下面 onCustomChange）。
    addCustomToLib(lib);
    customShown = customList();
    assets = withCustomArt(createAssets(manifest));
  } catch (err) {
    // 連線問題（手機網路斷一下、伺服器沒開）：說「連不到主機」、給重試；不是叫人用 start.bat 開。
    if (isNetError(err)) return bootFailed(err);
    $("work").replaceChildren(el("p", { class: "pool-empty" }, "讀不到詞庫。請用 start.bat 開，而不是直接點 HTML。", el("br"), String(err)));
    return;
  }

  const stored = S.loadSettings();
  settings = sanitizeSettings(stored || FIRST_RUN_SETTINGS, data);
  // 池子不存：重新整理就是空的。從別的房間回來（同一個分頁）拿回剛才那一池（store.js 的 loadTab）。
  // 交接過來的：疊印台、作品冊帶的是一整組，換成那一組；卡冊帶的是幾張單牌，加進剛才那一池。
  // 自製牌可能還沒讀回來（不擋開頁）：先留著，讀回來再補成員（onCustomChanged）。
  const handoff = S.takePool().filter((t) => lib.byTag.has(t) || isCustomTag(t));
  let mergedBans = null;
  const before = S.loadTab(S.TAB_POOL);
  orderedPins = !!before?.orderedPins && (!handoff.length || S.handoffFrom === "book");
  const kept = before && Array.isArray(before.tags) ? before.tags.filter((t) => lib.byTag.has(t) || isCustomTag(t)) : [];
  const keptCtx = before && Array.isArray(before.parseContext) ? before.parseContext.filter((t) => typeof t === "string" && t.trim()).slice(0, 24) : [];
  const handoffCtx = Array.isArray(S.handoffContext) ? S.handoffContext : [];
  if (handoff.length && S.handoffFrom === "book" && kept.length) {
    let pinned = new Set(kept);
    let banned = new Set(S.loadBans().filter((t) => lib.byTag.has(t)));
    for (const t of handoff) ({ pinned, userBanned: banned } = applyPin(lex, pinned, banned, t, pinOpts()));
    pool = pinned;
    parseContext = [...new Set([...keptCtx, ...handoffCtx])].slice(0, 24);
    handoffMerged = true;
    // 廢字簍等真的點進來才寫回去：背後預開的這一頁沒被點開的話（例如在卡冊又按一次「＋」收回、或根本沒回墨池），
    // 不能先把共用的廢字簍改掉（2026-11-20 第五輪 Opus：卡冊按「＋」約 1.5 秒後，廢字簍裡那張就永久不見了）。
    mergedBans = banned;
    // 原本就在池裡的保留原份量；這次從卡冊帶來、便條寫了份量的（例如成品「加入合成池」）用便條裡的。
    // 池裡本來就有、份量又不一樣的那張，卡冊送出前已經在確認窗列出「份量變更」、使用者按了確定，所以也照便條。
    // 便條沒寫份量的（牌上的「＋」）不動原份量。
    // 以前只拿舊池的：池裡先有一張無關的牌，成品的 (red hair:1.2) 就回到 1.0（2026-11-20 第五輪檢查）。
    const brought = Object.entries(S.handoffWeights || {}).filter(([t]) => handoff.includes(t));
    weights = new Map([...Object.entries(before.weights || {}), ...brought].filter(([t, w]) => pool.has(t) && Number.isFinite(Number(w)) && Number(w) !== 1).map(([t, w]) => [t, Number(w)]));
  } else if (handoff.length) {
    // 疊印台、作品冊帶來的是一整組：換掉原本那一池，但記著，提示上給「復原」拿回來。
    if (kept.length && kept.some((t) => !handoff.includes(t))) handoffReplaced = { orderedPins: !!before?.orderedPins, tags: kept, weights: { ...(before?.weights || {}) }, ai: [...aiFilled] };
    pool = new Set(handoff);
    parseContext = [...handoffCtx];
    weights = new Map(Object.entries(S.handoffWeights).filter(([t, w]) => pool.has(t) && w !== 1));
  } else {
    pool = new Set(kept);
    parseContext = keptCtx;
    weights = new Map(Object.entries(before?.weights || {}).filter(([t, w]) => pool.has(t) && w !== 1));
  }
  // 卡冊送來、偏好卡牌、上次留著的自製牌：裡面的牌補釘上（交接只帶自製牌本身那個名字）。
  ensureCustomMembers();
  // 開頁時自製牌還沒讀回來：回來了照「換了」處理（牌庫補上、池子裡的補成員、重畫）。
  // 第一次就讀不到（loadCustom 回空陣列、不記下來）：不當成「自製牌都沒了」—— 池裡上次留著的自製牌不拿掉，等下次讀到。
  customP.then((list) => list === customList() && onCustomChanged(list));
  onCustomChange(onCustomChanged);
  function onCustomChanged(list = customList()) {
    // 同一份只處理一次（開頁那次讀回來，通知和 customP 都會叫到）。
    if (list === customShown) return;
    const old = customShown;
    customShown = list;
    addCustomToLib(lib, list);
    syncEditedCustoms(old);
    // 刪掉的自製牌：池子裡那一格拿掉（它帶進來的牌留著，照一般的牌畫）。
    for (const t of [...pool]) if (isCustomTag(t) && !lib.byTag.has(t)) pool.delete(t);
    ensureCustomMembers();
    renderLibraryChrome();
    renderLibrary();
    commitPins();
  }
  // 照這張再印：時代跟著那張（抽到「混合」的就是混合），種子固定成那一顆。底模、LoRA 不自己換（greetRecipe 問）。
  handoffRecipe = handoff.length ? S.handoffRecipe : null;
  if (handoffRecipe) {
    const era = handoffRecipe.era;
    const prev = settings;
    if (era === "mixed") settings = sanitizeSettings({ ...settings, eras: [...ERAS], eraMix: true }, data);
    else if (ERAS.includes(era)) settings = sanitizeSettings({ ...settings, eras: [era], eraMix: false }, data);
    // 尺寸：墨池有的那幾種（sizes.js）才換；作品冊記的是 Hires 之後的大小時就照現在的（招呼語會說一聲）。
    const size = SIZES.find((s) => s.w === handoffRecipe.width && s.h === handoffRecipe.height);
    if (size) settings = sanitizeSettings({ ...settings, width: size.w, height: size.h }, data);
    // 同上：設定等點進來才存（預開沒被點開的頁不能改共用的設定）。
    if (settings !== prev) whenActive(() => saveSettings(prev));
    if (handoffRecipe.seed != null) useSeed(handoffRecipe.seed);
    // 自由詞也照那張：換成那張裡詞庫沒有的字。原本打的不混進去，跟原本的牌一起記著，「復原」拿得回來。
    const words = (handoffRecipe.extra || []).filter((x) => !isBannedWord(x));
    if (freeTerms.length && freeTerms.join("\n") !== words.join("\n")) {
      handoffReplaced ||= { orderedPins: !!before?.orderedPins, tags: kept, weights: { ...(before?.weights || {}) }, ai: [...aiFilled] };
      Object.assign(handoffReplaced, { free: freeTerms, lost: kept.filter((t) => !pool.has(t)).length });
    }
    freeTerms = words;
    whenActive(saveFreeTerms);
  }
  addEventListener("pagehide", () => S.saveTab(S.TAB_POOL, { orderedPins, tags: [...pool], weights: Object.fromEntries(weights), ...(parseContext.length ? { parseContext } : {}) }));
  const languageState = takeLanguageState();
  if (languageState) {
    orderedPins = !!languageState.orderedPins;
    // 自製牌這時多半還沒讀回來：先留著（跟上面換房間回來一樣），以前切一次中英文就不見了（2026-12-24）。
    pool = new Set((languageState.pool || []).filter((tag) => lib.byTag.has(tag) || isCustomTag(tag)));
    if (Array.isArray(languageState.parseContext)) parseContext = languageState.parseContext;
    weights = new Map(Object.entries(languageState.weights || {}).filter(([tag]) => pool.has(tag)));
    freeTerms = cleanFreeTerms(languageState.freeTerms);
    saveFreeTerms();
  }
  // 卡冊交接剛算好的廢字簍（還沒寫回存檔，等點進來才寫）優先。
  bans = new Set((mergedBans ? [...mergedBans] : S.loadBans()).filter((t) => lib.byTag.has(t)));
  bansSeen = new Set(S.loadBans().filter((t) => lib.byTag.has(t)));
  if (mergedBans) whenActive(storeBans);
  // 重新整理就把沒印出來的清掉（失敗、取消、停掉的）：以前它們一直留在牆上掛著「再試一次」。
  // 留下的：印好的、只抽牌的（本來就沒要印）、畫到一半還接得回去的、剛剛還排著的（去別頁晃一下回來）。
  const saved = S.loadShots();
  shots = saved.filter((s) => s.status === "done" || s.status === "drawn" || (s.live && s.job) || S.stillWaiting(s));
  // 上次畫到一半就重新整理（或關掉分頁）的那張：伺服器還留著一陣子，接回去。
  const resumable = shots.filter((s) => s.live && s.job);
  for (const s of resumable) s.status = "queued";
  // 還排著沒送出去的：接在後面照原本的順序印（牆上新的在前面，所以倒過來）。
  const waiting = shots.filter((s) => S.stillWaiting(s)).reverse();
  for (const s of waiting) s.status = "queued";
  // 讀進來的跟這頁自己會存的樣子對齊：別的墨池分頁排著、印好了，這頁才換得過來（不然永遠「排隊中」）。
  S.settleShots(shots);
  // 寫回存檔等點進去才做：背後預開的墨池（prerender.js）沒被點開的話，不能把印壞的從存檔刪掉 ——
  // 另一個開著的墨池分頁會跟著把它們從牆上拿掉，人卻沒重新整理過。
  if (shots.length !== saved.length) whenActive(() => S.saveShots(shots));

  buildHand();
  buildTrashPanel();
  buildPicker();
  initLoraPicker({ gallery: true, motion: { DUR, CURVE, css } });
  initWorkflow({ sampling: true, faceFix: true, gallery: true, motion: { DUR, CURVE, css } });
  discord = mountDiscord(zh, "墨池", { lib: () => lib });
  reserveVram();
  pingLoop((st) => {
    linkNow = st;
    renderOffline();
  });
  // 內建引擎預熱中：「ComfyUI 沒開」那一行改寫進度（數字變了才來一次，只換字，不重建節點）
  onEngineWarm(renderOffline);

  renderRating();
  // 分級左邊的「不限制」（rating-free.js）：開著所有牌不受分級限制，分級鈕照樣選圖本身的分級。
  ratingFreePaint = mountRatingFree({
    get: () => settings.ratingFree,
    set: (on) => {
      setSettings({ ratingFree: on });
      poolType?.invalidateGhost();
      renderRating();
      renderLibrary();
      renderPool();
      renderRules();
    },
  });
  wireCardSearch($("lib-q"), $("lib-q").parentElement);
  renderLibraryChrome();
  renderLibrary();
  renderPool();
  greetHandoff();
  greetRecipe();
  renderRules();
  renderGoBar();
  renderWall();
  // 問原圖還在不在：等點進去才問（預開的頁問了也記不住，點進去又得問一輪）。
  whenActive(() => setTimeout(sweepShots, 1500));
  $("wall-start").addEventListener("click", () => $("go-bar").querySelector(".btn-primary")?.click());
  renderTrash();
  // AI 助手（實驗功能，預設關）：聊天室透過 assistantCtx() 讀寫這一頁的工作台，跟手動操作走同一條路。
  mountAssistant({ ctx: assistantCtx() });
  mountEngineLab();
  // 群組勾選：所有裝置共用一份（存在伺服器）。別台改了：換成那一份、規則區重畫。
  groupPicksSync = syncGroupPicks({
    get: () => settings.groups,
    apply: (picks) => {
      const prev = settings;
      settings = sanitizeSettings({ ...settings, groups: picks }, data);
      saveSettings(prev);
      renderRules();
      groupPicksApi?.refresh();
    },
  });
  // 別的墨池分頁收藏、Hires、印好了：這邊那張跟著換（tab-sync.js 的三方比對，這邊沒動過的才換）。
  // 別的分頁（卡冊、作品冊、另一個墨池）改了分級、不限制、時代…：這邊跟著換、重畫，不然之後一存又寫回舊的。
  onOtherTab(S.SETTINGS_KEY, (v) => {
    if (!v || typeof v !== "object") return;
    // 別的分頁拿掉的尺度格記憶、群組勾選這邊也拿掉（tab-sync.js mergeOtherTabSettings）。
    settings = sanitizeSettings(mergeOtherTabSettings(settings, settingsWithHeatCells(v, data)), data);
    workVersion++;
    renderRating();
    renderLibrary();
    renderPool();
    renderRules();
    renderGoBar();
    // 開著的姿勢群組面板（尺度格的小分類、張數）跟著換數字，姿勢膠囊的「調過」小點也是。
    syncHeatSubsBoxes();
    // 群組膠囊和開著的群組面板（勾選、抽法、摘要）也跟著換。
    groupPicksApi?.refresh();
    hand?.update();
  });
  // 別的墨池分頁封鎖、撿回來的：這邊的廢字簍跟著換。已經在這邊合成池裡的不拿掉（池中的牌一律進圖）。
  onOtherTab(S.BANS_KEY, (v) => {
    if (!Array.isArray(v)) return;
    const now = new Set(v);
    const was = [...bans].sort().join("|");
    for (const t of [...bans]) if (bansSeen.has(t) && !now.has(t)) bans.delete(t);
    for (const t of now) if (!pool.has(t) && lib.byTag.has(t)) bans.add(t);
    bansSeen = new Set([...bans].filter((t) => now.has(t)));
    if ([...bans].sort().join("|") === was) return;
    workVersion++;
    renderTrash();
    repaintLibrary();
    hand?.update();
  });
  S.syncShots({
    list: () => shots,
    adopt: (list) => {
      for (const t of list) {
        const s = shots.find((x) => x.id === t.id);
        if (s) updateShot(S.applyStored(s, t));
      }
    },
    // 另一個分頁撤下的（這邊沒動過）：這邊也從牆上拿掉。在這邊排著、在印的不動。
    // 存檔中途叫到的：等這一輪做完再動牆。
    gone: (ids) =>
      setTimeout(() => {
        const away = new Set(ids);
        const drop = new Set(shots.filter((s) => away.has(s.id) && !shotBusy(s)));
        if (!drop.size) return;
        wallFlip(() => {
          for (let i = shots.length - 1; i >= 0; i--) if (drop.has(shots[i])) shots.splice(i, 1);
          for (const s of drop) document.querySelector(`.shot[data-id="${s.id}"]`)?.remove();
        });
        syncWallEmpty(shots.length > 0);
        renderGoBar();
      }, 0),
  });
  // 接著印、接回 Hires：背後預先開好的頁（prerender.js）等點進去才做，沒點進去的頁會被丟掉，那時送出去就白印了。
  // 只有一個墨池分頁接（tab-sync.js 的 whenPrinter）：另一個分頁也開著的話，排著的那幾張由它印，這邊只看。
  // 它關掉才輪到這邊：那時存檔可能已經印掉了，重讀一次還在排的才接。
  // 這頁排的（重新整理前）、或排它的那個分頁已經關掉、重新整理過的：不等「負責印」的分頁，這頁直接接著印。
  // 排它的分頁還開著（它自己的佇列裡有）的不動。同一張兩個分頁都接也只畫一次（reserved 編號，伺服器只畫一次）。
  whenActive(async () => {
    S.holdOwner();
    const held = await S.heldLocks();
    if (!held) return;
    // 沒記排它的分頁（這版之前存的）：認不出來，也當成沒人接（卡在牆上的就是這些）。
    const orphan = (s) => (!s.owner || s.owner === S.tabId || !held.has(S.ownerLock(s.owner))) && !generator.holds(s) && s.status === "queued";
    const back = resumable.filter(orphan);
    const queued = waiting.filter(orphan);
    for (const s of back) generator.resume(s);
    for (const s of queued) generator.enqueue(s, { reserved: s.reserved });
    if (queued.length) toast(`接著印剛才排著的 ${queued.length} 張`);
    // Hires 也一樣：這頁做到一半重新整理的，別的墨池分頁不會替它接（11-27 只修了付印）。
    // 沒記是哪個分頁做的（更新前開始的）這裡不搶，留給下面「負責印」的那頁：每一頁都接的話，還原過的原圖會被蓋回去。
    for (const s of shots) {
      const j = s.hiresJob;
      if (s.status === "done" && j?.owner && (j.owner === S.tabId || !held.has(S.ownerLock(j.owner)))) hiresRun.resume(s, j);
    }
  });
  whenActive(() => whenPrinter("mochi", (first) => {
    printerHere = true;
    let resumeNow = resumable;
    let waitNow = waiting;
    if (!first) {
      const stored = new Map(S.peekShots().map((t) => [t.id, t]));
      resumeNow = shots.filter((s) => {
        const t = stored.get(s.id);
        if (!t || !t.live || !t.job || t.status === "done") return false;
        s.job = t.job;
        return true;
      });
      waitNow = shots.filter((s) => S.stillWaiting(stored.get(s.id))).reverse();
      for (const s of waitNow) s.reserved = stored.get(s.id).reserved;
    }
    // 上面已經接過來的（這頁自己排的、排它的分頁不在了）不再排一次。
    resumeNow = resumeNow.filter((s) => !generator.holds(s));
    waitNow = waitNow.filter((s) => !generator.holds(s));
    for (const s of resumeNow) generator.resume(s);
    for (const s of waitNow) generator.enqueue(s, { reserved: s.reserved });
    if (waitNow.length) toast(`接著印剛才排著的 ${waitNow.length} 張`);
    // Hires 做到一半就重新整理的：接回去。別的分頁關掉才輪到這邊時，照「現在的存檔」決定還有沒有要接的
    // （那邊可能已經做完、或還原原圖了；開機時讀到的編號是舊的）。
    const storedNow = first ? null : new Map(S.peekShots().map((t) => [t.id, t]));
    for (const s of shots) {
      const job = first ? s.hiresJob : storedNow.get(s.id)?.hiresJob || null;
      if (!first) s.hiresJob = job;
      if (s.status === "done" && job) hiresRun.resume(s, job);
    }
  }));
  for (const root of [$("lib-grid"), $("pool-well"), $("wall"), hand?.fan]) {
    attachPeek(root, ".card[data-tag]", peekInfo, root === $("lib-grid") ? 350 : undefined);
    // 牌拿在手上：滑過跟著游標微微傾斜、插畫上一道反光（card-tilt.js）。
    attachTilt(root);
  }
  sizeCards($("lib-grid"));
  // 觸控裝置沒有實體鍵盤：搜尋框不提「按 /」（手機上只會把提示擠到看不完）。
  if (matchMedia("(hover: none)").matches) $("lib-q").placeholder = $("lib-q").placeholder.replace(/\s*[（(](?:按|press)[^）)]*[）)]/, "");
  document.addEventListener("keydown", onKey);
  settleMotion();
  rememberBootSize();
  warmSearchSoon();
  // 開好了：左右相鄰的房間在背後先開好，換過去不用再等開頁（prerender.js）。
  whenActive(prerenderNeighbors);
  addEventListener("mochi:before-language-change", (event) => {
    event.detail.state = { orderedPins, pool: [...pool], weights: Object.fromEntries(weights), parseContext, freeTerms };
    S.saveShots(shots);
  });
}

/** 開好之後閒下來，分幾次把每張牌的搜尋鍵算好（card-search.js 的 warmSearchKeys）。沒有 requestIdleCallback 就不做。 */
function warmSearchSoon(from = 0) {
  if (typeof requestIdleCallback !== "function" || !lib) return;
  requestIdleCallback((deadline) => {
    const next = warmSearchKeys(lib.cards, from, deadline);
    if (next >= 0) warmSearchSoon(next);
  }, { timeout: 4000 });
}

function saveSettings(prev) {
  S.saveSettings(settingsToWrite(settingsWithHeatCells(S.loadSettings(), data), prev, settings));
}

function setSettings(patch) {
  const prev = settings;
  settings = sanitizeSettings({ ...settings, ...patch }, data);
  saveSettings(prev);
  if (patch.counts) updateDrawSummary();
  // 空池的說明照「每段抽幾個是不是全 0」寫：數字換了要跟著換。
  if (!pool.size && ["feature", "clothing", "pose", "env"].some((k) => prev.counts?.[k] !== settings.counts?.[k])) renderPool();
  if (["feature", "clothing", "pose", "env"].some((k) => prev.counts?.[k] !== settings.counts?.[k])) syncAutoAiFillHint();
  workVersion++;
  // 群組勾選所有裝置共用（group-picks-sync.js）：這台改了就送上去。
  if (picksKey(prev.groups) !== picksKey(settings.groups)) groupPicksSync?.push();
  // 規則換了（分級…）：托盤上出不了的牌要重新蓋章／拿掉章。
  hand?.update();
  // 詳情裡的相關牌：分級換了，擋掉的那幾張收起來。
  refreshRelated();
}

function saveUi() {
  S.saveUi({ suit: ui.suit, group: ui.group, eraOnly: ui.eraOnly, collapsed: ui.collapsed, charGender: ui.charGender, favOnly: ui.favOnly, wallCols: ui.wallCols, loopMax: ui.loopMax, rulesOpen: ui.rulesOpen, autoAiFill: ui.autoAiFill, autoAiFillN: ui.autoAiFillN, autoAiFillOrder: ui.autoAiFillOrder });
}

/* ================= 分級與 Comfy ================= */

let ratingFreePaint = null;

function renderRating() {
  const box = $("rating");
  syncChoices(box, "aria-checked",
    ...["general", "sensitive", "questionable", "explicit"].map((r) =>
      el(
        "button",
        {
          type: "button",
          role: "radio",
          "aria-checked": settings.rating === r ? "true" : "false",
          dataset: { v: r },
          onclick: (e) => {
            const focused = document.activeElement === e.currentTarget;
            setSettings({ rating: r });
            poolType?.invalidateGhost(); // 打字時的補牌建議跟著分級重問
            renderRating();
            const selected = box.querySelector('[aria-checked="true"]');
            if (focused) selected?.focus({ preventScroll: true });
            seat(selected);
            renderLibrary();
            renderPool();
            renderRules();
          },
        },
        RATING_LABEL[r]
      )
    )
  );
  ratingFreePaint?.();
}


/* ================= 字盒 ================= */

function renderLibraryChrome() {
  const tabs = $("suit-tabs");
  syncChoices(tabs, "aria-pressed",
    el("button", { class: "suit-tab pressable", type: "button", "aria-pressed": ui.suit === "all" ? "true" : "false", onclick: (e) => pickSuit("all", e.currentTarget) }, "全部"),
    ...MOCHI_SUITS.filter((s) => s !== "custom" || ui.suit === "custom" || lib.cards.some((c) => c.suit === "custom")).map((s) =>
      el(
        "button",
        { class: "suit-tab pressable", type: "button", style: `--suit: var(--suit-${s})`, "aria-pressed": ui.suit === s ? "true" : "false", onclick: (e) => pickSuit(s, e.currentTarget) },
        el("b", { class: "suit-glyph", "aria-hidden": "true" }, CARD_SUIT_INFO[s].glyph),
        CARD_SUIT_INFO[s].zh
      )
    )
  );
  // 電腦字盒密度只改欄數，保留搜尋、選牌與捲動位置，不重建卡牌。
  const compact = $("lib-compact");
  const densityKey = "mochi.library.compact.v1";
  try { compact.setAttribute("aria-pressed", String(localStorage.getItem(densityKey) === "true")); } catch {}
  compact.onclick = () => {
    const scroller = $("lib-scroll");
    const grid = $("lib-grid");
    const next = compact.getAttribute("aria-pressed") !== "true";
    resizeCardGrid(grid, ":scope > .card", () => scroller.getBoundingClientRect(), () => {
      const top = scroller.getBoundingClientRect().top;
      const anchor = [...grid.querySelectorAll(":scope > .card")].find(card => card.getBoundingClientRect().bottom > top);
      const before = anchor?.getBoundingClientRect().top;
      compact.setAttribute("aria-pressed", String(next));
      if (anchor) {
        const after = anchor.getBoundingClientRect();
        scroller.scrollTop += after.top - Math.max(before, top - after.height + 20);
      }
    });
    try { localStorage.setItem(densityKey, String(next)); } catch {}
  };
  const q = $("lib-q");
  q.value = ui.query;
  q.oninput = () => {
    // 助手正借著搜尋框找字：你一打字，框就是你的了（它不再接著找、這一輪結束也不收回）。
    if (libPeekSaved) {
      libPeekSaved = null;
      libPeekTaken = true;
    }
    ui.query = q.value.trim();
    // 手機上字盒收著只露一排：開始找字就展開，找到的牌才看得到。
    if (ui.query) expandLibrary();
    q.closest(".lib-search").dataset.typing = ui.query ? "true" : "false";
    searchSoon();
  };
  q.onkeydown = libSearchKeys;
  q.onfocus = markEnterTarget;
  q.onblur = markEnterTarget;
  q.title = "Enter 放進第一張，↓ 走進字盒";
  $("lib-grid").onkeydown = libKeys;
  $("lib-toggle").onclick = () => {
    // 手機：字盒是抽屜，按鈕是「挑牌」。
    if (pickerMode()) return pickerOpen ? closePicker() : openPicker();
    ui.collapsed = !ui.collapsed;
    saveUi();
    syncCollapse();
  };
  syncCollapse();
}

/** 手機上字盒收著時展開（點花色、開始找字）。寬螢幕沒有收合，什麼都不做。 */
function expandLibrary() {
  if (pickerMode()) return;
  if (!ui.collapsed || !matchMedia("(max-width: 63.99rem)").matches) return;
  ui.collapsed = false;
  saveUi();
  syncCollapse();
}

function syncCollapse() {
  if (pickerMode()) {
    // 抽屜模式不用「收起／展開」：牌格永遠完整，收著時整個字盒只剩標題列。
    $("library").dataset.collapsed = "false";
    $("lib-toggle").textContent = "挑牌";
    $("lib-toggle").setAttribute("aria-expanded", pickerOpen ? "true" : "false");
    return;
  }
  $("library").dataset.collapsed = ui.collapsed ? "true" : "false";
  $("lib-toggle").textContent = ui.collapsed ? "展開全部" : "收起字盒";
  $("lib-toggle").setAttribute("aria-expanded", ui.collapsed ? "false" : "true");
}

/* ================= 手機：字盒變成挑牌抽屜 =================
 * 手機上字盒收著只露一排半、展開又是頁面裡再捲一層，兩層捲動很容易滑錯。
 * 改成：收著只剩標題列和一顆「挑牌」；按下去字盒本身從底部滑上來（幾乎全螢幕、背後一層暗幕），
 * 搜尋、花色、細分類、點牌、長按看詳情、拖曳都是原本那一套。底部一條「合成池 N 張・完成」，
 * 點牌時牌飛進這個數字。握把往下拉、iPhone 從左邊緣滑的「返回」、Esc、點暗幕都會收起來。
 * 只在手機寬度（≤ 40rem）；平板、桌面照舊。 */

const pickerMQ = matchMedia("(max-width: 40rem)");
let pickerOpen = false;
// 打開抽屜那一刻合成池裡有哪些牌：收起來時比一比，新放進去的那幾張要落定給人看（greetPicked）。
let pickerFrom = null;
let pickerHold = null;
const pickerMode = () => pickerMQ.matches;

function buildPicker() {
  const lib = $("library");
  const grip = el("div", { class: "picker-grip", "aria-hidden": "true" });
  lib.prepend(grip);
  const foot = el(
    "div",
    { class: "picker-foot" },
    el("span", { class: "picker-count", id: "picker-count" }),
    el("button", { class: "btn btn-primary picker-done", type: "button", onclick: () => closePicker() }, "完成")
  );
  lib.append(foot);
  const scrim = el("div", { class: "picker-scrim", id: "picker-scrim", hidden: true, onclick: () => closePicker() });
  lib.after(scrim);
  pickerHold = el("div", { class: "picker-hold", "aria-hidden": "true", hidden: true });
  lib.before(pickerHold);
  swipeDown(grip, lib);
  addEventListener("popstate", () => {
    if (pickerOpen) closePicker({ fromHistory: true });
  });
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && pickerOpen && !document.querySelector(".overlay")) closePicker();
  });
  pickerMQ.addEventListener?.("change", () => {
    if (!pickerMode() && pickerOpen) closePicker();
    syncCollapse();
    // 跨過手機寬度：字盒換一種畫法（只留畫面附近的牌 ↔ 一路往下補）。
    renderLibrary();
    // 轉向時更新空池的挑牌／搜尋入口。
    if (!pool.size) renderPool();
  });
  updatePickerFoot();
}

/*
 * 手機挑牌抽屜打開、收起時，底下浮著的那幾樣（抽牌列、廢字簍、偏好卡牌、標題旁的「挑牌」）
 * 淡出、淡入，不是一格不見、一格冒出來（2026-11-21）。抽屜打開時它們被 CSS 藏起來（visibility），
 * 所以淡出用一份複本：疊在原位、放在 <body> 外面（不吃「抽屜開著就藏」那條規則），淡完拿掉。
 */
const PICKER_FLOATERS = ".trash, .go-float, .fav-hand, .tray-bridge, #lib-toggle";
function floatersAway() {
  if (reducedMotion()) return;
  for (const n of document.querySelectorAll(PICKER_FLOATERS)) {
    const r = n.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || getComputedStyle(n).visibility === "hidden") continue;
    const c = n.cloneNode(true);
    for (const x of [c, ...c.querySelectorAll("[id]")]) x.removeAttribute("id");
    c.setAttribute("aria-hidden", "true");
    c.inert = true;
    c.classList.add("ghost-item");
    // 量到的 r 已經含 CSS 的 transform／translate：複本的位移全部歸零，才會落在原位。
    Object.assign(c.style, { position: "fixed", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", margin: "0", right: "auto", bottom: "auto", zIndex: "60", pointerEvents: "none", transition: "none", animation: "none", transform: "none", translate: "none", scale: "none", rotate: "none" });
    document.documentElement.append(c);
    const a = c.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(10px) scale(0.97)" }], { duration: DUR.short, easing: css(CURVE.exit), fill: "forwards" });
    const drop = () => dropAnimated(c);
    a.onfinish = drop;
    a.oncancel = drop;
    setTimeout(drop, DUR.short + 150);
  }
}
function floatersBack() {
  if (reducedMotion()) return;
  for (const n of document.querySelectorAll(PICKER_FLOATERS)) {
    if (!n.getClientRects().length || getComputedStyle(n).visibility === "hidden") continue;
    n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.medium, delay: DUR.micro, easing: css(CURVE.out), fill: "backwards" });
  }
}

function openPicker() {
  if (pickerOpen || !pickerMode()) return;
  pickerOpen = true;
  pickerFrom = new Set(pool);
  const lib = $("library");
  // 字盒離開版面（變成固定在底部的抽屜）時，原位墊一塊一樣高的空白：背後的頁面不會跳。
  pickerHold.style.height = lib.getBoundingClientRect().height + "px";
  pickerHold.hidden = false;
  floatersAway();
  document.body.dataset.picker = "open";
  document.documentElement.style.overflow = "hidden";
  lib.setAttribute("role", "dialog");
  lib.setAttribute("aria-modal", "true");
  $("picker-scrim").hidden = false;
  $("lib-toggle").setAttribute("aria-expanded", "true");
  try {
    history.pushState({ mochiPicker: true }, "");
  } catch {
    /* 不能動歷史紀錄就算了：照樣用按鈕收 */
  }
  updatePickerFoot();
  // 字盒平常就跟著花色、搜尋、池子重畫，打開時已經是最新的：不再整盒重建（慢手機上抽屜要等 240ms 才開始滑）。
  // 還沒畫過（開機到一半就點）才畫。
  if (!$("lib-grid").querySelector(".card")) renderLibrary();
  // 收著的時候抽屜沒有高度，量不出一排多高：打開了再照捲到的地方畫。
  else if (libWin?.active) requestAnimationFrame(() => libWin.update());
  if (!reducedMotion()) {
    lib.animate([{ transform: "translateY(100%)" }, { transform: "none" }], { duration: DUR.long, easing: css(CURVE.out) });
    $("picker-scrim").animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.medium, easing: css(CURVE.out) });
  }
  lib.querySelector(".picker-done")?.focus({ preventScroll: true });
  lib.addEventListener("keydown", pickerTrap);
}

/** 挑牌抽屜是對話框：Tab 在抽屜裡繞，不要走進被暗幕蓋住的合成池、成品牆（外接鍵盤、輔助使用）。 */
function pickerTrap(e) {
  if (e.key !== "Tab" || !pickerOpen) return;
  const lib = $("library");
  const items = [...lib.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((n) => !n.disabled && !n.closest("[inert]") && n.getClientRects().length);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function closePicker({ fromHistory = false } = {}) {
  if (!pickerOpen) return;
  pickerOpen = false;
  const lib = $("library");
  lib.removeEventListener("keydown", pickerTrap);
  const done = () => {
    if (pickerOpen) return;
    delete document.body.dataset.picker;
    document.documentElement.style.overflow = "";
    lib.removeAttribute("role");
    lib.removeAttribute("aria-modal");
    lib.style.transform = "";
    $("picker-scrim").hidden = true;
    pickerHold.hidden = true;
    $("lib-toggle").setAttribute("aria-expanded", "false");
    $("lib-toggle").focus({ preventScroll: true });
    floatersBack();
    greetPicked();
  };
  if (!fromHistory && history.state && history.state.mochiPicker) {
    try {
      history.back();
    } catch {
      /* 沒關係 */
    }
  }
  if (reducedMotion()) return done();
  const from = lib.style.transform || "none";
  const a = lib.animate([{ transform: from }, { transform: "translateY(100%)" }], { duration: DUR.short, easing: css(CURVE.exit), fill: "forwards" });
  $("picker-scrim").animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.short, easing: css(CURVE.exit), fill: "forwards" });
  const finish = () => {
    a.cancel();
    for (const x of $("picker-scrim").getAnimations()) x.cancel();
    done();
  };
  a.onfinish = finish;
  setTimeout(() => !pickerOpen && document.body.dataset.picker && finish(), DUR.short + 80);
}

/**
 * 抽屜收起來之後：這次挑進合成池的牌一張張微微浮起、落定（跟從卡冊帶來的同一種，幅度小一點）。
 * 以前抽屜一收，合成池就已經是新的樣子，看不出剛才放了哪幾張。畫面外的不動。
 */
function greetPicked() {
  const from = pickerFrom;
  pickerFrom = null;
  if (!from || reducedMotion()) return;
  const added = [...pool].filter((t) => !from.has(t)).map(poolNode).filter(Boolean);
  const seen = added.filter((n) => {
    const r = n.getBoundingClientRect();
    return r.width && r.bottom > 0 && r.top < innerHeight;
  });
  seen.slice(0, 12).forEach((n, i) =>
    n.animate(
      [{ transform: "translateY(-14px) scale(1.06)", filter: "brightness(1.12)" }, { transform: "none", filter: "none" }],
      { duration: DUR.long, delay: DUR.micro + i * 50, easing: css(CURVE.settle), fill: "backwards" }
    )
  );
}

/** 握把往下拉：超過 90px 或甩一下就收起，不到就彈回。 */
function swipeDown(grip, sheet) {
  let drag = null;
  const startOn = (node) => {
    node.addEventListener("pointerdown", (e) => {
      if (!pickerOpen || e.pointerType === "mouse") return;
      drag = { id: e.pointerId, y: e.clientY, t: performance.now(), dy: 0 };
      try {
        node.setPointerCapture(e.pointerId);
      } catch {
        /* 照樣處理 */
      }
    });
    node.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const raw = e.clientY - drag.y;
      drag.dy = raw > 0 ? raw : raw / 6;
      sheet.style.transform = `translateY(${drag.dy.toFixed(1)}px)`;
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { dy, t } = drag;
      drag = null;
      const speed = dy / Math.max(1, performance.now() - t);
      if (dy > 90 || (dy > 24 && speed > 0.6)) return closePicker();
      if (dy && !reducedMotion()) sheet.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: DUR.medium, easing: css(CURVE.settle) });
      sheet.style.transform = "";
    };
    node.addEventListener("pointerup", end);
    node.addEventListener("pointercancel", end);
  };
  startOn(grip);
  startOn(sheet.querySelector(".panel-head"));
}

function updatePickerFoot() {
  const n = $("picker-count");
  if (!n) return;
  const count = [...pool].filter((t) => lib.byTag.has(t)).length;
  // 偏好卡牌在挑牌、廢字簍開著時，點字盒的牌不是放進合成池：底下這行直接講點了會怎樣。
  // 電腦版有字盒那圈虛線；手機的抽屜把那兩個開關蓋在後面，以前這裡照樣寫「合成池還是空的」，
  // 人以為在挑牌，其實一路在封鎖。
  const mode = isAiSkipEditing() ? "aif-skip" : hand?.editing ? "hand" : trashPanel?.isOpen ? "trash" : "";
  const text =
    mode === "aif-skip" ? (english ? `Click card = Skip in Smart Fill (${readAiSkip().length})` : `點牌＝加入補牌跳過（${readAiSkip().length}）`)
    : mode === "hand" ? `點牌＝加進偏好卡牌 ${handCount()}`
    : mode === "trash" ? `點牌＝丟進廢字簍（${bans.size}）`
    : count ? `合成池 ${count} 張` : "合成池還是空的";
  n.parentElement.dataset.mode = mode;
  if (n.textContent !== t(text)) {
    n.textContent = text;
    if (pickerOpen && !reducedMotion()) n.animate([{ transform: "translateY(5px)", opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: DUR.short, easing: css(CURVE.out) });
  }
}

/** 抽屜開著時放牌：牌的影子飛進底下那個「合成池 N 張」，數字彈一下（不跳「看合成池」提示）。 */
function tuckIntoPicker(tag, from) {
  const card = lib.byTag.get(tag);
  const target = $("picker-count");
  if (!card || !from || !from.width || !target || reducedMotion()) return;
  const f = cardNode(card, assets, { tagName: "div" });
  f.classList.add("flying");
  document.body.append(f);
  flight(f, { left: from.left, top: from.top, width: from.width, height: from.height }, () => target, {
    endScale: 0.3,
    endOpacity: 0.3,
    arc: 50,
    zIndex: 120,
    onLand: () => target.animate([{ transform: "scale(1.15)" }, { transform: "none" }], { duration: DUR.medium, easing: css(CURVE.settle) }),
  });
}


/** 開好了：記下規則、抽牌列這次多高（這個寬度、這種語言），下次開頁先照這個高度留位子（index.html 開頭讀）。 */
function rememberBootSize() {
  requestAnimationFrame(() => {
    try {
      const h = (id) => Math.round($(id)?.getBoundingClientRect().height || 0);
      localStorage.setItem("mochi.bootsize.v1", JSON.stringify({ w: innerWidth, lang: document.documentElement.lang, rules: h("rules"), go: h("go-bar"), suit: h("suit-tabs") }));
    } catch {
      /* 無痕模式：下次照預設 */
    }
  });
}

/**
 * 等這一格畫出來再做：按下去的回饋（分頁亮起來、墨暈、按鈕壓下去）先上畫面，重的事放到下一格。
 * 慢手機上換花色、只抽牌以前是 170～380ms 一整塊，按了要等一下才看到有反應。
 * 下一格做的時候版面已經算好，rowChange、FLIP 量位置也不會再逼一次整頁排版。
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

function pickSuit(s, from) {
  const focused = document.activeElement === from;
  ui.suit = s;
  ui.group = "";
  if (s !== "all") expandLibrary();
  saveUi();
  libBackToTop(true);
  renderLibraryChrome();
  const selected = $("suit-tabs").querySelector('[aria-pressed="true"]');
  if (focused) selected?.focus({ preventScroll: true });
  seat(selected);
  dealLibrary = true;
  // 連點兩個花色：只畫最後點的那一個。
  afterPaint(() => ui.suit === s && renderLibrary());
}

// 下一次畫字盒時，第一批牌要不要依序發進來（換花色才要）。
let dealLibrary = false;
// 籤列捲走後，搜尋框下面那顆「航海王」清除鈕（cards.js 的 groupNow）。第一次畫字盒時接上。
let libNow = null;

// 這張牌在現在的分級下擋不擋：只跟牌和分級有關，換分級才重算。字盒每打一個字要掃八千張、算兩遍（visible、countLine），
// 以前每張都重跑一次規則裡的 regex（電腦約 10ms，手機降速 4 倍 40ms）。用 item 當鑰匙：自製牌改了內容換新的 item，自然重算。
let ratingMemo = { rating: "", map: new WeakMap() };
function ratingHides(card) {
  const r = ratingOf(settings);
  if (!card.item) return ratingBlocked(card.item, r);
  if (ratingMemo.rating !== r) ratingMemo = { rating: r, map: new WeakMap() };
  let v = ratingMemo.map.get(card.item);
  if (v === undefined) ratingMemo.map.set(card.item, (v = ratingBlocked(card.item, r)));
  return v;
}

/** 字盒裡看不看得到：分級擋掉的、性別不合的、（只看這時代時）時代不合的收起來。釘選的字永遠看得到。 */
function visible(card) {
  if (pool.has(card.tag)) return true;
  if (ratingHides(card)) return false;
  if (card.gate === "male" && !settings.boy) return false;
  if (card.gate === "female" && !settings.girl) return false;
  if (ui.eraOnly && settings.eras.length === 1) {
    const e = settings.eras[0];
    if (!card.eras.includes("any") && !card.eras.includes(e)) return false;
  }
  return true;
}

// 「1328 / 1504」單看數字不知道在數什麼：字面寫「張」，滑過去說清楚少掉的去哪了。
function countLine(shown) {
  const total = lib.cards.length;
  const hid = { rating: 0, gender: 0, era: 0 };
  for (const c of lib.cards) {
    if (pool.has(c.tag)) continue;
    if (ratingHides(c)) hid.rating += 1;
    else if ((c.gate === "male" && !settings.boy) || (c.gate === "female" && !settings.girl)) hid.gender += 1;
    else if (!visible(c)) hid.era += 1;
  }
  const why = [
    hid.rating && `${hid.rating.toLocaleString(dateLocale)} 張被分級收起來`,
    hid.gender && `${hid.gender.toLocaleString(dateLocale)} 張是${settings.boy ? "女生" : "男生"}專用（${settings.boy ? "女生" : "男生"}沒開）`,
    hid.era && `${hid.era.toLocaleString(dateLocale)} 張不屬於這個時代`,
  ].filter(Boolean);
  const box = $("lib-count");
  // 千分位跟卡冊、教學影片一樣（10,018 / 11,897）。
  const n = (x) => x.toLocaleString(dateLocale);
  settleText(box, ui.query ? `${t("符合張數")} ${n(shown)}` : `${n(shown)} / ${n(total)} 張`);
  const head = `字盒共 ${n(total)} 張，這裡顯示 ${n(shown)} 張`;
  const rest = shown < total - hid.rating - hid.gender - hid.era ? "其餘被花色、分類或搜尋篩掉" : "";
  // 英文版一句一句翻再接起來：整串交給字典時，句中的「、」被當成分隔切開，前後半句都翻不到。
  box.title = english
    ? [head, ...why, rest].filter(Boolean).map((s) => t(s)).join(". ")
    : head + (why.length ? `。${why.join("、")}` : "") + (rest ? `。${rest}` : "");
}

/**
 * 搜尋框打字：停下來的第一個字當場畫，連續打的那幾個字等手停一下（SEARCH_QUIET）再一次畫。
 * 整盒重畫一次要篩八千張、搜尋、重排一頁牌（電腦約 30～60ms，手機降速 4 倍 0.1～0.25 秒）：
 * 以前每個字都畫一次，打「hair」連畫四次，打字跟著卡。Enter、↓ 會先把還沒畫的畫完（libSearchKeys）。
 */
let searchTimer = 0;
let typedAt = 0;
const SEARCH_QUIET = 160;
function searchSoon() {
  const now = performance.now();
  const burst = now - typedAt < 300;
  typedAt = now;
  clearTimeout(searchTimer);
  if (!burst) return flushSearch();
  searchTimer = setTimeout(flushSearch, SEARCH_QUIET);
}
function flushSearch() {
  clearTimeout(searchTimer);
  searchTimer = 0;
  libBackToTop();
  renderLibrary();
}

// 上一次畫字盒時的分級（0 全年齡、1 敏感、2 情色、3 色情）：調低時不做殘影。
const RATING_RANK = { general: 0, sensitive: 1, questionable: 2, explicit: 3 };
let libRatingShown = null;
function renderLibrary() {
  // 別處直接重畫了（換花色、助手借字盒）：還在等的那一次就不用了。
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = 0;
  }
  const q = ui.query.toLowerCase();
  // 換花色整排重發；搜尋或細分篩選保留同一張牌的位置，其餘淡出、浮入。
  // 分級往下調的那一次不做殘影：被分級擋掉的牌要立刻看不到，不能再淡出一下。
  const libRating = RATING_RANK[ratingOf(settings)] ?? 3;
  const lowered = libRatingShown != null && libRating < libRatingShown;
  libRatingShown = libRating;
  const ghost = lowered ? { done() {} } : dealLibrary ? ghostOut($("lib-grid"), ".card") : ghostOut($("lib-grid"), ".card", { key: (n) => n.dataset.tag, onlyGone: true });
  // 這次重畫前畫面上有哪些牌、在哪裡。
  const hadResults = $("lib-grid").childElementCount > 0;
  const hadAt = new Map();
  if (!dealLibrary && !reducedMotion()) {
    for (const n of $("lib-grid").querySelectorAll(".card[data-tag]")) {
      const r = n.getBoundingClientRect();
      if (r.width && r.bottom > -40 && r.top < innerHeight + 40) hadAt.set(n.dataset.tag, r);
      if (hadAt.size >= 40) break;
    }
  }
  hidePeek();
  settleGrid($("lib-grid"));
  const inSuit = lib.cards.filter((c) => (ui.suit === "all" || c.suit === ui.suit) && visible(c) && genderOk(c) && favOk(c));
  // 小分類晶片：只在選了某一種花色時出現。出現、收起時下面的牌滑過去，不是一格跳（rowChange）。
  const chips = $("group-chips");
  const rowMove = rowChange(chips, $("lib-grid"));
  libNow ||= groupNow($("lib-group-now"), chips);
  if (ui.suit === "all") {
    chips.hidden = true;
    libNow(null);
  } else {
    const runs = groupChips(inSuit);
    const count = runs.reduce((n, r) => n + r.items.length, 0);
    // 存檔裡的分類籤可能是改版前的小分類（例如 other），對不上就回到「全部」，不然整盒是空的。
    if (ui.group && !runs.some((r) => r.items.some((i) => i.g === ui.group))) ui.group = "";
    // 角色頁一律留著：性別籤在這一排，篩到沒牌時也要能切回來。
    chips.hidden = ui.suit !== "chara" && count < 2;
    const chip = (i, inRun) =>
      el(
        "button",
        { class: "group-chip pressable", type: "button", "aria-pressed": ui.group === i.g ? "true" : "false", "aria-label": i.short === i.zh ? null : i.zh, onclick: (e) => pickGroup(i.g, e.currentTarget) },
        i.seal && !inRun ? el("b", { class: "chip-seal", "aria-hidden": "true" }, i.seal) : null,
        i.short
      );
    const all = [
      el("button", { class: "group-chip pressable", type: "button", "aria-pressed": ui.group === "" ? "true" : "false", onclick: (e) => pickGroup("", e.currentTarget) }, "全部"),
      ...runs.map((r) =>
        r.fam
          ? chipRun(r, r.items.map((i) => chip(i, true)), { fold: ui.suit === "chara", picked: ui.group })
          : chip(r.items[0], false)
      ),
    ];
    chips.replaceChildren(...(ui.suit === "chara" ? [genderChips(ui.charGender, pickGender), favOnlyChip(ui.favOnly, favCount(), pickFav), seriesRun(all)] : all));
    swapIn(chips, ui.suit);
    libNow(ui.group ? runs.flatMap((r) => r.items).find((i) => i.g === ui.group) : null, (e) => pickGroup("", e.currentTarget));
  }
  // 搜尋（cards.js 的 searchCards）：完全相符的排第一（按 Enter 放的就是它）、簡體和底線照樣找、
  // 空白分開每段都要有；都沒有就分別找、或猜「你是不是要找」，牌格上面一行說明（searchNote）。
  const inGroup = inSuit.filter((c) => !ui.group || c.group === ui.group);
  let found = q ? searchCards(inGroup, q) : { list: inGroup, mode: "all" };
  // 整盒找得到、只是被花色、分級、時代…收起來：照舊說是哪個開關擋住（libraryMiss），不要用猜的蓋過去。
  if (found.mode !== "all" && lib.cards.some((c) => cardMatches(c, q))) found = { list: [], mode: "none" };
  const list = found.list;
  // 搜得到、但還有被性別、時代收起來的（現代搜「吊燈」，維多利亞的吊燈；沒開男生搜「胖」，肥胖）：
  // 牌格上面一行說「另有 N 張」。分級不提：那是刻意選的尺度，全年齡搜「胸」不該一直推色情的牌。
  const scope = (c) => (ui.suit === "all" || c.suit === ui.suit) && (!ui.group || c.group === ui.group) && genderOk(c) && favOk(c) && !ratingHides(c);
  const also = q && list.length ? searchAlso({ cards: lib.cards.filter(scope), shown: list, q, reasons: libReasons().slice(2) }) : null;
  searchNote($("lib-grid"), found, ui.query, also);
  countLine(list.length);
  const grid = $("lib-grid");
  const was = $("library").dataset.search;
  $("library").dataset.search = q ? (list.length ? "found" : "empty") : "idle";
  // 打到沒有符合的那一下，搜尋框輕輕搖頭（跟疊印台的找牌框一樣）。之後繼續打、仍然沒有，不再搖。
  if (q && !list.length && was !== "empty") refuse($("lib-q"));
  if (!list.length) {
    libWin?.stop();
    // 角色頁選了「男」，規則的「人物」卻沒開男生：男角色全被收起來了，說清楚，不要只寫「沒有字」。
    const offSide = ui.suit === "chara" && ((ui.charGender === "male" && !settings.boy) || (ui.charGender === "female" && !settings.girl));
    rowMove.done();
    grid.replaceChildren(
      q ? libraryMiss(q)
        : offSide ? el("p", { class: "lib-empty" }, ui.charGender === "male" ? "規則的「人物」沒開男生，男角色都收起來了。" : "規則的「人物」沒開女生，女角色都收起來了。")
        : ui.suit === "chara" && ui.favOnly ? favEmpty()
        : el("p", { class: "lib-empty" }, "這一格沒有字。")
    );
    if (q) grid.firstElementChild?.append(clearSearchButton($("lib-q")));
    if (q && was !== "empty") cue(grid.firstElementChild);
    dealLibrary = false;
    ghost.done();
    markEnterTarget();
    return;
  }
  const hintExit = !lowered && grid.querySelector(".lib-empty, .lib-hint") ?
    ghostOut(grid, ".lib-empty, .lib-hint") : null;
  libList = list;
  libObserver?.disconnect();
  if (pickerMode()) {
    // 手機挑牌抽屜：只留畫面附近的牌（lib-window.js），不再一路往下補、補過的永遠留著。
    libShown = list.length;
    libWindow().set(list);
  } else {
    libWin?.stop();
    libShown = 0;
    // 換花色、搜尋（整排重發）也一樣沿用：同一張牌不必重新做、圖不必重新解碼；發牌動畫照演。
    libReuse = new Map([...grid.querySelectorAll(":scope > .card[data-tag]")].map((n) => [n.dataset.tag, n]));
    grid.replaceChildren();
    moreLibrary(LIB_FIRST);
    libReuse = null;
  }
  rowMove.done();
  if (!reducedMotion() && (dealLibrary || hadResults)) {
    const cards = grid.querySelectorAll(".card[data-tag]");
    if (dealLibrary) {
      [...cards].slice(0, 20).forEach((c, i) => {
        c.style.setProperty("--i", String(i));
        c.classList.add("dealt");
      });
    } else {
      let entering = 0;
      const visible = [];
      const bounds = $("lib-scroll").getBoundingClientRect();
      for (const c of cards) {
        const r = c.getBoundingClientRect();
        if (r.top >= Math.min(innerHeight, bounds.bottom)) break;
        if (r.bottom <= Math.max(0, bounds.top)) continue;
        const was = hadAt.get(c.dataset.tag);
        visible.push([c, was, r, was ? 0 : entering++]);
      }
      for (const args of visible) filterCard(...args);
    }
  }
  dealLibrary = false;
  hintExit?.done();
  ghost.done();
  markEnterTarget();
}

/** 搜不到：說是被花色、分級、性別還是時代收起來的，並給一顆按鈕解開（lib-hint.js）。 */
function libraryMiss(q) {
  return searchMiss({ cards: lib.cards, q, query: ui.query, className: "lib-empty", reasons: libReasons() });
}

/** 字盒的牌被什麼收起來（lib-hint.js 的 reasons）：第一條是花色、分類，其餘是分級、性別、時代。 */
function libReasons() {
  const shownBy = (c) => visible(c) && (ui.suit === "all" || c.suit === ui.suit) && (!ui.group || c.group === ui.group);
  const unlockRating = (c) => ["general", "sensitive", "questionable", "explicit"].find((r) => !ratingBlocked(c.item, r)) || "explicit";
  const radio = (label, i) => $("rules").querySelectorAll(`[aria-label="${t(label)}"] [role="radio"]`)[i];
  return [
    {
      hides: (c) => visible(c) && !shownBy(c),
      text: (c) => `「${c.zh}」在「${CARD_SUIT_INFO[c.suit]?.zh || c.suit}」裡`,
      label: () => "看全部",
      run: () => pickSuit("all"),
    },
    {
      hides: (c) => ratingBlocked(c.item, ratingOf(settings)),
      text: (c) => `「${c.zh}」要在「${RATING_LABEL[unlockRating(c)]}」才看得到`,
      label: (c) => `切到${RATING_LABEL[unlockRating(c)]}`,
      run: (c) => $("rating").querySelector(`[data-v="${unlockRating(c)}"]`)?.click(),
    },
    {
      hides: (c) => (c.gate === "male" && !settings.boy) || (c.gate === "female" && !settings.girl),
      text: (c) => `「${c.zh}」是${c.gate === "male" ? "男生" : "女生"}的牌`,
      label: () => "人物改成不限",
      run: () => radio("畫面裡有誰", 2)?.click(),
    },
    {
      hides: (c) => !visible(c),
      text: (c) => `「${c.zh}」不屬於現在的時代`,
      // 改成「混合」而不是只把字盒打開：放進去的牌才不會在抽的時候、放下一張的時候又被時代拿掉。
      // 按鈕上寫清楚影響整池（不是只打開這一張）。
      label: () => "整池改用混合時代",
      run: () => {
        setSettings({ eras: [...ERAS], eraMix: true });
        renderRules();
        renderLibrary();
        toast("時代改成「混合」：不同時代的牌可以一起出現");
      },
    },
    // 角色頁「愛心 偏好」開著，搜到的角色不在名單裡。
    favOnlyReason(() => ui.suit === "chara" && ui.favOnly, () => pickFav()),
  ];
}

/** 搜尋框裡打了字：Enter 會放進合成池的那一張（第一張）描一圈。 */
function markEnterTarget() {
  const q = $("lib-q");
  setEnterTarget($("lib-grid"), document.activeElement === q && !!q.value.trim());
}

/**
 * 搜尋框：Enter 把第一張放進合成池（字全選著、接著打下一張）；↓ 走進字盒。
 * 已經在池裡的不拿出來，跳一下說它在了。
 */
function libSearchKeys(e) {
  if (e.key !== "Enter" && e.key !== "ArrowDown") return;
  if (e.isComposing || e.keyCode === 229) return; // 注音、倉頡選字的 Enter 不算
  e.preventDefault();
  // 剛打的字還在等著畫（searchSoon）：先畫完，Enter 放的才是這次搜尋的第一張。
  if (searchTimer) flushSearch();
  const q = e.currentTarget;
  const grid = $("lib-grid");
  const first = grid.querySelector(".card[data-tag]");
  if (!first) return;
  if (e.key === "ArrowDown") return void focusLibCard(first);
  if (!q.value.trim()) return;
  const tag = first.dataset.tag;
  if (pool.has(tag)) {
    const n = poolNode(tag) || first;
    n.animate([{ translate: "0 0" }, { translate: "0 -6px" }, { translate: "0 0" }], { duration: DUR.medium, easing: css(CURVE.out) });
    toast(`「${lib.byTag.get(tag).zh}」已經在合成池裡`);
  } else if (bans.has(tag)) showCard(tag, "library");
  else {
    const from = first.getBoundingClientRect();
    pin(tag);
    flyInto(tag, from);
  }
  q.select();
}

/** 字盒只有一張牌在 Tab 順序裡（跟疊印台一樣），方向鍵在牌之間走。 */
function focusLibCard(card) {
  for (const c of $("lib-grid").querySelectorAll(".card[tabindex='0']")) c.tabIndex = -1;
  card.tabIndex = 0;
  card.focus();
}

function libKeys(e) {
  const grid = $("lib-grid");
  const cards = [...grid.querySelectorAll(".card")];
  const i = cards.indexOf(document.activeElement);
  if (i < 0) return;
  let cols = 1;
  const top = cards[0].offsetTop;
  while (cols < cards.length && cards[cols].offsetTop === top) cols++;
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols, Home: -i, End: cards.length - 1 - i }[e.key];
  if (step === undefined) return;
  e.preventDefault();
  // 第一排再往上：回到搜尋框（跟搜尋框按 ↓ 走進字盒是一對）。
  if (e.key === "ArrowUp" && i < cols) return void $("lib-q").focus();
  const j = Math.max(0, Math.min(cards.length - 1, i + step));
  focusLibCard(cards[j]);
  if (j >= cards.length - 3 && libShown < libList.length) moreLibrary();
}

// 字盒一次畫 821 張牌（每張六七個節點＋一張圖）載入時會卡住主執行緒約 270ms，
// 而一開始看得到的只有二三十張。先畫一個畫面的份量，捲到快見底再接下一批。
// 縮小首次與捲動的批次，避免冷載入角色卡時一次解碼、排版近百張。
const LIB_FIRST = 24;
const LIB_PAGE = 24;
let libList = [];
let libShown = 0;
let libObserver = null;
let libWin = null;

function libWindow() {
  libWin ||= createLibWindow({
    grid: $("lib-grid"),
    scroller: $("lib-scroll"),
    make: libCard,
    first: LIB_FIRST,
    // 牌離開畫面的這段時間池子、廢字簍、偏好卡牌、偏好角色可能變了：插回來時照現在的重蓋一次。
    refresh: refreshLibCard,
  });
  return libWin;
}

function refreshLibCard(node, card) {
  paintState(node, card.tag);
  if (hand?.has(card.tag)) node.dataset.inHand = "true";
  else delete node.dataset.inHand;
  if (hasAiSkip(card.tag)) node.dataset.aiSkip = "true";
  else delete node.dataset.aiSkip;
  if (card.suit === "chara") paintFavChar(node, card.tag);
}

/**
 * 電腦版字盒重畫（換分級、時代、人物…）時，畫面上原本就有的牌：拿原本那一張接回去、蓋章照現在的重蓋。
 * 以前整批重做，留下來的牌圖要重新解碼（白一下），換分級時 24 張一模一樣的牌全部新做（2026-11-22 量）。
 * 牌物件換了（自製牌改過、詞庫重讀）就照舊重做。
 */
let libReuse = null;
function libCardNow(card) {
  const old = libReuse?.get(card.tag);
  if (old && old._card === card) {
    libReuse.delete(card.tag);
    refreshLibCard(old, card);
    markMatch(old, ui.query);
    return old;
  }
  return libCard(card);
}

function moreLibrary(n = LIB_PAGE) {
  const grid = $("lib-grid");
  grid.querySelector(".lib-more")?.remove();
  const slice = libList.slice(libShown, libShown + n);
  libShown += slice.length;
  const nodes = slice.map((c) => libCardNow(c));
  for (const n of nodes) n.tabIndex = -1;
  grid.append(...nodes);
  if (!grid.querySelector(".card[tabindex='0']")) {
    const f = grid.querySelector(".card");
    if (f) f.tabIndex = 0;
  }
  if (libShown >= libList.length) return;
  const more = el("span", { class: "lib-more", "aria-hidden": "true" });
  grid.append(more);
  if (!libObserver) {
    libObserver = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) moreLibrary();
    }, { rootMargin: "600px 0px" });
  }
  libObserver.disconnect();
  libObserver.observe(more);
}

/**
 * 換了花色、小分類、搜尋：字盒捲過頭就捲回來（細分類籤跟牌一起捲，見 styles.css 的 .lib-scroll）。
 *   all：換花色，連新的細分類籤一起看到（捲到最上面）。
 *   不然：牌格頂端露出來就好，籤捲走沒關係。
 * 那一層沒有在捲（display: contents 的寬度）就什麼都不做。
 */
function libBackToTop(all = false) {
  const box = $("lib-scroll");
  if (!box || box.scrollHeight <= box.clientHeight + 1) return;
  const top = all ? 0 : $("lib-grid").getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  if (box.scrollTop > top) box.scrollTop = top;
}

function pickGroup(g, from) {
  const focused = document.activeElement === from;
  ui.group = g;
  saveUi();
  libBackToTop();
  renderLibrary();
  const selected = $("group-chips").querySelector('[aria-pressed="true"]:not([data-gender])');
  if (focused) selected?.focus({ preventScroll: true });
  seat(selected);
}

/** 角色頁的「性別：全部／女／男」。只是瀏覽篩選；畫面裡要不要有男生、女生是規則的「人物」開關。 */
const genderOk = (c) => ui.suit !== "chara" || !ui.charGender || c.gate === ui.charGender;

/** 角色頁的「愛心 偏好 N」：只看偏好角色（跟卡冊同一顆，fav-chars.js 的 favOnlyChip）。也只是瀏覽篩選。 */
const favOk = (c) => ui.suit !== "chara" || !ui.favOnly || favChars.has(c.tag);
const favCount = () => favOnlyCount(lib.byTag, visible);

function pickFav(from) {
  const focused = document.activeElement === from;
  ui.favOnly = !ui.favOnly;
  saveUi();
  libBackToTop();
  renderLibrary();
  if (focused) $("group-chips").querySelector("[data-fav-chip]")?.focus({ preventScroll: true });
}

/** 只看偏好、這一格卻沒有：一個都還沒挑，或這個性別／作品裡沒有挑過的。給一顆關掉的鈕。 */
function favEmpty() {
  const n = favCount();
  const { title, detail } = favOnlyEmpty(n);
  return el(
    "div",
    { class: "lib-empty lib-hint" },
    el("span", {}, el("b", {}, title), " ", detail),
    !n ? el("button", { class: "btn btn-small btn-primary", type: "button", onclick: (e) => manageFavChars(e.currentTarget, "add") }, "挑偏好角色") : null,
    el("button", { class: "btn btn-small", type: "button", onclick: (e) => pickFav(e.currentTarget) }, "看全部角色")
  );
}

function pickGender(g, from) {
  if (ui.charGender === g) return;
  const focused = document.activeElement === from;
  ui.charGender = g;
  saveUi();
  libBackToTop();
  renderLibrary();
  const selected = $("group-chips").querySelector(`[data-gender="${g}"]`);
  if (focused) selected?.focus({ preventScroll: true });
}

let hand = null;

/** 偏好卡牌（hand.js）：所有房間、所有裝置同一份（hand-store.js，存在伺服器）。 */
function buildHand() {
  hand = createHand({
    key: "mochi.hand.v1",
    store: handStore,
    makeNode: (t) => cardNode(lib.byTag.get(t), assets),
    blocked: (t) => (lib.byTag.get(t) && ratingBlocked(lib.byTag.get(t).item, ratingOf(settings)) ? "分級擋掉" : null),
    // 托盤的牌跟字盒的一樣大：量字盒上的一張。
    sample: () => $("lib-grid")?.querySelector(".card"),
    inPool: (t) => pool.has(t),
    known: (t) => lib.byTag.has(t) && !bans.has(t),
    // 出牌：從托盤上那張的位置飛進合成池。
    onPlay: (t, r) => {
      pin(t);
      if (r) flyInto(t, r);
    },
    onChange: () => {
      // 挑偏好卡牌、丟廢字簍、選補牌跳過都是「點字盒的牌」：同時只能開一個。
      if (hand.editing && trashPanel?.isOpen) trashPanel.close();
      if (hand.editing && isAiSkipEditing()) stopAiSkipEditing();
      renderGoBar();
      hand.mark($("lib-grid"));
      updatePickerFoot();
    },
    onRemoved: (t, undo) => toast(`「${lib.byTag.get(t)?.zh || t}」拿出偏好卡牌`, { action: { label: "復原", key: "Z", run: undo } }),
    decorate: (node, t) => drag.attach(node, { tag: t, from: "hand" }),
    // 照花色分段；群組選單的牌名、「看詳情」（hand-groups.js）。
    suitOf: (t) => lib.byTag.get(t)?.suit,
    nameOf: zh,
    onDetails: (t) => showCard(t, null),
    onSpace: () => trayMoved?.(),
    // 牌組、貼上（hand-tools.js；跟卡冊同一套）。
    tools: handTools({ hand: () => hand, data: () => data, isCard: (t) => lib.byTag.has(t) && !bans.has(t), zh }),
  });
  // 別的分頁、別的裝置改了偏好卡牌（hand-store.js 收到）：托盤照新的那份重擺。
  handStore.onChange(() => hand.reload());
}

function libCard(card) {
  const node = cardNode(card, assets);
  markMatch(node, ui.query);
  node._card = card;
  paintState(node, card.tag);
  if (hand?.has(card.tag)) node.dataset.inHand = "true";
  if (hasAiSkip(card.tag)) node.dataset.aiSkip = "true";
  if (card.suit === "chara") paintFavChar(node, card.tag);
  node.addEventListener("click", () => {
    if (isAiSkipEditing()) {
      toggleAiSkip(card.tag);
      return;
    }
    if (hand?.editing) return void hand.toggle(card.tag, node.getBoundingClientRect());
    // 廢字簍開著：點一下丟進去，再點一次撿回來（可以一直點，不用開關）。
    if (trashPanel?.isOpen) {
      if (bans.has(card.tag)) unban(card.tag);
      else ban(card.tag);
      return;
    }
    if (pool.has(card.tag)) unpin(card.tag);
    else if (bans.has(card.tag)) showCard(card.tag, "library");
    else {
      const from = node.getBoundingClientRect();
      pin(card.tag);
      flyInto(card.tag, from);
    }
  });
  node.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    showCard(card.tag, "library");
  });
  node.addEventListener("keydown", (e) => {
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      ban(card.tag);
    }
  });
  drag.attach(node, () => ({ tag: card.tag, library: true, from: pool.has(card.tag) ? "pool" : "library" }));
  return node;
}

/** 字盒裡點一下：那張牌從原地飛進合成池。 */
/**
 * 牌飛進合成池。delay：晚一點才起飛；src：影子要複製的那張（從托盤出發時是托盤那張）；
 * startRotate：出發時的角度。from 是 null（看不到從哪裡來）：輪到它時原地冒出來。
 */
function flyInto(tag, from, { delay = 0, src = null, startRotate = 0, startScale = 1 } = {}) {
  const target = poolNode(tag);
  const slot0 = target?.closest(".pool-slot");
  const show = () => {
    poolInbound.delete(tag);
    const n = poolNode(tag);
    n?.closest(".pool-slot")?.style.setProperty("visibility", "");
    return n;
  };
  if (poolMode === "type" || reducedMotion() || !target) return void show();
  target.classList.remove("dropped");
  const to = target.getBoundingClientRect();
  // 合成池捲出畫面了（手機上從字盒底下、托盤出牌）：飛過去看起來像牌飛出螢幕。
  // 改成原地往合成池那個方向收進去，再說一聲、給一顆「看合成池」。
  if (pickerOpen) {
    show();
    return from ? tuckIntoPicker(tag, from) : undefined;
  }
  if (to.bottom < 0 || to.top > window.innerHeight || !to.width) {
    show();
    return from ? tuckAway(tag, from, to.top < 0 ? -1 : 1) : undefined;
  }
  if (!from) {
    // 沒有出發點：那一格藏到輪到它，再從底下冒出來。
    const tok = claimPoolInbound(tag);
    slot0?.style.setProperty("visibility", "hidden");
    setTimeout(() => {
      if (poolInbound.get(tag) !== tok) return;
      if (show()) popCarried(tag, 0);
    }, delay);
    return;
  }
  // 飛的是一張影子；池裡那一格（牌＋×）先藏著，影子落地才一起出現。路上池子重畫（又放了一張、
  // 帶進來的牌擠開位置）也一樣：renderPool 看 poolInbound 把新那格藏著，影子追的是新位置。
  const ghost = cloneCard(src || target, src || libCardNode(tag) || target);
  ghost.classList.remove("dropped", "is-related", "is-clashing", "fav-card");
  ghost.style.visibility = "";
  const tok = claimPoolInbound(tag);
  slot0?.style.setProperty("visibility", "hidden");
  flight(ghost, from, () => poolNode(tag), {
    delay,
    startRotate,
    startScale,
    onLand: () => {
      // 飛的路上被拿走又放進來一次：舊影子落地時不能把新那趟還藏著的那一格亮出來。
      if (poolInbound.get(tag) !== tok) return;
      poolInbound.delete(tag);
      const n = poolNode(tag);
      const slot = n?.closest(".pool-slot");
      if (!n || !slot) return;
      slot.style.visibility = "";
      n.animate([{ scale: "1.04" }, { scale: "0.99" }, { scale: "1" }], { duration: DUR.short, easing: css(CURVE.out) });
      slot.querySelector(".pool-x")?.animate([{ opacity: 0, scale: "0.6" }, { opacity: 1, scale: "1" }], { duration: DUR.short, delay: 60, easing: css(CURVE.out), fill: "backwards" });
      // 落定的那一刻散一圈墨（跟拖曳放下同一個效果）。
      inkRing(n);
    },
  });
}

// 正在飛進合成池的牌（影子還沒落地）：這段時間重畫出來的那一格先藏著。值是這一趟的號碼。
const poolInbound = new Map();
let poolInboundSeq = 0;
function claimPoolInbound(tag) {
  const tok = ++poolInboundSeq;
  poolInbound.set(tag, tok);
  return tok;
}

/** 牌往合成池的方向（dir：-1 上、1 下）收進去：浮起一點、縮小、淡掉。 */
function tuckAway(tag, from, dir) {
  const card = lib.byTag.get(tag);
  if (!card || !from || !from.width) return;
  const f = cardNode(card, assets, { tagName: "div" });
  f.classList.add("flying");
  f.setAttribute("aria-hidden", "true");
  Object.assign(f.style, { position: "fixed", left: from.left + "px", top: from.top + "px", width: from.width + "px", margin: "0", zIndex: "90", pointerEvents: "none" });
  f.style.setProperty("--card-w", from.width + "px");
  document.body.append(f);
  f.animate(
    [
      { transform: "none", opacity: 1 },
      { transform: `translateY(${dir * -10}px) scale(1.05)`, opacity: 1, offset: 0.25 },
      { transform: `translateY(${dir * 90}px) scale(0.5)`, opacity: 0 },
    ],
    { duration: DUR.long, easing: css(CURVE.in), fill: "forwards" }
  );
  setTimeout(() => dropAnimated(f), 460);
  toast(`「${card.zh}」放進合成池`, {
    action: { label: "看合成池", run: () => $("pool-well").scrollIntoView({ behavior: "smooth", block: "center" }) },
  });
}

/** 浮空放大卡要的資料。 */
function peekInfo(node) {
  const card = lib.byTag.get(node.dataset.tag);
  if (!card) return null;
  const facts = cardFacts(card, lex, data).filter(([k]) => k !== "分級");
  if (pool.has(card.tag)) facts.unshift(["狀態", "在合成池裡：每張圖都會有"]);
  else if (bans.has(card.tag)) facts.unshift(["狀態", "在廢字簍裡：不會抽到"]);
  const library = node.parentElement === $("lib-grid");
  if (library) {
    const count = loadUsage().counts[card.tag];
    facts.unshift(["用過", count ? `${count} 次` : "還沒用過"]);
  }
  return {
    zh: card.zh,
    tag: card.tag,
    glyph: CARD_SUIT_INFO[card.suit].glyph,
    seal: card.seal,
    sealTitle: card.groupZh,
    suitColor: `var(--suit-${card.suit})`,
    art: assets.art(card.tag),
    rating: card.rating,
    facts: facts.slice(0, 5),
  };
}

function paintState(node, tag) {
  if (pool.has(tag)) {
    node.dataset.state = "pinned";
    setCardFlag(node, { kind: "pool", text: "池中" });
  } else if (bans.has(tag)) {
    node.dataset.state = "banned";
    setCardFlag(node, { kind: "ban", text: "封鎖" });
  } else {
    node.dataset.state = "";
    setCardFlag(node, null);
  }
}

function repaintLibrary() {
  for (const node of $("lib-grid").querySelectorAll(".card")) paintState(node, node.dataset.tag);
  hand?.mark($("lib-grid"));
  // 助手的浮空小字盒（assistant-found.js）：牌跟字盒是同一個元件，章也一起換。
  const found = document.getElementById("ai-found");
  if (found) {
    for (const node of found.querySelectorAll(".ai-found-grid .card[data-tag]")) paintState(node, node.dataset.tag);
    hand?.mark(found);
  }
  // 成品詳情、牆上攤開的牌：放進合成池、丟進廢字簍之後馬上換章。
  for (const node of document.querySelectorAll(".result-card")) paintState(node, node.dataset.tag);
  // 詳情裡的相關牌：池中章跟著換；丟進廢字簍的那張收起來。
  refreshRelated();
}


/* ================= 釘選與封鎖（全部走 engine） ================= */

// 觸控時輕震一下（跟疊印台一樣）：放牌、抽牌。滑鼠不震；iPhone 借開關的觸覺回饋（haptic.js）。
// 只在手指剛按下去的那一刻震（userActivation.isActive）：無限抽自己接著抽的那幾輪不震。
let lastPointer = "mouse";
document.addEventListener("pointerdown", (e) => (lastPointer = e.pointerType || "mouse"), true);
function haptic(ms) {
  if (lastPointer !== "touch") return;
  if (navigator.userActivation && !navigator.userActivation.isActive) return;
  vibrate(ms);
}

/** 放牌的選項：時代混不混，合成池的「互斥」開關（關掉＝互斥的牌不拿下）。 */
function pinOpts(extra = {}) {
  return { eraMix: settings.eraMix, keepMutex: settings.pinMutex === false, companions: settings.pinCompanions !== false, ...extra };
}

// 助手一次釘好幾張（ctx.pin）時設成 true：落牌聲由它照每張落地的時間排，不要同一刻響十聲。
let pinQuiet = false;
function pin(tag) {
  if (HARD_BANNED.includes(tag)) return;
  if (isCustomTag(tag)) return pinCustom(tag);
  haptic(8);
  const undoTo = stepBefore();
  const before = new Set(pool);
  const next = applyPin(lex, pool, bans, tag, pinOpts());
  pool = next.pinned;
  bans = next.userBanned;
  const gone = [...before].filter((t) => !pool.has(t));
  for (const t of gone) if (weights.has(t)) parkedWeights.set(t, weights.get(t));
  if (parkedWeights.has(tag)) {
    weights.set(tag, parkedWeights.get(tag));
    parkedWeights.delete(tag);
  }
  // 被擠掉的牌要看得到它離開：先記下它在池裡的位置，重畫之後在原地讓它掀起來飄走。
  const leaving = gone.map(poolNode).filter(Boolean).map((n) => ({ node: n, rect: n.getBoundingClientRect() }));
  // 後果寫在池子底下，不是右下角的提示：發生在哪裡就說在哪裡，旁邊給「換回」。
  poolNote = gone.length ? replaceNote(tag, gone) : null;
  const carriedIn = [...pool].filter((t) => t !== tag && !before.has(t));
  if (!pinQuiet) setTimeout(() => sfx.stamp(), LAND_SFX_MS);
  // 附帶的牌 200ms 起一張張跳出來（見下面 popCarried）：一張一個音，照音階往上。
  carriedIn.forEach((_, i) => setTimeout(() => sfx.carry(0), 200 + i * 90));
  if (gone.length) setTimeout(() => sfx.lift(), 90);
  commitPins(tag);
  leaving.forEach((l, i) => liftOut(l, i * 60));
  // 跟著進來的牌（implies）不是憑空出現：放的那張落定之後，一張接一張從底下彈上來。
  const carried = [...pool].filter((t) => t !== tag && !before.has(t));
  carried.forEach((t, i) => popCarried(t, 200 + i * 90));
  if (gone.length) offerSwapBack(tag, gone, undoTo);
  if (gone.length) announce(poolNote.text);
  // 手機的挑牌抽屜開著時，池子底下那行被抽屜蓋住：同一句也浮成提示（疊印台也是這樣）。
  if (gone.length && pickerOpen) toast(poolNote.text);
}

/* ---------- 自製牌（custom-cards.js） ----------
 * 引擎眼中自製牌就是好幾張牌：放進來時逐張照規則釘上（互斥、附帶、時代都照常），權重跟著；
 * 自製牌本身那個名字也留在池子裡，畫成一格（成員收在裡面）、抽的時候拿掉，詞庫外的字接在提示詞裡。 */

/** 池子裡每張被自製牌帶進來的牌 → 是哪張自製牌（先放的算）。 */
function customOwners(p = pool) {
  const owner = new Map();
  for (const t of p) {
    if (!isCustomTag(t)) continue;
    for (const m of customOf(t)?.members || []) if (p.has(m.tag) && !owner.has(m.tag)) owner.set(m.tag, t);
  }
  // 成員帶進來的牌（和服帶出和服類）也收在那一格：它們是跟著自製牌來的，不該在池子裡另外冒一張。
  for (const [m, t] of [...owner]) {
    const it = lex.byTag.get(m);
    for (const d of [...(it?.implies || []), ...(it?.bind || [])]) if (p.has(d) && !owner.has(d)) owner.set(d, t);
  }
  return owner;
}

/** 池子裡其他自製牌（except 以外）要的牌：成員和它們帶進來的。拿掉一張、改了一張時，這些不能跟著拿掉。 */
function customNeeds(except, p = pool) {
  const need = new Set();
  for (const t of p) {
    if (!isCustomTag(t) || t === except) continue;
    for (const m of customOf(t)?.members || []) {
      need.add(m.tag);
      const it = lex.byTag.get(m.tag);
      for (const d of [...(it?.implies || []), ...(it?.bind || [])]) need.add(d);
    }
  }
  return need;
}

/**
 * 自製牌在別處改了（卡冊編輯、別的分頁）：池子裡那張照新的內容。
 * 以前只補新成員：拿掉的成員、改過的份量留著舊的，詳情寫新的、抽出來是舊的。
 * old：改之前的自製牌清單。拿掉的成員只在別張自製牌也不要時才拿掉；份量還是舊預設（你沒另外調）才換成新的。
 */
function syncEditedCustoms(old) {
  if (!Array.isArray(old)) return;
  const was = new Map(old.map((c) => [customTag(c.id), c]));
  for (const t of [...pool]) {
    if (!isCustomTag(t)) continue;
    const before = was.get(t);
    const now = customOf(t);
    if (!before || !now) continue;
    const nowW = new Map(now.members.map((m) => [m.tag, m.w]));
    const need = customNeeds(t);
    for (const m of before.members) {
      if (nowW.has(m.tag)) {
        const w = nowW.get(m.tag);
        if (w !== m.w && pool.has(m.tag) && (weights.get(m.tag) ?? 1) === m.w) {
          if (w === 1) weights.delete(m.tag);
          else weights.set(m.tag, w);
        }
        continue;
      }
      if (need.has(m.tag) || !pool.has(m.tag)) continue;
      pool.delete(m.tag);
      for (const b of lex.byTag.get(m.tag)?.bind || []) if (!need.has(b)) pool.delete(b);
    }
  }
}

/** 池子裡的自製牌：成員沒釘上的補釘（交接過來、重新整理回來的只帶名字）。 */
function ensureCustomMembers() {
  for (const t of [...pool]) {
    if (!isCustomTag(t)) continue;
    const c = customOf(t);
    if (!c) continue;
    for (const m of c.members) {
      if (pool.has(m.tag) || !lib.byTag.has(m.tag) || HARD_BANNED.includes(m.tag)) continue;
      ({ pinned: pool, userBanned: bans } = applyPin(lex, pool, bans, m.tag, pinOpts()));
      if (m.w !== 1 && !weights.has(m.tag)) weights.set(m.tag, m.w);
    }
  }
}

function pinCustom(tag) {
  const c = customOf(tag);
  if (!c) return;
  haptic(8);
  const undoTo = stepBefore();
  const before = new Set(pool);
  let next = new Set(pool);
  let nextBans = new Set(bans);
  for (const m of c.members) {
    if (!lib.byTag.has(m.tag) || HARD_BANNED.includes(m.tag)) continue;
    ({ pinned: next, userBanned: nextBans } = applyPin(lex, next, nextBans, m.tag, pinOpts()));
  }
  next.add(tag);
  pool = next;
  bans = nextBans;
  for (const m of c.members) if (pool.has(m.tag) && m.w !== 1) weights.set(m.tag, m.w);
  const gone = [...before].filter((t) => !pool.has(t));
  for (const t of gone) if (weights.has(t)) parkedWeights.set(t, weights.get(t));
  const leaving = gone.map(poolNode).filter(Boolean).map((n) => ({ node: n, rect: n.getBoundingClientRect() }));
  poolNote = gone.length ? replaceNote(c.members[0]?.tag || tag, gone) : null;
  setTimeout(() => sfx.stamp(), LAND_SFX_MS);
  if (gone.length) setTimeout(() => sfx.lift(), 90);
  commitPins(tag);
  leaving.forEach((l, i) => liftOut(l, i * 60));
  if (gone.length) offerSwapBack(tag, gone, undoTo);
  if (gone.length) announce(poolNote.text);
  if (gone.length && pickerOpen) toast(poolNote.text);
}

/** 池子裡自製牌的詞庫外字＋打字模式「自由詞」（開關開啟時接進提示詞）。這一檔分級擋掉的自製牌不算。 */
function poolExtras(r = ratingOf(settings)) {
  const parts = [...pool]
    .filter((t) => {
      const card = isCustomTag(t) && lib.byTag.get(t);
      return card && !ratingBlocked(card.item, r);
    })
    .map((t) => customOf(t))
    .filter(Boolean)
    .map(extraText)
    .filter(Boolean);
  // 照這張再印：那張詞庫外的字放在自由詞裡，自由詞開關關著也要印（不然又是默默少字）。
  if ((poolFreeEnabled || recipeLive) && freeTerms.length) {
    const hard = new Set([...HARD_BANNED, ...(data?.characterBan || [])].map((x) => x.toLowerCase()));
    for (const ft of freeTerms) {
      const clean = String(ft || "").trim();
      if (clean && !hard.has(clean.toLowerCase().replace(/_/g, " "))) parts.push(clean);
    }
  }
  return parts.join(", ");
}

/** 給 v5 AI補牌作輸入參考的詞庫外線索：圖片解析帶來的角色／作品、自製牌詞庫外字、打字自由詞。絕不送出硬禁詞。 */
function aiContextTags(baseSet = pool, r = ratingOf(settings)) {
  const hard = new Set([...HARD_BANNED, ...(data?.characterBan || [])].map((x) => String(x).toLowerCase().replace(/_/g, " ")));
  const out = [];
  const seen = new Set();
  const push = (raw) => {
    const clean = String(raw || "").trim();
    if (!clean) return;
    const norm = clean.toLowerCase().replace(/_/g, " ");
    if (hard.has(norm) || seen.has(norm)) return;
    seen.add(norm);
    out.push(clean);
  };
  for (const ct of parseContext) push(ct);
  if (poolFreeEnabled && freeTerms.length) {
    for (const ft of freeTerms) push(ft);
  }
  for (const t of baseSet || []) {
    if (!isCustomTag(t)) continue;
    const card = lib?.byTag?.get(t);
    if (!card || ratingBlocked(card.item, r)) continue;
    const c = customOf(t);
    for (const x of c?.extra || []) push(x?.text);
  }
  return out.slice(0, 24);
}

/** 池子裡的一格自製牌：右下角標裡面有幾張；裡面有牌跟別的牌相剋時，整格標相剋。 */
function customSlot(t, owner, clashing, fresh) {
  const card = lib.byTag.get(t);
  const inside = [...owner].filter(([, o]) => o === t).map(([m]) => m);
  const blocked = ratingBlocked(card.item, ratingOf(settings));
  const node = eagerArt(cardNode(card, assets, { flag: blocked ? { kind: "ban", text: "分級擋掉" } : null, src: `${inside.length} 張` }));
  if (t === fresh) node.classList.add("dropped");
  if (inside.some((m) => clashing.has(m))) node.classList.add("is-clash");
  node.title = `自製牌「${card.zh}」：${inside.map(zh).join("、")}${card.custom.extra.length ? `＋詞庫外 ${card.custom.extra.length} 個` : ""}`;
  node.addEventListener("click", () => showCard(t, "pool"));
  drag.attach(node, { tag: t, from: "pool" });
  return el(
    "div",
    { class: "pool-slot is-custom", style: poolInbound.has(t) ? "visibility: hidden" : undefined },
    node,
    el("button", { class: "pool-x pressable", type: "button", "aria-label": `把「${card.zh}」拿出合成池`, onclick: () => unpin(t) }, "×")
  );
}

/** 成品的牌 → 卡冊的「新增自製牌」：你選的在前（帶份量），再接抽到的，品質詞、分級尾巴不要。 */
function customFromShot(s) {
  const w = s.weights || {};
  const mine = (s.mine || []).map((t) => (w[t] && w[t] !== 1 ? `(${t}:${w[t]})` : t));
  const start = startFromPrompt([...mine, ...(s.drawn || []).map((d) => d.tag)].join(", "), { lib, renamed: data.renamed || {}, rating: s.rating || "general" });
  if (!handOffCustom(start)) toast("沒做成自製牌：瀏覽器存不了資料。先複製提示詞，再到卡冊新增自製牌、貼上。", { ms: 6000 });
}

/** 自製牌拆開：自製牌那一格拿掉，裡面的牌留在池子裡變成一般的牌（詞庫外的字就不再接進去）。 */
function splitCustom(tag) {
  const c = customOf(tag);
  if (!pool.has(tag)) return;
  const undoTo = stepBefore();
  const from = poolNode(tag)?.getBoundingClientRect();
  const inside = [...customOwners()].filter(([, o]) => o === tag).map(([m]) => m);
  pool.delete(tag);
  commitPins();
  // 裡面的牌從自製牌那一格散開，一張接一張落到自己的位置（像把一疊牌攤開）。
  if (from && !reducedMotion()) {
    inside.forEach((t, i) => {
      const n = poolNode(t);
      if (!n) return;
      const to = n.getBoundingClientRect();
      if (!to.width) return;
      const dx = from.left + from.width / 2 - (to.left + to.width / 2);
      const dy = from.top + from.height / 2 - (to.top + to.height / 2);
      n.animate(
        [
          { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(0.85) rotate(${(i % 2 ? 6 : -6)}deg)`, opacity: 0.2 },
          { transform: "none", opacity: 1 },
        ],
        { duration: DUR.long, delay: i * 45, easing: css(CURVE.settle), fill: "backwards" }
      );
    });
    sfx.deal?.(Math.min(inside.length, 8));
  }
  rememberStep(`「${c?.name || zh(tag)}」又合回一張了`, undoTo);
  if (c?.extra.length) toast(`拆開了：詞庫外的字（${c.extra.map((x) => x.text).join("、")}）不會再接進提示詞`);
}

/** 自製牌的詳情（墨池）：裡面有什麼、拆開、拿出合成池或放進去、去卡冊編輯。 */
function showCustomCard(tag, from) {
  const card = lib.byTag.get(tag);
  const c = card.custom;
  const art = assets.art(tag);
  const inPool = pool.has(tag);
  const sheet = openSheet(
    c.name,
    el(
      "div",
      { class: "detail" },
      art ? el("div", { class: "detail-art" }, el("img", { src: art, alt: c.name })) : cardNode(card, assets, { tagName: "div" }),
      el(
        "div",
        {},
        el("p", { class: "tag-en" }, `自製・${RATING_NAME[c.rating]}・${c.members.length} 張牌${c.extra.length ? `・詞庫外 ${c.extra.length} 個` : ""}`),
        el("dl", {}, el("dt", {}, "裡面"), el("dd", {}, c.members.map((m) => zh(m.tag) + (m.w !== 1 ? ` ×${m.w}` : "")).join("、") || "—"), c.extra.length ? [el("dt", {}, "詞庫外"), el("dd", { dataset: { noI18n: "" } }, c.extra.map((x) => x.text).join(", "))] : null, el("dt", {}, "填入"), el("dd", { class: "cc-fill", dataset: { noI18n: "" } }, fillText(c))),
        el("p", { class: "cc-how" }, "放進合成池就是裡面這幾張牌：照樣補其他段、照樣檢查互斥；詞庫外的字接在提示詞裡。")
      )
    ),
    {
      translateTitle: false,
      foot: [
        el("a", { class: "btn btn-ghost", href: `book.html#card=${encodeURIComponent(tag)}` }, "去卡冊編輯"),
        inPool ? el("button", { class: "btn", type: "button", title: "裡面的牌留在池子裡，變成一張張的牌", onclick: () => (sheet.close(), splitCustom(tag)) }, "拆開") : null,
        inPool
          ? el("button", { class: "btn btn-pool", type: "button", onclick: () => (sheet.close(), unpin(tag)) }, "拿出合成池")
          : el("button", { class: "btn btn-primary", type: "button", onclick: () => (sheet.close(), pin(tag)) }, "放進合成池"),
      ],
    }
  );
  void from;
}

/** 被時代擠掉的牌：時代改成「混合」、放回池子，兩張都留（漢服配摩天樓）。 */
function keepBothEras(tags) {
  poolNote = null;
  setSettings({ eras: [...ERAS], eraMix: true });
  let next = new Set(pool);
  for (const t of tags) if (lib.byTag.has(t)) next = applyPin(lex, next, bans, t, pinOpts({ eraMix: true })).pinned;
  pool = next;
  commitPins();
  renderRules();
  renderLibrary();
  toast(`時代改成「混合」：${tags.map((t) => `「${zh(t)}」`).join("")}放回來了，不同時代的牌可以一起出現`);
}

function popCarried(tag, delay) {
  if (poolMode === "type" || reducedMotion()) return;
  const node = poolNode(tag);
  if (!node) return;
  node.animate(
    [
      { transform: "translateY(14px) scale(0.7)", opacity: 0 },
      { transform: "translateY(-3px) scale(1.04)", opacity: 1, offset: 0.7 },
      { transform: "none", opacity: 1 },
    ],
    { duration: DUR.medium, delay, easing: css(CURVE.out), fill: "backwards" }
  );
}

/** 換下來的原因：同一格（互斥）還是時代對不上。 */
function replaceNote(tag, gone) {
  const item = lex.byTag.get(tag);
  const eraOf = (it) => (it?.era || []).filter((e) => e !== "any");
  const clash = (o) => {
    const a = eraOf(item);
    const b = eraOf(lex.byTag.get(o));
    return a.length && b.length && !a.some((e) => b.includes(e));
  };
  // 沒有人物跟人物的牌互斥，不是「同一格」：分開講。
  const people = gone.filter((o) => tag === "no humans" || o === "no humans");
  const era = gone.filter((o) => !people.includes(o) && clash(o));
  const slot = gone.filter((o) => !people.includes(o) && !clash(o));
  const bits = [];
  if (people.length) bits.push(tag === "no humans" ? `畫面沒有人物：${people.map((t) => `「${zh(t)}」`).join("")}拿下來了` : "放了人物的牌：「沒有人物」拿下來了");
  if (slot.length) bits.push(`同一格只留一張：${slot.map((t) => `「${zh(t)}」`).join("")}換成「${zh(tag)}」`);
  if (era.length) bits.push(`${era.map((t) => `「${zh(t)}」`).join("")}跟「${zh(tag)}」不是同一個時代，先拿下來了`);
  return { text: bits.join("；"), back: gone[0], era };
}

/** 「換回」和 Z：回到放這張之前的樣子，被擠下來的每一張都回來（以前只換回第一張，2026-12-28）。 */
function offerSwapBack(tag, gone, before) {
  const text = `換回來了：${gone.map((t) => `「${zh(t)}」`).join("")}，「${zh(tag)}」拿下來了`;
  poolNote.undo = { text, before, after: stepKey() };
  rememberStep(text, before);
}

let poolNote = null;
// 上一次畫池子時相剋的牌：只有「剛變成相剋」的那幾張要抖。
let lastClash = new Set();

function renderPoolNote() {
  let box = $("pool-note");
  if (!box) {
    box = el("p", { class: "pool-note", id: "pool-note" });
    $("pool-well").after(box);
  }
  box._collapse?.cancel();
  if (!poolNote) {
    if (box.hidden || reducedMotion() || !box.offsetHeight) {
      box.hidden = true;
      return box.replaceChildren();
    }
    // 收起來時高度跟著縮：底下的規則列、抽牌列滑上去，不是一格跳上去。
    const cs = getComputedStyle(box);
    box.style.overflow = "hidden";
    const a = (box._collapse = box.animate(
      [{ height: box.offsetHeight + "px", marginTop: cs.marginTop, opacity: 1 }, { height: "0px", marginTop: "0px", opacity: 0 }],
      { duration: DUR.short, easing: css(CURVE.exit) }
    ));
    a.onfinish = () => {
      box._collapse = null;
      box.style.overflow = "";
      if (poolNote) return;
      box.hidden = true;
      box.replaceChildren();
    };
    a.oncancel = () => {
      box.style.overflow = "";
    };
    return;
  }
  box.hidden = false;
  const back = poolNote.back;
  const era = poolNote.era || [];
  // 原生 replaceChildren 會把 null 寫成「null」字樣（畫面上出現「… null 換回」），不放東西要給空字串。
  box.replaceChildren(
    el("span", {}, poolNote.text),
    // 時代對不上：先給「兩張都留」（改成混合），「換回」會把剛放的那張又踢掉。
    era.length ? el("button", { class: "link-btn", type: "button", onclick: () => keepBothEras(era) }, "改成混合，兩張都留") : "",
    back && lib.byTag.has(back)
      ? el("button", { class: "link-btn", type: "button", onclick: () => swapBack(back) }, "換回")
      : ""
  );
}

const poolNode = (tag) => [...$("pool-well").querySelectorAll(".card")].find((n) => n.dataset.tag === tag);

/**
 * 被擠出池子的牌：回到字盒裡它的位置（跟疊印台一樣）。字盒裡看不到它就飛向字盒那一欄；
 * 字盒整個不在畫面上才原地掀開飄走。以前一律往下飄走，看不出牌去了哪裡。
 */
function liftOut({ node, rect }, delay = 0) {
  if (poolMode === "type") return;
  const tag = node.dataset.tag;
  // 偏好卡牌：回到手上（托盤開著回那一格，收著收進標籤），由托盤自己演。
  if (hand?.has(tag)) return void hand.receive([{ node, rect }], { delay });
  if (reducedMotion() || !rect.width) return;
  const inView = (r) => r && r.width > 0 && r.bottom > 0 && r.top < innerHeight;
  const homeNow = () => (hand?.has(tag) && hand.nodeOf(tag)) || libCardNode(tag);
  const home = homeNow();
  let to = home && home.getBoundingClientRect();
  const goingHome = inView(to);
  if (!goingHome) {
    const g = $("lib-grid").getBoundingClientRect();
    to = inView(g) ? { left: g.left + g.width / 2 - 20, top: Math.max(g.top, 0) + 20, width: 40 } : null;
  }
  if (to) {
    // 偏好卡牌的牌回托盤：托盤那一格先藏著，影子落地才亮（hand.reveal）。
    if (hand?.has(tag)) hand.arriveAt(tag, 1400);
    const ghost = cloneCard(node);
    ghost.classList.remove("is-related", "is-clash", "is-clashing", "dropped");
    // 追著落點飛：字盒捲動、托盤變寬都跟得上，落在那張牌上、壓一下。
    flight(ghost, rect, goingHome ? () => (inView(homeNow()?.getBoundingClientRect()) ? homeNow() : to) : to, {
      delay,
      tilt: 5,
      zIndex: 80,
      endOpacity: goingHome ? 1 : 0,
      onLand: () => {
        if (hand?.has(tag)) hand.reveal(tag);
        const h = goingHome && homeNow();
        if (h?.isConnected && !h.closest(".fav-hand")) h.animate([{ transform: "none" }, { transform: "translateY(3px) scale(0.96)" }, { transform: "translateY(-1px) scale(1.01)" }, { transform: "none" }], { duration: DUR.medium, easing: css(CURVE.out) });
      },
    });
    return;
  }
  const ghost = cloneCard(node);
  Object.assign(ghost.style, { position: "fixed", left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", margin: "0", zIndex: "80", pointerEvents: "none" });
  ghost.style.setProperty("--card-w", rect.width + "px");
  document.body.append(ghost);
  ghost.animate(
    [
      { transform: "none", opacity: 1 },
      { transform: "translate(-18px, 26px) rotate(-10deg)", opacity: 0 },
    ],
    { duration: DUR.long, easing: css(CURVE.in), fill: "forwards" }
  );
  setTimeout(() => dropAnimated(ghost), DUR.long + 20);
}

/**
 * 給螢幕閱讀器的一句話（畫面上的回饋已經在發生的地方了）：寫在只給讀屏的 #live（跟疊印台一樣）。
 * 以前借用畫面上的 #toast：先清空、收起來再寫字，把還有效的提示（清空合成池的「復原」、Z）一起清掉；
 * 收起來的 #toast 又是 inert，讀屏也略過這句。
 */
function announce(text) {
  const t = $("live");
  if (!t) return;
  t.textContent = "";
  setTimeout(() => (t.textContent = text), 30);
}

/** 拿出合成池。viaDrag：拖回字盒的那張由 drag.js 飛回去，這裡只讓它連帶的牌飛。 */
// 墨池沒有疊印台那樣完整的撤回紀錄；封鎖、拿出最容易手滑（Delete、拖歪了、×點偏），留最後一步讓 Z／Ctrl+Z 撿回來。
// 只認幾秒內、而且之後池子和廢字簍都沒再動過的那一步：不然撿回來的是舊的狀態、會蓋掉後來做的事。
let lastStep = null;
// 權重也算：拿出一張之後又調了別張的份量，復原會把整份舊權重蓋回去，那時就不給復原了。
const stepKey = () => [...pool].join("|") + "#" + [...bans].sort().join("|") + "#" + [...weights].map(([t, w]) => `${t}=${w}`).sort().join("|");
const stepBefore = () => ({ orderedPins, pool: new Set(pool), bans: new Set(bans), weights: new Map(weights), ai: [...aiFilled] });
/** 復原之後，哪些牌是 AI補牌 補的也照那時候的（不然「AI」標記和「清掉補牌」的張數會少掉）。 */
function restoreAiMarks(list) {
  aiFilled.clear();
  for (const t of list || []) if (pool.has(t)) aiFilled.add(t);
  saveAiFilled();
}
function rememberStep(text, before) {
  lastStep = { text, before, at: Date.now(), after: stepKey() };
}
function undoLastStep() {
  const s = lastStep;
  lastStep = null;
  if (!s || Date.now() - s.at > 10000 || stepKey() !== s.after) return false;
  const restored = [...s.before.pool].filter(tag => !pool.has(tag));
  orderedPins = !!s.before.orderedPins;
  pool = s.before.pool;
  bans = s.before.bans;
  weights = s.before.weights;
  restoreAiMarks(s.before.ai);
  // 封鎖時從偏好卡牌拿掉的那張（ban）：一起放回托盤。
  if (s.before.hand && hand && !hand.has(s.before.hand)) hand.add(s.before.hand, null, { quiet: true });
  commitPins();
  restored.slice(0, 12).forEach((tag, i) => cue(poolNode(tag), -1, i * 12));
  renderTrash();
  sfx.lift();
  toast(s.text);
  return true;
}

/** 池子底下的「換回」。說明還在就代表池子沒再動過；真的對不上（別的分頁改過）就照舊只換回第一張。 */
function swapBack(first) {
  const undo = poolNote?.undo;
  poolNote = null;
  if (undo && stepKey() === undo.after) {
    lastStep = { ...undo, at: Date.now() };
    if (undoLastStep()) return;
  }
  pin(first);
}

function unpin(tag, { viaDrag = false } = {}) {
  const undoTo = stepBefore();
  const before = new Set(pool);
  if (isCustomTag(tag)) {
    // 自製牌：它帶進來的牌一起拿掉（池子裡別張自製牌也有的留著）。
    // 畫在哪一格只認先放的那張（customOwners）：別張也要的牌另外算，不然拿走 A 會把 B 的藍眼一起帶走。
    const need = customNeeds(tag);
    for (const [m, o] of customOwners()) if (o === tag && !need.has(m)) pool.delete(m);
  }
  pool.delete(tag);
  for (const b of lex.byTag.get(tag)?.bind || []) pool.delete(b);
  const gone = [...before].filter((t) => !pool.has(t) && !(viaDrag && t === tag));
  // 拖回托盤的那張 drag.js 自己落下去，托盤那格立刻亮；其他的由 liftOut 的影子落地才亮。
  if (viaDrag && hand?.has(tag)) hand.arriveAt(tag, 0);
  // 以前按 × 牌就不見了：現在先記下位置，重畫之後從原地飛回字盒。
  // 影子跟重畫在同一個 task 裡做好（不用 setTimeout）：中間不會有一格牌不見了的空白。
  const leaving = gone.map(poolNode).filter(Boolean).map((n) => ({ node: n, rect: n.getBoundingClientRect() }));
  if (before.size !== pool.size) sfx.lift();
  commitPins();
  leaving.forEach((l, i) => liftOut(l, i * 60));
  if (before.size !== pool.size) rememberStep(`「${zh(tag)}」放回合成池了`, undoTo);
}

/** 丟進廢字簍。viaDrag：拖進去的那張 drag.js 已經演過被吸進去，這裡不重演。 */
function ban(tag, { viaDrag = false, from = null } = {}) {
  if (!lib.byTag.has(tag)) return;
  // 自製牌是好幾張牌：整張丟進廢字簍沒有意義，當成拿出合成池。
  if (isCustomTag(tag)) return pool.has(tag) ? unpin(tag) : undefined;
  // 用按鈕或 Delete 封鎖的：牌從它現在的位置（池裡或字盒裡；從詳情按的就從那張大圖）轉著縮進廢字簍。
  const src = viaDrag ? null : from || ((n) => n && { node: n, rect: n.getBoundingClientRect() })(poolNode(tag) || libCardNode(tag));
  // 面板開著：牌飛進面板裡（落在它的位置、原尺寸），不是縮進右下角的簍子。
  const intoPanel = !!(trashPanel?.isOpen && src && src.rect.width && !reducedMotion());
  if (src && !intoPanel) flyToTrash(src);
  // 影子在蓋章之前複製（彩色的那張），路上才慢慢褪成灰。
  const ghost = intoPanel ? cloneCard(src.node) : null;
  const undoTo = stepBefore();
  if (hand?.has(tag)) {
    undoTo.hand = tag;
    hand.remove(tag, { quiet: true });
  }
  // 揉紙聲在牌被吸進簍子的那一刻（拖的在放開後落進去，按的要先飛過去）。
  setTimeout(() => sfx.trash(), viaDrag ? DUR.short : DUR.long);
  const next = applyBan(lex, pool, bans, tag);
  pool = next.pinned;
  bans = next.userBanned;
  commitPins();
  renderTrash(true, { arriving: intoPanel ? tag : null });
  rememberStep(`「${zh(tag)}」從廢字簍撿回來了`, undoTo);
  if (intoPanel) {
    ghost.classList.remove("dropped", "is-related", "is-clashing", "fav-card");
    ghost.style.visibility = "";
    const { duration } = flight(ghost, src.rect, () => trashPanel.nodeOf(tag), { arc: 70, tilt: -8, onLand: () => trashPanel.land(tag) });
    trashPanel.fade(ghost, duration);
  }
}

/** 牌轉著縮進右下角的廢字簍（跟拖進去的吸入同一個樣子）。 */
function flyToTrash({ node, rect }) {
  if (reducedMotion() || !rect.width) return;
  const bin = $("trash")?.getBoundingClientRect();
  if (!bin || !bin.width) return;
  const ghost = cloneCard(node);
  Object.assign(ghost.style, { position: "fixed", left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", margin: "0", zIndex: "80", pointerEvents: "none" });
  ghost.style.setProperty("--card-w", rect.width + "px");
  document.body.append(ghost);
  const dx = bin.left + bin.width / 2 - (rect.left + rect.width / 2);
  const dy = bin.top + bin.height / 2 - (rect.top + rect.height / 2);
  ghost.animate(
    [
      { transform: "none", opacity: 1 },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 40}px) scale(0.7) rotate(-14deg)`, opacity: 1, offset: 0.55 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.08) rotate(-200deg)`, opacity: 0.2 },
    ],
    { duration: DUR.xl, easing: css(CURVE.travel), fill: "forwards" }
  );
  setTimeout(() => dropAnimated(ghost), DUR.xl + 20);
}

function unban(tag) {
  if (!bans.delete(tag)) return;
  commitPins();
  renderTrash();
  sfx.lift();
  // 字盒那張撿回來的輕輕跳一下（看得出是哪張回來了）。面板開著的話由面板演：牌從面板飛回這一格。
  const n = libCardNode(tag);
  if (n && !trashPanel?.isOpen && !reducedMotion()) n.animate([{ scale: "1.08" }, { scale: "1" }], { duration: DUR.medium, easing: css(CURVE.settle) });
  announce(`「${zh(tag)}」撿回來了，之後又可能抽到`);
}

// 合成池的「復原」（清空、全部加入、套牌組／貼上）是回到那一步之前的整個池子，只對「剛剛那一步」有效。
// 之後池子又動過，再按復原會把新放的牌一起蓋掉（以前會，而且不吭聲）：池子一變就把那則提示收掉。
let poolUndo = null;
const poolKey = () => JSON.stringify([orderedPins, ...pool]);
// 那一步之後才封鎖、才撿回來的字：復原時照留。以前按復原會把剛封鎖的牌又放出來（2026-12-24）。
let bansSince = { added: [], freed: [] };
const bansBack = (list) => {
  const out = new Set([...list, ...bansSince.added]);
  for (const t of bansSince.freed) out.delete(t);
  return out;
};
const poolBack = (list) => [...list].filter((t) => !bansSince.added.includes(t));
function poolUndoToast(text, action) {
  const at = new Set(bans);
  const run = action.run;
  action.run = () => {
    bansSince = { added: [...bans].filter((t) => !at.has(t)), freed: [...at].filter((t) => !bans.has(t)) };
    run();
  };
  toast(text, { action });
  poolUndo = { action, pool: poolKey() };
}

// 上次讀到（或寫進去）的廢字簍。存檔只寫這一頁加減的那幾張，不整份蓋掉：
// 開兩個墨池時，以前在這頁放一張牌，就把另一頁剛封鎖的字沖掉了（2026-12-24）。
let bansSeen = new Set();
function storeBans() {
  const stored = S.loadBans();
  const next = new Set(stored);
  for (const t of bans) if (!bansSeen.has(t)) next.add(t);
  for (const t of bansSeen) if (!bans.has(t)) next.delete(t);
  const same = next.size === stored.length && stored.every((t) => next.has(t));
  // 存不進去（儲存空間滿了）：這邊的照用，下次再試；不能當成別頁把它們撿走了。
  if (!same && S.saveBans(next) === false) return;
  for (const t of [...bans]) if (!next.has(t)) bans.delete(t);
  for (const t of next) if (!pool.has(t) && lib.byTag.has(t)) bans.add(t);
  bansSeen = new Set(bans);
}

function commitPins(fresh) {
  workVersion++;
  if (poolUndo && poolKey() !== poolUndo.pool) {
    dropToastAction(poolUndo.action);
    poolUndo = null;
  }
  // 不在合成池裡的牌不留份量（拿出去、被擠掉的；擠掉的另外記在 parkedWeights）。
  for (const t of [...weights.keys()]) if (!pool.has(t)) weights.delete(t);
  if (!pool.size && parseContext.length) parseContext = [];
  storeBans();
  hand?.update();
  // 說明只講「剛剛那一步」：再動一次池子，舊的換下說明就收掉。
  if (!fresh) poolNote = null;
  // 合成池變高變矮（第一張牌進來、清空、多一排）：標題區那行張數出現收起時慢慢長，
  // 底下的規則、抽牌列、成品牆從原位置滑過去，不是整片一格跳（2026-11-21）。
  const poolHead = $("pool-well").parentElement.querySelector(":scope > .panel-head");
  const headWas = poolHead?.getBoundingClientRect().height || 0;
  const growHead = heightChange(poolHead);
  const below = slideBelow($("pool-well"));
  // 池子整塊重畫：同一張牌從舊位置滑到新位置，不是一格一格跳（拿出一張、擠掉一張時最明顯）。
  flipBy($("pool-well"), ".pool-slot", (n) => n.querySelector(".card")?.dataset.tag, () => renderPool(fresh));
  renderPoolNote();
  repaintLibrary();
  renderTrash();
  renderGoFloat();
  // 標題區自己會慢慢長高，底下跟著慢慢走：滑的那一段扣掉它長的。
  below.done((poolHead?.getBoundingClientRect().height || 0) - headWas);
  growHead.done();
}

/**
 * anchor 底下的東西（同一層後面的兄弟，再往外一層後面的兄弟，到主欄為止）：先記位置，改完 DOM 再叫 done(skip)，
 * 位置變了的從原位置滑到新位置（FLIP，只動 transform）。skip：這段位移裡有多少是上面另外慢慢長出來的（不要演兩次）。
 */
function slideBelow(anchor) {
  if (!anchor || reducedMotion() || "booting" in document.documentElement.dataset) return { done() {} };
  const nodes = [];
  for (let n = anchor; n && n.id !== "work" && n !== document.body; n = n.parentElement) {
    for (let sib = n.nextElementSibling; sib; sib = sib.nextElementSibling) if (!sib.hidden && sib.offsetHeight) nodes.push(sib);
  }
  const was = new Map(nodes.map((n) => [n, n.getBoundingClientRect().top]));
  return {
    done(skip = 0) {
      let rising = null;
      for (const [n, top] of was) {
        if (!n.isConnected || n.hidden) continue;
        const d = top - n.getBoundingClientRect().top + skip;
        if (Math.abs(d) < 1) continue;
        const a = n.animate([{ transform: `translateY(${d.toFixed(1)}px)` }, { transform: "none" }], { duration: DUR.medium, easing: css(CURVE.out) });
        if (d > 0) rising = a;
      }
      // 合成池變矮：面板（overflow: hidden）一格就縮好，還在往上滑的抽牌列會被它的下緣切掉一截。滑完再裁。
      const panel = rising && anchor.closest(".pool");
      if (!panel) return;
      const mark = (panel._sliding = rising);
      panel.classList.add("is-sliding");
      settle(rising, DUR.medium + 80).then(() => {
        if (panel._sliding === mark) panel.classList.remove("is-sliding");
      });
    },
  };
}

/** 調一張合成池裡的牌的份量：右下角的數字跳一下、蓋章聲。 */
function setWeight(tag, w) {
  if (!pool.has(tag)) return;
  if ((weights.get(tag) || 1) === w) return;
  if (w === 1) weights.delete(tag);
  else weights.set(tag, w);
  // 份量也是工作台的一部分：助手想到一半你調了份量，它的寫入要知道（stale），不能把你的蓋掉。
  workVersion++;
  paintWeight(poolNode(tag), w, { pop: true });
  // 調整數值時保留原按鈕，關閉份量選單後鍵盤焦點才回得來。
  renderPinPreview(tag);
  sfx.stamp?.();
}

function zh(tag) {
  return lib.byTag.get(tag)?.zh || lex.byTag.get(tag)?.zh || tag;
}

/* ================= 合成池 ================= */

/**
 * 從卡冊、疊印台帶牌過來：牌依序落進合成池（換版的錯開動畫之後接著落），並跳一行說從哪裡來的。
 * 以前是靜靜地出現在池子裡，看不出是剛帶過來的。
 */
function greetHandoff() {
  const from = { book: "卡冊", fuse: "疊印台", album: "作品冊", parse: "解析池" }[S.handoffFrom];
  if (!from || !pool.size) return;
  if (handoffMerged) return void setTimeout(() => toast(`從${from}帶來的牌加進合成池了，共 ${pool.size} 張`), DUR.long);
  const cards = [...$("pool-well").querySelectorAll(".card")];
  if (!reducedMotion()) {
    cards.forEach((c, i) =>
      c.animate(
        [{ opacity: 0, transform: "translateY(-28px) rotate(-4deg) scale(0.92)" }, { opacity: 1, transform: "none" }],
        { duration: DUR.long, delay: DUR.short + Math.min(i, 10) * 45, easing: css(CURVE.settle), fill: "backwards" }
      )
    );
    setTimeout(() => sfx.deal?.(Math.min(6, cards.length + 1)), DUR.short);
  }
  const was = handoffReplaced;
  handoffReplaced = null;
  if (!was) return void setTimeout(() => toast(`從${from}帶來 ${pool.size} 張牌，已經放進合成池`), DUR.long);
  const text = !was.free
    ? `從${from}帶來 ${pool.size} 張牌，換掉了原本的 ${was.tags.length} 張`
    : was.lost
      ? `從${from}帶來 ${pool.size} 張牌，換掉了原本的 ${was.tags.length} 張和 ${was.free.length} 個自由詞`
      : `從${from}帶來 ${pool.size} 張牌，換掉了原本的 ${was.free.length} 個自由詞`;
  setTimeout(
    () =>
      poolUndoToast(text, {
        label: "復原",
        key: "Z",
        run: () => {
          orderedPins = was.orderedPins;
          pool = new Set(poolBack(was.tags));
          weights = new Map(Object.entries(was.weights).filter(([t, w]) => pool.has(t) && w !== 1));
          if (was.free) {
            freeTerms = [...was.free];
            saveFreeTerms();
          }
          restoreAiMarks(was.ai);
          commitPins();
        },
      }),
    DUR.long
  );
}

const modelName = (p) => String(p || "").split(/[\\/]/).pop().replace(/\.safetensors$/i, "");

// 換順序不算改牌。
const recipeKey = () => JSON.stringify([[...pool].sort(), freeTerms, genSeed(null)]);
/** 帶來的牌、自由詞、種子動過了：便條收掉，之後照平常抽。 */
function syncRecipe() {
  if (recipeLive && recipeLive.key !== recipeKey()) recipeLive.close();
}
onSeedChange(syncRecipe);

/** 照這張再印那一輪的設定：每段 0 張、不抽角色、不勾群組、不補相關。只換這一輪用的那份，使用者的設定不動。 */
const asPrinted = (s) => ({
  ...structuredClone(s),
  counts: Object.fromEntries(Object.keys(s.counts || {}).map((k) => [k, 0])),
  mustDraw: {}, groups: null, relatedFill: { ...s.relatedFill, on: false },
  drawCharacter: false, characterSeries: false, drawJob: false, samePerson: false, pinCompanions: false,
});

/** 每段都 0 張，引擎偶爾還是會補人數牌（1boy、multiple girls）：不是那張原本有的拿掉。品質字、分級字不是牌，照留。 */
function keepOnly(drawn, tags) {
  const ok = (t) => tags.has(t) || !lib.byTag.has(t);
  drawn.positive = String(drawn.positive || "").split(",").map((s) => s.trim()).filter((t) => t && ok(t)).join(", ");
  for (const [sec, list] of Object.entries(drawn.sections || {})) if (Array.isArray(list)) drawn.sections[sec] = list.filter(ok);
  if (Array.isArray(drawn.trace?.kept)) drawn.trace.kept = drawn.trace.kept.filter((k) => ok(k.tag));
}

/** 逗號分開的一串字裡，seen 已經有的拿掉（順手記進 seen）：LoRA 觸發詞常常本來就在那張的牌、字裡。 */
function dropSeen(text, seen) {
  return String(text || "").split(",").map((s) => s.trim()).filter((s) => {
    const k = normTag(s) || s;
    if (!s || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).join(", ");
}

/** 合成池現在的牌（照順序）和份量：跟帶過來時一樣，才照那張的提示詞原樣送。 */
const poolAsIs = () => JSON.stringify([[...pool], [...weights].sort()]);
const RATING_WORD = { sensitive: 1, questionable: 2, nsfw: 2, "rating questionable": 2, explicit: 3, "rating explicit": 3 };
/**
 * 照這張再印：那張記錄的提示詞一字不差送出（分級字的位置、舊的 sfw 都照當時的；平常抽牌照現在的寫法）。
 * 回空字串＝照現在的規則重組：牌的順序、份量動過，或分級調低了、那張的字現在不能出。
 */
function exactOf(recipe) {
  if (!recipe?.exact || recipe.pool !== poolAsIs()) return "";
  const rating = ratingOf(settings);
  const fits = recipe.exact.split(",").every((x) => {
    const card = lib.byTag.get(parseWeighted(x).tag);
    return (RATING_WORD[normTag(x)] || 0) <= RATINGS.indexOf(rating) && !(card && ratingBlocked(card.item, rating));
  });
  return fits ? recipe.exact : "";
}

/**
 * 照這張再印（作品冊、日誌）：合成池最上面一張小便條，說這張的時代、種子已經照那張；
 * 那張的底模、LoRA 跟現在選的不一樣就問「換成這組模型」——換模型要重新載入、很慢，不自己換。
 * 放在牌的上面：以前在抽牌那排上面，二十幾張牌一攤開就在畫面外（1440×900 量到 y=1597），沒人看到。
 * 便條開著＝這張的配方還算數（recipeLive）；所以不自己收，等人收、改牌或換種子。
 */
function greetRecipe() {
  const r = handoffRecipe;
  handoffRecipe = null;
  if (!r) return;
  recipeLive = { key: recipeKey(), sent: false, exact: usablePrompt(r.positive), pool: poolAsIs(), close: () => dismiss() };
  renderPinPreview();
  const barred = (r.extra || []).filter((x) => isBannedWord(x));
  const comma = english ? ", " : "、";
  const size = SIZES.find((s) => s.w === r.width && s.h === r.height);
  // 原圖的尺寸墨池沒有（多半是 Hires 之後的大小）：照現在的印，要說一聲，不然構圖不一樣也不知道為什麼。
  const nowSize = SIZES.find((s) => s.w === settings.width && s.h === settings.height);
  const sizeBit = size ? size.zh : r.width && r.height && nowSize ? `尺寸 ${r.width}×${r.height} 墨池沒有，照現在的 ${nowSize.zh}` : "";
  const bits = [r.era ? `時代：${ERA_LABELS[r.era] || r.era}` : "", sizeBit, r.seed != null ? `種子固定 ${r.seed}` : ""].filter(Boolean);
  // 權重也比：同一個 LoRA 從 1.0 改成 0.6 印出來不一樣，不能說「跟現在選的一樣」（舊紀錄沒有權重的只比名字）。
  // 資料夾也比（兩個資料夾裡同名的檔是不同的 LoRA）；舊紀錄沒有資料夾的只比檔名。
  const sameFolders = !!r.loras?.length && r.loras.every((l) => l.folder != null);
  const loraKey = (l, withStrength) => (sameFolders ? `${l.folder || ""}/` : "") + modelName(l.file) + (withStrength ? `@${Number(l.strength).toFixed(2)}` : "");
  const strengths = !!r.loras?.length && r.loras.every((l) => Number.isFinite(Number(l.strength)) && l.strength != null);
  const nowLoras = currentLorasPayload().map((l) => loraKey(l, strengths)).sort().join("|");
  const wantLoras = r.loras ? r.loras.map((l) => loraKey(l, strengths)).sort().join("|") : nowLoras;
  // 底模比完整路徑（只統一斜線、大小寫）：兩個資料夾裡同名的檔是不同的底模（2026-11-20 第五輪檢查：
  // A/same 跟 B/same 被說成「跟現在選的一樣」，實際照 B 印）。舊紀錄只有檔名的照舊只比檔名。
  const pathKey = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();
  const hasFolder = (p) => /[\\/]/.test(String(p || ""));
  const ckptDiff = !!r.ckpt && (hasFolder(r.ckpt) ? pathKey(r.ckpt) !== pathKey(currentCkpt()) : modelName(r.ckpt) !== modelName(currentCkpt()));
  const differ = ckptDiff || wantLoras !== nowLoras;
  // 同名、不同資料夾：便條上寫出資料夾（A/same），不然看起來一樣。
  const ckptLabel = ckptDiff && hasFolder(r.ckpt) && modelName(r.ckpt) === modelName(currentCkpt())
    ? String(r.ckpt).replace(/\\/g, "/").replace(/\.safetensors$/i, "")
    : modelName(r.ckpt);
  let names = [ckptLabel || modelName(currentCkpt()) || "預設底模", ...(r.loras || []).map((l) => modelName(l.file))];
  const close = el("button", { class: "recipe-note-x", type: "button", "aria-label": "收起", title: "收起", html: ICONS.close, onclick: () => dismiss() });
  const swap = differ
    ? el("button", { class: "btn btn-small btn-primary", type: "button", onclick: (e) => takeModels(e.currentTarget) }, "換成這組模型")
    : null;
  const keep = differ ? el("button", { class: "btn btn-small btn-ghost", type: "button", onclick: () => fold(line) }, "不用，照現在的") : null;
  const used = el("span", {}, `這張用 ${names.join("＋")}`);
  const line = el("p", { class: "recipe-note-models" }, used, differ ? null : el("small", {}, "（跟現在選的一樣）"), swap, keep);
  // 檔名換成清單上的名字（LoRA 的檔名常常是一串亂碼）：清單讀到了再換，讀不到就留檔名。
  modelTitles()
    .then((title) => {
      // 同名不同資料夾時留著「資料夾/檔名」，清單上的名字兩顆可能一樣。
      names = [(r.ckpt && ckptLabel === modelName(r.ckpt) && title.ckpt(r.ckpt)) || names[0], ...(r.loras || []).map((l, i) => title.lora(l.file) || names[i + 1])];
      if (used.isConnected) used.textContent = t(`這張用 ${names.join("＋")}`);
    })
    .catch(() => {});
  const note = el(
    "div",
    { class: "recipe-note", id: "recipe-note", role: "status" },
    el("p", { class: "recipe-note-head" }, el("b", {}, "照這張再印"), bits.length ? el("span", {}, bits.join("・")) : null),
    line,
    freeTerms.length ? el("p", {}, `詞庫沒有的字也帶來了：${freeTerms.join(comma)}`) : null,
    barred.length ? el("p", {}, `這幾個字不能用，沒帶來：${barred.join(comma)}`) : null,
    el("p", { class: "recipe-note-as" }, r.seed != null ? "照原來的牌印一張，引擎和 AI 都不多補。改牌、換種子或收起這張便條，就照平常抽。" : "照原來的牌印，引擎和 AI 都不多補。改牌或收起這張便條，就照平常抽。"),
    close
  );
  $("pool-well").before(note);
  if (!reducedMotion()) note.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: DUR.long, delay: DUR.long, easing: css(CURVE.out), fill: "backwards" });
  async function takeModels(btn) {
    btn.disabled = true;
    btn.textContent = "換模型中…";
    let missing = [];
    try {
      missing = await applyRecipeModels({ checkpoint: r.ckpt, loras: r.loras || currentLorasPayload() });
    } catch (err) {
      btn.disabled = false;
      btn.textContent = "換成這組模型";
      refuse(btn);
      return toast(`換不了模型：${friendlyError(err)}`);
    }
    if (missing.length) toast(`換好了，但這台找不到：${missing.map(modelName).join("、")}`);
    else toast("換成這張的底模和 LoRA 了");
    line.replaceChildren(el("span", {}, missing.length ? `這台找不到 ${missing.map(modelName).join("、")}，其他照那張` : `模型換成 ${names.join("＋")} 了`));
  }
  function dismiss() {
    if (recipeLive) {
      recipeLive = null;
      renderPinPreview();
    }
    fold(note);
  }
  function fold(node) {
    if (!node.isConnected || node.dataset.out) return;
    node.dataset.out = "true";
    if (reducedMotion()) return node.remove();
    const h = node.getBoundingClientRect().height;
    node.animate([{ opacity: 1, height: `${h}px` }, { opacity: 0, height: "0px", marginBlock: "0px", paddingBlock: "0px" }], { duration: DUR.medium, easing: css(CURVE.out) }).onfinish = () => node.remove();
  }
}

const starterAllowed = tag => lib.byTag.has(tag) && !ratingBlocked(lib.byTag.get(tag).item, ratingOf(settings)) && !bans.has(tag);

function reshuffleStarters() {
  starterPick = pickStarters(starterAllowed, (starterPick || []).map(s => s.name));
  renderPool();
  const starters = $("pool-well").querySelector(".quick-starters");
  if (!reducedMotion()) starters?.classList.add("is-shuffled");
  starters?.querySelector(".quick-starters-more")?.focus({ preventScroll: true });
  sfx.shuffle?.();
}

/**
 * 「清空」「帶牌去疊印台」這種跟著池子有沒有牌出現的小東西：沒牌時收起來但留著位置，
 * 旁邊的「貼上」「牌組」不會一下左一下右；出現、消失只淡一下（styles.css 的 .is-off）。
 * inert：收著的時候點不到、Tab 走不到、讀屏也略過。
 */
function shownInPlace(node, on) {
  if (!node) return;
  node.classList.toggle("is-off", !on);
  node.inert = !on;
}

/**
 * 空池的說明在第一張牌進來時淡掉，不是一下就不見：牌還在路上，框裡不該先空一拍。
 * 影子疊在原位（不佔版面，.is-leaving 也不算「空池」），淡完就拿掉。
 */
function fadeOutPoolEmpty(well) {
  const old = well.querySelector(":scope > .pool-empty");
  if (!old || reducedMotion() || !old.offsetWidth) return null;
  const at = { left: old.offsetLeft, top: old.offsetTop, width: old.offsetWidth };
  return () => {
    old.classList.add("is-leaving");
    old.inert = true;
    // 墊在新牌底下（z-index -1 只在框自己的層裡往下疊，不會掉到頁面後面），超出框的裁掉：
    // 以前蓋在牌上面，點起手組那 0.2 秒字和牌疊成一團，還壓到「已選詞」那行（2026-12-24）。
    well.style.isolation = "isolate";
    Object.assign(old.style, { position: "absolute", left: at.left + "px", top: at.top + "px", width: at.width + "px", maxHeight: `calc(100% - ${at.top}px)`, overflow: "hidden", zIndex: "-1", margin: "0", pointerEvents: "none", animation: "none" });
    well.append(old);
    const a = old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.micro, easing: css(CURVE.out), fill: "forwards" });
    const drop = () => {
      dropAnimated(old);
      if (!well.querySelector(":scope > .is-leaving")) well.style.isolation = "";
    };
    a.onfinish = drop;
    a.oncancel = drop;
    setTimeout(drop, DUR.micro + 150);
  };
}

/** 長相、服裝、姿勢、場景都設 0（引擎只放合成池的牌，加上人物和畫質字）。 */
const allCountsZero = () => ["feature", "clothing", "pose", "env"].every((k) => !(Number(settings?.counts?.[k]) > 0));

// 僅列出當前分級可用的選牌。自製牌展開為成員與額外提示詞。
let plainPins = false;
const tagMode = $("pin-mode");
const weightPanel = $("pin-weight");
let weightAnchor;
wirePopover(weightPanel, () => weightAnchor);

function syncPinMode() {
  const plain = plainPins || !("showPopover" in HTMLElement.prototype) || !matchMedia("(min-width: 64rem)").matches;
  const tagsBox = $("pin-tags");
  const textBox = $("pin-text");
  const changed = tagsBox.hidden !== plain;
  const fromEl = plain ? tagsBox : textBox;
  const maxFrom = fromEl.scrollHeight - fromEl.clientHeight;
  const scrollRatio = changed && maxFrom > 0 ? fromEl.scrollTop / maxFrom : 0;
  const grow = changed ? heightChange($("pin-preview")) : null;
  const outgoing = changed ? ghostOut($("pin-preview"), plain ? ".pin-tag" : "#pin-text", { max: 16 }) : null;
  if (plain) weightPanel.hidePopover?.();
  textBox.classList.toggle("visually-clipped", !plain);
  textBox.tabIndex = plain ? 0 : -1;
  textBox.setAttribute("aria-hidden", String(!plain));
  tagsBox.hidden = plain;
  if (changed) {
    const toEl = plain ? textBox : tagsBox;
    const maxTo = toEl.scrollHeight - toEl.clientHeight;
    if (scrollRatio > 0 && maxTo > 0) toEl.scrollTop = Math.round(scrollRatio * maxTo);
    grow.done();
    outgoing.done();
    if (plain) cue(textBox, -1);
    else {
      const chips = [...tagsBox.querySelectorAll(".pin-tag")];
      if (chips.length) chips.slice(0, 10).forEach((n, i) => cue(n, 1, i * 10));
      else cue(tagsBox, 1);
    }
    if (!("booting" in document.documentElement.dataset)) seat(tagMode);
  }
  tagMode.textContent = t(plain ? "標籤模式" : "文字模式");
}
tagMode.onclick = () => { plainPins = !plainPins; syncPinMode(); };
matchMedia("(min-width: 64rem)").addEventListener("change", syncPinMode);
syncPinMode();

function highlightTag(tag, on) {
  for (const button of $("pin-tags").children)
    if (button.dataset.owner === tag) button.classList.toggle("is-linked", on);
  poolNode(tag)?.classList.toggle("is-linked", on);
}
for (const type of ["pointerover", "pointerout", "focusin", "focusout"]) {
  for (const host of [$("pool-well"), $("pin-tags")]) host.addEventListener(type, e => {
    const node = e.target.closest(".card[data-tag], [data-owner]");
    if (!node || node.contains(e.relatedTarget)) return;
    highlightTag(node.dataset.owner || node.dataset.tag, type === "pointerover" || type === "focusin");
  });
}
function updatePinTag(btn, tag) {
  const label = weightPositive(tag, { [tag]: weights.get(tag) });
  if (btn.textContent === label) return;
  const weight = weights.get(tag) || 1;
  const previous = Number(btn.dataset.weight);
  btn.dataset.weight = String(weight);
  btn.textContent = label;
  if (previous) cue(btn, weight < previous ? -1 : 1);
  btn.setAttribute("aria-label", btn.textContent + " · " + t("調整份量"));
}

let lastPreviewRating;
function renderPinTags(tags, extra, rating) {
  const box = $("pin-tags");
  const owner = customOwners();
  const active = document.activeElement?.dataset.pin;
  const oldScroll = box.scrollTop;
  const old = new Map([...box.querySelectorAll(".pin-tag")].map(n => [n.dataset.pin, n]));
  const added = [];
  const animate = !box.hidden && !reducedMotion() && lastPreviewRating === rating;
  lastPreviewRating = rating;
  const ghost = animate && [...old.keys()].some(k => !pool.has(k)) ?
    ghostOut(box, ".pin-tag", { key: n => n.dataset.pin, onlyGone: true, max: 18 }) : null;
  const reconcile = () => {
    let cursor = box.firstChild;
    for (const tag of tags) {
      const btn = old.get(tag) || makeTag(tag);
      if (!old.has(tag)) added.push(btn);
      btn.dataset.owner = owner.get(tag) || tag;
      updatePinTag(btn, tag);
      if (btn !== cursor) box.insertBefore(btn, cursor);
      cursor = btn.nextSibling;
    }
    if (extra && cursor?.nodeType === Node.TEXT_NODE && cursor.data === extra) cursor = cursor.nextSibling;
    else if (extra) box.insertBefore(document.createTextNode(extra), cursor);
    while (cursor) {
      const next = cursor.nextSibling;
      cursor.remove();
      cursor = next;
    }
    box.scrollTop = oldScroll;
  };
  if (animate) flipBy(box, ".pin-tag", n => n.dataset.pin, reconcile);
  else reconcile();
  ghost?.done();
  if (animate) added.slice(0, 16).forEach((n, i) => cue(n, 1, i * 8));
  function makeTag(tag) {
    const btn = el("button", { type: "button", class: "pin-tag", title: "調整份量", popovertarget: "pin-weight",
      dataset: { pin: tag, owner: owner.get(tag) || tag }, onclick: () => {
        weightAnchor = btn;
        const row = weightRow(weights.get(tag) || 1, w => setWeight(tag, w), el);
        (row.querySelector('[aria-checked="true"]') || row.querySelector("button")).autofocus = true;
        weightPanel.replaceChildren(el("strong", { "data-no-i18n": true }, tag), row);
      }
    });
    return btn;
  }
  if (active) [...box.children].find(n => n.dataset.pin === active)?.focus({ preventScroll: true });
}

function renderPinPreview(changedWeight) {
  const rating = ratingOf(settings);
  const tags = [...pool].filter(tag => {
    const card = lib.byTag.get(tag);
    return card && !isCustomTag(tag) && !ratingBlocked(card.item, rating);
  });
  const extra = poolExtras(rating);
  const text = [weightPositive(tags.join(", "), Object.fromEntries(weights)), extra].filter(Boolean).join(", ");
  $("pin-preview").hidden = !text || poolMode === "type";
  const existing = changedWeight && [...$("pin-tags").children].find(btn => btn.dataset.pin === changedWeight);
  if (existing) updatePinTag(existing, changedWeight);
  else renderPinTags(tags, extra, rating);
  if ($("pin-text").textContent !== text) {
    $("pin-text").textContent = text;
    if (!$("pin-tags").hidden) $("pin-text").scrollTop = 0;
    else cue($("pin-text"));
    const btn = $("pin-copy");
    if (btn.classList.contains("is-confirmed")) {
      clearTimeout(btn._confirmTimer);
      btn.classList.remove("is-confirmed");
      btn.textContent = btn.dataset.label;
    }
  }
}

$("pin-copy").addEventListener("click", async (event) => {
  const btn = event.currentTarget;
  const text = $("pin-text").textContent;
  const copied = await copyText(text);
  if (text !== $("pin-text").textContent) return;
  if (copied) confirmButton(btn);
  else {
    refuse(btn);
    plainPins = true;
    syncPinMode();
    window.getSelection()?.selectAllChildren($("pin-text"));
    toast("請手動複製已選取的文字");
  }
});

// AI補牌層（aiFilled）：記住哪些牌是由「AI補牌」補進來的，方便一眼辨識、單張點「AI」保留成自選、或一鍵退回原本自選的骨架牌。
const AI_FILL_STORE = "mochi.aiFilled.pool.v1";
const POOL_MODE_STORE = "mochi.poolMode.v1";
const POOL_FREE_STORE = "mochi.poolFree.v1";
const POOL_FREE_TERMS_STORE = "mochi.poolFreeTerms.v1";
let poolMode = (() => {
  try {
    return localStorage.getItem(POOL_MODE_STORE) === "type" ? "type" : "cards";
  } catch {
    return "cards";
  }
})();
let poolFreeEnabled = (() => {
  try {
    const v = localStorage.getItem(POOL_FREE_STORE);
    return v === null ? true : v === "true";
  } catch {
    return true;
  }
})();
// 自由詞跟池子同一套：換房間回來還在，重新整理就是空的（以前池子空了、自由詞還留著，照樣寫進每張圖）。
let freeTerms = cleanFreeTerms(S.loadTab(POOL_FREE_TERMS_STORE));
// 重新整理清掉的，存檔也一起清：不然接著換房間再回來，舊的詞又冒出來。
if (S.reloaded()) saveFreeTerms();
let lastCarriedBy = {};
let lastClashing = new Set();
let poolType = null;

function cleanFreeTerms(raw) {
  return Array.isArray(raw) ? raw.filter((x) => typeof x === "string" && x.trim()) : [];
}

function saveFreeTerms() {
  try {
    if (freeTerms.length) sessionStorage.setItem(POOL_FREE_TERMS_STORE, JSON.stringify(freeTerms));
    else sessionStorage.removeItem(POOL_FREE_TERMS_STORE);
  } catch {
    // ignore
  }
}

function setPoolFreeEnabled(next) {
  poolFreeEnabled = !!next;
  try {
    localStorage.setItem(POOL_FREE_STORE, String(poolFreeEnabled));
  } catch {
    // ignore
  }
  renderPinPreview();
  poolType?.render();
}

/** 字盒候選牌的記號拿掉（編號、牌緣的光）。 */
function unmarkCand(n) {
  n.classList.remove("ai-cand");
  delete n.dataset.aiCand;
  n.querySelector(":scope > .ai-cand-glow")?.remove();
}

/**
 * 換掉的那一塊留在原位淡出（不佔位置），跟新的交叉淡化：以前一格就不見，合成池空一拍才換上新的。
 * 用原本的節點，不複製：它的 hidden 照樣是 true，只是 .is-mode-leaving 讓它多留在畫面上一下。
 */
function leaveInPlace(node, next) {
  next?._modeLeave?.();
  node?._modeLeave?.();
  if (!node || node.hidden || !node.offsetWidth) return null;
  const box = { left: node.offsetLeft, top: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight };
  return () => {
    for (const k in box) node.style[k] = box[k] + "px";
    node.classList.add("is-mode-leaving");
    node.inert = true;
    const a = node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.micro, easing: css(CURVE.exit), fill: "forwards" });
    const end = () => {
      if (node._modeLeave !== end) return;
      node._modeLeave = null;
      node.classList.remove("is-mode-leaving");
      for (const k in box) node.style[k] = "";
      node.inert = false;
      node._modeTrim?.cancel();
      a.cancel();
    };
    node._modeLeave = end;
    settle(a, DUR.micro + 120).then(end);
  };
}

/**
 * 兩塊不一樣高，下面那一列正滑過差的那一段：高的那塊照同樣的速度裁到那一列為止，
 * 不然起手組的底部會跟設定列疊在一起。
 */
function trimToRow(from, to) {
  if (!from?.classList.contains("is-mode-leaving") || !to) return;
  const d = from.offsetTop + from.offsetHeight - (to.offsetTop + to.offsetHeight);
  if (Math.abs(d) < 1) return;
  const cut = [{ clipPath: "inset(0px)" }, { clipPath: `inset(0px 0px ${Math.abs(d)}px 0px)` }];
  const opts = { duration: DUR.medium, easing: css(CURVE.out) };
  if (d > 0) from._modeTrim = from.animate(cut, opts);
  else to.animate(cut.reverse(), opts);
}

function setPoolMode(nextMode, { animate = true, focus = false } = {}) {
  const target = nextMode === "type" ? "type" : "cards";
  const changed = poolMode !== target;
  const well = $("pool-well");
  const typeEl = $("pool-type");
  const fromEl = poolMode === "type" ? typeEl : well;
  const toEl = target === "type" ? typeEl : well;
  const below = changed && animate && !reducedMotion() && typeEl ? slideBelow(typeEl) : null;
  const swap = changed && animate && !reducedMotion() ? leaveInPlace(fromEl, toEl) : null;

  poolMode = target;
  try {
    localStorage.setItem(POOL_MODE_STORE, poolMode);
  } catch {
    // ignore
  }
  const seg = $("pool-mode-seg");
  if (seg) {
    seg.querySelectorAll(".pt-mode-btn").forEach((b) => {
      b.setAttribute("aria-pressed", b.dataset.mode === poolMode ? "true" : "false");
    });
  }
  // 先讓舊的留在原位，再標 hidden：中間不會真的消失過，裡面的進場動畫不會重來。
  swap?.();
  // 空池說明是跟著整塊淡進來的，不必再演一次自己的進場（它還會先等 0.3 秒，框裡空一拍）。
  const intro = target === "cards" && well?.querySelector(":scope > .pool-empty");
  if (intro) intro.style.animation = "none";
  if (well) well.hidden = poolMode === "type";
  if (typeEl) typeEl.hidden = poolMode !== "type";
  poolType?.setActive(poolMode === "type");
  if (data && lib) renderPinPreview();
  below?.done();
  if (swap) trimToRow(fromEl, toEl);

  if (changed && animate && !reducedMotion() && toEl) {
    const dx = target === "type" ? 10 : -10;
    toEl.animate(
      [
        { opacity: 0, transform: `translateX(${dx}px)` },
        { opacity: 1, transform: "none" },
      ],
      { duration: DUR.short, easing: css(CURVE.out) }
    );
  }
  if (focus && poolMode === "type") {
    requestAnimationFrame(() => poolType?.focus());
  }
}
const aiFilled = new Set(
  (() => {
    try {
      const a = JSON.parse(sessionStorage.getItem(AI_FILL_STORE) || "[]");
      return Array.isArray(a) ? a.filter((x) => typeof x === "string") : [];
    } catch {
      return [];
    }
  })()
);

function saveAiFilled() {
  try {
    if (aiFilled.size) sessionStorage.setItem(AI_FILL_STORE, JSON.stringify([...aiFilled]));
    else sessionStorage.removeItem(AI_FILL_STORE);
  } catch {}
}

function syncAiFillClearBtn(totalCount) {
  let dirty = false;
  for (const t of [...aiFilled]) {
    if (!pool.has(t)) {
      aiFilled.delete(t);
      dirty = true;
    }
  }
  if (dirty) saveAiFilled();
  const btn = $("pool-ai-clear");
  if (!btn) return;
  const n = aiFilled.size;
  const keep = Math.max(0, totalCount - n);
  btn.hidden = !n;
  if (n) {
    btn.textContent = english ? `Clear fills (${n})` : `清掉補牌 (${n})`;
    btn.title = english
      ? keep
        ? `Remove ${n} smart-filled cards and return to your ${keep} picks`
        : `Remove ${n} smart-filled cards`
      : keep
        ? `只移除AI補進來的 ${n} 張，保留你原本自選的 ${keep} 張`
        : `移除AI補進來的 ${n} 張`;
  }
}

function promoteAiCard(tag) {
  if (!aiFilled.delete(tag)) return;
  saveAiFilled();
  renderPool();
  const nm = english ? String(tag).replace(/_/g, " ") : zh(tag);
  toast(english ? `Kept "${nm}" as your pick` : `已將「${nm}」保留為自選牌`, {
    action: {
      label: t("復原"),
      run: () => {
        if (pool.has(tag)) {
          aiFilled.add(tag);
          saveAiFilled();
          renderPool();
        }
      },
    },
  });
}

function renderPool(fresh) {
  syncRecipe();
  updatePickerFoot();
  weightPanel.hidePopover?.();
  renderPinPreview();
  syncAvoidBtn(); // 池子空的時候用不到
  const well = $("pool-well");
  // 自製牌：牌本身畫成一格，它帶進來的牌收在裡面（引擎那頭照樣是一張張的牌，關係也照全部的牌算）。
  const owner = customOwners();
  const allTags = [...pool].filter((t) => lib.byTag.has(t) && !isCustomTag(t));
  const tags = [...pool].filter((t) => lib.byTag.has(t) && !owner.has(t));
  // 「N 張會一定進圖」出現、收起時同一行的按鈕被推開：從原位滑過去，不是整排一格跳（2026-11-21 逐格量到 81px）。
  well.dataset.density = tags.length <= 4 ? "airy" : tags.length >= 8 ? "dense" : "normal";
  if (!tags.length) orderedPins = false;
  well.title = tags.length > 1 ? t("拖曳改變已選詞順序") : "";
  const countRow = $("pool-count").parentElement;
  const rowWas = reducedMotion() ? [] : [...countRow.children].map((n) => [n, n.getBoundingClientRect()]);
  // 這一級分級用不到的牌不算「一定進圖」（抽的時候會被拿掉）：另外說有幾張這一級不會用，跟牌上的「分級擋掉」對得上。
  const r = ratingOf(settings);
  const changedRating = well.dataset.rating && well.dataset.rating !== r;
  well.dataset.rating = r;
  const off = allTags.filter((t) => ratingBlocked(lib.byTag.get(t).item, r)).length;
  const on = allTags.length - off;
  settleText($("pool-count"), on && off ? `${on} 張會一定進圖・${off} 張這一級不會用` : on ? `${on} 張會一定進圖` : off ? `${off} 張這一級不會用` : "");
  // 手機的「清空」收起來不佔位（佔位會多出一整排空白）：那一排出現、收掉時標題區慢慢長高。
  const clearOn = !!(tags.length || freeTerms.length);
  const growHead = $("pool-clear").classList.contains("is-off") === clearOn && !("booting" in document.documentElement.dataset) ? heightChange(countRow.parentElement) : null;
  shownInPlace($("pool-clear"), clearOn);
  shownInPlace($("pool-to-fuse"), tags.length);
  syncAiFillClearBtn(allTags.length);
  for (const [n, r] of rowWas) {
    if (n.id === "pool-count" || !r.width) continue; // 本來沒排出來的：沒有「原位」可滑
    const a = n.getBoundingClientRect();
    if (!a.width) continue;
    const dx = r.left - a.left;
    const dy = r.top - a.top;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) n.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], { duration: DUR.medium, easing: css(CURVE.out) });
  }
  growHead?.done();
  if (!tags.length) {
    starterPick = refreshStarters(starterPick, starterAllowed);
    const starters = starterPick;
    lastClash = new Set();
    lastCarriedBy = {};
    lastClashing = new Set();
    renderPoolClash([]);
    poolType?.render();
    const emptyNode = (
      el(
        "div",
        { class: "pool-empty" },
        el("div", { class: "pool-intro" },
          el("strong", {}, pickerMode() ? "按上面的「挑牌」選牌放進來" : "選牌，組成你的提示詞"),
          pickerMode() ? null : el("button", { type: "button", class: "pool-browse btn btn-small", onclick: () => {
            expandLibrary();
            $("lib-q").focus();
            $("lib-q").select();
          } }, "搜尋字盒")
        ),
        el("span", {}, allCountsZero() ? "選好的牌會用在每張圖。想隨機補牌，可到「更多規則」調整張數。" : "選好的牌會用在每張圖，其餘依規則補抽。"),
        matchMedia("(hover: none)").matches ? el("span", {}, "長按一張牌放開，可以看它的詳情。") : null,
        starters.length ? el("div", { class: "quick-starters" },
          el("span", {}, "起手組", " ", el("button", { class: "quick-starters-more link-btn pressable", type: "button", onclick: reshuffleStarters }, "換一組")),
          starters.map(starter => {
            const tags = starter.tags;
            const names = tags.map(tag => english ? tag.replaceAll("_", " ") : zh(tag)).join(english ? " · " : "、");
            const art = tags.filter(tag => assets.art(tag)).slice(0, 3);
            return el("button", { class: "starter-choice pressable", type: "button", dataset: { starter: starter.name }, title: names, onclick: () => {
              let next = new Set(pool);
              for (const tag of tags) next = applyPin(lex, next, bans, tag, pinOpts()).pinned;
              pool = next;
              commitPins();
              announce(`起手：${starter.name}`);
            } },
              art.length ? el("span", { class: "starter-art", "aria-hidden": "true" }, art.map(handArt)) : null,
              el("span", { class: "starter-copy" }, el("strong", {}, starter.name), el("small", {}, names))
            );
          })
        ) : null
      )
    );
    // 已經是空池說明、而且字一樣（重畫但沒換起手組）：留著原本那個，不重播進場。
    // 換了（「換一組」有自己的起手組動畫、換分級後起手組不同）：新的說明不必等 —— CSS 的 animation-delay
    // 是給拿掉最後一張、牌還在飛回字盒時用的；空池換空池時等那一下，框裡會空一拍（2026-11-21）。
    const oldEmpty = well.querySelector(":scope > .pool-empty:not(.is-leaving)");
    if (oldEmpty && well.children.length === 1 && oldEmpty.textContent === emptyNode.textContent) return;
    if (oldEmpty) emptyNode.style.animationDelay = "0ms";
    well.replaceChildren(emptyNode);
    return;
  }
  starterPick = null;
  // 牌跟牌的關係（跟疊印台同一套 relationsOf）：誰帶誰進來、哪兩張放不到一起、活動配場地。
  // 以前池子是一排互不相干的牌：白背景帶進來的素色背景看不出是跟著來的；白背景配星空這種
  // 成立不了的組合也不吭聲，引擎悄悄摘掉一張，人只會覺得「我明明放了」。
  const inPool = new Set(allTags);
  // 「附帶」關掉時每張都是自己放的（或 AI 補的），不標誰帶誰；以前只看詞庫的上下位，關了照樣寫「附帶」。
  const carriedBy = {};
  for (const t of settings.pinCompanions === false ? [] : allTags) {
    const it = lex.byTag.get(t);
    for (const d of [...(it?.implies || []), ...(it?.bind || [])]) {
      if (d !== t && inPool.has(d) && !carriedBy[d]) carriedBy[d] = t;
    }
  }
  const rels = relationsOf({ pins: allTags, carried: carriedBy }, { lex, contradictions, actPlace: ACT_PLACE });
  const related = new Map();
  const clashing = new Set();
  const clashPairs = [];
  for (const r of rels) {
    for (const [x, y] of [[r.a, r.b], [r.b, r.a]]) {
      if (!related.has(x)) related.set(x, new Set());
      related.get(x).add(y);
    }
    if (r.kind === "clash") {
      clashing.add(r.a);
      clashing.add(r.b);
      clashPairs.push([r.a, r.b]);
    }
  }
  const newlyClashing = [...clashing].filter((t) => !lastClash.has(t));
  lastClash = clashing;
  lastCarriedBy = carriedBy;
  lastClashing = clashing;
  const ghostEmpty = fadeOutPoolEmpty(well);
  const tr = t;
  well.replaceChildren(
    ...tags.map((t) => {
      if (isCustomTag(t)) return customSlot(t, owner, clashing, fresh);
      const card = lib.byTag.get(t);
      const blocked = ratingBlocked(card.item, ratingOf(settings));
      const node = eagerArt(cardNode(card, assets, { flag: blocked ? { kind: "ban", text: "分級擋掉" } : null, src: carriedBy[t] ? "附帶" : null }));
      if (t === fresh) node.classList.add("dropped");
      if (carriedBy[t]) node.title = `跟著「${zh(carriedBy[t])}」進來的`;
      if (clashing.has(t)) {
        node.classList.add("is-clash");
        // 剛變成相剋的那一刻抖一下；之後重畫池子（加別的牌）不再抖。
        if (newlyClashing.includes(t) && !reducedMotion()) {
          node.classList.add("is-clashing");
          setTimeout(() => node.classList.remove("is-clashing"), 460);
        }
      }
      // 指到一張牌：跟它有關係的牌（帶它進來的、它帶進來的、跟它相剋的、活動配的場地）一起亮。
      const mates = related.get(t);
      if (mates) {
        node.addEventListener("pointerenter", () => mates.forEach((m) => poolNode(m)?.classList.add("is-related")));
        node.addEventListener("pointerleave", () => mates.forEach((m) => poolNode(m)?.classList.remove("is-related")));
      }
      node.addEventListener("click", () => showCard(t, "pool"));
      // 右鍵：帶入這張的相關牌（小面板）。手機長按開詳情，詳情裡也有一顆。
      node.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        openPoolRelated(t, node);
      });
      drag.attach(node, { tag: t, from: "pool" });
      // 份量：右下角的數字；電腦上滑鼠停著滾滾輪、或 +／− 調（weights.js）。
      paintWeight(node, weights.get(t));
      wireWeightInput(node, { get: () => weights.get(t) || 1, set: (w) => setWeight(t, w) });
      // 滾輪只在右下角的份量上才調（2026-11-20：停下來看牌再往下捲，份量被默默調淡）。
      node.title = node.title ? `${node.title}（+／− 或在右下角的份量上滾滾輪：調份量）` : "點開看詳情；+／− 或在右下角的份量上滾滾輪：調份量";
      const isAi = aiFilled.has(t);
      return el(
        "div",
        { class: `pool-slot${isAi ? " is-ai-fill" : ""}`, style: poolInbound.has(t) ? "visibility: hidden" : undefined },
        node,
        isAi
          ? el(
              "button",
              {
                class: "pool-ai-tag pressable",
                type: "button",
                title: tr("AI補入的牌：點一下保留為自選，清掉補牌或換批時不會移除它"),
                "aria-label": tr("保留為自選"),
                onclick: (e) => {
                  e.stopPropagation();
                  promoteAiCard(t);
                },
              },
              "AI"
            )
          : null,
        // 英文版直接寫 tag：中文名有一百五十組是好幾張共用，翻回去只認得第一張（china dress 寫成 qipao）。
        el("button", { class: "pool-x pressable", type: "button", "aria-label": `把「${english ? card.tag : card.zh}」拿出合成池`, onclick: () => unpin(t) }, "×")
      );
    })
  );
  ghostEmpty?.();
  if (changedRating) {
    const blocked = allTags.filter(t => ratingBlocked(lib.byTag.get(t).item, r));
    blocked.slice(0, 12).forEach((tag, i) => cue(poolNode(tag)?.querySelector(".card-flag") || poolNode(tag), 1, i * 12));
  }
  renderPoolClash(clashPairs);
  poolType?.render();
}

/** 池子底下一行：哪兩張放不到一起（跟疊印台卡池上面那句同一個講法）。 */
function renderPoolClash(pairs) {
  let box = $("pool-clash");
  if (!box) {
    box = el("p", { class: "pool-clash", id: "pool-clash", role: "status" });
    $("pool-well").after(box);
  }
  const before = box.textContent;
  const wasHidden = box.hidden;
  const shift = before && !pairs.length ? ghostOut(box.parentNode, "#pool-clash") : null;
  const move = (wasHidden !== !pairs.length) ? rowChange(box, box.nextElementSibling) : null;
  box.hidden = !pairs.length;
  if (!pairs.length) {
    if (before) box.replaceChildren();
    delete box.dataset.pair;
    move?.done();
    shift?.done();
    return;
  }
  const [a, b] = pairs[0];
  const more = pairs.length > 1 ? `（還有 ${pairs.length - 1} 組）` : "";
  const key = JSON.stringify([a, b, pairs.length]);
  if (before && box.dataset.pair === key) return;
  box.dataset.pair = key;
  if (before) cue(box);
  box.replaceChildren(el("b", {}, "相剋"), `「${zh(a)}」跟「${zh(b)}」同時成立不了，引擎會摘掉其中一個${more}`);
  move?.done();
}

/* ================= 規則 ================= */

const drawSections = [["feature", "長相"], ["clothing", "服裝"], ["pose", "姿勢"], ["env", "場景"]];

function updateDrawSummary() {
  const summary = $("draw-summary");
  if (!summary) return;
  for (const [key] of drawSections) {
    const count = settings.counts[key];
    const item = summary.querySelector(`[data-section="${key}"]`);
    settleText(item.querySelector("b"), String(count));
    item.classList.toggle("active", count > 0);
  }
  summary.dataset.none = summary.querySelector(".active") ? "false" : "true";
  settleText(summary.querySelector(".draw-total"), String(drawSections.reduce((sum, [key]) => sum + settings.counts[key], 0)));
  fitDrawSummary();
}

/** 「更多規則」旁邊列得下就寫「長相 2 服裝 3」；會害這排多換一行的話，只寫總張數（下面的成品不會被往下推）。 */
function fitDrawSummary() {
  const summary = $("draw-summary");
  const row = $("more-rules-btn")?.parentElement;
  if (!summary || !row) return;
  summary.dataset.brief = "true";
  const low = row.offsetHeight;
  summary.dataset.brief = "false";
  if (row.offsetHeight > low) summary.dataset.brief = "true";
}
let rulesWide = 0;
const rulesFit = new ResizeObserver(([e]) => {
  const w = Math.round(e.contentRect.width);
  if (w === rulesWide) return;
  rulesWide = w;
  fitDrawSummary();
});

function renderRules() {
  const box = $("rules");
  // 第一次畫：改過骨架格或服裝種類的話直接展開，不然設定藏在收起來的摺疊裡，
  // 看起來像不見了（專案主在手機上就找不到）。之後照使用者自己開關的狀態。
  const prev = $("more-rules-btn");
  const customised =
    (settings.offGroups || []).length > 0 ||
    Object.keys(SKELETON).some((k) => Number(settings.counts?.[k]) > 0 && Number(settings.counts[k]) < skeletonCap(k));
  const moreOpen = prev ? prev.getAttribute("aria-expanded") === "true" : customised && !allCountsZero();
  let more = null;
  const eraSel = el(
    "select",
    { class: "select era-pick", "aria-label": "時代" },
    // 隨機：每張挑一個時代，整張照那個時代（以前叫「混合」）。混合：不同時代的東西可以一起出現（漢服配摩天樓）。
    el("option", { value: "random" }, "隨機（每張一個時代）"),
    el("option", { value: "mix" }, "混合（不同時代一起出現）"),
    ERAS.map((e) => el("option", { value: e }, ERA_LABELS[e]))
  );
  eraSel.value = settings.eraMix ? "mix" : settings.eras.length === 1 ? settings.eras[0] : "random";
  // 這格窄的時候「隨機（每張一個時代）」會截掉後半：滑鼠停上去看得到整句
  const eraTip = () => (eraSel.title = eraSel.selectedOptions[0]?.textContent || "");
  eraTip();
  eraSel.onchange = () => {
    const v = eraSel.value;
    eraTip();
    setSettings(v === "mix" ? { eras: [...ERAS], eraMix: true } : v === "random" ? { eras: [...ERAS], eraMix: false } : { eras: [v], eraMix: false });
    seat(eraSel);
    renderLibrary();
  };
  const who = settings.girl && settings.boy ? "any" : settings.boy ? "boy" : "girl";
  const whoRow = el(
    "div",
    { class: "segmented", role: "radiogroup", "aria-label": "畫面裡有誰" },
    [
      ["girl", "女"],
      ["boy", "男"],
      ["any", "不限"],
    ].map(([k, label]) =>
      el(
        "button",
        {
          type: "button",
          role: "radio",
          "aria-checked": who === k ? "true" : "false",
          onclick: (e) => {
            const focused = document.activeElement === e.currentTarget;
            setSettings({ girl: k !== "boy", boy: k !== "girl" });
            renderRules();
            const selected = $("rules").querySelector(`[aria-label="${t("畫面裡有誰")}"] [aria-checked="true"]`);
            if (focused) selected?.focus({ preventScroll: true });
            seat(selected);
            renderLibrary();
          },
        },
        label
      )
    )
  );
  const counts = el(
    "div",
    { class: "rule-field", role: "group", "aria-label": "每段抽幾個" },
    drawSections.map(([k, label]) =>
      el(
        "span",
        { class: "count-cell" },
        (countSteppers[k] = stepper(label, settings.counts[k], 0, 10, (v) => {
          setSettings(stepPickerSkeleton(settings, k, v));
          picker.update(k);
          // 從 0 調上來、調回 0：群組膠囊跟著亮、變淡。
          groupPicks().paint(k);
        })),
        // 卡片群組：這一段要從哪幾組抽（group-picks.js）。
        groupPicks().pill(k)
      )
    )
  );
  // 數字比骨架少時，那一段在這裡展開選格（skeleton-picker.js）。
  const picker = skeletonPicker({ settings: () => settings, save: (patch) => setSettings(patch), groupKeys: groupSkeletonKeys });
  skelPicker = picker;
  // 滑鼠移到選項上（和收起來的選單上）跳出那個尺寸的比例、適合畫什麼（sizes.js 的 sizeTip）。
  const sizeSel = el("select", { class: "select", "aria-label": "尺寸" }, SIZES.map((s) => el("option", { value: s.id, title: sizeTip(s) }, s.zh)));
  const sizeNow = SIZES.find((s) => s.w === settings.width && s.h === settings.height) || SIZES[0];
  sizeSel.value = sizeNow.id;
  sizeSel.title = sizeTip(sizeNow);
  // 選單旁一個小框照長寬比畫：換尺寸時框從舊的比例變形成新的，一眼看出直、橫、多長。
  const sizeRatio = ratioBox(settings.width, settings.height);
  sizeSel.onchange = () => {
    const s = SIZES.find((x) => x.id === sizeSel.value);
    setSettings({ width: s.w, height: s.h });
    sizeRatio.paint(s.w, s.h);
    sizeSel.title = sizeTip(s);
    seat(sizeSel);
  };
  const sceneSel = el("select", { class: "select", "aria-label": "場景合理度" }, SCENE_MODES.map((m) => el("option", { value: m }, SCENE_MODE_LABELS[m])));
  sceneSel.value = settings.sceneMode;
  sceneSel.onchange = () => { setSettings({ sceneMode: sceneSel.value }); seat(sceneSel); };
  const job = switchBox("抽職業", settings.drawJob, (v) => setSettings({ drawJob: v }));
  // 抽角色遵從人物設定的性別；手動釘選的角色照留。一張最多隨機抽三個。
  // 「只抽偏好角色」「只抽同系列」是「抽角色」底下的條件：抽角色關著時畫淡（還是點得到，點了連抽角色一起打開），
  // 不然看起來像各自獨立的開關，調完了才發現沒作用。「加入系列名」釘的角色也會接，不受抽角色影響。
  const charaSub = el("span", { class: "chara-sub" });
  const paintCharaSub = () => (charaSub.dataset.off = settings.drawCharacter ? "false" : "true");
  const chara = switchBox("抽角色", settings.drawCharacter, (v) => (setSettings({ drawCharacter: v }), paintCharaSub()), "只替「人物」選中的性別抽角色，一張最多三個；手動釘的角色照留");
  syncDrawCharacter = () => {
    chara.querySelector("input").checked = !!settings.drawCharacter;
    paintCharaSub();
  };
  const charaOn = () => {
    if (chara.querySelector("input").checked) return;
    chara.querySelector("input").checked = true;
    toast("「抽角色」也一起打開了");
  };
  const sameSeries = switchBox("只抽同系列", settings.characterSameSeries, (v) => {
    setSettings(v && !settings.drawCharacter ? { characterSameSeries: true, drawCharacter: true } : { characterSameSeries: v });
    if (v) charaOn();
    paintCharaSub();
  }, "抽的角色都跟釘的角色同一部作品；沒釘就先挑一部人數、性別湊得齊的（要開「抽角色」）");
  const series = switchBox("加入系列名", settings.characterSeries, (v) => setSettings({ characterSeries: v }), "角色後面接作品名（例：yor briar, spy x family）；釘的角色也一樣");
  // 角色群組（2026-12-03）：取代「只抽偏好角色」開關。偏好角色是清單第一組，其他是卡冊建的角色群組；
  // 勾了而「抽角色」還關著，一起打開（group-picks.js）。舊設定開著「只抽偏好角色」的，等於勾了偏好角色。
  const charaGroups = el(
    "span",
    { class: "chara-groups", title: "抽角色時只從勾的群組抽：偏好角色、你在卡冊建的角色群組" },
    el("span", { class: "chara-groups-label" }, "從群組抽"),
    groupPicks().pill("character")
  );
  charaSub.append(charaGroups, sameSeries);
  paintCharaSub();
  const favBtn = favCharsButton((btn) => manageFavChars(btn));
  const eraOnly = switchBox("字盒只看這個時代", ui.eraOnly, (v) => {
    ui.eraOnly = v;
    saveUi();
    renderLibrary();
  });

  // 補相關牌（2026-11-28 專案主）：合成池的牌在 Danbooru 上常一起出現的，抽的時候照順序補進這張圖。
  // 關著：選單變淡、抽牌一點都不變。成品上補進來的牌標「補相關」。
  const rfNow = settings.relatedFill || { on: false, dots: 2, max: 3 };
  const rfDots = el("select", { class: "select", "aria-label": "補幾個點以上的相關牌", disabled: !rfNow.on }, [1, 2, 3].map((n) => el("option", { value: String(n) }, ["", "●○○ 以上", "●●○ 以上", "●●●"][n])));
  rfDots.value = String(rfNow.dots);
  rfDots.onchange = () => setSettings({ relatedFill: { ...settings.relatedFill, dots: Number(rfDots.value) } });
  const rfMax = el("select", { class: "select", "aria-label": "最多補幾張相關牌", disabled: !rfNow.on }, Array.from({ length: FILL_MAX }, (_, i) => el("option", { value: String(i + 1) }, `最多 ${i + 1} 張`)));
  rfMax.value = String(rfNow.max);
  rfMax.onchange = () => setSettings({ relatedFill: { ...settings.relatedFill, max: Number(rfMax.value) } });
  const rfOn = switchBox("補相關牌", rfNow.on, (v) => {
    setSettings({ relatedFill: { ...settings.relatedFill, on: v } });
    rfDots.disabled = rfMax.disabled = !v;
  }, "開：從合成池的牌找 Danbooru 上常一起出現的牌，照相關度由高到低補進這張圖（過不了規則的跳過）；成品上標「補相關」");

  // 放牌的兩個開關（預設都開，跟以前一樣）。
  const companions = switchBox("附帶", settings.pinCompanions !== false, (v) => {
    setSettings({ pinCompanions: v });
    renderPool(); // 池子裡「附帶」的章跟著開關
  }, "開：釘一張牌，它附帶的牌一起放進合成池、抽的時候也帶上（夏日洋裝帶洋裝）。關：只放你點的那一張，附帶的牌不帶進池子、抽的時候也不帶");
  const mutex = switchBox("互斥", settings.pinMutex !== false, (v) => setSettings({ pinMutex: v }), "開：放一張牌時，池子裡跟它互斥的牌拿下來（放黑髮，紅髮下來）。關：互斥的牌都留著，兩張都寫進提示詞");
  // 姿勢參考：人物照一張圖的姿勢擺（pose.js）。
  const poseBtn = poseButton({ recent: poseRecent, wf: currentWorkflowId, rating: () => settings.rating, size: () => ({ w: settings.width, h: settings.height }) });
  // 手機：時代、人物、尺寸、姿勢、放牌設好就很少動（日誌 557 張，尺寸只換過 2 次），卻佔掉五六列，
  // 合成池和成品之間要捲過一大段。平常收成一行「現代・女・直 832×1216…」，點了才展開。
  // 收起來也寫出每一項現在的值（以前把尺寸收進「更多規則」，專案主在手機上找不到）。電腦上照舊整排攤開。
  const quiet = el(
    "div",
    { class: "rule-quiet", id: "rule-quiet" },
    rulePair("時代", eraSel),
    rulePair("人物", whoRow),
    rulePair("尺寸", el("span", { class: "size-pick" }, sizeSel, sizeRatio.box)),
    rulePair("姿勢", poseBtn),
    rulePair("放牌", el("span", { class: "rule-pair" }, companions, mutex))
  );
  const sum = el("button", { class: "rule-sum pressable", type: "button", "aria-controls": "rule-quiet" });
  const paintSum = () => {
    const era = settings.eraMix ? "混合" : settings.eras.length === 1 ? ERA_LABELS[settings.eras[0]] : "隨機";
    const whoNow = settings.girl && settings.boy ? "不限" : settings.boy ? "男" : "女";
    const size = (SIZES.find((x) => x.w === settings.width && x.h === settings.height) || SIZES[0]).zh;
    const pins = [settings.pinCompanions !== false ? "附帶" : "", settings.pinMutex !== false ? "互斥" : ""].filter(Boolean);
    // 名稱和值、項目之間都留空白：版面是 flex 看不出來，讀屏念這顆按鈕才不會是「EraModernCastAny…」。
    const item = (label, value, own) => el("span", { class: "rule-sum-item" }, el("span", {}, label), " ", el("b", own ? { dataset: { noI18n: "" } } : {}, ...[value].flat()));
    const items = [
      item("時代", era),
      item("人物", whoNow),
      item("尺寸", size),
      // 姿勢鈕自己的字已經翻好了（「照這張・中」），原樣搬過來。
      item("姿勢", poseBtn.querySelector("span")?.textContent || t("不用"), true),
      // 一個字一個字節點：英文版才翻得到（整串「附帶＋互斥」對不到 en.js）。英文版用半形加號。
      item("放牌", pins.length ? pins.flatMap((x, i) => (i ? [english ? " + " : "＋", x] : [x])) : "關"),
    ];
    sum.replaceChildren(
      el("span", { class: "rule-sum-items" }, items.flatMap((x, i) => (i ? [" ", x] : [x]))),
      " ",
      el("span", { class: "rule-sum-act" }, ui.rulesOpen ? "收起" : "改設定")
    );
    sum.setAttribute("aria-expanded", ui.rulesOpen ? "true" : "false");
    quiet.classList.toggle("is-open", !!ui.rulesOpen);
  };
  sum.onclick = () => {
    // 手機上「改設定」展開、「收起」收回：高度慢慢變，要收走的那一排淡出（殘影），出來的一項一項淡進來。
    // 以前摘要和選項一格互換（2026-11-21）。
    const grow = heightChange($("rules"));
    const ghost = ui.rulesOpen ? ghostOut(quiet, ":scope > .rule-pair") : ghostOut(sum, ".rule-sum-items");
    ui.rulesOpen = !ui.rulesOpen;
    saveUi();
    paintSum();
    ghost.done();
    grow.done();
    if (!reducedMotion()) {
      const born = ui.rulesOpen ? [...quiet.querySelectorAll(":scope > .rule-pair")] : [...sum.querySelectorAll(".rule-sum-item")];
      born.filter((n) => n.getClientRects().length).forEach((n, i) => n.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: DUR.medium, delay: DUR.micro + i * 30, easing: css(CURVE.out), fill: "backwards" }));
    }
  };
  // 展開時改了哪一項，收起來那一行要對得上：選單、開關改了就重寫；姿勢鈕換字（挑了參考圖）也是。
  quiet.addEventListener("change", paintSum);
  new MutationObserver(paintSum).observe(poseBtn, { childList: true, subtree: true, characterData: true });
  paintSum();
  // 整排重畫前記下每顆籤／開關按著沒有：重畫後狀態換了的那顆播一下按下去、落定（新節點沒有 CSS 過渡可以跑，
  // 以前一格就變成按著的樣子）。2026-11-21。
  const pressKey = (n) => n.getAttribute("aria-label") || n.textContent;
  const wasPressed = new Map([...box.querySelectorAll(".chip-toggle[aria-pressed]")].map((n) => [pressKey(n), n.getAttribute("aria-pressed")]));
  // 「更多規則」排在同一排的最右邊，按了在底下展開（2026-12-16：以前自己佔一整條，成品被往下推）。
  // 沒調過每段張數就只寫字，調過的才列出來（「服裝 2」）；手機照舊自己一條、四段都寫（styles.css）。
  const moreBtn = el(
    "button",
    { class: "more-rules-btn pressable", id: "more-rules-btn", type: "button", "aria-expanded": moreOpen ? "true" : "false", "aria-controls": "more-rules", title: "更多規則：每段張數、姿勢選格與尺度、場景等" },
    el("strong", {}, "更多規則"),
    " ",
    el("span", { id: "draw-summary" }, drawSections.map(([key, label]) =>
      el("span", { dataset: { section: key } }, label, " ", el("b"))
    ), el("b", { class: "draw-total", "aria-hidden": "true", title: "每段張數加起來" })),
    el("i", { class: "more-rules-mark", "aria-hidden": "true" })
  );
  moreBtn.onclick = () => {
    const open = moreBtn.getAttribute("aria-expanded") !== "true";
    moreBtn.setAttribute("aria-expanded", open ? "true" : "false");
    more.dataset.open = open ? "true" : "false";
  };
  box.replaceChildren(
    // 標籤跟它的控制項包成一組：窄畫面換行時整組一起走，不會出現「時代」掛在上一行尾、選單在下一行。
    el("div", { class: "rule-row rule-main" }, sum, quiet, moreBtn),
    (more = el(
      "div",
      { class: "more-rules", id: "more-rules", role: "group", "aria-labelledby": "more-rules-btn", dataset: { open: moreOpen ? "true" : "false" } },
      el("div", { class: "more-rules-clip" }, el(
        "div",
        { class: "more-rules-in" },
        el("div", { class: "rule-row" }, el("span", { class: "rule-label" }, "每段抽幾個"), counts),
        picker.node,
        el("div", { class: "rule-row" }, rulePair("場景", sceneSel), job, eraOnly),
        el("div", { class: "rule-row" }, rulePair("角色", el("span", { class: "rule-pair" }, chara, charaSub, series, favBtn))),
        el("div", { class: "rule-row rule-related" }, rulePair("相關牌", el("span", { class: "rule-pair" }, rfOn, rfDots, rfMax)))
      ))
    ))
  );
  updateDrawSummary();
  rulesFit.observe(box);
  if (wasPressed.size && !reducedMotion()) {
    for (const n of box.querySelectorAll(".chip-toggle[aria-pressed]")) {
      const was = wasPressed.get(pressKey(n));
      const now = n.getAttribute("aria-pressed");
      if (!was || was === now) continue;
      n.animate(
        now === "true"
          ? [{ transform: "scale(0.9)", opacity: 0.55 }, { transform: "scale(1.04)", opacity: 1, offset: 0.6 }, { transform: "none", opacity: 1 }]
          : [{ opacity: 0.55, transform: "scale(0.96)" }, { opacity: 1, transform: "none" }],
        { duration: DUR.medium, easing: css(CURVE.settle) }
      );
    }
  }
}

/** 姿勢參考的「最近印的」：成品牆上印好的。 */
function poseRecent() {
  return shots.filter((s) => s.status === "done" && s.image && !s._gone).map((s) => ({ src: viewSrc(s.image), full: s.image }));
}

function rulePair(label, control) {
  return el("span", { class: "rule-pair" }, el("span", { class: "rule-label" }, label), control);
}

// 選格那一排：勾了的群組管到哪幾格（用群組的顏色描出來）。
let skelPicker = null;
function groupSkeletonKeys(section) {
  const out = new Set();
  // 整組一起時每張只用一組，這裡把勾的每一組都算進來：哪一組被挑到都可能管到這幾格。
  const ids = settings.groups?.[section]?.ids || [];
  const tags = (cachedGroups() || []).filter((g) => ids.includes(g.id) && g.section === section).flatMap((g) => g.tags);
  for (const t of tags) {
    const item = lib.byTag.get(t)?.item;
    if (item) for (const k of supplementKindKeys(item)) out.add(k);
  }
  return out;
}

let groupPicksApi = null;
// 規則區畫好時接上：角色群組勾選時把「抽角色」開關一起打開（renderRules 裡設定）
let syncDrawCharacter = null;
function groupPicks() {
  return (groupPicksApi ||= mountGroupPicks({
    settings: () => settings,
    setSettings: (patch) => {
      setSettings(patch);
      skelPicker?.repaint();
      // 勾角色群組時一起打開「抽角色」：規則上的開關和底下變淡的條件跟著換（不重畫整個規則區，面板還開著）
      if (patch.drawCharacter) syncDrawCharacter?.();
    },
    setCount: (section, n) => countSteppers[section]?.set(n),
    cardOf: (t) => lib.byTag.get(t),
    poolTags: () => [...pool].filter((t) => !isCustomTag(t)),
    // 這張牌在目前的設定下一定抽不到（抽牌途中才決定的，例如場景、互斥，不算）。
    blocked: (t) => groupCardBlocked(t, settings),
    heatSubs: () => heatSubOptionsOf(data),
    slotOptions: () => slotOptionsOf(data),
    // 格子的名字已經寫在列上，小分類只留後半：「飾品・帽子頭飾」→「帽子頭飾」。
    subLabel: (sub) => t(data?.groupZh?.[sub] || sub).split(/\s*[・·:]\s*/).pop(),
  }));
}

/** 群組裡這張牌在這份設定下一定抽不到的原因（抽牌途中才決定的，例如場景、互斥，不算）；抽得到回 null。 */
function groupCardBlocked(t, s) {
  const it = lib.byTag.get(t)?.item;
  if (!it) return "詞庫裡沒有";
  if (ratingBlocked(it, ratingOf(s))) return "分級";
  if (it.gate === "female" && s.girl === false) return "性別";
  // 男性角色：「人物」沒勾男就不會替誰抽男角色（角色群組的面板要說得出來）
  if (it.group === "character" && it.gate === "male" && s.boy === false) return "性別";
  if (it.gate === "male" && !s.boy) return "性別";
  // 只開一個時代（不混合）：專屬別的時代的牌抽不到（例如只開現代時的和服）。
  const eras = Array.isArray(it.era) ? it.era : [];
  if (!s.eraMix && s.eras?.length && eras.length && !eras.includes("any") && !s.eras.some((e) => eras.includes(e))) return "時代";
  return null;
}

function stepper(label, value, min, max, onChange) {
  let v = value;
  const out = el("output", {}, v);
  const minus = el("button", { class: "pressable", type: "button", "aria-label": `${label}少一個` }, "−");
  const plus = el("button", { class: "pressable", type: "button", "aria-label": `${label}多一個` }, "＋");
  const sync = () => {
    out.textContent = v;
    minus.disabled = v <= min;
    plus.disabled = v >= max;
  };
  minus.onclick = () => {
    v = Math.max(min, v - 1);
    sync();
    onChange(v);
  };
  plus.onclick = () => {
    v = Math.min(max, v + 1);
    sync();
    onChange(v);
  };
  sync();
  const box = el("span", { class: "stepper" }, el("span", { class: "stepper-label" }, label), minus, out, plus);
  // 別的地方替你調（勾群組時把 0 調成 1）：數字跟著換，跟自己按的一樣走 onChange。
  box.set = (n) => {
    v = Math.max(min, Math.min(max, n));
    sync();
    onChange(v);
    seat(box);
  };
  return box;
}
// 規則上「每段抽幾個」的四顆（renderRules 每次重畫都換新的）。
const countSteppers = {};

/** 偏好角色的名單彈窗（fav-chars.js）。關掉時規則重畫：名單空了「只抽偏好角色」要跟著關。 */
function manageFavChars(from, tab) {
  // 字盒正在只看偏好：關掉時重排一次，剛挑的角色才出現（拿掉的也才收起來）。
  openFavChars({ cards: lib.cards, assets, tab, onClose: () => (renderRules(), ui.suit === "chara" && ui.favOnly && renderLibrary()) });
}

// 名單一變（這一頁、或另一個分頁）：字盒的愛心跟著換；名單清空了「只抽偏好角色」也沒意義，關掉。
favChars.onChange((list) => {
  paintFavChars($("lib-grid"));
  // 「愛心 偏好 N」換數字就好：只看偏好時拿掉的那張留在原位（愛心變空），換篩選才真的不見。
  if (lib) paintFavOnlyChip($("group-chips"), favCount());
  if (!list.length && settings?.characterFavOnly) setSettings({ characterFavOnly: false });
});

function switchBox(label, on, onChange, hint) {
  const input = el("input", { type: "checkbox", role: "switch" });
  input.checked = !!on;
  input.onchange = () => onChange(input.checked);
  return el("label", { class: "switch", title: hint }, input, label);
}

/* ================= 抽牌與生圖 ================= */

const tabNote = tabTitle();
// 頂欄的 Discord 鈕和送圖（init 裡掛上）。
let discord = null;
// 這個分頁是不是負責印的那個（tab-sync.js 的 whenPrinter）：另一個墨池分頁也開著時，排著的由它印，這邊只看。
let printerHere = false;

const generator = createGenerator({
  origin: "mochi",
  // 排著的成品記下是這個分頁排的（store.js 的 owner）：這個分頁關掉、重新整理，別的分頁才知道要接過去。
  owner: S.tabId,
  payload: (shot) => ({
    width: shot.width,
    height: shot.height,
    loras: shot.loras,
    ckpt: shot.ckpt,
    rating: shot.rating,
    workflowId: shot.workflowId,
    // 日誌記著這張的時代（作品冊日誌的「照這張再印」帶回墨池用）；伺服器出圖不看它。
    era: shot.era,
    // 照這張再印：伺服器也不要改寫品質字、分級字（prompt_formats.py 的 positive_for）。
    ...(shot.keepPrompt ? { keepPrompt: true } : {}),
    // 工作流面板裡改過的 steps／CFG（沒改就不送，伺服器用預設）。
    ...(shot.sampling || {}),
    // 姿勢參考（pose.js）：這張抽的時候選的那一份。
    ...(shot.pose ? { pose: shot.pose } : {}),
    // 這張是人自己按出來的（不是無限抽接的）：內建引擎剛剛開失敗的話，伺服器再試一次。
    ...(shot._byHand ? { retryEngine: true } : {}),
  }),
  update: (shot) => {
    tabNote.shot(shot, generator.pending);
    if (shot._heard !== shot.status) {
      if (shot.status === "done" && shot._heard) {
        sfx.done();
        noteDone(shot);
        askCommunityAfterFirstImage(busyNow);
      }
      else if (shot.status === "failed") {
        sfx.fail();
        // 印壞的那張不在畫面上（跟 noteDone 同一套判斷；開著它的詳情也算看得到）：說一聲，按「看看」捲過去。
        const node = shotNodeOf(shot);
        shot._failAway = !!node && !document.hidden && !shotInView(node) && liveShotView?.id() !== shot.id;
        if (shot._failAway) {
          const away = shots.filter((s) => s._failAway && s.status === "failed");
          // 連著印的時候不要壞一張跳一次：第一張馬上說，之後隔 30 秒、或這一輪的最後一張，才把張數一起說。
          const said = Math.max(0, ...away.map((s) => s._failSaid || 0));
          if (Date.now() - said > 30000 || (generator.pending <= 1 && !infinite)) {
            shot._failSaid = Date.now();
            toast(away.length > 1 ? `${away.length} 張印壞了` : "有一張印壞了", {
              later: true,
              ms: 8000,
              action: { label: "看看", run: () => {
                // 去看過了：下次印壞從頭數。
                for (const s of away) s._failAway = false;
                doneQueue = [shot];
                goToDone();
              } },
            });
          }
        }
      }
      shot._heard = shot.status;
    }
    // 按停（或別的地方取消）的那幾張：留一下讓人看到「取消了」，再一起從牆上收掉。
    if (shot.status === "cancelled" && shot.note === "取消了") scheduleCancelSweep();
    updateShot(shot);
    discord?.shot(shot);
    // 拿到伺服器的工作編號就先存一次：畫到一半重新整理也接得回來。
    const newJob = shot.job && shot._savedJob !== shot.job;
    if (newJob) shot._savedJob = shot.job;
    // ComfyUI 的編號也是：工作編號先到、它晚一點才到。中間重新整理、伺服器又剛好重開，只剩它問得到這張畫完了沒。
    const newPrompt = shot.job && shot.promptId && shot._savedPrompt !== shot.promptId;
    if (newPrompt) shot._savedPrompt = shot.promptId;
    if (newJob || newPrompt || shot.status === "done" || shot.status === "failed" || shot.status === "cancelled") S.saveShots(shots);
    renderGoBar();
  },
  // 無限抽：這一輪最後一張已經送進 ComfyUI（後面沒排著的）就先抽下一輪，抽好排進來會提早送（gen.js 的 launch），
  // 兩輪之間顯示卡不用等（2026-11-26）。到了設定的張數、按了停、這一輪還在抽，都不先抽。
  soon: () => {
    if (!infinite || stopAsked || looping || drawingRounds > 0) return;
    if (ui.loopMax && loopSent >= ui.loopMax) return;
    drawBatch(true, { auto: true });
  },
  idle: () => {
    // soon 已經先抽了下一輪、還沒抽好（排進來會再開始印）：不要再多抽一輪。
    if (drawingRounds > 0) return;
    // 無限抽印到設定的張數：這一輪印完就停，不接下一輪。
    if (infinite && !stopAsked && ui.loopMax && loopSent >= ui.loopMax) {
      infinite = false;
      toast(`無限抽印完 ${loopSent} 張，到了設定的張數，停下了`, { later: true });
    }
    looping = infinite && !stopAsked;
    renderGoBar();
    if (!looping) return;
    setTimeout(() => {
      looping = false;
      if (infinite && !stopAsked) drawBatch(true, { auto: true });
      else renderGoBar();
    }, 60);
  },
  stopped: (why) => {
    infinite = false;
    toast(why);
    renderGoBar();
  },
  // 網路斷了：佇列停在原地等，回來就接著印（見 gen.js waitOnline）。
  waiting: (on, back) => (on || back) && toast(on ? "連不到主機，網路回來就接著印…" : "網路回來了，接著印", { later: true }),
  // 重印的那張底模已經不在，伺服器換了一顆畫（gen.js 的 finish）。
  ckptSwapped: (from, to) => toast(`原本的底模 ${modelName(from)} 不在了，這張用 ${modelName(to)} 印`, { later: true }),
  // ComfyUI 沒開、重開中：一樣停在原地等，燈號回綠就接著印（見 gen.js waitComfy）。無限抽不會因此停掉。
  comfyWaiting: (on) => {
    comfyHeld = on;
    renderGoStatus();
    renderWallBusy();
    renderGoFloat();
    // 等的時候按了停：佇列清空了，不能說「回來了」。
    if (on || generator.pending) toast(on ? "ComfyUI 連不上，等它開好就接著印…" : "ComfyUI 回來了，接著印", { later: true });
  },
});

// Hires：印好的那張放大、重畫細節，做好直接換掉牆上那張（見 hires.js）。
const hiresRun = createHires({
  origin: "mochi",
  owner: S.tabId,
  update: (shot) => {
    updateShot(shot);
    // 做完、停掉、做壞了都存一次（做壞的那筆工作編號要從存檔拿掉，不然每次重新整理都再接一次）。
    if (!shot.hi || shot.hi.status === "failed") S.saveShots(shots);
    // 抽並生圖那排的「Hires 中」和「停」跟著換（狀態沒變的話 renderGoBar 自己會略過）。開機接回時排還沒畫好就先不管。
    if (settings && $("go-bar")?.childElementCount) renderGoBar();
  },
  save: () => S.saveShots(shots),
  done: (shot, kind) => {
    sfx.hiresDone();
    if (kind === "face") {
      discord?.face(shot);
      toast("修好臉了：不滿意可以再修一次，或拿掉修臉", { later: true });
      return;
    }
    discord?.hires(shot);
    toast(`Hires 好了：${shot.hires.width}×${shot.hires.height}`, { later: true });
  },
});

/** 這張正在做哪一種（Hires 或修臉）：忙的時候按別的鈕要說清楚是誰佔著。 */
const busyNote = (shot) => (faceBusy(shot) ? "這張正在修臉：按「停」或 Esc 可以停" : "這張正在 Hires：按「停」或 Esc 可以停");

function openHires(shot, btn) {
  if (!shot.image || shot.status !== "done") return refuse(btn);
  if (hiresBusy(shot)) {
    toast(busyNote(shot));
    return refuse(btn);
  }
  openHiresPicker(btn, shot, {
    // 「用目前模型」：頂欄現在選的底模、LoRA 和它們的觸發詞（hires.js 換掉原圖 LoRA 的觸發詞）。
    current: () => ({ ckpt: currentCkpt(), loras: structuredClone(currentLorasPayload()), trigger: currentTriggerText() }),
    onStart: (mode, scale, model) => {
      if (!hiresRun.start(shot, mode, scale, model)) return refuse(btn);
      sfx.hiresStart();
    },
    onRestore: () => {
      if (hiresRun.restore(shot)) {
        shot._hiresFresh = true;
        updateShot(shot);
        toast("換回原圖了");
      }
    },
  });
}

// 修臉：在現在這張上只重畫臉（FaceDetailer），Hires 過的就修大圖（見 hires.js）。
function openFace(shot, btn) {
  if (!shot.image || shot.status !== "done") return refuse(btn);
  if (hiresBusy(shot)) {
    toast(busyNote(shot));
    return refuse(btn);
  }
  openFacePicker(btn, shot, {
    onStart: (how) => {
      if (!hiresRun.startFace(shot, how)) return refuse(btn);
      sfx.hiresStart();
    },
    onUndo: () => {
      // 先標好再換圖：換回修之前那張也要顯影，不是一格跳過去（疊印台同一套）。
      shot._hiresFresh = true;
      if (hiresRun.undoFace(shot)) toast(shot.face ? `退回上一層了：還有 ${faceDepth(shot)} 層` : "拿掉修臉了");
      else shot._hiresFresh = false;
    },
  });
}

// 生圖種子那一組只建一次，每次重畫合成池底下那排時把同一個節點搬回去（輸入到一半不會被洗掉）。
let seedNode = null;

/**
 * 忙不忙：付印、無限抽、抽牌中，還有成品在 Hires／修臉（排著或在做）。
 * 2026-11-20 專案主：Hires 時圖上的「停」被滑鼠移上去才出現的那行蓋住、按不到，要併進抽並生圖那排。
 * 所以 Hires 也算忙：成品那列、底部浮動列的「停」和 Esc 都會一起停掉 Hires。
 */
const printBusy = () => generator.busy || looping || drawingRounds > 0;
const hiresCount = () => shots.filter(hiresBusy).length;
const busyNow = () => printBusy() || hiresCount() > 0;
// 狀態字的鍵：幾張在 Hires、是不是全是修臉（進度每一格都會叫重畫，靠這個不重畫）。
const hiresStatusKey = () => (hiresCount() ? hiresStatusText() : "");
function hiresStatusText() {
  const list = shots.filter(hiresBusy);
  const kind = list.every(faceBusy) ? "修臉中" : "Hires 中";
  return list.length > 1 ? `${kind}，還有 ${list.length} 張` : kind;
}

/** 抽牌那一列的狀態字：忙的時候講進度；閒著但「同一個人」開著卻沒作用時說一聲。 */
function goStatusText(busy = busyNow()) {
  if (busy && !printBusy()) return hiresStatusText();
  if (busy) return `${generator.pending ? `${comfyHeld ? "等 ComfyUI 開好" : "印製中"}，還有 ${generator.pending} 張` : infinite || looping ? "下一輪…" : "抽牌中…"}${infinite ? (ui.loopMax ? `・無限抽 ${loopSent} / ${ui.loopMax}` : "・無限抽開著") : ""}${hiresCount() ? `・${hiresStatusText()}` : ""}`;
  // 同一個人是「同一輪裡」第 2 張起才鎖長相：一次 1 張的時候開著也沒有作用。
  return settings.samePerson && settings.n < 2 ? "同一個人：一次 2 張以上才有作用" : "";
}

/** 無限抽開著時，開關旁邊的「印幾張停」：不限、10、20、50、100、200 張。記在這台瀏覽器（ui）。 */
function loopMaxPicker() {
  const sel = el(
    "select",
    { class: "select loop-max", "aria-label": "無限抽印到幾張停", title: "無限抽印到這麼多張就停（一輪印完才停，不會切掉一半）" },
    ...LOOP_MAX_CHOICES.map((v) => el("option", { value: String(v) }, v ? `印 ${v} 張停` : "不限張數"))
  );
  sel.value = String(ui.loopMax);
  sel.hidden = !infinite;
  sel.onchange = () => {
    ui.loopMax = Number(sel.value) || 0;
    saveUi();
    renderGoStatus();
  };
  return sel;
}

/** 抽牌列「AI補牌」開著時的精簡狀態字：讓使用者一眼確認現在會走純 AI 或哪一種順序、是不是只補一種花色。 */
function autoAiFillHintText() {
  if (!ui.autoAiFill) return "";
  const allZero = ["feature", "clothing", "pose", "env"].every((k) => !(Number(settings.counts?.[k]) > 0));
  // 花色照合成池的AI補牌面板（2026-12-24 專案主：設定都照合成池，只有張數各自記）。選過就忘很容易，所以寫出來。
  const sec = aiFillSectionLabel();
  const only = !sec ? "" : english ? `${sec} only · ` : `只補${sec} · `;
  if (allZero) return only + (english ? `AI only · +${ui.autoAiFillN}` : `純 AI 補 ${ui.autoAiFillN} 張`);
  return only + (ui.autoAiFillOrder === "engine" ? t("引擎先 → AI") : t("AI先 → 引擎"));
}

function syncAutoAiFillHint() {
  const hint = $("go-bar")?.querySelector(".auto-aif-hint");
  if (!hint) return;
  const txt = autoAiFillHintText();
  hint.hidden = !txt;
  if (txt && hint.textContent !== txt) hint.textContent = txt;
}
onAiFillPrefsChange(() => {
  syncAutoAiFillHint();
  syncAvoidBtn();
});

/**
 * 抽牌列的「避開重複」：跟合成池AI補牌面板那顆是同一個開關（2026-12-25 專案主：開關要看情況，放在抽的地方才看得到）。
 * 用不到的時候畫淡、說明原因，還是可以切。條件跟伺服器一樣：花色全部、池裡有牌（tag_completer.py 的 planned）；引擎先會自己開牌，池子空的也用得到。
 */
function syncAvoidBtn() {
  const replay = $("go-bar")?.querySelector(".go-replay");
  if (replay) {
    replay.classList.toggle("is-idle", !pool.size);
    replay.title = t(pool.size ? "帶著合成池的牌和現在的設定，一步步看 AI 怎麼補（開新分頁，不會改動合成池）" : "合成池還是空的：先放一張牌，補牌解析才有起手牌");
  }
  const btn = $("go-bar")?.querySelector(".auto-aif-avoid");
  if (!btn) return;
  btn.setAttribute("aria-pressed", avoidRepeats() ? "true" : "false");
  const idle = !!aiFillSectionLabel() || (ui.autoAiFillOrder !== "engine" && !pool.size);
  btn.classList.toggle("is-idle", idle);
  btn.title = t(idle ? "現在用不到：花色選「全部」、合成池裡有牌（或選「引擎先」）時才有作用。" : "開：連抽時少出現整套相同的牌。關：搭配更貼合你的牌，但連抽比較容易重複。");
}
onAvoidChange(syncAvoidBtn);

/** 合成池「AI補牌」面板記住的模式、風格、花色、品質（抽牌和「補牌解析」都照它）。 */
function aiFillPrefs() {
  let pref = null;
  try {
    pref = JSON.parse(localStorage.getItem("mochi.aiFill.v1") || "{}");
  } catch {}
  return {
    mode: ["safe", "balanced", "context"].includes(pref?.mode) ? pref.mode : "balanced",
    style: pref?.style === "darkroom" ? "darkroom" : "base",
    section: ["env", "clothing", "pose", "feature"].includes(pref?.section) ? pref.section : "all",
    quality: pref?.quality === "top" ? "top" : "neutral",
    freeRatingFull: pref?.freeRatingFull === true,
  };
}

/**
 * 「補牌解析」帶過去的東西：池中的牌，加上現在會怎麼補（跟 drawBatchNow 的 AI 先送的同一套）。
 * 引擎先時底牌每張圖重新抽，帶不過去，一樣拿池中的牌當起手。
 * 最近抽過什麼也帶（memory）：解析的下一手跟這裡按下去的下一手避開同樣的牌；那邊可以切成從頭開始。
 */
function replayHandoff() {
  const seed = 1 + (randomSeed() % 2147483646); // 解析頁的種子欄只到 2147483647
  const pref = aiFillPrefs();
  const tags = [...pool].filter((t) => !isCustomTag(t));
  const heat = aiHeatOf(lex, settings, tags, seed);
  const count = ui.autoAiFillN;
  const aiFirst = ui.autoAiFillOrder !== "engine";
  const grouped = cachedGroups() ? withGroupPools(settings, cachedGroups(), seed, { usable: (t) => !groupCardBlocked(t, settings) }) : settings;
  const kept = new Set(tags);
  // 不補的牌，和為什麼（一張一個字母，解析頁照它說原因；對照在 replay-ai.js 的 WHY）。好幾個原因時說第一個。
  const why = new Map();
  const off = (list, mark) => { for (const t of list) if (!why.has(t)) why.set(t, mark(t)); };
  off([...bans, ...HARD_BANNED], () => "b");
  off(readAiSkip(), () => "s");
  off(castExclude(lex, settings, tags), (t) => {
    const who = castOf(lex, [t]);
    return !who ? "n" : who.boy && !settings.boy ? "m" : "f";
  });
  // AI 先才有的兩條：抽角色時長相留給角色；勾了群組的那幾段留給引擎抽。
  if (aiFirst) {
    if (settings.drawCharacter) off(lex.data.tags.filter((it) => bringsCharacterLook(lex, it)).map((it) => it.tag), () => "l");
    const picked = new Set(Object.values(grouped.groupPoolsAll || {}).flat());
    off(lex.data.tags.filter((it) => grouped.groupPools?.[it.section]?.length && grouped.counts?.[it.section] > 0).map((it) => it.tag), (t) => (picked.has(t) ? "G" : "g"));
  }
  // 分級擋的那些解析頁自己會加，不用帶。
  const wall = settings.ratingFree ? "explicit" : ratingOf(settings);
  const open = (t) => !kept.has(t) && !ratingBlocked(lex.byTag.get(t), wall);
  const skip = [...why.keys()].filter((t) => !lex.byTag.has(t) || open(t));
  return {
    tags,
    words: aiContextTags(),
    seed,
    rating: settings.ratingFree ? "free" : ratingOf(settings),
    picked: ratingOf({ ...settings, ratingFree: false }),
    pickedFull: !!pref.freeRatingFull,
    heat: heat.heat,
    heatFlags: heat.heatFlags || [],
    heatCap: heat.heatCap || "",
    mode: pref.mode,
    skip,
    skipWhy: skip.map((t) => why.get(t)).join(""),
    heatSkip: heat.exclude.filter(open),
    need: heat.need || [], // 只選了一種尺度：保證補進一張這裡面的
    count,
    order: aiFirst ? "ai" : "engine",
    left: new Set([...bans, ...readAiSkip()]).size, // 使用者自己不要的，畫面上只寫這個數
    // 三份跟 fetchAiSuggestions 送的 avoid、sceneHistory、handHistory 一樣。「避開重複」的開關兩頁共用，那邊自己讀。
    memory: { avoid: recentAiFill, scenes: recentAiScenes, hands: readHandHistory() },
    fill: {
      era: aiEraOf(lex, settings, tags, seed),
      section: pref.section,
      style: pref.style,
      quality: pref.quality,
      limit: Math.min(50, Math.max(count + 4, 12)),
      keepMutex: settings.pinMutex === false,
      companions: settings.pinCompanions !== false,
      eraMix: !!settings.eraMix,
      guard: !aiFirst || count >= 8,
    },
  };
}

/** 抽牌列第二排最右邊的「補牌解析」：開新分頁，帶著池中的牌和現在的設定直接開始。 */
function replayButton() {
  const carry = (e) => {
    if (e.type === "auxclick" && e.button !== 1) return;
    if (!pool.size || !lex) {
      e.preventDefault();
      return void toast("合成池還是空的：先放一張牌，補牌解析才有起手牌");
    }
    try {
      localStorage.setItem("mochi.replay.from.v1", JSON.stringify(replayHandoff()));
    } catch {
      e.preventDefault();
      toast("瀏覽器存不下這一手，補牌解析開不了");
    }
  };
  return el("a", { class: "btn btn-ghost btn-small go-replay", href: "replay.html?from=pool", target: "_blank", rel: "noopener", onclick: carry, onauxclick: carry }, "補牌解析");
}

/** 抽牌列「AI補牌」開著時，旁邊滑出的統一膠囊：[ AI先 | 引擎先 | 補 N 張 ▾ ]（記在 ui）。 */
function autoAiFillBar() {
  const aiBtn = el(
    "button",
    {
      class: "auto-aif-opt pressable",
      type: "button",
      dataset: { order: "ai" },
      "aria-pressed": ui.autoAiFillOrder === "ai" ? "true" : "false",
      title: "AI 靈感優先：先由本地 AI 依合成池補出連貫劇本，再由規則引擎補齊剩餘張數",
      onclick: () => setOrder("ai"),
    },
    "AI先"
  );
  const engBtn = el(
    "button",
    {
      class: "auto-aif-opt pressable",
      type: "button",
      dataset: { order: "engine" },
      "aria-pressed": ui.autoAiFillOrder === "engine" ? "true" : "false",
      title: "規則引擎優先：先由引擎依規則隨機開牌，再交給本地 AI 依結果自動圓場補細節",
      onclick: () => setOrder("engine"),
    },
    "引擎先"
  );
  const setOrder = (v) => {
    if (ui.autoAiFillOrder === v) return;
    ui.autoAiFillOrder = v;
    saveUi();
    aiBtn.setAttribute("aria-pressed", v === "ai" ? "true" : "false");
    engBtn.setAttribute("aria-pressed", v === "engine" ? "true" : "false");
    syncAutoAiFillHint();
    syncAvoidBtn();
  };
  const sel = el(
    "select",
    { class: "auto-aif-n", "aria-label": "每張自動AI補牌張數", title: "每次抽牌與生圖時，為每張圖隨機補入的 AI 牌張數" },
    ...AUTO_AI_FILL_CHOICES.map((v) => el("option", { value: String(v) }, `補 ${v} 張`))
  );
  sel.value = String(ui.autoAiFillN);
  sel.onchange = () => {
    ui.autoAiFillN = Number(sel.value) || 15;
    saveUi();
    syncAutoAiFillHint();
  };
  const chev = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  chev.setAttribute("viewBox", "0 0 12 12");
  chev.setAttribute("width", "10");
  chev.setAttribute("height", "10");
  chev.setAttribute("fill", "none");
  chev.setAttribute("stroke", "currentColor");
  chev.setAttribute("stroke-width", "1.6");
  chev.setAttribute("stroke-linecap", "round");
  chev.setAttribute("stroke-linejoin", "round");
  chev.setAttribute("aria-hidden", "true");
  chev.classList.add("auto-aif-chev");
  chev.innerHTML = '<path d="M2.5 4.5L6 8l3.5-3.5"/>';
  const selWrap = el("span", { class: "auto-aif-n-wrap" }, sel, chev);
  const wrap = el(
    "span",
    { class: "auto-aif-bar" },
    el("span", { class: "auto-aif-order", role: "group", "aria-label": "AI補牌順序" }, aiBtn, engBtn),
    selWrap,
    el("button", { class: "auto-aif-avoid pressable", type: "button", "aria-pressed": avoidRepeats() ? "true" : "false", onclick: () => setAvoidRepeats(!avoidRepeats()) }, "避開重複")
  );
  wrap.hidden = !ui.autoAiFill;
  return wrap;
}

/** 只換狀態字，不整列重畫（改張數、開關的時候：重畫會把鍵盤焦點弄丟）。 */
/** 合成池標題列的「偏好卡牌」：托盤開著就亮、張數跟著換；第一次叫到時掛上點擊。 */
function syncHandBtn() {
  const btn = $("hand-btn");
  if (!btn) return;
  if (!btn.dataset.wired) {
    btn.dataset.wired = "1";
    btn.addEventListener("click", () => hand?.fromButton());
  }
  const pressed = hand?.open ? "true" : "false";
  if (btn.getAttribute("aria-pressed") !== pressed) btn.setAttribute("aria-pressed", pressed);
  const count = handCount();
  const b = $("hand-count");
  if (b && b.textContent !== count) b.textContent = count;
}

// 偏好卡牌幾張：不限張數（2026-10-27 起）就只寫張數，有上限才寫「幾／幾」。
function handCount() {
  if (!hand) return "0";
  return Number.isFinite(hand.max) ? `${hand.count}/${hand.max}` : String(hand.count);
}

function renderGoStatus() {
  const s = $("go-bar")?.querySelector(".go-status");
  if (s) settleText(s, goStatusText());
}

/**
 * 抽牌那排上面一行黃字：ComfyUI 沒開、連不到主機（跟疊印台付印鈕底下那行同一句話、同一種黃字）。
 * 按下去之前就說：以前沒開時只有頂欄一顆小紅點，按了「抽並生圖」才在成品牆看到一格「ComfyUI 連不上」。
 * 狀態列那排已經擠滿，放進去會把按鈕擠到下一行；連線狀態不常變，多一行不會一直跳。
 */
function renderOffline() {
  const bar = $("go-bar");
  if (!bar) return;
  // 實驗功能「內建生圖引擎」正在預熱（engine-warm.js）：講預熱到哪、百分比（進度條在左下的準備面板，這裡不重複一條）。開好那一下寫「開好了」，
  // 下一次 ping 換成 ok 這行就收掉。關著時 engineWarm() 一直是 null，這段不會走到。
  const engine = engineWarm();
  const warm = engine && engine.stage !== "find" && engine.stage !== "found" ? engine : null;
  // 連上了（ComfyUI 或內建引擎）：頂欄燈號旁放顯存小鈕（vram-meter.js）；斷了就收掉、這裡寫原因
  if (linkNow === "ok" && !warm) mountVram({ busy: busyNow });
  else unmountVram();
  if (warm && (linkNow === "comfy" || warm.stage === "ready")) return renderWarm(bar, warm);
  const text = linkNow === "comfy" ? "ComfyUI 沒開：可以先只抽牌、挑牌，開了再生圖。" : linkNow === "net" ? "連不到主機（網路斷了？）：接上了再生圖。" : "";
  const old = document.getElementById("go-offline");
  if (!old?.dataset.warm && (old?.textContent || "") === text) return;
  if (!text) return void old?.remove();
  const line = el("p", { class: "rating-overreach", id: "go-offline", role: "status" }, text);
  if (old) old.replaceWith(line);
  else bar.before(line);
}

function renderWarm(bar, warm) {
  let line = document.getElementById("go-offline");
  if (!line?.dataset.warm) {
    const fresh = el(
      "p",
      { class: "rating-overreach", id: "go-offline", dataset: { warm: "1" } },
      el("span", { class: "warm-text", role: "status" }),
      el("b", { class: "warm-pct", "aria-hidden": "true" })
    );
    if (line) line.replaceWith(fresh);
    else bar.before(fresh);
    line = fresh;
  }
  const text = warm.stage === "ready" ? "內建引擎開好了，可以生圖了" : `ComfyUI 沒開：內建引擎預熱中（${warm.label}），好了就能生圖`;
  const span = line.querySelector(".warm-text");
  // 英文版畫面上已經換成英文：比對要過 t()，不然每 0.3 秒重寫一次
  if (span.textContent !== t(text)) span.textContent = text;
  const pct = `${Math.round(warm.pct * 100)}%`;
  const b = line.querySelector(".warm-pct");
  if (b.textContent !== pct) b.textContent = pct;
}

function renderGoBar() {
  const bar = $("go-bar");
  const busy = busyNow();
  if (!busy) clearSafelight();
  const n = settings.n;
  // 狀態沒變就不重畫。生圖時每個進度事件都會叫到這裡，以前整排按鈕一秒換好幾次新的：
  // 滑鼠停在「停」上看起來在閃，按下去的那一瞬間按鈕剛好被換掉，按下跟放開落在兩個不同的
  // 元素上，瀏覽器不算一次點擊 —— 要按好幾次才停得下來。
  // 「偏好卡牌」在合成池標題列（跟疊印台一樣放在池子旁邊）：只換選中狀態和張數，不跟著整排重畫。
  syncHandBtn();
  const key = [busy, generator.pending, infinite, looping, infinite ? loopSent : 0, n, settings.samePerson, ui.autoAiFill, hiresStatusKey()].join("|");
  if (bar.dataset.key === key && bar.childElementCount) return renderGoFloat();
  // 只是開始印、印完、還剩幾張換了（每抽一輪頭尾各一次）：整排的開關、步進器、按鈕都一樣，只換狀態字。
  // 以前整排拆掉重建，連帶分段滑塊整頁重量一次（抽一輪多兩次同步排版）；滑鼠停在按鈕上也會閃一下。
  const shape = [infinite, n, settings.samePerson, ui.autoAiFill].join("|");
  if (bar.dataset.shape === shape && bar.childElementCount && bar.querySelector(".go-status")) {
    bar.dataset.key = key;
    if (bar.dataset.busy !== (busy ? "true" : "false")) bar.dataset.busy = busy ? "true" : "false";
    const status = bar.querySelector(".go-status");
    const text = goStatusText(busy);
    settleText(status, text);
    bar._busy = busy;
    renderWallBusy();
    renderGoFloat();
    return;
  }
  bar.dataset.key = key;
  bar.dataset.shape = shape;
  bar.dataset.busy = busy ? "true" : "false";
  bar.replaceChildren(
    ...[
    stepper("一次", n, 1, 50, (v) => {
      const was = settings.n;
      setSettings({ n: v });
      renderGoStatus();
      syncGoCount(was);
    }),
    switchBox("無限抽", infinite, (v) => {
      infinite = v;
      if (v) loopSent = 0;
      if (!v) stopAsked = true;
      // 只把「印幾張停」露出來／收起來，不整列重畫（開關的鍵盤焦點會丟掉）。
      // 選單淡進淡出，旁邊被推開、收回的那幾樣滑過去，不是一格跳（2026-11-21）。
      const pick = $("go-bar").querySelector(".loop-max");
      if (pick && pick.hidden === v) {
        const moves = reducedMotion() ? [] : [...pick.parentElement.children].filter((n) => n !== pick && !n.hidden).map((n) => [n, n.getBoundingClientRect()]);
        const ghost = !v ? ghostOut(pick.parentElement, ":scope > .loop-max") : null;
        pick.hidden = !v;
        ghost?.done();
        if (v && !reducedMotion()) pick.animate([{ opacity: 0, transform: "translateX(-6px) scale(0.96)" }, { opacity: 1, transform: "none" }], { duration: DUR.short, easing: css(CURVE.out) });
        for (const [n, r] of moves) {
          const a = n.getBoundingClientRect();
          const dx = r.left - a.left;
          const dy = r.top - a.top;
          if (Math.abs(dx) > 1 || Math.abs(dy) > 1) n.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: DUR.medium, easing: css(CURVE.out) });
        }
      }
      syncGoCount(settings.n);
    }, "抽完一輪自動接著抽下一輪，一直到按「停」，或印到右邊設定的張數"),
    loopMaxPicker(),
    switchBox("同一個人", settings.samePerson, (v) => {
      setSettings({ samePerson: v });
      renderGoStatus();
    }, "一次抽好幾張時，第 2 張起沿用第 1 張的長相：同一個角色換姿勢、換衣服"),
    el("span", { class: "go-status", "aria-live": "polite" }, goStatusText(busy)),
    el("span", { class: "spacer" }),
    el(
      "span",
      { class: "go-actions" },
      // 「停」和「印製中，還有 N 張」不放這排，放在底下「成品」那列（renderWallBusy）：以前「停」冒出來，
      // 1440 寬整組按鈕被擠到下一行、剛按的「抽並生圖」往下跳 48px、整面成品牆跟著被推，狀態字也把種子欄推走；印完又跳回來。
      el("button", { class: "btn btn-ghost", type: "button", onclick: () => drawBatch(false), title: "只抽牌，不送 Comfy（P）" }, "只抽牌"),
      el("button", { class: "btn btn-primary", type: "button", onclick: () => drawBatch(true), title: "抽並生圖（G）" }, "抽並生圖", el("span", { class: "count" }, goCount(n)))
    ),
    el("span", { class: "go-break", "aria-hidden": "true" }),
    // 第 2 排（輔助列）：左邊生圖種子，右邊自動AI補牌，完全不擠動第 1 排「抽並生圖」位置。
    seedNode || (seedNode = mountSeedControl(null, { compact: true, fixedNote: "固定：每張都用這顆種子（一次多張、無限抽也一樣）。抽牌照樣每張隨機" })),
    el("span", { class: "go-sep", "aria-hidden": "true" }),
    el(
      "span",
      { class: "auto-aif-group" },
      switchBox("AI補牌", ui.autoAiFill, (v) => {
        ui.autoAiFill = v;
        saveUi();
        const grp = $("go-bar").querySelector(".auto-aif-group");
        const pick = grp?.querySelector(".auto-aif-bar");
        if (pick && pick.hidden === v) {
          const ghost = !v ? ghostOut(grp, ":scope > .auto-aif-bar") : null;
          pick.hidden = !v;
          ghost?.done();
          if (v && !reducedMotion()) pick.animate([{ opacity: 0, transform: "translateX(-6px) scale(0.96)" }, { opacity: 1, transform: "none" }], { duration: DUR.short, easing: css(CURVE.out) });
        }
        syncAutoAiFillHint();
        renderGoStatus();
      }, "抽牌與生圖時，搭配本地 AI 隨機為每張圖補出連貫的牌（不動合成池），可切換 AI 先補劇本或引擎先開盲盒。補哪種花色、穩健或語境都照合成池的「AI補牌」，張數在這裡另外選"),
      autoAiFillBar(),
      el("span", { class: "auto-aif-hintbox" }, el("span", { class: "auto-aif-hint", hidden: !ui.autoAiFill }, autoAiFillHintText()))
    ),
    replayButton(),
    ].filter(Boolean)
  );
  bar._busy = busy;
  renderWallBusy();
  syncAvoidBtn();
  renderGoFloat();
}

/**
 * 印的時候「成品」那列右邊：「印製中，還有 N 張」＋「停」。印出來的圖就落在這列底下，進度跟著它們說；
 * 抽牌那排從頭到尾不變（只抽牌照樣能按、排下一輪）。沒在印就空著、不佔位。
 */
let wallBusy = null;
function renderWallBusy() {
  const busy = busyNow();
  wallBusy ||= el("span", { class: "wall-busy", id: "wall-busy" });
  const key = busy ? [generator.pending, comfyHeld, infinite, infinite ? loopSent : 0, hiresStatusKey()].join("|") : "";
  if (wallBusy.dataset.key === key && wallBusy.isConnected) return;
  const was = wallBusy.dataset.key;
  wallBusy.dataset.key = key;
  if (!busy) return void wallBusy.replaceChildren();
  // 「停」換數字時不換新的（按下去的那一瞬間被換掉，按下跟放開落在兩個元素上，按不到），只換旁邊的字。
  let stop = wallBusy.querySelector(".go-stop");
  if (!stop) {
    stop = el("button", { class: "btn btn-small go-stop", type: "button", onclick: stopAll, title: "停（Esc）" }, "停");
    if (!reducedMotion() && was !== undefined) stop.animate([{ opacity: 0, transform: "scale(0.9)" }], { duration: DUR.short, easing: css(CURVE.settle) });
  }
  let label = wallBusy.querySelector(".wall-busy-text");
  if (!label) {
    label = el("span", { class: "wall-busy-text" });
    wallBusy.append(label, stop);
  }
  settleText(label, goStatusText(true));
}

/** 主按鈕上的張數：無限抽開著時多一個 ∞（以前只寫 ×1，看不出會一輪接一輪抽下去）。 */
const goCount = (n) => (infinite ? `×${n} ∞` : `×${n}`);

/**
 * 張數換了：主按鈕（和底部浮動列）上的 ×N 當場跟著換，跟步進器同方向滾進來。
 * 以前只換步進器自己的數字，主按鈕要等下一次整排重畫才更新；整排也不能在這裡重畫（步進器正被按著）。
 * 無限抽開關切換時也叫一次（數字不變、不播動畫，只換 ∞）。
 */
function syncGoCount(was) {
  const n = settings.n;
  for (const cnt of document.querySelectorAll("#go-bar .btn-primary .count, #go-float .btn-primary .count")) {
    const before = cnt.textContent;
    cnt.textContent = goCount(n);
    if (!reducedMotion() && was !== n) cnt.animate([{ opacity: 0, transform: `translateY(${n > was ? 6 : -6}px)` }], { duration: DUR.short, easing: css(CURVE.out) });
    // 只有 ∞ 出現、收起（無限抽開關）：淡一下換過去，不是一格換字。
    else if (!reducedMotion() && before !== cnt.textContent) cnt.animate([{ opacity: 0, transform: "scale(0.9)" }, { opacity: 1, transform: "none" }], { duration: DUR.short, easing: css(CURVE.out) });
  }
}

/* 捲到成品牆看圖時，合成池那排按鈕早就捲出畫面了。這條浮在底部，跟上面那排是同一組動作。 */
let goBarVisible = true;
// 偏好卡牌的托盤打開、收起、變高時重看主按鈕有沒有被蓋住。
let trayMoved = null;
/** 畫面看得到的底邊：打開的托盤蓋住的那一段不算。 */
const viewFloor = () => innerHeight - (hand?.cover || 0);

function renderGoFloat() {
  const float = $("go-float");
  // IntersectionObserver 第一次回報可能比 boot() 讀完設定還早。
  if (!float || !settings) return;
  const busy = busyNow();
  // 手機：抽並生圖不在畫面上就浮出來，合成池空的也一樣（空的照樣能抽，浮動列寫「全靠抽」）。
  // Safari 的網址列、工具列吃掉一段高度，一打開主按鈕常常就在畫面外。
  // 偏好卡牌的托盤蓋住主按鈕時也一樣（托盤有牌時預設就是開的，池子空的也會被蓋住）。
  const show = !goBarVisible && (shots.length > 0 || pool.size > 0 || pickerMQ.matches || hand?.cover > 0);
  float.dataset.show = show ? "true" : "false";
  // 彈窗開著時背景整片鎖住（scroll-lock.js）：這裡重畫不能把自己放出來，
  // 不然 Tab 走得到背後看不見的「抽並生圖」，按 Enter 真的送出去（2026-12-24）。解鎖時會再叫一次。
  float.inert = !show || scrollLocked();
  // 成品那列的「印製中…／停」跟著藏（styles.css 的 html[data-go-float]，不用 body:has）。
  document.documentElement.toggleAttribute("data-go-float", show);
  // 印的時候：手機上浮動列放不下那行狀態字，改浮在浮動列上方（styles.css 的 .go-float[data-busy]）。
  float.toggleAttribute("data-busy", busy);
  // 同上：狀態沒變就不換掉底下那排按鈕（不然「停」會閃、按不到）。
  const key = [busy, generator.pending, comfyHeld, pool.size, settings.n, infinite, looping, hiresStatusKey()].join("|");
  if (float.dataset.key === key && float.childElementCount) return;
  float.dataset.key = key;
  float.replaceChildren(
    ...[
      el("span", { class: "go-float-state" }, busy ? (!printBusy() ? hiresStatusText() : generator.pending ? `${comfyHeld ? "等 ComfyUI" : "印製中"}・還有 ${generator.pending} 張` : infinite || looping ? "無限抽・下一輪…" : "抽牌中…") : pool.size ? `池裡 ${pool.size} 張` : "池子是空的，全靠抽"),
      busy ? el("button", { class: "btn btn-small go-stop", type: "button", onclick: stopAll }, "停") : null,
      el("button", { class: "btn btn-small btn-ghost", type: "button", onclick: () => drawBatch(false), title: "只抽牌（P）" }, "只抽牌"),
      el("button", { class: "btn btn-small btn-primary", type: "button", onclick: () => drawBatch(true), title: "抽並生圖（G）" }, "抽並生圖", el("span", { class: "count" }, goCount(settings.n))),
    ].filter(Boolean)
  );
  // 浮動列看得到時狀態換了（池裡幾張、印製中…）：那行字淡進來，「停」也是。
  const state = float.querySelector(".go-float-state");
  if (show && !reducedMotion() && float._state !== undefined) {
    if (float._state !== state.textContent) state.animate([{ opacity: 0, transform: "translateY(3px)" }], { duration: DUR.short, easing: css(CURVE.out) });
    const stop = busy && !float._busy ? float.querySelector(".go-stop") : null;
    if (stop) stop.animate([{ opacity: 0, transform: "scale(0.9)" }], { duration: DUR.short, easing: css(CURVE.settle) });
  }
  float._state = state.textContent;
  float._busy = busy;
}

function watchGoBar() {
  const bar = $("go-bar");
  if (!bar || typeof IntersectionObserver !== "function") return;
  // 「看得到」看的是抽並生圖那顆主按鈕整顆在畫面裡，不是整排露一角就算：
  // 抽牌那排很高（張數、開關、按鈕、種子），以前露出最上面 4px 浮動列就收起來，主按鈕卻還在畫面外。
  // 牌排會整排重畫（主按鈕換新的），所以觀察整排、每 10% 回報一次，回報時再量主按鈕。
  // 浮動列、偏好卡牌、廢字簍的位置照最早的樣子：前兩個置中疊在一起，廢字簍在右下角。12-14 起主按鈕在畫面下方時
  // 把浮動列和廢字簍搬到字盒底下，專案主不要（2026-12-17）：別再搬。這裡只量頂欄多高（英文版兩排），字盒黏在它底下。
  const desktop = matchMedia("(min-width: 64rem)");
  const mast = document.querySelector(".mast");
  let mastHeight = 56;
  const fitTop = () => {
    if (!desktop.matches) return;
    mastHeight = mast.offsetHeight;
    document.documentElement.style.setProperty("--library-top", mastHeight + 8 + "px");
  };
  const measure = () => {
    const main = bar.querySelector(".btn-primary");
    const r = main && main.getBoundingClientRect();
    // 打開的托盤蓋住的那一段不算看得到：以前只看視窗底邊，主按鈕整顆被托盤蓋住時浮動列也不出來。
    const floor = viewFloor() - 8;
    goBarVisible = !!(r && r.width && r.top >= (desktop.matches ? mastHeight : 56) && r.bottom <= floor);
  };
  const update = () => {
    measure();
    renderGoFloat();
    liftTrash();
  };
  new IntersectionObserver(update, { threshold: Array.from({ length: 11 }, (_, i) => i / 10) }).observe(bar);
  // 開機時空白佔位和實際按鈕列可能都在畫面內，交集比例沒變。按鈕換好後再量一次。
  new MutationObserver(update).observe(bar, { childList: true });
  const resize = () => { fitTop(); update(); };
  trayMoved = update;
  fitTop();
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(update).observe(bar.closest(".pool"));
    new ResizeObserver(resize).observe(mast);
  }
  addEventListener("resize", resize, { passive: true });
  // 只靠 IntersectionObserver 不夠：捲回來時整排一露全（比例到 1）就不再回報，那一刻主按鈕常常還貼在畫面底下
  // 那 8px 裡（或頂欄底下），算成看不到 —— 之後主按鈕明明整顆回到畫面裡，浮動列卻一直留著（2026-11-19 專案主）。
  // 捲動時每個影格量一次主按鈕，看得到／看不到真的換了才重畫浮動列。
  let raf = 0;
  addEventListener(
    "scroll",
    () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        liftTrash();
        const was = goBarVisible;
        measure();
        if (was !== goBarVisible) renderGoFloat();
      });
    },
    { passive: true }
  );
}

/**
 * 右下角的廢字簍是固定的：「抽並生圖」捲到畫面最底下那一段時，它正好蓋在主按鈕上（2026-11-18 截圖審查）。
 * 那時候把它往上推到按鈕上面（margin-bottom，不碰 translate：手機底部浮動列、偏好卡牌都在用 translate 推它）。
 */
let trashLift = 0;
function liftTrash() {
  const trash = $("trash");
  const main = $("go-bar")?.querySelector(".btn-primary");
  if (!trash || !main) return;
  const r = main.getBoundingClientRect();
  const t = trash.getBoundingClientRect();
  // 量的是沒推之前的位置（推了的話把推的那段加回來）。
  const bottom = t.bottom + trashLift;
  const top = bottom - t.height;
  const hit = r.width > 0 && r.right > t.left && r.left < t.right && r.bottom > top && r.top < bottom;
  const lift = hit ? Math.ceil(bottom - r.top + 8) : 0;
  if (lift === trashLift) return;
  trashLift = lift;
  trash.style.marginBottom = lift ? `${lift}px` : "";
}

document.addEventListener("scroll-unlocked", renderGoFloat);

/** 停下來。say：用 Esc 停的（沒按到「停」那顆鈕、看不到它變化）：說一句停了什麼，無限抽也關了就一起講。 */
function stopAll({ say = false } = {}) {
  const wasInfinite = infinite;
  // Hires／修臉也一起停（排著的、在做的都拿掉；做好的照舊留著）。
  for (const s of shots) if (hiresBusy(s)) hiresRun.cancel(s);
  if (!printBusy()) {
    renderGoBar();
    if (say) toast("停下了");
    return;
  }
  drawEpoch++;
  aiFillWait?.abort();
  infinite = false;
  stopAsked = true;
  looping = false;
  generator.stop();
  renderGoBar();
  if (say) toast(wasInfinite ? "停下了，無限抽也關了" : "停下了");
}

let shotSeq = Date.now();
// 抽牌途中正在等的那一次 AI補牌（按停要馬上放掉它），和上次說「補牌沒回應」的時間。
let aiFillWait = null;
let aiFillToldAt = 0;
const AI_FILL_WAIT_MS = 15000; // 平常 1 秒內；慢的電腦第一次要載模型，放寬一點
let drawQueue = Promise.resolve();
let drawEpoch = 0;
let drawingRounds = 0;

/** 抽一輪。合成池的字一定進；同一個人時，第二張起鎖住第一張的長相。 */
/* ================= AI 助手的工作台介面（assistant-tools.js 的 ctx） =================
 * 聊天室的每一個操作都走手動按鈕的那條路（pin、unpin、setSettings、stepSkeleton、drawBatch…）：
 * 動畫、聲音、存檔、跨分頁同步都跟手動一樣，助手不會繞過任何規則。這裡只負責把狀態讀成資料、把結果算清楚。 */
// 助手偷看字盒之前的搜尋（ctx.libPeek／libRestore）：mine 是助手打上去的字，使用者改過就不收回。
let libPeekSaved = null;
// 借用途中你自己打了字：這一輪剩下的找字都不再借搜尋框（libRestore 時放開）。
let libPeekTaken = false;
function assistantCtx() {
  // 英文介面的牌面寫的是 tag：助手說的牌名也照牌面（不然英文介面的明細冒出中文名）。
  const cardName = (c) => (english ? String(c.tag).replace(/_/g, " ") : c.zh);
  const zhOf = (t) => (isCustomTag(t) ? customOf(t)?.name : lib.byTag.has(t) ? cardName(lib.byTag.get(t)) : null) || t;
  const countPool = (set) => [...set].filter((t) => lib.byTag.has(t) && !isCustomTag(t)).length;
  const ratingName = (item) => (!ratingBlocked(item, "general") ? "general" : !ratingBlocked(item, "sensitive") ? "sensitive" : !ratingBlocked(item, "questionable") ? "questionable" : "explicit");
  const banned = new Set((data.characterBan || []).map((t) => String(t).toLowerCase()));
  const tagKey = (text) => text.toLowerCase().replace(/[_\s]+/g, " ").trim();
  let tagIndex = null;
  let nameIndex = null;
  function indexNames() {
    if (tagIndex) return;
    tagIndex = new Map();
    nameIndex = new Map();
    const add = (index, name, tag) => {
      if (!name) return;
      const key = tagKey(name);
      if (!index.has(key)) index.set(key, tag);
      else if (index.get(key) !== tag) index.set(key, null);
    };
    for (const c of lib.byTag.values()) {
      add(tagIndex, c.tag, c.tag);
      add(nameIndex, c.zh, c.tag);
    }
  }
  const aliasTag = (key) => (lib.byTag.has(ENGLISH_ALIASES.get(key)) ? ENGLISH_ALIASES.get(key) : undefined);
  function resolveTag(tag) {
    if (lib.byTag.has(tag) || isCustomTag(tag)) return tag;
    indexNames();
    const key = tagKey(tag);
    // 正式 tag 優先。正規化後重名就留原字，不能猜是哪張。
    // 都對不到再認英文的另一種說法（silver hair → grey hair），跟貼上提示詞同一張表。
    return (tagIndex.has(key) ? tagIndex.get(key) : nameIndex.get(key)) ?? aliasTag(key) ?? tag;
  }
  const offIn = (section, off = settings.offGroups || []) => off.filter((key) => key.startsWith(`${section}:`));
  const countOf = (section) => ({ n: settings.counts[section], offGroups: offIn(section), lit: skeletonLit(settings, section) });
  // 這張牌現在放不放得進來、為什麼（字盒會把它藏起來的那些原因）。
  const blockedOf = (card) => {
    if (HARD_BANNED.includes(card.tag) || banned.has(card.tag)) return "banned";
    if (bans.has(card.tag)) return "trash";
    if (ratingHides(card)) return "rating";
    if ((card.gate === "male" && !settings.boy) || (card.gate === "female" && !settings.girl)) return "gender";
    return null;
  };
  /**
   * 先拿掉 removes、再照順序釘上 tags 會怎樣（不寫入）。跟真的做的同一套：拿掉照 unpin()（自製牌連它帶進來、
   * 別張不要的成員）、釘照 pin()／pinCustom()（自製牌拆成員逐張 applyPin）。以前預覽把自製牌當一張、
   * 又先加後減：自製牌擠掉黑髮不會先問，「拿掉帽子、加草帽」會超過 40 張。
   */
  const simulate = (tags, removes = []) => {
    let p = new Set(pool);
    let b = new Set(bans);
    for (const t of removes) {
      if (!p.has(t)) continue;
      if (isCustomTag(t)) {
        const need = customNeeds(t, p);
        for (const [m, o] of customOwners(p)) if (o === t && !need.has(m)) p.delete(m);
      }
      p.delete(t);
      for (const x of lex.byTag.get(t)?.bind || []) p.delete(x);
    }
    const afterRemove = new Set(p);
    for (const t of tags) {
      if (HARD_BANNED.includes(t)) continue;
      if (isCustomTag(t)) {
        const c = customOf(t);
        if (!c) continue;
        for (const m of c.members) {
          if (!lib.byTag.has(m.tag) || HARD_BANNED.includes(m.tag)) continue;
          ({ pinned: p, userBanned: b } = applyPin(lex, p, b, m.tag, pinOpts()));
        }
        p.add(t);
        continue;
      }
      if (!lib.byTag.has(t)) continue;
      ({ pinned: p, userBanned: b } = applyPin(lex, p, b, t, pinOpts()));
    }
    return { p, b, afterRemove };
  };
  const diff = (tags, p, b, before = pool, bansBefore = bans) => ({
    added: tags.filter((t) => p.has(t) && !before.has(t)),
    companions: [...p].filter((t) => !before.has(t) && !tags.includes(t)),
    displaced: [...before].filter((t) => !p.has(t)),
    unbanned: [...bansBefore].filter((t) => !b.has(t)),
    total: countPool(p),
  });
  return {
    version: () => workVersion,
    resolveTag,
    referenceShot(id) {
      const shot = lib && shots.find((s) => s.id === id && s.status === "done" && s.image && !s._goneSrc);
      return shot ? { ...shot, name: shotTitle(shot), thumbnail: wallSrc(shot.image) } : null;
    },
    referenceRules: () => ({ lex, pinOptions: pinOpts(), groups: cachedGroups(), owners: customOwners() }),
    restoreReferenceBans(tags) {
      // 復原引用時還原廢字簍。只還原這一步撿回的牌，別移走重新釘回的其他綁定牌。
      for (const tag of tags) {
        pool.delete(tag);
        bans.add(tag);
      }
      commitPins();
      renderTrash();
    },
    state: () => ({
      room: "mochi",
      ready: !!lib,
      lang: english ? "en" : "zh",
      pool: [...pool].map((t) => ({
        tag: t,
        zh: zhOf(t),
        weight: weights.get(t) ?? 1,
        ...(isCustomTag(t) ? { custom: true, members: (customOf(t)?.members || []).map((m) => m.tag) } : {}),
      })),
      poolCount: countPool(pool),
      bans: [...bans],
      settings: {
        n: settings.n,
        counts: { ...settings.counts },
        offGroups: [...(settings.offGroups || [])],
        // 姿勢的尺度格記憶：撤回姿勢張數時要比對它有沒有被改過（GPT Sol 第十五輪審查：沒給的話每次都當成改過，撤不回去）。
        posePickKeys: settings.posePickKeys ?? null,
        poseHeatFreeOff: settings.poseHeatFreeOff ?? null,
        rating: settings.rating,
        ratingFree: !!settings.ratingFree,
        heatCells: poseHeatCellsLit(settings),
        eras: [...(settings.eras || [])],
        girl: settings.girl,
        boy: settings.boy,
        samePerson: !!settings.samePerson,
        drawCharacter: !!settings.drawCharacter,
        groups: structuredClone(settings.groups || {}),
      },
      infinite,
      lastBatch,
    }),
    search(query, { limit = 12, section, raw } = {}) {
      const q = String(query || "");
      const res = searchCards(lib.cards, q);
      let list = [...(res.list || [])];
      // 小分類：說法對到詞庫的小分類名（「洗浴」→「活動・玩水洗浴」、「浴場」→「地點・浴場泳池」），整類接在後面。
      // 問「溫泉、洗澡系列有幾張」時，牌名裡多半沒有那幾個字（浴缸、淋浴、泡泡浴），照牌名只找得到一兩張。
      // 小分類用使用者原本的說法比（工具層會先把「溫泉」換成 onsen 再找牌，那樣就對不到「地點・浴場泳池」）。
      const words = `${q} ${raw || ""}`.toLowerCase().split(/[\s,，、/]+/).filter((w) => w.length >= 2);
      const groups = new Set();
      if (words.length) {
        const seen = new Set(list);
        const groupEn = data.groupEn || {};
        for (const c of lib.cards) {
          const key = c.item?.sub || c.item?.group;
          const name = `${c.groupZh || ""} ${groupEn[key] || ""}`.toLowerCase();
          if (!name.trim() || !words.some((w) => name.includes(w))) continue;
          groups.add(c.groupZh || key);
          if (!seen.has(c)) {
            seen.add(c);
            list.push(Object.assign(Object.create(c), { _byGroup: true }));
          }
        }
      }
      if (section) list = list.filter((c) => c.item?.section === section);
      // 總共幾張另外帶（只列前幾張時，模型才不會把「列出 8 張」說成「只有 8 張」）。
      const out = list.slice(0, Math.max(1, Math.min(40, limit))).map((c) => ({
        tag: c.tag,
        zh: cardName(c),
        en: c.tag,
        suit: c.suit,
        section: c.item?.section || null,
        group: c.groupZh || null,
        match: res.mode === "guess" || res.mode === "near" ? "near" : "exact",
        // 照較短的片段找到的（「脫衣服」→「脫衣」）：工具層據此告訴模型、步驟上寫「照「脫衣」找到」
        ...(res.mode === "near" && !c._byGroup ? { via: res.near } : {}),
        ...(c._byGroup ? { match: "group" } : {}),
        blocked: blockedOf(c),
        inPool: pool.has(c.tag),
      }));
      out.total = list.length;
      out.groups = [...groups];
      // 全部結果的 tag（不受 limit）：聊天室「看這 N 張」的浮空小字盒照這份畫。
      out.allTags = list.slice(0, 400).map((c) => c.tag);
      return out;
    },
    cardInfo(tag) {
      const c = lib.byTag.get(tag);
      if (!c) return null;
      const it = c.item || {};
      const mutex = it.mutex ? (lex.byMutex?.get(`${it.section}:${it.mutex}`) || []).map((x) => x.tag).filter((x) => x !== tag).slice(0, 24) : [];
      return {
        tag,
        zh: cardName(c),
        en: tag,
        suit: c.suit,
        section: it.section || null,
        sub: c.groupZh || null,
        rating: ratingName(it),
        companions: [...new Set([...(it.implies || []), ...(it.bind || [])])],
        mutex,
        minor: false,
        bannedChar: banned.has(tag) || HARD_BANNED.includes(tag),
        blocked: blockedOf(c),
        inPool: pool.has(tag),
        weight: weights.get(tag) ?? 1,
      };
    },
    // removes：同一步要先拿掉的牌。total 是做完之後真正的張數；displaced 只算「拿掉之後還在、被釘上的牌擠掉」的。
    previewPins(tags, removes = []) {
      const { p, b, afterRemove } = simulate(tags, removes);
      return { ...diff(tags, p, b, afterRemove), final: true };
    },
    /** 一段提示詞拆成牌：跟「貼上提示詞」同一套（paste-prompt.js），詞庫有的才是牌。 */
    parse(text) {
      indexNames();
      const lexTags = new Set(data.tags.map((x) => x.tag));
      // 提示詞拆括號和份量仍走原本的解析器，唯一名稱和常用寫法也讓它能對到牌。
      for (const index of [tagIndex, nameIndex]) {
        for (const [key, tag] of index) if (tag && resolveTag(key) === tag) lexTags.add(key);
      }
      const r = parsePrompt(String(text || ""), {
        lexTags: [...lexTags],
        isCard: (tag) => lib.byTag.has(resolveTag(tag)),
        zh: (tag) => {
          const card = lib.byTag.get(resolveTag(tag));
          return card?.zh && resolveTag(card.zh) === card.tag ? card.zh : undefined;
        },
        banned: data.characterBan || [],
      });
      const cards = new Map();
      for (const c of r.cards) {
        const tag = resolveTag(c.tag);
        if (!cards.has(tag)) cards.set(tag, { ...c, tag, zh: zhOf(tag) });
      }
      return { ...r, cards: [...cards.values()] };
    },
    /**
     * 釘牌，看得到的就飛進來：from(tag) 給出發點（助手排字盤上那顆字的位置），沒有就從字盒裡那張起飛
     * （助手從候選裡挑的），都沒有就在池裡冒出來。一張接一張落，落牌聲照每張落地的時間響。
     */
    pin(tags, { from = null } = {}) {
      const before = new Set(pool);
      const bansBefore = new Set(bans);
      const desk = !matchMedia("(max-width: 40rem)").matches && !reducedMotion();
      const flights = [];
      pinQuiet = tags.length > 1;
      try {
        for (const t of tags) {
          if (!(lib.byTag.has(t) || isCustomTag(t))) continue;
          let start = null;
          if (desk && !pool.has(t) && !isCustomTag(t)) {
            const chip = from?.(t) || null;
            if (chip?.width) start = { chip };
            else {
              const r = libCardNode(t)?.getBoundingClientRect();
              if (r && r.width && r.bottom > 0 && r.top < innerHeight) start = { rect: r };
            }
          }
          pin(t);
          if (start && pool.has(t)) flights.push([t, start]);
        }
      } finally {
        pinQuiet = false;
      }
      flights.forEach(([t, s], i) => {
        const delay = i * 70;
        if (s.chip) {
          // 從一顆字裡長出一張牌：影子是正常大小的牌、置中在那顆字上，縮到字的寬度出發（flight 的 startScale）。
          const cw = poolNode(t)?.offsetWidth || $("lib-grid").querySelector(".card")?.offsetWidth || 84;
          const ch = cw * 1.4625;
          const cx = s.chip.left + s.chip.width / 2;
          const cy = s.chip.top + s.chip.height / 2;
          flyInto(t, { left: cx - cw / 2, top: cy - ch / 2, width: cw, height: ch }, { delay, startScale: Math.max(0.18, Math.min(0.6, s.chip.width / cw)) });
        } else flyInto(t, s.rect, { delay });
      });
      if (tags.length > 1) {
        const n = Math.min(8, Math.max(1, flights.length || 1));
        for (let i = 0; i < n; i++) setTimeout(() => sfx.stamp(), (flights.length ? i * 70 + LAND_SFX_MS + 140 : LAND_SFX_MS));
      }
      return { ...diff(tags, pool, bans, before, bansBefore), version: workVersion };
    },
    /**
     * 字盒偷看一下（助手去找相近的牌）：搜尋框打上這個字、候選那幾張亮起來（照順序編號）。
     * 回傳 false＝字盒現在看不到（手機收著），不演。libRestore 收回原本的搜尋；使用者自己動過搜尋框就不收。
     */
    libFree: () => !libPeekTaken,
    libPeek(query, tags = []) {
      if (libPeekTaken) return false;
      const q = $("lib-q");
      const grid = $("lib-grid");
      const r = grid.getBoundingClientRect();
      if (!r.width || r.bottom < 0 || r.top > innerHeight) return false;
      if (!libPeekSaved) libPeekSaved = { query: ui.query };
      libPeekSaved.mine = String(query || "");
      q.value = libPeekSaved.mine;
      ui.query = libPeekSaved.mine.trim();
      q.closest(".lib-search").dataset.typing = ui.query ? "true" : "false";
      libBackToTop();
      renderLibrary();
      grid.querySelectorAll(".card.ai-cand").forEach(unmarkCand);
      // 候選照順序編號（牌角一個小號碼），一張接一張亮起來。
      tags.forEach((t, i) => {
        const n = libCardNode(t);
        if (!n) return;
        n.classList.add("ai-cand");
        n.dataset.aiCand = String(i + 1);
        n.style.setProperty("--ai-cand-i", String(i));
        n.append(el("span", { class: "ai-cand-glow", "aria-hidden": "true" }));
      });
      return true;
    },
    libRestore() {
      const saved = libPeekSaved;
      libPeekSaved = null;
      libPeekTaken = false;
      $("lib-grid").querySelectorAll(".card.ai-cand").forEach(unmarkCand);
      if (!saved) return;
      const q = $("lib-q");
      if (q.value !== saved.mine) return;
      q.value = saved.query;
      ui.query = saved.query;
      q.closest(".lib-search").dataset.typing = ui.query ? "true" : "false";
      libBackToTop();
      renderLibrary();
    },
    unpin(tags) {
      const removed = [];
      for (const t of tags) {
        if (!pool.has(t)) continue;
        unpin(t);
        if (!pool.has(t)) removed.push(t);
      }
      return { removed, total: countPool(pool), version: workVersion };
    },
    setWeight(tag, w) {
      const from = weights.get(tag) ?? 1;
      setWeight(tag, w);
      return { tag, from, to: weights.get(tag) ?? 1, version: workVersion };
    },
    setN(n) {
      const from = settings.n;
      const was = settings.n;
      setSettings({ n });
      renderGoBar();
      syncGoCount(was);
      return { from, to: settings.n, version: workVersion };
    },
    setHeatCell(cell, on) {
      const from = countOf("pose");
      const version = workVersion;
      const result = skelPicker.setHeatCell(cell, on);
      if (version === workVersion) return result;
      const to = countOf("pose");
      return { ...result, version: workVersion, change: { section: "pose", from: from.n, to: to.n, fromOffGroups: from.offGroups, toOffGroups: to.offGroups } };
    },
    setSectionCounts(map, restoreOffGroups = {}, restoreMemory = null) {
      const sections = GROUP_SECTIONS.filter((section) => Number.isInteger(map?.[section]));
      const before = sections.map(countOf);
      // 姿勢的尺度格記憶（選格整組、自由補亮暗）：撤回時一起還原，原本沒有的就拿掉
      // （GPT Sol 第十三輪審查：助手撤回張數後，選格記憶只剩最後那格）。
      const memoryBefore = { posePickKeys: settings.posePickKeys ?? null, poseHeatFreeOff: settings.poseHeatFreeOff ?? null };
      let { counts, offGroups } = settings;
      // 整份補丁都要留著（姿勢的尺度格記憶 poseHeatFreeOff、posePickKeys 也在裡面），不能只拿張數和格子
      // （2026-12-01 GPT Sol 第五輪審查：助手調 0 → 1 → 6 後四格全熄）。
      let extra = {};
      for (const section of sections) {
        // 跟面板一樣保留隨機候選，逐段沿用前一步的張數和選格（2026-11-30 GPT Astra 審查）。
        const stepped = stepPickerSkeleton({ ...settings, ...extra, counts, offGroups }, section, map[section]);
        ({ counts, offGroups, ...extra } = { ...extra, ...stepped });
        if (restoreOffGroups[section]) {
          // 復原只換這一步改過的段，別段後來換過的格子要留著。
          offGroups = [...offGroups.filter((key) => !key.startsWith(`${section}:`)), ...restoreOffGroups[section]];
        }
      }
      if (restoreMemory) {
        extra.posePickKeys = restoreMemory.posePickKeys ?? undefined;
        extra.poseHeatFreeOff = restoreMemory.poseHeatFreeOff ?? undefined;
      }
      setSettings({ ...extra, counts, offGroups });
      renderRules();
      const changes = sections.map((section, i) => {
        const from = before[i];
        const to = countOf(section);
        return { section, from: from.n, to: to.n, fromOffGroups: from.offGroups, toOffGroups: to.offGroups, fromLit: from.lit, toLit: to.lit, ...(section === "pose" ? { fromMemory: memoryBefore, toMemory: { posePickKeys: settings.posePickKeys ?? null, poseHeatFreeOff: settings.poseHeatFreeOff ?? null } } : {}) };
      });
      return { changes, version: workVersion };
    },
    async groups({ refresh = false } = {}) {
      const groups = (refresh ? null : cachedGroups()) ?? await loadGroups({ strict: true });
      return groups?.map((g) => {
        const pick = pickOf(settings, g.section);
        return { id: g.id, name: g.name, section: g.section, tags: [...(g.tags || [])], updatedAt: g.updatedAt, picked: pick.ids.includes(g.id), mode: pick.mode };
      }) ?? null;
    },
    setGroupPicks(section, ids, mode) {
      const from = pickOf(settings, section);
      const next = { ...(settings.groups || {}) };
      if (ids.length) next[section] = { ids: [...ids], mode: mode === "mix" ? "mix" : "whole" };
      else delete next[section];
      setSettings({ groups: next });
      renderRules();
      const to = pickOf(settings, section);
      return { section, from, to, version: workVersion };
    },
    // id、updatedAt：加進已經有的群組（add_to_card_group）；沒有就是新建。
    async saveGroup({ id, updatedAt, name, section, tags }) {
      const ok = [];
      const skipped = [];
      for (const t of tags) {
        const c = lib.byTag.get(t);
        if (!c) skipped.push({ tag: t, why: "not_found" });
        else if (c.item?.section !== section) skipped.push({ tag: t, why: "section" });
        else if (blockedOf(c) === "banned") skipped.push({ tag: t, why: "banned" });
        else ok.push(t);
      }
      const group = await saveGroup({ ...(id ? { id, updatedAt } : {}), name, section, tags: ok });
      const stored = new Set(group.tags);
      for (const tag of ok) if (!stored.has(tag)) skipped.push({ tag, why: "server" });
      return { group, skipped };
    },
    async draw({ n } = {}) {
      const requested = Number.isInteger(n) && n >= 1 ? Math.min(50, n) : settings.n;
      const made = (await drawBatch(false, { n: requested })) || [];
      return { requested, made: made.length, shotIds: made.map((s) => s.id), warnings: made.length < requested ? ["short"] : [] };
    },
    // 浮空小字盒（assistant-found.js）：牌用字盒同一個（點放進合成池、右鍵詳情、Delete 丟廢字簍、拖曳、偏好卡牌挑牌模式都一樣），
    // 放大預覽、跟著游標傾斜也一樣掛上。
    libCard(tag) {
      const c = lib?.byTag.get(tag);
      return c ? libCard(c) : null;
    },
    decorateCards(root) {
      attachPeek(root, ".card[data-tag]", peekInfo);
      attachTilt(root);
    },
    // 浮空小字盒（assistant-found.js）：每張牌的花色、小分類、在不在合成池。
    cardMeta(tag) {
      const c = lib?.byTag.get(tag);
      return c ? { tag, suit: c.suit, group: c.group, groupZh: c.groupZh || c.group, inPool: pool.has(tag), blocked: blockedOf(c) || null } : null;
    },
    // 推薦卡：聊天室裡用字盒同一個卡面（不能點、不能拖，只看）。詞庫沒有回 null。
    cardFace(tag) {
      const c = lib?.byTag.get(tag);
      return c && assets ? cardNode(c, assets, { tagName: "div" }) : null;
    },
    sections: GROUP_SECTIONS,
  };
}

function drawBatch(gen, { auto = false, n = null } = {}) {
  // 固定的生圖種子：一次多張、無限抽時每張都用這一顆（跟疊印台一樣）。以前之後每張往後加一，
  // 「固定」卻不固定，想用同一顆種子比較不同提示詞的人用不了。
  const fixedSeed = genSeed(null);
  // 自製牌的詞庫外字（這一檔分級擋掉的不算）：送出的提示詞一份，另外記一份給「換掉這張重抽」。
  // 照這張再印：同一個字只送一次（那張的 LoRA 觸發詞可能已經在牌裡、在帶來的字裡）。
  const recipe = recipeLive;
  const seen = recipe ? new Set([...pool].map(normTag)) : null;
  const trigger = recipe ? dropSeen(currentTriggerText(), seen) : currentTriggerText();
  const extras = recipe ? dropSeen(poolExtras(), seen) : poolExtras();
  // 那張的提示詞原樣送；現在選的 LoRA 有它沒寫到的觸發詞才補上（換了別的 LoRA 印）。
  const original = recipe ? exactOf(recipe) : "";
  const exact = original && insertTriggerAfterCast(original, dropSeen(currentTriggerText(), new Set(original.split(",").map(normTag))));
  // 原本整輪同步完成，途中設定不會被改。讓出畫面後仍用點下去那刻的同一份意圖。
  const intent = {
    auto,
    recipe,
    settings: recipe ? asPrinted(settings) : structuredClone(settings),
    pool: new Set([...pool].filter((t) => !isCustomTag(t))),
    bans: new Set([...bans, ...HARD_BANNED]),
    // 按下去那一刻的群組內容：排隊中別處改了群組，這一輪照舊。還沒讀到是 null（抽之前再讀一次）。
    groups: cachedGroups() ? structuredClone(cachedGroups()) : null,
    fixedSeed,
    autoAiFill: ui.autoAiFill && !recipe ? { on: true, count: ui.autoAiFillN, order: ui.autoAiFillOrder } : null,
    aiContext: typeof aiContextTags === "function" ? aiContextTags(pool, ratingOf(settings)) : [],
    shot: {
      width: settings.width, height: settings.height, rating: settings.rating,
      loras: structuredClone(currentLorasPayload()), ckpt: currentCkpt(), workflowId: currentWorkflowId(),
      sampling: currentSampling(), pose: currentPose(), trigger: joinTriggerParts([trigger, extras]),
      // 自製牌的詞庫外字另外記一份：成品「換掉這張重抽」照這張當時的接回去（不是現在合成池的）。
      extra: extras,
      // 按下去那一刻合成池的份量：這一輪的每一張都用這一份。
      // 照這張再印也照池子的順序：帶過來的就是那張原本的先後，順序不同畫出來也會不一樣。
      pinOrder: orderedPins || recipe ? [...pool] : null,
      weights: Object.fromEntries(weights),
      exact,
    },
  };
  // 只這一輪的張數（AI 助手「這次只抽 3 張」）：畫面上的「一次」不動。
  if (Number.isInteger(n) && n >= 1) intent.settings.n = Math.min(50, n);
  // 照這張再印：牌一樣、種子也固定，多印幾張都是同一張。
  if (recipe && fixedSeed != null) intent.settings.n = 1;
  // 無限抽有設張數：自己按的那一下從 0 算起；最後一輪只抽剩下的張數（設 10 張、一次 4 張：4、4、2）。
  if (gen && infinite) {
    if (!auto) loopSent = 0;
    if (ui.loopMax) intent.settings.n = Math.max(1, Math.min(intent.settings.n, ui.loopMax - loopSent));
  }
  const epoch = drawEpoch;
  // 連按仍各抽一輪，依序做；不能讓兩輪的同一個人、亂數與成品順序交錯。
  drawingRounds++;
  renderGoBar();
  const pending = drawQueue
    .then(() => epoch === drawEpoch ? drawBatchNow(gen, intent, epoch) : undefined)
    .finally(() => {
      drawingRounds--;
      renderGoBar();
    });
  drawQueue = pending.catch((err) => {
    console.error(err);
    toast(endLoop() ? "這一輪抽牌失敗，無限抽先停下了。請再試一次" : "這一輪抽牌失敗，請再試一次");
  });
  return pending;
}

/** 這一輪沒送東西去印：佇列不會再叫下一輪，無限抽的開關也要關，不然看起來還開著、其實停了。回傳剛剛是不是開著。 */
function endLoop() {
  const was = infinite;
  infinite = false;
  looping = false;
  renderGoBar();
  return was;
}

async function drawBatchNow(gen, intent, epoch) {
  stopAsked = false;
  // 勾了群組、清單卻還沒讀到（伺服器慢、斷線）：先讀一次；讀不到就不抽 ——
  // 不然這一輪靜靜變成沒勾群組的普通抽牌，看不出來。勾選照留。
  // 讀過了但有點舊（半分鐘以上，例如剛在手機或卡冊改過）也重讀一次：不然這一輪照舊的群組抽。
  if (intent.settings.groups) {
    const got = intent.groups ? await freshGroups(30_000) : await loadGroups();
    if (!got) {
      toast(endLoop()
        ? "群組清單讀不到：勾了群組的這一輪先不抽，無限抽也先停下。確認伺服器開著再試一次。"
        : "群組清單讀不到：勾了群組的這一輪先不抽。確認伺服器開著再試一次。");
      return;
    }
    intent.groups = structuredClone(got);
  }
  // 補相關牌（更多規則）：合成池的牌在 Danbooru 上常一起出現、夠相關的牌，照相關度排好，這一輪每張共用。
  // 引擎照順序試、過規則的補到「最多幾張」為止。讀不到關聯（沒有關聯檔、連不上）：照常抽，不補。
  // 關著：不問伺服器、不帶任何東西給引擎（抽法跟原本一模一樣）。
  if (intent.settings.relatedFill?.on && intent.pool.size && !intent.relatedTags) {
    const got = await pickRelated([...intent.pool], { dots: intent.settings.relatedFill.dots, ctx: relatedContext(), exclude: [...intent.bans] }).catch(() => []);
    if (epoch !== drawEpoch) return;
    intent.relatedTags = got.map((it) => it.tag);
  }
  haptic(gen ? 18 : 12);
  // 先讓按下去的樣子（墨暈、按鈕壓下、「抽牌中」）畫出來再抽：抽一張在慢手機上要 300ms 以上，
  // 以前整段跟點擊在同一個任務裡，畫面要等抽完才動，像沒按到。無限抽自己接的那幾輪不用等。
  if (!intent.auto) await new Promise((resolve) => afterPaint(resolve));
  if (epoch !== drawEpoch) return;
  const n = intent.settings.n;
  const groupUsable = (t) => !groupCardBlocked(t, intent.settings);
  let first = null;
  let firstByAi = null; // 「同一個人」：第一張裡 AI 補的長相，帶到後面幾張還是算 AI 補的
  // 同一個人＋整組一起：第 2 張起沿用第 1 張挑中的長相群組（不然可能 A 的髮色配 B 的妝容）。
  let firstGroupIds = null;
  let aiFillEnabled = !!intent.autoAiFill?.on;
  const aiFillCount = Math.max(1, Math.min(50, Number(intent.autoAiFill?.count) || 15));
  const aiFillOrder = intent.autoAiFill?.order === "engine" ? "engine" : "ai";
  const { mode: aiPrefMode, style: aiPrefStyle, section: aiPrefSection, quality: aiPrefQuality, freeRatingFull: aiPrefFreeFull } = aiFillPrefs();
  const aiSkipSet = aiFillEnabled ? new Set(readAiSkip()) : null;
  const mainAvoidMutex = new Set(["sex_act", "place", "onepiece", "top", "activity", "body_pose", "job"]);
  const isMainAvoidTag = (t) => mainAvoidMutex.has(lib?.byTag?.get?.(t)?.item?.mutex || "");
  // 每一輪都送整批的記憶（scene_plan.py、reroll_policy.py），連抽比較不會一直補到同樣的牌。
  // 伺服器設成 V6.5 時，「AI 先」又只補 5 張要照舊（實測 V6 重複反而多一點）：另外附上舊的避重清單。
  const aiFillV6 = aiFillOrder === "engine" || aiFillCount >= 8;
  // 抽角色＋AI 先：補牌時還不知道會抽到誰，髮色、瞳色這些長相留給角色自己帶（引擎抽牌也是這條規則）。
  // 以前先補了棕髮、再抽到白髮的角色，兩個一起寫進提示詞。自己釘的長相照留。
  const lookBans = aiFillEnabled && aiFillOrder === "ai" && intent.settings.drawCharacter
    ? lex.data.tags.filter((it) => bringsCharacterLook(lex, it)).map((it) => it.tag)
    : [];
  const batchAiMain = [];
  const batchAiSide = [];
  const pushBatchAvoid = (added, withCharacter = false) => {
    // 有角色時長相跟著角色走，不算重複：不然上一個角色黑髮，這個角色真正的黑髮就被避開。
    const seen = withCharacter ? added.filter((t) => !bringsCharacterLook(lex, lex.byTag.get(t))) : added;
    // 記三批：只記兩批的話，隔到第三張很多牌又一起回來。
    recentAiFill = [...new Set([...seen, ...recentAiFill])].slice(0, Math.max(40, aiFillCount * 3));
    recentAiScenes = rememberAiScene(recentAiScenes, added);
    const mains = [];
    const sides = [];
    for (const t of added) {
      if (isMainAvoidTag(t)) mains.push(t);
      else if (sides.length < 8) sides.push(t);
    }
    if (mains.length) {
      batchAiMain.unshift(...mains);
      const uniqM = [...new Set(batchAiMain)].slice(0, 10);
      batchAiMain.length = 0;
      batchAiMain.push(...uniqM);
    }
    if (sides.length) {
      batchAiSide.unshift(...sides);
      const uniqS = [...new Set(batchAiSide)].slice(0, 12);
      batchAiSide.length = 0;
      batchAiSide.push(...uniqS);
    }
    const prevMain = recentAutoAiAvoid.filter(isMainAvoidTag);
    const prevSide = recentAutoAiAvoid.filter((t) => !isMainAvoidTag(t));
    recentAutoAiAvoid = [
      ...[...new Set([...mains, ...prevMain])].slice(0, 10),
      ...[...new Set([...sides, ...prevSide])].slice(0, 12),
    ];
  };
  // 補牌沒回應、出錯：這一輪剩下的照常抽，不要每張都再等一次；連著抽時一分鐘最多說一次。
  const skipAiFill = (text) => {
    if (epoch !== drawEpoch) return null;
    aiFillEnabled = false;
    if (Date.now() - aiFillToldAt > 60000) {
      aiFillToldAt = Date.now();
      toast(text);
    }
    return null;
  };
  const fetchAiSuggestions = async (queryTags, bannedSet, { eraOverride = null, aiSeed, cast = intent.settings, groupBans = [] }) => {
    const rNow = ratingOf(intent.settings);
    const aiRatingNow = intent.settings.ratingFree ? "free" : rNow;
    const aiHeat = aiHeatOf(lex, intent.settings, queryTags, aiSeed);
    const eraNow = eraOverride || aiEraOf(lex, intent.settings, queryTags, aiSeed);
    const avoidMainNow = [...new Set([...batchAiMain, ...recentAutoAiAvoid.filter(isMainAvoidTag)])].slice(0, 10);
    const avoidSideNow = [...new Set([...batchAiSide, ...recentAutoAiAvoid.filter((t) => !isMainAvoidTag(t))])].slice(0, 12);
    const avoidNow = [...avoidMainNow, ...avoidSideNow];
    const fullQueryTags = intent.aiContext?.length ? [...new Set([...queryTags, ...intent.aiContext])] : queryTags;
    const wait = (aiFillWait = new AbortController());
    const timer = setTimeout(() => wait.abort(), AI_FILL_WAIT_MS);
    try {
      const resp = await fetch("/api/complete", {
        method: "POST",
        signal: wait.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tags: fullQueryTags,
          heat: aiHeat.heat,
          ...(aiHeat.heatFlags ? { heatFlags: aiHeat.heatFlags } : {}),
          ...(aiHeat.heatCap ? { heatCap: aiHeat.heatCap } : {}),
          need: aiHeat.need,
          rating: aiRatingNow,
          ...(intent.settings.ratingFree ? { pickedRating: ratingOf({ ...intent.settings, ratingFree: false }), ...(aiPrefFreeFull ? { pickedFull: true } : {}) } : {}),
          era: eraNow,
          section: aiPrefSection,
          mode: aiPrefMode,
          style: aiPrefStyle,
          quality: aiPrefQuality,
          chain: true,
          keepMutex: intent.settings.pinMutex === false,
          companions: intent.settings.pinCompanions !== false,
          eraMix: !!intent.settings.eraMix,
          seed: aiSeed,
          temperature: 1.18,
          avoid: recentAiFill,
          ...(aiFillV6 ? {} : { avoidV65: avoidNow }),
          sceneHistory: recentAiScenes,
          // 避開重複（V7.3）：開關開著才送，AI 先、引擎先一樣；每張重讀，切換從下一張生效。
          ...(avoidRepeats() ? { handHistory: readHandHistory() } : {}),
          // 引擎先才送（池子空的也送空的）：伺服器靠它分出哪些是使用者的牌、哪些是引擎抽的。
          ...(aiFillOrder === "engine" ? { focusTags: [...intent.pool] } : {}),
          reroll: true,
          targetCount: aiFillCount,
          limit: Math.min(50, Math.max(aiFillCount + 4, 12)),
          exclude: [...new Set([...bannedSet, ...aiSkipSet, ...lookBans, ...aiHeat.exclude, ...castExclude(lex, cast, queryTags), ...groupBans])],
        }),
      });
      if (epoch !== drawEpoch) return null;
      if (!resp.ok) return skipAiFill("AI補牌這次出錯了，先照常抽牌");
      const json = await resp.json();
      if (json.available === false) {
        aiFillEnabled = false;
        toast(json.reason === "numpy" ? "AI補牌還在準備，這次先照常抽牌" : json.reason === "numpy_failed" ? "AI補牌缺少 NumPy，先照常抽牌" : "找不到本機補牌模型，改由規則引擎照常抽牌");
        return null;
      }
      return { items: Array.isArray(json.items) ? json.items : [], rNow };
    } catch {
      return skipAiFill("AI補牌沒有回應，先照常抽牌");
    } finally {
      clearTimeout(timer);
      if (aiFillWait === wait) aiFillWait = null;
    }
  };
  const made = [];
  let workStart = performance.now();
  for (let i = 0; i < n; i++) {
    if (epoch !== drawEpoch) break;
    let pins = new Set(intent.pool);
    let banned = new Set(intent.bans);
    const byAi = new Map(); // AI 補的牌 → 來歷（ai；它附帶的是 implies），記到成品上
    if (intent.settings.samePerson && first) {
      for (const t of identityPins(lex, first)) {
        if (!pins.has(t) && firstByAi?.has(t)) byAi.set(t, firstByAi.get(t));
        pins.add(t);
      }
      for (const t of identityBans(lex, first)) if (!pins.has(t)) banned.add(t);
    }
    const seed = randomSeed();
    const aiSeed = ((seed ^ Math.imul(i + 1, 2654435761)) >>> 0) || 1;
    const keepGroups = intent.settings.samePerson && firstGroupIds?.feature ? { feature: firstGroupIds.feature } : null;
    // usable：整組一起時，跳過在這份設定下一張都抽不到的組（不然那一段靜靜變回一般抽法）。
    const grouped = withGroupPools(withFavChars(intent.settings), intent.groups, seed, { keep: keepGroups, usable: groupUsable });
    // 模式 1（AI先）：先以骨架推演連貫劇本當暫時釘選，再交給規則引擎補齊剩餘張數。
    if (aiFillEnabled && aiFillOrder === "ai") {
      const anchorSnapshot = new Set(pins);
      const queryTags = [...pins].filter((t) => !isCustomTag(t));
      // 勾了群組的那幾段不讓 AI 補，留給引擎照群組抽：AI 補的牌算釘選，佔滿那一格，群組的牌就放不進去。
      // 那一段設成 0 張時引擎本來就不抽，照舊讓 AI 補。
      const groupBans = grouped.groupPools
        ? lex.data.tags.filter((it) => grouped.groupPools[it.section]?.length && grouped.counts?.[it.section] > 0).map((it) => it.tag)
        : [];
      const gotAi = await fetchAiSuggestions(queryTags, banned, { aiSeed, groupBans });
      if (epoch !== drawEpoch) break;
      if (gotAi?.items?.length) {
        const addedThisShot = [];
        for (const it of gotAi.items) {
          const card = lib.byTag.get(it.tag);
          if (!card || pins.has(it.tag) || banned.has(it.tag) || aiSkipSet.has(it.tag)) continue;
          if (ratingBlocked(card.item, gotAi.rNow)) continue;
          const next = applyPin(lex, pins, banned, it.tag, pinOpts());
          if ([...anchorSnapshot].some((t) => !next.pinned.has(t))) continue;
          for (const t of next.pinned) if (!pins.has(t)) byAi.set(t, t === it.tag ? "ai" : "implies");
          pins = next.pinned;
          banned = next.userBanned;
          addedThisShot.push(it.tag);
          if (addedThisShot.length >= aiFillCount) break;
        }
        if (addedThisShot.length) {
          pushBatchAvoid(addedThisShot);
          // 整手牌記憶：開關關著也記，打開就接得上。
          rememberHand(addedThisShot);
        }
      }
    }
    const drawSettings = intent.relatedTags?.length ? { ...grouped, relatedFill: { ...grouped.relatedFill, tags: intent.relatedTags } } : grouped;
    // 背景執行緒抽（draw-pool.js）：抽的時候畫面照常動、按得到。抽不了才在這邊抽（結果一樣）。
    // ifReady：背景執行緒的詞庫還沒建好（慢手機剛開頁）就直接在這邊抽，不乾等。
    const viaWorker = hasDrawWorker() ? await drawInWorker({ settings: drawSettings, pins, banned, seeds: [seed], trace: true, ifReady: true }) : null;
    if (epoch !== drawEpoch) break;
    const drawn = viaWorker?.[0] || drawWithSeed(lex, drawSettings, pins, banned, seed, { trace: true });
    if (intent.recipe) keepOnly(drawn, pins);
    // 模式 2（引擎先）：先由規則引擎隨機開牌，再把這張抽出的牌交給本地 AI 圓場補細節（沿用引擎剛挑的時代）。
    if (aiFillEnabled && aiFillOrder === "engine" && drawn?.sections) {
      const drawnSet = new Set();
      for (const sec of SECTION_ORDER) {
        for (const t of drawn.sections[sec] || []) if (lib.byTag.has(t)) drawnSet.add(t);
      }
      const queryTags = [...drawnSet].filter((t) => !isCustomTag(t));
      const eraForAi = drawn.era && drawn.era !== "mixed" ? drawn.era : null;
      // 人物已經抽好了：照這張實際有誰來擋，不看設定（兩個都開、這張只有女生，就不補男生的牌）。
      const gotAi = await fetchAiSuggestions(queryTags, banned, { eraOverride: eraForAi, aiSeed, cast: castOf(lex, queryTags) || intent.settings });
      if (epoch !== drawEpoch) break;
      if (gotAi?.items?.length) {
        let curSet = new Set(drawnSet);
        let curBan = new Set(banned);
        const addedThisShot = [];
        const picked = []; // AI 挑的，不含附帶的牌：整手牌記憶跟 AI 先記一樣的東西
        for (const it of gotAi.items) {
          const card = lib.byTag.get(it.tag);
          if (!card || curSet.has(it.tag) || curBan.has(it.tag) || aiSkipSet.has(it.tag)) continue;
          if (ratingBlocked(card.item, gotAi.rNow)) continue;
          const next = applyPin(lex, curSet, curBan, it.tag, pinOpts());
          if ([...drawnSet].some((t) => !next.pinned.has(t))) continue;
          for (const nt of next.pinned) {
            if (curSet.has(nt)) continue;
            const nc = lib.byTag.get(nt);
            if (!nc) continue;
            const sec = nc.item.section || "env";
            if (!Array.isArray(drawn.sections[sec])) drawn.sections[sec] = [];
            if (!drawn.sections[sec].includes(nt)) drawn.sections[sec].push(nt);
            const from = nt === it.tag ? "ai" : "implies";
            byAi.set(nt, from);
            if (Array.isArray(drawn.trace?.kept)) drawn.trace.kept.push({ tag: nt, source: from });
            addedThisShot.push(nt);
          }
          curSet = next.pinned;
          curBan = next.userBanned;
          picked.push(it.tag);
          if (addedThisShot.length >= aiFillCount) break;
        }
        if (addedThisShot.length) {
          const orderedPos = [];
          const seenPos = new Set();
          for (const sec of ["subject", "nsfw", "feature", "clothing", "pose", "env", "style", "quality"]) {
            for (const t of drawn.sections[sec] || []) {
              if (!seenPos.has(t)) {
                seenPos.add(t);
                orderedPos.push(t);
              }
            }
          }
          for (const raw of String(drawn.positive || "").split(",").map((s) => s.trim()).filter(Boolean)) {
            if (!seenPos.has(raw)) {
              seenPos.add(raw);
              orderedPos.push(raw);
            }
          }
          drawn.positive = orderedPos.join(", ");
          drawn.shownHeat = maxShownHeat(drawn.shownHeat ?? null, shownHeatOfPrompt(lex, addedThisShot.join(", "), heatSubsOf(drawSettings, "tease")));
          pushBatchAvoid(addedThisShot, [...drawnSet].some((t) => isCharacter(lex.byTag.get(t))));
          rememberHand(picked);
        }
      }
    }
    if (drawn.positive && String(drawn.positive).trim()) {
      if (!first) {
        first = drawn.positive;
        firstByAi = byAi;
        firstGroupIds = drawSettings.groupIds || null;
      }
      // 抽牌種子每張隨機；固定的生圖種子跟這輪其他設定一起保存。
      made.push(makeShot(drawn, intent.fixedSeed ?? seed, intent.pool, intent.shot, drawSettings, byAi));
    }
    if (i + 1 < n && performance.now() - workStart >= 8) {
      // 前景等一格，背景用 task；等的途中切到背景也有保底，不掛在 rAF 上。
      await new Promise((resolve) => {
        if (document.hidden) return setTimeout(resolve, 0);
        let finished = false, frame = 0, fallback = 0;
        const done = () => {
          if (finished) return;
          finished = true;
          cancelAnimationFrame(frame);
          clearTimeout(fallback);
          resolve();
        };
        frame = requestAnimationFrame(done);
        fallback = setTimeout(done, 50);
      });
      workStart = performance.now();
    }
  }
  // 固定種子：提示詞、種子、模型都一樣的組合，ComfyUI 會印出一模一樣的圖。印過（排著、在印、印好）的不再送，
  // 這一輪裡自己重複的也只留一張。無限抽一整輪都是重複就停下 —— 合成池的牌把位子佔滿、引擎沒得抽時，
  // 不然會一直重印同一張。隨機種子不會撞；「同種子重印」是自己按的，照送。
  // 照這張再印的第一張一定送：原來那張多半還掛在牆上，這時說「跟印過的一模一樣，沒有再送」就按了沒反應。
  const reprint = gen && intent.recipe && !intent.recipe.sent;
  if (reprint) intent.recipe.sent = true;
  if (gen && intent.fixedSeed != null && made.length && !reprint) {
    const printed = new Set(shots.filter((s) => PRINTED.has(s.status)).map(printKey));
    const kept = made.filter((s) => {
      const k = printKey(s);
      if (printed.has(k)) return false;
      printed.add(k);
      return true;
    });
    const repeats = made.length - kept.length;
    made.splice(0, made.length, ...kept);
    if (!made.length) {
      if (epoch !== drawEpoch) return;
      // 什麼都沒送，佇列不會再叫下一輪：無限抽的開關也關掉，不要看起來還開著。
      const looped = infinite;
      infinite = false;
      if (!intent.auto) refuse(document.activeElement?.closest?.("button") || $("go-bar"));
      toast(looped
        ? "固定種子下抽不出新的組合，無限抽先停下：換幾張牌，或把種子改回隨機"
        : "這幾張跟印過的一模一樣（固定種子），沒有再送：換幾張牌，或把種子改回隨機");
      renderGoBar();
      return;
    }
    if (repeats && !intent.auto) toast(`略過 ${repeats} 張：跟印過的一模一樣（固定種子）`);
  }
  shots.unshift(...made.slice().reverse());
  // 卡冊的使用次數：每張新成品用了哪些牌。要在存成品之前記 —— 第一次會從存檔補算舊的，
  // 先存的話剛抽的這批會被算兩次。
  noteUses(made);
  if (!made.length) {
    if (epoch !== drawEpoch) return;
    refuse(document.activeElement?.closest?.("button") || $("go-bar"));
    toast(gen && endLoop()
      ? "這一輪抽不出東西，無限抽先停下：合成池的字可能互相卡住，換一兩張試試"
      : "這一輪抽不出東西：合成池的字可能互相卡住，換一兩張試試");
    return made;
  }
  lastBatch = { ids: made.map((s) => s.id), at: Date.now() };
  sfx.deal(made.length > 1 ? made.length + 3 : 5);
  if (gen && epoch === drawEpoch) setTimeout(() => sfx.roll(), 160);
  const wall = $("wall");
  const fresh = made.slice().reverse().map((shot) => [shot, shotNode(shot, true, { printing: gen })]);
  // 舊的成品讓位：從原來的格子滑到新位置（跟同種子重印同一個 flip），不是一格跳過去。
  wallFlip(() => {
    for (const [, node] of fresh) wall.prepend(node);
  });
  for (const [shot, node] of fresh) {
    // 一次抽很多張：由上往下一張接一張落下（像一疊印好的紙依序攤開），不要全部同一瞬間冒出來。
    // 前八張錯開，後面的跟第八張一起，整段不會拖太久。
    const v = made.indexOf(shot);
    enter(node, { delay: Math.min(v, 8) * (DUR.micro / 3) });
  }
  syncWallEmpty(true);
  trimWall();
  S.saveShots(shots);
  // 一次抽超過 80 張時，最舊的幾張剛做好就被 trimWall 裁掉了：只送還在牆上的。
  if (gen && epoch === drawEpoch) {
    // 先記張數再排進佇列：排進去就會重畫狀態字，那時「無限抽 4 / 10」才對得上。
    if (infinite) loopSent += made.length;
    // 一次按只讓第一張帶著：後面的跟著它的結果走，不用每張都去開一次引擎。
    if (!intent.auto) made[0]._byHand = true;
    for (const shot of made) if (shots.includes(shot)) generator.enqueue(shot, { auto: intent.auto });
    // 排進去之後算印過的那一堆：超過 80 張就裁掉最舊的（在跑的不裁）。
    trimWall();
    // 排進佇列之後再存一次：存檔才知道它們還排著（去別頁晃一下回來接著印）。
    S.saveShots(shots);
  }
  renderGoBar();
  // 電腦：成品牆本來就在畫面上，只是確保標題看得到。手機：牆在第三屏，「最近」只會把標題帶到畫面最底下、
  // 新的那張幾乎整張在畫面外（實測只露 86px）—— 改成把「成品」捲到最上面，新的那張整張落在眼前。
  const narrow = matchMedia("(max-width: 40rem)").matches;
  // 無限抽自己接著抽的那幾輪（intent.auto）不捲：人可能正在搜尋、調規則、看舊圖，每一輪都被拉回成品太煩（進度照樣在抽牌列、浮動列上）。
  if (!intent.auto) document.getElementById("wall-head").scrollIntoView({ block: narrow ? "start" : "nearest", behavior: reducedMotion() ? "instant" : "smooth" });
  // 抽牌的主秀：手動按的那一下，合成池的牌和引擎補的牌一張張飛進最上面那一格。
  if (!narrow && !intent.auto && epoch === drawEpoch) {
    const top = fresh.find(([s]) => s === made[0]);
    // 新的那張整個在偏好卡牌托盤後面時，浮出「抽好了・看看」：畫面不自己捲（捲了，手指下的按鈕會換成別顆，連按就按錯）。
    // 牌全部飛進去才說。要生圖的不說：等印好了再說一次就好。
    const told = () => { if (!gen) noteDrawn(made); };
    if (!top || !dealInto(top[0], top[1], told)) told();
  }
  // 回傳這一輪的成品：AI 助手要回報實際抽到幾張、哪幾張（手動按的沒人接，照舊）。
  return made;
}

/**
 * 發牌進成品格（電腦、手動按的時候）：你放的牌從合成池起飛，引擎補的牌從字盒那一張起飛
 * （字盒裡看不到的，從合成池中間浮出來），一張接一張畫弧線飛進那一格、縮小沉進去；
 * 最後一張落地時，那一格由內往外暈開一圈墨光、輕輕一沉。無限抽自動接的那幾輪不演（看膩），
 * 手機不演（牆在第三屏，起飛的地方看不到），減少動態不演。
 * 有演就回傳 true，最後一張落地時叫 done。
 */
function dealInto(shot, node, done = () => {}) {
  if (reducedMotion() || document.hidden) return;
  const frame = node.querySelector(".shot-frame");
  const well = $("pool-well");
  if (!frame || !well) return;
  const onScreen = (r) => r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  const fr = frame.getBoundingClientRect();
  if (!onScreen(fr)) return;
  const wr = well.getBoundingClientRect();
  const sources = [];
  // 你放的：合成池裡看得到的那幾張（最多六張）。
  for (const n of well.querySelectorAll(".card[data-tag]")) {
    if (sources.length >= 6) break;
    const r = n.getBoundingClientRect();
    if (onScreen(r)) sources.push({ ghost: cloneCard(n), from: { left: r.left, top: r.top, width: r.width, height: r.height } });
  }
  // 引擎補的：每種花色挑一張（最多六張）；字盒裡看得到就從那張起飛，不然從合成池中間浮出來。
  const seenSuit = new Set();
  for (const d of shot.drawn) {
    if (sources.length >= 12) break;
    const card = lib.byTag.get(d.tag);
    if (!card || seenSuit.has(card.suit)) continue;
    seenSuit.add(card.suit);
    const lib0 = libCardNode(d.tag);
    const lr = lib0 && lib0.getBoundingClientRect();
    if (lr && onScreen(lr)) {
      sources.push({ ghost: cloneCard(lib0), from: { left: lr.left, top: lr.top, width: lr.width, height: lr.height } });
    } else if (onScreen(wr)) {
      const w = 72;
      sources.push({ ghost: cardNode(card, assets, { tagName: "div" }), from: { left: wr.left + wr.width / 2 - w / 2 + (Math.random() - 0.5) * 120, top: wr.top + wr.height / 2 - w * 0.73, width: w }, born: true });
    }
  }
  if (!sources.length) return;
  const gap = DUR.micro / 2.5;
  let landed = 0;
  sources.forEach((s, i) => {
    s.ghost.classList.add("deal-ghost");
    flight(s.ghost, s.from, () => frame, {
      delay: i * gap,
      arc: 70 + (i % 3) * 18,
      tilt: (i % 2 ? 1 : -1) * (6 + (i % 4)),
      startScale: s.born ? 0.55 : 1,
      endScale: 0.22,
      endOpacity: 0,
      scaleLate: 0.35,
      zIndex: 92,
      onLand: () => {
        landed++;
        if (landed !== sources.length) return;
        settleFrame(frame);
        done();
      },
    });
  });
  return true;
}

/** 最後一張牌沉進去：成品格由內往外暈開一圈墨光、輕輕一沉。 */
function settleFrame(frame) {
  if (!frame.isConnected) return;
  frame.classList.remove("is-dealt");
  void frame.offsetWidth;
  frame.classList.add("is-dealt");
  frame.addEventListener("animationend", () => frame.classList.remove("is-dealt"), { once: true });
}

/** 卡冊（book.html）的使用次數：一張新成品＝它用到的每張牌各一次。 */
function noteUses(list) {
  if (!list.length) return;
  recordUses(
    list.map((s) => ({ tags: [...s.mine, ...s.drawn.map((d) => d.tag)], mine: s.mine })),
    (t) => lib.byTag.has(t)
  );
}

// 已經送去印的（排著、在印、印好）：固定種子時拿來比對，同樣的組合不再送。
const PRINTED = new Set(["queued", "running", "done"]);
/** 決定一張圖長什麼樣的全部東西：這些都一樣，印出來就一模一樣。 */
function printKey(s) {
  return JSON.stringify([s.positive, s.seed, s.rating, s.width, s.height, s.ckpt, s.loras, s.workflowId, s.sampling, s.pose]);
}

function makeShot(drawn, seed, poolAtDraw, snapshot = null, groupInfo = null, byAi = null) {
  // 角色群組由引擎照種子挑組（drawn.characterGroup），跟其他段的群組名一起記在成品上
  const groupNames = drawn.characterGroup?.length ? { ...(groupInfo?.groupNames || {}), character: drawn.characterGroup } : groupInfo?.groupNames;
  const source = new Map(((drawn.trace && drawn.trace.kept) || []).map((k) => [k.tag, k.source]));
  const inPos = new Set(String(drawn.positive).split(",").map((s) => s.trim()));
  const mine = [];
  const got = [];
  for (const sec of SECTION_ORDER) {
    for (const t of drawn.sections[sec] || []) {
      if (!lib.byTag.has(t)) continue;
      if (poolAtDraw.has(t)) mine.push(t);
      else got.push({ tag: t, src: byAi?.get(t) || source.get(t) || "random" });
    }
  }
  const missing = [...poolAtDraw].filter((t) => !inPos.has(t));
  const trigger = snapshot?.trigger ?? currentTriggerText();
  // Only explicitly reordered pins move. Never add filtered tags back or move random slots.
  let prompt = drawn.positive;
  if (snapshot?.pinOrder) {
    const ordered = [...new Set(snapshot.pinOrder)].filter(tag => inPos.has(tag));
    const movable = new Set(ordered);
    let i = 0;
    prompt = prompt.split(",").map(s => movable.delete(s.trim()) ? ordered[i++] : s.trim()).join(", ");
    mine.sort((a, b) => ordered.indexOf(a) - ordered.indexOf(b));
  }
  const positive = snapshot?.exact || insertTriggerAfterCast(weightPositive(prompt, snapshot?.weights), trigger);
  return {
    id: "s" + shotSeq++,
    seed,
    positive,
    mine,
    // 這張圖裡你選的牌調過的份量（成品上的小牌也標數字）。
    weights: Object.fromEntries(Object.entries(snapshot?.weights || {}).filter(([t]) => mine.includes(t))),
    drawn: got,
    missing,
    era: drawn.era,
    heat: drawn.heat,
    // 成品實際的尺度（照送出的姿勢牌算，engine.js shownHeatOf）；null＝沒有任何尺度姿勢，不顯示。
    // 引擎算的（知道勾的小分類、群組）為主；觸發詞裡如果有姿勢牌另外算，取高的。
    // 後加的字照這張抽的時候的設定算（批次中途改了設定也不變，groupInfo 是抽牌那份設定）。
    shownHeat: maxShownHeat(drawn.shownHeat ?? null, trigger ? shownHeatOfPrompt(lex, trigger, heatSubsOf(groupInfo || settings, "tease")) : null),
    width: snapshot?.width ?? settings.width,
    height: snapshot?.height ?? settings.height,
    rating: snapshot?.rating ?? settings.rating,
    loras: snapshot?.loras ?? currentLorasPayload(),
    ckpt: snapshot?.ckpt ?? currentCkpt(),
    workflowId: snapshot?.workflowId ?? currentWorkflowId(),
    sampling: snapshot?.sampling ?? currentSampling(),
    pose: snapshot ? snapshot.pose ?? null : currentPose(),
    ...(snapshot?.extra ? { extra: snapshot.extra } : {}),
    ...(snapshot?.exact ? { keepPrompt: true } : {}),
    status: "drawn",
    note: "",
    image: null,
    at: new Date().toISOString(),
    // 這張用了哪些群組：當時的名字（事後改名、刪掉也照舊）和 id（換掉一張重抽時照這幾組）。
    ...(groupNames && Object.keys(groupNames).length ? { groups: groupNames, groupIds: groupInfo?.groupIds } : {}),
  };
}

function trimWall() {
  // 裁哪幾張見 wall-trim.js：只抽牌的和印過的各算各的 80 張，在跑的不裁。
  const drop = pickTrim(shots, S.SHOT_MAX);
  if (!drop.length) return;
  const gone = new Set(drop);
  for (let i = shots.length - 1; i >= 0; i--) if (gone.has(shots[i])) shots.splice(i, 1);
  for (const s of drop) hiresRun.cancel(s);
  for (const s of drop) document.querySelector(`.shot[data-id="${s.id}"]`)?.remove();
  generator.drop(new Set(drop.map((s) => s.id)));
  // 印好的被拿下：以前悄悄不見。這一頁第一次說一聲（無限抽每張都說會洗版），圖在作品冊的日誌裡都還在。
  if (!trimToldOnce && drop.some((s) => s.status === "done")) {
    trimToldOnce = true;
    toast(`成品牆最多 ${S.SHOT_MAX} 張：最舊的先拿下，作品冊的日誌裡都還在`, { later: true });
  }
}
let trimToldOnce = false;

/* ================= 成品牆 ================= */

/** 每排幾張套到牆上（瀑布流的欄數）。換的時候每張從舊位置、舊大小滑過去（wall-masonry.js）。 */
function applyWallCols(animate) {
  const wall = $("wall");
  const cols = WALL_COLS.includes(String(ui.wallCols)) ? String(ui.wallCols) : "auto";
  if (cols === "auto") delete wall.dataset.cols;
  else wall.dataset.cols = cols;
  if (animate) wallLayout().animate();
  else wallLayout().now();
}

// 成品牆的瀑布流：照每張的長寬比疊進最矮的那一欄（照 obscura 的底片庫）。
let masonry = null;
function wallLayout() {
  return (masonry ||= mountMasonry($("wall"), {
    cols: () => (WALL_COLS.includes(String(ui.wallCols)) ? String(ui.wallCols) : "auto"),
    minCol: () => (matchMedia("(max-width: 40rem)").matches ? 150 : 240),
    gap: () => (matchMedia("(max-width: 40rem)").matches ? 10 : 14),
  }));
}

/** 改牆上有哪幾張（放進新的、撤下、復原）：舊的從原來的位置滑到新位置。 */
function wallFlip(mutate) {
  flip($("wall"), () => {
    mutate();
    wallLayout().now();
  });
}

function syncWallEmpty(hasShots) {
  const empty = $("wall-empty");
  // 「還沒有成品」那一列收起來時淡出（殘影），跟第一張成品淡進來疊在一起，不是一格不見；再出現時淡進來。
  if (empty.hidden !== hasShots && typeof ghostOut === "function") {
    if (hasShots) {
      const ghost = ghostOut(empty.parentElement, ":scope > #wall-empty");
      empty.hidden = true;
      ghost.done();
    } else {
      empty.hidden = false;
      swapIn(empty, `empty:${Date.now()}`, { firstToo: true });
    }
  }
  empty.hidden = hasShots;
  const state = hasShots ? "true" : "false";
  const head = $("wall-head");
  if (head.dataset.hasShots !== state) {
    const was = head.dataset.hasShots;
    head.dataset.hasShots = state;
    // 第一張成品來了：標題列右邊的說明和「每排幾張」淡進來，不是跟著一格冒出來。
    if (was === "false" && hasShots && typeof ghostOut === "function" && !reducedMotion())
      for (const n of head.querySelectorAll(":scope > p, :scope > .wall-tools")) n.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: DUR.medium, delay: DUR.micro, easing: css(CURVE.out), fill: "backwards" });
  }
}

function renderWall() {
  const tools = $("wall-tools");
  const cols = WALL_COLS.includes(String(ui.wallCols)) ? String(ui.wallCols) : "auto";
  const colsSel = el(
    "select",
    { class: "select wall-cols", "aria-label": "每排幾張", title: "每排幾張：圖小一點一次看得多，大一點看得清楚" },
    WALL_COLS.map((v) => el("option", { value: v }, v === "auto" ? "每排自動" : `每排 ${v} 張`))
  );
  colsSel.value = cols;
  colsSel.addEventListener("change", () => {
    ui.wallCols = colsSel.value;
    saveUi();
    applyWallCols(true);
  });
  // 「全部展開／收起」拿掉了：有圖的成品，牌改在成品詳情視窗裡看（牆不會被撐開）；只抽牌的那張本來就攤著。
  // 左邊是印的時候的「印製中…／停」（renderWallBusy）。
  wallBusy ||= el("span", { class: "wall-busy", id: "wall-busy" });
  tools.replaceChildren(wallBusy, colsSel);
  applyWallCols(false);
  const wall = $("wall");
  wall.replaceChildren(...shots.map((s) => shotNode(s, false)));
  wireSkip(wall);
  wallLayout().now();
  syncWallEmpty(shots.length > 0);
}

/**
 * 一張成品。有圖看圖、沒圖看字（跟導影台的成片卡同一個道理）：
 * 要送去印的，牌先收在「牌 · N」後面；只抽牌的沒有圖，牌就是成果，直接攤開。
 */
function shotNode(shot, deal, { printing = false } = {}) {
  const frame = el("div", { class: "shot-frame", style: `aspect-ratio: ${shot.width} / ${shot.height}` });
  // 點圖就放大（跟疊印台點成品一樣）。只點圖本身才算：只抽牌的那張沒有圖，點到牌扇不會誤開。
  frame.addEventListener("click", (e) => {
    if (e.target.closest && e.target.closest("img")) showShot(shot);
  });
  const status = el("span", { class: "status" });
  // 每一張的牌都在成品詳情視窗裡看（只抽牌、印壞的也是）：牆上不攤開，一張張發下來的三十張牌
  // 會把那一欄撐高一大截、旁邊和底下的成品全被推開（實測只抽牌一按，牆的版面位移 0.6～0.95）。
  // 沒有圖的那張，視窗左邊是牌扇和「送去印這張／再印一次」（draftFace）。
  const total = shot.mine.length + shot.drawn.length;
  const suits = CARD_SUITS.filter((s) => shot.drawn.some((d) => lib.byTag.get(d.tag)?.suit === s) || shot.mine.some((t) => lib.byTag.get(t)?.suit === s));
  const toggle = el(
    "button",
    { class: "shot-toggle pressable", type: "button", "aria-haspopup": "dialog", title: "看這張用到的牌（成品詳情）" },
    el("span", { class: "mini", "aria-hidden": "true" }, suits.map((s) => el("i", { style: `--suit: var(--suit-${s})` }))),
    `牌 · ${total}`,
    el("span", { class: "chev", "aria-hidden": "true" })
  );
  // 有圖的直接捲到牌；沒圖的（只抽牌、印壞）先看到牌扇和「送去印這張」，牌就在旁邊（手機在下面）。
  toggle.addEventListener("click", () => showShot(shot, { focus: shot.image || shot.preview ? "cards" : undefined }));
  const node = el(
    "article",
    { class: "shot", dataset: { id: shot.id, status: shot.status } },
    frame,
    // 「換掉這張重抽」換出來的：圖底下一行說換了哪張（rerollCard）。
    skipButton(shot),
    shot.swap ? el("p", { class: "shot-swap", title: swapText(shot.swap) }, el("span", { class: "shot-swap-mark", "aria-hidden": "true" }, "⇄"), swapText(shot.swap)) : null,
    el(
      "div",
      { class: "shot-meta" },
      status,
      el("code", {}, seedUseButton(shot.seed)),
      el("span", { class: "shot-era" }, [ERA_LABELS[shot.era] || "", HEAT_ZH[shotHeat(shot)] || ""].filter(Boolean).join("・")),
      // 「牌・N」放在圖底下這一行（一直看得到）；其他動作在 shot-actions（電腦上疊在圖的下緣，滑過才浮出來）。
      toggle
    ),
    el(
      "div",
      { class: "shot-actions" },
      el(
        "button",
        {
          class: "btn btn-small btn-ghost shot-hires",
          type: "button",
          "aria-haspopup": "dialog",
          "aria-expanded": "false",
          title: "放大並重畫細節（快速／深度）",
          onclick: (e) => openHires(shot, e.currentTarget),
        },
        "Hires"
      ),
      el(
        "button",
        {
          class: "btn btn-small btn-ghost shot-face",
          type: "button",
          "aria-haspopup": "dialog",
          "aria-expanded": "false",
          title: "找到臉、只重畫臉（FaceDetailer）",
          onclick: (e) => openFace(shot, e.currentTarget),
        },
        "修臉",
        el("i", { class: "face-mark", "aria-hidden": "true" })
      ),
      // 收進作品冊（album.html）：印好了才出現。
      favButton(shot, { zh, persist: () => S.saveShots(shots) }),
      el("button", { class: "btn btn-small btn-ghost", type: "button", onclick: (e) => copyPos(shot, e.currentTarget) }, "複製提示詞"),
      // 只抽牌的那張沒印過，「重印」說不通；滑過時浮出來還剛好蓋在「送去印這張」上，按下去變成多排一張（styles.css 收起來）。
      el("button", { class: "btn btn-small btn-ghost shot-reprint", type: "button", onclick: () => reprint(shot), title: "同樣的 POS、同一顆種子再送一次" }, "同種子重印"),
      el("button", { class: "btn btn-small btn-ghost shot-remove", type: "button", onclick: () => removeShot(shot) }, "撤下")
    )
  );
  paintShot(node, shot);
  return node;
}

/**
 * 正在畫的那張正中間的「跳過」：看預覽不喜歡，按了只停這一張，後面排著的照印（停全部是「停」）。
 * 人正在看那張圖決定要不要，所以能不擋就不擋（樣子在 styles.css 的 .shot-skip）：
 * 滑鼠在動才浮出小叉、指到才展開成「跳過 X」；停住就退成一個淡叉，原地按還是有效。手機沒有懸停，固定在右上角。
 */
function skipButton(shot) {
  const btn = el("button", { class: "shot-skip", type: "button", "aria-label": "跳過這張", "aria-keyshortcuts": "X", onclick: (e) => skipByHand(shot, e) });
  btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="edge" d="M6 6l12 12M18 6L6 18"/><path d="M6 6l12 12M18 6L6 18"/></svg>';
  btn.append(el("span", { "aria-hidden": "true" }, "跳過", el("kbd", {}, "X")));
  return btn;
}

const SKIP_STILL = 1200; // 滑鼠停多久算「在看圖」：叉退淡
let skipAt = { t: -1e9, x: 0, y: 0 }; // 上一次跳過：什麼時候、按在哪
const drawnAt = new WeakMap(); // 成品 → 開始畫、第一張預覽出來的時間

/**
 * 跳過之後，無限抽的下一張約 0.4 秒就滑到滑鼠底下：連點的第二下會跳過一張還沒看到的圖，
 * 或點開滑進來的舊成品。剛跳過的半秒內都不算，下一張要看得到預覽一下子了才按得動
 * （ComfyUI 沒開預覽的：畫了一秒半）。
 */
function canSkip(shot) {
  const now = performance.now();
  const at = drawnAt.get(shot);
  return !!at && now - skipAt.t > 500 && (at.seen ? now - at.seen > 400 : now - at.begun > 1500);
}

function skipByHand(shot, e) {
  if (!canSkip(shot)) return;
  // 鍵盤（Enter、X）按的沒有位置：墨從正中間暈開。
  skipShot(shot, e?.detail ? { x: e.clientX, y: e.clientY } : {});
}

/** 按 X：跳過正在畫的那張。捲到別處、看不到預覽的時候先捲回去給你看，再按一次才跳。 */
function skipByKey() {
  const shot = shots.find((s) => s.status === "running" && !holdsHand(s) && generator.holds(s) === "current");
  const node = shot && shotNodeOf(shot);
  if (!node || node.inert) return false;
  const r = node.getBoundingClientRect();
  const top = document.querySelector(".mast")?.getBoundingClientRect().bottom || 0;
  const mid = r.top + r.height / 2;
  if (mid < top || mid > innerHeight) node.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  else skipByHand(shot);
  return true;
}

/** 滑鼠有沒有在動（牆上的 data-live）。只認真的移動：成品自己滑到滑鼠底下時，瀏覽器也會補一個沒動的事件。 */
function wireSkip(wall) {
  if (wall._skipWired) return;
  wall._skipWired = true;
  let last = null;
  let timer = 0;
  const still = () => {
    clearTimeout(timer);
    wall.removeAttribute("data-live");
  };
  wall.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    if (last && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 2) return;
    last = { x: e.clientX, y: e.clientY };
    if (!wall.hasAttribute("data-live")) wall.setAttribute("data-live", "");
    clearTimeout(timer);
    timer = setTimeout(still, SKIP_STILL);
  }, { passive: true });
  wall.addEventListener("pointerleave", still);
  wall.addEventListener("shot-skipped", still);
  // 連點的第二下（同一個地方、半秒內）：不管滑進來的是什麼，都不算。
  wall.addEventListener("click", (e) => {
    if (!e.detail || performance.now() - skipAt.t > 500 || Math.hypot(e.clientX - skipAt.x, e.clientY - skipAt.y) > 12) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
}

function shotCards(shot, deal) {
  let i = 0;
  const dealt = (n) => {
    if (deal) {
      n.classList.add("dealt");
      n.style.setProperty("--i", String(i++));
    }
    return n;
  };
  const mineCards = shot.mine.map((t) => {
    const n = resultCard(t, null);
    paintWeight(n, shot.weights?.[t]);
    return dealt(n);
  });
  const missCards = (shot.missing || []).filter((t) => lib.byTag.has(t)).map((t) => {
    const n = resultCard(t, null, { kind: "ban", text: "沒進圖" });
    n.dataset.state = "gone";
    return dealt(n);
  });
  const bySuit = new Map();
  for (const d of shot.drawn) {
    const card = lib.byTag.get(d.tag);
    if (!card) continue;
    if (!bySuit.has(card.suit)) bySuit.set(card.suit, []);
    bySuit.get(card.suit).push(d);
  }
  // AI 補的：每一花色排在前面，上面一條水線括起來（.fan-ai）。除了附帶的牌全是 AI 補的就不畫線，標題寫張數就好。
  const drawnCards = [...bySuit.values()].flat();
  const aiCount = drawnCards.filter((d) => d.src === "ai").length;
  const lined = aiCount > 0 && drawnCards.some((d) => !["ai", "implies", "bind"].includes(d.src));
  // --n：這把扇子幾張（疊多緊由 CSS 照寬度算，見 styles.css 的 .fan）；--m：前面幾張是 AI 補的。
  const fans = CARD_SUITS.filter((s) => bySuit.has(s)).map((s) => {
    const all = bySuit.get(s);
    const ai = lined ? all.filter((d) => d.src === "ai") : [];
    const list = ai.length ? [...ai, ...all.filter((d) => d.src !== "ai")] : all;
    const cards = list.map((d) => dealt(resultCard(d.tag, SRC_ZH[d.src] || null, undefined, shot)));
    if (ai.length) cards[ai.length]?.classList.add("after-ai");
    return el(
      "div",
      { class: "fan", dataset: { suit: s, ...(ai.length ? { ai: ai.length < all.length ? "some" : "all" } : {}) }, style: `--n: ${all.length}${ai.length ? `; --m: ${ai.length}` : ""}`, "aria-label": CARD_SUIT_INFO[s].zh },
      ai.length ? el("span", { class: "fan-ai", title: "AI 補的牌" }, "AI") : null,
      cards
    );
  });
  const hint = matchMedia("(hover: none)").matches ? "點牌：放進合成池或丟進廢字簍" : "拖進合成池就釘住，丟進廢字簍就封鎖";
  return el(
    "div",
    { class: "shot-cards" },
    el(
      "div",
      { class: "shot-cards-bar" },
      el("button", { class: "btn btn-small btn-ghost shot-pin-all", type: "button", title: "這張用到的牌（你選的＋抽到的）全部放進合成池；可以復原", onclick: (e) => pinAllFromShot(shot, e.currentTarget) }, "全部加入合成池")
    ),
    el("p", { class: "deal-label", dataset: { kind: "mine" } }, el("b", {}, "你選的"), shot.mine.length ? `${shot.mine.length} 張` : "這張沒有放字，全部是抽的"),
    mineCards.length || missCards.length ? el("div", { class: "deal-row" }, mineCards, missCards) : null,
    aiCount
      ? el("p", { class: "deal-label" }, el("b", {}, "抽到的"), el("span", {}, `${shot.drawn.length} 張`), el("span", { class: "deal-ai", dataset: { line: String(lined) } }, `AI 補的 ${aiCount} 張`), el("span", {}, hint))
      : el("p", { class: "deal-label" }, el("b", {}, "抽到的"), `${shot.drawn.length} 張・${hint}`),
    el("div", { class: "fans" }, fans)
  );
}

/**
 * 一張成品的牌全部放進合成池（你選的＋抽到的；沒進圖的、封鎖的不放）。原本池裡的牌留著，
 * 同一格互斥的照放牌的規則換掉。你選的牌當時調過的份量一起帶回來。新進來的牌一張接一張落進池子；
 * 提示附「復原」，整批撤回到放之前的樣子。
 */
function pinAllFromShot(shot, btn) {
  const tags = [...shot.mine, ...shot.drawn.map((d) => d.tag)].filter((t) => lib.byTag.has(t) && !HARD_BANNED.includes(t) && !bans.has(t));
  const before = new Set(pool);
  const beforeBans = new Set(bans);
  const beforeWeights = new Map(weights);
  let next = new Set(pool);
  let nextBans = bans;
  for (const t of tags) {
    const r = applyPin(lex, next, nextBans, t, pinOpts());
    next = r.pinned;
    nextBans = r.userBanned;
  }
  const added = [...next].filter((t) => !before.has(t));
  if (!added.length) {
    refuse(btn);
    toast("這張的牌都已經在合成池裡了");
    return;
  }
  pool = next;
  bans = nextBans;
  for (const [t, w] of Object.entries(shot.weights || {})) if (pool.has(t) && w !== 1) weights.set(t, w);
  commitPins();
  if (!reducedMotion()) {
    added
      .map(poolNode)
      .filter(Boolean)
      .forEach((n, i) =>
        n.animate([{ opacity: 0, transform: "translateY(-24px) rotate(-3deg) scale(0.9)" }, { opacity: 1, transform: "none" }], {
          duration: DUR.long,
          delay: Math.min(i, 12) * 40,
          easing: css(CURVE.settle),
          fill: "backwards",
        })
      );
  }
  sfx.deal?.(Math.min(6, added.length + 1));
  poolUndoToast(`放進 ${added.length} 張到合成池`, {
    label: "復原",
    key: "Z",
    run: () => {
      pool = new Set(poolBack(before));
      bans = bansBack(beforeBans);
      weights.clear();
      for (const [t, w] of beforeWeights) weights.set(t, w);
      commitPins();
    },
  });
}

/** shot：這張牌是哪一張成品抽到的（點開詳情時主鈕是「換掉這張重抽」，見 rerollCard）。 */
function resultCard(tag, src, flag, shot = null) {
  const card = lib.byTag.get(tag);
  const node = cardNode(card, assets, { src, flag });
  // 成品的牌也標「池中／封鎖」（跟字盒同一套）：在詳情裡一張張挑，挑到第五張還分得出哪幾張處理過了。
  // 「沒進圖」那幾張有自己的章，不蓋。
  if (!flag) {
    node.classList.add("result-card");
    paintState(node, tag);
  }
  node.addEventListener("click", () => showCard(tag, "shot", { shot }));
  drag.attach(node, { tag, from: "shot" });
  return node;
}

// 成品牆的小圖：一般螢幕拿 480 寬的縮圖（/api/image 的 w=480；畫出來只有約 360px，整張是它的 5 倍像素，
// 手機第一次開要多下載好幾 MB）。高解析度螢幕（手機幾乎都是）拿 960 寬：一欄最寬約 470px×2，夠清楚。
// 以前高解析度照舊拿整張，偏偏擋掉了最需要省的手機。詳情、開原圖照舊。
const WALL_W = (globalThis.devicePixelRatio || 1) <= 1.25 ? 480 : 960;
const wallSrc = (image) => {
  const v = viewSrc(image);
  return v && v.startsWith("/api/image?") ? `${v}&w=${WALL_W}` : v;
};

function paintShot(node, shot) {
  const previousStatus = node.dataset.status;
  node.dataset.status = shot.status;
  // 開始畫了（有進度或預覽）：正中間的「跳過」可以按（styles.css 的 .shot-skip）。
  const drawing = shot.status === "running" && !holdsHand(shot);
  node.toggleAttribute("data-drawing", drawing);
  if (!drawing) drawnAt.delete(shot);
  else {
    const at = drawnAt.get(shot) || { begun: performance.now(), seen: 0 };
    if (shot.preview) at.seen ||= performance.now();
    drawnAt.set(shot, at);
  }
  if (previousStatus && previousStatus !== shot.status && (shot.status === "done" || shot.status === "failed")) seat(node);
  const frame = node.querySelector(".shot-frame");
  const src = wallSrc(shot.image) || shot.preview;
  if (shot.status === "running" && shot.preview) updateSafelight(shot.preview, true);
  if (shot._goneSrc && shot._goneSrc !== viewSrc(shot.image)) clearShotGone(shot, node);
  // 只拿畫框自己那張圖：沒有圖的時候，畫框裡第一張 <img> 是手牌上的插畫（以前被當成成品圖拿掉，
  // 排隊時每重畫一次就少一張牌的圖）。
  let img = frame.querySelector(":scope > img:not(.shot-under)");
  if (src) {
    if (!img) {
      // lazy：牆上 80 張不必一開頁就全部下載，捲到附近才抓。
      // 替代文字寫這張畫了什麼（牌名），不是八十張都叫「成品」：讀屏才分得出是哪一張。
      img = el("img", { alt: shotTitle(shot), decoding: "async", loading: "lazy" });
      frame.prepend(img);
    }
    watchGone(img, (s) => {
      if (s === viewSrc(shot.image) || s === wallSrc(shot.image)) markShotGone(shot, node);
    });
    // 開頁面的檢查比這張畫框早問完（牆上的畫框捲到附近才建）：建出來時補上。
    if (shot._goneSrc && !node.dataset.gone) markShotGone(shot, node);
    if (img.getAttribute("src") !== src) {
      // 剛印好（上一幀還是預覽或空的）：像相紙泡進顯影液，由上往下浮出來。
      // Hires 換上來的大圖也一樣顯影：跟圖上那條由上往下掃的進度線接起來。
      const developing = shot.status === "done" && ((node.dataset.shown !== "done" && node.dataset.shown !== undefined) || shot._hiresFresh);
      shot._hiresFresh = false;
      const motion = !reducedMotion();
      const prevSrc = img.getAttribute("src");
      // 上一幀墊在底下（.shot-under，排在主圖後面，querySelector("img") 拿到的還是主圖）。
      // 以前直接換 src：預覽之間新的一幀解碼時那格是空的；成品則是動畫先播、圖後到 ——
      // 遠端時成品還在路上，顯影播完了才硬跳出來。現在都等新的圖載好才開始。
      let under = frame.querySelector(".shot-under");
      if (prevSrc && motion) {
        if (!under) {
          under = el("img", { class: "shot-under", alt: "", "aria-hidden": "true" });
          frame.append(under);
        }
        under.src = shot._hiresUnder || prevSrc;
        // 新的圖載好、動畫開始之前先藏著，畫面上是墊底的那張：load 事件常比畫面晚一兩格，
        // 不藏的話新圖會先整張露出來，再跳回上一幀、從頭淡入或顯影。
        img.classList.add("is-waiting");
        img.addEventListener("error", () => img.classList.remove("is-waiting"), { once: true });
      } else img.classList.remove("is-waiting");
      shot._hiresUnder = null;
      img.src = src;
      const start = () => {
        if (img.getAttribute("src") !== src) return; // 已經又換了下一幀
        img.classList.remove("is-waiting");
        if (developing && motion) {
          frame.classList.remove("is-developing");
          // 預覽的淡入（is-pv-in）要先拿掉：顯影蓋過它，顯影一收它就從頭重播，墊在底下的那張又同時撤走，
          // 印好約 1.3 秒後整張圖變黑再淡入一次（有預覽圖才會；2026-12-26 逐格錄到）。
          img.classList.remove("is-pv-in");
          void frame.offsetWidth;
          frame.classList.add("is-developing");
          setTimeout(() => {
            frame.classList.remove("is-developing");
            if (img.getAttribute("src") === src) frame.querySelector(".shot-under")?.remove();
          }, 1300);
        } else if (motion && prevSrc) {
          img.classList.remove("is-pv-in");
          void img.offsetWidth;
          img.classList.add("is-pv-in");
        }
      };
      if (img.complete && img.naturalWidth) start();
      else img.addEventListener("load", start, { once: true });
    }
  } else if (img) img.remove();
  node.dataset.shown = shot.status;
  // 還沒有圖：窄欄時下緣那一行排到畫框下面，不蓋住畫框裡的狀態字（styles.css 的 data-bare）。
  node.dataset.bare = src ? "false" : "true";
  let empty = frame.querySelector(".shot-empty");
  const words = shotWords(shot);
  const handNow = !src && holdsHand(shot);
  // 上一刻還攤著一手牌、這一刻開始畫了（有進度、有預覽，或直接印好）：牌合起來（mergeHand）。
  const oldHand = empty?.querySelector(".hand");
  if (oldHand && !handNow) mergeHand(frame, oldHand);
  if (!src) {
    if (!empty) {
      empty = el("div", { class: "shot-empty" });
      frame.append(empty);
    }
    // paintShot 每一格進度都會呼叫；狀態和字沒變就不要重建那一手牌。
    const key = shot.status + "|" + (words[shot.status] || "");
    if (empty.dataset.key !== key) {
      empty.dataset.key = key;
      // 同一手牌從「等前面的印完」到「排隊中」：牌留著只換字，扇子收攏的過渡才看得到（重建的話一格就跳過去）。
      const keep = handNow ? empty.querySelector(".hand") : null;
      const parts = draftFace(shot, words[shot.status] || "", { hand: !keep });
      if (keep) {
        for (const c of [...empty.children]) if (c !== keep) c.remove();
        empty.append(...parts);
      } else empty.replaceChildren(...parts);
    }
  } else if (empty) empty.remove();
  paintHiresVeil(frame, shot, { onCancel: () => hiresRun.cancel(shot), onDismiss: () => hiresRun.dismiss(shot) });
  // Hires 中：下緣那行讓給圖上的 Hires 狀態和「停」（styles.css 的 .shot[data-hi]）。
  if (shot.hi) node.dataset.hi = shot.hi.status;
  else delete node.dataset.hi;
  node.querySelector(".fav-btn")?._paint?.();
  const hiBtn = node.querySelector(".shot-hires");
  if (hiBtn) {
    hiBtn.hidden = !(shot.status === "done" && shot.image);
    hiBtn.dataset.busy = hiresBusy(shot) && !faceBusy(shot) ? "true" : "false";
  }
  const faceBtn = node.querySelector(".shot-face");
  if (faceBtn) {
    faceBtn.hidden = !(shot.status === "done" && shot.image);
    faceBtn.dataset.busy = faceBusy(shot) ? "true" : "false";
    faceBtn.dataset.done = shot.face ? "true" : "false";
  }
  let bar = frame.querySelector(".shot-progress");
  if (shot.status === "running") {
    if (!bar) {
      // 讀屏也要知道畫到哪：進度條標成 progressbar，數字每 10% 才換一次（不要每一步都唸）。
      bar = el("div", { class: "shot-progress", role: "progressbar", "aria-label": "印製進度", "aria-valuemin": "0", "aria-valuemax": "100" }, el("i"));
      frame.append(bar);
    }
    bar.style.setProperty("--p", String(shot.progress || 0));
    const tenth = String(Math.floor((shot.progress || 0) * 10) * 10);
    if (bar.getAttribute("aria-valuenow") !== tenth) bar.setAttribute("aria-valuenow", tenth);
    // 外框一圈光照進度走（照 obscura 的暗房：一條光沿著框走一圈當進度）。
    paintRing(frame, shot);
  } else {
    bar?.remove();
    endRing(frame, shot.status === "done");
  }
  const status = node.querySelector(".shot-meta .status");
  status.dataset.kind = shot.status === "failed" ? "err" : "";
  settleText(status,
    shot.status === "done" ? (shot.hires ? `Hires ${HIRES_MODES[shot.hires.mode]?.zh || ""} ${shot.hires.width}×${shot.hires.height}` : "印好了") + (faceDepth(shot) > 1 ? `・修過臉 ×${faceDepth(shot)}` : shot.face ? "・修過臉" : "") : shot.status === "running" ? runningText(shot) : shot.status === "drawn" ? "只抽牌" : words[shot.status] || "");
  status.dataset.pct = shot.status === "running" && /^\d+%$/.test(status.textContent) ? "true" : "false";
  // 畫的時候狀態後面接速度、剩多久（照 obscura：3.21 it/s · 剩 6 秒）。
  let rate = status.nextElementSibling?.classList.contains("shot-rate") ? status.nextElementSibling : null;
  if (shot.status === "running" && shot.its) {
    if (!rate) {
      rate = el("span", { class: "shot-rate", dataset: { noI18n: "" } });
      status.after(rate);
    }
    rate.textContent = rateText(shot.its, shot.eta);
  } else rate?.remove();
}

/** 畫的時候：開始走步數了就寫百分比（照 obscura 的 64%）；還沒開始照舊寫「排隊中」「接回剛才那張…」這類說明。 */
function runningText(shot) {
  if (/^繪製 \d+\/\d+$/.test(shot.note || "")) return `${Math.round((shot.progress || 0) * 100)}%`;
  return shot.note || "印製中";
}

/** 3.21 it/s · 剩 6 秒（慢於一步一秒寫 s/it）。 */
function rateText(its, eta) {
  const speed = its >= 1 ? `${its.toFixed(2)} it/s` : `${(1 / its).toFixed(1)} s/it`;
  if (eta == null || !Number.isFinite(eta)) return speed;
  const s = Math.max(0, Math.round(eta));
  const left = s >= 60 ? (english ? `${Math.floor(s / 60)}m ${s % 60}s left` : `剩 ${Math.floor(s / 60)} 分 ${s % 60} 秒`) : english ? `${s}s left` : `剩 ${s} 秒`;
  return `${speed} · ${left}`;
}

const REPRINTABLE = new Set(["drawn", "failed", "cancelled", "stopped"]);

/** 沒有圖的那張，畫框裡寫什麼（牆上、成品詳情視窗都用）。 */
function shotWords(shot) {
  return {
    drawn: "只抽了牌，還沒送去印",
    queued: shot.note || "排隊等印",
    running: shot.note || "印製中",
    failed: shot.note || "印壞了",
    cancelled: shot.note || "取消了",
    stopped: shot.note || "上次中斷了",
  };
}

/**
 * 畫框裡攤一手牌的那幾種：只抽牌、等前面的印完、送到 ComfyUI 還沒開始畫（排隊中、等 ComfyUI 開好、接回剛才那張）。
 * 開始畫（有進度或預覽）就合起來（mergeHand），之後是預覽和進度條。
 */
function holdsHand(shot) {
  return shot.status === "drawn" || shot.status === "queued" || (shot.status === "running" && !(shot.progress > 0) && !shot.preview);
}

/**
 * 開始畫了：攤著的那手牌合起來。由外往內收成一疊、滑到畫框正中，壓成一道光，
 * 炸開一圈墨暈和幾點花色的星火；底下的「繪製中」或第一張預覽從墨暈裡透出來。約 1.2 秒。
 * 牌搬到畫框上一層（.shot-merge）演，畫框底下照常換成印製中的樣子，不等動畫。
 * 減少動態、分頁在背景、這一格在畫面外（量不到大小）：不演，牌直接收掉。
 */
function mergeHand(frame, hand) {
  const still = !reducedMotion() && !document.hidden && frame.isConnected;
  const fr = frame.getBoundingClientRect();
  const hr = hand.getBoundingClientRect();
  const cards = [...hand.querySelectorAll(".hand-card")];
  // 拿走之前先量：牌現在的樣子（扇開的角度）、這手牌在畫框裡的位置。
  const from = still ? cards.map((c) => getComputedStyle(c).transform) : [];
  const suits = still ? cards.map((c) => getComputedStyle(c).getPropertyValue("--suit").trim() || "var(--color-pool)") : [];
  const ch = cards[0]?.offsetHeight || 100;
  hand.remove();
  if (!still || !fr.width || !fr.height || !hr.width || !cards.length || fr.bottom < 0 || fr.top > innerHeight) return;
  // 疊在畫框上一層、放回原本那個位置。
  const layer = el("div", { class: "shot-merge", "aria-hidden": "true" });
  hand.style.cssText = `position:absolute;left:${(hr.left - fr.left).toFixed(1)}px;top:${(hr.top - fr.top).toFixed(1)}px;width:${hr.width.toFixed(1)}px;height:${hr.height.toFixed(1)}px;margin:0`;
  layer.append(hand);
  frame.append(layer);
  // 那一疊的中心：畫框正中。
  const dy = fr.height / 2 - (hr.top - fr.top) - (6 + ch / 2);
  const n = cards.length;
  const reach = Math.max(...cards.map((_, i) => Math.abs(i - (n - 1) / 2)));
  const GATHER = DUR.xl;
  cards.forEach((c, i) => {
    const o = i - (n - 1) / 2;
    // 最外面的先收，往中間一張張疊上去；疊好的那一疊每張錯開一點點，看得出是一疊。
    const delay = (reach - Math.abs(o)) * 55;
    const lift = (n - 1 - i) * 1.2;
    c.animate(
      [
        { transform: from[i] === "none" ? "none" : from[i] },
        { transform: `translateY(${(dy - lift - 10).toFixed(1)}px) rotate(${(o * 2.5).toFixed(1)}deg) scale(0.96)`, offset: 0.7 },
        { transform: `translateY(${(dy - lift).toFixed(1)}px) rotate(${(o * 0.6).toFixed(1)}deg) scale(0.9)` },
      ],
      { duration: GATHER - delay * 0.4, delay, easing: css(CURVE.inOut), fill: "forwards" }
    );
  });
  // 一疊壓成一道光：先吸一口氣（微微放大、變亮），再橫向壓扁、亮到發白、消失。
  hand.style.transformOrigin = `50% ${(6 + ch / 2 + dy).toFixed(1)}px`;
  const PRESS = GATHER - 40;
  hand.animate(
    [
      { transform: "none", filter: "brightness(1)", opacity: 1, easing: css(CURVE.out) },
      { transform: "scale(1.07)", filter: "brightness(1.6)", opacity: 1, offset: 0.35, easing: css(CURVE.in) },
      { transform: "scale(1.15, 0.08)", filter: "brightness(4)", opacity: 1, offset: 0.8 },
      { transform: "scale(0.6, 0.02)", filter: "brightness(6)", opacity: 0 },
    ],
    { duration: DUR.long, delay: PRESS, fill: "forwards" }
  );
  const burst = PRESS + DUR.medium;
  const cx = fr.width / 2;
  const cy = fr.height / 2;
  const diag = Math.hypot(fr.width, fr.height);
  const at = (node, size, tall = size) => {
    node.style.cssText = `left:${(cx - size / 2).toFixed(1)}px;top:${(cy - tall / 2).toFixed(1)}px;width:${size.toFixed(1)}px;height:${tall.toFixed(1)}px`;
    layer.append(node);
    return node;
  };
  // 壓扁的那一疊變成一道橫的光，從中間往兩邊拉開到畫框邊，再收成一點炸開。
  const streak = at(el("i", { class: "merge-streak" }), fr.width, 3);
  streak.style.setProperty("--a", suits[0]);
  streak.animate(
    [
      { transform: "scaleX(0.1)", opacity: 0 },
      { transform: "scaleX(0.35)", opacity: 1, offset: 0.25 },
      { transform: "scaleX(1)", opacity: 1, offset: 0.6 },
      { transform: "scaleX(0.02)", opacity: 0 },
    ],
    { duration: DUR.medium, delay: PRESS + DUR.short, easing: css(CURVE.inOut), fill: "forwards" }
  );
  // 中間一團光：牌的花色混在一起。
  const flash = at(el("i", { class: "merge-flash" }), Math.min(fr.width, fr.height) * 0.7);
  flash.style.setProperty("--a", suits[0]);
  flash.style.setProperty("--b", suits[Math.floor(n / 2)] || suits[0]);
  flash.animate(
    [
      { transform: "scale(0)", opacity: 0 },
      { transform: "scale(0.55)", opacity: 1, offset: 0.25 },
      { transform: "scale(1.9)", opacity: 0 },
    ],
    { duration: DUR.story, delay: burst - 40, easing: css(CURVE.out), fill: "forwards" }
  );
  // 一圈墨暈往外推到畫框外。
  const ring = at(el("i", { class: "merge-ring" }), diag);
  ring.animate(
    [
      { transform: "scale(0.02)", opacity: 0.95, borderWidth: "10px" },
      { transform: "scale(1)", opacity: 0, borderWidth: "1px" },
    ],
    { duration: DUR.story, delay: burst, easing: css(CURVE.out), fill: "forwards" }
  );
  // 星火：每張牌一點自己花色的光，往四面飛散。
  const R = Math.min(fr.width, fr.height);
  suits.concat(suits).forEach((color, k) => {
    const spark = at(el("i", { class: "merge-spark" }), 5 + (k % 3));
    spark.style.background = color;
    spark.style.color = color;
    const angle = (k / (suits.length * 2)) * Math.PI * 2 + (k % 2 ? 0.35 : -0.2);
    const dist = R * (0.28 + ((k * 37) % 23) / 100);
    spark.animate(
      [
        { transform: "translate(0, 0) scale(1.4)", opacity: 1 },
        { transform: `translate(${(Math.cos(angle) * dist).toFixed(1)}px, ${(Math.sin(angle) * dist).toFixed(1)}px) scale(0.3)`, opacity: 0 },
      ],
      { duration: DUR.xl + (k % 4) * 70, delay: burst + (k % 3) * 25, easing: css(CURVE.out), fill: "forwards" }
    );
  });
  // 畫框像被蓋了一下印：輕輕一沉再回來。
  frame.animate([{ transform: "none" }, { transform: "scale(0.985)", offset: 0.35 }, { transform: "none" }], { duration: DUR.long, delay: burst - 20, easing: css(CURVE.settle) });
  setTimeout(() => dropAnimated(layer), burst + 1000);
}

/** 沒有圖的畫框：只抽牌、還在排隊的攤一手牌，印壞的給一顆再印。在成品詳情視窗裡按了，視窗收起來、回牆上看它印。 */
function draftFace(shot, text, { hand = true } = {}) {
  const out = [];
  if (hand && holdsHand(shot)) out.push(draftHand(shot));
  out.push(el("p", {}, text));
  if (REPRINTABLE.has(shot.status)) {
    out.push(
      el(
        "button",
        {
          class: "btn btn-small " + (shot.status === "drawn" ? "btn-primary" : "btn-pool"),
          type: "button",
          // 原位重印（同一格、不另外加一張）。印壞的寫「重試這張」：2026-11-20 外部檢查，
          // 印壞的卡上「再印一次」和滑過才出來的「同種子重印」並排，分不出哪顆會多一張。
          title: shot.status === "drawn" ? "照這手牌送去印" : "在這一格重印，不會另外多一張",
          onclick: (e) => {
            const sheet = e.currentTarget.closest(".sheet-shot");
            printInPlace(shot);
            sheet?.querySelector(".sheet-close")?.click();
          },
        },
        shot.status === "drawn" ? "送去印這張" : shot.status === "failed" ? "重試這張" : "再印這張"
      )
    );
  }
  return out;
}

/** 一手牌：你放的先，再每種花色挑一張抽到的，最多七張，像握在手上那樣扇開。 */
function draftHand(shot) {
  const pick = [];
  const seen = new Set();
  const add = (t) => {
    if (pick.length >= 7 || seen.has(t) || !lib.byTag.has(t)) return;
    seen.add(t);
    pick.push(t);
  };
  for (const t of shot.mine.slice(0, 3)) add(t);
  for (const suit of CARD_SUITS) {
    const d = shot.drawn.find((x) => lib.byTag.get(x.tag)?.suit === suit && !seen.has(x.tag));
    if (d) add(d.tag);
  }
  for (const d of shot.drawn) add(d.tag);
  const n = pick.length;
  return el(
    "div",
    { class: "hand", "aria-hidden": "true" },
    pick.map((t, i) => {
      const card = lib.byTag.get(t);
      const art = assets.art(t);
      const off = i - (n - 1) / 2;
      return el(
        "span",
        { class: "hand-card", style: `--o:${off};--y:${off * off};--suit:var(--suit-${card.suit})` },
        art ? handArt(t) : el("b", {}, [...card.zh][0]),
        el("i", {}, card.zh)
      );
    })
  );
}

/** 手牌的插畫：跟牌面一樣照實際大小挑細縮圖（card-images.js），沒有就照舊用縮圖／原圖。 */
function handArt(tag) {
  const i = bindArt(el("img", { alt: "", decoding: "async", draggable: "false" }), assets.mini(tag), assets.sources(tag), "hand");
  i.addEventListener("error", () => { if (!artFallback(i)) i.remove(); });
  return i;
}

/* ================= 原檔不在了（gone.js） ================= */
// 專案主會手動刪 ComfyUI 輸出資料夾裡的圖。刪掉的那張不再是破圖：畫框換成一張說明，
// 給「照原樣再印」（同一格、同樣的牌與種子重新送印）跟「撤下」。暫時連不上 ComfyUI 不算。

function goneNote() {
  return el(
    "div",
    { class: "gone-note" },
    el("b", {}, "原檔不在了"),
    el("p", {}, "ComfyUI 的輸出資料夾裡找不到這張，可能被刪掉了。")
  );
}

function detailImg(shot, src) {
  const img = el("img", { src, alt: shotTitle(shot) });
  watchGone(img, (s) => {
    if (s !== viewSrc(shot.image)) return;
    img.replaceWith(goneNote());
    const node = document.querySelector(`.shot[data-id="${shot.id}"]`);
    if (node) markShotGone(shot, node);
  });
  return img;
}

function markShotGone(shot, node) {
  if (shot.status !== "done" || !shot.image) return;
  shot._goneSrc = viewSrc(shot.image);
  node.dataset.gone = "true";
  const frame = node.querySelector(".shot-frame");
  if (!frame.querySelector(".shot-gone")) {
    const box = el(
      "div",
      { class: "shot-gone" },
      goneNote(),
      el(
        "div",
        { class: "shot-gone-acts" },
        el("button", { class: "btn btn-small btn-primary", type: "button", onclick: () => printAgain(shot) }, "照原樣再印"),
        el("button", { class: "btn btn-small btn-ghost", type: "button", onclick: () => removeShot(shot) }, "撤下")
      )
    );
    frame.append(box);
    enter(box);
  }
  noteGone();
}

function clearShotGone(shot, node) {
  shot._goneSrc = null;
  delete node.dataset.gone;
  node.querySelector(".shot-gone")?.remove();
}

/** 原檔不在的那張：同一格、同樣的牌與種子重新送印（Hires 的結果不跟著）。 */
function printAgain(shot) {
  const node = document.querySelector(`.shot[data-id="${shot.id}"]`);
  if (node) clearShotGone(shot, node);
  Object.assign(shot, { status: "drawn", image: null, preview: null, note: "", hi: null, hires: null, face: null, baseImage: null });
  printInPlace(shot);
}

// 一次刪了好幾張：不要每張各跳一次提示，攢半秒說一次總數，給「全部撤下」。
let goneToast = 0;
function noteGone() {
  clearTimeout(goneToast);
  goneToast = setTimeout(() => {
    const gone = shots.filter((s) => s._goneSrc);
    if (!gone.length) return;
    toast(`有 ${gone.length} 張成品的原檔被刪了`, {
      action: {
        label: "全部撤下",
        run: () => {
          // 一張張撤下各跳一則「撤下了一張／復原」會互相蓋掉，最後只救得回一張：整批撤、一則提示、一次全部放回去。
          const undos = shots.filter((x) => x._goneSrc).map((s) => removeShot(s, { quiet: true })).filter(Boolean);
          if (undos.length) toast(`撤下了 ${undos.length} 張`, { action: { label: "復原", key: "Z", run: () => undos.reverse().forEach((u) => u()) } });
        },
      },
    });
  }, 500);
}

/** 開頁面時把牆上印好的每一張問一遍：有快取的圖畫面看起來正常，但原檔可能早就刪了。 */
function sweepShots() {
  sweepGone(
    shots.filter((s) => s.status === "done" && s.image).map((s) => viewSrc(s.image)),
    (src) => {
      for (const s of shots) {
        if (s.status !== "done" || viewSrc(s.image) !== src) continue;
        const node = document.querySelector(`.shot[data-id="${s.id}"]`);
        if (node) markShotGone(s, node);
        else s._goneSrc = src;
      }
    }
  );
}

/** 同一張就地送去印（只抽牌的、印壞的、被停掉的），不另開一張新的。 */
function printInPlace(shot) {
  if (!REPRINTABLE.has(shot.status)) return;
  shot.note = "";
  shot.preview = null;
  shot._byHand = true;
  generator.enqueue(shot);
  updateShot(shot);
  S.saveShots(shots);
  renderGoBar();
}

function updateShot(shot) {
  const node = document.querySelector(`.shot[data-id="${shot.id}"]`);
  // 按了「跳過」正在縮掉的那張不重畫：取消一到預覽就清空，會先變成空框才消失。
  if (node && !node.inert) paintShot(node, shot);
  if (liveShotView?.id() === shot.id) liveShotView.update(shot);
}
// 開著的成品詳情（showShot）：那張印好、印壞、換了圖（Hires、修臉）時跟著換，不必關掉重開。
let liveShotView = null;

/* ---------- 印好了，可是那張不在畫面上（手機捲回去挑牌、電腦捲去看字盒）：底部浮出一顆膠囊 ----------
 * 那張的縮圖＋「印好了・看看」（連著印好幾張就是「印好 N 張」，縮圖換成最新那張）。點了捲過去，那張亮一圈。
 * 自己捲到看得到它、或八秒沒理它，就收起來。 */
let donePill = null;
let doneQueue = [];
let donePillTimer = 0;
let donePillWatch = 0;

function shotNodeOf(shot) {
  return document.querySelector(`#wall .shot[data-id="${CSS.escape(String(shot.id))}"]`);
}
function shotInView(node) {
  const r = node.getBoundingClientRect();
  // 被打開的偏好卡牌托盤蓋住的不算：以前新圖整張在托盤後面，也不說「印好了」。
  return r.bottom > 96 && r.top < viewFloor() - 96;
}

function noteDone(shot) {
  const node = shotNodeOf(shot);
  if (!node || document.hidden || shotInView(node)) return;
  doneQueue = [shot, ...doneQueue.filter((s) => s !== shot && shots.includes(s))];
  showDonePill();
}

/** 只抽牌、還沒有圖的那一批：第一張看不到才說。 */
function noteDrawn(made) {
  const list = made.filter((s) => shots.includes(s));
  const node = list[0] && shotNodeOf(list[0]);
  if (!node || document.hidden || shotInView(node)) return;
  doneQueue = [...list, ...doneQueue.filter((s) => !list.includes(s) && shots.includes(s))];
  showDonePill();
}

function showDonePill() {
  const latest = doneQueue[0];
  if (!latest) return hideDonePill();
  if (!donePill) {
    donePill = el(
      "button",
      { class: "done-pill pressable", type: "button", "aria-live": "polite", onclick: goToDone },
      el("span", { class: "done-pill-art" }, el("img", { alt: "", decoding: "async" })),
      el("span", { class: "done-pill-text" }, el("b"), el("small", {}, "看看"))
    );
    document.body.append(donePill);
  }
  // 膠囊上的圖只有 34×46：用牆上那張已經載好的縮圖（wallSrc），以前另外抓一張整張 webp（每批幾百 KB）。
  // 只抽牌的還沒有圖：用那手牌的第一張小卡面。張數只算同一種（抽好的、印好的不混著數）。
  const drawn = latest.status === "drawn";
  const many = doneQueue.filter((s) => (s.status === "drawn") === drawn).length;
  const art = (drawn ? shotNodeOf(latest)?.querySelector(".hand-card img")?.currentSrc : wallSrc(latest.image)) || "";
  donePill.querySelector("img").src = art;
  donePill.querySelector(".done-pill-art").hidden = !art; // 還沒下載卡面包：不留一格空框
  donePill.querySelector("b").textContent = drawn ? (many > 1 ? `抽好 ${many} 張了` : "抽好了") : many > 1 ? `印好 ${many} 張了` : "印好了";
  const fresh = donePill.dataset.show !== "true";
  donePill.dataset.show = "true";
  // 又印好一張：膠囊彈一下、縮圖換上去（第一次出現的進場在 CSS）。
  if (!fresh && !reducedMotion()) donePill.animate([{ scale: "1" }, { scale: "1.06" }, { scale: "1" }], { duration: DUR.medium, easing: css(CURVE.settle) });
  clearTimeout(donePillTimer);
  donePillTimer = setTimeout(hideDonePill, 8000);
  if (!donePillWatch) {
    donePillWatch = 1;
    addEventListener("scroll", watchDonePill, { passive: true });
  }
}

function watchDonePill() {
  const node = doneQueue[0] && shotNodeOf(doneQueue[0]);
  if (!node || shotInView(node)) hideDonePill();
}

function hideDonePill() {
  clearTimeout(donePillTimer);
  doneQueue = [];
  if (donePillWatch) {
    donePillWatch = 0;
    removeEventListener("scroll", watchDonePill);
  }
  if (donePill) donePill.dataset.show = "false";
}

function goToDone() {
  const shot = doneQueue[0];
  hideDonePill();
  const node = shot && shotNodeOf(shot);
  if (!node) return;
  // 放在頂欄和托盤中間那一段的正中央（scrollIntoView 的 center 看的是整個視窗，托盤開著時下半張會被蓋住）。
  const r = node.getBoundingClientRect();
  const head = (document.querySelector(".mast")?.offsetHeight || 0) + 8;
  scrollTo({ top: scrollY + r.top - head - Math.max(0, (viewFloor() - head - r.height) / 2), behavior: reducedMotion() ? "instant" : "smooth" });
  // 捲到了才亮：一圈池水色的光從那張的邊上暈開再收掉。
  node.classList.remove("is-called");
  void node.offsetWidth;
  node.classList.add("is-called");
  node.addEventListener("animationend", () => node.classList.remove("is-called"), { once: true });
}

async function copyPos(shot, btn) {
  // copyText：手機走 Tailscale 的 http 沒有 navigator.clipboard，退回選取再複製（copy-text.js）。
  if (await copyText(shot.positive)) {
    // 按鈕自己說「已複製」—— 眼睛本來就在按鈕上，右下角的提示常常沒被看到。
    if (btn) confirmButton(btn);
    else toast("POS 複製好了");
  } else {
    refuse(btn);
    toast("複製不了，請點圖打開後手動選取");
  }
}

function reprint(shot) {
  // 重印的是原本的尺寸、原本的圖；Hires、修臉的結果不跟著過去。
  // 收藏（albumId）也不跟：新的一張還沒收藏，以前會一出來就顯示「已收藏」、點下去開的是舊的那張。
  const copy = { ...shot, id: "s" + shotSeq++, status: "drawn", image: null, preview: null, note: "", hi: null, hires: null, face: null, baseImage: null, albumId: null, at: new Date().toISOString() };
  // 舊那張畫的時候記在身上的工作編號、進度和暫存（_steps、_savedJob、_goneSrc…）也不跟。
  for (const k of ["job", "hiresJob", "progress", "its", "eta"]) delete copy[k];
  for (const k of Object.keys(copy)) if (k.startsWith("_")) delete copy[k];
  shots.unshift(copy);
  noteUses([copy]);
  const node = shotNode(copy, true, { printing: true });
  wallFlip(() => $("wall").prepend(node));
  enter(node);
  const r = node.getBoundingClientRect();
  if (r.top < 0 || r.top > innerHeight - 80) node.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "nearest" });
  trimWall();
  copy._byHand = true;
  generator.enqueue(copy);
  S.saveShots(shots);
  renderGoBar();
}

/**
 * 成品詳情裡的「換掉這張重抽」：這張成品其他的牌都留著、只換這一張（怎麼換見 reroll-card.js），
 * 時代、分級跟著那張；生圖種子、模型、尺寸、份量也照那張。新的成品排在牆的最前面，
 * 標「換了：A → B」。那張有印過就接著送去印（兩張擺在一起比較），只抽牌的就只抽牌。
 */
function rerollCard(shot, tag, btn, closeCard) {
  const era = shot.era === "mixed" ? { eras: [...ERAS], eraMix: true } : ERAS.includes(shot.era) ? { eras: [shot.era], eraMix: false } : {};
  const base = sanitizeSettings({ ...settings, rating: shot.rating || settings.rating, ...era }, data);
  // 群組：照那張當時用的那幾組（還在的話），現在勾的不管 —— 以前只在「現在勾著的」裡找，改勾別組後換牌會從別組抽。
  // 那張沒用群組就照現在的勾選。
  const rerollSettings = withGroupPools(withFavChars(base), cachedGroups(), shot.seed, shot.groupIds ? { only: shot.groupIds, usable: (t) => !groupCardBlocked(t, base) } : { usable: (t) => !groupCardBlocked(t, base) });
  const got = rerollOne(lex, { settings: rerollSettings, mine: shot.mine, drawn: shot.drawn, tag, banned: [...bans, ...HARD_BANNED], seed: shot.seed });
  const snapshot = {
    width: shot.width, height: shot.height, rating: shot.rating, loras: structuredClone(shot.loras || []), ckpt: shot.ckpt,
    workflowId: shot.workflowId, sampling: shot.sampling || {}, pose: shot.pose || null,
    // 那張的 LoRA 觸發詞＋自製牌的詞庫外字（以前只接觸發詞，重抽出來那段描述就不見了）。
    trigger: joinTriggerParts([...(shot.loras || []).map((l) => (l && l.strength > 0 ? l.trigger || "" : "")), shot.extra || ""]),
    extra: shot.extra || "",
    weights: shot.weights || {},
    pinOrder: shot.mine,
  };
  const next = got && String(got.drawn.positive || "").trim() ? makeShot(got.drawn, shot.seed, new Set(shot.mine), snapshot, rerollSettings) : null;
  // 只比牌（品質詞、分級詞不算）：換了哪幾張是給人看的。
  const before = new Set([...shot.mine, ...shot.drawn.map((d) => d.tag)].filter((t) => lib.byTag.has(t)));
  const after = next ? new Set([...next.mine, ...next.drawn.map((d) => d.tag)]) : before;
  const to = [...after].filter((t) => !before.has(t));
  if (!next || !to.length) {
    refuse(btn);
    toast(lib.byTag.get(tag)?.item.section === "subject"
      ? `「${zh(tag)}」換不掉：人數是照「人物」設定和留下的牌定的`
      : `「${zh(tag)}」換不掉：同類的牌都跟留下的牌合不來，或被規則、廢字簍擋著`);
    return;
  }
  const from = [...before].filter((t) => !after.has(t));
  // 留下來的牌標著原本的來歷（附帶、時代…）；它們這次是「暫時釘住」的，不是新抽的。
  const src = new Map(shot.drawn.map((d) => [d.tag, d.src]));
  next.drawn = next.drawn.map((d) => ({ ...d, src: src.get(d.tag) || got.src.get(d.tag) || d.src }));
  next.swap = { from, to };
  const gen = shot.status !== "drawn";
  closeCard?.();
  document.querySelector(".sheet-shot .sheet-close")?.click();
  shots.unshift(next);
  noteUses([next]);
  const node = shotNode(next, true, { printing: gen });
  wallFlip(() => $("wall").prepend(node));
  enter(node);
  const r = node.getBoundingClientRect();
  if (r.top < 0 || r.top > innerHeight - 80) node.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "nearest" });
  trimWall();
  next._byHand = true;
  if (gen) generator.enqueue(next);
  S.saveShots(shots);
  renderGoBar();
  sfx.deal?.(3);
  toast(`${swapText(next.swap)}${gen ? "，送去印了" : ""}`);
}

/** 「換了：紅髮 → 金髮」：成品上、詳情裡、提示都用這一句。 */
function swapText(swap) {
  return `換了：${swap.from.map(zh).join("、") || "—"} → ${swap.to.map(zh).join("、")}`;
}

/** 撤下一張。quiet：整批撤下的其中一張，不各自跳提示（擋下來的就跳過），回傳放回去的函式，由呼叫的那邊說一次。 */
function removeShot(shot, { quiet = false } = {}) {
  // 正在送、正在畫的那張：跟按「跳過」一樣，停掉它再收走。還在排、沒送出去的直接從佇列拿掉就好。
  // 寫著排隊中、印表機裡卻沒有它的（切到卡冊再回來之類的漏網的）：沒人會再印它，也直接撤下。
  const held = generator.holds(shot);
  const pending = shot.status === "running" || shot.status === "queued";
  if (held === "current") {
    if (!quiet) skipShot(shot);
    return null;
  }
  if (pending && !held && !printerHere) {
    if (!quiet) toast("另一個墨池分頁在印這張，到那邊撤下");
    return null;
  }
  if (held === "queued") generator.drop(new Set([shot.id]));
  if (pending) {
    shot.status = "cancelled";
    shot.note = "取消了";
  }
  if (hiresBusy(shot)) {
    if (!quiet) toast(faceBusy(shot) ? "這張正在修臉，先在圖上按「停」" : "這張正在 Hires，先在圖上按「停」");
    return null;
  }
  const at = shots.findIndex((s) => s.id === shot.id);
  shots = shots.filter((s) => s.id !== shot.id);
  const node = document.querySelector(`.shot[data-id="${shot.id}"]`);
  // 縮掉、旁邊的滑過來補位（以前是整排一格一格跳過去），而且可以反悔：五秒內按「復原」放回原位。
  leave(node, () => wallFlip(() => node?.remove()));
  syncWallEmpty(shots.length > 0);
  S.saveShots(shots);
  renderGoFloat();
  // 印好的那張單獨撤下：出圖日誌記一筆「不要」（牌的戰績用）。
  if (shot.status === "done") markGenLog(shot.job, "discard");
  const undo = () => restoreShot(shot, at, pending);
  if (!quiet) toast("撤下了一張", { action: { label: "復原", key: "Z", run: undo } });
  return undo;
}

/** 跳過正在畫的這一張：ComfyUI 那邊停掉它，後面排著的、無限抽都照走。復原＝同一手牌、同一顆種子重新排進來。 */
function skipShot(shot, { x, y } = {}) {
  // 按下去的那一刻剛好印好了：不要把印好的收掉。
  if (shot.status !== "running" && shot.status !== "queued") return;
  if (generator.holds(shot) !== "current") {
    // 別的墨池分頁在印的，這邊停不了；還在排的照撤下的走。
    if (!generator.holds(shot) && !printerHere) toast("另一個墨池分頁在印這張，到那邊跳過");
    else removeShot(shot);
    return;
  }
  const at = shots.findIndex((s) => s.id === shot.id);
  const node = shotNodeOf(shot);
  if (node) node.inert = true;
  skipAt = { t: performance.now(), x: x ?? -1e9, y: y ?? -1e9 };
  $("wall").dispatchEvent(new Event("shot-skipped"));
  generator.cancelOne(shot);
  // 不寫「取消了」：那是給 sweepCancelled 收的，這張自己收。
  shot.note = "跳過了";
  shots = shots.filter((s) => s.id !== shot.id);
  // 墨從按的地方把圖吞掉，快蓋滿時那一格淡掉、後面的補上來。這一小段時間裡又插了新的進來也沒關係：只拿掉自己。
  const gone = () => leave(node, () => wallFlip(() => node?.remove()), { duration: DUR.micro });
  if (node && !reducedMotion() && !document.hidden) {
    inkSwallow(node, x, y);
    setTimeout(gone, INK_SWALLOW - 40);
  } else gone();
  syncWallEmpty(shots.length > 0);
  S.saveShots(shots);
  renderGoFloat();
  toast("跳過了一張", { action: { label: "復原", key: "Z", run: () => restoreShot(shot, at, true) } });
}

/*
 * 取消的成品自己收掉。以前按了停，排隊的那幾張變成「取消了」一直掛在牆上，要重新整理才會清
 * （開頁時本來就會把取消、印壞的拿掉）。從 Mac 遠端看的時候最明顯：一按停牆上一整排灰框。
 * 現在停下來 1.2 秒後一起縮掉、旁邊的補位，提示只跳一次，可以「復原」放回原位（照舊能「再印一次」）。
 * 只收「取消了」：連續失敗三張、連不到主機而停下來的那幾張留著，上面寫著為什麼。
 */
let cancelSweepTimer = 0;
function scheduleCancelSweep() {
  clearTimeout(cancelSweepTimer);
  cancelSweepTimer = setTimeout(sweepCancelled, 1200);
}

function sweepCancelled() {
  const gone = shots
    .map((s, i) => [s, i])
    .filter(([s]) => s.status === "cancelled" && s.note === "取消了" && !hiresBusy(s));
  if (!gone.length) return;
  const ids = new Set(gone.map(([s]) => s.id));
  shots = shots.filter((s) => !ids.has(s.id));
  const wall = $("wall");
  const nodes = gone.map(([s]) => wall.querySelector(`.shot[data-id="${CSS.escape(String(s.id))}"]`)).filter(Boolean);
  // 每一張各自縮掉，全部縮完再一次補位（不要一張一張跳）。
  let left = nodes.length;
  const settle = () => {
    if (--left > 0) return;
    wallFlip(() => nodes.forEach((n) => n.remove()));
  };
  if (nodes.length) nodes.forEach((n) => leave(n, settle));
  syncWallEmpty(shots.length > 0);
  S.saveShots(shots);
  renderGoFloat();
  toast(gone.length > 1 ? `收掉了 ${gone.length} 張取消的` : "收掉了一張取消的", {
    action: {
      // 按停多半是按早了（Esc）：放回原位並接著印，不要放回來還是一排「取消了」、要一張張按「再印這張」。
      label: "接著印",
      key: "Z",
      // 照原本的位置由前往後放回去，每一張的位置才對得上。
      run: () => gone.forEach(([s, i]) => restoreShot(s, i, true)),
    },
  });
}

/** 復原撤下的那張。requeue：撤下時還在排著，放回去也接著印（排到最後面）。 */
function restoreShot(shot, at, requeue = false) {
  if (shots.some((s) => s.id === shot.id)) return;
  if (shot.status === "done") markGenLog(shot.job, null);
  const i = Math.max(0, Math.min(at, shots.length));
  shots.splice(i, 0, shot);
  const node = shotNode(shot, false);
  const wall = $("wall");
  const next = shots[i + 1] && wall.querySelector(`.shot[data-id="${shots[i + 1].id}"]`);
  wallFlip(() => (next ? next.before(node) : wall.append(node)));
  enter(node);
  syncWallEmpty(true);
  if (requeue) generator.enqueue(shot);
  S.saveShots(shots);
  renderGoFloat();
}

/**
 * 成品詳情（點圖、點「牌·N」都開這個）：左邊大圖（‹ › 或鍵盤 ← → 看上一張、下一張，不必關掉再開），
 * 右邊這張的主題、一排資訊、用了哪些牌（一張張發下來、可以全部加入合成池）、提示詞（每個詞一顆，
 * 照花色上色，你釘的亮一點、品質詞淡一點）。focus: "cards" 時直接捲到牌那一段。
 */
const QUALITY_TAGS = new Set(["masterpiece", "best quality", "amazing quality", "high quality", "very aesthetic", "absurdres", "general", "sensitive", "nsfw", "explicit", "questionable"]);

function shotTitle(shot) {
  // 人數牌（1個女性…）不當標題：看不出這張在畫什麼。
  const names = shot.mine.filter((t) => lib.byTag.has(t) && !QUALITY_TAGS.has(t) && lib.byTag.get(t).suit !== "cast").slice(0, 3).map(zh);
  return names.length ? names.join("・") : `seed ${shot.seed}`;
}

function shotWhen(shot) {
  const d = new Date(shot.at || Date.now());
  if (Number.isNaN(d.getTime())) return "";
  const p2 = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

function promptChips(shot) {
  const mine = new Set(shot.mine);
  const drawn = new Set(shot.drawn.map((d) => d.tag));
  return el(
    "p",
    { class: "sd-prompt" },
    String(shot.positive || "")
      .split(/,\s*/)
      .filter(Boolean)
      .map((t) => {
        const card = lib.byTag.get(t);
        const kind = QUALITY_TAGS.has(t) ? "quality" : mine.has(t) ? "mine" : drawn.has(t) ? "drawn" : "other";
        return el("span", { class: "sd-tag", dataset: { kind }, style: card ? `--suit: var(--suit-${card.suit})` : undefined, title: card ? card.zh : undefined }, t);
      })
  );
}

/**
 * 點開成品：這張用哪顆底模、哪些 LoRA、各多強（2026-11-20 專案主要的）。
 * 記的是印這張當時送出去的（shot.ckpt、shot.loras），不是頂欄現在選的。沒記到底模（舊的成品）就不寫那一行。
 */
const fileStem = (f) => String(f || "").split(/[\\/]/).pop().replace(/\.(safetensors|ckpt|pt|gguf)$/i, "");
function shotModelInfo(shot) {
  const ckpt = fileStem(shot.ckpt);
  const loras = (shot.loras || []).filter((x) => x && (x.file || x.name));
  const hiModel = shot.hires?.model;
  if (!ckpt && !loras.length && !hiModel) return null;
  const row = (label, ...value) => [el("dt", {}, label), el("dd", {}, ...value)];
  return el(
    "dl",
    { class: "sd-model" },
    ckpt ? row("底模", el("span", { class: "sd-model-name", title: String(shot.ckpt) }, ckpt)) : null,
    row(
      "LoRA",
      loras.length
        ? el(
            "ul",
            { class: "sd-loras" },
            loras.map((x) =>
              el(
                "li",
                { title: String(x.file || x.name) },
                el("span", { class: "sd-model-name" }, fileStem(x.file || x.name)),
                el("b", { class: "sd-lora-w" }, `×${Number(x.strength ?? 1).toFixed(2)}`)
              )
            )
          )
        : el("span", { class: "sd-none" }, "沒有")
    ),
    // Hires 時換了模型（「用目前模型」）：大圖是用這組重畫的。
    hiModel ? row("Hires", el("span", { class: "sd-model-name", title: String(hiModel.ckpt || "") }, modelLine(hiModel))) : null
  );
}

const panZoomOf = new WeakMap();
function shotDetailBody(shot, { deal = true } = {}) {
  const src = viewSrc(shot.image) || shot.preview;
  const size = shot.hires ? `${shot.hires.width}×${shot.hires.height}（原圖 ${shot.width}×${shot.height}）` : `${shot.width}×${shot.height}`;
  const chips = [size, RATING_ZH[shot.rating], ERA_LABELS[shot.era], shot.face ? "修過臉" : "", shot.swap ? swapText(shot.swap) : "", shotWhen(shot)].filter(Boolean);
  const imgNode = !shot._goneSrc && src ? detailImg(shot, src) : null;
  const imgBox = el(
    "div",
    { class: "sd-image" + (!shot._goneSrc && !src ? " is-draft" : "") },
    shot._goneSrc ? goneNote() : imgNode || el("div", { class: "shot-empty sd-draft" }, ...draftFace(shot, shotWords(shot)[shot.status] || "這張還沒有圖。"))
  );
  // 換張、關掉時要收（panZoomOf）：它在 document 上聽按鍵，不收的話整份大圖留在記憶體裡。
  if (imgNode) panZoomOf.set(imgBox, attachPanZoom(imgBox, imgNode));
  return el(
    "div",
    { class: "shot-detail" },
    imgBox,
    el(
      "div",
      { class: "sd-side" },
      // 印壞了、中斷了但有預覽圖：左邊畫的是半成品，原因以前只在牆上那行（手機兩欄只看得到十個字）。寫完整。
      src && (shot.status === "failed" || shot.status === "stopped") ? el("p", { class: "sd-fail", role: "note" }, shotWords(shot)[shot.status]) : null,
      el("p", { class: "sd-meta" }, chips.map((c) => el("span", {}, c)), el("span", { class: "sd-seed" }, seedUseButton(shot.seed))),
      shotModelInfo(shot),
      el(
        "section",
        { class: "sd-cards" },
        el(
          "div",
          { class: "sd-head" },
          el("h3", {}, "用了哪些牌", el("small", {}, `${shot.mine.length + shot.drawn.length} 張`)),
          el("button", { class: "btn btn-small btn-ghost shot-pin-all", type: "button", title: "這張用到的牌（你選的＋抽到的）全部放進合成池；可以復原", onclick: (e) => pinAllFromShot(shot, e.currentTarget) }, "全部加入合成池")
        ),
        shotCards(shot, deal)
      ),
      el(
        "section",
        { class: "sd-pos" },
        el("div", { class: "sd-head" }, el("h3", {}, "提示詞"), el("button", { class: "btn btn-small btn-ghost", type: "button", onclick: (e) => copyPos(shot, e.currentTarget) }, "複製")),
        promptChips(shot)
      ),
      // 做過 Hires：一張示意圖，點開左右拉動比較（compare.js）。
      compareThumb(shot)
    )
  );
}

function showShot(shot, { focus } = {}) {
  sfx.open();
  let current = shot;
  const viewable = () => shots.filter((s) => (s.image || s.preview) && !s._goneSrc);
  const nav = (dir) => {
    const list = viewable();
    const i = list.findIndex((s) => s.id === current.id);
    return i < 0 ? null : list[i + dir] || null;
  };
  const prevBtn = el("button", { class: "sd-nav", type: "button", dataset: { dir: "prev" }, "aria-label": "上一張（←）", title: "上一張（←）", onclick: () => go(-1) }, "‹");
  const nextBtn = el("button", { class: "sd-nav", type: "button", dataset: { dir: "next" }, "aria-label": "下一張（→）", title: "下一張（→）", onclick: () => go(1) }, "›");
  const syncNav = () => {
    prevBtn.disabled = !nav(-1);
    nextBtn.disabled = !nav(1);
  };
  // Hires、修臉的小面板跟著牆上那張的按鈕走（位置、進度都在那一格）：詳情先關，捲到那張、從那顆按鈕打開。
  // 以前看完大圖想放大或修臉，得自己關掉視窗、回牆上找那一張。
  const fromWall = (sel, open) => () => {
    const s = current;
    sheet.close();
    setTimeout(() => {
      const node = shotNodeOf(s);
      const btn = node?.querySelector(sel);
      if (!btn) return;
      // 手機（沒有懸停）牆上那排鈕整排藏著，量不到位置：以前選單掛到畫面左上角。改掛在那張圖的畫框上。
      const anchor = btn.getClientRects().length ? btn : node.querySelector(".shot-frame") || node;
      const r = node.getBoundingClientRect();
      if (r.top >= 0 && r.bottom <= innerHeight) return open(s, anchor);
      // 捲完才開：以前固定等 320ms，手機上還在滑，選單一開就被「捲了一段就收」收掉。
      let opened = false;
      const go = () => {
        if (opened) return;
        opened = true;
        removeEventListener("scrollend", go);
        open(s, anchor);
      };
      addEventListener("scrollend", go, { once: true });
      node.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
      setTimeout(go, reducedMotion() ? 0 : DUR.xl * 2);
    }, reducedMotion() ? 0 : DUR.short);
  };
  const footFor = (s) => {
    const done = s.status === "done" && !!s.image;
    return footMore(favButton(s, { zh, persist: () => (S.saveShots(shots), $("wall").querySelector(`.shot[data-id="${s.id}"] .fav-btn`)?._paint?.()), className: "btn btn-small" }), [
      done ? el("button", { class: "btn btn-small", type: "button", onclick: fromWall(".shot-hires", openHires), title: "放大並重畫細節（快速／深度）" }, "Hires") : null,
      done ? el("button", { class: "btn btn-small", type: "button", onclick: fromWall(".shot-face", openFace), title: "找到臉、只重畫臉（FaceDetailer）" }, "修臉") : null,
      // 只抽牌的那張：左邊已經有「送去印這張」，這裡不再放一顆意思不清的「重印」。
      s.status === "drawn" ? null : el("button", { class: "btn btn-small", type: "button", onclick: () => reprint(s), title: "同樣的提示詞、同一顆種子再送一次" }, "同種子重印"),
      el("button", { class: "btn btn-small", type: "button", onclick: (e) => copyPos(s, e.currentTarget) }, "複製提示詞"),
      s.image ? el("a", { class: "btn btn-small", href: s.image, target: "_blank", rel: "noopener" }, "開原圖") : null,
      // 分頻道（discord-routes.js）：帶入這張的角色、分級，貼上 webhook 就好。詳情先關，兩層彈窗不要一起搶鍵盤。
      el("button", { class: "btn btn-small", type: "button", onclick: () => (sheet.close(), openRouteFromShot(s)) }, "用這張開 Discord 頻道"),
      // 自製牌：這張的牌（你選的在前，帶份量）換到卡冊的編輯面板，挑掉不要的再存。
      el("button", { class: "btn btn-small", type: "button", title: "把這張用到的牌包成一張自製牌（到卡冊編輯）", onclick: () => customFromShot(s) }, "做成自製牌"),
      // 撤下：關掉詳情、從牆上拿掉（提示上照樣有「復原」）。
      el("button", { class: "btn btn-small btn-ghost", type: "button", onclick: () => (sheet.close(), removeShot(current)) }, "撤下"),
    ]);
  };
  const sheet = openSheet(shotTitle(shot), shotDetailBody(shot), {
    wide: true,
    foot: footFor(shot),
    onClose: () => {
      document.removeEventListener("keydown", onKey, true);
      hidePeek();
      if (liveShotView === live) liveShotView = null;
    },
  });
  sheet.sheet.classList.add("sheet-shot");
  // 印到一半點開的：印好（或印壞、Hires 換了圖）就在原地淡換成新的樣子。進度每一格不重畫，只看狀態和圖換了沒。
  const viewKey = (s) => `${s.status}|${s.image || ""}`;
  let seenKey = viewKey(shot);
  const live = {
    id: () => current.id,
    update: (s) => {
      const k = viewKey(s);
      if (k === seenKey || !sheet.sheet.isConnected) return;
      seenKey = k;
      swapTo(s, 0, 0);
      syncNav();
    },
  };
  liveShotView = live;
  // 視窗裡的牌滑鼠停上去也有放大卡（跟字盒、合成池同一個）。掛在整個視窗上：← → 換張時牌重畫也接得到。
  attachPeek(sheet.sheet, ".card[data-tag]", peekInfo);
  attachTilt(sheet.sheet);
  // 箭頭貼在大圖框的左右兩邊（不蓋到右欄的按鈕）；換張時跟著搬進新的圖框。
  sheet.sheet.querySelector(".sd-image")?.append(prevBtn, nextBtn);
  syncNav();
  // 左右兩張先在背後載好：換過去的時候圖已經解碼完，不會先空一格再跳出來。
  const warm = new Map();
  const warmNeighbors = () => {
    for (const s of [nav(-1), nav(1)]) {
      const src = s && (viewSrc(s.image) || s.preview);
      if (!src || warm.has(src)) continue;
      const im = new Image();
      im.decoding = "async";
      im.src = src;
      warm.set(src, im);
    }
  };
  warmNeighbors();
  let navToken = 0;
  /**
   * 換一張：內容原地換掉（不關掉再開）。像翻一疊印好的圖 —— 舊的那張縮一點、往反方向滑走淡掉，
   * 新的從按的那一邊滑進來，兩張交疊著換；右欄的資訊、牌、提示詞跟著同一個方向一段段進來。
   * 新圖先解碼好再換（最多等 160ms）。連按的話只換到最後那一張，中間的不演。
   * dragged：手機用手指拖過來的距離（換的時候從那裡接著滑，不跳回原位）。
   */
  async function go(dir, { dragged = 0 } = {}) {
    const next = nav(dir);
    if (!next) return refuse(dir < 0 ? prevBtn : nextBtn);
    const token = ++navToken;
    current = next;
    seenKey = viewKey(next);
    syncNav();
    const btn = dir < 0 ? prevBtn : nextBtn;
    if (!reducedMotion() && !dragged) btn.animate([{ transform: "none" }, { transform: `translateX(${dir * 5}px)` }, { transform: "none" }], { duration: DUR.short, easing: css(CURVE.out) });
    const src = viewSrc(next.image) || next.preview;
    if (src && !reducedMotion()) {
      const probe = warm.get(src) || new Image();
      if (!probe.src) probe.src = src;
      await Promise.race([probe.decode().catch(() => {}), new Promise((r) => setTimeout(r, 160))]);
      if (token !== navToken || !sheet.sheet.isConnected) return;
    }
    swapTo(next, dir, dragged);
    warmNeighbors();
  }
  // 大圖還在從牆上飛進來就換張：先收掉那個影子，不然舊圖會蓋在新圖上（zoom.js）。
  let cancelZoom = () => {};
  function swapTo(next, dir, dragged) {
    cancelZoom();
    const body = sheet.sheet.querySelector(".shot-detail");
    const oldBox = body.querySelector(".sd-image");
    const motion = !reducedMotion();
    // 舊的那張留下來當影子（.sd-ghost），疊在新圖框裡滑出去；上一個還沒演完的影子直接收掉。
    const ghost = motion && oldBox ? el("div", { class: "sd-ghost", "aria-hidden": "true" }, ...[...oldBox.children].filter((n) => !n.classList.contains("sd-nav") && !n.classList.contains("sd-ghost") && !n.classList.contains("pz-pill"))) : null;
    for (const n of ghost ? ghost.children : []) n.style.transform = "";
    panZoomOf.get(oldBox)?.destroy();
    const fresh = shotDetailBody(next, { deal: false });
    // 右邊的字也留一份在原位淡掉：以前先整塊清空、等 0.17 秒新的才出現，連著翻就一直閃（2026-12-24）。
    const oldSide = motion ? body.querySelector(".sd-side:not(.is-leaving)") : null;
    const at = oldSide && { left: oldSide.offsetLeft, top: oldSide.offsetTop, width: oldSide.offsetWidth };
    body.replaceWith(fresh);
    if (oldSide) {
      oldSide.classList.add("is-leaving");
      oldSide.inert = true;
      oldSide.setAttribute("aria-hidden", "true");
      for (const k in at) oldSide.style[k] = at[k] + "px";
      oldSide.style.maxHeight = `calc(100% - ${at.top}px)`; // 舊的比較長時不要把彈窗撐出捲軸
      fresh.append(oldSide);
      settle(oldSide.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateX(${-dir * 8}px)` }], { duration: DUR.short, easing: css(CURVE.out), fill: "forwards" })).then(() => dropAnimated(oldSide));
    }
    const box = fresh.querySelector(".sd-image");
    box?.append(prevBtn, nextBtn);
    const h2 = sheet.sheet.querySelector("h2");
    h2.textContent = shotTitle(next);
    sheet.sheet.querySelector(".sheet-foot")?.replaceChildren(...footFor(next).filter(Boolean));
    if (!motion || !box) return;
    const shift = Math.min(box.clientWidth * 0.18, 140);
    if (ghost) {
      box.append(ghost);
      ghost
        .animate(
          [
            { transform: `translateX(${dragged.toFixed(1)}px)`, opacity: 1, filter: "brightness(1)" },
            { transform: `translateX(${(dragged - dir * shift * 0.6).toFixed(1)}px) scale(0.9)`, opacity: 0, filter: "brightness(0.45)" },
          ],
          { duration: DUR.long, easing: css(CURVE.exit), fill: "forwards" }
        )
        .finished.then(() => dropAnimated(ghost), () => dropAnimated(ghost));
    }
    for (const n of [...box.children].filter((c) => !c.classList.contains("sd-nav") && !c.classList.contains("pz-pill") && c !== ghost)) {
      n.animate(
        [
          { transform: `translateX(${(dir * shift).toFixed(1)}px) scale(0.97)`, opacity: 0 },
          { transform: `translateX(${(dir * shift * 0.45).toFixed(1)}px) scale(0.985)`, opacity: 1, offset: 0.3 },
          { transform: "none", opacity: 1 },
        ],
        { duration: DUR.xl, easing: css(CURVE.out), fill: "backwards" }
      );
    }
    [h2, ...fresh.querySelectorAll(".sd-side:not(.is-leaving) > *")].forEach((n, i) =>
      n.animate(
        [
          { transform: `translateX(${dir * 16}px)`, opacity: 0 },
          { transform: "none", opacity: 1 },
        ],
        { duration: DUR.medium, delay: Math.min(i, 5) * 20, easing: css(CURVE.out), fill: "backwards" }
      )
    );
  }
  // 手機：在大圖上左右滑換張。圖跟著手指走；放開時拖過四分之一寬、或甩得夠快就換，不然彈回去。
  // 頭尾那張拉不太動（只跟三成）。上下滑照常捲彈窗（.sd-image 是 touch-action: pan-y）。
  sheet.sheet.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || !e.isPrimary) return;
    const box = e.target.closest?.(".sd-image");
    if (!box || box.dataset.zoomed === "true" || e.target.closest(".sd-nav, .pz-pill, button, a")) return;
    const content = [...box.children].filter((n) => !n.classList.contains("sd-nav") && !n.classList.contains("sd-ghost") && !n.classList.contains("pz-pill"));
    const x0 = e.clientX;
    const y0 = e.clientY;
    let axis = null;
    let dx = 0;
    let lastX = x0;
    let lastT = performance.now();
    let v = 0;
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const mx = ev.clientX - x0;
      const my = ev.clientY - y0;
      if (!axis) {
        if (Math.hypot(mx, my) < 8) return;
        axis = Math.abs(mx) > Math.abs(my) ? "x" : "y";
        if (axis === "x") box.setPointerCapture?.(e.pointerId);
      }
      if (axis !== "x") return;
      const now = performance.now();
      v = (ev.clientX - lastX) / Math.max(1, now - lastT);
      lastX = ev.clientX;
      lastT = now;
      dx = nav(mx < 0 ? 1 : -1) ? mx : mx * 0.3;
      for (const n of content) n.style.transform = `translateX(${dx.toFixed(1)}px) rotate(${(dx * 0.012).toFixed(2)}deg)`;
    };
    const end = () => {
      removeEventListener("pointermove", move, true);
      removeEventListener("pointerup", end, true);
      removeEventListener("pointercancel", end, true);
      if (axis !== "x" || !dx) return;
      const dir = dx < 0 ? 1 : -1;
      const flick = Math.abs(v) > 0.45 && Math.sign(v) === Math.sign(dx);
      if ((Math.abs(dx) > box.clientWidth * 0.25 || flick) && nav(dir)) return void go(dir, { dragged: dx });
      for (const n of content) {
        const from = n.style.transform;
        n.style.transform = "";
        if (!reducedMotion()) n.animate([{ transform: from }, { transform: "none" }], { duration: DUR.medium, easing: css(CURVE.settle) });
      }
    };
    addEventListener("pointermove", move, true);
    addEventListener("pointerup", end, true);
    addEventListener("pointercancel", end, true);
  });
  function onKey(e) {
    if (e.target?.closest?.("input, textarea, select, [contenteditable]")) return;
    // 只有這個彈窗在最上面時才換（上面又疊了牌的詳情就讓給它）。
    if (!sheet.sheet.isConnected || [...document.querySelectorAll(".overlay")].pop() !== sheet.sheet.closest(".overlay")) return;
    if (e.key === "ArrowLeft") (e.preventDefault(), go(-1));
    else if (e.key === "ArrowRight") (e.preventDefault(), go(1));
  }
  document.addEventListener("keydown", onKey, true);
  if (focus === "cards") {
    const cards = sheet.sheet.querySelector(".sd-cards");
    requestAnimationFrame(() => cards?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" }));
  }
  // 圖從牆上那一格長大到彈窗中間，關掉時縮回去（zoom.js）。牆可能在看的時候重畫，關的時候重新找那一格。
  cancelZoom = zoomFromThumb({
    from: () => document.querySelector(`#wall .shot[data-id="${CSS.escape(String(current.id))}"] .shot-frame > img:not(.shot-under)`),
    sheet: sheet.sheet,
    to: sheet.sheet.querySelector(".sd-image > img"),
    aspect: shot.width / shot.height,
  });
  // 關掉的動畫演完再收（先收的話，放大看著的圖會當場彈回原大小）。
  sheet.sheet.addEventListener("sheet-close", () => setTimeout(() => panZoomOf.get(sheet.sheet.querySelector(".shot-detail .sd-image"))?.destroy(), 1000), { once: true });
}

/* ================= 單張牌的詳情 ================= */

// into：同一個詳情視窗換成這張（從相關的牌點進來、或麵包屑回去）；trail：這個視窗之前看過的牌（舊→新）。
function showCard(tag, from, { shot = null, src = null, into = null, trail = [] } = {}) {
  const card = lib.byTag.get(tag);
  if (!card) return;
  if (card.custom) return showCustomCard(tag, from);
  // 成品詳情裡點一張抽到的牌：主鈕是「換掉這張重抽」（其他牌釘住、這張排除、同一顆種子抽一次）。
  const swapShot = from === "shot" && shot && shot.drawn.some((d) => d.tag === tag) ? shot : null;
  const srcNode = src || (from === "pool" ? poolNode(tag) : from === "library" ? libCardNode(tag) : null);
  // 牌飛進詳情：先趁來源還在畫面上量好（同一個視窗換牌時，被點的小牌會跟著舊內容拿掉）。
  // 關詳情時縮回來源：合成池、字盒的牌重畫過就照 tag 重新找同一張。
  const flight = detailFlight(srcNode, { back: from === "pool" ? () => poolNode(tag) : from === "library" ? () => libCardNode(tag) : null });
  // 同一個視窗換：標題、內文、按鈕列換新的；不然開新視窗。
  const show = into ? (title, body, opts) => swapSheet(into, title, body, opts.foot) : openSheet;
  const nameOf = (t) => (english ? String(t).replace(/_/g, " ") : lib.byTag.get(t)?.zh || t);
  const goTo = (next, nextTrail, node) => showCard(next, "related", { into: sheet, trail: trailTo(next, nextTrail), src: node });
  // 詳情裡那張大圖目前的位置（按鈕要讓牌從這裡飛去合成池／廢字簍）。
  const artNow = () => {
    const n = sheet.sheet.querySelector(".detail-art, .detail > .card");
    return n ? { node: n, rect: n.getBoundingClientRect() } : null;
  };
  const art = assets.art(tag);
  const facts = cardFacts(card, lex, data);
  const inPool = pool.has(tag);
  const banned = bans.has(tag);
  const sheet = show(
    card.zh,
    el(
      "div",
      { class: "detail" },
      // 從相關的牌一路點下來：「← 制服 › 水手服 › 這張」，點哪張回哪張，全在同一個視窗裡。
      relatedTrail(trail, tag, { nameOf, go: (i) => goTo(trail[i], trail.slice(0, i)) }),
      // 合成池裡的牌：最上面一排份量，橫跨整個寬度（手機調份量的地方；電腦也可以在牌上滾滾輪）。
      // 以前擠在右欄：手機上右欄只剩約 250px，五顆數字放不下、1.4 超出彈窗被切掉。
      inPool ? weightRow(weights.get(tag) || 1, (w) => setWeight(tag, w), el) : null,
      art ? el("div", { class: "detail-art" }, el("img", { src: art, alt: card.zh })) : cardNode(card, assets, { tagName: "div" }),
      el(
        "div",
        {},
        // 英文版的標題就是 tag：不再印一次。旁邊兩顆 Danbooru（看圖照現在的分級篩）。
        el("div", { class: "tag-line" }, english ? null : el("p", { class: "tag-en" }, card.tag), danbooruLinks(card.tag, { rating: ratingOf(settings) }), tagMapButton(() => openCardMap(tag, { sheet, trail, goTo, nameOf, from: artNow()?.node }))),
        el("dl", {}, facts.map(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]))
      )
    ),
    {
      foot: [
        // 池子裡的牌：帶入它的相關牌（跟右鍵同一個小面板）。按了帶入先關詳情，牌飛進合成池才看得到。
        inPool && !card.custom
          ? el("button", { class: "btn btn-ghost", type: "button", onclick: (e) => openPoolRelated(tag, e.currentTarget, { before: () => sheet.close() }) }, "帶入相關牌…")
          : null,
        card.suit === "chara" && !banned
          ? el(
              "button",
              {
                class: "btn btn-ghost",
                type: "button",
                onclick: () => {
                  const a = artNow();
                  sheet.close();
                  const added = favChars.toggle(tag);
                  toast(added ? `「${card.zh}」加進偏好角色` : `「${card.zh}」拿出偏好角色`);
                  if (added) flyToFav(a?.node);
                },
              },
              heartIcon(),
              favChars.has(tag) ? "從偏好角色拿掉" : "加入偏好角色"
            )
          : null,
        hand && !banned
          ? el(
              "button",
              {
                class: "btn btn-ghost",
                type: "button",
                onclick: () => {
                  sheet.close();
                  if (hand.has(tag)) hand.remove(tag);
                  else if (hand.add(tag)) toast(`「${card.zh}」加進偏好卡牌`);
                },
              },
              hand.has(tag) ? "從偏好卡牌拿掉" : "加入偏好卡牌"
            )
          : null,
        banned
          ? el("button", { class: "btn", type: "button", onclick: () => { unban(tag); sheet.close(); } }, "從廢字簍撿回來")
          : el("button", { class: "btn", type: "button", onclick: () => { const a = artNow(); sheet.close(); ban(tag, { from: a }); } }, "丟進廢字簍（不再抽到）"),
        inPool
          ? el("button", { class: "btn btn-pool", type: "button", onclick: () => { unpin(tag); sheet.close(); } }, "拿出合成池")
          : el("button", { class: swapShot ? "btn" : "btn btn-primary", type: "button", onclick: () => { const a = artNow(); sheet.close(); pin(tag); if (a) flyInto(tag, a.rect); } }, "放進合成池"),
        swapShot
          ? el("button", { class: "btn btn-primary reroll-card", type: "button", title: "這張成品的其他牌不動，只換掉這張（和跟它一起來的牌），種子照舊", onclick: (e) => rerollCard(swapShot, tag, e.currentTarget, () => sheet.close()) }, "換掉這張重抽")
          : null,
      ],
    }
  );
  // 相關的牌在說明下面、整寬。沒有資料就整區不出現。＋放進合成池，不關詳情。
  mountRelated(sheet.sheet.querySelector(".detail"), {
    tag,
    assets,
    context: relatedContext,
    flag: (c) => (pool.has(c.tag) ? { kind: "pool", text: "池中" } : null),
    pressed: (c) => pool.has(c.tag),
    addLabel: (c) => (pool.has(c.tag) ? `已經在合成池：${c.zh}` : `放進合成池：${c.zh}`),
    onAdd: (c) => {
      if (!pool.has(c.tag)) pin(c.tag);
    },
    onOpen: (c, node) => goTo(c.tag, [...trail, tag], node),
  });
  flight?.(sheet.sheet);
}

/**
 * 詳情攤開成牌系（tagmap-view.js，用到才載）：池子就是合成池，＋放進／拿出，會擠掉誰照放牌的規則算。
 * 關掉時中間換過牌，詳情就換成最後那張（麵包屑接著走過的路）。
 */
function openCardMap(tag, { sheet, trail, goTo, nameOf, from }) {
  import("./tagmap-view.js")
    .then((m) =>
      m.openTagMap({
        tag,
        lex,
        data,
        assets,
        from,
        trail,
        context: relatedContext,
        pool: () => pool,
        tray: () => [...pool],
        trayName: "合成池",
        bans: () => bans,
        pinOpts: () => pinOpts(),
        nameOf,
        flag: (c) => (pool.has(c.tag) ? { kind: "pool", text: "池中" } : null),
        pressed: (c) => pool.has(c.tag),
        addLabel: (c) => (pool.has(c.tag) ? `把「${c.zh}」拿出合成池` : `放進合成池：${c.zh}`),
        onAdd: (c) => (pool.has(c.tag) ? unpin(c.tag) : pin(c.tag)),
        onClose: ({ tag: last, trail: path }) => {
          if (last !== tag && sheet?.sheet?.isConnected) goTo(last, path);
        },
      })
    )
    .catch((err) => toast(friendlyError(err)));
}

/** 相關的牌顯示、補相關牌挑牌共用的過濾：禁用角色、HARD_BANNED、分級、廢字簍、自製牌、詞庫裡沒有的。 */
function relatedContext() {
  return {
    card: (name) => lib.byTag.get(name),
    hardBanned: HARD_BANNED,
    characterBan: data.characterBan || [],
    trash: () => bans,
    ratingBlocked: (c) => ratingBlocked(c.item, ratingOf(settings)),
    custom: (c) => !!(c.custom || c.suit === "custom" || isCustomTag(c.tag)),
  };
}

/**
 * 合成池裡一張牌的「帶入相關牌」小面板（右鍵；詳情裡也有一顆）。設定跟更多規則的補相關牌同一份（幾個點以上、最多幾張）。
 * 會擠掉池子裡已經有的牌的不挑（不拿你放的牌去換）；按了帶入，牌從預覽小籤一張接一張飛進合成池。
 */
function openPoolRelated(tag, anchor, { before = null } = {}) {
  const card = lib.byTag.get(tag);
  if (!card) return;
  const rf = settings.relatedFill || { dots: 2, max: 3 };
  openRelatedFill(anchor, {
    name: english ? String(tag).replace(/_/g, " ") : card.zh,
    nameOf: (c) => (english ? String(c.tag).replace(/_/g, " ") : c.zh),
    dots: rf.dots,
    max: rf.max,
    pick: async (dots) => {
      const got = await pickRelated([tag], { dots, ctx: relatedContext(), exclude: [...pool] });
      const out = [];
      let sim = new Set(pool);
      for (const it of got) {
        const next = applyPin(lex, sim, bans, it.tag, pinOpts());
        if ([...sim].some((t) => !next.pinned.has(t))) continue;
        sim = next.pinned;
        out.push(it);
        if (out.length >= FILL_MAX) break;
      }
      return out;
    },
    onChange: (v) => setSettings({ relatedFill: { ...settings.relatedFill, dots: v.dots, max: v.max } }),
    onBring: (items, from) => {
      before?.();
      // 一張接一張：跟字盒點牌飛進池子同一套（flyInto），間隔 90ms；落地的聲音 pin 自己會放。
      items.forEach((it, i) =>
        setTimeout(() => {
          if (pool.has(it.tag) || bans.has(it.tag)) return;
          pin(it.tag);
          flyInto(it.tag, from.get(it.tag) || null);
        }, (before ? 200 : 0) + i * 90)
      );
      toast(`帶入 ${items.length} 張相關牌`);
    },
  });
}

/** 打開詳情：圖從點的那張牌飛進彈窗裡的大圖（落點量的是彈窗進場動畫結束後的位置）。 */
function flyToDetail(src, sheetEl) {
  // 跟卡冊共用 motion.js 的 detailFlight（先量來源、再飛進詳情的大圖）。
  detailFlight(src)?.(sheetEl);
}

/* ================= 廢字簍 ================= */

function renderTrash(bump, { arriving = null } = {}) {
  const t = $("trash");
  t.querySelector("b").textContent = bans.size;
  t.setAttribute("aria-label", `廢字簍：封鎖了 ${bans.size} 個字，點開可以一直點字盒的牌丟進來`);
  trashPanel?.sync([...bans].filter((x) => lib.byTag.has(x)), { arriving });
  if (bump && !reducedMotion()) {
    t.animate([{ transform: "scale(1)" }, { transform: "scale(1.15)" }, { transform: "scale(1)" }], { duration: DUR.short, easing: css(CURVE.out) });
  }
}

let trashPanel = null;

/** 廢字簍的面板（trash-panel.js）：不擋畫面，開著的時候點字盒的牌就丟進來。 */
function buildTrashPanel() {
  trashPanel = createTrashPanel({
    anchor: $("trash"),
    makeNode: (t) => cardNode(lib.byTag.get(t), assets),
    onRescue: (t) => unban(t),
    homeOf: (t) => libCardNode(t),
    onRescueAll: () => {
      if (!bans.size) return;
      const was = [...bans];
      bans = new Set();
      commitPins();
      renderTrash();
      sfx.lift();
      toast(`${was.length} 個字都撿回來了`, {
        action: {
          label: "復原",
          key: "Z",
          run: () => {
            bans = new Set([...was.filter((x) => lib.byTag.has(x)), ...bans]);
            commitPins();
            renderTrash(true);
          },
        },
      });
    },
    onToggle: (open) => {
      if (open && hand?.editing) hand.toggleEdit(false);
      if (open && isAiSkipEditing()) stopAiSkipEditing();
      if (open) sfx.lift();
      updatePickerFoot();
    },
    decorate: (node, t) => drag.attach(node, { tag: t, from: "trash" }),
  });
}

/* ================= 拖曳 ================= */

const libCardNode = (tag) => [...$("lib-grid").querySelectorAll(".card")].find((n) => n.dataset.tag === tag) || null;

function reorderPin(tag, to) {
  if (!to || to === tag || !pool.has(tag)) return false;
  const owners = customOwners();
  const keys = [...pool].filter(tag => !owners.has(tag));
  const index = keys.indexOf(to);
  if (index < 0 || !keys.includes(tag)) return false;
  keys.splice(keys.indexOf(tag), 1);
  keys.splice(index, 0, tag);
  const before = stepBefore();
  const positions = new Map(keys.map((key, i) => [key, i]));
  const rank = tag => positions.get(owners.get(tag) || tag);
  pool = new Set([...pool].sort((a, b) => rank(a) - rank(b)));
  orderedPins = true;
  commitPins();
  rememberStep("已復原卡牌順序", before);
  return poolNode(tag);
}

// 拖曳的鍵盤等價操作，用同一份排序與復原紀錄。
$("pool-well").addEventListener("keydown", e => {
  if (!e.altKey || e.ctrlKey || e.metaKey || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const card = e.target.closest(".card[data-tag]");
  if (!card) return;
  e.preventDefault();
  e.stopPropagation();
  const list = [...$("pool-well").querySelectorAll(".pool-slot .card[data-tag]")];
  const to = list[list.indexOf(card) + (e.key === "ArrowLeft" ? -1 : 1)];
  if (!to) return refuse(card);
  const moved = reorderPin(card.dataset.tag, to.dataset.tag);
  if (moved) moved.focus({ preventScroll: true });
});

function reorderTarget(x, y) {
  return [...$("pool-well").querySelectorAll(".pool-slot .card")].find(n => {
    const r = n.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  });
}
const drag = createDrag({
  zones: () => [
    // 偏好角色：角色牌拖起來時，畫面右緣的愛心滑出來當落點（fav-chars.js）。浮在最上面，先認。
    favZone((t) => lib.byTag.get(t)?.suit === "chara"),
    // 偏好卡牌的群組膠囊（在托盤標頭裡，比托盤先認）：托盤、字盒的牌拖上去就放進那一組。
    ...(hand?.groupZones() || []),
    // 偏好卡牌：字盒、合成池的牌都可以拖進來（托盤浮在卡池上面，所以排第一個先認；池裡的等於收回手牌）。
    // 托盤上的牌拖一拖又放回托盤：當作沒拖（不能穿過托盤掉到底下的卡池）。
    { id: "hand", el: hand?.el, accepts: (p) => !!hand && p.from !== "trash" },
    // 面板開著：拖進面板也是丟進廢字簍（落在面板裡那一格）。
    { id: "trash-panel", el: trashPanel?.el, accepts: (p) => !!trashPanel?.isOpen && p.from !== "trash" },
    { id: "reorder", el: $("pool-well"), accepts: p => p.from === "pool" && !p.library && matchMedia("(min-width: 64rem)").matches },
    { id: "pool", el: $("pool-well"), accepts: (p) => p.from !== "pool" },
    // 丟進廢字簍：影子縮小、轉著被吸進去（drag.js 的 sink）。
    { id: "trash", el: $("trash"), accepts: (p) => p.from !== "trash", sink: true },
    { id: "library", el: $("library"), accepts: (p) => p.from === "pool" || p.from === "hand" || p.from === "trash" },
  ],
  // 拖著經過托盤：要插進去的那一格先空出來。
  onMove: (zone, p, x, y) => {
    hand?.hover(zone === "hand" ? x : null, p.tag);
    if (p.from !== "pool") return;
    const prev = $("pool-well").querySelector(".order-target");
    const next = zone === "reorder" ? reorderTarget(x, y) : null;
    if (prev === next) return;
    prev?.classList.remove("order-target");
    next?.classList.add("order-target");
  },
  // 回傳落點：影子飛到那張牌的位置落下（drag.js）。
  // 托盤上的牌長按：開牌的選單（放進群組、看詳情…）；其他的照舊開詳情。
  onHold: (p, node) => {
    if (p.from === "hand" && hand?.menuAt(p.tag, node)) return;
    showCard(p.tag, p.from === "pool" || p.from === "library" ? p.from : null);
  },
  onDrop: (p, zone, at) => {
    if (zone === "reorder") {
      const to = reorderTarget(at.x, at.y)?.dataset.tag;
      return reorderPin(p.tag, to);
    }
    if (zone === "favchars") return dropToFav(p.tag, zh(p.tag));
    if (zone.startsWith("favgroup:")) return hand.dropToGroup(zone.slice(9), p.tag);
    if (zone === "hand") {
      // 放在哪就插在哪（托盤上的牌＝換位置）；滿了收不下，影子彈回原位。
      if (!hand.drop(p.tag, at?.x)) return false;
      if (p.from === "pool") {
        hand.arriveAt(p.tag, 0);
        unpin(p.tag, { viaDrag: true });
      }
      return hand.nodeOf(p.tag);
    }
    if (zone === "library" && p.from === "hand") {
      hand.remove(p.tag, { quiet: true });
      return libCardNode(p.tag);
    }
    if (zone === "pool") {
      if (bans.has(p.tag)) bans.delete(p.tag);
      pin(p.tag);
      return poolNode(p.tag);
    }
    if (zone === "trash-panel") {
      ban(p.tag, { viaDrag: true });
      announce(`「${zh(p.tag)}」丟進廢字簍了，之後不會抽到`);
      return trashPanel.nodeOf(p.tag);
    }
    if (zone === "library" && p.from === "trash") {
      unban(p.tag);
      return libCardNode(p.tag);
    }
    if (zone === "trash") {
      // 廢字簍自己會跳一下、數字加一；畫面上不用再多一個提示。
      ban(p.tag, { viaDrag: true });
      announce(`「${zh(p.tag)}」丟進廢字簍了，之後不會抽到`);
      return null;
    }
    if (zone === "library") {
      unpin(p.tag, { viaDrag: true });
      return libCardNode(p.tag);
    }
    return null;
  },
});

/* ================= 鍵盤 ================= */

function onKey(e) {
  if (handleLoraKeys(e) || wfHandleKeys(e) || discord?.keys(e)) return;
  const t = e.target;
  const typing = t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA");
  // Ctrl+Z（Mac 的 ⌘Z）跟 Z 一樣：疊印台兩個都能撤回，從那邊過來的人會本能按 Ctrl+Z。
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === "z" || e.key === "Z") && !typing && !anyOverlay()) {
    if (runToastAction("Z") || undoLastStep()) e.preventDefault();
    return;
  }
  if (anyOverlay() || e.ctrlKey || e.metaKey || e.altKey) return;
  // 生圖中、焦點在搜尋框這類輸入框裡，Esc 照樣能停（快捷鍵說明寫「Esc：停下來」）。
  // 搜尋框、文字框裡還有字時先讓框自己處理（搜尋框的 Esc 是清掉字），清空了再按一次才停。
  const clears = t && t.tagName === "INPUT" && (t.type === "search" || t.type === "text") && t.value;
  if (typing && e.key === "Escape" && !clears && busyNow()) {
    e.preventDefault();
    return stopAll({ say: true });
  }
  // 字盒搜尋已經空了、沒在生圖：再按 Esc 離開搜尋框，焦點交給「抽並生圖」（2026-11-20 外部檢查：
  // 找完牌按 Esc 再按 P，P 被打進搜尋框）。之後 P、G 直接能用，Tab 也從抽牌那排接著走。
  if (typing && e.key === "Escape" && !clears && t.id === "lib-q") {
    e.preventDefault();
    t.blur();
    $("go-bar")?.querySelector(".btn-primary")?.focus({ preventScroll: true });
    return;
  }
  if (typing) return;
  // 按住不放：鍵盤自動重複一秒三十次，每一下都會排一輪（drawBatch 連按就是各抽一輪），按住 G 會排進幾十輪。只認第一下。
  if (e.repeat && (e.key === "g" || e.key === "G" || e.key === "p" || e.key === "P" || e.key === "x" || e.key === "X")) {
    e.preventDefault();
    return;
  }
  if (e.key === "g" || e.key === "G") {
    e.preventDefault();
    drawBatch(true);
  } else if (e.key === "p" || e.key === "P") {
    e.preventDefault();
    drawBatch(false);
  } else if ((e.key === "x" || e.key === "X") && skipByKey()) {
    e.preventDefault();
  } else if (e.key === "Escape" && trashPanel?.isOpen) {
    trashPanel.close();
    $("trash").focus({ preventScroll: true });
  } else if (e.key === "Escape" && busyNow()) {
    stopAll({ say: true });
  } else if ((e.key === "z" || e.key === "Z") && (runToastAction("Z") || undoLastStep())) {
    // 提示上有「復原」（清空合成池、撤下成品、拿出偏好卡牌）：Z 就是按它。
    // 沒有的話撿回剛才封鎖、拿出的那一張（undoLastStep）。
    e.preventDefault();
  } else if (e.key === "/") {
    e.preventDefault();
    $("lib-q").focus();
  }
}

watchGoBar();
// 聲音開關（跟疊印台同一個設定）。
{
  const snd = $("sound-btn");
  const syncSound = () => {
    snd.setAttribute("aria-pressed", sfx.on ? "true" : "false");
    const label = sfx.on ? "聲音：開（點一下關掉）" : "聲音：關（點一下打開）";
    snd.setAttribute("aria-label", label);
    snd.title = label;
    snd.innerHTML = sfx.on
      ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>`
      : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9.5l5 5M22 9.5l-5 5"/></svg>`;
  };
  syncSound();
  snd.addEventListener("click", () => {
    sfx.on = !sfx.on;
    syncSound();
    if (sfx.on) sfx.deal(3);
  });
}
$("trash").addEventListener("click", () => trashPanel?.toggle());
$("trash").setAttribute("aria-controls", "trash-panel");
$("trash").setAttribute("aria-expanded", "false");
// 76px 的圓鈕裡，英文「Blocked cards」折成兩行、cards 壓到圓的下緣：鈕上只寫 Blocked（面板標題照舊）。
$("trash").innerHTML = ICONS.trash + `<b>0</b><span>${english ? "Blocked" : "廢字簍"}</span>`;
// 牌組：合成池存成一組、或套用存過的（decks.js；伺服器上一份，手機電腦共用）。
$("pool-decks").addEventListener("click", () =>
  openDecks({ where: "合成池", current: () => [...pool], weightsNow: () => Object.fromEntries(weights), has: (t) => lib.byTag.has(t), zh, apply: applyDeck, paste: () => openPastePool() })
);

// 貼上提示詞變成牌（paste-prompt.js）：合成池旁的「貼上」、牌組面板裡、電腦上在空白處按 Ctrl+V。
function openPastePool(text = "") {
  if (!data || !lib) return;
  openPaste({
    where: "合成池",
    text,
    lexTags: data.tags.map((t) => t.tag),
    banned: data.characterBan || [],
    isCard: (t) => lib.byTag.has(t),
    zh,
    apply: (tags, { replace, weights: w }) => applyCards(tags, { replace, label: "貼上的提示詞", weights: w }),
    // 合成池照樣收（牌上蓋「分級擋掉」、抽的時候不用），預覽先說。
    off: (t) => (ratingBlocked(lib.byTag.get(t).item, ratingOf(settings)) ? `${RATING_LABEL[settings.rating]}用不了` : bans.has(t) ? "在廢字簍" : null),
  });
}
$("pool-paste").addEventListener("click", () => openPastePool());
$("pool-ai-clear")?.addEventListener("click", () => {
  const toRemove = [...aiFilled].filter((t) => pool.has(t));
  if (!toRemove.length) return;
  const before = { orderedPins, pool: [...pool], bans: [...bans], weights: new Map(weights), ai: [...aiFilled] };
  for (const t of toRemove) pool.delete(t);
  aiFilled.clear();
  saveAiFilled();
  poolNote = null;
  commitPins();
  const kept = pool.size;
  poolUndoToast(
    english
      ? kept
        ? `Cleared ${toRemove.length} smart-filled cards · back to your ${kept} picks`
        : `Cleared ${toRemove.length} smart-filled cards`
      : kept
        ? `已清掉 ${toRemove.length} 張補牌，回到原本自選的 ${kept} 張`
        : `已清掉 ${toRemove.length} 張補牌`,
    {
      label: t("復原"),
      run: () => {
        orderedPins = before.orderedPins;
        pool = new Set(poolBack(before.pool).filter((t) => lib.byTag.has(t)));
        bans = bansBack(before.bans);
        weights = before.weights;
        aiFilled.clear();
        for (const t of before.ai) if (pool.has(t)) aiFilled.add(t);
        saveAiFilled();
        commitPins();
      },
    }
  );
});

// 補牌跳過清單有異動時，同步更新字盒卡面標記與底部狀態列
onAiSkipChange(() => {
  markAiSkipGrid($("lib-grid"));
  updatePickerFoot();
});

// AI補牌（pool-complete.js）：本地小模型看目前池子推演最合拍的補牌（零延遲、免顯卡）。
$("pool-ai-fill")?.addEventListener("click", () => {
  if (!data || !lib || !lex) return;
  const anchor = $("pool-ai-fill");
  // 這次打開面板後單點的牌：下一批建議要配著它們算，「換成這批」也留著；「AI」記號照樣有，清掉補牌清得到。
  const picked = new Set();
  const currentAiList = () => [...aiFilled].filter((t) => pool.has(t) && !picked.has(t));
  const heatRoll = randomSeed(); // 尺度隨機：第一批還沒有種子，每次打開面板擲一次
  openPoolComplete(anchor, {
    getAiCount: () => currentAiList().length,
    isRatingFree: () => !!settings.ratingFree,
    initialAvoid: () => currentAiList(),
    tagLabel: (tag) => {
      const c = lib.byTag.get(tag);
      return english ? String(tag).replace(/_/g, " ") : c?.zh || tag;
    },
    onSkipEditChange: (editing) => {
      if (editing) {
        if (hand?.editing) hand.toggleEdit(false);
        if (trashPanel?.isOpen) trashPanel.close();
      }
      markAiSkipGrid($("lib-grid"));
      updatePickerFoot();
    },
    nameOf: (it) => {
      const c = lib.byTag.get(it.tag);
      return english ? String(it.tag).replace(/_/g, " ") : c?.zh || it.zh || it.tag;
    },
    query: async ({ section, mode, style, quality, chain, freeRatingFull, seed, avoid, sceneHistory, handHistory, limit, signal }) => {
      const r = ratingOf(settings);
      const aiRating = settings.ratingFree ? "free" : r;
      // 若池裡已有補牌，以「使用者自選的骨架牌」為推演基準（不會被上次補牌越滾越偏，方便一鍵換批）
      const hasAi = currentAiList().length > 0;
      const baseSet = hasAi ? new Set([...pool].filter((t) => !aiFilled.has(t) || picked.has(t))) : new Set(pool);
      const queryTags = [...baseSet].filter((tag) => !isCustomTag(tag));
      const aiHeat = aiHeatOf(lex, settings, queryTags, Number(seed) || heatRoll);
      const era = aiEraOf(lex, settings, queryTags, Number(seed) || heatRoll);
      const ctxTags = aiContextTags(baseSet, r);
      const skipSet = new Set(readAiSkip());
      const resp = await fetch("/api/complete", {
        signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tags: ctxTags.length ? [...new Set([...queryTags, ...ctxTags])] : queryTags,
          heat: aiHeat.heat,
          ...(aiHeat.heatFlags ? { heatFlags: aiHeat.heatFlags } : {}),
          ...(aiHeat.heatCap ? { heatCap: aiHeat.heatCap } : {}),
          need: aiHeat.need,
          rating: aiRating,
          ...(settings.ratingFree ? { pickedRating: ratingOf({ ...settings, ratingFree: false }), ...(freeRatingFull ? { pickedFull: true } : {}) } : {}),
          era,
          section,
          mode,
          style,
          quality: quality === "top" ? "top" : "neutral",
          chain: !!chain,
          keepMutex: settings.pinMutex === false,
          companions: settings.pinCompanions !== false,
          eraMix: !!settings.eraMix,
          seed: Number(seed) || 0,
          avoid: Array.isArray(avoid) ? avoid : [],
          sceneHistory,
          ...(Array.isArray(handHistory) ? { handHistory } : {}),
          reroll: Number(seed) > 0,
          targetCount: limit || 12,
          limit: chain ? Math.min(50, Math.max((limit || 12) + 4, 16)) : Math.min(60, Math.max((limit || 24) + 12, 36)),
          exclude: [...new Set([...bans, ...skipSet, ...aiHeat.exclude, ...castExclude(lex, settings, queryTags)])],
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      const raw = Array.isArray(json.items) ? json.items : [];
      const safeItems = [];
      for (const it of raw) {
        const card = lib.byTag.get(it.tag);
        if (!card || baseSet.has(it.tag) || bans.has(it.tag) || skipSet.has(it.tag)) continue;
        if (ratingBlocked(card.item, r)) continue;
        const next = applyPin(lex, baseSet, bans, it.tag, pinOpts());
        if ([...baseSet].some((t) => !next.pinned.has(t))) continue;
        safeItems.push(it);
        if (safeItems.length >= (limit || 50)) break;
      }
      return {
        available: json.available !== false,
        reason: json.reason || "",
        hasDarkroom: !!json.hasDarkroom,
        hasQualityCond: !!json.hasQualityCond,
        oovUsed: Number(json.oovUsed) || 0,
        oovTags: Array.isArray(json.oovTags) ? json.oovTags : [],
        ms: Number(json.ms) || 0,
        poolCount: queryTags.length,
        items: safeItems,
      };
    },
    onPickOne: (it, rect) => {
      if (pool.has(it.tag) || bans.has(it.tag) || !lib.byTag.has(it.tag)) return false;
      const next = applyPin(lex, pool, bans, it.tag, pinOpts());
      for (const t of next.pinned) if (!pool.has(t)) {
        aiFilled.add(t);
        picked.add(t);
      }
      saveAiFilled();
      pin(it.tag);
      flyInto(it.tag, rect || null);
      return true;
    },
    onBring: (items) => {
      const added = [];
      let sim = new Set(pool);
      for (const it of items) {
        if (sim.has(it.tag) || bans.has(it.tag) || !lib.byTag.has(it.tag)) continue;
        const next = applyPin(lex, sim, bans, it.tag, pinOpts());
        if ([...sim].some((t) => !next.pinned.has(t))) continue;
        sim = next.pinned;
        added.push(it.tag);
      }
      if (added.length) {
        applyCards(added, { replace: false, label: "AI補牌", markAi: true });
      }
    },
    onReplace: (items) => {
      const before = { orderedPins, pool: [...pool], bans: [...bans], weights: new Map(weights), ai: [...aiFilled] };
      const anchors = new Set([...pool].filter((t) => !aiFilled.has(t) || picked.has(t)));
      const added = [];
      let sim = new Set(anchors);
      let banned = new Set(bans);
      for (const it of items) {
        if (sim.has(it.tag) || banned.has(it.tag) || !lib.byTag.has(it.tag)) continue;
        const next = applyPin(lex, sim, banned, it.tag, pinOpts());
        if ([...anchors].some((t) => !next.pinned.has(t))) continue;
        sim = next.pinned;
        banned = next.userBanned;
        added.push(it.tag);
      }
      if (!added.length) return;
      pool = sim;
      bans = banned;
      aiFilled.clear();
      for (const t of pool) if (!anchors.has(t) || picked.has(t)) aiFilled.add(t);
      saveAiFilled();
      poolNote = null;
      commitPins();
      if (!reducedMotion()) {
        [...$("pool-well").querySelectorAll(".card")]
          .filter((c) => aiFilled.has(c.dataset.tag))
          .forEach((c, i) =>
            c.animate(
              [{ opacity: 0, transform: "translateY(-16px) scale(0.95)" }, { opacity: 1, transform: "none" }],
              { duration: DUR.long, delay: Math.min(i, 10) * 35, easing: css(CURVE.settle), fill: "backwards" }
            )
          );
        sfx.deal?.(Math.min(6, added.length + 1));
      }
      poolUndoToast(
        english
          ? `Swapped to ${added.length} new smart-filled cards (kept your ${anchors.size} picks)`
          : `已換成這批 ${added.length} 張補牌（保留原本自選的 ${anchors.size} 張）`,
        {
          label: t("復原"),
          run: () => {
            orderedPins = before.orderedPins;
            pool = new Set(poolBack(before.pool).filter((t) => lib.byTag.has(t)));
            bans = bansBack(before.bans);
            weights = before.weights;
            aiFilled.clear();
            for (const t of before.ai) if (pool.has(t)) aiFilled.add(t);
            saveAiFilled();
            commitPins();
          },
        }
      );
    },
  });
});
// 從圖變成牌（quick-parse.js）：圖拖進來、在空白處貼圖、或按「從圖」選一張；認出來的牌加進合成池（可以換成）。
mountQuickParse({
  where: "合成池",
  button: $("pool-image"),
  lexTags: () => data.tags.map((t) => t.tag),
  banned: () => data.characterBan || [],
  isCard: (t) => lib.byTag.has(t),
  zh,
  card: (t) => lib.byTag.get(t),
  assets: () => assets,
  off: (t) => (ratingBlocked(lib.byTag.get(t).item, ratingOf(settings)) ? `${RATING_LABEL[settings.rating]}用不了` : bans.has(t) ? "在廢字簍" : null),
  apply: (tags, { replace, context = [] }) => applyCards(tags, { replace, label: "從圖認出的牌", context }),
  ready: () => !!(data && lib && assets),
  blocked: () => pickerOpen,
});
$("pool-to-fuse").replaceChildren(transferLabel("fuse"));
$("pool-to-fuse").addEventListener("click", (e) => {
  e.preventDefault();
  const amounts = Object.fromEntries(weights);
  reviewFuseTransfer(pool, amounts, lib, data, lex, zh, () => {
    if (!pool.size || !S.handOffFuse(pool, amounts, "", parseContext)) return toast("牌沒帶過去：瀏覽器存不了資料。要留的牌先存成牌組。", { ms: 6000 });
    location.href = "fuse.html";
  });
});
listenPaste((text) => {
  if (document.activeElement?.closest?.("#pool-type")) return;
  if (!pickerOpen) openPastePool(text);
});

// 合成池「卡牌 ｜ 打字」模式切換與行內打字稿紙（pool-type.js）
const typeUndoStack = [];
// 打字模式的復原只退打字做的事。記著上一次打字動作做完的樣子：之後在別處動過池子或廢字簍，
// 舊的那幾步就不算了 —— 以前 Ctrl+Z 會整份蓋回很久以前，後來放的牌、封鎖的字一起不見（2026-12-24）。
// 份量不算：打字時調份量本來就不進這疊，不能因為調過就退不了。
let typeAfter = "";
let typePushed = false;
const typeKey = () => JSON.stringify([[...pool], [...bans].sort(), freeTerms]);
/** 會動到池子的打字動作都包一層：真的做了事，才記下做完的樣子。 */
const typed = (fn) => (...args) => {
  typePushed = false;
  const out = fn(...args);
  if (typePushed) typeAfter = typeKey();
  return out;
};
function pushTypeUndo() {
  if (typeUndoStack.length && typeKey() !== typeAfter) typeUndoStack.length = 0;
  typePushed = true;
  typeUndoStack.push({
    orderedPins,
    pool: [...pool],
    bans: [...bans],
    weights: new Map(weights),
    ai: [...aiFilled],
    freeTerms: [...freeTerms],
  });
  if (typeUndoStack.length > 30) typeUndoStack.shift();
}
function reorderPoolInsert(beforePoolSet, nextPinned, insertAt) {
  const beforeVisible = [...beforePoolSet].filter((t) => lib?.byTag.has(t) && !isCustomTag(t));
  const addedNow = [...nextPinned].filter((t) => !beforePoolSet.has(t));
  if (typeof insertAt !== "number" || insertAt >= beforeVisible.length || !addedNow.length) {
    return { pinned: nextPinned, addedCount: addedNow.length };
  }
  const anchorTag = beforeVisible[insertAt];
  const ordered = new Set();
  let inserted = false;
  for (const t of nextPinned) {
    if (addedNow.includes(t)) continue;
    if (!inserted && t === anchorTag) {
      for (const a of addedNow) ordered.add(a);
      inserted = true;
    }
    ordered.add(t);
  }
  if (!inserted) for (const a of addedNow) ordered.add(a);
  orderedPins = true;
  return { pinned: ordered, addedCount: addedNow.length };
}

const typeEraRoll = randomSeed(); // 打字時的補牌提示：勾好幾個時代時挑哪一個，整頁用同一次的結果，提示才不會一直跳
poolType = mountPoolType($("pool-type"), {
  getState: () => {
    const r = ratingOf(settings);
    const owner = customOwners();
    const visiblePool = [...pool].filter((t) => lib?.byTag.has(t) && !owner.has(t) && !isCustomTag(t));
    const blockedSet = new Set(visiblePool.filter((t) => ratingBlocked(lib.byTag.get(t).item, r)));
    return {
      pool: visiblePool,
      weights,
      aiFilled,
      carriedBy: lastCarriedBy,
      clashing: lastClashing,
      freeTerms,
      freeEnabled: poolFreeEnabled,
      blockedSet,
    };
  },
  getLibrary: () =>
    data && lib
      ? {
          tags: data.tags.map((it) => it.tag),
          byTag: lib.byTag,
          zh,
          banned: data.characterBan || [],
        }
      : null,
  onAddTag: typed((tag, { weight = 1, asAi = false, insertAt } = {}) => {
    if (!lib?.byTag.has(tag) || HARD_BANNED.includes(tag) || bans.has(tag)) return 0;
    if (pool.has(tag)) {
      if (weight && weight !== 1) setWeight(tag, weight);
      return 0;
    }
    pushTypeUndo();
    const beforePool = new Set(pool);
    const next = applyPin(lex, pool, bans, tag, pinOpts());
    const { pinned, addedCount } = reorderPoolInsert(beforePool, next.pinned, insertAt);
    pool = pinned;
    bans = next.userBanned;
    if (weight && weight !== 1) weights.set(tag, weight);
    if (asAi) {
      for (const t of pool) if (!beforePool.has(t)) aiFilled.add(t);
      saveAiFilled();
    }
    poolNote = null;
    commitPins();
    return addedCount;
  }),
  onAddBatch: typed((items, { asAi = false, insertAt } = {}) => {
    if (!lib || !lex) return 0;
    const beforePool = new Set(pool);
    let pinned = new Set(pool);
    let banned = new Set(bans);
    let added = 0;
    for (const it of items) {
      const tag = it.tag;
      if (!tag || pinned.has(tag) || banned.has(tag) || HARD_BANNED.includes(tag) || !lib.byTag.has(tag)) continue;
      const next = applyPin(lex, pinned, banned, tag, pinOpts());
      if (asAi && [...pinned].some((t) => !next.pinned.has(t))) continue;
      pinned = next.pinned;
      banned = next.userBanned;
      if (it.weight && it.weight !== 1) weights.set(tag, it.weight);
      added++;
    }
    if (!added) return 0;
    pushTypeUndo();
    const reordered = reorderPoolInsert(beforePool, pinned, insertAt);
    pool = reordered.pinned;
    bans = banned;
    if (asAi) {
      for (const t of pool) if (!beforePool.has(t)) aiFilled.add(t);
      saveAiFilled();
    }
    poolNote = null;
    commitPins();
    return reordered.addedCount;
  }),
  onRemoveTag: typed((tag) => {
    if (!pool.has(tag)) return;
    pushTypeUndo();
    pool.delete(tag);
    aiFilled.delete(tag);
    saveAiFilled();
    poolNote = null;
    commitPins();
  }),
  onPromoteAi: (tag) => promoteAiCard(tag),
  onStepWeight: (tag, dir) => {
    const cur = weights.get(tag) || 1;
    const next = stepWeight(cur, dir);
    if (next !== cur) setWeight(tag, next);
  },
  onSetFreeEnabled: (v) => setPoolFreeEnabled(v),
  onAddFreeTerm: typed((text, insertAt) => {
    const clean = String(text || "").trim();
    if (!clean) return false;
    if (freeTerms.some((x) => x.toLowerCase() === clean.toLowerCase())) return false;
    pushTypeUndo();
    const next = [...freeTerms];
    if (typeof insertAt === "number" && insertAt >= 0 && insertAt < next.length) next.splice(insertAt, 0, clean);
    else next.push(clean);
    freeTerms = next;
    saveFreeTerms();
    renderPool();
    return true;
  }),
  onRemoveFreeTerm: typed((text) => {
    const next = freeTerms.filter((x) => x !== text);
    if (next.length === freeTerms.length) return;
    pushTypeUndo();
    freeTerms = next;
    saveFreeTerms();
    renderPool();
  }),
  onReplaceFreeTerm: typed((oldText, newTag) => {
    pushTypeUndo();
    freeTerms = freeTerms.filter((x) => x !== oldText);
    saveFreeTerms();
    if (lib?.byTag.has(newTag) && !pool.has(newTag) && !bans.has(newTag)) {
      const next = applyPin(lex, pool, bans, newTag, pinOpts());
      pool = next.pinned;
      bans = next.userBanned;
      poolNote = null;
      commitPins();
    } else {
      renderPool();
    }
  }),
  onUndo: () => {
    if (typeUndoStack.length && typeKey() !== typeAfter) typeUndoStack.length = 0;
    const snap = typeUndoStack.pop();
    if (!snap) return false;
    const now = new Map([...pool].map((t) => [t, weights.get(t) ?? 1]));
    orderedPins = snap.orderedPins;
    pool = new Set(snap.pool.filter((t) => lib?.byTag.has(t)));
    bans = new Set(snap.bans);
    // 兩邊都在的牌留現在的份量（後來調的），只有退回來的那幾張用當時的。
    weights = new Map([...pool].map((t) => [t, now.get(t) ?? snap.weights.get(t) ?? 1]).filter(([, w]) => w !== 1));
    freeTerms = [...snap.freeTerms];
    saveFreeTerms();
    aiFilled.clear();
    for (const t of snap.ai) if (pool.has(t)) aiFilled.add(t);
    saveAiFilled();
    poolNote = null;
    commitPins();
    typeAfter = typeKey();
    return true;
  },
  queryGhost: async ({ signal } = {}) => {
    if (!data || !lib || !lex) return { items: [], available: false };
    const r = ratingOf(settings);
    const aiRating = settings.ratingFree ? "free" : r;
    let savedStyle = "base";
    let savedMode = "balanced";
    let savedQuality = "neutral";
    let savedFreeFull = false;
    try {
      const pref = JSON.parse(localStorage.getItem("mochi.aiFill.v1") || "{}");
      if (pref.style === "darkroom") savedStyle = "darkroom";
      if (["safe", "balanced", "context"].includes(pref.mode)) savedMode = pref.mode;
      if (pref.quality === "top") savedQuality = "top";
      if (pref.freeRatingFull === true) savedFreeFull = true;
    } catch {
      // ignore
    }
    const queryTags = [...pool].filter((tag) => !isCustomTag(tag));
    const aiHeat = aiHeatOf(lex, settings, queryTags);
    const era = aiEraOf(lex, settings, queryTags, typeEraRoll);
    const ctxTags = aiContextTags(pool, r);
    const skipSet = new Set(readAiSkip());
    const resp = await fetch("/api/complete", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tags: ctxTags.length ? [...new Set([...queryTags, ...ctxTags])] : queryTags,
        heat: aiHeat.heat,
        ...(aiHeat.heatFlags ? { heatFlags: aiHeat.heatFlags } : {}),
        ...(aiHeat.heatCap ? { heatCap: aiHeat.heatCap } : {}),
        need: aiHeat.need,
        rating: aiRating,
        ...(settings.ratingFree ? { pickedRating: ratingOf({ ...settings, ratingFree: false }), ...(savedFreeFull ? { pickedFull: true } : {}) } : {}),
        era,
        section: "all",
        mode: savedMode,
        style: savedStyle,
        quality: savedQuality,
        chain: true,
        keepMutex: settings.pinMutex === false,
        companions: settings.pinCompanions !== false,
        eraMix: !!settings.eraMix,
        limit: 12,
        exclude: [...new Set([...bans, ...skipSet, ...aiHeat.exclude, ...castExclude(lex, settings, queryTags)])],
      }),
    });
    if (!resp.ok) return { items: [], available: false };
    const json = await resp.json();
    const raw = Array.isArray(json.items) ? json.items : [];
    const safe = [];
    for (const it of raw) {
      const card = lib.byTag.get(it.tag);
      if (!card || pool.has(it.tag) || bans.has(it.tag) || skipSet.has(it.tag)) continue;
      if (ratingBlocked(card.item, r)) continue;
      const next = applyPin(lex, pool, bans, it.tag, pinOpts());
      if ([...pool].some((t) => !next.pinned.has(t))) continue;
      safe.push(it);
      if (safe.length >= 10) break;
    }
    return { items: safe, available: json.available !== false };
  },
});

$("pool-mode-seg")?.addEventListener("click", (e) => {
  const btn = e.target.closest(".pt-mode-btn");
  if (!btn) return;
  setPoolMode(btn.dataset.mode, { animate: true, focus: btn.dataset.mode === "type" });
});
setPoolMode(poolMode, { animate: false, focus: false });

const applyDeck = (deck) => applyCards(deck.tags, { replace: true, label: `牌組「${deck.name}」`, weights: deck.weights || {} });

/**
 * 放一組牌進合成池：replace 是換成這一組（牌組、貼上的「換成」），不然加在現在的後面。
 * 照放牌的規矩一張張釘上去（同一格、時代不合的互相讓，帶上該帶的），跟手放的結果一樣；
 * 新來的牌從上面輕輕落定。五秒內可以復原成原本的合成池。
 */
function applyCards(tags, { replace = true, label = "", weights: w = {}, markAi = false, context = null } = {}) {
  const before = { orderedPins, pool: [...pool], bans: [...bans], weights: new Map(weights), ai: [...aiFilled], parseContext: [...parseContext] };
  let pinned = replace ? new Set() : new Set(pool);
  let banned = new Set(bans);
  const customs = [];
  for (const t of tags) {
    if (HARD_BANNED.includes(t) || !lib.byTag.has(t)) continue;
    // 自製牌（牌組、偏好卡牌存的）：跟手放一樣，成員逐張照規則釘上。以前只放了名字，重新整理後才補成員，
    // 同一個牌組套上去馬上抽、和重新整理後再抽，抽出來的不一樣。
    const c = isCustomTag(t) ? customOf(t) : null;
    if (c) {
      for (const m of c.members) {
        if (!lib.byTag.has(m.tag) || HARD_BANNED.includes(m.tag)) continue;
        ({ pinned, userBanned: banned } = applyPin(lex, pinned, banned, m.tag, pinOpts()));
      }
      pinned.add(t);
      customs.push(c);
      continue;
    }
    const r = applyPin(lex, pinned, banned, t, pinOpts());
    pinned = r.pinned;
    banned = r.userBanned;
  }
  if (replace) {
    orderedPins = false;
    aiFilled.clear();
    saveAiFilled();
  }
  pool = pinned;
  bans = banned;
  if (Array.isArray(context)) {
    const cleanCtx = context.filter((x) => typeof x === "string" && x.trim());
    parseContext = replace ? [...new Set(cleanCtx)].slice(0, 24) : [...new Set([...parseContext, ...cleanCtx])].slice(0, 24);
  } else if (replace) {
    parseContext = [];
  }
  if (markAi) {
    const beforeSet = new Set(before.pool);
    for (const t of pool) if (replace || !beforeSet.has(t)) aiFilled.add(t);
    saveAiFilled();
  }
  if (replace) weights = new Map();
  for (const c of customs) for (const m of c.members) if (pool.has(m.tag) && m.w !== 1 && !(m.tag in w)) weights.set(m.tag, m.w);
  for (const [t, v] of Object.entries(w)) if (pool.has(t) && v !== 1) weights.set(t, v);
  poolNote = null;
  const fresh = new Set([...pool].filter((t) => replace || !before.pool.includes(t)));
  commitPins();
  if (!reducedMotion()) {
    [...$("pool-well").querySelectorAll(".card")].filter((c) => fresh.has(c.dataset.tag)).forEach((c, i) =>
      c.animate(
        [{ opacity: 0, transform: "translateY(-22px) rotate(-3deg) scale(0.94)" }, { opacity: 1, transform: "none" }],
        { duration: DUR.long, delay: Math.min(i, 10) * 45, easing: css(CURVE.settle), fill: "backwards" }
      )
    );
    sfx.deal?.(Math.min(6, pool.size + 1));
  }
  const pw = $("pool-well");
  const r = pw.getBoundingClientRect();
  if (r.bottom < 0 || r.top > innerHeight) pw.scrollIntoView({ behavior: reducedMotion() ? "instant" : "smooth", block: "center" });
  poolUndoToast(`${label}：${replace ? "換成" : "加進"} ${fresh.size} 張，合成池共 ${pool.size} 張`, {
    label: "復原",
    run: () => {
      orderedPins = before.orderedPins;
      pool = new Set(poolBack(before.pool).filter((t) => lib.byTag.has(t)));
      bans = bansBack(before.bans);
      weights = before.weights;
      parseContext = [...before.parseContext];
      aiFilled.clear();
      for (const t of before.ai) if (pool.has(t)) aiFilled.add(t);
      saveAiFilled();
      commitPins();
    },
  });
}

const UNDO_FLY = 14;
$("pool-clear").addEventListener("click", () => {
  const before = [...pool];
  const beforeFree = [...freeTerms];
  const beforeWeights = new Map(weights);
  const beforeOrder = orderedPins;
  const beforeAi = [...aiFilled];
  const beforeParseCtx = [...parseContext];
  if (!before.length && !beforeFree.length) return;
  const isType = poolMode === "type";
  // 一張接一張收回字盒（從最後放的那張開始），五秒內可以反悔；打字模式靜音瞬間清空、無飛牌。
  const leaving = isType ? [] : before.map(poolNode).filter(Boolean).map((n) => ({ node: n, rect: n.getBoundingClientRect() })).reverse();
  // 分兩路：偏好卡牌回到手上，其他的掃成一疊收回字盒。托盤那幾格在重畫的同一刻先藏著。
  const toHand = leaving.filter((l) => hand?.has(l.node.dataset.tag));
  const toLib = leaving.filter((l) => !hand?.has(l.node.dataset.tag));
  for (const l of toHand) hand.arriveAt(l.node.dataset.tag, 2400);
  pool = new Set();
  freeTerms = [];
  saveFreeTerms();
  parseContext = [];
  aiFilled.clear();
  saveAiFilled();
  commitPins();
  if (!isType) {
    // 先在合成池中間掃成一疊，整疊一起收回字盒（一張張各飛各的會交叉亂飛）；偏好卡牌同時一張一張回到手上。
    const well = $("pool-well").getBoundingClientRect();
    const grid = $("lib-grid").getBoundingClientRect();
    const home = grid.width && grid.bottom > 0 && grid.top < innerHeight ? { x: grid.left + grid.width / 2, y: Math.max(grid.top, 0) + 60 } : null;
    // 偏好卡牌先動身回到手上，其他的晚一拍才收成一疊（兩件事分得開）。
    hand?.receive(toHand);
    gatherHome(toLib, { x: well.left + well.width / 2, y: well.top + well.height / 2 }, home, { start: toHand.length ? 110 : 0 });
  }
  const totalCleared = before.length + beforeFree.length;
  poolUndoToast(`清空了合成池（${totalCleared} 張）`, {
    label: "復原",
    key: "Z",
    run: () => {
      const restore = before.filter((t) => lib.byTag.has(t) && !bans.has(t));
      if (poolMode === "type") {
        orderedPins = beforeOrder;
        pool = new Set(restore);
        freeTerms = [...beforeFree];
        saveFreeTerms();
        parseContext = [...beforeParseCtx];
        weights = new Map([...beforeWeights].filter(([t]) => pool.has(t)));
        aiFilled.clear();
        for (const t of beforeAi) if (pool.has(t)) aiFilled.add(t);
        saveAiFilled();
        commitPins();
        return;
      }
      // 清空的反過來：偏好卡牌從手上打出去（托盤那一格／標籤），其他的從字盒那張飛回來；
      // 出發點在重畫之前量，回來的那幾格重畫出來時就藏著，影子都在這一刻做好、用 delay 錯開。
      const cardW = $("lib-grid").querySelector(".card")?.offsetWidth || 84;
      const launch = restore.map((t) => {
        const h = hand?.has(t) ? hand.launchFrom(t, cardW) : null;
        if (h) return { t, ...h, fromHand: true };
        const c = libCardNode(t);
        const r = c && c.getBoundingClientRect();
        return { t, rect: r && r.width && r.bottom > 0 && r.top < innerHeight ? r : null, node: null, rotate: 0 };
      });
      if (!reducedMotion()) for (const l of launch) claimPoolInbound(l.t);
      orderedPins = beforeOrder;
      pool = new Set(restore);
      freeTerms = [...beforeFree];
      saveFreeTerms();
      parseContext = [...beforeParseCtx];
      weights = new Map([...beforeWeights].filter(([t]) => pool.has(t)));
      aiFilled.clear();
      for (const t of beforeAi) if (pool.has(t)) aiFilled.add(t);
      saveAiFilled();
      commitPins();
      // 從手上打出去的先走（托盤正在收攏，等久了會蓋住留下來的牌），字盒的跟著一張一張來。
      const first = launch.filter((l) => l.fromHand);
      const rest = launch.filter((l) => !l.fromHand);
      // 牌多時步距縮短，整段不超過一秒左右（以前 59 張要等 3 秒）；真的飛的只有前面幾張，
      // 後面的原地冒出來 —— 幾十張影子同時飛會掉格（2026-12-24）。
      const step = (n, most, total) => Math.min(most, total / Math.max(1, n));
      const handStep = step(first.length, 45, 450);
      const restStep = step(rest.length, 60, 700);
      first.forEach((l, i) => flyInto(l.t, i < UNDO_FLY ? l.rect : null, { delay: i * handStep, src: l.node, startRotate: l.rotate, startScale: l.scale || 1 }));
      rest.forEach((l, i) => flyInto(l.t, i < UNDO_FLY ? l.rect : null, { delay: 60 + first.length * handStep + i * restStep }));
    },
  });
});

// ?debug：給測試腳本用的把手
if (new URLSearchParams(location.search).has("debug")) {
  window.mochi = { get pool() { return pool; }, get bans() { return bans; }, get shots() { return shots; }, get settings() { return settings; }, pin, ban, drawBatch, lib: () => lib };
}

// 開機到一半出錯（本機存檔讀不懂、連不到主機）：不要停在「正在讀詞庫…」，說清楚、給重試或重設（ui.js 的 bootFailed）。
// 卡片詳情的說明、相關的牌：滑鼠停在牌上就先抓，打開詳情時跟著進場，不會晚到把視窗撐高（字盒、卡冊都是 .card[data-tag]）。
installRelatedPrefetch();
boot().catch(bootFailed);
