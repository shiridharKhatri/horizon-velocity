// Build a streamed, game-ready region from OpenStreetMap + a DEM.
// Usage: node scripts/geo/build-region.mjs pokhara
// Output: public/regions/<id>/manifest.json, chunks/<cx>_<cz>.json, distant.bin
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { regionById } from '../../src/config/regions.js'
import { createProjection, metresPerDegree } from '../../src/geo/projection.js'
import { readOsm } from './osm.mjs'
import { readDem } from './dem.mjs'

const region = regionById(process.argv[2] || 'pokhara')
if (region.kind !== 'geo') throw new Error(`${region.id} is not a geographic region`)
const proj = createProjection(region.origin)
const half = region.size / 2, res = region.resolution
const N = region.size / res + 1 // samples per side (shared edges)
const per = region.chunk / res + 1
const chunksPerSide = region.size / region.chunk
const out = `public/regions/${region.id}`
const t0 = Date.now()
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a)

// --- helpers -------------------------------------------------------------------------
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t) }
const hash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296 }
function inRing(x, z, ring) { // ring: flat [x, z, ...]
  let inside = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i], zi = ring[i + 1], xj = ring[j], zj = ring[j + 1]
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside
  }
  return inside
}
const inPolygon = (x, z, rings) => inRing(x, z, rings[0]) && !rings.slice(1).some(r => inRing(x, z, r))
function bounds(flat) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
  for (let i = 0; i < flat.length; i += 2) { x0 = Math.min(x0, flat[i]); x1 = Math.max(x1, flat[i]); z0 = Math.min(z0, flat[i + 1]); z1 = Math.max(z1, flat[i + 1]) }
  return { x0, z0, x1, z1 }
}
const project = pts => pts.flatMap(([lat, lon]) => { const p = proj.toLocal(lat, lon); return [p.x, p.z] })
function densify(flat, step) {
  const outPts = [flat[0], flat[1]]
  for (let i = 2; i < flat.length; i += 2) {
    const ax = flat[i - 2], az = flat[i - 1], bx = flat[i], bz = flat[i + 1]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step))
    for (let k = 1; k <= n; k++) outPts.push(ax + (bx - ax) * k / n, az + (bz - az) * k / n)
  }
  return outPts
}
function ringArea(r) { let a = 0; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += (r[j] + r[i]) * (r[j + 1] - r[i + 1]); return Math.abs(a / 2) }
const gx = x => (x + half) / res, gz = z => (z + half) / res
const inside = (x, z, m = 0) => x >= -half - m && x <= half + m && z >= -half - m && z <= half + m

// --- inputs --------------------------------------------------------------------------
const features = readOsm(JSON.parse(readFileSync(region.osm, 'utf8')))
log(`OSM features: ${features.length}`)
const corner = [proj.toGeo(-half - 400, half + 400), proj.toGeo(half + 400, -half - 400)]
const dem = await readDem(region.dem.source, { south: corner[0].lat, north: corner[1].lat, west: corner[0].lon, east: corner[1].lon }, 0)
// Satellite land cover (ESA WorldCover 10 m): class 10 is tree cover. Used to put trees where
// the imagery shows them (gardens, shore, hill forest) and nowhere else.
const landcover = region.landcover ? await readDem(region.landcover.source, { south: corner[0].lat, north: corner[1].lat, west: corner[0].lon, east: corner[1].lon }, 0) : null
const coverAt = (x, z) => {
  if (!landcover) return 0
  const g = proj.toGeo(x, z), i = Math.floor((g.lon - landcover.west) / landcover.dLon), j = Math.floor((landcover.north - g.lat) / landcover.dLat)
  return landcover.data[Math.min(landcover.height - 1, Math.max(0, j)) * landcover.width + Math.min(landcover.width - 1, Math.max(0, i))]
}
if (landcover) log(`land cover window ${landcover.width}×${landcover.height}`)
log(`DEM window ${dem.width}×${dem.height} at ${(dem.dLat * metresPerDegree(region.origin.lat).lat).toFixed(1)} m`)

// --- terrain grid --------------------------------------------------------------------
const height = new Float32Array(N * N), mask = new Uint8Array(N * N)
// mask: 0 open ground, 1 road, 2 building, 3 water, 4 field, 5 forest, 6 scrub, 7 pavement
const MASK = { road: 1, building: 2, water: 3, field: 4, forest: 5, scrub: 6, pavement: 7 }
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const g = proj.toGeo(-half + i * res, -half + j * res)
  height[j * N + i] = dem.sample(g.lat, g.lon)
}
const raw = height.slice()
const sampleGrid = (grid, x, z) => {
  const fx = Math.min(N - 1.001, Math.max(0, gx(x))), fz = Math.min(N - 1.001, Math.max(0, gz(z)))
  const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j
  const a = grid[j * N + i], b = grid[j * N + i + 1], c = grid[(j + 1) * N + i], d = grid[(j + 1) * N + i + 1]
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz
}
function eachCell(rings, fn) { // calls fn(index) for grid points inside the polygon
  const b = bounds(rings[0])
  for (let j = Math.max(0, Math.floor(gz(b.z0))); j <= Math.min(N - 1, Math.ceil(gz(b.z1))); j++)
    for (let i = Math.max(0, Math.floor(gx(b.x0))); i <= Math.min(N - 1, Math.ceil(gx(b.x1))); i++)
      if (inPolygon(-half + i * res, -half + j * res, rings)) fn(j * N + i, i, j)
}
const polys = kind => features.filter(f => f.kind === kind && f.rings).map(f => ({ ...f, flat: f.rings.map(project) }))

// Land cover first (later layers win the mask).
for (const kind of ['scrub', 'forest', 'field']) for (const f of polys(kind)) eachCell(f.flat, k => { mask[k] = MASK[kind] })

// Terraces: farmland on a slope is stepped into 2.2 m benches (procedural approximation of
// the hillside terracing typical around Pokhara; OSM does not map individual terraces).
let terraced = 0
for (const f of polys('field')) eachCell(f.flat, (k, i, j) => {
  if (i < 1 || j < 1 || i > N - 2 || j > N - 2) return
  const slope = Math.hypot(raw[k + 1] - raw[k - 1], raw[k + N] - raw[k - N]) / (2 * res)
  if (slope < 0.07) return
  const step = 2.2, h = raw[k], base = Math.floor(h / step) * step
  height[k] = base + step * smooth(0.72, 1, (h - base) / step)
  terraced++
})

// Lakes: water level is the median DEM height inside the outline. The bed and banks are
// shaped after the roads (shapeShores below) so the water's edge is a clean contour.
const lakes = [], lakeOf = new Int16Array(N * N).fill(-1)
for (const f of polys('water')) {
  const samples = []
  eachCell(f.flat, k => samples.push(raw[k]))
  const level = samples.length ? samples.sort((a, b) => a - b)[samples.length >> 1] : null
  if (level === null) continue
  eachCell(f.flat, k => { mask[k] = MASK.water; lakeOf[k] = lakes.length })
  lakes.push({ name: f.tags['name:en'] || f.tags.name || 'lake', level: +level.toFixed(2), rings: f.flat.map(r => r.map(v => +v.toFixed(2))), id: f.id })
}

// Roads: densify, smooth the height profile along the road, then flatten the terrain
// under the carriageway and blend it into the verge.
const WIDTH = {
  primary: 9, primary_link: 7, secondary: 8, secondary_link: 6.5, tertiary: 7, tertiary_link: 6, trunk: 10,
  unclassified: 5.5, residential: 5, living_street: 4.5, service: 3.8, track: 3.2, road: 5,
  // Lanes mapped as footways and paths: Lakeside's narrow gullies between houses (motorbikes
  // use them), and hill trails. Without them mapped roads appeared to stop dead.
  pedestrian: 4, footway: 2.6, cycleway: 2.4, path: 2.2
}
const PAVED = new Set(['asphalt', 'paved', 'concrete', 'concrete:plates', 'concrete:lanes', 'paving_stones', 'sett', 'chipseal'])
const LOOSE = new Set(['dirt', 'unpaved', 'gravel', 'fine_gravel', 'ground', 'compacted', 'earth', 'mud', 'sand', 'pebblestone'])
function surfaceOf(tags) {
  const s = tags.surface
  if (s && s.startsWith('concrete')) return 'concrete'
  if (PAVED.has(s)) return 'asphalt'
  if (LOOSE.has(s)) return 'gravel'
  if (tags.highway === 'track' || tags.highway === 'path') return 'gravel'
  if (tags.highway === 'footway' || tags.highway === 'pedestrian' || tags.highway === 'cycleway') return 'concrete'
  return 'asphalt' // untagged: assumed paved (documented approximation)
}
const roads = features.filter(f => (f.kind === 'road' || (f.kind === 'path' && f.tags.highway !== 'steps')) && f.line).map(f => {
  const flat = densify(project(f.line), 4)
  // width tags are free text: "3.5", "3 m", and sometimes millimetres ("3800"). Anything
  // outside 1–30 m after that is ignored.
  let tagged = parseFloat(f.tags.width)
  if (tagged > 100) tagged /= 1000
  const width = tagged >= 1 && tagged <= 30 ? tagged : WIDTH[f.tags.highway] || 5
  return { id: f.id, tags: f.tags, flat, width, kind: f.tags.highway, surface: surfaceOf(f.tags), bridge: !!f.tags.bridge && f.tags.bridge !== 'no', name: f.tags['name:en'] || f.tags.name || '' }
}).filter(r => { for (let i = 0; i < r.flat.length; i += 2) if (inside(r.flat[i], r.flat[i + 1], 60)) return true; return false })
// Road widths: OSM rarely tags width, and per-class defaults are wider than many of
// Lakeside's lanes, so houses stood in the road. An untagged road is narrowed to the gap
// between the buildings along it (10th percentile of centreline clearance), never below 3 m.
{
  const CELLW = 20, edges = new Map()
  for (const f of polys('building')) {
    const r = f.flat[0]
    for (let i = 0; i < r.length; i += 2) {
      const ax = r[i], az = r[i + 1], bx = r[(i + 2) % r.length], bz = r[(i + 3) % r.length]
      for (let gz2 = Math.floor(Math.min(az, bz) / CELLW) - 1; gz2 <= Math.floor(Math.max(az, bz) / CELLW) + 1; gz2++)
        for (let gx2 = Math.floor(Math.min(ax, bx) / CELLW) - 1; gx2 <= Math.floor(Math.max(ax, bx) / CELLW) + 1; gx2++) {
          const key = gx2 + ',' + gz2
          if (!edges.has(key)) edges.set(key, [])
          edges.get(key).push(ax, az, bx, bz)
        }
    }
  }
  const clearance = (x, z) => {
    const arr = edges.get(Math.floor(x / CELLW) + ',' + Math.floor(z / CELLW))
    let best = Infinity
    if (arr) for (let i = 0; i < arr.length; i += 4) {
      const ax = arr[i], az = arr[i + 1], dx = arr[i + 2] - ax, dz = arr[i + 3] - az
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
      best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t))
    }
    return best
  }
  let narrowed = 0
  for (const r of roads) {
    if (r.width !== (WIDTH[r.kind] || 5)) continue // a valid width tag: keep it
    const c = []
    for (let i = 0; i < r.flat.length; i += 2) c.push(clearance(r.flat[i], r.flat[i + 1]))
    c.sort((a, b) => a - b)
    const fit = Math.max(3, 2 * (c[Math.floor(c.length * 0.1)] - 0.3))
    if (fit < r.width) { r.width = +fit.toFixed(2); narrowed++ }
  }
  log(`roads narrowed to fit between buildings: ${narrowed}`)
}
// Exact distance from a point to the nearest carriageway (0 = on the road). The 5 m grid
// mask misses narrow lanes, which let trees and footprints stand in the road.
const ROAD_CELL = 20, roadSegs = new Map()
for (const r of roads) for (let i = 0; i < r.flat.length - 2; i += 2) {
  const ax = r.flat[i], az = r.flat[i + 1], bx = r.flat[i + 2], bz = r.flat[i + 3], hw = r.width / 2
  for (let gz2 = Math.floor((Math.min(az, bz) - 12) / ROAD_CELL); gz2 <= Math.floor((Math.max(az, bz) + 12) / ROAD_CELL); gz2++)
    for (let gx2 = Math.floor((Math.min(ax, bx) - 12) / ROAD_CELL); gx2 <= Math.floor((Math.max(ax, bx) + 12) / ROAD_CELL); gx2++) {
      const key = gx2 + ',' + gz2
      if (!roadSegs.has(key)) roadSegs.set(key, [])
      roadSegs.get(key).push(ax, az, bx, bz, hw)
    }
}
function roadEdgeDist(x, z) {
  const arr = roadSegs.get(Math.floor(x / ROAD_CELL) + ',' + Math.floor(z / ROAD_CELL))
  if (!arr) return Infinity
  let best = Infinity
  for (let i = 0; i < arr.length; i += 5) {
    const ax = arr[i], az = arr[i + 1], dx = arr[i + 2] - ax, dz = arr[i + 3] - az
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.max(0, Math.hypot(x - ax - dx * t, z - az - dz * t) - arr[i + 4]))
  }
  return best
}
// Move footprint corners that stand on a carriageway back to its edge (plus 0.3 m).
function pushOffRoad(ring) {
  const out = ring.slice()
  for (let i = 0; i < out.length; i += 2) {
    const x = out[i], z = out[i + 1], arr = roadSegs.get(Math.floor(x / ROAD_CELL) + ',' + Math.floor(z / ROAD_CELL))
    if (!arr) continue
    for (let pass = 0; pass < 3; pass++) for (let k = 0; k < arr.length; k += 5) {
      const ax = arr[k], az = arr[k + 1], dx = arr[k + 2] - ax, dz = arr[k + 3] - az, need = arr[k + 4] + 0.3
      const px = out[i], pz = out[i + 1]
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)))
      const cx = ax + dx * t, cz = az + dz * t, d = Math.hypot(px - cx, pz - cz)
      if (d >= need || d < 1e-3) continue
      out[i] = cx + (px - cx) / d * need; out[i + 1] = cz + (pz - cz) / d * need
    }
  }
  return out
}
// True when any point of a footprint ring (edges sampled every metre) is on a carriageway.
function ringOnRoad(ring, margin = 0) {
  for (let i = 0; i < ring.length; i += 2) {
    const ax = ring[i], az = ring[i + 1], bx = ring[(i + 2) % ring.length], bz = ring[(i + 3) % ring.length]
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)))
    for (let s = 0; s < steps; s++) if (roadEdgeDist(ax + (bx - ax) * s / steps, az + (bz - az) * s / steps) <= margin) return true
  }
  return false
}
const target = new Float32Array(N * N), weight = new Float32Array(N * N)
// Bank shaping: distance from each cell to the nearest carriageway edge, and the road
// height there. Used after flattening to cap how steeply the verge may rise or fall.
const BANK_SLOPE = 0.36, SHOULDER = res, BANK_REACH = 30
const edgeDist = new Float32Array(N * N).fill(Infinity), edgeHeight = new Float32Array(N * N)
const centreDist = new Float32Array(N * N).fill(Infinity)
// Pass 1: each road's height profile, smoothed along the road (±40 m): real roads are graded,
// they do not follow every 30 m DEM undulation.
for (const r of roads) {
  const n = r.flat.length / 2
  const base = Array.from({ length: n }, (_, k) => sampleGrid(height, r.flat[2 * k], r.flat[2 * k + 1]))
  r.profile = base.map((_, k) => { let s = 0, c = 0; for (let o = -10; o <= 10; o++) { const v = base[k + o]; if (v !== undefined) { s += v; c++ } } return s / c })
}
// Road class, for deciding which road sets the height where two meet or run side by side.
const RANK = kind => ({ trunk: 6, primary: 5, primary_link: 5, secondary: 4, secondary_link: 4, tertiary: 3, tertiary_link: 3,
  unclassified: 2, residential: 2, living_street: 2, road: 2, service: 1, track: 1 })[kind] ?? 0 // 0: footways, paths
// Pass 1b: roads that run side by side must agree on their height. A dual carriageway is
// mapped as two one-way roads ~9 m apart, each smoothed from its own DEM samples: on Baidam
// Road they came out a metre apart, and the 5 m terrain grid between them mixed the two,
// leaving 20-40 cm steps along both. Hairpins (two legs of one road metres apart) had the
// same problem, worse. Each road point becomes a Gaussian-weighted mean (sigma 5 m, within
// 14 m) of every road point near it, from any road, ignoring points more than 4 m above or
// below it (a road passing over or far above another stays separate). Lanes (footways,
// paths) and bridges are left out; lanes conform to roads at junctions in pass 2.
{
  const LANES = new Set(['footway', 'path', 'pedestrian', 'cycleway'])
  const field = roads.filter(r => !r.bridge && !LANES.has(r.kind))
  const CELL = 14, SIGMA2 = 2 * 5 * 5, grid = new Map()
  for (const r of field) for (let k = 0; k < r.profile.length; k++) {
    const key = Math.floor(r.flat[2 * k] / CELL) + ',' + Math.floor(r.flat[2 * k + 1] / CELL)
    if (!grid.has(key)) grid.set(key, [])
    grid.get(key).push([r, k])
  }
  let moved = 0
  for (let pass = 0; pass < 3; pass++) {
    const next = new Map(field.map(r => [r, r.profile.slice()]))
    for (const r of field) for (let k = 0; k < r.profile.length; k++) {
      const x = r.flat[2 * k], z = r.flat[2 * k + 1], h = r.profile[k], ci = Math.floor(x / CELL), cj = Math.floor(z / CELL)
      let s = 0, w = 0
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) for (const [o, m] of grid.get((ci + di) + ',' + (cj + dj)) ?? []) {
        const d2 = (o.flat[2 * m] - x) ** 2 + (o.flat[2 * m + 1] - z) ** 2, oh = o.profile[m]
        if (d2 > CELL * CELL || (d2 > 0.01 && Math.abs(oh - h) > 4)) continue // the same node: always
        const wt = Math.exp(-d2 / SIGMA2)
        s += oh * wt; w += wt
      }
      next.get(r)[k] = s / w
    }
    for (const r of field) { const n = next.get(r); for (let k = 0; k < n.length; k++) moved = Math.max(moved, Math.abs(n[k] - r.profile[k])); r.profile = n }
  }
  log(`road surface field: ${field.length} roads blended (largest change ${moved.toFixed(2)} m)`)
  // Then a minor road whose carriageway lies within two grid cells of a bigger road's takes
  // that road's height (a service lane 8 m beside Lakeside Marg sat 1 m below it: the cells
  // between them stepped), fading back to its own over the next two cells.
  let conformed = 0
  for (const r of field) for (let k = 0; k < r.profile.length; k++) {
    const x = r.flat[2 * k], z = r.flat[2 * k + 1], ci = Math.floor(x / CELL), cj = Math.floor(z / CELL), rank = RANK(r.kind)
    let best = null
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) for (const [o, m] of grid.get((ci + di) + ',' + (cj + dj)) ?? []) {
      if (RANK(o.kind) <= rank || m + 1 >= o.profile.length) continue
      const ax = o.flat[2 * m], az = o.flat[2 * m + 1], dx = o.flat[2 * m + 2] - ax, dz = o.flat[2 * m + 3] - az
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
      const d = Math.hypot(x - ax - dx * t, z - az - dz * t), h = o.profile[m] + (o.profile[m + 1] - o.profile[m]) * t
      const gap = d - (o.width + r.width) / 2
      if (Math.abs(h - r.profile[k]) > 4 || (best && gap >= best.gap)) continue
      best = { gap, h }
    }
    if (!best || best.gap > 4 * res) continue
    const w = 1 - smooth(2 * res, 4 * res, best.gap)
    r.profile[k] += (best.h - r.profile[k]) * w
    conformed++
  }
  log(`minor road points fitted to a bigger road beside them: ${conformed}`)
}
// Pass 2: junctions. Roads that share an OSM node must agree on its height; separately
// smoothed profiles could differ by metres on a hillside, leaving a step where they meet.
// Each shared node gets the mean height, and each road's profile is corrected toward its
// anchors (linear between anchors, fading out over 40 m beyond the outermost one).
const nodeKey = (x, z) => `${x.toFixed(2)},${z.toFixed(2)}`
const shared = new Map()
for (const r of roads) for (let k = 0; k < r.flat.length / 2; k++) {
  const key = nodeKey(r.flat[2 * k], r.flat[2 * k + 1])
  if (!shared.has(key)) shared.set(key, [])
  shared.get(key).push([r, k])
}
// Pass 2a: fair the road network as one graph. Every OSM node is one height shared by all
// the roads through it, smoothed toward its neighbours along those roads (Laplacian, 30
// passes, about +-15 m). Smoothing each road separately with its junctions pinned left
// kinks at the pins, and two junctions 3 m apart pinned 5 m apart (a hill road at a cliff
// edge) made a step. A node takes its neighbours from the highest class of road through it,
// so a service drive does not bend a main road. Footways/paths and bridges are left out;
// pass 2 below fits them to the roads they join.
{
  const nodes = new Map()
  const graphed = roads.filter(r => !r.bridge && RANK(r.kind) > 0)
  for (const r of graphed) for (let k = 0; k < r.profile.length; k++) {
    const key = nodeKey(r.flat[2 * k], r.flat[2 * k + 1])
    let node = nodes.get(key)
    if (!node) nodes.set(key, node = { rank: 0, sum: 0, count: 0, nbrs: [] })
    const rank = RANK(r.kind)
    if (rank > node.rank) Object.assign(node, { rank, sum: 0, count: 0, nbrs: [] })
    if (rank < node.rank) continue
    node.sum += r.profile[k]; node.count++
    for (const o of [k - 1, k + 1]) if (o >= 0 && o < r.profile.length) node.nbrs.push(nodeKey(r.flat[2 * o], r.flat[2 * o + 1]))
  }
  for (const node of nodes.values()) { node.h = node.sum / node.count; node.nbrs = node.nbrs.map(key => nodes.get(key)) }
  const list = [...nodes.values()]
  for (let it = 0; it < 30; it++) {
    for (const node of list) node.next = node.nbrs.length ? (node.h + node.nbrs.reduce((s, o) => s + o.h, 0) / node.nbrs.length) / 2 : node.h
    for (const node of list) node.h = node.next
  }
  for (const r of graphed) for (let k = 0; k < r.profile.length; k++) r.profile[k] = nodes.get(nodeKey(r.flat[2 * k], r.flat[2 * k + 1])).h
  log(`road graph faired: ${list.length} nodes`)
}
let junctions = 0, worstGap = 0
for (const users of shared.values()) {
  if (new Set(users.map(u => u[0])).size < 2) continue
  junctions++
  // Roads set the height; footways and paths that join them conform (a footway's own DEM
  // profile pulled Lakeside Road into a 28 cm bump where one joins it).
  // The same goes up the hierarchy: a service drive or track meeting a main road takes the
  // main road's height (averaging them bent the main road by up to 5 m at a junction).
  const top = Math.max(...users.map(([r]) => RANK(r.kind)))
  const leaders = users.filter(([r]) => RANK(r.kind) === top)
  const mean = leaders.reduce((s, [r, k]) => s + r.profile[k], 0) / leaders.length
  for (const [r, k] of users) { worstGap = Math.max(worstGap, Math.abs(r.profile[k] - mean)); (r.anchors ??= []).push([k, mean - r.profile[k]]) }
}
const along = r => { const d = [0]; for (let k = 1; k < r.flat.length / 2; k++) d.push(d[k - 1] + Math.hypot(r.flat[2 * k] - r.flat[2 * k - 2], r.flat[2 * k + 1] - r.flat[2 * k - 1])); return d }
for (const r of roads) {
  if (!r.anchors) continue
  const a = r.anchors.sort((p, q) => p[0] - q[0]), dist = along(r), n = dist.length
  const correction = k => {
    if (k <= a[0][0]) return a[0][1] * Math.max(0, 1 - (dist[a[0][0]] - dist[k]) / 40)
    const last = a[a.length - 1]
    if (k >= last[0]) return last[1] * Math.max(0, 1 - (dist[k] - dist[last[0]]) / 40)
    let i = 0; while (a[i + 1][0] < k) i++
    const [k0, c0] = a[i], [k1, c1] = a[i + 1], t = (dist[k] - dist[k0]) / Math.max(1e-6, dist[k1] - dist[k0])
    return c0 + (c1 - c0) * t
  }
  // Smooth the correction itself (±12 m) so anchors do not leave a kink, then re-pin the
  // anchors exactly so every road still meets its junction at the agreed height.
  const raw = Array.from({ length: n }, (_, k) => correction(k))
  const eased = raw.map((_, k) => { let s = 0, c = 0; for (let o = -3; o <= 3; o++) { const v = raw[k + o]; if (v !== undefined) { s += v; c++ } } return s / c })
  for (const [k] of a) for (let o = -2; o <= 2; o++) if (eased[k + o] !== undefined) eased[k + o] += (raw[k + o] - eased[k + o]) * (1 - Math.abs(o) / 3)
  for (let k = 0; k < n; k++) r.profile[k] += eased[k]
}
log(`junctions reconciled: ${junctions} (largest disagreement ${worstGap.toFixed(2)} m)`)
for (const r of roads) if (r.bridge) { const n = r.profile.length; for (let k = 0; k < n; k++) r.profile[k] = r.profile[0] + (r.profile[n - 1] - r.profile[0]) * k / Math.max(1, n - 1) }
// Pass 3: lay the roads into the terrain. Real roads first; lanes (footways, paths) only
// shape ground no road has shaped, so a footway beside a road cannot leave a lip in it.
const LANE = new Set(['footway', 'path', 'pedestrian', 'cycleway'])
const byRoad = new Uint8Array(N * N)
let dried = 0
roads.sort((a, b) => LANE.has(a.kind) - LANE.has(b.kind))
for (const r of roads) {
  const lane = LANE.has(r.kind)
  const n = r.flat.length / 2, profile = r.profile
  if (r.bridge) continue
  // Full flattening reaches one grid cell past the edge so bilinear sampling across the
  // carriageway stays level; the verge then blends back to the hillside over 5 m.
  const halfW = r.width / 2, flat = halfW + res, reach = halfW + BANK_REACH
  for (let k = 0; k < n - 1; k++) {
    const ax = r.flat[2 * k], az = r.flat[2 * k + 1], bx = r.flat[2 * k + 2], bz = r.flat[2 * k + 3]
    const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz || 1
    for (let j = Math.max(0, Math.floor(gz(Math.min(az, bz) - reach))); j <= Math.min(N - 1, Math.ceil(gz(Math.max(az, bz) + reach))); j++)
      for (let i = Math.max(0, Math.floor(gx(Math.min(ax, bx) - reach))); i <= Math.min(N - 1, Math.ceil(gx(Math.max(ax, bx) + reach))); i++) {
        const x = -half + i * res, z = -half + j * res
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2))
        const d = Math.hypot(x - ax - dx * t, z - az - dz * t)
        if (d > reach) continue
        const idx = j * N + i, roadH = profile[k] + (profile[k + 1] - profile[k]) * t
        const edge = Math.max(0, d - halfW)
        if (edge < edgeDist[idx] && !(lane && byRoad[idx])) { edgeDist[idx] = edge; edgeHeight[idx] = roadH }
        if (d > flat + 5) continue
        const w = 1 - smooth(flat, flat + 5, d)
        // Full-weight cells belong to the road whose centreline is nearest; first-come used
        // to let a steep side street overwrite the main road's surface near every junction.
        if (lane && byRoad[idx]) continue
        if (w > weight[idx] || (w === weight[idx] && d < centreDist[idx])) { weight[idx] = w; target[idx] = roadH; centreDist[idx] = d; if (!lane) byRoad[idx] = 1 }
        if (d < halfW && mask[idx] !== MASK.water) mask[idx] = MASK.road
        // A carriageway is never lake: where an OSM lake outline overlaps a road, the shore
        // shaping below carved the road's outer half down into the lakebed (a 25 m drop in
        // the middle of a hill road north of Phewa).
        if (!lane && d <= flat && lakeOf[idx] >= 0) { lakeOf[idx] = -1; mask[idx] = d < halfW ? MASK.road : 0; dried++ }
      }
  }
}
for (let k = 0; k < N * N; k++) if (weight[k] > 0) height[k] += (target[k] - 0.06 - height[k]) * weight[k]
// Cap the bank beside each road: level across the flattened verge (one grid cell), then at most 1:2.75 (about 20°)
// up or down until it meets the natural slope. The 5 m grid otherwise turned hillside cuts
// into near-vertical steps at the tarmac edge that lifted any wheel that touched them.
let banked = 0
for (let k = 0; k < N * N; k++) {
  // Water cells too: a lake bed lowered beside a road otherwise left a sheer drop; capping it
  // gives a sloping shore that emerges from the water.
  // Fully levelled road cells keep their road's height: inside two overlapping carriageways
  // the edge record belongs to whichever road came first, not the nearest, and capping to it
  // undid the levelling at junctions and between parallel roads.
  if (!Number.isFinite(edgeDist[k]) || weight[k] >= 1) continue
  const allowed = BANK_SLOPE * Math.max(0, edgeDist[k] - SHOULDER), road = edgeHeight[k] - 0.06
  const capped = Math.min(road + allowed, Math.max(road - allowed, height[k]))
  if (Math.abs(capped - height[k]) > 0.01) { height[k] = capped; banked++ }
}
// Shores. The lake polygon is drawn flat at the water level, so the ground must cross that
// level right at its exact outline: land just outside slopes smoothly up from the waterline,
// and the bed inside shelves smoothly down to 3 m deep. Using exact distance to the polygon
// boundary avoids 5 m grid steps, dark ledges, and shore cutouts.
const SHORE_REACH = 8 // grid steps (40 m at 5 m) over which shore slopes are shaped
function shapeShores() {
  const steps = new Uint8Array(N * N), nearLake = new Int16Array(N * N).fill(-1)
  let frontier = []
  for (let k = 0; k < N * N; k++) {
    if (lakeOf[k] < 0) continue
    const i = k % N, j = (k / N) | 0
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di, b = j + dj
      if (a < 0 || b < 0 || a >= N || b >= N) continue
      const n = b * N + a
      if (lakeOf[n] >= 0) continue
      if (!steps[k]) { steps[k] = 1; nearLake[k] = lakeOf[k]; frontier.push(k) }
      if (!steps[n]) { steps[n] = 1; nearLake[n] = lakeOf[k]; frontier.push(n) }
    }
  }
  for (let d = 2; d <= SHORE_REACH && frontier.length; d++) {
    const next = []
    for (const k of frontier) {
      const i = k % N, j = (k / N) | 0, wet = lakeOf[k] >= 0
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = i + di, b = j + dj
        if (a < 0 || b < 0 || a >= N || b >= N) continue
        const n = b * N + a
        if (steps[n] || (lakeOf[n] >= 0) !== wet || (wet && d > 4)) continue
        steps[n] = d; nearLake[n] = nearLake[k]; next.push(n)
      }
    }
    frontier = next
  }
  // Spatial hash of lake boundary segments (25 m cells) for fast exact edge distance.
  const CELL = 25
  const segGrids = lakes.map(l => {
    const grid = new Map()
    for (const r of l.rings) {
      for (let i = 0; i < r.length - 2; i += 2) {
        const ax = r[i], az = r[i + 1], bx = r[i + 2], bz = r[i + 3]
        const x0 = Math.floor((Math.min(ax, bx) - 50) / CELL), x1 = Math.floor((Math.max(ax, bx) + 50) / CELL)
        const z0 = Math.floor((Math.min(az, bz) - 50) / CELL), z1 = Math.floor((Math.max(az, bz) + 50) / CELL)
        for (let gz2 = z0; gz2 <= z1; gz2++) for (let gx2 = x0; gx2 <= x1; gx2++) {
          const key = `${gx2},${gz2}`
          let arr = grid.get(key)
          if (!arr) { arr = []; grid.set(key, arr) }
          arr.push(ax, az, bx, bz)
        }
      }
    }
    return grid
  })
  const distToLake = (li, x, z) => {
    const arr = segGrids[li].get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`)
    if (!arr) return 45
    let best2 = Infinity
    for (let i = 0; i < arr.length; i += 4) {
      const ax = arr[i], az = arr[i + 1], dx = arr[i + 2] - ax, dz = arr[i + 3] - az
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
      const d2 = (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2
      if (d2 < best2) best2 = d2
    }
    return Math.sqrt(best2)
  }
  let shaped = 0
  for (let k = 0; k < N * N; k++) {
    const wet = lakeOf[k] >= 0, d = steps[k]
    if (!wet && !d) continue
    const li = wet ? lakeOf[k] : nearLake[k], lvl = lakes[li].level
    let h = height[k]
    if (wet) {
      if (!d) h = Math.min(h, lvl - 3)
      else {
        const dEdge = distToLake(li, -half + (k % N) * res, -half + ((k / N) | 0) * res)
        h = Math.min(h, lvl - Math.min(3, 0.1 + dEdge * 0.28))
      }
    } else if (mask[k] === MASK.road || weight[k] >= 1) { // carriageway and its levelled verge
      h = Math.max(h, lvl + 0.15)
    } else {
      const dEdge = distToLake(li, -half + (k % N) * res, -half + ((k / N) | 0) * res)
      // Gently slope up from the waterline; only cap Copernicus canopy cliffs right beside the shore.
      h = Math.max(h, lvl + 0.04 + dEdge * 0.06)
      if (dEdge < 25) h = Math.min(h, lvl + 0.35 + 0.6 * dEdge)
    }
    if (Math.abs(h - height[k]) > 0.01) { height[k] = h; shaped++ }
  }
  return shaped
}
if (process.env.ROAD_DEBUG) writeFileSync(process.env.ROAD_DEBUG, JSON.stringify(roads.map(r => ({ name: r.name, kind: r.kind, width: r.width, bridge: r.bridge, flat: Array.from(r.flat), profile: r.profile }))))
const shoreShaped = shapeShores()
// Re-apply road bank limits on land cells so a shore cap never steepens a road verge.
for (let k = 0; k < N * N; k++) {
  if (lakeOf[k] >= 0 || !Number.isFinite(edgeDist[k]) || weight[k] >= 1) continue
  const allowed = BANK_SLOPE * Math.max(0, edgeDist[k] - SHOULDER), road = edgeHeight[k] - 0.06
  const capped = Math.min(road + allowed, Math.max(road - allowed, height[k]))
  if (Math.abs(capped - height[k]) > 0.01) height[k] = capped
}
log(`shore points shaped: ${shoreShaped}`)
log(`roads: ${roads.length}, lake cells under roads made dry: ${dried}, bank cells reshaped: ${banked}, terraced cells: ${terraced}, lakes: ${lakes.map(l => `${l.name} @ ${l.level} m`).join(', ')}`)

// Buildings: extruded footprints standing on the lowest ground under them, walls
// continuing down so no side floats. Heights from OSM where tagged, else approximated.
const buildings = []
let tagged = 0
// Satellite-derived footprints (Microsoft Global ML Building Footprints, ODbL, traced from
// Bing imagery) add the buildings OSM is missing. A footprint is skipped when it matches an
// OSM building, lies on a road or in water, or is low-confidence.
const osmBuildings = polys('building')
const extraBuildings = []
if (region.extraBuildings && existsSync(region.extraBuildings.file)) {
  const CELLB = 30, grid = new Map(), key = (x, z) => `${Math.floor(x / CELLB)},${Math.floor(z / CELLB)}`
  const centre = r => { let x = 0, z = 0; const n = r.length / 2; for (let i = 0; i < r.length; i += 2) { x += r[i]; z += r[i + 1] } return [x / n, z / n] }
  for (const f of osmBuildings) { const c = centre(f.flat[0]); const k = key(...c); if (!grid.has(k)) grid.set(k, []); grid.get(k).push({ ring: f.flat[0], c }) }
  const lines = gunzipSync(readFileSync(region.extraBuildings.file)).toString().split('\n')
  const lat0 = region.origin.lat, lon0 = region.origin.lon, span = (region.size / 2 + 50) / metresPerDegree(lat0).lat
  let n = 0
  for (const line of lines) {
    const at = line.indexOf('[[[')
    if (at < 0) continue
    const lon = parseFloat(line.slice(at + 3)), lat = parseFloat(line.slice(line.indexOf(',', at) + 1))
    if (Math.abs(lat - lat0) > span || Math.abs(lon - lon0) > span * 1.2) continue
    const f = JSON.parse(line)
    if ((f.properties.confidence ?? 1) < region.extraBuildings.minConfidence) continue
    const ring = f.geometry.coordinates[0].flatMap(([lo, la]) => { const p = proj.toLocal(la, lo); return [p.x, p.z] })
    const c = centre(ring), area = ringArea(ring)
    if (!inside(c[0], c[1]) || area < 12 || area > 2500) continue
    const m = mask[Math.round(gz(c[1])) * N + Math.round(gx(c[0]))]
    if (m === MASK.water || m === MASK.road || ringOnRoad(ring, 0.5)) continue
    let dup = false
    for (let a = -1; a <= 1 && !dup; a++) for (let b = -1; b <= 1 && !dup; b++) for (const o of grid.get(key(c[0] + a * CELLB, c[1] + b * CELLB)) || [])
      if (inPolygon(c[0], c[1], [o.ring]) || inPolygon(o.c[0], o.c[1], [ring]) || Math.hypot(o.c[0] - c[0], o.c[1] - c[1]) < 4) { dup = true; break }
    if (dup) continue
    extraBuildings.push({ id: `ms/${n++}`, kind: 'building', tags: { building: 'yes', source: 'microsoft' }, flat: [ring] })
  }
  log(`satellite footprints added where OSM has none: ${extraBuildings.length}`)
}
let onRoadOsm = 0, edgeOsm = 0
for (const f of [...osmBuildings, ...extraBuildings]) {
  let ring = f.flat[0]
  if (!f.tags.source && ringOnRoad(f.flat[0])) {
    // OSM footprint overlapping a carriageway (centreline offsets of 1–2 m are common).
    // Dropped when its centre stands in the road.
    let cx0 = 0, cz0 = 0; for (let i = 0; i < ring.length; i += 2) { cx0 += ring[i]; cz0 += ring[i + 1] }
    cx0 /= ring.length / 2; cz0 /= ring.length / 2
    if (roadEdgeDist(cx0, cz0) === 0) { onRoadOsm++; continue }
    // Trim the corners back to the road edge; drop it if a wall still crosses the road.
    const trimmed = pushOffRoad(ring)
    if (ringOnRoad(trimmed) || ringArea(trimmed) < 8) { onRoadOsm++; continue }
    ring = f.flat[0] = trimmed
    edgeOsm++
  }
  const c = bounds(ring), cx = (c.x0 + c.x1) / 2, cz = (c.z0 + c.z1) / 2
  if (!inside(cx, cz)) continue
  const area = ringArea(ring)
  if (area < 8) continue
  let lo = Infinity, hi = -Infinity
  for (let i = 0; i < ring.length; i += 2) { const h = sampleGrid(height, ring[i], ring[i + 1]); lo = Math.min(lo, h); hi = Math.max(hi, h) }
  const levelsTag = parseFloat(f.tags['building:levels']), heightTag = parseFloat(f.tags.height)
  const rnd = hash(f.id)
  let levels = levelsTag || (area < 45 ? 1 + Math.round(rnd) : area < 160 ? 2 + Math.round(rnd * 1.4) : 3 + Math.round(rnd * 2))
  const approx = !(levelsTag || heightTag)
  if (!approx) tagged++
  const tall = heightTag || levels * 3.05 + 0.5
  buildings.push({ id: f.id, ring: ring.map(v => +v.toFixed(2)), bottom: +(lo - 0.6).toFixed(2), top: +(hi + tall).toFixed(2), levels, approx, kind: f.tags.building, tone: Math.floor(rnd * 997) })
  eachCell([ring], k => { mask[k] = MASK.building })
}
log(`buildings: ${buildings.length} (${tagged} with OSM height/levels); OSM footprints trimmed back from a road edge: ${edgeOsm}, dropped as still blocking a road: ${onRoadOsm}`)



// Trees: where satellite land cover shows tree cover (WorldCover), denser inside mapped
// forest, sparse in scrub. Without land cover data: procedural on steep open ground.
const trees = []
let mapped = 0, procedural = 0
for (let z = -half; z < half; z += 6) for (let x = -half; x < half; x += 6) {
  const rnd = hash(`${x},${z}`), px = x + rnd * 5, pz = z + hash(`${z},${x}`) * 5
  const k = Math.round(gz(pz)) * N + Math.round(gx(px)), m = mask[k]
  if (m === MASK.road || m === MASK.building || m === MASK.water || (m === MASK.field && !landcover)) continue
  if (roadEdgeDist(px, pz) < 2.5) continue // trunks clear of the carriageway and its verge
  const slope = k > N && k < N * N - N ? Math.hypot(raw[k + 1] - raw[k - 1], raw[k + N] - raw[k - N]) / (2 * res) : 0
  const lc = landcover ? coverAt(px, pz) : null, cover = lc === 10
  // Built-up cells (50): WorldCover's 10 m pixels class small gardens between houses as
  // built-up, so the open ground there gets sparse garden trees (approximation).
  const p = landcover
    ? (cover ? (m === MASK.forest ? 0.75 : m === MASK.field ? 0.3 : m === MASK.scrub ? 0.4 : 0.5) : lc === 50 && !m ? 0.16 : (m === MASK.forest ? 0.12 : m === MASK.scrub ? 0.08 : 0))
    : m === MASK.forest ? 0.7 : m === MASK.scrub ? 0.18 : slope > 0.3 ? 0.22 : 0.012
  if (hash(`t${x}${z}`) > p) continue
  const scale = m === MASK.scrub ? 3 + rnd * 4 : lc === 50 ? 6 + rnd * 7 : 8 + rnd * 12
  trees.push(+px.toFixed(1), +sampleGrid(height, px, pz).toFixed(2), +pz.toFixed(1), +scale.toFixed(1))
  if (m === MASK.forest || m === MASK.scrub) mapped++; else procedural++
}
log(`trees: ${trees.length / 4} (${mapped} in mapped forest/scrub, ${procedural} ${landcover ? 'from satellite tree cover elsewhere' : 'procedural on slopes'})`)

// Streams and rivers: ribbons draped on the terrain (visual only).
const streams = features.filter(f => f.kind === 'waterway').map(f => ({ width: f.tags.waterway === 'river' ? 14 : 3, pts: densify(project(f.line), 6).map(v => +v.toFixed(1)) }))

// Barriers and utility poles. OSM maps few of them here, so mapped ones are used exactly and
// poles are also placed procedurally along roads (documented as an approximation).
const BARRIER = { wall: [2, 0.25], city_wall: [3, 0.6], retaining_wall: [1.6, 0.35], fence: [1.5, 0.06], guard_rail: [0.75, 0.1], railing: [1.1, 0.06] }
const barriers = [], poles = []
let osmPoles = 0
if (region.barriers && existsSync(region.barriers)) {
  for (const e of JSON.parse(readFileSync(region.barriers, 'utf8')).elements) {
    const t = e.tags || {}
    if (e.type === 'way' && e.geometry && BARRIER[t.barrier]) {
      const [defaultHeight, thickness] = BARRIER[t.barrier]
      const pts = densify(project(e.geometry.map(g => [g.lat, g.lon])), 2)
      if (!pts.some((v, i) => i % 2 === 0 && inside(v, pts[i + 1]))) continue
      barriers.push({ kind: t.barrier, height: +(parseFloat(t.height) || defaultHeight).toFixed(2), thickness, pts: pts.map(v => +v.toFixed(2)) })
    } else if (e.type === 'node' && (t.power === 'pole' || t.power === 'tower' || t.highway === 'street_lamp' || t.man_made === 'utility_pole')) {
      const q = proj.toLocal(e.lat, e.lon)
      if (!inside(q.x, q.z)) continue
      poles.push({ x: q.x, z: q.z, height: t.highway === 'street_lamp' ? 6 : 9, kind: t.highway === 'street_lamp' ? 'lamp' : 'pole', source: 'osm' })
      osmPoles++
    }
  }
}
const POLE_SPACING = 38, wires = []
const maskAt = (x, z) => mask[Math.round(gz(z)) * N + Math.round(gx(x))]
for (const r of roads) {
  if (r.bridge || !['primary', 'secondary', 'tertiary', 'unclassified', 'residential'].includes(r.kind)) continue
  let carried = POLE_SPACING * hash(r.id), previous = null
  for (let k = 1; k < r.flat.length / 2; k++) {
    const ax = r.flat[2 * k - 2], az = r.flat[2 * k - 1], bx = r.flat[2 * k], bz = r.flat[2 * k + 1]
    const len = Math.hypot(bx - ax, bz - az)
    carried += len
    if (carried < POLE_SPACING) continue
    carried = 0
    const off = r.width / 2 + 1.2, x = bx + (bz - az) / len * off, z = bz - (bx - ax) / len * off
    if (!inside(x, z, -2)) { previous = null; continue }
    const m = maskAt(x, z)
    if (m === MASK.road || m === MASK.building || m === MASK.water || poles.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < 64)) { previous = null; continue }
    const pole = { x, z, height: 9, kind: 'pole', source: 'procedural' }
    poles.push(pole)
    if (previous && Math.hypot(previous.x - x, previous.z - z) < POLE_SPACING * 1.8) wires.push([previous, pole])
    previous = pole
  }
}
for (const p of poles) p.y = sampleGrid(height, p.x, p.z)
for (const b of barriers) b.base = Array.from({ length: b.pts.length / 2 }, (_, k) => +sampleGrid(height, b.pts[2 * k], b.pts[2 * k + 1]).toFixed(2))
log(`barriers: ${barriers.length} (${barriers.map(b => b.kind).join(', ')}), poles: ${poles.length} (${osmPoles} from OSM), wire spans: ${wires.length}`)

// --- detailed street section ----------------------------------------------------------
// Buildings along the section road get: the wall that faces the street, its setback, and
// the real name (English + Nepali where tagged) of the shop/hotel/restaurant mapped in or
// just in front of it. Sidewalks, lamps and boats are added for the same stretch.
const section = region.section
const sidewalks = [], boats = [], promenade = [], willows = []
let ghat = null
let signed = 0, detailed = 0
if (section) {
  const sb = section.bounds
  const inSection = (x, z) => x >= sb.x0 && x <= sb.x1 && z >= sb.z0 && z <= sb.z1
  const mainRuns = roads.filter(r => r.name === section.road)
  const segDistance = (x, z, list) => {
    let best = Infinity
    for (const r of list) for (let k = 0; k < r.flat.length / 2 - 1; k++) {
      const ax = r.flat[2 * k], az = r.flat[2 * k + 1], dx = r.flat[2 * k + 2] - ax, dz = r.flat[2 * k + 3] - az
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
      best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t) - r.width / 2)
    }
    return best
  }
  const PRIORITY = ['tourism', 'amenity', 'shop', 'office', 'craft']
  const pois = existsSync(section.pois) ? JSON.parse(readFileSync(section.pois, 'utf8')).elements.filter(e => e.tags?.name).map(e => {
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon, q = proj.toLocal(lat, lon), t = e.tags
    const kind = PRIORITY.find(k => t[k])
    return { x: q.x, z: q.z, en: t['name:en'] || (/[\u0900-\u097F]/.test(t.name) ? '' : t.name), ne: t['name:ne'] || (/[\u0900-\u097F]/.test(t.name) ? t.name : ''), kind: kind ? `${kind}=${t[kind]}` : 'place', rank: kind ? PRIORITY.indexOf(kind) : 9 }
  }).filter(p => p.en || p.ne) : []
  const drivable = roads.filter(r => !r.bridge)
  for (const b of buildings) {
    const r = b.ring, n = r.length / 2 - 1
    let cx = 0, cz = 0
    for (let i = 0; i < n; i++) { cx += r[2 * i]; cz += r[2 * i + 1] }
    cx /= n; cz /= n
    if (!inSection(cx, cz) || segDistance(cx, cz, mainRuns) > section.corridor) continue
    // Street-facing wall: the edge whose midpoint is closest to any drivable road.
    let front = 0, setback = Infinity
    for (let i = 0; i < n; i++) {
      const mx = (r[2 * i] + r[2 * i + 2]) / 2, mz = (r[2 * i + 1] + r[2 * i + 3]) / 2, d = segDistance(mx, mz, drivable)
      if (d < setback) { setback = d; front = i }
    }
    b.detail = 1; b.front = front; b.setback = +Math.max(0, setback).toFixed(2); detailed++
    const fx = (r[2 * front] + r[2 * front + 2]) / 2, fz = (r[2 * front + 1] + r[2 * front + 3]) / 2
    const candidates = pois.filter(p => inRing(p.x, p.z, r) || Math.hypot(p.x - fx, p.z - fz) < 7)
      .sort((a, c) => a.rank - c.rank || Math.hypot(a.x - fx, a.z - fz) - Math.hypot(c.x - fx, c.z - fz))
    if (candidates.length) { const p = candidates[0]; b.sign = { en: p.en, ne: p.ne, kind: p.kind }; signed++ }
  }
  // Sidewalks: paved from the kerb to the shopfronts (Lakeside is paved, not grass), up to
  // 6 m. Width comes from real distances: to the nearest building outline on that side, and
  // the sidewalk stops where a side street meets the road.
  const nearBuildings = buildings.filter(b => { const c = bounds(b.ring); return c.x1 > sb.x0 - 20 && c.x0 < sb.x1 + 20 && c.z1 > sb.z0 - 20 && c.z0 < sb.z1 + 20 })
  const others = roads.filter(r => r.name !== section.road && !r.bridge)
  const rayToBuilding = (x, z, nx, nz, max) => {
    let best = max
    for (const b of nearBuildings) {
      const r = b.ring
      for (let i = 0; i < r.length - 2; i += 2) {
        // ray (x,z)+t(nx,nz) against segment r[i]..r[i+2]
        const ax = r[i], az = r[i + 1], ex = r[i + 2] - ax, ez = r[i + 3] - az, den = nx * ez - nz * ex
        if (Math.abs(den) < 1e-9) continue
        const t = ((ax - x) * ez - (az - z) * ex) / den, u2 = ((ax - x) * nz - (az - z) * nx) / den
        if (t > 0 && t < best && u2 >= 0 && u2 <= 1) best = t
      }
    }
    return best
  }
  for (const r of mainRuns) {
    const n = r.flat.length / 2
    for (const side of [-1, 1]) {
      let run = null
      for (let k = 0; k < n; k++) {
        const x = r.flat[2 * k], z = r.flat[2 * k + 1]
        if (!inSection(x, z)) { run = null; continue }
        const a = Math.max(0, k - 1), c = Math.min(n - 1, k + 1)
        const dx = r.flat[2 * c] - r.flat[2 * a], dz = r.flat[2 * c + 1] - r.flat[2 * a + 1], l = Math.hypot(dx, dz) || 1
        const nx = side * dz / l, nz = -side * dx / l
        const kx = x + nx * r.width / 2, kz = z + nz * r.width / 2
        const sideStreet = segDistance(kx + nx * 1.2, kz + nz * 1.2, others) < 0.5
        const width = Math.min(6, rayToBuilding(kx, kz, nx, nz, 6.4) - 0.15)
        if (sideStreet || width < 0.9 || maskAt(kx + nx * 1, kz + nz * 1) === MASK.water) { run = null; continue }
        if (!run) { run = { side, roadWidth: r.width, pts: [], widths: [] }; sidewalks.push(run) }
        run.pts.push(+x.toFixed(2), +z.toFixed(2)); run.widths.push(+width.toFixed(1))
        // Paved: no grass or trees on the sidewalk.
        for (let o = 0; o <= width; o += 1) { const k2 = Math.round(gz(kz + nz * o)) * N + Math.round(gx(kx + nx * o)); if (mask[k2] !== MASK.building) mask[k2] = MASK.pavement }
      }
    }
  }
  for (let i = trees.length - 4; i >= 0; i -= 4) if (maskAt(trees[i], trees[i + 2]) === MASK.pavement) trees.splice(i, 4)
  for (let i = sidewalks.length - 1; i >= 0; i--) if (sidewalks[i].pts.length < 6) sidewalks.splice(i, 1)
  // Street lamps along the section road, alternating sides every 30 m at the kerb.
  for (const r of mainRuns) {
    let carried = 0, side = 1
    for (let k = 1; k < r.flat.length / 2; k++) {
      const ax = r.flat[2 * k - 2], az = r.flat[2 * k - 1], bx = r.flat[2 * k], bz = r.flat[2 * k + 1], len = Math.hypot(bx - ax, bz - az)
      carried += len
      if (carried < 30 || !inSection(bx, bz)) continue
      carried = 0; side = -side
      const off = r.width / 2 + 0.45, x = bx + side * (bz - az) / len * off, z = bz - side * (bx - ax) / len * off
      const m = maskAt(x, z)
      if (m === MASK.building || m === MASK.water || poles.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < 9)) continue
      poles.push({ x, z, y: sampleGrid(height, x, z), height: 7, kind: 'lamp', source: 'procedural' })
    }
  }
  // Rowing boats along the lake shore nearest the section's ghat: half pulled up on the
  // concrete shore, half moored just off it.
  const lake = lakes.find(l => /phewa|फेवा/i.test(l.name)) || lakes[0]
  if (lake && section.boats) {
    const ring = lake.rings[0], near = section.boats.near, shore = []
    for (let i = 0; i < ring.length - 2; i += 2) { const d = Math.hypot(ring[i] - near.x, ring[i + 1] - near.z); if (d < 260) shore.push([ring[i], ring[i + 1], ring[i + 2], ring[i + 3], d]) }
    shore.sort((a, b) => a[4] - b[4])
    for (let i = 0; i < Math.min(section.boats.count, shore.length * 3); i++) {
      const [ax, az, bx, bz] = shore[Math.floor(i / 3) % shore.length], t = (i % 3 + 0.5) / 3
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t, len = Math.hypot(bx - ax, bz - az) || 1
      // Lake interior is to the left of the ring direction for a counter-clockwise ring; test both.
      let nx = -(bz - az) / len, nz = (bx - ax) / len
      if (!inPolygon(x + nx * 4, z + nz * 4, lake.rings)) { nx = -nx; nz = -nz }
      const afloat = i % 2 === 0, out = afloat ? 5.5 + hash(`b${i}`) * 6 : -1.8
      const px = x + nx * out, pz = z + nz * out
      boats.push({ x: +px.toFixed(2), z: +pz.toFixed(2), y: +(afloat ? lake.level + 0.25 : sampleGrid(height, px, pz)).toFixed(2), yaw: +(Math.atan2(nx, nz) + (hash(`y${i}`) - 0.5) * 0.5).toFixed(2), afloat, tone: [0, 1, 3, 0, 2, 1, 3, 0][i % 8] }) // mostly blue hulls, about one in eight red (reference photos)
    }
  }
  // Lakeside promenade: follow the shoreline, offset inland, wherever it is open ground.
  const pm = section.promenade
  if (lake && pm) {
    const ring = lake.rings[0], b = pm.bounds
    let run = null
    for (let i = 0; i < ring.length - 2; i += 2) {
      const x = ring[i], z = ring[i + 1]
      const dx = ring[i + 2] - x, dz = ring[i + 3] - z, l = Math.hypot(dx, dz) || 1
      let nx = -dz / l, nz = dx / l
      if (inPolygon(x + nx * 3, z + nz * 3, lake.rings)) { nx = -nx; nz = -nz } // point inland
      const px = x + nx * (pm.inland + pm.width / 2), pz = z + nz * (pm.inland + pm.width / 2)
      const m = inside(px, pz, -3) ? maskAt(px, pz) : -1
      const ok = px >= b.x0 && px <= b.x1 && pz >= b.z0 && pz <= b.z1 && m !== -1 && m !== MASK.building && !inPolygon(px, pz, lake.rings)
      if (!ok) { run = null; continue }
      if (!run) { run = { pts: [], width: pm.width }; promenade.push(run) }
      if (run.pts.length >= 2 && Math.hypot(px - run.pts.at(-2), pz - run.pts.at(-1)) < 3) continue
      run.pts.push(+px.toFixed(2), +pz.toFixed(2))
      for (let o = -pm.width / 2; o <= pm.width / 2; o += 1) { const k2 = Math.round(gz(pz + nz * o)) * N + Math.round(gx(px + nx * o)); if (mask[k2] !== MASK.building && mask[k2] !== MASK.water) mask[k2] = MASK.pavement }
      // Weeping willows on the inland edge about every 11 m.
      if (run.pts.length % 4 === 0) {
        const wx = px + nx * (pm.width / 2 + 1.2), wz = pz + nz * (pm.width / 2 + 1.2)
        if (maskAt(wx, wz) !== MASK.building) willows.push(+wx.toFixed(2), +sampleGrid(height, wx, wz).toFixed(2), +wz.toFixed(2), +(9 + hash(`w${i}`) * 4).toFixed(1))
      }
    }
    for (let i = promenade.length - 1; i >= 0; i--) if (promenade[i].pts.length < 8) promenade.splice(i, 1)
    for (let i = trees.length - 4; i >= 0; i -= 4) if (maskAt(trees[i], trees[i + 2]) === MASK.pavement) trees.splice(i, 4)
    // Barahi ghat: a concrete apron from the walk down into the water at the boats.
    if (pm.ghat) {
      let best = null
      for (let i = 0; i < ring.length - 2; i += 2) { const d = Math.hypot(ring[i] - pm.ghat.x, ring[i + 1] - pm.ghat.z); if (!best || d < best.d) best = { d, x: ring[i], z: ring[i + 1], dx: ring[i + 2] - ring[i], dz: ring[i + 3] - ring[i + 1] } }
      const l = Math.hypot(best.dx, best.dz)
      let nx = -best.dz / l, nz = best.dx / l
      if (inPolygon(best.x + nx * 3, best.z + nz * 3, lake.rings)) { nx = -nx; nz = -nz }
      ghat = { x: +best.x.toFixed(2), z: +best.z.toFixed(2), yaw: +Math.atan2(-nx, -nz).toFixed(3), top: +sampleGrid(height, best.x + nx * 6, best.z + nz * 6).toFixed(2), water: lake.level, width: 18, length: 14 }
    }
  }
  log(`section "${section.name}": ${detailed} detailed buildings (${signed} with real OSM names), ${sidewalks.length} sidewalk runs, ${poles.filter(p => p.kind === 'lamp').length} lamps, ${boats.length} boats, ${promenade.length} promenade runs, ${willows.length / 4} willows, ghat ${ghat ? 'yes' : 'no'}`)
}
// --- chunks --------------------------------------------------------------------------
rmSync(out, { recursive: true, force: true })
mkdirSync(`${out}/chunks`, { recursive: true })
const b64 = typed => Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength).toString('base64')
const chunkOf = (x, z) => [Math.min(chunksPerSide - 1, Math.max(0, Math.floor((x + half) / region.chunk))), Math.min(chunksPerSide - 1, Math.max(0, Math.floor((z + half) / region.chunk)))]
const chunks = []
for (let cz = 0; cz < chunksPerSide; cz++) for (let cx = 0; cx < chunksPerSide; cx++) {
  const h = new Float32Array(per * per), m = new Uint8Array(per * per)
  for (let j = 0; j < per; j++) for (let i = 0; i < per; i++) {
    const src = (cz * (per - 1) + j) * N + cx * (per - 1) + i
    h[j * per + i] = height[src]; m[j * per + i] = mask[src]
  }
  chunks.push({ cx, cz, x0: -half + cx * region.chunk, z0: -half + cz * region.chunk, n: per, heights: b64(h), mask: b64(m), roads: [], buildings: [], trees: [], barriers: [], poles: [], wires: [], sidewalks: [], boats: [], promenade: [], willows: [], ghat: null })
}
const chunkAt = (x, z) => { const [cx, cz] = chunkOf(x, z); return chunks[cz * chunksPerSide + cx] }
// Send each intersected tile its road segments. Tangents continue across tile bounds;
// the runtime clips the carriageway to the tile's actual DEM triangles.
for (const r of roads) {
  const runs = new Map(), n = r.flat.length / 2
  const point = k => r.flat.slice(2 * k, 2 * k + 2).map(v => +v.toFixed(2))
  for (let k = 0; k < n - 1; k++) {
    const a = point(k), b = point(k + 1), w = r.width / 2
    const [loX, loZ] = chunkOf(Math.min(a[0], b[0]) - w, Math.min(a[1], b[1]) - w)
    const [hiX, hiZ] = chunkOf(Math.max(a[0], b[0]) + w, Math.max(a[1], b[1]) + w)
    if (!inside((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, w + 4)) continue
    for (let cz = loZ; cz <= hiZ; cz++) for (let cx = loX; cx <= hiX; cx++) {
      const c = chunks[cz * chunksPerSide + cx]
      let run = runs.get(c)
      if (!run || run.start + run.pts.length / 2 - 1 !== k) {
        run = {
          kind: r.kind, surface: r.surface, width: r.width, bridge: r.bridge, name: r.name,
          start: k, before: k ? point(k - 1) : undefined, pts: a.slice(), hs: r.bridge ? [+r.profile[k].toFixed(2)] : undefined
        }
        runs.set(c, run); c.roads.push(run)
      }
      run.after = k + 2 < n ? point(k + 2) : undefined
      run.pts.push(...b)
      if (r.bridge) run.hs.push(+r.profile[k + 1].toFixed(2))
    }
  }
}
for (const b of buildings) { const c = bounds(b.ring); chunkAt((c.x0 + c.x1) / 2, (c.z0 + c.z1) / 2).buildings.push(b) }
for (let i = 0; i < trees.length; i += 4) chunkAt(trees[i], trees[i + 2]).trees.push(...trees.slice(i, i + 4))
for (const b of barriers) chunkAt(b.pts[0], b.pts[1]).barriers.push(b)
for (const w of sidewalks) chunkAt(w.pts[0], w.pts[1]).sidewalks.push(w)
for (const b of boats) chunkAt(b.x, b.z).boats.push(b)
for (const w of promenade) chunkAt(w.pts[0], w.pts[1]).promenade.push(w)
for (let i = 0; i < willows.length; i += 4) chunkAt(willows[i], willows[i + 2]).willows.push(...willows.slice(i, i + 4))
if (ghat) chunkAt(ghat.x, ghat.z).ghat = ghat
for (const p of poles) chunkAt(p.x, p.z).poles.push(+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), p.height, p.kind === 'lamp' ? 1 : 0)
// Wire spans: top-of-pole to top-of-pole, owned by the chunk at the span's midpoint.
for (const [a, b] of wires) chunkAt((a.x + b.x) / 2, (a.z + b.z) / 2).wires.push(...[a.x, a.y + a.height - 0.4, a.z, b.x, b.y + b.height - 0.4, b.z].map(v => +v.toFixed(2)))
for (const c of chunks) writeFileSync(`${out}/chunks/${c.cx}_${c.cz}.json`, JSON.stringify(c))

// --- distant terrain (whole DEM tile from a COG overview, visual only) ---------------
const far = await readDem(region.dem.source, { south: 28.0, north: 29.0, west: 83.0, east: 84.0 }, 2)
const step = 3, cols = Math.floor(far.width / step), rows = Math.floor(far.height / step)
const distant = new Float32Array(cols * rows)
for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) distant[j * cols + i] = far.data[(j * step) * far.width + i * step]
writeFileSync(`${out}/distant.bin`, Buffer.from(distant.buffer))
log(`distant terrain ${cols}×${rows}, highest ${Math.max(...distant).toFixed(0)} m`)

// --- race circuit on real roads -------------------------------------------------------
// A closed loop through `circuit.via` waypoints: shortest paths over the road graph (car
// roads only), each leg avoiding streets already used so the result is a true loop, lightly
// rounded at junctions and resampled every 4 m with heights from the shaped terrain.
function buildCircuit(spec) {
  const key = (x, z) => x.toFixed(1) + ',' + z.toFixed(1)
  const nodes = new Map(), adj = []
  const node = (x, z) => {
    const k = key(x, z)
    if (!nodes.has(k)) { nodes.set(k, nodes.size); adj.push([]) }
    return nodes.get(k)
  }
  const pos = []
  for (const r of roads) {
    if (LANE.has(r.kind) || r.kind === 'track' || r.bridge || r.width < 4.5) continue
    let prev = null
    for (let i = 0; i < r.flat.length; i += 2) {
      const x = r.flat[i], z = r.flat[i + 1], id = node(x, z)
      pos[id] = [x, z]
      if (prev !== null && prev !== id) {
        const len = Math.hypot(x - pos[prev][0], z - pos[prev][1])
        adj[prev].push([id, len, r.width]); adj[id].push([prev, len, r.width])
      }
      prev = id
    }
  }
  const nearest = ([x, z]) => {
    let best = -1, d = Infinity
    pos.forEach((p, i) => { const e = Math.hypot(p[0] - x, p[1] - z); if (e < d) { d = e; best = i } })
    return best
  }
  const used = new Set(), edgeKey = (a, b) => a < b ? a + ':' + b : b + ':' + a
  function path(from, to) {
    const dist = new Float64Array(pos.length).fill(Infinity), back = new Int32Array(pos.length).fill(-1)
    dist[from] = 0
    const open = [[0, from]]
    while (open.length) {
      let bi = 0
      for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i
      const [d, u] = open.splice(bi, 1)[0]
      if (u === to) break
      if (d > dist[u]) continue
      for (const [v, len, w] of adj[u]) {
        // Reused streets cost far more; narrow ones a little more.
        const cost = len * (used.has(edgeKey(u, v)) ? 40 : 1) * (w < 6 ? 1.3 : 1)
        if (d + cost < dist[v]) { dist[v] = d + cost; back[v] = u; open.push([dist[v], v]) }
      }
    }
    if (back[to] === -1 && from !== to) throw new Error('circuit waypoint unreachable: ' + pos[to])
    const out = []
    for (let v = to; v !== -1; v = back[v]) out.push(v)
    out.reverse()
    for (let i = 1; i < out.length; i++) used.add(edgeKey(out[i - 1], out[i]))
    return out
  }
  const stops = spec.via.map(nearest)
  let ids = [stops[0]]
  for (let i = 0; i < stops.length; i++) {
    const leg = path(stops[i], stops[(i + 1) % stops.length])
    let len = 0
    for (let k = 1; k < leg.length; k++) len += Math.hypot(pos[leg[k]][0] - pos[leg[k - 1]][0], pos[leg[k]][1] - pos[leg[k - 1]][1])
    if (process.env.CIRCUIT_DEBUG) log(`  leg ${i}: ${pos[stops[i]].map(Math.round)} -> ${pos[stops[(i + 1) % stops.length]].map(Math.round)}, ${Math.round(len)} m, ${leg.length} nodes`)
    ids = ids.concat(leg.slice(1))
  }
  let pts = ids.slice(0, -1).map((i) => pos[i])
  // Round corners (two Chaikin passes), then resample every 4 m.
  for (let pass = 0; pass < 2; pass++) {
    const next = []
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length]
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75])
    }
    pts = next
  }
  const route = []
  let carry = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], len = Math.hypot(b[0] - a[0], b[1] - a[1])
    for (let t = carry; t < len; t += 4) {
      const x = a[0] + (b[0] - a[0]) * t / len, z = a[1] + (b[1] - a[1]) * t / len
      route.push({ x: +x.toFixed(2), y: +sampleGrid(height, x, z).toFixed(2), z: +z.toFixed(2) })
    }
    carry = (carry - len) % 4; if (carry < 0) carry += 4
  }
  route.push({ ...route[0] }) // closed, like the procedural circuit's route
  let length = 0
  for (let i = 1; i < route.length; i++) length += Math.hypot(route[i].x - route[i - 1].x, route[i].z - route[i - 1].z)
  log(`circuit "${spec.name}": ${route.length} points, ${Math.round(length)} m, through ${spec.via.length} waypoints`)
  return { name: spec.name, length: Math.round(length), route }
}
const circuit = region.circuit ? buildCircuit(region.circuit) : null

// --- spawn: on Lakeside if mapped, otherwise the longest main road near the centre ---
const candidates = roads.filter(r => ['primary', 'secondary', 'tertiary', 'unclassified', 'residential'].includes(r.kind) && !r.bridge)
const lakeside = candidates.filter(r => /lakeside/i.test(r.name))
const pool = lakeside.length ? lakeside : candidates
let spawn = null, best = Infinity
for (const r of pool) for (let k = 1; k < r.flat.length / 2 - 1; k++) {
  const x = r.flat[2 * k], z = r.flat[2 * k + 1], d = Math.hypot(x, z) + (lakeside.length ? 0 : (r.kind === 'residential' ? 400 : 0))
  if (d < best && inside(x, z, -200)) { best = d; spawn = { x, z, yaw: Math.atan2(r.flat[2 * k + 2] - r.flat[2 * k - 2], r.flat[2 * k + 3] - r.flat[2 * k - 1]), road: r.name || r.kind } }
}
spawn.y = sampleGrid(height, spawn.x, spawn.z) + 0.9

let minH = Infinity, maxH = -Infinity
for (const v of height) { minH = Math.min(minH, v); maxH = Math.max(maxH, v) }
const geoOf = (x, z) => { const g = proj.toGeo(x, z); return { lat: +g.lat.toFixed(6), lon: +g.lon.toFixed(6) } }
const manifest = {
  id: region.id, name: region.name, generated: new Date().toISOString(),
  origin: region.origin, size: region.size, chunk: region.chunk, resolution: res, chunksPerSide,
  projection: 'Local tangent plane on WGS84 at origin: +x east, +z south, y metres above sea level',
  bounds: { southWest: geoOf(-half, half), northEast: geoOf(half, -half) },
  elevation: { min: +minH.toFixed(1), max: +maxH.toFixed(1) },
  spawn: { ...spawn, ...geoOf(spawn.x, spawn.z) },
  ...(circuit ? { circuit } : {}),
  chunks: chunks.map(c => ({ cx: c.cx, cz: c.cz, file: `chunks/${c.cx}_${c.cz}.json`, roads: c.roads.length, buildings: c.buildings.length, trees: c.trees.length / 4, barriers: c.barriers.length, poles: c.poles.length / 5 })),
  lakes, streams,
  mapRoads: roads.map(r => ({ kind: r.kind, pts: r.flat.filter((_, i) => i % 4 < 2).map(v => +v.toFixed(0)) })),
  distant: { file: 'distant.bin', cols, rows, west: far.west + far.dLon * step / 2, north: far.north - far.dLat * step / 2, dLon: far.dLon * step, dLat: far.dLat * step },
  stats: { roads: roads.length, buildings: buildings.length, buildingsWithHeight: tagged, trees: trees.length / 4, treesMapped: mapped, treesProcedural: procedural, terracedCells: terraced, barriers: barriers.length, poles: poles.length, polesFromOsm: osmPoles, wireSpans: wires.length },
  sources: [
    { data: 'Roads, buildings, water, land cover', name: 'OpenStreetMap', licence: 'ODbL 1.0', attribution: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright', retrieved: JSON.parse(readFileSync(region.osm, 'utf8')).osm3s?.timestamp_osm_base },
    ...(region.extraBuildings ? [{ data: 'Buildings missing from OSM (traced from satellite imagery)', name: 'Microsoft Global ML Building Footprints', licence: 'ODbL 1.0', attribution: '© Microsoft', url: 'https://github.com/microsoft/GlobalMLBuildingFootprints', added: extraBuildings.length }] : []),
    ...(region.landcover ? [{ data: 'Tree cover (where trees are placed)', name: region.landcover.name, licence: 'CC BY 4.0', attribution: '© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium', url: region.landcover.source }] : []),
    { data: 'Elevation', name: region.dem.name, licence: 'Copernicus DEM GLO-30 licence (free, worldwide, with attribution)', attribution: '© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved', url: region.dem.source }
  ],
  approximations: [
    'Building heights: OSM height/levels where tagged, otherwise 1–5 floors estimated from footprint area',
    'Untagged road surfaces are assumed asphalt; road widths are per-class defaults unless width is tagged',
    landcover ? 'Trees stand where ESA WorldCover (10 m satellite land cover) shows tree cover; their exact spots, species and sizes are procedural. Small gardens that WorldCover classes as built-up get sparse procedural garden trees' : 'Trees outside mapped forest/scrub are procedural',
    'Farmland terraces and lake depth are procedural',
    'Utility poles every 38 m along main and residential roads (and their wires) are procedural; OSM maps only 2 poles here. Walls and fences are OSM-mapped only',
    'Copernicus DEM is a surface model: some tree and building heights are included in the terrain'
  ]
}
writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest))
log(`wrote ${out}: ${chunks.length} chunks, spawn on "${spawn.road}" at ${manifest.spawn.lat}, ${manifest.spawn.lon}`)
