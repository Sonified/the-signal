// The demo broadcast's logic half: named session links, managed from the
// drawer's Broadcast section. Each session is a room on the relay
// (broadcast-worker/ at the repo root); while a session is active this tab
// holds a socket to its room and sends the whole current state (the same
// snapshot() a preset or a saved session is) whenever the settings change,
// plus once on every (re)connect, which both seeds the room for followers who
// arrive before the first change and re-seeds it after a reconnect. Whole
// snapshots rather than diffs, so a message lost to a reconnect costs
// nothing: the next one carries everything again.
//
// main.js hands in the platform bits (the socket opener, the link builder,
// what the URL asked for) and the hooks (the overlay notice, the transport,
// the clipboard), so this module never touches the URL or the socket API and
// stays inside the core boundary.
//
// The broadcaster's side listens on store.onSave, which fires on every change
// this tab makes and never on one arriving from elsewhere. onSave must stay
// cheap (a slider drag calls it per input event), so it only arms a timer;
// the send happens when it fires. A glide's own frames (the performer's, a
// Journey ramp's) are the exception: the message sent as a glide starts
// names it, followers run it themselves, and one send as it lands trues
// them up (see `tw` at sendNow). The relay tells each broadcast socket how
// many followers its room holds ({t:'count',n}, on join and on every arrival
// or departure), which is the watcher count beside each session in the
// drawer.
//
// A follower (?follow=<room>) applies each arriving snapshot exactly as a
// preset recall does: replayLive(() => applySnapshot(snap)), so the audio
// graph and the scene glide to the broadcaster's settings instead of
// jumping. The follower saves none of what it is watching (core/store.js
// followerOwn): only its machine's own settings.
// The running flag rides alongside the snapshot (it is not a setting, so
// snapshot() does not carry it): the follower's strobe starts and stops with
// the broadcaster's. Sound still needs the follower's own first gesture, as
// it always does; the usual Space to start covers both.
//
// Each session is Open (the default) or an Event, and the state message
// says which (see "Open and Event" below). Open leaves a follower free to
// start and stop on its own, the broadcaster's run flag landing only when it
// actually changes. An Event holds every follower to the broadcaster's run
// until an unlock moment on the shared room clock, or for as long as it
// lasts when no moment is set; past that moment it is Open.
//
// A follower's viewer can take the strobe for their own by moving any of its
// controls (see "the follower's own strobe" below): from then on the strobe
// keeps their settings and its own time while everything else still follows,
// until the chrome's sync chip hands it back.
//
// The broadcaster's live sound rides the same sockets (core/live-audio.js):
// this module tells it whenever a watcher count or a socket's status moves,
// and its pieces count as activity for the doze below. On a follower, the
// relay's live notices and binary frames are handed straight to it.
//
// Sessions and the broadcast key persist under their own record
// (signal.broadcast.v1, through store.readKey/saveKey like the presets), so
// the drawer's list survives a reload, and a session left active reconnects
// at boot: a demo survives the broadcaster's page refresh. A livestream room
// (liveStreamRoom below) is the one exception: it reconnects at boot only
// on the presentation page whose show room streams to it (core/presenting.js,
// ownLiveRoom), so another tab in the talk laptop's browser never becomes a
// second broadcaster into the audience's room, and a rehearsal
// (?presentation=rehearsal) never reopens the real show's. That tab shows the session off and leaves the record's "on" alone
// (held), so the presentation page's own reload still comes straight back.
import { S } from '../js/state.js';
import { setBrushBroadcast, brushTake } from './brush.js';
import { idleWake, idleMute } from './idle.js';
import { onSave, wireSettings, readKey, saveKey } from './store.js';
import { muteFollowersOn, setFollowMuted, followGain } from './follow-mute.js';
import { replayHolding, presetTransitionCount, lastTransitionSec, machineControl, recallStreamScene } from './presets.js';
import { idleTouch, setFollowerTab } from '../js/idle-ahead.js';
import { setPerfGlideHooks, perfGlideWriting, perfEachGlide, perfFollowGlide, perfFollowDrop } from './perform.js';
import { setJourneyGlideHooks, journeyGlideWriting, journeyEachGlide, journeyPlayIdx, journeyCount, journeyStepAt } from './journey.js';
import { showMediaNext, showMediaSceneNext } from '../js/show-media.js';
// the next cue's scene files, named for followers (na, nextScenes below)
import { activeScenes } from './scenes.js';
import { sceneNeedsAhead } from './media-plan.js';
import { CONTROLS, byId } from './schema.js';
import { setStrobeClockOffset, setStrobeSyncTarget, clearStrobeSync } from './strobe.js';
import { sunBreath, breathBeacon, setBreathClockOffset, setBreathSyncTarget, clearBreathSync } from './breath.js';
import { SIGNAL_ORIGIN } from './signal.js';
import { onWordAppear, wordState, remoteWord, setWordsRemote,
         setWordWalk, setWordWalkClock, wordWalkRunning, wordsRepeating, gateWords } from './words.js';
import { setRoomClockRoom, setRoomClockOffset } from './room-clock.js';
import { heartReport, takeHeartBeacon, clearHeartBeacon } from './heart-sync.js';
import { initLiveAudio, liveAudioCheck, liveFollowNotice, liveFollowChunk, liveFollowEnd } from './live-audio.js';
import { slidePosition, slideOffset, slideCourseSame, slideSample, slideChanged, slideEnded } from './slide-sync.js';
import { setGlobalFilterGlideFloor } from './global-filter.js';
import { camWire, takeCamWire, onCamChange } from './camera.js';
import { presenting, presentationPage, presentationRoomName, followerPage } from './presenting.js';
import { presentUnlocked } from './presentation.js';
// the registered live acts (core/acts.js): sent with each state, taken by
// a follower, released with the room
import { actsInto, actsTake, actsRelease, setActSend } from './acts.js';

const REC_KEY = 'signal.broadcast.v1';
// Each session's left-off scene (see "where a stream was left" below), by
// room, under a record of its own so the sessions' record stays small.
const SCENES_KEY = 'signal.broadcast.scenes.v1';
const SEND_DELAY_MS = 250;
// how long without a state send before a live session dozes, and how often
// that is checked (see the doze section below)
const IDLE_DOZE_MS = 10 * 60 * 1000;
const DOZE_CHECK_MS = 30000;
const NAME_MAX = 32;
const ROOM_MAX = 24;

// The drawer reads these accessors every frame, so the list is plain arrays
// and cached strings: nothing here allocates outside a click or a relay
// message. `version` moves whenever anything the drawer shows changes (the
// list, a status, a watcher count), so it knows when to remeasure.
// A session also carries its mode (event: false is Open), its unlock moment
// (unlock, wall-clock ms, 0 for none) with that countdown's cached label and
// the whole second it was built for (unLabel, unSec), and stale: a change
// was skipped for this room while nobody watched it (see dozing). sent is
// the last state message this room was actually sent, and scene the scene
// it was left on when last ended (see "where a stream was left"). held: on
// in the record but kept off on this page (a livestream room's session on a
// page that is not presenting, see ensureLoaded), written back as on.
let sessions = [];   // { name, room, active, held, sock, status:'off'|'wait'|'live'|'doze'|'dead', watchers, label, event, unlock, unLabel, unSec, stale, sent, scene }
let key = '';
let linkTarget = 'live';
let version = 0;
let available = false;
let bits = null, hooks = null;
let sendTimer = null;
let loaded = false;

const noop = () => {};

// ---------- persistence ----------

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  let raw = null;
  try { raw = JSON.parse(readKey(REC_KEY) || 'null'); } catch (e) { raw = null; }
  if (!raw || typeof raw !== 'object') return;
  if (typeof raw.key === 'string') key = raw.key;
  if (raw.linkTarget === 'local' || raw.linkTarget === 'live') linkTarget = raw.linkTarget;
  if (Array.isArray(raw.sessions)) {
    for (const s of raw.sessions) {
      if (!s || typeof s.name !== 'string' || typeof s.room !== 'string') continue;
      if (!/^[\w-]{1,64}$/.test(s.room)) continue;
      const one = makeSession(s.name.slice(0, NAME_MAX), s.room, !!s.active);
      // a record from before the modes has neither, and is Open
      one.event = s.mode === 'event';
      one.unlock = Number.isFinite(s.unlock) && s.unlock > 0 ? s.unlock : 0;
      // A livestream room's session is the presentation page's (broadcastGoLive),
      // and only the one its own show room streams to (ownLiveRoom): the
      // show's page reopens "livestream", a rehearsal's "livestream-rehearsal".
      // Any other comes up off and stays so until a hand turns it on, so
      // this page opens no socket into another audience's room, nor the
      // echo, the walk or the drawing room that follow an active session.
      if (one.active && liveStreamRoom(one.room) && one.room !== ownLiveRoom()) { one.active = false; one.held = true; }
      sessions.push(one);
    }
  }
  let scenes = null;
  try { scenes = JSON.parse(readKey(SCENES_KEY) || 'null'); } catch (e) { scenes = null; }
  if (!scenes || typeof scenes !== 'object') return;
  for (const s of sessions) {
    const sc = scenes[s.room];
    if (sc && sc.snap && typeof sc.snap === 'object' && Number.isFinite(sc.at)) s.scene = { snap: sc.snap, at: sc.at };
  }
}

// Written only when a scene is kept or its session deleted, never with the
// sessions' own record, so a click on a switch does not rewrite tens of KB.
function persistScenes() {
  const out = {};
  for (const s of sessions) if (s.scene) out[s.room] = s.scene;
  saveKey(SCENES_KEY, out);
}

function persist() {
  version++;
  syncWalkRoom();
  syncEcho();
  const out = { key, linkTarget, sessions: [] };
  for (const s of sessions) {
    out.sessions.push({ name: s.name, room: s.room, active: s.active || s.held,
                        mode: s.event ? 'event' : 'open', unlock: s.unlock });
  }
  saveKey(REC_KEY, out);
}

function makeSession(name, room, active) {
  return { name, room, active, held: false, sock: null, status: 'off', watchers: 0, label: '',
           event: false, unlock: 0, unLabel: '', unSec: -1, stale: false, sent: null, scene: null };
}

// The room a viewer's link names, made from the session's name: readable, so
// the link a viewer receives says what it is ("lab-demo", never a hash).
// Unique among this list's rooms by counting up, same as the presets do.
function slugFor(name) {
  let base = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, ROOM_MAX);
  base = base.replace(/^-+|-+$/g, '') || 'session';
  const taken = r => sessions.some(s => s.room === r);
  if (!taken(base)) return base;
  for (let n = 2; ; n++) if (!taken(base + '-' + n)) return base + '-' + n;
}

// The room a ?presentation page broadcasts its livestream to by itself
// (broadcastGoLive below; viewers open ?livestream, platform/
// broadcast-socket.js LIVESTREAM_ROOM, the same name). The show's own room
// ('show', the default) streams to "livestream"; any other, a rehearsal,
// streams to "livestream-<room>", made a room by slugFor's rules, so a
// rehearsal never lands in the real room.
export const LIVE_ROOM = 'livestream';
// Whether a room is one livestreamRoomFor makes: "livestream" or
// "livestream-<room>". Read by name, so a record saved before the hold
// existed (the talk laptop's, from the last show) is held too.
function liveStreamRoom(room) { return room === LIVE_ROOM || room.startsWith(LIVE_ROOM + '-'); }
export function livestreamRoomFor(presentRoom) {
  const r = String(presentRoom || '').toLowerCase();
  if (!r || r === 'show') return LIVE_ROOM;
  return (LIVE_ROOM + '-' + r).replace(/[^a-z0-9]+/g, '-').slice(0, ROOM_MAX).replace(/^-+|-+$/g, '');
}
// The livestream room this page broadcasts to by itself: its show room's
// on a presentation page (core/presenting.js), none on any other.
function ownLiveRoom() { return presentationPage() ? livestreamRoomFor(presentationRoomName()) : ''; }

// ---------- broadcasting ----------

function liveCount() {
  let n = 0;
  for (const s of sessions) if (s.sock && s.status === 'live') n++;
  if (echo && echo.sock && echo.status === 'live') n++;
  return n;
}

// ---------- the live room ----------
// meditatewiththesun.com/?event=live (its site/event.js) follows the room
// "live" for the host's MWTS Master volume, whatever room the show itself
// is broadcast in. So while any session here is on, a hidden twin session
// broadcasts the same state messages into "live" as well: never saved,
// never in the drawer's list, never the drawing room (syncWalkRoom reads
// the list alone), and carrying state only (no beacons, words, strokes or
// sound, none of which the MWTS page reads). It dozes and wakes with the
// rest, as the list's last entry in sendNow, checkDoze and wakeDozing. A
// session of the user's own already in "live" makes it unneeded. One that
// died (relay unreachable, wrong key) is not retried until every session
// has gone off.
const ECHO_ROOM = 'live';
// A rehearsal's twin goes to a room of its own ("livestream-rehearsal" ->
// "live-rehearsal", phones on meditatewiththesun.com/?event=live-rehearsal),
// never to "live", which every event's printed QR follows. Every other page
// echoes into "live" as before.
function echoRoom() {
  const own = ownLiveRoom();
  return own && own !== LIVE_ROOM ? ECHO_ROOM + own.slice(LIVE_ROOM.length) : ECHO_ROOM;
}
let echo = null;
function syncEcho() {
  if (!available || !bits || followSock) return;
  let any = false, own = false;
  for (const s of sessions) if (s.active) { any = true; if (s.room === echoRoom()) own = true; }
  if (any && !own) {
    if (!echo) echo = makeSession(echoRoom(), echoRoom(), false);
    if (echo.active || echo.status === 'dead' || !key) return;
    echo.active = true;
    openSession(echo);
  } else if (echo) {
    if (echo.active) { echo.active = false; closeSession(echo, true); }
    echo = null;
  }
}

// ---------- the talk's addresses ----------
// The four addresses a talk needs on the day, listed in the drawer's Links
// section (ui/screens/drawer.js drawLinks): the laptop's page, the iPad's
// controller, the viewers' livestream (the follower page) and the phones'
// twin on meditatewiththesun.com. Only once this browser holds the show's
// login (core/presentation.js presentUnlocked), and never on a viewer's
// page: null otherwise, so the drawer draws no Links section and takes no
// space. Each is made from the rooms this page really uses (its show room,
// the livestream room that streams to, the echo room above), so a rehearsal
// lists its own; the platform builds them on the page's own origin
// (bits.showUrls, platform/broadcast-socket.js makeShowUrls). No key or
// password ever rides them. Not settings: never saved, never in a preset, a
// step or a state message. Built once per show room, so the drawer's
// every-frame read allocates nothing.
const SHOW_LINK_LABELS = ['Laptop', 'Controller', 'Follower page', 'Phones'];
let showLinkList = null, showLinkRoom = null;
export function showLinks() {
  if (!available || followSock || followerPage() || !bits || !bits.showUrls || !presentUnlocked()) return null;
  const room = presentationRoomName();
  if (showLinkList && showLinkRoom === room) return showLinkList;
  const urls = bits.showUrls(room, livestreamRoomFor(room), echoRoom());
  showLinkList = SHOW_LINK_LABELS.map((label, i) => linkEntry(label, urls[i]));
  showLinkRoom = room;
  return showLinkList;
}

// The sandbox pages (playground/), folded under Sandbox at the head of the
// Links section: a name and its path on this page's own origin (bits.pageUrl,
// platform/broadcast-socket.js makePageUrl). Shown exactly when showLinks
// is; built once.
const SANDBOX_PAGES = [
  ['World', '/playground/world.html'],
  ['People', '/playground/people.html'],
  ['Toss', '/playground/toss.html'],
  ['Worries', '/playground/worries.html'],
  ['Downloads', '/playground/downloads.html']
];
let sandboxList = null;
export function sandboxLinks() {
  if (!showLinks() || !bits.pageUrl) return null;
  if (!sandboxList) sandboxList = SANDBOX_PAGES.map(([label, path]) => linkEntry(label, bits.pageUrl(path)));
  return sandboxList;
}

function linkEntry(label, url) {
  return { label, url, text: String(url).replace(/^https?:\/\//, '') };
}

// A click on a row opens its address in a new tab (hooks.open: the page
// opens it on the press's own lift, platform/web.js armOpen); one on its
// Link chip copies it and says so, as a session's Link chip does.
export function showLinkCopy(i) { copyLink(showLinks(), i); }
export function showLinkOpen(i) { openLink(showLinks(), i); }
export function sandboxLinkCopy(i) { copyLink(sandboxLinks(), i); }
export function sandboxLinkOpen(i) { openLink(sandboxLinks(), i); }
function copyLink(l, i) {
  if (!l || !l[i]) return;
  hooks.copy(l[i].url);
  hooks.notify('Link copied: ' + l[i].text);
}
function openLink(l, i) {
  if (!l || !l[i] || !hooks.open) return;
  hooks.open(l[i].url);
}

// A state message carries its own timing: `at`, the shared-clock moment it
// was sent, and `glide`, the window of the transition it carries when a
// recall (a preset, a journey step's landing) happened since the last send.
// The follower spends what the network left of that window (see the follow
// branch in initBroadcast), so a preset recalled here and there completes at
// the same shared-clock moment on every screen: paths converge on a shared
// deadline, which is what synchrony reads as. A message with no fresh
// transition says glide 0, and the follower takes it on a short window, so a
// streamed drag or a journey ramp (both a run of such messages) follows
// closely instead of trailing a whole preset glide behind.
//
// `wk` says whether this tab's word scheduler is the ordinary repeating one
// (words.js wordsRepeating), the only one the shared walk stands in for. A
// follower walks only while it is 1, so a Journey's one-shot sequence here,
// and the silence after it, stay the broadcaster's alone: its phrases reach
// followers as relayed words, and nothing is dealt in between. The relay
// stores the whole state message, so a follower arriving late reads it too.
//
// `ev` is the session's mode (1 an Event, 0 Open), so the one message differs
// room to room by that tail alone: the body is built once and each session
// closes it with its own. An Event with an unlock moment adds `un`, that
// moment on the shared clock. The session keeps it as wall-clock ms, since
// it has to survive a reload and the page's own clock starts again at every
// load; at send it is carried onto this tab's timeline (how far off it is by
// Date.now, from hooks.now) and then onto the shared one by clockOff, the
// same step that stamps `at`. Followers compare their own shared now against
// it, so the unlock itself needs no message: every screen frees at the same
// instant even while the room sleeps. Until this tab's clock has settled
// there is no shared moment to give, so the Event goes out without one and
// the send is made again the moment the clock settles (takeTime).
//
// `tw` is the glides in flight: a slider or the colour on its way from where
// the snapshot has it to somewhere else, over seconds, by the performer's
// engine (core/perform.js) or a Journey step's ramp (core/journey.js). Each
// is { id, to, rem }: the control, where it is going (a slider's position,
// the colour's '#rrggbb') and the seconds left, to a tenth. A follower lands
// the snapshot as ever and then sets each glide going in its own engine
// (takeGlides), so it moves as smoothly as this screen does rather than in a
// step every quarter second. So the glides' own per-frame writes are not
// sent (localSave holds them, sendOnLand remembers they were made) and a
// glide sends twice: once as it starts, which is the message naming it, and
// once as its engine runs dry, which carries where everything ended up and
// no `tw`. Every send while a glide is in flight names it again, so a
// follower arriving mid-glide (the open's send, the count's), or a change of
// the performer's own mid-glide, picks it up where it has got to. The field
// is left out when nothing is gliding. A follower from before it ignores it
// and just sees each glide land; one following a broadcaster from before it
// never sees one and follows the stream as it always did.
//
// The list is filled into objects kept from send to send (twPool), so a send
// makes nothing but its string. A machine's own control (presets.js
// machineControl) is never named, as its field never rides the snapshot
// (store.js wireSettings).
const twPool = [], twList = [];
let sendOnLand = false;
function addGlide(c, to, rem) {
  if (machineControl(c)) return;
  const n = twList.length;
  let g = twPool[n];
  if (!g) g = twPool[n] = { id: '', to: 0, rem: 0 };
  g.id = c.id; g.to = to; g.rem = Math.round(rem * 10) / 10;
  twList.push(g);
}
function fillGlides() {
  twList.length = 0;
  perfEachGlide(addGlide);
  journeyEachGlide(addGlide);
  return twList.length ? twList : undefined;
}

// store.onSave's listener on the broadcaster. A save a glide's own frame
// made (either engine marks those while they run) is held, and its landing
// sends it; anything else, the performer's own hand on another control
// mid-glide included, sends as it always did. So the gate asks who wrote,
// not whether anything is gliding.
// DEBUG (meditatewiththesun.com's volume not reaching the phones): one
// console line when mwtsVolume changes, with every session's state, and one
// when a send carrying the change goes out.
let mwSeen = null, mwOwed = false;
function mwLog(what) {
  console.log('[broadcast] mwtsVolume ' + S.mwtsVolume + ' ' + what + ' | ' + (sessions.length
    ? sessions.map(s => s.room + ': ' + s.status + ', ' + s.watchers + ' watching').join('; ') : 'no sessions'));
}
function localSave() {
  if (S.mwtsVolume !== mwSeen) { mwSeen = S.mwtsVolume; mwOwed = true; mwLog('changed'); }
  if (perfGlideWriting() || journeyGlideWriting()) { sendOnLand = true; return; }
  queueSend();
}

// An engine running dry. Held writes are owed a send; with none, nothing
// changed that a message has not already carried. sendOnLand is only a
// debt: any state send pays it (sendNow), so it can never linger.
function glideLanded() {
  if (!sendOnLand) return;
  sendOnLand = false;
  queueSend();
}

let lastTransSeq = -1;
let sentRepeating = true;
function sendNow() {
  sendTimer = null;
  sendOnLand = false;
  if (!liveCount()) return;
  let glide = 0;
  const seq = presetTransitionCount();
  if (seq !== lastTransSeq) {
    if (lastTransSeq >= 0) glide = lastTransitionSec();
    lastTransSeq = seq;
  }
  const body = stateBody(glide);
  let sent = 0;
  // the list, then the live room's twin (see syncEcho)
  for (let i = 0; i <= sessions.length; i++) {
    const s = i < sessions.length ? sessions[i] : echo;
    if (!s || !s.sock || s.status !== 'live') continue;
    if (!s.watchers) { s.stale = true; continue; }
    s.sock.send(stateFor(s, body));
    s.sent = body;
    s.stale = false;
    sent++;
  }
  if (sent) lastActivityMs = Date.now();
  if (mwOwed) { mwOwed = false; mwLog('sent to ' + sent + ' room(s)'); }
}

// The state message without its closing brace, for stateFor to finish. The
// settings go in uncopied (store.js wireSettings): they are stringified here
// and nothing keeps the object.
function stateBody(glide) {
  sentRepeating = wordsRepeating();
  // the slide video's place (sp, core/slide-sync.js), taken at the same
  // moment as `at`, so a joiner can play it on to now; remembered, with
  // whether `at` went with it, for slideWatch
  sentSp = slideSample(hooks.slideNow ? hooks.slideNow() : null);
  sentSpClock = !isNaN(clockOff);
  sentSpMs = hooks.now();
  // the registered live acts (core/acts.js actsInto) go after every field
  // below; with none registered the message is exactly these fields
  const msg = JSON.stringify(actsInto({
    t: 'state', run: !!hooks.isRunning(), snap: wireSettings(),
    at: isNaN(clockOff) ? undefined : hooks.now() + clockOff, glide,
    wk: sentRepeating ? 1 : 0, tw: fillGlides(), ns: nextSlide(), sp: sentSp || undefined,
    // the next cue's scene needs, absent when no scene has one ahead
    na: nextScenes(),
    // Live Video's switch and size, beside the snapshot (core/camera.js)
    cv: camWire(),
    // the show remote's duck and screen gate, which no snapshot carries
    // (see "the show remote's live acts" below)
    dk: duckUsed ? duckWire : undefined,
    gt: S.screenGate < 1 ? Math.round(Math.max(0, +S.screenGate || 0) * 1000) / 1000 : undefined,
    // Mute followers (core/follow-mute.js): every follower silent, no volume shown
    fm: muteFollowersOn() ? 1 : undefined
  }));
  return msg.slice(0, -1);
}

// ---------- the slide video's place ----------
// A late joiner lands on the slide where the room is (core/slide-sync.js):
// every state carries the video's place and rate at its own `at`, and the
// relay keeps the last state for joiners. Extrapolated, that copy stays
// true for as long as the video keeps the same course, so whenever the
// course changes without a settings change to send a state (a new slide's
// video coming in, an end, a pause or play held live, a rate the element
// reaches), or the video is no longer where the last state says it should
// be by more than a landing's tolerance (a Restart, which saves nothing; a
// stall), the beacon's tick notices it here and sends one; a seek sends its
// own at once (broadcastSeek). Sending wakes a dozing session, as any send
// does.
let sentSp = null, sentSpClock = false, sentSpMs = 0;
function slideWatch() {
  if (!hooks.slideNow) return;
  let any = false;
  for (const s of sessions) if (s.active) { any = true; break; }
  if (!any) return;
  const now = slideSample(hooks.slideNow());
  if (!slideCourseSame(sentSp, now) || (now && !sentSpClock && !isNaN(clockOff))) { queueSend(); return; }
  if (now && Math.abs(slideOffset(slidePosition(sentSp, (hooks.now() - sentSpMs) / 1000), now.t, now.d, now.l)) > LAND_TOL_S) queueSend();
}

// The slide the show plays next (ns in the state message): the first step
// after the journey's current one whose slide differs from the one on now, so
// a follower can have it ready (js/show-media.js showMediaNext). Nothing
// outside a journey, past its last slide, or from a screen that is not
// presenting (core/presenting.js), which shows no slides at all.
function nextSlide() {
  const i = journeyPlayIdx(), n = journeyCount(), cur = S.slideFile;
  if (!(i >= 0) || !presenting(S)) return undefined;
  for (let k = i + 1; k < n; k++) {
    const st = journeyStepAt(k), f = st && st.overrides ? st.overrides.slideFile : undefined;
    if (typeof f === 'string' && f !== 'none' && f !== cur) return f;
  }
  return undefined;
}

// What the next cues need of each scene's files (na in the state message,
// core/media-plan.js sceneNeedsAhead): per scene that declares assets, the
// need of the first step after the journey's current one whose need differs
// from the one on now (the World: the place the next flight goes to), so a
// follower can fetch those files early (js/show-media.js
// showMediaSceneNext). undefined, and so no field at all, outside a journey
// or when no scene has anything ahead: the message is then byte for byte
// what it was before scenes declared files.
function nextScenes() {
  const i = journeyPlayIdx();
  if (!(i >= 0)) return undefined;
  return sceneNeedsAhead(activeScenes(), S, journeyStepAt, i, journeyCount());
}

// The show's drawing, told to meditatewiththesun.com: from the first drawing
// cue (17 on) until a journey cue (1 to 16), the room "live"'s state
// message names the drawing room as `dr`, and the MWTS page fades in a
// drawing layer that follows it (its site/event.js; this app's
// ?follow=<room>&draw, main.js drawOnly). The relay keeps the message, so a
// phone arriving mid-drawing gets the layer too. Only "live" carries it.
// platform/presentation-receiver.js moves it with the cues.
let drawShow = false;
export function broadcastDrawing(on) {
  on = !!on;
  if (on === drawShow) return;
  drawShow = on;
  console.log('[broadcast] the live room ' + (on ? 'asks meditatewiththesun.com for the drawing layer (room ' + (drawRoomName || 'none yet') + ')' : 'lets the drawing layer go'));
  if (available) queueSend();
}

// Whether the show is in its drawing (the controller's chips read it off
// the status report, so a journey cue dims the drawing cue it left).
export function broadcastDrawingOn() { return drawShow; }

function stateFor(s, body) {
  if (drawShow && drawRoomName && s.room === echoRoom()) body += ',"dr":' + JSON.stringify(drawRoomName);
  if (!s.event) return body + ',"ev":0}';
  if (!s.unlock || isNaN(clockOff)) return body + ',"ev":1}';
  return body + ',"ev":1,"un":' + Math.round(s.unlock - Date.now() + hooks.now() + clockOff) + '}';
}

// Every send this tab starts comes through here (store.onSave, and
// broadcastPoke for run/stop), so it is also where a dozing session wakes.
// A woken session is not live yet, so it does not arm the timer; it needs
// none, because its own open sends the whole current state (onStatus 'open'
// in openSession), and a watched room gets it again the moment the relay's
// count lands. A session already live alongside it is sent to as usual.
function queueSend() {
  wakeDozing();
  if (!sendTimer && liveCount()) sendTimer = setTimeout(sendNow, SEND_DELAY_MS);
}

// Nudges the broadcaster to send, for a change save() never sees (the
// run/stop toggle). A no-op unless a session is live.
export function broadcastPoke() { if (available) queueSend(); }

// ---------- the show remote's live acts ----------
// Two of the iPad's moves are live only and saved nowhere, so no snapshot
// carries them: the Duck (platform/presentation-receiver.js, a multiplier on
// the slides', the heartbeat's and the hum's gains) and the screen gate
// (S.screenGate, the room's picture's master brightness). Each rides the
// state message beside the snapshot instead, so the relay's kept copy hands
// a late joiner a duck that is down or a gate that is closed: dk, the
// duck's [multiplier, seconds of its latest move], from the first duck on;
// gt, the gate, only while it is below full (none reads as full). Their
// arrival on a follower: see the follow branch in initBroadcast.
let duckUsed = false;
const duckWire = [1, 0];
export function broadcastDuck(mul, sec) {
  duckWire[0] = Number.isFinite(mul) ? Math.max(0, Math.min(1, mul)) : 1;
  duckWire[1] = Number.isFinite(sec) && sec >= 0 ? sec : 0;
  duckUsed = true;
  if (available) queueSend();
}
// A follower's side: the duck it has taken (1 none), moved through
// hooks.duck (main.js: the same three setters the receiver calls) only when
// the room's multiplier differs, so the state's every other send leaves a
// duck already on its way alone. null (none sent, the broadcast over) is 1.
let followDuck = 1;
function takeDuck(dk) {
  // a muted room (fm, core/follow-mute.js) holds the duck at nothing: the
  // slides, the heartbeat and the hum go silent with the master
  const mul = (dk && Number.isFinite(dk[0]) ? Math.max(0, Math.min(1, dk[0])) : 1) * followGain();
  if (mul === followDuck) return;
  followDuck = mul;
  if (hooks.duck) hooks.duck(mul, dk && Number.isFinite(dk[1]) ? dk[1] : undefined);
}
// The room gone (ended, or the link given up): nothing of the iPad's live
// acts outlives it, so no viewer is left ducked, black or holding a slide.
function releaseLiveActs() {
  setFollowMuted(false);
  takeDuck(null);
  S.screenGate = 1;
  if (hooks.slideFollow) hooks.slideFollow('', true);
  // and every registered act (core/acts.js)
  actsRelease();
}

// ---------- dozing ----------
// The relay's room bills by the time it is awake, and every message wakes
// it, the slow clock probe included. Followers belong to the room, not to
// this tab: each holds its own socket there, so the broadcaster's socket
// closing is something no follower can see. A quiet broadcaster can
// therefore hang up without anyone noticing, and the room goes back to
// sleep. It keeps the last snapshot it stored, so a follower already
// watching stays on what it last received and one arriving late is handed
// that snapshot, which is still current because nothing has changed.
//
// Ten minutes without a state send, a piece of live sound (every piece
// core/live-audio.js sends counts) or a brush stroke hangs up every live
// session nobody is watching (sessionDozes below); one with watchers stays
// connected, however long the show rests on one slide. The session stays active (still on in the drawer, still saved
// as active); it is simply not connected, and its status reads 'doze'. No
// {t:'end'} goes out, since that would clear the room's snapshot, which is
// exactly what should survive. The next touch (any save, or run/stop)
// passes through queueSend (a brush stroke's start calls wakeDozing
// itself), which reconnects the dozing sessions, and the reconnect's own open sends
// the fresh state, all in under a second. Beacons, words and probes do not
// count as activity: they need a live socket, so they fall silent on their
// own while a session dozes, and the watcher count is unknown until the
// reconnect's count message refreshes it. The words themselves carry on
// regardless: every screen in the room deals them from the shared walk
// (core/words.js), which needs no socket at all once the clock has settled.
//
// The walk is seeded by a room name. This tab's own display walks its first
// active session's room, whatever that session's status: live, wait and doze
// all count, since dozing is exactly when the walk must keep going. Several
// active sessions cannot each have their walk on one screen, so the first
// one wins here (see words.js stepWords).
//
// The layers' slow swings (core/room-clock.js) take their phase off the
// same room clock whenever any session is active, dozing included. They
// need no seed, only the clock, so every active room's screens swing
// together, this one's among them.
let lastActivityMs = 0;
let dozeTimer = null;

// On a ?presentation page the room is its livestream's (broadcastGoLive sets
// liveRoomPref), wherever that session sits in the list and whatever else
// is on, so the room's words, swings and drawing are the ones its viewers
// and meditatewiththesun.com's phones are in. Elsewhere, or with that session
// switched off, the first session that is on, as always.
let liveRoomPref = '';
function syncWalkRoom() {
  if (followSock) return;   // a follower's room is set by its own messages
  let room = '';
  if (liveRoomPref) for (const s of sessions) if (s.active && s.room === liveRoomPref) { room = s.room; break; }
  if (!room) for (const s of sessions) if (s.active) { room = s.room; break; }
  setWordWalk(room);
  setRoomClockRoom(room !== '');
  // the brush's room is the same one, this screen its broadcaster
  syncDrawRoom(room, key);
}

// The broadcast room is also where everyone draws together (core/brush.js,
// the relay's touch hall under the same name, the Hall in
// broadcast-worker/): the broadcasting screen joins it with its broadcast
// key, so it moves the phases, deals the brushes and sets the room's
// Stream and Smoothing, and a follower joins it as a drawer the moment it
// follows. No address names it and nothing else asks for it: the room a
// screen broadcasts or follows is the room it draws in. hooks.drawRoom
// (main.js) opens and closes the link: { room, key }, or null for none.
let drawRoomWant = '', drawRoomName = '';
function syncDrawRoom(room, k) {
  // the show's drawing ends with the room: a broadcast switched off and on
  // again must not bring meditatewiththesun.com's layer back without a
  // drawing cue asking for it
  if (!room && drawShow) { drawShow = false; console.log('[broadcast] the room closed, the drawing layer with it'); }
  drawRoomName = room || '';
  const want = room ? room + '\n' + (k || '') : '';
  if (want === drawRoomWant) return;
  drawRoomWant = want;
  if (hooks && hooks.drawRoom) hooks.drawRoom(room ? { room, key: k || '' } : null);
}

// A room nobody is watching is sent nothing (see the beacons below), so a
// change made then never reaches its stored snapshot: the first watcher to
// arrive while this tab is connected is handed the fresh state by the count
// message, but one arriving after the room has dozed would read the stale
// copy, an Event set in an empty room among what it missed. So a session
// that skipped a change (stale) sends the state once, just before it hangs
// up: one message per doze, and the room sleeps on what is current.
// A session someone is watching never dozes: its beacons keep their strobe,
// breath and heartbeat on the room's, and a joiner is handed a state that is
// current. Only an open, connected session nobody watches hangs up. The
// count is the relay's own ({t:'count'} on every join and leave, and on
// this socket's every connect, openSession), so it cannot outlive a
// reconnect.
export function sessionDozes(s) {
  return !!s && s.status === 'live' && !!s.sock && !(s.watchers > 0);
}

function checkDoze() {
  // a send already armed is activity about to happen; let it land first
  if (sendTimer || Date.now() - lastActivityMs <= IDLE_DOZE_MS) return;
  let body = null, dozed = false;
  for (let i = 0; i <= sessions.length; i++) {
    const s = i < sessions.length ? sessions[i] : echo;
    if (!sessionDozes(s)) continue;
    if (s.stale) {
      if (body === null) body = stateBody(0);
      s.sock.send(stateFor(s, body));
      s.sent = body;
      s.stale = false;
    }
    s.sock.close();
    s.sock = null;
    s.status = 'doze';
    setLabel(s);
    dozed = true;
  }
  if (dozed) liveAudioCheck();
}

function wakeDozing() {
  for (const s of sessions) if (s.status === 'doze' && s.active) openSession(s);
  if (echo && echo.status === 'doze' && echo.active) openSession(echo);
}

// Ending a session that is dozing still owes the room its {t:'end'}, so a
// viewer opening the link later gets nothing rather than a stale scene. A
// socket is opened just to say it, and closed once it has (or once the relay
// proves unreachable, in which case there is no one to tell).
function endDozing(s) {
  const sock = bits.open(s.room, 'broadcast', key, {
    onMessage: noop,
    onStatus: st => {
      if (st === 'open') { sock.send('{"t":"end"}'); sock.close(); }
      else if (st === 'dead') sock.close();
    }
  });
}

// ---------- the shared clock and the phase beacons ----------
// Every screen in a room can agree on one clock: the room's own (the Durable
// Object answers a time probe with its Date.now()). A probe carries this
// tab's send time; halving the round trip places the room's answer on this
// tab's own timeline, and the sample with the shortest round trip is the
// truest, so it is the one kept. The kept round trip is inflated a little on
// every later probe, so a luckier sample eventually replaces it and a slow
// clock drift cannot hide behind one early fluke. The offset goes straight
// to the strobe (setStrobeClockOffset), where it means: shared ms = this
// tab's rAF ms + offset.
//
// While broadcasting and running, a beacon goes out every BEACON_MS with the
// strobe's phase, its frequency and the six variability phases, stamped with
// shared time; followers hand it to the strobe, which slews onto it
// (core/strobe.js's applySync). Followers never send beacons and the
// broadcaster never follows any: the broadcaster is the reference.
//
// Beacons and state go only to sessions someone is actually watching. An
// empty room then hears nothing but the slow probe and the socket ping, so
// the relay's Durable Object hibernates between messages instead of being
// held awake all night by a broadcast nobody is following. The first watcher
// arriving flips the count, and the count handler sends them the state at
// once; the next beacon tick follows within BEACON_MS.
const PROBE_BURST = 5, PROBE_BURST_GAP_MS = 300, PROBE_EVERY_MS = 10000;
const BEACON_MS = 2000;
// The follower's smallest window for an arriving state: enough to smooth a
// streamed message in without a click, short enough to track a drag closely.
const FOLLOW_MIN_GLIDE_S = 0.25;
const RTT_DECAY = 1.05;
let clockOff = NaN, clockRtt = Infinity;
let followSock = null;
let probeTimer = null, beaconTimer = null;

function probeTarget() {
  if (followSock) return followSock;
  for (const s of sessions) if (s.sock && s.status === 'live') return s.sock;
  return null;
}

function sendProbe() {
  const sock = probeTarget();
  if (!sock) return;
  clockRtt *= RTT_DECAY;
  sock.send('{"t":"time","c":' + hooks.now() + '}');
}

// A fresh connection fires a quick burst so the clock settles in a second
// or two; the slow standing probe then keeps it honest.
function probeBurst() {
  for (let i = 0; i < PROBE_BURST; i++) setTimeout(sendProbe, i * PROBE_BURST_GAP_MS);
}

function takeTime(c, s) {
  const r = hooks.now();
  const rtt = r - c;
  if (!(rtt >= 0) || rtt > 2000) return;
  if (rtt <= clockRtt) {
    const first = isNaN(clockOff);
    clockRtt = rtt;
    clockOff = s - (c + r) / 2;
    setStrobeClockOffset(clockOff);
    setWordWalkClock(clockOff);
    setRoomClockOffset(clockOff);
    setBreathClockOffset(clockOff);
    // an Event sent before the clock settled went out with no unlock moment
    // (stateFor); now there is one to give
    if (first && available && unlockPending()) queueSend();
  }
}

function unlockPending() {
  for (const s of sessions) if (s.active && s.event && s.unlock) return true;
  return false;
}

function sendBeacon() {
  // the slide's course, whether or not the strobe runs (see slideWatch)
  slideWatch();
  // A Journey step can start or end a one-shot sequence from the frame loop
  // without saving anything, which would leave followers walking (or not)
  // on a stale `wk` (see sendNow). The beacon's tick notices and sends.
  if (liveCount() && wordsRepeating() !== sentRepeating) queueSend();
  if (isNaN(clockOff) || !hooks.isRunning() || !liveCount()) return;
  const now = hooks.now();
  const br = breathBeacon(sunBreath, SIGNAL_ORIGIN + now);
  // where in the heartbeat's track this screen is hearing now, which the
  // followers' hearts steer onto (core/heart-sync.js); absent while it is off
  const hr = heartReport();
  const msg = JSON.stringify({
    t: 'phase', at: now + clockOff,
    p: S.phase, f: S.effFreq,
    dp: S.driftPhase, vp: S.varPhase, bp: S.brightVarPhase,
    rp: S.ringBrightPhase, sp: S.edgeSpeedVarPhase, zp: S.edgeSizeVarPhase,
    // the breath's phase and rate then; absent while it is not running steady
    bh: br ? br.ph : undefined, bf: br ? br.hz : undefined,
    hp: hr ? hr.pos : undefined, hd: hr ? hr.dur : undefined
  });
  for (const s of sessions) if (s.sock && s.status === 'live' && s.watchers) s.sock.send(msg);
}

// The show remote's tap on the playing cue (platform/presentation-receiver.js)
// moved this screen's slide video to a new place, f of its length. A live
// act, not a setting, so no state carries it: it rides the relay's phase
// path (relayed, never stored) as a message of its own, with the file it
// was for, so a follower on another slide leaves its own alone. Sent the
// moment it happens, to every session someone is watching.
export function broadcastSeek(f, file) {
  if (!Number.isFinite(f) || typeof file !== 'string' || !file) return;
  wakeDozing();
  if (!liveCount()) return;
  const msg = JSON.stringify({ t: 'phase', sk: { f, file } });
  for (const s of sessions) if (s.sock && s.status === 'live' && s.watchers) s.sock.send(msg);
  lastActivityMs = Date.now();
  // and a state, so the copy the relay keeps for joiners has the new place
  // (the phase message is relayed, never kept)
  queueSend();
}

function takeBeacon(msg) {
  if (!Number.isFinite(msg.at) || !Number.isFinite(msg.p) || !Number.isFinite(msg.f)) return;
  // kept even while the strobe is the viewer's, so a sync can steer by it at once
  lastBeacon = msg;
  // the breath has no "own" mode: it follows the room whenever a beacon has it
  if (Number.isFinite(msg.bh) && Number.isFinite(msg.bf)) setBreathSyncTarget(msg.at, msg.bh, msg.bf);
  else clearBreathSync();
  // the heartbeat is the room's too, whatever the viewer's strobe does; the
  // beacon's moment goes onto this screen's clock (shared ms = rAF ms + clockOff)
  if (!isNaN(clockOff) && Number.isFinite(msg.hp) && Number.isFinite(msg.hd)) takeHeartBeacon(msg.at - clockOff, msg.hp, msg.hd, hooks.now());
  else clearHeartBeacon();
  if (strobeOwn) return;
  const n = v => Number.isFinite(v) ? v : 0;
  setStrobeSyncTarget(msg.at, msg.p, msg.f,
                      n(msg.dp), n(msg.vp), n(msg.bp), n(msg.rp), n(msg.sp), n(msg.zp));
}

// ---------- the follower's own strobe ----------
// A follower's viewer may want the strobe their own way (slower, dimmer,
// off) while the rest of the room's scene keeps coming. The moment they move
// any strobe control here, the strobe comes loose from the broadcast: each
// arriving state lands with the strobe's controls held where the viewer put
// them (presets.js replayHolding, the journey's own hold), and the phase
// beacons stop steering it, so it keeps its own time as well as its own
// settings. The chrome's sync chip, shown only while this is so, hands it
// back: the last state received is replayed on the preset glide and the last
// beacon taken up, so the strobe glides and slews home rather than jumping,
// and the next beacon, never more than BEACON_MS away, keeps it there. None
// of this is a setting: never saved, never sent, loose only until the page
// reloads, the broadcast ends or the link gives up.
//
// "The strobe" is what the schema files under it: every control of the
// Strobe section (its switch, the master, frequency and waveform, depth and
// brightness with their variances, the field's opacity, shape and fade, the
// colour and its walk, and flash quantization), plus the two other surfaces
// on the same state, the Layers row's Field switch and the chrome's STROBE
// dial. Two quick chips write strobe state without going through any of
// those, so they count too: the colour chip always, and the visual layers
// chip when its cycle turns the field on or off.
//
// A local move is told from a replayed one at store.save(), which every one
// of these set()s ends in: onSave fires for this tab's own changes and never
// for another tab's (those are applied with save() held silent), and this
// module's own applies run inside followApplying. So each strobe set() is
// wrapped only to say "a strobe write is under way", and the one onSave
// listener decides. Both flags are plain counters, so a drag allocates
// nothing.
const STROBE_IDS = [];
let strobeOwn = false;
let strobeWriting = 0;
let followApplying = false;
let lastSnap = null, lastBeacon = null;

function watchStrobeWrites() {
  for (const c of CONTROLS) {
    if ((c.section === 'strobe' || c.id === 'lField' || c.id === 'strobeScale') && !c.uiOnly && c.get && c.set) {
      STROBE_IDS.push(c.id);
      const set = c.set;
      c.set = (s, v) => { strobeWriting++; try { set(s, v); } finally { strobeWriting--; } };
    }
  }
  const color = byId('colorQuick');
  if (color && color.act) {
    const act = color.act;
    color.act = s => { strobeWriting++; try { act(s); } finally { strobeWriting--; } };
  }
  const visual = byId('visualQuick');
  if (visual && visual.act) {
    const act = visual.act;
    visual.act = s => { const was = !!s.layers.field; act(s); if (!!s.layers.field !== was) takeStrobe(); };
  }
  // A glide the broadcast handed in (takeGlides) writes from the frame loop,
  // outside followApplying; its engine marks those writes (perform.js
  // glideWriting 2), and they are the broadcaster's, not the viewer's.
  onSave(() => { if (strobeWriting && perfGlideWriting() !== 2) takeStrobe(); });
}

function takeStrobe() {
  if (strobeOwn || followApplying) return;
  strobeOwn = true;
  // the last beacon would otherwise keep steering for seconds
  clearStrobeSync();
  // and a handed-in glide on a strobe control would keep moving it
  for (let i = 0; i < STROBE_IDS.length; i++) perfFollowDrop(STROBE_IDS[i]);
}

// An arriving state, or the last one again on a sync. Left without a window
// it takes the preset glide. hold, when given, is more ids to leave where
// they are, besides a strobe the viewer has taken.
function applyFollowed(snap, sec, hold) {
  // an audio touch before the state's commands (js/idle-ahead.js)
  idleTouch('a followed broadcast');
  followApplying = true;
  idleMute(followStill());
  try { replayHolding(snap, sec, hold || (strobeOwn ? STROBE_IDS : null)); } finally { followApplying = false; idleMute(false); }
}

// The glides a state message named (its `tw`, see sendNow), each set going
// in this tab's own performer engine (perform.js perfFollowGlide) over what
// is left of it once `spent` seconds are taken off (the network's delay, or
// the time since the message on a sync), right after the snapshot has
// landed. The snapshot has just put each such control where the
// broadcaster's glide had it, so the glide starts from there, and a later
// message naming it again simply restarts it from that message's position:
// every send re-states them, so a follower is never more than one message
// from the truth. A glide whose time ran out on the way lands at once.
// Audio controls take this path too: it is the same engine, writing the same
// per-frame steps the broadcaster's own sound hears. The snapshot's window
// (FOLLOW_MIN_GLIDE_S, or a recall's) only carries the audio to where the
// broadcaster's glide stood when the message left; from the next frame the
// glide's own writes lead, as they do on the broadcaster, rather than the
// sound trailing the picture in quarter-second stairs. Settings only, never
// the run flag, so an Event still holds a follower before its unlock.
// Anything malformed is passed over; the engine refuses a control that is
// not a slider or the colour, or is this machine's own.
const TW_MAX_S = 120, TW_MAX_N = 512;
let lastTw = null, lastTwBase = 0;
function takeGlides(list, spent) {
  const n = list.length < TW_MAX_N ? list.length : TW_MAX_N;
  followApplying = true;
  try {
    for (let i = 0; i < n; i++) {
      const g = list[i];
      if (!g || typeof g !== 'object' || typeof g.id !== 'string' || !Number.isFinite(g.rem)) continue;
      // a strobe the viewer has taken keeps their settings
      if (strobeOwn && STROBE_IDS.indexOf(g.id) >= 0) continue;
      const rem = g.rem < 0 ? 0 : g.rem > TW_MAX_S ? TW_MAX_S : g.rem;
      perfFollowGlide(g.id, g.to, rem - spent);
    }
  } finally { followApplying = false; }
}

function releaseStrobe() {
  strobeOwn = false;
  lastSnap = null;
  lastBeacon = null;
  lastTw = null;
}

// Read by the chrome every frame: true only on a follower whose viewer has
// taken the strobe.
export function followStrobeOwned() { return strobeOwn; }

// The sync chip: the strobe goes back under the broadcast.
// A glide in flight is left where it has got to rather than put back to where
// the last message had it, and then taken up again for what is left: the
// strobe's own come home from the viewer's settings on it, the rest carry on.
export function followStrobeSync() {
  if (!strobeOwn) return;
  strobeOwn = false;
  if (lastBeacon) takeBeacon(lastBeacon);
  if (!lastSnap) return;
  let gliding = null;
  if (lastTw) {
    gliding = [];
    for (let i = 0; i < lastTw.length && i < TW_MAX_N; i++) {
      const g = lastTw[i];
      if (g && typeof g.id === 'string') gliding.push(g.id);
    }
  }
  applyFollowed(lastSnap, undefined, gliding);
  if (lastTw) takeGlides(lastTw, (hooks.now() - lastTwBase) / 1000);
}

// ---------- The join ----------
// A stream link opens on a gate that asks for a tap (index.html, main.js).
// Until that tap nothing plays: the settings still land, so the scene is the
// stream's, but the run flag is only remembered, which keeps the strobe and
// the sound off, and the frame loop rests on the first scene that has landed
// (followStill), a still frame, without waking for the messages after it.
// The tap (followJoin) applies the remembered flag as the first message of a
// join would, and main.js fades the still frame out under the live stream.
// Never saved. The tap can come before the module that asks for the hold has
// run; joined remembers it, so a hold asked for afterwards never starts.
let joinHold = false, joined = false, joinSeen = false;

export function holdFollowJoin() { if (!joined) { joinHold = true; gateWords(true); } }
export function followHeld() { return joinHold; }
// The held follower has a scene to show: the loop may rest on it, and a
// later message must not wake the loop to redraw it.
export function followStill() { return joinHold && joinSeen; }

export function followJoin() {
  joined = true;
  if (!joinHold) return;
  joinHold = false;
  gateWords(false);
  if (followRun === 1 && hooks.setRunning) hooks.setRunning(true);
  idleWake('joining the stream');
}

// ---------- landing on the slide ----------
// A follower arriving mid-slide plays that video from its start, while the
// room is minutes in. So once, after the join tap, when its own copy of the
// room's slide knows its length, it is put where the room's is now: the last
// state's sample (lastSp) played on from that state's `at` to this screen's
// shared now (core/slide-sync.js slidePosition), through the same seek the
// show remote's tap uses (gpu/slides.js seekSlide, picture and sound
// together on its short crossfade). A seek reloads the voice, which plays
// on from where it was put only once it has loaded, so the first landing
// can come in that load's time behind: once it is playing, a second and
// last seek goes as far ahead as the first fell behind.
// After that a viewer is moved again only when the room's slide changes its
// course: a state whose sample is the same slide paused, played, at a new
// rate, or jumped (a seek, a Restart) from where the last one's course puts
// it (core/slide-sync.js slideChanged). The same landing runs once more,
// from the new sample, so the viewer pauses, resumes, restarts or seeks to
// where the laptop's slide is, not where the message found it. A state on
// the same course moves nothing, however far the viewer has drifted: no
// running correction. Beside every sample the follower's slide plays or is
// held as the room's is (hooks.slideFollow, gpu/slides.js followSlidePlay:
// rate 0 is held, unless the slide has simply played to its end), so a
// pause or hold the laptop keeps live, saved nowhere, holds here too; the
// rate itself is the snapshot's Speed, played through the same code.
// Nothing to land, and done at once, when the room shows no slide, or a
// broadcaster that sends no place; a new slide that plays starts with
// everyone's and is not moved.
// LAND_TOL_S: a seek crossfades over gpu/slides.js SEEK_XF (0.25 s), so no
// seek can place a picture closer than that; nearer than it, none is made.
const LAND_TOL_S = 0.25;
let lastSp = null, lastSpAt = NaN, spSeen = false;
let landStep = 0;   // 0 nothing to do, 1 waiting to land, 2 landed once and checking
const landOwn = { t: 0, d: 0, r: 0, f: '', l: false, ready: false };
// Called by main.js each frame on a follower tab; allocation-free, and a
// single test once landed.
export function followSlideLand() {
  if (!landStep || joinHold || !spSeen || !hooks || !hooks.slideInto) return;
  const sp = lastSp;
  if (!sp) { landStep = 0; return; }
  // the shared clock, to place `at` on this screen's time
  if (isNaN(clockOff) || isNaN(lastSpAt)) return;
  if (!hooks.slideInto(landOwn) || landOwn.f !== sp.f || !(landOwn.d > 0)) return;
  // a second look waits for the first seek's voice to be playing
  if (landStep === 2 && !landOwn.ready) return;
  const target = slidePosition(sp, (hooks.now() + clockOff - lastSpAt) / 1000);
  const off = slideOffset(target, landOwn.t, landOwn.d, sp.l);
  if (Math.abs(off) <= LAND_TOL_S) { landStep = 0; return; }
  let to = target;
  if (landStep === 2) {
    // as far ahead as the first landing fell behind, once; a paused room's
    // place needs no lead
    if (sp.r > 0) {
      const d = landOwn.d;
      to = target + off;
      to = sp.l ? ((to % d) + d) % d : Math.min(to, d);
    }
    landStep = 0;
  } else landStep = sp.r > 0 ? 2 : 0;
  hooks.seekSlideTo(Math.max(0, Math.min(1, to / landOwn.d)), sp.f);
}

// ---------- Open and Event ----------
// The run flag arrives on every state message, and a state message goes out
// on every settings change, so applying it each time undid a follower's own
// start on the broadcaster's next change: the scene began and snapped back.
// In Open (and in an Event once it unlocks) the flag is therefore applied on
// its edges only. followRun remembers the last one received, and a message
// whose flag matches it leaves the follower's own choice alone; a different
// flag means the broadcaster really did start or stop, and that lands. The
// first message after the page joins has nothing to compare with, so it
// lands outright and the joiner starts in the room's true state.
//
// While an Event holds, the hold guards a PAUSED stream against free play:
// with the broadcaster stopped, a follower's start is refused before it
// happens (main.js's toggleRun asks followMayStart), so nothing blips. With
// the stream running, a follower's tap is simply a rejoin and is always
// allowed: pausing a live stream and coming back in is watching, not free
// play. A stop is never refused, and it sticks: the broadcaster's unchanged
// run riding the next settings message must not start them again, so a start
// lands on its edge only, as in Open, and a stopped follower stays stopped
// until they tap back into the still running stream, the broadcaster really
// stops and starts again, or the event unlocks. A stop still lands on every
// message while the Event holds, since stopping is always safe.
// It holds while the message says ev 1 and either no unlock moment is set,
// or this side's shared now has not reached it. With the clock not yet
// settled there is no shared now to compare, so it holds until the clock
// settles or a message says Open. None of this is saved: it is rebuilt from
// the next message, and let go when the broadcast ends or the link gives up,
// so a viewer is never left locked out by a room that is no longer there.
let followEv = false, followUn = NaN;
let followRun = -1;   // the last run flag received: -1 none yet, else 0 or 1

function eventHolds() {
  if (!followEv) return false;
  if (isNaN(clockOff) || isNaN(followUn)) return true;
  return hooks.now() + clockOff < followUn;
}

function takeRun(run) {
  const r = run ? 1 : 0;
  // Before the join tap the flag is only remembered (see The join below).
  if (joinHold) { followRun = r; return; }
  if (hooks.setRunning && (followRun < 0 || r !== followRun || (!run && eventHolds()))) hooks.setRunning(run);
  followRun = r;
}

function releaseEvent() {
  followEv = false;
  followUn = NaN;
  followRun = -1;
}

// Asked by main.js before any start of this tab's own (a tap, Space, the
// transport). True everywhere but on a follower an Event is holding, where
// it flashes why instead; the string is built here, on the tap, never per
// frame.
export function followMayStart() {
  if (!followSock || !eventHolds()) return true;
  // A running stream can always be rejoined; the hold only refuses starting
  // a paused one before the unlock.
  if (followRun === 1) return true;
  if (isNaN(clockOff) || isNaN(followUn)) hooks.notify('The stream is paused');
  else hooks.notify('Free play unlocks in ' + clockText(Math.ceil((followUn - hooks.now() - clockOff) / 1000)));
  return false;
}

// Whole seconds as m:ss under an hour, h:mm:ss from an hour on.
function clockText(sec) {
  if (!(sec > 0)) sec = 0;
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
  const ss = (s < 10 ? ':0' : ':') + s;
  return h ? h + (m < 10 ? ':0' : ':') + m + ss : m + ss;
}

function setLabel(s) {
  s.label =s.status === 'live' ? s.watchers + ' watching' : s.status === 'doze' ? 'resting' : '';
  version++;
}

function openSession(s) {
  // opened on this page by a hand, the URL or the login: no longer held
  s.held = false;
  s.status = 'wait';
  s.watchers = 0;
  setLabel(s);
  s.sock = bits.open(s.room, 'broadcast', key, {
    onMessage: str => {
      let msg;
      try { msg = JSON.parse(str); } catch (e) { return; }
      if (!msg) return;
      // the session's label may change under a resting frame loop
      idleWake('broadcast');
      if (msg.t === 'count' && Number.isFinite(msg.n)) {
        const had = s.watchers;
        s.watchers = msg.n | 0;
        setLabel(s);
        // the first watcher finds a room gone quiet: hand them the state now
        if (!had && s.watchers && s.status === 'live') sendNow();
        // and the sound, if on air: the last watcher leaving stops it
        liveAudioCheck();
      } else if (msg.t === 'time' && Number.isFinite(msg.c) && Number.isFinite(msg.s)) {
        takeTime(msg.c, msg.s);
      }
    },
    onStatus: st => {
      idleWake('broadcast');
      if (st === 'open') {
        s.status = 'live';
        setLabel(s);
        // a fresh connection starts a fresh idle window (see dozing)
        lastActivityMs = Date.now();
        // the relay reports the room's counts right after the join; if
        // followers are already waiting, that count message sends them the
        // state. This send covers any other watched session, and this one
        // too once its count lands.
        sendNow();
        probeBurst();
      } else if (st === 'lost') {
        s.status = 'wait';
        setLabel(s);
      } else if (st === 'dead') {
        s.status = 'dead';
        s.active = false;
        s.sock = null;
        setLabel(s);
        hooks.notify('Broadcast "' + s.name + '" failed: relay unreachable or wrong key');
        persist();
      }
      // A lost socket's room loses its place in the live sound, so the
      // reconnect hands it a fresh header; an open one with watchers already
      // counted takes the sound up at once.
      liveAudioCheck();
    }
  });
}

function closeSession(s, end) {
  if (s.sock) {
    // tell the room it is over, so its stored snapshot clears and a viewer
    // opening the link later gets nothing rather than a stale scene
    if (end && s.status === 'live') s.sock.send('{"t":"end"}');
    s.sock.close();
    s.sock = null;
  } else if (end && s.status === 'doze') endDozing(s);
  s.status = 'off';
  s.watchers = 0;
  setLabel(s);
  liveAudioCheck();
}

// ---------- the drawer's view ----------

export function broadcastAvailable() { return available; }
export function broadcastVersion() { return version; }
export function broadcastCount() { return sessions.length; }
export function broadcastName(i) { const s = sessions[i]; return s ? s.name : ''; }
export function broadcastActive(i) { const s = sessions[i]; return !!s && s.active; }
// 'off' | 'wait' (connecting or reconnecting) | 'live' | 'doze' (active,
// hung up while idle) | 'dead' (gave up)
export function broadcastStatus(i) { const s = sessions[i]; return s ? s.status : 'off'; }
// '<n> watching' while live, 'resting' while dozing, else ''; cached so the
// drawer never builds it
export function broadcastWatchLabel(i) { const s = sessions[i]; return s ? s.label : ''; }
export function broadcastHasKey() { return !!key; }
export function broadcastKey() { return key; }
export function broadcastLinkTarget() { return linkTarget; }

export function broadcastSetLinkTarget(target) {
  const next = target === 'local' ? 'local' : 'live';
  if (next === linkTarget) return;
  linkTarget = next;
  persist();
}

export function broadcastSetKey(k) {
  const clean = String(k || '').trim();
  if (clean === key) return;
  key = clean;
  rekeyAll();
  persist();
}

// A new key reaches every connection. Each socket is opened with the key of
// its moment and keeps retrying with that same key, so a key changed after
// boot (the presentation's login, the drawer's Key row) left every session
// switched on before it, and the echo room, knocking with the old key for
// good: refused, and with the echo refused the phones on
// meditatewiththesun.com never heard a drawing cue. So every session that is
// on and holds a socket, the echo included, reconnects with the new key. A
// dozing one holds none and wakes with the new key on its own (openSession
// reads `key`).
function rekeyAll() {
  for (const s of sessions) if (s.active && s.sock) { closeSession(s, false); openSession(s); }
  if (echo && echo.active && echo.sock) { closeSession(echo, false); openSession(echo); }
}

// Adds a named session (inactive). Returns its index, or -1 for an empty name.
export function broadcastAdd(name) {
  ensureLoaded();
  const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  if (!clean) return -1;
  sessions.push(makeSession(clean, slugFor(clean), false));
  persist();
  return sessions.length - 1;
}

export function broadcastRemove(i) {
  const s = sessions[i];
  if (!s) return;
  if (asking === s) { asking = null; version++; }
  closeSession(s, true);
  sessions.splice(i, 1);
  persist();
  if (s.scene) persistScenes();
}

// The activate/deactivate switch. Activating without a key refuses, with the
// notice saying why, so the drawer needs no state of its own for it. A
// session with a left-off scene asks first (see below) and stays off until
// the question is answered.
export function broadcastToggle(i) {
  const s = sessions[i];
  if (!s) return;
  if (s.active) {
    s.active = false;
    keepScene(s);
    closeSession(s, true);
  } else {
    if (!key) { hooks.notify('Set the broadcast key first'); return; }
    if (s.scene) { askRecall(s); return; }
    s.active = true;
    openSession(s);
  }
  persist();
}

// ---------- where a stream was left ----------
// Ending a stream leaves its followers where they are: each keeps playing the
// last state it was sent, in memory (a follower page saves no scene). So
// when the broadcaster ends a session from its switch, the scene that room
// was last sent is kept with the session (the snapshot out of sent, the exact state message, without
// the run flag and timing that ride beside it), stamped with when. A reload, a lost link
// and a doze are not endings and keep nothing, and a session that sent its
// room nothing since the page loaded keeps whatever it already had, since
// that is still what its followers last saw. Only the latest is kept, and
// it stays through either answer below until the next ending replaces it,
// so a mis-tap is undone by switching the session off and on again.
//
// Turning such a session back on from the switch first asks whether to go
// back there. Recall lands that scene on this screen through the presets'
// own door (presets.js recallStreamScene) and only then opens the session,
// so its first state message carries it and a follower still sitting there
// sees nothing move. Start from here opens it as it stands. Putting the
// question away any other way (Escape, a press off the card) leaves the
// session off. The question itself is the chrome's (ui/screens/chrome.js),
// which reads it here. Sessions that come back up on their own at load, and
// the URL's seeded one, never ask.
let asking = null, askText = '';

function keepScene(s) {
  if (!s.sent) return;
  let msg = null;
  try { msg = JSON.parse(s.sent + '}'); } catch (e) { msg = null; }
  s.sent = null;
  if (!msg || !msg.snap || typeof msg.snap !== 'object') return;
  s.scene = { snap: msg.snap, at: Date.now() };
  persistScenes();
}

function askRecall(s) {
  asking = s;
  askText = 'Go back to where you left ' + s.name + ' (' + agoText(Date.now() - s.scene.at) +
            ') so viewers pick up where they were.';
  version++;
}

// How long ago, in the fewest words: '5 min ago', '2 h ago', '3 d ago'.
function agoText(ms) {
  const min = Math.floor(Math.max(0, ms) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return min + ' min ago';
  const h = Math.floor(min / 60);
  if (h < 24) return h + ' h ago';
  return Math.floor(h / 24) + ' d ago';
}

export function broadcastAsking() { return asking !== null; }
export function broadcastAskText() { return askText; }

// The answer: 1 Recall, 0 Start from here, anything else put away unanswered.
export function broadcastAnswer(choice) {
  const s = asking;
  if (!s) return;
  asking = null;
  version++;
  if (choice !== 1 && choice !== 0) return;
  if (s.active || sessions.indexOf(s) < 0) return;
  if (!key) { hooks.notify('Set the broadcast key first'); return; }
  if (choice === 1 && s.scene) recallStreamScene(s.scene.snap);
  s.active = true;
  openSession(s);
  persist();
}

// The presentation page's own broadcast (main.js, once its login has passed):
// the session for room, made if this browser has none (named "Livestream"
// for the show's room, else after its room), switched on with k as the
// broadcast key, never asking the left-off scene's question (as the URL's
// seed never does). A session already on under another key is reconnected
// with this one; one already on under this key is left as it is. Every other
// session is left exactly as it stands. False where no broadcast can start
// (a follower tab, or before initBroadcast).
export function broadcastGoLive(room, k) {
  if (!available || typeof room !== 'string' || !/^[\w-]{1,64}$/.test(room) || !k) return false;
  ensureLoaded();
  const keyChanged = k !== key;
  key = k;
  // every connection already open or retrying takes the new key, this
  // room's own session too if it was on (see rekeyAll)
  if (keyChanged) rekeyAll();
  let s = sessions.find(x => x.room === room);
  if (!s) { s = makeSession(room === LIVE_ROOM ? 'Livestream' : room, room, false); sessions.push(s); }
  if (asking === s) { asking = null; version++; }
  // its room is this page's room for the words, the swings and the drawing
  liveRoomPref = room;
  if (!s.active || !s.sock) {
    // a dozing session wakes on its own at the next touch, with the new key
    if (!(s.active && s.status === 'doze' && !keyChanged)) { s.active = true; openSession(s); }
  }
  persist();
  return true;
}

// The viewer's link for row i, built on the click that asks for it.
export function broadcastLink(i) {
  const s = sessions[i];
  return s ? bits.followUrl(s.room, linkTarget) : '';
}

// Copies row i's link and says so.
export function broadcastCopyLink(i) {
  const url = broadcastLink(i);
  if (!url) return;
  hooks.copy(url);
  hooks.notify('Link copied: ?follow=' + sessions[i].room);
}

// Row i's mode: true an Event, false Open.
export function broadcastEvent(i) { const s = sessions[i]; return !!s && s.event; }

// Every mode or unlock change goes through queueSend, as a settings change
// does, so a dozing session wakes and its reconnect carries the new state,
// and one already live sends it within SEND_DELAY_MS.
export function broadcastSetEvent(i, on) {
  const s = sessions[i];
  if (!s || s.event === !!on) return;
  s.event = !!on;
  persist();
  queueSend();
}

export function broadcastHasUnlock(i) { const s = sessions[i]; return !!s && s.unlock > 0; }

// Row i's unlock as the drawer shows it: 'Not set', 'in 12:40' counting
// down, or 'Unlocked' once passed. Read every frame, so the countdown is
// rebuilt only when its whole second moves, and kept on the session.
const UNLOCK_UNSET = 'Not set', UNLOCK_DONE = 'Unlocked';
export function broadcastUnlockLabel(i) {
  const s = sessions[i];
  if (!s || !s.unlock) return UNLOCK_UNSET;
  const left = s.unlock - Date.now();
  const sec = left > 0 ? Math.ceil(left / 1000) : 0;
  if (sec !== s.unSec || !s.unLabel) {
    s.unSec = sec;
    s.unLabel = sec > 0 ? 'in ' + clockText(sec) : UNLOCK_DONE;
  }
  return s.unLabel;
}

// The unlock row's typed entry, on its commit: a wall-clock time today
// ("21:30", "9:30pm"; one already past means tomorrow's), or a wait from now
// ("45m", "1h30m", "1.5h", a bare "45" read as minutes), or "none" to clear
// it. Anything else leaves the unlock as it was and says so.
export function broadcastSetUnlock(i, text) {
  const s = sessions[i];
  if (!s) return;
  const at = parseUnlock(text);
  if (isNaN(at)) { hooks.notify('Try a time like 21:30, or a wait like 45m or 1h30m'); return; }
  if (at === s.unlock) return;
  s.unlock = at;
  s.unLabel = '';
  persist();
  queueSend();
}

// Wall-clock ms, 0 for cleared, NaN for text it cannot read.
function parseUnlock(text) {
  const t = String(text || '').toLowerCase().replace(/\s+/g, '');
  if (t === 'none' || t === 'off' || t === 'clear') return 0;
  let m = /^(\d{1,2})(?::(\d{2}))?(am|pm)?$/.exec(t);
  if (m && (m[2] !== undefined || m[3])) {
    let h = +m[1];
    const min = m[2] !== undefined ? +m[2] : 0;
    if (m[3]) {
      if (h < 1 || h > 12) return NaN;
      h = h % 12 + (m[3] === 'pm' ? 12 : 0);
    }
    if (h > 23 || min > 59) return NaN;
    const d = new Date();
    d.setHours(h, min, 0, 0);
    // stepped by the calendar, not by 24 hours, so a clock change overnight
    // still lands on the time typed
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  m = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m?)?$/.exec(t);
  if (!m || (m[1] === undefined && m[2] === undefined)) return NaN;
  const ms = ((m[1] !== undefined ? +m[1] : 0) * 60 + (m[2] !== undefined ? +m[2] : 0)) * 60000;
  return Date.now() + Math.round(ms);
}

// ---------- boot ----------

// bits_ (from platform/broadcast-socket.js, handed in by main.js):
//   intent      what the URL asked for, or null
//   open        openBroadcastSocket
//   followUrl   makeFollowUrl
//   showUrls    makeShowUrls (the talk's addresses, showLinks)
//   pageUrl     makePageUrl (the sandbox pages, sandboxLinks)
// hooks_: notify(str) flashes the overlay notice; isRunning() and
// setRunning(on) are main.js's view of the transport; copy(str) is the
// platform clipboard, open(url) its new tab (platform/web.js openTab). The slide video's place: slideNow() its sample
// (gpu/slides.js slidesProgress, the broadcaster's), slideInto(out) the same
// into a kept object (a follower's, every frame while landing), and
// seekSlideTo(f, file) its seek. A follower's: slideFollow(file, play) its
// slide played or held as the room's (gpu/slides.js followSlidePlay),
// duck(mul, sec) the show remote's duck, and slideSpeedFloor(ms) the floor
// under its slide Speed's glide (gpu/slides.js setSlideSpeedGlideFloor).
export function initBroadcast(bits_, hooks_) {
  bits = bits_;
  hooks = hooks_ || {};
  hooks.notify = hooks.notify || noop;
  hooks.copy = hooks.copy || noop;
  hooks.seekSlide = hooks.seekSlide || noop;
  hooks.seekSlideTo = hooks.seekSlideTo || noop;
  const intent = bits.intent;

  // A follower tab is only a follower: no sessions, no drawer section. Its
  // strobe follows the beacons (takeBeacon) as well as its settings, so its
  // flashes land with the broadcaster's, not just at the same rate.
  if (intent && intent.follow) {
    const room = intent.follow;
    // A follower never grows an idle cushion (js/idle-ahead.js): every
    // arriving state takes idleTouch, so a cushion here was skipped and
    // re-rendered on every sync, a burst cycle that could starve the
    // engine into its concealment loop.
    setFollowerTab(() => true);
    // The faders that act on the sound outside a snapshot's glide (the
    // global filters' corners and resonance, the slide's Speed and so its
    // pitch) arrive here with each state, a send window apart, so each
    // glides over at least that window's third, as a duck's time constant
    // is its seconds' third: a sweep on the iPad comes out a curve here,
    // not a staircase. The levels already glide on the snapshot's window.
    setGlobalFilterGlideFloor(FOLLOW_MIN_GLIDE_S / 3);
    if (hooks.slideSpeedFloor) hooks.slideSpeedFloor(FOLLOW_MIN_GLIDE_S / 3 * 1000);
    watchStrobeWrites();
    initLiveAudio(bits.media, hooks.notify, null);
    followSock = bits.open(room, 'follow', '', {
      // a piece of the broadcaster's live sound (core/live-audio.js)
      onBinary: liveFollowChunk,
      onMessage: str => {
        let msg;
        try { msg = JSON.parse(str); } catch (e) { return; }
        if (!msg || typeof msg !== 'object') return;
        // A follower paused and at rest still takes the room's state, so a
        // resume shows the current truth; the loop wakes to draw it and
        // rests again once it is still (core/idle.js, main.js).
        if (!followStill()) idleWake('broadcast');
        if (msg.t === 'state' && msg.snap && typeof msg.snap === 'object') {
          // the show's next slide, made ready on this phone (js/show-media.js)
          if (typeof msg.ns === 'string') showMediaNext(msg.ns);
          // and the next cue's scene files (an old broadcaster sends none)
          if (msg.na && typeof msg.na === 'object') showMediaSceneNext(msg.na);
          // Deadline alignment (see sendNow): a message carrying a recall
          // says how long its glide was; this side runs what the network
          // left of it, so both screens land together. Without a fresh
          // recall the window is short, just enough to smooth the next
          // message of a stream in, rather than a whole preset glide of lag.
          let sec = FOLLOW_MIN_GLIDE_S;
          if (Number.isFinite(msg.glide) && msg.glide > 0) {
            const del = !isNaN(clockOff) && Number.isFinite(msg.at)
              ? Math.max(0, (hooks.now() + clockOff - msg.at) / 1000)
              : 0.3;
            sec = Math.max(FOLLOW_MIN_GLIDE_S, msg.glide - del);
          }
          // A strobe the viewer has taken stays theirs (applyFollowed holds
          // it); the rest lands as always. Kept for the sync chip.
          lastSnap = msg.snap;
          applyFollowed(msg.snap, sec);
          joinSeen = true;
          // the slide video's place at `at`, for landing a late join there
          // (followSlideLand); none from a broadcaster without a slide up,
          // or from before it was sent. A change of that slide's course
          // since the last state lands this viewer again (see landing on
          // the slide), and its play or hold is taken on here at once.
          const sp = slideSample(msg.sp), spAt = Number.isFinite(msg.at) ? msg.at : NaN;
          if (spSeen && slideChanged(lastSp, lastSpAt, sp, spAt, LAND_TOL_S)) landStep = 1;
          lastSp = sp;
          lastSpAt = spAt;
          spSeen = true;
          if (hooks.slideFollow) hooks.slideFollow(sp ? sp.f : '', !sp || sp.r > 0 || slideEnded(sp));
          // the iPad's duck and screen gate (see the show remote's live
          // acts): a duck moves when its multiplier does, over its own
          // seconds; the gate is the room's whenever it is below full
          // the broadcaster's Mute followers first, so the duck below is taken muted
          setFollowMuted(msg.fm === 1);
          takeDuck(Array.isArray(msg.dk) ? msg.dk : null);
          S.screenGate = Number.isFinite(msg.gt) ? Math.max(0, Math.min(1, msg.gt)) : 1;
          // Then the glides it names, over what the network left of each
          // (see takeGlides); kept, with when they were counted from, for
          // the sync chip. None named means none in flight.
          lastTw = Array.isArray(msg.tw) && msg.tw.length ? msg.tw : null;
          if (lastTw) {
            const spent = !isNaN(clockOff) && Number.isFinite(msg.at)
              ? Math.max(0, (hooks.now() + clockOff - msg.at) / 1000) : 0;
            lastTwBase = hooks.now() - spent * 1000;
            takeGlides(lastTw, spent);
          }
          // The mode first, so the run flag is judged by this message's own
          // (see Open and Event). A broadcaster from before the modes sends
          // no ev, and its followers are Open.
          followEv = msg.ev === 1;
          followUn = followEv && Number.isFinite(msg.un) ? msg.un : NaN;
          if (typeof msg.run === 'boolean') takeRun(msg.run);
          // the presenter's camera panel: shown, hidden and sized as theirs
          // is, in memory only (core/camera.js); none sent reads as off
          takeCamWire(msg.cv);
          // every registered live act (core/acts.js), none sent read as released
          actsTake(msg);
          // The shared walk runs here only while the broadcaster's own
          // scheduler is dealing (wk, see sendNow). A broadcaster from
          // before the walk sends no wk, and its followers keep showing only
          // its relayed words, as they always did.
          setWordWalk(msg.wk === 1 ? room : '');
          // The layers' swings follow the room clock whatever wk says: a
          // broadcaster's Journey keeps its own swings on the room clock,
          // so its followers' must stay there too.
          setRoomClockRoom(true);
        } else if (msg.t === 'phase') {
          takeBeacon(msg);
          // a seek of the broadcaster's slide video (broadcastSeek): this
          // screen's same video goes to the same share of its length
          if (msg.sk && Number.isFinite(msg.sk.f) && typeof msg.sk.file === 'string') hooks.seekSlide(msg.sk.f, msg.sk.file);
        } else if (msg.t === 'word') {
          // The broadcaster's exact word, with its seed and fade rolls, so
          // the same word dissolves the same way here. The first one hands
          // the word scheduler to the broadcast (words.js goes remote). A
          // word its shared walk dealt carries the step (k); once this side's
          // own walk runs it deals that very word at that very moment, so
          // the relayed copy is dropped rather than shown twice. Any other
          // word (a performer's phrase, a Journey's) is the broadcaster
          // choosing live, and wins over the walk while it shows.
          if (typeof msg.w === 'string') {
            const k = Number.isFinite(msg.k) ? msg.k : -1;
            if (k < 0 || !wordWalkRunning()) remoteWord(msg.w, msg.seed, msg.fi, msg.fo, k);
          }
        } else if (msg.t === 's') {
          // The broadcaster's brush stroke, the wire's own (touch/strokes.js):
          // drawn here through the very path this tab's own strokes take
          // (core/brush.js), from the stroke's own fields, so the figure is
          // the broadcaster's. One sender, so one carry.
          brushTake(msg, 'broadcast');
        } else if (msg.t === 'time' && Number.isFinite(msg.c) && Number.isFinite(msg.s)) {
          takeTime(msg.c, msg.s);
        } else if (msg.t === 'live') {
          // the live sound starting afresh (its header comes next) or stopping
          liveFollowNotice(msg.on === 1);
        } else if (msg.t === 'end') {
          liveFollowEnd();
          takeCamWire(null);
          releaseLiveActs();
          clearStrobeSync();
          clearBreathSync();
          clearHeartBeacon();
          releaseStrobe();
          releaseEvent();
          setWordsRemote(false);
          setWordWalk('');
          setRoomClockRoom(false);
          hooks.notify('The broadcast has ended');
        }
      },
      onStatus: st => {
        if (st === 'open') {
          hooks.notify('Following: ' + room);
          probeBurst();
          // The word scheduler is the broadcaster's from the first moment,
          // not from the first word: otherwise this side would deal its own
          // words into the gap before the broadcaster's first one arrives.
          setWordsRemote(true);
        }
        else if (st === 'lost') hooks.notify('Broadcast link lost, reconnecting…');
        else if (st === 'dead') { liveFollowEnd(); releaseLiveActs(); clearStrobeSync(); clearBreathSync(); clearHeartBeacon(); releaseStrobe(); releaseEvent(); setWordsRemote(false); setWordWalk(''); setRoomClockRoom(false); hooks.notify('Broadcast failed: could not reach the relay'); }
      }
    });
    probeTimer = setInterval(sendProbe, PROBE_EVERY_MS);
    // the follower draws in the room it follows, as one of the drawers
    syncDrawRoom(room, '');
    // and lands on the slide where the room is, once (followSlideLand)
    landStep = 1;
    return;
  }

  available = true;
  ensureLoaded();

  // The URL can seed the broadcaster: a key alone is stored, and the legacy
  // ?broadcast=<room>&key=<k> form becomes a session of that name, activated.
  if (intent) {
    if (intent.key) broadcastSetKey(intent.key);
    if (intent.seed && /^[\w-]{1,64}$/.test(intent.seed)) {
      let at = sessions.findIndex(s => s.room === intent.seed);
      if (at < 0) { sessions.push(makeSession(intent.seed, intent.seed, false)); persist(); at = sessions.length - 1; }
      // straight on, never asking: the URL already said what it wants
      if (sessions[at].active) { /* already up */ }
      else if (!key) hooks.notify('Set the broadcast key first');
      else { sessions[at].active = true; openSession(sessions[at]); persist(); }
    }
  }

  onSave(localSave);
  // A registered live act moving (core/acts.js changed) asks for its send,
  // as a settings change does.
  setActSend(queueSend);
  // Live Video's switch and size keep a record of their own and never save
  // the settings, so a change of either asks for its send here.
  onCamChange(queueSend);
  // Both glide engines report here (see `tw` at sendNow): a glide starting
  // asks for its message, an engine running dry for the landing send.
  setPerfGlideHooks(queueSend, glideLanded);
  setJourneyGlideHooks(queueSend, glideLanded);
  // The live sound's view of the sessions: it reads their sockets, statuses
  // and counts, its pieces are activity for the doze, and going on air wakes
  // a dozing session through queueSend like any other touch.
  initLiveAudio(bits.media, hooks.notify, {
    sessions: () => sessions,
    activity: () => { lastActivityMs = Date.now(); },
    wake: queueSend
  });
  probeTimer = setInterval(sendProbe, PROBE_EVERY_MS);
  beaconTimer = setInterval(sendBeacon, BEACON_MS);
  dozeTimer = setInterval(checkDoze, DOZE_CHECK_MS);

  // Each word this tab's scheduler picks goes out the moment it appears,
  // with its seed and fade rolls, so every follower shows the same word
  // arriving and leaving the same way. Words are occasional (seconds
  // apart), so the message is built on the spot. A word the shared walk
  // dealt says its step (k), so a follower already walking can tell it has
  // it; the rest go out untagged and win on every follower.
  onWordAppear(w => {
    if (!liveCount()) return;
    const msg = JSON.stringify({ t: 'word', w, seed: wordState.seed, fi: wordState.fadeInMul, fo: wordState.fadeOutMul,
                                 k: wordState.step >= 0 ? wordState.step : undefined });
    for (const s of sessions) if (s.sock && s.status === 'live' && s.watchers) s.sock.send(msg);
  });

  // The brush's strokes go out as they are drawn (core/brush.js), each
  // batch the wire's own stroke, to every session someone is watching, as
  // the words do. A stroke counts as activity, and its start wakes a
  // dozing session, so a broadcaster drawing for ten minutes without
  // touching a setting is not hung up mid-drawing.
  setBrushBroadcast({
    wanted: () => {
      for (const s of sessions) if (s.sock && s.status === 'live' && s.watchers) return true;
      return false;
    },
    send: msg => {
      const str = JSON.stringify(msg);
      for (const s of sessions) if (s.sock && s.status === 'live' && s.watchers) s.sock.send(str);
      lastActivityMs = Date.now();
    },
    touch: wakeDozing
  });

  // Sessions left active last time come back up on their own.
  for (const s of sessions) if (s.active) openSession(s);
  syncWalkRoom();
  syncEcho();
}
