// The scene registry (core/scenes.js), checked without a browser:
//
//   - With no scene on the page (a normal address: the example is hidden),
//     the saved records and the broadcast's state message carry nothing new:
//     a page with a scene registered differs from it only by that scene's
//     own keys, appended at the end, byte for byte otherwise.
//   - A fake scene's state round-trips through save, load, a snapshot and a
//     follower's apply (presets.js replayHolding, as core/broadcast.js does),
//     clamped on the way in.
//   - A scene's machine key never appears in a preset (a snapshot), a
//     Journey step or the broadcast's state, and a follower's apply leaves it.
//   - Every scene in the manifest, all enabled at once (?scenes=all), is
//     well formed: none refused, no control id, section or state key taken
//     twice or taken from the app, and each folder's gpu.js exports create.
//
// Each case runs in a fresh process, since the registry is fixed the first
// time it is read. Run: node --test tools/scenes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = fileURLToPath(import.meta.url);
const ROOT = path.join(path.dirname(HERE), '..');
const CASE = process.env.SCENES_TEST_CASE;

// ---------- the child: one case, its findings printed as JSON ----------
async function child(kind) {
  const noop = () => {};
  const any = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : any, apply: () => any, construct: () => any, set: () => true });
  const ls = new Map();
  try { Object.defineProperty(globalThis, 'localStorage', { value: { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: () => null, length: 0 }, configurable: true, writable: true }); } catch (e) {}
  globalThis.window ??= globalThis; globalThis.addEventListener ??= noop; globalThis.removeEventListener ??= noop; globalThis.dispatchEvent ??= () => true;
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener: noop });
  globalThis.document ??= any; globalThis.requestAnimationFrame ??= noop;
  const search = kind === 'all' ? '?scenes=all' : kind === 'example' ? '?scenes=example' : '';
  try { Object.defineProperty(globalThis, 'location', { value: { search, hostname: 'localhost', href: 'http://localhost/' + search }, configurable: true, writable: true }); } catch (e) {}
  for (const k of ['AudioContext', 'Worker', 'BroadcastChannel', 'ResizeObserver', 'Image', 'Audio', 'OffscreenCanvas', 'MessageChannel', 'AudioWorkletNode', 'GainNode', 'OscillatorNode', 'MediaStream', 'IntersectionObserver', 'MutationObserver', 'PointerEvent', 'KeyboardEvent', 'CustomEvent', 'FontFace', 'screen', 'visualViewport']) globalThis[k] ??= any;
  const ri = globalThis.setInterval; globalThis.setInterval = (f, ms) => { const t = ri(f, ms); t?.unref?.(); return t; };
  const rt = globalThis.setTimeout; globalThis.setTimeout = (f, ms) => { const t = rt(f, ms); t?.unref?.(); return t; };
  const imp = s => import(pathToFileURL(path.join(ROOT, s)).href);

  const scenes = await imp('core/scenes.js');
  if (kind === 'fake') {
    scenes.defineScene({
      id: 'fake', label: 'Fake', slot: 'over',
      state: { fakeOn: false, fakeLevel: 0.5, fakeMode: 'a', fakeAt: 0, fakeRes: 1 },
      ranges: { fakeLevel: [0, 1], fakeMode: ['a', 'b'], fakeRes: [0.5, 2] },
      machine: ['fakeRes'],
      controls: ctx => [
        { id: 'fakeLevel', label: 'Level', kind: 'slider', min: 0, max: 100, step: 1, def: 50,
          get: S => Math.round(S.fakeLevel * 100), set: (S, p) => { S.fakeLevel = p / 100; ctx.save(); }, formatAt: p => p + '%' },
        { id: 'fakeMode', label: 'Mode', kind: 'segment',
          options: [{ value: 'a', label: 'A', domId: null }, { value: 'b', label: 'B', domId: null }],
          get: S => S.fakeMode, set: (S, v) => { S.fakeMode = v; ctx.save(); } },
        { id: 'fakeRes', label: 'Resolution', kind: 'slider', min: 50, max: 200, step: 1, def: 100,
          get: S => Math.round(S.fakeRes * 100), set: (S, p) => { S.fakeRes = p / 100; ctx.save(); }, formatAt: p => p + '%' }
      ],
      load: () => Promise.reject(new Error('never loaded in a test'))
    });
  }
  const schema = await imp('core/schema.js');
  const store = await imp('core/store.js');
  const presets = await imp('core/presets.js');
  const { S } = await imp('js/state.js');
  const mem = new Map();
  store.initStore({ get: k => mem.get(k) ?? null, set: (k, v) => mem.set(k, v) });
  store.load();
  const wire = () => JSON.stringify({ t: 'state', run: true, snap: store.wireSettings() });
  const records = () => {
    store.save(); store.flush();
    const o = {};
    for (const [k, v] of mem) o[k] = k === 'openfocus.v1' ? v.replace(/"_v1w":"[^"]*"/, '"_v1w":""') : v;
    return o;
  };
  const out = {
    active: scenes.activeScenes().map(s => s.id), problems: scenes.sceneProblems(),
    controlIds: schema.CONTROLS.map(c => c.id), sectionIds: schema.SECTIONS.map(s => s.id),
    sceneKeys: scenes.activeScenes().flatMap(s => Object.keys(s.state)),
    wire0: wire(), snap0: JSON.stringify(store.snapshot()), records0: records(), sKeys: Object.keys(S)
  };
  if (kind === 'fake') {
    const ctl = schema.byId;
    out.defaults = { fakeOn: S.fakeOn, fakeLevel: S.fakeLevel, fakeMode: S.fakeMode, fakeAt: S.fakeAt, fakeRes: S.fakeRes };
    out.machine = { fakeRes: presets.machineControl(ctl('fakeRes')), fakeLevel: presets.machineControl(ctl('fakeLevel')), fakeOn: presets.machineControl(ctl('fakeOn')) };
    out.onRow = { kind: ctl('fakeOn') && ctl('fakeOn').kind, section: ctl('fakeOn') && ctl('fakeOn').section };
    // a hand moves the scene, and a moment is stamped
    ctl('fakeOn').set(S, true); ctl('fakeLevel').set(S, 80); ctl('fakeMode').set(S, 'b'); ctl('fakeRes').set(S, 150);
    S.fakeAt = 1765800000000;
    out.records1 = records();
    out.wire1 = wire();
    out.snap1 = JSON.stringify(store.snapshot());
    // load: scramble S, then read the records back
    S.fakeOn = false; S.fakeLevel = 0.1; S.fakeMode = 'a'; S.fakeAt = 0; S.fakeRes = 1;
    store.load();
    out.loaded = { fakeOn: S.fakeOn, fakeLevel: S.fakeLevel, fakeMode: S.fakeMode, fakeAt: S.fakeAt, fakeRes: S.fakeRes };
    // a follower's apply of the state message, as core/broadcast.js does
    const snap = JSON.parse(out.wire1).snap;
    S.fakeOn = false; S.fakeLevel = 0.1; S.fakeMode = 'a'; S.fakeAt = 0; S.fakeRes = 0.7;
    presets.replayHolding(snap, 0, null);
    out.followed = { fakeOn: S.fakeOn, fakeLevel: S.fakeLevel, fakeMode: S.fakeMode, fakeAt: S.fakeAt, fakeRes: S.fakeRes };
    // out of range and malformed values from the wire
    const bad = JSON.parse(out.wire1).snap;
    bad.v1extra.fakeLevel = 5; bad.v1extra.fakeMode = 'zzz'; bad.v1extra.fakeOn = 'yes'; bad.v1extra.fakeRes = 1.9;
    presets.replayHolding(bad, 0, null);
    out.clamped = { fakeOn: S.fakeOn, fakeLevel: S.fakeLevel, fakeMode: S.fakeMode, fakeRes: S.fakeRes };
    // a Journey step taken now
    const journey = await imp('core/journey.js');
    journey.journeyAddStep();
    const jd = JSON.parse(journey.journeyExport().json);
    out.step = jd.steps[jd.steps.length - 1].overrides;
  }
  // exit only once the pipe has taken it all (a large write is async)
  process.stdout.write('\n@@' + JSON.stringify(out) + '\n', () => process.exit(0));
}
if (CASE) await child(CASE);

// ---------- the parent: run each case and judge it ----------
function run(kind) {
  const r = spawnSync(process.execPath, ['--no-warnings', HERE], { env: { ...process.env, SCENES_TEST_CASE: kind }, encoding: 'utf8', maxBuffer: 64 << 20 });
  const at = r.stdout.lastIndexOf('\n@@');
  if (at < 0) throw new Error('case ' + kind + ' printed no result:\n' + r.stdout.slice(-2000) + '\n' + r.stderr.slice(-4000));
  return JSON.parse(r.stdout.slice(at + 3));
}
const cache = new Map();
const get = kind => { if (!cache.has(kind)) cache.set(kind, run(kind)); return cache.get(kind); };

// The same message with one scene's keys taken out of v1extra (and out of
// the extra record), so what is left can be compared byte for byte.
function without(json, keys) {
  const o = JSON.parse(json);
  const x = o.snap ? o.snap.v1extra : o.v1extra !== undefined ? o.v1extra : o;
  for (const k of keys) delete x[k];
  return JSON.stringify(o);
}

if (!CASE) {
  test('a normal page has no scene, and the example is not on it', () => {
    const e = get('empty');
    assert.deepEqual(e.active, []);
    assert.deepEqual(e.problems, []);
    assert.ok(!e.controlIds.some(id => id.startsWith('example')), 'no example row');
    assert.ok(!e.wire0.includes('"example'), 'no example state on the wire');
    assert.ok(!Object.keys(e.records0).includes('signal.v1.scenes'), 'no scene machine record written');
  });

  test('a registered scene adds its own keys at the end and changes no other byte', () => {
    const e = get('empty'), f = get('fake');
    const fakeShared = ['fakeOn', 'fakeLevel', 'fakeMode', 'fakeAt'];
    assert.deepEqual(f.active, ['fake']);
    assert.equal(without(f.wire0, fakeShared), e.wire0, 'the state message, the scene\'s keys aside');
    assert.equal(without(f.snap0, fakeShared), e.snap0, 'the snapshot (a preset), the scene\'s keys aside');
    assert.equal(f.records0['openfocus.v1'], e.records0['openfocus.v1'], 'the shared record is untouched');
    assert.equal(without(f.records0['signal.v1.extra'], fakeShared), e.records0['signal.v1.extra'], 'the extra record, the scene\'s keys aside');
    // appended last, in the scene's own order
    const xk = Object.keys(JSON.parse(f.wire0).snap.v1extra);
    assert.deepEqual(xk.slice(-4), fakeShared);
    // its rows come last in the schema, after every old one
    assert.deepEqual(f.controlIds.slice(0, e.controlIds.length), e.controlIds);
    assert.deepEqual(f.controlIds.slice(e.controlIds.length), ['fakeOn', 'fakeLevel', 'fakeMode', 'fakeRes']);
    assert.deepEqual(f.onRow, { kind: 'toggle', section: 'fake' });
    assert.ok(f.sectionIds.includes('fake'));
  });

  test('a scene round-trips through save, load, snapshot and a follower\'s apply', () => {
    const f = get('fake');
    assert.deepEqual(f.defaults, { fakeOn: false, fakeLevel: 0.5, fakeMode: 'a', fakeAt: 0, fakeRes: 1 });
    const x = JSON.parse(f.records1['signal.v1.extra']);
    assert.equal(x.fakeOn, true); assert.equal(x.fakeLevel, 0.8); assert.equal(x.fakeMode, 'b'); assert.equal(x.fakeAt, 1765800000000);
    assert.deepEqual(f.loaded, { fakeOn: true, fakeLevel: 0.8, fakeMode: 'b', fakeAt: 1765800000000, fakeRes: 1.5 });
    const w = JSON.parse(f.wire1).snap.v1extra;
    assert.equal(w.fakeLevel, 0.8); assert.equal(w.fakeAt, 1765800000000);
    // the follower takes the scene, and keeps its own machine setting
    assert.deepEqual(f.followed, { fakeOn: true, fakeLevel: 0.8, fakeMode: 'b', fakeAt: 1765800000000, fakeRes: 0.7 });
    // clamped into range; a value of the wrong kind or outside its list is passed over
    assert.deepEqual(f.clamped, { fakeOn: true, fakeLevel: 1, fakeMode: 'b', fakeRes: 0.7 });
  });

  test('a machine key rides no preset, Journey step or broadcast', () => {
    const f = get('fake');
    assert.deepEqual(f.machine, { fakeRes: true, fakeLevel: false, fakeOn: false });
    assert.ok(!f.wire1.includes('fakeRes'), 'not in the state message');
    assert.ok(!f.snap1.includes('fakeRes'), 'not in a snapshot, which is what a preset stores');
    assert.ok(!f.records1['signal.v1.extra'].includes('fakeRes'), 'not in the extra record');
    assert.equal(JSON.parse(f.records1['signal.v1.scenes']).fakeRes, 1.5, 'kept in the scenes\' own record');
    assert.ok(f.step && typeof f.step === 'object', 'a Journey step was taken');
    assert.equal(f.step.fakeLevel, 100, 'the step holds the scene\'s rows (as the clamp above left it)');
    assert.ok(!('fakeRes' in f.step), 'and not its machine row');
  });

  test('the example scene shows only when the address asks', () => {
    const x = get('example');
    assert.deepEqual(x.active, ['example']);
    assert.ok(x.controlIds.includes('exampleOn') && x.controlIds.includes('exampleSize'));
    const ex = JSON.parse(x.wire0).snap.v1extra;
    assert.equal(ex.exampleOn, false, 'off by default');
    assert.equal(ex.exampleSize, 0.35);
  });

  test('every scene in the manifest is well formed', () => {
    const e = get('empty'), a = get('all');
    assert.deepEqual(a.problems, [], 'no definition was refused');
    const dup = a.controlIds.filter((id, i) => a.controlIds.indexOf(id) !== i);
    assert.deepEqual(dup, [], 'no control id twice');
    const dupS = a.sectionIds.filter((id, i) => a.sectionIds.indexOf(id) !== i);
    assert.deepEqual(dupS, [], 'no section id twice');
    const taken = new Set(e.sKeys);
    assert.deepEqual(a.sceneKeys.filter(k => taken.has(k)), [], 'no scene state key is already a field of the app');
    // every scene folder in the manifest has both halves
    const manifest = fs.readFileSync(path.join(ROOT, 'scenes/index.js'), 'utf8');
    for (const m of manifest.matchAll(/^import '\.\/([^/']+)\/def\.js';/gm)) {
      const gpu = path.join(ROOT, 'scenes', m[1], 'gpu.js');
      assert.ok(fs.existsSync(gpu), 'scenes/' + m[1] + '/gpu.js exists');
      assert.match(fs.readFileSync(gpu, 'utf8'), /export\s+(async\s+)?function\s+create\s*\(/, 'scenes/' + m[1] + '/gpu.js exports create');
    }
    for (const id of a.active) assert.ok(a.sectionIds.includes(id), id + ' has its drawer section');
  });
}
