// The Worries playground: the scene on, taking entries, through its own
// typing card (scenes/worries/entry.js, at the top: Worry or Hope, Send).
// With no relay link it is a room of one, this page the keeper, so what is
// sent shows here at once. Two buttons of the page's own at the bottom:
// Add samples (a few entries through the same path the card uses,
// entries.js submit) and Burn (the scene's own burn row, found by its label
// among the definition's rows).
import { playground } from './harness.js';
import { pageModel } from '../scenes/worries/entries.js';

const SAMPLES = [
  ['w', 'Not enough time'],
  ['h', 'Clear skies tonight'],
  ['w', 'What if it all goes wrong'],
  ['h', 'More time together'],
  ['w', 'The news every morning'],
  ['h', 'Learning something new'],
  ['w', 'Money at the end of the month'],
  ['h', 'A long walk by the sea']
];

const CSS = `
.pg-wbar { position: fixed; left: 16px; right: 264px; bottom: 22px; display: flex; justify-content: center; gap: 12px; z-index: 15; }
body.pg-bare .pg-wbar { right: 16px; }
.pg-wbtn { font: 500 15px/1.2 ui-sans-serif, -apple-system, system-ui, sans-serif; color: #dfe7ef; cursor: pointer;
  background: rgba(14, 18, 24, 0.78); border: 1px solid rgba(185, 198, 212, 0.28); border-radius: 10px; padding: 12px 22px; }
.pg-wbtn:hover { background: rgba(40, 52, 66, 0.85); }
.pg-burn { font-size: 20px; padding: 16px 44px; color: #fff3e0; border-color: rgba(255, 160, 80, 0.7); background: rgba(90, 36, 10, 0.8); }
.pg-burn:hover { background: rgba(130, 52, 14, 0.9); }
`;

const h = await playground({ name: 'worries', title: 'Worries', scenes: ['worries'] });
if (h) {
  const st = document.createElement('style');
  st.textContent = CSS;
  document.head.appendChild(st);
  const bar = document.createElement('div');
  bar.className = 'pg-wbar pg-chrome';
  const add = document.createElement('button');
  add.type = 'button'; add.className = 'pg-wbtn'; add.textContent = 'Add samples';
  add.title = 'A few worries and hopes, as if typed';
  add.addEventListener('click', () => {
    const model = pageModel();
    for (const [k, t] of SAMPLES) model.submit(h.S, k, t);
    h.panel.refresh();
  });
  bar.appendChild(add);
  const burnRow = h.rows('worries').find(r => r.kind === 'action' && /burn/i.test(r.label || ''));
  if (burnRow) {
    const burn = document.createElement('button');
    burn.type = 'button'; burn.className = 'pg-wbtn pg-burn'; burn.textContent = 'Burn';
    burn.title = burnRow.tip || burnRow.label;
    burn.addEventListener('click', () => { burnRow.set(h.S); h.panel.refresh(); });
    bar.appendChild(burn);
  }
  document.body.appendChild(bar);
}
