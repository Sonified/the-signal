// node tools/kaleido-continuity.test.mjs
// CPU regression: runs the actual pool and instance builder, with a fake GPU
// and synthetic atlas coverage. GPU/real-atlas proof is in kaleido-continuity.html.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { S } from '../js/state.js';
import { instrumentKaleido, liveSettings, seededRandom, orderFlips } from './kaleido-continuity-harness.mjs';

globalThis.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2 };
globalThis.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2, VERTEX: 4 };
globalThis.GPUTextureUsage = { RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2 };
const device = {
  createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}),
  createShaderModule: () => ({}), createRenderPipeline: () => ({}),
  createBuffer: () => ({}), createSampler: () => ({}), createBindGroup: () => ({}),
  createTexture: () => ({ createView: () => ({}), destroy() {} }),
  queue: { writeBuffer() {} }
};
const KALEIDO_URL = new URL('../gpu/kaleido.js', import.meta.url);
const source = await readFile(KALEIDO_URL, 'utf8');
// The harness strips gpu/kaleido.js's imports and runs its body as a
// function, so every name it imports is handed in here. Read from the
// source's own import lines, never a list kept by hand: a hand list went
// stale when the atlas layouts moved to gpu/atlas-bake.js (LAYOUT_HI), and
// the suite stopped running at all. The shader text goes in as it is; the
// fake device below never compiles it.
const bindings = new Map();
for (const m of source.matchAll(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)';$/gm)) {
  const mod = await import(new URL(m[2], KALEIDO_URL).href);
  for (const raw of m[1].split(',')) {
    const [name, as] = raw.trim().split(/\s+as\s+/);
    if (!name) continue;
    assert.ok(name in mod, 'gpu/kaleido.js imports ' + name + ' from ' + m[2] + ', which has no such export');
    bindings.set(as || name, mod[name]);
  }
}
assert.equal(bindings.get('S'), S, 'the layer reads the same S the test sets');
assert.equal((source.match(/^import\b/gm) || []).length,
  (source.match(/^import\s*\{[^}]*\}\s*from\s*'[^']+';$/gm) || []).length, 'every import of gpu/kaleido.js is read');
const nativeRandom = Math.random;
function run(reference) {
  Object.assign(S, liveSettings);
  Math.random = seededRandom();
  const body = instrumentKaleido(source, reference);
  // the instrumentation's anchors must still be in the source, or the
  // harness would quietly test something other than the live renderer
  assert.match(body, /identity\[i\] = \+\+serial/, 'the birth stamp hook');
  assert.match(body, /test: \{/, 'the test handle');
  assert.match(body, /\n\s*dgSlot\[n\] = i;/, 'the drawn-slot record');
  if (reference) assert.match(body, /b = depth\[i\];[\s\S]*depth\[order\[m\]\] > b/, 'the reference radius sort');
  const { createKaleido } = new Function(...bindings.keys(), body)(...bindings.values());
  const layer = createKaleido(device, 'rgba8unorm', null);
  layer.test.init(); layer.resize(S.W * 2, S.H * 2, 2);
  let previous = [], flips = 0, allFlips = 0, births = 0, retires = 0;
  const seen = new Set();
  let previousLive;
  // Three minutes at the actual live speed includes several complete flights.
  for (let frame = 0; frame < 10800; frame++) {
    layer.update(frame * 1000 / 60, 1 / 60, 1);
    const snapshot = layer.test.snapshot();
    const rows = snapshot.instances;
    flips += orderFlips(previous, rows).length;
    const rank = new Map(previous.map((p, n) => [p.id, n]));
    let maxRank = -1;
    for (const row of rows) {
      if (!seen.has(row.id)) { seen.add(row.id); births++; }
      if (rank.has(row.id)) {
        if (rank.get(row.id) < maxRank) allFlips++;
        maxRank = Math.max(maxRank, rank.get(row.id));
      }
      assert.ok(row.values.every(Number.isFinite));
      assert.ok(row.values[3] >= 0 && row.values[3] <= 1);
    }
    if (previousLive !== undefined) retires += Math.max(0, previousLive - snapshot.live);
    previousLive = snapshot.live;
    previous = rows;
  }
  return { overlappingOpaqueFlips: flips, orderInversions: allFlips, distinctDrawnLives: births, retirementFramesCounted: retires };
}
try {
  const reference = run(true), fixed = run(false);
  assert.ok(reference.overlappingOpaqueFlips > 0, 'Reference must reproduce opaque overlap swaps');
  assert.equal(fixed.orderInversions, 0, 'Continuing pieces must preserve relative paint order');
  assert.equal(fixed.overlappingOpaqueFlips, 0);
  assert.ok(fixed.distinctDrawnLives > 20, 'Exercise births and reused pool slots');
  assert.ok(fixed.retirementFramesCounted > 0, 'Exercise retirement');
  console.log(JSON.stringify({ simulatedSeconds: 180, reference, fixed }, null, 2));
} finally { Math.random = nativeRandom; }
