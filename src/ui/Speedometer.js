// Analogue speedometer (canvas 2D + DOM digits). 0..160 km/h over a 270° sweep, red zone from 130.
const SIZE = 360, R = SIZE / 2, MAX = 160;
const A0 = Math.PI * 0.75, SWEEP = Math.PI * 1.5;
const ang = (v) => A0 + (Math.max(0, Math.min(MAX, v)) / MAX) * SWEEP;

export class Speedometer {
  constructor(parent) {
    this.el = document.createElement('div');
    this.el.className = 'hud-speedo';
    this.el.innerHTML = '<canvas></canvas><div class="hud-speed">0</div><div class="hud-speed-unit">км/ч</div>';
    parent.appendChild(this.el);
    this.canvas = this.el.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.digits = this.el.querySelector('.hud-speed');
    this.bg = document.createElement('canvas');
    this.r = 1;
    this.shown = 0;
    this.drawn = -1;
    this.lastInt = 0;
    this.hot = false;
  }

  resize(scale) {
    this.r = scale * (window.devicePixelRatio || 1);
    for (const c of [this.canvas, this.bg]) c.width = c.height = Math.round(SIZE * this.r);
    this._drawStatic();
    this.drawn = -1;
    this._drawDynamic();
  }

  _drawStatic() {
    const g = this.bg.getContext('2d');
    g.setTransform(this.r, 0, 0, this.r, R * this.r, R * this.r);
    g.clearRect(-R, -R, SIZE, SIZE);
    // red zone band
    g.beginPath();
    g.arc(0, 0, 165, ang(130), ang(160));
    g.strokeStyle = 'rgba(255,75,58,0.55)';
    g.lineWidth = 3;
    g.stroke();
    for (let v = 0; v <= MAX; v += 8) {
      const major = v % 40 === 0, a = ang(v), c = Math.cos(a), s = Math.sin(a);
      const r1 = 161, r0 = major ? 129 : 145;
      g.beginPath();
      g.moveTo(c * r0, s * r0);
      g.lineTo(c * r1, s * r1);
      g.strokeStyle = v >= 128 ? '#ff4b3a' : '#ffffff';
      g.lineWidth = major ? 5 : 3.2;
      g.stroke();
      if (major) {
        g.font = '500 17px Rubik, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = v >= 128 ? 'rgba(255,120,100,0.9)' : 'rgba(255,255,255,0.78)';
        // end labels nudged off the needle's rest/limit line
        const la = v === 0 ? a + 0.2 : v === MAX ? a - 0.2 : a;
        g.fillText(String(v), Math.cos(la) * 108, Math.sin(la) * 108);
      }
    }
  }

  _drawDynamic() {
    const g = this.ctx, a = ang(this.shown);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.bg, 0, 0);
    g.setTransform(this.r, 0, 0, this.r, R * this.r, R * this.r);
    if (this.shown > 0.5) {
      g.beginPath();
      g.arc(0, 0, 123, A0, a);
      g.strokeStyle = 'rgba(214,138,58,0.6)';
      g.lineWidth = 4;
      g.stroke();
    }
    g.save();
    g.rotate(a);
    g.shadowColor = 'rgba(0,0,0,0.5)';
    g.shadowBlur = 6;
    g.beginPath();
    g.moveTo(-24, -4.5);
    g.lineTo(142, -1.6);
    g.lineTo(142, 1.6);
    g.lineTo(-24, 4.5);
    g.closePath();
    g.fillStyle = '#ff3b2a';
    g.fill();
    g.restore();
    g.beginPath();
    g.arc(0, 0, 13, 0, Math.PI * 2);
    const hub = g.createRadialGradient(-4, -4, 2, 0, 0, 13);
    hub.addColorStop(0, '#ffffff');
    hub.addColorStop(1, '#cfc9c3');
    g.fillStyle = hub;
    g.shadowColor = 'rgba(0,0,0,0.5)';
    g.shadowBlur = 5;
    g.fill();
    g.shadowBlur = 0;
    this.drawn = this.shown;
  }

  update(kmh, dt) {
    const v = Math.max(0, kmh || 0);
    this.shown += (v - this.shown) * (1 - Math.exp(-dt * 10));
    if (Math.abs(this.shown - this.drawn) > 0.02) this._drawDynamic();
    const i = Math.round(v);
    if (i !== this.lastInt) { this.lastInt = i; this.digits.textContent = i; }
    const hot = v > 125;
    if (hot !== this.hot) { this.hot = hot; this.el.classList.toggle('is-hot', hot); }
  }
}
