# Real-world regions (geodata pipeline)

Horizon Velocity can build drivable regions from real geographic data. The first one is
**Pokhara · Phewa Lake, Nepal**: a 3 × 3 km area around Lakeside and the east shore of
Phewa Lake, with the Annapurna range visible on the horizon.

## Data sources and licences

| Data | Source | Licence | Attribution shown in game |
|---|---|---|---|
| Roads, buildings, lakes, streams, land cover | OpenStreetMap via the Overpass API | ODbL 1.0 | "© OpenStreetMap contributors" in Credits (the in-game HUD and map carry no text) |
| Buildings OSM is missing (640 in Pokhara) | [Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints), traced from Bing satellite imagery; quadkey 123130331 | ODbL 1.0 | "© Microsoft" in Credits |
| Where trees grow | [ESA WorldCover 2021 v200](https://esa-worldcover.org), 10 m land cover from Sentinel-1/2, tile N27E081 (COG on AWS) | CC BY 4.0 | ESA WorldCover / Copernicus Sentinel credit in Credits |
| Elevation | Copernicus DEM GLO-30, tile N28 E083 (AWS Open Data, Cloud-Optimized GeoTIFF) | Copernicus DEM licence, free worldwide use with attribution | Full Copernicus/DLR/Airbus credit in Credits |
| Terrain, asphalt, rock and twig textures; HDRI sky | Poly Haven | CC0 | Credits |

The machine-readable record is `sources` in `public/regions/<id>/manifest.json`, including
the OSM data timestamp. Generated region files are a **derived database** of OSM data:
anyone redistributing them must keep the ODbL attribution and licence.
No Google Maps, Google Earth or Street View data is used: their terms forbid extracting data.
Esri World Imagery tiles were *viewed* once, outside the game, to check building placement
(OSM + Microsoft footprints drawn over the photo of Lakeside). Nothing derived from them is
stored or shipped.

**Building check (2026-11-29):** of 4019 OSM buildings, 3084 match a Microsoft footprint.
Most of the other 935 sit on real rooftops in the imagery: the ML model merges or misses
houses in dense blocks, so OSM buildings are all kept. Microsoft footprints with confidence
≥ 0.8 that match no OSM building and are not on a road or in water are added (640).

Raw downloads are kept in `data/raw/`, which is git-ignored:
- the Overpass query and its result
- cached DEM and land-cover windows
- `msbuildings/`: Microsoft footprint tile `123130331.geojsonl.gz` and `dataset-links.csv`

## Coordinate system

`src/geo/projection.js` holds the shared projection, used by the pipeline, the runtime and the tests.

- **Projection:** a local tangent plane on the WGS84 ellipsoid, centred on the region origin (Pokhara: 28.2135° N, 83.952° E).
- **Axes:** +x is east, +z is south (north is −z), and y is metres above mean sea level, taken directly from the DEM (EGM2008 geoid).
- **Accuracy:** across 3 km it agrees with great-circle distance to better than 0.1%, which a unit test checks. That is far below the DEM's own ±4 m accuracy.
- **Shared by everything:** terrain, roads, buildings, water and Rapier colliders all use the same coordinates.
- **Floating origin:** each region has its own origin, which keeps coordinates under ±2 km for this 3 km region. 32-bit precision there is better than a millimetre. Rebasing the origin while driving is *not* implemented. It will be needed for regions longer than about 10 km, such as the Prithvi Highway; those should be split into regions or get runtime rebasing.

## Pipeline: `npm run build:region pokhara`

`scripts/geo/build-region.mjs`, using `osm.mjs` and `dem.mjs`. The region settings are in `src/config/regions.js`.

1. **OSM input:** Overpass JSON (`out geom`) or a GeoJSON FeatureCollection. Multipolygon members are joined into rings; Phewa Lake keeps its island as a hole. OSM PBF is **not** read directly yet: convert it to GeoJSON first, for example with `osmium export`.
2. **DEM input:** any Cloud-Optimized GeoTIFF, as a local file or an HTTPS URL. Only the needed pixel window is fetched, using HTTP range requests, and then cached. Sampling is bicubic.
3. **Terrain grid:** 5 m resolution, 601 × 601 samples.
4. **Lakes:** the water level is the median DEM height inside the outline. The bed is lowered 3 m so a car that drives in sinks; the game then puts it back on the nearest road.
5. **Roads:**
   - Densified to 4 m, with a height profile smoothed along the road (±40 m).
   - **Junctions:** roads that share an OSM node are given one agreed height there. Each road's profile is corrected toward its junction heights (smoothed, with the junction re-pinned exactly). Before this, profiles disagreed by up to 6 m.
   - The terrain is flattened under the carriageway plus one grid cell; where roads overlap, the nearest centreline decides.
   - **Banks:** the verge may rise or fall at most 1:2.75 (about 20°) beyond the flattened zone, lakesides included.
   - Bridges (`bridge=*`) keep a straight deck between their ends and get their own collider.
6. **Buildings:** each footprint is extruded from the lowest ground under it, with walls continuing 0.6 m below so no side floats. Heights come from `height` or `building:levels` where tagged.
7. **Vegetation:** pines are scattered densely in mapped forest, sparsely in scrub, and procedurally on steep open slopes. None are placed on roads, buildings, water or fields.
8. **Terraces:** farmland on slopes steeper than about 4° is stepped into 2.2 m benches.
9. **Output:** `public/regions/pokhara/`
   - `manifest.json`: bounds, spawn, lakes, streams, roads for the map, sources, approximations, stats
   - `chunks/<cx>_<cz>.json`: 6 × 6 chunks of 500 m, each with heights, a surface mask, road runs, buildings and trees
   - `distant.bin`: the whole 1° DEM tile at about 330 m resolution, for the horizon

### Road heights (2026-11-30)

Road surfaces are levelled in stages, so roads stay smooth where they meet or run close together:

1. **Own profile.** Each road's DEM profile is smoothed over about ±40 m.
2. **Shared surface.** Every road point becomes a Gaussian mean (sigma 5 m) of the road points within 14 m, from any road, ignoring points more than 4 m above or below.
   - This fixed Baidam Road, a dual carriageway whose two halves were 1 m apart in height.
   - It also flattens hairpin bends.
3. **Minor roads fit bigger roads.** A minor road whose carriageway lies within two grid cells of a bigger road's takes that road's height.
4. **Graph fairing.** The road network is faired as one graph. Each OSM node holds a single height, smoothed toward its neighbours on the highest-class road through it.
5. **Lanes and bridges.** Footways, paths and bridges are fitted to the roads they join.

Fully levelled road cells are protected from later steps:
- bank capping;
- lake-shore lowering;
- the lake carving: lake cells under a carriageway are made dry.

Checked with a scan sampling the terrain every 0.5 m along every road. Bumps (deviation from an 8 m moving average) on primary, secondary and tertiary roads:

| Bump size | Before | After |
|---|---|---|
| Over 10 cm | 110 | 29 |
| Over 20 cm | 44 | 12 |

The remaining bumps are on steep (25–40%) hill roads and tracks, where the 5 m grid cannot hold two close legs of a road at different heights.

## Runtime: `src/engine/geoworld.js`

| Feature | Implementation |
|---|---|
| Chunk streaming | Asynchronous fetch within 950 m (at most 2 at once), unloaded beyond 1250 m, GPU buffers disposed |
| Colliders | Activated within 620 m and dropped beyond 760 m: Rapier heightfield terrain, convex-hull buildings, cylinder tree trunks, trimesh bridge decks. Road surfaces are the flattened terrain, so the road you see and the road you drive on match by construction |
| Level of detail | Two levels: 5 m chunks near the player, the ~330 m DEM mesh for everything else. The far mesh is sunk under the detailed region, and chunk skirts hide seams |
| Earth curvature | Distant terrain drops by d²/2R, about 125 m at 40 km |
| Depth precision | Real regions use a reversed depth buffer with a 90 km far plane |
| Roads | Asphalt, concrete and gravel materials by OSM `surface`; centre and edge lines on primary, secondary and tertiary roads |
| Buildings | Plaster colours common in Pokhara, window bays per 3 m floor, roller-shutter shop fronts at street level, grime near the ground |

## What is real and what is approximated

**From data:**
- road centrelines, curvature, junctions, classes and (where tagged) surface
- building footprints
- the Phewa Lake outline and island
- streams
- forest, scrub and farmland areas
- all terrain heights

**Approximated:** the manifest's `approximations` field records these.
- About 99% of buildings have no height tag in OSM and get 1–5 floors estimated from footprint area.
- Untagged roads are assumed asphalt. Widths are per-class defaults, narrowed to the gap between the buildings along each road (minimum 3 m). Footways and pedestrian streets are 2.4–4 m concrete lanes; paths are 2.2 m gravel. Steps are not drawn.
- OSM footprints that overlap a carriageway have their corners trimmed back to the road edge, or are dropped if a wall still crosses it.
- Terraces, lake depth and trees outside mapped forest and scrub are procedural.
- Tree species are not mapped. Trees are split by altitude between chir pine and a generic broadleaf crown standing in for sal, chilaune and similar: 85% broadleaf below about 950 m, 15% above about 1350 m.
- **Lakeshore** (`section.promenade`): the promenade follows the OSM Phewa outline 2 m inland. The willow spacing and the size and position of Barahi ghat are approximate, taken from the reference photos.
- **Lake water** is a planar reflection with procedural ripples. Its depth and colour are not measured.
- **Haze** is a height and distance fog tuned against the reference photos, not measured visibility.
- Copernicus GLO-30 is a *surface* model: canopy and roofs are partly baked into the heights. Roads are flattened, but forest areas can sit a few metres high.
- Building facades, roofs and shop fronts are procedural. Individual buildings are not modelled.
- **Walls and fences:** only those mapped in OSM (5 walls, 2 fences in this box), from `data/raw/pokhara-barriers.json` (Overpass: `barrier`, `power`, `highway=street_lamp`, `man_made=utility_pole`).
- **Utility poles:** procedural, every 38 m along main and residential roads, with sagging wires. OSM maps only 2 poles here. 505 poles in total.
- Not yet built: road signs, street lamps (none mapped), retaining walls (beyond terrace steps) and bridge railings.

## Verification (`npm run verify:region pokhara`)

Measured on the current build:

| Check | Result |
|---|---|
| Road points vs OSM ways | max 0.007 m over 3,084 samples |
| Road crossfall (height change across the carriageway) | median 0.15%, 95th percentile 4.6% |
| Height change across junctions (over 6 m) | median 0.21 m, 95th percentile 0.52 m (before the junction fix: 0.67 m and 1.82 m) |
| Bank slope 1–8 m beside the road edge | median 15%, 95th percentile 40% (before: 146%); the remaining outliers are mostly two roads at different heights running close together, e.g. switchbacks |
| Building corners above ground | 0 of 21,852 |
| Terrain vs DEM outside shaped areas | median 0.00 m, 99th percentile 3.25 m (the 99th includes road verges blended back to the hillside) |
| World Peace Pagoda (28.2014 N, 83.9447 E) | 1,102 m in game; published elevation about 1,100 m |
| Highest point in the distant terrain | 8,046 m (Annapurna I is 8,091 m; 330 m cells smooth the summit) |
| Phewa Lake surface | 794.5 m from Copernicus GLO-30. The often-quoted 742 m is an older figure; current global DEMs place the surface near 793–795 m |

Browser test `tests/pokhara.spec.js`:
- **What it checks:** the region loads on Lakeside Road, the car drives, R resets onto the nearest road, chunks stream in and out, and the OSM attribution is shown.
- **Frame profile:** headless Chromium, WebGPU, 1920×1080, Medium preset, driving.
  - **Before tree LOD:** 51 FPS mean, 4.05 M triangles.
  - **After tree LOD:** 57.5 FPS mean, p95 16.8 ms, 270 draws, 2.9 M triangles, 12 chunks loaded.

## Detailed street section: Lakeside Road (Hallan Chowk → ~470 m south)

Configured in `src/config/regions.js` (`section`); built by the pipeline and `src/engine/lakeside.js`.

- **Buildings (112):**
  - real OSM footprints, with the street-facing wall and setback found automatically;
  - shopfronts (roller shutters with some bays open and lit inside) only on the street-facing ground floor, on a raised concrete plinth with a step;
  - full-width signboards with the **real name** of the OSM shop, hotel or restaurant inside or just in front of the building, in English and Devanagari where `name:ne` is tagged. 73 buildings have one; buildings with no mapped business get no invented sign;
  - sloped corrugated awnings, balconies with railings on the upper floors;
  - rooftop black water tanks on stands, stair rooms and rebar stubs;
  - plaster tinted from a Lakeside palette, with exposed brick on some houses.
- **Street:** paved sidewalks from the black-and-white striped kerb to the shopfronts, up to 6 m wide, stopping at side streets; white centre dashes; street lamps; utility poles and wires.
- **Lake:** 32 wooden rowing boats near Barahi ghat, mostly blue with some red, pulled up on the shore or moored just off it. Boats are dynamic physics bodies that float, bob on waves, and can be pushed into the lake.
- **POI data:** `data/raw/lakeside-pois.json` (Overpass, ODbL): 884 named places, 298 with Nepali names.
- **Approximations:** facade layout (bays, balconies, awnings, tanks) is procedural, seeded per building, not modelled from each real building; signboard colours follow the business type, not the real sign.

### Reference imagery (used for comparison only, not shipped)

| Photo | Licence |
|---|---|
| [Lakeside Street Pokhara April 2026.jpg](https://commons.wikimedia.org/wiki/File:Lakeside_Street_Pokhara_April_2026.jpg) | CC BY-SA 4.0 |
| [Lakeside Pokhara 2025.jpg](https://commons.wikimedia.org/wiki/File:Lakeside_Pokhara_2025.jpg) | CC0 |
| [LakeSide Street - panoramio.jpg](https://commons.wikimedia.org/wiki/File:LakeSide_Street_-_panoramio.jpg) | CC BY-SA 3.0 |
| [View of Lakeside Pokhara.jpg](https://commons.wikimedia.org/wiki/File:View_of_Lakeside_Pokhara.jpg) | CC BY-SA 4.0 |
| [Phewa Lake Pokhara 2023 (5).jpg](https://commons.wikimedia.org/wiki/File:Phewa_Lake_Pokhara_2023_(5).jpg) | CC BY-SA 4.0 |

## Race circuit (`circuit`)

`region.circuit = { name, via: [[x, z], ...] }` builds a closed race route on real streets:
- shortest paths over the OSM road graph (car roads at least 4.5 m wide, no bridges) between consecutive waypoints, each leg strongly avoiding streets already used;
- then two Chaikin passes at junctions, resampling every 4 m, and heights from the shaped terrain.

It's written to `manifest.circuit` (`name`, `length`, `route`). Pokhara's Lakeside Circuit is 2.22 km through 8 waypoints. `CIRCUIT_DEBUG=1` logs each leg's length.

## Adding a region

1. Add an entry to `src/config/regions.js`: origin, size (a multiple of `chunk`), DEM tile URL and OSM file path.
2. Fetch OSM for the bounding box (see `data/raw/pokhara.overpassql`, and use a public mirror if the main server is busy), or export GeoJSON.
3. Run `npm run build:region <id>`.
4. The region appears automatically in Free Roam → region list.

Planned: Kathmandu Valley, Prithvi Highway, BP Highway, Nagarkot, Mustang and Chitwan. Long corridors such as the highways need runtime origin rebasing and multi-tile DEM reads first.
