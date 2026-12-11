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
// target() is for anything 3D. The engine's passes have one colour target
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

// A scene's rows and GPU half ask for their act's send with acted().
setSceneHooks({ acted: actChanged });

const DEPTH_FORMAT = 'depth24plus';

const COMPOSITE_WGSL = /* wgsl */`
struct CU { opacity: vec4f };
@group(0) @binding(0) var pic: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var<uniform> u: CU;

struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex
fn vsComp(@builtin(vertex_index) vi: u32) -> VO {
  var pts = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  let p = pts[vi];
  var o: VO;
  o.pos = vec4f(p, 0.0, 1.0);
  o.uv = vec2f((p.x + 1.0) * 0.5, (1.0 - p.y) * 0.5);
  return o;
}

@fragment
fn fsComp(i: VO) -> @location(0) vec4f {
  return textureSample(pic, smp, i.uv) * u.opacity.x;
}
`;

// The composite pipeline, one per device, made the first time any scene
// asks for a target.
const compByDevice = new WeakMap();
function compositeFor(device, format) {
  let c = compByDevice.get(device);
  if (c) return c;
  const mod = device.createShaderModule({ label: 'scene-composite.wgsl', code: COMPOSITE_WGSL });
  const bgl = device.createBindGroupLayout({
    label: 'scene-composite.bgl',
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }
    ]
  });
  const pipe = device.createRenderPipeline({
    label: 'scene-composite',
    layout: device.createPipelineLayout({ label: 'scene-composite.layout', bindGroupLayouts: [bgl] }),
    vertex: { module: mod, entryPoint: 'vsComp' },
    fragment: {
      module: mod, entryPoint: 'fsComp',
      targets: [{ format, blend: {
        color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
      } }]
    },
    primitive: { topology: 'triangle-list' }
  });
  const sampler = device.createSampler({ label: 'scene-composite.sampler', magFilter: 'linear', minFilter: 'linear' });
  c = { pipe, bgl, sampler };
  compByDevice.set(device, c);
  return c;
}

function makeTarget(device, format, opts) {
  const o = opts || {};
  const scale = typeof o.scale === 'number' && o.scale > 0 && o.scale <= 1 ? o.scale : 1;
  const withDepth = o.depth === true;
  const comp = compositeFor(device, format);
  const uni = new Float32Array(4);
  const uniBuf = device.createBuffer({ label: 'scene-target.uniforms', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let lastOpacity = -1, bind = null;
  const colorAtt = { view: null, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' };
  const depthAtt = withDepth ? { view: null, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' } : undefined;
  const passDesc = { label: 'scene-target.pass', colorAttachments: [colorAtt], depthStencilAttachment: depthAtt };
  const t = {
    format, depthFormat: withDepth ? DEPTH_FORMAT : undefined,
    width: 0, height: 0, texture: null, view: null, depthTexture: null, depthView: null,
    // The host calls this on every resize of the screen.
    resize(pw, ph) {
      const w = Math.max(1, Math.round(pw * scale)), h = Math.max(1, Math.round(ph * scale));
      if (w === t.width && h === t.height && t.texture) return;
      if (t.texture) t.texture.destroy();
      if (t.depthTexture) t.depthTexture.destroy();
      t.width = w; t.height = h;
      t.texture = device.createTexture({ label: 'scene-target.color', size: { width: w, height: h }, format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      t.view = t.texture.createView();
      colorAtt.view = t.view;
      if (withDepth) {
        t.depthTexture = device.createTexture({ label: 'scene-target.depth', size: { width: w, height: h }, format: DEPTH_FORMAT,
          usage: GPUTextureUsage.RENDER_ATTACHMENT });
        t.depthView = t.depthTexture.createView();
        depthAtt.view = t.depthView;
      }
      bind = device.createBindGroup({ label: 'scene-target.bind', layout: comp.bgl, entries: [
        { binding: 0, resource: t.view }, { binding: 1, resource: comp.sampler }, { binding: 2, resource: { buffer: uniBuf } }
      ] });
    },
    // A render pass into this target, cleared (and its depth to 1). The
    // caller ends it.
    pass(encoder) { return encoder.beginRenderPass(passDesc); },
    // Lays the picture over the engine's pass, at this opacity (0..1).
    composite(pass, opacity) {
      if (!bind) return;
      const a = typeof opacity === 'number' ? (opacity < 0 ? 0 : opacity > 1 ? 1 : opacity) : 1;
      if (a <= 0) return;
      if (a !== lastOpacity) { lastOpacity = a; uni[0] = a; device.queue.writeBuffer(uniBuf, 0, uni); }
      pass.setPipeline(comp.pipe);
      pass.setBindGroup(0, bind);
      pass.draw(3);
    }
  };
  return t;
}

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
