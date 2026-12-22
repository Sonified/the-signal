// The engine's side of a registered scene (core/scenes.js): one host per
// scene on this page, made by main.js at boot and handed to the engine as a
// layer (gpu/engine.js registerLayer) in the scene's slot.
//
// The host is what makes a scene cost nothing until it is wanted. At boot it
// builds no pipeline and fetches nothing: its update only watches the
// scene's switch (S[<id>On]), and the first frame that finds it on asks the
// scene's loader for its GPU half (scenes/<name>/gpu.js, its import stamped
// with the build, so a viewer holding an old cache still gets the file that
// matches its page), then calls create(ctx) once. From there every call
// the engine makes (resize, update, encode, draw, busy, doze) and the
// frame's UI build (ui) is passed on to what create returned.
//
// A scene's mistake must not end a talk. Every call into it is guarded: the
// first throw is reported once, and the scene is set aside for the rest of
// the page's life, drawing nothing, while everything else carries on.
//
// The context create(ctx) is handed:
//   id, device, format, platform, text   the engine's own, as the old layers take them
//   S, save                               the state its rows write, and the store's save
//   clock.now()                           the room's ms (core/scenes.js sceneCtx)
//   audio                                 { context(), out() } on the page's thread, else null
//   room                                  its room bus handle (core/room-bus.js), when it declares room
//   wake()                                asks the resting loop for a frame
//   acted()                               sends its live act now (core/acts.js), when it declares act
//   target({ depth, scale })              an offscreen picture of its own, sized with the screen
//
// target() is for anything 3D (made in gpu/scene-target.js, which the
// playground's host shares). The engine's passes have one colour target
// and no depth buffer (gpu/engine.js), so a 3D scene draws into its own
// texture with its own depth, in encode(), and then lays that picture into
// the engine's pass in draw() with one call:
//   const tgt = ctx.target({ depth: true });               // once, in create
//   encode(enc) { const p = tgt.pass(enc); ...; p.end(); } // clears to clear black, depth 1
//   draw(pass)  { tgt.composite(pass, opacity); }          // premultiplied over the scene
// Pipelines drawing into it use tgt.format and tgt.depthFormat. Its
// contents are premultiplied alpha. One composite per target per frame
// (its opacity is one uniform). Nothing here allocates per frame.
import { busOpen } from '../core/room-bus.js';
import { sceneCtx, setSceneHooks } from '../core/scenes.js';
import { defineAct, actChanged } from '../core/acts.js';
import { makeTarget } from './scene-target.js';

// A scene's rows and GPU half ask for their act's send with acted().
setSceneHooks({ acted: actChanged });

// base: { device, format, platform, text, S, audio, wake, build }, from main.js.
export function createSceneHost(scene, base) {
  const id = scene.id;
  const S = base.S;
  let inst = null;
  // 0 not asked for, 1 loading, 2 running, 3 set aside (failed)
  let stage = 0;
  let pw = 0, ph = 0, dpr = 1, dozing = false;
  const targets = [];

  function fail(where, e) {
    if (stage === 3) return;
    stage = 3;
    console.error('[scenes] ' + id + ' ' + where + ' failed; the scene is set aside for this page', e);
  }

  // Its room (core/room-bus.js), opened at boot so nobody's presence is
  // missed while its GPU half is still loading. The scene's own room
  // handlers (in its def.js) hear everything first, and the running
  // instance's take, join and leave, when it has them, after.
  let room = null;
  if (scene.room) {
    const r = scene.room;
    const pass = (name, a, b) => {
      try { if (typeof r[name] === 'function') r[name](a, b); } catch (e) { console.error('[scenes] ' + id + ' room.' + name, e); }
      if (stage === 2 && inst && typeof inst[name] === 'function') {
        try { inst[name](a, b); } catch (e) { fail(name, e); }
      }
    };
    try {
      room = busOpen(id, {
        types: Array.isArray(r.types) ? r.types : [], presence: Array.isArray(r.presence) ? r.presence : [],
        take: (m, from) => pass('take', m, from), join: m => pass('join', m), leave: m => pass('leave', m)
      });
    } catch (e) { console.error('[scenes] ' + id + ': its room could not open', e); room = null; }
  }

  // Its live act (core/acts.js), registered under its id at boot, before
  // the GPU half is ever asked for: a viewer takes the room's act from the
  // first state it receives, the scene's switch on or not. Its own
  // functions run guarded by the registry, so a throw costs that act alone.
  if (scene.act) {
    const a = scene.act;
    defineAct({
      key: id,
      wire: () => a.of(S),
      take: x => a.take(S, x),
      release: () => (a.release ? a.release(S) : a.take(S, undefined))
    });
  }

  const ctx = Object.freeze({
    id, device: base.device, format: base.format, platform: base.platform, text: base.text,
    S, save: sceneCtx.save, acted: sceneCtx.acted, clock: Object.freeze({ now: sceneCtx.now }),
    audio: base.audio || null, room, wake: base.wake,
    target(opts) {
      const t = makeTarget(base.device, base.format, opts);
      targets.push(t);
      if (pw) t.resize(pw, ph);
      return t;
    }
  });

  function startLoad() {
    stage = 1;
    const q = '?v=' + encodeURIComponent(base.build || '0');
    let p;
    try { p = scene.load(q); } catch (e) { fail('load', e); return; }
    Promise.resolve(p).then(mod => {
      if (stage !== 1) return;
      if (!mod || typeof mod.create !== 'function') throw new Error('its gpu.js exports no create(ctx)');
      return Promise.resolve(mod.create(ctx)).then(made => {
        if (stage !== 1) return;
        if (!made || typeof made.update !== 'function' || typeof made.draw !== 'function') throw new Error('create(ctx) must return update and draw');
        inst = made;
        stage = 2;
        if (pw && inst.resize) inst.resize(pw, ph, dpr);
        if (dozing && inst.doze) inst.doze(true);
        if (base.wake) base.wake('scene ' + id + ' loaded');
      });
    }).catch(e => fail('load', e));
  }

  return {
    scene,
    resize(w, h, d) {
      pw = w; ph = h; dpr = d;
      for (let i = 0; i < targets.length; i++) targets[i].resize(w, h);
      if (stage === 2 && inst.resize) { try { inst.resize(w, h, d); } catch (e) { fail('resize', e); } }
    },
    update(t, dt, lum) {
      if (stage === 0) { if (S[scene.onKey] === true) startLoad(); return; }
      if (stage === 2) { try { inst.update(t, dt, lum); } catch (e) { fail('update', e); } }
    },
    encode(encoder) {
      if (stage === 2 && inst.encode) { try { inst.encode(encoder); } catch (e) { fail('encode', e); } }
    },
    draw(pass) {
      if (stage === 2) { try { inst.draw(pass); } catch (e) { fail('draw', e); } }
    },
    ui(ui, app) {
      if (stage === 2 && inst.ui) { try { inst.ui(ui, app); } catch (e) { fail('ui', e); } }
    },
    busy() {
      if (stage === 1) return true;
      if (stage !== 2 || !inst.busy) return false;
      try { return !!inst.busy(); } catch (e) { fail('busy', e); return false; }
    },
    doze(on) {
      dozing = !!on;
      if (stage === 2 && inst.doze) { try { inst.doze(dozing); } catch (e) { fail('doze', e); } }
    }
  };
}
