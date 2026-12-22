// The SDF glyph atlas: every letter the UI ever draws, at every weight and
// size, comes out of one texture. Text in v1 is not a DOM element with a font
// renderer behind it, it is a quad and a distance field, so this file is the
// whole of what "a font" means to the rest of the engine.
//
// The atlas is a single 2048x2048 r8unorm texture, created once and never
// resized, because the UI renderer binds it once and expects that binding to
// stay valid for the life of the app. Glyphs are packed into it with a plain
// shelf packer as they are needed. Printable ASCII and Latin-1 at the three
// theme weights are queued the moment the atlas is created, but the actual
// rasterising, the expensive part, happens a few glyphs at a time in tick(),
// which the frame loop calls once per frame with a small time budget. Nothing
// here blocks a frame waiting for a font.
//
// The distance field itself is computed with the Felzenszwalb-Huttenlocher
// exact Euclidean distance transform, run twice per glyph (once seeded by the
// ink, once seeded by the background) and combined into a signed field. This
// is slower than the eight-point approximations some SDF generators use, but
// it is exact, and a glyph is rasterised once in its lifetime, so there is no
// reason to trade correctness for speed here.
//
// The seeds come from the rasteriser's anti-aliased coverage, not from a
// yes/no threshold of it. A thresholded glyph is a staircase of whole pixels,
// and an exact transform of a staircase is an exact staircase: magnified to
// the centre word's size the steps showed as pixelation along every curve.
// Seeding the way Mapbox's TinySDF does keeps the sub-pixel edge position the
// coverage already carries: a partly covered pixel starts at a fractional
// distance from the edge instead of at zero or one, so the field's zero line
// runs where the rasteriser actually put the outline.

import { FONT, W } from '../ui/theme.js';
// The phrase policy's two settings from the app (Text > Line width, and the
// smart breaks of js/affirmations.js) come in through createText's third
// argument, so this file reaches nothing of the old app and a page without
// the app (playground/harness.js) can have the very same text.

const ATLAS_SIZE = 2048;
// px the glyphs are rasterised at. 64 rather than 48 gives the centre word
// (35 css px, 70 device px at dpr 2) a field sampled closer to one texel per
// pixel. It still fits with room to spare: 570-odd inked glyphs (ASCII and
// Latin-1 at three weights) at the worst case of an em-sized cell plus
// padding, about 78 px square, pack 26 to a shelf in 22 shelves, 1740 px of
// the atlas's 2048, and real glyphs average far smaller than that.
const BASE_SIZE = 64;
const SDF_RANGE = 6;           // atlas px the field is valid for on either side of an edge
const PAD = 8;                 // atlas px of background kept around each glyph's ink
// The word's shadow (Text > Shadow, ui/screens/overlay.js) grows each
// letter's outline outward by up to 0.3 em and blurs the grown edge by up to
// 0.3 em more, so it needs the field to reach about 0.6 em (38 atlas px) past
// the ink, where every glyph's own field stops at 6. Spreading one 8-bit
// field over that range would coarsen the edge every other label depends
// on, and a wider texture format would double the atlas for the sake of one
// word. So the shadow gets copies of its own: a far copy of a glyph is the
// same letter rasterised again into its own cell, FAR_PAD of background
// around the ink and the field encoded over FAR_RANGE, in the same texture
// with the same encode, only the range differs, and the glyph shader already
// takes the range per instance. They are made only when the shadow first
// draws a letter, and only for the letters it draws (the centre word's, at
// one weight), so the rest of the atlas, and every glyph anything else
// draws, is exactly what it was. The far step is 88/255 of an atlas px per
// code, fine for an edge that is always at least 1.5 px soft. 0.9 of the
// range, 39.6 px, is what the shader lets dilation and softness use
// together; the rest is room for the anti-aliasing ramp.
const FAR_RANGE = 44;
const FAR_PAD = 44;
// A far copy's weight slot is its glyph's plus FAR (see the tables below).
const FAR = 4;
// Atlas rows a far copy may never take, so that however many letters the
// shadow is asked for, the glyphs the rest of the app draws still find room.
const FAR_RESERVE = 256;
const GUTTER = 1;               // atlas px left between packed cells, against filtering bleed
const INF = 1e6;                // a large finite stand-in for "no seed here"; real Infinity
                                 // would turn into NaN the moment two of them are subtracted

const WEIGHTS = [W.light, W.regular, W.semibold, W.bold];
const WEIGHT_CSS = WEIGHTS.map(w => String(w));
// The full CSS font string per weight at BASE_SIZE, built once here so that
// onboarding a glyph never has to concatenate one.
const WEIGHT_FONT = WEIGHT_CSS.map(w => w + ' ' + BASE_SIZE + 'px ' + FONT);

// drawWord's per-letter transform, filled by the fx callback for each letter.
const WORD_XF = new Float32Array(8);
// A far copy's cell (readBox's layout: u0 v0 u1 v1 ox oy qw qh), read into
// here by drawWord's shadow pass.
const FAR_BOX = new Float32Array(8);

function weightIndex(weight) {
  if (weight === W.light) return 0;
  if (weight === W.semibold) return 2;
  if (weight === W.bold) return 3;
  return 1; // regular, and anything unrecognised snaps to it
}

// The one DOM-adjacent thing this file is allowed to touch. Rasterisation
// needs a 2D context; OffscreenCanvas gives us one with no document behind it.
function createScratchCanvas(w, h) {
  if (typeof OffscreenCanvas === 'undefined') {
    console.warn('text-atlas: OffscreenCanvas is not available, glyphs cannot be rasterised');
    return null;
  }
  return new OffscreenCanvas(w, h);
}

// ---- the exact 1D distance transform, Felzenszwalb & Huttenlocher ----
// f holds, per sample, 0 at a seed and INF elsewhere. d receives the squared
// distance to the nearest seed. v and z are scratch: v the index of the
// parabola owning each span of the lower envelope, z the span boundaries.
function edt1d(f, n, d, v, z) {
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  let k = 0;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

// phraseIn (optional): { lineWidth() -> S.textLineWidth, pieces(str) -> the
// phrase's smart-break pieces or a falsy value }. main.js hands the app's.
export function createText(device, platform, phraseIn) {
  const lineWidthOf = phraseIn && typeof phraseIn.lineWidth === 'function' ? phraseIn.lineWidth : () => undefined;
  const piecesOf = phraseIn && typeof phraseIn.pieces === 'function' ? phraseIn.pieces : () => null;
  // ---- the atlas texture, created once, bound once ----
  const atlasTexture = device.createTexture({
    size: [ATLAS_SIZE, ATLAS_SIZE, 1],
    format: 'r8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const sampler = device.createSampler({
    magFilter: 'linear', minFilter: 'linear',
    addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
  });

  // ---- glyph storage: typed arrays for the common Latin range, a Map for
  // whatever shows up beyond it. status: 0 untouched, 1 known width but not
  // yet rasterised, 2 ready (which may still mean "no ink", for space and
  // its kin: those are ready immediately, with qw 0, and draw() skips them).
  // Slots 0 to 3 are the four weights; 4 to 7 are their far copies (FAR),
  // untouched until the word's shadow asks for one.
  const advanceTab = [], statusTab = [], boxTab = [], mapTab = [];
  // 8 floats per code: u0 v0 u1 v1, ox oy (quad top-left offset from the pen,
  // base px), qw qh (quad size, atlas/base px).
  for (let k = 0; k < FAR * 2; k++) {
    advanceTab.push(new Float32Array(256));
    statusTab.push(new Uint8Array(256));
    boxTab.push(new Float32Array(256 * 8));
    mapTab.push(new Map());
  }

  function readAdvance(wi, code) {
    if (code < 256) return advanceTab[wi][code];
    const rec = mapTab[wi].get(code);
    return rec ? rec.advance : 0;
  }
  function readStatus(wi, code) {
    if (code < 256) return statusTab[wi][code];
    const rec = mapTab[wi].get(code);
    return rec ? rec.status : 0;
  }
  function storeResult(wi, code, advance, status, u0, v0, u1, v1, ox, oy, qw, qh) {
    if (code < 256) {
      advanceTab[wi][code] = advance;
      statusTab[wi][code] = status;
      const b = code * 8, arr = boxTab[wi];
      arr[b] = u0; arr[b + 1] = v0; arr[b + 2] = u1; arr[b + 3] = v1;
      arr[b + 4] = ox; arr[b + 5] = oy; arr[b + 6] = qw; arr[b + 7] = qh;
    } else {
      let rec = mapTab[wi].get(code);
      if (!rec) { rec = { advance: 0, status: 0, u0: 0, v0: 0, u1: 0, v1: 0, ox: 0, oy: 0, qw: 0, qh: 0 }; mapTab[wi].set(code, rec); }
      rec.advance = advance; rec.status = status;
      rec.u0 = u0; rec.v0 = v0; rec.u1 = u1; rec.v1 = v1;
      rec.ox = ox; rec.oy = oy; rec.qw = qw; rec.qh = qh;
    }
  }
  function readBox(wi, code, out) {
    if (code < 256) {
      const arr = boxTab[wi], b = code * 8;
      for (let k = 0; k < 8; k++) out[k] = arr[b + k];
    } else {
      const rec = mapTab[wi].get(code);
      out[0] = rec.u0; out[1] = rec.v0; out[2] = rec.u1; out[3] = rec.v1;
      out[4] = rec.ox; out[5] = rec.oy; out[6] = rec.qw; out[7] = rec.qh;
    }
  }

  // ---- the shelf packer ----
  // reserve is atlas rows at the bottom this cell may not reach into (a far
  // copy's FAR_RESERVE; 0 for every glyph's own cell).
  let packX = 0, packY = 0, packRowH = 0, warnedFull = false, warnedFar = false;
  function allocRegion(w, h, reserve) {
    if (packX + w > ATLAS_SIZE) { packX = 0; packY += packRowH + GUTTER; packRowH = 0; }
    if (packY + h > ATLAS_SIZE - reserve) return null;
    const x = packX, y = packY;
    packX += w + GUTTER;
    if (h > packRowH) packRowH = h;
    return { x, y };
  }

  // ---- scratch: a measuring context (never resized, size does not matter
  // for measureText) and a rasterising canvas (grown, never shrunk) ----
  const measureCanvas = createScratchCanvas(8, 8);
  const measureCtx = measureCanvas.getContext('2d');
  let rasterCanvas = null, rasterCtx = null, rasterW = 0, rasterH = 0;
  function ensureRasterCanvas(w, h) {
    const nw = Math.max(w, rasterW), nh = Math.max(h, rasterH);
    if (!rasterCanvas || nw > rasterW || nh > rasterH) {
      rasterW = nw; rasterH = nh;
      rasterCanvas = createScratchCanvas(rasterW, rasterH);
      rasterCtx = rasterCanvas.getContext('2d', { willReadFrequently: true });
    }
  }

  // ---- EDT scratch, grown on demand, sized to the largest glyph cell seen ----
  let edtCap = 0, cellCap = 0;
  let colBuf, colD, colV, colZ, rowBuf, rowD, rowV, rowZ;
  let gBuf, fOut, fIn, distOutSq, distInSq, sdfOut;
  function ensureEdtScratch(w, h) {
    const m = Math.max(w, h);
    if (m > edtCap) {
      edtCap = m;
      colBuf = new Float64Array(edtCap); colD = new Float64Array(edtCap);
      colV = new Int32Array(edtCap); colZ = new Float64Array(edtCap + 1);
      rowBuf = new Float64Array(edtCap); rowD = new Float64Array(edtCap);
      rowV = new Int32Array(edtCap); rowZ = new Float64Array(edtCap + 1);
    }
    const n = w * h;
    if (n > cellCap) {
      cellCap = n;
      gBuf = new Float64Array(cellCap);
      fOut = new Float64Array(cellCap); fIn = new Float64Array(cellCap);
      distOutSq = new Float64Array(cellCap); distInSq = new Float64Array(cellCap);
      sdfOut = new Uint8Array(cellCap);
    }
  }

  function edt2d(f, w, h, outSq) {
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) colBuf[y] = f[y * w + x];
      edt1d(colBuf, h, colD, colV, colZ);
      for (let y = 0; y < h; y++) gBuf[y * w + x] = colD[y];
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) rowBuf[x] = gBuf[y * w + x];
      edt1d(rowBuf, w, rowD, rowV, rowZ);
      for (let x = 0; x < w; x++) outSq[y * w + x] = rowD[x];
    }
  }

  // img is the RGBA readback of the scratch canvas; only its alpha, the
  // rasteriser's coverage, is used. fOut is seeded at the ink and fIn at the
  // background, so after the transform distOutSq holds each pixel's squared
  // distance to the ink (non-zero only outside it) and distInSq its squared
  // distance to the background (non-zero only inside). A pixel the outline
  // crosses gets the TinySDF seed: its coverage says how far past the half
  // way mark the edge lies, so its own distance starts at that fraction
  // rather than at zero. The signed result is positive inside, which is the
  // encoding ui.wgsl.js's shadeGlyph decodes: texel = 0.5 + d / (2 * range),
  // range SDF_RANGE for a glyph's own cell and FAR_RANGE for a far copy.
  function computeSDF(img, w, h, range) {
    const n = w * h;
    for (let i = 0; i < n; i++) {
      const a = img[i * 4 + 3] / 255;
      if (a >= 1) { fOut[i] = 0; fIn[i] = INF; }
      else if (a <= 0) { fOut[i] = INF; fIn[i] = 0; }
      else {
        const o = 0.5 - a, ins = a - 0.5;
        fOut[i] = o > 0 ? o * o : 0;
        fIn[i] = ins > 0 ? ins * ins : 0;
      }
    }
    edt2d(fOut, w, h, distOutSq);
    edt2d(fIn, w, h, distInSq);
    for (let i = 0; i < n; i++) {
      const sd = Math.sqrt(distInSq[i]) - Math.sqrt(distOutSq[i]);
      let t = 0.5 + sd / (2 * range);
      if (t < 0) t = 0; else if (t > 1) t = 1;
      sdfOut[i] = (t * 255 + 0.5) | 0;
    }
  }

  // ---- the rasterisation queue: a flat array of (weightIndex, code) pairs,
  // drained head-first so nothing here ever splices or shifts ----
  const pendingQueue = [];
  let pendingHead = 0;
  // glyphs on screen that are not ready yet (see needGlyph), drained first
  const urgentQueue = [];
  let urgentHead = 0;
  let initialRemaining = 0;
  let isInitialBatch = false;
  let resolveReady;
  const readyPromise = new Promise(res => { resolveReady = res; });

  // The cheap half of onboarding a glyph: measure it, decide whether it has
  // any ink at all, and either mark it ready on the spot (space and its
  // relatives) or queue the expensive half. This is what keeps layout correct
  // the instant a new glyph is seen, even though its atlas region will not
  // exist for a few more frames.
  function touchGlyph(wi, code) {
    if (readStatus(wi, code) !== 0) return;
    measureCtx.font = WEIGHT_FONT[wi % FAR];
    measureCtx.textAlign = 'left';
    measureCtx.textBaseline = 'alphabetic';
    const ch = String.fromCodePoint(code);
    const m = measureCtx.measureText(ch);
    const advance = m.width;
    const boxW = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
    const boxH = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    if (!(boxW > 0.01 && boxH > 0.01)) {
      // no ink: whitespace and the like. Nothing to pack, nothing to wait for.
      storeResult(wi, code, advance, 2, 0, 0, 0, 0, 0, 0, 0, 0);
      return;
    }
    storeResult(wi, code, advance, 1, 0, 0, 0, 0, 0, 0, 0, 0);
    pendingQueue.push(wi, code);
    if (isInitialBatch) initialRemaining++;
  }

  function ensureGlyph(wi, code) {
    if (readStatus(wi, code) === 0) touchGlyph(wi, code);
  }

  // A glyph something is drawing right now: onboarded if new, and if it is
  // still waiting in the preload queue, moved to the urgent queue, which
  // tick() drains first, so the text on screen fills in within a few
  // frames instead of waiting its turn behind the whole Latin-1 preload.
  // Status 3 marks it as already moved. Returns the glyph's status.
  function needGlyph(wi, code) {
    let st = readStatus(wi, code);
    if (st === 0) { touchGlyph(wi, code); st = readStatus(wi, code); }
    if (st === 1) {
      if (code < 256) statusTab[wi][code] = 3; else mapTab[wi].get(code).status = 3;
      urgentQueue.push(wi, code);
      st = 3;
    }
    return st;
  }

  // The expensive half: draw the glyph to the scratch canvas, seed the two
  // grids from its coverage, run the distance transform twice, pack it,
  // upload it. A far copy (wi FAR and up) is the same letter at the same
  // sub-pixel offset in a cell with FAR_PAD round it, its field over
  // FAR_RANGE; its ink box, and so its cell's centre, is the plain glyph's.
  function rasterizeFull(wi, code) {
    const far = wi >= FAR;
    const pad = far ? FAR_PAD : PAD;
    const weightFont = WEIGHT_FONT[wi % FAR];
    measureCtx.font = weightFont;
    measureCtx.textAlign = 'left';
    measureCtx.textBaseline = 'alphabetic';
    const ch = String.fromCodePoint(code);
    const m = measureCtx.measureText(ch);
    const advance = m.width;
    const left = m.actualBoundingBoxLeft, ascent = m.actualBoundingBoxAscent;
    const boxW = Math.ceil(left + m.actualBoundingBoxRight);
    const boxH = Math.ceil(ascent + m.actualBoundingBoxDescent);
    const cellW = boxW + pad * 2, cellH = boxH + pad * 2;

    ensureRasterCanvas(cellW, cellH);
    if (!rasterCtx) return; // no OffscreenCanvas available; already warned
    rasterCtx.clearRect(0, 0, cellW, cellH);
    rasterCtx.font = weightFont;
    rasterCtx.textAlign = 'left';
    rasterCtx.textBaseline = 'alphabetic';
    rasterCtx.fillStyle = '#fff';
    rasterCtx.fillText(ch, pad + left, pad + ascent);

    const img = rasterCtx.getImageData(0, 0, cellW, cellH).data;
    ensureEdtScratch(cellW, cellH);
    const n = cellW * cellH;
    computeSDF(img, cellW, cellH, far ? FAR_RANGE : SDF_RANGE);

    const region = allocRegion(cellW, cellH, far ? FAR_RESERVE : 0);
    if (!region) {
      if (far) {
        if (!warnedFar) { console.warn('text-atlas: no room left for shadow letters, some will not appear'); warnedFar = true; }
      } else if (!warnedFull) { console.warn('text-atlas: atlas is full, some glyphs will not appear'); warnedFull = true; }
      return; // advance already stored and correct; this glyph just never draws
    }
    device.queue.writeTexture(
      { texture: atlasTexture, origin: { x: region.x, y: region.y } },
      sdfOut.subarray(0, n),
      { bytesPerRow: cellW, rowsPerImage: cellH },
      { width: cellW, height: cellH }
    );

    const u0 = region.x / ATLAS_SIZE, v0 = region.y / ATLAS_SIZE;
    const u1 = (region.x + cellW) / ATLAS_SIZE, v1 = (region.y + cellH) / ATLAS_SIZE;
    const ox = -left - pad, oy = -ascent - pad;
    storeResult(wi, code, advance, 2, u0, v0, u1, v1, ox, oy, cellW, cellH);
  }

  // Queue every printable ASCII and Latin-1 codepoint, at all three weights,
  // right now. Only the cheap measuring half runs synchronously; the actual
  // rasterising is left for tick() to spread across frames.
  isInitialBatch = true;
  for (let wi = 0; wi < 3; wi++) {
    for (let code = 0x20; code <= 0x7e; code++) touchGlyph(wi, code);
    for (let code = 0xa0; code <= 0xff; code++) touchGlyph(wi, code);
  }
  isInitialBatch = false;
  if (initialRemaining === 0) resolveReady();

  // Font-level line metrics, measured once per weight at BASE_SIZE. They
  // scale linearly with size for a given font, so lineMetrics() only has to
  // multiply, which keeps the per-frame path free of font strings, TextMetrics
  // objects and canvas work. fontBoundingBox* is the line box; the ink box of
  // 'M' is the fallback for engines that do not report it.
  const baseAscent = new Float32Array(3), baseDescent = new Float32Array(3);
  for (let wi = 0; wi < 3; wi++) {
    measureCtx.font = WEIGHT_FONT[wi];
    const m = measureCtx.measureText('M');
    baseAscent[wi] = m.fontBoundingBoxAscent !== undefined ? m.fontBoundingBoxAscent : m.actualBoundingBoxAscent;
    baseDescent[wi] = m.fontBoundingBoxDescent !== undefined ? m.fontBoundingBoxDescent : m.actualBoundingBoxDescent;
  }

  // Returns whether glyphs are still queued, so the frame loop's chore
  // scheduler (core/chores.js) knows this slice did not finish them.
  function tick(budgetMs) {
    if (pendingHead >= pendingQueue.length && urgentHead >= urgentQueue.length) return false;
    const start = platform.now();
    while (urgentHead < urgentQueue.length) {
      const wi = urgentQueue[urgentHead], code = urgentQueue[urgentHead + 1];
      urgentHead += 2;
      if (readStatus(wi, code) !== 2) rasterizeFull(wi, code);
      if (platform.now() - start >= budgetMs) break;
    }
    if (urgentHead >= urgentQueue.length) { urgentQueue.length = 0; urgentHead = 0; }
    else return true;
    if (pendingHead >= pendingQueue.length) return false;
    if (platform.now() - start >= budgetMs) return true;
    while (pendingHead < pendingQueue.length) {
      const wi = pendingQueue[pendingHead], code = pendingQueue[pendingHead + 1];
      pendingHead += 2;
      // one the screen asked for may already have jumped the queue
      if (readStatus(wi, code) !== 2) rasterizeFull(wi, code);
      if (initialRemaining > 0) {
        initialRemaining--;
        if (initialRemaining === 0) resolveReady();
      }
      if (platform.now() - start >= budgetMs) break;
    }
    if (pendingHead >= pendingQueue.length) { pendingQueue.length = 0; pendingHead = 0; return false; }
    return true;
  }

  // Sums advances (plus a spacing term per glyph, so the same helper serves
  // both the letterSpacing-free public measure() and draw()'s own true-width
  // pass) while quietly onboarding any glyph it has not seen before.
  function computeWidth(wi, scale, str, spacingPx) {
    let width = 0, i = 0;
    const len = str.length;
    while (i < len) {
      let code = str.charCodeAt(i);
      let step = 1;
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < len) {
        const c2 = str.charCodeAt(i + 1);
        if (c2 >= 0xdc00 && c2 <= 0xdfff) { code = ((code - 0xd800) << 10) + (c2 - 0xdc00) + 0x10000; step = 2; }
      }
      ensureGlyph(wi, code);
      width += readAdvance(wi, code) * scale + spacingPx;
      i += step;
    }
    return width;
  }

  // ---- the one letter walk ----
  // Four passes iterate a string's letters: draw (a UI label), drawWord
  // (the centre word, with its transitions, backings and recordings),
  // eachLetter (a backing's measure) and layoutWord (a recording's layout).
  // They all step the same way — code points decoded, surrogate pairs
  // included, each rasterised glyph's quad snapped to physical pixels, the
  // pen advanced by the glyph's advance plus tracking — so that walk lives
  // here once. visit(ctx, li, code, sgx, sgy, gw, gh, u0, v0, u1, v1) is
  // called for each glyph with ink whose atlas cell is ready; a letter
  // still waiting on the rasteriser is skipped and turns the return value
  // false, for the caller (layoutWord) that must try again next frame. ctx
  // is the caller's own reusable record, filled before the call and cleared
  // after, so a frame's walks never allocate.
  function walkLetters(wi, scale, spacingPx, str, startX, sy, dpr, visit, ctx) {
    let penX = startX, i = 0, li = 0, ready = true;
    const len = str.length;
    while (i < len) {
      let code = str.charCodeAt(i);
      let step = 1;
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < len) {
        const c2 = str.charCodeAt(i + 1);
        if (c2 >= 0xdc00 && c2 <= 0xdfff) { code = ((code - 0xd800) << 10) + (c2 - 0xdc00) + 0x10000; step = 2; }
      }
      const status = needGlyph(wi, code);
      const adv = readAdvance(wi, code);
      if (status !== 2) { ready = false; }
      else {
        let u0, v0, u1, v1, ox, oy, qw, qh;
        if (code < 256) {
          const arr = boxTab[wi], b = code * 8;
          u0 = arr[b]; v0 = arr[b + 1]; u1 = arr[b + 2]; v1 = arr[b + 3];
          ox = arr[b + 4]; oy = arr[b + 5]; qw = arr[b + 6]; qh = arr[b + 7];
        } else {
          const rec = mapTab[wi].get(code);
          u0 = rec.u0; v0 = rec.v0; u1 = rec.u1; v1 = rec.v1;
          ox = rec.ox; oy = rec.oy; qw = rec.qw; qh = rec.qh;
        }
        if (qw > 0) {
          const gw = qw * scale, gh = qh * scale;
          const sgx = Math.round((penX + ox * scale) * dpr) / dpr;
          const sgy = Math.round((sy + oy * scale) * dpr) / dpr;
          visit(ctx, li, code, sgx, sgy, gw, gh, u0, v0, u1, v1);
        }
      }
      penX += adv * scale + spacingPx;
      i += step;
      li++;
    }
    return ready;
  }

  // draw's visit: the plain label glyph, nothing else.
  const DRAW_CTX = { dl: null, color: null };
  function drawVisit(c, li, code, sgx, sgy, gw, gh, u0, v0, u1, v1) {
    c.dl.glyph(sgx, sgy, gw, gh, u0, v0, u1, v1, c.color, SDF_RANGE);
  }

  // eachLetter's visit: step the transition, hand on the resting ink box.
  const EACH_CTX = { x: 0, midY: 0, wordW: 0, size: 0, scale: 0, len: 0, fx: null, cb: null };
  function eachVisit(c, li, code, sgx, sgy, gw, gh) {
    const xf = WORD_XF;
    c.fx(li, c.len, sgx + gw / 2 - c.x, sgy + gh / 2 - c.midY, c.wordW, c.size, xf);
    const pad = PAD * c.scale;
    c.cb(li, sgx + pad, sgy + pad, sgx + gw - pad, sgy + gh - pad, xf[4]);
  }

  // drawWord's visit: the transition stepped, then either the shade work
  // (the measure bounds and the far-copy shadow) or the recording, halo and
  // the glyph itself. See drawWord for the full contract.
  const WORD_CTX = { dl: null, x: 0, midY: 0, wordW: 0, size: 0, scale: 0, len: 0,
                     wi: 0, color: null, fx: null, rec: null, shade: null };
  function wordVisit(c, li, code, sgx, sgy, gw, gh, u0, v0, u1, v1) {
    const xf = WORD_XF, dl = c.dl, scale = c.scale, size = c.size;
    const color = c.color, rec = c.rec, shade = c.shade;
    const gcx = sgx + gw / 2, gcy = sgy + gh / 2;
    c.fx(li, c.len, gcx - c.x, gcy - c.midY, c.wordW, size, xf);
    const cx = gcx + xf[0], cy = gcy + xf[1], s = xf[2];
    if (shade) {
      if (shade.measure) {
        const pad = PAD * scale;
        const ix0 = sgx + pad, iy0 = sgy + pad, ix1 = sgx + gw - pad, iy1 = sgy + gh - pad;
        const mcx = (ix0 + ix1) * 0.5, mcy = (iy0 + iy1) * 0.5;
        // Each letter's box joins its bounds scaled about its centre
        // by how far the letter itself has arrived — its fx opacity
        // for the shown bounds, how much the smoke or cloud has given
        // back for the dissolve bounds — eased, so a panel grows and
        // draws in as smoothly as the letters themselves move instead
        // of jumping a whole glyph the frame one crosses nothing.
        let w = xf[4];
        if (w > 0.002) {
          if (w < 1) w = w * w * (3 - 2 * w);
          const hx = (ix1 - ix0) * 0.5 * w, hy = (iy1 - iy0) * 0.5 * w;
          if (mcx - hx < shade.ax0) shade.ax0 = mcx - hx;
          if (mcy - hy < shade.ay0) shade.ay0 = mcy - hy;
          if (mcx + hx > shade.ax1) shade.ax1 = mcx + hx;
          if (mcy + hy > shade.ay1) shade.ay1 = mcy + hy;
        }
        let v = 1 - xf[7];
        if (v > 0.002) {
          if (v < 1) v = v * v * (3 - 2 * v);
          const hx = (ix1 - ix0) * 0.5 * v, hy = (iy1 - iy0) * 0.5 * v;
          if (mcx - hx < shade.dx0) shade.dx0 = mcx - hx;
          if (mcy - hy < shade.dy0) shade.dy0 = mcy - hy;
          if (mcx + hx > shade.dx1) shade.dx1 = mcx + hx;
          if (mcy + hy > shade.dy1) shade.dy1 = mcy + hy;
        }
      }
      if (shade.alpha > 0 && xf[4] > 0.002 && s > 0.01 && needGlyph(c.wi + FAR, code) === 2) {
        // the far cell shares the letter's centre (both are the ink
        // box padded evenly), so it sits on the drawn letter's cx, cy
        const fb = FAR_BOX;
        readBox(c.wi + FAR, code, fb);
        if (fb[6] > 0) {
          const fw = fb[6] * scale * s, fh = fb[7] * scale * s;
          dl.pushAlpha(xf[4] * shade.alpha);
          dl.glyph(cx - fw / 2, cy - fh / 2, fw, fh, fb[0], fb[1], fb[2], fb[3],
                   color, FAR_RANGE, xf[3], xf[5] + shade.soft, shade.dilate * s);
          dl.popAlpha();
        }
      }
    } else {
      if (rec && rec.count * 12 < rec.data.length) {
        const r = rec.data, o = rec.count * 12;
        r[o] = cx; r[o + 1] = cy; r[o + 2] = gw * s / 2; r[o + 3] = gh * s / 2;
        r[o + 4] = u0; r[o + 5] = v0; r[o + 6] = u1; r[o + 7] = v1;
        r[o + 8] = xf[3]; r[o + 9] = xf[7]; r[o + 10] = 0; r[o + 11] = 0;
        rec.count++;
      }
      if (xf[4] > 0.002 && s > 0.01) {
        // the halo first, so the letter sits on top of its own haze
        if (xf[6] > 0.01) {
          const hs = s * (1 + 0.9 * xf[6]);
          dl.pushAlpha(xf[4] * 0.35 * xf[6]);
          dl.glyph(cx - gw * hs / 2, cy - gh * hs / 2, gw * hs, gh * hs,
                   u0, v0, u1, v1, color, SDF_RANGE, xf[3], size);
          dl.popAlpha();
        }
        dl.pushAlpha(xf[4]);
        if (s === 1 && xf[0] === 0 && xf[1] === 0 && xf[3] === 0 && xf[5] === 0) {
          dl.glyph(sgx, sgy, gw, gh, u0, v0, u1, v1, color, SDF_RANGE);
        } else {
          dl.glyph(cx - gw * s / 2, cy - gh * s / 2, gw * s, gh * s,
                   u0, v0, u1, v1, color, SDF_RANGE, xf[3], xf[5]);
        }
        dl.popAlpha();
      }
    }
  }

  // layoutWord's visit: the resting quad and atlas cell into the record.
  const LAYOUT_CTX = { rec: null };
  function layoutVisit(c, li, code, sgx, sgy, gw, gh, u0, v0, u1, v1) {
    const rec = c.rec;
    if (rec.count * 12 >= rec.data.length) return;
    const r = rec.data, o = rec.count * 12;
    r[o] = sgx + gw / 2; r[o + 1] = sgy + gh / 2; r[o + 2] = gw / 2; r[o + 3] = gh / 2;
    r[o + 4] = u0; r[o + 5] = v0; r[o + 6] = u1; r[o + 7] = v1;
    r[o + 8] = 0; r[o + 9] = 0; r[o + 10] = 0; r[o + 11] = 0;
    rec.count++;
  }

  const phraseCache = { key: '', out: null };

  // One run of text into balanced lines appended to `out`: a single line if
  // it fits, else as many lines as it needs at this size, all about the
  // same width, so a block reads like a couplet, not a paragraph with an
  // orphan. The count is the fewest lines that fit the view (a greedy fill
  // to the full width), then the narrowest width that still fills in that
  // many lines is found by halving, so the lines come out even. A long
  // phrase takes more height, never a smaller size. But never a tower: a
  // run whose lines would stack taller than the line width is wide (a long
  // phrase under a narrow Line width on a phone, one word a line) widens
  // its lines, up to cap, just until the block is no taller than it is
  // wide. Breaks fall only on spaces; widths add exactly (no kerning), so
  // word sums are the line's.
  function wrapInto(str, wi, scale, spacingPx, avail, cap, lineH, out) {
    const total = computeWidth(wi, scale, str, spacingPx);
    const words = str.split(' ');
    if (total <= avail || words.length < 2) { out.push(str); return; }
    const space = computeWidth(wi, scale, ' ', spacingPx);
    const ws = words.map(w => computeWidth(wi, scale, w, spacingPx));
    // greedy fill to limit: the line count, and the lines into `into`
    const fill = (limit, into) => {
      let n = 1, w = 0, line = '';
      for (let j = 0; j < words.length; j++) {
        if (line && w + space + ws[j] > limit) {
          if (into) into.push(line);
          n++; line = words[j]; w = ws[j];
        } else {
          w += (line ? space : 0) + ws[j];
          line = line ? line + ' ' + words[j] : words[j];
        }
      }
      if (into) into.push(line);
      return n;
    };
    let limit = avail;
    if (cap > avail && fill(avail, null) * lineH > avail) {
      // the narrowest width at which the block is no taller than wide
      // (taller only shrinks as the lines widen, so halving finds it)
      let a = avail, b = cap;
      if (fill(cap, null) * lineH <= cap) {
        for (let k = 0; k < 14 && b - a > 0.5; k++) {
          const mid = (a + b) / 2;
          if (fill(mid, null) * lineH <= mid) b = mid; else a = mid;
        }
      }
      limit = b;
    }
    const n = fill(limit, null);
    let lo = Math.max(total / n, Math.max(...ws)), hi = Math.max(lo, limit);
    for (let k = 0; k < 14 && hi - lo > 0.5; k++) {
      const mid = (lo + hi) / 2;
      if (fill(mid, null) <= n) hi = mid; else lo = mid;
    }
    fill(hi, out);
  }

  const text = {
    texture: atlasTexture,
    sampler,
    sdfRange: SDF_RANGE,
    baseSize: BASE_SIZE,
    ready: readyPromise,

    measure(str, size, weight) {
      if (!str) return 0;
      return computeWidth(weightIndex(weight), size / BASE_SIZE, str, 0);
    },

    // How the centre-screen text actually lays out: a word is one line at
    // the configured size, and a phrase that does not fit wraps into as many
    // BALANCED lines around the middle as it needs, each about the same
    // width, so the block reads like a couplet, not a paragraph with an
    // orphan, and widening past the Line width rather than standing taller
    // than it is wide. Only when one unbreakable word cannot fit the full
    // line does the size come down. Everyone who lays the word out — the overlay, the smoke,
    // the cloud — reads this one policy, so they always agree on the
    // pixels. Memoized on its inputs; the same object comes back until a
    // word, size or view width changes.
    phrase(str, size, weight, letterSpacing, availW) {
      const lw = Math.max(0.2, Math.min(1, lineWidthOf() ?? 0.92));
      // Smart breaks (js/affirmations.js, through phraseIn): a marked phrase is laid out piece
      // by piece, each piece starting its own line, so every line is one
      // whole idea. A piece still too wide wraps inside itself, never
      // across a break.
      const pieces = piecesOf(str) || null;
      const key = str + '|' + size + '|' + weight + '|' + letterSpacing + '|' + Math.round(availW) + '|' + lw + '|' + (pieces ? 1 : 0);
      if (phraseCache.key === key) return phraseCache.out;
      const wi = weightIndex(weight);
      const scale = size / BASE_SIZE;
      const spacingPx = letterSpacing * size;
      // Line width is THE wrap control: the one dial (a share of the view)
      // every line must fit inside; breaks fall only on spaces.
      const view = availW > 0 ? availW : 1e9;
      const avail = view * lw;
      // how far a long phrase may widen past it rather than stand as a
      // tower (wrapInto), and the one width a lone word must fit before the
      // size comes down: the full line, the dial's own default
      const cap = view * Math.max(lw, 0.92);
      const lineH = size * 1.3;
      const lines = [];
      // A forced break (a '/' in the Custom source's text, turned into '\n'
      // as the pool is built, core/words.js) is honoured the same way: each
      // segment starts its own line whatever the Line width or Smart breaks
      // say, and a segment too wide wraps inside itself. Text with no '\n'
      // takes the plain path, so words and affirmations lay out as before.
      if (pieces) for (const piece of pieces) wrapInto(piece, wi, scale, spacingPx, avail, cap, lineH, lines);
      else if (str.indexOf('\n') >= 0) for (const seg of str.split('\n')) wrapInto(seg, wi, scale, spacingPx, avail, cap, lineH, lines);
      else wrapInto(str, wi, scale, spacingPx, avail, cap, lineH, lines);
      let maxw = 0;
      for (const L of lines) maxw = Math.max(maxw, computeWidth(wi, scale, L, spacingPx));
      const s2 = maxw > cap ? Math.max(10, size * cap / maxw) : size;
      phraseCache.key = key;
      phraseCache.out = { size: s2, lines, lineH: s2 * 1.3 };
      return phraseCache.out;
    },

    // the phrase-aware size alone, for anyone scaling physics to the pixels
    wordSize(str, size, weight, letterSpacing, availW) {
      if (!str) return size;
      return this.phrase(str, size, weight, letterSpacing, availW).size;
    },

    lineMetrics(size, out) {
      // Font-level metrics, not ink metrics: the line box, the same for every
      // string at a given size. It takes no weight, and always has used the
      // regular weight's line box, so it reads the cached regular entry.
      const scale = size / BASE_SIZE;
      out.ascent = baseAscent[1] * scale;
      out.descent = baseDescent[1] * scale;
    },

    draw(dl, str, x, y, size, weight, color, align, letterSpacing, alpha) {
      if (!str) return;
      // A line wholly above or below the clip (a row scrolled out of the
      // drawer or the mixer) is skipped before any per-glyph work. The band
      // is generous: no glyph's quad, padding included, reaches more than
      // 1.25 em above its baseline or 0.6 em below it; 2 px more covers the
      // shader's 1 px quad growth and the scissor's rounding.
      if (dl.culledY(y - size * 1.5 - 2, y + size * 0.75 + 2)) return;
      const wi = weightIndex(weight);
      const scale = size / BASE_SIZE;
      const spacingPx = letterSpacing * size;
      // Only centred and right-aligned text needs its width before the first
      // glyph goes down. Left-aligned text, most of every screen's labels,
      // starts at x, so the extra pass over its glyphs is skipped.
      let startX = x;
      if (align === 1) startX = x - computeWidth(wi, scale, str, spacingPx) / 2;
      else if (align === 2) startX = x - computeWidth(wi, scale, str, spacingPx);

      const dpr = platform.dpr;
      const sy = Math.round(y * dpr) / dpr;

      const useAlpha = alpha < 1;
      if (useAlpha) dl.pushAlpha(alpha);
      DRAW_CTX.dl = dl; DRAW_CTX.color = color;
      walkLetters(wi, scale, spacingPx, str, startX, sy, dpr, drawVisit, DRAW_CTX);
      DRAW_CTX.dl = DRAW_CTX.color = null;
      if (useAlpha) dl.popAlpha();
    },

    // The centre word: draw() centred, but every letter passes through fx
    // first (core/word-fx.js's letterFx) for an offset, scale, rotation,
    // opacity and edge softness of its own. A letter fx leaves alone lands
    // exactly where draw() would put it, pixel snap included, so a word at
    // rest is identical to the plain path. Kept apart from draw() so every
    // other label in the app pays nothing for it. rec, when given, is
    // word-fx's wordLetters: each letter's final quad goes into it for the
    // cloud layer, which seeds its particles on the same ink.
    //
    // shade, when given, makes this walk one of the word's backing passes
    // (Text > Shadow, ui/screens/overlay.js) instead of the word itself. The
    // letters go through the same fx with the same arguments, so a backing
    // follows every transition exactly, but nothing is recorded into rec and
    // no ink is drawn. With shade.alpha above 0 each letter is drawn once in
    // color (the shadow's black) at its own fx opacity times shade.alpha,
    // from its far copy (FAR_RANGE above), centred exactly where the letter
    // is: its outline grown outward by shade.dilate css px (scaled with the
    // letter), and that grown edge widened by shade.soft css px on top of
    // the fx's own blur. The halo copy is left out, the shadow is only the
    // letter's own shape. A letter whose far copy is still being made has
    // no shadow for the few frames that takes.
    // With shade.measure set, each letter's resting ink box (its quad less
    // the atlas padding, where it lands once the transition is done) widens
    // one of two bounds: a*, the letters this pass would show (fx opacity
    // above nothing), and d*, the letters the smoke or cloud still holds
    // (dissolve short of 1), for the whole-word effects that draw the ink
    // themselves and leave every letter here at opacity 0. The caller seeds
    // both to an empty box and decides which one the frame's effect means.
    drawWord(dl, str, x, y, size, weight, color, letterSpacing, alpha, fx, rec, shade) {
      if (!str) return;
      const wi = weightIndex(weight);
      const scale = size / BASE_SIZE;
      const spacingPx = letterSpacing * size;
      const wordW = computeWidth(wi, scale, str, spacingPx);
      const dpr = platform.dpr;
      const sy = Math.round(y * dpr) / dpr;
      const c = WORD_CTX;
      c.dl = dl; c.x = x; c.wordW = wordW; c.size = size; c.scale = scale;
      // the word's visual middle: the baseline sits below it by about a third
      // of the size, which is all the vertical order in word-fx needs
      c.midY = y - size * 0.35;
      c.len = str.length; c.wi = wi; c.color = color;
      c.fx = fx; c.rec = rec; c.shade = shade;
      dl.pushAlpha(alpha);
      walkLetters(wi, scale, spacingPx, str, x - wordW / 2, sy, dpr, wordVisit, c);
      dl.popAlpha();
      c.dl = c.color = c.fx = c.rec = c.shade = null;
    },

    // The drawWord walk with the drawing left out, for a backing that needs
    // each letter's geometry without masquerading as a word draw: fx is
    // stepped exactly as drawWord steps it, and cb gets the letter's index,
    // its resting ink box (the quad less the atlas padding, where it lands
    // once the transition is done) and its fx opacity. A letter whose glyph
    // is still being rasterised is skipped, as drawWord skips drawing it.
    eachLetter(str, x, y, size, weight, letterSpacing, fx, cb) {
      if (!str) return;
      const wi = weightIndex(weight);
      const scale = size / BASE_SIZE;
      const spacingPx = letterSpacing * size;
      const wordW = computeWidth(wi, scale, str, spacingPx);
      const dpr = platform.dpr;
      const sy = Math.round(y * dpr) / dpr;
      const c = EACH_CTX;
      c.x = x; c.midY = y - size * 0.35; c.wordW = wordW; c.size = size;
      c.scale = scale; c.len = str.length; c.fx = fx; c.cb = cb;
      walkLetters(wi, scale, spacingPx, str, x - wordW / 2, sy, dpr, eachVisit, c);
      c.fx = c.cb = null;
    },

    // The same walk as drawWord with the drawing left out: each letter's
    // final resting quad and atlas cell into rec (word-fx's 12-float letter
    // layout), with drawWord's own pixel snapping, so a recording prepared
    // from this layout lands on exactly the pixels the word will occupy.
    // Returns false while any inked glyph is still waiting on the
    // rasteriser; the caller tries again next frame.
    layoutWord(str, x, y, size, weight, letterSpacing, rec, append) {
      if (!append) rec.count = 0;
      if (!str) return false;
      const wi = weightIndex(weight);
      const scale = size / BASE_SIZE;
      const spacingPx = letterSpacing * size;
      const wordW = computeWidth(wi, scale, str, spacingPx);
      const dpr = platform.dpr;
      const sy = Math.round(y * dpr) / dpr;
      LAYOUT_CTX.rec = rec;
      const ready = walkLetters(wi, scale, spacingPx, str, x - wordW / 2, sy, dpr, layoutVisit, LAYOUT_CTX);
      LAYOUT_CTX.rec = null;
      return ready && rec.count > 0;
    },

    tick,
  };

  return text;
}
