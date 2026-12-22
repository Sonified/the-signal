// Part 2 of the Worries scene: the words on every screen.
//
// Where an entry sits is a function of its slot (chosen by the keeper and
// sent with the entry, entries.js) and of the room clock, nothing else: the
// slots are a sunflower (Vogel) spiral inside the visible field, so however
// many there are they spread evenly all round the centre, never to one
// side; the whole spiral turns once every ORBIT_MS and each entry sways a
// little on its own slow beat. So every screen in a room shows the same
// arrangement, scaled to its own field, and a late joiner sees it as it is.
// Entries whose blocks would overlap are then pushed apart (relax), in a
// fixed order from those same places, so that too comes out the same.
// The field is the screen less the drawer (S.edgeInset), and less this
// page's own typing card at the top while it shows.
//
// At most SHOWN_MAX entries show (16, entries.js); past that the keeper
// retires the oldest, which fades out over FADE_OUT_MS (2.5 s) in its own
// place while the newcomer fades in at another (SLOTS, 20, leaves room).
// A new entry fades in over FADE_IN_MS from the moment the keeper showed it.
//
// The letters are the engine's own (ctx.text, the SDF atlas: printable
// ASCII and Latin-1, which is all entry.js lets through), laid out with
// text.layoutWord into a buffer of our own and drawn by our own shader, so
// that a burning worry can be eaten from its outline inward: the shader
// moves the edge of each letter's distance field inward by the letter's
// burn (letterQ, the twin of ignite.js letterBurn), roughens it with noise,
// chars what is left and lights an ember rim at the moving edge. The same
// letters, drawn again into the flame's fuel texture (drawFuel), are where
// the flame gets its fuel. Hopes never burn; on a burn they brighten and
// gain a soft halo, and stay so.
//
// Allocation per frame: none. The letter buffer is rebuilt only when the
// list, the text size or a glyph's readiness changes.
import { W } from '../../ui/theme.js';
import { SLOTS, FADE_OUT_MS } from './entries.js';
import { letterBurn } from './ignite.js';

export const ORBIT_MS = 10 * 60 * 1000;   // one turn of the whole spiral
export const FADE_IN_MS = 1500;
const SWAY_MS = 37000, BREATHE_MS = 53000;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const TAU = Math.PI * 2;
const MAX_ENTRIES = 32;                   // shown and fading, drawn at once
const MAX_LETTERS = 1600;
const WEIGHT = W.semibold;
const RELAX_ITERS = 12;

// The visible field in css px: { cx, cy, rx, ry, left, right, top, bottom }.
export function fieldOf(S, cssW, cssH, topInset, out) {
  const inset = S.edgeInset || 0;
  const visW = Math.max(1, cssW - inset);
  const top = Math.min(cssH * 0.3, Math.max(0, topInset || 0));
  const visH = Math.max(1, cssH - top);
  out.left = inset; out.right = cssW; out.top = top; out.bottom = cssH;
  out.cx = inset + visW / 2; out.cy = top + visH / 2;
  out.rx = visW / 2 * 0.9; out.ry = visH / 2 * 0.84;
  return out;
}

// An entry's place at room time now, in css px: out.x, out.y. halfW and
// halfH, the entry's block, keep it inside the field. Pure.
export function placeEntry(slot, now, f, halfW, halfH, out) {
  const j = slot < 0 ? 0 : slot >= SLOTS ? SLOTS - 1 : slot;
  const orbit = TAU * ((now % ORBIT_MS) / ORBIT_MS);
  const sway = 0.06 * Math.sin(TAU * ((now % SWAY_MS) / SWAY_MS) + j * 1.7);
  const breathe = 1 + 0.035 * Math.sin(TAU * ((now % BREATHE_MS) / BREATHE_MS) + j * 2.3);
  const r = Math.sqrt(0.16 + 0.8 * (j + 0.5) / SLOTS) * breathe;
  const a = j * GOLDEN + orbit + sway;
  let x = f.cx + Math.cos(a) * r * f.rx;
  let y = f.cy + Math.sin(a) * r * f.ry;
  const m = 6;
  const x0 = f.left + halfW + m, x1 = f.right - halfW - m;
  const y0 = f.top + halfH + m, y1 = f.bottom - halfH - m;
  x = x0 > x1 ? f.cx : x < x0 ? x0 : x > x1 ? x1 : x;
  y = y0 > y1 ? f.cy : y < y0 ? y0 : y > y1 ? y1 : y;
  out.x = x; out.y = y;
  return out;
}

// The text size for a field, css px.
export function textSize(f) {
  const s = Math.min(f.rx / 0.9, f.ry / 0.84) * 2 * 0.032;
  return s < 12 ? 12 : s > 24 ? 24 : s;
}

// Lines of at most maxW (measure(str) gives a width), breaking on spaces,
// a word longer than a line cut by characters, and the lines balanced: as
// few as fit, then the narrowest width that still needs no more, so a
// two-line entry reads as a couplet, not a line and an orphan.
export function wrapLines(text, measure, maxW) {
  const fill = limit => {
    const lines = [];
    let line = '';
    for (let w of text.split(' ')) {
      while (measure(w) > limit && w.length > 1) {
        let k = w.length - 1;
        while (k > 1 && measure(w.slice(0, k)) > limit) k--;
        if (line) { lines.push(line); line = ''; }
        lines.push(w.slice(0, k));
        w = w.slice(k);
      }
      const next = line ? line + ' ' + w : w;
      if (line && measure(next) > limit) { lines.push(line); line = w; } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  };
  const first = fill(maxW);
  if (first.length < 2) return first;
  let lo = measure(text) / first.length, hi = maxW;
  for (let k = 0; k < 12 && hi - lo > 0.5; k++) {
    const mid = (lo + hi) / 2;
    if (fill(mid).length <= first.length) hi = mid; else lo = mid;
  }
  return fill(hi);
}

// Pushes apart blocks that overlap: n blocks centred at x[i], y[i] with
// half sizes hw[i], hh[i], each pair moved apart along the axis it
// overlaps least, by half the overlap each, then held inside the field.
// Pure and in a fixed order, so the same entries at the same moment in the
// same field come out the same on every screen. No allocation.
export function relax(x, y, hw, hh, n, f, iters) {
  const gap = 8;
  for (let it = 0; it < iters; it++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = x[j] - x[i], dy = y[j] - y[i];
        const ox = hw[i] + hw[j] + gap - Math.abs(dx), oy = hh[i] + hh[j] + gap - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        if (oy * 2.5 < ox) { const d = (dy >= 0 ? 0.5 : -0.5) * oy; y[i] -= d; y[j] += d; }
        else { const d = (dx >= 0 ? 0.5 : -0.5) * ox; x[i] -= d; x[j] += d; }
      }
    }
    for (let i = 0; i < n; i++) {
      const x0 = f.left + hw[i] + 6, x1 = f.right - hw[i] - 6, y0 = f.top + hh[i] + 6, y1 = f.bottom - hh[i] - 6;
      x[i] = x0 > x1 ? f.cx : x[i] < x0 ? x0 : x[i] > x1 ? x1 : x[i];
      y[i] = y0 > y1 ? f.cy : y[i] < y0 ? y0 : y[i] > y1 ? y1 : y[i];
    }
    if (!moved) break;
  }
}

const hash01 = (a, b) => {
  let h = (Math.imul(a | 0, 0x9E3779B1) ^ Math.imul((b | 0) + 0x632BE5AB, 0x85EBCA77)) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2C1B3C6D) >>> 0; h ^= h >>> 12;
  return (h >>> 8) / 16777216;
};

const WORDS_WGSL = /* wgsl */`
struct WU { screen: vec4f, ent: array<vec4f, ${MAX_ENTRIES * 2}> };
@group(0) @binding(0) var<uniform> u: WU;
@group(0) @binding(1) var atlas: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;

struct VO {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) e0: vec4f,    // x, y (device px), alpha, kind (0 worry, 1 hope)
  @location(2) e1: vec4f,    // burn progress (-1 none), hope glow, scale, -
  @location(3) lt: vec4f,    // letter: place along its line, seed, atlas texels per device px, -
};

fn hash(p0: vec2f) -> f32 {
  var p = fract(p0 * vec2f(123.34, 456.21));
  p = p + dot(p, p + 45.32);
  return fract(p.x * p.y);
}
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), f.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), f.x), f.y);
}
// ignite.js letterBurn, the same numbers (CATCH 0.45, EAT 0.5)
fn letterQ(p: f32, pos: f32, seed: f32) -> f32 {
  if (p <= 0.0) { return 0.0; }
  let edge = 1.0 - abs(2.0 * pos - 1.0);
  let at = 0.45 * (0.65 * edge + 0.35 * seed);
  return clamp((p - at) / 0.5, 0.0, 1.0);
}

fn letterVert(vi: u32, a0: vec4f, a1: vec4f, a2: vec4f, fuel: bool) -> VO {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
  let k = corners[vi];
  let ei = u32(a2.x);
  let e0 = u.ent[ei * 2u];
  let e1 = u.ent[ei * 2u + 1u];
  let dpr = u.screen.z;
  let sc = e1.z;
  let p = e0.xy + (a0.xy + k * a0.zw) * dpr * sc;
  var o: VO;
  let off = e0.z <= 0.0 || (fuel && e1.x < 0.0);
  o.pos = select(vec4f(p.x / u.screen.x * 2.0 - 1.0, 1.0 - p.y / u.screen.y * 2.0, 0.0, 1.0), vec4f(-9.0, -9.0, 0.0, 1.0), off);
  let t = k * 0.5 + 0.5;
  o.uv = mix(a1.xy, a1.zw, t);
  o.e0 = e0; o.e1 = e1;
  o.lt = vec4f(a2.y, a2.z, (a1.z - a1.x) * 2048.0 / max(a0.z * 2.0 * dpr * sc, 0.0001), 0.0);
  return o;
}
@vertex fn vsWord(@builtin(vertex_index) vi: u32, @location(0) a0: vec4f, @location(1) a1: vec4f, @location(2) a2: vec4f) -> VO {
  return letterVert(vi, a0, a1, a2, false);
}
@vertex fn vsFuel(@builtin(vertex_index) vi: u32, @location(0) a0: vec4f, @location(1) a1: vec4f, @location(2) a2: vec4f) -> VO {
  return letterVert(vi, a0, a1, a2, true);
}

@fragment fn fsWord(i: VO) -> @location(0) vec4f {
  let s = textureSample(atlas, smp, i.uv).r;
  let dist = (s - 0.5) * 12.0;                       // atlas texels, positive inside (range 6)
  let tpp = max(i.lt.z, 0.0001);
  let w = max(fwidth(dist / tpp) * 0.5, 0.0001);
  let burns = i.e1.x >= 0.0;
  let q = select(0.0, letterQ(i.e1.x, i.lt.x, i.lt.y), burns);
  // eaten from the outline inward, the edge made ragged as it goes
  let rough = (vnoise(i.uv * 2048.0 / 5.0 + vec2f(i.lt.y * 31.0, 7.0)) - 0.5) * 3.0 * smoothstep(0.05, 0.3, q);
  // (a semibold stroke is about 4 atlas texels from edge to middle, so the
  // last of a letter goes as its burn ends)
  let eat = 4.6 * smoothstep(0.15, 1.0, q) + rough;
  let de = dist - eat;
  let cov = clamp(smoothstep(-w, w, de / tpp), 0.0, 1.0) * (1.0 - smoothstep(0.9, 1.0, q));
  let hope = i.e0.w > 0.5;
  let g = i.e1.y;
  var ink = select(vec3f(0.80, 0.84, 0.92), vec3f(1.0, 0.84, 0.52), hope);
  ink = ink * (1.0 + 0.55 * g);
  // charring, then the ember rim at the moving edge
  let ch = smoothstep(0.03, 0.35, q);
  ink = mix(ink, vec3f(0.07, 0.045, 0.03), ch);
  let band = 1.0 - smoothstep(0.0, 2.4, de);
  let ember = band * smoothstep(0.02, 0.15, q) * (1.0 - smoothstep(0.88, 1.0, q));
  let flick = 0.8 + 0.4 * vnoise(vec2f(u.screen.w * 6.0, i.lt.y * 40.0));
  let col = ink * (1.0 - ember) + (vec3f(1.0, 0.42, 0.07) * 1.5 + vec3f(1.0, 0.8, 0.45) * ember) * ember * flick;
  let a = i.e0.z;
  // a hope's halo: light just outside its letters, growing with the glow
  let halo = g * 0.45 * smoothstep(-6.0, 0.0, dist) * (1.0 - cov);
  return vec4f((col * cov + vec3f(1.0, 0.8, 0.45) * halo) * a, cov * a * 0.94);
}

// The flame's fuel: red, fuel given off while a letter burns; green, its heat.
@fragment fn fsFuel(i: VO) -> @location(0) vec4f {
  let s = textureSampleLevel(atlas, smp, i.uv, 0.0).r;
  let dist = (s - 0.5) * 12.0;
  let q = letterQ(i.e1.x, i.lt.x, i.lt.y);
  let eat = 4.6 * smoothstep(0.15, 1.0, q);
  let cov = smoothstep(-2.0, 2.0, dist - eat + 1.5);
  let pyro = cov * smoothstep(0.02, 0.15, q) * (1.0 - smoothstep(0.8, 0.98, q));
  let heat = cov * smoothstep(0.0, 0.08, q) * (1.0 - smoothstep(0.85, 1.0, q));
  return vec4f(pyro, heat, 0.0, 0.0) * i.e0.z;
}
`;

// createWords(ctx, model, hooks) -> the part. hooks: { burn(e, now) -> p or
// -1, glow(e, now) -> 0..1, topInset() -> css px, fuelFormat }.
export function createWords(ctx, model, hooks) {
  const { device, format, S, clock, text } = ctx;
  const mod = device.createShaderModule({ label: 'worries.words.wgsl', code: WORDS_WGSL });
  const bgl = device.createBindGroupLayout({
    label: 'worries.words.bgl',
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } }
    ]
  });
  const layout = device.createPipelineLayout({ label: 'worries.words.layout', bindGroupLayouts: [bgl] });
  const vbuf = [{ arrayStride: 48, stepMode: 'instance', attributes: [
    { shaderLocation: 0, offset: 0, format: 'float32x4' },
    { shaderLocation: 1, offset: 16, format: 'float32x4' },
    { shaderLocation: 2, offset: 32, format: 'float32x4' }
  ] }];
  const wordPipe = device.createRenderPipeline({
    label: 'worries.words', layout,
    vertex: { module: mod, entryPoint: 'vsWord', buffers: vbuf },
    fragment: { module: mod, entryPoint: 'fsWord', targets: [{ format, blend: {
      color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
    } }] },
    primitive: { topology: 'triangle-list' }
  });
  let fuelPipe = null;
  function fuelPipeline(fmt) {
    if (fuelPipe) return fuelPipe;
    fuelPipe = device.createRenderPipeline({
      label: 'worries.words.fuel', layout,
      vertex: { module: mod, entryPoint: 'vsFuel', buffers: vbuf },
      fragment: { module: mod, entryPoint: 'fsFuel', targets: [{ format: fmt, blend: {
        color: { srcFactor: 'one', dstFactor: 'one', operation: 'max' },
        alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'max' }
      } }] },
      primitive: { topology: 'triangle-list' }
    });
    return fuelPipe;
  }
  // made now, so the scene's error scope (gpu.js) checks it too
  fuelPipeline(hooks.fuelFormat || 'rg16float');
  const uniF = new Float32Array(4 + MAX_ENTRIES * 8);
  const uniBuf = device.createBuffer({ label: 'worries.words.uniforms', size: uniF.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const inst = new Float32Array(MAX_LETTERS * 12);
  const instBuf = device.createBuffer({ label: 'worries.words.letters', size: inst.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const bind = device.createBindGroup({ label: 'worries.words.bind', layout: bgl, entries: [
    { binding: 0, resource: { buffer: uniBuf } }, { binding: 1, resource: text.texture.createView() }, { binding: 2, resource: text.sampler }
  ] });
  const rec = { data: inst, count: 0 };

  // What is drawn: the shown entries, then the fading ones (entries.js).
  const list = [];                       // { e, fading, first, count, halfW, halfH }
  const ranges = new Int32Array(MAX_ENTRIES * 2);
  const halfs = new Float32Array(MAX_ENTRIES * 2);
  let nLetters = 0, builtV = -1, builtSize = 0, dirty = true;
  let pw = 1, ph = 1, dpr = 1, fade = 0;
  const field = { cx: 0, cy: 0, rx: 1, ry: 1, left: 0, right: 1, top: 0, bottom: 1 };
  const at = { x: 0, y: 0 };
  const posX = new Float64Array(MAX_ENTRIES), posY = new Float64Array(MAX_ENTRIES);
  const halfW = new Float64Array(MAX_ENTRIES), halfH = new Float64Array(MAX_ENTRIES);
  let size = 16, burningLetters = 0;

  function rebuild() {
    const m = model.model;
    list.length = 0;
    for (const e of m.shown) if (list.length < MAX_ENTRIES) list.push({ e, fading: false });
    for (const e of m.fading) if (list.length < MAX_ENTRIES) list.push({ e, fading: true });
    rec.count = 0;
    let ready = true;
    const lineH = size * 1.3;
    const maxW = Math.min((field.right - field.left) * 0.42, size * 15);
    const measure = s => text.measure(s, size, WEIGHT);
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const lines = wrapLines(it.e.t, measure, maxW);
      const blockH = lines.length * lineH;
      const first = rec.count;
      let wMax = 0;
      for (let l = 0; l < lines.length; l++) {
        const from = rec.count;
        const base = -blockH / 2 + lineH * l + size * 0.98;
        if (!text.layoutWord(lines[l], 0, base, size, WEIGHT, 0, rec, true)) ready = false;
        // each letter: its entry, its place along its line, a seed
        let lo = 1e9, hi = -1e9;
        for (let k = from; k < rec.count; k++) { const x = inst[k * 12]; if (x < lo) lo = x; if (x > hi) hi = x; }
        for (let k = from; k < rec.count; k++) {
          const o = k * 12;
          inst[o + 8] = i;
          inst[o + 9] = hi > lo ? (inst[o] - lo) / (hi - lo) : 0.5;
          inst[o + 10] = hash01(it.e.n, k - first);
          inst[o + 11] = 0;
        }
        wMax = Math.max(wMax, measure(lines[l]));
      }
      ranges[i * 2] = first; ranges[i * 2 + 1] = rec.count - first;
      halfs[i * 2] = wMax / 2; halfs[i * 2 + 1] = blockH / 2;
    }
    nLetters = rec.count;
    if (nLetters) device.queue.writeBuffer(instBuf, 0, inst, 0, nLetters * 12);
    builtV = m.version; builtSize = size;
    dirty = !ready;
  }

  const smooth = x => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

  return {
    resize(w, h, d) { pw = w; ph = h; dpr = d; },
    update(t, dt) {
      const want = S.worriesOn === true && S.worriesWordsOn !== false ? 1 : 0;
      fade += (want - fade) * (1 - Math.exp(-Math.max(0, dt) / 0.4));
      if (Math.abs(want - fade) < 0.002) fade = want;
      burningLetters = 0;
      if (fade <= 0) return;
      const now = clock.now();
      const cssW = S.W || pw / dpr, cssH = S.H || ph / dpr;
      fieldOf(S, cssW, cssH, hooks.topInset ? hooks.topInset() : 0, field);
      size = textSize(field);
      if (dirty || builtV !== model.model.version || Math.abs(builtSize - size) > 0.25) rebuild();
      uniF[0] = pw; uniF[1] = ph; uniF[2] = dpr; uniF[3] = (now % 100000) / 1000;
      for (let i = 0; i < list.length; i++) {
        placeEntry(list[i].e.slot, now, field, halfs[i * 2], halfs[i * 2 + 1], at);
        posX[i] = at.x; posY[i] = at.y; halfW[i] = halfs[i * 2]; halfH[i] = halfs[i * 2 + 1];
      }
      relax(posX, posY, halfW, halfH, list.length, field, RELAX_ITERS);
      for (let i = 0; i < list.length; i++) {
        const it = list[i], e = it.e, o = 4 + i * 8;
        at.x = posX[i]; at.y = posY[i];
        let a = smooth((now - e.at) / FADE_IN_MS);
        if (it.fading) a *= 1 - smooth((now - e.off) / FADE_OUT_MS);
        const p = hooks.burn ? hooks.burn(e, now) : -1;
        uniF[o] = at.x * dpr; uniF[o + 1] = at.y * dpr; uniF[o + 2] = a * fade; uniF[o + 3] = e.k === 'h' ? 1 : 0;
        uniF[o + 4] = p; uniF[o + 5] = hooks.glow ? hooks.glow(e, now) : 0; uniF[o + 6] = 1; uniF[o + 7] = 0;
        if (p > 0 && p < 1 && a > 0) {
          const from = ranges[i * 2], n = ranges[i * 2 + 1];
          for (let k = from; k < from + n; k++) {
            const q = letterBurn(p, inst[k * 12 + 9], inst[k * 12 + 10]);
            if (q > 0.05 && q < 0.9) burningLetters++;
          }
        }
      }
      device.queue.writeBuffer(uniBuf, 0, uniF, 0, 4 + list.length * 8);
    },
    draw(pass) {
      if (fade <= 0 || !nLetters) return;
      pass.setPipeline(wordPipe);
      pass.setBindGroup(0, bind);
      pass.setVertexBuffer(0, instBuf);
      pass.draw(6, nLetters);
    },
    // The burning letters into the flame's fuel pass (flame.js fuelPass).
    drawFuel(pass, fmt) {
      if (fade <= 0 || !nLetters || !burningLetters) return;
      pass.setPipeline(fuelPipeline(fmt));
      pass.setBindGroup(0, bind);
      pass.setVertexBuffer(0, instBuf);
      pass.draw(6, nLetters);
    },
    // How many letters are burning now.
    burning: () => burningLetters,
    // A burning letter's place for a spark: out.x, out.y in the screen's uv
    // (0 at the bottom). False when none is found in a few tries.
    sparkAt(out) {
      if (!burningLetters) return false;
      const now = clock.now();
      for (let tries = 0; tries < 12; tries++) {
        const i = (Math.random() * list.length) | 0;
        const n = ranges[i * 2 + 1];
        if (!n) continue;
        const p = hooks.burn ? hooks.burn(list[i].e, now) : -1;
        if (!(p > 0 && p < 1)) continue;
        const k = ranges[i * 2] + ((Math.random() * n) | 0);
        const q = letterBurn(p, inst[k * 12 + 9], inst[k * 12 + 10]);
        if (q < 0.1 || q > 0.9) continue;
        const o = 4 + i * 8;
        out.x = (uniF[o] + inst[k * 12] * dpr) / pw;
        out.y = 1 - (uniF[o + 1] + inst[k * 12 + 1] * dpr) / ph;
        return true;
      }
      return false;
    },
    busy() { return fade > 0 && (fade < 1 || list.length > 0); },
    destroy() { uniBuf.destroy(); instBuf.destroy(); }
  };
}
