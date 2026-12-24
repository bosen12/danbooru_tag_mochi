// 避開重複（V7.3）的手牌記憶：web6/hand-memory.js。node scripts/test_hand_memory.mjs
import assert from "node:assert/strict";
import { pathToFileURL, fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import path from "node:path";

// 這邊是 web6/，開源版（tests/ 複製過去）是 web/
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = ["web6", "web"].map((d) => path.join(ROOT, d, "hand-memory.js")).find((f) => existsSync(f));
assert.ok(SRC, "找不到 web6/hand-memory.js 或 web/hand-memory.js");
const FILE = pathToFileURL(SRC).href;
let tabs = 0;
// 每次 import 一份新的模組 = 一個新分頁（或重新整理後的同一頁）
const openTab = () => import(`${FILE}?tab=${++tabs}`);

class Storage {
  constructor() { this.m = new Map(); this.full = false; }
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) {
    if (this.full && !this.m.has(k) && [...this.m.keys()].filter((x) => x.startsWith("mochi.hand.")).length >= 20) throw new Error("QuotaExceededError");
    this.m.set(k, String(v));
  }
  removeItem(k) { this.m.delete(k); }
}
const useStore = (s) => {
  Object.defineProperty(globalThis, "localStorage", { value: s, configurable: true, writable: true });
  return s;
};
const handKeys = (s) => [...s.m.keys()].filter((k) => k.startsWith("mochi.hand.v1."));
const batch = (n, size = 3) => Array.from({ length: size }, (_, i) => `t${n}_${i}`);
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test("開關預設開、能關、重開還在、壞值當開", async () => {
  const s = useStore(new Storage());
  const a = await openTab();
  assert.equal(a.avoidRepeats(), true);
  a.setAvoidRepeats(false);
  assert.equal(a.avoidRepeats(), false);
  assert.equal((await openTab()).avoidRepeats(), false);
  s.setItem("mochi.avoidRepeats", "garbage");
  assert.equal((await openTab()).avoidRepeats(), true);
});

test("記了馬上讀得到、最新在前、整理牌", async () => {
  useStore(new Storage());
  const a = await openTab();
  assert.deepEqual(a.readHandHistory(), []);
  a.rememberHand(["a", "b"]);
  a.rememberHand([" c ", "c", 3, null, "", "d"]);
  assert.deepEqual(a.readHandHistory(), [["c", "d"], ["a", "b"]]);
  assert.equal(a.rememberHand([]), null);
  assert.equal(a.rememberHand([1, ""]), null);
  assert.equal(a.readHandHistory().length, 2);
  a.rememberHand(Array.from({ length: 80 }, (_, i) => "x" + i));
  assert.equal(a.readHandHistory()[0].length, 50);
  const got = a.readHandHistory();
  got[0].push("mutate");
  assert.equal(a.readHandHistory()[0].length, 50, "回傳的是副本");
});

test("最多 100 批，舊的刪掉；關著也照記", async () => {
  const s = useStore(new Storage());
  const a = await openTab();
  a.setAvoidRepeats(false);
  for (let i = 0; i < 130; i++) a.rememberHand(batch(i));
  const h = a.readHandHistory();
  assert.equal(h.length, 100);
  assert.deepEqual(h[0], batch(129));
  assert.deepEqual(h[99], batch(30));
  assert.equal(handKeys(s).length, 100);
});

test("重新整理後還在", async () => {
  useStore(new Storage());
  (await openTab()).rememberHand(["keep"]);
  assert.deepEqual((await openTab()).readHandHistory(), [["keep"]]);
});

test("兩個分頁交錯寫，一筆都不丟、順序照寫入", async () => {
  const s = useStore(new Storage());
  const a = await openTab(), b = await openTab();
  const real = Date.now;
  Date.now = () => 1_800_000_000_000; // 同一毫秒
  try {
    for (let i = 0; i < 60; i++) (i % 2 ? b : a).rememberHand(batch(i));
  } finally {
    Date.now = real;
  }
  for (const tab of [a, b, await openTab()]) {
    const h = tab.readHandHistory();
    assert.equal(h.length, 60);
    assert.deepEqual(h, Array.from({ length: 60 }, (_, i) => batch(59 - i)));
  }
  assert.equal(handKeys(s).length, 60);
});

test("時間倒退，新的一批仍在最前", async () => {
  useStore(new Storage());
  const a = await openTab();
  a.rememberHand(["old"]);
  const real = Date.now;
  Date.now = () => 1_000_000_000_000;
  try {
    (await openTab()).rememberHand(["new"]);
  } finally {
    Date.now = real;
  }
  assert.deepEqual((await openTab()).readHandHistory(), [["new"], ["old"]]);
});

test("壞掉的紀錄略過並清掉，其他的不受影響", async () => {
  const s = useStore(new Storage());
  const a = await openTab();
  a.rememberHand(["a"]);
  s.setItem("mochi.hand.v1.zzzzzzzzz.bad.0000", "{not json");
  s.setItem("mochi.hand.v1.zzzzzzzzy.bad.0000", JSON.stringify({ tags: ["x"] }));
  s.setItem("mochi.hand.v1.zzzzzzzzx.bad.0000", "[]");
  s.setItem("other.key", "keep");
  assert.deepEqual(a.readHandHistory(), [["a"]]);
  a.rememberHand(["b"]);
  assert.deepEqual(a.readHandHistory(), [["b"], ["a"]]);
  assert.equal(handKeys(s).length, 2);
  assert.equal(s.getItem("other.key"), "keep");
});

// 同 test_v73_browser.mjs「broken storage」後半：壞的那批不能把最舊的一批好的擠掉。
test("壞的不佔名額：寫入後仍留 100 批好的（先數好的再截）", async () => {
  const s = useStore(new Storage());
  s.setItem("other.key", "keep");
  const pre = "mochi.hand.v1.";
  const at = (i) => pre + (1e12 + i).toString(36).padStart(9, "0") + ".dirty0.0000";
  const h = (name, n) => Array.from({ length: n }, (_, i) => `${name}-${i}`);
  s.setItem(at(200), JSON.stringify(["ok-0", 1, null, "", " ok-1 ", "ok-1"]));
  s.setItem(at(199), JSON.stringify("not-a-hand"));
  s.setItem(at(198), JSON.stringify(h("long", 80)));
  for (let i = 0; i < 130; i++) s.setItem(at(i), JSON.stringify(h(`d${i}`, 3)));
  let list = (await openTab()).readHandHistory();
  assert.equal(list.length, 100);
  assert.deepEqual(list[0], ["ok-0", "ok-1"]);
  assert.deepEqual(list[1], h("long", 50));
  assert.deepEqual(list[2], h("d129", 3));
  assert.deepEqual(list[99], h("d32", 3));
  const a = await openTab();
  a.rememberHand(h("fresh", 6));
  list = a.readHandHistory();
  assert.equal(list.length, 100, "a broken entry must not push out a good hand");
  assert.deepEqual(list[0], h("fresh", 6));
  assert.deepEqual(list[1], ["ok-0", "ok-1"]);
  assert.deepEqual(list[99], h("d33", 3));
  const keys = handKeys(s);
  assert.equal(keys.length, 100, "存著的剛好 100 批好的");
  assert.ok(!keys.includes(at(199)), "壞的那筆清掉");
  assert.ok(keys.includes(at(33)) && !keys.includes(at(32)));
  assert.equal(s.getItem("other.key"), "keep");
  assert.deepEqual((await openTab()).readHandHistory(), list, "重開一樣");
});

test("讀不到內容（getItem 丟錯）的不當壞的刪", async () => {
  const s = useStore(new Storage());
  const a = await openTab();
  a.rememberHand(["x"]);
  const real = s.getItem.bind(s);
  s.getItem = () => { throw new Error("x"); };
  a.rememberHand(["y"]);
  s.getItem = real;
  assert.equal(handKeys(s).length, 2);
  assert.deepEqual((await openTab()).readHandHistory(), [["y"], ["x"]]);
});

test("儲存空間滿了：存不進的記在本頁", async () => {
  const s = useStore(new Storage());
  s.full = true;
  const a = await openTab();
  for (let i = 0; i < 30; i++) a.rememberHand(batch(i));
  assert.deepEqual(a.readHandHistory()[0], batch(29));
  assert.equal(a.readHandHistory().length, 30);
  assert.equal(handKeys(s).length, 20, "真的有撞到空間上限");
  assert.deepEqual((await openTab()).readHandHistory()[0], batch(19), "重開只剩存進去的");
});

test("禁用儲存（存取就丟錯）：本頁照常記、開關照常切", async () => {
  Object.defineProperty(globalThis, "localStorage", { get() { throw new Error("SecurityError"); }, configurable: true });
  const a = await openTab();
  assert.equal(a.avoidRepeats(), true);
  a.setAvoidRepeats(false);
  assert.equal(a.avoidRepeats(), false);
  for (let i = 0; i < 105; i++) a.rememberHand(batch(i));
  assert.equal(a.readHandHistory().length, 100);
  assert.deepEqual(a.readHandHistory()[0], batch(104));
  const broken = { get length() { throw new Error("x"); }, key() { throw new Error("x"); }, getItem() { throw new Error("x"); }, setItem() { throw new Error("x"); }, removeItem() { throw new Error("x"); } };
  useStore(broken);
  const b = await openTab();
  b.rememberHand(["ok"]);
  assert.deepEqual(b.readHandHistory(), [["ok"]]);
});

test("開關寫不進去（丟錯或默默不存）：剛切的不被儲存裡的舊值蓋掉", async () => {
  for (const setItem of [() => { throw new Error("QuotaExceededError"); }, () => {}]) {
    const s = useStore(new Storage());
    s.setItem("mochi.avoidRepeats", "1");
    s.setItem = setItem;
    const a = await openTab();
    assert.equal(a.avoidRepeats(), true);
    a.setAvoidRepeats(false);
    assert.equal(a.avoidRepeats(), false);
    a.rememberHand(["m"]);
    assert.deepEqual(a.readHandHistory(), [["m"]]);
  }
});

test("刪不掉舊的（removeItem 丟錯）：仍只回最新 100 批", async () => {
  const s = useStore(new Storage());
  s.removeItem = () => { throw new Error("x"); };
  const a = await openTab();
  for (let i = 0; i < 120; i++) a.rememberHand(batch(i));
  const h = (await openTab()).readHandHistory();
  assert.equal(h.length, 100);
  assert.deepEqual(h[0], batch(119));
  assert.deepEqual(h[99], batch(20));
});

test("格式不對、時間亂填的 key：略過、清掉，新的照常排最前", async () => {
  const s = useStore(new Storage());
  s.setItem("mochi.hand.v1.zzzzzzzzzz.abcdef.0000", '["evil1"]'); // 時間十位
  s.setItem("mochi.hand.v1.0000000001.x", '["evil2"]');
  s.setItem("mochi.hand.v1.", '["evil3"]');
  const a = await openTab();
  assert.deepEqual(a.readHandHistory(), []);
  a.rememberHand(["a"]);
  a.rememberHand(["b"]);
  assert.deepEqual((await openTab()).readHandHistory(), [["b"], ["a"]]);
  assert.equal(handKeys(s).length, 2);
  // 格式對但時間被改成最大：新寫的不能爆位數被當壞的清掉
  s.setItem("mochi.hand.v1.zzzzzzzzz.zzzzzz.zzzz", '["max"]');
  const b = await openTab();
  b.rememberHand(["c"]);
  b.rememberHand(["d"]);
  const h = (await openTab()).readHandHistory();
  assert.equal(h.length, 5);
  assert.ok(h.some((x) => x[0] === "c") && h.some((x) => x[0] === "d"));
  assert.ok(h.findIndex((x) => x[0] === "d") < h.findIndex((x) => x[0] === "c"), "同一頁新的在前");
  assert.equal(handKeys(s).length, 5);
});

test("沒有 localStorage（Node、Worker）", async () => {
  useStore(undefined);
  const a = await openTab();
  a.rememberHand(["n"]);
  assert.deepEqual(a.readHandHistory(), [["n"]]);
  assert.equal(a.avoidRepeats(), true);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log("ok  ", name);
  } catch (err) {
    failed++;
    console.log("FAIL", name, "\n", err);
  }
}
console.log(failed ? `${failed} failed` : `all ${tests.length} passed`);
process.exit(failed ? 1 : 0);
