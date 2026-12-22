// The talk's own files, named once: the Journey that Presentation mode
// installs (core/presentation.js), the media manifest that lists every
// slide video with its size and hash, and the deck that holds the cues'
// labels (tools/deck.mjs writes the Journey from it). Imports nothing, so
// the app (core/presentation.js, js/show-media.js) and the downloads
// playground (playground/downloads.html) read the same names.
export const JOURNEY_URL = 'documents/tsc-2026-journey.json';
export const MANIFEST_URL = 'documents/tsc-2026-media-manifest.json';
export const DECK_URL = 'documents/talk-deck.json';
