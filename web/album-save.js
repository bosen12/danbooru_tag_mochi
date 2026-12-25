/**
 * 收進作品冊（album.html）：一張成品（墨池的成品、疊印台的作品）存到伺服器（recipes.py），
 * 圖從 ComfyUI 的輸出複製一份到 data/recipes/files —— 之後 ComfyUI 那邊把原圖刪了，作品冊裡那張還在。
 * 成品上記著 albumId，按鈕就顯示「已收藏」。
 */
import { el, toast, friendlyError } from "./ui.js";
import { refuse, reducedMotion, DUR, CURVE, css } from "./motion.js";
import { english } from "./i18n.js";

/** 這張收得了嗎：印好了、圖是 ComfyUI 輸出的那一張。 */
export function canSave(item) {
  return !!item && item.status === "done" && typeof item.image === "string" && item.image.includes("/api/image?");
}

function imageRef(src) {
  const u = new URL(src, location.href);
  // h＝內容指紋：伺服器拿到的圖要跟畫面上這張一樣才收（檔名可能已經被別張圖用掉）。
  return { filename: u.searchParams.get("filename") || "", subfolder: u.searchParams.get("subfolder") || "", type: u.searchParams.get("type") || "output", h: u.searchParams.get("h") || "" };
}

async function call(url, method, body) {
  const r = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  // 帶著 HTTP 狀態：呼叫的人要分得出「已經不在了」（404）和其他錯誤。
  if (!r.ok || !j.ok) throw Object.assign(new Error(j.error || `伺服器回 ${r.status}`), { status: r.status });
  return j;
}

/** 作品的名字：你放的牌（沒有就抽到的前幾張）的中文名。 */
export function workName(item, zh) {
  const tags = (item.mine && item.mine.length ? item.mine : (item.drawn || []).map((d) => d.tag || d)).slice(0, 3);
  return tags.length ? tags.map((tag) => english ? tag : zh(tag)).join(english ? " · " : "・") + ((item.mine || []).length > 3 ? "…" : "") : `seed ${item.seed}`;
}

/**
 * 存進作品冊，回傳伺服器上的那一筆。先記住編號，建立作品或補圖斷線時，下次先查同一筆。
 * 已有圖就完成，只有配方就補圖。只有伺服器明確拒收圖片才清掉空作品。
 */
const saving = new WeakMap();
export async function saveToAlbum(item, name, persist = () => {}) {
  if (saving.has(item)) return saving.get(item);
  const request = storeWork(item, name, persist);
  saving.set(item, request);
  try { return await request; }
  finally { saving.delete(item); }
}

async function storeWork(item, name, persist) {
  const s = item.sampling || {};
  let id = null;
  if (item._albumPending) {
    const response = await fetch(`/api/recipes/${encodeURIComponent(item._albumPending)}`, { cache: "no-store" });
    if (!response.ok && response.status !== 404) throw new Error(`伺服器回 ${response.status}`);
    const had = response.ok ? await response.json() : null;
    if (response.ok && !had?.recipe?.id) throw new Error("暫時無法確認收藏，請再試一次");
    if (had?.recipe?.image?.file) {
      item._albumPending = null;
      return had.recipe;
    }
    if (had?.recipe) id = had.recipe.id;
  }
  if (!id) {
    item._albumPending ||= `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    persist();
    id = (await createRecipe(item, name, s)).id;
  }
  item._albumPending = id;
  try {
    const j = await call(`/api/recipes/${encodeURIComponent(id)}/image`, "POST", imageRef(item.image));
    item._albumPending = null;
    return j.recipe;
  } catch (err) {
    // 回應可能是在寫入後才斷掉。只有明確的無效圖片才清掉空作品。
    if ([400, 409, 410].includes(err.status)) {
      await call(`/api/recipes/${encodeURIComponent(id)}`, "DELETE").then(() => {
        item._albumPending = null;
        persist();
      }, () => {});
    }
    throw new Error(`圖存不下來：${friendlyError(err)}`);
  }
}

async function createRecipe(item, name, s) {
  const { recipe } = await call("/api/recipes", "POST", {
    // 編號自己給、不重複：伺服器照名字轉的編號，中文名常常只剩幾個數字（「1個女性」→ 1），
    // 刪掉之後下一件可能又拿到同一個，舊成品上的「已收藏」就會指到別張。
    id: item._albumPending,
    name,
    positive: item.positive || "",
    seed: item.seed,
    width: (item.hires && item.hires.width) || item.width,
    height: (item.hires && item.hires.height) || item.height,
    checkpoint: item.ckpt || "",
    loras: item.loras || [],
    workflowId: item.workflowId || "",
    steps: s.steps,
    cfg: s.cfg,
    rating: item.rating,
    // 成品實際尺度（送出的姿勢牌最高級）。舊的 heats 不再當抽牌設定。
    shownHeat: ["activity", "tease", "flash", "sex"].includes(item.shownHeat) ? item.shownHeat : null,
    era: item.era || "",
    pinned: item.mine || [],
  });
  return recipe;
}

/** 拿掉一件，回傳伺服器那一筆（圖搬進垃圾夾）。整筆交給 restoreToAlbum 就照原編號放回來。 */
export const removeFromAlbum = (id) => call(`/api/recipes/${encodeURIComponent(id)}`, "DELETE").then((j) => j.recipe);
export const restoreToAlbum = (recipe) => call("/api/recipes", "POST", { ...recipe, restore: true }).then((j) => j.recipe);

/**
 * 成品上的收藏鈕（墨池的成品、疊印台的作品詳情共用）。
 *   persist()：記著 albumId 的那份清單存回去（重新整理之後還是「已收藏」）。
 * 已收藏的再按：先問伺服器那筆還在不在（可能在作品冊刪掉了），不在就重新收一次。
 */
export function favButton(item, { zh, persist, persistPending = persist, className = "btn btn-small btn-ghost" }) {
  const b = el("button", { class: `${className} fav-btn pressable`, type: "button" });
  const open = () => (location.href = `album.html#${encodeURIComponent(item.albumId)}`);
  const paint = () => {
    const on = !!item.albumId;
    b.textContent = on ? "★ 已收藏" : "☆ 收藏";
    b.dataset.on = on ? "true" : "false";
    b.hidden = !on && !canSave(item);
    b.title = on ? "已經在作品冊裡（點一下打開）" : "收進作品冊：存一份圖，ComfyUI 那邊的原圖刪了也還在";
  };
  b._paint = paint;
  b.addEventListener("click", async () => {
    if (b.disabled) return;
    // 從詢問開始就鎖住。502 的空檔連點一次，就會再送一筆新作品。
    b.disabled = true;
    b.setAttribute("aria-busy", "true");
    const unlock = () => {
      b.disabled = false;
      b.removeAttribute("aria-busy");
    };
    try {
      if (item.albumId) {
        // 只有明確 404（作品冊裡那筆已經沒了）才清掉編號重收。5xx、斷線留著星號，避免再存一件一樣的。
        let status = 0;
        try {
          const r = await fetch(`/api/recipes/${encodeURIComponent(item.albumId)}`, { cache: "no-store" });
          status = r.status;
          r.body?.cancel().catch(() => {});
        } catch {
          status = 0;
        }
        if (status !== 404) {
          if (status >= 200 && status < 300) toast("這張已經在作品冊裡", { action: { label: "打開作品冊", run: open } });
          else {
            refuse(b);
            toast("暫時無法確認收藏，請再試一次");
          }
          return;
        }
        item.albumId = null;
        persist();
        paint();
      }
      // 原圖已經被清掉（output 只留最近的圖）：按了也存不到，先說為什麼。
      if (!item._albumPending && (item._goneSrc || item._gone)) {
        toast("原圖已經不在 ComfyUI 的 output 了：收不進作品冊");
        return refuse(b);
      }
      if (!canSave(item)) return refuse(b);
      b.textContent = "收藏中…";
      const rec = await saveToAlbum(item, workName(item, zh), persistPending);
      item.albumId = rec.id;
      persist();
      paint();
      if (!reducedMotion()) b.animate([{ transform: "scale(1)" }, { transform: "scale(1.18)" }, { transform: "scale(1)" }], { duration: DUR.medium, easing: css(CURVE.settle) });
      toast("收進作品冊了", { action: { label: "打開作品冊", run: open } });
    } catch (err) {
      paint();
      refuse(b);
      toast(`收不進去：${friendlyError(err)}`);
    } finally {
      unlock();
    }
  });
  paint();
  return b;
}
