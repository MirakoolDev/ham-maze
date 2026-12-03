"""OpenSea page carousel: round 'cast' portraits, square polaroid tiles, and one game shot.
    python design/pfp/carousel.py   -> out/carousel/"""
import os, sys
from PIL import Image, ImageDraw
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import banner as B, frame as F  # noqa
OUT = os.path.join(F.HERE, "out", "carousel"); os.makedirs(OUT, exist_ok=True)
REN = os.path.join(F.HERE, "renders"); POL = os.path.join(F.HERE, "out", "ipfs", "images")
CAST = {568: "home-key", 961: "home-key-cap", 77: "paisley-white", 303: "paisley-red", 189: "home-key-dusk", 900: "jordy"}
ITEMS = [547, 680, 501, 422, 728, 300]
for row, name in CAST.items():
    im = Image.open(os.path.join(REN, f"{row:04d}.png")).convert("RGB").resize((1000, 1000), Image.LANCZOS)
    m = Image.new("L", im.size, 0); ImageDraw.Draw(m).ellipse((0, 0, 999, 999), fill=255)
    out = Image.new("RGBA", im.size, (0, 0, 0, 0)); out.paste(im, mask=m)
    out.save(os.path.join(OUT, f"cast-{name}.png"))
for row in ITEMS:
    p = Image.open(os.path.join(POL, f"{row:04d}.png")).convert("RGBA")
    s = 1200; bg = Image.new("RGBA", (s, s), (246, 240, 252, 255))
    p.thumbnail((s - 160, s - 160), Image.LANCZOS)
    x, y = (s - p.width) // 2, (s - p.height) // 2
    bg.alpha_composite(B.shadow(p), (x + 10, y + 16)); bg.alpha_composite(p, (x, y))
    bg.convert("RGB").save(os.path.join(OUT, f"item-polaroid-{row:04d}.png"), optimize=True)
g = Image.open(os.path.join(B.OUT, "frames", "f02.jpg")).convert("RGB")
w, h = g.size; c = min(w, h); g = g.crop(((w - c) // 2, (h - c) // 2, (w + c) // 2, (h + c) // 2)).resize((1200, 1200), Image.LANCZOS).convert("RGBA")
note = B.hand("play at ham3d.fun", 84, ink=(255, 255, 255, 245), angle=2)
sh = B.hand("play at ham3d.fun", 84, ink=(20, 16, 40, 170), angle=2)
g.alpha_composite(sh, ((1200 - note.width) // 2 + 4, 1200 - note.height - 56)); g.alpha_composite(note, ((1200 - note.width) // 2, 1200 - note.height - 60))
g.convert("RGB").save(os.path.join(OUT, "game-shot-maze.png"), optimize=True)
print("wrote", OUT)
