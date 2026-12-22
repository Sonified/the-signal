// The World playground: the Earth full window, the cockpit's frame over it,
// a big button for each place in the scene's own list, and a stand-in for
// "the video comes up in place". The Slides layer that does that in the app
// is not loaded here, so a plain video element follows the scene's screen
// anchor by the same rule (world-stage.js videoRect): it grows out of the
// place after a flight lands and shrinks back into it as the next one
// leaves. The video is any file on this machine, chosen with the picker.
import { playground } from './harness.js';
import { PLACES, clipById } from '../scenes/world/places.js';
import { clipState } from '../scenes/world/clips.js';
import { placeRow, placeGroups, videoRect } from './world-stage.js';

const CSS = `
.pg-places { position: fixed; left: 16px; right: 264px; bottom: 18px; display: flex; flex-direction: column; align-items: center; gap: 8px; z-index: 15; }
body.pg-bare .pg-places { right: 16px; }
.pg-pgroup { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; }
.pg-pname { font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: #6f7d8c; width: 92px; text-align: right; margin-right: 4px; }
.pg-place { font: 500 15px/1.2 ui-sans-serif, -apple-system, system-ui, sans-serif; color: #dfe7ef; cursor: pointer;
  background: rgba(14, 18, 24, 0.78); border: 1px solid rgba(185, 198, 212, 0.28); border-radius: 10px; padding: 11px 18px; min-width: 104px; }
.pg-place small { display: block; font-size: 11px; font-weight: 400; color: #8d9aa8; margin-top: 3px; }
.pg-place:hover { background: rgba(40, 52, 66, 0.85); }
.pg-place.on { border-color: #9fd0ff; box-shadow: 0 0 0 1px #9fd0ff inset; }
.pg-pcell { display: flex; flex-direction: column; align-items: stretch; gap: 4px; }
.pg-play { font: 500 11px/1 ui-sans-serif, -apple-system, system-ui, sans-serif; color: #c9d4df; cursor: pointer;
  background: rgba(14, 18, 24, 0.7); border: 1px solid rgba(185, 198, 212, 0.22); border-radius: 7px; padding: 5px 8px; }
.pg-play:hover { background: rgba(40, 52, 66, 0.85); }
.pg-play.on { border-color: #ffd58a; color: #ffe3ad; }
.pg-vbar { position: fixed; left: 16px; top: 14px; z-index: 15; display: flex; gap: 8px; align-items: center; }
.pg-vname { color: #8d9aa8; max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pg-video { position: fixed; left: 0; top: 0; z-index: 5; pointer-events: none; object-fit: fill; display: none; background: #000; }
`;

const h = await playground({ name: 'world', title: 'World', scenes: ['world', 'cockpit'], start: { worldScreen: true } });
if (h) {
  const st = document.createElement('style');
  st.textContent = CSS;
  document.head.appendChild(st);
  const S = h.S;

  // ---------- the places ----------
  const row = placeRow(h.rows('world'), PLACES);
  const bar = document.createElement('div');
  bar.className = 'pg-places pg-chrome';
  const buttons = [], plays = [];
  if (!row) {
    bar.textContent = 'The World scene has no row whose options are its places; nothing to fly with.';
  } else {
    for (const g of placeGroups(PLACES)) {
      const line = document.createElement('div');
      line.className = 'pg-pgroup';
      const gname = document.createElement('span');
      gname.className = 'pg-pname';
      gname.textContent = g.name;
      line.appendChild(gname);
      bar.appendChild(line);
      for (const p of g.places) {
        // only a place the scene's own row offers
        if (!row.options.some(o => o.value === p.id)) continue;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pg-place';
        const cut = p.name.indexOf(' (');
        b.textContent = cut > 0 ? p.name.slice(0, cut) : p.name;
        if (cut > 0) { const sm = document.createElement('small'); sm.textContent = p.name.slice(cut + 2, -1); b.appendChild(sm); }
        b.title = 'Fly to ' + p.name;
        b.addEventListener('click', () => { row.set(S, p.id); h.panel.refresh(); });
        // a place with a sound clip gets a play button under it; nothing
        // plays until it is pressed (scenes/world/clips.js)
        const clip = p.clip ? clipById(p.clip) : null;
        const playRow = clip ? h.rows('world').find(r => r.clip === clip.id) : null;
        if (playRow) {
          const cell = document.createElement('div');
          cell.className = 'pg-pcell';
          const pb = document.createElement('button');
          pb.type = 'button';
          pb.className = 'pg-play';
          pb.textContent = '\u25B6 play';
          pb.title = clip.title + ' (' + clip.credit + ')';
          pb.addEventListener('click', () => { playRow.set(S); h.panel.refresh(); });
          cell.append(b, pb);
          line.appendChild(cell);
          plays.push({ pb, id: clip.id, st: '' });
        } else line.appendChild(b);
        buttons.push({ b, id: p.id });
      }
    }
  }
  document.body.appendChild(bar);

  // ---------- the video stand-in ----------
  const vbar = document.createElement('div');
  vbar.className = 'pg-vbar pg-chrome';
  const pick = document.createElement('input');
  pick.type = 'file';
  pick.accept = 'video/*';
  pick.style.display = 'none';
  const choose = document.createElement('button');
  choose.type = 'button'; choose.className = 'pg-btn'; choose.textContent = 'Video...';
  choose.title = 'A video to come up at the place (the slides/ folder holds the talk\'s)';
  const hide = document.createElement('button');
  hide.type = 'button'; hide.className = 'pg-btn'; hide.textContent = 'No video';
  const name = document.createElement('span');
  name.className = 'pg-vname';
  name.textContent = 'no video chosen';
  vbar.append(choose, hide, name, pick);
  document.body.appendChild(vbar);

  const video = document.createElement('video');
  video.className = 'pg-video';
  video.loop = true;
  video.playsInline = true;
  document.body.appendChild(video);
  let url = null;
  choose.addEventListener('click', () => pick.click());
  pick.addEventListener('change', () => {
    const f = pick.files && pick.files[0];
    if (!f) return;
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(f);
    video.src = url;
    name.textContent = f.name;
    video.play().catch(e => console.warn('[playground] the video would not play', e));
  });
  hide.addEventListener('click', () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    if (url) { URL.revokeObjectURL(url); url = null; }
    name.textContent = 'no video chosen';
  });

  // ---------- the hand view's wheel ----------
  // The scene zooms on the wheel (scenes/world/hand.js, a two-finger slide
  // or a pinch); this keeps the page from scrolling or browser-zooming under
  // it, and tells the scene a pinch (ctrlKey) from a slide. The panel, the
  // place buttons and the video bar are elements of their own, so a drag or
  // a scroll on them never reaches the picture.
  h.canvas.addEventListener('wheel', e => { e.preventDefault(); h.pointer.wheelCtrl = e.ctrlKey; }, { passive: false });

  const rect = { x: 0, y: 0, w: 0, h: 0, alpha: 0, k: 1 };
  h.onFrame(t => {
    if (row) {
      const cur = row.get(S);
      for (const x of buttons) x.b.classList.toggle('on', x.id === cur);
    }
    // each play button shows its clip's state: playing, paused or stopped
    const nowMs = Date.now();
    for (const x of plays) {
      const st = clipState(S, x.id, nowMs);
      if (st === x.st) continue;
      x.st = st;
      x.pb.textContent = st === 'playing' ? '\u275A\u275A pause' : '\u25B6 play';
      x.pb.classList.toggle('on', st !== 'stopped');
    }
    if (!url || !video.videoWidth) { video.style.display = 'none'; return; }
    const c = h.canvas, d = c.width / Math.max(1, c.clientWidth);
    videoRect(S, t, c.width, c.height, video.videoWidth, video.videoHeight, rect);
    if (rect.alpha <= 0.001) { video.style.display = 'none'; return; }
    video.style.display = 'block';
    video.style.left = (rect.x / d) + 'px';
    video.style.top = (rect.y / d) + 'px';
    video.style.width = (rect.w / d) + 'px';
    video.style.height = (rect.h / d) + 'px';
    video.style.opacity = String(rect.alpha);
  });
}
