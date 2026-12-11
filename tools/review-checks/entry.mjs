// import ONE module first, with the boot-order test's browser stand-ins; report TDZ / load errors
import path from 'node:path'; import { pathToFileURL } from 'node:url';
const noop = () => {};
const any = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : any, apply: () => any, construct: () => any, set: () => true });
const ls = new Map();
const lsObj = { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: () => null, length: 0 };
try { Object.defineProperty(globalThis, 'localStorage', { value: lsObj, configurable: true, writable: true }); } catch (e) {}
globalThis.window ??= globalThis; globalThis.addEventListener ??= noop; globalThis.removeEventListener ??= noop; globalThis.dispatchEvent ??= () => true;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: noop });
globalThis.document ??= any; globalThis.requestAnimationFrame ??= noop;
globalThis.location ??= { search: '', hostname: 'localhost', href: 'http://localhost/' };
for (const k of ['AudioContext', 'Worker', 'BroadcastChannel', 'ResizeObserver', 'Image', 'Audio', 'OffscreenCanvas', 'MessageChannel', 'AudioWorkletNode', 'GainNode', 'OscillatorNode', 'MediaStream', 'IntersectionObserver', 'MutationObserver', 'PointerEvent', 'KeyboardEvent', 'CustomEvent', 'FontFace', 'screen', 'visualViewport']) globalThis[k] ??= any;
const realInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms) => { const t = realInterval(fn, ms); if (t && t.unref) t.unref(); return t; };
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms) => { const t = realTimeout(fn, ms); if (t && t.unref) t.unref(); return t; };
const [root, spec] = process.argv.slice(2);
try { await import(pathToFileURL(path.join(root, spec)).href); console.log('OK   ' + spec); }
catch (e) { console.log('FAIL ' + spec + ' :: ' + String(e && e.message).split('\n')[0].slice(0, 160)); }
process.exit(0);
