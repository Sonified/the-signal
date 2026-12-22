// The Toss scene's GPU half: a thin host for its parts. Loaded by
// gpu/scene-host.js the first time tossOn goes on.
//
// Each frame it works out the field (the centre of the visible picture, its
// unit, and this screen's turn so its own seat is at the bottom), steps the
// room (room.js: arrivals folded, spent balls let go, presence sent), and
// hands the frame to the drawing parts. The scene's ui hook feeds the swipe.
//
// THE PARTS, each guarded on its own: a throw in one sets that one aside for
// the page with one console line, and the others go on.
//   room    tossRoom    the room's balls and warmth; off: nothing sent or taken
//   swipe   tossSwipe   a flick throws (the ui hook)
//   balls   tossBalls   the balls and their trails
//   glow    tossGlow    the warmth round the Sun
// Every input's throw comes through throw.js throwRelease to the sink here,
// which keeps the room's rate (throw.js makeLimiter) and flies the ball.
//
// Allocation per frame: none.
import { setThrowSink, makeLimiter } from './throw.js';
import { createSwipe } from './swipe.js';
import { createRoom } from './room.js';
import { make as makeBalls } from './balls.js';
import { make as makeGlow } from './glow.js';

const FADE_S = 0.5;
const easeTo = (v, to, dt) => {
  const n = v + (to - v) * (1 - Math.exp(-dt / FADE_S));
  return Math.abs(to - n) < 0.002 ? to : n;
};

export function create(ctx) {
  const { S, clock } = ctx;
  const ua = typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '';
  const isPhone = /iPhone|iPad|iPod|Android/i.test(ua);
  const field = { cx: 0, cy: 0, unit: 1, rot: 0, cos: 1, sin: 0, dpr: 1, pw: 1, ph: 1, cssW: 1, cssH: 1 };
  const dead = { room: false, swipe: false, balls: false, glow: false };
  function setAside(name, where, e) {
    if (dead[name]) return;
    dead[name] = true;
    console.error('[toss] ' + name + ' ' + where + ' failed; that part is set aside for this page, the rest go on', e);
  }

  let room = null;
  try { room = createRoom({ bus: ctx.room }); room.seed(); } catch (e) { setAside('room', 'start', e); room = null; }
  let swipe = null;
  try { swipe = createSwipe(); } catch (e) { setAside('swipe', 'start', e); }
  const shared = { field, room, swipe, S, isPhone, holding: false };
  let balls = null, glow = null;
  if (room) {
    try { balls = makeBalls(ctx, shared); } catch (e) { setAside('balls', 'make', e); }
  }
  try { glow = makeGlow(ctx, shared); } catch (e) { setAside('glow', 'make', e); }

  // Every input's throws land here (throw.js throwRelease).
  const limiter = makeLimiter();
  function sink(ev) {
    if (!room || dead.room || S.tossOn !== true) return false;
    if (!limiter.take(ev.t)) return false;
    try {
      return !!room.throwOwn(ev, S.tossFallSec * 1000, ev.o[0] * field.cssW, ev.o[1] * field.cssH);
    } catch (e) { setAside('room', 'throw', e); return false; }
  }
  setThrowSink(sink, clock.now);

  let pw = 1, ph = 1, dpr = 1;
  let fade = 0, target = 0, fadeBalls = 0, fadeGlow = 0;
  let fieldId = 0;

  return {
    resize(w, h, d) { pw = w; ph = h; dpr = d; },

    update(t, dt) {
      target = S.tossOn === true ? 1 : 0;
      fade = easeTo(fade, target, dt);
      fadeBalls = easeTo(fadeBalls, S.tossBalls === true ? 1 : 0, dt);
      fadeGlow = easeTo(fadeGlow, S.tossGlow === true ? 1 : 0, dt);
      if (fade <= 0) { shared.holding = false; return; }
      const now = clock.now();
      // the visible field: the drawer covers its left side (S.edgeInset)
      const cssW = S.W || pw / dpr, cssH = S.H || ph / dpr;
      const inset = S.edgeInset || 0;
      const visW = Math.max(1, cssW - inset);
      field.cssW = cssW; field.cssH = cssH;
      field.cx = (inset + visW * 0.5) * dpr;
      field.cy = cssH * 0.5 * dpr;
      field.unit = Math.min(visW, cssH) * 0.5 * dpr;
      field.dpr = dpr; field.pw = pw; field.ph = ph;
      let W = 0, flare = 0;
      if (room && !dead.room) {
        try {
          room.setSending(S.tossRoom !== false);
          room.setClear(S.tossClearAt);
          // this screen's own seat at the bottom
          field.rot = Math.PI / 2 - room.seat();
          field.cos = Math.cos(field.rot); field.sin = Math.sin(field.rot);
          room.step(now);
          W = room.warmth(); flare = room.flare();
        } catch (e) { setAside('room', 'step', e); }
      }
      // the reading for anyone else (glow.js); not in state, so never saved
      S.tossWarmth = W;
      shared.holding = !!(swipe && !dead.swipe && swipe.held.on && S.tossSwipe === true);
      const size = typeof S.tossBallSize === 'number' ? S.tossBallSize : 0.035;
      const detail = S.tossDetail === 'high' || S.tossDetail === 'low' ? S.tossDetail : (isPhone ? 'low' : 'high');
      if (balls && !dead.balls) {
        try { balls.update(now, fade * fadeBalls, size, detail); } catch (e) { setAside('balls', 'update', e); }
      }
      if (glow && !dead.glow) {
        const gain = typeof S.tossGlowGain === 'number' ? S.tossGlowGain : 1;
        try { glow.update(W, flare, gain, fade * fadeGlow); } catch (e) { setAside('glow', 'update', e); }
      }
    },

    draw(pass) {
      if (fade <= 0) return;
      if (glow && !dead.glow) { try { glow.draw(pass); } catch (e) { setAside('glow', 'draw', e); } }
      if (balls && !dead.balls) { try { balls.draw(pass); } catch (e) { setAside('balls', 'draw', e); } }
    },

    // The swipe takes presses on the visible field, on every page, a
    // ?livestream viewer's included (scenes/README.md, Input). It runs after
    // the drawer and the chrome, so their controls still win their presses,
    // and before the field's brush, which then never sees a flick as a
    // stroke while the scene is on.
    ui(ui) {
      if (!swipe || dead.swipe) return;
      if (S.tossOn !== true || S.tossSwipe !== true || !room || dead.room) { if (swipe.held.on) swipe.drop(); return; }
      try {
        if (!fieldId) fieldId = ui.id('toss.swipe');
        const inset = S.edgeInset || 0;
        ui.interact(fieldId, inset, 0, ui.width - inset, ui.height, false);
        swipe.step(ui.pressed, ui.released, ui.pointerX, ui.pointerY, ui.t, ui.width, ui.height);
      } catch (e) { setAside('swipe', 'ui', e); }
    },

    // The room's messages, once this half is running (gpu/scene-host.js).
    take(msg, from) {
      if (!room || dead.room) return;
      try { room.take(msg, from); } catch (e) { setAside('room', 'take', e); }
    },

    busy() {
      if (fade !== target || fadeBalls !== (S.tossBalls === true ? 1 : 0) || fadeGlow !== (S.tossGlow === true ? 1 : 0)) return true;
      if (fade <= 0) return false;
      return !!((room && !dead.room && room.count() > 0) || shared.holding);
    },

    destroy() {
      setThrowSink(null);
      if (balls && balls.destroy) { try { balls.destroy(); } catch (e) {} }
      if (glow && glow.destroy) { try { glow.destroy(); } catch (e) {} }
    }
  };
}
