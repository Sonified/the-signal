// The World scene's sound clips, played by hand only. Pure: no audio, no
// DOM. Nothing here ever starts a clip by itself: no place, flight, region
// or page load does. Only a press (pressClip) does.
//
// What is playing is scene state, written once at the press, a stamp like
// every other moment (scenes/README.md), so every screen hears the same:
//   worldClip     the clip's id (places.js CLIPS), '' for none
//   worldClipOn   true while it plays, false while paused
//   worldClipAt   playing: the room clock's ms at which the clip's start
//                 would have been (so the place in it is now - worldClipAt)
//   worldClipPos  paused: the place in it, seconds
//   worldClipPressAt  the room clock's ms of the last press (sound.js plays
//                 only a press made while its page was open)
// One clip at a time: pressing another stops the one before. A clip plays
// once through; past its end it has stopped, and its button reads play.
import { clipById } from './places.js';

// 'playing', 'paused' or 'stopped', for one clip at now.
export function clipState(S, id, now) {
  if (!id || S.worldClip !== id) return 'stopped';
  const c = clipById(id);
  if (!c) return 'stopped';
  if (S.worldClipOn === true) return (now - S.worldClipAt) / 1000 < c.durationS ? 'playing' : 'stopped';
  return S.worldClipPos > 0 && S.worldClipPos < c.durationS ? 'paused' : 'stopped';
}
// Where in the clip it is, seconds (0 when stopped).
export function clipPosition(S, id, now) {
  const st = clipState(S, id, now);
  if (st === 'playing') return (now - S.worldClipAt) / 1000;
  if (st === 'paused') return S.worldClipPos;
  return 0;
}
// The press on a clip's button: play, pause, or resume. Writes state only;
// the caller saves.
export function pressClip(S, id, now) {
  const c = clipById(id);
  if (!c) return false;
  const st = clipState(S, id, now);
  S.worldClipPressAt = now;
  if (st === 'playing') {
    S.worldClipPos = (now - S.worldClipAt) / 1000;
    S.worldClipOn = false;
  } else if (st === 'paused') {
    S.worldClipAt = now - S.worldClipPos * 1000;
    S.worldClipOn = true;
  } else {
    S.worldClip = id;
    S.worldClipAt = now;
    S.worldClipPos = 0;
    S.worldClipOn = true;
  }
  return true;
}
// The one clip playing at now, or null.
export function playingClip(S, now) {
  const id = S.worldClip;
  return clipState(S, id, now) === 'playing' ? clipById(id) : null;
}
