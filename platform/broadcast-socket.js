// The demo broadcast's transport half: this file reads location, owns the
// WebSockets, reconnects and keeps them alive, and core/broadcast.js is the
// logic half, which never sees any of that. main.js hands the functions here
// into initBroadcast, so the core module stays inside the portability
// boundary.
//
// The broadcaster's sessions are managed in the drawer (the Broadcast
// section), each holding a socket from openBroadcastSocket while active. The
// URL still takes part on the follower's side, and seeds the broadcaster's:
//
//   ?follow=<room>                       this tab follows the room's settings
//   ?livestream[=<room>]                 the same, room "livestream" unless
//                                        named, on the stripped viewer screen
//                                        (followIntent below, main.js)
//   ?broadcast=<room>&key=<passphrase>   seeds a session named <room> and the
//                                        stored key, then broadcasts to it
//   &relay=<host>                        use this relay instead of RELAY_HOST
//
// The deployed relay is the default everywhere, localhost included, so the
// drawer's sessions just work on the local build; `?relay=localhost:8787`
// points a tab at `wrangler dev` when the worker itself is being changed.
//
// Each socket reconnects with a doubling wait capped at 8 s, forever: a show
// on a hotel's Wi-Fi must come back whenever the network does (TSC 2026's
// broadcast gave up for good after five failed tries while the room's
// network was down). Five straight failures to connect at all, which is
// also what a wrong key or an undeployed relay looks like, say so once in
// the console, and the retries go on. A 'ping' goes up every 20 s to
// hold the connection through Cloudflare's idle timeout; the relay answers
// 'pong' without waking the room.

// The deployed relay's host, printed by `npx wrangler deploy` in
// broadcast-worker/.
export const RELAY_HOST = 'the-signal-broadcast.robertalexander-music.workers.dev';
const LIVE_PAGE = 'https://presence.now.audio/';

const PING_MS = 20000;
const RETRY_CAP_MS = 8000;
const CONNECT_TRIES = 5;

const LOCAL_RE = /^(localhost|127\.0\.0\.1|\[::1\])/;

export function relayHost() {
  const q = new URLSearchParams(location.search);
  return q.get('relay') || RELAY_HOST;
}

// The page URL a viewer opens to follow the room. A broadcaster developing on
// localhost can deliberately copy either the public live link (LIVE_PAGE) or a
// local test link. From the public page, Localhost falls back to the documented
// development address because location itself is no longer local.
export function makeFollowUrl(room, target = 'live') {
  let page;
  if (target === 'local') {
    page = LOCAL_RE.test(location.host)
      ? location.origin + location.pathname
      : 'http://localhost:8000/';
  } else {
    page = LIVE_PAGE;
  }
  return page + '?follow=' + encodeURIComponent(room);
}

// The four addresses a talk needs (core/broadcast.js showLinks), in its
// order: the laptop's presentation page, the iPad's controller, the
// viewers' livestream, the phones' page on meditatewiththesun.com. The
// first three are on this page's own origin; on a local host they take
// the file forms the local server serves (it knows no /presentation or
// /controller). A rehearsal (any livestream room but "livestream") names
// its rooms. Never a key or a password.
const MWTS_PAGE = 'https://meditatewiththesun.com/';
export function makeShowUrls(showRoom, liveRoom, echoRoom) {
  const o = location.origin, local = LOCAL_RE.test(location.host);
  const rehearsal = liveRoom !== LIVESTREAM_ROOM;
  const enc = encodeURIComponent;
  return [
    o + (rehearsal ? '/?presentation=' + enc(showRoom) : local ? '/?presentation' : '/presentation'),
    o + (local ? '/controller.html' : '/controller') + (rehearsal ? '?room=' + enc(showRoom) : ''),
    o + '/?livestream' + (rehearsal ? '=' + enc(liveRoom) : ''),
    MWTS_PAGE + '?event=' + enc(echoRoom)
  ];
}

// A page of this site on this page's own origin (core/broadcast.js
// sandboxLinks: the sandbox pages under playground/).
export function makePageUrl(path) {
  return location.origin + path;
}

// One socket to the relay, reconnecting until close() is called. handlers:
//   onMessage(text)  each relay message
//   onBinary(buf)    each binary frame, as an ArrayBuffer (a piece of the
//                    broadcaster's live sound, core/live-audio.js); optional
//   onStatus(s)      'open' | 'lost' (was connected, retrying); never 'dead'
//                    now, which the callers still handle
// Returns { send(data), close() }; data is a string or an ArrayBuffer, and a
// send while disconnected is dropped (the broadcaster resends a fresh
// snapshot on every 'open', and a fresh live sound header, so nothing is owed).
export function openBroadcastSocket(room, role, key, handlers) {
  const host = relayHost();
  const scheme = LOCAL_RE.test(host) ? 'ws' : 'wss';
  let url = scheme + '://' + host + '/room/' + encodeURIComponent(room) + '?role=' + role;
  if (role === 'broadcast') url += '&key=' + encodeURIComponent(key || '');

  let ws = null, open = false, everOpen = false, fails = 0, closed = false;
  let pingTimer = null, retryTimer = null;

  function connect() {
    if (closed) return;
    ws = new WebSocket(url);
    // live sound arrives as ArrayBuffers, which MediaSource appends as they are
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      open = everOpen = true;
      fails = 0;
      pingTimer = setInterval(() => { try { ws.send('ping'); } catch (e) {} }, PING_MS);
      handlers.onStatus('open');
    };
    ws.onmessage = e => {
      if (typeof e.data !== 'string') { if (handlers.onBinary) handlers.onBinary(e.data); }
      else if (e.data !== 'pong') handlers.onMessage(e.data);
    };
    ws.onerror = () => { try { ws.close(); } catch (e) {} };
    ws.onclose = () => {
      clearInterval(pingTimer);
      const was = open;
      open = false;
      if (closed) return;
      fails++;
      if (!everOpen && fails === CONNECT_TRIES) {
        console.warn('[broadcast] could not reach the relay at ' + host + ' for room "' + room + '" after ' + fails + ' tries; still trying every ' + RETRY_CAP_MS / 1000 + ' s (the network, a wrong key, or the relay not deployed?)');
      }
      if (was) handlers.onStatus('lost');
      retryTimer = setTimeout(connect, Math.min(RETRY_CAP_MS, 1000 * Math.pow(2, fails)));
    };
  }
  connect();

  return {
    send(data) { if (open && !closed) { try { ws.send(data); } catch (e) {} } },
    close() {
      closed = true;
      clearInterval(pingTimer);
      clearTimeout(retryTimer);
      try { ws.close(); } catch (e) {}
    }
  };
}

// The room a page follows, and whether it is the livestream screen, from a
// search string ('?follow=x&...'), with no other reads: the one place the
// URL's follow is worked out, so ?livestream can never drift from ?follow.
// main.js and broadcastUrlIntent below both ask it; index.html's inline join
// gate script, which is not a module, carries a two-line copy.
//   ?follow=<room>        follow is that room
//   ?livestream           the livestream screen, following room "livestream"
//   ?livestream=<room>    the livestream screen, following <room>
// An explicit ?follow= wins the room over ?livestream; livestream is true
// whenever the flag is there at all. follow is '' when nothing is followed.
// The room is taken as it is written, exactly as ?follow= takes it.
export const LIVESTREAM_ROOM = 'livestream';
export function followIntent(search) {
  const q = new URLSearchParams(search || '');
  const livestream = q.has('livestream');
  const follow = q.get('follow') || (livestream ? q.get('livestream') || LIVESTREAM_ROOM : '');
  return { follow, livestream };
}

// What the page's URL asks of the broadcast, read once at boot:
//   { follow: room }                the tab is a follower (?follow= or ?livestream)
//   { seed: room, key: passphrase } seed a broadcaster session (legacy form)
//   { key: passphrase }             just a key to store
//   null                            the normal page load
export function broadcastUrlIntent() {
  const q = new URLSearchParams(location.search);
  const follow = followIntent(location.search).follow;
  if (follow) return { follow };
  const seed = q.get('broadcast'), key = q.get('key');
  if (seed) return { seed, key };
  if (key) return { key };
  return null;
}
