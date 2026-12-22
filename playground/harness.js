// The playground's host: one page, one or more scenes (scenes/<id>/), and
// nothing else of the app. It gives each scene what the scene contract
// promises (scenes/README.md) and no more:
//
//   device, format       a WebGPU device of its own and the canvas's format
//   S                    the scenes' state alone, seeded from each definition's
//                        defaults, then from this page's saved record, plus
//                        W, H (css px) and edgeInset 0 (no drawer here)
//   save()               writes this page's record (localStorage
//                        'playground.<name>', never the app's)
//   clock.now()          this machine's Date.now (no room clock here)
//   target({ depth, scale })   the app's own (gpu/scene-target.js)
//   wake()               nothing to do: the loop draws every frame
//   room                 the app's room bus (core/room-bus.js) with no link:
//                        a room of one, this page; sends go nowhere
//   acted()              nothing: there is no broadcast to send an act on
//   audio                { context(), out() }: an AudioContext of its own,
//                        made (or resumed) on the page's first click or key,
//                        as browsers require; out() is a master gain whose
//                        volume and mute sit at the foot of the panel
//                        (null headless)
//   platform             a small honest stand-in: canvas, dpr, width, height
//                        (css px), coarse, now(), setCursor(), hidden(),
//                        pageSearch (headless: now() and dpr alone)
//   text                 the app's own text renderer (gpu/text-atlas.js),
//                        with no Line width setting and no smart breaks
//                        (the app hands it those from its own state)
// and each frame: resize, update, ui (playground/pointer-ui.js: presses on
// the picture, and ui.dl / ui.text, the app's draw list and text, drawn by
// the app's UI renderer, gpu/ui-renderer.js, over the scenes), encode,
// draw, composited on black: a page's own under-drawings (addUnder), the
// 'under' scenes, then the 'over' ones, each in the page's order, then the
// draw list.
//
// It never imports main.js, the store, a schema file, the drawer, the
// broadcast or any old layer (tools/playground.test.mjs walks the graph).
//
// A page is two lines (playground/toss.html):
//   <script type="module">import { playground } from './harness.js';
//   playground({ name: 'toss', scenes: ['toss'] });</script>
//
// Each scene is switched on as the page opens (through its own On row, so a
// stamp it makes on the way is made). Every other control comes back as it
// was left; Reset puts the defaults back.
import { enableScenes, activeScenes, sceneProblems, sceneApply, sceneMachineApply, setSceneHooks } from '../core/scenes.js';
import { busOpen } from '../core/room-bus.js';
import { makeTarget } from '../gpu/scene-target.js';
import { createText } from '../gpu/text-atlas.js';
import { createUIRenderer } from '../gpu/ui-renderer.js';
import { DrawList } from '../ui/drawlist.js';
import { createPointerUI } from './pointer-ui.js';
import { buildPanel, injectStyle, showError } from './panel.js';

const BUILD = 'playground';

// Imports each scene's definition, in this order, and returns them.
export async function loadScenes(ids) {
  enableScenes(['all']);
  for (const id of ids) {
    try { await import('../scenes/' + id + '/def.js'); }
    catch (e) { throw new Error('scenes/' + id + '/def.js would not load: ' + (e && e.message ? e.message : e)); }
  }
  const list = activeScenes();
  return ids.map(id => {
    const sc = list.find(s => s.id === id);
    if (!sc) throw new Error('scene ' + id + ' was refused: ' + (sceneProblems().join('; ') || 'not defined'));
    return sc;
  });
}

// The rows a scene's controls make, with its On switch at the front when it
// wrote none (as core/scenes.js sceneControls does for the drawer).
function rowsOf(sc, rctx) {
  let rows = [];
  if (sc.controls) {
    try { rows = sc.controls(rctx) || []; } catch (e) { console.warn('[playground] ' + sc.id + ': its controls threw', e); rows = []; }
  }
  rows = rows.filter(r => r && typeof r === 'object' && typeof r.id === 'string');
  if (!rows.some(r => r.id === sc.onKey)) {
    const k = sc.onKey;
    rows.unshift({ id: k, label: 'On', kind: 'toggle', def: sc.state[k],
                   get: S => !!S[k], set: (S, on) => { S[k] = !!on; rctx.save(); } });
  }
  return rows;
}

// The host, with no DOM: the browser page below and the headless shots
// (tools/playground-shots.mjs) both drive this.
//   opts: { name, scenes (definitions), device, format, now?, storage?,
//           platform?, audio?, start? (first-open values, e.g. a part's
//           switch; applied only to keys the scene has) }
export function createHarness(opts) {
  const { device, format } = opts;
  const scenes = opts.scenes;
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const key = 'playground.' + opts.name;
  const store = opts.storage || null;
  const start = opts.start || {};
  const S = { W: 1, H: 1, edgeInset: 0 };

  // ---------- state ----------
  let saveTimer = 0;
  function record() {
    const o = {};
    for (const sc of scenes) for (const k in sc.state) o[k] = S[k];
    return o;
  }
  function flush() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
    if (!store) return;
    try { store.setItem(key, JSON.stringify(record())); } catch (e) { console.warn('[playground] could not save', e); }
  }
  function save() {
    if (!store || saveTimer) return;
    saveTimer = setTimeout(flush, 150);
  }
  function defaults() {
    for (const sc of scenes) for (const k in sc.state) S[k] = sc.state[k];
    for (const k in start) {
      const sc = scenes.find(s => k in s.state);
      if (sc && typeof start[k] === typeof sc.state[k]) S[k] = start[k];
    }
  }
  defaults();
  let saved = null;
  if (store) { try { saved = JSON.parse(store.getItem(key) || 'null'); } catch (e) { saved = null; } }
  // The registry's own readers: right types only, ranges clamped, machine
  // keys from the same record (this page's alone).
  if (saved) { sceneApply(S, saved); sceneMachineApply(S, saved); }

  // A scene that reaches for core/scenes.js sceneCtx gets this page's.
  const rctx = Object.freeze({ save, now, acted() {} });
  setSceneHooks(rctx);

  const rows = new Map();
  for (const sc of scenes) rows.set(sc.id, rowsOf(sc, rctx));
  function switchOn() {
    for (const sc of scenes) {
      if (S[sc.onKey] === true) continue;
      const r = rows.get(sc.id).find(x => x.id === sc.onKey);
      try { if (r && r.set) r.set(S, true); } catch (e) { console.warn('[playground] ' + sc.id + ': its On row threw', e); }
      S[sc.onKey] = true;
    }
    save();
  }
  switchOn();

  // ---------- hosts ----------
  const pointer = createPointerUI();
  // The app's text and its UI renderer, for ctx.text and ui.dl. A page
  // with no 2D canvas to rasterise glyphs in gets neither, and says so.
  const platform = opts.platform || { now: () => performance.now(), dpr: 1, width: 1, height: 1 };
  let text = null, uiR = null;
  const dl = new DrawList(4096);
  try {
    text = createText(device, platform);
    uiR = createUIRenderer(device, format, text);
    pointer.dl = dl; pointer.text = text;
  } catch (e) { text = null; uiR = null; console.warn('[playground] no text renderer here (no OffscreenCanvas?); ctx.text and ui.dl are null', e); }
  const unders = [];
  let pw = 0, ph = 0, dpr = 1;
  const ready = [];
  const hosts = scenes.map((sc, order) => {
    const h = { scene: sc, order, inst: null, stage: 1, uiDead: false, targets: [], room: null, error: null };
    const fail = (where, e) => {
      if (h.stage === 3) return;
      h.stage = 3; h.error = where + ': ' + (e && e.message ? e.message : e);
      console.error('[playground] ' + sc.id + ' ' + where + ' failed; the scene is set aside for this page', e);
    };
    h.fail = fail;
    if (sc.room) {
      const r = sc.room;
      const pass = (name, a, b) => {
        try { if (typeof r[name] === 'function') r[name](a, b); } catch (e) { console.error('[playground] ' + sc.id + ' room.' + name, e); }
        if (h.stage === 2 && h.inst && typeof h.inst[name] === 'function') { try { h.inst[name](a, b); } catch (e) { fail(name, e); } }
      };
      try {
        h.room = busOpen(sc.id, { types: Array.isArray(r.types) ? r.types : [], presence: Array.isArray(r.presence) ? r.presence : [],
          take: (m, from) => pass('take', m, from), join: m => pass('join', m), leave: m => pass('leave', m) });
      } catch (e) { console.error('[playground] ' + sc.id + ': its room could not open', e); }
    }
    const ctx = Object.freeze({
      id: sc.id, device, format, platform, text,
      S, save, acted() {}, clock: Object.freeze({ now }),
      audio: opts.audio || null, room: h.room, wake() {},
      target(o) {
        const t = makeTarget(device, format, o);
        h.targets.push(t);
        if (pw) t.resize(pw, ph);
        return t;
      }
    });
    let p;
    try { p = sc.load('?v=' + BUILD); } catch (e) { fail('load', e); }
    ready.push(Promise.resolve(p).then(mod => {
      if (h.stage !== 1) return;
      if (!mod || typeof mod.create !== 'function') throw new Error('its gpu.js exports no create(ctx)');
      return Promise.resolve(mod.create(ctx)).then(made => {
        if (!made || typeof made.update !== 'function' || typeof made.draw !== 'function') throw new Error('create(ctx) must return update and draw');
        h.inst = made; h.stage = 2;
        if (pw && made.resize) { try { made.resize(pw, ph, dpr); } catch (e) { fail('resize', e); } }
      });
    }).catch(e => fail('load', e)));
    return h;
  });
  const drawOrder = hosts.slice().sort((a, b) => (a.scene.slot === b.scene.slot ? a.order - b.order : a.scene.slot === 'under' ? -1 : 1));
  const call = (h, name, fn) => { if (h.stage === 2 && h.inst[name]) { try { fn(h.inst); } catch (e) { h.fail(name, e); } } };

  const clear = { r: 0, g: 0, b: 0, a: 1 };
  const att = { view: null, loadOp: 'clear', storeOp: 'store', clearValue: clear };
  const passDesc = { label: 'playground.screen', colorAttachments: [att] };

  const harness = {
    S, scenes, rows: id => rows.get(id) || [], pointer, storageKey: key, text, device, format,
    // A page's own drawing beneath every scene (a stand-in for an app layer
    // the page does not load): fn(pass, S, pw, ph, dpr), once a frame.
    addUnder(fn) { unders.push(fn); },
    ready: Promise.all(ready),
    status: () => hosts.map(h => ({ id: h.scene.id, stage: ['', 'loading', 'running', 'set aside'][h.stage], error: h.error, uiDead: h.uiDead })),
    save, flush,
    // Every value back to its definition's default (and the page's start),
    // the scenes switched on again.
    reset() {
      if (store) { try { store.removeItem(key); } catch (e) {} }
      defaults();
      for (const sc of scenes) S[sc.onKey] = false;
      switchOn();
    },
    // device px, the device pixel ratio, and the css size
    resize(w, h, d, cssW, cssH) {
      w = Math.max(1, w | 0); h = Math.max(1, h | 0);
      S.W = cssW || w / (d || 1); S.H = cssH || h / (d || 1);
      if (w === pw && h === ph && d === dpr) return;
      pw = w; ph = h; dpr = d || 1;
      platform.dpr = dpr;
      if (uiR) uiR.resize(pw, ph, dpr);
      for (const x of hosts) {
        for (const t of x.targets) t.resize(pw, ph);
        call(x, 'resize', i => i.resize(pw, ph, dpr));
      }
    },
    busy: () => hosts.some(h => h.stage === 1 || (h.stage === 2 && h.inst.busy && (() => { try { return !!h.inst.busy(); } catch (e) { return false; } })())),
    // One frame into view: t in ms, dt in s. extra(encoder), if given, runs
    // after the scenes' pass and before the submit (a read back).
    frame(view, t, dt, extra) {
      for (const h of hosts) call(h, 'update', i => i.update(t, dt, 0));
      if (text) text.tick(4);
      dl.reset(S.W, S.H);
      pointer.begin(t, dt, S.W, S.H);
      for (const h of hosts) {
        if (h.uiDead || h.stage !== 2 || !h.inst.ui) continue;
        try { h.inst.ui(pointer, null); } catch (e) {
          h.uiDead = true;
          console.warn('[playground] ' + h.scene.id + ': its ui hook threw; that hook is set aside, the scene draws on', e);
        }
      }
      pointer.end();
      const enc = device.createCommandEncoder({ label: 'playground.frame' });
      for (const h of hosts) call(h, 'encode', i => i.encode(enc));
      att.view = view;
      const pass = enc.beginRenderPass(passDesc);
      for (const fn of unders) { try { fn(pass, S, pw, ph, dpr); } catch (e) { console.error('[playground] page drawing', e); } }
      for (const h of drawOrder) call(h, 'draw', i => i.draw(pass));
      if (uiR && dl.count > 0) uiR.draw(pass, dl, null);
      pass.end();
      att.view = null;
      if (extra) extra(enc);
      device.queue.submit([enc.finish()]);
    }
  };
  return harness;
}

// ---------- the browser page ----------
// opts: { name, scenes: [ids], start?, title? } -> the harness, plus
// onFrame(fn(t, dt)) for a page's own extras, panel, canvas.
export async function playground(opts) {
  injectStyle();
  document.title = (opts.title || opts.name) + ' · playground';
  const canvas = document.createElement('canvas');
  canvas.className = 'pg-canvas';
  document.body.appendChild(canvas);
  if (!navigator.gpu) { showError('This browser has no WebGPU.'); return null; }
  let defs;
  try { defs = await loadScenes(opts.scenes); } catch (e) { showError(e.message); throw e; }
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) { showError('No WebGPU adapter.'); return null; }
  const device = await adapter.requestDevice();
  device.lost.then(i => showError('The GPU device was lost: ' + (i && i.message)));
  device.addEventListener('uncapturederror', e => console.error('[playground] GPU error:', e.error && e.error.message));
  const format = navigator.gpu.getPreferredCanvasFormat();
  const gctx = canvas.getContext('webgpu');
  gctx.configure({ device, format, alphaMode: 'opaque' });

  const platform = {
    canvas, coarse: matchMedia('(pointer: coarse)').matches,
    dpr: 1, width: 0, height: 0,
    now: () => performance.now(),
    setCursor(kind) { if (canvas.style.cursor !== kind) canvas.style.cursor = kind; },
    hidden: () => document.hidden,
    pageSearch: location.search
  };
  // The sound: one AudioContext and a master gain for the whole page. A
  // scene may ask for it at any time; it is suspended until the first
  // click or key, which makes or resumes it. Volume and mute are kept.
  const AUDIO_KEY = 'playground.audio';
  let level = { volume: 0.8, mute: false };
  try { level = Object.assign(level, JSON.parse(localStorage.getItem(AUDIO_KEY) || '{}')); } catch (e) {}
  let actx = null, master = null;
  const gainNow = () => (level.mute ? 0 : Math.max(0, Math.min(1, +level.volume || 0)));
  const audio = Object.freeze({
    context() {
      if (!actx) {
        actx = new AudioContext();
        master = actx.createGain();
        master.gain.value = gainNow();
        master.connect(actx.destination);
      }
      return actx;
    },
    out() { audio.context(); return master; }
  });
  const wakeSound = () => {
    try { const c = audio.context(); if (c.state !== 'running') c.resume().catch(() => {}); } catch (e) { console.warn('[playground] no sound', e); }
  };
  addEventListener('pointerdown', wakeSound, true);
  addEventListener('keydown', wakeSound, true);
  const sound = {
    get volume() { return level.volume; },
    get mute() { return level.mute; },
    get state() { return actx ? actx.state : 'not started'; },
    set(v) {
      Object.assign(level, v);
      try { localStorage.setItem(AUDIO_KEY, JSON.stringify(level)); } catch (e) {}
      if (master) master.gain.setTargetAtTime(gainNow(), actx.currentTime, 0.03);
    }
  };
  const h = createHarness({ name: opts.name, scenes: defs, device, format, storage: localStorage, platform, audio, start: opts.start });
  h.canvas = canvas;
  h.pointer.attach(canvas);
  addEventListener('pagehide', () => h.flush());
  const extras = [];
  h.onFrame = fn => { extras.push(fn); };
  h.sound = sound;
  h.panel = buildPanel(h, { title: opts.title || opts.name, sound });

  let last = performance.now();
  function loop(t) {
    const d = Math.min(window.devicePixelRatio || 1, 2);
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    const w = Math.max(1, Math.round(cw * d)), hh = Math.max(1, Math.round(ch * d));
    if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; }
    platform.dpr = d; platform.width = cw; platform.height = ch;
    h.resize(w, hh, d, cw, ch);
    const dt = Math.min(0.1, Math.max(0, (t - last) / 1000));
    last = t;
    h.frame(gctx.getCurrentTexture().createView(), t, dt);
    for (const fn of extras) { try { fn(t, dt); } catch (e) { console.error('[playground] page extra', e); } }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  return h;
}
