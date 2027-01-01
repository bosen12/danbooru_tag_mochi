/**
 * 生圖佇列：一次送一張到 /api/gen（SSE），把進度、預覽、成品回報給畫面。
 *
 * 跟主工具同一套規矩：
 *   - 伺服器每 5 秒有一則心跳；靜默超過 IDLE_MS 就當那條連線死了，這張放棄（算失敗）。
 *   - 中斷一定帶 prompt_id，只砍自己那張；不帶 prompt_id 的中斷會砍掉 Comfy 當下在跑的任何東西。
 *
 * 可以接回去（X-Gen-Resume）：從 Mac 走 Tailscale、手機付印時網路斷一下，伺服器不會馬上砍掉這張，
 * 會留著等一陣子（server.py 的 GEN_REATTACH_SEC）。這裡斷線就用 /api/gen/attach 重接，從頭重播；
 * 頁面重新整理之後，畫到一半的那張也用 resume() 接回來。明確按停走 /api/gen/cancel。
 */
import { tabProgress } from "./tab-progress.js";
import { escapeForComfy } from "./engine.js";

// config.json 的 client.streamIdleMs（/api/ping 帶下來，見 linkState）；沒設就 90 秒。
// 以前寫死 90000：照 README 調大也沒用（Codex 2026-10-13）。夾在 30 秒～30 分之間。
let IDLE_MS = 90000;
const IDLE_MIN = 30000;
const IDLE_MAX = 30 * 60000;
// 斷線之後重接的間隔。加起來約 23 秒，比伺服器留著等的 30 秒短。
// 瀏覽器對同一台主機最多同時 6 條連線（HTTP/1.1，所有分頁合計）。每個在印的分頁最多佔兩條（正在畫的、提早送的），
// 三個分頁一起印就滿了：別的墨池頁打不開，還說「連不到主機」（2026-12-28）。
// 所以全部分頁合起來最多 STREAMS 條一直開著（用 Web Locks 數）；拿不到的那幾張不佔著，每隔一下接上去看進度再放掉。
const STREAMS = 4;
const REST_MS = 1500; // 沒有位子的：隔多久看一次
const PEEK_MS = 300; // 看一次最多開著多久
/** 拿一個一直開著的位子：回傳放掉它的函式；滿了回 null。沒有 Web Locks 的（區網 http）不限，跟以前一樣。 */
export async function streamSlot(locks = globalThis.navigator?.locks) {
  if (!locks?.request) return () => {};
  for (let i = 1; i <= STREAMS; i++) {
    const got = await new Promise((resolve) => {
      locks.request(`mochi-stream-${i}`, { ifAvailable: true }, (lock) => (lock ? new Promise((free) => resolve(free)) : resolve(null))).catch(() => resolve(() => {}));
    });
    if (got) return got;
  }
  return null;
}
const REATTACH_WAITS = [800, 1500, 2500, 4000, 6000, 8000];
// 主機探得到、送出去卻一直連不上（沒等到網路斷的那種）：隔一下再試，連續這麼多次就停。
const NET_RETRY_GAP = 1500;
const NET_RETRY_MAX = 6;

// 正在離開這一頁（換頁、重新整理）：連線是瀏覽器自己砍的，不是這張壞了。別把它記成「連不到主機」
// 存起來——回來還要接著印（送出去的用 job 接回去，還沒拿到 job 的照排著的算，見 store.js 的 waiting）。
let leaving = false;
globalThis.addEventListener?.("pagehide", () => (leaving = true));
globalThis.addEventListener?.("pageshow", () => (leaving = false));

/** 伺服器（或 Comfy）說這張壞了：不是連線問題，重接也沒用。 */
class GenError extends Error {}

// 送印時網頁自己取的工作編號（伺服器照用）：還沒收到回應就按停，停也找得到這張。
const newJobId = () => {
  try {
    if (globalThis.crypto?.randomUUID) return crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  } catch {
    /* 舊瀏覽器：下面那一招 */
  }
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
};
// 伺服器重開過之後，接不回的那張最多再等多久（ComfyUI 那邊可能還在畫）。
const RECOVER_MS = 15 * 60 * 1000;

async function errorOf(res) {
  let msg = "伺服器回了 " + res.status;
  let code = "";
  try {
    const j = await res.json();
    if (j.error) msg = j.error;
    if (j.code) code = String(j.code);
  } catch {
    /* 不是 JSON */
  }
  const err = new GenError(msg);
  err.status = res.status;
  err.code = code;
  return err;
}

async function* sseEvents(res, onActivity) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    onActivity(); // 包含只有「: keepalive」的區塊，載入大模型時可能很久才有第一步。
    buf += decoder.decode(value, { stream: true });
    let at;
    while ((at = buf.indexOf("\n\n")) !== -1) {
      const chunk = buf.slice(0, at);
      buf = buf.slice(at + 2);
      let event = "message";
      const data = [];
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trim());
      }
      if (!data.length) continue;
      try {
        yield { event, data: JSON.parse(data.join("\n")) };
      } catch {
        /* 壞的一格跳過 */
      }
    }
  }
}

/**
 * hooks:
 *   payload(shot) → /api/gen 的 body（positive 以外的：loras、ckpt、rating、workflowId、width、height）
 *   update(shot)  shot 的狀態變了
 *   idle()        佇列清空了（無限抽用它接下一輪）
 *   soon()        最後一張已經進了 ComfyUI、後面沒有排著的：無限抽可以趁現在先排下一輪（排進來的會提早送）
 *   origin        "mochi"／"fuse"：哪一頁送的（頂欄的生圖進度用，見 gen-status.js）
 */
export function createGenerator(hooks) {
  const queue = [];
  // 手上的工作（runOne 的那一筆）：平常一張；連續生圖時上一張還在畫，下一張已經送進 ComfyUI 排在後面，是兩張。
  const active = new Set();
  let running = false;
  // pump 跑著、手上那張已經進了 ComfyUI 時，後來才排進來的（無限抽下一輪抽好了）也要能提早送：enqueue 叫它。
  let kickAhead = null;
  // 按了停：等網路回來的那張也不等了（pump 的 waitOnline）。
  let halted = false;
  // 連續失敗幾張。放在 pump 外面：一次 1、2 張的無限抽每輪都是新的 pump，放裡面永遠數不到三張（enqueue 的 auto）。
  let fails = 0;
  // 手上兩張（正在畫的、提早送的）可能同時在等網路：開始等、等到了各只說一次。
  let netWaits = 0;
  // back：真的等到網路回來了；按停、拿掉而不等的是 false，不要說「網路回來了」。
  const netWaiting = (on, back = true) => {
    netWaits += on ? 1 : -1;
    if (netWaits === (on ? 1 : 0)) hooks.waiting?.(on, back);
  };
  // 底模不在、伺服器換了一顆：同一顆只說一次。
  const swappedSaid = new Set();

  async function runOne(shot, run = {}) {
    // 每接一次一個新的 AbortController：看門狗、斷線砍掉的是那一條連線，接回去要用新的。
    // 按停（cancelOne／stop）砍的是 run.ctrl，也就是當下那一條。
    let ctrl = new AbortController();
    // reserved：這次送印自己取的編號（同一張重送沿用，伺服器認得就接回同一個工作，不會畫兩次）。
    if (!shot.job && !shot._reserved) shot._reserved = newJobId();
    // 一張一筆：連續生圖時下一張會提早送（pump 的 launch），同時可能有兩張在手上，按停要找得到各自那一條。
    Object.assign(run, { shot, ctrl, promptId: shot.promptId || null, job: shot.job || null, reserved: shot._reserved || null });
    active.add(run);
    shot.status = "running";
    shot.progress = shot.progress || 0;
    shot.note = shot.job ? "接回剛才那張…" : "排隊中";
    hooks.update(shot);
    let watchdog = 0;
    let stalled = false;
    const kick = () => {
      clearTimeout(watchdog);
      const mine = ctrl;
      watchdog = setTimeout(() => {
        stalled = true;
        mine.abort();
      }, IDLE_MS);
    };
    const wait = (ms) =>
      new Promise((resolve) => {
        const t = setTimeout(resolve, ms);
        ctrl.signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
      });
    const finish = (data) => {
      shot.status = "done";
      shot.image = data.image;
      shot.preview = null;
      shot.progress = 1;
      shot.note = "";
      shot.result = data;
      if (data.seed !== undefined && data.seed !== null) shot.seed = data.seed;
      // 自訂工作流的底模可以是工作流自己那顆（對照設「不改」）：記真的印這張的那顆（伺服器從送出去的圖讀的），
      // 不然收藏、「照這張再印」帶的是頂欄當時選的、沒參與這張圖的底模。預設工作流送的就是頂欄那顆，不動。
      // 內建工作流：原本那顆已經不在、伺服器換了別顆畫的，也記真的那顆，說一聲。
      const swapped = !shot.workflowId && data.ckpt && shot.ckpt && ckptFile(shot.ckpt) !== ckptFile(data.ckpt) ? shot.ckpt : "";
      if ((shot.workflowId || swapped) && data.ckpt) shot.ckpt = data.ckpt;
      if (swapped && !swappedSaid.has(swapped)) {
        swappedSaid.add(swapped);
        hooks.ckptSwapped?.(swapped, data.ckpt);
      }
      // 尺寸也一樣：工作流設「不改」寬高時，伺服器回的是工作流自己的那組（server.py 的 workflow_literal）。
      if (shot.workflowId && data.width > 0 && data.height > 0 && !shot.hires) Object.assign(shot, { width: data.width, height: data.height });
      hooks.update(shot);
    };
    // 伺服器重開過：先問出圖日誌，再問 ComfyUI 本身（/api/gen/recover）。還在畫就隔幾秒再問，畫完就拿成品。
    // 以前直接報「找不到這張」記成失敗，ComfyUI 照樣畫完，成品就丟了。
    const recover = async () => {
      clearTimeout(watchdog);
      const until = Date.now() + RECOVER_MS;
      while (Date.now() < until && shot.status !== "cancelled" && !ctrl.signal.aborted) {
        let r = null;
        // 每問一次最多等 20 秒（伺服器那邊問 ComfyUI 各 8 秒）：手機換網路、Tailscale 半斷時，
        // 這一問可能永遠不回來，佇列就卡在這張、後面的都不動。問不到（斷線、逾時）隔幾秒再問；
        // 伺服器明確回錯（舊版沒有這條路）才放棄。
        const ask = new AbortController();
        const giveUp = () => ask.abort();
        ctrl.signal.addEventListener("abort", giveUp, { once: true });
        const timer = setTimeout(giveUp, 20_000);
        let lost = false;
        try {
          const q = `job=${encodeURIComponent(run.job || "")}&prompt_id=${encodeURIComponent(run.promptId || "")}`;
          r = await fetch(`/api/gen/recover?${q}`, { signal: ask.signal }).then((x) => (x.ok ? x.json() : null));
        } catch {
          r = null;
          lost = true;
        } finally {
          clearTimeout(timer);
          ctrl.signal.removeEventListener("abort", giveUp);
        }
        if (lost && !ctrl.signal.aborted && shot.status !== "cancelled") {
          shot.note = "伺服器重開過，連不上它，等一下再問…";
          hooks.update(shot);
          await wait(3000);
          continue;
        }
        const st = r && r.state;
        if (st === "done" && r.image) {
          finish(r);
          return true;
        }
        if (st === "failed") throw new GenError(r.error || "Comfy 報錯");
        if (st !== "pending" && st !== "unknown") return false;
        shot.note = st === "pending" ? "伺服器重開過：ComfyUI 還在畫這張，等它畫完…" : "伺服器重開過，問 ComfyUI 這張怎麼了…";
        hooks.update(shot);
        await wait(3000);
      }
      return false;
    };
    // 收過幾則（預覽不算，伺服器那邊也不記）：接回去時只補後面的，進度條不會先跳回 0 再衝回來。
    // 重新整理之後接回來的從 0 開始，整段重播才拿得回進度和說明。
    let seen = 0;
    let slot = null; // 一直開著的位子；null＝滿了，這一次看完就放掉
    let peek = 0;
    let resting = false;
    const open = () =>
      run.job
        ? fetch(`/api/gen/attach?job=${encodeURIComponent(run.job)}&since=${seen}`, { headers: { Accept: "text/event-stream" }, signal: ctrl.signal })
        : fetch("/api/gen", {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "text/event-stream", "X-Gen-Resume": "1" },
            body: JSON.stringify({ ...hooks.payload(shot), origin: hooks.origin, positive: escapeForComfy(shot.positive), seed: shot.seed, job: run.reserved }),
            signal: ctrl.signal,
          });
    try {
      for (let attempt = 0; ; attempt++) {
        if (ctrl.signal.aborted) {
          ctrl = new AbortController();
          run.ctrl = ctrl;
        }
        stalled = resting = false;
        slot ||= await streamSlot();
        // 看一眼就放掉（沒有位子時）：已經進了 ComfyUI、伺服器認得它了才放，收到的進度下次從後面接。
        const glance = () => {
          if (slot || peek || !run.job || !run.inComfy) return;
          const mine = ctrl;
          peek = setTimeout(() => {
            resting = true;
            mine.abort();
          }, PEEK_MS);
        };
        kick();
        try {
          const res = await open();
          if (!res.ok) {
            // 接回時伺服器說找不到：多半是伺服器重開過（工作只存在記憶體裡）。問一下這張後來怎麼了。
            if (res.status === 404 && run.job) {
              const got = await recover();
              if (got) return true;
            }
            // 接回時碰到暫時的錯（503 忙線、502／504 中間的代理沒接上、429 太多請求）：伺服器那邊的那張還在，
            // 跟連線斷了一樣隔一下再接，不算印壞（2026-11-20 第六輪檢查：接回碰到一次 503，那張就直接變失敗）。
            if (run.job && [408, 429, 502, 503, 504].includes(res.status)) {
              const err = await errorOf(res);
              throw new Error(err.message);
            }
            throw await errorOf(res);
          }
          const job = res.headers.get("X-Gen-Job");
          if (job && job !== shot.job) {
            shot.job = job;
            run.job = job;
            hooks.update(shot);
          }
          glance();
          for await (const { event, data } of sseEvents(res, kick)) {
            if (event !== "preview") seen++;
            if (data && data.prompt_id && data.prompt_id !== shot.promptId) {
              run.promptId = data.prompt_id;
              // 存起來（store.js、fuse.js 的存檔）：伺服器重開之後還能拿它去問 ComfyUI 這張畫完了沒。
              shot.promptId = data.prompt_id;
            }
            // 進了 ComfyUI 的佇列（拿到 prompt_id）：pump 可以把下一張先送過去排在後面。
            if (run.promptId && !run.inComfy) {
              run.inComfy = true;
              run.onComfy?.();
            }
            glance();
            if (event === "queued") {
              shot.note = "排隊中";
            } else if (event === "progress") {
              const max = data.max || 25;
              const value = data.value || 0;
              shot.progress = Math.min(1, value / max);
              shot.note = `繪製 ${value}/${max}`;
              // 速度、剩多久（照 obscura）：最近八步的平均。換了一段（Hires 第二段、步數變回小的）重新算。
              // 只放在記憶體裡（_steps、its、eta 不進存檔）。
              const now = performance.now();
              const steps = (shot._steps ||= []);
              if (steps.length && value < steps[steps.length - 1][0]) steps.length = 0;
              steps.push([value, now]);
              if (steps.length > 8) steps.shift();
              const [v0, t0] = steps[0];
              const [v1, t1] = steps[steps.length - 1];
              if (v1 > v0 && t1 > t0) {
                const perStep = (t1 - t0) / 1000 / (v1 - v0);
                shot.its = 1 / perStep;
                shot.eta = perStep * Math.max(0, max - value);
              } else if (!steps.length || value <= 1) shot.its = shot.eta = null;
            } else if (event === "preview" && data.image) {
              shot.preview = data.image;
              shot.note = shot.note || "預覽中";
            } else if (event === "done") {
              finish(data);
              return true;
            } else if (event === "error") {
              throw new GenError(data.error || "Comfy 報錯");
            }
            hooks.update(shot);
          }
          throw new Error("連線中途斷了");
        } catch (err) {
          clearTimeout(peek);
          peek = 0;
          if (resting && !(err instanceof GenError) && shot.status !== "cancelled") {
            clearTimeout(watchdog);
            run.ctrl = ctrl = new AbortController();
            await wait(REST_MS);
            if (shot.status === "cancelled") throw err;
            attempt = -1;
            continue;
          }
          // 連線斷了，或連線沒有回應（伺服器每 5 秒有心跳，收不到東西是這條連線卡住了，不是 Comfy 沒在畫）：
          // 伺服器那邊還留著這張，換一條連線接回去。畫好了的話，接回去就拿到成品。
          if (err instanceof GenError || shot.status === "cancelled" || !run.job) throw err;
          if (attempt >= REATTACH_WAITS.length) {
            // 接了六次（約 23 秒）都不行：主機真的連不到就等網路回來再接（畫好的伺服器留 30 分鐘）。
            // 主機本來就通、只是接不上，才算失敗。等的時候按停要馬上放手，所以用一個還沒砍掉的 ctrl。
            if (ctrl.signal.aborted) run.ctrl = ctrl = new AbortController();
            clearTimeout(watchdog);
            shot.note = "連不到主機，網路回來就接回這張";
            hooks.update(shot);
            const waited = await waitOnline(() => shot.status !== "cancelled", netWaiting, ctrl.signal);
            if (!waited || shot.status === "cancelled") throw err;
            attempt = -1;
            continue;
          }
          shot.note = stalled ? "連線沒有回應，重新接上…" : "連線斷了，重新接上…";
          hooks.update(shot);
          await wait(REATTACH_WAITS[attempt]);
          if (shot.status === "cancelled") throw err;
        }
      }
    } catch (err) {
      shot.preview = null;
      if (shot.status === "cancelled") {
        hooks.update(shot);
        return false;
      }
      if (leaving && !(err instanceof GenError)) return false;
      // 伺服器說這張已經被取消（別的分頁、別的裝置按了停，或從 ComfyUI 那邊刪掉）：跟自己按停一樣算取消，
      // 不算印壞（以前會變成「印壞了：已取消」留在牆上，也算進連續失敗三張）。
      if (err instanceof GenError && (err.message === "已取消" || err.code === "cancelled")) {
        shot.status = "cancelled";
        shot.note = "取消了";
        hooks.update(shot);
        return false;
      }
      // 伺服器說 ComfyUI 連不上（503、沒有別的代號）：這張還沒送出去，不算壞。排回去等 ComfyUI 開好（pump 的 "comfy"）。
      // 以前算一張失敗：ComfyUI 重開那 30～60 秒連續失敗三張，無限抽就停了。
      if (err instanceof GenError && err.status === 503 && !err.code && !run.job) {
        shot.status = "queued";
        shot.note = "ComfyUI 連不上，等它開好就接著印";
        hooks.update(shot);
        return "comfy";
      }
      // 不是伺服器報錯：是連線的問題（斷了、卡住、連不到主機），重接也接不回。
      // 不送取消：伺服器那邊的那張可能好好的、甚至已經畫好；沒人接的工作伺服器過一陣子自己會收。
      shot.netFail = !(err instanceof GenError);
      if (shot.netFail && !run.job) {
        // 還沒送到伺服器（連不到主機）：這張不算壞，排回去等網路回來（pump 的 "net"）。
        shot.status = "queued";
        shot.note = "連不到主機，網路回來就接著印";
        hooks.update(shot);
        return "net";
      }
      shot.status = "failed";
      shot.note = err instanceof GenError
        ? netFailText(err)
        : stalled
          ? `連線超過 ${IDLE_MS / 1000} 秒沒有回應，接不回這張`
          : "連線斷了，重試幾次都接不回去";
      hooks.update(shot);
      return false;
    } finally {
      clearTimeout(watchdog);
      clearTimeout(peek);
      slot?.();
      active.delete(run);
    }
  }

  /**
   * 送一張出去（runOne），回傳 { shot, run, done }。run.onComfy 在這張進了 ComfyUI 佇列時叫。
   * 連續生圖：上一張一進 ComfyUI，就把下一張先送過去排在它後面（ahead）。以前要等上一張整個結束（SSE 收尾）
   * 才開始組下一張、送出去，中間那段（伺服器組圖、問底模清單、送 /prompt）顯示卡是閒著的（2026-11-26 Grok 審查）。
   * 只提早一張：排在 ComfyUI 裡的越多，按停要刪的越多、換設定也越晚生效。
   */
  function launch(shot) {
    const run = {};
    return { shot, run, done: runOne(shot, run) };
  }

  async function pump() {
    if (running) return;
    running = true;
    halted = false;
    let quickNet = 0;
    // 提早送出去的下一張（launch 的回傳）。
    let ahead = null;
    const sendAhead = () => {
      if (ahead || halted) return;
      while (queue.length && queue[0].status === "cancelled") queue.shift();
      // 佇列空了：問一下要不要接下一輪（無限抽），有排進來就照樣提早送。
      if (!queue.length) hooks.soon?.();
      if (!queue.length || queue[0].job) return; // 要接回的那張（重新整理前畫到一半）不提早，照原本的順序接
      ahead = launch(queue.shift());
    };
    let cur = null;
    kickAhead = () => cur?.run.inComfy && sendAhead();
    while (queue.length || ahead) {
      if (ahead) {
        cur = ahead;
        ahead = null;
      } else {
        const next = queue.shift();
        if (next.status === "cancelled") continue;
        cur = launch(next);
      }
      const shot = cur.shot;
      // 這張已經在 ComfyUI 裡（提早送的那張常常是）：下一張現在就送；不然等它進去再送。
      if (cur.run.inComfy) sendAhead();
      else cur.run.onComfy = sendAhead;
      const ok = await cur.done;
      cur.run.onComfy = null;
      cur = null;
      if (ok === "net") {
        // 連不到主機：這張排回最前面，等網路回來再送（從 Mac 走 Tailscale 斷一下、伺服器重開）。
        // 以前只有「後面還排著」才等：一次 1 張、無限抽時佇列是空的，直接進下一輪，
        // 斷網幾秒就刷出幾十張「連不到主機」，把印好的成品擠出牆外。
        queue.unshift(shot);
        const waited = await waitOnline(() => !halted && queue[0] === shot, netWaiting);
        if (halted || queue[0] !== shot) continue;
        if (waited) quickNet = 0;
        else if (++quickNet >= NET_RETRY_MAX) {
          // 主機看起來是通的，送出去卻一直失敗：不要空轉，停下來說清楚。
          for (const s of queue.splice(0)) {
            s.status = s === shot ? "failed" : "cancelled";
            s.note = s === shot ? netFailText(new TypeError("Failed to fetch")) : "連不到主機，停下來了";
            hooks.update(s);
          }
          hooks.stopped && hooks.stopped("一直送不出去，停下來了：" + netFailText(new TypeError("Failed to fetch")));
          break;
        } else await new Promise((r) => setTimeout(r, NET_RETRY_GAP));
        continue;
      }
      if (ok === "comfy") {
        // ComfyUI 沒開、重開到一半：這張排回最前面，等燈號回綠（/api/ping 說 ComfyUI 好了）再送。按停就不等了。
        queue.unshift(shot);
        await waitComfy(() => !halted && queue[0] === shot, hooks.comfyWaiting);
        continue;
      }
      quickNet = 0;
      fails = ok ? 0 : shot.status === "failed" ? fails + 1 : fails;
      if (fails >= 3) {
        for (const s of queue.splice(0)) {
          s.status = "cancelled";
          s.note = "連續失敗三張，停下來了";
          hooks.update(s);
        }
        // 已經提早送出去的那張也收掉（ComfyUI 佇列裡的刪掉）。
        if (ahead) {
          cancelRun(ahead.run, "連續失敗三張，停下來了");
          await ahead.done;
          ahead = null;
        }
        hooks.stopped && hooks.stopped("連續失敗三張，停下來了：" + (shot.note || ""));
        break;
      }
    }
    running = false;
    kickAhead = null;
    hooks.idle && hooks.idle();
  }

  /** 收掉手上的一張：標成取消、伺服器那邊的工作一起收（排在 ComfyUI 佇列裡的會被刪掉）、這邊的連線砍掉。 */
  function cancelRun(run, note = "取消了") {
    run.shot.status = "cancelled";
    run.shot.note = note;
    cancelJob(run.job || run.reserved, run.promptId);
    run.ctrl.abort();
  }

  function interrupt(promptId) {
    // 沒有 prompt_id 就不送：空的 {} 在伺服器那邊是 ComfyUI 的全域中斷，會把別的分頁、別人正在畫的圖一起砍掉。
    // 還沒拿到編號就按停的那張，本地 abort 就夠了：斷線後伺服器那邊的工作過了寬限自己會收。
    if (!promptId) return;
    fetch("/api/interrupt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt_id: promptId }),
    }).catch(() => {});
  }

  /** 明確的停：伺服器那邊的工作一起收掉（排隊中的從 Comfy 佇列刪掉）。找不到工作就退回只砍 prompt。 */
  function cancelJob(job, promptId) {
    if (!job) return interrupt(promptId);
    fetch("/api/gen/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ job }),
    })
      .then(async (r) => {
        if (!r.ok) return interrupt(promptId);
        // 伺服器那邊沒有這個工作（還沒建起來，或伺服器重開過）：它記下編號擋掉晚到的送印；
        // 手上有 prompt_id 的話 ComfyUI 那邊可能還在畫，一起砍。
        const j = await r.json().catch(() => ({}));
        if (j.early) interrupt(promptId);
      })
      .catch(() => interrupt(promptId));
  }

  return {
    /** 停一個不在這一頁手上的工作（別的分頁開的 Hires）：只有伺服器的工作編號、ComfyUI 的 prompt_id。 */
    cancelRemote(job, promptId) {
      if (job || promptId) cancelJob(job, promptId);
    },
    /**
     * 排進來。重印、再試一次：新的工作（新的編號）。reserved：重新整理前就排著、還沒送出去的那張，
     * 沿用存檔裡的編號 —— 手機走 http 沒有 Web Locks，兩個分頁都會接著印，同一個編號伺服器只畫一次。
     * auto：無限抽自己接的那幾輪。上一輪的失敗接著數，連續三張才停得下來；其他的都重新數。
     */
    enqueue(shot, { reserved = null, auto = false } = {}) {
      if (!auto && !running) fails = 0;
      // 按過停、上一次的等待還沒醒就又排進來的：這張是新的，不算按過停。
      halted = false;
      // 編號排進來就取好（不是送出去才取）：存檔才存得到，重新整理之後用同一個。
      Object.assign(shot, { job: null, live: false, _savedJob: null, _reserved: reserved || newJobId(), promptId: null, progress: 0, preview: null, result: null, netFail: false });
      shot.status = "queued";
      shot.note = "等前面的印完";
      shot.owner = hooks.owner || null;
      queue.push(shot);
      hooks.update(shot);
      if (running) kickAhead?.();
      pump();
    },
    /** 重新整理之前畫到一半的那張（shot.job 還在）：排到最前面，用 attach 接回去。 */
    resume(shot) {
      if (!shot.job) return;
      shot.status = "queued";
      shot.note = "接回剛才那張…";
      shot.owner = hooks.owner || null;
      queue.unshift(shot);
      hooks.update(shot);
      pump();
    },
    /** 成品牆裁掉的：還在排隊的就拿出來，不要替看不到的牌耗 ComfyUI。正在畫的那張照畫完。 */
    drop(ids) {
      for (let i = queue.length - 1; i >= 0; i--) if (ids.has(queue[i].id)) queue.splice(i, 1);
    },
    /** 這張在不在這邊的印表機裡："current"（正在送、正在畫）、"queued"（還沒送出去）、null（不在）。 */
    holds(shot) {
      for (const run of active) if (run.shot === shot) return "current";
      return queue.includes(shot) ? "queued" : null;
    },
    /** 只停這一張：還在排隊就拿出來，正在畫就砍（帶 prompt_id）。 */
    cancelOne(shot) {
      const at = queue.indexOf(shot);
      if (at >= 0) queue.splice(at, 1);
      shot.status = "cancelled";
      shot.note = "取消了";
      const run = [...active].find((r) => r.shot === shot);
      if (run) cancelRun(run);
      else hooks.update(shot);
    },
    /** 停：正在畫的那張也一起砍（帶 prompt_id），排隊的全部取消。 */
    stop() {
      halted = true;
      for (const s of queue.splice(0)) {
        s.status = "cancelled";
        s.note = "取消了";
        hooks.update(s);
      }
      for (const run of active) cancelRun(run);
    },
    get busy() {
      return running || queue.length > 0;
    },
    get pending() {
      return queue.length + active.size;
    },
  };
}

/**
 * 出圖日誌的註記（server.py 的 /api/genlog/mark）：成品牆、晾紙繩上單張撤下的記成 "discard"，
 * 按復原送 null 蓋掉。牌的戰績、模型成績單拿它當「這張不要」。整面清空不算（那是整理，不是嫌棄）。
 * 送不出去就算了：只是統計少一筆。
 */
// 同一張的標記排隊送：撤下（discard）還在路上就按「復原」（null），以前兩個一起送，伺服器先收到復原、
// 後收到撤下，日誌最後寫成撤下（2026-11-20 第六輪檢查）。前一個回來（成功失敗都算）才送下一個。
const markChains = new Map();
export function markGenLog(job, mark) {
  if (!job) return;
  const send = () => fetch("/api/genlog/mark", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: job, mark }) }).catch(() => {});
  const prev = markChains.get(job);
  const next = prev ? prev.then(send) : send();
  markChains.set(job, next);
  next.finally(() => {
    if (markChains.get(job) === next) markChains.delete(job);
  });
  return next;
}

/**
 * 成品在畫面上顯示用的網址：跟伺服器要 webp 小檔（約原圖的 1/12，走 Tailscale 時差很多）。
 * 「開原圖」照舊用原本的網址拿 PNG；印製中的預覽幀（data: URL）不動。
 */
export function viewSrc(src) {
  if (!src || !src.startsWith("/api/image?") || /[?&]fmt=/.test(src)) return src;
  return src + "&fmt=webp";
}

/**
 * 分頁不在前面的時候，標題列顯示出圖進度（「40% · 疊印台」），印好或印壞也在標題上說一聲；
 * 切回這個分頁就恢復原本的標題。生圖一張十幾秒，人通常會先去別的分頁。
 */
export function tabTitle(base = document.title) {
  // 標題＋小圖示的進度環都交給 web/tab-progress.js（排字匣同一份）。
  const tab = tabProgress({ base });
  return {
    shot(shot, pending = 0) {
      if (shot.status === "running") tab.run(shot.progress || 0, pending > 1 ? `（還有 ${pending - 1} 張）` : "");
      else if (shot.status === "done") {
        if (pending <= 1) tab.done("印好了");
      } else if (shot.status === "failed") tab.fail("印壞了");
      else if (shot.status === "cancelled") tab.clear();
    },
  };
}

/**
 * 連線狀態："ok" 可以出圖；"comfy" 伺服器在但 ComfyUI 沒開；"net" 連這台伺服器都到不了
 * （Mac 走 Tailscale 斷線、手機換網路）。後兩種要做的事完全不同，畫面上要分開講。
 */
export async function linkState() {
  let r;
  try {
    r = await fetch("/api/ping", { cache: "no-store", signal: AbortSignal.timeout(10000) });
  } catch {
    return "net";
  }
  try {
    if (!r.ok) return "comfy";
    const j = await r.json();
    const idle = Number(j.streamIdleMs);
    if (Number.isFinite(idle) && idle > 0) IDLE_MS = Math.min(IDLE_MAX, Math.max(IDLE_MIN, idle));
    // 實驗功能「內建生圖引擎」開著時 ping 才帶 engine（engine_host.py）；關著時是 null，燈號照舊
    LINK_ENGINE = j.engine && typeof j.engine === "object" ? j.engine : null;
    return j.ok ? "ok" : "comfy";
  } catch {
    return "comfy";
  }
}

/**
 * 送出去就失敗的那種（還沒拿到工作編號）：瀏覽器給的是英文的「Failed to fetch」
 * （iPhone 是「Load failed」），使用者看不懂。連線層的錯誤換成白話；伺服器自己講的錯照原樣。
 */
function netFailText(err) {
  const msg = String(err && err.message ? err.message : err);
  // 只認瀏覽器的連線錯誤字樣：程式自己的 TypeError（bug）照原樣，才查得到。
  if (/failed to fetch|load failed|networkerror|network request failed/i.test(msg)) return "連不到主機：網路斷了，或伺服器沒開";
  return msg;
}

export const LINK_LABEL = { ok: "Comfy 已連", comfy: "Comfy 未連", net: "連不到主機" };

let LINK_ENGINE = null;
/** 最近一次 ping 帶的內建引擎狀態（{state, active, …}）；實驗開關關著是 null。 */
export function linkEngine() {
  return LINK_ENGINE;
}

/** 底模的檔名（不看資料夾、大小寫）：比對伺服器是不是換了別顆畫。 */
const ckptFile = (name) => String(name || "").replace(/^unet:/i, "").split(/[\\/]/).pop().toLowerCase();

/** 連不到主機時等網路回來（每 4 秒或 online 事件再探）；still() 回 false、signal 被砍就不等了。回傳有沒有真的等過。 */
async function waitOnline(still, onWait, signal = null) {
  let said = false;
  const cut = signal && new Promise((resolve) => signal.addEventListener("abort", () => resolve("cut"), { once: true }));
  while (still()) {
    const st = await (cut ? Promise.race([linkState(), cut]) : linkState());
    if (st !== "net") break;
    if (!said && onWait) onWait(true);
    said = true;
    await new Promise((resolve) => {
      const t = setTimeout(done, 4000);
      function done() {
        clearTimeout(t);
        window.removeEventListener("online", done);
        resolve();
      }
      cut?.then(done);
      window.addEventListener("online", done);
    });
  }
  if (said && onWait) onWait(false, still());
  return said;
}

/** 等 ComfyUI 開好（/api/ping 回 ok）。still() 不成立（按了停、這張被拿掉）就不等了。onWait(true／false)：開始等、等到了。 */
async function waitComfy(still, onWait) {
  let said = false;
  while (still()) {
    const st = await linkState();
    if (st === "ok") break;
    if (!said && onWait) onWait(true);
    said = true;
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }
  if (said && onWait) onWait(false);
  return said;
}

export async function comfyOnline() {
  return (await linkState()) === "ok";
}

/**
 * 狀態燈的輪詢：正常 15 秒一次、斷著 6 秒一次；網路回來、分頁回到前面時馬上再探。
 * onState(state) 每次探完都會叫。
 */
export function watchLink(onState) {
  let timer = 0;
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    clearTimeout(timer);
    const st = await linkState();
    busy = false;
    onState(st);
    timer = setTimeout(run, st === "ok" ? 15000 : 6000);
  };
  window.addEventListener("online", run);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) run();
  });
  run();
}
