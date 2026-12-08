// In-race HUD (DOM + CSS + GSAP). Layout follows concepts/race3.png, base grid 1920x1080 scaled by --s.
import '@fontsource/rubik/500.css';
import '@fontsource/rubik/700.css';
import '@fontsource/rubik/900.css';
import '@fontsource/roboto-slab/700.css';
import '@fontsource/roboto-slab/900.css';
import './hud.css';
import { gsap } from 'gsap';
import { ICONS } from './icons.js';
import { Minimap } from './Minimap.js';
import { Speedometer } from './Speedometer.js';
import { Screens, el, fmtTime } from './Screens.js';

const MAX_NOTES = 4;
const AMMO_MAX = { mg: 300, rocket: 6, mine: 4, spikes: 4 };

function hpColor(h) {
  const G = [92, 208, 58], Y = [240, 196, 25], R = [255, 75, 58];
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const c = h >= 60 ? G : h >= 30 ? mix(Y, G, (h - 30) / 30) : mix(R, Y, h / 30);
  return `rgb(${c.join(',')})`;
}

export class HUD {
  constructor(rootEl, { trackPolyline, startPoint, startDir, racers = [] }) {
    this.root = el('div', 'hud', rootEl);
    this.race = el('div', 'hud-race is-hidden', this.root); // shown on race start

    // top-left: position / lap / health / ahead
    const tl = el('div', 'hud-g hud-tl', this.race);
    const st = el('div', 'hud-panel hud-status', tl,
      '<div class="hud-posrow"><span class="hud-pos">1</span><span class="hud-pos-total">/4</span>' +
      '<i class="hud-div"></i><span class="hud-lap">КРУГ 1/5</span></div>' +
      `<div class="hud-hp">${'<i></i>'.repeat(10)}</div>` +
      '<div class="hud-ahead"><i class="tri"></i><span></span></div>');
    this.posEl = st.querySelector('.hud-pos');
    this.totalEl = st.querySelector('.hud-pos-total');
    this.lapEl = st.querySelector('.hud-lap');
    this.hpEl = st.querySelector('.hud-hp');
    this.hpSegs = [...this.hpEl.children];
    this.aheadEl = st.querySelector('.hud-ahead');
    this.aheadTxt = this.aheadEl.querySelector('span');

    // weapons + nitro
    const bc = el('div', 'hud-g hud-bc', this.race);
    const wp = el('div', 'hud-weapons', bc);
    this.plates = {};
    for (const [id, key] of [['mg', 'J'], ['rocket', 'K'], ['mine', 'L'], ['spikes', ';']]) {
      const p = el('div', 'hud-panel hud-plate', wp,
        `<span class="ico">${ICONS[id]}</span><span class="cnt">0</span><span class="hud-key">${key}</span><span class="fill"><b></b></span>`);
      this.plates[id] = { el: p, cnt: p.querySelector('.cnt'), fill: p.querySelector('.fill b'), v: null };
    }
    const np = el('div', 'hud-panel hud-plate hud-plate-nitro', wp,
      `<span class="ico">${ICONS.nitro}</span><span class="hud-nitro"><b></b></span><span class="hud-key">SHIFT</span>`);
    this.nitroBar = np.querySelector('.hud-nitro b');

    // top-centre: timer + notifications
    const tc = el('div', 'hud-g hud-tc', this.race);
    const tm = el('div', 'hud-panel hud-timer', tc, '<div class="hud-time">0:00.00</div><div class="hud-laptimes"></div>');
    this.timeEl = tm.firstChild;
    this.lapTimesEl = tm.lastChild;
    this.notes = el('div', 'hud-notes', tc);

    // top-right: minimap
    const tr = el('div', 'hud-g hud-tr', this.race);
    this.minimap = new Minimap(el('div', 'hud-panel hud-map', tr), { trackPolyline, startPoint, startDir, racers });

    // bottom-left: standings
    const bl = el('div', 'hud-g hud-bl', this.race);
    this.standEl = el('div', 'hud-panel hud-stand', bl);
    this.rows = [];

    // bottom-right: speedometer
    const br = el('div', 'hud-g hud-br', this.race);
    this.speedo = new Speedometer(br);

    this.screens = new Screens(this.root);
    this.c = {};
    this._t = 0;
    this._onResize = () => this._resize();
    window.addEventListener('resize', this._onResize);
    this._resize();
    document.fonts?.ready.then(() => this.root.isConnected && this._resize());
  }

  _resize() {
    const s = Math.min(1.2, Math.max(0.6, Math.min(window.innerWidth / 1920, window.innerHeight / 1080)));
    this.root.style.setProperty('--s', s);
    this.minimap.resize(s);
    this.speedo.resize(s);
  }

  update(s) {
    const now = performance.now();
    const dt = this._t ? Math.min(0.1, (now - this._t) / 1000) : 1 / 60;
    this._t = now;
    const c = this.c;

    if (s.position !== c.position) this.posEl.textContent = c.position = s.position;
    if (s.total !== c.total) this.totalEl.textContent = `/${(c.total = s.total)}`;
    const lap = `КРУГ ${Math.min(s.lap, s.laps)}/${s.laps}`;
    if (lap !== c.lap) this.lapEl.textContent = c.lap = lap;

    const hp = Math.max(0, Math.min(100, Math.round(s.health ?? 100)));
    if (hp !== c.hp) {
      const lit = Math.ceil(hp / 10);
      this.hpSegs.forEach((seg, i) => seg.classList.toggle('on', i < lit));
      this.hpEl.style.setProperty('--hp', hpColor(hp));
      if (c.hp != null && hp < c.hp) gsap.fromTo(this.hpEl, { filter: 'brightness(2.4)' }, { filter: 'brightness(1)', duration: 0.35, overwrite: true });
      c.hp = hp;
    }

    if (s.ammo) for (const id in this.plates) this._ammo(id, s.ammo[id] ?? 0);

    const n = Math.round(Math.max(0, Math.min(1, s.nitro ?? 0)) * 200) / 2;
    if (n !== c.nitro) this.nitroBar.style.width = `${(c.nitro = n)}%`;

    this.speedo.update(s.speedKmh, dt);

    const t = fmtTime(s.raceTime);
    if (t !== c.time) this.timeEl.textContent = c.time = t;
    const lt = `круг ${fmtTime(s.lapTime)} · лучший ${s.bestLap == null ? '–' : fmtTime(s.bestLap)}`;
    if (lt !== c.lt) this.lapTimesEl.textContent = c.lt = lt;

    const ah = s.ahead ? `${s.ahead.name} ${Math.round(s.ahead.dist)} м` : '';
    const up = s.position === 1;
    if (ah !== c.ah || up !== c.up) {
      c.ah = ah;
      c.up = up;
      this.aheadTxt.textContent = ah;
      this.aheadEl.style.display = ah ? '' : 'none';
      this.aheadEl.classList.toggle('is-up', up);
    }

    if (s.cars) this.minimap.draw(s.cars);
    if (s.standings) this._standings(s.standings);
  }

  _ammo(id, v) {
    const p = this.plates[id];
    if (v === p.v) return;
    if (p.v != null && v > p.v) {
      gsap.fromTo(p.cnt, { scale: 1.45, color: '#ffd23f' }, { scale: 1, color: '#ffffff', duration: 0.45, ease: 'back.out(3)', clearProps: 'color', overwrite: true });
    }
    p.v = v;
    p.cnt.textContent = v;
    p.el.classList.toggle('is-empty', v <= 0);
    p.fill.style.width = `${Math.min(100, (v / AMMO_MAX[id]) * 100)}%`;
  }

  _standings(list) {
    list.forEach((r, i) => {
      let row = this.rows[i];
      if (!row) {
        const e = el('div', 'hud-row', this.standEl,
          '<span class="pl"></span><i class="sw"></i><span class="nm"><span></span><b class="wr">✖</b></span><span class="gap"></span>');
        row = this.rows[i] = { el: e, pl: e.children[0], sw: e.children[1], nm: e.children[2].firstChild, wr: e.children[2].lastChild, gap: e.children[3], key: '' };
      }
      const gm = Math.round(Math.abs(r.gap || 0));
      const gap = i === 0 ? '' : gm ? `−${gm} м` : '0 м';
      const key = `${r.name}|${r.color}|${r.isPlayer ? 1 : 0}|${r.wrecked ? 1 : 0}|${gap}`;
      if (key === row.key) return;
      row.key = key;
      row.el.style.display = '';
      row.el.classList.toggle('is-me', !!r.isPlayer);
      row.pl.textContent = i + 1;
      row.sw.style.background = r.color;
      row.nm.textContent = r.name;
      row.wr.style.display = r.wrecked ? '' : 'none';
      row.gap.textContent = gap;
    });
    for (let i = list.length; i < this.rows.length; i++) {
      if (this.rows[i].key) { this.rows[i].el.style.display = 'none'; this.rows[i].key = ''; }
    }
  }

  // ---- notifications ----------------------------------------------------------------------------
  notify(html, kind = 'info') {
    const pills = [...this.notes.children].filter((p) => !p.isWarning && !p.leaving);
    const total = pills.length + (this.warnPill ? 1 : 0);
    if (total >= MAX_NOTES && pills.length) this._dropNote(pills[0], true);
    const p = el('div', `hud-panel hud-pill is-${kind}`, null, `<span>${html}</span>`); // one flex item: no gap between words
    this.notes.insertBefore(p, this.warnPill || null);
    gsap.fromTo(p, { y: -14, opacity: 0, scale: 0.9 }, { y: 0, opacity: 1, scale: 1, duration: 0.3, ease: 'back.out(2)' });
    p.timer = gsap.delayedCall(3, () => this._dropNote(p));
  }

  _dropNote(p, fast = false) {
    if (p.leaving) return;
    p.leaving = true;
    p.timer?.kill();
    gsap.killTweensOf(p);
    gsap.timeline({ onComplete: () => p.remove() })
      .to(p, { opacity: 0, x: 24, duration: fast ? 0.15 : 0.3, ease: 'power2.in' })
      .to(p, { height: 0, marginTop: -11, paddingTop: 0, paddingBottom: 0, duration: 0.15 });
  }

  setRocketWarning(on) {
    if (on && !this.warnPill) {
      const p = this.warnPill = el('div', 'hud-panel hud-pill is-danger is-warning', this.notes,
        `<span class="wico">${ICONS.warning}</span>Ракета на хвосте!`);
      p.isWarning = true;
      const pills = [...this.notes.children].filter((x) => !x.isWarning && !x.leaving);
      if (pills.length >= MAX_NOTES) this._dropNote(pills[0], true);
      gsap.fromTo(p, { y: -14, opacity: 0, scale: 0.9 }, { y: 0, opacity: 1, scale: 1, duration: 0.3, ease: 'back.out(2)' });
      gsap.to(p, { scale: 1.07, duration: 0.32, delay: 0.3, repeat: -1, yoyo: true, ease: 'sine.inOut' });
    } else if (!on && this.warnPill) {
      const p = this.warnPill;
      this.warnPill = null;
      this._dropNote(p);
    }
  }

  // ---- banners / screens --------------------------------------------------------------------------
  setWrongWay(on) { this.screens.setWrongWay(on); }
  showWrecked(on) { this.screens.showWrecked(on); }
  countdown(onDone) { this.screens.countdown(onDone); }
  banner(title, sub = '', ms = 1800) { this.screens.banner(title, sub, ms); }
  showMenu(racers, onStart, tracks, currentId, onPickTrack) { this.screens.showMenu(racers, onStart, tracks, currentId, onPickTrack); }
  hideMenu() { this.screens.hideMenu(); }
  showPause(onResume, onRestart) { this.screens.showPause(onResume, onRestart); }
  hidePause() { this.screens.hidePause(); }
  showResults(rows, onRestart) { this.screens.showResults(rows, onRestart); }
  hideResults() { this.screens.hideResults(); }
  setVisible(on) { this.race.classList.toggle('is-hidden', !on); }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.screens.dispose();
    gsap.killTweensOf(this.root.querySelectorAll('*'));
    this.root.remove();
  }
}
