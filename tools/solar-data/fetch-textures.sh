#!/bin/sh
# Downloads the NASA source images for the textures into cache/tex/ (git-ignored, untrusted). One request per second.
set -e
cd "$(dirname "$0")"; mkdir -p cache/tex
UA="Mozilla/5.0 (compatible; data-fetch/1.0)"
get() { curl -sS -f -L -A "$UA" -o "cache/tex/$2" "$1"; sleep 1; }
R=https://raw.githubusercontent.com/nasa/NASA-3D-Resources/master/Images%20and%20Textures
get "$R/Saturn/Saturn.jpg"   nasa3d-Saturn.jpg
get "$R/Neptune/Neptune.jpg" nasa3d-Neptune.jpg
get "$R/Mars/Mars.jpg"       nasa3d-Mars.jpg
get "$R/Venus/Venus.jpg"     nasa3d-Venus.jpg
A=http://images-assets.nasa.gov/image
for id in PIA07782 PIA17386 PIA18182 PIA06193 PIA01492; do get "$A/$id/$id~orig.jpg" nasa-$id-orig.jpg; done
get https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_poles_2k.tif lroc_color_poles_2k.tif
