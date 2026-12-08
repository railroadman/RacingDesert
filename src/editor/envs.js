// Track editor environments: allowed section types and barrier kinds per env (pure, runs in Node).
// The game side (theme + builders) lives in src/tracks/index.js ENVS; ids must match src/tracks/custom.js ENV_IDS.

export const ENVS = {
  desert: {
    name: 'Пустыня',
    sections: ['start', 'refinery', 'factory', 'bridge', 'canyon', 'jump'],
    barrierKinds: ['tires', 'concrete', 'wall', 'truss', 'rocks'],
    defaultKind: { start: 'tires', refinery: 'concrete', factory: 'wall', bridge: 'truss', canyon: 'rocks', jump: 'tires' },
  },
  neon: {
    name: 'Ночной город',
    sections: ['start', 'downtown', 'overpass', 'hairpin', 'jump'],
    barrierKinds: ['concrete'],
    defaultKind: { start: 'concrete', downtown: 'concrete', overpass: 'concrete', hairpin: 'concrete', jump: 'concrete' },
  },
};

export const PICKUP_TYPES = ['rocket', 'mine', 'ammo', 'repair', 'nitro'];

/** Smallest centerline radius on the built-in tracks (Track.curvature: desert 25.5 m, neon 22.9 m), rounded down. */
export const MIN_RADIUS = 22;
