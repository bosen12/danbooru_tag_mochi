/**
 * 牌系：卡片詳情「攤開」成一張關係圖（字盒 app.js、卡冊 book.js 共用；用到才 import）。
 *
 * 中間是這張牌，四周四個方位：
 *   上位＝它帶出的、它是一種的（附帶、綁定、親戚）；下位＝帶出它的、是它的一種的；
 *   左＝同格互斥；右＝Danbooru 常一起標、規則沒寫的。
 * 規則（附帶、互斥）直接用 engine.js 算，跟抽牌一模一樣；Danbooru 數字一次問一張（伺服器 /api/tag-links，
 * 資料是 web/tag_links.json，tagmap/ 獨立頁用同一份）。
 *
 * 跟獨立的牌系頁（tagmap/）不同的地方：它知道你的池子。
 *   - 池子裡的牌蓋章；放進來會擠掉池子裡哪張，牌上直接標紅；
 *   - 每張牌有「＋」，邊逛邊收，底下的托盤即時顯示池子；
 *   - 滑過一張：放進現在的池子會帶出哪些、擠掉哪些。
 * 顯示的過濾跟「相關的牌」同一套（ctx：hardban、禁用角色、分級、廢字簍、自製牌、詞庫裡沒有的）。
 * 只讀：不打生圖的 API，抽一次判斷「一起釘會不會寫出」是在瀏覽器裡用引擎算的。
 */
import { mutexSiblings, applyPin, drawOne, defaultSettings, sanitizeSettings, mulberry32, HEATS } from "./engine.js";
import { cardNode, setCardFlag, ERA_ZH } from "./cards.js";
import { el, holdOverlay, isTopOverlay } from "./ui.js";
import { lockScroll, unlockScroll } from "./scroll-lock.js";
import { reducedMotion, dropAnimated } from "./motion.js";
import { t, english } from "./i18n.js";
import { normTag } from "./related.js";

const NS = "http://www.w3.org/2000/svg";
const EASE = "cubic-bezier(.16,.84,.24,1)";

export const SECTORS = {
  up: { label: "上位 · 它帶出的、它是一種的", from: -135, to: -45, cap: 10 },
  down: { label: "下位 · 帶出它的、是它的一種的", from: 45, to: 135, cap: 12 },
  mutex: { label: "同格互斥", side: -1, cap: 24 },
  cos: { label: "Danbooru 常一起標", side: 1, cap: 24 },
};
const ORDER = ["up", "down", "mutex", "cos"];

const REL_TEXT = {
  implies: "附帶",
  bind: "綁定",
  kin: "親戚",
  mutex: "同格互斥",
  cos: "Danbooru 常一起標（規則沒寫）",
};

/* ---------- 資料 ---------- */

const linkCache = new Map();
let postsJob = null;

/** 一張牌的 Danbooru 數字：Map(對方 → {cos, ab: P(對方|這張), ba: P(這張|對方)})，×1000。讀不到：空的 Map（不記快取）。 */
export function loadTagLinks(tag, fetchImpl = globalThis.fetch) {
  const key = normTag(tag);
  if (linkCache.has(key)) return linkCache.get(key);
  const job = (async () => {
    try {
      const res = await fetchImpl(`/api/tag-links?${new URLSearchParams({ tag: key })}`, { cache: "no-store" });
      const data = res?.ok ? await res.json() : null;
      const map = new Map();
      for (const row of Array.isArray(data?.links) ? data.links : []) {
        if (Array.isArray(row) && row.length >= 4 && typeof row[0] === "string") map.set(row[0], { cos: Number(row[1]) || 0, ab: Number(row[2]) || 0, ba: Number(row[3]) || 0 });
      }
      if (!data) linkCache.delete(key);
      return { posts: Number.isFinite(data?.posts) ? data.posts : -1, links: map };
    } catch {
      linkCache.delete(key);
      return { posts: -1, links: new Map() };
    }
  })();
  linkCache.set(key, job);
  return job;
}

/** 每張牌的 Danbooru 圖數（排下位、互斥用）。整份一次，這頁只問一次。 */
export function loadTagPosts(fetchImpl = globalThis.fetch) {
  if (postsJob) return postsJob;
  postsJob = (async () => {
    try {
      const res = await fetchImpl("/api/tag-links?posts=1");
      const data = res?.ok ? await res.json() : null;
      if (!data?.posts) throw new Error("no posts");
      return new Map(Object.entries(data.posts));
    } catch {
      postsJob = null;
      return new Map();
    }
  })();
  return postsJob;
}

/* ---------- 規則 ---------- */

const ruleIndexes = new WeakMap();
/** 整本詞庫的附帶／綁定／親戚，兩端都查得到（同一對牌可以同時是 bind 和 implies）。照詞庫物件記住。 */
export function ruleIndex(lex) {
  let idx = ruleIndexes.get(lex);
  if (idx) return idx;
  const up = new Map(), down = new Map();
  const append = (index, tag, edge) => {
    if (!index.has(tag)) index.set(tag, []);
    index.get(tag).push(edge);
  };
  for (const item of lex.byTag.values()) {
    const targets = new Map();
    for (const rel of ["implies", "bind", "kin"]) {
      for (const target of item[rel] || []) {
        if (target === item.tag || !lex.byTag.has(target)) continue;
        if (!targets.has(target)) {
          const edge = { source: item.tag, target, types: [] };
          targets.set(target, edge);
          append(up, item.tag, edge);
          append(down, target, edge);
        }
        const types = targets.get(target).types;
        if (!types.includes(rel)) types.push(rel);
      }
    }
  }
  idx = { up, down, chains: new Map() };
  ruleIndexes.set(lex, idx);
  return idx;
}

/** 這張一路帶出的牌（implies、bind 走到底，不含親戚）。 */
function chainOf(lex, tag) {
  const { chains } = ruleIndex(lex);
  if (chains.has(tag)) return chains.get(tag);
  const out = new Set();
  const q = [tag];
  while (q.length) {
    const it = lex.byTag.get(q.pop());
    for (const d of [...(it?.implies || []), ...(it?.bind || [])]) if (!out.has(d)) { out.add(d); q.push(d); }
  }
  chains.set(tag, out);
  return out;
}

/** a、b 在同一條附帶鏈上（隔幾代都算）就回那條路，例如 ["pom pom beanie", "beanie", "hat"]。 */
export function lineage(lex, a, b) {
  const path = (from, to) => {
    const prev = new Map([[from, null]]);
    const q = [from];
    while (q.length) {
      const x = q.shift();
      if (x === to) {
        const out = [];
        for (let y = to; y != null; y = prev.get(y)) out.unshift(y);
        return out;
      }
      const it = lex.byTag.get(x);
      for (const d of [...(it?.implies || []), ...(it?.bind || [])]) if (!prev.has(d)) { prev.set(d, x); q.push(d); }
    }
    return null;
  };
  return path(a, b) || path(b, a);
}

/**
 * 中間這張的四個方位：{up, down, mutex, cos}，每項 [{tag, rel, rule?}]。看不到的牌（visible 回 false）不列。
 * 互斥：隔代的（同一條附帶鏈）固定在最前，其餘照 cos —— 兩邊都常一起標才高，「規則說互斥、Danbooru 卻常一起出現」的浮上來。
 * 下位：親戚排在附帶後面，同一種照 Danbooru 圖數。
 */
export function relationsOf(lex, tag, { visible, links = new Map(), posts = new Map() }) {
  const idx = ruleIndex(lex);
  const seen = new Set([tag]);
  const postsOf = (x) => posts.get(x) ?? -1;
  const neighbors = (edges, endpoint) => {
    const out = [];
    for (const rule of edges || []) {
      const other = rule[endpoint];
      if (seen.has(other) || !visible(other)) continue;
      seen.add(other);
      out.push({ tag: other, rel: rule.types[0], rule });
    }
    return out;
  };
  const up = neighbors(idx.up.get(tag), "target");
  const downEdges = [...(idx.down.get(tag) || [])].sort(
    (a, b) => Number(a.types[0] === "kin") - Number(b.types[0] === "kin") || postsOf(b.source) - postsOf(a.source) || (a.source < b.source ? -1 : 1)
  );
  const down = neighbors(downEdges, "source");
  const mx = mutexSiblings(lex, tag).filter((x) => visible(x) && !seen.has(x));
  const gen = new Set(mx.filter((x) => lineage(lex, tag, x)));
  const cosOf = (x) => links.get(x)?.cos ?? -1;
  mx.sort((a, b) => gen.has(b) - gen.has(a) || cosOf(b) - cosOf(a) || postsOf(b) - postsOf(a));
  const mutex = mx.map((x) => (seen.add(x), { tag: x, rel: "mutex" }));
  const cos = [...links.entries()]
    .filter(([x]) => !seen.has(x) && lex.byTag.has(x) && visible(x))
    .sort((a, b) => b[1].cos - a[1].cos)
    .map(([x]) => (seen.add(x), { tag: x, rel: "cos" }));
  return { up, down, mutex, cos };
}

/**
 * 把 tag 放進現在的池子會怎樣（跟放牌同一個 applyPin）：
 *   {inPool} 已經在池裡；{kept, dropped: 池裡被擠掉的, added: 一起帶進來的}。
 */
export function poolEffect(lex, pool, bans, tag, opts = {}) {
  if (pool.has(tag)) return { inPool: true, kept: true, dropped: [], added: [] };
  let res;
  try {
    res = applyPin(lex, new Set(pool), new Set(bans), tag, opts);
  } catch {
    return { kept: false, dropped: [], added: [] };
  }
  const got = res?.pinned || new Set();
  return {
    kept: got.has(tag),
    dropped: [...pool].filter((x) => !got.has(x)),
    added: [...got].filter((x) => x !== tag && !pool.has(x)),
  };
}

export function pct(x) {
  if (x == null || x < 0) return "—";
  const v = x / 10;
  return v >= 10 ? Math.round(v) + "%" : v.toFixed(1).replace(/\.0$/, "") + "%";
}

/* ---------- 版面：每個方位沿著橢圓一圈一圈往外排（電腦）；手機是四排橫的 ---------- */

const NODE_W = 92, NODE_H = 138, GAP = 12;
const CENTER_W = 196, CENTER_H = 312;

function hitOf(a, b) {
  return Math.abs(a.x - b.x) * 2 < NODE_W + b.w && Math.abs(a.y - b.y) * 2 < NODE_H + b.h;
}

export function layoutOf(groups, W, H) {
  const cx = W / 2, cy = H / 2;
  const rx0 = Math.min(W * 0.28, 380), ry0 = Math.min(H * 0.31, 260);
  const out = [];
  const overflow = {};
  const taken = [{ x: cx, y: cy, w: CENTER_W + GAP * 2, h: CENTER_H + GAP * 2 }];
  for (const key of ORDER) {
    const sec = SECTORS[key];
    const list = groups[key] || [];
    let rest = list.slice(0, sec.cap);
    overflow[key] = list.length - rest.length;
    if (sec.side) {
      const pts = sideSlots(cx, cy, sec.side, W, H, taken);
      const n = Math.min(rest.length, pts.length);
      for (let i = 0; i < n; i++) {
        out.push({ ...rest[i], key, x: pts[i].x, y: pts[i].y });
        taken.push({ x: pts[i].x, y: pts[i].y, w: NODE_W + GAP, h: NODE_H + GAP });
      }
      overflow[key] += rest.length - n;
      continue;
    }
    for (let ring = 0; rest.length && ring < 5; ring++) {
      const k = 1 + ring * 0.36;
      const pts = arcSlots(cx, cy, rx0 * k, ry0 * k, sec.from, sec.to, W, H, taken);
      const n = Math.min(rest.length, pts.length);
      if (!n) continue;
      // 從正中間往兩邊發：排第一的貼在中間那張正上方／正下方
      const spots = [...pts].sort((a, b) => Math.abs(a.x - cx) - Math.abs(b.x - cx) || a.x - b.x).slice(0, n);
      for (let i = 0; i < n; i++) {
        out.push({ ...rest[i], key, x: spots[i].x, y: spots[i].y });
        taken.push({ x: spots[i].x, y: spots[i].y, w: NODE_W + GAP, h: NODE_H + GAP });
      }
      rest = rest.slice(n);
    }
    overflow[key] += rest.length;
  }
  return { cx, cy, nodes: out, overflow };
}

function sideSlots(cx, cy, side, W, H, taken) {
  const pts = [];
  const pad = 10, band = 36;
  const stepX = NODE_W + GAP + 6, stepY = NODE_H + GAP;
  for (let col = 0; col < 12; col++) {
    const x = cx + side * (CENTER_W / 2 + GAP * 3 + NODE_W / 2 + col * stepX);
    if (x - NODE_W / 2 < pad || x + NODE_W / 2 > W - pad) break;
    const shift = col % 2 ? stepY / 2 : 0;
    const ys = [];
    for (let k = 0; k < 12; k++) {
      ys.push(cy + shift + k * stepY);
      if (k) ys.push(cy + shift - k * stepY);
    }
    for (const y of ys.sort((a, b) => Math.abs(a - cy) - Math.abs(b - cy))) {
      if (y - NODE_H / 2 < band || y + NODE_H / 2 > H - band) continue;
      if (taken.some((r) => hitOf({ x, y }, r))) continue;
      pts.push({ x, y });
    }
  }
  return pts;
}

function arcSlots(cx, cy, rx, ry, from, to, W, H, taken) {
  const pts = [];
  const samples = 480;
  const pad = 10, band = 36;
  const order = [samples / 2];
  for (let k = 1; k <= samples / 2; k++) order.push(samples / 2 - k, samples / 2 + k);
  for (const s of order) {
    const a = ((from + (to - from) * (s / samples)) * Math.PI) / 180;
    const x = cx + rx * Math.cos(a), y = cy + ry * Math.sin(a);
    if (x - NODE_W / 2 < pad || x + NODE_W / 2 > W - pad || y - NODE_H / 2 < band || y + NODE_H / 2 > H - band) continue;
    if (taken.some((r) => hitOf({ x, y }, r))) continue;
    if (pts.some((p) => hitOf({ x, y }, { x: p.x, y: p.y, w: NODE_W + GAP, h: NODE_H + GAP }))) continue;
    pts.push({ x, y });
  }
  return pts;
}

function edgePath(cx, cy, x, y, key) {
  const dx = x - cx, dy = y - cy;
  const len = Math.hypot(dx, dy) || 1;
  const sx = cx + (dx / len) * (CENTER_W / 2), sy = cy + (dy / len) * (CENTER_H / 2.4);
  const ex = x - (dx / len) * 48, ey = y - (dy / len) * 70;
  const bend = key === "cos" || key === "mutex" ? 0.12 : 0.08;
  const mx = (sx + ex) / 2 - dy * bend, my = (sy + ey) / 2 + dx * bend;
  return `M${sx.toFixed(1)} ${sy.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
}

/* ---------- CSS：用到才載 ---------- */

let cssJob = null;
function ensureCss() {
  if (cssJob) return cssJob;
  if (document.querySelector('link[href$="tagmap-view.css"]')) return (cssJob = Promise.resolve());
  cssJob = new Promise((resolve) => {
    const link = el("link", { rel: "stylesheet", href: "tagmap-view.css" });
    link.onload = link.onerror = () => resolve();
    document.head.append(link);
  });
  return cssJob;
}

/* ---------- 開 ---------- */

let openMap = null;

/**
 * opts：
 *   tag, lex, data, assets, from（大卡圖：牌從這裡飛到中間）, trail（之前看過的牌）
 *   context()：跟相關的牌同一份過濾（card(名字)、hardBanned、characterBan、trash、ratingBlocked、custom）
 *   pool()：算「會擠掉誰」用的池子（Set）；tray()：托盤顯示的牌（陣列，預設 pool）；trayName：托盤的名字
 *   bans()：廢字簍（applyPin 用）；pinOpts()：放牌選項（跟放牌一樣）
 *   flag(card)、pressed(card)、addLabel(card)、onAdd(card)：＋（再按一次拿回來）
 *   nameOf(tag)：顯示的名字（英文版給 tag）
 *   onClose({tag, trail})：關掉；中間換過牌就是最後那張、trail 是之前走過的
 */
/** 滑過詳情的「牌系」鈕：先載樣式、圖數，按下去就開。 */
export function prefetchTagMap() {
  ensureCss();
  loadTagPosts();
}

export async function openTagMap(opts) {
  openMap?.close({ instant: true });
  await ensureCss();
  const view = new TagMapView(opts);
  openMap = view;
  view.mount();
  return view;
}

const HEAT_ZH = { tease: "誘惑", flash: "走光", sex: "性愛" };

class TagMapView {
  constructor(opts) {
    this.o = opts;
    this.lex = opts.lex;
    this.center = opts.tag;
    this.walked = [...(opts.trail || []), opts.tag];
    this.links = new Map();
    this.posts = new Map();
    this.effects = new Map();
    this.pinLines = new Map();
    this.selected = null;
    this.reduced = reducedMotion();
    this.pointerType = "mouse";
    this.closed = false;
    this.token = 0;
    this.nameOf = opts.nameOf || ((x) => opts.context?.().card?.(x)?.zh || x);
  }

  /* ----- 過濾、名字 ----- */

  ctx() {
    return typeof this.o.context === "function" ? this.o.context() : this.o.context || {};
  }

  visibleFn() {
    const ctx = this.ctx();
    const names = (v) => new Set([...(typeof v === "function" ? v() : v || [])].map(normTag));
    const hard = names(ctx.hardBanned), chars = names(ctx.characterBan), trash = names(ctx.trash);
    return (tag) => {
      const card = ctx.card?.(tag);
      if (!card || card.banned || card.custom || card.suit === "custom") return false;
      if (ctx.custom?.(card) || ctx.ratingBlocked?.(card)) return false;
      const k = normTag(tag);
      return !hard.has(k) && !chars.has(k) && !trash.has(k);
    };
  }

  card(tag) {
    return this.ctx().card?.(tag);
  }

  pool() {
    return new Set(this.o.pool?.() || []);
  }

  effectOf(tag) {
    if (!this.effects.has(tag)) {
      this.effects.set(tag, poolEffect(this.lex, this.pool(), this.o.bans?.() || [], tag, this.o.pinOpts?.() || {}));
    }
    return this.effects.get(tag);
  }

  pair(tag) {
    return this.links.get(tag) || null;
  }

  names(list) {
    return list.map((x) => this.nameOf(x)).join(english ? ", " : "、");
  }

  /* ----- 外框 ----- */

  mount() {
    const closeBtn = el("button", { class: "tmv-close", type: "button", "aria-label": "關閉牌系（Esc）", title: "關閉牌系（Esc）", onclick: () => this.close() }, "×");
    this.stage = el("div", { class: "tmv-stage", "aria-label": "關係圖" });
    this.svg = document.createElementNS(NS, "svg");
    this.svg.setAttribute("class", "tmv-edges");
    this.svg.setAttribute("aria-hidden", "true");
    this.svg.innerHTML =
      '<defs><marker id="tmv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z"/></marker></defs><g class="tmv-edge-layer"></g>';
    this.edgeLayer = this.svg.querySelector("g");
    this.labels = el("div", { class: "tmv-labels" });
    this.nodesEl = el("div", { class: "tmv-nodes" });
    this.stage.append(this.svg, this.labels, this.nodesEl);
    this.info = el("div", { class: "tmv-info" });
    this.detail = el("div", { class: "tmv-detail", hidden: true });
    this.more = el("div", { class: "tmv-more", hidden: true });
    this.panel = el(
      "aside",
      { class: "tmv-panel" },
      this.info,
      this.detail,
      this.more,
      el(
        "details",
        { class: "tmv-legend" },
        el("summary", {}, "圖例"),
        el(
          "dl",
          {},
          el("div", {}, el("dt", {}, el("i", { class: "ln ln-implies" })), el("dd", {}, "箭頭指向被帶出的牌。附帶會依抽牌規則帶入；綁定會在放進池子時一併放進去。")),
          el("div", {}, el("dt", {}, el("i", { class: "ln ln-kin" })), el("dd", {}, "親戚：是一種／同一件事，一起放不互擠")),
          el("div", {}, el("dt", {}, el("i", { class: "ln ln-mutex" })), el("dd", {}, "同格互斥：一起放，後放的擠掉先放的")),
          el("div", {}, el("dt", {}, el("i", { class: "ln ln-cos" })), el("dd", {}, "Danbooru 常一起標，規則沒寫（越粗越常一起）")),
          el("div", {}, el("dt", {}, el("b", { class: "tmv-chip-demo" }, "62%")), el("dd", {}, "這張的圖裡，也標了那張的比例")),
          el("div", {}, el("dt", {}, el("b", { class: "tmv-chip-demo is-squeeze" }, "擠")), el("dd", {}, "放進來會擠掉池子裡的牌"))
        )
      )
    );
    this.trailEl = el("nav", { class: "tmv-trail", "aria-label": "看過的牌" });
    this.trayList = el("div", { class: "tmv-tray-list" });
    this.trayEmpty = el("span", { class: "tmv-tray-empty" }, "還沒有牌：按牌上的 ＋ 放進來");
    this.tray = el("div", { class: "tmv-tray" }, el("span", { class: "tmv-tray-name" }, this.o.trayName || "合成池"), this.trayList, this.trayEmpty);
    this.root = el(
      "div",
      { class: "tmv", id: "tagmap-view", role: "dialog", "aria-modal": "true", "aria-label": "牌系", tabindex: "-1" },
      el("div", { class: "tmv-grain", "aria-hidden": "true" }),
      el(
        "header",
        { class: "tmv-top" },
        el("span", { class: "tmv-seal", "aria-hidden": "true", dataset: { noI18n: "" } }, "系"),
        el("div", { class: "tmv-title" }, el("h2", {}, "牌系"), el("p", {}, "這張牌在規則、引擎、Danbooru 上跟誰有關")),
        el("span", { class: "tmv-esc", "aria-hidden": "true" }, "Esc 回到詳情"),
        closeBtn
      ),
      el("div", { class: "tmv-body" }, this.stage, this.panel),
      el("footer", { class: "tmv-foot" }, this.trailEl, this.tray)
    );
    this.root.addEventListener("pointerdown", (e) => (this.pointerType = e.pointerType || "mouse"), true);
    // 手機：點空白處收起底下浮出的說明
    this.stage.addEventListener("click", (e) => {
      if (this.narrow && !e.target.closest(".tmv-node, .tmv-center")) this.hideDetail();
    });
    this.onKey = (e) => {
      if (this.closed || !isTopOverlay(this.root)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!this.more.hidden) this.more.hidden = true;
        else if (this.narrow && !this.detail.hidden) this.hideDetail();
        else this.close();
      } else if (e.key === "Tab") {
        const f = [...this.root.querySelectorAll("button, summary, [tabindex='0']")].filter((n) => n.offsetParent && !n.closest("[hidden]"));
        if (!f.length) return;
        const at = f.indexOf(document.activeElement);
        if (e.shiftKey && at <= 0) {
          e.preventDefault();
          e.stopImmediatePropagation();
          f.at(-1).focus();
        } else if (!e.shiftKey && (at === -1 || at === f.length - 1)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          f[0].focus();
        }
      }
    };
    // window 的 capture 比底下彈窗掛在 document 的 capture 先接到：Esc 只關牌系，不連詳情一起關。
    addEventListener("keydown", this.onKey, true);
    let rt = 0;
    this.onResize = () => {
      clearTimeout(rt);
      rt = setTimeout(() => !this.closed && this.render(null, { quiet: true }), 160);
    };
    addEventListener("resize", this.onResize);
    // 池子在別處變了（卡冊確認窗按了確定才送出去）：章、＋、托盤跟著換
    this.onPool = () => !this.closed && this.repaint();
    document.addEventListener("mochi:pool-changed", this.onPool);
    this.release = holdOverlay(this.root);
    document.body.append(this.root);
    // 跟彈窗同一把鎖（web/scroll-lock.js）：用自己的 id 登記，底下的詳情被設成 inert，
    // 之後再疊上來的確認窗關掉時，牌系也不會被當成背景一起停用。
    lockScroll("tagmap-view");
    if (!this.reduced) this.root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
    this.drawTrail();
    this.drawTray();
    this.go(this.center, { from: this.o.from, first: true });
    requestAnimationFrame(() => this.root.focus({ preventScroll: true }));
  }

  close({ instant = false } = {}) {
    if (this.closed) return;
    this.closed = true;
    if (openMap === this) openMap = null;
    removeEventListener("keydown", this.onKey, true);
    removeEventListener("resize", this.onResize);
    document.removeEventListener("mochi:pool-changed", this.onPool);
    this.release?.();
    unlockScroll("tagmap-view");
    const done = () => this.root.remove();
    // 背景分頁不跑動畫（finished 不會到）：最晚 0.5 秒照樣拿掉
    if (!instant && !this.reduced) setTimeout(done, 500);
    if (instant || this.reduced) done();
    else {
      // 四周的牌收回中間，整層淡掉
      for (const n of this.nodesEl.querySelectorAll(".tmv-node")) {
        n.animate([{ opacity: 1 }, { opacity: 0, scale: 0.7 }], { duration: 220, easing: "ease-in", fill: "forwards" });
      }
      this.root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, delay: 60, easing: "ease-in", fill: "forwards" }).finished.then(done, done);
    }
    if (!instant) this.o.onClose?.({ tag: this.center, trail: this.walked.slice(0, -1) });
  }

  /* ----- 走 ----- */

  async go(tag, { from = null, first = false } = {}) {
    if (this.closed) return;
    if (!first && tag === this.center) return;
    const at = this.walked.lastIndexOf(tag);
    if (!first) this.walked = at >= 0 ? this.walked.slice(0, at + 1) : [...this.walked, tag].slice(-13);
    this.center = tag;
    this.selected = null;
    const token = ++this.token;
    const fromRect = from?.getBoundingClientRect?.() || null;
    // 數字晚到也先把中間那張放好（飛到中間），四周等數字回來才散開
    const [got, posts] = await Promise.all([loadTagLinks(tag), loadTagPosts()]);
    if (token !== this.token || this.closed) return;
    this.links = got.links;
    this.centerPosts = got.posts;
    this.posts = posts;
    this.drawTrail();
    this.render(fromRect, { first });
  }

  render(fromRect, { first = false, quiet = false } = {}) {
    const tag = this.center;
    // 手機、窄視窗：四排橫的（關係圖排不下）。先定版面再量舞台。
    this.narrow = innerWidth < 760 || innerHeight < 540;
    this.root.toggleAttribute("data-narrow", this.narrow);
    const W = this.stage.clientWidth, H = this.stage.clientHeight;
    this.effects.clear();
    const visible = this.visibleFn();
    this.groups = relationsOf(this.lex, tag, { visible, links: this.links, posts: this.posts });
    const animate = !this.reduced && !quiet;
    const old = [...this.nodesEl.children];
    for (const n of old) {
      if (!animate) { n.remove(); continue; }
      n.style.pointerEvents = "none";
      n.animate([{ opacity: 1 }, { opacity: 0, scale: 0.84, filter: "blur(6px)" }], { duration: 320, easing: "cubic-bezier(.4,0,.6,1)", fill: "forwards" });
      // 不靠 finished：背景分頁不跑動畫，舊的牌會一直堆著
      setTimeout(() => dropAnimated(n), 340);
    }
    this.edgeLayer.replaceChildren();
    this.labels.replaceChildren();
    this.showInfo();
    this.hideDetail();
    this.more.hidden = true;
    if (this.narrow) return this.renderNarrow(animate);
    const L = layoutOf(this.groups, W, H);
    this.L = L;
    const wrap = el("div", { class: "tmv-center", style: `left:${L.cx}px;top:${L.cy}px` }, this.centerCard());
    this.nodesEl.append(wrap);
    const base = old.length && animate ? 220 : 0;
    if (animate) {
      const sr = this.stage.getBoundingClientRect();
      if (fromRect && fromRect.width) {
        // 點的那張（第一次是詳情的大卡圖）飛到中間、放大
        const fx = fromRect.left + fromRect.width / 2 - sr.left - L.cx;
        const fy = fromRect.top + fromRect.height / 2 - sr.top - L.cy;
        const s = Math.max(0.3, Math.min(1.6, fromRect.width / 152));
        wrap.animate([{ transform: `translate(${fx}px, ${fy}px) scale(${s})`, opacity: first ? 1 : 0.6 }, { transform: "none", opacity: 1 }], { duration: first ? 720 : 620, easing: EASE, fill: "backwards" });
      } else {
        wrap.animate([{ transform: "scale(.9)", opacity: 0, filter: "blur(8px)" }, { transform: "none", opacity: 1, filter: "blur(0)" }], { duration: 640, easing: EASE, fill: "backwards" });
      }
    }
    L.nodes.forEach((n, i) => {
      const node = this.nodeEl(n);
      node.style.left = n.x + "px";
      node.style.top = n.y + "px";
      this.nodesEl.append(node);
      if (animate) {
        const dx = L.cx - n.x, dy = L.cy - n.y;
        node.animate(
          [{ transform: `translate(calc(-50% + ${dx * 0.6}px), calc(-50% + ${dy * 0.6}px)) scale(.55)`, opacity: 0 }, { transform: "translate(-50%, -50%)", opacity: 1 }],
          { duration: 620, delay: base + (first ? 260 : 60) + i * 14, easing: EASE, fill: "backwards" }
        );
      }
    });
    this.drawEdges(L, base + (first ? 360 : 140), animate);
    this.drawLabels(L, W, H);
  }

  renderNarrow(animate) {
    const wrap = el("div", { class: "tmv-center" }, this.centerCard());
    this.nodesEl.append(wrap);
    let i = 0;
    for (const key of ORDER) {
      const list = this.groups[key];
      if (!list.length) continue;
      const row = el("div", { class: "tmv-row-list" });
      for (const n of list.slice(0, 40)) {
        const node = this.nodeEl({ ...n, key });
        row.append(node);
        if (animate && i < 24) node.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 360, delay: 80 + i++ * 18, easing: EASE, fill: "backwards" });
      }
      this.nodesEl.append(
        el(
          "section",
          { class: `tmv-row sec-${key}` },
          el("h3", {}, el("span", {}, SECTORS[key].label), el("em", {}, String(list.length))),
          row
        )
      );
    }
    if (animate) wrap.animate([{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "none" }], { duration: 420, easing: EASE, fill: "backwards" });
  }

  /* ----- 牌 ----- */

  centerCard() {
    const tag = this.center;
    const card = this.card(tag);
    const box = el(
      "div",
      { class: "tmv-center-card" },
      card ? cardNode(card, this.o.assets, { tagName: "div", flag: this.o.flag?.(card) || null }) : null,
      el("strong", { dataset: { noI18n: "" } }, this.nameOf(tag)),
      english ? null : el("span", { class: "tmv-en" }, tag)
    );
    return box;
  }

  nodeEl(n) {
    const card = this.card(n.tag);
    const face = cardNode(card, this.o.assets, { tagName: "span", flag: this.o.flag?.(card) || null });
    const p = this.pair(n.tag);
    const walk = el(
      "button",
      { class: "tmv-walk", type: "button", "aria-label": `${this.nameOf(n.tag)}・${t(n.rule ? this.ruleLabel(n.rule) : REL_TEXT[n.rel])}`, dataset: { noI18n: "" } },
      face,
      p ? el("b", { class: "tmv-share" + (n.rel === "mutex" && Math.max(p.ab, p.ba) >= 100 ? " is-hot" : ""), title: "這張的圖裡，也標了那張的比例" }, pct(p.ab)) : null,
      n.rule ? el("span", { class: "tmv-rule" }, this.ruleLabel(n.rule)) : null,
      n.rel === "mutex" && lineage(this.lex, this.center, n.tag) ? el("i", { class: "tmv-gen" }, "隔代") : null,
      el("span", { class: "tmv-zh" }, this.nameOf(n.tag)),
      english ? null : el("span", { class: "tmv-en" }, n.tag)
    );
    const add = el("button", { class: "tmv-add", type: "button" });
    const node = el("div", { class: `tmv-node rel-${n.rel} sec-${n.key}`, dataset: { tag: n.tag } }, walk, add);
    node._n = n;
    this.paintNode(node);
    walk.addEventListener("mouseenter", () => this.pointerType !== "touch" && this.showDetail(n));
    walk.addEventListener("focus", () => this.showDetail(n));
    walk.addEventListener("click", () => {
      // 手指：第一下選起來看說明（底下浮出），再點一次才走過去
      if (this.pointerType === "touch" && this.selected !== n.tag) return this.showDetail(n, { pick: true });
      this.go(n.tag, { from: face });
    });
    add.addEventListener("click", (e) => {
      e.stopPropagation();
      this.add(n.tag, face);
    });
    return node;
  }

  /** 池子變了：章、＋、「會擠掉」重畫。 */
  paintNode(node) {
    const tag = node.dataset.tag;
    const card = this.card(tag);
    const face = node.querySelector(".card");
    if (face && card) setCardFlag(face, this.o.flag?.(card) || null);
    const pressed = !!this.o.pressed?.(card);
    const add = node.querySelector(".tmv-add");
    const label = t(this.o.addLabel?.(card) || "放進合成池");
    add.setAttribute("aria-pressed", String(pressed));
    add.setAttribute("aria-label", label);
    add.title = label;
    add.textContent = pressed ? "✓" : "＋";
    const eff = this.effectOf(tag);
    node.querySelector(".tmv-squeeze")?.remove();
    node.classList.toggle("is-squeeze", !eff.inPool && eff.dropped.length > 0);
    node.classList.toggle("is-pool", !!eff.inPool);
    if (!eff.inPool && eff.dropped.length) {
      const text = eff.dropped.length > 1 ? `擠掉 ${this.nameOf(eff.dropped[0])} 等 ${eff.dropped.length} 張` : `擠掉 ${this.nameOf(eff.dropped[0])}`;
      node.querySelector(".tmv-walk").append(el("span", { class: "tmv-squeeze", title: `放進來會擠掉池子裡的 ${this.names(eff.dropped)}` }, text));
    }
  }

  repaint() {
    this.effects.clear();
    for (const node of this.nodesEl.querySelectorAll(".tmv-node")) this.paintNode(node);
    const c = this.nodesEl.querySelector(".tmv-center-card .card");
    const card = this.card(this.center);
    if (c && card) setCardFlag(c, this.o.flag?.(card) || null);
    this.showInfo();
    if (this.detailFor) this.showDetail(this.detailFor, { keep: true });
    this.drawTray({ animate: true });
  }

  add(tag, fromNode) {
    const card = this.card(tag);
    if (!card) return;
    const before = new Set(this.o.tray?.() || this.o.pool?.() || []);
    const rect = fromNode?.getBoundingClientRect?.();
    this.o.onAdd?.(card);
    const after = new Set(this.o.tray?.() || this.o.pool?.() || []);
    this.repaint();
    if (!before.has(tag) && after.has(tag)) this.flyToTray(tag, fromNode, rect);
  }

  /* ----- 線、方位標題 ----- */

  ruleLabel(rule) {
    return rule.types.map((rel) => REL_TEXT[rel]).join("・");
  }

  ruleText(rule) {
    return `${t(this.ruleLabel(rule))}　${this.nameOf(rule.source)} → ${this.nameOf(rule.target)}`;
  }

  drawEdges(L, delay, animate) {
    L.nodes.forEach((n, i) => {
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", edgePath(L.cx, L.cy, n.x, n.y, n.key));
      p.setAttribute("class", `tmv-edge rel-${n.rel} sec-${n.key}`);
      p.dataset.tag = n.tag;
      if (n.rel === "implies" || n.rel === "bind") {
        // 上位：中間 → 它；下位：它 → 中間（箭頭都指向「被帶出來的」）
        if (n.key === "up") p.setAttribute("marker-end", "url(#tmv-arrow)");
        else p.setAttribute("marker-start", "url(#tmv-arrow)");
      }
      if (n.key === "cos") p.style.strokeWidth = (0.8 + Math.sqrt((this.pair(n.tag)?.cos || 0) / 1000) * 7).toFixed(2);
      this.edgeLayer.append(p);
      if (!animate) return;
      if (n.rel === "kin") {
        p.animate([{ opacity: 0 }, { opacity: 0.55 }], { duration: 500, delay: delay + i * 14, fill: "backwards" });
        return;
      }
      const len = p.getTotalLength();
      p.style.strokeDasharray = `${len}`;
      p.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: 640, delay: delay + i * 14, easing: "cubic-bezier(.2,.7,.2,1)", fill: "backwards" })
        .finished.then(() => (p.style.strokeDasharray = ""), () => {});
    });
  }

  drawLabels(L, W, H) {
    for (const key of ORDER) {
      const count = L.nodes.filter((n) => n.key === key).length + (L.overflow[key] || 0);
      if (!count) continue;
      const pos = { up: [W / 2, 18], down: [W / 2, H - 18], mutex: [16, 18], cos: [W - 16, 18] }[key];
      const more = L.overflow[key]
        ? el("button", { type: "button", onclick: () => this.showMore(key) }, `+${L.overflow[key]} 張`)
        : null;
      this.labels.append(el("div", { class: `tmv-label sec-${key}`, style: `left:${pos[0]}px;top:${pos[1]}px` }, el("span", {}, SECTORS[key].label), el("em", {}, String(count)), more));
    }
  }

  /* ----- 側欄 ----- */

  showInfo() {
    const tag = this.center;
    const it = this.lex.byTag.get(tag);
    const card = this.card(tag);
    const data = this.o.data || {};
    const rows = [];
    const row = (k, v) => {
      if (v == null || v === "" || (Array.isArray(v) && !v.length)) return;
      rows.push(el("div", {}, el("dt", {}, k), el("dd", {}, Array.isArray(v) ? v.join("、") : String(v))));
    };
    if (it) {
      row("區塊", data.groupZh?.[it.group] || it.group);
      // 互斥格、保留格是內部代號（hair_length…），大半沒有中文名：跟誰互斥圖上已經畫了，這裡不寫。
      row("時代", [it.era].flat().filter(Boolean).map((e) => ERA_ZH[e] || e));
      // 三種尺度都能用的牌佔九成，寫出來沒有用；有限制的才寫。
      const heat = [it.heat].flat().filter((h) => HEAT_ZH[h]);
      if (heat.length < 3) row("尺度", heat.map((h) => HEAT_ZH[h]));
    }
    const n = this.centerPosts;
    row("Danbooru", n >= 0 ? `${n.toLocaleString()} 張圖` : "資料集對不上");
    const pressed = !!this.o.pressed?.(card);
    const add = card
      ? el("button", { class: pressed ? "btn tmv-center-add" : "btn btn-primary tmv-center-add", type: "button", onclick: () => this.add(tag, this.nodesEl.querySelector(".tmv-center-card .card")) }, this.o.addLabel?.(card) || "放進合成池")
      : null;
    this.info.replaceChildren(
      el("h3", { dataset: { noI18n: "" } }, this.nameOf(tag)),
      english ? "" : el("p", { class: "tmv-en" }, tag), // 不能給 null：replaceChildren 會印成「null」
      el("dl", { class: "tmv-facts" }, rows),
      this.effectLine(tag) || "",
      add || ""
    );
  }

  /** 放進現在的池子會怎樣：一行（帶出、擠掉）。 */
  effectLine(tag) {
    const name = "合成池";
    const eff = this.effectOf(tag);
    if (eff.inPool) return el("p", { class: "tmv-effect is-in" }, `已經在${name}裡`);
    if (!eff.kept) return el("p", { class: "tmv-effect is-bad" }, `放不進${name}（被廢字簍或規則擋下）`);
    const visible = this.visibleFn();
    const added = eff.added.filter(visible);
    const parts = [];
    if (eff.dropped.length) parts.push(el("span", { class: "is-bad" }, `會擠掉 ${this.names(eff.dropped)}`));
    if (added.length) parts.push(el("span", { class: "is-add" }, `一起帶進 ${this.names(added)}`));
    if (!parts.length) parts.push(el("span", { class: "is-good" }, "不擠掉池裡的牌"));
    return el("p", { class: "tmv-effect" }, el("b", {}, `放進${name}`), ...parts);
  }

  showDetail(n, { pick = false, keep = false } = {}) {
    if (this.closed) return;
    this.detailFor = n;
    if (pick) this.selected = n.tag;
    for (const p of this.edgeLayer.children) p.classList.toggle("is-lit", p.dataset.tag === n.tag);
    this.edgeLayer.classList.toggle("has-lit", true);
    for (const node of this.nodesEl.querySelectorAll(".tmv-node")) node.classList.toggle("is-lit", node.dataset.tag === n.tag);
    const center = this.center;
    const head = n.rule ? this.ruleText(n.rule) : `${t(REL_TEXT[n.rel])}　${this.nameOf(center)} ↔ ${this.nameOf(n.tag)}`;
    const line = n.rel === "mutex" && lineage(this.lex, center, n.tag);
    const p = this.pair(n.tag);
    const cell = (k, v, hint) => el("div", { title: hint }, el("b", {}, v), el("span", {}, k));
    const test = el("div", { class: "tmv-pin-test" }, el("h4", {}, "一起放（引擎實測）"));
    const card = this.card(n.tag);
    const pressed = !!this.o.pressed?.(card);
    const kids = [
      el("h3", { dataset: { noI18n: "" } }, head),
      line ? el("p", { class: "tmv-hint is-gen" }, `隔代附帶：${line.map((x) => this.nameOf(x)).join(" → ")}。引擎只把直接父子當同一件事，隔代的仍算同格互斥，放子孫也不會寫出同格的祖先。`) : null,
      el(
        "div",
        { class: "tmv-nums" },
        cell("cos", p ? (p.cos / 1000).toFixed(3) : "—", "同時標兩張的圖 ÷ √(兩張各自的圖數相乘)"),
        cell(`有「${this.nameOf(center)}」的圖也有「${this.nameOf(n.tag)}」`, p ? pct(p.ab) : "—", "這張的圖裡，也標了那張的比例"),
        cell(`有「${this.nameOf(n.tag)}」的圖也有「${this.nameOf(center)}」`, p ? pct(p.ba) : "—", "那張的圖裡，也標了這張的比例")
      ),
      p ? null : el("p", { class: "tmv-hint" }, "兩邊同標不到 2%，或資料集對不上。"),
      this.effectLine(n.tag),
      test,
      this.narrow
        ? el(
            "div",
            { class: "tmv-detail-acts" },
            el("button", { class: pressed ? "btn" : "btn btn-ghost", type: "button", onclick: () => this.add(n.tag, this.nodesEl.querySelector(`.tmv-node[data-tag="${CSS.escape(n.tag)}"] .card`)) }, this.o.addLabel?.(card) || "放進合成池"),
            el("button", { class: "btn btn-primary", type: "button", onclick: () => this.go(n.tag, { from: this.nodesEl.querySelector(`.tmv-node[data-tag="${CSS.escape(n.tag)}"] .card`) }) }, "以它為中心")
          )
        : null,
    ];
    this.detail.replaceChildren(...kids.filter(Boolean));
    this.detail.hidden = false;
    if (!keep && !this.reduced) this.detail.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: EASE });
    // 抽一次要十幾毫秒：先把框畫出來，下一輪再算，滑鼠快速掃過也不卡
    const token = (this.detailToken = {});
    const fill = () => {
      if (token !== this.detailToken || this.closed) return;
      for (const [a, b] of [[center, n.tag], [n.tag, center]]) test.append(this.pinLine(a, b));
    };
    if (this.reduced || keep) fill();
    else setTimeout(fill, 40);
  }

  hideDetail() {
    this.detail.hidden = true;
    this.detailFor = null;
    this.selected = null;
    this.edgeLayer.classList.remove("has-lit");
    for (const node of this.nodesEl.querySelectorAll(".tmv-node.is-lit")) node.classList.remove("is-lit");
  }

  written(pins) {
    if (!this.drawSettings) this.drawSettings = sanitizeSettings({ ...defaultSettings(this.o.data), rating: "explicit", heats: [...HEATS] }, this.o.data);
    try {
      return new Set(drawOne(this.lex, this.drawSettings, new Set(pins), new Set(), mulberry32(4101), 4101).positive.split(", "));
    } catch {
      return new Set();
    }
  }

  /** 先放 a 再放 b（空池子、預設放牌規則）：兩張都留著、被擠掉、還是不算放進去但照樣寫出。 */
  pinLine(a, b) {
    const key = a + "\u0000" + b;
    if (!this.pinLines.has(key)) {
      let got = applyPin(this.lex, new Set(), new Set(), a).pinned;
      got = applyPin(this.lex, got, new Set(), b).pinned;
      // 不在池子裡的那張，真的抽一次看提示詞裡有沒有（被留下的牌帶出來就照樣寫出）。
      // 不能只看附帶鏈：同一格的隔代祖先引擎不寫（絨球毛帽 → 毛帽 → 帽子，帽子不會出現）。
      const words = got.has(a) && got.has(b) ? new Set() : this.written(got);
      const carriedBy = (x) => [...got].find((g) => g !== x && chainOf(this.lex, g).has(x)) || [...got][0];
      const lost = [a, b].filter((x) => !got.has(x) && !words.has(x));
      const folded = [a, b].filter((x) => !got.has(x) && words.has(x));
      const visible = this.visibleFn();
      const extra = [...got].filter((x) => x !== a && x !== b && visible(x));
      const res = lost.length
        ? `${this.names(lost)} 被擠掉，提示詞裡不會有`
        : folded.length
          ? folded.map((x) => `${this.nameOf(x)} 不算放進去，但由 ${this.nameOf(carriedBy(x))} 帶出，照樣寫出`).join("；")
          : extra.length
            ? `兩張都留著，另外帶出 ${this.names(extra)}`
            : "兩張都留著";
      this.pinLines.set(key, { cls: lost.length ? "is-bad" : folded.length ? "is-fold" : "is-good", order: `先 ${this.nameOf(a)}，再 ${this.nameOf(b)}`, res });
    }
    const r = this.pinLines.get(key);
    return el("p", { class: r.cls }, el("span", { class: "tmv-order" }, r.order), el("span", { class: "tmv-res" }, r.res));
  }

  showMore(key) {
    const list = this.groups[key] || [];
    const ul = el(
      "ul",
      {},
      list.map((n) => {
        const p = this.pair(n.tag);
        const b = el(
          "button",
          { type: "button", dataset: { noI18n: "" } },
          el("span", {}, n.rule ? this.ruleText(n.rule) : this.nameOf(n.tag)),
          english ? null : el("span", { class: "tmv-en" }, n.tag),
          el("b", {}, p ? pct(p.ab) : "")
        );
        b.addEventListener("mouseenter", () => this.showDetail({ ...n, key }));
        b.addEventListener("focus", () => this.showDetail({ ...n, key }));
        b.addEventListener("click", () => this.go(n.tag));
        return el("li", {}, b);
      })
    );
    this.more.replaceChildren(
      el("h3", {}, el("span", {}, `${SECTORS[key].label}（全部）`), el("button", { type: "button", class: "tmv-more-close", onclick: () => (this.more.hidden = true) }, "收起")),
      ul
    );
    this.more.hidden = false;
    this.more.scrollIntoView({ block: "nearest", behavior: this.reduced ? "auto" : "smooth" });
  }

  /* ----- 底下：走過的牌、托盤 ----- */

  drawTrail() {
    this.trailEl.replaceChildren(
      ...this.walked.map((x, i) =>
        el(
          "button",
          { type: "button", dataset: { noI18n: "", suit: this.card(x)?.suit || "" }, "aria-current": i === this.walked.length - 1 ? "true" : undefined, onclick: () => this.go(x) },
          this.nameOf(x)
        )
      )
    );
    this.trailEl.scrollLeft = this.trailEl.scrollWidth;
  }

  drawTray({ animate = false } = {}) {
    const tags = [...(this.o.tray?.() || this.o.pool?.() || [])].filter((x) => this.card(x));
    const have = new Map([...this.trayList.children].filter((n) => !n.dataset.leaving).map((n) => [n.dataset.tag, n]));
    const keep = new Set(tags);
    for (const [tag, node] of have) {
      if (keep.has(tag)) continue;
      if (animate && !this.reduced) {
        node.dataset.leaving = "true";
        node.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(10px) scale(.8)" }], { duration: 220, easing: "ease-in", fill: "forwards" });
        setTimeout(() => dropAnimated(node), 240);
      } else node.remove();
      have.delete(tag);
    }
    for (const tag of tags) {
      if (have.has(tag)) continue;
      const card = this.card(tag);
      const b = el("button", { class: "tmv-tray-card", type: "button", title: this.nameOf(tag), "aria-label": this.nameOf(tag), dataset: { tag, noI18n: "" }, onclick: () => this.go(tag, { from: b }) }, cardNode(card, this.o.assets, { tagName: "span" }));
      this.trayList.append(b);
    }
    this.trayEmpty.hidden = tags.length > 0;
  }

  flyToTray(tag, fromNode, rect) {
    const slot = this.trayList.querySelector(`[data-tag="${CSS.escape(tag)}"]`);
    if (!slot || this.reduced || !rect || !rect.width || !fromNode) return;
    const to = slot.getBoundingClientRect();
    const ghost = fromNode.cloneNode(true);
    ghost.classList.add("tmv-ghost");
    Object.assign(ghost.style, { left: rect.left + "px", top: rect.top + "px" });
    ghost.style.setProperty("--card-w", rect.width + "px");
    this.root.append(ghost);
    slot.style.opacity = "0";
    const dx = to.left + to.width / 2 - (rect.left + rect.width / 2);
    const dy = to.top + to.height / 2 - (rect.top + rect.height / 2);
    const s = to.width / rect.width;
    const lift = Math.min(160, Math.abs(dy) * 0.4 + 60);
    let landed = false;
    const land = (bounce) => {
      if (landed) return;
      landed = true;
      ghost.remove();
      slot.style.opacity = "";
      if (bounce) slot.animate([{ transform: "scale(1.25)" }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.9,.3,1.2)" });
    };
    ghost
      .animate(
        [
          { transform: "none", opacity: 1 },
          { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - lift}px) scale(${(1 + s) / 2}) rotate(-6deg)`, opacity: 1, offset: 0.5 },
          { transform: `translate(${dx}px, ${dy}px) scale(${s})`, opacity: 0.9 },
        ],
        { duration: 560, easing: "cubic-bezier(.3,.1,.2,1)" }
      )
      .finished.then(() => land(true), () => land(false));
    // 背景分頁不跑動畫：最晚照樣落地
    setTimeout(() => land(false), 700);
  }
}
