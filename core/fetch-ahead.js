// The fetch ahead's engine: one file at a time, in the order it is handed
// (core/media-plan.js), kept on this machine's disk (Cache Storage,
// core/media-cache.js) where the server lets it be checked, and a status
// feed of every file for anyone who wants to show it (platform/
// media-status-panel.js). js/show-media.js runs it for the app on a
// Presentation screen; playground/downloads.html runs the same code on a
// page of its own. It imports nothing: the cache, the page's way of playing
// a file and the log are handed in, so it never reaches the app.
//
// The steps, in the order a run takes them (js/show-media.js run):
//   look(cache, items)     the disk, at once: every item already there is
//                          ready, and handed to keep() (a slide or the Sun
//                          then plays from its copy)
//   first(cache, items)    the files that jump every queue (FIRST, the
//                          heartbeat's track): checked or downloaded now
//   network(cache, plan, onDisk, firstSet, t0, opt)
//                          the rest, in the plan's order, which is asked
//                          for again before each file, so a Journey changed
//                          mid-run reorders what is still to come
//
// CHANGED FILES, each kind its own way (unchanged from js/show-media.js):
//   a slide: the ETag is the file's SHA-256 ("sha256-<hex>", the media
//     manifest, tools/presentation-media-handler.mjs). Every load asks
//     again with it (If-None-Match): 304 keeps the copy, 200 is a changed
//     file, downloaded, hashed (crypto.subtle) and kept only if it matches.
//   byName (the Sun): a new version is a new name, so a copy on disk is
//     never asked about; a download is kept only if its bytes match its
//     Content-Length.
//   audio: the site's own ETag, asked about as the slides are; the bytes
//     checked against Content-Length.
//   a scene's file (kind 'scene', core/scenes.js assets): fetched as the
//     scene itself will fetch it (a plain fetch), read whole, and left in
//     the browser's HTTP cache for the scene to ask for. Not in Cache
//     Storage: the scene's loaders call fetch and must work unchanged, and
//     the files are small next to the videos. On the live site they carry
//     an ETag and max-age=0 (_headers), so the scene's own request is a
//     304; tools/serve.mjs sends no-store, so locally they are not kept
//     (and are on this disk anyway). A 404 is a file not there yet, which
//     the scene skips too; a file whose `after` is missing is skipped.
// No network, or a server error, keeps the copy on disk. A server that
// sends no ETag (tools/serve.mjs) has its slides kept in memory only.
//
// THE STATUS FEED. subscribe(fn) calls fn(status) when a file changes
// state, and as a download moves, at most every PROGRESS_MS; nothing is
// done for it while nobody listens. status: { phase, paused, items (the
// plan, in order), recs (url -> { state, got, bytes, where, note }) },
// state being 'waiting', 'fetching', 'ready', 'failed', 'absent' (not on
// the server) or 'skipped'. The same object is handed every time.
//
// pause(), resume() and setRate(bytesPerSecond) are for the playground:
// a pause holds between two chunks of a download, and a rate paces the
// reading of each, which slows the connection under it. The app never
// calls them, and a download then reads exactly as it always has.

// Fetched before anything else, outside the turns (js/show-media.js).
export const SHOW_FIRST = ['audio/heartbeat.m4a'];
// Where js/show-media.js leaves the Sun's and the audio's entries (with
// what each needs) once it has listed them, for the downloads playground,
// which cannot load the app's audio modules: { at, others: [...] }.
export const OTHERS_KEY = 'signal.showMedia.others';

const PROGRESS_MS = 150;
const mb = n => (n / 1048576).toFixed(1) + ' MB';
const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const secs = t0 => ((clock() - t0) / 1000).toFixed(1) + ' s';
const errText = e => (e && e.message ? e.message : e);

const shaOf = etag => {
  const m = /^(?:W\/)?"sha256-([0-9a-f]{64})"$/.exec(etag || '');
  return m ? m[1] : null;
};
async function sha256Hex(blob) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  let s = '';
  for (let i = 0; i < d.length; i++) s += (d[i] < 16 ? '0' : '') + d[i].toString(16);
  return s;
}

// opt: { log, warn, keep(url, blob) (or none: nothing is held in memory),
//        playable(url) (counted as on this machine at the end) }
export function createFetchAhead(opt) {
  const o = opt || {};
  const log = o.log || (() => {});
  const warn = o.warn || (() => {});
  const keep = typeof o.keep === 'function' ? o.keep : null;
  const subs = new Set();
  const recs = new Map();
  const status = { phase: 'idle', paused: false, items: [], recs };
  const playable = typeof o.playable === 'function' ? o.playable : url => { const r = recs.get(url); return !!r && r.state === 'ready'; };
  let rate = 0, nextAt = 0, wake = null;
  let queued = false, timer = null;

  // ---------- the status feed ----------
  function flush() {
    queued = false;
    if (timer) { clearTimeout(timer); timer = null; }
    for (const f of subs) { try { f(status); } catch (e) { /* a listener's fault is its own */ } }
  }
  function emit(soon) {
    if (!subs.size) return;
    if (soon) { if (!queued) { queued = true; Promise.resolve().then(flush); } return; }
    if (!timer && !queued) timer = setTimeout(flush, PROGRESS_MS);
  }
  function rec(url) {
    let r = recs.get(url);
    if (!r) { r = { state: 'waiting', got: 0, bytes: null, where: '', note: '' }; recs.set(url, r); }
    return r;
  }
  function mark(url, fields) { Object.assign(rec(url), fields); emit(true); }
  function setItems(list) {
    status.items = Array.isArray(list) ? list : [];
    for (const it of status.items) { const r = rec(it.url); if (r.bytes === null && Number.isFinite(it.bytes)) r.bytes = it.bytes; }
    emit(true);
  }
  function setPhase(p) { status.phase = p; emit(true); }

  // ---------- the playground's hands ----------
  async function gate(n) {
    while (status.paused) await new Promise(r => { wake = r; });
    if (rate > 0) {
      const t = clock();
      nextAt = Math.max(nextAt, t) + n / rate * 1000;
      const wait = nextAt - t;
      if (wait > 4) await new Promise(r => setTimeout(r, wait));
    }
  }
  function pause() { status.paused = true; emit(true); }
  function resume() { status.paused = false; const w = wake; wake = null; if (w) w(); emit(true); }
  function setRate(bps) { rate = bps > 0 ? bps : 0; nextAt = 0; }

  // The body of a 200, read with a print every quarter of its bytes. url
  // (optional) is the file whose progress the feed shows.
  async function download(r, tag, type, url) {
    const total = +r.headers.get('Content-Length') || 0;
    const rc = url ? rec(url) : null;
    if (rc) { rc.state = 'fetching'; rc.got = 0; if (total) rc.bytes = total; emit(true); }
    if (!r.body || !total) return r.blob();
    const reader = r.body.getReader(), chunks = [];
    let got = 0, quarter = 1;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      while (quarter < 4 && got >= total * quarter / 4) {
        log(`${tag}: ${quarter * 25}% (${mb(got)} of ${mb(total)})`);
        quarter++;
      }
      if (rc) { rc.got = got; emit(false); }
      if (status.paused || rate > 0) await gate(value.length);
    }
    return new Blob(chunks, { type });
  }

  // One file: asked about again if it is on disk (by-name ones are not),
  // downloaded if new or changed, checked, and saved. Returns the bytes
  // downloaded.
  async function syncOne(cache, it, tag, onDisk) {
    if (onDisk && it.byName) { log(`${tag}: on disk`); mark(it.url, { state: 'ready', where: 'disk' }); return 0; }
    const savedTag = onDisk ? onDisk.headers.get('ETag') : null;
    const t0 = clock();
    let r;
    try {
      // no-store: the HTTP cache would answer before the server could
      r = await fetch(it.url, { cache: 'no-store', headers: savedTag ? { 'If-None-Match': savedTag } : {} });
    } catch (e) {
      if (onDisk) { log(`${tag}: no network, using the copy on disk`); mark(it.url, { state: 'ready', where: 'disk', note: 'no network to check it' }); return 0; }
      throw e;
    }
    if (r.status === 304) {
      if (it.kind !== 'audio') log(`${tag}: unchanged on the server`);
      mark(it.url, { state: 'ready', where: 'disk', note: '' });
      return 0;
    }
    if (!r.ok) {
      if (onDisk) { log(`${tag}: server said ${r.status}, using the copy on disk`); mark(it.url, { state: 'ready', where: 'disk', note: 'the server said ' + r.status }); return 0; }
      throw new Error('HTTP ' + r.status);
    }
    log(onDisk ? `${tag}: CHANGED on the server, downloading the new one` : `${tag}: downloading`);
    const blob = await download(r, tag, it.type || r.headers.get('Content-Type') || '', it.url);
    const etag = r.headers.get('ETag'), sha = shaOf(etag);
    const want = +r.headers.get('Content-Length') || 0;
    if (sha) {
      const got = await sha256Hex(blob);
      if (got !== sha) throw new Error('hash mismatch: expected ' + sha.slice(0, 12) + '…, got ' + got.slice(0, 12) + '…; not kept');
      log(`${tag}: hash checks (sha256 ${sha.slice(0, 12)}…)`);
    } else if (want && blob.size !== want) {
      throw new Error('got ' + blob.size + ' bytes of ' + want + '; not kept');
    }
    if (it.kind !== 'audio' && keep) keep(it.url, blob);
    let where = 'in memory only (the server sends no tag)', at = keep && it.kind !== 'audio' ? 'memory' : 'not kept';
    if (cache && (etag || it.byName)) {
      try {
        const headers = { 'Content-Length': String(blob.size) };
        if (blob.type) headers['Content-Type'] = blob.type;
        if (etag) headers.ETag = etag;
        await cache.put(it.url, new Response(blob, { headers }));
        where = 'saved to disk'; at = 'disk';
      } catch (e) {
        where = 'in memory only (saving to disk failed: ' + errText(e) + ')';
      }
    }
    if (it.kind === 'audio' && where !== 'saved to disk') where = 'not kept (the loader fetches it as before)';
    if (!keep && at !== 'disk' && it.kind !== 'audio') where = 'not kept (this page plays nothing)';
    log(`${tag}: done, ${mb(blob.size)} in ${secs(t0)}, ${where}`);
    mark(it.url, { state: 'ready', where: at, got: blob.size, bytes: blob.size, note: at === 'disk' ? '' : where });
    return blob.size;
  }

  // A scene's file, into the browser's HTTP cache (see the top).
  async function warmOne(it, tag) {
    const pre = it.after ? recs.get(it.after) : null;
    if (pre && (pre.state === 'absent' || pre.state === 'failed' || pre.state === 'skipped')) {
      mark(it.url, { state: 'skipped', note: 'what it belongs with is not on the server' });
      return 0;
    }
    const t0 = clock();
    const r = await fetch(it.url);
    if (r.status === 404) {
      log(`${tag}: not on the server (the scene goes without it too)`);
      mark(it.url, { state: 'absent', note: 'not on the server' });
      return 0;
    }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const kept = !/no-store/i.test(r.headers.get('Cache-Control') || '');
    const blob = await download(r, tag, '', it.url);
    log(`${tag}: done, ${mb(blob.size)} in ${secs(t0)}, ` + (kept ? 'in the browser\'s cache for the scene' : 'not kept (the server says no-store; the scene fetches it again)'));
    mark(it.url, { state: 'ready', where: kept ? 'browser cache' : 'not kept', got: blob.size, bytes: blob.size,
      note: kept ? '' : 'the server says no-store' });
    return blob.size;
  }

  // The disk, at once: every item already there is ready (and kept). A
  // scene's file is looked for in the browser's HTTP cache without going
  // to the network (only-if-cached); the app's own look never has one.
  async function look(cache, list) {
    const onDisk = new Map();
    for (const it of list) {
      if (it.kind !== 'scene') continue;
      try {
        const r = await fetch(it.url, { cache: 'only-if-cached', mode: 'same-origin' });
        if (r.ok) { mark(it.url, { state: 'ready', where: 'browser cache', bytes: +r.headers.get('Content-Length') || null }); if (r.body) r.body.cancel(); }
      } catch (e) { /* not there: fetched in its turn */ }
    }
    if (cache) {
      for (const it of list) {
        if (it.kind === 'scene') continue;
        try {
          const hit = await cache.match(it.url);
          if (hit) {
            onDisk.set(it.url, hit);
            if (keep) keep(it.url, await hit.clone().blob());
            const r = rec(it.url), len = +hit.headers.get('Content-Length');
            r.state = 'ready'; r.where = 'disk'; if (len > 0) { r.bytes = len; r.got = len; }
            emit(true);
          }
        } catch (e) { /* unreadable: fetched afresh later */ }
      }
    }
    return onDisk;
  }

  // The first files, at once, ahead of every turn.
  async function first(cache, list) {
    for (const it of list) {
      const tag = 'first: ' + it.name;
      let hit = null;
      if (cache) { try { hit = (await cache.match(it.url)) || null; } catch (e) { /* fetched afresh */ } }
      if (hit) mark(it.url, { state: 'ready', where: 'disk' });
      try {
        const got = await syncOne(cache, it, tag, hit);
        if (!got) log(`${tag}: ${hit ? 'on disk' : 'not kept'}`);
      } catch (e) {
        warn('[show-media] ' + tag + ' failed (' + errText(e) + '); it streams as before');
        mark(it.url, hit ? { state: 'ready', where: 'disk', note: 'its check failed' } : { state: 'failed', note: String(errText(e)) });
      }
    }
  }

  // The rest, in the plan's order. plan() returns the whole plan (the
  // first files included, skipped here); it is asked again before each
  // file. opt.tidy: delete from disk what is no longer in the show.
  async function network(cache, plan, onDisk, firstSet, t0, opt2) {
    const tidy = !!(opt2 && opt2.tidy);
    const now0 = plan();
    setItems(now0);
    const items = now0.filter(it => !firstSet.has(it.url));
    const n = items.length;
    if (cache) {
      for (const it of items) {
        if (it.kind !== 'audio' || onDisk.has(it.url)) continue;
        try { const hit = await cache.match(it.url); if (hit) { onDisk.set(it.url, hit); mark(it.url, { state: 'ready', where: 'disk' }); } } catch (e) { /* fetched afresh */ }
      }
      if (tidy) {
        const want = new Set(items.map(it => it.url).concat([...firstSet]));
        try {
          for (const req of await cache.keys()) {
            if (want.has(req.url)) continue;
            await cache.delete(req);
            log('cleared from disk (no longer in the show): ' + req.url);
          }
        } catch (e) { /* tidying only */ }
      }
    }
    const count = k => items.filter(it => it.kind === k).length;
    const nScene = count('scene'), hasSun = count('sun') > 0;
    log(`checking ${n} files with the server: ${count('slide')} slides, ${hasSun ? 'the Sun, ' : ''}${n - count('slide') - (hasSun ? 1 : 0) - nScene} audio` +
      (nScene ? `, ${nScene} scene files` : ''));
    setPhase('network');
    let bytes = 0, ready = 0, i = 0;
    const done = new Set();
    for (;;) {
      while (status.paused) await new Promise(r => { wake = r; });
      const cur = i === 0 ? now0 : plan();
      if (cur !== status.items) setItems(cur);
      let it = null;
      for (let k = 0; k < cur.length; k++) {
        const x = cur[k];
        if (!done.has(x.url) && !firstSet.has(x.url)) { it = x; break; }
      }
      if (!it) break;
      done.add(it.url);
      const tag = `${++i}/${Math.max(n, i)} ${it.name}`;
      if (it.kind === 'scene') {
        try { bytes += await warmOne(it, tag); }
        catch (e) { warn('[show-media] ' + tag + ' failed (' + errText(e) + '); the scene fetches it itself'); mark(it.url, { state: 'failed', note: String(errText(e)) }); }
        if (rec(it.url).state === 'ready') ready++;
        continue;
      }
      try { bytes += await syncOne(cache, it, tag, onDisk.get(it.url) || null); }
      catch (e) {
        warn('[show-media] ' + tag + ' failed (' + errText(e) + ')' +
          (onDisk.has(it.url) ? '; using the copy on disk' : '; it streams as before'));
        mark(it.url, onDisk.has(it.url) ? { state: 'ready', where: 'disk', note: 'its check failed' } : { state: 'failed', note: String(errText(e)) });
      }
      if (it.kind === 'audio' ? (cache && await cache.match(it.url)) : playable(it.url)) ready++;
    }
    log(`all done: ${ready} of ${Math.max(n, i)} on this machine, ${mb(bytes)} downloaded, ${secs(t0)}`);
    setPhase('done');
  }

  // Every copy in the cache deleted (the playground's "forget"). Returns
  // how many went.
  async function forget(cache) {
    let gone = 0;
    if (cache) {
      for (const req of await cache.keys()) { if (await cache.delete(req)) gone++; }
    }
    for (const r of recs.values()) { r.state = 'waiting'; r.got = 0; r.where = ''; r.note = ''; }
    emit(true);
    return gone;
  }

  return {
    look, first, network, download, forget, setItems, setPhase,
    subscribe(fn) { subs.add(fn); emit(true); return () => subs.delete(fn); },
    status: () => status,
    pause, resume, setRate
  };
}
