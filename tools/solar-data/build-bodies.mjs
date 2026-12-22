// Builds assets/world/solar/bodies.json.
// Elements are PARSED from the cached JPL page (Table 1), not retyped, so they are exact.
// Physical values are the NASA GSFC Planetary Fact Sheet numbers (listed below, with the page they came from).
// Run fetch.sh first (it fills cache/).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '../../assets/world/solar/bodies.json');
mkdirSync(dirname(out), { recursive: true });

const html = readFileSync(join(here, 'cache/approx_pos.html'), 'utf8');
const t1 = html.split('Table 1')[1].split('Table 2a')[0];
const pre = t1.match(/<pre>([\s\S]*?)<\/pre>/)[1].split('\n').map((l) => l.trim()).filter(Boolean);
const rows = {};
for (let i = 0; i < pre.length; i++) {
  const m = pre[i].match(/^(Mercury|Venus|EM Bary|Mars|Jupiter|Saturn|Uranus|Neptune)\s+(.*)$/);
  if (!m) continue;
  const v0 = m[2].trim().split(/\s+/).map(Number);
  if (v0.length !== 6 || v0.some(Number.isNaN)) continue; // the footnote line "EM Bary = ..." also matches
  const v1 = pre[i + 1].trim().split(/\s+/).map(Number);
  if (v1.length !== 6) throw new Error('bad row ' + pre[i]);
  rows[m[1]] = [v0, v1];
}
if (Object.keys(rows).length !== 8) throw new Error('expected 8 rows, got ' + Object.keys(rows));

// radius_km = volumetric mean radius; tilt_deg = obliquity to orbit; rot_hours = sidereal rotation (negative = retrograde)
// All from https://nssdc.gsfc.nasa.gov/planetary/factsheet/<name>fact.html (read 2026-12-11).
const phys = {
  mercury: { radius_km: 2439.7, tilt_deg: 0.034, rot_hours: 1407.6 },
  venus:   { radius_km: 6051.8, tilt_deg: 177.36, rot_hours: -5832.6 },
  earth:   { radius_km: 6371.0, tilt_deg: 23.44, rot_hours: 23.9345 },
  moon:    { radius_km: 1737.4, tilt_deg: 6.68, rot_hours: 655.72 },
  mars:    { radius_km: 3389.5, tilt_deg: 25.19, rot_hours: 24.6229 },
  jupiter: { radius_km: 69911, tilt_deg: 3.13, rot_hours: 9.925 },
  saturn:  { radius_km: 58232, tilt_deg: 26.73, rot_hours: 10.656 },
  uranus:  { radius_km: 25362, tilt_deg: 97.77, rot_hours: -17.24 },
  neptune: { radius_km: 24622, tilt_deg: 28.32, rot_hours: 16.11 },
};
const planets = [['mercury', 'Mercury', 'Mercury'], ['venus', 'Venus', 'Venus'], ['earth', 'Earth', 'EM Bary'], ['mars', 'Mars', 'Mars'],
  ['jupiter', 'Jupiter', 'Jupiter'], ['saturn', 'Saturn', 'Saturn'], ['uranus', 'Uranus', 'Uranus'], ['neptune', 'Neptune', 'Neptune']];
const URL1 = 'https://ssd.jpl.nasa.gov/planets/approx_pos.html';
const bodies = [];
for (const [id, name, key] of planets) {
  const [v, r] = rows[key];
  bodies.push({
    id, name, parent: 'sun',
    a_au: v[0], e: v[1], i_deg: v[2], L_deg: v[3], longPeri_deg: v[4], longNode_deg: v[5],
    a_au_per_cy: r[0], e_per_cy: r[1], i_deg_per_cy: r[2], L_deg_per_cy: r[3], longPeri_deg_per_cy: r[4], longNode_deg_per_cy: r[5],
    epoch: 'J2000.0 (JD 2451545.0 TDB); T = centuries past epoch',
    radius_km: phys[id].radius_km, tilt_deg: phys[id].tilt_deg, rot_hours: phys[id].rot_hours,
    texture: id === 'earth' ? null : id + '.jpg',
    source: id === 'earth'
      ? 'Elements are JPL Table 1 row "EM Bary" (Earth-Moon barycentre), the only Earth row JPL gives; Earth itself is ~4,700 km (0.00003 AU) from it. ' + URL1
      : URL1 + ' Table 1; physical values: NASA GSFC Planetary Fact Sheet https://nssdc.gsfc.nasa.gov/planetary/factsheet/' + id + 'fact.html',
    ...(id === 'saturn' ? {
      rings: { inner_km: 74658, outer_km: 136775, texture: 'saturn-ring.png', texture_note: '2048 x 16 RGBA strip; column 0 = inner_km, last column = outer_km, linear in radius; alpha = how much of the light the ring blocks (read from the lit ansa of a Cassini natural-colour portrait)', inner_name: 'C ring inner edge', outer_name: 'A ring outer edge', source: 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html (C inner 74,658 km; A outer 136,775 km; B ring 91,975 to 117,507 km; Cassini division between)' },
    } : {}),
  });
}
bodies.splice(3, 0, {
  id: 'moon', name: 'Moon', parent: 'earth', approximate: true,
  a_km: 384400, a_au: 384400 / 149597870.7, period_days: 27.3217, e: 0.0549, i_deg: 5.145, i_reference: 'to the ecliptic',
  epoch: null,
  radius_km: phys.moon.radius_km, tilt_deg: phys.moon.tilt_deg, rot_hours: phys.moon.rot_hours,
  texture: 'moon.jpg',
  source: 'APPROXIMATE (mean circular-ish orbit only, no precession or rates). NASA GSFC Moon Fact Sheet https://nssdc.gsfc.nasa.gov/planetary/factsheet/moonfact.html',
});
const doc = {
  _about: 'Heliocentric Keplerian elements of the planets in the mean ecliptic and equinox of J2000. See tools/solar-data/positions.mjs for how to use them.',
  elements_source: { url: URL1, table: 'Table 1', validity: '1800 AD to 2050 AD', authors: 'E.M. Standish and J.G. Williams (1992), published by JPL Solar System Dynamics', notes: 'No b, c, s, f terms are needed for Table 1. Elements are not valid outside the interval. The e columns are dimensionless though the page heads them "rad".' },
  units: { a: 'au', e: 'dimensionless', angles: 'degrees', rates: 'per Julian century (36525 days) of TDB past J2000' },
  physical_source: 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/ (volumetric mean radius; obliquity to orbit; sidereal rotation, negative = retrograde)',
  bodies,
};
writeFileSync(out, JSON.stringify(doc, null, 2) + '\n');
console.log('wrote', out, bodies.length, 'bodies');
