# tools/solar-data

Builds `assets/world/solar/` (planet elements, textures, MMS data and model, six audio clips, position check, Europa Clipper path) from public NASA and JPL pages. Credits and terms for every output: `assets/world/CREDITS.md`, section `solar/`. Leads and terms for the audio: `assets/world/solar/audio-leads.md`.

Needs, all already on this Mac: node (22), python3 with Pillow, numpy and scipy, ffmpeg, curl. No account or key. Requests go to NASA and JPL sites only, with a generic User-Agent, one per second or slower. Raw downloads land in `cache/` (git-ignored, untrusted: only read it with the scripts here, and run Python with `-I`).

## Rebuild from nothing

```sh
cd tools/solar-data
./fetch.sh                       # JPL elements page, NASA fact sheets -> cache/
node build-bodies.mjs            # assets/world/solar/bodies.json (elements parsed from the saved JPL page)
node positions.mjs 2026-12-15    # heliocentric x y z in AU, J2000 ecliptic, for every body
node check-horizons.mjs          # compares with JPL Horizons, writes position-check.json (9 requests)
./fetch-textures.sh              # NASA source images -> cache/tex/
python3 -I build-textures.py     # the 2048 x 1024 JPEGs and saturn-ring.png
node build-mms.mjs               # mms.json (the model files are a separate download, see below)
./fetch-audio.sh                 # six audio clips -> assets/world/solar/audio/
node fetch-clipper.mjs           # europa-clipper-flyby.json (1 request)
```

The MMS models (`assets/world/solar/mms/mms-a.glb`, `mms-b.glb`) came from `https://assets.science.nasa.gov/content/dam/science/cds/3d/resources/model/magnetospheric-multiscale-(mms)-(a)/Magnetospheric%20Multiscale%20(MMS)%20(A).glb` and the same path with `(b)`; fetch with curl, no script.

## Position accuracy

`positions.mjs` uses JPL's Table 1 elements (valid 1800 to 2050). The check against Horizons for 2026-12-15 00:00 UTC is in `assets/world/solar/position-check.json`: errors in AU are 0.00002 for Earth-Moon barycentre, 0.0032 for Jupiter and 0.012 for Saturn, inside the accuracy JPL states for these formulae. Earth is the Earth-Moon barycentre (JPL gives no separate Earth row); Earth's centre is 0.00004 AU from the formula's point. The Moon is a circle of mean radius around Earth, phase unknown: approximate, off by up to 0.005 AU.

## Notes

- `build-textures.py` says in its comments exactly what was changed for each map. Saturn's and Neptune's NASA maps are artist-made ("Fictional" in NASA's catalogue); Uranus has no usable NASA map, so `uranus.jpg` and `neptune.jpg` are colour swatches measured on Voyager 2 photos, not maps.
- `positions.mjs` exports `allPositions(jdTDB)` and `jdTDBFromDate(date)` for reuse.
- Europa Clipper: the 10-minute samples bracket the 2026-12-03 flyby; the closest sample is 10,287 km from Earth's centre (about 3,900 km altitude), and the true closest approach falls between samples.
