// The World scene's solar system: the Sun, the Moon and the planets at the
// scene's date (sky.js, the JPL elements of bodies.json), each at its true
// size and true distance, with thin orbit lines and Saturn's rings.
//
// Precision. Everything here is placed relative to the eye in double
// precision on the JS side (the eye in km from frame.js), and only that
// difference reaches the GPU, so a planet a billion km away is drawn as
// steadily as one close by. The Earth's own parts (globe, detail, marker)
// keep their Earth-centred frame untouched.
//
// Each body is one screen-aligned square round its disc. Its fragment
// shader casts the pixel's ray at the sphere (in the body's own radii, the
// closest-approach form, which holds its precision far off), samples the
// body's map on its own pole and meridian (IAU poles, bodies.js), and lights
// it from the Sun. True scale leaves planets as specks from afar, so a body
// smaller than POINT_TO_SPHERE[1] px is drawn as a soft point of at least
// POINT_PX: below POINT_TO_SPHERE[0] it is only the point, above [1] only the
// sphere, and between them the two cross (smoothstep), so it grows from a
// point into a world with no pop. The Earth is drawn here only as that point:
// as it grows the globe takes over (gpu.js earthVis), over the same span.
// The Sun is a stand-in: a bright limb-darkened disc and a glow; the app's
// own Sun takes over at the talk.
//
// Saturn's rings: a square in the ring plane (Saturn's IAU pole), its colour
// and opacity read along the ring strip (saturn-ring.png: column 0 the C
// ring's inner edge, the last the A ring's outer), lit on the side the Sun
// is on and dimmer seen from the other, with Saturn's shadow across them
// (a ray toward the Sun from each ring point), and hidden behind the planet
// (a ray toward the eye).
//
// Nothing here is depth tested: bodies are sorted far to near each frame
// (painter's order), and the rings test the planet themselves. These are
// drawn first in the scene's target, so the Earth's parts lie over them.
//
// Textures load only when wanted (the flight heads to the body, or it is
// big enough on screen to show its face) and are released when it is a
// speck again and not the flight's target. A phone keeps them at 1024 wide.
//
// Allocation per frame: none.
import { FRAME_WGSL } from './frame.js';
import { pipelineChecked, loadTexture, solidTexture } from './gpu-util.js';
import { SKY, skyAt } from './sky.js';
import { BODIES } from './bodies.js';
import { placeOf } from './places.js';
import { planetXYZInto, jdTDBFromMs, eclToEarthFixed, moonOffsetInto, AU_KM } from './orbits.js';

const D2R = Math.PI / 180;
// A body's radius on screen (device px) over which the point becomes the sphere.
export const POINT_TO_SPHERE = [1.5, 4];
// The point's radius, css px (the Sun's, larger: it reads as the Sun).
export const POINT_PX = 2.2;
const SUN_POINT_PX = 6;
// The point and the sphere, crossed: 0 point only, 1 sphere only.
export function sphereShare(rPx) {
  const x = (rPx - POINT_TO_SPHERE[0]) / (POINT_TO_SPHERE[1] - POINT_TO_SPHERE[0]);
  const a = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return a * a * (3 - 2 * a);
}
// Textures load above this on-screen radius (px), and go below RELEASE_PX.
const LOAD_PX = 6, RELEASE_PX = 2;
const ORBIT_N = 192;
// Each body's colour as a point (from its map's lit disc, by eye).
const POINT_COLOR = {
  sun: [1.0, 0.93, 0.78], mercury: [0.62, 0.58, 0.55], venus: [0.93, 0.85, 0.66], earth: [0.42, 0.6, 1.0],
  moon: [0.7, 0.7, 0.7], mars: [0.86, 0.5, 0.33], jupiter: [0.86, 0.78, 0.66], saturn: [0.9, 0.82, 0.6],
  uranus: [0.62, 0.86, 0.9], neptune: [0.42, 0.56, 0.95]
};

const BODY_WGSL = FRAME_WGSL + /* wgsl */`
struct BU {
  quad: vec4f,   // centre (px), half size (px), radius (px)
  eye: vec4f,    // the eye from the body's centre, in its radii; sphere share
  col: vec4f,    // point colour, point alpha
  sun: vec4f,    // toward the Sun (unit); kind: 0 planet, 1 the Sun, 2 point only
  pole: vec4f,   // pole (unit); has a map
  mer: vec4f,    // prime meridian (unit); the point's radius (px)
};
@group(0) @binding(1) var<uniform> B: BU;
@group(0) @binding(2) var tex: texture_2d<f32>;
@group(0) @binding(3) var smp: sampler;


@vertex
fn vsBody(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var cx = array<f32, 6>(-1.0, 1.0, -1.0, 1.0, 1.0, -1.0);
  var cy = array<f32, 6>(-1.0, -1.0, 1.0, -1.0, 1.0, 1.0);
  let p = B.quad.xy + vec2f(cx[vi], cy[vi]) * B.quad.z;
  return vec4f(p.x / F.view.x * 2.0 - 1.0, 1.0 - p.y / F.view.y * 2.0, 0.5, 1.0);
}

@fragment
fn fsBody(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let d = rayDir(pos.xy);
  let o = B.eye.xyz;
  // the ray against the unit sphere, by its closest approach (precise far off)
  let cr = cross(o, d);
  let disc = 1.0 - dot(cr, cr);
  let toward = dot(o, d) < 0.0;
  let q = cross(d, cr);
  let n = normalize(q - d * sqrt(max(disc, 0.0)));
  // the map, on the body's own pole and meridian
  let e2 = cross(B.pole.xyz, B.mer.xyz);
  let lat = asin(clamp(dot(n, B.pole.xyz), -1.0, 1.0));
  let lon = atan2(dot(n, e2), dot(n, B.mer.xyz));
  let uv = vec2f(fract(lon / (2.0 * PI) + 0.5), 0.5 - lat / PI);
  let u2 = fract(uv.x + 0.5);
  let dux = dpdx(uv.x);
  let dux2 = dpdx(u2);
  let duy = dpdy(uv.x);
  let duy2 = dpdy(u2);
  let gx = vec2f(select(dux, dux2, abs(dux2) < abs(dux)), dpdx(uv.y));
  let gy = vec2f(select(duy, duy2, abs(duy2) < abs(duy)), dpdy(uv.y));
  let pic = textureSampleGrad(tex, smp, uv, gx, gy).rgb;
  let fw = max(fwidth(disc), 1e-6);
  let edge = clamp(disc / fw, 0.0, 1.0) * select(0.0, 1.0, toward);
  let base = select(B.col.rgb, pic, B.pole.w > 0.5);
  let ndl = dot(n, B.sun.xyz);
  let lit = base * (0.03 + 0.97 * smoothstep(-0.05, 0.35, ndl) * (0.25 + 0.75 * max(ndl, 0.0)));
  // the Sun: a limb-darkened disc and its glow
  let r = length(pos.xy - B.quad.xy) / max(B.quad.w, 1e-3);
  let limb = sqrt(max(1.0 - r * r, 0.0));
  let sunDisc = vec3f(1.0, 0.94, 0.80) * (0.55 + 0.45 * limb);
  let glow = 0.55 * exp(-max(r - 1.0, 0.0) * 2.2) * select(0.0, 1.0, r > 1.0) * smoothstep(4.4, 3.2, r);
  let isSun = B.sun.w > 0.5 && B.sun.w < 1.5;
  let sphereRgb = select(lit, sunDisc, isSun);
  let sphereA = select(edge, max(edge, glow), isSun);
  let sphereC = select(sphereRgb * sphereA, sunDisc * edge + vec3f(1.0, 0.85, 0.6) * glow * (1.0 - edge), isSun);
  // the point: a soft dot of at least POINT_PX
  let pd = length(pos.xy - B.quad.xy) / B.mer.w;
  let pa = exp(-(pd * pd)) * B.col.a;
  let pointC = B.col.rgb * pa;
  let w = B.eye.w;
  let rgb = mix(pointC, sphereC, w);
  let a = mix(pa, sphereA, w);
  return vec4f(rgb, clamp(a, 0.0, 1.0));
}
`;

const RING_WGSL = FRAME_WGSL + /* wgsl */`
struct RU {
  centre: vec4f,  // Saturn's centre from the eye (km); outer radius (km)
  ax: vec4f,      // the ring plane's first axis (unit); inner radius (km)
  ay: vec4f,      // its second axis (unit); Saturn's radius (km)
  sun: vec4f,     // toward the Sun (unit); alpha
  eye: vec4f,     // the eye from Saturn's centre, in Saturn radii
};
@group(0) @binding(1) var<uniform> R: RU;
@group(0) @binding(2) var strip: texture_2d<f32>;
@group(0) @binding(3) var smp: sampler;

struct VO { @builtin(position) pos: vec4f, @location(0) local: vec2f };

@vertex
fn vsRing(@builtin(vertex_index) vi: u32) -> VO {
  var cx = array<f32, 6>(-1.0, 1.0, -1.0, 1.0, 1.0, -1.0);
  var cy = array<f32, 6>(-1.0, -1.0, 1.0, -1.0, 1.0, 1.0);
  let l = vec2f(cx[vi], cy[vi]) * R.centre.w;
  let r = R.centre.xyz + R.ax.xyz * l.x + R.ay.xyz * l.y;
  var o: VO;
  o.pos = clipFar(r);
  o.local = l;
  return o;
}

@fragment
fn fsRing(i: VO) -> @location(0) vec4f {
  let rad = length(i.local);
  let u = (rad - R.ax.w) / (R.centre.w - R.ax.w);
  let s = textureSample(strip, smp, vec2f(clamp(u, 0.0, 1.0), 0.5));
  let inside = select(0.0, 1.0, u >= 0.0 && u <= 1.0);
  // the ring point and the eye, in Saturn radii from its centre
  let L = (R.ax.xyz * i.local.x + R.ay.xyz * i.local.y) / R.ay.w;
  let o = R.eye.xyz;
  // hidden behind the planet: the segment from the eye to the point meets it
  let dv = L - o;
  let a = dot(dv, dv);
  let b = dot(o, dv);
  let c = dot(o, o) - 1.0;
  let disc = b * b - a * c;
  let t = (-b - sqrt(max(disc, 0.0))) / a;
  let behind = select(0.0, 1.0, disc > 0.0 && t > 0.0 && t < 1.0);
  // in the planet's shadow: the ray toward the Sun meets it
  let sb = dot(L, R.sun.xyz);
  let sc = dot(L, L) - 1.0;
  let shadow = select(0.0, 1.0, sb * sb - sc > 0.0 && sb < 0.0);
  // lit from the side the Sun is on; seen from the other, light through it
  let normal = cross(R.ax.xyz, R.ay.xyz);
  let se = dot(R.sun.xyz, normal);
  let ve = dot(normalize(o - L), normal);
  let sameSide = se * ve > 0.0;
  let lit = select(0.35 * (1.0 - s.a) + 0.08, 1.0, sameSide) * (0.45 + 0.55 * sqrt(abs(se)));
  let light = lit * (1.0 - 0.9 * shadow);
  let alpha = s.a * inside * (1.0 - behind) * R.sun.w;
  return vec4f(s.rgb * light * alpha, alpha);
}
`;

const ORBIT_WGSL = FRAME_WGSL + /* wgsl */`
struct VO { @builtin(position) pos: vec4f, @location(0) a: f32 };
@vertex
fn vsOrbit(@location(0) p: vec4f) -> VO {
  var o: VO;
  o.pos = clipFar(p.xyz);
  o.a = p.w;
  return o;
}
@fragment
fn fsOrbit(i: VO) -> @location(0) vec4f {
  return vec4f(vec3f(0.55, 0.66, 0.85) * i.a, i.a);
}
`;

const OVER = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
};

export async function make(ctx, shared) {
  const { device, S } = ctx;
  const tgt = shared.tgt;
  const noDepth = { format: tgt.depthFormat, depthWriteEnabled: false, depthCompare: 'always' };
  const uniEntry = (b, vis) => ({ binding: b, visibility: vis, buffer: { type: 'uniform' } });
  const VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const texBgl = label => device.createBindGroupLayout({ label, entries: [
    uniEntry(0, VF), uniEntry(1, VF),
    { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
    { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } }
  ] });
  const bodyBgl = texBgl('world.solar.body.bgl');
  const ringBgl = texBgl('world.solar.ring.bgl');
  const orbitBgl = device.createBindGroupLayout({ label: 'world.solar.orbit.bgl', entries: [uniEntry(0, VF)] });
  const bodyMod = device.createShaderModule({ label: 'world.solar.body.wgsl', code: BODY_WGSL });
  const ringMod = device.createShaderModule({ label: 'world.solar.ring.wgsl', code: RING_WGSL });
  const orbitMod = device.createShaderModule({ label: 'world.solar.orbit.wgsl', code: ORBIT_WGSL });
  const [bodyPipe, ringPipe, orbitPipe] = await Promise.all([
    pipelineChecked(device, {
      label: 'world.solar.body', layout: device.createPipelineLayout({ bindGroupLayouts: [bodyBgl] }),
      vertex: { module: bodyMod, entryPoint: 'vsBody' },
      fragment: { module: bodyMod, entryPoint: 'fsBody', targets: [{ format: tgt.format, blend: OVER }] },
      depthStencil: noDepth, primitive: { topology: 'triangle-list' }
    }),
    pipelineChecked(device, {
      label: 'world.solar.ring', layout: device.createPipelineLayout({ bindGroupLayouts: [ringBgl] }),
      vertex: { module: ringMod, entryPoint: 'vsRing' },
      fragment: { module: ringMod, entryPoint: 'fsRing', targets: [{ format: tgt.format, blend: OVER }] },
      depthStencil: noDepth, primitive: { topology: 'triangle-list' }
    }),
    pipelineChecked(device, {
      label: 'world.solar.orbit', layout: device.createPipelineLayout({ bindGroupLayouts: [orbitBgl] }),
      vertex: { module: orbitMod, entryPoint: 'vsOrbit', buffers: [{ arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] }] },
      fragment: { module: orbitMod, entryPoint: 'fsOrbit', targets: [{ format: tgt.format, blend: OVER }] },
      depthStencil: noDepth, primitive: { topology: 'line-list' }
    })
  ]);
  const sampler = device.createSampler({ label: 'world.solar.sampler', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'clamp-to-edge' });
  const stripSampler = device.createSampler({ label: 'world.solar.strip', magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  const blank = solidTexture(device, 128, 128, 128, 255);
  let dead = false;

  // ---------- the bodies ----------
  const bodies = SKY.map(b => {
    const uniBuf = device.createBuffer({ label: 'world.solar.' + b.id, size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const rec = {
      id: b.id, b, radius: b.radius_km, kind: b.id === 'sun' ? 1 : b.id === 'earth' ? 2 : 0,
      texFile: b.texture ? 'solar/' + b.texture : null, tex: null, loading: false, failed: false, texW: 0,
      uniBuf, uni: new Float32Array(24), bind: null, show: false, dist: 0, rPx: 0,
      col: POINT_COLOR[b.id] || [0.8, 0.8, 0.8], rot: 0
    };
    rec.bind = device.createBindGroup({ layout: bodyBgl, entries: [
      { binding: 0, resource: { buffer: shared.frameBuf } }, { binding: 1, resource: { buffer: uniBuf } },
      { binding: 2, resource: blank.view }, { binding: 3, resource: sampler }
    ] });
    return rec;
  });
  const order = new Int32Array(bodies.length);
  const maxWidth = () => (S.worldDetailMax === '1024' || (S.worldDetailMax !== '2048' && S.worldDetailMax !== '4096' && shared.isPhone)) ? 1024 : 2048;
  function rebind(rec) {
    rec.bind = device.createBindGroup({ layout: bodyBgl, entries: [
      { binding: 0, resource: { buffer: shared.frameBuf } }, { binding: 1, resource: { buffer: rec.uniBuf } },
      { binding: 2, resource: (rec.tex || blank).view }, { binding: 3, resource: sampler }
    ] });
  }
  function release(rec) {
    if (!rec.tex) return;
    const t = rec.tex; rec.tex = null; rec.texW = 0; rebind(rec); t.texture.destroy();
  }
  function load(rec, w) {
    rec.loading = true;
    loadTexture(device, shared.asset(rec.texFile), w).then(t => {
      rec.loading = false;
      if (dead) { t.texture.destroy(); return; }
      rec.tex = t; rec.texW = w; rebind(rec);
      shared.wake('world solar ' + rec.id);
    }, e => { rec.loading = false; rec.failed = true; console.info('[world] solar: no map for ' + rec.id + ' (' + (e && e.message ? e.message : e) + ')'); });
  }

  // ---------- Saturn's rings ----------
  const saturn = bodies.find(r => r.id === 'saturn');
  const ringDef = saturn && saturn.b.rings;
  const ringBuf = device.createBuffer({ label: 'world.solar.ring', size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const ringUni = new Float32Array(20);
  let ringTex = null, ringBind = null, ringLoading = false, ringOn = false;
  function ringRebind() {
    ringBind = device.createBindGroup({ layout: ringBgl, entries: [
      { binding: 0, resource: { buffer: shared.frameBuf } }, { binding: 1, resource: { buffer: ringBuf } },
      { binding: 2, resource: (ringTex || blank).view }, { binding: 3, resource: stripSampler }
    ] });
  }
  ringRebind();

  // ---------- orbit lines ----------
  const orbitBodies = BODIES;
  const nOrbitVerts = orbitBodies.length * ORBIT_N * 2;
  const orbitKm = new Float64Array(nOrbitVerts * 3);     // Earth-fixed km, per date
  const orbitOf = new Int32Array(nOrbitVerts);            // which body each vertex belongs to
  const orbitData = new Float32Array(nOrbitVerts * 4);
  const orbitBuf = device.createBuffer({ label: 'world.solar.orbits', size: orbitData.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const orbitBind = device.createBindGroup({ layout: orbitBgl, entries: [{ binding: 0, resource: { buffer: shared.frameBuf } }] });
  const orbitSize = new Float64Array(bodies.length);      // each orbit's radius, km, for its fade
  let orbitDate = NaN;
  const P = [0, 0, 0], Q = [0, 0, 0], E = [0, 0, 0];
  const bodyIndex = new Map(bodies.map((r, i) => [r.id, i]));
  function buildOrbits(ms) {
    orbitDate = ms;
    const jd = jdTDBFromMs(ms);
    const earth = BODIES.find(b => b.id === 'earth');
    planetXYZInto(earth, jd, E);
    let v = 0;
    for (const b of orbitBodies) {
      const bi = bodyIndex.get(b.id);
      const moon = b.parent === 'earth';
      const periodDays = moon ? b.period_days : 365.25 * Math.pow(b.a_au, 1.5);
      orbitSize[bi] = (moon ? b.a_au : b.a_au) * AU_KM;
      let px = 0, py = 0, pz = 0;
      for (let k = 0; k <= ORBIT_N; k++) {
        const t = jd + periodDays * (k / ORBIT_N - 0.5);
        if (moon) { moonOffsetInto(b, t, P); }
        else { planetXYZInto(b, t, P); P[0] -= E[0]; P[1] -= E[1]; P[2] -= E[2]; }
        eclToEarthFixed(P[0] * AU_KM, P[1] * AU_KM, P[2] * AU_KM, ms, Q);
        if (k > 0) {
          orbitKm[v * 3] = px; orbitKm[v * 3 + 1] = py; orbitKm[v * 3 + 2] = pz; orbitOf[v] = bi; v++;
          orbitKm[v * 3] = Q[0]; orbitKm[v * 3 + 1] = Q[1]; orbitKm[v * 3 + 2] = Q[2]; orbitOf[v] = bi; v++;
        }
        px = Q[0]; py = Q[1]; pz = Q[2];
      }
    }
  }
  const orbitFade = new Float64Array(bodies.length);

  let fade = 0, any = false, orbitsA = 0, orbitsOn = false;
  return {
    update(t, dt, f) {
      fade = f;
      any = false; ringOn = false; orbitsOn = false;
      if (fade <= 0) return;
      const sky = skyAt(S.worldDateMs);
      const fr = shared.frame, eye = fr.eyeKm, k = fr.k;
      const target = placeOf(S.worldPlace);
      const w = maxWidth();
      const sun = sky.pos.get('sun');
      for (let i = 0; i < bodies.length; i++) {
        const rec = bodies[i];
        const c = sky.pos.get(rec.id);
        const rx = c[0] - eye[0], ry = c[1] - eye[1], rz = c[2] - eye[2];
        const dist = Math.sqrt(rx * rx + ry * ry + rz * rz);
        rec.dist = dist;
        const x = rx * fr.right[0] + ry * fr.right[1] + rz * fr.right[2];
        const y = rx * fr.up[0] + ry * fr.up[1] + rz * fr.up[2];
        const z = rx * fr.fwd[0] + ry * fr.fwd[1] + rz * fr.fwd[2];
        const ang = Math.asin(Math.min(1, rec.radius / Math.max(dist, 1e-9)));
        const rPx = ang / k;
        rec.rPx = rPx;
        // the textures: wanted when it shows its face or the flight heads there
        if (rec.texFile) {
          const heading = target.body === rec.id;
          if (rec.tex && rec.texW !== w) release(rec);
          if ((heading || rPx > LOAD_PX) && !rec.tex && !rec.loading && !rec.failed) load(rec, w);
          else if (!heading && rPx < RELEASE_PX && rec.tex) release(rec);
        }
        rec.show = false;
        if (z <= rec.radius * 0.01 || dist <= rec.radius * 1.0001) continue;
        const px = fr.cx + x / (z * k), py = fr.cy - y / (z * k);
        const share = rec.kind === 2 ? 0 : sphereShare(rPx);
        const ringR = rec.id === 'saturn' && ringDef ? rPx * ringDef.outer_km / rec.radius : 0;
        // off the axis of view a sphere's outline stretches: cover it
        const off = (x * x + y * y) / (z * z);
        const half = Math.max(rPx * (rec.kind === 1 ? 4.5 : 1.08) * (1 + off), ringR * (1 + off), (rec.kind === 1 ? SUN_POINT_PX : POINT_PX) * 3 * fr.dpr, rec.kind === 1 ? 24 : 0);
        if (px + half < 0 || py + half < 0 || px - half > fr.pw || py - half > fr.ph) continue;
        // the point: the Earth's gives way to the globe as it grows
        const pointA = rec.kind === 2 ? 0.95 * (1 - shared.earthVis) : rec.kind === 1 ? 1 : 0.9;
        if (pointA <= 0.002 && share <= 0) continue;
        rec.show = true; any = true;
        const u = rec.uni;
        u[0] = px; u[1] = py; u[2] = half; u[3] = rPx;
        u[4] = -rx / rec.radius; u[5] = -ry / rec.radius; u[6] = -rz / rec.radius; u[7] = share;
        const pc = rec.col;
        u[8] = pc[0]; u[9] = pc[1]; u[10] = pc[2]; u[11] = pointA * fade;
        // toward the Sun
        const sx = sun[0] - c[0], sy = sun[1] - c[1], sz = sun[2] - c[2];
        const sn = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
        u[12] = sx / sn; u[13] = sy / sn; u[14] = sz / sn; u[15] = rec.kind;
        const pole = sky.pole.get(rec.id);
        u[16] = pole[0]; u[17] = pole[1]; u[18] = pole[2]; u[19] = rec.tex ? 1 : 0;
        // a meridian square to the pole (the maps' longitude is arbitrary
        // here: the planets' turning phase is not modelled)
        let mx = -pole[1], my = pole[0], mz = 0;
        let mn = Math.sqrt(mx * mx + my * my);
        if (mn < 1e-6) { mx = 1; my = 0; mz = 0; mn = 1; }
        u[20] = mx / mn; u[21] = my / mn; u[22] = mz / mn;
        u[23] = (rec.kind === 1 ? SUN_POINT_PX : POINT_PX) * fr.dpr;
        // the fade applies to the sphere too
        if (fade < 1) { u[7] = share * fade; }
        device.queue.writeBuffer(rec.uniBuf, 0, u);
        // Saturn's rings
        if (rec.id === 'saturn' && ringDef && rPx > 1.5) {
          if (!ringTex && !ringLoading) {
            ringLoading = true;
            loadTexture(device, shared.asset('solar/' + ringDef.texture)).then(tx => {
              if (dead) { tx.texture.destroy(); return; }
              ringTex = tx; ringRebind(); shared.wake('world rings');
            }, () => console.info('[world] solar: no ring strip'));
          }
          if (ringTex) {
            ringOn = true;
            // the ring plane's axes: square to Saturn's pole
            let ax = -pole[1], ay = pole[0], az = 0;
            let an = Math.sqrt(ax * ax + ay * ay) || 1;
            ax /= an; ay /= an; az /= an;
            const bx = pole[1] * az - pole[2] * ay, by = pole[2] * ax - pole[0] * az, bz = pole[0] * ay - pole[1] * ax;
            const r = ringUni;
            r[0] = rx; r[1] = ry; r[2] = rz; r[3] = ringDef.outer_km;
            r[4] = ax; r[5] = ay; r[6] = az; r[7] = ringDef.inner_km;
            r[8] = bx; r[9] = by; r[10] = bz; r[11] = rec.radius;
            r[12] = u[12]; r[13] = u[13]; r[14] = u[14]; r[15] = fade * sphereShare(rPx);
            r[16] = u[4]; r[17] = u[5]; r[18] = u[6]; r[19] = 0;
            device.queue.writeBuffer(ringBuf, 0, r);
          }
        }
      }
      // far to near
      for (let i = 0; i < bodies.length; i++) order[i] = i;
      for (let i = 1; i < bodies.length; i++) {
        const v = order[i];
        let j = i - 1;
        while (j >= 0 && bodies[order[j]].dist < bodies[v].dist) { order[j + 1] = order[j]; j--; }
        order[j + 1] = v;
      }
      // the orbit lines, quiet, each fading as the camera nears its body
      // (an orbit passes through its own planet)
      // and all of them quieter while a body fills the view
      let big = 0;
      for (let i = 0; i < bodies.length; i++) if (bodies[i].kind !== 2 && bodies[i].rPx > big) big = bodies[i].rPx;
      const bq = (big - 20) / 100, bs = bq <= 0 ? 0 : bq >= 1 ? 1 : bq * bq * (3 - 2 * bq);
      orbitsA = S.worldOrbits === true ? fade * (1 - 0.85 * bs) : 0;
      if (orbitsA > 0) {
        if (sky.ms !== orbitDate) buildOrbits(sky.ms);
        for (let i = 0; i < bodies.length; i++) {
          const q = bodies[i].dist / Math.max(orbitSize[i], 1);
          const x = (q - 0.02) / 0.1;
          const a = x <= 0 ? 0 : x >= 1 ? 1 : x;
          orbitFade[i] = a * a * (3 - 2 * a) * 0.3 * orbitsA;
        }
        for (let v = 0; v < nOrbitVerts; v++) {
          orbitData[v * 4] = orbitKm[v * 3] - eye[0];
          orbitData[v * 4 + 1] = orbitKm[v * 3 + 1] - eye[1];
          orbitData[v * 4 + 2] = orbitKm[v * 3 + 2] - eye[2];
          orbitData[v * 4 + 3] = orbitFade[orbitOf[v]];
        }
        device.queue.writeBuffer(orbitBuf, 0, orbitData);
        orbitsOn = true;
      }
    },
    encode(pass) {
      if (fade <= 0) return;
      if (orbitsOn) {
        pass.setPipeline(orbitPipe);
        pass.setBindGroup(0, orbitBind);
        pass.setVertexBuffer(0, orbitBuf);
        pass.draw(nOrbitVerts);
      }
      if (!any) return;
      for (let i = 0; i < order.length; i++) {
        const rec = bodies[order[i]];
        if (!rec.show) continue;
        pass.setPipeline(bodyPipe);
        pass.setBindGroup(0, rec.bind);
        pass.draw(6);
        if (rec.id === 'saturn' && ringOn) {
          pass.setPipeline(ringPipe);
          pass.setBindGroup(0, ringBind);
          pass.draw(6);
        }
      }
    },
    busy() { return false; },
    destroy() {
      dead = true;
      for (const r of bodies) { release(r); r.uniBuf.destroy(); }
      if (ringTex) ringTex.texture.destroy();
      ringBuf.destroy(); orbitBuf.destroy(); blank.texture.destroy();
    }
  };
}

// Every shader here, assembled, for tools/world-data/wgsl-check.mjs.
export const WGSL = [BODY_WGSL, RING_WGSL, ORBIT_WGSL];
