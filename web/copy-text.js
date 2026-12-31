/**
 * 複製一段文字。https 走 navigator.clipboard；
 * 手機用 Tailscale 的 http 沒有 clipboard，改成暫時的文字框再 execCommand("copy")。
 * 成功回 true，兩條路都失敗回 false（叫的人自己決定怎麼告訴使用者）。
 */
function notifyCopied() {
  try {
    if (typeof globalThis.dispatchEvent === "function" && typeof CustomEvent === "function") {
      globalThis.dispatchEvent(new CustomEvent("mochi:copied"));
    }
  } catch {}
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    notifyCopied();
    return true;
  } catch {
    let area = null;
    try {
      area = document.createElement("textarea");
      area.className = "sr-only";
      area.readOnly = true;
      area.value = text;
      document.body.append(area);
      area.select();
      const ok = !!document.execCommand("copy");
      if (ok) notifyCopied();
      return ok;
    } catch {
      return false;
    } finally {
      area?.remove();
    }
  }
}
