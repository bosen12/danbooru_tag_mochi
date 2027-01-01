/**
 * 偏好卡牌（手牌）：墨池、疊印台、卡冊共用同一份，所有裝置也是同一份（存在伺服器，hand-store.js）；不限張數。
 *
 * 樣子：視窗底部一條托盤，牌就是左邊字盒那一張 —— 同一個元件、量字盒上那張的寬度和字級，
 * 看起來一模一樣。整張攤開排成一道很淺的弧；指到的那張浮起來。擺不下就不疊：平平一排、
 * 左右捲動（滾輪也能捲）。
 * 托盤可以收起來，只剩一顆「偏好卡牌 7」的小標籤。
 * 已經在卡池裡的不擺：手牌十張、卡池已經有其中三張，托盤只擺七張；那張從卡池拿下來，
 * 它飛回托盤（不是回字盒）。托盤佔多高寫在 --fav-h，房間的捲動區底下墊這麼多，不會被蓋住。
 *
 * 用法（越少步驟越好）：
 *   加牌：把左邊的牌拖到托盤；或按托盤上的「＋ 挑牌」，再點左邊的牌（再點一次是拿掉）。
 *   出牌：點托盤上的牌，或拖進卡池。
 *   拿掉：指到牌，右上角的 ×（隨時都有）；或拖回字盒；鍵盤 Delete。
 *
 * 房間要給的：
 *   key            這個房間自己的 localStorage 鑰匙開頭（托盤開著沒：key + ".open"）
 *   store          牌放在哪（hand-store.js 的 handStore：伺服器那份，所有裝置、房間共用）
 *   makeNode(t)    畫一張牌（cards.js 的 cardNode，跟字盒同一個）
 *   sample()       字盒上隨便一張牌（量它的寬度、字級；托盤的牌跟它一樣大）
 *   inPool(t)      這張現在在卡池裡嗎
 *   onPlay(t, r)   出牌（r：托盤上那張的位置，讓房間從這裡飛進卡池）
 *   onChange()     手牌變了（房間重畫字盒上的「手」記號、按鈕上的數字）
 *   known(t)       這張牌還在不在字盒（詞庫改了、被封鎖了就不要）
 *   blocked(t)     這張牌現在出不了的原因（例如「分級擋掉」），沒有就 null：托盤上那張蓋章、變淡
 *   onRemoved(t, undo)  用手拿掉了一張（×、Delete、選單）：房間跳一個帶「復原」的提示，undo() 放回原位
 *   decorate(n,t)  托盤上的牌做好之後給房間掛東西（拖曳）
 *   where          說明文字裡的「字盒」（卡冊傳「卡冊」）
 *   openPicks      托盤開著就是在挑牌（卡冊）：不另外擺「＋ 挑牌」鈕，提示照挑牌的寫
 *   tools          標頭右邊多擺的小按鈕 [{ label, title, onClick }]（牌組、貼上）
 *   keepTab        沒有牌也留著收起來的標籤（卡冊沒有工具列上的「偏好卡牌」鈕，標籤就是入口）
 *   openKey        托盤開著沒的存檔（卡冊跟墨池同一份牌，但開不開各記各的：卡冊展開＝在挑牌，一開頁就收著）
 *   suitOf(t)      這張牌的花色（托盤照花色分段排；同花色的照你排的順序）
 *   nameOf(t)      牌的中文名（群組選單的標題、提示）
 *   onDetails(t, node)  牌的選單裡「看詳情」（沒給就不放這一項）
 *   holdMenu       托盤的牌沒有拖曳（卡冊）：觸控長按自己開選單
 *
 * 群組（2026-12-04，hand-groups.js、fav-groups.js）：標頭那行說明字換成一排群組膠囊，可複選、有「全部」「未分組」。
 * 選了群組，托盤只擺那幾組的牌（混在一起照花色排）。牌的右鍵／長按選單放進群組；牌拖到膠囊上也是。
 */
import { reducedMotion, flight, settle, dropAnimated, CURVE, DUR, css } from "./motion.js";
import { cloneCard } from "./card-images.js";
import { setCardFlag, CARD_SUITS, CARD_SUIT_INFO } from "./cards.js";
import { mountHandGroups } from "./hand-groups.js";
import { favGroups, UNGROUPED as UNGROUPED_ID } from "./fav-groups.js";
const reduced = () => reducedMotion();
export const HAND_ICON =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="8" height="12" rx="1.5" transform="rotate(-14 7 13)"/><rect x="8" y="5" width="8" height="12" rx="1.5"/><rect x="13" y="7" width="8" height="12" rx="1.5" transform="rotate(14 17 13)"/></svg>';
const CHEVRON =
  '<svg class="fav-chev" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>';
const GAP = 10;
const noSample = () => null;

const TRAY_SCALE = 1.15;

// 視窗寬度：只在 resize 時讀一次。以前每次重擺托盤都讀 innerWidth —— 版面剛被改過時，
// 瀏覽器要先把整頁排版一次才答得出來（手機上疊印台放一張牌，光這一下 30ms）。
let vw = innerWidth;
let vh = innerHeight;
addEventListener("resize", () => ((vw = innerWidth), (vh = innerHeight)), { passive: true });
// 電腦上視窗不高（筆電）：托盤的牌最高佔視窗的 22%（12-16 訂 18%，專案主說牌太小，12-17 放大）。照字盒那張的大小擺，
// 1366×768 托盤有 288px 高，蓋掉規則、抽牌鈕和新印好的圖。再小也留 84px 寬，牌名才看得清。
const TRAY_TALL = 1000;
const TRAY_PART = 0.22;
// 矮畫面（手機橫放、視窗拉得很扁；card.css 的 @media (max-height: 480px) 是同一條線）：托盤打開有兩三百 px 高，
// 會蓋住大半畫面，收合鈕還壓在頂欄底下按不到、廢字簍被推出畫面（2026-12-24）。所以一進來先收著，
// 打開時牌縮到頂欄和底下那排之間放得下；再小也留 72px 寬，放不下的部分在托盤裡往下捲。
const SHORT = matchMedia("(max-height: 480px)");
const SHORT_CARD = 72;
// 一張一張浮上來：這麼多張以內全部演；再多就只演看得到的，最晚的一張也不超過 RISE_LAST 毫秒才開始。
const RISE_ALL = 8;
const RISE_LAST = 200;

export function createHand({
  key,
  store,
  max = Infinity,
  makeNode,
  sample = noSample,
  inPool,
  onPlay,
  onChange = () => {},
  known = () => true,
  onFull = () => {},
  onRemoved = () => {},
  blocked = () => null,
  decorate = () => {},
  where = "字盒",
  openPicks = false,
  tools = [],
  keepTab = false,
  openKey = key + ".open",
  startOpen = null,
  suitOf = () => null,
  nameOf = (t) => t,
  onDetails = null,
  holdMenu = false,
  // 房間給托盤多寬的地方（px；null：照視窗）：疊印台讓開付印那一欄。位置寫在 <html> 的 --tray-c／--tray-room。
  room: roomOf = () => null,
  onSpace = () => {},
  // --fav-h 真的寫上去之後才叫（收起來時要等外框縮完，比 onSpace 晚約 0.3 秒）：疊印台照剩下的高度重排牌。
  onRoom = () => {},
}) {
  // 照花色分段（開關，預設開；每台裝置各記各的，三個房間共用）：同花色的牌排在一起（花色的順序照字盒），
  // 同花色裡照你排的順序（穩定排序）。tags 一直是你自己排的順序（關掉時看到的就是它），分段只是擺出來時再排一次：
  // 來回切換不會把跨花色的順序弄亂。分段時插牌只換同花色那幾格的先後（insertAt），別的花色的位置不動。
  const SUIT_KEY = "mochi.fav.bysuit";
  let segmented = read(SUIT_KEY, true) !== false;
  const suitRank = (t) => {
    const i = CARD_SUITS.indexOf(suitOf(t));
    return i < 0 ? CARD_SUITS.length : i;
  };
  const bySuit = (list) => list.map((t, i) => [suitRank(t), i, t]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
  const ordered = () => (segmented ? bySuit(tags) : tags);
  let tags = store.list().filter(known).slice(0, max);
  // 存回去：這個房間現在不認得的牌（被封鎖、詞庫改了、自製牌還沒讀到）照留在共用那份裡，不要因為這裡看不到就刪掉。
  const save = () => {
    store.set([...tags, ...store.list().filter((t) => !tags.includes(t) && !known(t))]);
  };
  // 第一次來、手牌是空的：托盤不出來，等按了「偏好卡牌」或加了第一張（keepTab：收成標籤）。
  // 手機第一次來也先收著：打開佔三分之一畫面，正好蓋住空池的起手組。自己開關過就照存的。
  const roomy = () => innerWidth > 640;
  const savedOpen = () => read(openKey, startOpen ?? (tags.length > 0 && roomy())) === true;
  // 矮畫面先收著；在那裡開開關關不存檔，轉回直的照原本存的（見 SHORT）。
  let open = !SHORT.matches && savedOpen();
  const saveOpen = () => {
    if (!SHORT.matches) write(openKey, open);
  };
  let editing = false;
  let hot = -1;
  // 拖牌經過托盤：在要插進去的地方空出一格（at：第幾格；skip：拖的就是托盤上的這張，它先讓出位置）。
  let gap = null;
  // 托盤的牌多大：兩個房間都照墨池字盒那張（墨池量、存起來；疊印台只讀）。一開頁就用存著的，
  // 不先用預設大小畫一次、等字盒畫好量完再縮 —— 那樣一載入、一換房間托盤就跳一下。
  const SIZE_KEY = "mochi.fav.size";
  const storedSize = read(SIZE_KEY, null);
  const hadStored = !!(storedSize && storedSize.w > 30 && storedSize.w < 200 && storedSize.fs > 4);
  let size = hadStored ? { w: storedSize.w, fs: storedSize.fs } : { w: 83, fs: 10.5 };
  const slots = new Map();
  const pendingArrive = new Set();

  const el = document.createElement("section");
  el.className = "fav-hand";
  el.setAttribute("aria-label", "偏好卡牌");
  // 開頁時 HTML 先畫的佔位框（index.html／fuse.html 的 .tray-bridge）照托盤上次真正的大小畫。
  // 以前用張數猜（每張 93px、高 7rem）：猜得比真的窄、矮，牌讀好後托盤一下子變寬、變高、換位置（2026-12-03 實測）。
  // 只有有佔位框的房間記（卡冊的托盤樣子不一樣，不能拿來給墨池用）。寬度在轉場：停下來半秒才記。
  if (typeof ResizeObserver === "function" && document.getElementById("tray-bridge")) {
    let boxTimer = 0;
    new ResizeObserver(() => {
      clearTimeout(boxTimer);
      boxTimer = setTimeout(() => {
        if (!open || !el.isConnected || SHORT.matches) return; // 矮畫面一開頁是收著的，佔位框用不到它的大小
        const r = el.getBoundingClientRect();
        if (r.width < 100 || r.height < 60) return;
        // b：離視窗底多高（手機的托盤讓開底下的操作列，比電腦高）。
        // c：中線在哪（疊印台讓開付印那一欄，不在視窗正中間）。
        const box = { w: Math.round(r.width), h: Math.round(r.height), b: Math.round(innerHeight - r.bottom), c: Math.round(r.left + r.width / 2), vw: innerWidth };
        const was = read(key + ".box", null);
        if (!was || was.w !== box.w || was.h !== box.h || was.b !== box.b || was.c !== box.c || was.vw !== box.vw) write(key + ".box", box);
      }, 500);
    }).observe(el);
  }
  const head = document.createElement("div");
  head.className = "fav-head";
  const tab = document.createElement("button");
  tab.type = "button";
  tab.className = "fav-tab";
  const hint = document.createElement("span");
  hint.className = "fav-hint";
  hint.setAttribute("aria-live", "polite");
  const pick = document.createElement("button");
  pick.type = "button";
  pick.className = "fav-pick";
  // 群組膠囊（挑牌時藏起來，換回挑牌的說明字）。
  const groups = favGroups();
  const G = mountHandGroups({
    store: groups,
    favTags: () => tags,
    nameOf,
    onSelect: () => refilter(),
    onDetails,
    onRemove: (t) => remove(t),
    bySuit: { on: () => segmented, set: (v) => setSegmented(v) },
  });
  head.append(tab, hint, G.row, G.note);
  /** 開關照花色分段：牌滑到新位置（layout 的 FLIP），段名籤淡進淡出。別的分頁切了也跟著換（storage）。 */
  function setSegmented(v, { remember = true } = {}) {
    v = !!v;
    if (v === segmented) return;
    segmented = v;
    if (remember) write(SUIT_KEY, v);
    el.dataset.bysuit = v ? "true" : "false";
    hot = -1;
    layout(true);
    G.paintSort();
  }
  el.dataset.bysuit = segmented ? "true" : "false";
  globalThis.addEventListener?.("storage", (e) => {
    if (e.key === SUIT_KEY) setSegmented(read(SUIT_KEY, true) !== false, { remember: false });
  });
  // 包成一組：手機標頭放不下時整組一起換行，不會一顆留在上面、一顆掉下來（電腦版是 display: contents，排法不變）。
  const toolBox = document.createElement("span");
  toolBox.className = "fav-tools";
  if (tools.length) head.append(toolBox);
  for (const t of tools) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "fav-tool";
    b.textContent = t.label;
    if (t.title) b.title = t.title;
    b.addEventListener("click", () => t.onClick());
    toolBox.append(b);
  }
  if (!openPicks) head.append(pick);
  const body = document.createElement("div");
  body.className = "fav-body";
  const fan = document.createElement("div");
  fan.className = "fav-fan";
  // 指到托盤的牌：放大卡開在上面（card-peek.js）。
  fan.dataset.peek = "above";
  const empty = document.createElement("p");
  empty.className = "fav-emptytext";
  body.append(fan);
  el.append(head, body);
  // 開頁第一次擺好之前不帶過渡：不然每次開頁、換房間，托盤都先縮成 360px 再拉開（佔位框已經是對的寬度了）。
  el.style.transition = "none";
  requestAnimationFrame(() => requestAnimationFrame(() => (el.style.transition = "")));
  // 捲動的托盤：滾輪往下＝往右（滑鼠沒有橫向滾輪）。觸控板本來就能橫著滑，不攔。
  body.addEventListener(
    "wheel",
    (e) => {
      if (el.dataset.scroll !== "true" || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      body.scrollLeft += e.deltaY;
    },
    { passive: false }
  );
  document.body.append(el);
  // The tray's owner publishes page state once; card mutations need no body :has lookup.
  document.body.dataset.favHand = "true";

  tab.addEventListener("click", () => setOpen(!open));
  pick.addEventListener("click", () => toggleEdit());
  fan.addEventListener("pointerleave", () => setHot(-1));
  fan.addEventListener("focusout", (e) => {
    if (!fan.contains(e.relatedTarget)) setHot(-1);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && editing) {
      e.preventDefault();
      toggleEdit(false);
    }
  });

  // 托盤佔多高，房間的捲動區底下就墊多高（CSS 讀 --fav-h）。
  // 觀察回呼若當場量，會在載入那一輪逼整頁排版。跟 layout 一樣，下一格畫面再量。
  let spaceRaf = 0;
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
    cancelAnimationFrame(spaceRaf);
    spaceRaf = requestAnimationFrame(syncSpace);
  }) : null;
  ro?.observe(el);
  // 量的是托盤頂端到視窗底邊（墨池的浮動按鈕列出來時托盤會墊高）：角落的按鈕要讓到這麼高。
  el.addEventListener("transitionend", (e) => {
    if (e.target === el && e.propertyName === "translate") syncSpace();
  });
  let shownH = 0; // 打開的托盤多高（收成標籤、藏起來是 0）：房間問「主按鈕、新圖是不是被托盤蓋住」用（cover）。
  function tellSpace(h) {
    if (h === shownH) return;
    shownH = h;
    onSpace();
  }
  // 寫 --fav-h。提示（toast）是照它往上讓的：正顯示著就從原位置滑過去，不要一格跳走。
  function writeSpace(next) {
    const note = reduced() ? null : document.querySelector('.toast[data-show="true"]');
    const top = note?.getBoundingClientRect().top;
    document.documentElement.style.setProperty("--fav-h", next);
    const d = note ? top - note.getBoundingClientRect().top : 0;
    if (Math.abs(d) > 1) note.animate([{ translate: `0 ${d.toFixed(1)}px` }, { translate: "0 0" }], { duration: DUR.medium, easing: css(CURVE.out), composite: "add" });
  }
  function syncSpace() {
    const cur = document.documentElement.style.getPropertyValue("--fav-h");
    // 托盤收著：高度就是 0，樣式表的後備值已經是 0。這時去量、再寫上 0px，
    // 會把整頁弄髒，同一格裡接著量滑塊又排一次。
    if (el.dataset.hidden === "true") {
      if (cur && cur !== "0px") writeSpace("0px");
      return tellSpace(0);
    }
    const r = el.getBoundingClientRect();
    tellSpace(open ? Math.round(r.height) : 0);
    // 剛量過、排版是新的：順手對一下記著的捲動位置（托盤收起來再打開，捲動會歸零但不發捲動事件）。
    if (fanW) scrolled = body.scrollLeft;
    const h = !r.height ? 0 : Math.ceil(innerHeight - r.top) + 12;
    const next = h + "px";
    if (cur === next || (h === 0 && !cur)) return;
    // 這格已經量過了。立刻寫 --fav-h 會弄髒 body 的底邊，同一格後面的讀尺寸再排整頁。
    requestAnimationFrame(() => {
      if (document.documentElement.style.getPropertyValue("--fav-h") !== next) {
        writeSpace(next);
        onRoom();
      }
    });
  }

  function read(k, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(k));
      if (v === null || v === undefined) return fallback;
      if (Array.isArray(fallback)) return Array.isArray(v) ? v.filter((t) => typeof t === "string") : fallback;
      return v;
    } catch {
      return fallback;
    }
  }
  function write(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      // 存不了就只活在這一頁：說一聲（ui.js 的 mochi-store-full）。
      globalThis.dispatchEvent?.(new CustomEvent("mochi-store-full", { detail: k }));
    }
  }

  // 擺出來的：不在卡池裡、而且在選著的群組裡（沒選＝全部）。
  const shownTags = () => ordered().filter((t) => !inPool(t) && groups.shows(t));

  /** 量字盒上那張牌：托盤的牌跟它一樣寬、一樣的字級。字盒還沒畫出來就沿用上一次。 */
  // 字盒變寬變窄（視窗拉動、捲軸出現、字型載完），它的牌跟著變：托盤重量一次。
  let watched = null;
  let measured = false;
  let retry = 0;
  let tries = 0;
  let reflow = 0;
  const gridRo =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(() => {
          cancelAnimationFrame(reflow);
          reflow = requestAnimationFrame(() => {
            const w = size.w;
            measure(true);
            if (Math.abs(size.w - w) > 0.5) layout(false);
          });
        })
      : null;
  // 量過一次、字盒也在看著了：之後不再每次重擺都量（一量就逼整頁同步排版一次 —— 放一張牌
  // 會連帶重擺托盤，實測每次多一次全頁排版）。字盒真的變寬變窄時 gridRo 會叫 measure(true)。
  function measure(force = false) {
    if (measured && watched && !force) return size;
    const n = sample();
    if (!n && !measured && sample === noSample) return size; // 這個房間不量（疊印台）：用墨池存的
    const grid = n?.parentElement;
    if (gridRo && grid && grid !== watched) {
      if (watched) gridRo.unobserve(watched);
      gridRo.observe((watched = grid));
    }
    // 有存著的大小：開頁先用它，等字盒排好、ResizeObserver 回報時再量（那時排版已經做完，量不花錢）。
    // 開頁就量會在字盒、成品牆剛建好的時候逼整頁同步排版一次（牆上成品多時 25ms）。
    if (!force && !measured && hadStored && watched) return size;
    // 量 offsetWidth（沒轉過的寬度）；字盒還沒畫出來就等一下再量（最多十秒）。
    const w = n?.offsetWidth || 0;
    if (w > 30) {
      size = { ...size, w, fs: parseFloat(getComputedStyle(n).fontSize) || size.fs };
      measured = true;
      write(SIZE_KEY, { w: size.w, fs: size.fs });
    } else if (!measured && !retry && tries < 40) {
      tries += 1;
      // 再量一次就好，量到了才重擺：手機上字盒收在面板裡，開頁後十秒一直量不到，
      // 以前每 250ms 整個托盤重擺一次、標籤整個重寫（40 次，2026-11-22 量）。
      retry = setTimeout(() => {
        retry = 0;
        measure();
        if (measured) layout(false);
      }, 250);
    }
    return size;
  }

  /**
   * 擺得下就整齊排開（間距 GAP，淺淺一道弧）；擺不下就平平一排、照同樣的間距排開，托盤左右捲。
   * 不疊：以前擺不下先疊（每張只露一部分），專案主說擠在一起看不清，一律捲動就好（2026-11-11）。
   */
  const scrolls = (n, w, room) => n > 1 && (room - w) / (n - 1) < w + GAP;
  function geometry(n, i, w, room) {
    const flat = scrolls(n, w, room);
    const step = n > 1 ? (flat ? w + GAP : Math.min(w + GAP, (room - w) / (n - 1))) : 0;
    const off = i - (n - 1) / 2;
    // 矮畫面也擺平：弧的兩端往下沉，會被托盤的捲動範圍切掉一角。
    if (flat || SHORT.matches) return { x: off * step, y: 0, r: 0, step };
    // 很淺的弧：兩端微微往下、往外轉。張數越多每張轉得越少，整排不會歪成扇子。
    const tilt = n > 1 ? Math.min(1.2, 6 / (n - 1)) : 0;
    return { x: off * step, y: off * off * 0.9, r: off * tilt, step };
  }

  /** 捲動的托盤：扇子撐成整排那麼寬（牌從正中間往兩旁排，所以左右各留半張）。 */
  function setScroll(m, w, room) {
    const flat = scrolls(m, w, room);
    if ((el.dataset.scroll === "true") !== flat) el.dataset.scroll = flat ? "true" : "false";
    fanW = flat ? Math.ceil(m * (w + GAP) - GAP + 24) : 0;
    const want = flat ? `${fanW}px` : "";
    if (fan.style.width !== want) fan.style.width = want;
  }

  // 捲動的托盤補位：牌從整排正中間往兩旁排（left:50%），整排一變長變短，中心就挪半張。以前直接改位置、
  // 讓轉場滑過去：出一張牌，所有牌先跳半張、空格左邊那半再滑回原位（2026-11-22 逐格量：電腦 71px、
  // 手機 43px），看起來抖一下；牌回來是反過來跳。現在牌直接擺到新位置，再從畫面上原本那個位置滑過去
  // （FLIP，動的是 translate，跟 transform 疊在一起）：只有真的換了位置的牌在動，離空格近的先動、
  // 遠的晚一點，像手裡的牌靠攏。改之前在哪用算的（上次擺的 x、整排多寬、捲到哪、還沒滑完的那段），
  // 不量 —— 出牌那一下 DOM 剛改過，一量就逼整頁排版。
  let fanW = 0; // 捲動時整排多寬（不捲是 0）
  let scrolled = 0; // body.scrollLeft：捲動事件記下來，重擺時不讀
  let flipFocus = null; // 空格在哪：{ v }＝畫面上的位置（離開的那張）；{ fan }＝整排裡的位置（新的那格、拖曳的空格）
  let clampRaf = 0;
  const snapped = new Set(); // 拖曳放下、直接到位的那張：捲動被夾回來也不補滑
  const FLIP_HOLD = 40; // 出牌：牌先離開一下，空格才開始合
  const FLIP_STAGGER = 26;
  body.addEventListener("scroll", () => (scrolled = body.scrollLeft), { passive: true });

  /** 這格還沒滑完的那一段（px，往右是正）。 */
  function flipOffset(s) {
    const a = s._flip;
    if (!a || a.playState !== "running") return 0;
    const p = a.effect.getComputedTiming().progress;
    return p == null ? 0 : a._dx * (1 - p);
  }
  function stopFlip(s) {
    s._flip?.cancel();
    s._flip = null;
  }

  /**
   * 開始滑：entries [{ k, dx, v1 }]（dx：畫面上原本的位置減新位置；v1：新位置）。
   * 有空格（focusV）：離它近的先動、一格晚 FLIP_STAGGER；已經在滑的接著滑，不停下來等。
   */
  function startFlips(entries, focusV, hold) {
    if (!entries.length) return;
    const step = (size.shown || size.w) + GAP;
    const ranks = focusV == null ? null : entries.map((e) => Math.round(Math.abs(e.v1 - focusV) / step));
    const low = ranks ? Math.min(...ranks) : 0;
    entries.forEach((e, i) => {
      const old = e.k._flip;
      const moving = !!old && old.playState === "running" && old.currentTime > old.effect.getTiming().delay;
      stopFlip(e.k);
      const delay = !ranks || moving ? 0 : hold + Math.min(6, ranks[i] - low) * FLIP_STAGGER;
      const a = e.k.animate([{ translate: `${e.dx.toFixed(1)}px 0` }, { translate: "0 0" }], {
        duration: DUR.medium,
        delay,
        easing: css(CURVE.out),
        fill: "backwards",
      });
      a._dx = e.dx;
      a.onfinish = () => {
        if (e.k._flip === a) e.k._flip = null;
      };
      e.k._flip = a;
    });
  }

  /**
   * 整排變短、本來捲到靠右邊：瀏覽器把捲動夾回來，整排往右跳一段。擺的時候不知道會不會夾（要排版才知道），
   * 下一格畫面開頭看一眼（那時本來就要排版），夾了就每張再多從原處滑過來那一段。
   */
  function checkClamp(assumed, focus, hold) {
    cancelAnimationFrame(clampRaf);
    clampRaf = requestAnimationFrame(() => {
      clampRaf = 0;
      const skip = new Set(snapped);
      snapped.clear();
      if (el.dataset.scroll !== "true") return;
      const s1 = body.scrollLeft;
      scrolled = s1;
      const d = s1 - assumed;
      if (Math.abs(d) < 0.5) return;
      const entries = [];
      for (const k of fan.querySelectorAll(".fav-slot:not(.is-out)")) {
        if (k._x == null || skip.has(k)) continue;
        const dx = flipOffset(k) + d;
        if (Math.abs(dx) > 0.5) entries.push({ k, dx, v1: fanW / 2 + k._x - s1 });
        else stopFlip(k);
      }
      startFlips(entries, focusAt(focus, s1), hold);
    });
  }
  /** 空格在畫面上哪（s：捲到哪）。 */
  const focusAt = (f, s) => (!f ? null : f.v ?? f.fan - s);

  /** 一格離開托盤（出牌、拿掉）：記下空格在畫面上哪（離它近的先補）；下次回來直接到位，不從舊位置滑。 */
  function leave(c) {
    if (c._x != null && fanW && !flipFocus) flipFocus = { v: fanW / 2 + c._x + flipOffset(c) - scrolled };
    stopFlip(c);
    c._x = null;
    c._placed = false;
    c.remove();
  }

  /** 捲動的托盤：把這張捲到看得到（加進來、飛回來的那張）。 */
  function reveal0(tag, smooth = true) {
    if (el.dataset.scroll !== "true") return;
    const s = slots.get(tag);
    if (!s?.isConnected) return;
    const card = s.querySelector(".fav-card");
    const br = body.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    const pad = 24;
    let d = 0;
    if (cr.left < br.left + pad) d = cr.left - br.left - pad;
    else if (cr.right > br.right - pad) d = cr.right - br.right + pad;
    if (d) body.scrollBy({ left: d, behavior: smooth && !reduced() ? "smooth" : "auto" });
  }

  function position(slot, i, n, w, room, animate, hot, flip = false) {
    let { x, y, r, step } = geometry(n, i, w, room);
    let lift = 0;
    if (hot >= 0 && hot < n) {
      if (i === hot) {
        lift = -12;
        r = 0;
      } else if (step < w) {
        // 疊著的時候：指到的那張兩旁往外讓，露出整張。
        const d = i - hot;
        x += Math.sign(d) * Math.max(0, (w - step) * 0.55 - (Math.abs(d) - 1) * 5);
      }
    }
    // 剛做好的牌第一次擺：直接到位，不要從中間滑出來。
    // 捲動的托盤換了位置：也直接擺過去，從原處滑過來交給 FLIP（轉場會跟著整排中心跳半張）。
    const moved = flip && slot._x != null && Math.abs(slot._x - x) > 0.05;
    slot.style.transition = animate && slot._placed && !moved && !reduced() ? "" : "none";
    slot._placed = true;
    slot._x = x;
    slot.style.transform = `translate(calc(-50% + ${x.toFixed(1)}px), ${(y + lift).toFixed(1)}px) rotate(${r.toFixed(2)}deg)`;
    slot.style.zIndex = String(i === hot ? 50 : 10 + i);
    slot.classList.toggle("is-hot", i === hot);
  }

  function setHot(i) {
    if (i === hot) return;
    hot = i;
    placeAll(true);
  }

  function slotFor(tag) {
    let s = slots.get(tag);
    if (s) return s;
    s = document.createElement("div");
    s.className = "fav-slot";
    s.dataset.tag = tag;
    const node = makeNode(tag);
    node.classList.add("fav-card");
    node.tabIndex = -1;
    // 托盤一打開就要看得到圖：不等捲動才載。
    for (const img of node.querySelectorAll("img")) img.loading = "eager";
    node.title = "點一下放進卡池";
    decorate(node, tag);
    node.addEventListener("click", (e) => {
      e.preventDefault();
      play(tag);
    });
    // 右鍵：牌的選單（放進群組、新群組、看詳情、拿掉）。觸控長按：墨池、疊印台是拖曳的 onHold 叫 menuAt；
    // 卡冊的托盤沒有拖曳，這裡自己接長按。
    node.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      menuAt(tag, node);
    });
    if (holdMenu) G.onLongPress(node, () => menuAt(tag, node));
    node.setAttribute("aria-keyshortcuts", "Delete ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight ContextMenu");
    node.addEventListener("keydown", (e) => {
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        const i = cardsNow().indexOf(node);
        remove(tag);
        refocus(i);
        return;
      }
      const cards = cardsNow();
      const i = cards.indexOf(node);
      const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: cards.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      const j = Math.max(0, Math.min(cards.length - 1, to));
      // Shift＋方向鍵：這張往左／往右挪一格（排順序）。
      if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        if (j === i) return;
        const at = clampSuit(j, tag, tag);
        if (at === i) return;
        insertAt(tag, at);
        save();
        layout(true);
        onChange();
        focusCard(node);
        return;
      }
      focusCard(cards[j]);
    });
    const idx = () => [...fan.querySelectorAll(".fav-slot")].indexOf(s);
    node.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "mouse") setHot(idx());
    });
    node.addEventListener("focus", () => setHot(idx()));
    const x = document.createElement("button");
    x.type = "button";
    x.className = "fav-x";
    x.setAttribute("aria-label", "從偏好卡牌拿掉");
    x.title = "從偏好卡牌拿掉";
    // 鍵盤用 Delete 拿掉，Tab 不用一張一張停在 × 上。
    x.tabIndex = -1;
    x.innerHTML =
      '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    x.addEventListener("click", (e) => {
      e.stopPropagation();
      remove(tag);
    });
    x.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "mouse") setHot(idx());
    });
    s.append(node, x);
    slots.set(tag, s);
    return s;
  }

  const picking = () => editing || (openPicks && open);
  const pickText = `點${where}裡的牌加進來，再點一次拿掉`;
  function paintHead() {
    const placed = tags.filter((t) => inPool(t)).length;
    // 張數沒變就不重寫：每次重擺都整個換掉，圖示、字都是新的（英文版還要再翻一次）。
    const tabHtml = `${HAND_ICON}<span class="fav-title">偏好卡牌</span><b class="fav-count">${Number.isFinite(max) ? `${tags.length}/${max}` : tags.length}</b>${CHEVRON}`;
    if (tab._html !== tabHtml) {
      tab._html = tabHtml;
      tab.innerHTML = tabHtml;
    }
    tab.setAttribute("aria-expanded", open ? "true" : "false");
    tab.title = open ? "收起偏好卡牌" : "打開偏好卡牌";
    pick.textContent = editing ? "完成" : "＋ 挑牌";
    pick.setAttribute("aria-pressed", editing ? "true" : "false");
    pick.title = editing ? "挑好了（Esc）" : pickText;
    // 挑牌時是挑牌的說明字；平常是群組膠囊（「N 張在卡池裡」寫在膠囊後面；還沒有群組時照舊是說明字）。
    // 卡冊（openPicks）托盤開著就是在挑牌，頁面上已經有一行挑牌的說明（book-pick-hint）：膠囊照樣擺。
    const pickingNow = editing;
    const noteText = placed ? `${placed} 張在卡池裡` : "";
    G.paint({ picking: pickingNow, note: noteText });
    if (open) measureHead(JSON.stringify([vw < 640, pickingNow, noteText, tags.length, groups.selected(), groups.list().map((g) => [g.id, g.name, g.tags.length])]));
    hint.hidden = !pickingNow;
    el.dataset.groups = pickingNow ? "false" : "true";
    // 說明字換了就淡進來（放牌、拿牌、挑牌時會換），不是一格換掉（2026-11-21）。
    const hintText = pickingNow ? pickText : "";
    if (hint.dataset.src !== hintText) {
      const had = hint.dataset.src !== undefined;
      hint.dataset.src = hintText;
      hint.textContent = hintText;
      if (had && !reducedMotion()) hint.animate([{ opacity: 0, transform: "translateY(3px)" }, { opacity: 1, transform: "none" }], { duration: DUR.short, easing: css(CURVE.out) });
    }
  }

  /** 只重排位置（指到別張、視窗變寬窄），不動節點。 */
  function placeAll(animate) {
    const kids = [...fan.querySelectorAll(".fav-slot")];
    const w = size.shown || size.w;
    const list = gap ? kids.filter((k) => k.dataset.tag !== gap.skip) : kids;
    const m = gap ? list.length + 1 : list.length;
    const room = roomFor(m);
    setWant(m);
    // 捲動的托盤：先算好每張現在在畫面上哪、在整排裡哪（見 flipOffset 上面那段）。
    const fw0 = fanW;
    const s = scrolled;
    const from = animate && fw0 && !reduced() ? list.map((k) => (k._x == null ? null : { at: fw0 / 2 + k._x, v: fw0 / 2 + k._x + flipOffset(k) - s })) : null;
    if (!clampRaf) snapped.clear();
    setScroll(m, w, room);
    const flip = !!from && !!fanW;
    if (!flip) for (const k of kids) if (k._flip) stopFlip(k);
    for (const k of kids) k.classList.toggle("is-out", !!gap && k.dataset.tag === gap.skip);
    list.forEach((k, j) => position(k, gap && j >= gap.at ? j + 1 : j, m, w, room, animate, gap ? -1 : hot, flip));
    let focus = flipFocus;
    flipFocus = null;
    if (!flip) return;
    // 只有在整排裡換了位置的才重新滑；位置沒變的（指到別張、捲動被夾回來另外算）照它原本的滑完。
    const entries = [];
    list.forEach((k, j) => {
      const at = fanW / 2 + k._x;
      if (!from[j]) {
        // 新擺上來的那格（牌回到托盤）：離它近的先讓。
        if (!focus) focus = { fan: at };
        return;
      }
      if (Math.abs(at - from[j].at) > 0.05) entries.push({ k, dx: from[j].v - (at - s), v1: at - s });
    });
    if (gap && !focus) focus = { fan: fanW / 2 + geometry(m, gap.at, w, room).x };
    const hold = focus?.v != null ? FLIP_HOLD : 0;
    startFlips(entries, focusAt(focus, s), hold);
    // 整排變短：可能被夾回來，下一格畫面看一眼。
    if (fanW < fw0) checkClamp(s, focus, hold);
  }

  /** 托盤要多寬（照張數長，夾在視窗裡）；跟 CSS 的算法一樣，才不用等寬度轉場跑完才知道擺不擺得下。 */
  function trayWidth(m) {
    const w = size.shown || size.w;
    // 跟 CSS 一樣：手機兩邊各 8、寬螢幕兩邊各留 100 給角落的廢字簍。
    // 矮畫面也留：廢字簍（疊印台是付印）待在角落，不往上讓。
    const edge = SHORT.matches ? measureShort().side : vw < 640 ? 16 : vw >= 1100 ? 200 : 20;
    return Math.min((vw >= 1024 && roomOf()) || vw - edge, Math.max(Math.max(m, 1) * (w + GAP) - GAP + 40, 360, headW));
  }
  function roomFor(m) {
    const pad = vw < 640 && !SHORT.matches ? 16 : 20;
    return Math.max(size.shown || size.w, trayWidth(m) - pad - 2 - 8);
  }
  function setWant(m) {
    const w = size.shown || size.w;
    el.style.setProperty("--fav-want", Math.max(Math.max(m, 1) * (w + GAP) - GAP + 40, headW) + "px");
  }

  /**
   * 托盤至少要擺得下標頭（偏好卡牌、群組膠囊、工具鈕）：選了群組、只剩一兩張牌時托盤縮到最窄，
   * 膠囊被擠到只看得到半顆「全部」，看不出選了什麼、也切不回來。膠囊換了才量（量一次要排版）。
   * 手機上膠囊自己一行、托盤本來就佔滿整條，不用量。
   */
  let headW = 0;
  let headSig = "";
  function measureHead(sig) {
    if (sig === headSig) return;
    headSig = sig;
    if (vw < 640 || G.row.hidden) {
      headW = 0;
      return;
    }
    const cs = getComputedStyle(head);
    const gap = parseFloat(cs.columnGap) || 8;
    let w = 0;
    let n = 0;
    for (const k of head.children) {
      if (k.hidden || k.offsetParent === null) continue;
      n += 1;
      // 膠囊列是 flex: 1（會被撐開／擠扁）：量裡面每一顆加起來，才是它真正要的寬度。
      if (k === G.row) w += [...k.children].reduce((a, c) => a + (c.hidden ? 0 : c.offsetWidth + 6), 4);
      else if (k === G.note) w += Math.min(k.scrollWidth, 160);
      else w += k.offsetWidth;
    }
    // 托盤左右 padding 12＋框 1，再留一點呼吸。
    headW = Math.ceil(w + gap * Math.max(0, n - 1) + 26 + 8);
  }

  /** 指標在 x：插進去會是第幾格（skip：托盤上被拖著的那張不算）。 */
  function gapIndex(x, skip) {
    const list = shownTags().filter((t) => t !== skip);
    const m = list.length + 1;
    if (m < 2) return 0;
    const w = size.shown || size.w;
    const room = roomFor(m);
    const step = scrolls(m, w, room) ? w + GAP : Math.min(w + GAP, (room - w) / (m - 1));
    const r = fan.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    return Math.max(0, Math.min(m - 1, Math.round((x - cx) / step + (m - 1) / 2)));
  }

  /** 插進去的格子夾在這張牌自己花色的那一段裡：照花色分段，放到別段也會回到自己那段（空格就開在那裡，落點才對）。 */
  function clampSuit(at, tag, skip) {
    if (!segmented) return at;
    const list = shownTags().filter((t) => t !== skip);
    const r = suitRank(tag);
    let lo = list.findIndex((t) => suitRank(t) >= r);
    if (lo < 0) lo = list.length;
    let hi = list.findIndex((t) => suitRank(t) > r);
    if (hi < 0) hi = list.length;
    return Math.max(lo, Math.min(hi, at));
  }

  /** 把 tag 放進 tags，讓它在托盤上排第 at 格（at 算的是擺出來的牌；卡池裡的不佔格）。 */
  function insertAt(tag, at) {
    const list = shownTags().filter((t) => t !== tag);
    if (segmented) {
      // 分段時：只重排這個花色自己那幾格的先後（照放下的位置），別的花色在 tags 裡的位置不動 ——
      // 關掉分段時，你之前自己排的跨花色順序還在。
      const r = suitRank(tag);
      const seq = tags.filter((t) => t !== tag && suitRank(t) === r);
      let i = seq.length;
      if (at != null) {
        const next = list[at];
        const prev = at > 0 ? list[at - 1] : null;
        if (next != null && suitRank(next) === r) i = seq.indexOf(next);
        else if (prev != null && suitRank(prev) === r) i = seq.indexOf(prev) + 1;
      }
      seq.splice(i, 0, tag);
      let base = tags;
      if (!tags.includes(tag)) {
        // 新牌：在 tags 裡開一格，放在同花色最後一張後面（沒有同花色的就放最後）。
        let last = -1;
        tags.forEach((t, k) => {
          if (suitRank(t) === r) last = k;
        });
        base = [...tags];
        base.splice(last < 0 ? tags.length : last + 1, 0, tag);
      }
      let k = 0;
      tags = base.map((t) => (suitRank(t) === r ? seq[k++] : t));
      return;
    }
    const rest = tags.filter((t) => t !== tag);
    let i = rest.length;
    if (at != null && at < list.length) i = rest.indexOf(list[at]);
    else if (at != null && list.length) i = rest.indexOf(list[list.length - 1]) + 1;
    rest.splice(i, 0, tag);
    tags = rest;
  }

  /**
   * 拖著經過托盤（x：指標位置；null＝離開了）。插進去的那一格先空出來，兩旁的牌滑開。
   * 滿十張又不是托盤上的牌：不空格，標頭說滿了。
   */
  function hover(x, tag) {
    const full = !tags.includes(tag) && tags.length >= max;
    if (x == null || !open || full) {
      const was = gap || el.dataset.full === "true";
      gap = null;
      if (full && x != null) {
        el.dataset.full = "true";
        hint.textContent = `滿 ${max} 張了，先拿掉一張`;
        return;
      }
      delete el.dataset.full;
      if (was) {
        paintHead();
        placeAll(true);
      }
      return;
    }
    const skip = shownTags().includes(tag) ? tag : null;
    const at = clampSuit(gapIndex(x, skip), tag, skip);
    if (gap && gap.at === at && gap.skip === skip) return;
    gap = { at, skip };
    hot = -1;
    placeAll(true);
  }

  /**
   * 牌放在托盤上（拖曳）。已經在手牌裡：換到放下的位置；不在：插在放下的位置。
   * 回傳 false＝收不下（滿了），房間讓影子彈回原位。
   */
  function drop(tag, x) {
    const skip = shownTags().includes(tag) ? tag : null;
    const at = open && x != null ? clampSuit(gapIndex(x, skip), tag, skip) : null;
    gap = null;
    delete el.dataset.full;
    if (tags.includes(tag)) {
      if (at != null) insertAt(tag, at);
      save();
      layout(true);
      snap(tag);
      onChange();
      return true;
    }
    return add(tag, null, { at, quiet: true });
  }

  /** 這張直接到位（不走轉場）：拖曳的影子要量它最後的位置落下去。 */
  function snap(tag) {
    const s = slots.get(tag);
    if (!s) return;
    s.style.transition = "none";
    stopFlip(s);
    snapped.add(s);
  }

  /** 這一格是一段花色的第一張：上緣掛一張索引籤（suit：花色；null 拿掉）。 */
  function segLabel(slot, suit) {
    let tagEl = slot.querySelector(":scope > .fav-seg");
    if (!suit) {
      if (tagEl) tagEl.remove();
      delete slot.dataset.segStart;
      return;
    }
    if (!tagEl) {
      tagEl = document.createElement("span");
      tagEl.className = "fav-seg";
      tagEl.setAttribute("aria-hidden", "true");
      slot.prepend(tagEl);
    }
    const text = CARD_SUIT_INFO[suit]?.zh || "自製";
    if (tagEl.textContent !== text) tagEl.textContent = text;
    tagEl.style.setProperty("--seg", `var(--suit-${CARD_SUIT_INFO[suit] ? suit : "custom"})`);
    slot.dataset.segStart = "true";
  }

  /**
   * 選的群組換了（或群組的牌變了）：不在新選擇裡的牌沉下去淡掉，留下的滑到新位置，新進來的由中間往兩旁浮上來。
   * 沉下去的動畫做完才重擺（DUR.micro）；動畫是 fill forwards，重擺時一定取消（牌節點會重複用，不取消下次出現是透明的）。
   */
  let refilterT = 0;
  let sinking = [];
  function refilter() {
    clearTimeout(refilterT);
    for (const s of sinking) {
      s._sink?.cancel();
      s._sink = null;
      s.style.pointerEvents = "";
    }
    sinking = [];
    const before = new Set([...fan.querySelectorAll(".fav-slot")].map((s) => s.dataset.tag));
    const next = new Set(shownTags());
    const going = [...fan.querySelectorAll(".fav-slot")].filter((s) => !next.has(s.dataset.tag));
    const finish = () => {
      for (const s of going) {
        s._sink?.cancel();
        s._sink = null;
        s.style.pointerEvents = "";
      }
      sinking = [];
      layout(true);
      if (reduced() || !open) return;
      const fresh = [...fan.querySelectorAll(".fav-slot")].filter((s) => !before.has(s.dataset.tag));
      riseSlots(fresh, 0, 22);
    };
    if (!going.length || reduced() || !open || el.dataset.hidden === "true") return finish();
    for (const s of going) {
      s.style.pointerEvents = "none";
      s._sink = s.querySelector(".fav-card")?.animate([{ translate: "0 0", opacity: 1 }, { translate: "0 18px", opacity: 0 }], { duration: DUR.micro, easing: css(CURVE.exit), fill: "forwards" });
    }
    sinking = going;
    refilterT = setTimeout(finish, DUR.micro);
  }
  // 群組變了（這一頁點的、別的分頁、別的裝置）：照新的選擇重擺。托盤自己在加牌、拿牌時改群組，先擋著不重擺兩次。
  let muteGroups = false;
  groups.onChange(() => {
    if (!muteGroups) refilter();
  });

  /**
   * 矮畫面的托盤可以多高：上緣到頂欄下緣（--fav-top），下緣是托盤的 bottom 加上抽牌列那一排。
   * 頂欄會換行（窄一點就多一排），高度寫在這裡給 CSS 用；頂欄變高、變矮時重擺一次。
   */
  let shortBox = null;
  let mastRo = null;
  function measureShort() {
    if (shortBox) return shortBox;
    const mast = document.querySelector(".mast");
    const cs = getComputedStyle(el);
    const top = mast?.offsetHeight || 0;
    const dock = document.getElementById("go-float") ? 62 : 0;
    // 6：跟頂欄留一點縫。
    const room = vh - top - 6 - (parseFloat(cs.bottom) || 10);
    // 真的太矮（連半張牌都露不出來）：打開時不讓抽牌列，直接蓋在它上面，收起來就回來。
    const cover = dock > 0 && room - dock < 130;
    shortBox = { room: cover ? room : room - dock, cover, side: parseFloat(cs.getPropertyValue("--fav-side")) || 200 };
    document.documentElement.style.setProperty("--fav-top", top + 6 + "px");
    if (mast && !mastRo && typeof ResizeObserver === "function") {
      let seen = top;
      mastRo = new ResizeObserver(() => {
        if (!SHORT.matches || !shortBox || mast.offsetHeight === seen) return;
        seen = mast.offsetHeight;
        shortBox = null;
        layout(false);
      });
      mastRo.observe(mast);
    }
    return shortBox;
  }
  SHORT.addEventListener("change", () => {
    shortBox = null;
    // 正在挑牌就不收：轉個方向不要把做到一半的事關掉。
    if (!editing) {
      open = !SHORT.matches && savedOpen();
      if (!open) G.closeMenu();
    }
    if (morphEnd) morphEnd();
    layout(false);
    onChange();
  });

  /** 重擺托盤。animate：位置變化用轉場滑過去（加牌、出牌）。 */
  function layout(animate = true) {
    const m = measure();
    // 手機上字盒的牌很大（一排三張），托盤照原樣會吃掉半個螢幕：整張等比例縮到 76px，長相不變。
    // 桌機上比字盒的牌大 15%：托盤浮在畫面最下面、離眼睛最遠，跟字盒一樣大看起來反而偏小。
    const most = vw >= 1024 && vh < TRAY_TALL ? Math.max(84, (vh * TRAY_PART) / 1.4625) : Infinity;
    let k = vw < 640 ? Math.min(1, 76 / m.w) : Math.min(TRAY_SCALE, most / m.w);
    if (SHORT.matches && open) {
      // 標頭 44、上下留白 28、牌底下 10（card.css 那一段的尺寸）。
      const fit = (measureShort().room - 82) / 1.4625;
      k = Math.min(k, Math.max(SHORT_CARD, fit) / m.w);
    }
    const w = Math.round(m.w * k * 10) / 10;
    const fs = Math.round(m.fs * k * 100) / 100;
    size.shown = w;
    const show = shownTags();
    const n = show.length;
    el.style.setProperty("--fav-card-w", w + "px");
    el.style.setProperty("--fav-card-fs", fs + "px");
    const kids = show.map(slotFor);
    const keep = new Set(kids);
    for (const c of [...fan.children]) if (!keep.has(c)) leave(c);
    kids.forEach((k, i) => {
      if (fan.children[i] !== k) fan.insertBefore(k, fan.children[i] || null);
    });
    // 花色分段：每一段第一張牌上緣突出一張小索引籤（花色的顏色、寫段名）。只有一個花色就不標。
    const multi = segmented && new Set(show.map(suitRank)).size > 1;
    kids.forEach((k, i) => {
      const first = multi && (i === 0 || suitRank(show[i - 1]) !== suitRank(show[i]));
      segLabel(k, first ? suitOf(show[i]) || "custom" : null);
    });
    if (!n) {
      const filtered = groups.selected().length > 0 && tags.some((t) => !inPool(t));
      empty.textContent = filtered
        ? "選的群組裡還沒有牌：在牌上按右鍵（手機長按）放進群組，或把牌拖到膠囊上。"
        : tags.length
        ? "偏好卡牌都在卡池裡了，從卡池拿下來就回到這裡。"
        : picking()
          ? `點${where}裡的牌加進來。`
          : "把字盒的牌拖到這裡，或按「＋ 挑牌」。";
      if (!empty.isConnected) fan.append(empty);
    } else empty.remove();
    if (hot >= n) hot = -1;
    // 只留一張在 Tab 順序裡：剛剛那張還在就是它，不然第一張。
    const cards = kids.map((k) => k.querySelector(".fav-card"));
    const keep0 = cards.find((c) => c.tabIndex === 0) || cards[0];
    for (const c of cards) c.tabIndex = c === keep0 ? 0 : -1;
    for (const t of show) {
      const s = slots.get(t);
      s.classList.toggle("is-arriving", pendingArrive.has(t));
      // 現在的分級（或別的規則）出不了這張：蓋章、變淡，說明寫在提示裡 —— 不然點下去牌上了版卻什麼都沒發生。
      const why = blocked(t);
      const card = s.querySelector(".fav-card");
      setCardFlag(card, why ? { kind: "ban", text: why } : null);
      s.classList.toggle("is-blocked", !!why);
      card.title = why ? `${why}：現在的設定抽不到它` : "點一下放進卡池";
    }
    el.dataset.open = open ? "true" : "false";
    el.dataset.editing = picking() ? "true" : "false";
    el.dataset.count = String(n);
    el.dataset.hidden = !keepTab && !tags.length && !editing && !open ? "true" : "false";
    const visibleOpen = open && el.dataset.hidden !== "true" ? "true" : "false";
    if (document.body.dataset.favHandOpen !== visibleOpen) document.body.dataset.favHandOpen = visibleOpen;
    const cover = SHORT.matches && visibleOpen === "true" && measureShort().cover ? "true" : "false";
    if ((document.body.dataset.favCover || "false") !== cover) document.body.dataset.favCover = cover;
    paintHead();
    placeAll(animate);
    // 托盤佔多高：下一格畫面開頭再量（那時本來就要排版），不在這裡逼一次同步排版。
    cancelAnimationFrame(spaceRaf);
    spaceRaf = requestAnimationFrame(syncSpace);
  }

  function setOpen(v) {
    const was = open;
    open = !!v;
    saveOpen();
    if (!open) G.closeMenu();
    if (!open && editing) {
      editing = false;
      document.body.dataset.handEdit = "false";
    }
    morphTo(() => layout(false), was !== open);
    onChange();
  }

  /**
   * 托盤打開／收起的變形：量變之前、變之後的大小，外框從一個大小長（縮）到另一個，
   * 牌跟著浮上來（沉下去）。收起來的時候牌還要看得到一下，所以先留著 .is-collapsing。
   * 從完全藏著（沒有牌）變出來：整個托盤從底下浮上來。
   */
  // 生圖時會卡：以前動的是外框的 width／height／border-radius —— 每一格都要在主執行緒排版，
  // 托盤的 ResizeObserver 跟著每格量一次、寫 --fav-h 讓整頁再排；外框還帶毛玻璃，尺寸一變
  // 就得重算背後那塊模糊，跟 ComfyUI 搶顯示卡。主執行緒一被生圖的進度事件佔住，整段就掉格。
  // 現在盒子只在開頭變一次大小，動畫只改 clip-path 的裁切範圍（不排版、不觸發 ResizeObserver），
  // 變形那一下關掉毛玻璃。收起時先把盒子釘在原來的大小，裁完才放回去。
  let morphEnd = null;
  let morphBlurFrame = 0;
  function restoreMorphBlur() {
    cancelAnimationFrame(morphBlurFrame);
    morphBlurFrame = 0;
    el.classList.remove("is-morphing");
  }
  function settleMorphBlur() {
    if (document.hidden || reduced()) return restoreMorphBlur();
    // 尺寸／裁切先回到靜態並畫過一格，再恢復毛玻璃，讓 backdrop-filter
    // 用收尾後的盒子重建，降低 iPhone 沿用舊裁切圖層的風險。
    morphBlurFrame = requestAnimationFrame(() => {
      morphBlurFrame = requestAnimationFrame(restoreMorphBlur);
    });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && morphBlurFrame) restoreMorphBlur();
  });
  function morphTo(change, changed) {
    // 上一段還沒播完就又按：先收尾（放開釘住的大小），再量「變之前」。
    if (morphEnd) morphEnd();
    restoreMorphBlur();
    const wasHidden = el.dataset.hidden === "true";
    const before = !wasHidden ? el.getBoundingClientRect() : null;
    if (!changed || reduced()) {
      change();
      return;
    }
    const cs = before ? getComputedStyle(el) : null;
    const pinned = cs ? { padding: cs.padding, radius: cs.borderRadius } : null;
    // 沒有牌：收起來就整個不見（不留標籤）。留一份原樣的淡出；用本尊的話，字和按鈕會先換成收起來的樣子才淡。
    const sinking = before && !open && !keepTab && !tags.length ? el.cloneNode(true) : null;
    el.classList.add("is-morphing");
    change();
    const after = el.dataset.hidden === "true" ? null : el.getBoundingClientRect();
    if (!after) {
      el.classList.remove("is-morphing");
      if (sinking) sink(sinking);
      return;
    }
    if (!before) {
      const a = el.animate([{ opacity: 0, transform: "translateY(16px)" }, { opacity: 1, transform: "none" }], { duration: DUR.medium, easing: css(CURVE.out), id: "fav-morph" });
      const done = () => {
        if (morphEnd !== done) return;
        morphEnd = null;
        a.cancel();
        settleMorphBlur();
      };
      morphEnd = done;
      a.onfinish = done;
      a.oncancel = done;
      riseCards(80);
      return;
    }
    const closing = !open;
    // 裁切框用「大的那個盒子」當座標：打開時盒子已經是大的；收起時把盒子釘在原來的大小。
    const box = closing ? before : after;
    const small = closing ? after : before;
    const inset = `${(small.top - box.top).toFixed(1)}px ${(box.right - small.right).toFixed(1)}px ${(box.bottom - small.bottom).toFixed(1)}px ${(small.left - box.left).toFixed(1)}px`;
    // 圓角只到標籤自己的圓（高度的一半），不要用 999px：一路插值過去，托盤中途會變成膠囊把牌切成橢圓。
    const pill = `inset(${inset} round ${(small.height / 2).toFixed(1)}px)`;
    // 攤開時裁切框比托盤大一圈，留給陰影：剛好切在邊上的話，播完那一下陰影才突然冒出來。
    const full = "inset(-40px -48px -56px -48px round 16px)";
    if (closing) {
      el.classList.add("is-collapsing");
      el.style.width = before.width + "px";
      el.style.height = before.height + "px";
      el.style.padding = pinned.padding;
      el.style.borderRadius = pinned.radius;
    }
    el.style.overflow = "hidden";
    const a = el.animate([{ clipPath: closing ? full : pill }, { clipPath: closing ? pill : full }], {
      duration: closing ? 300 : 360,
      easing: css(closing ? CURVE.inOut : CURVE.out),
      id: "fav-morph",
    });
    // 沉下去的牌停在看不見的地方，等外框縮完、托盤真的收起來才一起復原（不然會閃回來一下）。
    const sunk = [];
    const done = () => {
      if (morphEnd !== done) return;
      morphEnd = null;
      a.cancel();
      el.classList.remove("is-collapsing");
      el.style.overflow = "";
      el.style.width = "";
      el.style.height = "";
      el.style.padding = "";
      el.style.borderRadius = "";
      for (const s of sunk) s.cancel();
      settleMorphBlur();
    };
    morphEnd = done;
    a.onfinish = done;
    a.oncancel = done;
    if (closing) {
      // 由外往內一張一張沉下去（最外面的先走）。
      const cards = [...fan.querySelectorAll(".fav-card")];
      const mid = (cards.length - 1) / 2;
      cards.forEach((c, i) => {
        const d = Math.abs(i - mid);
        sunk.push(c.animate([{ translate: "0 0", opacity: 1 }, { translate: "0 22px", opacity: 0 }], { duration: DUR.micro, delay: Math.round((mid - d) * 18), easing: css(CURVE.exit), fill: "forwards" }));
      });
    } else riseCards(90);
  }

  /** 收起後整個不見的托盤：照打開的反方向沉下去、淡掉，只動位移和透明度。 */
  function sink(ghost) {
    ghost.removeAttribute("id");
    ghost.inert = true;
    ghost.setAttribute("aria-hidden", "true");
    ghost.classList.add("is-morphing"); // 毛玻璃關掉
    Object.assign(ghost.style, { pointerEvents: "none", viewTransitionName: "none" });
    el.after(ghost);
    const a = ghost.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(16px)" }], { duration: DUR.short, easing: css(CURVE.exit), fill: "forwards", id: "fav-morph" });
    const drop = () => {
      if (morphEnd === drop) morphEnd = null;
      dropAnimated(ghost);
    };
    morphEnd = drop;
    settle(a, DUR.short + 120).then(drop);
  }

  /** 牌從底下一張一張浮上來（由中間往兩旁）。 */
  function riseCards(delay0) {
    riseSlots([...fan.querySelectorAll(".fav-slot")], delay0, 26);
  }
  /**
   * 牌多時整排遠遠超出托盤：照整排的正中間算延遲，捲在最左邊看到的那幾張反而排到最後，
   * 80 張要空等一兩秒（2026-12-24）。超過 RISE_ALL 張就只演看得到的，從看得到那段的中間往兩旁；
   * 看不到的直接在位置上，不建動畫。
   */
  function riseSlots(list, delay0, gapMs) {
    if (list.length > RISE_ALL) list = onScreen(list);
    const mid = (list.length - 1) / 2;
    list.forEach((s, i) => {
      s.querySelector(".fav-card")?.animate([{ translate: "0 20px", opacity: 0 }, { translate: "0 0", opacity: 1 }], {
        duration: DUR.medium,
        delay: delay0 + Math.min(RISE_LAST, Math.round(Math.abs(i - mid) * gapMs)),
        easing: css(CURVE.out),
        fill: "backwards",
      });
    });
  }
  /** 托盤捲到的那一段裡的牌（不捲的托盤就是全部）。位置用擺的時候算好的 _x，只讀一次捲到哪、多寬。 */
  function onScreen(list) {
    if (!fanW) return list;
    const left = (scrolled = body.scrollLeft) - fanW / 2;
    const half = (size.shown || size.w) / 2;
    const right = left + body.clientWidth;
    return list.filter((s) => s._x != null && s._x + half > left && s._x - half < right);
  }

  /** 工具列上的「偏好卡牌」：沒牌就直接進挑牌；有牌就打開／收起托盤。 */
  function fromButton() {
    if (open && el.dataset.hidden !== "true") return setOpen(false);
    if (!tags.length) return toggleEdit(true);
    setOpen(true);
  }

  function play(tag) {
    const node = slots.get(tag)?.querySelector(".fav-card");
    const r = node?.getBoundingClientRect();
    const i = node && node === document.activeElement ? cardsNow().indexOf(node) : -1;
    hot = -1;
    onPlay(tag, r || null);
    // 用鍵盤出牌：焦點留在托盤，落到旁邊那張（不要掉回頁面最上面）。
    if (i >= 0) refocus(i);
  }

  const cardsNow = () => [...fan.querySelectorAll(".fav-slot:not(.is-out) .fav-card")];

  /** 托盤只有一張牌在 Tab 順序裡（跟字盒一樣），方向鍵在牌之間移動。 */
  function focusCard(card) {
    if (!card) return;
    for (const c of fan.querySelectorAll(".fav-card")) c.tabIndex = c === card ? 0 : -1;
    card.focus({ preventScroll: true });
  }
  function refocus(i) {
    setTimeout(() => {
      const cards = cardsNow().filter((c) => c.isConnected && !c.closest(".fav-slot").style.pointerEvents);
      if (cards.length) focusCard(cards[Math.min(i, cards.length - 1)]);
      else tab.focus({ preventScroll: true });
    }, 0);
  }

  /** 加一張。from：來源的位置（字盒上那張），牌從那裡飛進托盤。 */
  function add(tag, from = null, { at = null, quiet = false } = {}) {
    if (!open) setOpen(true);
    if (tags.includes(tag)) {
      const c = slots.get(tag)?.querySelector(".fav-card");
      if (c?.isConnected && !reduced()) c.animate([{ translate: "0 0" }, { translate: "0 -8px" }, { translate: "0 0" }], { duration: DUR.medium, easing: css(CURVE.out) });
      return false;
    }
    if (tags.length >= max) {
      if (!reduced()) tab.animate([{ translate: "0 0" }, { translate: "-6px 0" }, { translate: "6px 0" }, { translate: "-3px 0" }, { translate: "0 0" }], { duration: DUR.medium, easing: css(CURVE.out) });
      onFull();
      return false;
    }
    insertAt(tag, at);
    save();
    // 只選了一個群組時加的牌：直接進那一組（不用再拖一次）。選了好幾組、新牌又不在裡面：回到「全部」，
    // 不然加進來的牌落在看不到的地方。
    const sel = groups.selected();
    if (sel.length) {
      muteGroups = true;
      const real = sel.filter((id) => id !== UNGROUPED_ID);
      if (sel.length === 1 && real.length === 1) groups.add(real[0], tag);
      else if (!groups.shows(tag)) groups.select([]);
      muteGroups = false;
    }
    layout(true);
    if (quiet) snap(tag);
    else reveal0(tag);
    onChange();
    const s = slots.get(tag);
    if (s?.isConnected && !reduced() && !quiet) {
      if (from) flyInto(s, from);
      else s.querySelector(".fav-card").animate([{ translate: "0 18px", opacity: 0 }, { translate: "0 0", opacity: 1 }], { duration: DUR.medium, easing: css(CURVE.out) });
    }
    if (!reduced()) el.querySelector(".fav-count")?.animate([{ scale: "1" }, { scale: "1.35" }, { scale: "1" }], { duration: DUR.medium, easing: css(CURVE.out) });
    return true;
  }

  /** 挑牌模式：點一下加、再點一下拿掉。 */
  function toggle(tag, from = null) {
    if (tags.includes(tag)) remove(tag);
    else add(tag, from);
  }

  function flyInto(slot, from) {
    const card = slot.querySelector(".fav-card");
    const f = cloneCard(card);
    f.classList.remove("fav-card");
    // 起飛時跟字盒那張一樣大：字級照寬度比例放回去（手機上托盤的牌是縮過的）。
    f.style.fontSize = (parseFloat(getComputedStyle(card).fontSize) * from.width) / (card.offsetWidth || from.width) + "px";
    card.style.visibility = "hidden";
    // 追著落點飛：托盤正在變寬、整排往兩旁讓，落點一路在動，影子跟著它落下。
    flight(f, from, () => (card.isConnected ? card : null), {
      tilt: -4,
      onLand: () => {
        card.style.visibility = "";
        if (!reduced()) card.animate([{ translate: "0 3px", scale: "0.98" }, { translate: "0 -1px", scale: "1.01" }, { translate: "0 0", scale: "1" }], { duration: DUR.short, easing: css(CURVE.out) });
      },
    });
  }

  /** 從手牌拿掉（×、Delete、拖回字盒、被封鎖、挑牌時再點一次）。 */
  function remove(tag, { quiet = false } = {}) {
    if (!tags.includes(tag)) return;
    const s = slots.get(tag);
    const was = tags.indexOf(tag);
    // 拿出偏好卡牌也從所有群組拿掉；「復原」連群組一起放回（先放回群組，選著群組時牌才看得到）。
    muteGroups = true;
    const had = groups.drop([tag]);
    muteGroups = false;
    // × 很小、就在要點的牌旁邊，手滑很常見：給一次反悔的機會（挑牌模式是故意點掉的，不問）。
    if (!quiet && !editing)
      onRemoved(tag, () => {
        muteGroups = true;
        for (const id of had) groups.add(id, tag);
        muteGroups = false;
        restore(tag, was);
      });
    tags = tags.filter((t) => t !== tag);
    save();
    slots.delete(tag);
    pendingArrive.delete(tag);
    hot = -1;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (s) leave(s);
      layout(true);
      onChange();
    };
    if (s?.isConnected && !quiet && !reduced()) {
      s.style.pointerEvents = "none";
      const a = s.querySelector(".fav-card").animate(
        [
          { opacity: 1, translate: "0 0", scale: "1" },
          { opacity: 0, translate: "0 22px", scale: "0.92" },
        ],
        { duration: DUR.micro, easing: css(CURVE.exit), fill: "forwards" }
      );
      a.onfinish = finish;
      setTimeout(finish, 320);
    } else finish();
  }

  /** 復原：放回原本的位置，從底下浮上來。 */
  function restore(tag, at) {
    if (tags.includes(tag) || tags.length >= max || !known(tag)) return;
    if (!open) setOpen(true);
    tags.splice(Math.min(at, tags.length), 0, tag);
    save();
    layout(true);
    reveal0(tag);
    onChange();
    const c = slots.get(tag)?.querySelector(".fav-card");
    if (c?.isConnected && !reduced()) c.animate([{ translate: "0 22px", opacity: 0 }, { translate: "0 0", opacity: 1 }], { duration: DUR.medium, easing: css(CURVE.out) });
  }

  function toggleEdit(force) {
    editing = force === undefined ? !editing : !!force;
    const opening = editing && !open;
    if (opening) {
      open = true;
      saveOpen();
    }
    document.body.dataset.handEdit = editing ? "true" : "false";
    hot = -1;
    morphTo(() => layout(true), opening);
    onChange();
  }

  /**
   * 一張牌要從卡池回到托盤：先把位置擺好、藏著，影子落地（delay 毫秒後）才亮出來。
   * 房間的「飛回去」拿 nodeOf(tag) 的位置當落點。
   */
  function arriveAt(tag, delay = 480) {
    pendingArrive.add(tag);
    slots.get(tag)?.classList.add("is-arriving");
    // delay 是保險：影子落地時房間會先呼叫 reveal()；沒呼叫（影子沒飛）時間到也會亮。
    setTimeout(() => reveal(tag), delay);
  }

  /** 飛回來的影子落地了：那張亮出來，輕輕壓一下。 */
  function reveal(tag) {
    if (!pendingArrive.delete(tag)) return;
    const s = slots.get(tag);
    if (!s) return;
    s.classList.remove("is-arriving");
    if (!reduced()) s.querySelector(".fav-card").animate([{ translate: "0 3px", scale: "0.98" }, { translate: "0 -1px", scale: "1.01" }, { translate: "0 0", scale: "1" }], { duration: DUR.short, easing: css(CURVE.out) });
  }

  /**
   * 牌從卡池回到手上（清版、拿下來、被擠掉）：snaps 是那幾張離開前的樣子 [{ node, rect }]
   * （房間在重畫之前量好，重畫之後同一個 task 裡呼叫，中間不會有一格牌不見了的空白）。
   *   托盤開著：每張飛回它在托盤上的那一格（那格先留好、藏著，托盤變寬、整排讓位都跟得上），
   *             落地時轉到扇形上那一格的角度，落定才亮。
   *   托盤收著：飛向那顆標籤的圖示、縮小被收進去，最後一張進去時標籤脹一下 —— 不自己打開托盤。
   * delay：第一張什麼時候起飛；每張再錯開一點（像一張一張收回手裡）。回傳全部落地要多久。
   */
  function receive(snaps, { delay = 0, stagger = 45 } = {}) {
    const mine = snaps.filter((s) => s && s.rect && s.rect.width && tags.includes(s.node.dataset.tag));
    if (!mine.length) return 0;
    if (reduced()) {
      for (const s of mine) reveal(s.node.dataset.tag);
      return 0;
    }
    // 由左到右收（跟手牌的順序一樣），看起來是一張一張拿回手裡，不是同時亂飛。
    mine.sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top);
    let end = 0;
    let left = mine.length;
    mine.forEach((snap, i) => {
      const tag = snap.node.dataset.tag;
      const d = delay + i * stagger;
      // 托盤那一格先藏著；時間只是保險，正常是影子落地時 reveal。
      arriveAt(tag, d + 2400);
      const slotCard = open ? slots.get(tag)?.querySelector(".fav-card") : null;
      // 影子用托盤那張（同一張牌，沒有卡池上的墨點、附帶章）：離開卡池就是手上的那張了。
      const ghost = cloneCard(slotCard || makeNode(tag));
      ghost.classList.remove("fav-card", "is-related", "is-stamped", "is-popped");
      ghost.style.visibility = "";
      ghost.removeAttribute("tabindex");
      const landed = () => {
        reveal(tag);
        left -= 1;
        if (!left && !open) pulse();
      };
      let f;
      if (slotCard) {
        f = flight(ghost, snap.rect, () => (open && slots.get(tag)?.isConnected ? slots.get(tag).querySelector(".fav-card") : null), {
          delay: d,
          // 弧拱低一點：托盤在下面，拱太高會先往上飛、跟收成一疊的牌撞在一起。
          arc: 12,
          zIndex: 95,
          tilt: i % 2 ? 4 : -4,
          endRotate: angleOf(tag),
          onLand: landed,
        });
      } else {
        // 收著：落點是標籤上那個圖示，牌縮成兩成被收進去。
        const into = () => {
          const icon = tab.querySelector("svg") || tab;
          const r = icon.getBoundingClientRect();
          const w = snap.rect.width * 0.2;
          return { left: r.left + r.width / 2 - w / 2, top: r.top + r.height / 2 - (w * 1.4625) / 2, width: w };
        };
        f = flight(ghost, snap.rect, into, { delay: d, arc: 24, tilt: i % 2 ? 6 : -6, endOpacity: 0.15, scaleLate: 0.8, zIndex: 95, onLand: landed });
      }
      end = Math.max(end, d + f.duration);
    });
    return end;
  }

  /**
   * 牌從手上打出去（撤回清版、復原清空）時，影子從哪裡出發：
   * 托盤開著是它那一格（牌本身的大小和角度，不是轉過之後的外框）；收著是標籤的圖示
   * （scale 0.2，飛出來的路上才長成一張牌）；托盤完全藏著就 null（房間自己決定從哪裡來）。
   * 要在重畫之前量（重畫之後那一格就讓出去了）。node：影子要複製的那張。
   */
  function launchFrom(tag, cardW = 84) {
    const card = open ? slots.get(tag)?.querySelector(".fav-card") : null;
    if (card && card.isConnected) {
      const r = card.getBoundingClientRect();
      const w = card.offsetWidth;
      const h = card.offsetHeight;
      return { rect: { left: r.left + r.width / 2 - w / 2, top: r.top + r.height / 2 - h / 2, width: w, height: h }, node: card, rotate: angleOf(tag) };
    }
    if (el.dataset.hidden === "true") return null;
    // 收著：一張正常大小的牌，中心對著標籤的圖示，從兩成大開始長（startScale）。影子用乾淨的那張牌。
    const icon = tab.querySelector("svg") || tab;
    const r = icon.getBoundingClientRect();
    const h = cardW * 1.4625;
    return { rect: { left: r.left + r.width / 2 - cardW / 2, top: r.top + r.height / 2 - h / 2, width: cardW, height: h }, node: makeNode(tag), rotate: 0, scale: 0.2 };
  }

  /** 托盤上那一格現在的角度（扇形的那一點點斜）。 */
  function angleOf(tag) {
    const m = /rotate\((-?[\d.]+)deg\)/.exec(slots.get(tag)?.style.transform || "");
    return m ? parseFloat(m[1]) : 0;
  }

  /** 收著的標籤脹一下（牌被收進去了）。 */
  function pulse() {
    if (reduced()) return;
    el.animate([{ scale: "1" }, { scale: "1.08" }, { scale: "1" }], { duration: DUR.long, easing: css(CURVE.settle) });
    el.querySelector(".fav-count")?.animate([{ scale: "1" }, { scale: "1.3" }, { scale: "1" }], { duration: DUR.long, easing: css(CURVE.settle) });
  }

  /** 字盒上標出哪幾張在手牌裡（root 底下的 .card[data-tag]）。 */
  function mark(root) {
    if (!root) return;
    const set = new Set(tags);
    const stamped = [];
    const animate = !reduced();
    for (const n of root.querySelectorAll(".card[data-tag]")) {
      if (set.has(n.dataset.tag)) {
        // 剛加進手牌的那張：「手」像橡皮章壓下來（跟「在池」同一個手感）；本來就有的不重蓋。
        if (n.dataset.inHand !== "true" && animate) {
          n.classList.remove("is-hand-stamp");
          stamped.push(n);
        }
        n.dataset.inHand = "true";
      } else delete n.dataset.inHand;
    }
    if (stamped.length) {
      void root.offsetWidth;
      for (const n of stamped) {
        n.classList.add("is-hand-stamp");
        clearTimeout(n._handStampTimer);
        n._handStampTimer = setTimeout(() => n.classList.remove("is-hand-stamp"), DUR.long + 40);
      }
    }
  }

  let resizeRaf = 0;
  window.addEventListener("resize", () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      shortBox = null;
      layout(false);
    });
  });
  layout(false);

  return {
    el,
    fan,
    get editing() {
      return editing;
    },
    get open() {
      return open && el.dataset.hidden !== "true";
    },
    get count() {
      return tags.length;
    },
    max,
    has: (t) => tags.includes(t),
    tags: () => [...ordered()],
    add,
    toggle,
    hover,
    drop,
    remove,
    toggleEdit,
    setOpen,
    toggleOpen: () => setOpen(!open),
    fromButton,
    update: () => layout(true),
    /** 房間給的寬度變了（room）：重排，不演。 */
    fit: () => layout(false),
    /** 打開的托盤蓋住視窗底下多高（收著是 0）。 */
    get cover() {
      return open && shownH ? shownH + 10 : 0;
    },
    arriveAt,
    reveal,
    receive,
    launchFrom,
    mark,
    /** 換掉整份（牌組、貼上的提示詞）。回傳換之前那份，給「復原」用。 */
    replace(list) {
      const was = [...tags];
      tags = [...new Set(list)].filter(known).slice(0, max);
      save();
      for (const t of [...slots.keys()]) if (!tags.includes(t)) slots.delete(t);
      if (!open) setOpen(true);
      layout(true);
      riseCards(0);
      onChange();
      return was;
    },
    /** 別的分頁改了同一份（墨池、卡冊開在不同分頁）：照存檔重讀。 */
    reload() {
      const next = store.list().filter(known).slice(0, max);
      if (next.length === tags.length && next.every((t, i) => t === tags[i])) return;
      const wasEmpty = !tags.length && !SHORT.matches; // 矮畫面照樣先收著（見 SHORT）
      tags = next;
      for (const t of [...slots.keys()]) if (!tags.includes(t)) slots.delete(t);
      // 新裝置第一次開：開頁時這台還沒有牌（托盤照「沒牌就收著」），伺服器那份晚一點才到。
      // 沒自己開關過的話，跟下次開頁一樣（有牌就開著）—— 以前第一次一直收成小標籤，第二次才打開。
      if (wasEmpty && tags.length && !open && startOpen == null && roomy() && read(openKey, null) === null) return setOpen(true);
      layout(false);
      onChange();
    },
    /** 托盤上那張牌（收起來、沒擺出來就 null）：房間拿它當飛回來的落點。 */
    nodeOf: (t) => (open && slots.get(t)?.isConnected ? slots.get(t).querySelector(".fav-card") : null),
    /** 牌的選單（觸控長按原地放開：房間拖曳的 onHold 叫這個）。回傳 true＝開了。 */
    menuAt,
    /** 拖曳的落點：每顆群組膠囊（房間放在托盤那一區前面，先認）。 */
    groupZones: () => (open && el.dataset.hidden !== "true" ? G.zones() : []),
    /** 牌拖到膠囊上放開：不在偏好卡牌就先加進來，再放進那一組。回傳給 drag.js 的落點。 */
    dropToGroup(gid, tag) {
      if (!tags.includes(tag) && !add(tag, null, { quiet: true })) return false;
      return G.dropTo(gid, tag);
    },
  };

  function menuAt(tag, node) {
    const n = node?.isConnected ? node : slots.get(tag)?.querySelector(".fav-card");
    if (!n || !tags.includes(tag)) return false;
    setHot(-1);
    G.cardMenu(tag, n.getBoundingClientRect(), n);
    return true;
  }
}
