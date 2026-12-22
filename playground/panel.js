// The playground's controls: a slim panel at the right edge, built from each
// scene's own rows (its controls(ctx), the same rows the app's drawer
// draws), in plain HTML. Kinds: slider (formatAt, or format, for its
// readout; taper 'log'), toggle, segment (buttons, or a menu for a long
// list or a dropdown row), segment-multi (a button per option), action,
// color. visible(S) and enabled(S) are honoured; tip is the hover text.
// Nothing here knows any one scene.
//
// The panel reads every row back a few times a second, so a value moved by
// the scene itself, or by a page's own buttons, shows. H hides and shows
// all of the page's chrome (anything marked pg-chrome); the choice is kept.
// Touches the DOM only when called.

const CSS = `
html, body { margin: 0; height: 100%; background: #000; overflow: hidden; }
body { font: 12px/1.35 ui-sans-serif, -apple-system, system-ui, sans-serif; color: #b9c6d4; }
.pg-canvas { position: fixed; inset: 0; width: 100vw; height: 100vh; display: block; touch-action: none; }
.pg-panel { position: fixed; top: 0; right: 0; bottom: 0; width: 248px; overflow-y: auto; z-index: 20;
  background: rgba(10, 13, 18, 0.82); border-left: 1px solid rgba(185, 198, 212, 0.12);
  padding: 10px 12px 14px; box-sizing: border-box; backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
.pg-title { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #6f7d8c; margin: 0 0 8px; }
.pg-title a { color: inherit; text-decoration: none; }
.pg-sec { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #dfe7ef; margin: 14px 0 6px;
  padding-top: 8px; border-top: 1px solid rgba(185, 198, 212, 0.12); }
.pg-row { margin: 6px 0; }
.pg-row.hide { display: none; }
.pg-row.off { opacity: 0.4; pointer-events: none; }
.pg-lab { display: flex; justify-content: space-between; gap: 8px; color: #8d9aa8; }
.pg-val { color: #dfe7ef; font-variant-numeric: tabular-nums; white-space: nowrap; }
.pg-row input[type=range] { width: 100%; margin: 3px 0 0; accent-color: #9fb6cc; }
.pg-tog { display: flex; align-items: center; justify-content: space-between; cursor: pointer; color: #8d9aa8; }
.pg-tog input { accent-color: #9fb6cc; margin: 0; }
.pg-segs { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 3px; }
.pg-btn { font: inherit; color: #b9c6d4; background: rgba(185, 198, 212, 0.06); border: 1px solid rgba(185, 198, 212, 0.18);
  border-radius: 4px; padding: 3px 7px; cursor: pointer; }
.pg-btn:hover { background: rgba(185, 198, 212, 0.14); }
.pg-btn.on { background: rgba(159, 182, 204, 0.28); color: #fff; border-color: rgba(159, 182, 204, 0.6); }
.pg-row select { width: 100%; margin-top: 3px; font: inherit; color: #dfe7ef; background: #11161d;
  border: 1px solid rgba(185, 198, 212, 0.2); border-radius: 4px; padding: 3px; }
.pg-foot { margin-top: 18px; padding-top: 10px; border-top: 1px solid rgba(185, 198, 212, 0.12); color: #6f7d8c; }
.pg-foot .pg-btn { margin-right: 6px; }
.pg-status { color: #e0a080; margin: 6px 0; white-space: pre-wrap; }
.pg-error { position: fixed; inset: 0; display: grid; place-items: center; color: #e0a080; font-size: 15px; padding: 40px; text-align: center; z-index: 50; }
body.pg-bare .pg-chrome { display: none !important; }
`;

export function injectStyle() {
  if (document.getElementById('pg-style')) return;
  const st = document.createElement('style');
  st.id = 'pg-style';
  st.textContent = CSS;
  document.head.appendChild(st);
}

export function showError(msg) {
  const d = document.createElement('div');
  d.className = 'pg-error';
  d.textContent = msg;
  document.body.appendChild(d);
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const safe = (fn, dflt) => { try { return fn(); } catch (e) { return dflt; } };
const optsOf = (r, S) => (typeof r.optionsFor === 'function' ? safe(() => r.optionsFor(S), []) : r.options) || [];
const optKey = list => list.map(o => String(o.value) + ':' + o.label).join('|');

// One row's element and its read back. refresh() puts the row's value,
// readout, visibility and lock on screen.
function makeRow(r, h, after) {
  const S = h.S;
  const row = el('div', 'pg-row');
  if (r.tip) row.title = r.tip;
  let refresh = () => {};
  const done = () => { after(); };

  if (r.kind === 'slider') {
    const lab = el('div', 'pg-lab'), name = el('span', '', r.label || r.id), val = el('span', 'pg-val');
    lab.append(name, val);
    const inp = el('input');
    inp.type = 'range';
    const min = Number(r.min) || 0, max = Number.isFinite(r.max) ? r.max : 1;
    const log = r.taper === 'log' && min > 0;
    if (log) { inp.min = 0; inp.max = 1000; inp.step = 1; }
    else { inp.min = min; inp.max = max; inp.step = r.step || 'any'; }
    const toPos = v => (log ? min * Math.pow(max / min, v / 1000) : Number(v));
    const fromPos = p => (log ? 1000 * Math.log(p / min) / Math.log(max / min) : p);
    const text = p => safe(() => (r.formatAt ? r.formatAt(p) : r.format ? r.format(S) : String(Math.round(p * 1000) / 1000)), String(p));
    let dragging = false;
    inp.addEventListener('pointerdown', () => { dragging = true; });
    inp.addEventListener('pointerup', () => { dragging = false; });
    inp.addEventListener('input', () => {
      let p = toPos(inp.value);
      if (r.step && !log) p = Math.round(p / r.step) * r.step;
      safe(() => r.set(S, p));
      val.textContent = text(p);
      done();
    });
    row.append(lab, inp);
    refresh = () => {
      const p = safe(() => r.get(S), min);
      if (!dragging && document.activeElement !== inp) inp.value = fromPos(p);
      val.textContent = text(p);
    };
  } else if (r.kind === 'toggle') {
    const lab = el('label', 'pg-tog'), name = el('span', '', r.label || r.id), inp = el('input');
    inp.type = 'checkbox';
    inp.addEventListener('change', () => { safe(() => r.set(S, inp.checked)); done(); });
    lab.append(name, inp);
    row.append(lab);
    refresh = () => { inp.checked = !!safe(() => r.get(S), false); };
  } else if (r.kind === 'segment' || r.kind === 'segment-multi') {
    row.append(el('div', 'pg-lab', r.label || r.id));
    const box = el('div');
    row.append(box);
    let key = null, list = [], sel = null, btns = [];
    const build = () => {
      box.textContent = '';
      btns = []; sel = null;
      if (list.length > 4 || r.dropdown) {
        sel = el('select');
        list.forEach((o, i) => { const op = el('option', '', o.label); op.value = String(i); sel.append(op); });
        sel.addEventListener('change', () => { const o = list[+sel.value]; if (o) { safe(() => r.set(S, o.value)); done(); } });
        box.append(sel);
      } else {
        const segs = el('div', 'pg-segs');
        list.forEach(o => {
          const b = el('button', 'pg-btn', o.label);
          b.type = 'button';
          b.addEventListener('click', () => { safe(() => r.set(S, o.value)); done(); });
          btns.push(b); segs.append(b);
        });
        box.append(segs);
      }
    };
    refresh = () => {
      const now = optsOf(r, S), k = optKey(now);
      if (k !== key) { key = k; list = now; build(); }
      const v = r.kind === 'segment' ? safe(() => r.get(S), undefined) : undefined;
      if (sel) { const i = list.findIndex(o => o.value === v); if (document.activeElement !== sel) sel.value = String(i); }
      btns.forEach((b, i) => b.classList.toggle('on', list[i].value === v));
    };
  } else if (r.kind === 'action') {
    const b = el('button', 'pg-btn', r.label || r.id);
    b.type = 'button';
    b.addEventListener('click', () => { safe(() => r.set(S)); done(); });
    row.append(b);
  } else if (r.kind === 'color') {
    const lab = el('label', 'pg-tog'), name = el('span', '', r.label || r.id), inp = el('input');
    inp.type = 'color';
    inp.addEventListener('input', () => { safe(() => r.set(S, inp.value)); done(); });
    lab.append(name, inp);
    row.append(lab);
    refresh = () => { const v = safe(() => r.get(S), ''); if (typeof v === 'string' && v[0] === '#' && document.activeElement !== inp) inp.value = v; };
  } else {
    row.append(el('div', 'pg-lab', (r.label || r.id) + ' (' + r.kind + ': not shown here)'));
  }

  const show = () => {
    row.classList.toggle('hide', typeof r.visible === 'function' && !safe(() => r.visible(S), true));
    row.classList.toggle('off', typeof r.enabled === 'function' && !safe(() => r.enabled(S), true));
    refresh();
  };
  return { el: row, show };
}

// h: the harness (playground/harness.js). Returns { el, refresh() }.
export function buildPanel(h, { title, sound }) {
  const panel = el('div', 'pg-panel pg-chrome');
  const head = el('div', 'pg-title');
  const back = el('a', '', 'Playgrounds');
  back.href = './';
  head.append(back, document.createTextNode(' / ' + title));
  panel.append(head);
  const status = el('div', 'pg-status');
  panel.append(status);

  const all = [];
  const refreshAll = () => { for (const x of all) x.show(); };
  for (const sc of h.scenes) {
    panel.append(el('div', 'pg-sec', sc.label));
    for (const r of h.rows(sc.id)) {
      const x = makeRow(r, h, refreshAll);
      all.push(x);
      panel.append(x.el);
    }
  }
  // The page's sound (playground/harness.js): master volume and mute.
  if (sound) {
    panel.append(el('div', 'pg-sec', 'Sound'));
    const vrow = el('div', 'pg-row'), lab = el('div', 'pg-lab'), val = el('span', 'pg-val');
    lab.append(el('span', '', 'Volume'), val);
    const inp = el('input');
    inp.type = 'range'; inp.min = 0; inp.max = 100; inp.step = 1;
    inp.value = Math.round(sound.volume * 100);
    val.textContent = inp.value + '%';
    inp.addEventListener('input', () => { sound.set({ volume: inp.value / 100 }); val.textContent = inp.value + '%'; });
    vrow.append(lab, inp);
    const mrow = el('div', 'pg-row'), mlab = el('label', 'pg-tog'), mute = el('input');
    mute.type = 'checkbox'; mute.checked = sound.mute;
    mute.addEventListener('change', () => sound.set({ mute: mute.checked }));
    mlab.append(el('span', '', 'Mute'), mute);
    mrow.append(mlab);
    const state = el('div', 'pg-lab');
    panel.append(vrow, mrow, state);
    setInterval(() => { state.textContent = sound.state === 'running' ? '' : 'Sound starts on the first click or key'; }, 500);
  }
  const foot = el('div', 'pg-foot');
  const reset = el('button', 'pg-btn', 'Reset');
  reset.type = 'button';
  reset.title = 'Every control back to its default';
  reset.addEventListener('click', () => { h.reset(); refreshAll(); });
  foot.append(reset, document.createTextNode('H hides the controls'));
  panel.append(foot);
  document.body.appendChild(panel);

  const BARE = 'playground.bare';
  const setBare = on => { document.body.classList.toggle('pg-bare', on); try { localStorage.setItem(BARE, on ? '1' : '0'); } catch (e) {} };
  setBare(safe(() => localStorage.getItem(BARE) === '1', false));
  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (e.key === 'h' || e.key === 'H') { setBare(!document.body.classList.contains('pg-bare')); e.preventDefault(); }
  });

  refreshAll();
  setInterval(() => {
    refreshAll();
    const bad = h.status().filter(s => s.stage === 'set aside' || s.uiDead);
    status.textContent = bad.map(s => s.id + ': ' + (s.stage === 'set aside' ? 'set aside (' + s.error + ')' : 'its ui hook draws into the app\'s draw list, which is not here; the rest draws')).join('\n');
  }, 250);
  return { el: panel, refresh: refreshAll };
}
