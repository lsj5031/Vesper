#!/usr/bin/env python3
"""Build the Vesper promo video from real screenshots of the running app.

Every app frame in the video is a real screenshot in `docs/screenshots/`,
captured from the running Vesper SvelteKit app (see `tools/promo/README.md`).
The composer adds newspaper-style title cards, captions and short factual
strips around those real screens. No UI is mocked or redrawn.

Outputs (in docs/media/):
  vesper-promo.mp4         1920x1080, 30 fps, silent, H.264 (yuv420p, faststart)
  vesper-promo.webm        1920x1080, 30 fps, silent, VP9
  vesper-promo-poster.png  1920x1080 poster frame
  vesper-promo.gif         720x405, 8 fps preview (for the README)

Needs: Python with Pillow, and ffmpeg/ffprobe on PATH.

    python tools/promo/build_promo.py
    python tools/promo/build_promo.py --stills   # also write key frames to out/promo/stills/
"""
from __future__ import annotations

import argparse
import math
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent.parent
SHOTS = ROOT / "docs" / "screenshots"
OUT_MEDIA = ROOT / "docs" / "media"
FONT_DIR = Path(__file__).resolve().parent / "fonts"

W, H, FPS = 1920, 1080, 30

# FT Origami-inspired palette used by the app (paper, claret, teal, oxford, ink).
PAPER = (255, 241, 229)
INK = (26, 26, 26)
MUTED = (84, 72, 64)
FAINT = (132, 116, 104)
LINE = (230, 214, 201)
CLARET = (153, 15, 61)
CLARET_SOFT = (250, 226, 232)
TEAL = (13, 118, 128)
TEAL_LIGHT = (86, 190, 196)
TEAL_SOFT = (223, 240, 240)
OXFORD = (15, 84, 153)
DARK = (15, 20, 25)
DARK_PANEL = (26, 33, 40)
DARK_LINE = (52, 63, 72)
DARK_TEXT = (240, 236, 231)
DARK_MUTED = (184, 191, 197)

_fonts: dict[tuple[str, int], ImageFont.FreeTypeFont] = {}


def font(kind: str, size: int) -> ImageFont.FreeTypeFont:
    key = (kind, size)
    if key in _fonts:
        return _fonts[key]
    if kind == "serif":
        path, axes = FONT_DIR / "PlayfairDisplay.ttf", [700]
    elif kind == "serif_black":
        path, axes = FONT_DIR / "PlayfairDisplay.ttf", [900]
    elif kind == "serif_italic":
        path, axes = FONT_DIR / "PlayfairDisplay-Italic.ttf", [500]
    elif kind == "sans":
        path, axes = FONT_DIR / "IBMPlexSans.ttf", [100, 400]
    elif kind == "sans_medium":
        path, axes = FONT_DIR / "IBMPlexSans.ttf", [100, 500]
    elif kind == "sans_semi":
        path, axes = FONT_DIR / "IBMPlexSans.ttf", [100, 600]
    else:
        path, axes = FONT_DIR / "IBMPlexSans.ttf", [100, 400]
    if not path.exists():
        raise SystemExit(f"missing font: {path}")
    f = ImageFont.truetype(str(path), size)
    try:
        f.set_variation_by_axes(axes)
    except Exception:
        pass
    _fonts[key] = f
    return f


def ease_out(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return 1 - (1 - t) ** 3


def ease_in_out(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return 3 * t * t - 2 * t * t * t


def blend(c1, c2, a: float):
    a = max(0.0, min(1.0, a))
    return tuple(int(round(c1[i] + (c2[i] - c1[i]) * a)) for i in range(3))


def draw_text(draw, xy, s, kind, size, fill, anchor="la"):
    draw.text(xy, s, font=font(kind, size), fill=fill, anchor=anchor)


def draw_spaced(draw, xy, s: str, kind: str, size: int, fill, spacing: float = 3.0, anchor="l"):
    f = font(kind, size)
    widths = [draw.textlength(ch, font=f) for ch in s]
    total = sum(widths) + spacing * max(0, len(s) - 1)
    x, y = xy
    if anchor == "m":
        x -= total / 2
    elif anchor == "r":
        x -= total
    for ch, w in zip(s, widths):
        draw.text((x, y), ch, font=f, fill=fill)
        x += w + spacing
    return total


_shot_cache: dict[str, Image.Image] = {}

CROPS = {
    # Tighten the onboarding modal so it reads clearly in a 1080p frame.
    "onboarding-light": (540, 80, 1380, 1120),
    "onboarding-dark": (540, 80, 1380, 1120),
    "shortcuts-dark": (600, 40, 1320, 1160),
    "settings-dark": (600, 40, 1320, 1160),
}


def load_shot(name: str) -> Image.Image:
    if name not in _shot_cache:
        im = Image.open(SHOTS / f"{name}.png").convert("RGB")
        if name in CROPS:
            im = im.crop(CROPS[name])
        _shot_cache[name] = im
    return _shot_cache[name]


def paste_shot(
    canvas: Image.Image,
    name: str,
    box: tuple[int, int, int, int],
    zoom_from: float = 1.0,
    progress: float = 1.0,
    dark: bool = False,
    shadow: bool = True,
    dy: int = 0,
):
    """Place a real screenshot inside `box` (centered), optionally with a slow zoom."""
    src = load_shot(name)
    bw, bh = box[2] - box[0], box[3] - box[1]
    scale = min(bw / src.width, bh / src.height)
    # Slow Ken Burns: start a little wider and settle to `scale`.
    z = zoom_from + (1.0 - zoom_from) * ease_in_out(progress)
    tw, th = max(1, int(src.width * scale * z)), max(1, int(src.height * scale * z))
    resized = src.resize((tw, th), Image.LANCZOS)
    cl, ct = max(0, (tw - bw) // 2), max(0, (th - bh) // 2)
    crop = resized.crop((cl, ct, min(tw, cl + bw), min(th, ct + bh))) if (tw > bw or th > bh) else resized
    x = box[0] + (bw - crop.width) // 2
    y = box[1] + (bh - crop.height) // 2 + dy

    if shadow:
        pad = 70
        sh = Image.new("L", (crop.width + pad * 2, crop.height + pad * 2), 0)
        ImageDraw.Draw(sh).rectangle((pad, pad + 16, pad + crop.width, pad + crop.height + 16), fill=90)
        sh = sh.filter(ImageFilter.GaussianBlur(26))
        canvas.paste((10, 12, 14) if dark else (92, 70, 54), (x - pad, y - pad), sh)

    canvas.paste(crop, (x, y))
    d = ImageDraw.Draw(canvas)
    d.rectangle((x, y, x + crop.width - 1, y + crop.height - 1), outline=DARK_LINE if dark else LINE, width=2)
    return x, y, crop.width, crop.height


def folio(draw, dark=False, left="VESPER", right="WHERE THE DAY SETTLES"):
    fg = DARK_MUTED if dark else MUTED
    ln = DARK_LINE if dark else LINE
    draw.line((100, 56, W - 100, 56), fill=ln, width=2)
    draw_spaced(draw, (100, 26), left, "sans_semi", 17, fg, spacing=3.2)
    draw_spaced(draw, (W - 100, 26), right, "sans_semi", 17, fg, spacing=3.2, anchor="r")


def paper_card_text(draw, x, y, eyebrow, title_lines, body_lines, *, eyebrow_color=CLARET,
                    title_color=INK, body_color=MUTED, rule=True, max_title_size=84,
                    title_gap=26, body_size=30, body_gap=42, alpha=1.0, rise=0):
    """Draw the left-column caption block used on several paper scenes."""
    y = y + rise
    draw_spaced(draw, (x, y), eyebrow.upper(), "sans_semi", 21, blend(PAPER, eyebrow_color, alpha), spacing=3.6)
    y += 46
    size = max_title_size
    for line in title_lines:
        while size > 40 and draw.textlength(line, font=font("serif", size)) > 610:
            size -= 2
    title_font = font("serif", size)
    lh = int(size * 1.08)
    for line in title_lines:
        draw.text((x, y), line, font=title_font, fill=blend(PAPER, title_color, alpha))
        y += lh
    y += 12
    if rule:
        draw.rectangle((x, y, x + 74, y + 4), fill=blend(PAPER, CLARET, alpha))
        y += 34
    for line in body_lines:
        draw.text((x, y), line, font=font("sans_medium", body_size), fill=blend(PAPER, body_color, alpha))
        y += body_gap
    return y


def bg_paper():
    return Image.new("RGB", (W, H), PAPER)


def bg_dark():
    return Image.new("RGB", (W, H), DARK)


# ---- scenes ----------------------------------------------------------------


def scene_intro(t: float, dur: float) -> Image.Image:
    im = bg_paper()
    d = ImageDraw.Draw(im)
    ln = LINE
    d.line((100, 70, W - 100, 70), fill=ln, width=2)
    d.line((100, 1008, W - 100, 1008), fill=ln, width=2)

    a = ease_out(t / 0.8)
    dy = int((1 - a) * 24)
    draw_spaced(d, (W // 2, 292 + dy), "AN OFFLINE-FIRST RSS READER", "sans_semi", 24,
                blend(PAPER, CLARET, a), spacing=5.0, anchor="m")

    # Masthead title
    title_font = font("serif_black", 220)
    tw = d.textlength("Vesper", font=title_font)
    d.text(((W - tw) / 2, 352 + dy), "Vesper", font=title_font, fill=blend(PAPER, INK, a))

    # Claret rule grows
    rw = int(140 * ease_in_out(min(1.0, t / 1.1)))
    d.rectangle((W // 2 - rw // 2, 656, W // 2 + rw // 2, 661), fill=CLARET)

    a2 = ease_out((t - 0.35) / 0.8)
    d.text((W // 2, 700 + int((1 - a2) * 14)), "Where the day settles.",
           font=font("serif_italic", 56), fill=blend(PAPER, MUTED, a2), anchor="ma")

    a3 = ease_out((t - 0.75) / 0.8)
    draw_spaced(d, (W // 2, 842), "READER.LIU.NZ", "sans_semi", 24, blend(PAPER, INK, a3),
                spacing=4.0, anchor="m")
    draw_spaced(d, (W // 2, 888), "FREE AND OPEN SOURCE  ·  MIT", "sans_semi", 19,
                blend(PAPER, MUTED, a3), spacing=3.2, anchor="m")

    # Subtle newspaper column rules
    for x in (470, 1450):
        d.line((x, 780, x, 960), fill=blend(PAPER, LINE, a3), width=1)
    return im


def scene_onboarding(t: float, dur: float) -> Image.Image:
    im = bg_paper()
    d = ImageDraw.Draw(im)
    folio(d)
    a = ease_out(min(1.0, t / 0.8))
    rise = int((1 - a) * 22)
    paper_card_text(
        d, 110, 236, "first open",
        ["Start with", "a feed."],
        ["Pick a starter feed, paste a URL, or", "import OPML. The three panes fill in", "seconds."],
        alpha=ease_out(min(1.0, t / 0.9)), rise=rise, max_title_size=86,
    )
    # Starter feed chips (names from the real onboarding dialog)
    chips = ["HACKER NEWS", "SIMON WILLISON", "CSS-TRICKS", "DARING FIREBALL"]
    cx, cy = 110, 770 + rise
    for i, c in enumerate(chips):
        ca = ease_out(min(1.0, max(0.0, (t - 0.4 - i * 0.1) / 0.5)))
        w = int(d.textlength(c, font=font("sans_semi", 18)) + 64)
        d.rectangle((cx, cy, cx + w, cy + 44), outline=blend(PAPER, TEAL, ca), width=2)
        draw_spaced(d, (cx + 32, cy + 11), c, "sans_semi", 18, blend(PAPER, TEAL, ca), spacing=2.0)
        cx += w + 14
        if cx > 600:
            cx, cy = 110, cy + 58

    prog = min(1.0, t / 4.5)
    bx, by, bw, bh = paste_shot(im, "onboarding-light", (1010, 120, 1830, 1000),
                                zoom_from=1.025, progress=prog, dy=int((1 - a) * 26))
    # caption under screenshot
    draw_spaced(d, (bx + bw // 2, by + bh + 22), "THE REAL WELCOME DIALOG", "sans_semi", 18,
                MUTED, spacing=2.8, anchor="m")
    return im


def scene_three_panes(t: float, dur: float) -> Image.Image:
    im = bg_paper()
    d = ImageDraw.Draw(im)
    folio(d)
    a = ease_out(min(1.0, t / 0.8))
    draw_spaced(d, (110, 92), "THE THREE-PANE PAGE", "sans_semi", 20, CLARET, spacing=3.4)
    d.text((110, 122), "Three panes. One page.", font=font("serif", 58), fill=INK)
    d.text((W - 110, 146), "Sidebar, article list, reader.", font=font("sans_medium", 26),
           fill=MUTED, anchor="ra")
    prog = min(1.0, t / dur)
    paste_shot(im, "reader-light", (160, 206, 1760, 1010), zoom_from=1.035, progress=prog,
               dy=int((1 - a) * 20))
    return im


def scene_dark(t: float, dur: float) -> Image.Image:
    im = bg_dark()
    d = ImageDraw.Draw(im)
    folio(d, dark=True, right="NIGHT MODE")
    a = ease_out(min(1.0, t / 0.8))
    rise = int((1 - a) * 22)
    x = 110
    draw_spaced(d, (x, 260 + rise), "NIGHT MODE", "sans_semi", 21, TEAL_LIGHT, spacing=3.6)
    d.text((x, 304 + rise), "After", font=font("serif", 88), fill=blend(DARK, DARK_TEXT, a))
    d.text((x, 400 + rise), "dark.", font=font("serif", 88), fill=blend(DARK, DARK_TEXT, a))
    d.rectangle((x, 530 + rise, x + 74, 534 + rise), fill=TEAL_LIGHT)
    for i, line in enumerate(["Warm paper by day.", "Deep ink at night.", "One switch between them."]):
        d.text((x, 570 + rise + i * 40), line, font=font("sans_medium", 28), fill=blend(DARK, DARK_MUTED, a))
    # little day/night pill (decorative, not app UI)
    px, py = x, 760 + rise
    d.rectangle((px, py, px + 180, py + 52), outline=blend(DARK, DARK_LINE, 1.0), width=2)
    d.rectangle((px + 4, py + 4, px + 92, py + 48), fill=TEAL)
    draw_spaced(d, (px + 22, py + 17), "DAY", "sans_semi", 16, DARK, spacing=2.4)
    draw_spaced(d, (px + 114, py + 17), "NIGHT", "sans_semi", 16, DARK_MUTED, spacing=2.4)

    prog = min(1.0, t / dur)
    paste_shot(im, "reader-dark", (500, 118, 1860, 980), zoom_from=1.04, progress=prog,
               dark=True, dy=int((1 - a) * 24))
    return im


def scene_zen(t: float, dur: float) -> Image.Image:
    im = bg_paper()
    d = ImageDraw.Draw(im)
    folio(d)
    a = ease_out(min(1.0, t / 0.8))
    rise = int((1 - a) * 22)
    x = 110
    draw_spaced(d, (x, 230 + rise), "ZEN MODE", "sans_semi", 21, CLARET, spacing=3.6)
    # big keycap
    kx, ky, ks = x, 300 + rise, 118
    d.rectangle((kx, ky, kx + ks, ky + ks), outline=CLARET, width=4)
    d.rectangle((kx + 8, ky + 8, kx + ks - 8, ky + ks - 8), outline=blend(PAPER, CLARET, 0.25), width=2)
    d.text((kx + ks // 2, ky + ks // 2 - 6), "z", font=font("serif", 78), fill=CLARET, anchor="mm")
    d.text((x, 472 + rise), "The page", font=font("serif", 80), fill=INK)
    d.text((x, 562 + rise), "takes over.", font=font("serif", 80), fill=INK)
    d.rectangle((x, 684 + rise, x + 74, 688 + rise), fill=CLARET)
    for i, line in enumerate(["Hide the article list and", "read in one calm column.", "Press z again to bring it back."]):
        d.text((x, 722 + rise + i * 40), line, font=font("sans_medium", 28), fill=MUTED)
    prog = min(1.0, t / dur)
    paste_shot(im, "zen-light", (650, 132, 1850, 1000), zoom_from=1.035, progress=prog,
               dy=int((1 - a) * 22))
    return im


def scene_search(t: float, dur: float) -> Image.Image:
    im = bg_paper()
    d = ImageDraw.Draw(im)
    folio(d)
    a = ease_out(min(1.0, t / 0.8))
    rise = int((1 - a) * 22)
    prog = min(1.0, t / dur)
    paste_shot(im, "search-light", (100, 160, 1190, 1000), zoom_from=1.03, progress=prog,
               dy=int((1 - a) * 20))

    x = 1270
    draw_spaced(d, (x, 250 + rise), "SEARCH", "sans_semi", 21, CLARET, spacing=3.6)
    d.text((x, 294 + rise), "Every word", font=font("serif", 78), fill=INK)
    d.text((x, 384 + rise), "you kept.", font=font("serif", 78), fill=INK)
    d.rectangle((x, 504 + rise, x + 74, 508 + rise), fill=CLARET)
    for i, line in enumerate(["Tokenized search across", "titles, snippets and full", "article text. It works", "offline, against your own", "library."]):
        d.text((x, 544 + rise + i * 40), line, font=font("sans_medium", 28), fill=MUTED)
    # small editorial facts
    fy = 800 + rise
    for i, (k, v) in enumerate([("SEARCH", "titles · snippets · body"), ("WORKS", "offline, on-device")]):
        fa = ease_out(min(1.0, max(0.0, (t - 0.7 - i * 0.2) / 0.6)))
        d.line((x, fy, x + 500, fy), fill=blend(PAPER, LINE, fa), width=2)
        draw_spaced(d, (x, fy + 18), k, "sans_semi", 18, blend(PAPER, CLARET, fa), spacing=2.8)
        d.text((x, fy + 48), v, font=font("sans_medium", 24), fill=blend(PAPER, INK, fa))
        fy += 118
    return im


def scene_control(t: float, dur: float) -> Image.Image:
    im = bg_dark()
    d = ImageDraw.Draw(im)
    folio(d, dark=True, right="KEYBOARD & CONTROL")
    a = ease_out(min(1.0, t / 0.8))
    draw_spaced(d, (W // 2, 86), "KEYBOARD & CONTROL", "sans_semi", 20, TEAL_LIGHT, spacing=3.6, anchor="m")
    d.text((W // 2, 118), "Yours to shape.", font=font("serif", 58), fill=blend(DARK, DARK_TEXT, a), anchor="ma")
    d.text((W // 2, 196), "Shortcuts, OPML, full backups and persistent storage — all local.",
           font=font("sans_medium", 26), fill=blend(DARK, DARK_MUTED, a), anchor="ma")

    prog = min(1.0, t / dur)
    dy = int((1 - a) * 24)
    b1 = paste_shot(im, "shortcuts-dark", (330, 240, 930, 960), zoom_from=1.03, progress=prog, dark=True, dy=dy)
    b2 = paste_shot(im, "settings-dark", (990, 240, 1590, 960), zoom_from=1.03, progress=prog, dark=True, dy=dy)
    draw_spaced(d, (b1[0] + b1[2] // 2, b1[1] + b1[3] + 24), "KEYBOARD SHORTCUTS", "sans_semi", 18,
                DARK_MUTED, spacing=2.8, anchor="m")
    draw_spaced(d, (b2[0] + b2[2] // 2, b2[1] + b2[3] + 24), "SETTINGS & DATA", "sans_semi", 18,
                DARK_MUTED, spacing=2.8, anchor="m")
    return im


def scene_offline(t: float, dur: float) -> Image.Image:
    im = bg_paper()
    d = ImageDraw.Draw(im)
    folio(d)
    a = ease_out(min(1.0, t / 0.8))
    draw_spaced(d, (W // 2, 116), "OFFLINE-FIRST", "sans_semi", 21, CLARET, spacing=3.8, anchor="m")
    d.text((W // 2, 154), "The day stays with you.", font=font("serif", 72),
           fill=blend(PAPER, INK, a), anchor="ma")
    d.text((W // 2, 252), "No account. No cloud. Your feeds live on your device.",
           font=font("sans_medium", 28), fill=blend(PAPER, MUTED, a), anchor="ma")

    cols = [
        ("01", "Offline by design",
         ["Articles are stored in IndexedDB", "through Dexie and kept by a", "service worker. Open Vesper in", "a tunnel or on a plane."],
         "IDB  ·  SERVICE WORKER  ·  PWA"),
        ("02", "Your data, portable",
         ["Import and export OPML", "subscriptions. Back up and", "restore everything as one", "JSON file."],
         "OPML  ·  JSON BACKUP  ·  RESTORE"),
        ("03", "Open and calm",
         ["Free and open source under", "the MIT licence. No tracking,", "no recommendations and no", "infinite scroll."],
         "MIT  ·  NO ACCOUNT  ·  NO TRACKING"),
    ]
    cw, gap = 500, 60
    start = (W - (cw * 3 + gap * 2)) // 2
    for i, (num, head, body, foot) in enumerate(cols):
        ca = ease_out(min(1.0, max(0.0, (t - 0.25 - i * 0.16) / 0.6)))
        ox = start + i * (cw + gap)
        oy = 392 + int((1 - ca) * 24)
        d.line((ox, oy, ox + cw, oy), fill=blend(PAPER, CLARET if i == 0 else INK, ca), width=3)
        draw_spaced(d, (ox, oy + 26), num, "sans_semi", 19, blend(PAPER, CLARET, ca), spacing=2.8)
        d.text((ox, oy + 62), head, font=font("serif", 44), fill=blend(PAPER, INK, ca))
        for j, line in enumerate(body):
            d.text((ox, oy + 146 + j * 42), line, font=font("sans_medium", 28), fill=blend(PAPER, MUTED, ca))
        draw_spaced(d, (ox, oy + 350), foot, "sans_semi", 17, blend(PAPER, FAINT, ca), spacing=2.4)

    # thin column dividers
    for x in (start + cw + gap // 2, start + 2 * (cw + gap) - gap // 2):
        d.line((x, 392, x, 790), fill=LINE, width=1)
    return im


def scene_outro(t: float, dur: float) -> Image.Image:
    im = bg_paper()
    d = ImageDraw.Draw(im)
    d.line((100, 70, W - 100, 70), fill=LINE, width=2)
    d.line((100, 1008, W - 100, 1008), fill=LINE, width=2)
    a = ease_out(min(1.0, t / 0.8))
    dy = int((1 - a) * 22)
    title_font = font("serif_black", 168)
    tw = d.textlength("Vesper", font=title_font)
    d.text(((W - tw) / 2, 184 + dy), "Vesper", font=title_font, fill=blend(PAPER, INK, a))
    d.text((W // 2, 414 + dy), "Where the day settles.", font=font("serif_italic", 48),
           fill=blend(PAPER, MUTED, a), anchor="ma")
    d.rectangle((W // 2 - 70, 512, W // 2 + 70, 517), fill=CLARET)

    # URL line
    a2 = ease_out((t - 0.3) / 0.7)
    d.text((W // 2, 570 + int((1 - a2) * 14)), "reader.liu.nz", font=font("serif", 68),
           fill=blend(PAPER, CLARET, a2), anchor="ma")
    d.text((W // 2, 676), "github.com/lsj5031/Vesper", font=font("sans_medium", 30),
           fill=blend(PAPER, INK, a2), anchor="ma")

    a3 = ease_out((t - 0.6) / 0.8)
    draw_spaced(d, (W // 2, 790), "FREE AND OPEN SOURCE  ·  MIT  ·  OFFLINE-FIRST PWA", "sans_semi", 21,
                blend(PAPER, MUTED, a3), spacing=3.4, anchor="m")
    draw_spaced(d, (W // 2, 858), "VESPER", "sans_semi", 19, blend(PAPER, MUTED, a3), spacing=5.0, anchor="m")
    return im


# ---- timeline --------------------------------------------------------------

SCENES = [
    (3.8, scene_intro),
    (4.6, scene_onboarding),
    (5.0, scene_three_panes),
    (4.6, scene_dark),
    (4.2, scene_zen),
    (4.2, scene_search),
    (4.6, scene_control),
    (4.2, scene_offline),
    (3.8, scene_outro),
]
DURATION = sum(d for d, _ in SCENES)
FADE = 0.32


def frame_at(t: float) -> Image.Image:
    t = max(0.0, min(DURATION - 1e-6, t))
    start = 0.0
    for i, (dur, fn) in enumerate(SCENES):
        if t < start + dur or i == len(SCENES) - 1:
            local = max(0.0, min(dur, t - start))
            im = fn(local, dur)
            # Cross-fade with the previous scene near the start.
            if i > 0 and local < FADE:
                prev_dur, prev_fn = SCENES[i - 1]
                prev = prev_fn(prev_dur - (FADE - local), prev_dur)
                im = Image.blend(prev, im, ease_in_out(local / FADE))
            # Cross-fade with the next scene near the end.
            if i < len(SCENES) - 1 and dur - local < FADE:
                next_fn = SCENES[i + 1][1]
                nxt = next_fn(local - dur + FADE, SCENES[i + 1][0])
                im = Image.blend(im, nxt, ease_in_out((local - (dur - FADE)) / FADE))
            return im
        start += dur
    return bg_paper()


def run(cmd: list[str]):
    print("$", " ".join(cmd))
    subprocess.run(cmd, check=True)


def has_encoder(name: str) -> bool:
    out = subprocess.run(["ffmpeg", "-hide_banner", "-encoders"], capture_output=True, text=True)
    return name in out.stdout


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stills", action="store_true", help="also write key frames to out/promo/stills/")
    ap.add_argument("--no-gif", action="store_true")
    args = ap.parse_args()

    for req in ("onboarding-light", "reader-light", "reader-dark", "zen-light", "search-light",
                "shortcuts-dark", "settings-dark"):
        if not (SHOTS / f"{req}.png").exists():
            sys.exit(f"missing screenshot: {SHOTS / (req + '.png')}")
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg not found on PATH")

    OUT_MEDIA.mkdir(parents=True, exist_ok=True)
    total_frames = int(round(DURATION * FPS))
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        raw = td / "frames.rgb"
        with open(raw, "wb") as f:
            for i in range(total_frames):
                im = frame_at(i / FPS)
                f.write(im.tobytes())
                if i % 90 == 0:
                    print(f"frame {i}/{total_frames}", flush=True)

        mp4 = OUT_MEDIA / "vesper-promo.mp4"
        webm = OUT_MEDIA / "vesper-promo.webm"
        poster = OUT_MEDIA / "vesper-promo-poster.png"
        run(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
             "-s", f"{W}x{H}", "-r", str(FPS), "-i", str(raw),
             "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p",
             "-movflags", "+faststart", "-an", str(mp4)])
        if has_encoder("libvpx-vp9"):
            run(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                 "-s", f"{W}x{H}", "-r", str(FPS), "-i", str(raw),
                 "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "34", "-row-mt", "1",
                 "-cpu-used", "2", "-pix_fmt", "yuv420p", "-an", str(webm)])
        else:
            print("libvpx-vp9 not available; skipped the WebM", file=sys.stderr)

        # Poster: the three-pane light scene, settled.
        poster_time = sum(d for d, _ in SCENES[:2]) + 2.4
        frame_at(poster_time).save(poster, optimize=True)
        print(f"poster time {poster_time:.1f}s")

        if args.stills:
            sd = ROOT / "out" / "promo" / "stills"
            sd.mkdir(parents=True, exist_ok=True)
            cuts = []
            acc = 0.0
            names = ["intro", "onboarding", "panes", "dark", "zen", "search", "control", "offline", "outro"]
            for (dur, _), name in zip(SCENES, names):
                cuts.append((name, acc + dur * 0.62))
                acc += dur
            for name, ts in cuts:
                frame_at(ts).save(sd / f"{name}.png")
            print(f"stills in {sd}")

    if not args.no_gif:
        gif = OUT_MEDIA / "vesper-promo.gif"
        palette = OUT_MEDIA / "vesper-promo-palette.png"
        run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(mp4), "-vf",
             "fps=8,scale=720:405:flags=lanczos,palettegen=max_colors=128:stats_mode=diff", str(palette)])
        run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(mp4), "-i", str(palette), "-lavfi",
             "fps=8,scale=720:405:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4",
             "-loop", "0", str(gif)])
        palette.unlink(missing_ok=True)

    for p in sorted(OUT_MEDIA.glob("vesper-promo*")):
        print(f"{p.relative_to(ROOT)}  {p.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
