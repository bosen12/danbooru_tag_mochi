/**
 * 存在伺服器、所有裝置共用的一份名單（偏好角色 fav-chars.js、偏好卡牌 hand-store.js 都用這套）。
 *
 * localStorage[key] 是這台的快取：開頁先用它畫（不用等網路），伺服器那份回來再換上。
 * 送的是改動、不是整份：加了誰、拿掉誰（ops），手機和電腦同時改，伺服器把兩邊的都套上。
 * order：名單有順序（偏好卡牌的托盤可以排；偏好角色按錯再按回來要放回原位）：改過就把這台的順序一起送，
 *   伺服器照它排、別台剛加的留在最前面。
 *
 * 規則（原本寫在 fav-chars.js，2026-11-18 搬出來共用）：
 *   - 還沒跟伺服器對過（syncedKey 沒記）：這台的名單併進伺服器那份（兩邊都不丟）。
 *   - 伺服器說沒存過（換了資料夾、檔案被刪）：這台的整份搬上去。
 *   - 伺服器那份回來之前就改過：改動已經記在 ops 裡；伺服器有存過就照 ops 送，不拿整份去蓋（第五輪 Astra）。
 *   - 只送了改動、伺服器卻是剛建的（fresh）：兩邊合起來整份再送一次。
 *   - 送不出去（斷網）：ops 留在這台，下次開、切回分頁、網路回來再送。
 *
 * createSyncedList({ key, syncedKey, opsKey, url, order }) → {
 *   list(), has(t), size, set(next)（整份換：算出加了誰、拿掉誰、順序換了沒）, add(t, at), remove(t),
 *   onChange(f)（名單變了，含別的分頁、別的裝置），pull()（再跟伺服器對一次）
 * }
 *
 * onFail(err)：剛改的這一下沒存進伺服器（伺服器停了、斷線）時叫一次，畫面那邊說一聲；改動留在這台、自己隔一陣子再送，
 * 送成功之前不再叫（以前安靜地只留在這台，看起來像存好了，2026-12-28）。
 */
export function createSyncedList({ key, syncedKey, opsKey, url, order: ordered = false, prepend = true, onFail = null }) {
  const listeners = new Set();
  const clean = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === "string" && x))] : []);

  function read() {
    try {
      return clean(JSON.parse(localStorage.getItem(key) || "[]"));
    } catch {
      return [];
    }
  }
  function write(list) {
    try {
      localStorage.setItem(key, JSON.stringify(list));
    } catch {
      /* 無痕模式、空間滿了：這一頁照樣用，下次開就沒有 */
    }
  }

  let tags = read();
  const emit = () => listeners.forEach((f) => f(tags));

  /* ---------- 伺服器那份 ---------- */
  let server = false; // 伺服器有這個功能（舊伺服器、測試的假伺服器沒有：只用這台的）
  let dirty = false; // 伺服器那份還沒回來之前，這頁就改過了
  let pushT = 0;
  let pulling = null;
  let missing = false; // 伺服器沒有這個功能：不用再問、也不用說沒存到
  let acted = false; // 這頁剛改過，還沒送成功
  let told = false;
  const retry = keepTrying(() => (server ? push() : pull()), () => !missing && (dirty || pending(readOps())));
  /** 沒送到、沒問到。 */
  function lost(err) {
    if (missing) return;
    retry.later();
    if (!acted || told) return;
    told = true;
    onFail?.(err);
  }
  function landed() {
    acted = told = false;
    retry.done();
  }
  /** 伺服器的回答：出錯就丟出去。404 是舊伺服器沒有這條路，跟以前一樣只用這台的。 */
  const answer = (r) => {
    if (r.ok) return r.json();
    if (r.status === 404) return (missing = true), null;
    throw new Error(`HTTP ${r.status}`);
  };

  function synced() {
    try {
      return localStorage.getItem(syncedKey) === "1";
    } catch {
      return false;
    }
  }
  function markSynced() {
    try {
      localStorage.setItem(syncedKey, "1");
    } catch {
      /* 存不了：下次開還會再併一次，結果一樣 */
    }
  }

  // 還沒送到伺服器的改動：存在這台，送成功才清掉。order：這台改過幾次順序（>0 就把整份順序一起送）；
  // 用次數不用 true：送的途中又改了，回來時次數比送出去那時大，就知道還要再送一次。
  function readOps() {
    try {
      const v = JSON.parse(localStorage.getItem(opsKey) || "null");
      return { add: clean(v?.add), remove: clean(v?.remove), order: Number.isInteger(v?.order) && v.order > 0 ? v.order : 0 };
    } catch {
      return { add: [], remove: [], order: 0 };
    }
  }
  function writeOps(ops) {
    try {
      if (ops.add.length || ops.remove.length || ops.order) localStorage.setItem(opsKey, JSON.stringify(ops));
      else localStorage.removeItem(opsKey);
    } catch {
      /* 存不了：這一頁照樣送，送不出去下次開就沒有 */
    }
  }
  const pending = (ops) => ops.add.length || ops.remove.length || ops.order;

  // 同一份名單一次只有一個寫入在路上：兩個同時送時，晚到的舊回應（加入 A）會把剛取消的 A 畫回來
  //（伺服器是空的、畫面卻有 A）。送的途中又改的，等這一個回來再送。
  let inflight = false;
  let again = false;
  function push() {
    if (!server) return;
    clearTimeout(pushT);
    pushT = setTimeout(() => {
      pushT = 0;
      if (inflight) {
        again = true;
        return;
      }
      const sent = readOps();
      // 第一次跟伺服器對（或伺服器沒存過）：整份搬上去；之後只送改動。
      // 「整份」也是當成「加這些」送（伺服器併進它那份），不是整份換掉：手機和電腦同時第一次對，
      // 兩台各自讀到同一份、各自併上自己的再整份送，後到的把先到的那台的牌蓋掉（2026-11-20 第六輪檢查）。
      const whole = dirty || !synced();
      if (!whole && !pending(sent)) return;
      const wholeAdd = [...new Set([...tags, ...sent.add])];
      const body = whole
        ? { add: wholeAdd, remove: sent.remove, ...(ordered ? { order: tags } : {}) }
        : { add: sent.add, remove: sent.remove, ...(ordered && sent.order ? { order: tags } : {}) };
      inflight = true;
      fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
        .then(answer)
        .then((j) => {
          if (!j || !Array.isArray(j.tags)) return;
          landed();
          // 只送了改動、伺服器那邊卻是剛建的（原本沒有檔案）：兩邊合起來整份再送一次。
          if (j.fresh && !whole) {
            adopt([...new Set([...j.tags, ...tags])]);
            dirty = true;
            return push();
          }
          dirty = false;
          markSynced();
          // 送出去的這批清掉；送的途中又改的留著，下一次再送。
          const now = readOps();
          const clearedAdd = new Set(body.add);
          writeOps({
            add: now.add.filter((t) => !clearedAdd.has(t)),
            remove: now.remove.filter((t) => !sent.remove.includes(t)),
            // 送的途中又改過：這台的順序（tags）比伺服器回來的新，照這台的、下一次再送。
            order: now.order > sent.order ? now.order : 0,
          });
          const left = readOps();
          if (ordered && left.order) {
            // 別台剛加的（這台的順序裡沒有）：新加的在前的名單（偏好角色）放最前面，跟伺服器排的一樣。
            const mine = tags.filter((t) => !left.remove.includes(t));
            const others = j.tags.filter((t) => !tags.includes(t) && !left.remove.includes(t));
            adopt(prepend ? [...others, ...mine] : [...mine, ...others]);
          } else {
            const added = left.add.filter((t) => !j.tags.includes(t));
            const rest = j.tags.filter((t) => !left.remove.includes(t));
            adopt(prepend ? [...added, ...rest] : [...rest, ...added]);
          }
          if (pending(left)) push();
        })
        .catch(lost)
        .finally(() => {
          inflight = false;
          if (again) {
            again = false;
            push();
          }
        });
    }, 250);
  }

  function adopt(list) {
    const next = clean(list);
    if (next.length === tags.length && next.every((t, i) => t === tags[i])) return;
    tags = next;
    write(tags);
    emit();
  }

  /** 跟伺服器對一次：開頁、切回這個分頁、網路回來時（別台裝置可能改過）。 */
  function pull() {
    // 有寫入在路上：等它回來（它回完整名單）；這時問到的可能是送出前的舊名單。
    if (pulling || pushT || inflight) return pulling;
    pulling = fetch(url, { cache: "no-store" })
      .then(answer)
      .then((j) => {
        if (!j || !Array.isArray(j.tags)) return void (missing = true);
        server = true;
        if (dirty && j.saved) dirty = false;
        if (dirty) return push();
        if (!j.saved) {
          if (!tags.length && !pending(readOps())) return markSynced();
          dirty = true;
          return push();
        }
        if (!synced()) {
          // 第一次：伺服器的在前，這台多出來的接在後面（兩邊都不丟）。
          // 初次 GET 還沒回來就移除的牌，也可能已經在伺服器上（例如預先匯入的排除清單）。
          const ops = readOps();
          const removed = new Set(ops.remove);
          const merged = [...new Set([...j.tags, ...tags])].filter((t) => !removed.has(t));
          adopt(merged);
          return pending(ops) || merged.length !== j.tags.length ? push() : markSynced();
        }
        // 這台還有沒送出去的：先送（伺服器套上去之後回完整名單），不要被伺服器那份蓋掉。
        if (pending(readOps())) return push();
        adopt(j.tags);
      })
      .catch(lost)
      .finally(() => {
        pulling = null;
      });
    return pulling;
  }
  // 在瀏覽器裡才連伺服器（引擎測試在 Node 裡載這些檔，那邊只用名單本身）。
  if (typeof document !== "undefined" && typeof addEventListener === "function") {
    // 另一個分頁改了名單：這一頁跟著換，但保留本頁尚未送出的增刪改動避免被洗掉。
    addEventListener("storage", (e) => {
      if (e.key === key) {
        const remote = read();
        const ops = readOps();
        if (!pending(ops)) {
          tags = remote;
        } else {
          const removed = new Set(ops.remove);
          const base = ordered && ops.order ? [...tags, ...remote.filter((t) => !tags.includes(t))] : remote;
          const added = ops.add.filter((t) => !base.includes(t));
          tags = (prepend ? [...added, ...base] : [...base, ...added]).filter((t) => !removed.has(t));
        }
        emit();
      }
    });
    pull();
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) pull();
    });
    addEventListener("online", () => pull());
  }

  function changed() {
    write(tags);
    acted = true;
    if (!server) {
      dirty = true;
      if (!missing && typeof document !== "undefined") pull();
    }
    push();
    emit();
  }

  const api = {
    list: () => [...tags],
    has: (t) => tags.includes(t),
    get size() {
      return tags.length;
    },
    /** 整份換成 next：加了誰、拿掉誰、順序換了沒，各自記成改動再送。回傳有沒有變。 */
    set(next) {
      next = clean(next);
      const before = tags;
      if (next.length === before.length && next.every((t, i) => t === before[i])) return false;
      // 待送的改動讀一次、改完寫一次（以前每張牌各讀寫一次本機存檔：換一千張要同步讀寫兩千次）。
      const ops = readOps();
      const beforeSet = new Set(before);
      const nextSet = new Set(next);
      const touch = (kind, t) => {
        ops.add = ops.add.filter((x) => x !== t);
        ops.remove = ops.remove.filter((x) => x !== t);
        ops[kind].push(t);
      };
      for (const t of next) if (!beforeSet.has(t)) touch("add", t);
      for (const t of before) if (!nextSet.has(t)) touch("remove", t);
      // 有順序的名單：每一次改動都帶上這台的整份順序（新加的插在哪一格、排過的都照這台的）。
      if (ordered) ops.order += 1;
      writeOps(ops);
      tags = next;
      changed();
      return true;
    },
    add(t, at = prepend ? 0 : Infinity) {
      if (!t || tags.includes(t)) return false;
      const next = [...tags];
      next.splice(Math.min(at, next.length), 0, t);
      return api.set(next);
    },
    remove(t) {
      if (!tags.includes(t)) return false;
      return api.set(tags.filter((x) => x !== t));
    },
    /** 名單變了就叫 f；回傳取消訂閱的函式。 */
    onChange(f) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    pull,
  };
  return api;
}

/**
 * 沒讀到、沒送到的，隔一陣子自己再試（卡片群組、自製牌：伺服器重開、斷線一下，以前要重新整理才會再讀）。
 * run()：再試一次；needed()：還要不要試。3 秒起、每次加倍、最多一分鐘一次，看不到的分頁不試；
 * 切回這一頁、網路回來就馬上試一次。
 * 回傳 later()：失敗之後叫它排下一次（已經排著就不再排）；done()：好了，下次再從 3 秒算起。
 */
export function keepTrying(run, needed) {
  // 引擎測試在 Node 裡載這些檔：沒有畫面就不排，也不要讓程式關不掉。
  if (typeof document === "undefined" || typeof addEventListener !== "function") return { later() {}, done() {} };
  let timer = 0;
  let wait = 3000;
  const shown = () => document.visibilityState !== "hidden";
  const now = () => {
    clearTimeout(timer);
    timer = 0;
    if (shown() && needed()) run();
  };
  const back = () => {
    if (!shown()) return;
    wait = 3000;
    now();
  };
  addEventListener("online", back);
  addEventListener("pageshow", (e) => e.persisted && back());
  document.addEventListener("visibilitychange", back);
  document.addEventListener("prerenderingchange", back);
  return {
    later() {
      if (timer || !needed()) return;
      timer = setTimeout(now, wait);
      wait = Math.min(wait * 2, 60000);
    },
    done() {
      clearTimeout(timer);
      timer = 0;
      wait = 3000;
    },
  };
}
