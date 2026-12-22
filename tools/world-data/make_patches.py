#!/usr/bin/env python3
"""Build the sharper map patches for the 3D Earth scene.

  python3 -I tools/world-data/make_patches.py [place[/level] ...]     (default: everything)

For each place and level: assets/world/<id>/<level>/{color.jpg,height.png,meta.json}.
Needs assets/world/quake/event.json (fetch_event.py) and places.json (fetch_place.py).
Boxes are square on the ground at the place's latitude. Everything lands on an exact
plate carree grid (x linear in longitude, y linear in latitude, north up, pixel edges on the bbox)."""
import datetime, io, json, math, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageFilter
import wd_common as C

Image.MAX_IMAGE_PIXELS = None
BM_LAYER = "BlueMarble_ShadedRelief_Bathymetry"
BM_NATIVE_DEG = 360.0 / 81920            # 500 m native pixel of the GIBS Blue Marble layers
WELD_LAYER = "Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual"
WELD_TIME = "2000-12-01"
S2_START, S2_END = "2025-12-11", "2026-12-11"
GIBS = "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1"

# place, level -> size on the ground, colour pixels, height pixels, colour source, height source
LEVELS = {
    ("kilauea", "wide"):   dict(km=2000, cpx=2048, hpx=1024, color="bm",   height="etopo"),
    ("kilauea", "near"):   dict(km=170,  cpx=4096, hpx=2048, color="weld", height="dep", center=(19.59, -155.435)),   # centred on the island, not the crater
    ("kilauea", "close"):  dict(km=30,   cpx=4096, hpx=2048, color="s2",   height="dep"),
    ("kilauea", "crater"): dict(km=6,    cpx=4096, hpx=2048, color="naip", height="dep"),
    ("quake", "wide"):     dict(km=2000, cpx=2048, hpx=1024, color="bm",   height="etopo"),
    ("quake", "near"):     dict(km=100,  cpx=2048, hpx=1024, color="bm",   height="etopo"),
}

def m_per_px(bbox, px):
    lat = (bbox[1] + bbox[3]) / 2
    return (bbox[2] - bbox[0]) * C.KM_PER_DEG * 1000 * math.cos(math.radians(lat)) / px

def wms(layer, bbox, req, extra="", fmt="image/png"):
    w, s, e, n = bbox
    url = (GIBS + f"&LAYERS={layer}&STYLES=&SRS=EPSG:4326&BBOX={w},{s},{e},{n}&WIDTH={req}&HEIGHT={req}&FORMAT={fmt}" + extra)
    return Image.open(io.BytesIO(C.fetch(url, tag="gibs"))).convert("RGB")

def blue_marble(bbox, size):
    """NASA Blue Marble with shaded bathymetry on the exact box. Ask for about the native pixel
    count (at most 4096) and let Lanczos do the final scaling."""
    w, s, e, n = bbox
    req = int(min(4096, max(256, round(max(e - w, n - s) / BM_NATIVE_DEG))))
    return wms(BM_LAYER, bbox, req).resize((size, size), Image.LANCZOS)

def sea_fade(bbox, size, km=6.0):
    """Weight 1 over land and within km of it, fading to 0 in open sea (from ETOPO), at size x size."""
    h = C.etopo_height(bbox, 1024)
    land = (h > -30).astype(np.uint8)
    r = max(1, int(round(km * 1000 / m_per_px(bbox, 1024))))
    r = min(r, 500)
    for ax in (0, 1):
        pad = [(0, 0), (0, 0)]; pad[ax] = (r, r)
        land = np.lib.stride_tricks.sliding_window_view(np.pad(land, pad), 2 * r + 1, axis=ax).max(-1)
    im = Image.fromarray(land * 255).filter(ImageFilter.GaussianBlur(max(2, r // 3))).resize((size, size), Image.BILINEAR)
    return np.asarray(im, np.float32)[..., None] / 255.0

def mix(top, bottom, w):
    return Image.fromarray(np.clip(w * np.asarray(top, np.float32) + (1 - w) * np.asarray(bottom, np.float32) + 0.5, 0, 255).astype(np.uint8))

# ---- colour sources --------------------------------------------------------
def color_bm(bbox, size):
    return blue_marble(bbox, size), dict(
        date="2004-08",
        src=(f"NASA Blue Marble: Next Generation with shaded relief and bathymetry (MODIS, cloud-free composite, 500 m native; layer {BM_LAYER}) "
             f"via NASA GIBS WMS, resampled to {m_per_px(bbox, size):.0f} m/px"),
        lic="NASA data: no copyright, free to use with credit (NASA Earthdata data use policy)",
        credit="NASA Earth Observatory, Blue Marble: Next Generation (Reto Stockli); imagery via NASA GIBS (ESDIS)",
        nasa_only=True)

def color_weld(bbox, size):
    """NASA Landsat WELD annual composite (cloud-free, 30 m) over land and coast; Blue Marble for open sea."""
    weld = wms(WELD_LAYER, bbox, size, extra=f"&TIME={WELD_TIME}")
    img = mix(weld, blue_marble(bbox, size), sea_fade(bbox, size))
    return img, dict(
        date="2000 (Landsat annual composite, circa 1999-2000; before the 2018 summit collapse and eruptions)",
        src=(f"NASA Landsat WELD annual true-colour composite (cloud-free, 30 m native, time {WELD_TIME}) via NASA GIBS WMS, resampled to "
             f"{m_per_px(bbox, size):.0f} m/px; open sea farther than about 6 km from land is NASA Blue Marble (500 m)"),
        lic="NASA data: no copyright, free to use with credit (NASA Earthdata data use policy)",
        credit="Landsat WELD composite and NASA Earth Observatory Blue Marble: Next Generation, via NASA GIBS (ESDIS); Landsat is a NASA/USGS mission",
        nasa_only=True)

def color_s2(bbox, size):
    import s2_composite as S2
    rgb, nclear, ids = S2.composite(bbox, size, S2_START, S2_END, max_cloud=80, per_tile=20)
    bm = blue_marble(bbox, size)
    ok = Image.fromarray(((nclear >= 3) * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(9))
    wv = np.asarray(ok.filter(ImageFilter.GaussianBlur(12)), np.float32)[..., None] / 255.0
    img = mix(Image.fromarray(rgb), bm, wv)
    gap = 100 - float((wv[..., 0] > 0.5).mean()) * 100
    return img, dict(
        date=f"{S2_START} to {S2_END} (median of {len(ids)} cloud-masked Sentinel-2 scenes; after 2018)",
        src=(f"Sentinel-2 L2A true colour (10 m native), per-pixel median of {len(ids)} cloud-masked scenes from the Earth Search STAC catalog on AWS Open Data, "
             f"{m_per_px(bbox, size):.1f} m/px grid (true detail is the 10 m of the satellite); {gap:.0f}% of the box (no clear look) is NASA Blue Marble (500 m)"),
        lic="Copernicus Sentinel data: free, full and open (EU Regulation 1159/2013); NASA data: no copyright, credit requested",
        credit="Contains modified Copernicus Sentinel data 2025-2026 (ESA); gaps: NASA Earth Observatory Blue Marble via NASA GIBS",
        nasa_only=False)

NAIP = "https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer"

def color_naip(bbox, size):
    """USGS National Map orthoimagery (NAIP, 1 m), requested in four quarters (service limit 4000 px),
    then a seam in the top strip (a neighbouring photo with a different exposure) is tone-matched and the
    haze removed with a percentile stretch."""
    w, s, e, n = bbox
    req = min(size, 4000)                      # service limit; a single request avoids seams between pieces
    url = (NAIP + f"/exportImage?bbox={w},{s},{e},{n}&bboxSR=4326&imageSR=4326&size={req},{req}"
           "&format=png&interpolation=RSP_BilinearInterpolation&f=image")
    im = Image.open(io.BytesIO(C.fetch(url, tag="naip", retries=5))).convert("RGB")
    if req != size:
        im = im.resize((size, size), Image.LANCZOS)
    img = np.asarray(im, np.uint8)
    f = img.astype(np.float32)
    # seam: biggest step in the row means near the top edge
    top = int(size * 0.06)
    rm = f[:top + 12].mean(axis=(1, 2))
    sc = np.array([abs(rm[k:k + 6].mean() - rm[k - 6:k].mean()) for k in range(6, top)])
    k = int(np.argmax(sc)) + 6 + 3                       # first row clearly inside the main photo
    if sc.max() > 12 and k > 12:
        ref = f[k + 4:k + 404]
        for ch in range(3):
            a, b = f[:k, :, ch], ref[..., ch]
            f[:k, :, ch] = (a - a.mean()) / max(a.std(), 1e-3) * b.std() + b.mean()
        for i, r in enumerate(range(k - 4, k + 4)):          # the few blended rows on the seam: interpolate across
            t = (i + 1) / 9.0
            f[r] = f[k - 5] * (1 - t) + f[k + 4] * t
    lo, hi = np.percentile(f, 0.5, axis=(0, 1)), np.percentile(f, 99.5, axis=(0, 1))
    f = np.clip((f - lo) / (hi - lo), 0, 1) ** 0.9 * 255
    # photo dates from the footprint catalog
    q = C.fetch(NAIP + "/query?" + __import__("urllib.parse").parse.urlencode({
        "geometry": json.dumps({"xmin": w, "ymin": s, "xmax": e, "ymax": n, "spatialReference": {"wkid": 4326}}),
        "geometryType": "esriGeometryEnvelope", "spatialRel": "esriSpatialRelIntersects", "where": "Category=1",
        "outFields": "Name,resolution_value", "returnGeometry": "false", "f": "json"}), tag="naip")
    names = [x["attributes"]["Name"] for x in json.loads(q)["features"]]
    dates = sorted({re.search(r"_(\d{8})$", nm).group(1) for nm in names if re.search(r"_(\d{8})$", nm)})
    fmt = [f"{d[:4]}-{d[4:6]}-{d[6:]}" for d in (dates[0], dates[-1])] if dates else ["2011", "2013"]
    dd = fmt[0] if fmt[0] == fmt[1] else "/".join(fmt)
    return Image.fromarray(f.astype(np.uint8)), dict(
        date=f"{dd} (NAIP aerial photography; before the 2018 summit collapse)",
        src=(f"USGS The National Map orthoimagery (USGSNAIPPlus image service; USDA NAIP aerial photography, 1 m native) on a {m_per_px(bbox, size):.1f} m/px grid; "
             "contrast-stretched, and the exposure of the top strip matched to the rest"),
        lic="US Government work (USDA / USGS), public domain",
        credit="USGS, USDA, The National Map: Orthoimagery (NAIP)",
        nasa_only=False)

# ---- height ----------------------------------------------------------------
def height_dep(bbox, k):
    """3DEP over land (1 m lidar where it exists, else 10 m) averaged 2x2 down to k x k; sea floor and
    anything 3DEP lacks from NOAA ETOPO 2022, feathered at the shore. 3DEP readings are only trusted
    where ETOPO says land or shallow shore (above -100 m)."""
    h = C.etopo_height(bbox, k)
    he = np.asarray(Image.fromarray(h).resize((k * 2, k * 2), Image.BILINEAR), np.float32)
    d, ok = C.dep_height(bbox, k * 2, land=(he > -100))
    cnt = ok.reshape(k, 2, k, 2).sum((1, 3)).astype(np.float32)
    dav = (d * ok).reshape(k, 2, k, 2).sum((1, 3)) / np.maximum(cnt, 1)
    cover = Image.fromarray((cnt / 4 * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2))
    wgt = np.asarray(cover, np.float32) / 255.0
    return wgt * dav + (1 - wgt) * h

ETOPO = dict(
    src="NOAA NCEI ETOPO 2022 15 arc-second global relief (land and sea floor, about 460 m), regridded to plate carree at {mpp:.0f} m/px",
    lic="US Government work (NOAA NCEI): no use restrictions stated, credit requested",
    credit=("NOAA National Centers for Environmental Information. 2022: ETOPO 2022 15 Arc-Second Global Relief Model. NOAA NCEI. DOI:10.25921/fd45-gt74"))

def build(place, level, lat, lon):
    cfg = LEVELS[(place, level)]
    if "center" in cfg:
        lat, lon = cfg["center"]
    bbox = C.patch_bbox(lat, lon, cfg["km"])
    out = os.path.join(C.WORLD, place, level)
    os.makedirs(out, exist_ok=True)
    print(f"{place}/{level}  bbox {bbox}", flush=True)
    img, ci = {"bm": color_bm, "weld": color_weld, "s2": color_s2, "naip": color_naip}[cfg["color"]](bbox, cfg["cpx"])
    img.save(os.path.join(out, "color.jpg"), quality=85, optimize=True)
    hmpp = m_per_px(bbox, cfg["hpx"])
    if cfg["height"] == "dep":
        h = height_dep(bbox, cfg["hpx"])
        hsrc = ("USGS 3DEP bare-earth DEM from The National Map over land (1 m lidar of the project HI_Hawaii_Island_Lidar_NOAA_2017 where it exists, 10 m elsewhere; a 2017 survey, so Halema'uma'u appears as it was before the 2018 collapse, floor near 1,025 m), "
                f"averaged to {hmpp:.1f} m/px, joined at the shore to NOAA NCEI ETOPO 2022 (about 460 m) for the sea floor")
        hlic = "USGS 3DEP: US Government work, public domain; NOAA NCEI ETOPO 2022: US Government work, no use restrictions stated"
        hcred = "3DEP data courtesy of the U.S. Geological Survey; " + ETOPO["credit"]
    else:
        h = C.etopo_height(bbox, cfg["hpx"])
        hsrc, hlic, hcred = ETOPO["src"].format(mpp=hmpp), ETOPO["lic"], ETOPO["credit"]
    emin, emax = int(math.floor(h.min())), int(math.ceil(h.max()))
    g = np.clip(np.round((h - emin) / (emax - emin) * 255.0), 0, 255).astype(np.uint8)
    Image.fromarray(g, "L").save(os.path.join(out, "height.png"), optimize=True)
    meta = {"id": place, "level": level, "bbox": bbox, "elevMin": emin, "elevMax": emax,
            "imageDate": ci["date"],
            "source": f"color: {ci['src']}. height: {hsrc}.",
            "licence": f"color: {ci['lic']}. height: {hlic}.",
            "credit": f"{ci['credit']}. {hcred}."}
    with open(os.path.join(out, "meta.json"), "w") as f:
        json.dump(meta, f, indent=2, ensure_ascii=False); f.write("\n")
    print(f"   elev {emin}..{emax} m; color {os.path.getsize(os.path.join(out, 'color.jpg'))/1e6:.2f} MB", flush=True)

def main():
    places = C.load_places()
    want = sys.argv[1:] or ["kilauea", "quake"]
    for (place, level) in LEVELS:
        if any(w == place or w == f"{place}/{level}" for w in want):
            build(place, level, *places[place])

main()
