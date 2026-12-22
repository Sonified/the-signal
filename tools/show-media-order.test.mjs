// The proof that the fetch ahead asks the network and the disk exactly as
// it did before the plan (js/show-media.js at 7c45346, v1.80, read from
// git), wherever there are no cues to follow, and that with the talk's
// Journey it asks for the same files with the same headers, only in the
// cues' order. Both versions run in node against one stand-in server (the
// live site's way: slides with a SHA-256 ETag, the Sun with none, audio
// with its own tag) and one stand-in Cache Storage, and every request and
// every cache call is recorded in order.
//
// The one request the new version adds: the media manifest
// (documents/tsc-2026-media-manifest.json, about 10 KB), read once inside
// the music's turn for the slides' sizes (the order within a cue and the
// status view's totals).
//
//   node --test --experimental-vm-modules tools/show-media-order.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BEFORE = '7c45346';
const git = p => execFileSync('git', ['show', BEFORE + ':' + p], { cwd: ROOT, encoding: 'utf8' });
const disk = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SLIDE_FILES = Function('return ' + /export const SLIDE_FILES = (\[[\s\S]*?\n\]);/.exec(disk('core/schema-slides.js'))[1])();
const JOURNEY = JSON.parse(disk('documents/tsc-2026-journey.json'));
const MANIFEST = disk('documents/tsc-2026-media-manifest.json');
const H = 'http://h/';
const SUN = 'http://r2/sun_hdplus.mp4';

// ---------- the stand-in server ----------
const bodyOf = url => new TextEncoder().encode('bytes of ' + url);
const sha = b => createHash('sha256').update(b).digest('hex');
function serve(url, init, log) {
  const h = (init && init.headers) || {};
  log.push(['fetch', url, h['If-None-Match'] || '', (init && init.cache) || '']);
  if (url === H + 'documents/tsc-2026-media-manifest.json') return new Response(MANIFEST, { status: 200, headers: { 'Content-Type': 'application/json' } });
  if (url === H + 'audio/music/manifest.json') return new Response(JSON.stringify({ versions: [{ file: 'drone-1' }, { file: 'drone-2' }] }), { status: 200 });
  const b = bodyOf(url);
  let etag = null;
  if (url.startsWith(H + 'slides/')) etag = '"sha256-' + sha(b) + '"';
  else if (url.startsWith(H + 'audio/')) etag = '"a-' + sha(b).slice(0, 8) + '"';
  if (etag && h['If-None-Match'] === etag) return new Response(null, { status: 304, headers: { ETag: etag } });
  const headers = { 'Content-Length': String(b.length) };
  if (etag) headers.ETag = etag;
  return new Response(b, { status: 200, headers });
}
// ---------- the stand-in Cache Storage ----------
function makeCache(store, log) {
  return {
    async match(u) { log.push(['match', u]); const e = store.get(u); return e ? new Response(e.body, { headers: e.headers }) : undefined; },
    async put(u, r) { log.push(['put', u]); store.set(u, { body: new Uint8Array(await r.arrayBuffer()), headers: Object.fromEntries(r.headers) }); },
    async keys() { log.push(['keys']); return [...store.keys()].map(url => ({ url })); },
    async delete(req) { log.push(['delete', req.url]); return store.delete(req.url); }
  };
}

// ---------- one version of js/show-media.js in a context of its own ----------
// sources: path -> source text (the version's own files); stubs: path ->
// exports. Everything else is read from disk.
async function load(sources, stubs, env) {
  let n = 0;
  class BlobURL extends URL { static createObjectURL() { return 'blob:' + (++n); } static revokeObjectURL() {} }
  const ctx = vm.createContext({
    console: { log: (...a) => env.out.push(a.join(' ')), warn: (...a) => env.out.push('WARN ' + a.join(' ')) },
    fetch: async (u, init) => serve(typeof u === 'string' ? new URL(u, H).href : u.url, init, env.log),
    caches: { open: async () => env.cache },
    URL: BlobURL, Blob, Response, Headers, TextEncoder, AbortController, crypto: webcrypto,
    performance, setTimeout, clearTimeout, queueMicrotask,
    navigator: { storage: { persist: async () => true }, userAgent: '' },
    location: { href: H }, localStorage: { setItem() {}, getItem: () => null }
  });
  const mods = new Map();
  const resolve = (spec, from) => path.normalize(path.join(path.dirname(from), spec));
  async function get(file) {
    if (mods.has(file)) return mods.get(file);
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    let m;
    if (stubs[rel]) {
      const ex = stubs[rel];
      m = new vm.SyntheticModule(Object.keys(ex), function () { for (const k in ex) this.setExport(k, ex[k]); }, { context: ctx, identifier: rel });
    } else {
      m = new vm.SourceTextModule(sources[rel] !== undefined ? sources[rel] : disk(rel), {
        context: ctx, identifier: rel,
        importModuleDynamically: async spec => { const d = await get(resolve(spec, file)); await d.link(link(file)); await d.evaluate(); return d; }
      });
    }
    mods.set(file, m);
    return m;
  }
  const link = from => async (spec, ref) => get(resolve(spec, path.join(ROOT, ref.identifier)));
  const top = await get(path.join(ROOT, 'js/show-media.js'));
  await top.link(async (spec, ref) => get(resolve(spec, path.join(ROOT, ref.identifier))));
  await top.evaluate();
  return top.namespace;
}

const AUDIO_STUBS = {
  'js/ambience.js': { AMBIENCE_SOURCES: [{ path: 'audio/amb/ocean' }, { path: 'audio/amb/forest' }] },
  'js/choir.js': { choirFiles: () => ['audio/choir/a.opus', 'audio/choir/b.opus'] },
  'js/piano.js': { canOpus: true }
};
const slideStub = { SLIDE_DIR: 'slides/', SLIDE_FILES, slideLabel: f => (SLIDE_FILES.find(x => x[0] === f) || [])[1] };

async function runOnce(version, store, steps) {
  const env = { log: [], out: [] };
  env.cache = makeCache(store, env.log);
  const S = { slideFile: 'none' };
  const stubs = Object.assign({}, AUDIO_STUBS, { 'core/schema-slides.js': slideStub, 'js/state.js': { S } });
  const sources = {};
  if (version === 'before') {
    sources['js/show-media.js'] = git('js/show-media.js');
    sources['js/media-cache.js'] = git('js/media-cache.js');
    sources['js/load-order.js'] = git('js/load-order.js');
  } else {
    stubs['core/journey.js'] = { journeyCount: () => steps.length, journeyStepAt: i => steps[i] || null };
  }
  const api = await load(sources, stubs, env);
  api.registerSunFile(SUN, 'the Sun at HD+');
  api.showMediaStart();
  for (let i = 0; i < 400 && !env.out.some(l => /all done:/.test(l)); i++) await new Promise(r => setTimeout(r, 5));
  assert.ok(env.out.some(l => /all done:/.test(l)), version + ': the run finished');
  return env;
}
const fetches = env => env.log.filter(e => e[0] === 'fetch');
const ADDED = H + 'documents/tsc-2026-media-manifest.json';
const withoutAdded = log => log.filter(e => !(e[0] === 'fetch' && e[1] === ADDED));

test('no Journey, nothing on disk: the same requests and cache calls, in the same order (plus the manifest)', async () => {
  const before = await runOnce('before', new Map(), []);
  const after = await runOnce('after', new Map(), []);
  assert.ok(fetches(before).length >= 40, 'a real run: ' + fetches(before).length + ' requests');
  assert.deepEqual(withoutAdded(after.log), before.log);
  assert.equal(after.log.length - before.log.length, 1, 'one added request');
  // and the console says the same, line for line (timings aside)
  const t = out => out.map(l => l.replace(/\d+\.\d s\b/g, 'N s'));
  assert.deepEqual(t(after.out), t(before.out));
});

test('no Journey, everything on disk: the same 304 checks in the same order', async () => {
  const s1 = new Map(), s2 = new Map();
  await runOnce('before', s1, []);
  await runOnce('after', s2, []);
  assert.deepEqual([...s1.keys()], [...s2.keys()], 'the same files saved');
  const before = await runOnce('before', s1, []);
  const after = await runOnce('after', s2, []);
  assert.ok(fetches(before).filter(e => e[2]).length > 30, 'conditional requests');
  assert.deepEqual(withoutAdded(after.log), before.log);
});

test('the talk\'s Journey: the same files with the same headers, in the cues\' order', async () => {
  const before = await runOnce('before', new Map(), []);
  const after = await runOnce('after', new Map(), JOURNEY.steps);
  const key = e => e.join(' | ');
  const b = withoutAdded(fetches(before)).map(key), a = withoutAdded(fetches(after)).map(key);
  assert.deepEqual([...a].sort(), [...b].sort(), 'the same requests, only reordered');
  const order = list => list.filter(e => e[0] === 'fetch' && e[3] === 'no-store').map(e => decodeURIComponent(e[1].split('/').pop()));
  const got = order(after.log);
  // the Sun now comes straight after Touching the Sun, before AIA, JVKE and Ed Mitchell
  assert.equal(got[got.indexOf('190_Touching_The_Sun.mp4') + 1], 'sun_hdplus.mp4');
  assert.ok(got.indexOf('sun_hdplus.mp4') < got.indexOf('210_JVKE - Golden Hour (ft. The Sun) Lyric Video Magnum.mp4'));
  assert.ok(order(before.log).indexOf('sun_hdplus.mp4') > order(before.log).indexOf('210_JVKE - Golden Hour (ft. The Sun) Lyric Video Magnum.mp4'));
  // the videos no cue uses come last
  assert.deepEqual(got.slice(-6), ['010_Alexander_RCMUSIC_Intro_Slide.mp4', '999_EXTRA_1_Launch_silent.mp4', 'Anomaly_1.mp4',
    'Anomaly_2_Magnetic.mp4', 'ANOMALY_Solar_110_Original.mp4', '015_Heartbeat_Pulse.mp4']);
  // the heartbeat's track still jumps every queue
  assert.equal(got[0], 'heartbeat.m4a');
  assert.equal(order(before.log)[0], 'heartbeat.m4a');
});
