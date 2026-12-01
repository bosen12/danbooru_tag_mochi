/**
 * 群組勾選（墨池規則每一段勾了哪幾組、整組一起／混著抽 —— settings.groups）跟伺服器同步，所有裝置共用一份。
 * 2026-11-18 以前只存在每台瀏覽器的設定裡：手機勾了「長相 A」，電腦打開還是沒勾。
 *
 * 勾選是一整組設定、不是名單：最後存的那份算（不必像偏好角色那樣合併兩邊）。
 *   - 開頁、切回分頁、網路回來：問伺服器；跟這台的不一樣就換成伺服器的（apply）。
 *   - 這台改了：送整份上去（push）。伺服器那份還沒回來前就改了：回來之後以這台的為準、送上去。
 *   - 伺服器沒存過：這台有勾的話搬上去（第一次升級時，手機或電腦誰先開就用誰的）。
 *   - 送的途中不拿伺服器的蓋回來（不然剛勾的那一下會閃回去）。
 *   - 問的途中這台又改了：回來的那份是舊的，不套用（以前會先套回舊的，300ms 後又把舊的當新的送上去）。
 *   - 送出去回 503 也算沒送成（fetch 不會因為 503 進 catch），記著下次再送；一次只送一份，照順序。
 *   - 同一台的別的分頁改了、還沒送到伺服器，或問的途中別的分頁改過：伺服器回來的那份是舊的，不套用
 *     （GPT Sol 第二十輪審查：A 分頁清空、送到之前 B 分頁去問，B 套回舊勾選，再經跨分頁同步蓋回 A）。
 *     同一台的分頁之間用 localStorage 的一個小記號（MARK）互相告知：seq 每次改勾選加一，pending＝還沒送到。
 *
 * syncGroupPicks({ get, apply, store }) → { push, pull }
 *   get()：這台現在的勾選（settings.groups，沒勾是 undefined）
 *   apply(picks)：換成伺服器那份（房間自己存設定、重畫）
 *   store：分頁之間共用的 getItem/setItem（預設 localStorage；測試給假的）
 */
const URL = "/api/group-picks";
const MARK = "mochi-group-picks-local";
// 送的那個分頁中途關掉、記號沒收掉：這麼久以後就不再當成「別的分頁還在送」。
const MARK_TTL = 15000;

/** 比較用：段落照名字排、只看 ids 和 mode（兩邊的物件鍵順序可能不一樣）。 */
export function picksKey(p) {
  const o = p && typeof p === "object" ? p : {};
  return JSON.stringify(
    Object.keys(o)
      .filter((k) => Array.isArray(o[k]?.ids) && o[k].ids.length)
      .sort()
      .map((k) => [k, o[k].ids, o[k].mode === "mix" ? "mix" : "whole"])
  );
}

export function syncGroupPicks({ get, apply, store }) {
  if (store === undefined) {
    try {
      store = globalThis.localStorage || null;
    } catch {
      store = null;
    }
  }
  const readMark = () => {
    try {
      const m = JSON.parse(store?.getItem(MARK) || "null");
      return m && typeof m === "object" ? m : { seq: 0 };
    } catch {
      return { seq: 0 };
    }
  };
  const writeMark = (m) => {
    try {
      store?.setItem(MARK, JSON.stringify(m));
    } catch {}
  };
  // 這個分頁最後一次改勾選時寫下的 seq：送到了、而且之後沒有別的分頁再改，才把 pending 收掉。
  let mySeq = -1;
  let server = false;
  let dirty = false;
  let pushT = 0;
  let sending = 0;
  let queued = false;
  let pulling = null;
  // 這台改了幾次：問伺服器的途中改過，回來的那份就是舊的。
  let localVer = 0;

  function send() {
    clearTimeout(pushT);
    // 全部清空：馬上送，不等 300ms（Grok 第十九輪審查：這段空檔裡另一個分頁去問伺服器，會把舊勾選套回來）。
    const now = get();
    if (!now || !Object.keys(now).length) {
      flush();
      return;
    }
    pushT = setTimeout(flush, 300);
  }

  function flush() {
    pushT = 0;
    // 一次只送一份：前一份還在路上就等它回來再送（兩份同時送，晚到的舊值會蓋掉新的）。
    if (sending) {
      queued = true;
      return;
    }
    sending++;
    const ver = localVer;
    const seq = mySeq;
    fetch(URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ picks: get() || {} }) })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        // 送到了、而且送的就是現在這份：不用再補送。
        if (ver === localVer) {
          dirty = false;
          const m = readMark();
          if (m.seq === seq && m.pending) writeMark({ seq, pending: false, t: Date.now() });
        }
      })
      .catch(() => {
        // 送不出去（斷網、伺服器回錯）：記著，網路回來、切回分頁時再送。
        dirty = true;
      })
      .finally(() => {
        sending--;
        if (queued) {
          queued = false;
          flush();
        }
      });
  }

  /** 這台改了勾選。 */
  function push() {
    localVer++;
    mySeq = (readMark().seq || 0) + 1;
    writeMark({ seq: mySeq, pending: true, t: Date.now() });
    if (!server) {
      dirty = true;
      return;
    }
    send();
  }

  function pull() {
    if (pulling || pushT || sending) return pulling;
    const ver = localVer;
    const seq0 = readMark().seq || 0;
    pulling = fetch(URL, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j || !j.picks || typeof j.picks !== "object") return;
        server = true;
        // 這頁在伺服器那份回來之前改過、或上次沒送出去：以這台的為準。
        if (dirty || ver !== localVer) {
          return send();
        }
        // 問的途中開始送了：等它，回來的這份可能比送出去的舊。
        if (pushT || sending) return;
        // 同一台別的分頁改過勾選：還沒送到，或在這次問的途中改的，回來的這份都是舊的；
        // 那個分頁會送上去，這邊的勾選已經從跨分頁同步拿到了。
        const m = readMark();
        if ((m.seq || 0) !== seq0 || (m.pending && Date.now() - (m.t || 0) < MARK_TTL)) return;
        if (!j.saved) {
          if (picksKey(get()) !== picksKey({})) send();
          return;
        }
        if (picksKey(j.picks) !== picksKey(get())) apply(j.picks);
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
  return { push, pull };
}
