# Horizon Velocity — Project Spec (original brief, condensed)

Source: the user's original brief given to Codex. Codex hit its usage limit; work continues from the existing codebase.

## Continuation instructions
- Continue the existing project; do not recreate from scratch. Preserve working functionality and architecture.
- Inspect source, docs, assets, structure. Identify implemented vs incomplete features.
- Run the app and verify. Fix existing errors before adding features.
- One milestone at a time. Update PROGRESS.md (completed, known issues, remaining).
- Concise explanations; avoid repeated reads and large rewrites.

## 1. Objective
Visually stunning, realistic open-world 3D browser racing game inspired by Forza Horizon, original identity. Real functional game, not a demo.
Priority: visual realism > believable handling > smooth performance > immersive environments > UX > clean architecture.

## 2. Target hardware
MacBook Pro M4, 16 GB, macOS ARM64, Chrome + Safari. Stable 60 FPS balanced, ~1080p internal res, Retina-aware, adjustable render scale, presets low/medium/high/ultra. Targets must be measured. Pure browser (no Unreal/Unity/cloud).

## 3. Stack
React, Vite, JS ES modules, JSX, Three.js, WebGPURenderer, TSL shaders, WebGL2 fallback, @dimforge/rapier3d-compat, Web Audio, Lucide React, plain CSS, IndexedDB/localStorage, GLB/glTF, Vitest, Playwright.
Not allowed: TypeScript, Tailwind, Bootstrap, heavy UI frameworks, React state for per-frame 3D, mandatory paid APIs. Current compatible stable versions; commit lockfile.

## 4. Art direction
Photorealistic, cinematic automotive photography, natural colors, motorsport aesthetic, realistic materials, atmospheric depth, physically plausible light. Avoid cartoon, blocky, oversaturated, neon, plastic cars, template UIs, copying Forza menus/logos/maps/assets.

## 5. Engine architecture
Engine independent of React. Suggested tree: public/assets/{cars,environments,textures,hdri,vegetation,audio,fonts}, public/draco; src/engine/{core,rendering,physics,vehicle,camera,world,terrain,weather,lighting,audio,input,assets,optimization,events}; src/gameplay/{racing,opponents,progression,checkpoints}; src/components/{HUD,Garage,MainMenu,Settings,LoadingScreen,PauseMenu}; src/{config,hooks,utils,styles}; tests/, docs/.
Engine owns render loop, physics loop, scene, assets, vehicle sim, input, streaming, camera, audio, events. React handles menus/HUD/settings. Lightweight event bus engine<->React.

## 6. Rendering
Required: WebGPU init + capability detection, WebGL2 fallback, PBR, HDR/IBL, exposure, filmic tone mapping, correct color management, dynamic sun, soft shadows, reflections, AO where supported, fog, haze, AA, dynamic resolution, configurable shadow/texture quality.
Optional: SSR, contact shadows, subtle bloom, motion blur, DOF (garage/photo), color grading, volumetric-style atmosphere, procedural clouds. Backend-compatible; degrade gracefully.

## 7. Vehicle assets
GLB/glTF, paths like public/assets/cars/<id>/model.glb (examples, not guaranteed). Support: auto load, progress, dimension inspection, scaling, orientation correction, wheel mesh identification, independent wheel transforms, steering wheel anim, calipers/discs, brake lights, head/taillights, cockpit, material replacement, paint colors, LOD, caching, disposal.
Data-driven car registry (id, name, model, massKg, dimensions, drivetrain, wheelRadius, wheelMeshes{frontLeft,...}). Values are fictional tuning.
Asset inspection utility: mesh names, materials, triangles, bounds, textures, candidate wheels. Don't assume naming conventions. Procedural placeholder sports car when missing; never claim placeholder is licensed vehicle.

## 8. Materials
Presets: metallic paint, clear-coat, matte, carbon fiber, brushed aluminum, chrome, glass, rubber, leather, interior plastic, emissive lights. Efficient env reflection updates (no per-frame cubemaps). Garage paint color + finish. Avoid mirror-everything.

## 9. Vehicle physics
Rapier raycast vehicle controller (or tested equivalent). Dynamic chassis, 4 wheels, suspension, ground contact, engine force, brake, reverse, steering, grip, surface friction, weight distribution, configurable COM, momentum, aero drag, collisions, auto transmission, RPM, gears, traction + stability assist. FWD/RWD/AWD.
Fixed-timestep physics with render interpolation. No teleporting chassis. Frame-rate independent, wheels follow suspension, stable at rest, slopes OK, barrier colliders, no tunneling, stable reset. All handling params in config. Fictional, fun, believable.

## 10. Input
Central input manager. W/Up accel, S/Down brake/reverse, A/Left, D/Right steer, Space handbrake, C camera, R reset, F fullscreen, L headlights, M map, Esc pause, P photo mode. Smooth analog keyboard, rebindable keys, Gamepad API, dead zones, auto device detection, clear on blur (no stuck keys). Touch later.

## 11. Cameras
Chase: smooth pos/rot, dynamic FOV, configurable distance/height, collision, reduced clipping. Cockpit: seat position, subtle motion, dashboard. Also hood, bumper, cinematic orbit, photo cam. Smooth transitions. Limit shake; reduced-motion option.

## 12. Open world
Fictional mountain countryside + test circuits; small polished map first. Winding mountain roads, highways, forest, grassland, hills, mountains, bridges, tunnels, viewpoints, circuits, parking, garages.
Roads: spline-based, continuous, correct elevation, markings, asphalt PBR, guardrails, signs, terrain blending, collision matching visuals. No floating roads, gaps, overlapping terrain, repetitive scenery.

## 13. Terrain
Seeded, heightmap + noise, mountains, hills, valleys, material blending, grass/rock distribution, road-aware shaping, chunking + load/unload, distance LOD, simplified colliders. Meters. 1–2 km² to start.

## 14. Vegetation/details
Trees, pines, grass, bushes, rocks, leaves, fences, streetlights, props, small buildings. Instancing, seeded distribution, LOD, impostors, distance visibility, frustum culling, shared materials, simple collision. Organic, not grids. No physics per decoration.

## 15. Weather
Presets: clear, partly cloudy, overcast, fog, light rain, heavy rain. Affects sky, lighting, visibility, ambient sound, road look, grip, reflections. Smooth transitions, efficient rain particles, backend-compatible wet roads.

## 16. Day/night
Sunrise, morning, afternoon, golden hour, sunset, night. Update sun dir/intensity, sky, ambient, shadows, atmosphere, streetlights, car lights. Time selector in free roam + photo mode.

## 17. Game modes (incremental)
Free roam (explore, change cars, scenic spots). Circuit (laps, grid, countdown, checkpoints, positions, finish screen). Sprint (point-to-point, checkpoint validation, timer). Time trial (PBs, sectors, restart, optional ghost). Reusable event system; anti-shortcut checkpoint validation. Polish free roam first.

## 18. AI opponents
Waypoints, speed planning, steering, obstacle awareness, overtaking, stuck recovery, difficulty. Simplified sim, visually consistent. Start with 2–3.

## 19. Audio
Engine idle/accel, RPM pitch, gear shift, tires, wind, rain, environment, menu SFX, collisions. Blended engine loops. Master/engine/env/music volume, mute. Respect autoplay. Synthesized placeholders documented if no licensed audio.

## 20. Main menu
Drive, Garage, Race, Settings, Credits. Cinematic type, charcoal/neutral, glass subtle, refined animation, minimal accents, responsive, accessible. Live 3D car background when practical. Not an admin dashboard.

## 21. Garage
Rotatable preview, zoom, cinematic lighting, car selection, paint + finish, stats, info, save selection, launch free roam. Shares asset manager/renderer.

## 22. HUD
Speed km/h, RPM, gear, minimap, position, lap, timer, checkpoint, nav direction, optional FPS, physics debug. Non-obstructive, no per-frame React re-render, toggleable.

## 23. Minimap
Real world data: roads, player pos/heading, checkpoints, destinations, garages, zoom, fullscreen map. Simplified geometry; correct coordinates.

## 24. Progression
Profile, completed races, records, unlocked cars, selected car, paint, graphics/audio/control settings. Versioned, validated saves; handle corruption. No real money/gambling/backend. Cloud-sync-ready interface.

## 25. Photo mode
Free cam, orbit, FOV, exposure, time of day, weather, DOF, hide HUD, screenshot export. Pause sim; restore on exit.

## 26. Performance
Instancing, frustum/distance culling, LOD, terrain streaming, caching, KTX2/Basis, Draco/Meshopt, efficient colliders, shared materials, pooling, dynamic res, adaptive shadows, vegetation density, efficient particles, GPU disposal. Avoid excess draw calls, huge textures, per-frame allocations, repeat GLB downloads, memory growth, needless reflections, invisible renders, many shadow lights.
Debug overlay: FPS, frame time, draw calls, triangles, terrain chunks, physics bodies, backend, render res.

## 27. Graphics settings
Preset, render scale, shadows, textures, reflections, vegetation density, view distance, terrain detail, AO, bloom, motion blur, AA, FPS target, reduced camera motion. Each must work; hide unsupported. Persist.

## 28. Assets & licensing
Manifest: name, path, author, source URL, license, attribution, load status. Only original/user/licensed assets (Poly Haven, ambientCG, suitable Sketchfab, etc.). No ripped/proprietary. Branded models ≠ redistribution rights. ASSET_GUIDE.md for download/prep/integration.

## 29. Reliability
Handle missing models/textures, no WebGPU, physics/audio init errors, load failures, invalid config, resize, blur, visibility change, corrupted saves, context loss. Useful error UI, no blank screen. Clean init/destroy; StrictMode-safe (no duplicate canvas/world/loop).

## 30. Testing
Unit: vehicle config validation, input, checkpoints, laps, save/load, asset registry, coordinate conversion, graphics settings, engine init.
Browser smoke: launch, canvas init, free roam start, movement, reset, camera switch, pause/resume, graphics settings, missing asset fallback, return to menu. Document GPU test limits; never claim unexecuted tests.

## 31. Milestones
1 Playable foundation: setup, architecture, render+physics, test env, placeholder car, vehicle physics, keyboard, chase cam, speedometer, verify driving.
2 Vehicle graphics: GLB pipeline, materials, HDRI, shadows, wheel anim, head/brake lights, garage preview.
3 Open world: terrain, roads, mountains, vegetation, props, streaming, world optimization.
4 Immersion: weather, day/night, engine audio, cockpit cam, more cameras, photo mode.
5 Racing: checkpoints, time trial, circuit, AI, results, progression.
6 Interface: main menu, garage UI, settings, HUD, minimap, loading screens, transitions.
7 Optimization/testing: profile render/physics, draw calls, loading, memory, browser compat, bugs, perf docs.
Each milestone runnable.

## 32. Coding standards
Small modules, clear names, consistent formatting, minimal deps, config constants, no duplication, no needless globals, no hardcoded asset assumptions, no pseudocode, no fake functionality/buttons/benchmarks. Preserve working code. Git checkpoints per milestone. No destructive/system-wide changes without permission.

## 33. Docs
README, ARCHITECTURE, ASSET_GUIDE, PERFORMANCE, TESTING, PROGRESS. Cover install, dev, build, architecture, adding cars, wheel mapping, env assets, physics config, rendering config, profiling, browser compat, limitations, future work.

## 34. Acceptance (initial release)
Runs via Vite; prod build OK; 3D environment; car accelerates/brakes/reverses/steers; physics works; wheels animate; smooth follow cam; external GLBs import; missing assets don't crash; HUD shows sim data; pause/reset; graphics settings affect render; perf metrics visible; resources cleaned; tests + limitations documented.

## 35. Agent execution
Implement, don't explain. Inspect workspace, check Node/npm, plan, install, finish Milestone 1, run dev + build, run tests, fix, document. Advance only when stable. Placeholders documented when assets unavailable; fallbacks for unsupported rendering. Don't claim unverified features.

## 36. Asset discovery
Search for free, legally usable assets: supercars (Aventador SVJ, Huracán STO, LaFerrari, SF90, Chiron, Bolide, 911 GT3 RS, P1, 720S, Jesko, GT-R R35, M4, R8, AMG GT) on Sketchfab, CGTrader, Fab, GitHub, Poly Haven, ambientCG, Kenney, OpenGameArt. Prefer detailed exterior, cockpit, separate wheels, PBR, lights, optimized, GLB/glTF; convert FBX/OBJ/BLEND via Blender if available.
Environment: terrain, trees, asphalt/grass/rock PBR, markings, guardrails, buildings, streetlights, HDRI, clouds, garage, engine/tire/env audio.
Per asset: verify source + license, download to right dir, validate format, inspect dims/meshes/materials, identify wheels, optimize, configure scale/orientation, register, test, record attribution.
Rules: free first, no purchases, no bypassing auth/paywalls, no pirated/ripped, no invented URLs, no false download claims, no unverifiable licenses. If manual download needed, give exact URL + instructions. Unbranded alternatives if branded not legal.
First obtain: one high-quality playable supercar, one HDRI, asphalt PBR, grass + rock textures, vegetation, environmental audio. Integrate and test before expanding.
