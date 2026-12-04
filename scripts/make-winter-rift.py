# Winter grade of the Summoner's Rift client artwork: snow on the ground and trees, a frozen river, a cold sky.
# Usage (needs numpy and Pillow): python3 scripts/make-winter-rift.py map-south.png winter-base.png
# (map-south.png is the client artwork, 1280 × 720; public/assets/rift/rift.jpg is the same as a JPEG, see
# public/assets/rift/SOURCE.md). grade() is the same as a function and works at any size: scripts/make-rift-stage.py
# uses it on the enlarged artwork (rift-2560.jpg, rift-3840.jpg) for the surroundings of the winter stage (and, for
# both stages, to tell the artwork's rails from its ground).
# Works from hue/saturation/brightness classes with soft transitions, so the painting's shading stays. What decides
# where snow lies is read from a slightly blurred copy, so the snow forms calm patches instead of single bright dots.
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SIZE = (1280, 720)
# the palette: snow, ice, firs
SNOW = [(0.00, (8, 16, 32)), (0.10, (40, 58, 92)), (0.22, (104, 130, 170)), (0.36, (160, 186, 220)), (0.55, (206, 222, 243)), (0.8, (232, 241, 251)), (1.0, (246, 250, 255))]
ICE = [(0.00, (8, 24, 44)), (0.18, (30, 84, 124)), (0.32, (74, 150, 196)), (0.46, (128, 198, 232)), (0.62, (176, 226, 246)), (1.0, (226, 246, 255))]
PINE = [(0.00, (4, 10, 18)), (0.10, (10, 30, 42)), (0.20, (22, 56, 70)), (0.32, (46, 92, 104)), (1.0, (90, 140, 150))]

def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)

def trap(x, a0, a1, b0, b1):  # 0 → 1 between a0..a1, 1 → 0 between b0..b1
    return smooth(a0, a1, x) * (1 - smooth(b0, b1, x))

def ramp(x, stops):
    xs = np.array([p[0] for p in stops], dtype=np.float32)
    cols = np.array([p[1] for p in stops], dtype=np.float32) / 255.0
    return np.stack([np.interp(x, xs, cols[:, i]) for i in range(3)], -1)

def blur(x, sigma):
    img = Image.fromarray((np.clip(x, 0, 1) * 255 + 0.5).astype(np.uint8))
    return np.asarray(img.filter(ImageFilter.GaussianBlur(sigma * SIZE[0] / 1280))).astype(np.float32) / 255.0

def poly_mask(polys, blur):
    k = SIZE[0] / 1280                                   # the polygons are in pixels of the 1280 × 720 artwork
    m = Image.new('L', SIZE, 0)
    dr = ImageDraw.Draw(m)
    for pts in polys:
        dr.polygon([(x * k, y * k) for x, y in pts], fill=255)
    return np.asarray(m.filter(ImageFilter.GaussianBlur(blur * k))).astype(np.float32) / 255.0

def grade(im):
    """The winter grade of the artwork as a float array (0..1), at the size it comes in. make-rift-stage.py uses it."""
    global SIZE
    SIZE = im.size
    a = np.asarray(im).astype(np.float32) / 255.0
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    mx = a.max(-1); mn = a.min(-1); d = mx - mn
    L = 0.299 * r + 0.587 * g + 0.114 * b
    s = np.where(mx > 1e-5, d / np.maximum(mx, 1e-5), 0)
    h = np.zeros_like(mx)
    m = d > 1e-5
    rc = np.where(m, (mx - r) / np.maximum(d, 1e-5), 0)
    gc = np.where(m, (mx - g) / np.maximum(d, 1e-5), 0)
    bc = np.where(m, (mx - b) / np.maximum(d, 1e-5), 0)
    h = np.where(mx == r, bc - gc, np.where(mx == g, 2.0 + rc - bc, 4.0 + gc - rc))
    h = (h / 6.0) % 1.0 * 360.0

    # Where the land is (artwork pixels): the island's top surface, the grassy ledges below it, the firs at the corner.
    ISLAND = [(423, 191), (700, 183), (706, 185), (846, 185), (848, 238), (885, 440), (881, 463), (866, 478), (521, 480), (500, 500), (440, 525), (350, 525), (337, 470), (344, 410), (357, 400), (402, 216)]
    LEDGES = [[(135, 455), (235, 465), (290, 540), (300, 610), (290, 680), (240, 720), (120, 720), (110, 600)],
              [(430, 540), (500, 555), (520, 640), (430, 650)], [(800, 478), (872, 470), (880, 512), (800, 515)]]
    m_island = poly_mask([ISLAND], 3)
    m_land = np.maximum(m_island, poly_mask(LEDGES, 6))
    m_crystal = poly_mask([[(785, 130), (845, 130), (850, 212), (780, 212)]], 5)
    # the red base is dark stone with patches of moss; as snow they would be loose white blotches, so they stay faint
    m_redbase = poly_mask([[(700, 186), (850, 184), (852, 262), (800, 280), (716, 268), (700, 236)]], 4)
    m_bluebase = poly_mask([[(344, 408), (372, 392), (470, 408), (500, 440), (506, 500), (440, 526), (350, 526), (336, 470)]], 4)
    m_stone = np.maximum(m_redbase, m_bluebase)


    sat = smooth(0.14, 0.30, s) * smooth(0.05, 0.13, L)   # hue means nothing in grey or near-black pixels
    # the classes get soft borders, so no single pixel ends up in the wrong one
    w_y = blur(trap(h, 22, 36, 66, 84) * sat * m_land * (1 - 0.75 * m_redbase) * (1 - 0.6 * m_bluebase), 0.5)   # olive ground → snow
    w_g = blur(trap(h, 66, 84, 150, 168) * sat * m_land, 0.5)        # vegetation → snowy firs
    w_t = blur(trap(h, 150, 168, 200, 216) * sat, 0.5)               # teal: water / mist / glow
    Ls = blur(L, 1.6)                                     # brightness without the brush grain: where the light falls
    Lm = 0.55 * Ls + 0.45 * L                             # the broad light with some of the brushwork left in
    w_r = (1 - trap(h, 8, 24, 336, 350)) * smooth(0.35, 0.6, s) * m_crystal  # the red crystal keeps its colour

    # ground: bright, cool snow. The painted shading stays, but gently: mostly the broad light, a little of the grain.
    ground = ramp(np.clip(0.42 + (Ls - 0.18) * 1.05 + (L - Ls) * 0.9, 0, 0.9), SNOW)
    # vegetation: firs with frost on the lit side. The snow follows the broad light and never turns pure white, so a
    # forest stays one dark shape with a frosted top instead of a field of white dots.
    ledge = np.clip(m_land - m_island, 0, 1)                # the ledges lie in shadow: snow settles on darker tones there
    snowy = (smooth(0.19, 0.40, Lm) * (1 - ledge) + smooth(0.08, 0.24, Lm) * ledge) * 0.9
    snow_tone = (0.28 + Ls * 1.1 + (L - Ls) * 1.5) * (1 - ledge) + (L * 1.05 + 0.02) * ledge   # the brushwork stays crisp in the snow
    veg = ramp(np.clip(L * 1.05, 0, 1), PINE) * (1 - snowy)[..., None] + ramp(np.clip(snow_tone, 0, 0.78), SNOW) * snowy[..., None]
    # teal: bright = frozen water, dark = cold mist
    icy = smooth(0.20, 0.34, Ls) * m_island
    cold = np.stack([L * 0.55, L * 0.86, L * 1.22], -1)
    teal = cold * (1 - icy)[..., None] + ramp(np.clip(L * 1.12, 0, 1), ICE) * icy[..., None]
    # everything else: a cold night grade (stone, clouds, rock)
    grey = np.stack([L * 0.78, L * 0.94, L * 1.2], -1)
    frost = smooth(0.30, 0.56, blur(L, 3.0)) * (1 - sat) * m_island  # pale stone tops get an even dusting of snow
    other = a * 0.3 + grey * 0.7
    other = other * (1 - 0.42 * frost[..., None]) + ramp(np.clip(0.36 + L * 0.7, 0, 0.82), SNOW) * (0.42 * frost[..., None])
    # pale, colourless ground between the bases (the worn middle of a path) is snow like the ground around it
    pale = smooth(0.26, 0.42, Ls) * (1 - sat) * m_island * (1 - m_stone)
    other = other * (1 - 0.8 * pale[..., None]) + ground * (0.8 * pale[..., None])

    w_sum = np.clip(w_y + w_g + w_t, 0, 1)
    res = (ground * w_y[..., None] + veg * w_g[..., None] + teal * w_t[..., None]) + other * (1 - w_sum)[..., None]
    res = res * (1 - w_r[..., None]) + a * w_r[..., None]

    # a touch of contrast (no sparkle: single bright pixels read as noise once the map is enlarged)
    res = np.clip((res - 0.5) * 1.05 + 0.5, 0, 1)
    return res

if __name__ == '__main__':
    src, out = sys.argv[1], sys.argv[2]
    res = grade(Image.open(src).convert('RGB'))
    outim = Image.fromarray((res * 255 + 0.5).astype(np.uint8))
    outim = outim.filter(ImageFilter.UnsharpMask(radius=1.0, percent=45, threshold=3))
    # (a .png keeps every pixel: the input for scripts/upscale-art.py, which would redraw a JPEG's blocks as detail)
    if out.lower().endswith('.png'): outim.save(out)
    else: outim.save(out, 'JPEG', quality=88, optimize=True, progressive=True)
    print(out, outim.size)
