// Reads OpenStreetMap features from Overpass JSON (`out geom`) or GeoJSON into one
// simple shape: { kind, tags, id, line: [[lat, lon]...] } or { kind, tags, id, rings: [outer, ...inner] }.
// OSM PBF is not read yet: extract a region with Overpass or osmium → GeoJSON first.

const DRIVABLE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential',
  'living_street', 'service', 'track', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'road'])
const FOREST = new Set(['forest', 'wood'])
const FIELD = new Set(['farmland', 'meadow', 'grass', 'grassland', 'orchard', 'plant_nursery'])

function classify(tags) {
  if (tags.highway && DRIVABLE.has(tags.highway) && tags.area !== 'yes') return 'road'
  if (tags.highway && ['path', 'footway', 'steps', 'pedestrian', 'cycleway'].includes(tags.highway)) return 'path'
  if (tags.building && tags.building !== 'no') return 'building'
  if (tags.natural === 'water' || tags.landuse === 'reservoir' || tags.water) return 'water'
  if (tags.waterway === 'river' || tags.waterway === 'stream' || tags.waterway === 'canal') return 'waterway'
  if (FOREST.has(tags.landuse) || FOREST.has(tags.natural)) return 'forest'
  if (tags.natural === 'scrub') return 'scrub'
  if (FIELD.has(tags.landuse) || FIELD.has(tags.natural)) return 'field'
  return null
}

const key = p => p[0].toFixed(7) + ',' + p[1].toFixed(7)

/** Join open way segments into closed rings (multipolygon members are often split). */
export function assembleRings(segments) {
  const open = segments.map(s => s.slice())
  const rings = []
  while (open.length) {
    let ring = open.shift()
    let grew = true
    while (key(ring[0]) !== key(ring[ring.length - 1]) && grew) {
      grew = false
      for (let i = 0; i < open.length; i++) {
        const s = open[i], end = key(ring[ring.length - 1])
        if (key(s[0]) === end) ring = ring.concat(s.slice(1))
        else if (key(s[s.length - 1]) === end) ring = ring.concat(s.slice(0, -1).reverse())
        else continue
        open.splice(i, 1); grew = true; break
      }
    }
    if (ring.length > 3 && key(ring[0]) === key(ring[ring.length - 1])) rings.push(ring)
  }
  return rings
}

function fromOverpass(json) {
  const out = []
  for (const e of json.elements) {
    const tags = e.tags || {}
    const kind = classify(tags)
    if (!kind) continue
    if (e.type === 'way' && e.geometry) {
      const pts = e.geometry.map(g => [g.lat, g.lon])
      const closed = pts.length > 3 && key(pts[0]) === key(pts[pts.length - 1])
      if (['building', 'water', 'forest', 'scrub', 'field'].includes(kind)) { if (closed) out.push({ kind, tags, id: 'w' + e.id, rings: [pts] }) }
      else out.push({ kind, tags, id: 'w' + e.id, line: pts })
    } else if (e.type === 'relation' && e.members) {
      const outer = assembleRings(e.members.filter(m => m.role !== 'inner' && m.geometry).map(m => m.geometry.map(g => [g.lat, g.lon])))
      const inner = assembleRings(e.members.filter(m => m.role === 'inner' && m.geometry).map(m => m.geometry.map(g => [g.lat, g.lon])))
      for (const ring of outer) out.push({ kind, tags, id: 'r' + e.id, rings: [ring, ...inner] })
    }
  }
  return out
}

function fromGeoJSON(json) {
  const out = []
  for (const f of json.features || []) {
    const tags = f.properties || {}
    const kind = classify(tags)
    if (!kind || !f.geometry) continue
    const g = f.geometry, flip = c => [c[1], c[0]]
    if (g.type === 'LineString') out.push({ kind, tags, id: String(f.id ?? out.length), line: g.coordinates.map(flip) })
    else if (g.type === 'Polygon') out.push({ kind, tags, id: String(f.id ?? out.length), rings: g.coordinates.map(r => r.map(flip)) })
    else if (g.type === 'MultiPolygon') for (const poly of g.coordinates) out.push({ kind, tags, id: String(f.id ?? out.length), rings: poly.map(r => r.map(flip)) })
  }
  return out
}

export function readOsm(json) {
  if (json.type === 'FeatureCollection') return fromGeoJSON(json)
  if (Array.isArray(json.elements)) return fromOverpass(json)
  throw new Error('Unsupported OSM input: expected Overpass JSON or GeoJSON FeatureCollection')
}
