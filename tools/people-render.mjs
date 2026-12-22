// Renders the People scene headless with Deno's WebGPU (naga, not Chrome's
// Tint: a pass here is not a guarantee in Chrome, a failure is a real
// error), through the real scene host (gpu/scene-host.js), with a still
// picture standing in for the camera, to PNGs:
//
//   deno run --allow-read --allow-write --allow-run --unstable-webgpu \
//     tools/people-render.mjs <out-dir> [photo.png]
//
// The stand-in pictures: a synthetic lit figure on a dark room (head,
// eyes, mouth, shoulders), and, if given, a photo (decoded with ffmpeg).
// Shots: Gather loose, middle and tight; the background threshold off and
// on; true colour and warm; and a bright "hand" swept across the figure,
// to see motion kick the points. Nothing here touches a camera.
//
// Deno has no copyExternalImageToTexture, so the stand-in's pixels are
// written with writeTexture through a shim. Needs ffmpeg on the PATH.
const OUT = Deno.args[0] || '.';
const PHOTO = Deno.args[1] || '';
const W = 960, H = 600;
const ROOT = new URL('../', import.meta.url);

globalThis.window ??= globalThis;
Object.defineProperty(globalThis, 'location', { value: { search: '?scenes=people', hostname: 'localhost', href: 'http://localhost/?scenes=people' }, configurable: true });

const adapter = await navigator.gpu.requestAdapter();
const device = await adapter.requestDevice();
let gpuErrors = 0;
device.addEventListener?.('uncapturederror', e => { gpuErrors++; console.error('GPU error:', e.error && e.error.message); });
device.queue.copyExternalImageToTexture = (src, dst, size) => {
  const b = src.source;
  device.queue.writeTexture({ texture: dst.texture }, b.data, { bytesPerRow: b.width * 4, rowsPerImage: b.height }, { width: size[0], height: size[1] });
};

// ---------- the stand-in pictures ----------
const CW = 640, CH = 360;
function figure(handX) {
  const data = new Uint8Array(CW * CH * 4);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
    const i = 4 * (y * CW + x);
    // a dark room, a little noise
    let r = 14 + rnd() * 8, g = 13 + rnd() * 8, b = 18 + rnd() * 8;
    const nx = (x - CW / 2) / CH, ny = (y - CH * 0.42) / CH;
    // shoulders and chest: a wide soft trapezoid from the neck down
    const sh = y > CH * 0.62 && Math.abs(nx) < 0.28 + (y / CH - 0.62) * 0.9;
    if (sh) { const k = 0.75 - Math.abs(nx) * 0.8; r = 70 * k + 40; g = 90 * k + 30; b = 150 * k + 40; }
    // neck
    if (Math.abs(nx) < 0.06 && y > CH * 0.55 && y <= CH * 0.66) { r = 170; g = 120; b = 95; }
    // the head: a lit ellipse, brighter on one side
    const hx = nx / 0.16, hy = ny / 0.22;
    const hd = hx * hx + hy * hy;
    if (hd < 1) {
      const light = 0.75 + 0.25 * (1 - hd) - 0.15 * hx;
      r = 225 * light; g = 165 * light; b = 130 * light;
      // hair on top
      if (hy < -0.55) { r = 50; g = 35; b = 28; }
      // eyes and mouth
      const e1 = Math.hypot(hx - 0.38, hy + 0.1), e2 = Math.hypot(hx + 0.38, hy + 0.1);
      if (e1 < 0.13 || e2 < 0.13) { r = 40; g = 30; b = 30; }
      if (Math.abs(hx) < 0.35 && Math.abs(hy - 0.45) < 0.06) { r = 120; g = 50; b = 50; }
    }
    // a hand, a bright blob, when asked
    if (handX !== undefined) {
      const d = Math.hypot((x - handX) / CH, (y - CH * 0.5) / CH);
      if (d < 0.08) { r = 235; g = 190; b = 160; }
    }
    data[i] = Math.min(255, r); data[i + 1] = Math.min(255, g); data[i + 2] = Math.min(255, b); data[i + 3] = 255;
  }
  return { width: CW, height: CH, data };
}

async function photo(path) {
  const o = await new Deno.Command('ffmpeg', { args: ['-v', 'error', '-i', path, '-vf', 'scale=640:-2', '-f', 'image2pipe', '-c:v', 'pam', '-pix_fmt', 'rgba', 'pipe:1'], stdout: 'piped', stderr: 'piped' }).output();
  if (!o.success) throw new Error(new TextDecoder().decode(o.stderr));
  const head = new TextDecoder().decode(o.stdout.subarray(0, 200));
  const end = head.indexOf('ENDHDR\n') + 7;
  const width = +/WIDTH (\d+)/.exec(head)[1], height = +/HEIGHT (\d+)/.exec(head)[1];
  return { width, height, data: o.stdout.subarray(end, end + width * height * 4) };
}

// The stand-in source: the shape scenes/people/source.js gives.
let pic = figure(), seq = 0;
const source = { el: null, crop: [0, 0, 1, 1], width: () => pic.width, height: () => pic.height, seq: () => seq };

// ---------- the scene, through its real host ----------
const scenes = await import(new URL('core/scenes.js', ROOT).href);
scenes.enableScenes(['people']);
await import(new URL('scenes/people/def.js', ROOT).href);
const people = scenes.activeScenes().find(s => s.id === 'people');
if (!people) throw new Error('people scene refused: ' + scenes.sceneProblems().join('; '));
const { setPeopleSource } = await import(new URL('scenes/people/source.js', ROOT).href);
setPeopleSource(source);
const { createSceneHost } = await import(new URL('gpu/scene-host.js', ROOT).href);

const S = { W, H, edgeInset: 0 };
for (const k in people.state) S[k] = people.state[k];
const FORMAT = 'rgba8unorm';
const host = createSceneHost(people, { device, format: FORMAT, platform: null, text: null, S, build: 'headless', wake: () => {} });
host.resize(W, H, 1);

const screen = device.createTexture({ size: { width: W, height: H }, format: FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const readBuf = device.createBuffer({ size: W * H * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
let t = 0, n = 0;
// one screen frame at 60 a second; a new camera frame every second one (30 a second)
function frame() {
  t += 1 / 60; n++;
  if (n % 2 === 0) { seq++; source.el = pic; }
  host.update(t * 1000, 1 / 60, 0);
  const enc = device.createCommandEncoder();
  host.encode(enc);
  const pass = enc.beginRenderPass({ colorAttachments: [{ view: screen.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }] });
  host.draw(pass);
  pass.end();
  enc.copyTextureToBuffer({ texture: screen }, { buffer: readBuf, bytesPerRow: W * 4 }, { width: W, height: H });
  device.queue.submit([enc.finish()]);
}
async function run(frames) {
  for (let i = 0; i < frames; i++) { frame(); if (i % 20 === 19) await device.queue.onSubmittedWorkDone(); }
  await device.queue.onSubmittedWorkDone();
}
async function shoot(name) {
  await device.queue.onSubmittedWorkDone();
  await readBuf.mapAsync(GPUMapMode.READ);
  const px = new Uint8Array(readBuf.getMappedRange()).slice();
  readBuf.unmap();
  let lit = 0, sum = 0;
  for (let i = 0; i < px.length; i += 4) { const v = (px[i] + px[i + 1] + px[i + 2]) / 3; sum += v; if (v > 24) lit++; }
  const raw = OUT + '/' + name + '.rgba';
  await Deno.writeFile(raw, px);
  const o = await new Deno.Command('ffmpeg', { args: ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', W + 'x' + H, '-i', raw, OUT + '/' + name + '.png'] }).output();
  await Deno.remove(raw);
  if (!o.success) throw new Error(new TextDecoder().decode(o.stderr));
  console.log(name.padEnd(26), 'lit ' + (100 * lit / (W * H)).toFixed(1) + '%', 'mean ' + (sum / (W * H)).toFixed(1));
}

S.peopleOn = true;
async function gathers(prefix) {
  for (const [g, label] of [[0, 'loose'], [0.5, 'middle'], [1, 'tight']]) {
    S.peopleGather = g;
    await run(240);
    await shoot(prefix + '-gather-' + label);
  }
}

// the synthetic figure: gather, threshold, colour
S.peopleThreshold = 0.12; S.peopleColour = 0.3;
await run(30);
await gathers('figure');
S.peopleGather = 0.85;
S.peopleThreshold = 0; await run(120); await shoot('figure-threshold-off');
S.peopleThreshold = 0.12; S.peopleColour = 0; await run(120); await shoot('figure-true-colour');
S.peopleColour = 1; await run(120); await shoot('figure-warm');
S.peopleColour = 0.3;
// motion: a hand swept across, then shot mid-sweep, then after it has gone and settled
S.peopleKick = 1.5;  // of 2
for (let k = 0; k < 40; k++) { pic = figure(80 + k * 12); frame(); frame(); }
await run(0);
await shoot('figure-motion-sweep');
pic = figure();
await run(180);
await shoot('figure-motion-settled');
S.peopleKick = 1;

if (PHOTO) {
  pic = await photo(PHOTO);
  S.peopleThreshold = 0;
  await run(60);
  await gathers('photo');
  S.peopleCount = 96000; S.peopleSize = 0.8; S.peopleGather = 1;
  await run(120); await shoot('photo-96k-tight');
}
// the same scene through the playground's own host (playground/harness.js),
// as playground/people.html runs it: switched on as it opens, its rows saved
pic = figure();
{
  const { createHarness } = await import(new URL('playground/harness.js', ROOT).href);
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  const hp = createHarness({ name: 'people', scenes: [people], device, format: FORMAT, storage });
  await hp.ready;
  hp.resize(W, H, 1, W, H);
  for (let i = 0; i < 240; i++) {
    if (i % 2 === 0) { seq++; source.el = pic; }
    hp.frame(screen.createView(), i * 16.7, 1 / 60, enc => enc.copyTextureToBuffer({ texture: screen }, { buffer: readBuf, bytesPerRow: W * 4 }, { width: W, height: H }));
    if (i % 20 === 19) await device.queue.onSubmittedWorkDone();
  }
  console.log('playground harness:', JSON.stringify(hp.status()));
  await shoot('harness-default');
}
console.log('GPU errors:', gpuErrors, ' busy', host.busy());
Deno.exit(gpuErrors ? 1 : 0);
