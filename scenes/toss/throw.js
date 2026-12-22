// The one throw event (documents/toss-vision-plan.md, section 5). Both
// inputs end in this small record, and the game reads nothing else:
//
//   {
//     v: 1,
//     o: [x, y],    where the ball left the finger or the hand: 0..1 across
//                   and down the thrower's own screen, as they see it
//     d: [dx, dy],  direction, a unit vector in that plane, both axes in
//                   screen heights; dy < 0 is up the screen
//     s: speed,     screen heights a second, clamped to 0.2..6
//     t: time,      the room clock at release, ms (ctx.clock.now())
//     k: 'h' | 's'  hand or swipe; for tint and counting only
//   }
//
// The input side (swipe.js today, a vision file later) calls throwRelease
// with a place, a velocity and its kind. That is the whole contract: a hand
// throwing file is one new input file that imports this one and calls
//
//   throwRelease([x, y], [vx, vy], 'h')     // vx, vy in screen heights a second
//
// and nothing else changes. throwRelease builds and checks the event and
// hands it to the scene's sink (gpu.js), which flies it, sends it to the
// room and keeps the room's rate.
//
// Pure data and checks: no DOM, no GPU, so node tests it (tools/toss.test.mjs).

export const THROW_V = 1;
export const SPEED_MIN = 0.2;     // screen heights a second; below it a drop, not a throw
export const SPEED_MAX = 6;
export const KINDS = ['h', 's'];

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const r3 = v => Math.round(v * 1000) / 1000;
const num = v => typeof v === 'number' && Number.isFinite(v);

// An event from a release: o the place (0..1 of the thrower's screen), v
// the velocity in screen heights a second, k the kind, t the room clock.
// Null when it is too slow to be a throw, or anything is not a number.
export function makeThrow(o, v, k, t) {
  if (!o || !v || !num(o[0]) || !num(o[1]) || !num(v[0]) || !num(v[1]) || !num(t)) return null;
  const sp = Math.hypot(v[0], v[1]);
  if (!(sp >= SPEED_MIN)) return null;
  return {
    v: THROW_V,
    o: [r3(clamp(o[0], 0, 1)), r3(clamp(o[1], 0, 1))],
    d: [r3(v[0] / sp), r3(v[1] / sp)],
    s: r3(clamp(sp, SPEED_MIN, SPEED_MAX)),
    t: Math.round(t),
    k: k === 'h' ? 'h' : 's'
  };
}

// Checks an event from anywhere (the wire, another file): the right shape,
// every number finite, clamped into range, the direction made unit again.
// Null when it cannot be made sound.
export function checkThrow(x) {
  if (!x || typeof x !== 'object' || x.v !== THROW_V) return null;
  if (!Array.isArray(x.o) || !Array.isArray(x.d) || x.o.length !== 2 || x.d.length !== 2) return null;
  if (!num(x.o[0]) || !num(x.o[1]) || !num(x.d[0]) || !num(x.d[1]) || !num(x.s) || !num(x.t)) return null;
  if (KINDS.indexOf(x.k) < 0) return null;
  if (x.s < SPEED_MIN || x.t < 0) return null;
  const n = Math.hypot(x.d[0], x.d[1]);
  if (!(n > 0.5 && n < 1.5)) return null;
  return {
    v: THROW_V,
    o: [r3(clamp(x.o[0], 0, 1)), r3(clamp(x.o[1], 0, 1))],
    d: [r3(x.d[0] / n), r3(x.d[1] / n)],
    s: r3(clamp(x.s, SPEED_MIN, SPEED_MAX)),
    t: Math.round(x.t),
    k: x.k
  };
}

// ---------- to and from the wire ----------
// As a flat array, [v, ox, oy, dx, dy, s, t, k], about 50 characters as
// JSON (the object form is about 80). The room appends its own terms after
// these eight (room.js). fromWire checks what it reads (checkThrow).
export const WIRE_LEN = 8;
export function toWire(ev, out) {
  const a = out || [];
  a[0] = ev.v; a[1] = ev.o[0]; a[2] = ev.o[1]; a[3] = ev.d[0]; a[4] = ev.d[1];
  a[5] = ev.s; a[6] = ev.t; a[7] = ev.k;
  return a;
}
export function fromWire(a) {
  if (!Array.isArray(a) || a.length < WIRE_LEN) return null;
  return checkThrow({ v: a[0], o: [a[1], a[2]], d: [a[3], a[4]], s: a[5], t: a[6], k: a[7] });
}

// ---------- the line fit (section 5: the same for swipe and hand) ----------
// The release velocity: a least squares line through the samples of the
// last spanMs before the last one, in each axis against time. xs, ys, ts are
// ring buffers of length cap holding n samples, the newest at index head
// (the slot last written). Returns [vx, vy] in the samples' units per ms in
// out, or null when fewer than two samples are inside the span; then the
// last two samples are used if they are no more than 4 spans apart.
export function fitRelease(xs, ys, ts, cap, head, n, spanMs, out) {
  if (n < 2) return null;
  const tEnd = ts[head];
  let m = 0, st = 0, sx = 0, sy = 0, stt = 0, stx = 0, sty = 0;
  for (let i = 0; i < n; i++) {
    const j = (head - i + cap) % cap;
    const dt = ts[j] - tEnd;
    if (-dt > spanMs) break;
    m++; st += dt; sx += xs[j]; sy += ys[j]; stt += dt * dt; stx += dt * xs[j]; sty += dt * ys[j];
  }
  const den = m * stt - st * st;
  if (m >= 2 && den > 1e-9) {
    out[0] = (m * stx - st * sx) / den;
    out[1] = (m * sty - st * sy) / den;
    return out;
  }
  const p = (head - 1 + cap) % cap;
  const gap = tEnd - ts[p];
  if (!(gap > 0) || gap > spanMs * 4) return null;
  out[0] = (xs[head] - xs[p]) / gap;
  out[1] = (ys[head] - ys[p]) / gap;
  return out;
}

// ---------- the room's rate ----------
// A token bucket per thrower, kept under the relay's own per member cap
// (broadcast-worker BUS_EVENT_RATE 2 a second, burst 5), and low enough
// that thirty people at the full rate (45 a second) stay under the room's
// 50 a second (BUS_EVENTS_TICK 10 every 200 ms), so no throw is dropped on
// the way. A throw past it is refused here, and nothing is thrown.
export const RATE_PER_S = 1.5;
export const RATE_BURST = 4;
export function makeLimiter(rate = RATE_PER_S, burst = RATE_BURST) {
  let tokens = burst, at = -1;
  return {
    take(nowMs) {
      if (at >= 0) tokens = Math.min(burst, tokens + Math.max(0, nowMs - at) / 1000 * rate);
      at = nowMs;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    }
  };
}

// ---------- where events go ----------
// The scene (gpu.js) sets the sink and the room clock while it runs; with
// none set, a release goes nowhere and throwRelease says so with null.
let sink = null, clockNow = () => Date.now();
export function setThrowSink(fn, now) {
  sink = typeof fn === 'function' ? fn : null;
  if (typeof now === 'function') clockNow = now;
}
// The one entry point for every input. Returns the event the scene took,
// or null (too slow, no scene running, or the room's rate refused it).
export function throwRelease(o, v, k, t) {
  const ev = makeThrow(o, v, k, num(t) ? t : clockNow());
  if (!ev || !sink) return null;
  return sink(ev) ? ev : null;
}
