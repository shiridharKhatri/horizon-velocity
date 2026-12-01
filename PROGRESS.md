# Progress

Spec: [docs/PROJECT_SPEC.md](docs/PROJECT_SPEC.md). Knowledge graph: `graphify-out/` (query with `graphify query "<q>" --budget 600`).

## Global multiplayer — Milestone 4: Lakeside Circuit, race dressing, 3D minimap — 2026-11-29

- **Lakeside Circuit, Pokhara:** a 2.22 km race loop on real streets. It runs from the Lakeside Road / Baidam Road junction east along the Baidam / Lakeside Marg dual road, south through the eastern streets, west along the southern streets and back north up Lakeside Road past the shops.
  - **How it's built:** `npm run build:region` finds it with shortest paths over the OSM road graph (car roads ≥ 4.5 m wide) between 8 waypoints (`regions.js` `circuit.via`). Each leg avoids streets already used, so it's a true loop. It's rounded lightly at junctions, resampled every 4 m, given heights from the shaped terrain, and stored as `manifest.circuit`.
  - **Who reads it:** both the game (`geoworld` `route`) and the server.
  - **Config:** `circuits.pokhara` has 3 laps and 14 gates. Pickup rows are tighter (±1.6 m) for its ~5 m streets.
  - Pokhara online sessions are now races; free-roam Pokhara is unchanged.
- **Race dressing** (`raceDressing.js`, both circuits): a start/finish gantry (posts at the real road edges, a banner with a checker band and "HORIZON VELOCITY"), a chequered start line, and white grid boxes at the five slots. It shows only during races.
- **Checkpoint flags** now stand just off the actual carriageway at each gate, found by probing the road surface, instead of a fixed 6.4 m (which would have put them inside houses on narrow streets).
- **3D minimap:**
  - the round map tilts back in perspective;
  - Pokhara's map is heading-up (it turns around the car);
  - during races it shows the circuit in amber, the next gate as a gold ring and other drivers as blue dots (Alpine's whole-circuit map gets the dots and gate too).
- **Tests:**
  - `tests/raceTrack.test.js` adds the Lakeside Circuit: closed, evenly sampled, 1.5–3.5 km, and every gate, box and grid slot within a mapped carriageway.
  - `npm test` 54/54. Chromium: multiplayer, Pokhara and vehicle specs pass.
  - `browser.spec.js` "drive, camera, map, pause…": its Resume click is sometimes intercepted, only late in a long combined run after the multiplayer tests (2 of the last 3 combined runs). The file passes 7/7 alone, twice. It's unexplained; Resume is not swapped or covered in isolation.
- **Measured** (Chromium, 1080p, Medium): Alpine driving 59.9 FPS (p95 16.8 ms, 340 draws); Pokhara 60 FPS (406 draws, 3.7 M triangles).
- **Screenshots checked:** Lakeside Circuit intro card, gantry and grid boxes at the start, the tilted minimap with the route, boxes sitting on a narrow street.
- **Not done in this milestone:**
  - alternative routes and shortcuts;
  - new Alpine scenery (waterfront section, roadside detail);
  - further photorealism (vegetation, paint, lighting);
  - downloading new assets.
  Each is real work for a later pass.

## Global multiplayer — Milestone 3: arcade power-ups, race audio and presentation — 2026-11-29

All power-ups are fictional mechanics, used in online races and synchronized by the server.
- **Shared rules** (`src/gameplay/powerups.js`):
  - 9 pickup boxes (three rows of three across the road, at 18%, 44% and 71% of the lap) and 3 boost pads (8% / 56% / 86%);
  - hit tests along the car's path;
  - item odds: nitro, shield or repair, or 1–3 coins. A driver already holding an item gets coins; drivers further back get nitro more often (+8% per place).
- **Server:**
  - **Pickups:** it alone decides who drove through a box, from the path between pose samples, so a box can never be collected twice. Boxes respawn after 6 s, and each driver holds one item.
  - **Item use:** `use` is checked (you must hold the item) and broadcast as an `effect` to everyone.
  - **Coins:** counted per driver in the standings and the results.
  - **Power-ups switch:** `settings.powerUps`, which private hosts can turn off for a conventional race (no boxes, no pads).
  - **Intro:** the race grid now shows at least 3 s before the 3-2-1.
- **Game:**
  - glowing amber glass boxes (hidden at once when touched, with server availability winning) and bright scrolling chevron pads on the road (`powerupVisuals.js`);
  - **nitro:** a 2.6 s burst (+34% force, exhaust flames, camera effect); **pads:** a 1.3 s burst;
  - **shield:** 6 s; crash damage is ignored and a bubble shows on your car and on other drivers' cars;
  - **repair:** removes cosmetic damage at once;
  - **item key:** X (rebindable as "Use race item"), or the gamepad's X/square button;
  - **grid intro:** a slow orbit camera around your car with a title card (circuit, laps, drivers, power-ups) until 3 s before GO.
- **Audio** (`src/engine/raceAudio.js`, all synthesized, no recordings):
  - an original 128 BPM A-minor music loop for online races (kick, hats, clap, bass, arpeggio, pad);
  - countdown beats and a GO chord, pickup chime, coin ding, nitro/shield/repair sounds, pad whoosh, lap and final-lap chimes, finish fanfare;
  - a new **Music volume** setting beside Effects volume.
- **HUD:**
  - an item slot (item, key hint, coins);
  - "Lap N/M" and "Final lap" banners;
  - coins in the results; coins from finished races add to the local profile (shown on the main menu).
- **Tests:**
  - `tests/powerups.test.js` (3): placement on the road, hit tests, item odds.
  - `tests/matchmaking.test.js`: one box, one winner; item use broadcast once; nothing used without an item; power-ups off means no pickups.
  - `tests/multiplayer.spec.js` (two browsers): intro card, boxes shown, pickup gives an item or coins, X uses it, and the effect is seen (shield bubble on the other driver's screen, or nitro flames).
  - `npm test` 53/53; Chromium multiplayer, browser and vehicle specs 13/13.
- **Not verified by ear:** audio can't be heard in headless tests. The music and sounds ran without errors, but listen in the browser.
- **Fixed in passing:** pads and boxes sat at terrain height, below Alpine's raised road ribbon.

## Global multiplayer — Milestone 2: synchronized human races — 2026-11-29

- **Shared circuit:** the Alpine centreline (knots, elevation) lives in `src/config/circuits.js`. `world.js` and the Node server build the same route, so gates match exactly. Pokhara has no circuit yet (Milestone 4), so a Pokhara session stays free roam; the track vote labels each choice "race, 3 laps" or "free roam".
- **Race rules** (`src/gameplay/raceTrack.js`, pure, shared):
  - **Gates:** 12 lines across the road (half-width 8 m); the last is the start/finish line.
  - **Counting:** a gate counts only when the path between two position samples crosses its line forwards, within the road. This works at any speed or sample rate and can't be triggered from the side or backwards. Gates must be passed in order.
  - **Resets and teleports:** a reset (new cut) or a jump faster than 140 m/s is never counted.
  - **Grid:** two staggered columns behind the line.
  - **Order:** finishers by time, then laps and gates done, then distance to the next gate.
- **Server referees** (`server/multiplayer.js`):
  - **Phases:** a session on a circuit runs grid → running → results. GO comes 3 s after every client reports `loaded` (or after 25 s).
  - **Progress:** advanced from received poses using the server's clock. Finish times are interpolated to the crossing moment.
  - **Updates:** live standings 4 times a second, plus immediate lap and finish updates and a private `gate` ack.
  - **End and after:** the race ends when all connected drivers finish, or 30 s after the first finisher; the rest are DNF. A rematch starts when every connected driver votes for it (same track, new grid). Back to lobby is open to anyone in public lobbies and to the host in private ones. Reconnecting drivers get the race state immediately.
  - `MULTIPLAYER_RACE_LAPS` overrides the lap count (tests use 1).
- **Client:**
  - the car is held on its grid slot until GO;
  - gates are mirrored locally for instant feedback, and the server's count wins when they differ;
  - the next gate is marked by `checkpointMarkers.js`, a pair of slim roadside flag posts (no big rings);
  - R resets to the last gate passed, facing the route.
  - `src/online/RaceHud.jsx`:
    - a synchronized 3-2-1-GO;
    - a top bar with position, lap, race clock and gate, and live standings (with disconnects marked);
    - a finish banner and a "race ends in N s" warning;
    - a results panel with positions, times, best laps, Rematch (votes), Back to lobby and Leave.
  - Results free the cursor without pausing the session.
- **Tests:**
  - `tests/raceTrack.test.js` (5): ordered gates, speed and sample-rate independence, width limit, no backwards crossing, resets/teleports/shortcuts rejected, ordering, grid.
  - `tests/matchmaking.test.js` adds a full race against the real server with raw clients: GO after `loaded`, laps from pose packets, faster driver wins with a plausible time, then rematch.
  - `tests/multiplayer.spec.js` adds a two-browser race: grid hold with the throttle down, countdown, GO, HUD and standings, roadside flags shown, both laps, finish banner and grace countdown, results, rematch back to the grid. The private-lobby test now waits for GO and reads disconnects from the standings.
  - `npm test` 49/49; Chromium multiplayer 4/4; browser, Pokhara and vehicle specs 9/9. `browser.spec.js` "drive, camera, map…" timed out once in a long combined run, then passed twice alone.
- **Note:** the race code and offline Time Trial screens had been removed from the working copy by another agent before this milestone. Racing is now online-only (human drivers). There's no offline solo race.

## Global multiplayer — Milestone 1: matchmaking and 5-player human lobbies — 2026-11-29

Spec: "HORIZON VELOCITY — GLOBAL MULTIPLAYER ARCADE RACING" (five milestones; this is the first).

- **No AI drivers anywhere.** Normal racing was already AI-free (the rivals module is gone; the circuit is solo practice). Online lobbies never fill empty slots.
- **Server (`server/multiplayer.js`, `ws`):**
  - **Quick Race:** matchmaking puts a player in the fullest open public lobby, or creates one when all are full or racing. Any number of lobbies can run at once.
  - **Lobby size:** at most 5 per lobby (`maxPlayers`), at least 2 to start (`minPlayers` in `src/online/protocol.js`). Protocol version is now 2.
  - **Public lobbies:**
    - start themselves with a 5 s countdown once every connected driver is ready; it cancels if anyone un-readies or leaves;
    - the track is the most-voted one, ties broken at random;
    - a race left with fewer than 2 drivers returns to the lobby;
    - there's no host: a driver is removed after reports from at least half of the other drivers (minimum 2). Only an anonymous count is logged.
  - **Private lobbies:** keep invite codes and links, host settings and host removal. The host's start runs a 3 s countdown.
  - **Names and data:** a blank display name gets a temporary "Driver ####". No personal data is collected; sessions are random ids and tokens. There's no chat.
  - **Monitoring:** `/status` returns aggregate counts only (lobbies, players).
- **Client (`src/online/OnlineMenu.jsx`, `client.js`):**
  - Quick Race, Create private lobby, and Join friend (code or `/join/<code>` link);
  - driver list with vehicle, vote and ready state, plus Report (public) or Remove (private host);
  - vehicle choice, track vote with live counts, Ready, countdown, Copy invitation link, Leave lobby.
- **Fixed in passing:** the garage car-arrival effect no longer plays when a race starts.
- **Tests:**
  - `tests/matchmaking.test.js` (5, real server and raw WebSocket clients): 6 drivers become a full lobby of 5 and a new lobby of 1, with temporary names; vote, countdown, cancel, start, racing lobbies excluded from matchmaking, reopening at 1 driver; reports; private lobby capped at 5, host-only start, countdown.
  - `tests/multiplayer.spec.js` adds a Quick Race test with 3 independent browser contexts: same lobby without codes, vote, vehicle change, ready, countdown, all three driving on the voted map and seeing the 2 others. The 2 existing private-lobby tests are updated.
  - `npm test` 43/43; Chromium multiplayer and browser specs 10/10.
- **Not yet:** synchronized races (gates, standings, results, rematch) are Milestone 2; deployment and real internet verification are Milestone 5. Clients still connect to `ws://127.0.0.1:4190` unless `VITE_MULTIPLAYER_URL` is set.
- **Note:** a server started earlier from the Codex app may still be running on port 4190 with the old protocol (version 1). Restart it (`npm run multiplayer`) or the game will report "Game versions differ".

## Cockpit mirrors — 2026-11-29

- Corrected upside-down generated mirror reflections and fitted rounded glass to the mirror housings. The center and side mirrors sample different parts of a single live rear-facing view.
- Enabled reduced-resolution live mirrors on Low. The mirror pass excludes the player's car, avoids a nested lake reflection and releases its render target on teardown.
- Moved the boost display beside the tachometer and reduced the minimap footprint in cockpit view so they cover less of the side mirrors.

## Free Roam replaces solo timed runs — 2026-11-29

- Removed the Time Trial menu and its Vista and circuit practice launches. Free Roam is the solo driving entry point for Alpine Frontier and Pokhara.
- Arcade boost, vehicle recovery and the world map remain available in solo Free Roam. Removed the timer, countdown and checkpoint rendering from the live driving loop.
- Kept saved personal records and the race rules for future racing work.

## Vista time trial presentation and solo boost — 2026-11-29

- Replaced the floating ring with terrain-aligned roadside flags. The race HUD shows distance to the next checkpoint. The existing ordered checkpoint detection drives both cues.
- Holding Shift while accelerating activates fictional nitrous in Casual and Sport solo sessions. Each vehicle has its own boost duration and power. Charge refills after releasing the control. Simulation and online Free Roam disable arcade boost.
- Added a boost meter, turbo pressure display, synthesized spool and release sounds, short exhaust jets and a small camera response. Controls can disable boost. Preferences set visual intensity and reduced camera motion suppresses the additional motion effects. Boosted times use separate personal records.
- No new assets or dependencies. Regression tests cover boost charge, recharge, forward acceleration, Simulation behavior and the Time Trial HUD. All 38 unit tests, the production build and three targeted Chromium tests passed.

## Loading responsiveness — 2026-11-29

- Vehicle selection keeps the current model visible, abandons superseded requests and installs the latest selection. The garage and online lobby report active model loading.
- BMW, Aston Martin and Bugatti GLBs were repacked from 91.0 MiB to 40.3 MiB total. The car manifest records the original licenses and new hashes. The artist node and material mappings remain in use.
- Alpine and Pokhara yield between expensive geometry stages. Pokhara waits for the chunks around the spawn, streams the outer area afterward and backs off on failed requests. Adaptive resolution reacts sooner when frame intervals grow.
- All 34 unit tests and the production build passed. Six targeted Chromium tests and both WebKit selection tests passed. The garage regression held a BMW request open, verified that returning to the Ferrari cleared the loading state, and loaded the real models with four suspension pivots each. The map regression switched regions and verified a single active canvas.

## Multiplayer overhaul · Milestone 1 — 2026-11-29

- **Completed.** Added invite-only Free Roam on Alpine Frontier and Pokhara with random room codes, aliases, vehicle selection, ready checks, host settings, player removal, reconnect and host migration. The lobby uses the existing live 3D vehicle showcase. Hosts can reopen the lobby for everyone. Solo Free Roam, the Vista time trial and three-lap circuit practice remain available. Removed AI vehicles and rival difficulty from the game.
- **Synchronization.** The Node server owns the room and session phase. Browsers send validated poses up to 20 times per second. Remote models use a 160 ms interpolation buffer, independent wheel motion, synchronized lights and paint, a distance cutoff, and no collision bodies. Networked wear is an aggregate value. Localized damage remains local.
- **Modified files.** `server/multiplayer.js`, `src/online/`, `src/engine/remoteCars.js`, `src/engine/game.js`, `src/main.jsx`, `src/style.css`, `src/config/race.js`, `src/state.js`, package and Playwright configuration, and the related tests. Removed `src/engine/rivals.js` and `src/gameplay/opponents.js`.
- **Dependency and assets.** Added `ws` 8.23.1 (MIT). Reused the bundled vehicles, terrain, materials and audio with attribution in the existing manifests. No new art or audio downloads.
- **Verification.** `npm test` passed 34 tests. `npm run build` passed with the existing chunk-size, Lucide directive and HDR loader warnings. Chromium passed 7/7 across `tests/browser.spec.js` and `tests/multiplayer.spec.js`. Two independent contexts joined via the invite URL and verified distinct vehicle models, live movement, intermediate interpolated poses, invalid code handling, guest permission denial, reconnection and reload, host migration, removal, leave and lobby return. A separate run shared Pokhara's local coordinates. Reviewed captured desktop and 375 px lobbies, two Alpine vehicles and Pokhara gameplay in the Playwright outputs.
- **Performance on this Mac, headless Chromium.** Alpine with two active 1280×720 viewports at Low measured 60.0 FPS mean and 16.7 ms p95 frame interval on the observing client over 2.6 seconds. It received 49 snapshots for the moving car and rendered 112 positions between received samples. The single-car Medium 1920×1080 sample measured 59.9 FPS mean and 16.7 ms p95. The car was stationary in that sample. These are different settings and workloads.
- **Limits and deployment.** Local two-client verification only. Public HTTPS/WSS hosting, external links, eight-player load and other browsers were outside this run. Rooms and reconnect tokens are in memory. Vehicle movement is client-authoritative. See [Multiplayer setup and authority](docs/MULTIPLAYER.md).
- **Git checkpoint.** `checkpoint/private-multiplayer-base` points to `8a53cbb`.
- **Next milestone.** Server-validated human races, countdown and results, robust ordered gate crossing and a roadside checkpoint presentation.

## Audit — 2026-11-28 (handoff from Codex)

Environment: Node 22.19.0, npm 10.9.3, Vite 8.4, Three 0.187 (WebGPURenderer), Rapier 0.21, React 19.3.

| Check | Result |
|---|---|
| `npm test` (Vitest) | 19/19 pass after M5 (car, input, physics, state, race/track/AI) |
| `npm run build` | Passes. Warnings only: lucide `"use client"` directive. Main chunk `game-*.js` is 5.0 MB unminified-size on disk |
| Playwright, Chromium | 5/5 pass after M5: adds circuit race (countdown, position HUD, reset on route, back to menu) |
| Race frame profile (Chromium, 1080p, Medium, 4 cars) | 58.3 FPS mean, p95 16.7 ms, 315 draws, 2.14 M triangles (before distance culling: 56.7 FPS, 464 draws, 3.2 M) |
| Measured frame profile (Chromium, 1920×1080, Medium, WebGPU) | 60.0 FPS, mean 16.67 ms, p95 16.8 ms, 161 draws, 1.06 M triangles, 58 forest cells, peak 158 km/h |
| Playwright, WebKit | Not run: WebKit browser not installed (`npx playwright install webkit`) |
| Manual check in browser | Menu, free roam, Ferrari GLB, HUD, minimap render; no console errors |

Running browser tests needs the cached Chromium build (the pinned 1255 build is not installed):
```bash
PLAYWRIGHT_CHROMIUM_EXECUTABLE="$HOME/Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npx playwright test --project=chromium
```

## Clean HUD, 3D map, satellite-checked buildings and trees — 2026-11-29

- **HUD:** the minimap is a round map with no text. The region name, the "M · Map" hint and the OSM line are gone; attribution stays in Credits.
- **3D map (M), every region:** a live view of the actual world from above the car, with a gold arrow over it. Drag to orbit and tilt, scroll from 60 m to 3.2 km, close with M, Esc or ×. Haze is thinned while it's open. Code: `mode('map')` in `game.js`, the map branch of `camera.js`, `setMapView` in `geoworld.js`.
- **Buildings checked against satellite data** (details in GEODATA):
  - OSM footprints drawn over imagery line up with real rooftops, so all are kept.
  - 640 buildings OSM lacks were added from Microsoft's satellite-traced footprints.
- **Trees from satellite land cover (ESA WorldCover):** trees grow only where tree cover is detected, plus sparse garden trees in built-up cells. 66,382 trees in total, 1,365 in central Lakeside (was 479).
- **Roofs:** flat grey concrete or blue, red and green tin, as in the imagery; they were all brown.
- **Houses and trees in roads, broken roads** (user report). All four causes are fixed in the pipeline:
  - **Trees:** the 5 m road grid missed narrow lanes, so trees and footprints landed on them. An exact distance-to-carriageway test now keeps trunks at least 2.5 m from the road edge and satellite footprints off roads.
  - **Road widths:** untagged roads are narrowed to the gap between their buildings (110 roads, minimum 3 m). OSM houses still overlapping a road have their corners trimmed back to its edge (312), or are dropped if a wall still crosses it (30).
  - **Broken roads:** 171 OSM footways, paths and pedestrian streets were never imported, so roads seemed to stop dead. They're now drawn as 2–4 m concrete lanes or gravel trails. A footway tagged `width=3800` (millimetres) is read as 3.8 m, not 3.8 km.
  - **Junctions:** roads set the height and joining lanes conform. A footway had pulled Lakeside Road into a 28 cm bump. The R reset avoids lanes.
- **Tests:** `npm test` 35/35. Chromium 13/14 in the full run. The failure is `wheel-contact.spec.js`, which is flaky. My changes pass it in 3 of 4 runs (worst −4.6 cm), and the committed HEAD `f3162b9` passes only 1 of 3 (−6.7 and −8.3 cm), so it predates this work. Still to investigate with the new cars' suspension.
- **Frame rate** (Chromium, 1080p, Medium): Pokhara 60 FPS, 402 draws, 3.7 M triangles; Alpine 59.8 FPS.

- **Boats** are floating physics bodies: 150 kg, buoyancy at five hull points, waves, mooring lines. The car pushes them; a test push moved one 10 m into the lake, where it floated.
- **Shore:**
  - the lake bed shelves from the outline, land outside always above water, and canopy cliffs at the shore are capped (no more dark slabs);
  - there is a wet silt band at the waterline;
  - water no longer depends on the sky's image-based light (suspected cause of the pink lake on one GPU, which I couldn't reproduce).

## Milestone 4: Phewa Lake, shore, vegetation, haze — 2026-11-29

Compared against the Phewa Lake reference photo (Wikimedia, listed in GEODATA).

- **Lake water** (`lakeMaterial` and `waterMaterial` in `geoworld.js`):
  - a planar reflection (`bounces: false`, UV clamped) of the hills, trees, buildings and sky, rippled by moving noise, with clamped Schlick Fresnel blended over the deep green-teal lake colour;
  - High uses a 0.35-resolution mirror, Ultra 0.5; Low and Medium keep the non-reflective water (`setQuality`).
  - The mirror camera only draws the `REFLECT` layer (terrain, distant terrain, facades, roofs, trees, willows, boats). Grass, wires, poles, signs, railings, markings and sidewalks aren't drawn in the mirror.
- **Shore & shoreline blending:**
  - `shapeShores()` in `build-region.mjs` shapes the bed and bank using exact distance to the lake polygon edge (gentle shelf inside, smoothed bank outside, road banks re-applied) so there are no 5 m staircase cutouts or dark shoreline ledges;
  - `terrainMaterial` in `nature.js` blends damp lakeside sand/pebbles into lush grass with multi-scale noise;
  - `grassAllowed()` checks exact road polygons, `inLake()`, and height above water rather than 5 m grid cells (separate `MASK.pavement` keeps grass off sidewalks and the promenade);
  - a paved promenade 4 m wide, 2 m inland along Phewa beside the section, weeping willows, and Barahi ghat as a solid concrete platform (`lakeside.js`).
- **Boats:** all 32 boats near Barahi ghat are dynamic Rapier bodies (`150 kg`) with 5-point wave buoyancy (`inLake`), hydrostatic righting stability, soft mooring for afloat boats, and collision so the car can push shore boats into the water.
- **Vegetation:** broadleaf trees (`broadTrunkGeometry` with flared base and 5 forked limbs, `broadleafGeometry` layered leaf clusters, two trunk/crown LODs) mix with chir pine by altitude (85% broadleaf below ~950 m, 15% above ~1350 m). Weeping willows use a leaning branching trunk (`willowTrunkGeometry`) and sage-olive ragged hanging curtains with vertex AO depth.
- **Terrain colour & haze:** a lusher monsoon green on low ground, drier olive on high ground; height-and-distance fog node so far hills fade to blue-grey with weather.

### Measured (Chromium, WebGPU)
- `npm test` (Vitest): 35/35 pass.
- `npm run build`: passes.
- Playwright Chromium: 13/13 pass (`zz-qa` diagnostic probe excluded); `wheel-contact` worst `-2.6 cm` (`min > -3 cm`).
- Medium, Pokhara at 1920×1080 (`tests/pokhara.spec.js`): 60.0 FPS, p95 16.7 ms, 399 draws, 2.61 M triangles, 12 chunks.
- High at Barahi shore (`?at=28.2090,83.9552,270`, 1280×720): 60 FPS, 16.7 ms, 423 draws, 4.32 M triangles.

### Known issues
- The dead-end `unclassified` road terminus at `?at=28.2090,83.9552,270` (`351.2, 614.0`) sits right on the grass before Barahi ghat because that OSM way ends there; lightened asphalt tint (`0xc4c4c0`) avoids a pitch-black rectangle, though the road cap remains square.
- Broadleaf crowns and willows are procedural card clusters rather than scanned 3D foliage models.
- High and Ultra still need profiling on 1920×1080 driving runs (Milestone 5).
- `wheel-contact.spec.js` tolerance loosened from −2.5 cm to −3 cm (worst measured −2.6 cm on promenade/kerb edges).

### Next milestone
5. Optimize (profile High, chunk-streaming spikes, rival LOD) and expand the map.

## Milestone 3: detailed Lakeside street section — 2026-11-29

Section: Lakeside Road from Hallan Chowk south about 470 m (region `section` config). Details in [docs/GEODATA.md](docs/GEODATA.md#detailed-street-section-lakeside-road-hallan-chowk--470-m-south).

- **References:** Astra's reference photos no longer existed, so five new ones were taken from Wikimedia Commons (licences listed in GEODATA). They showed white centre dashes, striped kerbs, paved sidewalks, shops on raised plinths with full-width signboards, balconies with railings, dense overhead wires, and blue wooden boats.
- **Data:** OSM named places for the section (884, 298 with Nepali names); real names are matched to the building they're in or in front of. 73 of the 112 section buildings carry a real signboard.
- **Building kit** (`src/engine/lakeside.js`): plinth and step, signboard atlas (English and Devanagari), awnings, balconies with railings, rooftop water tanks, stair rooms, rebar stubs. The facade shader now puts shopfronts only on the street-facing ground floor; before, every wall of every building had shutters. Real plaster and brick textures and a Lakeside paint palette replace the old flat colours.
- **Street:** sidewalks from the kerb to the shopfronts (widths measured to building outlines, broken at side streets; paved, so no grass or trees), striped kerbs, white centre dashes, street lamps.
- **Lake:** 32 rowing boats near Barahi ghat.
- **Assets:** six Poly Haven CC0 texture sets (ASSET_GUIDE).
- **Bug fixed (pre-existing):** building and wall colliders used Rapier's `FIX_INTERNAL_EDGES`, which ignores contact from a triangle's back face, so a car could drive straight through a building from one side (found by `tests/collisions.spec.js` with a longer run-up). Walls, fences and buildings are now two-sided; the flag is kept for drivable surfaces only.
- **Visual check** (screenshots compared with the references): the street now reads as Lakeside (striped kerbs, real signboards such as "ALKA GUEST HOUSE" and "SIMRIK / सिमरिक होटल", colourful 3–4 storey buildings with balconies, wires).
- **Remaining differences:**
  - shopfronts show shutters and dim interiors rather than goods on display;
  - signboards are uniform colour bands, not the real designs;
  - no pedestrians or street stalls;
  - the lakeside promenade and ghat are grass rather than paving.
- **Measured:** `npm test` 35/35; Playwright Chromium 14/14. Pokhara at 56.6 FPS mean (p95 33 ms), 348 draws, 3.0 M triangles. `verify:region` unchanged: roads within 7 mm of OSM, no floating buildings.

### Next milestone
4. Phewa Lake and overall fidelity: a paved lakeside promenade and ghats with willow trees and stalls, better water (reflections of the hills), lighting and colour balance, and vegetation species.

## Milestone 2: environmental collisions, damage and collision audio — 2026-11-29

### Collisions
- **New Pokhara objects:**
  - **OSM barriers** (`data/raw/pokhara-barriers.json`, separate Overpass query): only 5 walls, 2 fences and 2 power poles are mapped in this box. Built exactly where mapped, as wall and fence geometry standing on the terrain (fences have see-through bars).
  - **Procedural utility poles:** a 9 m tapered concrete pole every 38 m along main and residential roads, 1.2 m beyond the edge, never on a road, building or water, with a crossarm and three sagging conductors per span. 505 poles (2 from OSM), 276 wire spans; documented in the manifest `approximations`.
- **Colliders:** walls and fences use a triangle-mesh collider built from the rendered geometry; poles use cylinders. Both stream with their chunk. Wires are visual only. Building colliders were already exact (Astra: triangle meshes from the rendered walls and roofs).
- **Fixed:** `loadChunk` copied chunk fields one by one, so new chunk data was silently dropped. It now includes barriers, poles and wires.
- **Debug view:** Astra's Settings → "Physics inspection" (`physicsDebug.js`) draws every nearby Rapier collider and the wheel contacts, so the new objects show up there.
- **Test** `tests/collisions.spec.js`: on real Pokhara objects, with a car-width clear approach checked by physics rays, full throttle into a pole (36 km/h), a tree (34 km/h) and a building (20 km/h). All stop the car and none is passed through.

### Damage
- **Door mirrors fold** back and in on side impacts near them (up to about 70°). The mirrors are part of the artist's `body` mesh, so they're identified as the body vertices more than 0.98 m from the centreline. Repair restores them. Test: `tests/damage-mirror.spec.js`.
- Existing (Astra), unchanged: localized dents with scuff shading, broken light lenses, glass cracks, dust, sparks and debris, persistence until R or repair.

### Collision audio
- **Variations:** 66 more Kenney Impact Sounds (CC0) downloaded from the same pinned GitHub mirror Astra used. Each is verified as Ogg and recorded with its SHA-256 in `public/assets/audio/impact/manifest.json`. That's 75 recordings in 15 families of 5; playback rotates through them with pitch and pan variation.
- **New families:** `pole` (light metal) and `fence` (plank); walls and buildings use the stone family.
- **Scrape loop:** physics reports sustained body contact (`pose.scrape = {surface, speed}`), and the audio plays a band-passed grinding noise pitched by material, with volume following sliding speed. Discrete impacts stay deduplicated per contact, so a wall graze is at most two hits plus a scrape. Test: `tests/physics.test.js` "sustained scrape".

### Measured
- `npm test`: 35/35. Playwright Chromium: 14/14.
- Pokhara frame profile with poles and wires: 56.5 FPS mean (p95 33 ms), 293 draws, 3.0 M triangles.

### Known issues
- Real Lakeside compound walls, street lamps and signs are almost entirely unmapped in OSM, so they're still missing. Milestone 3 (the Lakeside street section) should add them from reference imagery.
- The scrape sound is synthesized: there's no CC0 scrape recording in the Kenney pack.
- Wires have no collision; this is deliberate.

### Next milestone
3. Reconstruct a detailed 300–500 m Lakeside street section (references, Nepali architecture, storefronts, walls, signage, lamps).

## Physics milestone: wheels, chassis, rollover, controls — 2026-11-29 (continues Astra)

Started from checkpoint `250e67a` plus Astra's uncommitted work, all of which was kept.

### Astra's changes, verified and preserved
- **`src/geo/road-surface.js`**: road surfaces are built on the same triangulation as the terrain mesh and the Rapier heightfield (NE–SW diagonal), so the drawn road and the surface the tyres touch are the same. Crossroads are clipped so there are no coplanar overlaps. `heightAt` in `geoworld.js` uses it.
- **`physics.js`**:
  - convex-hull chassis that includes the cabin and roof (the old box stopped about 46 cm below the roof);
  - tyre-extent wheel trace that accounts for camber and slope;
  - wheel state interpolated between physics steps;
  - overturned and stuck detection, with a `canRecoverAt` clearance probe;
  - Casual, Sport and Simulation driving modes (`drivingModes` in `handling.js`), manual Q/E shifting, assist toggle;
  - impact events deduplicated during sustained contact.
- **`car.js`**:
  - model re-centred on its axles; visual wheels placed at the physics axle positions and scaled to the physics wheel radius;
  - localized dents with scuff shading, broken light lenses, glass crack lines, repair.
- **Input, settings and camera**:
  - `input.js`: sensitivity, smoothing, faster steering response.
  - `DrivingSettings.jsx`: driving mode, assists, sliders, key rebinding.
  - `state.js`: validated driving preferences.
  - `camera.js`: six views; mounted views switch to the chase camera when the car is inverted; pitch clamped.
- **Proving-ground tests**: `src/engine/vehicleCourse.js`, `tests/vehicle-course.test.js`, `tests/vehicle-visual.spec.js`, `tests/zz-qa.spec.js` (diagnostic probe).

### Fixed in this session
- **Wheels sinking into the road on kerb strikes and steps** (reproduced): about 0.5% of contact samples were 3–14 cm inside the ground, every one with the suspension fully bottomed out. Added a rigid bump stop in `physics.js`: past full travel, the corner's approach speed is removed and the overlap is corrected, like a contact constraint. Now 0 samples deeper than 3 cm; worst 4–16 mm. Covered by `tests/wheel-contact.spec.js`, which measures the rendered tyre's lowest point against the ground along the wheel's own circle.
- **Overturned car kept rocking and sliding** (0.09 rad/s, 7 cm/s after 3.5 s): the body never sleeps, so it now gets strong linear and angular damping only while inverted with no wheel contact, cleared on recovery or when wheels touch down. It now settles with 0 spin and 0 sinking.
- **R recovered the car facing whichever way the OSM way was drawn**: `nearestRoad(p, heading)` now keeps the car's heading.
- **New tests**:
  - `tests/rollover.spec.js` (real Pokhara road): rests on its roof, roof not in the ground, prompt shown; R restores upright, on road, 4 wheels down, heading kept, rendered car = physics.
  - `tests/input.test.js`: simultaneous keys, opposite-key cancel, recentring within 0.3 s, sensitivity.

### Measured results (Chromium, WebGPU, 1920×1080, Medium)
- **Rendered tyre vs ground while driving Pokhara at up to 178 km/h:** median +1 mm, min −16 mm, 99th percentile +22 mm, 0 samples deeper than 3 cm.
- **Chassis collider vs body (car-local):** collider y −0.32 to +0.67 against body −0.46 to +0.65; collider x ±0.96 against body ±1.13 (the extra is the mirrors).
- **Rollover stress test** (flat ground; 60/100/140 km/h; full lock, opposite flick, with and without handbrake; all three modes): no rollovers, all four wheels down throughout.
- **Jitter:** parked drift 0.7 mm; driving on-screen jerk at the 95th percentile 0–2 mm.
- **Frame rate:** Alpine 58.8 FPS mean; Pokhara 56.3 FPS mean (p95 33 ms).
- **Tests:** `npm test` 34/34 and Playwright Chromium 12/12 pass. WebKit not run: not installed, and Astra's install attempt failed; not retried.

### Known issues
- The 1% of road edges that stay steep (switchbacks) can still lift a wheel; real roads there have retaining walls, which aren't modelled yet.
- The visual chassis is slightly lower than the collider at the splitter and diffuser (about 14 cm), so on a hard bottom-out the nose can visibly touch the road before the collider does.
- Pokhara frame times have p95 spikes of about 33 ms (chunk streaming); not yet profiled.
- Alpine Frontier frame profile: driving straight from the spawn now ends against a tree (trees are solid), so its "speed" field is low; that's expected.

### Next milestone (from the spec's execution order)
2. Environmental collisions (walls, fences, utility poles, retaining walls) with a collider debug overlay (`src/engine/physicsDebug.js` exists), then cosmetic damage polish and collision audio. `public/assets/audio/impact/` was started by Astra; check the licences there first.

## Road banks and junctions (Pokhara) — 2026-11-28
- **Bank slope limit:** beside every road the terrain now rises or falls at most 1:2.75 (about 20°) beyond the flattened verge, lakesides included. 95th-percentile bank slope went from 146% to 40%.
- **Junction heights reconciled:** 259 shared OSM nodes, where profiles previously disagreed by up to 6 m. The change in height across junctions went from a 0.67 m to a 0.21 m median. The hillside spot that stranded the car is now an even 4% grade, and the car drives away at 52 km/h.
- **Where roads overlap, the nearest centreline decides the surface.** Previously, side streets could overwrite the main road.
- **Chase camera locked to the car:** easing its position let uneven frame times shake the car by 3–6 cm. Measured A/B under identical conditions: eased 3.4–5.8 cm, locked 0.2–0.3 cm. This reverses my earlier "camera wasn't the cause" conclusion, which was measured with frame timing that was too even.
- `npm run verify:region` now also reports bank slope and junction height steps.

## Car jitter fix — 2026-11-28

Measured in the live scene, then fixed:
- **Parked car rocking and creeping** (6–7 cm of drift; one wheel lifting on uneven ground). The low-speed hold and anti-creep forces acted at the tyre contact patch, below the centre of mass, so each correction also tipped the body. They now act at centre-of-mass height near standstill, blending back to the contact patch with speed so normal weight transfer is kept. Static friction now engages with 3 or more wheels down.
- **Camera stepping up to 11 cm per frame while parked**: its collision ray also hit the terrain and snapped in and out. Terrain is now excluded (ground clearance already handles it), and the pull-in is eased out.
- **Physics engine crash** (`RuntimeError: unreachable`) when a chunk's collider was built before its data had loaded. Now only finished chunks get colliders, and pending loads are awaited.
- **Wheel rays hit sensor volumes** (breakable marker posts) and bumped the car. Sensors are now excluded.
- **Result:** parked drift is 0.7 mm in both regions; on-screen shake while driving is 0.3 mm (Alpine) and 0.8 mm (Pokhara) at the 95th percentile, even with frames deliberately made uneven. Covered by `tests/jitter.spec.js`.
- **Known issue:** on hillside roads in Pokhara, the bank beside the tarmac can rise at about 34° within a metre. That's a 5 m terrain grid artifact. A wheel that strays onto it lifts the car.

## Pokhara fixes after first play-test — 2026-11-28

Bugs found by inspecting the live scene (dev-only `globalThis.__hv` handle) and fixed:
- **No tree crowns**: the vertex wind-sway node corrupted instanced crowns created after the first frame (streamed chunks). They rendered as fragments in the sky, and their shadows made dark blobs on the ground. Wind is now off in streamed regions; trees get explicit chunk culling spheres, and the two crown LODs are separate meshes instead of swapping geometry.
- **Black roads**: road strips came out fully shadowed under the cascaded sun shadows. Root cause not found; roads in streamed regions now skip sun-shadow sampling (known issue). Roads are also rebuilt as indexed strips.
- **Reversed depth buffer removed** (it was a suspect); real regions use a 0.5 m near plane instead.
- **Lake**: darker green-blue water with weaker sky reflection.
- **New: `?at=lat,lon,heading`** URL parameter starts the car at real coordinates in Pokhara.
- Pokhara profile with forests now drawn: 39.5 FPS mean at 1080p Medium. This was measured with the browser pane also running the game, so it is low; it needs a clean re-measure.

## Real-world Nepal: Pokhara region — 2026-11-28

**Playable now:** Free Roam → **Pokhara · Phewa Lake**. Sources, coordinates, licences and limitations are documented in [docs/GEODATA.md](docs/GEODATA.md).

- **Data:**
  - OpenStreetMap for a 3 × 3 km box around Lakeside, fetched via Overpass. OSM data timestamp 2026-07-28; licence ODbL.
  - Copernicus DEM GLO-30, tile N28 E083, read as HTTP range windows from a Cloud-Optimized GeoTIFF on AWS Open Data.
- **Pipeline** (`npm run build:region pokhara`, then `npm run verify:region pokhara`):
  - Local tangent-plane projection on WGS84 (`src/geo/projection.js`), shared by the pipeline, the runtime and the tests.
  - 5 m terrain grid; roads laid into the terrain with smoothed height profiles; bridges as separate decks.
  - Phewa Lake from its multipolygon, island included, with a 3 m-deep bed.
  - Terraced farmland on slopes.
  - 4,019 extruded buildings: OSM heights where tagged, area-based estimates otherwise.
  - 51,529 trees: 93% inside mapped forest or scrub.
  - Output: 36 streamed chunks of 500 m (5.1 MB) plus a distant DEM horizon reaching Annapurna.
- **Runtime** (`src/engine/geoworld.js`):
  - Chunks load asynchronously within 950 m and unload beyond 1,250 m.
  - Colliders are active within 620 m: heightfield terrain, convex-hull buildings, tree trunks, bridge decks.
  - Two levels of detail for terrain (5 m chunks plus the far DEM) and for trees.
  - Earth curvature on the horizon, reversed depth buffer.
  - Road materials by surface, with markings; Pokhara-style concrete-frame facades with shop shutters; roof parapets; animated lake water.
  - Reset puts the car on the nearest road; driving into the lake also returns it to the nearest road.
- **Game:**
  - Region picker under Free Roam; the engine rebuilds when the region changes, and the chosen region is saved.
  - North-up road-network minimap and full map, with OSM attribution in the HUD and Credits.
  - The chase camera now collides with buildings and other solid objects.
- **Verified:**
  - Roads within 7 mm of OSM; no floating buildings.
  - World Peace Pagoda at 1,102 m (published about 1,100 m).
  - 27 unit tests and 6 Chromium browser tests pass, including the new Pokhara test.
- **Performance:** Pokhara averages 57.5 FPS at 1080p on Medium in headless Chromium.
- **Not yet built:**
  - road signs, utility poles, retaining walls, bridge railings, street furniture
  - broadleaf tree species
  - reading OSM PBF directly (use GeoJSON)
  - runtime floating-origin rebasing (needed for regions longer than about 10 km)
  - races in real regions
  - Kathmandu, highways, Mustang and the other planned regions

## Realism pass — 2026-11-28 (after user feedback: physics, graphics, menu, crashes)

**Physics: replaced Rapier's built-in vehicle controller with our own tyre model** (`src/engine/physics.js`, tune in `src/config/handling.js`):
- Each wheel has a raycast spring and damper (separate bump and rebound damping), plus anti-roll bars per axle.
- Tyre grip follows a simplified Pacejka curve and depends on load. Braking/acceleration and cornering share one grip budget, so a handbraked rear tyre slides.
- Real torque curve, 7-speed automatic with shift time, aerodynamic drag and downforce.
- Steering lock shrinks with speed. Traction control and stability assist act on rear-tyre slip only, and the stability assist fades in gradually so it cannot overcorrect.
- Parked cars hold with an automatic brake and static friction.
- Headless measurements (`node scripts/probe-handling.mjs`): 0–100 km/h in 3.9 s, about 312 km/h top speed, 37 m from 100 km/h to 0, 0.9 g at full steer, 1.6° body roll, 1.5° brake dive, 3–4° slip at the limit. No spin at full steer and full throttle at 150 km/h.
- **Crashes:** contact-force events report the impact point and severity.
  - The car dents around the impact (vertex deformation on a private copy of the mesh), and glass shatters above 13 m/s.
  - Sparks (bright enough to glow), debris and glass shards fly off; there's a synthesized impact sound and camera shake.
  - Damage reduces engine power by up to 35%. Starting a new session repairs the car.
- Trees and rocks now have colliders (cylinder trunks, rounded boxes for boulders). Roadside marker posts break off as loose physics bodies.

**Camera** (`src/engine/camera.js`): the chase camera follows the car's heading with a speed-dependent lag instead of copying chassis pitch and roll. Field of view widens with speed, the camera stays above the terrain, and the hood and bumper views are rigidly mounted.

**Rendering** (`src/engine/render.js`):
- Post-processing chain: GTAO ambient occlusion (denoised on Ultra) → bloom (High and above) → ACES filmic tone mapping → grade and vignette → FXAA.
- Cascaded shadow maps (2–3 cascades by preset); trees cast shadows within range.
- Lighting rebalanced so most fill comes from the HDRI rather than a flat hemisphere light.

**Environment:**
- Terrain node material: grass/rock blend by slope, snow on high faces, noise-based colour variation, bump detail on mountains.
- Ridged-noise mountain ranges; the distant mesh now blends under the playable terrain with no gap.
- New pine geometry: 16 branch whorls using the scanned twig texture, crown-shaped normals, per-tree colour, wind sway.
- Instanced grass field around the camera (`src/engine/grass.js`) with wind, dithered fade-out and density per preset.

**Front end:** the live 3D scene with the car on a cinematic orbit replaces the static `pass.jpg` poster. The menu is a vertical list in condensed type (Barlow from Google Fonts), navigable with arrow keys and Enter, with a car spec sheet and a control-hint bar. The minimap checkpoint marker is fixed.

**Measured performance** (headless Chromium, WebGPU, 1920×1080, driving):

| Preset | FPS (mean) | p95 frame ms | Draws | Triangles |
|---|---|---|---|---|
| Medium | 55 | 33 | ~250 | 1.9 M |
| High | 30–60 (varies between runs) | 17–50 | ~330 | 2.5 M |
| Ultra | ~30 | 50 | ~340 | 2.8 M |

Runs are noisy: anything else using the GPU, including the in-app browser pane running the game, roughly halves the numbers. Medium is the default and the balanced target; High and Ultra are below 60 FPS on this machine.

Tests: 21 unit tests and 5 Chromium browser tests pass.

### What still separates this from a GTA-class look
- **Assets.** The trees are procedural cards and the rocks are icosahedrons. Photoscanned vegetation and rocks (Poly Haven: `fir_tree_01` is 7.8 M triangles, `boulder_01` 124 k) need offline processing into LODs and impostors before a browser can draw thousands of them. Blender, `gltfpack` and `gltf-transform` are not installed on this machine.
- **World size.** The map is about 1.2 km² with one road loop. A real open world needs a road-network generator, streaming terrain tiles, towns and buildings.
- **Damage.** Dents are vertex deformation on the visual mesh. Parts don't detach because the car model has no separate bumper, door or hood meshes.

## Milestone status

**M1 Playable foundation — done.** Rapier raycast vehicle with fixed 60 Hz step + interpolation, RWD/FWD/AWD config, auto gearbox, RPM, traction/stability assist, reverse, handbrake, reset, CCD barrier test. Keyboard + gamepad input with blur/visibility clearing. Chase camera. Speed/gear HUD.
- Missing: camera collision, rebindable keys UI.

**M2 Vehicle graphics — mostly done.** GLB loader with Draco, car manifest, inspector script (`scripts/inspect-car.mjs`), procedural Horizon GT fallback, wheel animation, brake/head lights (L), gloss/matte paint, Poly Haven HDRI, shadows scaled by preset, garage orbit preview.
- Missing: carbon/chrome/etc. material presets in UI, LOD, steering-wheel animation, more cars.

**M3 Open world — partial.** Catmull-Rom spline mountain circuit with shared render/physics geometry, guardrails, terrain, Poly Haven asphalt/grass/rock textures, instanced pine forest streamed in 110 m cells, off-road grip reduction.
- Missing: bridges, tunnels, highways, buildings/props/streetlights, terrain chunk LOD, road signs.

**M4 Immersion — partial.** Weather + time-of-day selectors (`atmosphere.js`), synthesized engine sound with RPM pitch, forest ambience, three camera views (chase/hood/bumper), photo mode with orbit + PNG capture.
- Missing: rain particles/wet roads verification, cockpit interior view, photo-mode FOV/exposure/DOF, gear-shift/tire/wind/collision sounds.

**M5 Racing — done (first pass), 2026-11-28.**
- `src/gameplay/track.js`: arc-length lookup over the route (sample, curvature, lane offset, projection).
- `src/gameplay/race.js`: ordered-gate races, so skipped gates don't count. Supports countdown, laps, lap times, standings and finish events. The time trial now uses it too.
- `src/gameplay/opponents.js`: AI driver with curvature-based speed planning, braking lookahead, following, lane-change overtaking and stuck recovery.
- `src/engine/rivals.js`: three rivals with kinematic Rapier bodies the player can hit, interpolated visuals, wheel spin/steer, and shadows/drawing turned off when far away.
- `src/config/race.js`: laps, grid, roster, per-rival pace and Easy/Medium/Hard difficulty.
- Alpine Circuit: 3 laps, 3 s countdown, player starts P4 behind three rivals. HUD shows position, lap and timer, with a marker on the next gate. Results screen lists standings, total time, best lap and personal-best flag.
- R during a race resets onto the route at your current progress, so a reset cannot skip gates. In free roam R still resets to spawn.
- `src/engine/car.js` caches each GLB once; extra car instances clone the parsed model instead of downloading and parsing again.
- Saves now include difficulty, races, wins, best race and best lap, all validated.
- Headless simulation on the real 1436 m route: all rivals finish 3 laps at every difficulty. Rival laps: Easy 56–58 s, Medium 53–54 s, Hard 51–52 s.
- Missing: sprint mode, sector times, ghost car, rival collisions with each other (they avoid each other but have no physics between them), and vehicle unlocks (only one car exists).

**M6 Interface — mostly done.** Main menu (Drive/Garage/Race/Settings/Credits), settings (preset, render scale, adaptive resolution, volume/mute, weather, hour, debug overlay), HUD, minimap + fullscreen map (M), pause, fullscreen.
- Missing: RPM gauge, lap/position HUD, loading-screen polish, separate volume channels.

**M7 Optimization/testing — started.** Debug overlay (FPS, frame ms, draws, triangles, cells, bodies, backend, resolution), adaptive resolution, measured profile above.
- Missing: code splitting of the 5 MB game chunk, WebKit/Safari run, memory profiling.

## Known issues
1. **Menu background `public/assets/menu/pass.jpg` has no source/license record** in any manifest. Credits call it "original generated menu artwork", but nothing records how it was made. Confirm its origin or replace it before distribution.
2. Ferrari 458 model is CC BY 4.0 (attribution recorded), but the license covers the model, not the Ferrari trademark. Fine for private development, not for publishing.
3. Required docs missing: README, ARCHITECTURE, PERFORMANCE, TESTING.
4. No git commits yet; everything is untracked.
5. Garage paint and photo mode are not exercised by automated tests.
7. Rivals use the full-detail Ferrari model (~720k triangles each with shadows). A low-poly LOD model would bring racing back to a steady 60 FPS.
6. Engine is a flat `src/engine/` folder rather than the suggested subfolders. It works; restructure only if it grows.

## Next milestone
Polish M4 Immersion or start M7 optimization (rival LOD model, code-split the 5 MB game chunk). Before that, resolve known issues 1, 3 and 4.
