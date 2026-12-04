/**
 * 偏好卡牌的群組（托盤上方那排膠囊，2026-12-04 專案主）：偏好卡牌自己的分類。
 *   - 跟卡冊群組（抽牌池，card-groups.js）無關，不影響抽牌。
 *   - 一組可以放不同花色的牌；一張牌可以在好幾組（像標籤）。
 *   - 存在伺服器（data/fav_groups.json，/api/fav-groups，card_decks.py），所有裝置、墨池／疊印台／卡冊共用一份。
 *
 * 寫入一律是「改動」（op），跟伺服器同一套規則（applyOp ↔ card_decks._apply_fav_group_op）：
 *   這台先照改動改好畫面（不等網路），改動排隊送出去；伺服器照順序套在它那份上、回完整的一份，
 *   這台拿回來再把還沒送到的改動重套一次。手機、電腦同時改，兩邊的都留著；同一個改動送兩次結果一樣。
 * localStorage：GROUPS_KEY 是這台的快取（開頁先用它畫）、OPS_KEY 是還沒送到的改動（斷網也留著，下次送）、
 *   SEL_KEY 是膠囊選了哪幾顆（每台各記各的，墨池、疊印台、卡冊共用）。
 */
export const COLORS = ["ink", "vermilion", "indigo", "jade", "ochre", "plum", "teal", "rose"];
export const COLOR_ZH = { ink: "墨色", vermilion: "朱紅", indigo: "靛藍", jade: "翠綠", ochre: "赭黃", plum: "梅紫", teal: "青碧", rose: "粉紅" };
export const UNGROUPED = "__none__";
const MAX_GROUPS = 60;
const MAX_NAME = 24;
const MAX_TAGS = 3000;
const BATCH = 200;
const URL_ = "/api/fav-groups";
const GROUPS_KEY = "mochi.favgroups.v1";
const OPS_KEY = "mochi.favgroups.ops";
const SEL_KEY = "mochi.favgroups.sel";
const ID_RE = /^[a-z0-9-]{4,40}$/;

const cleanName = (raw) => String(raw ?? "").split(/\s+/).filter(Boolean).join(" ").slice(0, MAX_NAME);
const cleanTags = (raw) => (Array.isArray(raw) ? [...new Set(raw.filter((t) => typeof t === "string" && t.trim()).map((t) => t.trim()))] : []);
const cleanColor = (c) => (COLORS.includes(c) ? c : COLORS[0]);

function cleanGroup(g) {
  if (!g || typeof g !== "object" || !ID_RE.test(g.id || "")) return null;
  const name = cleanName(g.name);
  if (!name) return null;
  return { id: g.id, name, color: cleanColor(g.color), tags: cleanTags(g.tags).slice(0, MAX_TAGS) };
}
function cleanGroups(raw) {
  const seen = new Set();
  const out = [];
  for (const g of Array.isArray(raw) ? raw : []) {
    const c = cleanGroup(g);
    if (c && !seen.has(c.id)) {
      seen.add(c.id);
      out.push(c);
    }
  }
  return out.slice(0, MAX_GROUPS);
}

/** 套一個改動（跟伺服器的 _apply_fav_group_op 一樣）。不認得、不合法的改動原樣回傳（伺服器那邊會整批擋下）。 */
export function applyOp(groups, op) {
  if (!op || typeof op !== "object") return groups;
  const has = (id) => groups.some((g) => g.id === id);
  switch (op.op) {
    case "create": {
      if (!ID_RE.test(op.id || "") || has(op.id) || groups.length >= MAX_GROUPS || !cleanName(op.name)) return groups;
      return [...groups, { id: op.id, name: cleanName(op.name), color: cleanColor(op.color), tags: cleanTags(op.tags).slice(0, MAX_TAGS) }];
    }
    case "restore": {
      const g = cleanGroup(op.group);
      if (!g || has(g.id) || groups.length >= MAX_GROUPS) return groups;
      const at = Number.isInteger(op.at) && op.at >= 0 && op.at <= groups.length ? op.at : groups.length;
      return [...groups.slice(0, at), g, ...groups.slice(at)];
    }
    case "delete":
      return groups.filter((g) => g.id !== op.id);
    case "order": {
      const ids = Array.isArray(op.ids) ? op.ids.filter((i) => typeof i === "string") : [];
      const rank = new Map(ids.map((id, i) => [id, i]));
      return [...groups.filter((g) => rank.has(g.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id)), ...groups.filter((g) => !rank.has(g.id))];
    }
    case "drop": {
      const gone = new Set(cleanTags(op.tags));
      return groups.map((g) => (g.tags.some((t) => gone.has(t)) ? { ...g, tags: g.tags.filter((t) => !gone.has(t)) } : g));
    }
    case "rename":
    case "color":
    case "add":
    case "remove":
      return groups.map((g) => {
        if (g.id !== op.id) return g;
        if (op.op === "rename") return cleanName(op.name) ? { ...g, name: cleanName(op.name) } : g;
        if (op.op === "color") return { ...g, color: cleanColor(op.color) };
        if (op.op === "add") {
          const have = new Set(g.tags);
          return { ...g, tags: [...g.tags, ...cleanTags(op.tags).filter((t) => !have.has(t))].slice(0, MAX_TAGS) };
        }
        const gone = new Set(cleanTags(op.tags));
        return { ...g, tags: g.tags.filter((t) => !gone.has(t)) };
      });
    default:
      return groups;
  }
}

function readJson(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "null");
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key, v) {
  try {
    if (v == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(v));
  } catch {
    globalThis.dispatchEvent?.(new CustomEvent("mochi-store-full", { detail: key }));
  }
}

const newId = () => "fg-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);

export function createFavGroups({ url = URL_ } = {}) {
  const listeners = new Set();
  let base = cleanGroups(readJson(GROUPS_KEY, []));
  let queue = Array.isArray(readJson(OPS_KEY, [])) ? readJson(OPS_KEY, []) : [];
  // 畫面上的＝伺服器上次給的那份＋還沒送到的改動。
  let groups = queue.reduce(applyOp, base);
  let sel = readSel();
  const emit = () => listeners.forEach((f) => f());

  function readSel() {
    const v = readJson(SEL_KEY, []);
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  }
  function recompute() {
    groups = queue.reduce(applyOp, base);
    // 選著的群組被刪掉（這台或別台）：從選擇裡拿掉。
    const ids = new Set(groups.map((g) => g.id));
    const kept = sel.filter((id) => id === UNGROUPED || ids.has(id));
    if (kept.length !== sel.length) {
      sel = kept;
      writeJson(SEL_KEY, sel.length ? sel : null);
    }
  }

  // 別的分頁改了：跟著換。
  addEventListener("storage", (e) => {
    if (e.key === GROUPS_KEY || e.key === OPS_KEY) {
      base = cleanGroups(readJson(GROUPS_KEY, []));
      queue = readJson(OPS_KEY, []) || [];
      recompute();
      emit();
    } else if (e.key === SEL_KEY) {
      sel = readSel();
      recompute();
      emit();
    }
  });

  /* ---------- 伺服器 ---------- */
  let server = false;
  let inflight = false;
  let pushT = 0;
  let pulling = null;

  function adopt(list) {
    base = cleanGroups(list);
    writeJson(GROUPS_KEY, base);
    const before = JSON.stringify(groups);
    recompute();
    if (JSON.stringify(groups) !== before) emit();
  }

  function push() {
    if (!server || !queue.length) return;
    clearTimeout(pushT);
    pushT = setTimeout(() => {
      pushT = 0;
      if (inflight || !queue.length) return;
      const sent = queue.slice(0, BATCH);
      inflight = true;
      fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ops: sent }) })
        .then(async (r) => {
          const j = await r.json().catch(() => null);
          if (r.ok && j && Array.isArray(j.groups)) {
            // 送到了：這批從佇列拿掉（送的途中又加的留著，下一次送）。
            queue = queue.slice(sent.length);
            writeJson(OPS_KEY, queue.length ? queue : null);
            adopt(j.groups);
          } else if (r.status === 400) {
            // 伺服器說這批改動不對（舊版網頁、壞掉的改動）：丟掉這批，以伺服器那份為準，不要一直重送。
            queue = queue.slice(sent.length);
            writeJson(OPS_KEY, queue.length ? queue : null);
            server = false;
            pull();
          }
        })
        .catch(() => {})
        .finally(() => {
          inflight = false;
          if (queue.length && server) push();
        });
    }, 200);
  }

  /** 跟伺服器對一次：開頁、切回分頁、網路回來（別台可能改過）。 */
  function pull() {
    if (pulling || inflight || pushT) return pulling;
    pulling = fetch(url, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j || !Array.isArray(j.groups)) return;
        server = true;
        adopt(j.groups);
        push();
      })
      .catch(() => {})
      .finally(() => {
        pulling = null;
      });
    return pulling;
  }
  if (typeof document !== "undefined") {
    pull();
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) pull();
    });
    addEventListener("online", () => pull());
  }

  function run(op) {
    const next = applyOp(groups, op);
    if (next === groups) return false;
    queue = [...queue, op];
    writeJson(OPS_KEY, queue);
    recompute();
    push();
    emit();
    return true;
  }

  const byId = (id) => groups.find((g) => g.id === id) || null;

  const api = {
    list: () => groups,
    get: byId,
    /** 這張牌在哪幾組（照膠囊順序）。 */
    of: (tag) => groups.filter((g) => g.tags.includes(tag)),
    create(name, { color, tags = [] } = {}) {
      // 沒指定顏色：挑一個目前最少用的（膠囊排在一起看得出不同）。
      // 從朱色開始輪（墨色是灰的，留到最後）。
      const order = [...COLORS.slice(1), COLORS[0]];
      const used = new Map(order.map((c) => [c, 0]));
      for (const g of groups) used.set(g.color, (used.get(g.color) || 0) + 1);
      const pick = color || [...used.entries()].sort((a, b) => a[1] - b[1] || order.indexOf(a[0]) - order.indexOf(b[0]))[0][0];
      const id = newId();
      return run({ op: "create", id, name, color: pick, tags }) ? id : null;
    },
    rename: (id, name) => run({ op: "rename", id, name }),
    color: (id, color) => run({ op: "color", id, color }),
    add: (id, tags) => run({ op: "add", id, tags: [].concat(tags) }),
    remove: (id, tags) => run({ op: "remove", id, tags: [].concat(tags) }),
    toggle(id, tag) {
      const g = byId(id);
      if (!g) return false;
      return g.tags.includes(tag) ? api.remove(id, tag) : api.add(id, tag);
    },
    /** 牌離開偏好卡牌：從所有群組拿掉。回傳它原本在哪幾組（復原用）。 */
    drop(tags) {
      tags = [].concat(tags);
      const had = groups.filter((g) => g.tags.some((t) => tags.includes(t))).map((g) => g.id);
      if (had.length) run({ op: "drop", tags });
      return had;
    },
    /** 刪掉一組。回傳 { group, at }（復原用）。 */
    delete(id) {
      const at = groups.findIndex((g) => g.id === id);
      if (at < 0) return null;
      const group = groups[at];
      run({ op: "delete", id });
      return { group, at };
    },
    restore: ({ group, at }) => run({ op: "restore", group, at }),
    order: (ids) => run({ op: "order", ids }),
    /** 膠囊選了哪幾顆（空＝全部）。UNGROUPED＝未分組。 */
    selected: () => [...sel],
    select(ids) {
      const valid = new Set([UNGROUPED, ...groups.map((g) => g.id)]);
      const next = [...new Set(ids)].filter((id) => valid.has(id));
      if (next.length === sel.length && next.every((x, i) => x === sel[i])) return;
      sel = next;
      writeJson(SEL_KEY, sel.length ? sel : null);
      emit();
    },
    /** 現在的選擇下，這張牌要不要擺出來。 */
    shows(tag) {
      if (!sel.length) return true;
      for (const id of sel) {
        if (id === UNGROUPED) {
          if (!groups.some((g) => g.tags.includes(tag))) return true;
        } else if (byId(id)?.tags.includes(tag)) return true;
      }
      return false;
    },
    onChange(f) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    pull,
  };
  return api;
}

/** 墨池、疊印台、卡冊共用同一份（同一頁只建一次）。 */
let shared = null;
export const favGroups = () => (shared ||= createFavGroups());
