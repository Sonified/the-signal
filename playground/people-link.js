// The People playground's link to a viewer: the camera sent the way the app
// sends it to the talk's viewers, a viewer window receiving it, and the
// delays measured on the way. Reuses the app's modules as they are:
//   platform/camera-send.js     WebCodecs packer, 640 wide, 15 frames a second
//   platform/camera-receive.js  unpacker, onto a canvas, as a MediaStream
//   platform/camera-relay.js    the socket to the deployed video relay
//   platform/camera-wire.js     the packet header
//   platform/live-media.js      the voice recorder (WebM/Opus, 200 ms
//                               pieces) and player (half a second cushion)
// It skips platform/camera-transport.js and core/camera.js only because
// those read the app's saved state (core/store.js), which no playground
// loads; what they add (the relay room's name, resting the sender while the
// comm window is shut) is noted where it matters below.
//
// The picture. The sender here is handed a canvas's stream rather than the
// camera's: each camera frame is drawn onto it with a stamp strip under it
// (playground/stamp.js: the send time, a frame counter, whether Talk is
// held). The viewer reads the strip off every picture it receives. So the
// delay is measured from the moment the frame was put on that canvas to
// the moment the viewer has it to show, on one clock: both windows on one
// machine share it exactly. It leaves out the camera's own delay before
// the page gets a frame (typically 30 to 70 ms) and the screen's after
// (one or two refreshes, 16 to 33 ms), so true glass to glass is about
// 50 to 100 ms more than it says. The canvas adds one hop the app does not
// have (up to a frame, 33 ms). On two machines the reading is off by
// however far apart their clocks are.
//
// The app rests the sender while the comm window is shut (camera-transport
// REST_AFTER_MS). Here it sends all the time, so the viewer's particles
// keep moving; the comm window's state rides in the stamp.
//
// The voice. The app carries it over the broadcast relay (core/live-audio.js
// through core/broadcast.js), which no playground may load. Here the same
// recorder and player are used as they are, and the pieces cross the video
// relay instead, in a room of their own beside the picture's, each in a
// camera-wire header (kind 2; the relay writes the sender's id into bytes 2
// and 3, so a bare WebM piece would be damaged). The voice's timing is the
// recorder's and the player's (200 ms pieces, 0.5 s cushion), so it should
// match the app's to within the two relays' difference.
//
// Measuring the voice: while the voice is recording, a short 3 kHz pip is
// mixed in every 3 s, and a mark with its send time crosses the relay as
// its own packet (kind 3) ahead of it. The viewer hears the pip in what its
// player plays (an analyser on the player's element) and takes the
// difference. Valid up to about 2.6 s of delay.
//
// Nothing here saves a picture or a sound anywhere; it all goes only to
// the relay room the viewer is told.
import { startSender, canSend } from '../platform/camera-send.js';
import { startReceiver, canReceive } from '../platform/camera-receive.js';
import { relayConnect } from '../platform/camera-relay.js';
import { pack, unpack, HEADER } from '../platform/camera-wire.js';
import { recordLiveAudio, canRecordLiveAudio, livePlayer } from '../platform/live-media.js';
import { stampLayout, encodeStamp, decodeStamp, stampDelay, framesMissed, CELLS, STRIP_DIV } from './stamp.js';

export const wall = () => performance.timeOrigin + performance.now();
const KIND_VOICE = 2, KIND_MARK = 3;
const VOICE_TAIL_MS = 400;            // as core/live-audio.js: the last word is not cut
const PIP_HZ = 3000, PIP_EVERY_S = 3, PIP_LEAD_S = 0.35, PIP_LEN_S = 0.06;
const CHANNEL = 'playground.people';
const ROOM_RE = /^cam-pg-[\w-]{4,40}$/;

export function newRoom() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return 'cam-pg-people-' + s;
}
export const validRoom = r => typeof r === 'string' && ROOM_RE.test(r);
const voiceRoomOf = room => (room + '-voice').slice(0, 64);

// An average that forgets over about n samples.
function ema(n) {
  let v = NaN;
  return { add(x) { v = Number.isNaN(v) ? x : v + (x - v) / n; return v; }, get: () => v, clear() { v = NaN; } };
}
const median = a => { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };

// ---------- the sender ----------
// video: the camera's <video>. onViewer(stats) hears the viewer's numbers.
export function startSending(video, room, onViewer) {
  if (!canSend()) return { ok: false, why: 'This browser cannot pack video (no WebCodecs).' };
  let stopped = false, sender = null, canvas = null, g = null, layout = null, counter = 0, talk = false;
  const cells = new Array(CELLS);
  const hasRvfc = typeof video.requestVideoFrameCallback === 'function';

  function drawFrame() {
    if (stopped) return;
    const vw = video.videoWidth, vh = video.videoHeight;
    if (vw > 0 && vh > 0) {
      if (!canvas) {
        layout = stampLayout(vw, vh, vw >= vh ? 640 : 360);
        canvas = document.createElement('canvas');
        canvas.width = layout.width; canvas.height = layout.height;
        g = canvas.getContext('2d', { alpha: false });
        sender = startSender(canvas.captureStream(), room);
      }
      g.drawImage(video, 0, 0, layout.width, layout.picHeight);
      encodeStamp(wall(), talk, counter++, cells);
      g.fillStyle = '#000';
      g.fillRect(0, layout.picHeight, layout.width, layout.strip);
      g.fillStyle = '#fff';
      for (let i = 0; i < CELLS; i++) {
        if (!cells[i]) continue;
        const x0 = Math.round(i * layout.width / CELLS), x1 = Math.round((i + 1) * layout.width / CELLS);
        g.fillRect(x0, layout.picHeight, x1 - x0, layout.strip);
      }
    }
    if (hasRvfc) video.requestVideoFrameCallback(drawFrame);
  }
  let poll = null;
  if (hasRvfc) video.requestVideoFrameCallback(drawFrame);
  else poll = setInterval(drawFrame, 33);

  let bc = null;
  try {
    bc = new BroadcastChannel(CHANNEL);
    bc.onmessage = e => { const m = e.data; if (m && m.room === room && onViewer) onViewer(m); };
  } catch (e) { bc = null; }

  // ---- the voice ----
  let voiceOn = false, onlyTalk = true, pipsOn = true;
  let mic = null, actx = null, dest = null, voiceNet = null, rec = null, recFirst = true, recTimer = null;
  let seq = 0, pipTimer = null, nextPip = 0, voiceErr = '';

  function sendVoice(kind, key, t, buf) {
    if (!voiceNet) return;
    voiceNet.send(pack({ kind, key, seq: seq++, t, width: 0, height: 0, codec: 0, fps: 0 }, buf || new Uint8Array(0)));
  }
  function pip(at) {
    const o = actx.createOscillator(), gn = actx.createGain();
    o.frequency.value = PIP_HZ;
    gn.gain.setValueAtTime(0, at);
    gn.gain.linearRampToValueAtTime(0.3, at + 0.005);
    gn.gain.setValueAtTime(0.3, at + PIP_LEN_S - 0.005);
    gn.gain.linearRampToValueAtTime(0, at + PIP_LEN_S);
    o.connect(gn); gn.connect(dest);
    o.start(at); o.stop(at + PIP_LEN_S + 0.02);
  }
  function pipTick() {
    if (!rec || !pipsOn || !actx) return;
    if (actx.currentTime + 0.25 < nextPip) return;
    pip(nextPip);
    // its mark: when the pip enters the recording, on the shared clock
    sendVoice(KIND_MARK, false, wall() + (nextPip - actx.currentTime) * 1000, null);
    nextPip += PIP_EVERY_S;
  }
  function startRec() {
    if (rec || !dest) return;
    recFirst = true;
    rec = recordLiveAudio(dest.stream, buf => {
      sendVoice(KIND_VOICE, recFirst, wall(), buf);
      recFirst = false;
    }, () => { rec = null; });
    if (!rec) { voiceErr = 'This browser cannot record WebM/Opus.'; return; }
    nextPip = actx.currentTime + PIP_LEAD_S;
    if (!pipTimer) pipTimer = setInterval(pipTick, 40);
  }
  function stopRec() {
    clearTimeout(recTimer); recTimer = null;
    if (rec) { rec.stop(); rec = null; }
  }
  function voiceCheck() {
    const want = voiceOn && dest && (!onlyTalk || talk);
    if (want) { clearTimeout(recTimer); recTimer = null; startRec(); }
    else if (rec && !recTimer) recTimer = setTimeout(() => { recTimer = null; if (!(voiceOn && (!onlyTalk || talk))) stopRec(); }, voiceOn ? VOICE_TAIL_MS : 0);
  }
  async function setVoice(on, opts) {
    voiceOn = !!on;
    if (opts) { onlyTalk = opts.onlyTalk !== false; pipsOn = opts.pips !== false; }
    // off: the microphone closes (its light goes out) and the socket with it
    if (!voiceOn) { voiceOff(); voiceErr = ''; return ''; }
    if (!mic) {
      if (!canRecordLiveAudio()) { voiceErr = 'This browser cannot record WebM/Opus.'; voiceOn = false; return voiceErr; }
      // made before the wait, while the click that asked is still the
      // gesture (Safari lets sound start only inside one)
      if (!actx) { actx = new AudioContext(); dest = actx.createMediaStreamDestination(); }
      try {
        mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
      } catch (e) { voiceErr = 'The microphone did not open: ' + (e && e.message ? e.message : e); voiceOn = false; return voiceErr; }
      if (!voiceOn || !actx) { for (const t of mic.getTracks()) t.stop(); mic = null; return ''; }
      actx.createMediaStreamSource(mic).connect(dest);
      voiceNet = relayConnect(voiceRoomOf(room), { onPacket() {}, onHello() {}, onPeer() {}, onMessage() {} });
    }
    if (actx && actx.state !== 'running') { try { await actx.resume(); } catch (e) {} }
    voiceErr = '';
    voiceCheck();
    return '';
  }
  function voiceOff() {
    stopRec();
    clearInterval(pipTimer); pipTimer = null;
    if (voiceNet) { voiceNet.close(); voiceNet = null; }
    if (mic) { for (const t of mic.getTracks()) t.stop(); mic = null; }
    if (actx) { try { actx.close(); } catch (e) {} actx = null; dest = null; }
  }

  return {
    ok: true,
    setTalk(on) { talk = !!on; voiceCheck(); },
    setVoice,
    voiceState: () => (voiceErr ? voiceErr : !voiceOn ? 'off' : rec ? 'sending' : onlyTalk ? 'waits for Talk' : 'starting'),
    sending: () => !!sender,
    stop() {
      stopped = true;
      clearInterval(poll);
      if (sender) { try { sender.stop(); } catch (e) {} sender = null; }
      voiceOff();
      if (bc) { try { bc.close(); } catch (e) {} bc = null; }
    }
  };
}

// ---------- the viewer ----------
// disp: the canvas the picture is drawn onto (the People scene's source and
// the comm window's picture); bump() tells the scene a new frame is on it.
export function startViewing(room, disp, bump) {
  if (!canReceive()) return { ok: false, why: 'This browser cannot unpack video (no WebCodecs or canvas capture).' };
  // A window opened by the sender starts with a copy of its session, its
  // relay identity included; two members with one identity in a room
  // replace each other. A fresh one for this window.
  try { sessionStorage.removeItem('signal.cam.who'); } catch (e) {}

  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.autoplay = true;
  video.setAttribute('playsinline', '');
  // in the page, behind the picture, so every browser keeps decoding it
  video.style.cssText = 'position:fixed;left:0;top:0;width:64px;height:36px;z-index:-1;pointer-events:none';
  document.body.appendChild(video);
  const receiver = startReceiver(room, stream => { video.srcObject = stream; const p = video.play(); if (p) p.catch(() => {}); });

  // the stamp's reader: the strip scaled to 4 px a cell
  const rd = document.createElement('canvas');
  rd.width = CELLS * 4; rd.height = 4;
  const rg = rd.getContext('2d', { willReadFrequently: true });
  const levels = new Array(CELLS);
  const stamp = { ms: 0, talk: false, counter: 0 };
  const dg = disp.getContext('2d', { alpha: false });

  // the delay line: received pictures kept with their arrival, so the
  // picture can be shown later to meet the voice
  const RING = 48;
  const ring = [];
  for (let i = 0; i < RING; i++) ring.push({ cv: null, at: -1, ms: 0, talk: false });
  let head = -1, filled = 0, shown = null, lastCounter = -1;
  let frames = 0, drops = 0, fps = 0, fpsAt = wall(), framesAt = 0;
  const shownDelay = ema(20), rawDelay = ema(20);
  let delayMs = 0;

  function take() {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!(vw > 0 && vh > 0) || video.readyState < 2) return;
    const sh = vh / (STRIP_DIV + 1), ph = vh - sh;
    rg.drawImage(video, 0, ph, vw, sh, 0, 0, rd.width, rd.height);
    const px = rg.getImageData(0, 2, rd.width, 1).data;
    for (let i = 0; i < CELLS; i++) { const k = (4 * i + 2) * 4; levels[i] = (px[k] + px[k + 1] + px[k + 2]) / 3; }
    if (!decodeStamp(levels, stamp) || stamp.counter === lastCounter) return;
    if (lastCounter >= 0) drops += framesMissed(lastCounter, stamp.counter);
    lastCounter = stamp.counter;
    frames++;
    const now = wall();
    rawDelay.add(stampDelay(now, stamp.ms));
    head = (head + 1) % RING;
    if (filled < RING) filled++;
    const e = ring[head];
    if (!e.cv) e.cv = document.createElement('canvas');
    const w = vw, hh = Math.round(ph);
    if (e.cv.width !== w || e.cv.height !== hh) { e.cv.width = w; e.cv.height = hh; e.g = e.cv.getContext('2d', { alpha: false }); }
    e.g.drawImage(video, 0, 0, vw, ph, 0, 0, w, hh);
    e.at = now; e.ms = stamp.ms; e.talk = stamp.talk;
  }

  // ---- the voice ----
  let player = null, tapped = null, actx = null, analyser = null, freq = null, detect = null;
  const marks = [], voiceDelays = [];
  let pipOn = false, lastOnset = 0, voicePieces = 0;
  {
    // live-media.js makes its one hidden element with `new Audio()`; it is
    // caught here, so what it plays can be listened to for the pips
    const Real = window.Audio;
    window.Audio = function () { const el = new Real(); tapped = el; return el; };
    try { player = livePlayer(); } finally { window.Audio = Real; }
  }
  const voiceNet = relayConnect(voiceRoomOf(room), {
    onPacket(buf) {
      const p = unpack(buf);
      if (!p) return;
      if (p.kind === KIND_MARK) { marks.push(p.t); if (marks.length > 8) marks.shift(); return; }
      if (p.kind !== KIND_VOICE || !player) return;
      voicePieces++;
      if (p.key) player.begin();
      player.push(buf.slice(HEADER + (p.desc ? p.desc.byteLength : 0)));
    },
    onHello() {}, onPeer() {}, onMessage() {}
  });

  function listen() {
    if (!analyser) return;
    analyser.getFloatFrequencyData(freq);
    const bin = Math.round(PIP_HZ / (actx.sampleRate / analyser.fftSize));
    const lvl = Math.max(freq[bin - 1], freq[bin], freq[bin + 1]);
    const ref = (freq[Math.round(bin * 0.6)] + freq[Math.round(bin * 1.5)]) / 2;
    const on = lvl > -48 && lvl - ref > 18;
    const now = wall();
    if (on && !pipOn && now - lastOnset > 1000) {
      lastOnset = now;
      // the analyser's window is ~43 ms; the pip shows about half way in
      const onset = now - (analyser.fftSize / actx.sampleRate) * 500;
      let best = NaN;
      for (const m of marks) if (m <= onset - 20 && onset - m < PIP_EVERY_S * 1000 - 400 && !(m < best)) best = m;
      if (!Number.isNaN(best)) { voiceDelays.push(onset - best); if (voiceDelays.length > 5) voiceDelays.shift(); }
    }
    pipOn = on;
  }

  let bc = null;
  try { bc = new BroadcastChannel(CHANNEL); } catch (e) { bc = null; }
  let lastPost = 0;

  const view = {
    ok: true,
    // inside a gesture: sound may start, and the pips are listened for
    hear() {
      if (!player) return 'This browser cannot play the live sound (no MediaSource for WebM/Opus).';
      try {
        if (!actx && tapped) {
          actx = new AudioContext();
          const src = actx.createMediaElementSource(tapped);
          src.connect(actx.destination);
          analyser = actx.createAnalyser();
          analyser.fftSize = 2048;
          analyser.smoothingTimeConstant = 0;
          freq = new Float32Array(analyser.frequencyBinCount);
          src.connect(analyser);
          detect = setInterval(listen, 10);
        }
        if (actx) actx.resume();
      } catch (e) { console.warn('[people] the voice could not be listened to for pips; it still plays', e); }
      player.unlock();
      return '';
    },
    hearing: () => !!actx,
    setDelay(ms) { delayMs = Math.max(0, Math.min(2500, +ms || 0)); },
    // once a frame: the newest picture, or the one delayMs old, onto disp.
    // Returns whether Talk was held in the picture now shown.
    tick() {
      take();
      if (!filled) return false;
      const target = wall() - delayMs;
      let pick = null;
      for (let k = 0; k < filled; k++) {
        const e = ring[(head - k + RING) % RING];
        if (e.at <= target) { pick = e; break; }
      }
      if (!pick) pick = ring[(head - filled + 1 + RING) % RING];
      if (pick !== shown || pick.at !== shown.atShown) {
        shown = pick; shown.atShown = pick.at;
        if (disp.width !== pick.cv.width || disp.height !== pick.cv.height) { disp.width = pick.cv.width; disp.height = pick.cv.height; }
        dg.drawImage(pick.cv, 0, 0);
        bump();
        shownDelay.add(stampDelay(wall(), pick.ms));
      }
      const now = wall();
      if (now - fpsAt >= 1000) { fps = (frames - framesAt) * 1000 / (now - fpsAt); framesAt = frames; fpsAt = now; }
      if (bc && now - lastPost > 500) { lastPost = now; try { bc.postMessage(Object.assign({ room }, view.stats())); } catch (e) {} }
      return shown.talk;
    },
    stats() {
      const voice = median(voiceDelays);
      const raw = rawDelay.get();
      return {
        picture: shownDelay.get(), raw, fps, drops, frames, voice, voicePieces,
        // how far the lips lead the voice with the picture as received
        lead: voice - raw
      };
    },
    stop() {
      try { receiver.stop(); } catch (e) {}
      voiceNet.close();
      clearInterval(detect);
      if (bc) { try { bc.close(); } catch (e) {} }
    }
  };
  return view;
}
