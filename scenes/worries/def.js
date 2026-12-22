// The Worries scene's definition: people type a worry or a hope on their
// phones, the words gather round the centre of every screen, and then the
// worries are set alight with the flame simulation and burn away while the
// hopes stay and brighten. It leads into the toss scene (throwing them into
// the Sun), which is its own scene.
//
// Five parts, each its own file, each set aside alone if it throws (gpu.js):
//   entry.js    the field a person types into (DOM), and the cleaning rule
//   entries.js  the list: who keeps it, the room's messages, approval (pure)
//   words.js    the words, placed evenly round the centre, drifting (WGSL)
//   flame.js    the 16-bit float flame, ported from spellaria's flame-live (WGSL)
//   ignite.js   the burn: a stamp, and every letter's progress from it (pure)
//
// TO BURN (a Journey step or the drawer): switch Lit on. Its row stamps
// worriesBurnAt with the room clock and copies Burn length into
// worriesBurnLen, so every screen burns the same letters at once and a late
// joiner lands mid-burn. Burn now stamps again (for worries typed since).
//
// Strangers' words: worriesMode 'typed' shows an entry at once, 'hold'
// keeps it waiting in the drawer until it is let through. The default is
// 'typed' (see the drawer row's tip and entries.js). Typed words are never
// on S: no save, preset, Journey step or snapshot holds one.
//
// Hidden while it is built: only ?scenes=worries shows it. It imports
// core/scenes.js, core/presenting.js and its own pure modules, never the
// store or a schema file.
import { defineScene, sceneCtx } from '../../core/scenes.js';
import { followerPage } from '../../core/presenting.js';
import { pageModel } from './entries.js';
import { BURN_S_DEF, BURN_S_MIN, BURN_S_MAX, stampBurn } from './ignite.js';

const model = pageModel({ now: () => sceneCtx.now(), follower: () => followerPage() });
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;

const toggle = (id, label, def, ctx, tip) => ({
  id, label, kind: 'toggle', def,
  get: S => S[id] === true,
  set: (S, on) => { S[id] = !!on; ctx.save(); },
  tip
});

// The drawer's two live lists: chips, one per entry, rebuilt only when the
// list moves (the widgets cache their widths on the array's identity).
const CHIP_CHARS = 26;
const chipLabel = e => (e.k === 'h' ? 'Hope: ' : 'Worry: ') + (e.t.length > CHIP_CHARS ? e.t.slice(0, CHIP_CHARS - 3).trimEnd() + '...' : e.t);
let heldOpts = [], heldV = -1, shownOpts = [], shownV = -1;
const NONE = [];
function heldOptions() {
  const m = model.model;
  if (m.heldVersion !== heldV) { heldV = m.heldVersion; heldOpts = m.held.map(e => ({ value: e.id, label: chipLabel(e) })); }
  return heldOpts;
}
function shownOptions() {
  const m = model.model;
  if (m.version !== shownV) { shownV = m.version; shownOpts = m.shown.map(e => ({ value: e.n, label: chipLabel(e) })); }
  return shownOpts;
}
// What a tap on a waiting entry does. This page's hand only, saved nowhere.
let tapDrops = false;

defineScene({
  id: 'worries',
  label: 'Worries',
  // Over the slides and under the words and the UI: the audience's words
  // must stay in view, and the fire with them.
  slot: 'over',
  hidden: true,
  pageThread: true,
  state: {
    worriesOn: false,
    worriesTaking: true,
    worriesMode: 'typed',
    worriesLit: false,
    worriesBurnAt: 0,
    worriesBurnLen: BURN_S_DEF,
    worriesBurnS: BURN_S_DEF,
    worriesEntryOn: true,
    worriesWordsOn: true,
    worriesFlameOn: true,
    worriesIgniteOn: true,
    worriesQuality: 'auto'
  },
  ranges: {
    worriesMode: ['typed', 'hold'],
    worriesBurnAt: [0, 1e15],
    worriesBurnLen: [BURN_S_MIN, BURN_S_MAX],
    worriesBurnS: [BURN_S_MIN, BURN_S_MAX],
    worriesQuality: ['auto', 'low', 'medium', 'high']
  },
  machine: ['worriesQuality'],
  room: {
    types: ['add', 'show', 'want'],
    take: (msg, from) => model.take(msg, from)
  },
  // The list's authority, to every viewer and late joiner (entries.js).
  act: {
    of: () => model.actOf(),
    take: (S, x) => model.actTake(x),
    release: () => {}     // the room gone: a viewer keeps what it shows
  },
  controls: ctx => [
    toggle('worriesTaking', 'Taking entries', true, ctx, 'The typing field on every phone. Off: closed, and anything sent is refused.'),
    {
      id: 'worriesMode', label: 'New entries', kind: 'segment', def: 'typed',
      options: [
        { value: 'typed', label: 'Show as typed', domId: null },
        { value: 'hold', label: 'Hold for approval', domId: null }
      ],
      get: S => S.worriesMode === 'hold' ? 'hold' : 'typed',
      set: (S, v) => { S.worriesMode = v === 'hold' ? 'hold' : 'typed'; ctx.save(); },
      tip: 'Show as typed: on every screen at once (any one can be removed below). Hold: each waits here until you let it through.'
    },
    {
      id: 'worriesHeldTap', label: 'A tap on a waiting entry', kind: 'segment', def: 'show', machine: true,
      options: [
        { value: 'show', label: 'Lets it through', domId: null },
        { value: 'drop', label: 'Drops it', domId: null }
      ],
      get: () => tapDrops ? 'drop' : 'show',
      set: (S, v) => { tapDrops = v === 'drop'; },
      visible: () => model.model.held.length > 0
    },
    {
      id: 'worriesHeld', label: 'Waiting', kind: 'segment-multi', machine: true,
      optionsFor: () => heldOptions(),
      get: () => NONE,
      set: (S, id) => { if (tapDrops) model.dropHeld(id); else model.letThrough(id); },
      visible: () => model.model.held.length > 0
    },
    {
      id: 'worriesShown', label: 'On screen (a tap removes it)', kind: 'segment-multi', machine: true,
      optionsFor: () => shownOptions(),
      get: () => NONE,
      set: (S, n) => { model.remove(n); },
      visible: () => model.isKeeper() && model.model.shown.length > 0
    },
    {
      // A Journey step can hold this: landing on Lit stamps the burn.
      id: 'worriesLit', label: 'Lit', kind: 'toggle', def: false,
      get: S => S.worriesLit === true,
      set: (S, on) => {
        const was = S.worriesLit === true;
        S.worriesLit = !!on;
        if (S.worriesLit && !was) stampBurn(S, ctx.now());
        ctx.save();
      },
      tip: 'On: the worries on screen catch fire and burn away; the hopes stay and brighten.'
    },
    {
      id: 'worriesBurnNow', label: 'Burn now', kind: 'action',
      set: S => { S.worriesLit = true; stampBurn(S, ctx.now()); ctx.save(); },
      tip: 'Set the worries on screen alight now (again, for any typed since the last burn)'
    },
    {
      // Copied into the burn at the moment it is lit: moving it never
      // changes a burn under way or one that is over.
      id: 'worriesBurnS', label: 'Burn length', kind: 'slider',
      min: BURN_S_MIN, max: BURN_S_MAX, step: 1, def: BURN_S_DEF,
      get: S => Math.round(clamp(S.worriesBurnS, BURN_S_MIN, BURN_S_MAX)),
      set: (S, pos) => { S.worriesBurnS = clamp(Math.round(pos), BURN_S_MIN, BURN_S_MAX); ctx.save(); },
      formatAt: pos => Math.round(pos) + ' s',
      tip: 'How long the next burn takes, from the first letter catching to the last one gone'
    },
    {
      id: 'worriesClear', label: 'Clear all entries', kind: 'action', machine: true,
      set: () => { model.clear(); },
      tip: 'Every entry off every screen, and the waiting list emptied'
    },
    {
      id: 'worriesQuality', label: 'Flame quality', kind: 'segment', def: 'auto',
      options: [
        { value: 'auto', label: 'Auto', domId: null },
        { value: 'low', label: 'Low', domId: null },
        { value: 'medium', label: 'Medium', domId: null },
        { value: 'high', label: 'High', domId: null }
      ],
      get: S => typeof S.worriesQuality === 'string' ? S.worriesQuality : 'auto',
      set: (S, v) => { S.worriesQuality = ['auto', 'low', 'medium', 'high'].indexOf(v) >= 0 ? v : 'auto'; ctx.save(); },
      tip: 'The flame\'s grid on this machine. Auto: Low on a phone, High otherwise.'
    },
    toggle('worriesEntryOn', 'Entry field', true, ctx, 'The typing card (part 1)'),
    toggle('worriesWordsOn', 'Words', true, ctx, 'The words round the centre (part 2)'),
    toggle('worriesFlameOn', 'Flame', true, ctx, 'The flame simulation (part 3)'),
    toggle('worriesIgniteOn', 'Burning', true, ctx, 'The letters burning away (part 4). Off: the burn draws nothing.')
  ],
  load: v => import('./gpu.js' + v)
});
