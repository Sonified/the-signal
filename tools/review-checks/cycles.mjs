// Read-only static import graph + cycle check (Tarjan SCC) from main.js and controller-side entry points.
import fs from 'node:fs'; import path from 'node:path';
const root = process.argv[2];
const entries = process.argv.slice(3);
const graph = new Map(); // file -> [{to, line, dynamic}]
const reStatic = /^\s*(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/;
const reDyn = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
function scan(file){
  if (graph.has(file)) return; 
  let src; try { src = fs.readFileSync(file,'utf8'); } catch { graph.set(file, null); return; }
  const edges=[]; graph.set(file, edges);
  const lines = src.split('\n');
  // handle multi-line imports: join statements
  let buf='', startLine=0, inImp=false;
  for (let i=0;i<lines.length;i++){
    const L=lines[i];
    if (!inImp && /^\s*(import|export)\b/.test(L) && !/^\s*export\s+(function|const|let|var|class|async|default)\b/.test(L)) { inImp=true; buf=''; startLine=i+1; }
    if (inImp){ buf+=' '+L; const m = buf.match(/(?:from\s+|import\s+)['"]([^'"]+)['"]/); 
      if (m){ edges.push({to:m[1], line:startLine, dynamic:false}); inImp=false; }
      else if (/;\s*$/.test(L) || i-startLine>60) inImp=false; }
    let d; reDyn.lastIndex=0; while((d=reDyn.exec(L))) edges.push({to:d[1], line:i+1, dynamic:true});
  }
  for (const e of edges){ if (e.to.startsWith('.')||e.to.startsWith('/')){ e.abs = path.resolve(path.dirname(file), e.to.split('?')[0]); scan(e.abs);} else e.abs=null; }
}
for (const e of entries) scan(path.resolve(root,e));
const rel = f=>path.relative(root,f);
// Tarjan on static edges only
let idx=0; const st=[]; const on=new Set(); const I=new Map(), Lw=new Map(); const sccs=[];
function sc(v){ I.set(v,idx); Lw.set(v,idx); idx++; st.push(v); on.add(v);
  for (const e of (graph.get(v)||[])){ if(!e.abs||e.dynamic||!graph.get(e.abs)) continue; const w=e.abs;
    if(!I.has(w)){ sc(w); Lw.set(v,Math.min(Lw.get(v),Lw.get(w))); } else if(on.has(w)) Lw.set(v,Math.min(Lw.get(v),I.get(w))); }
  if (Lw.get(v)===I.get(v)){ const c=[]; let w; do{ w=st.pop(); on.delete(w); c.push(w);}while(w!==v); if(c.length>1) sccs.push(c); } }
for (const v of graph.keys()) if(graph.get(v) && !I.has(v)) sc(v);
const files=[...graph.keys()].filter(f=>graph.get(f));
console.log('modules reached:', files.length, ' missing:', [...graph.keys()].filter(f=>!graph.get(f)).map(rel));
console.log('static SCCs with >1 module:', sccs.length);
for (const c of sccs){ console.log('\nSCC size', c.length); const set=new Set(c);
  for (const v of c.sort()) for (const e of graph.get(v)) if(e.abs&&!e.dynamic&&set.has(e.abs)) console.log('  ', rel(v)+':'+e.line, '->', rel(e.abs)); }
// fan-in / fan-out
const fin=new Map(); for(const v of files) for(const e of graph.get(v)) if(e.abs&&graph.get(e.abs)) fin.set(e.abs,(fin.get(e.abs)||0)+1);
console.log('\nTop fan-out:'); files.map(f=>[rel(f),graph.get(f).filter(e=>e.abs).length]).sort((a,b)=>b[1]-a[1]).slice(0,12).forEach(x=>console.log('  ',x[1],x[0]));
console.log('Top fan-in:'); [...fin].map(([f,n])=>[rel(f),n]).sort((a,b)=>b[1]-a[1]).slice(0,15).forEach(x=>console.log('  ',x[1],x[0]));
console.log('\nDynamic imports:'); for(const v of files) for(const e of graph.get(v)) if(e.dynamic) console.log('  ',rel(v)+':'+e.line,'->',e.to);
