# world-data: sharper map patches for the 3D Earth scene

Makes the close-up map patches under `assets/world/<place>/<level>/` (color.jpg, height.png, meta.json) and the
credits in `assets/world/CREDITS.md`. Nothing here is app code.

## Rebuild everything from nothing

    sh tools/world-data/build.sh

Swap the earthquake for another one (USGS event id), then rebuild:

    sh tools/world-data/build.sh <usgs-event-id>

Single steps (all with `python3 -I` from the repo root):

    python3 -I tools/world-data/fetch_event.py <usgs-event-id> [place-id=quake]   # assets/world/quake/event.json
    python3 -I tools/world-data/fetch_place.py                                    # confirms Halema'uma'u in places.json (USGS gazetteer)
    python3 -I tools/world-data/make_patches.py [place or place/level ...]        # e.g. kilauea/crater
    python3 -I tools/world-data/check_patches.py                                  # sizes, budgets, previews in cache/preview/

Downloads are cached in `tools/world-data/cache/` (git-ignored), so a second run is fast. About 1.5 GB for a first
run (Sentinel-2 windows, ETOPO tiles). The first run takes 20 to 40 minutes, mostly the Sentinel-2 windows.

## What is on this Mac

python3 with PIL and numpy, and `gdalwarp` (Homebrew GDAL, used only to read the cloud-optimised Sentinel-2 files and
the NOAA netCDF tiles). No keys, no accounts. Requests carry a generic User-Agent and wait 0.25 s apart.

## Places and levels

Boxes are square on the ground at the place's latitude, centred on the place; the image covers exactly the bbox in
plate carree (x linear in longitude, y linear in latitude, north up).

| place/level | box | colour | height | colour source |
|---|---|---|---|---|
| kilauea/wide | 2000 km | 2048 | 1024 | NASA Blue Marble (GIBS) |
| kilauea/near | 160 km | 4096 | 2048 | NASA Landsat WELD (GIBS), Blue Marble in open sea |
| kilauea/close | 30 km | 4096 | 2048 | Sentinel-2 median composite (see CREDITS) |
| kilauea/crater | 6 km | 4096 | 2048 | USGS National Map orthoimagery (NAIP) |
| quake/wide | 2000 km | 2048 | 1024 | NASA Blue Marble (GIBS) |
| quake/near | 100 km | 2048 | 1024 | NASA Blue Marble (GIBS) |

Heights: NOAA ETOPO 2022 (land and sea floor) everywhere; the three Kilauea levels from near to crater use USGS 3DEP
over land and ETOPO for the sea floor. 8-bit: black is `elevMin`, white is `elevMax` (metres, in meta.json).

meta.json: id, level, bbox [west, south, east, north], elevMin, elevMax, imageDate, source, licence, credit.

## Files

- `wd_common.py`   cached polite fetching, patch geometry, ETOPO and 3DEP height access
- `fetch_event.py` USGS earthquake catalog to event.json
- `fetch_place.py` USGS gazetteer check of the Kilauea coordinates
- `s2_composite.py` cloud-masked Sentinel-2 median for one box (needs gdalwarp)
- `make_patches.py` builds every patch (the level table is at the top)
- `check_patches.py` sizes, meta fields, budgets, side-by-side previews (colour, height, relief over colour)
- `places.json`    Kilauea coordinates with provenance
