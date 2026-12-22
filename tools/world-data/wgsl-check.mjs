// Compiles every World scene shader as the scene assembles it (each part's
// exported WGSL list: the shared frame.js prefix plus the part's own), with
// Deno's WebGPU (naga). tools/scene-wgsl-check.mjs reads each template
// literal on its own and so cannot see that prefix. A pass here is not a
// guarantee in Chrome (Tint); a failure is a real error.
//   deno run --allow-read --unstable-webgpu tools/world-data/wgsl-check.mjs
const PARTS = ['globe', 'detail', 'marker', 'solar', 'mms', 'gpu-util'];
const device = await (await navigator.gpu.requestAdapter()).requestDevice();
let bad = 0, n = 0;
for (const part of PARTS) {
  const mod = await import(new URL('../../scenes/world/' + part + '.js', import.meta.url).href);
  for (let i = 0; i < mod.WGSL.length; i++) {
    n++;
    device.pushErrorScope('validation');
    const m = device.createShaderModule({ code: mod.WGSL[i] });
    for (const x of (await m.getCompilationInfo()).messages) console.log('  ' + x.type + ' line ' + x.lineNum + ': ' + x.message.slice(0, 300));
    const err = await device.popErrorScope();
    if (err) { bad++; console.log(part + ' shader ' + (i + 1) + ': FAIL ' + err.message.slice(0, 600)); }
    else console.log(part + ' shader ' + (i + 1) + ': ok');
  }
}
console.log(n + ' shaders, ' + bad + ' failed');
Deno.exit(bad ? 1 : 0);
