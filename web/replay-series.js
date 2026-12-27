/* 四、避開重複：同一手牌、同一個種子，開關關著和開著各連抽幾次，比差在哪（/api/complete/replay 的 series）。
   關著是 V7.2，開著是 V7.3。每一邊只記得自己抽過的牌；下一次種子加 1。 */
import { toast } from "./ui.js";
import { h, act, btn, stopBtn, viewHead, memo, replay } from "./replay-kit.js";

const SOLO = "solo";
const START = 6; // 一進來先抽幾次：三次以上才看得出差別
const MOST = 30;
const CLEAR = 3; // 最像的兩次要差到 3 張，才說哪邊比較不會重來；差一兩張只是抽籤的起伏
const SIDES = ["off", "on"];
const same = (a, b) => a.filter((x) => x !== SOLO && b.includes(x));

export function mountSeries(ctx, root) {
  const { s, lib, zh, card } = ctx;
  const kept = memo(4);
  let R = null; // { key, request, hand, rounds: [{ seed, off, on, changes, size, … }] }
  let N = null; // 手牌換過，正在抽的新的一份
  let ctl = null, goal = 0, waiting = false, halted = false, fail = "", wait = 0, at = 0, follow = true, likeAt = null;
  let fineOpen = false;
  const stale = h("div", {}), quiet = h("p", { class: "quiet real-quiet", hidden: true }), body = h("div", { class: "series" });
  root.append(viewHead("避開重複", "開和關差在哪。", h("small", {}, "同一手牌連抽幾次來比")), stale, quiet, body);

  /* ---------- 抽 ---------- */
  const read = (got, seed) => ({
    seed,
    off: got.v72.cards.map((c) => c.tag), on: got.v73.cards.map((c) => c.tag), active: got.v73.active, held: got.profile?.protected,
    changes: got.v73.changes || [], share: got.profile?.share, size: got.v73.size, like: { off: got.v72.like, on: got.v73.like },
  });
  const good = (got) => ["v72", "v73"].every((k) => Array.isArray(got?.[k]?.cards) && Array.isArray(got[k].like));
  const past = (r, side, n = r.rounds.length) => r.rounds.slice(0, n).map((x) => x[side]).reverse();
  async function runTo(n) {
    if (ctl) return;
    const r = N || R, mine = (ctl = new AbortController());
    goal = Math.min(MOST, n);
    halted = false;
    fail = "";
    ctx.drawGo();
    paint();
    let bad = "";
    try {
      while (r.rounds.length < goal) {
        const seed = (r.request.seed + r.rounds.length) >>> 0;
        const got = await replay({ ...r.request, seed, series: true, history72: past(r, "off"), history73: past(r, "on") }, { signal: mine.signal, onWait: (on) => ((waiting = on), paintNote()) });
        if (ctl !== mine) return;
        if (!good(got)) throw { kind: "run" };
        r.rounds.push(read(got, seed));
        if (N) (R = kept.set(N.key, N)), (N = null), (at = 0), (follow = true), (likeAt = null);
        if (follow) (at = r.rounds.length - 1), (likeAt = null);
        paint(1);
        ctx.drawGo();
      }
    } catch (err) {
      if (mine.signal.aborted) return;
      bad = err.kind || "run";
    }
    if (ctl !== mine) return;
    ctl = null;
    waiting = false;
    fail = bad;
    paint();
    ctx.drawGo();
  }
  function halt() {
    clearTimeout(wait);
    ctl?.abort();
    ctl = null;
    waiting = false;
  }
  function stop() {
    if (!ctl) return;
    halt();
    halted = true;
    const n = (N || R).rounds.length;
    toast(n ? `停了，抽好的 ${n} 次留著。` : "停了。");
    paint();
    ctx.drawGo();
  }
  function show(quick) {
    clearTimeout(wait);
    const key = ctx.key("series");
    if (!ctx.hand().length) return halt(), (R = N = null), (fail = ""), paint();
    if ((N || R)?.key !== key) {
      halt();
      halted = false;
      fail = "";
      const hit = kept.get(key);
      if (hit) (R = hit), (N = null), (at = R.rounds.length - 1), (follow = true), (likeAt = null);
      else N = { key, request: ctx.request(), hand: ctx.hand(), rounds: [] };
    }
    paint();
    const r = N || R;
    if (!ctl && !halted && !fail && r.rounds.length < Math.max(START, goal)) wait = setTimeout(() => runTo(Math.max(START, r === R ? goal : 0)), quick ? 450 : 60);
  }
  /** 從頭抽：換一個種子，只留新的。 */
  function restart() {
    halt();
    goal = 0;
    if (!s.own) s.seed = 1 + Math.floor(Math.random() * 2147483646);
    ctx.drawSeed();
    ctx.sync(false);
    N = { key: ctx.key("series"), request: ctx.request(), hand: ctx.hand(), rounds: [] };
    runTo(START);
  }

  /* ---------- 數 ---------- */
  /** 第 a 次跟更早的第 b 次一樣的牌：伺服器扣分時比的就是這些，自己的牌和人數不算。 */
  const shared = (side, a, b) => R.rounds[a].like[side][a - b - 1] || same(R.rounds[a][side], R.rounds[b][side]);
  function tally(side, n) {
    const list = R.rounds.slice(0, n).map((x) => x[side]);
    let most = 0, pair = [0, Math.min(1, n - 1)], half = 0;
    for (let a = 1; a < n; a++) {
      let top = 0;
      for (let b = 0; b < a; b++) {
        const k = shared(side, a, b).length;
        top = Math.max(top, k);
        if (k > most) (most = k), (pair = [b, a]);
      }
      if (top > list[a].filter((x) => x !== SOLO).length / 2) half++;
    }
    return { most, pair, half, kinds: new Set(list.flat()).size };
  }

  /* ---------- 畫 ---------- */
  const name = (x) => (lib.byTag.has(x) ? zh(x) : ctx.banned(x) ? "不列名稱" : x), names = (l) => l.map(name).join("、");
  function pickRound(k) {
    const d = k > at ? 1 : -1;
    at = k;
    follow = k === R.rounds.length - 1;
    likeAt = null;
    paint(d);
  }
  /** 這一次的單手：用當時記得的那些牌重補一次，會補出一樣的一手。 */
  function seeOne(side) {
    const r = R.request, old = r.memory || { avoid: [], scenes: [], hands: [] }, mine = past(R, side, at), memory = {
      avoid: [...new Set([...mine.flat(), ...old.avoid])].slice(0, 150), scenes: [...mine, ...old.scenes].slice(0, 30), hands: side === "on" ? [...mine, ...old.hands].slice(0, 100) : [],
    };
    const request = { ...r, seed: R.rounds[at].seed, ...(r.fill ? { fill: { ...r.fill, section: "all" } } : {}) };
    if (mine.length || r.memory) request.memory = memory;
    ctx.views.hand.open({ at, side, key: `${R.key}|${R.request.seed}`, request });
  }
  function paintNote() {
    if (!ctx.visible("series")) return;
    const old = R && N;
    stale.replaceChildren(...[fail && ctx.failNote(fail, () => runTo(Math.max(goal, (N || R).rounds.length + 1))),
      old && !fail && h("p", { class: "note" }, h("b", {}, "合成池或規則換過了。"), waiting ? "上一份還在收尾，等它結束就接著抽…" : halted ? "停下來了，按「再抽一次」接著抽。" : "正在重新抽。", "下面還是", ctx.handText(R.hand), "的結果。"),
      !old && waiting && h("p", { class: "note" }, "上一份還在收尾，等它結束就接著抽…")].filter(Boolean));
  }
  function paint(dir) {
    if (!ctx.visible("series")) return;
    paintNote();
    if (!ctx.hand().length) return void body.replaceChildren(ctx.emptyLine(s.hand.length ? "這幾張都超過這個分級。換分級，或再放一張。" : "先放一張牌進合成池，這裡會把「避開重複」關著和開著各連抽幾次來比。"));
    if (!R?.rounds.length) return void body.replaceChildren(fail ? "" : ctx.emptyLine(halted ? "停下來了。按「再抽一次」開始。" : "正在抽第 1 次，大約 2 秒…"));
    const n = R.rounds.length;
    at = Math.min(at, n - 1);
    const r = R.rounds[at], A = tally("off", n), B = tally("on", n), alike = R.rounds.every((x) => same(x.off, x.on).length === x.off.filter((y) => y !== SOLO).length && x.off.length === x.on.length);
    const both = r.off.filter((x) => r.on.includes(x)), only = { off: r.off.filter((x) => !both.includes(x)), on: r.on.filter((x) => !both.includes(x)) };
    const before = Object.fromEntries(SIDES.map((k) => [k, new Set(R.rounds.slice(0, at).flatMap((x) => x[k]))]));
    const old = (x, k) => x !== SOLO && before[k].has(x);
    const face = (x, k) => {
      if (!lib.byTag.has(x)) return h("span", { class: "want-chip" }, name(x));
      const c = card(x, { as: "button" });
      c.addEventListener("click", () => ctx.openDetail(x));
      if (k === "both" ? old(x, "off") && old(x, "on") : old(x, k)) c.append(h("span", { class: "seen" }, "出過"));
      return c;
    };
    const verdict = n < 3 ? [h("span", {}, `才抽 ${n} 次，還看不出差別。`), h("small", {}, "兩邊都會避開剛出過的牌，多抽幾次才分得出來。")]
      : alike ? [r.held ? "這手牌指定了場景，開和關一樣。" : "開和關抽到的都一樣。", h("small", {}, r.held ? "會優先守住場景，所以不套用避開重複。" : "手上的牌跟前面都還不夠像，沒有扣分。")]
      : [A.most - B.most >= CLEAR ? "開著，比較不會整套重來。" : B.most - A.most >= CLEAR ? "這幾次開著反而比較像。" : "這幾次還差不多，再多抽幾次。", h("small", {}, `連抽 ${n} 次，挑出最像的兩次來比`)];
    const sum = (k, text, T) => h("div", { class: "ser-sum", "data-side": k }, h("h3", {}, text), n < 3 ? "" : h("p", {}, "最像的兩次有 ", h("b", { "data-no-i18n": "" }, T.most), " 張一樣"), h("p", { class: "quiet" }, `一共看到 ${T.kinds} 種牌`));
    const col = (k, text, l) => (l.length ? h("section", { class: "ser-col", "data-side": k }, h("h4", {}, text, h("small", {}, `${l.length} 張`)), h("div", { class: "ser-cards" }, l.map((x) => face(x, k)))) : "");
    const seen = SIDES.map((k) => R.rounds.slice(0, n).map((x, i) => { const p = new Set(R.rounds.slice(0, i).flatMap((y) => y[k])); return x[k].filter((y) => y !== SOLO && p.has(y)).length; }));
    const size = Math.max(...R.rounds.map((x) => Math.max(x.off.length, x.on.length)), 1);
    const move = (e, k) => {
      const to = { ArrowRight: k + 1, ArrowLeft: k - 1, Home: 0, End: n - 1 }[e.key];
      if (to == null || to < 0 || to >= n) return;
      e.preventDefault();
      pickRound(to);
      body.querySelectorAll(".rail button")[to].focus();
    };
    const kept = body.contains(document.activeElement) && document.activeElement.dataset.k, left = body.querySelector(".rail")?.scrollLeft;
    const rail = h("div", { class: "rail", role: "group", "aria-label": "每一次" }, R.rounds.map((_, k) => h("button", { type: "button", "data-k": `r${k}`, "aria-pressed": String(k === at), "aria-label": `第 ${k + 1} 次：關著有 ${seen[0][k]} 張前面出過，開著 ${seen[1][k]} 張`, title: `前面出過的牌　關 ${seen[0][k]} 張　開 ${seen[1][k]} 張`, onclick: () => pickRound(k), onkeydown: (e) => move(e, k) }, h("span", { class: "rail-bars" }, h("i", { "data-side": "off", style: `--v:${seen[0][k] / size}` }), h("i", { "data-side": "on", style: `--v:${seen[1][k] / size}` })), h("span", { "data-no-i18n": "" }, k + 1))));
    const cols = [only.off, both, only.on].filter((l) => l.length).map((l) => `minmax(0, ${Math.max(l.length, 4.4)}fr)`).join(" ");
    body.replaceChildren(
      h("div", { class: "ser-top" }, sum("off", "關著", A), h("p", { class: "ser-say" }, verdict), sum("on", "開著", B)),
      h("div", { class: "rail-row" }, rail, h("div", { class: "rail-info" },
        h("p", { class: "rail-now" }, h("b", {}, `第 ${at + 1} 次`), "前面出過的牌", h("i", { "data-side": "off" }), h("span", {}, `關著 ${seen[0][at]} 張`), h("i", { "data-side": "on" }), h("span", {}, `開著 ${seen[1][at]} 張`)),
        h("p", { class: "ser-one" }, `第 ${at + 1} 次是怎麼補的：`, SIDES.map((k) => h("button", { class: "link-btn", type: "button", "data-k": `see-${k}`, onclick: () => seeOne(k) }, k === "off" ? "看關著的" : "看開著的"))))),
      h("div", { class: "venn", "data-same": !only.off.length, style: `--cols: ${cols}` }, col("off", "只有關著抽到", only.off), col("both", only.off.length ? "兩邊都有" : "兩邊抽到一樣的牌", both), col("on", "只有開著抽到", only.on)),
      drawFine(r, A, B));
    const now = rail.children[at];
    rail.scrollLeft = left ?? 0;
    if (now.offsetLeft < rail.scrollLeft || now.offsetLeft + now.offsetWidth > rail.scrollLeft + rail.clientWidth) rail.scrollLeft = now.offsetLeft - rail.clientWidth / 2;
    if (kept) body.querySelector(`[data-k="${kept}"]`)?.focus({ preventScroll: true });
    if (dir) act("deal", body.querySelectorAll(".venn .card"), dir);
  }
  function drawFine(r, A, B) {
    const past = R.rounds.slice(0, at).map((_, k) => SIDES.map((side) => shared(side, at, k))), n = R.rounds.length;
    const most = past.reduce((m, x, k) => (Math.max(x[0].length, x[1].length) > Math.max(...(past[m] || [[], []]).map((y) => y.length)) ? k : m), 0), lk = Math.min(likeAt ?? most, Math.max(0, past.length - 1));
    // 扣分：同一張只列扣最多的那次。
    const cuts = [...new Map([...r.changes].filter((x) => !ctx.banned(x.tag)).sort((a, b) => a.penalty - b.penalty).map((x) => [x.tag, x])).values()].sort((a, b) => b.penalty - a.penalty);
    const fine = h("details", { class: "fine", open: fineOpen }, h("summary", { "data-k": "fine" }, "看細節"));
    fine.addEventListener("toggle", () => (fineOpen = fine.open));
    const pair = (text, T, k) => h("small", {}, `${text}：第 ${T.pair[0] + 1} 和第 ${T.pair[1] + 1} 次，${names(n < 2 ? [] : shared(k, T.pair[1], T.pair[0])) || "沒有一樣的"}`);
    const cutLine = Math.max(1, Math.floor((r.share || 0.25) * (r.size || r.on.length)));
    fine.append(h("div", { class: "fine-grid" },
      h("section", {}, h("h4", {}, `第 ${at + 1} 次，最像前面哪一次`),
        past.length ? [h("div", { class: "like", style: `--cut:${cutLine}` }, past.map(([a, b], k) => h("button", { type: "button", class: "like-col", "data-k": `like${k}`, "aria-pressed": String(k === lk), "aria-label": `跟第 ${k + 1} 次比：關著 ${a.length} 張一樣，開著 ${b.length} 張一樣`, onclick: () => ((likeAt = k), paint()) }, h("i", { "data-side": "off", "data-no-i18n": "", style: `--v:${a.length}` }, a.length || ""), h("i", { "data-side": "on", "data-no-i18n": "", style: `--v:${b.length}` }, b.length || ""), h("span", { "data-no-i18n": "" }, k + 1)))),
          h("p", { class: "fine-read" }, h("b", {}, `跟第 ${lk + 1} 次一樣的`), h("small", {}, `關著：${names(past[lk][0]) || "沒有"}`), h("small", {}, `開著：${names(past[lk][1]) || "沒有"}`)),
          h("p", { class: "quiet" }, "點一根柱子看是哪幾張。開著時，超過虛線就開始避開，越像避得越多。")] : h("p", { class: "quiet" }, "前面還沒有可以比的。"),
        n > 1 ? h("p", { class: "fine-read like-pair" }, h("b", {}, "最像的兩次"), pair("關著", A, "off"), pair("開著", B, "on"), h("small", {}, `跟前面某一次超過一半一樣的：關著 ${A.half} 次，開著 ${B.half} 次`)) : ""),
      h("section", {}, h("h4", {}, "開著時，這次扣了誰的分"),
        cuts.length ? [h("ul", { class: "cuts" }, cuts.map((x) => { const got = r.on.includes(x.tag), was = at + 1 - x.ago; return h("li", { "data-tag": x.tag }, h("p", {}, h("b", {}, name(x.tag)), h("span", { class: "mono", "data-no-i18n": "" }, `${x.before.toFixed(1)} → ${x.after.toFixed(1)}`), h("em", { "data-kept": got }, got ? "還是選了" : "沒選")), h("small", {}, `抽第 ${x.step + 1} 張時，手上 ${x.size} 張裡有 ${x.with.length} 張跟${was > 0 ? `第 ${was} 次` : "你之前在墨池抽的一手"}一樣（${names(x.with.map((y) => y.tag))}），再放它就更像了。${x.need ? "這個題材少不了它，只扣一部分。" : ""}`)); })), h("p", { class: "quiet" }, "數字是排序用的分數，越高越容易被選。扣分只降低機會，不會禁用一張牌。")]
          : h("p", { class: "quiet" }, "這一次手上的牌跟前面都不夠像，沒有扣分；通常第 4、5 次起才會有。"))),
      h("details", { class: "how" }, h("summary", {}, "怎麼比的"), h("ul", {}, h("li", {}, "關著是 V7.2，開著是 V7.3：同一個補牌模型，只差「避開重複」這個開關。"), h("li", {}, "兩邊用同一手牌、同一個種子；下一次種子加 1。每一邊只記得自己抽過的牌。"), h("li", {}, "兩邊本來就會避開最近 30 次的同類畫面；開著還會拿整手牌跟前面 100 次比，太像就扣分。你放進合成池的牌和「單人」不算重複。"), h("li", {}, "手牌已經指定場景時，會優先守住場景，開和關的結果會一樣。"), h("li", {}, "想每次都不一樣就開著；想緊貼原本的題材、不在意重複，就關掉。"), ctx.engineFirst() ? h("li", {}, "你在墨池選引擎先抽：底牌每次重抽，沒有避開重複，這裡只能當參考。") : "")));
    return fine;
  }

  const have = () => (N || R)?.rounds.length || 0;
  const more = (n) => btn("btn-ghost keep", `抽到 ${n} 次`, () => runTo(n));
  return {
    show, hide: halt,
    actions() {
      if (ctl) return [stopBtn(`第 ${have()}／${goal} 次`, have() / goal, stop)];
      if (!ctx.hand().length) return [btn("btn-primary", "再抽一次", () => {}, { disabled: true })];
      const n = have();
      return [btn("btn-ghost", "從頭抽", restart, { title: "清掉重來，換一個種子" }), n < 12 && more(12), n < MOST && btn(`btn-ghost${n < 12 ? " wide-only" : " keep"}`, `抽到 ${MOST} 次`, () => runTo(MOST)), btn("btn-primary", "再抽一次", () => runTo(have() + 1), { disabled: n >= MOST, title: n >= MOST ? `最多看 ${MOST} 次，按「從頭抽」重來` : "" })];
    },
    /** 手機放不下的那兩顆，收在「規則」裡。 */
    rules(box) {
      box?.replaceChildren(btn("btn-small btn-ghost", "從頭抽", restart), btn("btn-small btn-ghost", `抽到 ${MOST} 次`, () => runTo(MOST)));
    },
  };
}
