// The platform: the only file in v1 that touches window, document, localStorage
// or DOM events (navigator.gpu is the one exception, and it lives in
// gpu/engine.js). Everything above this layer works in CSS pixels and a
// small set of pooled input events; this is where those numbers come from,
// and where the handful of DOM writes v1 is allowed to make (a
// clipboard-fallback textarea, the one fatal-message paragraph, and on a
// touch screen the hidden input that raises the phone's keyboard,
// platform/soft-keyboard.js) live.
//
// It is also where images are decoded. loadImagePixels(url) fetches an image
// (url relative to the page, which lives at the site root),
// decodes it with createImageBitmap, and reads it back through a scratch
// OffscreenCanvas, resolving to { width, height, data } where data is the
// Uint8ClampedArray of straight-alpha RGBA rows. The GPU layer builds its
// own textures from that, so it never needs fetch or a canvas of its own.
//
// onStorage(fn) reports writes made by OTHER tabs or windows of the same
// origin (v0 included) to any localStorage key, as fn(key, newValue), where
// newValue is the stored string or null if the key was removed. A tab never
// hears its own writes. key is null when another tab cleared the whole
// store; that is passed on as it is and every listener here ignores it.

//
// A few pieces are exported on their own (the key and gesture guards, the
// clipboard, fullscreen, the fatal message and the long-task watch), because
// in worker mode the page keeps only a thin shell around the canvas
// (platform/worker-bridge.js) that needs exactly these, with the same
// behaviour, while the engine and this file's createPlatform are not used on
// the page at all.
import { createInputQueue } from './input-queue.js';
import { startPageEnergy, pageEnergyText } from './energy-page.js';
import { softKeyboardWanted, createSoftKeyboard, createKeyboardLink } from './soft-keyboard.js';
import { settingsFile, saveJsonFile } from './settings-file.js';
import { displayListenScreen, displaySampleScreen } from '../js/display-watch.js';

export const GUARDED_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab']);

// The canvas is the only thing on this page that can hold focus, so keys
// count whether it has focus or nothing does. On a fresh load focus sits on
// the body until something is clicked, and requiring the canvas meant the
// space bar did nothing until then. The only elements that can legitimately
// take keys away are the clipboard fallback's momentary textarea and, while a
// field is typed in on a touch screen, the soft keyboard's input. meta/ctrl
// combinations are left alone so the browser's own shortcuts keep working.
export function canvasOwnsKeys(canvas) {
  const a = document.activeElement;
  return !a || a === canvas || a === document.body || a === document.documentElement;
}

// ---------- gesture guards ----------
export function guardGestures(canvas) {
  // No context menu over the field, except while developing locally, where
  // right-click Inspect is the fastest way into the console.
  const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  canvas.addEventListener('contextmenu', e => { if (!LOCAL) e.preventDefault(); });
  // Safari's pinch-zoom gesture events; harmless no-ops to register anywhere
  // that doesn't ship them.
  canvas.addEventListener('gesturestart', e => e.preventDefault());
  canvas.addEventListener('gesturechange', e => e.preventDefault());
  canvas.addEventListener('gestureend', e => e.preventDefault());
  // touch-action:none in the page CSS already keeps a double tap from zooming
  // on a compliant browser; this is the belt-and-suspenders fallback for the
  // ones that still fire it anyway.
  let lastTouchEnd = 0;
  canvas.addEventListener('touchend', e => {
    const now = Date.now();
    if (now - lastTouchEnd < 350) e.preventDefault();
    lastTouchEnd = now;
  }, { passive: false });
}

// ---------- sizing ----------
// Reports the canvas's size as apply(pxW, pxH, dpr, cssW, cssH), unrounded,
// on every change the browser observes.
// devicePixelContentBoxSize reports the box the compositor actually paints
// in real device pixels, which is the only way to size a canvas without a
// fractional-DPR blur at zoom levels other than 100%. Where a browser
// doesn't report it (Safari, at the time of writing), contentBoxSize times
// devicePixelRatio is a frame less exact but never off by more than rounding.
// ---------- visibility ----------
// Calls fn(visible) once per change of whether the page can be seen, and
// returns a read of the current answer. visibilitychange is the usual word,
// but iOS sometimes never sends it, so pagehide and freeze also count as
// gone (held until pageshow, resume or a visible visibilitychange says the
// page is back), and a once-a-second look at document.hidden catches any
// change no event told of. A hidden page's timers are throttled, which only
// slows a check that has nothing to catch.
export function watchVisibility(fn) {
  let visible = !document.hidden, gone = false;
  const tell = v => { if (v !== visible) { visible = v; fn(v); } };
  const check = () => { if (!gone) tell(!document.hidden); };
  const back = () => { gone = false; check(); };
  const away = () => { gone = true; tell(false); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) gone = false; check(); });
  window.addEventListener('pagehide', away);
  window.addEventListener('pageshow', back);
  document.addEventListener('freeze', away);
  document.addEventListener('resume', back);
  setInterval(check, 1000);
  return () => visible;
}

export function watchCanvasSize(canvas, apply) {
  try {
    const ro = new ResizeObserver(entries => {
      const e = entries[0];
      const dpr = window.devicePixelRatio || 1;
      const cssW = e.contentRect.width, cssH = e.contentRect.height;
      const dpBox = e.devicePixelContentBoxSize && e.devicePixelContentBoxSize[0];
      if (dpBox) {
        apply(dpBox.inlineSize, dpBox.blockSize, dpr, cssW, cssH);
      } else {
        const cbs = e.contentBoxSize
          ? (Array.isArray(e.contentBoxSize) ? e.contentBoxSize[0] : e.contentBoxSize)
          : null;
        const w = cbs ? cbs.inlineSize : e.contentRect.width;
        const h = cbs ? cbs.blockSize : e.contentRect.height;
        apply(w * dpr, h * dpr, dpr, cssW, cssH);
      }
    });
    ro.observe(canvas, { box: 'device-pixel-content-box' });
  } catch {
    // A browser that throws on the device-pixel-content-box hint (Safari, at
    // the time of writing) needs its own observer entirely, not a branch
    // inside the callback above: the option is rejected at observe() time.
    const ro = new ResizeObserver(entries => {
      const e = entries[0];
      const dpr = window.devicePixelRatio || 1;
      const cssW = e.contentRect.width, cssH = e.contentRect.height;
      apply(cssW * dpr, cssH * dpr, dpr, cssW, cssH);
    });
    ro.observe(canvas);
  }
}

// ---------- clipboard ----------
// iOS lets a page write the clipboard only inside the user's own gesture,
// and a copy chip learns of its click a frame after the finger lifts (the
// frame reads the queued input), so its write would always land outside it.
// So while a copy chip is held the page is told (armClipboard, from the UI
// build), and the lift itself starts a clipboard write whose text is still
// a promise; the chip's click, a frame later, hands that promise its text
// through clipboardWrite. A lift that never becomes a click (the finger slid
// off) lets the promise lapse, and that write fails quietly.
const COPY_LAPSE_MS = 3000;
let copyArmed = false, copyListening = false, pendingCopy = null;
function onCopyLift() {
  if (!copyArmed || pendingCopy) return;
  copyArmed = false;
  let give = null, lapse = null;
  const text = new Promise((res, rej) => { give = res; lapse = rej; });
  let write;
  try {
    write = navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(t => new Blob([t], { type: 'text/plain' })) })]);
  } catch (e) { return; }
  write.catch(() => {});
  const p = { give, write, timer: 0 };
  p.timer = setTimeout(() => { if (pendingCopy === p) pendingCopy = null; lapse(new Error('no copy followed the lift')); }, COPY_LAPSE_MS);
  pendingCopy = p;
}
export function armClipboard(on) {
  if (typeof ClipboardItem !== 'function' || !navigator.clipboard || !navigator.clipboard.write) return;
  copyArmed = !!on;
  if (!copyListening) {
    copyListening = true;
    window.addEventListener('pointerup', onCopyLift, true);
    window.addEventListener('touchend', onCopyLift, true);
  }
}

export function clipboardWrite(text) {
  if (pendingCopy) {
    const p = pendingCopy;
    pendingCopy = null;
    clearTimeout(p.timer);
    p.give(text);
    // Refused anyway (a browser without promised clipboard items): the plain
    // write, which works wherever the page has focus.
    return p.write.catch(() => navigator.clipboard.writeText(text));
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text);
  }
  // Older WebKit and any page not in a secure context lose the async API;
  // the textarea is created, used and removed within the same turn, so it
  // never becomes a second piece of on-screen DOM.
  return new Promise((resolve, reject) => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.left = '-1000px';
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    try {
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) resolve(); else reject(new Error('copy failed'));
    } catch (err) {
      document.body.removeChild(ta);
      reject(err);
    }
  });
}

// ---------- a new tab ----------
// A popup blocker lets a page open a tab only inside the user's own gesture,
// and a link row (the drawer's Links) learns of its click a frame after the
// lift, outside it (and, run in the engine worker, in a message from it).
// So, as the clipboard does above: while a link row is held the page is told
// its address (armOpen, from the UI build), and the lift itself opens the
// tab. The row's click a frame later asks openTab for the same address,
// finds it opened on the lift and opens nothing more. A click no armed lift
// came before (a tap shorter than a frame) opens it there and then, which a
// strict browser may block. The tab never gets this page as its opener.
let openArmed = null, openListening = false, openedOnLift = null;
function onOpenLift() {
  if (!openArmed) return;
  const url = openArmed;
  openArmed = null;
  openedOnLift = url;
  window.open(url, '_blank', 'noopener');
}
export function armOpen(url) {
  openArmed = url || null;
  // a new hold: a lift that never became its click is forgotten
  if (openArmed) openedOnLift = null;
  if (!openListening) {
    openListening = true;
    window.addEventListener('pointerup', onOpenLift, true);
    window.addEventListener('touchend', onOpenLift, true);
  }
}
export function openTab(url) {
  if (openedOnLift === url) { openedOnLift = null; return; }
  window.open(url, '_blank', 'noopener');
}

// ---------- fullscreen ----------
// Ported from v0/js/ui.js: the same three-name fallback chain, because a
// plain optional-chained requestFullscreen quietly does nothing on the
// browsers that only ship the prefixed form.
const FS_REQUEST = ['requestFullscreen', 'webkitRequestFullscreen', 'webkitRequestFullScreen'];
const FS_EXIT = ['exitFullscreen', 'webkitExitFullscreen', 'webkitCancelFullScreen'];

export function fsElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}
function fullscreenAvailable() {
  const el = document.documentElement;
  if (!FS_REQUEST.some(m => typeof el[m] === 'function')) return false;
  const flag = document.fullscreenEnabled ?? document.webkitFullscreenEnabled;
  return flag !== false;
}
export function toggleFullscreen() {
  if (!fullscreenAvailable()) return false;
  const el = document.documentElement;
  try {
    if (!fsElement()) {
      const m = FS_REQUEST.find(n => typeof el[n] === 'function');
      const r = m === 'requestFullscreen' ? el[m]({ navigationUI: 'hide' }) : el[m]();
      Promise.resolve(r).catch(() => {});
    } else {
      const m = FS_EXIT.find(n => typeof document[n] === 'function');
      if (m) Promise.resolve(document[m]()).catch(() => {});
    }
  } catch { return false; }
  return true;
}

// ---------- fatal message ----------
// The one other allowed DOM write: used only when WebGPU itself is
// unavailable, so there is nothing left for the canvas to draw with.
export function showMessage(text) {
  document.body.innerHTML = '';
  const div = document.createElement('div');
  div.textContent = text;
  div.style.cssText =
    'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;' +
    'background:#000;color:#8b97a3;font:15px ui-sans-serif,-apple-system,system-ui,sans-serif;' +
    'text-align:center;padding:24px;box-sizing:border-box;';
  document.body.appendChild(div);
}

// ---------- image decoding ----------
// Straight alpha and no colour conversion on the way in: callers that
// clean or premultiply the pixels want the file's own numbers. The 2D
// canvas stores premultiplied internally, so the lowest-alpha texels come
// back slightly quantised; nothing that reads this depends on those.
export async function loadImagePixels(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('image fetch failed (' + res.status + '): ' + url);
  return decodeBlob(await res.blob());
}

async function decodeBlob(blob) {
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const w = bmp.width, h = bmp.height;
  let cv;
  if (typeof OffscreenCanvas === 'function') {
    cv = new OffscreenCanvas(w, h);
  } else {
    cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
  }
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  if (!ctx) { if (bmp.close) bmp.close(); throw new Error('no 2d context to decode ' + url); }
  ctx.drawImage(bmp, 0, 0);
  if (bmp.close) bmp.close();
  const img = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, data: img.data };
}

// ---------- baked images ----------
// An image that is only ever used after a long pass over its pixels (the
// kaleidoscope's atlases: repacked, colour-bled, premultiplied) keeps the
// finished result in IndexedDB, so a later visit skips the decode and the
// pass and goes straight to the GPU. loadImageBaked(url, tag, build) fetches
// the file (the HTTP cache answers it), takes a SHA-256 of its bytes, and
// looks for a record under tag + url with that same digest. A hit returns
// the stored value as it is. A miss decodes the file, awaits build(img),
// which returns the value to keep (any structured-cloneable object) or null
// for "abandoned", and stores it. One record per tag + url, so a sheet
// changed in place replaces its old bake rather than piling up beside it.
// Raise the tag when the pass itself changes. Anything unavailable (no
// IndexedDB, no crypto.subtle, a full quota) just means no caching: the
// value is built every time, as it was before.
const BAKE_DB = 'signal-baked-images', BAKE_STORE = 'baked';
let bakeDb = null;
function bakeOpen() {
  if (!bakeDb) {
    bakeDb = new Promise(resolve => {
      try {
        const rq = indexedDB.open(BAKE_DB, 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore(BAKE_STORE);
        rq.onsuccess = () => resolve(rq.result);
        rq.onerror = rq.onblocked = () => resolve(null);
      } catch (e) { resolve(null); }
    });
  }
  return bakeDb;
}
async function bakeRead(key) {
  const db = await bakeOpen();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const rq = db.transaction(BAKE_STORE).objectStore(BAKE_STORE).get(key);
      rq.onsuccess = () => resolve(rq.result || null);
      rq.onerror = () => resolve(null);
    } catch (e) { resolve(null); }
  });
}
async function bakeWrite(key, rec) {
  const db = await bakeOpen();
  if (!db) return;
  await new Promise(resolve => {
    try {
      const tx = db.transaction(BAKE_STORE, 'readwrite');
      tx.objectStore(BAKE_STORE).put(rec, key);
      tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
    } catch (e) { resolve(); }
  });
}
async function digestOf(blob) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    let s = '';
    for (const b of new Uint8Array(buf)) s += b.toString(16).padStart(2, '0');
    return s;
  } catch (e) { return ''; }
}
export async function loadImageBaked(url, tag, build) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('image fetch failed (' + res.status + '): ' + url);
  const blob = await res.blob();
  const digest = await digestOf(blob);
  const key = tag + '|' + url;
  if (digest) {
    const rec = await bakeRead(key);
    if (rec && rec.digest === digest) return rec.value;
  }
  const value = await build(await decodeBlob(blob));
  if (value && digest) await bakeWrite(key, { digest, value });
  return value;
}

// Main-thread long tasks over the last five seconds, for diagnostics. The
// strobe's rAF intervals cannot see a stall on this thread that happens
// between frames; this can. Chrome only; elsewhere it reads unavailable.
// Returns the summary function; the observer starts at the call.
export function watchLongTasks() {
  const longTasks = [];
  let longTaskSupported = false;
  try {
    longTaskSupported = typeof PerformanceObserver === 'function' &&
      (PerformanceObserver.supportedEntryTypes || []).includes('longtask');
    if (longTaskSupported) {
      new PerformanceObserver(list => {
        for (const e of list.getEntries()) longTasks.push(e.startTime + e.duration, e.duration);
      }).observe({ type: 'longtask', buffered: true });
    }
  } catch (e) { longTaskSupported = false; }
  function longTaskSummary() {
    if (!longTaskSupported) return 'unavailable';
    const cutoff = performance.now() - 5000;
    let n = 0, worst = 0;
    for (let i = 0; i < longTasks.length; i += 2) {
      if (longTasks[i] < cutoff) continue;
      n++; if (longTasks[i + 1] > worst) worst = longTasks[i + 1];
    }
    // trim what is out of the window so the list never grows unbounded
    let k = 0;
    while (k < longTasks.length && longTasks[k] < cutoff) k += 2;
    if (k) longTasks.splice(0, k);
    return n + ', worst ' + Math.round(worst) + ' ms';
  }
  return longTaskSummary;
}

export function createPlatform(canvas) {
  const resizeCbs = [];
  const visCbs = [];
  const storageCbs = [];

  // ---------- pooled input events ----------
  // The ring of reused event objects and the queue pollInput drains live in
  // input-queue.js, shared with the engine worker's platform so both hand the
  // engine events made by the same code.
  const inputCbs = [];
  const q = createInputQueue(type => { for (let i = 0; i < inputCbs.length; i++) inputCbs[i](type); });
  const pollInput = q.pollInput;

  // ---------- the phone's keyboard ----------
  // On a touch screen only: the page's hidden input and the engine's link to
  // it, which on this thread simply call each other (platform/soft-keyboard.js).
  let kb = null, kbLink = null;
  if (softKeyboardWanted()) {
    kbLink = createKeyboardLink(m => kb.receive(m));
    kb = createSoftKeyboard(canvas, m => kbLink.receive(m));
  }

  // ---------- the audio wake ----------
  // main.js fills this with the sound's wake (warmDevice + audioOn). It runs
  // here, inside the gesture's own event handler, where a browser that wants
  // user activation for resume() is sure to see it: the queued copy of this
  // event is only drained on the next animation frame, outside the gesture,
  // which is too late for the space bar to bring sound. Worker mode has
  // always woken in the handler (worker-bridge.js shell.wake()); this is the
  // main thread's twin.
  let audioWake = null;

  // ---------- pointer ----------
  // (the keyboard sees a touch's down and up first: its up is the tap that
  // may focus the input, and a down while it is focused leaves it so)
  canvas.addEventListener('pointerdown', e => {
    if (!(kb && kb.down(e))) canvas.focus();
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    if (audioWake) audioWake();
    q.pointer('down', e);
  });
  canvas.addEventListener('pointermove', e => q.pointer('move', e));
  canvas.addEventListener('pointerup', e => { if (kb) kb.up(e); q.pointer('up', e); });
  canvas.addEventListener('pointercancel', e => { if (kb) kb.cancel(e); q.pointer('cancel', e); });
  canvas.addEventListener('pointerleave', e => q.pointer('leave', e));

  // ---------- wheel ----------
  // passive:false so preventDefault actually stops the page scrolling or the
  // trackpad pinch-zooming; the one surface never moves under its own input.
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    q.wheel(e, platform.width, platform.height);
  }, { passive: false });

  // ---------- keyboard ----------
  // (canvasOwnsKeys above says when a key belongs to the canvas.)
  const ownsKeys = () => canvasOwnsKeys(canvas);
  window.addEventListener('keydown', e => {
    if (!ownsKeys()) return;
    if (!e.metaKey && !e.ctrlKey && GUARDED_KEYS.has(e.code)) e.preventDefault();
    if (audioWake) audioWake();
    q.key('key', e);
  });
  window.addEventListener('keyup', e => {
    if (!ownsKeys()) return;
    q.key('keyup', e);
  });
  // Paste is its own DOM event, never keystrokes, so it is caught here and
  // queued whole; the focused text field takes it, and with no field focused
  // it falls on the floor (main.js's globalKey never treats it as a key).
  window.addEventListener('paste', e => {
    if (!ownsKeys()) return;
    const t = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
    if (!t) return;
    e.preventDefault();
    q.paste(t, e.timeStamp);
  });

  guardGestures(canvas);

  // ---------- sizing ----------
  // (watchCanvasSize above says where the numbers come from.)
  let cssW = canvas.clientWidth || window.innerWidth;
  let cssH = canvas.clientHeight || window.innerHeight;

  // Render > Pixel density (main.js setDprCap): above the cap the canvas is
  // drawn at cap/dpr of the screen's pixels a side and the browser stretches
  // it back over the same CSS box, so every full-screen pass fills fewer
  // pixels. The last measurement is kept so a cap change re-sizes at once.
  let rawW = 0, rawH = 0, rawDpr = 1;
  function applySize(pxW, pxH, dpr) {
    rawW = pxW; rawH = pxH; rawDpr = dpr;
    platform.screenDpr = dpr;
    const cap = platform.dprCap;
    if (cap > 0 && dpr > cap) { const k = cap / dpr; pxW *= k; pxH *= k; dpr = cap; }
    pxW = Math.max(1, Math.round(pxW));
    pxH = Math.max(1, Math.round(pxH));
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW; canvas.height = pxH;
    }
    platform.dpr = dpr;
    platform.width = cssW;
    platform.height = cssH;
    for (let i = 0; i < resizeCbs.length; i++) resizeCbs[i](cssW, cssH, dpr);
  }

  // The first, synchronous measurement happens at the bottom of this
  // function, once `platform` exists for applySize to write into.

  watchCanvasSize(canvas, (pxW, pxH, dpr, w, h) => { cssW = w; cssH = h; applySize(pxW, pxH, dpr); });

  // ---------- visibility ----------
  const pageVisible = watchVisibility(visible => {
    for (let i = 0; i < visCbs.length; i++) visCbs[i](visible);
  });

  // ---------- storage ----------
  function storageGet(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function storageSet(key, value) {
    try { localStorage.setItem(key, value); } catch {}
  }
  // The 'storage' event fires in every other document of this origin when a
  // key changes, and never in the one that made the change. sessionStorage
  // raises the same event; only localStorage is ours.
  window.addEventListener('storage', e => {
    let local = true;
    try { local = e.storageArea === localStorage; } catch {}
    if (!local) return;
    for (let i = 0; i < storageCbs.length; i++) storageCbs[i](e.key, e.newValue);
  });

  // The chrome asks every frame it is drawn (to pick the expand or contract
  // icon), so the answer is kept from the change events rather than read off
  // the document each time.
  let fsActive = !!fsElement();
  const fsChanged = () => { fsActive = !!fsElement(); };
  document.addEventListener('fullscreenchange', fsChanged);
  document.addEventListener('webkitfullscreenchange', fsChanged);
  function fullscreenActive() { return fsActive; }

  const longTaskSummary = watchLongTasks();

  // ---------- the display tripwire ----------
  // pollDisplay() reads the screen's identity once a frame and answers true
  // when it differs from the last frame's (js/display-watch.js), so main.js
  // can stop the strobe the moment the window lands on another panel.
  // Property reads and number compares only.
  displayListenScreen();
  displaySampleScreen();

  const platform = {
    canvas,
    // Facts about the host that diagnostics print. Kept here so core never
    // reads navigator or screen itself.
    env: () => ({ userAgent: navigator.userAgent, screenW: screen.width, screenH: screen.height,
                  nowISO: new Date().toISOString(), longTasks: longTaskSummary() }),
    // A coarse primary pointer means a touch screen: the overlay words its
    // opening hint as a tap instead of the space bar.
    coarse: matchMedia('(pointer: coarse)').matches,
    dpr: 1, width: 0, height: 0,
    dprCap: 0, screenDpr: 1,
    setDprCap(cap) {
      if (cap === platform.dprCap) return;
      platform.dprCap = cap;
      applySize(rawW, rawH, rawDpr);
    },
    onResize(fn) { resizeCbs.push(fn); },
    pollInput,
    // hears every input event as it is queued (input-queue.js says why)
    onInput(fn) { inputCbs.push(fn); },
    // the audio wake above: called inside pointerdown and keydown themselves
    setAudioWake(fn) { audioWake = fn; },
    pollDisplay: displaySampleScreen,
    now: () => performance.now(),
    setCursor(kind) { if (canvas.style.cursor !== kind) canvas.style.cursor = kind; },
    storage: { get: storageGet, set: storageSet },
    onStorage(fn) { storageCbs.push(fn); },
    clipboardWrite,
    armClipboard,
    openTab,
    armOpen,
    // Render > Copy energy profile: the engine's half, then the page's.
    copyEnergy: text => clipboardWrite(text + '\n\n' + pageEnergyText()),
    settingsFile,
    download: saveJsonFile,
    onVisibility(fn) { visCbs.push(fn); },
    hidden: () => !pageVisible(),
    fullscreen: { toggle: toggleFullscreen, active: fullscreenActive },
    message: showMessage,
    loadImagePixels,
    loadImageBaked,
    // the text fields' keyboard on a touch screen, null elsewhere
    softKeyboard: kbLink,
    // the page's query string, for what core reads off the address (the
    // brush's hall, platform/brush-hall.js), so it reads the same in a worker
    pageSearch: location.search
  };
  // Measured synchronously once, so the engine has real device-pixel
  // dimensions to configure the canvas with before the first (asynchronous)
  // ResizeObserver callback ever fires.
  const dpr0 = window.devicePixelRatio || 1;
  applySize(cssW * dpr0, cssH * dpr0, dpr0);
  startPageEnergy(false);
  // Take focus up front too, so the canvas is the focused element from the
  // first frame and keyboard focus rings behave from the start.
  try { canvas.focus({ preventScroll: true }); } catch (e) {}

  return platform;
}
