import { describe, it, expect } from 'vitest'
import { createProjection, metresPerDegree, curvatureDrop } from '../src/geo/projection.js'
import { assembleRings, readOsm } from '../scripts/geo/osm.mjs'

describe('projection', () => {
  const proj = createProjection({ lat: 28.2135, lon: 83.952 })
  it('maps the origin to 0,0 and north to -z, east to +x', () => {
    expect(proj.toLocal(28.2135, 83.952)).toEqual({ x: 0, z: -0 })
    expect(proj.toLocal(28.2235, 83.952).z).toBeLessThan(0)
    expect(proj.toLocal(28.2135, 83.962).x).toBeGreaterThan(0)
  })
  it('round-trips and matches known metres per degree', () => {
    const p = proj.toLocal(28.2201, 83.9433)
    const g = proj.toGeo(p.x, p.z)
    expect(g.lat).toBeCloseTo(28.2201, 9)
    expect(g.lon).toBeCloseTo(83.9433, 9)
    // WGS84 at the equator: 110.574 km per degree of latitude, 111.320 km per degree of longitude.
    expect(metresPerDegree(0).lat).toBeCloseTo(110574, -1)
    expect(metresPerDegree(0).lon).toBeCloseTo(111320, -1)
  })
  it('agrees with a haversine distance over the region to within 0.1%', () => {
    const a = { lat: 28.2000, lon: 83.9367 }, b = { lat: 28.2270, lon: 83.9673 }
    const pa = proj.toLocal(a.lat, a.lon), pb = proj.toLocal(b.lat, b.lon)
    const rad = Math.PI / 180, R = 6371008.8
    const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2
    const great = 2 * R * Math.asin(Math.sqrt(h))
    expect(Math.abs(Math.hypot(pb.x - pa.x, pb.z - pa.z) - great) / great).toBeLessThan(0.001)
  })
  it('drops distant terrain for Earth curvature', () => {
    expect(curvatureDrop(40000)).toBeCloseTo(125.6, 0)
  })
})

describe('OSM input', () => {
  it('joins split multipolygon members into closed rings', () => {
    const rings = assembleRings([[[0, 0], [0, 1], [1, 1]], [[0, 0], [1, 0], [1, 1]]])
    expect(rings).toHaveLength(1)
    expect(rings[0]).toHaveLength(5)
  })
  it('classifies Overpass and GeoJSON features', () => {
    const overpass = readOsm({ elements: [
      { type: 'way', id: 1, tags: { highway: 'primary' }, geometry: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }] },
      { type: 'way', id: 2, tags: { building: 'yes' }, geometry: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }, { lat: 0, lon: 0 }] },
      { type: 'way', id: 3, tags: { highway: 'footway' }, geometry: [{ lat: 0, lon: 0 }, { lat: 1, lon: 0 }] },
      { type: 'way', id: 4, tags: { amenity: 'bench' }, geometry: [{ lat: 0, lon: 0 }] }
    ] })
    expect(overpass.map(f => f.kind)).toEqual(['road', 'building', 'path'])
    const geojson = readOsm({ type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { natural: 'water' }, geometry: { type: 'Polygon', coordinates: [[[83.9, 28.2], [83.91, 28.2], [83.91, 28.21], [83.9, 28.2]]] } }
    ] })
    expect(geojson[0].kind).toBe('water')
    expect(geojson[0].rings[0][0]).toEqual([28.2, 83.9]) // stored as [lat, lon]
  })
})
