// Drivable regions. "procedural" regions are generated in code; "geo" regions are built
// from real geographic data by `npm run build:region <id>` (see docs/GEODATA.md).
export const regions = Object.freeze([
  {
    id: 'alpine',
    name: 'Alpine Frontier',
    kind: 'procedural',
    detail: 'Fictional mountain circuit · open roads'
  },
  {
    id: 'pokhara',
    name: 'Pokhara · Phewa Lake',
    kind: 'geo',
    detail: 'Nepal · real roads, buildings and terrain',
    manifest: '/regions/pokhara/manifest.json',
    // Region origin and extent used by the build pipeline.
    origin: { lat: 28.2135, lon: 83.952 },
    size: 3000,
    chunk: 500,
    resolution: 5, // terrain grid spacing in metres
    dem: {
      source: 'https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N28_00_E083_00_DEM/Copernicus_DSM_COG_10_N28_00_E083_00_DEM.tif',
      name: 'Copernicus DEM GLO-30, tile N28 E083'
    },
    osm: 'data/raw/pokhara-osm.json',
    // Race circuit on real streets (waypoints in local metres): from Lakeside Road's junction
    // with Baidam Road east along the Baidam / Lakeside Marg dual road, south through the
    // eastern streets, west along the southern streets and back north up Lakeside Road.
    circuit: { name: 'Lakeside Circuit', via: [[565, -60], [1000, 125], [1100, 265], [1035, 390], [875, 405], [735, 580], [535, 575], [500, 300]] },
    // Buildings OSM lacks, traced from satellite imagery (Microsoft Global ML Building
    // Footprints, ODbL; quadkey 123130331 from dataset-links.csv). See docs/GEODATA.md.
    extraBuildings: { file: 'data/raw/msbuildings/123130331.geojsonl.gz', minConfidence: 0.8 },
    // Satellite land cover: where trees really are (ESA WorldCover 2021 v200, CC BY 4.0).
    landcover: {
      source: 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N27E081_Map.tif',
      name: 'ESA WorldCover 10 m 2021 v200, tile N27E081'
    },
    // Walls, fences, power poles and street lamps (separate Overpass query; see docs/GEODATA.md).
    barriers: 'data/raw/pokhara-barriers.json',
    // Detailed street section: Lakeside Road from Hallan Chowk south for ~470 m.
    // Buildings here get the Nepali building kit and real shop/hotel signboards from OSM.
    section: {
      name: 'Lakeside Road, Hallan Chowk to Barahi',
      road: 'Lakeside Road',
      bounds: { x0: 380, x1: 720, z0: -90, z1: 420 },
      corridor: 45,
      pois: 'data/raw/lakeside-pois.json',
      boats: { near: { x: 535, z: 577 }, count: 32 },
      // Paved lakeside walk with willows along Phewa's shore beside the section, and Barahi ghat.
      promenade: { bounds: { x0: 250, x1: 720, z0: -120, z1: 700 }, width: 4, inland: 2, ghat: { x: 344, z: 570 } }
    }
  }
])

export const regionById = id => regions.find(r => r.id === id) ?? regions[0]
