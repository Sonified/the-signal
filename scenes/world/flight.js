// The World scene's camera: pure math, no GPU, no DOM, no clock of its own.
//
// Given where the camera was when a flight began, the place it is flying to
// and the time since it began, this says where the camera is: the point at
// the centre of the visible field (lat, lon, and rKm, its distance from the
// Earth's centre), the camera's distance from that point (altKm), and its
// heading and tilt. The renderer (scenes/world/frame.js) turns that into a
// view; nothing here knows about pixels.
//
// THE CURVE. Van Wijk and Nuij's smooth zoom and pan ("Smooth and efficient
// zooming and panning", 2003): the optimal path through (position, view
// width) space, where a long hop rises out until both ends are in view and
// comes back down, and a short one barely lifts. The view width is the
// camera's distance (altKm); the position travels along the great circle
// between the two points (and in radius, for a place off the Earth), so
// Earth to an epicenter, the epicenter back out, and out and down to Hawaii
// each read as one continuous flight. RHO sets how far a hop rises: larger
// pans lower and longer. Time along the path is eased (a half cosine), so a
// flight leaves and lands softly.
//
// A FLIGHT IS A LATCHED MOMENT (scenes/README.md: a moment carries its own
// length). startFlight writes everything that defines it into scene state
// once, when it begins: worldPlace (where to), worldFlyAt (the room clock's
// ms then), worldFlyMs (how long it takes, copied from the Flight length
// slider, worldFlySec, at that instant: 0 with Fly off, a cut), and
// worldFrom* (the camera as it stood). From then on the camera is a
// function of the clock and those values only. The slider and the Fly
// switch say how the NEXT flight goes: moving either mid-flight or after
// landing changes nothing on screen. When we arrive we arrive: past
// worldFlyAt + worldFlyMs the camera is at the place, and only a new flight
// moves it. A viewer and a late joiner compute from the same latched
// values, so they agree and land mid-flight. A new place picked mid-flight
// starts from wherever the camera was then, so nothing jumps.
//
// Allocation: none in worldCamera, flyBetween or the progress helpers.
import { R_EARTH_KM, placeOf } from './places.js';
import { skyAt, centreKm, radiusKm } from './sky.js';
import { applyHand, handIsZero } from './hand.js';

// Half the field of view across the visible field's shorter side, degrees.
export const FOV_HALF_DEG = 20;
// The zoom and pan curve's rise (van Wijk's rho; about 1.4 is their pick).
export const RHO = 1.4;
// The nearest the camera may come to its point, km.
export const MIN_ALT_KM = 1;

const D2R = Math.PI / 180, R2D = 180 / Math.PI;

// A camera: the point at the centre of the view (lat, lon, rKm: its
// distance from the Earth's centre), the camera's distance from it (altKm),
// heading and tilt, and where it looks from: vLat, vLon, the direction from
// the point to the camera (for a place on the Earth, straight up: the
// point's own lat and lon), and up, which north is at the top of the screen
// (0 the Earth's, 1 the ecliptic's; between, a blend).
export function newCamera() {
  return { lat: 0, lon: 0, altKm: 1000, heading: 0, tilt: 0, rKm: R_EARTH_KM, vLat: 0, vLon: 0, up: 0 };
}
export function copyCamera(a, out) {
  out.lat = a.lat; out.lon = a.lon; out.altKm = a.altKm;
  out.heading = a.heading; out.tilt = a.tilt; out.rKm = a.rKm;
  out.vLat = a.vLat; out.vLon = a.vLon; out.up = a.up;
  return out;
}
// The camera on arrival at a place, at the scene's date (dateMs: where the
// bodies are). A place may be given as a position instead (posKm: [x, y, z],
// km from the Earth's centre, z through the north pole, x through 0 N 0 E),
// or as a body (places.js: body, viewKm or viewRadii, view).
const PV = [0, 0, 0];
export function placeCamera(place, out, dateMs) {
  if (place.body) return bodyCamera(place, out, dateMs);
  const p = place.posKm;
  if (p && p.length === 3 && Number.isFinite(p[0] + p[1] + p[2]) && (p[0] || p[1] || p[2])) {
    const r = Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]);
    out.lat = Math.asin(p[2] / r) * R2D;
    out.lon = Math.atan2(p[1], p[0]) * R2D;
    out.rKm = r;
  } else {
    out.lat = place.lat; out.lon = place.lon;
    out.rKm = place.rKm > 0 ? place.rKm : R_EARTH_KM;
  }
  out.altKm = Math.max(MIN_ALT_KM, place.altKm);
  out.heading = place.heading || 0;
  out.tilt = place.tilt || 0;
  out.vLat = out.lat; out.vLon = out.lon; out.up = 0;
  return out;
}
// A body's arrival: its centre at the date, seen from its sunlit side
// turned and raised by the place's view (places.js), ecliptic north up.
function bodyCamera(place, out, dateMs) {
  const sky = skyAt(dateMs);
  const id = place.body;
  const c = centreKm(id, sky.ms);
  const r = Math.sqrt(c[0] * c[0] + c[1] * c[1] + c[2] * c[2]) || 1;
  out.lat = Math.asin(c[2] / r) * R2D;
  out.lon = Math.atan2(c[1], c[0]) * R2D;
  out.rKm = r;
  // toward the Sun from the body (from the Sun, toward the Earth)
  const sun = sky.pos.get('sun');
  let sx, sy, sz;
  if (id === 'sun') { sx = -c[0]; sy = -c[1]; sz = -c[2]; }
  else { sx = sun[0] - c[0]; sy = sun[1] - c[1]; sz = sun[2] - c[2]; }
  const pole = id === 'mms' ? sky.eclNorth : sky.pole.get(id);
  const sp = sx * pole[0] + sy * pole[1] + sz * pole[2];
  let hx = sx - pole[0] * sp, hy = sy - pole[1] * sp, hz = sz - pole[2] * sp;
  const hn = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
  hx /= hn; hy /= hn; hz /= hn;
  const v = place.view || null;
  const az = (v && v.azDeg || 0) * D2R, el = (v && v.elevDeg || 0) * D2R;
  // turned round the pole by az, raised toward it by el
  const qx = pole[1] * hz - pole[2] * hy, qy = pole[2] * hx - pole[0] * hz, qz = pole[0] * hy - pole[1] * hx;
  const tx = hx * Math.cos(az) + qx * Math.sin(az), ty = hy * Math.cos(az) + qy * Math.sin(az), tz = hz * Math.cos(az) + qz * Math.sin(az);
  PV[0] = tx * Math.cos(el) + pole[0] * Math.sin(el);
  PV[1] = ty * Math.cos(el) + pole[1] * Math.sin(el);
  PV[2] = tz * Math.cos(el) + pole[2] * Math.sin(el);
  out.vLat = Math.asin(Math.max(-1, Math.min(1, PV[2]))) * R2D;
  out.vLon = Math.atan2(PV[1], PV[0]) * R2D;
  out.up = 1;
  const km = place.viewKm > 0 ? place.viewKm : (place.viewRadii > 0 ? place.viewRadii : 4) * radiusKm(id);
  out.altKm = Math.max(MIN_ALT_KM, km);
  out.heading = 0;
  out.tilt = 0;
  return out;
}

const wrapLon = x => { x = ((x + 180) % 360 + 360) % 360 - 180; return x === -180 ? 180 : x; };
const wrapDeg = x => ((x + 180) % 360 + 360) % 360 - 180;
const fin = (v, d) => typeof v === 'number' && Number.isFinite(v) ? v : d;

// The great circle angle between two points, radians (haversine, exact
// for small angles too).
export function arcRad(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * D2R, p2 = lat2 * D2R;
  const s1 = Math.sin((p2 - p1) / 2), s2 = Math.sin((lon2 - lon1) * D2R / 2);
  const h = s1 * s1 + Math.cos(p1) * Math.cos(p2) * s2 * s2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// A direction a fraction f of the way along the great circle from
// (lat1, lon1) to (lat2, lon2), angle ang between them, into o (o.lat, o.lon
// written through the setter given).
const SL = { lat: 0, lon: 0 };
function slerpDir(lat1, lon1, lat2, lon2, ang, f) {
  if (ang < 1e-9) { SL.lat = lat1; SL.lon = lon1; return SL; }
  const la = lat1 * D2R, oa = lon1 * D2R, lb = lat2 * D2R, ob = lon2 * D2R;
  const ax = Math.cos(la) * Math.cos(oa), ay = Math.cos(la) * Math.sin(oa), az = Math.sin(la);
  const bx = Math.cos(lb) * Math.cos(ob), by = Math.cos(lb) * Math.sin(ob), bz = Math.sin(lb);
  const sw = Math.sin(ang);
  if (sw < 1e-9) {
    // antipodes: no one great circle; go by latitude and longitude
    SL.lat = lat1 + (lat2 - lat1) * f;
    SL.lon = wrapLon(lon1 + wrapDeg(lon2 - lon1) * f);
    return SL;
  }
  const ka = Math.sin((1 - f) * ang) / sw, kb = Math.sin(f * ang) / sw;
  const x = ka * ax + kb * bx, y = ka * ay + kb * by, z = ka * az + kb * bz;
  const n = Math.sqrt(x * x + y * y + z * z) || 1;
  SL.lat = Math.asin(Math.max(-1, Math.min(1, z / n))) * R2D;
  SL.lon = wrapLon(Math.atan2(y, x) * R2D);
  return SL;
}

// The zoom and pan path's length from a to b (van Wijk's S, in units of
// rho times e-folds of zoom): how much a flight has to cover.
export function pathLength(a, b) {
  const w0 = Math.max(MIN_ALT_KM, a.altKm), w1 = Math.max(MIN_ALT_KM, b.altKm);
  const ang = arcRad(a.lat, a.lon, b.lat, b.lon);
  const rMean = (a.rKm + b.rKm) * 0.5, dr = b.rKm - a.rKm;
  const u1 = Math.sqrt(ang * rMean * ang * rMean + dr * dr);
  const rho = RHO, rho2 = rho * rho;
  if (u1 < 1e-6 * Math.max(w0, w1)) return Math.abs(Math.log(w1 / w0)) / rho;
  const b0 = (w1 * w1 - w0 * w0 + rho2 * rho2 * u1 * u1) / (2 * w0 * rho2 * u1);
  const b1 = (w1 * w1 - w0 * w0 - rho2 * rho2 * u1 * u1) / (2 * w1 * rho2 * u1);
  return (Math.asinh(b0) - Math.asinh(b1)) / rho;
}

// The camera a fraction e (0..1, already eased) of the way along the zoom
// and pan path from a to b, into out.
export function flyBetween(a, b, e, out) {
  if (!(e > 0)) return copyCamera(a, out);
  if (e >= 1) return copyCamera(b, out);
  const w0 = Math.max(MIN_ALT_KM, a.altKm), w1 = Math.max(MIN_ALT_KM, b.altKm);
  const ang = arcRad(a.lat, a.lon, b.lat, b.lon);
  const rMean = (a.rKm + b.rKm) * 0.5, dr = b.rKm - a.rKm;
  const u1 = Math.sqrt(ang * rMean * ang * rMean + dr * dr);
  const rho = RHO, rho2 = rho * rho;
  let w, f;
  if (u1 < 1e-6 * Math.max(w0, w1)) {
    // a pure zoom: the width moves geometrically, the point stays
    w = w0 * Math.pow(w1 / w0, e);
    f = e;
  } else {
    const b0 = (w1 * w1 - w0 * w0 + rho2 * rho2 * u1 * u1) / (2 * w0 * rho2 * u1);
    const b1 = (w1 * w1 - w0 * w0 - rho2 * rho2 * u1 * u1) / (2 * w1 * rho2 * u1);
    const r0 = -Math.asinh(b0), r1 = -Math.asinh(b1);
    const len = (r1 - r0) / rho;
    const s = len * e;
    const c0 = Math.cosh(r0);
    w = w0 * c0 / Math.cosh(rho * s + r0);
    const u = w0 / rho2 * (c0 * Math.tanh(rho * s + r0) - Math.sinh(r0));
    f = u / u1;
    if (!(f >= 0)) f = 0; else if (f > 1) f = 1;
  }
  // the point: along the great circle by f, and in radius by f
  let d = slerpDir(a.lat, a.lon, b.lat, b.lon, ang, f);
  out.lat = d.lat; out.lon = d.lon;
  // where it is seen from turns the same way (for two places on the Earth
  // this is the very same sum as the point's, so a camera looking straight
  // down stays exactly straight down)
  const sameView = a.vLat === a.lat && a.vLon === a.lon && b.vLat === b.lat && b.vLon === b.lon;
  if (sameView) { out.vLat = out.lat; out.vLon = out.lon; }
  else {
    d = slerpDir(a.vLat, a.vLon, b.vLat, b.vLon, arcRad(a.vLat, a.vLon, b.vLat, b.vLon), f);
    out.vLat = d.lat; out.vLon = d.lon;
  }
  out.up = a.up + (b.up - a.up) * f;
  out.rKm = a.rKm + dr * f;
  out.altKm = w;
  // heading and tilt follow the travel (the zoom's share for a pure zoom)
  out.heading = wrapDeg(a.heading + wrapDeg(b.heading - a.heading) * f);
  out.tilt = a.tilt + (b.tilt - a.tilt) * f;
  return out;
}

// ---------- the flight held in state ----------

// The Flight length slider (worldFlySec), seconds.
export const FLY_MIN_SEC = 1, FLY_MAX_SEC = 120, FLY_DEF_SEC = 12;

// A hop across the solar system covers far more zoom than one across the
// Earth. At the slider's length it would race past; stretched by the same
// factor it would crawl. So a flight takes the slider's length times the
// square root of how much longer its path is than STRETCH_FROM (the longest
// Earth hop, the quake to Kilauea, is 7.2: no Earth hop is stretched), at
// most MAX_STRETCH times. At the default 12 s: Earth to Jupiter about 17 s,
// Earth to Saturn about 17 s, Kilauea to Saturn about 20 s, zooming about
// half again as fast as the quake to Kilauea does.
export const STRETCH_FROM = 7.5;
export const MAX_STRETCH = 3;
export function stretchOf(len) {
  const k = Math.sqrt(Math.max(0, len) / STRETCH_FROM);
  return k < 1 ? 1 : k > MAX_STRETCH ? MAX_STRETCH : k;
}

// The current flight's length in ms, as latched when it began.
export function flightMs(S) {
  const m = fin(S.worldFlyMs, 0);
  return m > 0 ? Math.min(m, FLY_MAX_SEC * 1000 * MAX_STRETCH) : 0;
}
// The length the next flight will take, ms.
export function nextFlightMs(S) {
  if (S.worldFlight === false) return 0;
  const s = fin(S.worldFlySec, FLY_DEF_SEC);
  return Math.round((s < FLY_MIN_SEC ? FLY_MIN_SEC : s > FLY_MAX_SEC ? FLY_MAX_SEC : s) * 1000);
}
// The slider was once in minutes (worldFlyMin). A saved value of it is read
// once into seconds and then left at -1, its "none". True when it did.
export function migrateFlyMin(S) {
  const m = S.worldFlyMin;
  if (!(typeof m === 'number' && m >= 0)) return false;
  const s = Math.round(m * 60);
  S.worldFlySec = s < FLY_MIN_SEC ? FLY_MIN_SEC : s > FLY_MAX_SEC ? FLY_MAX_SEC : s;
  S.worldFlyMin = -1;
  return true;
}
// When the current flight lands (or landed), room clock ms.
export const arrivalAt = S => fin(S.worldFlyAt, 0) + flightMs(S);
// 0 at the flight's start, 1 once it has landed (and with no flight).
export function flightProgress(S, now) {
  const at = fin(S.worldFlyAt, 0);
  if (!(at > 0)) return 1;
  const len = flightMs(S);
  if (!(len > 0)) return 1;
  const p = (now - at) / len;
  return p <= 0 ? 0 : p >= 1 ? 1 : p;
}
export const flightMoving = (S, now) => flightProgress(S, now) < 1;
export const easeFlight = p => 0.5 - 0.5 * Math.cos(Math.PI * (p <= 0 ? 0 : p >= 1 ? 1 : p));

const A = newCamera(), B = newCamera();
// The camera a state shows at now, into out.
export function worldCamera(S, now, out) {
  placeCamera(placeOf(S.worldPlace), B, S.worldDateMs);
  const p = flightProgress(S, now);
  if (p >= 1) {
    // landed: the framed view, turned by hand if it has been (hand.js)
    copyCamera(B, out);
    if (!handIsZero(S)) applyHand(out, fin(S.worldHandYaw, 0), fin(S.worldHandPitch, 0), fin(S.worldHandZoom, 0), S.worldDateMs, out);
    return out;
  }
  A.lat = fin(S.worldFromLat, B.lat); A.lon = fin(S.worldFromLon, B.lon);
  A.altKm = Math.max(MIN_ALT_KM, fin(S.worldFromAlt, B.altKm));
  A.heading = fin(S.worldFromHead, 0); A.tilt = fin(S.worldFromTilt, 0);
  A.rKm = fin(S.worldFromR, R_EARTH_KM) > 0 ? fin(S.worldFromR, R_EARTH_KM) : R_EARTH_KM;
  A.vLat = fin(S.worldFromVLat, A.lat); A.vLon = fin(S.worldFromVLon, A.lon);
  A.up = fin(S.worldFromUp, 0);
  return flyBetween(A, B, easeFlight(p), out);
}

// Begins a flight to a place at now, latching all that defines it: the
// camera as it stands becomes the flight's start (so a pick mid-flight
// carries on from where it is), and the slider's length its length. Writes
// state only; the caller saves. Picking the place already held does nothing
// (a Journey step that keeps the place keeps the camera still), unless the
// view there has been turned by hand: then it flies back to the framed view,
// which is the hand view's reset. The flight starts from the view on screen,
// hand offsets and all, and clears them, so it lands framed.
const C = newCamera(), T = newCamera();
export function startFlight(S, id, now) {
  if (typeof id !== 'string' || (id === S.worldPlace && handIsZero(S))) return false;
  worldCamera(S, now, C);
  S.worldHandYaw = 0; S.worldHandPitch = 0; S.worldHandZoom = 0;
  S.worldFromLat = C.lat; S.worldFromLon = C.lon; S.worldFromAlt = C.altKm;
  S.worldFromHead = C.heading; S.worldFromTilt = C.tilt; S.worldFromR = C.rKm;
  S.worldFromVLat = C.vLat; S.worldFromVLon = C.vLon; S.worldFromUp = C.up;
  migrateFlyMin(S);
  S.worldPlace = id;
  S.worldFlyAt = now;
  placeCamera(placeOf(id), T, S.worldDateMs);
  S.worldFlyMs = Math.round(nextFlightMs(S) * stretchOf(pathLength(C, T)));
  return true;
}
