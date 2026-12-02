"""HAM PFP: puts every render in its polaroid, after Blender. The casing is drawn here, not in Blender.

    python design/pfp/frame.py                 frames every render in design/pfp/renders/ to design/pfp/framed/
    python design/pfp/frame.py --rows 0-9      just those rows
    python design/pfp/frame.py --sheet         also writes framed/sheet.png, the first 24 side by side
    python design/pfp/frame.py --cover         writes framed/cover.png, the sealed polaroid everyone sees before reveal
    --in <folder> / --out <folder>             read renders from / write polaroids to somewhere else

Each polaroid is the render (square) on a paper card: an even border on three sides and the deep strip at the
bottom. The Perk trait (traits.json, "stage": "frame") decides the card and the stamp on the strip:
    None          bone white paper, no stamp
    +5% points    bone white, the teal stamp
    +10% points   pearl paper (a faint lilac sheen), the lilac stamp
    +15% points   holographic paper, the orange stamp
    Home key      black paper, the key stamp (the 8 that give a free run every day)
The stamps are assets/perk-*.png (node design/pfp/stickers.mjs). No numbers are printed: rows aren't token ids.
Every card carries the note "Jordy in HAM" in the middle of the strip, in the brand's hand-drawn font (assets/bread-island.otf):
pen-blue ink on the light cards, white ink on the black ones.
Upload framed/ (not renders/) and pass its CID to generate.mjs metadata --image.
"""
import json
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
RENDERS, OUT, ASSETS = os.path.join(HERE, "renders"), os.path.join(HERE, "framed"), os.path.join(HERE, "assets")

PHOTO = 1200                      # the photo is scaled to this square
SIDE = round(PHOTO * 22 / 440)    # border, top and sides (the mock-up's proportions)
STRIP = round(PHOTO * 96 / 440)   # the deep bottom strip
W, H = PHOTO + 2 * SIDE, PHOTO + SIDE + STRIP
BONE = (251, 250, 247)


def gradient(stops, angle=135):
    """a W x H linear gradient through (pos, (r,g,b)) stops, at angle degrees (CSS-style)."""
    a = math.radians(angle)
    dx, dy = math.sin(a), -math.cos(a)
    half = (abs(W * dx) + abs(H * dy)) / 2
    small = Image.new("RGB", (W // 4, H // 4))
    px = small.load()
    for y in range(small.height):
        for x in range(small.width):
            t = ((x * 4 - W / 2) * dx + (y * 4 - H / 2) * dy) / (2 * half) + 0.5
            for (p0, c0), (p1, c1) in zip(stops, stops[1:]):
                if t <= p1 or (p1, c1) == stops[-1]:
                    f = 0 if p1 == p0 else min(1, max(0, (t - p0) / (p1 - p0)))
                    px[x, y] = tuple(round(c0[i] + (c1[i] - c0[i]) * f) for i in range(3))
                    break
    return small.resize((W, H), Image.BICUBIC)


def paper(tier):
    if tier == "key":  # black, a faint plum sheen
        return gradient([(0, (40, 36, 50)), (0.5, (27, 24, 34)), (1, (46, 38, 56))])
    if tier == 15:   # holographic
        return gradient([(0, (255, 217, 194)), (0.35, (230, 220, 255)), (0.65, (205, 238, 233)), (1, (255, 211, 227))])
    if tier == 10:   # pearl
        return gradient([(0, (252, 250, 255)), (0.5, (240, 236, 250)), (1, (250, 246, 252))])
    return Image.new("RGB", (W, H), BONE)


def card(tier):
    """the empty card for a tier, with a soft inset shadow where the photo sits; cached."""
    if tier in CARDS:
        return CARDS[tier]
    c = paper(tier)
    grain = Image.effect_noise((W, H), 6).convert("RGB")       # a little paper tooth
    c = Image.blend(c, Image.composite(c, grain, Image.new("L", (W, H), 245)), 0.25)
    sh = Image.new("L", (W, H), 0)
    ImageDraw.Draw(sh).rectangle([SIDE - 3, SIDE - 2, SIDE + PHOTO + 3, SIDE + PHOTO + 5], fill=70)
    sh = sh.filter(ImageFilter.GaussianBlur(5))
    c = Image.composite(Image.new("RGB", (W, H), (120, 110, 120)), c, sh)
    CARDS[tier] = c
    return c


CARDS, STAMPS = {}, {}
NOTE = "Jordy in HAM"
FONT = os.path.join(HERE, "..", "..", "assets", "bread-island.otf")


def note(tier):
    """the handwritten note, a little tilted, on a transparent layer; cached per ink."""
    ink = (238, 232, 244) if tier == "key" else (36, 40, 82)
    if ink not in STAMPS:
        f = ImageFont.truetype(FONT, round(PHOTO * 30 / 440))
        l, t, r, b = f.getbbox(NOTE)
        layer = Image.new("RGBA", (r - l + 40, b - t + 40), (0, 0, 0, 0))
        ImageDraw.Draw(layer).text((20 - l, 20 - t), NOTE, font=f, fill=ink + (230,))
        STAMPS[ink] = layer.rotate(3, resample=Image.BICUBIC, expand=True)
    return STAMPS[ink]


def stamp(tier):
    if tier not in STAMPS:
        s = Image.open(os.path.join(ASSETS, f"perk-{tier}.png")).convert("RGBA")
        size = round(PHOTO * 88 / 440)
        STAMPS[tier] = s.resize((size, size), Image.LANCZOS).rotate(8, resample=Image.BICUBIC, expand=True)
    return STAMPS[tier]


def framed(render, tier):
    c = card(tier).copy()
    photo = Image.open(render).convert("RGB")
    if photo.size != (PHOTO, PHOTO):
        side = min(photo.size)                                 # centre-crop a non-square render
        l, t = (photo.width - side) // 2, (photo.height - side) // 2
        photo = photo.crop((l, t, l + side, t + side)).resize((PHOTO, PHOTO), Image.LANCZOS)
    c.paste(photo, (SIDE, SIDE))
    n = note(tier)
    c.paste(n, ((W - n.width) // 2, SIDE + PHOTO + (STRIP - SIDE - n.height) // 2 + round(PHOTO * 2 / 440)), n)
    if tier:
        s = stamp(tier)
        c.paste(s, (W - s.width - round(PHOTO * 4 / 440), SIDE + PHOTO + round(PHOTO * 2 / 440) - round(s.height * 0.08)), s)
    return c


def cover():
    """the sealed polaroid everyone sees before reveal: Jordy's silhouette coming through a HAM glow on undeveloped
    film, "developing..." in the hand, and the note (cover_options.sealed)."""
    import cover_options
    return cover_options.sealed()


def plain_cover():
    """the first cover: the sealed polaroid: bone card, the photo still undeveloped (the grey-green of instant film before it
    comes up), a faint warm bloom where the picture is starting, and the note."""
    c = card(None).copy()
    a = Image.new("RGB", (PHOTO, PHOTO))
    px = a.load()
    for y in range(0, PHOTO, 4):
        for x in range(0, PHOTO, 4):
            d = math.hypot(x - PHOTO * 0.5, y - PHOTO * 0.46) / (PHOTO * 0.7)
            t = max(0.0, 1 - d)
            col = (round(46 + 40 * t * t), round(52 + 30 * t * t), round(54 + 26 * t * t))
            for yy in range(4):
                for xx in range(4):
                    px[x + xx, y + yy] = col
    a = a.filter(ImageFilter.GaussianBlur(30))
    grain = Image.effect_noise((PHOTO, PHOTO), 18).convert("RGB")
    a = Image.blend(a, Image.composite(a, grain, Image.new("L", (PHOTO, PHOTO), 236)), 0.5)
    c.paste(a, (SIDE, SIDE))
    n = note(None)
    c.paste(n, ((W - n.width) // 2, SIDE + PHOTO + (STRIP - SIDE - n.height) // 2 + round(PHOTO * 2 / 440)), n)
    return c


def main():
    global RENDERS, OUT
    args = sys.argv[1:]
    if "--in" in args:
        RENDERS = args[args.index("--in") + 1]
    if "--out" in args:
        OUT = args[args.index("--out") + 1]
    traits = json.load(open(os.path.join(HERE, "traits.json"), encoding="utf-8"))
    perk = next(s for s in traits["slots"] if s.get("game") == "perk")
    tiers = {v["name"]: v.get("card", v.get("boostBps", 0) // 100) for v in perk["values"]}
    rows = json.load(open(os.path.join(HERE, "out", "rows.json"), encoding="utf-8"))["rows"]
    pick = range(len(rows))
    if "--rows" in args:
        a, _, b = args[args.index("--rows") + 1].partition("-")
        pick = range(int(a), int(b or a) + 1)
    os.makedirs(OUT, exist_ok=True)
    if "--cover" in args:
        cover().save(os.path.join(OUT, "cover.png"), optimize=True)
        print("wrote", os.path.join(OUT, "cover.png"))
        return
    done = []
    for r in pick:
        src = os.path.join(RENDERS, f"{r:04d}.png")
        if not os.path.exists(src):
            continue
        tier = tiers[rows[r]["traits"][perk["trait"]]]
        img = framed(src, tier)
        img.save(os.path.join(OUT, f"{r:04d}.png"), optimize=True)
        done.append(img)
        print(f"framed {r:04d}  perk {rows[r]['traits'][perk['trait']]}")
    if "--sheet" in args and done:
        n = min(24, len(done))
        cols = 6
        tw, th = W // 5, H // 5
        sheet = Image.new("RGB", (cols * tw + (cols + 1) * 20, math.ceil(n / cols) * (th + 20) + 20), (38, 35, 44))
        for i, im in enumerate(done[:n]):
            sheet.paste(im.resize((tw, th), Image.LANCZOS), (20 + (i % cols) * (tw + 20), 20 + (i // cols) * (th + 20)))
        sheet.save(os.path.join(OUT, "sheet.png"))
    print(f"framed {len(done)} polaroids into {OUT}")


if __name__ == "__main__":
    main()
