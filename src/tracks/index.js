// Track registry: geometry data, theme and scene factories per track id (browser only: imports JSON).
import desertData from '../../track.json';
import neonData from './neon/track.json';
import { TrackBuilder } from '../track/TrackBuilder.js';
import { Terrain } from '../world/Terrain.js';
import { NeonGround } from './neon/NeonGround.js';
import { NeonCityBuilder } from './neon/NeonCityBuilder.js';
import { DESERT_THEME, NEON_THEME } from './themes.js';
import { DEFAULT_TRACK } from './ids.js';

const TRACKS = {
  desert: {
    id: 'desert',
    name: 'Пустыня',
    subtitle: ['Рыжий каньон', 'Нефтезавод'],
    data: desertData,
    theme: DESERT_THEME,
    createGround: (track) => new Terrain(track),
    createBuilder: (track, physics, memory) => new TrackBuilder(track, physics, memory),
  },
  neon: {
    id: 'neon',
    name: 'Ночной город',
    subtitle: ['Неоновые кварталы', 'Эстакада', 'Шпилька'],
    data: neonData,
    theme: NEON_THEME,
    createGround: (track) => new NeonGround(track),
    createBuilder: (track, physics, memory) => new NeonCityBuilder(track, physics, memory),
  },
};

/** Registry entry for an id; unknown ids fall back to the default track. */
export function getTrack(id) {
  return TRACKS[id] || TRACKS[DEFAULT_TRACK];
}

/** { id, name, subtitle, laps } of every registered track, for the menu. */
export function listTracks() {
  return Object.values(TRACKS).map(({ id, name, subtitle, data }) => ({ id, name, subtitle, laps: data.laps }));
}
