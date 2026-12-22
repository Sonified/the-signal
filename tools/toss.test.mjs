// The Toss scene's pure parts, checked without a browser (scenes/toss/):
//
//   - the throw event: built, clamped, checked, to and from the wire
//   - the swipe: scripted pointer samples become a throw, or none
//   - the orbit: its start, middle and arrival; the same place from the same
//     stamp on two screens (a late joiner); seats even round the circle
//   - the room: the glow total the same on a thrower's screen, a watcher's,
//     and a late joiner's that had only presence
//   - a moment carries its own length: moving the fall time mid flight or
//     after an arrival leaves every ball and the glow as they were
//   - the caps: the wire bodies inside the bus's and the relay's limits, the
//     room's rate, the store's cap
//
// Run: node --test tools/toss.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeThrow, checkThrow, toWire, fromWire, fitRelease, makeLimiter, setThrowSink, throwRelease,
         SPEED_MIN, SPEED_MAX, RATE_PER_S, RATE_BURST } from '../scenes/toss/throw.js';
import { createSwipe } from '../scenes/toss/swipe.js';
import { flightOf, orbitAt, seatOf, R0, RAD_EXP } from '../scenes/toss/orbit.js';
import { createRoom, STORE_CAP, PRES_MAX, EVENT_MAX } from '../scenes/toss/room.js';
import { warmthOf, foldArrival, newRecord, recordAt, GLOW_TAU_MS } from '../scenes/toss/glow.js';
import { BODY_MAX as BUS_PRES, EVENT_MAX as BUS_EVENT } from '../core/room-bus.js';
import { BUS_LIMITS } from '../broadcast-worker/src/index.js';

const T0 = 1765432101234;   // a room clock reading, ms
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, (msg || '') + ' ' + a + ' vs ' + b);

// A fake room bus joining several screens: send() delivers to every other
// screen's room (events at once, presence kept for late joiners).
function fakeHall() {
  const screens = [];
  const pres = new Map();   // id -> body
  return {
    join(id) {
      let room = null;
      const bus = {
        me: () => id,
        send(type, body) {
          const json = JSON.stringify(body);
          if (type === 'me') { assert.ok(json.length <= BUS_PRES, 'presence ' + json.length); pres.set(id, JSON.parse(json)); }
          else assert.ok(json.length <= BUS_EVENT, 'event ' + json.length);
          for (const s of screens) if (s.id !== id) s.room.take({ type, body: JSON.parse(json) }, id);
          return true;
        },
        members: () => [...pres].map(([mid, b]) => ({ id: mid, me: mid === id, presence: { me: b } }))
      };
      room = createRoom({ bus, page: 100 + id });
      screens.push({ id, room });
      return room;
    }
  };
}

// ---------- the throw event ----------
test('a throw event is built, clamped and checked', () => {
  const ev = makeThrow([0.5123456, 0.9], [0.3, -2.4], 's', T0 + 0.4);
  assert.equal(ev.v, 1);
  assert.deepEqual(ev.o, [0.512, 0.9]);
  near(Math.hypot(ev.d[0], ev.d[1]), 1, 0.002, 'unit direction');
  assert.ok(ev.d[1] < 0, 'up the screen');
  near(ev.s, Math.hypot(0.3, 2.4), 0.001);
  assert.equal(ev.t, T0);
  assert.equal(ev.k, 's');
  assert.equal(makeThrow([0.5, 0.5], [0, -0.1], 's', T0), null, 'below the floor is a drop');
  assert.equal(makeThrow([0.5, 0.5], [0, -50], 'h', T0).s, SPEED_MAX, 'clamped to the top');
  assert.deepEqual(makeThrow([-1, 3], [1, 0], 's', T0).o, [0, 1], 'origin clamped into the screen');
  assert.equal(makeThrow([NaN, 0], [1, 0], 's', T0), null);
  // checkThrow refuses what it cannot make sound
  assert.equal(checkThrow(null), null);
  assert.equal(checkThrow({ ...ev, v: 2 }), null);
  assert.equal(checkThrow({ ...ev, k: 'x' }), null);
  assert.equal(checkThrow({ ...ev, d: [0, 0] }), null);
  assert.equal(checkThrow({ ...ev, s: 0.1 }), null);
  assert.equal(checkThrow({ ...ev, o: [1] }), null);
  assert.equal(checkThrow({ ...ev, t: Infinity }), null);
  assert.deepEqual(checkThrow(ev), ev);
});

test('the wire round trip is exact to 3 decimals, and small at every limit', () => {
  const ev = makeThrow([0.123, 0.987], [-1.234, -3.21], 'h', T0);
  assert.deepEqual(fromWire(toWire(ev)), ev);
  assert.equal(fromWire([1, 0.5]), null, 'short');
  assert.equal(fromWire({}), null);
  for (const o of [[0, 0], [1, 1], [0.999, 0.001]]) {
    for (const v of [[-SPEED_MAX * 9, -0.001], [0.141, -0.142], [4.2426, 4.2426]]) {
      const e = makeThrow(o, v, 'h', 9e14);
      const body = toWire(e).concat([60000, 6.2832, 65535]);
      assert.ok(JSON.stringify(body).length <= 100, 'ball body ' + JSON.stringify(body).length);
      assert.deepEqual(fromWire(body), e);
    }
  }
});

test('throwRelease goes to the sink with the room clock, or nowhere', () => {
  setThrowSink(null);
  assert.equal(throwRelease([0.5, 0.9], [0, -2], 'h'), null, 'no scene running');
  const got = [];
  setThrowSink(ev => { got.push(ev); return true; }, () => T0 + 5);
  const ev = throwRelease([0.5, 0.9], [0, -2], 'h');
  assert.equal(ev.t, T0 + 5);
  assert.equal(ev.k, 'h');
  assert.equal(got.length, 1);
  setThrowSink(() => false);
  assert.equal(throwRelease([0.5, 0.9], [0, -2], 'h'), null, 'refused by the sink');
  setThrowSink(null);
});

// ---------- the swipe ----------
function drag(sw, pts, W, H) {
  let out = null;
  pts.forEach(([x, y, t], i) => {
    const r = sw.step(true, i === pts.length - 1, x, y, t, W, H);
    if (r) out = r;
  });
  return out;
}
test('a fast upward flick throws up the screen at its speed; a slow lift throws nothing', () => {
  const W = 390, H = 844;
  const got = [];
  const sw = createSwipe((o, v, k) => { const e = makeThrow(o, v, k, T0); got.push(e); return e; });
  // 60 frames a second, 1.5 screen heights a second straight up, after a slow start
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const t = 1000 + i * 1000 / 60;
    const y = i < 6 ? 750 - i * 0.5 : 747 - (i - 6) * (1.5 * H / 60);
    pts.push([200, y, t]);
  }
  const ev = drag(sw, pts, W, H);
  assert.ok(ev, 'thrown');
  assert.ok(ev.d[1] < -0.99, 'up');
  near(ev.s, 1.5, 1.5 * 0.05, 'speed within 5%');
  near(ev.o[0], 200 / W, 0.001);
  assert.equal(sw.held.on, false, 'the hand is empty after the throw');
  // a slow lift: a tenth of the floor
  const slow = [];
  for (let i = 0; i <= 20; i++) slow.push([200, 700 - i * (SPEED_MIN * 0.1 * H / 60), 5000 + i * 1000 / 60]);
  assert.equal(drag(sw, slow, W, H), null, 'a drop, not a throw');
  // a sideways flick still throws (every path ends at the Sun)
  const side = [];
  for (let i = 0; i <= 6; i++) side.push([100 + i * 20, 600, 9000 + i * 1000 / 60]);
  const sev = drag(sw, side, W, H);
  assert.ok(sev && sev.d[0] > 0.99, 'sideways');
  // a press held, then dropped, throws nothing
  sw.step(true, false, 10, 10, 20000, W, H);
  assert.equal(sw.held.on, true);
  sw.drop();
  assert.equal(sw.held.on, false);
});

test('the fit uses the last part of the gesture, and two samples when that is all there is', () => {
  const xs = new Float64Array(16), ys = new Float64Array(16), ts = new Float64Array(16);
  xs[0] = 0; ys[0] = 0; ts[0] = 0;
  xs[1] = 0; ys[1] = -0.05; ts[1] = 33;
  const v = [0, 0];
  assert.ok(fitRelease(xs, ys, ts, 16, 1, 2, 20, v), 'falls back to the last two');
  near(v[1] * 1000, -0.05 / 0.033, 1e-6);
  assert.equal(fitRelease(xs, ys, ts, 16, 0, 1, 80, v), null, 'one sample is no throw');
});

// ---------- the orbit ----------
const evUp = makeThrow([0.5, 0.9], [0.2, -2], 's', T0);
test('the orbit starts at the edge, spirals in, and arrives at the centre on time', () => {
  const f = flightOf(evUp, 9000, Math.PI / 2);
  const p = [0, 0, 0];
  // start
  assert.equal(orbitAt(f, T0, p), 0);
  near(Math.hypot(p[0], p[1]), R0, 1e-9, 'enters at R0');
  near(Math.atan2(p[1], p[0]), Math.PI / 2, 1e-9, 'at its seat (finger in the middle)');
  // middle
  near(orbitAt(f, T0 + 4500, p), 0.5, 1e-12);
  near(Math.hypot(p[0], p[1]), R0 * Math.pow(0.5, RAD_EXP), 1e-9, 'half way down its fall');
  // it sweeps round: the angle travelled over the whole fall is its turns
  assert.ok(f.turns >= 1.5 && f.turns <= 3, 'a few turns');
  // arrival
  near(orbitAt(f, T0 + 9000, p), 1, 1e-12);
  near(Math.hypot(p[0], p[1]), 0, 1e-9, 'at the centre');
  assert.equal(f.at, T0 + 9000);
  // before and after
  assert.ok(orbitAt(f, T0 - 1, p) < 0);
  assert.ok(orbitAt(f, T0 + 9001, p) > 1);
  // a flick to the right curls right as seen from the seat
  const r = flightOf(makeThrow([0.5, 0.9], [1, -1], 's', T0), 9000, Math.PI / 2);
  orbitAt(r, T0 + 300, p);
  assert.ok(p[0] > 0, 'curls right');
});

test('a late joiner draws the same ball in the same place from the same stamp', () => {
  const hall = fakeHall();
  const a = hall.join(7), b = hall.join(8);
  a.throwOwn(evUp, 9000, 0, 0);
  a.step(T0 + 5);   // its presence goes with the next frame
  const late = hall.join(9);
  late.seed();
  const sa = a.slots.find(s => s.used), sb = b.slots.find(s => s.used), sl = late.slots.find(s => s.used);
  assert.ok(sa && sb && sl, 'the thrower, a watcher and a late joiner all hold it');
  for (const t of [T0 + 10, T0 + 3333, T0 + 8999]) {
    const pa = [0, 0, 0], pb = [0, 0, 0], pl = [0, 0, 0];
    orbitAt(sa, t, pa); orbitAt(sb, t, pb); orbitAt(sl, t, pl);
    assert.deepEqual(pb, pa); assert.deepEqual(pl, pa);
  }
  near(sa.a0, seatOf(7), 1e-3, 'enters at the thrower\'s seat');
});

test('seats spread evenly round the circle, not from one side', () => {
  const n = 30, angles = [];
  for (let id = 1; id <= n; id++) angles.push(seatOf(id));
  angles.sort((x, y) => x - y);
  let gap = 0;
  for (let i = 0; i < n; i++) gap = Math.max(gap, ((angles[(i + 1) % n] - angles[i]) + 2 * Math.PI) % (2 * Math.PI));
  assert.ok(gap < 3 * (2 * Math.PI / n), 'largest gap ' + gap.toFixed(3));
  near(seatOf(0), Math.PI / 2, 1e-12, 'alone: straight up from the bottom');
  // the mean of the seats sits near the centre: no side is favoured
  const mx = angles.reduce((s, a) => s + Math.cos(a), 0) / n, my = angles.reduce((s, a) => s + Math.sin(a), 0) / n;
  assert.ok(Math.hypot(mx, my) < 0.1, 'balanced ' + Math.hypot(mx, my).toFixed(3));
});

// ---------- the glow ----------
test('the glow total is the same on the thrower\'s screen, a watcher\'s and a late joiner\'s', () => {
  const hall = fakeHall();
  const a = hall.join(1), b = hall.join(2);
  for (let i = 0; i < 6; i++) {
    const ev = makeThrow([0.3 + i * 0.07, 0.9], [i - 3, -2], 's', T0 + i * 700);
    a.throwOwn(ev, 9000, 0, 0);
    if (i === 2) { a.step(T0 + i * 700); b.step(T0 + i * 700); }
  }
  const tEnd = T0 + 5 * 700 + 9000;
  // step both through the arrivals at a coarse frame rate
  for (let t = T0; t <= tEnd + 2000; t += 250) { a.step(t); b.step(t); }
  near(a.W(), b.W(), 1e-9, 'thrower and watcher');
  // the hand expected: six arrivals, decayed
  let W = 0;
  for (let i = 0; i < 6; i++) W += Math.exp(-((tEnd + 2000) - (T0 + i * 700 + 9000)) / GLOW_TAU_MS);
  near(a.W(), W, 1e-9, 'the formula');
  near(a.warmth(), warmthOf(W), 1e-12, 'and the warmth 0..1 from it');
  // a late joiner after every arrival, with presence only
  const c = hall.join(3);
  c.seed();
  c.step(tEnd + 2000);
  near(c.W(), a.W(), 1e-4, 'late joiner from presence');
  // later still, all three agree as the glow settles
  const later = tEnd + 60000;
  a.step(later); b.step(later); c.step(later);
  near(b.W(), a.W(), 1e-9); near(c.W(), a.W(), 1e-4);
  assert.ok(a.W() < W, 'settling');
});

test('a clear lets go of every ball and the warmth, and never goes back', () => {
  const room = createRoom({ bus: null, page: 1 });
  room.throwOwn(evUp, 9000, 0, 0);
  room.step(T0 + 9100);
  assert.ok(room.W() > 0);
  room.throwOwn(makeThrow([0.5, 0.9], [0, -2], 's', T0 + 9200), 9000, 0, 0);
  room.setClear(T0 + 9300);
  room.step(T0 + 9300 + 2000);
  assert.equal(room.W(), 0, 'warmth gone after the fade');
  assert.equal(room.count(), 0, 'balls gone');
  room.setClear(T0);   // an older stamp from a preset changes nothing
  assert.equal(room.clearAt(), T0 + 9300);
  // a ball after the clear warms afresh
  room.throwOwn(makeThrow([0.5, 0.9], [0, -2], 's', T0 + 20000), 9000, 0, 0);
  room.step(T0 + 29000);
  near(room.W(), 1, 1e-9);
  // the record math on its own
  const rec = newRecord();
  assert.ok(foldArrival(rec, 1000, 0));
  assert.equal(foldArrival(rec, 1000, 0), false, 'an arrival is folded once');
  near(recordAt(rec, 1000 + GLOW_TAU_MS, 0), Math.exp(-1), 1e-12);
});

// ---------- a moment carries its own length ----------
test('moving the fall time mid flight or after an arrival changes no ball and no glow', () => {
  const hall = fakeHall();
  const a = hall.join(4), b = hall.join(5);
  const S = { tossFallSec: 9 };
  const sink = ev => !!a.throwOwn(ev, S.tossFallSec * 1000, 0, 0);
  // ball 1 at 9 s, ball 2 at 9 s
  sink(makeThrow([0.4, 0.9], [0.5, -2], 's', T0));
  sink(makeThrow([0.6, 0.9], [-0.5, -2], 's', T0 + 4000));
  const before = [], after = [];
  const look = (room, out) => {
    for (const t of [T0 + 2000, T0 + 6000, T0 + 12000]) {
      for (const s of room.slots) if (s.used) { const p = [0, 0, 0]; orbitAt(s, t, p); out.push(p.join(',')); }
    }
  };
  look(a, before);
  // mid flight: the setting moves to 3 s, then 60 s
  S.tossFallSec = 3;
  look(a, after);
  assert.deepEqual(after, before, 'mid flight, nothing moved');
  // a ball thrown now at 3 s would land before ball 2: it is stretched to land after
  const s3 = a.throwOwn(makeThrow([0.5, 0.9], [0, -2], 's', T0 + 5000), S.tossFallSec * 1000, 0, 0);
  assert.ok(s3.at > T0 + 4000 + 9000, 'lands after the ball before it');
  // after the arrivals
  const tAfter = T0 + 30000;
  a.step(tAfter); b.step(tAfter);
  const wA = a.W(), wB = b.W();
  S.tossFallSec = 60;
  a.step(tAfter); b.step(tAfter);
  assert.equal(a.W(), wA, 'the glow from past arrivals unchanged');
  assert.equal(b.W(), wB);
  near(wA, wB, 1e-9);
  // and the arrived balls stay arrived
  for (const s of a.slots) if (s.used) assert.ok(orbitAt(s, tAfter, [0, 0, 0]) > 1);
});

// ---------- the caps ----------
test('the wire bodies stay inside the bus and the relay, and the room keeps its rate', () => {
  assert.equal(PRES_MAX, BUS_PRES, 'room.js knows the bus\'s presence cap');
  assert.equal(EVENT_MAX, BUS_EVENT);
  assert.equal(BUS_PRES, BUS_LIMITS.BUS_PRES_MAX, 'the bus and the relay agree');
  assert.equal(BUS_EVENT, BUS_LIMITS.BUS_EVENT_MAX);
  // a worst case presence: two balls in the air with the longest numbers
  const sent = [];
  const bus = { me: () => 99999, send: (type, body) => { sent.push([type, JSON.stringify(body)]); return true; }, members: () => [] };
  const room = createRoom({ bus, page: 65535 });
  for (let i = 0; i < 5; i++) room.throwOwn(makeThrow([0.123, 0.987], [-1.2345, -3.2101], 'h', 999999999999999 - 9e6 + i * 1000), 60000, 0, 0);
  room.step(999999999999999 - 9e6 + 5000);
  const ev = sent.filter(s => s[0] === 'ball'), pres = sent.filter(s => s[0] === 'me');
  assert.equal(ev.length, 5);
  for (const [, j] of ev) assert.ok(j.length <= BUS_LIMITS.BUS_EVENT_MAX, 'event ' + j.length);
  assert.ok(pres.length >= 1);
  for (const [, j] of pres) {
    assert.ok(j.length <= BUS_LIMITS.BUS_PRES_MAX, 'presence ' + j.length);
    assert.ok(JSON.parse(j).q.length >= 1, 'carries balls in the air');
  }
  // the rate: a thrower stays under the relay's own, and thirty under the room's
  assert.ok(RATE_PER_S <= BUS_LIMITS.BUS_EVENT_RATE && RATE_BURST <= BUS_LIMITS.BUS_EVENT_BURST);
  assert.ok(30 * RATE_PER_S <= BUS_LIMITS.BUS_EVENTS_TICK * 1000 / BUS_LIMITS.BUS_TICK_MS, 'thirty people fit the room');
  const lim = makeLimiter();
  let ok = 0;
  for (let i = 0; i < 10; i++) if (lim.take(1000)) ok++;
  assert.equal(ok, RATE_BURST, 'a burst, then the hand stays full');
  assert.equal(lim.take(1000 + 1000 / RATE_PER_S + 1), true, 'refilled');
  // the store's cap: the oldest goes
  const alone = createRoom({ bus: null, page: 2 });
  for (let i = 0; i < STORE_CAP + 10; i++) alone.throwOwn(makeThrow([0.5, 0.9], [0, -2], 's', T0 + i * 10), 60000, 0, 0);
  assert.equal(alone.count(), STORE_CAP);
  // the same ball twice is held once
  const solo = createRoom({ bus: null, page: 3 });
  solo.take({ type: 'ball', body: toWire(evUp).concat([9000, 1.5, 4]) }, 12);
  solo.take({ type: 'ball', body: toWire(evUp).concat([9000, 1.5, 4]) }, 12);
  assert.equal(solo.count(), 1);
  solo.take({ type: 'ball', body: [1, 2, 3] }, 12);
  solo.take({ type: 'me', body: { p: 'x' } }, 12);
  assert.equal(solo.count(), 1, 'malformed bodies are dropped');
});
