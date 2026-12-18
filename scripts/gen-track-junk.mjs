// Generates src/tracks/junk/track.json (junkyard track), same format as track.json.
// Run: node scripts/gen-track-junk.mjs. After generation the geometry is frozen (do not edit by hand).
// Layout (driving counter-clockwise on the map, +x east, +z south): long start straight with the jump in the
// south, a sweeping climb up the east side between the garbage mountains, the incinerator row in the north,
// then a "tongue" that dives south into the middle of the yard (container stacks, crane, hairpin) and comes
// back north, and a wiggling west side back to the start.
import { sampler, assembleTrack, formatTrackJson } from '../src/editor/compile.js';
import { writeFileSync, mkdirSync } from 'node:fs';

const points = [
  [-90, 106], [-40, 102], [10, 96], [60, 92],
  [110, 84], [148, 64], [172, 28], [180, -8],
  [172, -44], [160, -80], [136, -108], [106, -124],
  [80, -131], [48, -129], [26, -116], [12, -92], [12, -70], [12, -40], [2.3, -14.7], [-21, -5], [-44.3, -14.7],
  [-54, -40], [-54, -70], [-54, -92], [-68, -116], [-92, -129], [-120, -128], [-145, -116], [-170, -90],
  [-176, -56], [-166, -18], [-178, 20], [-176, 60], [-160, 92], [-128, 108],
];

const { L, uAt } = sampler(points);

// Start line on the south straight, driving east (+x).
const uStart = uAt(-70, 104);
const sec = (type, p0, p1, extra = {}) => ({ type, from: uAt(...p0), to: uAt(...p1), ...extra });
const B = [[-125, 108], [-40, 102], [95, 88], [100, -126], [26, -116], [-68, -116]];
const sections = [
  sec('start', B[0], B[1]),
  sec('jump', B[1], B[2]),
  sec('heaps', B[2], B[3]),
  sec('incinerator', B[3], B[4]),
  sec('containers', B[4], B[5]),
  sec('heaps', B[5], B[0]),
];

// Scrap walls on both sides, all along the loop (visual kind "scrap"; colliders come from the barriers list).
const barriers = sections.map((s) => ({ from: s.from, to: s.to, side: 'both', kind: 'scrap' }));

// Jump ramp on the south straight, driving east.
const ramps = [{ u: uAt(22, 95), length: 9, height: 1.1, width: 14, offset: 0 }];

// Explosive barrels: [x, z, offset (m, + = right of driving direction)]
const barrelSpots = [
  [110, 84, 5.4], [114, 83, 5.8],
  [176, 10, -5.6], [180, -6, -6.0], [166, -62, 5.8],
  [60, -131, -5.6], [64, -131, -5.2],
  [12, -60, 5.8], [12, -56, 6.1], [-25, -4, -5.8],
  [-54, -80, -5.6], [-108, -128, 5.8], [-112, -128, 5.4],
  [-174, -40, -5.6], [-170, -30, 5.6], [-177, 40, 5.8],
  [-100, 106, -5.8], [-96, 106, -5.4],
];
const barrels = barrelSpots.map(([x, z, off]) => ({ u: uAt(x, z), offset: off }));

// Pickups: rocket | mine | ammo | repair | nitro
const pickupSpots = [
  [-30, 102, -4, 'ammo'], [-30, 102, 0, 'rocket'], [-30, 102, 4, 'nitro'],
  [150, 66, 0, 'repair'],
  [178, -24, -3, 'rocket'], [178, -24, 3, 'mine'],
  [124, -118, 0, 'ammo'],
  [12, -100, -3, 'repair'], [12, -100, 3, 'nitro'],
  [-54, -56, 0, 'rocket'],
  [-100, -129, -3, 'mine'], [-100, -129, 3, 'ammo'],
  [-170, 40, 0, 'nitro'],
];
const pickups = pickupSpots.map(([x, z, off, type]) => ({ u: uAt(x, z), offset: off, type }));

const track = assembleTrack({
  points, width: 16, laps: 5,
  note: 'Junkyard track geometry (scripts/gen-track-junk.mjs). Closed centripetal Catmull-Rom (THREE.CatmullRomCurve3, closed=true, curveType=centripetal, arcLengthDivisions) through points [x,z], y=0. u = arc-length fraction (curve.getPointAt). offset > 0 = right of driving direction. Do not edit geometry.',
  uStart, sections, barriers, ramps, barrels, pickups,
});
const json = formatTrackJson(track);
const dir = new URL('../src/tracks/junk/', import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL('track.json', dir), json);
console.log(`junk track.json written: length ${L.toFixed(1)} m, ${points.length} points, start u=${uStart.toFixed(4)}`);
