"""HAM PFP: the OpenSea banner, led by the game. The daily maze from the trailer (the monolith she runs to)
fills the banner; three polaroids sit pinned to the right, with a hand-written line tying them to the game.
    python design/pfp/banner.py       writes design/pfp/out/cover-options/banner-game-*.png
Needs the trailer frames: python -c "..." in the session pulled them to out/cover-options/frames/."""
import os
import random
import sys

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import frame as F  # noqa: E402

OUT = os.path.join(F.HERE, "out", "cover-options")
W, H = 2800, 700


def band(path, y0, y1, x0=0, x1=1920):
    im = Image.open(path).convert("RGB").crop((x0, y0, x1, y1))
    return im.resize((W, round(W * (y1 - y0) / (x1 - x0))), Image.LANCZOS)


def polaroid(row, h, angle):
    im = Image.open(os.path.join(F.OUT, f"{row:04d}.png")).convert("RGBA")
    im = im.resize((im.width * h // im.height, h), Image.LANCZOS)
    return im.rotate(angle, resample=Image.BICUBIC, expand=True)


def shadow(im, blur=16, alpha=0.38):
    s = Image.new("RGBA", im.size, (30, 22, 50, 0))
    s.putalpha(im.getchannel("A").point(lambda a: int(a * alpha)).filter(ImageFilter.GaussianBlur(blur)))
    return s


def hand(text, size, ink=(36, 40, 82, 235), angle=0):
    f = ImageFont.truetype(F.FONT, size)
    l, t, r, b = f.getbbox(text)
    layer = Image.new("RGBA", (r - l + 40, b - t + 40), (0, 0, 0, 0))
    ImageDraw.Draw(layer).text((20 - l, 20 - t), text, font=f, fill=ink)
    return layer.rotate(angle, resample=Image.BICUBIC, expand=True)


def make(bg_frame, y0, name, rows=(900, 728, 300)):
    bg = band(os.path.join(OUT, "frames", bg_frame), y0, y0 + 480)
    bg = ImageEnhance.Color(bg).enhance(1.05).convert("RGBA")
    # a soft pastel wash on the right so the polaroids sit on calm ground
    wash = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    wp = wash.load()
    for x in range(0, W, 4):
        a = max(0, min(150, int((x - W * 0.52) / (W * 0.30) * 150)))
        for y in range(0, H, 4):
            for dx in range(4):
                for dy in range(4):
                    wp[x + dx, y + dy] = (246, 240, 252, a)
    bg = Image.alpha_composite(bg, wash)
    random.seed(3)
    xs, angles, hs = [2050, 2330, 2600], [-7, 3, 8], [430, 470, 430]
    for row, cx, ang, h in zip(rows, xs, angles, hs):
        p = polaroid(row, h, ang)
        y = (H - p.height) // 2 - 30 + random.randint(-12, 12)
        bg.alpha_composite(shadow(p), (cx - p.width // 2 + 12, y + 18))
        bg.alpha_composite(p, (cx - p.width // 2, y))
    note = hand("your polaroid runs the maze", 46, angle=2)
    bg.alpha_composite(note, (2330 - note.width // 2, H - note.height - 26))
    out = bg.convert("RGB")
    out.save(os.path.join(OUT, f"banner-game-{name}-2800x700.png"), optimize=True)
    out.resize((1400, 350), Image.LANCZOS).save(os.path.join(OUT, f"banner-game-{name}-1400x350.png"), optimize=True)


if __name__ == "__main__":
    make("f02.jpg", 175, "aerial")

print("wrote banners to", OUT)
