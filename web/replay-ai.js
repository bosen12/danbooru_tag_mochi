/* 二、AI 多常補：拿這手牌真的去補很多次，數每張牌出現幾次（/api/complete/odds）。
   順序：先補 200 次 → 從現在連抽 N 次（40 遍，記得前面補過什麼）→ 手牌一次拿掉一張各補 100 次。
   切走會停，切回來接著算；自己按了停止就不再自己開始。 */
import { searchCards } from "./cards.js";
import { toast } from "./ui.js";
import { h, act, pct, put, pctN, say, btn, stopBtn, viewHead, memo, odds, wilson, differs } from "./replay-kit.js";
import { t, english } from "./i18n.js";
import { ratingBlocked } from "./rules/rating.js";

const RUN = 200, CHAINS = 40, ROUNDS_MAX = 30, DROP_RUNS = 100, DROP_MAX = 8, WANT_MAX = 6, PAIRS_MIN = 10;
const SOLO = "solo";
const LIVE_EVERY = 240; // 補牌中數字最快多久更新一次
const LIST_EVERY = 900; // 補牌中清單最快多久重排一次
const SUIT = { feature: "長相", clothing: "服裝", pose: "姿勢", env: "場景" };
/** 墨池帶過來的「不補」各是為什麼（app.js replayHandoff 的 skipWhy，一張牌一個字母）。z 是那張牌的花色。 */
const WHY = {
  b: () => "這張在你的廢字簍裡，所以不會補。",
  s: () => "這張在你的AI補牌跳過清單裡，所以不會補。",
  m: () => "你沒選男生，這張要有男生，所以不會補。",
  f: () => "你沒選女生，這張要有女生，所以不會補。",
  n: () => "你選了要有人物，這張是沒有人的畫面，所以不會補。",
  l: () => "你開了抽角色，長相留給角色決定，所以不會補。",
  g: (z) => `你勾了${z}群組，這張不在裡面，所以不會補。`,
  G: (z) => `你勾了${z}群組，這張在裡面：抽牌時會從群組抽，AI 不會補。`,
};
const next = (hands) => hands.reduce((m, x) => Math.max(m, x.chain + 1), 0);

export function mountAi(ctx, root) {
  const { s, lib, zh, card } = ctx;
  const kept = memo(4);
  let R = null; // 畫面上的那一份
  let N = null; // 正在算的新的一份（夠看了才換上去）
  let want = [], focus = "", auto = true, multi = false;
  let find = "", listN = 40, look = 20, rounds = 20;
  let ctl = null, plan = null, waiting = false, halted = false, fail = "", wait = 0, due = 0;
  let ranked = [], counts = new Map(), autoAt = "", shownRow = "", stageKey = "", stageP = null, sorted = 0, listKey = "", fineKey = "";

  const sub = h("small"), fast = h("small", { class: "gpu-on", hidden: true }, "顯示卡加速中"), stale = h("div", {}), quiet = h("p", { class: "quiet real-quiet", hidden: true });
  const list = h("ol", { class: "ai-list" });
  const search = h("input", { type: "search", placeholder: "找牌：中文或英文", "aria-label": "找想要的牌", autocomplete: "off", oninput: () => ((find = search.value.trim()), (listN = 40), drawList(true)) });
  const stage = h("div", { class: "ai-stage", "data-tilt": "off" }), why = h("section", { class: "why" }), fine = h("details", { class: "fine" });
  const top = h("div", { class: "ai-top" }, stage, h("section", { class: "ai-side", "aria-label": "AI 最常補的牌" }, h("div", { class: "ai-side-head" }, h("h3", {}, "AI 最常補的牌"), h("span", { class: "ai-legend" }, h("i", { class: "k-ai" }), "AI", h("i", { class: "k-real" }), "圖裡")), h("div", { class: "lib-search" }, search), list), why);
  const body = h("div", {}, top, fine), none = h("div", {});
  root.append(viewHead("AI 多常補", "按 AI補牌，最常補到誰。", [sub, fast]), stale, quiet, none, body);
  fine.addEventListener("toggle", () => fine.open && drawFine(true));

  /* ---------- 算 ---------- */
  const side = () => (ctx.avoiding() ? "on" : "off");
  /** 帶著最近抽過的牌時，下一次本來就會因為「避開重複」不同，開和關算兩份；從頭開始時第一次都一樣，不用重補。 */
  const keyNow = () => ctx.key(ctx.pastSize() && s.past && ctx.from.memory.hands.length ? side() : "");
  const blank = (key) => {
    const request = ctx.request();
    return { key, request, tags: request.tags, own: new Set([...ctx.hand(), ...s.hand]), hand: ctx.hand(), base: [], chains: { on: [], off: [] }, depth: 0, steady: {}, without: new Map(ctx.hand().length > 1 ? ctx.hand().slice(0, DROP_MAX).map((x) => [x, []]) : []), known: null, like: new Map() };
  };
  const enough = (r) => r.base.length >= RUN && r.chains[side()].length >= CHAINS * rounds && r.depth === rounds && [...r.without.values()].every((x) => x.length >= DROP_RUNS);

  async function draw(kind, runs, onHand) {
    const r = N || R, all = runs.reduce((n, x) => n + x.chains * (x.rounds || 1) + (x.resume || []).reduce((m, [, done]) => m + x.rounds - done.length, 0), 0);
    if (!all) return;
    plan = { kind, got: 0, all };
    paintBar();
    await odds({ ...r.request, runs }, { signal: ctl.signal, onKnown: (x) => (r.known = x), onGpu: (name) => ((plan.gpu = r.gpu = name), paintBar()), onWait: (on) => ((waiting = on), paintBar()), onHand: (k, x) => (plan.got++, onHand(k, x), soon()) });
  }
  const tagsOf = (r, minus) => r.tags.filter((x) => x !== minus);
  const runBase = (n) => { const r = N || R; return draw("runs", [{ tags: r.tags, chains: n, from: next(r.base), avoid: side() === "on" }], (_, x) => r.base.push(x)); };
  function runNext(sides) {
    const r = N || R;
    if (r.depth !== rounds) (r.depth = rounds), (r.chains = { on: [], off: [] }), r.like.clear();
    const ask = new Map(sides(r)), jobs = ["off", "on"].map((on) => [on, Math.max(0, ask.get(on) || 0), half(r, on)]).filter(([, k, resume]) => k || resume.length);
    return draw("next", jobs.map(([on, k, resume]) => ({ tags: r.tags, rounds, chains: k, from: next(r.chains[on]), avoid: on === "on", ...(resume.length ? { resume } : {}) })), (k, x) => r.chains[jobs[k][0]].push(x));
  }
  const missing = (r) => [[side(), Math.max(0, CHAINS - new Set(r.chains[side()].map((x) => x.chain)).size)]];
  function runDrops() {
    const r = N || R, jobs = [...r.without].map(([x, got]) => [x, DROP_RUNS - got.length, next(got)]).filter(([, k]) => k > 0);
    return draw("drop", jobs.map(([x, k, from]) => ({ tags: tagsOf(r, x), chains: k, from, avoid: side() === "on" })), (k, x) => r.without.get(jobs[k][0]).push(x));
  }
  /** 上次抽到一半的那幾遍（[第幾遍, 抽好的每一手]）：從斷掉的地方接著抽。每一遍是同時在抽的，
      以前整遍拿掉重抽，算到 604／800 切走再回來等於從 0 開始。 */
  function half(r, on) {
    const by = new Map();
    for (const x of r.chains[on]) (by.get(x.chain) || by.set(x.chain, []).get(x.chain))[x.turn - 1] = [...x.has];
    return [...by].filter(([, hands]) => hands.length < r.depth);
  }
  /** 一次一件，隨時能停，已算好的留著。 */
  async function run(job) {
    if (ctl || !(N || R)) return;
    const mine = (ctl = new AbortController());
    halted = false;
    fail = "";
    const r = N || R;
    ctx.drawGo();
    let bad = "";
    try {
      await job(r);
    } catch (err) {
      if (mine.signal.aborted) return;
      bad = err.kind || "run";
    }
    if (ctl !== mine) return;
    over();
    fail = bad;
    if (N && (N.base.length || bad)) swapIn();
    paint();
    ctx.drawGo();
  }
  const first = async (r) => {
    if (r.base.length < RUN) await runBase(RUN - r.base.length);
    await runNext(missing);
    await runDrops();
  };
  /** 大數字是連著按的平均：平均算好之後，多補的這 200 次也拿去連著按，才會更準。 */
  const moreRuns = async (r) => (enough(r) ? runNext(() => [[side(), Math.ceil(RUN / rounds)]]) : (await runBase(RUN), await runNext(missing), await runDrops()));
  const moreNext = () => run(() => runNext((r) => (r.chains[side()].length >= CHAINS * rounds ? [[side(), CHAINS]] : missing(r))));
  /** 開和關比：少的那邊補到一樣多；已經一樣多就兩邊各再抽一批。 */
  const moreDiff = () => run(() => runNext((r) => {
    const have = { off: next(r.chains.off), on: next(r.chains.on) }, to = Math.max(have.off, have.on, CHAINS) + (have.off === have.on && have.off ? CHAINS : 0);
    return ["off", "on"].map((x) => [x, to - have[x]]);
  }));
  function over() {
    ctl = plan = null;
    waiting = false;
  }
  function halt() {
    clearTimeout(wait);
    const old = ctl;
    over();
    old?.abort();
  }
  function stop() {
    if (!ctl) return;
    const r = N || R;
    halt();
    halted = true;
    if (N?.base.length) swapIn();
    toast(`停了，已補的 ${r.base.length} 次留著。`);
    paint();
    ctx.drawGo();
  }
  function swapIn() {
    R = kept.set(N.key, N);
    N = null;
    if (auto || !want.length) (want = []), (auto = true);
    want = want.filter((x) => !R.own.has(x));
    if (!want.includes(focus) && focus !== "all") focus = want.at(-1) || "";
    if (focus === "all" && want.length < 2) focus = want[0] || "";
  }
  function soon() {
    if (N && N.base.length >= 24) swapIn();
    due ||= setTimeout(() => ((due = 0), paint(true)), LIVE_EVERY);
  }

  function show(quick) {
    const key = keyNow(), hand = ctx.hand();
    clearTimeout(wait);
    if (!hand.length) return halt(), (R = N = null), (fail = ""), paint();
    ctx.views.real.want();
    if ((N || R)?.key !== key) {
      halt();
      halted = false;
      fail = "";
      const hit = kept.get(key);
      if (hit) (N = null), (R = hit), (stageP = null);
      else N = blank(key);
      if (R === N) R = null;
    }
    paint();
    ctx.drawGo();
    if (!ctl && !halted && !fail && !enough(N || R)) wait = setTimeout(() => run(first), quick ? 450 : 60);
  }

  /* ---------- 數 ---------- */
  const test = (set) => (x) => set.every((y) => x.has.has(y));
  const tally = (hands, set) => {
    const ok = test(set);
    let hit = 0;
    for (const x of hands) if (ok(x)) hit++;
    return { hit, n: hands.length, p: hands.length ? hit / hands.length : 0 };
  };
  /** 每一遍照順序看：到第 k 次為止補到過沒有、只看第 k 次。各遍一起往前抽，還沒抽到底時只算到大部分都抽到的那一次。 */
  function chainOf(set) {
    const ok = test(set), by = new Map();
    for (const x of R.chains[side()]) (by.get(x.chain) || by.set(x.chain, []).get(x.chain))[x.turn - 1] = ok(x);
    const all = [...by.values()], past = (k) => all.filter((r) => r.length >= k);
    let reach = R.depth;
    while (reach && past(reach).length < Math.max(PAIRS_MIN, past(1).length * 0.8)) reach--;
    const each = [], once = [];
    for (let k = 1; k <= reach; k++) {
      const got = past(k);
      each.push(got.filter((r) => r[k - 1]).length / got.length);
      once.push(Math.max(once.at(-1) || 0, got.filter((r) => r.slice(0, k).some(Boolean)).length / got.length));
    }
    const full = past(reach);
    let last = 0, twice = 0;
    for (const r of all) for (let i = 1; i < r.length; i++) if (r[i - 1]) last++, r[i] && twice++;
    return { reach, each, once, n: full.length, mean: full.length ? full.reduce((a, r) => a + r.slice(0, reach).filter(Boolean).length, 0) / full.length : 0, again: last >= 15 ? twice / last : null };
  }
  /** 連著按的平均：只算每一遍都按滿的那些。一遍一遍還在抽時留著上一份，數字才不會跟著跳；沒有就是還沒算完。 */
  function steady() {
    const hands = R.chains[side()], old = R.steady[side()];
    if (plan?.kind === "next" || !hands.length || (old?.hands === hands && old.size === hands.length)) return old;
    const by = new Map(), counts = new Map();
    for (const x of hands) (by.get(x.chain) || by.set(x.chain, []).get(x.chain))[x.turn - 1] = x;
    const runs = [...by.values()].filter((r) => r.length === R.depth && !r.includes(undefined));
    if (runs.length < CHAINS * 0.75) return old;
    for (const r of runs) for (const x of r) for (const y of x.has) counts.set(y, (counts.get(y) || 0) + 1);
    return (R.steady[side()] = { hands, size: hands.length, runs, counts, depth: R.depth, n: runs.length * R.depth, seen: new Map() });
  }
  /** 這幾張在連著按時：平均多常出現、第 2 次起多常出現、通常第幾次先補到。 */
  function often(set) {
    const key = set.join();
    if (!avg || avg.seen.has(key)) return avg?.seen.get(key);
    const ok = test(set), firsts = [];
    let hit = 0, first = 0;
    for (const r of avg.runs) {
      const at = r.findIndex(ok);
      firsts.push(at < 0 ? Infinity : at + 1);
      if (!at) first++;
      for (const x of r) if (ok(x)) hit++;
    }
    const out = { hit, p: hit / avg.n, later: (hit - first) / (avg.n - avg.runs.length), depth: avg.depth, first: firsts.sort((a, b) => a - b)[Math.ceil(firsts.length / 2) - 1] };
    avg.seen.set(key, out);
    return out;
  }
  let avg, countedOf = null, countedN = -1, counted = 0;
  /** 每張牌出現幾次：連著按的平均算好了就用它，還沒就先用第一次按的。大卡、清單、挑好的那幾顆都是同一份。 */
  function count() {
    const old = avg;
    avg = steady();
    if (countedOf === R && avg === old && (avg || countedN === R.base.length)) return; // 沒有多出新的次數
    countedOf = R;
    countedN = R.base.length;
    counted++;
    counts = avg?.counts || new Map();
    if (!avg) for (const x of R.base) for (const y of x.has) counts.set(y, (counts.get(y) || 0) + 1);
    ranked = [...counts].filter(([x]) => !R.own.has(x) && lib.byTag.has(x)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  }
  const rate = (x) => (R?.base.length ? (counts.get(x) || 0) / (avg?.n || R.base.length) : 0);
  const real = (x) => (R && R.key === keyNow() ? ctx.views.real.ratio(x)?.p ?? null : null);
  /** 最近在墨池剛抽過它。 */
  const justHad = (set) => s.past && ctx.pastSize() > 0 && set.some((x) => ctx.from.memory.avoid.includes(x));

  /** 一進來先看哪一張：AI 補的比圖裡多最多的那張，正好回答「為什麼老是它」。幾乎每次都有的不算，看不出重點。 */
  function headline() {
    const pics = ranked.filter(([x]) => x !== SOLO && ctx.assets.art(x)), gap = (x) => rate(x) - real(x);
    const odd = pics.filter(([x]) => real(x) != null && rate(x) >= 0.15 && rate(x) <= 0.95 && gap(x) > 0).sort((a, b) => gap(b[0]) - gap(a[0]));
    return (odd[0] || pics[0] || ranked[0])?.[0];
  }

  /* ---------- 畫 ---------- */
  function paintBar() {
    if (!ctx.visible("ai")) return;
    const r = N || R, a = r && r === R ? steady() : null;
    say(sub, !r ? "" : waiting ? "上一份還在收尾，等它結束就接著抽…" : plan?.kind === "runs" ? (a ? `正在補，${plan.got}／${plan.all} 次` : `先看第一次按的，已補 ${plan.got}／${plan.all} 次，越來越準`) : plan?.kind === "next" ? (a ? `正在連著按，${plan.got}／${plan.all} 次，好了會更準` : `先看第一次按的；正在算連著按的平均，${plan.got}／${plan.all} 次`) : plan?.kind === "drop" ? `正在比是哪張牌帶來的，${plan.got}／${plan.all} 次` : a ? `% 是連著按時，平均每次會補到它的機會；試了 ${a.n} 次` : r.base.length ? `% 是第一次按會補到它的機會；試了 ${r.base.length} 次` : "% 是按一次會補到它的機會");
    fast.hidden = !plan?.gpu;
    if (plan?.gpu) fast.title = plan.gpu;
    const b = document.querySelector("#go-actions .stop-btn");
    if (b && plan) b.style.setProperty("--v", plan.got / plan.all), say(b.lastChild, `${plan.got}／${plan.all} 次`);
  }
  function paint(live = false) {
    if (!ctx.visible("ai")) return;
    paintBar();
    const hand = ctx.hand();
    root.dataset.real = String(!!R && R.key === keyNow() && ctx.views.real.has());
    stale.replaceChildren(...[fail && ctx.failNote(fail, () => ((fail = ""), run(first))), R && N && !fail && h("p", { class: "note" }, h("b", {}, "合成池或規則換過了。"), "正在重新補，好了會自己換；下面還是", R.hand.length ? `${ctx.handText(R.hand)}的結果。` : "上一次的結果。"), halted && !fail && R && !enough(R) && h("p", { class: "note" }, h("b", {}, "停下來了。"), "已補好的都在下面。", btn("btn-small", "接著算", () => run(first)))].filter(Boolean));
    const ask = (N || R)?.known, lost = ask ? hand.filter((x) => !ask.has(x) && !ask.has(x.replace(/_/g, " "))) : [];
    quiet.hidden = !lost.length;
    say(quiet, lost.length ? `補牌模型沒學過${ctx.handText(lost)}，這次沒有送進去算，也不會補出來。` : "");
    body.hidden = !R?.base.length;
    none.hidden = !body.hidden;
    if (body.hidden) return void none.replaceChildren(!hand.length ? ctx.emptyLine(s.hand.length ? "這幾張都超過這個分級。換分級，或再放一張。" : "先放一張牌進合成池，這裡會列出 AI 最常補的牌。") : fail ? "" : ctx.emptyLine("正在補，第一批數字馬上就到…"));
    count();
    // 自己挑的那張只在這幾個時候換：剛有數字、圖的比例到了、200 次補完、連著按的平均算好。中間不跟著名次跳。
    const phase = `${R.key}|${root.dataset.real}|${plan?.kind === "runs"}|${!!avg}`;
    if (auto && R.key === keyNow() && R.base.length >= 20 && (!want.length || phase !== autoAt)) {
      const best = headline();
      if (best) (autoAt = phase), (want = [(focus = best)]);
    }
    drawStage(live);
    drawList(false, live);
    if (auto) showRow();
    drawWhy();
    drawFine();
  }

  /** 設定不讓它補的話，說出是哪一個設定；不是設定的關係就是空的。 */
  function whyNot(x) {
    const { exclude, rating, fill = {} } = R.request, it = lib.byTag.get(x)?.item, from = ctx.from;
    if (!it) return "";
    if (it.section === "quality" || it.group === "character") return "AI補牌不補角色和畫質詞。想要就自己放進合成池。";
    if ((R.off ||= new Set(exclude)).has(x)) {
      if (ratingBlocked(it, rating === "free" ? "explicit" : rating)) return "這張超過你選的分級，所以不會補。";
      const at = from ? from.skip.indexOf(x) : -1;
      if (at < 0 && from?.heatSkip.includes(x)) return "照你選的尺度，這張不會補。";
      return WHY[from?.skipWhy?.[at]]?.(SUIT[it.section] || "") || "照你在墨池的設定，這張不會補。"; // 舊的分頁帶來的沒寫原因
    }
    if (fill.section in SUIT && fill.section !== it.section) return `你選了只補${SUIT[fill.section]}，所以這張不會補。`;
    const eras = Array.isArray(it.era) ? it.era : [];
    return fill.era && !fill.eraMix && eras.length && !eras.includes("any") && !eras.includes(fill.era) ? "這張是別的時代的牌，跟現在的時代不合，所以不會補。" : "";
  }
  /** 一張都沒補到，又找得到是哪個設定擋的。 */
  function shut(set, hit) {
    const x = hit || often(set)?.hit ? null : set.find(whyNot);
    return !x ? "" : set.length > 1 ? `「${zh(x)}」照現在的設定不會補，所以不會一起出現。` : whyNot(x);
  }
  const numOf = (p) => (p >= 0.995 ? ">99" : p < 0.01 ? "<1" : p < 0.1 ? String(+(p * 100).toFixed(1)) : String(Math.round(p * 100)));

  /** 大卡旁邊那幾句。大數字是連著按的平均，圖裡的比例也拿它比；還沒算好時先用第一次按的、寫明，也先不下評語。0% 的牌只留一句。 */
  function words(set, { hit, n, p }, a) {
    const all = set.length > 1, it = all ? "這幾張" : "它";
    if (R.known && set.some((x) => !R.known.has(x))) return { p: 0, word: "補不到", line: all ? "裡面有補牌模型沒學過的牌，補不出來。" : "補牌模型沒學過這張牌，不會補出來。想要就自己放進合成池。" };
    const no = shut(set, hit);
    if (no) return { p: 0, word: "不會補", line: no };
    if (!hit && !a?.hit) return { p: 0, word: "這次很難", line: a ? `試了 ${n} 次都沒補到；連按 ${a.depth} 次也多半補不到。想要就自己放進合成池。` : `試了 ${n} 次都沒補到。` };
    if (!a) return { p, num: numOf(p), line: all ? `第一次按，有 ${pct(p)} 會同時補到這幾張。` : `第一次按，有 ${pct(p)} 會補到它。`, usual: ctl ? "正在算連著按的平均，好了會換。" : "連著按的平均還沒算完。" };
    if (a.p >= 0.985) return { p: a.p, word: "幾乎每次", line: `按 AI補牌，幾乎每次都有${it}。` };
    const never = a.first === Infinity, times = Math.round(a.p * a.depth);
    const out = { p: a.p, num: numOf(a.p), line: never ? `連按 ${a.depth} 次，多半補不到${it}。` : all ? `連按 ${a.depth} 次，大約有 ${times} 次會同時補到這幾張。` : `連按 ${a.depth} 次，大約有 ${times} 次會補到它。` };
    const gap = Math.abs(p - a.later) >= 0.15 && Math.max(p, a.later) >= 1.5 * Math.min(p, a.later); // 第一次和之後差很多
    if (p < 0.12 && a.first <= 6 && a.later >= 1.5 * p) out.usual = justHad(set) ? `最近剛出過，所以下一次很難；通常第 ${a.first} 次會補到。` : `第一次不容易；通常第 ${a.first} 次會補到。`;
    else if (gap) out.usual = `${p >= 0.985 ? "第一次幾乎都有" : `第一次有 ${pct(p)}`}，${a.later < 0.01 ? "之後幾乎沒有" : `之後每次約 ${pct(a.later)}`}。`;
    else if (!never) out.usual = a.first === 1 ? "通常第 1 次就會補到。" : `通常第 ${a.first} 次會補到。`;
    const other = all ? null : real(set[0]);
    if (other != null) {
      const r = other ? a.p / other : Infinity;
      // 補到的次數少，倍數很容易晃：不到 15%、不到 30 次的只列兩個數字，不下斷語。
      out.verdict = a.p < 0.15 || a.hit < 30 ? `AI 補到 ${pct(a.p)}，圖裡 ${pctN(other)}。` : r >= 3 ? "AI 特別愛補這張，不是大家都這樣畫。" : r >= 1.4 ? "AI 比大家更常用它。" : r > 0.7 ? "跟大家畫的差不多。" : "大家比 AI 更常畫它。";
    }
    return out;
  }
  const setOf = () => (focus === "all" ? want : focus ? [focus] : []);
  let ui = null;
  function drawStage(live) {
    const set = setOf();
    if (!set.length) return;
    const all = focus === "all", w = words(set, tally(R.base, set), often(set)), other = all ? null : real(set[0]);
    const key = [focus, want, multi, !!w.word, !!w.verdict, !!w.usual, other == null, R.key].join("|"), changed = stageKey !== key, turned = changed && stageKey && stageKey.split("|")[0] !== String(focus), was = stageP;
    stageP = w.p;
    if (changed) {
      const names = ui && turned ? { name: ui.name.textContent } : {}, had = stage.contains(document.activeElement) && document.activeElement.dataset.k;
      stageKey = key;
      const chipOf = (x) => h("span", { class: "want-chip", "data-on": focus === x }, h("button", { type: "button", "data-k": `f-${x}`, "aria-pressed": String(focus === x), onclick: () => look1(x) }, zh(x), h("small", { "data-no-i18n": "" })), want.length > 1 ? h("button", { type: "button", class: "want-x", "aria-label": `不查「${zh(x)}」`, onclick: () => drop(x) }, "×") : "");
      ui = { water: h("i", { class: "water", "aria-hidden": "true" }), name: h("h3", {}, all ? "同一次全部都有" : zh(set[0])), num: h("span", { "data-no-i18n": w.word ? null : "" }), line: h("p", { class: "ai-line" }), usual: w.usual ? h("p", { class: "ai-line ai-usual" }) : null, verdict: w.verdict ? h("p", { class: "ai-verdict" }) : null, real: other == null ? null : h("span", { class: "real-line" }, h("b", {})), beside: other == null ? null : h("p", { class: "real-beside" }), chips: want.map(chipOf) };
      stage.replaceChildren(ui.water, ui.real || "",
        h("div", { class: "want" }, h("span", { class: "want-label" }, "想補到"), ui.chips,
          want.length > 1 ? h("span", { class: "want-chip", "data-on": all }, h("button", { type: "button", "data-k": "f-all", "aria-pressed": String(all), onclick: () => look1("all") }, "同一次都有")) : "",
          h("button", { class: "want-add", type: "button", "data-k": "add", "aria-pressed": String(multi), title: "再從清單點幾張，一起查", onclick: () => ((multi = !multi), (auto = false), paint(), multi && search.focus()) }, multi ? "從清單點牌…" : "＋ 再加一張")),
        h("div", { class: "ai-main" },
          all ? h("div", { class: "ai-pics" }, want.slice(0, 3).map((x) => card(x, { as: "div" }))) : card(set[0], { as: "div" }),
          h("div", { class: "ai-say" }, ui.name, h("p", { class: "ai-big", "data-word": w.word ? "" : null }, ui.num, w.word ? "" : h("small", { "data-no-i18n": "" }, "%")), ui.line, ui.usual, ui.verdict, ui.beside)));
      if (had) stage.querySelector(`[data-k="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
      if (turned) {
        const name = ui.name.textContent;
        ui.name.textContent = names.name;
        act("swap", ui.name, name);
        act("rise", stage.querySelectorAll(".ai-main .card"), { y: 12, step: 40 });
      }
    }
    if (was != null && was !== w.p && !live) act("water", stage, was, w.p);
    else ui.water.style.setProperty("--p", w.p);
    if (w.word) say(ui.num, w.word);
    else if (turned && /^\d/.test(w.num) && was != null) {
      const f = (v) => (w.p < 0.1 ? String(+v.toFixed(1)) : String(Math.round(v)));
      act("countTo", ui.num, was * 100, f);
      act("countTo", ui.num, w.p * 100, f);
    } else if (ui.num.textContent !== w.num) ui.num.textContent = w.num;
    say(ui.line, w.line);
    if (ui.usual) say(ui.usual, w.usual);
    if (ui.verdict) say(ui.verdict, w.verdict);
    if (ui.real) {
      ui.real.style.setProperty("--real", Math.max(0.012, Math.min(0.97, other)));
      say(ui.real.firstChild, `圖裡 ${pctN(other)}`);
      say(ui.beside, `圖裡 ${pctN(other)}`);
    }
    want.forEach((x, i) => say(ui.chips[i].querySelector("small"), pct(rate(x))));
    if (changed) stage.setAttribute("aria-label", `${t(ui.name.textContent)}${english ? ": " : "，"}${t(w.line)}`);
  }
  function look1(x) {
    auto = false;
    focus = x;
    paint();
  }
  function drop(x) {
    want = want.filter((y) => y !== x);
    if (focus === x || want.length < 2) focus = want.at(-1);
    paint();
  }
  function pick(x) {
    if (R.own.has(x)) return;
    if (want.includes(x) && focus === x && want.length > 1) return drop(x);
    if (multi && !want.includes(x) && want.length >= WANT_MAX) return toast(`一起查最多 ${WANT_MAX} 張。`);
    if (auto && !multi) want = [];
    auto = false;
    if (!want.includes(x)) want = multi ? [...want, x] : [x];
    focus = x;
    paint();
    // 清單在大卡下面的寬度（手機、窄視窗）：捲回去看結果。
    const y = stage.getBoundingClientRect(), edge = ctx.mastBottom();
    if (y.top < edge || y.top > innerHeight - 160) scrollBy({ top: y.top - document.querySelector(".mast").offsetHeight - 10, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  const rowsOf = new Map();
  let listSig = "", listDue = false; // 清單上次照什麼畫的；名次還等著重排
  function drawList(force, live) {
    if (!R) return;
    // 抽手時一直叫到這裡：次數、比例、看著的牌都沒變就不用碰清單。
    const shown = ctx.views.real.has() && R.key === keyNow(), sig = [counted, shown, want, focus, find, listN].join("|");
    if (live && !force && !listDue && sig === listSig) return;
    listSig = sig;
    const clock = performance.now(), held = list.matches(":hover") || list.contains(document.activeElement);
    let tags = find ? searchCards([...lib.byTag.values()].filter((c) => ctx.allowed(c.tag)), find.toLowerCase()).list.slice(0, 400).map((c) => c.tag) : ranked.map(([x]) => x);
    if (find) tags = tags.map((x, i) => [x, i]).sort((a, b) => rate(b[0]) - rate(a[0]) || a[1] - b[1]).map(([x]) => x);
    const order = tags.slice(0, listN), key = find + "|" + listN + "|" + R.key;
    // 補牌中名次一直跳：隔一下才重排，滑鼠或焦點在上面時先不動，只換數字。
    const move = force || !live || !list.childElementCount || (!held && clock - sorted > LIST_EVERY);
    listDue = !move;
    if (move) {
      sorted = clock;
      const top = list.scrollTop, on = list.contains(document.activeElement) ? document.activeElement : null;
      for (const x of order) if (!rowsOf.has(x)) {
        const num = h("b", { "data-no-i18n": "" }), pic = h("small", {}), bar = h("span", { class: "ai-bar" }, h("i", {}));
        const b = h("button", { class: "ai-row", type: "button", onclick: () => pick(x) }, ctx.thumb(x), h("span", { class: "ai-name" }, zh(x)), bar, h("span", { class: "ai-num" }, num, pic));
        rowsOf.set(x, { node: h("li", { "data-tag": x }, b), b, num, pic, bar });
      }
      const nodes = order.map((x) => rowsOf.get(x).node);
      if (tags.length > listN) nodes.push(h("li", {}, h("button", { class: "btn btn-small btn-ghost ai-more", type: "button", onclick: () => ((listN += 60), drawList(true)) }, "再列一些")));
      if (!order.length) nodes.push(h("li", { class: "lib-empty" }, find ? `找不到「${find}」。` : "還沒補到牌。"));
      if (nodes.length !== list.childElementCount || nodes.some((n, i) => list.children[i] !== n)) {
        put(list, nodes);
        on?.isConnected && on.focus({ preventScroll: true });
        list.scrollTop = top;
      }
      if (listKey && listKey !== key) act("rise", [...list.children].slice(0, 14), { y: 8, step: 14 });
      listKey = key;
    }
    for (const n of list.children) {
      const x = n.dataset.tag, r = rowsOf.get(x);
      if (!r) continue;
      const own = R.own.has(x), p = own ? 1 : rate(x), other = shown ? ctx.views.real.ratio(x)?.p ?? null : null;
      const now = [own, p, other, want.includes(x), focus === x].join("|");
      if (r.now === now) continue; // 這一列跟畫面上一樣
      r.now = now;
      r.b.setAttribute("aria-pressed", String(want.includes(x)));
      r.b.dataset.on = String(focus === x);
      r.b.disabled = own;
      r.bar.style.cssText = `--ai:${p};--real:${other || 0}`;
      r.bar.dataset.real = String(other != null);
      if (own) say(r.num, "在池裡");
      else r.num.textContent = pct(p);
      say(r.pic, other == null ? "" : `圖裡 ${pctN(other)}`);
    }
  }

  /** 看著的那張在清單裡要看得到（只捲清單，不捲頁面）。 */
  function showRow() {
    const r = rowsOf.get(focus)?.node;
    if (!r?.isConnected || shownRow === focus) return;
    shownRow = focus;
    const y = r.offsetTop - list.offsetTop;
    if (y < list.scrollTop || y + r.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = y - list.clientHeight / 3;
  }

  function drawWhy() {
    const set = setOf(), now = tally(R.base, set), no = R.known && set.some((x) => !R.known.has(x)) ? "模型沒學過它，跟手牌沒有關係。" : shut(set, now.hit) && "是設定擋掉的，跟手牌沒有關係。", more = h("p", { class: "why-more" }, "想讓它別一直出現？", h("button", { class: "link-btn", type: "button", onclick: () => ctx.go("series", { focus: true }) }, "看「避開重複」開和關差在哪"));
    const got = [...R.without].filter(([, x]) => x.length >= 20).map(([x, hands]) => { const y = tally(hands, set); return { x, ...y, gap: now.p - y.p, real: differs(now.hit, now.n, y.hit, y.n) }; }).sort((a, b) => b.gap - a.gap);
    const few = R.hand.length > DROP_MAX ? h("p", { class: "quiet" }, `手牌太多，只比前 ${DROP_MAX} 張。`) : "";
    if (!got.length) return void why.replaceChildren(h("h3", {}, "是哪張牌帶來的"), h("p", {}, no || (R.hand.length < 2 ? "手牌只有一張，沒有可以比的。" : halted || fail ? "還沒比完，按「接著算」就會繼續。" : "等一下會一張一張拿掉手牌再補，看少掉多少。")));
    // 100% 掉到 96% 量得出來，但不能叫「它帶來的」：要少 10 個百分點，或少掉一半。掉得跟最多的那張差不多的也算。
    const matters = (gap) => gap >= 0.1 || (gap > 0 && gap >= now.p / 2);
    const main = got.filter((x) => x.real && matters(x.gap) && !differs(x.hit, x.n, got[0].hit, got[0].n)), up = got.filter((x) => x.real && x.gap < 0).at(-1);
    const names = (l) => l.map((x) => `「${zh(x.x)}」`).join("、");
    const text = no ? [no] : main.length > 1 ? [h("b", {}, main.length === 2 ? "兩張一起才會帶出它：" : "這幾張一起才會帶出它："), `${names(main)}，少一張就掉很多。`]
      : main.length ? [h("b", {}, `主要是${names(main)}。`), `拿掉它，第一次按會補到的機會從 ${pct(now.p)} 掉到 ${pct(main[0].p)}。`]
      : up ? [`拿掉「${zh(up.x)}」，第一次按反而比較容易補到，從 ${pct(now.p)} 變成 ${pct(up.p)}。`]
      : !now.hit && often(set)?.hit ? ["第一次按都沒補到它，拿掉哪一張都比不出來。"]
      : !now.hit ? ["這手牌很難補到它，拿掉哪一張都一樣。"]
      : now.hit < 10 && now.p < 0.1 ? [`才補到 ${now.hit} 次，看不出是哪張牌帶來的。`]
      : ["拿掉哪一張都差不多，不是靠某一張帶來的。"];
    const bars = now.hit || up ? h("div", { class: "why-bars" }, [["第一次按", now.p, false], ...got.map((x) => [`拿掉「${zh(x.x)}」`, x.p, main.includes(x)])].map(([a, p, fall]) => h("div", { class: "why-row" }, h("span", {}, a), h("span", { class: "why-bar", style: `--v:${p};--was:${now.p}`, "data-fall": fall }, h("i", {})), h("b", { "data-no-i18n": "" }, pct(p))))) : "";
    const sig = why.dataset.sig, key = JSON.stringify([focus, want, got.map((x) => [x.x, x.hit, x.n]), now, text]);
    if (sig === key) return;
    why.dataset.sig = key;
    why.replaceChildren(h("h3", {}, "是哪張牌帶來的"), h("p", {}, text), bars, few, no ? "" : more);
    if (sig && JSON.parse(sig)[0] !== focus) act("rise", why.querySelectorAll(".why-row"), { y: 8, step: 14 });
  }

  /* ---------- 看細節 ---------- */
  const nIn = h("input", { type: "number", inputmode: "numeric", min: 2, max: ROUNDS_MAX, value: rounds, "aria-label": `連抽幾次，2 到 ${ROUNDS_MAX}`, onchange: () => { rounds = Math.min(ROUNDS_MAX, Math.max(2, Math.round(+nIn.value) || 20)); nIn.value = rounds; drawFine(true); }, oninput: () => ((nGo.textContent = `連抽 ${Math.min(ROUNDS_MAX, Math.max(2, Math.round(+nIn.value) || 20))} 次`)), onkeydown: (e) => e.key === "Enter" && (nIn.blur(), nGo.click()) });
  const nGo = h("button", { class: "btn btn-small pressable", type: "button", onclick: () => (plan?.kind === "next" ? stop() : (look = rounds, moreNext())) });
  const nSay = h("span", { class: "quiet" }), nBar = h("i", { class: "mini-bar" });
  const nHead = h("div", { class: "next-head" }, h("h4", {}, h("span", {}, "接下來"), nIn, h("span", {}, "次")), nGo, nSay, nBar);
  const read = h("p", { class: "fine-read" }), bars = h("div", { class: "tank", "aria-hidden": "true" }), range = h("input", { type: "range", min: 1, "aria-label": "看按到第幾次", oninput: () => ((look = +range.value), lookAt()) });
  const nextText = h("p", { class: "quiet" }), triesHead = h("h4", {}), triesRead = h("p", { class: "fine-read" }), tiles = h("div", { class: "tiles", "aria-hidden": "true" }), triesText = h("p", { class: "quiet" });
  const diff = h("section", { class: "ai-diff" }), howList = h("ul", {});
  const setting = h("p", { class: "quiet" }), engineNote = h("p", { class: "quiet" });
  fine.append(h("summary", {}, "看細節"), h("div", { class: "fine-grid" }, h("section", { class: "next" }, nHead, read, bars, range, nextText, h("p", { class: "tank-key" }, h("i", { class: "k-ai" }), "到這次為止補到過", h("i", { class: "k-each" }), "只看那一次"), engineNote, setting), h("section", {}, triesHead, triesRead, tiles, triesText)), diff, h("details", { class: "how" }, h("summary", {}, "怎麼算的"), howList));
  let facts = null;
  function lookAt() {
    if (!facts?.reach) return;
    const n = Math.min(look, facts.reach), p = facts.once[n - 1];
    [...bars.children].forEach((b, i) => ((b.dataset.on = String(i < n)), (b.dataset.now = String(i === n - 1))));
    const a = `按到第 ${n} 次為止，`, b = p >= 0.995 ? "幾乎一定補到過" : `有 ${pct(p)} 補到過`, c = `只看第 ${n} 次：${pct(facts.each[n - 1])}`;
    if (read.childElementCount !== 3) read.replaceChildren(h("span", {}), h("b", {}), h("small", {}));
    [a, b, c].forEach((x, i) => say(read.children[i], x));
    range.value = n;
    range.setAttribute("aria-valuetext", t(a) + t(b));
  }
  function drawFine(force) {
    if (!fine.open || !R) return;
    const set = setOf();
    if (!set.length) return;
    const run = plan?.kind === "next", fresh = R.depth !== rounds, ch = (facts = chainOf(set)), now = tally(R.base, set), n = R.base.length;
    nIn.disabled = !!ctl;
    say(nGo, run ? "停止" : fresh ? `連抽 ${rounds} 次` : "再抽一批，更準");
    nGo.disabled = !!ctl && !run;
    nGo.dataset.new = String(!run && fresh);
    say(nSay, run ? `正在連抽，${plan.got}／${plan.all} 次` : ch.n ? `已連抽 ${next(R.chains[side()])} 遍，最多看 ${ROUNDS_MAX} 次` : "還沒連抽");
    nBar.hidden = !run;
    if (run) nBar.style.setProperty("--v", plan.got / plan.all);
    bars.hidden = range.hidden = read.hidden = nextText.hidden = !ch.reach;
    if (ch.reach) {
      if (bars.childElementCount !== ch.reach) bars.replaceChildren(...ch.once.map((_, i) => h("i", { onclick: () => ((look = i + 1), lookAt()) }, h("em", {}), i % 5 === 4 || !i ? h("span", { "data-no-i18n": "" }, i + 1) : "")));
      ch.once.forEach((v, i) => bars.children[i].style.setProperty("--v", v) || bars.children[i].style.setProperty("--e", ch.each[i]));
      range.max = ch.reach;
      lookAt();
      const [lo, hi] = wilson(Math.round(ch.once.at(-1) * ch.n), ch.n);
      nextText.replaceChildren(h("span", {}, `連按 ${ch.reach} 次，有 ${pct(ch.once.at(-1))} 至少補到一次（大概 ${pct(lo)}～${pct(hi)}）。`), h("span", {}, `${ch.reach} 次裡大概出現 ${+ch.mean.toFixed(1)} 次。`), ch.again == null ? "" : h("span", {}, ch.again < 0.08 ? "剛出過的牌，下一次幾乎不會再出現。" : `剛出過，下一次又出現的機會 ${pct(ch.again)}。`));
    }
    say(engineNote, ctx.engineFirst() ? "你在墨池選引擎先抽：底牌每次重抽。這裡用池中的牌起手，當參考。" : "");
    say(setting, side() === "on" ? "「避開重複」現在是開的，這裡照開的算。" : "「避開重複」現在是關的，這裡照關的算。");
    const [lo, hi] = wilson(now.hit, n);
    say(triesHead, `第一次按，試了 ${n} 次`);
    triesRead.replaceChildren(h("span", {}, `補到 ${now.hit} 次。`), h("small", {}, now.hit ? `次數有限，真正大概在 ${pct(lo)}～${pct(hi)}` : `一次都沒有，機會應該低於 ${pct(3 / n)}`));
    const tail = R.base.slice(-200), ok = test(set), tileKey = [focus, want, n, R.key].join("|");
    if (force || fineKey !== tileKey) {
      while (tiles.childElementCount < tail.length) tiles.append(h("i", {}));
      while (tiles.childElementCount > tail.length) tiles.lastChild.remove();
      tail.forEach((x, i) => (tiles.children[i].dataset.s = ok(x) ? "hit" : "miss"));
      fineKey = tileKey;
    }
    say(triesText, "一格是一次，亮的那幾格有補到。" + (n > 200 ? "這裡畫最近 200 次。" : ""));
    drawDiff();
    if (howList.dataset.n !== `${n}|${R.depth}|${R.gpu || ""}`) {
      howList.dataset.n = `${n}|${R.depth}|${R.gpu || ""}`;
      howList.replaceChildren(h("li", {}, `用跟墨池一樣的 AI補牌，把這手牌補 ${n} 次，數第一次按會補到幾次。一次補 ${ctx.count()} 張。`), h("li", {}, `「是哪張牌帶來的」：一次拿掉一張再補 ${DROP_RUNS} 次，看少掉多少。`), h("li", {}, `「接下來 ${rounds} 次」：從現在連按 ${rounds} 次，每一次都記得前面補過什麼；這樣重來 ${CHAINS} 遍，遍數越多越準。大的 % 就是這些的平均。`), h("li", {}, "「圖裡」是另一回事：同時有合成池這些牌的圖，有多少張也有它。"), ...(R.gpu ? [h("li", {}, `這次有用顯示卡加速（${R.gpu}）。只是比較快，機率跟用 CPU 算的一樣準。`)] : []));
    }
  }

  /* 避開重複開和關：同一遍兩邊同種子，一遍一遍比「整手有幾張一樣」。 */
  function drawDiff() {
    const turns = (hands) => { const out = new Map(); for (const x of hands) (out.get(x.chain) || out.set(x.chain, []).get(x.chain))[x.turn - 1] = [...x.has].filter((y) => !R.own.has(y) && y !== SOLO); return out; };
    const off = turns(R.chains.off), on = turns(R.chains.on), all = [...off].map(([c, a]) => [c, a, on.get(c)]).filter(([, a, b]) => a.length === R.depth && b?.length === R.depth);
    const key = `${R.key}|${all.length}|${R.depth}|${!!ctl}|${side()}`;
    if (diff.dataset.key === key) return;
    diff.dataset.key = key;
    const go = (text) => btn("btn-small", text, moreDiff, { disabled: !!ctl });
    const head = h("h4", {}, "避開重複，開和關差在哪");
    if (all.length < PAIRS_MIN) return diff.replaceChildren(head, h("p", { class: "quiet" }, "開著和關著都連抽過才比得出來。"), go("兩邊都連抽來比"));
    if (all.every(([, a, b]) => a.every((x, i) => x.join() === b[i].join()))) return diff.replaceChildren(head, h("p", {}, R.depth < 3 ? "才連抽 2 次，前面的牌還不夠比。多抽幾次再看。" : "這手牌不套用「避開重複」，開和關補到的牌完全一樣。手牌指定了地點時常會這樣，會優先守住場景。"));
    const like = (which, c, hands) => {
      const id = `${which}|${c}`;
      if (R.like.has(id)) return R.like.get(id);
      const got = { half: 0, same: -1, both: [], from: 0, to: 0 }, sets = hands.map((x) => new Set(x));
      for (let i = 1; i < hands.length; i++) {
        let most = 0;
        for (let j = 0; j < i; j++) {
          const both = hands[i].filter((y) => sets[j].has(y));
          most = Math.max(most, both.length);
          if (both.length > got.same) Object.assign(got, { same: both.length, both, from: j + 1, to: i + 1 });
        }
        if (most * 2 > hands[i].length) got.half++;
      }
      R.like.set(id, got);
      return got;
    };
    const got = all.map(([c, a, b]) => ({ off: like("off", c, a), on: like("on", c, b) })), gaps = got.map((x) => x.off.half - x.on.half);
    const mean = gaps.reduce((a, x) => a + x, 0) / gaps.length, err = Math.sqrt(gaps.reduce((a, x) => a + (x - mean) ** 2, 0) / Math.max(1, gaps.length - 1) / gaps.length), n = all.length * (R.depth - 1);
    diff.replaceChildren(head, h("p", {}, h("b", {}, Math.abs(mean) <= 1.96 * err ? "這次差不多。" : mean > 0 ? "開著比較不會補到同一套。" : "這次開著反而比較常補到同一套。")),
      h("div", { class: "diff-two" }, ["off", "on"].map((k) => { const hit = got.reduce((a, x) => a + x[k].half, 0), best = got.map((x) => x[k]).reduce((m, x) => (x.same > m.same ? x : m)); return h("div", { class: "ser-sum", "data-side": k }, h("h5", {}, k === "on" ? "開著" : "關著"), h("p", {}, h("b", { "data-no-i18n": "" }, pct(hit / n)), h("span", {}, "跟前面某一次超過一半一樣")), h("p", { class: "quiet" }, `${n} 次裡有 ${hit} 次。`), h("p", { class: "quiet" }, `最像的兩次是第 ${best.from} 和第 ${best.to} 次，${best.same} 張一樣：${best.both.map(zh).join("、") || "沒有"}`)); })), go("再抽一批來比"));
  }

  return {
    show, hide: halt,
    avoidChanged: () => ctx.visible("ai") && show(),
    realChanged: () => ctx.visible("ai") && R && paint(!!ctl),
    /** 放大卡、詳情用：試了幾次補到幾次。 */
    rate(tag) {
      if (!R?.base.length || R.key !== keyNow()) return "";
      count();
      const p = rate(tag);
      return p ? (avg ? (p >= 0.985 ? "幾乎每次都會補到" : `連著按，每次約 ${pct(p)}`) : `第一次按約 ${pct(p)}`) : shut([tag], 0) ? "照現在的設定不會補" : `試 ${avg?.n || R.base.length} 次，一次都沒補到`;
    },
    actions: () => (ctl ? [stopBtn(plan ? `${plan.got}／${plan.all} 次` : "", plan ? plan.got / plan.all : 0, stop)] : [btn("btn-primary", "再補 200 次", () => run(moreRuns), { title: "補越多次越準", disabled: !R || !!N })]),
  };
}
