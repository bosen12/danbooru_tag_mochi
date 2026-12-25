/**
 * 字盒搜尋的純函式（墨池網頁、iPhone 抽牌橋、MCP 共用）。
 * 不碰 DOM：MCP 在 Node 裡載這支，cards.js 再轉出口給畫面用。
 * 比對前都換成同一種寫法（searchKey）：小寫、底線當空白、繁體換成簡體。
 * 空白分開＝每一段都要有。2026-10-21 實測 60 個常見說法：簡體、底線、兩個條件全部 0 張；
 * 完全相符的那張常常不在第一（按 Enter 放錯牌）。
 */
import { toSimplified } from "./t2s.js";
import { SEARCH_WORDS, SERIES_ALIASES } from "./search-words.js";
import { ENGLISH_ALIASES, ENGLISH_NEAR } from "./english-names.js";

// 異體字：兩邊都通用的寫法換成同一個（瑜「珈」／瑜「伽」、「瀏」海／「劉」海）。
// 簡體打「着」「链」（穿着、项链）：詞庫寫「著」「鍊」，轉簡體是「著」「炼」，對不上。
const variants = (s) => s.replace(/珈/g, "伽").replace(/浏海/g, "刘海").replace(/著/g, "着").replace(/炼/g, "链");
// 全形英數（中文輸入法切到全形打出「ｒｅｄ　ｈａｉｒ」）先換回半形：NFKC，兩邊都換，比對不受影響。
export const searchKey = (s) => variants(toSimplified(String(s ?? "").normalize("NFKC").toLowerCase().replace(/_/g, " "))).replace(/\s+/g, " ").trim();

/** 一段已經 searchKey 過的長字（作品冊、日誌的名字＋提示詞＋牌名）裡，q 的每一段都有（空白分開；簡體、底線照樣對）。 */
export function hasTerms(key, q) {
  const terms = searchKey(q).split(" ").filter(Boolean);
  return terms.length > 0 && terms.every((t) => key.includes(t));
}

const keyCache = new WeakMap();
function keysOf(c) {
  let k = keyCache.get(c);
  if (!k) {
    // 角色牌另外對作品：打「航海王」「one piece」就列出那部作品的角色。
    // 作品的其他叫法（海賊王、崩鐵…，search-words.js SERIES_ALIASES）也算。
    const series = c.item?.series || "";
    k = { zh: searchKey(c.zh), tag: searchKey(c.tag), raw: c.tag, extra: c.suit === "chara" ? searchKey(`${c.groupZh || ""} ${series} ${(SERIES_ALIASES[series] || []).join(" ")}`) : "" };
    keyCache.set(c, k);
  }
  return k;
}

/**
 * 閒下來先把搜尋鍵算好（簡繁轉換、小寫、底線）：第一次打字不必當場算整本（電腦約 25ms，手機降速 4 倍 0.1 秒）。
 * 從 from 開始算，算到 deadline（requestIdleCallback 給的）快用完就停；回傳下次從哪裡接著算（算完回 -1）。
 */
export function warmSearchKeys(cards, from = 0, deadline = null) {
  for (let i = from; i < cards.length; i++) {
    keysOf(cards[i]);
    if (i % 200 === 199 && deadline && deadline.timeRemaining() < 3) return i + 1;
  }
  return -1;
}

let lastQ = null;
let lastTerms = [];
function termsOf(q) {
  if (q !== lastQ) {
    lastQ = q;
    lastTerms = searchKey(q).split(" ").filter(Boolean);
  }
  return lastTerms;
}

// 同義詞（search-words.js）：打的某一段等於鍵，就帶出那幾張（「胖」→ 豐滿、「夕陽」→ 日落）。
const WORDS = new Map([
  ...[...ENGLISH_ALIASES].map(([w, tag]) => [searchKey(w), [tag]]),
  ...Object.entries({ ...ENGLISH_NEAR, ...SEARCH_WORDS }).map(([w, tags]) => [searchKey(w), tags]),
]);
const wordAt = (k, t) => WORDS.get(t)?.indexOf(k.raw) ?? -1;

const HAN = /[㐀-鿿]/;
/**
 * 中文說法的字依序都在牌名裡、中間最多隔兩個字（2026-12-01 專案主：打「遮臉」找不到「遮住臉」；
 * 「掀衣」→ 掀起衣服、「拉裙」→ 拉下裙子、「拿刀」→ 拿著小刀）。只給二到四個中文字的說法：一個字什麼都對得上，太長的照原本的拆詞。
 * 排在連在一起的後面（matchRank 4.2）。
 */
const shortHan = /^[㐀-鿿]{2,4}$/u;
function gapHit(zh, q) {
  if (!shortHan.test(q) || !zh.includes(q[0])) return false;
  // 「的、著、在」不算隔開的字：「抓自己的胸」對「抓胸」只隔兩個字。
  const z = [...zh].filter((ch) => !SKIP.has(ch));
  for (let start = 0; start < z.length; start++) {
    if (z[start] !== q[0]) continue;
    let i = 1;
    let last = start;
    for (let j = start + 1; j < z.length && i < q.length; j++) {
      if (j - last - 1 > 2) break;
      if (z[j] === q[i]) {
        last = j;
        i++;
      }
    }
    if (i === q.length) return true;
  }
  return false;
}
const directHit = (k, t) => k.zh.includes(t) || k.tag.includes(t) || (!!k.extra && k.extra.includes(t)) || wordAt(k, t) >= 0 || gapHit(k.zh, t);
/**
 * 同一個意思、牌名用另一個字寫的（2026-12-01 專案主：打「抓奶」要找到各種抓胸）：
 * 打的字裡有「奶」，另外把它換成「胸」「乳」再比一次（抓奶 → 抓胸、抓乳；吸奶 → 吸乳；奶頭 → 乳頭）。鍵、值都是簡體。
 */
const noAlts = [];
function altTerms(t) {
  if (!t.includes("奶")) return noAlts;
  return [t.replaceAll("奶", "胸"), t.replaceAll("奶", "乳")];
}
const hits = (k, t) => directHit(k, t) || altTerms(t).some((a) => directHit(k, a));
// 連在一起的中文中間可以略過的零碎（穿著、在海邊的）。著的簡體是着，兩種都認。
const SKIP = new Set(["的", "著", "着", "在"]);

// 拆詞用的詞典：同義詞鍵＋牌的中文名（至少兩個字；一個字的「雨」「人」什麼句子都吃得下，留給猜）。
const nameDict = new Set();
let maxName = 2;
let namesReady = false;
function addName(zh) {
  const k = searchKey(zh).replace(/ /g, "");
  const n = [...k].length;
  if (n < 2) return;
  nameDict.add(k);
  if (n > maxName) maxName = n;
}
for (const w of Object.keys(SEARCH_WORDS)) addName(w);

/** buildLibrary 建完整本詞庫後叫一次。只從當次搜尋的 pool 學的話，花色篩過就拆不出被收起來的詞。 */
export function indexSearchNames(cards) {
  for (const c of cards || []) if (c?.zh) addName(c.zh);
  namesReady = true;
}

export function cardMatches(c, q) {
  if (!q) return true;
  const terms = termsOf(q);
  if (!terms.length) return true;
  const k = keysOf(c);
  // 英文的牌名本身就有空白（red hair）：整句先比一次，比不到才拆開每一段都要有。
  return (terms.length > 1 && hits(k, terms.join(" "))) || terms.every((t) => hits(k, t));
}

/**
 * 跟搜尋字有多接近（小的排前面）：完全相符 → 開頭相符 → 英文某個字的開頭 → 中文名裡有 → tag 裡有 → 同義詞（照表上的順序）→ 作品名。
 * 搜「和服」第一張是和服，不是「和服敞開」。
 */
export function matchRank(c, q) {
  return rankBy(keysOf(c), termsOf(q).join(" "));
}

function rankBy(k, qk) {
  if (!qk) return 0;
  if (k.zh === qk || k.tag === qk) return 0;
  const w = wordAt(k, qk);
  // 打的剛好是兩個字以上的同義詞：表上第一張（最像的那張）排在牌名開頭相符的前面
  // （2026-12-01 走查：「女僕裝」第一張是「女僕裝扮（原作非女僕）」、「沙灘」是沙灘排球、「半身」是半身人）。
  // 一個字的（胖、肥）意思太廣，照原本：牌名直接有的字排在同義詞前面（過胖在豐滿前面）。
  if (w === 0 && [...qk].length >= 2) return 0.5;
  if (k.zh.startsWith(qk) || k.tag.startsWith(qk)) return 1;
  if (k.tag.includes(" " + qk) || k.tag.includes("(" + qk)) return 2;
  if (k.zh.includes(qk)) return 3;
  if (k.tag.includes(qk)) return 4;
  if (gapHit(k.zh, qk)) return 4.2;
  if (w >= 0) return 4.5 + w / 1000;
  // 換字（奶 → 胸、乳）才對上的：照換過的那種排，同一級裡排在直接對上的後面。
  let best = 5;
  for (const alt of altTerms(qk)) best = Math.min(best, rankBy(k, alt) + 0.05);
  return best;
}

function rankList(list, qk) {
  return list.map((c, i) => [c, rankBy(keysOf(c), qk), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((x) => x[0]);
}

/**
 * 牌名裡沒有這個字、只靠同義詞對上（MCP 要標「同義詞」）。
 * 猜的結果（「下雨」對到「雨」）不算：中文名並沒有包含整句。
 */
export function isSynonymOnly(card, terms) {
  const k = keysOf(card);
  const keyed = (terms || []).map((t) => searchKey(t)).filter(Boolean);
  if (!keyed.length) return false;
  const name = (s) => k.zh.includes(s) || k.tag.includes(s) || (!!k.extra && k.extra.includes(s));
  if (keyed.some(name)) return false;
  return keyed.some((s) => wordAt(k, s) >= 0);
}

/**
 * 找不到的時候猜：牌名的字依序都出現在打的字裡（打「紅頭髮」→ 紅髮、「下雨」→ 雨）。
 * 牌名至少要佔打的字的一半，不然「的」「人」這種一個字的牌什麼都對得上。長的排前面。
 */
function guessCards(pool, q, limit = 8) {
  const qk = termsOf(q).join("");
  if ([...qk].length < 2) return [];
  const chars = [...qk];
  const within = (name) => {
    let i = 0;
    for (const ch of chars) if (ch === name[i]) i++;
    return i === name.length;
  };
  const out = [];
  for (const c of pool) {
    const name = [...keysOf(c).zh.replace(/ /g, "")];
    if (!name.length || name.length * 2 < chars.length || name.length >= chars.length) continue;
    if (within(name)) out.push({ c, n: name.length });
  }
  return out.sort((a, b) => b.n - a.n).slice(0, limit).map((x) => x.c);
}

/** 沒有空白的中文，最長優先拆成詞典裡的詞。拆不出兩段以上就回 null，呼叫端改走猜。 */
function segmentChinese(q) {
  const raw = [...String(q ?? "").trim()];
  if (raw.length < 2 || raw.some((ch) => /\s/.test(ch))) return null;
  // 整句先轉再拆（「浏海」是兩個字一起換）。字數不變，下面照位置切原字。
  const simp = [...variants(toSimplified(raw.join("").toLowerCase()))];
  if (simp.length !== raw.length) return null;
  if (!simp.some((ch) => HAN.test(ch)) || simp.some((ch) => /[a-z0-9]/i.test(ch))) return null;
  const parts = [];
  let i = 0;
  while (i < simp.length) {
    let best = 0;
    const room = Math.min(maxName, simp.length - i);
    for (let len = room; len >= 2; len--) {
      if (nameDict.has(simp.slice(i, i + len).join(""))) {
        best = len;
        break;
      }
    }
    if (best) {
      parts.push(raw.slice(i, i + best).join(""));
      i += best;
      continue;
    }
    if (SKIP.has(simp[i]) || SKIP.has(raw[i])) {
      i++;
      continue;
    }
    return null;
  }
  return parts.length >= 2 ? parts : null;
}

// 分別找只給中文：英文拆開來每個字都太常見（red hair long 會冒出一百多張紅血球、小紅帽）。
function anyList(pool, rawTerms) {
  const seen = new Set();
  const any = [];
  for (const raw of rawTerms) {
    const t = searchKey(raw);
    if (!t) continue;
    const one = rankList(pool.filter((c) => !seen.has(c) && hits(keysOf(c), t)), t);
    for (const c of one) {
      seen.add(c);
      any.push(c);
    }
  }
  return any;
}

// guess 時英文複數改回單數再找一次（baseball bats → baseball bat、butterflies → butterfly）。
// glasses 這種本來就對得到的走不到這裡。比對是「包含」，所以 races 削成 rac 也對得到 race；
// 只有 -ies 要換回 y（strawberries 削成 strawberri 什麼都對不到）。
function stemEn(word) {
  if (HAN.test(word) || word.length < 4) return word;
  if (word.endsWith("ies") && word.length > 4) return word.slice(0, -3) + "y";
  if (word.endsWith("es")) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

function searchInner(pool, q, allowStem) {
  const typed = String(q ?? "").trim().split(/\s+/).filter(Boolean);
  const terms = termsOf(q);
  if (!terms.length) return { list: pool, mode: "all", terms: [] };
  const all = pool.filter((c) => cardMatches(c, q));
  if (all.length) return { list: rankList(all, terms.join(" ")), mode: "all", terms: typed };
  // 使用者常把兩個詞黏在一起打（海邊夕陽、白髮微笑）。有空白的維持原來的切法。
  if (terms.length === 1 && HAN.test(terms[0])) {
    const seg = segmentChinese(q);
    if (seg) {
      const any = anyList(pool, seg);
      if (any.length) return { list: any, mode: "any", terms: seg };
    }
  }
  if (terms.length > 1 && terms.every((t) => HAN.test(t))) {
    const any = anyList(pool, typed);
    if (any.length) return { list: any, mode: "any", terms: typed };
  }
  if (allowStem) {
    const stemmed = terms.map(stemEn);
    if (stemmed.some((t, i) => t !== terms[i] && t.length >= 2)) {
      const again = searchInner(pool, stemmed.join(" "), false);
      if (again.list.length) return { list: again.list, mode: "guess", terms: typed };
    }
  }
  const guess = guessCards(pool, q);
  if (guess.length) return { list: guess, mode: "guess", terms: typed };
  // 打的比牌名長一點（「脫衣服」→ 牌叫「正在脫衣」「半脫衣」）：照較短的片段再找，先試最長、靠前的。
  for (const alt of shorterTerms(q)) {
    const near = pool.filter((c) => cardMatches(c, alt));
    if (!near.length) continue;
    let list = rankList(near, termsOf(alt).join(" "));
    // 對到原本越多個字的排越前面（fur trimmed white coat 退到 fur trimmed 時，fur-trimmed coat 排第一）。
    const all = termsOf(q);
    if (all.length > 1) {
      const score = (c) => all.filter((t) => hits(keysOf(c), t)).length;
      list = list.map((c, i) => [c, score(c), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(([c]) => c);
    }
    return { list, mode: "near", terms: typed, near: alt };
  }
  return { list: [], mode: "none", terms: typed };
}

/**
 * 整句沒有時依序再試的較短片段：三個字以上、沒有空白的中日文說法；或三個字以上的英文說法（只拆到兩個字為止）。
 * 從長到短、同長度從開頭往後（「脫衣服」→「脫衣」→「衣服」），最多 12 個，不要把整盒搜一輪又一輪。
 */
export function shorterTerms(query) {
  const q = String(query ?? "").trim();
  // 英文：三個字以上的說法照連續的幾個字由長到短再找（fur trimmed white coat → fur trimmed white → … → fur trimmed），
  // 最短兩個字。不拆成單一個字：red、long 這種字一拆就冒出上百張不相干的牌。
  if (!/[぀-ヿ㐀-鿿]/.test(q)) {
    const words = q.toLowerCase().split(/[\s_]+/).filter(Boolean);
    const out = [];
    for (let len = words.length - 1; len >= 2 && out.length < 12; len--) {
      for (let at = 0; at + len <= words.length && out.length < 12; at++) {
        const s = words.slice(at, at + len).join(" ");
        if (!out.includes(s)) out.push(s);
      }
    }
    return out;
  }
  if (/\s/.test(q) || /[a-z0-9]/i.test(q)) return [];
  const chars = [...q];
  const out = [];
  for (let len = chars.length - 1; len >= 2 && out.length < 12; len--) {
    for (let at = 0; at + len <= chars.length && out.length < 12; at++) {
      const s = chars.slice(at, at + len).join("");
      if (!out.includes(s) && !SKIP.has(s)) out.push(s);
    }
  }
  return out;
}

/**
 * 篩過花色、分級…之後的 pool 裡搜 q：回 { list, mode, terms }。
 *   all：每一段都有的（照 matchRank 排）。
 *   any：沒有一張同時都有。空白分開的各段，或連寫的中文拆出來的段，照段的順序排。terms 是拆出來的段（照打的字，不是簡體）。
 *   guess：都找不到，猜的（含英文複數去掉 s／es 再找）。
 *   near：猜也沒有，照較短的片段找到的（「脫衣服」→「脫衣」），near 是用到的那段。none：真的沒有。
 */
export function searchCards(pool, q) {
  if (!namesReady) indexSearchNames(pool);
  return searchInner(pool, q, true);
}

/** 牌格上面那一行。any 用拆出來的段，不是再照空白切（連寫的「海邊夕陽」沒有空白）。 */
export function searchNoteText(res, q) {
  if (res?.mode === "any") {
    const terms = res.terms?.length ? res.terms : String(q ?? "").trim().split(/\s+/).filter(Boolean);
    return `沒有一張同時有「${terms.join("」「")}」，分別找到這些`;
  }
  if (res?.mode === "guess") return `找不到「${String(q ?? "").trim()}」，你是不是要找這幾張？`;
  if (res?.mode === "near") return `找不到「${String(q ?? "").trim()}」，照「${res.near}」找到這些`;
  return "";
}
