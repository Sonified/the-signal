// The fetch ahead's status feed (core/fetch-ahead.js subscribe) and what it
// means for the talk (core/media-status.js), in node with a stand-in
// server and Cache Storage:
//   - a listener hears every file go waiting, fetching (with its bytes
//     moving) and ready, in the plan's order; a scene's file that is not on
//     the server is absent, and the files that hang on it are skipped, and
//     neither holds a cue back;
//   - the headline walks "Not ready for cue 1 yet", "Ready through cue N of
//     M", "Every cue is ready", "Everything is ready";
//   - a pause holds a download between two chunks until resumed, and the
//     throttle paces the reading;
//   - with nobody listening, the feed does nothing at all.
//
//   node --test tools/media-status.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
const { createFetchAhead } = await import('../core/fetch-ahead.js');
const { mediaPlan } = await import('../core/media-plan.js');
const { mediaStatusModel } = await import('../core/media-status.js');

const H = 'http://h/';
const sizes = { 'a.mp4': 3000, 'b.mp4': 5000, 'c.mp4': 1000, 'spare.mp4': 700, 'pic.jpg': 400 };
const requests = [];
let gateChunk = null;   // a promise the server waits on between chunks, when set
// A body in 100-byte chunks, so progress moves.
function body(n) {
  let sent = 0;
  return new ReadableStream({
    async pull(c) {
      if (gateChunk && sent > 0) await gateChunk;
      const k = Math.min(100, n - sent);
      c.enqueue(new Uint8Array(k)); sent += k;
      if (sent >= n) c.close();
    }
  });
}
globalThis.fetch = async (url, init) => {
  // the look into the browser's own cache: nothing there, and no network
  if (init && init.cache === 'only-if-cached') return new Response(null, { status: 504 });
  requests.push(url);
  const name = url.slice(H.length);
  if (!(name in sizes)) return new Response('no', { status: 404 });
  return new Response(body(sizes[name]), { status: 200, headers: { 'Content-Length': String(sizes[name]), 'Cache-Control': 'no-store' } });
};
const store = new Map();
const cache = {
  async match(u) { return store.get(u); },
  async put(u, r) { store.set(u, r); },
  async keys() { return [...store.keys()].map(url => ({ url })); },
  async delete(r) { return store.delete(r.url); }
};

// Three cues: a.mp4; b.mp4 with a scene's picture whose box is missing;
// c.mp4. spare.mp4 is in no cue.
const steps = [{ overrides: { slideFile: 'a.mp4' } }, { overrides: { slideFile: 'b.mp4', demoOn: true } }, { overrides: { slideFile: 'c.mp4' } }];
const scene = { id: 'demo', label: 'Demo', assets: {
  need: o => o.demoOn ? 'p' : undefined,
  files: () => [{ url: H + 'meta.json', name: 'meta.json' }, { url: H + 'pic2.jpg', name: 'pic2.jpg', after: H + 'meta.json' }, { url: H + 'pic.jpg', name: 'pic.jpg' }]
} };
const plan = () => mediaPlan({
  steps, labels: ['A', 'B', 'C'], slideOrder: [],
  slides: ['a.mp4', 'b.mp4', 'c.mp4', 'spare.mp4'].map(f => ({ file: f, url: H + f, bytes: sizes[f] })),
  others: [], scenes: [scene], env: {}
});

test('the feed follows every file through the plan, and the headline follows the cues', async () => {
  const fa = createFetchAhead({});
  const seen = [], heads = [];
  let lastGot = new Map();
  let moved = false;
  fa.subscribe(s => {
    for (const it of s.items) {
      const r = s.recs.get(it.url);
      if (!r) continue;
      const tag = it.name + ':' + r.state;
      if (seen[seen.length - 1] !== tag && !seen.includes(tag)) seen.push(tag);
      if (r.state === 'fetching' && r.got > (lastGot.get(it.url) || 0) && r.got < r.bytes) moved = true;
      lastGot.set(it.url, r.got);
    }
    const h = mediaStatusModel(s, ['A', 'B', 'C']).headline;
    if (heads[heads.length - 1] !== h) heads.push(h);
  });
  requests.length = 0;
  // the playground's throttle: 10 KB a second, so the downloads take long
  // enough for the feed's progress (every 150 ms) to be seen moving
  fa.setRate(10000);
  const t0 = Date.now();
  const p = plan();
  fa.setItems(p);
  await new Promise(r => setTimeout(r, 0));
  const onDisk = await fa.look(cache, p);
  await fa.network(cache, plan, onDisk, new Set(), 0, { tidy: false });
  assert.ok(Date.now() - t0 >= 800, 'the throttle paced 10.1 KB at 10 KB a second: ' + (Date.now() - t0) + ' ms');
  await new Promise(r => setTimeout(r, 200));
  // the plan's order on the wire: cue 1, then cue 2's scene files (small) before its video, then cue 3, then the spare
  assert.deepEqual(requests.map(u => u.slice(H.length)), ['a.mp4', 'meta.json', 'pic.jpg', 'b.mp4', 'c.mp4', 'spare.mp4'],
    'pic2.jpg is never asked for: its meta.json is not on the server');
  for (const f of ['a.mp4', 'b.mp4', 'c.mp4', 'spare.mp4', 'pic.jpg']) {
    assert.ok(seen.includes(f + ':fetching'), f + ' was seen fetching');
    assert.ok(seen.includes(f + ':ready'), f + ' was seen ready');
  }
  assert.ok(seen.includes('meta.json:absent'));
  assert.ok(seen.includes('pic2.jpg:skipped'));
  assert.ok(moved, 'progress moved between states');
  assert.deepEqual(heads, ['Not ready for cue 1 yet', 'Ready through cue 1 of 3', 'Ready through cue 2 of 3', 'Every cue is ready', 'Everything is ready']);
  const m = mediaStatusModel(fa.status(), ['A', 'B', 'C']);
  assert.equal(m.through, 3);
  assert.deepEqual(m.rows.map(r => r.mark), ['ready', 'ready', 'ready']);
  assert.deepEqual(m.rows[1].files.map(f => f.name), ['meta.json', 'pic2.jpg', 'pic.jpg', 'b.mp4']);
  assert.equal(m.spare.files.length, 1);
  assert.equal(m.bytesDone, m.bytesTotal, 'every known byte is here');
  assert.equal(m.notKept, 5, 'no-store and no tag: fetched, not kept, and the view says so');
});

test('the model: a failed file marks its cue, a cue with nothing to fetch is ready, no Journey counts files', () => {
  const items = [{ url: 'u1', name: 'one', cues: [0], bytes: 10 }, { url: 'u2', name: 'two', cues: [0], bytes: 10 }, { url: 'u3', name: 'x', cues: [], unused: true, bytes: null }];
  const recs = new Map([['u1', { state: 'ready', got: 10, bytes: 10, where: 'disk' }], ['u2', { state: 'failed', got: 0, bytes: 10 }]]);
  const m = mediaStatusModel({ items, recs, phase: 'done' }, ['first', 'empty']);
  assert.equal(m.rows[0].mark, 'failed');
  assert.equal(m.rows[1].mark, 'ready', 'a cue that needs nothing');
  assert.equal(m.headline, 'Not ready for cue 1 yet');
  assert.equal(m.unknown, 1);
  assert.equal(m.bytesDone, 10);
  assert.equal(m.bytesTotal, 20);
  const none = mediaStatusModel({ items, recs }, []);
  assert.equal(none.headline, '1 of 3 files ready');
  assert.equal(mediaStatusModel({ items: [], recs: new Map() }, []).headline, 'Nothing to fetch');
});

test('a pause holds a download between chunks, and resume lets it finish', async () => {
  const fa = createFetchAhead({});
  const item = { url: H + 'b.mp4', name: 'b.mp4', kind: 'slide', type: 'video/mp4' };
  fa.pause();
  const done = fa.network(cache, () => [item], new Map(), new Set(), 0, {});
  await new Promise(r => setTimeout(r, 50));
  assert.equal((fa.status().recs.get(item.url) || { state: 'waiting' }).state, 'waiting', 'paused before it began');
  fa.resume();
  let open;
  gateChunk = new Promise(r => { open = r; });
  await new Promise(r => setTimeout(r, 50));
  const r1 = fa.status().recs.get(item.url);
  assert.equal(r1.state, 'fetching');
  fa.pause();
  open(); gateChunk = null;
  await new Promise(r => setTimeout(r, 50));
  const held = fa.status().recs.get(item.url).got;
  assert.ok(held < sizes['b.mp4'], 'held part way: ' + held);
  await new Promise(r => setTimeout(r, 50));
  assert.equal(fa.status().recs.get(item.url).got, held, 'nothing read while paused');
  fa.resume();
  await done;
  assert.equal(fa.status().recs.get(item.url).state, 'ready');
});

test('nobody listening: no timer is set and nothing is called', async () => {
  const realSet = globalThis.setTimeout;
  let timers = 0;
  globalThis.setTimeout = (fn, ms) => { timers++; return realSet(fn, ms); };
  try {
    const fa = createFetchAhead({});
    const item = { url: H + 'a.mp4', name: 'a.mp4', kind: 'slide', type: 'video/mp4' };
    await fa.network(cache, () => [item], new Map(), new Set(), 0, {});
    assert.equal(timers, 0);
    assert.equal(fa.status().recs.get(item.url).state, 'ready', 'the record is kept for a listener who comes later');
  } finally { globalThis.setTimeout = realSet; }
});
