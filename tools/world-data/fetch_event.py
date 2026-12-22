#!/usr/bin/env python3
"""Fetch one earthquake from the USGS catalog and write assets/world/<place>/event.json.

  python3 -I tools/world-data/fetch_event.py <usgs-event-id> [place-id=quake]

Swapping the quake later is one command, then rerun build.sh.
Example id: official20110311054624120_30 (2011 Tohoku, M9.1)."""
import datetime, json, os, sys, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wd_common as C

def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    eid = sys.argv[1]
    place = sys.argv[2] if len(sys.argv) > 2 else "quake"
    url = "https://earthquake.usgs.gov/fdsnws/event/1/query?" + urllib.parse.urlencode({"eventid": eid, "format": "geojson"})
    f = json.loads(C.fetch(url, tag="usgs"))
    lon, lat, depth = f["geometry"]["coordinates"]
    p = f["properties"]
    rec = {
        "usgsEventId": f["id"],
        "query": url,
        "title": p["title"],
        "place": p["place"],
        "magnitude": p["mag"],
        "magType": p["magType"],
        "latitude": lat,
        "longitude": lon,
        "depthKm": depth,
        "timeUtc": datetime.datetime.fromtimestamp(p["time"] / 1000, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
        "timeMs": p["time"],
        "eventPage": p["url"],
        "source": "USGS Earthquake Hazards Program, ComCat catalog (FDSN event web service)",
        "licence": "US Government work, public domain",
        "credit": "U.S. Geological Survey",
    }
    out = os.path.join(C.WORLD, place, "event.json")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w") as fh:
        json.dump(rec, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    print(out); print(json.dumps(rec, indent=2))

main()
