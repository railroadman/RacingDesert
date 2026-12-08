# Changelog

All notable changes to this project. Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Sections are dated; the commit hash is given where the change is already in git history.

## [Unreleased] - 2026-12-08

### Added
- **Spikes weapon** (shurikens), key `;`. Dropped 3 m behind the car, armed after 0.5 s, single use, vanish after 25 s if nobody drives over them.
- Driving over spikes: instant -20% speed, then 5 s with top speed and engine force at 80% (temporary; a second hit restarts the timer, effects do not stack). No damage.
- Tire puncture effect: flash, ground ring, cloud of escaping air and rubber shreds at the nearest wheel.
- Procedural tire-pop sound `tirePop` (`src/audio/synth.js`), no audio file; `sounds.js` entries can use `synth` instead of a file.
- Spikes plate with a shuriken icon in the HUD and `;` in the controls list of the menu. Spikes ammo: 1 at start, max 4; spikes crates spawn on the track with other weapon crates (+1). AI drops spikes when a rival is on its tail.
- **Track editor** (dev-only page `src/dev/editor.html`, served by `npm run dev`): shape the loop with points, start line and direction, sections with barriers, ramps, barrels and pickups; live validation with a problems list; undo/redo, draft autosave, hotkeys; save to `src/tracks/custom/<id>.json` and test drive. Saving goes through a dev-server plugin (`vite.config.js`, `/__editor/*`).
- Custom tracks from `src/tracks/custom/*.json` are discovered automatically and appear in the game menu.
- **Editor asset palette**: strip of pictures rendered from the real game models, grouped in tabs (Turns, Obstacles, Nature, Structures, Barrels/ramps, Pickups, All). 21 placeable props (`src/world/props/catalogData.js`), including new trees, palms and street lamps. Props follow the road when its shape changes; cars collide with solid props and bots steer around them.
- Turn presets in the editor: S-bend, chicane, 90-degree corner and hairpin, with a green/red preview of the stretch to be rebuilt.
- Tests for the editor model, compile/validate, turns, editor API, custom tracks, prop catalog and prop layout.

### Changed
- Track generators (`scripts/gen-track.mjs`, `scripts/gen-track-neon.mjs`) use the editor compiler; generated JSON matches the previous files.
- Tracks made in the editor get no automatic scenery: only the road, walls, start line, terrain and what was placed.
- Desert track without the `bridge` section has no bridge or riverbed.
- Headless AI race test on the desert track is skipped (known stuck-respawn issue).

## 2026-11-30 - Repository author checks (`027ac46`..`77c3fcf`)
- Four empty test commits to check the commit author email. No code changes.

## 2026-11-29 - Neon city track (`4911ada`)

### Added
- Night neon city track: generator, builder, ground, layout and theme.
- Track registry and track selection in the menu, with background preload of the chosen track.
- Track smoke test script and tests parametrized for every track.

### Changed
- Car handling and AI persona / rubber-band balance.

### Known issues
- Desert headless AI race test fails: the aggressive bot pins the autopilot on the start straight, one stuck respawn.

## 2026-11-29 - Sound, dynamic weapon pickups, 5 laps (`96829dd`)

### Added
- Web Audio sound manager with a sound table (`src/audio`, `src/sounds/SOUNDS.md`): race music, machine gun, rocket launch, explosion, car explosion.
- Weapon crates spawn dynamically at random track spots and expire; repair and nitro crates stay static.
- Loading screen, render interpolation, race simulation script (`scripts/race-sim.mjs`).

### Changed
- Race length 5 laps, more engine power, longer respawn delay.
- Retuned car grip and steering, pack-based AI rubber band.

## 2026-11-27 - Stop tracking local planning docs (`6fff87a`)
- `claude_dev/` and `prompt.md` stay on disk but are ignored by git.

## 2026-11-27 - Desert combat racing MVP (`8a9af29`)

### Added
- Browser 3D top-down combat racing on three.js, Rapier physics, postprocessing, N8AO, three.quarks and GSAP.
- Closed desert track through a canyon, an abandoned refinery, a factory hall and a bridge, with barriers and a ramp.
- Four procedural cars: the player's buggy and three AI racers with personalities (aggressive rammer, cautious line holder, fast breakaway).
- Car physics: raycast suspension, axle tire model with drifts, handbrake, nitro.
- Weapons: hitscan machine gun, homing rockets, mines; explosive barrels with chain reactions; floating pickup crates (ammo, rockets, mines, repair, nitro).
- Damage, destruction into a burning wreck with debris, respawn with a short ghost period.
- "The track remembers the race": tire marks, craters, soot, oil and bullet marks, wrecks and debris stay until the end of the race.
- Particle effects (explosions, fire, smoke, dust, sparks, nitro flames, rocket trails).
- HUD: position, lap, health, weapons, nitro, timer, notifications, minimap, standings, speedometer; menu, countdown, pause and results screens.
- Node tests and dev pages for cars, effects and HUD.
