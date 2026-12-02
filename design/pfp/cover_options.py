"""HAM PFP: mock-ups for the sealed cover (three takes) and the OpenSea banner + logo.
    python design/pfp/cover_options.py      writes design/pfp/out/cover-options/*.png
The chosen take (d, silhouette + "developing...") is sealed(); frame.py --cover uses it."""
import math
import os
import random
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import frame as F  # noqa: E402

OUT = os.path.join(F.HERE, "out", "cover-options")
os.makedirs(OUT, exist_ok=True)
P = F.PHOTO


def undeveloped(bloom=((86, 82, 80), (46, 52, 54))):
    """the grey-green film before it comes up, with a soft bloom of colour in the middle."""
    hi, lo = bloom
    small = Image.new("RGB", (P // 8, P // 8))
    px = small.load()
    for y in range(small.height):
        for x in range(small.width):
            d = math.hypot(x * 8 - P * 0.5, y * 8 - P * 0.46) / (P * 0.7)
            t = max(0.0, 1 - d) ** 2
            px[x, y] = tuple(round(lo[i] + (hi[i] - lo[i]) * t) for i in range(3))
    a = small.resize((P, P), Image.BICUBIC).filter(ImageFilter.GaussianBlur(20))
    grain = Image.effect_noise((P, P), 18).convert("RGB")
    return Image.blend(a, Image.composite(a, grain, Image.new("L", (P, P), 236)), 0.5)


def ham_bloom():
    """a pink-to-lilac-to-cyan glow (the HAM rooms), still muted under the film."""
    base = undeveloped()
    glow = Image.new("RGB", (P // 8, P // 8))
    px = glow.load()
    for y in range(glow.height):
        for x in range(glow.width):
            u, v = x / glow.width, y / glow.height
            px[x, y] = (round(255 - 60 * u), round(160 + 60 * v), round(210 + 40 * u))
    glow = glow.resize((P, P), Image.BICUBIC)
    m = Image.new("L", (P // 8, P // 8))
    mp = m.load()
    for y in range(m.height):
        for x in range(m.width):
            d = math.hypot(x * 8 - P * 0.5, y * 8 - P * 0.46) / (P * 0.62)
            mp[x, y] = round(150 * max(0.0, 1 - d) ** 1.6)
    m = m.resize((P, P), Image.BICUBIC).filter(ImageFilter.GaussianBlur(30))
    return Image.composite(glow, base, m)


def silhouette(render):
    """Jordy just starting to come through: a blurred, low-contrast ghost of a render in the film."""
    base = ham_bloom()
    r = ImageOps.grayscale(Image.open(render).convert("RGB")).resize((P, P), Image.LANCZOS)
    r = ImageOps.autocontrast(r, cutoff=2).filter(ImageFilter.GaussianBlur(9))
    lift = ImageChops.screen(base, Image.merge("RGB", [r.point(lambda v: v * 0.42)] * 3))
    return Image.blend(base, lift, 0.85)


def card_with(photo, extra=None):
    c = F.card(None).copy()
    c.paste(photo, (F.SIDE, F.SIDE))
    n = F.note(None)
    c.paste(n, ((F.W - n.width) // 2, F.SIDE + P + (F.STRIP - F.SIDE - n.height) // 2 + round(P * 2 / 440)), n)
    if extra:
        extra(c)
    return c


def developing_line(c):
    f = ImageFont.truetype(F.FONT, round(P * 17 / 440))
    text = "developing..."
    l, t, r, b = f.getbbox(text)
    layer = Image.new("RGBA", (r - l + 40, b - t + 40), (0, 0, 0, 0))
    ImageDraw.Draw(layer).text((20 - l, 20 - t), text, font=f, fill=(235, 228, 240, 150))
    layer = layer.rotate(-2, resample=Image.BICUBIC, expand=True)
    c.paste(layer, (F.SIDE + (P - layer.width) // 2, F.SIDE + round(P * 0.80)), layer)


REF = os.path.join(F.RENDERS, "0900.png")


def sealed():
    """the chosen cover: Jordy's silhouette coming through the HAM glow, with 'developing...'."""
    return card_with(silhouette(REF), developing_line)


def main():
    takes = {
        "a-silhouette": card_with(silhouette(REF)),
        "b-ham-glow": card_with(ham_bloom()),
        "c-developing": card_with(ham_bloom(), developing_line),
        "d-all-three": card_with(silhouette(REF), developing_line),
    }
    for k, im in takes.items():
        im.save(os.path.join(OUT, f"cover-{k}.png"), optimize=True)

    # side-by-side sheet of the current cover and the takes
    cur = Image.open(os.path.join(F.OUT, "cover.png")).convert("RGB")
    ims = [cur] + list(takes.values())
    th = [im.resize((im.width * 520 // im.height, 520), Image.LANCZOS) for im in ims]
    sheet = Image.new("RGB", (sum(t.width for t in th) + 24 * (len(th) + 1), 520 + 48), (236, 233, 240))
    x = 24
    for t in th:
        sheet.paste(t, (x, 24))
        x += t.width + 24
    sheet.save(os.path.join(OUT, "covers-sheet.png"), optimize=True)

    # OpenSea banner, 1400x350: a loose row of polaroids on the HAM pastel ground
    BW, BH = 2800, 700
    ground = F.gradient([(0, (255, 214, 226)), (0.5, (226, 218, 255)), (1, (200, 236, 240))], angle=100)
    ground = ground.resize((BW, BH), Image.BICUBIC)
    banner = ground.copy()
    random.seed(7)
    picks = [300, 12, 728, 900, 1003, 451, 815]
    n = len(picks)
    for i, row in enumerate(picks):
        pf = os.path.join(F.OUT, f"{row:04d}.png")
        im = Image.open(pf).convert("RGBA")
        h = round(BH * random.uniform(0.66, 0.74))
        im = im.resize((im.width * h // im.height, h), Image.LANCZOS)
        im = im.rotate(random.uniform(-5, 5), resample=Image.BICUBIC, expand=True)
        sh = Image.new("RGBA", im.size, (40, 30, 60, 0))
        sh.putalpha(im.getchannel("A").point(lambda a: a * 0.35).filter(ImageFilter.GaussianBlur(14)))
        cx = round((i + 0.5) * BW / n)
        y = (BH - im.height) // 2 + random.randint(-20, 20)
        banner.alpha_composite(sh, (cx - im.width // 2 + 10, y + 16)) if banner.mode == "RGBA" else None
        banner = banner.convert("RGBA")
        banner.alpha_composite(sh, (cx - im.width // 2 + 10, y + 16))
        banner.alpha_composite(im, (cx - im.width // 2, y))
    banner.convert("RGB").resize((1400, 350), Image.LANCZOS).save(os.path.join(OUT, "banner-1400x350.png"), optimize=True)
    banner.convert("RGB").save(os.path.join(OUT, "banner-2800x700.png"), optimize=True)

    # logo: Jordy's face from 0900, square, safe for OpenSea's round crop
    r = Image.open(REF).convert("RGB")
    s = min(r.size)
    logo = r.crop((round(s * 0.2), round(s * 0.12), round(s * 0.88), round(s * 0.80))).resize((700, 700), Image.LANCZOS)
    logo.save(os.path.join(OUT, "logo-700.png"), optimize=True)
    prev = Image.new("RGBA", (700, 700), (0, 0, 0, 0))
    m = Image.new("L", (700, 700), 0)
    ImageDraw.Draw(m).ellipse([0, 0, 699, 699], fill=255)
    prev.paste(logo, (0, 0), m)
    prev.save(os.path.join(OUT, "logo-round-preview.png"))
    print("wrote", OUT)


if __name__ == "__main__":
    main()
