// The cockpit's HUD, drawn into the app's own UI list (the scene's ui
// hook, gpu/scene-host.js): the four readouts, and on a presenting screen
// the row of control slots. Pure drawing over a frame rectangle (layout.js),
// so a test can hand it a recording stand-in for `ui`.
//
// Why the ui hook and not ctx.text: ctx.text is the very same text renderer
// (main.js hands one to both), but it draws nothing on its own. It needs a
// draw list, and the only one a scene is given is ui.dl, the list the
// chrome and the drawer are drawn into. That list is steady ink that never
// strobes, with the app's own type scale, which is what a HUD wants.
//
// Type and line match the chrome: ui/theme.js TYPE, TRACK, W and COLOR,
// borders one css px as the chips' are. Allocation per frame: none; the
// colours are made once and only their alpha moves.
import { TYPE, TRACK, W, RADIUS, COLOR } from '../../ui/theme.js';
import { presenting, followerPage } from '../../core/presenting.js';
import { READOUTS } from './readouts.js';
import { CONTROL_SLOTS } from './controls.js';
import { anchorOf, lineYs, slotX, slotWidth, rowTop, SLOT_H } from './layout.js';

const anchor = { x: 0, y: 0, align: 0 };
const ys = { label: 0, value: 0 };
const NONE = new Float32Array([0, 0, 0, 0]);
const slotLine = new Float32Array([COLOR.inkFaint[0], COLOR.inkFaint[1], COLOR.inkFaint[2], 0.5]);

// Which screen gets the control row: one that is presenting (the talk's
// laptop, or Presentation mode on) and is not a viewer's. A viewer's screen
// never presents (core/presenting.js), and is left out here too even if a
// followed state carried the mode.
export const presenterScreen = S => presenting(S) && !followerPage();

// frame: the frame's rectangle (layout.js frameRect). alpha: 0..1, the
// HUD's brightness times the scene's fade. presenter: true only on a
// presenting screen. rctx: { now(), aboard }, handed to every readout.
export function drawHud(ui, frame, alpha, presenter, rctx, S) {
  if (alpha <= 0.002) return;
  const dl = ui.dl, text = ui.text;
  for (let i = 0; i < READOUTS.length; i++) {
    const r = READOUTS[i];
    const v = r.value(S, rctx);
    if (!v) continue;                                   // blank: nothing at all
    anchorOf(r.edge, frame, anchor);
    lineYs(r.edge, anchor.y, ys);
    text.draw(dl, r.label, anchor.x, ys.label, TYPE.micro, W.regular, COLOR.inkFaint, anchor.align, TRACK.caps, alpha);
    text.draw(dl, v, anchor.x, ys.value, TYPE.sm, W.regular, COLOR.inkDim, anchor.align, TRACK.label, alpha);
  }
  if (!presenter) return;                               // viewers never see the row
  const n = CONTROL_SLOTS.length;
  const w = slotWidth(n, frame), y = rowTop(frame);
  slotLine[3] = 0.5 * alpha;
  for (let i = 0; i < n; i++) {
    const x = slotX(i, n, frame);
    dl.rect(x, y, w, SLOT_H, RADIUS.sm, NONE, 1, slotLine, 0, 0);
    text.draw(dl, CONTROL_SLOTS[i].label, x + w * 0.5, y + SLOT_H * 0.5 + 3, TYPE.micro, W.regular, COLOR.inkFaint, 1, TRACK.caps, alpha);
  }
}
