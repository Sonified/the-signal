// The World scene's files, declared for the show's fetch ahead (the scene
// contract's `assets`, core/scenes.js; the order, core/media-plan.js). Pure:
// imports only places.js, safe at boot and in node.
//
// A step needs the place it flies to, while the scene is on: need(st) is
// that place's id. files(place, env) is what the scene's own parts load for
// it, in the order they want it:
//   1. the globe's picture at the width this machine uses (globe.js: the
//      machine's worldTexSize, or Auto: 2048 on a phone, 4096 otherwise);
//   2. the place's close-up levels, coarse to fine (detail.js): each
//      level's meta.json, then its color.jpg and height.png, which are
//      fetched only once the level's meta.json is there (`after`), as the
//      scene itself skips a level with none.
// Fetching ahead only warms the browser's cache: the scene still asks for
// every file itself, on demand, and works the same when nothing came early.
import { placeById } from './places.js';

// The globe's file per width: the same table as globe.js SIZES (a test,
// tools/media-plan.test.mjs, holds the two together).
export const GLOBE_FILES = Object.freeze({ '2048': 'globe/color-2048.jpg', '4096': 'globe/color-4096.jpg', '8192': 'globe/color.jpg' });

const asset = p => new URL('../../assets/world/' + p, import.meta.url).href;

// The globe's width on this machine (globe.js wantedSize).
export function globeWidth(env) {
  const v = env && env.S ? env.S.worldTexSize : undefined;
  if (v === '2048' || v === '4096' || v === '8192') return v;
  return env && env.phone ? '2048' : '4096';
}

export const worldAssets = Object.freeze({
  need: st => st && st.worldOn === true && typeof st.worldPlace === 'string' && placeById(st.worldPlace) ? st.worldPlace : undefined,
  files(id, env) {
    const place = placeById(id);
    if (!place) return [];
    const w = globeWidth(env);
    const out = [{ url: asset(GLOBE_FILES[w]), name: 'assets/world/' + GLOBE_FILES[w], why: 'the globe, ' + w + ' wide' }];
    if (place.detail && Array.isArray(place.levels)) {
      for (const lv of place.levels) {
        const base = place.detail + '/' + lv + '/';
        const meta = asset(base + 'meta.json');
        out.push({ url: meta, name: 'assets/world/' + base + 'meta.json', why: place.name + ', the ' + lv + ' level\'s box' });
        out.push({ url: asset(base + 'color.jpg'), name: 'assets/world/' + base + 'color.jpg', why: place.name + ', the ' + lv + ' level\'s picture', after: meta });
        out.push({ url: asset(base + 'height.png'), name: 'assets/world/' + base + 'height.png', why: place.name + ', the ' + lv + ' level\'s relief', after: meta });
      }
    }
    return out;
  }
});
