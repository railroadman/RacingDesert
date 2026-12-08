// Track editor 2D top view: grid, road, curvature, sections, start, checkpoints, objects, control points.
import { MIN_RADIUS } from './envs.js';
import { PROP_BY_ID } from '../world/props/catalogData.js';

export const SECTION_COLORS = {
  start: '#e9e9e9', refinery: '#d08a3a', factory: '#9a9a9a', bridge: '#c4572c', canyon: '#b8663f', jump: '#e8c547',
  downtown: '#b366ff', overpass: '#3cc0ff', hairpin: '#ff4f8a',
};
export const PICKUP_COLORS = { rocket: '#ff5a3c', mine: '#cfcfcf', ammo: '#ffd23c', repair: '#4cd964', nitro: '#3cb4ff' };
const PICKUP_LETTER = { rocket: 'Р', mine: 'М', ammo: 'П', repair: '+', nitro: 'N' };
export const SECTION_BAND = 3.5; // m beyond the road edge
export const PROP_COLORS = { obstacles: '#d9822b', nature: '#4caf50', structures: '#8a8fa3' };

/** One prop: footprint circle (filled = solid, dashed = drive-through), picture, heading tick. */
function drawProp(ctx, v, x, z, type, rotY, img, { selected = false, ghost = false, bad = false } = {}) {
  const def = PROP_BY_ID[type];
  const r = Math.max(4, (def?.r || 1) * v.scale);
  const [sx, sy] = toScreen(v, x, z);
  const col = bad ? '#ff4d4d' : ghost ? '#7dff9a' : PROP_COLORS[def?.cat] || '#aaa';
  ctx.save();
  ctx.globalAlpha = ghost ? 0.6 : 1;
  ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2);
  if (def?.solid) { ctx.fillStyle = col + '59'; ctx.fill(); } else ctx.setLineDash([3, 3]);
  ctx.strokeStyle = selected ? '#fff' : col; ctx.lineWidth = selected ? 2.5 : 1.5; ctx.stroke();
  ctx.setLineDash([]);
  if (img?.complete && img.naturalWidth && r >= 7) {
    const w = r * 2.4, h = w * 0.75;
    ctx.drawImage(img, sx - w / 2, sy - h / 2, w, h);
  }
  const dx = Math.sin(rotY), dz = Math.cos(rotY); // model front = local +Z
  ctx.beginPath(); ctx.moveTo(sx + dx * r * 0.6, sy + dz * r * 0.6); ctx.lineTo(sx + dx * (r + 5), sy + dz * (r + 5));
  ctx.strokeStyle = selected ? '#fff' : col; ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();
}

/** View: centre (cx, cz) in metres, scale px per metre, canvas size w x h (CSS px). Screen y grows with world z. */
export const toScreen = (v, x, z) => [(x - v.cx) * v.scale + v.w / 2, (z - v.cz) * v.scale + v.h / 2];
export const toWorld = (v, sx, sy) => [(sx - v.w / 2) / v.scale + v.cx, (sy - v.h / 2) / v.scale + v.cz];

export function fitView(v, b, pad = 60) {
  v.cx = (b.minX + b.maxX) / 2;
  v.cz = (b.minZ + b.maxZ) / 2;
  v.scale = Math.max(0.2, Math.min((v.w - 2 * pad) / Math.max(1, b.maxX - b.minX), (v.h - 2 * pad) / Math.max(1, b.maxZ - b.minZ)));
}

function grid(ctx, v) {
  const [x0, z0] = toWorld(v, 0, 0), [x1, z1] = toWorld(v, v.w, v.h);
  for (const [step, color] of [[10, 'rgba(255,255,255,0.035)'], [50, 'rgba(255,255,255,0.08)']]) {
    if (step * v.scale < 6) continue;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) { const [sx] = toScreen(v, x, 0); ctx.moveTo(Math.round(sx) + 0.5, 0); ctx.lineTo(Math.round(sx) + 0.5, v.h); }
    for (let z = Math.ceil(z0 / step) * step; z <= z1; z += step) { const [, sy] = toScreen(v, 0, z); ctx.moveTo(0, Math.round(sy) + 0.5); ctx.lineTo(v.w, Math.round(sy) + 0.5); }
    ctx.stroke();
  }
}

/** Closed polyline along the track at a lateral offset, every `step` samples. */
function offsetPath(ctx, v, track, off, step = 2) {
  ctx.beginPath();
  for (let i = 0; i <= track.N; i += step) {
    const k = i % track.N;
    const [sx, sy] = toScreen(v, track.px[k] - track.tz[k] * off, track.pz[k] + track.tx[k] * off);
    if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
  }
  ctx.closePath();
}

/** Open polyline over sample range [i0, i1] (indices may exceed N: wrapped). */
function rangePath(ctx, v, track, i0, i1, off) {
  ctx.beginPath();
  for (let i = i0; i <= i1; i++) {
    const k = ((i % track.N) + track.N) % track.N;
    const [sx, sy] = toScreen(v, track.px[k] - track.tz[k] * off, track.pz[k] + track.tx[k] * off);
    if (i === i0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
  }
}

const spanIdx = (track, from, to) => {
  const i0 = Math.round(from * track.N);
  let i1 = Math.round(to * track.N);
  if (i1 <= i0) i1 += track.N;
  return [i0, i1];
};

function scaleBar(ctx, v) {
  const nice = [5, 10, 20, 50, 100, 200, 500];
  const m = nice.find((n) => n * v.scale >= 80) || 500;
  const len = m * v.scale, x = 16, y = v.h - 18;
  ctx.strokeStyle = '#ddd'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x, y); ctx.lineTo(x + len, y); ctx.lineTo(x + len, y - 5); ctx.stroke();
  ctx.fillStyle = '#ddd'; ctx.font = '12px Rubik, system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(`${m} м`, x + len / 2, y - 7);
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ view, model, data, track, issues, sel, tool, paint }} s paint: { from, to, type } section preview while dragging
 */
export function drawEditor(ctx, s) {
  const { view: v, model, data, track, sel } = s;
  ctx.fillStyle = '#16181c';
  ctx.fillRect(0, 0, v.w, v.h);
  grid(ctx, v);
  const hw = track.halfWidth;

  // road
  ctx.lineJoin = 'round';
  offsetPath(ctx, v, track, 0);
  ctx.strokeStyle = '#3a3d44';
  ctx.lineWidth = Math.max(2, data.width * v.scale);
  ctx.stroke();
  for (const side of [-1, 1]) {
    offsetPath(ctx, v, track, side * hw);
    ctx.strokeStyle = '#8b8f99';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  // tight turns
  ctx.strokeStyle = 'rgba(255,70,60,0.85)';
  ctx.lineWidth = Math.max(2, data.width * v.scale * 0.35);
  for (let i = 0; i < track.N; i++) {
    if (Math.abs(track.curvature[i]) <= 1 / MIN_RADIUS) continue;
    let j = i;
    while (j + 1 < track.N && Math.abs(track.curvature[j + 1]) > 1 / MIN_RADIUS) j++;
    rangePath(ctx, v, track, i, j + 1, 0);
    ctx.stroke();
    i = j;
  }
  // centre line + direction arrows
  ctx.setLineDash([6, 8]);
  offsetPath(ctx, v, track, 0, 3);
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.setLineDash([]);
  const arrowEvery = Math.max(30, Math.round(60 / Math.max(0.3, v.scale)));
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  for (let i = 0; i < track.N; i += arrowEvery) {
    const [sx, sy] = toScreen(v, track.px[i], track.pz[i]);
    const a = Math.atan2(track.tz[i], track.tx[i]);
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(a);
    ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-4, -4); ctx.lineTo(-4, 4); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // sections: colour bands outside the left edge
  const bandOff = -(hw + SECTION_BAND);
  ctx.lineWidth = Math.max(3, 2.2 * v.scale);
  ctx.lineCap = 'butt';
  data.sections.forEach((sec, i) => {
    const [i0, i1] = spanIdx(track, sec.from, sec.to);
    rangePath(ctx, v, track, i0, i1, bandOff);
    ctx.strokeStyle = SECTION_COLORS[sec.type] || '#888';
    ctx.globalAlpha = sel?.kind === 'section' && sel.i === i ? 1 : 0.6;
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (v.scale > 0.9) {
      const mid = (Math.round((i0 + i1) / 2)) % track.N;
      const [sx, sy] = toScreen(v, track.px[mid] - track.tz[mid] * (bandOff - 6), track.pz[mid] + track.tx[mid] * (bandOff - 6));
      ctx.fillStyle = SECTION_COLORS[sec.type] || '#aaa';
      ctx.font = '11px Rubik, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(sec.type, sx, sy);
    }
  });
  if (s.paint) {
    let [i0, i1] = spanIdx(track, s.paint.from, s.paint.to);
    rangePath(ctx, v, track, i0, i1, bandOff);
    ctx.strokeStyle = SECTION_COLORS[s.paint.type] || '#fff';
    ctx.lineWidth = Math.max(5, 3.5 * v.scale);
    ctx.stroke();
  }

  // checkpoints
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = 'rgba(120,200,255,0.7)';
  ctx.lineWidth = 1.5;
  for (const c of data.checkpoints) {
    const a = track.pointAt(c, -hw), b = track.pointAt(c, hw);
    const [ax, ay] = toScreen(v, a.x, a.z), [bx, by] = toScreen(v, b.x, b.z);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  }
  ctx.setLineDash([]);

  // start line + grid slots
  const f = track.frame(data.start.u);
  {
    const a = track.pointAt(data.start.u, -hw), b = track.pointAt(data.start.u, hw);
    const [ax, ay] = toScreen(v, a.x, a.z), [bx, by] = toScreen(v, b.x, b.z);
    ctx.strokeStyle = sel?.kind === 'start' ? '#ffb347' : '#fff';
    ctx.lineWidth = Math.max(3, 1.2 * v.scale);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    for (const g of data.grid) {
      const p = track.pointAt(data.start.u - g.back / track.length, g.offset);
      const [sx, sy] = toScreen(v, p.x, p.z);
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(Math.atan2(f.tz, f.tx));
      ctx.fillRect(-2.2 * v.scale, -1.1 * v.scale, 4.4 * v.scale, 2.2 * v.scale);
      ctx.restore();
    }
  }

  // objects
  const selIs = (kind, i) => sel && sel.kind === kind && sel.i === i;
  data.ramps.forEach((r, i) => {
    const fr = track.frame(r.u);
    const p = track.pointAt(r.u, r.offset);
    const [sx, sy] = toScreen(v, p.x, p.z);
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(Math.atan2(fr.tz, fr.tx));
    ctx.fillStyle = 'rgba(232,197,71,0.55)';
    ctx.strokeStyle = selIs('ramps', i) ? '#fff' : '#e8c547';
    ctx.lineWidth = selIs('ramps', i) ? 2.5 : 1.5;
    ctx.fillRect(0, -r.width / 2 * v.scale, r.length * v.scale, r.width * v.scale);
    ctx.strokeRect(0, -r.width / 2 * v.scale, r.length * v.scale, r.width * v.scale);
    ctx.restore();
  });
  const rad = Math.max(4, Math.min(9, 1.1 * v.scale));
  data.barrels.forEach((b, i) => {
    const p = track.pointAt(b.u, b.offset);
    const [sx, sy] = toScreen(v, p.x, p.z);
    ctx.beginPath(); ctx.arc(sx, sy, rad, 0, Math.PI * 2);
    ctx.fillStyle = '#d23a2a'; ctx.fill();
    ctx.strokeStyle = selIs('barrels', i) ? '#fff' : '#5a130c'; ctx.lineWidth = selIs('barrels', i) ? 2.5 : 1; ctx.stroke();
  });
  data.pickups.forEach((pk, i) => {
    const p = track.pointAt(pk.u, pk.offset);
    const [sx, sy] = toScreen(v, p.x, p.z);
    const r = rad + 1.5;
    ctx.beginPath(); ctx.moveTo(sx, sy - r); ctx.lineTo(sx + r, sy); ctx.lineTo(sx, sy + r); ctx.lineTo(sx - r, sy); ctx.closePath();
    ctx.fillStyle = PICKUP_COLORS[pk.type] || '#fff'; ctx.fill();
    ctx.strokeStyle = selIs('pickups', i) ? '#fff' : 'rgba(0,0,0,0.6)'; ctx.lineWidth = selIs('pickups', i) ? 2.5 : 1; ctx.stroke();
    if (r >= 7) {
      ctx.fillStyle = '#111'; ctx.font = `bold ${Math.round(r)}px Rubik, system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(PICKUP_LETTER[pk.type] || '?', sx, sy + 0.5);
    }
  });

  // placed props
  data.props.forEach((p, i) => {
    const q = track.pointAt(p.u, p.offset);
    drawProp(ctx, v, q.x, q.z, p.type, track.headingAt(p.u) + p.rot, s.thumbs?.get(`prop:${p.type}`), { selected: selIs('props', i) });
  });

  // ghost of the palette entry being placed
  const g = s.ghost, e = s.placing;
  if (g && e) {
    if (e.kind === 'turn' && g.u0 != null) {
      const [i0, i1] = spanIdx(track, g.u0, g.u1);
      rangePath(ctx, v, track, i0, i1, 0);
      ctx.strokeStyle = g.ok ? 'rgba(125,255,154,0.45)' : 'rgba(255,77,77,0.45)';
      ctx.lineWidth = Math.max(4, (data.width + 4) * v.scale);
      ctx.stroke();
    } else if (e.kind === 'prop') {
      drawProp(ctx, v, g.x, g.z, e.ref, (g.u != null ? track.headingAt(g.u) : 0) + (s.ghostRot || 0), s.thumbs?.get(e.key), { ghost: true, bad: !g.ok });
    }
    if (!g.ok && g.reason) {
      const [sx, sy] = toScreen(v, g.x, g.z);
      ctx.font = '12px Rubik, system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      const w = ctx.measureText(g.reason).width;
      const lx = sx + 14 + w + 12 > v.w ? sx - 14 - w - 12 : sx + 14; // keep the label on the canvas
      ctx.fillStyle = 'rgba(60,15,15,0.9)'; ctx.fillRect(lx, sy + 14, w + 12, 20);
      ctx.fillStyle = '#ffd0d0'; ctx.fillText(g.reason, lx + 6, sy + 17);
    }
  }

  // control points
  model.points.forEach(([x, z], i) => {
    const [sx, sy] = toScreen(v, x, z);
    const on = selIs('point', i);
    ctx.beginPath(); ctx.arc(sx, sy, on ? 7 : 5, 0, Math.PI * 2);
    ctx.fillStyle = on ? '#ffb347' : s.tool === 'points' || s.tool === 'select' ? '#f0f0f0' : 'rgba(240,240,240,0.45)';
    ctx.fill();
    ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5; ctx.stroke();
    if (v.scale > 1.2 || on) {
      ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.font = '10px Rubik, system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      ctx.fillText(String(i), sx + 7, sy - 4);
    }
  });

  // flash marker ("go to" a problem)
  if (s.flash) {
    const p = track.pointAt(s.flash.u, 0);
    const [sx, sy] = toScreen(v, p.x, p.z);
    ctx.beginPath(); ctx.arc(sx, sy, 22, 0, Math.PI * 2);
    ctx.strokeStyle = s.flash.level === 'error' ? '#ff4d4d' : '#ffb347'; ctx.lineWidth = 3; ctx.stroke();
  }
  scaleBar(ctx, v);
}
