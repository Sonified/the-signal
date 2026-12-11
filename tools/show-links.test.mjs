// The talk's addresses under Presentation mode (core/broadcast.js showLinks,
// platform/broadcast-socket.js makeShowUrls, drawn by ui/screens/drawer.js
// showLinkRows): none while the show's login is not in, the four with the
// right addresses once it is, a rehearsal's naming its own rooms, no key or
// password in any of them, a tap copying and saying so, and none on a
// viewer's page. The password used here is a made-up stand-in.
//
//   node --test tools/show-links.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// the stand-ins for a browser (as tools/presentation-gate.test.mjs), on the
// live site's address
const noop = () => {};
const any = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : any, apply: () => any, construct: () => any, set: () => true });
const ls = new Map();
globalThis.localStorage ??= { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: () => null, length: 0 };
globalThis.window ??= globalThis; globalThis.addEventListener ??= noop; globalThis.removeEventListener ??= noop; globalThis.dispatchEvent ??= () => true;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: noop });
globalThis.document ??= any; globalThis.requestAnimationFrame ??= noop;
const LIVE = { search: '', origin: 'https://presence.now.audio', host: 'presence.now.audio', hostname: 'presence.now.audio', pathname: '/', href: 'https://presence.now.audio/' };
globalThis.location = LIVE;
for (const k of ['AudioContext', 'Worker', 'BroadcastChannel', 'ResizeObserver', 'Image', 'Audio', 'OffscreenCanvas', 'MessageChannel', 'AudioWorkletNode', 'GainNode', 'OscillatorNode', 'MediaStream', 'IntersectionObserver', 'MutationObserver', 'PointerEvent', 'KeyboardEvent', 'CustomEvent', 'FontFace', 'screen', 'visualViewport']) globalThis[k] ??= any;
const realInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms) => { const t = realInterval(fn, ms); if (t && t.unref) t.unref(); return t; };

await import('../core/schema.js');
const { CONTROLS } = await import('../core/schema.js');
const { initStore } = await import('../core/store.js');
const mem = new Map();
initStore({ get: k => (mem.has(k) ? mem.get(k) : null), set: (k, v) => mem.set(k, v) });
const { setPresentAuth } = await import('../core/presentation.js');
const { setPage, PAGE_APP, PAGE_PRESENTATION, PAGE_FOLLOWER } = await import('../core/presenting.js');
const { makeShowUrls } = await import('../platform/broadcast-socket.js');
const B = await import('../core/broadcast.js');

const FAKE = 'not-the-real-password';
let held = '';
setPresentAuth({ loggedIn: () => !!held, login: () => Promise.resolve('no') });

const copied = [], notes = [];
B.initBroadcast(
  { intent: null, followUrl: r => '?follow=' + r, showUrls: makeShowUrls,
    open: (room, role, key, h) => ({ send() {}, close() {} }) },
  { now: () => 0, isRunning: () => false, setRunning: noop, notify: m => notes.push(m), copy: t => copied.push(t), drawRoom: noop }
);
B.broadcastSetKey(FAKE);

const urls = () => B.showLinks().map(l => l.label + ' ' + l.url);
const SHOW = [
  'Laptop https://presence.now.audio/presentation',
  'iPad https://presence.now.audio/controller',
  'Viewers https://presence.now.audio/?livestream',
  'Phones https://meditatewiththesun.com/?event=live'
];

test('locked: no address rows at all', () => {
  setPage(PAGE_APP);
  held = '';
  assert.equal(B.showLinks(), null);
  setPage(PAGE_PRESENTATION, 'show');
  assert.equal(B.showLinks(), null, 'not on the presentation page either');
});

test('unlocked: the four, with the right addresses', () => {
  held = FAKE;
  setPage(PAGE_APP);
  assert.deepEqual(urls(), SHOW, 'the everyday page in Presentation mode');
  setPage(PAGE_PRESENTATION, 'show');
  assert.deepEqual(urls(), SHOW, 'the show\'s presentation page');
  assert.deepEqual(B.showLinks().map(l => l.text), [
    'presence.now.audio/presentation', 'presence.now.audio/controller',
    'presence.now.audio/?livestream', 'meditatewiththesun.com/?event=live'
  ], 'shown without the scheme');
  assert.equal(B.showLinks(), B.showLinks(), 'built once, read every frame');
});

test('a rehearsal lists its own rooms', () => {
  held = FAKE;
  setPage(PAGE_PRESENTATION, 'rehearsal');
  assert.deepEqual(urls(), [
    'Laptop https://presence.now.audio/?presentation=rehearsal',
    'iPad https://presence.now.audio/controller?room=rehearsal',
    'Viewers https://presence.now.audio/?livestream=livestream-rehearsal',
    'Phones https://meditatewiththesun.com/?event=live-rehearsal'
  ]);
});

test('on localhost: the file forms the local server serves', () => {
  globalThis.location = { search: '', origin: 'http://localhost:8000', host: 'localhost:8000', hostname: 'localhost', pathname: '/', href: 'http://localhost:8000/' };
  try {
    assert.deepEqual(makeShowUrls('show', 'livestream', 'live'), [
      'http://localhost:8000/?presentation', 'http://localhost:8000/controller.html',
      'http://localhost:8000/?livestream', 'https://meditatewiththesun.com/?event=live'
    ]);
  } finally { globalThis.location = LIVE; }
});

test('no address carries a key or a password', () => {
  held = FAKE;
  for (const [kind, room] of [[PAGE_APP], [PAGE_PRESENTATION, 'show'], [PAGE_PRESENTATION, 'rehearsal']]) {
    setPage(kind, room);
    for (const l of B.showLinks()) {
      assert.ok(!l.url.includes(FAKE), l.url);
      assert.doesNotMatch(l.url, /[?&](key|pw|password)=/i, l.url);
    }
  }
});

test('a tap copies the address and says so', () => {
  held = FAKE;
  setPage(PAGE_PRESENTATION, 'show');
  B.showLinkCopy(1);
  assert.equal(copied.pop(), 'https://presence.now.audio/controller');
  assert.equal(notes.pop(), 'Link copied: presence.now.audio/controller');
  held = '';
  B.showLinkCopy(1);
  assert.equal(copied.length, 0, 'locked: nothing to copy');
});

test('not settings: never saved, never a control', () => {
  held = FAKE;
  setPage(PAGE_PRESENTATION, 'show');
  B.showLinks(); B.showLinkCopy(0);
  const stored = JSON.stringify([...mem.values()]);
  assert.doesNotMatch(stored, /meditatewiththesun|\/controller|\?livestream/, 'nothing of them in the store');
  assert.ok(!CONTROLS.some(c => /showLink/i.test(c.id)), 'no schema control');
});

test('a viewer\'s page gets none', async () => {
  held = FAKE;
  setPage(PAGE_FOLLOWER);
  assert.equal(B.showLinks(), null, 'a follower page');
  // and a tab that follows a room, whatever the page says
  setPage(PAGE_APP);
  const F = await import('../core/broadcast.js?follower');
  F.initBroadcast(
    { intent: { follow: 'livestream' }, followUrl: r => r, showUrls: makeShowUrls, open: () => ({ send() {}, close() {} }) },
    { now: () => 0, isRunning: () => false, setRunning: noop, notify: noop, copy: noop, drawRoom: noop }
  );
  assert.equal(F.showLinks(), null, 'a ?follow= / ?livestream tab');
});

test('the drawer draws nothing while there are none', () => {
  const src = fs.readFileSync(new URL('../ui/screens/drawer.js', import.meta.url), 'utf8');
  assert.match(src, /const links = showLinks\(\);\s*if \(!links\) return;/);
  assert.match(src, /if \(grp\.sec === 'settings'\) showLinkRows\(ui\);/);
});
