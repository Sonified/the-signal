#!/usr/bin/env bash
# The World scene's globe colour texture, at the widths its Globe texture
# setting asks for (scenes/world/globe.js):
#
#   tools/world-data/globe-sizes.sh [source.jpg]
#
# The source is NASA Visible Earth's Blue Marble (land surface, ocean
# colour and sea ice), 8192 x 4096, equirectangular, as kept beside the
# HEARTS Earth (../HEARTS/earth/textures/Albedo-8192.jpg); see
# assets/world/CREDITS.md. It is copied as color.jpg (the 8K) and shrunk
# with macOS sips to color-4096.jpg and color-2048.jpg.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${1:-../HEARTS/earth/textures/Albedo-8192.jpg}"
OUT=assets/world/globe
mkdir -p "$OUT"
cp "$SRC" "$OUT/color.jpg"
for w in 4096 2048; do
  sips -Z "$w" -s format jpeg -s formatOptions 88 "$SRC" --out "$OUT/color-$w.jpg" >/dev/null
done
ls -l "$OUT"
