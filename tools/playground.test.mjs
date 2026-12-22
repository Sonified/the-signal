// The playground pages (playground/*.html) load their scenes and nothing of
// the app. For each page, its module scripts are walked through every
// static import and every literal import(), plus every file of each scene
// it names (`scenes: [...]`, whose GPU half is loaded by a computed import
// the walk cannot follow). None of what is reached may be the app: main.js,
// core/store.js, a core/schema*.js file, the drawer (ui/screens/), the
// broadcast (core/broadcast.js), the old app (js/), or any engine file or
// layer under gpu/ but the pieces the app and the playground share: the
// scene target (gpu/scene-target.js), the text (gpu/text-atlas.js) and the
// UI renderer that draws the draw list (gpu/ui-renderer.js, gpu/ui.wgsl.js). Every file reached must exist, and every link on
// the index must name a page that exists.
// Run: node --test tools/playground.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PG = path.join(ROOT, 'playground');
const rel = f => path.relative(ROOT, f).split(path.sep).join('/');

const FORBIDDEN = [
  [/^main\.js$/, 'the app itself'],
  [/^core\/store\.js$/, 'the store'],
  [/^core\/schema[^/]*\.js$/, 'a schema file'],
  [/^ui\/screens\//, 'the drawer and the screens'],
  [/^core\/broadcast\.js$/, 'the broadcast'],
  [/^js\//, 'the old app'],
  [/^gpu\/(?!(scene-target|text-atlas|ui-renderer|ui\.wgsl)\.js$)/, 'an engine file or layer'],
  [/^platform\/web\.js$/, 'the app\'s platform']
];

const reStatic = /(?:^|[\s;])(?:import|export)\s*(?:[\w*{}\s,$]*?\s*from\s*)?['"]([^'"]+)['"]/g;
const reDyn = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
const reScenes = /scenes:\s*\[([^\]]*)\]/g;

// Walks from the given files; returns { reached: Map(file -> from), missing: [] }.
function walk(roots) {
  const reached = new Map(), missing = [];
  const queue = roots.map(f => [f, '(page)']);
  while (queue.length) {
    const [f, from] = queue.shift();
    if (reached.has(f)) continue;
    if (!fs.existsSync(f)) { missing.push(rel(f) + ' (from ' + from + ')'); reached.set(f, from); continue; }
    reached.set(f, from);
    const src = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const specs = [];
    for (const m of src.matchAll(reStatic)) specs.push(m[1]);
    for (const m of src.matchAll(reDyn)) specs.push(m[1]);
    for (const s of specs) {
      if (!s.startsWith('.') && !s.startsWith('/')) continue;
      queue.push([path.resolve(path.dirname(f), s.split('?')[0]), rel(f)]);
    }
    // a playground file that names scenes brings every file of each
    if (f.startsWith(PG)) {
      for (const m of src.matchAll(reScenes)) {
        for (const id of m[1].split(',').map(x => x.trim().replace(/['"]/g, '')).filter(Boolean)) {
          const dir = path.join(ROOT, 'scenes', id);
          if (!fs.existsSync(dir)) { missing.push('scenes/' + id + '/ (from ' + rel(f) + ')'); continue; }
          for (const d of fs.readdirSync(dir)) if (/\.m?js$/.test(d)) queue.push([path.join(dir, d), rel(f) + ' scenes ' + id]);
        }
      }
    }
  }
  return { reached, missing };
}

// A page's module scripts: src files, and inline ones as a file of their own.
function pageRoots(html) {
  const src = fs.readFileSync(html, 'utf8');
  const roots = [];
  for (const m of src.matchAll(/<script\b[^>]*type="module"[^>]*>([\s\S]*?)<\/script>/g)) {
    const tag = m[0].slice(0, m[0].indexOf('>') + 1);
    const s = /src="([^"]+)"/.exec(tag);
    if (s) roots.push(path.resolve(path.dirname(html), s[1]));
    else roots.push({ inline: m[1] });
  }
  return roots;
}

const PAGES = fs.readdirSync(PG).filter(f => f.endsWith('.html') && f !== 'index.html');

test('there are playground pages', () => {
  assert.ok(PAGES.includes('world.html'), 'playground/world.html is missing');
});

for (const page of PAGES) {
  test(page + ' loads its scenes and nothing of the app', () => {
    const html = path.join(PG, page);
    const roots = [];
    const inlineSrc = new Map();
    for (const r of pageRoots(html)) {
      if (typeof r === 'string') roots.push(r);
      else {
        // an inline script: its imports and scenes, resolved from the page
        for (const m of r.inline.matchAll(reStatic)) roots.push(path.resolve(PG, m[1].split('?')[0]));
        for (const m of r.inline.matchAll(reDyn)) roots.push(path.resolve(PG, m[1].split('?')[0]));
        for (const m of r.inline.matchAll(reScenes)) inlineSrc.set(page, m[1]);
      }
    }
    assert.ok(roots.length > 0, page + ' has no module script');
    for (const [, list] of inlineSrc) {
      for (const id of list.split(',').map(x => x.trim().replace(/['"]/g, '')).filter(Boolean)) {
        const dir = path.join(ROOT, 'scenes', id);
        assert.ok(fs.existsSync(dir), page + ' names scene ' + id + ', which has no folder');
        for (const d of fs.readdirSync(dir)) if (/\.m?js$/.test(d)) roots.push(path.join(dir, d));
      }
    }
    const { reached, missing } = walk(roots);
    assert.deepEqual(missing, [], page + ' reaches files that do not exist');
    const bad = [];
    for (const [f, from] of reached) {
      const r = rel(f);
      for (const [re, what] of FORBIDDEN) if (re.test(r)) bad.push(r + ' (' + what + '), imported by ' + from);
    }
    assert.deepEqual(bad, [], page + ' reaches the app');
  });
}

test('every link on the playground index names a page that exists', () => {
  const src = fs.readFileSync(path.join(PG, 'index.html'), 'utf8');
  const links = [...src.matchAll(/href="([^"#?]+)"/g)].map(m => m[1]).filter(h => !/^[a-z]+:/.test(h) && h !== '../' && h !== '/');
  assert.ok(links.length > 0, 'the index links nothing');
  for (const h of links) assert.ok(fs.existsSync(path.resolve(PG, h)), 'playground/index.html links ' + h + ', which does not exist');
});
