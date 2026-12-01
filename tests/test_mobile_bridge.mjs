// 墨池 iPhone App 的抽牌橋（web6/mobile-bridge.js）：App 不自己寫規則，全部經過這支呼叫墨池網頁同一套模組。
// 這裡守住：同一顆種子抽出來跟網頁的路（drawWithSeed ＋ withEffectiveHeats）一模一樣、沒存設定時是全年齡、
// 禁用角色和分級用不了的牌放不進去、份量寫回提示詞、送 ComfyUI 前跳脫括號、英文版的字照 locales/en.js。
// node scripts/test_mobile_bridge.mjs（英文那段由自己再開一個 node 跑：語言在載入 i18n.js 時就決定了）。
import { existsSync, readFileSync } from "node:fs";
import { register } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

register(
  "data:text/javascript," +
    encodeURIComponent(`
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
export async function resolve(spec, ctx, next) {
  if (ctx.parentURL && ctx.parentURL.includes("/web6/") && (spec.startsWith("./") || spec.startsWith("../"))) {
    const u = new URL(spec, ctx.parentURL);
    if (u.protocol === "file:" && !existsSync(fileURLToPath(u))) return next(u.href.replace("/web6/", "/web/"), ctx);
  }
  return next(spec, ctx);
}`)
);
const EN = process.env.MOBILE_BRIDGE_EN === "1";
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.addEventListener ??= () => {};
globalThis.MochiLanguage = { resolve: () => (EN ? "en" : "zh-Hant") };
// boot() 用 fetch 讀詞庫、卡面清單：這裡直接讀檔（App 那邊是 WKWebView 的 mochi-engine://）。
const WEB = new URL("../web/", import.meta.url);
globalThis.fetch = async (url) => {
  const path = fileURLToPath(new URL(String(url), WEB));
  if (!existsSync(path)) return { ok: false, status: 404, json: async () => ({}) };
  const body = readFileSync(path, "utf8");
  return { ok: true, status: 200, json: async () => JSON.parse(body) };
};

const dir = existsSync(new URL("../web6/mobile-bridge.js", import.meta.url)) ? "../web6/" : "../web/";
const B = await import(new URL(dir + "mobile-bridge.js", import.meta.url));
const { FIRST_RUN_SETTINGS } = await import(new URL(dir + "first-run.js", import.meta.url));
const E = await import(new URL("../web/engine.js", import.meta.url));
const { drawWithSeed, withEffectiveHeats } = await import(new URL("../web/draw-with-seed.js", import.meta.url));
const { HARD_BANNED } = await import(new URL("../web/card-art.js", import.meta.url));

let failed = 0;
const ok = (name, cond, detail = "") => {
  if (cond) console.log("ok   " + name);
  else {
    failed++;
    console.log("FAIL " + name + (detail ? "\n     " + detail : ""));
  }
};

const meta = await B.boot({ base: "./" });
const data = JSON.parse(readFileSync(new URL("lexicon.json", WEB), "utf8"));
const lex = E.indexLexicon(data);

if (EN) {
  ok("英文：尺度、分級照 locales/en.js", meta.english && meta.heats[0].label === "Activity" && meta.ratings[0].label === "General", JSON.stringify(meta.heats));
  const r = B.draw({ settings: null, pins: [], bans: [], weights: {} }, { n: 1, seeds: [7] });
  ok("英文：成品小牌的來源寫英文", r.shots[0].cards.every((c) => !/[㐀-鿿]/.test(c.label)), JSON.stringify(r.shots[0].cards.map((c) => c.label)));
  const girl = B.configure({ settings: null, pins: [], bans: [], weights: {} }, { who: "girl" }).state;
  const hid = B.library(girl, { query: "胖", limit: 50 });
  ok("英文：收起來的原因沒有中文", !!hid.hidden && !/[㐀-鿿]/.test(hid.hidden.text), JSON.stringify(hid.hidden));
  process.exit(failed ? 1 : 0);
}

const empty = { settings: null, pins: [], bans: [], weights: {} };
// 沒存過設定：跟網頁第一次打開一樣（first-run.js：全年齡、人物不限、每段 0）。
ok("沒存過設定：全年齡、人物不限、每段 0（跟網頁第一次一樣）", meta.defaults.rating === "general" && meta.defaults.heatCellsV === 1 && meta.defaults.girl === true && meta.defaults.boy === true && ["feature", "clothing", "pose", "env"].every((k) => meta.defaults.counts[k] === 0), JSON.stringify({ rating: meta.defaults.rating, girl: meta.defaults.girl, boy: meta.defaults.boy, counts: meta.defaults.counts }));
ok(
  "尺度清單是四個尺度格（id、label、on、blocked、why）",
  meta.heats.map((h) => h.id).join() === "activity,tease,flash,sex" && meta.heats.every((h) => typeof h.label === "string" && typeof h.on === "boolean" && typeof h.blocked === "boolean" && typeof h.why === "string"),
  JSON.stringify(meta.heats)
);

// 同一顆種子：橋抽出來的跟網頁那條路（drawWithSeed、withEffectiveHeats）一字不差。
{
  const seeds = [1, 42, 9001, 123456789];
  const r = B.draw(empty, { n: seeds.length, seeds });
  const s = withEffectiveHeats(E.sanitizeSettings(FIRST_RUN_SETTINGS, data));
  const same = seeds.every((seed, i) => r.shots[i] && r.shots[i].positive === drawWithSeed(lex, s, new Set(), new Set(HARD_BANNED), seed).positive);
  ok("同一顆種子跟網頁抽出來一樣", same, r.shots.map((x) => x.positive).join("\n     "));
}

// 放牌：附帶、互斥照 applyPin；成品上那張標「釘選」，份量寫回 (tag:1.2)。
{
  const tag = lex.byTag.has("smile") ? "smile" : data.tags.find((x) => x.section === "feature").tag;
  let st = B.pin(empty, tag).state;
  ok("放牌：進了合成池", st.pins.includes(tag));
  st = B.weigh(st, tag, 1).state;
  ok("份量往上一檔：1.2", st.weights[tag] === 1.2, JSON.stringify(st.weights));
  const shot = B.draw(st, { n: 1, seeds: [5] }).shots[0];
  ok("成品：釘的牌來源是釘選、寫成 (tag:1.2)", shot.cards.some((c) => c.tag === tag && c.from === "pin" && c.label === "釘選") && shot.positive.includes(`(${tag}:1.2)`), shot.positive);
  st = B.clear(st, tag).state;
  ok("拿掉：合成池和份量都清掉", !st.pins.includes(tag) && !(tag in st.weights));
}

// 互斥：同一格的第二張換掉第一張，回報換下來的。
{
  const pair = data.tags.filter((x) => x.mutex === "hair_length").map((x) => x.tag).slice(0, 2);
  if (pair.length === 2) {
    const a = B.pin(empty, pair[0]).state;
    const r = B.pin(a, pair[1]);
    ok("互斥：後放的換掉先放的，說得出原因", r.state.pins.includes(pair[1]) && !r.state.pins.includes(pair[0]) && r.gone.includes(pair[0]) && r.note.length > 0, JSON.stringify(r));
  }
}

// 禁用角色：放不進去、抽不出來、blocked() 抓得到。
{
  const ban = (data.characterBan || [])[0];
  if (ban) {
    const r = B.pin(empty, ban);
    ok("禁用角色放不進合成池", r.refused && !r.state.pins.includes(ban), JSON.stringify(r));
    ok("blocked() 抓到禁用角色（底線、份量寫法也算）", B.blocked(`1girl, (${ban.replace(/ /g, "_")}:1.2)`).length === 1);
    const s = B.draw(empty, { n: 1, seeds: [3], extras: [{ text: ban, w: 1 }] }).shots[0];
    ok("自製牌的詞庫外字是禁用角色：不進提示詞", !s.positive.toLowerCase().includes(ban.toLowerCase()), s.positive);
  }
}

// 分級：全年齡用不了的牌放不進去，字盒也看不到。
{
  const adult = data.tags.find((x) => lex.byTag.has(x.tag) && E.ratingBlocked(x, "general") && !E.ratingBlocked(x, "explicit") && x.section === "pose");
  ok("找得到全年齡用不了的牌（測試樣本）", !!adult);
  if (adult) {
    const r = B.pin(empty, adult.tag);
    ok("全年齡：色情的牌放不進去，提示換分級", !!r.refused && !r.state.pins.includes(adult.tag), JSON.stringify(r.refused));
    const lib = B.library(empty, { query: adult.tag, limit: 500 });
    ok("全年齡：字盒看不到色情的牌", !lib.cards.some((c) => c.tag === adult.tag));
  }
}

// 字盒搜尋：中文、英文都找得到（cards.js 的 searchCards）。
{
  const zh = B.library(empty, { query: "微笑" });
  const en = B.library(empty, { query: "smile" });
  ok("字盒：中文、英文都搜得到", zh.total > 0 && en.total > 0 && en.cards[0].tag === "smile", `${zh.total} ${en.total} ${en.cards[0]?.tag}`);
}

// 字盒收牌：跟網頁 visible() 一樣，性別、時代不合的收起來；合成池裡的仍然看得到。hidden 的 patch 丟給 configure。
{
  const girl = B.configure(empty, { who: "girl" }).state;
  const fat = B.library(girl, { query: "胖", limit: 500 });
  ok("只開女生搜「胖」：不列男生的牌", fat.cards.length > 0 && fat.cards.every((c) => c.gate !== "male") && !fat.cards.some((c) => c.tag === "fat man"));
  ok(
    "只開女生搜「胖」：收起來的原因是人物改成不限",
    !!fat.hidden && fat.hidden.count > 0 && fat.hidden.patch && fat.hidden.patch.who === "any" && /是男生的牌$/.test(fat.hidden.text || "") && fat.hidden.label === "人物改成不限",
    JSON.stringify(fat.hidden)
  );
  const opened = B.configure(girl, (fat.hidden && fat.hidden.patch) || {}).state;
  ok("人物改成不限之後搜「胖」：胖男出現", B.library(opened, { query: "胖", limit: 500 }).cards.some((c) => c.tag === "fat man"));

  const modern = B.configure(empty, { era: "modern" }).state;
  const kimono = B.library(modern, { query: "和服", limit: 500 });
  ok("現代、只看這個時代：搜「和服」不列 kimono", !kimono.cards.some((c) => c.tag === "kimono"));
  ok(
    "現代搜「和服」：收起來的原因是時代改成混合",
    !!kimono.hidden && kimono.hidden.patch && kimono.hidden.patch.era === "mix" && /不屬於現在的時代$/.test(kimono.hidden.text || "") && kimono.hidden.label === "時代改成混合",
    JSON.stringify(kimono.hidden)
  );
  const mixed = B.configure(modern, (kimono.hidden && kimono.hidden.patch) || {}).state;
  ok("時代改成混合之後 kimono 出現", B.library(mixed, { query: "和服", limit: 500 }).cards.some((c) => c.tag === "kimono"));
  ok("eraOnly 關掉：現代也列 kimono", B.library(modern, { query: "和服", limit: 500, eraOnly: false }).cards.some((c) => c.tag === "kimono"));

  const heldBoy = B.pin(girl, "fat man");
  ok("釘了胖男：只開女生也看得到", !heldBoy.refused && B.library(heldBoy.state, { query: "胖", limit: 500 }).cards.some((c) => c.tag === "fat man"), JSON.stringify(heldBoy.refused || null));
  const heldKimono = B.pin(modern, "kimono");
  ok("釘了和服：現代、只看這個時代也看得到", !heldKimono.refused && B.library(heldKimono.state, { query: "和服", limit: 500 }).cards.some((c) => c.tag === "kimono"), JSON.stringify(heldKimono.refused || null));
}

// 每段張數：照 stepSkeleton，骨架格跟著熄。
{
  const r = B.configure(empty, { count: ["feature", 1] }).state.settings;
  ok("每段張數：長相 1，其他骨架格熄掉", r.counts.feature === 1 && r.offGroups.some((k) => k.startsWith("feature:")), JSON.stringify(r.offGroups));
  // 尺度格要姿勢有張數才用得到（第一次打開每段 0）：這裡拉到 6（自由補）再看。
  const free = B.configure(empty, { count: ["pose", 6] }).state;
  const zero = B.rules(empty).heats;
  ok("姿勢 0：尺度格都不會挑到（on 全關），設定裡亮著的照寫在 set", zero.every((h) => h.on === false) && zero.filter((h) => h.set).map((h) => h.id).join() === "tease,flash,sex", JSON.stringify(zero));
  ok("姿勢 0：按尺度格被擋下", !!B.configure(empty, { heat: "tease" }).refused);
  const g = B.rules(free);
  const byId = Object.fromEntries(g.heats.map((h) => [h.id, h]));
  ok(
    "全年齡：預設亮誘惑、走光、性愛；走光和性愛被分級擋掉",
    g.heats.map((h) => h.id).join() === "activity,tease,flash,sex" && byId.activity.on === false && byId.tease.on === true && byId.tease.blocked === false && byId.flash.on === true && byId.flash.blocked && byId.flash.why.length > 0 && byId.sex.blocked && byId.sex.why.length > 0,
    JSON.stringify(g.heats)
  );
  const x = B.configure(free, { heat: "sex" });
  ok("全年齡：按性愛被擋下，格子沒被改", !!x.refused && B.rules(x.state).heats.find((h) => h.id === "sex").on === true, JSON.stringify(x.refused));
  const offTease = B.configure(free, { heat: "tease" });
  ok(
    "按誘惑：熄掉，寫進 pose:tease，不靠 heats",
    !offTease.refused && offTease.state.settings.offGroups.includes("pose:tease") && offTease.state.settings.heatCellsV === 1 && B.rules(offTease.state).heats.find((h) => h.id === "tease").on === false && JSON.stringify(offTease.state.settings.heats) === JSON.stringify(meta.defaults.heats),
    JSON.stringify(offTease.state.settings.offGroups)
  );
  const onAct = B.configure(offTease.state, { heat: "activity" });
  ok("按活動：亮起來（pose:activity 拿掉）", !onAct.refused && !onAct.state.settings.offGroups.includes("pose:activity") && B.rules(onAct.state).heats.find((h) => h.id === "activity").on === true);
  const exp = B.configure(free, { rating: "explicit" }).state;
  ok("色情：走光、性愛不再被擋", B.rules(exp).heats.filter((h) => h.id === "flash" || h.id === "sex").every((h) => h.blocked === false && h.why === ""));
  const poseUp = B.configure(offTease.state, { count: ["pose", 8] }).state.settings;
  ok("姿勢張數拉高：尺度格維持熄著的誘惑，不跟著全亮", poseUp.counts.pose === 8 && poseUp.offGroups.includes("pose:tease") && !poseUp.offGroups.includes("pose:flash"));
  // 選格模式（姿勢 1）點亮活動：跟網頁一樣換掉基本格，抽的時候真的挑到活動（以前畫面亮著、抽的還是身體）。
  const pick = B.configure(empty, { count: ["pose", 1] }).state;
  const act = B.configure(pick, { heat: "activity" }).state;
  const actShots = B.draw(act, { n: 6, seeds: [1, 2, 3, 4, 5, 6] }).shots;
  // 驗實際抽到的牌（shownHeat），不只方向：以前畫面亮著、方向是活動，送出的卻只有身體格。
  ok("選格模式點亮活動：on、6 張成品都真的是活動", B.rules(act).heats.find((h) => h.id === "activity").on === true && actShots.length === 6 && actShots.every((s) => s.heat === "activity" && s.shownHeat === "activity"), JSON.stringify(actShots.map((s) => [s.heat, s.shownHeat])));
  // 第一次打開只調張數 0 → 1 → 6：預設亮的誘惑、走光、性愛回來（以前選格熄掉後就一直全熄）
  const reFree = B.configure(B.configure(empty, { count: ["pose", 1] }).state, { count: ["pose", 6] }).state;
  ok("姿勢 0 → 1 → 6：預設尺度格回來", B.rules(reFree).heats.filter((h) => h.set).map((h) => h.id).join() === "tease,flash,sex", JSON.stringify(B.rules(reFree).heats));
  // 抽完才加的字（觸發詞）裡有姿勢牌：成品尺度算進去
  const trig = B.draw(empty, { n: 1, seeds: [1], trigger: "drawing (action)" }).shots[0];
  ok("觸發詞裡的姿勢牌算進成品尺度", trig.positive.includes("drawing (action)") && trig.shownHeat === "activity", JSON.stringify([trig.positive, trig.shownHeat]));
  // 調張數 1 → 6 → 1：選到的活動留著（跟網頁同一套），成品照樣是活動。
  const back = B.configure(B.configure(act, { count: ["pose", 6] }).state, { count: ["pose", 1] }).state;
  const backShot = B.draw(back, { n: 1, seeds: [1] }).shots[0];
  ok("姿勢 1 → 6 → 1：活動還選著，成品是活動", B.rules(back).heats.find((h) => h.id === "activity").on === true && backShot.shownHeat === "activity", JSON.stringify([B.rules(back).heats.find((h) => h.id === "activity"), backShot.shownHeat]));
  // 一次送選格 offGroups＋尺度格：跟分兩次送一樣，選格不被尺度格算出的 offGroups 蓋掉（GPT Sol 第十七輪審查）。
  {
    const base1 = B.configure(B.configure(empty, { count: ["feature", 1] }).state, { count: ["pose", 1] }).state;
    const litFeature = (st) => E.skeletonLit(st.settings, "feature");
    const toEyes = [...new Set([...(base1.settings.offGroups || []).filter((k) => k !== "feature:eyes"), ...litFeature(base1)])];
    const together = B.configure(base1, { offGroups: toEyes, heat: "activity" });
    const apart = B.configure(B.configure(base1, { offGroups: toEyes }).state, { heat: "activity" });
    const seeds = [1, 2, 3, 4];
    const pos = (st) => B.draw(st, { n: seeds.length, seeds, pins: ["1girl", "solo"] }).shots.map((s) => s.positive);
    ok(
      "一次送選格＋尺度格＝分兩次送（長相換成眼睛、活動亮）",
      !together.refused && litFeature(together.state).join() === "feature:eyes" && JSON.stringify(litFeature(together.state)) === JSON.stringify(litFeature(apart.state)) && B.rules(together.state).heats.find((h) => h.id === "activity").on === true && JSON.stringify(pos(together.state)) === JSON.stringify(pos(apart.state)),
      JSON.stringify([litFeature(base1), litFeature(together.state), litFeature(apart.state)])
    );
  }
  // 尺度格被擋下時，同一次送來的尺寸也寫進回傳的狀態（Grok 第十八輪審查）。
  {
    const exp6 = B.configure(B.configure(empty, { rating: "explicit" }).state, { count: ["pose", 6] }).state;
    const one = B.configure(exp6, { size: "portrait", rating: "general", heat: "sex" });
    const two = B.configure(B.configure(exp6, { size: "portrait", rating: "general" }).state, { heat: "sex" });
    const zero = B.configure(empty, { size: "portrait", count: ["pose", 1], heat: "flash" });
    ok(
      "尺度格被擋下：一次送的尺寸照樣套上（跟分兩次送一樣）",
      !!one.refused && !!two.refused && !!zero.refused && one.state.settings.width === 832 && one.state.settings.height === 1216 && JSON.stringify(one.state.settings) === JSON.stringify(two.state.settings) && zero.state.settings.width === 832 && zero.state.settings.counts.pose === 1,
      JSON.stringify([one.state.settings.width, one.state.settings.height, zero.state.settings.width])
    );
  }
  const shot = B.draw(free, { n: 1, seeds: [7] }).shots[0];
  ok("成品帶 shownHeat（null 或四格之一，不限定抽到哪張）", shot && (shot.shownHeat === null || ["activity", "tease", "flash", "sex"].includes(shot.shownHeat)), JSON.stringify(shot && shot.shownHeat));
  const m = B.configure(empty, { era: "mix" }).state;
  ok("時代：混合＝全部時代＋eraMix", B.rules(m).era === "mix" && m.settings.eraMix === true);
  const one = B.configure(empty, { era: "edo" }).state;
  ok("時代：指定江戶", B.rules(one).era === "edo" && one.settings.eras.join() === "edo");
  const boy = B.configure(empty, { who: "boy" }).state;
  ok("畫面裡有誰：男", B.rules(boy).who === "boy" && boy.settings.girl === false);
  const s = B.configure(empty, { size: "portrait" }).state.settings;
  ok("尺寸：直 832×1216", s.width === 832 && s.height === 1216);
}

// 送 ComfyUI：消歧義括號跳脫、份量照留。
ok("toComfy：bow (weapon) 跳脫，(smile:1.2) 不動", B.toComfy("bow (weapon), (smile:1.2)") === "bow \\(weapon\\), (smile:1.2)", B.toComfy("bow (weapon), (smile:1.2)"));

// 英文版：另開一個 node（i18n.js 載入時就決定語言）。
{
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, MOBILE_BRIDGE_EN: "1" }, encoding: "utf8" });
  process.stdout.write(r.stdout);
  if (r.status !== 0) {
    failed++;
    console.log("FAIL 英文版\n" + r.stderr);
  }
}

console.log(failed ? `\n${failed} failed` : "\nall ok");
process.exit(failed ? 1 : 0);
