"""Glyphs for the headless playground shots (tools/playground-shots.mjs).

Deno has no OffscreenCanvas, which the app's text renderer (gpu/text-atlas.js)
rasterises its letters with. This bakes what that renderer asks a 2D canvas
for, with Pillow and the system's SF font (what ui-sans-serif is on a Mac):
per weight, per character, the advance, the ink box about the baseline, and
the ink's coverage. The shots' stand-in canvas serves measureText, fillText
and getImageData from it. Close to Chrome's look, not identical (no
sub-pixel placement, Pillow's own hinting).

  python3 -I tools/playground-glyphs.py [size]   -> JSON on stdout
"""
import base64
import json
import sys

from PIL import Image, ImageDraw, ImageFont

FONT = '/System/Library/Fonts/SFNS.ttf'
SIZE = int(sys.argv[1]) if len(sys.argv) > 1 else 64
WEIGHTS = [300, 400, 600, 700]
CHARS = [chr(c) for c in range(32, 127)] + [chr(c) for c in range(160, 256)] + list('…–—‘’“”•·−×')

out = {'size': SIZE, 'weights': {}}
for w in WEIGHTS:
    f = ImageFont.truetype(FONT, SIZE)
    axes = f.get_variation_axes()
    vals = []
    for a in axes:
        name = a['name'].decode() if isinstance(a['name'], bytes) else a['name']
        vals.append(w if name == 'Weight' else a['default'])
    f.set_variation_by_axes(vals)
    asc, desc = f.getmetrics()
    glyphs = {}
    for ch in CHARS:
        adv = f.getlength(ch)
        x0, y0, x1, y1 = f.getbbox(ch, anchor='ls')
        g = {'adv': adv, 'l': -x0, 'r': x1, 'a': -y0, 'd': y1, 'w': 0, 'h': 0, 'px': ''}
        bw, bh = x1 - x0, y1 - y0
        if bw > 0 and bh > 0 and ch.strip():
            im = Image.new('L', (bw, bh), 0)
            ImageDraw.Draw(im).text((-x0, -y0), ch, font=f, fill=255, anchor='ls')
            g['w'], g['h'] = bw, bh
            g['px'] = base64.b64encode(im.tobytes()).decode()
        glyphs[ch] = g
    out['weights'][str(w)] = {'ascent': asc, 'descent': desc, 'glyphs': glyphs}
json.dump(out, sys.stdout)
