# -*- coding: utf-8 -*-
"""生成应用图标（build/icon.png 与 build/icon.ico），不依赖任何外部素材。

用法：python scripts/make-icon.py
依赖：Pillow（pip install pillow）
"""
from __future__ import annotations

import os
import sys

# 部分环境（如 GitHub Actions 的 Windows runner）默认控制台编码不是 UTF-8，
# 直接打印中文会抛 UnicodeEncodeError；这里统一改为 UTF-8 并对无法编码的字符兜底。
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "build")
SIZE = 512
ICO_SIZES = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]


def lerp(a: int, b: int, t: float) -> int:
    return int(round(a + (b - a) * t))


def make_background() -> Image.Image:
    """红橙渐变圆角方形背景（左上偏橙、右下偏红）。"""
    c1 = (255, 122, 69)
    c2 = (224, 53, 43)
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    px = img.load()
    for y in range(SIZE):
        for x in range(SIZE):
            t = (x + y) / (2.0 * (SIZE - 1))
            px[x, y] = (lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t), 255)
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, SIZE - 1, SIZE - 1), radius=118, fill=255)
    img.putalpha(mask)
    return img


def make_foreground() -> Image.Image:
    """白色音符 + 三条列表横线。"""
    layer = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    white = (255, 255, 255, 255)
    # 三条列表横线
    for y in (196, 256, 316):
        d.rounded_rectangle((92, y, 232, y + 26), radius=13, fill=white)
    # 双八分音符：符头、符干、符尾横梁
    d.ellipse((268, 326, 352, 388), fill=white)
    d.ellipse((382, 296, 466, 358), fill=white)
    d.rectangle((338, 168, 350, 360), fill=white)
    d.rectangle((452, 138, 464, 330), fill=white)
    d.polygon([(338, 168), (464, 136), (464, 178), (338, 210)], fill=white)
    return layer


def main() -> int:
    os.makedirs(OUT_DIR, exist_ok=True)
    img = make_background()
    img.alpha_composite(make_foreground())
    png_path = os.path.join(OUT_DIR, "icon.png")
    ico_path = os.path.join(OUT_DIR, "icon.ico")
    img.save(png_path, "PNG")
    img.save(ico_path, "ICO", sizes=ICO_SIZES)
    print("[make-icon] 已生成:", png_path, "与", ico_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
