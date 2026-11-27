// Minimap (canvas 2D). North (-z) up, x to the right. Track is pre-rendered once per resize,
// each frame only the background bitmap + car markers are drawn.
const PAD = 30;

export class Minimap {
  constructor(parent, { trackPolyline, startPoint, startDir, racers = [] }, w = 400, h = 305) {
    this.w = w;
    this.h = h;
    this.canvas = document.createElement('canvas');
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    parent.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.bg = document.createElement('canvas');
    this.colors = new Map(racers.map((r) => [r.id, r.color]));
    this.pts = trackPolyline.length < 100 ? smoothClosed(trackPolyline) : trackPolyline;
    this.start = startPoint;
    this.dir = startDir;

    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of this.pts) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    this.k = Math.min((w - PAD * 2) / (x1 - x0 || 1), (h - PAD * 2) / (z1 - z0 || 1));
    this.cx = (x0 + x1) / 2;
    this.cz = (z0 + z1) / 2;
    this.r = 1;
  }

  mx(x) { return (x - this.cx) * this.k + this.w / 2; }
  my(z) { return (z - this.cz) * this.k + this.h / 2; }

  resize(scale) {
    this.r = scale * (window.devicePixelRatio || 1);
    for (const c of [this.canvas, this.bg]) {
      c.width = Math.round(this.w * this.r);
      c.height = Math.round(this.h * this.r);
    }
    this._drawTrack();
  }

  _drawTrack() {
    const g = this.bg.getContext('2d');
    g.setTransform(this.r, 0, 0, this.r, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    g.beginPath();
    this.pts.forEach(([x, z], i) => (i ? g.lineTo(this.mx(x), this.my(z)) : g.moveTo(this.mx(x), this.my(z))));
    g.closePath();
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(8,5,3,0.75)';
    g.lineWidth = 17;
    g.stroke();
    g.strokeStyle = '#f2ede6';
    g.lineWidth = 10;
    g.stroke();

    if (this.start && this.dir) {
      const [sx, sz] = this.start;
      const ang = Math.atan2(this.dir[1], this.dir[0]);
      g.save();
      g.translate(this.mx(sx), this.my(sz));
      g.rotate(ang);
      g.fillStyle = 'rgba(8,5,3,0.9)';
      g.fillRect(-4.5, -10.5, 9, 21);
      const c = 3.5;
      for (let i = 0; i < 2; i++) {
        for (let j = 0; j < 5; j++) {
          g.fillStyle = (i + j) % 2 ? '#1a1410' : '#ffffff';
          g.fillRect(-3.5 + i * c, -8.75 + j * c, c, c);
        }
      }
      g.restore();
    }
  }

  draw(cars) {
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.bg, 0, 0);
    g.setTransform(this.r, 0, 0, this.r, 0, 0);
    let player = null;
    for (const c of cars) {
      if (c.isPlayer) { player = c; continue; }
      this._marker(g, c, 7.5);
    }
    if (player) this._marker(g, player, 10);
  }

  _marker(g, c, rad) {
    const x = this.mx(c.x), y = this.my(c.z);
    const col = this.colors.get(c.id) || '#ffffff';
    if (c.wrecked) {
      const d = rad * 0.85;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x - d, y - d); g.lineTo(x + d, y + d);
      g.moveTo(x + d, y - d); g.lineTo(x - d, y + d);
      g.strokeStyle = 'rgba(8,5,3,0.9)';
      g.lineWidth = 7;
      g.stroke();
      g.strokeStyle = c.isPlayer ? '#ffffff' : col;
      g.lineWidth = 3.5;
      g.stroke();
      return;
    }
    g.beginPath();
    g.arc(x, y, rad + (c.isPlayer ? 5 : 2), 0, Math.PI * 2);
    g.fillStyle = 'rgba(8,5,3,0.8)';
    g.fill();
    if (c.isPlayer) {
      g.beginPath();
      g.arc(x, y, rad + 3, 0, Math.PI * 2);
      g.fillStyle = '#ffffff';
      g.fill();
    }
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fillStyle = col;
    g.fill();
  }
}

// Closed centripetal Catmull-Rom resample (used only if the caller passes raw control points).
function smoothClosed(p, seg = 16) {
  const n = p.length, out = [];
  const dt = (a, b) => Math.max(1e-4, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
  const mix = (a, b, ta, tb, t) => {
    const u = (t - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  };
  for (let i = 0; i < n; i++) {
    const p0 = p[(i - 1 + n) % n], p1 = p[i], p2 = p[(i + 1) % n], p3 = p[(i + 2) % n];
    const t1 = dt(p0, p1), t2 = t1 + dt(p1, p2), t3 = t2 + dt(p2, p3);
    for (let j = 0; j < seg; j++) {
      const t = t1 + ((t2 - t1) * j) / seg;
      const a1 = mix(p0, p1, 0, t1, t), a2 = mix(p1, p2, t1, t2, t), a3 = mix(p2, p3, t2, t3, t);
      out.push(mix(mix(a1, a2, 0, t2, t), mix(a2, a3, t1, t3, t), t1, t2, t));
    }
  }
  return out;
}
