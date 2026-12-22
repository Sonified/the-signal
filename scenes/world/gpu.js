// The World scene's GPU half: a thin host for its parts. Loaded by
// gpu/scene-host.js the first time worldOn goes on.
//
// Each frame it works out the camera (flight.js, from scene state and the
// room clock), fills the shared view uniform (frame.js), and hands the
// frame to each part in turn. The drawing parts draw into the scene's own
// target with depth (ctx.target({ depth: true })), which is then laid over
// the engine's pass in one composite at the scene's fade.
//
// THE PARTS, in drawing order, each its own file with one interface:
//   make(ctx, shared) -> (a promise of) { update(t, dt, fade), encode?(pass),
//                                         ui?(ui), busy?(), destroy?() }
//   solar   worldSolar    the Sun, the Moon and the planets, far behind
//   globe   worldGlobe    the Earth
//   detail  worldDetail   close-up patches near a place
//   marker  worldMarker   the epicenter rings
//   mms     worldMms      the four MMS spacecraft and their tetrahedron
//   screen  worldScreen   the anchor the slide video grows from
//   sound   (always)      the clip a hand pressed play on, through ctx.audio
// Each is imported on its own (with this file's build stamp), so a syntax
// error in one costs that one. Each part's switch fades it in and out (its
// fade, 0..1, handed to update). A part that throws, in loading, making or
// any call, is set aside for the page with one console line, and the
// others draw on. The camera (flight.js) is guarded the same way: should it
// throw, the camera sits at the place, with no flight.
//
// shared, handed to every part:
//   tgt, frameBuf, frame   the target, the view's uniform and its JS numbers
//   cam                    this frame's camera (flight.js newCamera)
//   now                    this frame's room clock, ms
//   earthVis               0..1: how far the Earth is big enough on screen
//                          for the globe; below that solar.js draws it as a
//                          point, so the two hand over with no pop
//   isPhone                a phone (for sizes that default low)
//   asset(path)            the URL of assets/world/<path>
//   wake(why)              asks a resting loop for a frame (a file arrived)
//
// THE HAND (hand.js), taken here in the ui hook (scenes/README.md, Input):
// the visible field is claimed while the scene is on; a drag turns the view
// round the place, a two-finger slide or a pinch (the wheel) zooms. Both
// write the hand offsets into scene state, saved at most every SAVE_MS and
// once more on letting go. While a flight is in the air they are ignored, so
// nothing by hand moves a flight or where or when it lands; the press is
// still claimed, so it does nothing else either.
//
// Allocation per frame: none.
import { worldCamera, flightMoving, newCamera, placeCamera, migrateFlyMin } from './flight.js';
import { nudgeHand, mmsNearKm } from './hand.js';
import { placeOf } from './places.js';
import { makeFrame, fillFrame, FRAME_BYTES } from './frame.js';

const FADE_S = 0.5;
const SAVE_MS = 100;
const PARTS = [
  { name: 'solar', key: 'worldSolar' },
  { name: 'globe', key: 'worldGlobe' },
  { name: 'detail', key: 'worldDetail' },
  { name: 'marker', key: 'worldMarker' },
  { name: 'mms', key: 'worldMms' },
  { name: 'screen', key: 'worldScreen' },
  { name: 'sound', key: null }
];
// The Earth's radius on screen, device px, over which the solar point
// hands over to the globe.
export const EARTH_PX_POINT = 2, EARTH_PX_GLOBE = 5;
export const earthVisOf = px => {
  const x = (px - EARTH_PX_POINT) / (EARTH_PX_GLOBE - EARTH_PX_POINT);
  const a = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return a * a * (3 - 2 * a);
};

const easeTo = (v, to, dt) => {
  const n = v + (to - v) * (1 - Math.exp(-dt / FADE_S));
  return Math.abs(to - n) < 0.002 ? to : n;
};

export function create(ctx) {
  const { device, S, clock } = ctx;
  const stamp = new URL(import.meta.url).search;
  // a slider saved when it was in minutes, read once into seconds
  if (migrateFlyMin(S)) ctx.save();
  const tgt = ctx.target({ depth: true });
  const frameBuf = device.createBuffer({ label: 'world.frame', size: FRAME_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const frame = makeFrame();
  const cam = newCamera();
  const ua = typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '';
  const shared = {
    tgt, frameBuf, frame, cam, now: 0, anchor: null, earthVis: 1, sceneFade: 0,
    isPhone: /iPhone|iPad|iPod|Android/i.test(ua),
    asset: p => new URL('../../assets/world/' + p, import.meta.url).href,
    wake: why => { if (ctx.wake) ctx.wake(why); }
  };
  const parts = PARTS.map(d => ({ name: d.name, key: d.key, inst: null, fade: 0, dead: false }));
  let destroyed = false;

  function setAside(p, where, e) {
    if (p.dead) return;
    p.dead = true;
    console.error('[world] ' + p.name + ' ' + where + ' failed; that part is set aside for this page, the rest draw on', e);
    const inst = p.inst;
    p.inst = null;
    if (inst && inst.destroy) { try { inst.destroy(); } catch (x) {} }
  }
  // Each part loads on its own and joins when it is ready.
  for (const p of parts) {
    import('./' + p.name + '.js' + stamp)
      .then(m => {
        if (!m || typeof m.make !== 'function') throw new Error('exports no make(ctx, shared)');
        return m.make(ctx, shared);
      })
      .then(inst => {
        if (!inst || typeof inst.update !== 'function') throw new Error('make returned no update');
        if (destroyed || p.dead) { if (inst.destroy) inst.destroy(); return; }
        p.inst = inst;
        shared.wake('world ' + p.name + ' ready');
      })
      .catch(e => setAside(p, 'load', e));
  }

  let pw = 1, ph = 1, dpr = 1, sized = false;
  // the hand: the field's claim id (made on the first ui frame), the drag's
  // last pointer, and when the offsets were last saved
  let handDead = false, fieldId = -1, dragging = false, lastX = 0, lastY = 0, lastSave = 0, unsaved = false;
  const framed = newCamera();
  function hand(ui) {
    if (fieldId === -1) fieldId = ui.id('world.field');
    const inset = S.edgeInset || 0;
    ui.interact(fieldId, inset, 0, ui.width - inset, ui.height, false);
    const pressed = ui.pressed, hover = ui.hover, released = ui.released;
    const now = clock.now();
    const free = !flightMoving(S, now);
    let dx = 0, dy = 0;
    if (pressed) {
      if (dragging) { dx = ui.pointerX - lastX; dy = ui.pointerY - lastY; }
      dragging = true; lastX = ui.pointerX; lastY = ui.pointerY;
    } else dragging = false;
    const wheel = hover || pressed ? (ui.wheelDY || 0) : 0;
    if (free && (dx || dy || wheel)) {
      const place = placeOf(S.worldPlace);
      placeCamera(place, framed, S.worldDateMs);
      nudgeHand(S, place, framed, S.worldDateMs, dx, dy, wheel, ui.wheelCtrl === true, mmsNearKm(S));
      unsaved = true;
    }
    if (unsaved && (released || ui.t - lastSave >= SAVE_MS)) { ctx.save(); lastSave = ui.t; unsaved = false; }
  }
  let fade = 0, target = 0, flightDead = false;

  function camera(now) {
    if (!flightDead) {
      try { worldCamera(S, now, cam); return; } catch (e) {
        flightDead = true;
        console.error('[world] flight failed; the camera sits at the place, with no flight, for this page', e);
      }
    }
    placeCamera(placeOf(S.worldPlace), cam);
  }

  return {
    resize(w, h, d) {
      pw = w; ph = h; dpr = d || 1;
      if (!sized) { sized = true; if (Math.min(w, h) / dpr < 600) shared.isPhone = true; }
    },

    update(t, dt, lum) {
      target = S.worldOn ? 1 : 0;
      const was = fade;
      fade = easeTo(fade, target, dt);
      shared.sceneFade = fade;
      if (fade <= 0) {
        // just faded out: one last call with nothing showing, so a part
        // that holds something running (a sound) lets it go
        if (was > 0) for (let i = 0; i < parts.length; i++) {
          const p = parts[i];
          if (p.inst) { try { p.inst.update(t, dt, 0); } catch (e) { setAside(p, 'update', e); } }
        }
        return;
      }
      const now = clock.now();
      shared.now = now;
      camera(now);
      const cssW = S.W || pw / dpr, cssH = S.H || ph / dpr;
      const inset = S.edgeInset || 0;
      const visW = Math.max(1, cssW - inset);
      fillFrame(frame, cam, pw, ph, dpr, inset, visW, cssH, S.worldLight === 'sun', now, S.worldDateMs);
      shared.earthVis = earthVisOf(frame.earthPx);
      device.queue.writeBuffer(frameBuf, 0, frame.data);
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        p.fade = easeTo(p.fade, p.key === null || S[p.key] === true ? 1 : 0, dt);
        if (!p.inst) continue;
        try { p.inst.update(t, dt, p.fade); } catch (e) { setAside(p, 'update', e); }
      }
    },

    encode(encoder) {
      if (fade <= 0) return;
      const pass = tgt.pass(encoder);
      try {
        for (let i = 0; i < parts.length; i++) {
          const p = parts[i];
          if (!p.inst || !p.inst.encode) continue;
          try { p.inst.encode(pass); } catch (e) { setAside(p, 'encode', e); }
        }
      } finally { pass.end(); }
    },

    draw(pass) {
      if (fade > 0) tgt.composite(pass, fade);
    },

    // words on screen (the MMS spread notice), in the app's own UI list
    ui(ui, app) {
      if (fade <= 0 || !ui) return;
      if (S.worldOn === true && !handDead) {
        try { hand(ui); } catch (e) { handDead = true; console.error('[world] hand view failed; it is set aside for this page, the rest draws on', e); }
      }
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (!p.inst || !p.inst.ui) continue;
        try { p.inst.ui(ui, fade); } catch (e) { setAside(p, 'ui', e); }
      }
    },

    busy() {
      if (fade !== target) return true;
      if (fade <= 0) return false;
      const now = clock.now();
      if (!flightDead && flightMoving(S, now)) return true;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (p.fade !== (p.key === null || S[p.key] === true ? 1 : 0)) return true;
        if (!p.inst || !p.inst.busy) continue;
        try { if (p.inst.busy()) return true; } catch (e) { setAside(p, 'busy', e); }
      }
      return false;
    },

    destroy() {
      destroyed = true;
      for (const p of parts) if (p.inst && p.inst.destroy) { try { p.inst.destroy(); } catch (e) {} }
      frameBuf.destroy();
    }
  };
}
