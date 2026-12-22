# Builds assets/world/solar/<id>.jpg (2048x1024, quality 85) and saturn-ring.png from the NASA sources in cache/tex/.
# Run with:  python3 -I tools/solar-data/build-textures.py      (needs Pillow and numpy)
import os, sys
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates, gaussian_filter, gaussian_filter1d
Image.MAX_IMAGE_PIXELS = None
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'cache', 'tex')
OUT = os.path.join(HERE, '..', '..', 'assets', 'world', 'solar')
os.makedirs(OUT, exist_ok=True)
W, H = 2048, 1024

def load(name):
    return Image.open(os.path.join(SRC, name)).convert('RGB')

def close_seam(img, n=48):
    """Make the left and right edges meet: spread the jump between the last and first columns over n columns each side (rows keep their content)."""
    a = np.asarray(img).astype(np.float32)
    d = a[:, -3:].mean(axis=1) - a[:, :3].mean(axis=1)           # per row: right edge minus left edge, H x 3
    ramp = (1 - np.arange(n) / n)[None, :, None]                   # 1 at the seam, 0 n columns away
    a[:, :n] += 0.5 * d[:, None, :] * ramp
    a[:, -n:] -= 0.5 * d[:, None, :] * ramp[:, ::-1]
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))

def save(img, name):
    img = img.resize((W, H), Image.LANCZOS) if img.size != (W, H) else img
    img = close_seam(img)
    img.save(os.path.join(OUT, name), 'JPEG', quality=85, optimize=True)
    print('wrote', name, os.path.getsize(os.path.join(OUT, name)))

# Mars, Venus, Saturn, Neptune: NASA 3D Resources maps (JPL Solar System Simulator), only upscaled.
for n in ['Mars', 'Venus']:
    save(load('nasa3d-%s.jpg' % n), n.lower() + '.jpg')

# Saturn: the JPL map is far more orange than Cassini's natural-colour portrait PIA06193. Keep the map's light-and-dark banding (its luminance)
# and give it the portrait's mean colour, measured on a box of the lit equatorial disc clear of the rings.
port = np.asarray(Image.open(os.path.join(SRC, 'nasa-PIA06193-orig.jpg')).convert('RGB').crop((4900, 2700, 5700, 3300))).astype(np.float32)
sat = np.asarray(load('nasa3d-Saturn.jpg')).astype(np.float32)
sl = sat.mean(axis=2, keepdims=True)
target = port.mean(axis=(0, 1))
rel = sl / sl[90:270].mean()
print('saturn target colour', target.round(1))
save(Image.fromarray(np.clip(rel * target[None, None, :], 0, 255).astype(np.uint8)), 'saturn.jpg')

# Neptune: NASA's Solar System Simulator map is marked "Fictional" (artist-made, Don Davis) and carries his name in its credit, so it is kept only as
# neptune-davis.jpg. The shipped neptune.jpg is zonal: the latitude-band colours measured on the Voyager 2 full-disc photo PIA01492 (orthographic
# view, north up, sub-observer latitude about -30 degrees), spread evenly around the planet. Features such as the Great Dark Spot are not reproduced:
# they were seen from one side only, and an unprojected single view leaves a visible smear on the sphere.
nep = np.asarray(load('nasa-PIA01492-orig.jpg')).astype(np.float32)
CX, CY, RR, PHI0 = 1085.0, 1085.0, 1046.0, np.radians(-30.0)
lon = (np.arange(W) + 0.5) / W * 2 * np.pi - np.pi
lat = np.pi / 2 - (np.arange(H) + 0.5) / H * np.pi
LON, LAT = np.meshgrid(lon, lat)
cosc = np.sin(PHI0) * np.sin(LAT) + np.cos(PHI0) * np.cos(LAT) * np.cos(LON)
X = RR * np.cos(LAT) * np.sin(LON)
Y = RR * (np.cos(PHI0) * np.sin(LAT) - np.sin(PHI0) * np.cos(LAT) * np.cos(LON))
px, py = CX + X, CY - Y
samp = np.stack([map_coordinates(nep[:, :, k], [py, px], order=1, mode='nearest') for k in range(3)], axis=2)
lum_s = samp.mean(axis=2)
lum_s = samp.mean(axis=2)
w = np.clip((cosc - 0.45) / 0.35, 0, 1)
bins = np.linspace(0.45, 1.0, 12); prof = []
for k in range(len(bins) - 1):
    mk = (cosc >= bins[k]) & (cosc < bins[k + 1]) & (lum_s > 15)
    prof.append(lum_s[mk].mean() if mk.any() else np.nan)
prof = np.array(prof); prof = prof / np.nanmax(prof)       # limb darkening, divided out
corr = np.interp(cosc, (bins[:-1] + bins[1:]) / 2, prof, left=prof[0], right=prof[-1])
samp_c = samp / np.maximum(corr, 0.5)[:, :, None]
good = (w > 0.85)[:, :, None]
band = (samp_c * good).sum(axis=1) / np.maximum(good.sum(axis=1), 1)
seen_rows = good[:, :, 0].sum(axis=1) > 20
rows = np.arange(H)
band = np.stack([np.interp(rows, rows[seen_rows], band[seen_rows, k]) for k in range(3)], axis=1)
band = gaussian_filter1d(band, 4, axis=0)
Image.fromarray(np.clip(np.repeat(band[:, None, :], W, axis=1), 0, 255).astype(np.uint8)).save(os.path.join(OUT, 'neptune.jpg'), 'JPEG', quality=85, optimize=True)
print('wrote neptune.jpg (zonal, Voyager 2 PIA01492)', os.path.getsize(os.path.join(OUT, 'neptune.jpg')))
# The artist-made JPL map, kept as an alternative (credit names Don Davis, so not NASA-only).
save(load('nasa3d-Neptune.jpg'), 'neptune-davis.jpg')

# Moon: SVS CGI Moon Kit, already 2048x1024.
save(load('lroc_color_poles_2k.tif'), 'moon.jpg')

# Jupiter: Cassini cylindrical map is 3601 columns with column 0 and column 3600 the same meridian; drop the duplicate so the wrap is clean.
j = np.asarray(load('nasa-PIA07782-orig.jpg'))[:, :3600]
save(Image.fromarray(j), 'jupiter.jpg')

# Mercury: MESSENGER enhanced-colour map (false colour, strongly blue/orange). Keep its brightness and a small part of its colour,
# tinted toward Mercury's real brown-grey. Rows with no or poor data at the poles blend into the horizontal mean of the rows next to them.
m = np.asarray(load('nasa-PIA17386-orig.jpg')).astype(np.float32)
TOP, BOT = 60, 110
def blend_pole(m, rows, ref_rows, fade):
    ref = m[ref_rows].mean(axis=0, keepdims=True).mean(axis=1, keepdims=True)    # 1x1x3 mean colour of the good rows
    for k, r in enumerate(rows):
        w = fade[k]                                                              # 1 = fully replaced
        m[r] = m[r] * (1 - w) + ref[0] * w
top_rows = list(range(0, TOP)); bot_rows = list(range(m.shape[0] - BOT, m.shape[0]))
blend_pole(m, top_rows, slice(TOP, TOP + 40), np.clip(1.0 - np.arange(TOP) / TOP + 0.15, 0, 1))
blend_pole(m, bot_rows, slice(m.shape[0] - BOT - 40, m.shape[0] - BOT), np.clip(np.arange(BOT) / BOT, 0, 1) ** 0.8)
m[:6] = m[6]; m[-3:] = m[-4]
lum = (m * np.array([0.299, 0.587, 0.114], dtype=np.float32)).sum(axis=2, keepdims=True)
warm = np.array([1.06, 0.99, 0.90], dtype=np.float32)
m = np.clip((lum * warm * 1.25) + 0.12 * (m - lum), 0, 255)
save(Image.fromarray(m.astype(np.uint8)), 'mercury.jpg')

# Uranus: no NASA global map exists (Voyager 2 saw a nearly featureless planet). A flat colour sampled from the Voyager 2 photo
# PIA18182 (brightest 12 percent of the lit disc), with a gentle polar brightening. A derived swatch, not a map.
u = np.asarray(load('nasa-PIA18182-orig.jpg')).astype(np.float32)
lumu = u.mean(axis=2)
disc = lumu > 40
thr = np.percentile(lumu[disc], 88)
base = u[disc & (lumu >= thr)].mean(axis=0)
base = base / base.max() * 215.0             # a calm cyan, not the glare of the brightest patch
lat = np.linspace(1, -1, H)[:, None, None]    # +1 top (north) to -1 bottom (south)
shade = 1.0 + 0.06 * np.abs(lat) ** 3 - 0.03 * (1 - np.abs(lat))
tex = np.clip(base[None, None, :] * shade, 0, 255) * np.ones((H, W, 1), dtype=np.float32)
Image.fromarray(tex.astype(np.uint8)).save(os.path.join(OUT, 'uranus.jpg'), 'JPEG', quality=85, optimize=True)
print('uranus base colour', base.round(1))

# Saturn ring: a radial strip read along the major axis of the lit ansa in Cassini's natural-colour portrait PIA06193.
# Column 0 = C ring inner edge (74,658 km), last column = A ring outer edge (136,775 km); linear in radius.
IN_KM, OUT_KM = 74658.0, 136775.0
p = np.asarray(load('nasa-PIA06193-orig.jpg')).astype(np.float32)
g = p.mean(axis=2)
# Tips of the ring ellipse: the extreme left and right columns that hold any light (the thin F ring, 140,180 km, is the outermost light).
mask = g > 22
right = np.array([np.where(mask[r])[0].max() if mask[r].any() else -1 for r in range(g.shape[0])])
left = np.array([np.where(mask[r])[0].min() if mask[r].any() else 10**6 for r in range(g.shape[0])])
tr = np.array([right.max(), right.argmax()], dtype=np.float64)
tl = np.array([left.min(), left.argmin()], dtype=np.float64)
c = (tr + tl) / 2.0
d = tr - c
Lpx = float(np.hypot(*d))
u = d / Lpx
nrm = np.array([-u[1], u[0]])
km_per_px = 140180.0 / Lpx          # F ring core radius over the centre-to-tip distance
print('ring centre', c, 'centre-to-tip px', round(Lpx, 1), 'km/px', round(km_per_px, 2), '-> A outer edge at px', round(136775 / km_per_px, 1))
N = 2048
r_km = np.linspace(IN_KM, OUT_KM, N)
r_px = r_km / km_per_px
def sample(img2d, half=4):
    acc = 0
    for k in range(-half, half + 1):
        pts = c[None, :] + r_px[:, None] * u[None, :] + k * nrm[None, :]
        acc = acc + map_coordinates(img2d, [pts[:, 1], pts[:, 0]], order=1)
    return acc / (2 * half + 1)
rgb = np.stack([sample(p[:, :, k]) for k in range(3)], axis=1)       # N x 3
lum = rgb.mean(axis=1)
alpha = np.clip(lum / 115.0, 0, 1) ** 0.9
# Colour at full brightness: smooth chroma, scale to a fixed lightness so the alpha carries the density.
rgb_s = gaussian_filter1d(rgb, 6, axis=0)
col = np.clip(rgb_s * (175.0 / np.maximum(rgb_s.mean(axis=1, keepdims=True), 8.0)), 0, 255)
alpha = np.where(lum < 4, 0, alpha)
strip = np.concatenate([col, 255 * alpha[:, None]], axis=1).astype(np.uint8)   # N x 4
img = Image.fromarray(np.repeat(strip[None, :, :], 16, axis=0), 'RGBA')
img.save(os.path.join(OUT, 'saturn-ring.png'), optimize=True)
print('wrote saturn-ring.png', os.path.getsize(os.path.join(OUT, 'saturn-ring.png')))
