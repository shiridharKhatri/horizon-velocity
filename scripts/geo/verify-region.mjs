// Checks a built region against its sources. Usage: node scripts/geo/verify-region.mjs pokhara
import { readFileSync } from 'node:fs'
import { regionById } from '../../src/config/regions.js'
import { createProjection } from '../../src/geo/projection.js'
import { readOsm } from './osm.mjs'
import { readDem } from './dem.mjs'

const region = regionById(process.argv[2] || 'pokhara')
const dir = `public/regions/${region.id}`
const manifest = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8'))
const proj = createProjection(manifest.origin)
const half = manifest.size / 2, res = manifest.resolution
const chunks = manifest.chunks.map(c => {
  const d = JSON.parse(readFileSync(`${dir}/${c.file}`, 'utf8'))
  return { ...d, heights: new Float32Array(Buffer.from(d.heights, 'base64').buffer.slice(0)), mask: new Uint8Array(Buffer.from(d.mask, 'base64')) }
})
const chunkAt = (x, z) => chunks.find(c => x >= c.x0 && x <= c.x0 + manifest.chunk && z >= c.z0 && z <= c.z0 + manifest.chunk)
function heightAt(x, z) {
  const c = chunkAt(x, z), n = c.n
  const fx = Math.min(n - 1.001, (x - c.x0) / res), fz = Math.min(n - 1.001, (z - c.z0) / res)
  const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, h = c.heights
  return h[j * n + i] * (1 - tx) * (1 - tz) + h[j * n + i + 1] * tx * (1 - tz) + h[(j + 1) * n + i] * (1 - tx) * tz + h[(j + 1) * n + i + 1] * tx * tz
}
const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))] }
const report = []

// 1. Road centrelines lie on the OSM ways (distance from each game point to the nearest OSM segment).
const osmRoads = readOsm(JSON.parse(readFileSync(region.osm, 'utf8'))).filter(f => f.kind === 'road').map(f => f.line.map(([lat, lon]) => proj.toLocal(lat, lon)))
const segDist = (p, a, b) => { const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t) }
const offsets = []
for (const c of chunks) for (const r of c.roads) for (let i = 0; i < r.pts.length; i += 8) {
  const p = { x: r.pts[i], z: r.pts[i + 1] }
  let best = Infinity
  for (const line of osmRoads) for (let k = 0; k < line.length - 1; k++) best = Math.min(best, segDist(p, line[k], line[k + 1]))
  offsets.push(best)
}
report.push(['Road points vs OSM ways (m)', `max ${Math.max(...offsets).toFixed(3)}, samples ${offsets.length}`])

// 2. Roads sit flat on the terrain: height change across the carriageway.
const cross = []
for (const c of chunks) for (const r of c.roads) {
  if (r.bridge) continue
  for (let k = 1; k < r.pts.length / 2 - 1; k += 2) {
    const x = r.pts[2 * k], z = r.pts[2 * k + 1], dx = r.pts[2 * k + 2] - r.pts[2 * k - 2], dz = r.pts[2 * k + 3] - r.pts[2 * k - 1], l = Math.hypot(dx, dz) || 1
    const o = r.width / 2 - 0.3, ax = x + dz / l * o, az = z - dx / l * o, bx = x - dz / l * o, bz = z + dx / l * o
    if (Math.abs(ax) < half && Math.abs(az) < half && Math.abs(bx) < half && Math.abs(bz) < half) cross.push(Math.abs(heightAt(ax, az) - heightAt(bx, bz)) / (2 * o))
  }
}
report.push(['Road crossfall (height change across width)', `median ${(pct(cross, 0.5) * 100).toFixed(2)}%, 95th ${(pct(cross, 0.95) * 100).toFixed(2)}%`])

// 2a. Junctions: terrain height where different road runs meet should agree (no step).
const ends = new Map()
for (const c of chunks) for (const r of c.roads) for (const k of [0, r.pts.length / 2 - 1]) {
  const key = `${Math.round(r.pts[2 * k])},${Math.round(r.pts[2 * k + 1])}`
  ends.set(key, (ends.get(key) || 0) + 1)
}
const steps = []
for (const [key, count] of ends) {
  if (count < 3) continue // a junction: three or more run ends meet
  const [x, z] = key.split(',').map(Number)
  if (Math.abs(x) > half - 6 || Math.abs(z) > half - 6) continue
  let lo = Infinity, hi = -Infinity
  for (const [ox, oz] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) { const h = heightAt(x + ox, z + oz); lo = Math.min(lo, h); hi = Math.max(hi, h) }
  steps.push(hi - lo)
}
report.push(['Height change across junctions (6 m)', `median ${pct(steps, 0.5).toFixed(2)} m, 95th ${pct(steps, 0.95).toFixed(2)} m, junctions ${steps.length}`])

// 2b. Banks beside roads: steepest terrain slope between 1 m and 8 m outside the carriageway.
const banks = []
for (const c of chunks) for (const r of c.roads) {
  if (r.bridge) continue
  for (let k = 1; k < r.pts.length / 2 - 1; k += 3) {
    const x = r.pts[2 * k], z = r.pts[2 * k + 1], dx = r.pts[2 * k + 2] - r.pts[2 * k - 2], dz = r.pts[2 * k + 3] - r.pts[2 * k - 1], l = Math.hypot(dx, dz) || 1
    for (const side of [-1, 1]) {
      let worst = 0
      for (let o = r.width / 2 + 1; o < r.width / 2 + 8; o += 1) {
        const ax = x + side * dz / l * o, az = z - side * dx / l * o, bx = x + side * dz / l * (o + 1), bz = z - side * dx / l * (o + 1)
        if ([ax, az, bx, bz].some(v => Math.abs(v) >= half)) break
        worst = Math.max(worst, Math.abs(heightAt(bx, bz) - heightAt(ax, az)))
      }
      banks.push(worst)
    }
  }
}
report.push(['Road bank slope (1–8 m beside the edge)', `median ${(pct(banks, 0.5) * 100).toFixed(0)}%, 95th ${(pct(banks, 0.95) * 100).toFixed(0)}%, 99th ${(pct(banks, 0.99) * 100).toFixed(0)}%, max ${(Math.max(...banks) * 100).toFixed(0)}%`])

// 3. Buildings never float: wall bottoms are below the terrain at every footprint corner.
let corners = 0, floating = 0, worst = 0
for (const c of chunks) for (const b of c.buildings) for (let i = 0; i < b.ring.length; i += 2) {
  if (Math.abs(b.ring[i]) >= half || Math.abs(b.ring[i + 1]) >= half) continue
  const gap = b.bottom - heightAt(b.ring[i], b.ring[i + 1])
  corners++
  if (gap > 0.01) { floating++; worst = Math.max(worst, gap) }
}
report.push(['Building corners above ground', `${floating} of ${corners}${floating ? `, worst ${worst.toFixed(2)} m` : ''}`])

// 4. Terrain equals the DEM wherever the pipeline did not shape it (not road, lake, building or terraced field).
const corner = [proj.toGeo(-half - 400, half + 400), proj.toGeo(half + 400, -half - 400)]
const dem = await readDem(region.dem.source, { south: corner[0].lat, north: corner[1].lat, west: corner[0].lon, east: corner[1].lon }, 0)
const diffs = []
for (const c of chunks) for (let j = 0; j < c.n; j += 4) for (let i = 0; i < c.n; i += 4) {
  const m = c.mask[j * c.n + i]
  if (m !== 0 && m !== 5 && m !== 6) continue
  const x = c.x0 + i * res, z = c.z0 + j * res, g = proj.toGeo(x, z)
  diffs.push(Math.abs(c.heights[j * c.n + i] - dem.sample(g.lat, g.lon)))
}
report.push(['Unshaped terrain vs DEM (m)', `median ${pct(diffs, 0.5).toFixed(2)}, 99th ${pct(diffs, 0.99).toFixed(2)}, samples ${diffs.length}`])

// 5. Landmarks (reference elevations are approximate published values).
for (const [name, lat, lon, ref] of [['World Peace Pagoda (Shanti Stupa)', 28.2014, 83.9447, 1100], ['Phewa Lake surface (Barahi ghat)', 28.2087, 83.9530, null]]) {
  const p = proj.toLocal(lat, lon)
  report.push([name, `${heightAt(p.x, p.z).toFixed(1)} m in game${ref ? `, published ~${ref} m` : ''}`])
}
report.push(['Spawn', `${manifest.spawn.road} at ${manifest.spawn.lat}, ${manifest.spawn.lon}`])
console.table(Object.fromEntries(report))
