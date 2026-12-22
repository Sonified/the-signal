// The presenter's control slots: a short list, labelled, drawn as a row of
// quiet outlines along the top of the presenter's own screen. Placeholders
// for now: nothing is wired to them. One entry here is one slot; the row
// spaces itself evenly (layout.js slotX), at most MAX_SLOTS wide.
//
// Viewers never see the row (hud.js draws it only on a presenting screen).
export const MAX_SLOTS = 5;

const ALL = [
  { id: 'slot1', label: 'SLOT 1' },
  { id: 'slot2', label: 'SLOT 2' },
  { id: 'slot3', label: 'SLOT 3' },
  { id: 'slot4', label: 'SLOT 4' },
  { id: 'slot5', label: 'SLOT 5' }
];

export const CONTROL_SLOTS = ALL.slice(0, MAX_SLOTS);
