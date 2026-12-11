// Saved state stays with the page kind that made it (core/presenting.js says
// which kind a page is; core/broadcast.js and core/store.js ask it).
//
// (b) The presentation page's own livestream (broadcastGoLive) is reopened at
//     boot by a presentation page only. Any other page in that browser (the
//     everyday page in a second tab on the talk laptop) leaves it off, so it
//     never becomes a second broadcaster into the audience's room, and never
//     rewrites the record so the presentation page's own reload loses it.
// (a) A follower page (?follow=, ?livestream) writes none of the scene it is
//     only watching into the shared settings records; its machine's own
//     settings (the Render section and the like) still save.
//
// Stand-in sockets and storage, no relay, no browser. The key is made up.
//
//   node --test tools/page-state.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

// the browser stand-ins (as tools/broadcast-livestream.test.mjs). Node 25 has
// a localStorage of its own that a ??= loses to, so this one is put in place.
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
// the module's standing timers must not hold the test open
const realInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms) => { const t = realInterval(fn, ms); if (t && t.unref) t.unref(); return t; };

await import('../core/schema.js');
const { initStore, save, flush, load } = await import('../core/store.js');
const disk = new Map();
initStore({ get: k => (disk.has(k) ? disk.get(k) : null), set: (k, v) => disk.set(k, v) });
const { S } = await import('../js/state.js');
const { setPage, PAGE_APP, PAGE_PRESENTATION, PAGE_FOLLOWER } = await import('../core/presenting.js');

const KEY = 'not-the-real-key';
const REC = 'signal.broadcast.v1', STORE = 'openfocus.v1', EXTRA = 'signal.v1.extra';
const record = () => JSON.parse(disk.get(REC) || 'null');
const liveIn = rec => rec && rec.sessions.find(s => s.room === 'livestream');

// One page load of core/broadcast.js: a fresh copy of the module (its own
// sessions), the shared store and page kind, and sockets that only record.
let loads = 0;
async function pageLoad(kind, room) {
  setPage(kind, room);
  const B = await import('../core/broadcast.js?load' + (++loads));
  const opened = [];
  B.initBroadcast(
    { intent: null, followUrl: r => '?follow=' + r,
      open: (room, role, key, h) => { const s = { room, role, key, h, send: noop, close() { this.closed = true; } }; opened.push(s); return s; } },
    { now: () => 1000, isRunning: () => false, setRunning: noop, notify: noop, copy: noop, drawRoom: noop }
  );
  const socks = room => opened.filter(s => s.room === room && s.role === 'broadcast');
  return { B, opened, socks, open: room => socks(room).filter(s => !s.closed) };
}

test('(b) the presentation page goes live and its session is kept', async () => {
  const p = await pageLoad(PAGE_PRESENTATION);
  assert.equal(p.B.broadcastGoLive('livestream', KEY), true);
  assert.equal(p.open('livestream').length, 1, 'on air');
  flush();
  assert.equal(liveIn(record()).active, true, 'the record keeps it on, for this page\'s own reload');
  assert.equal(record().key, KEY);
});

test('(b) an everyday tab in the same browser does not become a second broadcaster', async () => {
  const app = await pageLoad(PAGE_APP);
  assert.equal(app.socks('livestream').length, 0, 'no socket to the audience\'s room');
  assert.equal(app.socks('live').length, 0, 'nor to meditatewiththesun.com\'s echo room');
  const i = Array.from({ length: app.B.broadcastCount() }, (_, j) => app.B.broadcastName(j)).indexOf('Livestream');
  assert.ok(i >= 0, 'the session is still listed');
  assert.equal(app.B.broadcastActive(i), false, 'and shown off on this page');
  // this page saving its own list (a session added) leaves the record's
  // livestream as the presentation page left it
  app.B.broadcastAdd('lab demo');
  flush();
  assert.equal(liveIn(record()).active, true, 'still on in the record');
});

test('(b) the presentation page reloading comes straight back on air', async () => {
  const p = await pageLoad(PAGE_PRESENTATION);
  const now = p.open('livestream');
  assert.equal(now.length, 1, 'reopened at boot, before the login has even answered');
  assert.equal(now[0].key, KEY, 'with the saved key');
  // the login then lands: the same key leaves it as it is
  assert.equal(p.B.broadcastGoLive('livestream', KEY), true);
  assert.equal(p.socks('livestream').length, 1, 'no second socket');
  // a changed key reconnects it with the new one (rekeyAll)
  assert.equal(p.B.broadcastGoLive('livestream', 'another-made-up-key'), true);
  const after = p.open('livestream');
  assert.equal(after.length, 1, 'one socket on air');
  assert.equal(after[0].key, 'another-made-up-key');
  flush();
  assert.equal(liveIn(record()).active, true);
  p.B.broadcastGoLive('livestream', KEY);
  flush();
});

test('(b) a rehearsal\'s livestream room is the presentation page\'s too', async () => {
  const p = await pageLoad(PAGE_PRESENTATION);
  p.B.broadcastGoLive('livestream-rehearsal', KEY);
  flush();
  const app = await pageLoad(PAGE_APP);
  assert.equal(app.socks('livestream-rehearsal').length, 0);
  assert.equal(app.socks('livestream').length, 0);
});

// A rehearsal (?presentation=rehearsal) streams to its own room,
// "livestream-rehearsal" (TALKS.md), and its MWTS twin goes to
// "live-rehearsal". It must never reopen the real show's saved livestream,
// nor echo into "live", the room meditatewiththesun.com/?event=live (every
// event's QR) follows: people may be sitting on either link.
test('(b) a rehearsal page opens its own room only, and holds the real one', async () => {
  // the real show's laptop went live in this browser, and so did a rehearsal
  const show = await pageLoad(PAGE_PRESENTATION);
  show.B.broadcastGoLive('livestream', KEY);
  show.B.broadcastGoLive('livestream-rehearsal', KEY);
  flush();
  assert.equal(liveIn(record()).active, true);
  // the rehearsal page loads, and at boot, before its login answers:
  const r = await pageLoad(PAGE_PRESENTATION, 'rehearsal');
  assert.equal(r.socks('livestream').length, 0, 'no socket to the real audience room');
  assert.equal(r.socks('live').length, 0, 'no echo into the room meditatewiththesun.com/?event=live follows');
  assert.equal(r.open('livestream-rehearsal').length, 1, 'its own room back on air with the saved key');
  assert.equal(r.open('live-rehearsal').length, 1, 'its MWTS twin in a rehearsal room of its own');
  // the login lands
  assert.equal(r.B.broadcastGoLive('livestream-rehearsal', KEY), true);
  assert.equal(r.socks('livestream').length, 0, 'still none after the login');
  assert.equal(r.socks('live').length, 0);
  const names = Array.from({ length: r.B.broadcastCount() }, (_, j) => r.B.broadcastName(j));
  assert.equal(r.B.broadcastActive(names.indexOf('Livestream')), false, 'the real session shown off here');
  flush();
  assert.equal(liveIn(record()).active, true, 'and left on in the record, for the real page');
  // the real page reloading mid-talk comes straight back on air, and holds
  // the rehearsal's room in turn
  const back = await pageLoad(PAGE_PRESENTATION, 'show');
  assert.equal(back.open('livestream').length, 1, 'the show back on air at boot');
  assert.equal(back.open('livestream')[0].key, KEY);
  assert.equal(back.open('live').length, 1, 'its echo where meditatewiththesun.com listens');
  assert.equal(back.socks('livestream-rehearsal').length, 0, 'the rehearsal\'s room left alone');
  assert.equal(back.socks('live-rehearsal').length, 0);
});

test('(b) a follower tab opens no session at all', async () => {
  setPage(PAGE_FOLLOWER);
  const F = await import('../core/broadcast.js?follower');
  const opened = [];
  F.initBroadcast({ intent: { follow: 'livestream' }, followUrl: r => r,
                    open: (room, role, key, h) => { opened.push({ room, role }); return { send: noop, close: noop }; } },
                  { now: () => 1000, isRunning: () => false, setRunning: noop, notify: noop, copy: noop, drawRoom: noop });
  assert.deepEqual(opened.map(o => o.role), ['follow']);
});

test('(b) a session of the user\'s own still comes back on the everyday page', async () => {
  const app = await pageLoad(PAGE_APP);
  app.B.broadcastSetKey(KEY);
  const names = () => Array.from({ length: app.B.broadcastCount() }, (_, j) => app.B.broadcastName(j));
  if (names().indexOf('lab demo') < 0) app.B.broadcastAdd('lab demo');
  app.B.broadcastToggle(names().indexOf('lab demo'));
  flush();
  const again = await pageLoad(PAGE_APP);
  assert.equal(again.open('lab-demo').length, 1, 'a demo survives its broadcaster\'s refresh, as before');
  assert.equal(again.socks('livestream').length, 0);
});

// ---------- (a) the follower's writes ----------

const read = k => JSON.parse(disk.get(k) || 'null');
const without = (o, keys) => { const c = Object.assign({}, o); for (const k of keys) delete c[k]; return c; };

test('(a) a follower page writes none of the scene it is watching', () => {
  // the everyday page's own scene, saved
  setPage(PAGE_APP);
  S.freq = 7; S.sunTier = 'auto';
  save(); flush();
  const shared = read(STORE), extra = disk.get(EXTRA);
  assert.equal(shared.freq, 7);
  // then the browser follows a room, whose scene lands here
  setPage(PAGE_FOLLOWER);
  S.freq = 11;
  save(); flush();
  assert.equal(read(STORE).freq, 7, 'the everyday scene is left as it was');
  assert.equal(disk.get(EXTRA), extra, 'the layers\' record untouched');
  // a machine setting moved on the follower still saves, and only it
  S.sunTier = 'hd';
  save(); flush();
  const now = read(STORE);
  assert.equal(now.sunTier, 'hd', 'the follower\'s own Sun quality is kept');
  assert.deepEqual(without(now, ['sunTier', '_v1w']), without(shared, ['sunTier', '_v1w']), 'nothing else moved');
  assert.equal(disk.get(EXTRA), extra);
});

test('(a) the everyday page writes its whole scene, as before', () => {
  setPage(PAGE_APP);
  S.freq = 9; S.sunTier = 'sd';
  save(); flush();
  assert.equal(read(STORE).freq, 9);
  assert.equal(read(STORE).sunTier, 'sd');
});

test('(a) a follower in a browser with nothing saved writes its machine settings alone, and they load', () => {
  disk.delete(STORE); disk.delete(EXTRA);
  setPage(PAGE_FOLLOWER);
  S.freq = 13; S.sunTier = 'max';
  save(); flush();
  const rec = read(STORE);
  assert.equal(rec.sunTier, 'max');
  assert.equal(rec.freq, undefined, 'no scene field');
  assert.equal(disk.has(EXTRA), false);
  // the everyday page opening on it: its machine setting, every scene field at its default
  setPage(PAGE_APP);
  S.sunTier = 'auto';
  assert.doesNotThrow(() => load());
  assert.equal(S.sunTier, 'max');
});
