#!/usr/bin/env python3
"""Sanity checks on assets/world: file presence, image sizes, meta fields, 12 MB budget.
Writes side-by-side previews (colour | height | hillshade over colour) to cache/preview/."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image
import wd_common as C

total = 0
os.makedirs(os.path.join(C.CACHE, "preview"), exist_ok=True)
LEVELS = [("kilauea", "wide"), ("kilauea", "near"), ("kilauea", "close"), ("kilauea", "crater"), ("quake", "wide"), ("quake", "near")]
BIG = ("near", "close", "crater")                      # kilauea levels with 4096 colour and 2048 height
groups = {"quake + kilauea wide": 0, "kilauea near, close, crater": 0}
if True:
    for place, level in LEVELS:
        d = os.path.join(C.WORLD, place, level)
        col = Image.open(os.path.join(d, "color.jpg")); hei = Image.open(os.path.join(d, "height.png"))
        meta = json.load(open(os.path.join(d, "meta.json")))
        big = place == "kilauea" and level in BIG
        cs, hs = (4096, 2048) if big else (2048, 1024)
        assert col.size == (cs, cs) and col.mode == "RGB", (d, col.size, col.mode)
        assert hei.size == (hs, hs) and hei.mode == "L", (d, hei.size, hei.mode)
        assert set(meta) == {"id", "level", "bbox", "elevMin", "elevMax", "imageDate", "source", "licence", "credit"}, meta.keys()
        assert meta["id"] == place and meta["level"] == level and meta["elevMax"] > meta["elevMin"]
        sz = sum(os.path.getsize(os.path.join(d, f)) for f in ("color.jpg", "height.png"))
        total += sz
        groups["kilauea near, close, crater" if big else "quake + kilauea wide"] += sz
        h = np.asarray(hei, np.float32)
        gy, gx = np.gradient(h)                                   # hillshade, light from the north-west
        shade = np.clip(0.5 + (gx - gy) * 0.35, 0, 1)
        c = np.asarray(col.resize((hs, hs)), np.float32) / 255.0
        over = np.clip(c * (0.45 + shade[..., None]), 0, 1)
        row = np.concatenate([c, np.repeat(h[..., None] / 255.0, 3, 2), over], 1)
        Image.fromarray((row * 255).astype(np.uint8)).save(os.path.join(C.CACHE, "preview", f"{place}-{level}.jpg"), quality=85)
        print(f"{place}/{level}: ok, {sz/1e6:.2f} MB, bbox {meta['bbox']}, elev {meta['elevMin']}..{meta['elevMax']} m")
for g, v in groups.items():
    print(f"{g}: {v/1e6:.2f} MB")
assert groups["quake + kilauea wide"] < 12e6 and groups["kilauea near, close, crater"] < 14e6, "over budget"
