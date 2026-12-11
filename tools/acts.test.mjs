// The live-act registry (core/acts.js), checked without a browser:
//
//   - With no act registered, the broadcaster's state message is exactly
//     the hand-written fields, in their order (actsInto hands the object
//     back untouched), and an act that sends nothing adds nothing: the same
//     bytes. A registered act's field is appended after them and nothing
//     else in the message moves.
//   - changed() sends the new value in the next send window; a late joiner
//     (the first watcher arriving, the relay's kept copy) gets every act's
//     current value in the first state it receives.
//   - A follower hands each state's field to the act's take (undefined when
//     none was sent, or a malformed one), and the room ending or the link
//     dying calls release.
//   - A scene's act (defineScene's `act`, registered by gpu/scene-host.js
//     under the scene's id) rides the same way, and its value never enters
//     the saved records, a snapshot (a preset), the snapshot on the wire or
//     a Journey step's control list.
//   - defineAct refuses a key the state message already uses, a key taken
//     twice, and a definition without wire or take.
//
// Stand-in sockets and storage, no relay, no browser. The key is made up.
//
//   node --test tools/acts.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

// the browser stand-ins (as tools/page-state.test.mjs)
const noop = () => {};
const any = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : any, apply: () => any, construct: () => any, set: () => true });
const ls = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true,
  value: { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: () => null, length: 0 } });
globalThis.window ??= globalThis; globalThis.addEventListener ??= noop; globalThis.removeEventListener ??= noop; globalThis.dispatchEvent ??= () => true;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: noop });
globalThis.document ??= any; globalThis.requestAnimationFrame ??= noop;
globalThis.location ??= { search: '', hostname: 'localhost', href: 'http://localhost/' };
for (const k of ['AudioContext', 'Worker', 'BroadcastChannel', 'ResizeObserver', 'Image', 'Audio', 'OffscreenCanvas', 'MessageChannel', 'AudioWorkletNode', 'GainNode', 'OscillatorNode', 'MediaStream', 'IntersectionObserver', 'MutationObserver', 'PointerEvent', 'KeyboardEvent', 'CustomEvent', 'FontFace', 'screen', 'visualViewport']) globalThis[k] ??= any;
const realInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms) => { const t = realInterval(fn, ms); if (t && t.unref) t.unref(); return t; };

// A scene with an act, defined before anything reads the registry (as
// scenes/index.js is imported ahead of core/schema.js's body). Its live
// value sits on S under a key that is not in its state.
const scenes = await import('../core/scenes.js');
const sceneTakes = [];
scenes.defineScene({
  id: 'fakeact', label: 'Fake act', slot: 'over',
  state: { fakeactOn: false, fakeactLevel: 0.5 },
  act: {
    of: S => (S.fakeactHeld ? 1 : undefined),
    take: (S, x) => { sceneTakes.push(x); S.fakeactHeld = x === 1; },
    release: S => { sceneTakes.push('released'); S.fakeactHeld = false; }
  },
  load: () => Promise.reject(new Error('never loaded in a test'))
});

await import('../core/schema.js');
const store = await import('../core/store.js');
const disk = new Map();
store.initStore({ get: k => (disk.has(k) ? disk.get(k) : null), set: (k, v) => disk.set(k, v) });
store.load();
const { S } = await import('../js/state.js');
const acts = await import('../core/acts.js');
const presets = await import('../core/presets.js');

const KEY = 'not-the-real-key';
const wait = ms => new Promise(r => setTimeout(r, ms));
// the state message's hand-written fields, in the order stateBody writes
// them, then the session's tail (stateFor)
const HAND = ['t', 'run', 'snap', 'at', 'glide', 'wk', 'tw', 'ns', 'sp', 'cv', 'dk', 'gt', 'fm', 'dr', 'ev', 'un'];

// The broadcaster: a copy of the module whose sockets record what they send.
const opened = [];
const B = await import('../core/broadcast.js?acts-bc');
B.initBroadcast(
  { intent: null, followUrl: r => '?follow=' + r,
    open: (room, role, key, h) => { const s = { room, role, key, h, sent: [], send(d) { this.sent.push(d); }, close() { this.closed = true; } }; opened.push(s); return s; } },
  { now: () => 1000, isRunning: () => false, setRunning: noop, notify: noop, copy: noop, drawRoom: noop }
);
B.broadcastGoLive('livestream', KEY);
const sock = opened.find(s => s.room === 'livestream');
sock.h.onStatus('open');
sock.h.onMessage(JSON.stringify({ t: 'count', n: 1 }));
const states = () => sock.sent.filter(d => typeof d === 'string' && d.startsWith('{"t":"state"'));
const last = () => states()[states().length - 1];

test('no act registered: the state message is the hand-written fields alone', () => {
  assert.deepEqual(acts.actKeys(), []);
  const o = { t: 'state', a: 1 };
  assert.equal(acts.actsInto(o), o, 'the same object back');
  assert.deepEqual(Object.keys(o), ['t', 'a'], 'untouched');
  const msg = last();
  assert.ok(msg, 'a state went out on the first watcher');
  const keys = Object.keys(JSON.parse(msg));
  assert.deepEqual(keys, HAND.filter(k => keys.includes(k)), 'only the hand-written fields, in their order');
});

let val;
const takes = [];
let handle = null, released = 0;

test('an act that sends nothing adds nothing; one that sends is appended, byte for byte otherwise', async () => {
  const before = last();
  handle = acts.defineAct({ key: 'cs', wire: () => val, take: x => takes.push(x), release: () => released++ });
  assert.ok(handle);
  // nothing to send: the next state is the same bytes
  const n = states().length;
  handle.changed();
  await wait(320);
  assert.equal(states().length, n + 1, 'changed() sent a fresh state');
  assert.equal(last(), before, 'byte for byte');
  // the act moves: sent in the next window, and only its field is new
  val = [1, 0.5];
  handle.changed();
  await wait(320);
  const after = last();
  const tail = ',"ev":0}';
  assert.ok(before.endsWith(tail));
  assert.equal(after, before.slice(0, -tail.length) + ',"cs":[1,0.5]' + tail, 'appended after the hand-written fields, nothing else moved');
});

test('a malformed value or a throwing wire is left out, never the message', async () => {
  val = 'x'.repeat(acts.VALUE_MAX + 1);
  handle.changed();
  await wait(320);
  assert.equal(JSON.parse(last()).cs, undefined, 'too long: left out');
  val = () => 1;
  handle.changed();
  await wait(320);
  assert.equal(JSON.parse(last()).cs, undefined, 'not JSON: left out');
  const bad = acts.defineAct({ key: 'boom', wire: () => { throw new Error('a scene mistake'); }, take: noop });
  val = 2;
  handle.changed();
  await wait(320);
  const m = JSON.parse(last());
  assert.equal(m.cs, 2, 'the other act still goes');
  assert.equal('boom' in m, false);
  assert.ok(bad, 'registered, and harmless');
});

test('a late joiner gets every act\'s current value in its first state', async () => {
  val = 1;
  // a second room nobody watches yet: the change is skipped there (stale)
  B.broadcastGoLive('livestream-late', KEY);
  const late = opened.find(s => s.room === 'livestream-late');
  late.h.onStatus('open');
  handle.changed();
  await wait(320);
  const n = late.sent.length;
  // the first watcher arrives: the state it is handed carries the act
  late.h.onMessage(JSON.stringify({ t: 'count', n: 1 }));
  const first = late.sent.slice(n).find(d => typeof d === 'string' && d.startsWith('{"t":"state"'));
  assert.ok(first, 'a state on arrival');
  assert.equal(JSON.parse(first).cs, 1);
});

test('defineAct refuses a state field, a key taken twice, and a definition without wire or take', () => {
  for (const k of HAND) assert.equal(acts.defineAct({ key: k, wire: noop, take: noop }), null, k);
  assert.equal(acts.defineAct({ key: 'cs', wire: noop, take: noop }), null, 'twice');
  assert.equal(acts.defineAct({ key: 'nowire', take: noop }), null);
  assert.equal(acts.defineAct({ key: 'notake', wire: noop }), null);
  assert.equal(acts.defineAct({ key: 'bad key', wire: noop, take: noop }), null);
  assert.ok(acts.actProblems().length >= HAND.length + 4);
});

// A follower: its own copy of the module, playing the relay at it.
async function follower(name) {
  const F = { sock: null };
  const M = await import('../core/broadcast.js?' + name);
  M.initBroadcast(
    { intent: { follow: 'livestream' }, followUrl: r => r, open: (room, role, key, h) => { F.sock = { h, send() {}, close() {} }; return F.sock; } },
    { now: () => 1000, isRunning: () => false, setRunning: noop, notify: noop, copy: noop, drawRoom: noop, duck: noop }
  );
  F.state = extra => F.sock.h.onMessage(JSON.stringify(Object.assign({ t: 'state', run: false, snap: {} }, extra)));
  return F;
}

test('a follower takes each state\'s act, none sent as undefined, and releases with the room', async () => {
  const F = await follower('acts-fol');
  takes.length = 0; released = 0;
  F.state({ cs: [0.3, 2] });
  assert.deepEqual(takes.pop(), [0.3, 2], 'taken');
  F.state({});
  assert.equal(takes.length, 1); assert.equal(takes.pop(), undefined, 'none sent: undefined, let go');
  F.state({ cs: 'y'.repeat(acts.VALUE_MAX + 1) });
  assert.equal(takes.pop(), undefined, 'malformed: undefined');
  F.sock.h.onMessage('{"t":"end"}');
  assert.equal(released, 1, 'the room ended: released');
  // the link given up releases too
  const G = await follower('acts-fol-dead');
  G.state({ cs: 1 });
  G.sock.h.onStatus('dead');
  assert.equal(released, 2, 'the link dead: released');
});

test('a scene\'s act rides the state under its id, and is saved nowhere', async () => {
  const { createSceneHost } = await import('../gpu/scene-host.js');
  const sc = scenes.sceneById('fakeact');
  assert.ok(sc && sc.act, 'the definition kept its act');
  createSceneHost(sc, { device: null, format: '', platform: null, text: null, S, build: 'test', wake: noop });
  assert.ok(acts.actKeys().includes('fakeact'), 'registered under the scene\'s id');
  // the broadcaster's operator holds it: no save, just the scene's acted()
  S.fakeactHeld = true;
  const n = states().length;
  scenes.sceneCtx.acted();
  await wait(320);
  assert.equal(states().length, n + 1, 'acted() sent it, with no save');
  assert.equal(JSON.parse(last()).fakeact, 1, 'sent beside the snapshot');
  // never saved, in no snapshot or preset, not in the wire's snapshot, no step's control
  store.save(); store.flush();
  for (const [k, v] of disk) assert.equal(String(v).includes('fakeactHeld'), false, 'record ' + k);
  assert.equal(JSON.stringify(store.snapshot()).includes('fakeactHeld'), false, 'snapshot (a preset)');
  assert.equal(JSON.stringify(JSON.parse(last()).snap).includes('fakeactHeld'), false, 'the wire\'s snapshot');
  assert.equal(presets.REPLAY_CONTROLS.some(c => c.id === 'fakeact' || c.id === 'fakeactHeld'), false, 'no replayed control, so no Journey step');
  // a follower takes it into S, and lets go with the room
  S.fakeactHeld = false;
  const F = await follower('acts-scene-fol');
  F.state({ fakeact: 1 });
  assert.equal(S.fakeactHeld, true, 'taken');
  F.state({});
  assert.equal(S.fakeactHeld, false, 'none sent: let go');
  F.state({ fakeact: 1 });
  F.sock.h.onMessage('{"t":"end"}');
  assert.equal(sceneTakes[sceneTakes.length - 1], 'released');
  assert.equal(S.fakeactHeld, false);
});

test('defineScene refuses a malformed act', () => {
  const r = scenes.defineScene({ id: 'badact', act: { of: 1 }, load: noop });
  assert.equal(r, null);
  assert.ok(scenes.sceneProblems().some(p => p.includes('badact')));
});
