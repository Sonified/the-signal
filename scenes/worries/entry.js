// Part 1 of the Worries scene: the field a person types into.
//
// Two halves. cleanEntry is pure (no DOM, no GPU) and is the one rule for
// what typed text may become: every page applies it, to what it types and
// to everything that arrives from the room, so a page that skipped it
// cannot put anything else on another screen. createEntry is the DOM card,
// built on the page's thread only (the scene is pageThread), shown while
// the scene is on, its "Taking entries" switch is on and this part's own
// switch is on, on every page but the projected ?presentation one.
//
// The card: a real <input> (a phone's keyboard rises only for one), two
// choices, Worry or Hope, and Send. It sits at the top centre, fixed, with
// 16 px text, so focusing it never zooms or scrolls the page and the
// canvas under it (fixed, 100vw by 100vh) keeps its size and place when
// the keyboard opens. Keys typed into it never reach the canvas: the
// page's key handler stands aside whenever anything else has the focus
// (platform/web.js canvasOwnsKeys), so an "f" typed here is a letter, not
// full screen. It is our own DOM overlay, not the canvas's text field
// (ui.textField, which scenes/README.md now offers viewer pages): a real
// input brings the phone's own keyboard with its autocorrect, dictation and
// paste, and it needs nothing from the viewer page, which takes no taps on
// its picture; the card is DOM above it. autocomplete is off, so the browser keeps
// no history of what was typed. Nothing here stores the text anywhere: it
// goes to the model (entries.js) and the field is emptied.

// The longest entry, in characters, after cleaning.
export const TEXT_MAX = 60;

// What the text atlas draws (gpu/text-atlas.js): printable ASCII and
// Latin-1, queued at boot at every weight. Anything else would be
// rasterised on demand into the one atlas the whole UI shares, so a
// stranger's emoji or a page of CJK could fill it; it is replaced or
// dropped here instead.
const SWAP = new Map([
  [0x2018, "'"], [0x2019, "'"], [0x201A, "'"], [0x201B, "'"], [0x2032, "'"],
  [0x201C, '"'], [0x201D, '"'], [0x201E, '"'], [0x201F, '"'], [0x2033, '"'],
  [0x2010, '-'], [0x2011, '-'], [0x2012, '-'], [0x2013, '-'], [0x2014, '-'], [0x2015, '-'], [0x2212, '-'],
  [0x2026, '...'], [0x2022, '·'], [0x00A0, ' '], [0x202F, ' '], [0x2009, ' '], [0x200A, ' '],
  [0x2002, ' '], [0x2003, ' '], [0x3000, ' '], [0x2028, ' '], [0x2029, ' '],
  [0x0009, ' '], [0x000A, ' '], [0x000B, ' '], [0x000C, ' '], [0x000D, ' ']
]);
const drawable = c => (c >= 0x20 && c <= 0x7E) || (c >= 0xA1 && c <= 0xFF && c !== 0xAD);
const COMBINING = /[̀-ͯ]/g;

// Typed text as it may be shown: one line, the characters the atlas draws
// (curly quotes and long dashes made plain, accents outside Latin-1 taken
// off their letters, everything else dropped: control and invisible
// characters, direction overrides, emoji), runs of spaces made one,
// trimmed, and at most TEXT_MAX characters, cut at a space when one is
// near the end. '' when nothing is left.
export function cleanEntry(raw) {
  if (typeof raw !== 'string') return '';
  // Bound the work a hostile string can ask for before anything else.
  let s = raw.length > TEXT_MAX * 8 ? raw.slice(0, TEXT_MAX * 8) : raw;
  try { s = s.normalize('NFC'); } catch (e) {}
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (drawable(c)) { out += ch; continue; }
    const sw = SWAP.get(c);
    if (sw !== undefined) { out += sw; continue; }
    // a letter with an accent Latin-1 lacks: the letter alone
    let base = '';
    try { base = ch.normalize('NFKD').replace(COMBINING, ''); } catch (e) { base = ''; }
    let ok = base.length > 0;
    for (let i = 0; i < base.length; i++) if (!drawable(base.charCodeAt(i))) { ok = false; break; }
    if (ok && base.length <= 3) out += base;
    // anything else is dropped
  }
  out = out.replace(/ {2,}/g, ' ').trim();
  if (out.length > TEXT_MAX) {
    const cut = out.lastIndexOf(' ', TEXT_MAX);
    out = (cut >= TEXT_MAX - 12 ? out.slice(0, cut) : out.slice(0, TEXT_MAX)).trim();
  }
  return out;
}

// The kind of an entry: 'w' a worry, 'h' a hope. Anything else is null.
export const cleanKind = k => (k === 'w' || k === 'h' ? k : null);

// ---------- the DOM card (page thread only) ----------

const CSS = `
.wq-card { position: fixed; z-index: 50; left: 50%; transform: translateX(-50%);
  top: calc(env(safe-area-inset-top, 0px) + 14px); width: min(92vw, 440px); box-sizing: border-box;
  padding: 10px; border-radius: 14px; background: rgba(12, 14, 18, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.09); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
  font: 15px/1.3 ui-sans-serif, -apple-system, system-ui, "Segoe UI", sans-serif; color: rgb(232, 237, 242);
  transition: opacity 0.4s ease; touch-action: manipulation; }
.wq-card[hidden] { display: none; }
.wq-row { display: flex; gap: 8px; align-items: center; }
.wq-row + .wq-row { margin-top: 8px; }
.wq-input { flex: 1; min-width: 0; font: inherit; font-size: 16px; color: inherit; padding: 9px 11px;
  border-radius: 10px; border: 1px solid rgba(255, 255, 255, 0.14); background: rgba(255, 255, 255, 0.06); outline: none; }
.wq-input:focus { border-color: rgba(110, 168, 254, 0.8); }
.wq-kind { font: inherit; color: rgba(232, 237, 242, 0.7); padding: 7px 14px; border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.12); background: rgba(255, 255, 255, 0.04); cursor: pointer; }
.wq-kind[aria-pressed="true"] { color: rgb(232, 237, 242); border-color: rgba(110, 168, 254, 0.9); background: rgba(110, 168, 254, 0.22); }
.wq-send { font: inherit; color: rgb(232, 237, 242); padding: 7px 16px; border-radius: 999px; margin-left: auto;
  border: 1px solid rgba(110, 168, 254, 0.9); background: rgba(110, 168, 254, 0.35); cursor: pointer; }
.wq-send:disabled { opacity: 0.4; cursor: default; }
.wq-note { font-size: 13px; color: rgba(232, 237, 242, 0.6); min-height: 1.3em; }
`;

const NOTE = {
  shown: 'Sent.', held: 'Sent. It shows once it is let through.', sent: 'Sent.',
  wait: 'One moment before the next.', offline: 'Not connected to the room yet.',
  off: 'Entries are closed.', empty: ''
};
const COOLDOWN_MS = 3000;   // between two sends from this page

// createEntry(model, S, here): { update(), shown(), destroy() }.
// model.submit(S, kind, text) returns one of NOTE's keys. here() says
// whether this page shows the card at all (gpu.js: not on the projected
// ?presentation page, whose screen is the room's).
export function createEntry(model, S, here) {
  if (typeof document === 'undefined' || !document.body) return null;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const card = document.createElement('form');
  card.className = 'wq-card';
  card.hidden = true;
  card.setAttribute('autocomplete', 'off');
  card.setAttribute('aria-label', 'Type a worry or a hope');
  const row1 = document.createElement('div'); row1.className = 'wq-row';
  const input = document.createElement('input');
  input.className = 'wq-input';
  input.type = 'text';
  input.maxLength = TEXT_MAX;
  input.placeholder = 'A worry or a hope, in a few words';
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('enterkeyhint', 'send');
  input.setAttribute('aria-label', 'Your words');
  input.spellcheck = true;
  row1.appendChild(input);
  const row2 = document.createElement('div'); row2.className = 'wq-row';
  const mk = (label, kind) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'wq-kind'; b.textContent = label; b.dataset.kind = kind;
    row2.appendChild(b);
    return b;
  };
  const bWorry = mk('Worry', 'w'), bHope = mk('Hope', 'h');
  const send = document.createElement('button');
  send.type = 'submit'; send.className = 'wq-send'; send.textContent = 'Send';
  row2.appendChild(send);
  const note = document.createElement('div'); note.className = 'wq-note';
  card.appendChild(row1); card.appendChild(row2); card.appendChild(note);
  document.body.appendChild(card);

  let kind = 'w', lastSend = -1e12, noteTimer = 0, shown = false;
  const paint = () => {
    bWorry.setAttribute('aria-pressed', kind === 'w' ? 'true' : 'false');
    bHope.setAttribute('aria-pressed', kind === 'h' ? 'true' : 'false');
    send.disabled = cleanEntry(input.value) === '';
  };
  const say = key => {
    note.textContent = NOTE[key] || '';
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { note.textContent = ''; noteTimer = 0; }, 4000);
  };
  bWorry.addEventListener('click', () => { kind = 'w'; paint(); });
  bHope.addEventListener('click', () => { kind = 'h'; paint(); });
  input.addEventListener('input', paint);
  card.addEventListener('submit', e => {
    e.preventDefault();
    const text = cleanEntry(input.value);
    if (!text) { paint(); return; }
    const t = performance.now();
    if (t - lastSend < COOLDOWN_MS) { say('wait'); return; }
    let r = 'offline';
    try { r = model.submit(S, kind, text); } catch (err) { console.error('[worries] entry', err); }
    if (r === 'shown' || r === 'held' || r === 'sent') { lastSend = t; input.value = ''; input.blur(); }
    say(r);
    paint();
  });
  paint();

  return {
    // Called every frame; touches the DOM only when the card's showing changes.
    update() {
      const want = S.worriesOn === true && S.worriesTaking === true && S.worriesEntryOn !== false && (!here || here());
      if (want === shown) return;
      shown = want;
      card.hidden = !want;
      if (!want && document.activeElement === input) input.blur();
    },
    // Whether the card is up, for the words to leave its strip clear.
    shown: () => shown,
    destroy() {
      if (noteTimer) clearTimeout(noteTimer);
      card.remove(); style.remove();
    }
  };
}
