# Sounds

Source of truth in code: `src/audio/sounds.js` (id, file, bus, volume, loop, maxDist). Update both when adding a sound.

| ID | File | Type | Trigger | Where in code | Volume | Loop | Max dist (m) | Status |
|---|---|---|---|---|---|---|---|---|
| `bgRace` | `bg_race.mp3` | music | Race start (countdown); fades out 2 s when the player finishes; paused with the game | `Game.startRace`, `Game.onFinish`, `Game.pause/resume` | 0.35 | yes | - | done |
| `machineGun` | `machine_gun.wav` | sfx | Any car holding fire MG; loop stops 0.15 s after last shot | `Weapons._fireMG` -> `audio.hold` | 0.5 | yes (held) | 90 | done |
| `rocketLauncher` | `rocket_launcher.wav` | sfx | Rocket launched | `Weapons._fireRocket` | 0.8 | no | 110 | done |
| `explosion` | `explosion.wav` | sfx | Barrel, mine or rocket explosion | `Game.explode` | 0.9 | no | 130 | done |
| `carExplosion` | `car_explosion.wav` | sfx | Car destroyed | `Game.destroyCar` | 1.0 | no | 160 | done |
| `tirePop` | synth (`src/audio/synth.js`) | sfx | Car drives over spikes: crack + thump + air hiss | `Weapons._puncture` | 0.8 | no | 80 | done |

Positional sfx fade quadratically with distance from the player car; `Max dist` 0/`-` = non-positional.

## Not yet added

| Idea | Trigger |
|---|---|
| Engine | per car, pitch by speed |
| Mine drop / arm beep | `Weapons._dropMine` |
| Pickup | `Pickups` |
| Collision / ram | `Game._contact` |
| Nitro | `car.nitroActive` |
| Countdown beeps / finish jingle | `HUD.countdown`, `Game.onFinish` |
| UI click | menu buttons |
