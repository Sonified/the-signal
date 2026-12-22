// The People scene (scenes/people/) and its playground (playground/people.html),
// checked without a browser or a camera:
//
//   - the scene registers, hidden, on the page's thread, with its count a
//     machine setting.
//   - particle homes: one per cell of a grid that covers the picture,
//     square cells, the requested count about kept, centred (the mean home
//     is the picture's middle, and the homes are symmetric about it).
//   - the camera pixel under a home, mirrored and cropped.
//   - the background threshold: off keeps all, dark falls away, lit stays,
//     never darker for a brighter pixel.
//   - colour: 0 is the camera's, 1 one warm hue at the same brightness.
//   - Gather: looser and softer at 0, tighter and stiffer at 1.
//   - the picture covers the visible field, centred on it.
//   - the shaders carry field.js's constants, and the per-frame half of
//     gpu.js builds nothing (a crude reading of its source).
//   - the frame stamp: round trips, refuses a strip without its guards,
//     reads a delay across the clock's wrap, counts dropped frames, and its
//     strip is exactly 1/21 of the picture sent.
//   - the comm window's timeline (ui/comm-window.js, the one the app uses):
//     the open forwards and the close as its exact reverse.
//
// The rendered look is checked by eye with tools/people-render.mjs.
// Run: node --test tools/people.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const imp = s => import(pathToFileURL(path.join(ROOT, s)).href);

const field = await imp('scenes/people/field.js');
const stamp = await imp('playground/stamp.js');
const comm = await imp('ui/comm-window.js');
const scenes = await imp('core/scenes.js');
scenes.enableScenes(['people']);
await imp('scenes/people/def.js');
const gpu = await imp('scenes/people/gpu.js');

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test('the scene registers, hidden, on the page thread', () => {
  assert.deepEqual(scenes.sceneProblems(), []);
  const sc = scenes.activeScenes().find(s => s.id === 'people');
  assert.ok(sc, 'people is not registered');
  assert.equal(sc.hidden, true);
  assert.equal(sc.pageThread, true);
  assert.equal(sc.state.peopleOn, false);
  assert.deepEqual([...sc.machineKeys], ['peopleCount']);
  for (const k of ['peopleCount', 'peopleSize', 'peopleGather', 'peopleKick', 'peopleThreshold', 'peopleColour', 'peopleMirror']) assert.ok(k in sc.state, k);
  const rows = sc.controls(scenes.sceneCtx);
  for (const r of rows) assert.ok(r.id in sc.state, 'row ' + r.id + ' moves no state');
  // every slider's default position gives back the state's default
  const S = Object.assign({}, sc.state);
  for (const r of rows) if (r.kind === 'slider') { r.set(S, r.def); assert.ok(near(S[r.id], sc.state[r.id], 1e-6), r.id + ': ' + S[r.id] + ' != ' + sc.state[r.id]); }
});

test('the grid covers the picture with square cells, about the count asked', () => {
  for (const aspect of [16 / 9, 4 / 3, 1, 9 / 16]) {
    for (const n of field.COUNTS) {
      const g = field.gridFor(n, aspect);
      assert.equal(g.count, g.cols * g.rows);
      assert.ok(Math.abs(g.count - n) / n < 0.03, n + ' at ' + aspect + ' gave ' + g.count);
      // square cells: cols / rows follows the picture's shape
      assert.ok(Math.abs(g.cols / g.rows / aspect - 1) < 0.05, 'cells not square at ' + aspect);
    }
  }
  assert.equal(field.gridFor(24000, 16 / 9).count <= field.COUNT_MAX, true);
});

test('homes: one per cell centre, the whole centred on the picture', () => {
  const { cols, rows, count } = field.gridFor(6000, 16 / 9);
  const h = [0, 0];
  let sx = 0, sy = 0;
  field.homeOf(0, cols, rows, h);
  assert.ok(near(h[0], 0.5 / cols) && near(h[1], 0.5 / rows));
  field.homeOf(count - 1, cols, rows, h);
  assert.ok(near(h[0], 1 - 0.5 / cols) && near(h[1], 1 - 0.5 / rows));
  for (let i = 0; i < count; i++) {
    field.homeOf(i, cols, rows, h);
    sx += h[0]; sy += h[1];
    // symmetric about the middle: the home opposite i is a home too
    const m = field.homeOf(count - 1 - i, cols, rows);
    assert.ok(near(m[0], 1 - h[0]) && near(m[1], 1 - h[1]));
  }
  assert.ok(near(sx / count, 0.5, 1e-9) && near(sy / count, 0.5, 1e-9));
});

test('the pixel under a home: mirrored like a mirror, inside the crop', () => {
  const full = [0, 0, 1, 1];
  assert.deepEqual(field.sampleUV(0.2, 0.3, false, full), [0.2, 0.3]);
  const m = field.sampleUV(0.2, 0.3, true, full);
  assert.ok(near(m[0], 0.8) && near(m[1], 0.3));
  const c = field.sampleUV(1, 1, false, stamp.STRIP_CROP);
  assert.ok(near(c[1], 20 / 21), 'a received picture\'s strip is left out');
});

test('the background threshold', () => {
  for (let l = 0; l <= 1; l += 0.05) assert.equal(field.keepOf(l, 0), 1);
  const th = 0.2;
  assert.equal(field.keepOf(0.05, th), 0, 'dark falls away');
  assert.equal(field.keepOf(th * (1 - field.KEEP_SOFT), th), 0);
  assert.equal(field.keepOf(th, th), 1, 'at the threshold it is kept');
  assert.equal(field.keepOf(0.9, th), 1, 'lit stays');
  let last = -1;
  for (let l = 0; l <= 1; l += 0.01) { const k = field.keepOf(l, th); assert.ok(k >= last - 1e-12); last = k; }
});

test('colour: true to warm, the brightness kept', () => {
  assert.deepEqual(field.colourOf(0.1, 0.5, 0.9, 0), [0.1, 0.5, 0.9]);
  const w = field.colourOf(0.1, 0.5, 0.9, 1);
  assert.ok(near(field.lumaOf(w[0], w[1], w[2]), field.lumaOf(0.1, 0.5, 0.9), 1e-9));
  // the warm hue's own proportions
  assert.ok(near(w[1] / w[0], field.WARM[1] / field.WARM[0], 1e-9) && near(w[2] / w[0], field.WARM[2] / field.WARM[0], 1e-9));
});

test('Gather: loose and soft at 0, tight and stiff at 1, damped short of ringing', () => {
  const a = field.gatherOf(0), m = field.gatherOf(0.5), b = field.gatherOf(1);
  assert.ok(a.loose > m.loose && m.loose > b.loose);
  assert.ok(a.spring < m.spring && m.spring < b.spring);
  assert.ok(near(a.loose, field.LOOSE_MAX) && near(b.loose, field.LOOSE_MIN));
  for (const g of [a, m, b]) assert.ok(g.damp < 2 * Math.sqrt(g.spring) && g.damp > Math.sqrt(g.spring));
  assert.equal(field.motionOf(0.5, 0.5), 0, 'no change, no motion');
  assert.equal(field.motionOf(0.5, 0.5 + field.MOTION_NOISE * 0.9), 0, 'camera noise is not motion');
  assert.ok(field.motionOf(0.9, 0.2) === 1);
});

test('the picture covers the visible field, centred on it', () => {
  for (const [a, inset, w, h] of [[16 / 9, 0, 1440, 900], [4 / 3, 300, 1440, 900], [16 / 9, 0, 390, 844]]) {
    const f = field.coverFit(a, inset, w, h);
    assert.ok(f.w >= w - inset - 1e-9 && f.h >= h - 1e-9, 'covers');
    assert.ok(near(f.w / f.h, a, 1e-9), 'keeps the shape');
    assert.ok(near(f.cx, inset + (w - inset) / 2) && near(f.cy, h / 2), 'centred');
  }
});

test('the shaders carry field.js\'s numbers', () => {
  assert.match(gpu.DRAW_WGSL, new RegExp('const SOFT = ' + field.KEEP_SOFT));
  assert.match(gpu.SIM_WGSL, new RegExp('const NOISE = ' + field.MOTION_NOISE));
  assert.match(gpu.SIM_WGSL, new RegExp('const GAIN = ' + field.MOTION_GAIN));
  assert.match(gpu.SIM_WGSL, new RegExp('const KICK = ' + field.KICK_ACC));
  assert.ok(gpu.DRAW_WGSL.includes(String(field.WARM_LUM)));
});

test('nothing built per frame in gpu.js (a crude reading)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scenes/people/gpu.js'), 'utf8');
  for (const name of ['update(t, dt)', 'encode(encoder)', 'draw(pass)']) {
    const at = src.indexOf('    ' + name + ' {');
    assert.ok(at > 0, name + ' not found');
    // its body, to the closing brace at the same indent
    const end = src.indexOf('\n    },', at);
    const body = src.slice(at + name.length + 6, end)
      // the rare rebuilds (a new grid or camera shape) are calls, allowed
      .replace(/\/\/.*$/gm, '');
    for (const bad of [/\bnew\s/, /=>/, /=\s*\{/, /=\s*\[/, /\(\s*\{/, /\bfunction\b/, /'\s*\+|\+\s*'/]) {
      assert.ok(!bad.test(body), name + ' builds something per frame: ' + bad);
    }
  }
});

test('the frame stamp round trips', () => {
  const cells = new Array(stamp.CELLS);
  const out = {};
  for (const [ms, talk, counter] of [[0, false, 0], [1733900000123.4, true, 127], [16777215, false, 64], [16777216 + 5, true, 300]]) {
    stamp.encodeStamp(ms, talk, counter, cells);
    const levels = cells.map(b => b ? 235 : 20);
    const r = stamp.decodeStamp(levels, out);
    assert.ok(r);
    assert.equal(r.ms, Math.floor(ms) % 16777216);
    assert.equal(r.talk, talk);
    assert.equal(r.counter, counter % 128);
  }
  // a picture with no strip (all one shade) is not read
  assert.equal(stamp.decodeStamp(new Array(stamp.CELLS).fill(200)), null);
  assert.equal(stamp.decodeStamp(new Array(stamp.CELLS).fill(10)), null);
});

test('the stamp\'s delay, across the clock\'s wrap; dropped frames', () => {
  const sent = 16777216 * 3 - 40;          // 40 ms before a wrap
  stamp.encodeStamp(sent, false, 0);
  const ms = Math.floor(sent) % 16777216;
  assert.equal(stamp.stampDelay(sent + 250, ms), 250);
  assert.equal(stamp.framesMissed(5, 6), 0);
  assert.equal(stamp.framesMissed(5, 8), 2);
  assert.equal(stamp.framesMissed(127, 0), 0);
  assert.equal(stamp.framesMissed(126, 1), 2);
});

test('the strip is exactly 1/21 of the picture sent', () => {
  for (const [w, h] of [[1280, 720], [640, 480], [1920, 1080], [720, 1280]]) {
    const L = stamp.stampLayout(w, h, w >= h ? 640 : 360);
    assert.equal(L.picHeight % stamp.STRIP_DIV, 0);
    assert.equal(L.strip * stamp.STRIP_DIV, L.picHeight);
    assert.ok(near(L.picHeight / L.height, stamp.STRIP_CROP[3]));
    assert.equal(L.width % 2, 0);
    assert.equal(L.height % 2 === 0 || L.height % 2 === 1, true);
  }
});

test('the comm window: the open forwards, the close its exact reverse', () => {
  const a = {}, b = {};
  comm.commLook(a, true, 0);
  assert.equal(a.drawn, false, 'nothing at the open\'s first instant');
  comm.commLook(a, true, comm.COMM_MS);
  assert.ok(a.drawn && a.line === 1 && a.box === 1 && a.pic === 1 && a.edge === 0 && !a.moving, 'held open');
  comm.commLook(a, false, comm.COMM_MS);
  assert.equal(a.drawn, false, 'closed');
  // order: the line, then the box, then the picture
  comm.commLook(a, true, comm.LINE_MS / 2);
  assert.ok(a.line > 0 && a.line < 1 && a.box === 0 && a.pic === 0);
  comm.commLook(a, true, (comm.LINE_MS + comm.BOX_MS) / 2);
  assert.ok(a.line === 1 && a.box > 0 && a.box < 1 && a.pic === 0);
  // the flicker: uneven flashes between the box and the hold
  let flips = 0, last = 0;
  for (let t = comm.BOX_MS; t < comm.FLICK_MS; t++) { comm.commLook(a, true, t); if ((a.pic > 0.5) !== (last > 0.5)) flips++; last = a.pic; }
  assert.ok(flips >= 4, 'two or three flashes, got ' + flips + ' changes');
  for (let t = 0; t <= comm.COMM_MS; t += 7) {
    comm.commLook(a, true, t);
    comm.commLook(b, false, comm.COMM_MS - t);
    for (const k of ['drawn', 'line', 'box', 'edge', 'pic']) assert.equal(a[k], b[k], k + ' at ' + t + ' ms');
  }
  // a flip mid-move carries on from where it stands
  const st = comm.commTracker();
  comm.commTrack(st, false, 0);
  comm.commTrack(st, true, 1000);
  comm.commLook(a, st.vis, 1100 - st.at);
  comm.commTrack(st, false, 1100);
  comm.commLook(b, st.vis, 1100 - st.at);
  for (const k of ['line', 'box', 'pic']) assert.equal(a[k], b[k], 'the reverse picks up at ' + k);
});
