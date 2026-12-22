// Europa Clipper (Horizons id -159) geocentric positions across its Earth flyby of 2026-12-03, every 10 minutes, day before to day after.
// Usage: node tools/solar-data/fetch-clipper.mjs     Writes assets/world/solar/europa-clipper-flyby.json
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const params = { format: 'json', COMMAND: "'-159'", OBJ_DATA: "'NO'", MAKE_EPHEM: "'YES'", EPHEM_TYPE: "'VECTORS'", CENTER: "'500@399'",
  START_TIME: "'2026-12-02 00:00'", STOP_TIME: "'2026-12-05 00:00'", STEP_SIZE: "'10 m'", REF_PLANE: "'ECLIPTIC'", REF_SYSTEM: "'ICRF'",
  VEC_TABLE: "'2'", OUT_UNITS: "'KM-S'", CSV_FORMAT: "'YES'", TIME_TYPE: "'TDB'" };
const url = 'https://ssd.jpl.nasa.gov/api/horizons.api?' + new URLSearchParams(params).toString();
const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; data-fetch/1.0)' } });
if (!r.ok) throw new Error('HTTP ' + r.status);
const body = await r.json();
const txt = body.result;
const m = txt.match(/\$\$SOE([\s\S]*?)\$\$EOE/);
if (!m) { console.error(txt.slice(0, 1500)); process.exit(1); }
const rows = m[1].trim().split('\n').map((l) => { const f = l.split(',').map((s) => s.trim()); return { jdTDB: +f[0], date_tdb: f[1], x_km: +f[2], y_km: +f[3], z_km: +f[4], vx_kms: +f[5], vy_kms: +f[6], vz_kms: +f[7] }; });
let best = rows[0]; for (const w of rows) if (Math.hypot(w.x_km, w.y_km, w.z_km) < Math.hypot(best.x_km, best.y_km, best.z_km)) best = w;
const doc = { about: 'Europa Clipper geocentric state vectors (J2000 ecliptic, km and km/s) around its Earth gravity assist', step: '10 minutes', time_scale: 'TDB',
  horizons_endpoint: 'https://ssd.jpl.nasa.gov/api/horizons.api', query: decodeURIComponent(url).replace('&format=json', ''), columns: ['jdTDB', 'date_tdb', 'x_km', 'y_km', 'z_km', 'vx_kms', 'vy_kms', 'vz_kms'],
  closest_row: { ...best, distance_km: Math.round(Math.hypot(best.x_km, best.y_km, best.z_km)), altitude_km_above_6378_137: Math.round(Math.hypot(best.x_km, best.y_km, best.z_km) - 6378.137) },
  rows: rows.map((w) => [w.jdTDB, w.date_tdb, w.x_km, w.y_km, w.z_km, w.vx_kms, w.vy_kms, w.vz_kms]) };
writeFileSync(join(here, '../../assets/world/solar/europa-clipper-flyby.json'), JSON.stringify(doc) + '\n');
console.log(rows.length, 'rows; closest', doc.closest_row.date_tdb, doc.closest_row.distance_km, 'km');
