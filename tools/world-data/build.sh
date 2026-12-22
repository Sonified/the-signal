#!/bin/sh
# Rebuild every world patch from nothing. Re-runnable: downloads are cached in
# tools/world-data/cache/ (git-ignored), so a second run is fast and offline-safe.
#   sh tools/world-data/build.sh
# Swap the earthquake:  sh tools/world-data/build.sh <usgs-event-id>
set -e
cd "$(dirname "$0")"
EVENT="${1:-official20110311054624120_30}"      # 2011 Tohoku, M9.1 (placeholder)
python3 -I fetch_event.py "$EVENT" quake        # USGS catalog -> assets/world/quake/event.json
python3 -I fetch_place.py                       # USGS gazetteer -> places.json (Halema'uma'u)
python3 -I make_patches.py kilauea quake        # colour, height, meta for all four patches
python3 -I check_patches.py                     # size budget + shape checks, writes previews to cache/
