# Builds the winter stage: the real winter map laid into the top of the floating island of the stage artwork. An
# aerial picture of it is laid in perspective on the island as it is: the field with both bases, its walls and the
# ring of fir forest around it (OUTER), in the picture's own colours, light and detail (PAINT, EDGE_SHADOW and
# RECOLOUR are 0; they could paint it over, shade its edge or recolour it in the artwork's palette). Around it the
# cliffs, the front wall and the sky stay from the artwork in its winter grade (its red crystal is painted out,
# CRYSTAL_BOX, and its two towers, the arches behind the red base and the round tower under the blue one, are
# taken off, CLONES); the beam
# of the nexus is drawn down from the sky to the nexus of the real map (BEAM). The mark a third party put into the
# picture (a logo at the bottom of the field) is painted out first (LOGO).
#
# Usage (needs numpy and Pillow; the middle step PyTorch, see scripts/upscale-art.py):
#   python3 scripts/make-winter-rift.py map-south.png winter-base.png      # the artwork under snow: the surroundings
#   python3 scripts/upscale-art.py RealESRGAN_x4plus.pth 4 winter-base.png winter-base-x4.png
#   (winter-base-x4.png scaled down to 2560 × 1440 and to 3840 × 2160: winter-base-2560.png, winter-base-3840.png)
#   python3 scripts/make-winter-stage.py winter-base-2560.png winter-map.png public/assets/rift/rift-winter.jpg
#   python3 scripts/make-winter-stage.py winter-base-3840.png winter-map.png public/assets/rift/rift-winter-3840.jpg 3
# With --over the base is a finished stage picture (e.g. the published one) and only the map on the island is drawn anew.
# where winter-map.png is the aerial picture (see public/assets/rift/SOURCE.md) and the last number the size of the
# stage picture (2, the default: 2560 × 1440; 3: 3840 × 2160). Then raise the ?v= of the pictures in
# public/js/stage.js (ART). A base of 1280 × 720 (winter-base.jpg, as before) still works: it is enlarged here.
#
# The script also prints where the lanes, the jungle and the role badges end up on the stage: that is the WINTER
# geometry in public/js/positions.js. With another picture of the map, measure REAL (and, if the camera is another
# one, the lanes) anew, run the script and copy the printed geometry over.
import importlib.util, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

# --over: the base is a finished stage picture (an earlier output of this script, its surroundings already enlarged
# and coloured); only the top of the island is drawn anew on it.
OVER = '--over' in sys.argv
ARGS = [a for a in sys.argv[1:] if a != '--over']
base_path, real_path, out_path = ARGS[:3]
# the stage picture is 1280×720 times K: 2 → 2560×1440, 3 → 3840×2160 (for large and dense screens); coordinates on
# the artwork are in its 1280×720
K = float(ARGS[3]) if len(ARGS) > 3 else 2.0
W, H = int(1280 * K), int(720 * K)
SS = 2                               # the warp is rendered at twice that and scaled down, so nothing shimmers

# ---------------------------------------------------------------------------------------------------------------
# Measured by hand
# ---------------------------------------------------------------------------------------------------------------
# The field in the aerial picture (pixels of the 3840×2160 picture): its four corners, as if its wall had no cut
# corners (top left, top right, bottom right, bottom left) ...
REAL = [[920, 97], [2962, 70], [3362, 2035], [449, 2045]]
# ... and where they belong on the island of the artwork (inside its walls).
ART = [[408, 197], [835, 196], [885, 472], [324, 478]]
# The top of the island in the artwork: what the real map covers. Along the bottom it runs over the painted wall top
# to the outer edge of the island, so the wall of the real map is the rim there (the painted one is pale snow).
SURFACE = [[440, 197], [700, 195], [838, 196], [842, 236], [878, 432], [877, 458], [866, 476], [700, 481], [520, 484], [432, 487], [336, 488], [350, 400], [396, 240], [420, 208]]
# What stays from the artwork inside that: the crystal of the red base.
KEEP = [[[786, 190], [788, 212], [800, 221], [822, 221], [836, 212], [838, 190]]]
# The two bases stay as the artwork paints them (in its winter grade): the blue one with its plaza, its low wall, the
# tower with the nexus and the beam; the red one with its plaza and the crystal. The real map fills the rest.
BASES = [[(390, 372), (436, 382), (474, 394), (494, 408), (506, 440), (518, 464), (526, 482), (520, 490), (440, 530), (340, 530), (330, 470), (345, 410), (370, 380)],
         [(702, 182), (856, 180), (856, 266), (802, 285), (712, 272), (698, 238)]]
# Around the blue base: its tower and walls. They take the blue of the field too (with their own brightness, fading
# out), as the walls of the red base do, so the colour runs off the island the same way on both sides.
BASE_WALLS = [[(300, 380), (390, 372), (520, 490), (470, 545), (383, 575), (300, 556), (290, 470)]]
# The real map is taken as a whole: the field with both bases, its walls and the ring of fir forest around them, out
# to where the blue fog around the map begins. In the picture's pixels.
OUTER = [[1008, 144], [1680, 36], [2952, 24], [3120, 312], [3360, 1080], [3408, 1344], [3216, 1680], [3120, 2064],
         [3072, 2160], [600, 2160], [336, 2040], [384, 1608], [432, 1152], [648, 528], [804, 300]]
# The wall around the real field (its corners at the top left and bottom right are cut); along the bottom the wall
# itself is part of it. In the picture's pixels.
FIELD = [[1140, 95], [2962, 70], [3010, 440], [3140, 770], [3245, 1459], [3215, 1640], [3100, 1800], [2930, 1990], [2890, 2085], [2000, 2105], [505, 2125], [575, 1650], [650, 1210], [700, 1000], [880, 260]]
# The logo a leaks channel put into the picture (bottom centre of the field), in the picture's pixels: the ring of
# its D, the stem and foot of its L and the word written downwards next to it. It is painted out from its
# surroundings before anything else happens.
LOGO_BOX = (1815, 1880, 2030, 2024)
LOGO_RING = (1900, 1953, 66, 62, 66, 44, 47)       # centre, outer left/right/vertical radius, inner radii
LOGO_RECTS = [(1856, 1893, 1897, 2018), (1980, 1892, 2008, 2021)]
LOGO_FOOT = [(1850, 1990), (1955, 1990), (1945, 2020), (1850, 2020)]
PAINT = 0.0                          # how much the field is painted over (0 = the photo as it is)
# The middle of the lanes from the blue base to the red one, the two jungle areas between them, and the places of
# the role badges. In the picture's pixels.
LANES = {
    'TOP': [[800, 1230], [850, 900], [925, 520], [985, 330], [1090, 215], [1300, 180], [1950, 165], [2400, 150]],
    'MIDDLE': [[1330, 1310], [1560, 1140], [1950, 870], [2190, 680], [2420, 500]],
    'BOTTOM': [[1450, 1900], [2000, 1905], [2700, 1895], [2940, 1840], [3070, 1700], [3090, 1450], [3030, 1150], [2975, 850], [2945, 600]],
}
JUNGLE = [
    [[980, 1120], [1010, 700], [1060, 420], [1180, 290], [1500, 270], [2250, 250], [2330, 420], [2300, 500], [2120, 610], [1880, 790], [1620, 980], [1420, 1130], [1250, 1180]],
    [[1500, 1290], [1700, 1150], [1980, 950], [2260, 740], [2470, 600], [2850, 640], [2870, 900], [2930, 1200], [2970, 1500], [2920, 1700], [2700, 1790], [2000, 1800], [1560, 1790], [1500, 1740], [1470, 1400]],
]
BADGES = {'TOP': [1040, 270], 'JUNGLE': [1330, 760], 'MIDDLE': [1950, 870], 'UTILITY': [2480, 1900], 'BOTTOM': [3040, 1760]}
EDGE_SHADOW = 0.0
BASE_TINT = 1.0                      # how far the two painted bases take on the colours of the field (their shapes stay)
BASE_KEEP_SAT = 0.14                 # ... but what is clearly coloured (the beam, the nexus, the crystal) keeps its colour
BEAM = (374.5, 150, 448, 110, 190, 377.6)   # the beam of the nexus: its x in the sky, where it is drawn again (y from, to: down to
#                                          the nexus of the real map), where it is measured in the sky (y from, to), its x at the nexus
# The towers of the artwork that are not in the real map (the arches behind the red base, the round tower under the
# blue one) are taken off: each area (artwork pixels) is filled with what lies dx, dy away from it (sky, cliff).
CLONES = [
    ([(712, 100), (900, 96), (905, 285), (872, 285), (858, 196), (712, 194)], 250, 0),
    ([(276, 430), (330, 432), (330, 492), (424, 492), (430, 575), (276, 575)], 160, 0),
]
CRYSTAL_BOX = (790, 140, 845, 205)  # the painted red crystal on the rim of the red base (artwork pixels): painted out, the real map has none there
RECOLOUR = 0.0                       # 0 = the field keeps the colours of the aerial picture (dusky blue snow, dark firs), 1 = the painting's palette
SNOW_LO, SNOW_GAMMA = 0.22, 1.0     # where the darkest snow of the real map starts on the painting's snow ramp, and its curve


def homography(src, dst):
    """3×3 matrix that takes src points to dst points."""
    A = []; b = []
    for (x, y), (u, v) in zip(src, dst):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.append(u)
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.append(v)
    h = np.linalg.solve(np.array(A, float), np.array(b, float))
    return np.append(h, 1).reshape(3, 3)


to_art = homography(REAL, ART)


def art(p):
    """A point of the aerial picture → where it is on the artwork."""
    v = to_art @ np.array([p[0], p[1], 1.0])
    return (v[0] / v[2], v[1] / v[2])


def mask(polys, blur, cut=()):
    m = Image.new('L', (W * 2, H * 2), 0); d = ImageDraw.Draw(m)
    for p in polys: d.polygon([(x * K * 2, y * K * 2) for x, y in p], fill=255)
    for p in cut: d.polygon([(x * K * 2, y * K * 2) for x, y in p], fill=0)
    return m.resize((W, H), Image.LANCZOS).filter(ImageFilter.GaussianBlur(blur * K))


def paint_out_logo(im):
    x0, y0, x1, y1 = LOGO_BOX
    box = np.asarray(im.crop(LOGO_BOX)).astype(np.float32) / 255
    mi = Image.new('L', (x1 - x0, y1 - y0), 0); d = ImageDraw.Draw(mi); o = lambda x, y: (x - x0, y - y0)
    cx, cy, ol, orr, ov, il, iv = LOGO_RING
    d.ellipse([o(cx - ol, cy - ov), o(cx + orr, cy + ov)], fill=255); d.ellipse([o(cx - il, cy - iv), o(cx + il, cy + iv)], fill=0)
    for a, b, c, e in LOGO_RECTS: d.rectangle([o(a, b), o(c, e)], fill=255)
    d.polygon([o(x, y) for x, y in LOGO_FOOT], fill=255)
    mi = mi.filter(ImageFilter.MaxFilter(5)); m = np.asarray(mi) > 0; known = ~m
    def gblur(x, r):
        return np.stack([np.asarray(Image.fromarray((np.clip(x[..., i], 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32) / 255 for i in range(x.shape[-1])], -1)
    k3 = known[..., None].astype(np.float32)
    fill = np.where(known[..., None], box, gblur(box * k3, 10) / np.maximum(gblur(k3, 10), 1e-3))
    for _ in range(250):                                                   # the surroundings flow into the hole
        p = np.pad(fill, ((1, 1), (1, 1), (0, 0)), mode='edge')
        fill = np.where(known[..., None], box, (p[:-2, 1:-1] + p[2:, 1:-1] + p[1:-1, :-2] + p[1:-1, 2:]) / 4)
    fill = np.where(m[..., None], np.clip(fill + np.random.default_rng(1).normal(0, .025, fill.shape), 0, 1), box)
    soft = np.asarray(mi.filter(ImageFilter.GaussianBlur(2))).astype(np.float32)[..., None] / 255
    out = im.copy(); out.paste(Image.fromarray(((box * (1 - soft) + fill * soft) * 255 + .5).astype(np.uint8)), (x0, y0))
    return out


# --- the real map in the perspective of the island (PIL wants the map from output pixels to input pixels) ---
real = paint_out_logo(Image.open(real_path).convert('RGB'))
Hinv = homography([(x * K * SS, y * K * SS) for x, y in ART], REAL)
coeffs = (Hinv / Hinv[2, 2]).flatten()[:8]
warped = real.transform((W * SS, H * SS), Image.PERSPECTIVE, tuple(coeffs), Image.BICUBIC).resize((W, H), Image.LANCZOS)

_raw = Image.open(base_path).convert('RGB')
base = _raw.resize((W, H), Image.LANCZOS)
if _raw.size[0] < W and not OVER:
    # A base that is scaled up here (the 1280×720 JPEG of make-winter-rift.py): its flat dark parts (sky, clouds) show
    # the 8×8 blocks of the compression once it is enlarged. Those are smoothed (only where there is no edge), then
    # the edges are made crisp again. A base that comes in at full size (enlarged with scripts/upscale-art.py, see
    # assets/rift/SOURCE.md) is sharp already and stays as it is.
    _b = np.asarray(base).astype(np.float32)
    _s = np.asarray(base.filter(ImageFilter.GaussianBlur(1.6 * K))).astype(np.float32)
    _e = np.asarray(base.convert('L').filter(ImageFilter.FIND_EDGES).filter(ImageFilter.GaussianBlur(1.5 * K))).astype(np.float32)
    _keep = np.clip((_e - 3) / 10, 0, 1)[..., None]                    # 0 on flat parts, 1 on edges
    base = Image.fromarray(np.clip(_b * _keep + _s * (1 - _keep), 0, 255).astype(np.uint8))
    base = base.filter(ImageFilter.UnsharpMask(radius=1.4 * K, percent=60, threshold=5))
surface = mask([SURFACE], 0.8, KEEP)


def paint_out_crystal(im):
    """The crystal is found by its red (and a margin around it) and filled from the wall behind it, inwards."""
    x0, y0, x1, y1 = (int(v * K) for v in CRYSTAL_BOX)
    box = np.asarray(im.crop((x0, y0, x1, y1))).astype(np.float32) / 255
    red = (box[..., 0] - box[..., 2] > 0.10) & (box[..., 0] > 0.22)
    m = Image.fromarray((red * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(2 * int(3 * K) + 1))
    m = np.asarray(m) > 0
    # each row is filled with the wall a little to the right of the crystal (same row: the arch and its rim run on)
    cols = np.where(m.any(0))[0]; dx = int(cols.max() - cols.min() + 4 * K) if len(cols) else 0
    full = np.asarray(im).astype(np.float32) / 255
    fill = full[y0:y1, x0 + dx:x1 + dx]
    soft = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2 * K))).astype(np.float32)[..., None] / 255
    out = im.copy(); out.paste(Image.fromarray(((box * (1 - soft) + fill * soft) * 255 + .5).astype(np.uint8)), (x0, y0))
    return out


base = paint_out_crystal(base)


def take_off(im):
    """Each area gets the texture (fine detail) of what lies dx, dy away, on top of the light of its own surroundings
    (smoothed in from its edge), so no block or seam shows where it was filled."""
    a = np.asarray(im).astype(np.float32)
    q = 4                                                       # the light is worked out at a quarter of the size
    for poly, dx, dy in CLONES:
        src = np.roll(a, (-int(dy * K), -int(dx * K)), axis=(0, 1))
        hard = np.asarray(mask([poly], 0.5)).astype(np.float32) / 255 > 0.5
        m = np.asarray(mask([poly], 3.0)).astype(np.float32)[..., None] / 255
        sig = 5 * K
        detail = src - np.asarray(Image.fromarray(np.clip(src, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(sig))).astype(np.float32)
        small = np.asarray(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).resize((W // q, H // q), Image.BOX)).astype(np.float32)
        hs = np.asarray(Image.fromarray((hard * 255).astype(np.uint8)).resize((W // q, H // q), Image.BOX).filter(ImageFilter.MaxFilter(3))) > 0
        light = small.copy(); light[hs] = small[~hs].mean(0)
        for _ in range(1500):
            p = np.pad(light, ((1, 1), (1, 1), (0, 0)), mode='edge')
            light = np.where(hs[..., None], (p[:-2, 1:-1] + p[2:, 1:-1] + p[1:-1, :-2] + p[1:-1, 2:]) / 4, small)
        light = np.asarray(Image.fromarray(np.clip(light, 0, 255).astype(np.uint8)).resize((W, H), Image.BICUBIC)).astype(np.float32)
        a = a * (1 - m) + np.clip(light + detail, 0, 255) * m
    return Image.fromarray(np.clip(a + 0.5, 0, 255).astype(np.uint8))


base = take_off(base)

# --- its colours: the palette of the painted winter artwork ---
# The bases stay the painting's own, so the field between them takes the painting's colours: its snow, its firs and
# its ice (the ramps of make-winter-rift.py), read from the brightness of the real map. The fires of the turrets and
# the camps keep their warm light.
spec = importlib.util.spec_from_file_location('winter_rift', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'make-winter-rift.py'))
wr = importlib.util.module_from_spec(spec); spec.loader.exec_module(wr)
a = np.asarray(warped).astype(np.float32) / 255
inside = np.asarray(mask([[art(p) for p in OUTER]], 1.6)).astype(np.float32) / 255
on = (np.asarray(mask([SURFACE], 0.8)).astype(np.float32) / 255 > 0.95) & (inside > 0.95)
L = 0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]
lo, hi = np.percentile(L[on], 2), np.percentile(L[on], 99)
t = np.clip((L - lo) / (hi - lo), 0, 1)
mx, mn = a.max(-1), a.min(-1)
green = np.clip((a[..., 1] - a[..., 0]) * 6, 0, 1) * np.clip((0.55 - t) * 3, 0, 1)    # the firs: green-teal and dark
snow = wr.ramp(np.clip(SNOW_LO + t * (1 - SNOW_LO), 0, 1) ** SNOW_GAMMA, wr.SNOW)
pine = wr.ramp(np.clip(t * 1.6, 0, 1), wr.PINE)
g = snow * (1 - green[..., None]) + pine * green[..., None]
warm = np.clip((a[..., 0] - a[..., 2]) * 3, 0, 1)[..., None]                            # fires keep their colour
g = g * (1 - warm) + np.clip(a * 1.25, 0, 1) * warm
g = a * (1 - RECOLOUR) + g * RECOLOUR
# the walls of the island cast a soft shadow on the edge of the field
edge = np.asarray(mask([SURFACE], 5.5)).astype(np.float32) / 255
shade = 1 - EDGE_SHADOW * (1 - np.clip((edge - 0.5) * 2, 0, 1)) ** 1.5
g = g * shade[..., None]
warped = Image.fromarray((np.clip(g, 0, 1) * 255 + 0.5).astype(np.uint8))
# --- painted over: colours flattened into small brush-like patches, edges sharpened again, so the field has the
# hand of the artwork around it instead of the grain of a screenshot ---
brush = warped.filter(ImageFilter.ModeFilter(5)).filter(ImageFilter.MedianFilter(3)).filter(ImageFilter.SMOOTH_MORE)
brush = brush.filter(ImageFilter.UnsharpMask(radius=2, percent=80, threshold=2))
warped = Image.blend(warped, brush, PAINT)
warped = warped.filter(ImageFilter.UnsharpMask(radius=0.8 * K, percent=45, threshold=2))   # the aerial is a video frame: a little crisper

# --- into the island: everything inside the walls but the two bases, which stay the painting's own ---
field = mask([[art(p) for p in OUTER]], 5.0)        # the whole real map: field, both bases, walls, the forest around
field = Image.fromarray((np.asarray(field).astype(np.float32) * np.clip(inside * 1.2, 0, 1)).astype(np.uint8))
# --- the bases in the colours of the field: their light and dark are matched to the field's, then each brightness
# takes the colour the field has at that brightness. Their drawing stays; only the palette changes ---
bm = np.zeros((H, W), np.float32)
if not OVER:   # the painted bases' walls around the real map take its blue (a finished stage has that already)
    lum = lambda x: x @ np.array([0.299, 0.587, 0.114], np.float32)
    fa = np.asarray(warped).astype(np.float32) / 255
    on_field = np.asarray(field) > 250
    bm = np.asarray(mask(BASES + [SURFACE], 2.0)).astype(np.float32) / 255    # the bases and the painted rim of the field
    bm = np.maximum(bm, np.asarray(mask(BASE_WALLS, 9.0)).astype(np.float32) / 255)
    # the artwork is a small JPEG: smooth its blocks inside the bases before they are recoloured
    soft = np.asarray(base.filter(ImageFilter.GaussianBlur(0.45 * K))).astype(np.float32) / 255
    b = np.asarray(base).astype(np.float32) / 255
    b = b * (1 - bm[..., None]) + soft * bm[..., None]
    cool = (fa[..., 0] - fa[..., 2] < 0.02) & on_field              # the field without its fires: the palette of snow and firs
    Lf, Lb = lum(fa)[cool], lum(b)
    qs = np.linspace(0, 100, 101)
    Lm = Lb.copy()
    for poly in [SURFACE] + BASES:                                  # the rim, then each base matched on its own: light plaza, dark plaza
        one = np.asarray(mask([poly], 2.0)).astype(np.float32) / 255
        Lm = np.where(one > 0.5, np.interp(Lb, np.percentile(Lb[one > 0.95], qs), np.percentile(Lf, qs)), Lm)
    Lm = 0.95 * Lm + 0.05 * Lb
    edges = np.linspace(0, 1, 49); centres = (edges[:-1] + edges[1:]) / 2
    which = np.digitize(Lf, edges) - 1; cols = fa[cool]
    lut, ok = np.zeros((48, 3), np.float32), np.zeros(48, bool)
    for i in range(48):
        sel = which == i
        if sel.sum() > 80: lut[i], ok[i] = np.median(cols[sel], axis=0), True
    col = np.stack([np.interp(Lm, centres[ok], lut[ok, c]) for c in range(3)], -1)
    sat = b.max(-1) - b.min(-1)
    w = (bm * BASE_TINT * (1 - np.clip((sat - BASE_KEEP_SAT) * 6, 0, 1)))[..., None]
    base = Image.fromarray((np.clip(b * (1 - w) + col * w, 0, 1) * 255 + 0.5).astype(np.uint8))
out = Image.composite(warped, base, field)
# --- the beam of the nexus: over the field and the recoloured base it would be cut, so its light is measured in
# the sky (what it adds to the rows there, around its centre) and drawn down again to the nexus over all that ---
src = np.asarray(Image.open(base_path).convert('RGB').resize((W, H), Image.LANCZOS)).astype(np.float32) / 255
bx, by0, by1, sky0, sky1, bx1 = (int(round(v * K)) for v in BEAM)
r = int(12 * K)
rows = src[sky0:sky1, bx - 3 * r:bx + 3 * r + 1]
edge_bg = (rows[:, :r].mean(1, keepdims=True) + rows[:, -r:].mean(1, keepdims=True)) / 2
prof = np.clip(rows - edge_bg, 0, 1).mean(0)[2 * r:-2 * r]                        # (2r+1, 3): the beam across its width
o = np.asarray(out).astype(np.float32) / 255
covered = np.clip(np.asarray(field).astype(np.float32) / 255 + bm, 0, 1)
for y in range(by0, by1):
    x = int(round(bx + (bx1 - bx) * (y - by0) / (by1 - by0)))  # from the beam in the sky to the nexus of the real map
    k = covered[y, x - r:x + r + 1, None] * 1.15
    seg = o[y, x - r:x + r + 1]
    o[y, x - r:x + r + 1] = 1 - (1 - seg) * (1 - np.clip(prof * k, 0, 1))
out = Image.fromarray((np.clip(o, 0, 1) * 255 + 0.5).astype(np.uint8))
# a fine grain over everything, so the dark gradients of the sky do not band
o = np.asarray(out).astype(np.float32) + np.random.default_rng(7).normal(0, 1.1, (H, W, 1)).astype(np.float32)
out = Image.fromarray(np.clip(o + 0.5, 0, 255).astype(np.uint8))
out.save(out_path, 'JPEG', quality=86, subsampling=0, optimize=True, progressive=True)   # full colour resolution: sharp fires and beam
print(out_path, out.size)

# --- the geometry for public/js/positions.js (WINTER): badges in % of the artwork, paths in artwork pixels / 8 ---
u = lambda p: f'{art(p)[0] / 8:.1f} {art(p)[1] / 8:.1f}'
print('\nconst WINTER = {\n  ANCHOR: {')
for k in ('TOP', 'JUNGLE', 'MIDDLE', 'UTILITY', 'BOTTOM'):
    print(f'    {k}: [{round(art(BADGES[k])[0] / 12.8, 1)}, {round(art(BADGES[k])[1] / 7.2, 1)}],')
print('  },\n  LANE: {')
for k in ('TOP', 'MIDDLE', 'BOTTOM', 'UTILITY'):
    print(f"    {k}: 'M" + ' L'.join(u(p) for p in LANES['BOTTOM' if k == 'UTILITY' else k]) + "',")
print('  },\n  JUNGLE_GROUND: [')
for poly in JUNGLE:
    print("    'M" + ' L'.join(u(p) for p in poly) + " Z',")
print('  ],\n  laneWidth: 4.2,\n};')
