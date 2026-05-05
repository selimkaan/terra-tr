#!/usr/bin/env python3
"""
Generate branded placeholder assets for Terra.

Creates:
  - mobile/assets/icon.png (1024x1024)
  - mobile/assets/splash.png (1284x2778)
  - mobile/assets/adaptive-icon.png (1024x1024, foreground layer)

These are placeholder assets with the Terra brand identity (green "T" on dark
background). Replace with final Taro mascot art when available.
"""

import math
import os
from PIL import Image, ImageDraw, ImageFont

# ── Colors (from src/theme/colors.ts) ──────────────────────────────────────
BG = "#0D0D0D"
BG_DARK = "#0A0A0A"
BRAND_GREEN = "#00E676"
BRAND_GREEN_DIM = "#00C853"
BRAND_GREEN_BG = "#003D1A"
GOLD = "#FFD740"
TEXT_SECONDARY = "#707070"

ASSETS_DIR = os.path.join(os.path.dirname(__file__), "..", "mobile", "assets")


def hex_to_rgb(h: str) -> tuple:
    h = h.lstrip("#")
    return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))


def draw_radial_gradient(draw, cx, cy, radius, center_color, edge_color, img):
    """Draw a radial gradient by compositing circles."""
    cr, cg, cb = hex_to_rgb(center_color)
    er, eg, eb = hex_to_rgb(edge_color)
    steps = min(radius, 200)
    for i in range(steps, 0, -1):
        t = i / steps
        r = int(er + (cr - er) * (1 - t))
        g = int(eg + (cg - eg) * (1 - t))
        b = int(eb + (cb - eb) * (1 - t))
        rad = int(radius * t)
        draw.ellipse(
            [cx - rad, cy - rad, cx + rad, cy + rad],
            fill=(r, g, b),
        )


def draw_terra_T(draw, cx, cy, size, color):
    """Draw a stylized 'T' letterform."""
    c = hex_to_rgb(color)
    # Horizontal bar of T
    bar_w = size
    bar_h = size // 5
    draw.rounded_rectangle(
        [cx - bar_w // 2, cy - size // 2,
         cx + bar_w // 2, cy - size // 2 + bar_h],
        radius=bar_h // 3,
        fill=c,
    )
    # Vertical stem of T
    stem_w = size // 4
    stem_h = size - bar_h
    draw.rounded_rectangle(
        [cx - stem_w // 2, cy - size // 2 + bar_h,
         cx + stem_w // 2, cy + size // 2],
        radius=stem_w // 3,
        fill=c,
    )


def draw_base_dot(draw, x, y, radius, color, glow_radius=None):
    """Draw a glowing base dot."""
    c = hex_to_rgb(color)
    if glow_radius:
        glow = (c[0], c[1], c[2], 30)
        # Approximate glow with concentric circles
        for i in range(5, 0, -1):
            r = radius + int(glow_radius * i / 5)
            alpha = max(5, 30 - i * 6)
            draw.ellipse([x - r, y - r, x + r, y + r],
                         fill=(c[0], c[1], c[2], alpha))
    draw.ellipse([x - radius, y - radius, x + radius, y + radius], fill=c)


def generate_icon():
    """1024x1024 app icon: dark gradient bg, green T, subtle base dots."""
    size = 1024
    img = Image.new("RGBA", (size, size), hex_to_rgb(BG_DARK))
    draw = ImageDraw.Draw(img)

    # Radial gradient background
    draw_radial_gradient(draw, size // 2, size // 2, size // 2,
                         BRAND_GREEN_BG, BG_DARK, img)

    # Decorative base dots (subtle, behind the T)
    dots = [
        (280, 300, 18, "#00E676", 40),
        (750, 280, 14, "#FF9100", 30),
        (220, 720, 12, "#039BE5", 25),
        (780, 700, 16, "#E040FB", 35),
        (500, 180, 10, "#FFD740", 20),
        (500, 850, 10, "#E53935", 20),
    ]
    for dx, dy, r, color, glow in dots:
        draw_base_dot(draw, dx, dy, r, color, glow)

    # Corridor lines between some dots
    line_color = (0, 230, 118, 25)  # Green, very faint
    draw.line([(280, 300), (500, 180)], fill=line_color, width=3)
    draw.line([(280, 300), (220, 720)], fill=line_color, width=3)
    draw.line([(750, 280), (780, 700)], fill=line_color, width=3)

    # Main T letterform
    draw_terra_T(draw, size // 2, size // 2, 420, BRAND_GREEN)

    # Subtle outer glow on the T
    # (already looks good from the gradient behind it)

    path = os.path.join(ASSETS_DIR, "icon.png")
    img.save(path, "PNG")
    print(f"  icon.png ({size}x{size})")
    return img


def generate_adaptive_icon():
    """1024x1024 adaptive icon foreground: T on transparent bg."""
    size = 1024
    # Android adaptive icons need the content in the center 66% (safe zone)
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # T in the safe zone (center 66% = ~676px area)
    draw_terra_T(draw, size // 2, size // 2, 340, BRAND_GREEN)

    path = os.path.join(ASSETS_DIR, "adaptive-icon.png")
    img.save(path, "PNG")
    print(f"  adaptive-icon.png ({size}x{size})")


def generate_splash():
    """1284x2778 splash screen: dark bg, centered T + wordmark."""
    w, h = 1284, 2778
    img = Image.new("RGBA", (w, h), hex_to_rgb(BG))
    draw = ImageDraw.Draw(img)

    # Radial glow at center
    draw_radial_gradient(draw, w // 2, h // 2 - 200, 400,
                         BRAND_GREEN_BG, BG, img)

    # Central T
    draw_terra_T(draw, w // 2, h // 2 - 200, 280, BRAND_GREEN)

    # "TERRA" wordmark below
    # Try to use a system font, fall back to default
    wordmark_y = h // 2 + 60
    try:
        font = ImageFont.truetype("/System/Library/Fonts/SFCompact.ttf", 72)
    except (OSError, IOError):
        try:
            font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 72)
        except (OSError, IOError):
            font = ImageFont.load_default()

    text = "TERRA"
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    draw.text(
        (w // 2 - tw // 2, wordmark_y),
        text,
        fill=hex_to_rgb(BRAND_GREEN),
        font=font,
    )

    # Subtitle
    sub_y = wordmark_y + 90
    try:
        sub_font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 32)
    except (OSError, IOError):
        sub_font = ImageFont.load_default()

    sub = "Own your neighborhood."
    bbox = draw.textbbox((0, 0), sub, font=sub_font)
    sw = bbox[2] - bbox[0]
    draw.text(
        (w // 2 - sw // 2, sub_y),
        sub,
        fill=hex_to_rgb(TEXT_SECONDARY),
        font=sub_font,
    )

    path = os.path.join(ASSETS_DIR, "splash.png")
    img.save(path, "PNG")
    print(f"  splash.png ({w}x{h})")


def main():
    os.makedirs(ASSETS_DIR, exist_ok=True)
    print("Generating Terra placeholder assets...")
    generate_icon()
    generate_adaptive_icon()
    generate_splash()
    print("Done! Replace with final Taro art when available.")


if __name__ == "__main__":
    main()
