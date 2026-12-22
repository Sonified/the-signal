#!/bin/sh
# Fetches the small reference pages into cache/ (git-ignored). Polite: one request per second, generic User-Agent.
set -e
cd "$(dirname "$0")"; mkdir -p cache
UA="Mozilla/5.0 (compatible; data-fetch/1.0)"
get() { curl -sS -f -A "$UA" -o "cache/$2" "$1"; sleep 1; }
get https://ssd.jpl.nasa.gov/planets/approx_pos.html approx_pos.html
for p in mercury venus earth mars jupiter saturn uranus neptune moon; do get https://nssdc.gsfc.nasa.gov/planetary/factsheet/${p}fact.html ${p}fact.html; done
get https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html satringfact.html
