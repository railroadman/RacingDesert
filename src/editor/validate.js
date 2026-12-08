// Track quality checks for the editor (pure, Node OK). Errors block saving, warnings do not.
// Each issue: { level: 'error' | 'warn', code, msg, u } (u = where on the track, for "go to"; null when global).
import { Track, wrap01, du } from '../track/Track.js';
import { ENVS, MIN_RADIUS } from './envs.js';
import { PROP_REACH } from './model.js';
import { PROP_BY_ID } from '../world/props/catalogData.js';

export const LENGTH_RANGE = [400, 3000];
const RAMP_MIN_RADIUS = 80;   // ramp + 25 m landing must be this straight
const START_MIN_RADIUS = 50;  // no turn this tight within 40 m of the start line
const PICKUP_MIN_GAP = 3;     // m between pickups (built-in tracks use 4 m wide rows)
const BARREL_LINE_GAP = 1.5;  // m from the racing line
const PROP_MIN_GAP = 4.5;     // m of free road width past solid props (a centred container leaves 4.8 m each side)
const PROP_START = [-30, 20]; // m around the start line kept free of solid props on the road

/** @param {any} data track.json object  @param {string} env  @returns {{level:string, code:string, msg:string, u:number|null}[]} */
export function validateTrack(data, env) {
  const out = [];
  const err = (code, msg, u = null) => out.push({ level: 'error', code, msg, u });
  const warn = (code, msg, u = null) => out.push({ level: 'warn', code, msg, u });

  if (!Array.isArray(data.points) || data.points.length < 4) {
    err('points', 'Нужно минимум 4 точки');
    return out;
  }
  if (!data.start || typeof data.start.u !== 'number') err('nostart', 'Нет старта');
  const track = new Track({ ...data, start: data.start || { u: 0 } });
  const { N, ds, halfWidth } = track;
  const uOf = (i) => i / N;

  if (track.length < LENGTH_RANGE[0] || track.length > LENGTH_RANGE[1]) {
    err('length', `Длина ${Math.round(track.length)} м вне ${LENGTH_RANGE[0]}–${LENGTH_RANGE[1]} м`);
  }

  // self-intersection: parts of the loop far apart along the arc but closer than width + 4 m (centerlines)
  const minGap = data.width + 4, minArc = 2 * minGap;
  let hit = -1;
  for (let i = 0; i < N && hit < 0; i += 2) {
    for (let j = i + 2; j < N; j += 2) {
      if (Math.min(j - i, N - (j - i)) * ds <= minArc) continue;
      if (Math.hypot(track.px[i] - track.px[j], track.pz[i] - track.pz[j]) < minGap) { hit = i; break; }
    }
  }
  if (hit >= 0) err('overlap', 'Трасса пересекает или касается сама себя', uOf(hit));

  // tight turns: one warning per run of samples below MIN_RADIUS
  for (let i = 0; i < N; i++) {
    const tight = (k) => Math.abs(track.curvature[k % N]) > 1 / MIN_RADIUS;
    if (tight(i) && !tight(i - 1 + N)) {
      let j = i, worst = i;
      while (j < i + N && tight(j)) { if (Math.abs(track.curvature[j % N]) > Math.abs(track.curvature[worst % N])) worst = j; j++; }
      warn('radius', `Поворот радиусом ${(1 / Math.abs(track.curvature[worst % N])).toFixed(0)} м (минимум ${MIN_RADIUS} м)`, uOf(worst % N));
    }
  }

  // sections: present, known for the env, no overlap, no gaps (barrier colliders come from them)
  const sections = data.sections || [];
  const cfg = ENVS[env];
  if (!cfg) err('env', `Неизвестное окружение «${env}»`);
  if (!sections.length) err('sections', 'Нет ни одной секции');
  for (const s of sections) if (cfg && !cfg.sections.includes(s.type)) err('sectype', `Секция «${s.type}» не подходит для окружения`, s.from);
  for (const b of data.barriers || []) if (cfg && !cfg.barrierKinds.includes(b.kind)) err('barrier', `Ограждение «${b.kind}» не подходит для окружения`, b.from);
  const span = (s) => wrap01(s.to - s.from);
  sections.forEach((a, i) => sections.forEach((b, j) => {
    if (j <= i) return;
    const d = wrap01(b.from - a.from), e = wrap01(a.from - b.from);
    if ((d > 1e-4 && d < span(a) - 1e-4) || (e > 1e-4 && e < span(b) - 1e-4)) err('sections', `Секции «${a.type}» и «${b.type}» перекрываются`, b.from);
  }));
  const tol = 1 / N; // ~1 m: rounding of from/to to 4 decimals leaves sub-metre seams
  const covers = (s, u) => wrap01(u - s.from + tol) <= wrap01(s.to - s.from) + 2 * tol;
  const coverGap = (list) => { for (let i = 0; i < N; i++) if (!list.some((s) => covers(s, uOf(i)))) return i; return -1; };
  if (sections.length) {
    const g = coverGap(sections);
    if (g >= 0) err('gap', 'Участок без секции', uOf(g));
    const gb = coverGap(data.barriers || []);
    if (gb >= 0) err('gap', 'Участок без ограждения', uOf(gb));
  }

  // objects
  const objs = [...(data.ramps || []).map((o) => ['Рампа', o]), ...(data.barrels || []).map((o) => ['Бочка', o]), ...(data.pickups || []).map((o) => ['Пикап', o])];
  for (const [name, o] of objs) if (Math.abs(o.offset) > halfWidth - 1) err('offroad', `${name} вне дороги (смещение ${o.offset} м)`, o.u);
  if (!(data.pickups || []).length) err('nopickups', 'Нет ни одного пикапа');

  const maxK = (u, from, to) => { let k = 0; const c = track.index(u); for (let s = from; s <= to; s++) k = Math.max(k, Math.abs(track.curvature[(c + s + N) % N])); return k; };
  for (const r of data.ramps || []) if (maxK(r.u, 0, Math.ceil((r.length + 25) / ds)) > 1 / RAMP_MIN_RADIUS) warn('ramp', 'Рампа на повороте', r.u);
  if (data.start && maxK(data.start.u, -Math.ceil(40 / ds), Math.ceil(40 / ds)) > 1 / START_MIN_RADIUS) warn('startturn', 'Старт ближе 40 м к повороту', data.start.u);
  for (const b of data.barrels || []) if (Math.abs(b.offset - track.racingOffsetAt(b.u)) < BARREL_LINE_GAP) warn('barrelline', 'Бочка на идеальной траектории', b.u);
  const pk = data.pickups || [];
  for (let i = 0; i < pk.length; i++) for (let j = i + 1; j < pk.length; j++) {
    if (track.pointAt(pk[i].u, pk[i].offset).distanceTo(track.pointAt(pk[j].u, pk[j].offset)) < PICKUP_MIN_GAP) warn('pickupclose', `Пикапы ближе ${PICKUP_MIN_GAP} м друг к другу`, pk[j].u);
  }

  // placed props (editor-made tracks)
  const props = data.props || [];
  for (const p of props) {
    const def = PROP_BY_ID[p.type];
    if (!def) err('proptype', `Неизвестная деталь «${p.type}»`, p.u);
    else if (Math.abs(p.offset) > halfWidth + PROP_REACH) err('propfar', `${def.name} дальше ${PROP_REACH} м от края дороги`, p.u);
  }
  const onRoad = props.filter((p) => PROP_BY_ID[p.type]?.solid && Math.abs(p.offset) < halfWidth + PROP_BY_ID[p.type].r);
  const cover = new Map(); // sample -> lateral intervals blocked by solid props
  for (const p of onRoad) {
    const r = PROP_BY_ID[p.type].r, c = track.index(p.u), k = Math.ceil(r / ds);
    for (let s = -k; s <= k; s++) {
      const i = (c + s + N) % N;
      (cover.get(i) || cover.set(i, []).get(i)).push([p.offset - r, p.offset + r]);
    }
  }
  const freeGap = (list) => {
    let best = 0, x = -halfWidth;
    for (const [a, b] of [...list].sort((p, q) => p[0] - q[0])) { if (a > x) best = Math.max(best, Math.min(a, halfWidth) - x); x = Math.max(x, b); }
    return Math.max(best, halfWidth - x);
  };
  for (const i of [...cover.keys()].sort((a, b) => a - b)) {
    if (freeGap(cover.get(i)) < PROP_MIN_GAP && !(cover.has((i - 1 + N) % N) && freeGap(cover.get((i - 1 + N) % N)) < PROP_MIN_GAP)) {
      warn('propblock', `Детали перекрывают дорогу: свободно меньше ${PROP_MIN_GAP} м`, uOf(i));
    }
  }
  if (data.start) for (const p of onRoad) {
    const d = du(p.u, data.start.u) * track.length;
    if (d >= PROP_START[0] && d <= PROP_START[1]) warn('propstart', `${PROP_BY_ID[p.type].name} у линии старта`, p.u);
  }
  return out;
}
