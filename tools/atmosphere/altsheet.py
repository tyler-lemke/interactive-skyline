# Contact sheet for tools/atmosphere/altitudes.mjs: per city, a row per light (noon to night) and, for each height, the
# classic renderer beside the shipped look. usage: uv run --python 3.12 --with pillow python tools/atmosphere/altsheet.py <out dir>
import sys, os
from PIL import Image, ImageDraw
out = sys.argv[1]
SUNS = ['noon', 'sun+10', 'sun+2', 'sun-3', 'sun-9', 'sun-18', 'night']
HEIGHTS = ['ground', 'mid', 'high']
W, H = 240, 150
for city in ['lv', 'slc']:
    sheet = Image.new('RGB', (W * 6 + 20, (H + 16) * len(SUNS) + 20), (255, 255, 255))
    d = ImageDraw.Draw(sheet)
    for j, sun in enumerate(SUNS):
        y = 20 + j * (H + 16)
        d.text((2, y - 13), f'{city} {sun}: classic | shipped at 2 m, 2,300 m, 10,668 m', fill=(0, 0, 0))
        for i, h in enumerate(HEIGHTS):
            for k, label in enumerate(['classic', 'shipped']):
                p = f'{out}/{label}-{city}-{sun}-{h}.png'
                if os.path.exists(p):
                    sheet.paste(Image.open(p).convert('RGB').resize((W, H)), (i * 2 * W + k * W + 5 * i, y))
    path = f'{out}/altitudes-{city}.png'
    sheet.save(path)
    print('sheet', path)
