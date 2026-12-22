// The comm window's moves, as plain arithmetic of time, so the panel
// (platform/camera-panel.js) and its tests share one answer and every
// screen plays the same move from the moment it learns of it.
//
// The open, COMM_MS long:
//   0 to LINE_MS        a thin horizontal line draws out from the panel's
//                       middle to its full width
//   LINE_MS to BOX_MS   the line opens vertically into the panel's box, a
//                       thin bright outline around black
//   BOX_MS to FLICK_MS  the picture catches: three quick uneven flashes,
//                       like an old comm screen finding its signal
//   then                the picture holds, and the outline fades into the
//                       panel's ordinary edge by COMM_MS
// The close is the same move played backwards: the outline comes up, the
// picture flickers out, the box collapses to the line, the line draws in.
//
// commLook(out, visible, ms) writes where the move stands `ms` after it
// began into out (the caller's, kept, so nothing is allocated):
//   out.drawn  false once closed (and at the open's very first instant)
//   out.line   0..1  the line's width, as a share of the panel's
//   out.box    0..1  the box's height, as a share of the panel's
//   out.edge   0..1  the outline's strength
//   out.pic    0..1  the picture's strength
//   out.moving true while the move is still playing
// The panel turns those into styles from tables built once (commStyles),
// so a frame of the move builds no string either.

export const COMM_MS = 400;
export const LINE_MS = 90, BOX_MS = 200, FLICK_MS = 320, EDGE_MS = 340;
// the flashes: [until ms, picture strength], uneven on purpose
const FLICKER = [[224, 0.9], [246, 0.05], [258, 0.6], [286, 0], [306, 1], [FLICK_MS, 0.3]];

const easeOut = u => 1 - (1 - u) * (1 - u) * (1 - u);
const clamp01 = u => u < 0 ? 0 : u > 1 ? 1 : u;

// The open, t ms after it began (clamped to the move).
function openAt(out, t) {
  out.line = t <= 0 ? 0 : t >= LINE_MS ? 1 : easeOut(t / LINE_MS);
  out.box = t <= LINE_MS ? 0 : t >= BOX_MS ? 1 : easeOut((t - LINE_MS) / (BOX_MS - LINE_MS));
  out.edge = t <= EDGE_MS ? 1 : t >= COMM_MS ? 0 : 1 - (t - EDGE_MS) / (COMM_MS - EDGE_MS);
  if (t < BOX_MS) out.pic = 0;
  else if (t >= FLICK_MS) out.pic = 1;
  else {
    let p = 1;
    for (let i = 0; i < FLICKER.length; i++) if (t < FLICKER[i][0]) { p = FLICKER[i][1]; break; }
    out.pic = p;
  }
  out.drawn = out.line > 0;
  return out;
}

export function commLook(out, visible, ms) {
  const t = Number.isFinite(ms) ? (ms < 0 ? 0 : ms) : COMM_MS;
  out.moving = t < COMM_MS;
  const at = t >= COMM_MS ? COMM_MS : t;
  return openAt(out, visible ? at : COMM_MS - at);
}

// The window's state and when its latest move began, kept by the panel:
// { vis, at, seen }. Call with the state each time anything may have moved;
// returns true when it flipped. The first state seen is taken as already
// settled (a viewer joining while the window is open sees it open, not
// opening). A flip in the middle of a move carries on from where that move
// stands rather than jumping, since the close is the open backwards: the
// new move's clock starts as far in as the old one had left to go.
export function commTrack(st, vis, now) {
  vis = !!vis;
  if (!st.seen) { st.seen = true; st.vis = vis; st.at = -Infinity; return false; }
  if (vis === st.vis) return false;
  const gone = now - st.at;
  st.vis = vis;
  st.at = gone >= 0 && gone < COMM_MS ? now - (COMM_MS - gone) : now;
  return true;
}
export const commTracker = () => ({ vis: true, at: -Infinity, seen: false });

// ---------- the styles, built once ----------
// The shape is one number along the move: 0..STEPS the line drawing out,
// STEPS..2*STEPS the box opening. Each step has its clip for the panel
// (clip-path, the black and the picture inside it) and its inset for the
// outline drawn over them, with the line LINE_PX thick. Strengths go in
// twentieths.
export const STEPS = 100, LEVELS = 20, LINE_PX = 3;
const pct = v => Math.round(v * 1000) / 1000 + '%';

export function commShapeStep(look) {
  return look.box > 0 ? STEPS + Math.round(clamp01(look.box) * STEPS) : Math.round(clamp01(look.line) * STEPS);
}
export const commLevel = v => Math.round(clamp01(v) * LEVELS);

let styles = null;
export function commStyles() {
  if (styles) return styles;
  const clip = [], inset = [], level = [];
  for (let k = 0; k <= 2 * STEPS; k++) {
    const w = k <= STEPS ? k / STEPS : 1, h = k <= STEPS ? 0 : (k - STEPS) / STEPS;
    const side = pct(50 * (1 - w));
    const half = LINE_PX / 2 * (1 - h);
    const top = 'calc(' + pct(50 * (1 - h)) + ' - ' + Math.round(half * 1000) / 1000 + 'px)';
    clip.push('inset(' + top + ' ' + side + ')');
    inset.push(top + ' ' + side);
  }
  for (let i = 0; i <= LEVELS; i++) level.push(String(i / LEVELS));
  styles = { clip, inset, level };
  return styles;
}
