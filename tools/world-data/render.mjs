// Renders the World scene headless with Deno's WebGPU (naga, not Chrome's
// Tint: a pass here is not a guarantee in Chrome, a failure is a real
// error), through the real scene host (gpu/scene-host.js), to PNGs:
//
//   deno run --allow-read --allow-write --allow-run --allow-env --unstable-webgpu \
//     tools/world-data/render.mjs <out-dir> [--no-globe]
//
// Shots: the whole Earth, mid-flight to the quake, landed at the quake with
// its rings spreading, high over the Pacific between the quake and Kilauea,
// the descent onto Kilauea through its close-up levels, landed at Kilauea, and the whole Earth under the real Sun with stars.
// --no-globe hides the globe's colour file, to see the plain grid sphere.
// It prints the slide anchor (screen.js) for each shot.
//
// Deno has no copyExternalImageToTexture and decodes no JPEG to pixels, so
// images are decoded with ffmpeg (PAM, RGBA) and written with writeTexture.
// Needs ffmpeg on the PATH.
const OUT = Deno.args[0] || '.';
const NO_GLOBE = Deno.args.includes('--no-globe');
const W = 960, H = 600;
const ROOT = new URL('../../', import.meta.url);

// ---------- the browser bits the modules touch ----------
const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k), key: () => null, length: 0 };
globalThis.window ??= globalThis;
Object.defineProperty(globalThis, 'location', { value: { search: '?scenes=world', hostname: 'localhost', href: 'http://localhost/?scenes=world' }, configurable: true });

async function decode(bytes, w, h) {
  const args = ['-v', 'error', '-i', 'pipe:0'];
  if (w && h) args.push('-vf', 'scale=' + w + ':' + h + ':flags=lanczos');
  args.push('-f', 'image2pipe', '-c:v', 'pam', '-pix_fmt', 'rgba', 'pipe:1');
  const p = new Deno.Command('ffmpeg', { args, stdin: 'piped', stdout: 'piped', stderr: 'piped' }).spawn();
  const wr = p.stdin.getWriter(); await wr.write(bytes); await wr.close();
  const o = await p.output();
  if (!o.success) throw new Error('ffmpeg decode: ' + new TextDecoder().decode(o.stderr));
  const buf = o.stdout;
  const head = new TextDecoder().decode(buf.subarray(0, 200));
  const end = head.indexOf('ENDHDR\n') + 7;
  const width = +/WIDTH (\d+)/.exec(head)[1], height = +/HEIGHT (\d+)/.exec(head)[1];
  return { width, height, data: buf.subarray(end, end + width * height * 4), bytes, close() {} };
}
globalThis.createImageBitmap = async (src, opts) => {
  const bytes = src instanceof Blob ? new Uint8Array(await src.arrayBuffer()) : src.bytes;
  return decode(bytes, opts && opts.resizeWidth, opts && opts.resizeHeight);
};
const realFetch = globalThis.fetch;
globalThis.fetch = (url, o) => {
  if (NO_GLOBE && String(url).includes('/world/globe/')) return Promise.resolve(new Response('', { status: 404 }));
  return realFetch(url, o).catch(() => new Response('', { status: 404 }));
};

const adapter = await navigator.gpu.requestAdapter();
const device = await adapter.requestDevice();
device.addEventListener?.('uncapturederror', e => console.error('GPU error:', e.error && e.error.message));
device.queue.copyExternalImageToTexture = (src, dst, size) => {
  const b = src.source;
  device.queue.writeTexture({ texture: dst.texture, mipLevel: dst.mipLevel || 0 }, b.data, { bytesPerRow: b.width * 4, rowsPerImage: b.height }, size);
};

// ---------- the scene, through its real host ----------
const scenes = await import(new URL('core/scenes.js', ROOT).href);
scenes.enableScenes(['world']);
await import(new URL('scenes/world/def.js', ROOT).href);
const world = scenes.activeScenes().find(s => s.id === 'world');
if (!world) throw new Error('world scene refused: ' + scenes.sceneProblems().join('; '));
let now = Date.UTC(2026, 11, 15, 20, 0, 0);
scenes.setSceneHooks({ now: () => now });
const { createSceneHost } = await import(new URL('gpu/scene-host.js', ROOT).href);
const { PLACES } = await import(new URL('scenes/world/places.js', ROOT).href);
const { startFlight, flightMs, worldCamera, newCamera } = await import(new URL('scenes/world/flight.js', ROOT).href);

const S = { W, H, edgeInset: 0 };
for (const k in world.state) S[k] = world.state[k];
const FORMAT = 'rgba8unorm';
const host = createSceneHost(world, { device, format: FORMAT, platform: null, text: null, S, build: 'headless', wake: () => {} });
host.resize(W, H, 1);

const screen = device.createTexture({ size: { width: W, height: H }, format: FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const readBuf = device.createBuffer({ size: W * H * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
let t = 1000;
function frame() {
  t += 16.7;
  host.update(t, 1 / 60, 0);
  const enc = device.createCommandEncoder();
  host.encode(enc);
  const pass = enc.beginRenderPass({ colorAttachments: [{ view: screen.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0.02, g: 0.02, b: 0.035, a: 1 } }] });
  host.draw(pass);
  pass.end();
  enc.copyTextureToBuffer({ texture: screen }, { buffer: readBuf, bytesPerRow: W * 4 }, { width: W, height: H });
  device.queue.submit([enc.finish()]);
}
async function settle(ms) {
  const until = performance.now() + ms;
  while (performance.now() < until) { frame(); await device.queue.onSubmittedWorkDone(); await new Promise(r => setTimeout(r, 30)); }
}
async function shoot(name) {
  // the fades and the scene's own easing settle at a fixed now
  for (let i = 0; i < 90; i++) frame();
  await device.queue.onSubmittedWorkDone();
  await readBuf.mapAsync(GPUMapMode.READ);
  const px = new Uint8Array(readBuf.getMappedRange()).slice();
  readBuf.unmap();
  const raw = OUT + '/' + name + '.rgba';
  await Deno.writeFile(raw, px);
  const o = await new Deno.Command('ffmpeg', { args: ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', W + 'x' + H, '-i', raw, OUT + '/' + name + '.png'] }).output();
  await Deno.remove(raw);
  if (!o.success) throw new Error(new TextDecoder().decode(o.stderr));
  const a = [S.worldAnchorX, S.worldAnchorY, S.worldAnchorW, S.worldAnchorK].map(v => typeof v === 'number' ? Math.round(v * 100) / 100 : v);
  console.log(name.padEnd(22), 'anchor x,y,w,k =', a.join(', '), ' busy', host.busy());
}

S.worldOn = true; S.worldScreen = true; S.worldMarker = true; S.worldDetail = true;
S.worldDateMs = Date.UTC(2026, 11, 15);
if (Deno.args.includes('--hand')) {
  // the hand view and the MMS size: MMS on arrival, one spacecraft close up
  // (the hand zoomed in to its limit, turned toward the nearest spacecraft),
  // and hand-turned views of Saturn and of Kilauea
  const handMod = await import(new URL('scenes/world/hand.js', ROOT).href);
  const { placeById } = await import(new URL('scenes/world/places.js', ROOT).href);
  const { placeCamera } = await import(new URL('scenes/world/flight.js', ROOT).href);
  const { skyAt } = await import(new URL('scenes/world/sky.js', ROOT).href);
  const { tetraKm } = await import(new URL('scenes/world/orbits.js', ROOT).href);
  const { MMS } = await import(new URL('scenes/world/bodies.js', ROOT).href);
  const { makeFrame, fillFrame } = await import(new URL('scenes/world/frame.js', ROOT).href);
  const landAt = async (id, ms) => { startFlight(S, id, now); S.worldFlyMs = 0; await settle(ms || 2500); };
  const nudge = (dx, dy, wheel) => handMod.nudgeHand(S, placeById(S.worldPlace), placeCamera(placeById(S.worldPlace), newCamera(), S.worldDateMs), S.worldDateMs, dx, dy, wheel, false, handMod.mmsNearKm(S));
  S.worldMmsSize = 600;
  await settle(3000);
  await landAt('mms'); await shoot('h-mms-arrival');
  // the turn that brings a spacecraft nearest the camera, at the near limit
  const sky = skyAt(S.worldDateMs), tet = new Float64Array(12);
  tetraKm(MMS, MMS.edge_km, sky.mmsA, sky.mmsB, tet);
  const fr = makeFrame();
  let best = null;
  for (let yaw = -180; yaw < 180; yaw += 10) for (let pitch = -60; pitch <= 60; pitch += 10) {
    S.worldHandYaw = yaw; S.worldHandPitch = pitch; S.worldHandZoom = -20;
    handMod.clampHand(S, placeById('mms'), placeCamera(placeById('mms'), newCamera(), S.worldDateMs), S.worldDateMs, handMod.mmsNearKm(S));
    fillFrame(fr, worldCamera(S, now, newCamera()), W, H, 1, 0, W, H, false, now, S.worldDateMs);
    for (let i = 0; i < 4; i++) {
      const d = Math.hypot(sky.mms[0] + tet[i * 3] - fr.eyeKm[0], sky.mms[1] + tet[i * 3 + 1] - fr.eyeKm[1], sky.mms[2] + tet[i * 3 + 2] - fr.eyeKm[2]);
      if (!best || d < best.d) best = { d, yaw, pitch };
    }
  }
  S.worldHandYaw = best.yaw; S.worldHandPitch = best.pitch; S.worldHandZoom = -20;
  handMod.clampHand(S, placeById('mms'), placeCamera(placeById('mms'), newCamera(), S.worldDateMs), S.worldDateMs, handMod.mmsNearKm(S));
  await settle(800); await shoot('h-mms-close');
  console.log('closest spacecraft ' + best.d.toFixed(1) + ' km from the camera');
  await landAt('saturn'); nudge(-160, -70, -120); await settle(800); await shoot('h-saturn-turned');
  await landAt('kilauea'); nudge(120, 200, 150); await settle(2500); await shoot('h-kilauea-turned');
  Deno.exit(0);
}
if (Deno.args.includes('--solar')) {
  // the solar system: land at each place (a cut), then frames along Earth to Saturn
  const landAt = async (id, ms) => { startFlight(S, id, now); S.worldFlyMs = 0; await settle(ms || 2500); };
  await settle(3000);
  for (const id of ['system', 'mms', 'moon', 'jupiter', 'saturn', 'saturnRings', 'sun']) { await landAt(id); await shoot('s-' + id); }
  await landAt('earth');
  startFlight(S, 'saturn', now);
  const t0 = now;
  for (const f of [0.15, 0.5, 0.85]) {
    now = t0 + flightMs(S) * f; await settle(1500);
    const c = worldCamera(S, now, newCamera());
    await shoot('s-earth-to-saturn-' + f + '-' + Math.round(c.altKm).toExponential(1).replace('+', '') + 'km');
  }
  console.log('flight Earth to Saturn latched at ' + flightMs(S) + ' ms');
  Deno.exit(0);
}
S.worldTexSize = '4096';
// let the parts and the files load
await settle(5000);
await shoot('1-earth');

const flyMs = () => flightMs(S);
startFlight(S, 'quake', now);
now += flyMs() * 0.5; await settle(300);
await shoot('2-to-quake-mid');
now = S.worldFlyAt + flyMs() + 2200; await settle(1500);
await shoot('3-quake-rings');
startFlight(S, 'kilauea', now);
now += flyMs() * 0.5; await settle(300);
await shoot('4-quake-to-kilauea-mid');
// the descent onto Kilauea, through its close-up levels
for (const f of [0.5, 0.6, 0.7, 0.8, 0.9]) {
  now = S.worldFlyAt + flyMs() * f; await settle(1500);
  const c = worldCamera(S, now, newCamera());
  await shoot('5-descent-' + f + '-alt' + Math.round(c.altKm) + 'km');
}
now = S.worldFlyAt + flyMs() + 4000; await settle(2500);
await shoot('5-kilauea');
startFlight(S, 'earth', now);
now = S.worldFlyAt + flyMs() + 4000;
S.worldLight = 'sun'; S.worldStars = true;
await settle(300);
await shoot('6-earth-sun-stars');
console.log('places:', PLACES.map(p => p.id).join(', '));
Deno.exit(0);
