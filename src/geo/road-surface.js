// The terrain mesh and Rapier heightfield both split each square on the NE–SW diagonal.
export function terrainHeight(c, res, x, z) {
  const u = Math.max(0, Math.min(c.n - 1, (x - c.x0) / res))
  const v = Math.max(0, Math.min(c.n - 1, (z - c.z0) / res))
  const i = Math.min(c.n - 2, Math.floor(u)), j = Math.min(c.n - 2, Math.floor(v))
  const a = j * c.n + i, h = c.heights, tx = u - i, tz = v - j
  if (tx + tz <= 1) return h[a] + (h[a + 1] - h[a]) * tx + (h[a + c.n] - h[a]) * tz
  const d = h[a + c.n + 1]
  return d + (h[a + c.n] - d) * (1 - tx) + (h[a + 1] - d) * (1 - tz)
}

// Vertices store x, z, deck height. Clip in plan and interpolate deck elevation on the same edge.
function clip(poly, distance) {
  const result = []
  let a = poly.at(-1), da = distance(a)
  for (const b of poly) {
    const db = distance(b)
    if ((db >= 0) !== (da >= 0)) {
      const t = da / (da - db)
      result.push(a.map((v, i) => v + t * (b[i] - v)))
    }
    if (db >= 0) result.push(b)
    a = b; da = db
  }
  return result
}
const insideEdge = (a, b, p) => (b[1] - a[1]) * (p[0] - a[0]) - (b[0] - a[0]) * (p[1] - a[1])
function area(poly) {
  let twice = 0
  const origin = poly[0]
  for (let i = 2; i < poly.length; i++) twice += insideEdge(origin, poly[i - 1], poly[i])
  return twice * 0.5
}
// Convex subtraction prevents coplanar triangles at crossroads. Shared edges have zero area.
function subtract(poly, occupied) {
  let overlap = poly
  for (let i = 0; i < occupied.length && overlap.length >= 3; i++) {
    const a = occupied[i], b = occupied[(i + 1) % occupied.length]
    overlap = clip(overlap, p => insideEdge(a, b, p))
  }
  if (area(overlap) < 0.000001) return [poly]
  const pieces = []
  let rest = poly
  for (let i = 0; i < occupied.length && rest.length >= 3; i++) {
    const a = occupied[i], b = occupied[(i + 1) % occupied.length]
    const outside = clip(rest, p => -insideEdge(a, b, p))
    if (area(outside) > 0.000001) pieces.push(outside)
    rest = clip(rest, p => insideEdge(a, b, p))
  }
  return pieces
}

export function buildRoadSurfaces(c, res) {
  const count = c.n - 1, cover = new Map(), batches = new Map()
  function emit(kind, poly, bridge, marking) {
    const key = (bridge ? 'bridge-' : '') + kind
    if (!batches.has(key)) batches.set(key, { kind, bridge, marking, pos: [], uv: [], index: [] })
    const out = batches.get(key), base = out.pos.length / 3
    for (const [x, z, deck] of poly) {
      const ground = terrainHeight(c, res, x, z)
      const h = bridge ? Math.max(ground, deck) : ground
      out.pos.push(x, h, z)
      out.uv.push(x / 4, z / 4)
    }
    for (let i = 2; i < poly.length; i++) out.index.push(base, base + i - 1, base + i)
  }
  function project(quad, kind, bridge, marking) {
    // A tight switchback can fold the strip. Its two triangles are still convex.
    for (const ids of [[0,1,2],[0,2,3]]) {
      const tri = ids.map(i => quad[i])
      if (area(tri) < 0) tri.reverse()
      const xs = tri.map(v => (v[0] - c.x0) / res), zs = tri.map(v => (v[1] - c.z0) / res)
      for (let j = Math.max(0, Math.floor(Math.min(...zs))); j <= Math.min(count - 1, Math.floor(Math.max(...zs))); j++) {
        for (let i = Math.max(0, Math.floor(Math.min(...xs))); i <= Math.min(count - 1, Math.floor(Math.max(...xs))); i++) {
          const x = c.x0 + i * res, z = c.z0 + j * res
          let cell = tri
          for (const plane of [p => p[0]-x, p => x+res-p[0], p => p[1]-z, p => z+res-p[1]]) {
            cell = clip(cell, plane)
            if (cell.length < 3) break
          }
          if (cell.length < 3) continue
          for (let half = 0; half < 2; half++) {
            const piece = clip(cell, p => (half ? -1 : 1) * (res - (p[0]-x) - (p[1]-z)))
            if (area(piece) < 0.000001) continue
            const key = (j * count + i) * 2 + half
            const occupied = cover.get(key) || []
            let pieces = [piece]
            if (!marking) {
              for (const other of occupied) {
                if (other.bridge === bridge) pieces = pieces.flatMap(poly => subtract(poly, other.poly))
              }
              if (!pieces.length) continue
              occupied.push({ poly: piece, kind, bridge })
              cover.set(key, occupied)
            }
            for (const p of pieces) emit(kind, p, bridge, marking)
          }
        }
      }
    }
  }

  for (const r of c.roads) {
    const n = r.pts.length / 2, w = r.width / 2
    const sides = []
    for (let i = 0; i < n; i++) {
      const a = i === 0 ? r.before || r.pts.slice(0,2) : r.pts.slice(2*i-2,2*i)
      const b = i === n-1 ? r.after || r.pts.slice(-2) : r.pts.slice(2*i+2,2*i+4)
      const dx = b[0]-a[0], dz = b[1]-a[1], len = Math.hypot(dx,dz) || 1
      sides.push([dz/len, -dx/len])
    }
    for (let k = 0; k < n - 1; k++) {
      function band(left, right, kind, marking = false) {
        const point = (i, offset) => [r.pts[2*i] + offset*sides[i][0], r.pts[2*i+1] + offset*sides[i][1], r.hs?.[i] ?? 0]
        project([point(k,left),point(k+1,left),point(k+1,right),point(k,right)], kind, !!r.bridge, marking)
      }
      band(-w,w,r.surface)
      if (['primary','secondary','tertiary'].includes(r.kind) && r.surface !== 'gravel') {
        if (((r.start || 0) + k) % 3 === 0) band(-0.07,0.07,'yellow',true)
        band(-w+0.22,-w+0.35,'paint',true)
        band(w-0.35,w-0.22,'paint',true)
      }
    }
  }
  function surfaceAt(x, z) {
    const u = (x-c.x0)/res, v = (z-c.z0)/res, i = Math.floor(u), j = Math.floor(v)
    if (i < 0 || j < 0 || i >= count || j >= count) return null
    const polygons = cover.get(2*(j*count+i)+(u-i+v-j > 1 ? 1 : 0))
    if (!polygons) return null
    for (const { poly, kind } of polygons) {
      const p = [x,z]
      if (poly.every((a, index) => insideEdge(a, poly[(index+1)%poly.length], p) >= -1e-7)) return kind
    }
    return null
  }
  return { batches, surfaceAt }
}
