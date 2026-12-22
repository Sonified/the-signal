// The People scene's definition: the person in front of the camera, made of
// particles. A grid of soft points covers the camera's picture, each taking
// the colour of the pixel under it, so he is there, built from light. The
// points drift round their homes, motion in the picture scatters them, and
// Gather takes the whole from a loose cloud to a tight likeness and back.
// Dark background falls away under a brightness threshold, no model needed.
//
// Its playground, playground/people.html, runs this same module on its own
// page with nothing of the app around it.
//
// pageThread: it needs the camera. Slot 'over': the person stands in front
// of the slides. Hidden while it is being built: only ?scenes=people (or
// ?scenes=all) shows it in the app.
import { defineScene } from '../../core/scenes.js';
import { COUNTS, COUNT_DEF } from './field.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pct = pos => Math.round(pos) + '%';

// A slider over 0..100 for a value over [lo, hi].
function slider(ctx, id, label, lo, hi, def, tip) {
  return {
    id, label, kind: 'slider', min: 0, max: 100, step: 1,
    def: Math.round((def - lo) / (hi - lo) * 100),
    get: S => Math.round((S[id] - lo) / (hi - lo) * 100),
    set: (S, pos) => { S[id] = clamp(lo + (hi - lo) * pos / 100, lo, hi); ctx.save(); },
    formatAt: pct,
    tip
  };
}

defineScene({
  id: 'people',
  label: 'People',
  slot: 'over',
  hidden: true,
  pageThread: true,
  state: {
    peopleOn: false,
    peopleCount: COUNT_DEF,
    peopleSize: 0.9,
    peopleGather: 0.85,
    peopleKick: 1,
    peopleThreshold: 0.12,
    peopleColour: 0.3,
    peopleMirror: true
  },
  ranges: {
    peopleCount: [COUNTS[0], COUNTS[COUNTS.length - 1]],
    peopleSize: [0.2, 3],
    peopleGather: [0, 1],
    peopleKick: [0, 2],
    peopleThreshold: [0, 0.8],
    peopleColour: [0, 1]
  },
  // How many particles is this machine's own: a phone may want fewer.
  machine: ['peopleCount'],
  controls: ctx => [
    {
      id: 'peopleCount', label: 'Particles', kind: 'slider',
      min: 0, max: COUNTS.length - 1, step: 1, def: COUNTS.indexOf(COUNT_DEF),
      get: S => { let best = 0; for (let i = 0; i < COUNTS.length; i++) if (Math.abs(COUNTS[i] - S.peopleCount) < Math.abs(COUNTS[best] - S.peopleCount)) best = i; return best; },
      set: (S, pos) => { S.peopleCount = COUNTS[clamp(Math.round(pos), 0, COUNTS.length - 1)]; ctx.save(); },
      formatAt: pos => {
        const n = COUNTS[clamp(Math.round(pos), 0, COUNTS.length - 1)];
        return n >= 1000 ? Math.round(n / 1000) + 'k' : String(n);
      },
      tip: 'How many points make the picture. 24k runs on a phone.'
    },
    {
      id: 'peopleSize', label: 'Size', kind: 'slider', min: 20, max: 300, step: 1, def: 90,
      get: S => Math.round(S.peopleSize * 100),
      set: (S, pos) => { S.peopleSize = clamp(pos / 100, 0.2, 3); ctx.save(); },
      formatAt: pos => (pos / 100).toFixed(2) + ' cells',
      tip: 'Each point\'s size, against the spacing between points'
    },
    slider(ctx, 'peopleGather', 'Gather', 0, 1, 0.85, 'From a loose cloud to a tight, clear likeness'),
    slider(ctx, 'peopleKick', 'Motion kick', 0, 2, 1, 'How hard movement in the picture scatters the points'),
    slider(ctx, 'peopleThreshold', 'Background', 0, 0.8, 0.12, 'Anything darker than this falls away'),
    slider(ctx, 'peopleColour', 'Colour', 0, 1, 0.3, 'True colour to a single warm hue'),
    {
      id: 'peopleMirror', label: 'Mirror', kind: 'toggle', def: true,
      get: S => !!S.peopleMirror,
      set: (S, on) => { S.peopleMirror = !!on; ctx.save(); },
      tip: 'Flip left and right, like a mirror'
    }
  ],
  load: v => import('./gpu.js' + v)
});
