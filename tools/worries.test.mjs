// The Worries scene (scenes/worries/), checked without a browser:
//
//   - typed text: trimmed, one line, at most 60 characters, cut at a space;
//     characters the text atlas cannot draw replaced or dropped (curly
//     quotes, long dashes, emoji, control and direction characters).
//   - the room: a keeper and two viewers joined by a stand-in for the bus
//     (every message through JSON, every body inside the bus's caps); the
//     viewers show what the keeper shows, take words only from the keeper,
//     and a late joiner asks for the texts and gets them.
//   - placement: the same entry at the same moment lands in the same place
//     on every screen, and the blocks are pushed apart the same way.
//   - approval: in hold mode nothing shows until it is let through; a
//     dropped entry never shows; a removed one leaves every screen.
//   - caps: 16 on screen (the oldest retired), 12 waiting, one entry per
//     member every 4 s, the act inside 256 characters.
//   - the burn: hopes never burn and brighten; worries are gone by the end;
//     moving Burn length during a burn or after it changes nothing on
//     screen ("when we arrive we arrive").
//   - nothing typed reaches the saved record, a snapshot, the act or S.
//
// Run: node --test tools/worries.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const imp = s => import(pathToFileURL(path.join(ROOT, s)).href);

const { cleanEntry, TEXT_MAX } = await imp('scenes/worries/entry.js');
const { createModel, SHOWN_MAX, HELD_MAX, SLOTS, FLUSH_MS, MEMBER_MS } = await imp('scenes/worries/entries.js');
const ig = await imp('scenes/worries/ignite.js');
const { placeEntry, fieldOf, relax, wrapLines } = await imp('scenes/worries/words.js');
const { EVENT_MAX } = await imp('core/room-bus.js');
const { VALUE_MAX } = await imp('core/acts.js');
const scenes = await imp('core/scenes.js');
scenes.enableScenes(['worries']);
let fakeNow = 1765400000000;
scenes.setSceneHooks({ now: () => fakeNow });
await imp('scenes/worries/def.js');

const tick = ms => new Promise(r => setTimeout(r, ms));
const baseS = over => Object.assign({ worriesOn: true, worriesTaking: true, worriesMode: 'typed', worriesBurnAt: 0, worriesBurnLen: 12, worriesBurnS: 12 }, over || {});

// A keeper and its viewers on a stand-in bus: a message goes to every
// other page as JSON, from the sender's member id, as the hall relays it.
function room() {
  const pages = [];
  const sizes = [];
  let clock = 1765400000000;
  function page(id, follower, S) {
    const p = { id, S, acted: 0 };
    p.m = createModel({
      now: () => clock, follower,
      me: () => id,
      acted: () => { p.acted++; },
      send: (type, body) => {
        const json = JSON.stringify(body);
        sizes.push(json.length);
        for (const q of pages) if (q !== p) q.m.take({ type, body: JSON.parse(json) }, id);
        return true;
      }
    });
    p.m.attach({ S });
    pages.push(p);
    return p;
  }
  // the act, from the keeper to every viewer, through JSON
  function act(keeper) {
    const v = keeper.m.actOf();
    const json = JSON.stringify(v);
    for (const q of pages) if (q !== keeper) q.m.actTake(JSON.parse(json));
    return json;
  }
  return { page, act, sizes, advance: ms => { clock += ms; }, now: () => clock };
}
const texts = p => p.m.model.shown.map(e => e.k + ':' + e.t).sort();

test('typed text is trimmed, one line, capped, and only what the atlas draws', () => {
  assert.equal(cleanEntry('   hello   world  '), 'hello world');
  assert.equal(cleanEntry('two\nlines\tand\r\ntabs'), 'two lines and tabs');
  assert.equal(cleanEntry('“quoted” — it’s fine…'), '"quoted" - it\'s fine...');
  assert.equal(cleanEntry('café naïve'), 'café naïve', 'Latin-1 kept');
  assert.equal(cleanEntry('őłč'), 'oc', 'accents outside Latin-1 come off; a letter with none is dropped');
  assert.equal(cleanEntry('fire \u{1F525}\u{1F525} here'), 'fire here', 'emoji dropped');
  assert.equal(cleanEntry('a‮evil‬​b\u0007c­d'), 'aevilbcd', 'direction, zero width, control and soft hyphen dropped');
  assert.equal(cleanEntry('你好'), '', 'nothing drawable is nothing');
  assert.equal(cleanEntry(42), '');
  const long = 'word '.repeat(30);
  const c = cleanEntry(long);
  assert.ok(c.length <= TEXT_MAX && c.length >= TEXT_MAX - 12, 'cut near the cap: ' + c.length);
  assert.ok(!c.endsWith(' ') && c.endsWith('word'), 'cut at a space');
  assert.equal(cleanEntry('x'.repeat(200)).length, TEXT_MAX, 'no space: cut hard');
  for (const ch of cleanEntry('\u0000\u001F\u007F\u0080\u009F ok \uD800 ￿')) {
    const n = ch.codePointAt(0);
    assert.ok((n >= 0x20 && n <= 0x7E) || (n >= 0xA1 && n <= 0xFF), 'drawable: ' + n.toString(16));
  }
});

test('show as typed: every viewer shows what the keeper shows, inside the caps', async () => {
  const r = room();
  const S = baseS();
  const keeper = r.page(7, false, S);
  const a = r.page(11, true, baseS()), b = r.page(12, true, baseS());
  r.act(keeper);
  assert.equal(a.m.submit(a.S, 'w', '  my   worry ’s here '), 'sent');
  assert.equal(b.m.submit(b.S, 'h', 'a hope'), 'sent');
  assert.equal(keeper.m.submit(S, 'w', 'typed on the laptop'), 'shown');
  assert.deepEqual(texts(keeper), ['h:a hope', "w:my worry 's here", 'w:typed on the laptop']);
  await tick(FLUSH_MS + 50);
  r.act(keeper);
  assert.deepEqual(texts(a), texts(keeper));
  assert.deepEqual(texts(b), texts(keeper));
  for (const p of [a, b]) for (const e of p.m.model.shown) {
    const k = keeper.m.model.shown.find(x => x.n === e.n);
    assert.ok(k && k.slot === e.slot && k.at === e.at && k.k === e.k, 'same number, slot, time and kind');
    assert.equal(Object.keys(e).sort().join(), 'at,k,n,slot,t', 'no sender kept with an entry');
  }
  for (const n of r.sizes) assert.ok(n <= EVENT_MAX, 'body ' + n + ' over ' + EVENT_MAX);
});

test('viewers take words only from the keeper the act names', () => {
  const r = room();
  const keeper = r.page(7, false, baseS());
  const v = r.page(11, true, baseS());
  r.act(keeper);
  v.m.take({ type: 'show', body: { e: [[99, 'w', 0, r.now(), 'forged by a stranger']] } }, 11);
  v.m.take({ type: 'show', body: { e: [[99, 'w', 0, r.now(), 'forged by a stranger']] } }, 3);
  assert.equal(v.m.model.shown.length, 0);
  v.m.take({ type: 'show', body: { e: [[1, 'w', 40, r.now(), 'bad slot'], [2, 'x', 0, r.now(), 'bad kind'], [3, 'w', 0, 'then', 'bad time']] } }, 7);
  assert.equal(v.m.model.shown.length, 0, 'malformed rows refused');
  v.m.take({ type: 'show', body: { e: [[4, 'w', 2, r.now(), 'ok \u{1F525} from the keeper']] } }, 7);
  assert.deepEqual(texts(v), ['w:ok from the keeper'], 'and cleaned again on arrival');
  // a viewer never keeps: an add reaching it is dropped
  v.m.take({ type: 'add', body: { k: 'w', t: 'x' } }, 3);
  assert.equal(v.m.model.shown.length, 1);
});

test('a late joiner asks for the texts and gets them', async () => {
  const r = room();
  const keeper = r.page(7, false, baseS());
  for (let i = 0; i < 5; i++) { keeper.m.submit(keeper.S, i % 2 ? 'h' : 'w', 'entry number ' + i); }
  await tick(FLUSH_MS + 50);
  const late = r.page(20, true, baseS());
  r.act(keeper);                       // the act lists five it has never seen: it sends want
  await tick(FLUSH_MS * 2 + 100);
  r.act(keeper);
  assert.deepEqual(texts(late), texts(keeper));
});

test('placement: the same entry at the same moment is in the same place on every screen', () => {
  const f1 = fieldOf({ edgeInset: 0 }, 390, 844, 0, {});
  const f2 = fieldOf({ edgeInset: 0 }, 390, 844, 0, {});
  const t = 1765400123456;
  for (let s = 0; s < SLOTS; s++) {
    const p = placeEntry(s, t, f1, 80, 18, {}), q = placeEntry(s, t, f2, 80, 18, {});
    assert.deepEqual(p, q);
    assert.ok(p.x >= 0 && p.x <= 390 && p.y >= 0 && p.y <= 844);
  }
  // evenly round the centre: the first eight slots' mean sits near it
  let mx = 0, my = 0;
  for (let s = 0; s < 8; s++) { const p = placeEntry(s, t, f1, 1, 1, {}); mx += p.x / 8; my += p.y / 8; }
  assert.ok(Math.abs(mx - f1.cx) < 0.15 * f1.rx && Math.abs(my - f1.cy) < 0.15 * f1.ry, 'centred: ' + mx.toFixed(1) + ', ' + my.toFixed(1));
  // it drifts, slowly
  const a = placeEntry(3, t, f1, 1, 1, {}), b = placeEntry(3, t + 1000, f1, 1, 1, {});
  const d = Math.hypot(a.x - b.x, a.y - b.y);
  assert.ok(d > 0 && d < 4, 'a second moves it a little: ' + d.toFixed(2));
  // pushing apart: same in, same out, and no overlap left
  const mk = () => { const x = new Float64Array(16), y = new Float64Array(16), hw = new Float64Array(16).fill(70), hh = new Float64Array(16).fill(16); for (let s = 0; s < 16; s++) { const p = placeEntry(s, t, f1, 70, 16, {}); x[s] = p.x; y[s] = p.y; } return { x, y, hw, hh }; };
  const A = mk(), B = mk();
  relax(A.x, A.y, A.hw, A.hh, 16, f1, 12); relax(B.x, B.y, B.hw, B.hh, 16, f1, 12);
  assert.deepEqual(Array.from(A.x), Array.from(B.x));
  assert.deepEqual(Array.from(A.y), Array.from(B.y));
  // two lines, balanced
  const m = s => s.length * 7;
  const lines = wrapLines('I am afraid I will not be enough', m, 160);
  assert.equal(lines.length, 2);
  assert.ok(Math.abs(lines[0].length - lines[1].length) <= 5, 'even: ' + lines.join(' / '));
  assert.equal(lines.join(' '), 'I am afraid I will not be enough');
});

test('hold for approval: nothing shows until let through; dropped never shows; removed leaves every screen', async () => {
  const r = room();
  const S = baseS({ worriesMode: 'hold' });
  const keeper = r.page(7, false, S);
  const v = r.page(11, true, baseS({ worriesMode: 'hold' }));
  r.act(keeper);
  assert.equal(keeper.m.submit(S, 'w', 'first'), 'held');
  v.m.submit(v.S, 'w', 'second');
  r.advance(MEMBER_MS);
  assert.equal(keeper.m.model.shown.length, 0);
  assert.deepEqual(keeper.m.model.held.map(e => e.t), ['first', 'second']);
  await tick(FLUSH_MS + 50);
  r.act(keeper);
  assert.equal(v.m.model.shown.length, 0, 'the viewer shows nothing held');
  assert.equal(JSON.parse(r.act(keeper)).s, '', 'the act lists nothing held');
  const [h1, h2] = keeper.m.model.held;
  assert.ok(keeper.m.dropHeld(h1.id));
  assert.ok(keeper.m.letThrough(h2.id));
  await tick(FLUSH_MS + 50);
  r.act(keeper);
  assert.deepEqual(texts(v), ['w:second']);
  assert.deepEqual(texts(keeper), ['w:second']);
  assert.equal(keeper.m.model.held.length, 0);
  // removed by the presenter: off the keeper, and off the viewer with the act
  assert.ok(keeper.m.remove(keeper.m.model.shown[0].n));
  r.act(keeper);
  assert.equal(v.m.model.shown.length, 0);
  assert.equal(v.m.model.fading.length, 1, 'it fades out');
  // held cap
  for (let i = 0; i < HELD_MAX + 5; i++) keeper.m.submit(S, 'h', 'h' + i);
  assert.equal(keeper.m.model.held.length, HELD_MAX);
  assert.equal(keeper.m.model.held[0].t, 'h5', 'the oldest waiting dropped first');
});

test('caps: 16 shown with the oldest retired, one entry per member every 4 s, a small act', () => {
  const r = room();
  const S = baseS();
  const keeper = r.page(7, false, S);
  for (let i = 0; i < SHOWN_MAX + 4; i++) { keeper.m.submit(S, 'w', 'entry ' + i + ' ' + 'x'.repeat(40)); r.advance(10); }
  assert.equal(keeper.m.model.shown.length, SHOWN_MAX);
  assert.equal(keeper.m.model.shown[0].t.startsWith('entry 4 '), true, 'the four oldest retired');
  const slots = new Set(keeper.m.model.shown.map(e => e.slot));
  assert.equal(slots.size, SHOWN_MAX, 'no two shown share a place');
  // a member typing fast
  keeper.m.take({ type: 'add', body: { k: 'w', t: 'one' } }, 50);
  keeper.m.take({ type: 'add', body: { k: 'w', t: 'two' } }, 50);
  assert.equal(keeper.m.model.shown.filter(e => e.t === 'two').length, 0);
  r.advance(MEMBER_MS);
  keeper.m.take({ type: 'add', body: { k: 'w', t: 'two' } }, 50);
  assert.equal(keeper.m.model.shown.filter(e => e.t === 'two').length, 1);
  // closed: refused
  S.worriesTaking = false;
  assert.equal(keeper.m.submit(S, 'w', 'late'), 'off');
  // the act at a talk's worth of entries and more stays inside its cap
  const big = createModel({ now: () => 0, follower: false, me: () => 123456 });
  big.attach({ S: baseS() });
  for (let i = 0; i < 5000; i++) { big.submit(big.model.S, 'w', 'w'); if (i % 500 === 0) big.tick(big.model.S, 1e9); }
  const json = JSON.stringify(big.actOf());
  assert.ok(json.length <= VALUE_MAX, 'act ' + json.length);
});

test('the burn: hopes stay and brighten, worries are gone by the end', () => {
  const S = baseS({ worriesBurnS: 12 });
  const t0 = 1765400000000;
  const w = { k: 'w', at: t0 - 5000 }, h = { k: 'h', at: t0 - 5000 }, later = { k: 'w', at: t0 + 1000 };
  ig.stampBurn(S, t0);
  assert.equal(S.worriesBurnLen, 12);
  assert.equal(ig.entryBurn(h, S, t0 + 6000), -1, 'a hope does not burn');
  assert.equal(ig.entryBurn(later, S, t0 + 6000), -1, 'typed after the stamp: not this burn');
  assert.ok(ig.hopeGlow(h, S, t0 + 11000) > 0.99, 'a hope brightens');
  assert.ok(ig.hopeGlow(h, S, t0 + 600000) > 0.99, 'and stays bright');
  assert.equal(ig.hopeGlow(h, S, t0 - 1), 0);
  for (let i = 0; i <= 20; i++) {
    const pos = i / 20, seed = (i * 0.37) % 1;
    assert.equal(ig.letterBurn(ig.entryBurn(w, S, t0 + 12000), pos, seed), 1, 'every letter gone at the end');
    assert.equal(ig.letterBurn(ig.entryBurn(w, S, t0), pos, seed), 0, 'none at the stamp');
  }
  // the ends of a line catch first
  assert.ok(ig.letterBurn(0.3, 0, 0.5) > ig.letterBurn(0.3, 0.5, 0.5));
  // the keeper drops a burnt worry, keeps the hope
  const r = room();
  const keeper = r.page(7, false, S);
  S.worriesBurnAt = 0;
  keeper.m.submit(S, 'w', 'burn me'); keeper.m.submit(S, 'h', 'keep me');
  r.advance(1000);
  ig.stampBurn(S, r.now());
  keeper.m.tick(S, r.now() + 6000);
  assert.equal(keeper.m.model.shown.length, 2, 'mid-burn both still listed');
  keeper.m.tick(S, r.now() + 12500);
  assert.deepEqual(texts(keeper), ['h:keep me']);
});

test('moving Burn length during a burn or after it changes nothing on screen', () => {
  const ctl = id => scenes.sceneControls().find(c => c.id === id);
  const S = baseS({ worriesLit: false });
  const e = { k: 'w', at: fakeNow - 1000 };
  ctl('worriesBurnS').set(S, 12);
  ctl('worriesLit').set(S, 1);                 // lit, with the length copied
  assert.equal(S.worriesBurnAt, fakeNow);
  assert.equal(S.worriesBurnLen, 12);
  const look = t => [ig.entryBurn(e, S, t), ig.letterBurn(ig.entryBurn(e, S, t), 0.3, 0.6), ig.hopeGlow({ k: 'h', at: e.at }, S, t), ig.burning(S, t)];
  const mid = fakeNow + 5000, after = fakeNow + 60000;
  const before = [look(mid), look(after)];
  for (const s of [4, 30, 40]) {
    ctl('worriesBurnS').set(S, s);
    assert.deepEqual([look(mid), look(after)], before, 'Burn length ' + s + ' s moved nothing');
  }
  assert.equal(ctl('worriesBurnS').formatAt(12), '12 s');
  // the next burn takes the new length
  fakeNow += 120000;
  ctl('worriesBurnNow').set(S);
  assert.equal(S.worriesBurnLen, 40);
  assert.equal(S.worriesBurnAt, fakeNow);
});

test('nothing typed reaches the saved record, a snapshot, the act or S', () => {
  const sc = scenes.sceneById('worries');
  assert.ok(sc, 'the scene is on this page');
  const S = {};
  scenes.sceneInit(S);
  S.worriesOn = true; S.worriesTaking = true;
  const r = room();
  const keeper = r.page(7, false, S);
  const secret = 'a very private worry 7319';
  keeper.m.submit(S, 'w', secret);
  S.worriesMode = 'hold';
  keeper.m.submit(S, 'h', secret + ' held');
  assert.equal(keeper.m.model.shown.length, 1);
  const saved = JSON.stringify(scenes.sceneStateInto(S, {}));
  const machine = JSON.stringify(scenes.sceneMachineOf(S));
  assert.ok(!saved.includes('7319') && !machine.includes('7319'), 'not in the record or a snapshot');
  assert.ok(!JSON.stringify(keeper.m.actOf()).includes('7319'), 'not in the act');
  for (const k in S) assert.ok(typeof S[k] !== 'string' || !S[k].includes('7319'), 'not on S (' + k + ')');
  // every key the scene saves is a setting, never a list
  for (const k of sc.sharedKeys) assert.ok(['boolean', 'number', 'string'].includes(typeof S[k]));
  // the drawer's lists and Clear are this machine's: no preset or step holds them
  for (const id of ['worriesHeld', 'worriesShown', 'worriesHeldTap', 'worriesClear']) {
    assert.equal(scenes.sceneControls().find(c => c.id === id).machine, true, id);
  }
  assert.deepEqual(sc.machineKeys, ['worriesQuality']);
});
