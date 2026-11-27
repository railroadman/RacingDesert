# Боевые гонки в пустыне — Контекст (для разработчика / AI-агента)

## 1. Ключевые файлы

### Уже есть
| Путь | Что это |
|---|---|
| `SPEC.md` | Полная спецификация (единственный источник требований) |
| `TASK.md`, `prompt.md` | Исходная постановка и стек |
| `concepts/race.png` (= `race2.png`), `concepts/race3.png`, `concepts/car.png` | Визуальные эталоны. В `race3.png` игнорировать обвязку YouTube/стрима |
| `track.json` | Геометрия трассы (заморожена). 23 точки, длина 1101.21 м, `start.u = 0.03` |
| `scripts/gen-track.mjs` | Генератор `track.json` (`npm run gen-track`) |
| `scripts/track-analyze.mjs` | Анализ кривой: длина, мин. радиус, зазоры |
| `scripts/shot.mjs` | Скриншот страницы через установленный Chrome: `node scripts/shot.mjs <url> <out.png> [waitMs] [w] [h]`, ждёт `window.__ready`, env `SHOT_EVAL` |
| `scripts/crlf.mjs` | Перевод файлов в CRLF (правило проекта) |
| `src/render/Renderer.js` | Рендерер, сцена, свет, туман, тени, композер |
| `src/dev/stage.js`, `src/dev/stage-demo.html` | Превью-стенд с игровым рендером (для визуальной разработки модулей) |
| `src/gfx/palette.js` | Палитра + `RACERS` (имена, цвета, тип машины, характер) |
| `src/gfx/canvasTex.js` | PRNG, value-noise/fbm, `makeCanvasTexture`, `fillPixels` |
| `package.json` | скрипты `dev`, `build`, `gen-track`, `test` |

### Предстоит создать (SPEC §4)
`index.html`, `src/main.js`, `src/core/{Game,Input,debug}.js`, `src/render/CameraRig.js`, `src/track/{Track,TrackBuilder}.js`, `src/world/{Terrain,TrackMemory,Barrels,Pickups,Wrecks}.js`, `src/world/props/{trackside,textures,industrial}.js`, `src/physics/Physics.js`, `src/vehicles/{Car,CarModel}.js`, `src/ai/AIDriver.js`, `src/weapons/Weapons.js`, `src/race/RaceManager.js`, `src/fx/{Effects,fxTextures}.js`, `src/ui/{HUD,Minimap,Speedometer,Screens,icons}.js`, `src/ui/hud.css`, превью `src/dev/{cars,props,industrial,fx,hud}.html`, `tests/{track,physics}.test.mjs`.

## 2. Фрагменты кода

### Построение кривой трассы (обязательно идентично везде)
```js
import track from '../../track.json';
const curve = new THREE.CatmullRomCurve3(
  track.points.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
curve.arcLengthDivisions = track.curve.arcLengthDivisions; // 4000
const p = curve.getPointAt(u);          // u = доля длины дуги
const t = curve.getTangentAt(u);
const right = new THREE.Vector3(-t.z, 0, t.x); // offset > 0 — справа по ходу
```
Секции с `from > to` пересекают `u = 0` — учитывать wrap.

### Текущий конвейер постобработки (`src/render/Renderer.js`)
```js
composer.addPass(new RenderPass(scene, camera));
composer.addPass(n8ao);                     // N8AOPostPass: radius 2.6, intensity 3, тёплый цвет, halfRes
composer.addPass(new EffectPass(camera, bloom, tilt, hueSat, bc, vignette, tone)); // tone = ACES_FILMIC
composer.addPass(new EffectPass(camera, smaa));
```

### Желаемое: применение сил к машине (Rapier 0.21)
```js
// НЕ так (addForce накапливается между шагами):
body.addForceAtPoint(f, p, true);
// А так — одноразовый импульс на шаг:
body.applyImpulseAtPoint({ x: f.x * dt, y: f.y * dt, z: f.z * dt }, p, true);
// raycast: результат hit.timeOfImpact (не toi)
const hit = world.castRay(ray, maxToi, true, undefined, groups, undefined, body);
```

### Желаемое: «память трассы» в материале
```js
mat.onBeforeCompile = (sh) => {
  sh.uniforms.uMem = { value: memory.texture };
  sh.uniforms.uMemBounds = { value: new THREE.Vector4(minX, minZ, sizeX, sizeZ) };
  // vertex: varying vMemWorld = (modelMatrix * vec4(position,1)).xyz
  // fragment после map_fragment:
  //   vec4 m = texture2D(uMem, (vMemWorld.xz - uMemBounds.xy) / uMemBounds.zw);
  //   if (abs(vMemWorld.y) < 2.5) diffuseColor.rgb = mix(diffuseColor.rgb, m.rgb, m.a);
};
```

### API модулей
Точные сигнатуры: машины — SPEC §8.1, FX — §13, HUD — §14, пропсы и промышленные объекты — в промптах агентов (сохранить в задачах фазы 1, см. tasks.md).

## 3. Жёсткие ограничения

- **Версии:** three 0.187 (не обновлять: `postprocessing` 6.39 требует three `< 0.188`), postprocessing 6.39.6, n8ao 2.1.0, three.quarks 0.18.0, gsap 3.15.1, @dimforge/rapier3d-compat 0.21.0, vite 8.3.8, playwright-core 1.65.1.
- three 0.187: `PCFSoftShadowMap` удалён → `PCFShadowMap`; `THREE.Clock` устарел → `THREE.Timer`.
- Rapier: `await RAPIER.init()`; поле попадания луча — `timeOfImpact`; силы через импульсы.
- `renderer.toneMapping = NoToneMapping` — тонмаппинг только в `ToneMappingEffect`. У N8AO `gammaCorrection = false` (не последний проход).
- Координаты: метры, y вверх, x — восток, z — юг; камера: север (−z) вверху экрана; машина носом в +Z, вправо = −X.
- Сеть: разрешены только `npm install` и localhost (dev-сервер `http://127.0.0.1:5173`). Никаких CDN/Google Fonts.
- Все новые текстовые файлы — **CRLF** (`node scripts/crlf.mjs <пути>`); существующие — сохранять их окончания строк.
- Коммиты делает только пользователь. Проект не под git.
- Ассеты только процедурные; свои имена/арт (не копировать чужие игры).
- Производительность: 60 FPS цель, ≥ 50 FPS минимум (1080p, high), режим `?q=low`.

## 4. Состояние окружения

- Dev-сервер Vite запускался в фоне на `127.0.0.1:5173` (при новой сессии — запустить заново: `npm run dev`).
- Конвейер скриншотов проверен: `.shots/stage-demo.png` (кадр за ~3 с, GPU через ANGLE/D3D11).
- Наблюдение по картинке стенда: слишком насыщенный оранжевый — сатурация снижена до −0.12, tilt-shift ослаблен (focusArea 0.78). Финальная цветокоррекция — на фазе верификации.
- 5 агентов-исполнителей фазы 1 были запущены и **остановлены** по запросу пользователя до появления файлов (частичных результатов нет).

## 5. Приложение: API модулей Phase 1, не описанные в SPEC

### `src/world/props/textures.js`
```js
getRoadTextures() => { dirt:{map,roughnessMap?,normalMap?}, concrete:{...}, shoulder:{map} } // dirt тайл 8 м, concrete — плиты 4×4 м
getSandTexture(), getRockTexture(), makeCheckerTexture(cols, rows)
```
### `src/world/props/trackside.js` (instanced, мировые координаты)
```js
createTireStacks([{x,z,rotY?,height?:2|3|4,striped?}]), createJerseyBarriers([{x,z,rotY}]) // блок 2 м
createBoulders([{x,z,scale,rotY,seed?}]), createPebbles(list), createCacti(list), createDryBushes(list)
createSign(lines, {width?,height?,style?}), createChevronSign('left'|'right'), createFence([[x,z]...], {height?})
createBoomBarrier({length?}), createStartGantry(width)
createBarrelModel(), createBarrelDebris() => [{mesh, halfExtents}]
createPickupCrate('rocket'|'mine'|'ammo'|'repair'|'nitro'), createRocketModel(), createMineModel() => {group, light}
createCraterRim(seed), createCarHulk(seed), createDecorBarrels(list), createCrates(list)
```
### `src/world/props/industrial.js` (локальные координаты)
```js
createTrussBridge({length, roadWidth=16, trussHeight=2.6, gapDepth=7})   // фермы при x=±(roadWidth/2+0.6), без полотна
createFactoryHall({length=78, innerHalfWidth=13, height=10}) => {group, shadowRoof, lights} // |x|<9.2 свободно (дорога)
createLatticeTower({height}), createDistillationColumn({height,radius}), createStorageTank({radius,height}), createSphereTank({radius})
createPipeRack([[x,z]...], {height, pipes}), createPumpjack() => {group, update(dt)}, createFlareStack({height}) => {group, flameAnchor}
createContainer({color}), createPowerPole(), createChimney({height}) => {group, smokeAnchor}
```

## 6. Заметки интеграции (из отчётов агентов и ядра)

**Машины (`src/vehicles/CarModel.js`)** — API как в SPEC §8.1. `wheels[i].spin` — сам меш колеса (ребёнок pivot). ~9 мешей на машину. `setGhost(alpha<1)` подменяет материалы на прозрачные копии, дёшево каждый кадр. Превью: `src/dev/cars.html?anim=1`.
- ⚠ Выхлопы `exhausts[]` повёрнуты `y = π`: их локальная +Z смотрит из трубы (назад). А `fx.nitro(obj)` излучает вдоль **мировой −Z объекта** → пламя пойдёт вперёд. При интеграции добавить дочерний Object3D с `rotation.y = π` к каждому выхлопу и передавать его в `fx.nitro`.

**FX (`src/fx/Effects.js`)** — API как в SPEC §13; `flare(pos)` возвращает handle; есть `fx.particleCount`; `rocketTrail/nitro/damageSmoke` сами останавливаются при удалении объекта из сцены. 8 общих слоёв в одном `BatchedRenderer` (~7 draw calls), ~6000 частиц лимит. Сортировка дыма рассчитана на фиксированную камеру (наклон 64°, север вверху). Ветер +x 2.4 м/с. Слабое место: маленькие огни (scale 0.6–0.7) похожи на свечки; кольцо ударной волны бледное.

**HUD (`src/ui/HUD.js`)** — API как в SPEC §14, плюс `dispose()`. `trackPolyline` — передавать ~400 точек кривой. В `notify(html)` имена оборачивать в `<b>` (жёлтые). Колбэки меню/паузы/итогов сами закрывают экран; Enter = старт/продолжить/рестарт; **Esc HUD не слушает — обрабатывать в Game**. Баннеры/отсчёт вне in-race слоя (`setVisible(false)` их не прячет). Размеры панелей взяты по race3 (крупнее, чем в SPEC). Превью: `src/dev/hud.html?bg=concept`.

**Ядро** — `Car.preStep(dt)` → `physics.step()` → `car.postStep(dt)`; `car.impactDV` — горизонтальный «неожиданный» Δv шага (урон от столкновений). `car.controls` заполняется `Input.apply()` или ИИ. `car.isCar` нужно выставить `true` (Weapons проверяет `owner.isCar`). Владельцы коллайдеров: `{type:'ground'|'wall'|'barrier'|'ramp'|'barrel'(barrel)|'wreck'|'debris'}` или сам объект Car. `Weapons` ожидает у game: `scene, physics, cars, state, fx, memory, barrels.damage(barrel, amt, attacker), damage(car, amt, attacker, cause), explode(pos, {radius, damage, impulse, attacker, scale, crater, cause})`.
- `TrackBuilder` использует `trackside.js`/`textures.js`/`industrial.js` строго по API из §5; даёт `group`, `animated[]` (качалки), `flareAnchors[]`, `smokeAnchors[]`.
- `TrackMemory`: `skid()`, `crater()`, `scorch()`, `oil()`, `bulletMark()`, `flush()` раз в кадр до рендера, `reset()` при рестарте, `patch(material)` для материалов земли.
- Терраин считает расстояние до трассы для ~63k вершин (оценка 0.5–1 с при загрузке) — при необходимости оптимизировать.

### Ловушки, найденные в Phase 5 (2026-11-27)
- `TrackBuilder._ribbon`: треугольники обязаны быть CCW сверху (front face up), иначе лента отсекается; UV — в метрах, текстуры дороги уже несут `repeat = 1/tile`.
- Рельеф в коридоре дороги = −0.12 (ниже ленты 0.02), выход к рельефу 10.5–15 м; дорожные материалы с polygonOffset.
- Высокие объекты (>15 м) южнее дороги нависают над ней в кадре (камера север-вверх, ~0.5 м сдвига на метр высоты).
- Скорость удара считать по скоростям ДО шага физики: `car._vBefore`, `barrel.vPrev`.
- Задержки в игровой логике — только через `game.timed` (не setTimeout): чистится при рестарте, стоит на паузе.
- Циклы по `weapons.mines` должны переживать удаление элементов цепной реакцией (`if (!m) continue`).
- Пулемёт: луч с высоты корпуса (`body.y + 0.3`), трассер — от ствола.

### Ловушки, найденные в раунде 2 (2026-11-27, сессия 2)
- Баланс урона проверять пробой полного заезда (`.superpowers/review/raceprobe.mjs`): после фикса прицела пулемёт при 3 урона/выстрел убивал за 2.7 с. Сейчас `MG_DAMAGE = 1.5`, ИИ молчит первые 3 с, ракеты ИИ — только по целям дальше 12 м (иначе подрыв самого себя).
- Таблички и прочие плоские щиты ставить лицом к камере (`rotation.y ≈ 0`, +Z = юг); по курсу трассы их часто видно ребром.
- Визуальный радиус колеса (0.46) больше физического (0.42) намеренно — не «чинить» через `CAR_DIM.wheelRadius`, это меняет физику и тесты.
- Предупреждение `X3595 gradient instruction used in a loop` — от компилятора D3D (ANGLE), не ошибка.
- Tilt-shift: полоса резкости следует за машиной игрока (`Renderer.setFocusY`, вызывается из `Game.render`); при смене камеры/look-ahead не возвращать фиксированный `offset`.
- Физика машины: предел поворота ≈ `muFront·g` (передняя ось насыщается первой), `muRear` держать чуть ниже `muFront`, иначе срыв в занос. ИИ (pure pursuit) чувствителен к `steerRate`/инерции — после правок `CAR_PARAMS` гонять `.superpowers/tune/stuckprobe.mjs` и `npm test`.
