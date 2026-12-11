// The room bus, page side (core/room-bus.js): routing by type, join and
// leave, presence coalescing, the size cap, and the strokes still reaching
// the brush exactly as the hall used to hand them.
//
//   node --test tools/room-bus.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { busOpen, busTake, busPeer, busSetSend, busSetStrokes, PRES_MS, BODY_MAX } from '../core/room-bus.js';

const tick = ms => new Promise(r => setTimeout(r, ms));

// A fresh link: an outbound log, this page as member `me`.
function link(me = 1) {
  const sent = [];
  busSetSend(m => sent.push(m), () => me);
  return sent;
}

test('strokes reach brushTake, one argument, the same object; bus frames do not', () => {
  const calls = [];
  busSetStrokes(function () { calls.push([...arguments]); });
  link();
  const stroke = { t: 's', k: 0, h: 10, w: 5, d: 1, p: [1, 2, 3, 4], id: 7 };
  busTake(stroke);
  busTake({ t: 'other', id: 7 });   // not the bus's: the brush decides, as before
  busTake({ t: 'bb', ps: [], es: [] });
  busTake({ t: 'bs', you: 1, ids: [1], ps: [] });
  busTake({ t: 'bp', y: 'x.y', b: 1 });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].length, 1, 'one argument, so brushTake reads from as undefined');
  assert.equal(calls[0][0], stroke, 'the very message');
  assert.equal(calls[1][0].t, 'other');
  busSetSend(null);
});

test('routing by type: each opener takes its own, unknown types and its own echo are dropped', () => {
  link(1);
  const got = { people: [], toss: [] };
  const a = busOpen('people', { types: ['wave'], presence: ['pos'], take: (m, from) => got.people.push([m.type, m.body, from]) });
  const b = busOpen('toss', { types: ['toss.ball'], take: (m, from) => got.toss.push([m.type, m.body, from]) });
  busTake({ t: 'bb',
    ps: [[2, 'people.pos', { x: 0.5 }], [3, 'ghost.pos', { x: 1 }], [1, 'people.pos', { x: 9 }]],
    es: [[2, 'toss.ball', { v: 3 }], [4, 'people.wave', 1], [2, 'nobody.at', 0], [1, 'toss.ball', { v: 1 }]] });
  assert.deepEqual(got.people, [['pos', { x: 0.5 }, 2], ['wave', 1, 4]]);
  assert.deepEqual(got.toss, [['toss.ball', { v: 3 }, 2]], 'type named back as the opener declared it; own echo dropped');
  const pos2 = a.members().find(m => m.id === 2);
  assert.deepEqual(pos2.presence, { pos: { x: 0.5 } });
  assert.ok(!b.members().find(m => m.id === 3).presence.pos, 'another scene\'s presence is not this opener\'s');
  a.close(); b.close(); busSetSend(null);
});

test('a type outside the opener\'s name is refused', () => {
  assert.throws(() => busOpen('people', { types: ['toss.ball'] }));
  assert.throws(() => busOpen('bad id', { types: ['x'] }));
  link(1);
  const a = busOpen('people', { types: ['wave'] });
  const warn = console.warn; console.warn = () => {};
  assert.equal(a.send('toss.ball', 1), false);
  console.warn = warn;
  a.close(); busSetSend(null);
});

test('join and leave: the snapshot, the hall\'s peers, and the link going', () => {
  link(1);
  const joins = [], leaves = [];
  const a = busOpen('people', { presence: ['pos'], join: m => joins.push([m.id, m.presence.pos]), leave: m => leaves.push(m.id) });
  busTake({ t: 'bs', you: 1, ids: [1, 2, 3], ps: [[2, 'people.pos', { x: 0.2 }]] });
  assert.deepEqual(joins.map(j => j[0]).sort(), [2, 3], 'everyone here but this page');
  assert.deepEqual(a.members().map(m => m.id).sort(), [1, 2, 3]);
  assert.deepEqual(a.members().find(m => m.id === 2).presence, { pos: { x: 0.2 } }, 'a late joiner sees presence at once');
  assert.equal(a.members().find(m => m.id === 1).me, true);
  busPeer(4, true);                 // touch/hall.js's on.peer(id, there)
  busPeer({ id: 2, on: 0 });        // an { id, on } event works too
  assert.deepEqual(joins.map(j => j[0]).sort(), [2, 3, 4]);
  assert.deepEqual(leaves, [2]);
  assert.ok(!a.members().some(m => m.id === 2));
  busPeer(4, true);                 // a repeat is not a second join
  assert.equal(joins.length, 3);
  busSetSend(null);                 // the link closed: everyone else leaves
  assert.deepEqual(leaves.sort(), [2, 3, 4]);
  a.close();
});

test('send: events at once, presence coalesced to one a slot, latest wins, size capped', async () => {
  const sent = link(1);
  const a = busOpen('people', { types: ['wave'], presence: ['pos'] });
  assert.equal(a.send('wave', { n: 1 }), true);
  assert.deepEqual(sent, [{ t: 'be', y: 'people.wave', b: { n: 1 } }]);
  sent.length = 0;
  a.send('pos', { x: 0.1 });
  assert.deepEqual(a.members().find(m => m.me).presence, { pos: { x: 0.1 } }, 'own presence shows at once');
  await tick(5);
  assert.deepEqual(sent, [{ t: 'bp', y: 'people.pos', b: { x: 0.1 } }]);
  sent.length = 0;
  a.send('pos', { x: 0.2 }); a.send('people.pos', { x: 0.3 }); a.send('pos', { x: 0.4 });
  await tick(5);
  assert.equal(sent.length, 0, 'held for its slot');
  await tick(PRES_MS + 20);
  assert.deepEqual(sent, [{ t: 'bp', y: 'people.pos', b: { x: 0.4 } }]);
  const warn = console.warn; console.warn = () => {};
  assert.equal(a.send('pos', { s: 'x'.repeat(BODY_MAX) }), false, 'over the cap: not sent');
  console.warn = warn;
  // a new link (a rejoin): the snapshot sends this page's presence again
  sent.length = 0;
  busTake({ t: 'bs', you: 1, ids: [1], ps: [] });
  await tick(PRES_MS + 20);
  assert.deepEqual(sent, [{ t: 'bp', y: 'people.pos', b: { x: 0.4 } }]);
  a.close(); busSetSend(null);
});
