// Writes assets/world/solar/mms.json. Numbers come from the two NASA sources named inside it; the periods are computed here from them.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const RE = 6378.137, MU = 398600.4418;           // km, km^3/s^2
const period = (rpRe, raRe) => { const a = (rpRe + raRe) / 2 * RE; return 2 * Math.PI * Math.sqrt(a ** 3 / MU); };
const phase = (rpRe, raRe) => ({ perigee_re: rpRe, apogee_re: raRe, perigee_radius_km: Math.round(rpRe * RE), apogee_radius_km: Math.round(raRe * RE),
  period_hours_computed: +(period(rpRe, raRe) / 3600).toFixed(2), period_days_computed: +(period(rpRe, raRe) / 86400).toFixed(2), eccentricity_computed: +((raRe - rpRe) / (raRe + rpRe)).toFixed(3) });
const SPACEOPS = 'Williams, Palmer, Ottenstein, Santhosh (NASA Goddard), "Magnetospheric Multiscale Mission Formation Flight Dynamics Results: Tetrahedron and String of Pearls Formations", SpaceOps-2025 paper 250, https://ntrs.nasa.gov/citations/20250002439';
const s = 1 / (2 * Math.SQRT2);
const doc = {
  _about: 'MMS (Magnetospheric Multiscale): four identical spinning spacecraft flown as a tetrahedron near Earth. Distances in km, radii in Earth radii (Re = 6378.137 km). Values marked computed were derived here from the cited numbers.',
  launch: { date: '2015-03-12', vehicle: 'Atlas V 421', site: 'Kennedy Space Center', source: SPACEOPS + ' (Introduction)' },
  spacecraft: ['MMS1', 'MMS2', 'MMS3', 'MMS4'].map((id, i) => ({
    id, index: i + 1,
    tetrahedron_vertex_unit: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]][i].map((v) => +(v * s).toFixed(6)),
    note: 'Vertex of a regular tetrahedron of edge length 1 centred on the formation barycentre; multiply by the edge length in km. Which spacecraft sits at which vertex is arbitrary here.',
  })),
  formation: {
    shape: 'tetrahedron (regular near apogee; stretched along the orbit and squashed toward perigee, the "breathing" of the formation)',
    ideal_unit: 'edge length = mean sidelength of the six edges',
    history: [
      { when: '2015-07 to 2015-10 (commissioning into Phase 1a)', edge_km: [160, 64, 24, 10], note: 'first tetrahedron in 2015-07 about 100 miles (160 km) apart, then 40 miles (64 km), 15 miles (24 km), a little over 6 miles (10 km) by 2015-10-15', sources: ['https://www.nasa.gov/feature/goddard/nasas-mms-spacecraft-achieve-tightest-flying-formation-ever', SPACEOPS] },
      { when: '2016-09 (Phase 1)', edge_km: 10, note: 'a true 10 km formation; the earlier "10 km" ones averaged about 15 km and the "25 km" one about 30 km', source: SPACEOPS + ' (Figure 8 discussion)' },
      { when: 'late 2016 to early 2017 (Phase 1b)', edge_km: 7, note: 'smallest safe size in Phase 1; the science team would have liked 5 km', source: SPACEOPS + ' (section 3)' },
      { when: 'Phase 2b onward (magnetotail, from 2017-2018)', edge_km: [160, 30, 20], note: 'initialised at 160 km; pre-launch minimum 30 km; in flight the minimum safe size is 20 km, now the standard size for dayside passes', source: SPACEOPS },
    ],
    smallest_nasa_figure: { miles: 2.6, km: 4.2, note: 'Guinness World Record for smallest satellite formation, per NASA', source: 'https://science.nasa.gov/science-research/heliophysics/mms-mission-turns-10/' },
    over_the_mission: 'tetrahedra from about 5 to 100 miles (8 to 160 km) across, plus lines ("string of pearls") flown in the extended mission',
    source_range: 'https://science.nasa.gov/science-research/heliophysics/mms-mission-turns-10/',
  },
  orbit: {
    representative_phase: 'Phase 1 (dayside, 2015-09 to 2017) for the opening shot; Phase 2b (tail) is the long-lived one',
    launch_parking_orbit: { altitude_km: 240, inclination_deg: 28.5, source: SPACEOPS + ' (section 1.1)' },
    inclination_deg: 28.5,
    inclination_note: 'launch value; the orbit planes precess and the Sun and Moon pull the inclination around, so later values differ and were not found in the sources read',
    phase_1: { ...phase(1.2, 12), perigee_altitude_km_stated: 1276, region_of_interest: 'apogee arc beyond 9 Re, dayside magnetopause', eccentricity_stated: 0.818, source: SPACEOPS + ' (sections 1, 1.1, 2; eccentricity stated there)', note: 'perigee raised from 1.08 Re to 1.2 Re in the first weeks' },
    phase_2b_and_extended: { ...phase(1.2, 25), eccentricity_stated: '0.908 in Phase 2b, about 0.92 in the extended mission', region_of_interest: 'apogee arc beyond 15 Re, magnetotail', apogee_raise_campaign_days: 92, perigee_floor_altitude_km: 800, source: SPACEOPS + ' (sections 1.1, 2)' },
    guinness_gps_note: 'GPS fix record: 44,000 miles in 2015, then 116,300 miles after the move to the long orbit (NASA)',
    source_note: 'Periods are computed from perigee and apogee radius with mu = 398600.4418 km3/s2, Keplerian, no perturbations.',
  },
  model: { files: ['mms/mms-a.glb', 'mms/mms-b.glb'], see: 'assets/world/CREDITS.md for terms' },
};
writeFileSync(join(here, '../../assets/world/solar/mms.json'), JSON.stringify(doc, null, 2) + '\n');
console.log('phase1 period h', doc.orbit.phase_1.period_hours_computed, 'phase2 days', doc.orbit.phase_2b_and_extended.period_days_computed);
