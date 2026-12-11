// Which hidden scenes this page asked for, read once from its address:
// ?scenes=example, ?scenes=world,toss, or ?scenes=all. A scene defined with
// hidden: true (core/scenes.js) is left out of every other page, so one
// still being built can sit in the manifest without reaching the everyday
// page, a preset, a Journey or a viewer.
//
// The manifest (scenes/index.js) imports this first, so the choice is made
// before any definition registers and long before the schema reads the
// list. In a worker the address is the worker's own and names nothing, so
// a hidden scene shows only with the engine on the page's thread (Render >
// Engine thread on Main, the default).
import { enableScenes } from '../core/scenes.js';

try {
  const q = typeof location !== 'undefined' && location.search ? new URLSearchParams(location.search).get('scenes') : null;
  if (q) enableScenes(q.split(','));
} catch (e) { /* no address to read: no hidden scene */ }
