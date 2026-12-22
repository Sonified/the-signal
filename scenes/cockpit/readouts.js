// The cockpit's readouts: one entry each, { id, edge, label, value(S, ctx) }.
// To add one, add a line to READOUTS; to remove one, delete its line.
//
//   edge    'top' | 'right' | 'bottom' | 'left': the edge whose middle it sits at
//   label   a short caps word, drawn small and faint
//   value   returns the text, or '' for nothing: a blank readout draws
//           nothing at all, label included
//
// value(S, ctx) runs every frame, so it must build its string only when
// what it shows has changed, and hand back the same string otherwise (each
// entry below keeps its last input beside its last string). ctx is
// { now(), aboard }: the room's clock in ms, and how many people are in
// the room (0 when there is none).
import { missionMinutes } from './layout.js';

// The destination: the World scene's place, when that scene is on the page
// and has said one. Read defensively: S.worldPlace may not exist.
let destIn = null, destOut = '';
const destination = S => {
  const p = S.worldPlace;
  if (p !== destIn) { destIn = p; destOut = typeof p === 'string' ? p.toUpperCase() : ''; }
  return destOut;
};

// The mission clock: whole minutes since the scene was switched on.
let clockIn = -2, clockOut = '';
const missionClock = (S, c) => {
  const m = missionMinutes(S.cockpitOnAt, c.now());
  if (m !== clockIn) { clockIn = m; clockOut = m < 0 ? '' : 'T+' + m + ' min'; }
  return clockOut;
};

// Who is aboard: the room's members, this screen included. Blank when
// there is no room.
let crewIn = -1, crewOut = '';
const crew = (S, c) => {
  const n = c.aboard;
  if (n !== crewIn) { crewIn = n; crewOut = n > 0 ? String(n) : ''; }
  return crewOut;
};

export const READOUTS = [
  { id: 'destination', edge: 'top',    label: 'DESTINATION', value: destination },
  { id: 'mission',     edge: 'right',  label: 'MISSION',     value: missionClock },
  { id: 'aboard',      edge: 'bottom', label: 'ABOARD',      value: crew },
  // spare: shows nothing yet
  { id: 'spare',       edge: 'left',   label: '',            value: () => '' }
];
