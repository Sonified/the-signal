"""Shared helpers for tools/world-data: polite cached fetching, patch geometry,
terrarium elevation sampling. Standard library plus PIL and numpy only."""
import hashlib, math, os, sys, time, urllib.parse, urllib.request, io, json

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
CACHE = os.path.join(HERE, "cache")
WORLD = os.path.join(ROOT, "assets", "world")
UA = "Mozilla/5.0 (compatible; map-data-fetch/1.0)"
KM_PER_DEG = 111.195          # mean Earth radius 6371 km
DELAY = 0.25                  # seconds between network requests

_last = [0.0]

def fetch(url, data=None, headers=None, tag=None, retries=3, path_only=False, ext=""):
    """GET (or POST data) with an on-disk cache keyed by the URL. Returns bytes.
    Waits DELAY seconds between real network requests."""
    key = hashlib.sha1((url + (data.decode() if data else "")).encode()).hexdigest()[:20]
    sub = os.path.join(CACHE, tag or "http")
    os.makedirs(sub, exist_ok=True)
    path = os.path.join(sub, key + ext)
    if os.path.exists(path):
        if path_only:
            return path
        with open(path, "rb") as f:
            return f.read()
    for attempt in range(retries):
        wait = DELAY - (time.time() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.time()
        req = urllib.request.Request(url, data=data, headers={"User-Agent": UA, **(headers or {})})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                body = r.read()
            with open(path + ".part", "wb") as f:
                f.write(body)
            os.replace(path + ".part", path)
            return path if path_only else body
        except Exception as e:
            if attempt == retries - 1:
                raise
            time.sleep(6 * (attempt + 1))

def patch_bbox(lat, lon, size_km):
    """Box centred on (lat, lon), size_km square on the ground at the centre
    latitude: [west, south, east, north] in degrees."""
    dlat = size_km / KM_PER_DEG / 2
    dlon = dlat / math.cos(math.radians(lat))
    return [round(lon - dlon, 6), round(lat - dlat, 6), round(lon + dlon, 6), round(lat + dlat, 6)]

def load_places():
    """Returns {id: (lat, lon)} for the places: kilauea from places.json, quake from its event.json."""
    with open(os.path.join(HERE, "places.json")) as f:
        pl = json.load(f)
    out = {"kilauea": (pl["kilauea"]["latitude"], pl["kilauea"]["longitude"])}
    with open(os.path.join(WORLD, "quake", "event.json")) as f:
        ev = json.load(f)
    out["quake"] = (ev["latitude"], ev["longitude"])
    return out

# ---- elevation ------------------------------------------------------------
def _gdal(cmd):
    import subprocess
    env = dict(os.environ, GDAL_HTTP_USERAGENT=UA)
    r = subprocess.run(cmd, env=env, capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit("gdal failed: " + " ".join(cmd[:2]) + "\n" + r.stderr[:500])

def etopo_height(bbox, size):
    """NOAA NCEI ETOPO 2022 (15 arc-second, land plus sea floor, metres) resampled onto the exact
    plate carree box with GDAL. The source is already plate carree, so this is a plain regrid:
    area-averaged when the output is coarser than the source, bilinear when finer. Returns float32 [size,size]."""
    import math, numpy as np
    from PIL import Image
    w, s, e, n = bbox
    tiles = []
    for north in range((math.floor(s / 15) + 1) * 15, (math.floor((n - 1e-9) / 15) + 1) * 15 + 1, 15):
        for west in range(math.floor(w / 15) * 15, math.floor((e - 1e-9) / 15) * 15 + 1, 15):
            name = f"ETOPO_2022_v1_15s_{'N' if north >= 0 else 'S'}{abs(north):02d}{'E' if west >= 0 else 'W'}{abs(west):03d}_surface.nc"
            url = "https://www.ngdc.noaa.gov/thredds/fileServer/global/ETOPO2022/15s/15s_surface_elev_netcdf/" + name
            tiles.append(fetch(url, tag="etopo", path_only=True, ext=".nc"))
    out = os.path.join(CACHE, "etopo", "out-%s.tif" % abs(hash(json.dumps([bbox, size]))))
    src_deg = 15.0 / 3600
    rs = "average" if (e - w) / size > src_deg else "bilinear"
    if os.path.exists(out):
        os.remove(out)
    _gdal(["gdalwarp", "-q", "-overwrite", "-t_srs", "EPSG:4326", "-te", str(w), str(s), str(e), str(n),
           "-ts", str(size), str(size), "-r", rs, "-ot", "Float32", "-srcnodata", "-99999", "-dstnodata", "-99999",
           "-of", "GTiff"] + tiles + [out])
    a = np.asarray(Image.open(out), np.float32).copy()
    os.remove(out)
    return a

def dep_height(bbox, size, chunk=1024, land=None):
    """USGS 3DEP bare-earth DEM (The National Map; 1 m lidar where it exists, else 1/3 arc-second) for
    the box, plate carree, size x size, in metres. The service times out on big requests, so it is
    fetched in chunk x chunk pieces, each asked for 32 px wider on every side; the overlaps are
    cross-faded so no seam or one-pixel step shows where pieces meet.
    land: optional bool [size,size]; readings outside it (sea) are dropped. Returns (height float32, valid bool)."""
    import numpy as np
    from PIL import Image
    w, s_, e, n = bbox
    M = 32
    num = np.zeros((size, size), np.float64); wv = np.zeros((size, size), np.float64); wt = np.zeros((size, size), np.float64)

    def ramp(length, lo_edge, hi_edge):
        r = np.ones(length)
        t = (np.arange(M) + 0.5) / M
        if lo_edge:
            r[:M] = t
        if hi_edge:
            r[-M:] = t[::-1]
        return r

    def piece(r0, c0, r1, c1):
        R0, C0, R1, C1 = r0 - M, c0 - M, r1 + M, c1 + M          # asked-for window, may stick out of the box
        cw, cs = w + (e - w) * C0 / size, w + (e - w) * C1 / size
        cn, cso = n - (n - s_) * R0 / size, n - (n - s_) * R1 / size
        url = ("https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?"
               f"bbox={cw:.9f},{cso:.9f},{cs:.9f},{cn:.9f}&bboxSR=4326&imageSR=4326&size={C1 - C0},{R1 - R0}&format=tiff&pixelType=F32"
               "&interpolation=RSP_BilinearInterpolation&f=image")
        for attempt in range(3):                      # the service sometimes returns a cut-off TIFF; never keep one
            path = fetch(url, tag="3dep", retries=5, path_only=True)
            try:
                a = np.asarray(Image.open(path), np.float32)
                break
            except OSError:
                if os.path.getsize(path) < 4000:         # a few hundred bytes: the service's reply for a piece with no data at all (open sea)
                    return
                os.remove(path)
        else:
            if min(r1 - r0, c1 - c0) <= 64:
                raise RuntimeError("3DEP keeps returning a damaged tile")
            rm, cm = (r0 + r1) // 2, (c0 + c1) // 2   # ask for the four quarters instead
            for a0, b0, a1, b1 in ((r0, c0, rm, cm), (r0, cm, rm, c1), (rm, c0, r1, cm), (rm, cm, r1, c1)):
                piece(a0, b0, a1, b1)
            return
        ok = np.isfinite(a) & (a > -20) & (a < 4500) & (a != 0)      # land only: fill values and sea readings are dropped
        wgt = np.outer(ramp(R1 - R0, r0 > 0, r1 < size), ramp(C1 - C0, c0 > 0, c1 < size))
        # clip the padded window to the box
        ra, rb, ca, cb = max(R0, 0), min(R1, size), max(C0, 0), min(C1, size)
        sl = (slice(ra - R0, rb - R0), slice(ca - C0, cb - C0))
        gl = (slice(ra, rb), slice(ca, cb))
        num[gl] += (np.where(ok, a, 0) * ok * wgt)[sl]
        wv[gl] += (ok * wgt)[sl]
        wt[gl] += wgt[sl]

    for r0 in range(0, size, chunk):
        for c0 in range(0, size, chunk):
            piece(r0, c0, min(size, r0 + chunk), min(size, c0 + chunk))
    h = (num / np.maximum(wv, 1e-9)).astype(np.float32)
    valid = (wv / np.maximum(wt, 1e-9)) > 0.5
    if land is not None:
        valid &= land
    return np.where(valid, h, 0).astype(np.float32), valid
