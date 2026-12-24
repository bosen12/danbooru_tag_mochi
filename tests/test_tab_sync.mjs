// 兩個分頁一起開時的存檔合併（web6/tab-sync.js 的 makeShelf、settingsToWrite）。
// 以前每個分頁把記憶體裡那份整個寫回去：A 收藏、做完 Hires，B 一存就蓋回舊版；在卡冊換的分級被墨池寫回去。
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
// 這邊在 web6/，開源版（tests/ 是從這裡複製過去的）在 web/。
const here = new URL("../web6/tab-sync.js", import.meta.url);
const { makeShelf, settingsToWrite } = await import(existsSync(here) ? here : new URL("../web/tab-sync.js", import.meta.url));

function storage() {
  let data = [];
  return { read: () => JSON.parse(JSON.stringify(data)), write: (v) => (data = JSON.parse(JSON.stringify(v))), get: () => data };
}
const shelfOn = (box) => makeShelf({ read: box.read, write: box.write, max: 5, when: (s) => s.at });

test("retain older active jobs from another tab when the newest prints fill the shelf", () => {
  const box = storage();
  const shelf = makeShelf({ ...box, max: 1, when: (s) => s.at, protect: (s) => s.live });
  box.write([{ id: "printing", at: 2, live: true }, { id: "old", at: 1 }]);
  shelf.save([{ id: "new", at: 3 }]);
  assert.deepEqual(box.get().map((s) => s.id), ["new", "printing"]);
});

test("B saving its untouched copy keeps A's newer collect", () => {
  const box = storage();
  box.write([{ id: "x", at: 1, albumId: null }, { id: "y", at: 2, albumId: null }]);
  const a = shelfOn(box);
  const b = shelfOn(box);
  const aMem = a.load(box.read());
  const bMem = b.load(box.read());
  aMem[0].albumId = "r1";
  a.save(aMem);
  // B prints a new one; its copy of x is the old one it never touched.
  const adopted = b.save([{ id: "z", at: 3, albumId: null }, ...bMem]);
  assert.equal(box.get().find((s) => s.id === "x").albumId, "r1");
  assert.deepEqual(adopted.map((s) => s.id), ["x"]);
  assert.deepEqual(box.get().map((s) => s.id).sort(), ["x", "y", "z"]);
});

test("what this tab changed itself still wins", () => {
  const box = storage();
  box.write([{ id: "x", at: 1, albumId: null }]);
  const a = shelfOn(box);
  const mem = a.load(box.read());
  mem[0].albumId = "mine";
  a.save(mem);
  assert.equal(box.get()[0].albumId, "mine");
});

test("another tab's new item is kept, and an item this tab removed stays removed", () => {
  const box = storage();
  box.write([{ id: "x", at: 1 }, { id: "gone", at: 0 }]);
  const a = shelfOn(box);
  const mem = a.load(box.read()).filter((s) => s.id !== "gone");
  box.write([{ id: "new", at: 5 }, ...box.read()]);
  a.save(mem);
  assert.deepEqual(box.get().map((s) => s.id), ["new", "x"]);
});

test("an item another tab removed is not saved back, and this tab is told to drop it", () => {
  const box = storage();
  box.write([{ id: "s1", at: 1 }, { id: "s2", at: 2 }]);
  const goneA = [];
  const a = makeShelf({ read: box.read, write: box.write, max: 5, when: (s) => s.at, gone: (ids) => goneA.push(...ids) });
  const b = shelfOn(box);
  const aMem = a.load(box.read());
  const bMem = b.load(box.read());
  b.save(bMem.filter((s) => s.id !== "s1"));
  // A never touched s1; it saves its whole (old) list after collecting s2.
  a.save(aMem.map((s) => (s.id === "s2" ? { ...s, albumId: "r2" } : s)));
  assert.deepEqual(box.get().map((s) => s.id), ["s2"]);
  assert.equal(box.get()[0].albumId, "r2");
  assert.deepEqual(goneA, ["s1"]);
});

test("an item this tab changed after another tab removed it stays (this tab wins)", () => {
  const box = storage();
  box.write([{ id: "s1", at: 1, albumId: null }]);
  const a = shelfOn(box);
  const b = shelfOn(box);
  const aMem = a.load(box.read());
  b.load(box.read());
  b.save([]);
  a.save([{ ...aMem[0], albumId: "r1" }]);
  assert.deepEqual(box.get().map((s) => s.id), ["s1"]);
});

test("undoing this tab's own removal brings the item back", () => {
  const box = storage();
  box.write([{ id: "s1", at: 1 }, { id: "s2", at: 2 }]);
  const a = shelfOn(box);
  const mem = a.load(box.read());
  a.save(mem.filter((s) => s.id !== "s1"));
  a.save(mem);
  assert.deepEqual(box.get().map((s) => s.id).sort(), ["s1", "s2"]);
});

test("a storage event that removed an untouched item reports it gone", () => {
  const box = storage();
  box.write([{ id: "x", at: 1 }, { id: "y", at: 2 }]);
  const gone = [];
  const b = makeShelf({ read: box.read, write: box.write, max: 5, when: (s) => s.at, gone: (ids) => gone.push(...ids) });
  const mem = new Map(b.load(box.read()).map((s) => [s.id, s]));
  mem.get("y").image = "local-edit.png";
  b.changed([], (id) => mem.get(id) || null);
  assert.deepEqual(gone, ["x"], "y was edited here, so it stays");
});

test("the other tab undoing its removal is not erased by this tab's next save", () => {
  const box = storage();
  box.write([{ id: "s1", at: 1 }, { id: "s2", at: 2 }]);
  const a = shelfOn(box);
  const b = shelfOn(box);
  let aMem = a.load(box.read());
  const bMem = b.load(box.read());
  b.save(bMem.filter((s) => s.id !== "s1"));
  a.changed(box.read(), (id) => aMem.find((s) => s.id === id) || null);
  aMem = aMem.filter((s) => s.id !== "s1"); // A took it off its wall too
  b.save(bMem); // B pressed undo
  a.save(aMem);
  assert.deepEqual(box.get().map((s) => s.id).sort(), ["s1", "s2"]);
});

test("waitedAt alone does not count as a change", () => {
  const box = storage();
  box.write([{ id: "x", at: 1, waiting: true, waitedAt: 100, job: null }]);
  const a = shelfOn(box);
  const b = shelfOn(box);
  a.load(box.read());
  const bMem = b.load(box.read());
  // A gets a job id for x; B saves the same waiting copy with a fresh waitedAt.
  a.save([{ id: "x", at: 1, waiting: false, waitedAt: 0, job: "j1", live: true }]);
  b.save([{ ...bMem[0], waitedAt: 999 }]);
  assert.equal(box.get()[0].job, "j1", "B must not clobber the job A started");
});

test("storage events adopt only what this tab has not touched", () => {
  const box = storage();
  box.write([{ id: "x", at: 1, image: null }, { id: "y", at: 2, image: null }]);
  const b = shelfOn(box);
  const mem = new Map(b.load(box.read()).map((s) => [s.id, s]));
  mem.get("y").image = "local-edit.png";
  const theirs = [{ id: "x", at: 1, image: "a.png" }, { id: "y", at: 2, image: "a2.png" }];
  const got = b.changed(theirs, (id) => mem.get(id) || null);
  assert.deepEqual(got.map((s) => s.id), ["x"]);
});

// 瀏覽器儲存空間滿了：write 回 false、存檔不變（2026-12-24）。以前照樣記成「存好了」，下一次存檔把沒存進去的
// 當成別的分頁撤下的，每印一張，上一張就從牆上消失。
function fullableStorage() {
  const box = storage();
  const state = { full: false };
  const write = (v) => (state.full ? false : (box.write(v), true));
  return { ...box, write, put: box.write, state };
}
const tabOn = (box) => {
  const tab = { mem: [], gone: [] };
  const shelf = makeShelf({ read: box.read, write: box.write, max: 9, when: (s) => s.at, gone: (ids) => {
    tab.gone.push(...ids);
    tab.mem = tab.mem.filter((s) => !ids.includes(s.id));
  } });
  tab.mem = shelf.load(box.read());
  tab.save = () => {
    const got = shelf.save(tab.mem.map((s) => ({ ...s })));
    for (const t of got) tab.mem = tab.mem.map((s) => (s.id === t.id ? { ...t } : s));
    return got;
  };
  tab.hear = () => {
    for (const t of shelf.changed(box.read(), (id) => tab.mem.find((s) => s.id === id) || null)) tab.mem = tab.mem.map((s) => (s.id === t.id ? { ...t } : s));
  };
  return tab;
};
const ids = (list) => list.map((s) => s.id).sort();

test("storage full: prints that could not be saved stay on the wall, and are saved once there is room again", () => {
  const box = fullableStorage();
  box.put([{ id: "old", at: 1 }]);
  const a = tabOn(box);
  box.state.full = true;
  for (const n of [2, 3, 4]) {
    a.mem = [{ id: `p${n}`, at: n }, ...a.mem];
    a.save();
  }
  assert.deepEqual(a.gone, []);
  assert.deepEqual(ids(a.mem), ["old", "p2", "p3", "p4"]);
  assert.deepEqual(ids(box.get()), ["old"], "nothing was written");
  box.state.full = false;
  a.save();
  assert.deepEqual(ids(box.get()), ["old", "p2", "p3", "p4"]);
  // 之後的存檔、別的分頁的刪除照舊。
  const b = tabOn(box);
  b.mem = b.mem.filter((s) => s.id !== "p2");
  b.save();
  a.save();
  assert.deepEqual(a.gone, ["p2"]);
  assert.deepEqual(ids(box.get()), ["old", "p3", "p4"]);
});

test("storage full: another tab's removal, its undo and its newer copy are still followed", () => {
  const box = fullableStorage();
  box.put([{ id: "x", at: 1, image: null }, { id: "y", at: 2, image: null }]);
  const a = tabOn(box);
  box.state.full = true;
  a.mem = [{ id: "p", at: 3 }, ...a.mem];
  a.save();
  // 別的分頁撤下 x、印好 y（那邊存得進去）。
  box.put([{ id: "y", at: 2, image: "y1.png" }]);
  assert.deepEqual(ids(a.save()), ["y"]);
  assert.deepEqual(a.gone, ["x"], "x was removed elsewhere, p was not");
  // y 又換了一次：這邊沒動過，還是跟那邊的（換過來的那份要記得）。
  box.put([{ id: "y", at: 2, image: "y2.png" }]);
  assert.deepEqual(a.save().map((s) => s.image), ["y2.png"]);
  // 那邊按復原，x 回來了；這邊空間也空出來：x、y2 都不能被蓋掉。
  box.put([{ id: "x", at: 1, image: null }, { id: "y", at: 2, image: "y2.png" }]);
  box.state.full = false;
  a.save();
  assert.deepEqual(ids(box.get()), ["p", "x", "y"]);
  assert.equal(box.get().find((s) => s.id === "y").image, "y2.png");
});

test("storage full: what this tab removed stays removed, its undo and its edits are saved later", () => {
  const box = fullableStorage();
  box.put([{ id: "x", at: 1, albumId: null }, { id: "y", at: 2 }, { id: "z", at: 3 }]);
  const a = tabOn(box);
  box.state.full = true;
  const y = a.mem.find((s) => s.id === "y");
  a.mem = a.mem.filter((s) => s.id === "x").map((s) => ({ ...s, albumId: "r1" }));
  a.save();
  a.mem = [...a.mem, y];
  a.save();
  box.state.full = false;
  a.save();
  assert.deepEqual(ids(box.get()), ["x", "y"]);
  assert.equal(box.get().find((s) => s.id === "x").albumId, "r1");
  assert.deepEqual(a.gone, []);
});

test("settingsToWrite only writes the fields this tab changed", () => {
  const stored = { rating: "sensitive", count: 1, ratingFree: true };
  const prev = { rating: "general", count: 1, ratingFree: false };
  const next = { rating: "general", count: 2, ratingFree: false };
  assert.deepEqual(settingsToWrite(stored, prev, next), { rating: "sensitive", count: 2, ratingFree: true });
  assert.deepEqual(settingsToWrite(null, prev, next), next, "nothing stored yet: write everything");
});
