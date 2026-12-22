// Compiles every shader found in the given scene files (any template literal
// holding @vertex, @fragment or @compute) with Deno's WebGPU, which uses naga.
// A pass here is not a guarantee in Chrome, but a failure is a real error.
//   deno run --allow-read --unstable-webgpu tools/scene-wgsl-check.mjs scenes/*/gpu.js
const adapter = await navigator.gpu.requestAdapter();
const device = await adapter.requestDevice();
let bad = 0;
for (const file of Deno.args) {
  const src = await Deno.readTextFile(file);
  const re = /`([^`]*(?:@vertex|@fragment|@compute)[^`]*)`/g;
  let m, n = 0;
  while ((m = re.exec(src))) {
    n++;
    let code = m[1];
    if (code.includes('${')) { console.log(file + ' shader ' + n + ': has ${} parts, filled with 1'); code = code.replace(/\$\{[^}]*\}/g, '1'); }
    device.pushErrorScope('validation');
    const mod = device.createShaderModule({ code });
    const info = await mod.getCompilationInfo();
    for (const x of info.messages) console.log('  ' + x.type + ' line ' + x.lineNum + ': ' + x.message.slice(0, 300));
    const err = await device.popErrorScope();
    if (err) { bad++; console.log(file + ' shader ' + n + ': FAIL ' + err.message.slice(0, 400)); }
    else console.log(file + ' shader ' + n + ': ok');
  }
  if (!n) console.log(file + ': no shader found');
}
Deno.exit(bad ? 1 : 0);
