# Night neon city track - design

Status: draft for review. Nothing is built yet.

## Intent
Add a second, brand-new race track: a modern city at night, drenched in neon. The current desert track stays and the player can pick either one. The user wants the night city to feel visually different from the desert, not like a re-skin.

## What the user asked for (their words, condensed)
- Night track with neon lighting along both sides of the road.
- Poles that light the road.
- Skyscrapers visible in the background on both sides; a modern city, everything in neon lights.
- A new track layout (not the desert layout re-skinned).
- Architecture option A: tracks as modules with a track choice in the menu.

## Goals
- Second track playable end to end: menu choice, countdown, race, 5 laps, results.
- Night look: dark sky, fog, glowing neon edges, lit road, lit skyscrapers, neon signs.
- Desert track and all gameplay (weapons, pickups, barrels, AI, ramps, audio) keep working unchanged.
- Adding a third track later is mostly adding data + a theme + a builder.

## Non-goals
- No new vehicles, weapons or game modes.
- No rain, traffic, pedestrians or day/night cycle.
- No change to physics or car handling.
- No editor tool for tracks.

## Anti-goals (failure even if it "works")
- Looks like the desert track with a dark filter.
- Frame rate clearly worse than the desert track (many real lights, thousands of separate meshes).
- Desert track regresses (look, laps, AI behaviour).
- AI cars get stuck or leave the road on the new layout.

## Constraints from the current code
- `Game.js` imports `track.json` directly; `Renderer.js` hard-wires the daytime `PALETTE` (fog, hemisphere light, sun, AO tint).
- `Track.js` and `colliders.js` are pure logic (run in Node); barriers sit at `BARRIER_OFFSET` = 8.6 from the centre line, track width is 16.
- `TrackBuilder.js` and `Terrain.js` are desert/industrial specific (sections: refinery, factory, bridge, canyon, jump).
- Tests (`tests/track.test.mjs`, `tests/race.test.mjs`) read `track.json` directly. Two tests already fail today: `laps` expects 3 laps (track now has 5) and `headless AI race` expects the "fast" driver to have the best lap.
- Menu is `HUD.showMenu(racers, onStart)`; minimap is built from the track polyline, so it adapts automatically.
- Project line endings are CRLF.

## Approaches considered
- **A. Tracks as modules + menu choice (chosen by the user).** A registry describes each track: data, theme, builder. Pros: desert untouched, easy to add more. Cons: a refactor of the places that read `track.json` and `PALETTE` directly.
- B. Replace the desert track with the city. Faster, but loses the desert and forces test/AI retuning. Rejected.
- C. Separate copy of the game for the city. Double maintenance. Rejected.

## Design (my calls unless marked as user's)
### 1. Track registry
`src/tracks/index.js` exports `TRACKS = { desert: {...}, neon: {...} }`, each with `{ id, name, data, theme, createBuilder }`.
- desert: existing `track.json`, desert theme, existing `TrackBuilder` + `Terrain`.
- neon: `src/tracks/neon/track.json` (generated), neon theme, new `NeonCityBuilder` + a simple city ground plane.
`Game` takes a track id (`?track=neon` flag, default from `localStorage`, fallback `desert`) and uses the registry instead of the direct import.

### 2. Track selection (my call)
Menu gets a two-card choice "Пустыня / Ночной город". Choosing a track saves it and reloads the page with `?track=<id>`. Reload avoids tearing down and rebuilding the scene at runtime.

### 3. Theme
A theme is plain data: background and fog colour and range, hemisphere colours and intensity, directional (moon) colour and intensity, AO tint, bloom strength, exposure. `Renderer` reads it instead of `PALETTE`. Desert theme = current values, so desert looks the same. Desert-only props keep using `PALETTE`.

### 4. Night city look
- Road: dark asphalt, dashed lane line, subtle wet reflection feel via roughness.
- Edge neon: emissive strips along both barriers; colour changes per section (magenta, cyan, amber). Bloom makes them glow.
- Barriers: low concrete blocks with an emissive top strip (same colliders as now).
- Poles: street lamps every ~25 m on both sides; each has an emissive head and an additive light-pool quad on the road. No real light per pole.
- Player car: two real spot lights (headlights) and a faint under-glow. Total real lights stay small and constant.
- Skyscrapers: instanced boxes (a few geometry variants), heights about 40-180 m, set back at least 25 m from the road and not overlapping it, sharing one window texture with emissive lit windows; a far layer of dark silhouettes for depth.
- Neon signs: emissive planes on building faces in a handful of colours and shapes.
- Sky: dark gradient with a faint city glow near the horizon.

### 5. Track layout (my call, to be tuned by playing)
Closed loop about 1.1-1.3 km, built from about 20 control points in a new script `scripts/gen-track-neon.mjs` (same output format as `track.json`). Street-grid feel: long straights joined by sharp but drivable corners, one hairpin, one overpass section over a cross street, one jump ramp, a start/finish straight with the gantry. Width 16, barriers at 8.6, start grid, checkpoints, 5 laps, pickup spots and barrels placed the same way as the desert track.

### 6. AI and gameplay
No logic changes planned. AI reads only track data, so it should drive the new layout; this is verified by a headless race on the new track.

### 7. Tests
- Track and race tests run for every track in the registry.
- The `laps` test reads the lap count from the data instead of assuming 3.
- The "fast has the best lap" assertion is a known failing test unrelated to this work; it is not fixed here unless the user asks.
- A headless AI race on the neon track: all cars finish 5 laps, no stuck respawns, nobody leaves the road.

## Left to the builder
Exact colours and palettes, building counts and size distribution, sign shapes and texts, lamp spacing, final control points of the loop, and the section names. Plan and progress files follow the project's usual `claude_dev/active` convention.

## Open points for the user
1. OK to switch tracks via menu card + page reload (rather than live switching)?
2. OK that the hairpin/overpass/jump layout is my first guess and will be tuned after you drive it?
