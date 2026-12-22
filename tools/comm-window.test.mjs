// The comm window (core/camera.js camComm, ui/comm-window.js, platform/
// camera-panel.js and camera-transport.js, core/duck-hold.js): the open and
// the close as functions of time (the line, the box, the flicker, the steady
// picture, and the same backwards); a flip mid-move carrying on from where
// it stands; a viewer joining mid-hold seeing it open, not opening; the
// broadcaster's held duck reaching a follower as `cw` (core/acts.js), the
// release closing it, the room ending letting it go; the sender resting
// while the window is shut; Voice on duck only; and, with the switch off,
// the state message and the saved record exactly as before.
//
//   node --test tools/comm-window.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

// the stand-ins for a browser (as tools/live-video.test.mjs)
const noop = () => {};
const any = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : any, apply: () => any, construct: () => any, set: () => true });
const ls = new Map();
globalThis.localStorage ??= { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: () => null, length: 0 };
globalThis.window ??= globalThis; globalThis.addEventListener ??= noop; globalThis.removeEventListener ??= noop; globalThis.dispatchEvent ??= () => true;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: noop });
globalThis.document ??= any; globalThis.requestAnimationFrame ??= noop;
globalThis.location ??= { search: '', hostname: 'localhost', href: 'http://localhost/' };
for (const k of ['AudioContext', 'Worker', 'BroadcastChannel', 'ResizeObserver', 'Image', 'Audio', 'OffscreenCanvas', 'MessageChannel', 'AudioWorkletNode', 'GainNode', 'OscillatorNode', 'MediaStream', 'IntersectionObserver', 'MutationObserver', 'PointerEvent', 'KeyboardEvent', 'CustomEvent', 'FontFace', 'screen', 'visualViewport']) globalThis[k] ??= any;
const realInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms) => { const t = realInterval(fn, ms); if (t && t.unref) t.unref(); return t; };

const { S } = await import('../js/state.js');
const { byId } = await import('../core/schema.js');
const ST = await import('../core/store.js');
const mem = new Map();
ST.initStore({ get: k => (mem.has(k) ? mem.get(k) : null), set: (k, v) => mem.set(k, v) });
ST.load();
const C = await import('../core/camera.js');
const D = await import('../core/duck-hold.js');
const A = await import('../core/acts.js');
const P = await import('../core/presets.js');
const CW = await import('../ui/comm-window.js');
const { COMM_MS, LINE_MS, BOX_MS, FLICK_MS, commLook, commTrack, commTracker } = CW;

const wait = ms => new Promise(r => setTimeout(r, ms));
C.loadCam();

// ---------- the moves ----------
const L = () => ({});
const at = (vis, ms) => commLook(L(), vis, ms);

test('the open: a line draws out, opens into a box, the picture flickers on, then holds', () => {
  // the first instant: nothing yet
  assert.equal(at(true, 0).drawn, false);
  // the line: drawing out, no height, outline bright, no picture
  const l = at(true, LINE_MS / 2);
  assert.ok(l.drawn && l.line > 0 && l.line < 1, 'part way out: ' + l.line);
  assert.equal(l.box, 0); assert.equal(l.edge, 1); assert.equal(l.pic, 0);
  assert.ok(at(true, LINE_MS * 0.75).line > l.line, 'it grows');
  // the box: full width, opening vertically, still an outline around black
  const b = at(true, (LINE_MS + BOX_MS) / 2);
  assert.equal(b.line, 1); assert.ok(b.box > 0 && b.box < 1, 'opening: ' + b.box);
  assert.equal(b.edge, 1); assert.equal(b.pic, 0);
  assert.ok(at(true, BOX_MS - 5).box > b.box);
  // the flicker: two or three quick uneven flashes between BOX_MS and FLICK_MS
  let rises = 0, prev = 0;
  const lits = [];
  for (let t = BOX_MS; t < FLICK_MS; t++) {
    const p = at(true, t).pic;
    assert.equal(at(true, t).box, 1, 'the box is open through the flicker');
    if (p >= 0.5 && prev < 0.5) { rises++; lits.push(t); }
    prev = p;
  }
  assert.ok(rises >= 2 && rises <= 3, 'flashes: ' + rises);
  const gaps = lits.slice(1).map((t, i) => t - lits[i]);
  assert.ok(new Set(gaps).size === gaps.length, 'uneven: ' + gaps);
  // steady: the picture whole, the outline faded into the panel's own edge
  const s = at(true, FLICK_MS + 1);
  assert.equal(s.pic, 1); assert.equal(s.box, 1); assert.equal(s.line, 1);
  assert.ok(at(true, (FLICK_MS + COMM_MS) / 2 + 20).edge < 1, 'the outline fading');
  const done = at(true, COMM_MS);
  assert.deepEqual({ ...done }, { line: 1, box: 1, edge: 0, pic: 1, drawn: true, moving: false });
  assert.deepEqual({ ...at(true, 60000) }, { ...done }, 'and holds');
  assert.equal(at(true, COMM_MS - 1).moving, true);
  assert.equal(COMM_MS, 400, 'about 0.4 s each way');
});

test('the close is the open backwards, and ends with nothing drawn', () => {
  for (let t = 0; t <= COMM_MS; t += 7) {
    const c = at(false, t), o = at(true, COMM_MS - t);
    for (const k of ['line', 'box', 'edge', 'pic', 'drawn']) assert.equal(c[k], o[k], k + ' at ' + t);
  }
  // in order: the outline comes up, the picture flickers out, the box
  // collapses to the line, the line draws in and goes
  assert.ok(at(false, 30).edge > 0 && at(false, 30).pic === 1);
  assert.equal(at(false, COMM_MS - BOX_MS + 1).pic, 0);
  assert.ok(at(false, COMM_MS - (LINE_MS + BOX_MS) / 2).box < 1);
  assert.equal(at(false, COMM_MS - LINE_MS / 2).box, 0);
  assert.equal(at(false, COMM_MS).drawn, false);
  assert.equal(at(false, 60000).drawn, false);
  assert.equal(at(false, COMM_MS).moving, false);
});

test('a pure function of time: the same answer every call, into the caller\'s object', () => {
  const out = L();
  for (let t = -50; t < 500; t += 3) {
    const a = { ...commLook(out, true, t) }, b = { ...commLook(out, true, t) };
    assert.deepEqual(a, b);
    assert.equal(commLook(out, false, t), out, 'writes into out, returns it');
  }
  for (const bad of [NaN, undefined, Infinity]) assert.equal(commLook(L(), true, bad).moving, false, String(bad));
});

test('the tracker: the first state is settled (a late joiner sees it open), a flip starts the move', () => {
  const st = commTracker();
  assert.equal(commTrack(st, true, 5000), false, 'the first state is no flip');
  assert.equal(commLook(L(), st.vis, 5000 - st.at).moving, false, 'already open and steady');
  assert.equal(commTrack(st, true, 5100), false);
  assert.equal(commTrack(st, false, 6000), true, 'released');
  assert.equal(st.at, 6000);
  assert.equal(commLook(L(), st.vis, 6000 + COMM_MS).drawn, false, 'closed after the move');
  // a press halfway through a close carries on from where the close stood
  commTrack(st, true, 7000);
  commTrack(st, false, 7100);
  const before = commLook(L(), false, 7100 - st.at);
  const was = commLook(L(), true, 100);
  for (const k of ['line', 'box', 'edge', 'pic']) assert.equal(before[k], was[k], 'no jump in ' + k);
  // and a fresh tracker that first sees it shut starts shut, no move
  const j = commTracker();
  commTrack(j, false, 100);
  assert.equal(commLook(L(), j.vis, 100 - j.at).drawn, false);
});

test('the style tables: built once, a string for every step', () => {
  const st = CW.commStyles();
  assert.equal(CW.commStyles(), st, 'the same tables');
  assert.equal(st.clip.length, 2 * CW.STEPS + 1); assert.equal(st.inset.length, 2 * CW.STEPS + 1);
  assert.equal(st.level.length, CW.LEVELS + 1);
  assert.equal(st.level[0], '0'); assert.equal(st.level[CW.LEVELS], '1');
  assert.ok(st.clip.every(s => /^inset\(calc\(.+\) [\d.]+%\)$/.test(s)), st.clip[0]);
  assert.equal(st.inset[2 * CW.STEPS], 'calc(0% - 0px) 0%', 'open: the whole panel');
  assert.equal(st.inset[0], 'calc(50% - 1.5px) 50%', 'the line, LINE_PX thick, no width');
  assert.equal(CW.commShapeStep(at(true, LINE_MS)), CW.STEPS, 'the line at full width');
  assert.equal(CW.commShapeStep(at(true, BOX_MS)), 2 * CW.STEPS);
});

// ---------- the switch and the record ----------
test('the switches: in the Live Video section, off by default, this machine\'s only', () => {
  const comm = byId('camComm'), voice = byId('camVoiceDuck');
  assert.equal(comm.section, 'camera'); assert.equal(comm.kind, 'toggle'); assert.equal(comm.def, false); assert.equal(comm.label, 'Comm window');
  assert.equal(voice.section, 'camera'); assert.equal(voice.kind, 'toggle'); assert.equal(voice.def, false);
  assert.equal(P.machineControl(comm), true); assert.equal(P.machineControl(voice), true);
  assert.equal(S.camComm, false); assert.equal(S.camVoiceDuck, false);
  const hasCam = o => Object.keys(o).some(k => /^cam/.test(k)) || (o.v1extra && Object.keys(o.v1extra).some(k => /^cam/.test(k)));
  comm.set(S, true);
  assert.equal(hasCam(ST.snapshot()), false, 'not in a preset snapshot');
  assert.equal(hasCam(JSON.parse(JSON.stringify(ST.wireSettings()))), false, 'not in the broadcast snapshot');
  comm.set(S, false);
});

test('the record: exactly as before with both off, the switch kept only when on', async () => {
  byId('camOn').set(S, true); byId('camSize').set(S, 30);
  byId('camComm').set(S, false); byId('camVoiceDuck').set(S, false);
  await wait(120);
  assert.equal(mem.get('signal.v1.camera'), JSON.stringify({ camOn: true, camSize: 0.3, camDevice: '' }), 'byte for byte');
  byId('camComm').set(S, true); byId('camVoiceDuck').set(S, true);
  await wait(120);
  assert.deepEqual(JSON.parse(mem.get('signal.v1.camera')), { camOn: true, camSize: 0.3, camDevice: '', camComm: true, camVoiceDuck: true });
  S.camComm = false; S.camVoiceDuck = false;
  C.loadCam();
  assert.equal(S.camComm, true); assert.equal(S.camVoiceDuck, true);
  byId('camComm').set(S, false); byId('camVoiceDuck').set(S, false);
  await wait(120);
});

// ---------- the broadcast ----------
const B = await import('../core/broadcast.js');
const opened = [];
B.initBroadcast(
  { intent: null, followUrl: r => '?follow=' + r,
    open: (room, role, key, h) => { const s = { room, role, key, h, sent: [], send(d) { this.sent.push(d); }, close() { this.closed = true; } }; opened.push(s); return s; } },
  { now: () => 1000, isRunning: () => false, setRunning: noop, notify: noop, copy: noop, drawRoom: noop, slideNow: () => null }
);
const states = s => s.sent.filter(d => typeof d === 'string' && d.startsWith('{"t":"state"'));
let bs = null;

test('switch off: the duck sends nothing new, and the state message is the one it always was', async () => {
  C.setCamRole(C.ROLE_PRESENT, null);
  byId('camComm').set(S, false);
  B.broadcastSetKey('not-the-real-key');
  B.broadcastToggle(B.broadcastAdd('comm-test'));
  bs = opened.filter(x => x.room === 'comm-test').pop();
  bs.h.onStatus('open');
  bs.h.onMessage(JSON.stringify({ t: 'count', n: 1 }));
  await wait(300);
  const released = states(bs).pop();
  assert.ok(released, 'a state went');
  // the comm window's act is registered, and with the switch off it and
  // every other act add nothing at all: stateBody's JSON.stringify(actsInto
  // ({...the hand-written fields})) is the hand-written fields alone
  assert.ok(A.actKeys().includes('cw'), 'registered with the camera\'s part');
  assert.equal(JSON.stringify(A.actsInto({})), '{}', 'no act field with the switch off');
  S.camOn = true;
  D.setDuckHeld(true);
  assert.equal(JSON.stringify(A.actsInto({})), '{}', 'none with the camera on and the duck held either');
  D.setDuckHeld(false);
  // the message's fields are exactly the ones it had before the comm window
  const keys = Object.keys(JSON.parse(released));
  for (const k of keys) assert.ok(A.RESERVED_KEYS.includes(k), 'a field of its own: ' + k);
  assert.equal(released.includes('"cw"'), false);
  // the hand on the duck, with the switch off: no send asked, the same bytes
  const n0 = states(bs).length;
  D.setDuckHeld(true);
  await wait(300);
  assert.equal(states(bs).length, n0, 'the hold alone sends nothing');
  B.broadcastPoke();
  await wait(300);
  assert.equal(states(bs).pop(), released, 'byte for byte with the duck held');
  assert.equal(C.camCommVisible(), true, 'the panel shows, as it always did');
  assert.equal(C.camCommOn(), false);
  D.setDuckHeld(false);
});

test('switch on: armed sends cw 0, the held duck sends cw 1 at once, the release 0', async () => {
  byId('camComm').set(S, true);
  await wait(300);
  let st = JSON.parse(states(bs).pop());
  assert.equal(st.cw, 0, 'armed');
  assert.equal(C.camCommVisible(), false, 'nothing drawn on the laptop either');
  const n0 = states(bs).length;
  D.setDuckHeld(true);
  assert.equal(C.camCommVisible(), true, 'shown on the laptop at once');
  await wait(300);
  assert.equal(states(bs).length, n0 + 1, 'the hold asks for its send');
  assert.equal(JSON.parse(states(bs).pop()).cw, 1);
  D.setDuckHeld(false);
  await wait(300);
  assert.equal(JSON.parse(states(bs).pop()).cw, 0);
  // never in the snapshot it rides beside
  assert.equal('cw' in JSON.parse(states(bs).pop()).snap, false);
});

test('a follower: held duck means shown, release closes, the room ending lets it go', async () => {
  const F = await import('../core/broadcast.js?follower');
  let fs = null;
  F.initBroadcast(
    { intent: { follow: 'comm-test' }, followUrl: r => r, open: (room, role, key, h) => { fs = { h, send() {}, close() {} }; return fs; } },
    { now: () => 1000, isRunning: () => false, setRunning: noop, notify: noop, copy: noop, drawRoom: noop }
  );
  C.setCamRole(C.ROLE_FOLLOW, null);
  const ownComm = S.camComm, ownRec = mem.get('signal.v1.camera');
  // the panel's own tracker, fed as the panel feeds it on every change
  const track = commTracker();
  let now = 10000;
  C.onCamChange(() => commTrack(track, C.camCommVisible(), now));
  const state = extra => JSON.stringify({ t: 'state', run: false, snap: {}, cv: { on: 1, sz: 0.3 }, ...extra });
  // a viewer joining mid-hold: shown, and steady from the first frame
  fs.h.onMessage(state({ cw: 1 }));
  assert.equal(C.camShownOn(), true); assert.equal(C.camCommOn(), true);
  assert.equal(C.camCommVisible(), true, 'held duck: shown');
  assert.equal(commLook(L(), track.vis, now - track.at).moving, false, 'a late joiner sees it open, not opening');
  // the release closes it, over the move
  now = 11000;
  fs.h.onMessage(state({ cw: 0 }));
  assert.equal(C.camCommVisible(), false, 'released: closed');
  assert.equal(track.at, 11000, 'the close starts as it arrives');
  assert.equal(commLook(L(), track.vis, 150).drawn, true, 'still closing');
  assert.equal(commLook(L(), track.vis, COMM_MS).drawn, false, 'gone');
  // pressed again: opens
  now = 12000;
  fs.h.onMessage(state({ cw: 1 }));
  assert.equal(C.camCommVisible(), true);
  assert.equal(track.at, 12000);
  // a broadcaster with the switch off sends no cw: the plain panel, always shown
  fs.h.onMessage(state({}));
  assert.equal(C.camCommOn(), false); assert.equal(C.camCommVisible(), true);
  // the room ending: released
  fs.h.onMessage(state({ cw: 0 }));
  fs.h.onMessage(JSON.stringify({ t: 'end' }));
  assert.equal(C.camCommOn(), false); assert.equal(C.camShownOn(), false);
  await wait(120);
  assert.equal(S.camComm, ownComm, 'its own switch untouched');
  assert.equal(mem.get('signal.v1.camera'), ownRec, 'its own record untouched');
});

test('a viewer joining while armed: shut, no move to see', () => {
  const track = commTracker();
  commTrack(track, true, 100);              // the boot's first look: no state yet
  C.takeCamWire({ on: 1, sz: 0.3 });
  A.actsTake({ cw: 0 });
  commTrack(track, C.camCommVisible(), 200);
  assert.equal(C.camCommVisible(), false);
  // its picture comes later than the move's length: nothing drawn
  assert.equal(commLook(L(), track.vis, 200 + COMM_MS - track.at).drawn, false);
  A.actsRelease();
  C.takeCamWire(null);
});

// ---------- the sender rests while shut ----------
const T = await import('../platform/camera-transport.js');
class FakeSocket { constructor(url) { this.url = url; this.readyState = 0; } send() {} close() { this.readyState = 3; } }
globalThis.WebSocket = FakeSocket;

test('the sender rests while the window is shut, wakes at the press, and never rests with the switch off', async () => {
  const realWarn = console.warn; console.warn = noop;
  try {
    C.setCamRole(C.ROLE_PRESENT, null);
    S.camOn = true;
    byId('camComm').set(S, true);
    T.cameraSend({ getTracks: () => [] }, 'livestream', '');
    await wait(50);
    assert.equal(T.cameraSending(), true);
    assert.equal(T.cameraResting(), true, 'armed: resting from the start');
    D.setDuckHeld(true);
    assert.equal(T.cameraResting(), false, 'awake at the press');
    D.setDuckHeld(false);
    assert.equal(T.cameraResting(), false, 'awake through the viewers\' close');
    await wait(T.REST_AFTER_MS + 100);
    assert.equal(T.cameraResting(), true, 'resting once it has closed everywhere');
    // a press during the rest's wait cancels it
    D.setDuckHeld(true); D.setDuckHeld(false);
    await wait(T.REST_AFTER_MS / 2);
    D.setDuckHeld(true);
    await wait(T.REST_AFTER_MS);
    assert.equal(T.cameraResting(), false);
    D.setDuckHeld(false);
    // the switch off: awake at once, and the duck never rests it
    byId('camComm').set(S, false);
    assert.equal(T.cameraResting(), false);
    D.setDuckHeld(true); D.setDuckHeld(false);
    await wait(T.REST_AFTER_MS + 100);
    assert.equal(T.cameraResting(), false, 'never rests with the switch off');
    T.cameraStopSending();
    S.camOn = false;
  } finally { console.warn = realWarn; }
});

// ---------- Voice on duck only ----------
const LA = await import('../core/live-audio.js');

test('Voice on duck only: off, the voice goes whenever On air sends it; on, only while held and a moment after', () => {
  byId('camVoiceDuck').set(S, false);
  assert.equal(LA.liveVoiceOpen(), true);
  D.setDuckHeld(true); assert.equal(LA.liveVoiceOpen(), true);
  D.setDuckHeld(false); assert.equal(LA.liveVoiceOpen(Date.now() + 5000), true, 'off: always');
  byId('camVoiceDuck').set(S, true);
  assert.equal(LA.liveVoiceOpen(Date.now() + 5000), false, 'on: shut while released');
  D.setDuckHeld(true);
  assert.equal(LA.liveVoiceOpen(Date.now() + 5000), true, 'open while held');
  D.setDuckHeld(false);
  assert.equal(LA.liveVoiceOpen(), true, 'the last word\'s tail');
  assert.equal(LA.liveVoiceOpen(Date.now() + 1000), false, 'then shut');
  byId('camVoiceDuck').set(S, false);
});
