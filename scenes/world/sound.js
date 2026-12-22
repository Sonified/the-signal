// The World scene's sound: the one clip a hand pressed play on, and nothing
// else, ever. No place, flight, region or page load starts a sound. Flying
// away does not stop or fade a clip that was started; only a press (pause,
// or another clip) or its own end does.
//
// What plays is scene state (scenes/world/clips.js): the clip, playing or
// paused, its start stamp and its paused place, written once at the press.
// This part only follows it: it starts the clip at the place the state says,
// once through (no loop), and stops it when the state says paused or
// stopped, or when it ends.
//
// One more guard: a page plays only a press made while it was open
// (worldClipPressAt after this part started), so opening a page never
// starts the clip a saved state remembers.
//
// Level: each clip's fixed gain (places.js CLIPS: brought to one matched
// loudness) times worldSoundVol times the scene's fade. Through ctx.audio:
// null means silent, and nothing fails.
//
// Credits: S.worldSoundTitle and S.worldSoundCredit (not scene state) name
// the clip playing, for the cockpit's HUD; empty when none plays.
//
// Allocation per frame: none (audio nodes are made when a clip starts).
import { CLIPS, clipById } from './places.js';
import { playingClip, clipPosition } from './clips.js';

const GLIDE_S = 0.05;

export async function make(ctx, shared) {
  const { S } = ctx;
  const audio = ctx.audio || null;
  const bornAt = ctx.clock.now();
  const buffers = new Map();     // clip id -> AudioBuffer, loaded when first played
  const loading = new Set(), failed = new Set();
  let ac = null, out = null;
  let src = null, gain = null, srcClip = '', srcPress = -1, set = -1;
  // the press whose clip has played to its end: never started again
  let doneFor = -1;

  function sound() {
    if (!audio) return false;
    if (ac && out) return true;
    try { ac = audio.context(); out = audio.out(); } catch (e) { ac = null; out = null; }
    return !!(ac && out);
  }
  function load(c) {
    loading.add(c.id);
    fetch(shared.asset(c.file)).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then(buf => ac.decodeAudioData(buf))
      .then(b => { loading.delete(c.id); buffers.set(c.id, b); shared.wake('world clip ' + c.id); },
        e => { loading.delete(c.id); failed.add(c.id); console.info('[world] sound: ' + c.file + ' did not load (' + (e && e.message ? e.message : e) + ')'); });
  }
  function stop() {
    if (!src) return;
    try { src.onended = null; src.stop(); src.disconnect(); gain.disconnect(); } catch (e) {}
    src = null; gain = null; srcClip = ''; srcPress = -1; set = -1;
  }
  function start(c, offsetS, level) {
    try {
      const s = ac.createBufferSource();
      s.buffer = buffers.get(c.id);
      s.loop = false;
      const g = ac.createGain();
      g.gain.value = level;
      s.connect(g); g.connect(out);
      s.start(0, Math.max(0, offsetS));
      const press = S.worldClipPressAt;
      s.onended = () => { if (src === s) { doneFor = press; src = null; gain = null; srcClip = ''; set = -1; } };
      src = s; gain = g; srcClip = c.id; srcPress = S.worldClipPressAt; set = level;
    } catch (e) { failed.add(c.id); console.info('[world] sound: could not play ' + c.file); }
  }

  return {
    update(t, dt, f) {
      const now = shared.now;
      const c = playingClip(S, now);
      const ours = c && S.worldClipPressAt >= bornAt;
      if (!ours || f <= 0 || !(shared.sceneFade > 0)) {
        stop();
        S.worldSoundTitle = ''; S.worldSoundCredit = '';
        return;
      }
      S.worldSoundTitle = c.title; S.worldSoundCredit = c.credit;
      if (!sound()) return;
      const vol = typeof S.worldSoundVol === 'number' ? S.worldSoundVol : 0.4;
      const level = c.gain * vol * f * shared.sceneFade;
      // a new press (or another clip): start again at the place the state says
      if (src && (srcClip !== c.id || srcPress !== S.worldClipPressAt)) stop();
      if (!src) {
        if (S.worldClipPressAt === doneFor) return;
        if (buffers.has(c.id)) start(c, clipPosition(S, c.id, now), level);
        else if (!loading.has(c.id) && !failed.has(c.id)) load(c);
        return;
      }
      if (Math.abs(level - set) > 0.002) { gain.gain.setTargetAtTime(level, ac.currentTime, GLIDE_S); set = level; }
    },
    busy() { return false; },
    destroy() { stop(); S.worldSoundTitle = ''; S.worldSoundCredit = ''; }
  };
}

// The clips this part can play, for the playground's buttons and the tests.
export { CLIPS, clipById };
