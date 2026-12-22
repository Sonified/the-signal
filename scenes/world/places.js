// The World scene's places: data only, no GPU, no DOM, safe to import from
// def.js at boot and from node in a test.
//
// A place is where a flight ends (scenes/world/flight.js): the point that
// sits at the centre of the visible field on arrival, and how close the
// camera comes to it.
//
//   id       lower camel case, the value worldPlace holds (a Journey step
//            sets it to fly there)
//   name     what the drawer's place selector shows
//   lat, lon degrees, north and east positive
//   altKm    the camera's distance from the point on arrival, km. The view
//            spans about 0.73 x altKm across the visible field's shorter
//            side (a 40 degree field of view, flight.js FOV_HALF_DEG)
//   rKm      optional: the point's distance from the Earth's centre, km.
//            Left out, the point is on the Earth's surface (R_EARTH_KM). A
//            place off the Earth (the Moon, the Sun) sets it: the flight
//            math already travels in radius as well as along the great
//            circle. The renderer draws only the Earth for now.
//   posKm    optional instead of lat, lon and rKm: [x, y, z] km from the
//            Earth's centre (z through the north pole, x through 0 N 0 E),
//            for a spacecraft or a planet (flight.js placeCamera reads it).
//            A body that moves (the MMS spacecraft, Jupiter, Saturn, from
//            assets/world/solar/bodies.json) will want its position as a
//            function of the room clock: the next leg's work, not built.
//   heading  optional, degrees clockwise from north at the top (default 0)
//   tilt     optional, degrees from looking straight down (default 0, the
//            app's open focus: the place dead centre, everything even round it)
//   detail   the asset folder under assets/world/ holding its close-up
//            levels (scenes/world/detail.js), or null
//   levels   that folder's levels, coarse to fine, each a subfolder with
//            color.jpg, meta.json and optionally height.png. A level not
//            there yet is skipped, so a list may name levels still coming.
//   marker   true: the epicenter rings spread from it on arrival (marker.js)
//   screen   true: the slide video grows out of it on arrival (screen.js)
//   confirm  true: a placeholder Robert has not yet confirmed
//   stations optional: related points near the place ({ id, name, lat, lon })
//   groundKm optional: the highest ground in the place's view, km above sea
//            level; the hand view (hand.js) keeps the eye above it
//
// A place off the Earth names a body instead of lat and lon:
//   body     'sun', 'moon', 'jupiter', 'saturn' (scenes/world/bodies.js), or
//            'mms' (the MMS formation). Its centre comes from the scene's
//            date (worldDateMs), so every screen agrees.
//   viewKm   how far the camera stands from it on arrival, km; or
//   viewRadii  that as a multiple of the body's radius
//   view     { azDeg, elevDeg }: where the camera stands. It starts on the
//            line from the body toward the Sun (the Sun itself: toward the
//            Earth), so the body is seen lit, then turns azDeg round the
//            body's pole and rises elevDeg above its equator (for Saturn,
//            its ring plane). Ecliptic north is up on screen.
//   clip     optional: the id of a sound clip (CLIPS below) that belongs to
//            the place. It never plays by itself: a play button under the
//            place's name starts and pauses it (scenes/world/clips.js).
//   note     why it is here and where its numbers came from
//
// Adding a place is one entry below, plus, if it has close-up imagery, a
// folder assets/world/<id>/ in the format detail.js reads. Its id joins the
// drawer's selector and the values worldPlace may hold with nothing else
// written.

export const R_EARTH_KM = 6371;

export const PLACES = ([
  Object.freeze({
    id: 'earth', name: 'Earth', lat: 22, lon: -172, altKm: 16500, clip: 'chorus',
    detail: null, marker: false, screen: false, confirm: false,
    note: 'The whole globe, centred over the Pacific so Japan and Hawaii are both in view. '
      + 'altKm puts the globe across about 80% of the visible field\'s shorter side.'
  }),
  Object.freeze({
    id: 'quake', name: 'Tohoku earthquake (Sendai coast, 2011)', lat: 38.297, lon: 142.373, altKm: 1500,
    detail: 'quake', levels: Object.freeze(['wide', 'near']), marker: true, screen: true, confirm: false,
    // The seismic stations the talk's video uses (its end slide: Matsushiro
    // MAJO, Erimo ERM, Yuzhno Sakhalinsk YSS), to be marked later as data:
    // { id, name, lat, lon } each. Empty for now.
    stations: Object.freeze([]),
    note: 'The talk\'s earthquake, confirmed by its video\'s title card ("Sonification of Tohoku '
      + 'Earthquake / Sendai coast, Japan, 2011/03/11"). USGS epicenter of the 2011 M 9.1 Tohoku '
      + 'earthquake (event official20110311054624120_30, assets/world/quake/event.json).'
  }),
  Object.freeze({
    id: 'kilauea', name: 'Kilauea, Halemaumau', lat: 19.406643, lon: -155.283542, altKm: 4.5,
    // Kilauea's summit is about 1.25 km up; Mauna Loa (4.2 km) is 35 km off,
    // beyond the hand view's reach from here
    groundKm: 1.25,
    detail: 'kilauea', levels: Object.freeze(['wide', 'near', 'close', 'crater']),
    marker: false, screen: true, confirm: false,
    note: 'Halemaumau crater, Kilauea summit, Hawaii. USGS GNIS gazetteer coordinates '
      + '(tools/world-data/places.json). altKm is chosen from the crater level\'s box (about 6 km): '
      + 'the view (0.73 x altKm, 3.3 km) fits its clear middle (0.6 x the box), so the caldera '
      + 'fills the view at full sharpness (tools/world.test.mjs checks it against the real box).'
  })
]);

// Off the Earth. Arrival distances are from the body's size: a planet's
// disc fills about half the visible field's shorter side; Saturn's rings
// fit across it.
const off = [
  Object.freeze({
    id: 'mms', name: 'MMS tetrahedron', body: 'mms', lat: 0, lon: 0, viewKm: 60,
    view: Object.freeze({ azDeg: 35, elevDeg: 25 }),
    detail: null, marker: false, screen: true, confirm: false,
    note: 'The four Magnetospheric Multiscale spacecraft at the apogee of a representative Phase 1 '
      + 'dayside orbit (12 Earth radii out, toward the Sun), flying a 20 km tetrahedron '
      + '(assets/world/solar/mms.json). Representative: no ephemeris for the date was found.'
  }),
  Object.freeze({
    id: 'moon', name: 'Moon', body: 'moon', lat: 0, lon: 0, viewRadii: 4.5,
    view: Object.freeze({ azDeg: 25, elevDeg: 8 }),
    detail: null, marker: false, screen: false, confirm: false,
    note: 'The Moon on a circle of mean distance round the Earth: approximate (bodies.json).'
  }),
  Object.freeze({
    id: 'jupiter', name: 'Jupiter', body: 'jupiter', lat: 0, lon: 0, viewRadii: 4.6,
    view: Object.freeze({ azDeg: 25, elevDeg: 8 }),
    detail: null, marker: false, screen: true, confirm: false,
    clip: 'juno',
    note: 'Jupiter at the scene\'s date, from the JPL elements (bodies.json).'
  }),
  Object.freeze({
    id: 'saturn', name: 'Saturn', body: 'saturn', lat: 0, lon: 0, viewRadii: 7.2,
    view: Object.freeze({ azDeg: 30, elevDeg: 22 }),
    detail: null, marker: false, screen: true, confirm: false,
    note: 'Saturn and its rings, seen from 22 degrees above the ring plane.'
  }),
  Object.freeze({
    id: 'saturnRings', name: 'Saturn\'s rings', body: 'saturn', lat: 0, lon: 0, viewRadii: 3.1,
    view: Object.freeze({ azDeg: 50, elevDeg: 1.5 }),
    detail: null, marker: false, screen: true, confirm: false,
    clip: 'rings',
    note: 'Skimming the ring plane just outside the A ring, where Cassini heard particles strike.'
  }),
  Object.freeze({
    id: 'system', name: 'Inner solar system', body: 'sun', lat: 0, lon: 0, viewKm: 2.2 * 149597870.7,
    view: Object.freeze({ azDeg: 0, elevDeg: 75 }),
    detail: null, marker: false, screen: false, confirm: false,
    note: 'The Sun with Mercury, Venus, the Earth and Mars on their orbits, seen from 75 degrees '
      + 'above the Sun\'s equator, 2.2 AU away.'
  }),
  Object.freeze({
    id: 'sun', name: 'Sun', body: 'sun', lat: 0, lon: 0, viewRadii: 6,
    view: Object.freeze({ azDeg: 0, elevDeg: 0 }),
    detail: null, marker: false, screen: false, confirm: false,
    note: 'A stand-in glow; the app\'s own Sun takes over here.'
  })
];
for (const p of off) PLACES.push(p);
Object.freeze(PLACES);

// The sound clips: NASA plasma wave and radio recordings played through a
// speaker. None plays by itself; each is started and paused by hand
// (scenes/world/clips.js) and plays once through, no loop. Each has a fixed
// gain that brings it to one matched loudness, MATCH_LUFS, measured with
// ffmpeg's loudnorm (integrated LUFS, true peak dBTP): see lufs and peakDb.
// durationS is measured too, so every screen knows when a clip has ended.
export const MATCH_LUFS = -24;
const clip = (id, file, title, credit, durationS, lufs, peakDb) => Object.freeze({
  id, file, title, credit, durationS, lufs, peakDb,
  gain: Math.pow(10, (MATCH_LUFS - lufs) / 20)
});
export const CLIPS = Object.freeze([
  // Earth's radiation belts (a region, not a place): under the Earth button
  clip('chorus', 'solar/audio/van-allen-probes-emfisis-chorus.mp3',
    'Van Allen Probes: whistler-mode chorus ("dawn chorus") in Earth\'s radiation belts',
    'NASA/University of Iowa', 11.636, -22.28, -0.91),
  clip('juno', 'solar/audio/juno-waves-2016-08-27-auroral-radio.mp3',
    'Juno: Jupiter\'s auroral radio emissions, 2016-08-27',
    'NASA/JPL-Caltech/SwRI/Univ. of Iowa', 24.8, -18.71, -5.90),
  clip('rings', 'solar/audio/cassini-rpws-2016-12-18-ring-plane-crossing.mp3',
    'Cassini: dust hitting the spacecraft crossing Saturn\'s ring plane, 2016-12-18',
    'NASA/JPL-Caltech/University of Iowa', 78.2, -17.35, 0.39)
]);
export const CLIP_IDS = Object.freeze(CLIPS.map(c => c.id));
export const clipById = id => CLIPS.find(c => c.id === id) || null;

export const PLACE_IDS = Object.freeze(PLACES.map(p => p.id));
export const DEFAULT_PLACE = 'earth';

export function placeById(id) {
  for (let i = 0; i < PLACES.length; i++) if (PLACES[i].id === id) return PLACES[i];
  return null;
}
// The place a state names, or the first one when it names none we know.
export const placeOf = id => placeById(id) || PLACES[0];
