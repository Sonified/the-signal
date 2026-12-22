// What the fetch ahead's status means for the talk, as plain data: one
// pure function from the engine's status (core/fetch-ahead.js) and the
// cues' labels to what a view shows (platform/media-status-panel.js, and
// later the drawer's own rows). Imports nothing; tools/media-status.test.mjs
// runs it in node.
//
// A file is SETTLED when it is ready on this machine, or not on the server
// at all (absent, or skipped with what it belongs to), which the scene goes
// without too. A cue is:
//   ready     every file it needs is settled (a cue that needs none is ready)
//   fetching  one of its files is coming now
//   failed    one of its files failed, and none is coming
//   waiting   otherwise
// The headline answers the one question before a talk: "Everything is
// ready", "Every cue is ready" (spare files no cue uses still to come),
// "Ready through cue N of M", or "Not ready for cue 1 yet".

const SETTLED = { ready: true, absent: true, skipped: true };
const recOf = (status, it) => (status && status.recs && status.recs.get(it.url)) || null;

export function fileView(status, it) {
  const r = recOf(status, it);
  const state = r ? r.state : 'waiting';
  const bytes = r && Number.isFinite(r.bytes) ? r.bytes : Number.isFinite(it.bytes) ? it.bytes : null;
  const got = state === 'ready' ? (bytes || (r && r.got) || 0) : r && state === 'fetching' ? r.got : 0;
  return { url: it.url, name: it.name, kind: it.kind, why: it.why, state, got, bytes,
    where: r ? r.where : '', note: r ? r.note : '', unused: !!it.unused, first: !!it.first };
}

function markOf(files) {
  let all = true, fetching = false, failed = false;
  for (const f of files) {
    if (!SETTLED[f.state]) all = false;
    if (f.state === 'fetching') fetching = true;
    if (f.state === 'failed') failed = true;
  }
  return all ? 'ready' : fetching ? 'fetching' : failed ? 'failed' : 'waiting';
}

// status: the engine's; labels: one per cue, in the Journey's order.
export function mediaStatusModel(status, labels) {
  const items = status && Array.isArray(status.items) ? status.items : [];
  const cues = Array.isArray(labels) ? labels : [];
  const files = items.map(it => fileView(status, it));
  const rows = cues.map((label, index) => ({ index, label, mark: 'ready', got: 0, bytes: 0, files: [] }));
  const spare = [];
  let bytesDone = 0, bytesTotal = 0, unknown = 0, notKept = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i], f = files[i];
    if (f.bytes !== null) { bytesTotal += f.bytes; bytesDone += Math.min(f.got, f.bytes); }
    else if (!SETTLED[f.state]) unknown++;
    if (f.state === 'ready' && f.where && f.where !== 'disk' && f.where !== 'browser cache') notKept++;
    const cs = Array.isArray(it.cues) ? it.cues : [];
    let placed = false;
    for (const c of cs) {
      const row = rows[c];
      if (!row) continue;
      row.files.push(f);
      placed = true;
      if (f.bytes !== null) { row.bytes += f.bytes; row.got += Math.min(f.got, f.bytes); }
    }
    if (!placed) spare.push(f);
  }
  for (const row of rows) row.mark = markOf(row.files);
  let through = 0;
  while (through < rows.length && rows[through].mark === 'ready') through++;
  const spareMark = spare.length ? markOf(spare) : 'ready';
  const allFiles = files.length ? markOf(files) : 'ready';
  let headline;
  if (!rows.length) {
    const ready = files.filter(f => SETTLED[f.state]).length;
    headline = !files.length ? 'Nothing to fetch' : ready === files.length ? 'Everything is ready' : ready + ' of ' + files.length + ' files ready';
  } else if (through === rows.length) headline = allFiles === 'ready' ? 'Everything is ready' : 'Every cue is ready';
  else if (through === 0) headline = 'Not ready for cue 1 yet';
  else headline = 'Ready through cue ' + through + ' of ' + rows.length;
  return {
    headline, through, cueCount: rows.length, rows,
    spare: { files: spare, mark: spareMark },
    bytesDone, bytesTotal, unknown, notKept,
    phase: status ? status.phase : 'idle', paused: !!(status && status.paused)
  };
}

export const mbText = n => (n / 1048576).toFixed(1) + ' MB';
