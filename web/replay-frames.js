/* 「看它補一次」打開細節後的逐格內容：每一張牌從讀手牌到放進手牌，一格一格。
   數字都來自 scripts/fill_replay.py 的本次紀錄。由紀錄再算一次的標「由紀錄推算」，錄製時沒留下的標「沒有記錄」。
   build(R, { english, banned }) → { frames, chapters, last, fate, ui, tags, code, steps }；body 回 HTML 字串，畫面由 replay-one.js 接。 */
export function build(R, { english = false, banned = () => false } = {}) {
  // ---------- 字 ----------
  const SEC = { subject: "人物", feature: "長相", clothing: "服裝", pose: "姿勢", env: "場景", quality: "品質" };
  const ASK = ["整體", "人物", "長相", "服裝", "姿勢", "場景"]; // 六個提問者，順序同模型
  const DIM = { place: "地點", act: "動作", pose: "姿勢", view: "鏡頭", prop: "道具" };
  const GROUP = {
    hair_color: "髮色", eye_color: "瞳色", hair_length: "髮長", top: "上衣", bottom: "下身", onepiece: "連身服裝", feet: "鞋類", legs: "腿上",
    headwear: "頭部配件", camera: "鏡頭", expression: "表情", in_out: "室內外", body_pose: "身體姿勢", gaze: "視線", outer: "外套", neckwear: "脖子",
    hands: "手上", jewelry: "首飾", place: "地點", time: "晝夜", hair_style: "髮型", bangs: "瀏海", waist: "腰", activity: "活動", hand_g: "手勢",
    weather: "天氣", lighting: "光線",
  };
  // 有些分級的對照不是純空手，會混進「只看起手的人物、長相牌」那一次；那一次就排在空池之後。
  const castBase = R.passes.some(([k], i) => k === "hand" && i > 0 && R.passes[i - 1][0] === "empty");
  const BASE = castBase ? {
    tab: "跟對照比", small: "對照", title: "只看人物也常出現的牌，不算貼題", usual: "對照裡就很常見",
    lead: "程式另外算一份對照：四分之一看空手，四分之三只看起手的人物與長相牌。比對照明顯變多的，才算跟這個主題有關。",
    note: "粗的是有起手牌時的機率，細的是對照的機率。貼題 = ln((有起手牌 + 0.015) ÷ (對照 + 0.015))，0 代表沒有差別。",
  } : {
    tab: "跟空手比", small: "空手", title: "空手時也常出現的牌，不算貼題", usual: "空手時就很常見",
    lead: "程式另外讓模型在沒有任何牌時算一次。放進起手牌後明顯變多的，才算跟這個主題有關。",
    note: "粗的是有起手牌時的機率，細的是空手時的機率。貼題 = ln((有起手牌 + 0.015) ÷ (空手 + 0.015))，0 代表沒有差別。",
  };
  // 照墨池最近抽過的牌避重時才有：從第一張就會避開它們。
  const memory = R.meta.memory || {};
  const recent = !!(memory.avoid || memory.scene_history || memory.hand_history);
  const TERM = {
    prob: ["模型機率", "機率取對數；越接近 0 越有把握"],
    rare: ["冷門補償", "少見的牌補一點，常見的牌補得少"],
    support: ["配上主軸更合理", "主軸牌進來後，比只看起手牌時合理多少"],
    theme: ["貼題", castBase ? "有起手牌時，比對照多出現多少" : "有起手牌時，比沒有牌時多出現多少"],
    stray: ["搶走焦點", "會變成畫面主角、又跟主題無關的牌"],
    scene: ["特殊鏡頭", "有人物時，側面、俯視、遠景要夠貼題才不扣"],
    far: ["離題", "有起手牌後反而變少見"],
    plain: ["常見牌少扣一點", "到處都有的牌本來就不太貼題"],
    clue: ["起手牌的反證", "起手牌提供的反向線索"],
    focus: ["焦點類扣分", "跟起手人物、道具不合的焦點"],
    tension: ["補牌途中的反證", R.meta.args.rating === "general" && R.meta.args.mode === "balanced" ? "這個模式途中沒有再查一次" : "補第 5、11、19 張前重查，跟剛補的牌合不來就扣"],
    fit: ["整手搭配", "加上已補的牌，機率比起手時升或降"],
    rest: ["主動作補償", "減輕主動作在切題與搭配上的扣分"],
    look: ["最近出過", "最近幾手有它，或有同一種畫面"],
    hands: ["整手太像", "手上的牌跟之前某一手太像，那一手的其他牌就扣"],
    topic: ["拉回主題", "連抽時多推一把，免得越避越離題"],
  };
  const ADJ = {
    words: "字詞重複", sub: "同一小類", cos: "意思相近", empty: "這段還沒有牌", mix: "這段已補的張數", avoid: recent ? "最近用過" : "上一批用過",
    fresh: "還沒用過的場景類別", chain: "後段貼題調整", other: "其他",
  };
  const PART = { theme: "切題", joint: "互相支持", prob: "機率", count: "張數", novel: "新鮮度", past: "最近出過" };
  const OUT = {
    gap: "分數離第一名太遠", low: "機率太低", restate: "只是換個說法重講起手牌", count: "是人數，不是主題",
    vague: "太籠統，帶不出畫面", quota: "有關聯，但名額已滿", nocue: "起手牌沒有讓它明顯變多",
  };
  // 沒有主軸牌時，第 2 張改挑不同類的畫面，落選的理由跟第一張不同。
  const outWhy = (s, k) => (s.rule === 1 && (k === "quota" || k === "nocue") ? "不是這一步要找的新方向，或該方向名額已滿" : OUT[k]);
  const PASS = { empty: "空池", pool: "起手牌", batch: "一次比較好幾組", hand: "每補一張重讀一次" };

  // ---------- 小工具 ----------
  const SUIT = { subject: "cast", feature: "look", clothing: "wear", pose: "pose", env: "scene", quality: "style" };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // 不能列名稱的牌（禁用名單）：伺服器已經換成第 0 號，這裡再擋一次。
  const shown = R.tags.map((t, i) => i > 0 && !banned(t[0]));
  const zh = (id) => (shown[id] ? R.tags[id][english ? 0 : 1] : "不列名稱");
  const en = (id) => R.tags[id][0];
  const sec = (id) => R.tags[id][2] || "none";
  const nm = (id) => `「${esc(zh(id))}」`;
  const num = (x, d = 2) => {
    const s = Math.abs(x).toFixed(d);
    return (x < 0 && Number(s) !== 0 ? "−" : "") + s;
  };
  const sgn = (x, d = 2) => {
    const s = Math.abs(x).toFixed(d);
    return Number(s) === 0 ? s : (x < 0 ? "−" : "+") + s;
  };
  const pct = (p) => (p > 0 && p < 0.0005 ? "<0.1%" : `${(p * 100).toFixed(p < 0.0995 ? 2 : 1)}%`);
  const int = (n) => Number(n).toLocaleString("en-US");
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const sig = (z) => 1 / (1 + Math.exp(-z));
  const tiny = (x) => (x ? x.toFixed(7) : "0");

  const suit = (id) => `--suit:var(--suit-${SUIT[sec(id)] || "style"})`;
  const chip = (id) => (shown[id] ? `<button type="button" class="fc" style="${suit(id)}" data-card="${id}">${esc(zh(id))}</button>` : `<span class="fc" data-none>不列名稱</span>`);
  /** 大張的牌：先放一個位子，replay-one.js 換成真的牌（cards.js 的 cardNode）。 */
  const card = (id, i, small = "") => `<figure class="f-big">${shown[id] ? `<span data-big="${id}"></span>` : chip(id)}${small ? `<figcaption>${esc(small)}</figcaption>` : ""}</figure>`;
  const src = (kind) => `<small data-src="${kind}">${{ real: "真實紀錄", calc: "由紀錄推算", none: "沒有記錄" }[kind]}</small>`;
  const blk = (title, kinds, html, note) =>
    `<section class="f-blk"><header><h4>${title}</h4>${kinds.split(" ").map(src).join("")}</header>${html}${note ? `<p class="f-note">${note}</p>` : ""}</section>`;
  const seg = (label, key, names, on) =>
    `<div class="f-seg" role="group" aria-label="${label}"><span>${label}</span>${names.map((n, i) => `<button type="button" data-ui="${key}:${i}" aria-pressed="${i === on}">${esc(n)}</button>`).join("")}</div>`;
  const heat = (v, max) => {
    const a = Math.min(1, Math.abs(v) / (max || 1));
    return `--a:${(6 + a * 84).toFixed(0)}%;--c:var(${v < 0 ? "--color-accent-2" : "--color-pool-2"})${a > 0.55 ? ";color:oklch(97% .01 86)" : ""}`;
  };
  /** 0 在中間、往兩邊長的長條。 */
  const mid = (v, max) => {
    const w = Math.min(50, (Math.abs(v) / (max || 1)) * 50);
    return `<span class="f-bar" data-mid><i${v < 0 ? " data-neg" : ""} style="left:${v < 0 ? 50 - w : 50}%;width:${w}%"></i></span>`;
  };
  const left = (v, max, i, old) =>
    `<span class="f-bar"><i style="left:0;width:${Math.min(100, (v / (max || 1)) * 100)}%"></i>${old == null ? "" : `<u style="width:${Math.min(100, (old / (max || 1)) * 100)}%"></u>`}</span>`;

  /** 瀑布圖：一項一項往上加、往下扣。items：[名稱, 說明, 值] */
  function fall(items, total, totalName) {
    let c = 0;
    let lo = Math.min(0, total);
    let hi = Math.max(0, total);
    const rows = items.map(([name, hint, v]) => {
      const a = c;
      c += v;
      lo = Math.min(lo, c);
      hi = Math.max(hi, c);
      return { name, hint, v, a, b: c };
    });
    const x = (v) => ((v - lo) / (hi - lo || 1)) * 100;
    const bar = (a, b, neg) => `<span class="f-bar" style="--zero:${x(0)}%" data-zero><i${neg ? " data-neg" : ""} style="left:${x(Math.min(a, b))}%;width:${Math.abs(x(b) - x(a))}%"></i></span>`;
    return `<ul class="f-rows">${rows.map((r) => `<li><span>${r.name}${r.hint ? `<small>${r.hint}</small>` : ""}</span>${bar(r.a, r.b, r.v < 0)}<b>${sgn(r.v)}</b></li>`).join("")}<li data-sum><span>${totalName}</span>${bar(0, total, total < 0)}<b>${num(total)}</b></li></ul>`;
  }
  function termFall(row) {
    const all = R.cols.terms.map((k, i) => [k, row[8][i]]);
    const zero = all.filter(([k, v]) => Math.abs(v) < 0.0005 && k !== "rest").map(([k]) => TERM[k][0]);
    return fall(all.filter(([, v]) => Math.abs(v) >= 0.0005).map(([k, v]) => [...TERM[k], v]), row[7], "加減後的分數")
      + (zero.length ? `<p class="f-note">這張牌這次是 0 的項目：${zero.join("、")}</p>` : "");
  }

  // ---------- 整理每一步 ----------
  const draws = R.steps.filter((s) => s.kind === "draw");
  const pool = R.start.pool, leadID = R.meta.lead ? pool.find((id) => R.tags[id][0] === R.meta.lead) : undefined; // 先保證的那一張（只選一種尺度時）
  for (const s of draws) {
    s.at = new Map(s.rows.map((r, i) => [r[0], i]));
    s.no = new Map(s.deny.map((d) => [d[0], d.slice(1)]));
    s.kept = s.rows.filter((r) => r[1]);
    s.rawRank = new Map(s.kept.map((r, i) => [r[0], i + 1]));
    s.sorted = [...s.kept].sort((a, b) => b[10] - a[10]);
    s.newRank = new Map(s.sorted.map((r, i) => [r[0], i + 1]));
    s.w = s.rows[s.at.get(s.win)];
  }
  const stepOf = new Map(R.steps.map((s) => [s.n, s]));
  const placedBefore = (n) => R.steps.filter((s) => s.n < n).map((s) => s.win);

  function denyWhy(d, id, hand) {
    const [line, key, who, groups] = d;
    const names = who.map(nm).join("、");
    const known = {
      rating: "超出所選分級，由墨池面板排除",
      held: hand.includes(id) ? "已經在手上" : "已經列在不再挑選的名單",
      implied: who.length ? `手上的${names}已經包含它` : "手上的牌已經包含它",
      clash: groups.length
        ? `跟${names}互斥，都佔「${groups.map((g) => esc(GROUP[g] || g)).join("、")}」這一格`
        : `放進來會把${names || "手上的牌"}擠掉（沒有共同互斥組的記錄）`,
      quality: "是畫質用字，不是畫面內容",
      banned: "在禁用清單裡",
      character: "是角色牌，這次沒有開放",
      heat: "超過這次選的尺度",
      era: "跟這次的時代不合",
      section: "不在這次要補的段落",
      wear: "跟目前的穿著狀態矛盾",
      cast: "跟手上的人數矛盾",
      backdrop: "純色背景跟景物、天空、傢俱放不到一起",
      comp: `會自動帶出${names}，而它不能進來`,
      bannedcomp: "會自動帶出禁用的牌",
      policy: "被這批牌的情境規則排除",
      unknown: "詞庫裡沒有這張牌",
    };
    return { text: known[key] || "被這一行條件擋下", line };
  }
  function adjText(k, row) {
    if (k === "words" && row[11]) return row[11][0] === "broad" ? `手上已有更具體的「${esc(row[11][1])}」` : `是「${esc(row[11][1])}」的細項，又在同一段`;
    if (k === "cos" && row[12]) return `跟${nm(row[12][0])}意思相近（${row[12][1]}）`;
    return ADJ[k];
  }

  // ---------- 共用畫面 ----------
  function dotView(d, id) {
    const max = Math.max(...d.dims.map((x) => Math.abs(x[3])), Math.abs(d.rest), Math.abs(d.bias));
    const rows = d.dims.map(([k, a, b, p]) => `<li><span>第 ${k} 格<small>${num(a)} × ${num(b)}</small></span>${mid(p, max)}<b>${sgn(p)}</b></li>`);
    const others = R.math.dim - d.dims.length;
    return `<ul class="f-rows">${rows.join("")}<li><span>其餘格子<small>${others} 格的乘積</small></span>${mid(d.rest, max)}<b>${sgn(d.rest)}</b></li><li><span>底分<small>這張牌固定的</small></span>${mid(d.bias, max)}<b>${sgn(d.bias)}</b></li><li data-sum><span>原始分<small>全部加起來</small></span><span></span><b>${num(d.raw)}</b></li></ul>
      <div class="f-eq"><span>${num(d.raw)}<small>原始分</small></span><i>×</i><span>${num(d.cs)}<small>校準倍率</small></span><i>${d.cb < 0 ? "−" : "+"}</i><span>${num(Math.abs(d.cb))}<small>校準位移</small></span><i>=</i><span>${num(d.z)}<small>校準後的分數</small></span><i>→</i><span data-res>${pct(sig(d.z))}<small>換成 0–100%</small></span></div>
      <p class="f-note">列出影響最大的 8 格。左邊是${nm(id)}自己的數字，右邊是「${Object.values(SEC)[d.sec]}」段落讀完手牌後的輸出。同號相乘會加分，異號會扣分。單獨一格沒有「這格代表下雨」之類的固定意思。</p>`;
  }

  function drawView(d) {
    let a = 0;
    const top = d.cands[0][1];
    const exp = d.cands.map((c) => Math.exp((c[1] - top) / d.temp));
    const all = sum(exp);
    const list = d.cands.map((c, i) => {
      const s = { id: c[0], score: c[1], p: c[2], a, b: a + c[2], e: exp[i], i };
      a = s.b;
      return s;
    });
    const win = list[d.pick];
    return `<div class="f-lot">${list.map((s) => `<button type="button" data-card="${s.id}"${s === win ? " data-win" : ""} style="${suit(s.id)};flex-grow:${s.p}" aria-label="${esc(zh(s.id))}，${pct(s.p)}">${s.p > 0.085 ? esc(zh(s.id)) : ""}</button>`).join("")}<i class="needle" data-u="${d.u}"></i></div>
      <p class="f-u"><span>亂數</span><b>${d.u.toFixed(4)}</b></p>
      <table class="f-tab"><tr><th></th><th>牌</th><th>分數</th><th>抽中的機會</th><th class="opt">佔的範圍</th></tr>${list.map((s) => `<tr${s === win ? " data-win" : ""}><td>${s.i + 1}</td><td>${chip(s.id)}${s === win ? "<em>抽中</em>" : ""}</td><td>${num(s.score)}</td><td>${pct(s.p)}</td><td class="opt">${s.a.toFixed(3)}–${Math.min(1, s.b).toFixed(3)}</td></tr>`).join("")}</table>
      <div class="f-eq"><span>e<small>自然底數</small></span><i>^</i><span>( ${num(win.score)} − ${num(top)} ) ÷ ${d.temp}<small>跟第一名的差，除以溫度</small></span><i>=</i><span>${win.e.toFixed(3)}<small>${nm(win.id)}的權重</small></span><i>÷</i><span>${all.toFixed(3)}<small>全部權重</small></span><i>=</i><span data-res>${pct(win.e / all)}<small>抽中的機會</small></span></div>`;
  }

  function gridHeat(w, on) {
    const n = w.length;
    let s = "";
    w.forEach((row, y) => row.forEach((v, x) => { s += `<rect x="${x}" y="${y}" width=".94" height=".94" fill-opacity="${Math.min(1, v * 1.6).toFixed(3)}"/>`; }));
    return `<svg viewBox="0 0 ${n} ${n}" role="img" aria-label="角度 ${on + 1} 的比重表">${s}<path d="M6 0V${n}M0 6H${n}"/></svg>`;
  }

  // ---------- 一格一格 ----------
  const frames = [];
  const chapters = [];
  const chapter = (key, label, name, s) => chapters.push({ key, label, name, step: s, start: frames.length });
  const add = (key, tab, o) => frames.push({ ch: chapters.length - 1, key, tab, sec: 12, ...o });
  const ui = {};
  const pick = (k, d) => (ui[k] == null ? d : ui[k]);

  const M = R.math;
  const names = M.cards.map(c => zh(c.t));
  const inputNames = pool.map(zh);
  const modelIDs = M.cards.map(c => c.t);
  const ratingName = { general:"全年齡", sensitive:"敏感", questionable:"情色", explicit:"色情", free:"不限制" };
  const modeName = { safe:"穩健", balanced:"平衡", context:"語境" };
  const toks = [...ASK, ...names];
  while (toks.length < M.layers[0].q.length) toks.push("額外線索");
  const total = R.final.length;
  const args = R.meta.args;
  const note = R.meta.note || {}; // 從墨池帶過來的（replay.js）
  const heatName = { tease: "誘惑", flash: "走光", sex: "性愛", mixed: "混合" };
  const hasLead = R.steps.some((s) => s.kind === "key");
  /** 起手頁的捷徑：每種步驟第一次出現的那一格。 */
  const jumps = () => ["選出主軸", "加減分", "擋牌", "抽籤", "拿掉再問", "最後的牌"].map((tab) => [tab, frames.findIndex((f) => f.tab === tab)]).filter(([, i]) => i >= 0)
    .map(([tab, i]) => `<button type="button" data-go="${i}">${tab}</button>`).join("");

  // 起手
  chapter("start", "起手", "起手牌：模型怎麼讀");
  add("start", "起手牌", {
    title: `${pool.length} 張起手牌，補成 ${pool.length + total} 張`,
    sec: 11,
    take: `${leadID != null ? `起手牌是合成池裡的牌，加上先保證的「${esc(zh(leadID))}」。` : `合成池裡這 ${pool.length} 張就是起手牌。`}每補一張就多一張，下一張由整手牌一起決定。`,
    lead: `起手牌是${english ? pool.map(id => esc(en(id))).join(", ") : pool.map(nm).join("")}。墨池要再補 ${total} 張，一次只補一張，每補一張就把整手牌重讀一次。`,
    body: () => `${note.allSuits ? "<p class=\"f-take\">你在墨池選了只補一種花色。這裡只能拆「全部」花色的補法，所以這一手改用全部花色補；要照那個花色看，請看「AI 多常補」或「避開重複」。</p>" : ""}<div class="f-cards">${pool.map((id, i) => card(id, i)).join("")}</div>
      <div class="f-seg f-jumps" role="group" aria-label="想先看哪一步"><span>想先看哪一步</span>${jumps()}</div>
      ${R.start.brought.length ? blk("起手牌自動帶出的牌", "real", `<div class="fcs">${R.start.brought.map(chip).join("")}</div>`, "不佔補牌的張數，但檢查規則時會一起算。") : ""}
      ${blk("這次的設定", "real", `<p>模式「${modeName[args.mode]}」、分級「${ratingName[args.rating]}${args.picked_rating ? `（${ratingName[args.picked_rating]}）` : ""}」、尺度「${heatName[args.heat]}」、溫度倍率 ${args.temperature}、種子 ${args.seed}。${recent ? "使用一般模型、全花色連鎖補牌，會避開你在墨池最近抽過的牌。" : "使用一般模型、全花色連鎖補牌，沒有帶入最近抽過的牌。"}</p>${note.from ? "<p>張數、時代和不抽的牌，照你在墨池的設定。</p>" : ""}`)}
      ${pool.some(id => !modelIDs.includes(id)) ? blk("沒有送進矩陣的起手牌", "real", pool.filter(id => !modelIDs.includes(id)).map(chip).join(" "), "這些牌沒有對應的模型向量，或超出模型能讀的長度，仍會交給規則處理。") : ""}
      ${blk("看數字時，先看標題旁的小字", "real calc none", `<ul class="f-list"><li>真實紀錄：補牌程式執行當下留下的數字。</li><li>由紀錄推算：用留下的數字，在這一頁照同一條公式再算一次。</li><li>沒有記錄：錄製時沒留下，這裡只告訴你缺什麼。</li></ul>`, `共 ${frames.length} 格。按「播放」會自己往下走；← → 換格，Shift 加 ← → 換到前後一張牌，空白鍵播放或暫停。任何一張牌都能點開看。`)}`,
  });
  add("vector", "變成數字", {
    title: `每張牌先變成 ${M.dim} 個數字`,
    lead: "模型不認得字。它替每張牌記著一串數字，再加上兩串：這張牌屬於哪一段，以及它是使用者給的。",
    code: ["tokens"],
    take: M.cards.length ? "看最下面一列「加起來」：模型接下來讀的是這串數字，不是牌名。" : "",
    body: () => {
      const n = pick("vec", 0);
      const c = M.cards[n];
      if (!c) return blk("向量", "none", "這手牌沒有可顯示的詞表向量。");
      const max = Math.max(...c.parts.flat().map(Math.abs));
      return blk(`${nm(c.t)}的前 12 格`, "real", seg("看哪張", "vec", names, n) + `<div class="f-scroll"><table class="f-vec">${["牌本身", `段落：${SEC[sec(c.t)] || ""}`, "起手身分", "加起來"].map((label, i) => `<tr${i === 3 ? " data-sum" : ""}><th>${label}</th>${c.parts[i].map((v) => `<td style="${heat(v, max)}">${num(v)}</td>`).join("")}</tr>`).join("")}</table></div>`,
        `藍色是正數，紅色是負數，越深離 0 越遠。其餘 ${M.dim - 12} 格也參加計算，但沒有放進這一頁。`);
    },
  });
  add("ask", "提問與對照", {
    title: "六個提問者，拿自己的問題去對每張牌",
    sec: 16,
    lead: "提問者的問題是一串數字，每張牌的標籤也是一串數字。逐格相乘再加總，得到「有多相關」，最後換成加起來 100% 的比重。",
    code: ["queries", "attention"],
    take: () => {
      const l = pick("layer", 0);
      const q = pick("q", 5);
      const w = M.layers[l].w[M.layers[l].head][q];
      const t = w.indexOf(Math.max(...w));
      return `下方長條最長的是${t < 6 ? "提問者" : ""}「${esc(toks[t])}」：看第 ${l + 1} 遍時，這個角度的「${ASK[q]}」有 ${pct(w[t])} 的注意力放在它身上。`;
    },
    body: () => {
      const l = pick("layer", 0);
      const q = pick("q", 5);
      const t = pick("tok", Math.min(7, toks.length - 1));
      const L = M.layers[l];
      const Q = L.q[q];
      const K = L.k[t];
      const prod = Q.map((v, i) => v * K[i]);
      const root = Math.sqrt(M.headDim);
      const strip = (v) => { const m = Math.max(...v.map(Math.abs)); return `<span class="f-strip" aria-hidden="true">${v.map((x) => `<i style="${heat(x, m)}"></i>`).join("")}</span>`; };
      const w = L.w[L.head][q];
      const mw = Math.max(...w);
      return seg("第幾遍", "layer", M.layers.map((_, i) => String(i + 1)), l) + seg("誰在問", "q", ASK, q)
        + blk(`「${ASK[q]}」對「${esc(toks[t])}」：${M.headDim} 格相乘`, "real calc", `<div class="f-fine"><span>問題</span>${strip(Q)}<span>標籤</span>${strip(K)}<span>相乘</span>${strip(prod)}</div>
          <div class="f-eq"><span>${num(sum(prod))}<small>${M.headDim} 格乘積相加</small></span><i>÷</i><span>${num(root, 0)}<small>避免數字過大</small></span><i>=</i><span>${num(sum(prod) / root, 3)}<small>這一頁算的</small></span><i>／</i><span data-res>${num(L.score[q][t], 3)}<small>當時記下的</small></span></div>`,
          "兩邊的末位可能差一點，因為存進網頁的數字四捨五入過。")
        + blk(`${w.length} 個分數換成比重`, "real", `<ul class="f-rows">${w.map((v, i) => `<li${i === t ? " data-win" : ""}><span><button type="button" class="fc"${i < 6 ? "" : ` style="${suit(modelIDs[i - 6] || 0)}"`} data-ui="tok:${i}" aria-pressed="${i === t}">${i < 6 ? "提問者：" : ""}${esc(toks[i])}</button></span>${left(v, mw, i)}<b>${num(L.score[q][i])} → ${pct(v)}</b></li>`).join("")}</ul>`,
          `點名字換一個對照。這裡看的是第 ${l + 1} 遍的角度 ${L.head + 1}。提問者也會互相看。`)
        + (M.gate ? blk("提問者出發前先帶上條件", "real", `<div class="f-scroll"><table class="f-tab f-gate"><tr><th></th>${(M.gate[0]?.length === 5 ? ["分級", "尺度方向", "尺度上限", "時代", "熱門程度"] : ["尺度", "分級", "時代", "熱門程度"]).map((h) => `<th>${h}</th>`).join("")}</tr>${M.gate.map((g, i) => `<tr><td>${ASK[i]}</td>${g.map((v) => `<td>${num(v, 3)}</td>`).join("")}</tr>`).join("")}</table></div>`, "這是模型學到的閘門數值，決定每種條件加進各個提問者的份量。公式見下面「這一步的程式碼」。") : "");
    },
  });
  add("heads", "八個角度", {
    title: `用 ${M.heads} 個角度，看 ${M.layers.length} 遍`,
    lead: `每個角度注意不同的關係，例如有的看衣服和場景合不合。看完一遍，帶著結果再看下一遍。`,
    code: ["attention"],
    take: "比較每張表最深的格子落在哪裡：位置不同，代表那個角度在看不同的關係。",
    body: () => {
      const l = pick("layer", 0);
      return blk(`第 ${l + 1} 遍的八張比重表`, "real", seg("第幾遍", "layer", M.layers.map((_, i) => String(i + 1)), l) + `<div class="f-heads">${M.layers[l].w.map((w, i) => `<figure>${gridHeat(w, i)}<figcaption>角度 ${i + 1}</figcaption></figure>`).join("")}</div>`,
        `剛才看的是其中一個角度，這裡八個都列出來。一列是一個提問者或一張牌，一欄是它看的對象，越深看得越多。紅線左上是六個提問者，右下是起手牌。看得多只代表讀進比較多資訊，不能直接當成「因為它才選這張」。`);
    },
  });
  add("dot", "算出分數", {
    title: `讀完手牌，替${nm(M.dot.t)}算一個分數`,
    sec: 14,
    lead: `每張牌都拿自己的 ${M.dim} 個數字，去乘所屬段落的輸出。${int(R.meta.vocab)} 張牌同時這樣算，這裡放大其中一張。`,
    code: ["logits"],
    take: `看算式最後的 ${pct(sig(M.dot.z))}：這是${nm(M.dot.t)}適不適合這手牌的機率，還不是抽籤的抽中的機會。`,
    body: () => blk(`${nm(M.dot.t)}的分數怎麼加出來`, "real calc", dotView(M.dot, M.dot.t)),
  });
  add("empty", BASE.tab, {
    title: BASE.title,
    lead: BASE.lead,
    code: ["lift"],
    take: () => {
      const r = R.prep.rows.filter((x) => !pool.includes(x[0])).sort((a, b) => b[3] - a[3])[0];
      return r && r[3] > 0.5
        ? `比較粗的和細的兩條：${nm(r[0])}從 ${pct(r[2])} 升到 ${pct(r[1])}，是起手牌帶出來的，後面會加分。`
        : "粗的和細的兩條差不多長：這手牌沒有讓哪張牌明顯變多。";
    },
    body: () => {
      const rows = R.prep.rows.filter((r) => !pool.includes(r[0]));
      const up = [...rows].sort((a, b) => b[3] - a[3]).slice(0, 8);
      const usual = [...rows].sort((a, b) => b[2] - a[2]).slice(0, 6);
      const max = Math.max(...up.concat(usual).flatMap((r) => [r[1], r[2]]));
      const list = (a) => `<ul class="f-rows">${a.map((r, i) => `<li><span>${chip(r[0])}</span>${left(r[1], max, i, r[2])}<b>${pct(r[2])} → ${pct(r[1])}<small>貼題 ${sgn(r[3])}</small></b></li>`).join("")}</ul>`;
      return `<div class="f-two">${blk("放進起手牌後變多最多", "real", list(up))}${blk(BASE.usual, "real", list(usual))}</div>
        <p class="f-note">${BASE.note}</p>`;
    },
  });

  /** 抽籤的導讀：針停在誰那裡，跟機會最大的那張比。 */
  function needleTake(d) {
    const [id, , p] = d.cands[d.pick];
    return d.pick === 0
      ? `看紅針：亂數 ${d.u.toFixed(4)} 停在${nm(id)}的範圍，所以抽中它。它的抽中的機會 ${pct(p)}，本來就最高。`
      : `看紅針：亂數 ${d.u.toFixed(4)} 停在${nm(id)}的範圍，所以抽中它。第一名${nm(d.cands[0][0])}有 ${pct(d.cands[0][2])}，這次沒中。`;
  }

  // 構想
  const P = R.plan;
  const F = P.first[0];
  const winC = P.concepts.find((c) => c.win);
  chapter("plan", "構想", "構想：先決定畫面主軸");
  if (F) {
    add("plan", "找帶頭的牌", {
      title: "先不急著補，找出能撐起畫面的牌",
      lead: `程式從 ${F.dims.length} 種方向（${F.dims.map((d) => DIM[d] || d).join("、")}），各找出可以當主軸的牌。`,
      code: ["rows"],
      take: F.rows.length ? "每一欄最上面那張分數最高，但還沒定案：下一步從各欄抽籤，抽中的才成為構想。" : "",
      body: () => {
        const by = {};
        for (const r of F.rows) (by[r[1]] = by[r[1]] || []).push(r);
        const max = Math.max(...F.rows.map((r) => Math.abs(r[4])));
        const kinds = {};
        for (const d of P.deny) {
          const k = d[3].length ? "跟手上的牌衝突" : denyWhy(d.slice(1), d[0], pool).text;
          (kinds[k] = kinds[k] || []).push(d);
        }
        const cols = F.dims.map((d) => {
          const rows = (by[d] || []).sort((a, b) => b[4] - a[4]);
          return `<div><h5>${DIM[d] || d}</h5>${rows.length ? `<ul class="f-rows">${rows.slice(0, 6).map((r, i) => `<li><span>${chip(r[0])}</span>${mid(r[4], max, i)}<b>${num(r[4])}</b></li>`).join("")}</ul>${rows.length > 6 ? `<p class="f-note">另外還有 ${rows.length - 6} 張。</p>` : ""}` : `<p class="f-note">這一類沒有合格的牌。</p>`}</div>`;
        });
        return blk("各方向分數最高的牌", "real", `<div class="f-ideas">${cols.join("")}</div>`, "分數 = 機率取對數 + 冷門補償 + 0.45 × 貼題 + 類別加分，再扣掉看不清主角的鏡頭與焦點類扣分。" + (recent ? "最近出過的畫面也會扣。" : ""))
          + blk("途中排除的牌", "real", `<ul class="f-why">${Object.entries(kinds).map(([k, a]) => `<li><p>${k}，共 ${a.length} 張${a.length > 12 ? "，列出 12 張" : ""}</p><div class="fcs">${a.slice(0, 12).map((d) => chip(d[0])).join("")}</div></li>`).join("") || "<li>沒有。</li>"}</ul>`,
            `另有 ${P.skipped.filter((x) => !x[1]).length} 次因為不屬於這幾種方向而跳過，${P.skipped.filter((x) => x[1]).length} 次因為該方向已滿 10 張而跳過。`);
      },
    });
  }
  P.concepts.forEach((c, i) => {
    const d = P.draws[c.draw];
    if (!d) return;
    add(`plan-${i + 1}`, `抽第 ${i + 1} 個`, {
      title: `第 ${i + 1} 個構想從「${DIM[c.dim] || c.dim}」出發，抽到${nm(c.lead)}`,
      lead: "分數高的牌佔的範圍大，但不保證抽中。電腦產生一個 0 到 1 的亂數，落在誰的範圍就是誰。",
      code: ["draw"], sec: 11, take: needleTake(d),
      body: () => blk("這一次抽籤", "real calc", drawView(d), "分數、抽中的機會和亂數是當時的紀錄；範圍和下方算式由它們推算。"),
    });
  });
  if (winC) {
    add("plan-win", "選出主軸", {
      title: `${P.concepts.length} 個構想比一比，留下${nm(winC.lead)}`,
      lead: `總分最高的構想勝出。但切題程度如果比最高的低超過 1.0，會先被淘汰。`,
      code: ["concept"], sec: 14,
      take: () => {
        const next = P.concepts.filter((c) => !c.win && !c.out).sort((a, b) => b.score - a.score)[0];
        return next
          ? `比每一欄的大數字：${nm(winC.lead)}總分 ${num(winC.score)}，高過第二名${nm(next.lead)}的 ${num(next.score)}，所以由它當主軸。`
          : `沒有別的構想留到最後，由${nm(winC.lead)}當主軸，接著直接放進手牌。`;
      },
      body: () => {
        const best = Math.max(...P.concepts.filter((c) => c.joint >= -1.1).map((c) => c.theme));
        const max = Math.max(...P.concepts.flatMap((c) => Object.values(c.parts).map(Math.abs)));
        const same = new Set(P.concepts.map((c) => c.parts.novel)).size === 1;
        return blk("總分怎麼來", "real calc", `<div class="f-ideas">${P.concepts.map((c, i) => `<div${c.win ? " data-win" : ""}><h5>${chip(c.lead)}${c.win ? "<em>選中</em>" : ""}</h5><p class="f-huge">${num(c.score)}</p>
          <ul class="f-rows">${Object.entries(PART).filter(([k]) => k !== "past" || recent).map(([k, n], j) => `<li><span>${n}</span>${mid(c.parts[k], max, i * 2 + j)}<b>${sgn(c.parts[k])}</b></li>`).join("")}</ul>
          <p class="f-note">切題原值 ${num(c.theme)}，比最高的低 ${num(best - c.theme)}。${c.out ? `淘汰：${esc(c.out)}。` : c.win ? "留下。" : "分數較低。"}</p></div>`).join("")}</div>`,
          `${P.keys === 1 ? "這次每個構想只有一張主軸牌，沒有別張可以互相支持，所以「互相支持」都是 0。" : ""}${same && !recent ? "這次沒有上一批的歷史，新鮮度都拿到同一個預設值，沒有影響勝負。" : ""}`);
      },
    });
  } else if (P.compose && P.compose.draws.length) {
    const C = P.compose;
    add("plan-scene", "要不要場景", {
      title: C.scene ? "這一張要有地方，或有事做" : "這一張不放場景，只換姿勢或鏡頭",
      code: ["compose"],
      lead: "你只給了人物、長相或衣服，又連抽過，所以程式換一種做法：先決定要不要場景，免得每張都是人站在空白背景前面。",
      take: `最近幾手裡有 ${pct(C.shown)} 有場景，平常的目標是 ${pct(C.share)}。最近太少就多給，太多就少給。`,
      body: () => blk("這次的主軸", "real", `<div class="fcs">${C.draws.map((d) => chip(d.cands[d.pick][0])).join("")}</div>`, "接下來各抽一次，最近出過的畫面會先扣分。"),
    });
    C.draws.forEach((d, i) => add(`plan-c${i + 1}`, `抽主軸 ${i + 1}`, {
      title: `第 ${i + 1} 張主軸抽到${nm(d.cands[d.pick][0])}`,
      lead: "分數高的牌佔的範圍大，但不保證抽中。最近出過的畫面已經先扣分，越近扣越多。",
      code: ["compose"], sec: 11, take: needleTake(d),
      body: () => blk("這一次抽籤", "real calc", drawView(d), "分數、抽中的機會和亂數是當時的紀錄；範圍和下方算式由它們推算。"),
    }));
  } else {
    add("plan-none", "沒有主軸", {
      title: "這次沒有選出主軸牌", code: ["concept"],
      lead: "沒有主軸也能補牌：程式直接依起手牌，從第 1 張開始逐張選。",
      take: P.concepts.length ? "每個構想都在比較時被淘汰，原因列在下面。" : "",
      body: () => P.concepts.length
        ? blk("構想為什麼淘汰", "real", `<ul class="f-why">${P.concepts.map((c) => `<li><p>${esc(c.out)}</p><div class="fcs">${chip(c.lead)}</div></li>`).join("")}</ul>`)
        : blk("構想", "none", "<p>這手牌沒有留下可以比較的構想。</p>"),
    });
  }

  // 每張牌
  const byStep = new Map();
  R.steps.forEach((s) => {
    const no = s.n + 1;
    chapter(`c${no}`, zh(s.win), `第 ${no} 張　${zh(s.win)}`, s.n);
    byStep.set(s.n, frames.length);
    const before = [...pool, ...placedBefore(s.n)];
    const land = { fresh: s.win, step: s.n, hand: [...before, s.win] };
    if (s.kind === "key") {
      add(`c${no}`, "放進手牌", {
        ...land, title: `第 ${no} 張：主軸牌${nm(s.win)}直接放進手牌`, code: ["forced", "place"], sec: 10,
        lead: (winC ? "它已經在構想比較中勝出，這裡不再抽一次。" : "它剛才已經抽中，這裡不再抽一次。") + "之後每一張都會把它一起讀進去。",
        take: placeTake(s), body: () => placeView(s),
      });
      return;
    }
    const W = s.w;
    const rows = s.rows;
    const follow = `這一輪跟拍${nm(s.win)}，它就是最後抽中的那張。`;
    const base = { step: s.n, hand: before };
    add(`c${no}-read`, "讀手牌", {
      ...base, title: `第 ${no} 張：把手上 ${s.hand.length} 張重讀一次`, code: ["attention"], sec: 10,
      lead: `手牌變了，比重就會變。水越高，代表這位提問者從那張牌讀進越多資訊。`,
      take: () => {
        const q = pick("aq", Math.min(5, s.dot.sec + 1));
        const a = s.attn[q].slice(6);
        const i = a.indexOf(Math.max(...a));
        return `水最高的是${nm(s.hand[i])}：「${ASK[q]}」提問者放了 ${pct(a[i])} 的注意力。換一位提問者，看的重點可能不同。`;
      },
      body: () => {
        const q = pick("aq", Math.min(5, s.dot.sec + 1));
        const a = s.attn[q];
        const max = Math.max(...a);
        const tank = (id, v) => `<button type="button"${shown[id] ? ` data-card="${id}"` : " disabled"} style="--v:${v / max};${suit(id)}"><i></i><span>${esc(zh(id))}</span><b>${pct(v)}</b></button>`;
        return blk(`「${ASK[q]}」提問者正在看哪些牌`, "real", seg("誰在問", "aq", ASK, q) + `<div class="f-tanks">${s.hand.map((id, i) => tank(id, a[i + 6])).join("")}</div>`,
          `最後一遍八個角度的平均，六個提問者和 ${s.hand.length} 張牌合計 100%；水的高度以本格最大值為滿。比重不等於決定原因。`)
          + blk("它也會參考其他提問者", "real", `<ul class="f-rows">${ASK.map((n, i) => `<li><span>${n}</span>${left(a[i], max)}<b>${pct(a[i])}</b></li>`).join("")}</ul>`, "前三遍和各個角度的細節，後續步驟沒有記錄；起手牌那一次四遍都有。");
      },
    });
    add(`c${no}-prob`, "算機率", {
      ...base, title: `現在放${nm(s.win)}，合適嗎？模型說 ${pct(s.p)}`, code: ["logits", "blend"], sec: 15,
      lead: s.blend.w >= 1
        ? `${follow}這是第一次補牌，還沒有基準分，直接用整手牌算出來的分數。`
        : `${follow}先照整手牌算分，再拉回一部分到主題的基準分，免得牌越補越多、越走越偏。`,
      take: () => {
        const was = W[5];
        const head = `只有起手牌時，${nm(s.win)}是 ${pct(was)}，這一輪是 ${pct(s.p)}：`;
        return head + (s.p > was * 1.1 ? "已補的牌把它推高了。接著看加減分。" : s.p < was * 0.9 ? "已補的牌把它壓低了，接著看加減分能不能補回來。" : "幾乎沒變。接著看加減分。");
      },
      body: () => {
        const w = s.blend.w;
        const list = [...rows].sort((a, b) => b[4] - a[4]).slice(0, 10);
        const max = list[0][4];
        return blk("照目前手牌算分", "real calc", dotView(s.dot, s.win))
          + blk("跟主題基準混合", "real calc", `<div class="f-eq"><span>${num(s.anchor)}<small>${s.blend.first ? "只看起手牌的分數" : "主題基準分"}</small></span><i>×</i><span>${Math.round((1 - w) * 100)}%</span><i>+</i><span>${num(s.zc)}<small>照目前手牌的分數</small></span><i>×</i><span>${Math.round(w * 100)}%</span><i>=</i><span>${num(s.z)}<small>混合後</small></span><i>→</i><span data-res>${pct(s.p)}<small>機率</small></span></div>`,
            s.blend.first ? "這次混合的結果會留下來，當成後面每一張的主題基準。" : w >= 1 ? "第一張沒有舊的基準可混，全用目前手牌的分數；它會留下來，當成後面每一張的主題基準。" : `主題基準是補第 ${draws[0].n + 1} 張時定下的，之後不再變。`)
          + blk("檢查過的牌裡，機率最高的 10 張", "real", `<ul class="f-rows">${list.map((r, i) => `<li${r[0] === s.win ? " data-win" : ""}><span>${chip(r[0])}</span>${left(r[4], max, i)}<b>${pct(r[4])}</b></li>`).join("")}</ul>`,
            "每張牌各自回答「適不適合」，所以全部加起來會超過 100%。手上已有的牌也會有機率，後面才擋掉。");
      },
    });
    add(`c${no}-score`, "加減分", {
      ...base, title: `機率只是起點，${nm(s.win)}加減後是 ${num(W[7])} 分`, code: ["score0", "score"], sec: 14,
      lead: "只看機率，會一直選到到處都有的牌。程式再補貼題、冷門、搭配得上的牌，扣掉離題和搶焦點的牌。",
      take: () => {
        const parts = R.cols.terms.map((k, i) => [k, W[8][i]]).filter(([k]) => k !== "prob").sort((a, b) => b[1] - a[1]);
        const [up, down] = [parts[0], parts[parts.length - 1]];
        const rank = s.at.get(s.win) + 1;
        if (up[1] < 0.005) return `看最後一列的總分：加減後排第 ${rank} 名。接著檢查能不能放。`;
        return down[1] > -0.005
          ? `加最多的是「${TERM[up[0]][0]}」${sgn(up[1])}，沒有被這些項目扣分。加減後排第 ${rank} 名，接著檢查能不能放。`
          : `加最多的是「${TERM[up[0]][0]}」${sgn(up[1])}，扣最多的是「${TERM[down[0]][0]}」${sgn(down[1])}。加減後排第 ${rank} 名，接著檢查能不能放。`;
      },
      body: () => {
        const list = rows.slice(0, 12);
        const has = list.some((r) => r[0] === s.win);
        const max = Math.max(...list.map((r) => Math.abs(r[7])), Math.abs(W[7]));
        const li = (r, i) => `<li${r[0] === s.win ? " data-win" : ""}><span>${chip(r[0])}</span>${mid(r[7], max, i)}<b>${num(r[7])}<small>第 ${s.at.get(r[0]) + 1} 名</small></b></li>`;
        return blk(`${nm(s.win)}一項一項加減`, "real", termFall(W), `各項用正式公式拆開，錄製時已和程式的總分核對，最大誤差 ${tiny(R.meta.check.terms)}。`)
          + blk("這時候的排名", "real", `<ul class="f-rows">${list.map(li).join("")}${has ? "" : li(W, 12)}</ul>`, "還沒檢查能不能放，所以前幾名可能是手上已有的牌。點任何一張，看它自己的加減分。");
      },
    });
    add(`c${no}-block`, "擋牌", {
      ...base, title: `從第一名往下查，擋掉 ${s.deny.length} 張`, code: ["scan"], deny: [...new Set(s.deny.map((d) => d[1]))], sec: 16,
      lead: `分數再高，也要通過規則。每張都模擬放進手牌，會重複、會擠掉別張、不該出現的就跳過。${s.unchecked ? `留滿 ${s.kept.length} 張就停。` : "這一輪整份名單都查完了。"}`,
      take: () => {
        // 「已經在手上」不用解釋，優先舉一張真的被規則擋下的。
        const shown = s.deny.filter((d) => rows[d[0]][0]);
        const d = shown.find((x) => !["held", "implied", "rating"].includes(x[2])) || shown[0];
        return d
          ? `例如第 ${d[0] + 1} 名${nm(rows[d[0]][0])}被擋：${denyWhy(d.slice(1), rows[d[0]][0], s.hand).text}。分數高也不能例外，剩下 ${s.kept.length} 張繼續比。`
          : `這一輪有 ${s.kept.length} 張可以放，接著比誰跟已補的牌重複最少。`;
      },
      body: () => {
        const only = pick("scan", 0);
        const groups = new Map();
        for (const d of s.deny) {
          const id = rows[d[0]][0];
          const w = denyWhy(d.slice(1), id, s.hand);
          const k = `${w.line}|${w.text}`;
          if (!groups.has(k)) groups.set(k, { ...w, ids: [] });
          groups.get(k).ids.push(id);
        }
        const at = (line) => (R.denyAt[line] ? R.denyAt[line].text[0].trim() : "");
        return blk("一路剩下幾張", "real", `<ul class="f-funnel"><li><b>${int(s.vocab)}</b><span>張牌都算了機率</span></li><li><b>${int(s.pass)}</b><span>張機率達到 ${pct(s.floor)} 的門檻</span></li><li><b>${rows.length + s.unchecked}</b><span>張排進檢查名單（最多取前 240 名）</span></li><li><b>${rows.length}</b><span>張真的檢查過</span></li><li><b>${s.kept.length}</b><span>張可以放</span></li></ul>`)
          + blk("檢查順序", "real", seg("只看", "scan", ["全部", "被擋下的", "可以放的"], only)
            + (only === 1 && !s.deny.length ? "<p>這一輪沒有牌被擋。</p>" : `<ol class="f-scan">${rows.map((r, i) => (only === 1 && r[1]) || (only === 2 && !r[1]) ? "" : `<li${r[1] ? "" : " data-no"}${r[0] === s.win ? " data-win" : ""}>${chip(r[0])}</li>`).join("")}</ol>`), "劃掉的是被擋下的，紅框是這一輪最後抽中的牌。")
          + blk("為什麼擋", "real", `<ul class="f-why">${[...groups.values()].sort((a, b) => b.ids.length - a.ids.length).map((g) => `<li><p>${g.text}，共 ${g.ids.length} 張</p><div class="fcs">${g.ids.map(chip).join("")}</div><code>tag_completer.py:${g.line}　${esc(at(g.line))}</code></li>`).join("") || "<li>這一輪沒有牌被擋。</li>"}</ul>`)
          + (s.unchecked ? blk(`後面 ${s.unchecked} 張`, "none", "<p>可用的牌已經收滿，程式停在這裡，沒有檢查後面的牌，所以不知道它們會不會被擋。</p>") : "");
      },
    });
    add(`c${no}-tidy`, "去重複", {
      ...base, title: `避免一直補同一種牌，重新排名`, code: ["adjust"], sec: 14,
      lead: "跟已補的牌太像會扣分；還沒有牌的段落會加分。調整後排在前面的，下一步才比較有機會。",
      take: () => {
        const [a, b] = [s.rawRank.get(s.win), s.newRank.get(s.win)];
        const top = R.cols.adj.map((k, i) => [k, W[9][i]]).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))[0];
        const rank = a === b ? `名次仍是第 ${b} 名。` : `從第 ${a} 名變成第 ${b} 名。`;
        return Math.abs(top[1]) < 0.005
          ? `${nm(s.win)}沒有被加減分，${rank}`
          : `${nm(s.win)}調最多的是「${ADJ[top[0]]}」${sgn(top[1])}，${rank}`;
      },
      body: () => {
        const set = new Set([...s.kept.slice(0, 9), ...s.sorted.slice(0, 9), W].map((r) => r[0]));
        const now = s.sorted.filter((r) => set.has(r[0]));
        const marks = (r) => R.cols.adj.map((k, i) => [k, r[9][i]]).filter(([, v]) => Math.abs(v) >= 0.0005).map(([k, v]) => `<span${v < 0 ? " data-neg" : ""}>${adjText(k, r)} ${sgn(v)}</span>`).join("");
        return blk("調整後的順序", "real", `<ol class="f-settle">${now.map((r) => {
          const a = s.rawRank.get(r[0]);
          const b = s.newRank.get(r[0]);
          return `<li${r[0] === s.win ? " data-win" : ""}><b>${b}</b>${chip(r[0])}<span class="f-marks">${marks(r) || "<span>不變</span>"}</span><span>${num(r[7])} → ${num(r[10])}<small>${a === b ? "名次不變" : `原本第 ${a} 名`}</small></span></li>`;
        }).join("")}</ol>`, `只排可以放的 ${s.kept.length} 張，這裡列出調整前後的前幾名。「這段已補的張數」照同分級作品的真實比例換算，補得越多扣得越多。`);
      },
    });
    const d = s.sample;
    if (d) {
      add(`c${no}-draw`, "抽籤", {
        ...base, title: `${d.cands.length} 張進抽籤，抽中第 ${d.pick + 1} 名${nm(s.win)}`, code: d.opening ? ["opening", "theme", "sample"] : ["sample"], sec: 14,
        take: needleTake(d),
        lead: d.opening
          ? s.rule === 1
            ? "前一張定了主題，這一張盡量換個方向，例如地點、動作或鏡頭，讓畫面多一個重點。"
            : hasLead
              ? "第一張跟著主軸走的牌會決定整體氣氛，所以多一道篩選：要貼題、要具體，不能只是重講起手牌。"
              : "這次沒有主軸牌，第一張會決定整體氣氛，所以多一道篩選：要貼題、要具體，不能只是重講起手牌。"
          : `排名高的機會大，但不是每次都選第一名。這一輪溫度 ${d.temp}；溫度越低，越集中在第一名。`,
        body: () => {
          let extra = "";
          if (d.opening) {
            const g = {};
            for (const [id, k] of Object.entries(d.out)) { const why = outWhy(s, k); (g[why] = g[why] || []).push(Number(id)); }
            extra = blk("進抽籤前又加了貼題分", "real", `<ul class="f-rows">${d.cands.map((c, i) => { const b = s.rows[s.at.get(c[0])]; return `<li><span>${chip(c[0])}</span>${left(c[3] + c[4], Math.max(...d.cands.map((x) => x[3] + x[4])), i)}<b>${num(b[10])} → ${num(c[1])}<small>${c[5] ? "低 2 分，列進來備選" : `貼題 ${sgn(c[3])}　有關 ${sgn(c[4])}`}</small></b></li>`; }).join("")}</ul>`)
              + blk("可以放，但沒進抽籤", "calc", `<ul class="f-why">${Object.entries(g).sort((a, b) => b[1].length - a[1].length).map(([why, ids]) => `<li><p>${why}，共 ${ids.length} 張</p><div class="fcs">${ids.map(chip).join("")}</div></li>`).join("") || "<li>沒有。</li>"}</ul>`, "淘汰原因用同一組條件重算，並和實際進抽籤的名單核對過。");
          }
          return blk("亂數落在哪裡", "real calc", drawView(d), "分數、抽中的機會和亂數是當時的紀錄；範圍和下方算式由它們推算。抽中的機會跟前面的模型機率是兩回事。") + extra;
        },
      });
    }
    add(`c${no}-place`, "放進手牌", {
      ...land, title: `${nm(s.win)}進入手牌，成為第 ${no} 張`, code: ["place"], sec: 10,
      lead: no < total ? "整手牌更新。下一張會連它一起讀，從頭再算一次。" : "張數到了，補牌停在這裡。接下來回頭檢查。",
      take: placeTake(s), body: () => placeView(s),
    });
  });

  /** 照同分級比例，現在最缺哪一段。 */
  function placeTake(s) {
    if (s.n + 1 >= total) return "往下看它一路是怎麼被選中的。接著回頭檢查有沒有可疑的牌。";
    const mine = [...placedBefore(s.n), s.win];
    const [k] = Object.entries(R.mix).sort((a, b) => mine.filter((id) => sec(id) === a[0]).length / a[1] - mine.filter((id) => sec(id) === b[0]).length / b[1] || b[1] - a[1])[0];
    return `看「目前補了哪些段落」：照比例最缺「${SEC[k]}」。下一輪，補得少的段落扣分也少。`;
  }

  function placeView(s) {
    const mine = [...placedBefore(s.n), s.win];
    const facts = [];
    if (s.kind === "key") facts.push(...(winC ? [`在 ${P.concepts.length} 個構想裡總分最高（${num(winC.score)}）。`] : []), `只看起手牌時，模型給它的機率是 ${pct(s.p)}。`);
    else {
      const d = s.sample;
      const good = R.cols.terms.map((k, i) => [k, s.w[8][i]]).filter(([k, v]) => v > 0.05 && k !== "rest").sort((a, b) => b[1] - a[1]).slice(0, 2);
      facts.push(`模型機率 ${pct(s.p)}，加減分後在可放的牌中排第 ${s.rawRank.get(s.win)}。`);
      if (good.length) facts.push(`加最多分的是${good.map(([k, v]) => `「${TERM[k][0]}」${sgn(v)}`).join("、")}。`);
      facts.push(`避免重複後排第 ${s.newRank.get(s.win)}。`);
      if (d) {
        const a = sum(d.cands.slice(0, d.pick).map((c) => c[2]));
        facts.push(`抽籤亂數 ${d.u.toFixed(4)} 落在它的範圍 ${a.toFixed(3)}–${Math.min(1, a + d.cands[d.pick][2]).toFixed(3)}，抽中的機會 ${pct(d.cands[d.pick][2])}。`);
      } else facts.push("可以放的只剩這一張，不用抽籤。");
    }
    facts.push(s.added.length ? `它會自動帶出${s.added.map(nm).join("、")}。之後的規則檢查會算進去，但不佔這 ${total} 張。` : "它沒有自動帶出別的牌。");
    const max = Math.max(...Object.values(R.mix).map((v) => v * mine.length), ...Object.keys(R.mix).map((k) => mine.filter((id) => sec(id) === k).length));
    return `<div class="f-land">${card(s.win)}<div>${blk("它怎麼被選中的", "real", `<ul class="f-list">${facts.map((f) => `<li>${f}</li>`).join("")}</ul>`)}${blk("目前補了哪些段落", "calc", `<ul class="f-rows">${Object.entries(R.mix).map(([k, v], i) => { const n = mine.filter((id) => sec(id) === k).length; return `<li><span>${SEC[k]}</span>${left(n, max, i, v * mine.length)}<b>${n} 張<small>照比例約 ${num(v * mine.length, 1)}</small></b></li>`; }).join("")}</ul>`, "粗的是已補的張數；細的是照同分級作品的真實比例換算的張數。只是拿來調分，不會硬湊。")}</div></div>`;
  }

  // 自檢與結果
  const all = [...pool, ...R.steps.map((s) => s.win)];
  const checks = (R.refine && R.refine.order.filter((x) => x.loo != null)) || [];
  const sw = R.refine && R.refine.swap;
  chapter("check", "檢查", "自檢：拿掉一張再問");
  add("check", "拿掉再問", {
    title: "補完後，把可疑的牌拿掉再問一次", hand: all, code: ["refine"], sec: 14,
    lead: checks.length
      ? `程式挑了 ${checks.length} 張：有重複字詞的優先，再來是放進去時機率最低的。假裝它不在，看其他牌還支不支持它。`
      : "這次沒有挑出需要檢查的牌，直接看最後的順序。",
    take: () => {
      const low = checks.filter((c) => !c.keep);
      if (!checks.length) return "";
      if (!low.length) return "看長條有沒有碰到紅線：每一張都過了門檻，所以全部留下。";
      if (!sw) return `有 ${low.length} 張沒碰到紅線，但找不到夠好的替代牌，所以照樣留下。`;
      const old = checks.find((c) => c.n === sw.n);
      return `${nm(old.t)}只有 ${pct(old.loo)}，沒到門檻 ${pct(old.limit)}，所以換成${nm(sw.t)}。`;
    },
    body: () => {
      const max = Math.max(...checks.map((c) => c.loo), 0.15);
      const low = checks.filter((c) => !c.keep);
      const fate = (c) => {
        if (sw && sw.n === c.n) return `${nm(c.t)}：替代牌至少要有 ${pct(c.need)}。${nm(sw.t)}有 ${pct(sw.p)}，改善最多，所以換上。`;
        if (c.best != null) return `${nm(c.t)}：${nm(c.best)}可以替代它，但一次最多換一張，這次先換改善更多的。`;
        if (c.near != null) return `${nm(c.t)}：${nm(c.near)}可以替代它，但最近出過，換了不划算，所以留下。`;
        return `${nm(c.t)}：替代牌至少要有 ${pct(c.need)}，可以放的牌都沒達到，所以留下。`;
      };
      return blk(sw ? "結果換了一張" : "這次全部留下", "real", `<ul class="f-rows">${checks.map((c, i) => `<li><span>${chip(c.t)}<small>第 ${c.n + 1} 張${c.dup ? "，跟別張有重複字詞" : ""}</small></span><span class="f-bar" style="--cut:${(c.limit / max) * 100}%" data-cut><i style="left:0;width:${(c.loo / max) * 100}%"></i></span><b>${pct(c.loo)}<small>門檻 ${pct(c.limit)}，${c.keep ? "留下" : sw && sw.n === c.n ? "換掉" : "沒過，但留下"}</small></b></li>`).join("") || "<li>沒有需要檢查的牌。</li>"}</ul>`,
        "紅線是門檻。字詞重複的牌要證明自己還有用，所以門檻比較高。")
        + (sw ? `<p class="f-take">第 ${sw.n + 1} 張換成${nm(sw.t)}。</p>` : "")
        + (low.length ? blk("沒過門檻的牌怎麼處理", "real", `<ul class="f-list">${low.map((c) => `<li>${fate(c)}</li>`).join("")}</ul>`, "替代牌至少要 10%，還要達到原牌的 3 倍（字詞重複）或 6 倍（其他），免得為了小差距換牌。") : "")
        + blk(`另外 ${total - checks.length} 張`, "none", "<p>沒有被挑出來檢查，所以沒有「拿掉它」之後的機率。</p>");
    },
  });
  chapter("end", "結果", "結果與紀錄範圍");
  const fin = R.final.map((x) => x[0]);
  add("end", "最後的牌", {
    title: `${total} 張補完，看看最後的順序`, hand: [...pool, ...fin], code: ["reorder"], sec: 14,
    lead: `${nm(fin[0])}是第 ${R.final[0][3]} 個放進去的。${R.final[0][3] === 1 ? "最後它仍然排第一。" : "它是跟著主軸抽的第一張，也就是主題牌，所以交出結果時排第一。"}`,
    take: R.final[0][3] === 1 ? "看每張牌的「第幾個放」：順序跟放進去時一樣，沒有重排。" : "看每張牌的「第幾個放」：只有主題牌移到最前面，其他照放進去的先後。",
    body: () => blk("交出來的順序", "real", `<div class="f-cards f-end">${R.final.map((x, i) => card(x[0], i * 0.5, `第 ${x[3]} 個放　${pct(x[1])}${x[2] ? "　自檢換過" : ""}`)).join("")}</div>`, "百分比是放進去當下的模型機率。點一張牌，看它在每一輪的遭遇。")
      + (R.meta.count < total ? `<p class="f-note">你在墨池設的是補 ${R.meta.count} 張，所以放進圖的是前 ${R.meta.count} 張；後面 ${total - R.meta.count} 張是備用的，前面有牌放不進去才會用到。</p>` : ""),
  });
  add("source", "紀錄範圍", {
    title: "哪些是真的，哪些沒有留下", hand: [...pool, ...fin], sec: 14,
    lead: `同一組設定跑了 ${R.meta.check.runs} 次：原版、加上記錄的版本、再跑一次原版。三次結果完全相同，才寫出這份資料。`,
    take: "標「真實紀錄」的可以對照數字，「沒有記錄」的區塊只說缺了什麼，不替它猜。",
    body: () => {
      const c = {};
      for (const [k, n] of R.passes) { c[k] = c[k] || [0, 0]; c[k][0] += 1; c[k][1] += n; }
      const k = R.meta.check;
      return blk("核對過的事", "real", `<ul class="f-list"><li>每張牌的加減分，加回去等於程式的總分（最大誤差 ${tiny(k.terms)}）。</li><li>逐格相乘的分數等於模型輸出（最大誤差 ${tiny(k.dot)}）。</li><li>${k.draws} 次抽籤，亂數的落點都等於實際抽到的牌。</li></ul>`)
        + blk("模型跑了幾次", "real", `<ul class="f-rows">${Object.entries(c).map(([key, [n, seqs]]) => `<li><span>${PASS[key] || key}</span>${left(seqs, Math.max(...Object.values(c).map((x) => x[1])))}<b>${n} 次${seqs === n ? "" : `，共 ${seqs} 組`}</b></li>`).join("")}</ul>`)
        + blk("沒有放進來的東西", "none", `<ul class="f-list"><li>完整的 ${M.dim} 維向量，只留局部。</li><li>補牌途中前三遍的比重，只留最後一遍的平均。</li><li>機率沒過門檻，以及排在停止位置之後的牌，只知道張數。</li><li>模型訓練時看過哪些圖，這份紀錄無法回答。</li></ul>`)
        + blk("錄製環境", "real", `<p class="f-note">${esc(R.meta.when)}，Python ${esc(R.meta.python)}，NumPy ${esc(R.meta.numpy)}。當時的檔案：</p><ul class="f-list">${R.meta.files.map((f) => `<li>${esc(f.name)}　${int(f.bytes)} bytes<br><code>${esc(f.sha256)}</code></li>`).join("")}</ul>`, "檔案之後若有改動，按「再補一次」就會重新錄製。");
    },
  });

  // ---------- 點牌：它在這次補牌裡的遭遇 ----------
  function fate(id, f) {
    const s = f.step == null ? null : stepOf.get(f.step);
    const mem = s && s.kind === "draw" ? s : null;
    const row = mem && mem.rows[mem.at.get(id)];
    const no = mem && row ? mem.no.get(mem.at.get(id)) : null;
    const prep = R.prep.rows.find((r) => r[0] === id);
    const idea = F && F.rows.find((r) => r[0] === id);
    const wonAt = R.steps.find((x) => x.win === id);
    const broughtBy = R.steps.find((x) => x.added.includes(id));
    const out = [];
    let verdict;

    if (id === leadID) verdict = "你在墨池只選了一種尺度，它是先保證補進來的那一張。";
    else if (pool.includes(id)) verdict = "這是你給的起手牌。";
    else if (wonAt && sw && sw.n === wonAt.n) verdict = `它在補第 ${wonAt.n + 1} 張時被選中，後來自檢換成${nm(sw.t)}。`;
    else if (wonAt) verdict = `它在補第 ${wonAt.n + 1} 張時被選中。`;
    else if (sw && sw.t === id) verdict = `它是自檢時換進來的，取代第 ${sw.n + 1} 張。`;
    else if (R.start.brought.includes(id)) verdict = "它是起手牌自動帶出的，不佔補牌張數。";
    else if (broughtBy) verdict = `它是${nm(broughtBy.win)}自動帶出的，不佔補牌張數。`;
    else verdict = "它最後沒有被選中。";
    if (row) {
      const c = mem.sample && mem.sample.cands.findIndex((x) => x[0] === id);
      if (no) verdict += `在第 ${mem.n + 1} 輪排第 ${mem.at.get(id) + 1} 名，但被擋下：${denyWhy(no, id, mem.hand).text}。`;
      else if (id === mem.win) verdict += `第 ${mem.n + 1} 輪抽籤抽中了它。`;
      else if (c >= 0 && mem.sample) verdict += `在第 ${mem.n + 1} 輪進了抽籤，抽中的機會 ${pct(mem.sample.cands[c][2])}，亂數沒有落在它的範圍。`;
      else if (mem.sample && mem.sample.out && mem.sample.out[id]) verdict += `在第 ${mem.n + 1} 輪可以放，但沒進抽籤：${outWhy(mem, mem.sample.out[id])}。`;
      else verdict += `在第 ${mem.n + 1} 輪可以放，調整後排第 ${mem.newRank.get(id)}，沒排進抽籤的前 ${mem.sample ? mem.sample.cands.length : 1} 名。`;

      out.push(blk(`第 ${mem.n + 1} 輪的機率`, "real", `<div class="f-eq"><span>${pct(row[6])}<small>${BASE.small}</small></span><i>→</i><span>${pct(row[5])}<small>只有起手牌</small></span><i>→</i><span data-res>${pct(row[4])}<small>這一輪</small></span></div>`, `照目前手牌的分數 ${num(row[2])}，跟主題基準混合後 ${num(row[3])}。`));
      out.push(blk("加減分", "real", termFall(row)));
      if (no) {
        const at = R.denyAt[no[0]];
        out.push(blk("擋下它的程式", "real", `<p class="mono">tag_completer.py:${no[0]}</p>${at ? codeBox(at) : ""}`));
      } else {
        const items = R.cols.adj.map((k, i) => [adjText(k, row), "", row[9][i]]).filter((x) => Math.abs(x[2]) >= 0.0005);
        out.push(blk("避免重複後", "real", items.length ? fall([["加減後的分數", "", row[7]], ...items], row[10], "調整後的分數") : `<p>沒有調整，維持 ${num(row[10])}。</p>`));
      }
    } else if (mem) {
      out.push(blk(`第 ${mem.n + 1} 輪`, "none", "<p>這一輪沒有它的逐項數字。可能是機率沒過門檻，也可能排在檢查停止的位置之後；紀錄沒有分辨是哪一種。</p>"));
    } else {
      if (prep) out.push(blk("起手時的機率", "real", `<div class="f-eq"><span>${pct(prep[2])}<small>${BASE.small}</small></span><i>→</i><span data-res>${pct(prep[1])}<small>有起手牌</small></span></div>${prep[5].length ? `<ul class="f-rows">${prep[5].map((p, i) => `<li><span>只有${nm(R.prep.probes[i])}</span>${left(p, Math.max(...prep[5]))}<b>${pct(p)}</b></li>`).join("")}</ul>` : ""}`, `貼題 ${sgn(prep[3])}。`));
      if (idea) out.push(blk("當作主軸的分數", "real", fall([["機率取對數", "", idea[5]], ["冷門補償", "", idea[6]], ["焦點與反證", "", idea[7]], ["貼題", "", idea[8]], ["鏡頭扣分", "", idea[9]], ["類別加分", DIM[idea[1]] || "", idea[10]], ["最近出過", "", idea[11]]].filter((x) => Math.abs(x[2]) >= 0.0005), idea[4], "總分")));
      if (!prep && !idea) out.push(blk("這一格", "none", "<p>這一格沒有它的逐項數字。下面可以跳到有紀錄的那一輪。</p>"));
    }

    const seen = draws.map((x) => { const r = x.rows[x.at.get(id)]; return { x, r, won: x.win === id }; });
    const max = Math.max(...seen.map((k) => (k.r ? k.r[4] : 0)), 0.02);
    const key = R.steps.filter((x) => x.kind === "key");
    out.push(blk("它在每一輪的遭遇", "real", `<div class="f-path">${key.map((x) => `<button type="button" data-s="${x.win === id ? "won" : "gap"}" data-go="${byStep.get(x.n)}"><i></i><span>${x.n + 1}</span><small>${x.win === id ? "主軸" : "—"}</small></button>`).join("")}${seen.map(({ x, r, won }) => {
      const st = won ? ["won", "抽中"] : !r ? ["gap", "—"] : r[1] ? ["", "可放"] : x.hand.includes(id) ? ["no", "手上"] : ["no", "擋下"];
      return `<button type="button" data-s="${st[0]}" data-go="${byStep.get(x.n) + (won ? 5 : 3)}"${mem === x ? ` aria-current="true"` : ""} aria-label="第 ${x.n + 1} 輪，${st[1] === "—" ? "沒有紀錄" : st[1]}${r ? `，機率 ${pct(r[4])}` : ""}"><i style="--v:${r ? r[4] / max : 0}"></i><span>${x.n + 1}</span><small>${st[1]}</small></button>`;
    }).join("")}</div>`, `直條是那一輪的機率，滿格為 ${pct(max)}。橫線代表沒有逐項紀錄。點一格跳到那一輪。`));
    return { tag: en(id), zh: zh(id), verdict, body: out.join("") };
  }

  const codeBox = (c) => `<pre data-no-i18n>${esc(c.text.join("\n"))}</pre>`;
  const last = (c) => (chapters[c + 1] ? chapters[c + 1].start : frames.length) - 1;
  return { frames, chapters, last, fate, ui, shown, zh, tags: R.tags, code: R.code, hasLead };
}
