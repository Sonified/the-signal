import fs from 'node:fs';
const root = process.argv[2];
const ctl = fs.readFileSync(root + '/controller.html', 'utf8');
const rcv = fs.readFileSync(root + '/platform/presentation-receiver.js', 'utf8');
const jr = fs.readFileSync(root + '/core/journey.js', 'utf8');
const fadersBlock = ctl.slice(ctl.indexOf('const FADERS = ['), ctl.indexOf('const pending = new Map()'));
const faders = [...fadersBlock.matchAll(/\{ id: '(\w+)', key: '(\w+)', label: '([^']+)'/g)].map(m => ({ id: m[1], key: m[2], label: m[3] }));
const defsBlock = ctl.slice(ctl.indexOf('const SHOW_DEFAULTS = {'), ctl.indexOf("$('defaults').onclick"));
const defs = new Set([...defsBlock.matchAll(/(\w+):\s*-?\d/g)].map(m => m[1]));
const setOf = name => new Set([...rcv.slice(rcv.indexOf('const ' + name), rcv.indexOf(']);', rcv.indexOf('const ' + name))).matchAll(/'(\w+)'/g)].map(m => m[1]));
const CTL_IDS = setOf('CTL_IDS'), AUDIO_CTL = setOf('AUDIO_CTL');
const finale = new Set([...rcv.slice(rcv.indexOf('const FINALE = {'), rcv.indexOf('// where a fader at u')).matchAll(/^\s{2}(\w+): \[/gm)].map(m => m[1]));
const slBlock = rcv.slice(rcv.indexOf('sl: { rate:'), rcv.indexOf('function sendStatus'));
const slKeys = new Set([...slBlock.matchAll(/(?:[{,]\s*)(\w+):/g)].map(m => m[1]));
const live = new Set([...jr.slice(jr.indexOf('export const LIVE_AUDIO = ['), jr.indexOf('];', jr.indexOf('export const LIVE_AUDIO = ['))).matchAll(/'(\w+)'/g)].map(m => m[1]));
console.log('controller FADERS:', faders.length, '| SHOW_DEFAULTS:', defs.size, '| CTL_IDS:', CTL_IDS.size, '| AUDIO_CTL:', AUDIO_CTL.size, '| FINALE:', finale.size, '| status sl keys:', slKeys.size, '| LIVE_AUDIO:', live.size);
for (const f of faders) {
  const route = CTL_IDS.has(f.id) ? 'ctl' : finale.has(f.id) ? 'finale' : f.id === 'screenGate' ? 'gate(special)' : 'UNROUTED';
  const issues = [];
  if (route === 'UNROUTED') issues.push('receiver has no route');
  if (!slKeys.has(f.key)) issues.push('no status key ' + f.key);
  if (!defs.has(f.id)) issues.push('no SHOW_DEFAULTS');
  console.log(' ', f.label.padEnd(9), f.id.padEnd(15), f.key.padEnd(5), route.padEnd(14), AUDIO_CTL.has(f.id) ? 'audio' : '     ', live.has(f.id) ? 'liveAudio' : '         ', issues.join('; '));
}
console.log('AUDIO_CTL ids not in LIVE_AUDIO:', [...AUDIO_CTL].filter(x => !live.has(x) && !finale.has(x)));
console.log('CTL_IDS with no controller fader:', [...CTL_IDS].filter(x => !faders.some(f => f.id === x)));
