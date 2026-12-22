// The show's media fetched ahead and kept on this machine's disk across
// reloads (js/media-cache.js), as soon as a screen is in Presentation mode,
// one file at a time. What is fetched:
//   the slide videos (core/schema-slides.js SLIDE_FILES, ~744 MB);
//   the Sun at HD+, the top of Auto's ladder (~290 MB, HEVC where this
//     browser plays it, x264 otherwise; gpu/sun.js names it, registerSunFile);
//   the guided meditation's audio (~15 MB): every ambience recording, the
//     choir, the four drones, the heartbeat and the rotational hum's data;
//   each scene's files for the cues that use it (core/scenes.js assets: the
//     World's globe and a place's close-up levels), into the browser's
//     HTTP cache rather than Cache Storage (core/fetch-ahead.js says why).
// THE ORDER is the open Journey's (core/media-plan.js): a file goes at the
// first cue that needs it, earliest first, small before large within a
// cue, and the files no cue uses last. It is asked again before each file,
// so a Journey opened or changed mid-run reorders what is still to come.
// With no Journey open it is the old order: the slides in running order
// (core/slide-order.js), then the Sun, then the audio.
// The engine (the disk, the checks, the downloads, a status feed of every
// file: showMediaStatus) is core/fetch-ahead.js; this module gives it the
// app's lists and plays from what it keeps.
// A slide and the Sun play from a blob URL of their copy (showMediaSrc);
// the audio loaders read theirs through mediaFetch. A file not here yet
// streams as it always has. A blob URL takes the #t= media fragment like any
// other, so a slide's seek voice starts where it should.
//
// navigator.storage.persist() is asked once, so the browser does not evict
// the copies under pressure. The server's HTTP cache headers (max-age=0 on
// the slides) are no help across reloads, hence Cache Storage.
//
// CHANGED FILES. Each kind is checked its own way:
//   slides: the ETag is the file's SHA-256 ("sha256-<hex>", the media
//     manifest, tools/presentation-media-handler.mjs). Every load asks again
//     with it (If-None-Match): 304 keeps the copy, 200 is a changed file,
//     downloaded, hashed (crypto.subtle) and kept only if it matches.
//   the Sun: its name carries the render (sun_program_<date>_<frames>), so a
//     new render is a new file; R2 neither answers If-None-Match across
//     origins (the preflight is refused) nor shows its ETag. A copy on disk
//     is never asked about; a download is kept only if its bytes match its
//     Content-Length.
//   audio: the site's own ETag, asked about as the slides are; the bytes
//     checked against Content-Length.
// No network, or a server error, keeps the copy on disk. Files no longer in
// the show are deleted from disk. A server that sends no ETag (tools/
// serve.mjs, local dev, where the files are on this disk already) is
// fetched into memory only.
//
// The network pass waits its turn behind the music's own fetch ahead
// (js/load-order.js TURN.slides). The pass over the disk does not: it runs
// at once, so the Sun can wait for it (showMediaPending) and start on its
// copy rather than the network. FIRST jumps every queue: the heartbeat's
// track, among the first things a show plays, is checked or downloaded
// straight after the look at the disk, before the music and the slides. Only a screen in Presentation mode starts
// any of this (gpu/slides.js and gpu/sun.js), so a follower's phone never
// downloads the show; a file that fails is logged and skipped.
//
// The console says what each file is doing ([show-media]): from disk,
// unchanged, changed, its download every quarter of its bytes, its check,
// saved, and a total at the end.
//
// The Sun's and the audio's entries (with what each needs) are left in
// localStorage (OTHERS_KEY) once listed, so the downloads playground
// (playground/downloads.html), which cannot load the app's audio modules,
// shows the same list on this browser.
//
// A FOLLOWER (a phone in by the QR's ?follow= link) downloads none of the
// above. It streams the slide on screen as always, and gets the NEXT one
// ready: the broadcaster names it in its state (core/broadcast.js, ns, from
// its journey's next steps) and showMediaNext takes it, and once the phone's
// Sun is up (showMediaFollowerGo, main.js) that file is fetched whole into
// memory if it is FOLLOW_CAP or under, then plays from there when its cue
// lands; a bigger one streams. A newer name aborts a download still under
// way. The phone keeps the last few it fetched (FOLLOW_KEEP), never the
// one on screen given up.
//
// It gets the next cue's SCENE files ready the same way: the broadcaster
// names, per scene, what the next cue that differs needs (na in its state,
// core/media-plan.js sceneNeedsAhead: the World, the place the next flight
// goes to), and showMediaSceneNext fetches those files at this phone's
// sizes into the browser's cache, once its Sun is up, up to SCENE_CAP.
import { SLIDE_DIR, SLIDE_FILES, slideLabel } from '../core/schema-slides.js';
import { SLIDE_ORDER } from '../core/slide-order.js';
import { TURN, inTurn } from './load-order.js';
import { mediaCache, mediaFetch, absUrl } from './media-cache.js';
import { S } from './state.js';
import { createFetchAhead, SHOW_FIRST, OTHERS_KEY } from '../core/fetch-ahead.js';
import { mediaPlan, cueLabels, sceneFiles } from '../core/media-plan.js';
import { activeScenes, sceneById } from '../core/scenes.js';
import { MANIFEST_URL } from '../core/talk-files.js';

// Fetched before anything else, outside the turns (see above).
const FIRST = SHOW_FIRST;
const urls = new Map();   // absolute URL -> blob URL of the copy this page plays
let sunFile = null;       // { url, name } from gpu/sun.js
let started = false, diskDone = false;

const log = (...a) => console.log('[show-media]', ...a);
const mb = n => (n / 1048576).toFixed(1) + ' MB';
const secs = t0 => ((performance.now() - t0) / 1000).toFixed(1) + ' s';

// A blob URL now plays the file. The old one is never revoked: a slide or
// the Sun on screen may still be reading from it.
function use(url, blob) { urls.set(url, URL.createObjectURL(blob)); }

const engine = createFetchAhead({ log, warn: m => console.warn(m), keep: use, playable: url => urls.has(url) });

// The blob URL to play url from, or null while it is not here.
export function showMediaSrc(url) { return urls.get(absUrl(url)) || null; }
// True while the first look at the disk is still running (a fraction of a
// second): the Sun waits for it before choosing its source.
export function showMediaPending() { return started && !diskDone; }
// gpu/sun.js, at its creation: the remote URL of the Sun file to keep.
export function registerSunFile(url, name) { sunFile = { url: absUrl(url), name }; }
// The status feed (core/fetch-ahead.js): fn(status) on every change, for a
// view of what is ready (platform/media-status-panel.js). Returns the way
// to stop listening.
export function showMediaStatus(fn) { return engine.subscribe(fn); }
// Each cue's label, in the open Journey's order, for the same view.
export function showMediaCues() { const steps = journeySteps(); return cueLabels(steps, { slideLabel }); }

// ---------- the plan's inputs ----------
let journey = null;       // core/journey.js, once imported (on this page already)
let audioList = null;     // the audio's plan entries, once listed
let sizes = null;         // slide file -> bytes, from the media manifest

// A phone, for the sizes a scene asks for: as the World measures it.
const isPhone = () => {
  const ua = typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '';
  if (/iPhone|iPad|iPod|Android/i.test(ua)) return true;
  const sc = typeof screen !== 'undefined' ? screen : null;
  return !!(sc && Math.min(sc.width, sc.height) > 0 && Math.min(sc.width, sc.height) < 600);
};
function journeySteps() {
  if (!journey) return [];
  try {
    const n = journey.journeyCount(), out = [];
    for (let i = 0; i < n; i++) out.push(journey.journeyStepAt(i));
    return out;
  } catch (e) { return []; }
}
// The whole plan, as it stands now (core/media-plan.js).
function plan() {
  const steps = journeySteps();
  const slides = SLIDE_FILES.map(f => ({ file: f[0], label: f[1], url: absUrl(SLIDE_DIR + encodeURIComponent(f[0])),
    bytes: sizes && sizes.has(f[0]) ? sizes.get(f[0]) : undefined }));
  const others = FIRST.map(u => ({ url: absUrl(u), kind: 'audio', name: u, need: 'heartbeat', first: true }));
  if (sunFile) others.push({ url: sunFile.url, kind: 'sun', name: sunFile.name, need: 'sun', type: 'video/mp4', byName: true });
  if (audioList) for (const a of audioList) others.push(a);
  return mediaPlan({ steps, labels: cueLabels(steps, { slideLabel }), slides, slideOrder: SLIDE_ORDER, others,
    scenes: activeScenes(), env: { phone: isPhone(), S } });
}

// The audio, from their modules, imported only here, on the page in
// Presentation mode (js/ambience.js reaches for document as it loads).
async function listAudio() {
  try {
    const [amb, choir, piano] = await Promise.all([import('./ambience.js'), import('./choir.js'), import('./piano.js')]);
    const ext = piano.canOpus ? '.opus' : '.mp3';
    const list = amb.AMBIENCE_SOURCES.map(s => [s.path + ext, 'music']).concat(choir.choirFiles().map(u => [u, 'music']));
    try {
      const meta = await (await mediaFetch('audio/music/manifest.json')).json();
      for (const v of meta.versions) list.push([`audio/music/${v.file}.opus`, 'music']);
    } catch (e) { log('the drone list could not be read (' + (e && e.message ? e.message : e) + '); the drones are left to the music fetch'); }
    list.push(['audio/heartbeat.m4a', 'heartbeat'], ['audio/solar_wind_speed_hourly.u16', 'hum']);
    audioList = list.map(([u, need]) => ({ url: absUrl(u), kind: 'audio', name: u, need, type: '' }));
  } catch (e) {
    log('the meditation audio list could not be made (' + (e && e.message ? e.message : e) + '); the audio streams as before');
  }
  // for the playground, on this browser (see above)
  try {
    const keep = (sunFile ? [{ url: sunFile.url, kind: 'sun', name: sunFile.name, need: 'sun', type: 'video/mp4', byName: true }] : []).concat(audioList || []);
    localStorage.setItem(OTHERS_KEY, JSON.stringify({ at: Date.now(), others: keep }));
  } catch (e) { /* the playground lists less, that is all */ }
}
// The slides' sizes, for the order within a cue and the status's totals.
async function readSizes() {
  try {
    const m = await (await fetch(MANIFEST_URL)).json();
    const map = new Map();
    for (const v of m.videos) if (v && typeof v.file === 'string' && Number.isFinite(v.bytes)) map.set(v.file, v.bytes);
    sizes = map;
  } catch (e) { /* sizes learnt as each file comes */ }
}

// ---------- a follower's next slide (see A FOLLOWER above) ----------
const FOLLOW_CAP = 40 * 1048576;
const FOLLOW_KEEP = 3;
let slideOk = null;        // the show's file names, made on first use
let nextWant = '', nextCtl = null, nextFile = '', followerGo = false;
const kept = [];          // files fetched ahead, oldest first

// The broadcaster's next slide (a file name, or nothing).
export function showMediaNext(file) {
  if (!slideOk) slideOk = new Set(SLIDE_FILES.map(f => f[0]));
  if (typeof file !== 'string' || !slideOk.has(file) || file === nextWant) return;
  nextWant = file;
  if (followerGo) fetchNext();
}
// The phone's Sun is up (or gave up waiting): the next slide may come.
export function showMediaFollowerGo() {
  if (followerGo) return;
  followerGo = true;
  if (nextWant) fetchNext();
  if (sceneWant) fetchSceneNext();
}
async function fetchNext() {
  const file = nextWant, url = absUrl(SLIDE_DIR + encodeURIComponent(file));
  if (urls.has(url) || nextFile === file) return;
  if (nextCtl) { nextCtl.abort(); log('next slide: ' + nextFile + ' dropped, the show moved on'); }
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  nextCtl = ctl; nextFile = file;
  const t0 = performance.now();
  try {
    const r = await fetch(url, ctl ? { signal: ctl.signal } : {});
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const size = +r.headers.get('Content-Length') || 0;
    if (!size || size > FOLLOW_CAP) {
      if (ctl) ctl.abort();
      log(`next slide: ${file} is ${size ? mb(size) : 'of unknown size'}, over ${mb(FOLLOW_CAP)}; it streams when its cue lands`);
      return;
    }
    log(`next slide: ${file}: downloading ${mb(size)}`);
    const blob = await engine.download(r, 'next slide: ' + file, 'video/mp4');
    if (blob.size !== size) throw new Error('got ' + blob.size + ' bytes of ' + size);
    use(url, blob);
    kept.push(file);
    while (kept.length > FOLLOW_KEEP) {
      const old = kept[0], oldUrl = absUrl(SLIDE_DIR + encodeURIComponent(old));
      if (old === S.slideFile) break;   // on screen: kept until it is not
      kept.shift();
      const b = urls.get(oldUrl);
      urls.delete(oldUrl);
      if (b) URL.revokeObjectURL(b);
    }
    log(`next slide: ${file}: ready, ${mb(blob.size)} in ${secs(t0)}`);
  } catch (e) {
    if (!(e && e.name === 'AbortError')) console.warn('[show-media] next slide: ' + file + ' failed (' + (e && e.message ? e.message : e) + '); it streams when its cue lands');
  } finally {
    if (nextCtl === ctl) { nextCtl = null; nextFile = ''; }
  }
  // the show named another while this one came
  if (followerGo && nextWant !== file) fetchNext();
}

// ---------- a follower's next scene files (see A FOLLOWER above) ----------
// At most this many bytes per hint, and no one file over FOLLOW_CAP.
const SCENE_CAP = 24 * 1048576;
const SCENE_IDS_MAX = 8;
let sceneWant = '', sceneNa = null, sceneCtl = null;
const warmed = new Set();   // scene files this phone has fetched whole

// The broadcaster's next scene needs ({ [sceneId]: need }), or nothing.
export function showMediaSceneNext(na) {
  if (!na || typeof na !== 'object' || Array.isArray(na)) return;
  let key = '', k = 0;
  for (const id in na) {
    if (++k > SCENE_IDS_MAX) break;
    const v = na[id];
    if (typeof v === 'string' && v.length <= 64) key += id + '=' + v + ';';
  }
  if (!key || key === sceneWant) return;
  sceneWant = key; sceneNa = na;
  if (followerGo) fetchSceneNext();
}
async function fetchSceneNext() {
  const want = sceneWant, na = sceneNa;
  if (sceneCtl) sceneCtl.abort();
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  sceneCtl = ctl;
  const env = { phone: isPhone(), S };
  const files = [];
  let k = 0;
  for (const id in na) {
    if (++k > SCENE_IDS_MAX) break;
    const sc = sceneById(id), need = na[id];
    if (!sc || !sc.assets || typeof need !== 'string' || need.length > 64) continue;
    for (const f of sceneFiles(sc, need, env)) files.push(f);
  }
  const t0 = performance.now(), missing = new Set();
  let bytes = 0, got = 0;
  try {
    for (const f of files) {
      if (sceneWant !== want) return;
      if (warmed.has(f.url)) continue;
      if (f.after && missing.has(f.after)) { missing.add(f.url); continue; }
      const r = await fetch(f.url, ctl ? { signal: ctl.signal } : {});
      if (r.status === 404) { missing.add(f.url); continue; }
      if (!r.ok) continue;
      const size = +r.headers.get('Content-Length') || 0;
      if (size > FOLLOW_CAP || bytes + size > SCENE_CAP) {
        if (ctl) ctl.abort();
        log(`next scene: ${f.url.split('/').slice(-3).join('/')} would pass ${mb(SCENE_CAP)}; the rest loads when its cue lands`);
        return;
      }
      await r.arrayBuffer();
      bytes += size; got++;
      warmed.add(f.url);
    }
    if (got) log(`next scene: ${got} files ready (${mb(bytes)} in ${secs(t0)})`);
  } catch (e) {
    if (!(e && e.name === 'AbortError')) console.warn('[show-media] next scene: ' + (e && e.message ? e.message : e) + '; its files load when its cue lands');
  } finally {
    if (sceneCtl === ctl) sceneCtl = null;
  }
}

async function run() {
  const t0 = performance.now();
  const cache = await mediaCache();
  if (!cache) console.warn('[show-media] no Cache Storage here; the show is kept in memory only');
  else if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().then(ok => log('persistent storage ' + (ok ? 'granted' : 'not granted (the browser may evict under disk pressure)')), () => {});
  }
  // the open Journey's steps (the module is on this page already)
  try { journey = await import('../core/journey.js'); } catch (e) { journey = null; }

  // The disk, at once: every slide and the Sun already here play from it.
  engine.setPhase('disk');
  const videos = plan().filter(it => it.kind === 'slide' || it.kind === 'sun');
  const onDisk = await engine.look(cache, videos);
  diskDone = true;
  log(`${onDisk.size} of ${videos.length} videos on disk and ready` + (sunFile && onDisk.has(sunFile.url) ? ' (the Sun among them)' : ''));

  // The first files, at once, ahead of every turn.
  const firstItems = FIRST.map(u => ({ url: absUrl(u), name: u, kind: 'audio', type: '' }));
  const first = new Set(firstItems.map(it => it.url));
  engine.setPhase('first');
  await engine.first(cache, firstItems);

  // Then the network, in its turn.
  engine.setPhase('waiting for the music');
  await inTurn(TURN.slides, async () => {
    await listAudio();
    await readSizes();
    await engine.network(cache, plan, onDisk, first, t0, { tidy: true });
  });
}

// Idempotent: the first call starts the run, every later one is a no-op.
export function showMediaStart() {
  if (started) return;
  started = true;
  if (typeof fetch !== 'function' || typeof URL.createObjectURL !== 'function') { diskDone = true; return; }
  run().catch(e => { diskDone = true; console.warn('[show-media] stopped: ' + (e && e.message ? e.message : e)); });
}
