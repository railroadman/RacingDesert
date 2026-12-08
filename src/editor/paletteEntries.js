// Track editor palette: every placeable piece with its tab (pure, Node OK). Pictures: thumbs.js; strip: Palette.js.
import { PROPS } from '../world/props/catalogData.js';
import { TURN_PRESETS } from './turns.js';
import { ENVS, PICKUP_TYPES } from './envs.js';

export const PALETTE_TABS = [
  ['turns', 'Повороты'], ['obstacles', 'Препятствия'], ['nature', 'Природа'], ['structures', 'Сооружения'],
  ['objects', 'Бочки/рампы'], ['pickups', 'Пикапы'], ['all', 'Все'],
];

export const PICKUP_NAMES = { rocket: 'Ракеты', mine: 'Мины', ammo: 'Патроны', repair: 'Ремонт', nitro: 'Нитро' };

// long structures are sections dragged along the road (only in the env whose builder makes them)
const STRUCTURE_SECTIONS = [['bridge', 'Мост', 'desert'], ['factory', 'Цех-тоннель', 'desert'], ['overpass', 'Эстакада', 'neon']];

/** @returns {{ key:string, tab:string, name:string, kind:'turn'|'prop'|'section'|'ramps'|'barrels'|'pickup', ref:string, env?:string }[]} */
export function paletteEntries() {
  return [
    ...TURN_PRESETS.map((p) => ({ key: `turn:${p.id}`, tab: 'turns', name: p.name, kind: 'turn', ref: p.id })),
    ...PROPS.map((p) => ({ key: `prop:${p.id}`, tab: p.cat, name: p.name, kind: 'prop', ref: p.id })),
    ...STRUCTURE_SECTIONS.map(([id, name, env]) => ({ key: `section:${id}`, tab: 'structures', name, kind: 'section', ref: id, env })),
    { key: 'barrels', tab: 'objects', name: 'Бочка', kind: 'barrels', ref: 'barrels' },
    { key: 'ramps', tab: 'objects', name: 'Трамплин', kind: 'ramps', ref: 'ramps' },
    ...PICKUP_TYPES.map((t) => ({ key: `pickup:${t}`, tab: 'pickups', name: PICKUP_NAMES[t], kind: 'pickup', ref: t })),
  ];
}

/** Section structures exist only in their env; everything else is offered everywhere. */
export function entryAvailable(entry, env) {
  if (entry.env && entry.env !== env) return { ok: false, reason: `Только для окружения «${ENVS[entry.env].name}»` };
  return { ok: true };
}
