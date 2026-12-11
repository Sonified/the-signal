// The example scene's GPU half: one full-screen triangle whose fragment
// shader lights a soft ring round the centre of the visible field. Loaded
// by its host (gpu/scene-host.js) the first time exampleOn goes on, never
// at boot.
//
// The ring breathes on the room's clock (ctx.clock.now), so every screen in
// a room swells and eases together with nothing sent: the picture is a
// function of the clock, the scene's whole rule for moments too. It is
// even all the way round the centre, the app's open focus. Turned on or
// off it fades rather than cuts, and busy() says so while it fades, so a
// paused page keeps drawing until the fade is done and then rests.
//
// Allocation per frame: none.

const BREATH_MS = 8000;    // one breath, in and out
const FADE_S = 0.4;        // the on and off fade's time constant
const TAU = Math.PI * 2;

const RING_WGSL = /* wgsl */`
struct RU { geo: vec4f, col: vec4f };
@group(0) @binding(0) var<uniform> u: RU;

@vertex
fn vsRing(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var pts = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(pts[vi], 0.0, 1.0);
}

// geo: the centre (device px), the radius and the half width (device px).
// col: the colour and its strength. Light that adds.
@fragment
fn fsRing(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let d = distance(p.xy, u.geo.xy);
  let x = (d - u.geo.z) / u.geo.w;
  let a = exp(-(x * x)) * u.col.a;
  return vec4f(u.col.rgb * a, 0.0);
}
`;

export function create(ctx) {
  const { device, format, S, clock } = ctx;
  const mod = device.createShaderModule({ label: 'example.wgsl', code: RING_WGSL });
  const bgl = device.createBindGroupLayout({
    label: 'example.bgl',
    entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }]
  });
  const pipe = device.createRenderPipeline({
    label: 'example.ring',
    layout: device.createPipelineLayout({ label: 'example.layout', bindGroupLayouts: [bgl] }),
    vertex: { module: mod, entryPoint: 'vsRing' },
    fragment: {
      module: mod, entryPoint: 'fsRing',
      targets: [{ format, blend: {
        color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' }
      } }]
    },
    primitive: { topology: 'triangle-list' }
  });
  const uniBuf = device.createBuffer({ label: 'example.uniforms', size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bind = device.createBindGroup({ label: 'example.bind', layout: bgl, entries: [{ binding: 0, resource: { buffer: uniBuf } }] });
  const uni = new Float32Array(8);

  let pw = 1, ph = 1, dpr = 1;
  let fade = 0, target = 0;

  return {
    resize(w, h, d) { pw = w; ph = h; dpr = d; },

    update(t, dt) {
      target = S.exampleOn ? 1 : 0;
      fade += (target - fade) * (1 - Math.exp(-dt / FADE_S));
      if (Math.abs(target - fade) < 0.002) fade = target;
      if (fade <= 0) return;
      // The visible field: the drawer covers its left side (S.edgeInset,
      // css px), and the ring sits at the centre of what is left.
      const cssW = S.W || pw / dpr, cssH = S.H || ph / dpr;
      const inset = S.edgeInset || 0;
      const visW = Math.max(1, cssW - inset);
      const breath = Math.sin(TAU * ((clock.now() / BREATH_MS) % 1));
      const radius = S.exampleSize * Math.min(visW, cssH) * 0.5 * dpr * (1 + 0.06 * breath);
      uni[0] = (inset + visW * 0.5) * dpr;
      uni[1] = cssH * 0.5 * dpr;
      uni[2] = radius;
      uni[3] = radius * 0.12 + 2 * dpr;
      uni[4] = 1.0; uni[5] = 0.82; uni[6] = 0.55;
      uni[7] = fade * (0.55 + 0.25 * breath);
      device.queue.writeBuffer(uniBuf, 0, uni);
    },

    draw(pass) {
      if (fade <= 0) return;
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bind);
      pass.draw(3);
    },

    busy() { return fade !== target; },

    destroy() { uniBuf.destroy(); }
  };
}
