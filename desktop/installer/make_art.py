"""產生安裝檔的兩張圖（NSIS 規定的尺寸、24 位元 BMP）：

    sidebar.bmp  164×314  歡迎頁、完成頁左邊那條
    header.bmp   150×57   其他頁右上角

    python desktop/installer/make_art.py

要 Pillow 和 Noto Serif TC（Windows 11 內建 C:\\Windows\\Fonts\\NotoSerifTC-VF.ttf）。圖進版控，平常不用重跑。
"""
from __future__ import annotations

import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = Path(__file__).resolve().parent
INK = (15, 18, 23)
GOLD = (201, 168, 106)
PAPER = (238, 241, 245)
SERIF = [Path(r"C:\Windows\Fonts\NotoSerifTC-VF.ttf"), Path(r"C:\Windows\Fonts\NotoSerifHK-VF.ttf"), Path(r"C:\Windows\Fonts\mingliu.ttc")]


def font(size: int, weight: int = 600) -> ImageFont.FreeTypeFont:
    for f in SERIF:
        if f.is_file():
            ft = ImageFont.truetype(str(f), size)
            try:
                ft.set_variation_by_axes([weight])
            except Exception:
                pass
            return ft
    raise SystemExit("找不到襯線中文字型（Noto Serif TC）")


def ink_wash(w: int, h: int, seed: int, scale: int = 4) -> Image.Image:
    """墨色底：幾團暈開的淡墨＋細紙紋。先畫大張再縮小，邊緣才柔。"""
    rnd = random.Random(seed)
    W, H = w * scale, h * scale
    img = Image.new("RGB", (W, H), INK)
    glow = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(glow)
    for _ in range(7):
        cx, cy = rnd.uniform(-0.2, 1.2) * W, rnd.uniform(0.1, 1.1) * H
        r = rnd.uniform(0.25, 0.6) * max(W, H)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=rnd.randint(10, 26))
    glow = glow.filter(ImageFilter.GaussianBlur(28 * scale))
    tint = Image.new("RGB", (W, H), (46, 54, 68))
    img = Image.composite(tint, img, glow)
    # 紙紋：很淡的雜點
    noise = Image.effect_noise((W, H), 22).filter(ImageFilter.GaussianBlur(0.6 * scale))
    img = Image.blend(img, Image.merge("RGB", [noise] * 3), 0.035)
    return img.resize((w, h), Image.LANCZOS)


def vertical(draw: ImageDraw.ImageDraw, text: str, x: float, y: float, ft: ImageFont.FreeTypeFont, fill, gap: float = 0.12) -> float:
    """直排：一字一行置中往下排，回傳排完的底。"""
    size = ft.size
    for ch in text:
        l, t, r, b = draw.textbbox((0, 0), ch, font=ft)
        draw.text((x - (r - l) / 2 - l, y - t), ch, font=ft, fill=fill)
        y += size * (1 + gap)
    return y


def sidebar() -> Image.Image:
    w, h, s = 164, 314, 4
    base = ink_wash(w, h, 7).resize((w * s, h * s), Image.LANCZOS)
    d = ImageDraw.Draw(base)
    ft = font(46 * s, 700)
    x = w * s * 0.5
    top = 58 * s
    bottom = vertical(d, "墨池", x, top, ft, PAPER)
    # 金色細線：從字下方往下拉一段，像筆畫收尾
    ly = bottom + 10 * s
    d.line([(x, ly), (x, ly + 54 * s)], fill=GOLD, width=max(1, int(1.2 * s)))
    d.ellipse([x - 2.2 * s, ly + 54 * s - 2.2 * s, x + 2.2 * s, ly + 54 * s + 2.2 * s], fill=GOLD)
    small = ImageFont.truetype(r"C:\Windows\Fonts\segoeui.ttf", 11 * s) if Path(r"C:\Windows\Fonts\segoeui.ttf").is_file() else font(11 * s, 400)
    label = "M O C H I"
    l, t, r, b = d.textbbox((0, 0), label, font=small)
    d.text((x - (r - l) / 2 - l, h * s - 34 * s), label, font=small, fill=(138, 146, 160))
    return base.resize((w, h), Image.LANCZOS)


def header() -> Image.Image:
    w, h, s = 150, 57, 4
    base = ink_wash(w, h, 3).resize((w * s, h * s), Image.LANCZOS)
    d = ImageDraw.Draw(base)
    ft = font(26 * s, 700)
    text = "墨池"
    l, t, r, b = d.textbbox((0, 0), text, font=ft)
    tx = w * s - (r - l) - 16 * s
    ty = (h * s - (b - t)) / 2 - t
    d.text((tx - l, ty), text, font=ft, fill=PAPER)
    gx = tx - 12 * s
    d.line([(gx, h * s * 0.28), (gx, h * s * 0.72)], fill=GOLD, width=max(1, int(1.2 * s)))
    # 左邊淡出成白：NSIS 的頁首底是白的，圖貼在右上角，左緣不要切一刀
    fade = Image.new("L", (w * s, h * s), 0)
    fd = ImageDraw.Draw(fade)
    edge = int(w * s * 0.34)
    for i in range(edge):
        a = int(255 * (1 - math.cos(math.pi * i / edge)) / 2)
        fd.line([(i, 0), (i, h * s)], fill=a)
    fd.rectangle([edge, 0, w * s, h * s], fill=255)
    white = Image.new("RGB", (w * s, h * s), (255, 255, 255))
    base = Image.composite(base, white, fade)
    return base.resize((w, h), Image.LANCZOS)


def main() -> None:
    sidebar().save(HERE / "sidebar.bmp")
    header().save(HERE / "header.bmp")
    print("ok", HERE / "sidebar.bmp", HERE / "header.bmp")


if __name__ == "__main__":
    main()
