// The World scene's GPU helpers, shared by its parts: an image file to a
// mipmapped texture, a 1 x 1 stand-in, and a pipeline made so that a bad
// shader rejects (and its part is set aside) instead of handing the engine
// an invalid pipeline that would spoil the whole frame.
//
// Nothing here runs per frame.

const MIP_WGSL = /* wgsl */`
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex
fn vsMip(@builtin(vertex_index) vi: u32) -> VO {
  var pts = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  let p = pts[vi];
  var o: VO;
  o.pos = vec4f(p, 0.0, 1.0);
  o.uv = vec2f((p.x + 1.0) * 0.5, (1.0 - p.y) * 0.5);
  return o;
}
@fragment
fn fsMip(i: VO) -> @location(0) vec4f {
  return textureSampleLevel(src, smp, i.uv, 0.0);
}
`;

export const TEX_FORMAT = 'rgba8unorm';

// A render pipeline, or a rejection naming what was wrong. Validation and
// shader errors surface here, at make time, never mid-talk in a frame.
export async function pipelineChecked(device, desc) {
  device.pushErrorScope('validation');
  let pipe = null, err = null;
  try { pipe = await device.createRenderPipelineAsync(desc); } catch (e) { err = e; }
  const scoped = await device.popErrorScope();
  if (err) throw err;
  if (scoped) throw new Error(scoped.message);
  return pipe;
}

const mipByDevice = new WeakMap();
async function mipper(device) {
  let m = mipByDevice.get(device);
  if (m) return m;
  const mod = device.createShaderModule({ label: 'world.mip.wgsl', code: MIP_WGSL });
  const bgl = device.createBindGroupLayout({
    label: 'world.mip.bgl',
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } }
    ]
  });
  const pipe = await pipelineChecked(device, {
    label: 'world.mip',
    layout: device.createPipelineLayout({ label: 'world.mip.layout', bindGroupLayouts: [bgl] }),
    vertex: { module: mod, entryPoint: 'vsMip' },
    fragment: { module: mod, entryPoint: 'fsMip', targets: [{ format: TEX_FORMAT }] },
    primitive: { topology: 'triangle-list' }
  });
  const sampler = device.createSampler({ label: 'world.mip.sampler', magFilter: 'linear', minFilter: 'linear' });
  m = { pipe, bgl, sampler };
  mipByDevice.set(device, m);
  return m;
}

// Fills every level below the first from the one above it.
async function makeMips(device, tex, levels) {
  if (levels < 2) return;
  const m = await mipper(device);
  const enc = device.createCommandEncoder({ label: 'world.mip' });
  for (let i = 1; i < levels; i++) {
    const src = tex.createView({ baseMipLevel: i - 1, mipLevelCount: 1 });
    const dst = tex.createView({ baseMipLevel: i, mipLevelCount: 1 });
    const bind = device.createBindGroup({ layout: m.bgl, entries: [{ binding: 0, resource: src }, { binding: 1, resource: m.sampler }] });
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: dst, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }] });
    pass.setPipeline(m.pipe);
    pass.setBindGroup(0, bind);
    pass.draw(3);
    pass.end();
  }
  device.queue.submit([enc.finish()]);
}

// The image at url, decoded off the page's thread, as a mipmapped texture:
// { texture, view, width, height }. Rejects when the file is missing or
// will not decode. maxWidth shrinks a larger image on the way in.
export async function loadTexture(device, url, maxWidth) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url + ': ' + res.status);
  const blob = await res.blob();
  let bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const lim = Math.min(device.limits.maxTextureDimension2D, maxWidth > 0 ? maxWidth : Infinity);
  if (bmp.width > lim || bmp.height > device.limits.maxTextureDimension2D) {
    const k = Math.min(lim / bmp.width, device.limits.maxTextureDimension2D / bmp.height);
    const small = await createImageBitmap(bmp, { resizeWidth: Math.max(1, Math.floor(bmp.width * k)), resizeHeight: Math.max(1, Math.floor(bmp.height * k)), resizeQuality: 'high' });
    if (bmp.close) bmp.close();
    bmp = small;
  }
  const w = bmp.width, h = bmp.height;
  const levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
  const texture = device.createTexture({
    label: 'world.tex ' + url.slice(-40), size: { width: w, height: h }, format: TEX_FORMAT, mipLevelCount: levels,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
  });
  device.queue.copyExternalImageToTexture({ source: bmp }, { texture, mipLevel: 0 }, { width: w, height: h });
  if (bmp.close) bmp.close();
  await makeMips(device, texture, levels);
  return { texture, view: texture.createView(), width: w, height: h };
}

// A 1 x 1 texture of one colour (0..255 each), for a binding with no file.
export function solidTexture(device, r, g, b, a) {
  const texture = device.createTexture({
    label: 'world.solid', size: { width: 1, height: 1 }, format: TEX_FORMAT,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
  });
  device.queue.writeTexture({ texture }, new Uint8Array([r, g, b, a]), { bytesPerRow: 4 }, { width: 1, height: 1 });
  return { texture, view: texture.createView(), width: 1, height: 1 };
}

// JSON at url, or null when it is not there.
export async function loadJson(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}

// Every shader here, assembled, for tools/world-data/wgsl-check.mjs.
export const WGSL = [MIP_WGSL];
