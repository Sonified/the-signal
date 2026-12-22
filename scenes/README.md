# Scenes: how to add one

A scene is one folder here plus one line in `scenes/index.js`. Its state then rides presets, Journey steps and the broadcast with nothing more written. Copy `_example/` and rename `example` everywhere.

1. `scenes/<name>/def.js` calls `defineScene({...})` from `core/scenes.js`, loaded at boot:
   - `id` (lower camel case), `label`, `slot`: `'under'` (with the strobing layers, under the brush and the edge) or `'over'` (above the slides, under the words and the UI).
   - `state`: defaults, numbers, booleans or short strings. Every key starts with the id. `<id>On` is the switch, off by default; it is added if missing and shown in the section header.
   - `ranges`: `[min, max]` for a number, a list for a string. Clamped on every load, recall and follow.
   - `machine`: keys that are this machine's own (quality, resolution). They never ride a preset, a step or the broadcast.
   - `controls: ctx => [rows]`: schema rows (`ARCHITECTURE.md`, Schema). Each row's id is the state key it moves; sliders use `formatAt(pos)`; every `set` ends in `ctx.save()`; `get` is a cheap read of S.
   - An iPad fader: give a slider or toggle row `remote: { audio, live }` (`core/remote-controls.js`; `audio: true` if Bypass live show audio should drop it, `live: true` if a LIVE AUDIO step leaves it to the operator's hand). The laptop then takes it from the controller and reports it back with no edit outside this folder. The only other edit is one `FADERS` line in `controller.html` with no `key`, e.g. `{ id: 'exampleSize', label: 'SIZE', color: '#9fd0ff', max: 90, def: 35, box: 'midFaders', fmt: p => p + '%' }` (check the iPad fit rule at the top of that file). A hidden scene's fader works only on a page opened with `?scenes=<id>`.
   - `room` (optional): `{ types, presence, take(msg, from), join(m), leave(m) }` for many-writer messages (`core/room-bus.js`).
   - `act` (optional): `{ of(S), take(S, x), release(S) }`, a live act (`core/acts.js`): something held in the moment, sent to every viewer and late joiner beside the snapshot, never saved, never in a preset or a step. `of` gives the broadcaster's value now (a number, a boolean, a short string or a small array or object; `undefined` sends nothing); `take` gets a viewer's with every state (`undefined` when none was sent: let go); `release` puts it back when the room ends. It goes on the wire under the scene's id. Keep its value on S under a key that is not in `state` (`S.exampleHeld`), so nothing saves it. A move that saves nothing calls `ctx.acted()` to send it now. A drawer row that moves it must carry `machine: true`, so no preset, Journey step or followed state replays it.
   - `assets` (optional): `{ need(st), files(need, env) }`, the files a cue needs, so the show fetches them ahead in the talk's order (`core/media-plan.js`, `js/show-media.js`) and a viewer's phone fetches the next cue's early. `need` reads a step's controls (a Journey step's overrides, or S) and gives a short string naming what that step needs (at most 64 characters), or `undefined`; `files(need, env)` gives `[{ url, name?, why?, bytes?, after? }]` in the order the scene wants them, where `env` is `{ phone, S }` (S for this machine's own sizes) and `after` is a file that must be on the server first (else this one is skipped). Build each `url` with `new URL('../../assets/<path>', import.meta.url).href`. The files only warm the browser's cache: your own loading must work unchanged when nothing came early. Keep it in its own small pure file beside `def.js` (see `scenes/world/assets.js`). The broadcast tells viewers the next differing `need` per scene (`na`), so keep it short.
   - `pageThread: true` if it needs the camera, the DOM or sound. `hidden: true` while building: only `?scenes=<id>` (or `?scenes=all`) shows it.
   - `load: v => import('./gpu.js' + v)`. Keep it exactly so: `v` is the build stamp.
2. `scenes/<name>/gpu.js` exports `create(ctx)`, called the first time the switch goes on. It returns `{ resize(pw, ph, dpr), update(t, dt, lum), encode?(encoder), draw(pass), ui?(ui, app), busy?(), doze?(on), take?/join?/leave?, destroy? }`.
   - `ctx`: `device, format, platform, text, S, save, acted(), clock.now(), audio, room, wake(), target({ depth, scale })`.
   - 3D: the engine's passes have no depth. Make `ctx.target({ depth: true })` once, draw into `tgt.pass(encoder)` in `encode`, then `tgt.composite(pass, opacity)` in `draw`.
   - Input (the pointer): `ui(ui, app)` runs on every built frame of every page, a `?livestream` viewer's included, after the drawer and the chrome and before the field (main.js, the UI build), so a scene needs no edit outside its folder to take presses. Claim them with `ui.interact(id, x, y, w, h, false)` (an `id` from `ui.id('<id>.something')`, made once) over the rect you want, usually the visible field `S.edgeInset, 0, ui.width - S.edgeInset, ui.height`; then read `ui.pressed`, `ui.released`, `ui.clicked`, `ui.pointerX`, `ui.pointerY` (css px) and `ui.t` (ms). A press claimed there never reaches the brush or the field's tap. Claim only while your switch is on. The chrome's buttons and the drawer still win their own presses; the dealt hand's buttons (drawn after scenes) do not, so keep a claiming scene off while the drawing cues deal hands. A press wakes the frame build, and a held one keeps it awake. Keys: on `?livestream` every key is spent on full screen except while a text field has focus (`ui.textField`), which then gets them all. See `scenes/toss/gpu.js` (ui) and `swipe.js`.
3. Uncomment your line in `scenes/index.js`. Touch no other line.
4. Run `node --test tools/scenes.test.mjs tools/graph.test.mjs`.

## A playground page, for free

Every scene gets a page that opens straight onto it, full window, switched on, with its own `controls` rows as a plain panel (H hides it), and nothing of the app loaded (`playground/harness.js`). `playground/<name>.html` holds these two lines in a module script, then add its line to `playground/index.html`:

```js
import { playground } from './harness.js';
playground({ name: '<name>', scenes: ['<id>'] });
```

Several scenes stack in the order listed (`'under'` ones first). Each control comes back as left (localStorage `playground.<name>`); Reset puts the defaults back. The page has no Sun, slides, words, drawer or broadcast; `ctx.text` is null and `ui.dl` is null (a scene's `ui` hook that draws is set aside alone); `ctx.room` is the room bus with no link, a room of one. `node --test tools/playground.test.mjs` checks the page reaches nothing of the app; `tools/playground-shots.mjs --scenes <id>` renders it headless.

## The rules

- Never import `core/store.js` or any `core/schema*.js`. State goes through `ctx.save`. `tools/graph.test.mjs` fails otherwise.
- No allocation in `update`, `encode`, `draw` or `ui`: no object or array literals, closures or string building per frame.
- A moment (a quake, a throw, an ignition) is a stamp in scene state: `S.worldQuakeAt = ctx.clock.now(); ctx.save();`. Draw it as a function of `ctx.clock.now() - S.worldQuakeAt`. A late joiner then lands mid-moment, and nothing is replayed.
- A moment carries its own length. Whatever defines a moment (its stamp, its start, its length) is written into scene state when it begins and never read live from a slider afterwards (`S.worldFlyMs` is copied from the slider as the flight starts), so changing a setting can never make something that has happened un-happen.
- Radial symmetry: effects happen evenly around the centre of the visible field (`S.edgeInset` is the drawer's width). Nothing pulls the eye to one side.
- `update` reads S and draws nothing while the switch is off; fade out rather than cut. `busy()` is true only while the scene moves on its own, so a paused page can rest.
- Sound goes through `ctx.audio` (`context()`, `out()`), which is null off the page's thread. Never import an audio module.
- Durations in any text a person reads are in minutes.
- WGSL: put brackets round every bitwise operator mixed with arithmetic. Chrome's compiler is stricter than naga.
- A throw inside the scene sets it aside for that page, so it fails alone. Check the console.
- No passwords, keys or private names: this repository is public.
