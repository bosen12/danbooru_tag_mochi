/**
 * 牌系（web6/tagmap-view.js）：四個方位怎麼分、會擠掉誰、版面不重疊，以及伺服器 /api/tag-links 的擋法。
 * 不開瀏覽器、不打 /api/gen。畫面（攤開、走、＋、托盤）在 test_web6_ux_browser 之外手動驗。
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const NL = String.fromCharCode(10);

registerHooks({
  resolve(specifier, context, next) {
    const parent = context.parentURL ? fileURLToPath(context.parentURL) : "";
    // web6 的畫面檔有幾支是伺服器從 web/ 補上的（engine.js、card-art.js、scroll-lock.js）。node 沒有這層。
    if (specifier.startsWith("./") && dirname(parent) === join(root, "web6")) {
      const local = join(dirname(parent), specifier.slice(2));
      if (!existsSync(local)) {
        const shared = join(root, "web", specifier.slice(2));
        if (existsSync(shared)) return next(pathToFileURL(shared).href, context);
      }
    }
    return next(specifier, context);
  },
});

globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.location = { href: "http://127.0.0.1:8787/", origin: "http://127.0.0.1:8787", search: "", hash: "", pathname: "/" };
globalThis.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
{
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}
globalThis.document = {
  readyState: "loading",
  documentElement: { style: { overflow: "" }, dataset: {}, lang: "" },
  body: { style: { overflow: "" }, children: [] },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
};

// 開源版把 web6/ 和 web/ 合成一個 web/。
const W6 = existsSync(join(root, "web6/tagmap-view.js")) ? "web6" : "web";
const { relationsOf, poolEffect, lineage, layoutOf, loadTagLinks, pct, SECTORS } = await import(pathToFileURL(join(root, W6, "tagmap-view.js")).href);
const { indexLexicon, mutexSiblings } = await import(pathToFileURL(join(root, "web/engine.js")).href);
const { HARD_BANNED } = await import(pathToFileURL(join(root, "web/card-art.js")).href);

let failed = 0;
function ok(name, cond, detail) {
  if (cond) console.log(`ok   ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}` + (detail ? NL + "  " + detail : ""));
  }
}

const data = JSON.parse(readFileSync(join(root, "web/lexicon.json"), "utf8"));
const lex = indexLexicon(data);
const banned = new Set([...HARD_BANNED, ...(data.characterBan || []).map((x) => String(x).toLowerCase())]);
const visible = (t) => lex.byTag.has(t) && !banned.has(t);
const tags = (list) => list.map((n) => n.tag);

/* ---------- 四個方位 ---------- */
{
  const links = new Map([
    ["hat", { cos: 296, ab: 1000, ba: 88 }],
    ["black hat", { cos: 170, ab: 219, ba: 132 }],
    ["red headwear", { cos: 300, ab: 300, ba: 300 }],
    ["school uniform", { cos: 120, ab: 90, ba: 30 }],
    ["sailor collar", { cos: 140, ab: 100, ba: 40 }],
    ["loli", { cos: 900, ab: 900, ba: 900 }],
  ]);
  const g = relationsOf(lex, "beret", { visible, links });
  const all = [...g.up, ...g.down, ...g.mutex, ...g.cos].map((n) => n.tag);
  ok("貝雷帽：帽子在上位（親戚／附帶）", tags(g.up).includes("hat"), tags(g.up).join());
  ok("一張牌只出現在一個方位", all.length === new Set(all).size);
  ok("互斥只列引擎認的同格牌", g.mutex.every((n) => mutexSiblings(lex, "beret").includes(n.tag)));
  ok("Danbooru 方位不重複列規則上有關的牌、照 cos 由高到低", !tags(g.cos).includes("hat") && tags(g.cos).indexOf("sailor collar") < tags(g.cos).indexOf("school uniform"), tags(g.cos).join());
  ok("hardban 的字不出現在任何方位", !all.some((t) => banned.has(t)) && !all.includes("loli"));
  ok("下位都是會帶出它、或是它的一種的牌", g.down.every((n) => n.rule && n.rule.target === "beret"));
  const hidden = relationsOf(lex, "beret", { visible: (t) => visible(t) && t !== "hat", links });
  ok("看不到的牌（分級、廢字簍）整個不列", ![...hidden.up, ...hidden.down, ...hidden.mutex, ...hidden.cos].some((n) => n.tag === "hat"));
  // 互斥：規則說互斥、Danbooru 又常一起標的浮到前面（隔代的除外，它們固定最前）
  const plain = mutexSiblings(lex, "beret").filter((t) => visible(t) && !lineage(lex, "beret", t)).sort();
  const pickLast = plain.at(-1);
  const mx = relationsOf(lex, "beret", { visible, links: new Map([...links, [pickLast, { cos: 999, ab: 500, ba: 500 }]]) });
  const firstNonGen = mx.mutex.find((n) => !lineage(lex, "beret", n.tag));
  ok(`互斥：常一起標的那張（${pickLast}）排在沒數字的前面`, firstNonGen?.tag === pickLast, tags(mx.mutex).slice(0, 5).join());
}

/* ---------- 隔代附帶 ---------- */
{
  const line = lineage(lex, "pom pom beanie", "hat");
  ok("絨球毛帽 → … → 帽子 是同一條附帶鏈", Array.isArray(line) && line[0] === "pom pom beanie" && line.at(-1) === "hat", String(line));
  ok("沒關係的兩張不是同一條鏈", lineage(lex, "beret", "beach") === null);
}

/* ---------- 放進池子會怎樣（跟放牌同一個 applyPin） ---------- */
{
  const same = mutexSiblings(lex, "beret").find((t) => visible(t) && !lineage(lex, "beret", t));
  const eff = poolEffect(lex, new Set([same]), new Set(), "beret");
  ok(`同格互斥的牌（${same}）放進來會被貝雷帽擠掉`, eff.kept && eff.dropped.includes(same), JSON.stringify(eff));
  const kin = poolEffect(lex, new Set(["hat"]), new Set(), "beret");
  ok("貝雷帽和帽子是親戚：不擠掉", kin.kept && !kin.dropped.length, JSON.stringify(kin));
  ok("已經在池裡的牌：inPool", poolEffect(lex, new Set(["beret"]), new Set(), "beret").inPool === true);
  const before = new Set([same]);
  poolEffect(lex, before, new Set(), "beret");
  ok("算的時候不動到原本的池子", before.size === 1 && before.has(same));
}

/* ---------- 版面：不重疊、不出界、不壓中間那張 ---------- */
{
  const many = (n, rel) => Array.from({ length: n }, (_, i) => ({ tag: `${rel}${i}`, rel }));
  const groups = { up: many(14, "implies"), down: many(20, "implies"), mutex: many(40, "mutex"), cos: many(40, "cos") };
  for (const [W, H] of [[1100, 680], [1440, 780], [1920, 960]]) {
    const L = layoutOf(groups, W, H);
    const nodes = L.nodes;
    let overlap = 0, outside = 0, onCenter = 0;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      if (a.x - 46 < 0 || a.x + 46 > W || a.y - 69 < 0 || a.y + 69 > H) outside++;
      if (Math.abs(a.x - L.cx) * 2 < 92 + 196 && Math.abs(a.y - L.cy) * 2 < 138 + 312) onCenter++;
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        if (Math.abs(a.x - b.x) < 92 && Math.abs(a.y - b.y) < 138) overlap++;
      }
    }
    const shown = nodes.length + Object.values(L.overflow).reduce((s, n) => s + n, 0);
    ok(`${W}×${H}：${nodes.length} 張不重疊、不出界、不壓中間`, !overlap && !outside && !onCenter, `overlap=${overlap} outside=${outside} center=${onCenter}`);
    ok(`${W}×${H}：放不下的算進「+N 張」，一張不少`, shown === 114, String(shown));
    ok(`${W}×${H}：每個方位不超過上限`, Object.entries(SECTORS).every(([k, s]) => nodes.filter((n) => n.key === k).length <= s.cap));
  }
}

/* ---------- 讀數字 ---------- */
{
  let calls = 0;
  const fake = async (url) => {
    calls += 1;
    if (url.includes("broken")) throw new Error("offline");
    return { ok: true, json: async () => ({ ok: true, tag: "beret", posts: 144841, links: [["hat", 296, 1000, 88], ["bad"], [3, 1, 1, 1]] }) };
  };
  const a = await loadTagLinks("Beret", fake);
  ok("數字讀進來：對方 → {cos, ab, ba}，壞的列丟掉", a.posts === 144841 && a.links.size === 1 && a.links.get("hat").ab === 1000, JSON.stringify([...a.links]));
  await loadTagLinks("beret", fake);
  ok("同一張只問一次（大小寫收成同一種）", calls === 1, String(calls));
  const b = await loadTagLinks("broken", fake);
  await loadTagLinks("broken", fake);
  ok("連不上：空的、不記快取（下次再試）", b.links.size === 0 && calls === 3, String(calls));
  ok("百分比：100% 不寫小數、小的留一位", pct(1000) === "100%" && pct(88) === "8.8%" && pct(-1) === "—");
}

/* ---------- 伺服器：/api/tag-links ---------- */
const work = mkdtempSync(join(tmpdir(), "tagmap-view-"));
const py = join(work, "check_tag_links.py");
writeFileSync(
  py,
  `
import json, os, sys
from pathlib import Path
root = sys.argv[1]
work = Path(sys.argv[2])
os.environ["NO_OUTPUT_PRUNE"] = "1"
os.environ["GEN_LOG_PATH"] = str(work / "gen_log.jsonl")
os.environ["APP_SETTINGS"] = str(work / "settings.json")
os.environ["CARD_ART_CUSTOM_PATH"] = str(work / "card_art_custom.json")
os.environ["NO_CARD_BAKE"] = "1"
os.environ["THUMB_CACHE_DIR"] = str(work / "thumb-cache")
sys.path.insert(0, root)
import server

failed = 0
def ok(name, cond, detail=""):
    global failed
    if cond:
        print("ok  ", name)
    else:
        failed += 1
        print("FAIL", name, detail)

server._TAG_LINKS_OVERRIDE = work / "missing.json"
ok("沒有檔：空的、不壞", server.tag_links_payload("beret") == {"ok": True, "tag": "beret", "posts": -1, "links": []})
ok("沒有檔：圖數也是空的", server.tag_posts_payload() == {"ok": True, "posts": {}})

# 序號：0 beret、1 hat、2 loli、3 anya (spy x family)、4 sailor collar
doc = {
  "tags": ["beret", "hat", "loli", "anya (spy x family)", "sailor collar"],
  "posts": [144841, 900000, 50000, 3000, 70000],
  "links": [
    [1, 296, 1000, 88, 2, 500, 500, 500, 3, 400, 400, 400],
    [0, 296, 88, 1000],
    [0, 500, 500, 500],
    [0, 400, 400, 400],
    [0, 120, 300, 40],
  ],
}
path = work / "tag_links.json"
path.write_text(json.dumps(doc), encoding="utf-8")
server._TAG_LINKS_OVERRIDE = path
one = server.tag_links_payload("Beret")
names = [r[0] for r in one["links"]]
ok("大小寫對到檔裡的名字、帶圖數", one["tag"] == "beret" and one["posts"] == 144841, str(one))
ok("hardban（loli）和禁用角色不給", "loli" not in names and "anya (spy x family)" not in names, str(names))
ok("別張清單裡的這張也算（sailor collar 只存在它自己的清單）", "sailor collar" in names, str(names))
sc = next(r for r in one["links"] if r[0] == "sailor collar")
ok("反過來的那邊換成從這張看出去：P(對方|這張)=40、P(這張|對方)=300", sc == ["sailor collar", 120, 40, 300], str(sc))
ok("兩邊都有的只列一次、照 cos 由高到低", names == ["hat", "sailor collar"], str(names))
ok("問 hardban 的字：空的", server.tag_links_payload("loli")["links"] == [] and server.tag_links_payload("loli")["posts"] == -1)
ok("問禁用角色：空的", server.tag_links_payload("anya (spy x family)")["links"] == [])
ok("問不在資料裡的：空的", server.tag_links_payload("nope")["links"] == [])
posts = server.tag_posts_payload()["posts"]
ok("圖數：被擋的不給", posts == {"beret": 144841, "hat": 900000, "sailor collar": 70000}, str(posts))

(work / "bad.json").write_text("{", encoding="utf-8")
server._TAG_LINKS_OVERRIDE = work / "bad.json"
ok("壞掉的 JSON：空的、不壞", server.tag_links_payload("beret")["links"] == [])
server._TAG_LINKS_OVERRIDE = path

h = server.Handler.__new__(server.Handler)
h._allowed = lambda: True
sent = {}
h._json = lambda code, obj, *a, **k: sent.update(code=code, obj=obj, kw=k)
h.path = "/api/tag-links?tag=beret"
h._do_get()
ok("GET /api/tag-links?tag= 走這條、200", sent.get("code") == 200 and sent["obj"]["links"][0][0] == "hat", str(sent))
sent.clear()
h.path = "/api/tag-links?posts=1"
h._do_get()
ok("GET ?posts=1 回圖數、帶 ETag", sent.get("code") == 200 and "beret" in sent["obj"]["posts"] and sent["kw"].get("conditional") is True, str(sent))

# 真的那份（web/tag_links.json）：貝雷帽兩邊合起來，帽子 100%。
server._TAG_LINKS_OVERRIDE = None
real = server.tag_links_payload("beret")
hat = next((r for r in real["links"] if r[0] == "hat"), None)
ok("真資料：貝雷帽的圖幾乎都標了帽子", hat is not None and hat[2] >= 950, str(hat))
ok("真資料：hardban 的字一個都沒有", not any(server.norm_tag(r[0]) in server._tag_links_blocked() for r in real["links"]))

sys.exit(failed)
`,
  "utf8"
);
const pyRun = spawnSync("python", [py, root, work], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" } });
process.stdout.write(pyRun.stdout || "");
process.stderr.write(pyRun.stderr || "");
if (pyRun.error) {
  failed += 1;
  console.error(`FAIL 起不了 python ${pyRun.error.message}`);
} else if (pyRun.status !== 0) {
  failed += 1;
  console.error(`FAIL 伺服器牌系測試（exit ${pyRun.status}）`);
}
rmSync(work, { recursive: true, force: true });

if (failed) {
  console.error(`牌系測試：${failed} 項沒過`);
  process.exit(1);
}
console.log("牌系測試通過");
