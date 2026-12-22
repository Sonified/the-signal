// The Worries scene's list of entries: who holds it, how it reaches every
// screen, and how strangers' words are let through. Pure (no DOM, no GPU,
// no store): createModel is tested on its own (tools/worries.test.mjs), and
// pageModel() is the one list this page keeps, shared by def.js (the room,
// the act and the drawer's lists) and gpu.js (the parts).
//
// Who holds it. The keeper is every page that follows nobody: the laptop
// presenting (it broadcasts), or a page on its own, with no room at all,
// where typed entries go straight into its own list. A follower (a viewer
// on ?livestream or ?follow=) keeps no list of its own: it sends what its
// person types to the room and shows what the keeper says is shown.
//
// The wire (core/room-bus.js events under 'worries', each body well inside
// EVENT_MAX, 512 characters as JSON; the relay allows a member 2 events a
// second, a burst of 5):
//   add   any page -> room   { k, t }                  a typed entry (k 'w' or 'h')
//   show  keeper  -> room    { e: [[n, k, slot, at, t], ..] }   entries shown,
//                            packed up to SHOW_PACK characters, sent at most
//                            every FLUSH_MS (under the relay's rate)
//   want  viewer  -> room    0                         "I lack some texts"
// and the scene's live act (core/acts.js, under 'worries', at most 256
// characters, sent with every state to every viewer and late joiner):
//   { h, q, s }   h the keeper's member id on the room bus, q its last
//                 entry number, s the numbers shown now ('.'-joined base 36)
// The act is the authority: a viewer shows exactly the entries in s, takes
// texts only from member h (the relay stamps who sent a message, so nobody
// else can put words on the screens, approval mode or not), fades out an
// entry s no longer lists (removed, retired, burnt or cleared), and asks
// with want for a text it lacks (a late joiner). The keeper answers wants
// by sending its whole list again, at most every WANT_MS.
//
// Care with strangers' words (worriesMode): 'typed' shows an entry as soon
// as the keeper hears it; 'hold' keeps it in the keeper's waiting list
// (HELD_MAX, oldest dropped first) until the presenter lets it through or
// drops it in the drawer. In both the presenter can remove any shown entry.
// Every text is cleaned (entry.js cleanEntry) where it is typed and again
// wherever it arrives. The keeper takes one entry per member every
// MEMBER_MS (that member id is kept only for the timing, in memory, never
// with an entry). No entry carries a name or an id of who wrote it.
//
// Nothing here is saved. The list lives in this module's memory for the
// page's life: it is not on S, so no save, preset, Journey step or
// snapshot carries a typed word; the act carries numbers only.
import { cleanEntry, cleanKind } from './entry.js';
import { entryBurnt } from './ignite.js';

export const SHOWN_MAX = 16;   // entries on screen at once; past it the oldest is retired
export const SLOTS = 20;       // places round the centre (words.js), more than SHOWN_MAX so a retiring entry keeps its own while it fades
export const HELD_MAX = 12;    // entries waiting for approval
export const FADE_OUT_MS = 2500;
export const FLUSH_MS = 600;
export const WANT_MS = 4000;
export const MEMBER_MS = 4000;
export const SHOW_PACK = 480;
const SLOT_REST_MS = 3000;     // a retired entry's slot is left free this long

const b36 = n => n.toString(36);

// deps: { now() (room ms), follower: bool or a function returning one, send(type, body) -> bool, acted(), me() -> member id }
export function createModel(deps) {
  const d = Object.assign({ now: () => Date.now(), follower: false, send: null, acted: null, me: null }, deps || {});
  const m = {
    shown: [],     // { n, k, t, at, slot }
    fading: [],    // { n, k, t, at, slot, off } off: when it left the list (room ms)
    held: [],      // keeper: { id, k, t }
    version: 0,    // moves whenever shown or fading change
    heldVersion: 0,
    S: null
  };
  let seq = 0, heldSeq = 0;
  let hostId = 0, actSeq = 0, actIds = null;     // a follower's view of the keeper
  const known = new Map();                       // a follower's texts by n
  const outQ = [];                               // the keeper's numbers waiting to go out in show
  let flushTimer = 0, lastFlush = -1e12, lastResend = -1e12, lastWant = -1e12;
  const lastFrom = new Map();

  const isKeeper = () => !(typeof d.follower === 'function' ? d.follower() : d.follower);
  const changed = () => { m.version++; };
  const findShown = n => { for (let i = 0; i < m.shown.length; i++) if (m.shown[i].n === n) return i; return -1; };

  function freeSlot(now) {
    const used = new Uint8Array(SLOTS);
    for (const e of m.shown) used[e.slot] = 1;
    for (const e of m.fading) if (now - e.off < SLOT_REST_MS) used[e.slot] = 2;
    for (let s = 0; s < SLOTS; s++) if (!used[s]) return s;
    for (let s = 0; s < SLOTS; s++) if (used[s] !== 1) return s;
    return 0;
  }
  function retireAt(i, now) {
    const e = m.shown[i];
    m.shown.splice(i, 1);
    e.off = now;
    m.fading.push(e);
    changed();
  }
  function tellViewers() { if (isKeeper() && d.acted) { try { d.acted(); } catch (e) {} } }

  // ---- the keeper ----
  function showEntry(k, t, now) {
    while (m.shown.length >= SHOWN_MAX) {
      let oldest = 0;
      for (let i = 1; i < m.shown.length; i++) if (m.shown[i].at < m.shown[oldest].at) oldest = i;
      retireAt(oldest, now);
    }
    const e = { n: ++seq, k, t, at: Math.round(now), slot: freeSlot(now) };
    m.shown.push(e);
    changed();
    queueOut(e.n);
    tellViewers();
    return e;
  }
  function queueOut(n) {
    if (outQ.indexOf(n) < 0) outQ.push(n);
    scheduleFlush();
  }
  function scheduleFlush() {
    if (flushTimer || !outQ.length || !d.send) return;
    const wait = Math.max(0, lastFlush + FLUSH_MS - perfNow());
    flushTimer = setTimeout(flush, wait);
  }
  // One show event: as many queued entries as fit SHOW_PACK characters.
  function flush() {
    flushTimer = 0;
    if (!d.send) return;
    lastFlush = perfNow();
    const pack = [];
    let size = 8;
    while (outQ.length) {
      const i = findShown(outQ[0]);
      if (i < 0) { outQ.shift(); continue; }
      const e = m.shown[i];
      const row = [e.n, e.k, e.slot, e.at, e.t];
      const len = JSON.stringify(row).length + 1;
      if (pack.length && size + len > SHOW_PACK) break;
      pack.push(row); size += len; outQ.shift();
    }
    if (pack.length) { try { d.send('show', { e: pack }); } catch (e) {} }
    scheduleFlush();
  }
  // An entry offered on this keeper (typed here, or an add from the room).
  function offer(k, t, from, now) {
    const S = m.S;
    if (!S || S.worriesOn !== true || S.worriesTaking !== true) return 'off';
    k = cleanKind(k); t = cleanEntry(t);
    if (!k || !t) return 'empty';
    if (from) {
      const last = lastFrom.get(from);
      if (last !== undefined && now - last < MEMBER_MS) return 'wait';
      lastFrom.set(from, now);
      if (lastFrom.size > 500) lastFrom.clear();
    }
    if (S.worriesMode === 'hold') {
      m.held.push({ id: ++heldSeq, k, t });
      while (m.held.length > HELD_MAX) m.held.shift();
      m.heldVersion++;
      return 'held';
    }
    showEntry(k, t, now);
    return 'shown';
  }

  // ---- a follower ----
  function followerShow(row, now) {
    if (!Array.isArray(row) || row.length < 5) return;
    const n = row[0], k = cleanKind(row[1]), slot = row[2], at = row[3], t = cleanEntry(row[4]);
    if (!Number.isInteger(n) || n <= 0 || !k || !t || !Number.isInteger(slot) || slot < 0 || slot >= SLOTS || !Number.isFinite(at)) return;
    known.set(n, { n, k, t, at, slot });
    if (known.size > 200) { for (const key of known.keys()) { if (known.size <= 150) break; if (findShown(key) < 0) known.delete(key); } }
    // shown at once unless the act, which knows of n, does not list it
    if (findShown(n) >= 0) return;
    if (actIds && n <= actSeq && actIds.indexOf(n) < 0) return;
    m.shown.push({ n, k, t, at, slot });
    changed();
    // never more than the keeper may show, whatever arrives before its act
    while (m.shown.length > SHOWN_MAX) {
      let oldest = 0;
      for (let i = 1; i < m.shown.length; i++) if (m.shown[i].n < m.shown[oldest].n) oldest = i;
      retireAt(oldest, now);
    }
  }
  function reconcile(now) {
    if (!actIds) return;
    for (let i = m.shown.length - 1; i >= 0; i--) {
      const e = m.shown[i];
      if (e.n <= actSeq && actIds.indexOf(e.n) < 0) retireAt(i, now);
    }
    let missing = false;
    for (const n of actIds) {
      if (findShown(n) >= 0) continue;
      const e = known.get(n);
      if (e) { m.shown.push({ n: e.n, k: e.k, t: e.t, at: e.at, slot: e.slot }); changed(); }
      else missing = true;
    }
    if (missing && d.send && hostId && now - lastWant > WANT_MS * 0.75) {
      lastWant = now;
      try { d.send('want', 0); } catch (e) {}
    }
  }

  const api = {
    model: m,
    isKeeper,
    setFollower(on) { d.follower = !!on; },
    // The room handle and the page's S, from gpu.js once its half loads.
    attach({ send, acted, me, S }) {
      if (typeof send === 'function') d.send = send;
      if (typeof acted === 'function') d.acted = acted;
      if (typeof me === 'function') d.me = me;
      if (S) m.S = S;
      scheduleFlush();
    },
    // This page's person sends an entry. Returns 'shown' | 'held' | 'sent' |
    // 'off' | 'empty' | 'wait' | 'offline'.
    submit(S, k, t) {
      if (S && !m.S) m.S = S;
      const now = d.now();
      if (isKeeper()) return offer(k, t, 0, now);
      if (!S || S.worriesOn !== true || S.worriesTaking !== true) return 'off';
      k = cleanKind(k); t = cleanEntry(t);
      if (!k || !t) return 'empty';
      let ok = false;
      try { ok = !!(d.send && d.send('add', { k, t })); } catch (e) { ok = false; }
      return ok ? (S.worriesMode === 'hold' ? 'held' : 'sent') : 'offline';
    },
    // A room bus message (core/room-bus.js take): { type, body }, from a member id.
    take(msg, from) {
      if (!msg || typeof msg !== 'object') return;
      const now = d.now();
      const type = msg.type, b = msg.body;
      if (type === 'add' || type === 'worries.add') {
        if (!isKeeper() || !b || typeof b !== 'object') return;
        offer(b.k, b.t, Number.isFinite(from) && from > 0 ? from : -1, now);
      } else if (type === 'show' || type === 'worries.show') {
        if (isKeeper() || !hostId || from !== hostId || !b || !Array.isArray(b.e)) return;
        for (let i = 0; i < b.e.length && i < 16; i++) followerShow(b.e[i], now);
      } else if (type === 'want' || type === 'worries.want') {
        if (!isKeeper() || now - lastResend < WANT_MS) return;
        lastResend = now;
        for (const e of m.shown) queueOut(e.n);
      }
    },
    // The act: the keeper's value now, and a follower's taking of it.
    actOf() {
      // nothing to say while the scene is off here (or not yet loaded)
      if (!isKeeper() || !m.S || m.S.worriesOn !== true) return undefined;
      let s = '';
      for (let i = 0; i < m.shown.length; i++) s += (i ? '.' : '') + b36(m.shown[i].n);
      let h = 0;
      try { h = d.me ? (d.me() || 0) : 0; } catch (e) { h = 0; }
      return { h, q: seq, s };
    },
    actTake(x) {
      if (isKeeper()) return;
      if (!x || typeof x !== 'object') return;     // none sent: keep what is shown
      const h = Number.isFinite(x.h) ? x.h : 0;
      const q = Number.isFinite(x.q) ? x.q : 0;
      const ids = [];
      if (typeof x.s === 'string' && x.s.length <= 240) {
        for (const p of x.s.split('.')) { const n = parseInt(p, 36); if (Number.isInteger(n) && n > 0 && ids.length < SHOWN_MAX) ids.push(n); }
      }
      // a keeper that numbers from 1 again (it reloaded): its numbers are
      // new entries. Its member id alone may change with a new link.
      if (q < actSeq) {
        known.clear();
        const now = d.now();
        for (let i = m.shown.length - 1; i >= 0; i--) retireAt(i, now);
      }
      hostId = h; actSeq = q; actIds = ids;
      reconcile(d.now());
    },
    // ---- the presenter's hands (drawer rows) ----
    letThrough(id) {
      const i = m.held.findIndex(e => e.id === id);
      if (i < 0) return false;
      const e = m.held.splice(i, 1)[0];
      m.heldVersion++;
      showEntry(e.k, e.t, d.now());
      return true;
    },
    dropHeld(id) {
      const i = m.held.findIndex(e => e.id === id);
      if (i < 0) return false;
      m.held.splice(i, 1);
      m.heldVersion++;
      return true;
    },
    remove(n) {
      if (!isKeeper()) return false;
      const i = findShown(n);
      if (i < 0) return false;
      retireAt(i, d.now());
      tellViewers();
      return true;
    },
    clear() {
      if (!isKeeper()) return;
      const now = d.now();
      for (let i = m.shown.length - 1; i >= 0; i--) retireAt(i, now);
      if (m.held.length) { m.held.length = 0; m.heldVersion++; }
      outQ.length = 0;
      tellViewers();
    },
    // Each frame: the burnt worries leave the keeper's list, and the faded
    // ones leave the fading list. No allocation unless something leaves.
    tick(S, now) {
      if (S && !m.S) m.S = S;
      if (isKeeper() && S) {
        let any = false;
        for (let i = m.shown.length - 1; i >= 0; i--) {
          if (entryBurnt(m.shown[i], S, now)) { m.shown.splice(i, 1); any = true; }
        }
        if (any) { changed(); tellViewers(); }
      }
      for (let i = m.fading.length - 1; i >= 0; i--) {
        if (now - m.fading[i].off > FADE_OUT_MS) { m.fading.splice(i, 1); changed(); }
      }
    }
  };
  return api;
}

const perfNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// ---------- this page's one list ----------
let page = null;
export function pageModel(deps) {
  if (!page) page = createModel(deps);
  return page;
}
