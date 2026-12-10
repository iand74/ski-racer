# Ski Racer · Ski Cross

A 3D, mobile-friendly **ski cross** racing game built with three.js. Race a heat of four down a 1 km Olympic-style course with banked turns, rollers and kickers, against the CPU or **up to 4 people on the same home network**, by day or **at night under floodlights**.

**Play:** https://iand74.github.io/ski-racer/

## Controls

| | Touch | Keyboard |
|---|---|---|
| Carve | Drag left / right | ← → |
| Tuck & charge | Hold | Space or ↓ |
| Pop (ollie) | Release | Release Space |
| Backflip (air) | Double-tap | ↑ |
| 360 (air) | Swipe | ← / → |
| Grab (air) | Two fingers | G or Shift |

Hold through the countdown for a faster start. Tuck on straights, carve into the banks, and in someone's slipstream you'll draft them. Tricks earn style points and build a combo (land with skis straight to keep it), but land a trick short and you'll wipe out. Places are decided by time only.

## Multiplayer at home

GitHub Pages is static, so there's no game server. Games are found and relayed through a free public MQTT broker over secure WebSockets (EMQX, with HiveMQ and Mosquitto as fallbacks):

* Everyone on the same Wi-Fi shares a public IP. The game hashes it (the IP itself is never sent), so **only games on your network appear in the list**.
* One person taps **Host a game**, and the others tap **Join**. Up to **4 players**; CPUs fill any empty places so it's always a 4-racer heat.
* If a game doesn't appear (for example one phone is on mobile data), open *Use a room code* and have everyone type the same word.
* Each player simulates their own skier and sends 15 updates a second. The host also runs the CPUs. Start times are synchronised to the host's clock.

## Updates

Every time the game opens it checks GitHub Pages for a newer version (`sw.js`: a service worker that revalidates each
file with the server, which costs only a quick "not modified" when nothing changed). New code is picked up on that
same load, and a race in progress is never interrupted. After one visit the game also opens offline, from the cache.
The menu shows the version from `version.json`. Bump it with `tools/bump-version.sh 1.2.0` when you release, and
players will see *"Updated to version 1.2.0"*.

## Tech

* three.js r187 (vendored in `vendor/three`, ES modules + import map, no build step)
* Mixamo **X Bot** (`models/Xbot.glb`, from the three.js examples), dressed procedurally:
  the torso and legs are reshaped toward garment cross-sections, then a `MeshPhysicalMaterial`
  `onBeforeCompile` shader colours body regions (jacket, chest stripe, zip, cuffs, knee panels, gloves) and
  adds quilting bump, with sheen and clearcoat for nylon
* Modelled gear attached to bones: helmet, mirrored iridescent goggles, buckled boots, shaped skis with sidecut and a canvas topsheet, poles
* Aim-IK-lite posing (carve, tuck, grab, landing, crash) and fists curled around the poles
* World: track ribbon with banks, berms and dye lines; heightfield terrain; instanced snowy pines; ridged-noise mountain ring;
  gradient sky with stars and aurora; floodlight towers with baked light pools, nearest-tower spotlights and bloom at night
* Physics in track space at 120 Hz: gravity along the slope, drag (tuck vs. upright), carving and skid friction, banked-turn
  drift, ballistic airtime off lips and rollers, landing impact, collisions and drafting

```
index.html  css/  js/ (main, course, world, skier, racer, input, audio, net)
models/  sounds/  icons/  vendor/  tools/ (headless test & screenshot scripts)
```

## Running locally

Any static server works, e.g. `python3 -m http.server`, then open http://localhost:8000.

`tools/` has the headless checks used during development: `sim.mjs` (race physics in node), `shot.py` / `game.py`
(Playwright + SwiftShader screenshots), and `mp.py` + `broker.mjs` (two-browser multiplayer test against a local broker:
add `?broker=ws://localhost:8888&netid=test` to the URL).

## Credits

* X Bot character © Adobe Mixamo (via the three.js examples)
* Sounds: Kenney (CC0), see `sounds/README.md`
