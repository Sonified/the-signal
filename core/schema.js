// The merged control schema: visual controls (this lane), then the Flowers,
// Kaleidoscope and Particles layers' controls, then audio controls (lane E2), plus the two lookups everything else in v1 needs to go
// from an id to a Control. byId is what a screen calls when it wants to draw
// one control; byDomId is what presets.js (lane E2) calls, since js/presets.js
// still speaks in v0 DOM ids (an 'inputs' key, a 'selects' key, a 'buttons'
// array of ids) and this is the one place that knows how every one of those
// ids maps onto a Control or, for a segment, onto one of its options.

import { VISUAL_CONTROLS, VISUAL_SECTIONS } from './schema-visual.js';
import { AUDIO_CONTROLS, AUDIO_SECTIONS } from './schema-audio.js';
import { FLOWER_CONTROLS, FLOWER_SECTIONS } from './schema-flowers.js';
import { KALEIDO_CONTROLS, KALEIDO_SECTIONS } from './schema-kaleido.js';
import { PARTICLE_CONTROLS, PARTICLE_SECTIONS } from './schema-particles.js';
import { SUN_CONTROLS, SUN_SECTIONS } from './schema-sun.js';
import { SLIDES_CONTROLS, SLIDES_SECTIONS } from './schema-slides.js';
import { HEARTBEAT_CONTROLS, HEARTBEAT_SECTIONS } from './schema-heartbeat.js';
import { FIREWORK_CONTROLS, FIREWORK_SECTIONS, FIREWORKS_ENABLED } from './schema-fireworks.js';
import { CONFETTI_CONTROLS, CONFETTI_SECTIONS } from './schema-confetti.js';
import { BRUSH_CONTROLS, BRUSH_SECTIONS } from './schema-brush.js';
import { CAMERA_CONTROLS, CAMERA_SECTIONS } from './schema-camera.js';
import { wireVariances } from './schema-variance.js';
// The scenes (core/scenes.js): the manifest is imported here, ahead of this
// file's own body, so every scene has registered before CONTROLS and
// SECTIONS are built below. Neither imports a schema file or the store.
import '../scenes/index.js';
import { sceneControls, sceneSections } from './scenes.js';

// The Layers section's rows run in this list's order. The sun goes straight
// after the visual controls, so its lSun toggle follows Field, Rings,
// Corners, Edge and Text (Text is the visual list's last layer toggle);
// the heartbeat follows the sun, so lHeartbeat sits straight beneath lSun;
// the flowers follow the sun, so lFlowers comes right after it, the
// kaleidoscope follows the flowers, so lKaleido comes after that, and the
// particles follow the kaleidoscope, so lParticles comes after them,
// then the fireworks' lFireworks, with the confetti's lConfetti last. The
// show's Slides (schema-slides.js) follow the sun, so lSlides sits straight
// beneath lSun, ahead of lHeartbeat. The Brush (schema-brush.js), which is
// no layer and has no toggle there, follows the confetti. With
// FIREWORKS_ENABLED off (schema-fireworks.js) the fireworks' controls and
// section are left out here, so every screen, picker and recall that walks
// these lists simply never meets them.
export const CONTROLS = [...VISUAL_CONTROLS, ...SUN_CONTROLS, ...SLIDES_CONTROLS, ...HEARTBEAT_CONTROLS, ...FLOWER_CONTROLS, ...KALEIDO_CONTROLS, ...PARTICLE_CONTROLS, ...(FIREWORKS_ENABLED ? FIREWORK_CONTROLS : []), ...CONFETTI_CONTROLS, ...BRUSH_CONTROLS, ...AUDIO_CONTROLS, ...CAMERA_CONTROLS];
// The registered scenes' rows go last, so every old row keeps its place in
// the list; with no scenes on the page there are none (core/scenes.js). A
// scene row whose id is already taken is refused, never allowed to shadow
// the row that had it (tools/scenes.test.mjs checks every scene for this).
{
  const taken = new Set(CONTROLS.map(c => c.id));
  for (const c of sceneControls()) {
    if (taken.has(c.id)) { console.warn('[scenes] ' + c.scene + ': control id ' + c.id + ' is taken; the row is left out'); continue; }
    taken.add(c.id);
    CONTROLS.push(c);
  }
}

// The Flowers section slots in after Edge, the Kaleidoscope section right
// after it, then the Particles, Sun, Fireworks and Confetti sections, all before
// Text, the order a screen that lists every section would show them in.
const visualSections = VISUAL_SECTIONS.slice();
{
  const at = visualSections.findIndex(s => s.id === 'edge');
  visualSections.splice(at < 0 ? visualSections.length : at + 1, 0, ...FLOWER_SECTIONS, ...KALEIDO_SECTIONS, ...PARTICLE_SECTIONS, ...SUN_SECTIONS, ...SLIDES_SECTIONS, ...HEARTBEAT_SECTIONS, ...(FIREWORKS_ENABLED ? FIREWORK_SECTIONS : []), ...CONFETTI_SECTIONS, ...BRUSH_SECTIONS);
}
// Live Video (schema-camera.js) comes last; the drawer places it by its own
// list (ui/screens/drawer.js DRAWER_SECTIONS).
// Each scene's section follows the visual ones, ahead of the sound's; the
// drawer places them by its own list as well (ui/screens/drawer.js).
export const SECTIONS = [...visualSections, ...sceneSections(), ...AUDIO_SECTIONS, ...CAMERA_SECTIONS];

const byIdMap = new Map(CONTROLS.map(c => [c.id, c]));

// Every variance made by the factory (schema-variance.js varianceRows) takes
// its owner's section, and the owner its lit bar, now that the owners from
// every file sit in the one list.
wireVariances(CONTROLS, byIdMap);

// A toggle that other controls name as their `parent` heads a nested run in
// the drawer, so it is marked here once and drawn as a small heading (all
// caps, semibold; see widgets.js controlRow) rather than an ordinary row.
for (const c of CONTROLS) {
  if (c.parent) {
    const p = byIdMap.get(c.parent);
    if (p) p.hasChildren = true;
  }
}

export function byId(id) {
  return byIdMap.get(id);
}

// Built once, at module load, rather than scanned on every call: a preset
// apply looks up a handful of ids in quick succession, and this is a couple
// hundred entries either way, small enough to just keep flat.
const byDomIdMap = new Map();
for (const control of CONTROLS) {
  // A control whose own id is a real v0 DOM id (every slider, every color
  // picker, and edgeDir's <select>) is reachable by that id directly, with
  // no option.
  byDomIdMap.set(control.id, { control, option: null });
  if (control.options) {
    for (const option of control.options) {
      // Some segment options have no v0 DOM id at all (the theme chips were
      // built at runtime with no id attribute; edgeDir's options are select
      // entries, not buttons) and carry domId: null for that reason. Those
      // are simply never reachable through byDomId, which is correct: v0
      // never had an id to look them up by either.
      if (option.domId) byDomIdMap.set(option.domId, { control, option });
    }
  }
}

export function byDomId(domId) {
  return byDomIdMap.get(domId);
}
