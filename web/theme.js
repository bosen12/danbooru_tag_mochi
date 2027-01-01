/* 淺色／深色（web6 各房間、介紹頁）。在 <head> 一開始就跑（跟 language.js 一樣，不是 module）：
 * 第一個畫面就是對的顏色，不會先黑一下再變白。
 *
 *   深色（墨池原本的樣子）、淺色（宣紙）、跟系統（照作業系統的淺／深）。存在 mochi.theme.v1，各頁、各分頁共用。
 *   沒選過＝跟系統（2026-11-30 專案主；以前預設深色）。選過深色／淺色的照舊。
 *   <html data-theme="light|dark">：tokens.css 照它換一套顏色；color-scheme 讓捲軸、輸入框跟著換。
 *   頂欄語言地球旁邊一顆按鈕：按一下就在深色、淺色之間切（2026-11-16 專案主：不要選單），新顏色照舊從按鈕暈開。
 *   以前存的「跟系統」照樣認（照作業系統），按一下就換成另一個顏色、從此固定。
 *   第一排擠不下的寬度（手機等）改放在工具列聲音鈕後面，見 fit()。
 * 影片頁（介紹影片、使用教學）不載這支：它們是電影，永遠深色。 */
(() => {
  // 在首次繪製前套用，跨頁切換也不會先播一次開場。
  const motionKey = "mochi.motion.v1";
  function readMotion() {
    let v;
    try { v = localStorage.getItem(motionKey); } catch {}
    return ["full", "light", "minimal", "off"].includes(v) ? v : "auto";
  }
  function applyMotion(mode) {
    document.documentElement.dataset.motion = mode;
    const picker = document.getElementById("motion-level");
    if (picker) picker.value = mode;
    dispatchEvent(new Event("mochi:motionchange"));
  }
  document.documentElement.dataset.motion = readMotion();
  addEventListener("storage", e => {
    if (!e.key || e.key === motionKey) applyMotion(readMotion());
  });
  globalThis.setMochiMotion = mode => {
    try { localStorage.setItem(motionKey, mode); } catch {}
    applyMotion(mode);
  };
  const KEY = "mochi.theme.v1";
  const CHOICES = ["dark", "light", "auto"];
  const mq = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: light)") : null;
  const pref = () => {
    try {
      const v = localStorage.getItem(KEY);
      return CHOICES.includes(v) ? v : "auto";
    } catch {
      return "auto";
    }
  };
  const resolve = (p = pref()) => (p === "auto" ? (mq?.matches ? "light" : "dark") : p);
  const META = { dark: "#0f1217", light: "#f4f1ea" };

  function apply() {
    const t = resolve();
    const root = document.documentElement;
    if (root.dataset.theme !== t) root.dataset.theme = t;
    root.dataset.themePref = pref();
    root.style.colorScheme = t;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && meta.content !== META[t]) meta.content = META[t];
    const btn = document.getElementById("theme-select");
    if (btn) paintButton(btn, t);
  }

  function paintButton(btn, t = resolve()) {
    const en = document.documentElement.lang === "en";
    btn.dataset.pref = t;
    btn.setAttribute("aria-pressed", t === "light" ? "true" : "false");
    const next = t === "dark" ? (en ? "light" : "淺色") : en ? "dark" : "深色";
    btn.setAttribute("aria-label", en ? `Switch to ${next}` : `換成${next}`);
    btn.title = en ? `Appearance: ${t}. Click for ${next}.` : `外觀：${t === "dark" ? "深色" : "淺色"}，按一下換成${next}`;
  }

  /**
   * 換外觀。從按鈕那一點暈開：新的顏色像一滴墨（或一張紙）從切換鈕往外滲，邊緣是軟的，不是一格跳。
   * 用 View Transitions（Chrome、Edge、Safari 18）：舊畫面定格，新畫面用一個越開越大的圓遮罩露出來。
   * 不支援的瀏覽器整頁顏色淡過去（.theme-shifting）；減少動態的直接換。實際顏色沒變（深色 → 跟系統，系統也是深色）就不演。
   */
  function set(v, from) {
    if (!CHOICES.includes(v)) return;
    const root = document.documentElement;
    const before = resolve();
    try {
      localStorage.setItem(KEY, v);
    } catch {}
    const done = () => dispatchEvent(new CustomEvent("mochi:themechange", { detail: { pref: v, theme: resolve(v) } }));
    const calm = ["light", "minimal", "off"].includes(root.dataset.motion) || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (calm || before === resolve(v)) return apply(), done();
    if (typeof document.startViewTransition !== "function" || document.visibilityState !== "visible") {
      root.classList.add("theme-shifting");
      setTimeout(() => root.classList.remove("theme-shifting"), 450);
      return apply(), done();
    }
    const box = (from || document.querySelector(".theme-picker"))?.getBoundingClientRect();
    const x = box?.width ? box.left + box.width / 2 : innerWidth - 48;
    const y = box?.height ? box.top + box.height / 2 : 24;
    // 圓要蓋到離起點最遠的角，再多一圈軟邊。
    const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + SOFT;
    root.style.setProperty("--ink-x", `${x}px`);
    root.style.setProperty("--ink-y", `${y}px`);
    root.classList.add("theme-inking");
    const t = document.startViewTransition(apply);
    t.ready
      .then(() =>
        root.animate(
          { "--theme-ink-r": ["0px", `${far}px`] },
          // 面積跟半徑平方走：前段快的曲線（ease-out）三成時間就蓋滿九成，後面半秒什麼都沒在動。
          // 用前後都緩的曲線，暈開的那一圈整段都看得到在走；手機（半徑小）短一點。
          { duration: far > 900 ? 760 : 620, easing: "cubic-bezier(0.55, 0.05, 0.3, 1)", fill: "forwards", pseudoElement: "::view-transition-new(root)" }
        )
      )
      .catch(() => {});
    t.finished.finally(() => {
      root.classList.remove("theme-inking");
      root.style.removeProperty("--ink-x");
      root.style.removeProperty("--ink-y");
      done();
    });
  }
  const SOFT = 64;
  /** 按一下：現在看到的是深色就換淺色，反之亦然；新的顏色從這顆按鈕暈開。 */
  const toggle = (e) => set(resolve() === "dark" ? "light" : "dark", e?.currentTarget || null);

  apply();
  mq?.addEventListener?.("change", () => pref() === "auto" && apply());
  // 別的分頁換了或清掉儲存：跟著換並同步通知本頁監聽者。
  addEventListener("storage", (e) => {
    if (!e.key || e.key === KEY) {
      apply();
      dispatchEvent(new CustomEvent("mochi:themechange", { detail: { pref: pref(), theme: resolve() } }));
    }
  });
  globalThis.MochiTheme = { pref, resolve, set, toggle };

  const ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 0 0 17z" fill="currentColor" stroke="none"/></svg>';

  /** 頂欄的切換：放在語言地球的左邊（語言那顆是 i18n.js 畫的，可能晚一點才出來）。 */
  function mount() {
    if (document.getElementById("theme-select")) return;
    const host = document.querySelector(".mast-primary");
    if (!host) return;
    const label = document.createElement("button");
    label.type = "button";
    label.id = "theme-select";
    label.className = "theme-picker";
    label.dataset.noI18n = "";
    label.innerHTML = ICON;
    paintButton(label);
    label.addEventListener("click", toggle);
    const place = () => {
      const lang = host.querySelector(".language-picker");
      if (lang) host.insertBefore(label, lang);
      else if (!label.isConnected) host.append(label);
      return !!lang;
    };
    // 工具列、語言、英文翻譯都是後來才放齊的：載完、字型好了再量一次；視窗大小變了也重量。
    const refit = () => fit(host, label);
    watchTools(refit);
    let timer = 0;
    addEventListener("resize", () => {
      clearTimeout(timer);
      if (desk.matches) refit(); // 電腦版當格就排好：等 150ms 的話，拉視窗時頂欄先折成兩排再收回來
      // 換寬度時頂欄的工具列也在重排（佔位的空白跟著縮放）：量兩次，第二次是排好之後。
      timer = setTimeout(() => (refit(), (timer = setTimeout(refit, 700))), 150);
    });
    addEventListener("load", () => setTimeout(refit, 300), { once: true });
    setTimeout(refit, 1800);
    document.fonts?.ready.then(refit);
    if (place()) return refit();
    const mo = new MutationObserver(() => place() && (mo.disconnect(), refit()));
    mo.observe(host, { childList: true });
    setTimeout(() => mo.disconnect(), 8000);
  }

  const desk = matchMedia("(min-width: 1120px)");

  /** 工具列多一顆、少一顆（顯存、助手、進度徽章晚幾秒才來）或底模換了名字：在畫出來之前重排（MutationObserver）。
   *  顯存的數字、徽章的 % 一直在跳，它們的寬度固定（styles.css），不用跟著量。fit() 自己搬動明暗鈕時不算。 */
  function watchTools(refit) {
    const tools = document.getElementById("mast-tools");
    if (!tools) return;
    const ours = (n) => n.id === "theme-select" || n.classList?.contains("mast-spacer");
    const counts = (r) => {
      const n = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      if (!n || ours(n)) return false;
      if (r.type === "attributes") return n.parentElement === tools;
      if (n === tools) return ![...r.addedNodes, ...r.removedNodes].every(ours);
      return !!n.closest(".gen-pick-label, #lora-pick-btn");
    };
    new MutationObserver((records) => desk.matches && records.some(counts) && refit()).observe(tools, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["hidden", "data-ok", "data-warm"],
    });
    // 收起來的要等淡出演完才真的讓出位子：寬度一變再量一次，名字才放得回來。
    // 下一格才量（在通知裡直接改寬度，瀏覽器會報 ResizeObserver loop）；量完記下寬度，自己改出來的那次不再量。
    let seen = 0;
    let frame = 0;
    const width = () => Math.round(tools.getBoundingClientRect().width);
    new ResizeObserver(() => {
      if (!desk.matches || frame || width() === seen) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        refit();
        seen = width();
      });
    }).observe(tools);
  }

  /** 電腦版頂欄排成一排要多寬（每一顆加上間距）；不看現在折了沒有。 */
  function oneRow(mast, host) {
    const px = (v) => parseFloat(v) || 0;
    const row = (box) => {
      const list = [...box.children].map((n) => n.getBoundingClientRect().width).filter(Boolean);
      return list.reduce((a, b) => a + b, 0) + px(getComputedStyle(box).columnGap) * Math.max(0, list.length - 1);
    };
    const cs = getComputedStyle(mast);
    const controls = mast.querySelector(".mast-controls");
    return row(host) + row(controls) + px(cs.columnGap) + px(cs.paddingLeft) + px(cs.paddingRight) + 1 <= mast.clientWidth;
  }

  /** 頂欄第一排在手機和幾個中間寬度剛好擠滿，多一顆就把語言地球擠到下一行。照順序試，第一個放得下的就用：
   *   1. 語言地球旁邊（平常）
   *   2. 工具列聲音鈕的後面，長得跟旁邊的工具鈕一樣（各房間有工具列）
   *   3. 語言地球旁邊縮成沒有框的小圖示
   *   4. 都放不下：房間裡照舊放地球旁邊（工具列整排換到第二排，跟 1366 寬平常的樣子一樣）；
   *      介紹頁沒有工具列（只有手機寬度會這樣）：先收起來，到房間裡或寬一點再切。
   *  放得下＝整條頂欄沒有變高、沒有多出左右捲動。 */
  function fit(host, label) {
    const lang = host.querySelector(".language-picker");
    const sound = document.getElementById("sound-btn");
    const mast = host.closest(".mast") || host.parentElement;
    if (!lang || !mast || !label.isConnected) return;
    const height = () => mast.getBoundingClientRect().height;
    const scrolling = () => [document.documentElement, ...mast.querySelectorAll(".mast-controls")].filter((c) => c.scrollWidth > c.clientWidth + 1).length;
    const focused = label.contains(document.activeElement);
    const at = (slot) => {
      label.classList.toggle("is-tool", slot === "tool");
      label.classList.toggle("ghost", slot === "tool");
      label.classList.toggle("icon-btn", slot === "tool");
      label.classList.toggle("is-compact", slot === "compact");
      label.style.display = slot === "none" ? "none" : "";
      if (slot === "tool") {
        if (sound.nextElementSibling !== label) sound.after(label);
      } else if (slot === "none") {
        // 放到最後面（不是緊貼在地球前面）：「.theme-picker + .language-picker」那 6px 才不會留著。
        if (host.lastElementChild !== label) host.append(label);
      } else if (label.nextElementSibling !== lang) host.insertBefore(label, lang);
    };
    // 電腦版：放不下就先收名字（data-tight 1 底模、2 LoRA 和徽章的 %、3 內距、4 顯存數字；styles.css），明暗鈕留在原位。
    delete mast.dataset.tight;
    if (desk.matches && mast.querySelector(".mast-controls")) {
      for (const tight of ["", "1", "2", "3", "4"]) {
        if (tight) mast.dataset.tight = tight;
        if (tight === "") at("beside");
        if (!oneRow(mast, host)) continue;
        label.dataset.slot = "beside";
        if (focused && document.activeElement !== label) label.focus();
        return;
      }
    }
    at("none");
    const base = height();
    const baseScroll = scrolling();
    const slot = ["beside", sound && "tool", "compact"].filter(Boolean).find((s) => (at(s), height() <= base + 1 && scrolling() <= baseScroll)) || (sound ? "beside" : "none");
    at(slot);
    label.dataset.slot = slot;
    if (focused) label.focus();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => (apply(), mount()), { once: true });
  else (apply(), mount());
})();
