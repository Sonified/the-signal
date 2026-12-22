// The swipe floor: a flick on the screen becomes a throw event, with touch
// or a mouse, on any screen with no camera.
//
// A press picks the ball up (it shows under the finger, balls.js). The
// pointer's places are kept with their times while it is held; on the lift,
// the same line fit the hand uses (throw.js fitRelease, over the last
// SPAN_MS) gives the direction and the speed, the origin is where the finger
// left, and throw.js throwRelease does the rest. A lift slower than the
// floor (throw.js SPEED_MIN) puts the ball back: nothing is thrown.
//
// Any flick throws toward the Sun: the path always ends at the centre
// (orbit.js), and the flick only shapes its curve, so nobody can miss.
//
// Fed once a built frame by the scene's ui hook (gpu.js) with the toolkit's
// pointer (css px) and its frame time (ms). Places are kept in screen
// heights, so a speed means the same on any screen shape. Allocation per
// frame: none.
import { fitRelease, throwRelease } from './throw.js';

export const SPAN_MS = 80;     // the fit's span: the last part of the flick
const CAP = 16;

export function createSwipe(release) {
  const send = typeof release === 'function' ? release : throwRelease;
  const xs = new Float64Array(CAP), ys = new Float64Array(CAP), ts = new Float64Array(CAP);
  const v = [0, 0], o = [0, 0], vel = [0, 0];
  let head = -1, n = 0, down = false;

  function push(x, y, t) {
    if (n > 0 && ts[head] === t) { xs[head] = x; ys[head] = y; return; }
    head = (head + 1) % CAP;
    xs[head] = x; ys[head] = y; ts[head] = t;
    if (n < CAP) n++;
  }

  const sw = {
    // The ball under the finger while held: on, and its place in css px.
    held: { on: false, x: 0, y: 0 },
    // The last release: its place in css px, and the event it threw (null
    // when none).
    last: { x: 0, y: 0, ev: null },

    // One built frame: pressed, released as the toolkit has them for the
    // scene's field; x, y the pointer (css px); t the frame time (ms); W, H
    // the screen (css px). Returns the event thrown on this frame, or null.
    step(pressed, released, x, y, t, W, H) {
      if (!(H > 0) || !(W > 0)) return null;
      if (pressed && !down) { down = true; n = 0; head = -1; }
      if (!down) return null;
      if (x >= 0 && y >= 0) push(x / H, y / H, t);
      sw.held.on = true; sw.held.x = x; sw.held.y = y;
      if (!released) return null;
      down = false;
      sw.held.on = false;
      sw.last.x = x; sw.last.y = y; sw.last.ev = null;
      if (!fitRelease(xs, ys, ts, CAP, head, n, SPAN_MS, v)) return null;
      // screen heights per ms to screen heights a second
      vel[0] = v[0] * 1000; vel[1] = v[1] * 1000;
      o[0] = x / W; o[1] = y / H;
      const ev = send(o, vel, 's');
      sw.last.ev = ev || null;
      return sw.last.ev;
    },

    // Lets go of a press without throwing (the scene switched off).
    drop() { down = false; sw.held.on = false; n = 0; head = -1; }
  };
  return sw;
}
