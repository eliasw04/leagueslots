# Builds a stage picture: the real Summoner's Rift laid onto the top of the floating island of the stage artwork. Two
# maps: the winter map ("winter": the artwork under snow) and the normal one ("classic": the artwork in its own colours).
#
# The artwork (the client's Summoner's Rift picture, enlarged: public/assets/rift/rift-2560.jpg, rift-3840.jpg) goes
# under snow first for the winter map (grade() of make-winter-rift.py; the snow also tells its rails from the ground,
# for both maps). Its two towers, which the real map does not have, are taken off (TAKE_OFF: the arches with the red
# crystal behind the red base become sky, the round tower under the blue base becomes crag and front wall), and its
# rails are carried on where they stood (PATCH).
#
# A picture of the real map is laid in perspective on the island as it is: the field with both bases, its walls and
# the forest around it, in the picture's own colours, light and detail. Its edges are not cut along a line: up to INNER
# the map is whole, from there to OUTER it thins out the way a forest edge does (what is light in its surroundings,
# the rocks and the snow on the trees, stays a little longer; a slow noise makes the edge uneven), it sinks into the
# night of the artwork towards its edge (NIGHT), and the haze around the map in the picture is never part of it (fog():
# the blue fog of the winter picture, the light green haze and the painted mountains of the normal one). At the back it
# ends under the artwork's rail; at the front the rail and the wall of the artwork stand in front of it (FRONT), in the
# light of the map (rail_tone). The mark a third party put into the winter picture (a logo at the bottom of the field)
# is painted out first (LOGO_*). What differs between the two maps is in MAPS.
#
# The beams of the two nexuses: the blue one of the artwork is drawn on from the sky to the blue nexus of the real
# map (BEAM); the red one is the same light in red, from the top of the picture to the red nexus (RED).
#
# Usage (needs numpy and Pillow):
#   python3 scripts/make-rift-stage.py winter public/assets/rift/rift-2560.jpg winter-map.png public/assets/rift/rift-winter.jpg
#   python3 scripts/make-rift-stage.py winter public/assets/rift/rift-3840.jpg winter-map.png public/assets/rift/rift-winter-3840.jpg 3
#   python3 scripts/make-rift-stage.py classic public/assets/rift/rift-2560.jpg classic-map.png public/assets/rift/rift-classic.jpg
#   python3 scripts/make-rift-stage.py classic public/assets/rift/rift-3840.jpg classic-map.png public/assets/rift/rift-classic-3840.jpg 3
# where winter-map.png and classic-map.png are the pictures of the map (see public/assets/rift/SOURCE.md) and the last
# number the size of the stage picture (2, the default: 2560 × 1440; 3: 3840 × 2160). Then raise the ?v= of the
# pictures in public/js/stage.js (ART).
#
# Everything on the map below (REAL, the edge, the lanes, the badges, the logo) is measured on the winter picture
# (3840 × 2160 pixels). For the picture of another map, `frame` (in MAPS) says where each point of the winter picture
# is in it; it was found by matching the two pictures (the edges of the walls, pits and camps; see SOURCE.md). The
# same picture in another size (a larger copy, or one enlarged with scripts/upscale-art.py) needs nothing new.
#
# The script also prints where the lanes, the jungle and the role badges end up on the stage: that is the REAL_MAP
# geometry in public/js/positions.js (the same for both maps, as both are laid onto the same place). With a picture
# from another camera, measure REAL (and the lanes) anew, run the script and copy the printed geometry over.
import importlib.util, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

theme, base_path, real_path, out_path = sys.argv[1:5]
# the stage picture is 1280×720 times K: 2 → 2560×1440, 3 → 3840×2160 (for large and dense screens); coordinates on
# the artwork are in its 1280×720
K = float(sys.argv[5]) if len(sys.argv) > 5 else 2.0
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
# The top of the island in the artwork (artwork pixels): under the map it is darkened, so no white snow shows where
# the map thins out.
SURFACE = [[440, 197], [700, 195], [838, 196], [842, 236], [878, 432], [877, 458], [866, 476], [700, 481], [520, 484], [432, 487], [336, 488], [350, 400], [396, 240], [420, 208]]
# The towers of the artwork that the real map does not have (artwork pixels): each area is filled with what lies
# dx, dy away from it, its light matched to its border (where the border lies under the map, it does not count).
TAKE_OFF = [
    # the arches, the crystal and the round wall behind the red base → the sky to the right of them
    ([(722, 150), (735, 128), (790, 102), (850, 98), (898, 116), (918, 150), (922, 200), (910, 232), (880, 240), (858, 230), (850, 200), (840, 193), (722, 193)], 250, 0,
     [[(700, 193), (845, 193), (848, 260), (700, 260)]]),
    # the round tower under the blue base: its upper left part → the crag above it ...
    ([(286, 404), (340, 400), (352, 440), (350, 470), (286, 470)], 0, -85, [SURFACE]),
    # ... and its body below the front rail → the front wall four arches further right (55.75 px each; the light rock
    # right of the tower stays)
    ([(292, 470), (446, 470), (446, 540), (436, 548), (436, 720), (292, 720)], 223, 0, [SURFACE, [(286, 380), (460, 380), (460, 470), (286, 470)]]),
]
# Pieces copied as they are (artwork pixels; dx, dy; fading out between two x, if given): the back rail runs on where
# the arches stood and fades into the dark; the front rail where the artwork's own trees stood in front of it.
PATCH = [
    ([(722, 179), (858, 179), (858, 193), (722, 193)], -150, 0, (836, 858)),
    ([(736, 471), (860, 471), (860, 488), (736, 488)], -223, 0, None),
]
# The front rail and the wall under it stand in front of the map (x from, to; the top of the rail's stones; below
# that line all is wall): in that band all that is not snow (snow is lighter than FRONT_SNOW) is rail.
FRONT = (290, 862, 470.5, 486)
FRONT_SNOW = (0.74, 0.84)
# The map, in the picture's pixels: whole up to INNER, thinning out to OUTER (beyond the picture's frame it is
# mirrored, so its edge is never the frame). FIELD is the field with its walls: no haze in there (fog()).
INNER = [(1160, 34), (2990, 34), (3050, 120), (3090, 300), (3100, 500), (3130, 700), (3180, 900), (3230, 1100), (3260, 1300),
         (3270, 1500), (3250, 1650), (3180, 1800), (3060, 1960), (2960, 2060), (2000, 2108), (900, 2118), (520, 2125),
         (420, 2040), (440, 1900), (490, 1700), (530, 1500), (560, 1300), (590, 1150), (620, 1000), (650, 850), (690, 700),
         (740, 560), (820, 420), (930, 280), (1050, 140)]
OUTER = [(1100, -6), (3040, -6), (3200, 150), (3260, 400), (3240, 700), (3300, 950), (3370, 1200), (3400, 1450), (3380, 1650),
         (3300, 1850), (3200, 2000), (3120, 2165), (2000, 2170), (520, 2170), (300, 2170), (230, 2050), (280, 1850), (340, 1650),
         (380, 1450), (400, 1250), (410, 1050), (440, 850), (500, 700), (580, 560), (700, 380), (850, 200), (980, 60)]
FIELD = [[1140, 95], [2962, 70], [3010, 440], [3140, 770], [3245, 1459], [3215, 1640], [3100, 1800], [2930, 1990], [2890, 2085], [2000, 2105], [505, 2125], [575, 1650], [650, 1210], [700, 1000], [880, 260]]
LUM, NOISE, SOFT = 0.30, 0.05, 0.36  # how much light parts stay longer, how uneven the edge is, how soft
NIGHT, NIGHT_T = 0.65, (0.1, 0.9)  # how dark the edge gets, and over which part of the way out

# The logo a leaks channel put into the picture (bottom centre of the field), in the picture's pixels: the ring of
# its D, the stem and foot of its L and the word written downwards next to it. It is painted out from its
# surroundings before anything else happens.
LOGO_BOX = (1815, 1880, 2030, 2024)
LOGO_RING = (1900, 1953, 66, 62, 66, 44, 47)       # centre, outer left/right/vertical radius, inner radii
LOGO_RECTS = [(1856, 1893, 1897, 2018), (1980, 1892, 2008, 2021)]
LOGO_FOOT = [(1850, 1990), (1955, 1990), (1945, 2020), (1850, 2020)]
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
# The beam of the blue nexus in the artwork: its x in the sky, the rows where its light is measured (from, to), the row
# from which it is drawn on, and the blue nexus of the real map it is drawn down to (x, y).
BEAM = (374.5, 110, 190, 150, (377.7, 446.4))
BEAM_GAIN = 1.15
# The red beam: the red nexus of the real map; its width against the blue one (it stands farther back), its light,
# its colour in the core and in the glow, and the glow at its foot (radii, colour).
RED = (797.3, 214.2)
RED_SCALE, RED_GAIN = 0.9, 2.0
RED_CORE, RED_EDGE = (1.0, 0.36, 0.28), (1.0, 0.16, 0.13)
RED_GLOW, RED_GLOW_COL = (10, 6), (0.35, 0.08, 0.06)

# What differs between the two maps:
#   snow          the artwork goes under snow
#   size, frame   the size this map's picture was measured at, and where a point of the winter picture lies in it
#                 (a 3×3 matrix; None: the picture is the winter picture itself). The same picture in another size
#                 is scaled to it.
#   away          areas of this map's picture (its pixels at `size`) that are never part of the map, like the haze
#   logo          the logo in the picture is painted out
#   surface_dark  the colour the top of the island turns to under the map
#   rail_tone     the front rail's stones in the light of the map
MAPS = {
    'winter': dict(snow=True, size=None, frame=None, away=[], logo=True, surface_dark=(0.07, 0.10, 0.14),
                   rail_tone=(0.62, 0.72, 0.88)),
    'classic': dict(snow=False, size=(1200, 798),
                    frame=[[0.322296545, 0.037654815, -45.8583908], [0.000272877, 0.343484804, 49.1852722],
                           [4.70654e-07, 4.8985e-05, 1.0]],
                    # the lit ledge of grass and rock behind the top left corner of the field (bright against the
                    # dark rail of the artwork)
                    away=[[(286, 47), (302, 47), (352, 58), (404, 56), (406, 70), (374, 76), (362, 90), (354, 96), (330, 97), (302, 92), (286, 82)]],
                    logo=False, surface_dark=(0.03, 0.05, 0.04), rail_tone=(1.0, 1.0, 1.0)),
}
MAP = MAPS[theme]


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


f32 = lambda im: np.asarray(im).astype(np.float32) / 255
lum = lambda a: a @ np.array([0.299, 0.587, 0.114], np.float32)


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def mask(polys, blur=0.0, size=None, k=None):
    """Polygons (artwork pixels) → a mask 0..1 of the stage (or of `size` at scale k), optionally blurred (artwork px)."""
    k = K if k is None else k
    w, h = size or (W, H)
    m = Image.new('L', (w * 2, h * 2), 0); d = ImageDraw.Draw(m)
    for p in polys: d.polygon([(x * k * 2, y * k * 2) for x, y in p], fill=255)
    m = m.resize((w, h), Image.BOX)
    if blur: m = m.filter(ImageFilter.GaussianBlur(blur * k))
    return f32(m)


def _box(a, r, axis):
    pw = [(0, 0)] * a.ndim; pw[axis] = (r + 1, r)
    c = np.cumsum(np.pad(a, pw, mode='edge'), axis=axis, dtype=np.float64)
    n = a.shape[axis]
    return ((np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=axis) - np.take(c, np.arange(n), axis=axis)) / (2 * r + 1)).astype(np.float32)


def gblur(a, s):
    """Gaussian blur of a float array (three box passes), s in stage pixels."""
    a = a.astype(np.float32)
    if s <= 0.3: return a
    r = max(int(round((np.sqrt(4 * s * s + 1) - 1) / 2)), 1)
    for _ in range(3): a = _box(_box(a, r, 0), r, 1)
    return a


def resize(a, size, method=Image.BICUBIC):
    """Float array (H,W) or (H,W,C) → size (w, h)."""
    if a.ndim == 3: return np.stack([resize(a[..., c], size, method) for c in range(a.shape[-1])], -1)
    return np.asarray(Image.fromarray(a.astype(np.float32), 'F').resize(size, method))


def take_off(img, poly, dx, dy, free):
    """The area (artwork pixels) gets what lies dx, dy away from it, plus a smooth membrane that takes up the
    difference along its border (Poisson cloning: no seam, the light runs on). Where the border lies in `free`, it
    does not count (no flux there: that part is covered later anyway). Solved coarse to fine."""
    src = np.roll(img, (-int(round(dy * K)), -int(round(dx * K))), axis=(0, 1))
    R = mask([poly]) > 0.5
    ys, xs = np.where(R); m = int(32 * K)
    y0, y1, x0, x1 = max(ys.min() - m, 0), min(ys.max() + m, H), max(xs.min() - m, 0), min(xs.max() + m, W)
    D = gblur((img - src)[y0:y1, x0:x1], 0.6 * K); r = R[y0:y1, x0:x1]
    fr = (mask(free) > 0.5)[y0:y1, x0:x1] & ~r
    M = None
    for step, its in ((8, 1500), (2, 900), (1, 500)):        # artwork pixels per cell, iterations
        q = max(int(round(step * K)), 1); h, w = (y1 - y0) // q, (x1 - x0) // q
        Ds = resize(D, (w, h), Image.BOX); rs = resize(r.astype(np.float32), (w, h), Image.BOX) > 0.02
        fs = (resize(fr.astype(np.float32), (w, h), Image.BOX) > 0.5) & ~rs
        ok = np.pad((~fs).astype(np.float32), 1)[..., None]
        n = ok[:-2, 1:-1] + ok[2:, 1:-1] + ok[1:-1, :-2] + ok[1:-1, 2:]
        Ms = Ds.copy() if M is None else resize(M, (w, h), Image.BILINEAR)
        if M is None: Ms[rs] = Ds[~rs & ~fs].mean(0)
        for _ in range(its):
            p = np.pad(Ms, ((1, 1), (1, 1), (0, 0)), mode='edge') * ok
            Ms = np.where(rs[..., None], (p[:-2, 1:-1] + p[2:, 1:-1] + p[1:-1, :-2] + p[1:-1, 2:]) / np.maximum(n, 1), Ds)
        M = Ms
    a = mask([poly], 0.8)[y0:y1, x0:x1, None]
    out = img.copy()
    out[y0:y1, x0:x1] = img[y0:y1, x0:x1] * (1 - a) + np.clip(src[y0:y1, x0:x1] + resize(M, (x1 - x0, y1 - y0)), 0, 1) * a
    return out


def dist(inside, maxd):
    """Distance (pixels, octagonal) from the True pixels, up to maxd."""
    d = np.full(inside.shape, maxd, np.float32); d[inside] = 0; cur = inside.copy()
    for i in range(1, maxd):
        p = np.pad(cur, 1)
        g = p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:] | cur
        if i % 2 == 0: g = g | p[:-2, :-2] | p[:-2, 2:] | p[2:, :-2] | p[2:, 2:]
        d[g & ~cur] = i; cur = g
    return d


def fog(mp):
    """The haze around the map in its picture (0..1 on the stage), which is never part of the map."""
    if theme == 'winter':
        # a bright, saturated blue: blue minus red above 0.58 .. 0.68 (the map itself stays below)
        return smooth(0.58, 0.68, gblur(mp[..., 2] - mp[..., 0], 0.8 * K))
    # the normal map: a light green haze and the painted mountains behind it: light, green and not yellow (the glow
    # of the blue fountain is yellow-green), and wide (the lamps on the walls are small)
    L, g = gblur(lum(mp), 0.8 * K), gblur(mp[..., 1:] - mp[..., :1], 0.8 * K)
    f = smooth(0.30, 0.45, L) * smooth(0.05, 0.12, g[..., 0]) * smooth(-0.07, -0.02, g[..., 1])
    wide = Image.fromarray((f * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(int(4 * K) + 1)).filter(ImageFilter.MaxFilter(int(6 * K) + 1))
    return np.minimum(f, gblur(f32(wide), 1.0 * K))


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


# --- the artwork (under snow for the winter map), its towers taken off ---
spec = importlib.util.spec_from_file_location('winter_rift', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'make-winter-rift.py'))
wr = importlib.util.module_from_spec(spec); spec.loader.exec_module(wr)
artwork = Image.open(base_path).convert('RGB').resize((W, H), Image.LANCZOS)
graded = wr.grade(artwork).astype(np.float32)
sky = graded if MAP['snow'] else f32(artwork)          # the artwork as it is shown (the beam is measured in it)
# the snowy one is carried along in any case: it tells the rails from the ground (FRONT)
base = graded.copy() if MAP['snow'] else np.concatenate([sky, graded], -1)
for poly, dx, dy, free in TAKE_OFF:
    base = take_off(base, poly, dx, dy, free)
for poly, dx, dy, fade in PATCH:
    src = np.roll(base, (-int(round(dy * K)), -int(round(dx * K))), axis=(0, 1))
    a = mask([poly], 0.6)
    if fade: a = a * (1 - smooth(fade[0] * K, fade[1] * K, np.arange(W, dtype=np.float32)))[None, :]
    base = base * (1 - a[..., None]) + src * a[..., None]
# the front rail and the wall under it: all in the band that is not snow, and everything below it
x0r, x1r, yt, yb = FRONT
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32) / K
front = (1 - smooth(FRONT_SNOW[0], FRONT_SNOW[1], gblur(lum(base[..., -3:]), 0.4 * K))) * smooth(yt - 1, yt + 1, yy)
front = np.maximum(front, smooth(yb - 1.5, yb + 1.5, yy)) * smooth(x0r - 3, x0r + 3, xx) * (1 - smooth(x1r - 3, x1r + 3, xx))
base = base[..., :3]
band = (front * smooth(yt - 2, yt, yy) * (1 - smooth(yb - 6, yb - 3, yy)))[..., None]
base = base * (1 - band) + base * np.array(MAP['rail_tone'], np.float32) * band
top = (mask([SURFACE], 2.0) * (1 - front))[..., None]
base = base * (1 - top) + (base * 0.25 + np.array(MAP['surface_dark'], np.float32) * 0.75) * top
del yy, xx

# --- the real map in the perspective of the island, mirrored beyond its frame (PIL wants the map from output pixels to
# input pixels: the stage → the winter picture → this picture) ---
pic = Image.open(real_path).convert('RGB')
if MAP['logo']: pic = paint_out_logo(pic)
pw, ph = pic.size
P = int(round(300 * pw / 3840))
real = Image.fromarray(np.pad(np.asarray(pic), ((P, P), (P, P), (0, 0)), mode='symmetric'))
to_pic = np.eye(3) if MAP['frame'] is None else np.diag([pw / MAP['size'][0], ph / MAP['size'][1], 1.0]) @ np.array(MAP['frame'])
Hinv = np.array([[1, 0, P], [0, 1, P], [0, 0, 1.0]]) @ to_pic @ homography([(x * K * SS, y * K * SS) for x, y in ART], REAL)
coeffs = (Hinv / Hinv[2, 2]).flatten()[:8]
mp = f32(real.transform((W * SS, H * SS), Image.PERSPECTIVE, tuple(coeffs), Image.BICUBIC).resize((W, H), Image.LANCZOS))

# --- where it is: whole up to INNER, thinning out to OUTER (t: 0 at INNER, 1 at OUTER; worked out on the artwork's 1280×720) ---
A = lambda poly: [art(p) for p in poly]
inner = mask([A(INNER)], size=(1280, 720), k=1) > 0.5
outer = mask([A(OUTER)], size=(1280, 720), k=1) > 0.5
d_in, d_out = dist(inner, 160), dist(~outer, 160)
t = gblur(np.clip(resize(d_in / np.maximum(d_in + d_out, 1e-3), (W, H), Image.BILINEAR), 0, 1), 1.5 * K)
# the haze around the map in the picture is never part of it
haze = gblur(f32(Image.fromarray((fog(mp) * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3))), 1.0 * K)
haze = haze * (1 - mask([A(FIELD)], 2.0))
if MAP['away']:
    back = np.linalg.inv(np.array(MAP['frame']))                        # this picture → the winter picture
    w_of = lambda p: (lambda v: (v[0] / v[2], v[1] / v[2]))(back @ np.array([p[0], p[1], 1.0]))
    haze = np.maximum(haze, mask([A([w_of(p) for p in poly]) for poly in MAP['away']], 1.5))
# the edge: what is light in its surroundings stays a little longer, and a slow noise makes it uneven
L = lum(mp)
rng = np.random.default_rng(3)
nz = resize(rng.normal(0, 1, (H // int(6 * K) + 2, W // int(6 * K) + 2)).astype(np.float32), (W, H))
nz = nz / max(nz.std(), 1e-3)
alpha = smooth(0.5 - SOFT, 0.5 + SOFT, (1 - t) + LUM * (L - gblur(L, 5 * K)) + NOISE * nz) * (1 - haze) * (1 - front)
# towards its edge the map sinks into the night of the artwork; the video frame a touch crisper
mp = mp * (1 - NIGHT * smooth(NIGHT_T[0], NIGHT_T[1], t))[..., None]
mp = np.clip(mp + (mp - gblur(mp, 0.8 * K)) * 0.45, 0, 1)
out = base * (1 - alpha[..., None]) + mp * alpha[..., None]

# --- the beams: the light of the blue one is measured in the sky (what it adds to the rows there, around its centre) ---
r = int(12 * K)
bx = int(round(BEAM[0] * K))
rows = sky[int(BEAM[1] * K):int(BEAM[2] * K), bx - 3 * r:bx + 3 * r + 1]
bg = (rows[:, :r].mean(1, keepdims=True) + rows[:, -r:].mean(1, keepdims=True)) / 2
prof = np.clip(rows - bg, 0, 1).mean(0)[2 * r:-2 * r]                    # (2r+1, 3): the beam across its width
prof = np.clip(prof - prof[[0, -1]].mean(0), 0, 1) * (np.cos(np.linspace(-np.pi / 2, np.pi / 2, 2 * r + 1)) ** 2)[:, None]   # down to 0 at its sides


def draw_beam(o, prof, x_of_y, y0, y1, weight):
    for y in range(y0, y1):
        x = int(np.floor(x_of_y(y)))
        seg = o[y, x - r:x + r + 1]
        o[y, x - r:x + r + 1] = 1 - (1 - seg) * (1 - np.clip(prof * weight(y, x), 0, 1))
    return o


# blue: over all that covers the painted beam now (the map), eased onto the nexus of the real map
by0, by1, bx1 = int(BEAM[3] * K), int(BEAM[4][1] * K), BEAM[4][0] * K
out = draw_beam(out, prof, lambda y: bx + (bx1 - bx) * ((y - by0) / (by1 - by0)) ** 2, by0, by1,
                lambda y, x: alpha[y, x - r:x + r + 1, None] * BEAM_GAIN)
# red: the same light in red, from the top of the picture down to the red nexus
c = lum(np.clip(prof, 0, 1))                                                  # the light of the beam across it
cf = ((c / c.max()) ** 2)[:, None]                                            # 1 in its core, 0 in its glow
red = c[:, None] * (np.array(RED_EDGE) * (1 - cf) + np.array(RED_CORE) * cf) * RED_GAIN
xs = np.arange(-r, r + 1, dtype=np.float32)
red = np.stack([np.interp(xs / RED_SCALE, xs, red[:, i], left=0, right=0) for i in range(3)], -1)
rx, ry = RED[0] * K, int(RED[1] * K)
out = draw_beam(out, red, lambda y: rx, 0, ry, lambda y, x: 1.0)
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
g = np.exp(-(((xx - rx) / (RED_GLOW[0] * K)) ** 2 + ((yy - ry) / (RED_GLOW[1] * K)) ** 2))
out = 1 - (1 - out) * (1 - g[..., None] * np.array(RED_GLOW_COL, np.float32))
del yy, xx, g
# a fine grain over everything, so the dark gradients of the sky do not band
out = np.clip(out + rng.normal(0, 1.1 / 255, (H, W, 1)).astype(np.float32), 0, 1)
out = Image.fromarray((out * 255 + 0.5).astype(np.uint8))
out.save(out_path, 'JPEG', quality=86, subsampling=0, optimize=True, progressive=True)   # full colour resolution: sharp fires and beams
print(out_path, out.size)

# --- the geometry for public/js/positions.js (REAL_MAP): badges in % of the artwork, paths in artwork pixels / 8 ---
u = lambda p: f'{art(p)[0] / 8:.1f} {art(p)[1] / 8:.1f}'
print('\nconst REAL_MAP = {\n  ANCHOR: {')
for k in ('TOP', 'JUNGLE', 'MIDDLE', 'UTILITY', 'BOTTOM'):
    print(f'    {k}: [{round(art(BADGES[k])[0] / 12.8, 1)}, {round(art(BADGES[k])[1] / 7.2, 1)}],')
print('  },\n  LANE: {')
for k in ('TOP', 'MIDDLE', 'BOTTOM', 'UTILITY'):
    print(f"    {k}: 'M" + ' L'.join(u(p) for p in LANES['BOTTOM' if k == 'UTILITY' else k]) + "',")
print('  },\n  JUNGLE_GROUND: [')
for poly in JUNGLE:
    print("    'M" + ' L'.join(u(p) for p in poly) + " Z',")
print('  ],\n  laneWidth: 4.2,\n};')
