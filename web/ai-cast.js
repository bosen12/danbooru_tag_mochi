/**
 * AI補牌照「人物」設定：沒開的那個性別，不讓模型補（1girl、裙子這類會把人帶進來的牌）。
 * 伺服器的補牌模型只看手上的牌，不知道網頁上選了男還是女；以前選「男」，AI 照樣補出女生（2026-12-24）。
 * 墨池、AI補牌面板、疊印台共用這一份，算出來的併進 /api/complete 的 exclude。
 */
const NEEDS_FEMALE = new Set(["female", "2female", "yuri"]);
const NEEDS_MALE = new Set(["male", "2male", "yaoi"]);

const side = (item) => {
  const needs = Array.isArray(item?.needs) ? item.needs : item?.needs ? [item.needs] : [];
  return {
    female: item?.gate === "female" || needs.some((n) => NEEDS_FEMALE.has(n)),
    male: item?.gate === "male" || needs.some((n) => NEEDS_MALE.has(n)),
  };
};

const listOf = new WeakMap();
function lists(lex) {
  let got = listOf.get(lex);
  if (!got) {
    got = { female: [], male: [] };
    for (const item of lex.data.tags) {
      const s = side(item);
      if (s.female) got.female.push(item.tag);
      if (s.male) got.male.push(item.tag);
    }
    listOf.set(lex, got);
  }
  return got;
}

/** 手上這些牌裡實際有誰：{ girl, boy }。看不出有人（只有景物）回 null，叫的人改看設定。 */
export function castOf(lex, tags) {
  let girl = false;
  let boy = false;
  for (const tag of tags) {
    const s = side(lex.byTag.get(tag));
    girl ||= s.female;
    boy ||= s.male;
  }
  return girl || boy ? { girl, boy } : null;
}

/**
 * cast：{ girl, boy }（設定，或引擎先時這張實際抽到的人物）。inUse：手上已經有的牌。
 * 手上已經有那個性別的牌（使用者自己放的），就算設定沒開也不擋：池中的牌一律進圖，補牌要配得上它。
 * 兩邊都沒開（只要景物）時不加：那時該不該有人由別的規則管。
 */
export function castExclude(lex, cast, inUse = []) {
  let girl = !!cast?.girl;
  let boy = !!cast?.boy;
  if (girl === boy) return [];
  for (const tag of inUse) {
    const s = side(lex.byTag.get(tag));
    girl ||= s.female;
    boy ||= s.male;
  }
  if (girl && boy) return [];
  return girl ? lists(lex).male : lists(lex).female;
}
