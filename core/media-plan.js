// The order the show's files are fetched ahead in, as one pure function of
// the talk: the Journey's steps (the cues, in the order they will be run),
// the slide videos, the other show media (the Sun, the meditation's audio)
// and what each scene says a step needs (its `assets`, core/scenes.js).
// Imports nothing, touches no browser API: js/show-media.js runs it on a
// Presentation screen, playground/downloads.html runs it on its own, and
// tools/media-plan.test.mjs runs it in node.
//
// THE ORDER. Each file is placed by the first cue that needs it:
//   1. the files marked `first` (the heartbeat's track), which jump every
//      queue (js/show-media.js FIRST);
//   2. every file some cue needs, earliest cue first. Files the same cue
//      needs go small before large: a known size where there is one, and
//      where there is none, a scene's pictures and an audio file count as
//      small and a video (the Sun, a slide with no size) as large;
//   3. the files no cue needs, last, marked unused, in the old order.
// The old order (before the plan): the slides in core/slide-order.js's
// order (the deck's cues that are on, then the ones off), a slide the deck
// does not name after those in SLIDE_FILES' order, then the Sun, then the
// audio, each kind in the order it is given. With no Journey (no steps) the
// plan IS that order, file for file, so nothing changes where there are no
// cues to follow (tools/media-plan.test.mjs proves it).
//
// WHAT A STEP NEEDS, read from its controls (step.overrides, the positions
// a Journey step holds, core/journey.js):
//   a slide  its slideFile, with the Slides layer (lSlides) not off
//   NEEDS    the other kinds, by name: the Sun when its layer is on, the
//            hum's data when the Sun and its hum are, the meditation's sound
//            when the music or the atmosphere is on, the heartbeat's track
//            when its layer is
//   a scene  its declaration: assets.need(overrides) gives a short string
//            (the World: the place a step flies to) and assets.files(need,
//            env) the files that need asks for, on this kind of machine.
//
// An item: { url, kind, name, bytes (null when not known), firstCue
// ({ index, label }, or null), cues (every cue index that needs it), why,
// unused, first, type, byName, after (a url that must be there first, or
// null), scene (its id, or null) }.

// What each other kind of show media needs, from a step's controls.
export const NEEDS = Object.freeze({
  sun: o => o.lSun === true,
  hum: o => o.lSun === true && o.sunHumOn === true,
  music: o => o.musicOn === true || o.ambOn === true,
  heartbeat: o => o.lHeartbeat === true
});

const WHY = {
  slide: 'its slide video',
  sun: 'the Sun layer is on',
  hum: 'the Sun\'s hum reads it',
  music: 'the music is on',
  heartbeat: 'the heartbeat, fetched before anything else'
};

// Same cue, size unknown: what a kind counts as. 0 sorts with the small,
// Infinity after everything with a size.
const GUESS = { scene: 0, audio: 0, sun: Infinity, slide: Infinity };
// Same cue, same size class: scenes' pictures, then audio, then slides,
// then the Sun.
const GROUP = { scene: 0, audio: 1, slide: 2, sun: 3 };

const NEED_MAX = 64;
const overridesOf = st => (st && st.overrides && typeof st.overrides === 'object') ? st.overrides : null;

// A scene's need at one step's controls, or undefined (a declaration that
// throws counts as needing nothing: a broken scene never stops the fetch).
export function sceneNeed(sc, o) {
  if (!sc || !sc.assets || !o) return undefined;
  try {
    const v = sc.assets.need(o);
    return typeof v === 'string' && v && v.length <= NEED_MAX ? v : undefined;
  } catch (e) { return undefined; }
}
// The files a scene's need asks for: [{ url, why, bytes?, after? }].
export function sceneFiles(sc, need, env) {
  if (!sc || !sc.assets || typeof need !== 'string') return [];
  let list;
  try { list = sc.assets.files(need, env || {}); } catch (e) { return []; }
  if (!Array.isArray(list)) return [];
  return list.filter(f => f && typeof f.url === 'string' && f.url);
}

// Each cue's label, for the eye. The deck (documents/talk-deck.json) names
// every cue; its labels are used when its cues that are on match the steps
// one for one (same count, same slide each). Otherwise a step is named by
// its slide's label, else the first line of its words, else its number.
export function cueLabels(steps, opt) {
  const o = opt || {};
  const n = Array.isArray(steps) ? steps.length : 0;
  const deck = o.deck && Array.isArray(o.deck.cues) ? o.deck.cues.filter(c => c && c.on !== false) : null;
  const fileAt = i => { const ov = overridesOf(steps[i]); const f = ov && ov.slideFile; return typeof f === 'string' && f !== 'none' ? f : null; };
  if (deck && deck.length === n && deck.every((c, i) => (c.file || null) === fileAt(i))) {
    return deck.map((c, i) => typeof c.label === 'string' && c.label ? c.label : 'Cue ' + (i + 1));
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const f = fileAt(i);
    const lab = f && o.slideLabel ? o.slideLabel(f) : null;
    if (lab) { out.push(lab); continue; }
    const text = steps[i] && typeof steps[i].text === 'string' ? steps[i].text.split('\n')[0].trim() : '';
    out.push(text ? (text.length > 40 ? text.slice(0, 39) + '…' : text) : 'Cue ' + (i + 1));
  }
  return out;
}

// The plan. input:
//   steps       the Journey's steps in order ([] or absent: no Journey)
//   labels      a label per step (cueLabels); absent: 'Cue n'
//   slides      [{ file, url, bytes?, label? }] in SLIDE_FILES order
//   slideOrder  core/slide-order.js SLIDE_ORDER
//   others      [{ url, kind ('sun' | 'audio'), name, need (a NEEDS name),
//                 bytes?, first?, type?, byName? }] in the old order
//   scenes      [{ id, label, assets }] (core/scenes.js activeScenes)
//   env         handed to each scene's files(): { phone, S }
export function mediaPlan(input) {
  const inp = input || {};
  const steps = Array.isArray(inp.steps) ? inp.steps : [];
  const labels = Array.isArray(inp.labels) ? inp.labels : [];
  const slides = Array.isArray(inp.slides) ? inp.slides : [];
  const order = Array.isArray(inp.slideOrder) ? inp.slideOrder : [];
  const others = Array.isArray(inp.others) ? inp.others : [];
  const scenes = Array.isArray(inp.scenes) ? inp.scenes : [];
  const cued = steps.length > 0;
  const label = i => typeof labels[i] === 'string' && labels[i] ? labels[i] : 'Cue ' + (i + 1);
  const ovs = steps.map(overridesOf);

  const rankOf = new Map(order.map((f, i) => [f, i]));
  const items = [];
  const byUrl = new Map();
  const add = (it, cues) => {
    const had = byUrl.get(it.url);
    if (had) { for (const c of cues) if (had.cues.indexOf(c) < 0) had.cues.push(c); return; }
    it.cues = cues.slice();
    byUrl.set(it.url, it);
    items.push(it);
  };

  // the slides
  slides.forEach((s, i) => {
    if (!s || typeof s.url !== 'string') return;
    const cues = [];
    for (let k = 0; k < ovs.length; k++) {
      const o = ovs[k];
      if (o && o.slideFile === s.file && o.lSlides !== false) cues.push(k);
    }
    add({ url: s.url, kind: 'slide', name: s.file, bytes: Number.isFinite(s.bytes) ? s.bytes : null,
      why: WHY.slide, first: false, type: 'video/mp4', byName: false, after: null, scene: null,
      rank: rankOf.has(s.file) ? rankOf.get(s.file) : order.length + i }, cues);
  });
  // the Sun, the audio
  const base = order.length + slides.length;
  others.forEach((x, i) => {
    if (!x || typeof x.url !== 'string') return;
    const test = NEEDS[x.need];
    const cues = [];
    if (test) for (let k = 0; k < ovs.length; k++) if (ovs[k] && test(ovs[k])) cues.push(k);
    add({ url: x.url, kind: x.kind || 'audio', name: x.name || x.url, bytes: Number.isFinite(x.bytes) ? x.bytes : null,
      why: WHY[x.need] || 'the show uses it', first: x.first === true, type: x.type || '', byName: x.byName === true,
      after: null, scene: null, rank: base + i }, cues);
  });
  // each scene's files, as each step asks for them
  let srank = base + others.length;
  for (const sc of scenes) {
    if (!sc || !sc.assets) continue;
    const memo = new Map();
    for (let k = 0; k < ovs.length; k++) {
      const need = sceneNeed(sc, ovs[k]);
      if (need === undefined) continue;
      if (!memo.has(need)) memo.set(need, sceneFiles(sc, need, inp.env));
      for (const f of memo.get(need)) {
        add({ url: f.url, kind: 'scene', name: f.name || f.url, bytes: Number.isFinite(f.bytes) ? f.bytes : null,
          why: (sc.label || sc.id) + ': ' + (f.why || need), first: false, type: '', byName: false,
          after: typeof f.after === 'string' ? f.after : null, scene: sc.id, rank: srank++ }, [k]);
      }
    }
  }

  for (const it of items) {
    it.cues.sort((a, b) => a - b);
    const c = it.cues.length ? it.cues[0] : -1;
    it.firstCue = c >= 0 ? { index: c, label: label(c) } : null;
    it.unused = cued && c < 0 && !it.first;
    if (it.unused) it.why = 'no cue uses it; fetched last';
    else if (!cued && !it.first) it.why += ' (no Journey: the deck\'s order)';
  }
  const est = it => it.bytes !== null ? it.bytes : GUESS[it.kind] !== undefined ? GUESS[it.kind] : Infinity;
  items.sort((a, b) => {
    if (a.first !== b.first) return a.first ? -1 : 1;
    if (!cued || a.first) return a.rank - b.rank;
    if (a.unused !== b.unused) return a.unused ? 1 : -1;
    if (a.unused) return a.rank - b.rank;
    const ca = a.firstCue.index, cb = b.firstCue.index;
    if (ca !== cb) return ca - cb;
    const ea = est(a), eb = est(b);
    if (ea !== eb) return ea < eb ? -1 : 1;
    const ga = GROUP[a.kind] !== undefined ? GROUP[a.kind] : 9, gb = GROUP[b.kind] !== undefined ? GROUP[b.kind] : 9;
    if (ga !== gb) return ga - gb;
    return a.rank - b.rank;
  });
  for (const it of items) delete it.rank;
  return items;
}

// The broadcast's hint for viewers (core/broadcast.js, `na` in the state
// message): for each scene with assets, the need of the first step after
// step i whose need differs from the one on now, so a viewer's phone can
// fetch that cue's files early (js/show-media.js showMediaSceneNext). A
// small object { [sceneId]: need }, or undefined when there is nothing to
// say (no scene declares assets, none is needed ahead, no Journey playing),
// so the message is byte for byte what it was.
export function sceneNeedsAhead(scenes, S, stepAt, i, n) {
  if (!(i >= 0) || !Array.isArray(scenes) || !scenes.length) return undefined;
  let out;
  for (const sc of scenes) {
    if (!sc || !sc.assets) continue;
    const cur = sceneNeed(sc, S);
    for (let k = i + 1; k < n; k++) {
      const v = sceneNeed(sc, overridesOf(stepAt(k)));
      if (v !== undefined && v !== cur) { (out || (out = {}))[sc.id] = v; break; }
    }
  }
  return out;
}
