// v1 entry point: boot, and the one frame loop.
//
// Everything the viewer sees is built here each frame, in a fixed order, and
// handed to the engine as three draw lists: the overlay (word, hint, veil)
// that rides in the scene pass; the base UI (drawer, chrome); and the top
// layer (burger, mixer) that must sit above the drawer. Immediate-mode hit
// testing is first come, first served, so the layers are BUILT top first and
// DRAWN bottom first: the mixer gets the first claim on a click, the field
// gets the last.
//
// This file is the composition root, so it is the one place outside
// platform allowed a single DOM lookup: finding the canvas.
//
// It runs on one of two threads (core/engine-thread.js). On the page, by
// default, it does everything below. With the Render section's Engine thread
// set to Worker, the page hands the engine to a worker at the top of boot
// (platform/worker-bridge.js) and keeps only the canvas, input and sound;
// this same file then runs again inside that worker (worker-entry.js),
// where platform/host.js supplies the worker's platform, and the few calls
// that start or steer the sound are left to the page, which hears about them
// through the audio link (core/audio-link.js) once a frame.
//
// The schema first, on purpose. core/store.js and the schema files import
// each other (store.js loads every layer's schema file for its state, and
// each of those takes save() from store.js), an import loop of 18 modules.
// A loop is safe only when entered at the right module: entered at any of
// the other 17, one of them reads a value another has not made yet ("Cannot
// access X before initialization") and the page dies at boot, as it did on
// 2026-11-24 (core/camera-size.js tells that story). core/schema.js is the
// one safe door, and until now the page only happened to reach it first,
// through platform/worker-bridge.js. Named here, no import added above or
// below can change which door is used. tools/graph.test.mjs checks that
// every entry point still meets core/schema.js first.
import './core/schema.js';
import { S, STORE } from './js/state.js';
import { seedParticles, seedTunnel } from './js/sim.js';
import { setColorFromPicker } from './js/color.js';
import { ensureAudioGraph, warmDevice, audioOn, heartNudge, heartRestInfo, getContext, getMaster } from './js/audio.js';
import { prefetchMusic } from './js/audio-prefetch.js';
import { restoreLive } from './js/livesound.js';
import { setMediaTransport } from './js/background.js';
import { noteHandheld } from './js/handheld.js';
import { guard, guardStep, guardSimulate, guardMessage, guardSummary, guardReset } from './js/panel-guard.js';
import { display, displayChanged, clockCheck, clockMessage, displaySummary, DISPLAY_CHANGED } from './js/display-watch.js';

import { createPlatform } from './platform/web.js';
import { host } from './platform/host.js';
import { startWorkerShell } from './platform/worker-bridge.js';
import { createEngine } from './gpu/engine.js';
import { createScene } from './gpu/scene.js';
import { createFlowers } from './gpu/flowers.js';
import { createSun, sunPictureIn } from './gpu/sun.js';
import { showMediaFollowerGo } from './js/show-media.js';
import { createSlides, pauseSlideForWalk, resumeSlideForWalk, replayEndedSlide, seekSlide, slidesProgress, slidesProgressInto, setDuck, followSlidePlay, setSlideSpeedGlideFloor, onSlideLiveMove } from './gpu/slides.js';
import { setHeartDuck } from './core/heartbeat.js';
import { setHumDuck } from './core/sun-hum.js';
import { createSunQr } from './gpu/sun-qr.js';
import { createStars } from './gpu/stars.js';
import { createHeartbeat } from './gpu/heartbeat.js';
import { createKaleido, setKaleidoYield, kaleidoPrefetch, kaleidoPreload } from './gpu/kaleido.js';
import { createParticles } from './gpu/particles.js';
import { createFireworks } from './gpu/fireworks.js';
import { FIREWORKS_ENABLED } from './core/schema-fireworks.js';
import { createConfetti } from './gpu/confetti.js';
import { createBrush } from './gpu/brush.js';
import { createWordCloud } from './gpu/word-cloud.js';
import { createWordSmoke } from './gpu/word-smoke.js';
import { createSceneHost } from './gpu/scene-host.js';
import { activeScenes, scenesNeedPage } from './core/scenes.js';
import { SMART_BREAKS } from './js/affirmations.js';
import { createText } from './gpu/text-atlas.js';
import { createUIRenderer } from './gpu/ui-renderer.js';
import { createBlur } from './gpu/blur.js';

import { stepStrobe, resetStrobeClock, resetRefreshMeasure, darkSlot, strobeResume } from './core/strobe.js';
import { gentleResume, armResume } from './core/wake.js';
import { roomClockSnap } from './core/room-clock.js';
import { motionTick, motionHalt, winding, motionScale } from './core/motion.js';
import { SIGNAL_ORIGIN } from './core/signal.js';
import { sunBreath, steerBreath, syncBreath, breathHz } from './core/breath.js';
import { stepHumVary } from './core/sun-hum-vary.js';
import { setIdleWaker, idleWake, idleHeld, IDLE_DIAG } from './core/idle.js';
import { eye, stepEye } from './core/eye.js';
import { initChores, choreRegister, choreRun, choreYield, choreBusy } from './core/chores.js';
import { initWords, stepWords, wordsResume, wordState } from './core/words.js';
import { initStore, load, save, flush, setHidden, syncFromStorage, writeDueAfterFrame, savePending, settingsKey, applySnapshot } from './core/store.js';
import { idleTouch } from './js/idle-ahead.js';
import { replayLive, syncPresetsFromStorage, applyActivePresetState, transitionRemaining } from './core/presets.js';
import { seedFactoryPresets } from './platform/factory-presets.js';
import { initBroadcast, broadcastPoke, followMayStart, broadcastAsking, broadcastAnswer, holdFollowJoin, followHeld, followStill, followJoin, followSlideLand, broadcastGoLive, livestreamRoomFor, broadcastAvailable, broadcastSetKey } from './core/broadcast.js';
import { openBroadcastSocket, makeFollowUrl, makeShowUrls, makePageUrl, broadcastUrlIntent, relayHost, followIntent } from './platform/broadcast-socket.js';
import { openBrushHall } from './platform/brush-hall.js';
import { busTake, busPeer, busSetSend, busSetStrokes } from './core/room-bus.js';
import { brushField, brushPressing, brushExtra, brushExtraHas, setBrushHall, brushHallState, brushHallGroup, brushHallHand, brushTake, brushMember, setBrushBell, setBrushStarted, brushReplayHold } from './core/brush.js';
import { CONTINUITY_MAX } from './core/brush-stamps.js';
import { bypassGlobalFilter } from './core/global-filter.js';
import { ringBell } from './js/brush-bells.js';
import { linkBell } from './core/audio-link.js';
import { drawHand } from './ui/screens/hand.js';
import { drawMorph } from './ui/screens/morph.js';
import { drawReplayBar } from './ui/screens/replay-bar.js';
import { stepBrushMorph } from './core/brush-morph.js';
import { initPresentationReceiver } from './platform/presentation-receiver.js';
import { presentationRoom, presentationLogin, checkPassword, authUrls, PW_KEY } from './platform/presentation-login.js';
import { tapePath, startTapeReplay, eventSlug, eventTape, eventScene } from './platform/tape-replay.js';
import { recordLiveAudio, canRecordLiveAudio, livePlayer, unlockLiveAudio } from './platform/live-media.js';
import { journeyInstall } from './core/journey.js';
import { stepJourney, journeyHoldWrites, syncJourneyFromStorage, setJourneyRunning, setJourneyPauseHook, journeyTogglePlay, journeyStepBy, journeyCount, journeyResume, journeyBusy, journeyMode, journeyJumpTo } from './core/journey.js';
import { initAtmosphere, stepAtmosphere } from './core/atmosphere.js';
import { setToggleRun, setMixerOpen, setSeqOpen, setCopyHandler, audioToggleEffects } from './core/schema-audio.js';
import { setSettingsFileHandler, setEnergyCopyHandler, overlayKeyCapture, OVERLAY_KEY_DEF } from './core/schema-visual.js';
import { energyInit, energyState, energyFrame, energySink, buildEnergy } from './core/energy.js';
import { energyTestInit, energyTestTick, energyTestStop, energyTestRunning, energyTestText } from './core/energy-test.js';
import { byId } from './core/schema.js';
import { buildDiagnostics } from './core/diagnostics.js';
import { perf, perfAttachGpu, perfFrameStart, perfRecord } from './core/perf.js';
import {
  prof, initProfiler, profFrame, profNote,
  PF_LIT, PF_RUNNING, PF_DRAWER, PF_MIXER, PF_DIRECT, PF_CAPTURE, PF_UI_SKIPPED, PF_GLASS
} from './core/profiler.js';
import { createProfileHost } from './platform/profile-web.js';

import { DrawList } from './ui/drawlist.js';
import { createUI } from './ui/imgui.js';
import { runAction } from './ui/widgets.js';
import * as anim from './ui/anim.js';
import { LAYOUT, MOTION, COLOR, TYPE, W, TRACK } from './ui/theme.js';
import { BUILD } from './core/version.js';
import { setPresentFetch, setPresentAuth, presentInstall } from './core/presentation.js';
import { setPage, presenting, PAGE_PRESENTATION, PAGE_FOLLOWER, PAGE_APP } from './core/presenting.js';
import { traceBoot } from './platform/boot-trace.js';
import { drawOverlay, overlayState, flashNotice, setOverlayTouch, setOverlayFollow, liftVeil } from './ui/screens/overlay.js';
import { drawChrome, drawBurger, drawGuardNotice, openGuardNotice, streamAskHits, drawStreamAsk, drawEnergyChip, freshAsk, drawFreshAsk } from './ui/screens/chrome.js';
import { drawDrawer, stepDrawer, drawProfileBadge, drawerEdge } from './ui/screens/drawer.js';
import { drawMixer, mixer } from './ui/screens/mixer.js';
import { drawSequencer, sequencer } from './ui/screens/sequencer.js';
import { drawJourney, journey, setJourneyDownloadHandler } from './ui/screens/journey.js';
import { drawPerformer, performer } from './ui/screens/performer.js';
import { drawMusic, music } from './ui/screens/music.js';
import { drawTextbank, textbank } from './ui/screens/textbank.js';
import { perfTick, perfResume, perfBusy } from './core/perform.js';
import { stepMixGates, mixGatesBusy } from './js/mixgate.js';
// Live Video last of all. Imports run in the order written, and the camera's
// state (core/camera.js) reaches the store, which reaches the schema, which
// reaches the camera's own rows: entered from here first, that loop read
// values not yet made and the page died at boot (v1.73). Last, everything it
// leans on has finished loading before it starts.
import { startCamera } from './platform/camera-panel.js';

// Mobile browsers require a user gesture before audio can leave a suspended
// AudioContext. A broadcast follower must keep running while it waits, so the
// temporary DOM gate consumes only this tap, wakes audio, and fades away; it
// never reaches the canvas's run/pause field.
// The tap is also a join into a stream already flashing under the gate, so
// the strobe's contrast ramps in from nothing as the gate lifts
// (core/wake.js).
const JOIN_FADE_MS = 1500;

// A copy of what the canvas shows now, laid over it, or null when the browser
// will not give one (the join then simply starts, without the fade).
function copyStillFrame() {
  try {
    const cv = document.getElementById('v1');
    if (!cv || !cv.width || !cv.height) return null;
    const c = document.createElement('canvas');
    c.width = cv.width; c.height = cv.height;
    c.getContext('2d').drawImage(cv, 0, 0);
    c.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:500;pointer-events:none;' +
      'opacity:1;transition:opacity ' + JOIN_FADE_MS + 'ms ease';
    document.body.appendChild(c);
    return c;
  } catch (e) { return null; }
}

function fadeStillFrame(c) {
  // two frames on, so the live stream's first frame is under it before it thins
  requestAnimationFrame(() => requestAnimationFrame(() => { c.style.opacity = '0'; }));
  setTimeout(() => c.remove(), JOIN_FADE_MS + 300);
}

// ?follow=<room>&draw: the drawing layer meditatewiththesun.com lays over
// its own page at the show's drawing cues (its site/event.js). The phones
// tapped once already, on that page, whose sound plays on, so this tab asks
// for nothing: no join gate (index.html), no sound of its own, the hand
// dealt at once, and a word to the page around it when the first frame is
// up, so the layer fades in on a picture.
//
// ?replay=<tape>&draw is the same layer between shows: no room at all, a
// drawing the room once made (a file under tapes/) played on a loop
// (platform/tape-replay.js), and the visitor drawing over it on this
// screen alone. It follows no broadcast and joins no hall, so nothing
// drawn here leaves the phone. ?follow wins when both are given.
//
// ?event=<name> is the same standing playback as its own front door
// (presence.now.audio/?event=WIN-IV): the name resolves through
// tapes/events.json to that event's archived tape (platform/tape-replay.js
// eventTape), and the page is the bare stage straight away, no &draw
// needed. The manifest is fetched in boot, so replayTape is a let: empty
// until the event resolves, while replayMode says from the URL alone that
// this page is the playback.
//
// ?livestream (presence.now.audio/?livestream) is a follower of the room
// "livestream" (?livestream=<room> names another; an explicit ?follow= wins
// the room), joined, synced and sounding exactly as ?follow= is, on a
// stripped screen: no burger and no drawer, no windows, the volume alone at
// the top right and the full-screen button alone at the bottom right, and
// no keys but full screen (app.livestream, globalKey, ui/screens/chrome.js).
// The room comes from followIntent (platform/broadcast-socket.js), the one
// reading of the URL's follow, so the two can never disagree.
const pageQuery = !host.worker && typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
const pageFollow = pageQuery ? followIntent(location.search) : null;
const followRoom = pageFollow ? pageFollow.follow : '';
const livestream = !!pageFollow && pageFollow.livestream;
let replayTape = pageQuery && pageQuery.has('draw') && !followRoom ? tapePath(pageQuery.get('replay')) : '';
const replayEvent = pageQuery && !followRoom && !replayTape ? eventSlug(pageQuery.get('event')) : '';
const replayMode = !!replayTape || !!replayEvent;
const drawOnly = !!pageQuery && (pageQuery.has('draw') && !!followRoom) || replayMode;
// ?presentation (or ?remote): the page's one login (platform/
// presentation-login.js) starts at once, before anything else, and covers
// the page with its card if it has to ask. The show remote's receiver and
// the page's own livestream broadcast wait for it (boot, below). Never on a
// follower (?follow=, ?livestream) or the standing playback, which ask for
// no password.
const presentPage = pageQuery && !followRoom && !replayMode ? presentationRoom(location.search) : null;
const presentLogin = presentPage && typeof document !== 'undefined' ? presentationLogin() : null;
// What kind of page this is, said once for everyone who asks whether this
// screen is presenting (core/presenting.js), with a presentation's show
// room, so a rehearsal reopens only its own livestream (core/broadcast.js).
setPage(presentPage ? PAGE_PRESENTATION : followRoom ? PAGE_FOLLOWER : PAGE_APP, presentPage ? presentPage.room : '');
// The pages whose work lives on the page thread alone (the show remote's
// receiver, the broadcast, a follow and its join gate, all below in boot's
// !inWorker branch) run the engine there too, whatever Render > Engine
// thread has saved: for this load only, the saved choice untouched
// (platform/worker-bridge.js startWorkerShell).
// So do the pages showing a registered scene that needs the page's thread
// (core/scenes.js: the camera, the DOM or sound).
const pageThreadOnly = !!followRoom || !!(pageQuery && presentationRoom(location.search)) || (!host.worker && scenesNeedPage());

if (!host.worker && typeof document !== 'undefined') {
  const followAudioGate = document.getElementById('follow-audio-gate');
  if (followAudioGate) {
    const unlockFollowerAudio = e => {
      e.preventDefault();
      e.stopPropagation();
      gentleResume();
      // The gate lifts off a still frame: the canvas holds the scene the
      // stream was in when it came up, and a copy of it fades out over the
      // live stream as that starts, so the join is a crossfade, not a cut.
      const still = copyStillFrame();
      followAudioGate.classList.add('done');
      warmDevice();
      audioOn();
      // the broadcaster's live sound plays from a media element, which this
      // same gesture lets play (platform/live-media.js)
      unlockLiveAudio();
      // the stream's own run flag, held until now (core/broadcast.js)
      followJoin();
      if (still) fadeStillFrame(still);
      setTimeout(() => followAudioGate.remove(), 650);
    };
    followAudioGate.addEventListener('pointerdown', unlockFollowerAudio, { once: true });
  }
}

console.log('[boot] modules evaluated +' + Math.round(performance.now()) + 'ms');
// A boot that throws inside the worker is reported to the page (see
// worker-entry.js); on the page it surfaces as it always has.
boot().catch(err => { console.error('[boot] FAILED', err); if (host.bootFailed) host.bootFailed(err); else throw err; });

// Fades the HTML's first-light loader (index.html). Two frames after the
// loop starts, so the fade begins only once a real frame has been presented
// beneath it. Page thread only: the worker has no document, and in worker
// mode the page sends this as its shell takes over.
function firstLight() {
  if (typeof document === 'undefined') return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    document.dispatchEvent(new Event('first-light'));
    if (drawOnly && window.parent !== window) window.parent.postMessage({ signal: 'draw-ready' }, '*');
  }));
}

async function boot() {
  const inWorker = host.worker;
  const canvas = inWorker ? null : document.getElementById('v1');
  // Worker mode, page side: the engine goes to the worker and this page
  // becomes its shell. Otherwise (the default, or no worker to be had) this
  // returns false and the engine boots here as always.
  console.log('[boot] boot() entered, worker: +' + Math.round(performance.now()) + 'ms', inWorker);
  // A first visit fetches the starting presets and writes them in before
  // anything reads storage (the worker's copy of it included); a return
  // visit, which already has a presets record, fetches nothing.
  // An ?event= page's own scene (presets/events/<slug>.json) is fetched
  // beside it and applied once the store has loaded, below.
  const sceneWait = !inWorker && replayEvent ? eventScene(replayEvent) : null;
  if (!inWorker) await seedFactoryPresets();
  if (!inWorker && await startWorkerShell(canvas, pageThreadOnly)) { firstLight(); return; }
  console.log('[boot] engine stays on this thread +' + Math.round(performance.now()) + 'ms');
  const platform = inWorker ? await host.platform : createPlatform(canvas);
  console.log('[boot] platform ready +' + Math.round(performance.now()) + 'ms');
  setOverlayTouch(!!platform.coarse);
  // the page's pointer, for the engine thread's phone readouts (js/handheld.js)
  noteHandheld(!!platform.coarse);

  // State first: v0 and v1 share one saved settings object.
  initStore(platform.storage);
  // A first visit starts on the lit chip's settings (the starting row's
  // Blooming Grace 2) rather than the bare defaults.
  if (load()) applyActivePresetState();
  // An event's scene wins over both, on every visit: the piece's settings,
  // the way a preset recall lands them (this machine's own left alone).
  if (sceneWait) { const scene = await sceneWait; if (scene) applySnapshot(scene); }
  // The colour walk needs hue, saturation and lightness seeded from the
  // current colour; v0 does this from its picker on every boot, saved or not.
  {
    const c = S.rgb, hex = '#' + ((1 << 24) | (c[0] << 16) | (c[1] << 8) | c[2]).toString(16).slice(1);
    setColorFromPicker(hex);
  }
  // A resize clears the canvas, so a resting frame loop must draw again.
  const syncSize = (w, h, dpr) => { S.W = w; S.H = h; S.DPR = dpr; idleWake('resize'); };
  platform.setDprCap(S.dprCap);
  // The energy profile's engine half counts from here (core/energy.js).
  energyInit(platform.now, !!(platform.hidden && platform.hidden()));
  // The page's last absence, for Render > Page hidden.
  if (platform.hidden && platform.hidden()) S.hiddenAt = performance.now();
  platform.onVisibility(visible => {
    const t = performance.now();
    if (!visible) { S.hiddenAt = t; return; }
    if (S.hiddenAt >= 0) { S.lastHiddenMs = t - S.hiddenAt; S.lastShownAt = t; S.hiddenAt = -1; }
  });
  syncSize(platform.width, platform.height, platform.dpr);
  platform.onResize(syncSize);
  seedParticles(S.edgeCount);

  // Perf mode: read once, here. Off (the normal case) the frame loop pays one
  // boolean test for it and nothing else.
  perf.on = platform.storage.get('signal_perf') === '1';

  console.log('[boot] settings loaded, requesting engine (adapter/device) +' + Math.round(performance.now()) + 'ms');
  const engine = await createEngine(platform, { perf: perf.on });
  console.log('[boot] engine ready: +' + Math.round(performance.now()) + 'ms', !!engine);
  if (!engine) {
    // Two different failures, two different truths: a browser with no
    // WebGPU at all, or a browser whose GPU process stopped answering (the
    // adapter and device requests above are on deadlines, so a wedged GPU
    // lands here instead of leaving the page black forever).
    platform.message(navigator.gpu
      ? 'The graphics system did not respond. Quit the browser fully and reopen it, then reload this page. The original version of The Signal also still works here.'
      : 'This version of The Signal draws everything with WebGPU, and this browser does not offer it. The original version still works here.');
    return;
  }
  engine.onDeviceLost(() => platform.message('The graphics device was reset. Reload the page to continue.'));

  const { device, format } = engine;
  if (perf.on) perfAttachGpu(engine.gpu);
  // the phrase policy's two settings (gpu/text-atlas.js reads no app state itself)
  const text = createText(device, platform, {
    lineWidth: () => S.textLineWidth,
    pieces: str => S.textSmartBreaks !== false && SMART_BREAKS.get(str)
  });
  console.log('[boot] text atlas created +' + Math.round(performance.now()) + 'ms');
  // Dark-frame chores (core/chores.js): the after-submit work that can stall
  // or allocate waits for a slot where a stall would only lengthen a dark
  // gap. Glyph rasterising goes in slices; the settings write is one piece.
  // The kaleidoscope's atlas build yields to the same slots between tiles.
  initChores(platform.now);
  choreRegister('glyphs', text.tick);
  choreRegister('save', () => { writeDueAfterFrame(); return false; });
  setKaleidoYield(choreYield);
  engine.registerScene(createScene(device, format));
  // The flower layer loads its sprite sheet itself, the first time it is
  // switched on, and draws nothing until the atlas is built.
  engine.registerFlowers(createFlowers(device, format, platform));
  // The Sun layer; it makes no video element and fetches nothing until
  // first switched on.
  const sun = createSun(device, format);
  engine.registerSun(sun);
  // The star field behind it, meditatewiththesun.com's drifting sky; it
  // reads where the sun's disk sits to keep the stars off it.
  engine.registerStars(createStars(device, format, sun));
  // The show's Slides, a fullscreen video over the whole scene; it makes no
  // video element and fetches nothing until first switched on with a file.
  engine.registerSlides(createSlides(device, format));
  // The show's QR code over it all; it fetches nothing until first above 0.
  engine.registerSunQr(createSunQr(device, format));
  // The Heartbeat layer; it builds nothing and fetches no sound until first
  // switched on.
  engine.registerHeartbeat(createHeartbeat(device, format));
  // Likewise the kaleidoscope and its motif atlas.
  engine.registerKaleido(createKaleido(device, format, platform));
  // And the particle generator; it builds nothing until first switched on.
  engine.registerParticles(createParticles(device, format, platform));
  // The fireworks; they build nothing until first switched on, and are not
  // made at all while FIREWORKS_ENABLED (core/schema-fireworks.js) is off,
  // so the engine's draw and update skip them.
  if (FIREWORKS_ENABLED) engine.registerFireworks(createFireworks(device, format));
  // The confetti; it too builds nothing until first switched on.
  engine.registerConfetti(createConfetti(device, format));
  // The word's Cloud transition; it builds nothing until a word first clouds.
  engine.registerWordCloud(createWordCloud(device, format, text));
  // The Smoke transition: recorded dissolution, prepared offscreen, played
  // backward for arrival. Builds nothing until first used.
  engine.registerWordSmoke(createWordSmoke(device, format, text));
  // The registered scenes (core/scenes.js, scenes/index.js), each through
  // its host (gpu/scene-host.js) in its own slot. A host builds and fetches
  // nothing until its scene's switch first goes on. Sound is offered on the
  // page's thread only.
  const sceneHosts = [];
  {
    const sceneBase = {
      device, format, platform, text, S, build: BUILD, wake: idleWake,
      audio: inWorker ? null : Object.freeze({ context: getContext, out: getMaster })
    };
    for (const sc of activeScenes()) {
      const h = createSceneHost(sc, sceneBase);
      sceneHosts.push(h);
      engine.registerLayer(h, sc.slot);
    }
  }
  // The brush (gpu/brush.js): the hand's strokes on the field, and the
  // hall's. It builds nothing until the first stamp or the drawer's picker
  // asks for an atlas; the current set's atlas is the UI renderer's
  // picture, which the picker's thumbnails sample.
  const uiRenderer = createUIRenderer(device, format, text);
  engine.registerBrush(createBrush(device, format, platform, { picture: (v, slot) => uiRenderer.setPicture(v, slot), yieldTile: choreYield }));
  engine.registerUI(uiRenderer, createBlur(device, format));
  // Presentation mode's Journey install fetches the tracked export and the
  // slide manifest from the site itself (core/presentation.js).
  setPresentFetch(url => fetch(url, { cache: 'no-cache' }).then(r => r.ok ? r.text() : Promise.reject(new Error(r.status + ' ' + url))), journeyInstall);
  // And its gate asks the relay, never a string in the code: a browser
  // holding the show's login (mirror.pw) is unlocked, and a typed password
  // goes to the relays as the page's login sends it. Accepted, it becomes
  // this browser's login and its broadcast key alike, the one password.
  const authSearch = !inWorker && typeof location !== 'undefined' ? location.search : '';
  setPresentAuth({
    loggedIn: () => !!platform.storage.get(PW_KEY),
    login: pw => checkPassword(pw, authUrls(authSearch)).then(v => {
      if (v === 'ok') {
        platform.storage.set(PW_KEY, pw);
        if (broadcastAvailable()) broadcastSetKey(pw);
      }
      return v;
    })
  });
  // The broadcast room is where the brush draws with everyone
  // (core/broadcast.js syncDrawRoom): broadcasting a session joins its room
  // as the one who moves the phases and deals, following one joins it as a
  // drawer. The link is opened and closed here, as the session comes and
  // goes (platform/brush-hall.js); with none, or offline, the brush plays
  // alone, and it never waits on the network.
  // Brush notes' bells sound where the sound is: here, or on the page
  // across the audio link in worker mode (core/audio-link.js linkBell).
  setBrushBell(inWorker ? linkBell : ringBell);
  let drawLink = null;
  function brushJoinRoom(want) {
    if (drawLink) { drawLink.close(); drawLink = null; setBrushHall(null); brushHallState(''); busSetSend(null); }
    if (!want) return;
    // The hall's messages and arrivals go to the room bus (core/room-bus.js),
    // which takes its scenes' types and hands every stroke on to brushTake
    // as before.
    busSetStrokes(brushTake);
    drawLink = openBrushHall({ hall: want.room, key: want.key, host: relayHost() },
      { state: brushHallState, group: brushHallGroup, hand: brushHallHand, message: busTake, peer: busPeer }, platform.storage);
    const link = drawLink;
    busSetSend(m => link.send(m), () => link.you);
    setBrushHall(drawLink, want.room);
  }

  // The frame profiler (the drawer's Profile chip, or signalProfile in the
  // console). Idle until asked; see core/profiler.js.
  const profHost = inWorker ? host.profileHost : createProfileHost();
  initProfiler(profHost, platform, engine);

  // The panel guard's console handle and test switch (js/panel-guard.js). With
  // no 60 Hz display to hand, signalGuard.simulate(60) makes the guard model
  // one; simulate(0) goes back to the real display. localStorage
  // 'signal_guard_test' set to a refresh rate ('60', or '1' for 60) does the
  // same from boot.
  const simulateGuard = hz => {
    guardSimulate(hz);
    return guard.simHz ? 'simulating a ' + guard.simHz + ' Hz display' : 'measuring the real display';
  };
  profHost.expose('signalGuard', { simulate: simulateGuard, get state() { return guard; } });
  {
    const v = platform.storage.get('signal_guard_test');
    const hz = v === '1' ? 60 : parseFloat(v);
    if (hz > 0) simulateGuard(hz);
  }

  const ui = createUI(text);
  // a touch screen's keyboard for the text fields (platform/soft-keyboard.js)
  ui.softKb = platform.softKeyboard || null;
  const overlayList = new DrawList(512);
  const uiList = new DrawList(4096);
  const topList = new DrawList(2048);

  initWords();
  initAtmosphere();
  if (!inWorker) ensureAudioGraph();   // compile the worklet now, while nothing plays (in worker mode the page does)

  // ---- actions the screens and keys share ----
  // Every start or stop of this tab's own comes through toggleRun. On a
  // follower of an Event broadcast still short of its unlock, a start is
  // refused here, before anything moves, and the notice says when free play
  // opens (core/broadcast.js followMayStart); a stop always goes through.
  // The broadcast's own run flag lands through flipRun, which asks nothing.
  function toggleRun() {
    if (followHeld()) return;   // nothing starts before the join tap
    if (!S.running && !followMayStart()) return;
    flipRun();
  }
  function flipRun() {
    idleWake('run');
    S.running = !S.running;
    if (S.running) {
      if (!S.rings.length) seedTunnel(16);
      resetStrobeClock();
    }
    // In worker mode the page starts or stops the sound when the audio link
    // tells it S.running moved.
    if (!inWorker) audioToggleEffects(S);
    // Run/stop is not a setting, so no save() announces it; the demo
    // broadcast is told directly (a no-op unless this tab broadcasts).
    broadcastPoke();
    // the standing playback pauses with the page and carries on with it
    if (replayMode) brushReplayHold(!S.running);
  }
  const colorQuick = byId('colorQuick');
  // The floating windows in the order of the drawer's Windows buttons
  // (drawer.js WIN_LABELS).
  const winByButton = [music, mixer, sequencer, performer, journey, textbank];
  const app = {
    width: 0, height: 0,
    toggleRun,
    // The quick bar is left off a follower's screen (a tab following a
    // broadcast, or a hall member who is not its conductor) while the
    // Brush section's Hide bottom buttons for followers is on.
    quickHidden: () => S.brushHideFollow !== false && (followTab || drawOnly || brushMember()),
    // The livestream screen (?livestream, above): the chrome reads it to draw
    // the volume and the full-screen button and nothing else.
    livestream,
    // The open state is part of the saved settings (core/store.js), so every
    // toggle saves like any control: without this, a close only reached disk
    // when some later control change happened to save, and a reload brought
    // the drawer back open from the last save made while it was up.
    // The livestream screen has no drawer: the toggle does nothing there, and
    // the saved flag is left as this browser had it.
    toggleDrawer: () => { if (livestream) return; S.panelOpen = !S.panelOpen; save(); },
    windowOpen: i => !!winByButton[i].open,
    toggleWindow: i => { const w = winByButton[i]; w.open = !w.open; },
    toggleFullscreen: () => platform.fullscreen.toggle(),
    fullscreenActive: () => platform.fullscreen.active(),
    copyDiagnostics: () => platform.clipboardWrite(buildDiagnostics(platform.env())),
    copySettings: () => {
      // flush() writes only what is pending; save() first so the clipboard
      // always gets the complete current object, even on a first visit.
      save();
      flush();
      let txt = platform.storage.get(STORE) || '{}';
      try { txt = JSON.stringify(JSON.parse(txt), null, 2); } catch (e) {}
      platform.clipboardWrite(txt);
    }
  };
  // A panel guard trip: stop exactly as the viewer's own stop does (audio and
  // all), then show the notice. Runs once, on the frame that trips.
  // A safety stop skips the pause wind-down (core/motion.js): the flicker
  // ends on this frame, as it always did.
  function guardPause() {
    if (S.running) toggleRun();
    motionHalt();
    openGuardNotice(guardMessage());
    profNote('panel guard', guardSummary());
  }
  // The display tripwire (js/display-watch.js): the window is on a different
  // screen, or the screen itself changed. Everything measured belongs to the
  // old one, so the refresh rate, the frame lock's count and the guard's
  // integrators are all thrown away, and a running strobe stops the way a
  // guard trip stops it, with its own notice. The next start measures the
  // new display from zero. Runs once, on the frame the change is seen.
  function displayPause(t) {
    resetRefreshMeasure();
    guardReset();
    displayChanged(t);
    // The pause-and-notice on a screen change is switched off by Robert's
    // call (2026-09-25): the strobe keeps running through the move, and the
    // panel guard, re-armed above and judging by the new display's own
    // refresh, pauses within seconds if the new panel is actually at risk.
    // That layered catch was tested live on a 60 Hz external and worked.
    // Uncomment to bring the immediate pause back.
    // if (S.running) {
    //   toggleRun();
    //   openGuardNotice(DISPLAY_CHANGED);
    // }
    profNote('display changed', displaySummary(S.refreshHz, inWorker));
  }
  // The second clock (worker mode): the page's frame cadence and the
  // engine's have disagreed for two seconds, so neither can be trusted to
  // say what the panel is really showing.
  function clockPause() {
    if (S.running) toggleRun();
    motionHalt();
    openGuardNotice(clockMessage());
    profNote('clock conflict', displaySummary(S.refreshHz, inWorker));
  }
  let pageVisible = true, backInView = false;
  setToggleRun(toggleRun);
  setJourneyRunning(on => { if (on !== !!S.running) toggleRun(); });
  // A paused walk holds a playing slide with it, and its resume lets that
  // slide go again (gpu/slides.js; a live hold, never S.slidePlay).
  setJourneyPauseHook(paused => { if (paused) pauseSlideForWalk(); else resumeSlideForWalk(); });
  // The slide's play button (the Journey window's, Space on an ended slide)
  // saves nothing, so the broadcast is told, as for run and stop, and its
  // followers hear in one send window instead of at the next beacon tick.
  onSlideLiveMove(broadcastPoke);
  // Media Session's play and pause (the lock screen, a headset, a media key;
  // js/background.js) are the space bar's own toggleRun. In worker mode they
  // reach this thread from the page through host.run, and the audio link is
  // flushed straight away, since a locked screen draws no frame to carry the
  // run call back to the sound.
  // The livestream screen has no play or pause (its viewer follows the
  // broadcaster's run), so a lock screen's or a headset's does nothing there.
  const mediaRun = on => { if (livestream) return; if (on !== !!S.running) toggleRun(); };
  if (inWorker) host.run = on => { mediaRun(on); host.link.flush(); };
  else setMediaTransport(mediaRun);
  setMixerOpen(open => { mixer.open = !!open; });
  setSeqOpen(() => { sequencer.open = true; });
  setCopyHandler(txt => platform.clipboardWrite(txt));
  setSettingsFileHandler(kind => platform.settingsFile(kind));
  // Render > Copy energy profile: the engine's half here, the page's after it.
  engine.energySink = energySink;
  setEnergyCopyHandler(withTest => platform.copyEnergy((withTest ? energyTestText() + '\n\n' : '') + buildEnergy(platform.env(), engine, platform)));
  // The energy test (core/energy-test.js) samples faster while it runs.
  energyTestInit({ fast: on => engine.energyFast(on), screenDpr: () => platform.screenDpr });
  setJourneyDownloadHandler((filename, text) => platform.download(filename, text));
  // Going out of sight writes this tab's own pending changes first, then
  // holds back anything later (store.js's setHidden). Coming back arms a
  // wake, so the next frame resumes gently whatever its gap (core/wake.js).
  // In worker mode the page's visibility reaches this through the bridge.
  platform.onVisibility(visible => {
    pageVisible = visible;
    energyState(!visible, false);
    // out of sight, the energy test stops and puts back what it changed
    if (!visible) energyTestStop();
    if (!visible) flush();
    else { armResume(); backInView = true; }
    setHidden(!visible);
    // The engine's own loop has already let go of any rest (gpu/engine.js);
    // showing again is the absence's wake, not the still frame's.
    if (resting) { resting = false; if (IDLE_DIAG) idleLeft(visible ? 'the page came back into view' : 'the page went out of sight'); }
  });
  // Another tab's write lands in this tab's state at once, live, so this tab
  // can never later save its older copy over it.
  platform.onStorage((key, value) => {
    idleWake('another tab');
    // another tab's settings are an audio touch, before they are applied
    // (js/idle-ahead.js; store.save's own call covers the writes it makes)
    if (settingsKey(key)) idleTouch('another tab');
    if (syncFromStorage(key, value, replayLive)) return;
    if (syncPresetsFromStorage(key)) return;
    syncJourneyFromStorage(key);
  });
  // The demo broadcast (core/broadcast.js): the drawer's Broadcast section
  // manages named session links, each a room this tab sends its settings to
  // on every save; ?follow=<room> makes this tab a follower instead, taking
  // the room's settings through the same live path a preset recall uses.
  // Page thread only: in worker mode the store lives in the worker, which
  // never sees the page's URL, so a normal load is what a demo runs on.
  let finishRemoteFrame = null;
  // whether this tab follows a broadcast (the follower buttons' rule below)
  let followTab = false;
  if (!inWorker && replayMode) {
    // The standing playback (drawOnly above): no broadcast, no hall, so no
    // socket to the relay ever opens; the brush is started at once, the
    // tape loops as soon as it is fetched, and the scene runs (a stopped
    // page sits under its black veil, which would hide the drawing).
    //
    // A bare stage: the drawing and nothing else. Whatever a visit here
    // would otherwise open on (the starting preset's field, rings, corners,
    // edge, Sun, words and the rest) is switched off, every S.layers switch
    // at once, so a layer added later is off here too. Not saved: it is this
    // page's stage, not a setting. The brush is no layer (gpu/brush.js
    // draws whatever stamps come, from atlases of its own), so it alone
    // shows, the tape's strokes and the visitor's. No hint either
    // (setOverlayFollow, as on a follower: nothing to begin, it is already
    // playing), and the veil is let go at once rather than over its first
    // two seconds, so the first strokes are not under it.
    for (const k of Object.keys(S.layers)) S.layers[k] = false;
    // This page's strokes are ribbons: Continuity at its full 10x, the
    // replayed strokes and the visitor's own alike (each stroke takes it as
    // it starts, core/brush.js). The page's stage, not a setting: set after
    // the brush record loaded, never saved from here.
    S.brushContinuity = CONTINUITY_MAX;
    // The drawer starts shut here, whatever the record remembers: the page
    // opens on the drawing alone. The handle still opens it.
    S.panelOpen = false;
    // And the morph sweeps from the first frame (core/brush-morph.js): the
    // shapes breathe into glowing particles and back, which is this page's
    // welcome. The slider over the field (or the drawer's rows) switches it
    // off the moment a hand moves one.
    S.brushMorphAuto = true;
    // And the sound is the drawing's own: the global Lowpass and Highpass
    // are bypassed for this page (core/global-filter.js, nothing saved and
    // nothing on S moved), so a filter a visitor's browser remembers from
    // some other day cannot muffle the notes here.
    bypassGlobalFilter(true);
    setOverlayFollow();
    liftVeil();
    setBrushStarted();
    if (replayTape) startTapeReplay(replayTape);
    else eventTape(replayEvent).then(path => {
      if (!path) { console.warn('[replay] no event named "' + replayEvent + '" in tapes/events.json'); return; }
      replayTape = path;
      startTapeReplay(path);
    }, err => console.warn('[replay] the events manifest did not answer: ' + err.message));
    if (!S.running) flipRun();
  } else if (!inWorker) {
    const bIntent = broadcastUrlIntent();
    followTab = !!(bIntent && bIntent.follow);
    if (bIntent && bIntent.follow) {
      setOverlayFollow();
      // the join gate (index.html) holds the stream's start until its tap
      if (document.getElementById('follow-audio-gate')) holdFollowJoin();
      if (drawOnly) setBrushStarted();
    }
    initBroadcast(
      { intent: bIntent, open: openBroadcastSocket, followUrl: makeFollowUrl, showUrls: makeShowUrls, pageUrl: makePageUrl,
        // the live sound's recorder and player (core/live-audio.js)
        media: { record: recordLiveAudio, canRecord: canRecordLiveAudio, player: livePlayer } },
      {
        // a notice shows on the overlay, which a resting loop must draw
        // (no text before the join tap, notices included)
        notify: msg => { if (followHeld()) return; flashNotice(msg); idleWake('a notice'); },
        isRunning: () => S.running,
        setRunning: on => { if (on !== !!S.running) flipRun(); },
        copy: txt => platform.clipboardWrite(txt),
        // a talk's address in a new tab (the drawer's Links)
        open: url => platform.openTab(url),
        // the strobe clock's timebase: the same clock the frame loop's t is on
        now: platform.now,
        // the brush's room, the broadcast's own (see brushJoinRoom above)
        drawRoom: brushJoinRoom,
        // the broadcaster's seek of its slide video: this screen's same
        // video goes to the same share of its length (a different slide is
        // left alone)
        seekSlide: (f, file) => { const pr = slidesProgress(); if (pr && pr.f === file) seekSlide(f); },
        // the slide's place: the broadcaster's sample for each state, a
        // follower's own read (allocation-free) and seek for landing a late
        // join where the room is (core/broadcast.js followSlideLand)
        slideNow: slidesProgress,
        slideInto: slidesProgressInto,
        seekSlideTo: (f, file) => { const pr = slidesProgress(); if (pr && pr.f === file) seekSlide(f); },
        // a follower's: its slide played or held as the room's, the show
        // remote's duck as the receiver applies it (platform/
        // presentation-receiver.js), and the floor under its slide Speed's glide
        slideFollow: followSlidePlay,
        duck: (mul, sec) => { setDuck(mul, sec); setHeartDuck(mul, sec); setHumDuck(mul, sec); },
        slideSpeedFloor: setSlideSpeedGlideFloor
      }
    );
    // Live Video (platform/camera-panel.js): the camera's panel in the corner.
    // A presenting page resizes it by hand and sends it to its livestream
    // room; a follower shows the broadcaster's and opens no camera.
    startCamera({ presenting: !!presentPage, sendRoom: presentPage ? livestreamRoomFor(presentPage.room) : '',
                  sendKey: presentLogin || '', watchRoom: followTab ? bIntent.follow : '' });
    // The show remote (controller.html on the iPad): ?presentation makes this tab take
    // its cues, faders and duck over the mirror relays (platform/presentation-receiver.js).
    // Its title clears the screen: the drawer and every floating window
    // shut, leaving only the playback (the Levels window through its own
    // close action, as its close button does).
    const clearScreen = () => {
      const mixClose = byId('ambMixerClose');
      if (mixer.open) { if (mixClose) mixClose.act(S); else mixer.open = false; }
      for (const w of [sequencer, journey, performer, music, textbank]) w.open = false;
      S.panelOpen = false;
      save();
    };
    if (presentLogin) {
      // Once the login has passed: the receiver joins with its password, and
      // the page broadcasts to its livestream room by itself (core/
      // broadcast.js broadcastGoLive), the login as the broadcast key, so
      // ?livestream viewers have the show with nothing set up in the drawer.
      // The show's room ('show') streams to "livestream", a rehearsal's
      // (?presentation=<room>) to "livestream-<room>".
      presentLogin.then(pw => {
        finishRemoteFrame = initPresentationReceiver({ clearScreen, key: pw });
        // The talk's Journey, at every load of this page: a deck published
        // since (tools/deck.mjs) is in and current after one reload, with
        // nothing to switch in the drawer. Unchanged, it is left as it is.
        presentInstall().then(r => { if (r !== 'present' && r !== 'installed') console.warn('[presentation] the Journey was not installed at load: ' + r); });
        const liveRoom = livestreamRoomFor(presentPage.room);
        if (broadcastGoLive(liveRoom, pw)) console.log('[broadcast] the presentation streams to room "' + liveRoom + '" (viewers: ?livestream' + (liveRoom === 'livestream' ? '' : '=' + liveRoom) + ')');
      });
    } else finishRemoteFrame = initPresentationReceiver({ clearScreen });
  }

  // ---- per-frame state, allocated once ----
  const renderArgs = { lum: 0, lit: false, overlayList, uiList, topList, glassVisible: false, sceneChanged: true };
  const uiEvents = [];
  // lastActivity starts at -Infinity so the chrome is born asleep: at 0 the
  // boot clock itself (t near 0) read as fresh activity and the chrome woke
  // for its first idleMs on every load, no hand anywhere near the mouse.
  // a drawing layer never wakes a sound (drawOnly above): it counts as woken
  let lastActivity = -Infinity, audioWoken = drawOnly, lastCursor = '';
  // The browser delivers a pointermove as the page loads, at the cursor's
  // resting spot, which flashed the chrome awake for a moment on every boot.
  // Until the mouse is live a move is not activity: the first move only
  // records where the cursor sits, and the mouse is live once a move comes
  // from anywhere else - or a press, wheel or key proves a hand directly.
  let mouseLive = false, firstMoveX = -1e9, firstMoveY = 0;
  // The first gesture wakes the sound inside its own event handler
  // (platform/web.js), where the browser is sure to honour the activation
  // for resume(); the frame loop's wake below stays as the backstop. Worker
  // mode wakes on its page thread the same way (core/audio-shell.js wake).
  if (!inWorker && platform.setAudioWake) {
    platform.setAudioWake(() => {
      if (audioWoken || followHeld()) return;
      audioWoken = true;
      warmDevice();
      if (S.audioOnBoot !== false && !S.audioEnabled) audioOn();
    });
  }
  // Whether the pointer rested on the UI (see chromeAwake) at the last build.
  let joinGate = inWorker ? null : document.getElementById('follow-audio-gate'), gateInset = -1;
  let overUI = false, overWin = false;
  // The floating windows' stacking, back to front: each entry is a window's
  // state object (its open flag and last drawn rect) and its draw function.
  // Opening a window, or a press inside it, moves it to the end, the front.
  // Fixed arrays, reordered in place, so the frame allocates nothing.
  const WIN_N = 6;
  const zWin = [sequencer, mixer, journey, performer, music, textbank];
  const zDraw = [drawSequencer, drawMixer, drawJourney, drawPerformer, drawMusic, drawTextbank];
  const zWasOpen = [false, false, false, false, false, false];
  function toFront(k) {
    if (k === WIN_N - 1) return;
    const w = zWin[k], d = zDraw[k], o = zWasOpen[k];
    for (let j = k; j < WIN_N - 1; j++) { zWin[j] = zWin[j + 1]; zDraw[j] = zDraw[j + 1]; zWasOpen[j] = zWasOpen[j + 1]; }
    zWin[WIN_N - 1] = w; zDraw[WIN_N - 1] = d; zWasOpen[WIN_N - 1] = o;
  }
  const inWin = (r, x, y) => r.rw > 0 && x >= r.rx && x < r.rx + r.rw && y >= r.ry && y < r.ry + r.rh;
  // What the last UI build left behind, for deciding whether this frame can
  // skip building one at all: the chrome's fade, and whether any spring,
  // momentum scroll or tooltip was still moving.
  let lastChromeA = 1, uiUnsettled = true, lastInset = -1;
  // Settings > Control overlays (S.overlayMode). In Key mode the floating
  // controls (drawChrome: the top right cluster and the bottom right quick
  // bar) leave the idle rule and follow overlaysShown alone, which only the
  // overlay key flips; the burger, the drawer and the cursor keep the idle
  // rule. lastOverlayA is their spring's last value, as lastChromeA is the
  // burger's. Back in Auto, overlaysShown is let go, so the next Key mode
  // starts with them hidden.
  let overlaysShown = false, overlayKeyHeld = false, overlayKeyCode = '', lastOverlayA = 1;
  // A touch that lands while the chrome has faded away (the last build left
  // it under half shown), or the first touch since the page came back into
  // view (a phone unlocked, whatever was showing when it went dark), is a
  // wake tap: on the bare field it only brings the controls back, so
  // reaching for the burger on a phone never pauses a running session. The
  // next tap, with the controls up, pauses as ever. A stopped session still
  // starts on its first tap ('Tap to resume').
  let wakeTap = false;
  // the phone's first finger down (the UI's), the frame it went down, and
  // the other fingers down meanwhile (see the input loop)
  let leadTouch = -1, leadT = -1;
  const otherTouch = new Set();
  let lastEyeX = 0, lastEyeY = 0;
  // ---- the still frame ----
  // Paused, wound down and left alone, the picture stops changing, yet the
  // loop would go on encoding every layer's passes at the display's rate to
  // draw the same image again. So once nothing on screen can change, the
  // frame asks the engine for no more frames (gpu/engine.js sleep) and the
  // canvas keeps showing the last one. Still means all of: stopped, the
  // pause wind-down finished (core/motion.js), the scene unchanged this
  // frame by input, the drawer's slide, the overlay or the eye (exactly the
  // test that keeps the glass's capture fresh, below), no input for
  // IDLE_QUIET_MS and no press held, every spring and scroll in the UI
  // settled and no text field holding the caret, no meters showing, no
  // profiler or perf mode measuring frames, no glide in flight (a preset's
  // window, the performer's, a journey walking or its authoring diff), no
  // word up, no settings write or chore waiting for a frame, no load
  // holding the loop (core/idle.js), and nothing the engine draws still on
  // the move by itself (a crossfade, a word's tail, the glass owing a
  // capture). And at least IDLE_MIN_FRAMES since the last wake, so whatever
  // woke it is drawn.
  // Anything that could change the picture wakes it (core/idle.js lists
  // who): input, a resume, a resize, a setting saved, another tab, a
  // broadcast message, a notice, a load finishing. Input also wakes a
  // resting Heart (js/audio.js), so the sound's cushion refills while the
  // hand travels to the click. The page going out of sight stops the loop
  // as it always did, and its return is the ordinary wake from an absence.
  const IDLE_QUIET_MS = 2000, IDLE_MIN_FRAMES = 2;
  let resting = false, lastInputT = -Infinity, framesAwake = 0;
  let copyArmed = false, openArmed = null;
  // ?idlediag=1: when the rest began, the frames encoded by then, and the
  // Heart reading at the last heartbeat.
  let restSince = 0, restFrames = 0, beatHeads = 0, beatTimer = 0;
  function wakeLoop(why) {
    framesAwake = 0;
    if (!engine.wake()) return;
    resting = false;
    energyState(false, false);
    if (IDLE_DIAG) idleLeft(why);
  }
  setIdleWaker(wakeLoop);
  platform.onInput(type => {
    wakeLoop(type);
    // in worker mode the page nudges the sound itself (platform/worker-bridge.js)
    if (!inWorker) heartNudge(type);
  });
  function idleEntered() {
    restSince = performance.now();
    restFrames = engine.frames;
    const h = heartRestInfo();
    beatHeads = h ? h.heads : 0;
    console.log('[idlediag] rest: paused, wound down, ' + (IDLE_QUIET_MS / 1000) + ' s without input, nothing on screen moving; frames encoded so far ' + engine.frames);
    beatTimer = setInterval(idleBeat, 60000);
  }
  function idleLeft(why) {
    clearInterval(beatTimer);
    console.log('[idlediag] wake: ' + why + ', after ' + ((performance.now() - restSince) / 1000).toFixed(1) + ' s at rest, ' + (engine.frames - restFrames) + ' frames encoded meanwhile');
  }
  // Once a minute at rest: the frames encoded since the rest began, and the
  // Heart chunks rendered in the last minute, both 0 once everything sleeps
  // (Heart rests a little after the picture, once the pause's tails have
  // rung out, so its first minute may show the last of them).
  function idleBeat() {
    const h = heartRestInfo();
    const chunks = h ? Math.round((h.heads - beatHeads) / 512) : -1;
    console.log('[idlediag] at rest ' + ((performance.now() - restSince) / 60000).toFixed(0) + ' min: frames encoded since the rest began ' + (engine.frames - restFrames) +
      ', Heart chunks rendered this minute ' + (h ? chunks + (h.resting ? ' (resting)' : ' (awake)') : 'n/a (no Heart on this thread)'));
    if (h) beatHeads = h.heads;
  }

  // The platform's key events carry no repeat flag, so M remembers that it is
  // held and ignores the auto-repeats, as v0's !e.repeat did; otherwise a
  // held key would flap the window open and shut. Its keyup clears it.
  let musicKeyHeld = false, levelsKeyHeld = false, seqKeyHeld = false, journeyKeyHeld = false, perfKeyHeld = false, textKeyHeld = false;
  // Delete on localhost: a fresh reload as a first-time visitor would see the
  // page (the page clears and reloads, platform/settings-file.js 'fresh').
  // The Mac's delete key is Backspace; the forward delete is Delete; either
  // asks and either confirms. Held, it asks once: the confirm needs a second
  // press, so a held key's repeats can never go ahead on their own.
  const ON_LOCALHOST = typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const isFreshKey = k => k === 'Delete' || k === 'Backspace';
  let freshKeyHeld = false;

  // Global keys, as v0 binds them. They are taken out of the toolkit's view
  // so a focused slider never also treats Space or Enter as "activate".
  function globalKey(e) {
    // a paste with no field focused is not a keystroke (its text could be
    // any single letter, and 'f' must not go fullscreen)
    if (e.code === 'Paste') return false;
    const k = e.key, lk = k.length === 1 ? k.toLowerCase() : k;
    if (e.meta || e.ctrl) return false;
    // The livestream screen keeps one shortcut, full screen (Enter or F, as
    // below). Escape still puts the panel guard's notice away, as its card
    // says. Every other key is spent here and does nothing: nothing opens or
    // shows, Space neither starts nor stops (the viewer follows the
    // broadcaster's run), and the toolkit never sees a key to traverse with.
    if (livestream) {
      if (k === 'Enter' || lk === 'f') platform.fullscreen.toggle();
      else if (k === 'Escape' && guard.noticeOpen) guard.noticeOpen = false;
      return true;
    }
    // Key mode's overlay key (Settings > Control overlays) toggles the
    // floating controls, ahead of every other key; a hide is at once, not
    // a fade. Held, it toggles once, as M does.
    if (S.overlayMode === 'key' && k === (S.overlayKey || OVERLAY_KEY_DEF)) {
      if (!overlayKeyHeld) {
        overlayKeyHeld = true; overlayKeyCode = e.code;
        overlaysShown = !overlaysShown;
        if (!overlaysShown) { anim.reset('chrome.overlay', 0); lastOverlayA = 0; }
      }
      return true;
    }
    // The fresh visit question (localhost): a second Delete goes ahead,
    // Escape puts it away and is spent there, and any other key puts it away
    // and then does what it always does. A modifier alone leaves it up.
    if (freshAsk.open && !isFreshKey(k) && k !== 'Shift' && k !== 'Alt') {
      freshAsk.open = false;
      if (k === 'Escape') return true;
    }
    if (ON_LOCALHOST && isFreshKey(k)) {
      if (!freshKeyHeld) {
        freshKeyHeld = true;
        if (freshAsk.open) { freshAsk.open = false; platform.settingsFile('fresh'); }
        else freshAsk.open = true;
      }
      return true;
    }
    // With journey mode ACTIVE, window open or not (as its MIDI trigger),
    // Space plays and pauses the walk (a resume carries on where it paused)
    // and the left and right arrows step it; a journey with no steps leaves
    // Space to the app. A slide that has played to its end takes Space
    // first: it starts again from the top, and the walk or run is left as
    // it stands.
    // The standing playback (?replay&draw) has no journey: Space is its
    // pause, the very run and stop a tap on the field makes, so the two
    // can never disagree, and no journey walk ever redresses its stage.
    const journeyKeys = !replayMode && journey.active && journeyCount() > 0;
    if (e.code === 'Space' && replayEndedSlide()) return true;
    if (e.code === 'Space') { if (journeyKeys) journeyTogglePlay(); else toggleRun(); return true; }
    if (journeyKeys && (k === 'ArrowLeft' || k === 'ArrowRight')) { journeyStepBy(k === 'ArrowLeft' ? -1 : 1); return true; }
    // and with its AUTO button on KEYS, the digits 1-9 jump to that step
    // (one past the last step does nothing)
    if (journeyKeys && k.length === 1 && k >= '1' && k <= '9' && journeyMode() === 'keys') { journeyJumpTo(k.charCodeAt(0) - 49); return true; }
    if (k === 'Enter' || lk === 'f') { platform.fullscreen.toggle(); return true; }
    if (lk === 'h') { app.toggleDrawer(); return true; }
    // Tab toggles the drawer, open and closed, nothing else: it is the key
    // the hint names (~ is hard to read at hint size), and it never turns
    // into widget traversal. Claimed here ahead of the UI, so the imgui's
    // Tab stops only ever see Tab while a text field is editing (that gate
    // is upstream), where it still commits the field.
    if (k === 'Tab') { app.toggleDrawer(); return true; }
    // Escape shuts the front-most open floating window first and leaves the
    // drawer alone, as v0's mixer took the key before the drawer could see
    // it; with no window up, it puts the drawer away. The stream's recall
    // question and the panel guard's notice, when up, go before any of them;
    // the question goes unanswered, which leaves its session off.
    if (k === 'Escape') {
      if (broadcastAsking()) { broadcastAnswer(-1); return true; }
      if (guard.noticeOpen) { guard.noticeOpen = false; return true; }
      for (let j = WIN_N - 1; j >= 0; j--) {
        if (zWin[j].open) { zWin[j].open = false; return true; }
      }
      if (S.panelOpen) { S.panelOpen = false; save(); }
      return true;
    }
    // M opens and shuts the Music window, the sound's performance controls.
    // It leaves the drawer as it is, as v0's mixer key did; the chip and the
    // drawer button are the ones that put the drawer away.
    if (lk === 'm' && !e.alt) {
      if (!musicKeyHeld) { musicKeyHeld = true; music.open = !music.open; }
      return true;
    }
    // L does the same for the Levels window, the atmosphere mixer that M
    // used to open (v0's v0/js/ambience-mixer.js shortcut).
    if (lk === 'l' && !e.alt) {
      if (!levelsKeyHeld) { levelsKeyHeld = true; mixer.open = !mixer.open; }
      return true;
    }
    // S does the same for the sequencer window.
    if (lk === 's' && !e.alt) {
      if (!seqKeyHeld) { seqKeyHeld = true; sequencer.open = !sequencer.open; }
      return true;
    }
    // J does the same for the journey window.
    if (lk === 'j' && !e.alt) {
      if (!journeyKeyHeld) { journeyKeyHeld = true; journey.open = !journey.open; }
      return true;
    }
    // P does the same for the performer window.
    if (lk === 'p' && !e.alt) {
      if (!perfKeyHeld) { perfKeyHeld = true; performer.open = !performer.open; }
      return true;
    }
    // T opens and shuts the Text window, the performer's phrase bank. It
    // used to switch the words layer on and off; that switch is the Text
    // row's toggle in the Performance window and the drawer now.
    if (lk === 't' && !e.alt) {
      if (!textKeyHeld) { textKeyHeld = true; textbank.open = !textbank.open; }
      return true;
    }
    if (lk === 'c' && colorQuick) { runAction(colorQuick, S); return true; }
    return false;
  }

  // A resume frame (core/wake.js): the app was away for `away` ms, or this is
  // the first frame, or the page just came back into view. The engine has
  // already made this frame's dt zero; here every scheduler that keeps an
  // absolute due-time is carried forward by the absence, so nothing that
  // came due while away fires now, and the room-derived swings are told to
  // land on the room's now in one step. The strobe's contrast ramp was
  // started by the engine's wake test.
  function holdBreath(away) {
    strobeResume(away);
    wordsResume(away);
    journeyResume(away);
    perfResume(away);
    roomClockSnap();
  }

  // The frame, in the order its work feeds the image. Anything that does not
  // feed this frame's pixels (meters nobody can see, glyph rasterising) waits
  // until after the submit, so it never stands between the strobe and the
  // screen. away is -1 on an ordinary frame (see holdBreath).
  function frame(t, dt, away) {
    const energyT0 = platform.now();
    if (away >= 0) holdBreath(away);
    energyTestTick(energyT0);
    // Render > Pixel density, from the drawer or another tab: the canvas is
    // re-sized before anything this frame reads its size.
    if (S.dprCap !== platform.dprCap) platform.setDprCap(S.dprCap);
    // The phase stamps run for perf mode or while the profiler records;
    // otherwise the frame pays two boolean tests for both.
    const profOn = prof.recording;
    const perfOn = perf.on || profOn;
    let t0 = 0, t1 = 0, t2 = 0, t3 = 0, t4 = 0;
    if (perfOn) { if (perf.on) perfFrameStart(t); t0 = platform.now(); }

    const width = platform.width, height = platform.height;
    app.width = width; app.height = height;

    // input: wake the chrome, wake audio on the first gesture, take globals
    const events = platform.pollInput();
    uiEvents.length = 0;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.type === 'down') {
        wakeTap = e.pointerType === 'touch' && (lastChromeA < 0.5 || backInView);
        backInView = false;
      }
      // The first press or key into the experience starts the screen for
      // the brush (its hand row and its bells, core/brush.js), the same
      // gesture that wakes the sound; never past a follower's join gate.
      if ((e.type === 'down' || e.type === 'key') && !followHeld()) setBrushStarted();
      if (!mouseLive) {
        if (e.type === 'move') {
          if (firstMoveX === -1e9) { firstMoveX = e.x; firstMoveY = e.y; }
          else if (e.x !== firstMoveX || e.y !== firstMoveY) mouseLive = true;
        } else if (e.type === 'down' || e.type === 'wheel' || e.type === 'key') mouseLive = true;
      }
      if ((e.type === 'move' && mouseLive) || e.type === 'down' || e.type === 'wheel' || e.type === 'key') lastActivity = t;
      lastInputT = t;
      // The backstop wake: the real one ran inside the gesture's own event
      // handler (setAudioWake above; in worker mode the page's shell.wake),
      // so this only fires on a platform without the handler hook.
      if (!audioWoken && !inWorker && !followHeld() && (e.type === 'down' || e.type === 'key')) {
        audioWoken = true;
        warmDevice();
        if (S.audioOnBoot !== false && !S.audioEnabled) audioOn();
      }
      // A phone's fingers: the first one down is the UI's, as ever, and
      // every other finger down meanwhile never reaches it. The UI has one
      // pointer, so two fingers' touches there made it zip between them.
      // Such a finger draws a stroke of its own while the first holds a
      // press on the field (core/brush.js brushExtra), from wherever it is
      // once that press has begun, so two fingers landing in the same frame
      // both draw. A lead whose lift never came (nothing held, the brush
      // not drawing, and it went down in an earlier frame) gives way.
      if (e.pointerType === 'touch') {
        const id = e.pointerId;
        if (e.type === 'down' && (leadTouch === -1 || (leadT !== t && ui.activeId === -1 && !brushPressing()))) {
          leadTouch = id; leadT = t; otherTouch.delete(id);
        } else if (id === leadTouch) {
          if (e.type === 'up' || e.type === 'cancel') leadTouch = -1;
        } else {
          if (e.type === 'down') {
            otherTouch.add(id);
            if (brushPressing()) brushExtra('down', id, e.x, e.y, width, height, S.edgeInset, t);
          } else if (e.type === 'move') {
            if (brushExtraHas(id)) brushExtra('move', id, e.x, e.y, width, height, S.edgeInset, t);
            else if (otherTouch.has(id) && brushPressing()) brushExtra('down', id, e.x, e.y, width, height, S.edgeInset, t);
          } else if (e.type === 'up' || e.type === 'cancel') {
            if (brushExtraHas(id)) brushExtra(e.type, id, e.x, e.y, width, height, S.edgeInset, t);
            otherTouch.delete(id);
          }
          continue;
        }
      }
      // While a text field has focus every key belongs to it: letters, Space,
      // Enter and Escape are typing and committing there, not shortcuts. The
      // flag is the one the last UI build left, which is the right one here,
      // since keys are routed before this frame's UI exists.
      if (e.type === 'keyup' && (e.key === 'm' || e.key === 'M')) musicKeyHeld = false;
      if (e.type === 'keyup' && (e.key === 'l' || e.key === 'L')) levelsKeyHeld = false;
      if (e.type === 'keyup' && (e.key === 's' || e.key === 'S')) seqKeyHeld = false;
      if (e.type === 'keyup' && (e.key === 'j' || e.key === 'J')) journeyKeyHeld = false;
      if (e.type === 'keyup' && (e.key === 'p' || e.key === 'P')) perfKeyHeld = false;
      if (e.type === 'keyup' && (e.key === 't' || e.key === 'T')) textKeyHeld = false;
      if (e.type === 'keyup' && isFreshKey(e.key)) freshKeyHeld = false;
      // (matched by its physical key, since a Shift let go first changes the key's name)
      if (e.type === 'keyup' && overlayKeyHeld && e.code === overlayKeyCode) overlayKeyHeld = false;
      // The Overlay key row's capture (Settings): armed, the next key down
      // is the new overlay key, taken before any shortcut or widget sees it.
      // Escape gives up; a modifier alone, or a paste, is not a key and the
      // capture waits on.
      if (e.type === 'key' && overlayKeyCapture.armed && e.code !== 'Paste' &&
          e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Alt' && e.key !== 'Meta' && e.key !== 'CapsLock') {
        overlayKeyCapture.armed = false;
        if (e.key !== 'Escape' && e.key && e.key !== 'Unidentified') { S.overlayKey = e.key; overlayKeyHeld = true; overlayKeyCode = e.code; save(); }
        continue;
      }
      if (e.type === 'key' && !ui.textEditing && globalKey(e)) continue;
      uiEvents.push(e);
    }
    if (perfOn) t1 = platform.now();

    // The display tripwire comes before anything is measured or drawn, so a
    // frame on a new screen never runs on the old screen's numbers.
    if (platform.pollDisplay()) displayPause(t);

    // simulation. The mixer's meters are drawn this frame only while its
    // window is showing (open, or still fading out: the same spring
    // drawMixer reads), so only then are they stepped before the UI.
    // The pause wind-down's scale for this frame, before anything moves.
    motionTick(dt);
    // The sun's breath, a formula of time (core/breath.js): told this
    // frame's rate and the pause as the motion's scale now stands, it folds
    // only on a change, so a steady breath is never touched and a paused one
    // eases to its halt with no frame's help.
    steerBreath(sunBreath, SIGNAL_ORIGIN + t, breathHz(S.sunBreathRate), S.running, motionScale(), S.pauseWindDown);
    // In a broadcast room a follower's breath bends toward the broadcaster's
    // phase (the beacon's, core/breath.js); a no-op anywhere else.
    syncBreath(sunBreath, SIGNAL_ORIGIN + t, t, dt);
    // The viewer's eye for parallax (core/eye.js), on wall-clock time so a
    // simulated head keeps swaying while the scene is paused. Before any
    // layer's update, which all read it.
    stepEye(dt);
    const r = stepStrobe(t);
    // The Rotational hum's two variances (core/sun-hum-vary.js) on this
    // frame's signal and breath; between frames its own timer runs them.
    stepHumVary(t);
    // Worker mode: hold the engine's measured refresh against the page's.
    // While they disagree the guard judges by the slower one.
    if (inWorker) {
      if (clockCheck(t, S.refreshHz, S.running, pageVisible)) clockPause();
      guard.trustHz = display.trustHz;
    }
    // The panel guard watches the level this frame is about to show; a trip
    // stops the strobe before the next one. A start puts its notice away.
    if (guardStep(t, r.lum)) guardPause();
    if (guard.noticeOpen && S.running) guard.noticeOpen = false;
    stepWords(t, dt);
    // the brush's shapes-to-particles sweep, while its Auto is on
    // (core/brush-morph.js)
    stepBrushMorph(dt);
    // the journey's walk and its authoring diff (core/journey.js)
    stepJourney(t);
    // the performer window's ramps (core/perform.js): every glide it has
    // in flight moves a little further, wherever the window itself is
    perfTick(t);
    // a mute or solo gliding (js/mixgate.js): the engines' gates re-applied
    // where their glides have got to. In worker mode the page's audio shell
    // does this for the sound; here it only keeps this thread's answers.
    stepMixGates();
    const metersShown = mixer.open || anim.value('mixer.open') >= 0.002;
    if (metersShown) stepAtmosphere(t, true);
    if (perfOn) t2 = platform.now();

    overlayList.reset(width, height);
    uiList.reset(width, height);
    topList.reset(width, height);

    // With the chrome (and an open mixer, which fades with it) faded out, the
    // drawer shut, nothing still animating and no input at all this frame,
    // the whole UI build would produce two empty lists. So it is skipped, and
    // the empty lists go to the engine as they are. Any input, even a bare
    // move, brings the build straight back, which is also what keeps a click
    // on the field working. A held press (a fader mid-drag) keeps it awake.
    // The chrome and the cursor fade on the same idle rule with the drawer
    // open or shut; an open drawer only keeps the UI BUILD awake, since the
    // drawer itself stays up. The mixer and sequencer are deliberately not
    // part of the fade at all: they open and close only by their buttons,
    // their keys and their own X, so while open they hold at full strength
    // and only keep the build awake, like the drawer. A pointer resting on
    // any of the UI floating over the picture holds the chrome up; one
    // resting on the bare picture lets the chrome alone fade.
    const chromeAwake = guard.noticeOpen || broadcastAsking() || freshAsk.open || ui.activeId !== -1 || overUI || t - lastActivity < LAYOUT.idleMs;
    // Key mode (see overlaysShown): the floating controls answer to the key
    // alone, though the guard's notice and the stream's question still
    // bring them up, as they hold the chrome up today.
    // The livestream screen has no overlay key (globalKey), so it keeps the
    // idle rule whatever this browser's Settings say.
    const keyMode = S.overlayMode === 'key' && !livestream;
    if (!keyMode) overlaysShown = false;
    const overlayAwake = keyMode ? (overlaysShown || guard.noticeOpen || broadcastAsking() || freshAsk.open) : chromeAwake;
    // A drawer shut while the build slept (another tab, the show remote) is
    // still out on screen, and S.edgeInset with it, until stepDrawer slides
    // it home; so a pane still showing keeps the build awake too, or the
    // scene would stay shifted aside under a drawer that is not drawn.
    // The drawer as this frame has it: never open on the livestream screen,
    // whatever this browser's saved settings say (S.panelOpen is left as it
    // was saved; only its reading here is shut).
    const panelOpen = S.panelOpen && !livestream;
    const awake = chromeAwake || overlayAwake || panelOpen || drawerEdge() > 0 || mixer.open || sequencer.open || journey.open || performer.open || music.open || textbank.open;
    const idle = !awake && events.length === 0 && !uiUnsettled && ui.activeId === -1 && lastChromeA < 0.01 && lastOverlayA < 0.01;
    if (idle) {
      // ui.begin normally hands the springs this frame's dt; the overlay's
      // own springs still run, so they get it here instead.
      anim.setDt(dt);
      // the energy profile chip stays up, painted only (a touch brings the build back)
      if (S.energyButton && !panelOpen && !livestream) drawEnergyChip(ui, uiList, text, width, height, false);
      // the dealt hand stays up, painted only (a touch brings the build back)
      if (!livestream) drawHand(ui, uiList, width, height, false);
    } else {
      // UI, top layer first so it wins the pointer
      ui.copyHeld = false;
      ui.openHeld = null;
      ui.begin(uiEvents, t, dt * 1000, width, height, topList);

      const chromeA = ui.spring('chrome.alpha', chromeAwake ? 1 : 0, MOTION.fade);
      // the chrome chips frost only while a window that needs the capture is up
      const frost = ui.spring('chrome.frost', panelOpen || mixer.open ? 1 : 0, MOTION.fade);
      lastChromeA = chromeA;
      // the floating controls' own fade: in Auto the same target as the
      // burger's, so the two move as one; in Key mode the key's
      const overlayA = ui.spring('chrome.overlay', overlayAwake ? 1 : 0, MOTION.fade);
      lastOverlayA = overlayA;
      // the slide everything below reads this frame; never stepped on the
      // livestream screen, so the drawer stays tucked away and S.edgeInset 0
      if (!livestream) stepDrawer(ui);

      // the stream's recall question takes the pointer before anything
      // else and is painted last on this layer (see chrome.js)
      streamAskHits(ui, app);
      drawGuardNotice(ui, app);
      // The floating windows (mixer, sequencer, journey) stack by last
      // touch: a press inside one, or its opening, brings it to the front,
      // and a press where several overlap goes to the front-most of them.
      // They are built back to front, each with the rects of every window in
      // front of it occluded (as last drawn), so none can show under or take
      // a press from one above it, and the front one is drawn last, on top.
      // None of them on the livestream screen: never built, so none restores
      // its saved open state (each does that on its first draw), none shows,
      // and every open flag stays false.
      if (!livestream) {
        for (let j = 0; j < WIN_N; j++) {
          const w = zWin[j];
          if (w.open && !zWasOpen[j]) { zWasOpen[j] = true; toFront(j); j--; continue; }
          zWasOpen[j] = w.open;
        }
        if (ui._downEvent) {
          for (let j = WIN_N - 1; j >= 0; j--) {
            if (inWin(zWin[j], ui._downX, ui._downY)) { toFront(j); break; }
          }
        }
        for (let j = 0; j < WIN_N; j++) {
          ui.clearOcclusion();
          for (let f = j + 1; f < WIN_N; f++) { const w = zWin[f]; ui.addOcclusion(w.rx, w.ry, w.rw, w.rh); }
          zDraw[j](ui, app, 1);
        }
        ui.clearOcclusion();
        drawBurger(ui, app, chromeA, frost);
      }
      drawStreamAsk(ui);
      drawFreshAsk(ui, app);

      ui.dl = uiList;
      if (!livestream) drawDrawer(ui, app);
      drawChrome(ui, app, overlayA, frost);
      // a registered scene's own controls (its gpu.js ui), under the
      // drawer and the chrome for the pointer
      for (let i = 0; i < sceneHosts.length; i++) sceneHosts[i].ui(ui, app);
      // Render > Energy profile button: the copy chip, bottom right, drawer shut
      if (S.energyButton && !panelOpen && !livestream) drawEnergyChip(ui, uiList, text, width, height, true);
      // the dealt hand (ui/screens/hand.js), ahead of the field, which a tap
      // on one of its buttons never reaches; not on the livestream screen
      if (!livestream) drawHand(ui, uiList, width, height, true);
      // the standing playback's shapes-to-particles slider (ui/screens/
      // morph.js), with the chrome's fade, ahead of the field too
      if (replayMode) drawMorph(ui, uiList, width, height, chromeA);
      // and its scrub bar at the very bottom (ui/screens/replay-bar.js),
      // with the same fade: a press or drag on it moves the playback
      if (replayMode) drawReplayBar(ui, uiList, width, height, chromeA);

      // Everything above the field has run its hit tests, so a hot widget
      // here is UI under the pointer; the window and drawer rects catch the
      // gaps between their controls.
      {
        // The windows are their own world: a pointer resting on the mixer or
        // sequencer (their widgets included) lets the rest of the chrome
        // fade, and only keeps the cursor alive below.
        const px = ui.pointerX, py = ui.pointerY;
        overWin = px >= 0 && (inWin(mixer, px, py) || inWin(sequencer, px, py) || inWin(journey, px, py) || inWin(performer, px, py) || inWin(music, px, py) || inWin(textbank, px, py));
        overUI = px >= 0 && !overWin && (ui.hotId !== -1 ||
                             (panelOpen && px < drawerEdge()));
      }

      // the field: any press nothing above claimed. A press that travels is a
      // brush stroke (core/brush.js, core/tap-drag.js tells the two apart)
      // and its release is no tap. A tap, with the drawer open, puts the
      // drawer away, as v0 does; otherwise it starts and stops, except that a
      // wake tap on a running session only woke the chrome. A release the
      // field did not take as a click (a cancel) is never a tap.
      ui.interact(ui.id('field'), 0, 0, width, height, false);
      const fieldTap = brushField(ui.pressed, ui.released, ui.released && !ui.clicked,
                                  ui.pointerX, ui.pointerY, width, height, S.edgeInset, t);
      // (none on the livestream screen: its viewer follows the broadcaster's
      // run, and a press that travels still draws as above)
      if (fieldTap && ui.clicked && !livestream) {
        if (panelOpen) { S.panelOpen = false; save(); }
        else if (!(wakeTap && S.running)) toggleRun();
      }

      const res = ui.end();
      uiUnsettled = res.wantsFrames;
      // the pointer goes with the chrome's idle fade and returns on any move
      const cursor = (chromeAwake || overWin) ? res.cursor : 'none';
      if (cursor !== lastCursor) { lastCursor = cursor; platform.setCursor(cursor); }
    }
    // A copy chip held arms the page's clipboard, so the lift that clicks it
    // can start the write iOS allows only in the gesture (platform/web.js).
    const copyHeld = !idle && ui.copyHeld === true;
    if (copyHeld !== copyArmed) { copyArmed = copyHeld; platform.armClipboard(copyHeld); }
    // A link row held (the drawer's Links) arms the page with its address, so
    // the lift itself opens the tab, inside the gesture a popup blocker asks
    // for (platform/web.js armOpen); the row's click a frame later finds it
    // opened.
    const openHeld = idle ? null : (ui.openHeld || null);
    if (openHeld !== openArmed) { openArmed = openHeld; platform.armOpen(openHeld); }
    // a journey's record waits to be written while a control is held, and
    // is written as it is let go (core/journey.js)
    journeyHoldWrites(ui.activeId !== -1);

    // The join gate (index.html) centres on the field the drawer leaves, as
    // the overlay's text does: the drawer's width (S.edgeInset) joins its
    // left padding, in the same CSS pixels.
    if (joinGate) {
      if (!joinGate.isConnected) joinGate = null;
      else if (S.edgeInset !== gateInset) {
        gateInset = S.edgeInset;
        joinGate.style.paddingLeft = (28 + gateInset) + 'px';
      }
    }
    // The build stamp (core/version.js), tiny and dim in the lower right,
    // every frame whether the UI was built or not; never in Presentation
    // mode, where the screen is the audience's, nor on the livestream screen,
    // which is the audience's too.
    if (!presenting(S) && !livestream) text.draw(uiList, BUILD, width - 6, height - 6, TYPE.micro, W.regular, COLOR.inkFaint, 2, TRACK.ui, 0.55);
    if (followStill()) liftVeil();   // the stream's scene shows, still, before the tap
    // a late joiner's slide goes to where the room's is, once (core/broadcast.js)
    if (followTab) followSlideLand();
    drawOverlay(overlayList, text, t, width, height);
    // While recording with the drawer shut, a small steady badge in the
    // lower left counts the drops (the drawer's own footer shows it when open).
    if (profOn && !panelOpen) drawProfileBadge(uiList, text, height);
    if (perfOn) t3 = platform.now();

    // render; before anything has run the scene is steady, so any frame is a
    // safe blur capture, otherwise only lit frames are (ARCHITECTURE rule 1).
    // While stopped the scene only changes on input, as the drawer slides it
    // aside, or while the overlay fades, so only those mark the capture stale.
    // Winding down after a pause (core/motion.js) the scene still moves and
    // the flicker is still fading out, so until it ends it counts as running
    // for both: a changed scene, and a capture only on a truly lit frame.
    // A moving eye (core/eye.js) moves the stopped scene too.
    const inset = S.edgeInset;
    const wind = winding();
    const eyeMoved = eye.x !== lastEyeX || eye.y !== lastEyeY;
    renderArgs.lum = r.lum;
    renderArgs.lit = r.lit || (!S.running && !wind);
    renderArgs.glassVisible = uiList.glassCount + topList.glassCount > 0;
    renderArgs.sceneChanged = S.running || wind || events.length > 0 || inset !== lastInset || overlayState.animating || eyeMoved;
    lastInset = inset;
    lastEyeX = eye.x; lastEyeY = eye.y;
    engine.render(renderArgs);
    if (perfOn) t4 = platform.now();

    // after the submit: nothing below feeds the frame just sent
    if (!metersShown) stepAtmosphere(t, false);   // drift only; the meters are off while unseen
    // worker mode: tell the page's sound what moved this frame
    if (inWorker) host.link.afterFrame();
    // the pending settings save and queued glyphs, on a dark slot (or once
    // they have waited 250 ms, whatever the pattern)
    choreRun(t, darkSlot());

    // The still frame (see its note above): the last frame drawn stays up.
    framesAwake++;
    if (pageVisible && !S.running && motionScale() === 0 && !renderArgs.sceneChanged &&
        framesAwake >= IDLE_MIN_FRAMES && t - lastInputT >= IDLE_QUIET_MS &&
        !uiUnsettled && ui.activeId === -1 && !ui.textEditing && !metersShown && !profOn && !perf.on &&
        !perfBusy() && !journeyBusy() && !mixGatesBusy() && !(transitionRemaining() > 0) && !wordState.visible &&
        !savePending() && !choreBusy() && !idleHeld() && !engine.busy() && !energyTestRunning()) {
      engine.sleep();
      resting = true;
      energyState(false, true);
      if (IDLE_DIAG) idleEntered();
    }

    if (perfOn) {
      const t5 = platform.now();
      if (perf.on) perfRecord(t1 - t0, t2 - t1, t3 - t2, t4 - t3, t5 - t4, t5 - t0, engine.lastDirect, engine.lastCapture, idle);
      if (profOn) {
        let pf = 0;
        if (r.lit) pf |= PF_LIT;
        if (S.running) pf |= PF_RUNNING;
        if (panelOpen) pf |= PF_DRAWER;
        if (mixer.open) pf |= PF_MIXER;
        if (engine.lastDirect) pf |= PF_DIRECT;
        if (engine.lastCapture) pf |= PF_CAPTURE;
        if (idle) pf |= PF_UI_SKIPPED;
        if (renderArgs.glassVisible) pf |= PF_GLASS;
        profFrame(t, t1 - t0, t2 - t1, t3 - t2, t4 - t3, t5 - t4, pf);
      }
    }
    if (finishRemoteFrame) finishRemoteFrame();
    energyFrame(energyT0, platform.now());
  }

  console.log('[boot] layers registered, starting frame loop +' + Math.round(performance.now()) + 'ms');
  engine.start(frame);
  firstLight();
  // temporary: what holds the loader still at boot (platform/boot-trace.js)
  traceBoot(engine.device);
  // The kaleidoscope's other sheets, warmed into the HTTP cache ten seconds
  // after the loop starts: long enough that the modules, the presets, the
  // first frames and set one's own stand-in and upgrade (gpu/kaleido.js)
  // have had the network to themselves.
  // And its atlas for the wanted Image set, built whether the layer is on or
  // not, so a preset that uses it finds it ready. It starts with the loop,
  // not on a timer: until the first gesture the audio has fetched nothing, so
  // this is the page's free time, and the first update() takes it up and
  // holds the loop awake until it is in (gpu/kaleido.js load). The build
  // yields between tiles through the dark-frame chores, and a visit after
  // the first reads it back from the browser's saved copy (platform
  // loadImageBaked).
  // The music's recordings too, in the audio's own order: nothing here needs
  // a gesture, so they are local before anyone presses a key
  // (js/audio-prefetch.js; a no-op in the engine's worker).
  const fetchAhead = () => {
    setTimeout(kaleidoPrefetch, 10000);
    kaleidoPreload();
    prefetchMusic();
  };
  if (!followTab) fetchAhead();
  else {
    // A phone in by the QR (?follow=) is arriving at the Sun, so the Sun has
    // the connection first: the rest, and the show's next slide
    // (js/show-media.js showMediaFollowerGo), wait for its first picture,
    // for 3 s if the room's Sun is off, and for 20 s at most.
    const t0 = performance.now();
    const sunWait = setInterval(() => {
      const ms = performance.now() - t0;
      const why = sunPictureIn() ? 'the Sun is up' : ms > 3000 && !(S.layers && S.layers.sun) ? 'no Sun in this room' : ms > 20000 ? 'waited 20 s for the Sun' : '';
      if (!why) return;
      clearInterval(sunWait);
      console.log('[boot] follower: ' + why + ' (+' + Math.round(ms) + 'ms); fetching the rest');
      fetchAhead();
      showMediaFollowerGo();
    }, 250);
  }
  // a page that was live comes back live (js/livesound.js)
  restoreLive();
}
