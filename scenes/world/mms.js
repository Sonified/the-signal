// The World scene's MMS: the four Magnetospheric Multiscale spacecraft in
// their tetrahedron near the Earth, the formation's six edges as thin lines
// so the shape reads, and their orbit as a quiet ellipse.
//
// Where. No ephemeris of the formation for the date was found, so it is a
// representative place (orbits.js mmsApogeeKm): the Phase 1 dayside orbit,
// apogee 12 Earth radii out toward the Sun, inclined 28.5 degrees, the four
// at apogee, 20 km apart (the standard dayside size today, mms.json).
//
// The model. NASA's two models (solar/mms/*.glb) are Draco compressed
// (KHR_draco_mesh_compression), which needs the Draco decoder, a WebAssembly
// library of its own, to read at all. So each spacecraft is drawn from a
// clean procedural model of the real one: a flat octagonal body 3.5 m across
// and 1.2 m tall, spinning about its axis (here square to the ecliptic, at
// 3 turns a minute), with four long wire booms in its spin plane and two
// short ones along its axis.
//
// Legibility, said on screen. The formation is 20 km across and the
// spacecraft 3.5 m: from afar both vanish. So, as functions of the camera's
// distance alone:
//   - the spacing is spread until the tetrahedron spans SPREAD_PX on screen,
//     up to worldMmsSep (true size at the arrival view, which frames it);
//   - each spacecraft is drawn worldMmsSize times life size (the "MMS size"
//     control; 600x by default, after NASA SVS's MMS visualization, where
//     each spacecraft reads plainly beside the formation), its wire booms
//     shortened to a few body widths while it is enlarged;
//   - too small on screen even so (from far off), each is a soft point.
// Each is labelled MMS-1 to MMS-4 while it is drawn as a spacecraft.
// Whenever the drawing is not true to life, a line at the foot of the
// visible field says by about how much (ui), at any setting.
//
// Drawn after the Earth's parts with no depth test: the bodies are convex
// (back faces culled), the four sorted far to near.
// Allocation per frame: none.
import { FRAME_WGSL } from './frame.js';
import { pipelineChecked } from './gpu-util.js';
import { MMS } from './bodies.js';
import { skyAt } from './sky.js';
import { tetraKm } from './orbits.js';
import { TYPE, W, COLOR, TRACK } from '../../ui/theme.js';

// The tetrahedron is spread until it spans this many device px.
export const SPREAD_PX = 30;
// A spacecraft is enlarged until its body is this many device px across.
export const CRAFT_PX = 9;
const BODY_M = 3.5, BODY_H = 1.2, BOOM_M = 60, AXIAL_M = 12.5;
const SPIN_RAD_S = 3 * 2 * Math.PI / 60;

// How much the spacing is spread at a camera distance (km), with k the
// radians per device px: 1 (true) up to most.
export function spreadAt(distKm, k, most) {
  const truePx = MMS.edge_km / (Math.max(distKm, 1e-6) * k);
  const s = SPREAD_PX / truePx;
  return s < 1 ? 1 : s > most ? most : s;
}
// How much a spacecraft is enlarged at a distance (km).
export function enlargeAt(distKm, k) {
  const px = (BODY_M / 1000) / (Math.max(distKm, 1e-6) * k);
  const s = CRAFT_PX / px;
  return s < 1 ? 1 : s;
}
// The four spacecraft about the formation's centre, km, into out (12).
export function formationKm(edgeKm, a, b, out) { return tetraKm(MMS, edgeKm, a, b, out); }

// The procedural spacecraft: an octagonal prism, metres, its axis z.
// Each vertex: position (3), normal (3), colour (3).
function buildCraft() {
  const v = [];
  const R = BODY_M / 2, H = BODY_H / 2;
  const side = [0.13, 0.14, 0.22], band = [0.62, 0.62, 0.64], cap = [0.72, 0.72, 0.74];
  const at = i => { const a = (i / 8) * Math.PI * 2 + Math.PI / 8; return [Math.cos(a) * R, Math.sin(a) * R]; };
  const push = (p, n, c) => v.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2]);
  for (let i = 0; i < 8; i++) {
    const [x0, y0] = at(i), [x1, y1] = at(i + 1);
    const am = ((i + 0.5) / 8) * Math.PI * 2 + Math.PI / 8;
    const n = [Math.cos(am), Math.sin(am), 0];
    // the side, solar cells with a silver band round the middle
    const c = i % 2 ? side : [side[0] * 1.1, side[1] * 1.1, side[2] * 1.15];
    for (const [za, zb, col] of [[-H, -0.1, c], [-0.1, 0.1, band], [0.1, H, c]]) {
      push([x0, y0, za], n, col); push([x1, y1, za], n, col); push([x1, y1, zb], n, col);
      push([x0, y0, za], n, col); push([x1, y1, zb], n, col); push([x0, y0, zb], n, col);
    }
    // top and bottom caps
    push([0, 0, H], [0, 0, 1], cap); push([x0, y0, H], [0, 0, 1], cap); push([x1, y1, H], [0, 0, 1], cap);
    push([0, 0, -H], [0, 0, -1], cap); push([x1, y1, -H], [0, 0, -1], cap); push([x0, y0, -H], [0, 0, -1], cap);
  }
  return new Float32Array(v);
}

const CRAFT_WGSL = FRAME_WGSL + /* wgsl */`
struct CU {
  centre: vec4f,  // the spacecraft from the eye (km); km per model metre
  ax: vec4f,      // its axes (unit), spin phase in ax.w
  ay: vec4f,
  az: vec4f,
  sun: vec4f,     // toward the Sun; alpha
};
@group(0) @binding(1) var<uniform> C: CU;

struct VO { @builtin(position) pos: vec4f, @location(0) n: vec3f, @location(1) col: vec3f };

@vertex
fn vsCraft(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) col: vec3f) -> VO {
  let c = cos(C.ax.w);
  let s = sin(C.ax.w);
  let ps = vec3f(p.x * c - p.y * s, p.x * s + p.y * c, p.z);
  let ns = vec3f(n.x * c - n.y * s, n.x * s + n.y * c, n.z);
  let w = C.ax.xyz * ps.x + C.ay.xyz * ps.y + C.az.xyz * ps.z;
  var o: VO;
  o.pos = clipFar(C.centre.xyz + w * C.centre.w);
  o.n = C.ax.xyz * ns.x + C.ay.xyz * ns.y + C.az.xyz * ns.z;
  o.col = col;
  return o;
}

@fragment
fn fsCraft(i: VO) -> @location(0) vec4f {
  let n = normalize(i.n);
  let l = max(dot(n, C.sun.xyz), 0.0);
  // sunlight, and a soft fill so a face turned from the Sun still reads
  let rgb = i.col * (0.38 + 0.8 * l);
  return vec4f(rgb * C.sun.w, C.sun.w);
}
`;

const LINE_WGSL = FRAME_WGSL + /* wgsl */`
struct VO { @builtin(position) pos: vec4f, @location(0) c: vec4f };
@vertex
fn vsLine(@location(0) p: vec4f, @location(1) c: vec4f) -> VO {
  var o: VO;
  o.pos = clipFar(p.xyz);
  o.c = c;
  return o;
}
@fragment
fn fsLine(i: VO) -> @location(0) vec4f {
  return vec4f(i.c.rgb * i.c.a, i.c.a);
}
`;

const POINT_WGSL = FRAME_WGSL + /* wgsl */`
struct PU { at: vec4f };   // centre (px), radius (px), alpha
@group(0) @binding(1) var<uniform> P: PU;
@vertex
fn vsPoint(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var cx = array<f32, 6>(-1.0, 1.0, -1.0, 1.0, 1.0, -1.0);
  var cy = array<f32, 6>(-1.0, -1.0, 1.0, -1.0, 1.0, 1.0);
  let p = P.at.xy + vec2f(cx[vi], cy[vi]) * P.at.z * 3.0;
  return vec4f(p.x / F.view.x * 2.0 - 1.0, 1.0 - p.y / F.view.y * 2.0, 0.5, 1.0);
}
@fragment
fn fsPoint(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let d = length(pos.xy - P.at.xy) / P.at.z;
  let a = exp(-(d * d)) * P.at.w;
  return vec4f(vec3f(1.0, 0.86, 0.6) * a, a);
}
`;

const OVER = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
};
const ORBIT_N = 128;
// The boom lines per spacecraft: four in the spin plane, two along the axis.
const BOOMS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

// The words, made once: the spread rounded down to a step of this list.
// The words, made once, for steps a factor of 1.5 to 2 apart: a value is
// named by its nearest step ("about"), so the line is true at any setting.
const STEPS = [1.5, 2, 3, 5, 7, 10, 15, 20, 30, 50, 70, 100, 150, 200, 300, 500, 700, 1000, 1500, 2000, 3000, 5000];
const SPREAD_TEXT = STEPS.map(n => 'MMS spacing shown about ' + n + 'x wider than the true ' + MMS.edge_km + ' km');
const SIZE_TEXT = STEPS.map(n => 'Spacecraft drawn about ' + n + 'x life size, booms shortened');
export function nearestStep(v) {
  let best = 0;
  for (let i = 1; i < STEPS.length; i++) if (Math.abs(Math.log(STEPS[i] / v)) < Math.abs(Math.log(STEPS[best] / v))) best = i;
  return best;
}
export const sizeText = v => SIZE_TEXT[nearestStep(v)];
export const spreadText = v => SPREAD_TEXT[nearestStep(v)];
const LABELS = ['MMS-1', 'MMS-2', 'MMS-3', 'MMS-4'];

export async function make(ctx, shared) {
  const { device, S } = ctx;
  const tgt = shared.tgt;
  const noDepth = { format: tgt.depthFormat, depthWriteEnabled: false, depthCompare: 'always' };
  const VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const bgl1 = device.createBindGroupLayout({ label: 'world.mms.bgl', entries: [
    { binding: 0, visibility: VF, buffer: { type: 'uniform' } }, { binding: 1, visibility: VF, buffer: { type: 'uniform' } }] });
  const bgl0 = device.createBindGroupLayout({ label: 'world.mms.line.bgl', entries: [
    { binding: 0, visibility: VF, buffer: { type: 'uniform' } }] });
  const craftMod = device.createShaderModule({ label: 'world.mms.craft.wgsl', code: CRAFT_WGSL });
  const lineMod = device.createShaderModule({ label: 'world.mms.line.wgsl', code: LINE_WGSL });
  const pointMod = device.createShaderModule({ label: 'world.mms.point.wgsl', code: POINT_WGSL });
  const [craftPipe, linePipe, pointPipe] = await Promise.all([
    pipelineChecked(device, {
      label: 'world.mms.craft', layout: device.createPipelineLayout({ bindGroupLayouts: [bgl1] }),
      vertex: { module: craftMod, entryPoint: 'vsCraft', buffers: [{ arrayStride: 36, attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'float32x3' }] }] },
      fragment: { module: craftMod, entryPoint: 'fsCraft', targets: [{ format: tgt.format, blend: OVER }] },
      depthStencil: noDepth, primitive: { topology: 'triangle-list', cullMode: 'back', frontFace: 'ccw' }
    }),
    pipelineChecked(device, {
      label: 'world.mms.line', layout: device.createPipelineLayout({ bindGroupLayouts: [bgl0] }),
      vertex: { module: lineMod, entryPoint: 'vsLine', buffers: [{ arrayStride: 32, attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' }] }] },
      fragment: { module: lineMod, entryPoint: 'fsLine', targets: [{ format: tgt.format, blend: OVER }] },
      depthStencil: noDepth, primitive: { topology: 'line-list' }
    }),
    pipelineChecked(device, {
      label: 'world.mms.point', layout: device.createPipelineLayout({ bindGroupLayouts: [bgl1] }),
      vertex: { module: pointMod, entryPoint: 'vsPoint' },
      fragment: { module: pointMod, entryPoint: 'fsPoint', targets: [{ format: tgt.format, blend: OVER }] },
      depthStencil: noDepth, primitive: { topology: 'triangle-list' }
    })
  ]);
  const mesh = buildCraft();
  const meshBuf = device.createBuffer({ label: 'world.mms.mesh', size: mesh.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(meshBuf, 0, mesh);
  const nMesh = mesh.length / 9;
  const crafts = [0, 1, 2, 3].map(i => {
    const buf = device.createBuffer({ label: 'world.mms.craft' + i, size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const pbuf = device.createBuffer({ label: 'world.mms.point' + i, size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    return {
      buf, pbuf, uni: new Float32Array(20), puni: new Float32Array(4), dist: 0, rPx: 0, show: false,
      bind: device.createBindGroup({ layout: bgl1, entries: [{ binding: 0, resource: { buffer: shared.frameBuf } }, { binding: 1, resource: { buffer: buf } }] }),
      pbind: device.createBindGroup({ layout: bgl1, entries: [{ binding: 0, resource: { buffer: shared.frameBuf } }, { binding: 1, resource: { buffer: pbuf } }] })
    };
  });
  const order = new Int32Array(4);
  // lines: 6 edges + the orbit + 6 booms per spacecraft
  const nLines = 6 + ORBIT_N + 4 * BOOMS.length;
  const lineData = new Float32Array(nLines * 2 * 8);
  const lineBuf = device.createBuffer({ label: 'world.mms.lines', size: lineData.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const lineBind = device.createBindGroup({ layout: bgl0, entries: [{ binding: 0, resource: { buffer: shared.frameBuf } }] });
  const tet = new Float64Array(12);
  const rel = new Float64Array(12);

  let fade = 0, any = false, meshA = 0, pointA = 0, spread = 1, enlarge = 1, nl = 0, noticeA = 0;
  function line(x0, y0, z0, x1, y1, z1, r, g, b, a) {
    const o = nl * 16;
    lineData[o] = x0; lineData[o + 1] = y0; lineData[o + 2] = z0; lineData[o + 3] = 1;
    lineData[o + 4] = r; lineData[o + 5] = g; lineData[o + 6] = b; lineData[o + 7] = a;
    lineData[o + 8] = x1; lineData[o + 9] = y1; lineData[o + 10] = z1; lineData[o + 11] = 1;
    lineData[o + 12] = r; lineData[o + 13] = g; lineData[o + 14] = b; lineData[o + 15] = a;
    nl++;
  }

  return {
    update(t, dt, f) {
      fade = f; any = false; nl = 0; noticeA = 0;
      if (fade <= 0) return;
      const sky = skyAt(S.worldDateMs);
      const fr = shared.frame, eye = fr.eyeKm, k = fr.k;
      const c = sky.mms, a = sky.mmsA, b = sky.mmsB;
      const cx = c[0] - eye[0], cy = c[1] - eye[1], cz = c[2] - eye[2];
      const dist = Math.sqrt(cx * cx + cy * cy + cz * cz);
      const most = +S.worldMmsSep > 0 ? +S.worldMmsSep : 100;
      spread = spreadAt(dist, k, most);
      enlarge = S.worldMmsSize > 1 ? S.worldMmsSize : 1;
      formationKm(MMS.edge_km * spread, a, b, tet);
      for (let i = 0; i < 12; i += 3) { rel[i] = tet[i] + cx; rel[i + 1] = tet[i + 1] + cy; rel[i + 2] = tet[i + 2] + cz; }
      // the spin axis square to the ecliptic; the body's x along the apsides
      const ez = sky.eclNorth;
      const ad = a[0] * ez[0] + a[1] * ez[1] + a[2] * ez[2];
      let xx = a[0] - ez[0] * ad, xy = a[1] - ez[1] * ad, xz = a[2] - ez[2] * ad;
      const xn = Math.sqrt(xx * xx + xy * xy + xz * xz) || 1; xx /= xn; xy /= xn; xz /= xn;
      const yx = ez[1] * xz - ez[2] * xy, yy = ez[2] * xx - ez[0] * xz, yz = ez[0] * xy - ez[1] * xx;
      const sun = sky.pos.get('sun');
      const sn = Math.sqrt(sun[0] * sun[0] + sun[1] * sun[1] + sun[2] * sun[2]) || 1;
      const spin = (shared.now / 1000 * SPIN_RAD_S) % (Math.PI * 2);
      // far off, points; nearer, the model (both while they cross), by how
      // big a body is on screen at the drawn size
      const bodyPx = (BODY_M / 1000) * enlarge / (Math.max(dist, 1e-6) * k);
      const m = (bodyPx - 1.5) / 2.5;
      meshA = (m <= 0 ? 0 : m >= 1 ? 1 : m * m * (3 - 2 * m)) * fade;
      pointA = fade - meshA;
      const scale = enlarge / 1000;   // km per model metre
      for (let i = 0; i < 4; i++) {
        const cr = crafts[i];
        const px = rel[i * 3], py = rel[i * 3 + 1], pz = rel[i * 3 + 2];
        cr.dist = Math.sqrt(px * px + py * py + pz * pz);
        cr.rPx = 0.5 * (BODY_M / 1000) * enlarge / (Math.max(cr.dist, 1e-6) * k);
        const zz = px * fr.fwd[0] + py * fr.fwd[1] + pz * fr.fwd[2];
        cr.show = zz > 1e-6;
        if (!cr.show) continue;
        any = true;
        const u = cr.uni;
        u[0] = px; u[1] = py; u[2] = pz; u[3] = scale;
        u[4] = xx; u[5] = xy; u[6] = xz; u[7] = spin + i * 1.3;
        u[8] = yx; u[9] = yy; u[10] = yz; u[11] = 0;
        u[12] = ez[0]; u[13] = ez[1]; u[14] = ez[2]; u[15] = 0;
        u[16] = sun[0] / sn; u[17] = sun[1] / sn; u[18] = sun[2] / sn; u[19] = meshA;
        device.queue.writeBuffer(cr.buf, 0, u);
        const xs = px * fr.right[0] + py * fr.right[1] + pz * fr.right[2];
        const ys = px * fr.up[0] + py * fr.up[1] + pz * fr.up[2];
        const pu = cr.puni;
        pu[0] = fr.cx + xs / (zz * k); pu[1] = fr.cy - ys / (zz * k); pu[2] = 2.4 * fr.dpr; pu[3] = pointA;
        device.queue.writeBuffer(cr.pbuf, 0, pu);
        // the booms, shortened to a few body widths while enlarged
        const e = (enlarge - 1) / 3;
        const sh = e <= 0 ? 0 : e >= 1 ? 1 : e * e * (3 - 2 * e);
        const boom = (BOOM_M + (BODY_M * 2 - BOOM_M) * sh) * scale, axial = (AXIAL_M + (BODY_M - AXIAL_M) * sh) * scale;
        const cs = Math.cos(u[7]), ss = Math.sin(u[7]);
        for (let j = 0; j < BOOMS.length; j++) {
          const d = BOOMS[j];
          const lx = d[0] * cs - d[1] * ss, ly = d[0] * ss + d[1] * cs, len = d[2] ? axial : boom;
          const wx = (xx * lx + yx * ly + ez[0] * d[2]) * len, wy = (xy * lx + yy * ly + ez[1] * d[2]) * len, wz = (xz * lx + yz * ly + ez[2] * d[2]) * len;
          line(px, py, pz, px + wx, py + wy, pz + wz, 0.8, 0.8, 0.82, 0.45 * meshA);
        }
      }
      // the tetrahedron's six edges
      for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
        line(rel[i * 3], rel[i * 3 + 1], rel[i * 3 + 2], rel[j * 3], rel[j * 3 + 1], rel[j * 3 + 2], 1.0, 0.84, 0.55, 0.6 * fade);
      }
      // the orbit: an ellipse with the Earth at one focus, apogee along a
      const ra = MMS.apogee_km, rp = MMS.perigee_km, ecc = (ra - rp) / (ra + rp), pp = rp * (1 + ecc);
      let qx = 0, qy = 0, qz = 0;
      for (let s = 0; s <= ORBIT_N; s++) {
        const nu = (s / ORBIT_N) * Math.PI * 2;
        const r = pp / (1 + ecc * Math.cos(nu));
        // perigee is opposite apogee
        const ox = r * (-Math.cos(nu) * a[0] + Math.sin(nu) * b[0]) - eye[0];
        const oy = r * (-Math.cos(nu) * a[1] + Math.sin(nu) * b[1]) - eye[1];
        const oz = r * (-Math.cos(nu) * a[2] + Math.sin(nu) * b[2]) - eye[2];
        if (s > 0) line(qx, qy, qz, ox, oy, oz, 0.75, 0.72, 0.6, 0.22 * fade);
        qx = ox; qy = oy; qz = oz;
      }
      device.queue.writeBuffer(lineBuf, 0, lineData, 0, nl * 16);
      for (let i = 0; i < 4; i++) order[i] = i;
      for (let i = 1; i < 4; i++) {
        const v = order[i];
        let j = i - 1;
        while (j >= 0 && crafts[order[j]].dist < crafts[v].dist) { order[j + 1] = order[j]; j--; }
        order[j + 1] = v;
      }
      // the notice shows while the formation is on screen and not true to life
      noticeA = any && (spread > 1.25 || enlarge > 1.25) && (meshA > 0.05 || spread > 1.25) ? fade : 0;
    },
    encode(pass) {
      if (fade <= 0 || !any) return;
      if (nl > 0) {
        pass.setPipeline(linePipe);
        pass.setBindGroup(0, lineBind);
        pass.setVertexBuffer(0, lineBuf);
        pass.draw(nl * 2);
      }
      for (let n = 0; n < 4; n++) {
        const cr = crafts[order[n]];
        if (!cr.show) continue;
        if (meshA > 0.002) {
          pass.setPipeline(craftPipe);
          pass.setBindGroup(0, cr.bind);
          pass.setVertexBuffer(0, meshBuf);
          pass.draw(nMesh);
        }
        if (pointA > 0.002) {
          pass.setPipeline(pointPipe);
          pass.setBindGroup(0, cr.pbind);
          pass.draw(6);
        }
      }
    },
    // the labels, and one or two lines at the foot of the visible field
    // whenever the drawing is not true to life
    ui(ui, sceneFade) {
      if (!ui || !ui.text || !ui.dl) return;
      const fr = shared.frame, d = fr.dpr || 1;
      const la = meshA * sceneFade;
      if (la > 0.02) {
        for (let i = 0; i < 4; i++) {
          const cr = crafts[i];
          if (!cr.show) continue;
          const r = cr.rPx / d;
          ui.text.draw(ui.dl, LABELS[i], cr.puni[0] / d + r + 6, cr.puni[1] / d - r - 2, TYPE.sm, W.regular, COLOR.inkHead, 0, TRACK.label, la);
        }
      }
      if (noticeA <= 0.002) return;
      const x = fr.cx / d;
      let y = fr.ph / d - 48;
      const a = noticeA * sceneFade;
      if (spread > 1.25) { ui.text.draw(ui.dl, spreadText(spread), x, y, TYPE.sm, W.regular, COLOR.inkDim, 1, TRACK.label, a); y += 16; }
      if (enlarge > 1.25) ui.text.draw(ui.dl, sizeText(enlarge), x, y, TYPE.sm, W.regular, COLOR.inkDim, 1, TRACK.label, a);
    },
    busy() { return false; },
    destroy() {
      meshBuf.destroy(); lineBuf.destroy();
      for (const c of crafts) { c.buf.destroy(); c.pbuf.destroy(); }
    }
  };
}

// Every shader here, assembled, for tools/world-data/wgsl-check.mjs.
export const WGSL = [CRAFT_WGSL, LINE_WGSL, POINT_WGSL];
