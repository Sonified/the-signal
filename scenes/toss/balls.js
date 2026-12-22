// The balls: soft glowing spheres, each with a short trail along its own
// path, drawn instanced in one call. Every place comes from orbit.js on the
// room clock, so each screen draws the room's balls where every other
// screen does. The only local touch: the thrower's own ball eases from
// their finger onto its path over its first EASE_MS, on their screen alone.
//
// Each screen turns the whole circle so that its own seat is at the bottom
// (gpu.js field.rot): a thrower flicks up from the bottom of their phone
// and sees their ball go in from there, while everyone's balls still come
// in evenly from all round the centre.
//
// Budget. One instance is one sprite: a ball's head, or one of its trail's
// points. Per machine (the scene's tossDetail, a machine key):
//   low   BALLS_LOW  = 160 balls, TRAIL_LOW  = 4 trail points:  800 instances
//   high  BALLS_HIGH = 512 balls, TRAIL_HIGH = 7 trail points: 4096 instances
// plus one for the ball held under the finger. Auto is low on a phone.
// Thirty people at the room's full rate (1.5 throws a second each, 9 s
// fall) keep about 400 in the air; low draws the newest 160 of them. Each
// instance is 32 bytes, so high writes at most 128 KB a frame. The sprites
// are small and additive: fill is a few hundred pixels each.
//
// Allocation per frame: none.
import { orbitAt } from './orbit.js';
import { clearLeft } from './glow.js';

export const BALLS_LOW = 160, TRAIL_LOW = 4;
export const BALLS_HIGH = 512, TRAIL_HIGH = 7;
export const TRAIL_MS = 45;      // between trail points
export const EASE_MS = 350;      // the thrower's own ease in from the finger
const MAX_INST = BALLS_HIGH * (1 + TRAIL_HIGH) + 1;
const FLOATS = 8;                // x, y (device px), radius (px), alpha, r, g, b, head
const HALO = 2.6;                // the quad's half size, in radii

const BALL_WGSL = /* wgsl */`
struct BU { screen: vec4f };
@group(0) @binding(0) var<uniform> u: BU;

struct VI { @location(0) a: vec4f, @location(1) b: vec4f };
struct VO {
  @builtin(position) pos: vec4f,
  @location(0) q: vec2f,
  @location(1) col: vec4f,
  @location(2) head: f32
};

@vertex
fn vsBall(@builtin(vertex_index) vi: u32, inst: VI) -> VO {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
                                vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
  let c = corners[vi];
  let px = inst.a.xy + c * (inst.a.z * ${HALO.toFixed(2)});
  var o: VO;
  o.pos = vec4f(px.x / u.screen.x * 2.0 - 1.0, 1.0 - px.y / u.screen.y * 2.0, 0.0, 1.0);
  o.q = c * ${HALO.toFixed(2)};
  o.col = vec4f(inst.b.xyz, inst.a.w);
  o.head = inst.b.w;
  return o;
}

// q is in the ball's radii from its centre. A head is a lit sphere inside
// radius 1 with a halo past it; a trail point is halo alone.
@fragment
fn fsBall(i: VO) -> @location(0) vec4f {
  let d2 = dot(i.q, i.q);
  let halo = exp(-d2 * 0.9) * 0.55;
  var body = 0.0;
  if (i.head > 0.5) {
    let inside = clamp(1.0 - d2, 0.0, 1.0);
    let edge = smoothstep(1.0, 0.82, sqrt(d2));
    body = edge * (0.55 + 0.45 * sqrt(inside));
  }
  let a = (body + halo) * i.col.a;
  let hot = mix(i.col.rgb, vec3f(1.0, 0.97, 0.9), body * 0.6);
  return vec4f(hot * a, 0.0);
}
`;

// shared: { field, room, swipe, S, isPhone }. field (gpu.js): cx, cy,
// unit, rot, cos, sin, dpr, pw, ph.
export function make(ctx, shared) {
  const { device, format } = ctx;
  const mod = device.createShaderModule({ label: 'toss.balls.wgsl', code: BALL_WGSL });
  const bgl = device.createBindGroupLayout({
    label: 'toss.balls.bgl',
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }]
  });
  const pipe = device.createRenderPipeline({
    label: 'toss.balls',
    layout: device.createPipelineLayout({ label: 'toss.balls.layout', bindGroupLayouts: [bgl] }),
    vertex: {
      module: mod, entryPoint: 'vsBall',
      buffers: [{ arrayStride: FLOATS * 4, stepMode: 'instance', attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x4' },
        { shaderLocation: 1, offset: 16, format: 'float32x4' }
      ] }]
    },
    fragment: {
      module: mod, entryPoint: 'fsBall',
      targets: [{ format, blend: {
        color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' }
      } }]
    },
    primitive: { topology: 'triangle-list' }
  });
  const instBuf = device.createBuffer({ label: 'toss.balls.instances', size: MAX_INST * FLOATS * 4, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const uniBuf = device.createBuffer({ label: 'toss.balls.uniforms', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bind = device.createBindGroup({ label: 'toss.balls.bind', layout: bgl, entries: [{ binding: 0, resource: { buffer: uniBuf } }] });
  const inst = new Float32Array(MAX_INST * FLOATS);
  const uni = new Float32Array(4);
  const p = new Float64Array(3);
  let count = 0;

  function put(x, y, rad, alpha, r, g, b, head) {
    const o = count * FLOATS;
    inst[o] = x; inst[o + 1] = y; inst[o + 2] = rad; inst[o + 3] = alpha;
    inst[o + 4] = r; inst[o + 5] = g; inst[o + 6] = b; inst[o + 7] = head;
    count++;
  }

  // Field units to device px on this screen, turned by its seat; the
  // thrower's own ball eased in from the finger.
  function place(s, t, q) {
    const F = shared.field;
    const x = F.cx + F.unit * (q[0] * F.cos - q[1] * F.sin);
    const y = F.cy + F.unit * (q[0] * F.sin + q[1] * F.cos);
    q[0] = x; q[1] = y;
    if (s.own && (s.rx || s.ry)) {
      const e = (t - s.t0) / EASE_MS;
      if (e < 1) {
        const w = e <= 0 ? 0 : e * e * (3 - 2 * e);
        q[0] = s.rx * F.dpr + (x - s.rx * F.dpr) * w;
        q[1] = s.ry * F.dpr + (y - s.ry * F.dpr) * w;
      }
    }
  }

  return {
    // How many sprites the last update wrote (the tests' and the console's).
    count: () => count,

    // now: the room clock; fade 0..1; size: the ball's radius as a share
    // of the unit; detail: 'low' or 'high'.
    update(now, fade, size, detail) {
      count = 0;
      if (!(fade > 0)) return;
      const F = shared.field, room = shared.room, slots = room.slots;
      const high = detail === 'high';
      const cap = high ? BALLS_HIGH : BALLS_LOW, trail = high ? TRAIL_HIGH : TRAIL_LOW;
      const clearAt = room.clearAt();
      const baseR = Math.max(1, size * F.unit);
      // newest first, so a crowded sky drops its oldest
      const n = slots.length;
      let drawn = 0;
      for (let k = 0; k < n && drawn < cap; k++) {
        const s = slots[(room.head() - 1 - k + 2 * n) % n];
        if (!s.used) continue;
        const raw = orbitAt(s, now, p);
        if (raw < 0 || raw >= 1) continue;
        drawn++;
        let a = fade;
        if (s.t0 <= clearAt) a *= clearLeft(now, clearAt);
        if (a <= 0.002) continue;
        // in over the first 3%, out over the last 6% (the arrival's flare takes over)
        const u = p[2];
        const life = Math.min(1, u / 0.03, (1 - u) / 0.06);
        // a little warmer per seat, all of them gold
        const cr = 1.0, cg = 0.7 + 0.1 * Math.sin(s.seat * 3.0), cb = (s.k === 'h' ? 0.55 : 0.32) + 0.1 * Math.cos(s.seat * 2.0);
        const rad = baseR * (0.45 + 0.55 * Math.sqrt(1 - u));
        // the trail, oldest first so the head draws last
        for (let j = trail; j >= 1; j--) {
          const tt = now - j * TRAIL_MS;
          if (tt <= s.t0) continue;
          orbitAt(s, tt, p);
          const fall = 1 - j / (trail + 1);
          place(s, tt, p);
          put(p[0], p[1], rad * (0.35 + 0.5 * fall), a * life * 0.5 * fall, cr, cg, cb, 0);
        }
        orbitAt(s, now, p);
        place(s, now, p);
        put(p[0], p[1], rad, a * life, cr, cg, cb, 1);
      }
      // the ball held under the finger
      const h = shared.swipe && shared.swipe.held;
      if (h && h.on && shared.holding) put(h.x * F.dpr, h.y * F.dpr, baseR * 1.1, fade, 1.0, 0.78, 0.4, 1);
      if (!count) return;
      uni[0] = F.pw; uni[1] = F.ph;
      device.queue.writeBuffer(uniBuf, 0, uni);
      device.queue.writeBuffer(instBuf, 0, inst, 0, count * FLOATS);
    },

    draw(pass) {
      if (!count) return;
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bind);
      pass.setVertexBuffer(0, instBuf);
      pass.draw(6, count);
    },

    destroy() { instBuf.destroy(); uniBuf.destroy(); }
  };
}
