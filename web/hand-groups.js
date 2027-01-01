/**
 * 偏好卡牌托盤的群組（2026-12-04 專案主）：托盤標頭那行說明字換成一排群組膠囊。
 *
 *   [全部 26] [未分組 4] [夏天 5] [制服 3] … [＋]
 *   - 可以複選（選了的群組的牌混在一起，照花色排）；「全部」清掉選擇。「未分組」只在還有沒分組的牌時出現。
 *   - 一個都還沒有：只有一顆「＋ 群組」，後面照舊是說明字。
 *   - 放進群組：把托盤的牌（或字盒的牌）拖到膠囊上；牌的右鍵／長按選單；「＋」新建。
 *   - 管群組：膠囊右鍵／長按 → 改名、換顏色、往左右移、刪除（可復原，刪群組不刪牌）；滑鼠按住膠囊左右拖排順序。
 * 資料在 fav-groups.js（伺服器共用一份）；這裡只畫膠囊和選單。
 *
 * mountHandGroups({ store, favTags, nameOf, onSelect, onDetails, onRemove }) → {
 *   row, note,          放進托盤標頭的兩個元素（膠囊列、膠囊後面的小字）
 *   paint({ picking, note }),
 *   zones(),            拖曳的落點（每顆群組膠囊；未分組＝從所有群組拿掉）
 *   dropTo(gid, tag),   牌放進那一組；回傳給 drag.js 的落點（{ landed }）
 *   cardMenu(tag, anchor),  牌的選單（anchor：牌的位置）
 *   onLongPress(node, fn),  觸控長按（卡冊的托盤沒有拖曳，長按自己接）
 *   closeMenu()
 * }
 */
import { favGroups, UNGROUPED, COLORS, COLOR_ZH } from "./fav-groups.js";
import { reducedMotion, DUR, CURVE, css } from "./motion.js";
import { toast } from "./ui.js";

const reduced = () => reducedMotion();
const HOLD_MS = 450;
const SLOP = 8;
const CHECK =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
// 照花色分段的圖示：三段不同顏色的短條（像分好段的牌）；關掉時三條同色、高低錯落（自己排）。
const SORT_ICON =
  '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect class="fav-gs1" x="1.5" y="3" width="3.4" height="10" rx="1"/><rect class="fav-gs2" x="6.3" y="3" width="3.4" height="10" rx="1"/><rect class="fav-gs3" x="11.1" y="3" width="3.4" height="10" rx="1"/></svg>';

function mk(tag, cls, attrs = {}) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") n.textContent = v;
    else if (k === "html") n.innerHTML = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  return n;
}

/** 觸控長按（手指不動 HOLD_MS）。滑鼠右鍵由 contextmenu 接，這裡只管手指。 */
export function onLongPress(node, fn) {
  let t = 0;
  let x0 = 0;
  let y0 = 0;
  let fired = false;
  const stop = () => {
    clearTimeout(t);
    t = 0;
  };
  node.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") return;
    fired = false;
    x0 = e.clientX;
    y0 = e.clientY;
    stop();
    t = setTimeout(() => {
      t = 0;
      fired = true;
      fn(e);
    }, HOLD_MS);
  });
  node.addEventListener("pointermove", (e) => {
    if (t && Math.hypot(e.clientX - x0, e.clientY - y0) > SLOP) stop();
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) node.addEventListener(ev, stop);
  // 長按之後放開的那個 click 不要再當成點一下（不然選單一開，膠囊又被切換）。
  node.addEventListener(
    "click",
    (e) => {
      if (!fired) return;
      fired = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true
  );
}

export function mountHandGroups({ store = favGroups(), favTags, nameOf = (t) => t, onSelect = () => {}, onDetails = null, onRemove = () => {}, bySuit = null }) {
  const row = mk("div", "fav-groups", { role: "toolbar", "aria-label": "偏好卡牌群組" });
  // 照花色分段的開關（bySuit：{ on()、set(v) }）：膠囊列最後面一顆小圖示，點一下切換。
  const sortBtn = bySuit ? mk("button", "fav-gsort", { type: "button", html: SORT_ICON, "aria-label": "照花色分段" }) : null;
  sortBtn?.addEventListener("click", () => {
    bySuit.set(!bySuit.on());
    paintSort();
  });
  function paintSort() {
    if (!sortBtn) return;
    const on = !!bySuit.on();
    sortBtn.setAttribute("aria-pressed", on ? "true" : "false");
    const title = on ? "照花色分段（點一下改成自己排順序）" : "自己排順序（點一下改成照花色分段）";
    if (sortBtn.title !== title) sortBtn.title = title;
  }
  const note = mk("span", "fav-gnote");
  const chips = new Map(); // gid → 膠囊（全部是 ""、未分組是 UNGROUPED、新增是 "+"）
  let lastCounts = new Map();
  let creating = null; // 正在打新群組的名字：{ input, tag }（tag：從牌的選單建的，建好順便放進去）
  let menu = null;

  /* ---------- 膠囊列 ---------- */

  function chip(gid) {
    let c = chips.get(gid);
    if (c) return c;
    if (gid === "+") {
      c = mk("button", "fav-gadd", { type: "button", title: "新增偏好卡牌群組", "aria-label": "新增偏好卡牌群組" });
      c.addEventListener("click", () => startCreate());
    } else {
      c = mk("button", "fav-gchip", { type: "button", "data-gid": gid });
      c.append(mk("i", "fav-gdot", { "aria-hidden": "true" }), mk("span", "fav-gname"), mk("b", "fav-gn"));
      c.addEventListener("click", () => pick(gid));
      if (gid && gid !== UNGROUPED) {
        c.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          chipMenu(gid);
        });
        onLongPress(c, () => chipMenu(gid));
        dragChip(c, gid);
      }
    }
    chips.set(gid, c);
    return c;
  }

  function pick(gid) {
    if (!gid) return store.select([]);
    const sel = store.selected();
    store.select(sel.includes(gid) ? sel.filter((x) => x !== gid) : [...sel, gid]);
  }

  function counts() {
    const favs = favTags();
    const m = new Map([["", favs.length]]);
    let none = 0;
    const groups = store.list();
    for (const g of groups) {
      const set = new Set(g.tags);
      m.set(g.id, favs.filter((t) => set.has(t)).length);
    }
    for (const t of favs) if (!groups.some((g) => g.tags.includes(t))) none += 1;
    m.set(UNGROUPED, none);
    return m;
  }

  let paintedOrder = "";
  function paint({ picking = false, note: noteText = "" } = {}) {
    row.hidden = picking;
    note.hidden = picking;
    if (picking) return;
    const groups = store.list();
    const sel = store.selected();
    const n = counts();
    const want = groups.length ? ["", ...(n.get(UNGROUPED) || sel.includes(UNGROUPED) ? [UNGROUPED] : []), ...groups.map((g) => g.id), "+"] : ["+"];
    row.dataset.empty = groups.length ? "false" : "true";
    // 還沒有群組：說明字照舊；有群組：只在「N 張在卡池裡」時寫。
    const text = noteText || (groups.length ? "" : "長期常用的單張牌，不限張數。");
    if (note.textContent !== text) note.textContent = text;
    note.hidden = !text;
    // 位置換了（排順序、別台改了、新增）：FLIP 滑過去。
    const before = new Map();
    const order = want.join("|");
    if (paintedOrder && paintedOrder !== order && !reduced()) for (const [gid, c] of chips) if (c.isConnected) before.set(gid, c.getBoundingClientRect().left);
    for (const [gid, c] of chips) if (!want.includes(gid)) {
      c.remove();
      if (gid !== "+" && gid !== "" && gid !== UNGROUPED) chips.delete(gid);
    }
    want.forEach((gid, i) => {
      const c = chip(gid);
      if (row.children[i] !== c) row.insertBefore(c, row.children[i] || null);
      if (gid === "+") {
        const label = groups.length ? "＋" : "＋ 群組";
        if (c.textContent !== label) c.textContent = label;
        c.hidden = !!creating;
        return;
      }
      const g = gid && gid !== UNGROUPED ? store.get(gid) : null;
      const name = gid === "" ? "全部" : gid === UNGROUPED ? "未分組" : g.name;
      const on = gid === "" ? !sel.length : sel.includes(gid);
      c.dataset.color = g ? g.color : "";
      c.dataset.kind = gid === "" ? "all" : gid === UNGROUPED ? "none" : "group";
      const nameNode = c.querySelector(".fav-gname");
      // 只有群組名照原樣；整顆標起來的話，滑過的說明在英文版也會是中文。
      if (g) nameNode.dataset.noI18n = "";
      if (nameNode.textContent !== name) nameNode.textContent = name;
      const count = n.get(gid) ?? 0;
      const cn = c.querySelector(".fav-gn");
      if (cn.textContent !== String(count)) cn.textContent = String(count);
      c.setAttribute("aria-pressed", on ? "true" : "false");
      c.title = gid === "" ? "看全部的偏好卡牌" : gid === UNGROUPED ? "只看還沒放進任何群組的牌" : `${g.name}：${count} 張（可以複選；右鍵改名、換顏色、刪除）`;
      // 張數變多：數字跳一下（剛放進一張）。
      const was = lastCounts.get(gid);
      if (was != null && count > was && !reduced()) bump(c);
    });
    lastCounts = n;
    if (before.size) {
      for (const [gid, x0] of before) {
        const c = chips.get(gid);
        if (!c?.isConnected) continue;
        const dx = x0 - c.getBoundingClientRect().left;
        if (Math.abs(dx) > 0.5) c.animate([{ translate: `${dx}px 0` }, { translate: "0 0" }], { duration: DUR.medium, easing: css(CURVE.out) });
      }
    }
    // 新出現的膠囊（剛建好、別台加的）：從小長出來。
    if (paintedOrder && !reduced()) {
      const had = new Set(paintedOrder.split("|"));
      for (const gid of want) if (!had.has(gid) && gid !== "+") chips.get(gid)?.animate([{ opacity: 0, scale: "0.6" }, { opacity: 1, scale: "1" }], { duration: DUR.medium, easing: css(CURVE.settle) });
    }
    paintedOrder = order;
    if (creating && !creating.input.isConnected) row.insertBefore(creating.input, chips.get("+"));
    if (sortBtn) {
      if (row.lastElementChild !== sortBtn) row.append(sortBtn);
      paintSort();
    }
  }

  function bump(c) {
    c.querySelector(".fav-gn")?.animate([{ scale: "1" }, { scale: "1.45" }, { scale: "1" }], { duration: DUR.medium, easing: css(CURVE.settle) });
    c.animate([{ scale: "1" }, { scale: "1.08" }, { scale: "1" }], { duration: DUR.medium, easing: css(CURVE.settle) });
  }

  /* ---------- 新增（膠囊列尾巴打名字） ---------- */

  function startCreate(tag = null) {
    closeMenu();
    if (creating) {
      creating.tag = tag ?? creating.tag;
      creating.input.focus();
      return;
    }
    const input = mk("input", "fav-gnew", { type: "text", maxlength: "24", placeholder: "群組名字", "aria-label": "新群組的名字", enterkeyhint: "done" });
    creating = { input, tag };
    const add = chips.get("+");
    if (add) add.hidden = true;
    row.insertBefore(input, add || null);
    if (!reduced()) input.animate([{ opacity: 0, width: "2.5em" }, { opacity: 1, width: input.offsetWidth + "px" }], { duration: DUR.short, easing: css(CURVE.out) });
    input.focus();
    input.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const name = input.value.trim();
      const pending = creating?.tag;
      creating = null;
      input.remove();
      if (add) add.hidden = false;
      if (save && name) {
        const id = store.create(name, { tags: pending ? [pending] : [] });
        if (id) toast(pending ? `新群組「${name}」，放進了「${nameOf(pending)}」` : `新群組「${name}」：把牌拖到膠囊上就放進去`);
        else toast("群組太多了，先刪掉幾個");
      }
      onSelect();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));
  }

  /* ---------- 滑鼠按住膠囊左右拖：排順序 ---------- */

  function dragChip(c, gid) {
    c.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      const x0 = e.clientX;
      let moving = false;
      let order = null;
      // 用 offsetLeft（不含讓位的 translate）：起拖時量一次即可，避免每格 pointermove 強制重排。
      let cachedList = null;
      let startLeft = 0;
      let midWidth = 0;
      const move = (ev) => {
        const dx = ev.clientX - x0;
        if (!moving && Math.abs(dx) < 5) return;
        if (!moving) {
          moving = true;
          cachedList = [...row.querySelectorAll('.fav-gchip[data-kind="group"]')]
            .map((n) => ({ gid: n.dataset.gid, r: { left: n.offsetLeft, width: n.offsetWidth } }))
            .filter((x) => x.gid !== gid);
          startLeft = c.offsetLeft;
          midWidth = c.offsetWidth;
          c.classList.add("is-lifted");
          try {
            c.setPointerCapture(e.pointerId);
          } catch {
            /* 指標已經不在 */
          }
        }
        c.style.translate = `${dx}px 0`;
        // 經過哪一顆的中線就換到它那裡（其他膠囊滑開讓位）。
        const list = cachedList || [];
        const cx = startLeft + midWidth / 2 + dx;
        let at = list.findIndex((x) => cx < x.r.left + x.r.width / 2);
        if (at < 0) at = list.length;
        const ids = list.map((x) => x.gid);
        ids.splice(at, 0, gid);
        if (order && order.join() === ids.join()) return;
        order = ids;
        // 讓位：其他膠囊往要空出來的那邊挪一顆的寬度。
        const w = midWidth + 6;
        const cur = store.list().map((g) => g.id);
        for (const x of list) {
          const n = chips.get(x.gid);
          if (!n) continue;
          // 新位置比原本多幾格（被拖的那顆讓出／佔掉一格）。
          const shift = (ids.indexOf(x.gid) - cur.indexOf(x.gid)) * w;
          n.style.transition = `translate ${DUR.short}ms ${css(CURVE.out)}`;
          n.style.translate = shift ? `${shift}px 0` : "";
        }
      };
      const up = (cancelled = false) => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", onUp);
        removeEventListener("pointercancel", onCancel);
        removeEventListener("blur", onCancel);
        if (!moving) return;
        // 拖完緊接著的 click 不算點一下；若未觸發 click 也在下個 macrotask 自動釋放避免吃掉下次點擊。
        if (!cancelled) {
          const eat = (ev) => (ev.stopImmediatePropagation(), ev.preventDefault());
          c.addEventListener("click", eat, { capture: true, once: true });
          setTimeout(() => c.removeEventListener("click", eat, { capture: true }), 0);
        }
        for (const n of row.querySelectorAll(".fav-gchip")) {
          n.style.transition = "";
          n.style.translate = "";
        }
        c.classList.remove("is-lifted");
        if (!cancelled && order) store.order(order);
        onSelect();
      };
      const onUp = () => up(false);
      const onCancel = () => up(true);
      addEventListener("pointermove", move);
      addEventListener("pointerup", onUp);
      addEventListener("pointercancel", onCancel);
      addEventListener("blur", onCancel);
    });
  }

  /* ---------- 選單（牌的、膠囊的） ---------- */

  function closeMenu() {
    if (!menu) return;
    const m = menu;
    menu = null;
    m.cleanup();
    if (reduced()) m.el.remove();
    else {
      const a = m.el.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(4px) scale(0.98)" }], { duration: DUR.micro, easing: css(CURVE.exit), fill: "forwards" });
      a.onfinish = () => m.el.remove();
      setTimeout(() => m.el.remove(), DUR.micro + 80);
    }
  }

  /** 開在 anchor（矩形）旁邊：托盤在畫面最下面，優先往上長；放不下才往下。 */
  function openMenu(anchor, build, label) {
    closeMenu();
    const el = mk("div", "fav-gmenu", { role: "menu", "aria-label": label });
    build(el);
    document.body.append(el);
    const r = el.getBoundingClientRect();
    const pad = 8;
    let top = anchor.top - r.height - 8;
    if (top < pad) top = Math.min(innerHeight - r.height - pad, anchor.bottom + 8);
    const left = Math.max(pad, Math.min(innerWidth - r.width - pad, anchor.left + anchor.width / 2 - r.width / 2));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(Math.max(pad, top))}px`;
    el.style.transformOrigin = `${Math.round(anchor.left + anchor.width / 2 - left)}px ${top < anchor.top ? "100%" : "0"}`;
    if (!reduced()) el.animate([{ opacity: 0, transform: "translateY(6px) scale(0.96)" }, { opacity: 1, transform: "none" }], { duration: DUR.short, easing: css(CURVE.out) });
    const outside = (e) => {
      if (!el.contains(e.target)) closeMenu();
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const items = [...el.querySelectorAll('[role^="menuitem"]:not([disabled])')];
        if (!items.length) return;
        e.preventDefault();
        const i = items.indexOf(document.activeElement);
        items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
      }
    };
    const onResize = () => closeMenu();
    const outsideTimer = setTimeout(() => {
      if (menu?.el === el) document.addEventListener("pointerdown", outside, true);
    }, 0);
    addEventListener("keydown", onKey, true);
    addEventListener("resize", onResize);
    menu = {
      el,
      cleanup: () => {
        clearTimeout(outsideTimer);
        document.removeEventListener("pointerdown", outside, true);
        removeEventListener("keydown", onKey, true);
        removeEventListener("resize", onResize);
      },
    };
    (el.querySelector('[role^="menuitem"]') || el).focus?.({ preventScroll: true });
    return el;
  }

  const item = (text, run, { role = "menuitem", cls = "", checked = null, color = null } = {}) => {
    const b = mk("button", `fav-gitem ${cls}`.trim(), { type: "button", role, tabindex: "-1" });
    if (checked != null) b.setAttribute("aria-checked", checked ? "true" : "false");
    if (color) {
      b.append(mk("i", "fav-gdot", { "aria-hidden": "true" }));
      b.dataset.color = color;
    }
    b.append(mk("span", "", { text }));
    if (checked != null) b.append(mk("span", "fav-gcheck", { html: CHECK, "aria-hidden": "true" }));
    b.addEventListener("click", () => run(b));
    return b;
  };

  /** 牌的選單：放進哪幾組（打勾）、新群組、看詳情、拿掉。 */
  function cardMenu(tag, anchor, node = null) {
    openMenu(anchor, (m) => {
      // 牌名照樣翻（英文版是英文名）；群組名是使用者取的，不翻。
      m.append(mk("p", "fav-gtitle", { text: nameOf(tag) }));
      const groups = store.list();
      if (groups.length) {
        m.append(mk("p", "fav-glabel", { text: "放進群組" }));
        const list = mk("div", "fav-glist");
        for (const g of groups) {
          const b = item(
            g.name,
            (btn) => {
              store.toggle(g.id, tag);
              const on = !!store.get(g.id)?.tags.includes(tag);
              btn.setAttribute("aria-checked", on ? "true" : "false");
              if (on && !reduced()) btn.querySelector(".fav-gcheck")?.animate([{ scale: "0.4", opacity: 0 }, { scale: "1.2", opacity: 1 }, { scale: "1" }], { duration: DUR.medium, easing: css(CURVE.settle) });
              onSelect();
            },
            { role: "menuitemcheckbox", checked: g.tags.includes(tag), color: g.color }
          );
          b.querySelector("span").dataset.noI18n = "";
          list.append(b);
        }
        m.append(list);
      }
      m.append(
        item("＋ 新群組…", () => {
          closeMenu();
          startCreate(tag);
        }, { cls: "is-new" })
      );
      m.append(mk("hr", "fav-gsep"));
      if (onDetails) m.append(item("看詳情", () => (closeMenu(), onDetails(tag, node))));
      m.append(item("從偏好卡牌拿掉", () => (closeMenu(), onRemove(tag)), { cls: "is-danger" }));
    }, `「${nameOf(tag)}」的選單`);
  }

  /** 膠囊的選單：改名、顏色、往左右移、刪除。 */
  function chipMenu(gid) {
    const g = store.get(gid);
    const c = chips.get(gid);
    if (!g || !c) return;
    openMenu(c.getBoundingClientRect(), (m) => {
      const name = mk("input", "fav-grename", { type: "text", maxlength: "24", value: g.name, "aria-label": "群組名字", enterkeyhint: "done" });
      name.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (name.value.trim()) store.rename(gid, name.value);
          closeMenu();
          onSelect();
        }
      });
      name.addEventListener("change", () => {
        if (name.value.trim() && name.value.trim() !== store.get(gid)?.name) {
          store.rename(gid, name.value);
          onSelect();
        }
      });
      m.append(name);
      const sw = mk("div", "fav-gswatches", { role: "radiogroup", "aria-label": "顏色" });
      for (const col of COLORS) {
        const b = mk("button", "fav-gswatch", { type: "button", role: "radio", "aria-checked": col === g.color ? "true" : "false", "aria-label": COLOR_ZH[col], title: COLOR_ZH[col], "data-color": col });
        b.addEventListener("click", () => {
          store.color(gid, col);
          for (const x of sw.children) x.setAttribute("aria-checked", x === b ? "true" : "false");
          onSelect();
          if (!reduced()) c.animate([{ scale: "1" }, { scale: "1.1" }, { scale: "1" }], { duration: DUR.short, easing: css(CURVE.settle) });
        });
        sw.append(b);
      }
      m.append(sw);
      const ids = store.list().map((x) => x.id);
      const at = ids.indexOf(gid);
      const shift = (d) => {
        const next = [...ids];
        next.splice(at, 1);
        next.splice(at + d, 0, gid);
        store.order(next);
        closeMenu();
        onSelect();
      };
      const moves = mk("div", "fav-gmoves");
      const left = item("← 往前", () => shift(-1));
      const right = item("往後 →", () => shift(1));
      left.disabled = at <= 0;
      right.disabled = at >= ids.length - 1;
      moves.append(left, right);
      m.append(moves, mk("hr", "fav-gsep"));
      m.append(
        item("刪除群組", () => {
          closeMenu();
          const gone = store.delete(gid);
          onSelect();
          if (gone) toast(`刪掉了群組「${gone.group.name}」（牌還在偏好卡牌）`, { action: { label: "復原", run: () => (store.restore(gone), onSelect()) } });
        }, { cls: "is-danger" })
      );
      setTimeout(() => name.select(), 0);
    }, `群組「${g.name}」`);
  }

  /* ---------- 拖曳的落點 ---------- */

  function zones() {
    if (row.hidden || !row.isConnected) return [];
    const out = [];
    for (const [gid, c] of chips) {
      if (!c.isConnected || gid === "" || gid === "+") continue;
      out.push({
        id: "favgroup:" + gid,
        el: c,
        // 未分組：只收托盤上的牌（從所有群組拿掉）；群組：托盤、字盒的牌都收（字盒的順便加進偏好卡牌）。
        accepts: (p) => (gid === UNGROUPED ? p.from === "hand" : p.from === "hand" || p.from === "library" || p.from === "case"),
        sink: "pocket",
      });
    }
    return out;
  }

  /** 牌放進一組（未分組：從所有群組拿掉）。回傳給 drag.js：落地那一下膠囊跳一下。 */
  function dropTo(gid, tag) {
    const c = chips.get(gid);
    if (gid === UNGROUPED) {
      const had = store.drop([tag]);
      if (had.length) toast(`「${nameOf(tag)}」拿出所有群組`, { action: { label: "復原", run: () => (had.forEach((id) => store.add(id, tag)), onSelect()) } });
    } else {
      const g = store.get(gid);
      if (!g) return false;
      if (g.tags.includes(tag)) toast(`「${nameOf(tag)}」本來就在「${g.name}」`);
      else store.add(gid, tag);
    }
    onSelect();
    return { landed: () => c && !reduced() && bump(c) };
  }

  return { row, note, paint, paintSort, zones, dropTo, cardMenu, chipMenu, startCreate, closeMenu, onLongPress, store };
}
