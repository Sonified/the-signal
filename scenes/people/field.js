// The People scene's arithmetic, pure and shared: the GPU half
// (scenes/people/gpu.js) bakes these constants into its shaders and runs the
// same formulas there, and the tests (tools/people.test.mjs) check them here.
//
// The picture: the camera's frame is covered by a grid of particles, one per
// cell. A particle's home is its cell's centre, in image space (0..1 across,
// 0..1 down). It takes the colour of the camera pixels under its home, so the
// person is drawn by light, and it drifts round its home and is kicked away
// by motion in the picture, then springs back.
//
// Imports nothing.

// Particle count, a choice from a short list. 24 000 is the default: a phone
// runs it easily (two small compute passes and one instanced draw per frame).
export const COUNTS = [3000, 6000, 12000, 24000, 48000, 96000, 192000];
export const COUNT_DEF = 24000;
export const COUNT_MAX = COUNTS[COUNTS.length - 1];

// The grid for about `count` particles over a picture of this aspect
// (width / height): square cells, the whole picture covered.
export function gridFor(count, aspect) {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  const n = Math.max(4, Math.min(COUNT_MAX, Math.round(count) || COUNT_DEF));
  const cols = Math.max(2, Math.round(Math.sqrt(n * a)));
  const rows = Math.max(2, Math.round(n / cols));
  return { cols, rows, count: cols * rows };
}

// Particle i's home: its cell's centre, in image space. out is the caller's
// two-element array (or a new one).
export function homeOf(i, cols, rows, out) {
  const o = out || [0, 0];
  const c = i % cols, r = Math.floor(i / cols);
  o[0] = (c + 0.5) / cols;
  o[1] = (r + 0.5) / rows;
  return o;
}

// The camera pixel under a home, in the source texture's coordinates:
// mirrored like a mirror when asked, and inside the source's crop
// [u0, v0, u1, v1] (a received picture carries a stamp strip below it,
// which the crop leaves out).
export function sampleUV(u, v, mirror, crop, out) {
  const o = out || [0, 0];
  const su = mirror ? 1 - u : u;
  o[0] = crop[0] + su * (crop[2] - crop[0]);
  o[1] = crop[1] + v * (crop[3] - crop[1]);
  return o;
}

// Rec. 709 luma.
export const LUMA = [0.2126, 0.7152, 0.0722];
export const lumaOf = (r, g, b) => LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;

const smoothstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The background threshold: how much of a particle is kept, from its
// pixel's brightness. 0 keeps everything; above it, anything darker than
// the threshold falls away, softly over the 40% below it, so the dark room
// goes and the lit person stays, with no model of what a person is.
export const KEEP_SOFT = 0.4;
export function keepOf(lum, threshold) {
  if (!(threshold > 0)) return 1;
  return smoothstep(threshold * (1 - KEEP_SOFT), threshold, lum);
}

// Colour: 0 is the camera's true colour, 1 a single warm hue at the pixel's
// own brightness.
export const WARM = [1.0, 0.70, 0.36];
export const WARM_LUM = lumaOf(WARM[0], WARM[1], WARM[2]);
export function colourOf(r, g, b, amount, out) {
  const o = out || [0, 0, 0];
  const k = lumaOf(r, g, b) / WARM_LUM;
  o[0] = r + (WARM[0] * k - r) * amount;
  o[1] = g + (WARM[1] * k - g) * amount;
  o[2] = b + (WARM[2] * k - b) * amount;
  return o;
}

// Gather, 0 (a loose cloud) to 1 (a tight, clear likeness):
//   loose   how far a particle drifts from home, in heights of the picture
//   spring  how hard it is pulled back (per second squared); the damping
//           keeps it just short of critical, so it settles without ringing
export const LOOSE_MIN = 0.002, LOOSE_MAX = 0.24;
export const SPRING_MIN = 3, SPRING_MAX = 90;
export function gatherOf(g) {
  const x = Math.max(0, Math.min(1, g));
  const k = SPRING_MIN + (SPRING_MAX - SPRING_MIN) * x * x;
  return {
    loose: LOOSE_MIN + (LOOSE_MAX - LOOSE_MIN) * (1 - x) * (1 - x),
    spring: k,
    damp: 2 * Math.sqrt(k) * 0.8
  };
}

// Motion: the change in a cell's brightness from one camera frame to the
// next, less the camera's noise, scaled, and held with a short decay so a
// passing hand leaves a trail. KICK_ACC is the push at full motion and Kick
// 1, in heights per second squared.
export const MOTION_NOISE = 0.035, MOTION_GAIN = 5, MOTION_TAU = 0.35, KICK_ACC = 14;
export function motionOf(lum, prevLum) {
  return Math.min(1, Math.max(0, Math.abs(lum - prevLum) - MOTION_NOISE) * MOTION_GAIN);
}

// Where the picture sits on screen: it covers the visible field (the
// screen less the drawer's inset on the left), centred on it, so the
// likeness sits in the middle. All in the same units as the inputs.
export function coverFit(aspect, inset, w, h, out) {
  const o = out || { cx: 0, cy: 0, w: 0, h: 0 };
  const visW = Math.max(1, w - inset), visH = Math.max(1, h);
  if (visW / visH > aspect) { o.w = visW; o.h = visW / aspect; }
  else { o.h = visH; o.w = visH * aspect; }
  o.cx = inset + visW / 2;
  o.cy = visH / 2;
  return o;
}

// A soft point's brightness gain for a size (its half width in cells): the
// light a cell would hold, spread over the point, so the picture's overall
// brightness holds as the size changes. Capped, so a tiny point does not
// burn white.
export const GAIN_MAX = 2.2;
export const gainOf = size => Math.min(GAIN_MAX, 4 / (Math.PI * Math.max(0.05, size) * Math.max(0.05, size)));
