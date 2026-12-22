// Drives the World playground's own code headless (playground/harness.js
// createHarness, playground/world-stage.js) with Deno's WebGPU, through
// boot, a flight to each place in the scene's list and its landing, and
// writes PNGs. The page's video stand-in is drawn as an outline where the
// video element would sit (world-stage.js videoRect). Then it checks that a
// second harness on the same saved record comes back where the first left.
//
//   deno run --allow-read --allow-write --allow-run --allow-env --unstable-webgpu \
//     tools/playground-shots.mjs [out-dir]        (default logs/playground-shots, git-ignored)
// Any other page's scenes, booted, flicked once with the pointer stand-in
// (playground/pointer-ui.js, fed fake pointer events) and shot as they run:
//     tools/playground-shots.mjs --scenes toss [out-dir]
//
// Deno's WebGPU is naga, not Chrome's Tint: a pass here is not a guarantee
// in Chrome, a failure is a real error. Deno decodes no JPEG to pixels, so
// images go through ffmpeg (as tools/world-data/render.mjs). Needs ffmpeg.
const ROOT = new URL('../', import.meta.url);
const SI = Deno.args.indexOf('--scenes');
const SCENES = SI >= 0 ? Deno.args[SI + 1].split(',') : null;
const OUT = Deno.args.filter((a, i) => !a.startsWith('--') && !(SI >= 0 && i === SI + 1))[0] || new URL('logs/playground-shots', ROOT).pathname;
await Deno.mkdir(OUT, { recursive: true });
const W = 960, H = 600;

// ---------- the browser bits the scenes touch ----------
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
// The app's text renderer rasterises with OffscreenCanvas, which Deno has
// not: a stand-in 2D canvas serves measureText, fillText and getImageData
// from glyphs Pillow baked with the system's SF font (playground-glyphs.py).
// Close to Chrome's letters, not identical. Needs python3 with Pillow.
{
  const o = new Deno.Command('python3', { args: ['-I', new URL('tools/playground-glyphs.py', ROOT).pathname] }).outputSync();
  if (!o.success) throw new Error('glyph bake: ' + new TextDecoder().decode(o.stderr));
  const bake = JSON.parse(new TextDecoder().decode(o.stdout));
  const ws = Object.keys(bake.weights).map(Number);
  for (const w of Object.values(bake.weights)) for (const g of Object.values(w.glyphs)) g.cov = g.px ? Uint8Array.from(atob(g.px), c => c.charCodeAt(0)) : null;
  const faceOf = font => {
    const m = /(\d{3})\s+(\d+(?:\.\d+)?)px/.exec(font || '');
    const want = m ? +m[1] : 400, size = m ? +m[2] : bake.size;
    const w = ws.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
    return { f: bake.weights[w], k: size / bake.size };
  };
  class Ctx2D {
    constructor(cv) { this.canvas = cv; this.font = '400 10px sans-serif'; this.fillStyle = '#000'; this.textAlign = 'left'; this.textBaseline = 'alphabetic'; }
    measureText(str) {
      const { f, k } = faceOf(this.font);
      let x = 0, l = 0, r = 0, a = 0, d = 0, first = true;
      for (const ch of String(str)) {
        const g = f.glyphs[ch];
        if (!g) continue;
        if (first) { l = g.l; first = false; }
        r = x + g.r; a = Math.max(a, g.a); d = Math.max(d, g.d);
        x += g.adv;
      }
      return { width: x * k, actualBoundingBoxLeft: l * k, actualBoundingBoxRight: r * k, actualBoundingBoxAscent: a * k,
               actualBoundingBoxDescent: d * k, fontBoundingBoxAscent: f.ascent * k, fontBoundingBoxDescent: f.descent * k };
    }
    clearRect(x, y, w, h) { this.canvas._fill(x, y, w, h, 0); }
    fillRect(x, y, w, h) { this.canvas._fill(x, y, w, h, 255); }
    fillText(str, x, y) {
      const { f, k } = faceOf(this.font);
      if (Math.abs(k - 1) > 1e-6) return;     // the atlas rasterises at its base size only
      const cv = this.canvas, px = cv._px;
      let pen = x;
      for (const ch of String(str)) {
        const g = f.glyphs[ch];
        if (!g) continue;
        if (g.cov) {
          const ox = Math.round(pen - g.l), oy = Math.round(y - g.a);
          for (let j = 0; j < g.h; j++) {
            const yy = oy + j;
            if (yy < 0 || yy >= cv.height) continue;
            for (let i = 0; i < g.w; i++) {
              const xx = ox + i;
              if (xx < 0 || xx >= cv.width) continue;
              const c = g.cov[j * g.w + i], q = (yy * cv.width + xx) * 4;
              if (c > px[q + 3]) { px[q] = 255; px[q + 1] = 255; px[q + 2] = 255; px[q + 3] = c; }
            }
          }
        }
        pen += g.adv;
      }
    }
    getImageData(x, y, w, h) {
      const cv = this.canvas, out = new Uint8ClampedArray(w * h * 4);
      for (let j = 0; j < h; j++) {
        const yy = y + j;
        if (yy < 0 || yy >= cv.height) continue;
        for (let i = 0; i < w; i++) {
          const xx = x + i;
          if (xx < 0 || xx >= cv.width) continue;
          const s = (yy * cv.width + xx) * 4, t = (j * w + i) * 4;
          out[t] = cv._px[s]; out[t + 1] = cv._px[s + 1]; out[t + 2] = cv._px[s + 2]; out[t + 3] = cv._px[s + 3];
        }
      }
      return { data: out, width: w, height: h };
    }
  }
  globalThis.OffscreenCanvas = class {
    constructor(w, h) { this.width = w; this.height = h; this._px = new Uint8ClampedArray(w * h * 4); this._ctx = null; }
    getContext() { return this._ctx || (this._ctx = new Ctx2D(this)); }
    _fill(x, y, w, h, v) {
      for (let j = Math.max(0, y | 0); j < Math.min(this.height, (y + h) | 0); j++)
        for (let i = Math.max(0, x | 0); i < Math.min(this.width, (x + w) | 0); i++) {
          const q = (j * this.width + i) * 4;
          this._px[q] = this._px[q + 1] = this._px[q + 2] = v; this._px[q + 3] = v;
        }
    }
  };
}
const realFetch = globalThis.fetch;
globalThis.fetch = (url, o) => realFetch(url, o).catch(() => new Response('', { status: 404 }));

const adapter = await navigator.gpu.requestAdapter();
const device = await adapter.requestDevice();
let gpuErrors = 0;
device.addEventListener?.('uncapturederror', e => { gpuErrors++; console.error('GPU error:', e.error && e.error.message); });
device.queue.copyExternalImageToTexture = (src, dst, size) => {
  const b = src.source;
  device.queue.writeTexture({ texture: dst.texture, mipLevel: dst.mipLevel || 0 }, b.data, { bytesPerRow: b.width * 4, rowsPerImage: b.height }, size);
};

// ---------- the playground's own code ----------
const { loadScenes, createHarness } = await import(new URL('playground/harness.js', ROOT).href);
const { placeRow, placeGroups, videoRect } = await import(new URL('playground/world-stage.js', ROOT).href);
const { PLACES } = await import(new URL('scenes/world/places.js', ROOT).href);
const { flightProgress, arrivalAt } = await import(new URL('scenes/world/flight.js', ROOT).href);

const mem = new Map();
const storage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
let now = Date.UTC(2026, 11, 15, 20, 0, 0);
const FORMAT = 'rgba8unorm';
const defs = await loadScenes(SCENES || ['world', 'cockpit']);
const PAGE = SCENES ? SCENES.join('-') : 'world';
const h = createHarness({ name: PAGE, scenes: defs, device, format: FORMAT, now: () => now, storage, start: SCENES ? {} : { worldScreen: true } });
h.resize(W, H, 1, W, H);
await h.ready;
console.log('scenes:', JSON.stringify(h.status()));
const S = h.S;
for (const sc of defs) if (S[sc.onKey] !== true) throw new Error(sc.id + ' is not on at open');

const screen = device.createTexture({ size: { width: W, height: H }, format: FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const view = screen.createView();
const readBuf = device.createBuffer({ size: W * H * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
const copy = enc => enc.copyTextureToBuffer({ texture: screen }, { buffer: readBuf, bytesPerRow: W * 4 }, { width: W, height: H });
let t = 1000;
let clockRuns = !!SCENES;     // the World run sets the clock itself
let lastReal = performance.now();
const frame = last => {
  t += 16.7;
  if (clockRuns) { const r = performance.now(); now += r - lastReal; lastReal = r; }   // the room clock runs in real time
  h.frame(view, t, 1 / 60, last ? copy : null);
};
async function settle(ms) {
  const until = performance.now() + ms;
  while (performance.now() < until) { frame(false); await device.queue.onSubmittedWorkDone(); await new Promise(r => setTimeout(r, 30)); }
}
// The video stand-in's box, as the page would place it for a 16:9 video.
function outline(px, r) {
  if (r.alpha <= 0.001) return;
  const x0 = Math.round(r.x), y0 = Math.round(r.y), x1 = Math.round(r.x + r.w) - 1, y1 = Math.round(r.y + r.h) - 1;
  const put = (x, y) => { if (x >= 0 && y >= 0 && x < W && y < H) { const i = (y * W + x) * 4; px[i] = 255; px[i + 1] = 60; px[i + 2] = 200; px[i + 3] = 255; } };
  for (let x = x0; x <= x1; x++) { put(x, y0); put(x, y0 + 1); put(x, y1); put(x, y1 - 1); }
  for (let y = y0; y <= y1; y++) { put(x0, y); put(x0 + 1, y); put(x1, y); put(x1 - 1, y); }
}
const rect = { x: 0, y: 0, w: 0, h: 0, alpha: 0, k: 1 };
async function shoot(name) {
  for (let i = 0; i < 60; i++) frame(false);
  frame(true);
  await device.queue.onSubmittedWorkDone();
  await readBuf.mapAsync(GPUMapMode.READ);
  const px = new Uint8Array(readBuf.getMappedRange()).slice();
  readBuf.unmap();
  if (!SCENES) { videoRect(S, t, W, H, 1920, 1080, rect); outline(px, rect); } else rect.alpha = 0;
  let lit = 0;
  for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 30) lit++;
  const raw = OUT + '/' + name + '.rgba';
  await Deno.writeFile(raw, px);
  const o = await new Deno.Command('ffmpeg', { args: ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', W + 'x' + H, '-i', raw, OUT + '/' + name + '.png'] }).output();
  await Deno.remove(raw);
  if (!o.success) throw new Error(new TextDecoder().decode(o.stderr));
  const r = v => Math.round(v);
  console.log(name.padEnd(26), 'lit', (100 * lit / (W * H)).toFixed(1) + '%', ' video box', rect.alpha > 0.001
    ? r(rect.x) + ',' + r(rect.y) + ' ' + r(rect.w) + 'x' + r(rect.h) + ' k ' + rect.k.toFixed(2) : 'hidden');
  return lit;
}

// ---------- the Worries page: empty, samples, mid-burn, after ----------
// Its typing card is DOM (scenes/worries/entry.js), set aside here; the
// samples go through the same model call the card makes, as the page's
// Add samples button does, and Burn is the scene's own row, as the page's.
if (SCENES && SCENES[0] === 'worries') {
  const { pageModel } = await import(new URL('scenes/worries/entries.js', ROOT).href);
  const SAMPLES = [['w', 'Not enough time'], ['h', 'Clear skies tonight'], ['w', 'What if it all goes wrong'], ['h', 'More time together'],
    ['w', 'The news every morning'], ['h', 'Learning something new'], ['w', 'Money at the end of the month'], ['h', 'A long walk by the sea']];
  await settle(2500);
  await shoot('worries-0-empty');
  for (const [k, txt] of SAMPLES) { const r = pageModel().submit(S, k, txt); if (r !== 'shown') console.log('sample', txt, '->', r); }
  await settle(4000);
  await shoot('worries-1-samples');
  const burnRow = h.rows('worries').find(r => r.kind === 'action' && /burn/i.test(r.label || ''));
  if (!burnRow) throw new Error('no burn row');
  burnRow.set(S);
  await settle(2500);
  await shoot('worries-2-burn-early');
  await settle(3500);
  await shoot('worries-3-burn-mid');
  await settle(14000);
  await shoot('worries-4-after');
  const st = h.status();
  console.log('scenes:', JSON.stringify(st), ' gpu errors:', gpuErrors);
  Deno.exit(gpuErrors || st.some(x => x.stage !== 'running' || x.uiDead) ? 1 : 0);
}

// ---------- any other page: boot, a flick, and a while after ----------
if (SCENES) {
  if (SCENES.indexOf('toss') >= 0) {
    const { sunDisc } = await import(new URL('playground/sun-disc.js', ROOT).href);
    h.addUnder(sunDisc(device, FORMAT));      // what toss.html adds
  }
  await settle(3000);
  await shoot(PAGE + '-0-open');
  const pad = new EventTarget();
  pad.getBoundingClientRect = () => ({ left: 0, top: 0, width: W, height: H });
  pad.setPointerCapture = () => {};
  h.pointer.attach(pad);
  const ev = (type, x, y) => { const e = new Event(type); Object.assign(e, { clientX: x, clientY: y, pointerType: 'mouse', pointerId: 1 }); pad.dispatchEvent(e); };
  ev('pointerdown', W * 0.5, H * 0.9); frame(false);
  for (let i = 1; i <= 6; i++) { ev('pointermove', W * (0.5 + 0.02 * i), H * (0.9 - 0.06 * i)); frame(false); }
  ev('pointerup', W * 0.62, H * 0.54); frame(false);
  await settle(1200);
  await shoot(PAGE + '-1-after-flick');
  await settle(3000);
  await shoot(PAGE + '-2-later');
  h.flush();
  const st = h.status();
  console.log('scenes:', JSON.stringify(st), ' gpu errors:', gpuErrors, ' saved keys:', Object.keys(JSON.parse(storage.getItem('playground.' + PAGE) || '{}')).length);
  Deno.exit(gpuErrors || st.some(s => s.stage !== 'running' || s.uiDead) ? 1 : 0);
}

// ---------- the World page ----------
// let the parts and the files load
await settle(6000);
if (await shoot('0-open') < W * H * 0.05) throw new Error('nothing drawn at open');

const row = placeRow(h.rows('world'), PLACES);
if (!row) throw new Error('no place row');
console.log('place buttons:', placeGroups(PLACES).map(g => g.name + ': ' + g.places.map(p => p.id).join(' ')).join(' | '));
let n = 1;
const here = row.get(S);
const order = PLACES.filter(p => p.id !== here).concat(PLACES.filter(p => p.id === here));
for (const p of order) {
  row.set(S, p.id);                       // what the page's button does
  if (row.get(S) !== p.id) throw new Error('the place row did not take ' + p.id);
  const start = now, end = arrivalAt(S);
  now = start + (end - start) * 0.05; await settle(400);
  await shoot(n + '-' + p.id + '-a-leaving');
  now = start + (end - start) * 0.5; await settle(400);
  await shoot(n + '-' + p.id + '-b-mid');
  now = end + 1; await settle(1500);
  if (flightProgress(S, now) < 1) throw new Error('flight to ' + p.id + ' did not land');
  now = end + 1200; await settle(1500);
  await shoot(n + '-' + p.id + '-c-landed-growing');
  now = end + 6000; await settle(2500);
  await shoot(n + '-' + p.id + '-d-landed');
  n++;
}

// The page's record comes back: a second host on the same storage.
h.flush();
const h2 = createHarness({ name: 'world', scenes: defs, device, format: FORMAT, now: () => now, storage, start: { worldScreen: true } });
const diff = [];
for (const sc of defs) for (const k in sc.state) if (h2.S[k] !== S[k]) diff.push(k + ': ' + S[k] + ' -> ' + h2.S[k]);
console.log('reload:', diff.length ? 'DIFFERS ' + diff.join(', ') : 'every state key came back');
console.log('scenes:', JSON.stringify(h.status()), ' gpu errors:', gpuErrors);
Deno.exit(diff.length || gpuErrors || h.status().some(s => s.stage !== 'running' || s.uiDead) ? 1 : 0);
