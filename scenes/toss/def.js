// The Toss scene's definition: everyone in the room throws their worries
// into the Sun together. Each ball spirals in round the centre and lands,
// and every landing warms a glow round the Sun that settles slowly, ready
// for the breath together that follows.
//
// Built as parts that each fail alone (one file each):
//
//   throw.js   the one throw event every input makes (pure)
//   swipe.js   a flick on the screen becomes a throw event
//   orbit.js   where a ball is at any moment of its fall (pure)
//   room.js    who threw what and when, kept the same on every screen,
//              through the room bus (toss.ball, toss.me)
//   balls.js   the balls and their trails, in WGSL
//   glow.js    the warmth from the arrivals, and its glow
//
// gpu.js runs them, each guarded: one that throws is set aside for the page
// (one console line) and the rest go on.
//
// TO PLAY IT IN A TALK: a Journey step with tossOn. Every viewer follows the
// step's state and can throw at once, by flicking anywhere on the picture
// (a ?livestream page included: the scene's ui hook takes the press, see
// scenes/README.md). Clear lets go of every ball and the warmth.
// Hand throwing later is one new input file that calls throw.js
// throwRelease; nothing here changes.
//
// The warmth (0..1, the same on every screen) is on S.tossWarmth while the
// scene runs, for another scene or a Journey step to read (glow.js).
//
// Hidden while it is built: only ?scenes=toss shows it, on the laptop and
// on each viewer's address alike. It imports core/scenes.js alone at boot.
import { defineScene } from '../../core/scenes.js';

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const toggle = (id, label, def, ctx, tip) => ({
  id, label, kind: 'toggle', def,
  get: S => S[id] === true,
  set: (S, on) => { S[id] = !!on; ctx.save(); },
  tip
});

defineScene({
  id: 'toss',
  label: 'Toss',
  // Over the slides, under the words and the UI: the balls and the glow are
  // never strobed away or hidden under a video.
  slot: 'over',
  hidden: true,
  state: {
    tossOn: false,
    // A ball's fall, in seconds. Latched into each ball when it is thrown
    // (room.js), so a move changes only balls thrown after it.
    tossFallSec: 9,
    tossBallSize: 0.035,      // a ball's radius, as a share of half the field's shorter side
    tossGlowGain: 1,          // the glow's strength (looks only)
    tossClearAt: 0,           // the room clock at the last clear (glow.js, room.js)
    // the parts' switches
    tossSwipe: true,
    tossBalls: true,
    tossGlow: true,
    tossRoom: true,
    // this machine's own: how many balls and trail points it draws (balls.js)
    tossDetail: 'auto'
  },
  ranges: {
    tossFallSec: [3, 60],
    tossBallSize: [0.01, 0.1],
    tossGlowGain: [0, 2],
    tossClearAt: [0, 1e15],
    tossDetail: ['auto', 'low', 'high']
  },
  machine: ['tossDetail'],
  // The room bus (core/room-bus.js): toss.ball, one event per throw, and
  // toss.me, each thrower's presence (room.js). The running scene takes
  // them (gpu.js take); before it loads, a late start reads everyone's
  // presence from the roster instead.
  room: { types: ['ball'], presence: ['me'] },
  controls: ctx => [
    {
      id: 'tossFallSec', label: 'Fall time', kind: 'slider',
      min: 3, max: 60, step: 1, def: 9,
      get: S => Math.round(clamp(S.tossFallSec, 3, 60)),
      set: (S, pos) => { S.tossFallSec = clamp(Math.round(pos), 3, 60); ctx.save(); },
      formatAt: pos => pos + ' s',
      tip: 'How long a ball takes to spiral into the Sun. Changes only balls thrown after the move.'
    },
    {
      id: 'tossBallSize', label: 'Ball size', kind: 'slider',
      min: 10, max: 100, step: 1, def: 35,
      get: S => Math.round(clamp(S.tossBallSize, 0.01, 0.1) * 1000),
      set: (S, pos) => { S.tossBallSize = clamp(pos / 1000, 0.01, 0.1); ctx.save(); },
      formatAt: pos => (pos / 10).toFixed(1) + '%',
      tip: 'A ball\'s radius, as a share of half the picture\'s shorter side'
    },
    {
      id: 'tossGlowGain', label: 'Glow strength', kind: 'slider',
      min: 0, max: 200, step: 1, def: 100,
      get: S => Math.round(clamp(S.tossGlowGain, 0, 2) * 100),
      set: (S, pos) => { S.tossGlowGain = clamp(pos / 100, 0, 2); ctx.save(); },
      formatAt: pos => pos + '%',
      tip: 'How bright the Sun\'s warmth from the landed balls is drawn'
    },
    {
      id: 'tossClear', label: 'Clear', kind: 'action',
      act: S => { S.tossClearAt = ctx.now(); ctx.save(); },
      format: () => 'Clear',
      tip: 'Every ball in the air fades away, and the warmth with them, on every screen'
    },
    toggle('tossSwipe', 'Swipe', true, ctx, 'A flick on the picture throws a ball'),
    toggle('tossBalls', 'Balls', true, ctx, 'The balls and their trails'),
    toggle('tossGlow', 'Glow', true, ctx, 'The warmth round the Sun'),
    toggle('tossRoom', 'Room', true, ctx, 'Throws go to everyone, and everyone\'s come here. Off: this screen plays alone.'),
    {
      id: 'tossDetail', label: 'Detail', kind: 'segment', def: 'auto',
      options: [
        { value: 'auto', label: 'Auto', domId: null },
        { value: 'low', label: 'Low', domId: null },
        { value: 'high', label: 'High', domId: null }
      ],
      get: S => typeof S.tossDetail === 'string' ? S.tossDetail : 'auto',
      set: (S, v) => { S.tossDetail = ['auto', 'low', 'high'].indexOf(v) >= 0 ? v : 'auto'; ctx.save(); },
      tip: 'This machine\'s balls and trails. Low: the newest 160 balls with short trails. Auto: low on a phone.'
    }
  ],
  load: v => import('./gpu.js' + v)
});
