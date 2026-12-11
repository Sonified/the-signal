// The room bus, relay side (broadcast-worker/src/index.js, the Hall), on a
// stand-in Durable Object like tools/touch.test.mjs's: presence for a late
// joiner (and after hibernation), everyone hearing it whatever the phase,
// the batch's size cap, the rate caps, a leave, and the stroke path byte
// for byte as it was.
//
//   node --test tools/room-bus-relay.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { Hall, BUS_LIMITS } from '../broadcast-worker/src/index.js';

const L = BUS_LIMITS;

function fakeStorage() {
  const m = new Map();
  return {
    m,
    async get(k) { return m.get(k); },
    async put(k, v) { m.set(k, v); },
    async delete(k) { for (const x of Array.isArray(k) ? k : [k]) m.delete(x); },
    async list({ prefix = '', reverse = false, limit = Infinity, startAfter } = {}) {
      let keys = [...m.keys()].filter(k => k.startsWith(prefix)).sort();
      if (reverse) keys.reverse();
      if (startAfter !== undefined) keys = keys.filter(k => k > startAfter);
      return new Map(keys.slice(0, limit).map(k => [k, m.get(k)]));
    }
  };
}
// raw: the exact strings sent; sent: the same, parsed
function fakeSocket() {
  let att = null;
  return {
    readyState: 1, raw: [], sent: [],
    send(s) { this.raw.push(s); this.sent.push(JSON.parse(s)); },
    close() { this.readyState = 3; },
    serializeAttachment(a) { att = structuredClone(a); },
    deserializeAttachment() { return att ? structuredClone(att) : null; }
  };
}
function fakeHall({ timers = false } = {}) {
  const socks = [];
  globalThis.WebSocketRequestResponsePair ??= class { constructor(a, b) { this.a = a; this.b = b; } };
  globalThis.WebSocketPair = class { constructor() { this[0] = fakeSocket(); this[1] = fakeSocket(); } };
  globalThis.Response = class { constructor(body, init) { this.status = init && init.status; this.webSocket = init && init.webSocket; } };
  const ctx = {
    storage: fakeStorage(),
    setWebSocketAutoResponse() {},
    acceptWebSocket(ws, tags) { ws.tags = tags; socks.push(ws); },
    getWebSockets(tag) { return socks.filter(w => w.tags.includes(tag) && w.readyState !== 3); },
    getTags(ws) { return ws.tags; }
  };
  const make = () => {
    const hall = new Hall(ctx, { BROADCAST_KEY: 'k' });
    let now = 1e6;
    hall.busClock = () => now;
    hall.advance = ms => { now += ms; };
    // flushes by hand, unless a test wants the hall's own timer
    if (!timers) hall.busSchedule = () => {};
    hall.join = async (token, extra = '') => {
      const before = socks.length;
      await hall.fetch({ url: 'https://relay/touch/show?d=' + token + extra, headers: { get: h => (h === 'Upgrade' ? 'websocket' : null) } });
      return socks[before];
    };
    hall.say = (ws, msg) => hall.webSocketMessage(ws, typeof msg === 'string' ? msg : JSON.stringify(msg));
    hall.leave = async ws => { ws.readyState = 3; await hall.webSocketClose(ws); };
    return hall;
  };
  return { hall: make(), make, ctx, socks };
}
const T = i => 'device-token-' + String(i).padStart(4, '0');
const batches = ws => ws.sent.filter(m => m.t === 'bb');
const clear = ws => { ws.raw.length = 0; ws.sent.length = 0; };

test('relay bus: a late joiner sees everyone\'s latest presence at once, right after hello', async () => {
  const { hall } = fakeHall();
  const a = await hall.join(T(1)), b = await hall.join(T(2));
  await hall.say(a, { t: 'bp', y: 'people.pos', b: { x: 0.1, h: 0.3 } });
  await hall.say(a, { t: 'bp', y: 'people.pos', b: { x: 0.2, h: 0.3 } });
  await hall.say(b, { t: 'bp', y: 'people.pos', b: { x: 0.9, h: 0.6 } });
  hall.busFlush();
  const c = await hall.join(T(3));
  const ti = c.sent.findIndex(m => m.t === 'hello');
  assert.equal(c.sent[ti + 1].t, 'bs', 'the snapshot comes straight after hello');
  const bs = c.sent[ti + 1];
  assert.equal(bs.you, 3);
  assert.deepEqual(bs.ids.sort(), [1, 2, 3]);
  assert.deepEqual(bs.ps.sort((p, q) => p[0] - q[0]), [[1, 'people.pos', { x: 0.2, h: 0.3 }], [2, 'people.pos', { x: 0.9, h: 0.6 }]]);
});

test('relay bus: presence survives hibernation, from the sockets\' attachments', async () => {
  const { hall, make } = fakeHall();
  const a = await hall.join(T(1));
  await hall.say(a, { t: 'bp', y: 'people.pos', b: { x: 0.4 } });
  hall.busFlush();
  const woken = make();   // a fresh instance: no memory, the same sockets
  const c = await woken.join(T(2));
  assert.deepEqual(c.sent.find(m => m.t === 'bs').ps, [[1, 'people.pos', { x: 0.4 }]]);
});

test('relay bus: presence and events reach everyone whatever the phase, the conductor too', async () => {
  const { hall } = fakeHall();
  const cond = await hall.join(T(9), '&conduct=1&key=k');
  const a = await hall.join(T(1)), b = await hall.join(T(2)), c = await hall.join(T(3));
  for (const phase of ['solo', 'pairs', 'master']) {
    await hall.say(cond, { t: 'phase', p: phase });
    for (const w of [cond, a, b, c]) clear(w);
    await hall.say(a, { t: 'bp', y: 'people.pos', b: { x: phase.length } });
    await hall.say(b, { t: 'be', y: 'toss.ball', b: { v: 1 } });
    hall.advance(1000);
    hall.busFlush();
    for (const w of [cond, a, b, c]) {
      const bb = batches(w);
      assert.equal(bb.length, 1, phase + ': one batch each');
      // the conductor joined first, so a is 2 and b is 3
      assert.deepEqual(bb[0].ps, [[2, 'people.pos', { x: phase.length }]]);
      assert.deepEqual(bb[0].es, [[3, 'toss.ball', { v: 1 }]]);
    }
  }
  // nothing changed since: the next tick sends nothing
  for (const w of [cond, a, b, c]) clear(w);
  hall.busFlush();
  assert.equal(a.sent.length, 0);
});

test('relay bus: a batch frame never passes its cap; the rest follows, each once, in order', async () => {
  const { hall } = fakeHall();
  const ws = [];
  for (let i = 1; i <= 100; i++) ws.push(await hall.join(T(i)));
  const big = 'x'.repeat(L.BUS_PRES_MAX - 12);   // the largest body allowed: {"s":"xxx..."}
  for (const w of ws) await hall.say(w, { t: 'bp', y: 'people.pos', b: { s: big } });
  const watcher = ws[0];
  clear(watcher);
  let ticks = 0;
  while (hall.bus.dirty.size && ticks < 20) { hall.busFlush(); ticks++; }
  assert.ok(ticks > 1, 'more than one frame was needed');
  for (const r of watcher.raw) assert.ok(r.length <= L.BUS_BATCH_MAX, 'frame of ' + r.length + ' characters');
  const ids = batches(watcher).flatMap(b => b.ps.map(p => p[0]));
  assert.deepEqual(ids, ws.map((_, i) => i + 1), 'all 100, each once, in arrival order');
});

test('relay bus: the size caps, the type name, and the per-member presence types', async () => {
  const { hall } = fakeHall();
  const a = await hall.join(T(1)), b = await hall.join(T(2));
  await hall.say(a, { t: 'bp', y: 'people.pos', b: { s: 'x'.repeat(L.BUS_PRES_MAX) } });
  await hall.say(a, { t: 'be', y: 'toss.ball', b: { s: 'x'.repeat(L.BUS_EVENT_MAX) } });
  await hall.say(a, { t: 'bp', y: 'nodot', b: 1 });
  await hall.say(a, { t: 'be', y: 'a.b.c', b: 1 });
  await hall.say(a, JSON.stringify({ t: 'be', y: 'toss.ball', b: 1, pad: 'x'.repeat(L.BUS_RAW_MAX) }));
  clear(b);
  hall.busFlush();
  assert.equal(b.sent.length, 0, 'nothing over its cap went out');
  for (let i = 0; i < L.BUS_PRES_TYPES + 2; i++) await hall.say(a, { t: 'bp', y: 'scene.t' + i, b: i });
  hall.busFlush();
  assert.equal(batches(b)[0].ps.length, L.BUS_PRES_TYPES, 'presence types per member capped');
});

test('relay bus: the rate caps per member and for the room', async () => {
  const { hall } = fakeHall();
  const a = await hall.join(T(1)), b = await hall.join(T(2));
  // presence, the clock standing still: the burst, then nothing
  for (let i = 0; i < 30; i++) await hall.say(a, { t: 'bp', y: 'people.pos', b: i });
  clear(b); hall.busFlush();
  assert.deepEqual(batches(b)[0].ps, [[1, 'people.pos', L.BUS_PRES_BURST - 1]], 'the last one accepted is the burst\'s last');
  // a second later, the rate's worth more
  hall.advance(1000);
  for (let i = 100; i < 130; i++) await hall.say(a, { t: 'bp', y: 'people.pos', b: i });
  clear(b); hall.busFlush();
  assert.deepEqual(batches(b)[0].ps, [[1, 'people.pos', 100 + L.BUS_PRES_RATE - 1]]);
  // events: the burst per member
  for (let i = 0; i < 20; i++) await hall.say(a, { t: 'be', y: 'toss.ball', b: i });
  clear(b); hall.busFlush();
  assert.deepEqual(batches(b)[0].es.map(e => e[2]), [0, 1, 2, 3, 4].slice(0, L.BUS_EVENT_BURST));
  // the room: 30 members throwing their bursts at once
  const many = [];
  for (let i = 3; i <= 32; i++) many.push(await hall.join(T(i)));
  for (const w of many) for (let k = 0; k < L.BUS_EVENT_BURST; k++) await hall.say(w, { t: 'be', y: 'toss.ball', b: k });
  assert.equal(hall.bus.ev.length, L.BUS_EVENTS_TICK + L.BUS_EVENT_QUEUE, 'the queue holds its cap, more dropped');
  clear(b);
  let got = 0;
  for (let t = 0; t < 20 && hall.bus.ev.length; t++) {
    hall.busFlush();
    const es = batches(b).pop().es;
    assert.ok(es.length <= L.BUS_EVENTS_TICK, 'at most ' + L.BUS_EVENTS_TICK + ' a tick');
    got += es.length;
  }
  assert.equal(got, L.BUS_EVENTS_TICK + L.BUS_EVENT_QUEUE);
});

test('relay bus: a leave is announced and its presence let go', async () => {
  const { hall } = fakeHall();
  const a = await hall.join(T(1)), b = await hall.join(T(2));
  await hall.say(a, { t: 'bp', y: 'people.pos', b: { x: 1 } });
  await hall.say(b, { t: 'bp', y: 'people.pos', b: { x: 2 } });
  hall.busFlush();
  clear(b);
  await hall.leave(a);
  assert.ok(b.sent.some(m => m.t === 'peer' && m.id === 1 && m.on === 0));
  const c = await hall.join(T(3));
  assert.deepEqual(c.sent.find(m => m.t === 'bs').ps, [[2, 'people.pos', { x: 2 }]]);
});

test('relay bus: the hall\'s own timer batches a few times a second', async () => {
  const { hall } = fakeHall({ timers: true });
  hall.busClock = () => Date.now();
  const a = await hall.join(T(1)), b = await hall.join(T(2));
  clear(b);
  await hall.say(a, { t: 'bp', y: 'people.pos', b: 1 });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(batches(b).length, 1, 'the first goes out at once');
  await hall.say(a, { t: 'bp', y: 'people.pos', b: 2 });
  await hall.say(a, { t: 'bp', y: 'people.pos', b: 3 });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(batches(b).length, 1, 'the next waits for its tick');
  await new Promise(r => setTimeout(r, L.BUS_TICK_MS + 30));
  assert.equal(batches(b).length, 2);
  assert.deepEqual(batches(b)[1].ps, [[1, 'people.pos', 3]], 'latest wins');
  assert.equal(hall.bus.timer, 0, 'no timer left running');
});

test('relay bus: a stroke is relayed and recorded byte for byte as before', async () => {
  const { hall, ctx } = fakeHall();
  const cond = await hall.join(T(9), '&conduct=1&key=k');
  const a = await hall.join(T(1)), b = await hall.join(T(2));
  await hall.say(cond, { t: 'phase', p: 'all' });
  for (const w of [cond, a, b]) clear(w);
  const stroke = { t: 's', k: 0, h: 120, w: 40, d: 1, p: [100, 200, 300, 400], q: [0, 16], extra: 'kept on the wire' };
  await hall.say(a, stroke);
  const want = JSON.stringify(Object.assign({}, stroke, { id: 2 }));
  for (const w of [cond, b]) assert.deepEqual(w.raw, [want], 'the same bytes the hall always sent');
  const tape = [...ctx.storage.m.entries()].filter(([k]) => k.startsWith('tape:'));
  assert.equal(tape.length, 1);
  assert.deepEqual(tape[0][1].s, { t: 's', k: 0, h: 120, w: 40, d: 1, p: [100, 200, 300, 400], q: [0, 16] });
  assert.equal(hall.bus.dirty.size + hall.bus.ev.length + hall.bus.pres.size, 0, 'the bus took nothing from a stroke');
  assert.ok(!a.deserializeAttachment().p, 'nor wrote anything on its socket');
});
