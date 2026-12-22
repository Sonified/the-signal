// The cockpit scene's definition: the magic school bus's own window. A thin
// line round the edges of the visible field with softly cut corners, and
// four small dim readouts, one at the middle of each edge. The presenter's
// screen adds a row of control slots along the top; a viewer's has the frame
// and the readouts only (the split is made in gpu.js, from core/presenting.js).
//
//   frame.wgsl in gpu.js   the line
//   hud.js                 the readouts and the control row, drawn in the UI list
//   readouts.js            the readouts: one entry each
//   controls.js            the presenter's slots: one entry each
//   layout.js              where everything sits, and the mission clock (pure)
//
// Hidden while it is built: only ?scenes=cockpit shows it. It imports
// core/scenes.js and nothing that reaches the store or a schema file.
import { defineScene } from '../../core/scenes.js';

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;

defineScene({
  id: 'cockpit',
  label: 'Cockpit',
  slot: 'over',
  hidden: true,
  state: {
    cockpitOn: false,
    // The moment the switch went on, on the room's clock (ms). The mission
    // clock is a function of it, so every screen of a room reads the same.
    // 0: not stamped yet.
    cockpitOnAt: 0,
    cockpitFrame: 0.7,   // the frame line's brightness
    cockpitHud: 0.8,     // the readouts' brightness
    cockpitInset: 18     // the frame's distance from the field's edge, css px
  },
  ranges: {
    cockpitOnAt: [0, 1e15],
    cockpitFrame: [0, 1],
    cockpitHud: [0, 1],
    cockpitInset: [4, 80]
  },
  machine: [],
  controls: ctx => [
    {
      // The switch, written out so that going on stamps the mission clock.
      id: 'cockpitOn', label: 'On', kind: 'toggle', def: false,
      get: S => S.cockpitOn === true,
      set: (S, on) => {
        const was = S.cockpitOn === true;
        S.cockpitOn = !!on;
        if (S.cockpitOn && !was) S.cockpitOnAt = ctx.now();
        else if (!S.cockpitOn) S.cockpitOnAt = 0;
        ctx.save();
      }
    },
    {
      id: 'cockpitFrame', label: 'Frame', kind: 'slider',
      min: 0, max: 100, step: 1, def: 70,
      get: S => Math.round(S.cockpitFrame * 100),
      set: (S, pos) => { S.cockpitFrame = clamp(pos / 100, 0, 1); ctx.save(); },
      formatAt: pos => pos + '%'
    },
    {
      id: 'cockpitHud', label: 'HUD', kind: 'slider',
      min: 0, max: 100, step: 1, def: 80,
      get: S => Math.round(S.cockpitHud * 100),
      set: (S, pos) => { S.cockpitHud = clamp(pos / 100, 0, 1); ctx.save(); },
      formatAt: pos => pos + '%'
    },
    {
      // Distance from the visible field's edge to the frame line.
      id: 'cockpitInset', label: 'Inset', kind: 'slider',
      min: 4, max: 80, step: 1, def: 18,
      get: S => Math.round(S.cockpitInset),
      set: (S, pos) => { S.cockpitInset = clamp(pos, 4, 80); ctx.save(); },
      formatAt: pos => pos + ' px'
    }
  ],
  // The people aboard are the room's members (core/room-bus.js): the scene
  // opens the room for its count and sends nothing.
  room: { types: [], presence: [] },
  load: v => import('./gpu.js' + v)
});
