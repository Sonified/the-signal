// The module graph's shape, checked without a browser. Three rules:
//
//   1. The import loops are exactly today's three. core/store.js and the
//      schema files import each other (18 modules), and so do two smaller
//      sets. A new loop, or a module joining one, fails here first.
//   2. Every entry point meets core/schema.js first of the big loop. Entered
//      at any of its other 17 modules, the loop reads a value before it is
//      made ("Cannot access X before initialization") and the page dies at
//      boot, as on 2026-11-24. main.js names core/schema.js as its first
//      import for this reason; this checks that nothing reaches the loop
//      ahead of it, from any page or the engine's worker.
//   3. No file under scenes/ reaches the store or a schema file, directly or
//      through anything it imports. A scene takes save from its context
//      (core/scenes.js), so scenes can never join the loop in 1.
//
// Static reading only: no module is run. The scanner also follows bare
// imports (import './x.js') and literal dynamic imports, and evaluates each
// page's module scripts in the order the page loads them, sharing one
// module map, as the browser does.
// Run: node --test tools/graph.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = f => path.relative(ROOT, f).split(path.sep).join('/');
const abs = r => path.join(ROOT, r);

// file -> [{ abs, dynamic }] in source order, or null when unreadable.
const graph = new Map();
const reDyn = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
function scan(file) {
  if (graph.has(file)) return graph.get(file);
  let src;
  try { src = fs.readFileSync(file, 'utf8'); } catch { graph.set(file, null); return null; }
  const edges = [];
  graph.set(file, edges);
  const lines = src.split('\n');
  let buf = '', start = 0, inImp = false;
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    if (!inImp && /^\s*(import|export)\b/.test(L) && !/^\s*import\s*\(/.test(L) &&
        !/^\s*export\s+(function|const|let|var|class|async|default)\b/.test(L)) { inImp = true; buf = ''; start = i; }
    if (inImp) {
      buf += ' ' + L;
      const m = buf.match(/(?:from\s+|import\s+)['"]([^'"]+)['"]/);
      if (m) { edges.push({ spec: m[1], dynamic: false }); inImp = false; }
      else if (/;\s*$/.test(L) || i - start > 60) inImp = false;
    }
    let d; reDyn.lastIndex = 0;
    while ((d = reDyn.exec(L))) edges.push({ spec: d[1], dynamic: true });
  }
  for (const e of edges) {
    e.abs = e.spec.startsWith('.') || e.spec.startsWith('/') ? path.resolve(path.dirname(file), e.spec.split('?')[0]) : null;
    if (e.abs) scan(e.abs);
  }
  return edges;
}
const staticOut = f => (graph.get(f) || []).filter(e => e.abs && !e.dynamic && graph.get(e.abs));

// The entry points, per page, in the order each page evaluates them.
// index.html: its inline module scripts and src modules, in document order.
function pageEntries(html) {
  const src = fs.readFileSync(abs(html), 'utf8');
  const out = [];
  const re = /<script type="module"(?:\s+src="([^"]+)")?\s*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[1]) out.push(path.resolve(path.dirname(abs(html)), m[1]));
    else for (const im of m[2].matchAll(/from\s+['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]/g)) out.push(path.resolve(path.dirname(abs(html)), im[1] || im[2]));
  }
  return out;
}
// The engine's worker: its static imports, then the modules it loads by
// import() at start, in the order it awaits them (worker-entry.js start).
function workerEntries() {
  const w = abs('worker-entry.js');
  scan(w);
  return [w, ...graph.get(w).filter(e => e.dynamic && e.abs && /\/(core\/audio-link|core\/engine-thread|main)\.js$/.test(e.abs)).map(e => e.abs)];
}
const PAGES = { 'index.html': pageEntries('index.html'), 'touch/index.html': pageEntries('touch/index.html'), 'the engine worker': workerEntries() };

// Every file under scenes/, read from disk, since a scene's GPU half is
// loaded by a computed import() the scanner cannot follow.
function walk(dir) {
  const out = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) out.push(...walk(p));
    else if (/\.m?js$/.test(d.name)) out.push(p);
  }
  return out;
}
const SCENE_FILES = fs.existsSync(abs('scenes')) ? walk(abs('scenes')) : [];

for (const list of Object.values(PAGES)) for (const f of list) scan(f);
for (const f of SCENE_FILES) scan(f);
// every literal dynamic import is a root too, so its loops are seen
for (const [f, edges] of [...graph]) if (edges) for (const e of edges) if (e.dynamic && e.abs) scan(e.abs);

// Tarjan's strongly connected components over static edges.
function loops() {
  let idx = 0; const st = [], on = new Set(), I = new Map(), L = new Map(), out = [];
  function sc(v) {
    I.set(v, idx); L.set(v, idx); idx++; st.push(v); on.add(v);
    for (const e of staticOut(v)) {
      const w = e.abs;
      if (!I.has(w)) { sc(w); L.set(v, Math.min(L.get(v), L.get(w))); }
      else if (on.has(w)) L.set(v, Math.min(L.get(v), I.get(w)));
    }
    if (L.get(v) === I.get(v)) {
      const c = []; let w;
      do { w = st.pop(); on.delete(w); c.push(rel(w)); } while (w !== v);
      if (c.length > 1) out.push(c.sort());
    }
  }
  for (const v of graph.keys()) if (graph.get(v) && !I.has(v)) sc(v);
  return out.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

const BIG = ['core/atmosphere.js', 'core/camera.js', 'core/presentation.js', 'core/schema-audio.js', 'core/schema-brush.js',
  'core/schema-camera.js', 'core/schema-confetti.js', 'core/schema-fireworks.js', 'core/schema-flowers.js',
  'core/schema-heartbeat.js', 'core/schema-kaleido.js', 'core/schema-particles.js', 'core/schema-slides.js',
  'core/schema-sun.js', 'core/schema-variance.js', 'core/schema-visual.js', 'core/schema.js', 'core/store.js'];
const TODAY = [
  BIG,
  ['core/sun-hum.js', 'js/audio.js', 'js/room.js'],
  ['core/journey.js', 'core/perform.js']
];

test('the import loops are exactly today\'s three', () => {
  const found = loops();
  assert.deepEqual(found, TODAY,
    'the import loops changed. Found:\n' + found.map(c => '  [' + c.length + '] ' + c.join(', ')).join('\n') +
    '\nA new import made a loop or joined one; take the value from a module that imports nothing instead (as core/camera-size.js, core/scenes.js).');
});

test('every entry point meets core/schema.js first of the store and schema loop', () => {
  const big = new Set(BIG);
  for (const [page, entries] of Object.entries(PAGES)) {
    const seen = new Set();
    let first = null, via = null;
    const stack = [];
    function visit(f) {
      if (first || seen.has(f) || !graph.get(f)) return;
      seen.add(f); stack.push(rel(f));
      if (big.has(rel(f))) { first = rel(f); via = stack.slice(); }
      for (const e of staticOut(f)) visit(e.abs);
      stack.pop();
    }
    for (const e of entries) visit(e);
    assert.ok(first === null || first === 'core/schema.js',
      page + ' enters the loop at ' + first + ', not core/schema.js, by way of ' + (via || []).join(' -> ') +
      '. Keep import \'./core/schema.js\' first in main.js, and ahead of anything else that reaches the store.');
  }
  // main.js itself names it first
  const main = graph.get(abs('main.js')).filter(e => !e.dynamic);
  assert.equal(main[0] && rel(main[0].abs), 'core/schema.js', "main.js's first import must be './core/schema.js'");
});

test('no file under scenes/ reaches the store or a schema file', () => {
  const banned = f => /^core\/(store|schema[^/]*)\.js$/.test(rel(f));
  for (const f of SCENE_FILES) {
    for (const e of graph.get(f) || []) {
      if (e.abs && banned(e.abs)) assert.fail(rel(f) + ' imports ' + e.spec + '. A scene takes save and the clock from its context (core/scenes.js), never from the store or a schema file.');
    }
    // and nothing it imports statically leads there either
    const seen = new Set();
    const path0 = [];
    (function visit(g) {
      if (seen.has(g)) return;
      seen.add(g); path0.push(rel(g));
      if (g !== f && (banned(g) || BIG.includes(rel(g)))) assert.fail(rel(f) + ' reaches ' + rel(g) + ' by way of ' + path0.join(' -> '));
      for (const e of staticOut(g)) visit(e.abs);
      path0.pop();
    })(f);
  }
});
