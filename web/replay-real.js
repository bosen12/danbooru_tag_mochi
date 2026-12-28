/* 一、圖裡多常見：同時有這手牌的圖裡，每張牌出現在幾張。數字來自 /api/complete/ratios，每張牌的水位就是它。 */
import { CARD_SUIT_INFO } from "./cards.js";
import { RATINGS, RATING_LABEL, ratingBlocked } from "./rules/rating.js";
import { $, h, act, pct, put, bigN, btn, post, seg, say, viewHead, memo } from "./replay-kit.js";
import * as M from "./replay-motion.js";
import { mountData } from "./replay-data.js";

const ORDER = ["wear", "look", "pose", "scene", "style", "cast"];
// 只在某部作品裡才有的牌：「特別多」不排，不然整排都是校名。
const ONE_SERIES = /(high school|academy school|gakuen school|tracen|hasu no sora|nijigasaki) .*uniform|^horse|^rigging$|ship turret|horseshoe|school emblem|anchor symbol|official alternate/;
const FEW = 200;
const LEAD = "大家畫這種圖時，還會畫什麼。";

export function mountReal(ctx, root) {
  const { s, lib, zh } = ctx;
  const kept = memo(12);
  const open = new Set(), cells = new Map(), tides = new Map();
  let now = null, sort = "common", pop = "all", ctl = null, wait = 0, again = 0, startAt = 0, drawing = false, drawn = null, ready = Promise.resolve();
  const POP_OPTS = [
    ["all", "全部", "全站全部的圖"],
    ["hot", "熱門", "收藏數前 20% 的圖"],
    ["top", "頂尖", "收藏數前 3% 的圖，對齊 AI 補牌的「熱門氛圍」"],
  ];
  // 圖裡多常見的分級複選：null＝跟隨頂欄；有勾選時是 Set（至少留 1 個）。頂欄換分級時自動回到跟隨。
  let pick = null, lastTop = s.rating;
  const defaultRatings = () => (s.rating === "free" ? [...RATINGS] : [s.rating]);
  const activeRatings = () => (pick ? RATINGS.filter((r) => pick.has(r)) : defaultRatings());
  const realWall = () => (s.rating === "free" && !pick ? "explicit" : activeRatings().at(-1) || "general");
  const realAllowed = (tag) => lib.byTag.has(tag) && !ratingBlocked(lib.byTag.get(tag).item, realWall());
  const realHand = () => (pick ? s.hand.filter(realAllowed) : ctx.hand());
  const sameAsDefault = (set) => {
    const def = defaultRatings();
    return set.size === def.length && def.every((r) => set.has(r));
  };

  const small = h("small", {}), quiet = h("p", { class: "quiet real-quiet", hidden: true }), note = h("p", { class: "note", hidden: true }), body = h("div", { class: "tides" }), how = h("details", { class: "fine how real-how", hidden: true });
  const sorts = seg("排序", [["common", "最常出現", "圖裡最多的排前面"], ["linked", "特別多", "又常見、又比平常多的排前面"]], sort, (k) => ((sort = k), draw(true)));
  const tools = h("div", { class: "wall-tools" }, sorts);
  const head = viewHead("圖裡多常見", h("span", {}, LEAD), small, tools);
  const rNote = h("span", { class: "real-r-note quiet", hidden: true }, "目前圖庫將情色與色情合併計算");
  const rAll = h("button", { class: "link-btn real-r-act", type: "button", onclick: () => {
    const next = new Set(RATINGS);
    pick = sameAsDefault(next) ? null : next;
    drawScope();
    load();
  } }, "全選");
  const rReset = h("button", { class: "link-btn real-r-act", type: "button", hidden: true, onclick: () => {
    pick = null;
    drawScope();
    load();
  } }, "照頂欄");
  const rChips = RATINGS.map((r) => {
    const b = h("button", {
      class: "real-r-chip pressable",
      type: "button",
      "data-r": r,
      "aria-pressed": "false",
      onclick: () => {
        const next = new Set(activeRatings());
        if (next.has(r)) {
          if (next.size <= 1) {
            b.classList.remove("is-shake");
            void b.offsetWidth;
            b.classList.add("is-shake");
            return;
          }
          next.delete(r);
        } else {
          next.add(r);
        }
        pick = sameAsDefault(next) ? null : next;
        drawScope();
        load();
      },
    }, h("i", { class: "real-r-dot", "aria-hidden": "true" }), h("span", {}, RATING_LABEL[r]));
    return b;
  });
  const popBtns = POP_OPTS.map(([k, label, tip]) =>
    h("button", {
      class: "real-pop-btn pressable",
      type: "button",
      role: "radio",
      "data-pop": k,
      "aria-checked": String(pop === k),
      title: tip,
      onclick: () => {
        if (pop === k) return;
        pop = k;
        drawScope();
        load();
      },
    }, label)
  );
  const popWrap = h("div", { class: "real-pop-wrap", hidden: true },
    h("span", { class: "real-scope-sep", "aria-hidden": "true" }),
    h("span", { class: "real-scope-label" }, "人氣"),
    h("div", { class: "real-pop-seg", role: "radiogroup", "aria-label": "人氣" }, ...popBtns));
  const scope = h("div", { class: "real-scope" },
    h("span", { class: "real-scope-label" }, "統計分級"),
    h("div", { class: "real-r-group", role: "group", "aria-label": "統計分級" }, ...rChips),
    rAll, rReset, popWrap, rNote);
  function drawScope() {
    const active = activeRatings();
    const set = new Set(active);
    rChips.forEach((b) => b.setAttribute("aria-pressed", String(set.has(b.dataset.r))));
    rAll.hidden = active.length === RATINGS.length;
    rReset.hidden = pick === null;
    popWrap.hidden = !now?.hasPop;
    popBtns.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.pop === pop)));
    const halfQE = set.has("questionable") !== set.has("explicit");
    rNote.hidden = !(now?.mergedQE && halfQE);
    scope.hidden = !now && !!data.kind();
  }
  const data = mountData(ctx, { onReady: (fresh) => ((now = null), fresh && ((startAt = 1), cells.clear()), load(true).then(() => (startAt = 0))), onChange: () => ctx.visible("real") && ctx.drawGo(), retry: () => load(true) });
  root.append(head, scope, quiet, note, body, how, data.live);
  // 手機：牌飛進上面看不見的池子，所以按鈕上方浮一張說抽到什麼，點了回到池子。
  const chip = h("button", { class: "drawn-chip pressable", type: "button", hidden: true, onclick: () => $("pool-well").scrollIntoView({ behavior: M.calm() ? "auto" : "smooth", block: "center" }) });
  document.body.append(chip);

  /* ---------- 數字 ---------- */
  const key = () => JSON.stringify([realHand(), s.rating, pick ? activeRatings() : null, pop]);
  const read = (r) => ({ n: r.images, steps: r.steps, base: r.base, hand: r.hand, unknown: r.unknown || [], blocked: r.blocked || 0, mergedQE: !!r.mergedQE, hasPop: !!r.hasPop, popThresholds: r.popThresholds || {}, same: r.same || {}, map: new Map(r.cards.filter(([x]) => lib.byTag.has(x)).map(([x, k, b]) => [x, { tag: x, p: r.images ? k / r.images : 0, usual: r.base ? b / r.base : 0 }])) });
  const of = (tag) => now && (now.map.get(tag) || now.map.get(now.same[tag]));
  const lift = (x) => (x.usual ? x.p / x.usual : 0);
  const times = (x) => { const v = lift(x); return v >= 9.5 ? `多 ${Math.round(v)} 倍` : v >= 1.3 ? `多 ${+v.toFixed(1)} 倍` : ""; };
  const versus = (x) => (times(x) ? `有這些牌時${times(x)}` : lift(x) < 0.7 ? "比平常少見" : "跟平常差不多");

  async function load(force = false) {
    if (lastTop !== s.rating) {
      lastTop = s.rating;
      pick = null;
    }
    drawScope();
    const k = key(), hand = realHand();
    ctl?.abort();
    ctl = null;
    clearTimeout(wait);
    clearTimeout(again);
    if (!force && now?.key === k) return draw();
    if (!hand.length) return (now = null), draw(true);
    const hit = kept.get(k);
    if (hit && !force) return (now = hit), data.ok(), draw(true), after();
    const mine = (ctl = new AbortController());
    wait = setTimeout(() => ctl === mine && !now && !data.kind() && body.replaceChildren(ctx.emptyLine("正在數有這些牌的圖…")), 300);
    root.setAttribute("aria-busy", "true");
    let r;
    try {
      const bodyReq = { tags: hand.slice(0, 40), rating: s.rating, ...(pick ? { ratings: activeRatings() } : {}), ...(pop !== "all" ? { quality: pop } : {}) };
      const res = await post("/api/complete/ratios", bodyReq, { signal: mine.signal });
      r = await res.json().catch(() => null);
      if (!res.ok || !r?.ok) throw Object.assign(new Error(), { kind: "run" });
    } catch (err) {
      if (mine.signal.aborted) return;
      over(mine);
      now = null;
      data.fail(err.kind);
      return draw();
    }
    if (ctl !== mine) return;
    over(mine);
    if (!r.available) {
      now = null;
      data.missing(r);
      draw();
      // 正在整理：好了要自己出現。人在別的看法就先不問。
      if (r.reason === "building" || r.reason === "numpy") again = setTimeout(() => ctx.visible("real") && load(true), 1500);
      return ctx.views && after();
    }
    data.ok();
    now = kept.set(k, Object.assign(read(r), { key: k }));
    draw(true);
    after();
  }
  function over(mine) {
    if (ctl === mine) ctl = null;
    clearTimeout(wait);
    root.removeAttribute("aria-busy");
  }
  const after = () => {
    if (ctx.visible("real")) ctx.drawGo();
    ctx.views?.ai.realChanged();
  };

  /* ---------- 牌排 ---------- */
  function rows() {
    if (!now) return [];
    const by = Object.fromEntries(ORDER.map((x) => [x, []]));
    for (const x of now.map.values()) {
      const c = lib.byTag.get(x.tag);
      if (!by[c.suit] || ctx.inHand(x.tag) || !realAllowed(x.tag)) continue;
      if (sort === "common" ? x.p >= 0.005 : x.p >= 0.008 && lift(x) >= 1.3 && !ONE_SERIES.test(x.tag)) by[c.suit].push(x);
    }
    const rank = sort === "common" ? (x) => x.p : (x) => x.p * Math.log(lift(x));
    return ORDER.map((suit) => {
      const all = by[suit].sort((a, b) => rank(b) - rank(a) || (a.tag < b.tag ? -1 : 1));
      return { suit, all: all.length, list: all.slice(0, open.has(suit) ? 60 : 16) };
    }).filter((r) => r.list.length);
  }
  function cell(x, moving, live) {
    let n = cells.get(x.tag);
    if (!n) {
      const c = ctx.card(x.tag, { p: x.p });
      c.addEventListener("click", () => ctx.toggle(x.tag, c));
      cells.set(x.tag, (n = h("div", { class: "cell" }, c, h("div", { class: "cell-cap" }, h("b", { "data-no-i18n": "" }), h("small", {})))));
      n.dataset.p = x.p;
      if (cells.size > 500) for (const [k, v] of cells) if (cells.size > 300 && !v.isConnected && v !== n) cells.delete(k);
    }
    const [num, cap] = n.lastChild.children, was = +n.dataset.p;
    if (n.isConnected && (moving || !live)) act("water", n.firstChild, live ? was : startAt, x.p);
    else n.querySelector(".water").style.setProperty("--p", x.p);
    n.dataset.p = x.p;
    act("countTo", num, x.p, pct);
    say(cap, times(x) || (lift(x) < 0.7 ? "比平常少" : "跟平常差不多"));
    return n;
  }
  function tide(r) {
    let n = tides.get(r.suit);
    if (!n) {
      const { zh: name, glyph } = CARD_SUIT_INFO[r.suit];
      n = h("section", { class: "tide", "data-suit": r.suit, "aria-label": name },
        h("div", { class: "tide-head", "data-mo": r.suit, style: `--suit: var(--suit-${r.suit})` }, h("h3", {}, h("b", { class: "suit-glyph", "aria-hidden": "true" }, glyph), name),
          h("button", { class: "btn btn-small btn-ghost pressable", type: "button", title: `只從「${name}」照比例抽一張`, onclick: () => drawOne(r.suit) }, "抽一張"),
          h("button", { class: "link-btn tide-all", type: "button", onclick: () => (open.has(r.suit) ? open.delete(r.suit) : open.add(r.suit), draw()) })),
        h("div", { class: "tide-cards" }));
      tides.set(r.suit, n);
    }
    n.dataset.open = String(open.has(r.suit));
    const all = n.querySelector(".tide-all");
    all.hidden = r.all <= 8;
    all.setAttribute("aria-expanded", String(open.has(r.suit)));
    say(all, open.has(r.suit) ? "收起" : `全部 ${r.all}`);
    return n;
  }
  function drawQuiet() {
    const hand = realHand(), same = now ? hand.filter((x) => now.same[x] && now.same[x] !== x) : [];
    const lines = now ? [now.unknown.length && `${ctx.handText(now.unknown)}沒有圖的資料，沒算進去。`, ...same.map((x) => `「${zh(x)}」和「${zh(now.same[x])}」在圖裡是同一個標籤，算同一張。`), hand.length > 40 && "只算前 40 張牌。", now.blocked && `有 ${now.blocked} 張牌不能用，沒算進去。`].filter(Boolean) : [];
    quiet.hidden = !lines.length;
    if (quiet.dataset.text !== lines.join("|")) (quiet.dataset.text = lines.join("|")), quiet.replaceChildren(...lines.map((x) => h("span", {}, x)));
  }
  function draw(moving) {
    if (!ctx.visible("real")) return;
    const hand = realHand();
    drawScope();
    drawQuiet();
    drawChip();
    tools.hidden = how.hidden = !now;
    if (!hand.length) {
      note.hidden = true;
      small.textContent = "";
      return void body.replaceChildren(ctx.emptyLine(s.hand.length ? "這幾張都超過這個分級。換分級，或再放一張。" : "先放一張牌進合成池，這裡會列出大家畫這種圖時還會畫什麼。"));
    }
    if (!now) {
      note.hidden = true;
      small.textContent = "";
      if (data.kind() && data.box.parentElement !== body) body.replaceChildren(data.box);
      return;
    }
    const { n } = now, few = n < FEW, last = hand.at(-1);
    if (drawn) small.replaceChildren(h("b", {}, `抽到「${zh(drawn)}」`), "・越常見的越容易抽到");
    else say(small, `100 張有這些牌的圖裡，有幾張有它；照約 ${bigN(n)}張圖算`.replace("  ", " "));
    note.hidden = !few;
    if (few) note.replaceChildren(h("b", {}, n ? `有這幾張牌的圖只有約 ${bigN(n)} 張，不太準。` : "找不到同時有這幾張牌的圖。"), "拿掉一張會準一點。", hand.length > 1 ? h("button", { class: "link-btn", type: "button", onclick: () => ctx.toggle(last) }, `拿掉「${zh(last)}」`) : "");
    const list = rows(), live = new Set([...cells].filter(([, v]) => v.isConnected).map(([k]) => k));
    const apply = () => {
      if (!list.length) return body.replaceChildren(ctx.emptyLine(n ? "這些圖裡沒有哪張牌特別常出現。" : "少放一張牌再看。"));
      put(body, list.map(tide));
      for (const r of list) put(tides.get(r.suit).querySelector(".tide-cards"), r.list.map((x) => cells.get(x.tag) || cell(x)));
    };
    if (moving) act("reorder", [body], apply);
    else apply();
    for (const r of list) for (const x of r.list) cell(x, moving, live.has(x.tag));
    drawHow();
  }
  function drawHow() {
    const top = Math.max(now.base, 1), names = now.hand;
    const active = activeRatings();
    const parts = [];
    if (active.length < RATINGS.length) parts.push(active.map((r) => RATING_LABEL[r]).join("＋"));
    if (now.hasPop && pop === "hot") parts.push("熱門前 20%");
    else if (now.hasPop && pop === "top") parts.push("頂尖前 3%");
    const baseLabel = parts.length ? `全部的圖（${parts.join("・")}）` : "全部的圖";
    how.replaceChildren(h("summary", {}, "怎麼算的"),
      h("ol", { class: "steps" }, h("li", {}, h("span", {}, baseLabel), h("i", { style: "--v:1" }), h("b", {}, `約 ${bigN(now.base)} 張`)), names.map((x, i) => h("li", {}, h("span", {}, `有「${zh(x)}」`), h("i", { style: `--v:${Math.max(0.004, now.steps[i] / top)}` }), h("b", {}, `約 ${bigN(now.steps[i])} 張`)))),
      h("p", { class: "quiet" }, "一張一張加上去，圖越剩越少。最後剩下的那些圖裡，數每張牌出現在幾張。「多 3 倍」是跟平常比，平常是指全部的圖。"), data.keep);
  }

  /* ---------- 照比例抽一張 ---------- */
  function drawChip() {
    if (drawn && !ctx.inHand(drawn)) drawn = null;
    const on = !!drawn && ctx.visible("real");
    const text = on ? `抽到「${zh(drawn)}」・越常見的越容易抽到` : "";
    if (on && chip.dataset.tag !== drawn) {
      chip.replaceChildren(ctx.thumb(drawn), h("span", {}, text));
      chip.dataset.tag = drawn;
      chip.hidden = false;
      act("rise", [chip], { y: 10 });
    }
    chip.hidden = !on;
    if (!on) delete chip.dataset.tag;
  }
  /** 按比例挑一張：比例越高越容易中。only 是花色。 */
  async function drawOne(only) {
    if (drawing) return M.draw.skip?.();
    const pool = rows().flatMap((r) => (only && r.suit !== only ? [] : r.list)).filter((x) => x.p > 0);
    if (!pool.length) return;
    let u = Math.random() * pool.reduce((a, x) => a + x.p, 0);
    const pick = pool.find((x) => (u -= x.p) <= 0) || pool.at(-1), at = key();
    drawing = true;
    try {
      await act("draw", [...root.querySelectorAll(only ? `.tide[data-suit="${only}"] .card` : ".tide .card")], cells.get(pick.tag)?.querySelector(".card"), $("pool-well"));
    } finally {
      drawing = false;
    }
    if (key() !== at || ctx.inHand(pick.tag) || !ctx.visible("real")) return;
    drawn = pick.tag;
    ctx.setHand([...s.hand, pick.tag]);
  }
  async function redraw() {
    const x = drawn;
    if (drawing || !x) return;
    drawn = null;
    ctx.setHand(s.hand.filter((y) => y !== x));
    await ready;
    drawOne();
  }

  return {
    show: () => ((ready = load()), data.resume(), ready),
    hide() {
      ctl?.abort();
      ctl = null;
      clearTimeout(again);
      clearTimeout(wait);
      root.removeAttribute("aria-busy");
      chip.hidden = true;
      delete chip.dataset.tag;
      if (document.visibilityState === "hidden") data.stop();
    },
    /** 別的看法要這手牌的「圖裡 %」：沒有就順便去數（很快）。 */
    want: () => (now?.key === key() || ctl || (data.kind() && data.kind() !== "net") ? null : (ready = load())),
    has: () => !!now && now.key === key(),
    ratio(tag) {
      const x = now?.key === key() ? of(tag) || { p: 0, usual: 0, none: true } : null;
      return x && !x.none ? { ...x, versus: versus(x) } : null;
    },
    actions: () => [drawn && ctx.inHand(drawn) && btn("btn-ghost", "換一張", redraw, { title: `拿掉「${zh(drawn)}」，重抽一張` }), btn("btn-primary", "照比例抽一張", () => drawOne(), { disabled: !now?.n || !realHand().length, title: "越常見的越容易抽到" })],
  };
}
