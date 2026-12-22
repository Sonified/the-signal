// The show's fetch-ahead order (core/media-plan.js), the World's file
// declaration (scenes/world/assets.js) and the broadcast's hint for
// viewers (sceneNeedsAhead), in node, with the talk's real files:
//   - with no Journey the plan is the old order, file for file;
//   - with the talk's Journey it follows the cues, and every place it
//     differs from the old order is listed here (the Sun before the last
//     three videos, the hum's data with the Sun, the music before the
//     videos no cue uses, those last);
//   - a late video cued first goes first; a cue's files go small before
//     large; files no cue uses go last, marked;
//   - the World's files follow the place a step flies to, the globe at
//     this machine's width first, then the place's levels coarse to fine;
//   - the hint is absent (undefined, no bytes at all) whenever no scene
//     has anything ahead, so today's state messages are unchanged.
//
//   node --test tools/media-plan.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const R = new URL('../', import.meta.url);
const read = p => fs.readFileSync(new URL(p, R), 'utf8');
const { mediaPlan, cueLabels, sceneNeedsAhead, NEEDS } = await import('../core/media-plan.js');
const { SLIDE_ORDER } = await import('../core/slide-order.js');
const { worldAssets, GLOBE_FILES, globeWidth } = await import('../scenes/world/assets.js');
const { PLACES } = await import('../scenes/world/places.js');

// SLIDE_FILES from its source, as tools/deck.mjs reads it (the module needs a browser)
const SLIDE_FILES = Function('return ' + /export const SLIDE_FILES = (\[[\s\S]*?\n\]);/.exec(read('core/schema-slides.js'))[1])();
const manifest = JSON.parse(read('documents/tsc-2026-media-manifest.json'));
const journey = JSON.parse(read('documents/tsc-2026-journey.json'));
const deck = JSON.parse(read('documents/talk-deck.json'));
const SIZE = new Map(manifest.videos.map(v => [v.file, v.bytes]));
const url = f => 'http://h/slides/' + encodeURIComponent(f);
const slides = (sized = true) => SLIDE_FILES.map(f => ({ file: f[0], label: f[1], url: url(f[0]), bytes: sized ? SIZE.get(f[0]) : undefined }));
// the other show media as js/show-media.js lists them: first, the Sun, then the audio
const AUDIO = [['audio/amb/ocean.opus', 'music'], ['audio/amb/forest.opus', 'music'], ['audio/choir/a.opus', 'music'],
  ['audio/music/drone-1.opus', 'music'], ['audio/heartbeat.m4a', 'heartbeat'], ['audio/solar_wind_speed_hourly.u16', 'hum']];
const others = () => [{ url: 'http://h/audio/heartbeat.m4a', kind: 'audio', name: 'audio/heartbeat.m4a', need: 'heartbeat', first: true },
  { url: 'http://r2/sun_hdplus.mp4', kind: 'sun', name: 'the Sun at HD+', need: 'sun', type: 'video/mp4', byName: true }]
  .concat(AUDIO.map(([u, need]) => ({ url: 'http://h/' + u, kind: 'audio', name: u, need })));

// The order before the plan (js/show-media.js up to v1.80): the slides in
// SLIDE_ORDER's order, the rest after in SLIDE_FILES' order, then the Sun,
// then the audio, with the first files outside it.
function oldOrder() {
  const rank = new Map(SLIDE_ORDER.map((f, i) => [f, i]));
  const s = SLIDE_FILES.map((f, i) => ({ f, k: rank.has(f[0]) ? rank.get(f[0]) : SLIDE_ORDER.length + i }))
    .sort((a, b) => a.k - b.k).map(x => url(x.f[0]));
  const o = others();
  const first = new Set(o.filter(x => x.first).map(x => x.url));
  return o.filter(x => x.first).map(x => x.url).concat(s, o.filter(x => !x.first && !first.has(x.url)).map(x => x.url));
}
const urlsOf = plan => plan.map(it => it.url);

test('the media manifest and SLIDE_FILES name the same videos (the playground stands one for the other)', () => {
  assert.deepEqual(new Set(manifest.videos.map(v => v.file)), new Set(SLIDE_FILES.map(f => f[0])));
});

test('no Journey: the plan is the old order, file for file', () => {
  for (const sized of [true, false]) {
    const plan = mediaPlan({ steps: [], slides: slides(sized), slideOrder: SLIDE_ORDER, others: others() });
    assert.deepEqual(urlsOf(plan), oldOrder());
    assert.ok(plan.every(it => !it.unused && it.firstCue === null));
  }
});

test('the talk\'s Journey: the order follows the cues, and these are all the differences', () => {
  const labels = cueLabels(journey.steps, { deck });
  assert.equal(labels.length, journey.steps.length);
  assert.equal(labels[2], 'Heartbeat', 'the deck\'s labels are used when it matches the Journey');
  const plan = mediaPlan({ steps: journey.steps, labels, slides: slides(), slideOrder: SLIDE_ORDER, others: others() });
  const got = urlsOf(plan), old = oldOrder();
  assert.deepEqual(new Set(got), new Set(old), 'the same files, only the order changes');
  assert.equal(got.length, old.length);
  const name = u => decodeURIComponent(u.split('/').pop());
  const moved = got.map(name);
  // the cued slides keep their order
  const cuedSlides = SLIDE_ORDER.slice(0, 24);
  assert.deepEqual(moved.filter(n => cuedSlides.includes(n)), cuedSlides);
  // 1. the Sun: from after all 30 videos to cue 22 (Touching the Sun, the
  //    first cue with the Sun on), after that cue's video, so before AIA,
  //    JVKE and Ed Mitchell
  const at = n => moved.indexOf(n);
  assert.equal(moved[at('190_Touching_The_Sun.mp4') + 1], 'sun_hdplus.mp4');
  assert.ok(at('sun_hdplus.mp4') < at('210_JVKE - Golden Hour (ft. The Sun) Lyric Video Magnum.mp4'));
  // 2. the hum's data: from the end to cue 22 too, before that cue's video (small first)
  assert.equal(moved[at('190_Touching_The_Sun.mp4') - 1], 'solar_wind_speed_hourly.u16');
  // 3. the meditation's audio: cue 26 (QR + Sun, the music on), straight after Ed Mitchell
  const afterEd = moved.slice(at('220_Ed_Mitchell_VR_Combined_Audio_Video.mp4') + 1, at('220_Ed_Mitchell_VR_Combined_Audio_Video.mp4') + 5);
  assert.deepEqual(afterEd, ['ocean.opus', 'forest.opus', 'a.opus', 'drone-1.opus']);
  // 4. the six videos no cue uses: last, after the audio, in the old order, marked
  const unused = plan.filter(it => it.unused).map(it => name(it.url));
  assert.deepEqual(unused, ['010_Alexander_RCMUSIC_Intro_Slide.mp4', '999_EXTRA_1_Launch_silent.mp4', 'Anomaly_1.mp4',
    'Anomaly_2_Magnetic.mp4', 'ANOMALY_Solar_110_Original.mp4', '015_Heartbeat_Pulse.mp4']);
  assert.deepEqual(moved.slice(-6), unused);
  // and nothing else moved: drop the four kinds above and both orders agree
  const settled = new Set(['sun_hdplus.mp4', 'solar_wind_speed_hourly.u16', 'ocean.opus', 'forest.opus', 'a.opus', 'drone-1.opus'].concat(unused));
  assert.deepEqual(moved.filter(n => !settled.has(n)), old.map(name).filter(n => !settled.has(n)));
  // labels and cues on the items
  const jv = plan.find(it => it.name.startsWith('210_JVKE'));
  assert.deepEqual(jv.firstCue, { index: 23, label: 'JVKE Golden Hour' });
  assert.equal(plan[0].first, true, 'the heartbeat\'s track stays first');
});

test('a late video cued first goes first; files no cue names go last, marked', () => {
  const step = (file, extra) => ({ overrides: Object.assign({ slideFile: file, lSlides: true }, extra || {}) });
  const jvke = '210_JVKE - Golden Hour (ft. The Sun) Lyric Video Magnum.mp4';
  const steps = [step(jvke), step('010_Alexander_TSC_2026_Intro_Slide.mp4'), step('none'), step('040_Nightingale.mp4', { lSun: true })];
  const plan = mediaPlan({ steps, slides: slides(), slideOrder: SLIDE_ORDER, others: others() });
  const names = plan.map(it => it.name);
  assert.equal(names[0], 'audio/heartbeat.m4a');
  assert.equal(names[1], jvke, 'the late video cued first is fetched first');
  assert.equal(names[2], '010_Alexander_TSC_2026_Intro_Slide.mp4');
  // cue 4 needs Nightingale (38.6 MB) and the Sun (size unknown, a video): small first
  assert.deepEqual(names.slice(3, 5), ['040_Nightingale.mp4', 'the Sun at HD+']);
  const rest = plan.slice(5);
  assert.ok(rest.every(it => it.unused), 'everything else is unused');
  assert.ok(rest.every(it => it.why === 'no cue uses it; fetched last'));
  // a slide named while the Slides layer is off is not needed by that step
  const off = mediaPlan({ steps: [step(jvke, { lSlides: false })], slides: slides(), slideOrder: SLIDE_ORDER, others: [] });
  assert.equal(off.find(it => it.name === jvke).unused, true);
});

test('ties within a cue: known sizes small before large; unknown audio and scene files count as small, an unknown video as large', () => {
  const steps = [{ overrides: { slideFile: 'a.mp4', musicOn: true, lSun: true, worldOn: true, worldPlace: 'kilauea' } }];
  const sl = [{ file: 'a.mp4', url: 'http://h/a.mp4', bytes: 5e6 }, { file: 'b.mp4', url: 'http://h/b.mp4', bytes: 1e6 }];
  const ot = [{ url: 'http://h/sun', kind: 'sun', need: 'sun' }, { url: 'http://h/x.opus', kind: 'audio', need: 'music' }, { url: 'http://h/y.opus', kind: 'audio', need: 'music', bytes: 9e6 }];
  const scenes = [{ id: 'world', label: 'World', assets: worldAssets }];
  const plan = mediaPlan({ steps, slides: sl, slideOrder: [], others: ot, scenes, env: { phone: false, S: {} } });
  assert.equal(plan[0].kind, 'scene', 'scene files (no size: small) first');
  const iX = plan.findIndex(it => it.url === 'http://h/x.opus');
  const iA = plan.findIndex(it => it.url === 'http://h/a.mp4');
  const iY = plan.findIndex(it => it.url === 'http://h/y.opus');
  const iSun = plan.findIndex(it => it.url === 'http://h/sun');
  assert.ok(iX < iA && iA < iY && iY < iSun, 'small audio, then the 5 MB video, then the 9 MB audio, then the Sun');
  assert.equal(plan[plan.length - 1].url, 'http://h/b.mp4', 'b.mp4 is in no cue');
  assert.equal(plan[plan.length - 1].unused, true);
});

test('the World: the globe at this machine\'s width, then the place\'s levels coarse to fine; one entry per file across cues', () => {
  const sc = { id: 'world', label: 'World', assets: worldAssets };
  const st = (place, on = true) => ({ overrides: { worldOn: on, worldPlace: place } });
  const steps = [st('earth', false), st('quake'), st('earth'), st('kilauea'), st('quake')];
  const plan = mediaPlan({ steps, slides: [], slideOrder: [], others: [], scenes: [sc], env: { phone: false, S: { worldTexSize: 'auto' } } });
  const tail = it => it.url.split('/assets/world/')[1];
  assert.deepEqual(plan.map(tail), [
    'globe/color-4096.jpg',
    'quake/wide/meta.json', 'quake/wide/color.jpg', 'quake/wide/height.png',
    'quake/near/meta.json', 'quake/near/color.jpg', 'quake/near/height.png',
    'kilauea/wide/meta.json', 'kilauea/wide/color.jpg', 'kilauea/wide/height.png',
    'kilauea/near/meta.json', 'kilauea/near/color.jpg', 'kilauea/near/height.png',
    'kilauea/close/meta.json', 'kilauea/close/color.jpg', 'kilauea/close/height.png',
    'kilauea/crater/meta.json', 'kilauea/crater/color.jpg', 'kilauea/crater/height.png']);
  assert.equal(plan[0].firstCue.index, 1, 'the scene is off at cue 1: needed from cue 2');
  assert.deepEqual(plan.find(it => tail(it) === 'quake/wide/color.jpg').cues, [1, 4]);
  assert.ok(plan.find(it => tail(it) === 'kilauea/near/color.jpg').after.endsWith('kilauea/near/meta.json'));
  // a phone's globe, and a machine's own choice
  assert.equal(globeWidth({ phone: true, S: {} }), '2048');
  assert.equal(globeWidth({ phone: true, S: { worldTexSize: '8192' } }), '8192');
  assert.ok(worldAssets.files('earth', { phone: true })[0].url.endsWith('/assets/world/globe/color-2048.jpg'));
  assert.equal(worldAssets.files('earth', { phone: false }).length, 1, 'the whole Earth: the globe alone');
  assert.equal(worldAssets.need({ worldOn: true, worldPlace: 'atlantis' }), undefined);
  // every place's levels are named
  for (const p of PLACES) {
    const n = worldAssets.files(p.id, {}).length;
    assert.equal(n, 1 + (p.detail ? p.levels.length * 3 : 0), p.id);
  }
});

test('the World\'s globe table is globe.js\'s own, and the files it names on disk exist', () => {
  const m = /const SIZES = (\{[^}]*\});/.exec(read('scenes/world/globe.js'));
  assert.ok(m, 'globe.js SIZES found');
  assert.deepEqual(Function('return ' + m[1])(), { ...GLOBE_FILES });
  for (const f of Object.values(GLOBE_FILES)) assert.ok(fs.existsSync(new URL('assets/world/' + f, R)), f);
});

test('a scene declaration that throws needs nothing, and the plan goes on', () => {
  const bad = { id: 'bad', assets: { need() { throw new Error('x'); }, files() { throw new Error('y'); } } };
  const half = { id: 'half', assets: { need: () => 'p', files() { throw new Error('y'); } } };
  const plan = mediaPlan({ steps: [{ overrides: {} }], slides: slides(), slideOrder: SLIDE_ORDER, others: [], scenes: [bad, half] });
  assert.equal(plan.length, SLIDE_FILES.length);
});

test('the viewers\' hint: the next differing need per scene, and nothing at all when there is none', () => {
  const sc = { id: 'world', label: 'World', assets: worldAssets };
  const steps = [{ overrides: { worldOn: true, worldPlace: 'earth' } }, { overrides: { worldOn: true, worldPlace: 'earth' } },
    { overrides: { worldOn: true, worldPlace: 'kilauea' } }];
  const at = k => steps[k];
  assert.deepEqual(sceneNeedsAhead([sc], { worldOn: true, worldPlace: 'earth' }, at, 0, 3), { world: 'kilauea' });
  assert.equal(sceneNeedsAhead([sc], { worldOn: true, worldPlace: 'kilauea' }, at, 2, 3), undefined, 'past the last step');
  assert.equal(sceneNeedsAhead([sc], {}, at, -1, 3), undefined, 'no journey playing');
  assert.equal(sceneNeedsAhead([], {}, at, 0, 3), undefined, 'no scene');
  assert.equal(sceneNeedsAhead([{ id: 'x', assets: null }], {}, at, 0, 3), undefined, 'no scene declares files');
  // the talk's Journey with the World on this page: no step turns it on, so nothing
  const J = journey.steps;
  for (let i = 0; i < J.length; i++) assert.equal(sceneNeedsAhead([sc], J[i].overrides, k => J[k], i, J.length), undefined);
  // absent means no bytes: the state message is exactly what it was
  const before = { t: 'state', run: true, ns: 'a.mp4', sp: undefined, cv: undefined };
  assert.equal(JSON.stringify({ ...before, na: undefined }), JSON.stringify(before));
  assert.equal(JSON.stringify({ ...before, na: { world: 'kilauea' } }).length - JSON.stringify(before).length, ',"na":{"world":"kilauea"}'.length);
  // the broadcast sends exactly nextScenes(), which returns sceneNeedsAhead's answer
  const b = read('core/broadcast.js');
  assert.match(b, /\n {4}na: nextScenes\(\),\n/);
  assert.match(b, /return sceneNeedsAhead\(activeScenes\(\), S, journeyStepAt, i, journeyCount\(\)\);/);
});

test('NEEDS reads a step\'s controls as the talk uses them', () => {
  const J = journey.steps.map(s => s.overrides);
  const firstOf = f => J.findIndex(f);
  assert.equal(firstOf(NEEDS.sun), 21, 'the Sun first on at Touching the Sun');
  assert.equal(firstOf(NEEDS.music), 25, 'the music first on at QR + Sun');
  assert.equal(firstOf(NEEDS.heartbeat), 0);
});
