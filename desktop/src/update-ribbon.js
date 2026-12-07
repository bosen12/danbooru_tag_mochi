// 桌面版的「有新版」小卡。殼（main.rs）在每一頁載入完、以及下載進度改變時 eval 這支，
// 最後一行的 __STATE__ 換成 {phase, version, pct, msg}。網頁本身不知道有這張卡。
// 按鈕用 location 換到 mochi-update://… ，殼攔下來（不會真的離開這頁）。
(() => {
  const en = globalThis.MochiLanguage?.resolve?.() === "en";
  const T = en
    ? { ready: (v) => `Mochi ${v} is ready`, sub: "Updating restarts Mochi. An image that is still printing will stop.", go: "Update and restart", later: "Later", down: "Downloading", inst: "Installing… Mochi will reopen by itself.", fail: "Update failed", retry: "Try again" }
    : { ready: (v) => `墨池 ${v} 可以更新了`, sub: "更新會重開墨池，還在印的圖會中斷。", go: "更新並重開", later: "稍後", down: "下載中", inst: "安裝中…裝好會自己重開。", fail: "更新失敗", retry: "再試一次" };
  const css = `
#mochi-update{position:fixed;z-index:2147483000;right:18px;top:72px;width:min(340px,calc(100vw - 36px));box-sizing:border-box;
  padding:16px 16px 14px 20px;border-radius:12px;background:rgba(17,21,28,.94);color:#e6e9ee;
  border:1px solid rgba(201,168,106,.32);box-shadow:0 18px 48px rgba(0,0,0,.45),0 0 0 1px rgba(0,0,0,.3);
  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);font:13px/1.55 system-ui,"Microsoft JhengHei",sans-serif;
  overflow:hidden;animation:mochi-up-in .52s cubic-bezier(.2,.7,.2,1) both}
#mochi-update::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;background:linear-gradient(#e2c58b,#a9853f);
  transform-origin:top;animation:mochi-up-ink .9s .12s cubic-bezier(.2,.7,.2,1) both}
#mochi-update h2{margin:0 0 4px;font:600 15px/1.4 "Noto Serif TC","Source Han Serif TC",serif;letter-spacing:.04em;color:#f3f0e8}
#mochi-update p{margin:0;color:#9aa2b0}
#mochi-update .row{display:flex;gap:8px;margin-top:12px}
#mochi-update button{font:inherit;border-radius:8px;padding:6px 14px;cursor:pointer;border:1px solid transparent;transition:filter .15s,background .15s}
#mochi-update .go{background:#c9a86a;color:#17130b;font-weight:600}
#mochi-update .go:hover{filter:brightness(1.08)}
#mochi-update .later{background:transparent;color:#aab1bd;border-color:rgba(255,255,255,.12)}
#mochi-update .later:hover{background:rgba(255,255,255,.06)}
#mochi-update button:focus-visible{outline:2px solid #e2c58b;outline-offset:2px}
#mochi-update .bar{height:3px;margin-top:12px;border-radius:3px;background:rgba(255,255,255,.08);overflow:hidden}
#mochi-update .bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#a9853f,#e2c58b);transition:width .25s ease-out}
#mochi-update .bar.wait i{width:36%;animation:mochi-up-run 1.1s ease-in-out infinite}
#mochi-update.fail::before{background:#d98b7f}
#mochi-update.out{animation:mochi-up-out .28s ease-in both}
@keyframes mochi-up-in{from{opacity:0;transform:translateY(-10px) scale(.98);filter:blur(6px)}to{opacity:1;transform:none;filter:none}}
@keyframes mochi-up-out{to{opacity:0;transform:translateY(-8px);filter:blur(4px)}}
@keyframes mochi-up-ink{from{transform:scaleY(0)}to{transform:scaleY(1)}}
@keyframes mochi-up-run{from{transform:translateX(-100%)}to{transform:translateX(280%)}}
@media (prefers-reduced-motion:reduce){#mochi-update,#mochi-update::before,#mochi-update .bar.wait i{animation:none}}`;
  const go = (what) => { location.href = "mochi-update://" + what; };
  globalThis.__mochiUpdate = (s) => {
    let box = document.getElementById("mochi-update");
    if (s.phase === "hide") {
      if (box) { box.classList.add("out"); setTimeout(() => box.remove(), 300); }
      return;
    }
    if (!document.getElementById("mochi-update-css")) {
      const st = document.createElement("style");
      st.id = "mochi-update-css";
      st.textContent = css;
      document.head.append(st);
    }
    if (!box) {
      box = document.createElement("section");
      box.id = "mochi-update";
      box.setAttribute("role", "status");
      box.setAttribute("aria-live", "polite");
      box.dataset.noI18n = "";
      document.body.append(box);
    }
    box.classList.toggle("fail", s.phase === "error");
    // 下載中只換字和進度條（整張重畫，進度條會從 0 再長一次）
    const fillNow = box.querySelector(".bar i");
    if (s.phase === "downloading" && box.dataset.phase === "downloading" && s.pct != null && fillNow) {
      fillNow.parentElement.classList.remove("wait");
      fillNow.style.width = s.pct + "%";
      box.querySelector("p").textContent = `${T.down} ${s.pct}%`;
      return;
    }
    box.dataset.phase = s.phase;
    const h = document.createElement("h2");
    const p = document.createElement("p");
    box.replaceChildren(h, p);
    if (s.phase === "ready" || s.phase === "error") {
      h.textContent = s.phase === "ready" ? T.ready(s.version) : T.fail;
      p.textContent = s.phase === "ready" ? T.sub : s.msg || "";
      const row = document.createElement("div");
      row.className = "row";
      const a = document.createElement("button");
      a.className = "go";
      a.textContent = s.phase === "ready" ? T.go : T.retry;
      a.onclick = () => go("install");
      const b = document.createElement("button");
      b.className = "later";
      b.textContent = T.later;
      b.onclick = () => go("later");
      row.append(a, " ", b);
      box.append(row);
    } else {
      const known = s.phase === "downloading" && s.pct != null;
      h.textContent = s.phase === "downloading" ? T.ready(s.version) : T.inst;
      p.textContent = s.phase === "downloading" ? `${T.down}${known ? ` ${s.pct}%` : "…"}` : "";
      const bar = document.createElement("div");
      bar.className = "bar" + (known ? "" : " wait");
      const fill = document.createElement("i");
      if (known) fill.style.width = s.pct + "%";
      bar.append(fill);
      box.append(bar);
    }
  };
  globalThis.__mochiUpdate(__STATE__);
})();
