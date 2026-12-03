"""Blood Moon and High Noon: the classic stage picture (rift.jpg, Riot's client artwork) regraded, with details drawn
onto it. Same proportions and geometry as rift.jpg, so everything on the stage keeps its place (positions.js).
Usage (needs numpy and Pillow): python3 scripts/make-theme-rift.py public/assets/rift/rift.jpg public/assets/rift
Writes rift-bloodmoon.jpg and rift-highnoon.jpg (1920 x 1080). After a change raise their ?v= in public/js/stage.js.

How it works: hue, saturation and brightness say what a pixel is (forest, lane, river, the red crystal, the blue beam);
each class gets the theme's colours while the painting's own shading stays. The sky, what stands around the island and
the details on the field (lanterns, rails, a small train) are drawn in the picture's own 1280 x 720 coordinates; K
scales them up. The field's corners (QUAD) give map coordinates, so lines can follow the lanes in perspective.
Everything is seeded: the same input gives the same picture."""
import random, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageChops

if len(sys.argv) < 3:
    sys.exit(__doc__)
K = 2
SRC0 = Image.open(sys.argv[1]).convert('RGB')
VW, VH = SRC0.size
W, H = VW * K, VH * K
A = np.asarray(SRC0.resize((W, H), Image.LANCZOS)).astype(np.float32) / 255
R, G, B = A[..., 0], A[..., 1], A[..., 2]
mx, mn = A.max(-1), A.min(-1)
S = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
dd = np.maximum(mx - mn, 1e-6)
HUE = np.where(mx == R, ((G - B) / dd) % 6, np.where(mx == G, (B - R) / dd + 2, (R - G) / dd + 4)) * 60
LUM = 0.299 * R + 0.587 * G + 0.114 * B
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32) / K            # picture coordinates of every pixel

def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def arr(im): return np.asarray(im).astype(np.float32) / 255
def blur(m, r):
    return arr(Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r * K)))
def hexc(h):
    h = h.lstrip('#'); return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255
def ramp(t, stops):
    t = np.clip(t, 0, 1); xs = np.linspace(0, 1, len(stops)); cs = np.array([hexc(c) for c in stops])
    return np.stack([np.interp(t, xs, cs[:, i]) for i in range(3)], -1)
def screen(a, b): return 1 - (1 - np.clip(a, 0, 1)) * (1 - np.clip(b, 0, 1))
def over(o, mask, col, k=1.0):
    m = (np.clip(mask, 0, 1) * k)[..., None]; return o * (1 - m) + (hexc(col) if isinstance(col, str) else col) * m
def disc(cx, cy, r, soft=1.5): return np.clip((r - np.hypot(xx - cx, yy - cy)) / soft, 0, 1)
def lit(mask, col, r1=4, r2=16, k1=1.2, k2=.7):
    m = np.clip(mask + blur(mask, r1) * k1 + blur(mask, r2) * k2, 0, 1); return m[..., None] * (hexc(col) if isinstance(col, str) else col)
def canvas(mode='L'): return Image.new(mode, (W, H), 0)
def sp(pts): return [(x * K, y * K) for x, y in pts]
def poly(pts, soft=1.0):
    im = canvas(); ImageDraw.Draw(im).polygon(sp(pts), fill=255); return arr(im.filter(ImageFilter.GaussianBlur(soft * K)))
def fbm(seed, scales=(12, 28, 60, 130), weights=(.15, .25, .3, .3)):
    rng = np.random.default_rng(seed); out = np.zeros((H, W), np.float32)
    for s, w in zip(scales, weights):
        small = Image.fromarray(rng.random((VH // s + 2, VW // s + 2)).astype(np.float32), 'F'); out += np.asarray(small.resize((W, H), Image.BICUBIC)) * w
    return np.clip((out - out.min()) / (out.max() - out.min()), 0, 1)

def homography(src, dst):
    M = []
    for (x, y), (u, v) in zip(src, dst): M += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
    h = np.linalg.solve(np.array(M, np.float64), np.array([c for p in dst for c in p], np.float64)); return np.append(h, 1).reshape(3, 3)

# ---- the classic stage (rift.jpg, 1280 x 720): the field's corners and map coordinates for every pixel
QUAD = [(421, 190), (851, 184), (888, 481), (336, 481)]
UNIT = [(0, 0), (1, 0), (1, 1), (0, 1)]
TO_IMG = homography(UNIT, QUAD); TO_MAP = homography(QUAD, UNIT)
def P(u, v):
    x, y, w = TO_IMG @ np.array([u, v, 1.0]); return (x / w, y / w)
den = TO_MAP[2, 0] * xx + TO_MAP[2, 1] * yy + TO_MAP[2, 2]
U = (TO_MAP[0, 0] * xx + TO_MAP[0, 1] * yy + TO_MAP[0, 2]) / den
V = (TO_MAP[1, 0] * xx + TO_MAP[1, 1] * yy + TO_MAP[1, 2]) / den
ISLAND_PTS = [(423, 191), (700, 183), (706, 185), (846, 185), (848, 238), (885, 440), (881, 463), (866, 478), (521, 480), (500, 500), (440, 525), (350, 525), (337, 470), (344, 410), (357, 400), (402, 216)]
FIELD = poly(ISLAND_PTS, 1.5)
ISLE = poly([(215, 215), (420, 150), (760, 110), (900, 120), (960, 280), (1150, 420), (1220, 720), (110, 720), (130, 470), (230, 330)], 28)
BACK = np.clip(1 - ISLE * 1.5, 0, 1)
def band(x, lo, hi, soft): return np.clip((x - lo) / soft, 0, 1) * np.clip((hi - x) / soft, 0, 1)
LAND = np.maximum(FIELD, poly([(135, 455), (235, 465), (290, 540), (300, 610), (290, 680), (240, 720), (120, 720), (110, 600)], 5))
LAND = np.maximum(LAND, np.maximum(poly([(430, 540), (500, 555), (520, 640), (430, 650)], 5), poly([(800, 478), (872, 470), (880, 512), (800, 515)], 5)))
SATOK = smooth(.14, .30, S) * smooth(.05, .13, LUM)
TREES = blur(band(HUE, 66, 172, 14) * SATOK * LAND, .5)
SAND = blur(band(HUE, 22, 84, 12) * SATOK * FIELD * (1 - np.clip(TREES * 2, 0, 1)), .5)
WATER = blur(band(HUE, 150, 222, 14) * SATOK * smooth(.2, .34, blur(LUM, 1.6)) * FIELD, .5)
ENERGY = blur(band(HUE, 150, 230, 14) * SATOK * (1 - FIELD), .5)          # the blue beam and wisps around the island
CRYSTAL = blur(((HUE < 24) | (HUE > 336)) * smooth(.35, .6, S) * poly([(785, 130), (845, 130), (850, 212), (780, 212)], 4), .5)
ROCK = ISLE * (1 - FIELD) * smooth(.06, .35, LUM)
LIGHTS = np.zeros((H, W), np.float32)
def chaikin(pts, n=3):
    for _ in range(n):
        out = [pts[0]]
        for a, b in zip(pts, pts[1:]): out += [(a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25), (a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75)]
        pts = out + [pts[-1]]
    return pts
def stroke(uv, width, soft=.6, field=True):
    im = canvas(); ImageDraw.Draw(im).line(sp([P(u, v) for u, v in uv]), fill=255, width=max(1, int(round(width * K))), joint='curve')
    m = arr(im.filter(ImageFilter.GaussianBlur(soft * K))); return m * FIELD if field else m
def along(uv, step):
    out = []; carry = 0
    for a, b in zip(uv, uv[1:]):
        d = np.hypot(b[0] - a[0], b[1] - a[1]); t = carry
        while t < d: out.append((a[0] + (b[0] - a[0]) * t / d, a[1] + (b[1] - a[1]) * t / d, (b[0] - a[0]) / d, (b[1] - a[1]) / d)); t += step
        carry = t - d
    return out
def dots(points, r):
    im = canvas(); dr = ImageDraw.Draw(im)
    for u, v in points:
        x, y = P(u, v); q = r * (.75 + .5 * v); dr.ellipse(sp([(x - q, y - q), (x + q, y + q)]), fill=255)
    return arr(im.filter(ImageFilter.GaussianBlur(.5 * K))) * FIELD
def ring_uv(cu, cv, r, n=48): return [(cu + r * np.cos(a), cv + r * np.sin(a)) for a in np.linspace(0, 2 * np.pi, n + 1)]
def bars(uv, step, fn, width):
    im = canvas(); dr = ImageDraw.Draw(im)
    for i, (u, v, du, dv) in enumerate(along(uv, step)):
        h = fn(i); dr.line(sp([P(u - dv * h, v + du * h), P(u + dv * h, v - du * h)]), fill=255, width=int(width * K))
    return arr(im.filter(ImageFilter.GaussianBlur(.4 * K))) * FIELD
def scatter(rng, n, cols, size, region=None, y0=0, y1=None, streak=0):
    im = canvas('RGB'); dr = ImageDraw.Draw(im)
    for _ in range(n):
        x, y = rng.uniform(0, VW), rng.uniform(y0, y1 or VH); f = rng.uniform(.45, 1); c = tuple(int(v * 255 * f) for v in hexc(rng.choice(cols))); q = rng.uniform(.5, 1) * size
        if streak: dr.line(sp([(x, y), (x + streak * q, y + streak * q * .6)]), fill=c, width=max(1, int(q * K * .6)))
        else: dr.ellipse(sp([(x - q, y - q), (x + q, y + q)]), fill=c)
    L = arr(im); return L if region is None else L * region[..., None]
def rgb_glow(L, r, k): return np.clip(np.stack([blur(L[..., i], r) for i in range(3)], -1) * k, 0, 1)


# ---- the two themes
TOP = chaikin([(.07, .8), (.05, .2), (.075, .09), (.2, .06), (.8, .062)])
BOT = chaikin([(.3, .945), (.82, .945), (.92, .92), (.955, .82), (.95, .25)])
MID = [(.2, .845), (.82, .225)]
ONLANE = smooth(.2, .45, blur(SAND, 2.5))
ONSAND = smooth(.35, .6, blur(SAND, 1.5))                      # lanterns and rails only where the painted lanes are
Vs = blur(mx, .5)
ENERGY = ENERGY * smooth(.3, .52, blur(mx, 1.2))                 # only the bright beam and wisps (dark sky has no true hue)

_far = np.clip(1 - ISLE * 1.3, 0, 1)                           # far from the island the source is coarse: read it softly
LUMS = LUM * (1 - _far) + blur(LUM, 5) * _far
def base(sky, gain=1.4, gamma=.9):
    return ramp(np.clip(LUMS * gain + .01, 0, 1) ** gamma, sky)
def paint(o, mask, stops, gain=1.2):
    m = np.clip(mask, 0, 1)[..., None]; return o * (1 - m) + ramp(np.clip(Vs * gain, 0, 1), stops) * m
def rim(o, lx, ly, col, reach=900, k=.6):
    fall = np.clip(1 - np.hypot(xx - lx, yy - ly) / reach, 0, 1) ** 1.4; return screen(o, (ROCK * fall * k)[..., None] * hexc(col))

def blood_moon():
    rng = random.Random(3); cx, cy, r = 985, 190, 140
    o = base(['#050203', '#1c090c', '#5e3d3b', '#f0dccf'])
    moon = disc(cx, cy, r, 1.6); tex = fbm(5, (6, 14, 34, 80), (.2, .3, .3, .2))
    body = moon[..., None] * ramp(np.clip(.55 + (tex - .5) * .9 - np.hypot(xx - cx + 48, yy - cy + 40) / 720, 0, 1), ['#4a0407', '#b01218', '#f0463c', '#ff8a6a'])
    o = screen(o, body * np.clip(BACK * 1.5 + .1, 0, 1)[..., None]); o = screen(o, (blur(moon, 72) * BACK * .9)[..., None] * hexc('#ff2a22'))
    cl = smooth(.5, .8, fbm(8, (30, 70, 160), (.3, .4, .3))) * np.clip(1 - np.abs(yy - 228) / 90, 0, 1) * BACK
    o = over(o, cl, '#1a0508', .7)
    st = scatter(rng, 340, ['#ffd9cc', '#ff8a7a'], .6, y1=380); o = screen(o, st * BACK[..., None] * .7)
    sil = canvas(); dsl = ImageDraw.Draw(sil)                 # tiered towers on the far cliffs
    for x0, by, levels, w0 in ((118, 372, 5, 34), (190, 396, 3, 26), (1170, 430, 4, 30)):
        for i in range(levels):
            w = w0 - i * 5; y = by - i * 24
            dsl.polygon(sp([(x0 - w, y), (x0 + w, y), (x0 + w * .5, y - 10), (x0 - w * .5, y - 10)]), fill=255); dsl.rectangle(sp([(x0 - w * .42, y - 24), (x0 + w * .42, y - 10)]), fill=255)
        dsl.line(sp([(x0, by - levels * 24), (x0, by - levels * 24 - 18)]), fill=255, width=2 * K)
    o = over(o, arr(sil.filter(ImageFilter.GaussianBlur(.5 * K))) * np.clip(BACK * 1.6, 0, 1), '#0e0305', .9)
    br = canvas(); dbr = ImageDraw.Draw(br); leaves = []      # a bare branch with red leaves in front
    def branch(x, y, ang, ln, wd, depth):
        x2, y2 = x + np.cos(ang) * ln, y + np.sin(ang) * ln; dbr.line(sp([(x, y), (x2, y2)]), fill=255, width=max(1, int(wd * K)))
        if depth == 0: leaves.append((x2, y2)); return
        for da in (rng.uniform(-.55, -.15), rng.uniform(.15, .6)): branch(x2, y2, ang + da, ln * rng.uniform(.62, .8), wd * .62, depth - 1)
    branch(-8, 30, .3, 120, 7, 5); branch(-8, 118, .05, 90, 5, 4)
    o = over(o, arr(br.filter(ImageFilter.GaussianBlur(.35 * K))), '#0a0203', .95)
    lv = canvas('RGB'); dlv = ImageDraw.Draw(lv)
    for x, y in leaves:
        for _ in range(3):
            q = rng.uniform(1.6, 3.6); ox, oy = rng.uniform(-7, 7), rng.uniform(-6, 7); dlv.ellipse(sp([(x + ox - q, y + oy - q * .6), (x + ox + q, y + oy + q * .6)]), fill=tuple(int(v * 255) for v in hexc(rng.choice(['#c8303a', '#8a1a24', '#e2423a']))))
    lv = arr(lv); o = np.where(lv.sum(-1, keepdims=True) > .05, lv, o)
    mist = (blur(np.clip((yy - 380) / 340, 0, 1) * (1 - ISLE), 30) * (.6 + .6 * fbm(12)))[..., None] * hexc('#6a0c14'); o = screen(o, mist * .6)
    o = rim(o, cx, cy, '#ff3a30', 950, .7)
    # the field: crimson forests, ash-pale lanes, a dark red river with the moon on it, lanterns along the lanes
    o = paint(o, SAND, ['#1c1210', '#5a4640', '#cdb8a8', '#f1e1d4'], 1.15)
    o = paint(o, TREES, ['#100305', '#4a0b12', '#a81e28', '#ff6a5a'], 1.35)
    o = paint(o, WATER, ['#1e0408', '#6a0c14', '#d8372f', '#ffb0a0'], 1.05)
    o = screen(o, (WATER * smooth(.5, .8, fbm(14, (3, 7, 16), (.4, .35, .25))) * np.clip(1.2 - np.hypot(U - .8, V - .3) * 1.6, 0, 1))[..., None] * hexc('#ff9a86') * .5)
    o = screen(o, (FIELD * np.clip(1.05 - np.hypot(U - 1, V) / 1.25, 0, 1))[..., None] * hexc('#7a1018') * .35)
    o = screen(o, (ENERGY[..., None] * hexc('#ff6a5a')) * .45)
    pts = [(u, v) for l, s in ((TOP, .052), (BOT, .052), (MID, .058)) for u, v, *_ in along(l, s)]
    o = screen(o, lit(dots(pts, 2.0) * ONLANE, '#ffb45a', 2.5, 9, 2.0, 1.2)); o = screen(o, (dots(pts, .8) * ONLANE)[..., None] * hexc('#fff3d0'))
    o = screen(o, lit(CRYSTAL, '#ff2a2a', 4, 14, .8, .7) * .6)
    pet = scatter(rng, 240, ['#ff5a5a', '#ff8a8a', '#d92f3c'], 1.9, streak=2.2); o = screen(o, pet * .9 + rgb_glow(pet, 1.6, .4))
    return o

def high_noon():
    rng = random.Random(5); cx, cy = 1035, 200
    o = base(['#080302', '#2c1108', '#8a4a22', '#ffe2b0'])
    sky = ((np.clip(1 - yy / 450, 0, 1) ** 1.2) * (.75 + .5 * fbm(41, (40, 90, 200), (.3, .4, .3))))[..., None] * ramp(1 - np.hypot(xx - cx, (yy - cy) * 1.4) / 1000, ['#4a0c05', '#a82c16', '#ff9a3a']) * BACK[..., None]; o = screen(o, sky * .9)
    sun = disc(cx, cy, 54, 2); o = screen(o, np.clip(sun[..., None] * hexc('#ffe7a8') + blur(sun, 26)[..., None] * hexc('#ffc86a') * 1.6 + blur(sun, 110)[..., None] * hexc('#ff7a1a') * 1.5, 0, 1) * np.clip(BACK * 1.6 + .25, 0, 1)[..., None])
    mesa = canvas(); dm = ImageDraw.Draw(mesa)                # table mountains on the horizon
    for x0, w, hgt in ((20, 190, 100), (250, 90, 150), (1140, 170, 80)):
        dm.polygon(sp([(x0 - 18, 340), (x0 + 8, 340 - hgt), (x0 + w * .3, 340 - hgt - 7), (x0 + w - 10, 340 - hgt + 4), (x0 + w + 22, 340)]), fill=255)
    o = over(o, arr(mesa.filter(ImageFilter.GaussianBlur(1.0 * K))) * BACK * np.clip((356 - yy) / 50, 0, 1), '#3a120a', .8)
    near = canvas(); dn = ImageDraw.Draw(near)                # cacti on the ledges, a wind pump and a water tower on the cliffs
    def cactus(x, y, s):
        dn.rounded_rectangle(sp([(x - 3 * s, y - 34 * s), (x + 3 * s, y)]), radius=3 * s * K, fill=255)
        for sgn, hh in ((-1, 20), (1, 26)):
            dn.rounded_rectangle(sp([(x + sgn * 9 * s - 2.2 * s, y - hh * s - 10 * s), (x + sgn * 9 * s + 2.2 * s, y - hh * s + 2 * s)]), radius=2 * s * K, fill=255)
            dn.rectangle(sp([(min(x, x + sgn * 9 * s), y - hh * s), (max(x, x + sgn * 9 * s), y - hh * s + 4 * s)]), fill=255)
    for x, y, s in ((172, 548, 1.5), (232, 596, 1.1), (262, 662, 1.3), (468, 596, .9), (836, 502, .6)): cactus(x, y, s)
    wx, wy = 1075, 388
    dn.line(sp([(wx - 13, wy), (wx, wy - 78), (wx + 13, wy)]), fill=255, width=2 * K); dn.line(sp([(wx - 9, wy - 26), (wx + 9, wy - 26)]), fill=255, width=K); dn.line(sp([(wx - 5, wy - 52), (wx + 5, wy - 52)]), fill=255, width=K)
    for a in np.linspace(0, np.pi, 7)[:-1]: dn.line(sp([(wx - 19 * np.cos(a), wy - 78 - 19 * np.sin(a)), (wx + 19 * np.cos(a), wy - 78 + 19 * np.sin(a))]), fill=255, width=K)
    dn.polygon(sp([(wx, wy - 78), (wx + 30, wy - 84), (wx + 30, wy - 72)]), fill=255)
    tx, ty = 292, 248
    dn.rectangle(sp([(tx - 17, ty - 68), (tx + 17, ty - 42)]), fill=255); dn.polygon(sp([(tx - 21, ty - 68), (tx + 21, ty - 68), (tx, ty - 84)]), fill=255)
    for sx in (-14, 14): dn.line(sp([(tx + sx, ty - 42), (tx + sx * 1.35, ty)]), fill=255, width=2 * K)
    dn.line(sp([(tx - 16, ty - 20), (tx + 16, ty - 20)]), fill=255, width=K); dn.line(sp([(tx - 14, ty - 42), (tx + 18, ty)]), fill=255, width=K)
    o = over(o, arr(near.filter(ImageFilter.GaussianBlur(.35 * K))), '#140805', .94)
    dust = (blur(np.clip((yy - 400) / 320, 0, 1) * (1 - ISLE), 32) * (.5 + .8 * fbm(44)))[..., None] * hexc('#a8521c'); o = screen(o, dust * .55)
    o = rim(o, cx, cy, '#ff8a2a', 950, .7)
    # the field: dusty lanes, scorched forests with embers in them, the river a stream of glowing rock, rails on mid
    o = paint(o, SAND, ['#3a2110', '#a8703c', '#f3cf96', '#fff0c8'], 1.2)
    o = paint(o, TREES, ['#0f0604', '#3a160a', '#8a3e14', '#e08a3a'], 1.3)
    o = paint(o, WATER, ['#2a0a02', '#b83a06', '#ff8a1a', '#fff0a8'], 1.15)
    crust = WATER * smooth(.52, .7, fbm(17, (3, 6, 14), (.4, .35, .25))); o = over(o, crust, '#1a0703', .75)      # dark crust on the glowing river
    o = screen(o, lit(WATER * (1 - crust), '#ff6a12', 5, 16, .5, .6) * .6)
    o = screen(o, (ENERGY[..., None] * hexc('#ff9a3a')) * .45)
    te = scatter(rng, 2600, ['#ffb347', '#ff7a1a', '#ffe08a'], .8) * (TREES * FIELD)[..., None]; o = screen(o, te + rgb_glow(te, 2, 1.0))
    n = np.array([1, 1]) / np.sqrt(2) * .012
    off = lambda s: [(MID[0][0] + n[0] * s, MID[0][1] + n[1] * s), (MID[1][0] + n[0] * s, MID[1][1] + n[1] * s)]
    o = over(o, stroke(MID, 9, 1.2) * ONSAND, '#6a4424', .35)
    o = over(o, bars(MID, .017, lambda i: .02, 1.6) * ONSAND, '#2a160a', .9)
    o = over(o, np.maximum(stroke(off(-1), 1.1, .3), stroke(off(1), 1.1, .3)) * ONSAND, '#e8d4b0')
    tu = [(.43 + i * .03, .615 - i * .03) for i in range(5)]   # a small train: four wagons and an engine with a lamp
    for i, (u, v) in enumerate(tu):
        q = .0125; car = poly([P(u - q - n[0], v + q - n[1]), P(u + q - n[0], v - q - n[1]), P(u + q + n[0], v - q + n[1]), P(u - q + n[0], v + q + n[1])], .35)
        o = over(o, car, '#1c0d08' if i < 4 else '#2e0f08', .97)
        roof = poly([P(u - q * .7 - n[0] * .45, v + q * .7 - n[1] * .45), P(u + q * .7 - n[0] * .45, v - q * .7 - n[1] * .45), P(u + q * .7 + n[0] * .45, v - q * .7 + n[1] * .45), P(u - q * .7 + n[0] * .45, v + q * .7 + n[1] * .45)], .3)
        o = over(o, roof, '#7a2a12' if i < 4 else '#b8501c', .9)
    hx, hy = P(tu[-1][0] + .018, tu[-1][1] - .018); o = screen(o, (disc(hx, hy, 1.6) + blur(disc(hx, hy, 3.5), 6) * 1.6)[..., None] * hexc('#fff0a8'))
    sm = np.zeros((H, W), np.float32)
    for i in range(8):
        x, y = P(tu[-1][0] - i * .03, tu[-1][1] + i * .03); sm = np.maximum(sm, blur(disc(x - i * 1.5, y - 8 - i * 5.5, 3 + i * 1.8), 2.5 + i * .8) * (1 - i / 9))
    o = screen(o, sm[..., None] * hexc('#c9a888') * .55)
    o = screen(o, lit(CRYSTAL, '#ff4a1a', 4, 14, .8, .7) * .6)
    emb = scatter(rng, 420, ['#ffb347', '#ff7a1a', '#ffe08a'], 1.2); o = screen(o, emb + rgb_glow(emb, 2.5, 1.1))
    return o

for name, fn in (('bloodmoon', blood_moon), ('highnoon', high_noon)):
    o = np.clip(fn(), 0, 1)
    vig = np.clip(1 - ((xx - VW / 2) ** 2 / (VW * .8) ** 2 + (yy - VH / 2) ** 2 / (VH * .9) ** 2), .3, 1)[..., None]
    im = Image.fromarray((np.clip(o, 0, 1) ** .95 * (.8 + .2 * vig) * 255).astype(np.uint8)).filter(ImageFilter.UnsharpMask(radius=1.2, percent=40, threshold=3))
    out = f'{sys.argv[2].rstrip("/")}/rift-{name}.jpg'
    im.resize((1920, 1080), Image.LANCZOS).save(out, 'JPEG', quality=86, optimize=True, progressive=True)
    print(out)
