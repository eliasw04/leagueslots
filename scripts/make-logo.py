"""The site's logo as picture files: browser and phone icons, and the picture shown when a link is shared.

The mark is the operator's own: a golden bracket, a silver bracket and a light bar above. He supplied it as a
90 x 90 px picture; the shapes below are that picture redrawn on its own grid (three times its size), checked
against it pixel by pixel. public/assets/logo.svg and favicon.svg hold the same shapes by hand.

    python3 scripts/make-logo.py        (needs Pillow and numpy; writes into public/)
"""
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / 'public' / 'assets'
FONTS = ASSETS / 'fonts'

GOLD = [(82, 80), (166, 80), (146, 100), (102, 100), (102, 180), (82, 200)]
SILVER = [(194, 92), (174, 112), (174, 172), (114, 172), (94, 192), (174, 192), (194, 172)]
BAR = (99, 64, 161, 72)
BOX = (82, 64, 194, 200)                      # what the mark covers on that grid
COLOR = {'tile': (5, 12, 23), 'gold': (253, 243, 186), 'silver': (193, 200, 214), 'bar': (126, 180, 205)}


def mark(height, k=8):
    """The mark alone, `height` px high, on a clear ground. Drawn k times larger and scaled down, so edges are smooth."""
    scale = height * k / (BOX[3] - BOX[1])
    w, h = round((BOX[2] - BOX[0]) * scale), round((BOX[3] - BOX[1]) * scale)
    big = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    at = lambda x, y: ((x - BOX[0]) * scale, (y - BOX[1]) * scale)
    d.rectangle([at(BAR[0], BAR[1]), at(BAR[2], BAR[3])], fill=COLOR['bar'])
    d.polygon([at(*p) for p in GOLD], fill=COLOR['gold'])
    d.polygon([at(*p) for p in SILVER], fill=COLOR['silver'])
    return big.resize((round(w / k), round(h / k)), Image.LANCZOS)


# The same mark for the smallest icons (a browser tab shows 16 px): redrawn on a 16 × 16 grid, every straight edge on
# a pixel boundary, strokes two pixels wide. Scaled by a whole number it stays that crisp (32 px, 48 px).
# public/assets/favicon.svg holds these shapes.
SMALL_GOLD = [(2, 3), (11, 3), (9, 5), (4, 5), (4, 13), (2, 15)]
SMALL_SILVER = [(14, 4), (12, 6), (12, 12), (6, 12), (4, 14), (12, 14), (14, 12)]
SMALL_BAR = (4, 1, 10, 2)
SMALL_RADIUS = 3.5


def small(n, k=8):
    """The icon for 16 × n px (n a whole number), corners clear. Every pixel gets the share of it that a shape
    covers (k × k samples), so only slanted edges and the round corners have in-between tones."""
    size = 16 * n
    c = (np.arange(size * k) + .5) / (k * n)                       # sample points, in the 16 × 16 grid
    X, Y = np.meshgrid(c, c)
    share = lambda inside: inside.reshape(size, k, size, k).mean((1, 3))[..., None]

    def poly(pts):
        inside = np.zeros(X.shape, bool)
        for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
            if y0 != y1:
                inside ^= ((y0 <= Y) != (y1 <= Y)) & (X < x0 + (Y - y0) * (x1 - x0) / (y1 - y0))
        return share(inside)

    r = SMALL_RADIUS
    cx, cy = np.clip(X, r, 16 - r), np.clip(Y, r, 16 - r)          # the nearest point of the tile's inner rectangle
    alpha = share((X - cx) ** 2 + (Y - cy) ** 2 <= r * r)
    rgb = np.broadcast_to(np.array(COLOR['tile'], float), (size, size, 3)).copy()
    x0, y0, x1, y1 = SMALL_BAR
    for cover, col in ((share((X >= x0) & (X < x1) & (Y >= y0) & (Y < y1)), 'bar'), (poly(SMALL_GOLD), 'gold'), (poly(SMALL_SILVER), 'silver')):
        rgb = rgb * (1 - cover) + np.array(COLOR[col], float) * cover
    return Image.fromarray(np.dstack([rgb, alpha * 255]).round().astype(np.uint8), 'RGBA')


def tile(size, share):
    """A square icon: the mark, `share` of the square high, in the middle of its dark tile."""
    out = Image.new('RGBA', (size, size), COLOR['tile'] + (255,))
    m = mark(round(size * share))
    out.alpha_composite(m, ((size - m.width) // 2, (size - m.height) // 2))
    return out.convert('RGB')


def font(name, size, weight=None):
    f = ImageFont.truetype(str(FONTS / name), size)
    if weight:
        f.set_variation_by_axes([weight])
    return f


def spaced(draw, xy, text, fnt, fill, spacing):
    """Text with wide letter spacing (Pillow has none of its own). Returns the x where it ends."""
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=fnt, fill=fill)
        x += draw.textlength(ch, font=fnt) + spacing
    return x


def share_picture():
    """1200 x 630: the picture a chat or a social network shows next to a link to the site."""
    W, H, K = 1200, 630, 2
    # the ground: dark teal, a little lighter towards the upper left, with faint slanted lines and a golden foot line
    small = Image.new('RGB', (W // 8, H // 8))
    px = small.load()
    for y in range(small.height):
        for x in range(small.width):
            fx, fy = x / small.width, y / small.height
            glow = max(0.0, 1 - ((fx - .22) ** 2 / .42 + (fy - .32) ** 2 / .5))   # lightest left of the middle
            px[x, y] = tuple(round(a + (b - a) * glow) for a, b in zip((7, 19, 23), (13, 39, 46)))
    img = small.resize((W * K, H * K), Image.BICUBIC).convert('RGBA')
    lines = Image.new('RGBA', img.size, (0, 0, 0, 0))
    ld = ImageDraw.Draw(lines)
    for x0 in range(-H * K, W * K, 84):
        ld.line([(x0, H * K), (x0 + H * K, 0)], fill=(240, 199, 102, 14), width=2)
    img.alpha_composite(lines)
    d = ImageDraw.Draw(img)
    for x in range(W * K):                                                        # golden line along the foot
        t = 1 - abs(x / (W * K) - .5) * 2
        d.line([(x, H * K - 10), (x, H * K)], fill=tuple(round(45 + (c - 45) * min(1, t * 1.6)) for c in (240, 199, 102)))
    # the mark at the left, the name and two lines of text beside it
    m = mark(250 * K, k=4)
    img.alpha_composite(m, (round(285 * K - m.width / 2), round(332 * K - m.height / 2)))
    x = 470 * K
    spaced(d, (x, 203 * K), 'ROLL · PLAY · COLLECT', font('barlow-condensed-600-latin.woff2', 24 * K), (200, 155, 60), 6 * K)
    name = font('cinzel-latin.woff2', 86 * K, 800)
    d.text((x, 240 * K), 'League', font=name, fill=(240, 230, 210))
    d.text((x + d.textlength('League', font=name), 240 * K), 'Slots', font=name, fill=(240, 199, 102))
    spaced(d, (x + 2 * K, 348 * K), 'Champion challenges for you and your team.', font('barlow-condensed-500-latin.woff2', 34 * K), (165, 181, 173), 1.2 * K)
    return img.convert('RGB').resize((W, H), Image.LANCZOS)


if __name__ == '__main__':
    small(2).save(ASSETS / 'favicon-32.png', optimize=True)
    tile(180, .6).save(ASSETS / 'apple-touch-icon.png', optimize=True)
    tile(192, .6).save(ASSETS / 'icon-192.png', optimize=True)
    tile(512, .6).save(ASSETS / 'icon-512.png', optimize=True)
    # favicon.ico for programs that ask for it by that name: 16, 32 and 48 px, the small mark at one, two and three
    # times its grid
    ico = [small(n) for n in (1, 2, 3)]
    ico[2].save(ROOT / 'public' / 'favicon.ico', format='ICO', append_images=ico[:2], sizes=[(48, 48), (16, 16), (32, 32)])
    share_picture().save(ASSETS / 'og.png', optimize=True)
    print('written: favicon-32.png, apple-touch-icon.png, icon-192.png, icon-512.png, favicon.ico, og.png')
