// A slide paused while a seek's new voice is still loading (gpu/slides.js).
// A follower of a broadcast takes the laptop's pause and, on the very next
// frame, lands on the laptop's paused place (core/broadcast.js
// followSlideLand), which is a seek: the voice that was playing joins the
// outgoing stack while a new one loads at that place. That outgoing voice
// used to play on, heard and seen, until the new one had its picture, which
// over a phone's or a laptop's network is seconds: the viewer's slide kept
// going long after the laptop's had stopped. Now a seek's outgoing voice
// stands in for the active one and winds down with its pause on the same
// Fade out. A seek while playing is unchanged. And the play button's live
// hold, which saves nothing, tells its listener (main.js: the broadcast's
// poke), so followers hear of it in one send window, not at the next beacon.
//
//   node --test --experimental-vm-modules tools/slide-pause-seek.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { setPage, presenting, showsSlides, PAGE_PRESENTATION } from '../core/presenting.js';
setPage(PAGE_PRESENTATION);

const source = fs.readFileSync(new URL('../gpu/slides.js', import.meta.url), 'utf8');
const noop = () => {};

// The real Slides layer in a context of its own, with stand-in video
// elements. net.loading: a source given from then on has no picture yet,
// as a seek's voice streaming its file.
async function setup(extra = {}) {
  const S = { layers: { slides: true }, slideFile: 'test.mp4', slideRate: 1,
    slidePlay: true, slideXfade: 0, slidePpIn: 0.2, slidePpOut: 0.2,
    slidePpRamp: false, slideVolume: 1, volume: 1, ...extra };
  const videos = [];
  const net = { loading: false };
  class Video {
    paused = true; ended = false; seeking = false; readyState = 2;
    videoWidth = 320; videoHeight = 180; duration = 120; currentTime = 0;
    playbackRate = 1; defaultPlaybackRate = 1; volume = 1; _src = '';
    get src() { return this._src; }
    set src(v) { this._src = v; if (v && net.loading) this.readyState = 0; }
    addEventListener() {}
    play() { this.paused = false; }
    pause() { this.paused = true; }
    load() {}
    removeAttribute() { this.src = ''; }
  }
  const ctx = vm.createContext({ console,
    GPUShaderStage: { FRAGMENT: 1 }, GPUBufferUsage: { UNIFORM: 1, COPY_DST: 2 },
    document: { createElement() { const el = new Video(); videos.push(el); return el; } },
    navigator: { userActivation: { hasBeenActive: false } },
    window: { addEventListener: noop, removeEventListener: noop } });
  const values = { S, idleHold: noop, idleRelease: noop, idleWake: noop,
    SLIDE_DIR: '/slides/', SLIDE_NONE: 'None', slideVolOf: () => 1, slideVolGain: v => v,
    createGlobalFilter: noop, ensureAudioGraph: noop, getContext: () => null, getOutputBus: () => null,
    showMediaStart: noop, showMediaSrc: () => null,
    // the real answer to "does this screen show slides", as the talk's laptop
    presenting, showsSlides };
  const mod = new vm.SourceTextModule(source, { context: ctx });
  const imports = new Map([...source.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)]
    .map(m => [m[2], m[1].split(',').map(v => v.trim())]));
  await mod.link(spec => new vm.SyntheticModule(imports.get(spec), function () {
    for (const name of imports.get(spec)) this.setExport(name, values[name]);
  }, { context: ctx }));
  await mod.evaluate();
  const device = { createBindGroupLayout: () => ({}), createShaderModule: () => ({}),
    createPipelineLayout: () => ({}), createRenderPipeline: () => ({}), createSampler: () => ({}),
    createBuffer: () => ({}), createBindGroup: () => ({}), importExternalTexture: () => ({}),
    queue: { writeBuffer: noop } };
  const layer = mod.namespace.createSlides(device, 'rgba8unorm');
  let t = 0;
  const run = ms => { for (const end = t + ms; t < end;) { t += 16; layer.update(t); } };
  layer.update(t);
  run(100);   // playing, at full level
  return { S, layer, videos, net, run, api: mod.namespace };
}

test('a follower\'s pause with a seek still loading stops on the Fade out, not when the seek loads', async () => {
  const { videos, net, run, api } = await setup();
  const old = videos[0];
  assert.equal(old.paused, false, 'playing before the pause');
  // the laptop's pause arrives (core/broadcast.js hooks.slideFollow), and
  // the next frame lands on its place: a seek, whose voice is loading
  api.followSlidePlay('test.mp4', false);
  net.loading = true;
  api.seekSlide(0.4);
  const fresh = videos[videos.length - 1];
  assert.notEqual(fresh, old, 'the seek loads a new voice');
  assert.equal(fresh.readyState, 0, 'which has no picture yet');
  run(400);   // twice the Fade out
  assert.equal(old.paused, true, 'the outgoing voice stopped with the pause, though the seek has not loaded');
  assert(old.volume < 0.001, 'and its sound wound down to nothing: ' + old.volume);
  assert.equal(fresh.paused, true, 'the new voice is held too');
  // the seek's picture arrives: it crosses over, held, and the old voice goes
  fresh.readyState = 2;
  run(600);
  assert.equal(old.src, '', 'the outgoing voice emptied once covered');
  assert.equal(fresh.paused, true, 'the slide stays paused at the room\'s place');
});

test('the wind-down rides the Fade out: half way, half the level', async () => {
  const { videos, net, run, api } = await setup({ slidePpOut: 0.5 });
  const old = videos[0];
  api.followSlidePlay('test.mp4', false);
  net.loading = true;
  api.seekSlide(0.4);
  run(250);
  assert(old.volume > 0.2 && old.volume < 0.8, 'mid-ramp, partly down: ' + old.volume);
  assert.equal(old.paused, false, 'still sounding mid-ramp, no cut');
  run(400);
  assert.equal(old.paused, true, 'stopped once the ramp is out');
});

test('a seek while playing still plays the old voice on until the new one has its picture', async () => {
  const { videos, net, run, api } = await setup();
  const old = videos[0];
  net.loading = true;
  api.seekSlide(0.4);
  const fresh = videos[videos.length - 1];
  run(2000);
  assert.equal(old.paused, false, 'the old voice plays on, heard and seen');
  assert(old.volume > 0.99, 'at its level: ' + old.volume);
  fresh.readyState = 2;
  run(600);
  assert.equal(old.src, '', 'then crosses over and goes');
  assert.equal(fresh.paused, false, 'the new voice plays');
});

test('a resume before the seek loads brings the outgoing voice back up', async () => {
  const { videos, net, run, api } = await setup();
  const old = videos[0];
  api.followSlidePlay('test.mp4', false);
  net.loading = true;
  api.seekSlide(0.4);
  run(400);
  assert.equal(old.paused, true);
  api.followSlidePlay('test.mp4', true);
  run(400);
  assert.equal(old.paused, false, 'it stands in for the active voice both ways');
  assert(old.volume > 0.9, 'back at its level: ' + old.volume);
});

test('the play button\'s live hold tells its listener (the broadcast\'s poke)', async () => {
  const { run, api } = await setup();
  let pokes = 0;
  assert.equal(typeof api.onSlideLiveMove, 'function', 'the listener can be set');
  api.onSlideLiveMove(() => pokes++);
  api.toggleSlidePlayLive();
  assert.equal(pokes, 1, 'a pause from the Journey window\'s button');
  assert.equal(api.slidesProgress().r, 0, 'and the sample a send takes then already says paused');
  run(400);
  api.toggleSlidePlayLive();
  assert.equal(pokes, 2, 'and the play');
});
