// Track editor palette strip (DOM): category tabs + a row of picture tiles. Picking a tile calls onPick(entry);
// picking it again (or select(null)) clears the choice.
import { PALETTE_TABS, paletteEntries, entryAvailable } from './paletteEntries.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class Palette {
  /** @param {HTMLElement} root  @param {{ onPick: (entry: any) => void }} opts */
  constructor(root, { onPick }) {
    this.root = root;
    this.onPick = onPick;
    this.entries = paletteEntries();
    this.tab = 'all';
    this.env = 'desert';
    this.selected = null;
    this.thumbs = new Map();
    root.innerHTML = `<div class="pal-tabs">${PALETTE_TABS.map(([id, name]) => `<button type="button" data-tab="${id}">${name}</button>`).join('')}</div><div class="pal-tiles"></div>`;
    root.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-tab]')?.dataset.tab;
      if (tab) { this.tab = tab; this.render(); return; }
      const key = e.target.closest('[data-key]')?.dataset.key;
      if (!key) return;
      const entry = this.entries.find((x) => x.key === key);
      if (!entryAvailable(entry, this.env).ok) return;
      this.select(this.selected === key ? null : key);
      this.onPick(this.selected ? entry : null);
    });
    const tiles = root.querySelector('.pal-tiles');
    tiles.addEventListener('wheel', (e) => { if (!e.deltaX) { tiles.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    this.render();
  }

  setEnv(env) {
    if (env === this.env) return;
    this.env = env;
    if (this.selected && !entryAvailable(this.entry(this.selected), env).ok) { this.selected = null; this.onPick(null); }
    this.render();
  }

  setThumbs(map) { this.thumbs = map; this.render(); }

  entry(key) { return this.entries.find((x) => x.key === key) || null; }

  select(key) { this.selected = key; this.render(); }

  render() {
    for (const b of this.root.querySelectorAll('[data-tab]')) b.classList.toggle('is-on', b.dataset.tab === this.tab);
    const list = this.entries.filter((e) => this.tab === 'all' || e.tab === this.tab);
    this.root.querySelector('.pal-tiles').innerHTML = list.map((e) => {
      const av = entryAvailable(e, this.env);
      const src = this.thumbs.get(e.key);
      const cls = ['pal-tile', e.key === this.selected ? 'is-on' : '', av.ok ? '' : 'is-off'].join(' ');
      return `<button type="button" class="${cls}" data-key="${esc(e.key)}" title="${esc(av.ok ? e.name : `${e.name}: ${av.reason}`)}">`
        + `${src ? `<img src="${src}" alt="">` : '<span class="pal-wait"></span>'}<span>${esc(e.name)}</span></button>`;
    }).join('');
  }
}
