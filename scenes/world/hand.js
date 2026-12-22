// The World scene's hand view: looking around a place by hand, as an offset
// on top of the arrived view. Pure math, no GPU, no DOM.
//
// Three numbers in scene state, so they ride to viewers and a late joiner
// lands on the same view like any other setting:
//   worldHandYaw    degrees round the place (horizontal drag)
//   worldHandPitch  degrees up or down (vertical drag)
//   worldHandZoom   the camera's distance as a power of two of the framed
//                   one (two-finger slide, or a pinch: -1 is twice as close)
// A turntable, as Google Earth and three.js OrbitControls turn: the view's
// direction swings round an up axis (the Earth's pole at a place on the
// Earth, the ecliptic's north off it) and rises or falls toward it, held
// short of the pole (PITCH_LIMIT) so it never flips over. North stays up.
//
// The flight law holds ("when we arrive we arrive"): the offsets change
// nothing about a flight. worldCamera (flight.js) adds them to the arrived
// view only; a new flight starts from the view on screen, offsets and all,
// and clears them, so it lands framed. Input is ignored while a flight is in
// the air, so nothing by hand moves a flight or where or when it lands.
//
// Limits, from the place itself:
//   - near: never under the ground (a place on the Earth: the eye stays at
//     least groundKm plus a share of the framing above sea level, worked out
//     for the current slant), never inside a body (BODY_CLEAR times its
//     radius), never into the MMS formation (its spread plus a few
//     spacecraft widths);
//   - far: FAR_RATIO times the place's own framing distance;
//   - slant: a view of a place on the Earth leans at most MAX_SLANT_DEG from
//     straight down.
import { R_EARTH_KM } from './places.js';
import { skyAt, radiusKm } from './sky.js';
import { MMS } from './bodies.js';

export const PITCH_LIMIT_DEG = 85;
export const MAX_SLANT_DEG = 75;
export const FAR_RATIO = 8;
export const BODY_CLEAR = 1.15;
// The eye's lowest height over a place on the Earth: its ground plus this
// share of the place's framing distance.
export const GROUND_SHARE = 0.15;
const D2R = Math.PI / 180, R2D = 180 / Math.PI;

const V = [0, 0, 0], A = [0, 0, 0], X = [0, 0, 0], Y = [0, 0, 0], N = [0, 0, 0];
function unit(a, latDeg, lonDeg) {
  const la = latDeg * D2R, lo = lonDeg * D2R;
  a[0] = Math.cos(la) * Math.cos(lo); a[1] = Math.cos(la) * Math.sin(lo); a[2] = Math.sin(la);
  return a;
}
// The up axis a camera turns round: the Earth's pole (up 0) or the
// ecliptic's north (up 1) at the date, into A.
function axisOf(cam, dateMs) {
  if (!(cam.up > 0)) { A[0] = 0; A[1] = 0; A[2] = 1; return A; }
  const e = skyAt(dateMs).eclNorth, w = cam.up > 1 ? 1 : cam.up;
  A[0] = e[0] * w; A[1] = e[1] * w; A[2] = (1 - w) + e[2] * w;
  const n = Math.sqrt(A[0] * A[0] + A[1] * A[1] + A[2] * A[2]) || 1;
  A[0] /= n; A[1] /= n; A[2] /= n;
  return A;
}

export const handIsZero = S => !(S.worldHandYaw) && !(S.worldHandPitch) && !(S.worldHandZoom);

// The arrived camera turned by the hand's offsets, into out (which may be
// cam itself). yaw, pitch in degrees; zoom a power of two.
export function applyHand(cam, yaw, pitch, zoom, dateMs, out) {
  if (out !== cam) {
    out.lat = cam.lat; out.lon = cam.lon; out.altKm = cam.altKm; out.heading = cam.heading; out.tilt = cam.tilt;
    out.rKm = cam.rKm; out.vLat = cam.vLat; out.vLon = cam.vLon; out.up = cam.up;
  }
  if (!yaw && !pitch && !zoom) return out;
  axisOf(cam, dateMs);
  unit(V, cam.vLat, cam.vLon);
  // a reference square to the axis, the same every time
  let qx = 1, qy = 0, qz = 0;
  if (Math.abs(A[0]) > 0.9) { qx = 0; qy = 1; }
  const qa = qx * A[0] + qy * A[1] + qz * A[2];
  X[0] = qx - A[0] * qa; X[1] = qy - A[1] * qa; X[2] = qz - A[2] * qa;
  const xn = Math.sqrt(X[0] * X[0] + X[1] * X[1] + X[2] * X[2]); X[0] /= xn; X[1] /= xn; X[2] /= xn;
  Y[0] = A[1] * X[2] - A[2] * X[1]; Y[1] = A[2] * X[0] - A[0] * X[2]; Y[2] = A[0] * X[1] - A[1] * X[0];
  const e0 = Math.asin(Math.max(-1, Math.min(1, V[0] * A[0] + V[1] * A[1] + V[2] * A[2])));
  const az0 = Math.atan2(V[0] * Y[0] + V[1] * Y[1] + V[2] * Y[2], V[0] * X[0] + V[1] * X[1] + V[2] * X[2]);
  const lim = PITCH_LIMIT_DEG * D2R;
  let e = e0 + (pitch || 0) * D2R;
  e = e < -lim ? -lim : e > lim ? lim : e;
  const az = az0 + (yaw || 0) * D2R;
  const ce = Math.cos(e), se = Math.sin(e), ca = Math.cos(az), sa = Math.sin(az);
  const vx = ce * (ca * X[0] + sa * Y[0]) + se * A[0];
  const vy = ce * (ca * X[1] + sa * Y[1]) + se * A[1];
  const vz = ce * (ca * X[2] + sa * Y[2]) + se * A[2];
  out.vLat = Math.asin(Math.max(-1, Math.min(1, vz))) * R2D;
  out.vLon = Math.atan2(vy, vx) * R2D;
  out.altKm = cam.altKm * Math.pow(2, zoom || 0);
  return out;
}

// How far a view leans from straight down at a place on the Earth, degrees.
export function slantDeg(cam) {
  unit(N, cam.lat, cam.lon); unit(V, cam.vLat, cam.vLon);
  return Math.acos(Math.max(-1, Math.min(1, N[0] * V[0] + N[1] * V[1] + N[2] * V[2]))) * R2D;
}

// The nearest the camera may be to the place's point, km, for a view
// direction (cam's vLat, vLon). mmsMinKm: the formation's own (mms.js).
export function nearKm(place, cam, mmsMinKm) {
  if (place.body === 'mms') return mmsMinKm > 0 ? mmsMinKm : 1;
  if (place.body) return radiusKm(place.body) * BODY_CLEAR;
  // on the Earth: the eye height at distance d along a slant whose cosine
  // is c is sqrt(R^2 + 2Rdc + d^2) - R; held at least h above sea level
  const h = (place.groundKm || 0) + GROUND_SHARE * place.altKm;
  const R = (place.rKm > 0 ? place.rKm : R_EARTH_KM);
  unit(N, cam.lat, cam.lon); unit(V, cam.vLat, cam.vLon);
  const c = N[0] * V[0] + N[1] * V[1] + N[2] * V[2];
  return -R * c + Math.sqrt(R * R * c * c + 2 * R * h + h * h);
}

// The offsets held to the place's limits, written back into S. framed: the
// arrived camera (placeCamera). Returns true if anything was clamped.
const T = { lat: 0, lon: 0, altKm: 1, heading: 0, tilt: 0, rKm: R_EARTH_KM, vLat: 0, vLon: 0, up: 0 };
export function clampHand(S, place, framed, dateMs, mmsMinKm) {
  let yaw = S.worldHandYaw || 0, pitch = S.worldHandPitch || 0, zoom = S.worldHandZoom || 0;
  let changed = false;
  yaw = ((yaw + 180) % 360 + 360) % 360 - 180;
  // the slant at a place on the Earth: pull the pitch back toward the framed
  // view until it leans no more than MAX_SLANT_DEG
  if (!place.body) {
    applyHand(framed, yaw, pitch, 0, dateMs, T);
    if (slantDeg(T) > MAX_SLANT_DEG) {
      let lo = 0, hi = 1;
      for (let i = 0; i < 30; i++) {
        const m = (lo + hi) / 2;
        applyHand(framed, yaw, pitch * m, 0, dateMs, T);
        if (slantDeg(T) > MAX_SLANT_DEG) hi = m; else lo = m;
      }
      pitch *= lo; changed = true;
    }
  }
  // the pitch the axis allows, short of its pole (applyHand holds it there;
  // the state is held there too, so dragging back answers at once)
  axisOf(framed, dateMs);
  unit(V, framed.vLat, framed.vLon);
  const e0 = Math.asin(Math.max(-1, Math.min(1, V[0] * A[0] + V[1] * A[1] + V[2] * A[2]))) * R2D;
  if (pitch > PITCH_LIMIT_DEG - e0) { pitch = PITCH_LIMIT_DEG - e0; changed = true; }
  if (pitch < -PITCH_LIMIT_DEG - e0) { pitch = -PITCH_LIMIT_DEG - e0; changed = true; }
  applyHand(framed, yaw, pitch, 0, dateMs, T);
  const zMax = Math.log2(FAR_RATIO);
  const zMin = Math.log2(nearKm(place, T, mmsMinKm) / framed.altKm);
  if (zoom > zMax) { zoom = zMax; changed = true; }
  if (zoom < zMin) { zoom = zMin; changed = true; }
  S.worldHandYaw = yaw; S.worldHandPitch = pitch; S.worldHandZoom = zoom;
  return changed;
}

// The nearest the camera may come to the MMS formation's centre, km: its
// circumradius at true size, and four spacecraft widths at the drawn size
// (worldMmsSize, a multiple of life size), so a close look at one never
// passes through it.
export const MMS_BODY_M = 3.5;
export function mmsNearKm(S) {
  const size = S.worldMmsSize > 0 ? S.worldMmsSize : 1;
  return MMS.edge_km * Math.sqrt(3 / 8) + 4 * (MMS_BODY_M / 1000) * size;
}

// ---------- the gesture ----------
// Degrees the view turns per css px dragged.
export const DEG_PER_PX = 0.3;
// Powers of two of distance per css px of wheel: a two-finger slide, and a
// pinch (a wheel with ctrlKey: its deltas are small, so it counts more).
export const ZOOM_PER_PX = 1 / 400, ZOOM_PER_PX_PINCH = 1 / 60;
// A drag and a wheel turned into the offsets, held to the place's limits.
// dx, dy: css px the pointer moved; wheelDY: the wheel's deltaY (deltaY < 0
// zooms in, as Google Maps and three.js OrbitControls do); pinch: ctrlKey.
// Dragging right swings the place to the right (the camera round to its
// left); dragging down raises the camera toward the pole.
export function nudgeHand(S, place, framed, dateMs, dx, dy, wheelDY, pinch, mmsMinKm) {
  if (dx) S.worldHandYaw = (S.worldHandYaw || 0) - dx * DEG_PER_PX;
  if (dy) S.worldHandPitch = (S.worldHandPitch || 0) + dy * DEG_PER_PX;
  if (wheelDY) S.worldHandZoom = (S.worldHandZoom || 0) + wheelDY * (pinch ? ZOOM_PER_PX_PINCH : ZOOM_PER_PX);
  clampHand(S, place, framed, dateMs, mmsMinKm);
}
