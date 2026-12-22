// The World scene's Earth: one fullscreen triangle whose fragment shader
// casts each pixel's ray at the unit sphere (frame.js hitSphere), so the
// globe is exact at every distance, from the whole Earth down to a crater,
// with no mesh to tessellate. It writes its depth (frag_depth) into the
// scene's depth target, so the detail patches drawn after it sit on it.
//
// The look, after the HEARTS Earth (three.js, after Franky Hung's
// threejs-earth): the day colour texture under the shared lighting
// (frame.js shade: from the viewer, or the real Sun), a thin blue
// atmosphere round the limb and a faint fresnel glow just inside it, and
// optionally a field of stars. It needs nothing but the colour texture:
// assets/world/globe/color-<width>.jpg, or color.jpg (the 8192 wide
// original); its width is this machine's worldTexSize. With no file at all
// it draws a plain shaded sphere with a 15 degree grid, so everything else
// can still be built and seen.
//
// Part interface (gpu.js): make(ctx, shared) resolves to
// { update(t, dt, fade), encode(pass), busy(), destroy() }.
// Allocation per frame: none.
import { FRAME_WGSL } from './frame.js';
import { pipelineChecked, loadTexture, solidTexture } from './gpu-util.js';

const GLOBE_WGSL = FRAME_WGSL + /* wgsl */`
struct GU { look: vec4f };   // fade, has a picture, stars, unused
@group(0) @binding(1) var<uniform> G: GU;
@group(0) @binding(2) var tex: texture_2d<f32>;
@group(0) @binding(3) var smp: sampler;

@vertex
fn vsGlobe(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var pts = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(pts[vi], 0.0, 1.0);
}

struct GO { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 };

fn hash3(p: vec3f) -> f32 {
  let q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  let r = q + dot(q, q.yzx + 33.33);
  return fract((r.x + r.y) * r.z);
}

@fragment
fn fsGlobe(@builtin(position) pos: vec4f) -> GO {
  let d = rayDir(pos.xy);
  let t = hitSphere(d, 0.0);
  let hit = t > 0.0;
  let P = F.eye.xyz + d * max(t, 0.0);
  let n = normalize(select(d, P, hit));
  let ll = latLonOf(n);
  let uv = vec2f(ll.y / (2.0 * PI) + 0.5, 0.5 - ll.x / PI);
  // gradients that do not jump at the date line, where u wraps
  let u2 = fract(uv.x + 0.5);
  let dux = dpdx(uv.x);
  let dux2 = dpdx(u2);
  let duy = dpdy(uv.x);
  let duy2 = dpdy(u2);
  let gx = vec2f(select(dux, dux2, abs(dux2) < abs(dux)), dpdx(uv.y));
  let gy = vec2f(select(duy, duy2, abs(duy2) < abs(duy)), dpdy(uv.y));
  let pic = textureSampleGrad(tex, smp, uv, gx, gy).rgb;
  // with no picture: a plain sphere with a 15 degree grid
  let deg = vec2f(ll.y, ll.x) * (180.0 / PI) / 15.0;
  let fw = max(fwidth(deg), vec2f(1e-4));
  let gl = abs(fract(deg - 0.5) - 0.5) / fw;
  let line = 1.0 - min(min(gl.x, gl.y), 1.0);
  let plain = mix(vec3f(0.10, 0.22, 0.40), vec3f(0.60, 0.75, 0.90), line * 0.8);
  let base = select(plain, pic, G.look.y > 0.5);
  let lit = shade(base, n);

  // the atmosphere: lit all round from the front, on the day side by the Sun
  let o = F.eye.xyz;
  let b = dot(o, d);
  let dc = sqrt(max(dot(o, o) - b * b, 0.0));
  let rimPt = normalize(o - d * b + vec3f(0.0, 0.0, 1e-7));
  let rimLight = select(1.0, smoothstep(-0.35, 0.25, dot(rimPt, F.light.xyz)), F.light.w > 0.5);
  let air = vec3f(0.35, 0.62, 1.0);
  let ahead = select(0.0, 1.0, b < 0.0);
  let halo = select(exp(-max(dc - 1.0, 0.0) / 0.045) * ahead, 0.0, hit) * rimLight * 0.85;
  let fres = pow(1.0 - clamp(dot(n, -d), 0.0, 1.0), 3.0) * select(0.0, 1.0, hit) * rimLight * 0.55;

  // stars, fixed to the Earth's frame, only where nothing else is
  let sd = d * 320.0;
  let hs = hash3(floor(sd));
  let fs = fract(sd) - 0.5;
  let star = step(0.9972, hs) * smoothstep(0.42, 0.0, length(fs)) * ((hs - 0.9972) / 0.0028 * 0.7 + 0.3)
           * G.look.z * select(1.0, 0.0, hit) * (1.0 - min(halo * 3.0, 1.0));

  var o4: GO;
  let skyA = clamp(halo + star, 0.0, 1.0);
  let col = select(air * halo + vec3f(star), lit + air * fres, hit);
  let a = select(skyA, 1.0, hit);
  o4.color = vec4f(col, a) * G.look.x;
  o4.depth = select(1.0, depthOf(P), hit);
  return o4;
}
`;

// The widths a file is kept at (tools/world-data/globe-sizes.sh makes them).
const SIZES = { '2048': 'globe/color-2048.jpg', '4096': 'globe/color-4096.jpg', '8192': 'globe/color.jpg' };

export async function make(ctx, shared) {
  const { device } = ctx;
  const S = ctx.S;
  const mod = device.createShaderModule({ label: 'world.globe.wgsl', code: GLOBE_WGSL });
  const bgl = device.createBindGroupLayout({
    label: 'world.globe.bgl',
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } }
    ]
  });
  const pipe = await pipelineChecked(device, {
    label: 'world.globe',
    layout: device.createPipelineLayout({ label: 'world.globe.layout', bindGroupLayouts: [bgl] }),
    vertex: { module: mod, entryPoint: 'vsGlobe' },
    fragment: {
      module: mod, entryPoint: 'fsGlobe',
      targets: [{ format: shared.tgt.format, blend: {
        color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
      } }]
    },
    depthStencil: { format: shared.tgt.depthFormat, depthWriteEnabled: true, depthCompare: 'less-equal' },
    primitive: { topology: 'triangle-list' }
  });
  const sampler = device.createSampler({
    label: 'world.globe.sampler', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear',
    addressModeU: 'repeat', addressModeV: 'clamp-to-edge', maxAnisotropy: 8
  });
  const uniBuf = device.createBuffer({ label: 'world.globe.uniforms', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const uni = new Float32Array(4);
  const blank = solidTexture(device, 0, 0, 0, 255);
  let pic = null, bind = null;
  function rebind() {
    bind = device.createBindGroup({ label: 'world.globe.bind', layout: bgl, entries: [
      { binding: 0, resource: { buffer: shared.frameBuf } },
      { binding: 1, resource: { buffer: uniBuf } },
      { binding: 2, resource: (pic || blank).view },
      { binding: 3, resource: sampler }
    ] });
  }
  rebind();

  // The picture: wanted is the width this machine asks for; a change loads
  // the other file and swaps it in when it is ready.
  let have = '', loading = '', warned = false, dead = false;
  const wantedSize = () => {
    const v = S.worldTexSize;
    if (v === '2048' || v === '4096' || v === '8192') return v;
    return shared.isPhone ? '2048' : '4096';
  };
  function load(size) {
    loading = size;
    const w = +size;
    loadTexture(device, shared.asset(SIZES[size]), w)
      .catch(() => loadTexture(device, shared.asset('globe/color.jpg'), w))
      .then(t => {
        if (dead) { t.texture.destroy(); return; }
        const old = pic;
        pic = t; have = size; loading = '';
        rebind();
        if (old) old.texture.destroy();
        shared.wake('world globe picture');
      }, e => {
        have = size; loading = '';
        if (!warned) { warned = true; console.warn('[world] globe: no colour picture (' + (e && e.message ? e.message : e) + '); drawing the plain sphere'); }
        shared.wake('world globe plain');
      });
  }

  let fade = 0, vis = 0;
  return {
    update(t, dt, f) {
      fade = f;
      if (fade <= 0) return;
      const want = wantedSize();
      if (want !== have && want !== loading && !loading) load(want);
      // far off, the Earth is a point (solar.js), and the globe gives way
      vis = fade * shared.earthVis;
      uni[0] = vis; uni[1] = pic ? 1 : 0; uni[2] = S.worldStars === true ? 1 : 0; uni[3] = 0;
      device.queue.writeBuffer(uniBuf, 0, uni);
    },
    encode(pass) {
      if (fade <= 0 || vis <= 0) return;
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bind);
      pass.draw(3);
    },
    busy() { return false; },
    destroy() {
      dead = true;
      if (pic) pic.texture.destroy();
      blank.texture.destroy();
      uniBuf.destroy();
    }
  };
}

// Every shader here, assembled, for tools/world-data/wgsl-check.mjs.
export const WGSL = [GLOBE_WGSL];
