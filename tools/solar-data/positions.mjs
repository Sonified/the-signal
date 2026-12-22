// Heliocentric position of each planet (J2000 ecliptic frame, AU) from the JPL Table 1 elements in
// assets/world/solar/bodies.json.   Usage:  node tools/solar-data/positions.mjs [YYYY-MM-DD[THH:MM[:SS]]] [--json]
// The date is read as UTC and moved to TDB by adding 69.184 s (TT-UTC 69.184 s since 2017; TDB-TT is < 2 ms).
// Valid 1800 to 2050 only (that is the Table 1 range). The Moon is drawn as a circle around Earth: approximate.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const bodies = JSON.parse(readFileSync(join(here, '../../assets/world/solar/bodies.json'), 'utf8')).bodies;

// The math lives in scenes/world/orbits.js, the one copy the World scene
// draws with too; this file keeps its command line and its exports.
import { jdTDBFromMs, planetXYZ as planetXYZOf, allPositions as allPositionsOf } from '../../scenes/world/orbits.js';

export function jdTDBFromDate(d) { return jdTDBFromMs(d.getTime()); }

export const planetXYZ = (b, jdTDB) => planetXYZOf(b, jdTDB);

// All bodies; the Moon is Earth plus a circular orbit of mean distance, period and inclination (ascending node unknown here: 0).
export function allPositions(jdTDB) { return allPositionsOf(bodies, jdTDB); }

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const ds = args.find((a) => !a.startsWith('--')) || new Date().toISOString();
  const date = new Date(/Z|[+-]\d\d:?\d\d$/.test(ds) ? ds : (ds.length === 10 ? ds + 'T00:00:00Z' : ds + 'Z'));
  if (Number.isNaN(date.getTime())) { console.error('bad date'); process.exit(1); }
  const jd = jdTDBFromDate(date);
  const pos = allPositions(jd);
  if (asJson) console.log(JSON.stringify({ date: date.toISOString(), jdTDB: jd, frame: 'heliocentric, J2000 ecliptic, AU', positions: pos }, null, 2));
  else {
    console.log(`${date.toISOString()}  JDTDB ${jd.toFixed(6)}  heliocentric J2000 ecliptic, AU`);
    for (const [id, p] of Object.entries(pos)) console.log(id.padEnd(8), p.map((v) => v.toFixed(6).padStart(12)).join(' '), '  r=' + Math.hypot(...p).toFixed(6));
  }
}
