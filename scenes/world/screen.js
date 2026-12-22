// The World scene's video screen: where the place sits on screen, so the
// slide video can grow out of it when the flight lands ("the video screen
// appears there"). No GPU work of its own: it projects the place's point
// with the shared view (frame.js projectPoint) and publishes an anchor.
//
// THE ANCHOR, on S under keys that are not scene state (so nothing saves,
// sends or steps them; every screen computes its own from the shared state
// and the room clock, so all agree):
//   S.worldAnchorX, S.worldAnchorY   the point, target device px
//   S.worldAnchorW                   the small screen's width there, px
//   S.worldAnchorK                   0 (all at the point) .. 1 (the normal frame)
//   S.worldAnchorT                   the frame time (ms) it was written
// gpu/slides.js reads it only while worldOn and worldScreen are both on and
// the stamp is fresh, so a page without this scene, or with this part off,
// set aside or not yet loaded, draws its slides exactly as before.
//
// K over a flight: landed at a place marked `screen` (places.js), it eases
// from 0 to 1 over GROW_MS from the arrival, out of the place's point at the
// centre; landed anywhere else, the same out of the visible field's centre.
// Leaving a place marked `screen`, it eases back into the departing point
// over the flight's first SHRINK_MS (or quarter); in the air it is 0.
// Booting at a place with no flight running it is 1, the normal frame.
//
// Allocation per frame: none.
import { PLACES, placeOf, R_EARTH_KM } from './places.js';
import { arrivalAt, flightMs, flightProgress } from './flight.js';
import { projectPoint } from './frame.js';

const GROW_MS = 2500;
const SHRINK_MS = 1500;
const SMALL = 0.12;     // the small screen's width, as a share of the field's shorter side
const D2R = Math.PI / 180;

const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

// The place a flight's start was exactly at (it left after landing), or null.
function placeAt(lat, lon) {
  for (let i = 0; i < PLACES.length; i++) {
    const p = PLACES[i];
    if (Math.abs(p.lat - lat) < 1e-6 && Math.abs(p.lon - lon) < 1e-6) return p;
  }
  return null;
}

export async function make(ctx, shared) {
  const { S } = ctx;
  const pt = { x: 0, y: 0, z: 0, front: false };
  const anchor = { x: 0, y: 0, w: 0, k: 1 };
  shared.anchor = anchor;
  let moving = false;

  function aim(lat, lon, rKm) {
    const fr = shared.frame;
    const la = lat * D2R, lo = lon * D2R, r = (rKm > 0 ? rKm : R_EARTH_KM) / R_EARTH_KM;
    projectPoint(fr, Math.cos(la) * Math.cos(lo) * r, Math.cos(la) * Math.sin(lo) * r, Math.sin(la) * r, pt);
    if (pt.front && Number.isFinite(pt.x) && Number.isFinite(pt.y)) { anchor.x = pt.x; anchor.y = pt.y; }
    else { anchor.x = fr.cx; anchor.y = fr.cy; }
  }

  return {
    update(t, dt, f) {
      if (f <= 0) { moving = false; return; }
      const fr = shared.frame, now = shared.now;
      const place = placeOf(S.worldPlace);
      anchor.w = SMALL * fr.short;
      const p = flightProgress(S, now);
      if (p < 1) {
        const from = placeAt(S.worldFromLat, S.worldFromLon);
        if (from && from.screen) {
          const len = flightMs(S);
          const span = Math.min(SHRINK_MS, 0.25 * len);
          anchor.k = 1 - smooth(span > 0 ? (now - S.worldFlyAt) / span : 1);
          aim(from.lat, from.lon, from.rKm);
        } else {
          anchor.k = 0;
          aim(place.lat, place.lon, place.rKm);
        }
        moving = true;
      } else {
        const age = now - arrivalAt(S);
        anchor.k = smooth(age / GROW_MS);
        if (place.screen) aim(place.lat, place.lon, place.rKm);
        else { anchor.x = fr.cx; anchor.y = fr.cy; }
        moving = anchor.k < 1;
      }
      S.worldAnchorX = anchor.x;
      S.worldAnchorY = anchor.y;
      S.worldAnchorW = anchor.w;
      S.worldAnchorK = anchor.k;
      S.worldAnchorT = t;
    },
    busy() { return moving; },
    destroy() { S.worldAnchorT = -1e12; }
  };
}
