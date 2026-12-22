// The cockpit's GPU half, loaded by its host (gpu/scene-host.js) the first
// time cockpitOn goes on. Two parts:
//
//   the frame   one full-screen triangle whose fragment shader draws a thin
//               line along a chamfered rectangle (the visible field less
//               the inset, corners cut), anti-aliased, the same on all four
//               sides about the centre of the visible field.
//   the HUD     ui(): the readouts, and on a presenting screen the control
//               slots (hud.js), drawn into the app's UI list.
//
// Both fade with the switch (never a cut), and busy() says so while they
// fade, so a paused page keeps drawing until the fade is done and then
// rests. Which screen is presenting is core/presenting.js (the scene's
// context does not carry it, so hud.js presenterScreen asks there directly,
// as gpu/slides.js does; that file imports nothing): a presenting screen that
// is not a viewer's gets the control row.
//
// Allocation per frame: none.
import { followerPage } from '../../core/presenting.js';
import { newRect, visibleField, frameRect, chamferOf } from './layout.js';
import { drawHud, presenterScreen } from './hud.js';

const FADE_S = 0.5;          // the on and off fade's time constant
const LINE_CSS = 1;          // the frame line's weight, css px, as the chips' borders
const FRAME_RGB = [0.62, 0.70, 0.80];   // a cool grey-blue, near COLOR.inkDim
const FRAME_ALPHA = 0.6;     // at full brightness

const FRAME_WGSL = /* wgsl */`
struct FU { geo: vec4f, par: vec4f, col: vec4f };
@group(0) @binding(0) var<uniform> u: FU;

@vertex
fn vsFrame(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var pts = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(pts[vi], 0.0, 1.0);
}

// geo: the frame's centre and half extents (device px).
// par: the cut at each corner, the line's half width (device px).
// col: the colour and its strength, premultiplied below.
@fragment
fn fsFrame(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let q = abs(p.xy - u.geo.xy);
  let h = u.geo.zw;
  // Signed distance to a rectangle with its corners cut at 45 degrees:
  // exact on the sides and on the cuts, which is where the line is.
  let cut = (q.x + q.y - (h.x + h.y - u.par.x)) * 0.70710678;
  let d = max(max(q.x - h.x, q.y - h.y), cut);
  let hw = u.par.y;
  let cover = 1.0 - smoothstep(hw - 0.5, hw + 0.5, abs(d));
  let a = cover * u.col.a;
  return vec4f(u.col.rgb * a, a);
}
`;

export function create(ctx) {
  const { device, format, S, clock } = ctx;
  const mod = device.createShaderModule({ label: 'cockpit.wgsl', code: FRAME_WGSL });
  const bgl = device.createBindGroupLayout({
    label: 'cockpit.bgl',
    entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }]
  });
  const pipe = device.createRenderPipeline({
    label: 'cockpit.frame',
    layout: device.createPipelineLayout({ label: 'cockpit.layout', bindGroupLayouts: [bgl] }),
    vertex: { module: mod, entryPoint: 'vsFrame' },
    fragment: {
      module: mod, entryPoint: 'fsFrame',
      targets: [{ format, blend: {
        color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' }
      } }]
    },
    primitive: { topology: 'triangle-list' }
  });
  const uniBuf = device.createBuffer({ label: 'cockpit.uniforms', size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bind = device.createBindGroup({ label: 'cockpit.bind', layout: bgl, entries: [{ binding: 0, resource: { buffer: uniBuf } }] });
  const uni = new Float32Array(12);

  const field = newRect(), frame = newRect();
  // what each readout is handed: the room's clock, and the people aboard
  const rctx = { now: clock.now, aboard: 0 };
  const room = ctx.room;
  const countAboard = () => { if (room) { try { rctx.aboard = room.members().length; } catch (e) { rctx.aboard = 0; } } };
  countAboard();

  let pw = 1, ph = 1, dpr = 1;
  let fade = 0, target = 0;

  return {
    resize(w, h, d) { pw = w; ph = h; dpr = d; },

    update(t, dt) {
      target = S.cockpitOn ? 1 : 0;
      fade += (target - fade) * (1 - Math.exp(-dt / FADE_S));
      if (Math.abs(target - fade) < 0.002) fade = target;
      if (fade <= 0) return;
      // A switch turned on some way other than its row (a preset, a step)
      // has no stamp: the broadcasting screen stamps it, once. A viewer
      // waits for the broadcaster's, which arrives with the state.
      if (S.cockpitOn && !(S.cockpitOnAt > 0) && !followerPage()) { S.cockpitOnAt = clock.now(); ctx.save(); }
      visibleField(S.W || pw / dpr, S.H || ph / dpr, S.edgeInset || 0, field);
      frameRect(field, S.cockpitInset, frame);
      uni[0] = frame.cx * dpr; uni[1] = frame.cy * dpr;
      uni[2] = frame.w * 0.5 * dpr; uni[3] = frame.h * 0.5 * dpr;
      uni[4] = chamferOf(frame) * dpr;
      uni[5] = Math.max(0.5, LINE_CSS * dpr * 0.5);
      uni[8] = FRAME_RGB[0]; uni[9] = FRAME_RGB[1]; uni[10] = FRAME_RGB[2];
      uni[11] = FRAME_ALPHA * S.cockpitFrame * fade;
      device.queue.writeBuffer(uniBuf, 0, uni);
    },

    draw(pass) {
      if (fade <= 0 || S.cockpitFrame <= 0) return;
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bind);
      pass.draw(3);
    },

    // The room's members changed: recount (an event, never per frame).
    join() { countAboard(); },
    leave() { countAboard(); },

    ui(ui) {
      if (fade <= 0) return;
      drawHud(ui, frame, S.cockpitHud * fade, presenterScreen(S), rctx, S);
    },

    busy() { return fade !== target; },

    destroy() { uniBuf.destroy(); }
  };
}
