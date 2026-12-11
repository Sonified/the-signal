// The engine: device, canvas context, the frame graph, and the one
// requestAnimationFrame loop v1 is allowed to have. Everything else (scene,
// UI renderer, blur, toolkit) registers itself here and gets called back in
// the order laid out in ARCHITECTURE.md's Frame graph section. This file is
// the one place outside platform allowed to touch navigator (navigator.gpu
// specifically), because the device belongs to the GPU layer, not the page.

import { wakeGap } from '../core/wake.js';
import { S } from '../js/state.js';
import { createEnergyProbe } from './energy-probe.js';
import { presentationPage } from '../core/presenting.js';

// The timer's frame while the talk's laptop is out of sight: 30 a second,
// enough for a cue's video to start and a fade to run smoothly.
const HIDDEN_FRAME_MS = 1000 / 30;
let loggedAdapter = false;

// The blur capture's refresh ceiling. Glass shows a heavily blurred image of
// the field, and at this blur a capture ten times a second is
// indistinguishable from forty, while each one is six passes starting from a
// full-resolution read.
let ALWAYS_BLIT = false;
try { ALWAYS_BLIT = (typeof localStorage !== 'undefined') && localStorage.getItem('signal.v1.alwaysblit') === '1'; } catch (e) { /* worker or blocked storage: stays false */ }
const CAPTURE_INTERVAL_MS = 100;

// GPU timing (perf mode only): timestamp pairs for the scene (or direct)
// pass, the blur chain, and the final pass, read back every so often.
const TS_COUNT = 6;
const TS_SAMPLE_FRAMES = 30;

// opts.perf: turn on GPU pass timing when the adapter offers timestamp
// queries. Off, nothing below adds a single call to the frame.
//
// The timestamp-query feature itself is requested whenever the adapter
// offers it, perf mode or not, so the frame profiler (profileBegin below)
// can time passes in an ordinary session. Having the feature enabled costs
// nothing; only the timestampWrites on a pass do, and those are attached
// only while perf mode or the profiler is on.
// A wedged GPU process (it happens after a burst of device errors) leaves
// requestAdapter and requestDevice pending forever, and a promise that never
// settles is a page that stays black forever. Every await on the way to a
// device gets a deadline instead; missing it reads as "no engine", which
// main.js turns into a message a person can act on rather than a black page.
const GPU_REQUEST_TIMEOUT_MS = 10000;
function withDeadline(promise, ms) {
  return Promise.race([promise, new Promise(res => setTimeout(() => res(undefined), ms))]);
}

export async function createEngine(platform, opts) {
  const perfOn = !!(opts && opts.perf);
  if (!navigator.gpu) return null;

  let adapter = null;
  try {
    adapter = await withDeadline(navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }), GPU_REQUEST_TIMEOUT_MS);
  } catch {
    adapter = null;
  }
  if (adapter === undefined) {
    console.warn('[engine] adapter request timed out; the GPU process may need a browser restart');
    adapter = null;
  }
  if (!adapter) return null;

  // Adapter facts, kept for the profiler's report as well as logged once.
  const adapterInfo = { vendor: '', architecture: '', device: '', description: '', isFallbackAdapter: false };
  try {
    const info = adapter.info || (adapter.requestAdapterInfo ? await adapter.requestAdapterInfo() : null);
    if (info) {
      adapterInfo.vendor = info.vendor || '';
      adapterInfo.architecture = info.architecture || '';
      adapterInfo.device = info.device || '';
      adapterInfo.description = info.description || '';
      adapterInfo.isFallbackAdapter = !!(info.isFallbackAdapter || adapter.isFallbackAdapter);
      if (!loggedAdapter) {
        loggedAdapter = true;
        console.log('[engine] adapter:', adapterInfo.vendor, adapterInfo.architecture, adapterInfo.description);
      }
    }
  } catch {
    // Adapter info is diagnostic only; a browser that refuses to hand it
    // over is not a reason to fail startup.
  }

  let device = null;
  let hasTimestamps = false;
  if (adapter.features && adapter.features.has('timestamp-query')) {
    try {
      device = await withDeadline(adapter.requestDevice({ requiredFeatures: ['timestamp-query'] }), GPU_REQUEST_TIMEOUT_MS);
      hasTimestamps = !!device;
    } catch {
      device = null;
    }
  }
  if (!device) {
    try {
      device = await withDeadline(adapter.requestDevice(), GPU_REQUEST_TIMEOUT_MS);
    } catch {
      device = null;
    }
  }
  if (!device) {
    console.warn('[engine] no device within the deadline');
    return null;
  }

  const context = platform.canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });

  // What the profiler's report says about the GPU. Built once, here.
  const LIMITS_OF_INTEREST = ['maxTextureDimension2D', 'maxBufferSize', 'maxStorageBufferBindingSize',
    'maxComputeWorkgroupStorageSize', 'maxComputeInvocationsPerWorkgroup', 'maxColorAttachmentBytesPerSample',
    'maxBindGroups', 'maxSampledTexturesPerShaderStage'];
  const gpuInfo = {
    adapter: adapterInfo,
    adapterFeatures: adapter.features ? Array.from(adapter.features).sort() : [],
    deviceFeatures: device.features ? Array.from(device.features).sort() : [],
    limits: {},
    preferredCanvasFormat: format,
    timestampQuery: hasTimestamps
  };
  for (const k of LIMITS_OF_INTEREST) if (device.limits && k in device.limits) gpuInfo.limits[k] = device.limits[k];

  // Validation and out-of-memory errors nothing caught, passed to whoever
  // asked (the profiler, while it records).
  const gpuErrorCbs = [];
  device.addEventListener('uncapturederror', e => {
    const msg = e && e.error && e.error.message ? e.error.message : String(e && e.error);
    for (let i = 0; i < gpuErrorCbs.length; i++) gpuErrorCbs[i](msg);
  });

  // ---------- fullscreen blit ----------
  // sceneTex holds the whole strobing composition at full resolution. The
  // final pass blits it into the swap-chain texture with a fullscreen
  // triangle that reads it by exact pixel coordinate, which needs no sampler
  // and no vertex buffer: three vertices generated from vertex_index cover
  // the viewport, and @builtin(position) in the fragment stage already gives
  // device-pixel coordinates that line up one to one with sceneTex.
  const blitModule = device.createShaderModule({
    label: 'engine.blit',
    code: `
      struct VOut { @builtin(position) pos: vec4f };

      @vertex
      fn vs(@builtin(vertex_index) i: u32) -> VOut {
        var out: VOut;
        let x = f32((i << 1u) & 2u) * 2.0 - 1.0;
        let y = f32(i & 2u) * 2.0 - 1.0;
        out.pos = vec4f(x, y, 0.0, 1.0);
        return out;
      }

      @group(0) @binding(0) var sceneTex: texture_2d<f32>;

      @fragment
      fn fs(in: VOut) -> @location(0) vec4f {
        return textureLoad(sceneTex, vec2i(in.pos.xy), 0);
      }
    `
  });
  const blitPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module: blitModule, entryPoint: 'vs' },
    fragment: { module: blitModule, entryPoint: 'fs', targets: [{ format }] },
    primitive: { topology: 'triangle-list' }
  });

  // The energy profile's GPU readings (gpu/energy-probe.js): idle until
  // main.js sets engine.energySink.
  const energyProbe = createEnergyProbe(device, () => platform.now(), () => engine.energySink);

  // ---------- the screen gate ----------
  // The show's master brightness (S.screenGate, 0..1, the iPad's GATE fader,
  // platform/presentation-receiver.js): one fullscreen triangle drawn after everything
  // the room sees and before the operator's UI, multiplying what is already
  // there by the blend constant, so at 0 the experience is black and the
  // drawer and windows still show. It draws nothing at 1. The brush is the
  // one layer it spares: while the gate is down the brush (every hand's
  // strokes, the hall's and this screen's) leaves its place under the edge
  // and draws just after the gate, at full brightness over the dimmed room. The fader's words
  // arrive in bunches over the network, so the gate glides to its target
  // (a 60 ms one-pole) instead of stepping, and keeps the loop awake (busy)
  // until it lands.
  const gateModule = device.createShaderModule({
    label: 'engine.gate',
    code: `
      @vertex
      fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        let x = f32((i << 1u) & 2u) * 2.0 - 1.0;
        let y = f32(i & 2u) * 2.0 - 1.0;
        return vec4f(x, y, 0.0, 1.0);
      }

      @fragment
      fn fs() -> @location(0) vec4f { return vec4f(0.0); }
    `
  });
  const gatePipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module: gateModule, entryPoint: 'vs' },
    fragment: {
      module: gateModule, entryPoint: 'fs',
      targets: [{
        format,
        blend: {
          color: { srcFactor: 'zero', dstFactor: 'constant', operation: 'add' },
          alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' }
        }
      }]
    },
    primitive: { topology: 'triangle-list' }
  });
  const gateColor = { r: 1, g: 1, b: 1, a: 1 };
  let gate = 1;
  function gateTarget() {
    const want = Math.max(0, Math.min(1, +S.screenGate));
    return isFinite(want) ? want : 1;
  }
  function stepGate() {
    const target = gateTarget();
    const k = 1 - Math.exp(-frameDt / 0.06);
    gate += (target - gate) * k;
    if (Math.abs(target - gate) < 0.002) gate = target;
  }
  function drawGate(pass) {
    if (gate >= 1) return;
    gateColor.r = gateColor.g = gateColor.b = gate;
    pass.setPipeline(gatePipeline);
    pass.setBlendConstant(gateColor);
    pass.draw(3);
  }

  let sceneTex = null, sceneTexView = null, blitBindGroup = null;
  let pixelWidth = 0, pixelHeight = 0;

  function createSceneTexture(pw, ph) {
    if (sceneTex) sceneTex.destroy();
    sceneTex = device.createTexture({
      size: { width: pw, height: ph },
      format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    });
    sceneTexView = sceneTex.createView();
    scenePassDesc.colorAttachments[0].view = sceneTexView;
    energyProbe.resize(pw, ph, sceneTexView);
    blitBindGroup = device.createBindGroup({
      layout: blitPipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: sceneTexView }]
    });
  }

  // Render pass descriptors are built once and reused; only the .view fields
  // change from frame to frame (or on resize), so a frame that never resizes
  // never allocates one of these. directPassDesc is the one-pass route, the
  // scene and every UI list straight into the swap-chain texture, taken on
  // every frame that is not taking a blur capture.
  const scenePassDesc = {
    colorAttachments: [{
      view: null,
      clearValue: { r: 0, g: 0, b: 0, a: 1 },
      loadOp: 'clear',
      storeOp: 'store'
    }]
  };
  const finalPassDesc = {
    colorAttachments: [{
      view: null,
      clearValue: { r: 0, g: 0, b: 0, a: 1 },
      loadOp: 'clear',
      storeOp: 'store'
    }]
  };
  const directPassDesc = {
    colorAttachments: [{
      view: null,
      clearValue: { r: 0, g: 0, b: 0, a: 1 },
      loadOp: 'clear',
      storeOp: 'store'
    }]
  };
  // queue.submit takes an array; this one is reused so the call never builds
  // a fresh one-element array per frame.
  const submitList = [null];

  // ---------- GPU timing, perf mode only ----------
  // Every pass writes its timestamps every frame (writing costs next to
  // nothing); every TS_SAMPLE_FRAMES frames one frame also resolves them into
  // a buffer and copies that to a mappable one, which is read back whenever
  // the GPU gets to it. Nothing waits on the map: a frame that comes due while
  // the last read is still pending just skips its turn.
  const gpu = {
    supported: hasTimestamps,
    samples: 0,
    sceneMs: 0, sceneMax: 0,       // scene pass, or the whole direct pass
    directMs: 0, directMax: 0, directSamples: 0,
    blurMs: 0, blurMax: 0, blurSamples: 0,
    finalMs: 0, finalMax: 0
  };
  gpu.supported = perfOn && hasTimestamps;
  let querySet = null, resolveBuf = null, readBuf = null;
  let perfMainTW = undefined, perfFinalTW = undefined;
  let tsFrames = 0, tsPending = false, tsWasDirect = false, tsWasCapture = false;
  if (perfOn && hasTimestamps) {
    try {
      querySet = device.createQuerySet({ type: 'timestamp', count: TS_COUNT });
      resolveBuf = device.createBuffer({ size: TS_COUNT * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
      readBuf = device.createBuffer({ size: TS_COUNT * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      perfMainTW = { querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 };
      perfFinalTW = { querySet, beginningOfPassWriteIndex: 4, endOfPassWriteIndex: 5 };
      scenePassDesc.timestampWrites = perfMainTW;
      directPassDesc.timestampWrites = perfMainTW;
      finalPassDesc.timestampWrites = perfFinalTW;
    } catch {
      querySet = null;
      gpu.supported = false;
    }
  }
  function spanMs(ts, a, b) {
    const d = Number(ts[b] - ts[a]) / 1e6;
    return d >= 0 && d < 1000 ? d : -1;
  }
  // A light running average, so the diagnostics line settles on a typical
  // figure rather than whichever frame happened to be sampled last.
  function ease(prev, v, n) { return n <= 1 ? v : prev + (v - prev) * 0.2; }
  // The map callbacks are made once, not per read, and read which route the
  // sampled frame took from tsWasDirect / tsWasCapture, which cannot change
  // while tsPending holds off the next sample.
  function onTimestampsMapped() {
    const wasDirect = tsWasDirect, wasCapture = tsWasCapture;
    const ts = new BigUint64Array(readBuf.getMappedRange());
    gpu.samples++;
    const first = spanMs(ts, 0, 1);
    if (first >= 0) {
      if (wasDirect) {
        gpu.directSamples++;
        gpu.directMs = ease(gpu.directMs, first, gpu.directSamples);
        if (first > gpu.directMax) gpu.directMax = first;
      } else {
        gpu.sceneMs = ease(gpu.sceneMs, first, gpu.samples - gpu.directSamples);
        if (first > gpu.sceneMax) gpu.sceneMax = first;
        const fin = spanMs(ts, 4, 5);
        if (fin >= 0) {
          gpu.finalMs = ease(gpu.finalMs, fin, gpu.samples - gpu.directSamples);
          if (fin > gpu.finalMax) gpu.finalMax = fin;
        }
      }
    }
    if (wasCapture) {
      const b = spanMs(ts, 2, 3);
      if (b >= 0) {
        gpu.blurSamples++;
        gpu.blurMs = ease(gpu.blurMs, b, gpu.blurSamples);
        if (b > gpu.blurMax) gpu.blurMax = b;
      }
    }
    readBuf.unmap();
    tsPending = false;
  }
  function onTimestampsFailed() { tsPending = false; }
  function readTimestamps() {
    readBuf.mapAsync(GPUMapMode.READ).then(onTimestampsMapped, onTimestampsFailed);
  }

  // ---------- frame profiler (core/profiler.js), only while it records ----------
  // Two rings of preallocated slots, so a recording frame never builds a
  // descriptor, a buffer or a callback. Each GPU-timed frame takes a slot of
  // PROF_TS_PER timestamps (main pass, final pass, blur chain, particle
  // compute, a begin and an end each), resolves them into its own 256-byte
  // stretch of one resolve buffer (resolveQuerySet offsets must be multiples
  // of 256), copies that into the slot's own mappable buffer and maps it
  // after the submit. A slot whose map has not come back yet is skipped,
  // so a GPU running behind drops timing samples, never frames. The second
  // ring stamps each submit and waits on queue.onSubmittedWorkDone(); its
  // resolution time, measured on this thread, is when the main thread
  // learned the GPU had finished that frame. The promises those two calls
  // return are the profiler's only per-frame garbage, and only while it
  // records. Nothing here runs at all otherwise.
  const PROF_TS_RING = 8, PROF_TS_PER = 8, PROF_DONE_RING = 16;
  let prof = null;           // the profiler's sink while recording
  let profSink = null;       // the same, kept after it stops, for late results
  let profQS = null, profResolve = null, profReady = false;
  let profTsNext = 0, profDoneNext = 0;
  const profRead = [], profTsCb = [], profTsFail = [], profDoneCb = [], profDoneFail = [];
  const profMainTW = [], profFinalTW = [], profBlurA = [], profBlurB = [], profCompTW = [];
  const profTsBusy = new Uint8Array(PROF_TS_RING), profTsMask = new Uint8Array(PROF_TS_RING);
  const profTsFrame = new Int32Array(PROF_TS_RING), profTsGen = new Int32Array(PROF_TS_RING);
  const profDoneBusy = new Uint8Array(PROF_DONE_RING);
  const profDoneFrame = new Int32Array(PROF_DONE_RING), profDoneGen = new Int32Array(PROF_DONE_RING);
  const profDoneT = new Float64Array(PROF_DONE_RING);

  function makeProfTsCb(k) {
    return function () {
      const buf = profRead[k];
      const ts = new BigUint64Array(buf.getMappedRange(0, PROF_TS_PER * 8));
      const m = profTsMask[k];
      const main = spanMs(ts, 0, 1);
      const fin = m & 1 ? spanMs(ts, 2, 3) : -1;
      const bl = m & 2 ? spanMs(ts, 4, 5) : -1;
      const comp = m & 4 ? spanMs(ts, 6, 7) : -1;
      buf.unmap();
      profTsBusy[k] = 0;
      if (profSink) profSink.gpuPasses(profTsGen[k], profTsFrame[k], main, fin, bl, comp);
    };
  }
  function makeProfTsFail(k) { return function () { profTsBusy[k] = 0; }; }
  function makeProfDoneCb(k) {
    return function () {
      profDoneBusy[k] = 0;
      if (profSink) profSink.gpuDone(profDoneGen[k], profDoneFrame[k], platform.now() - profDoneT[k]);
    };
  }
  function makeProfDoneFail(k) { return function () { profDoneBusy[k] = 0; }; }
  function profSetup() {
    if (profReady) return;
    profReady = true;
    for (let k = 0; k < PROF_DONE_RING; k++) {
      profDoneCb.push(makeProfDoneCb(k));
      profDoneFail.push(makeProfDoneFail(k));
    }
    if (!hasTimestamps) return;
    try {
      profQS = device.createQuerySet({ type: 'timestamp', count: PROF_TS_RING * PROF_TS_PER });
      profResolve = device.createBuffer({ size: PROF_TS_RING * 256, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
      for (let k = 0; k < PROF_TS_RING; k++) {
        const b = k * PROF_TS_PER;
        profRead.push(device.createBuffer({ size: PROF_TS_PER * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
        profMainTW.push({ querySet: profQS, beginningOfPassWriteIndex: b, endOfPassWriteIndex: b + 1 });
        profFinalTW.push({ querySet: profQS, beginningOfPassWriteIndex: b + 2, endOfPassWriteIndex: b + 3 });
        profBlurA.push({ querySet: profQS, beginningOfPassWriteIndex: b + 4 });
        profBlurB.push({ querySet: profQS, endOfPassWriteIndex: b + 5 });
        profCompTW.push({ querySet: profQS, beginningOfPassWriteIndex: b + 6, endOfPassWriteIndex: b + 7 });
        profTsCb.push(makeProfTsCb(k));
        profTsFail.push(makeProfTsFail(k));
      }
    } catch {
      profQS = null;
    }
  }
  // sink: { n, gen, gpuDone(gen, frame, ms), gpuPasses(gen, frame, mainMs, finalMs, blurMs, computeMs) }
  // n is the index of the frame being built, read at render time. Returns
  // whether GPU pass timing is available.
  function profileBegin(sink) {
    profSetup();
    prof = sink; profSink = sink;
    return !!profQS;
  }
  function profileEnd() {
    if (!prof) return;
    prof = null;
    scenePassDesc.timestampWrites = perfMainTW;
    directPassDesc.timestampWrites = perfMainTW;
    finalPassDesc.timestampWrites = perfFinalTW;
    if (blur && blur.overrideTimestamps) blur.overrideTimestamps(false, undefined, undefined);
    if (particles && particles.setTimestampWrites) particles.setTimestampWrites(undefined);
  }

  let scene = null, uiRenderer = null, blur = null, flowers = null, sun = null, slides = null, sunQr = null, stars = null, heartbeat = null, kaleido = null, particles = null, fireworks = null, confetti = null, brush = null, wordCloud = null, wordSmoke = null;
  // Registered scenes (core/scenes.js, each through its host,
  // gpu/scene-host.js): every one in sceneLayers, and again by slot. 'under'
  // draws with the strobing layers, over the confetti and under the brush
  // and the edge; 'over' draws above the slides and the QR, under the word
  // and the UI. Arrays walked by index, so a frame allocates nothing.
  const sceneLayers = [], underScenes = [], overScenes = [];
  let deviceLost = false;
  const lostCbs = [];

  // Capture bookkeeping. captureValid goes false whenever the blur chain's
  // textures are rebuilt (their contents are then undefined); captureStale
  // goes true whenever the caller says the scene may have changed, and stays
  // true until a capture actually lands, so a change made while throttled is
  // still picked up by a trailing capture rather than lost.
  let captureValid = false, captureStale = true, lastCaptureT = -1e9;
  let frameT = 0, frameDt = 0;

  const engine = {
    device, format, sceneFormat: format,
    dpr: platform.dpr, width: platform.width, height: platform.height,
    pixelWidth: 0, pixelHeight: 0,
    // What the last render() did, for the perf counters in main.js.
    lastDirect: false, lastCapture: false,
    // Frames encoded so far, for the idle diagnostic (main.js).
    frames: 0,
    // The still frame (start, below): sleep() stops asking for frames,
    // wake() asks again and says whether it was asleep.
    sleep() {}, wake() { return false; }, busy,
    gpu, gpuInfo,
    // The energy profile's sink (main.js, core/energy.js): { gpuDone, light }.
    energySink: null,
    // The energy test's faster sampling (core/energy-test.js).
    energyFast: on => energyProbe.setFast(on),
    start, render, registerScene, registerFlowers, registerSun, registerSlides, registerSunQr, registerStars, registerHeartbeat, registerKaleido, registerParticles, registerFireworks, registerConfetti, registerBrush, registerWordCloud, registerWordSmoke, registerLayer, registerUI, onDeviceLost,
    onGpuError: fn => { gpuErrorCbs.push(fn); },
    profileBegin, profileEnd
  };

  function handleResize(cssW, cssH, dpr) {
    engine.width = cssW; engine.height = cssH; engine.dpr = dpr;
    pixelWidth = Math.max(1, platform.canvas.width);
    pixelHeight = Math.max(1, platform.canvas.height);
    engine.pixelWidth = pixelWidth; engine.pixelHeight = pixelHeight;
    createSceneTexture(pixelWidth, pixelHeight);
    if (scene && scene.resize) scene.resize(pixelWidth, pixelHeight, dpr);
    if (flowers && flowers.resize) flowers.resize(pixelWidth, pixelHeight, dpr);
    if (sun) sun.resize(pixelWidth, pixelHeight, dpr);
    if (slides) slides.resize(pixelWidth, pixelHeight);
    if (sunQr) sunQr.resize(pixelWidth, pixelHeight);
    if (stars) stars.resize(pixelWidth, pixelHeight, dpr);
    if (kaleido && kaleido.resize) kaleido.resize(pixelWidth, pixelHeight, dpr);
    if (particles && particles.resize) particles.resize(pixelWidth, pixelHeight, dpr);
    if (fireworks) fireworks.resize(pixelWidth, pixelHeight, dpr);
    if (confetti) confetti.resize(pixelWidth, pixelHeight, dpr);
    if (brush) brush.resize(pixelWidth, pixelHeight, dpr);
    if (wordCloud) wordCloud.resize(pixelWidth, pixelHeight, dpr);
    if (wordSmoke) wordSmoke.resize(pixelWidth, pixelHeight, dpr);
    for (let i = 0; i < sceneLayers.length; i++) sceneLayers[i].resize(pixelWidth, pixelHeight, dpr);
    if (uiRenderer && uiRenderer.resize) uiRenderer.resize(pixelWidth, pixelHeight, dpr);
    if (blur && blur.resize) blur.resize(pixelWidth, pixelHeight, dpr);
    captureValid = false; captureStale = true;
  }

  function registerScene(s) {
    scene = s;
    if (pixelWidth && scene.resize) scene.resize(pixelWidth, pixelHeight, engine.dpr);
  }
  // The flower layer (gpu/flowers.js) draws inside the scene pass between
  // the scene's two halves: over the field and rings, under the edge.
  function registerFlowers(f) {
    flowers = f;
    if (pixelWidth && flowers.resize) flowers.resize(pixelWidth, pixelHeight, engine.dpr);
  }
  // The Sun layer (gpu/sun.js) draws just before the kaleidoscope, so the
  // motif kaleidoscope can sit over it. Its own fold's chamber and its
  // feedback image are encoded before the scene pass (sun.encode below).
  function registerSun(s) {
    sun = s;
    if (pixelWidth) sun.resize(pixelWidth, pixelHeight, engine.dpr);
  }
  // The show's Slides (gpu/slides.js): a fullscreen video drawn over the
  // whole scene, straight after drawScene in either route, so every layer is
  // under it and the overlay words and the UI are still drawn over it.
  function registerSlides(s) {
    slides = s;
    if (pixelWidth) slides.resize(pixelWidth, pixelHeight);
  }
  // The show's QR code (gpu/sun-qr.js, the Sun section's Sun QR and Size): a
  // PNG over everything, drawn straight after the Slides in either route, so it
  // sits over the sun and over a slide video alike.
  function registerSunQr(q) {
    sunQr = q;
    if (pixelWidth) sunQr.resize(pixelWidth, pixelHeight);
  }
  // The star field (gpu/stars.js) draws straight after the sun, screened
  // over it as meditatewiththesun.com's sky is, so it sits behind the sun
  // and under everything drawn later. It has no pass of its own.
  function registerStars(s) {
    stars = s;
    if (pixelWidth) stars.resize(pixelWidth, pixelHeight, engine.dpr);
  }
  // The Heartbeat layer (gpu/heartbeat.js): a flat wash of light drawn
  // straight after the field, so every other layer sits over it. It has no
  // pass of its own and no size to follow.
  function registerHeartbeat(h) {
    heartbeat = h;
  }
  // The kaleidoscope layer (gpu/kaleido.js) sits in the same gap, over
  // the flowers and under the edge. Its fold reads an offscreen object
  // chamber, which it fills in a small pass of its own before the scene pass
  // (encodeChamber in render below).
  function registerKaleido(k) {
    kaleido = k;
    if (pixelWidth && kaleido.resize) kaleido.resize(pixelWidth, pixelHeight, engine.dpr);
  }
  // The particle generator (gpu/particles.js) draws over the kaleidoscope
  // and under the edge. Its simulation (a compute pass) and, when folded, its
  // chamber are encoded before the scene pass (particles.encode below).
  function registerParticles(p) {
    particles = p;
    if (pixelWidth && particles.resize) particles.resize(pixelWidth, pixelHeight, engine.dpr);
  }
  // The fireworks (gpu/fireworks.js) draw over the particles and under
  // the edge. They have no pass of their own: one instanced draw, placed from
  // each show's age.
  function registerFireworks(f) {
    fireworks = f;
    if (pixelWidth) fireworks.resize(pixelWidth, pixelHeight, engine.dpr);
  }
  // The confetti (gpu/confetti.js) draws over the fireworks and under the
  // edge: opaque paper laid over the light beneath it, one instanced draw.
  function registerConfetti(c) {
    confetti = c;
    if (pixelWidth) confetti.resize(pixelWidth, pixelHeight, engine.dpr);
  }
  // The brush (gpu/brush.js) draws over the confetti and under the edge:
  // the hand's marks, from the feedback image it fills before the scene
  // pass (brush.encode below).
  function registerBrush(b) {
    brush = b;
    if (pixelWidth) brush.resize(pixelWidth, pixelHeight, engine.dpr);
  }
  // The word cloud (gpu/word-cloud.js) draws straight after the word, in
  // whichever pass the word is in; its seed dispatch, on the frame a word
  // first clouds, is encoded before either route.
  function registerWordCloud(m) {
    wordCloud = m;
    if (pixelWidth) wordCloud.resize(pixelWidth, pixelHeight, engine.dpr);
  }
  // The word smoke (gpu/word-smoke.js): the recorded-dissolution word
  // transition. Its offscreen preparation is encoded before the passes; its
  // playback draws where the word draws.
  function registerWordSmoke(m) {
    wordSmoke = m;
    if (pixelWidth) wordSmoke.resize(pixelWidth, pixelHeight, engine.dpr);
  }
  // A registered scene's host (gpu/scene-host.js) in its slot, 'under' or
  // 'over' (see sceneLayers above). The one generic door: a new scene needs no
  // edit here.
  function registerLayer(layer, slot) {
    sceneLayers.push(layer);
    (slot === 'over' ? overScenes : underScenes).push(layer);
    if (pixelWidth) layer.resize(pixelWidth, pixelHeight, engine.dpr);
  }
  function registerUI(ui, bl) {
    uiRenderer = ui; blur = bl;
    captureValid = false; captureStale = true;
    if (blur && querySet && blur.setTimestamps) blur.setTimestamps(querySet, 2, 3);
    if (pixelWidth) {
      if (uiRenderer && uiRenderer.resize) uiRenderer.resize(pixelWidth, pixelHeight, engine.dpr);
      if (blur && blur.resize) blur.resize(pixelWidth, pixelHeight, engine.dpr);
    }
  }
  function onDeviceLost(fn) { lostCbs.push(fn); }

  // The strobing content of the scene pass, identical in both render paths.
  // A scene without the split (or no layers between its halves) draws in
  // one call.
  // While the gate is down the brush is drawn after it instead (drawGateAndLifted).
  function drawScene(pass) {
    if (!scene) return;
    const lifted = gate < 1;
    if ((flowers || sun || stars || heartbeat || kaleido || particles || fireworks || confetti || brush || underScenes.length) && scene.drawBack) {
      scene.drawBack(pass);
      if (heartbeat) heartbeat.draw(pass);
      if (flowers) flowers.draw(pass);
      if (sun) sun.draw(pass);
      if (stars) stars.draw(pass);
      if (kaleido) kaleido.draw(pass);
      if (particles) particles.draw(pass);
      if (fireworks) fireworks.draw(pass);
      if (confetti) confetti.draw(pass);
      for (let i = 0; i < underScenes.length; i++) underScenes[i].draw(pass);
      if (brush && !lifted) brush.draw(pass);
      scene.drawFront(pass);
    } else if (scene.draw) {
      scene.draw(pass);
    }
  }

  // The gate, then the brush over it while the gate is down.
  function drawGateAndLifted(pass) {
    drawGate(pass);
    if (brush && gate < 1 && scene && scene.drawBack) brush.draw(pass);
  }

  device.lost.then(info => {
    deviceLost = true;
    for (let i = 0; i < lostCbs.length; i++) lostCbs[i](info.message);
  });

  // ---------- frame graph ----------
  // topList is a second UI layer drawn over uiList: the floating mixer and the
  // burger live there so they sit above the drawer. Immediate-mode hit testing
  // is first-come, so integration builds that layer first and draws it last.
  //
  // glassVisible means frosted glass (DrawList.glassCount), the only thing
  // that ever reads the capture. sceneChanged is the caller's word that the
  // scene may differ from the last one captured: always while running, and
  // while stopped only on input, a drawer slide or an overlay fade.
  function render(args) {
    if (deviceLost || !sceneTex) return;
    const lum = args.lum, lit = args.lit, glassVisible = args.glassVisible;
    const overlayList = args.overlayList, uiList = args.uiList, topList = args.topList;

    if (scene && scene.update) scene.update(lum, frameDt, frameT);
    if (flowers) flowers.update(frameT, frameDt, lum);
    if (sun) sun.update(frameT, frameDt, lum);
    if (slides) slides.update(frameT);
    if (sunQr) sunQr.update(frameDt);
    if (stars) stars.update(frameT, frameDt);
    if (heartbeat) heartbeat.update(frameT, frameDt);
    if (kaleido) kaleido.update(frameT, frameDt, lum);
    if (particles) particles.update(frameT, frameDt, lum);
    if (fireworks) fireworks.update(frameT, frameDt);
    if (confetti) confetti.update(frameT, frameDt, lum);
    if (brush) brush.update(frameT, frameDt);
    if (wordCloud) wordCloud.update(frameT, frameDt);
    if (wordSmoke) wordSmoke.update(frameT, frameDt);
    for (let i = 0; i < sceneLayers.length; i++) sceneLayers[i].update(frameT, frameDt, lum);
    const gateWas = gate;
    stepGate();
    if (args.sceneChanged || gate !== gateWas) captureStale = true;

    // Capture a fresh blur only on a lit frame with frosted glass on screen,
    // and at most CAPTURE_INTERVAL_MS apart; a dark frame keeps the previous
    // capture, so a panel's frost never flickers with the strobe. A capture
    // the glass has never had (first use, or after a resize) is taken on the
    // first lit frame regardless of the throttle.
    const doCapture = !!blur && glassVisible && lit &&
      (!captureValid || (captureStale && frameT - lastCaptureT >= CAPTURE_INTERVAL_MS));
    // With no capture due, sceneTex has no reader but the blit, so the scene
    // goes straight into the swap-chain texture and the blit disappears.
    // That holds with frosted glass up too: glass samples the blur chain's
    // own output (blur.view), never sceneTex, so a glass frame between
    // captures is the same picture drawn in one pass. Only a capture frame
    // (at most ten a second) needs the scene in a texture of its own. The UI
    // lists follow the scene in the same pass: they draw after it either
    // way, and one pass spares a tiled GPU the store and reload of the whole
    // frame that a second pass on the same texture costs.
    // Diagnostic switch: localStorage 'signal.v1.alwaysblit' = '1' restores
    // the pre-optimisation routing, where EVERY frame with glass on screen
    // goes through sceneTex and the blit, so the path never alternates while
    // a panel is open. If an open drawer blinks in direct mode and steadies
    // under this flag, the alternation itself is the artifact.
    // The energy profile's light sample reads sceneTex, so its frame (one
    // every two seconds) takes the blit route too.
    const lightSample = energyProbe.lightDue(frameT);
    const direct = !doCapture && !(ALWAYS_BLIT && glassVisible) && !lightSample;

    const encoder = device.createCommandEncoder();
    const swapView = context.getCurrentTexture().createView();

    // Profiler: point every timed pass at this frame's slot, or at nothing
    // when every slot is still waiting on its readback.
    let pk = -1;
    if (prof) {
      if (profQS && profTsBusy[profTsNext] === 0) { pk = profTsNext; profTsNext = (pk + 1) % PROF_TS_RING; }
      const mainTW = pk >= 0 ? profMainTW[pk] : undefined;
      scenePassDesc.timestampWrites = mainTW;
      directPassDesc.timestampWrites = mainTW;
      finalPassDesc.timestampWrites = pk >= 0 ? profFinalTW[pk] : undefined;
      if (blur && blur.overrideTimestamps) {
        blur.overrideTimestamps(true, pk >= 0 ? profBlurA[pk] : undefined, pk >= 0 ? profBlurB[pk] : undefined);
      }
      if (particles && particles.setTimestampWrites) particles.setTimestampWrites(pk >= 0 ? profCompTW[pk] : undefined);
    }

    // The kaleidoscope's chamber pass, ahead of whichever route the scene
    // takes below, since both fold it into the scene. It encodes nothing on
    // a frame the layer is off or has nothing to draw.
    if (sun) sun.encode(encoder);
    if (kaleido && kaleido.encodeChamber) kaleido.encodeChamber(encoder);
    if (particles && particles.encode) particles.encode(encoder);
    if (confetti && confetti.encode) confetti.encode(encoder);
    if (brush) brush.encode(encoder);
    // The edge's feedback image, when it has one (scene.js).
    if (scene && scene.encode) scene.encode(encoder);
    if (wordCloud) wordCloud.encode(encoder);
    if (wordSmoke) wordSmoke.encode(encoder);
    for (let i = 0; i < sceneLayers.length; i++) sceneLayers[i].encode(encoder);

    if (direct) {
      directPassDesc.colorAttachments[0].view = swapView;
      const pass = encoder.beginRenderPass(directPassDesc);
      drawScene(pass);
      if (slides) slides.draw(pass);
      if (sunQr) sunQr.draw(pass);
      for (let i = 0; i < overScenes.length; i++) overScenes[i].draw(pass);
      if (uiRenderer) {
        if (overlayList && overlayList.count > 0) uiRenderer.draw(pass, overlayList, null);
        if (wordCloud) wordCloud.draw(pass);
        if (wordSmoke) wordSmoke.draw(pass);
        drawGateAndLifted(pass);
        const bv = blur ? blur.view : null;
        if (uiList && uiList.count > 0) uiRenderer.draw(pass, uiList, bv);
        if (topList && topList.count > 0) uiRenderer.draw(pass, topList, bv);
      }
      pass.end();
    } else {
      // Scene pass: the strobing field, rings, corners and edge, plus anything
      // that rides on top of the field without being multiplied by it (word,
      // hint), drawn into sceneTex at full resolution.
      const scenePass = encoder.beginRenderPass(scenePassDesc);
      drawScene(scenePass);
      if (slides) slides.draw(scenePass);
      if (sunQr) sunQr.draw(scenePass);
      for (let i = 0; i < overScenes.length; i++) overScenes[i].draw(scenePass);
      if (uiRenderer && overlayList && overlayList.count > 0) uiRenderer.draw(scenePass, overlayList, null);
      if (wordCloud) wordCloud.draw(scenePass);
      if (wordSmoke) wordSmoke.draw(scenePass);
      drawGateAndLifted(scenePass);
      scenePass.end();

      if (lightSample) energyProbe.encodeLight(encoder, lit);

      if (doCapture) {
        blur.capture(encoder, sceneTex);
        captureValid = true;
        captureStale = false;
        lastCaptureT = frameT;
      }

      // Final pass: blit sceneTex to the swap chain, then the steady-brightness
      // UI on top, unaffected by whatever lum the scene pass just drew.
      finalPassDesc.colorAttachments[0].view = swapView;
      const finalPass = encoder.beginRenderPass(finalPassDesc);
      finalPass.setPipeline(blitPipeline);
      finalPass.setBindGroup(0, blitBindGroup);
      finalPass.draw(3);
      const bv = blur ? blur.view : null;
      if (uiRenderer && uiList && uiList.count > 0) uiRenderer.draw(finalPass, uiList, bv);
      if (uiRenderer && topList && topList.count > 0) uiRenderer.draw(finalPass, topList, bv);
      finalPass.end();
    }
    engine.lastDirect = direct;
    engine.lastCapture = doCapture;
    engine.frames++;
    // The glass owes the picture a fresh capture (one is taken at most every
    // CAPTURE_INTERVAL_MS), so the frame is not yet the last one it needs.
    captureOwed = !!blur && glassVisible && (!captureValid || captureStale);

    if (pk >= 0) {
      encoder.resolveQuerySet(profQS, pk * PROF_TS_PER, PROF_TS_PER, profResolve, pk * 256);
      encoder.copyBufferToBuffer(profResolve, pk * 256, profRead[pk], 0, PROF_TS_PER * 8);
      profTsMask[pk] = (direct ? 0 : 1) | (doCapture ? 2 : 0) | (particles && particles.computed ? 4 : 0);
      profTsFrame[pk] = prof.n; profTsGen[pk] = prof.gen; profTsBusy[pk] = 1;
    }

    // Perf mode's own sampling stands aside while the profiler holds the
    // pass timestamps.
    let sampled = false;
    if (querySet && !prof) {
      tsFrames++;
      if (tsFrames >= TS_SAMPLE_FRAMES && !tsPending) {
        tsFrames = 0;
        encoder.resolveQuerySet(querySet, 0, TS_COUNT, resolveBuf, 0);
        encoder.copyBufferToBuffer(resolveBuf, 0, readBuf, 0, TS_COUNT * 8);
        tsPending = true; tsWasDirect = direct; tsWasCapture = doCapture;
        sampled = true;
      }
    }

    submitList[0] = encoder.finish();
    device.queue.submit(submitList);
    submitList[0] = null;
    energyProbe.afterSubmit(frameT);

    if (sampled) readTimestamps();

    if (prof) {
      if (pk >= 0) profRead[pk].mapAsync(GPUMapMode.READ).then(profTsCb[pk], profTsFail[pk]);
      const k = profDoneNext;
      if (profDoneBusy[k] === 0) {
        profDoneNext = (k + 1) % PROF_DONE_RING;
        profDoneBusy[k] = 1;
        profDoneFrame[k] = prof.n; profDoneGen[k] = prof.gen;
        profDoneT[k] = platform.now();
        device.queue.onSubmittedWorkDone().then(profDoneCb[k], profDoneFail[k]);
      }
    }
  }

  // Whether anything the engine draws is still on the move by itself while
  // the scene stands still: a layer's own change of setting running out on
  // the frame's clock (the edge's crossfade, a word's cloud or smoke tail),
  // or the glass owing a capture, or the brush's marks still fading. main.js
  // asks before letting the loop rest.
  let captureOwed = false;
  function busy() {
    return captureOwed || gate !== gateTarget() || !!(scene && scene.busy && scene.busy()) || !!(brush && brush.busy()) || !!(sun && sun.busy()) || !!(slides && slides.busy()) || !!(sunQr && sunQr.busy()) ||
      !!(wordCloud && wordCloud.busy && wordCloud.busy()) || !!(wordSmoke && wordSmoke.busy && wordSmoke.busy()) || layersBusy();
  }
  function layersBusy() {
    for (let i = 0; i < sceneLayers.length; i++) if (sceneLayers[i].busy()) return true;
    return false;
  }
  function layersDoze(on) {
    for (let i = 0; i < sceneLayers.length; i++) sceneLayers[i].doze(on);
  }

  let rafHandle = 0;
  function start(frameFn) {
    let lastFrameT = null;
    // The talk's laptop (?presentation, main.js presentPage) keeps playing
    // out of sight: a window over it, or Zoom on top while it is shared.
    // Its slides, heartbeat and Sun are not dozed, and the loop runs on a
    // timer (HIDDEN_FRAME_MS) in place of the display's frames, which a
    // hidden page is not given, so a cue from the iPad still starts its
    // video and a fade still finishes. Every other page stops outright.
    // (Which page this is: core/presenting.js, told by main.js.)
    const keepHidden = presentationPage();
    let timerLoop = false;
    const ask = () => {
      if (pageHidden) { timerLoop = true; rafHandle = setTimeout(() => raf(performance.now()), HIDDEN_FRAME_MS); }
      else { timerLoop = false; rafHandle = requestAnimationFrame(raf); }
    };
    const cancel = () => {
      if (rafHandle) { if (timerLoop) clearTimeout(rafHandle); else cancelAnimationFrame(rafHandle); }
      rafHandle = 0;
    };
    // Out of sight (a phone's app switched away, the screen locked, a
    // background tab) the loop stops outright: no frame is asked for, so no
    // GPU work is encoded or submitted at all, rather than trusting each
    // browser to throttle a hidden page's (or a worker's) frames. Coming
    // back asks for the next frame, and the wake rule (core/wake.js) makes
    // that first frame advance nothing.
    let pageHidden = platform.hidden ? platform.hidden() : false;
    // The still frame (main.js): asleep, no frame is asked for and the
    // canvas keeps showing the last one presented, since a WebGPU canvas
    // changes only when a frame takes its texture and submits. The first
    // frame after a sleep is an ordinary frame with nothing to advance (dt
    // zero), not a wake from an absence: nothing was moving while it slept,
    // so nothing is owed, and no contrast ramp is needed (core/wake.js).
    let asleep = false, slept = false;
    engine.sleep = () => {
      if (asleep) return;
      asleep = true;
      // The Sun layer's video stops with the loop (gpu/sun.js doze).
      if (sun) sun.doze(true);
      if (slides) slides.doze(true);
      if (heartbeat) heartbeat.doze(true);
      layersDoze(true);
      cancel();
    };
    engine.wake = () => {
      if (!asleep) return false;
      asleep = false;
      slept = true;
      if (sun) sun.doze(false);
      if (slides) slides.doze(false);
      if (heartbeat) heartbeat.doze(false);
      layersDoze(false);
      if (!rafHandle && !deviceLost && (!pageHidden || keepHidden)) ask();
      return true;
    };
    platform.onVisibility(visible => {
      pageHidden = !visible;
      // The talk's laptop plays on out of sight (keepHidden above): nothing
      // dozes, and the loop changes from the display's frames to the timer
      // and back, with no absence to wake from.
      if (keepHidden) {
        if (!asleep) { cancel(); if (!deviceLost) ask(); }
        return;
      }
      // Coming back into view is the absence's own wake, whatever the
      // loop was doing before it went.
      asleep = false;
      slept = false;
      if (sun) sun.doze(pageHidden);
      if (slides) slides.doze(pageHidden);
      if (heartbeat) heartbeat.doze(pageHidden);
      layersDoze(pageHidden);
      if (pageHidden) cancel();
      else if (!rafHandle && !deviceLost) ask();
    });
    function raf(t) {
      rafHandle = 0;
      // A lost device is the one condition where the loop truly stops rather
      // than just skipping a frame's work: there is nothing left to submit
      // to, and integration is responsible for deciding whether to build a
      // new engine. Every other frame requests its successor first thing, as
      // v0 does, so a slow frame never pushes the next one further out than
      // it has to be; a frame that puts the loop to sleep cancels it again.
      if (deviceLost || (pageHidden && !keepHidden) || asleep) return;
      ask();
      frameT = t;
      // The wake rule (core/wake.js): a frame after an absence, the first
      // frame, or the first after the page comes back into view advances
      // nothing. Its dt is zero, for the frame function and for every layer
      // render() updates below, and away (the ms spent gone, else -1) tells
      // the frame function to re-anchor its schedulers by that much.
      const away = slept ? -1 : wakeGap(t, lastFrameT);
      let dt = away >= 0 || slept ? 0 : (t - lastFrameT) / 1000;
      slept = false;
      lastFrameT = t;
      if (dt < 0) dt = 0;
      frameDt = dt;
      frameFn(t, dt, away);
    }
    if (!pageHidden || keepHidden) ask();
  }

  handleResize(platform.width, platform.height, platform.dpr);
  platform.onResize(handleResize);

  return engine;
}
