// The show's files, at a glance: what is on this machine for each cue of
// the talk, in the talk's order. A small DOM view, mountable anywhere:
//
//   const view = mountMediaStatus(parentElement, { subscribe, cues });
//   view.destroy();
//
// subscribe(fn) is a status feed (core/fetch-ahead.js; in the app,
// js/show-media.js showMediaStatus) and returns its own unsubscribe; cues()
// gives each cue's label in order (js/show-media.js showMediaCues). What a
// status means is core/media-status.js; this file only draws it.
//
// It shows one line that answers the question before a talk ("Ready
// through cue 12 of 27", "Everything is ready"), the bytes on this machine
// over the show's, then one row per cue: its number, its label and a single
// mark (ready, fetching with a thin line of its progress, waiting, failed).
// No file names unless a row is opened (a click or Enter); the files no
// cue uses sit in one last row. Redrawn at most once a frame, and only when
// the feed has moved.
import { mediaStatusModel, mbText } from '../core/media-status.js';

const CSS = `
.msv { color: #b9c6d4; font: 300 15px/1.45 ui-sans-serif, -apple-system, system-ui, sans-serif; }
.msv-head { font-size: 22px; font-weight: 400; color: #dfe7ef; margin: 0 0 4px; }
.msv-head.ready { color: #cfe8c9; }
.msv-sub { color: #6f7d8c; font-size: 13px; margin: 0 0 18px; font-variant-numeric: tabular-nums; }
.msv-list { list-style: none; margin: 0; padding: 0; }
.msv-row { border-top: 1px solid rgba(185, 198, 212, 0.10); }
.msv-btn { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 12px; width: 100%; padding: 9px 2px 8px; cursor: pointer; }
.msv-btn:focus-visible { outline: 1px solid rgba(159, 208, 255, 0.6); outline-offset: -1px; }
.msv-n { width: 2.2em; text-align: right; color: #56636f; font-variant-numeric: tabular-nums; font-size: 13px; }
.msv-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.msv-mark { width: 9px; height: 9px; border-radius: 50%; flex: none; box-sizing: border-box; margin-right: 4px; }
.msv-row.ready .msv-mark { background: #8fd08a; }
.msv-row.fetching .msv-mark { border: 1.5px solid #9fd0ff; }
.msv-row.waiting .msv-mark { border: 1px solid #3c4752; }
.msv-row.failed .msv-mark { background: #e0806f; border-radius: 1px; transform: rotate(45deg) scale(0.8); }
.msv-row.waiting .msv-label { color: #7d8a97; }
.msv-bar { height: 1px; margin: -1px 0 0 calc(2.2em + 14px); background: transparent; }
.msv-bar i { display: block; height: 1px; width: 0; background: #9fd0ff; transition: width 0.25s linear; }
.msv-row:not(.fetching) .msv-bar i { width: 0 !important; }
.msv-files { list-style: none; margin: 0 0 10px calc(2.2em + 14px); padding: 0; font-size: 12.5px; color: #8d9aa8; }
.msv-files li { display: flex; gap: 10px; padding: 2px 0; }
.msv-files .f-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.msv-files .f-size { color: #6f7d8c; font-variant-numeric: tabular-nums; white-space: nowrap; }
.msv-files .f-state { width: 7.5em; text-align: right; white-space: nowrap; color: #6f7d8c; }
.msv-files .f-state.ready { color: #8fd08a; }
.msv-files .f-state.fetching { color: #9fd0ff; }
.msv-files .f-state.failed { color: #e0806f; }
.msv-row.spare .msv-label { color: #6f7d8c; }
`;

let styled = false;
function style(doc) {
  if (styled) return;
  styled = true;
  const el = doc.createElement('style');
  el.textContent = CSS;
  doc.head.appendChild(el);
}

const el = (doc, tag, cls, text) => {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

const STATE_TEXT = { ready: 'here', fetching: 'coming', waiting: 'waiting', failed: 'failed', absent: 'not on server', skipped: 'skipped' };
function fileState(f) {
  if (f.state === 'fetching' && f.bytes) return Math.floor(f.got / f.bytes * 100) + '%';
  if (f.state === 'ready' && f.where && f.where !== 'disk' && f.where !== 'browser cache') return 'fetched, not kept';
  return STATE_TEXT[f.state] || f.state;
}
const sizeText = f => f.bytes !== null ? mbText(f.bytes) : '';

export function mountMediaStatus(parent, source) {
  const doc = parent.ownerDocument || document;
  style(doc);
  const root = el(doc, 'section', 'msv');
  const head = el(doc, 'div', 'msv-head', '…');
  const sub = el(doc, 'div', 'msv-sub', '');
  const list = el(doc, 'ol', 'msv-list');
  root.append(head, sub, list);
  parent.appendChild(root);

  let status = null, raf = 0, rowsKey = '', dead = false;
  const rowEls = [];        // { li, n, label, bar, files, open }
  const open = new Set();   // indexes of opened rows (-1: the spare row)

  function makeRow(index, n, label, extra) {
    const li = el(doc, 'li', 'msv-row waiting' + (extra ? ' ' + extra : ''));
    const btn = el(doc, 'button', 'msv-btn');
    btn.type = 'button';
    const nEl = el(doc, 'span', 'msv-n', n);
    const lab = el(doc, 'span', 'msv-label', label);
    const mark = el(doc, 'span', 'msv-mark');
    btn.append(nEl, lab, mark);
    const bar = el(doc, 'div', 'msv-bar');
    const fill = el(doc, 'i');
    bar.appendChild(fill);
    const files = el(doc, 'ul', 'msv-files');
    files.hidden = true;
    btn.addEventListener('click', () => {
      if (open.has(index)) open.delete(index); else open.add(index);
      draw();
    });
    li.append(btn, bar, files);
    return { li, lab, fill, files, btn };
  }

  function fillFiles(r, files, isOpen) {
    r.files.hidden = !isOpen;
    r.btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    if (!isOpen) { if (r.files.firstChild) r.files.textContent = ''; return; }
    r.files.textContent = '';
    if (!files.length) { r.files.appendChild(el(doc, 'li', '', 'Nothing to fetch for this cue')); return; }
    for (const f of files) {
      const li = el(doc, 'li');
      const name = el(doc, 'span', 'f-name', f.name);
      name.title = f.why + (f.note ? ' (' + f.note + ')' : '');
      li.append(name, el(doc, 'span', 'f-size', sizeText(f)), el(doc, 'span', 'f-state ' + f.state, fileState(f)));
      r.files.appendChild(li);
    }
  }

  function draw() {
    raf = 0;
    if (dead) return;
    const labels = source.cues ? source.cues() : [];
    const m = mediaStatusModel(status, labels);
    head.textContent = m.headline;
    head.className = 'msv-head' + (m.through === m.cueCount && m.cueCount ? ' ready' : '');
    let subText = mbText(m.bytesDone) + ' of ' + mbText(m.bytesTotal) + ' on this machine';
    if (m.unknown) subText += ', ' + m.unknown + (m.unknown === 1 ? ' file' : ' files') + ' of a size not known yet';
    if (m.paused) subText += ' · paused';
    else if (m.phase === 'waiting for the music') subText += ' · waiting for the music to load first';
    sub.textContent = subText;

    const key = labels.join('\n') + '\n' + (m.spare.files.length ? 'spare' : '');
    if (key !== rowsKey) {
      rowsKey = key;
      list.textContent = '';
      rowEls.length = 0;
      m.rows.forEach(row => { const r = makeRow(row.index, String(row.index + 1), row.label); rowEls.push(r); list.appendChild(r.li); });
      if (m.spare.files.length) {
        const r = makeRow(-1, '', 'Not in any cue (fetched last)', 'spare');
        rowEls.push(r); list.appendChild(r.li);
      }
    }
    m.rows.forEach((row, i) => {
      const r = rowEls[i];
      r.li.className = 'msv-row ' + row.mark;
      r.fill.style.width = row.bytes ? Math.min(100, row.got / row.bytes * 100).toFixed(1) + '%' : '0%';
      fillFiles(r, row.files, open.has(row.index));
    });
    if (m.spare.files.length) {
      const r = rowEls[m.rows.length];
      const got = m.spare.files.reduce((a, f) => a + (f.bytes !== null ? Math.min(f.got, f.bytes) : 0), 0);
      const tot = m.spare.files.reduce((a, f) => a + (f.bytes !== null ? f.bytes : 0), 0);
      r.li.className = 'msv-row spare ' + m.spare.mark;
      r.lab.textContent = (m.rows.length ? 'Not in any cue (fetched last)' : 'The show\'s files') + ' · ' + m.spare.files.length;
      r.fill.style.width = tot ? Math.min(100, got / tot * 100).toFixed(1) + '%' : '0%';
      fillFiles(r, m.spare.files, open.has(-1));
    }
  }
  function schedule() {
    if (raf || dead) return;
    raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(draw) : setTimeout(draw, 16);
  }

  const unsub = source.subscribe(s => { status = s; schedule(); });
  schedule();
  return {
    refresh: schedule,
    destroy() {
      dead = true;
      if (typeof unsub === 'function') unsub();
      root.remove();
    }
  };
}
