// The live-act registry: state the operator holds live, sent to every
// viewer beside the snapshot, and saved nowhere.
//
// A live act is something done in the moment that no saved setting holds:
// the duck, the screen gate, mute followers, a camera window shown only
// while a button is held. It must reach every viewer, a late joiner
// included, and must never enter the saved record, a preset or a Journey
// step. The three acts the show was built with (dk, gt, fm) are written by
// hand in core/broadcast.js and stay so. A new one is one declaration here:
//
//   const shown = defineAct({
//     key: 'cs',                     // its field in the state message
//     wire: () => camShown ? 1 : undefined,   // the broadcaster's value now; undefined sends nothing
//     take: x => showCam(x === 1),   // a viewer's, with every state; x is undefined when none was sent
//     release: () => showCam(false)  // the room gone: put back what take changed
//   });
//   shown.changed();                 // the broadcaster's value moved: send it now
//
// What core/broadcast.js does with them:
// - Every state message it builds (stateBody) carries each act's wire()
//   under its key, after the hand-written fields (actsInto). With no act
//   registered the message is exactly what it was, byte for byte. The relay
//   keeps the last state and hands it to each joiner, so a late joiner gets
//   every act's current value in the first state it receives.
// - A viewer hands each arriving state's field to the act's take (actsTake),
//   undefined when the state has none, so "none sent" reads as released.
// - The room ending, or the link given up, calls every release
//   (actsRelease), beside the hand-written acts' own.
// - changed() asks for a send in the next send window (core/broadcast.js
//   queueSend, set here by setActSend), waking a dozing session as any
//   change does.
//
// A scene declares its act in its definition (`act: { of, take, release }`,
// core/scenes.js); gpu/scene-host.js registers it here under the scene's id,
// so it needs nothing outside its folder.
//
// The value is small: a finite number, a boolean, a string, an array or a
// plain object, at most VALUE_MAX characters as JSON. Anything else is left
// out of the message (and reported once), and never handed to take.
//
// This file imports nothing, so any module may define an act without
// touching the page's load order (as core/scenes.js and core/presenting.js).

// The state message's own fields (core/broadcast.js stateBody, stateFor),
// which no act may take.
export const RESERVED_KEYS = Object.freeze(['t', 'run', 'snap', 'at', 'glide', 'wk', 'tw', 'ns', 'sp', 'cv',
  'dk', 'gt', 'fm', 'dr', 'ev', 'un']);
export const VALUE_MAX = 256;
const KEY_RE = /^[A-Za-z][A-Za-z0-9]{0,23}$/;

const ACTS = [];
const problems = [];
const warned = new Set();
let sendFn = null;

function refuse(key, why) {
  const text = 'act ' + (key || '?') + ': ' + why;
  problems.push(text);
  console.warn('[acts] ' + text + '; the act is left out');
  return null;
}
function warnOnce(k, text) { if (!warned.has(k)) { warned.add(k); console.warn('[acts] ' + text); } }

// Whether a value may ride the wire: what JSON carries as itself, small.
function wellFormed(v) {
  const t = typeof v;
  if (t === 'boolean') return true;
  if (t === 'number') return Number.isFinite(v);
  if (t === 'string') return v.length <= VALUE_MAX;
  if (v && t === 'object' && (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype)) {
    let s;
    try { s = JSON.stringify(v); } catch (e) { return false; }
    return typeof s === 'string' && s.length <= VALUE_MAX;
  }
  return false;
}

// Registers one act and returns its handle ({ key, changed() }), or null
// with a warning when the definition breaks a rule: a broken act must not
// take the page down on the day of a talk.
export function defineAct(def) {
  if (!def || typeof def !== 'object') return refuse('', 'no definition');
  const key = def.key;
  if (typeof key !== 'string' || !KEY_RE.test(key)) return refuse(key, 'key must be letters and digits, 1 to 24 long, starting with a letter');
  if (RESERVED_KEYS.indexOf(key) >= 0) return refuse(key, 'key is one of the state message\'s own fields');
  if (ACTS.some(a => a.key === key)) return refuse(key, 'defined twice');
  if (typeof def.wire !== 'function') return refuse(key, 'wire must be a function returning its value');
  if (typeof def.take !== 'function') return refuse(key, 'take must be a function of the value');
  if (def.release !== undefined && typeof def.release !== 'function') return refuse(key, 'release must be a function');
  const act = Object.freeze({ key, wire: def.wire, take: def.take, release: def.release || (() => def.take(undefined)) });
  ACTS.push(act);
  return Object.freeze({ key, changed: actChanged });
}

// core/broadcast.js hands in its send request (queueSend).
export function setActSend(fn) { sendFn = typeof fn === 'function' ? fn : null; }
// Some act's value moved on the broadcaster: send in the next window.
export function actChanged() { if (sendFn) sendFn(); }

// The broadcaster's side: each act's value onto o, under its key, after
// whatever o already holds, and o returned. With no act registered o is
// returned untouched. An act that throws or gives a malformed value is
// left out of this message.
export function actsInto(o) {
  for (let i = 0; i < ACTS.length; i++) {
    const a = ACTS[i];
    let v;
    try { v = a.wire(); } catch (e) { warnOnce('w' + a.key, a.key + ': wire threw, ' + e); continue; }
    if (v === undefined) continue;
    if (!wellFormed(v)) { warnOnce('v' + a.key, a.key + ': its value is not a small JSON value, left out'); continue; }
    o[a.key] = v;
  }
  return o;
}

// A viewer's side: every act takes its field of one arriving state message,
// undefined when the message has none or it is malformed.
export function actsTake(msg) {
  for (let i = 0; i < ACTS.length; i++) {
    const a = ACTS[i];
    const v = msg ? msg[a.key] : undefined;
    try { a.take(v !== undefined && wellFormed(v) ? v : undefined); } catch (e) { warnOnce('t' + a.key, a.key + ': take threw, ' + e); }
  }
}

// The room gone (ended, or the link given up): every act lets go.
export function actsRelease() {
  for (let i = 0; i < ACTS.length; i++) {
    try { ACTS[i].release(); } catch (e) { warnOnce('r' + ACTS[i].key, ACTS[i].key + ': release threw, ' + e); }
  }
}

export const actKeys = () => ACTS.map(a => a.key);
export const actProblems = () => problems.slice();
