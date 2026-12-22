// A playground page's console, kept so it can be read on the page and
// copied out of it. Everything the page prints (console.log, info, warn,
// error, debug), and every error nobody caught, is held here as plain
// lines; mountConsoleLog docks them along the bottom of the window in a
// scrolling box with a Copy button.
//
// Import this FIRST on a page: the wrap has to be in place before the
// page's other modules run, or the lines they print while loading are lost.
// It imports nothing.
//
// What it cannot see: the lines the browser itself writes (a refused
// connection, a blocked request). Those reach only the browser's own console.
const MAX = 2000;                 // lines kept, and lines drawn
const lines = [];
const subs = new Set();

function show(v) {
  if (typeof v === 'string') return v;
  if (v instanceof Error) return v.stack || (v.name + ': ' + v.message);
  if (v === undefined) return 'undefined';
  try { const s = JSON.stringify(v); return s === undefined ? String(v) : s; } catch (e) { return String(v); }
}

function stamp() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + '.' + p(d.getMilliseconds(), 3);
}

function add(level, args) {
  const mark = level === 'warn' ? 'WARN ' : level === 'error' ? 'ERROR ' : '';
  const line = { level, text: stamp() + ' ' + mark + args.map(show).join(' ') };
  lines.push(line);
  if (lines.length > MAX) lines.shift();
  for (const f of subs) { try { f(line); } catch (e) { /* a view that throws must not stop the page's printing */ } }
}

for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
  const real = console[level];
  if (typeof real !== 'function') continue;
  console[level] = (...a) => { add(level, a); real.apply(console, a); };
}

if (typeof addEventListener === 'function') {
  addEventListener('error', e => {
    const where = e && e.filename ? ' (' + e.filename + ':' + e.lineno + ')' : '';
    add('error', ['Uncaught ' + (e && e.error ? show(e.error) : (e && e.message) || 'error') + where]);
  });
  addEventListener('unhandledrejection', e => add('error', ['Unhandled rejection: ' + show(e && e.reason)]));
}

// Every line so far as one text, oldest first, under one line saying which
// page and browser it came from.
export function consoleText() {
  const where = (typeof location !== 'undefined' && location.href) || '';
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  return [where + (ua ? '  |  ' + ua : ''), ...lines.map(l => l.text)].join('\n');
}

const CSS = `
.clog { position: fixed; left: 0; right: 0; bottom: 0; height: 30vh; min-height: 140px; z-index: 10; display: flex; flex-direction: column;
  background: #06090d; border-top: 1px solid rgba(185, 198, 212, 0.22); }
.clog-head { display: flex; align-items: center; gap: 8px; padding: 6px 12px; }
.clog-title { margin-right: auto; font: 300 11px/1.4 ui-sans-serif, -apple-system, system-ui, sans-serif; letter-spacing: 0.08em; text-transform: uppercase; color: #6f7d8c; }
.clog-btn { font: 300 13px/1.4 ui-sans-serif, -apple-system, system-ui, sans-serif; color: #dfe7ef; background: rgba(185, 198, 212, 0.06);
  border: 1px solid rgba(185, 198, 212, 0.2); border-radius: 5px; padding: 3px 12px; cursor: pointer; }
.clog-btn:hover { background: rgba(185, 198, 212, 0.14); }
.clog-body { flex: 1; overflow: auto; padding: 0 12px 10px; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; color: #b9c6d4;
  white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
.clog-line.warn { color: #e0b36f; }
.clog-line.error { color: #e0806f; }
.clog-line.info, .clog-line.debug { color: #7f8c99; }
`;

// The oldest way to copy, for a page the clipboard is closed to (one opened
// by a plain http address that is not this machine's own).
function copyByHand(doc, text) {
  try {
    const ta = doc.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    doc.body.appendChild(ta);
    ta.select();
    const ok = doc.execCommand('copy');
    ta.remove();
    return !!ok;
  } catch (e) { return false; }
}

// Dock the console along the bottom of the window: the lines so far, each
// new one as it is printed, and Copy, which puts all of them on the
// clipboard. It follows the newest line unless it has been scrolled up.
export function mountConsoleLog(parent) {
  const doc = parent.ownerDocument || document;
  const mk = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const style = mk('style'); style.textContent = CSS; doc.head.appendChild(style);
  const box = mk('div', 'clog');
  const head = mk('div', 'clog-head');
  const copyBtn = mk('button', 'clog-btn', 'Copy'); copyBtn.type = 'button';
  head.append(mk('div', 'clog-title', 'Console'), copyBtn);
  const body = mk('div', 'clog-body');
  box.append(head, body);
  parent.appendChild(box);

  const draw = line => {
    const atEnd = !(body.scrollHeight - body.scrollTop - body.clientHeight > 24);
    body.appendChild(mk('div', 'clog-line ' + line.level, line.text));
    while (body.children.length > MAX) body.firstChild.remove();
    if (atEnd) body.scrollTop = body.scrollHeight;
  };
  for (const l of lines) draw(l);
  subs.add(draw);

  let back = 0;
  copyBtn.addEventListener('click', async () => {
    const text = consoleText();
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { ok = copyByHand(doc, text); }
    copyBtn.textContent = ok ? 'Copied' : 'Could not copy';
    clearTimeout(back);
    back = setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
  });
  return box;
}
