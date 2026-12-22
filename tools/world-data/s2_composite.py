#!/usr/bin/env python3
"""Cloud-free Sentinel-2 composite for one plate carree box.

Searches the open Earth Search STAC catalog (AWS, no key) for Sentinel-2 L2A
scenes over the box, warps each scene's true-colour image (TCI) and scene
classification (SCL) straight onto the target grid with GDAL (reading only the
window needed from the cloud-optimised GeoTIFFs), masks clouds, shadow and
saturation using SCL, and takes the per-pixel median of the clear samples.

Needs GDAL's gdalwarp (this Mac has it from Homebrew). Warped scenes are kept
in the cache, so a rerun with a full cache does not need GDAL or the network.

Library use: composite(bbox, size, start, end, max_cloud, per_tile) ->
   (rgb uint8 [size,size,3], nclear int16 [size,size], scenes [ids])"""
import json, os, subprocess, sys, shutil, hashlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image
import wd_common as C

STAC = "https://earth-search.aws.element84.com/v1/search"
BAD_SCL = (0, 1, 3, 8, 9, 10)   # no data, saturated, cloud shadow, cloud medium/high, thin cirrus

def search(bbox, start, end, max_cloud):
    body = json.dumps({"collections": ["sentinel-2-l2a"], "bbox": bbox, "datetime": f"{start}T00:00:00Z/{end}T00:00:00Z",
                       "limit": 200, "query": {"eo:cloud_cover": {"lt": max_cloud}}, "sortby": [{"field": "properties.datetime", "direction": "desc"}]}).encode()
    d = json.loads(C.fetch(STAC, data=body, headers={"Content-Type": "application/json"}, tag="stac"))
    return d["features"]

def warp(href, bbox, size, kind, out):
    if os.path.exists(out):
        return True
    env = dict(os.environ, GDAL_HTTP_USERAGENT=C.UA, GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
               CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif", GDAL_HTTP_MAX_RETRY="3", GDAL_HTTP_RETRY_DELAY="2")
    w, s, e, n = bbox
    cmd = ["gdalwarp", "-q", "-overwrite", "-t_srs", "EPSG:4326", "-te", str(w), str(s), str(e), str(n),
           "-ts", str(size), str(size), "-r", "average" if kind == "tci" else "near", "-of", "GTiff", "-co", "INTERLEAVE=PIXEL", "-co", "COMPRESS=DEFLATE", "-ot", "Byte"]
    cmd += ["-dstnodata", "0"]
    cmd += ["/vsicurl/" + href, out + ".part"]
    r = subprocess.run(cmd, env=env, capture_output=True, text=True)
    if r.returncode != 0:
        print("gdalwarp failed:", r.stderr[:300], file=sys.stderr)
        return False
    os.replace(out + ".part", out)
    return True

def dilate(m, r):
    out = m.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            out |= np.roll(np.roll(m, dy, 0), dx, 1)
    return out

def composite(bbox, size, start, end, max_cloud=50, per_tile=14):
    if not shutil.which("gdalwarp"):
        print("gdalwarp not found; only cached scenes can be used", file=sys.stderr)
    feats = search(bbox, start, end, max_cloud)
    by_tile = {}
    for f in feats:
        by_tile.setdefault(f["properties"].get("grid:code") or f["id"].split("_")[1], []).append(f)
    chosen = []
    for t, fs in by_tile.items():
        fs.sort(key=lambda f: f["properties"]["eo:cloud_cover"])
        chosen += fs[:per_tile]
    key = hashlib.sha1(json.dumps([bbox, size]).encode()).hexdigest()[:10]
    d = os.path.join(C.CACHE, "s2", key); os.makedirs(d, exist_ok=True)
    stack, masks, ids = [], [], []
    for f in sorted(chosen, key=lambda f: f["id"]):
        tci = os.path.join(d, f["id"] + ".tci.tif"); scl = os.path.join(d, f["id"] + ".scl.tif")
        if not (warp(f["assets"]["visual"]["href"], bbox, size, "tci", tci) and warp(f["assets"]["scl"]["href"], bbox, size, "scl", scl)):
            continue
        try:
            a = np.asarray(Image.open(tci).convert("RGB"), np.uint8).transpose(2, 0, 1)   # 0,0,0 = no data
            c = np.asarray(Image.open(scl), np.uint8)
        except OSError:                                        # a cached warp cut short: drop it and warp again
            for q in (tci, scl):
                if os.path.exists(q):
                    os.remove(q)
            if not (warp(f["assets"]["visual"]["href"], bbox, size, "tci", tci) and warp(f["assets"]["scl"]["href"], bbox, size, "scl", scl)):
                continue
            a = np.asarray(Image.open(tci).convert("RGB"), np.uint8).transpose(2, 0, 1)
            c = np.asarray(Image.open(scl), np.uint8)
        valid = a.max(0) > 0
        if valid.sum() < 0.02 * size * size:
            continue
        valid &= ~np.isin(c, BAD_SCL)
        valid &= ~dilate(np.isin(c, BAD_SCL[1:]), 3)               # grow cloud and shadow by 3 px
        stack.append(a); masks.append(valid); ids.append(f["id"])
        print(f"  {f['id']}  cloud {f['properties']['eo:cloud_cover']:.0f}%  clear in box {valid.mean()*100:.0f}%", file=sys.stderr)
    st = np.stack(stack); mk = np.stack(masks)
    nclear = mk.sum(0).astype(np.int16)
    rgb = np.zeros((size, size, 3), np.uint8)
    for r0 in range(0, size, 128):
        blk = st[:, :, r0:r0 + 128, :].astype(np.float32)           # N,3,h,W
        m = mk[:, r0:r0 + 128, :][:, None]
        blk = np.where(m, blk, np.nan)
        with np.errstate(all="ignore"):
            med = np.nanmedian(blk, axis=0)                          # 3,h,W
        rgb[r0:r0 + 128] = np.nan_to_num(med, nan=0).transpose(1, 2, 0).round().astype(np.uint8)
    return rgb, nclear, ids
