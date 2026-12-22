// Part 4 of the Worries scene: the moment the worries are set alight.
//
// The moment is a stamp in scene state, worriesBurnAt (the room clock's ms
// when it was lit), and its length is copied beside it at that instant,
// worriesBurnLen (seconds), from the drawer's Burn length (worriesBurnS).
// Everything here is a function of the clock minus the stamp and of those
// two copied values, so every screen burns the same letters at the same
// moment, a late joiner lands mid-burn, and moving the Burn length slider
// changes only the next burn: words that have burned stay burned and
// nothing rewinds ("when we arrive we arrive").
//
// Which entries burn: the worries already on screen when it was lit (shown
// at a clock time before the stamp). Hopes never burn: they stay and
// brighten. An entry that arrives after the stamp is left alone until the
// next burn.
//
// How a worry burns: its letters are the fuel. Each letter catches at its
// own moment, the ends of each line first and then inward, with a little
// chance in it, so the burn runs along the words from their edges; a
// letter then chars and is eaten from its outline inward (words.js draws
// that from this letter progress, in WGSL that mirrors letterBurn below),
// and feeds the flame while it burns (flame.js). Every letter is gone by
// the end of the burn length.
//
// Pure: no DOM, no GPU. Allocation per call: none.

export const BURN_S_DEF = 12;          // the default burn length, seconds (0.2 min)
export const BURN_S_MIN = 4, BURN_S_MAX = 40;
// A letter's catch is spread over the first CATCH of the burn, and it then
// takes EAT of the burn to be eaten. CATCH + EAT < 1, so all are gone by 1.
export const CATCH = 0.45, EAT = 0.5;

const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// The burn's length in ms, as copied at the stamp.
export function burnLenMs(S) {
  const s = S && Number.isFinite(S.worriesBurnLen) && S.worriesBurnLen > 0 ? S.worriesBurnLen : BURN_S_DEF;
  return s * 1000;
}

// How far the burn has gone at now: 0 at the stamp, 1 at its end. -1 when
// nothing has ever been lit.
export function burnProgress(S, now) {
  if (!S || !(S.worriesBurnAt > 0)) return -1;
  return (now - S.worriesBurnAt) / burnLenMs(S);
}

// Whether this entry ({ k, at }) is one the stamp burns.
export function entryBurns(e, S) {
  return !!e && e.k === 'w' && !!S && S.worriesBurnAt > 0 && e.at < S.worriesBurnAt;
}

// One letter's progress: 0 untouched, 1 gone. p is the entry's burn
// progress, pos the letter's place along its line (0 left, 1 right), seed
// a number in [0, 1) of its own. The WGSL twin is in words.js (letterQ).
export function letterBurn(p, pos, seed) {
  if (p <= 0) return 0;
  const edge = 1 - Math.abs(2 * pos - 1);      // 0 at either end of a line, 1 in its middle
  const at = CATCH * (0.65 * edge + 0.35 * seed);
  return clamp01((p - at) / EAT);
}

// The entry's own burn progress for drawing: -1 when this entry does not
// burn, else burnProgress clamped to [0, 1.2].
export function entryBurn(e, S, now) {
  if (!entryBurns(e, S)) return -1;
  const p = burnProgress(S, now);
  return p < 0 ? 0 : p > 1.2 ? 1.2 : p;
}

// Whether a burning entry is wholly gone (the keeper drops it then).
export function entryBurnt(e, S, now) {
  return entryBurns(e, S) && burnProgress(S, now) >= 1.02;
}

// A hope's brightening: 0 before, rising through the burn's first part,
// 1 from then on (it stays bright). Only the hopes on screen when it was
// lit brighten.
export function hopeGlow(e, S, now) {
  if (!e || e.k !== 'h' || !S || !(S.worriesBurnAt > 0) || !(e.at < S.worriesBurnAt)) return 0;
  return smooth(0.05, 0.7, burnProgress(S, now));
}

// The stamp: lit now, with the length set at this instant.
export function stampBurn(S, now) {
  S.worriesBurnAt = now;
  const len = Number.isFinite(S.worriesBurnS) ? S.worriesBurnS : BURN_S_DEF;
  S.worriesBurnLen = len < BURN_S_MIN ? BURN_S_MIN : len > BURN_S_MAX ? BURN_S_MAX : len;
}

// Whether a burn is under way at now (the flame runs while it is, and a
// little after).
export function burning(S, now) {
  const p = burnProgress(S, now);
  return p >= 0 && p < 1;
}
