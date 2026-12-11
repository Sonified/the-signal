// The scene manifest: one import line per scene, nothing else. core/schema.js
// imports this ahead of its own body, so every definition has registered
// (core/scenes.js defineScene) before the schema, the store and the drawer
// read the list. How to add a scene: scenes/README.md.
//
// Each planned scene has its line here already, commented out. Whoever
// builds one uncomments its own line and touches no other, so scenes built
// side by side never edit the same line.

// First: which hidden scenes the address asks for (?scenes=example).
import '../platform/scene-address.js';

// The template: a soft ring breathing round the centre. Hidden, so only
// ?scenes=example loads it.
import './_example/def.js';

// import './cockpit/def.js';   // the cockpit HUD
// import './people/def.js';    // particle people
// import './toss/def.js';      // ball toss into the Sun
// import './worries/def.js';   // typed worries and the flame
// import './world/def.js';     // Earth and the solar system
