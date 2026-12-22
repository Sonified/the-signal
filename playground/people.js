// The People playground: you in front of the camera, made of particles
// (scenes/people/, the same module the app will run), the comm window in
// the lower right (hold Space or the Talk button; it ducks a test sound),
// and a viewer window fed through the video relay with the delays measured
// (playground/people-link.js).
//
//   people.html               the presenter: asks for the camera once
//   people.html?view=<room>   a viewer, opened by the presenter's Viewer
//                             button: no camera, the picture as received
//
// The page's own settings (duck depth, voice, pips, the viewer's picture
// delay) are kept under 'playground.people.page'; the scene's are the
// harness's ('playground.people'). A viewer window follows the scene's
// settings as the presenter moves them (the storage event), as a real
// viewer follows the broadcast.
import { playground } from './harness.js';
import { sceneApply, sceneMachineApply } from '../core/scenes.js';
import { openPeopleCamera, setPeopleSource, canvasSource } from '../scenes/people/source.js';
import { gridFor } from '../scenes/people/field.js';
import { commLook, commTrack, commTracker, commShapeStep, commLevel, commStyles } from '../ui/comm-window.js';
import { startSending, startViewing, newRoom, validRoom } from './people-link.js';

const q = new URLSearchParams(location.search);
const VIEW = q.get('view');
const viewer = validRoom(VIEW);

// ---------- the page's own settings ----------
const PAGE_KEY = 'playground.people.page';
const page = { duck: 0.2, voice: false, onlyTalk: true, pips: true, picDelay: 0 };
try { Object.assign(page, JSON.parse(localStorage.getItem(PAGE_KEY) || '{}')); } catch (e) {}
const savePage = () => { try { localStorage.setItem(PAGE_KEY, JSON.stringify(page)); } catch (e) {} };

// ---------- the picture's source, before the scene first draws ----------
let disp = null, viewSrc = null, camPromise = null;
if (viewer) {
  disp = document.createElement('canvas');
  disp.width = 2; disp.height = 2;
  viewSrc = canvasSource(disp);
  setPeopleSource(viewSrc);
} else {
  camPromise = openPeopleCamera();
}

const h = await playground({ name: 'people', title: viewer ? 'People · viewer' : 'People', scenes: ['people'] });
if (h) main();

function main() {
  const S = h.S;
  const css = document.createElement('style');
  css.textContent = `
.pp-comm { position: fixed; right: 272px; bottom: 24px; width: min(30vw, 440px); z-index: 12; pointer-events: none; display: none; }
body.pg-bare .pp-comm { right: 24px; }
.pp-box { position: relative; width: 100%; background: #000; overflow: hidden; border-radius: 6px; }
.pp-box > video, .pp-box > canvas { display: block; width: 100%; height: 100%; object-fit: cover; }
.pp-edge { position: absolute; box-sizing: border-box; border: 1.5px solid rgba(232,237,242,.95); border-radius: 6px;
  box-shadow: inset 0 0 8px rgba(110,168,254,.55); pointer-events: none; }
.pp-talk { position: fixed; left: 24px; bottom: 24px; z-index: 15; width: 128px; height: 128px; border-radius: 50%;
  font: 600 20px/1 ui-sans-serif, -apple-system, system-ui, sans-serif; letter-spacing: .06em; color: #dfe7ef;
  background: rgba(20, 26, 34, .8); border: 2px solid rgba(185,198,212,.35); cursor: pointer; touch-action: none; user-select: none; -webkit-user-select: none; }
.pp-talk.on { background: rgba(159, 208, 255, .28); border-color: #9fd0ff; color: #fff; }
.pp-read { position: fixed; left: 168px; bottom: 26px; z-index: 15; color: #8d9aa8; font: 12px/1.45 ui-monospace, Menlo, monospace; white-space: pre; pointer-events: none; }
.pp-msg { position: fixed; left: 50%; top: 40%; transform: translate(-50%, -50%); color: #e0a080; font-size: 15px; text-align: center; max-width: 520px; z-index: 30; }
.pp-out { color: #b9c6d4; font: 11px/1.5 ui-monospace, Menlo, monospace; white-space: pre-wrap; margin: 4px 0; }
.pp-row { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 0; }
`;
  document.head.appendChild(css);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const msg = text => { const m = el('div', 'pp-msg', text); document.body.appendChild(m); return m; };

  // the panel: the page's own sections go above its footer
  const foot = h.panel.el.querySelector('.pg-foot');
  const section = title => { const s = el('div', 'pg-sec', title); h.panel.el.insertBefore(s, foot); return s; };
  const add = node => { h.panel.el.insertBefore(node, foot); return node; };
  function button(label, tip, fn) { const b = el('button', 'pg-btn', label); b.type = 'button'; if (tip) b.title = tip; b.addEventListener('click', fn); return b; }
  function toggle(label, tip, get, set) {
    const row = el('div', 'pg-row'); if (tip) row.title = tip;
    const lab = el('label', 'pg-tog'), inp = el('input');
    inp.type = 'checkbox'; inp.checked = !!get();
    inp.addEventListener('change', () => set(inp.checked));
    lab.append(el('span', '', label), inp); row.append(lab);
    return add(row);
  }
  function slider(label, tip, min, max, step, get, set, fmt) {
    const row = el('div', 'pg-row'); if (tip) row.title = tip;
    const lab = el('div', 'pg-lab'), val = el('span', 'pg-val', fmt(get()));
    lab.append(el('span', '', label), val);
    const inp = el('input'); inp.type = 'range'; inp.min = min; inp.max = max; inp.step = step; inp.value = get();
    inp.addEventListener('input', () => { set(+inp.value); val.textContent = fmt(+inp.value); });
    row.append(lab, inp);
    add(row);
    return { set(v) { inp.value = v; val.textContent = fmt(v); } };
  }

  // A viewer follows the presenter's scene settings as they move.
  addEventListener('storage', e => {
    if (e.key !== h.storageKey || !e.newValue) return;
    try { const x = JSON.parse(e.newValue); sceneApply(S, x); sceneMachineApply(S, x); S.peopleOn = true; h.panel.refresh(); } catch (err) {}
  });

  // ---------- the comm window ----------
  const comm = el('div', 'pp-comm');
  const box = el('div', 'pp-box');
  const edge = el('div', 'pp-edge');
  let pic;
  if (viewer) pic = disp;
  else { pic = el('video'); pic.muted = true; pic.playsInline = true; pic.autoplay = true; pic.setAttribute('playsinline', ''); }
  box.append(pic, edge);
  comm.append(box);
  document.body.appendChild(comm);
  const track = commTracker();
  const look = { drawn: false, line: 0, box: 0, edge: 0, pic: 0, moving: false };
  let kShape = -1, kEdge = -1, kPic = -1, commShown = false, aspect = 16 / 9, mirrored = null;
  function applyComm(vis, now) {
    commTrack(track, vis, now);
    commLook(look, track.vis, now - track.at);
    if (!look.drawn) { if (commShown) { comm.style.display = 'none'; commShown = false; } return; }
    if (!commShown) { comm.style.display = 'block'; commShown = true; }
    const w = viewer ? disp.width : pic.videoWidth, hh = viewer ? disp.height : pic.videoHeight;
    if (w > 2 && hh > 2 && Math.abs(w / hh - aspect) > 1e-3) { aspect = w / hh; box.style.aspectRatio = String(aspect); }
    if (mirrored !== !!S.peopleMirror) { mirrored = !!S.peopleMirror; pic.style.transform = mirrored ? 'scaleX(-1)' : ''; }
    const st = commStyles();
    const k = commShapeStep(look);
    if (k !== kShape) { kShape = k; box.style.clipPath = st.clip[k]; edge.style.inset = st.inset[k]; }
    const e = commLevel(look.edge);
    if (e !== kEdge) { kEdge = e; edge.style.opacity = st.level[e]; }
    const p = commLevel(look.pic);
    if (p !== kPic) { kPic = p; pic.style.opacity = st.level[p]; }
  }
  box.style.aspectRatio = String(aspect);

  // ---------- the readout ----------
  const read = el('div', 'pp-read pg-chrome');
  document.body.appendChild(read);
  let fpsAvg = 60, readAt = 0;
  function readout(dt, extra) {
    if (dt > 0) fpsAvg += (1 / dt - fpsAvg) * 0.05;
    const now = performance.now();
    if (now - readAt < 250) return;
    readAt = now;
    let w = 0, hh = 0;
    if (viewer) { w = disp.width; hh = disp.height; } else if (cam) { w = cam.video.videoWidth; hh = cam.video.videoHeight; }
    const g = gridFor(S.peopleCount, w > 2 && hh > 2 ? w / hh : 16 / 9);
    read.textContent = (g.count / 1000).toFixed(1) + 'k points (' + g.cols + ' x ' + g.rows + '), '
      + (g.count * 48 / 1048576).toFixed(1) + ' MB on the GPU\n'
      + 'picture ' + (w > 2 ? w + ' x ' + hh : 'waiting') + ', drawing ' + Math.round(fpsAvg) + ' frames/s'
      + (extra ? '\n' + extra : '');
  }

  const f0 = v => (Number.isFinite(v) ? Math.round(v) + ' ms' : '...');
  let cam = null;

  if (viewer) viewerPage(); else presenterPage();

  // ================= the presenter =================
  function presenterPage() {
    let talkKey = false, talkBtn = false, talk = false, link = null, viewerStats = null, viewerAt = 0;
    camPromise.then(c => {
      cam = c;
      pic.srcObject = c.stream;
      const p = pic.play(); if (p) p.catch(() => {});
    }, e => msg('The camera did not open: ' + (e && e.message ? e.message : e) + '\nAllow the camera for this page and reload.'));

    // ---- Talk: Space, or the button ----
    const tb = el('button', 'pp-talk pg-chrome', 'TALK');
    tb.type = 'button';
    tb.title = 'Hold to talk: the comm window opens and the sound ducks. Space does the same.';
    document.body.appendChild(tb);
    function setTalk() {
      const on = talkKey || talkBtn;
      if (on === talk) return;
      talk = on;
      tb.classList.toggle('on', on);
      duck(on);
      if (link) link.setTalk(on);
    }
    tb.addEventListener('pointerdown', e => { e.preventDefault(); try { tb.setPointerCapture(e.pointerId); } catch (err) {} talkBtn = true; setTalk(); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) tb.addEventListener(ev, () => { talkBtn = false; setTalk(); });
    addEventListener('keydown', e => {
      if (e.code !== 'Space') return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' && t.type === 'text' || t.tagName === 'TEXTAREA')) return;
      e.preventDefault();
      if (!e.repeat) { talkKey = true; setTalk(); }
    });
    addEventListener('keyup', e => { if (e.code === 'Space') { e.preventDefault(); talkKey = false; setTalk(); } });
    addEventListener('blur', () => { talkKey = false; talkBtn = false; setTalk(); });

    // ---- the sound that ducks ----
    let actx = null, duckGain = null, playing = null;
    const audio = () => {
      if (!actx) { actx = new AudioContext(); duckGain = actx.createGain(); duckGain.connect(actx.destination); }
      if (actx.state !== 'running') actx.resume();
      return actx;
    };
    function stopSound() { if (playing) { try { playing.stop(); } catch (e) {} playing = null; } }
    function tone() {
      stopSound();
      const a = audio(), out = a.createGain();
      out.gain.value = 0.0001;
      out.gain.setTargetAtTime(0.9, a.currentTime, 0.3);
      out.connect(duckGain);
      const oscs = [];
      // a soft open chord, a little detuned so it breathes
      for (const [f, g] of [[110, 0.05], [164.81, 0.04], [220.6, 0.035], [329.2, 0.02], [440.9, 0.012]]) {
        const o = a.createOscillator(), gn = a.createGain();
        o.type = 'sine'; o.frequency.value = f; gn.gain.value = g;
        o.connect(gn); gn.connect(out); o.start(); oscs.push(o);
      }
      playing = { stop() { out.gain.setTargetAtTime(0.0001, a.currentTime, 0.1); for (const o of oscs) o.stop(a.currentTime + 0.6); } };
    }
    const pick = el('input'); pick.type = 'file'; pick.accept = 'audio/*,video/*'; pick.style.display = 'none';
    document.body.appendChild(pick);
    pick.addEventListener('change', async () => {
      const file = pick.files && pick.files[0];
      if (!file) return;
      try {
        const a = audio();
        const buf = await a.decodeAudioData(await file.arrayBuffer());
        stopSound();
        const src = a.createBufferSource();
        src.buffer = buf; src.loop = true; src.connect(duckGain); src.start();
        playing = src;
        soundName.textContent = file.name;
      } catch (e) { soundName.textContent = 'could not play ' + file.name; }
    });
    function duck(on) {
      if (!duckGain) return;
      const t = actx.currentTime;
      duckGain.gain.cancelScheduledValues(t);
      duckGain.gain.setTargetAtTime(on ? page.duck : 1, t, on ? 0.05 : 0.2);
    }

    section('Comm window');
    add(el('div', 'pp-out', 'Hold Space or TALK: the window opens in the lower right and the sound ducks.'));
    const sr = add(el('div', 'pp-row'));
    sr.append(
      button('Tone', 'A soft chord to hear the duck', () => { tone(); soundName.textContent = 'tone'; }),
      button('File...', 'Any sound or video file on this machine', () => pick.click()),
      button('Stop', 'Stop the sound', () => { stopSound(); soundName.textContent = ''; })
    );
    const soundName = add(el('div', 'pp-out', ''));
    slider('Duck to', 'How far the sound dips while Talk is held', 0, 100, 1, () => Math.round(page.duck * 100),
      v => { page.duck = v / 100; savePage(); if (talk) duck(true); }, v => v + '%');

    // ---- the viewer ----
    section('Viewer');
    add(el('div', 'pp-out', 'Opens a second window that receives this camera through the video relay, as a talk viewer does, and measures the delay.'));
    const vr = add(el('div', 'pp-row'));
    let room = null;
    const out = add(el('div', 'pp-out', ''));
    vr.append(button('Open viewer', 'Start sending and open a viewer window', () => {
      if (!cam) { out.textContent = 'The camera is not open yet.'; return; }
      if (!link) {
        room = newRoom();
        link = startSending(cam.video, room, s => { viewerStats = s; viewerAt = performance.now(); });
        if (!link.ok) { out.textContent = link.why; link = null; return; }
        link.setTalk(talk);
        if (page.voice) link.setVoice(true, page).then(err => { if (err) out.textContent = err; });
      }
      const url = location.pathname + '?view=' + encodeURIComponent(room);
      const w = window.open(url, 'people-viewer-' + room, 'popup,width=960,height=600');
      if (!w) out.textContent = 'The window was blocked. Open this address yourself:\n' + location.origin + url;
    }));
    toggle('Voice to the viewer', 'Your microphone, recorded and sent the way the app sends live sound (only while Talk is held, unless the next switch is off)',
      () => page.voice, on => { page.voice = on; savePage(); if (link) link.setVoice(on, page).then(err => { if (err) out.textContent = err; }); });
    toggle('Voice only while Talk', 'As the app\'s Voice on duck only', () => page.onlyTalk,
      on => { page.onlyTalk = on; savePage(); if (link && page.voice) link.setVoice(true, page); });
    toggle('Sync pips', 'A short high pip every 3 s in the voice, which the viewer hears to measure the voice\'s delay', () => page.pips,
      on => { page.pips = on; savePage(); if (link && page.voice) link.setVoice(true, page); });

    h.onFrame((t, dt) => {
      applyComm(talk, performance.now());
      let extra = '';
      if (link) {
        const s = viewerStats && performance.now() - viewerAt < 3000 ? viewerStats : null;
        extra = 'sending to ' + room + ', voice ' + link.voiceState()
          + (s ? '\nviewer: picture ' + f0(s.picture) + ', ' + s.fps.toFixed(1) + ' frames/s, ' + s.drops + ' dropped'
            + (Number.isFinite(s.voice) ? '\nviewer: voice ' + f0(s.voice) + ', lips lead the voice by ' + f0(s.lead) : '')
            : '\nviewer: no word yet');
      }
      readout(dt, extra);
    });
    addEventListener('pagehide', () => { if (link) link.stop(); });
  }

  // ================= a viewer =================
  function viewerPage() {
    const link = startViewing(VIEW, disp, () => viewSrc.bump());
    if (!link.ok) { msg(link.why); return; }
    link.setDelay(page.picDelay);
    section('Viewer');
    add(el('div', 'pp-out', 'This window receives the presenter\'s camera through the video relay. Delays are from the moment a frame is stamped on the presenter\'s page to the moment it is here to show.'));
    const vr = add(el('div', 'pp-row'));
    const out = add(el('div', 'pp-out', ''));
    vr.append(button('Hear voice', 'Sound may start only after a click', () => { const err = link.hear(); out.textContent = err || 'listening'; }));
    const delay = slider('Picture delay', 'Hold the picture back to meet the voice', 0, 2500, 10, () => page.picDelay,
      v => { page.picDelay = v; savePage(); link.setDelay(v); }, v => v + ' ms');
    add(button('Match voice', 'Set the picture delay to the measured difference', () => {
      const s = link.stats();
      if (!Number.isFinite(s.lead)) { out.textContent = 'No voice delay measured yet: turn on Voice and Sync pips on the presenter, hold Talk for a few seconds, and click Hear voice here.'; return; }
      page.picDelay = Math.max(0, Math.min(2500, Math.round(s.lead / 10) * 10));
      savePage(); link.setDelay(page.picDelay); delay.set(page.picDelay);
    }));
    h.onFrame((t, dt) => {
      const talk = link.tick();
      applyComm(talk, performance.now());
      const s = link.stats();
      readout(dt, 'received ' + s.fps.toFixed(1) + ' frames/s (' + s.drops + ' dropped)\n'
        + 'picture as received ' + f0(s.raw) + ', as shown ' + f0(s.picture) + '\n'
        + 'voice ' + (Number.isFinite(s.voice) ? f0(s.voice) + ', lips lead by ' + f0(s.lead) : (s.voicePieces ? 'arriving, no pip heard yet' + (link.hearing() ? '' : ' (click Hear voice)') : 'none')));
    });
    addEventListener('pagehide', () => link.stop());
  }
}
