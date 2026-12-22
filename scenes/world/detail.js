// The World scene's close-up imagery: sharper patches that fade in over the
// globe as the camera nears a place, any number of levels per place, coarse
// to fine, so the view stays sharp from the whole Earth down to a crater.
//
// THE FORMAT (another agent fetches these; hold to it). A place in places.js
// names its folder (`detail`) and its levels, coarse to fine (`levels`, for
// example ['wide', 'near', 'close', 'crater']). Each level is a folder
//   assets/world/<folder>/<level>/
// holding
//   color.jpg    plate carree, north up, covering exactly the bounding box
//   height.png   optional: 8-bit grey over the same box, black = elevMin,
//                white = elevMax (metres)
//   meta.json    { id, level, bbox: [west, south, east, north], elevMin,
//                  elevMax, source, licence, credit }
// A level whose meta.json is missing or has no box is skipped without a
// word, so the scene works as each level arrives.
//
// WHEN A LEVEL SHOWS, from its box and the field of view alone. The camera's
// footprint is the ground it sees across the visible field's shorter side
// (footprintKm: 2 tan(FOV/2) times its distance from the level's centre).
// A level L km across (the box's shorter side) is fully in once the
// footprint fits inside its clear middle (FULL x L, the part inside its
// soft edges), and starts fading in at START x L (levelAlpha). Levels a
// factor of 2.5 or more apart in size therefore hand over cleanly: a finer
// one begins only once the coarser one under it is fully in. Patches are
// drawn coarse to fine, each finer one nudged in depth so it sits on top of
// the coarser ones and the globe, each fading into what is under it over
// the outer EDGE of its box.
//
// WHAT IS HELD. A level's files load only when needed: when it will show at
// the arrival view of the place being flown to (so they load as the flight
// begins, never mid-descent), or when the camera's footprint comes within
// LOAD_K x its size. They are released once the footprint is beyond
// RELEASE_K x its size and the flight is not headed there. Its colour is
// kept at most worldDetailMax pixels wide (this machine's own: 2048 on a
// phone, 4096 otherwise), so a phone never holds four 4096 textures. A level
// that has just arrived fades up over LOAD_FADE_S rather than popping.
//
// PRECISION. Each patch is drawn relative to its own centre: the vertex
// shader works out each vertex's offset from the centre with difference
// formulas (no subtraction of two numbers near 1), and the eye's offset from
// the centre comes from JS in double precision, so a camera a few km up
// does not jitter.
//
// Each level is a grid of NGRID x NGRID cells over its box, built in the
// vertex shader from the vertex index (no vertex buffer). With a height
// file it is raised by the true relief (sea floor held at sea level, so an
// ocean trench never sinks under the globe) and hillshaded from the north
// west; without one it drapes flat.
//
// Allocation per frame: none.
import { FRAME_WGSL } from './frame.js';
import { pipelineChecked, loadTexture, loadJson, solidTexture } from './gpu-util.js';
import { PLACES, placeOf, R_EARTH_KM } from './places.js';
import { FOV_HALF_DEG, arcRad } from './flight.js';

const NGRID = 128;
const D2R = Math.PI / 180;
// The share of a box, from each edge, over which a patch fades into what is
// under it. Wide, because a patch's imagery may differ in tone from the
// level beneath.
export const EDGE = 0.2;
// A level is fully in once the footprint fits its clear middle...
export const FULL = 1 - 2 * EDGE;
// ...and starts to fade in at this many times its size.
export const START = 1.5;
// Files load within LOAD_K x a level's size, and go beyond RELEASE_K x.
export const LOAD_K = 3;
export const RELEASE_K = 4.5;
// A level whose files have just arrived fades up over this, seconds.
const LOAD_FADE_S = 0.6;
// The depth nudge per level, coarse to fine (a share of the depth value).
const BIAS = 0.004;
const TAN_HALF = Math.tan(FOV_HALF_DEG * D2R);

// The ground the camera sees across the visible field's shorter side, km.
export const footprintKm = distKm => 2 * TAN_HALF * distKm;
// How far a level L km across is faded in at a footprint of F km.
export function levelAlpha(footKm, sizeKm) {
  if (!(sizeKm > 0)) return 0;
  const x = (START * sizeKm - footKm) / ((START - FULL) * sizeKm);
  const a = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return a * a * (3 - 2 * a);
}
// The box [west, south, east, north] from a meta.json, or null.
export function bboxOf(meta) {
  const b = meta && meta.bbox;
  if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) return null;
  let [w, s, e, n] = b;
  if (!(n > s)) return null;
  if (e <= w) e += 360;   // across the date line
  return [w, s, e, n];
}
// A box's shorter side, km.
export function boxSizeKm(box) {
  const clat = (box[1] + box[3]) * 0.5 * D2R;
  return Math.min((box[2] - box[0]) * D2R * Math.cos(clat), (box[3] - box[1]) * D2R) * R_EARTH_KM;
}
// The camera's distance from a box's centre on arrival at a place, km
// (looking straight down from altKm).
export function arrivalDistKm(place, box) {
  const clat = (box[1] + box[3]) * 0.5, clon = (box[0] + box[2]) * 0.5;
  const chord = 2 * R_EARTH_KM * Math.sin(arcRad(place.lat, place.lon, clat, clon) / 2);
  return Math.sqrt(place.altKm * place.altKm + chord * chord);
}

const DETAIL_WGSL = FRAME_WGSL + /* wgsl */`
struct PU {
  box: vec4f,    // centre lat, lon, then the box's height and width (radians)
  eyeRel: vec4f, // the eye's offset from the centre's ground point (radii)
  elev: vec4f,   // elevMin, elevMax (m), exaggeration, has height
  look: vec4f,   // alpha, depth nudge (0..1), grid cells, unused
};
@group(0) @binding(1) var<uniform> P: PU;
@group(0) @binding(2) var colorTex: texture_2d<f32>;
@group(0) @binding(3) var heightTex: texture_2d<f32>;
@group(0) @binding(4) var smp: sampler;

const R_M = ${R_EARTH_KM * 1000}.0;
const EDGE = ${EDGE};

struct VO {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) gridUv: vec2f,
  @location(2) up: vec3f,
};

fn metresAt(uv: vec2f) -> f32 {
  let r = textureSampleLevel(heightTex, smp, uv, 0.0).r;
  return mix(P.elev.x, P.elev.y, r) * P.elev.w;
}

@vertex
fn vsDetail(@builtin(vertex_index) vi: u32) -> VO {
  let n = u32(P.look.z);
  let cell = vi / 6u;
  let c = vi % 6u;
  var cx = array<f32, 6>(0.0, 1.0, 0.0, 1.0, 1.0, 0.0);
  var cy = array<f32, 6>(0.0, 0.0, 1.0, 0.0, 1.0, 1.0);
  let i = f32(cell % n) + cx[c];
  let j = f32(cell / n) + cy[c];
  let g = vec2f(i, j) / f32(n);
  // small offsets from the centre, exact in f32
  let dlat = (g.y - 0.5) * P.box.z;
  let dlon = (g.x - 0.5) * P.box.w;
  let latc = P.box.x;
  let lonc = P.box.y;
  let lat = latc + dlat;
  let lon = lonc + dlon;
  // unitOf(lat, lon) - unitOf(latc, lonc), by difference formulas
  let sh = sin(0.5 * dlat);
  let so = sin(0.5 * dlon);
  let dCosLat = -2.0 * sin(latc + 0.5 * dlat) * sh;
  let dSinLat = 2.0 * cos(latc + 0.5 * dlat) * sh;
  let dCosLon = -2.0 * sin(lonc + 0.5 * dlon) * so;
  let dSinLon = 2.0 * cos(lonc + 0.5 * dlon) * so;
  let cl = cos(lat);
  let off = vec3f(cl * dCosLon + cos(lonc) * dCosLat, cl * dSinLon + sin(lonc) * dCosLat, dSinLat);
  let uv = vec2f(g.x, 1.0 - g.y);
  let up = unitOf(lat, lon);
  let m = max(metresAt(uv), 0.0) * P.elev.z;
  let r = off + up * (m / R_M) - P.eyeRel.xyz;
  var clip = clipRel(r);
  clip.z = clip.z * (1.0 - P.look.y);
  var o: VO;
  o.pos = clip;
  o.uv = uv;
  o.gridUv = g;
  o.up = up;
  return o;
}

@fragment
fn fsDetail(i: VO) -> @location(0) vec4f {
  let base = textureSample(colorTex, smp, i.uv).rgb;
  // the relief: the height's slope east and north, in metres per metre
  let ts = 1.0 / vec2f(textureDimensions(heightTex, 0));
  let hE = metresAt(i.uv + vec2f(ts.x, 0.0));
  let hW = metresAt(i.uv - vec2f(ts.x, 0.0));
  let hN = metresAt(i.uv - vec2f(0.0, ts.y));
  let hS = metresAt(i.uv + vec2f(0.0, ts.y));
  let wideM = max(P.box.w * cos(P.box.x) * R_M, 1.0);
  let tallM = max(P.box.z * R_M, 1.0);
  let sx = (hE - hW) / (2.0 * ts.x * wideM) * P.elev.z;
  let sy = (hN - hS) / (2.0 * ts.y * tallM) * P.elev.z;
  let up = normalize(i.up);
  let east = normalize(vec3f(-up.y, up.x, 0.0) + vec3f(1e-7, 0.0, 0.0));
  let north = cross(up, east);
  let nrm = normalize(up - east * sx - north * sy);
  let lh = normalize(up + north * 0.7 - east * 0.7);
  let hill = clamp(dot(nrm, lh) / dot(up, lh), 0.35, 1.6);
  let relief = mix(1.0, hill, 0.5 * P.elev.w);
  let col = shade(base * relief, up);
  let e = min(min(i.gridUv.x, 1.0 - i.gridUv.x), min(i.gridUv.y, 1.0 - i.gridUv.y));
  let a = P.look.x * smoothstep(0.0, EDGE, e);
  return vec4f(col * a, a);
}
`;

const MAX_SIZES = ['1024', '2048', '4096'];

export async function make(ctx, shared) {
  const { device, S } = ctx;
  const mod = device.createShaderModule({ label: 'world.detail.wgsl', code: DETAIL_WGSL });
  const bgl = device.createBindGroupLayout({
    label: 'world.detail.bgl',
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, texture: { sampleType: 'float' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, sampler: { type: 'filtering' } }
    ]
  });
  const pipe = await pipelineChecked(device, {
    label: 'world.detail',
    layout: device.createPipelineLayout({ label: 'world.detail.layout', bindGroupLayouts: [bgl] }),
    vertex: { module: mod, entryPoint: 'vsDetail' },
    fragment: {
      module: mod, entryPoint: 'fsDetail',
      targets: [{ format: shared.tgt.format, blend: {
        color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
      } }]
    },
    depthStencil: { format: shared.tgt.depthFormat, depthWriteEnabled: true, depthCompare: 'less-equal' },
    primitive: { topology: 'triangle-list' }
  });
  const sampler = device.createSampler({
    label: 'world.detail.sampler', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear',
    addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', maxAnisotropy: 8
  });
  const flat = solidTexture(device, 0, 0, 0, 255);
  let dead = false;

  // Every level of every place, its box read from its meta.json as soon as
  // the part starts (small files); its pictures only when wanted. Sorted
  // coarse to fine once the boxes are known.
  const levels = [];
  for (const place of PLACES) {
    if (!place.detail || !Array.isArray(place.levels)) continue;
    for (const name of place.levels) {
      levels.push({
        place: place.id, folder: place.detail, name, base: place.detail + '/' + name + '/',
        meta: null, box: null, sizeKm: 0, cx: 0, cy: 0, cz: 0, latc: 0, lonc: 0, dLat: 0, dLon: 0,
        uniBuf: null, uni: new Float32Array(16), tex: null, loading: false, failed: false, texW: 0,
        shown: 0, alpha: 0, arrivalFor: '', arrivalAlpha: 0
      });
    }
  }
  let order = [];
  function sortLevels() {
    order = levels.filter(l => l.box).sort((a, b) => b.sizeKm - a.sizeKm);
    shared.wake('world detail boxes');
  }
  for (const l of levels) {
    loadJson(shared.asset(l.base + 'meta.json')).then(meta => {
      const box = bboxOf(meta);
      if (!box || dead) return;
      l.meta = meta; l.box = box;
      l.sizeKm = boxSizeKm(box);
      const clat = (box[1] + box[3]) * 0.5 * D2R, clon = (box[0] + box[2]) * 0.5 * D2R;
      l.latc = clat; l.lonc = clon;
      l.dLat = (box[3] - box[1]) * D2R; l.dLon = (box[2] - box[0]) * D2R;
      l.cx = Math.cos(clat) * Math.cos(clon); l.cy = Math.cos(clat) * Math.sin(clon); l.cz = Math.sin(clat);
      l.uniBuf = device.createBuffer({ label: 'world.detail.' + l.base, size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const u = l.uni;
      u[0] = clat; u[1] = clon; u[2] = l.dLat; u[3] = l.dLon;
      u[8] = Number.isFinite(meta.elevMin) ? meta.elevMin : 0;
      u[9] = Number.isFinite(meta.elevMax) ? meta.elevMax : 0;
      u[10] = 1; u[11] = 0;
      u[14] = NGRID;
      sortLevels();
    });
  }

  const maxWidth = () => {
    const v = S.worldDetailMax;
    if (MAX_SIZES.indexOf(v) >= 0) return +v;
    return shared.isPhone ? 2048 : 4096;
  };
  function release(l) {
    const t = l.tex;
    l.tex = null; l.shown = 0; l.texW = 0;
    if (t) { t.color.texture.destroy(); if (t.height) t.height.texture.destroy(); }
  }
  function load(l, w) {
    l.loading = true;
    (async () => {
      const color = await loadTexture(device, shared.asset(l.base + 'color.jpg'), w);
      let height = null;
      try { height = await loadTexture(device, shared.asset(l.base + 'height.png'), w); } catch (e) { height = null; }
      return { color, height };
    })().then(t => {
      l.loading = false;
      if (dead) { t.color.texture.destroy(); if (t.height) t.height.texture.destroy(); return; }
      l.tex = t; l.texW = w; l.shown = 0;
      l.uni[11] = t.height ? 1 : 0;
      t.bind = device.createBindGroup({ label: 'world.detail.bind.' + l.base, layout: bgl, entries: [
        { binding: 0, resource: { buffer: shared.frameBuf } },
        { binding: 1, resource: { buffer: l.uniBuf } },
        { binding: 2, resource: t.color.view },
        { binding: 3, resource: (t.height || flat).view },
        { binding: 4, resource: sampler }
      ] });
      shared.wake('world detail ' + l.base);
    }, e => {
      l.loading = false; l.failed = true;
      console.info('[world] detail: ' + l.base + ' did not load (' + (e && e.message ? e.message : e) + ')');
    });
  }

  let fade = 0, any = false, moving = false;
  return {
    update(t, dt, f) {
      fade = f;
      any = false; moving = false;
      if (fade <= 0) return;
      const target = placeOf(S.worldPlace);
      const fr = shared.frame, E = fr.eye;
      const w = maxWidth();
      for (let i = 0; i < order.length; i++) {
        const l = order[i];
        const dx = E[0] - l.cx, dy = E[1] - l.cy, dz = E[2] - l.cz;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const facing = dx * l.cx + dy * l.cy + dz * l.cz > 0;
        const foot = footprintKm(dist * R_EARTH_KM);
        // will this level show when the flight lands?
        if (l.arrivalFor !== target.id) {
          l.arrivalFor = target.id;
          l.arrivalAlpha = l.place === target.id ? levelAlpha(footprintKm(arrivalDistKm(target, l.box)), l.sizeKm) : 0;
        }
        const want = l.arrivalAlpha > 0 || (facing && foot <= LOAD_K * l.sizeKm);
        if (l.tex && l.texW !== w) release(l);
        if (want && !l.tex && !l.loading && !l.failed) load(l, w);
        else if (!want && l.tex && foot > RELEASE_K * l.sizeKm) release(l);
        if (l.tex && l.shown < 1) { l.shown = Math.min(1, l.shown + dt / LOAD_FADE_S); moving = true; }
        l.alpha = l.tex && facing ? levelAlpha(foot, l.sizeKm) * l.shown * fade : 0;
        if (l.alpha <= 0.002) continue;
        any = true;
        const u = l.uni;
        // the eye from the centre's ground point, in double precision
        u[4] = dx; u[5] = dy; u[6] = dz; u[7] = 0;
        u[12] = l.alpha; u[13] = BIAS * (i + 1);
        device.queue.writeBuffer(l.uniBuf, 0, u);
      }
    },
    encode(pass) {
      if (fade <= 0 || !any) return;
      pass.setPipeline(pipe);
      for (let i = 0; i < order.length; i++) {
        const l = order[i];
        if (l.alpha <= 0.002 || !l.tex) continue;
        pass.setBindGroup(0, l.tex.bind);
        pass.draw(NGRID * NGRID * 6);
      }
    },
    busy() { return moving; },
    destroy() {
      dead = true;
      for (const l of levels) { release(l); if (l.uniBuf) l.uniBuf.destroy(); }
      flat.texture.destroy();
    }
  };
}

// Every shader here, assembled, for tools/world-data/wgsl-check.mjs.
export const WGSL = [DETAIL_WGSL];
