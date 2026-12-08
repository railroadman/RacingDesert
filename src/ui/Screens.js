// Centre banners (countdown, wrecked, wrong way, messages) and full screens (menu, pause, results).
import { gsap } from 'gsap';

export function el(tag, cls, parent, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  if (parent) parent.appendChild(e);
  return e;
}

export function fmtTime(t) {
  if (t == null || !isFinite(t)) return '–';
  const cs = Math.max(0, Math.floor(t * 100));
  const m = Math.floor(cs / 6000), s = Math.floor(cs / 100) % 60, c = cs % 100;
  return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
const TAGS = { aggressive: 'Таранит', cautious: 'Держит линию', fast: 'Уходит в отрыв' };
/** "1 круг", "3 круга", "5 кругов". */
const lapsText = (n) => {
  const m10 = n % 10, m100 = n % 100;
  const w = m10 === 1 && m100 !== 11 ? 'круг' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'круга' : 'кругов';
  return `${n} ${w}`;
};
const CONTROLS = [
  [['W', '↑'], 'газ'], [['S', '↓'], 'тормоз / назад'], [['A', 'D', '←', '→'], 'руль'], [['Space'], 'ручник'],
  [['Shift'], 'нитро'], [['J'], 'пулемёт'], [['K'], 'ракета'], [['L'], 'мина'], [[';'], 'шипы'],
  [['R'], 'вернуться на трассу'], [['Esc'], 'пауза'],
];
const keys = (ks) => ks.map((k) => `<span class="hud-key">${k}</span>`).join('');

export class Screens {
  constructor(root) {
    this.root = root;
    this.center = el('div', 'hud-center', root);
    this.msg = this._banner('', '');
    this.wrecked = this._banner('РАЗБИТ', 'возвращение на трассу...');
    this.wrong = this._banner('НЕ ТУДА!', '', 'is-wrong');
    this.count = this._banner('', '', 'is-count');
    this.menu = el('div', 'hud-screen hud-menu', root);
    this.pause = el('div', 'hud-screen hud-pause', root);
    this.results = el('div', 'hud-screen hud-results', root);
    this._keys = new Map();
  }

  _banner(title, sub, cls = '') {
    const b = el('div', `hud-banner ${cls}`, this.center,
      `<div class="t">${title}</div><div class="sub">${sub}</div>`);
    b.t = b.firstChild;
    b.sub = b.lastChild;
    return b;
  }

  _show(b) {
    gsap.killTweensOf([b, b.t, b.sub]);
    b.style.display = 'block';
    gsap.set(b, { opacity: 1 });
    gsap.fromTo(b.t, { scale: 1.9, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.45, ease: 'back.out(2.2)' });
    if (b.sub.textContent) gsap.fromTo(b.sub, { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, delay: 0.12, ease: 'power2.out' });
  }

  _hide(b) {
    if (b.style.display !== 'block') return;
    gsap.killTweensOf([b, b.t, b.sub]);
    gsap.to(b, { opacity: 0, duration: 0.25, onComplete: () => { b.style.display = 'none'; } });
  }

  showWrecked(on) {
    if (on === this._wreckedOn) return;
    this._wreckedOn = on;
    if (!on) return this._hide(this.wrecked);
    this._show(this.wrecked);
    gsap.to(this.wrecked.sub, { opacity: 0.8, duration: 0.7, delay: 0.6, repeat: -1, yoyo: true, ease: 'sine.inOut' });
  }

  setWrongWay(on) {
    if (on === this._wrongOn) return;
    this._wrongOn = on;
    if (!on) return this._hide(this.wrong);
    this._show(this.wrong);
    gsap.to(this.wrong.t, { opacity: 0.45, duration: 0.4, delay: 0.5, repeat: -1, yoyo: true, ease: 'sine.inOut' });
  }

  banner(title, sub = '', ms = 1800) {
    const b = this.msg;
    b.t.textContent = title;
    b.sub.textContent = sub;
    this._show(b);
    this._msgCall?.kill();
    this._msgCall = gsap.delayedCall(ms / 1000, () => this._hide(b));
  }

  countdown(onDone) {
    this._cd?.kill();
    const b = this.count, t = b.t;
    b.style.display = 'block';
    gsap.set(b, { opacity: 1 });
    const tl = gsap.timeline();
    ['3', '2', '1'].forEach((n, i) => {
      tl.call(() => { t.textContent = n; t.classList.remove('go'); }, null, i)
        .fromTo(t, { scale: 2.4, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.35, ease: 'back.out(2.5)', immediateRender: false }, i)
        .to(t, { scale: 0.7, opacity: 0, duration: 0.22, ease: 'power2.in' }, i + 0.74);
    });
    tl.call(() => { t.textContent = 'ВПЕРЁД!'; t.classList.add('go'); onDone && onDone(); }, null, 3)
      .fromTo(t, { scale: 2.6, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.4, ease: 'back.out(2.5)', immediateRender: false }, 3)
      .to(t, { scale: 1.3, opacity: 0, duration: 0.4, ease: 'power2.in' }, 3.8)
      .call(() => { b.style.display = 'none'; });
    gsap.set(t, { opacity: 0 });
    this._cd = tl;
  }

  // ---- full screens -------------------------------------------------------------------------
  _open(scr, html, onEnter) {
    scr.innerHTML = html;
    gsap.killTweensOf(scr);
    scr.classList.add('is-open');
    const card = scr.querySelector('.hud-card');
    if (this.instant) { // next screen appears without the intro (track switch: the menu just stays)
      this.instant = false;
      gsap.set(scr, { opacity: 1 });
    } else {
      gsap.fromTo(scr, { opacity: 0 }, { opacity: 1, duration: 0.3 });
      if (card) gsap.fromTo(card, { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.45, ease: 'power3.out' });
    }
    this._unbind(scr);
    if (onEnter) {
      const h = (e) => {
        if (e.repeat || (e.code !== 'Enter' && e.code !== 'NumpadEnter')) return;
        e.preventDefault();
        onEnter();
      };
      window.addEventListener('keydown', h);
      this._keys.set(scr, h);
    }
  }

  _close(scr) {
    this._unbind(scr);
    if (!scr.classList.contains('is-open')) return;
    gsap.killTweensOf(scr);
    gsap.to(scr, { opacity: 0, duration: 0.25, onComplete: () => { scr.classList.remove('is-open'); scr.innerHTML = ''; } });
  }

  _unbind(scr) {
    const h = this._keys.get(scr);
    if (h) { window.removeEventListener('keydown', h); this._keys.delete(scr); }
  }

  // Calls cb once, then closes the screen.
  _once(scr, cb) {
    let done = false;
    return () => { if (done) return; done = true; this._close(scr); cb && cb(); };
  }

  /**
   * @param {{ id: string, name: string, subtitle: string[], laps: number }[]} [tracks] track cards
   * @param {string} [currentId] highlighted (loaded) track
   * @param {(id: string) => void} [onPickTrack] called when another track's card is clicked
   */
  showMenu(racers, onStart, tracks = [], currentId, onPickTrack) {
    const cur = tracks.find((t) => t.id === currentId);
    const trackline = cur
      ? [...cur.subtitle.map(esc), lapsText(cur.laps)].join(' <i>·</i> ')
      : 'Рыжий каньон <i>·</i> Нефтезавод <i>·</i> 3 круга';
    const cards = tracks.length > 1 ? `<div class="hud-tracks">${tracks.map((t) => `
      <button type="button" class="hud-track${t.id === currentId ? ' is-on' : ''}" data-track="${esc(t.id)}">
        <span class="nm">${esc(t.name)}</span><span class="sub">${t.subtitle.map(esc).join(' · ')}</span>
      </button>`).join('')}</div>` : '';
    const opps = racers.filter((r) => r.personality).map((r) => `
      <div class="hud-opp" style="--c:${r.color}">
        <i class="sw"></i>
        <div><div class="nm">${esc(r.name)}</div><span class="tag tag-${r.personality}">${TAGS[r.personality] || ''}</span></div>
      </div>`).join('');
    const ctrls = CONTROLS.map(([k, a]) => `<div class="hud-ctrl"><span class="ks">${keys(k)}</span><span>${a}</span></div>`).join('');
    const start = this._once(this.menu, onStart);
    this._open(this.menu, `
      <div class="hud-sc"><div class="hud-card hud-panel hud-menu-card">
        <h1 class="hud-h1">Заезд на выживание</h1>
        <div class="hud-trackline">${trackline}</div>
        ${cards}
        <div class="hud-menu-cols">
          <section><h3>Соперники</h3><div class="hud-opps">${opps}</div></section>
          <section><h3>Управление</h3><div class="hud-ctrls">${ctrls}</div></section>
        </div>
        <div class="hud-foot"><button class="hud-btn" type="button">СТАРТ</button>
          <div class="hud-hint"><span class="hud-key">Enter</span> — начать заезд</div></div>
      </div></div>`, start);
    this.menu.querySelector('.hud-btn').addEventListener('click', start);
    for (const el of this.menu.querySelectorAll('.hud-track')) {
      if (el.dataset.track !== currentId) el.addEventListener('click', () => onPickTrack?.(el.dataset.track));
    }
  }

  hideMenu() { this._close(this.menu); }

  showPause(onResume, onRestart) {
    const resume = this._once(this.pause, onResume);
    const restart = this._once(this.pause, onRestart);
    this._open(this.pause, `
      <div class="hud-sc"><div class="hud-card hud-panel hud-pause-card">
        <h1 class="hud-h1">ПАУЗА</h1>
        <button class="hud-btn" type="button" data-a="resume">Продолжить</button>
        <button class="hud-btn hud-btn-2" type="button" data-a="restart">Заново</button>
        <div class="hud-hint"><span class="hud-key">Esc</span> / <span class="hud-key">Enter</span> — продолжить</div>
      </div></div>`, resume);
    this.pause.querySelector('[data-a=resume]').addEventListener('click', resume);
    this.pause.querySelector('[data-a=restart]').addEventListener('click', restart);
  }

  hidePause() { this._close(this.pause); }

  showResults(rows, onRestart) {
    const body = rows.map((r) => `
      <tr class="${r.isPlayer ? 'me' : ''}">
        <td class="pl p${r.place}">${r.place}</td>
        <td class="nm"><i class="sw" style="background:${r.color}"></i>${esc(r.name)}</td>
        <td>${r.time == null ? '—' : fmtTime(r.time)}</td>
        <td>${r.bestLap == null ? '—' : fmtTime(r.bestLap)}</td>
        <td>${r.kills ?? 0}</td>
        <td class="money">${r.money ?? 0} $</td>
      </tr>`).join('');
    const restart = this._once(this.results, onRestart);
    this._open(this.results, `
      <div class="hud-sc"><div class="hud-card hud-panel hud-results-card">
        <h1 class="hud-h1">Итоги заезда</h1>
        <div class="hud-trackline">Рыжий каньон <i>·</i> Нефтезавод <i>·</i> 3 круга</div>
        <table class="hud-table"><thead><tr><th>Место</th><th>Гонщик</th><th>Время</th><th>Лучший круг</th><th>Уничтожил</th><th>$</th></tr></thead>
        <tbody>${body}</tbody></table>
        <div class="hud-foot"><button class="hud-btn" type="button">Ещё заезд</button>
          <div class="hud-hint"><span class="hud-key">Enter</span> — ещё заезд</div></div>
      </div></div>`, restart);
    this.results.querySelector('.hud-btn').addEventListener('click', restart);
    gsap.from(this.results.querySelectorAll('tbody tr'), { x: -30, opacity: 0, duration: 0.4, stagger: 0.08, delay: 0.2, ease: 'power2.out' });
  }

  hideResults() { this._close(this.results); }

  dispose() {
    for (const scr of [this.menu, this.pause, this.results]) this._unbind(scr);
    this._cd?.kill();
    this._msgCall?.kill();
  }
}
