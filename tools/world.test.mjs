// The World scene (scenes/world/), checked without a browser:
//
//   - flight.js: a flight starts where the camera was, ends at the place,
//     passes along the great circle, a long hop rises and comes back down,
//     the camera never jumps, a new place picked mid-flight carries on
//     from where the camera is, and a late joiner computes the same camera
//     from the stamp, through the app's own snapshot and follower apply.
//   - places.js: the seeded places are well formed, the quake is flagged a
//     placeholder, and the scene's worldPlace values are exactly the ids.
//   - each part is optional: with the GPU faked, a part whose shader will
//     not make, or that throws while drawing, is set aside alone and the
//     others draw on; a globe with no picture still draws.
//   - the slides hook (gpu/slides.js worldAnchor): with the World scene off,
//     its Screen switch off, a stale anchor or a grown one, the slide's
//     uniform is the same bytes as without it; on, it grows from the point.
//
// Run: node --test tools/world.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = fileURLToPath(import.meta.url);
const ROOT = path.join(path.dirname(HERE), '..');
const CASE = process.env.WORLD_TEST_CASE;
const imp = s => import(pathToFileURL(path.join(ROOT, s)).href);

// ---------- children: cases that need a fresh process or a node flag ----------
async function followerCase() {
  const noop = () => {};
  const any = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : any, apply: () => any, construct: () => any, set: () => true });
  const ls = new Map();
  try { Object.defineProperty(globalThis, 'localStorage', { value: { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: () => null, length: 0 }, configurable: true, writable: true }); } catch (e) {}
  globalThis.window ??= globalThis; globalThis.addEventListener ??= noop; globalThis.removeEventListener ??= noop; globalThis.dispatchEvent ??= () => true;
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener: noop });
  globalThis.document ??= any; globalThis.requestAnimationFrame ??= noop;
  try { Object.defineProperty(globalThis, 'location', { value: { search: '?scenes=world', hostname: 'localhost', href: 'http://localhost/?scenes=world' }, configurable: true, writable: true }); } catch (e) {}
  for (const k of ['AudioContext', 'Worker', 'BroadcastChannel', 'ResizeObserver', 'Image', 'Audio', 'OffscreenCanvas', 'MessageChannel', 'AudioWorkletNode', 'GainNode', 'OscillatorNode', 'MediaStream', 'IntersectionObserver', 'MutationObserver', 'PointerEvent', 'KeyboardEvent', 'CustomEvent', 'FontFace', 'screen', 'visualViewport']) globalThis[k] ??= any;
  const ri = globalThis.setInterval; globalThis.setInterval = (f, ms) => { const t = ri(f, ms); t?.unref?.(); return t; };
  const rt = globalThis.setTimeout; globalThis.setTimeout = (f, ms) => { const t = rt(f, ms); t?.unref?.(); return t; };

  const scenes = await imp('core/scenes.js');
  const schema = await imp('core/schema.js');
  const store = await imp('core/store.js');
  const presets = await imp('core/presets.js');
  const flight = await imp('scenes/world/flight.js');
  const { S } = await imp('js/state.js');
  const mem = new Map();
  store.initStore({ get: k => mem.get(k) ?? null, set: (k, v) => mem.set(k, v) });
  store.load();
  let now = 1765800000000;
  scenes.setSceneHooks({ now: () => now });
  const out = { problems: scenes.sceneProblems(), active: scenes.activeScenes().map(s => s.id) };
  const row = schema.byId('worldPlace');
  out.rowKind = row && row.kind;
  out.replayable = presets.REPLAY_CONTROLS.some(c => c.id === 'worldPlace');
  // the laptop: on, and a flight to the quake picked as a Journey step would
  schema.byId('worldOn').set(S, true);
  row.set(S, 'quake');
  out.stamped = S.worldFlyAt === now && S.worldPlace === 'quake';
  // the camera four seconds in, as the flight was planned when it began
  const t0 = now;
  const planned = flight.worldCamera(S, t0 + 4000, flight.newCamera());
  // then the slider moves to its longest (the next flight's length only)
  const slider = schema.byId('worldFlySec') || schema.byId('worldFlyMin');
  slider.set(S, slider.max);
  now = t0 + 4000;
  const laptop = flight.worldCamera(S, now, flight.newCamera());
  out.planned = planned;
  // a viewer joins now, from a snapshot taken after the slider moved
  const wire = JSON.parse(JSON.stringify({ t: 'state', run: true, snap: store.wireSettings() }));
  const keep = { at: S.worldFlyAt, lat: S.worldFromLat, lon: S.worldFromLon, alt: S.worldFromAlt };
  // the viewer's own state: somewhere else entirely
  S.worldPlace = 'kilauea'; S.worldFlyAt = 5; S.worldFromLat = 1; S.worldFromLon = 2; S.worldFromAlt = 3;
  presets.replayHolding(wire.snap, 0, null);
  const viewer = flight.worldCamera(S, now, flight.newCamera());
  out.followed = { place: S.worldPlace, sameStamp: S.worldFlyAt === keep.at, sameFrom: S.worldFromLat === keep.lat && S.worldFromLon === keep.lon && S.worldFromAlt === keep.alt };
  out.laptop = laptop; out.viewer = viewer;
  // a Journey step taken now holds the place, and none of the flight's stamps
  const journey = await imp('core/journey.js');
  journey.journeyAddStep();
  const jd = JSON.parse(journey.journeyExport().json);
  const ov = jd.steps[jd.steps.length - 1].overrides;
  out.stepPlace = ov.worldPlace;
  out.stepStamps = Object.keys(ov).filter(k => /^world(FlyAt|FlyMs|From|PulseAt|TexSize)/.test(k));
  process.stdout.write('\n@@' + JSON.stringify(out) + '\n', () => process.exit(0));
}

async function slidesCase() {
  const { setPage, presenting, showsSlides, PAGE_PRESENTATION } = await imp('core/presenting.js');
  setPage(PAGE_PRESENTATION);
  const source = fs.readFileSync(path.join(ROOT, 'gpu/slides.js'), 'utf8');
  const noop = () => {};
  async function setup(extra) {
    const S = { layers: { slides: true }, slideFile: 'test.mp4', slideRate: 1, slidePlay: true, slideXfade: 0,
      slidePpIn: 0, slidePpOut: 0, slidePpRamp: false, slideVolume: 1, volume: 1, ...extra };
    class Video {
      paused = true; ended = false; seeking = false; readyState = 2;
      videoWidth = 1920; videoHeight = 1080; duration = 120; currentTime = 0;
      playbackRate = 1; defaultPlaybackRate = 1; volume = 1;
      addEventListener() {} play() { this.paused = false; } pause() { this.paused = true; } load() {} removeAttribute() { this.src = ''; }
    }
    const ctx = vm.createContext({ console, GPUShaderStage: { FRAGMENT: 1 }, GPUBufferUsage: { UNIFORM: 1, COPY_DST: 2 },
      document: { createElement: () => new Video() }, navigator: { userActivation: { hasBeenActive: false } },
      window: { addEventListener: noop, removeEventListener: noop } });
    const values = { S, idleHold: noop, idleRelease: noop, idleWake: noop, SLIDE_DIR: '/slides/', SLIDE_NONE: 'None',
      slideVolOf: () => 1, slideVolGain: v => v, createGlobalFilter: noop, ensureAudioGraph: noop, getContext: () => null,
      getOutputBus: () => null, showMediaStart: noop, showMediaSrc: () => null, presenting, showsSlides };
    const mod = new vm.SourceTextModule(source, { context: ctx });
    const imports = new Map([...source.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)].map(m => [m[2], m[1].split(',').map(v => v.trim())]));
    await mod.link(spec => new vm.SyntheticModule(imports.get(spec), function () { for (const n of imports.get(spec)) this.setExport(n, values[n]); }, { context: ctx }));
    await mod.evaluate();
    const writes = [];
    const device = { createBindGroupLayout: () => ({}), createShaderModule: () => ({}), createPipelineLayout: () => ({}),
      createRenderPipeline: () => ({}), createSampler: () => ({}), createBuffer: () => ({}), createBindGroup: () => ({}),
      importExternalTexture: () => ({}), queue: { writeBuffer: (b, o, u) => { if (u && u.length === 8) writes.push(Array.from(u)); } } };
    const layer = mod.namespace.createSlides(device, 'rgba8unorm');
    layer.resize(1000, 800);
    return { S, layer, writes };
  }
  // the slide's uniform at t = 1000 ms, after it has settled in
  async function uniformWith(extra) {
    const r = await setup(extra);
    for (let t = 0; t <= 1000; t += 50) r.layer.update(t);
    return r.writes[r.writes.length - 1];
  }
  const anchor = (k, t) => ({ worldAnchorX: 200, worldAnchorY: 300, worldAnchorW: 100, worldAnchorK: k, worldAnchorT: t });
  const out = {
    base: await uniformWith({}),
    offScene: await uniformWith({ worldOn: false, worldScreen: true, ...anchor(0.5, 990) }),
    offPart: await uniformWith({ worldOn: true, worldScreen: false, ...anchor(0.5, 990) }),
    stale: await uniformWith({ worldOn: true, worldScreen: true, ...anchor(0.5, 100) }),
    grown: await uniformWith({ worldOn: true, worldScreen: true, ...anchor(1, 990) }),
    half: await uniformWith({ worldOn: true, worldScreen: true, ...anchor(0.5, 990) }),
    point: await uniformWith({ worldOn: true, worldScreen: true, ...anchor(0, 990) })
  };
  process.stdout.write('\n@@' + JSON.stringify(out) + '\n', () => process.exit(0));
}

if (CASE === 'follower') await followerCase();
if (CASE === 'slides') await slidesCase();

function run(kind, flags) {
  const r = spawnSync(process.execPath, [...(flags || []), '--no-warnings', HERE], { env: { ...process.env, WORLD_TEST_CASE: kind }, encoding: 'utf8', maxBuffer: 64 << 20 });
  const at = r.stdout.lastIndexOf('\n@@');
  if (at < 0) throw new Error('case ' + kind + ' printed no result:\n' + r.stdout.slice(-2000) + '\n' + r.stderr.slice(-4000));
  return JSON.parse(r.stdout.slice(at + 3));
}

// ---------- the parent ----------
if (!CASE) {
  const flight = await imp('scenes/world/flight.js');
  const places = await imp('scenes/world/places.js');
  const { placeById, PLACES, PLACE_IDS, R_EARTH_KM } = places;
  const near = (a, b, eps, msg) => assert(Math.abs(a - b) <= eps, msg + ': ' + a + ' vs ' + b);
  const camAt = (S, now) => flight.worldCamera(S, now, flight.newCamera());
  // a flight's length as it stood when it began (read before any slider moves)
  const lenOf = S => flight.flightMs(S);
  // the flight length slider, under either name it has had
  const slide = (S, sec) => { S.worldFlySec = sec; S.worldFlyMin = sec / 60; };
  // a state landed at a place, then a flight begun to another at T0
  const T0 = 1765800000000;
  function landedAt(id) {
    const p = placeById(id);
    return { worldPlace: id, worldFlyAt: 0, worldFlyMs: 0, worldFlySec: 12, worldFlyMin: 0.2, worldFlight: true,
      worldFromLat: p.lat, worldFromLon: p.lon, worldFromAlt: p.altKm, worldFromHead: 0, worldFromTilt: 0, worldFromR: R_EARTH_KM };
  }
  function flying(fromId, toId) {
    const S = landedAt(fromId);
    assert.equal(flight.startFlight(S, toId, T0), true);
    return S;
  }

  test('a flight starts where the camera was and ends at the place', () => {
    const S = flying('earth', 'quake');
    const e = placeById('earth'), q = placeById('quake');
    const a = camAt(S, T0);
    near(a.lat, e.lat, 1e-9, 'start lat'); near(a.lon, e.lon, 1e-9, 'start lon'); near(a.altKm, e.altKm, 1e-6, 'start alt');
    const len = lenOf(S);
    const b = camAt(S, T0 + len);
    near(b.lat, q.lat, 1e-9, 'end lat'); near(b.lon, q.lon, 1e-9, 'end lon'); near(b.altKm, q.altKm, 1e-9, 'end alt');
    assert.equal(flight.flightMoving(S, T0 + len), false);
    assert.equal(flight.flightMoving(S, T0 + len / 2), true);
    assert.equal(flight.arrivalAt(S), T0 + len);
    // before the stamp (a viewer's clock a hair behind): still at the start
    near(camAt(S, T0 - 500).lat, e.lat, 1e-9, 'before the stamp');
  });

  test('the middle of a flight lies on the great circle between the places', () => {
    const S = flying('quake', 'kilauea');
    const q = placeById('quake'), k = placeById('kilauea');
    const total = flight.arcRad(q.lat, q.lon, k.lat, k.lon);
    for (const f of [0.2, 0.5, 0.8]) {
      const c = camAt(S, T0 + lenOf(S) * f);
      const a = flight.arcRad(q.lat, q.lon, c.lat, c.lon), b = flight.arcRad(c.lat, c.lon, k.lat, k.lon);
      near(a + b, total, 1e-9, 'on the great circle at ' + f);
      assert(a > 0 && b > 0, 'between the ends at ' + f);
    }
  });

  test('a long hop rises out and comes back down; the camera never jumps', () => {
    const S = flying('quake', 'kilauea');
    const len = lenOf(S), q = placeById('quake'), k = placeById('kilauea');
    let top = 0, prev = camAt(S, T0);
    for (let i = 1; i <= 400; i++) {
      const c = camAt(S, T0 + len * i / 400);
      top = Math.max(top, c.altKm);
      const step = flight.arcRad(prev.lat, prev.lon, c.lat, c.lon) * R_EARTH_KM;
      // no step moves the point more than a few views' width, nor the height by more than 10%
      assert(step < 0.05 * Math.max(prev.altKm, c.altKm) + 60, 'smooth travel at step ' + i + ': ' + step + ' km');
      assert(c.altKm / prev.altKm < 1.1 && prev.altKm / c.altKm < 1.1, 'smooth height at step ' + i);
      prev = c;
    }
    assert(top > 2 * Math.max(q.altKm, k.altKm), 'rises well above both ends: ' + Math.round(top) + ' km');
    near(prev.altKm, k.altKm, 1e-6, 'and comes back down to Kilauea');
    // Earth to the quake starts high, so it only descends
    const D = flying('earth', 'quake');
    let up = 0, last = camAt(D, T0).altKm;
    for (let i = 1; i <= 100; i++) { const a = camAt(D, T0 + lenOf(D) * i / 100).altKm; up = Math.max(up, a - last); last = a; }
    assert(up < 1, 'Earth to the quake never climbs');
  });

  test('a place off the Earth, given as a position, is flown to in radius too', () => {
    const moon = { id: 'moonTest', lat: 0, lon: 0, altKm: 20000, posKm: [0, 384400, 0] };
    const B = flight.placeCamera(moon, flight.newCamera());
    near(B.lat, 0, 1e-9, 'lat'); near(B.lon, 90, 1e-9, 'lon'); near(B.rKm, 384400, 1e-6, 'rKm');
    const A = flight.placeCamera(placeById('earth'), flight.newCamera());
    const mid = flight.flyBetween(A, B, 0.5, flight.newCamera());
    assert(mid.rKm > R_EARTH_KM && mid.rKm < 384400, 'between in radius: ' + mid.rKm);
    assert(Number.isFinite(mid.altKm) && mid.altKm > 0);
    near(flight.flyBetween(A, B, 1, flight.newCamera()).rKm, 384400, 1e-6, 'lands at the Moon\'s distance');
  });

  test('a new place picked mid-flight carries on from where the camera is', () => {
    const S = flying('earth', 'quake');
    const t = T0 + lenOf(S) * 0.4;
    const before = camAt(S, t);
    assert.equal(flight.startFlight(S, 'kilauea', t), true);
    const after = camAt(S, t);
    near(after.lat, before.lat, 1e-9, 'lat'); near(after.lon, before.lon, 1e-9, 'lon'); near(after.altKm, before.altKm, 1e-6, 'alt');
    assert.equal(flight.startFlight(S, 'kilauea', t + 10), false, 'picking the place already held starts nothing');
    assert.equal(S.worldFlyAt, t);
  });

  test('a flight is a function of the stamp: a late joiner computes the same camera', () => {
    const S = flying('quake', 'kilauea');
    const joiner = JSON.parse(JSON.stringify(S));
    for (const f of [0, 0.13, 0.5, 0.91, 1, 3]) {
      const t = T0 + lenOf(S) * f;
      assert.deepEqual(camAt(joiner, t), camAt(S, t), 'at ' + f);
    }
    // flying off, or a zero length: a cut
    const C = landedAt('quake'); C.worldFlight = false;
    flight.startFlight(C, 'kilauea', T0);
    near(camAt(C, T0 + 1).altKm, placeById('kilauea').altKm, 1e-9, 'flying off is a cut');
  });

  test('when we arrive we arrive: lengthening the slider after landing moves nothing', () => {
    const S = flying('earth', 'quake');
    const t = T0 + lenOf(S) + 3000;
    const cam = camAt(S, t), arrived = flight.arrivalAt(S);
    slide(S, 120);
    assert.deepEqual(camAt(S, t), cam, 'the camera stays at the place');
    assert.equal(flight.arrivalAt(S), arrived, 'the rings keep their phase (they start at the arrival)');
    assert.equal(flight.flightMoving(S, t), false);
    S.worldFlight = false;
    assert.equal(flight.arrivalAt(S), arrived, 'nor does switching Fly off afterwards');
  });

  test('shortening the slider mid-flight leaves the flight in the air alone', () => {
    const S = flying('quake', 'kilauea');
    const len = lenOf(S), t = T0 + len * 0.3;
    const cam = camAt(S, t);
    slide(S, 1);
    assert.deepEqual(camAt(S, t), cam);
    assert.equal(flight.flightMoving(S, T0 + len * 0.9), true, 'still in the air where it was');
  });

  test('a new flight begun mid-air, after the slider moved, starts from the view on screen', () => {
    const S = flying('earth', 'quake');
    const t = T0 + lenOf(S) * 0.4;
    const before = camAt(S, t);
    slide(S, 1);
    flight.startFlight(S, 'kilauea', t);
    const after = camAt(S, t);
    near(after.lat, before.lat, 1e-9, 'lat'); near(after.lon, before.lon, 1e-9, 'lon'); near(after.altKm, before.altKm, 1e-6, 'alt');
    assert.equal(lenOf(S), 1000, 'the new flight takes the slider\'s length as it stood then');
  });

  test('an old saved worldFlyMin is read once into seconds', () => {
    const S = { worldFlyMin: 0.5, worldFlySec: 12 };
    assert.equal(flight.migrateFlyMin(S), true);
    assert.equal(S.worldFlySec, 30); assert.equal(S.worldFlyMin, -1);
    assert.equal(flight.migrateFlyMin(S), false);
    const T = { worldFlyMin: 5, worldFlySec: 12 }; flight.migrateFlyMin(T);
    assert.equal(T.worldFlySec, 120, 'held to two minutes');
  });

  test('through the app: a Journey step holds the place, and a viewer flies in step', () => {
    const r = run('follower');
    assert.deepEqual(r.problems, []);
    assert(r.active.includes('world'), 'the scene is on a ?scenes=world page');
    assert.equal(r.rowKind, 'segment');
    assert.equal(r.replayable, true, 'worldPlace is a control a step and a snapshot replay');
    assert.equal(r.stamped, true, 'setting the place stamps the flight');
    assert.deepEqual(r.followed, { place: 'quake', sameStamp: true, sameFrom: true });
    assert.deepEqual(r.laptop, r.planned, 'moving the slider mid-flight leaves the flight in the air alone');
    assert.deepEqual(r.viewer, r.laptop, 'a viewer joining after the slider moved computes the laptop\'s camera');
    assert.equal(r.stepPlace, 'quake');
    assert.deepEqual(r.stepStamps, [], 'a step holds no flight stamp and no machine setting');
  });

  test('the places are well formed, and the quake is Tohoku', async () => {
    const ids = new Set();
    for (const p of PLACES) {
      assert.match(p.id, /^[a-z][a-zA-Z0-9]*$/);
      assert(!ids.has(p.id), 'unique ' + p.id); ids.add(p.id);
      assert(typeof p.name === 'string' && p.name.length > 0);
      assert(Array.isArray(p.posKm) || (p.lat >= -90 && p.lat <= 90 && p.lon >= -180 && p.lon <= 180), p.id + ' lat lon');
      assert(p.altKm > 0 || (p.body && (p.viewKm > 0 || p.viewRadii > 0)), p.id + ' arrival distance');
      assert(p.detail === null || typeof p.detail === 'string', p.id + ' detail');
      assert(typeof p.note === 'string' && p.note.length > 0, p.id + ' note');
    }
    for (const id of ['earth', 'quake', 'kilauea']) assert(placeById(id), id);
    const q = placeById('quake');
    assert.equal(q.confirm, false, 'the quake is confirmed: Tohoku, Sendai coast, 2011');
    assert.match(q.name, /Tohoku/); assert.doesNotMatch(q.note + q.name, /placeholder/i);
    assert(Array.isArray(q.stations), 'room for its seismic stations');
    near(q.lat, 38.297, 0.01, 'Tohoku lat'); near(q.lon, 142.373, 0.01, 'Tohoku lon');
    assert.equal(q.marker, true);
    const k = placeById('kilauea');
    near(k.lat, 19.41, 0.02, 'Halemaumau lat'); near(k.lon, -155.28, 0.02, 'Halemaumau lon');
    // the scene's worldPlace values are exactly the ids
    const src = fs.readFileSync(path.join(ROOT, 'scenes/world/def.js'), 'utf8');
    assert.match(src, /worldPlace: PLACE_IDS\.slice\(\)/);
    assert.deepEqual([...PLACE_IDS], PLACES.map(p => p.id));
  });

  // ---------- every part optional ----------
  function fakeGpu(opts) {
    const o = opts || {};
    globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
    globalThis.GPUBufferUsage ??= { UNIFORM: 1, COPY_DST: 2, MAP_READ: 4, COPY_SRC: 8 };
    globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 1, COPY_DST: 2, RENDER_ATTACHMENT: 4, COPY_SRC: 8 };
    const draws = [], detailDraws = [], live = new Set();
    let piped = '', bound = '';
    const device = {
      limits: { maxTextureDimension2D: 8192 },
      createShaderModule: d => { if (o.badShader && d.label === o.badShader) return { bad: true }; return { label: d.label }; },
      createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}), createSampler: () => ({}), createBindGroup: d => ({ label: d.label }),
      createBuffer: d => ({ label: d.label, destroy() {} }),
      createTexture: d => { const t = { label: d.label, size: d.size, createView: () => ({}), destroy() { live.delete(t); } }; live.add(t); return t; },
      createCommandEncoder: () => ({ beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, draw() {}, end() {} }), finish: () => ({}) }),
      createRenderPipelineAsync: async d => { if (d.vertex.module.bad) throw new Error('shader would not compile'); return { label: d.label }; },
      pushErrorScope() {}, popErrorScope: async () => null,
      queue: {
        writeBuffer: b => { if (o.throwOn && b.label === o.throwOn) throw new Error('boom'); },
        writeTexture() {}, submit() {}, copyExternalImageToTexture() {}
      }
    };
    const pass = { setPipeline: p => { piped = p.label; }, setBindGroup: (i, b) => { bound = b && b.label; },
      draw: () => { draws.push(piped); if (piped === 'world.detail') detailDraws.push(String(bound).replace('world.detail.bind.', '')); }, end() {} };
    const S = { W: 800, H: 600, edgeInset: 0 };
    const ctx = {
      device, format: 'rgba8unorm', S, clock: { now: () => T0 }, save() {}, wake() {},
      target: () => ({ format: 'rgba8unorm', depthFormat: 'depth24plus', pass: () => pass, composite() {} })
    };
    return { ctx, S, draws, detailDraws, live };
  }
  async function runScene(opts) {
    const o = opts || {};
    const { ctx, S, draws, detailDraws, live } = fakeGpu(o);
    const def = await imp('scenes/world/places.js');
    Object.assign(S, landedAt(o.place || 'quake'), { worldOn: true, worldGlobe: true, worldDetail: true, worldMarker: true, worldScreen: true, worldLight: 'front', worldStars: false, worldTexSize: 'auto', worldPulseAt: 0 });
    const errors = [], warns = [];
    const ce = console.error, cw = console.warn, ci = console.info;
    console.error = (...a) => { if (/\[world\]/.test(String(a[0]))) errors.push(String(a[0])); }; console.warn = (...a) => warns.push(String(a[0])); console.info = () => {};
    globalThis.fetch = async url => (o.serve && o.serve(String(url))) || ({ ok: false, status: 404 });
    const bitmaps = [];
    globalThis.createImageBitmap = async (src, opt) => { const b = opt && opt.resizeWidth ? { width: opt.resizeWidth, height: opt.resizeHeight } : { width: 4096, height: 4096 }; bitmaps.push(b.width); return b; };
    try {
      const { create } = await imp('scenes/world/gpu.js');
      const inst = create(ctx);
      if (o.phone) inst.resize(390, 844, 1); else inst.resize(800, 600, 1);
      let t = 1000;
      const frames = async n => { for (let i = 0; i < n; i++) { inst.update(t += 16, 0.1, 0); await new Promise(r => setTimeout(r, 2)); } };
      await frames(40);
      draws.length = 0; detailDraws.length = 0;
      inst.encode({});
      const out = { draws: draws.slice(), detailDraws: detailDraws.slice(), errors, warns, S, def, bitmaps };
      out.liveTextures = () => [...live].filter(x => /world\.tex .*(kilauea|quake)\/\w+\/color\.jpg/.test(x.label)).length;
      out.inst = inst; out.ctx = ctx; out.frames = frames;
      out.next = async (change, n) => { change(S); await frames(n || 40); detailDraws.length = 0; inst.encode({}); return detailDraws.slice(); };
      return out;
    } finally {
      // fetch and createImageBitmap stay faked: out.next drives more frames
      // after this returns, and each run fakes them afresh
      console.error = ce; console.warn = cw; console.info = ci;
    }
  }

  test('every part draws, a globe with no picture included', async () => {
    const r = await runScene({});
    assert.deepEqual(r.errors, []);
    assert(r.draws.includes('world.globe'), 'the globe draws: ' + r.draws);
    assert(r.draws.includes('world.marker'), 'the marker draws: ' + r.draws);
    assert(r.warns.some(w => /globe: no colour picture/.test(w)), 'one line says the globe is plain');
    assert(r.S.worldAnchorK >= 0 && r.S.worldAnchorK <= 1, 'the screen part publishes its anchor');
  });

  test('a part whose shader will not make is set aside alone', async () => {
    const r = await runScene({ badShader: 'world.marker.wgsl' });
    assert.equal(r.errors.length, 1, 'one console line: ' + r.errors);
    assert.match(r.errors[0], /\[world\] marker load failed/);
    assert(!r.draws.includes('world.marker'));
    assert(r.draws.includes('world.globe'), 'the globe draws on');
  });

  test('a part that throws while drawing is set aside alone', async () => {
    const r = await runScene({ throwOn: 'world.globe.uniforms' });
    assert.equal(r.errors.length, 1, 'one console line: ' + r.errors);
    assert.match(r.errors[0], /\[world\] globe update failed/);
    assert(!r.draws.includes('world.globe'));
    assert(r.draws.includes('world.marker'), 'the marker draws on');
    assert(r.S.worldAnchorK >= 0, 'the screen part carries on');
  });

  test('every part file exists and exports make', () => {
    const src = fs.readFileSync(path.join(ROOT, 'scenes/world/gpu.js'), 'utf8');
    const names = [...src.matchAll(/\{ name: '(\w+)', key: '(\w+)' \}/g)].map(m => [m[1], m[2]]);
    assert.deepEqual(names.map(n => n[0]), ['solar', 'globe', 'detail', 'marker', 'mms', 'screen']);
    assert.match(src, /\{ name: 'sound', key: null \}/, 'the sound part has no switch: only a press plays');
    const def = fs.readFileSync(path.join(ROOT, 'scenes/world/def.js'), 'utf8');
    for (const [name, key] of names) {
      assert.match(fs.readFileSync(path.join(ROOT, 'scenes/world/' + name + '.js'), 'utf8'), /export async function make\(ctx, shared\)/, name);
      assert(def.includes("toggle('" + key + "'"), key + ' has its own switch');
    }
  });

  // ---------- close-up levels ----------
  const detail = await imp('scenes/world/detail.js');
  // a level's box of a given size (km) round a place
  const boxAround = (p, km) => {
    const dLat = km / 111.195 / 2, dLon = km / (111.195 * Math.cos(p.lat * Math.PI / 180)) / 2;
    return [p.lon - dLon, p.lat - dLat, p.lon + dLon, p.lat + dLat];
  };
  // serves meta.json and color.jpg for the levels named, sizes in km
  const serving = (folder, sizes) => url => {
    const m = /assets\/world\/(\w+)\/(\w+)\/(meta\.json|color\.jpg)$/.exec(url);
    if (!m || m[1] !== folder || !(m[2] in sizes)) return null;
    const p = placeById(folder);
    if (m[3] === 'meta.json') return { ok: true, json: async () => ({ id: folder, level: m[2], bbox: boxAround(p, sizes[m[2]]), elevMin: 0, elevMax: 1000 }) };
    return { ok: true, blob: async () => ({}) };
  };
  const KIL = { wide: 2000, near: 160, close: 30, crater: 6 };

  test('a level fades in by the footprint, coarse to fine, with no hand-over pop', () => {
    const sizes = [2000, 160, 30, 6];
    let prev = null;
    for (let i = 0; i <= 2000; i++) {
      const F = 20000 * Math.pow(1 / 20000 * 2, i / 2000);   // 20000 km down to 2 km
      const a = sizes.map(L => detail.levelAlpha(F, L));
      for (let k = 1; k < a.length; k++) if (a[k] > 0) assert.equal(a[k - 1], 1, 'a finer level starts only over a full coarser one at ' + F.toFixed(2) + ' km');
      if (prev) for (let k = 0; k < a.length; k++) assert(Math.abs(a[k] - prev[k]) < 0.01, 'no pop for level ' + k + ' at ' + F.toFixed(2) + ' km');
      prev = a;
    }
    // the heights come from the box and the field of view alone
    assert.equal(detail.levelAlpha(detail.START * 30, 30), 0);
    assert.equal(detail.levelAlpha(detail.FULL * 30, 30), 1);
    near(detail.footprintKm(10), 2 * Math.tan(flight.FOV_HALF_DEG * Math.PI / 180) * 10, 1e-12, 'footprint');
  });

  test('Kilauea with four levels draws all four, coarse to fine, on arrival', async () => {
    const r = await runScene({ place: 'kilauea', serve: serving('kilauea', KIL) });
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.detailDraws, ['kilauea/wide/', 'kilauea/near/', 'kilauea/close/', 'kilauea/crater/']);
  });

  test('a missing level is skipped without a word, and one level alone draws', async () => {
    const r = await runScene({ place: 'kilauea', serve: serving('kilauea', { wide: 2000, near: 160, crater: 6 }) });
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.detailDraws, ['kilauea/wide/', 'kilauea/near/', 'kilauea/crater/']);
    const one = await runScene({ place: 'kilauea', serve: serving('kilauea', { wide: 2000 }) });
    assert.deepEqual(one.detailDraws, ['kilauea/wide/']);
  });

  test('the quake keeps its two levels', async () => {
    const r = await runScene({ place: 'quake', serve: serving('quake', { wide: 2000, near: 100 }) });
    assert.deepEqual(placeById('quake').levels, ['wide', 'near']);
    // at 1500 km up, a 100 km level is still out of sight: only wide draws
    assert.deepEqual(r.detailDraws, ['quake/wide/']);
  });

  test('levels load only where the flight is going, and far ones are released', async () => {
    const r = await runScene({ place: 'earth', serve: serving('kilauea', KIL) });
    assert.equal(r.liveTextures(), 0, 'nothing held over the whole Earth');
    // a flight to Kilauea begins: every level it will show on arrival loads now
    await r.next(S => flight.startFlight(S, 'kilauea', T0 - 1));
    assert.equal(r.liveTextures(), 4, 'all four load as the flight begins');
    // land, then fly back out to the whole Earth: they are let go
    await r.next(S => { flight.startFlight(S, 'earth', T0 - 1); S.worldFlyMs = 0; });
    assert.equal(r.liveTextures(), 0, 'released once far and not headed there');
  });

  test('a phone keeps close-up pictures at 2048 by default', async () => {
    const r = await runScene({ place: 'kilauea', phone: true, serve: serving('kilauea', KIL) });
    assert(r.bitmaps.length > 0 && r.bitmaps.filter(w => w !== 4096).every(w => w === 2048), 'shrunk to 2048: ' + r.bitmaps);
    assert(r.bitmaps.includes(2048));
  });

  test('Kilauea\'s arrival view fits the crater level\'s clear middle, when that level exists', () => {
    const k = placeById('kilauea');
    const metaPath = path.join(ROOT, 'assets/world/kilauea/crater/meta.json');
    const box = fs.existsSync(metaPath) ? detail.bboxOf(JSON.parse(fs.readFileSync(metaPath, 'utf8'))) : boxAround(k, 6);
    const L = detail.boxSizeKm(box);
    const foot = detail.footprintKm(detail.arrivalDistKm(k, box));
    assert(foot <= detail.FULL * L, 'the crater level is fully in on arrival: ' + foot.toFixed(2) + ' km view, ' + L.toFixed(2) + ' km box');
    assert(foot >= 0.3 * L, 'and the caldera fills the view');
  });

  // ---------- the solar system ----------
  const orbits = await imp('scenes/world/orbits.js');
  const sky = await imp('scenes/world/sky.js');
  const frameMod = await imp('scenes/world/frame.js');
  const { BODIES, MMS } = await imp('scenes/world/bodies.js');
  const DATE = sky.DEFAULT_DATE_MS;

  test('positions match the Horizons check, through the shared math', () => {
    const check = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/world/solar/position-check.json'), 'utf8'));
    const json = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/world/solar/bodies.json'), 'utf8')).bodies;
    const pos = orbits.allPositions(json, check.jdTDB);
    let n = 0;
    for (const row of check.rows) {
      const ours = pos[row.id];
      if (!ours) continue;
      n++;
      for (let i = 0; i < 3; i++) near(ours[i], row.ours_au[i], 1e-6, row.id + ' as checked');
      const err = Math.hypot(ours[0] - row.horizons_au[0], ours[1] - row.horizons_au[1], ours[2] - row.horizons_au[2]);
      assert(err <= row.error_au + 2e-6, row.id + ' within the stated error of Horizons: ' + err);
    }
    assert(n >= 8, 'checked ' + n + ' bodies');
    // and the scene's own copy of the data is the JSON's
    assert.equal(orbits.jdTDBFromMs(Date.parse(check.date_utc)).toFixed(9), check.jdTDB.toFixed(9));
  });

  test('scenes/world/bodies.js is what its generator makes from the JSON', async () => {
    const gen = await imp('tools/world-data/build-bodies-js.mjs');
    assert.deepEqual(JSON.parse(JSON.stringify(BODIES)), gen.bodiesOut());
    assert.deepEqual(JSON.parse(JSON.stringify(MMS)), gen.mmsOut());
  });

  // the eye in km for a camera, as the renderer places it
  const fr = frameMod.makeFrame();
  const eyeOf = cam => { frameMod.fillFrame(fr, cam, 1000, 600, 1, 0, 1000, 600, false, T0, DATE); return fr; };
  const OFF = ['mms', 'moon', 'jupiter', 'saturn', 'saturnRings', 'sun'];
  const ALL = ['earth', 'quake', 'kilauea', ...OFF];
  function fly(from, to, steps) {
    const S = landedAt('earth');
    S.worldDateMs = DATE;
    S.worldPlace = '__none__';
    flight.startFlight(S, from, T0 - 1e7); S.worldFlyMs = 0;              // landed at from
    flight.startFlight(S, to, T0);
    const len = flight.flightMs(S), out = [];
    for (let i = 0; i <= steps; i++) out.push(camAt(S, T0 + len * i / steps));
    return { S, len, cams: out };
  }

  test('a flight across the solar system: no jumps, never inside a body, lands centred', () => {
    const skyNow = sky.skyAt(DATE);
    const bodiesKm = [...skyNow.pos.entries()].map(([id, c]) => [id, c, id === 'earth' ? R_EARTH_KM : sky.radiusKm(id)]);
    for (const from of ALL) for (const to of ALL) {
      if (from === to) continue;
      const { cams } = fly(from, to, 600);
      let prev = null, turns = 0, lastSign = 0;
      for (const c of cams) {
        const e = eyeOf(c).eyeKm;
        for (const [id, cc, r] of bodiesKm) {
          const d = Math.hypot(e[0] - cc[0], e[1] - cc[1], e[2] - cc[2]);
          assert(d > r * 1.0005, from + ' to ' + to + ': inside ' + id);
        }
        if (prev) {
          const ratio = c.altKm / prev.altKm;
          assert(ratio < 1.25 && ratio > 0.8, from + ' to ' + to + ': the distance jumps by ' + ratio);
          const sgn = Math.sign(Math.round(Math.log(ratio) * 1e6));
          if (sgn !== 0 && lastSign !== 0 && sgn !== lastSign) turns++;
          if (sgn !== 0) lastSign = sgn;
        }
        prev = c;
      }
      assert(turns <= 1, from + ' to ' + to + ': out and back in once, not ' + turns + ' turns');
      // lands with the place dead centre
      const last = cams[cams.length - 1];
      const f = eyeOf(last);
      const la = last.lat * Math.PI / 180, lo = last.lon * Math.PI / 180, rr = last.rKm / R_EARTH_KM;
      const pt = { x: 0, y: 0, z: 0, front: false };
      frameMod.projectPoint(f, Math.cos(la) * Math.cos(lo) * rr, Math.cos(la) * Math.sin(lo) * rr, Math.sin(la) * rr, pt);
      near(pt.x, f.cx, 0.5, to + ' centred x'); near(pt.y, f.cy, 0.5, to + ' centred y');
    }
  });

  test('flight timing: an Earth hop takes the slider\'s length; a hop to Saturn is stretched, but not past 3x', () => {
    for (const [a, b] of [['earth', 'quake'], ['quake', 'kilauea'], ['kilauea', 'earth'], ['earth', 'kilauea']]) assert.equal(fly(a, b, 1).len, 12000, a + ' to ' + b);
    const sat = fly('earth', 'saturn', 1).len;
    assert(sat > 14000 && sat < 22000, 'Earth to Saturn takes ' + sat + ' ms');
    for (const a of ALL) for (const b of ALL) if (a !== b) assert(fly(a, b, 1).len <= 36000);
  });

  test('a planet grows from a point into its sphere, and the Earth hands over to the globe, with no pop', async () => {
    const solar = await imp('scenes/world/solar.js');
    const host = await imp('scenes/world/gpu.js');
    let prevS = 0, prevE = 0;
    for (let i = 0; i <= 1000; i++) {
      const px = 0.5 + i * 0.008;
      const s1 = solar.sphereShare(px), e1 = host.earthVisOf(px);
      assert(Math.abs(s1 - prevS) < 0.02 && Math.abs(e1 - prevE) < 0.02, 'continuous at ' + px + ' px');
      prevS = s1; prevE = e1;
    }
    assert.equal(solar.sphereShare(1), 0); assert.equal(solar.sphereShare(5), 1);
    assert.equal(host.earthVisOf(1), 0); assert.equal(host.earthVisOf(6), 1);
  });

  test('the MMS tetrahedron is regular, true size on arrival, spread only from afar', async () => {
    const mms = await imp('scenes/world/mms.js');
    const sk = sky.skyAt(DATE);
    const out = new Float64Array(12);
    mms.formationKm(MMS.edge_km, sk.mmsA, sk.mmsB, out);
    const P = i => [out[i * 3], out[i * 3 + 1], out[i * 3 + 2]];
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
      const a = P(i), b = P(j);
      near(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), MMS.edge_km, 1e-3, 'edge ' + i + j);
    }
    near(out[0] + out[3] + out[6] + out[9], 0, 1e-9, 'centred');
    // the formation's centre: apogee of the Phase 1 orbit, toward the Sun
    near(Math.hypot(...sk.mms), MMS.apogee_km, 1e-6, 'at apogee');
    const sunDir = sk.pos.get('sun');
    assert(sk.mms[0] * sunDir[0] + sk.mms[1] * sunDir[1] > 0, 'on the dayside');
    // at the arrival view, true size; from the Earth, spread up to the cap
    const k = Math.tan(20 * Math.PI / 180) / 300;
    assert.equal(mms.spreadAt(placeById('mms').viewKm, k, 100), 1);
    assert.equal(mms.spreadAt(80000, k, 100), 100);
    assert.equal(mms.spreadAt(80000, k, 1), 1);
    assert(mms.enlargeAt(60, k) > 1, 'a 3.5 m spacecraft is enlarged at 60 km');
  });

  // ---------- sound: by hand only ----------
  const clipsMod = await imp('scenes/world/clips.js');
  const { CLIPS, MATCH_LUFS } = places;

  test('with no press, no clip plays: at any place, along any flight, on load', () => {
    for (const from of ALL) for (const to of ALL) {
      if (from === to) continue;
      const S = landedAt('earth');
      S.worldDateMs = DATE; S.worldClip = ''; S.worldClipOn = false;
      flight.startFlight(S, from, T0 - 1e7); S.worldFlyMs = 0;
      flight.startFlight(S, to, T0);
      const len = flight.flightMs(S);
      for (const f of [0, 0.3, 0.7, 1, 2]) {
        const t = T0 + len * f;
        assert.equal(clipsMod.playingClip(S, t), null, from + ' to ' + to + ' at ' + f);
        for (const c of CLIPS) assert.equal(clipsMod.clipState(S, c.id, t), 'stopped');
      }
    }
  });

  test('play, pause, resume, and a clip ends by itself with no loop', () => {
    const S = { worldClip: '', worldClipOn: false, worldClipAt: 0, worldClipPos: 0 };
    const c = CLIPS.find(x => x.id === 'juno');
    clipsMod.pressClip(S, 'juno', T0);
    assert.equal(clipsMod.clipState(S, 'juno', T0 + 5000), 'playing');
    near(clipsMod.clipPosition(S, 'juno', T0 + 5000), 5, 1e-9, 'five seconds in');
    clipsMod.pressClip(S, 'juno', T0 + 5000);
    assert.equal(clipsMod.clipState(S, 'juno', T0 + 60000), 'paused');
    near(clipsMod.clipPosition(S, 'juno', T0 + 60000), 5, 1e-9, 'held where it paused');
    clipsMod.pressClip(S, 'juno', T0 + 60000);
    near(clipsMod.clipPosition(S, 'juno', T0 + 62000), 7, 1e-9, 'resumed where it was');
    const end = T0 + 60000 + (c.durationS - 5) * 1000;
    assert.equal(clipsMod.clipState(S, 'juno', end - 10), 'playing');
    assert.equal(clipsMod.clipState(S, 'juno', end + 10), 'stopped', 'it ends: no loop');
    clipsMod.pressClip(S, 'juno', end + 1000);
    near(clipsMod.clipPosition(S, 'juno', end + 1000), 0, 1e-9, 'a press after the end starts it again');
  });

  test('one clip at a time, and flying away does not stop one', () => {
    const S = landedAt('earth');
    S.worldDateMs = DATE; S.worldClip = ''; S.worldClipOn = false;
    clipsMod.pressClip(S, 'chorus', T0);
    clipsMod.pressClip(S, 'rings', T0 + 1000);
    assert.equal(clipsMod.clipState(S, 'chorus', T0 + 1500), 'stopped');
    assert.equal(clipsMod.playingClip(S, T0 + 1500).id, 'rings');
    flight.startFlight(S, 'jupiter', T0 + 2000);
    const mid = T0 + 2000 + flight.flightMs(S) / 2;
    assert.equal(clipsMod.playingClip(S, mid).id, 'rings', 'still playing mid-flight');
    assert.equal(clipsMod.playingClip(S, T0 + 2000 + flight.flightMs(S) + 1000).id, 'rings', 'and after landing elsewhere');
  });

  test('the clips are matched in loudness and the default is quiet', async () => {
    for (const c of CLIPS) {
      near(c.lufs + 20 * Math.log10(c.gain), MATCH_LUFS, 1e-9, c.id + ' matched');
      assert(c.gain < 1, c.id + ' is turned down, never up');
      assert(/NASA/.test(c.credit), c.id + ' credits NASA');
    }
    const peak = Math.max(...CLIPS.map(c => c.peakDb + 20 * Math.log10(c.gain * 0.4)));
    assert(peak <= -10, 'the loudest moment at the default volume: ' + peak.toFixed(1) + ' dBTP');
    const src = fs.readFileSync(path.join(ROOT, 'scenes/world/def.js'), 'utf8');
    assert.match(src, /worldSoundVol: 0\.4/);
    assert.doesNotMatch(src, /toggle\('worldSound'/, 'no Sound switch');
    assert.equal(placeById('earth').clip, 'chorus', 'the chorus sits under the Earth');
  });

  test('the sound part makes no sound until pressed, then plays the clip once through', async () => {
    const made = [];
    const fakeAudio = () => {
      const ac = {
        currentTime: 0,
        createBufferSource: () => { const s = { loop: null, connect() {}, disconnect() {}, start(at, off) { s.started = off; }, stop() { s.stopped = true; } }; made.push(s); return s; },
        createGain: () => ({ gain: { value: 0, setTargetAtTime() {} }, connect() {}, disconnect() {} }),
        decodeAudioData: async () => ({ duration: 10 })
      };
      return { context: () => ac, out: () => ({}) };
    };
    const S = { worldClip: '', worldClipOn: false, worldClipAt: 0, worldClipPos: 0, worldClipPressAt: 0, worldSoundVol: 0.4 };
    let now = T0;
    const ctx = { S, audio: fakeAudio(), clock: { now: () => now } };
    const shared = { now, sceneFade: 1, asset: p => p, wake() {} };
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    try {
      const snd = await imp('scenes/world/sound.js');
      const part = await snd.make(ctx, shared);
      for (let i = 0; i < 20; i++) { now += 100; shared.now = now; part.update(now, 0.1, 1); await new Promise(r => setTimeout(r, 1)); }
      assert.equal(made.length, 0, 'nothing plays with no press');
      clipsMod.pressClip(S, 'chorus', now);
      for (let i = 0; i < 10; i++) { now += 100; shared.now = now; part.update(now, 0.1, 1); await new Promise(r => setTimeout(r, 1)); }
      assert.equal(made.length, 1, 'one clip started by the press');
      assert.equal(made[0].loop, false, 'played once through');
      assert.equal(S.worldSoundCredit, 'NASA/University of Iowa');
      clipsMod.pressClip(S, 'chorus', now);
      now += 100; shared.now = now; part.update(now, 0.1, 1);
      assert.equal(made[0].stopped, true, 'pause stops it');
      assert.equal(S.worldSoundCredit, '', 'no credit while nothing plays');
    } finally { globalThis.fetch = realFetch; }
  });

  // ---------- the hand view ----------
  const handMod = await imp('scenes/world/hand.js');
  const mmsMod = await imp('scenes/world/mms.js');
  const framedOf = id => flight.placeCamera(placeById(id), flight.newCamera(), DATE);
  const handAt = (id, extra) => Object.assign(landedAt('earth'), { worldDateMs: DATE, worldPlace: id, worldFlyAt: 0, worldMmsSize: 600,
    worldHandYaw: 0, worldHandPitch: 0, worldHandZoom: 0 }, extra || {});
  const nudge = (S, dx, dy, wheel, pinch) => handMod.nudgeHand(S, placeById(S.worldPlace), framedOf(S.worldPlace), DATE, dx, dy, wheel, pinch, handMod.mmsNearKm(S));
  const eyeDistTo = (cam, c) => { const e = eyeOf(cam).eyeKm; return Math.hypot(e[0] - c[0], e[1] - c[1], e[2] - c[2]); };

  test('the wheel zooms the right way: deltaY < 0 comes closer, a pinch too', () => {
    for (const id of ['kilauea', 'jupiter', 'mms']) {
      const S = handAt(id);
      const d0 = camAt(S, T0).altKm;
      nudge(S, 0, 0, -120, false);
      assert(camAt(S, T0).altKm < d0, id + ': a slide up (deltaY < 0) zooms in');
      const S2 = handAt(id); nudge(S2, 0, 0, 120, false);
      assert(camAt(S2, T0).altKm > d0, id + ': a slide down zooms out');
      const S3 = handAt(id); nudge(S3, 0, 0, -10, true);
      assert(camAt(S3, T0).altKm < d0, id + ': a pinch out (ctrlKey, deltaY < 0) zooms in');
      // multiplicative: the same slide is the same ratio anywhere
      near(Math.log2(camAt(S, T0).altKm / d0), -120 * handMod.ZOOM_PER_PX, 1e-9, id + ' ratio');
    }
  });

  test('turning and tilting stay inside the place\'s limits, the place dead centre', () => {
    // a place on the Earth: never more than 75 degrees from straight down, never under the ground
    const S = handAt('kilauea');
    nudge(S, 400, 2000, -100000, false);
    const c = camAt(S, T0);
    assert(handMod.slantDeg(c) <= handMod.MAX_SLANT_DEG + 1e-6, 'slant ' + handMod.slantDeg(c));
    const e = eyeOf(c).eyeKm;
    assert(Math.hypot(e[0], e[1], e[2]) - R_EARTH_KM >= placeById('kilauea').groundKm - 1e-6, 'above the summit');
    // dragging back answers at once: the state was held at the limit
    const p0 = S.worldHandPitch; nudge(S, 0, -10, 0, false);
    assert(S.worldHandPitch < p0, 'no dead zone past the limit');
    // a body: never inside it, never past the far limit, never over its pole
    for (const id of ['saturn', 'jupiter', 'moon', 'sun', 'saturnRings']) {
      const Sin = handAt(id); nudge(Sin, 0, 0, -1e6, false);
      const cin = camAt(Sin, T0);
      assert(eyeDistTo(cin, sky.centreKm(placeById(id).body, DATE)) >= sky.radiusKm(placeById(id).body) * handMod.BODY_CLEAR * 0.999, id + ' outside the body');
      const Sout = handAt(id); nudge(Sout, 0, 0, 1e6, false);
      near(camAt(Sout, T0).altKm / framedOf(id).altKm, handMod.FAR_RATIO, 1e-6, id + ' far limit');
      const Sp = handAt(id); nudge(Sp, 0, 1e5, 0, false);
      const v = camAt(Sp, T0);
      const ax = sky.skyAt(DATE).eclNorth, la = v.vLat * Math.PI / 180, lo = v.vLon * Math.PI / 180;
      const el = Math.asin(Math.cos(la) * Math.cos(lo) * ax[0] + Math.cos(la) * Math.sin(lo) * ax[1] + Math.sin(la) * ax[2]) * 180 / Math.PI;
      assert(Math.abs(el) <= handMod.PITCH_LIMIT_DEG + 1e-6, id + ' short of the pole: ' + el);
    }
    // the MMS formation: never into it
    const M = handAt('mms'); nudge(M, 0, 0, -1e6, false);
    assert(camAt(M, T0).altKm >= handMod.mmsNearKm(M) - 1e-6, 'outside the formation');
    // orbiting keeps the place at the centre (open focus)
    for (const id of ['kilauea', 'saturn', 'mms']) {
      const O = handAt(id); nudge(O, 137, -60, -200, false);
      const cam = camAt(O, T0), f = eyeOf(cam);
      const la = cam.lat * Math.PI / 180, lo = cam.lon * Math.PI / 180, rr = cam.rKm / R_EARTH_KM;
      const pt = { x: 0, y: 0, z: 0, front: false };
      frameMod.projectPoint(f, Math.cos(la) * Math.cos(lo) * rr, Math.cos(la) * Math.sin(lo) * rr, Math.sin(la) * rr, pt);
      near(pt.x, f.cx, 0.5, id + ' centred x'); near(pt.y, f.cy, 0.5, id + ' centred y');
    }
  });

  test('the hand view survives a slider change, and clearing it leaves the landing pose untouched', () => {
    const S = handAt('jupiter');
    nudge(S, 50, 30, -80, false);
    const turned = camAt(S, T0);
    S.worldFlySec = 90; S.worldMmsSize = 3000; S.worldSoundVol = 1;
    assert.deepEqual(camAt(S, T0), turned, 'a slider moved: the view stays');
    S.worldHandYaw = 0; S.worldHandPitch = 0; S.worldHandZoom = 0;
    assert.deepEqual(camAt(S, T0), framedOf('jupiter'), 'cleared: exactly the framed view');
  });

  test('a new flight starts from the hand view with no jump, clears it, and lands framed', () => {
    for (const [from, to] of [['kilauea', 'quake'], ['saturn', 'jupiter'], ['mms', 'earth']]) {
      const S = handAt(from);
      nudge(S, -90, 45, -150, false);
      const before = camAt(S, T0);
      assert.equal(flight.startFlight(S, to, T0), true);
      assert(handMod.handIsZero(S), 'the offsets are cleared');
      const after = camAt(S, T0);
      const e0 = eyeOf(before).eyeKm.slice(), e1 = eyeOf(after).eyeKm;
      near(Math.hypot(e0[0] - e1[0], e0[1] - e1[1], e0[2] - e1[2]), 0, 1e-6 * Math.hypot(...e0) + 1e-6, from + ': no jump at takeoff');
      const landed = camAt(S, T0 + flight.flightMs(S) + 1);
      assert.deepEqual(landed, framedOf(to), to + ': lands framed');
    }
  });

  test('pressing the place you are at brings back its framed view; with no hand view it does nothing', () => {
    const S = handAt('saturn');
    assert.equal(flight.startFlight(S, 'saturn', T0), false, 'already framed: nothing');
    nudge(S, 200, -40, 300, false);
    assert.equal(flight.startFlight(S, 'saturn', T0), true, 'turned by hand: flies back');
    assert.deepEqual(camAt(S, T0 + flight.flightMs(S) + 1), framedOf('saturn'));
  });

  test('through the host: a drag turns the view once landed, and is ignored in the air', async () => {
    const r = await runScene({ place: 'earth' });
    const S = r.S;
    S.worldDateMs = DATE; S.worldHandYaw = 0; S.worldHandPitch = 0; S.worldHandZoom = 0;
    // a stand-in for the UI toolkit: the whole field is ours, held down
    const ui = { width: 800, height: 600, t: 0, pointerX: 400, pointerY: 300, wheelDY: 0, wheelCtrl: false,
      pressed: false, hover: true, released: false, id: () => 7, text: null, dl: null,
      interact() { ui.pressed = ui.down; ui.hover = true; ui.released = ui.up; return false; }, down: false, up: false };
    const drag = (dx, n) => { ui.down = true; for (let i = 0; i < n; i++) { ui.t += 16; ui.pointerX += dx; r.inst.ui(ui, null); } ui.down = false; ui.up = true; ui.t += 16; r.inst.ui(ui, null); ui.up = false; };
    // in the air: Earth to the quake, begun at the scene's clock
    flight.startFlight(S, 'quake', T0);
    const lands = flight.arrivalAt(S);
    drag(10, 10);
    assert(handMod.handIsZero(S), 'ignored while flying');
    assert.equal(flight.arrivalAt(S), lands, 'the landing time untouched');
    // landed (the fake clock stands at T0: make the flight a finished one)
    S.worldFlyAt = T0 - 60000;
    drag(10, 10);
    assert(S.worldHandYaw < 0, 'a drag to the right turns the view: ' + S.worldHandYaw);
    ui.wheelDY = -100; ui.t += 16; r.inst.ui(ui, null); ui.wheelDY = 0;
    assert(S.worldHandZoom < 0, 'the wheel zooms in');
  });

  test('MMS on arrival: the formation fills a third to a half of the view, each spacecraft plainly drawn, the note truthful', () => {
    const S = handAt('mms');
    const k = Math.tan(20 * Math.PI / 180) / 300;   // a 600 px tall view
    const dist = placeById('mms').viewKm;
    const shortKm = 2 * Math.tan(20 * Math.PI / 180) * dist;
    const span = MMS.edge_km * Math.sqrt(2) / shortKm;   // a tetrahedron's widest face-on extent ~ edge x sqrt(2)
    assert(span >= 0.33 && span <= 0.75, 'formation spans ' + span.toFixed(2) + ' of the view');
    const bodyPx = 0.0035 * S.worldMmsSize / (dist * k);
    assert(bodyPx >= 15, 'each body ' + bodyPx.toFixed(1) + ' px across at the default size');
    for (const v of [1.3, 2, 4, 7, 12, 33, 100, 250, 594, 600, 1234, 5000]) {
      const n = +/about ([\d.]+)x/.exec(mmsMod.sizeText(v))[1];
      assert(n / v < 1.42 && v / n < 1.42, v + ' named as about ' + n);
      const m = +/about ([\d.]+)x/.exec(mmsMod.spreadText(v))[1];
      assert(m / v < 1.42 && v / m < 1.42);
    }
    assert.equal(mmsMod.spreadAt(dist * handMod.FAR_RATIO, k, 100), 1, 'zooming out by hand keeps the true spacing');
  });

  test('the slides hook changes nothing unless the World screen is on, fresh and growing', () => {
    const r = run('slides', ['--experimental-vm-modules']);
    assert(Array.isArray(r.base) && r.base.length === 8);
    assert.equal(r.base[5], 0);
    assert.deepEqual(r.offScene, r.base, 'scene off');
    assert.deepEqual(r.offPart, r.base, 'Video from place off');
    assert.deepEqual(r.stale, r.base, 'a stale anchor');
    assert.deepEqual(r.grown, r.base, 'fully grown');
    // half grown: half way from the point to the centre, half way in size
    const [x, y, w, h, a, bars] = r.half;
    const W0 = r.base[2], H0 = r.base[3];
    const sc = 100 / W0 + (1 - 100 / W0) * 0.5;
    near(w, W0 * sc, 1e-3, 'width'); near(h, H0 * sc, 1e-3, 'height');
    near(x + w / 2, 200 + (500 - 200) * 0.5, 1e-3, 'centre x'); near(y + h / 2, 300 + (400 - 300) * 0.5, 1e-3, 'centre y');
    near(a, r.base[4], 1e-6, 'alpha full past a quarter');
    assert.equal(bars, 1, 'no bars round a growing picture');
    // at the point: the small frame, unseen
    near(r.point[2], 100, 1e-3, 'small width at the point');
    near(r.point[0] + r.point[2] / 2, 200, 1e-3, 'at the point');
    assert.equal(r.point[4], 0);
  });
}
