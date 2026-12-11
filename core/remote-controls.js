// Declared remote controls: a schema row that says the iPad may move it.
//
// The show's controller (controller.html) drives the laptop's controls by
// schema id (platform/presentation-receiver.js, {k:'ctl', id, v}). The first
// faders were each written into five lists by hand (CTL_IDS, AUDIO_CTL and
// the status report's short keys in the receiver, LIVE_AUDIO in
// core/journey.js, SHOW_DEFAULTS on the iPad). A row may instead carry its
// own mark, and every one of those places reads it:
//
//   remote: { audio: true, live: true }
//
//   audio  it shapes what is heard, so Settings' Bypass live show audio
//          (S.presentBypassAudio) drops it, as AUDIO_CTL does for the old
//          faders. Left out: false.
//   live   a step with LIVE AUDIO on leaves it where the operator's hand has
//          it (core/journey.js LIVE_AUDIO gains it by rule). Left out: false.
//
// `remote: {}` is a fader the steps still move, like TXT or WIND. The
// receiver accepts a marked control, reports its position back in the
// status's generic map (sl.rc, { id: position }), and the iPad's fader
// follows it. So a new iPad fader is two places: its schema row, marked,
// and one FADERS line on the iPad page with no short key.
//
// Only sliders and toggles can be marked: a fader has one number to send.
// A row with a get and a set, nothing else. A mark of any other shape is
// no mark at all, so a typo refuses the control rather than half routing
// it. The mark changes nothing about what a control is: a machine row
// (core/presets.js machineControl) marked remote is moved on this laptop
// alone, and still never rides a preset, a Journey step or the broadcast,
// by the rules those keep, which never read this mark.
//
// This file imports nothing, so core/journey.js and the receiver can both
// ask it without touching the page's load order (as core/presenting.js and
// core/scenes.js). The lists it reads are handed in.

const KINDS = new Set(['slider', 'toggle']);

// The row's mark, { audio, live } as booleans, or null when the row is not a
// remote control.
export function remoteMark(c) {
  if (!c || typeof c !== 'object' || !KINDS.has(c.kind) || typeof c.get !== 'function' || typeof c.set !== 'function') return null;
  const r = c.remote;
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  for (const k in r) if ((k !== 'audio' && k !== 'live') || typeof r[k] !== 'boolean') return null;
  return { audio: r.audio === true, live: r.live === true };
}

// The marked rows of a list of controls (core/schema.js CONTROLS), in order.
export const remoteRows = list => Array.isArray(list) ? list.filter(c => remoteMark(c) !== null) : [];

// Their ids that ride with the operator on a LIVE AUDIO step.
export const remoteLiveIds = list => remoteRows(list).filter(c => remoteMark(c).live).map(c => c.id);

// Each marked row's position, in its own units (what its set takes, what
// the iPad sends): a toggle as 1 or 0, so every fader reads a number.
// Written into out, which is returned (the status report's sl.rc).
export function remotePositions(rows, S, out = {}) {
  for (let i = 0; i < rows.length; i++) {
    const c = rows[i];
    let v;
    try { v = c.get(S); } catch (e) { continue; }
    if (typeof v === 'boolean') v = v ? 1 : 0;
    if (typeof v === 'number' && Number.isFinite(v)) out[c.id] = v;
  }
  return out;
}
