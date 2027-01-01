/**
 * 字盒的分類籤（細分類，見 scripts/subgroups.py）。
 * 同一家族（「地點・住家」的「地點」）連在一起的收成一串：家族名寫一次，籤上只寫後半，
 * 一個花色三十幾格也只佔幾行。章只在整格的牌都是同一個章時才標（細分類可能跨小分類收字）。
 * 角色（動漫／遊戲／其他）不相鄰也併：卡冊開「含禁用」時禁用角色接在牌庫最後面，又從「動漫」排起，
 * 以前拆成「動漫」七十幾顆、整排六百多 px（2027-01-01）。其他花色照舊只併相鄰的，籤的順序不變。
 * 補牌解析（replay-library.js）用同一套，所以不放在 cards.js（那支會帶進整套介面和動畫）。英文名的分隔是「 · 」。
 * 回傳 [{ fam, seal, items: [{ g, zh, short, seal }] }]；fam 是 null 的那串就是單獨的籤。
 */
export function groupChips(cards) {
  // 章取這一格多數牌的章（過半才算）：「天空」收了一張滿月（小分類是場景雜項、沒有章），
  // 其他都是「天」章，籤上就標「天」。
  const subs = new Map();
  for (const c of cards) {
    let s = subs.get(c.group);
    if (!s) subs.set(c.group, (s = { g: c.group, zh: c.groupZh || c.group, n: 0, seals: new Map(), chara: c.suit === "chara" }));
    s.n += 1;
    if (c.seal) s.seals.set(c.seal, (s.seals.get(c.seal) || 0) + 1);
  }
  for (const s of subs.values()) {
    const [top, n] = [...s.seals].sort((a, b) => b[1] - a[1])[0] || [null, 0];
    s.seal = n * 2 > s.n ? top : null;
  }
  const runs = [];
  for (const s of subs.values()) {
    const [, fam = null, rest] = /^(.+?)(?:・| · )(.+)$/u.exec(s.zh) || [];
    const item = { g: s.g, zh: s.zh, short: fam ? rest : s.zh, seal: s.seal };
    const last = fam && s.chara ? runs.find((r) => r.fam === fam) : runs[runs.length - 1];
    if (fam && last && last.fam === fam) last.items.push(item);
    else runs.push({ fam, items: [item] });
  }
  for (const r of runs) {
    if (r.fam && r.items.length === 1) {
      r.items[0].short = r.items[0].zh;
      r.fam = null;
    }
    const seals = new Map();
    for (const i of r.items) if (i.seal) seals.set(i.seal, (seals.get(i.seal) || 0) + 1);
    const [top, n] = [...seals].sort((a, b) => b[1] - a[1])[0] || [null, 0];
    r.seal = r.fam && n * 2 > r.items.length ? top : null;
  }
  return runs;
}
