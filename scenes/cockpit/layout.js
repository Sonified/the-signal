// The cockpit's geometry and clock, pure: numbers in, numbers out, nothing
// drawn and nothing imported, so a test can check where everything sits
// without a browser, and the GPU half and the HUD read one source.
//
// Every length is a css px. The rule the whole scene keeps is the app's
// radial symmetry: everything is placed from the centre of the VISIBLE
// field, and S.edgeInset (the drawer's width, on the left) is not part of
// it. The frame, the readouts and the control row are all measured from
// that one rectangle, inset the same on all four sides.
//
// Allocation per frame: none. Every function writes into an out object the
// caller made once.

export const FRAME_PAD = 14;       // the readouts sit this far inside the frame line
export const CHAMFER = 14;         // how far a corner is cut, along each side
export const SLOT_H = 22;          // a control slot's height
export const SLOT_W = 84;          // its widest
export const SLOT_GAP = 10;        // between two slots
export const ROW_GAP = 12;         // from the top readout's value line to the slot row
// Where a readout's two lines sit, from the anchor (see lineYs).
const BLOCK_H = 28;                // the label line and the value line, together
const LINE_GAP = 15;               // label baseline to value baseline

export const EDGES = ['top', 'right', 'bottom', 'left'];

export const newRect = () => ({ x0: 0, y0: 0, x1: 0, y1: 0, cx: 0, cy: 0, w: 0, h: 0 });
function setRect(o, x0, y0, x1, y1) {
  o.x0 = x0; o.y0 = y0; o.x1 = x1; o.y1 = y1;
  o.w = x1 - x0; o.h = y1 - y0;
  o.cx = x0 + o.w * 0.5; o.cy = y0 + o.h * 0.5;
  return o;
}

// The visible field: the screen less the drawer's width on the left.
export function visibleField(cssW, cssH, edgeInset, out) {
  const w = Math.max(1, cssW), h = Math.max(1, cssH);
  const x0 = Math.min(Math.max(0, edgeInset || 0), w - 1);
  return setRect(out, x0, 0, w, h);
}

// The frame's line: the visible field, inset the same on every side. The
// inset is held to a quarter of the shorter side, so a small window still
// has a frame.
export function frameRect(field, inset, out) {
  const m = Math.max(0, Math.min(inset, Math.min(field.w, field.h) * 0.25));
  return setRect(out, field.x0 + m, field.y0 + m, field.x1 - m, field.y1 - m);
}

// The cut at each corner, held to a third of the shorter side.
export const chamferOf = fr => Math.min(CHAMFER, Math.min(fr.w, fr.h) * 0.33);

// A readout's anchor on the frame, just inside it: the middle of its edge.
// out.x, out.y and out.align (0 left, 1 centre, 2 right, as the text
// renderer's draw takes it): the top and bottom readouts are centred on
// the frame's horizontal middle, the left one starts at the frame's left
// and the right one ends at its right, so the four mirror each other.
export function anchorOf(edge, fr, out) {
  if (edge === 'top') { out.x = fr.cx; out.y = fr.y0 + FRAME_PAD; out.align = 1; }
  else if (edge === 'bottom') { out.x = fr.cx; out.y = fr.y1 - FRAME_PAD; out.align = 1; }
  else if (edge === 'left') { out.x = fr.x0 + FRAME_PAD; out.y = fr.cy; out.align = 0; }
  else { out.x = fr.x1 - FRAME_PAD; out.y = fr.cy; out.align = 2; }
  return out;
}

// Baselines of a readout's two lines. The label is the line nearest the
// frame on the top and the bottom edge (so those two mirror); the left and
// right readouts are centred on the frame's vertical middle.
export function lineYs(edge, anchorY, out) {
  if (edge === 'top') { out.label = anchorY + 9; out.value = out.label + LINE_GAP; }
  else if (edge === 'bottom') { out.label = anchorY - 2; out.value = out.label - LINE_GAP; }
  else { out.label = anchorY - BLOCK_H * 0.5 + 9; out.value = out.label + LINE_GAP; }
  return out;
}

// The presenter's control row: n slots, evenly spaced, the row centred on
// the frame, below the top readout. A slot is SLOT_W wide, narrower when
// the field is too narrow to hold them all.
export function slotWidth(n, fr) {
  if (n < 1) return SLOT_W;
  const room = fr.w - 2 * FRAME_PAD - (n - 1) * SLOT_GAP;
  return Math.max(8, Math.min(SLOT_W, room / n));
}
export function rowTop(fr) { return fr.y0 + FRAME_PAD + BLOCK_H + ROW_GAP; }
// Slot i's left edge; its width is slotWidth(n, fr).
export function slotX(i, n, fr) {
  const w = slotWidth(n, fr);
  const total = n * w + (n - 1) * SLOT_GAP;
  return fr.cx - total * 0.5 + i * (w + SLOT_GAP);
}

// The mission clock: whole minutes since the stamp (the scene's switch
// going on, on the room's clock), or -1 when there is no stamp. A pure
// function of the stamp and the clock, so every screen of a room reads the
// same, and a late joiner lands where the rest are.
export const MIN_MS = 60000;
export function missionMinutes(stamp, now) {
  if (!(stamp > 0)) return -1;
  const d = now - stamp;
  return d > 0 ? Math.floor(d / MIN_MS) : 0;
}
