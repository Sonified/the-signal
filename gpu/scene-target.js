// A scene's own offscreen picture with optional depth, sized with the
// screen: what a scene's ctx.target({ depth, scale }) returns. Moved here
// out of gpu/scene-host.js unchanged, so the app's scene host and the
// playground's host (playground/harness.js) make the very same target.
// Imports nothing.
//
// The engine's passes have one colour target and no depth buffer
// (gpu/engine.js), so a 3D scene draws into its own texture with its own
// depth, in encode(), and then lays that picture into the engine's pass in
// draw() with one call:
//   const tgt = ctx.target({ depth: true });               // once, in create
//   encode(enc) { const p = tgt.pass(enc); ...; p.end(); } // clears to clear black, depth 1
//   draw(pass)  { tgt.composite(pass, opacity); }          // premultiplied over the scene
// Pipelines drawing into it use tgt.format and tgt.depthFormat. Its
// contents are premultiplied alpha. One composite per target per frame
// (its opacity is one uniform). Nothing here allocates per frame.

const DEPTH_FORMAT = 'depth24plus';

const COMPOSITE_WGSL = /* wgsl */`
struct CU { opacity: vec4f };
@group(0) @binding(0) var pic: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var<uniform> u: CU;

struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex
fn vsComp(@builtin(vertex_index) vi: u32) -> VO {
  var pts = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  let p = pts[vi];
  var o: VO;
  o.pos = vec4f(p, 0.0, 1.0);
  o.uv = vec2f((p.x + 1.0) * 0.5, (1.0 - p.y) * 0.5);
  return o;
}

@fragment
fn fsComp(i: VO) -> @location(0) vec4f {
  return textureSample(pic, smp, i.uv) * u.opacity.x;
}
`;

// The composite pipeline, one per device, made the first time any scene
// asks for a target.
const compByDevice = new WeakMap();
function compositeFor(device, format) {
  let c = compByDevice.get(device);
  if (c) return c;
  const mod = device.createShaderModule({ label: 'scene-composite.wgsl', code: COMPOSITE_WGSL });
  const bgl = device.createBindGroupLayout({
    label: 'scene-composite.bgl',
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }
    ]
  });
  const pipe = device.createRenderPipeline({
    label: 'scene-composite',
    layout: device.createPipelineLayout({ label: 'scene-composite.layout', bindGroupLayouts: [bgl] }),
    vertex: { module: mod, entryPoint: 'vsComp' },
    fragment: {
      module: mod, entryPoint: 'fsComp',
      targets: [{ format, blend: {
        color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
      } }]
    },
    primitive: { topology: 'triangle-list' }
  });
  const sampler = device.createSampler({ label: 'scene-composite.sampler', magFilter: 'linear', minFilter: 'linear' });
  c = { pipe, bgl, sampler };
  compByDevice.set(device, c);
  return c;
}

export function makeTarget(device, format, opts) {
  const o = opts || {};
  const scale = typeof o.scale === 'number' && o.scale > 0 && o.scale <= 1 ? o.scale : 1;
  const withDepth = o.depth === true;
  const comp = compositeFor(device, format);
  const uni = new Float32Array(4);
  const uniBuf = device.createBuffer({ label: 'scene-target.uniforms', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let lastOpacity = -1, bind = null;
  const colorAtt = { view: null, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' };
  const depthAtt = withDepth ? { view: null, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' } : undefined;
  const passDesc = { label: 'scene-target.pass', colorAttachments: [colorAtt], depthStencilAttachment: depthAtt };
  const t = {
    format, depthFormat: withDepth ? DEPTH_FORMAT : undefined,
    width: 0, height: 0, texture: null, view: null, depthTexture: null, depthView: null,
    // The host calls this on every resize of the screen.
    resize(pw, ph) {
      const w = Math.max(1, Math.round(pw * scale)), h = Math.max(1, Math.round(ph * scale));
      if (w === t.width && h === t.height && t.texture) return;
      if (t.texture) t.texture.destroy();
      if (t.depthTexture) t.depthTexture.destroy();
      t.width = w; t.height = h;
      t.texture = device.createTexture({ label: 'scene-target.color', size: { width: w, height: h }, format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      t.view = t.texture.createView();
      colorAtt.view = t.view;
      if (withDepth) {
        t.depthTexture = device.createTexture({ label: 'scene-target.depth', size: { width: w, height: h }, format: DEPTH_FORMAT,
          usage: GPUTextureUsage.RENDER_ATTACHMENT });
        t.depthView = t.depthTexture.createView();
        depthAtt.view = t.depthView;
      }
      bind = device.createBindGroup({ label: 'scene-target.bind', layout: comp.bgl, entries: [
        { binding: 0, resource: t.view }, { binding: 1, resource: comp.sampler }, { binding: 2, resource: { buffer: uniBuf } }
      ] });
    },
    // A render pass into this target, cleared (and its depth to 1). The
    // caller ends it.
    pass(encoder) { return encoder.beginRenderPass(passDesc); },
    // Lays the picture over the engine's pass, at this opacity (0..1).
    composite(pass, opacity) {
      if (!bind) return;
      const a = typeof opacity === 'number' ? (opacity < 0 ? 0 : opacity > 1 ? 1 : opacity) : 1;
      if (a <= 0) return;
      if (a !== lastOpacity) { lastOpacity = a; uni[0] = a; device.queue.writeBuffer(uniBuf, 0, uni); }
      pass.setPipeline(comp.pipe);
      pass.setBindGroup(0, bind);
      pass.draw(3);
    }
  };
  return t;
}
