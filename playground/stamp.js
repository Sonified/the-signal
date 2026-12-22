// The People playground's frame stamp: a strip of black and white cells
// drawn under the camera's picture before it is sent, read back off the
// received picture, so the viewer knows when each frame left (for the
// delay), which frame it is (for the rate and the drops) and whether the
// Talk button was held (for the comm window). It rides inside the picture,
// so it goes through the exact path the picture does: the sender's packer,
// the relay, the viewer's unpacker and its canvas, nothing added.
//
// The strip is a twentieth of the picture's height, under it, and the
// picture's height is a multiple of 20, so the strip is exactly 1/21 of
// what is sent and the viewer's crop of the picture is exact (STRIP_CROP).
//
// CELLS cells across: cell 0 always white and the last always black (the
// guards: a frame that does not show both is not read), then 32 data
// cells: bit 0 Talk held, bits 1..24 the send time in ms modulo 2^24 (about
// 4.6 hours, plenty for a delay), bits 25..31 a frame counter modulo 128.
// Cells are wide (640 / 34, about 19 px) and pure black or white, so they
// survive the encoder at 500 kb/s.
//
// Pure: no DOM. Imports nothing.

export const CELLS = 34;
export const DATA_BITS = 32;
export const STRIP_DIV = 20;
export const STRIP_CROP = Object.freeze([0, 0, 1, STRIP_DIV / (STRIP_DIV + 1)]);
const MOD = 1 << 24;

// The picture's size to send for a camera of vw x vh: `width` across
// (640 for a landscape camera), the height a multiple of STRIP_DIV, and the
// strip's own rows under it.
export function stampLayout(vw, vh, width) {
  const w = Math.max(2, 2 * Math.round((width || 640) / 2));
  const ph = Math.max(STRIP_DIV, Math.round(w * vh / vw / STRIP_DIV) * STRIP_DIV);
  const strip = ph / STRIP_DIV;
  return { width: w, picHeight: ph, strip, height: ph + strip };
}

// The 34 cells, 1 white and 0 black, into out (a caller's array, kept).
export function encodeStamp(ms, talk, counter, out) {
  const o = out || new Array(CELLS);
  const t = ((Math.floor(ms) % MOD) + MOD) % MOD;
  const c = ((counter | 0) % 128 + 128) % 128;
  o[0] = 1;
  o[1] = talk ? 1 : 0;
  for (let b = 0; b < 24; b++) o[2 + b] = (t >>> b) & 1;
  for (let b = 0; b < 7; b++) o[26 + b] = (c >>> b) & 1;
  o[CELLS - 1] = 0;
  return o;
}

// Reads 34 brightnesses (0..255) back. null unless the guards read right.
export function decodeStamp(levels, out) {
  if (!levels || levels.length < CELLS) return null;
  if (!(levels[0] >= 128) || !(levels[CELLS - 1] < 128)) return null;
  let t = 0, c = 0;
  for (let b = 0; b < 24; b++) if (levels[2 + b] >= 128) t += 2 ** b;
  for (let b = 0; b < 7; b++) if (levels[26 + b] >= 128) c |= 1 << b;
  const o = out || {};
  o.ms = t; o.talk = levels[1] >= 128; o.counter = c;
  return o;
}

// The delay from a stamp to now, both on the same clock, in ms (modulo 2^24,
// so a stamp from before the clock wrapped still reads right).
export function stampDelay(nowMs, stampMs) {
  const n = ((Math.floor(nowMs) % MOD) + MOD) % MOD;
  return ((n - stampMs) % MOD + MOD) % MOD;
}

// Frames missed between two counters (0 when consecutive).
export const framesMissed = (prev, next) => ((next - prev - 1) % 128 + 128) % 128;
