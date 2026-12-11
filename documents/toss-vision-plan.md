# Ball toss: vision heat, tiers and hosting plan

Written 2026-12-11 for the talk on Tuesday 2026-12-15. A read-only study of `webgpu-vision` (the sibling repository) and this repository. No code was changed in either.

How to read it.

- `wv/` is the sibling repository `webgpu-vision`. `ts/` is this repository.
- **V** means I read that line or ran a read-only check. **I** means inferred or estimated, not measured.
- Units. The cost of one inference or one frame is in ms, because that is what the `[BENCH]` lines print. Every clock duration is in minutes. Every rate is per second.
- **No phone has been measured in either repository.** Every recorded number is from a MacBook Pro M1 Max (V: `wv/benchmark/BENCHMARK_RESULTS.md:3`, `wv/README.md:99`, `wv/engine/OPTIMIZATION-LOG.md:7`). Phone figures below are proportions carried over from those, and are marked I.

## 1. Verdict

1. The heat is mostly waste around the models, not the models. With two hand slots and one hand in view, the heaviest model (the palm detector) runs again on every frame for as long as the page is open, the face runs the 478-point model, and the camera is asked for 60 frames a second.
2. Robert's decisions (one hand, light face, vision only during the toss) cut the inference work by about two thirds while the toss is up, and to nothing outside it. Running the face at half rate makes it three quarters, and Lite's rates leave about a ninth of today's. All in M1 Max units (I).
3. Detection only is enough for head parallax. Ball-toss already has that mode. It needs no landmark model, no blendshape model and no ONNX Runtime.
4. Lite should be WebGPU Vision run less often, not MediaPipe. MediaPipe's only other delegate is single-thread CPU, and the only CPU numbers recorded (ONNX Runtime's WASM, on the laptop) put the hand models 2.9 to 5.5 times slower than the WGSL engine.
5. Build Swipe first, as the floor: no camera, no models, and touch already reaches the page inside the second site's iframe, as drawing does. Phones with no WebGPU are the one gap (6d). Vision is a second input that produces the same throw event. Phones start at Lite. Whether vision ships to phones is decided by a two-minute phone measurement, not by this document.

## 2. The heat budget

### 2a. What is alive at once in ball-toss today

With the WebGPU backend and default settings (V: `wv/demos/ball-toss/index.html:484`: `numHands '2'`, `faceMode 'landmark'`, `palmEngine 'ort'`):

| Worker | Made at | Own GPU device | Works every frame? |
| --- | --- | --- | --- |
| Palm detector (ONNX Runtime by default) | `wv/src/pipeline.js:210` | yes (I for ORT; V for the WGSL one, `wv/src/palm-worker-wgsl.js:75`) | yes, whenever a hand slot is empty |
| Hand landmarks, slot 0 | `wv/src/pipeline.js:211` | yes (V: `wv/src/landmark-worker-wgsl.js:115`) | yes, while a hand is tracked |
| Hand landmarks, slot 1 | `wv/src/pipeline.js:211` | yes | only with a second hand |
| Face detector | `wv/src/face-pipeline.js:224` | yes (V: `wv/src/face-detection-worker-wgsl.js:96`) | only until a face is found (landmark mode) |
| Face landmarks | `wv/src/face-pipeline.js:229` | yes (V: `wv/src/face-landmark-worker-wgsl.js:104`) | yes (default mode) |
| Blendshapes (ONNX Runtime) | `wv/src/face-pipeline.js:226`, `:250` | yes (I) | no: ball-toss passes `runBlendshapes: false` (V: `index.html:2583`) |

That is 6 workers and 6 WebGPU devices, plus the three.js WebGL context on the page (V: `index.html:566`). Safari adds a small reader worker for camera frames (V: `wv/src/frame-source.js:6` to `:11`). MediaPipe is not loaded unless its backend is chosen (V: `index.html:3561` to `:3563`).

The "Hands" menu does nothing for WebGPU Vision: it always tracks two (V: `index.html:3287`).

### 2b. Per stage

Isolated numbers are one model alone, headless, with its submit and readback (V: `wv/engine/OPTIMIZATION-LOG.md:203` to `:206`). Live numbers are the round trip the `[BENCH]` line reports (dispatch to result on the page thread).

| Stage | When it runs today | One run, M1 Max | Source | Note |
| --- | --- | --- | --- | --- |
| Palm detection, 192×192 | Every frame while any slot is empty and none is in flight. With one hand in view that is always. | 9.75 ms isolated. First live resolutions 47 to 51 ms. | V: `wv/src/pipeline.js:394` to `:398`; `OPTIMIZATION-LOG.md:203`; `wv/COMPUTE-OPTIMIZATION-AUDIT.md` "Init timing" | **Not in the `[BENCH]` hand number.** It is fired and not awaited (V: `pipeline.js:406`; the timer wraps `processFrame` only, `index.html:2294`). |
| Palm extras | Every palm run | 153 KB read back for 0 to 5 survivors; a 442 KB preview copy, a second map and a 36,864-step loop; one console line | V: audit Finding 3 (not built); `wv/src/palm-worker-wgsl.js:207` to `:230`, `:253` to `:255` | Ball-toss turns the preview on (V: `index.html:2084`) although its canvas was removed (V: `wv/captains-log/2026-06-20.md`). The console line is not behind a log gate. |
| Hand landmarks, 224×224, standard f16 | Each tracked hand, each camera frame | 3.20 ms isolated (1.84 ms GPU only). Live about 5 ms for one hand, 8 ms for two. | V: `OPTIMIZATION-LOG.md:204`, `:29`; `wv/README.md:109` to `:110` | The steady cost of tracking. Small. |
| Face detection, 128×128 | Landmark mode: until a face is found. Detector mode: every frame. | 3.11 ms isolated. Live 7 to 8 ms mean. | V: `OPTIMIZATION-LOG.md:205`; `wv/WORK-PLAN.md:494`; `wv/KNOWN-ISSUES.md:28` | |
| Face landmarks, 256×256, 478 points | Default mode: every camera frame | 7.02 ms isolated (5.99 ms GPU only). Live about 13 ms. | V: `OPTIMIZATION-LOG.md:206`, `:29`; `wv/README.md:122`; audit "Baseline Numbers" | The largest steady cost today. |
| Blendshapes | Never per frame | No inference number recorded | V: `index.html:2583` | The worker still loads ONNX Runtime (23 MB on disk, V: `wv/vendor/onnxruntime-web`) and warms a session (V: `wv/src/face-blendshape-worker.js:36` to `:44`). Load cost only. |
| Camera capture | Asked for 480×360 at 60 a second | Unmeasured | V: `index.html:2635` | On a phone whose front camera gives 60, every tracker runs up to twice as often as on one that gives 30. |
| Frame upload | Each inference uploads the whole frame to its own device: palm, landmark and face make 3 uploads a frame | About 2 to 3 ms a frame for 4 uploads (the log's estimate) | V: `palm-worker-wgsl.js:166`, `landmark-worker-wgsl.js:269`, `face-detection-worker-wgsl.js:251`; `OPTIMIZATION-LOG.md:121` | |
| Readbacks | Every result | About 2 to 3 ms a frame in all (the log's estimate) | V: `OPTIMIZATION-LOG.md:123`; `wv/engine/model-runner.js:1110` to `:1121` | Hand: 128 numbers over 4 small maps. Face detector: 15,232 numbers (V: `face-detection-worker-wgsl.js:321`). Palm: 38,304. |
| Page-thread JS | Every result | Messaging 1 to 2 ms (the log's estimate) | V: `OPTIMIZATION-LOG.md:120`; audit Finding 2 (not built) | 42 objects per hand result (V: `pipeline.js:148` to `:170`), 478 per face result (V: `wv/src/face-pipeline.js:147` to `:157`), 63 One Euro filters per hand. |
| three.js scene | Every display frame, plus an immediate draw when a result lands | Unmeasured | V: `index.html:566` to `:568` (antialias, pixel ratio up to 2), `:2703` to `:2712` | I: on a phone this is the largest steady GPU load after inference. It does not come along; the scene is redrawn in this engine. |

### 2c. What it adds up to

Share of each second spent on inference, in M1 Max units: isolated ms × runs a second ÷ 10. This is for proportion only (I). A phone's GPU is several times slower, so the same work fills a larger share of each second there, which fits "runs perfectly and gets hot".

| Configuration | Palm | Hand | Face | Total |
| --- | --- | --- | --- | --- |
| Today, one hand in view, camera at 30 a second | 20 to 29% | 10% | 21% (landmarks) | 50 to 60% |
| Today, camera at 60 a second, if the trackers keep up | 20 to 29% | 19% | 42% | 80 to 90% |
| One slot and face detector only, all at 30 a second | 0 while tracked | 10% | 9% | 19% |
| **Full** as specified in section 4 | 0 while tracked | 10% | 5% | 14% |
| **Lite**, hand resting in view | 0 while tracked | 5% | 2% | 6% |
| Lite, while a ball is held | 0 | 10% | 2% | 11% |
| Searching, no hand in view: today | 20 to 29% | 0 | 21% | 40 to 50% |
| Searching: Full (5 searches a second) | 5% | 0 | 5% | 10% |
| Searching: Lite (3 searches a second) | 3% | 0 | 2% | 5% |

The palm range is 20 runs a second (from its 47 to 51 ms live round trip) to 30 (one per camera frame).

## 3. Ranked levers

Cheapest first. Savings are in the M1 units of 2c unless a source is named. "Feel" is the risk to how the throw feels.

| # | Lever | Saves | Build | Feel |
| --- | --- | --- | --- | --- |
| 1 | **Pin the camera to 480×360 at 30 a second**, with `max`, and log what the phone really gave (`track.getSettings()`). Today it asks for 60 (V: `index.html:2635`). | Up to half of everything on a phone that delivers 60. Nothing on one that delivers 30. | 5 min | None at 30. |
| 2 | **Preview off, palm console line gated.** | About 1 ms and a 442 KB readback per palm run (audit Finding 1's estimate). | 5 min | None. |
| 3 | **One hand slot** (decision 1). The palm detector then runs only while no hand is tracked (V: the rule at `pipeline.js:394` already says so; two slots defeat it). Also one landmark worker and device fewer. | 20 to 29 points of the 50 to 60: about 40 to 50% of all inference with one hand in view. | 45 min. `HandTracker` has no such option today. | None for a one-handed throw. With two hands in view it keeps the first one found. |
| 4 | **Throttle the search.** With no hand, search 5 times a second (Lite: 3), not every frame. | Searching cost from 20 to 29% down to 5% (3%). | 10 min | A raised hand is picked up within one search period. |
| 5 | **Face detector only** (decision 2). No face landmark worker, no blendshape worker, no ONNX Runtime. | Face cost 7.02 to 3.11 ms a run (56% less); live 13.5 to 7 or 8 ms (V: `WORK-PLAN.md:494` to `:495`). 2 workers and 2 devices fewer. | 60 min: the crop and averaging live in the demo page, not the library (V: `index.html:2403` to `:2575`, `:1386` to `:1422`). | None to the throw. Parallax: see 3a. |
| 6 | **Vision alive only during the toss** (decision 3), and stopped while the page is hidden. | All of it, outside the toss. | 20 min. Neither tracker has a `destroy` today (V: only `PalmWorker.terminate`, `pipeline.js:68`). | None. |
| 7 | **Inference rate apart from display rate.** Face at 15 a second in Full and 5 in Lite. Hand at 15 in Lite, rising to the camera's 30 only while a ball is held. One Euro filtering and the demo's interpolation ramp fill the display frames between. | Face: half to five sixths. Hand in Lite: half while not holding. Lite in all: 6% against Full's 14%. | 60 min | The real risk. See 3b. |
| 8 | **f16 weights.** Hand landmarks are f16 by default already (V: `pipeline.js:236`). The face detector's f16 build is done and falls back to f32 by itself (V: `face-detection-worker-wgsl.js:150` to `:158`); its weights are untracked in `wv` and must be copied (V: `wv` git status, `WORK-PLAN.md:444`). The palm detector is f32 only (V: `palm-worker-wgsl.js:94`). | 5 to 10% live, and half the memory (V: `wv/README.md:130`). | 0 min for the two that exist. A palm f16 build is about 90 min (I) for a model that now only runs while searching. | None. Skip the palm build. |
| 9 | **Flat landmark arrays** (audit Finding 2, not built). | Small once the 478-point face is gone: 42 objects per hand result. | 120 min (the audit's size) | None. After the talk. |
| 10 | **GPU anchor decode** (audit Finding 3, not built). | Palm readback 153 KB to about 400 bytes; the face detector could have the same. Worth less once the palm runs 5 times a second. | 240 min (the audit's size) | None. After the talk. |
| 11 | **One worker and one device for palm and landmarks.** With one slot they never run in the same frame. | One device and one frame upload fewer. | 120 min (I) | Medium: new code in the hot path. Only if the phone test blames the device count. |
| 12 | **A smaller camera frame**, 320×240. | Upload bytes down 56%, on a step worth 2 to 3 ms a frame. | 5 min | A hand a third of the frame wide falls from 160 to 107 px before it is warped up to 224. Grab and pinch get less sure. Last resort. |

Not a lever: a motion gate in front of the palm detector. On a hand-held phone the picture always moves (I).

Already done upstream and worth keeping: ball-toss releases the camera when the tab is hidden (V: `index.html:3656` to `:3690`), and the frame source drops frames while hidden (V: `wv/src/frame-source.js:27` to `:28`).

### 3a. Is detection alone enough for parallax? Yes.

Three face models exist (V: `wv/models/face/`, `wv/README.md:204` to `:209`):

| Model | Input | Files | Runs in | Cost, M1 Max |
| --- | --- | --- | --- | --- |
| `face_detector` (BlazeFace, 896 anchors, a box and 6 keypoints) | 128×128 | 404 KB f32, 202 KB f16 | WGSL engine | 3.11 ms isolated, 7 to 8 ms live |
| `face_landmarks` (478 points) | 256×256 | 4.8 MB f32, 2.4 MB f16 | WGSL engine | 7.02 ms isolated, about 13 ms live |
| `face_blendshapes` (52 weights from 146 landmarks) | landmarks | 1.9 MB ONNX only | ONNX Runtime only | not recorded |

The cheapest path to a head position is the detector alone, and ball-toss's "detector" face mode is exactly that (V: `index.html:2403`): the head's x and y are the mean of the box centre and the 6 keypoints, and depth is the box width against its first value (V: `index.html:1386` to `:1422`). The landmark model and the blendshape model add nothing parallax uses.

The cost is jitter. The raw box centre wobbles ±0.04 of the frame with the face still (V: `wv/KNOWN-ISSUES.md:31`), and that document still recommends landmark mode for parallax. Since then the detector path gained the 7-point average, a crop around the last box at margin 4.5 (zero ghost faces, 1.32 px jitter in the same-session run; V: `WORK-PLAN.md:428` to `:437`), a smoothed crop centre and the One Euro filter. Robert asked for this mode for phones on 2026-09-29 "to cut heat" (V: `WORK-PLAN.md:425`). If it still shimmers on a phone, lower the parallax amount before reaching for the landmark model.

One known fault is left alone for Tuesday: the detector's input range should be [-1, 1] and is [0, 1]. The fix is blocked on a false-face check in a real room (V: `WORK-PLAN.md:465` to `:471`).

### 3b. What Lite risks, and the cure

At 15 results a second the hand moves twice as far between frames. The next crop comes from the last landmarks (V: `pipeline.js:557` to `:604`), so a fast throw can leave the crop, the hand flag drops, and after 3 misses the slot is dropped (V: `pipeline.js:206`). Ball-toss then deletes the held ball without throwing it (V: `index.html:1848` to `:1854`). That is the one way Lite spoils the feel. Two cures, both in the build brief:

- **The rate follows the gesture.** Track at 15 a second while the hand is open, and at the camera's 30 from the moment a ball is held until it is released. A hold lasts well under a tenth of a minute, so the average stays near Lite's.
- **Lost while holding is a release.** If the hand vanishes with a ball held and moving, throw it with the last velocity.

### 3c. MediaPipe as the Lite tier? No.

- The demo's toggle uses `delegate: 'GPU'` everywhere (V: `wv/demos/ball-toss/hand-worker.js:13`, `face-worker.js:21`, `:26`, `index.html:1958` to `:1971`, `:3265`).
- The bundled SDK knows two delegates: `'GPU'`, and everything else, which is CPU (V: `wv/demos/ball-toss/mediapipe-vision.js`, the `"delegate" in e && ("GPU" === e.delegate ? ... : ...)` branch). The bundle has no thread or SharedArrayBuffer code, so CPU means one thread of WASM (V by search of that file; I that the loaded WASM matches).
- GPU delegate, as the README says, is WebGL with synchronous readbacks (V: `wv/README.md:9`, `wv/ARCHITECTURE.md:9`). Measured: about 20 ms a hand frame against 5 (V: `wv/README.md:109`).
- CPU: the only CPU inference numbers in the repository are ONNX Runtime's WASM on the M1 Max: palm 27.83 ms against 9.75, hand 17.45 against 3.20, face landmarks 13.58 against 7.02 (V: `OPTIMIZATION-LOG.md:203` to `:206`). A phone core is slower again. One core held at full clock for 17 ms or more a frame is a hotter way to get the same landmarks (I).
- It also loads WASM from jsdelivr and models from Google's storage (V: `hand-worker.js:5` to `:6`), which this site's headers make awkward (section 6b), and the `wv` work plan says MediaPipe is not a fallback (V: `WORK-PLAN.md:676`).

Robert's instinct holds in one place: the face detector is at parity on CPU (3.10 ms against 3.11, V: `OPTIMIZATION-LOG.md:205`). And it holds in a wider sense, which is what Lite does: run the networks less often and let cheap CPU filtering carry the frames between.

## 4. The three tiers and the ladder

### 4a. What each runs

| | Full | Lite | Swipe |
| --- | --- | --- | --- |
| Camera | 480×360, 30 a second | 480×360, 30 a second | none |
| Hand | one slot, standard f16, 30 a second | one slot, standard f16, 15 a second; 30 while a ball is held | none |
| Hand search (no hand in view) | palm detector 5 a second | palm detector 3 a second | none |
| Head | face detector f16, 15 a second, crop margin 4.5 | face detector f16, 5 a second | none (parallax off; open question 7) |
| Workers and GPU devices beside the renderer | 3 | 3 | 0 |
| Download | 6.3 MB with f16, 8.5 MB without | same | 0 |
| M1 share, hand in view | 14% | 6%, 11% while holding | 0 |
| Input | hand: grab or pinch, then release | the same | finger: drag and let go |

Without `shader-f16` or `Float16Array` the hand model must be asked for as `standard-f32`: the landmark worker throws on f16 otherwise (V: `landmark-worker-wgsl.js:176`, `:180`). The face detector falls back by itself.

### 4b. Placing a phone, at the cue

The house pattern is the Sun's (V: `ts/documents/sun-quality-ladder.md`, "How the player picks a tier"): pick by a measurement within the device's range, step down fast and in place, and here never step up, because a tier that failed is not retried in that session.

1. **Everyone starts on Swipe.** It needs nothing, so the game is live the moment the cue lands.
2. **"Throw with your hand"** is a button, shown only when the page may ask for a camera (4d). The tap is the consent and the user gesture.
3. **On the tap**, capability checks, each failure leaving the phone on Swipe and striking vision for the session:
   - `navigator.mediaDevices.getUserMedia` exists and the camera is granted.
   - `navigator.gpu` gives an adapter for a worker.
   - The workers report ready. Time from tap to first hand result is recorded.
4. **Device range.** A phone (coarse pointer, no hover) starts on **Lite**. A computer starts on **Full**. Heat does not undo itself in a three-minute piece, so starting a phone on Full and stepping down after it is hot is the wrong order. A phone reaches Full only by the pin (4c).
5. **The probe.** Over the first 60 hand results: if the median round trip is longer than the period it must fit (33 ms on Full, 66 ms on Lite), step down at once.
6. **Sustained load.** In windows of one twelfth of a minute (the `[BENCH]` cadence), with the baseline taken from windows 2 to 4, step down one tier after 3 windows in a row of any of:
   - hand mean above 1.4 × its baseline (the phone is throttling);
   - hand results a second below 70% of the tier's rate (the tracker cannot keep up);
   - the scene's display frames a second below 75% of its own baseline (vision is starving the picture).
7. **The ratchet.** The failed tier is written to `sessionStorage`, so a reload in the same tab does not try it again. A step down happens in place: Full to Lite changes three rates and restarts nothing. Lite to Swipe stops the camera and ends the workers.

No web API reports temperature. Slowing inference under a fixed workload is the throttle showing itself, which is why drift is the signal (I).

### 4c. Override

- **On the phone:** two plain choices, "Swipe" and "Throw with your hand". A person can go to Swipe at any time, and that sticks.
- **In the drawer** (Robert, and testing): a pin row, Auto, Full, Lite, Swipe, as the Sun has its per-device pin row (V: `ts/gpu/sun.js:123` to `:128`). It is a machine key of the scene (`tossTier`), so it never rides a preset, a Journey step or the broadcast (V: `ts/core/scenes.js:36` to `:39`), and it is remembered. A pin above Auto's range is honoured until that tier fails once; then it is struck for the session and shown struck.
- **From the laptop or iPad, for the whole room:** a shared key `tossCap` (`full`, `lite`, `swipe`). It rides the snapshot like any scene state, so one move puts every phone on Swipe if the room goes wrong. No new machinery.

### 4d. When the hand button shows

Hide it when the camera cannot be asked for: `navigator.mediaDevices` missing (some in-app browsers), or the page is in an iframe that was not given the camera (`document.featurePolicy.allowsFeature('camera')` where that exists; where it does not, show the button and treat a `NotAllowedError` as a refusal). I: the policy check is Chrome's; Safari needs the try.

## 5. The one throw event

Both inputs end in the same small record, and the game reads nothing else.

```js
// scenes/toss/throw.js
{
  v: 1,
  o: [x, y],    // origin: where the ball left the hand or the finger. 0..1 across and down the
                // thrower's own screen, as they see it (the camera picture is mirrored first).
  d: [dx, dy],  // direction: a unit vector in that plane, both axes in screen heights, so an
                // angle is the same on any screen shape. dy < 0 is up the screen, toward the Sun.
  s: speed,     // screen heights a second, clamped to 0.2..6. Below 0.2 it is a drop, not a throw.
  t: time,      // the room clock at release (sceneCtx.now(), V: ts/core/scenes.js:139 to :152)
  k: 'h' | 's'  // hand or swipe. For tint and counting only. The game must not branch on it.
}
```

Why two dimensions: ball-toss's own throw is already this. It takes the held ball's place, an x and y velocity, and a fixed speed into the scene (V: `index.html:690` to `:697`, `vz: -20`). Depth belongs to the game, not the input.

As JSON it is about 80 characters. The room bus takes events up to 512 (V: `ts/core/room-bus.js:52`), so it goes out as the scene's event type (`toss.ball`), is shown at once on the thrower's own screen, and arrives everywhere else in the hall's next batch (V: `ts/core/room-bus.js:32` to `:35`).

**What the vision side must compute.**

1. **The hold point**, each hand result: the palm centre (mean of landmarks 0 and 9) for grab, or the midpoint of thumb tip and index tip (4 and 8) for pinch (V: `index.html:1776` to `:1792`). Mirror x. Filter with One Euro, which already works from real time stamps and so holds at any rate (V: `index.html:931` to `:934`).
2. **The gesture.** Grab: the mean distance from the four fingertips (8, 12, 16, 20) to the wrist is under 0.20. Pinch: thumb to index under 0.06. Open again for the set number of results ends it (V: `index.html:1690` to `:1717`, `:484`). Count a hold only after 3 results in a row with the hand flag above the threshold (the demo uses 0.45).
3. **Velocity at release.** Ball-toss averages the last 8 per-display-frame velocities and halves it (V: `index.html:1812` to `:1816`, `:1834`). Tied to a count of frames, that changes meaning with the rate. Use a fixed span instead: a line fit through the hold points of the last 4 result periods at 30 a second (5 points), which is the last 2 periods at 15 (3 points). Convert to screen heights a second.
4. **Release time**: the room clock when the first open result arrives.
5. **Lost while holding**: if the slot drops with a ball held and the speed above the floor, emit the throw with the last velocity.

**What the swipe side computes.** `pointerdown` picks the ball up. Keep the last pointer samples with their time stamps. On `pointerup`, the same line fit over the same span gives direction and speed, the origin is where the finger left, and the time is the room clock. A lift slower than the floor puts the ball back.

**Between results**, the held ball follows the interpolated hold point, as the demo's adaptive ramp does (V: `index.html:835` to `:870`, `:1123` to `:1128`), so the picture stays at display rate on Lite.

## 6. Hosting inside The Signal

The scene registry and the room bus were being written while this was read (`ts/core/scenes.js`, `ts/scenes/index.js`, `ts/gpu/scene-host.js`, `ts/core/room-bus.js`, all untracked on 2026-12-11). Their line numbers will move. Where they are silent I worked from the review's sketch (V: `ts/documents/magic-schoolbus-architecture-review.md`, section 4).

### 6a. Files

Copied in, never imported from a CDN, never from the sibling folder at run time. The workers find their shaders and models by paths relative to themselves (`../engine/`, `../models/`; V: `palm-worker-wgsl.js:15` to `:16`, `:111`; `landmark-worker-wgsl.js:12` to `:15`, `:133`; `face-detection-worker-wgsl.js:20`, `:113`), so keep the three folders as siblings:

```
scenes/toss/vision/
  src/     pipeline.js (with the one-hand options), model-urls.js, nms.js, anchors.js,
           face-anchors.js, face-nms.js, log-gates.js, frame-source.js,
           palm-worker-wgsl.js, landmark-worker-wgsl.js, face-detection-worker-wgsl.js,
           head-tracker.js (new upstream: the detector-only head position)
  engine/  model-runner.js and every .wgsl (21 files)
  models/  hand/palm_detection_lite/palm_detection_lite.{json,bin}
           hand/hand_landmark_standard/hand_landmark_standard_f16.{json,bin}
           hand/hand_landmark_standard/hand_landmark_standard.{json,bin}     (no-f16 fallback)
           face/face_detector/face_detector_f16.{json,bin}
           face/face_detector/face_detector.{json,bin}                       (no-f16 fallback)
           LICENSE                                                            (Apache 2.0)
```

Sizes (V: file sizes on disk):

| Part | Bytes |
| --- | --- |
| `engine/` (runner 46,694 + 21 shaders) | 114,981 |
| Palm detector | 3,938,050 |
| Hand landmarks f16 | 2,104,717 |
| Hand landmarks f32 | 4,128,173 |
| Face detector f16 | 227,747 |
| Face detector f32 | 449,423 |
| **A phone with f16 fetches** | **6.3 MB** |
| A phone without f16 fetches | 8.5 MB |
| Added to this repository | 10.8 MB of models, about 0.2 MB of code |

Left behind: three.js, MediaPipe, `vendor/onnxruntime-web`, every ORT worker (`palm-worker.js`, `landmark-worker.js`, `face-detection-worker.js`, `face-landmark-worker.js`), `face-landmark-worker-wgsl.js`, `face-blendshape-worker.js`, the settings panel, and `coi-serviceworker.js` (6b).

Notes for whoever copies:

- `pipeline.js` imports `model-urls.js`, which names `models.now.audio` (V: `wv/src/model-urls.js:3`). The WGSL workers ignore the URL they are handed (V: `palm-worker-wgsl.js:182` to `:187`), so that host is never fetched. Keep the file or cut the import.
- `engine/model-runner.js` imports `../src/log-gates.js` (V: line 10).
- Today `new HandTracker()` starts the ORT palm worker before `init` can swap it (V: `pipeline.js:210`, `:240` to `:246`). The one-hand change must make the palm worker by engine, so no ORT file is ever asked for.
- The models are Apache 2.0 (V: `wv/models/LICENSE`) and this repository is public. Copy the licence with them.
- Served from this origin under `/scenes/toss/vision/models/`. The site's rule revalidates everything on each load (V: `ts/_headers:13` to `:17`), which costs a round trip per file but no bytes. A long-cache rule like `/audio/*` is a nice to have.
- Fetch the bytes ahead (plain `fetch`, after the drawing layer is up) so the cue does not wait on the hall's Wi-Fi. That is not "running vision": no worker, no device, no camera until the tap.

### 6b. Headers

| | Sends | Why |
| --- | --- | --- |
| This site | `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`, `Cross-Origin-Resource-Policy: same-origin` on every path (V: `ts/_headers:13` to `:16`) | SharedArrayBuffer for the Heart audio engine |
| `webgpu-vision` | `Cross-Origin-Embedder-Policy: credentialless`, `Cross-Origin-Opener-Policy: same-origin` (V: `wv/_headers`) | Only for ONNX Runtime's threaded WASM (V: `WORK-PLAN.md:712` to `:721`) |
| `coi-serviceworker.js` | The same two headers from a service worker, for hosts that cannot send them, plus its own cache of scripts and models (V: `wv/coi-serviceworker.js:7`, `:38`) | The same |

The WGSL path needs neither isolation nor SharedArrayBuffer (V: `WORK-PLAN.md:712` to `:721`). So:

- This site's headers are stricter than `wv`'s and are enough. `require-corp` only demands that every vision file is same-origin, which copying them in gives.
- **Do not copy `coi-serviceworker.js`.** It is unneeded, and on a page that is already isolated its page half unregisters every service worker of the origin (V: `coi-serviceworker.js:62` to `:66`).
- **Do not copy ball-toss's gate** that refuses to start unless `crossOriginIsolated` is true (V: `index.html:2057` to `:2060`). Inside the second site's iframe that flag is false (I: isolation needs the top page to be isolated), and the WGSL path does not care.

### 6c. Devices, memory and the engine

- **Can the workers run beside this renderer on a phone? Unproven.** Nothing in either repository has run it (V: the review says the same, section 6). On the laptop the same shape has been measured: moving ball-toss's renderer onto WebGPU beside the inference workers cost the hand +0.5 ms mean and +1.5 ms p95, and the face +1 ms and +3 ms, on the M1 Max (V: `wv/captains-log/2026-06-20.md`, "Attempt 3"). The cause named there holds here: a worker cannot share the page's device, so each adds a device to the same queue.
- **Count.** This engine has one device (V: `ts/gpu/engine.js:55`, `:89` to `:97`). Full and Lite add 3. Ball-toss today runs 6 beside a WebGL context.
- **Memory.** Each worker uploads its weights twice, as per-layer buffers and as one joined buffer (V: `palm-worker-wgsl.js:98` to `:107`, `landmark-worker-wgsl.js:193` to `:204`): about 7.7 MB for the palm model, 4 MB for the hand in f16, 0.4 MB for the face. With activations and about 20 pipelines a worker, under 40 MB of GPU memory in all (I). Small beside the Sun's video.
- **Thread.** The scene is `pageThread: true` (it needs the camera and pointer events), which keeps the engine on the page's thread for that load (V: `ts/core/scenes.js:137`, `ts/main.js:235`). The audience's pages are followers, which run there already. The trackers' orchestration and the frame source also run on the page thread (V: `frame-source.js:13`).
- **Start and stop.** Start on the tap, not at boot. Stop when the scene's switch goes off or the tier falls to Swipe: stop the frame source, stop the camera's tracks so its light goes out, and terminate the three workers, which gives their devices back (I). `doze(true)` from the scene host (V: `ts/gpu/scene-host.js:246`) does the same while the page is hidden.
- **Start-up time** on a phone is unmeasured: each worker fetches and compiles 9 to 19 shaders (V: `palm-worker-wgsl.js:110` to `:119`, `landmark-worker-wgsl.js:132` to `:161`, `face-detection-worker-wgsl.js:112` to `:134`). The bench card records it.

### 6d. The join flow

- **People who open this site directly.** Top-level page. The tap on "Throw with your hand" calls `getUserMedia({ video: { facingMode: 'user', width 480, height 360, frameRate 30 } })`, the browser asks, and vision starts. This repository already has a camera owner for the presenter's Live Video (V: `ts/platform/camera-input.js`). Do not reuse it: it asks for 1280×720, saves its switch and rides the broadcast. The toss opens its own small stream and closes it.
- **People who arrive through the second site.** They are inside an iframe made with `allow = 'fullscreen'` only (V: `solarmeditation/site/event.js:103`), so the camera is refused without a prompt. Swipe works there today, as drawing does. For hand throwing there, that line becomes `allow = 'fullscreen; camera'`, and that site ships only by its own deploy script. Two more things ride the same deploy:
  - The iframe's address is fixed as `?follow=<room>&draw` (V: `event.js:80`, `:130`). A scene marked `hidden` shows only when the address names it (V: `ts/platform/scene-address.js`). So the toss scene must not be hidden by Tuesday, or that address gains `&scenes=toss`.
  - The layer plays no sound of its own (V: `ts/main.js:181` to `:186`). The toss is silent on those phones unless the page beneath plays it.
- **If the second site is not redeployed:** iframe phones swipe, direct phones may use the hand. The hand button hides itself (4d). Nothing breaks.
- **Phones with no WebGPU.** This app draws nothing without it and says so (V: `ts/main.js:339` to `:346`). Decision 4 names these phones. Swipe inside this engine does not reach them. They need a plain 2D page that draws a ball and a Sun and sends the same event through the hall (about 150 min, I), or they watch the room's screen. Open question 2.

### 6e. iOS Safari and Android Chrome

| | iOS Safari | Android Chrome |
| --- | --- | --- |
| WebGPU compute | Works on iOS 26.4.1 (V: `WORK-PLAN.md:701` to `:710`). Older iOS has none (I). | Yes on current phones (I) |
| ONNX Runtime WebGPU | Does not run (V: `KNOWN-ISSUES.md:8` to `:18`). Not used here. | Not used here |
| Camera frames | `mstp-worker` is chosen, and has never run on a real Safari (V: `WORK-PLAN.md:416` to `:418`). It falls back to `rvfc`, which needs a playing `<video>`. Test both on a real iPhone. | `mstp-main` (V: `frame-source.js:6`) |
| `shader-f16`, `Float16Array` | Check both before asking for the f16 hand model (I: `Float16Array` is recent) | The same |
| Camera in the iframe | Needs `allow="camera"`; the prompt names the top site (I, untested) | The same (I) |
| Camera grant | Asked again on a later visit unless the person allowed the site (I) | Remembered per site (I) |
| Screen lock or tab away | Page hidden: stop the camera, as ball-toss does | The same |

One thing I could not settle by reading: on an iPhone, ball-toss's WebGPU backend has three gates that should each stop it (the `crossOriginIsolated` check at `index.html:2057`, the ORT palm worker that is the default at `index.html:484`, and the ORT blendshape worker that `FaceTracker.init` waits for at `face-pipeline.js:250`), and the `wv` documents disagree with each other about phones (V: `WORK-PLAN.md:621` to `:628` says it does not load, `:851` says the engine is confirmed on iPhone). Robert has seen it run perfectly on the phone, so one of those is out of date. Which phone, and which tag its `[BENCH]` lines carried (`WGPU`, `MP-Std` or `MP-Wkr`, V: `index.html:2123`), decides what was hot. Open question 1.

## 7. Measuring heat without a thermometer

Two minutes, one phone, in ball-toss, because its `[BENCH]` lines exist today. An iPhone hides the HUD (V: `index.html:3311` to `:3313`) and a cable would charge the phone, so step A1 of the brief puts the reading on a card on the phone's own screen.

**Before each run.** Unplugged. Battery between 40% and 80%. Low Power Mode off. Brightness at half. Other tabs closed. Rest the phone 3 minutes, until it feels like the room. Run the lighter tier first. Write down the battery figure.

**During.** Hold it as the audience will: one hand holding, one throwing, face in view. Keep the hand in view and throw about 10 times a minute.

**What to watch.** `[BENCH]` prints 12 lines a minute for the hand and 12 for the face (V: `index.html:2119`, `:2135`, `:2145`). Two minutes is 24 lines.

- **Hand mean and p95, in ms.** The round trip for one result. The palm detector is not in it, so the card also counts palm runs a second.
- **Samples in the line.** Divided by 5, that is results a second.
- **The tag in brackets.** It should stay near `1.0h`. A line tagged `0.4h` had the hand out of view for most of it, and its mean is diluted by empty frames. Ignore it.
- **`[FRAME RATE]`**: what the camera really delivers, and calls a second (V: `index.html:2259`).
- **Display frames a second** (the HUD's FPS).

**The proxy.** A phone that is heating lowers its clocks. The workload is fixed, so the same inference takes longer, or fewer fit in a second. Baseline is the mean of lines 2 to 4 (line 1 is warm-up). End is the mean of the last 3. **Drift is End ÷ Baseline.**

**Battery.** Phones report whole points, and two minutes moves one or two, so it only catches a disaster. Android Chrome offers `navigator.getBattery()`; an iPhone needs the eye. For a real figure, let the same run go 10 minutes.

**Pass or fail.** The ms lines follow from the rates. The drift and battery lines are my estimates (I); set them again after the first run of today's build, which defines "hot".

| | Full | Lite | Swipe (in this app, once the scene exists) |
| --- | --- | --- | --- |
| Results a second at the end | 27 or more | 13.5 or more with the hand open | not applicable |
| Hand p95 in the last minute | 33 ms or less | 66 ms or less | not applicable |
| Drift | 1.15 or less | 1.10 or less | not applicable |
| Display frames a second, end against start | 90% or more | 95% or more | 95% or more |
| Palm runs a second with the hand in view | 0 | 0 | not applicable |
| Battery over the 2 minutes | 1 point or less | 1 point or less | 1 point or less |
| Battery over 10 minutes, optional | 5 points or less | 3 points or less | 2.5 points or less |
| In the hand | warm, like after a video call | barely warm | no change |

A drift between the pass line and 1.4 is a marginal pass: it will hold for the toss and the ladder would step down on a longer piece. Above 1.4 is a fail. The relative target that matters most: **Lite drains at under half the rate of today's build on the same phone.**

Heat adds up. By the finale a phone has been drawing since cue 17. A rested phone that passes is the easy case, so repeat the Lite run once straight after 10 minutes of the drawing layer.

## 8. Build brief

For implementing agents. Sizes are minutes of agent work. House rules for every step: no em dashes; comments in the voice of the code around them; `node --check` on a `.mjs` copy of each file written in this repository (a plain `.js` check misses module errors here); tests go in `tools/` and scripts and results stay in the repository; do not open a browser or drive the app, Robert tests on his own devices; do not commit or push unless he asks. Read `ts/scenes/README.md` when it exists, and `ts/scenes/_example/` now.

**Track A, in `webgpu-vision`** (the demo is the test bench; each lever gets a URL switch so the phone can compare)

| # | Step | Min | Kind | Acceptance |
| --- | --- | --- | --- | --- |
| A1 | **Bench card in ball-toss.** `?bench=2` runs 2 minutes, then shows one card with a copy button: backend tag, camera size and rate delivered, frame strategy, hand mean and p95 for Baseline and End, drift, hand results a second, palm runs a second, face mean, display frames a second at start and end, battery at start and end where offered, tap to first hand result. Every setting on the card is remembered. | 60 | mechanical | On the laptop the card appears after 2 minutes with every field filled, and its hand means match the console's `[BENCH]` lines for the same windows. |
| A2 | **Robert: baseline.** Today's build on his phone, one 2-minute run. | 10 (his) | | The card's text pasted into `wv/benchmark/`. It settles open question 1. |
| A3 | **One hand.** `new HandTracker({ maxHands, palmEngine, palmSearchHz })`: slots and landmark workers by count, the palm worker made by engine (no ORT worker when `'wgsl'`), a search no more often than `palmSearchHz` while no hand is tracked, `destroy()` ending every worker. Preview stays off. The `[palm-det]` console line goes behind the `detection` gate. Default arguments keep today's two-hand behaviour. Ball-toss reads `?hands=1`. | 45 | mechanical | With `?hands=1`: one landmark worker in the lifecycle log; palm runs a second is 0 with a hand in view and at most 5 with none; `diagnostic/ball-toss-smoke.mjs` still passes with no parameters. |
| A4 | **Head tracker.** Lift ball-toss's detector mode into `src/head-tracker.js`: the face detection worker alone, the crop (margin 4.5, 256 px floor, smoothed centre), the 7-point average, depth from box width, giving `{ x, y, z, t }`; `destroy()`. Ball-toss's detector mode calls it and loses its own copy. | 60 | needs judgment | Detector mode looks the same by eye; with only the head tracker made, no face landmark or blendshape worker exists; `[BENCH] Face[DET:f16]` within 10% of before. |
| A5 | **Rates.** Camera constraints 480×360 at 30 with `max`. `?hand=15&face=5` divide the camera's frames. The hand goes to the camera's rate while a ball is held. Lost while holding throws. Release velocity from the fixed span of section 5. | 60 | needs judgment | The card shows 15 hand results a second with the hand open and 30 while holding; 9 of 10 arm-speed throws on the laptop register with `?hand=15`. |
| A6 | **Robert: the phone runs.** Lite, rest, Full, rest, each 2 minutes, by section 7. | 25 (his) | | Each card saved, each line marked pass or fail. **This is the gate for vision on phones.** |

**Track B, in this repository** (B1 to B3 need nothing from Track A and can start now)

| # | Step | Min | Kind | Acceptance |
| --- | --- | --- | --- | --- |
| B1 | **The throw event.** `scenes/toss/throw.js`: build, clamp, validate, to and from the wire. `tools/toss-throw.test.mjs`. | 30 | mechanical | Round trip is exact to 3 decimals; a malformed or oversized body is refused; the JSON is under 512 characters at every clamp limit. |
| B2 | **Swipe input.** `scenes/toss/input-swipe.js`: pointer events to the event of section 5. | 45 | needs judgment | From scripted pointer samples: a fast upward drag gives `dy < 0` and the expected speed within 5%; a slow lift gives no event; test in `tools/`. |
| B3 | **The ladder.** `scenes/toss/tiers.js`, pure logic with no DOM: device range, the probe, the three sustained rules, the ratchet, the pin, the room's cap. `tools/toss-tiers.test.mjs`. | 60 | mechanical | Fed recorded window series: steps Full to Lite to Swipe on each rule alone; never steps up; a struck tier stays struck after a simulated reload; a pin above range is honoured until one failure; the cap wins over a pin. |
| B4 | **Vendor the vision files** by 6a, with the licence. | 30 | mechanical | The tree matches 6a; no file names ORT, three, MediaPipe, a CDN or a service worker; the totals match 6a's table; every worker's relative fetch resolves inside the folder. |
| B5 | **Vision input.** `scenes/toss/input-vision.js`: its own camera stream, the frame source, `HandTracker({ maxHands: 1, palmEngine: 'wgsl' })`, the head tracker, One Euro, the gesture, the event of section 5; `start()`, `stop()`, and the readings the ladder needs. The f16 choice by capability. | 120 | needs judgment | `stop()` leaves no live track and no worker; starting twice makes one of each; with `shader-f16` absent it asks for `standard-f32`; the readings arrive 12 times a minute. |
| B6 | **Scene hookup**, with the toss scene's owner. Keys: `tossTier` (machine), `tossCap` (shared). Room type `ball`. Swipe live when the switch goes on. The hand button by 4d. Stop on switch off and on `doze`. Head position offered to the scene for parallax. | 60 | needs judgment | With the switch on and no tap, no camera prompt and no worker; a local throw shows at once and one event leaves; a struck tier shows struck in the drawer. |
| B7 | **The second site.** `allow = 'fullscreen; camera'` at `solarmeditation/site/event.js:103`, and `&scenes=toss` if the scene is still hidden. Shipped by that site's deploy script, on Robert's word. | 20 | mechanical | On a phone at the second site the hand button shows and the prompt appears. |
| B8 | **Robert: rehearsal**, three phones (an iPhone, an Android phone, an old one), through both doors. | 30 (his) | | Each phone lands on a tier, throws, and stays on it for the length of the toss. |

**Must land by Tuesday**

- The floor, by Saturday: **B1, B2, B3, B6** (Swipe for everyone). 195 min.
- The measurement, by Saturday night: **A1 to A6.** 225 min, and 35 of Robert's.
- Vision in the app, by Sunday: **B4, B5**, and **B7** if the second site is to have hands. 170 min.
- Monday's rehearsal: **B8.**

If A6 fails on phones, nothing is lost: phones swipe, and the laptop on the projector keeps hand throwing on Full. That is the ladder doing its job.

**Nice to have, in this order**

1. A plain 2D swipe page for phones without WebGPU (150 min, I), if open question 2 says they matter.
2. A long-cache header rule for `/scenes/toss/vision/models/*` (10 min).
3. One worker and one device for palm and landmarks, lever 11 (120 min).
4. The detector's crop done in its own letterbox shader, not a 2D canvas on the page thread (V: `index.html:2484`, `:2507`) (60 min).
5. Audit Findings 2 and 3 (120 and 240 min), after the talk.

## 9. Open questions only Robert can answer

1. **Which phone ran it perfectly, and what tag did its `[BENCH]` lines carry?** Model, system version, browser, and `WGPU`, `MP-Std` or `MP-Wkr`. Step A2 answers it in two minutes. It decides whether the heat measured so far was WebGPU Vision's at all.
2. **Phones with no WebGPU.** This app shows them a message and nothing else. Build them a plain 2D swipe page, or let them watch the room's screen?
3. **Is hand throwing a tap away, with Swipe live for everyone at the cue** (what this plan assumes), or should every phone be asked for its camera when the cue lands?
4. **May phones start on Lite, with Full for computers and by pin only?**
5. **The gesture: grab and release, pinch and release (the demo's default), or a flick with no finger pose?** A flick would let Lite run lower still.
6. **How long is the toss on screen, and does the phone also play the Sun's video during it?** Both set how much heat the phone arrives with and how long it must hold.
7. **Swipe has no head parallax. Leave it flat, or tilt the phone to look around?** Tilt costs no inference but asks for a motion permission tap on an iPhone.
8. **May the second site be changed and deployed before Monday?** If not, people who join there swipe, and that is all.
