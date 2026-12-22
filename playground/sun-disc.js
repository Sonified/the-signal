// A plain warm disc at the centre of the picture: the Toss playground's
// stand-in for the app's Sun layer, which it does not load, so the balls
// have something to fall into. Drawn by the page under every scene
// (harness addUnder), never by the scene. A soft core and a faint glow, the
// same all round the centre. Allocation per frame: none.

const WGSL = /* wgsl */`
struct U { geo: vec4f };
@group(0) @binding(0) var<uniform> u: U;

@vertex
fn vsSun(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var pts = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(pts[vi], 0.0, 1.0);
}

// geo: the centre (device px), the disc's radius (device px)
@fragment
fn fsSun(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let r = length(p.xy - u.geo.xy) / u.geo.z;
  let disc = 1.0 - smoothstep(0.96, 1.0, r);
  let limb = mix(1.0, 0.72, clamp(r * r, 0.0, 1.0));
  let glow = 0.35 * exp(-max(r - 1.0, 0.0) * 3.0) * (1.0 - disc);
  let core = vec3f(1.0, 0.78, 0.42) * limb;
  let halo = vec3f(1.0, 0.55, 0.22);
  return vec4f(core * disc + halo * glow, 1.0);
}
`;

// size: the disc's radius as a share of half the field's shorter side
export function sunDisc(device, format, size = 0.16) {
  const mod = device.createShaderModule({ label: 'playground.sun.wgsl', code: WGSL });
  const bgl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }] });
  const pipe = device.createRenderPipeline({
    label: 'playground.sun',
    layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
    vertex: { module: mod, entryPoint: 'vsSun' },
    fragment: { module: mod, entryPoint: 'fsSun', targets: [{ format }] },
    primitive: { topology: 'triangle-list' }
  });
  const buf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bind = device.createBindGroup({ layout: bgl, entries: [{ binding: 0, resource: { buffer: buf } }] });
  const uni = new Float32Array(4);
  return (pass, S, pw, ph) => {
    uni[0] = pw * 0.5; uni[1] = ph * 0.5; uni[2] = Math.max(1, Math.min(pw, ph) * 0.5 * size);
    device.queue.writeBuffer(buf, 0, uni);
    pass.setPipeline(pipe);
    pass.setBindGroup(0, bind);
    pass.draw(3);
  };
}
