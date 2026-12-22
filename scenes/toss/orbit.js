// A thrown ball's path: it spirals in round the centre, sweeping round a
// few times as it falls, and arrives at the centre exactly fall ms after
// its release. Pure math, tested in node (tools/toss.test.mjs).
//
// The position is a function of the flight (made once from the throw event,
// its fall time and its seat) and the room clock alone. Every screen draws
// the same ball in the same place, and a late joiner sees it mid-path.
//
// The fall time is latched into the flight when the ball is thrown (it
// travels in the ball's message, room.js), never read from a live setting,
// so moving the setting changes only balls thrown afterwards: a ball in
// flight keeps its path, and an arrived ball stays arrived.
//
// Where a ball comes in. Each thrower has a seat on the circle (seatOf,
// from their member id), spaced evenly round it by the golden angle, so
// balls from many people arrive from all round the centre, never from one
// shared side. The flick shapes the path within that: where the finger let
// go moves the entry a little either way of the seat, the flick's sideways
// lean sets which way the ball curls and adds turns, and its speed adds a
// little more. No flick can miss: every path ends at the centre.
//
// Units: the field's half shorter side is 1, the centre is 0, y points down
// the screen, and angles turn as screen angles do (pi/2 is straight down).
import { SPEED_MIN, SPEED_MAX } from './throw.js';

const TAU = Math.PI * 2;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));   // 2.39996..., the golden angle
export const R0 = 0.92;          // where a ball enters, inside the shorter side
export const TURNS_MIN = 1.5;    // sweeps round the centre, slowest straight flick
export const TURNS_MAX = 3;
export const SIDE_RAD = 0.5;     // how far the release point moves the entry, each way
export const RAD_EXP = 0.8;      // r = R0 (1 - u)^0.8: falls fastest at the end
export const FALL_MIN_MS = 3000, FALL_MAX_MS = 60000;

// A thrower's seat: straight down for member 0 (no room, and the order the
// first seats are handed out in), then each next id a golden angle on.
export function seatOf(id) {
  const n = Number.isFinite(id) && id > 0 ? Math.floor(id) : 0;
  const a = Math.PI / 2 + n * GOLDEN;
  return a - TAU * Math.floor(a / TAU);
}

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;

// The flight from a checked throw event, its latched fall time (ms) and its
// seat (radians). out is filled and returned (a new object when none).
export function flightOf(ev, fallMs, seat, out) {
  const f = out || {};
  const side = clamp((ev.o[0] - 0.5) * 2, -1, 1);
  const lean = clamp(Math.abs(ev.d[0]), 0, 1);
  const sp = clamp((ev.s - SPEED_MIN) / (SPEED_MAX - SPEED_MIN), 0, 1);
  f.t0 = ev.t;
  f.fall = clamp(Number.isFinite(fallMs) ? fallMs : FALL_MIN_MS, FALL_MIN_MS, FALL_MAX_MS);
  f.at = f.t0 + f.fall;                 // its arrival, room ms
  // a finger right of the middle enters right of the seat (screen angle less)
  f.a0 = (Number.isFinite(seat) ? seat : Math.PI / 2) - side * SIDE_RAD;
  // a flick to the right curls to the right, as seen from the seat
  f.spin = ev.d[0] >= 0 ? -1 : 1;
  f.turns = TURNS_MIN + (TURNS_MAX - TURNS_MIN) * (0.7 * lean + 0.3 * sp);
  f.r0 = R0;
  return f;
}

// Progress, 0 at the release and 1 on arrival (unclamped).
export const progressOf = (f, now) => (now - f.t0) / f.fall;

// The ball's place at room time now: out[0] x, out[1] y, out[2] its
// progress clamped to 0..1. Returns the unclamped progress, so a caller can
// tell before the throw (< 0) and after the arrival (> 1) apart.
//   r(u)   = R0 (1 - u)^0.8
//   phi(u) = a0 + spin * 2 pi * turns * (1 - sqrt(1 - u))
// The angle's pace grows as the ball falls (most of the turns come late)
// while its speed along the path eases to nothing at the centre.
export function orbitAt(f, now, out) {
  const raw = (now - f.t0) / f.fall;
  const u = raw < 0 ? 0 : raw > 1 ? 1 : raw;
  const left = 1 - u;
  const r = f.r0 * Math.pow(left, RAD_EXP);
  const phi = f.a0 + f.spin * TAU * f.turns * (1 - Math.sqrt(left));
  out[0] = r * Math.cos(phi);
  out[1] = r * Math.sin(phi);
  out[2] = u;
  return raw;
}
