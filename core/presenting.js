// Is this screen presenting? The one place that question is answered.
//
// A screen presents for either of two reasons: its address says so
// (?presentation, the talk's laptop) or its switch does (Settings >
// Presentation mode). Everything a talk adds to the app asks here, never
// the address or the switch by itself: the Slides layer and its drawer
// rows, the show's media fetched ahead, what the broadcast tells its
// viewers, the loop that plays on behind other windows.
//
// The rule the Slides layer lives by (showsSlides): a screen that is not
// presenting shows no slide and sounds none, whatever its saved settings, a
// preset or a Journey step ask for. Its viewers are sent none either
// (core/store.js wireSettings). A viewer's own screen (?follow=,
// ?livestream) never presents, and shows whatever its room sends.
//
// main.js reads the address once and says here what kind of page this is
// (setPage); nobody else reads the address for it. This file imports
// nothing, so any module may ask without touching the page's load order
// (as core/camera-size.js).

export const PAGE_APP = 'app';                     // the everyday page
export const PAGE_PRESENTATION = 'presentation';   // the talk's laptop
export const PAGE_FOLLOWER = 'follower';           // a viewer of somebody's room

let page = PAGE_APP;
export function setPage(kind) {
  page = kind === PAGE_PRESENTATION || kind === PAGE_FOLLOWER ? kind : PAGE_APP;
}

export const presentationPage = () => page === PAGE_PRESENTATION;
export const presenting = S => page === PAGE_PRESENTATION || S.presentationMode === true;
export const showsSlides = S => !!(S.layers && S.layers.slides) && (page === PAGE_FOLLOWER || presenting(S));
