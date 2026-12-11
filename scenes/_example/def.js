// The example scene's definition: a soft ring that breathes round the
// centre of the field. It is the template to copy for a new scene
// (scenes/README.md), and the registry's proof that a scene needs nothing
// outside its own folder but one line in scenes/index.js.
//
// Hidden, so it is on no page unless the address asks for it
// (?scenes=example): no row, no state in a preset or a snapshot, nothing
// fetched or drawn. Off by default even then.
//
// It imports core/scenes.js and nothing else. Never the store or a schema
// file: save comes from the context its rows are handed (ctx.save).
import { defineScene } from '../../core/scenes.js';

defineScene({
  id: 'example',
  label: 'Example',
  slot: 'under',
  hidden: true,
  // Every key starts with the id. exampleOn is the scene's switch, shown in
  // its drawer section's header.
  state: { exampleOn: false, exampleSize: 0.35 },
  ranges: { exampleSize: [0.1, 0.9] },
  machine: [],
  controls: ctx => [
    {
      // The ring's radius, as a share of the half the visible field's
      // shorter side.
      id: 'exampleSize', label: 'Size', kind: 'slider',
      min: 10, max: 90, step: 1, def: 35,
      get: S => Math.round(S.exampleSize * 100),
      set: (S, pos) => { S.exampleSize = Math.max(0.1, Math.min(0.9, pos / 100)); ctx.save(); },
      formatAt: pos => pos + '%'
      // For an iPad fader, add: remote: { audio: false, live: false }
      // (core/remote-controls.js), and one FADERS line in controller.html.
    }
  ],
  // The GPU half, fetched the first time exampleOn goes on. v is the build
  // stamp the host adds, so a stale cache never pairs old and new files.
  load: v => import('./gpu.js' + v)
});
