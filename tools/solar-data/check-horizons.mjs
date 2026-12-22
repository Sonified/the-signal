// Compares positions.mjs with JPL Horizons for one date. One request per body, 1.5 s apart, generic User-Agent.
// Usage: node tools/solar-data/check-horizons.mjs [YYYY-MM-DD]   (default 2026-12-15, 00:00 UTC)
// Writes assets/world/solar/position-check.json and prints a table. Raw replies are cached in cache/horizons/.
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allPositions, jdTDBFromDate } from './positions.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const ds = process.argv[2] || '2026-12-15';
const jd = jdTDBFromDate(new Date(ds + 'T00:00:00Z'));
mkdirSync(join(here, 'cache/horizons'), { recursive: true });
const targets = [ // [our id, Horizons COMMAND, label]
  ['mercury', '199', 'Mercury (199)'], ['venus', '299', 'Venus (299)'],
  ['earth', '3', 'Earth-Moon barycentre (3): what the JPL elements describe'], ['earth_399', '399', 'Earth centre (399)'],
  ['mars', '499', 'Mars (499)'], ['jupiter', '599', 'Jupiter (599)'], ['saturn', '699', 'Saturn (699)'],
  ['uranus', '799', 'Uranus (799)'], ['neptune', '899', 'Neptune (899)'], ['moon', '301', 'Moon (301), heliocentric'],
];
const mine = allPositions(jd);
mine.earth_399 = mine.earth;
const queries = [], rows = [];
for (const [id, cmd, label] of targets) {
  const params = { format: 'json', COMMAND: `'${cmd}'`, OBJ_DATA: "'NO'", MAKE_EPHEM: "'YES'", EPHEM_TYPE: "'VECTORS'", CENTER: "'@sun'",
    REF_PLANE: "'ECLIPTIC'", REF_SYSTEM: "'ICRF'", VEC_TABLE: "'1'", OUT_UNITS: "'AU-D'", CSV_FORMAT: "'YES'",
    TLIST_TYPE: "'JD'", TIME_TYPE: "'TDB'", TLIST: `'${jd.toFixed(6)}'` };
  const url = 'https://ssd.jpl.nasa.gov/api/horizons.api?' + new URLSearchParams(params).toString();
  const cache = join(here, `cache/horizons/${id}-${ds}.json`);
  let body;
  if (existsSync(cache)) body = JSON.parse(readFileSync(cache, 'utf8'));
  else {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; data-fetch/1.0)' } });
    if (!r.ok) throw new Error(`${id}: HTTP ${r.status}`);
    body = await r.json(); writeFileSync(cache, JSON.stringify(body));
    await new Promise((s) => setTimeout(s, 1500));
  }
  const m = body.result.match(/\$\$SOE\s*([^\n]+)/);
  if (!m) throw new Error(id + ': no data\n' + body.result.slice(0, 500));
  const f = m[1].split(',').map((s) => s.trim());
  const h = [Number(f[2]), Number(f[3]), Number(f[4])];
  const p = id === 'earth_399' ? mine.earth : mine[id];
  const err = Math.hypot(p[0] - h[0], p[1] - h[1], p[2] - h[2]);
  queries.push(decodeURIComponent(url).replace(/&format=json/, ''));
  rows.push({ id, target: label, ours_au: p.map((v) => +v.toFixed(6)), horizons_au: h.map((v) => +v.toFixed(6)), error_au: +err.toFixed(6), error_km: Math.round(err * 149597870.7), error_vs_distance_pct: +(100 * err / Math.hypot(...h)).toFixed(4) });
}
const doc = { date_utc: ds + 'T00:00:00Z', jdTDB: jd, frame: 'heliocentric (CENTER=@sun), J2000 ecliptic, AU', horizons_endpoint: 'https://ssd.jpl.nasa.gov/api/horizons.api', query_template: queries[0], queries, rows };
writeFileSync(join(here, '../../assets/world/solar/position-check.json'), JSON.stringify(doc, null, 2) + '\n');
for (const r of rows) console.log(r.id.padEnd(10), 'error', r.error_au.toFixed(6), 'AU', String(r.error_km).padStart(9), 'km', r.target);
