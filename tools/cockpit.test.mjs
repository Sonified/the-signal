// The cockpit scene (scenes/cockpit/), checked without a browser:
//
//   - The frame's rectangle stays centred on the VISIBLE field (the screen
//     less the drawer's width) for several screen sizes and drawer widths,
//     and is inset the same on all four sides.
//   - The four readouts sit at the midpoints of the frame's edges, just
//     inside it, and a blank readout draws nothing (label included).
//   - A viewer's screen gets no control row; the presenter's gets one slot
//     per entry, evenly spaced and centred.
//   - The mission clock reads the same on two screens from the same stamp.
//
//   node --test tools/cockpit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { newRect, visibleField, frameRect, anchorOf, lineYs, slotX, slotWidth, missionMinutes, FRAME_PAD, SLOT_GAP } from '../scenes/cockpit/layout.js';
import { READOUTS } from '../scenes/cockpit/readouts.js';
import { CONTROL_SLOTS, MAX_SLOTS } from '../scenes/cockpit/controls.js';
import { drawHud, presenterScreen } from '../scenes/cockpit/hud.js';
import { setPage, PAGE_APP, PAGE_PRESENTATION, PAGE_FOLLOWER } from '../core/presenting.js';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, msg + ': ' + a + ' vs ' + b);

// a stand-in for the UI: records what is drawn
function fakeUi() {
  const rects = [], texts = [];
  return {
    rects, texts,
    dl: { rect: (x, y, w, h) => rects.push({ x, y, w, h }), pushAlpha() {}, popAlpha() {} },
    text: { draw: (dl, str, x, y, size, weight, color, align) => texts.push({ str, x, y, align }) }
  };
}
const SIZES = [[1920, 1080, 0], [1920, 1080, 340], [1280, 720, 300], [1024, 768, 0], [820, 1180, 260]];
const frameFor = (w, h, drawer, inset) => {
  const f = visibleField(w, h, drawer, newRect());
  return { field: f, frame: frameRect(f, inset, newRect()) };
};

test('the frame stays centred on the visible field, even on all four sides', () => {
  for (const [w, h, drawer] of SIZES) for (const inset of [4, 18, 40]) {
    const { field, frame } = frameFor(w, h, drawer, inset);
    near(field.cx, drawer + (w - drawer) / 2, 'field centre x');
    near(frame.cx, field.cx, w + 'x' + h + ' drawer ' + drawer + ' frame centre x');
    near(frame.cy, field.cy, 'frame centre y');
    near(frame.x0 - field.x0, inset, 'left inset');
    near(field.x1 - frame.x1, inset, 'right inset');
    near(frame.y0 - field.y0, inset, 'top inset');
    near(field.y1 - frame.y1, inset, 'bottom inset');
  }
});

test('the four readouts sit at the edge midpoints, just inside the frame', () => {
  assert.deepEqual(READOUTS.map(r => r.edge).sort(), ['bottom', 'left', 'right', 'top']);
  const a = { x: 0, y: 0, align: 0 };
  for (const [w, h, drawer] of SIZES) {
    const { frame } = frameFor(w, h, drawer, 18);
    anchorOf('top', frame, a);    near(a.x, frame.cx, 'top x'); near(a.y, frame.y0 + FRAME_PAD, 'top y');
    anchorOf('bottom', frame, a); near(a.x, frame.cx, 'bottom x'); near(a.y, frame.y1 - FRAME_PAD, 'bottom y');
    anchorOf('left', frame, a);   near(a.y, frame.cy, 'left y'); near(a.x, frame.x0 + FRAME_PAD, 'left x');
    anchorOf('right', frame, a);  near(a.y, frame.cy, 'right y'); near(a.x, frame.x1 - FRAME_PAD, 'right x');
  }
  const y = { label: 0, value: 0 };
  lineYs('left', 500, y);
  assert.ok(y.label < 500 && y.value > 500 - 2, 'a side readout straddles the edge midpoint');
});

const rctx = (now, aboard) => ({ now: () => now, aboard });
const stamp = 1_000_000;

test('a blank readout draws nothing, label included', () => {
  const { frame } = frameFor(1920, 1080, 0, 18);
  // no stamp, no room, no world scene: every readout is blank
  const ui = fakeUi();
  drawHud(ui, frame, 1, false, rctx(stamp, 0), { cockpitOnAt: 0 });
  assert.equal(ui.texts.length, 0);
  assert.equal(ui.rects.length, 0);
  // one value arrives: that readout draws its label and its value, no more
  const ui2 = fakeUi();
  drawHud(ui2, frame, 1, false, rctx(stamp, 3), { cockpitOnAt: 0 });
  assert.deepEqual(ui2.texts.map(t => t.str), ['ABOARD', '3']);
  // all three live ones, the spare still blank
  const ui3 = fakeUi();
  drawHud(ui3, frame, 1, false, rctx(stamp + 125000, 3), { cockpitOnAt: stamp, worldPlace: 'kilauea' });
  assert.deepEqual(ui3.texts.map(t => t.str), ['DESTINATION', 'KILAUEA', 'MISSION', 'T+2 min', 'ABOARD', '3']);
  // faded out: nothing
  const ui4 = fakeUi();
  drawHud(ui4, frame, 0, true, rctx(stamp, 3), { cockpitOnAt: stamp });
  assert.equal(ui4.texts.length + ui4.rects.length, 0);
});

test('a viewer screen gets no control row; the presenter gets an even one', () => {
  const { frame } = frameFor(1920, 1080, 340, 18);
  const S = { cockpitOnAt: stamp, presentationMode: true };
  // a viewer's page never presents, even if a followed state carried the mode
  setPage(PAGE_FOLLOWER);
  assert.equal(presenterScreen(S), false);
  const viewer = fakeUi();
  drawHud(viewer, frame, 1, presenterScreen(S), rctx(stamp, 5), S);
  assert.equal(viewer.rects.length, 0, 'no slots');
  assert.ok(viewer.texts.length > 0, 'the readouts are there');
  assert.ok(viewer.texts.every(t => !/^SLOT/.test(t.str)));
  // the talk's laptop, and the everyday page with Presentation mode on
  for (const page of [PAGE_PRESENTATION, PAGE_APP]) {
    setPage(page);
    assert.equal(presenterScreen(page === PAGE_APP ? S : { presentationMode: false }), true);
    const ui = fakeUi();
    drawHud(ui, frame, 1, true, rctx(stamp, 5), S);
    const n = CONTROL_SLOTS.length;
    assert.ok(n >= 1 && n <= MAX_SLOTS);
    assert.equal(ui.rects.length, n);
    const w = slotWidth(n, frame);
    for (let i = 0; i < n; i++) {
      near(ui.rects[i].x, slotX(i, n, frame), 'slot x');
      if (i) near(ui.rects[i].x - (ui.rects[i - 1].x + ui.rects[i - 1].w), SLOT_GAP, 'even gap');
    }
    near((ui.rects[0].x + ui.rects[n - 1].x + w) / 2, frame.cx, 'row centred on the frame');
  }
  // the everyday page without the mode does not present
  setPage(PAGE_APP);
  assert.equal(presenterScreen({ presentationMode: false }), false);
});

test('the mission clock reads the same on two screens from the same stamp', () => {
  // two screens: different local time bases would differ, but both read the room's clock
  assert.equal(missionMinutes(stamp, stamp + 125000), 2);
  assert.equal(missionMinutes(stamp, stamp + 59999), 0);
  assert.equal(missionMinutes(stamp, stamp - 5), 0, 'a clock a little behind the stamp reads 0');
  assert.equal(missionMinutes(0, stamp), -1, 'no stamp, no clock');
  const { frame } = frameFor(1920, 1080, 0, 18);
  const text = now => {
    const ui = fakeUi();
    drawHud(ui, frame, 1, false, rctx(now, 0), { cockpitOnAt: stamp });
    return ui.texts.map(t => t.str).join('|');
  };
  const a = text(stamp + 7 * 60000 + 100), b = text(stamp + 7 * 60000 + 59000);
  assert.equal(a, b);
  assert.ok(a.includes('T+7 min'));
});
