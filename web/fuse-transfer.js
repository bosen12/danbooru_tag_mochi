import { applyPin, indexLexicon, sanitizeSettings } from "./engine.js";
import { HARD_BANNED } from "./card-art.js";
import { ratingBlocked, ratingOf } from "./rules/rating.js";
import { emptyBed, placeCard, sanitizeBed } from "./fuse-bed.js";
import { loadBans, loadFuseSettings, loadSettings, peekTab, TAB_FUSE } from "./store.js";
import { FIRST_RUN_SETTINGS } from "./first-run.js";
import { reviewTransfer } from "./transfer.js";
import { isCustomTag, customOf } from "./custom-cards.js";

/**
 * 自製牌在疊印台是攤開放的（fuse.js placeCustom）：版上只有裡面那幾張牌。從墨池帶來、套用牌組也要一樣，
 * 以前直接把「custom:…」放上版，那張看不到、試印的提示詞也沒有它（2026-12-24）。
 * 份量：指定過的照指定的，沒有就用自製牌裡存的。customs：攤開了哪幾張（詞庫外的字另外記）。
 */
export function openCustoms(tags, weights = {}) {
  const out = [];
  const w = { ...weights };
  const customs = [];
  for (const tag of tags) {
    const c = isCustomTag(tag) && customOf(tag);
    if (!c) {
      out.push(tag);
      continue;
    }
    customs.push(tag);
    delete w[tag];
    for (const m of c.members) {
      out.push(m.tag);
      if (m.w !== 1 && w[m.tag] == null) w[m.tag] = m.w;
    }
  }
  return { tags: [...new Set(out)], weights: w, customs };
}

// 預告及真正收牌都跑同一套規則，互斥、附帶及目的地的分級都會影響結果。
export function transferredBed(tags, weights, lib, lex, settings, bans) {
  let bed = emptyBed();
  ({ tags, weights } = openCustoms(tags, weights));
  const deps = { lex, applyPin: (l, p, b, t) => applyPin(l, p, b, t, { eraMix: settings.eraMix, keepMutex: settings.pinMutex === false, companions: settings.pinCompanions !== false }) };
  for (const tag of tags) {
    const item = lib.byTag.get(tag);
    if (item && !bans.has(tag) && !ratingBlocked(item.item, ratingOf(settings)) && !HARD_BANNED.includes(tag)) {
      bed = placeCard(bed, tag, deps).bed;
    }
  }
  return sanitizeBed({ ...bed, weights }, tag => lib.byTag.has(tag));
}

export function reviewFuseTransfer(tags, weights, lib, data, lex, zh, proceed) {
  if (!peekTab(TAB_FUSE)?.bed?.pins?.length) return proceed();
  const settings = sanitizeSettings(loadFuseSettings() || loadSettings() || FIRST_RUN_SETTINGS, data);
  const next = transferredBed(tags, weights, lib, lex || indexLexicon(data), settings, new Set(loadBans()));
  return reviewTransfer("fuse", next.pins, next.weights || {}, zh, proceed);
}
