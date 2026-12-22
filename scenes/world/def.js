// The World scene's definition: the Earth, a camera that flies between
// named places, and the slide video growing out of the place it lands on.
// The magic school bus talk's Earth leg (fly to an earthquake's epicenter,
// back out, down to Kilauea), built as six parts that each fail alone:
//
//   places.js  data: the named places (pure)
//   flight.js  the camera: where it is at any moment of a flight (pure)
//   globe.js   the Earth, ray cast in WGSL into the scene's depth target
//   detail.js  sharper imagery patches near a place, from assets/world/<id>/
//   marker.js  the epicenter rings, spreading evenly from the place
//   screen.js  where the place sits on screen, for the slide to grow from
//
// gpu.js loads the four drawing parts, each on its own switch below, and
// sets aside any one that throws (one console line) while the rest draw on.
//
// TO FLY SOMEWHERE (a Journey step, the drawer, a preset): set worldPlace.
// Its row's set() latches the flight (flight.js startFlight): worldFlyAt is
// the room clock's now, worldFrom* the camera as it stood, worldFlyMs the
// Flight length slider (worldFlySec) as it stood. The slider only says how
// long the next flight takes. Every viewer has those keys from the snapshot
// and computes the same camera; a late joiner lands mid-flight.
//
// Hidden while it is built: only ?scenes=world shows it. It imports
// core/scenes.js and its own pure modules, never the store or a schema file.
import { defineScene } from '../../core/scenes.js';
import { PLACES, PLACE_IDS, DEFAULT_PLACE, placeOf, R_EARTH_KM, CLIPS, CLIP_IDS } from './places.js';
import { startFlight, FLY_MIN_SEC, FLY_MAX_SEC, FLY_DEF_SEC, MAX_STRETCH } from './flight.js';
import { DEFAULT_DATE_MS, MIN_DATE_MS, MAX_DATE_MS } from './sky.js';
import { pressClip } from './clips.js';
// the files a step's place needs, fetched ahead of the cue (assets.js)
import { worldAssets } from './assets.js';

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;

const toggle = (id, label, def, ctx, tip) => ({
  id, label, kind: 'toggle', def,
  get: S => S[id] === true,
  set: (S, on) => { S[id] = !!on; ctx.save(); },
  tip
});

defineScene({
  id: 'world',
  label: 'World',
  // Under the slides: the slide's video is drawn over the globe, growing
  // out of the place (screen.js and the hook in gpu/slides.js), so the
  // globe must be beneath it. 'over' would cover the video.
  slot: 'under',
  hidden: true,
  // its places' sounds need the page's audio (ctx.audio is null off it)
  pageThread: true,
  state: {
    worldOn: false,
    // the flight (flight.js)
    worldPlace: DEFAULT_PLACE,
    worldFlyAt: 0,
    worldFlyMs: 0,               // the flight in the air's length, latched
    worldFlySec: FLY_DEF_SEC,    // the slider: the next flight's length
    worldFlyMin: -1,             // the old slider (minutes), read once and dropped
    worldFromLat: placeOf(DEFAULT_PLACE).lat,
    worldFromLon: placeOf(DEFAULT_PLACE).lon,
    worldFromAlt: placeOf(DEFAULT_PLACE).altKm,
    worldFromHead: 0,
    worldFromTilt: 0,
    worldFromR: R_EARTH_KM,
    worldFromVLat: placeOf(DEFAULT_PLACE).lat,
    worldFromVLon: placeOf(DEFAULT_PLACE).lon,
    worldFromUp: 0,
    // the date the planets stand at (Unix ms, UTC): latched, never the wall
    // clock, so every screen agrees
    worldDateMs: DEFAULT_DATE_MS,
    // the parts' switches
    worldFlight: true,
    worldGlobe: true,
    worldStars: false,
    worldLight: 'front',
    worldDetail: true,
    worldMarker: true,
    worldPulseAt: 0,
    worldScreen: false,
    worldSolar: true,
    worldOrbits: true,
    worldMms: true,
    worldMmsSep: '100',
    // the four spacecraft drawn this many times life size (mms.js)
    worldMmsSize: 600,
    // the hand view: turned, tilted, zoomed on top of the arrived view
    // (hand.js). Written by the pointer, cleared by the next flight.
    worldHandYaw: 0,
    worldHandPitch: 0,
    worldHandZoom: 0,
    // the sound clip a hand pressed play on (clips.js): never by itself
    worldClip: '',
    worldClipOn: false,
    worldClipAt: 0,
    worldClipPos: 0,
    worldClipPressAt: 0,
    worldSoundVol: 0.4,
    // this machine's own: the globe's colour texture width, and the
    // widest a close-up level's picture is kept
    worldTexSize: 'auto',
    worldDetailMax: 'auto'
  },
  ranges: {
    worldPlace: PLACE_IDS.slice(),
    worldFlyAt: [0, 1e15],
    worldFlyMs: [0, FLY_MAX_SEC * 1000 * MAX_STRETCH],
    worldFlySec: [FLY_MIN_SEC, FLY_MAX_SEC],
    worldFlyMin: [-1, 5],
    worldFromLat: [-90, 90],
    worldFromLon: [-180, 180],
    worldFromAlt: [0, 1e10],
    worldFromHead: [-180, 180],
    worldFromTilt: [0, 85],
    worldFromR: [0, 1e10],
    worldFromVLat: [-90, 90],
    worldFromVLon: [-180, 180],
    worldFromUp: [0, 1],
    worldDateMs: [MIN_DATE_MS, MAX_DATE_MS],
    worldMmsSep: ['1', '10', '100', '1000'],
    worldMmsSize: [1, 5000],
    worldHandYaw: [-180, 180],
    worldHandPitch: [-180, 180],
    worldHandZoom: [-20, 3],
    worldSoundVol: [0, 1],
    worldClip: [''].concat(CLIP_IDS),
    worldClipAt: [0, 1e15],
    worldClipPos: [0, 3600],
    worldClipPressAt: [0, 1e15],
    worldLight: ['front', 'sun'],
    worldPulseAt: [0, 1e15],
    worldTexSize: ['auto', '2048', '4096', '8192'],
    worldDetailMax: ['auto', '1024', '2048', '4096']
  },
  machine: ['worldTexSize', 'worldDetailMax'],
  controls: ctx => [
    {
      // Where the camera flies. A Journey step holds this row's position, so
      // a step that names a place flies there when it lands.
      id: 'worldPlace', label: 'Place', kind: 'segment', def: DEFAULT_PLACE, dropdown: true,
      options: PLACES.map(p => ({ value: p.id, label: p.name, domId: null })),
      get: S => typeof S.worldPlace === 'string' ? S.worldPlace : DEFAULT_PLACE,
      set: (S, v) => {
        if (PLACE_IDS.indexOf(v) < 0) return;
        startFlight(S, v, ctx.now());
        ctx.save();
      },
      tip: 'Where the camera flies. Setting it starts the flight from wherever the camera is.'
    },
    {
      // The NEXT flight's length, in seconds (Robert's choice for this
      // control). A flight copies it when it begins; moving it changes
      // nothing in the air or after landing. journeyImmediate: a step's
      // length lands before its place, never ramped, so the step's flight
      // takes the step's length.
      id: 'worldFlySec', label: 'Flight length', kind: 'slider', journeyImmediate: true,
      min: FLY_MIN_SEC, max: FLY_MAX_SEC, step: 1, def: FLY_DEF_SEC,
      get: S => Math.round(clamp(S.worldFlySec, FLY_MIN_SEC, FLY_MAX_SEC)),
      set: (S, pos) => { S.worldFlySec = clamp(Math.round(pos), FLY_MIN_SEC, FLY_MAX_SEC); S.worldFlyMin = -1; ctx.save(); },
      formatAt: pos => Math.round(pos) + ' s',
      tip: 'How long the next flight between places takes, in seconds'
    },
    { ...toggle('worldFlight', 'Fly', true, ctx, 'Off: the next change of place is a cut'), journeyImmediate: true },
    toggle('worldGlobe', 'Globe', true, ctx, 'The Earth itself'),
    toggle('worldStars', 'Stars', false, ctx, 'A field of stars behind the globe'),
    {
      id: 'worldLight', label: 'Light', kind: 'segment', def: 'front',
      options: [
        { value: 'front', label: 'Front', domId: null },
        { value: 'sun', label: 'Sun', domId: null }
      ],
      get: S => S.worldLight === 'sun' ? 'sun' : 'front',
      set: (S, v) => { S.worldLight = v === 'sun' ? 'sun' : 'front'; ctx.save(); },
      tip: 'Front: lit from the viewer, even all round. Sun: day and night as they are now.'
    },
    toggle('worldDetail', 'Detail', true, ctx, 'Sharper imagery that fades in near a place'),
    toggle('worldMarker', 'Marker', true, ctx, 'The rings spreading from an epicenter'),
    {
      id: 'worldPulse', label: 'Pulse', kind: 'action',
      set: S => { S.worldPulseAt = ctx.now(); ctx.save(); },
      tip: 'Send the rings out again from the place'
    },
    toggle('worldScreen', 'Video from place', false, ctx, 'The slide video grows out of the place on arrival'),
    toggle('worldSolar', 'Planets', true, ctx, 'The Sun, the Moon and the planets at the scene\'s date'),
    toggle('worldOrbits', 'Orbits', true, ctx, 'Thin lines along the planets\' orbits'),
    {
      // The date the planets stand at, in days from the talk (2026-12-15).
      id: 'worldDateMs', label: 'Date', kind: 'slider',
      min: -730, max: 730, step: 1, def: 0,
      get: S => Math.round((S.worldDateMs - DEFAULT_DATE_MS) / 86400000),
      set: (S, pos) => { S.worldDateMs = clamp(DEFAULT_DATE_MS + Math.round(pos) * 86400000, MIN_DATE_MS, MAX_DATE_MS); ctx.save(); },
      formatAt: pos => new Date(DEFAULT_DATE_MS + Math.round(pos) * 86400000).toISOString().slice(0, 10),
      tip: 'Where the planets are: the date, in days either side of the talk'
    },
    toggle('worldMms', 'MMS', true, ctx, 'The four MMS spacecraft in their tetrahedron'),
    {
      // How much the MMS formation may be spread for legibility when seen
      // from afar. At its arrival view it is always true size; the screen
      // says when it is spread.
      id: 'worldMmsSep', label: 'MMS spread', kind: 'segment', def: '100',
      options: [
        { value: '1', label: 'True', domId: null },
        { value: '10', label: 'Up to 10x', domId: null },
        { value: '100', label: 'Up to 100x', domId: null },
        { value: '1000', label: 'Up to 1000x', domId: null }
      ],
      get: S => ['1', '10', '100', '1000'].indexOf(S.worldMmsSep) >= 0 ? S.worldMmsSep : '100',
      set: (S, v) => { S.worldMmsSep = ['1', '10', '100', '1000'].indexOf(v) >= 0 ? v : '100'; ctx.save(); },
      tip: 'From afar the formation is spread to stay legible, up to this much; on arrival it is true size'
    },
    {
      // How large the four spacecraft are drawn, as a multiple of life size,
      // on a log scale from 1x to 5000x. A 3.5 m spacecraft is invisible
      // beside a 20 km formation; 600x makes each read plainly, as in NASA
      // SVS's MMS visualization. The screen says so whenever it is not 1x.
      id: 'worldMmsSize', label: 'MMS size', kind: 'slider',
      min: 0, max: 100, step: 1, def: Math.round(Math.log10(600) / Math.log10(5000) * 100),
      get: S => Math.round(Math.log10(clamp(S.worldMmsSize, 1, 5000)) / Math.log10(5000) * 100),
      set: (S, pos) => { S.worldMmsSize = Math.round(Math.pow(5000, clamp(pos, 0, 100) / 100)); ctx.save(); },
      formatAt: pos => Math.round(Math.pow(5000, pos / 100)) + 'x life size',
      tip: 'How large the MMS spacecraft are drawn, a multiple of their real 3.5 m'
    },
    // One play button per clip: play, pause, resume. Nothing plays unless
    // one is pressed (clips.js). Action rows: no step or preset replays them.
    ...CLIPS.map(c => ({
      id: 'worldPlay' + c.id[0].toUpperCase() + c.id.slice(1), label: 'Play: ' + c.title.split(':')[0], kind: 'action',
      clip: c.id,
      set: S => { pressClip(S, c.id, ctx.now()); ctx.save(); },
      tip: c.title + ' (' + c.credit + '). Press to play, again to pause.'
    })),
    {
      id: 'worldSoundVol', label: 'Sound volume', kind: 'slider',
      min: 0, max: 100, step: 1, def: 40,
      get: S => Math.round(clamp(S.worldSoundVol, 0, 1) * 100),
      set: (S, pos) => { S.worldSoundVol = clamp(pos / 100, 0, 1); ctx.save(); },
      formatAt: pos => Math.round(pos) + '%',
      tip: 'The level of the sound clips (each already matched to one loudness)'
    },
    {
      id: 'worldTexSize', label: 'Globe texture', kind: 'segment', def: 'auto',
      options: [
        { value: 'auto', label: 'Auto', domId: null },
        { value: '2048', label: '2K', domId: null },
        { value: '4096', label: '4K', domId: null },
        { value: '8192', label: '8K', domId: null }
      ],
      get: S => typeof S.worldTexSize === 'string' ? S.worldTexSize : 'auto',
      set: (S, v) => { S.worldTexSize = ['auto', '2048', '4096', '8192'].indexOf(v) >= 0 ? v : 'auto'; ctx.save(); },
      tip: 'The globe picture\'s width on this machine. Auto: 2K on a phone, 4K otherwise.'
    },
    {
      id: 'worldDetailMax', label: 'Close-up texture', kind: 'segment', def: 'auto',
      options: [
        { value: 'auto', label: 'Auto', domId: null },
        { value: '1024', label: '1K', domId: null },
        { value: '2048', label: '2K', domId: null },
        { value: '4096', label: '4K', domId: null }
      ],
      get: S => typeof S.worldDetailMax === 'string' ? S.worldDetailMax : 'auto',
      set: (S, v) => { S.worldDetailMax = ['auto', '1024', '2048', '4096'].indexOf(v) >= 0 ? v : 'auto'; ctx.save(); },
      tip: 'The widest a close-up picture is kept on this machine. Auto: 2K on a phone, 4K otherwise.'
    }
  ],
  // what the show fetches ahead for a step: the globe and the place's levels
  assets: worldAssets,
  load: v => import('./gpu.js' + v)
});
