// Where the planets are: pure math, no GPU, no DOM, no files. The one copy
// of it: tools/solar-data/positions.mjs imports it too, and the check
// against JPL Horizons (assets/world/solar/position-check.json) was made
// with these very functions.
//
// planetXYZ and allPositions take the JPL "Approximate Positions of the
// Planets" Table 1 elements (valid 1800 to 2050) and give heliocentric
// positions in the J2000 ecliptic frame, in AU. The Moon is a circle of
// mean radius round the Earth: approximate.
//
// The World scene works in an Earth-fixed frame centred on the Earth (z
// through the north pole, x through 0 N 0 E; scenes/world/frame.js), so
// the globe and its close-up places keep their precision. eclToEarthFixed
// turns an ecliptic vector into that frame at a moment: the ecliptic tilted
// to the equator by the obliquity, then turned by the Greenwich sidereal
// angle (precession since J2000, about a third of a degree, left out).
// bodyKm gives a body's centre in that frame, in km, for a date.
//
// Allocation: the *Into functions write into what they are handed.

const D = Math.PI / 180;
export const AU_KM = 149597870.7;
export const OBLIQUITY_DEG = 23.43928;

// A Unix ms (UTC) to the TDB Julian date (TT - UTC = 69.184 s since 2017).
export const jdTDBFromMs = ms => ms / 86400000 + 2440587.5 + 69.184 / 86400;

// The JPL page's method: E0 = M + e* sin M, then Newton steps to 1e-6 deg.
export function solveKepler(Mdeg, e) {
  const es = e / D;
  let E = Mdeg + es * Math.sin(Mdeg * D);
  for (let n = 0; n < 50; n++) {
    const dM = Mdeg - (E - es * Math.sin(E * D));
    const dE = dM / (1 - e * Math.cos(E * D));
    E += dE;
    if (Math.abs(dE) <= 1e-6) break;
  }
  return E;
}

// A planet's heliocentric J2000 ecliptic position, AU, into out.
export function planetXYZInto(b, jdTDB, out) {
  const T = (jdTDB - 2451545.0) / 36525;
  const a = b.a_au + b.a_au_per_cy * T;
  const e = b.e + b.e_per_cy * T;
  const I = (b.i_deg + b.i_deg_per_cy * T) * D;
  const L = b.L_deg + b.L_deg_per_cy * T;
  const wBar = b.longPeri_deg + b.longPeri_deg_per_cy * T;
  const Om = (b.longNode_deg + b.longNode_deg_per_cy * T) * D;
  const w = wBar * D - Om;
  let M = (L - wBar) % 360;   // Table 1 needs no b, c, s, f terms
  if (M > 180) M -= 360; if (M < -180) M += 360;
  const E = solveKepler(M, e) * D;
  const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(Om), sO = Math.sin(Om), cI = Math.cos(I), sI = Math.sin(I);
  out[0] = (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp;
  out[1] = (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp;
  out[2] = (sw * sI) * xp + (cw * sI) * yp;
  return out;
}
export const planetXYZ = (b, jdTDB) => planetXYZInto(b, jdTDB, [0, 0, 0]);

// The Moon about the Earth, ecliptic AU (a circle of mean distance, period
// and inclination; ascending node unknown here: 0), into out.
export function moonOffsetInto(m, jdTDB, out) {
  const ang = 2 * Math.PI * (((jdTDB - 2451545.0) / m.period_days) % 1), inc = m.i_deg * D;
  out[0] = m.a_au * Math.cos(ang); out[1] = m.a_au * Math.sin(ang) * Math.cos(inc); out[2] = m.a_au * Math.sin(ang) * Math.sin(inc);
  return out;
}

// Every body, heliocentric ecliptic AU: { id: [x, y, z] }.
export function allPositions(bodies, jdTDB) {
  const out = {};
  for (const b of bodies) if (b.parent === 'sun') out[b.id] = planetXYZ(b, jdTDB);
  const m = bodies.find(x => x.id === 'moon');
  if (m && out.earth) {
    const o = moonOffsetInto(m, jdTDB, [0, 0, 0]);
    out.moon = [out.earth[0] + o[0], out.earth[1] + o[1], out.earth[2] + o[2]];
  }
  return out;
}

// The Greenwich mean sidereal angle at a Unix ms, radians.
export function gmstRad(ms) {
  const d = (ms - 946728000000) / 86400000;
  return ((280.46061837 + 360.98564736629 * d) % 360) * D;
}
// An ecliptic J2000 vector into the Earth-fixed frame at ms, into out.
export function eclToEarthFixed(x, y, z, ms, out) {
  const ce = Math.cos(OBLIQUITY_DEG * D), se = Math.sin(OBLIQUITY_DEG * D);
  const xe = x, ye = y * ce - z * se, ze = y * se + z * ce;   // equatorial
  return eqToEarthFixed(xe, ye, ze, ms, out);
}
// An equatorial J2000 vector into the Earth-fixed frame at ms, into out.
export function eqToEarthFixed(x, y, z, ms, out) {
  const t = gmstRad(ms), c = Math.cos(t), s = Math.sin(t);
  out[0] = x * c + y * s; out[1] = -x * s + y * c; out[2] = z;
  return out;
}
// A pole given as right ascension and declination (J2000, degrees) as an
// Earth-fixed unit vector at ms, into out.
export function poleEarthFixed(raDeg, decDeg, ms, out) {
  const ra = raDeg * D, de = decDeg * D;
  return eqToEarthFixed(Math.cos(de) * Math.cos(ra), Math.cos(de) * Math.sin(ra), Math.sin(de), ms, out);
}

// ---------- bodies in the scene's frame ----------
const P = [0, 0, 0], Q = [0, 0, 0];
// A body's centre (or the Sun's, id 'sun'), Earth-fixed, km from the
// Earth's centre, at ms, into out. bodies: the list (scenes/world/bodies.js).
export function bodyKm(bodies, id, ms, out) {
  const jd = jdTDBFromMs(ms);
  const earth = bodies.find(b => b.id === 'earth');
  planetXYZInto(earth, jd, Q);
  if (id === 'earth') { out[0] = 0; out[1] = 0; out[2] = 0; return out; }
  if (id === 'sun') { P[0] = -Q[0]; P[1] = -Q[1]; P[2] = -Q[2]; }
  else {
    const b = bodies.find(x => x.id === id);
    if (!b) { out[0] = NaN; out[1] = NaN; out[2] = NaN; return out; }
    if (b.parent === 'earth') moonOffsetInto(b, jd, P);
    else { planetXYZInto(b, jd, P); P[0] -= Q[0]; P[1] -= Q[1]; P[2] -= Q[2]; }
  }
  eclToEarthFixed(P[0] * AU_KM, P[1] * AU_KM, P[2] * AU_KM, ms, out);
  return out;
}

// ---------- the MMS formation (assets/world/solar/mms.json) ----------
// No ephemeris was found for the formation, so this is a representative
// place, said so wherever it shows: the Phase 1 dayside orbit (perigee
// 1.2, apogee 12 Earth radii, inclined 28.5 degrees), with its apogee on
// the dayside, turned toward the Sun at the date, and the four spacecraft
// at apogee, where the science is done. Earth-fixed km, into out.
const S3 = [0, 0, 0];
export function mmsApogeeKm(mms, bodies, ms, out) {
  bodyKm(bodies, 'sun', ms, S3);
  // the Sun's direction flattened onto the equator: the line of apsides
  const h = Math.hypot(S3[0], S3[1]) || 1;
  const ax = S3[0] / h, ay = S3[1] / h;
  // the orbit tipped by its inclination about that line: apogee stays on it
  out[0] = ax * mms.apogee_km; out[1] = ay * mms.apogee_km; out[2] = 0;
  return out;
}
// The orbit's plane at ms: the apsides' unit vector (a) and the in-plane
// perpendicular (b), Earth-fixed, so a point at true anomaly nu is
// r(nu) * (cos(nu) a_perigee + sin(nu) b). Into a and b.
export function mmsPlane(mms, bodies, ms, a, b) {
  bodyKm(bodies, 'sun', ms, S3);
  const h = Math.hypot(S3[0], S3[1]) || 1;
  a[0] = S3[0] / h; a[1] = S3[1] / h; a[2] = 0;
  const inc = mms.inclination_deg * D;
  // perpendicular in the equator, then tipped up by the inclination
  const px = -a[1], py = a[0];
  b[0] = px * Math.cos(inc); b[1] = py * Math.cos(inc); b[2] = Math.sin(inc);
  return a;
}
// The four spacecraft about the formation's centre: regular tetrahedron
// vertices (unit edge, from mms.json) times the edge in km, in the orbit's
// own axes (a, b, and their normal), into out (12 numbers).
export function tetraKm(mms, edgeKm, a, b, out) {
  const nx = a[1] * b[2] - a[2] * b[1], ny = a[2] * b[0] - a[0] * b[2], nz = a[0] * b[1] - a[1] * b[0];
  for (let i = 0; i < 4; i++) {
    const v = mms.vertices[i];
    out[i * 3] = (v[0] * a[0] + v[1] * b[0] + v[2] * nx) * edgeKm;
    out[i * 3 + 1] = (v[0] * a[1] + v[1] * b[1] + v[2] * ny) * edgeKm;
    out[i * 3 + 2] = (v[0] * a[2] + v[1] * b[2] + v[2] * nz) * edgeKm;
  }
  return out;
}
