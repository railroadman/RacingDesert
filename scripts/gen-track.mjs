// Generates track.json — the single source of truth for track geometry.
// Run: npm run gen-track. After generation the geometry is frozen (do not edit by hand).
import * as THREE from 'three';
import { writeFileSync } from 'node:fs';

const K = 1.1; // design scale
const RAW = [
  [-60, 120], [0, 120], [60, 120], [108, 110], [138, 74], [144, 20], [144, -30], [144, -80],
  [132, -120], [94, -144], [40, -146], [-10, -146], [-56, -146], [-100, -140], [-122, -120],
  [-126, -90], [-116, -56], [-132, -18], [-146, 16], [-148, 50], [-146, 86], [-126, 112], [-94, 122],
];
const points = RAW.map(([x, z]) => [+(x * K).toFixed(2), +(z * K).toFixed(2)]);
const ARC_DIV = 4000;
const curve = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
curve.arcLengthDivisions = ARC_DIV;
const L = curve.getLength();
const N = Math.round(L);
const samples = [];
for (let i = 0; i < N; i++) samples.push(curve.getPointAt(i / N));

/** u (0..1) of centerline sample closest to (x,z) */
function uAt(x, z) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < N; i++) {
    const d = (samples[i].x - x) ** 2 + (samples[i].z - z) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best / N;
}
const r4 = (v) => +v.toFixed(4);
const S = (u) => +(u * L).toFixed(1);
const wrapU = (u) => ((u % 1) + 1) % 1;

// Start line on the bottom straight, driving east (+x).
const uStart = uAt(-33, 132);
// All feature u values below are ABSOLUTE curve parameters; race progress is measured from uStart.
const sec = (type, x0, z0, x1, z1, extra = {}) => {
  const from = uAt(x0, z0), to = uAt(x1, z1);
  return { type, from: r4(from), to: r4(to), sFrom: S(from), sTo: S(to), ...extra };
};

const sections = [
  sec('start', -100, 132, 70, 132),
  sec('refinery', 70, 132, 158.4, 12),
  sec('factory', 158.4, 12, 158.4, -66, { hallLength: 78 }),
  sec('refinery', 158.4, -66, 36, -160.6),
  sec('bridge', 36, -160.6, -44, -160.6, { deck: 'concrete', truss: true }),
  sec('canyon', -44, -160.6, -160.6, 17.6),
  sec('jump', -160.6, 17.6, -160.6, 94.6),
  sec('start', -160.6, 94.6, -100, 132),
];

// Barrier styling per stretch (geometry of barrier line is always the track edge, both sides).
const barriers = [
  { from: sections[0].from, to: sections[0].to, side: 'both', kind: 'tires' },
  { from: sections[1].from, to: sections[1].to, side: 'both', kind: 'concrete' },
  { from: sections[2].from, to: sections[2].to, side: 'both', kind: 'wall' },
  { from: sections[3].from, to: sections[3].to, side: 'both', kind: 'concrete' },
  { from: sections[4].from, to: sections[4].to, side: 'both', kind: 'truss' },
  { from: sections[5].from, to: sections[5].to, side: 'both', kind: 'rocks' },
  { from: sections[6].from, to: sections[6].to, side: 'both', kind: 'tires' },
  { from: sections[7].from, to: sections[7].to, side: 'both', kind: 'tires' },
].map((b) => ({ ...b, from: r4(b.from), to: r4(b.to) }));

// Ramp placed on the straightest part of the jump stretch (s ~ 935 m) so the landing (~25 m) is clear before the turn.
const uRamp = 935 / L;
const ramps = [{ u: r4(uRamp), s: S(uRamp), length: 9, height: 1.1, width: 14, offset: 0 }];

// Explosive barrels: { u, offset (m, + = right of driving direction) }
const barrelSpots = [
  [-60, 132, -6.2], [-58, 132, -6.4], [20, 132, 6.3], [22, 132, 6.0], [23.5, 132, 6.4],
  [120, 118, -5.8], [150, 60, 6.2], [152, 58, 5.6],
  [158.4, 0, -6.0], [158.4, -2, -6.4], [158.4, -20, 5.8], [158.4, -40, -5.5], [158.4, -42, -6.3], [158.4, -55, 6.0],
  [100, -158, 6.0], [50, -160.6, -6.0], [48, -160.6, -6.3],
  [-80, -156, 6.0], [-133, -110, -6.0], [-128, -62, 5.8], [-140, -24, -6.2],
  [-158, 6, 6.2], [-157.5, 3.5, 5.6], [-150, 118, 6.0],
];
const barrels = barrelSpots.map(([x, z, off]) => { const u = uAt(x, z); return { u: r4(u), s: S(u), offset: off }; });

// Pickups: rocket | mine | ammo | repair | nitro
const pickupSpots = [
  [10, 132, -4, 'ammo'], [10, 132, 0, 'rocket'], [10, 132, 4, 'nitro'],
  [140, 96, 0, 'repair'],
  [158.4, -80, -3, 'rocket'], [158.4, -80, 3, 'mine'],
  [70, -160.6, 0, 'ammo'],
  [-70, -152, -3, 'repair'], [-70, -152, 3, 'nitro'],
  [-136, -40, 0, 'rocket'],
  [-160.6, 80, -3, 'mine'], [-160.6, 80, 3, 'ammo'],
  [-120, 128, 0, 'nitro'],
];
const pickups = pickupSpots.map(([x, z, off, type]) => { const u = uAt(x, z); return { u: r4(u), s: S(u), offset: off, type }; });

const lapU = (k) => r4(wrapU(uStart + k));
const track = {
  version: 1,
  note: 'Track geometry. Closed centripetal Catmull-Rom (THREE.CatmullRomCurve3, closed=true, curveType=centripetal, arcLengthDivisions) through points [x,z], y=0. u = arc-length fraction (curve.getPointAt). offset > 0 = right of driving direction. Do not edit geometry.',
  units: 'meters',
  width: 16,
  laps: 3,
  curve: { type: 'catmullrom', curveType: 'centripetal', closed: true, arcLengthDivisions: ARC_DIV },
  length: +L.toFixed(2),
  points,
  start: { u: r4(uStart), s: S(uStart), direction: 'increasing-u' },
  grid: [
    { back: 8, offset: -3.5 }, { back: 8, offset: 3.5 },
    { back: 16, offset: -3.5 }, { back: 16, offset: 3.5 },
  ],
  checkpoints: [lapU(0.25), lapU(0.5), lapU(0.75)],
  sections,
  barriers,
  ramps,
  barrels,
  pickups,
};
const json = JSON.stringify(track, null, 2).replace(/\[\s*(-?[\d.]+),\s*(-?[\d.]+)\s*\]/g, '[$1, $2]').replace(/\n/g, '\r\n');
writeFileSync(new URL('../track.json', import.meta.url), json + '\r\n');
console.log(`track.json written: length ${L.toFixed(1)} m, ${points.length} points, start u=${uStart.toFixed(4)}`);
