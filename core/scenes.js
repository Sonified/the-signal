// The scene registry: the one plug-in point for a new picture in the app.
//
// A scene is a folder under scenes/ with two halves. Its definition
// (scenes/<name>/def.js) is small, loaded at boot, and calls defineScene
// below: its id, its state and their defaults, the drawer rows that move
// them, and a loader for its GPU half (scenes/<name>/gpu.js), which is
// fetched the first time its switch goes on (gpu/scene-host.js). The
// manifest, scenes/index.js, imports every definition. That is the whole
// cost of a scene: one folder and one manifest line. Everything else finds
// it here: the schema takes its rows and section (core/schema.js), the
// store saves and loads its state (core/store.js), the drawer shows its
// section with its switch in the header (ui/screens/drawer.js), and main.js
// builds its host and hands it to the engine. Its state rides presets,
// Journey steps and the broadcast with nothing more written, because those
// all walk the schema's rows and the store's extra record.
//
// This file imports nothing, so any module may ask it anything without
// touching the page's load order (as core/presenting.js and
// core/camera-size.js). That is also why a scene never imports the store or
// a schema file: it takes save and the clock from the context handed to
// its rows (sceneCtx), which the store fills in once it loads (setSceneHooks).
//
// Two halves because the schema, the preset replay list and the Journey's
// tables are each built once, as their modules load. A scene's rows must
// exist by then, so the definitions are imported ahead of core/schema.js's
// own body; its GPU code need not, and stays out of the boot.
//
// The rules a scene's state keeps. Every key starts with the scene's id
// (worldOn, worldZoom), so two scenes, or a scene and an old layer, never
// share a field. `<id>On` is the scene's switch, a boolean, off by default
// unless the definition says otherwise; it is added if missing. A value is
// a number, a boolean or a short string, never an object or an array, so
// the snapshot stays small and every field can be checked on the way in. A
// number listed in `ranges` is clamped into its [min, max] on every load,
// recall and follow; a string listed there with an array is held to those
// values. A key listed in `machine` is this machine's own: it is saved in a
// record of its own (store.js), and never rides a preset, a Journey step or
// the broadcast, by the same rule that keeps the drawer's Render section at
// home (presets.js machineControl, through the row's `machine` mark).
//
// A scene's live act (`act: { of(S), take(S, x), release(S) }`) is state
// held in the moment and saved nowhere, a window shown while a button is
// held: gpu/scene-host.js registers it with core/acts.js under the scene's
// id, so it rides every state message beside the snapshot and reaches late
// joiners, and never a preset, a step or the saved record. Its value lives
// on S under a key that is not in `state`; a move that saves nothing asks
// for its send with ctx.acted().
//
// A scene's files (`assets: { need(st), files(need, env) }`) are what the
// show fetches ahead for it (core/media-plan.js, js/show-media.js). need
// reads a step's controls (a Journey step's overrides, or S) and gives a
// short string naming what that step needs (the World: the place it flies
// to), or undefined; files(need, env) gives the files for it, as
// [{ url, why, bytes?, after? }], where env is { phone, S } (S for this
// machine's own sizes). The scene's own loading never depends on it: a file
// fetched ahead only waits in the browser's cache for the scene to ask.
//
// A definition marked `hidden: true` is left out entirely, rows, state and
// all, unless the page's address names it (?scenes=example, or ?scenes=all),
// which platform/scene-address.js reads once and hands to enableScenes. So
// a scene still being built can live in the manifest without touching the
// everyday page, a preset, a Journey or a viewer.

const SCENES = [];          // every definition that passed its checks, in manifest order
const enabled = new Set();  // hidden scenes the address asked for
let enableAll = false;
let active = null;          // fixed on first read (activeScenes)
let controls = null, sections = null;
const problems = [];        // what defineScene refused, for the tests and the console

export const SCENE_SLOTS = ['under', 'over'];
const ID_RE = /^[a-z][a-zA-Z0-9]{1,23}$/;
// Kept short so a typed worry cannot swell every snapshot.
export const SCENE_STR_MAX = 200;

function refuse(id, why) {
  const text = 'scene ' + (id || '?') + ': ' + why;
  problems.push(text);
  console.warn('[scenes] ' + text + '; the scene is left out');
  return null;
}

// Registers one scene. A definition that breaks a rule is refused with a
// warning and left out, never thrown: a broken scene must not take the
// page down with it on the day of a talk.
export function defineScene(def) {
  if (!def || typeof def !== 'object') return refuse('', 'no definition');
  const id = def.id;
  if (typeof id !== 'string' || !ID_RE.test(id)) return refuse(id, 'id must be lower camel case letters and digits, 2 to 24 long');
  if (SCENES.some(s => s.id === id)) return refuse(id, 'defined twice');
  if (active) return refuse(id, 'defined after the registry was read (import it from scenes/index.js)');
  const slot = def.slot === undefined ? 'under' : def.slot;
  if (SCENE_SLOTS.indexOf(slot) < 0) return refuse(id, 'slot must be under or over');
  const onKey = id + 'On';
  const state = Object.assign({}, def.state || {});
  if (!(onKey in state)) state[onKey] = false;
  if (typeof state[onKey] !== 'boolean') return refuse(id, onKey + ' must be a boolean');
  for (const k in state) {
    if (k.indexOf(id) !== 0 || k.length === id.length) return refuse(id, 'state key ' + k + ' does not start with ' + id);
    const v = state[k], t = typeof v;
    if (!(t === 'boolean' || t === 'string' || (t === 'number' && Number.isFinite(v)))) return refuse(id, 'state ' + k + ' must be a number, a boolean or a string');
    if (t === 'string' && v.length > SCENE_STR_MAX) return refuse(id, 'state ' + k + ' is longer than ' + SCENE_STR_MAX);
  }
  const ranges = Object.assign({}, def.ranges || {});
  for (const k in ranges) {
    const r = ranges[k], t = typeof state[k];
    const numOk = t === 'number' && Array.isArray(r) && r.length === 2 && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[0] <= r[1];
    const strOk = t === 'string' && Array.isArray(r) && r.length > 0 && r.every(x => typeof x === 'string');
    if (!numOk && !strOk) return refuse(id, 'range ' + k + ' must be [min, max] for a number, or a list of strings for a string');
  }
  const machine = Array.isArray(def.machine) ? def.machine.slice() : [];
  for (const k of machine) {
    if (!(k in state)) return refuse(id, 'machine key ' + k + ' is not in its state');
    if (k === onKey) return refuse(id, onKey + ' is the scene itself and cannot be a machine setting');
  }
  if (def.controls !== undefined && typeof def.controls !== 'function') return refuse(id, 'controls must be a function of the context');
  if (typeof def.load !== 'function') return refuse(id, 'load must be a function that imports its gpu.js');
  if (def.room !== undefined && (!def.room || typeof def.room !== 'object')) return refuse(id, 'room must be an object');
  // A live act (core/acts.js), sent under the scene's id: of(S) is the
  // broadcaster's value now, take(S, x) a viewer's, release(S) the room gone.
  const act = def.act;
  if (act !== undefined && (!act || typeof act !== 'object' || typeof act.of !== 'function' || typeof act.take !== 'function'
      || (act.release !== undefined && typeof act.release !== 'function'))) return refuse(id, 'act must be { of(S), take(S, x), release(S) }');
  // The files a step needs, for the show's fetch ahead (core/media-plan.js):
  // need(st) a short string from a step's controls (or undefined), and
  // files(need, env) the files that need asks for on this machine.
  const assets = def.assets;
  if (assets !== undefined && (!assets || typeof assets !== 'object' || typeof assets.need !== 'function'
      || typeof assets.files !== 'function')) return refuse(id, 'assets must be { need(st), files(need, env) }');
  const shared = [], mine = [];
  for (const k in state) (machine.indexOf(k) >= 0 ? mine : shared).push(k);
  const scene = Object.freeze({
    id, label: typeof def.label === 'string' && def.label ? def.label : id,
    slot, onKey, hidden: def.hidden === true, pageThread: def.pageThread === true,
    state: Object.freeze(state), ranges: Object.freeze(ranges),
    machine: Object.freeze(machine), sharedKeys: Object.freeze(shared), machineKeys: Object.freeze(mine),
    controls: def.controls || null, room: def.room || null, act: act || null, assets: assets || null, load: def.load
  });
  SCENES.push(scene);
  return scene;
}

// The address's choice of hidden scenes (platform/scene-address.js): a list
// of ids, or 'all'. Only before the registry is first read.
export function enableScenes(ids) {
  if (active || !Array.isArray(ids)) return;
  for (const raw of ids) {
    const id = String(raw).trim();
    if (id === 'all') enableAll = true;
    else if (id) enabled.add(id);
  }
}

// The scenes on this page, in manifest order: every definition that is not
// hidden, and the hidden ones the address named. Fixed the first time it is
// read, so the schema, the store, the drawer and main.js all see one list.
export function activeScenes() {
  if (!active) active = Object.freeze(SCENES.filter(s => !s.hidden || enableAll || enabled.has(s.id)));
  return active;
}
export const sceneProblems = () => problems.slice();
export const sceneById = id => activeScenes().find(s => s.id === id) || null;
// Whether any scene on this page needs the page's thread (main.js keeps the
// engine there for this load, as it does for a follower).
export const scenesNeedPage = () => activeScenes().some(s => s.pageThread);

// ---------- the context a scene's rows are handed ----------
// save writes the session as any row's set() does (store.js save) and, when
// any scene has machine keys, their own record too. now is the room's clock
// in ms (core/room-clock.js) inside a room, else this machine's Date.now,
// which is the same timebase: the relay answers time probes with its own
// Date.now. A moment is a stamp of now() in scene state (worldQuakeAt), and
// the picture is a function of now() minus the stamp, so a late joiner
// lands mid-moment with nothing replayed.
// acted asks the broadcast to send the scene's live act now (core/acts.js
// actChanged, handed in by gpu/scene-host.js), for a move that saves nothing.
const hooks = { save() {}, now: () => Date.now(), acted() {} };
export function setSceneHooks(h) {
  if (h && typeof h.save === 'function') hooks.save = h.save;
  if (h && typeof h.now === 'function') hooks.now = h.now;
  if (h && typeof h.acted === 'function') hooks.acted = h.acted;
}
export const sceneCtx = Object.freeze({ save: () => hooks.save(), now: () => hooks.now(), acted: () => hooks.acted() });

// Every active scene's rows, built once for core/schema.js. Each row gets
// its scene's section when it names none; the scene's switch row (<id>On,
// a toggle the drawer carries in the section's header) is added at the
// front when the scene did not write one; and a row whose id is one of the
// scene's machine keys is marked machine, which presets.js machineControl
// reads, so no recall, step or followed broadcast moves it.
export function sceneControls() {
  if (controls) return controls;
  controls = [];
  for (const sc of activeScenes()) {
    let rows = [];
    if (sc.controls) {
      try { rows = sc.controls(sceneCtx) || []; } catch (e) { console.warn('[scenes] ' + sc.id + ': its controls threw', e); rows = []; }
    }
    if (!rows.some(r => r && r.id === sc.onKey)) {
      const k = sc.onKey;
      rows.unshift({ id: k, label: 'On', kind: 'toggle', def: sc.state[k],
                     get: S => !!S[k], set: (S, on) => { S[k] = !!on; sceneCtx.save(); } });
    }
    for (const r of rows) {
      if (!r || typeof r !== 'object' || typeof r.id !== 'string') continue;
      if (!r.section) r.section = sc.id;
      if (sc.machine.indexOf(r.id) >= 0) r.machine = true;
      r.scene = sc.id;
      controls.push(r);
    }
  }
  return controls;
}
// Their drawer sections, one per scene, titled with its label.
export function sceneSections() {
  if (!sections) sections = activeScenes().map(sc => ({ id: sc.id, title: sc.label }));
  return sections;
}

// ---------- state, for core/store.js ----------
// Plain functions over S and a record, so the store's loops stay one line
// each and the store never needs to know what a scene is.

// Seeds every field not already on S with its default (store.js load,
// beside the old layers' seeds).
export function sceneInit(S) {
  for (const sc of activeScenes()) {
    for (const k in sc.state) if (typeof S[k] !== typeof sc.state[k]) S[k] = sc.state[k];
  }
}
// Copies the shared state (everything but machine keys) onto out, after
// whatever is already there, and returns out. With no scenes it adds
// nothing, so the extra record and the snapshot are exactly as they were.
export function sceneStateInto(S, out) {
  const list = activeScenes();
  for (let i = 0; i < list.length; i++) {
    const keys = list[i].sharedKeys;
    for (let j = 0; j < keys.length; j++) out[keys[j]] = S[keys[j]];
  }
  return out;
}
function takeInto(S, sc, x, keys) {
  for (let j = 0; j < keys.length; j++) {
    const k = keys[j], v = x[k], d = sc.state[k];
    if (typeof v !== typeof d) continue;
    const r = sc.ranges[k];
    if (typeof d === 'number') {
      if (!Number.isFinite(v)) continue;
      S[k] = r ? (v < r[0] ? r[0] : v > r[1] ? r[1] : v) : v;
    } else if (typeof d === 'string') {
      if (r && r.indexOf(v) < 0) continue;
      S[k] = v.length > SCENE_STR_MAX ? v.slice(0, SCENE_STR_MAX) : v;
    } else S[k] = v;
  }
}
// Takes the shared state from a record (the extra record at boot or from
// another tab, a preset, a step's scene, a followed broadcast's v1extra):
// only well-formed fields of the right type, clamped; anything missing
// leaves S as it is. Machine keys are never read from here.
export function sceneApply(S, x) {
  if (!x || typeof x !== 'object') return;
  const list = activeScenes();
  for (let i = 0; i < list.length; i++) takeInto(S, list[i], x, list[i].sharedKeys);
}
// The machine keys' own record, and its reading back (store.js).
export const sceneHasMachine = () => activeScenes().some(s => s.machineKeys.length > 0);
export function sceneMachineOf(S) {
  const o = {};
  for (const sc of activeScenes()) for (const k of sc.machineKeys) o[k] = S[k];
  return o;
}
export function sceneMachineApply(S, x) {
  if (!x || typeof x !== 'object') return;
  for (const sc of activeScenes()) takeInto(S, sc, x, sc.machineKeys);
}
