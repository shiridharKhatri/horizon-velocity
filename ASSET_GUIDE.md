# Vehicle and environment assets

The playable Ferrari 458 Italia is an artist model by vicent091036, distributed by Three.js under CC BY 4.0. The original GLB is bundled unchanged. The game changes materials, scale, orientation, suspension and wheel animation at runtime. Handling values are fictional. See the [distributor’s license inventory](https://github.com/mrdoob/three.js/issues/23089), [artist credit](https://threejs.org/examples/webgl_materials_car.html) and [license](https://creativecommons.org/licenses/by/4.0/).

## Optimized vehicle downloads

The BMW M3 G80, Aston Martin DB10 and Bugatti Veyron are shipped with Meshopt geometry compression. The pack preserved the named nodes, materials and vertex attributes used by the wheel, lighting and damage code. Eligible Aston Martin and Bugatti textures use lossless WebP with a 1024-pixel dimension cap. Source attribution, license terms and packed-file hashes are recorded in the car manifest. The Ferrari retains its original Draco asset.

For geometry packing, use gltfpack 1.3 with `-c -noq -kn -km -ke -kv`. Validate each result in the garage before replacing its bundled GLB. [gltfpack documentation](https://meshoptimizer.org/gltf/)

## Inspect a vehicle

Run `node scripts/inspect-car.mjs public/assets/cars/ferrari-458/model.glb` from the project root. The inspector reads glTF 2.0 JSON or GLB, validates GLB length, traverses scene transforms and reports accessor bounds, triangle count, materials, images and possible wheel names. For the bundled model it reports 358,788 triangles and conservative transformed bounds of 2.26 × 1.24 × 4.53 meters. Its Draco-compressed mesh data and material colors fit in 1.61 MiB. Exterior, interior, steering wheel and four wheel assemblies are present. Brake geometry belongs to the artist's wheel assemblies.

## Add a vehicle

1. Check the artist's provenance, download permissions, adaptation rights, attribution terms and any separate brand restrictions before distributing. Download from the original source using its download button or official file. Keep the license and modification notes in public/assets/cars/manifest.json.
2. Place a model under public/assets/cars/ followed by its identifier. Use GLB or glTF 2.0. Keep external buffers and image paths relative to the glTF. Meshopt and Draco decoders are wired into the loader. Basis textures require an additional KTX2 decoder configuration.
3. Inspect the scene. In src/config/cars.js register the model URL, fictional display length in meters, yaw in radians and mesh names. The loader normalizes forward to +Z and fits the registered length. Map wheels in front-left, front-right, rear-left and rear-right order. Each assembly needs an origin at its axle center. Separate wheel geometry in a modeling tool if the source has one welded body.
4. Map paint, brake lights, headlight lenses and optional steering wheel. Invoke makeCar with the registry entry to select it. The first entry is the default. The current physics chassis and suspension fit the bundled mid-engine coupe. Retune physics for cars with significantly different dimensions.
5. Open the garage, turn the car, inspect braking and steering, and test suspension on the circuit. A missing or invalid GLB switches to a clearly named original procedural Horizon GT. Use the browser console to inspect loading errors.

## Environment additions

Keep source links, authors, licenses and local paths beside the environment manifest. Put new textures, vegetation and HDRIs into the corresponding public/assets directories. Wire new assets into the world generator and verify their scale against a meter. Color maps use sRGB, while normal, roughness and height maps are linear. Verify generated roads and terrain visually and against the collision mesh.

## Runtime decoder

The local decoder files in public/draco come from the installed Three.js Draco glTF decoder bundle. Draco is distributed under Apache License 2.0. [Draco project](https://github.com/google/draco)

## Additional model candidates

The official platform download flow may require an account. After signing in, use **Download 3D Model**, inspect the license shown for that exact file, and choose glTF or GLB. These listings have not been bundled, inspected or driven.

- [Porsche 911 GT3 RS by musiss](https://sketchfab.com/3d-models/porsche-911-gt3-rs-73a595bff7d5498fa1891c4a78787d26)
- [McLaren 720S LMGT3 Evo by MattDoesBlender](https://sketchfab.com/3d-models/mclaren-720s-lmgt3-evo-e44e0ec2dc864c08bf68b062bf32d7d3)
- [Lamborghini Aventador SVJ by SDC Performance](https://sketchfab.com/3d-models/lamborghini-aventador-svj-sdc-free-784e4656aca649cca55d6b18740a19b2). This listing credits other contributors. Verify the source of the base mesh before including a derivative.

## Impact audio

The game uses 75 short Vorbis recordings from Kenney's *Impact Sounds 1.0*: 15 families with five variations each, rotated during playback. Metal, tin, glass, wood, soft and generic impacts provide contact and body-panel layers. A mining strike supplies stone contact. The original recordings remain intact. Playback changes pitch, stereo position, timing and gain. Continuous rolling noise is synthesized. The local manifest records each file, SHA-256, source, retrieval URL, license and use. The distributor's original CC0 notice accompanies it. [Kenney](https://kenney.nl/assets/impact-sounds) · [Manifest](public/assets/audio/impact/manifest.json) · [License](public/assets/audio/impact/LICENSE.txt)

The imported coupe now uses its measured axle midpoint for body alignment. Each wheel assembly gets a pivot at its geometry center, its rolling radius is fitted to the physics radius, and the simulation supplies its translation, steering and spin. Damage creates instance-local body geometry on impact. Repair restores the original shared geometries and light materials and clears projected glazing cracks.

## Lakeside facade materials

Six Poly Haven CC0 texture sets at 1k (colour, OpenGL normal and roughness) in `public/assets/textures/facade/`, recorded with authors and SHA-256 in `public/assets/environment-manifest.json`:
- `white_rough_plaster` (walls, tinted per building)
- `rough_plaster_brick` (exposed brick houses)
- `rusty_metal_shutter` (shop shutters)
- `corrugated_iron_02` (awnings)
- `square_concrete_pavers` (sidewalks)
- `concrete_wall_006` (plinths, balconies, stair rooms)

