# Phase 4: a contact sheet of classic | before | after for night.mjs's pictures of two runs (the base's classic and
# shipped, this build's shipped), with each scene's mean luma against the classic one.
# usage: uv run --python 3.12 --with numpy --with pillow python tools/stability/threesheet.py <base dir> <after dir> <out.png> [scene ...]
import sys
import numpy as np
from PIL import Image, ImageDraw

base, after, out = sys.argv[1:4]
scenes = sys.argv[4:] or ['lv-aerial-night', 'lv-east-night', 'lv-strat-night', 'slc-aerial-night', 'slc-ensign-night']
CROP = (0, 60, 1180, 660)
W, H = 590, 300


def mean(path):
    a = np.asarray(Image.open(path).convert('RGB').crop(CROP)).astype(np.float32) / 255
    return float((a @ [0.2126, 0.7152, 0.0722]).mean())


sheet = Image.new('RGB', (3 * W, len(scenes) * (H + 22)), (20, 20, 20))
d = ImageDraw.Draw(sheet)
for r, sc in enumerate(scenes):
    paths = [f'{base}/classic-{sc}.png', f'{base}/shipped-{sc}.png', f'{after}/shipped-{sc}.png']
    m0 = mean(paths[0])
    for c, (p, lab) in enumerate(zip(paths, ['classic', 'before (base)', 'after (phase 4)'])):
        im = Image.open(p).convert('RGB').crop(CROP).resize((W, H))
        sheet.paste(im, (c * W, r * (H + 22) + 22))
        m = mean(p)
        d.text((c * W + 6, r * (H + 22) + 5), f'{sc}  {lab}  mean {m:.3f} (x{m / m0:.2f})', fill=(235, 235, 235))
sheet.save(out)
print(out)
