#!/usr/bin/env python3
"""Confirm Halema'uma'u Crater's coordinates from the USGS gazetteer (GNIS) and
write them to places.json.   python3 -I tools/world-data/fetch_place.py"""
import json, os, sys, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wd_common as C

def main():
    p = os.path.join(C.HERE, "places.json")
    pl = json.load(open(p))
    url = pl["kilauea"]["query"]
    d = json.loads(C.fetch(url, tag="gnis"))
    hits = [f for f in d["features"] if f["attributes"]["gaz_name"].startswith("Halema") and f["attributes"]["gaz_featureclass"] == "Crater"]
    if len(hits) != 1:
        sys.exit(f"expected one Halema'uma'u crater, got {len(hits)}")
    lon, lat = hits[0]["geometry"]["points"][0]
    pl["kilauea"]["latitude"] = round(lat, 6)
    pl["kilauea"]["longitude"] = round(lon, 6)
    json.dump(pl, open(p, "w"), indent=2, ensure_ascii=False); open(p, "a").write("\n")
    print("Halema'uma'u Crater", round(lat, 6), round(lon, 6))

main()
