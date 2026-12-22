// The World scene's epicenter mark: rings spreading evenly outward over the
// Earth's surface from a place, radially symmetric about the point, which a
// landed flight puts at the centre of the visible field.
//
// A pulse is a moment (scenes/README.md): it starts at the later of the
// flight's arrival at a place marked `marker` (places.js) and worldPulseAt
// (the drawer's Pulse), and the picture is a function of the room clock
// minus that, so every viewer's rings spread together and a late joiner
// sees them mid-spread. RINGS rings leave INTERVAL_S apart, each easing out
// to its full radius over LIFE_S while it fades; then all is quiet but a
// soft dot on the point, which shows from the last stretch of the approach
// for as long as the place is the one flown to. Sizes follow the place's
// arrival view, so the rings fill the same share of the screen at any
// place. Another place, or the switch off, fades it out.
//
// Drawn as one fullscreen ray cast over the globe (no depth test), so it
// lies exactly on the sphere and never shows through it.
// Allocation per frame: none.
import { FRAME_WGSL } from './frame.js';
import { pipelineChecked } from './gpu-util.js';
import { placeOf, R_EARTH_KM } from './places.js';
import { arrivalAt, flightProgress, FOV_HALF_DEG } from './flight.js';

const RINGS = 3;
const INTERVAL_S = 1.4;
const LIFE_S = 6.5;
const PULSE_MS = ((RINGS - 1) * INTERVAL_S + LIFE_S) * 1000;
const FADE_S = 0.5;
const D2R = Math.PI / 180;

const MARKER_WGSL = FRAME_WGSL + /* wgsl */`
struct MU {
  at: vec4f,     // the point (unit), overall alpha
  ring: vec4f,   // age (s), full radius, width, dot radius (radians of arc)
  time: vec4f,   // interval (s), life (s), unused, dot alpha
};
@group(0) @binding(1) var<uniform> M: MU;

@vertex
fn vsMarker(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var pts = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(pts[vi], 0.0, 1.0);
}

@fragment
fn fsMarker(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let d = rayDir(pos.xy);
  let t = hitSphere(d, 0.0);
  let n = normalize(F.eye.xyz + d * max(t, 0.0));
  // the arc from the point, exact for small angles
  let ang = 2.0 * asin(clamp(length(n - M.at.xyz) * 0.5, 0.0, 1.0));
  var glow = 0.0;
  for (var k = 0; k < ${RINGS}; k++) {
    let age = M.ring.x - f32(k) * M.time.x;
    let x = clamp(age / M.time.y, 0.0, 1.0);
    let on = select(0.0, 1.0, age > 0.0 && age < M.time.y);
    let r = M.ring.y * (1.0 - (1.0 - x) * (1.0 - x));
    let w = M.ring.z * (1.0 + 1.5 * x);
    let q = (ang - r) / w;
    glow += on * pow(1.0 - x, 1.5) * exp(-(q * q));
  }
  let dq = ang / M.ring.w;
  glow += M.time.w * exp(-(dq * dq));
  let a = clamp(glow, 0.0, 1.0) * M.at.w * select(0.0, 1.0, t > 0.0);
  return vec4f(vec3f(1.0, 0.84, 0.58) * a, a * 0.85);
}
`;

export async function make(ctx, shared) {
  const { device, S } = ctx;
  const mod = device.createShaderModule({ label: 'world.marker.wgsl', code: MARKER_WGSL });
  const bgl = device.createBindGroupLayout({
    label: 'world.marker.bgl',
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }
    ]
  });
  const pipe = await pipelineChecked(device, {
    label: 'world.marker',
    layout: device.createPipelineLayout({ label: 'world.marker.layout', bindGroupLayouts: [bgl] }),
    vertex: { module: mod, entryPoint: 'vsMarker' },
    fragment: {
      module: mod, entryPoint: 'fsMarker',
      targets: [{ format: shared.tgt.format, blend: {
        color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
      } }]
    },
    depthStencil: { format: shared.tgt.depthFormat, depthWriteEnabled: false, depthCompare: 'always' },
    primitive: { topology: 'triangle-list' }
  });
  const uniBuf = device.createBuffer({ label: 'world.marker.uniforms', size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const uni = new Float32Array(12);
  const bind = device.createBindGroup({ label: 'world.marker.bind', layout: bgl, entries: [
    { binding: 0, resource: { buffer: shared.frameBuf } },
    { binding: 1, resource: { buffer: uniBuf } }
  ] });

  let shown = 0, want = 0, running = false, lastId = '';
  return {
    // dt in seconds, as the engine gives it
    update(t, dt, f) {
      const place = placeOf(S.worldPlace);
      const now = shared.now;
      // a new place fades the old one's mark out before the new one's shows
      if (place.id !== lastId && shown > 0.002) {
        want = 0;
        shown -= Math.min(shown, dt / FADE_S);
      } else {
        lastId = place.id;
        want = place.marker === true ? f : 0;
        shown += (want - shown) * (1 - Math.exp(-dt / FADE_S));
        if (Math.abs(want - shown) < 0.002) shown = want;
      }
      const start = Math.max(+S.worldPulseAt || 0, arrivalAt(S));
      const age = now - start;
      running = shown > 0 && age >= 0 && age < PULSE_MS;
      if (shown <= 0) return;
      const p = placeOf(lastId);
      const la = p.lat * D2R, lo = p.lon * D2R;
      const half = p.altKm * Math.tan(FOV_HALF_DEG * D2R) / R_EARTH_KM;
      uni[0] = Math.cos(la) * Math.cos(lo); uni[1] = Math.cos(la) * Math.sin(lo); uni[2] = Math.sin(la); uni[3] = shown * shared.earthVis;
      uni[4] = age >= 0 ? age / 1000 : -1; uni[5] = 0.8 * half; uni[6] = 0.016 * half; uni[7] = 0.014 * half;
      const pr = p.id === S.worldPlace ? flightProgress(S, now) : 1;
      const dotA = pr <= 0.6 ? 0 : pr >= 1 ? 1 : (pr - 0.6) / 0.4;
      uni[8] = INTERVAL_S; uni[9] = LIFE_S; uni[10] = 0; uni[11] = 0.9 * dotA * dotA;
      device.queue.writeBuffer(uniBuf, 0, uni);
    },
    encode(pass) {
      if (shown <= 0) return;
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bind);
      pass.draw(3);
    },
    busy() { return running || shown !== want || lastId !== S.worldPlace; },
    destroy() { uniBuf.destroy(); }
  };
}

// Every shader here, assembled, for tools/world-data/wgsl-check.mjs.
export const WGSL = [MARKER_WGSL];
