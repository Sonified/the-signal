// "The sun illuminates": every ball that arrives adds to a warmth round the
// centre, which settles slowly, and the scene draws it as an additive glow.
// This scene draws it itself; the Sun layer is not touched.
//
// The warmth is a sum over arrivals on the room clock,
//   W(t) = sum over arrivals a <= t of exp(-(t - a) / GLOW_TAU_MS)
// kept per thrower as a record { w, r }: w is that thrower's sum at r, the
// time of the last arrival folded in. A record decays exactly with time, so
// W is the same on every screen that knows the same arrivals, whenever it
// folded them, and a thrower can hand their whole record to a late joiner
// in a few characters (room.js, the 'me' presence). warmthOf maps W to 0..1.
// Nothing here reads a setting: the decay is a constant, so no slider can
// rewind the glow. The glow strength setting only scales the drawing.
//
// A clear (S.tossClearAt, room.js) lets go of every arrival up to that
// moment: their share fades out over CLEAR_FADE_MS, and the next arrival
// starts its thrower's record afresh.
//
// READING THE WARMTH from anywhere else: while the scene runs it writes
// S.tossWarmth (0..1) every frame, a key outside its state, so nothing saves
// or sends it, and every screen computes the same number. Another scene's
// update reads S.tossWarmth; a Journey step's condition could read the
// same key. It is 0 while the scene has never run on this page.
//
// The math is pure and tested in node (tools/toss.test.mjs). The drawing
// (make) is the GPU half, one full screen triangle, allocation per frame
// none.

export const GLOW_TAU_MS = 90000;    // the warmth's settling time: 1.5 minutes
export const WARMTH_K = 25;          // arrivals' worth for 63% of full warmth: thirty give 0.7
export const FLASH_TAU_MS = 600;     // each arrival's own brief flare
export const FLASH_KEEP_MS = 3000;   // after which a flare is spent
export const CLEAR_FADE_MS = 1500;   // a clear's fade out

export const newRecord = () => ({ w: 0, r: 0 });

// Folds one arrival (room ms) into a record. An arrival at or before the
// record's last is already in it (a thrower's arrivals are in order,
// room.js) and is refused. A record from before the clear starts afresh.
export function foldArrival(rec, a, clearAt) {
  if (!(a > rec.r)) return false;
  const kept = rec.r > clearAt ? rec.w * Math.exp(-(a - rec.r) / GLOW_TAU_MS) : 0;
  rec.w = kept + 1;
  rec.r = a;
  return true;
}
// How much a clear still leaves of what came before it, at now.
export function clearLeft(now, clearAt) {
  if (!(clearAt > 0) || now <= clearAt) return 1;
  const x = 1 - (now - clearAt) / CLEAR_FADE_MS;
  return x > 0 ? x : 0;
}
// One record's share of W at room time now.
export function recordAt(rec, now, clearAt) {
  if (!(rec.w > 0)) return 0;
  const age = now - rec.r;
  let v = age > 0 ? rec.w * Math.exp(-age / GLOW_TAU_MS) : rec.w;
  if (rec.r <= clearAt) v *= clearLeft(now, clearAt);
  return v;
}
// W to the warmth the picture and other readers use, 0..1.
export const warmthOf = W => (W > 0 ? 1 - Math.exp(-W / WARMTH_K) : 0);
// One arrival's flare at age ms after it.
export const flareOf = age => (age >= 0 && age < FLASH_KEEP_MS ? Math.exp(-age / FLASH_TAU_MS) : 0);

const GLOW_WGSL = /* wgsl */`
struct GU { geo: vec4f, amt: vec4f, col: vec4f };
@group(0) @binding(0) var<uniform> u: GU;

@vertex
fn vsGlow(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var pts = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(pts[vi], 0.0, 1.0);
}

// geo: the centre (device px), the unit (half the shorter side, device px).
// amt: x the warmth's strength, y the flare's, z the fade. col: its colour.
// Even all round the centre. Light that adds.
@fragment
fn fsGlow(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let d = distance(p.xy, u.geo.xy) / max(u.geo.z, 1.0);
  let core = exp(-(d * d) / 0.08);
  let halo = exp(-d / 0.5);
  let warm = u.amt.x * (0.55 * core + 0.35 * halo);
  let flare = u.amt.y * exp(-(d * d) / 0.03);
  let c = u.col.rgb * warm + vec3f(1.0, 0.93, 0.8) * flare;
  return vec4f(c * u.amt.z, 0.0);
}
`;

// shared: { field }, where field is the scene's frame geometry (gpu.js):
// cx, cy, unit in device px.
export function make(ctx, shared) {
  const { device, format } = ctx;
  const mod = device.createShaderModule({ label: 'toss.glow.wgsl', code: GLOW_WGSL });
  const bgl = device.createBindGroupLayout({
    label: 'toss.glow.bgl',
    entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }]
  });
  const pipe = device.createRenderPipeline({
    label: 'toss.glow',
    layout: device.createPipelineLayout({ label: 'toss.glow.layout', bindGroupLayouts: [bgl] }),
    vertex: { module: mod, entryPoint: 'vsGlow' },
    fragment: {
      module: mod, entryPoint: 'fsGlow',
      targets: [{ format, blend: {
        color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' }
      } }]
    },
    primitive: { topology: 'triangle-list' }
  });
  const uniBuf = device.createBuffer({ label: 'toss.glow.uniforms', size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bind = device.createBindGroup({ label: 'toss.glow.bind', layout: bgl, entries: [{ binding: 0, resource: { buffer: uniBuf } }] });
  const uni = new Float32Array(12);
  let lit = false;

  return {
    // warmth 0..1, flare (a sum of flares), gain the strength setting, fade 0..1
    update(warmth, flare, gain, fade) {
      const F = shared.field;
      const w = warmth * gain, fl = Math.min(1.5, flare) * gain * 0.6;
      lit = fade > 0 && (w > 0.002 || fl > 0.002);
      if (!lit) return;
      uni[0] = F.cx; uni[1] = F.cy; uni[2] = F.unit; uni[3] = 0;
      uni[4] = w; uni[5] = fl; uni[6] = fade; uni[7] = 0;
      uni[8] = 1.0; uni[9] = 0.74; uni[10] = 0.38; uni[11] = 1;
      device.queue.writeBuffer(uniBuf, 0, uni);
    },
    draw(pass) {
      if (!lit) return;
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bind);
      pass.draw(3);
    },
    destroy() { uniBuf.destroy(); }
  };
}
