// The drawer's Links section (core/broadcast.js showLinks and sandboxLinks,
// platform/broadcast-socket.js makeShowUrls and makePageUrl, drawn by
// ui/screens/drawer.js drawLinks): none while the show's login is not in,
// the four with the right addresses once it is, a rehearsal's naming its own
// rooms, the five sandbox pages on the page's own origin, no key or password
// in any of them, a row's click opening a tab and its chip's copying and
// saying so, and none on a viewer's page. The password used here is a
// made-up stand-in.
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
const { makeShowUrls, makePageUrl } = await import('../platform/broadcast-socket.js');
const B = await import('../core/broadcast.js');

const FAKE = 'not-the-real-password';
let held = '';
setPresentAuth({ loggedIn: () => !!held, login: () => Promise.resolve('no') });

const copied = [], notes = [], opened = [];
B.initBroadcast(
  { intent: null, followUrl: r => '?follow=' + r, showUrls: makeShowUrls, pageUrl: makePageUrl,
    open: (room, role, key, h) => ({ send() {}, close() {} }) },
  { now: () => 0, isRunning: () => false, setRunning: noop, notify: m => notes.push(m), copy: t => copied.push(t),
    open: u => opened.push(u), drawRoom: noop }
);
B.broadcastSetKey(FAKE);

const urls = () => B.showLinks().map(l => l.label + ' ' + l.url);
const SHOW = [
  'Laptop https://presence.now.audio/presentation',
  'Controller https://presence.now.audio/controller',
  'Follower page https://presence.now.audio/?livestream',
  'Phones https://meditatewiththesun.com/?event=live'
];
const SANDBOX = [
  'World https://presence.now.audio/playground/world.html',
  'People https://presence.now.audio/playground/people.html',
  'Toss https://presence.now.audio/playground/toss.html',
  'Worries https://presence.now.audio/playground/worries.html',
  'Downloads https://presence.now.audio/playground/downloads.html'
];

test('locked: no address rows at all', () => {
  setPage(PAGE_APP);
  held = '';
  assert.equal(B.showLinks(), null);
  setPage(PAGE_PRESENTATION, 'show');
  assert.equal(B.showLinks(), null, 'not on the presentation page either');
  assert.equal(B.sandboxLinks(), null, 'no sandbox either');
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
    'Controller https://presence.now.audio/controller?room=rehearsal',
    'Follower page https://presence.now.audio/?livestream=livestream-rehearsal',
    'Phones https://meditatewiththesun.com/?event=live-rehearsal'
  ]);
});

test('unlocked: the five sandbox pages, on the page\'s own origin', () => {
  held = FAKE;
  setPage(PAGE_APP);
  assert.deepEqual(B.sandboxLinks().map(l => l.label + ' ' + l.url), SANDBOX);
  assert.equal(B.sandboxLinks()[0].text, 'presence.now.audio/playground/world.html', 'shown without the scheme');
  assert.equal(B.sandboxLinks(), B.sandboxLinks(), 'built once, read every frame');
  assert.equal(makePageUrl('/playground/toss.html'), 'https://presence.now.audio/playground/toss.html');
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

test('copy copies the address and says so; open opens it', () => {
  held = FAKE;
  setPage(PAGE_PRESENTATION, 'show');
  B.showLinkCopy(1);
  assert.equal(copied.pop(), 'https://presence.now.audio/controller');
  assert.equal(notes.pop(), 'Link copied: presence.now.audio/controller');
  B.showLinkOpen(2);
  assert.equal(opened.pop(), 'https://presence.now.audio/?livestream');
  B.sandboxLinkCopy(3);
  assert.equal(copied.pop(), 'https://presence.now.audio/playground/worries.html');
  assert.equal(notes.pop(), 'Link copied: presence.now.audio/playground/worries.html');
  B.sandboxLinkOpen(4);
  assert.equal(opened.pop(), 'https://presence.now.audio/playground/downloads.html');
  held = '';
  B.showLinkCopy(1); B.showLinkOpen(1); B.sandboxLinkCopy(0); B.sandboxLinkOpen(0);
  assert.equal(copied.length + opened.length, 0, 'locked: nothing to copy or open');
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

// The drawer's section on the real toolkit (ui/imgui.js), with a text stub
// that remembers where each string was drawn, as tools/journey-sim.test.mjs
// drives a drawer row.
const { createUI } = await import('../ui/imgui.js');
const { drawLinks } = await import('../ui/screens/drawer.js');
const drawn = [];
const textStub = new Proxy({
  measure: str => String(str).length * 6,
  lineMetrics: (size, lm) => { lm.ascent = 9; lm.descent = 3; },
  draw: (dl, str, x, y) => { drawn.push({ str: String(str), x, y }); }
}, { get: (t, k) => k in t ? t[k] : () => {} });
const dlStub = new Proxy({ _clip: new Float32Array([0, 0, 800, 2000]), _clipDepth: 1, culled: () => false }, { get: (t, k) => k in t ? t[k] : () => {} });
const UI = createUI(textStub);
UI.groupInitialOpen = () => true;
let ut = 0;
const frame = (events) => { ut += 16; drawn.length = 0; UI.copyHeld = false; UI.openHeld = null; UI.begin(events, ut, 16, 400, 2000, dlStub); UI.setCursor(0, 0, 360); drawLinks(UI); UI.end(); };
const ptr = (type, x, y) => ({ type, x, y, pointerId: 1, pointerType: 'mouse', button: 0, shift: false, meta: false, ctrl: false, alt: false });
const settle = () => { for (let k = 0; k < 90; k++) frame([]); };
const at = str => { frame([]); const d = drawn.find(e => e.str === str); return d ? { x: d.x, y: d.y - 4 } : null; };
// the Link chips' labels, centred on each chip, in the order drawn
const chips = () => { frame([]); return drawn.filter(e => e.str === 'Link').map(e => ({ x: e.x, y: e.y - 6 })); };

test('the section: a row click opens its tab, a chip click copies and never opens', () => {
  held = FAKE;
  setPage(PAGE_PRESENTATION, 'show');
  copied.length = 0; opened.length = 0;
  settle();
  assert.ok(at('Links'), 'the section header');
  assert.ok(at('Sandbox'), 'the Sandbox fold');
  assert.equal(at('World'), null, 'the fold starts shut');
  assert.deepEqual(['Laptop', 'Controller', 'Follower page', 'Phones'].map(n => !!at(n)), [true, true, true, true]);
  const c = at('Controller');
  frame([ptr('down', c.x + 2, c.y)]);
  assert.equal(UI.openHeld, 'https://presence.now.audio/controller', 'a held row arms the page with its address');
  assert.equal(UI.copyHeld, false, 'and not the clipboard');
  frame([ptr('up', c.x + 2, c.y)]);
  assert.deepEqual(opened, ['https://presence.now.audio/controller'], 'the row click opens it');
  assert.equal(copied.length, 0, 'and copies nothing');
  const k = chips()[1];
  frame([ptr('down', k.x, k.y)]);
  assert.equal(UI.copyHeld, true, 'a held chip arms the clipboard');
  assert.equal(UI.openHeld, null, 'and never the tab');
  frame([ptr('up', k.x, k.y)]);
  assert.deepEqual(copied, ['https://presence.now.audio/controller'], 'the chip click copies it');
  assert.equal(notes.pop(), 'Link copied: presence.now.audio/controller');
  assert.equal(opened.length, 1, 'and opens nothing');
  // open the Sandbox fold, then its rows act the same way
  const sb = at('Sandbox');
  frame([ptr('down', sb.x + 2, sb.y)]); frame([ptr('up', sb.x + 2, sb.y)]);
  settle();
  const wd = at('World');
  assert.ok(wd, 'open, the sandbox rows show');
  assert.deepEqual(['World', 'People', 'Toss', 'Worries', 'Downloads'].map(n => !!at(n)), [true, true, true, true, true]);
  frame([ptr('down', wd.x + 2, wd.y)]); frame([ptr('up', wd.x + 2, wd.y)]);
  assert.equal(opened.pop(), 'https://presence.now.audio/playground/world.html');
  const k0 = chips()[0];
  frame([ptr('down', k0.x, k0.y)]); frame([ptr('up', k0.x, k0.y)]);
  assert.equal(copied.pop(), 'https://presence.now.audio/playground/world.html');
  assert.deepEqual(opened, ['https://presence.now.audio/controller'], 'the sandbox chip opens nothing');
});

test('the section: locked, nothing drawn and no space taken', () => {
  held = '';
  setPage(PAGE_APP);
  frame([]);
  assert.equal(drawn.length, 0, 'no header, no rows');
  assert.equal(UI.cursorY, 0, 'no space');
  held = FAKE;
  setPage(PAGE_FOLLOWER);
  frame([]);
  assert.equal(drawn.length, 0, 'none on a viewer\'s page');
});

test('the drawer draws nothing while there are none', () => {
  const src = fs.readFileSync(new URL('../ui/screens/drawer.js', import.meta.url), 'utf8');
  assert.match(src, /const links = showLinks\(\);\s*if \(!links\) return;/);
  assert.match(src, /if \(grp\.sec === 'settings'\) drawLinks\(ui\);/);
  assert.doesNotMatch(src, /showLinkRows/, 'the rows are gone from Your settings');
});
