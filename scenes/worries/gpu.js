// The Worries scene's GPU half: it joins the five parts and keeps each one
// apart, so a part that throws (as it is made or on any frame) is set aside
// with one console line while the others carry on. The list (entries.js)
// is joined to the room first, before any part is made, so entries keep
// flowing even if every drawing part fails.
//
//   entry   the typing card (DOM)               switch worriesEntryOn
//   words   the words round the centre          switch worriesWordsOn
//   flame   the flame simulation                switch worriesFlameOn
//   ignite  the burn's timing (pure, ignite.js) switch worriesIgniteOn
//
// Each frame: the list's tick (burnt worries leave, faded ones go), the
// card, the words (placing, burn), the flame (stepping while letters burn).
// encode: the burning letters into the flame's fuel, the flame's steps
// and its picture. draw: the flame's picture, then the words over it.
//
// Allocation per frame: none here (the parts keep their own rule).
import { pageModel } from './entries.js';
import { createEntry } from './entry.js';
import { createWords } from './words.js';
import { createFlame } from './flame.js';
import { entryBurn, hopeGlow, burning } from './ignite.js';
import { presentationPage } from '../../core/presenting.js';

export function create(ctx) {
  const { S, clock, room } = ctx;
  const model = pageModel();
  model.attach({
    send: room ? (type, body) => room.send(type, body) : null,
    acted: () => ctx.acted(),
    me: room ? () => room.me() : null,
    S
  });

  // A part that throws is set aside: try and catch written out at each
  // call (no closure per frame).
  const dead = new Set();
  function fail(name, e) {
    if (dead.has(name)) return;
    dead.add(name);
    console.error('[worries] ' + name + ' failed; that part is set aside for this page', e);
  }
  // A GPU part's pipelines are checked before it may draw: WebGPU reports a
  // bad shader not as a throw but later, and a frame that used it would be
  // lost for the whole app. So the part waits (pending) until its error
  // scope comes back clean, and is set aside if it does not.
  const pending = new Set();
  function make(name, fn, gpu) {
    const dev = ctx.device;
    if (gpu) { pending.add(name); dev.pushErrorScope('validation'); }
    let part = null;
    try { part = fn() || null; } catch (e) { fail(name, e); }
    if (gpu) {
      dev.popErrorScope().then(err => {
        if (err) fail(name, new Error(err.message));
        pending.delete(name);
        if (ctx.wake) ctx.wake('worries ' + name + ' ready');
      }, e => { fail(name, e); pending.delete(name); });
    }
    return part;
  }
  const ok = (part, name) => !!part && !dead.has(name) && !pending.has(name);

  // ignite is pure: when it fails the burn is set aside, never the words.
  const igniteOn = () => S.worriesIgniteOn !== false && !dead.has('ignite');
  function burnOf(e, now) {
    if (!igniteOn()) return -1;
    try { return entryBurn(e, S, now); } catch (err) { fail('ignite', err); return -1; }
  }
  function glowOf(e, now) {
    if (!igniteOn()) return 0;
    try { return hopeGlow(e, S, now); } catch (err) { fail('ignite', err); return 0; }
  }
  function litNow(now) {
    if (!igniteOn()) return false;
    try { return burning(S, now); } catch (err) { fail('ignite', err); return false; }
  }

  // the card shows on every page but the projected one
  const cardHere = () => !presentationPage();
  const entry = make('entry', () => createEntry(model, S, cardHere));
  const words = make('words', () => createWords(ctx, model, {
    burn: burnOf, glow: glowOf,
    topInset: () => (ok(entry, 'entry') && entry.shown() ? 130 : 0)
  }), true);
  const flame = make('flame', () => createFlame(ctx), true);
  if (flame && words) flame.setSparkSource(out => ok(words, 'words') && words.sparkAt(out));

  return {
    // (a part still being checked is sized too: sizing draws nothing)
    resize(w, h, d) {
      if (words && !dead.has('words')) { try { words.resize(w, h, d); } catch (e) { fail('words', e); } }
      if (flame && !dead.has('flame')) { try { flame.resize(w, h, d); } catch (e) { fail('flame', e); } }
    },
    update(t, dt) {
      const now = clock.now();
      if (!dead.has('list')) { try { model.tick(S, now); } catch (e) { fail('list', e); } }
      if (ok(entry, 'entry')) { try { entry.update(); } catch (e) { fail('entry', e); } }
      if (ok(words, 'words')) { try { words.update(t, dt); } catch (e) { fail('words', e); } }
      if (ok(flame, 'flame')) {
        const n = ok(words, 'words') ? words.burning() : 0;
        // the prototype's spark rate at its defaults, by how much is alight
        try { flame.update(t, dt, litNow(now) && n > 0, 0.65 * Math.min(1, n / 12)); } catch (e) { fail('flame', e); }
      }
    },
    encode(enc) {
      if (!ok(flame, 'flame')) return;
      try {
        const fp = flame.fuelPass(enc);
        if (fp) {
          if (ok(words, 'words')) { try { words.drawFuel(fp, flame.fuelFormat); } catch (e) { fail('words', e); } }
          fp.end();
        }
        flame.encode(enc);
      } catch (e) { fail('flame', e); }
    },
    draw(pass) {
      if (ok(flame, 'flame')) { try { flame.draw(pass); } catch (e) { fail('flame', e); } }
      if (ok(words, 'words')) { try { words.draw(pass); } catch (e) { fail('words', e); } }
    },
    busy() {
      let b = false;
      if (ok(words, 'words')) { try { b = words.busy() || b; } catch (e) { fail('words', e); } }
      if (ok(flame, 'flame')) { try { b = flame.busy() || b; } catch (e) { fail('flame', e); } }
      return b;
    },
    destroy() {
      for (const p of [entry, words, flame]) { try { if (p) p.destroy(); } catch (e) {} }
    }
  };
}
