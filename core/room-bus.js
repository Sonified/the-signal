// The room bus: many people writing into one room at once, for any scene
// that names its message types. It rides the broadcast room's hall (the
// relay's Hall, broadcast-worker/src/index.js; touch/hall.js on the page),
// the same link the brush's strokes travel, and imports nothing: main.js
// hands it the hall's messages and peer events (busTake, busPeer) and its
// outbound send (busSetSend), and every stroke goes on to the brush
// (busSetStrokes) exactly as it did before the bus.
//
//   const room = busOpen('people', {
//     types: ['pos', 'wave'],        // the types this opener takes
//     presence: ['pos'],             // optional: which of them are presence
//     take(msg, from) {},            // msg: { type, body, from }
//     join(member) {},               // someone arrived (not this page)
//     leave(member) {}               // someone went
//   });
//   room.send('pos', { x: 0.4, y: 0.6, h: 0.1 });
//   room.members();   // [{ id, me, presence: { pos: {...} } }], everyone here
//   room.me();        // this page's member id (0 until the hall has said)
//
// Names: a type is namespaced by its opener's id on the wire, 'people.pos',
// so two scenes cannot collide. An opener may name its types short ('pos')
// or in full ('people.pos'); take gets msg.type back in the form the opener
// used. A full name under another opener's id is refused.
//
// Two kinds of message:
// - Presence (a type listed in `presence`): where a person is, their hue.
//   The relay keeps each member's latest one per type and tells a late
//   joiner everyone's at once; it reaches everyone in batches a few times a
//   second, whatever the drawing phase. send() for presence is coalesced
//   here to the same rate (PRES_MS), latest wins, so a scene may call it
//   every frame. This page's own presence shows in members() at once.
// - Events (every other type): a ball thrown, a worry typed. Sent at once,
//   relayed by the hall to everyone once, in its next batch (within 200
//   ms). The batch carries a page's own event back too, and the bus drops
//   it: the scene shows its own throw itself, at once.
//
// Wire (documents/magic-schoolbus-architecture-review.md, R2):
//   page -> hall   {t:'bp', y:'people.pos', b:<body>}   presence
//                  {t:'be', y:'toss.ball',  b:<body>}   event
//   hall -> page   {t:'bs', you, ids:[..], ps:[[id, y, b], ..]}  right after hello
//                  {t:'bb', ps:[[id, y, b], ..], es:[[id, y, b], ..]}  a batch
//                  {t:'peer', id, on}                    (the hall's own)
// A body is any JSON value up to BODY_MAX characters as JSON (presence) or
// EVENT_MAX (events); larger ones are refused here and by the relay.
//
// No names or personal data are required: a member is the hall's id for
// the connection (stable across a reload of the same browser), plus
// whatever small presence record its scene sends.

export const PRES_MS = 200;      // presence leaves this page at most 5 times a second
export const BODY_MAX = 256;     // a presence body, as JSON characters
export const EVENT_MAX = 512;    // an event body, as JSON characters
const NAME_RE = /^[A-Za-z][\w-]{0,23}$/;

const openers = new Map();       // opener id -> opener
const byType = new Map();        // full type name -> { op, type (as declared) }
const roster = new Map();        // member id -> { id, p: Map(full type -> body) }
let sendFn = null, meFn = null, strokesFn = null, you = 0;
const pending = new Map();       // full type -> body, presence waiting for its slot
const mine = new Map();          // full type -> body, this page's own presence, kept across links
let lastFlush = -1e9, flushTimer = 0;
const warned = new Set();

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
function warnOnce(k, text) { if (!warned.has(k)) { warned.add(k); console.warn('[room-bus] ' + text); } }

function fullName(id, type) {
  if (typeof type !== 'string') return null;
  const dot = type.indexOf('.');
  if (dot < 0) return NAME_RE.test(type) ? id + '.' + type : null;
  if (type.slice(0, dot) !== id || !NAME_RE.test(type.slice(dot + 1))) return null;
  return type;
}

function memberOf(id) {
  let m = roster.get(id);
  if (!m) { m = { id, p: new Map() }; roster.set(id, m); }
  return m;
}
function myId() {
  if (meFn) { try { const v = meFn(); if (v) return v; } catch (e) {} }
  return you;
}
// A member as an opener sees it: its presence under the opener's types,
// keyed as the opener declared them.
function view(op, m) {
  const presence = {};
  for (const [full, decl] of op.pres) if (m.p.has(full)) presence[decl] = m.p.get(full);
  return { id: m.id, me: m.id === myId(), presence };
}

function call(op, fn, ...a) {
  try { fn && fn(...a); } catch (e) { console.error('[room-bus] ' + op.id + ':', e); }
}
function joined(id) {
  if (id === myId()) return;
  const m = roster.get(id);
  if (m) for (const op of openers.values()) call(op, op.join, view(op, m));
}
function left(id, m) {
  if (id === myId()) return;
  for (const op of openers.values()) call(op, op.leave, view(op, m));
}

// One presence or event entry [id, y, b] from the hall.
function takePresence(id, y, b) {
  if (!Number.isFinite(id) || typeof y !== 'string') return;
  const fresh = !roster.has(id);
  memberOf(id).p.set(y, b);
  if (fresh) joined(id);
  if (id === myId()) return;   // this page's own, already known here
  const r = byType.get(y);
  if (r) call(r.op, r.op.take, { type: r.type, body: b, from: id }, id);
}
function takeEvent(id, y, b) {
  if (!Number.isFinite(id) || typeof y !== 'string' || id === myId()) return;
  const r = byType.get(y);
  if (r) call(r.op, r.op.take, { type: r.type, body: b, from: id }, id);   // unknown types are dropped
}

export function busOpen(id, { types = [], presence = [], take, join, leave } = {}) {
  if (!NAME_RE.test(id)) throw new Error('room-bus: bad opener id ' + id);
  if (openers.has(id)) busClose(id);
  const op = { id, take, join, leave, types: new Map(), pres: new Map() };
  for (const t of types.concat(presence)) {
    const full = fullName(id, t);
    if (!full) throw new Error('room-bus: ' + id + ' cannot take type ' + t);
    op.types.set(full, t);
    byType.set(full, { op, type: t });
  }
  for (const t of presence) op.pres.set(fullName(id, t), t);
  openers.set(id, op);
  return {
    send(type, body) {
      const full = fullName(id, type);
      if (!full) { warnOnce('n' + type, id + ' sent a type outside its name: ' + type); return false; }
      let json;
      try { json = JSON.stringify(body === undefined ? null : body); } catch (e) { return false; }
      const isPres = op.pres.has(full);
      if (json.length > (isPres ? BODY_MAX : EVENT_MAX)) { warnOnce('s' + full, full + ' body over ' + (isPres ? BODY_MAX : EVENT_MAX) + ' characters, not sent'); return false; }
      const b = JSON.parse(json);
      if (isPres) {
        mine.set(full, b);
        const me = myId();
        if (me) memberOf(me).p.set(full, b);
        pending.set(full, b);
        schedule();
        return true;
      }
      return out({ t: 'be', y: full, b });
    },
    members() {
      const list = [];
      for (const m of roster.values()) list.push(view(op, m));
      const me = myId();
      if (me && !roster.has(me)) {
        const m = memberOf(me);
        for (const [y, b] of mine) m.p.set(y, b);
        list.push(view(op, m));
      }
      return list;
    },
    me: () => myId(),
    close: () => busClose(id)
  };
}

export function busClose(id) {
  const op = openers.get(id);
  if (!op) return;
  for (const full of op.types.keys()) { byType.delete(full); pending.delete(full); mine.delete(full); }
  openers.delete(id);
}

function out(msg) {
  if (!sendFn) return false;
  try { sendFn(msg); return true; } catch (e) { return false; }
}
function schedule() {
  if (flushTimer || !pending.size) return;
  const wait = Math.max(0, lastFlush + PRES_MS - now());
  flushTimer = setTimeout(flush, wait);
}
function flush() {
  flushTimer = 0;
  if (!sendFn) return;   // kept, sent once a link is back
  lastFlush = now();
  for (const [y, b] of pending) out({ t: 'bp', y, b });
  pending.clear();
}

// The hall's messages, as touch/hall.js's on.message gives them. The bus's
// own frames are taken here; everything else is the brush's, passed on
// with one argument, exactly as the hall used to call brushTake.
export function busTake(msg) {
  if (!msg || typeof msg !== 'object') return;
  const t = msg.t;
  if (t === 'bb') {
    if (Array.isArray(msg.ps)) for (const e of msg.ps) if (Array.isArray(e)) takePresence(e[0], e[1], e[2]);
    if (Array.isArray(msg.es)) for (const e of msg.es) if (Array.isArray(e)) takeEvent(e[0], e[1], e[2]);
    return;
  }
  if (t === 'bs') {
    if (Number.isFinite(msg.you)) you = msg.you;
    const ids = new Set(Array.isArray(msg.ids) ? msg.ids : []);
    for (const [id, m] of [...roster]) if (!ids.has(id) && id !== myId()) { roster.delete(id); left(id, m); }
    for (const id of ids) if (!roster.has(id)) { memberOf(id); joined(id); }
    if (Array.isArray(msg.ps)) for (const e of msg.ps) if (Array.isArray(e)) takePresence(e[0], e[1], e[2]);
    // this page's presence (kept while the link was away) goes again
    const me = myId();
    for (const [y, b] of mine) if (byType.has(y)) { pending.set(y, b); if (me) memberOf(me).p.set(y, b); }
    schedule();
    return;
  }
  if (t === 'bp' || t === 'be') return;   // a page's own wire form, never the hall's: dropped
  if (strokesFn) strokesFn(msg);
}

// The hall's peer events: touch/hall.js calls on.peer(id, there); an
// object { id, on } is taken too.
export function busPeer(ev, there) {
  let id, on;
  if (ev && typeof ev === 'object') { id = ev.id; on = ev.on === 1 || ev.on === true; }
  else { id = ev; on = !!there; }
  if (!Number.isFinite(id)) return;
  if (on) {
    if (!roster.has(id)) { memberOf(id); joined(id); }
  } else {
    const m = roster.get(id);
    if (m) { roster.delete(id); left(id, m); }
  }
}

// main.js: the hall link's send (null when the link closes: everyone here
// leaves), and optionally a reader of this page's member id (the link's
// `you`).
export function busSetSend(fn, me) {
  sendFn = typeof fn === 'function' ? fn : null;
  if (me !== undefined) meFn = typeof me === 'function' ? me : null;
  if (!sendFn) {
    for (const [id, m] of [...roster]) { roster.delete(id); left(id, m); }
    you = 0;
  } else schedule();
}

// main.js: where the strokes go (core/brush.js brushTake).
export function busSetStrokes(fn) { strokesFn = typeof fn === 'function' ? fn : null; }
