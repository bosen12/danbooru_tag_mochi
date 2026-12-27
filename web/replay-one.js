/* 三、看它補一次：真的補一手並把過程錄下來（/api/complete/replay），一張一張看。
   一張一頁；按「看細節」改成一格一格走（replay-frames.js，一手約一百四十格）。 */
import { build } from "./replay-frames.js";
import { CARD_SUIT_INFO, CARD_SUITS } from "./cards.js";
import { openSheet, anyOverlay } from "./ui.js";
import { avoidRepeats } from "./hand-memory.js";
import { t, english } from "./i18n.js";
import { h, act, pct, pctN, say, btn, stopBtn, viewHead, memo, replay } from "./replay-kit.js";

const STEP_MS = 3600;
const SPEEDS = [[1, "慢"], [0.55, "普通"], [0.28, "快"]];
const fit = (score, best) => (best - score < 0.7 ? "很合" : best - score < 2 ? "還可以" : "勉強");

export function mountOne(ctx, root) {
  const { s, lib, zh, card } = ctx;
  const kept = memo(5);
  let R = null; // { key, tags, seed, F, S, final… }
  let ctl = null, waiting = false, wait = 0, tick = 0, began = 0, fail = "", halted = false, playNext = false;
  let from = null; // 從「避開重複」的某一次過來：{ at, side, request }
  let goTo = ""; // 網址指到的那一格，資料到了才跳
  // at：看到第幾張（一張一頁）；fine：打開細節，一格一格走，f 是第幾格
  const play = { at: 0, on: false, timer: 0, speed: 0.55, fine: false, f: 0 };
  let codeOpen = false;

  const stale = h("div", {}), quiet = h("p", { class: "quiet real-quiet", hidden: true }), fromBox = h("p", { class: "note from-note", hidden: true });
  const strip = h("ol", { class: "strip", "aria-label": "補進來的牌" }), sheet = h("article", { class: "leaf" }), sayBox = h("p", { class: "sr-only", "aria-live": "polite" }), none = h("div", {});
  const step = (text, title, d) => h("button", { class: "btn btn-small btn-ghost pressable step-btn", type: "button", title, onclick: () => goBy(d) }, h("span", {}, text), h("small", {}));
  const prevBtn = step("上一張", "上一張（←）", -1), nextBtn = step("下一張", "下一張（→）", 1);
  const playBtn = h("button", { class: "btn btn-small pressable play-btn", type: "button", title: "播放或暫停（空白鍵）", onclick: () => (play.on ? stopPlay() : startPlay()) }, "播放");
  const count = h("output", { class: "hand-count" });
  const jump = h("select", { class: "select jump", "aria-label": "跳到", onchange: () => (play.fine ? goFrame(R.F.chapters[+jump.value].start) : goStep(+jump.value)) });
  const speed = h("select", { class: "select speed", "aria-label": "播放速度", onchange: () => ((play.speed = +speed.value), play.on && startPlay()) }, SPEEDS.map(([v, x]) => h("option", { value: v, selected: v === play.speed }, x)));
  const tools = h("div", { class: "wall-tools hand-bar", role: "group", "aria-label": "一張一張看" }, count, prevBtn, playBtn, nextBtn, speed, jump, h("button", { class: "link-btn f-close", type: "button", onclick: () => openFine(false) }, "收起細節"));
  const page = h("div", { class: "hand-page" }, strip, sheet);
  const head = viewHead("看它補一次", "一張一張看它怎麼選。", "", tools);
  root.append(head, stale, quiet, fromBox, none, page, sayBox);

  /* ---------- 補一次 ---------- */
  // 單手照使用者現在「避開重複」的開關；帶著最近的手牌時，開和關才會不一樣。
  const keyNow = () => (from ? `from|${from.at}|${from.side}|${from.key}` : ctx.key(ctx.from?.memory.hands.length ? avoidRepeats() : ""));
  async function run() {
    clearTimeout(wait);
    ctl?.abort();
    const mine = (ctl = new AbortController()), key = keyNow(), request = from ? from.request : ctx.request(true);
    const note = from ? {} : { from: s.mochi, allSuits: s.mochi && ctx.from.fill.section !== "all", engine: ctx.engineFirst(), past: ctx.pastSize() ? { size: ctx.pastSize(), on: s.past } : undefined };
    fail = "";
    halted = false;
    began = performance.now();
    waiting = false;
    clearInterval(tick);
    tick = setInterval(paintBusy, 500);
    paint();
    ctx.drawGo();
    let got, bad = "";
    try {
      got = await replay(request, { signal: mine.signal, onWait: (on) => ((waiting = on), paintBusy()) });
    } catch (err) {
      if (mine.signal.aborted) return;
      bad = err.kind || "run";
    }
    if (ctl !== mine) return;
    ctl = null;
    clearInterval(tick);
    if (bad) (fail = bad), (playNext = false);
    else {
      got.meta.note = note;
      take(kept.set(key, read(got, key, request)));
    }
    paint(got ? 1 : 0);
    ctx.drawGo();
    if (got && playNext) (playNext = false), startPlay();
  }
  function read(rec, key, request) {
    const F = build(rec, { english, banned: ctx.banned });
    const id = (x) => rec.tags[x]?.[0], known = (x) => lib.byTag.has(id(x)) && !ctx.banned(id(x));
    const draws = rec.plan?.draws || [];
    const S = rec.steps.map((x) => {
      const d = x.sample?.cands ? x.sample : draws.find((y) => y.cands[y.pick][0] === x.win);
      const cands = d ? d.cands.map((c) => ({ id: c[0], score: c[1], p: c[2] })) : [], sum = cands.reduce((a, c) => a + c.p, 0) || 1;
      cands.forEach((c) => (c.p /= sum));
      const at = d ? (d.pick >= 0 ? d.pick : cands.findIndex((c) => c.id === x.win)) : -1, before = cands.slice(0, Math.max(0, at)).reduce((a, c) => a + c.p, 0);
      return { id: x.win, n: x.n, lead: x.kind === "key", cands, win: at, within: at >= 0 ? Math.min(0.95, Math.max(0.05, (d.u - before) / (cands[at].p || 1))) : 0 };
    });
    const start = F.frames.findIndex((f) => f.step === S[0]?.n), chap = S.map((x) => F.chapters.findIndex((c) => c.step === x.n));
    return { key, rec, request, F, S, chap, start, id, known, final: rec.final.map((x) => x[0]), pool: rec.start.pool, lead: rec.meta.lead, seed: request.seed, hand: request.tags };
  }
  function take(next) {
    const same = R?.key === next.key;
    R = next;
    play.at = 0;
    play.f = 0;
    if (!same) for (const k of Object.keys(R.F.ui)) delete R.F.ui[k];
    if (goTo) jumpTo(goTo);
    else if (play.fine) play.f = 0;
    goTo = "";
    jump.dataset.for = "";
  }
  function halt() {
    clearTimeout(wait);
    clearInterval(tick);
    ctl?.abort();
    ctl = null;
    stopPlay();
  }
  function show(quick) {
    clearTimeout(wait);
    if (quick === true && from) from = null; // 換了手牌或規則：不再是那一次的
    const key = keyNow();
    if (!ctx.hand().length && !from) return halt(), (R = null), (fail = ""), paint();
    if (R?.key !== key) {
      const hit = kept.get(key);
      if (ctl) ctl.abort(), (ctl = null), clearInterval(tick);
      stopPlay();
      if (hit) take(hit), (fail = ""), (halted = false);
      else {
        if (quick) fail = "", halted = false;
        if (!fail && !halted) wait = setTimeout(run, quick ? 450 : 60);
      }
    }
    paint();
  }
  /** 換一個種子重新補，從頭播。同一個種子會補出一樣的，手填的種子就不換。 */
  function again() {
    from = null;
    play.at = play.f = 0;
    playNext = true;
    stopPlay();
    if (!s.own) s.seed = 1 + Math.floor(Math.random() * 2147483646);
    ctx.sync(false);
    ctx.drawSeed?.();
    run();
  }
  function stop() {
    halt();
    halted = true;
    playNext = false;
    paint();
    ctx.drawGo();
  }

  /* ---------- 走到哪一格 ---------- */
  /** 網址直接指到某一格：#c3 是第 3 張，#c3-draw 打開細節到那一格，#done 是補好的樣子。舊的寫法一樣有效。 */
  function jumpTo(k) {
    const c = /^c(\d+)$/.exec(k), at = (x) => R.F.frames.findIndex((f) => f.key === x), f = Math.max(at(k), at(k.replace(/-read$/, "")));
    if (c) (play.fine = false), (play.at = Math.min(R.S.length, Math.max(0, c[1] - 1)));
    else if (k === "done") (play.fine = false), (play.at = R.S.length);
    else if (f >= 0) (play.fine = true), (play.f = f);
  }
  const end = () => (play.fine ? play.f >= R.F.frames.length - 1 : play.at >= R.S.length);
  const goBy = (d) => (play.fine ? goFrame(play.f + d) : goStep(play.at + d));
  function goStep(n) {
    n = Math.max(0, Math.min(R.S.length, n));
    if (n === play.at) return;
    const d = n > play.at ? 1 : -1;
    play.at = n;
    draw(d);
    if (play.on) startPlay();
  }
  function goFrame(n) {
    n = Math.max(0, Math.min(R.F.frames.length - 1, n));
    if (n === play.f) return;
    const d = n > play.f ? 1 : -1;
    if (R.F.frames[n].ch !== R.F.frames[play.f].ch) delete R.F.ui.aq;
    play.f = n;
    draw(d);
    if (play.on) startPlay();
  }
  /** Shift＋方向鍵：前後一張牌（細節時是前後一章的開頭）。 */
  function goCard(d) {
    if (!play.fine) return goStep(play.at + d);
    const at = R.F.frames[play.f].ch, k = d < 0 && play.f > R.F.chapters[at].start ? at : at + d;
    if (R.F.chapters[k]) goFrame(R.F.chapters[k].start);
  }
  function openFine(on, f) {
    if (on) play.f = f ?? R.F.chapters[play.at >= R.S.length ? R.F.chapters.length - 2 : R.chap[play.at]].start;
    else {
      const ch = R.F.frames[play.f].ch, n = R.chap.indexOf(ch);
      play.at = n >= 0 ? n : ch > R.chap.at(-1) ? R.S.length : 0;
    }
    play.fine = on;
    draw(on ? 1 : -1);
    ctx.drawGo();
    if (play.on) startPlay();
    (on ? nextBtn : sheet.querySelector(".leaf-open button"))?.focus({ preventScroll: true });
  }
  function startPlay() {
    if (!R) return;
    clearTimeout(play.timer);
    if (!play.on && end()) play.fine ? (play.f = 0) : (play.at = 0), draw(1);
    play.on = true;
    const ms = (play.fine ? (R.F.frames[play.f].sec || 12) * 1000 : STEP_MS) * play.speed;
    say(playBtn, "暫停");
    playBtn.style.setProperty("--ms", `${ms}ms`);
    playBtn.dataset.on = playBtn.dataset.on === "a" ? "b" : "a"; // 換名字，倒數條才會從頭走
    play.timer = setTimeout(() => (end() ? stopPlay() : goBy(1)), ms);
    ctx.drawGo();
  }
  function stopPlay() {
    const was = play.on;
    play.on = false;
    clearTimeout(play.timer);
    say(playBtn, "播放");
    delete playBtn.dataset.on;
    if (was) ctx.drawGo();
  }
  document.addEventListener("visibilitychange", () => document.hidden && stopPlay());
  addEventListener("keydown", (e) => {
    const on = document.activeElement;
    if (!ctx.visible("hand") || !R || page.hidden || e.altKey || e.ctrlKey || e.metaKey || anyOverlay() || document.body.dataset.picker || /^(INPUT|SELECT|TEXTAREA)$/.test(on.tagName) || on.closest("#views, #rating, #more-rules, #library, .f-seg")) return;
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (d) e.preventDefault(), e.shiftKey ? goCard(d) : goBy(d);
    if (e.key === " " && !on.closest("button, summary, a")) e.preventDefault(), play.on ? stopPlay() : startPlay();
  });

  /* ---------- 畫 ---------- */
  function paintBusy() {
    if (!ctl || !ctx.visible("hand")) return;
    const sec = Math.floor((performance.now() - began) / 1000), text = waiting ? "上一份還在收尾，等它結束就接著補…" : sec < 6 ? "正在補一次，大約 3 秒…" : `正在補一次，已經 ${sec} 秒…`;
    const line = none.querySelector(".wall-empty-line");
    if (line) say(line, text);
    const b = stale.querySelector(".busy");
    if (b) say(b, text);
  }
  function paint(dir = 0) {
    if (!ctx.visible("hand")) return;
    const old = R && R.key !== keyNow(), hand = ctx.hand();
    stale.replaceChildren(...[fail && ctx.failNote(fail, run), old && !fail && h("p", { class: "note" }, h("b", {}, "合成池或規則換過了。"), h("span", { class: "busy" }, "正在重新補…"), "下面還是", ctx.handText(R.hand), "的結果。"), !old && ctl && R && h("p", { class: "note" }, h("span", { class: "busy" }, "正在補一次，大約 3 秒…")), halted && !fail && h("p", { class: "note" }, h("b", {}, "停下來了。"), "按「再補一次」重新開始。")].filter(Boolean));
    fromBox.hidden = !from;
    if (from) fromBox.replaceChildren(h("b", {}, `避開重複第 ${from.at + 1} 次，${from.side === "on" ? "開著" : "關著"}的那一手。`), h("button", { class: "link-btn", type: "button", onclick: () => { from = null; ctx.go("series", { focus: true }); } }, `回到第 ${from.at + 1} 次`));
    page.hidden = tools.hidden = !R;
    none.hidden = !!R || !!fail;
    if (!R) {
      none.replaceChildren(ctx.emptyLine(hand.length || from ? "正在補一次，大約 3 秒…" : s.hand.length ? "這幾張都超過這個分級。換分級，或再放一張。" : "先放一張牌進合成池，這裡會一張一張播給你看 AI 怎麼補。"));
      return void (sayBox.textContent = "");
    }
    const known = new Set(R.rec.math.cards.map((c) => c.t)), lost = R.pool.filter((x) => !known.has(x) && R.known(x)).map((x) => R.id(x));
    quiet.hidden = !lost.length && !R.lead;
    quiet.replaceChildren(...[R.lead && h("span", { class: "lead-say" }, `你在墨池只選了一種尺度，所以會先保證一張：這次是「${zh(R.lead)}」。後面的牌都照它一起配。`), lost.length && h("span", {}, `補牌模型沒學過${ctx.handText(lost)}，這次沒有送進去算，也不會補出來。`)].filter(Boolean));
    draw(dir);
  }
  const suitOf = (x) => (R.known(x) ? lib.byTag.get(R.id(x)).suit : "style");
  const name = (x) => (R.known(x) ? zh(R.id(x)) : R.F.zh(x));
  const spine = (x) => h("span", { class: "spine", "data-suit": suitOf(x), style: `--suit: var(--suit-${suitOf(x)})` }, h("span", { class: "card-suit" }, CARD_SUIT_INFO[suitOf(x)].glyph), h("span", { class: "spine-name" }, name(x)));
  const face = (x, as = "div") => (R.known(x) ? card(R.id(x), { as }) : h("span", { class: "fc" }, name(x)));

  function drawStrip(at, f) {
    const fine = play.fine, ch = fine ? f.ch : -1, last = R.F.chapters.length, end = fine ? ch > R.chap.at(-1) : at >= R.S.length;
    const denied = fine && /-block$/.test(f.key) ? new Set(R.rec.steps.find((x) => x.n === f.step).deny.flatMap((d) => d[3])) : null;
    const stop = (n) => h("li", { class: "stop" }, h("button", { type: "button", "data-s": n === ch ? "now" : "in", "aria-current": n === ch ? "step" : null, onclick: () => goFrame(R.F.chapters[n].start) }, h("span", { class: "spine part" }, h("span", { class: "spine-name" }, R.F.chapters[n].label))));
    strip.replaceChildren(
      ...(fine ? R.F.chapters.slice(0, R.chap[0]).map((_, n) => stop(n)) : []),
      ...R.S.map((x, n) => {
        const open = n < at || end || (n === at && (!fine || /-place$/.test(f.key)));
        return h("li", {}, h("button", { type: "button", "data-s": n === at ? "now" : open ? "in" : "wait", "data-deny": denied?.has(x.id) && n < at, "aria-current": n === at ? "step" : null, "aria-label": open ? `第 ${n + 1} 張 ${name(x.id)}` : `第 ${n + 1} 張`, onclick: () => (fine ? goFrame(R.F.chapters[R.chap[n]].start) : goStep(n)) }, open ? spine(x.id) : h("span", { class: "spine wait", "data-no-i18n": "" }, n + 1)));
      }),
      ...(fine ? [stop(last - 2), stop(last - 1)] : []));
    const now = strip.querySelector('[data-s="now"]');
    if (now) strip.scrollLeft = now.offsetLeft - strip.clientWidth / 2;
  }
  function drawJump() {
    const id = `${R.key}|${R.seed}|${play.fine}`;
    if (jump.dataset.for === id) return;
    jump.dataset.for = id;
    jump.replaceChildren(...(play.fine ? R.F.chapters.map((c, n) => h("option", { value: n }, c.step == null ? c.label : `第 ${R.chap.indexOf(n) + 1} 張　${c.label}`)) : [...R.S.map((x, n) => h("option", { value: n }, `第 ${n + 1} 張　${name(x.id)}`)), h("option", { value: R.S.length }, "補好的樣子")]));
  }
  function draw(dir) {
    const { F, S } = R, fine = play.fine, f = F.frames[play.f], at = fine ? R.chap.indexOf(f.ch) : play.at, done = !fine && play.at >= S.length;
    const focus = strip.contains(document.activeElement) ? [...strip.children].indexOf(document.activeElement.parentElement) : -1;
    root.dataset.fine = String(fine);
    drawJump();
    jump.value = String(fine ? f.ch : play.at);
    say(prevBtn.firstChild, fine ? "上一格" : "上一張");
    say(nextBtn.firstChild, fine ? "下一格" : "下一張");
    prevBtn.title = fine ? "上一格（←）" : "上一張（←）";
    nextBtn.title = fine ? "下一格（→）" : "下一張（→）";
    prevBtn.disabled = fine ? !play.f : !play.at;
    nextBtn.disabled = end();
    const next = fine && F.frames[play.f + 1];
    say(nextBtn.lastChild, next ? (next.ch === f.ch ? next.tab : F.chapters[next.ch].label) : "");
    const where = fine ? `第 ${play.f + 1}／${F.frames.length} 格` : done ? "補好了" : `第 ${at + 1}／${S.length} 張`;
    say(count, where);
    drawStrip(at, f);
    if (focus >= 0) strip.children[Math.min(focus, strip.childElementCount - 1)]?.firstChild.focus({ preventScroll: true });
    const paintPage = () => {
      sheet.dataset.fine = String(fine);
      sheet.replaceChildren(...(fine ? framePage(f) : done ? donePage() : stepPage(at)));
    };
    if (dir) act("turnPage", sheet, paintPage, dir);
    else paintPage();
    const needle = sheet.querySelector(".needle");
    if (needle) {
      const u = needle.dataset.u ? +needle.dataset.u : aim(needle, S[at]);
      if (dir) (needle.style.translate = "0% 0"), act("needle", needle, u);
      else needle.style.translate = `${u * 100}% 0`;
    }
    if (dir) {
      // 換一格後上緣要看得到：頂欄（手機往上捲時會冒出來）和釘住的那一排都要讓開。
      const pinned = fine && getComputedStyle(head).position === "sticky" ? head.offsetHeight : 0, edge = document.querySelector(".mast").offsetHeight + pinned + 12, y = sheet.getBoundingClientRect().top;
      if (y < edge) scrollBy({ top: y - edge });
      if (!play.on) sayBox.textContent = `${t(where)}${english ? ": " : "，"}${t(sheet.querySelector("h3")?.textContent)}`;
    }
    ctx.sync(false);
    if (fine) ctx.drawGo();
  }
  /** 指針停在抽中那一段裡（照畫出來的寬度，段和段之間有縫）。 */
  function aim(needle, x) {
    const lot = needle.parentElement, win = lot.querySelector('[data-win="true"]');
    if (win?.offsetWidth) return (win.offsetLeft + win.offsetWidth * x.within) / lot.clientWidth;
    return x.cands.slice(0, x.win).reduce((a, c) => a + c.p, 0) + (x.cands[x.win]?.p || 0) * x.within;
  }

  const fineBtn = (text) => h("div", { class: "leaf-open" }, h("button", { type: "button", "aria-expanded": "false", onclick: () => openFine(true) }, h("b", {}, "看細節"), h("span", {}, text)));
  function stepPage(at) {
    const x = R.S[at], best = x.cands.reduce((m, c) => Math.max(m, c.score), -Infinity), top = x.win >= 0 && x.cands[x.win].score >= best;
    const why = x.lead ? "第一張先定畫面：要有地方、鏡頭或動作，後面的牌才有東西可以配。" : top ? "它跟手上的牌最合，機會也最大。" : "它不是最合的那張。每次都用抽的，所以同一手牌每次補出來不一樣。";
    return [
      h("div", { class: "leaf-win" }, face(x.id)),
      h("div", { class: "leaf-main" },
        h("p", { class: "leaf-no" }, `第 ${at + 1} 張，共 ${R.S.length} 張`),
        h("h3", {}, x.cands.length > 1 ? `抽到「${name(x.id)}」` : `放進「${name(x.id)}」`),
        h("p", { class: "leaf-why" }, x.cands.length > 1 ? h("span", {}, `${x.cands.length} 張裡抽一張。`) : "", h("span", {}, x.cands.length > 1 ? why : "能放的只剩這一張。")),
        x.cands.length ? h("div", { class: "lot", role: "group", "aria-label": "這次抽籤：每張牌佔的寬度就是抽中的機會" },
          x.cands.map((c, n) => {
            const src = R.known(c.id) && ctx.assets.art(R.id(c.id)), text = name(c.id);
            return h("button", { type: "button", class: "lot-seg", style: `flex-grow:${c.p};--suit:var(--suit-${suitOf(c.id)})`, "data-win": n === x.win, "data-suit": suitOf(c.id), title: `${text}：抽中的機會 ${pct(c.p)}，${fit(c.score, best)}`, onclick: () => R.known(c.id) && openFate(c.id) }, src ? h("img", { src, alt: "" }) : "", h("span", { class: "lot-name" }, text), h("b", { "data-no-i18n": "" }, pctN(c.p)));
          }), h("i", { class: "needle", "aria-hidden": "true" })) : "",
        x.cands.length ? h("p", { class: "leaf-key" }, "越寬越容易抽中，紅線停在哪張就是哪張。點一張看它為什麼進來。") : ""),
      fineBtn(x.lead ? "這一張怎麼當上主軸，一格一格看" : "這一張分七步，一格一格看：讀手牌、算機率、加減分、擋牌、去重複、抽籤、放進手牌"),
    ];
  }
  function donePage() {
    const picks = R.S.map((x) => x.id), gone = picks.filter((x) => !R.final.includes(x)), came = R.final.filter((x) => !picks.includes(x)), by = new Map(CARD_SUITS.map((k) => [k, []]));
    const head = R.lead ? R.pool.filter((x) => R.id(x) === R.lead) : [], mine = R.pool.length - head.length, all = [...head, ...R.final];
    for (const x of all) by.get(suitOf(x)).push(x);
    const names = (l) => l.map((x) => `「${name(x)}」`).join("");
    const check = gone.length && came.length ? `最後再檢查一遍，把${names(gone)}換成${names(came)}。` : gone.length ? `最後再檢查一遍，沒有留下${names(gone)}。` : "最後再檢查一遍，有沒有哪張跟別張重複。這次都留下。";
    return [h("div", { class: "leaf-main leaf-done" }, h("p", { class: "leaf-no" }, "補好了"), h("h3", {}, `${mine} 張補成 ${mine + all.length} 張`), h("p", { class: "leaf-why" }, check),
      h("div", { class: "done-suits" }, [...by].filter(([, l]) => l.length).map(([k, l]) => h("div", { style: `--suit: var(--suit-${k})` }, h("h4", {}, h("b", { class: "suit-glyph", "aria-hidden": "true" }, CARD_SUIT_INFO[k].glyph), h("span", {}, CARD_SUIT_INFO[k].zh), h("span", { "data-no-i18n": "" }, String(l.length))), h("div", { class: "done-cards" }, l.map((x) => face(x))))))), fineBtn("最後的檢查：拿掉一張再問，一格一格看")];
  }
  /** 一格的內容：上面是這張牌的幾步，下面是這一步。 */
  function framePage(f) {
    const { F } = R, c = F.chapters[f.ch], mine = F.frames.slice(c.start, F.last(f.ch) + 1), take = typeof f.take === "function" ? f.take(F.ui) : f.take;
    const body = h("div", { class: "f-body", html: f.body(F.ui) });
    for (const el of body.querySelectorAll("[data-big]")) {
      const id = +el.dataset.big, n = face(id, "button");
      n.dataset.card = id;
      n.title = "看它在這次補牌裡的遭遇";
      el.replaceWith(n);
    }
    body.addEventListener("click", (e) => {
      const b = e.target.closest("[data-card], [data-ui], [data-go]");
      if (!b) return;
      if (b.dataset.card) return openFate(+b.dataset.card);
      if (b.dataset.go) return goFrame(+b.dataset.go);
      const [k, v] = b.dataset.ui.split(":");
      F.ui[k] = +v;
      stopPlay();
      draw(0);
      sheet.querySelector(`[data-ui="${b.dataset.ui}"]`)?.focus({ preventScroll: true });
    });
    const tabs = mine.length > 1 ? h("div", { class: "f-tabs", role: "group", "aria-label": c.name }, mine.map((m, k) => h("button", { type: "button", "aria-current": c.start + k === play.f ? "step" : null, "data-past": c.start + k < play.f, onclick: () => goFrame(c.start + k) }, m.tab))) : h("p", { class: "leaf-no" }, c.name);
    const code = (f.code || []).map((k) => F.code[k]).filter(Boolean);
    const out = h("div", { class: "leaf-frame" }, h("div", { class: "f-top" }, tabs), h("h3", { html: f.title }), h("p", { class: "leaf-why", html: f.lead }), take ? h("p", { class: "f-take" }, h("b", {}, "看這裡"), h("span", { html: take })) : "", body,
      code.length ? h("details", { class: "how code", open: codeOpen, ontoggle: (e) => (codeOpen = e.target.open) }, h("summary", {}, "這一步的程式碼"), code.map((x) => [h("p", { class: "mono" }, `${x.file || "tag_completer.py"}　第 ${x.line} 行`), h("pre", { "data-no-i18n": "" }, x.text.join("\n"))])) : "");
    const now = tabs.querySelector?.("[aria-current]");
    if (now) requestAnimationFrame(() => (tabs.scrollLeft = now.offsetLeft - 40));
    return [out];
  }
  /** 點任何一張牌：它在這次補牌裡的遭遇。 */
  function openFate(id) {
    if (!R.known(id)) return;
    stopPlay();
    const { F } = R, f = play.fine ? F.frames[play.f] : F.frames[F.chapters[R.chap[Math.min(play.at, R.S.length - 1)]].start], x = F.fate(id, f), tag = R.id(id);
    let sheetNow;
    const body = h("div", { class: "fate" }, h("p", { class: "mono quiet", "data-no-i18n": "" }, tag), h("p", { class: "f-take", html: x.verdict }), h("div", { class: "f-body", html: x.body }));
    body.addEventListener("click", (e) => {
      const b = e.target.closest("[data-go]");
      if (!b) return;
      sheetNow.close();
      if (play.fine) goFrame(+b.dataset.go);
      else openFine(true, +b.dataset.go);
    });
    sheetNow = openSheet(name(id), body, { wide: true, foot: [ctx.poolBtn(tag, () => sheetNow.close())] });
  }

  return {
    show,
    hide: halt,
    readHash(k) {
      if (!k) return;
      if (R && R.key === keyNow()) jumpTo(k), ctx.visible("hand") && draw(0);
      else goTo = k, (play.fine = !/^(c\d+|done)$/.test(k));
    },
    // 主軸那幾張的第一格就叫 c1，跟「第 1 張」那一頁同名：寫成 c1-read，連回來才會打開細節。
    hash: () => (!R ? goTo : play.fine ? R.F.frames[play.f].key.replace(/^c\d+$/, "$&-read") : play.at < R.S.length ? (play.at ? `c${play.at + 1}` : "") : "done"),
    /** 從連抽的某一次來看單手，回去還在同一次。 */
    open(next) {
      from = next;
      play.fine = false;
      goTo = "";
      ctx.go("hand", { focus: true });
    },
    actions() {
      if (ctl && !R) return [stopBtn("", 0, stop)];
      const small = play.fine && ctx.pickerMQ.matches; // 手機看細節：底部那排換成前後格，不會捲走
      if (small && R) return [btn("btn-ghost keep frame-nav", "上一格", () => goBy(-1), { disabled: !play.f }), btn("btn-ghost keep frame-nav", play.on ? "暫停" : "播放", () => (play.on ? stopPlay() : startPlay())), btn("btn-primary frame-nav", "下一格", () => goBy(1), { disabled: end() })];
      return [ctl ? stopBtn("", 0, stop) : btn("btn-primary", "再補一次", again, { title: s.own ? "照你填的種子重新補，從頭看起" : "換一個種子重新補，從頭看起", disabled: !ctx.hand().length })];
    },
  };
}
