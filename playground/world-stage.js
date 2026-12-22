// The World playground's two pieces of logic, with no DOM, so the page
// (playground/world.js) and the headless shots (tools/playground-shots.mjs)
// run the same code.
//
// placeRow: the World scene's own row that flies the camera, found by its
// options (the segment whose values are most of the places' ids,
// scenes/world/places.js), never by a key written here. Its set() latches the flight.
//
// placeGroups: the places in two rows, in the list's own order: those on
// the Earth, then those out in the solar system (a place on a `body` other
// than the Earth, one with posKm, or an rKm well off the Earth's surface; a `group` field on a place, if the list
// ever has one, wins). Read from the list as it is when the page loads.
//
// videoRect: where the stand-in video sits, the same rule the app's Slides
// layer follows (gpu/slides.js addPic and worldAnchor): its own letterbox,
// unless the scene's screen anchor (scenes/world/screen.js, S.worldAnchor*)
// is fresh and not yet full, when it grows out of the place's point. The
// anchor is in the scene's target pixels (the canvas's device px).

export function placeRow(rows, places) {
  const ids = places.map(p => p.id);
  let best = null, most = 0;
  for (const r of rows) {
    if (r.kind !== 'segment' || !Array.isArray(r.options)) continue;
    const n = r.options.filter(o => ids.indexOf(o.value) >= 0).length;
    if (n > most) { most = n; best = r; }
  }
  return best;
}

const EARTH_R_KM = 6371;
export function placeGroups(places) {
  const groups = [];
  const into = (name, p) => {
    let g = groups.find(x => x.name === name);
    if (!g) groups.push(g = { name, places: [] });
    g.places.push(p);
  };
  for (const p of places) {
    if (typeof p.group === 'string' && p.group) { into(p.group, p); continue; }
    const off = (typeof p.body === 'string' && p.body !== 'earth') || Array.isArray(p.posKm)
      || (typeof p.rKm === 'number' && p.rKm > EARTH_R_KM * 1.05);
    into(off ? 'Solar system' : 'Earth', p);
  }
  return groups;
}

// t: this frame's time as handed to the scenes' update (ms). pw, ph: the
// canvas in device px. vw, vh: the video's own size. Fills out
// { x, y, w, h, alpha, k } in device px and returns it.
export function videoRect(S, t, pw, ph, vw, vh, out) {
  const o = out || { x: 0, y: 0, w: 0, h: 0, alpha: 0, k: 1 };
  if (!(vw > 0 && vh > 0)) { o.alpha = 0; o.w = o.h = 0; return o; }
  const s = Math.min(pw / vw, ph / vh);
  const w = vw * s, h = vh * s;
  o.x = (pw - w) * 0.5; o.y = (ph - h) * 0.5; o.w = w; o.h = h; o.alpha = 1; o.k = 1;
  const g = S.worldAnchorK, age = t - S.worldAnchorT;
  if (!(g >= 0 && g < 1) || !(age >= 0 && age < 250)) return o;
  const ax = S.worldAnchorX, ay = S.worldAnchorY, aw = S.worldAnchorW;
  if (!Number.isFinite(ax) || !Number.isFinite(ay) || !(aw > 0)) return o;
  const sc = aw / w + (1 - aw / w) * g;
  const cx = ax + (pw * 0.5 - ax) * g, cy = ay + (ph * 0.5 - ay) * g;
  o.x = cx - w * sc * 0.5; o.y = cy - h * sc * 0.5; o.w = w * sc; o.h = h * sc;
  o.alpha = g >= 0.25 ? 1 : g * 4;
  o.k = g;
  return o;
}
