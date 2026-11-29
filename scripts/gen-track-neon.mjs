// Generates src/tracks/neon/track.json (night neon city track), same format as track.json.
// Run: node scripts/gen-track-neon.mjs. After generation the geometry is frozen (do not edit by hand).
// Layout: street-grid loop. Bottom start street (east) with a double S-jog, right avenue with S-jogs around an
// overpass (a cross street bridge spans over the road; the road itself stays flat), top streets with a hairpin
// dipping into the middle block and an S-wiggle, left avenue with the jump ramp.
import * as THREE from 'three';
import { writeFileSync, mkdirSync } from 'node:fs';

const XR = 150, XL = -150, ZB = 95, ZT = -105; // outer avenues
const HX0 = 48, HX1 = -8, HZ = -15;             // hairpin legs (down at HX0, up at HX1), arc centre z
const RC = 30, RI = 28;                         // outer / inner corner radius

const pts = [];
const add = (x, z) => pts.push([x, z]);
/** Points along a straight from a to b (exclusive of both ends): guide points EDGE m from each end keep the
 *  spline from cutting into the corner arcs, the rest spaced <= step. */
function straight([ax, az], [bx, bz], step = 45, EDGE = 12) {
  const len = Math.hypot(bx - ax, bz - az), P = (d) => add(ax + (bx - ax) * d / len, az + (bz - az) * d / len);
  P(EDGE);
  const n = Math.ceil((len - 2 * EDGE) / step);
  for (let i = 1; i < n; i++) P(EDGE + (len - 2 * EDGE) * i / n);
  P(len - EDGE);
}
/** Circular arc around centre c from angle a0 to a1 (radians, atan2(z, x)), n+1 points. */
function arc([cx, cz], r, a0, a1, n) {
  for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; add(cx + Math.cos(a) * r, cz + Math.sin(a) * r); }
}
const H = Math.PI / 2;
/** Cosine-eased lateral shift: 0 before s0, d after s0 + len (max curvature d/2 * (PI/len)^2). */
const jog = (s, s0, len, d) => (s <= s0 ? 0 : s >= s0 + len ? d : d * (1 - Math.cos(Math.PI * (s - s0) / len)) / 2);
/** Street from a to b with lateral offset profile(s) along unit normal n (profile must be 0 near both ends);
 *  points every ~step m, first/last EDGE m from the ends like straight(). */
function street([ax, az], [bx, bz], [nx, nz], profile, step = 10, EDGE = 12) {
  const len = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / len, dz = (bz - az) / len;
  const n = Math.max(1, Math.round((len - 2 * EDGE) / step));
  for (let i = 0; i <= n; i++) {
    const d = EDGE + (len - 2 * EDGE) * i / n, o = profile(d);
    add(ax + dx * d + nx * o, az + dz * d + nz * o);
  }
}
// S-jog series (metres along each street, lateral shift in metres)
const BOTTOM_JOGS = (s) => jog(s, 100, 60, -22) + jog(s, 180, 58, 22); // up into the block and back
const RIGHT_JOGS = (s) => jog(s, 4, 46, -14) + jog(s, 90, 46, 14);     // in before the overpass, out after it
const TOPLEFT_JOGS = (s) => jog(s, 4, 38, 10) + jog(s, 42, 38, -10);   // small S-wiggle

// bottom street, driving east (+x): start straight, then a double S-jog
street([XL + RC, ZB], [XR - RC, ZB], [0, 1], BOTTOM_JOGS);
// corner bottom-right: east -> north (-z)
arc([XR - RC, ZB - RC], RC, H, 0, 3);
street([XR, ZB - RC], [XR, ZT + RC], [1, 0], RIGHT_JOGS);
// corner top-right: north -> west
arc([XR - RC, ZT + RC], RC, 0, -H, 3);
straight([XR - RC, ZT], [HX0 + RI, ZT]);
// corner: west -> south (+z) into the hairpin leg
arc([HX0 + RI, ZT + RI], RI, -H, -Math.PI, 3);
straight([HX0, ZT + RI], [HX0, HZ]);
// hairpin: south -> north through the bottom of the block
const HR = (HX0 - HX1) / 2;
arc([(HX0 + HX1) / 2, HZ], HR, 0, Math.PI, 6);
straight([HX1, HZ], [HX1, ZT + RI]);
// corner: north -> west
arc([HX1 - RI, ZT + RI], RI, 0, -H, 3);
street([HX1 - RI, ZT], [XL + RC, ZT], [0, 1], TOPLEFT_JOGS);
// corner top-left: west -> south
arc([XL + RC, ZT + RC], RC, -H, -Math.PI, 3);
straight([XL, ZT + RC], [XL, ZB - RC]);
// corner bottom-left: south -> east
arc([XL + RC, ZB - RC], RC, Math.PI, H, 3);

// drop the duplicated arc end / straight start points
const points = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 1)
  .map(([x, z]) => [+x.toFixed(2), +z.toFixed(2)]);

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
const uStart = uAt(-60, ZB);
const sec = (type, x0, z0, x1, z1, extra = {}) => {
  const from = uAt(x0, z0), to = uAt(x1, z1);
  return { type, from: r4(from), to: r4(to), sFrom: S(from), sTo: S(to), ...extra };
};

const sections = [
  sec('start', XL + 30, ZB, 100, ZB),
  sec('downtown', 100, ZB, XR - 14, 12),
  sec('overpass', XR - 14, 12, XR - 14, -22),
  sec('downtown', XR - 14, -22, HX0, -60),
  sec('hairpin', HX0, -60, HX1, -60),
  sec('downtown', HX1, -60, XL, -60),
  sec('jump', XL, -60, XL, 70),
  sec('start', XL, 70, XL + 30, ZB),
];

// Barrier line is always the track edge on both sides; the neon builder draws its own visuals.
const barriers = sections.map((s) => ({ from: s.from, to: s.to, side: 'both', kind: 'concrete' }));

// Ramp in the middle of the left avenue (straight from z=-79 to z=69), driving south.
const uRamp = uAt(XL, -10);
const ramps = [{ u: r4(uRamp), s: S(uRamp), length: 9, height: 1.1, width: 14, offset: 0 }];

// Explosive barrels: [x, z, offset (m, + = right of driving direction)]
const barrelSpots = [
  [-30, ZB, -6.2], [-28, ZB, -5.8], [60, ZB, 6.2], [62, ZB, 6.4],
  [XR, 20, 6.0], [XR, -70, -6.2], [XR, -72, -5.8],
  [110, ZT, 6.2], [80, ZT, -6.0],
  [HX0, -80, 5.8], [HX1, -40, -6.0],
  [-50, ZT, 6.0], [-52, ZT, 6.4], [-110, ZT, -6.2],
  [XL, -85, 5.8], [XL, 60, -6.0], [XL, 62, -6.3],
];
const barrels = barrelSpots.map(([x, z, off]) => { const u = uAt(x, z); return { u: r4(u), s: S(u), offset: off }; });

// Pickups: rocket | mine | ammo | repair | nitro
const pickupSpots = [
  [10, ZB, -4, 'ammo'], [10, ZB, 0, 'rocket'], [10, ZB, 4, 'nitro'],
  [XR, 60, 0, 'repair'],
  [XR, -40, -3, 'rocket'], [XR, -40, 3, 'mine'],
  [100, ZT, 0, 'ammo'],
  [HX1, -70, -3, 'repair'], [HX1, -70, 3, 'nitro'],
  [-80, ZT, 0, 'rocket'],
  [XL, 40, -3, 'mine'], [XL, 40, 3, 'ammo'],
  [-120, ZB, 0, 'nitro'],
];
const pickups = pickupSpots.map(([x, z, off, type]) => { const u = uAt(x, z); return { u: r4(u), s: S(u), offset: off, type }; });

const lapU = (k) => r4(wrapU(uStart + k));
const track = {
  version: 1,
  note: 'Neon city track geometry (scripts/gen-track-neon.mjs). Closed centripetal Catmull-Rom (THREE.CatmullRomCurve3, closed=true, curveType=centripetal, arcLengthDivisions) through points [x,z], y=0. u = arc-length fraction (curve.getPointAt). offset > 0 = right of driving direction. Do not edit geometry.',
  units: 'meters',
  width: 16,
  laps: 5,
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
const dir = new URL('../src/tracks/neon/', import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL('track.json', dir), json + '\r\n');
console.log(`neon track.json written: length ${L.toFixed(1)} m, ${points.length} points, start u=${uStart.toFixed(4)}`);
