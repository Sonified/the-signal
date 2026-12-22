// The solar system at the scene's date, in the scene's Earth-fixed frame
// (km from the Earth's centre): every body's centre, its pole, the Sun, the
// ecliptic's north, and the MMS formation. Pure, no GPU. Worked out once
// per date (worldDateMs, latched in scene state so every screen agrees, never
// the wall clock) and kept: skyAt(ms) is cheap to call every frame.
import { BODIES, SUN, MMS } from './bodies.js';
import { bodyKm, poleEarthFixed, eclToEarthFixed, mmsApogeeKm, mmsPlane } from './orbits.js';

// The talk's date, the default (2026-12-15 00:00 UTC): JPL Horizons was
// checked against for exactly this moment (assets/world/solar/position-check.json).
export const DEFAULT_DATE_MS = Date.UTC(2026, 11, 15, 0, 0, 0);
// Table 1's range.
export const MIN_DATE_MS = Date.UTC(1800, 0, 1), MAX_DATE_MS = Date.UTC(2050, 0, 1);

export const SKY = Object.freeze([SUN].concat(BODIES));
const byId = new Map(SKY.map(b => [b.id, b]));
export const skyBody = id => byId.get(id) || null;

const sky = {
  ms: NaN,
  pos: new Map(SKY.map(b => [b.id, new Float64Array(3)])),
  pole: new Map(SKY.map(b => [b.id, new Float64Array(3)])),
  eclNorth: new Float64Array(3),
  mms: new Float64Array(3), mmsA: new Float64Array(3), mmsB: new Float64Array(3)
};
export function skyAt(ms) {
  const t = Number.isFinite(ms) ? Math.min(MAX_DATE_MS, Math.max(MIN_DATE_MS, ms)) : DEFAULT_DATE_MS;
  if (t === sky.ms) return sky;
  sky.ms = t;
  for (const b of SKY) {
    bodyKm(BODIES, b.id, t, sky.pos.get(b.id));
    poleEarthFixed(b.pole[0], b.pole[1], t, sky.pole.get(b.id));
  }
  eclToEarthFixed(0, 0, 1, t, sky.eclNorth);
  mmsApogeeKm(MMS, BODIES, t, sky.mms);
  mmsPlane(MMS, BODIES, t, sky.mmsA, sky.mmsB);
  return sky;
}
// A body's radius, km ('mms': the formation's edge, for framing).
export const radiusKm = id => id === 'mms' ? MMS.edge_km : (byId.get(id) ? byId.get(id).radius_km : 0);
// A body's centre at the date ('mms': the formation's centre).
export const centreKm = (id, ms) => id === 'mms' ? skyAt(ms).mms : (skyAt(ms).pos.get(id) || null);
