// Part 3 of the Worries scene: the flame. A port of the 16-bit float flame
// in explorations/spellaria/prototypes/html/flame-live.html (WebGL2, every
// field a half-float RGBA16F texture), the same engine fireplace-live.html
// burns its logs with: semi-Lagrangian advection, combustion (fuel burns
// where it is hot, burning heats and makes smoke, hot gas cools by
// glowing), buoyancy, vorticity confinement, turbulence, expansion where it
// burns, and a Jacobi pressure projection, then the same display shader
// (flame visible only where fuel is still burning, orange edges, glow, the
// 1 - exp(-1.7 c) tone curve) and the same display-only sparks. The GLSL is
// carried over line for line into WGSL; its constants are the prototype's
// defaults (heat 3, lift 0.07, swirl 0.3, turbulence 0.25, cooling 1,
// smoke 0.6, expansion 0.9, 26 pressure passes at High).
//
// What changed, and only this. There is no burner: the fuel comes from the
// burning letters, drawn each frame by words.js into this part's fuel
// texture (red: fuel given off, green: the letter's heat), and taken up as
// fireplace-live takes up the gas its hot wood gives off (0.15 times the
// fuel, with its flicker noise, and the gas at least 0.75 of the letter's
// heat). The grid covers the whole screen at its aspect. The picture is
// drawn into the scene's own target (ctx.target) at a fraction of the
// screen and laid over it premultiplied: the light adds, the smoke dims a
// little, and there is no backdrop (the prototype's near-black wall and
// burner are the app's own picture here). Sparks start at burning letters
// (words.js) rather than from a read back of the flame, so nothing is read
// back from the GPU. The textures are 16-bit floats as in the prototype:
// rgba16float for the dye (temperature, fuel, smoke, burning), rg16float
// for the velocity and the fuel, r16float for curl, divergence and
// pressure, the last three narrower than the prototype's RGBA16F because
// only their first channel was ever read (same numbers, a quarter of the
// memory traffic).
//
// Time: the simulation steps at the prototype's 60 a second whatever the
// display's rate (at most two steps a frame). It runs only while letters
// burn and for IDLE_MS after, so outside the burn it costs nothing.
//
// Quality (worriesQuality, this machine's own): the grid's cells and the
// pressure passes per step. Auto is Low on a phone, High otherwise.
//   Low     ~24,000 cells (about 105 x 230 on a phone), 16 pressure passes, picture at 0.40 of the screen
//   Medium  ~48,000 cells, 20 pressure passes, picture at 0.50
//   High    ~98,000 cells (the prototype's 256 x 384), 26 passes, 0.75
// A step is 7 + passes full-grid draws: Low 23 x 24k = 0.55 M cell-draws a
// step (33 M a second at 60 steps), Medium 1.3 M (78 M a second), High
// 33 x 98k = 3.2 M (194 M a second). Each cell-draw reads 1 to 10 texels.
// The memory: Low 1.0 MB of textures, High 4.1 MB. Below about 20,000
// cells the bilinear picture of the coarse grid shows square steps at the
// flame's faint edges, so Low stops there.
//
// Allocation per frame: none (the bind groups for every ping-pong pairing
// are made when the grid is sized).

export const QUALITY = {
  low: { cells: 24000, jacobi: 16, scale: 0.40 },
  medium: { cells: 48000, jacobi: 20, scale: 0.50 },
  high: { cells: 98304, jacobi: 26, scale: 0.75 }
};
const STEP_MS = 1000 / 60;
const IDLE_MS = 7000;           // after the last fuel, the flame keeps stepping this long
const NS = 360;                 // sparks, as in the prototype
// Fuel taken up from a burning letter a step: fireplace-live takes 0.024 of
// the gas inside a log and 0.15 at its skin; a letter is all skin and thin.
const FUEL_GAIN = 0.03;

// The grid for a screen of pw x ph pixels: cells spread at its aspect.
export function gridFor(quality, pw, ph) {
  const q = QUALITY[quality] || QUALITY.high;
  const aspect = Math.max(0.2, Math.min(5, pw / Math.max(1, ph)));
  const gw = Math.max(16, Math.round(Math.sqrt(q.cells * aspect)));
  const gh = Math.max(16, Math.round(q.cells / gw));
  return { gw, gh, jacobi: q.jacobi, scale: q.scale };
}

const SIM_WGSL = /* wgsl */`
struct U {
  px: vec2f, grid: vec2f,
  view: vec2f, time: f32, aspect: f32,
  buoy: f32, conf: f32, turb: f32, cool: f32,
  heat: f32, smoke: f32, expand: f32, dissVel: f32,
  air: f32, fuelGain: f32, opacity: f32, spare: f32,
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var t0: texture_2d<f32>;
@group(0) @binding(3) var t1: texture_2d<f32>;
@group(0) @binding(4) var t2: texture_2d<f32>;

// GL's uv (0 at the bottom) on WebGPU's textures (row 0 at the top).
fn tx0(p: vec2f) -> vec4f { return textureSampleLevel(t0, smp, vec2f(p.x, 1.0 - p.y), 0.0); }
fn tx1(p: vec2f) -> vec4f { return textureSampleLevel(t1, smp, vec2f(p.x, 1.0 - p.y), 0.0); }
fn tx2(p: vec2f) -> vec4f { return textureSampleLevel(t2, smp, vec2f(p.x, 1.0 - p.y), 0.0); }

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

@vertex
fn vsFull(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var pts = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(pts[vi], 0.0, 1.0);
}
// The grid's uv at a fragment of a grid-sized target.
fn gridUv(pos: vec4f) -> vec2f { return vec2f(pos.x * u.px.x, 1.0 - pos.y * u.px.y); }

// advect: what blows out of the frame is gone
fn advect(uv: vec2f, diss: f32, dye: bool) -> vec4f {
  let v = tx0(uv).xy;
  let c = uv - v * u.px;
  let inside = step(0.0, c.x) * step(c.x, 1.0) * step(0.0, c.y) * step(c.y, 1.0);
  if (dye) { return diss * inside * tx1(c); }
  return diss * inside * tx0(c);
}
@fragment fn fsAdvectVel(@builtin(position) pos: vec4f) -> @location(0) vec4f { return advect(gridUv(pos), u.dissVel, false); }
@fragment fn fsAdvectDye(@builtin(position) pos: vec4f) -> @location(0) vec4f { return advect(gridUv(pos), 1.0, true); }

// combust: t0 dye, t1 the letters' fuel (r fuel given off, g heat)
@fragment fn fsCombust(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = gridUv(pos);
  let d = tx0(uv);
  var T = d.r; var F = d.g; var S = d.b;
  let o = 1.5 * u.px;
  let wl = tx1(uv - vec2f(o.x, 0.0)); let wr = tx1(uv + vec2f(o.x, 0.0));
  let wb = tx1(uv - vec2f(0.0, o.y)); let wt = tx1(uv + vec2f(0.0, o.y));
  let wc = tx1(uv);
  let pyro = max(max(max(wl.r, wr.r), max(wb.r, wt.r)), wc.r);
  let Tw = max(max(max(wl.g, wr.g), max(wb.g, wt.g)), wc.g);
  let n = 0.5 + 1.0 * vnoise(vec2f(uv.x * 60.0, u.time * 2.6 + uv.y * 9.0));
  F = F + u.fuelGain * pyro * n;
  T = max(T, 0.75 * Tw * step(0.3, Tw));
  let burn = F * 0.048 * u.air * smoothstep(0.10, 0.28, T);
  F = F - burn; T = T + burn * u.heat; S = S + burn * u.smoke;
  T = T - u.cool * (0.012 * T + 0.030 * T * T * T * T); T = max(T, 0.0);
  S = min(S * 0.986, 1.6); F = F * 0.998;
  return vec4f(T, F, S, burn);
}

@fragment fn fsCurl(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = gridUv(pos);
  let l = tx0(uv - vec2f(u.px.x, 0.0)).y; let r = tx0(uv + vec2f(u.px.x, 0.0)).y;
  let b = tx0(uv - vec2f(0.0, u.px.y)).x; let t = tx0(uv + vec2f(0.0, u.px.y)).x;
  return vec4f(0.5 * ((r - l) - (t - b)), 0.0, 0.0, 1.0);
}

// forces: t0 velocity, t1 dye, t2 curl
@fragment fn fsForces(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = gridUv(pos);
  var v = tx0(uv).xy;
  let d = tx1(uv);
  v.y = v.y + u.buoy * d.r;
  let cL = tx2(uv - vec2f(u.px.x, 0.0)).r; let cR = tx2(uv + vec2f(u.px.x, 0.0)).r;
  let cB = tx2(uv - vec2f(0.0, u.px.y)).r; let cT = tx2(uv + vec2f(0.0, u.px.y)).r;
  let c = tx2(uv).r;
  var g = 0.5 * vec2f(abs(cR) - abs(cL), abs(cT) - abs(cB));
  g = g / (length(g) + 1e-5);
  v = v + u.conf * c * vec2f(g.y, -g.x);
  let q = uv * u.grid / 7.0;
  v = v + u.turb * min(d.r, 1.2) * (vec2f(vnoise(q + vec2f(0.0, u.time * 2.1)), vnoise(q + vec2f(31.7, u.time * 1.6))) - 0.5);
  return vec4f(v, 0.0, 1.0);
}

// divergence, less the expansion where it burns: t0 velocity, t1 dye
@fragment fn fsDiv(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = gridUv(pos);
  let l = tx0(uv - vec2f(u.px.x, 0.0)).x; let r = tx0(uv + vec2f(u.px.x, 0.0)).x;
  var b = tx0(uv - vec2f(0.0, u.px.y)).y; let t = tx0(uv + vec2f(0.0, u.px.y)).y;
  if (uv.y < 1.5 * u.px.y) { b = 0.0; }
  return vec4f(0.5 * ((r - l) + (t - b)) - u.expand * tx1(uv).a, 0.0, 0.0, 1.0);
}

// one Jacobi pass: t0 pressure, t1 divergence
@fragment fn fsPressure(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = gridUv(pos);
  if (uv.y > 1.0 - 1.5 * u.px.y || uv.x < 1.5 * u.px.x || uv.x > 1.0 - 1.5 * u.px.x) { return vec4f(0.0); }
  let l = tx0(uv - vec2f(u.px.x, 0.0)).r; let r = tx0(uv + vec2f(u.px.x, 0.0)).r;
  let b = tx0(uv - vec2f(0.0, u.px.y)).r; let t = tx0(uv + vec2f(0.0, u.px.y)).r;
  return vec4f((l + r + b + t - tx1(uv).r) * 0.25, 0.0, 0.0, 1.0);
}

// the pressure's gradient taken off: t0 pressure, t1 velocity
@fragment fn fsGrad(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = gridUv(pos);
  let l = tx0(uv - vec2f(u.px.x, 0.0)).r; let r = tx0(uv + vec2f(u.px.x, 0.0)).r;
  let b = tx0(uv - vec2f(0.0, u.px.y)).r; let t = tx0(uv + vec2f(0.0, u.px.y)).r;
  var v = tx1(uv).xy - 0.5 * vec2f(r - l, t - b);
  if (uv.y < 1.5 * u.px.y) { v = vec2f(0.0); }
  return vec4f(clamp(v, vec2f(-6.0), vec2f(6.0)), 0.0, 1.0);
}

// ---- the picture: flame-live's show, premultiplied over the app ----
fn ramp(t0_: f32) -> vec3f {
  let t = clamp(t0_, 0.0, 1.7);
  return vec3f(smoothstep(0.13, 0.50, t), 0.86 * smoothstep(0.32, 1.0, t), 0.72 * smoothstep(0.85, 1.5, t));
}
@fragment fn fsShow(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = vec2f(pos.x * u.view.x, 1.0 - pos.y * u.view.y);
  let d = tx0(uv);
  // a flame is only visible where fuel is still burning; spent hot gas is dark
  let lum = smoothstep(0.012, 0.20, d.g);
  // edges of the flame, where fuel is nearly spent, read cooler: orange, then red
  let vis = smoothstep(0.004, 0.09, d.g);
  let e = ramp(d.r * (0.42 + 0.58 * lum)) * (0.3 + 0.7 * d.r * d.r) * vis * 1.25 + vec3f(1.0, 0.62, 0.28) * d.a * 22.0;
  var glow = vec3f(0.0);
  for (var i = 0; i < 12; i = i + 1) {
    let a = f32(i) * 0.5236;
    let rad = select(15.0, 7.0, (i % 2) == 0);
    let tg = tx0(uv + vec2f(cos(a), sin(a)) * rad * u.px).rg;
    glow = glow + ramp(tg.x) * tg.x * tg.x * smoothstep(0.012, 0.20, tg.y);
  }
  // The prototype tone-maps its light together with its near-black wall
  // and shows the sum. Over the app's own picture the light added is that
  // sum less the wall alone, so a flame here reads as it did there, faint
  // gas no brighter than it showed against the wall.
  let wall = vec3f(0.012, 0.013, 0.019);
  let lit = pow(1.0 - exp(-1.7 * (wall + e + glow * 0.035)), vec3f(1.0 / 2.2));
  let base = pow(1.0 - exp(-1.7 * wall), vec3f(1.0 / 2.2));
  let col = max(lit - base, vec3f(0.0));
  // the smoke: the prototype's grey at up to 0.55, over the app's picture
  let sm = clamp(d.b * 0.30, 0.0, 0.55) * 0.6;
  return vec4f(col + vec3f(0.05) * sm, sm) * u.opacity;
}

// ---- the sparks: display-only points, as the prototype's ----
struct SO { @builtin(position) pos: vec4f, @location(0) pc: vec2f, @location(1) life: f32 };
@vertex
fn vsSpark(@builtin(vertex_index) vi: u32, @location(0) sp: vec4f) -> SO {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
  let k = corners[vi];
  var o: SO;
  // sp: uv (0 at the bottom), life 0..1, and the point's size in target px
  let half = sp.w * 0.5 * u.view;
  let c = vec2f(sp.x * 2.0 - 1.0, sp.y * 2.0 - 1.0);
  o.pos = select(vec4f(c + k * half * 2.0, 0.0, 1.0), vec4f(-9.0, -9.0, 0.0, 1.0), sp.z <= 0.0);
  o.pc = k * 0.5 + 0.5;
  o.life = sp.z;
  return o;
}
@fragment
fn fsSpark(i: SO) -> @location(0) vec4f {
  let a = smoothstep(0.5, 0.08, length(i.pc - 0.5));
  let c = mix(vec3f(0.85, 0.13, 0.02), vec3f(1.0, 0.78, 0.38), i.life);
  return vec4f(c * a * (0.25 + 1.3 * i.life) * u.opacity, 0.0);
}
`;

// createFlame(ctx) -> the part. ctx: the scene's context (device, S, target).
export function createFlame(ctx) {
  const { device } = ctx;
  const mod = device.createShaderModule({ label: 'worries.flame.wgsl', code: SIM_WGSL });
  const bgl = device.createBindGroupLayout({
    label: 'worries.flame.bgl',
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } }
    ]
  });
  const layout = device.createPipelineLayout({ label: 'worries.flame.layout', bindGroupLayouts: [bgl] });
  const pipe = (entry, format, blend) => device.createRenderPipeline({
    label: 'worries.flame.' + entry, layout,
    vertex: { module: mod, entryPoint: 'vsFull' },
    fragment: { module: mod, entryPoint: entry, targets: [blend ? { format, blend } : { format }] },
    primitive: { topology: 'triangle-list' }
  });
  const P = {
    advVel: pipe('fsAdvectVel', 'rg16float'), advDye: pipe('fsAdvectDye', 'rgba16float'),
    combust: pipe('fsCombust', 'rgba16float'), curl: pipe('fsCurl', 'r16float'),
    forces: pipe('fsForces', 'rg16float'), div: pipe('fsDiv', 'r16float'),
    pressure: pipe('fsPressure', 'r16float'), grad: pipe('fsGrad', 'rg16float')
  };
  // The picture's own target, at a fraction of the screen (the quality's).
  const PREMUL = {
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
  };
  const ADD = {
    color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
    alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' }
  };
  let tgt = null, tgtScale = 0, tgtFormat = ctx.format;
  const targets = new Map();
  let showPipe = null, sparkPipe = null;
  function makeShow(format) {
    tgtFormat = format;
    showPipe = pipe('fsShow', format, PREMUL);
    sparkPipe = device.createRenderPipeline({
      label: 'worries.flame.sparks', layout,
      vertex: { module: mod, entryPoint: 'vsSpark', buffers: [{ arrayStride: 16, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] }] },
      fragment: { module: mod, entryPoint: 'fsSpark', targets: [{ format, blend: ADD }] },
      primitive: { topology: 'triangle-list' }
    });
  }

  // made now, so the scene's error scope (gpu.js) checks them too
  makeShow(ctx.format);

  const sampler = device.createSampler({ label: 'worries.flame.sampler', magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  const uniBuf = device.createBuffer({ label: 'worries.flame.uniforms', size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const uni = new Float32Array(20);
  const dummy = device.createTexture({ label: 'worries.flame.dummy', size: [1, 1], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING });
  const dummyView = dummy.createView();
  const sparkBuf = device.createBuffer({ label: 'worries.flame.sparks', size: NS * 16, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const sp = new Float32Array(NS * 4);       // x, y (uv), life 0..1, size (target px)
  const sv = new Float32Array(NS * 2), sl = new Float32Array(NS), sm = new Float32Array(NS).fill(1);
  const spot = { x: 0, y: 0 };

  // ---- the grid's textures and every pass's bind group ----
  let gw = 0, gh = 0, jacobi = 26, quality = '', allocated = false;
  let tex = [];
  let vel, dye, prs, curlV, divV, fuelV;
  let bg = null, rp = null;
  let vi = 0, di = 0, pi = 0;
  let fuelPassDesc = null;
  const clearDescs = [];

  function target(label, format) {
    const t = device.createTexture({ label: 'worries.flame.' + label, size: [gw, gh], format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    tex.push(t);
    return t.createView();
  }
  const passOf = view => ({ colorAttachments: [{ view, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }] });
  const bind = (a, b, c) => device.createBindGroup({ layout: bgl, entries: [
    { binding: 0, resource: { buffer: uniBuf } }, { binding: 1, resource: sampler },
    { binding: 2, resource: a || dummyView }, { binding: 3, resource: b || dummyView }, { binding: 4, resource: c || dummyView }
  ] });

  function allocate(g) {
    for (const t of tex) t.destroy();
    tex = [];
    gw = g.gw; gh = g.gh; jacobi = g.jacobi;
    vel = [target('vel0', 'rg16float'), target('vel1', 'rg16float')];
    dye = [target('dye0', 'rgba16float'), target('dye1', 'rgba16float')];
    prs = [target('p0', 'r16float'), target('p1', 'r16float')];
    curlV = target('curl', 'r16float'); divV = target('div', 'r16float');
    fuelV = target('fuel', 'rg16float');
    rp = { vel: vel.map(passOf), dye: dye.map(passOf), prs: prs.map(passOf), curl: passOf(curlV), div: passOf(divV) };
    fuelPassDesc = passOf(fuelV);
    bg = {
      advVel: [bind(vel[0]), bind(vel[1])],
      advDye: [[bind(vel[0], dye[0]), bind(vel[0], dye[1])], [bind(vel[1], dye[0]), bind(vel[1], dye[1])]],
      combust: [bind(dye[0], fuelV), bind(dye[1], fuelV)],
      curl: [bind(vel[0]), bind(vel[1])],
      forces: [[bind(vel[0], dye[0], curlV), bind(vel[0], dye[1], curlV)], [bind(vel[1], dye[0], curlV), bind(vel[1], dye[1], curlV)]],
      div: [[bind(vel[0], dye[0]), bind(vel[0], dye[1])], [bind(vel[1], dye[0]), bind(vel[1], dye[1])]],
      pressure: [bind(prs[0], divV), bind(prs[1], divV)],
      grad: [[bind(prs[0], vel[0]), bind(prs[0], vel[1])], [bind(prs[1], vel[0]), bind(prs[1], vel[1])]],
      show: [bind(dye[0]), bind(dye[1])]
    };
    clearDescs.length = 0;
    for (const v of [vel[0], vel[1], dye[0], dye[1], prs[0], prs[1]]) clearDescs.push(passOf(v));
    vi = di = pi = 0;
    allocated = true;
    needClear = true;
  }

  function full(enc, desc, pipeline, group) {
    const p = enc.beginRenderPass(desc);
    p.setPipeline(pipeline);
    p.setBindGroup(0, group);
    p.draw(3);
    p.end();
  }
  // One step of the prototype's step(), in its order.
  function step(enc) {
    full(enc, rp.vel[1 - vi], P.advVel, bg.advVel[vi]); vi = 1 - vi;
    full(enc, rp.dye[1 - di], P.advDye, bg.advDye[vi][di]); di = 1 - di;
    full(enc, rp.dye[1 - di], P.combust, bg.combust[di]); di = 1 - di;
    full(enc, rp.curl, P.curl, bg.curl[vi]);
    full(enc, rp.vel[1 - vi], P.forces, bg.forces[vi][di]); vi = 1 - vi;
    full(enc, rp.div, P.div, bg.div[vi][di]);
    for (let i = 0; i < jacobi; i++) { full(enc, rp.prs[1 - pi], P.pressure, bg.pressure[pi]); pi = 1 - pi; }
    full(enc, rp.vel[1 - vi], P.grad, bg.grad[pi][vi]); vi = 1 - vi;
  }

  let pw = 0, ph = 0, simT = 0, acc = 0, lastFuel = -1e12, running = false, needClear = true, opacity = 0;
  let stepsDue = 0, sparkRate = 0, sparkSource = null, live = 0;

  function pickQuality() {
    const q = ctx.S.worriesQuality;
    if (q === 'low' || q === 'medium' || q === 'high') return q;
    const phone = (ctx.platform && ctx.platform.isPhone) || Math.min(pw, ph) / Math.max(1, ctx.platform && ctx.platform.dpr || 1) < 600;
    return phone ? 'low' : 'high';
  }

  function sparksStep(rate) {
    let n = 0;
    if (rate > 0 && sparkSource) n = Math.floor(rate + Math.random() * Math.min(1, rate * 2));
    // the prototype's sizes are canvas px of a 768 px tall canvas filling the screen's height
    const life = 1, kick = 1, sizeK = (tgt ? tgt.height : ph) / 768;
    // the prototype's motions are in the uv of a 256 x 384 grid: scaled to
    // this grid, so a spark moves as many cells as it did there
    const kx = 256 / Math.max(16, gw), ky = 384 / Math.max(16, gh);
    for (let i = 0; i < NS; i++) {
      const o = 4 * i;
      if (sl[i] > 0) {
        sl[i] -= 1 / 60;
        sv[2 * i] = sv[2 * i] * 0.985 + (Math.random() - 0.5) * 0.0011 * kx;
        sv[2 * i + 1] += 0.00005 * ky - sv[2 * i + 1] * 0.012;
        sp[o] += sv[2 * i]; sp[o + 1] += sv[2 * i + 1];
        sp[o + 2] = Math.max(0, sl[i] / sm[i]);
        sp[o + 3] = (1.5 + 3.2 * sp[o + 2]) * sizeK;
        if (sl[i] <= 0 || sp[o + 1] > 1.02) { sl[i] = 0; sp[o + 2] = 0; }
      } else if (n > 0 && sparkSource(spot)) {
        n--;
        sm[i] = sl[i] = (0.4 + Math.random() * 1.5) * life;
        sp[o] = spot.x; sp[o + 1] = spot.y; sp[o + 2] = 1; sp[o + 3] = 4.7 * sizeK;
        sv[2 * i] = (Math.random() - 0.5) * 0.005 * kick * kx;
        sv[2 * i + 1] = (0.004 + Math.random() * 0.009) * kick * ky;
      }
    }
  }

  return {
    // The fuel texture's format and a pass into it (cleared), for words.js.
    fuelFormat: 'rg16float',
    // Where sparks start: fn(out) -> bool, writing out.x, out.y in the
    // grid's uv (0 at the bottom). Set by gpu.js from the words.
    setSparkSource(fn) { sparkSource = typeof fn === 'function' ? fn : null; },
    resize(w, h) { pw = w; ph = h; },
    // want: whether letters are burning now (fuel is coming). rate: sparks a step.
    update(t, dt, want, rate) {
      const S = ctx.S;
      const now = performance.now();
      if (want) lastFuel = now;
      const on = S.worriesFlameOn !== false && S.worriesOn === true;
      running = on && pw > 0 && now - lastFuel < IDLE_MS;
      const fadeTo = running ? 1 : 0;
      opacity += (fadeTo - opacity) * (1 - Math.exp(-Math.max(0, dt) / 0.6));
      if (Math.abs(fadeTo - opacity) < 0.003) opacity = fadeTo;
      sparkRate = want ? rate : 0;
      stepsDue = 0;
      if (!running) { acc = 0; if (opacity <= 0) { needClear = true; live = 0; } return; }
      // the grid: sized at the first need, and again only between burns
      const q = pickQuality();
      const g = gridFor(q, pw, ph);
      if (!allocated || (q !== quality || Math.abs(g.gw / g.gh - gw / gh) > 0.05) && needClear) {
        quality = q; allocate(g);
      }
      if (!tgt || tgtScale !== g.scale) {
        // one target per scale ever asked for (the host keeps each sized)
        tgtScale = g.scale;
        tgt = targets.get(g.scale) || null;
        if (!tgt) { tgt = ctx.target({ scale: g.scale }); targets.set(g.scale, tgt); }
        if (!showPipe || tgt.format !== tgtFormat) makeShow(tgt.format);
      }
      acc += Math.min(Math.max(0, dt) * 1000, 100);
      while (acc >= STEP_MS && stepsDue < 2) { acc -= STEP_MS; stepsDue++; }
      if (acc > STEP_MS) acc = 0;
      simT += stepsDue / 60;
      uni[0] = 1 / gw; uni[1] = 1 / gh; uni[2] = gw; uni[3] = gh;
      uni[4] = 1 / Math.max(1, tgt.width); uni[5] = 1 / Math.max(1, tgt.height); uni[6] = simT % 1000; uni[7] = gw / gh;
      uni[8] = 0.07; uni[9] = 0.3; uni[10] = 0.25; uni[11] = 1.0;     // lift, swirl, turbulence, cooling
      uni[12] = 3.0; uni[13] = 0.6; uni[14] = 0.9; uni[15] = 0.996;   // heat of burning, smoke, expansion, velocity kept
      uni[16] = 1.0; uni[17] = FUEL_GAIN; uni[18] = 1.0; uni[19] = 0;      // air, fuel taken up, (opacity: the composite's)
      device.queue.writeBuffer(uniBuf, 0, uni);
      for (let i = 0; i < stepsDue; i++) sparksStep(sparkRate);
      if (stepsDue) device.queue.writeBuffer(sparkBuf, 0, sp);
      live = 1;
    },
    // The fuel pass, cleared, for the words to draw their burning letters
    // into; null while the flame rests. The caller ends it.
    fuelPass(enc) {
      if (!running || !allocated) return null;
      return enc.beginRenderPass(fuelPassDesc);
    },
    encode(enc) {
      if (!running || !allocated || !tgt) return;
      if (needClear) {
        for (let i = 0; i < clearDescs.length; i++) enc.beginRenderPass(clearDescs[i]).end();
        needClear = false;
      }
      for (let i = 0; i < stepsDue; i++) step(enc);
      const p = tgt.pass(enc);
      p.setPipeline(showPipe);
      p.setBindGroup(0, bg.show[di]);
      p.draw(3);
      p.setPipeline(sparkPipe);
      p.setBindGroup(0, bg.show[di]);
      p.setVertexBuffer(0, sparkBuf);
      p.draw(6, NS);
      p.end();
    },
    draw(pass) {
      if (!tgt || opacity <= 0 || !live) return;
      tgt.composite(pass, opacity);
    },
    busy() { return running || (opacity > 0 && opacity < 1); },
    // For the headless check (tools are outside the app): the grid now.
    info() { return { gw, gh, jacobi, quality, running, scale: tgtScale }; },
    destroy() { for (const t of tex) t.destroy(); uniBuf.destroy(); sparkBuf.destroy(); dummy.destroy(); }
  };
}
