// Whether the iPad's DUCK is held right now, on the presenting page: the one
// truth for everything that follows the hand on that button rather than the
// gain it sets. The duck's gain is the receiver's and the broadcast's
// (platform/presentation-receiver.js, core/broadcast.js dk); this is only
// the hand: down from the {k:'duck', on:true} that presses it until the
// {k:'duck', on:false} that lets it go.
//
// Two things follow it: the camera's comm window (core/camera.js, shown
// while held) and, when its switch is on, the voice sent to viewers
// (core/live-audio.js). An amount of 0% still counts as held: the hand is
// what matters, not how deep the dip is.
//
// Live only, saved nowhere, and false on every page that has no iPad. This
// file imports nothing, so any module may read it without touching the
// page's load order.

let held = false;
const listeners = [];

export const duckHeld = () => held;

// Whoever wants to hear the hand move. Called with nothing.
export function onDuckHold(fn) { if (typeof fn === 'function') listeners.push(fn); }

// From the receiver, on each duck message.
export function setDuckHeld(on) {
  on = !!on;
  if (on === held) return;
  held = on;
  for (let i = 0; i < listeners.length; i++) {
    try { listeners[i](); } catch (e) { console.warn('duck hold: a listener failed', e); }
  }
}
