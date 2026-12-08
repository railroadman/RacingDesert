// Placeable props (track editor palette + `props` of editor-made tracks): pure data, runs in Node.
// r = footprint radius (m, editor circle / spacing checks); box = collider half sizes [hx, hy, hz]
// (x across, z along the model's local axes), null when cars drive through it. Models: catalog.js.

export const PROP_CATEGORIES = [['obstacles', 'Препятствия'], ['nature', 'Природа'], ['structures', 'Сооружения']];

const P = (id, name, cat, r, box) => ({ id, name, cat, r, solid: !!box, box });

export const PROPS = [
  P('tires', 'Покрышки', 'obstacles', 0.6, [0.45, 0.45, 0.45]),
  P('block', 'Бетонный блок', 'obstacles', 1.0, [0.32, 0.42, 0.96]),
  P('boulder', 'Валун', 'obstacles', 1.6, [1.2, 0.9, 1.2]),
  P('container', 'Контейнер', 'obstacles', 3.2, [1.22, 1.3, 3.03]),
  P('crates', 'Ящики', 'obstacles', 0.8, [0.55, 0.55, 0.55]),
  P('wreck', 'Остов машины', 'obstacles', 2.2, [0.95, 0.6, 2.0]),
  P('tree', 'Дерево', 'nature', 2.4, [0.3, 3.0, 0.3]),
  P('palm', 'Пальма', 'nature', 2.2, [0.25, 4.0, 0.25]),
  P('cactus', 'Кактус', 'nature', 0.7, [0.25, 1.3, 0.25]),
  P('bush', 'Куст', 'nature', 0.7, null),
  P('rocks', 'Камни', 'nature', 1.2, null),
  P('tank', 'Цистерна', 'structures', 6.5, [4.4, 3.5, 4.4]),
  P('sphere', 'Шаровой резервуар', 'structures', 5.5, [3.9, 4.5, 3.9]),
  P('tower', 'Вышка', 'structures', 2.4, [2.2, 6.0, 2.2]),
  P('pumpjack', 'Станок-качалка', 'structures', 4.4, [4.2, 1.5, 1.3]),
  P('flare', 'Факел', 'structures', 1.2, [0.6, 4.0, 0.6]),
  P('chimney', 'Труба', 'structures', 1.8, [1.4, 6.0, 1.4]),
  P('pole', 'Столб ЛЭП', 'structures', 1.3, [0.2, 4.6, 0.2]),
  P('lamp', 'Фонарь', 'structures', 1.4, [0.2, 3.6, 0.2]),
  P('sign', 'Знак «Опасно»', 'structures', 1.4, [1.3, 1.0, 0.15]),
  P('chevron', 'Знак поворота', 'structures', 0.8, [0.6, 0.9, 0.12]),
];

export const PROP_BY_ID = Object.fromEntries(PROPS.map((p) => [p.id, p]));
