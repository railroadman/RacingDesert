# Track editor asset palette - design

Status: draft for review. Nothing is built yet.

## Intent
The track editor (`src/dev/editor.html`, built 2026-11-30) can shape the road, paint sections and drop ramps, barrels and pickups, but all other scenery is placed automatically by the game per section type. The user wants to build tracks by hand: see every available piece as a picture, pick it with the mouse and put it where they want - bridges, trees, obstacles, barrels, ramps, and ready-made bends and turns.

## What the user asked for (their words, condensed)
- Place assets myself: bridges, trees, obstacles on the track, barrels, ramps, bends and turns.
- See all variants and pick them with the mouse.
- Layout B: a wide palette strip under the canvas with category tabs and an "All" tab.
- Built-in (game-generated) tracks stay as they are; tracks made in the editor get nothing placed automatically.
- Approach A: keep the top-down 2D editor; palette pictures are real renders of the game models.

## Goals
- Every placeable piece is visible in the palette as a picture of the real model, grouped by tabs; "All" shows everything at once.
- Click a picture, click the map: the piece is placed. The picture stays selected for repeated placement; `Esc` drops it.
- Placed pieces can be selected, dragged, rotated and deleted, with undo/redo, like existing objects.
- Editor-made tracks contain only what the user placed (plus road, walls, start line and terrain).
- Placed pieces appear in the game exactly where they were put, cars collide with them, and bots steer around the ones on the road.

## Non-goals
- No 3D editor view (approach C was declined).
- No scaling of pieces, no importing user model files, no terrain editing.
- No change to how built-in tracks look or play.
- No new weapons, cars or game modes.

## Anti-goals (failure even if it "works")
- Built-in desert or neon track changes (look, laps, AI behaviour), or their track.json bytes change.
- Palette picture does not match what appears in the game.
- A piece placed by the user silently moves to a different place in the game, or vanishes.
- Frame rate in the game collapses on a track with a few hundred placed pieces.

## Constraints
- Same stack as the editor: vanilla JS modules, three.js, Rapier, Vite dev plugin; editor stays dev-only.
- Track files stay `src/tracks/custom/<id>.json`; custom tracks without the new data still load.
- Model code is shared between the game and the editor (one catalog), so pictures and game models cannot drift.
- Pure logic (catalog data, anchors, compile, validate, turn presets) keeps working under `node --test`.

## Approaches considered
- **A. 2D top-down editor, palette pictures rendered from the real models (picked).** The editor renders each catalog model once into a small image with an offscreen three.js renderer. New models appear in the palette automatically. Cost: editor start is a couple of seconds slower.
- B. 2D editor with hand-drawn icons. Simplest, but icons drift from the models and every new model needs an icon.
- C. 3D editor with a flying camera. Closest to the game, but effectively a new editor, roughly three times the work, and harder mouse placement.

The palette position was chosen from three mockups: left panel with tabs (A), bottom strip (B, picked), pop-up menu at the click point (C).

## Design

### Palette (bottom strip)
```
+--------------------- canvas: track (top-down) ---------------------+
|            ghost of the selected piece under the mouse             |
+--------------------------------------------------------------------+
| [Turns][Obstacles][Nature][Structures][Barrels/ramps][Pickups][All] |
|  90deg  Hairpin  S-bend  Chicane  Tree  Palm  Cactus  Bridge  ...   |
+--------------------------------------------------------------------+
```
- Replaces the current left tool column's object sub-list; the tools V/P/S/E stay (left column can shrink).
- Each tile: rendered picture + name. Tiles that cannot be used right now are greyed out with a tooltip saying why (for example a hairpin over a straight).
- Selecting a tile switches to a "place" mode; the ghost (footprint + picture) follows the mouse, snapped to the anchor rules below.

### Categories and pieces
- **Turns**: 90deg corner, hairpin, S-bend, chicane (see Turn presets).
- **Obstacles**: tire stack, concrete block, boulder, container, crate stack, car wreck.
- **Nature**: tree, palm (both new models), cactus, dry bush, rock group.
- **Structures**: bridge (desert, with river under it), factory hall tunnel (desert), overpass (neon), storage tank, sphere tank, lattice tower, pumpjack, flare stack, chimney, power pole, street lamp, warning/chevron sign. Bridge, factory hall and overpass are long pieces dragged along the road (they are sections today); the rest are point pieces.
- **Barrels/ramps**: explosive barrel, ramp (existing game objects, unchanged behaviour).
- **Pickups**: the existing pickup types.
- All pieces are offered in both environments (my call; the user did not limit it).

### Placement rules
- Point pieces are anchored like existing objects: nearest road position `(seg, t)` plus a sideways offset, so they follow the road when its shape is edited.
- Offset range: on the road and up to 60 m beyond the road edge (my call).
- Rotation: `R` rotates the selected/ghost piece by 15deg, Shift+wheel rotates freely (my call). Rotation is stored relative to the road direction.
- Pieces cannot be scaled; size variants, if needed, are separate catalog entries.

### Turn presets
A closed loop cannot simply gain a 90deg turn at one spot - the rest of the loop would no longer meet the start. So presets come in two kinds (my call):
- **Local shapes - S-bend, chicane**: inserted anywhere on a straight-ish stretch; entry and exit direction stay the same, the editor replaces the control points over the preset's length.
- **Corner shapes - 90deg corner, hairpin**: applied to an existing bend whose turning angle roughly matches (about 90deg, about 180deg). The editor keeps the straights before and after and rebuilds the bend with the preset's profile. Over a bend that does not fit, the tile is greyed out with the reason.
- Objects, sections and the start keep their anchors; after a preset, everything is re-validated as today and the user can still fine-tune points.

### Auto scenery
- Built-in tracks: unchanged.
- Editor-made tracks (`meta.editor`): the game places no automatic scenery - no refinery or canyon decor, no scattered rocks, bushes, cacti, crates, no neon buildings or street poles. It still builds the road, walls, start line/gantry, terrain, and the structures the user placed.
- Walls along the road stay on editor-made tracks; the wall type per stretch is set as today (my call: without walls cars leave the track).
- The neon road-edge light strip counts as part of the road and stays (my call).
- Consequence: a built-in track opened as a template and saved becomes bare except for road and walls.

### Data
- New list in track.json: `props: [{ type, u, offset, rot }]` (`rot` in radians relative to road direction). Editor model keeps `{ seg, t, offset, rot, type }`, as for barrels.
- Long structures stay sections (`bridge`, `factory`, `overpass`) so existing game code and terrain (riverbed) keep working.
- A shared catalog module lists every piece: id, name, category, picture camera, `create()` for the three.js model, collider shape and size, footprint radius, whether it is solid.

### Game side
- Editor-made tracks: the builders skip automatic scenery and build `props` from the catalog, standing on terrain height.
- Solid pieces get a static collider from the catalog. Pieces on or next to the road are added to the bot obstacle list so the existing avoidance steers around them.
- Many copies of the same piece should share geometry/materials (instancing where it fits) to protect frame rate.

### Validation (additions)
- Error: unknown piece type.
- Warning: solid pieces leave a gap narrower than about 6 m across the road.
- Warning: piece too close to the start grid.

## Left to the builder
- Exact catalog contents within the categories above, model look for tree and palm.
- Picture render size, caching of pictures, ghost look.
- Corner-fit tolerance for turn presets and exact preset geometry.
- Collider shapes per piece, which pieces count as "near the road" for bots.
- Prop count at which the game needs instancing, and a warning threshold in the editor.

## Calls I made (not from the user)
1. Offset range up to 60 m beyond the road edge.
2. `R` / Shift+wheel for rotation; no scaling.
3. All pieces available in both environments.
4. Turn presets split into local shapes and corner shapes, with non-fitting tiles greyed out.
5. Walls and the neon edge strip stay on editor-made tracks.
6. Long structures remain sections dragged along the road.
7. New tree and palm models.
