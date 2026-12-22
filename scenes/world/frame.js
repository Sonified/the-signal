// The World scene's view, shared by every drawing part: the camera from
// flight.js turned into vectors and a projection, held in one uniform
// buffer (FRAME_FLOATS floats) that each part binds at group 0, binding 0,
// and the same projection in JS for screen.js.
//
// Units: Earth radii, in an Earth-fixed frame with z through the north pole
// and x through latitude 0, longitude 0. The camera looks at its point (the
// flight's lat, lon) from altKm away; with tilt 0 straight down, north at
// the top and east to the right, the point at the centre of the visible
// field (the drawer's width, S.edgeInset, left out), as the app's open focus
// asks. The field of view is the same angle across the visible field's
// shorter side on every screen (flight.js FOV_HALF_DEG), so a phone held
// upright sees the same globe across its width that a laptop sees across
// its height.
//
// The light: 'front' comes from the viewer, so whatever the camera looks at
// is lit, darkening evenly toward the limb; 'sun' is the real Sun at the
// scene's date (worldDateMs, latched, so every screen agrees; a simple solar
// position, good to a fraction of a degree), with a soft terminator.
//
// Allocation per frame: none.
import { FOV_HALF_DEG } from './flight.js';
import { R_EARTH_KM } from './places.js';
import { eclToEarthFixed } from './orbits.js';

export const FRAME_FLOATS = 32;
export const FRAME_BYTES = FRAME_FLOATS * 4;
const D2R = Math.PI / 180;

// The WGSL every part prepends. The part declares its own bindings from
// binding 1 on.
export const FRAME_WGSL = /* wgsl */`
struct Frame {
  eye: vec4f,    // camera position, and its height above the surface (radii)
  right: vec4f,  // screen right, and the tangent of one device pixel
  up: vec4f,     // screen up, and the field's centre x (device px)
  fwd: vec4f,    // view direction, and the field's centre y (device px)
  view: vec4f,   // target width, height (px), near, far (radii)
  light: vec4f,  // towards the light, and its mode (0 front, 1 sun)
  focus: vec4f,  // the point at the centre, and the camera's distance from it
  misc: vec4f,   // seconds (wrapped), dpr, unused x2
};
@group(0) @binding(0) var<uniform> F: Frame;

const PI = 3.14159265358979;

// The ray through a pixel of the target, unit length.
fn rayDir(p: vec2f) -> vec3f {
  let k = F.right.w;
  return normalize(F.fwd.xyz + F.right.xyz * ((p.x - F.up.w) * k) - F.up.xyz * ((p.y - F.fwd.w) * k));
}

// Distance along the unit ray d from the eye to the sphere of radius
// 1 + lift (radii), the near side; negative when it misses. No branches, so
// derivatives taken after it stay in uniform control flow.
fn hitSphere(d: vec3f, lift: f32) -> f32 {
  let o = F.eye.xyz;
  let b = dot(o, d);
  let h = F.eye.w;
  let c = (h - lift) * (2.0 + h + lift);
  let disc = b * b - c;
  let t = c / max(-b + sqrt(max(disc, 0.0)), 1e-12);
  return select(-1.0, t, disc >= 0.0 && b < 0.0 && c > 0.0);
}

// The depth buffer's value for a point (0 at near, 1 at far).
fn depthOf(P: vec3f) -> f32 {
  let z = dot(P - F.eye.xyz, F.fwd.xyz);
  let n = F.view.z;
  let f = F.view.w;
  return clamp(f * (z - n) / (max(z, 1e-9) * (f - n)), 0.0, 1.0);
}

// A point to clip space.
fn clipOf(P: vec3f) -> vec4f {
  return clipRel(P - F.eye.xyz);
}
// The same from the point's offset from the eye, for a part that works out
// that offset itself without passing through the Earth's centre (detail.js):
// two numbers near 1 subtracted in f32 lose about a metre, which shows as
// jitter when the camera is a few km up.
fn clipRel(r: vec3f) -> vec4f {
  let x = dot(r, F.right.xyz);
  let y = dot(r, F.up.xyz);
  let z = max(dot(r, F.fwd.xyz), 1e-9);
  let k = F.right.w;
  let px = F.up.w + x / (z * k);
  let py = F.fwd.w - y / (z * k);
  let n = F.view.z;
  let f = F.view.w;
  return vec4f((px / F.view.x * 2.0 - 1.0) * z, (1.0 - py / F.view.y * 2.0) * z, f * (z - n) / (f - n), z);
}

// An offset from the eye (any unit) to clip space with no depth (0.5),
// linear in the offset, so a line reaching behind the camera is clipped
// cleanly: for what solar.js and mms.js draw at any distance, sorted far to
// near rather than depth tested.
fn clipFar(r: vec3f) -> vec4f {
  let x = dot(r, F.right.xyz);
  let y = dot(r, F.up.xyz);
  let z = dot(r, F.fwd.xyz);
  let k = F.right.w;
  let ax = 2.0 * F.up.w / F.view.x - 1.0;
  let ay = 1.0 - 2.0 * F.fwd.w / F.view.y;
  return vec4f(ax * z + 2.0 * x / (k * F.view.x), ay * z + 2.0 * y / (k * F.view.y), 0.5 * z, z);
}

// Latitude and longitude (radians) of a unit vector.
fn latLonOf(n: vec3f) -> vec2f {
  return vec2f(asin(clamp(n.z, -1.0, 1.0)), atan2(n.y, n.x));
}
fn unitOf(lat: f32, lon: f32) -> vec3f {
  return vec3f(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat));
}

// The one lighting every part shares, so a patch matches the globe under it.
fn shade(base: vec3f, n: vec3f) -> vec3f {
  let ndl = dot(n, F.light.xyz);
  let front = base * (0.35 + 0.70 * smoothstep(-0.05, 0.65, ndl));
  let day = smoothstep(-0.10, 0.22, ndl);
  let night = base * 0.05 + vec3f(0.006, 0.010, 0.022);
  let sun = mix(night, base * (0.30 + 0.80 * max(ndl, 0.0)), day);
  return select(front, sun, F.light.w > 0.5);
}
`;

// The view's numbers on the JS side, and the uniform they fill.
export function makeFrame() {
  return {
    data: new Float32Array(FRAME_FLOATS),
    eye: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, -1],
    h: 1, k: 1, cx: 0, cy: 0, pw: 1, ph: 1, near: 0.1, far: 10,
    focus: [0, 0, 1], viewR: 1, light: [0, 0, 1], short: 1, dpr: 1,
    // the eye in km (for the parts that draw off the Earth, relative to the
    // eye in double precision), its distance from the Earth's centre in
    // radii, and the Earth's radius on screen in device pixels
    eyeKm: new Float64Array(3), dist: 1, earthPx: 1
  };
}

function setUnit(a, latDeg, lonDeg) {
  const la = latDeg * D2R, lo = lonDeg * D2R;
  a[0] = Math.cos(la) * Math.cos(lo); a[1] = Math.cos(la) * Math.sin(lo); a[2] = Math.sin(la);
  return a;
}

// Where the Sun is overhead at ms (Unix epoch), into a (unit vector).
export function sunDir(ms, a) {
  const n = (ms - 946728000000) / 86400000;          // days since J2000
  const L = (280.460 + 0.9856474 * n) * D2R;
  const g = (357.528 + 0.9856003 * n) * D2R;
  const lam = L + (1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * D2R;
  const eps = (23.439 - 0.0000004 * n) * D2R;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  const gmst = (280.46061837 + 360.98564736629 * n) * D2R;
  const lon = ra - gmst;
  a[0] = Math.cos(dec) * Math.cos(lon); a[1] = Math.cos(dec) * Math.sin(lon); a[2] = Math.sin(dec);
  return a;
}

const N = [0, 0, 0], V = [0, 0, 0], EN = [0, 0, 0];
// Fills fr (and its uniform) from a camera. field: the visible field in
// css px (inset, width, height), dpr, and the target's pixel size. dateMs:
// the scene's date, for the Sun's light and the ecliptic's north.
export function fillFrame(fr, cam, pw, ph, dpr, inset, visW, cssH, lightSun, now, dateMs) {
  const la = cam.lat * D2R, lo = cam.lon * D2R;
  const sla = Math.sin(la), cla = Math.cos(la), slo = Math.sin(lo), clo = Math.cos(lo);
  setUnit(N, cam.lat, cam.lon);
  let nx, ny, nz, ex, ey, ez;
  const vLat = cam.vLat === undefined ? cam.lat : cam.vLat, vLon = cam.vLon === undefined ? cam.lon : cam.vLon;
  if (!(cam.up > 0) && vLat === cam.lat && vLon === cam.lon) {
    // On the Earth, looking straight down: north and east at the point, as
    // they always were (the close places' precision rests on this path)
    nx = -sla * clo; ny = -sla * slo; nz = cla;
    ex = -slo; ey = clo; ez = 0;
    V[0] = N[0]; V[1] = N[1]; V[2] = N[2];
  } else {
    // Seen from elsewhere: north is the Earth's, the ecliptic's, or a blend
    // (cam.up), laid flat across the view
    setUnit(V, vLat, vLon);
    eclToEarthFixed(0, 0, 1, Number.isFinite(dateMs) ? dateMs : now, EN);
    const w = cam.up > 1 ? 1 : cam.up > 0 ? cam.up : 0;
    let qx = EN[0] * w, qy = EN[1] * w, qz = (1 - w) + EN[2] * w;
    const qv = qx * V[0] + qy * V[1] + qz * V[2];
    qx -= V[0] * qv; qy -= V[1] * qv; qz -= V[2] * qv;
    let qn = Math.sqrt(qx * qx + qy * qy + qz * qz);
    if (qn < 1e-9) { qx = 1 - V[0] * V[0]; qy = -V[0] * V[1]; qz = -V[0] * V[2]; qn = Math.sqrt(qx * qx + qy * qy + qz * qz) || 1; }
    nx = qx / qn; ny = qy / qn; nz = qz / qn;
    // east: north across the way back to the eye
    ex = ny * V[2] - nz * V[1]; ey = nz * V[0] - nx * V[2]; ez = nx * V[1] - ny * V[0];
  }
  const hd = (cam.heading || 0) * D2R, ch = Math.cos(hd), sh = Math.sin(hd);
  const ux = nx * ch + ex * sh, uy = ny * ch + ey * sh, uz = nz * ch + ez * sh;
  const rx = ex * ch - nx * sh, ry = ey * ch - ny * sh, rz = ez * ch - nz * sh;
  const tl = (cam.tilt || 0) * D2R, ct = Math.cos(tl), st = Math.sin(tl);
  const rf = cam.rKm / R_EARTH_KM, v = cam.altKm / R_EARTH_KM;
  // from the point back to the eye: up from the ground, leaning back
  const bx = V[0] * ct - ux * st, by = V[1] * ct - uy * st, bz = V[2] * ct - uz * st;
  const F = fr.focus;
  F[0] = N[0] * rf; F[1] = N[1] * rf; F[2] = N[2] * rf;
  const E = fr.eye;
  E[0] = F[0] + bx * v; E[1] = F[1] + by * v; E[2] = F[2] + bz * v;
  fr.fwd[0] = -bx; fr.fwd[1] = -by; fr.fwd[2] = -bz;
  fr.up[0] = ux * ct + V[0] * st; fr.up[1] = uy * ct + V[1] * st; fr.up[2] = uz * ct + V[2] * st;
  fr.right[0] = rx; fr.right[1] = ry; fr.right[2] = rz;
  // the eye's height above the surface, without the cancellation of |E| - 1
  // when it is close: for a surface point and tilt 0 this is v exactly
  const d2 = E[0] * E[0] + E[1] * E[1] + E[2] * E[2];
  const dist = Math.sqrt(d2);
  fr.h = (d2 - 1) / (dist + 1);
  fr.viewR = v;
  fr.pw = pw; fr.ph = ph; fr.dpr = dpr;
  fr.short = Math.max(1, Math.min(visW, cssH) * dpr);
  fr.k = Math.tan(FOV_HALF_DEG * D2R) / (fr.short * 0.5);
  fr.cx = (inset + visW * 0.5) * dpr;
  fr.cy = cssH * 0.5 * dpr;
  fr.near = Math.max(1e-6, 0.4 * Math.max(fr.h, 1e-6));
  fr.far = Math.sqrt(Math.max(d2 - 1, 0)) + 0.25;
  if (fr.far <= fr.near * 2) fr.far = fr.near * 2 + 0.25;
  fr.eyeKm[0] = E[0] * R_EARTH_KM; fr.eyeKm[1] = E[1] * R_EARTH_KM; fr.eyeKm[2] = E[2] * R_EARTH_KM;
  fr.dist = dist;
  fr.earthPx = Math.asin(Math.min(1, 1 / dist)) / fr.k;
  if (lightSun) sunDir(Number.isFinite(dateMs) ? dateMs : now, fr.light);
  else { fr.light[0] = E[0] / dist; fr.light[1] = E[1] / dist; fr.light[2] = E[2] / dist; }
  const u = fr.data;
  u[0] = E[0]; u[1] = E[1]; u[2] = E[2]; u[3] = fr.h;
  u[4] = rx; u[5] = ry; u[6] = rz; u[7] = fr.k;
  u[8] = fr.up[0]; u[9] = fr.up[1]; u[10] = fr.up[2]; u[11] = fr.cx;
  u[12] = fr.fwd[0]; u[13] = fr.fwd[1]; u[14] = fr.fwd[2]; u[15] = fr.cy;
  u[16] = pw; u[17] = ph; u[18] = fr.near; u[19] = fr.far;
  u[20] = fr.light[0]; u[21] = fr.light[1]; u[22] = fr.light[2]; u[23] = lightSun ? 1 : 0;
  u[24] = F[0]; u[25] = F[1]; u[26] = F[2]; u[27] = v;
  u[28] = (now % 100000) / 1000; u[29] = dpr; u[30] = 0; u[31] = 0;
  return fr;
}

// A point (radii) to the target's device pixels: out.x, out.y, out.z (its
// distance along the view), out.front (in front of the camera, and for a
// point on the surface, on the side facing it).
export function projectPoint(fr, px, py, pz, out) {
  const E = fr.eye;
  const rx = px - E[0], ry = py - E[1], rz = pz - E[2];
  const x = rx * fr.right[0] + ry * fr.right[1] + rz * fr.right[2];
  const y = rx * fr.up[0] + ry * fr.up[1] + rz * fr.up[2];
  const z = rx * fr.fwd[0] + ry * fr.fwd[1] + rz * fr.fwd[2];
  out.z = z;
  // facing: the surface normal there against the way back to the eye
  const facing = -(px * rx + py * ry + pz * rz) > 0;
  out.front = z > 1e-9 && facing;
  const zz = z > 1e-9 ? z : 1e-9;
  out.x = fr.cx + x / (zz * fr.k);
  out.y = fr.cy - y / (zz * fr.k);
  return out;
}
