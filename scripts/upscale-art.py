# Enlarges a picture four times with the Real-ESRGAN network (RRDBNet), on the CPU, tile by tile. Used for the stage
# pictures (see public/assets/rift/SOURCE.md): the client artwork exists in 1280 × 720 only, and on a desktop screen
# the stage is drawn 2400 to 5000 px wide. The network redraws edges and brushwork at the larger size; it cannot know
# detail that is not in the picture, so what it adds is its guess (checked by eye against the original).
#
# Needs numpy, Pillow and PyTorch (the CPU build is enough), and the network's weights, which are not in this
# repository: RealESRGAN_x4plus.pth (or RealESRGAN_x2plus.pth) from the releases of github.com/xinntao/Real-ESRGAN
# (BSD 3-Clause licence).
#
# Usage: python3 scripts/upscale-art.py weights.pth 4 in.png out.png      (2 with the x2 weights)
#        about 4 minutes for 1280 × 720 on two CPU cores; then scale out.png down to the size wanted (Lanczos).
import sys, time
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image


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


def main():
    weights, scale, src, dst = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]
    state = torch.load(weights, map_location='cpu', weights_only=True)
    state = state.get('params_ema', state.get('params', state))
    net = RRDBNet(scale=scale)
    net.load_state_dict(state, strict=True)
    net.eval()
    im = Image.open(src).convert('RGB')
    a = torch.from_numpy(np.asarray(im).astype(np.float32) / 255).permute(2, 0, 1)[None]
    _, _, h, w = a.shape
    T, P = 256, 16                      # tile and the margin each tile brings along (cut off again, so no seams)
    out = torch.zeros(1, 3, h * scale, w * scale)
    t0 = time.time(); n = 0
    total = ((h + T - 1) // T) * ((w + T - 1) // T)
    with torch.no_grad():
        for y in range(0, h, T):
            for x in range(0, w, T):
                y0, y1, x0, x1 = max(0, y - P), min(h, y + T + P), max(0, x - P), min(w, x + T + P)
                piece = a[:, :, y0:y1, x0:x1]
                ph, pw = piece.shape[2] % 2, piece.shape[3] % 2
                if ph or pw: piece = F.pad(piece, (0, pw, 0, ph), mode='reflect')
                res = net(piece).clamp(0, 1)
                ty0, tx0 = (y - y0) * scale, (x - x0) * scale
                th, tw = (min(h, y + T) - y) * scale, (min(w, x + T) - x) * scale
                out[:, :, y * scale:y * scale + th, x * scale:x * scale + tw] = res[:, :, ty0:ty0 + th, tx0:tx0 + tw]
                n += 1
                print(f'tile {n}/{total} {time.time() - t0:.0f}s', flush=True)
    Image.fromarray((out[0].permute(1, 2, 0).numpy() * 255 + 0.5).astype(np.uint8)).save(dst)
    print('done', dst, out.shape[3], 'x', out.shape[2], f'{time.time() - t0:.0f}s')


main()
