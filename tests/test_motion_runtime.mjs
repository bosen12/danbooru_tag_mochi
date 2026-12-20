#!/usr/bin/env node
/** Behavioral motion tests: exact frames, shared measurement and cleanup. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import vm from "node:vm";

const paths = existsSync(new URL("../web6/motion.js", import.meta.url)) ? ["../web6/motion.js", "../web7/motion.js"] : ["../web/motion.js"];
function runtime(path = new URL(paths[0], import.meta.url)) {
  let now = 0, seq = 0;
  const frames = new Map(), timers = new Map(), events = [];
  function node(rect) {
    const values = {};
    const n = {
      isConnected: true, children: [], dataset: {},
      offsetWidth: rect.width, offsetHeight: rect.height,
      style: new Proxy(values, {
        set(o, k, v) { events.push({ kind: "write", node: n, key: k }); o[k] = v; return true; },
        get(o, k) { return k === "setProperty" ? (name, value) => { o[name] = value; } : o[k]; },
      }),
      getBoundingClientRect() { events.push({ kind: "read", node: n }); return { ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height }; },
      getAnimations() { return []; },
      animate(keyframes, options) { events.push({ kind: "animate", node: n }); n.animation = { keyframes, options }; return {}; },
      setAttribute() {}, remove() { n.isConnected = false; },
      querySelectorAll() { return n.children; },
      classList: { add() {}, remove() {}, contains() { return false; } },
    };
    return n;
  }
  const context = {
    Map, Set, Math, console,
    matchMedia: () => ({ matches: false }),
    getComputedStyle: (n) => ({ objectPosition: n.objectPosition || "50% 50%" }),
    getSfx: () => ({}),
    document: { body: { append(n) { n.isConnected = true; } } },
    performance: { now: () => now },
    requestAnimationFrame(fn) { const id = ++seq; frames.set(id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    setTimeout(fn, delay) { const id = ++seq; timers.set(id, { fn, at: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  const source = readFileSync(path, "utf8").replace(/^import .*;\r?$/gm, "").replace(/\bexport /g, "");
  const api = vm.runInNewContext(source + "\n({ flight, flip, flipBy, CURVE, DUR, travelTime, bezier, replayDeal: typeof replayDeal === 'function' ? replayDeal : null, cropFlipStart: typeof cropFlipStart === 'function' ? cropFlipStart : null })", context);
  return {
    ...api, node, events, timers, frames,
    step(time) { now = time; const pending = [...frames.values()]; frames.clear(); for (const fn of pending) fn(now); },
  };
}

let failures = 0;
function test(name, fn) {
  try { fn(); console.log("ok  " + name); }
  catch (e) { failures++; console.error("FAIL " + name + ": " + e.message); }
}
const from = { left: 10, top: 20, width: 80, height: 117 };
const dest = { left: 250, top: 100, width: 100, height: 146 };

test("restarting a fan flushes layout once while retaining every card's deal order", () => {
  const r = runtime(), container = r.node(dest);
  const cards = Array.from({ length: 20 }, () => r.node(from));
  container.children = cards;
  let reads = 0;
  for (const n of [container, ...cards]) Object.defineProperty(n, "offsetWidth", { get() { reads++; return 80; } });
  const started = [];
  for (const [i, card] of cards.entries()) {
    card.classList.add = name => { assert.equal(name, "dealt"); started.push(i); };
  }
  assert.equal(typeof r.replayDeal, "function", "fan replay helper not implemented");
  r.replayDeal(container);
  assert.equal(reads, 1, "the fan should not force a separate layout for each card");
  assert.deepEqual(started, Array.from({ length: 20 }, (_, i) => i));
  for (const [i, card] of cards.entries()) assert.equal(card.style["--i"], String(i));
});

test("simultaneous flights read all targets before painting any ghost", () => {
  const r = runtime();
  const a = r.node({ ...dest }), b = r.node({ ...dest, left: 400 });
  r.flight(r.node(from), from, () => a, { duration: 320 });
  r.flight(r.node(from), from, () => b, { duration: 320 });
  r.events.length = 0;
  r.step(0);
  const firstWrite = r.events.findIndex(e => e.kind === "write");
  assert(firstWrite >= 0);
  assert(r.events.slice(firstWrite).every(e => e.kind !== "read"), "layout read after ghost write");
});

test("two flights sharing a destination measure that element once per frame", () => {
  const r = runtime(), target = r.node(dest);
  r.flight(r.node(from), from, () => target, { duration: 320 });
  r.flight(r.node(from), from, () => target, { duration: 320 });
  r.events.length = 0;
  r.step(0);
  assert.equal(r.events.filter(e => e.kind === "read" && e.node === target).length, 1);
});

test("finishing and cancelling flights release their fallback timers and frame work", () => {
  const r = runtime(), g = r.node(from);
  let landed = 0;
  const f = r.flight(g, from, dest, { duration: 320, onLand: () => landed++ });
  r.step(0); r.step(320);
  assert.equal(landed, 1);
  f.cancel();
  assert.equal(landed, 1);
  assert.equal(r.timers.size, 0);
  assert.equal(r.frames.size, 0);
  assert.equal(g.isConnected, false);
  const h = r.flight(r.node(from), from, dest);
  h.cancel();
  assert.equal(r.timers.size, 0);
  assert.equal(r.frames.size, 0);
});

for (const method of ["flip", "flipBy"]) test(method + " measures all final rectangles before starting animations", () => {
  const r = runtime(), rects = [{ left: 0, top: 0, width: 80, height: 117 }, { left: 90, top: 0, width: 80, height: 117 }];
  const container = r.node(dest);
  container.children = rects.map((rect, i) => { const n = r.node(rect); n.dataset.tag = String(i); return n; });
  const mutate = () => { rects[0].top += 40; rects[1].top += 40; };
  if (method === "flip") r.flip(container, mutate);
  else r.flipBy(container, ".card", n => n.dataset.tag, mutate);
  const start = r.events.findIndex(e => e.kind === "animate");
  assert(start >= 0);
  assert(r.events.slice(start).every(e => e.kind !== "read"), "layout read after animate");
  for (const n of container.children) {
    assert.equal(n.animation.keyframes[0].transform, "translate(0px, -40px)");
    assert.equal(n.animation.options.duration, r.DUR.medium);
  }
});

test("flight ends precisely at the latest moving/replaced target", () => {
  const r = runtime(), ghost = r.node(from);
  let target = r.node(dest), lands = 0;
  r.flight(ghost, from, () => target, { duration: 320, onLand: () => lands++ });
  r.step(0); r.step(160);
  target.isConnected = false;
  target = r.node({ ...dest, left: 450, top: 160, width: 120 });
  r.step(319);
  assert.equal(lands, 0);
  r.step(320);
  assert.equal(ghost.style.transform, "translate(460.00px, 154.50px) rotate(-0.00deg) scale(1.5000)");
  assert.equal(lands, 1);
});

// Golden frames from 7dda64f32f2ed66c312f019e4926a3d33609a3a5. Also works in a release zip without Git.
const expected = [
  ["translate(0.00px, 0.00px) rotate(0.00deg) scale(1.0000)",null,true],
  ["translate(8.56px, -2.08px) rotate(-0.78deg) scale(1.0164)",null,true],
  ["translate(49.43px, 5.67px) rotate(-1.91deg) scale(1.0695)",null,true],
  ["translate(137.45px, 27.91px) rotate(-3.54deg) scale(1.1777)",null,true],
  ["translate(186.86px, 39.22px) rotate(-4.62deg) scale(1.2417)",null,true],
  ["translate(215.48px, 47.45px) rotate(-5.00deg) scale(1.2763)",null,true],
  ["translate(238.74px, 61.97px) rotate(-4.16deg) scale(1.2902)",null,true],
  ["translate(248.43px, 80.90px) rotate(-1.91deg) scale(1.2723)",null,true],
  ["translate(250.00px, 94.50px) rotate(-0.00deg) scale(1.2500)",null,false],
  ["translate(250.00px, 94.50px) rotate(-0.00deg) scale(1.2500)",null,false],
  ["translate(0.00px, 0.00px) rotate(-8.00deg) scale(0.2000)","1",true],
  ["translate(0.00px, 0.00px) rotate(-8.00deg) scale(0.2000)","1",true],
  ["translate(0.00px, 0.00px) rotate(-8.00deg) scale(0.2000)","1",true],
  ["translate(49.43px, 5.67px) rotate(0.60deg) scale(0.2109)","1",true],
  ["translate(137.45px, 27.91px) rotate(13.05deg) scale(0.3772)","1",true],
  ["translate(186.86px, 39.22px) rotate(20.32deg) scale(0.6548)","0.7051313756083988",true],
  ["translate(225.26px, 51.80px) rotate(25.07deg) scale(1.0072)","0.39795353831042557",true],
  ["translate(243.14px, 67.87px) rotate(24.89deg) scale(1.2044)","0.25484053594917966",true],
  ["translate(248.43px, 80.90px) rotate(22.89deg) scale(1.2533)","0.21252708516750496",true],
  ["translate(250.00px, 94.50px) rotate(20.00deg) scale(1.2500)","0.19999999999999996",false],
];
test("flight preserves trajectory and opacity with one static shadow", () => {
  let frame = 0;
  for (const opts of [{}, { delay: 40, tilt: 8, endRotate: 20, startRotate: -8, startScale: 0.2, scaleLate: 0.7, endOpacity: 0.2 }]) {
    const next = runtime(), b = next.node(from);
    next.flight(b, from, dest, { duration: 320, ...opts });
    for (const t of [0, 16, 40, 80, 120, 160, 220, 280, 320, 360]) {
      next.step(t);
      assert.match(b.style.boxShadow, /0 15px 25px/);
      assert.equal(next.events.filter(e => e.key === "boxShadow").length, 1);
      assert.deepEqual([b.style.transform, b.style.opacity ?? null, b.isConnected], expected[frame++], "frame at " + t);
    }
  }
});

// 牌飛進詳情：格子裡只露出插畫中間一段，起點要剛好是那一段（等比縮放，不擠扁），落地才打開成整張。
function visibleAt(start, to) {
  const [, tx, ty, s] = start.transform.match(/translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)$/).map(Number);
  const [t, r, b, l] = start.clipPath.match(/inset\(([\d.]+)px ([\d.]+)px ([\d.]+)px ([\d.]+)px/).slice(1).map(Number);
  return { s, left: to.left + tx + l * s, top: to.top + ty + t * s, right: to.left + tx + (to.width - r) * s, bottom: to.top + ty + (to.height - b) * s };
}
for (const [name, from, objectPosition] of [
  ["tall grid card (crop the sides)", { left: 395.9, top: 454, width: 78.06, height: 154.27 }, "50% 22%"],
  ["wide source (crop top 22%, bottom 78%)", { left: 40, top: 60, width: 200, height: 120 }, "50% 22%"],
]) {
  test("cropFlipStart: " + name + " starts exactly on the visible slice, uniformly scaled", () => {
    for (const path of paths) {
      const rt = runtime(new URL(path, import.meta.url));
      const to = { left: 388, top: 126.2, width: 192, height: 280.8 };
      const v = visibleAt(rt.cropFlipStart(from, to, { objectPosition }), to);
      for (const k of ["left", "top"]) assert.ok(Math.abs(v[k] - from[k]) < 0.2, `${path} ${k} ${v[k]} vs ${from[k]}`);
      assert.ok(Math.abs(v.right - (from.left + from.width)) < 0.2, `${path} right ${v.right}`);
      assert.ok(Math.abs(v.bottom - (from.top + from.height)) < 0.2, `${path} bottom ${v.bottom}`);
      assert.ok(Math.abs(v.s - Math.max(from.width / to.width, from.height / to.height)) < 1e-3);
    }
  });
}

if (failures) process.exitCode = 1;
