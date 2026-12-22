// The playground's stand-in for the app's UI toolkit (ui/imgui.js), as far
// as a scene's ui(ui) hook needs it to take presses on the picture: ids,
// interact() with hover, pressed, clicked and released, the pointer in css
// px, the frame's time and the screen's size. ui.dl and ui.text are the
// app's own draw list and text renderer, which the harness sets (null
// where no glyphs can be rasterised; a scene's ui hook that throws is then
// set aside alone, and the scene draws on).
//
// One widget holds the press at a time, as in the toolkit: the first
// interact() under the pointer when it goes down takes it, and keeps it
// until the pointer comes up. No DOM is touched until attach(el).

export function createPointerUI() {
  let downEv = false, upEv = false, downTaken = false, activeSeen = false;
  const hash = s => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  };
  const ui = {
    dl: null, text: null,
    t: 0, dt: 0, width: 0, height: 0, frame: 0,
    pointerX: -1, pointerY: -1, pointerType: 'mouse',
    hover: false, pressed: false, clicked: false, released: false, dbl: false,
    hotId: -1, activeId: -1, focusId: -1, focusVisible: false,
    wheelDY: 0, wheelAlt: false, dragHold: 1, slopPending: false, keyCount: 0,
    id: name => hash(String(name)),
    idx: (name, salt) => (hash(String(name)) ^ Math.imul((salt | 0) + 1, 2654435761)) >>> 0,
    interact(id, x, y, w, h, disabled) {
      ui.hover = false; ui.pressed = false; ui.clicked = false; ui.released = false; ui.dbl = false;
      ui.dragHold = 1;
      if (disabled) return false;
      if (ui.activeId === id) activeSeen = true;
      const inRect = ui.pointerX >= x && ui.pointerX < x + w && ui.pointerY >= y && ui.pointerY < y + h;
      const hover = inRect && (ui.activeId === -1 || ui.activeId === id);
      if (hover) ui.hotId = id;
      ui.hover = hover;
      if (hover && downEv && !downTaken && ui.activeId === -1) {
        ui.activeId = id; downTaken = true; activeSeen = true; ui.focusId = id;
      }
      const active = ui.activeId === id;
      ui.pressed = active;
      if (active && upEv) { ui.released = true; ui.clicked = hover; }
      return ui.clicked;
    },
    setCursorHint() {},
    spring: (id, target) => target,
    upper: s => String(s).toUpperCase(),

    // the harness, once a frame, around the scenes' ui hooks
    begin(t, dt, w, h) { ui.t = t; ui.dt = dt; ui.width = w; ui.height = h; ui.hotId = -1; activeSeen = false; ui.frame++; },
    end() {
      if (upEv || (ui.activeId !== -1 && !activeSeen)) ui.activeId = -1;
      downEv = false; upEv = false; downTaken = false; ui.wheelDY = 0;
    },

    // Listens on an element (the canvas) for the pointer, in css px from
    // its top left corner.
    attach(el) {
      const at = e => { const r = el.getBoundingClientRect(); ui.pointerX = e.clientX - r.left; ui.pointerY = e.clientY - r.top; ui.pointerType = e.pointerType || 'mouse'; };
      el.addEventListener('pointerdown', e => {
        at(e); downEv = true;
        try { el.setPointerCapture(e.pointerId); } catch (x) {}
      });
      el.addEventListener('pointermove', at);
      el.addEventListener('pointerup', e => { at(e); upEv = true; });
      el.addEventListener('pointercancel', e => { at(e); upEv = true; });
      el.addEventListener('pointerleave', e => { if (ui.activeId === -1) { ui.pointerX = -1; ui.pointerY = -1; } });
      el.addEventListener('wheel', e => { ui.wheelDY += e.deltaY; ui.wheelAlt = e.altKey; }, { passive: true });
    }
  };
  return ui;
}
