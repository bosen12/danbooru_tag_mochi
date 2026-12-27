/**
 * 連抽對照：同一手起手牌、同一顆種子，「避開重複」關（V7.2）和開（V7.3）各抽一手，一輪接一輪，看它怎麼避開前面出過的整手牌。
 * 獨立頁用（replay.html），父頁要自己載 replay-series.css。
 *
 *   mountSeries(root, { tags, seed, rating, heat, mode, exclude }, { en, image }) → { stop() }
 *
 * image(tag) 就是 replay-hand.js 的 hand.image：每次回一個新的 <img>，沒有卡面回 null。
 * 掛上去就自己抽第一輪。stop() 停下並撤掉還在路上的那輪，抽好的留在畫面上，之後還能再按。
 *
 * 兩手牌：DOM 照抽到的順序；畫面上只有一手有的放大排前面，共有的調暗排後面（fitHands 排位置）。
 * 兩手完全一樣時合成一整手，下一輪不同再從同一張牌分開。牌的節點換輪時沿用，才滑得過去。
 */
import { calm, count, drop, swap, EASE, DUR } from "./replay-motion.js";

const SPAN = 100; // 送出的歷史批數，也是「避開重複」往回看的長度
const SLOTS = 12; // 相同張數那張圖至少畫幾格
const GOALS = [12, 30];
const LIST_MAX = 40;
// 停掉之後伺服器那邊可能還在算上一手（一次只算一手），先等它，不當成錯誤。
const BUSY_WAIT = 1500;
const BUSY_TRIES = 40;
const SIDES = ["v72", "v73"]; // 關、開

const TEXT = {
  zh: {
    title: "連抽對照",
    side: { v72: "關（V7.2）", v73: "開（V7.3）" },
    lead: "同樣的起手牌，「避開重複」關著、開著各抽一手。連抽幾輪，看開著時怎麼避開前面出過的整手牌。",
    how: "怎麼比的",
    howList: [
      ["條件一樣", "兩邊用同一組起手牌；每一輪用同一顆種子，下一輪加 1。"],
      ["歷史分開", "每一邊只看自己抽過的牌，所以越抽越可能走向不同的路。"],
      ["只差一個開關", "兩邊都會避開最近 30 輪的同類畫面。開著時還會拿整手牌跟最近 100 輪一手一手比，太像就扣分，也更看重整手牌搭不搭。"],
      ["怎麼選", "想要每一手都不一樣就開著；想緊貼原本的題材、不在意重複，就關掉。"],
    ],
    toScores: "評分",
    toLike: "像哪一輪",
    draw: (n) => `抽第 ${n} 輪`,
    goal: (n) => `連抽到 ${n} 輪`,
    resume: (n) => `繼續抽到 ${n} 輪`,
    stop: "停止",
    clear: "清空",
    retry: "再試一次",
    working: (n, goal) => `第 ${n} 輪推演中…${goal ? `（目標 ${goal} 輪）` : ""}`,
    waiting: "上一手還在收尾，等它結束就接著抽…",
    pausing: "這一輪抽完就停。",
    done: (n) => (n ? `已抽 ${n} 輪。` : "還沒有抽牌。"),
    rail: "每一輪的結果",
    railKey: "點一輪可以回看。柱高是重複牌的比例：同一張牌在這次連抽的任何一輪出過就算。下面的扣分看的是跟「同一手」有幾張相同，算法不同。",
    railItem: (n, a, b) => `第 ${n} 輪：關著重複 ${a} 張，開著重複 ${b} 張`,
    prev: "上一輪",
    next: "下一輪",
    emptyTitle: "從第一輪開始",
    emptyText: "第一輪是兩邊共同的起點。",
    past: (n) => `接著你在墨池最近抽的 ${n} 手往下抽。`,
    which: (n) => (n > 0 ? `第 ${n} 輪那一手` : `你在墨池倒數第 ${1 - n} 手`),
    firstTitle: "第一輪前面沒有牌可以比",
    firstText: "前面還沒有任何一手可以比。兩邊本來就會避開最近三手的牌，通常第 4、5 輪起才看得出開關的差別，可以直接連抽到 12 輪。",
    sameTitle: "指定場景，開關結果一樣",
    round: (n) => `第 ${n} 輪`,
    seed: (n) => `種子 ${n}`,
    // [side, 字] 那幾段用該手的邊色畫底線，窄螢幕藏起圖例時也看得出彩色邊是「獨有」。
    same: (n, a, b) => (a || b ? [`${n} 張兩手都有；`, ["v72", `關著獨有 ${a} 張`], "，", ["v73", `開著獨有 ${b} 張`], "。"] : [`兩手的 ${n} 張牌完全一樣。`]),
    key: "有彩色邊的牌只出現在那一手。",
    repeat: (n) => `重複 ${n} 張`,
    distinct: (n) => `累計 ${n} 種牌`,
    only: (v) => `只有 ${v} 有`,
    ago: (n) => `${n} 輪前出過`,
    scores: "分數怎麼變",
    scoresLead: "開著時，手上的牌跟之前哪一手太像，那一手的其他牌就會扣分。這裡只列扣得明顯的候選；點一張看是像哪一輪。",
    capped: (n, all) => `共 ${all} 筆，列出扣最多的 ${n} 筆。`,
    step: (n) => `第 ${n} 步`,
    before: "扣分前",
    penalty: "跟舊的一手太像",
    after: "扣分後",
    scale: "這是模型排序用的分數，可以是負的；越高越容易被選。開和關都有的扣分已經算在「扣分前」裡。長條只看相對高低。",
    why: (tag, n, same, size, list) => `抽到這裡時，手上 ${size} 張牌裡有 ${same} 張跟${TEXT.zh.which(n)}相同（${list}）。「${tag}」也在那一手裡，再放就更像了，所以扣分。`,
    need: "這個題材幾乎少不了它，所以只扣一部分。",
    kept: "扣分後它還是選進了這一手。扣分只降低機會，不會禁用一張牌。",
    dropped: "開著的這一手沒有選它。",
    droppedOff: "開著的這一手沒有選它；關著的用同一顆種子選了它。",
    noneProtected: "這組牌指定了場景，優先保持切題，不套用「避開重複」，開和關用同一套規則。",
    none: "這一輪手上的牌跟前面每一手都不夠像，沒有明顯的扣分；通常第 4、5 輪起才會出現。兩手如果不同，是因為兩邊的歷史不一樣，或開著時更看重整手牌搭不搭。",
    like: "最像前面哪一輪",
    likeLead: (n, p) => `長條是這一手跟前面每一輪有幾張牌相同，你自己的牌和人數不算。開著時，相同的超過 ${p}%（整手約 ${n} 張，圖上的線）就開始扣分，越像扣越多。`,
    likeBrief: (a, b) => `最多相同：關 ${a} 張，開 ${b} 張`,
    link: (tag, n) => `「${tag}」的扣分來自${TEXT.zh.which(n)}。`,
    slider: "看幾輪前",
    near: "1 輪前",
    far: (n) => `${n} 輪前`,
    now: (n, d) => (n > 0 ? `第 ${n} 輪（${d} 輪前）` : TEXT.zh.which(n)),
    shared: (n) => (n ? `${n} 張相同：` : "沒有相同的牌"),
    noBatch: "還沒有抽到那麼多輪。",
    errNet: "連不到墨池的伺服器。請確認它開著，再試一次。",
    errInput: "模型無法用這組牌開始，請回去再選一張它認得的牌，例如雨或夜晚。",
    errBusy: "另一手牌還在錄製，請稍後再試。",
    errRun: "這一輪沒有抽成功。請再試一次；還是不行就重開墨池伺服器。",
  },
  en: {
    title: "Draw series",
    side: { v72: "Off (V7.2)", v73: "On (V7.3)" },
    lead: "Same starting cards, one hand with Avoid repeats off and one with it on. Draw several rounds to see how it steers away from hands you have already had.",
    how: "How the comparison works",
    howList: [
      ["Same conditions", "Both sides start from the same cards. Each round uses one seed for both, then adds 1."],
      ["Separate histories", "Each side sees only the cards it drew itself, so their paths can drift apart."],
      ["One switch apart", "Both sides avoid similar scenes from the last 30 rounds. With the switch on, the whole hand is also compared with each of the last 100 rounds: too close and the score drops. It also weighs how well the hand fits together more."],
      ["Which to use", "Keep it on for a different hand every time. Turn it off to stay close to your subject when repeats don’t matter."],
    ],
    toScores: "Scores",
    toLike: "Closest round",
    draw: (n) => `Draw round ${n}`,
    goal: (n) => `Draw to round ${n}`,
    resume: (n) => `Continue to round ${n}`,
    stop: "Stop",
    clear: "Clear",
    retry: "Try again",
    working: (n, goal) => `Working on round ${n}…${goal ? ` (target: ${goal})` : ""}`,
    waiting: "The previous hand is still finishing. Drawing continues right after…",
    pausing: "Stopping after this round.",
    done: (n) => (n ? `${n} ${n === 1 ? "round" : "rounds"} drawn.` : "Nothing drawn yet."),
    rail: "Results by round",
    railKey: "Pick a round to review it. Bar height is the share of repeated cards: the same card seen in any earlier round of this series. The penalties below count cards shared with one single hand, so the two are counted differently.",
    railItem: (n, a, b) => `Round ${n}: off repeats ${a}, on repeats ${b}`,
    prev: "Previous round",
    next: "Next round",
    emptyTitle: "Start with round 1",
    emptyText: "Both sides start round 1 from the same place.",
    past: (n) => `Continuing from your last ${n} ${n === 1 ? "hand" : "hands"} in Mochi.`,
    which: (n) => (n > 0 ? `round ${n}` : 1 - n === 1 ? "your latest hand in Mochi" : `your hand ${1 - n} back in Mochi`),
    firstTitle: "Nothing earlier to compare with yet",
    firstText: "There is no earlier hand to compare with. Both sides already avoid cards from the last three hands, so the switch usually starts to matter around round 4 or 5. Try drawing to round 12.",
    sameTitle: "Pinned scene · same either way",
    round: (n) => `Round ${n}`,
    seed: (n) => `Seed ${n}`,
    same: (n, a, b) => (a || b ? [`${n} shared; `, ["v72", `${a} only with it off`], ", ", ["v73", `${b} only with it on`], "."] : [`All ${n} cards are the same in both hands.`]),
    key: "A colored edge marks a card found only in that hand.",
    repeat: (n) => `${n} repeated`,
    distinct: (n) => `${n} different cards so far`,
    only: (v) => `only in ${v}`,
    ago: (n) => `${n} ${n === 1 ? "round" : "rounds"} ago`,
    scores: "How scores change",
    scoresLead: "With the switch on, when your hand gets too close to an earlier one, the rest of that hand loses points. Only candidates with a clear penalty are listed. Pick one to see which round it came from.",
    capped: (n, all) => `${all} changes in total; showing the ${n} largest.`,
    step: (n) => `Step ${n}`,
    before: "Before",
    penalty: "Too close to an old hand",
    after: "After",
    scale: "This is the model’s ranking score and can be negative. Higher means more likely to be picked. Penalties that apply either way are already in “Before”. Bars show relative height only.",
    why: (tag, n, same, size, list) => `At this point ${same} of the ${size} cards in hand matched ${TEXT.en.which(n)} (${list}). “${tag}” was in that hand too and would bring them closer, so the score drops.`,
    need: "This subject almost always needs it, so it takes only part of the penalty.",
    kept: "It still made this hand. A penalty lowers the odds; it never bans a card.",
    dropped: "It was not picked with the switch on.",
    droppedOff: "It was not picked with the switch on; with it off, the same seed did pick it.",
    noneProtected: "Your cards name a specific scene, so staying on topic comes first. Avoid repeats is not applied, and both sides follow the same rules.",
    none: "This hand never got close enough to an earlier one for a clear penalty; that usually starts around round 4 or 5. If the hands differ, the two histories differ, or the “on” side weighed how well the hand fits together more.",
    like: "Closest earlier round",
    likeLead: (n, p) => `Bars show how many cards this hand shares with each earlier round. Your own cards and headcounts don’t count. With the switch on, sharing more than ${p}% (about ${n} cards for a full hand, the line on the chart) starts the penalty; the closer, the bigger.`,
    likeBrief: (a, b) => `Most shared: off ${a}, on ${b}`,
    link: (tag, n) => `The penalty on “${tag}” comes from ${TEXT.en.which(n)}.`,
    slider: "Rounds ago",
    near: "1 round ago",
    far: (n) => `${n} rounds ago`,
    now: (n, d) => (n > 0 ? `Round ${n} (${d} ${d === 1 ? "round" : "rounds"} ago)` : TEXT.en.which(n)),
    shared: (n) => (n ? `${n} shared: ` : "nothing shared"),
    noBatch: "The series does not go back that far yet.",
    errNet: "Can’t reach the Mochi server. Make sure it is running, then try again.",
    errInput: "The model can’t start from these cards. Go back and add one it recognizes, such as rain or night.",
    errBusy: "Another hand is still recording. Try again shortly.",
    errRun: "This round failed. Try again, or restart the Mochi server if it keeps failing.",
  },
};

let mounted = 0;

function fill(node, attrs, kids) {
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...kids.filter((x) => x != null));
  return node;
}
const h = (tag, attrs, ...kids) => fill(document.createElement(tag), attrs, kids);
const svg = (tag, attrs, ...kids) => fill(document.createElementNS("http://www.w3.org/2000/svg", tag), attrs, kids);

const num = (v) => (Number.isFinite(v) ? v : 0);
const show = (v, digits = 2) => {
  const text = Math.abs(num(v)).toFixed(digits);
  return (num(v) < 0 && Number(text) ? "−" : "") + text;
};

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });
}

export function mountSeries(root, request, { en = false, image = null, nameOf: seedName = null, past = null } = {}) {
  const T = en ? TEXT.en : TEXT.zh;
  const before = request.memory?.hands.length || 0; // 第一輪之前就有的：從墨池帶來的整手牌
  const uid = `rs${++mounted}`;
  const names = new Map(); // 英文 tag → 畫面上的名字
  const rounds = [];
  let at = -1; // 正在看第幾輪（從 0 起）
  let picked = 0; // 分數清單選到第幾筆
  let ago = 1; // 相同張數那張圖上看幾輪前
  let ctl = null; // 抽牌中才有
  let goal = 0; // 連抽的目標；停下或出錯後留著，可以接著抽
  let pausing = false;
  let waiting = false;
  let error = "";
  let plotted = null; // 「最像哪一輪」那張圖畫的是哪一輪

  const nameOf = (tag) => names.get(tag) || tag;

  /* ---------- 骨架 ---------- */

  const button = (cls, text, onclick) => h("button", { class: `rs-btn ${cls}`, type: "button", onclick }, text);
  const drawBtn = button("rs-main", "", () => draw());
  const goalBtns = GOALS.map((n) => [n, button("", "", () => rounds.length < n && draw(n))]);
  const stopBtn = button("rs-stop", T.stop, () => {
    if (!ctl || !goal) return;
    pausing = true;
    paintBar();
  });
  const clearBtn = button("", T.clear, clear);
  const status = h("p", { class: "rs-status", role: "status" });
  const errText = h("span", {});
  const errBox = h("div", { class: "rs-error", role: "alert", hidden: true }, errText, button("", T.retry, () => (drawBtn.focus(), draw(goal))));

  const prevBtn = button("rs-step", "‹", () => go(at - 1));
  const nextBtn = button("rs-step", "›", () => go(at + 1));
  for (const [node, text] of [[prevBtn, T.prev], [nextBtn, T.next]]) fill(node, { "aria-label": text, title: text }, []);
  // 目前輪次的亮底、等下一輪的空格都墊在軌上，不算一輪。
  const cursor = h("i", { class: "rs-cursor", "aria-hidden": "true", hidden: true });
  const pend = h("i", { class: "rs-pend", "aria-hidden": "true" }, h("i", {}), h("i", {}));
  const rail = h("div", { class: "rs-rail", role: "group", "aria-label": T.rail }, cursor, pend);
  const ticks = [];
  const railBox = h("div", { class: "rs-railbox" }, h("div", { class: "rs-railrow" }, prevBtn, rail, nextBtn));

  const guideTitle = h("h3", {});
  const guideText = h("p", {});
  const guide = h("div", { class: "rs-guide" }, h("div", { class: "rs-pond", "aria-hidden": "true" }, h("i", {}), h("i", {}), h("b", { "data-side": "v72" }), h("b", { "data-side": "v73" })), h("div", {}, guideTitle, guideText));

  const roundName = h("h3", { tabindex: "-1" });
  const seedText = h("span", { class: "rs-seed" });
  const sameText = h("p", { class: "rs-same" });
  const hands = Object.fromEntries(
    SIDES.map((side) => {
      const repeat = h("span", { class: "rs-rep" });
      const distinct = h("span", { class: "rs-kinds" });
      const list = h("ul", { class: "rs-cards" });
      const box = h("section", { class: "rs-hand", "data-side": side, "aria-labelledby": `${uid}-${side}` }, h("header", {}, h("h4", { id: `${uid}-${side}` }, T.side[side]), repeat, distinct), list);
      return [side, { box, repeat, distinct, list, cards: new Map() }];
    })
  );
  // 換輪時離開的牌先搬到這裡沉下去，不佔牌格。
  const gone = Object.fromEntries(SIDES.map((side) => [side, h("ul", { class: "rs-gone", "data-side": side, "aria-hidden": "true" })]));
  const handsBox = h("div", { class: "rs-hands" }, hands.v72.box, hands.v73.box, gone.v72, gone.v73);
  const scoresName = h("h3", { id: `${uid}-scores`, tabindex: "-1" }, T.scores);
  const likeName = h("h3", { id: `${uid}-like`, tabindex: "-1" }, T.like);

  const scoreNone = h("p", { class: "rs-none" });
  const scoreList = h("div", { class: "rs-list", role: "group", "aria-label": T.scores });
  const scoreCap = h("p", { class: "rs-small" });
  const slip = h("div", { class: "rs-slip" });
  const scoreBody = h("div", { class: "rs-scorebody" }, h("div", {}, scoreList, scoreCap), slip);

  const likeLead = h("p", {});
  const likeLink = h("p", { class: "rs-link" });
  const plot = svg("svg", { class: "rs-plot", preserveAspectRatio: "none", "aria-hidden": "true", onclick: (e) => {
    const box = plot.getBoundingClientRect();
    setAgo(Math.min(slots(), Math.max(1, Math.ceil(((e.clientX - box.left) / box.width) * slots()))));
  } });
  const slider = h("input", { class: "rs-slider", type: "range", min: "1", step: "1", "aria-label": T.slider, oninput: () => setAgo(Number(slider.value)) });
  const farText = h("span", {});
  const likeNow = h("p", { class: "rs-now" });
  const shared = h("div", { class: "rs-batch" });
  const likeBody = h("div", { class: "rs-like" }, h("div", {}, plot, slider, h("div", { class: "rs-axis", "aria-hidden": "true" }, h("span", {}, T.near), farText)), h("div", {}, likeNow, shared));

  // 總覽保留整手與本輪摘要，明細只在需要時開啟，不改變頁面的高度和回看位置。
  const closeLabel = en ? "Close" : "關閉";
  function sheet(title, ...content) {
    const dialog = h("dialog", { class: "rs-sheet", "aria-label": title },
      h("div", { class: "rs-sheetbar" }, h("strong", {}, title), button("", closeLabel, () => dialog.close())),
      ...content);
    dialog.addEventListener("click", (e) => {
      // 只認點在視窗外面（背景）：鍵盤按裡面的鈕，座標是 0,0，以前也被當成點在外面。
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
    });
    return dialog;
  }
  const help = sheet(T.how, h("p", {}, T.lead), past?.on ? h("p", {}, T.past(past.size)) : null,
    ...T.howList.map(([name, text]) => h("p", {}, h("b", {}, name), " · ", text)),
    h("p", {}, T.railKey), h("p", {}, T.key, en ? " Hover over or focus a shared card to find it in both hands. Use ← and → to step through rounds." : "移到共有牌上，兩邊的同一張牌會一起亮起。按 ← → 鍵可以切換輪次。"));
  const preview = h("div", { class: "rs-preview" });
  const cardSheet = sheet(en ? "Card details" : "牌面詳情", preview);
  const scoreSheet = sheet(T.toScores, scoresName, h("p", {}, T.scoresLead), scoreNone, scoreBody);
  const likeSheet = sheet(T.toLike, likeName, likeLead, likeLink, likeBody);
  const scoreBrief = h("span", { class: "rs-brief" });
  const likeBrief = h("span", { class: "rs-brief" });
  const mini = svg("svg", { class: "rs-mini", preserveAspectRatio: "none", "aria-hidden": "true" });
  const drops = svg("svg", { class: "rs-mini rs-drops", preserveAspectRatio: "none", viewBox: "0 0 120 100", "aria-hidden": "true" });
  function summary(title, brief, dialog, extra = null) {
    return h("button", { class: "rs-summary", type: "button", "aria-haspopup": "dialog", onclick: () => dialog.showModal() },
      h("span", { class: "rs-summarytext" }, h("strong", {}, title), brief), extra, h("span", { class: "rs-arrow", "aria-hidden": "true" }, "›"));
  }
  const view = h("div", { class: "rs-view" },
    h("div", { class: "rs-roundhead" }, roundName, seedText, sameText, h("p", { class: "rs-small" }, en ? "Color = unique to this hand" : "彩色邊代表這手獨有")),
    handsBox,
    h("div", { class: "rs-insights" },
      summary(en ? "On · Penalties" : "開 · 扣分", scoreBrief, scoreSheet, drops),
      summary(T.like, likeBrief, likeSheet, mini)),
    scoreSheet, likeSheet, cardSheet);
  const seedPics = request.tags.map((tag) => {
    const name = seedName?.(tag) || tag;
    return h("li", { class: "rs-seedcard", "data-seed": tag, title: name }, h("span", { "aria-hidden": "true" }, [...name][0]), image?.(tag), h("span", { class: "rs-sr" }, name));
  });
  const seeds = h("ul", { class: "rs-seeds", "aria-label": en ? "Starting cards" : "起手牌", style: `--n:${request.tags.length}` }, ...seedPics);
  const bar = h("div", { class: "rs-bar" }, drawBtn, ...goalBtns.map(([, node]) => node), stopBtn, clearBtn, status, past?.on ? h("p", { class: "rs-past" }, T.past(past.size)) : null);
  const panel = h(
    "section",
    { class: "rs", lang: en ? "en" : "zh-Hant", "aria-labelledby": `${uid}-title` },
    h("header", { class: "rs-head" }, h("h2", { id: `${uid}-title` }, T.title), seeds, bar, button("rs-help", T.how, () => help.showModal())),
    errBox, railBox, guide, view, help
  );
  root.replaceChildren(panel);
  // 重新選牌、切換裝置寬度再回來時，目前這一輪仍要在可見範圍內。
  const resize = new ResizeObserver(centerRound);
  resize.observe(rail);
  // 寬度變了，每排放幾張也會變。
  const refit = new ResizeObserver(() => at >= 0 && fitHands());
  refit.observe(handsBox);
  // ← → 翻輪次，不必瞄準小小的 ‹ ›；明細視窗、滑桿裡的方向鍵照原本的用途。
  const onKey = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest?.("dialog, input, textarea, select")) return;
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1 }[e.key];
    if (to == null || to < 0 || to >= rounds.length) return;
    e.preventDefault();
    const moveFocus = rail.contains(document.activeElement) || handsBox.contains(document.activeElement);
    go(to);
    if (moveFocus) ticks[at].focus({ preventScroll: true });
  };
  root.addEventListener("keydown", onKey);

  /* ---------- 抽牌 ---------- */

  const historyOf = (side) => rounds.slice(-SPAN).reverse().map((r) => r[side].cards.map((c) => c.tag));

  async function fetchRound(signal) {
    const seed = (request.seed + rounds.length) >>> 0;
    const body = JSON.stringify({ ...request, seed, series: true, history72: historyOf("v72"), history73: historyOf("v73") });
    for (let i = 0; ; i++) {
      let response;
      try {
        response = await fetch("/api/complete/replay", { method: "POST", headers: { "Content-Type": "application/json" }, body, signal });
      } catch (err) {
        if (signal.aborted) throw err;
        throw Error(T.errNet);
      }
      if (response.status === 429) {
        if (i >= BUSY_TRIES) throw Error(T.errBusy);
        waiting = true;
        paintBar();
        await sleep(BUSY_WAIT, signal);
        continue;
      }
      const data = await response.json().catch(() => ({}));
      if (data.error === "no_model_input") throw Error(T.errInput);
      const got = data.replay;
      if (!response.ok || !SIDES.every((side) => Array.isArray(got?.[side]?.cards) && Array.isArray(got[side].like))) throw Error(T.errRun);
      return { seed, ...got };
    }
  }

  /** 沒給目標就抽一輪；給了就一直抽到那一輪。 */
  async function draw(target = 0) {
    if (ctl) return;
    const mine = (ctl = new AbortController());
    const end = target > rounds.length ? target : rounds.length + 1;
    goal = target > rounds.length ? target : 0;
    pausing = waiting = false;
    error = "";
    paintBar();
    try {
      while (rounds.length < end && !pausing) {
        const got = await fetchRound(mine.signal);
        if (ctl !== mine) return;
        waiting = false;
        add(got);
        paintBar();
      }
    } catch (err) {
      if (ctl !== mine) return;
      error = err?.message || T.errRun;
    }
    if (rounds.length >= goal) goal = 0;
    idle();
  }

  function idle() {
    ctl = null;
    pausing = waiting = false;
    paintBar();
  }

  function stop() {
    if (!ctl) return;
    const old = ctl;
    ctl = null;
    old.abort();
    idle();
  }

  function clear() {
    stop();
    rounds.length = 0;
    at = -1;
    goal = 0;
    error = "";
    for (const node of ticks.splice(0)) drop(node);
    for (const side of SIDES) {
      hands[side].cards.clear();
      hands[side].list.replaceChildren();
    }
    paintBar();
    paintView();
  }

  function add(r) {
    const learn = (c) => c?.tag && !names.has(c.tag) && names.set(c.tag, en ? c.tag : c.zh || c.tag);
    r.age = {};
    r.distinct = {};
    for (const side of SIDES) {
      r[side].cards.forEach(learn);
      r.age[side] = new Map();
      const seen = new Set(r[side].cards.map((c) => c.tag));
      for (let i = rounds.length - 1; i >= 0; i--) {
        for (const { tag } of rounds[i][side].cards) {
          if (seen.has(tag) && !r.age[side].has(tag) && r[side].cards.some((c) => c.tag === tag)) r.age[side].set(tag, rounds.length - i);
          seen.add(tag);
        }
      }
      r.distinct[side] = seen.size;
    }
    const changes = Array.isArray(r.v73.changes) ? r.v73.changes : [];
    for (const c of changes) [c, ...(c.with || [])].forEach(learn);
    r.changes = [...changes].sort((a, b) => num(b.before) - num(b.after) - (num(a.before) - num(a.after)));
    r.profile = r.profile || {};

    // 回看、鍵盤檢查牌面或正在閱讀明細時，不搶走當前輪次。
    const follow = at < 0 || (at === rounds.length - 1 && !view.querySelector("dialog[open]") && !handsBox.contains(document.activeElement));
    rounds.push(r);
    addRail(r, rounds.length);
    if (follow) go(rounds.length - 1);
    else paintRail();
  }

  /* ---------- 控制列、每一輪 ---------- */

  function paintBar() {
    const n = rounds.length;
    const busy = !!ctl;
    // 用 aria-disabled：真的 disabled 會把鍵盤焦點弄丟；重複按在 draw() 裡擋。
    const off = (node, on) => node.setAttribute("aria-disabled", String(on));
    if (drawBtn.textContent !== T.draw(n + 1)) drawBtn.textContent = T.draw(n + 1);
    off(drawBtn, busy);
    for (const [target, node] of goalBtns) {
      node.textContent = !busy && goal === target ? T.resume(target) : T.goal(target);
      off(node, busy || n >= target);
    }
    off(stopBtn, !busy || !goal || pausing);
    off(clearBtn, !busy && !n);
    panel.setAttribute("aria-busy", String(busy));
    panel.toggleAttribute("data-busy", busy);
    const text = !busy ? T.done(n) : pausing ? T.pausing : waiting ? T.waiting : T.working(n + 1, goal);
    if (status.textContent !== text) status.textContent = text;
    errBox.hidden = !error;
    if (errText.textContent !== error) errText.textContent = error;
  }

  function addRail(r, n) {
    const bars = SIDES.map((side) => h("i", { "data-side": side, style: `--v:${r.age[side].size / Math.max(1, r[side].cards.length)}` }));
    const label = T.railItem(n, r.age.v72.size, r.age.v73.size);
    const node = h("button", { class: "rs-tick", type: "button", title: label, "aria-label": label, onclick: () => go(n - 1) }, h("span", { class: "rs-bars" }, ...bars), h("span", {}, String(n)));
    ticks.push(node);
    pend.before(node);
  }

  function paintRail() {
    railBox.hidden = !rounds.length;
    ticks.forEach((node, i) => (i === at ? node.setAttribute("aria-current", "true") : node.removeAttribute("aria-current")));
    const node = ticks[at];
    if (node) {
      // 第一次出現直接到位，之後才用滑的。
      if (cursor.hidden) cursor.style.transition = "none";
      cursor.hidden = false;
      cursor.style.width = `${node.offsetWidth}px`;
      cursor.style.transform = `translateX(${node.offsetLeft}px)`;
      if (cursor.style.transition) cursor.offsetWidth, (cursor.style.transition = "");
    } else cursor.hidden = true;
    prevBtn.setAttribute("aria-disabled", String(at <= 0));
    nextBtn.setAttribute("aria-disabled", String(at >= rounds.length - 1));
  }

  function go(i) {
    if (i < 0 || i >= rounds.length || i === at) return;
    const dir = i < at ? -1 : 1;
    at = i;
    paintView(dir);
    centerRound(true);
  }

  function centerRound(smooth) {
    if (at < 0) return;
    // 只捲這一條，不用 scrollIntoView：它會連整頁一起捲。
    const node = ticks[at];
    if (smooth !== true) paintRail(); // 寬度變了，亮底也要跟上
    rail.scrollTo({ left: node.offsetLeft - (rail.clientWidth - node.offsetWidth) / 2, behavior: smooth === true && !calm() ? "smooth" : "instant" });
  }

  /* ---------- 兩手牌 ---------- */

  /** 一張牌的節點。換輪沿用同一個，只改「只有這手有」和「幾輪前出過」。 */
  function cardOf(card, side) {
    const name = nameOf(card.tag);
    const pic = h("span", { class: "rs-pic", "aria-hidden": "true" }, h("span", {}, en ? name.slice(0, 2).toUpperCase() : [...name][0]), image?.(card.tag));
    const title = en ? name : `${name}（${card.tag}）`;
    let only = false;
    let age = 0;
    const onlyText = h("span", { class: "rs-sr" }, T.only(T.side[side]));
    const agoText = h("span", { class: "rs-ago" });
    const text = h("span", { class: "rs-text" }, h("span", { class: "rs-name" }, name));
    const mark = (on) => {
      for (const el of handsBox.querySelectorAll(".rs-cards .rs-face")) {
        if (el.dataset.tag === card.tag) el.classList.toggle("rs-match", on && !only);
      }
    };
    const open = () => {
      preview.replaceChildren(image?.(card.tag) || "", h("h3", {}, title),
        h("p", {}, T.side[side], " · ", T.round(at + 1), " · ", only ? T.only(T.side[side]) : (en ? "Both hands" : "兩手共有")),
        h("p", {}, age ? T.ago(age) : (en ? "First appearance in this series" : "這一邊在本次連抽首次抽到")));
      cardSheet.dataset.side = only ? side : "";
      const from = pic.offsetWidth ? pic.getBoundingClientRect() : node.getBoundingClientRect();
      cardSheet.showModal();
      if (calm()) return;
      // 從點的那張牌長出來。
      const to = cardSheet.getBoundingClientRect();
      cardSheet.animate([{ translate: `${from.left + from.width / 2 - to.left - to.width / 2}px ${from.top + from.height / 2 - to.top - to.height / 2}px`, scale: String(Math.max(0.15, from.height / to.height)) }, { translate: "0 0", scale: "1" }], { duration: DUR.long, easing: EASE.out });
    };
    const node = h("li", { class: "rs-card" },
      h("button", { class: "rs-face", type: "button", title, "data-tag": card.tag, "aria-haspopup": "dialog", onclick: open,
        onpointerenter: () => mark(true), onpointerleave: () => mark(false), onfocus: () => mark(true), onblur: () => mark(false) },
        pic, text));
    return {
      node,
      set(isOnly, howOld) {
        only = isOnly;
        age = howOld || 0;
        node.toggleAttribute("data-only", only);
        if (only) text.children[0].after(onlyText);
        else onlyText.remove();
        if (age) {
          agoText.textContent = T.ago(age);
          text.append(agoText);
        } else agoText.remove();
      },
    };
  }

  /** 排位置：獨有的在前、大張；共有的在後、小張。兩手一樣就合成一整手。每排幾張寫在 CSS（--uc、--cc、--sc）。 */
  function fitHands() {
    const css = getComputedStyle(handsBox);
    const read = (name) => Number(css.getPropertyValue(name)) || 1;
    const place = (node, i, per, span, down) => {
      const area = `${down + Math.floor(i / per) + 1} / ${(i % per) * span + 1} / auto / span ${span}`;
      if (node.style.gridArea !== area) node.style.gridArea = area;
    };
    if (handsBox.hasAttribute("data-same")) {
      const per = read("--sc");
      const { list } = hands.v72;
      list.style.gridTemplate = `repeat(${Math.ceil(list.children.length / per)}, minmax(0, 1fr)) / repeat(${per}, minmax(0, 1fr))`;
      [...list.children].forEach((node, i) => place(node, i, per, 1, 0));
      return;
    }
    const parts = SIDES.map((side) => {
      const all = [...hands[side].list.children];
      return [all.filter((n) => n.hasAttribute("data-only")), all.filter((n) => !n.hasAttribute("data-only"))];
    });
    // 共有的兩邊排同一個順序，左右對得起來。
    const order = new Map(parts[0][1].map((n, i) => [n.firstChild.dataset.tag, i]));
    parts[1][1].sort((a, b) => order.get(a.firstChild.dataset.tag) - order.get(b.firstChild.dataset.tag));
    // 多放一張能讓最後一排少留白，就多放一張。
    const per = (k, base) => {
      const most = Math.max(...parts.map((p) => p[k].length));
      const blank = (n) => (n - (most % n)) % n;
      return css.getPropertyValue("--more").trim() === "1" && blank(base + 1) < blank(base) ? base + 1 : base;
    };
    const [uc, cc] = [per(0, read("--uc")), per(1, read("--cc"))];
    const [big, small] = [0, 1].map((k) => Math.max(...parts.map((p) => Math.ceil(p[k].length / (k ? cc : uc)))));
    SIDES.forEach((side, k) => {
      const rows = [big && `repeat(${big}, minmax(0, ${read("--grow")}fr))`, small && `repeat(${small}, minmax(0, 1fr))`].filter(Boolean).join(" ");
      hands[side].list.style.gridTemplate = `${rows || "none"} / repeat(${uc * cc}, minmax(0, 1fr))`;
      parts[k][0].forEach((node, i) => place(node, i, uc, cc, 0));
      parts[k][1].forEach((node, i) => place(node, i, cc, uc, big));
    });
  }

  /** 換一輪：還在的牌滑到新位置，新的翻進來，不見的沉下去。上一輪還沒演完就從牌現在的樣子接著走。 */
  function deal(r, tags, dir) {
    const still = calm() || !handsBox.offsetWidth;
    const was = { v72: new Map(), v73: new Map() };
    if (!still) {
      for (const side of SIDES) {
        for (const [tag, { node }] of hands[side].cards) {
          const box = node.getBoundingClientRect();
          if (!box.height) continue;
          was[side].set(tag, { x: box.left + box.width / 2, y: box.top + box.height / 2, w: node.offsetWidth, h: box.height, o: Number(getComputedStyle(node).opacity) });
        }
        for (const { node } of hands[side].cards.values()) for (const a of node.getAnimations()) a.cancel();
      }
    }
    const base = still ? null : handsBox.getBoundingClientRect();
    const own = (side, tag) => !tags[side === "v72" ? "v73" : "v72"].has(tag);
    // 沉下去的那幾張照上一輪的樣子沉，不要先變色。
    for (const side of SIDES) gone[side].toggleAttribute("data-same", handsBox.hasAttribute("data-same"));
    handsBox.toggleAttribute("data-same", !r[SIDES[0]].cards.some((c) => own("v72", c.tag)) && !r.v73.cards.some((c) => own("v73", c.tag)));
    for (const side of SIDES) {
      const { cards, list } = hands[side];
      for (const [tag, { node }] of cards) {
        if (tags[side].has(tag)) continue;
        cards.delete(tag);
        const from = was[side].get(tag);
        node.remove();
        if (!from) continue;
        node.inert = true;
        node.style.cssText = `left:${from.x - base.left - from.w / 2}px;top:${from.y - base.top - from.h / 2}px;width:${from.w}px;height:${from.h}px`;
        gone[side].append(node);
        const end = () => drop(node);
        node.animate([{ opacity: from.o, translate: "0 0", scale: "1" }, { opacity: 0, translate: `${-dir * 14}px 22px`, scale: "0.94" }], { duration: 240, easing: EASE.exit, fill: "forwards" }).finished.then(end, end);
      }
      const nodes = r[side].cards.map((c) => {
        let card = cards.get(c.tag);
        if (!card) cards.set(c.tag, (card = cardOf(c, side)));
        card.set(own(side, c.tag), r.age[side].get(c.tag));
        return card.node;
      });
      if (nodes.length !== list.children.length || nodes.some((n, i) => n !== list.children[i])) list.replaceChildren(...nodes);
    }
    fitHands();
    if (still) return;
    for (const side of SIDES) {
      const fresh = [];
      for (const [tag, { node }] of hands[side].cards) {
        const box = node.getBoundingClientRect();
        if (!box.height) continue;
        // 上一輪合成一手：開著那手從同一張牌分出來。
        const from = was[side].get(tag) || (was[side].size ? null : was[side === "v72" ? "v73" : "v72"].get(tag));
        if (!from) {
          fresh.push([node, box]);
          continue;
        }
        const [dx, dy, s] = [from.x - box.left - box.width / 2, from.y - box.top - box.height / 2, from.h / box.height];
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(s - 1) < 0.01 && from.o > 0.99) continue;
        node.animate([{ translate: `${dx}px ${dy}px`, scale: String(s), opacity: from.o }, { translate: "0 0", scale: "1", opacity: 1 }], { duration: 520, easing: EASE.travel });
      }
      // 照畫面上的位置一張接一張翻進來，不照抽到的順序。
      fresh.sort(([, a], [, b]) => (Math.abs(a.top - b.top) > 4 ? a.top - b.top : (a.left - b.left) * dir));
      fresh.forEach(([node], i) =>
        node.animate([{ opacity: 0, transform: `perspective(720px) translate(${dir * 30}px, 12px) rotateY(${dir * -62}deg)` }, { opacity: 1, offset: 0.45 }, { opacity: 1, transform: "perspective(720px) translate(0, 0) rotateY(0deg)" }], { duration: DUR.xl, delay: 90 + Math.min(i * 26, 300), easing: EASE.out, fill: "backwards" })
      );
    }
  }

  function paintView(dir = 1) {
    paintRail();
    const r = rounds[at];
    view.hidden = !r;
    guide.hidden = !!r;
    guideTitle.textContent = T.emptyTitle;
    guideText.textContent = T.emptyText;
    if (!r) return;

    const tags = Object.fromEntries(SIDES.map((side) => [side, new Set(r[side].cards.map((c) => c.tag))]));
    const own = { v72: [...tags.v72].filter((t) => !tags.v73.has(t)).length, v73: [...tags.v73].filter((t) => !tags.v72.has(t)).length };
    swap(roundName, T.round(at + 1), { dir });
    swap(seedText, T.seed(r.seed), { dir });
    sameText.replaceChildren(...T.same(tags.v72.size - own.v72, own.v72, own.v73).map((part) =>
      Array.isArray(part) ? h("span", { class: "rs-own", "data-side": part[0] }, part[1]) : part));
    for (const side of SIDES) {
      count(hands[side].repeat, r.age[side].size, (v) => T.repeat(Math.round(v)));
      count(hands[side].distinct, r.distinct[side], (v) => T.distinct(Math.round(v)));
    }
    deal(r, tags, dir);

    const all = r.changes.length;
    const top = r.changes[0];
    swap(scoreBrief, top
      ? `${en ? "Largest drop · " : "扣分最多 · "}${nameOf(top.tag)}  ${show(top.before)} → ${show(top.after)}`
      : r.profile.protected ? T.sameTitle : !pastHands() ? T.firstTitle : (en ? "No significant penalty" : "本輪沒有明顯扣分"), { dir });
    const most = (side) => Math.max(0, ...r[side].like.map((x) => x.length));
    mini.toggleAttribute("hidden", !pastHands());
    swap(likeBrief, pastHands() ? T.likeBrief(most("v72"), most("v73")) : T.firstTitle, { dir });
    // 扣分的候選照扣多少排，像從水面垂下來的長條。
    const cuts = r.changes.slice(0, 12).map((c) => num(c.before) - num(c.after));
    drops.toggleAttribute("hidden", !all);
    drops.replaceChildren(...cuts.map((v, i) => svg("rect", { x: i * 10 + 1.5, y: 0, width: 7, height: Math.max(6, (v / cuts[0]) * 96), style: `--i:${i}` })));
    const shown = r.changes.slice(0, LIST_MAX);
    scoreBody.hidden = !all;
    scoreNone.hidden = !!all;
    scoreNone.textContent = r.profile.protected ? T.noneProtected : !pastHands() ? T.firstText : T.none;
    scoreCap.textContent = all > LIST_MAX ? T.capped(LIST_MAX, all) : "";
    scoreList.replaceChildren(
      ...shown.map((c, i) =>
        h("button", { class: "rs-row", type: "button", onclick: () => pick(i) }, h("span", { class: "rs-rowname" }, nameOf(c.tag)), h("small", {}, T.step(c.step)), h("span", { class: "rs-move" }, show(c.before), " → ", h("b", {}, show(c.after))))
      )
    );
    scoreList.scrollTop = 0;

    const { share } = r.profile;
    likeLead.textContent = r.profile.protected ? T.noneProtected : pastHands() ? T.likeLead(Math.floor(num(share) * num(r.v73.size)), Math.round(num(share) * 100)) : T.firstText;
    likeBody.hidden = !pastHands();
    if (all) pick(0);
    // 先停在開著那一手最像的那一輪；點了某張扣分的牌才跳到它那一輪。
    likeLink.textContent = "";
    ago = 1 + r.v73.like.reduce((best, x, i, like) => (x.length > like[best].length ? i : best), 0);
    paintLike();
  }

  /* ---------- 分數 ---------- */

  function pick(i) {
    picked = i;
    [...scoreList.children].forEach((node, k) => node.setAttribute("aria-pressed", String(k === picked)));
    const r = rounds[at];
    const c = r.changes[picked];
    const name = nameOf(c.tag);
    const before = num(c.before);
    const after = num(c.after);
    const top = Math.max(before, after);
    const low = Math.min(before, after);
    // 分數沒有真正的零點：底部多留四分之一，最低的那條才看得到。
    const base = low - Math.max(0.1, (top - low) * 0.25);
    const pct = (v) => ((v - base) / (top - base)) * 100;
    const line = (kind, label, value, from, to) =>
      h("div", { class: "rs-line", "data-kind": kind }, h("dt", {}, label), h("dd", {}, h("span", { class: "rs-track", "aria-hidden": "true" }, h("i", { style: `left:${pct(Math.min(from, to))}%;width:${Math.abs(pct(to) - pct(from))}%` })), h("b", {}, value)));

    const from = at - num(c.ago) + 1; // 像的是第幾輪
    const same = c.with || [];
    likeLink.textContent = T.link(name, from);
    const has = (side) => r[side].cards.some((x) => x.tag === c.tag);
    slip.replaceChildren(
      h("h4", {}, name, h("small", {}, T.step(c.step))),
      h("dl", {}, line("before", T.before, show(before), base, before), line("cut", T.penalty, show(-num(c.penalty)), before, after), line("after", T.after, show(after), base, after)),
      h("p", {}, T.why(name, from, same.length, num(c.size), same.map((x) => nameOf(x.tag)).join(en ? ", " : "、")), c.need ? ` ${T.need}` : null),
      h("p", {}, has("v73") ? T.kept : has("v72") ? T.droppedOff : T.dropped),
      h("p", { class: "rs-small" }, T.scale)
    );
    setAgo(num(c.ago));
  }

  /* ---------- 跟前面每一輪有幾張相同 ---------- */

  function slots() {
    return Math.max(SLOTS, pastHands());
  }
  /** 這一輪前面有幾手可以比（含從墨池帶來的）。 */
  function pastHands() {
    return Math.min(at + before, SPAN);
  }

  function setAgo(d) {
    ago = d;
    paintLike();
  }

  const here = svg("rect", { class: "rs-at", x: 0, y: 0, width: 10, height: 100 });

  function paintLike() {
    const r = rounds[at];
    if (!r) return;
    const n = slots();
    // 長條只在換輪時重畫；拉滑桿只移動標記，不然每動一格整張圖又長一次。
    if (plotted !== r || plot.dataset.n !== String(n)) {
      plotted = r;
      plot.dataset.n = n;
      const line = num(r.profile.share) * num(r.v73.size);
      const top = Math.max(6, line * 1.4, ...SIDES.flatMap((side) => r[side].like.map((x) => x.length)));
      const y = (v) => 98 - (v / top) * 92;
      const bars = () => [
        ...SIDES.flatMap((side, k) => r[side].like.slice(0, n).map((x, i) => svg("rect", { "data-side": side, x: i * 10 + 1 + k * 4, y: y(x.length), width: 4, height: 100 - y(x.length), style: `--i:${Math.min(i, 24)}` }))),
        ...(r.profile.protected ? [] : [svg("line", { x1: 0, x2: n * 10, y1: y(line), y2: y(line), "vector-effect": "non-scaling-stroke" })]),
      ];
      for (const node of [plot, mini]) node.setAttribute("viewBox", `0 0 ${n * 10} 100`);
      plot.replaceChildren(here, ...bars());
      mini.replaceChildren(...bars());
    }
    here.style.transform = `translateX(${(ago - 1) * 10}px)`;
    likeBody.style.setProperty("--n", n);
    slider.max = String(n);
    slider.value = String(ago);
    farText.textContent = T.far(n);
    const old = ago <= pastHands();
    likeNow.textContent = old ? T.now(at - ago + 1, ago) : T.noBatch;
    const rows = old ? SIDES.map((side) => [side, r[side].like[ago - 1] || []]) : [];
    slider.setAttribute("aria-valuetext", [likeNow.textContent, ...rows.map(([side, x]) => `${T.side[side]} ${x.length}`)].join(en ? ", " : "，"));
    shared.replaceChildren(...rows.map(([side, x]) => h("p", {}, h("b", { class: "rs-own", "data-side": side }, T.side[side]), " ", T.shared(x.length), x.map(nameOf).join(en ? ", " : "、"))));
  }

  paintView();
  draw();
  return { stop, dispose() { stop(); resize.disconnect(); refit.disconnect(); root.removeEventListener("keydown", onKey); } };
}
