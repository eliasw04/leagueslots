# Enlarges a picture four times with the Real-ESRGAN network (RRDBNet), on the CPU, tile by tile. Used for the stage
# pictures (see public/assets/rift/SOURCE.md): the client artwork exists in 1280 × 720 only, the picture of the normal
# map in 1200 × 798, and on a desktop screen the stage is drawn 2400 to 5000 px wide. The network redraws edges and
# brushwork at the larger size; it cannot know detail that is not in the picture, so what it adds is its guess
# (checked by eye against the original).
#
# Needs numpy, Pillow and the network's weights, which are not in this repository: RealESRGAN_x4plus.pth (or
# RealESRGAN_x2plus.pth) from the releases of github.com/xinntao/Real-ESRGAN (BSD 3-Clause licence). With PyTorch
# (the CPU build is enough) the network runs on it; without, the same network runs in numpy (slower).
#
# Usage: python3 scripts/upscale-art.py weights.pth 4 in.png out.png [W H] [--keep-colours]      (2 with the x2 weights)
#   W H             scale the result to this size (Lanczos)
#   --keep-colours  the result keeps the light and colours of the picture, the network only adds its edges (it shifts
#                   them a little: the picture of the normal map came out 5 % darker)
# About 4 minutes for 1280 × 720 on two CPU cores with PyTorch, 16 minutes for 1200 × 798 on four in numpy.
import sys, time, zipfile, pickle, collections, contextlib
import numpy as np
from PIL import Image

try:
    import torch
    import torch.nn as nn
    import torch.nn.functional as F
except ImportError:
    torch = None

if torch:
    class RDB(nn.Module):
        def __init__(self, nf=64, gc=32):
            super().__init__()
            self.conv1 = nn.Conv2d(nf, gc, 3, 1, 1)
            self.conv2 = nn.Conv2d(nf + gc, gc, 3, 1, 1)
            self.conv3 = nn.Conv2d(nf + 2 * gc, gc, 3, 1, 1)
            self.conv4 = nn.Conv2d(nf + 3 * gc, gc, 3, 1, 1)
            self.conv5 = nn.Conv2d(nf + 4 * gc, nf, 3, 1, 1)
            self.lrelu = nn.LeakyReLU(0.2, inplace=True)

        def forward(self, x):
            x1 = self.lrelu(self.conv1(x))
            x2 = self.lrelu(self.conv2(torch.cat((x, x1), 1)))
            x3 = self.lrelu(self.conv3(torch.cat((x, x1, x2), 1)))
            x4 = self.lrelu(self.conv4(torch.cat((x, x1, x2, x3), 1)))
            x5 = self.conv5(torch.cat((x, x1, x2, x3, x4), 1))
            return x5 * 0.2 + x

    class RRDB(nn.Module):
        def __init__(self, nf=64, gc=32):
            super().__init__()
            self.rdb1, self.rdb2, self.rdb3 = RDB(nf, gc), RDB(nf, gc), RDB(nf, gc)

        def forward(self, x):
            return self.rdb3(self.rdb2(self.rdb1(x))) * 0.2 + x

    class RRDBNet(nn.Module):
        def __init__(self, scale=4, nf=64, nb=23, gc=32):
            super().__init__()
            self.scale = scale
            cin = 3 * (4 if scale == 2 else 1)
            self.conv_first = nn.Conv2d(cin, nf, 3, 1, 1)
            self.body = nn.Sequential(*[RRDB(nf, gc) for _ in range(nb)])
            self.conv_body = nn.Conv2d(nf, nf, 3, 1, 1)
            self.conv_up1 = nn.Conv2d(nf, nf, 3, 1, 1)
            self.conv_up2 = nn.Conv2d(nf, nf, 3, 1, 1)
            self.conv_hr = nn.Conv2d(nf, nf, 3, 1, 1)
            self.conv_last = nn.Conv2d(nf, 3, 3, 1, 1)
            self.lrelu = nn.LeakyReLU(0.2, inplace=True)

        def forward(self, x):
            feat = F.pixel_unshuffle(x, 2) if self.scale == 2 else x
            feat = self.conv_first(feat)
            feat = feat + self.conv_body(self.body(feat))
            feat = self.lrelu(self.conv_up1(F.interpolate(feat, scale_factor=2, mode='nearest')))
            feat = self.lrelu(self.conv_up2(F.interpolate(feat, scale_factor=2, mode='nearest')))
            return self.conv_last(self.lrelu(self.conv_hr(feat)))


# --- the same network in numpy (pictures as height × width × channels) ---
def load_weights(path):
    """The weights of a PyTorch .pth file (zip format) as numpy arrays, without PyTorch."""
    zf = zipfile.ZipFile(path)
    root = zf.namelist()[0].split('/')[0]
    kinds = {'FloatStorage': np.float32, 'HalfStorage': np.float16, 'DoubleStorage': np.float64, 'LongStorage': np.int64, 'IntStorage': np.int32}

    class Unpickler(pickle.Unpickler):
        def find_class(self, module, name):
            if (module, name) == ('torch._utils', '_rebuild_tensor_v2'):
                return lambda st, offset, size, stride, *rest: np.lib.stride_tricks.as_strided(
                    st[offset:], shape=tuple(size), strides=[s * st.itemsize for s in stride]).copy()
            if (module, name) == ('collections', 'OrderedDict'): return collections.OrderedDict
            if module == 'torch' and name in kinds: return name
            raise pickle.UnpicklingError(f'{module}.{name} is not part of a weights file')

        def persistent_load(self, pid):                     # ('storage', kind, key, location, size)
            return np.frombuffer(zf.read(f'{root}/data/{pid[2]}'), dtype=kinds[pid[1]])

    with zf.open(f'{root}/data.pkl') as f:
        return Unpickler(f).load()


def _cols(x):
    """3×3 neighbourhoods of every pixel side by side (zero border): (h·w, 9·channels)."""
    h, w, c = x.shape
    p = np.pad(x, ((1, 1), (1, 1), (0, 0)))
    out = np.empty((h, w, 3, 3, c), np.float32)
    for dy in range(3):
        for dx in range(3):
            out[:, :, dy, dx] = p[dy:dy + h, dx:dx + w]
    return out.reshape(h * w, 9 * c)


class NumpyNet:
    def __init__(self, state, scale):
        self.scale = scale
        mat = lambda w: np.ascontiguousarray(w.transpose(2, 3, 1, 0).reshape(-1, w.shape[0]).astype(np.float32))
        conv = lambda k: (mat(state[k + '.weight']), state[k + '.bias'].astype(np.float32))
        self.first, self.body, self.up1, self.up2, self.hr, self.last = (
            conv(k) for k in ('conv_first', 'conv_body', 'conv_up1', 'conv_up2', 'conv_hr', 'conv_last'))
        # each convolution of a dense block split by what it reads (the block's input and each earlier output), so
        # that the neighbourhoods of each are gathered once
        self.rdbs = [[([mat(state[f'body.{i}.{r}.conv{c}.weight'][:, a:b]) for a, b in zip((0, 64, 96, 128, 160), (64, 96, 128, 160, 192)[:c])],
                       state[f'body.{i}.{r}.conv{c}.bias'].astype(np.float32)) for c in range(1, 6)]
                     for i in range(23) for r in ('rdb1', 'rdb2', 'rdb3')]

    @staticmethod
    def conv(x, w, b):
        h, wd, _ = x.shape
        out = np.empty((h, wd, w.shape[1]), np.float32)
        p = np.pad(x, ((1, 1), (0, 0), (0, 0)))
        rows = max(1, 60000 // wd)                          # a band of rows at a time: the neighbourhoods stay small
        for y in range(0, h, rows):
            y1 = min(h, y + rows)
            out[y:y1] = (_cols(p[y:y1 + 2])[wd:-wd] @ w + b).reshape(y1 - y, wd, -1)
        return out

    def __call__(self, x):
        lrelu = lambda a: np.where(a > 0, a, 0.2 * a)
        if self.scale == 2:                                 # pixel_unshuffle: 2×2 pixels → 12 channels
            h, w, c = x.shape
            x = x.reshape(h // 2, 2, w // 2, 2, c).transpose(0, 2, 4, 1, 3).reshape(h // 2, w // 2, 4 * c)
        feat = self.conv(x, *self.first)
        h, w, _ = feat.shape
        body = feat
        for i in range(23):
            y = body
            for convs in self.rdbs[3 * i:3 * i + 3]:
                seen = [_cols(y)]
                for k, (ws, b) in enumerate(convs):
                    o = b + sum(s @ m for s, m in zip(seen, ws))
                    if k == 4: y = o.reshape(h, w, -1) * 0.2 + y
                    else: seen.append(_cols(lrelu(o).reshape(h, w, -1)))
            body = y * 0.2 + body
        feat = feat + self.conv(body, *self.body)
        feat = lrelu(self.conv(feat.repeat(2, 0).repeat(2, 1), *self.up1))
        feat = lrelu(self.conv(feat.repeat(2, 0).repeat(2, 1), *self.up2))
        return self.conv(lrelu(self.conv(feat, *self.hr)), *self.last)


def keep_colours(src, big):
    """The light and colours of src (at the scale of a few of its pixels) with the edges of big."""
    def blur(a, s=2.0):
        r = int(3 * s); k = np.exp(-0.5 * (np.arange(-r, r + 1) / s) ** 2); k /= k.sum()
        for ax in (0, 1):
            p = np.pad(a, [(r, r) if i == ax else (0, 0) for i in range(3)], mode='edge')
            a = sum(wt * np.take(p, np.arange(i, i + a.shape[ax]), axis=ax) for i, wt in enumerate(k))
        return a
    s = np.asarray(src).astype(np.float32) / 255
    d = np.asarray(big.resize(src.size, Image.LANCZOS)).astype(np.float32) / 255
    gain = (blur(s) + 0.02) / (blur(d) + 0.02)
    g = np.stack([np.asarray(Image.fromarray(gain[..., i].astype(np.float32), 'F').resize(big.size, Image.BICUBIC)) for i in range(3)], -1)
    b = np.asarray(big).astype(np.float32) / 255
    return Image.fromarray((np.clip((b + 0.02) * g - 0.02, 0, 1) * 255 + 0.5).astype(np.uint8))


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    weights, scale, src, dst = args[0], int(args[1]), args[2], args[3]
    size = (int(args[4]), int(args[5])) if len(args) > 5 else None
    if torch:
        state = torch.load(weights, map_location='cpu', weights_only=True)
        state = state.get('params_ema', state.get('params', state))
        net = RRDBNet(scale=scale)
        net.load_state_dict(state, strict=True)
        net.eval()
        run = lambda piece: net(torch.from_numpy(piece).permute(2, 0, 1)[None])[0].permute(1, 2, 0).numpy()
    else:
        state = load_weights(weights)
        run = NumpyNet(state.get('params_ema', state.get('params', state)), scale)
    im = Image.open(src).convert('RGB')
    a = np.asarray(im).astype(np.float32) / 255
    h, w, _ = a.shape
    T, P = 256, 16                      # tile and the margin each tile brings along (cut off again, so no seams)
    out = np.zeros((h * scale, w * scale, 3), np.float32)
    t0 = time.time(); n = 0
    total = ((h + T - 1) // T) * ((w + T - 1) // T)
    with torch.no_grad() if torch else contextlib.nullcontext():
        for y in range(0, h, T):
            for x in range(0, w, T):
                y0, y1, x0, x1 = max(0, y - P), min(h, y + T + P), max(0, x - P), min(w, x + T + P)
                piece = a[y0:y1, x0:x1]
                ph, pw = piece.shape[0] % 2, piece.shape[1] % 2
                if ph or pw: piece = np.pad(piece, ((0, ph), (0, pw), (0, 0)), mode='reflect')
                res = np.clip(run(np.ascontiguousarray(piece)), 0, 1)
                ty0, tx0 = (y - y0) * scale, (x - x0) * scale
                th, tw = (min(h, y + T) - y) * scale, (min(w, x + T) - x) * scale
                out[y * scale:y * scale + th, x * scale:x * scale + tw] = res[ty0:ty0 + th, tx0:tx0 + tw]
                n += 1
                print(f'tile {n}/{total} {time.time() - t0:.0f}s', flush=True)
    big = Image.fromarray((out * 255 + 0.5).astype(np.uint8))
    if size: big = big.resize(size, Image.LANCZOS)
    if '--keep-colours' in sys.argv: big = keep_colours(im, big)
    big.save(dst)
    print('done', dst, big.size[0], 'x', big.size[1], f'{time.time() - t0:.0f}s')


main()
