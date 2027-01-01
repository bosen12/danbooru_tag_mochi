#!/usr/bin/env node
/**
 * 墨池的 MCP 伺服器：讓 Claude（Claude Code、Claude Desktop）、Codex、Grok Build 這類 AI 用墨池的詞庫和抽牌規則。
 *
 *   查牌、解釋一張牌（互斥、附帶、尺度、時代）、檢查一串牌放在一起會怎樣、照墨池的規則抽提示詞——
 *   這些直接載入 web/engine.js（跟網頁同一份），不用開墨池也能用。
 *   生圖走墨池伺服器的生圖排程（POST /api/gen）：要開著墨池和 ComfyUI；印好的圖記進出圖日誌（作品冊「日誌」），
 *   來源寫「AI」，頂欄的生圖進度也看得到。
 *
 * 用法（stdio）：node mcp/mochi-mcp.mjs
 *   墨池不在 http://127.0.0.1:8796 的話，設環境變數 MOCHI_URL。
 *   各家 AI 的設定方法見 mcp/README.md。
 *
 * 不用任何套件：MCP 的 stdio 傳輸就是一行一則 JSON-RPC，這裡自己讀寫。stdout 只能放協定訊息，紀錄一律寫 stderr。
 * 只給「查、抽、生圖」：不刪東西、不改設定、不送 Discord。未成年的字（跟 danbooru-draw skill 同一份）一律擋。
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomBytes } from "node:crypto";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = (process.env.MOCHI_URL || "http://127.0.0.1:8796").replace(/\/+$/, "");
const VERSION = "1.0.0";

// 這邊的 repo 墨池在 web6/，開源版在 web/；共用的引擎、詞庫兩邊都在 web/。
const front = (name) => [join(ROOT, "web6", name), join(ROOT, "web", name)].find((p) => existsSync(p));
const load = (p) => import(pathToFileURL(p).href);

const E = await load(join(ROOT, "web", "engine.js"));
const { formatTraceReason, sourceLabel } = await load(join(ROOT, "web", "trace-copy.js"));
const { toSimplified } = await load(front("t2s.js"));
const { ENGLISH_ALIASES } = await load(front("english-names.js"));
const { isCard, cardSuit, HARD_BANNED } = await load(join(ROOT, "web", "card-art.js"));
// 查牌跟字盒、iPhone 同一套（card-search.js 不碰 DOM）。開源版檔在 web/，這邊在 web6/。
const { searchCards: findCards, indexSearchNames, isSynonymOnly } = await load(front("card-search.js"));
const data = JSON.parse(readFileSync(join(ROOT, "web", "lexicon.json"), "utf8"));
const lex = E.indexLexicon(data);

// 未成年一律不出（跟 danbooru-draw skill 的 draw.mjs 同一條）：查牌結果、釘選、自由字、抽出來的結果都擋。
// 伺服器生圖時另外會擋一次（server.py 的 PromptBlocked）。
const MINOR_RE =
  /\b(loli|lolicon|shota|shotacon|child|children|kid|kids|toddler|baby|infant|underage|minor|preteen|young(?:er)?\s+(?:girl|boy)|little\s+(?:girl|boy|sister|brother)|elementary\s+school|middle\s+school|kindergarten|aged\s+down|age\s+regression)\b|蘿莉|萝莉|正太|幼女|幼童|兒童|儿童|小孩|孩童|未成年|小學生|小学生|國中生|初中生/i;
const isMinor = (t) => MINOR_RE.test(String(t));

// 禁用角色（詞庫的 characterBan，2000 多個，多半是年齡不明）：墨池網頁貼上、存檔、烤卡面都擋，這裡也擋——
// 以前詞庫找不到的字會當「詞庫外」接進提示詞，禁用角色就從這裡溜進去（2026-11-06 釘 hatsune miku 實測）。
// 角色的中文名在 scripts/characters.json（開源版也有）：查「初音未來」要能說出它是禁用的，AI 才不會改用英文硬塞。
const BANNED = new Set((data.characterBan || []).map((t) => String(t).toLowerCase().trim()));
const CHARACTERS = (() => {
  try {
    const raw = JSON.parse(readFileSync(join(ROOT, "scripts", "characters.json"), "utf8"));
    return Array.isArray(raw) ? raw : raw.characters || [];
  } catch {
    return [];
  }
})();
const bareTag = (t) => E.parseWeighted(String(t ?? "")).tag.toLowerCase().replace(/_/g, " ").trim();
const isBanned = (t) => BANNED.has(bareTag(t));
// 墨池一律不畫的字（引擎的 NEVER_DRAW、伺服器的 _HARD_BANNED 同一份）：extra 塞進來的也要擋，
// 不然 draw_prompt 回成功、generate_image 才被伺服器退件。
const HARD = new Set(HARD_BANNED.map((t) => String(t).toLowerCase().replace(/_/g, " ").trim()));
const isHard = (t) => HARD.has(bareTag(t));
// 結果檢查會擋的詞庫牌（未成年字、禁用角色、一律不畫的）：抽之前就加進封鎖，引擎根本不會抽到。
const UNDRAWABLE = data.tags.map((x) => x.tag).filter((t) => isMinor(t) || isBanned(t) || isHard(t));
const BANNED_TEXT = "禁用角色（年齡不明或看起來未成年），墨池不畫";

const HEAT_ZH = { activity: "活動", tease: "誘惑", flash: "走光", sex: "性愛" };
const GATE_ZH = { any: "不限", female: "女性才有", male: "男性才有" };
const SECTION_ZH = { subject: "人數／角色", feature: "長相", pose: "姿勢", clothing: "服裝", env: "場景" };
// 四段合計 16 左右，加上人數、附帶、分級與品質字，成品大約 25 個 tag（墨池網頁預設更多，約 30 多個）。
const DEFAULT_COUNTS = { subject: 2, feature: 5, pose: 4, clothing: 3, env: 4 };
const TAIL = new Set(data.quality || []);

const items = (lex.data?.tags || data.tags).filter((it) => !isMinor(it.tag));
const zhOf = (tag) => lex.byTag.get(tag)?.zh || data.zh?.[tag] || "";
const groupZh = (g) => data.groupZh?.[g] || g || "";
const label = (tag) => (zhOf(tag) ? `${zhOf(tag)}（${tag}）` : tag);
const key = (s) => toSimplified(String(s ?? "").toLowerCase().replace(/_/g, " ")).replace(/\s+/g, " ").trim();

// 牌的 heat 欄位不等於「哪些尺度會出現」（全年齡的 activity 另有判斷）：一律問引擎。分級也是：取不會被擋的最低一級。
const heatsOf = (it) => E.HEATS.filter((h) => E.itemFitsHeats(it, [h]));
const minRating = (it) => E.RATINGS.find((r) => !E.ratingBlocked(it, r)) || "explicit";

// 跟字盒同一本牌（isCard）。連寫的中文靠整本的中文名來拆，所以這裡先建好、先登錄。
const CARDS = [];
for (const it of items) {
  if (!isCard(it)) continue;
  CARDS.push({
    tag: it.tag,
    zh: it.zh || zhOf(it.tag),
    suit: cardSuit(it),
    groupZh: (data.groupZh && data.groupZh[it.sub || it.group]) || it.sub || it.group,
    gate: it.gate || "any",
    item: it,
  });
}
indexSearchNames(CARDS);

/*
 * 釘選、份量、禁用寫成 long_hair、Long hair、長髮：換成詞庫的正式寫法再判斷。以前只認原字串，對不到就當詞庫外，
 * 跳過互斥和附帶、原字串直接進提示詞（還可能再補一張 short hair 互相矛盾；中文直接送進 ComfyUI）（2026-11-20 第六輪檢查）。
 * 中文名只認不重複的（同一個中文名對到兩張牌就不猜）。英文的另一種說法（silver hair → grey hair）最後才認，跟網頁貼上同一張表。
 */
const CANON = (() => {
  const m = new Map();
  for (const it of items) if (!m.has(key(it.tag))) m.set(key(it.tag), it.tag);
  const seen = new Map();
  for (const it of items) {
    const z = key(it.zh || zhOf(it.tag));
    if (z) seen.set(z, seen.has(z) ? null : it.tag);
  }
  for (const [z, tag] of seen) if (tag && !m.has(z)) m.set(z, tag);
  for (const [w, tag] of ENGLISH_ALIASES) if (!m.has(key(w)) && lex.byTag.has(tag)) m.set(key(w), tag);
  return m;
})();
const canon = (t) => (!t || lex.byTag.has(t) || String(t).startsWith("custom:") ? t : CANON.get(key(t)) || t);

function brief(it) {
  return {
    tag: it.tag,
    zh: it.zh || zhOf(it.tag),
    section: it.section,
    group: it.group,
    groupZh: groupZh(it.group),
    heats: heatsOf(it),
    minRating: minRating(it),
    era: it.era || [],
    gate: it.gate || "any",
  };
}

/** 查牌結果一張一行（AI 讀起來省字）：tag｜中文｜段/子分類｜尺度｜最低分級｜時代｜性別。 */
const line = (b) =>
  [b.tag, b.zh, `${b.section}/${b.group} ${b.groupZh}`, "尺度:" + b.heats.join(","), "分級:" + b.minRating, "時代:" + b.era.join(","), b.gate === "any" ? "" : GATE_ZH[b.gate] || b.gate, b.via || ""]
    .filter(Boolean)
    .join(" ｜ ");

/* ================= 工具 ================= */

function guide() {
  const skeleton = Object.entries(E.SKELETON)
    .map(([s, list]) => `- ${s}（${SECTION_ZH[s]}）：${list.map(([g, zh]) => `${g} ${zh}`).join("、")}`)
    .join("\n");
  return `# 墨池（Mochi）怎麼組提示詞

墨池把 Danbooru tag 做成一張一張的「牌」，引擎照規則把牌組成給 Illustrious 系底模的正向提示詞。

## 五段
提示詞依序是：人數／角色（subject）→ 長相（feature）→ 服裝（clothing）→ 姿勢（pose）→ 場景（env）→ 分級與品質字。
每段底下有子分類（每格最多一張，同格的牌互斥）：
${skeleton}
- subject（人數／角色）：1girl、2girls、1boy、no humans、角色名…

## 牌的來源
- 釘選（pins）：你指定的牌，每張圖一定有（除非跟規則衝突被拿掉，會回報原因）。
- 附帶（implies）：釘了「拿著球棒」會自動帶出「球棒」，釘「公園」帶出「戶外」。
- 隨機：其餘格子引擎依各段張數補。張數越少，畫面越集中在你指定的內容。
- 固定：分級字（sfw／general…）與品質字（masterpiece、best quality…）。

## 規則（被拿掉的牌都會說原因）
- 互斥：同一格只能一張（例如地點只能一個、髮長只能一種）。
- 尺度：姿勢的四個尺度格，由低到高 ${E.HEAT_CELLS.map((h) => `${h}＝${HEAT_ZH[h]}`).join("、")}。heats 是要亮哪些格：照傳的亮、其餘熄（寫進 pose:<格>，heatCellsV 1）。沒指定尺度和分級＝全年齡，只亮活動格。只指定分級時用預設（誘惑、走光、性愛亮，活動不亮）。全年齡抽不到走光、性愛。
- 分級（rating）：${E.RATINGS.map((r) => `${r}＝${E.RATING_LABEL[r]}`).join("、")}。牌的分級高於設定的會被擋。
- 時代（eras）：${E.ERAS.map((e) => `${e}＝${E.ERA_LABELS[e]}`).join("、")}。不合時代的牌（例如古中國配手機）會被擋。
- 性別：有些牌只對女性或男性（gate），人物性別不合就不出。
- 情境：運動器材要配得上場地、手被占住就不能再拿東西、全套衣服跟裸體不能並存…
- 場景模式（sceneMode）：${E.SCENE_MODES.map((m) => `${m}＝${E.SCENE_MODE_LABELS[m]}`).join("、")}。
- 沒指定尺度和分級時一律全年齡、只亮活動格；使用者要求性感、走光、色情才指定對應的尺度格。
- 回傳的 settings.heatCells：姿勢 1～4 的選格模式＝選到格子裡的尺度格（focus 指定的也算，但明確給了 heats 時只認 heats 裡的；分級擋掉的不佔格子）；自由補（5 以上）＝亮著的尺度格；姿勢 0 不抽尺度姿勢，回傳的是設定裡亮著的格子。每一組 results 的 heat 是這張的方向（可能是 null），shownHeat 是成品實際尺度（送出的姿勢牌裡最高的一級，沒有就是 null）。
- 禁用角色（${BANNED.size} 個，多半年齡不明）查不到也抽不出來，不要改用英文或 extra 硬塞。

## 份量與你存的牌
- 份量：pins 寫 (smile:1.3)，或 weights {"smile": 1.3}，範圍 0.6～1.5。成品寫成 (smile:1.3)。
- my_cards 看使用者在墨池存的牌組、自製牌、偏好角色（要開著墨池）。draw_prompt 用 deck 套牌組、pins 放 custom:… 用自製牌、favoriteCharacter: true 挑偏好角色。

## 建議流程
1. search_cards 把使用者的話拆成關鍵字一次查完（中文、英文都行；「胖」「黑絲」這類說法有同義詞；「海邊夕陽」這種連在一起的會拆開）。查不到會猜，結果最前面有一行說明。還是沒有的，自己換成相近的牌，或放進 extra（詞庫外的英文 tag）。
2. 不確定能不能放在一起，用 check_cards；想知道一張牌的細節，用 explain_card。
3. draw_prompt 抽提示詞。題目明確時每段只補 1～2 張（例如 feature 2、pose 2、clothing 1、env 2），題目模糊用預設（${Object.entries(DEFAULT_COUNTS).map(([s, n]) => `${s} ${n}`).join("、")}）。看回傳每張牌的來源，有不合題意的隨機牌就調整（加 bans、降張數、補釘選）再抽。
   使用者說「不要抽」「牌你自己挑」：牌全放 pins，counts 四段都給 0，照樣用 draw_prompt——不隨機補牌，但附帶、互斥、分級的規則還是會跑。不要跳過 draw_prompt 自己拼提示詞。
   使用者限定最多幾張：pins 不超過那個數；成品還會多 1girl／solo、附帶的牌和分級品質字。
4. generate_image 用抽好的 positive 生圖（要開著墨池和 ComfyUI）。自己改寫的提示詞也行：墨池會補分級字、品質字。帶 loras 時，強度 > 0 的觸發詞會自動插在人物牌（1girl、solo…）後面，不用自己寫進 positive；要指定用哪幾個就在該項加 triggers。沒等到就用 image_status 接著等。
5. 臉崩了用 fix_image 的 face 修臉；要大圖用 quick／deep 放大。帶上 generate_image 回的 job 就好。
6. 沒說幾個人時預設一個女生（1girl）。不畫未成年。
`;
}

function searchCards({ queries, section, limit }) {
  const words = (Array.isArray(queries) ? queries : [queries]).map((q) => String(q ?? "").trim()).filter(Boolean).slice(0, 20);
  if (!words.length) throw new Error("queries 至少要一個關鍵字");
  const max = Math.max(1, Math.min(20, Number(limit) || 8));
  const pool = section ? CARDS.filter((c) => c.item.section === section) : CARDS;
  const results = {};
  for (const w of words) {
    if (isMinor(w)) {
      results[w] = { blocked: "不能畫未成年角色" };
      continue;
    }
    const q = key(w);
    const bannedHit = CHARACTERS.find((c) => c.character_ban && (key(c.tag) === q || key(c.zh) === q));
    if (bannedHit || isBanned(w)) {
      results[w] = { blocked: `${bannedHit ? `${bannedHit.zh || ""}（${bannedHit.tag}）` : w}是${BANNED_TEXT}。不要改用英文或放進 extra。` };
      continue;
    }
    // 中文名只寫一部分的（characters.json 寫「初音」，人家打「初音未來」）：照樣列相關的牌（例如角色扮演的衣服），最前面先提醒。
    const bannedNear = CHARACTERS.find((c) => c.character_ban && key(c.zh).length >= 2 && q.startsWith(key(c.zh)));
    const found = findCards(pool, w);
    // 抽牌預設只有女性。「胖」的牌名對到一堆男角色，排在豐滿前面；女性時把男角、角色牌挪到後面。limit 含同義詞，不再另外接。
    const front = [];
    const back = [];
    for (const c of found.list) (c.gate === "male" || c.suit === "chara" ? back : front).push(c);
    const picked = [...front, ...back].slice(0, max);
    const terms = found.terms?.length ? found.terms : [w];
    const hits = picked.map((c) => ({ ...brief(c.item), via: isSynonymOnly(c, terms) ? "同義詞" : "" }));
    const warn = bannedNear ? [`注意：角色本人${bannedNear.zh}（${bannedNear.tag}）是${BANNED_TEXT}，不要改用英文或放進 extra。下面是其他相關的牌。`] : [];
    const head = [...warn];
    if (hits.length && found.mode === "guess") head.push(`找不到「${w}」，最接近的是：`);
    else if (hits.length && found.mode === "any") head.push(`沒有一張同時有「${terms.join("」「")}」，分別找到這些`);
    results[w] = hits.length ? [...head, ...hits.map(line)] : bannedNear ? { blocked: warn[0] } : "詞庫沒有。換個說法再查，或寫成英文 Danbooru tag 放進 draw_prompt 的 extra。";
  }
  return { format: "tag ｜ 中文 ｜ 段/子分類 ｜ 會出現的姿勢尺度格 ｜ 最低分級 ｜ 時代 ｜ 性別限制", results };
}

function explainCard({ tag }) {
  const t = String(tag ?? "").trim();
  const it = lex.byTag.get(t);
  if (!it) {
    const near = searchCards({ queries: [t], limit: 5 }).results[t];
    return { found: false, tag: t, note: "詞庫沒有這張牌", near: Array.isArray(near) ? near : [] };
  }
  if (isMinor(t)) throw new Error("不能畫未成年角色");
  // 解說的是共釘。沿用放牌對隔代附帶的例外，只試互斥，不讓時代或新附帶影響判斷（2026-11-30 GPT Astra 審查）。
  const sib = E.mutexSiblings(lex, t).filter((x) => !isMinor(x) &&
    !E.applyPin(lex, new Set([x]), new Set(), t, { eraMix: true, companions: false }).pinned.has(x));
  const implied = (it.implies || []).map(label);
  const impliedBy = items.filter((x) => (x.implies || []).includes(t)).slice(0, 12).map((x) => label(x.tag));
  return {
    found: true,
    ...brief(it),
    gateZh: GATE_ZH[it.gate || "any"] || it.gate,
    heatZh: heatsOf(it).map((h) => `姿勢尺度格 ${h}（${HEAT_ZH[h] || h}）`),
    minRatingZh: E.RATING_LABEL[minRating(it)],
    eraZh: (it.era || []).map((e) => (e === "any" ? "不限" : E.ERA_LABELS[e] || e)),
    mutexGroup: it.mutex || null,
    mutexWith: { count: sib.length, examples: sib.slice(0, 24).map(label), note: sib.length ? "這張後釘時會換下這些互斥牌" : "沒有互斥對象" },
    implies: implied,
    impliedBy,
    binds: (it.bind || []).map(label),
    needs: it.needs || [],
    needsContext: Object.prototype.hasOwnProperty.call(E.NEEDS_CONTEXT, t) ? "這張要有合適的情境（地點、動作）才會被抽到" : null,
  };
}

const people = (tags) => tags.some((t) => lex.byTag.get(t)?.section === "subject");

const RANK = { general: 0, sensitive: 1, questionable: 2, explicit: 3 };

/**
 * 沒講尺度、分級：全年齡，只亮活動格（以前沒寫就抽出緊身衣加 nsfw）。
 * 只講尺度：有性愛、走光是色情，只有誘惑是敏感，其餘全年齡。只講分級：尺度格照引擎預設（誘惑、走光、性愛）。
 * heats 是要亮的姿勢尺度格，不是 settings.heats。
 */
function contentLevel(spec) {
  // heats: [] 是「全熄」（只補身體、表情、鏡頭、視線），不是沒指定（GPT Sol 審查：以前 [] 變回預設三格）。
  const heats = Array.isArray(spec.heats) ? spec.heats : null;
  const rating = E.RATINGS.includes(spec.rating) ? spec.rating : null;
  if (!heats && !rating) return { heats: ["activity"], rating: "general", note: "沒指定尺度和分級：全年齡，只亮姿勢的活動格。要更露骨得明確指定尺度格。" };
  if (rating) return { heats, rating, note: null };
  const r = heats.includes("sex") ? "explicit" : heats.includes("flash") ? "questionable" : heats.includes("tease") ? "sensitive" : "general";
  return { heats, rating: r, note: `沒指定分級：照尺度格用 ${r}。` };
}

/** 要亮的姿勢尺度格。沒給尺度（heats 是 null）＝引擎預設：誘惑、走光、性愛。傳了就只留那幾格，順序照 HEAT_CELLS。 */
function litHeatCells(level) {
  if (!Array.isArray(level.heats)) return ["tease", "flash", "sex"];
  return E.HEAT_CELLS.filter((c) => level.heats.includes(c));
}

/** 尺度格寫進 offGroups 的 pose:<格>（亮的不在裡面），並標 heatCellsV。其他格的開關留著。 */
function applyHeatCells(settings, lit) {
  const keys = new Set(E.HEAT_CELLS.map((c) => `pose:${c}`));
  const rest = (settings.offGroups || []).filter((k) => !keys.has(k));
  const off = E.HEAT_CELLS.filter((c) => !lit.includes(c)).map((c) => `pose:${c}`);
  return { ...settings, heatCellsV: 1, offGroups: E.sanitizeOffGroups([...rest, ...off]) };
}

/** 份量：pins 裡的 (tag:1.2) 和 weights 物件合在一起，夾在墨池的 0.6～1.5。 */
function splitWeights(list, weightsIn, norm = (t) => t) {
  const tags = [];
  const weights = {};
  for (const raw of list) {
    const tag = norm(E.parseWeighted(raw).tag);
    const { weight } = E.parseWeighted(raw);
    if (!tag) continue;
    tags.push(tag);
    if (weight !== 1) weights[tag] = E.clampTagWeight(weight);
  }
  for (const [name, w] of Object.entries(weightsIn && typeof weightsIn === "object" ? weightsIn : {})) {
    const tag = norm(name);
    const n = E.clampTagWeight(w);
    if (n !== 1) weights[tag] = n;
    else delete weights[tag];
  }
  return { tags, weights };
}

/**
 * 你在墨池存的東西（要開著墨池）：牌組、自製牌、偏好角色。一次要求只抓一次。
 * 讀不到（墨池沒開）時，用到它們的要求會說清楚，其他照常。
 */
async function mine(kind) {
  const path = { decks: "/api/decks", custom: "/api/custom-cards", chars: "/api/fav-chars" }[kind];
  const r = await mochi(path);
  const d = await r.json().catch(() => null);
  const label = { decks: "牌組", custom: "自製牌", chars: "偏好角色" }[kind];
  if (!r.ok) throw new Error(`讀不到${label}（HTTP ${r.status}）${d?.error ? "：" + d.error : ""}`);
  const list = d?.[{ decks: "decks", custom: "cards", chars: "tags" }[kind]];
  if (!Array.isArray(list) || d.ok === false) throw new Error(`${label}的回應格式不對`);
  return list;
}

const findByName = (list, name) => {
  const k = key(name);
  return list.find((x) => x.id === name || key(x.name) === k) || list.find((x) => key(x.name).includes(k)) || null;
};

/** 把要求轉成引擎的設定、釘選、禁用。drawOne 和 check_cards 共用。 */
async function prepare(spec) {
  const raw = (spec.pins || []).map((t) => String(t).trim()).filter(Boolean);
  const notes = [];
  const extraW = {};
  const extraIn = [];
  for (const t of (spec.extra || []).map((x) => String(x).trim()).filter(Boolean)) {
    const { tag, weight } = E.parseWeighted(t);
    extraIn.push(tag);
    if (weight !== 1) extraW[tag] = E.clampTagWeight(weight);
  }
  // 牌組：整組的牌和份量先放進來，pins、weights 再蓋上去。
  let deckW = {};
  if (spec.deck) {
    const deck = findByName(await mine("decks"), String(spec.deck));
    if (!deck) throw new Error(`找不到牌組「${spec.deck}」：先用 my_cards 看有哪些`);
    raw.unshift(...(deck.tags || []));
    deckW = deck.weights || {};
    notes.push(`套用牌組「${deck.name}」：${(deck.tags || []).length} 張牌`);
  }
  const { tags: pinsAll, weights } = splitWeights(raw, { ...deckW, ...(spec.weights || {}) }, canon);
  // 自製牌（custom:<id> 或自製牌的名字）：拆成裡面的牌（帶份量）＋詞庫外的字，跟墨池網頁一樣。
  const level = contentLevel(spec);
  if (level.note) notes.push(level.note);
  const pinsIn = [];
  let customs = null;
  for (const t of pinsAll) {
    if (lex.byTag.has(t) && !t.startsWith("custom:")) {
      pinsIn.push(t);
      continue;
    }
    // custom:<id> 一定要讀得到（墨池沒開就照實說）；一般的詞庫外字順便看是不是自製牌的名字，讀不到就當詞庫外。
    if (t.startsWith("custom:")) customs = customs?.length ? customs : await mine("custom");
    else customs ??= await mine("custom").catch(() => []);
    const c = t.startsWith("custom:") ? customs.find((x) => x.id === t.slice(7)) : customs.find((x) => key(x.name) === key(t));
    if (!c) {
      if (t.startsWith("custom:")) throw new Error(`找不到自製牌 ${t}：先用 my_cards 看有哪些`);
      pinsIn.push(t);
      continue;
    }
    if (RANK[c.rating] > RANK[level.rating]) throw new Error(`自製牌「${c.name}」是${E.RATING_LABEL[c.rating]}，比這次的分級（${E.RATING_LABEL[level.rating]}）高`);
    for (const m of c.members || []) {
      pinsIn.push(m.tag);
      if (m.w && m.w !== 1 && !(m.tag in weights)) weights[m.tag] = E.clampTagWeight(m.w);
    }
    for (const x of c.extra || []) {
      extraIn.push(x.text);
      if (x.w && x.w !== 1) extraW[x.text] = E.clampTagWeight(x.w);
    }
    notes.push(`自製牌「${c.name}」拆成 ${(c.members || []).length} 張牌${(c.extra || []).length ? `＋詞庫外 ${(c.extra || []).length} 個字` : ""}`);
  }
  // 偏好角色：從你在墨池標的角色裡挑一個（跳過禁用的、詞庫沒有的），用抽牌的種子挑，同設定同結果。
  if (spec.favoriteCharacter) {
    const pool = (await mine("chars")).filter((t) => lex.byTag.has(t) && !isBanned(t));
    if (!pool.length) throw new Error("你還沒有標偏好角色（卡冊的角色牌上按愛心），或都不在詞庫裡");
    const pick = pool[E.mulberry32(Number(spec.seed) >>> 0 || 1)() * pool.length | 0];
    pinsIn.push(pick);
    notes.push(`從 ${pool.length} 個偏好角色挑了${label(pick)}`);
  }
  const bansIn = (spec.bans || []).map((t) => canon(bareTag(t))).filter(Boolean);
  const unknownBans = [...new Set(bansIn.filter((t) => !lex.byTag.has(t)))];
  if (unknownBans.length) notes.push(`這幾個字不是詞庫的牌，沒有禁到：${unknownBans.join("、")}。先用 search_cards 查出正確的 tag 再放進 bans。`);
  const all = [...pinsIn, ...extraIn];
  const minor = all.filter(isMinor);
  if (minor.length) throw new Error("不能畫未成年角色，這些字被擋下：" + minor.join(", "));
  const bannedChars = all.filter(isBanned);
  if (bannedChars.length) throw new Error(`${bannedChars.join(", ")}：${BANNED_TEXT}。`);
  const notInLexicon = pinsIn.filter((t) => !lex.byTag.has(t));
  for (const t of notInLexicon) if (weights[t]) extraW[t] = weights[t];
  const girl = spec.girl ?? true;
  const boy = spec.boy ?? false;
  // 牌組先放，手動牌接著放。保留重釘的順序，讓最後一次放牌也能換下互斥牌（2026-11-30 GPT Astra 審查）。
  const pins = pinsIn.filter((t) => lex.byTag.has(t));
  // 沒說幾個人：預設一個人（女生優先）。引擎自己抽的話常抽成兩三個人。
  const defaulted = !people(pins) && spec.people !== false ? (girl ? "1girl" : boy ? "1boy" : null) : null;
  if (defaulted) pins.unshift(defaulted);
  // 沒給 eras：釘了江戶的和服卻照預設現代抽，會配上現代的襪子。有共同時代就改成那個；互相衝突就跟網頁一樣改成混合。
  const eraPlan = planEras(spec, [...new Set(pins)]);
  if (eraPlan.note) notes.push(eraPlan.note);
  let heatCells = litHeatCells(level);
  // 不寫 settings.heats。尺度只進姿勢的尺度格（下面 applyHeatCells）。
  let settings = E.sanitizeSettings(
    {
      counts: { ...DEFAULT_COUNTS, ...(spec.counts || {}) },
      rating: level.rating,
      eras: eraPlan.eras,
      eraMix: eraPlan.eraMix,
      girl,
      boy,
      sceneMode: spec.sceneMode,
      width: spec.width,
      height: spec.height,
      heatCellsV: 1,
    },
    data
  );
  // focus：某段張數比格子少時，指定要補哪幾格（{"pose":["face","camera"]}）。沒指定照引擎的優先序。
  // 四個尺度格不跟這份一起被張數熄掉，亮暗只由 heats 參數決定。
  const focus = spec.focus && typeof spec.focus === "object" ? spec.focus : {};
  const off = [];
  let posePicked = null;
  for (const [section, list] of Object.entries(E.SKELETON)) {
    const n = Number(settings.counts[section]);
    if (!(n > 0 && n < E.skeletonCap(section))) continue;
    // 姿勢選格模式：沒給 focus 時亮著的尺度格先佔格子（跟網頁點亮尺度格會換掉基本格一樣），剩下的照引擎優先序。
    // 以前只改亮暗，選格模式下抽的還是基本格，回報亮著卻抽不到（GPT Sol 審查）。分級擋掉的尺度格不佔格子（focus 裡的也是）。
    const usable = (g) => !(section === "pose" && E.HEAT_CELLS.includes(g) && E.heatCellBlocked(settings, g));
    // focus 指定的先佔；姿勢還會接著放這次要亮、沒被擋的尺度格，最後才是基本格（Grok 4.7 第十輪審查：給了 focus
    // 之後同時傳的尺度格被基本格擠掉，成品沒有尺度）。
    // 明確給了 heats（含 [] 全熄）時，focus 裡不在 heats 的尺度格不算（GPT Sol 第十三輪審查：heats [] 加 focus 活動又亮回來）。
    const explicitHeats = Array.isArray(spec.heats);
    const focusWant = Array.isArray(focus[section]) ? focus[section].map(String).filter((g) => !(section === "pose" && explicitHeats && E.HEAT_CELLS.includes(g) && !heatCells.includes(g))) : null;
    const want = (focusWant ? [...focusWant, ...(section === "pose" ? heatCells.filter((c) => !focusWant.includes(c)) : [])] : section === "pose" ? [...heatCells] : []).filter(usable);
    // 姿勢：focus 被濾光（給了被分級擋掉的格、或空陣列）時，照樣用亮著、可用的尺度格先佔，一次算定（同一輪審查：
    // 以前提早離開，最後又把亮格加回去，回報挑得到、實際抽不到）。
    if (section === "pose" && !want.length) want.push(...heatCells.filter(usable));
    if (!want.length) {
      const stepped = E.stepSkeleton(settings, section, n).offGroups.filter((k) => k.startsWith(section + ":"));
      off.push(...stepped);
      // 姿勢沒有可用的尺度格（都被分級擋掉）：也一次算定，回傳的 heatCells 只列真的挑得到的。
      if (section === "pose") posePicked = list.map(([g]) => g).filter((g) => !stepped.includes(section + ":" + g));
      continue;
    }
    const keys = list.map(([g]) => g);
    const lit = [...new Set([...want.filter((g) => keys.includes(g)), ...keys.filter((g) => !want.includes(g) && usable(g))])].slice(0, n);
    off.push(...keys.filter((g) => !lit.includes(g)).map((g) => section + ":" + g));
    if (section === "pose") posePicked = lit;
  }
  // 選格模式：這次真的會挑到的尺度格就是選到格子裡的那幾個（focus 指定的也算），一次算定，後面不再把其他亮格加回去
  // （2026-12-01 GPT Sol 第二輪審查：focus.pose 指定誘惑，活動又被加回去搶走那一格）。回傳的 heatCells 也照這個。
  if (posePicked) heatCells = E.HEAT_CELLS.filter((c) => posePicked.includes(c));
  settings = applyHeatCells({ ...settings, offGroups: E.sanitizeOffGroups(off) }, heatCells);
  // 一張一張釘：後釘的跟先釘的互斥時，先釘的會被換掉（跟墨池網頁一樣）。記下來告訴 AI。
  let pinned = new Set();
  let banned = new Set();
  const displaced = [];
  for (const t of pins) {
    const before = new Set(pinned);
    // 混合時不同時代的牌都留（漢服配摩天樓）。沒開混合時，時代對不上的會被拿下來，原因不要說成互斥。
    ({ pinned, userBanned: banned } = E.applyPin(lex, pinned, banned, t, eraPlan.eraMix ? { eraMix: true } : undefined));
    for (const x of before) {
      if (pinned.has(x)) continue;
      const why = erasClash(x, t) ? `${label(x)}被拿掉：跟後來釘的${label(t)}不是同一個時代` : `${label(x)}被拿掉：跟後來釘的${label(t)}互斥（同一格只能一張）`;
      displaced.push({ tag: x, by: t, why });
    }
  }
  for (const t of bansIn) ({ pinned, userBanned: banned } = E.applyBan(lex, pinned, banned, t));
  // 結果檢查（finishTags）會擋的牌，抽之前就不讓引擎抽：以前抽到「kindergarten」（幼稚園，場景牌）整次 draw_prompt 失敗，
  // 約四百次一次，同一顆種子重抽也一樣失敗（2026-12-06 MCP 測試偶爾紅找到）。
  for (const t of UNDRAWABLE) banned.add(t);
  return { pinsIn: [...new Set(pinsIn)], bansIn, extras: [...new Set([...extraIn, ...notInLexicon])], notInLexicon, defaulted, settings, heatCells, pinned, banned, displaced, weights: { ...weights, ...extraW }, notes, eraWarnings: eraPlan.warnings };
}

/** 時代不是 any 的那一份。any、沒標的不當成某個時代。 */
function specificEras(tag) {
  const e = lex.byTag.get(tag)?.era;
  if (!Array.isArray(e) || !e.length || e.includes("any")) return null;
  const list = e.filter((x) => E.ERAS.includes(x));
  return list.length ? list : null;
}

function erasClash(a, b) {
  const ea = specificEras(a);
  const eb = specificEras(b);
  return !!(ea && eb && !ea.some((e) => eb.includes(e)));
}

const eraZh = (list) => list.map((e) => E.ERA_LABELS[e] || e).join("、");

/**
 * 沒給 eras：釘選（含牌組、自製牌拆開的）裡時代不是 any 的牌，有共同時代就用那一個（或那幾個），
 * 互相沒有交集就改成混合（全部時代＋eraMix，跟網頁「時代改成混合」一樣）。使用者有給就照給的。
 */
function planEras(spec, pinTags) {
  const named = pinTags.map((t) => ({ tag: t, eras: specificEras(t) })).filter((x) => x.eras);
  const given = Array.isArray(spec.eras) ? spec.eras.filter((e) => E.ERAS.includes(e)) : [];
  if (given.length) {
    const warnings = named
      .filter((x) => !x.eras.some((e) => given.includes(e)))
      .map((x) => ({ kind: "era", tags: [x.tag], note: `${label(x.tag)}是${eraZh(x.eras)}的，跟指定的時代（${eraZh(given)}）不合` }));
    return { eras: given, eraMix: false, note: null, warnings };
  }
  if (!named.length) return { eras: undefined, eraMix: false, note: null, warnings: [] };
  let common = named[0].eras.slice();
  for (const x of named.slice(1)) common = common.filter((e) => x.eras.includes(e));
  const who = named.map((x) => label(x.tag)).join("、");
  if (common.length) {
    const defaults = data.defaults?.eras || ["modern"];
    const same = !defaults.length ? false : common.length === defaults.length && common.every((e, i) => e === defaults[i]);
    // 本來就是現代就不必說「改成」。
    if (same) return { eras: undefined, eraMix: false, note: null, warnings: [] };
    const note = common.length === 1 ? `時代改成${eraZh(common)}：釘了${who}，只在${eraZh(common)}` : `時代改成${eraZh(common)}：釘了${who}，共同的時代是${eraZh(common)}`;
    return { eras: common, eraMix: false, note, warnings: [] };
  }
  const bits = named.map((x) => `${label(x.tag)}是${eraZh(x.eras)}`);
  return { eras: [...E.ERAS], eraMix: true, note: `時代改成混合：${bits.join("、")}，不是同一個時代，不同時代的牌可以一起出現`, warnings: [] };
}

function warningsOf(p) {
  const out = [...(p.eraWarnings || [])];
  const say = (w, text) => out.push({ kind: w.kind, tags: w.tags || [], note: text });
  // 姿勢 0 不抽尺度姿勢：警告照這次真的會用到的尺度格判斷（GPT Sol 第十四輪審查：姿勢 0 還報性愛會拿掉運動）。
  const drawable = Number(p.settings?.counts?.pose) > 0 ? (p.heatCells || []).filter((c) => !E.heatCellBlocked(p.settings, c)) : [];
  for (const w of E.sportHeatWarnings(lex, p.pinned, drawable)) say(w, "性愛尺度下，運動類的動作會被拿掉");
  for (const w of E.sportPinWarnings(lex, p.pinned)) say(w, "這幾張運動牌不是同一項運動");
  for (const w of E.sportPlacePinWarnings(lex, p.pinned, p.settings)) say(w, "運動器材跟釘的場地配不起來");
  for (const w of E.handUsageWarnings(p.pinned)) say(w, "手已經拿著東西，又釘了要空手做的動作");
  return out;
}

/**
 * 引擎的 trace（每張牌怎麼來的、被拿掉的為什麼）→ 依來源分組的一行一張：
 * { 釘選: ["公園（park）"], 暗示帶入: ["室外（outdoors）← 公園"], 隨機抽取: […], 固定品質: […] }。沒釘人數時自動補的寫「預設一人」。
 */
function traceOf(r, p) {
  const kept = {};
  const tags = [];
  for (const e of r.trace?.kept || []) {
    const from = e.tag === p.defaulted ? "預設一人" : sourceLabel(e.source);
    (kept[from] ||= []).push(e.parent ? `${label(e.tag)} ← ${zhOf(e.parent) || e.parent}` : label(e.tag));
    tags.push({ tag: e.tag, from });
  }
  const removed = (r.trace?.rejected || []).map((e) => formatTraceReason(e, { labelOf: label }));
  return { kept, removed, tags };
}

/** extra 放在分級與品質字前面；調過份量的寫成 (tag:1.2)。不補 adult：墨池網頁抽出來的也沒有（未成年另外擋）。 */
function finishTags(r, extras, weights = {}) {
  const tags = r.positive.split(",").map((t) => t.trim()).filter(Boolean);
  const add = extras.filter((t) => !tags.includes(t));
  let tail = tags.findIndex((t) => TAIL.has(t));
  if (tail < 0) tail = tags.length;
  tags.splice(tail, 0, ...add);
  const bad = tags.filter((t) => isMinor(t) || isBanned(t) || isHard(t));
  if (bad.length) throw new Error("抽出來的結果含未成年字、禁用角色或墨池不畫的字，已停止：" + bad.join(", "));
  return tags.map((t) => (weights[t] && weights[t] !== 1 ? E.formatWeighted(t, weights[t]) : t));
}

async function checkCards(spec) {
  const tags = (spec.tags || []).map(String);
  if (!tags.length && !spec.deck) throw new Error("tags 至少要一張牌（或給 deck）");
  const p = await prepare({ ...spec, pins: tags, counts: { subject: 0, feature: 0, pose: 0, clothing: 0, env: 0 } });
  const r = E.drawOne(lex, p.settings, p.pinned, p.banned, E.mulberry32(1), 1, { trace: true });
  const { removed, tags: traced } = traceOf(r, p);
  const out = new Set(r.positive.split(",").map((t) => t.trim()));
  const ok = p.pinsIn.filter((t) => out.has(t));
  return {
    allFit: !p.displaced.length && ok.length === p.pinsIn.length,
    kept: ok.map((t) => (p.weights[t] && p.weights[t] !== 1 ? `${label(t)}×${p.weights[t]}` : label(t))),
    displacedWhilePinning: p.displaced,
    removedByRules: removed,
    warnings: warningsOf(p),
    notInLexicon: p.notInLexicon,
    addedAutomatically: traced.filter((k) => !p.pinsIn.includes(k.tag) && k.from !== sourceLabel("fixed")).map((k) => `${label(k.tag)}：${k.from}`),
    era: r.era,
    settings: { heatCells: p.heatCells, heatCellsV: 1, rating: p.settings.rating, eras: p.settings.eras, eraMix: p.settings.eraMix === true },
    ...(p.notes.length ? { notes: p.notes } : {}),
  };
}

async function drawPrompt(spec) {
  const n = Math.max(1, Math.min(4, Math.floor(Number(spec.n) || 1)));
  const base = spec.seed !== undefined && spec.seed !== null && spec.seed !== "" ? Number(spec.seed) >>> 0 : null;
  // 每一組的抽牌種子先決定好。偏好角色要用「那一組的」種子挑：以前沒給種子時固定用 1 挑（每次都同一位），
  // 回傳的 drawSeed 帶回來重抽又挑到別人（第五輪 Astra 找到）。
  const seeds = Array.from({ length: n }, (_, i) => (base === null ? E.randomSeed() : (base + i) >>> 0));
  const shared = spec.favoriteCharacter ? null : await prepare(spec);
  let p = shared;
  const results = [];
  for (let i = 0; i < n; i++) {
    const seed = seeds[i];
    const pi = shared || (await prepare({ ...spec, seed }));
    p ||= pi;
    const r = E.drawOne(lex, pi.settings, pi.pinned, pi.banned, E.mulberry32(seed), seed, { trace: true });
    const tags = finishTags(r, pi.extras, pi.weights);
    const { kept, removed } = traceOf(r, pi);
    // 抽完才加進去的字（extra、自製牌）裡有姿勢牌：成品尺度跟引擎算的取高（跟墨池、疊印台一樣）。
    const drawnSet = new Set(r.positive.split(", ").map(bareTag));
    const added = tags.filter((x) => !drawnSet.has(bareTag(x)));
    results.push({
      positive: tags.join(", "),
      tagCount: tags.length,
      drawSeed: seed,
      era: r.era,
      heat: r.heat ?? null,
      shownHeat: E.maxShownHeat(r.shownHeat ?? null, E.shownHeatOfPrompt(lex, added.join(", "), E.heatSubsOf(pi.settings, "tease"))),
      cards: kept,
      removed,
      droppedPins: pi.pinsIn.filter((t) => lex.byTag.has(t) && !tags.some((x) => bareTag(x) === t)),
    });
  }
  return {
    results,
    displacedWhilePinning: p.displaced,
    warnings: warningsOf(p),
    notInLexicon: p.notInLexicon,
    defaultedPeople: p.defaulted,
    ...(Object.keys(p.weights).length ? { weights: p.weights } : {}),
    ...(p.notes.length ? { notes: p.notes } : {}),
    settings: {
      counts: p.settings.counts,
      heatCells: p.heatCells,
      heatCellsV: 1,
      offGroups: p.settings.offGroups,
      rating: p.settings.rating,
      eras: p.settings.eras,
      eraMix: p.settings.eraMix === true,
      girl: p.settings.girl,
      boy: p.settings.boy,
      sceneMode: p.settings.sceneMode,
      width: p.settings.width,
      height: p.settings.height,
    },
    next: "滿意就把 positive 和 settings 的 rating、width、height 交給 generate_image；不滿意調整後再抽。",
  };
}

/* ================= 生圖（經墨池伺服器） ================= */

const jobs = new Map();

async function mochi(path, init = {}) {
  try {
    return await fetch(BASE + path, init);
  } catch {
    throw new Error(`連不上墨池（${BASE}）。先開墨池（start-web6.bat 或 start.bat）；位址不同就設環境變數 MOCHI_URL。`);
  }
}

async function* sse(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += dec.decode(value, { stream: true });
      let cut;
      while ((cut = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        let event = "message";
        let dataText = "";
        for (const line of block.split(/\r?\n/)) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) dataText += line.slice(5).trim();
        }
        let parsed = null;
        try {
          parsed = dataText ? JSON.parse(dataText) : null;
        } catch {
          parsed = null;
        }
        yield { event, data: parsed };
      }
    }
  } finally {
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function checkSize(v, name) {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Math.round(Number(v));
  if (!(n >= 256 && n <= 2048)) throw new Error(`${name} 要在 256～2048 之間`);
  return n;
}

/**
 * 提示詞裡的字（去掉份量）。檢查未成年、禁用角色、判斷分級用。
 * 除了半形逗號，，；; 換行 | BREAK 也隔開（跟 server.py 的 prompt_pieces 同一套，2026-12-24）；原本那一段也留著比。
 */
const PROMPT_BREAKS = /[，；;\r\n|]|(?<![\p{L}\p{N}_])BREAK(?![\p{L}\p{N}_])/u;
/** 切開之後剩半邊的括號、份量（[pacifier、pacifier:1.2)）拿掉；名字自己成對的括號留著。 */
function unwrap(piece) {
  let s = piece.trim().replace(/^[([{]+/, "").replace(/:\s*-?[\d.]+\s*[)\]}]*$/, "");
  const count = (re) => (s.match(re) || []).length;
  while (/[)\]}]$/.test(s) && count(/[)\]}]/g) > count(/[([{]/g)) s = s.slice(0, -1).trimEnd();
  return s;
}
const partsOf = (positive) =>
  String(positive ?? "")
    .split(",")
    .flatMap((raw) => {
      const parts = raw.split(PROMPT_BREAKS);
      return parts.length > 1 ? [raw, ...parts.map(unwrap)] : [raw];
    })
    .map((t) => bareTag(t))
    .filter(Boolean);

function guard(positive) {
  const parts = partsOf(positive);
  const minor = parts.filter(isMinor);
  if (minor.length) throw new Error("不能畫未成年角色，這些字被擋下：" + minor.join(", "));
  const banned = parts.filter((t) => BANNED.has(t));
  if (banned.length) throw new Error(`${banned.join(", ")}：${BANNED_TEXT}。`);
  const hard = parts.filter((t) => HARD.has(t));
  if (hard.length) throw new Error(`${hard.join(", ")}：墨池不畫這些字（伺服器也會擋）。`);
}

/**
 * 沒給分級：看提示詞尾巴（墨池抽出來的一定有 general／sensitive／explicit）。以前一律當色情送，
 * 全年齡的提示詞會配上色情的負向提示詞。什麼都看不出來就當全年齡。
 */
function ratingOf(args, positive) {
  if (E.RATINGS.includes(args.rating)) return args.rating;
  const parts = new Set(partsOf(positive));
  if (parts.has("explicit")) return "explicit";
  if (parts.has("nsfw") || parts.has("questionable")) return "questionable";
  if (parts.has("sensitive")) return "sensitive";
  return "general";
}

const RATING_TAIL = {
  general: data.sfwTail || ["general"],
  sensitive: data.sensitiveTail || ["sensitive"],
  questionable: data.questionableTail || ["nsfw"],
  explicit: data.nsfwTail || ["explicit"],
};
const RATING_WORDS = new Set([...Object.values(RATING_TAIL).flat(), "sfw", "general", "sensitive", "questionable", "nsfw", "explicit"]);
const QUALITY = data.quality || [];
const CAST_PREFIX_RE = /^(?:\d+\+?(?:girls?|boys?|others?)|multiple (?:girls|boys|others)|solo|solo focus|male focus|hetero|yuri|yaoi|no humans|scenery|duo|trio)$/;

/**
 * 經墨池處理：AI 自己寫的提示詞常常沒有分級字、品質字（墨池抽出來的一定有）。
 * 照引擎的新順序補齊：分級字寫在主體（人數／角色／作品）後面、外貌前（別的分級的拿掉）；品質字補在最後。
 * draw_prompt 抽出來的本來就齊，原樣不動。調過份量的 (masterpiece:1.2) 照留。
 */
function mochiTail(positive, rating) {
  const want = RATING_TAIL[rating] || [];
  const dropped = [];
  const raw = String(positive).split(",").map((t) => t.trim()).filter(Boolean);
  let foundRatingAt = -1;
  const tokens = [];
  for (const t of raw) {
    const b = bareTag(t);
    if (RATING_WORDS.has(b)) {
      if (foundRatingAt < 0) foundRatingAt = tokens.length;
      if (!want.includes(b)) {
        dropped.push(t);
        continue;
      }
    }
    tokens.push(t);
  }
  const has = new Set(tokens.map(bareTag));
  const added = [];
  const missRating = want.filter((t) => !has.has(t));
  if (missRating.length) {
    let nonQualityLen = tokens.length;
    while (nonQualityLen > 0 && QUALITY.includes(bareTag(tokens[nonQualityLen - 1]))) nonQualityLen--;
    let pos;
    if (foundRatingAt > 0 && foundRatingAt < nonQualityLen) {
      pos = foundRatingAt;
    } else {
      pos = 0;
      while (pos < nonQualityLen && CAST_PREFIX_RE.test(bareTag(tokens[pos]))) pos++;
    }
    tokens.splice(pos, 0, ...missRating);
    added.push(...missRating);
  }
  const missQuality = QUALITY.filter((t) => !has.has(t));
  tokens.push(...missQuality);
  added.push(...missQuality);
  return { positive: tokens.join(", "), added, dropped };
}

const tidyNote = (added, dropped, triggers) =>
  [triggers?.length ? "補上觸發詞：" + triggers.join(", ") : "", added.length ? "墨池補上：" + added.join(", ") : "", dropped.length ? "拿掉（跟分級不合）：" + dropped.join(", ") : ""].filter(Boolean).join("；") || undefined;

// 跟 web/lora.js 的 joinTriggerParts 同一套接法。那支檔有 DOM，MCP 不能載。
function joinTriggerParts(parts) {
  let out = "";
  for (const p of parts) {
    const s = String(p || "").trim();
    if (!s) continue;
    if (!out) out = s;
    else out = out.endsWith(",") ? `${out} ${s}` : `${out}, ${s}`;
  }
  return out;
}

function findLora(items, spec) {
  const file = String(spec?.file || "");
  if (!file) return null;
  const folder = spec.folder != null && spec.folder !== "" ? String(spec.folder) : null;
  const same = items.filter((x) => x.file === file);
  if (folder !== null) return same.find((x) => (x.folder || "") === folder) || null;
  return same[0] || null;
}

/** 強度 > 0 才插。沒寫強度當有開（網頁預設 0.8）。多個 trainedWords 預設第一個；triggers 指定要哪幾個。 */
function chosenTriggers(lora, spec) {
  const tw = (lora?.trainedWords || []).map((w) => String(w || "").trim()).filter(Boolean);
  if (Array.isArray(spec.triggers)) {
    const want = spec.triggers.map((w) => String(w || "").trim()).filter(Boolean);
    const byLow = new Map(tw.map((w) => [w.toLowerCase(), w]));
    return want.map((w) => byLow.get(w.toLowerCase())).filter(Boolean);
  }
  if (tw.length <= 1) return tw.slice(0, 1);
  return [tw[0]];
}

function loraOn(spec) {
  if (spec?.strength === undefined || spec.strength === null || spec.strength === "") return true;
  return Number(spec.strength) > 0;
}

function loraPayload(spec) {
  const out = { file: spec.file };
  if (spec.folder != null && spec.folder !== "") out.folder = spec.folder;
  if (spec.strength !== undefined && spec.strength !== null && spec.strength !== "") out.strength = Number(spec.strength);
  return out;
}

const hasTrigger = (positive, word) => {
  const want = bareTag(word);
  return !want || partsOf(positive).includes(want);
};

/**
 * 跟網頁一樣：每個開著的 LoRA 取觸發詞，insertTriggerAfterCast 插在人物牌後面。
 * 提示詞裡已經有的不插。送給墨池的 loras 拿掉 triggers，伺服器只認 file／folder／strength。
 */
async function withTriggers(positive, loras) {
  if (!Array.isArray(loras)) return { positive, inserted: [], loras: undefined };
  let catalog = [];
  try {
    const r = await mochi("/api/loras");
    const d = await r.json().catch(() => ({}));
    catalog = Array.isArray(d.items) ? d.items : [];
  } catch {
    catalog = [];
  }
  const parts = [];
  for (const spec of loras) {
    if (!spec || typeof spec !== "object" || !loraOn(spec)) continue;
    for (const word of chosenTriggers(findLora(catalog, spec), spec)) {
      if (hasTrigger(positive, word) || parts.some((p) => bareTag(p) === bareTag(word))) continue;
      parts.push(word);
    }
  }
  const payload = loras.map(loraPayload);
  if (!parts.length) return { positive, inserted: [], loras: payload };
  return { positive: E.insertTriggerAfterCast(positive, joinTriggerParts(parts)), inserted: parts, loras: payload };
}

/** 送一張去墨池的生圖排程（生圖、修臉、Hires 都是 POST /api/gen），讀 SSE 直到畫完。 */
async function startJob(body, meta) {
  const id = "mcp-" + randomBytes(8).toString("hex");
  const res = await mochi("/api/gen", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream", "X-Gen-Resume": "1" },
    body: JSON.stringify({ ...body, origin: "mcp", job: id }),
  });
  if (!res.ok) {
    let msg = `墨池回 ${res.status}`;
    try {
      msg = (await res.json()).error || msg;
    } catch {
      /* 不是 JSON 就用狀態碼 */
    }
    throw new Error(msg);
  }
  const job = { id: res.headers.get("X-Gen-Job") || id, state: "queued", progress: 0, ...meta, waiters: [] };
  jobs.set(job.id, job);
  const settle = () => job.waiters.splice(0).forEach((f) => f());
  // 一直讀到畫完：墨池的工作有人接著才會畫完（沒人接的兩分鐘會被收掉），所以這條連線要留著，工具先回也一樣。
  (async () => {
    let stream = res;
    let seen = 0; // 收過幾則（預覽不算）：接回去時只補後面的，跟網頁的 gen.js 一樣
    let why = "跟墨池的連線中途斷了";
    try {
      for (let attempt = 0; ; attempt++) {
        if (stream) {
          try {
            for await (const { event, data: d } of sse(stream)) {
              if (event !== "preview" && event !== "message") seen++;
              if (event === "queued") job.state = "queued";
              else if (event === "ping" && d?.prompt_id) job.promptId = d.prompt_id;
              else if (event === "progress") {
                job.state = "running";
                job.progress = Math.min(1, (d?.value || 0) / (d?.max || 25));
              } else if (event === "done") {
                Object.assign(job, { state: "done", progress: 1, image: d?.image, seed: d?.seed, ...(d?.width ? { width: d.width, height: d.height } : {}) });
                return;
              } else if (event === "error") {
                Object.assign(job, { state: "error", error: d?.error || "ComfyUI 報錯" });
                return;
              }
            }
          } catch (err) {
            why = String(err?.message || err);
          }
        }
        // 連線斷了：先接回去（GET /api/gen/attach）。墨池那邊沒人接著的工作 30 秒後就停掉，只開 MCP、沒開網頁時
        // 以前只記成 lost、等 image_status 去問 recover，那時這張已經被停了（2026-11-20 第六輪檢查）。
        // 伺服器說找不到（404：重開過、或結束太久）才不接，交給 recover。
        if (attempt >= REATTACH_WAITS.length) break;
        await new Promise((r) => setTimeout(r, REATTACH_WAITS[attempt]));
        stream = null;
        const r = await mochi(`/api/gen/attach?job=${encodeURIComponent(job.id)}&since=${seen}`, { headers: { Accept: "text/event-stream" } }).catch(() => null);
        if (r?.status === 404) break;
        if (r?.ok) stream = r;
      }
      // 連線斷了不等於印壞：墨池那邊可能照樣畫完。記成 lost，image_status 會去問墨池（/api/gen/recover）。
      // 以前直接記成 error，之後怎麼問都是失敗，明明圖已經印好了（第五輪 Astra 找到）。
      if (job.state !== "done" && job.state !== "error") Object.assign(job, { state: "lost", error: why });
    } finally {
      settle();
    }
  })();
  return job;
}
// 接回去之前等多久（跟網頁 gen.js 的 REATTACH_WAITS 一樣，加起來約 23 秒，在伺服器留著的 30 秒裡）。
const REATTACH_WAITS = [800, 1500, 2500, 4000, 6000, 8000];

/**
 * 生圖、修圖的種子：ComfyUI 收 0～2^64-1。以前一律 >>> 0 砍成 32 位元，4294967297 送出去變成 1（第五輪 Astra 找到）。
 * JavaScript 數字裝得下的照數字送；更大的用十進位字串送（伺服器 int() 照收），不會被四捨五入。
 * 抽牌引擎的 drawSeed 是另一回事（32 位元），不走這裡。
 */
function imageSeed(v) {
  const s = String(v).trim();
  if (!/^\d{1,20}$/.test(s) || BigInt(s) > 0xffffffffffffffffn) throw new Error("seed 要是 0 到 18446744073709551615 的整數");
  return Number.isSafeInteger(Number(s)) ? Number(s) : s;
}

async function generateImage(args) {
  const raw = String(args.positive ?? "").trim();
  if (!raw) throw new Error("positive 是空的：先用 draw_prompt 抽一組");
  guard(raw);
  const dressed = await withTriggers(raw, args.loras);
  if (dressed.inserted.length) guard(dressed.positive);
  const rating = ratingOf(args, dressed.positive);
  const { positive, added, dropped } = mochiTail(dressed.positive, rating);
  const body = {
    positive: E.escapeForComfy(positive),
    rating,
    width: checkSize(args.width, "width") ?? 1024,
    height: checkSize(args.height, "height") ?? 1024,
    ...(args.seed !== undefined && args.seed !== null && args.seed !== "" ? { seed: imageSeed(args.seed) } : {}),
    ...(args.ckpt ? { ckpt: String(args.ckpt) } : {}),
    ...(dressed.loras ? { loras: dressed.loras } : {}),
    ...(args.era ? { era: String(args.era) } : {}),
  };
  // 工作上留呼叫端的 loras（含 triggers）。修圖沿用時才知道要插哪幾個；送給墨池的那份在 body 裡，已經拿掉 triggers。
  const job = await startJob(body, { positive, rating, width: body.width, height: body.height, ckpt: body.ckpt, loras: Array.isArray(args.loras) ? args.loras : undefined, era: body.era, tidied: tidyNote(added, dropped, dressed.inserted) });
  return waitJob(job, args.wait_seconds);
}

const HIRES_SCALE = { quick: 1.5, deep: 2 };

/**
 * 修臉、Hires：對已經印好的一張再跑一次（墨池成品牆的「修臉」「Hires」同一條路，payload 多一個 hires）。
 * 給 job（這次 MCP 送的那張）就沿用它的提示詞、分級、底模、LoRA；不然要給 image（/api/image?… 或完整網址）和 positive。
 */
async function fixImage(args) {
  const mode = String(args.mode || "");
  if (!["face", "quick", "deep"].includes(mode)) throw new Error("mode 只收 face（修臉）、quick（快速放大）、deep（深度放大）");
  const from = args.job ? jobs.get(String(args.job)) : null;
  if (args.job && !from) throw new Error("找不到這個 job（MCP 重開過？）：改給 image 和 positive");
  if (from && from.state !== "done") throw new Error("那張還沒畫完：先用 image_status 等它");
  let image = String(args.image || from?.image || "");
  if (image.startsWith(BASE)) image = image.slice(BASE.length);
  if (!image.startsWith("/api/image?")) throw new Error("image 要是墨池的圖片網址（/api/image?… 開頭，或 generate_image 回的 imageUrl）");
  const raw = String(args.positive || from?.positive || "").trim();
  if (!raw) throw new Error("要給 positive（那張圖的提示詞）");
  guard(raw);
  // 沒另外給 loras 就沿用那張生圖時的規格（含使用者指定的 triggers）。已在提示詞裡的不重插。
  const loraSpec = Array.isArray(args.loras) ? args.loras : from?.loras;
  const dressed = await withTriggers(raw, loraSpec);
  if (dressed.inserted.length) guard(dressed.positive);
  const scale = mode === "face" ? 1 : Math.max(1.25, Math.min(3, Number(args.scale) || HIRES_SCALE[mode]));
  const rating = E.RATINGS.includes(args.rating) ? args.rating : from?.rating || ratingOf(args, dressed.positive);
  const { positive, added, dropped } = mochiTail(dressed.positive, rating);
  const body = {
    positive: E.escapeForComfy(positive),
    rating,
    ...(from?.width ? { width: from.width, height: from.height } : {}),
    ...(args.seed !== undefined && args.seed !== null && args.seed !== "" ? { seed: imageSeed(args.seed) } : {}),
    ...((args.ckpt || from?.ckpt) ? { ckpt: String(args.ckpt || from.ckpt) } : {}),
    ...(dressed.loras ? { loras: dressed.loras } : {}),
    hires: mode === "face" ? { mode, image } : { mode, scale, image },
  };
  const job = await startJob(body, { positive, rating, ckpt: body.ckpt, loras: loraSpec, fixed: mode, tidied: tidyNote(added, dropped, dressed.inserted) });
  return waitJob(job, args.wait_seconds);
}

/** 你在墨池存的：牌組、自製牌、偏好角色（要開著墨池）。 */
async function myCards({ kind } = {}) {
  const want = kind && kind !== "all" ? [kind] : ["decks", "custom", "characters"];
  const out = {};
  const zhList = (tags, weights = {}) => tags.map((t) => (weights[t] && weights[t] !== 1 ? `${label(t)}×${weights[t]}` : label(t)));
  if (want.includes("decks")) {
    out.decks = (await mine("decks")).map((d) => ({ name: d.name, cards: zhList(d.tags || [], d.weights || {}) }));
  }
  if (want.includes("custom")) {
    out.customCards = (await mine("custom")).map((c) => ({
      tag: "custom:" + c.id,
      name: c.name,
      rating: c.rating,
      cards: (c.members || []).map((m) => (m.w && m.w !== 1 ? `${label(m.tag)}×${m.w}` : label(m.tag))),
      extra: (c.extra || []).map((x) => x.text),
    }));
  }
  if (want.includes("characters")) {
    const all = await mine("chars");
    out.favoriteCharacters = all.filter((t) => lex.byTag.has(t) && !isBanned(t)).map(label);
    const skipped = all.length - out.favoriteCharacters.length;
    if (skipped) out.favoriteCharactersSkipped = `${skipped} 個不在詞庫或是禁用角色，不能用`;
  }
  out.howTo = "draw_prompt／check_cards：deck 填牌組名稱；pins 放 custom:… 或自製牌名稱；favoriteCharacter: true 從偏好角色挑一個。";
  return out;
}

function waitJob(job, seconds) {
  const ms = Math.max(0, Math.min(110, Number(seconds ?? 50))) * 1000;
  if (job.state === "done" || job.state === "error" || !ms) return report(job);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(report(job)), ms);
    job.waiters.push(() => {
      clearTimeout(t);
      resolve(report(job));
    });
  });
}

async function report(job) {
  const out = { job: job.id, state: job.state, progress: Math.round(job.progress * 100) + "%", ...(job.tidied ? { tidied: job.tidied } : {}) };
  if (job.state === "error") return { ...out, error: job.error };
  if (job.state !== "done") return { ...out, next: "還沒畫完：用 image_status 帶這個 job 接著等。" };
  const url = BASE + job.image;
  const result = { ...out, seed: job.seed, imageUrl: url, positive: job.positive, note: "已記進墨池的出圖日誌（作品冊「日誌」，來源寫 AI）。" };
  // 附一張 480 寬的縮圖（墨池的 ?w=480），對話裡直接看得到。原圖看 imageUrl。
  try {
    // 伺服器只有 fmt=webp 時才縮（server.py 的 /api/image）；只帶 w=480 會把整張 PNG 傳過來（第五輪 Astra 找到）。
    const r = await fetch(url + (url.includes("?") ? "&" : "?") + "fmt=webp&w=480");
    if (r.ok) {
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 4_000_000) result._image = { data: buf.toString("base64"), mimeType: (r.headers.get("content-type") || "image/png").split(";")[0] };
    }
  } catch {
    /* 縮圖拿不到就只給網址 */
  }
  return result;
}

async function imageStatus({ job, wait_seconds }) {
  const j = jobs.get(String(job ?? ""));
  if (j?.state === "lost") {
    // 連線中途斷了：問墨池這張後來怎樣（出圖日誌、ComfyUI 的 history／佇列）。
    const q = `job=${encodeURIComponent(j.id)}${j.promptId ? `&prompt_id=${encodeURIComponent(j.promptId)}` : ""}`;
    const d = await mochi(`/api/gen/recover?${q}`).then((r) => r.json()).catch(() => ({}));
    if (d.state === "done" && d.image) Object.assign(j, { state: "done", progress: 1, image: d.image, ...(d.seed !== undefined ? { seed: d.seed } : {}) });
    else if (d.state === "failed") Object.assign(j, { state: "error", error: d.error || "ComfyUI 報錯" });
    else if (d.state === "gone") Object.assign(j, { state: "error", error: "墨池和 ComfyUI 都找不到這張了（可能被取消，或伺服器重開過）" });
    else return { ...(await report(j)), state: "running", note: "跟墨池的連線斷過；墨池那邊還在畫（或一時問不到），等一下再用 image_status 問。" };
    return report(j);
  }
  if (!j) {
    // 這個 MCP 程式重開過：問墨池（出圖日誌、ComfyUI）這張後來怎樣。
    const r = await mochi(`/api/gen/recover?job=${encodeURIComponent(String(job ?? ""))}`);
    const d = await r.json().catch(() => ({}));
    if (d.state === "done" && d.image) return report({ id: job, state: "done", progress: 1, image: d.image, seed: d.seed, positive: "" });
    return { job, state: d.state || "unknown", note: "這張不是這次開的 MCP 送的；墨池那邊的狀態如上。" };
  }
  return waitJob(j, wait_seconds);
}

/**
 * 底模全列（十幾個）；LoRA 常有上千個，不全列：給 lora_query 才找（檔名、標題、分類），最多 30 個，附觸發詞。
 * 底模填 ckpt_name（含子資料夾，墨池生圖認這個）；LoRA 照墨池 LoRA 面板送的格式 {file, folder, strength}。
 */
async function listModels({ lora_query } = {}) {
  const [c, l] = await Promise.all([mochi("/api/checkpoints"), mochi("/api/loras")]);
  const cj = await c.json().catch(() => ({}));
  const lj = await l.json().catch(() => ({}));
  const ckpts = (cj.items || []).map((x) => (typeof x === "string" ? x : x.ckpt_name || x.file)).filter(Boolean);
  const all = Array.isArray(lj.items) ? lj.items : [];
  const q = String(lora_query ?? "").trim().toLowerCase();
  const loras = q
    ? all
        .filter((x) => [x.file, x.name, x.title, x.category, x.folder].some((v) => String(v || "").toLowerCase().includes(q)))
        .slice(0, 30)
        .map((x) => ({ file: x.file, folder: x.folder || "", title: x.title || x.name || "", category: x.category || "", triggers: (x.trainedWords || []).slice(0, 2) }))
    : undefined;
  return {
    checkpoints: ckpts,
    currentCheckpoint: cj.current || null,
    loraCount: all.length,
    ...(lj.counts ? { loraCategories: lj.counts } : {}),
    ...(loras ? { loras } : { loraHint: "LoRA 太多不全列：給 lora_query（檔名、標題或分類的一部分）再查。" }),
    note: "generate_image 的 ckpt 填 checkpoints 裡的字串，不給就用墨池目前的底模。loras 填 [{\"file\": …, \"folder\": …, \"strength\": 0.8}]。強度 > 0 的觸發詞會自動插在人物牌後面（trainedWords 只有一個就用它，多個預設第一個）；該項可加 triggers 指定要哪幾個。提示詞裡已經有的不重複插。",
  };
}

async function recentImages({ limit }) {
  const n = Math.max(1, Math.min(30, Number(limit) || 10));
  const r = await mochi(`/api/genlog?limit=${n}`);
  const d = await r.json().catch(() => ({}));
  const list = d.items || d.entries || d.log || [];
  return {
    images: list.slice(0, n).map((e) => ({
      ok: e.ok !== false,
      from: { mochi: "墨池", fuse: "疊印台", mcp: "AI" }[e.origin] || e.origin || "",
      positive: e.positive,
      seed: e.seed,
      rating: e.rating,
      imageUrl: e.image ? BASE + e.image : null,
      at: e.finishedAt || e.at || e.t,
    })),
  };
}

/* ================= MCP 協定 ================= */

const SECTIONS = ["subject", "feature", "pose", "clothing", "env"];
const strList = { type: "array", items: { type: "string" } };
const drawSchema = {
  pins: { ...strList, description: "一定要有的牌（詞庫 tag，用 search_cards 查到的那一欄原樣填）。可以寫份量 (tag:1.2)；也可以放自製牌（custom:… 或它的名字）" },
  weights: { type: "object", description: "份量 {tag: 0.6～1.5}，例如 {\"smile\": 1.3}；1 是不調" },
  deck: { type: "string", description: "套用你在墨池存的牌組（名稱，見 my_cards）：整組的牌和份量先放進來，pins 再加上去" },
  favoriteCharacter: { type: "boolean", description: "從你在卡冊標的偏好角色挑一個釘上（用 seed 挑，同設定同結果）" },
  bans: { ...strList, description: "不要出現的牌" },
  extra: { ...strList, description: "詞庫沒有、自己寫的英文 Danbooru tag（不經規則檢查，越少越好）" },
  counts: {
    type: "object",
    description: "各段隨機補幾張（不含釘選）。題目明確給 1～2，模糊用預設 feature 5、pose 4、clothing 3、env 4。使用者說不要抽、牌自己挑：四段都給 0，只用 pins。",
    properties: Object.fromEntries(["feature", "pose", "clothing", "env"].map((s) => [s, { type: "integer", minimum: 0, maximum: 10 }])),
  },
  focus: { type: "object", description: "張數比格子少時優先補哪幾格，例如 {\"pose\":[\"face\",\"camera\"]}。格子名見 mochi_guide。" },
  heats: { type: "array", items: { type: "string", enum: E.HEAT_CELLS }, description: "要亮的姿勢尺度格：activity 活動、tease 誘惑、flash 走光、sex 性愛。照傳的亮、其餘熄。沒給尺度也沒給分級＝全年齡、只亮活動格" },
  rating: { type: "string", enum: E.RATINGS, description: "分級：general 全年齡、sensitive 敏感、explicit 色情。只給尺度時照尺度推（有性愛、走光就是色情）" },
  eras: { type: "array", items: { type: "string", enum: E.ERAS } },
  girl: { type: "boolean", description: "有女性（預設 true）" },
  boy: { type: "boolean", description: "有男性（預設 false）" },
  people: { type: "boolean", description: "設 false：沒釘人數時不自動補 1girl" },
  sceneMode: { type: "string", enum: E.SCENE_MODES },
  width: { type: "integer" },
  height: { type: "integer" },
};

// 生圖、修圖共用。以前寫在 drawSchema 上，修圖的 loras 會變成 undefined、說明整個消失。
const loraSchema = {
  type: "array",
  description: "list_models 查到的 LoRA。強度 > 0 的觸發詞會自動插在人物牌後面（trainedWords 只有一個就用它，多個預設第一個）；提示詞裡已經有的不重複插",
  items: {
    type: "object",
    properties: {
      file: { type: "string" },
      folder: { type: "string" },
      strength: { type: "number" },
      triggers: { type: "array", items: { type: "string" }, description: "指定要用的觸發詞（這個 LoRA 的 trainedWords 裡的）。不給就照上面的預設" },
    },
    required: ["file"],
  },
};

const TOOLS = [
  {
    name: "mochi_guide",
    description: "墨池的架構說明：五段、子分類、尺度、分級、時代、互斥與附帶規則、建議流程。第一次用先讀這個。",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    run: () => ({ text: guide() }),
  },
  {
    name: "search_cards",
    description: "用中文或英文查墨池詞庫的牌（跟字盒同一套，一次可以查好幾個關鍵字）。連寫的中文會拆開，英文複數會猜；猜的、或沒有一張同時都有的，結果最前面有一行說明。回 tag、中文、段與子分類、尺度、時代、性別限制。",
    inputSchema: {
      type: "object",
      properties: {
        queries: { ...strList, description: "關鍵字，例如 [\"公園\",\"棒球\",\"成熟女性\"]" },
        section: { type: "string", enum: SECTIONS, description: "只找這一段（選填）" },
        limit: { type: "integer", minimum: 1, maximum: 20 },
      },
      required: ["queries"],
    },
    annotations: { readOnlyHint: true },
    run: searchCards,
  },
  {
    name: "explain_card",
    description: "解釋一張牌：跟哪些牌互斥、會附帶什麼、誰會帶出它、在哪些姿勢尺度格／時代／性別才會出現。",
    inputSchema: { type: "object", properties: { tag: { type: "string" } }, required: ["tag"] },
    annotations: { readOnlyHint: true },
    run: explainCard,
  },
  {
    name: "check_cards",
    description: "檢查一組牌放在一起會怎樣：哪些互斥被換掉、哪些被尺度／分級／時代／情境擋掉（附原因）、會自動帶出哪些牌。",
    inputSchema: {
      type: "object",
      properties: { tags: { ...strList, description: "要放在一起的牌（可以寫份量、放自製牌）" }, deck: drawSchema.deck, heats: drawSchema.heats, rating: drawSchema.rating, eras: drawSchema.eras, girl: drawSchema.girl, boy: drawSchema.boy },
    },
    annotations: { readOnlyHint: true },
    run: checkCards,
  },
  {
    name: "draw_prompt",
    description: "照墨池的規則抽正向提示詞（跟網頁同一套引擎）。回 positive、每張牌的來源，以及 shownHeat（成品實際的姿勢尺度，沒有就是 null）。不會生圖。",
    inputSchema: {
      type: "object",
      properties: { ...drawSchema, seed: { type: "integer", description: "抽牌用的種子（同一組設定＋種子抽出一樣的結果）" }, n: { type: "integer", minimum: 1, maximum: 4, description: "抽幾組" } },
    },
    annotations: { readOnlyHint: true },
    run: drawPrompt,
  },
  {
    name: "generate_image",
    description: "把正向提示詞送去墨池生圖（經墨池的生圖排程到 ComfyUI，跟網頁排同一個隊，記進作品冊的日誌）。送出前照墨池的結尾補齊：這個分級的分級字、品質字（masterpiece…）；補了什麼寫在 tidied。要開著墨池和 ComfyUI。最多等 wait_seconds 秒，畫完回縮圖和網址；沒畫完回 job，用 image_status 接著等。",
    inputSchema: {
      type: "object",
      properties: {
        positive: { type: "string", description: "draw_prompt 回的 positive（或改過的）。墨池會補齊分級字、品質字，不用自己寫" },
        rating: { type: "string", enum: E.RATINGS, description: "分級（決定負向提示詞）。不給就看 positive 尾巴的 general／sensitive／explicit" },
        width: { type: "integer", description: "常用尺寸（跟墨池的選單同一份）：直 1024×1344（推薦，通用人物）、896×1344（推薦，全身立繪）、832×1216（省 VRAM）、960×1280、1024×1536；橫 1152×896（雙人）、1216×832（多人場景）、1344×768（寬幅風景）；方 1024×1024" },
        height: { type: "integer" },
        seed: { type: ["integer", "string"], description: "生圖種子 0～18446744073709551615（同提示詞＋同種子＝同構圖）；不給就隨機。超過 9007199254740991 的請用字串給，數字會被四捨五入" },
        ckpt: { type: "string", description: "底模檔名（list_models 查）；不給用墨池預設" },
        loras: loraSchema,
        era: { type: "string", enum: E.ERAS, description: "記進日誌用（作品冊照這張再印時帶回時代）" },
        wait_seconds: { type: "integer", minimum: 0, maximum: 110, description: "最多等幾秒（預設 50）" },
      },
      required: ["positive"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    run: generateImage,
  },
  {
    name: "fix_image",
    description: "對印好的圖再跑一次：face 修臉（原尺寸）、quick 快速放大（預設 1.5 倍，構圖不動）、deep 深度放大（放大模型＋輕重畫，預設 2 倍）。跟墨池成品牆的修臉、Hires 同一條路，結果也記進日誌。",
    inputSchema: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["face", "quick", "deep"] },
        job: { type: "string", description: "generate_image 回的 job：沿用那張的提示詞、分級、底模、LoRA" },
        image: { type: "string", description: "沒有 job 時：墨池的圖片網址（imageUrl 或 /api/image?…）" },
        positive: { type: "string", description: "沒有 job 時要給：那張圖的提示詞" },
        scale: { type: "number", minimum: 1.25, maximum: 3, description: "放大倍數（face 不用）" },
        rating: drawSchema.rating,
        seed: { type: ["integer", "string"], description: "生圖種子（大的用字串給）" },
        loras: loraSchema,
        wait_seconds: { type: "integer", minimum: 0, maximum: 110, description: "最多等幾秒（預設 50）" },
      },
      required: ["mode"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    run: fixImage,
  },
  {
    name: "my_cards",
    description: "你在墨池存的：牌組、自製牌、卡冊標的偏好角色（要開著墨池）。抽牌時可以用 deck、custom:…、favoriteCharacter 套用。",
    inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["all", "decks", "custom", "characters"] } } },
    annotations: { readOnlyHint: true },
    run: myCards,
  },
  {
    name: "image_status",
    description: "接著等 generate_image 還沒畫完的那張。",
    inputSchema: { type: "object", properties: { job: { type: "string" }, wait_seconds: { type: "integer", minimum: 0, maximum: 110 } }, required: ["job"] },
    annotations: { readOnlyHint: true },
    run: imageStatus,
  },
  {
    name: "list_models",
    description: "列出墨池看得到的底模（checkpoint）；LoRA 給 lora_query 才找（附觸發詞）。",
    inputSchema: { type: "object", properties: { lora_query: { type: "string", description: "LoRA 的檔名、標題或分類的一部分" } } },
    annotations: { readOnlyHint: true },
    run: listModels,
  },
  {
    name: "recent_images",
    description: "墨池最近印的圖（出圖日誌）：提示詞、種子、網址、從哪裡送的。",
    inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 30 } } },
    annotations: { readOnlyHint: true },
    run: recentImages,
  },
];

const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
const log = (...a) => process.stderr.write(a.join(" ") + "\n");

async function callTool(name, args) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { content: [{ type: "text", text: `沒有這個工具：${name}` }], isError: true };
  try {
    const out = await tool.run(args || {});
    if (typeof out?.text === "string" && Object.keys(out).length === 1) return { content: [{ type: "text", text: out.text }] };
    const { _image, ...rest } = out || {};
    // 不加縮排：AI 讀得懂，字數少一半。
    const content = [{ type: "text", text: JSON.stringify(rest) }];
    if (_image) content.push({ type: "image", data: _image.data, mimeType: _image.mimeType });
    return { content };
  } catch (err) {
    return { content: [{ type: "text", text: String(err?.message || err) }], isError: true };
  }
}

async function handle(msg) {
  const { id, method, params } = msg;
  const reply = (result) => id !== undefined && send({ jsonrpc: "2.0", id, result });
  const fail = (code, message) => id !== undefined && send({ jsonrpc: "2.0", id, error: { code, message } });
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: params?.protocolVersion || "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "mochi", title: "墨池 Mochi", version: VERSION },
        instructions: "墨池的詞庫與抽牌規則（Danbooru tag → Illustrious 提示詞），可以經墨池生圖。先讀 mochi_guide。不畫未成年。",
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS.map(({ run, ...t }) => t) });
    case "tools/call":
      return reply(await callTool(params?.name, params?.arguments));
    default:
      if (typeof method === "string" && method.startsWith("notifications/")) return;
      return fail(-32601, `不支援 ${method}`);
  }
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "不是 JSON" } });
      continue;
    }
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
      send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "請求必須是 JSON 物件" } });
      continue;
    }
    handle(msg).catch((err) => {
      log("mochi-mcp:", err?.stack || err);
      if (msg?.id !== undefined) send({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: String(err?.message || err) } });
    });
  }
});
process.stdin.on("end", () => process.exit(0));
log(`mochi-mcp ${VERSION}：詞庫 ${items.length} 張牌，墨池 ${BASE}`);
