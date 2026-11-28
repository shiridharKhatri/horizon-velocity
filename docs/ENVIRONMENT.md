# Mountain circuit

The loop starts at the origin and follows positive Z. A closed Catmull-Rom spline sets the road centerline. The renderer and Rapier read the same indexed road and terrain geometry. The playable terrain spans 1,160 meters on each side. The distant ridge is scenery. The near landscape uses a static ground mesh and streams forest visibility in 110-meter cells. Terrain LOD, tunnels, buildings and terrain chunk streaming remain future work.

Roadside rails have static collision shapes. Trees and marker posts are decorative. Each forest cell instances trunks and cutout pine boughs using a branch from Poly Haven's photographed Pine Tree 01 texture atlas.

## Art sources

Each downloaded file has its path, author, source page, license and MD5 in public/assets/environment-manifest.json. The environment maps use the 1K editions. Albedo images are sRGB. Normal, roughness and opacity maps use linear data. The Radiance sky supplies background and image-based lighting.

- Sky and lighting use [Kloppenheim 06 Pure Sky](https://polyhaven.com/a/kloppenheim_06_puresky).
- Road uses [Asphalt Track](https://polyhaven.com/a/asphalt_track).
- Grassland uses [Grass Ground](https://polyhaven.com/a/grass_ground).
- Distant mountains use [Rocky Terrain](https://polyhaven.com/a/rocky_terrain).
- Bough color and opacity use [Pine Tree 01](https://polyhaven.com/a/pine_tree_01).
- Outdoor sound uses [Forest Ambience by TinyWorlds](https://opengameart.org/content/forest-ambience).

These downloaded assets are CC0. Poly Haven allows redistribution in games. [Poly Haven licensing](https://polyhaven.com/license)

## Replacing an environment asset

Use a locally bundled, redistributable image at the matching public asset path or change its loader path in src/engine/world.js. Keep color-space assignments and normal-map orientation consistent. Replace both foliage maps together, then adjust the bough UV crop for the new atlas. Record new attribution and a checksum before distributing. For HDRIs, supply an equirectangular Radiance HDR file and check both sky exposure and car paint highlights.
