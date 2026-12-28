/* 補牌解析：同一手牌的四個看法。這一支管手牌、字盒、合成池、規則、網址；四個看法各一支。
   頂欄、字盒、合成池、抽牌列、手機抽屜都是墨池主頁的結構和樣式。這裡放牌不會動到墨池的合成池。
     replay-real.js    圖裡多常見（POST /api/complete/ratios，資料下載在 replay-data.js）
     replay-ai.js      AI 多常補（POST /api/complete/odds）
     replay-one.js     看它補一次（POST /api/complete/replay；細節在 replay-frames.js）
     replay-series.js  避開重複（同一支，series: true）
   網址：?view=real|ai|hand|series　?hand=牌,牌（- 是空的）　?from=pool（從墨池抽牌列過來）　#c3 第 3 張　#c3-draw 細節的那一格。 */
import "./tag-renames.js";
import { ratingBlocked, RATING_LABEL } from "./rules/rating.js";
import { HARD_BANNED } from "./card-art.js";
import { buildLibrary, createAssets, cardNode, eagerArt, setCardFlag, CARD_SUIT_INFO } from "./cards.js";
import { attachPeek, hidePeek } from "./card-peek.js";
import { mountRatingFree } from "./rating-free.js";
import { openSheet, toast, syncChoices, bootFailed, anyOverlay } from "./ui.js";
import { initMotion, settleMotion, seat } from "./motion.js";
import { openDecks } from "./decks.js";
import { openPaste } from "./paste-prompt.js";
import { avoidRepeats, onAvoidChange } from "./hand-memory.js";
import * as S from "./store.js";
import { english } from "./i18n.js";
import { $, h, act, say, seg, inHundred } from "./replay-kit.js";
import { mountLibrary, pickerMQ } from "./replay-library.js";
import { mountReal } from "./replay-real.js";
import { mountAi } from "./replay-ai.js";
import { mountOne } from "./replay-one.js";
import { mountSeries } from "./replay-series.js";

const VIEWS = [
  ["real", "圖裡多常見", "圖裡", "大家畫這種圖時，還會畫什麼"],
  ["ai", "AI 多常補", "AI", "按 AI補牌，最常補到誰"],
  ["hand", "看它補一次", "看一次", "一張一張看它怎麼選"],
  ["series", "避開重複", english ? "Repeats" : "避開重複", "開和關差在哪"],
];
const RATINGS = ["general", "sensitive", "questionable", "explicit"];
const HEATS_OF = { general: ["tease"], sensitive: ["tease", "flash", "mixed"], questionable: ["tease", "flash", "mixed"], explicit: ["tease", "flash", "sex", "mixed"], free: ["tease", "flash", "sex", "mixed"] };
const HEAT = { tease: "誘惑", flash: "走光", sex: "性愛", mixed: "混合" };
const MODE = { safe: "穩健", balanced: "平衡", context: "語境" };
const ERA = { modern: "現代", ancient_china: "古中國", ancient_greece: "古希臘", medieval: "中世紀", edo: "江戶", victorian: "維多利亞" };
const ONLY = { env: "只補場景", clothing: "只補服裝", pose: "只補姿勢", feature: "只補長相" };
const SAMPLE = ["1girl", "school uniform"];
const STARTERS = [["放學路上", ["1girl", "school uniform", "outdoors"]], ["上課中", ["1girl", "school uniform", "classroom"]], ["制服基本款", SAMPLE]];
const COUNT = 19; // 直接打開時一次補幾張（scripts/fill_replay.py 的 ARGS）
const COUNTS = [5, 8, 12, 15, 19, 30];
const SEED_MAX = 2147483647;
const HAND_MAX = 40; // /api/complete/ratios 一次最多收幾張

const newSeed = () => 1 + Math.floor(Math.random() * SEED_MAX);
const norm = (tag) => String(tag).toLowerCase().replace(/_/g, " ");

/** 從墨池的抽牌列過來（app.js 的 replayHandoff）。少了東西就當沒有。 */
function readHandoff() {
  if (new URLSearchParams(location.search).get("from") !== "pool") return null;
  try {
    const from = JSON.parse(localStorage.getItem("mochi.replay.from.v1"));
    const { avoid = [], scenes = [], hands = [] } = from.memory || {};
    from.memory = { avoid, scenes, hands };
    const ok = [from.tags, from.words, from.skip, from.heatSkip, avoid, scenes, hands].every(Array.isArray) && from.fill && from.rating in HEATS_OF;
    return ok ? from : "bad";
  } catch {
    return "bad";
  }
}

async function boot() {
  let data, manifest, noPack = false;
  // 從墨池過來、這台又沒有圖庫資料：先開「AI 多常補」，不要第一眼就是「要下載 280 MB」。
  const asked = new URLSearchParams(location.search);
  const pack = asked.get("from") === "pool" && !asked.has("view") && location.hash.length < 2
    ? Promise.race([fetch("/api/setup?id=ratios", { cache: "no-store" }).then((r) => r.json()).then((j) => !!j.download && !["installed", "own"].includes(j.download.state)), new Promise((ok) => setTimeout(ok, 1500, false))]).catch(() => false)
    : false;
  try {
    const link = (name) => document.querySelector(`link[rel="preload"][href^="${name}"]`)?.href || name;
    [data, manifest] = await Promise.all(["lexicon.json", "cards/manifest.json"].map((name) => fetch(link(name)).then((r) => r.json())));
    noPack = await pack;
  } catch (err) {
    return bootFailed(err);
  }

  /* ---------- 牌 ---------- */
  // 禁用名單跟墨池主頁同一份：hardban ＋ 詞庫的 characterBan。資料裡可以有，畫面上一張都不出現。
  const bans = new Set([...HARD_BANNED, ...(data.characterBan || [])].map(norm));
  const banned = (tag) => bans.has(norm(tag));
  const lib = buildLibrary(data, { ratingBlocked });
  for (const c of lib.cards) if (banned(c.tag)) lib.byTag.delete(c.tag);
  const cards = lib.cards.filter((c) => lib.byTag.has(c.tag));
  const assets = createAssets(manifest);
  const zh = (tag) => lib.byTag.get(tag)?.zh || (banned(tag) ? "不列名稱" : tag);

  /* ---------- 狀態 ---------- */
  const handed = readHandoff();
  const from = handed === "bad" ? null : handed;
  const app = S.loadSettings() || {};
  let aiFillPref = {};
  try { aiFillPref = JSON.parse(localStorage.getItem("mochi.aiFill.v1") || "{}"); } catch {}
  const s = {
    view: "real", hand: [], own: false, seed: newSeed(), mode: "balanced", heat: "tease", count: 0, // count 0＝照墨池帶來的，或 19
    rating: app.ratingFree ? "free" : RATINGS.includes(app.rating) ? app.rating : "general",
    picked: RATINGS.includes(app.rating) ? app.rating : "general",
    pickedFull: aiFillPref?.freeRatingFull === true,
    past: true, // 照最近抽的 N 手
    mochi: !!from, // 照墨池現在的設定
    heatSkip: true, // 墨池「這個尺度不抽」的那幾張；這裡換了分級或尺度就不算數
  };
  if (from) Object.assign(s, { rating: from.rating, picked: RATINGS.includes(from.picked) ? from.picked : "general", pickedFull: !!from.pickedFull, heat: from.heat, mode: from.mode in MODE ? from.mode : "balanced", seed: from.seed || s.seed });
  // 禁用的牌不進池子。拿掉幾張要說，但不寫是誰；手牌再改就不提了。
  let refused = { n: 0, hand: "" };
  const usable = (list, words = []) => {
    const hand = [...new Set(list)].filter((x) => lib.byTag.has(x)).slice(0, 256);
    refused = { n: new Set([...list, ...words].filter(banned).map(norm)).size, hand: hand.join() };
    return hand;
  };
  const opened = from ? usable(from.tags, from.words) : usable(SAMPLE);
  if (from) from.words = from.words.filter((x) => !banned(x));
  const opening = () => [...opened];
  const KEEP = ["own", "seed", "mode", "heat", "count", "rating", "picked", "pickedFull", "past", "mochi", "heatSkip"];
  const wall = () => (s.rating === "free" ? "explicit" : s.rating);
  const allowed = (tag) => lib.byTag.has(tag) && !ratingBlocked(lib.byTag.get(tag).item, wall());
  const engineFirst = () => s.mochi && from?.order === "engine";
  const avoiding = () => avoidRepeats();
  const pastSize = () => (s.mochi ? Math.max(avoidRepeats() ? from.memory.hands.length : 0, from.memory.scenes.length) : 0);
  const count = () => s.count || (s.mochi ? from.count : COUNT);

  const walls = new Map(); // 分級 → 擋掉的牌（一萬多張，每次重濾很慢）
  const blockedTags = () => walls.get(wall()) || walls.set(wall(), data.tags.filter((x) => ratingBlocked(x, wall())).map((x) => x.tag)).get(wall());
  /** 送給伺服器的那一份。hand：單手，只會拆「全部花色」的補法。 */
  function request(hand = false) {
    const tags = s.hand.filter(allowed);
    const exclude = [...blockedTags()];
    if (s.mochi) {
      const known = new Set([...exclude, ...tags]);
      for (const x of [...from.skip, ...(s.heatSkip ? from.heatSkip : [])]) if (!known.has(x)) known.add(x), exclude.push(x);
      tags.push(...from.words.filter((w) => !tags.includes(w)));
    }
    const out = { tags, seed: s.seed, rating: s.rating, heat: s.heat, mode: s.mode, exclude };
    if (s.rating === "free") {
      out.pickedRating = s.picked;
      if (s.pickedFull) out.pickedFull = true;
    }
    if (s.mochi) {
      out.fill = { ...from.fill, ...(hand ? { section: "all" } : {}) };
      if (s.count) out.fill.limit = Math.min(50, Math.max(s.count + 4, 12));
      out.count = Math.min(count(), out.fill.limit);
    } else if (s.count) {
      out.count = s.count;
      if (s.count > COUNT) out.fill = { limit: s.count };
    }
    // 墨池只選一種尺度時會先保證一張；這裡換了分級或尺度就不算數。V8 正交尺度條件（heatFlags／heatCap）一併帶過去。
    if (s.mochi && s.heatSkip) {
      if (from.need?.length) out.need = from.need;
      if (Array.isArray(from.heatFlags) && from.heatFlags.length) out.heatFlags = from.heatFlags;
      if (from.heatCap) out.heatCap = from.heatCap;
    }
    if (pastSize() && s.past) out.memory = hand && !avoidRepeats() ? { ...from.memory, hands: [] } : from.memory;
    return out;
  }
  /** 這兩次問的是不是同一件事。種子是自動換的就不算：同一手牌換看法、重補一次，別的看法不用跟著重算。 */
  const key = (more = "") => JSON.stringify([s.hand.filter(allowed), s.rating, s.rating === "free" ? s.picked : "", s.rating === "free" ? !!s.pickedFull : false, s.heat, s.mode, count(), s.mochi, s.mochi && s.heatSkip, pastSize() ? s.past : "", s.own ? s.seed : "", more]);
  const handText = (tags) => tags.map((x) => `「${zh(x)}」`).join("");

  /* ---------- 牌面 ---------- */
  // 還沒載到圖的牌會一直掃光。畫面外的牌（圖是捲到才載）先不掃，捲到附近才開始。
  const near = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) e.target.dataset.near = "", near.unobserve(e.target); }, { rootMargin: "60px" });
  const water = (p) => h("i", { class: "water", "aria-hidden": "true", style: `--p:${p}` });
  /** 墨池的牌。p 有給就加一層水。 */
  function card(tag, { p, as = "button", title, flag } = {}) {
    const n = cardNode(lib.byTag.get(tag), assets, { tagName: as, flag });
    if (p != null) n.append(water(p));
    near.observe(n);
    if (title) n.title = title;
    return n;
  }
  function thumb(tag) {
    const src = assets.sources(tag) || (assets.art(tag) && { src: assets.art(tag) }), c = lib.byTag.get(tag);
    const img = src && h("img", { class: "thumb", alt: "", loading: "lazy", decoding: "async", src: src.src, srcset: src.srcset, sizes: src.srcset ? "34px" : null });
    const glyph = () => h("span", { class: "thumb thumb-glyph", "aria-hidden": "true" }, english ? c.tag[0].toUpperCase() : [...c.zh][0]);
    img?.addEventListener("error", () => img.replaceWith(glyph()));
    return img || glyph();
  }

  /* ---------- 合成池 ---------- */
  const slots = new Map();
  const well = $("pool-well");
  function slot(tag) {
    let n = slots.get(tag);
    if (!n) {
      const c = eagerArt(card(tag, { title: "點開看詳情" }));
      c.addEventListener("click", () => openDetail(tag));
      n = h("div", { class: "pool-slot", "data-mo": `slot-${tag}` }, c, h("button", { class: "pool-x pressable", type: "button", "aria-label": `把「${zh(tag)}」拿出合成池`, onclick: () => toggle(tag) }, "×"));
      slots.set(tag, n);
    }
    setCardFlag(n.firstChild, allowed(tag) ? null : { kind: "ban", text: "分級擋掉" });
    return n;
  }
  function drawPool() {
    if (s.hand.length) well.replaceChildren(...s.hand.map(slot));
    else
      well.replaceChildren(h("div", { class: "pool-empty" },
        h("div", { class: "pool-intro" }, h("strong", {}, "選牌，看看會配上什麼"), h("button", { type: "button", class: "pool-browse btn btn-small", onclick: () => library.search() }, "搜尋字盒")),
        h("div", { class: "quick-starters" }, h("span", {}, "起手組"),
          STARTERS.map(([name, tags]) => h("button", { class: "starter-choice pressable", type: "button", onclick: () => setHand(usable(tags)) },
            h("span", { class: "starter-art", "aria-hidden": "true" }, tags.filter((x) => assets.art(x)).map((x) => h("img", { src: assets.art(x), alt: "" }))),
            h("span", { class: "starter-copy" }, h("strong", {}, name), h("small", {}, tags.map(zh).join("、"))))))));
    const out = s.hand.filter((x) => !allowed(x)).length;
    say($("pool-count"), s.hand.length ? `${s.hand.length} 張` : "");
    $("pool-over").hidden = !out;
    say($("pool-over"), `${out} 張超過這個分級，這次不算進去`);
    const cut = refused.hand === s.hand.join() ? refused.n : 0;
    $("pool-cut").hidden = !cut;
    say($("pool-cut"), cut ? `有 ${cut} 張不能用，已拿掉` : "");
    $("pool-clear").hidden = !s.hand.length;
    $("pool-back").hidden = !s.hand.length;
  }
  $("pool-title").after(h("span", { class: "pool-over", id: "pool-over", hidden: true }));
  $("pool-title").after(h("span", { class: "pool-over", id: "pool-cut", role: "status", hidden: true }));
  const inHand = (tag) => s.hand.includes(tag);
  /** 點牌：不在池子就放進去，在池子就拿出來（跟墨池一樣）。 */
  function toggle(tag, node) {
    if (inHand(tag)) {
      act("removeCard", slots.get(tag)?.querySelector(".card"), library.nodeOf(tag));
      setHand(s.hand.filter((x) => x !== tag));
    } else if (s.hand.length >= HAND_MAX) toast(`一次最多看 ${HAND_MAX} 張牌。`);
    else setHand([...s.hand, tag], node);
  }
  function setHand(next, node, push = true) {
    const add = next.filter((x) => !inHand(x));
    hidePeek();
    s.hand = next;
    if (push && !s.own) s.seed = newSeed();
    act("reorder", [well], () => (drawPool(), library.sync()));
    if (node && add.length === 1) act("addCard", node, slots.get(add[0])?.querySelector(".card"));
    if (push) sync(true);
    changed();
  }
  $("pool-clear").addEventListener("click", () => {
    const old = s.hand;
    setHand([]);
    toast("合成池清空了。", { action: { label: "復原", run: () => setHand(old) } });
  });
  $("pool-paste").addEventListener("click", () => openPaste({ where: "合成池", lexTags: data.tags.map((x) => x.tag), isCard: (x) => lib.byTag.has(x), zh, banned: [...bans], apply: (tags, { replace }) => setHand(usable(replace ? tags : [...s.hand, ...tags]).slice(0, HAND_MAX)), off: (x) => (allowed(x) ? null : `${RATING_LABEL[wall()]}用不了`) }));
  $("pool-decks").addEventListener("click", () => openDecks({ where: "合成池", current: () => [...s.hand], weightsNow: () => ({}), has: (x) => lib.byTag.has(x), zh, apply: (d) => setHand(usable(d.tags).slice(0, HAND_MAX)), paste: () => $("pool-paste").click() }));
  $("pool-back").addEventListener("click", () => {
    if (S.handOffPool(s.hand, "replay")) location.href = "./";
    else toast("牌沒帶過去：瀏覽器存不了資料。");
  });

  /* ---------- 放大卡、詳情 ---------- */
  const facts = (tag) => {
    const c = lib.byTag.get(tag), p = views?.real.ratio(tag), ai = views?.ai.rate(tag);
    return [
      inHand(tag) ? ["狀態", "在合成池裡"] : null,
      p ? ["圖裡", inHundred(p.p)] : null,
      p && !inHand(tag) ? ["比平常", p.versus] : null,
      ai && !inHand(tag) ? ["AI補牌", ai] : null,
      ["花色", `${CARD_SUIT_INFO[c.suit].zh}・${String(c.groupZh || "").replace(/^.+?・/, "")}`],
    ].filter(Boolean);
  };
  const peek = (node) => {
    const c = lib.byTag.get(node.dataset.tag);
    return c && { zh: c.zh, tag: c.tag, glyph: CARD_SUIT_INFO[c.suit].glyph, suitColor: `var(--suit-${c.suit})`, art: assets.art(c.tag), seal: c.seal, sealTitle: c.groupZh, rating: c.rating, facts: facts(c.tag) };
  };
  for (const id of ["lib-grid", "stage", "pool-well"]) attachPeek($(id), ".card[data-tag]", peek);
  const poolBtn = (tag, close) => h("button", { class: "btn btn-pool pressable", type: "button", onclick: () => (close(), toggle(tag)) }, inHand(tag) ? "拿出合成池" : "放進合成池");
  function openDetail(tag) {
    hidePeek();
    const art = assets.art(tag);
    let sheet;
    const body = h("div", { class: "pa-detail" }, art ? h("img", { src: art, alt: "" }) : card(tag, { as: "div" }), h("dl", {}, h("dt", {}, "英文"), h("dd", { class: "mono", "data-no-i18n": "" }, tag), facts(tag).map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])));
    sheet = openSheet(zh(tag), body, { foot: [poolBtn(tag, () => sheet.close())] });
  }

  /* ---------- 分級 ---------- */
  function setRating(r) {
    if (r !== "free") s.picked = r;
    s.rating = r;
    s.heatSkip = false;
    if (!HEATS_OF[r].includes(s.heat)) s.heat = "tease";
    drawRating();
    drawRules();
    drawPool();
    library.render();
    library.sync();
    sync(false);
    changed();
  }
  const paintFree = mountRatingFree({ get: () => s.rating === "free", set: (on) => setRating(on ? "free" : s.picked) });
  function drawRating() {
    const box = $("rating");
    syncChoices(box, "aria-checked", ...RATINGS.map((r) => h("button", { type: "button", role: "radio", "aria-checked": String(s.picked === r), "data-v": r, onclick: () => {
      if (s.picked === r) return;
      s.picked = r;
      setRating(s.rating === "free" ? "free" : r);
      seat(box.querySelector('[aria-checked="true"]'));
    } }, RATING_LABEL[r])));
    paintFree();
  }

  /* ---------- 更多規則 ---------- */
  const more = $("more-in"), moreBtn = $("more-btn");
  const moreOpen = () => $("more-rules").dataset.open === "true";
  function openMore(open) {
    $("more-rules").dataset.open = String(open);
    more.inert = !open;
    moreBtn.setAttribute("aria-expanded", String(open));
  }
  moreBtn.addEventListener("click", () => openMore(!moreOpen()));
  // 手機上這一塊浮在結果上面：點旁邊就收起來。
  addEventListener("pointerdown", (e) => pickerMQ.matches && moreOpen() && !anyOverlay() && !e.target.closest?.("#more-rules, #more-btn") && openMore(false), true);
  more.inert = true;
  const pair = (label, ...x) => h("span", { class: "rule-pair" }, h("span", { class: "rule-label" }, label), ...x);
  const seedIn = h("input", { type: "text", inputmode: "numeric", class: "seed-in", "aria-label": "種子", autocomplete: "off" });
  const seedSay = h("span", { class: "quiet" });
  const seedAuto = h("button", { class: "link-btn", type: "button", onclick: () => reseed() }, "改回每次換新");
  const drawSeed = () => {
    if (document.activeElement !== seedIn || !s.own) seedIn.value = s.seed;
    say(seedSay, s.own ? "照你填的，換牌也不變；同一手牌會補出一樣的結果。" : "換牌時會自動換新的。想重看同一次，就把號碼填回來。");
    seedAuto.hidden = !s.own;
  };
  /** 換一個種子（把手填的放掉）。 */
  function reseed() {
    s.own = false;
    s.seed = newSeed();
    drawSeed();
    sync(false);
    changed();
  }
  seedIn.addEventListener("input", () => (seedIn.value = seedIn.value.replace(/\D/g, "").slice(0, 10)));
  seedIn.addEventListener("change", () => {
    if (seedIn.value === "") return reseed();
    s.seed = Math.min(SEED_MAX, +seedIn.value);
    s.own = true;
    drawSeed();
    sync(false);
    changed();
  });
  seedIn.addEventListener("keydown", (e) => e.key === "Enter" && seedIn.blur());
  function drawRules() {
    const set = (k) => (v) => {
      s[k] = v;
      if (k === "heat") s.heatSkip = false;
      sync(false);
      if (k === "heat") drawRules();
      changed();
    };
    const heats = HEATS_OF[s.rating], n = pastSize();
    const setts = from && s.mochi && [
      from.order === "engine" ? "引擎先抽" : "AI先抽", `補 ${count()} 張`, ONLY[from.fill.section], from.fill.eraMix ? "時代混合" : ERA[from.fill.era], from.fill.style === "darkroom" && "暗房風格", from.fill.quality === "top" && "最高品質", from.fill.companions === false && "不補附帶的牌", from.left > 0 && `廢字簍和跳過清單的 ${from.left} 張不抽`,
    ].filter(Boolean).join("・");
    const picks = [...new Set([...COUNTS, count()])].sort((a, b) => a - b);
    more.replaceChildren(
      h("div", { class: "rule-row" },
        pair("避開重複從哪裡算起", n ? seg("避開重複從哪裡算起", [["true", `照我最近抽的 ${n} 手`, "跟在墨池按下去的下一次一樣，會避開你最近抽過的牌。"], ["false", "從頭開始", "當作什麼都還沒抽過。"]], String(s.past), (v) => set("past")(v === "true")) : h("span", { class: "quiet" }, "沒有最近抽過的紀錄，從頭開始。"), engineFirst() && h("span", { class: "quiet" }, "你在墨池選引擎先抽：底牌每次重抽。這裡用池中的牌起手，當參考。")),
        pair("每次補", h("select", { class: "select", id: "rule-count", "aria-label": "每次補幾張", onchange: (e) => (set("count")(+e.target.value), drawRules()) }, picks.map((x) => h("option", { value: x, selected: x === count() }, `補 ${x} 張`)))),
        pair("模式", seg("模式", Object.entries(MODE), s.mode, set("mode"))),
        pair("尺度", heats.length > 1 ? seg("尺度", heats.map((x) => [x, HEAT[x]]), s.heat, set("heat")) : h("span", { class: "quiet" }, "全年齡只有一種")),
        s.rating === "free" && pair("不限分級", seg("不限分級", [
          ["false", "一半", "預設：一半頂欄分級＋一半自由，跨級釘牌更順"],
          ["true", "完整", "100% 照 Danbooru 該分級分布，不擋牌"],
        ], String(!!s.pickedFull), (v) => {
          s.pickedFull = v === "true";
          try {
            const pref = JSON.parse(localStorage.getItem("mochi.aiFill.v1") || "{}");
            localStorage.setItem("mochi.aiFill.v1", JSON.stringify({ ...pref, freeRatingFull: s.pickedFull }));
          } catch {}
          sync(false);
          drawRules();
          changed();
        })),
        pair("種子", seedIn, h("button", { class: "btn btn-small btn-ghost pressable", type: "button", onclick: reseed }, "換一個"), seedAuto), seedSay),
      from ? h("div", { class: "rule-row brought" }, h("span", { class: "rule-label" }, "照墨池現在的設定"), setts ? h("span", { id: "brought-say" }, setts) : h("span", { class: "quiet", id: "brought-say" }, "沒有照。全部花色、不限時代、廢字簍的牌也會抽。"),
        h("button", { class: "link-btn", type: "button", id: "brought-btn", onclick: () => {
          s.mochi = !s.mochi;
          s.count = 0;
          sync(false);
          drawRules();
          changed();
          $("brought-btn").focus();
        } }, s.mochi ? "不照這些" : "照回來")) : "",
      h("div", { class: "rule-row phone-only", id: "more-view" }));
    drawSeed();
    $("more-view").hidden = !views?.[s.view].rules;
    views?.[s.view].rules?.($("more-view"));
  }

  /* ---------- 看法、網址 ---------- */
  function drawViews() {
    $("views").replaceChildren(...VIEWS.map(([k, name, short, tip], n) => {
      const on = s.view === k;
      return h("button", { type: "button", role: "tab", id: `tab-${k}`, "aria-selected": String(on), "aria-checked": String(on), "aria-controls": `v-${k}`, tabindex: on ? 0 : -1, title: tip, "aria-label": name, onclick: (e) => (go(k), e.detail && e.currentTarget.blur()), onkeydown: (e) => {
        const to = { ArrowRight: n + 1, ArrowLeft: n - 1, Home: 0, End: 3 }[e.key];
        if (to != null) e.preventDefault(), go(VIEWS[(to + 4) % 4][0], { focus: true });
      } }, h("span", { class: "full" }, name), h("span", { class: "short", "aria-hidden": "true" }, short));
    }));
  }
  function url() {
    const u = new URL(location.href), same = s.hand.join() === opening().join();
    u.searchParams.set("view", s.view);
    if (same) u.searchParams.delete("hand");
    else u.searchParams.set("hand", s.hand.join(",") || "-");
    u.hash = views?.[s.view].hash?.() || "";
    return u;
  }
  /** 網址跟著看法、手牌、第幾格走。換看法和換牌各留一筆，按上一頁就回去；換設定、換格不留。 */
  function sync(push) {
    const state = Object.fromEntries(KEEP.map((k) => [k, s[k]])), u = url();
    if (library.isOpen()) state.picker = true; // 抽屜開著：這一筆是它的，收起來時再決定去留
    try {
      history[push && !library.isOpen() && u.href !== location.href ? "pushState" : "replaceState"](state, "", u);
    } catch {
      /* 改太快被瀏覽器擋下：這一筆不記 */
    }
  }
  function readUrl() {
    const q = new URLSearchParams(location.search), list = q.get("hand");
    Object.assign(s, Object.fromEntries(Object.entries(history.state || {}).filter(([k]) => KEEP.includes(k))));
    if (!(s.rating in HEATS_OF)) s.rating = "general";
    if (!HEATS_OF[s.rating].includes(s.heat)) s.heat = "tease";
    s.mochi &&= !!from;
    const view = VIEWS.some((v) => v[0] === q.get("view")) ? q.get("view") : /^#./.test(location.hash) ? "hand" : noPack ? "ai" : "real";
    return { hand: list == null ? opening() : list === "-" ? [] : usable(list.split(",").map((x) => x.trim())), view };
  }
  let pickerHand = "";
  function onPicker(open, fromBack) {
    if (open) {
      pickerHand = s.hand.join();
      return history.pushState({ ...history.state, picker: true }, "");
    }
    const moved = s.hand.join() !== pickerHand;
    if (fromBack) return moved && sync(true); // 退回來的是挑牌之前那一筆：挑好的補記一筆
    if (moved) sync(false); // 抽屜那一筆就當作「換過牌」的那一筆
    else if (history.state?.picker) history.back();
  }
  addEventListener("popstate", () => {
    if (library.isOpen()) return library.closePicker(true);
    const old = key(), next = readUrl();
    if (next.hand.join() !== s.hand.join()) setHand(next.hand, null, false);
    else if (old !== key()) drawPool(), changed();
    drawRating();
    drawRules();
    library.render();
    views.hand.readHash(location.hash.slice(1));
    go(next.view, { push: false });
  });
  function go(k, { focus = false, push = true } = {}) {
    if (k === s.view) return;
    hidePeek();
    const at = (x) => VIEWS.findIndex((v) => v[0] === x), old = $(`v-${s.view}`), next = $(`v-${k}`), dir = at(k) > at(s.view) ? 1 : -1;
    views[s.view].hide();
    s.view = k;
    sync(push); // 要在 show() 之前：它會照第幾格改網址，先改了這裡就不會多記一筆
    for (const x of $("views").children) {
      const on = x.id === `tab-${k}`;
      x.setAttribute("aria-selected", String(on));
      x.setAttribute("aria-checked", String(on));
      x.tabIndex = on ? 0 : -1;
      if (on && focus) x.focus();
    }
    views[k].show();
    act("switchView", old, next, dir);
    if (next.hidden) (old.hidden = true), (next.hidden = false);
    drawGo();
  }
  function drawGo() {
    const box = $("go-actions"), had = box.contains(document.activeElement);
    more.dataset.view = s.view;
    moreBtn.hidden = s.view === "real";
    if (s.view === "real" && moreOpen()) openMore(false);
    box.replaceChildren(...views[s.view].actions().filter(Boolean));
    $("more-view").hidden = !views[s.view].rules;
    views[s.view].rules?.($("more-view"));
    if (had && !box.contains(document.activeElement)) box.querySelector(".stop-btn, .btn-primary")?.focus({ preventScroll: true });
  }
  /** 手牌、分級或規則變了：看得到的那個看法馬上重算，別的等切過去再算。 */
  function changed() {
    drawSeed();
    views[s.view].show(true);
    drawGo();
  }

  /* ---------- 說明的那一行 ---------- */
  const FAIL = {
    net: ["連不到墨池的伺服器。", "確認它開著，再試一次。"],
    busy: ["另一手牌還在算。", "等它好了再試一次。"],
    cut: ["算到一半斷了。", "已算好的都留著，再試會接著算。"],
    run: ["這次沒算出來。", "再試一次；還是不行就重開墨池伺服器。"],
    input: ["補牌模型沒辦法從這手牌開始。", "再放一張它認得的牌，例如雨或夜晚。"],
  };
  const failNote = (kind, retry) => h("p", { class: "note", role: "alert" }, h("b", {}, FAIL[kind]?.[0] || FAIL.run[0]), (FAIL[kind] || FAIL.run)[1], h("button", { class: "btn btn-small pressable", type: "button", onclick: retry }, "再試一次"));
  const emptyLine = (text) => h("p", { class: "wall-empty-line" }, text);

  /* ---------- 組起來 ---------- */
  const mast = document.querySelector(".mast");
  /** 頂欄現在蓋住畫面上緣多少（手機往下捲會收起來）。 */
  const mastBottom = () => (getComputedStyle(mast).position === "sticky" ? Math.max(0, mast.getBoundingClientRect().bottom) : 0);
  new ResizeObserver(() => document.documentElement.style.setProperty("--mast-b", `${mast.offsetHeight}px`)).observe(mast);

  let views = null;
  const library = mountLibrary({ cards, assets, has: inHand, toggle, wall, size: () => s.hand.length, onPicker, setRating: (r) => ((s.picked = r), setRating(s.rating === "free" ? "free" : r)) });
  const ctx = {
    s, data, lib, assets, from, banned, zh, card, thumb, water, allowed, inHand, toggle, setHand, openDetail, poolBtn, request, key, handText, avoiding, engineFirst, pastSize, count, reseed, drawSeed, drawGo, go, sync, failNote, emptyLine, mastBottom, pickerMQ,
    hand: () => s.hand.filter(allowed),
    visible: (k) => s.view === k,
    tab: (k) => $(`tab-${k}`),
    peekable: (tag) => lib.byTag.has(tag),
  };
  views = { real: mountReal(ctx, $("v-real")), ai: mountAi(ctx, $("v-ai")), hand: mountOne(ctx, $("v-hand")), series: mountSeries(ctx, $("v-series")) };
  ctx.views = views;

  const first = readUrl();
  s.hand = first.hand;
  s.view = first.view;
  views.hand.readHash(location.hash.slice(1));
  const purpose = document.querySelector("#work .workspace-purpose > span");
  if (handed === "bad") purpose.replaceChildren(h("b", {}, "墨池帶來的牌讀不到，"), "先用這兩張。");
  else if (from) purpose.textContent = pastSize() ? `從墨池帶來，最近 ${pastSize()} 手也在。這裡不會改動墨池。` : "從墨池帶來。這裡不會改動墨池。";

  initMotion();
  drawRating();
  drawRules();
  drawPool();
  drawViews();
  library.render();
  library.sync();
  sync(false);
  $(`v-${s.view}`).hidden = false;
  drawGo();
  views[s.view].show();
  settleMotion();
  document.documentElement.dataset.ready = "1";

  // 「避開重複」是整個墨池共用的開關，在別的分頁切了：照它重算。只有帶著最近的手牌時，結果才會不一樣。
  onAvoidChange(() => {
    drawRules();
    views.ai.avoidChanged();
    if (from?.memory.hands.length) views[s.view].show();
    drawGo();
  });
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && library.isOpen() && !anyOverlay()) return library.closePicker();
    if (e.key === "Escape" && moreOpen() && !anyOverlay()) return openMore(false), moreBtn.focus();
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !anyOverlay() && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName)) e.preventDefault(), library.search();
  });
  addEventListener("pagehide", () => Object.values(views).forEach((v) => v.hide()));
  addEventListener("pageshow", (e) => e.persisted && views[s.view].show());
}
boot();
