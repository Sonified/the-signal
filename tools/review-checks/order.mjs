// Simulate ES module evaluation order (DFS, source order of static imports) from an entry; report how the big cycle is first entered.
import fs from 'node:fs'; import path from 'node:path';
const root = process.argv[2], entry = process.argv[3];
const SCC = new Set(['core/atmosphere.js','core/camera.js','core/presentation.js','core/schema-audio.js','core/schema-brush.js','core/schema-camera.js','core/schema-confetti.js','core/schema-fireworks.js','core/schema-flowers.js','core/schema-heartbeat.js','core/schema-kaleido.js','core/schema-particles.js','core/schema-slides.js','core/schema-sun.js','core/schema-variance.js','core/schema-visual.js','core/schema.js','core/store.js']);
function imports(file){ const src=fs.readFileSync(file,'utf8'); const out=[]; const re=/^\s*(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]/gms; let m; while((m=re.exec(src))){ const s=m[1]||m[2]; if(s.startsWith('.')) out.push({abs:path.resolve(path.dirname(file),s), line: src.slice(0,m.index).split('\n').length + (m[0].startsWith('\n')?1:0)}); } return out; }
const seen=new Set(); const stack=[]; let first=null;
function visit(f){ if(seen.has(f)) return; seen.add(f); const rel=path.relative(root,f); stack.push(rel);
  if(!first && SCC.has(rel)) { first = stack.slice(); }
  let list=[]; try{ list=imports(f);}catch{} for(const e of list) visit(e.abs); stack.pop(); }
visit(path.resolve(root,entry));
console.log('entry', entry, '\n first cycle member met:', first ? first[first.length-1] : 'none', '\n via:', first ? first.join(' -> ') : '');
