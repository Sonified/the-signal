// The downloads playground (playground/downloads.html, its script
// playground/downloads.js) run in node against a stand-in DOM, a stand-in
// server (the talk's real documents from disk, small bodies for the media)
// and a stand-in Cache Storage. No browser runs here, so this is what
// catches a page that throws on load: it opens onto the view with one row
// per cue of the talk, a headline, and Start fetches the files in the
// plan's order until "Everything is ready". Pause holds it; Forget asks in
// the page, then empties the cache.
//
//   node --test tools/downloads-page.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const JOURNEY = JSON.parse(fs.readFileSync(path.join(ROOT, 'documents/tsc-2026-journey.json'), 'utf8'));

// ---------- a small DOM ----------
class Node {
  constructor(tag) { this.tagName = tag; this.children = []; this.style = {}; this.attrs = {}; this.on = {}; this.hidden = false; this._t = ''; this.className = ''; this.parent = null; this.value = ''; this.type = ''; this.title = ''; this.href = ''; }
  get textContent() { return this._t + this.children.map(c => c.textContent).join(''); }
  set textContent(v) { this._t = String(v); this.children = []; }
  get firstChild() { return this.children[0] || null; }
  get ownerDocument() { return doc; }
  append(...cs) { for (const c of cs) this.appendChild(typeof c === 'string' ? doc.createTextNode(c) : c); }
  appendChild(c) { c.parent = this; this.children.push(c); if (this.tagName === 'select' && !this.value) this.value = c.value; return c; }
  addEventListener(t, f) { (this.on[t] ||= []).push(f); }
  async fire(t) { for (const f of this.on[t] || []) await f(); }
  setAttribute(k, v) { this.attrs[k] = v; }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  all(pred, out = []) { if (pred(this)) out.push(this); for (const c of this.children) if (c.all) c.all(pred, out); return out; }
}
const doc = {
  createElement: t => new Node(t),
  createTextNode: t => ({ textContent: String(t) }),
  head: new Node('head'), body: new Node('body')
};
const byClass = cls => doc.body.all(n => (' ' + n.className + ' ').includes(' ' + cls + ' '));

// ---------- the network and the disk ----------
const requests = [];
let hold = null;
const store = new Map();
const cache = {
  async match(u) { const e = store.get(u); return e ? new Response(e.b, { headers: e.h }) : undefined; },
  async put(u, r) { store.set(u, { b: new Uint8Array(await r.arrayBuffer()), h: Object.fromEntries(r.headers) }); },
  async keys() { return [...store.keys()].map(url => ({ url })); },
  async delete(r) { return store.delete(r.url); }
};
const mem = new Map();
Object.assign(globalThis, {
  document: doc,
  location: { search: '', hostname: 'localhost', href: 'http://localhost:8000/playground/downloads.html' },
  localStorage: { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) },
  screen: { width: 1440, height: 900 },
  requestAnimationFrame: f => setTimeout(f, 0),
  caches: { open: async () => cache },
  fetch: async (url, init) => {
    const u = String(url);
    if (init && init.cache === 'only-if-cached') return new Response(null, { status: 504 });
    if (u.startsWith('file:') && u.endsWith('.json') && u.includes('/documents/')) return new Response(fs.readFileSync(fileURLToPath(u)), { status: 200 });
    requests.push(u);
    if (hold) await hold;
    if (u.includes('/assets/world/') && !fs.existsSync(fileURLToPath(u))) return new Response('no', { status: 404 });
    const b = new Uint8Array(64);
    return new Response(b, { status: 200, headers: { 'Content-Length': '64', ETag: '"t-' + u.length + '"' } });
  }
});
// the Sun and the audio as the presentation page would have listed them
mem.set('signal.showMedia.others', JSON.stringify({ at: 1, others: [
  { url: 'https://r2.example/sun_hdplus.mp4', kind: 'sun', name: 'the Sun at HD+', need: 'sun', type: 'video/mp4', byName: true },
  { url: 'file:///audio/amb/ocean.opus', kind: 'audio', name: 'audio/amb/ocean.opus', need: 'music' }] }));

// the page's own console lines, kept out of the test's output
const realLog = console.log;
console.log = (...a) => { if (!(typeof a[0] === 'string' && a[0].startsWith('[downloads]'))) realLog(...a); };
await import('../playground/downloads.js');
const settle = async (ms = 30) => { for (let i = 0; i < 3; i++) await new Promise(r => setTimeout(r, ms)); };
await settle();

const button = label => doc.body.all(n => n.tagName === 'button' && n.textContent.startsWith(label))[0];

test('the page opens straight onto the view: a headline and one row per cue of the talk, and nothing fetched yet', () => {
  const head = byClass('msv-head')[0];
  assert.ok(head, 'the headline is drawn');
  assert.equal(head.textContent, 'Not ready for cue 1 yet');
  const rows = byClass('msv-row');
  assert.equal(rows.length, JOURNEY.steps.length + 1, 'every cue, and the files no cue uses');
  assert.ok(rows[0].textContent.includes('Intro Slide'));
  assert.ok(rows[rows.length - 1].textContent.startsWith('Not in any cue'));
  assert.equal(requests.length, 0, 'nothing downloads until Start');
  assert.ok(byClass('msv-sub')[0].textContent.includes(' MB on this machine'));
});

test('Start fetches in the plan\'s order until everything is ready', async () => {
  await button('Start').fire('click');
  await settle();
  const names = requests.map(u => decodeURIComponent(u.split('/').pop()));
  assert.equal(names[0], 'heartbeat.m4a');
  assert.equal(names[1], '010_Alexander_TSC_2026_Intro_Slide.mp4');
  assert.equal(names[names.indexOf('190_Touching_The_Sun.mp4') + 1], 'sun_hdplus.mp4');
  assert.equal(names[names.length - 1], '015_Heartbeat_Pulse.mp4');
  assert.equal(byClass('msv-head')[0].textContent, 'Everything is ready');
  assert.equal(button('Start').textContent, 'Start again');
  // a row opens onto its files
  const row = byClass('msv-row')[0];
  const btn = row.children[0];
  await btn.fire('click');
  await settle(5);
  const files = row.all(n => n.tagName === 'ul')[0];
  assert.equal(files.hidden, false);
  assert.ok(files.textContent.includes('010_Alexander_TSC_2026_Intro_Slide.mp4'));
});

test('Forget asks in the page, then empties this machine\'s copies', async () => {
  assert.ok(store.size > 0, 'copies were kept');
  await button('Forget the copies').fire('click');
  await settle(5);
  const box = byClass('dl-confirm')[0];
  assert.equal(box.hidden, false);
  assert.match(box.textContent, /Forget the \d+ copies/);
  await button('Forget them').fire('click');
  await settle();
  assert.equal(store.size, 0);
  assert.equal(byClass('msv-head')[0].textContent, 'Not ready for cue 1 yet');
  assert.equal(box.hidden, true);
});

test('Pause holds the run, Resume finishes it, and the throttle is remembered', async () => {
  requests.length = 0;
  let open; hold = new Promise(r => { open = r; });
  const run = button('Start').fire('click');
  await settle(5);
  await button('Pause').fire('click');
  open(); hold = null;
  await settle();
  const n = requests.length;
  assert.ok(n <= 2, 'held after at most the file under way: ' + n);
  assert.equal(button('Resume').textContent, 'Resume');
  await button('Resume').fire('click');
  await run;
  await settle();
  assert.ok(requests.length > 30);
  assert.equal(byClass('msv-head')[0].textContent, 'Everything is ready');
  const sel = doc.body.all(n => n.tagName === 'select')[0];
  sel.value = String(5e6 / 8);
  await sel.fire('change');
  assert.equal(JSON.parse(mem.get('playground.downloads')).rate, 5e6 / 8);
});

test('the page\'s console is shown along the bottom, and Copy puts every line on the clipboard', async () => {
  assert.equal(byClass('clog').length, 1, 'the console is docked on the page');
  const before = byClass('clog-line').length;
  assert.ok(before > 0, 'the lines the run printed are shown');
  console.log('[downloads] a line for the test');
  console.warn('[downloads] a warning for the test');
  const drawn = byClass('clog-line');
  assert.equal(drawn.length, before + 2);
  assert.ok(drawn[drawn.length - 2].textContent.endsWith('[downloads] a line for the test'));
  assert.ok(drawn[drawn.length - 1].className.includes('warn'));
  assert.ok(drawn[drawn.length - 1].textContent.includes('WARN [downloads] a warning for the test'));
  let clip = null;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { clip = t; } }, configurable: true });
  const copy = button('Copy');
  await copy.fire('click');
  assert.equal(copy.textContent, 'Copied');
  const first = clip.slice(0, clip.indexOf('\n'));
  assert.ok(first.startsWith('http://localhost:8000/playground/downloads.html'), 'the first line says which page');
  // a printed line may itself run over several lines, so compare the text whole
  assert.equal(clip, [first, ...drawn.map(n => n.textContent)].join('\n'), 'every line, oldest first');
});
