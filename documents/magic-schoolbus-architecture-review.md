# Magic school bus talk: architecture review

Written 2026-12-11 for the talk on Tuesday 2026-12-15. Read-only review of branch `sun-layer` at build v1.79 (commit 7f939e8). No app code was changed.

How to read the evidence. **Verified** means I read the lines or ran a read-only check. **Inferred** means a judgment from what I read, not something I ran. All sizes are in minutes of agent work.

## 1. Verdict

1. The talk path that worked on 2026-11-24 is sound. Do not rewrite it this week. Followers stay on snapshots.
2. A schema control already reaches the drawer, presets, the Journey and every follower from one declaration. The spaghetti is in three other places: adding a layer (6 shared files), the iPad's hand-kept tables (5 lists), and anything live that is not a saved setting.
3. Two things are missing outright, not messy: a way for many people to write into a room at once (only drawing strokes can), and a plug-in point for a scene.
4. Four small additive pieces, about 450 minutes in total, make each new piece one folder: pin the boot order, a scene registry, a room bus with presence, and a stop on saved state crossing page kinds.
5. The larger risk is not the code shape. Most of the outside source material is three.js or WebGL2 and cannot draw into this engine as it stands, and no solar-system model was found.

## 2. Change one thing, touch N places

Counted in today's code. "Sites" are separate edit points. Doc and version-stamp edits are listed apart.

| Change | Files | Edit sites | Measured against history |
| --- | --- | --- | --- |
| A new iPad fader on a schema control, followed by viewers | 5 | 11 (up to 14 in 7 files with audio and machine rules) | NOTES fader, commit 2f6080d: 7 files |
| A new live act that is not a saved setting (like the duck) | 4, plus its targets | 12 | commit 76ec878: 18 files |
| A new layer | 6 shared, plus its own 2 or 3 | 21 | Heartbeat, commit e91922d: 5 shared files |
| A new wire field beside the snapshot | 1 to 2 | 4 | |
| A new wire message type | 2, plus a relay deploy | 3 | |
| A new page kind | about 8 | 30 or more | `?livestream`, commit 159ff27: 25 files, main.js +204 lines |
| A new many-writer message | 4, plus a relay deploy | 5 | none yet: only strokes exist |

### 2a. A new synced control, site by site (verified)

The case: one new fader on the iPad that moves one setting, which viewers follow and a Journey step treats correctly.

| # | Where | What |
| --- | --- | --- |
| 1 | the layer's schema file, e.g. `core/schema-brush.js:116` | the default |
| 2 | the same file, e.g. `core/schema-brush.js:406` | the control row (drawer, presets, Journey, follower replay all come from this) |
| 3 | `core/store.js:126` (shared record) or the layer's `xStateOf`, e.g. `core/schema-brush.js:131`, joined at `core/store.js:461` | save |
| 4 | `core/store.js:944` or the layer's `applyXState`, e.g. `core/schema-brush.js:134`, joined at `core/store.js:469` | load, with its clamp |
| 5 | `controller.html:728` | the `FADERS` row |
| 6 | `controller.html:847` | `SHOW_DEFAULTS` (a missing entry sets the fader to `undefined` on Defaults) |
| 7 | `controller.html:384` | the controller's own version |
| 8 | `platform/presentation-receiver.js:194` | `CTL_IDS` (or `FINALE` at `:210` for a fader that moves several settings) |
| 9 | `platform/presentation-receiver.js:496` to `:499` | the status report's short key, so the iPad's fader follows the laptop |
| 10 | `core/journey.js:753` | `LIVE_AUDIO` if the operator holds it, or `NEVER_IN_STEP` at `:179` |
| 11 | `core/version.js:7` | the build stamp |
| + | `platform/presentation-receiver.js:192` | `AUDIO_CTL`, audio faders only |
| + | `controller.html:98` to `:104`, `:178` to `:206` | row widths, when a row grows (the iPad fit rule) |
| + | `core/store.js:749` and `core/presets.js:246` | only for a machine setting, which then must not sync |
| docs | `platform/presentation-receiver.js:50` to `:131` and `:161`, `TALKS.md:107` to `:113` | the two hand-kept lists of what the iPad sends and what viewers follow |

What is already free: the follower's apply. A follower takes each state as a preset recall does. It reads all 714 replayed controls before and after, and calls `set` on those that moved (`core/broadcast.js:846` to `:852`, `core/presets.js:274` to `:293`). So sites 5 to 10 are the whole problem, and they are five lists that must agree: `FADERS`, `SHOW_DEFAULTS`, `CTL_IDS`, the status keys and `LIVE_AUDIO`. I checked them against each other with a script: all 17 faders agree today. Nothing checks that on a push.

### 2b. A new live act (verified, using the duck as the model)

A live act is something the iPad does that no saved setting holds: the duck, the screen gate, mute followers, the camera's switch.

| Where | What |
| --- | --- |
| `controller.html:883` to `:915` | the button and its send |
| `platform/presentation-receiver.js:173` to `:177`, `:463` to `:472` | the import and the `act` branch |
| `core/broadcast.js:474` to `:481` | its wire state and exported sender |
| `core/broadcast.js:376` | its field in `stateBody` |
| `core/broadcast.js:486` to `:494` | the follower's take |
| `core/broadcast.js:1517` | the call in the follower's message handler |
| `core/broadcast.js:497` to `:502` | its release, reached from two places (`:1579` ended, `:1601` link dead) |
| `main.js:41` to `:43`, `:707` | the imports and the hook that hands the setters in |

Today's wire fields beside the snapshot are `run`, `at`, `glide`, `wk`, `tw`, `ns`, `sp`, `cv`, `dk`, `gt`, `fm`, `dr`, `ev`, `un` (`core/broadcast.js:368` to `:380`, `:442` to `:447`). Each was added by hand in the four places above.

### 2c. A new layer (verified, using Confetti as the model)

| File | Sites |
| --- | --- |
| `gpu/engine.js` | 8: slot `:458`, export list `:486`, resize `:506`, `registerConfetti` `:583`, the draw test `:626`, draw `:635`, update `:678`, encode `:736`. A layer that moves while paused also joins `busy` at `:848`, and one with media joins the doze at `:887` to `:907` |
| `core/store.js` | 5: import `:64`, `sharedLayers` `:270`, `buildExtra` `:462`, `applyExtra` `:478`, `load` `:899` |
| `core/schema.js` | 3: import `:18`, `CONTROLS` `:37`, `SECTIONS` `:45` |
| `main.js` | 2: import `:51`, register `:373` |
| `ui/screens/drawer.js` | 2: `DRAWER_SECTIONS` `:48`, `SECTION_SWITCH` `:59` |
| `ui/screens/performer.js` | 1: `:227`, optional |
| `index.html` | regenerate the preload list (`node tools/modulepreload.mjs`) |

Six agents building six scenes in parallel would all be editing the same five files.

### 2d. A new many-writer message (verified)

The relay has two room classes (`broadcast-worker/src/index.js`).

- **Room** (`:66` to `:189`): one broadcaster, many followers. A follower's messages are dropped except the time probe (`:158`). Only `state`, `end`, `live`, `phase`, `word` and `s` pass (`:159` to `:169`). The last `state` is stored and handed to each joiner (`:114`, `:164`).
- **Hall** (`:265` to `:667`): everyone may write. This is the drawing room and the right precedent.

What the Hall already gives:

- Open joining with a sticky device id, so a phone that blips comes back as itself (`:471` to `:486`, `:523` to `:537`).
- A `hello` with the roster, and `peer` on every arrival and leave (`:544` to `:549`, `:656`).
- Any message that is not a conductor command is stamped with the sender's id and relayed (`:616` to `:634`). The comment says so: "a stroke, or whatever a later experience adds".
- A conductor role, taken with the broadcast key (`:521`).

What is missing for particle people, shared tosses and typed worries:

1. **Routing follows the drawing phase.** In `solo`, the default, nobody hears anybody (`broadcast-worker/src/groups.js:112`). Presence must not depend on which drawing cue is up.
2. **No presence for a late joiner.** `hello` carries ids only. Where each person is, their colour, their name: none of it is kept.
3. **No batching.** Each message is fanned out at once to everyone, and each one reads storage four times and walks every socket (`:291` to `:300`, `:277` to `:283`, `:622` to `:634`). That is N squared. Inferred: fine for 15 drawers, not for 100 people sending positions several times a second through one Durable Object.
4. **No size or rate cap** on what a member sends, and no filter on typed text, which will be shown to a room.
5. **One consumer on the page.** The hall link's `message` goes to `brushTake` alone (`main.js:417` to `:418`), which drops anything that is not a stroke (`core/brush.js:866` to `:868`). `peer` is not passed on at all. The link itself is private to the brush (`core/brush.js:453`).
6. **No clock.** The hall client throws the time reply away (`touch/hall.js:157`). The shared clock comes from the Room socket, which every follower also holds, so this is fine as long as scenes read `core/room-clock.js:85`.

### 2e. Where the six pieces will hurt, and why

The seams behind those numbers. Each item names its structural cause.

**A. Boot order is held up by one import line (verified by running).** The module graph has 207 modules and three import cycles. The big one is 18 modules: `core/store.js` imports nine schema files (`:56` to `:64`), every schema file imports `save` from the store, and `core/schema-visual.js:30` imports its own parent, `core/schema.js`. I imported each of the 18 first, in a fresh process: 17 of 18 crash with the same "before initialization" error that killed the page on 2026-11-24. Only `core/schema.js` is a safe way in. The page boots because `main.js:35` (`platform/worker-bridge.js`) happens to reach `core/schema.js` before anything reaches the store. `tools/boot-order.test.mjs` replays main.js's order, so it catches a bad edit to main.js and nothing else. `core/camera-size.js` fixed one leaf; the cause is untouched. Every new scene adds modules near this cycle.

**B. A layer has no plug-in point (verified).** Section 2c. The engine has one named slot and one `registerX` per layer.

**C. Many-writer rooms do not exist yet (verified).** Section 2d. Pieces 3, 4 and 5 all need it.

**D. Live state that is not a setting is hand-wired (verified).** Section 2b. The comm window and any scene moment need this.

**E. Saved state still crosses page kinds (verified by reading, not run).**
- Every page kind shares `openfocus.v1` and `signal.v1.extra`. A follower saves the scene it is watching as its own (`core/store.js:786` to `:790`, stated at `core/broadcast.js:27` to `:30`). So a phone that watched the talk opens the everyday page on the talk's last scene.
- `broadcastGoLive` marks the livestream session active and saves it (`core/broadcast.js:1332` to `:1334`). Any later non-follower page in that browser reopens every active session at boot (`:1681`), with the saved key. So an everyday tab opened on the talk laptop becomes a second broadcaster to `livestream`. `TALKS.md:95` warns that two broadcasters make viewers flip between them. Commit 8341171 fixed the slide half of this leak. This half is still open.

**F. "What page is this" has several owners (verified).**
- `core/presenting.js:21` to `:23` knows three kinds. main.js keeps seven more flags of its own (`main.js:193` to `:217`, `:623`): `followRoom`, `livestream`, `replayMode`, `drawOnly`, `presentPage`, `pageThreadOnly`, `followTab`.
- `livestream` is tested on 14 code lines (`main.js:501` to `:1359`) and 4 in `ui/screens/chrome.js:215` to `:277`.
- The camera has its own role (`core/camera.js:64` to `:70`), set from main.js's flags (`main.js:714`).
- The audio cushion has its own follower flag (`js/idle-ahead.js:111`, set at `core/broadcast.js:1459`).
- `platform/presentation-receiver.js:255` to `:260` reads the address again.
- Other facts with several owners: the relay host is written in six files (`platform/broadcast-socket.js:34`, `platform/presentation-receiver.js:183`, `controller.html:373`, `remote.html:137`, `touch/main.js:17`, `tools/presentation-entry.html:21`). The password's storage name `mirror.pw` is spelled out in three files besides its owner (`platform/presentation-login.js:38`). The room name `livestream` is declared twice (`core/broadcast.js:186`, `platform/broadcast-socket.js:135`). "This is a machine setting" is decided twice, by key in `core/store.js:749` and by section in `core/presets.js:246`.

**G. The outside pieces speak other dialects (section 6).** The engine's passes have one colour target and no depth buffer (`gpu/engine.js:258` to `:281`), so anything 3D must render to its own texture and be composited.

**H. The audience's page is an iframe on another site (verified).** Phones join at the second site, which lays this app over itself in an iframe made with `allow = 'fullscreen'` only (`solarmeditation/site/event.js:103`). No camera is delegated. A camera-vision game on phones needs that site changed and deployed by its own script, or the audience joining this site directly. That iframe page also makes no sound of its own (`main.js:164` to `:169`).

**I. Cross-origin isolation blocks embeds (verified header, inferred effect).** Every path is served `Cross-Origin-Embedder-Policy: require-corp` (`_headers:13` to `:16`). A YouTube iframe will not load under it, and scripts or models from a CDN load only if the CDN sends the right headers. The Kilauea video should be a slide file like the others. three.js and vision models should be copied into the repo, not loaded from a CDN.

**J. Paused scenes freeze unless they say they are moving (verified).** The loop rests when nothing changes (`main.js:1399` to `:1408`), and the list of layers that can hold it awake is hand-written (`gpu/engine.js:848` to `:851`).

**K. Operational, noted only.**
- The zone's browser cache (240 minutes) overrides `_headers`, so viewers can run old and new modules together. More modules widen that. The proposed cache rule should land before Monday's rehearsal. One cheap guard inside the scene registry: stamp a scene's lazy import with the build (`./gpu.js?v=` plus `BUILD`).
- The camera goes through a separate test relay that takes no password (`platform/camera-relay.js:7`, `:16`, `platform/camera-transport.js:28`). The room name is fixed and this repository is public, so anyone could send a picture into the talk.
- `tools/follow-mute.test.mjs` fails one of three tests on this Mac's Node 25.6.1: Node now has its own `localStorage`, and the test's stand-in uses `??=` and loses to it. A one-line fix.

## 3. Ranked refactors

### Do before building (Friday)

**R0. Pin the boot order. 30 min, 2 files.**
- What: make `import './core/schema.js';` the first import in `main.js`, with a comment saying why. Add `tools/graph.test.mjs`: the cycles are exactly today's three, every entry point meets `core/schema.js` first, and no file under `scenes/` imports the store or a schema file.
- Payoff: all six pieces add modules, some by agents in parallel. This makes the 2026-11-24 crash impossible to recreate by adding an import.
- Risk: very low. `core/schema.js` is already the first cycle member met. This only makes it deliberate.

**R1. A scene registry. 240 min, 2 new files, 5 edited once, 1 test.**
- What: `core/scenes.js` (imports nothing) holds `defineScene` and the list. `scenes/index.js` is the manifest, one import line per scene. Then one loop each in:
  - `gpu/engine.js`: a generic `registerLayer(layer, slot)` with arrays for resize, update, encode, draw, busy and doze.
  - `core/store.js`: registered scenes' state joins `load`, `buildExtra`, `applyExtra` and `sharedLayers`.
  - `core/schema.js`: registered scenes' controls and sections join `CONTROLS` and `SECTIONS`.
  - `ui/screens/drawer.js`: their sections and header switches.
  - `main.js`: create and register each.
- Payoff: pieces 1, 3, 4, 5 and 6 each become one folder plus one manifest line. Seed the manifest with all the names first and parallel agents never edit the same file. A scene's state rides presets, Journey steps and the broadcast with nothing more written.
- Risk: low if it is strictly additive. The nine existing layers are not migrated. The test must prove that an empty registry leaves a snapshot byte for byte as it is now, and that a fake scene round-trips through save, load, snapshot and follower apply.
- Note: scene files take `save` from the registry's context and never import the store, so they cannot join the cycle in A.

**R2. A room bus with presence. 120 min, 1 new file, 3 edited, 1 relay deploy.**
- What, on the page: `core/room-bus.js`, where a scene says which message types it takes and gets `send`, `join` and `leave`. `main.js:417` to `:418` hands the hall's `message` and `peer` to the bus, and the bus hands strokes to `brushTake` as now.
- What, on the relay (`broadcast-worker/src/index.js`, the Hall only): message types named as presence go to everyone whatever the drawing phase, the latest one per member is kept and sent in `hello`, they are batched into one message a few times a second, and each is capped in size and rate.
- Payoff: pieces 3, 4 and 5 are each a scene that names its message types.
- Risk: medium. The relay deploy touches the room that cues 17 to 24 use. Keep the stroke path exactly as it is and put every new behaviour behind new type names. Rehearse a drawing cue after the deploy.
- R1 and R2 touch different files except two lines of main.js, so they can run side by side.

**R3. Stop saved state crossing page kinds, the small version. 60 min, 3 files, 1 test.**
- What: (a) a follower page does not write the scene records. (b) A session started by `broadcastGoLive` is not saved as active, or is reopened only on a presentation page.
- Payoff: protects Tuesday itself. Robert will have other tabs open on that laptop all week.
- Risk: low for (b). Medium for (a), because the follower's machine settings live in the same record: write only those keys, or skip the write.

### Do alongside, when first needed

**R4. Declared remote controls. 120 min, 3 files, 1 test.**
- What: a schema row may carry `remote: { audio, live }`. The receiver accepts any control that has it (old `CTL_IDS` kept), reports its position in a generic map beside the short keys, and `LIVE_AUDIO` gains the flagged ids. `SHOW_DEFAULTS` folds into `FADERS`.
- Payoff: a new iPad fader is two places: the schema row and one `FADERS` line.
- Risk: low. Old faders keep their old path.
- When: with the first new fader. If the new pieces are driven by cues, it can wait.

**R5. A live-act registry. 90 min, 1 new file, 3 sites in `core/broadcast.js`, 1 test.**
- What: `defineAct({ key, wire, take, release })`. `stateBody` spreads the registered acts in, the follower loop takes them, the release path releases them. The existing acts stay hand-written.
- Payoff: wire state that must not be saved (the comm window's "shown") is one declaration.
- When: only if a piece needs it. A scene moment written as a time stamp in scene state (section 4, rule 5) needs none of this.

**R6. One page descriptor. 45 min, 2 files.**
- What: `core/presenting.js` also holds `{ kind, livestream, drawOnly, replay, room }`, set once by main.js. New code asks it. The existing conditionals stay where they are.
- Payoff: the cockpit and an audience page do not add a ninth flag.

**R7. Tests. 90 min.**
- `tools/show-controls.test.mjs` (60 min): the five lists in 2a agree, and every routed id is a real control.
- Fix `tools/follow-mute.test.mjs` on Node 25 (10 min).
- One "talk gate" script that runs the talk's suites in one command (20 min), so every agent runs the same gate before a push.

### Leave until after the talk

- **Splitting `main.js` and `core/broadcast.js`.** `boot()` is one function of about 1,210 lines (`main.js:262` to `:1474`) and the file has 99 imports. `core/broadcast.js` is 1,684 lines with the broadcaster's and follower's halves sharing module state. Both work. Splitting them this week risks the talk path for no gain on the six pieces.
- **Breaking the 18-module cycle for good**, by having old layers register with the store. R0 contains it.
- **Moving the nine existing layers onto the scene registry**, and the existing faders onto R4.
- **A command stream for followers** (section 5).
- **Full storage separation per page kind**, and one owner for "machine setting".
- **The controller as modules shared with the app.** It is one self-contained file today. Splitting it puts the iPad at the mercy of the mixed-cache problem.
- **One constant for the relay host and the password's storage name.** Six copies, all correct, harmless this week.
- **A password on the camera relay.** Not a refactor; note K.

### What needs no refactor at all

- **Piece 2, the comm window.** The camera already has one owner (`core/camera.js`) and one panel (`platform/camera-panel.js`). It needs one new idea: armed versus shown. Today the switch opens and closes the camera itself (`core/camera.js:96` to `:99`), so tying the switch to the duck would restart the camera on every press. Keep the camera open and sending while armed, show the panel only while the duck is held, and carry "shown" in `cv` (`core/camera.js:136` to `:152`). The thin box and the flicker are the panel's own styles. Three files.
- **The Kilauea video and any pre-rendered journey leg**, as slide cues. Slides already follow, pause, seek and land late joiners.
- **New cues.** `tools/deck.mjs` writes the Journey, the iPad's cue list and the slide order from one file, and a cue may have no slide. Scene switches are controls, so a cue can bring a scene in with no new command kind. The deck's file names and title are fixed to the last talk (`core/presentation.js:31` to `:33`, `platform/presentation-receiver.js:262`), which is cosmetic.
- **Typed text entry.** The toolkit has text fields and a touch keyboard drawn in the canvas (`platform/soft-keyboard.js`).
- **Each scene's GPU half**, built against the contract below on a test page of its own, starting now, before R1 lands. Only the hookup waits.

## 4. The scene contract

Two halves, because the schema, the preset replay list and the Journey's tables are all built once as their modules load (`core/schema.js:51`, `core/presets.js:217`, `core/journey.js:753` to `:757`). A scene's controls must exist by then. Its GPU code need not.

```js
// scenes/<name>/def.js   small, loaded at boot, imports core/scenes.js only
defineScene({
  id: 'world',                  // prefixes every state key and control id: worldOn, worldZoom
  label: 'World',
  slot: 'under',                // 'under': with the strobing layers, between the field's back and front
                                // 'over':  above the slides, below the UI
  state: { worldOn: false, worldZoom: 0.2, worldQuakeAt: 0 },   // defaults: numbers, booleans, short strings
  ranges: { worldZoom: [0, 1] },                                 // clamped on load, recall and follow
  machine: [],                  // keys that never ride a preset, a Journey step or the broadcast
  controls: ctx => [ /* schema rows; ctx.save() in each set; remote: {...} puts a row on the iPad */ ],
  room: { types: ['toss'], take(msg, from) {}, join(id) {}, leave(id) {} },   // optional: many-writer messages
  act:  { of(S) {}, take(S, x) {}, release(S) {} },                           // optional: live state, never saved
  pageThread: false,            // true if it needs the camera, the DOM or sound
  load: () => import('./gpu.js')                                 // fetched the first time the switch goes on
});

// scenes/<name>/gpu.js
export function create({ device, format, platform, text, clock, audio, room }) {
  return {
    resize(pixelW, pixelH, dpr) {},
    update(t, dt, lum) {},      // reads S; does nothing while its switch is off
    encode(encoder) {},         // optional: compute, and any pass of its own (3D with depth goes here)
    draw(pass) {},              // composites into the engine's pass
    ui(ui, app) {},             // optional: immediate-mode controls
    busy() { return false; },   // true only while it moves on its own, so a paused page can rest
    doze(on) {},                // optional: stop media while the page is hidden
    destroy() {}
  };
}
```

The rules a scene keeps:

1. No allocation in `update`, `encode`, `draw` or `ui`.
2. Anything 3D renders into its own texture with its own depth, then draws one quad. The engine's passes have no depth.
3. Effects are even around the centre. Nothing pulls the eye to one side.
4. Machine and render settings go in `machine` and never travel.
5. A moment is a time stamp on the room clock held in scene state (`worldQuakeAt`), and the picture is a function of the clock minus the stamp. A late joiner then lands mid-quake with no message replayed.
6. Sound goes through `ctx.audio`, never a module import, and only on the page thread.
7. It imports nothing from `core/store.js` or `core/schema*.js`.

Which pieces fit:

| Piece | Fits as is? | Needs |
| --- | --- | --- |
| 1. Cockpit | Yes: slot `over` plus `ui` | R1. Or a plain `ui/screens` file if only the laptop shows it |
| 2. Comm window | Not a scene | Nothing: extend the camera modules |
| 3. Particle people | Yes, with `room` | R1 and R2 |
| 4. Ball toss | Yes, with `room` and `pageThread` | R1 and R2, plus the camera question in H |
| 5. Worries on fire | Yes, with `room` and text | R1 and R2. The nearest thing in this repo is `gpu/word-smoke.js`, which already turns word ink into a simulated field |
| 6. World model | Yes: slot `under`, snapshot state only | R1, and a port (section 6) |

## 5. Snapshots or commands for followers

**What exists (verified).** It is already a hybrid. The durable half is the state message: the whole snapshot (15,765 bytes at default settings, 345 shared keys and 351 layer keys), plus the run flag, a room-clock stamp, the slide's place and the live acts. The relay keeps the last one and hands it to each joiner. The passing half is beacons, words, strokes and the seek, which are relayed and never stored. Sends are held to one per send window (`SEND_DELAY_MS`, `core/broadcast.js:85`).

**What the slow pause was.** The follower had no pause event. It saw the slide's place change between two states, judged that as "land again", and landed by seeking, which reloaded the video. That is a fault in deriving an event from two states. It is not a fault of snapshots, and `seekRun` in `gpu/slides.js` fixed it.

**Commands only: no.** A late joiner needs either a log replayed from the start, or a relay that understands the app well enough to fold commands into a state. Followers running the cues themselves would also need the same deck and the same code as the laptop, and the cache problem means they often do not have it. Snapshots are why every viewer ended up where the laptop was, whatever they missed.

**For this talk.** Leave the follower path alone. For the new pieces:
- Scene settings ride the snapshot through R1, for free.
- Scene moments (quake, ignition, a toss) are room-clock stamps in scene state. They ride the snapshot, a lost message heals on the next one, and a late joiner lands in the middle.
- Fast many-writer traffic (positions, typed text) goes through the Hall by R2, never through the snapshot.
That covers all six pieces with no new follower machinery.

**Later.** Two changes, in this order:
1. Number the acts. Each act goes out at once as a passing message with a sequence number, and each state says the last number it includes. A follower applies an act the moment it arrives and skips whatever a state already covers. That ends deriving events from differences. About 240 minutes, with tests.
2. Send the scene by reference: the deck's revision, the step, and only what has moved since the step. This is the second use of "determinism replaces transmission" that `documents/broadcast-economics-and-av-blueprint.md` already names. It shrinks the message from about 16 KB to a few hundred bytes, and it needs the deck revision guard that commit 25fe9ff began.

## 6. Where the outside material lives

Located by a search pass over the sibling folders. The file and line evidence is that pass's reading, not mine, except the iframe line in H. Portability is a judgment.

| Piece | Where | Built on | Into this app |
| --- | --- | --- | --- |
| Flame, live | `explorations/spellaria/prototypes/html/flame-live.html` (267 lines), `fireplace-live.html` (362) | WebGL2 with half-float (16-bit) textures, own canvas and loop, no dependencies | The GLSL must be rewritten as WGSL. Small. Moderate |
| Flame, exact 16-bit integer | `explorations/spellaria/prototypes/html/int-lbm-live.html` (1,053 lines) | WebGPU and WGSL, own device and loop | Shaders carry over, the host glue is rewritten. Moderate. Likely the "16-bit flame", to confirm |
| Ball toss | `webgpu-vision/demos/ball-toss/index.html` (3,697 lines) | three.js WebGL scene from a CDN, own loop | The scene cannot share this canvas. The toss physics is small to redo |
| Hand and face tracking | `webgpu-vision/src/pipeline.js`, `face-pipeline.js`, workers, models in `models/` | its own WGSL inference in workers, each with its own GPU device, built for cross-origin isolation | Imports nearly as is: landmarks arrive by message. Easy on a laptop. Unproven on phones beside this renderer |
| Head parallax demo | `3d-parallax-head-hand-tracking-demo` | three.js WebGL, MediaPipe from a CDN | Superseded by `webgpu-vision`. Skip |
| Particles | `explorations/sonara/js/visuals.js` (7,014 lines now) | WebGPU compute inside one large closure tied to its page | Hard to lift out. Not needed: this app has `gpu/particles.js` and `gpu/confetti.js` |
| Volcano audification | `volcano-audio`: `workers/audio-worklet.js` (1,045 lines), `js/data-fetcher.js` (1,757) | AudioWorklet, data chunks from a storage bucket, a decompressor from a CDN | The worklet lifts out. The fetch code is tied to that site's UI and must be cut free. The bucket must allow this origin, and the decompressor must be copied in. Moderate |
| Earth, "share his work" site | `HEARTS/earth/earth.js` (586 lines), 8K textures | three.js r128 WebGL, own loop, scroll-driven | Needs a rewrite to draw here. A textured sphere with day and night shading is a modest WGSL job, and the textures are reusable. This is my best match for the "3D world model", to confirm |
| High Water | the High Water proposal folder under `funding/`, in its `proto/` (`flood.html` 4,718 lines, `webgpu_renderer.js` 1,646, `wgsl_shaders.js` 1,267) | three.js WebGPU build, but with a raw WGSL renderer that takes an outside device, lidar heightmap tiles, flood simulation in three's shader language | The closest of all to this engine. Terrain and water renderers carry over. The flood simulation needs a port. Its globe tier exists as a design and data, not as code |
| Solar-system model | not found | | Has to be built, or shown as video |
| Audience site | `solarmeditation/site/event.js` | plain scripts, lays this app over itself in an iframe | The drawing client is this repo's own code. See H |

## 7. Open questions only Robert can answer

1. **Which legs must be live and steerable on Tuesday, and which can be video cues?** Earth, the earthquake, the flight out and the solar system have no native code here, and no solar-system model was found. As slides they are synced and late-join-safe today. This decides whether piece 6 is the week's largest build or a 20 minute cue.
2. **How many people, and where do they join?** Thirty in a room and three hundred on a call need different relay work (R2's batching). Joining at the second site means the iframe, and a camera game there needs that site deployed. Joining this site directly means a new audience page kind.
3. **Does the ball toss need the camera on every phone, or is a swipe enough for the audience with camera vision on the laptop alone?** Camera vision on every phone is the single riskiest item: permissions, load, and no rehearsal with a full room.
4. **Does the audience see the cockpit, or only the laptop?** Projector and viewers means a scene. Laptop only means a screen file and no wire state.
5. **How do remote viewers hear Robert's voice: the call, or the app?** If the call, the comm window is picture only and "mute followers" stays on. If the app, voice is sent in recorded pieces, arrives noticeably late and will not match the picture.
6. **Which world model and which flame?** I found the HEARTS Earth and three flame candidates. Confirm, or point at the right ones.
7. **May typed worries appear on every screen unfiltered?** If not: a length cap and a word filter at the relay, or the laptop shows them and phones show only their own.

## Appendix: checks run

All read-only.

- Import graph and cycles over 207 modules from `main.js` and `worker-entry.js`: three cycles, of 18, 3 (`js/audio.js`, `js/room.js`, `core/sun-hum.js`) and 2 (`core/journey.js`, `core/perform.js`) modules.
- Each member of the 18-module cycle imported first in a fresh process, with the boot-order test's stand-ins: 17 fail, `core/schema.js` passes. `main.js` passes.
- A trace of evaluation order: `main.js` first meets the cycle at `core/schema.js`, by way of `platform/worker-bridge.js` and `core/audio-shell.js`.
- The five controller lists compared by script: 17 faders, all routed, all with a status key and a default.
- One state message built from default settings: 15,765 bytes. 813 controls, 714 replayed, 102 machine.
- Suites run: `boot-order`, `presenting`, `livestream-url`, `presentation-login`, `presentation-gate`, `slide-join` and `broadcast-livestream` pass. `follow-mute` fails one of three (note K).
