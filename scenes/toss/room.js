// The room's balls: who threw what and when, kept the same on every screen.
// Pure apart from the room bus handle it is given (core/room-bus.js through
// ctx.room, or null to play alone), so node tests it with a fake bus.
//
// What travels (scene id 'toss', so on the wire 'toss.ball' and 'toss.me'):
//
//   toss.ball  an event, one per throw:
//              [v, ox, oy, dx, dy, s, t, k, fall, seat, p]
//              the throw event's eight (throw.js toWire), then the room's
//              own three: the fall time in ms latched at the throw (orbit.js:
//              a moved setting never moves a ball already thrown), the
//              thrower's seat in radians, and p, a number this page picked
//              at load, so a reload's throws are never mistaken for the
//              last load's. About 75 characters; the bus takes 512.
//   toss.me    presence, the thrower's own record, kept by the relay and
//              handed to a late joiner:
//              { p, w, r, q: [[eight, fall, seat], ..] }
//              the warmth record (glow.js: w the sum at r, the last arrival
//              folded) and up to PRES_Q balls still in flight. At most 256
//              characters (the bus's presence cap); q is trimmed to fit.
//
// A ball shows at once on its thrower's screen and reaches the others in
// the hall's next batch (within 200 ms). A screen that joins late takes
// everyone's presence: their balls still in the air and their warmth so
// far. Presence also heals a screen that missed an event: a record newer
// than the one held replaces it.
//
// Arrivals fold into the thrower's record in order of arrival. The thrower
// keeps them in order (a ball's fall is stretched, never shortened, so it
// lands after the one before), so every screen folds the same arrivals the
// same way and holds the same warmth.
//
// Caps. STORE_CAP balls held (in flight, or landed in the last flare's
// span), the oldest overwritten past it. At thirty people throwing at the
// full rate (throw.js, 1.5 a second) with the default 9 second fall that is
// about 400 in the air at once. Allocation per frame: none (messages and
// throws allocate as they come).
import { toWire, fromWire, WIRE_LEN } from './throw.js';
import { flightOf, seatOf, FALL_MIN_MS, FALL_MAX_MS } from './orbit.js';
import { newRecord, foldArrival, recordAt, warmthOf, flareOf, FLASH_KEEP_MS, CLEAR_FADE_MS } from './glow.js';

export const STORE_CAP = 1024;
export const PRES_Q = 2;
export const PRES_MAX = 256;     // core/room-bus.js BODY_MAX
export const EVENT_MAX = 512;    // core/room-bus.js EVENT_MAX
export const SELF = 'self';

const num = v => typeof v === 'number' && Number.isFinite(v);
const r4 = v => Math.round(v * 10000) / 10000;

function newSlot() {
  return { used: false, owner: '', key: '', t0: 0, fall: 0, at: 0, a0: 0, spin: 1, turns: 2, r0: 1,
           seat: 0, own: false, rx: 0, ry: 0, folded: false, k: 's', wire: null };
}

// opts: { bus, page } (bus may be null; page a number for p, random if none)
export function createRoom(opts) {
  const o = opts || {};
  const bus = o.bus || null;
  const page = num(o.page) ? o.page : 1 + Math.floor(Math.random() * 65535);
  const slots = [];
  for (let i = 0; i < STORE_CAP; i++) slots.push(newSlot());
  const byKey = new Map();         // owner:t0 -> slot index
  const records = new Map();       // owner -> { w, r }
  let next = 0;                    // the slot the next ball takes
  let clearAt = 0;                 // the latest clear seen (never goes back)
  let sending = true;              // the room part's switch
  let lastOwnArrival = 0;
  let presDirty = false;
  const landed = new Int32Array(STORE_CAP);
  let lastW = 0, lastFlare = 0;

  function recordOf(owner) {
    let r = records.get(owner);
    if (!r) { r = newRecord(); records.set(owner, r); }
    return r;
  }

  // Adds one flight. Returns its slot, or null when it is already held, or
  // thrown before the clear.
  function add(owner, ev, fall, seat, own) {
    if (ev.t <= clearAt) return null;
    const key = owner + ':' + ev.t;
    if (byKey.has(key)) return null;
    const i = next;
    next = (next + 1) % STORE_CAP;
    const s = slots[i];
    if (s.used) byKey.delete(s.key);
    flightOf(ev, fall, seat, s);
    s.used = true; s.owner = owner; s.key = key; s.seat = seat; s.own = !!own; s.k = ev.k;
    s.rx = 0; s.ry = 0;
    const rec = records.get(owner);
    s.folded = !!rec && s.at <= rec.r;   // already counted in a record from presence
    byKey.set(key, i);
    return s;
  }

  function ownPresence(now) {
    const rec = recordOf(SELF);
    const q = [];
    for (let i = 0; i < STORE_CAP; i++) {
      const s = slots[i];
      if (s.used && s.own && s.at > now) q.push(s);
    }
    q.sort((a, b) => b.t0 - a.t0);
    const body = { p: page, w: rec.w, r: rec.r, q: [] };
    for (let j = 0; j < q.length && j < PRES_Q; j++) if (q[j].wire) body.q.push(q[j].wire);
    while (body.q.length && JSON.stringify(body).length > PRES_MAX) body.q.pop();
    return body;
  }
  function sendPresence(now) {
    presDirty = false;
    if (!bus || !sending) return;
    try { bus.send('me', ownPresence(now)); } catch (e) {}
  }

  const room = {
    slots,
    page,
    records,

    // This page's seat on the circle (orbit.js seatOf, from its member id).
    seat() { return seatOf(bus && typeof bus.me === 'function' ? bus.me() : 0); },

    // The room part's switch: off, nothing is sent and nothing taken.
    setSending(on) { sending = !!on; },

    // A clear: every ball thrown up to clearAt fades and goes, and the
    // warmth so far with it. Only ever moves forward, so a preset or a step
    // holding an older stamp changes nothing.
    setClear(at) { if (num(at) && at > clearAt) clearAt = at; },
    clearAt: () => clearAt,
    // The slot the next ball takes: the newest is the one before it.
    head: () => next,

    // This page's own throw: flies at once here, and goes to the room. The
    // fall time is latched now and stretched if need be so this ball lands
    // after this page's last. rx, ry: where it left the finger, css px (for
    // the thrower's own easing in, balls.js). Returns the slot.
    throwOwn(ev, fallMs, rx, ry) {
      let fall = Math.round(Math.min(FALL_MAX_MS, Math.max(FALL_MIN_MS, num(fallMs) ? fallMs : FALL_MIN_MS)));
      if (ev.t + fall <= lastOwnArrival) fall = lastOwnArrival + 1 - ev.t;
      const seat = r4(room.seat());
      const s = add(SELF, ev, fall, seat, true);
      if (!s) return null;
      s.rx = num(rx) ? rx : 0; s.ry = num(ry) ? ry : 0;
      s.wire = toWire(ev).concat([fall, seat]);
      lastOwnArrival = s.at;
      if (bus && sending) {
        try { bus.send('ball', s.wire.concat([page])); } catch (e) {}
      }
      presDirty = true;
      return s;
    },

    // A message from the room (core/room-bus.js take): msg { type, body },
    // from the sender's member id.
    take(msg, from) {
      if (!sending || !msg || !num(from)) return;
      const b = msg.body;
      if (msg.type === 'ball') {
        if (!Array.isArray(b) || b.length !== WIRE_LEN + 3) return;
        const ev = fromWire(b);
        if (!ev || !num(b[8]) || !num(b[9]) || !num(b[10])) return;
        const s = add(from + ':' + b[10], ev, b[8], b[9], false);
        if (s) s.wire = b.slice(0, WIRE_LEN + 2);
      } else if (msg.type === 'me') {
        if (!b || typeof b !== 'object' || !num(b.p) || !num(b.w) || !num(b.r) || b.w < 0) return;
        const owner = from + ':' + b.p;
        const rec = recordOf(owner);
        if (b.r > rec.r) {
          rec.w = b.w; rec.r = b.r;
          for (let i = 0; i < STORE_CAP; i++) {
            const s = slots[i];
            if (s.used && s.owner === owner && s.at <= rec.r) s.folded = true;
          }
        }
        if (Array.isArray(b.q)) {
          for (let j = 0; j < b.q.length && j < PRES_Q; j++) {
            const w = b.q[j];
            if (!Array.isArray(w) || w.length !== WIRE_LEN + 2) continue;
            const ev = fromWire(w);
            if (!ev || !num(w[8]) || !num(w[9])) continue;
            const s = add(owner, ev, w[8], w[9], false);
            if (s) s.wire = w.slice();
          }
        }
      }
    },

    // Everyone already here, from the bus's roster (a screen whose scene
    // starts after others have thrown).
    seed() {
      if (!bus || typeof bus.members !== 'function') return;
      let list = [];
      try { list = bus.members() || []; } catch (e) { list = []; }
      for (const m of list) {
        if (!m || m.me || !m.presence || !m.presence.me) continue;
        room.take({ type: 'me', body: m.presence.me }, m.id);
      }
    },

    // Once a frame: folds every arrival up to now, in order of arrival,
    // lets spent balls go, and sends this page's presence when its own
    // record or flights changed. Returns nothing; read warmth() and flare().
    step(now) {
      let n = 0, ownLanded = false;
      for (let i = 0; i < STORE_CAP; i++) {
        const s = slots[i];
        if (!s.used) continue;
        if (!s.folded && s.at <= now) {
          if (s.t0 > clearAt) landed[n++] = i;
          else s.folded = true;
        }
      }
      // in order of arrival (insertion sort: a frame lands a handful)
      for (let a = 1; a < n; a++) {
        const v = landed[a], at = slots[v].at;
        let b = a - 1;
        while (b >= 0 && slots[landed[b]].at > at) { landed[b + 1] = landed[b]; b--; }
        landed[b + 1] = v;
      }
      for (let j = 0; j < n; j++) {
        const s = slots[landed[j]];
        foldArrival(recordOf(s.owner), s.at, clearAt);
        s.folded = true;
        if (s.own) ownLanded = true;
      }
      // the warmth and the flares
      let W = 0;
      for (const rec of records.values()) W += recordAt(rec, now, clearAt);
      let flare = 0;
      for (let i = 0; i < STORE_CAP; i++) {
        const s = slots[i];
        if (!s.used) continue;
        const gone = s.t0 <= clearAt ? now > clearAt + CLEAR_FADE_MS : now > s.at + FLASH_KEEP_MS;
        if (gone) { s.used = false; byKey.delete(s.key); continue; }
        if (s.t0 > clearAt && s.at <= now) flare += flareOf(now - s.at);
      }
      lastW = W; lastFlare = flare;
      if (ownLanded) presDirty = true;
      if (presDirty) sendPresence(now);
    },

    W: () => lastW,
    warmth: () => warmthOf(lastW),
    flare: () => lastFlare,
    count() { let c = 0; for (let i = 0; i < STORE_CAP; i++) if (slots[i].used) c++; return c; }
  };
  return room;
}
