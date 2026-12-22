// The downloads playground: the show's fetch ahead on a page of its own,
// nothing else of the app. It runs the real plan (core/media-plan.js) and
// the real engine (core/fetch-ahead.js) against the real files and the
// same Cache Storage the app keeps them in (core/media-cache.js), and draws
// the status view (platform/media-status-panel.js) the drawer will carry.
//
// What it reads, and the stand-ins for what only the app knows:
//   the cues      the talk's Journey file (core/talk-files.js JOURNEY_URL,
//                 or ?journey=<path>), as Presentation mode installs it;
//                 the app follows the Journey open in its library, which is
//                 that file unless it was edited in the browser
//   the labels    the deck (documents/talk-deck.json), when it matches
//   the slides    the media manifest (every video with its size), standing
//                 in for core/schema-slides.js SLIDE_FILES, which brings
//                 the whole app with it (core/store.js); the two lists are
//                 the same files (tools/media-plan.test.mjs checks)
//   the Sun and the meditation's audio
//                 as the presentation page last listed them on this browser
//                 (js/show-media.js leaves them under OTHERS_KEY): the Sun's
//                 file is chosen by gpu/sun.js and the audio by the app's
//                 audio modules, none of which may load here
//   the scenes    every scene's declaration (scenes/index.js), the hidden
//                 ones only when the address names them (?scenes=world),
//                 as on the app's own page
// It never deletes what the show no longer uses (the app's tidy): its list
// may be shorter than the app's. Forget deletes every copy, after a yes.
// There is no music turn here, so Start goes at once.
//
// Controls: Start, Pause, a throttle that paces the reading (so the order
// can be watched), and Forget. The throttle is remembered.
// Along the bottom of the window, the page's console (console-log.js): every
// line it prints, scrolling, with Copy.
import { mountConsoleLog } from './console-log.js';   // first: it has to be listening before the others load
import { createFetchAhead, SHOW_FIRST, OTHERS_KEY } from '../core/fetch-ahead.js';
import { mediaPlan, cueLabels } from '../core/media-plan.js';
import { mediaCache } from '../core/media-cache.js';
import { SLIDE_ORDER } from '../core/slide-order.js';
import { JOURNEY_URL, MANIFEST_URL, DECK_URL } from '../core/talk-files.js';
import '../scenes/index.js';
import { activeScenes } from '../core/scenes.js';
import { mountMediaStatus } from '../platform/media-status-panel.js';

const SAVE_KEY = 'playground.downloads';
const SITE = new URL('../', import.meta.url);
const atSite = p => new URL(p, SITE).href;
const RATES = [
  [0, 'Full speed'], [20e6 / 8, '20 Mbps'], [5e6 / 8, '5 Mbps'], [1e6 / 8, '1 Mbps'], [256e3 / 8, '256 kbps']
];

const CSS = `
html, body { margin: 0; min-height: 100%; background: #000; }
body { color: #b9c6d4; font: 300 15px/1.45 ui-sans-serif, -apple-system, system-ui, sans-serif; }
.dl { max-width: 680px; margin: 0 auto; padding: 40px 24px calc(max(30vh, 140px) + 60px); }
.dl-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0 0 26px; }
.dl-title { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #6f7d8c; margin-right: auto; }
.dl-title a { color: inherit; text-decoration: none; }
.dl-btn { font: inherit; font-size: 13px; color: #dfe7ef; background: rgba(185, 198, 212, 0.06); border: 1px solid rgba(185, 198, 212, 0.2);
  border-radius: 5px; padding: 5px 12px; cursor: pointer; }
.dl-btn:hover { background: rgba(185, 198, 212, 0.14); }
.dl-btn:disabled { opacity: 0.35; cursor: default; }
.dl-btn.go { border-color: rgba(143, 208, 138, 0.5); }
.dl-btn.warn { border-color: rgba(224, 128, 111, 0.55); }
.dl select { font: inherit; font-size: 13px; color: #dfe7ef; background: #11161d; border: 1px solid rgba(185, 198, 212, 0.2); border-radius: 5px; padding: 4px 6px; }
.dl-confirm { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: -14px 0 22px; padding: 10px 12px;
  border: 1px solid rgba(224, 128, 111, 0.35); border-radius: 6px; font-size: 13.5px; }
.dl-confirm[hidden] { display: none; }
.dl-confirm span { flex: 1; min-width: 220px; }
.dl-notes { margin: 34px 0 0; padding: 0; list-style: none; color: #56636f; font-size: 12.5px; }
.dl-notes li { margin: 4px 0; }
`;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const saved = (() => { try { return JSON.parse(localStorage.getItem(SAVE_KEY) || '{}') || {}; } catch (e) { return {}; } })();
const save = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(saved)); } catch (e) { /* not kept, that is all */ } };
const isPhone = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '') || Math.min(screen.width, screen.height) < 600;

async function json(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ': ' + r.status);
  return r.json();
}

// ---------- the page ----------
const style = el('style'); style.textContent = CSS; document.head.appendChild(style);
const page = el('main', 'dl');
const top = el('div', 'dl-top');
const title = el('div', 'dl-title'); const back = el('a', '', 'Playgrounds'); back.href = './'; title.append(back, document.createTextNode(' · Downloads'));
const startBtn = el('button', 'dl-btn go', 'Start'); startBtn.type = 'button';
const pauseBtn = el('button', 'dl-btn', 'Pause'); pauseBtn.type = 'button';
const rateSel = el('select'); rateSel.title = 'Imitate a slower connection: each download is read no faster than this';
for (const [v, label] of RATES) { const o = el('option', '', label); o.value = String(v); rateSel.appendChild(o); }
const forgetBtn = el('button', 'dl-btn warn', 'Forget the copies'); forgetBtn.type = 'button';
top.append(title, startBtn, pauseBtn, rateSel, forgetBtn);
const confirmBox = el('div', 'dl-confirm'); confirmBox.hidden = true;
const confirmText = el('span', '', '');
const yesBtn = el('button', 'dl-btn warn', 'Forget them'); yesBtn.type = 'button';
const noBtn = el('button', 'dl-btn', 'Keep them'); noBtn.type = 'button';
confirmBox.append(confirmText, yesBtn, noBtn);
const viewEl = el('div');
const notes = el('ul', 'dl-notes');
page.append(top, confirmBox, viewEl, notes);
document.body.appendChild(page);
mountConsoleLog(document.body);
const note = t => notes.appendChild(el('li', '', t));

// ---------- the inputs ----------
const engine = createFetchAhead({ log: (...a) => console.log('[downloads]', ...a), warn: m => console.warn(m) });
const rate0 = RATES.some(r => r[0] === saved.rate) ? saved.rate : 0;
rateSel.value = String(rate0);
engine.setRate(rate0);

const params = new URLSearchParams(location.search);
let journeyPath = JOURNEY_URL;
const asked = params.get('journey');
if (asked) {
  try { const u = new URL(asked, SITE); if (u.origin === SITE.origin) journeyPath = u.pathname.replace(/^\//, ''); } catch (e) { /* the talk's own */ }
}
const [journey, deck, manifest] = await Promise.all([
  json(atSite(journeyPath)).catch(() => null),
  json(atSite(DECK_URL)).catch(() => null),
  json(atSite(MANIFEST_URL)).catch(() => null)
]);
const steps = journey && Array.isArray(journey.steps) ? journey.steps : [];
const labels = cueLabels(steps, { deck });
const deckLabel = new Map(deck && Array.isArray(deck.cues) ? deck.cues.filter(c => c && c.file).map(c => [c.file, c.label]) : []);
const slides = (manifest && Array.isArray(manifest.videos) ? manifest.videos : []).map(v => ({
  file: v.file, label: deckLabel.get(v.file) || v.file, bytes: v.bytes, url: atSite('slides/' + encodeURIComponent(v.file))
}));
let bridge = null;
try { bridge = JSON.parse(localStorage.getItem(OTHERS_KEY) || 'null'); } catch (e) { bridge = null; }
const others = SHOW_FIRST.map(u => ({ url: atSite(u), kind: 'audio', name: u, need: 'heartbeat', first: true }));
if (bridge && Array.isArray(bridge.others)) {
  for (const x of bridge.others) if (x && typeof x.url === 'string' && typeof x.kind === 'string') others.push(x);
}
const scenes = activeScenes().filter(s => s.assets);
const makePlan = () => mediaPlan({ steps, labels, slides, slideOrder: SLIDE_ORDER, others, scenes, env: { phone: isPhone(), S: {} } });
let plan = makePlan();
engine.setItems(plan);

mountMediaStatus(viewEl, { subscribe: fn => engine.subscribe(fn), cues: () => labels });

note(steps.length ? 'Cues: ' + journeyPath + ', ' + steps.length + ' cues.' : 'No Journey at ' + journeyPath + ': the files go in the old order.');
note(bridge && bridge.at
  ? 'The Sun and the meditation\'s audio: as this browser\'s presentation page listed them, ' + new Date(bridge.at).toLocaleString() + '.'
  : 'The Sun and the meditation\'s audio are named by the app itself: open the presentation page once on this browser and they join this list.');
note(scenes.length ? 'Scenes with files: ' + scenes.map(s => s.label).join(', ') + '.' : 'No scene with files on this page (the World is hidden: add ?scenes=world, as the app\'s page needs).');
if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || location.hostname.endsWith('.local')) {
  note('This local server sends no tags and says no-store, so a file is fetched to show the order and then let go. On the live site each is kept: videos and audio on disk, scene pictures in the browser\'s cache.');
}

// ---------- the run ----------
const cache = await mediaCache();
if (!cache) note('No Cache Storage in this browser: nothing can be kept on disk.');
let running = false, onDisk = new Map();

function ui() {
  const st = engine.status();
  startBtn.disabled = running;
  startBtn.textContent = st.phase === 'done' ? 'Start again' : 'Start';
  pauseBtn.disabled = !running;
  pauseBtn.textContent = st.paused ? 'Resume' : 'Pause';
  forgetBtn.disabled = running;
}

async function look() {
  engine.setPhase('disk');
  onDisk = await engine.look(cache, plan);
  engine.setPhase('idle');
  ui();
}

async function start() {
  if (running) return;
  running = true; ui();
  try {
    const t0 = performance.now();
    plan = makePlan();
    engine.setItems(plan);
    onDisk = await engine.look(cache, plan);
    const firstItems = plan.filter(it => it.first);
    const firstSet = new Set(firstItems.map(it => it.url));
    engine.setPhase('first');
    await engine.first(cache, firstItems);
    await engine.network(cache, makePlan, onDisk, firstSet, t0, { tidy: false });
  } catch (e) {
    console.warn('[downloads] stopped: ' + (e && e.message ? e.message : e));
    engine.setPhase('done');
  }
  running = false; ui();
}

startBtn.addEventListener('click', start);
pauseBtn.addEventListener('click', () => { if (engine.status().paused) engine.resume(); else engine.pause(); ui(); });
rateSel.addEventListener('change', () => {
  const v = Number(rateSel.value) || 0;
  engine.setRate(v);
  saved.rate = v; save();
});
forgetBtn.addEventListener('click', async () => {
  if (running) return;
  let n = 0;
  try { n = cache ? (await cache.keys()).length : 0; } catch (e) { n = 0; }
  confirmText.textContent = n
    ? 'Forget the ' + n + ' copies of the show on this machine? The presentation page downloads them again on its next load. The scene pictures sit in the browser\'s own cache, which a page cannot empty.'
    : 'There are no copies of the show on this machine to forget.';
  yesBtn.hidden = !n;
  confirmBox.hidden = false;
});
noBtn.addEventListener('click', () => { confirmBox.hidden = true; });
yesBtn.addEventListener('click', async () => {
  confirmBox.hidden = true;
  if (running) return;
  const gone = await engine.forget(cache);
  console.log('[downloads] forgot ' + gone + ' copies');
  await look();
});
engine.subscribe(() => ui());

await look();
