// The iPad's faders, kept by hand in lists that must agree (see
// documents/magic-schoolbus-architecture-review.md, 2a):
//   controller.html   FADERS, each row with its Defaults place (reset), and the gear's RES and glide sliders
//   platform/presentation-receiver.js   CTL_IDS, AUDIO_CTL, FINALE, the status report's short keys
//   core/journey.js   LIVE_AUDIO
// Each id the controller sends is routed on the laptop, each route is a real
// control, the laptop reports every fader back under the key the controller
// reads, Defaults has a place for every fader, and every audio fader's
// controls ride with the operator on a LIVE AUDIO step. Read from the source
// files; the controls themselves from core/schema.js.
//
// And the declared path beside them (core/remote-controls.js): a schema row
// marked remote: { audio, live } needs none of those lists. A scene of this
// test's own carries marked, unmarked and malformed rows, and the real
// receiver (platform/presentation-receiver.js, on stand-in sockets) is
// driven with them: a marked control is accepted, reported in sl.rc and held
// as live audio when it says so; anything unmarked is still refused.
//
//   node --test tools/show-controls.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// the browser stand-ins (as tools/presenting.test.mjs), for core/schema.js
const noop = () => {};
const any = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : any, apply: () => any, construct: () => any, set: () => true });
const ls = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true,
  value: { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: () => null, length: 0 } });
globalThis.window ??= globalThis; globalThis.addEventListener ??= noop; globalThis.removeEventListener ??= noop; globalThis.dispatchEvent ??= () => true;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: noop });
globalThis.document ??= any; globalThis.requestAnimationFrame ??= noop;
globalThis.location ??= { search: '', hostname: 'localhost', href: 'http://localhost/' };
for (const k of ['AudioContext', 'Worker', 'BroadcastChannel', 'ResizeObserver', 'Image', 'Audio', 'OffscreenCanvas', 'MessageChannel', 'AudioWorkletNode', 'GainNode', 'OscillatorNode', 'MediaStream', 'IntersectionObserver', 'MutationObserver', 'PointerEvent', 'KeyboardEvent', 'CustomEvent', 'FontFace', 'screen', 'visualViewport']) globalThis[k] ??= any;
// The probe scene, defined before core/schema.js reads the registry, as a
// scene's def.js is. Its rows: LEVEL marked audio and live, GLOW marked
// visual, QUIET unmarked, ODD with a malformed mark, RES a machine key
// marked remote.
const { defineScene, sceneStateInto } = await import('../core/scenes.js');
const probeRow = (ctx, id, remote) => Object.assign({
  id, label: id, kind: 'slider', min: 0, max: 100, step: 1, def: 50,
  get: S => Math.round(S[id] * 100),
  set: (S, pos) => { S[id] = Math.max(0, Math.min(100, pos)) / 100; ctx.save(); },
  formatAt: pos => pos + '%'
}, remote === undefined ? {} : { remote });
defineScene({
  id: 'rprobe', label: 'Remote probe', slot: 'under',
  state: { rprobeOn: false, rprobeLevel: 0.5, rprobeGlow: 0.5, rprobeQuiet: 0.5, rprobeOdd: 0.5, rprobeRes: 0.5 },
  ranges: { rprobeLevel: [0, 1], rprobeGlow: [0, 1], rprobeQuiet: [0, 1], rprobeOdd: [0, 1], rprobeRes: [0, 1] },
  machine: ['rprobeRes'],
  controls: ctx => [
    probeRow(ctx, 'rprobeLevel', { audio: true, live: true }),
    probeRow(ctx, 'rprobeGlow', {}),
    probeRow(ctx, 'rprobeQuiet'),
    probeRow(ctx, 'rprobeOdd', { audio: 'yes' }),
    probeRow(ctx, 'rprobeRes', {})
  ],
  load: () => Promise.resolve({ create: () => ({}) })
});
const { byId, CONTROLS } = await import('../core/schema.js');
const { remoteMark } = await import('../core/remote-controls.js');
const { machineControl } = await import('../core/presets.js');
const { LIVE_AUDIO: LIVE_NOW } = await import('../core/journey.js');
const { S } = await import('../js/state.js');

const src = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const ctl = src('controller.html'), rcv = src('platform/presentation-receiver.js'), jr = src('core/journey.js');
// the text from the start marker to the end marker after it, both required
const block = (text, start, end, file) => {
  const a = text.indexOf(start);
  assert.ok(a >= 0, file + ': "' + start + '" not found');
  const b = text.indexOf(end, a + start.length);
  assert.ok(b > a, file + ': no "' + end + '" after "' + start + '"');
  return text.slice(a, b);
};
const quoted = t => [...t.matchAll(/'(\w+)'/g)].map(m => m[1]);

// ---- controller.html ----
const fadersSrc = block(ctl, 'const FADERS = [', '\n  ];', 'controller.html');
// key is left out on a fader that follows a marked control by its id (sl.rc)
const FADERS = [...fadersSrc.matchAll(/\{ id: '(\w+)',(?: key: '(\w+)',)? label: '([^']+)'[^}]*?max: (\d+)(?:, def: (\d+))?(?:, reset: (\d+))?/g)]
  .map(m => ({ id: m[1], key: m[2] || null, label: m[3], max: +m[4],
               def: m[5] === undefined ? undefined : +m[5], reset: m[6] === undefined ? undefined : +m[6] }));
// Defaults puts each fader at its row's reset, or its def when it names none
// (controller.html, the defaults button)
const SHOW_DEFAULTS = Object.fromEntries(FADERS.map(f => [f.id, f.reset !== undefined ? f.reset : f.def]));
// Defaults' places before they folded into the rows (SHOW_DEFAULTS, v3.14):
// the fold must not move one of them
const OLD_DEFAULTS = {
  lpf: 1000, hpf: 0, slideRate: 500, vol: 100,
  finaleDrone: 0, finalePiano: 0, finaleChoir: 0, finaleAmb: 0,
  finaleHum: 0, finaleSun: 0, finaleWind: 0, finaleSunLayer: 100, brushVol: 0, heartMaster: 0,
  screenGate: 100, mwtsVolume: 0, textOpacity: 95
};
// the gear's sliders beside the faders: the filters' resonance and glide
const resSrc = block(ctl, 'const RES = [', '];', 'controller.html');
const RES = [...resSrc.matchAll(/\{ id: '(\w+)', key: '(\w+)'/g)].map(m => ({ id: m[1], key: m[2] }));
const glideM = ctl.match(/const glide = \{ id: '(\w+)', key: '(\w+)'/);
assert.ok(glideM, 'controller.html: the glide slider not found');
const GLIDE = { id: glideM[1], key: glideM[2] };
// every id the controller sends as a ctl: its faders, those sliders, and the
// literal ones (play, crossfade)
const SENT = new Set([...FADERS.map(f => f.id), ...RES.map(r => r.id), GLIDE.id,
  ...[...ctl.matchAll(/queueCtl\('(\w+)'/g)].map(m => m[1]),
  ...[...ctl.matchAll(/k: 'ctl', id: '(\w+)'/g)].map(m => m[1])]);

// ---- platform/presentation-receiver.js ----
const setIn = name => new Set(quoted(block(rcv, 'const ' + name + ' = new Set([', ']);', 'presentation-receiver.js')));
const CTL_IDS = setIn('CTL_IDS'), AUDIO_CTL = setIn('AUDIO_CTL');
const finaleSrc = block(rcv, 'const FINALE = {', '\n};', 'presentation-receiver.js');
const FINALE = {};
{
  const heads = [...finaleSrc.matchAll(/^ {2}(\w+): \[/gm)];
  heads.forEach((h, i) => {
    const seg = finaleSrc.slice(h.index, i + 1 < heads.length ? heads[i + 1].index : finaleSrc.length);
    FINALE[h[1]] = [...seg.matchAll(/key: '(\w+)'/g)].map(m => m[1]);
  });
}
// the one fader that is no control: the screen gate, its own branch
const SPECIAL = new Set(rcv.includes("if (m.id === 'screenGate') {") ? ['screenGate'] : []);
// a marked control is routed by its row's mark (core/remote-controls.js)
const routed = id => CTL_IDS.has(id) || id in FINALE || SPECIAL.has(id) || remoteMark(byId(id)) !== null;
// the status report: { key: what it reads }
const slSrc = block(rcv, 'sl: { ', 'play: ', 'presentation-receiver.js').slice('sl: { '.length);
const STATUS = {};
for (const m of slSrc.matchAll(/(?:^|[{,]\s*)(\w+): ([^]*?)(?=,\s*\w+: |$)/g)) {
  const k = m[1], expr = m[2];
  const r = expr.match(/(?:get|finalePos)\('(\w+)'\)/);
  STATUS[k] = r ? r[1] : expr.includes('S.volume') ? 'vol' : expr.includes('S.screenGate') ? 'screenGate' : '?' + expr.trim();
}

// ---- core/journey.js ----
const LIVE_AUDIO = new Set(quoted(block(jr, 'export const LIVE_AUDIO = [', '];', 'core/journey.js')));

// Known on purpose, each with its reason:
// accepted from any sender, with no button on the controller today
const ROUTE_ONLY = new Set(['slideRestart']);
// held on a LIVE AUDIO step beyond the faders' own controls: the Sun layer's
// switch, so a step never takes the sun off under SUN's raised fader
const LIVE_EXTRA = new Set(['lSun']);
// a visual fader the operator rides by hand all the same (SUN: the Sun's
// Opacity and its hum's Amplitude)
const HELD_VISUAL = new Set(['finaleSunLayer']);

test('the lists were read', () => {
  assert.ok(FADERS.length >= 17, 'FADERS: ' + FADERS.length);
  assert.ok(Object.keys(SHOW_DEFAULTS).length >= 17);
  assert.ok(CTL_IDS.size && AUDIO_CTL.size && Object.keys(FINALE).length && Object.keys(STATUS).length && LIVE_AUDIO.size);
  assert.equal(RES.length, 2);
});

test('each fader is one id and one status key', () => {
  const ids = FADERS.map(f => f.id), keys = FADERS.filter(f => f.key).map(f => f.key);
  assert.equal(new Set(ids).size, ids.length, 'a fader id twice');
  assert.equal(new Set(keys).size, keys.length, 'a status key twice');
});

test('Defaults has a place for every fader, and the fold moved none', () => {
  for (const f of FADERS) {
    const v = SHOW_DEFAULTS[f.id];
    assert.ok(typeof v === 'number', f.id + ' (' + f.label + ') has neither reset nor def: Defaults would set it to undefined');
    assert.ok(v >= 0 && v <= f.max, f.id + ': default ' + v + ' outside 0..' + f.max);
  }
  for (const [id, v] of Object.entries(OLD_DEFAULTS)) {
    assert.ok(FADERS.some(f => f.id === id), 'the fader ' + id + ' is gone from FADERS');
    assert.equal(SHOW_DEFAULTS[id], v, id + ': Defaults now puts it at ' + SHOW_DEFAULTS[id] + ', it was ' + v);
  }
  assert.ok(!ctl.includes('const SHOW_DEFAULTS'), 'controller.html keeps a second Defaults list beside FADERS');
});

test('every id the controller sends is routed on the laptop', () => {
  for (const id of SENT) assert.ok(routed(id), id + ' is sent by controller.html but platform/presentation-receiver.js drops it');
});

test('every ctl route has a sender', () => {
  for (const id of CTL_IDS) assert.ok(SENT.has(id) || ROUTE_ONLY.has(id), 'CTL_IDS has ' + id + ', which controller.html never sends');
  for (const id of Object.keys(FINALE)) assert.ok(SENT.has(id), 'FINALE has ' + id + ', which controller.html never sends');
});

test('every routed id is a real control', () => {
  for (const id of CTL_IDS) assert.ok(byId(id), 'CTL_IDS: ' + id + ' is no control');
  for (const [id, keys] of Object.entries(FINALE)) {
    assert.ok(keys.length, 'FINALE.' + id + ' moves nothing');
    for (const k of keys) assert.ok(byId(k), 'FINALE.' + id + ': ' + k + ' is no control');
  }
  for (const id of LIVE_AUDIO) assert.ok(byId(id), 'LIVE_AUDIO: ' + id + ' is no control');
  for (const [k, id] of Object.entries(STATUS)) {
    if (id in FINALE || SPECIAL.has(id)) continue;
    assert.ok(byId(id), 'status ' + k + ' reads ' + id + ', which is no control');
  }
  for (const id of AUDIO_CTL) assert.ok(CTL_IDS.has(id) || id in FINALE, 'AUDIO_CTL: ' + id + ' has no route');
});

test('the laptop reports every fader under the key the controller reads', () => {
  for (const f of [...FADERS.filter(f => f.key), ...RES, GLIDE]) {
    assert.ok(f.key in STATUS, 'the status report has no ' + f.key + ' (' + f.id + '): the iPad fader would not follow the laptop');
    assert.equal(STATUS[f.key], f.id, 'status ' + f.key + ' reads ' + STATUS[f.key] + ', the controller files it under ' + f.id);
  }
  const read = new Set([...FADERS, ...RES, GLIDE].map(f => f.key));
  for (const k of Object.keys(STATUS)) assert.ok(read.has(k), 'status ' + k + ' is read by no controller slider');
  // a fader with no short key follows its control by id in sl.rc, which
  // holds the marked controls alone
  for (const f of FADERS.filter(f => !f.key)) {
    assert.ok(remoteMark(byId(f.id)), f.id + ' (' + f.label + ') has no short key and its control carries no remote mark: the laptop would neither take it nor report it');
  }
  assert.ok(rcv.includes('rc: remotePositions(REMOTE, S)'), 'the status report has no rc map');
  assert.ok(/f\.key \? sl\[f\.key\] : rc\[f\.id\]/.test(ctl), 'controller.html: a fader with no key does not read sl.rc');
});

test('every audio fader rides with the operator on a LIVE AUDIO step, and nothing else does', () => {
  const held = new Set(LIVE_EXTRA);
  for (const id of [...AUDIO_CTL, ...HELD_VISUAL]) {
    const ctlIds = id in FINALE ? FINALE[id] : [id];
    for (const c of ctlIds) {
      assert.ok(LIVE_AUDIO.has(c), (id === c ? id : id + ' (' + c + ')') + ' is not in core/journey.js LIVE_AUDIO: a LIVE AUDIO step would take it from the hand');
      held.add(c);
    }
  }
  for (const c of LIVE_AUDIO) assert.ok(held.has(c), 'LIVE_AUDIO has ' + c + ', which no audio fader moves');
});

// ---- the declared path, driven through the real receiver ----
// Stand-in sockets: the receiver opens a follow socket per path for the
// iPad's words and a broadcast socket per path for its status; nothing
// leaves this process. Its timers are kept, not run.
const sockets = [];
class FakeSocket {
  constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
  send(text) { if (text !== 'ping') this.sent.push(JSON.parse(text)); }
  close() {}
}
globalThis.WebSocket = FakeSocket;
const { initPresentationReceiver } = await import('../platform/presentation-receiver.js');
{
  const realInterval = globalThis.setInterval;
  const was = globalThis.location.search;
  globalThis.setInterval = () => 0;
  globalThis.location.search = '?presentation=show-controls-test';
  try { initPresentationReceiver({ key: 'test' }); }
  finally { globalThis.setInterval = realInterval; globalThis.location.search = was; }
}
let wordN = 0;
const word = m => {
  const data = JSON.stringify({ t: 'word', src: 'show-controls-test', n: ++wordN, ...m });
  for (const s of sockets.filter(s => s.url.includes('role=follow'))) s.onmessage({ data });
};
const lastStatus = () => {
  const out = sockets.filter(s => s.url.includes('role=broadcast')).flatMap(s => s.sent).filter(m => m.k === 'step');
  return out.length ? out[out.length - 1] : null;
};

test('the receiver opened on stand-in sockets', () => {
  assert.ok(sockets.some(s => s.url.includes('role=follow')) && sockets.some(s => s.url.includes('role=broadcast')));
});

test('a marked scene control is accepted and reported back by id', () => {
  word({ k: 'ctl', id: 'rprobeLevel', v: 80 });
  assert.equal(S.rprobeLevel, 0.8, 'the receiver did not take rprobeLevel');
  word({ k: 'ctl', id: 'rprobeGlow', v: 30 });
  assert.equal(S.rprobeGlow, 0.3, 'the receiver did not take rprobeGlow');
  // a slider's own range and step hold: 140 clamps to 100, 42.4 snaps to 42
  word({ k: 'ctl', id: 'rprobeGlow', v: 140 });
  assert.equal(S.rprobeGlow, 1);
  word({ k: 'ctl', id: 'rprobeGlow', v: 42.4 });
  assert.equal(S.rprobeGlow, 0.42);
  const st = lastStatus();
  assert.ok(st && st.sl && st.sl.rc, 'the status report carries no rc map');
  assert.equal(st.sl.rc.rprobeLevel, 80);
  assert.equal(st.sl.rc.rprobeGlow, 42);
  // the old short keys are all still there beside it
  for (const k of Object.keys(STATUS)) assert.ok(k in st.sl, 'the status report lost ' + k);
  // the map holds the marked controls alone
  for (const id of Object.keys(st.sl.rc)) assert.ok(remoteMark(byId(id)), 'rc reports ' + id + ', which carries no mark');
  assert.ok(!('rprobeQuiet' in st.sl.rc) && !('rprobeOdd' in st.sl.rc));
});

test('a marked control is live audio when it says so, and bypassed as audio when it says so', () => {
  assert.ok(LIVE_NOW.includes('rprobeLevel'), 'core/journey.js LIVE_AUDIO did not gain rprobeLevel (remote.live)');
  assert.ok(!LIVE_NOW.includes('rprobeGlow'), 'rprobeGlow is no live fader, but LIVE_AUDIO holds it');
  for (const id of LIVE_AUDIO) assert.ok(LIVE_NOW.includes(id), 'LIVE_AUDIO lost ' + id);
  S.presentBypassAudio = true;
  try {
    word({ k: 'ctl', id: 'rprobeLevel', v: 10 });
    assert.equal(S.rprobeLevel, 0.8, 'Bypass live show audio let an audio-marked control through');
    word({ k: 'ctl', id: 'rprobeGlow', v: 10 });
    assert.equal(S.rprobeGlow, 0.1, 'Bypass live show audio dropped a visual control');
  } finally { S.presentBypassAudio = false; }
});

test('negative: an unmarked, malformed or unknown id is still refused', () => {
  S.rprobeQuiet = 0.5; S.rprobeOdd = 0.5;
  word({ k: 'ctl', id: 'rprobeQuiet', v: 90 });
  assert.equal(S.rprobeQuiet, 0.5, 'an unmarked scene control was taken from the iPad');
  word({ k: 'ctl', id: 'rprobeOdd', v: 90 });
  assert.equal(S.rprobeOdd, 0.5, 'a control with a malformed mark was taken from the iPad');
  assert.equal(remoteMark(byId('rprobeOdd')), null);
  word({ k: 'ctl', id: 'rprobeNoSuchThing', v: 90 });
  assert.ok(!('rprobeNoSuchThing' in S), 'an unknown id reached S');
  // an old control that is in no list and carries no mark stays refused
  const fo = byId('fieldOpacity');
  assert.ok(fo && !CTL_IDS.has('fieldOpacity') && !remoteMark(fo));
  const before = fo.get(S);
  word({ k: 'ctl', id: 'fieldOpacity', v: before === 0 ? 50 : 0 });
  assert.equal(fo.get(S), before, 'fieldOpacity, unmarked and in no list, was taken from the iPad');
  // only sliders and toggles can be marked
  assert.equal(remoteMark({ id: 'x', kind: 'segment', remote: {}, get() {}, set() {} }), null);
  assert.equal(remoteMark({ id: 'x', kind: 'slider', remote: true, get() {}, set() {} }), null);
  assert.equal(remoteMark({ id: 'x', kind: 'slider', remote: { loud: true }, get() {}, set() {} }), null);
  // no old row is marked: every existing fader keeps its old path
  for (const c of CONTROLS) if (!c.scene) assert.equal(c.remote, undefined, c.id + ' carries a remote mark: the old faders keep their old lists');
});

test('negative: a marked machine setting is moved here alone, never synced', () => {
  const res = byId('rprobeRes');
  assert.ok(res && remoteMark(res), 'the probe machine row is no marked control');
  word({ k: 'ctl', id: 'rprobeRes', v: 20 });
  assert.equal(S.rprobeRes, 0.2, 'the iPad could not move a marked machine setting on the laptop');
  // still a machine control: no preset, step or followed broadcast moves it
  assert.equal(machineControl(res), true, 'the remote mark made a machine row shared');
  // and the shared record (presets, Journey steps, the broadcast's extra)
  // never carries it
  const shared = sceneStateInto(S, {});
  assert.ok('rprobeLevel' in shared, 'the shared record lost a shared scene key');
  assert.ok(!('rprobeRes' in shared), 'a marked machine key rides the shared record');
  assert.ok(!LIVE_NOW.includes('rprobeRes'), 'a machine key with no live mark joined LIVE_AUDIO');
});
