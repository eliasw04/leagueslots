"""Fetches the rank wings of the League client from CommunityDragon and stores them small (see
public/assets/ranks/SOURCE.md). Usage: python3 scripts/make-rank-wings.py [tier ...]   (needs Pillow)
Afterwards add the new tiers to WINGS in public/js/stream.js."""
import io
import sys
import urllib.request
from pathlib import Path

from PIL import Image

BASE = 'https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-emblem/wings'
TIERS = ['iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'diamond', 'master', 'grandmaster', 'challenger']
OUT = Path(__file__).resolve().parent.parent / 'public' / 'assets' / 'ranks'
WIDTH = 432

for tier in sys.argv[1:] or TIERS:
    if tier not in TIERS:
        sys.exit(f'unknown tier: {tier}')
    with urllib.request.urlopen(f'{BASE}/wings_{tier}.png', timeout=60) as res:
        picture = Image.open(io.BytesIO(res.read())).convert('RGBA')
    height = round(picture.size[1] * WIDTH / picture.size[0])
    target = OUT / f'wings-{tier}.webp'
    picture.resize((WIDTH, height), Image.LANCZOS).save(target, 'WEBP', quality=88, method=6)
    print(f'{target.name}: {WIDTH} x {height}, {target.stat().st_size} bytes')
