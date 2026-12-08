// Is this screen presenting (core/presenting.js): the one answer the Slides
// layer, its drawer rows, the show's media and the broadcast all ask for.
// A screen that is not presenting shows no slide, and sends its viewers none.
//
//   node --test tools/presenting.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

// the browser stand-ins tools/follow-mute.test.mjs loads the store with
const noop = () => {};
const any = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : any, apply: () => any, construct: () => any, set: () => true });
const ls = new Map();
globalThis.localStorage ??= { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: () => null, length: 0 };
globalThis.window ??= globalThis; globalThis.addEventListener ??= noop; globalThis.removeEventListener ??= noop; globalThis.dispatchEvent ??= () => true;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: noop });
globalThis.document ??= any; globalThis.requestAnimationFrame ??= noop;
globalThis.location ??= { search: '', hostname: 'localhost', href: 'http://localhost/' };
for (const k of ['AudioContext', 'Worker', 'BroadcastChannel', 'ResizeObserver', 'Image', 'Audio', 'OffscreenCanvas', 'MessageChannel', 'AudioWorkletNode', 'GainNode', 'OscillatorNode', 'MediaStream', 'IntersectionObserver', 'MutationObserver', 'PointerEvent', 'KeyboardEvent', 'CustomEvent', 'FontFace', 'screen', 'visualViewport']) globalThis[k] ??= any;
await import('../core/schema.js');
const mem = new Map();
const { initStore, wireSettings } = await import('../core/store.js');
initStore({ get: k => (mem.has(k) ? mem.get(k) : null), set: (k, v) => mem.set(k, v) });
const { S } = await import('../js/state.js');
const { SLIDES_CONTROLS } = await import('../core/schema-slides.js');
const { setPage, presenting, presentationPage, showsSlides, PAGE_APP, PAGE_PRESENTATION, PAGE_FOLLOWER } = await import('../core/presenting.js');

// the state today's black screen was saved in: the show's last cue
const leftover = () => { S.layers.slides = true; S.slideFile = '210_JVKE - Golden Hour (ft. The Sun) Lyric Video Magnum.mp4'; };
const sent = () => { const w = JSON.parse(JSON.stringify(wireSettings())); return [w.layers.slides, w.v1extra.slidesOn]; };

test('the everyday page with Presentation mode off shows no slide and sends none', () => {
  setPage(PAGE_APP); S.presentationMode = false; leftover();
  assert.equal(presenting(S), false);
  assert.equal(showsSlides(S), false);
  assert.deepEqual(sent(), [false, false]);
  assert.equal(S.layers.slides, true, 'the saved switch is left as it was');
});

test('Presentation mode on brings the slide back, here and for viewers', () => {
  setPage(PAGE_APP); S.presentationMode = true; leftover();
  assert.equal(showsSlides(S), true);
  assert.deepEqual(sent(), [true, true]);
  S.layers.slides = false;
  assert.equal(showsSlides(S), false, 'the layer\'s own switch still decides');
});

test('the ?presentation page presents whatever the switch says', () => {
  setPage(PAGE_PRESENTATION); S.presentationMode = false; leftover();
  assert.equal(presentationPage(), true);
  assert.equal(presenting(S), true);
  assert.equal(showsSlides(S), true);
  assert.deepEqual(sent(), [true, true]);
});

test('a viewer never presents, and shows what its room sends', () => {
  setPage(PAGE_FOLLOWER); S.presentationMode = false; leftover();
  assert.equal(presenting(S), false);
  assert.equal(presentationPage(), false);
  assert.equal(showsSlides(S), true);
  S.layers.slides = false;
  assert.equal(showsSlides(S), false);
});

test('the drawer\'s Slides rows follow the same answer', () => {
  const row = SLIDES_CONTROLS.find(c => c.id === 'lSlides');
  setPage(PAGE_APP); S.presentationMode = false;
  assert.equal(row.visible(S), false);
  S.presentationMode = true;
  assert.equal(row.visible(S), true);
  setPage(PAGE_PRESENTATION); S.presentationMode = false;
  assert.equal(row.visible(S), true);
  setPage(PAGE_APP);
});

test('an unknown kind of page is the everyday page', () => {
  setPage('nonsense'); S.presentationMode = false; leftover();
  assert.equal(showsSlides(S), false);
});
