// js/strobe-am.js keeps one strobe-signal node per context: the native
// families tap a native AudioWorkletNode, a Heart family a Heart processor
// made on its own context, and every node hears every post of the formula.
// Run: node --test tools/heart-tests/strobe-am.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './c2-harness.mjs';
import { FakeAudioBuffer } from './fake-audio.mjs';

// Just enough page for js/audio.js and its imports to load in node.
globalThis.window ??= globalThis;
globalThis.document ??= { getElementById: () => null, querySelector: () => null, addEventListener() {} };
// The app's tickers (js/ticker.js every) run until the page closes. Unref'd,
// they let this process end once its test has.
{
  const setIntervalNative = globalThis.setInterval;
  globalThis.setInterval = (...args) => { const h = setIntervalNative(...args); h?.unref?.(); return h; };
}

// The native context is the app's own, the one js/audio.js builds its graph
// on (getContext): that is the context the native families tap. Any other
// native context is a guest with a clock of its own (Live Sound's input
// context), which loads the worklet module itself and is handed a stand-in
// oscillator until it has; a bare object here would be taken for one.
class FakeParam {
  constructor(v = 1) { Object.assign(this, { value: v, minValue: -3.4e38, maxValue: 3.4e38 }); }
  cancelScheduledValues() { return this; }
  setValueAtTime(v) { this.value = v; return this; }
  linearRampToValueAtTime(v) { this.value = v; return this; }
  setTargetAtTime(v) { this.value = v; return this; }
}
class FakeNode {
  constructor(ctx) { Object.assign(this, { context: ctx, wires: new Set() }); }
  connect(to) { this.wires.add(to); return to; }
  disconnect(to) { if (to) this.wires.delete(to); else this.wires.clear(); }
}
globalThis.AudioBuffer ??= FakeAudioBuffer;
globalThis.AudioContext = class {
  constructor() {
    Object.assign(this, { currentTime: 1, sampleRate: 48000, state: 'running' });
    this.destination = new FakeNode(this);
    this.audioWorklet = { addModule: async () => {} };
  }
  addEventListener() {}
  resume() { return Promise.resolve(); }
  createGain() { const n = new FakeNode(this); n.gain = new FakeParam(1); return n; }
  createConvolver() { const n = new FakeNode(this); n.buffer = null; return n; }
  // the app's global Lowpass and Highpass on the way out (core/global-filter.js)
  createBiquadFilter() {
    const n = new FakeNode(this);
    for (const p of ['frequency', 'Q', 'detune', 'gain']) n[p] = new FakeParam(0);
    return n;
  }
  createBuffer(c, l, sr) { return new FakeAudioBuffer({ numberOfChannels: c, length: l, sampleRate: sr }); }
};
// A native AudioWorkletNode that notes what it is made, told and wired to.
// The graph makes others (the engine, the rooms); `made` is the signal nodes.
const made = [];
globalThis.AudioWorkletNode = class extends FakeNode {
  constructor(ctx, name, opts) {
    super(ctx);
    Object.assign(this, { name, opts, posts: [] });
    const ps = {};
    this.parameters = { get: n => (ps[n] ??= new FakeParam(0)) };
    this.port = { postMessage: m => this.posts.push({ ...m }), onmessage: null };
    if (name === 'strobe-signal') made.push(this);
  }
};

const h = await load();
const { S } = await import('../../js/state.js');
const audio = await import('../../js/audio.js');
await audio.ensureAudioGraph();
const nativeCtx = audio.getContext();
const { strobeTap, untapStrobe } = await import('../../js/strobe-am.js');
const { signal, signalNow, retimeSignal, publishSignal } = await import('../../core/signal.js');

test('one node per context, native and Heart, and every one hears the formula', () => {
  const { engine, clock, ctx } = h.rig({ stages: 2, homes: { music: 1 } });
  clock.addEventListener = () => {};   // the native clock a Heart context forwards to
  const music = ctx.island('music');
  const nIn = nativeCtx.createGain(), nIn2 = nativeCtx.createGain(), hIn = music.createGain();
  h.take(engine);
  assert.equal(S.workletReady, true, 'the graph is built, its worklet module loaded');

  const a = strobeTap(nativeCtx, nIn), b = strobeTap(nativeCtx, nIn2);
  assert.equal(made.length, 1, 'one native node for the native context');
  assert.equal(made[0].name, 'strobe-signal');
  assert.equal(a.src, made[0]);
  assert.equal(b.src, made[0]);
  assert.ok(made[0].wires.has(nIn) && made[0].wires.has(nIn2));

  const c = strobeTap(music, hIn);
  assert.equal(made.length, 1, 'the Heart family is not handed a native node');
  assert.ok(c.src instanceof h.HeartProcessor, 'a Heart processor, made on the family\'s context');
  const sent = h.take(engine);
  const node = c.src._id;
  assert.ok(sent.some(r => r.op === 'create' && r.node === node && r.stage === 1), 'made in the stage it feeds');
  assert.ok(sent.some(r => r.op === 'connect' && r.node === node && r.target === hIn._id), 'wired into the stage');

  // The formula is published only when it has changed (core/signal.js gen),
  // and the engine's own node had it told once already as the graph was
  // built. So the strobe moves to a new rate, as the strobe core moves it.
  const posted = made[0].posts.length;
  retimeSignal(signal, signalNow(), 12);
  publishSignal();
  assert.equal(made[0].posts.length, posted + 1, 'the native node hears the post');
  assert.ok(h.take(engine).some(r => r.op === 'message' && r.node === node), 'and so does the Heart one');

  untapStrobe(c);
  assert.ok(h.take(engine).some(r => r.node === node && r.op.startsWith('disconnect')), 'the Heart tap lets go');
  untapStrobe(a); untapStrobe(b);
  assert.ok(!made[0].wires.size, 'the native taps let go');
});
