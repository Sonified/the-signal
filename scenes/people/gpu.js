// The People scene's GPU half: the camera's picture as a grid of soft
// points of light. Loaded by its host (gpu/scene-host.js) the first time
// peopleOn goes on.
//
// How the camera reaches the GPU: each new camera frame (counted by the
// source, scenes/people/source.js, with requestVideoFrameCallback) is
// copied with queue.copyExternalImageToTexture into a plain 2D texture of
// the camera's own size. Chosen over importExternalTexture because the
// copy works the same in Chrome and Safari, keeps one bind group for the
// life of the texture (an external texture expires every frame and needs a
// new bind group each time, an allocation per frame), and happens once per
// camera frame (about 30 a second), not once per screen refresh.
//
// Per frame, all on the GPU:
//   sense  (compute, only when a new camera frame came) one thread per
//          particle reads four taps of the picture round its home, keeps
//          the colour and brightness, and the frame difference: the change
//          in brightness since the last frame, less the noise, held with a
//          short decay (the motion trail).
//   move   (compute, every frame) each particle springs toward its home
//          plus a slow drift whose reach is Gather's looseness, and is
//          pushed by motion at its home, away from where the motion is
//          strongest and a little to a side of its own.
//   draw   one instanced draw of soft points, lit additively, coloured from
//          the camera (true colour to warm), faded by the background
//          threshold.
//
// The arithmetic and its constants are scenes/people/field.js's, baked in
// here. Buffers are made when the grid changes (a new count, a new camera
// shape), never per frame. Per frame: one uniform write, at most one
// picture copy, two dispatches and one draw. Nothing allocated.
import {
  gridFor, homeOf, coverFit, gatherOf, gainOf,
  LUMA, WARM, WARM_LUM, KEEP_SOFT, MOTION_NOISE, MOTION_GAIN, MOTION_TAU, KICK_ACC
} from './field.js';
import { peopleSource, openPeopleCamera } from './source.js';

const FADE_S = 0.5;
const ignore = () => {};
const WG = 64;
const f = x => { const s = String(x); return s.indexOf('.') < 0 && s.indexOf('e') < 0 ? s + '.0' : s; };


export const SIM_WGSL = /* wgsl */`
// The uniform block; the same in both modules (and uni[] in create below).
struct U {
  grid: vec4f,   // cols, rows, count, primed (0 on the first camera frame)
  sim: vec4f,    // dt (s), time (s, wraps), loose (heights), spring
  sim2: vec4f,   // damping, kick, time since the last camera frame (s), picture aspect
  look: vec4f,   // threshold, colour, point half size (device px), mirror
  fit: vec4f,    // picture centre x, y, drawn width, height (device px)
  crop: vec4f,   // the picture's part of the source: u0, v0, u1, v1
  view: vec4f,   // screen width, height (device px), gain, fade
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read_write> parts: array<vec4f>;   // pos.xy (image space), vel.xy (heights/s)
@group(0) @binding(2) var<storage, read_write> cells: array<vec4f>;   // 2 per cell: rgb + luma, motion
@group(0) @binding(3) var cam: texture_2d<f32>;
@group(0) @binding(4) var smp: sampler;

const LUMA = vec3f(${f(LUMA[0])}, ${f(LUMA[1])}, ${f(LUMA[2])});
const NOISE = ${f(MOTION_NOISE)};
const GAIN = ${f(MOTION_GAIN)};
const TAU_M = ${f(MOTION_TAU)};
const KICK = ${f(KICK_ACC)};
const TAU = 6.283185307179586;

fn home(i: u32) -> vec2f {
  let cols = u32(u.grid.x);
  return vec2f((f32(i % cols) + 0.5) / u.grid.x, (f32(i / cols) + 0.5) / u.grid.y);
}

fn hash(x: u32) -> u32 {
  var h = x * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return (h >> 22u) ^ h;
}
fn rnd(i: u32, k: u32) -> f32 {
  return f32(hash(i * 8u + k) & 16777215u) / 16777216.0;
}

@compute @workgroup_size(${WG})
fn senseCam(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= u32(u.grid.z)) { return; }
  let h = home(i);
  var su = h.x;
  if (u.look.w > 0.5) { su = 1.0 - su; }
  let span = u.crop.zw - u.crop.xy;
  let base = u.crop.xy + vec2f(su, h.y) * span;
  let d = 0.25 * span / u.grid.xy;
  var c = textureSampleLevel(cam, smp, base + vec2f(-d.x, -d.y), 0.0).rgb;
  c += textureSampleLevel(cam, smp, base + vec2f(d.x, -d.y), 0.0).rgb;
  c += textureSampleLevel(cam, smp, base + vec2f(-d.x, d.y), 0.0).rgb;
  c += textureSampleLevel(cam, smp, base + vec2f(d.x, d.y), 0.0).rgb;
  c *= 0.25;
  let lum = dot(c, LUMA);
  let prev = cells[2u * i].w;
  var m = min(1.0, max(0.0, abs(lum - prev) - NOISE) * GAIN);
  if (u.grid.w < 0.5) { m = 0.0; }
  let held = cells[2u * i + 1u].x * exp(-u.sim2.z / TAU_M);
  cells[2u * i] = vec4f(c, lum);
  cells[2u * i + 1u] = vec4f(max(m, held), 0.0, 0.0, 0.0);
}

fn motionAt(i: u32) -> f32 { return cells[2u * i + 1u].x; }

@compute @workgroup_size(${WG})
fn stepParts(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= u32(u.grid.z)) { return; }
  let cols = u32(u.grid.x);
  let rows = u32(u.grid.y);
  let cx = i % cols;
  let cy = i / cols;
  let h = home(i);
  let dt = u.sim.x;
  let t = u.sim.y;
  let aspect = u.sim2.w;

  // the drift: two slow wobbles a particle of its own, reaching Gather's looseness
  let p0 = rnd(i, 0u) * TAU;
  let p1 = rnd(i, 1u) * TAU;
  let p2 = rnd(i, 2u) * TAU;
  let p3 = rnd(i, 3u) * TAU;
  let w1 = 0.25 + 0.45 * rnd(i, 4u);
  let w2 = 0.2 + 0.5 * rnd(i, 5u);
  let wob = vec2f(sin(t * w1 + p0) + 0.5 * sin(t * w2 * 1.7 + p1),
                  cos(t * w2 + p2) + 0.5 * cos(t * w1 * 1.3 + p3)) / 1.5;
  let off = wob * u.sim.z;
  let goal = h + vec2f(off.x / aspect, off.y);

  var p = parts[i];
  // the physics runs in heights, so it is the same across and down
  let toward = (goal - p.xy) * vec2f(aspect, 1.0);
  var acc = toward * u.sim.w - p.zw * u.sim2.x;

  // motion: away from where it is strongest, and a little to a side of its own
  let m = motionAt(i);
  if (m > 0.001 && u.sim2.y > 0.0) {
    let mL = motionAt(select(i, i - 1u, cx > 0u));
    let mR = motionAt(select(i, i + 1u, cx + 1u < cols));
    let mU = motionAt(select(i, i - cols, cy > 0u));
    let mD = motionAt(select(i, i + cols, cy + 1u < rows));
    let a = rnd(i, 6u) * TAU + t * 1.3;
    let dir = vec2f(mL - mR, mU - mD) * 3.0 + vec2f(cos(a), sin(a));
    let len = max(length(dir), 0.0001);
    acc += (dir / len) * (m * u.sim2.y * KICK);
  }

  var vel = p.zw + acc * dt;
  let speed = length(vel);
  if (speed > 3.0) { vel *= 3.0 / speed; }
  let pos = p.xy + vel * dt / vec2f(aspect, 1.0);
  parts[i] = vec4f(pos, vel);
}
`;

export const DRAW_WGSL = /* wgsl */`
// The uniform block; the same in both modules (and uni[] in create below).
struct U {
  grid: vec4f,   // cols, rows, count, primed (0 on the first camera frame)
  sim: vec4f,    // dt (s), time (s, wraps), loose (heights), spring
  sim2: vec4f,   // damping, kick, time since the last camera frame (s), picture aspect
  look: vec4f,   // threshold, colour, point half size (device px), mirror
  fit: vec4f,    // picture centre x, y, drawn width, height (device px)
  crop: vec4f,   // the picture's part of the source: u0, v0, u1, v1
  view: vec4f,   // screen width, height (device px), gain, fade
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> parts: array<vec4f>;
@group(0) @binding(2) var<storage, read> cells: array<vec4f>;

const WARM = vec3f(${f(WARM[0])}, ${f(WARM[1])}, ${f(WARM[2])});
const WARM_LUM = ${f(WARM_LUM)};
const SOFT = ${f(KEEP_SOFT)};

struct VO {
  @builtin(position) pos: vec4f,
  @location(0) q: vec2f,
  @location(1) col: vec3f,
};

@vertex
fn vsPoint(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
                                vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
  var o: VO;
  let q = corners[vi];
  let cell = cells[2u * ii];
  let lum = cell.w;
  var keep = 1.0;
  if (u.look.x > 0.0) { keep = smoothstep(u.look.x * (1.0 - SOFT), u.look.x, lum); }
  let warm = WARM * (lum / WARM_LUM);
  let c = mix(cell.rgb, warm, u.look.y) * (keep * u.view.z * u.view.w);
  o.q = q;
  o.col = c;
  if (max(c.r, max(c.g, c.b)) < 0.003) {
    // nothing to light: a point of no size, so no fragment runs
    o.pos = vec4f(-2.0, -2.0, 0.0, 1.0);
    return o;
  }
  let p = parts[ii].xy;
  let sp = u.fit.xy + (p - vec2f(0.5)) * u.fit.zw + q * u.look.z;
  o.pos = vec4f(sp.x / u.view.x * 2.0 - 1.0, 1.0 - sp.y / u.view.y * 2.0, 0.0, 1.0);
  return o;
}

@fragment
fn fsPoint(i: VO) -> @location(0) vec4f {
  let a = exp(-4.0 * dot(i.q, i.q)) - 0.0183;
  if (a <= 0.0) { discard; }
  return vec4f(i.col * a, 0.0);
}
`;

export function create(ctx) {
  const { device, format, S } = ctx;

  const simMod = device.createShaderModule({ label: 'people.sim.wgsl', code: SIM_WGSL });
  const drawMod = device.createShaderModule({ label: 'people.draw.wgsl', code: DRAW_WGSL });
  const simBgl = device.createBindGroupLayout({
    label: 'people.sim.bgl',
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
      { binding: 4, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } }
    ]
  });
  const drawBgl = device.createBindGroupLayout({
    label: 'people.draw.bgl',
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }
    ]
  });
  const simLayout = device.createPipelineLayout({ label: 'people.sim.layout', bindGroupLayouts: [simBgl] });
  const sensePipe = device.createComputePipeline({ label: 'people.sense', layout: simLayout, compute: { module: simMod, entryPoint: 'senseCam' } });
  const movePipe = device.createComputePipeline({ label: 'people.move', layout: simLayout, compute: { module: simMod, entryPoint: 'stepParts' } });
  const drawPipe = device.createRenderPipeline({
    label: 'people.points',
    layout: device.createPipelineLayout({ label: 'people.draw.layout', bindGroupLayouts: [drawBgl] }),
    vertex: { module: drawMod, entryPoint: 'vsPoint' },
    fragment: {
      module: drawMod, entryPoint: 'fsPoint',
      targets: [{ format, blend: {
        color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' }
      } }]
    },
    primitive: { topology: 'triangle-list' }
  });
  const sampler = device.createSampler({ label: 'people.sampler', magFilter: 'linear', minFilter: 'linear' });

  const uni = new Float32Array(28);
  const uniBuf = device.createBuffer({ label: 'people.uniforms', size: uni.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

  // The picture's texture, sized to the source; its bind group with it.
  let camTex = null, camW = 0, camH = 0;
  // The grid's buffers.
  let partBuf = null, cellBuf = null, cols = 0, rows = 0, count = 0, gridAspect = 0, gridWant = 0;
  let simBind = null, drawBind = null;

  // reused descriptors: nothing built per frame
  const copySrc = { source: null };
  const copyDst = { texture: null };
  const copySize = [0, 0];
  const passDesc = { label: 'people.compute' };
  const fit = { cx: 0, cy: 0, w: 0, h: 0 };
  const home = [0, 0];

  let pw = 1, ph = 1, dpr = 1;
  let fade = 0, target = 0;
  let lastSeq = 0, primed = false, frameAge = 0, sinceFrame = 0, newFrame = false;
  let askedCamera = false, simT = 0;

  function makeCamTex(w, h) {
    if (camTex) camTex.destroy();
    camW = w; camH = h;
    camTex = device.createTexture({
      label: 'people.camera', size: { width: w, height: h }, format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
    });
    copyDst.texture = camTex;
    copySize[0] = w; copySize[1] = h;
    primed = false;
    bindAll();
  }

  function makeGrid(want, aspect) {
    const g = gridFor(want, aspect);
    gridWant = want; gridAspect = aspect;
    if (g.cols === cols && g.rows === rows && partBuf) return;
    if (partBuf) partBuf.destroy();
    if (cellBuf) cellBuf.destroy();
    cols = g.cols; rows = g.rows; count = g.count;
    partBuf = device.createBuffer({ label: 'people.particles', size: count * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    cellBuf = device.createBuffer({ label: 'people.cells', size: count * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    // every particle starts at home, at rest
    const init = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) { homeOf(i, cols, rows, home); init[4 * i] = home[0]; init[4 * i + 1] = home[1]; }
    device.queue.writeBuffer(partBuf, 0, init);
    primed = false;
    bindAll();
  }

  function bindAll() {
    if (!partBuf) return;
    drawBind = device.createBindGroup({ label: 'people.draw.bind', layout: drawBgl, entries: [
      { binding: 0, resource: { buffer: uniBuf } },
      { binding: 1, resource: { buffer: partBuf } },
      { binding: 2, resource: { buffer: cellBuf } }
    ] });
    if (!camTex) { simBind = null; return; }
    simBind = device.createBindGroup({ label: 'people.sim.bind', layout: simBgl, entries: [
      { binding: 0, resource: { buffer: uniBuf } },
      { binding: 1, resource: { buffer: partBuf } },
      { binding: 2, resource: { buffer: cellBuf } },
      { binding: 3, resource: camTex.createView() },
      { binding: 4, resource: sampler }
    ] });
  }

  return {
    resize(w, h, d) { pw = w; ph = h; dpr = d || 1; },

    update(t, dt) {
      target = S.peopleOn ? 1 : 0;
      const step = Math.min(Math.max(dt || 0, 0), 1 / 20);
      fade += (target - fade) * (1 - Math.exp(-step / FADE_S));
      if (Math.abs(target - fade) < 0.002) fade = target;
      newFrame = false;
      if (fade <= 0) return;

      const src = peopleSource();
      if (!src) {
        if (!askedCamera) { askedCamera = true; openPeopleCamera().catch(ignore); }
        return;
      }
      const w = src.width(), h = src.height();
      if (!(w > 0 && h > 0)) return;
      const crop = src.crop;
      const aspect = (w * (crop[2] - crop[0])) / (h * (crop[3] - crop[1]));
      if (w !== camW || h !== camH) makeCamTex(w, h);
      if (S.peopleCount !== gridWant || Math.abs(aspect - gridAspect) > 0.01) makeGrid(S.peopleCount, aspect);

      sinceFrame += step;
      const seq = src.seq();
      if (seq !== lastSeq && seq > 0) {
        lastSeq = seq;
        copySrc.source = src.el;
        try {
          device.queue.copyExternalImageToTexture(copySrc, copyDst, copySize);
          newFrame = true;
          frameAge = sinceFrame;
          sinceFrame = 0;
        } catch (e) { /* a frame not ready to copy: the next one will be */ }
      }

      simT = (simT + step) % 600;
      const gat = gatherOf(S.peopleGather);
      coverFit(aspect, S.edgeInset || 0, S.W || pw / dpr, S.H || ph / dpr, fit);
      const cellPx = fit.w * dpr / cols;

      uni[0] = cols; uni[1] = rows; uni[2] = count; uni[3] = primed ? 1 : 0;
      uni[4] = step; uni[5] = simT; uni[6] = gat.loose; uni[7] = gat.spring;
      uni[8] = gat.damp; uni[9] = S.peopleKick; uni[10] = frameAge; uni[11] = aspect;
      uni[12] = S.peopleThreshold; uni[13] = S.peopleColour; uni[14] = S.peopleSize * cellPx; uni[15] = S.peopleMirror ? 1 : 0;
      uni[16] = fit.cx * dpr; uni[17] = fit.cy * dpr; uni[18] = fit.w * dpr; uni[19] = fit.h * dpr;
      uni[20] = crop[0]; uni[21] = crop[1]; uni[22] = crop[2]; uni[23] = crop[3];
      uni[24] = pw; uni[25] = ph; uni[26] = gainOf(S.peopleSize); uni[27] = fade;
      device.queue.writeBuffer(uniBuf, 0, uni);
    },

    encode(encoder) {
      if (fade <= 0 || !simBind || !lastSeq) return;
      const groups = Math.ceil(count / WG);
      const cp = encoder.beginComputePass(passDesc);
      cp.setBindGroup(0, simBind);
      if (newFrame) {
        cp.setPipeline(sensePipe);
        cp.dispatchWorkgroups(groups);
        primed = true;
      }
      cp.setPipeline(movePipe);
      cp.dispatchWorkgroups(groups);
      cp.end();
    },

    draw(pass) {
      if (fade <= 0 || !drawBind || !lastSeq) return;
      pass.setPipeline(drawPipe);
      pass.setBindGroup(0, drawBind);
      pass.draw(6, count);
    },

    // the camera keeps it moving while it is on
    busy() { return fade > 0 || target > 0; },

    // for the playground's readout
    stats() { return { cols, rows, count, camW, camH, bytes: count * 48 }; },

    destroy() {
      uniBuf.destroy();
      if (camTex) camTex.destroy();
      if (partBuf) partBuf.destroy();
      if (cellBuf) cellBuf.destroy();
    }
  };
}
