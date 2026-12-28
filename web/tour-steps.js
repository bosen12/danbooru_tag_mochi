/**
 * 新手導覽的步驟（tour.js 跑）：每個房間一串。
 *   title、text：小視窗裡的字。target({ phone })：要亮出來的那一塊（找不到、看不到就略過這一步）。
 *   when({ phone })：只在手機／電腦出現的步驟。wait({ phone })：要真的做到才往下（todo 是提示）。
 *   enter()：進這一步時記下現在的狀態（例如池子裡幾張），wait 拿來比。
 *   dim: false：不要整片變暗（彈窗開著的那一步）。
 */
import { anyOverlay } from "./ui.js";

export const ROOM_ZH = { mochi: "墨池", fuse: "疊印台", book: "卡冊", album: "作品冊", parse: "解析池" };

const $ = (sel) => document.querySelector(sel);
const count = (sel) => document.querySelectorAll(sel).length;
const pickerOpen = () => document.body.dataset.picker === "open";
const desktop = ({ phone }) => !phone;
const mobile = ({ phone }) => phone;

// 合成池（墨池）／卡池（疊印台）裡有幾張牌：「放一張進去」那一步拿來比。
const base = { pool: 0, plate: 0, trial: "" };
const poolCards = () => count("#pool-well .card");
const plateCards = () => count("#registers .plate-card");
const pickedTrial = () => $('#trials [aria-checked="true"]')?.textContent || "";

// 每個房間結尾前一步：頂欄的「社群」（community.js），加入 Discord 伺服器。
const COMMUNITY = {
  target: () => $("#social-menu #community-btn") ? $("[popovertarget=social-menu]") : $("#community-btn"),
  title: "加入社群",
  text: "頂欄的「社群」：加入墨池的 Discord 伺服器，分享作品、問用法、回報問題、許願新牌都在那裡；原始碼在 GitHub。",
};

// 安裝成 App（install-app.js）：瀏覽器說可以裝才有那個連結；裝好了、或用 App 視窗開的就沒有，
// 找不到目標的步驟導覽會自己略過，所以裝好之後不會再教。
const INSTALL = {
  target: () => $("#install-app-btn"),
  title: "安裝成 App",
  text: "頂欄的「安裝成 App」：裝好後墨池有自己的視窗、桌面和開始選單的圖示，右鍵圖示可以直接開各個房間；伺服器照樣要開著。",
};

const MOCHI = [
  {
    title: "歡迎來到墨池",
    text: "墨池是「抽牌生圖」的地方：你挑幾張想要的牌，其他的交給引擎補，按一下就送去 ComfyUI 畫。跟著做一次就會了。",
  },
  {
    when: desktop,
    target: () => $("#library"),
    title: "字盒：所有的牌",
    text: "每張牌是一個元素：髮色、服裝、姿勢、場景…。上面可以打字找（中文、英文都可以），或按花色篩選。",
  },
  {
    when: desktop,
    target: () => $("#lib-grid"),
    enter: () => (base.pool = poolCards()),
    wait: () => poolCards() > base.pool,
    title: "放一張牌進合成池",
    text: "點字盒裡的牌，它就會飛進右邊的合成池。",
    todo: "點任何一張牌（例如「長髮」）。",
  },
  {
    when: mobile,
    target: () => $("#lib-toggle"),
    wait: pickerOpen,
    title: "打開字盒",
    text: "手機上字盒收在這顆「挑牌」裡：所有的牌（髮色、服裝、姿勢、場景…）都在裡面。",
    todo: "按「挑牌」。",
  },
  {
    when: mobile,
    target: () => $("#lib-grid"),
    enter: () => (base.pool = poolCards()),
    wait: () => poolCards() > base.pool,
    title: "挑一張牌",
    text: "點一張牌，它就收進下面的合成池。上面可以打字找，或按花色篩選。",
    todo: "點任何一張牌（例如「長髮」）。",
  },
  {
    when: mobile,
    target: () => $(".picker-done"),
    wait: () => !pickerOpen(),
    title: "挑好了",
    text: "可以一次挑好幾張。挑完按「完成」收起字盒。",
    todo: "按「完成」。",
  },
  {
    target: () => $("#pool-well"),
    title: "合成池",
    text: "放進來的牌，每一張圖都一定會有。點牌看詳情；滑鼠停在牌上滾輪（或按 ＋／−）調份量，數字在牌的右下角。不要了再點一次字盒裡那張。",
  },
  {
    target: () => $("#pool-paste"),
    title: "貼上提示詞",
    text: "合成池上的「貼上」：貼一段別處看到的提示詞（Civitai 的範例、別人的 POS），詞庫有的直接變成牌放進來；沒有的會列出來，可以複製。",
  },
  {
    target: () => $("#pool-decks"),
    title: "牌組",
    text: "「牌組」把現在的合成池取名存起來，下次一鍵套用；手機、電腦共用同一份。只存牌，不存規則。",
  },
  {
    target: () => $(".fav-hand .fav-tab") || $("#hand-btn"),
    title: "偏好卡牌",
    text: "視窗底部的偏好卡牌：常用的牌收在這裡，點一下就放進合成池。把字盒的牌拖到托盤，或按「＋ 挑牌」再點牌就加進來；墨池、疊印台、卡冊和每台裝置共用同一份。",
  },
  {
    target: () => $("#trash"),
    title: "廢字簍",
    text: "右下角的廢字簍：丟進去的牌不會被抽到（例如永遠不想要的服裝）。把牌拖進去；或點開它，再點字盒的牌丟進來，點第二次撿回去。",
  },
  {
    target: () => $("#rating"),
    title: "分級",
    text: "頂欄的分級：全年齡、敏感、情色、色情，決定哪些牌抽得到、哪些尺度能用。旁邊的「不限」打開後，所有牌都不受分級限制。",
  },
  {
    target: () => $("#rules"),
    title: "規則",
    text: "時代、人物、尺寸、姿勢參考；「更多規則」裡是每段抽幾張、姿勢的尺度格、角色。一開始每段都是 0，只抽合成池的牌；想讓引擎補長相、服裝、姿勢、場景，就把那一段調上去。灰掉的尺度格要先在頂欄把分級換成敏感或色情。",
  },
  {
    // 卡片群組（group-picks.js）：「更多規則」收著就幫忙打開，亮出每段張數那一列（旁邊的疊牌圖示）。
    // 導覽先看目標在不在才進這一步，所以收著時先拿「更多規則」本身當目標，打開之後才換成那一列。
    enter: () => {
      const more = $("#more-rules-btn");
      if (more?.getAttribute("aria-expanded") === "false") more.click();
    },
    target: () => ($("#more-rules-btn")?.getAttribute("aria-expanded") === "true" && $("#rules .gp-pill")?.closest(".rule-row")) || $("#more-rules-btn"),
    title: "群組：指定從哪幾組抽",
    text: "「更多規則」裡，每段張數旁邊那顆疊牌圖示是群組。長相、服裝、姿勢、場景各自可以建好幾組牌（在卡冊上方的書架建）；勾了哪幾組，那一段就只從那幾組抽，可以選整組一起或混著抽。沒勾就照常隨機。姿勢的群組面板裡還能勾每個尺度格抽哪些小分類、每張抽幾張。",
  },
  {
    target: () => $("#ckpt-pick-btn") || $("#lora-pick-btn"),
    title: "底模與 LoRA",
    text: "頂欄右邊可以換底模（畫風的基礎）、加 LoRA。不確定就先用預設的。",
  },
  {
    target: () => $("#go-bar .btn-primary"),
    title: "抽並生圖",
    text: "按下去：合成池的牌加上引擎照「每段抽幾個」補的牌，送 ComfyUI 畫。「一次」可以一次印好幾張；「只抽牌」只看抽到什麼、不畫。",
  },
  {
    target: () => $("#wall-head"),
    title: "成品",
    text: "畫好的會出現在這下面：點開看大圖、☆ 收藏進作品冊、Hires 放大、不要的撤下。印的時候頂欄也看得到進度。",
  },
  {
    // AI 助手是實驗功能：關著時頂欄沒有這顆印章，整步不算進步數（關著跟原本一模一樣）。
    when: () => !!$("#ai-chat-btn"),
    target: () => $("#ai-chat-btn"),
    title: "墨池助手",
    text: "頂欄的印章是墨池助手（實驗功能）：用一句話說想要的畫面，它幫你配牌、改規則、勾群組、抽一輪；每一步都看得到，寫入的可以復原。Ctrl+/ 開關。",
  },
  {
    target: () => $(".page-switch"),
    title: "其他房間",
    text: "疊印台：一層層疊牌，先看四張試印再付印。卡冊：每張牌用過幾次、成就。作品冊：收藏的、印過的每一張。每個房間都有自己的導覽。",
  },
  COMMUNITY,
  INSTALL,
  {
    title: "準備好了",
    text: "挑幾張牌、按「抽並生圖」試試看吧！之後想再看一次，按頂欄的「導覽」。",
  },
];

const FUSE = [
  {
    title: "歡迎來到疊印台",
    text: "疊印台是「先看再印」：你一張張把牌疊上卡池，引擎同時補出四種組合（試印 A～D），挑你喜歡的那個再付印。",
  },
  {
    when: desktop,
    target: () => $("#case"),
    title: "字盒",
    text: "所有的牌都在這。點一下放上卡池，再點一下拿下來；上面可以打字找。",
  },
  {
    when: desktop,
    target: () => $("#case-grid"),
    enter: () => (base.plate = plateCards()),
    wait: () => plateCards() > base.plate,
    title: "疊一張牌上去",
    text: "點字盒裡的牌，它就疊上中間的卡池。",
    todo: "點任何一張牌。",
  },
  {
    when: mobile,
    target: () => $("#case-open"),
    wait: pickerOpen,
    title: "打開字盒",
    text: "手機上字盒收在「挑牌」裡。",
    todo: "按「挑牌」。",
  },
  {
    when: mobile,
    target: () => $("#case-grid"),
    enter: () => (base.plate = plateCards()),
    wait: () => plateCards() > base.plate,
    title: "挑一張牌",
    text: "點一張牌，它就疊上卡池。",
    todo: "點任何一張牌。",
  },
  {
    when: mobile,
    target: () => $("#case .picker-done"),
    wait: () => !pickerOpen(),
    title: "挑好了",
    text: "挑完按「完成」收起字盒。",
    todo: "按「完成」。",
  },
  {
    target: () => $("#plate"),
    title: "卡池",
    text: "你疊上的牌照花色排好，每一張都會進付印的圖。還空著時，可以點起手式或你的牌組直接套用；右上有撤回、清版。",
  },
  {
    target: () => $(".fav-hand .fav-tab") || $("#hand-btn"),
    title: "偏好卡牌",
    text: "視窗底部的偏好卡牌：常用的牌收在這裡，點一下就放上卡池。跟墨池、卡冊和每台裝置共用同一份。",
  },
  {
    target: () => $("#decks-btn"),
    title: "牌組",
    text: "「牌組」把卡池取名存起來，或套用存過的牌組；跟墨池共用。只存牌，不存規則。",
  },
  {
    target: () => $("#trials"),
    enter: () => (base.trial = pickedTrial()),
    wait: () => pickedTrial() !== base.trial,
    title: "試印 A～D",
    text: "引擎用你的牌補出四種組合，圓圈是它補進來的牌。點一格看它的組合；「換一批」整批重抽。",
    todo: "點另一個試印（例如 B）。",
  },
  {
    target: () => $("#print-bar"),
    title: "付印",
    text: "選好了按「付印」，送 ComfyUI 畫。畫的時候可以接著疊下一版。",
  },
  {
    target: () => $("#line"),
    title: "晾紙繩",
    text: "印好的作品夾在這條繩上；點一張看大圖、收藏、Hires、修臉，或回到它當時的版。",
  },
  {
    target: () => $("#rules-btn"),
    title: "規則",
    text: "尺寸、畫面裡有誰、時代、尺度、姿勢參考都在這顆鈕裡。",
  },
  COMMUNITY,
  INSTALL,
  {
    title: "準備好了",
    text: "疊幾張牌、挑一個試印、按「付印」試試看吧！之後想再看一次，按頂欄的「導覽」。",
  },
];

const BOOK = [
  {
    title: "歡迎來到卡冊",
    text: "卡冊是你的牌的紀錄：每張牌用過幾次、印出來好不好、收集了多少。",
  },
  {
    target: () => $("#book-suits"),
    title: "花色",
    text: "按花色篩選。花色圖章外圈那一圈，是這個花色點亮（用過）了幾成。",
  },
  {
    target: () => $("#book-sort"),
    title: "排序",
    text: "多到少、少到多、新到舊、舊到新；「出好圖」「常撤下」看哪些牌常出好圖、哪些常被你撤下（要先印一陣子才排得出來）。「含禁用」把不能用的角色也列出來。",
  },
  {
    // 群組書架（book-groups.js）
    target: () => $("#book-shelf"),
    title: "群組",
    text: "上方的書架是卡片群組：長相、服裝、姿勢、場景各自可以建好幾組牌。按「＋」建一組，再點牌加進去；點一疊只看那組的牌，標頭有「在墨池用這組」。墨池抽牌時就能指定從哪幾組抽。",
  },
  {
    target: () => $("#book-grid"),
    wait: () => anyOverlay(),
    title: "看一張牌",
    text: "點一張牌，打開它的詳情。",
    todo: "點任何一張牌。",
  },
  {
    dim: false,
    wait: () => !anyOverlay(),
    title: "牌的詳情",
    text: "用過幾次、戰績、用它做過的圖都在這裡；可以帶去墨池，或加進偏好卡牌。",
    todo: "看完按右上的 ✕ 關掉。",
  },
  {
    target: () => document.querySelector(".fav-hand .fav-tab"),
    title: "偏好卡牌、送去墨池",
    text: "牌上的 ＋ 把牌送去墨池合成池，人留在這裡繼續挑。展開底下的偏好卡牌時，點牌就收進長期常用的那一排（跟墨池同一份）。",
  },
  {
    target: () => $("#book-ach"),
    title: "成就牆",
    text: "每個花色的收集進度和成就。只看不擋：沒解鎖的牌照樣能用。",
  },
  COMMUNITY,
  INSTALL,
  {
    title: "就是這樣",
    text: "之後想再看一次，按頂欄的「導覽」。",
  },
];

const ALBUM = [
  {
    title: "歡迎來到作品冊",
    text: "收藏的作品、印過的每一張、每個模型的成績都在這裡。",
  },
  {
    target: () => $("#album-tabs"),
    title: "三個分頁",
    text: "作品＝你收藏的；日誌＝印過的每一張（沒收藏的也查得到）；模型＝每個底模、LoRA 的成績。",
  },
  {
    target: () => $("#works-group"),
    title: "分輯",
    text: "依時代、髮色、服裝、場景把作品分段。點一件作品看大圖、用了哪些牌、相似的作品，也能把牌帶回墨池。",
  },
  {
    target: () => $("#album-q"),
    title: "找",
    text: "打牌名、提示詞、底模都找得到。",
  },
  {
    target: () => $('#album-tabs [data-v="log"]'),
    wait: () => !$("#album-log")?.hidden,
    title: "看日誌",
    text: "日誌記著印過的每一張：時間、從哪一頁送的、花多久、有沒有收藏。",
    todo: "點「日誌」。",
  },
  {
    target: () => $("#log-filters"),
    title: "篩選",
    text: "只看收藏的、撤下的、印壞的、Hires。點一列看配方，可以補收藏、把牌帶回墨池。",
  },
  COMMUNITY,
  INSTALL,
  {
    title: "就是這樣",
    text: "之後想再看一次，按頂欄的「導覽」。",
  },
];

const PARSE = [
  {
    title: "歡迎來到解析池",
    text: "丟一張圖進來，ComfyUI 的 WD14 Tagger 認出畫面裡的字，詞庫有的變成牌。",
  },
  {
    target: () => $("#parse-plate"),
    title: "放圖",
    text: "把圖拖進來、貼上（Ctrl+V），或點一下選圖。放進來就開始解析，大約幾秒。",
  },
  {
    target: () => $("#parse-gear"),
    title: "解析設定",
    text: "換模型、調最低信心（低一點認得多、也比較會亂猜）、角色門檻、不要的字。",
  },
  {
    target: () => $("#parse-out"),
    title: "挑牌",
    text: "牌照花色排好，每張標「確定」或「可能」。點一張就不帶它；上面可以切換只要確定的。",
  },
  {
    target: () => $("#parse-bar"),
    title: "帶走",
    text: "選好的牌放進墨池的合成池，或送到疊印台一層層疊。",
  },  COMMUNITY,
  INSTALL,
];

export const STEPS = { mochi: MOCHI, fuse: FUSE, book: BOOK, album: ALBUM, parse: PARSE };
