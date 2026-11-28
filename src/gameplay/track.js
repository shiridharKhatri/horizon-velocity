// Arc-length lookup over a closed centreline of {x,y,z} points (metres).
const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a))

export function createTrack(route) {
  const points = route.slice()
  const first = points[0], last = points[points.length - 1]
  if (points.length > 2 && Math.hypot(first.x - last.x, first.z - last.z) < 1e-6) points.pop()
  const n = points.length
  if (n < 3) throw new Error('Track needs at least three points')
  const cumulative = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n]
    cumulative[i + 1] = cumulative[i] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
  }
  const length = cumulative[n]
  const wrap = s => ((s % length) + length) % length

  function segment(s) {
    s = wrap(s)
    let lo = 0, hi = n - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (cumulative[mid] <= s) lo = mid; else hi = mid - 1
    }
    return [lo, (s - cumulative[lo]) / (cumulative[lo + 1] - cumulative[lo] || 1)]
  }

  /** Point, unit tangent and heading (yaw, radians; 0 faces +z) at distance s. */
  function sample(s, out = {}) {
    const [i, t] = segment(s)
    const a = points[i], b = points[(i + 1) % n]
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
    const d = Math.hypot(dx, dy, dz) || 1
    out.x = a.x + dx * t; out.y = a.y + dy * t; out.z = a.z + dz * t
    out.tx = dx / d; out.ty = dy / d; out.tz = dz / d
    out.yaw = Math.atan2(dx, dz)
    return out
  }

  const ha = {}, hb = {}, hc = {}
  /** Signed curvature (1/m); positive turns toward +yaw (the driver's left). */
  function curvature(s, span = 6) {
    // Chord headings interpolate smoothly, unlike per-segment tangents.
    sample(s - span, ha); sample(s, hb); sample(s + span, hc)
    const before = Math.atan2(hb.x - ha.x, hb.z - ha.z)
    const after = Math.atan2(hc.x - hb.x, hc.z - hb.z)
    return wrapAngle(after - before) / span
  }

  /** World position of a lane offset (positive = driver's left) at distance s. */
  function lanePoint(s, lane, out = {}) {
    sample(s, out)
    out.x += out.tz * lane
    out.z -= out.tx * lane
    return out
  }

  /** Nearest distance along the track to (x,z). Pass the previous result as hint to search locally. */
  function project(x, z, hint) {
    let from = 0, count = n
    if (Number.isFinite(hint)) { from = segment(hint)[0] - 30; count = 61 }
    let best = Infinity, bestS = 0
    for (let k = 0; k < count; k++) {
      const i = ((from + k) % n + n) % n
      const a = points[i], b = points[(i + 1) % n]
      const dx = b.x - a.x, dz = b.z - a.z
      const len2 = dx * dx + dz * dz || 1
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2))
      const px = a.x + dx * t - x, pz = a.z + dz * t - z
      const dist = px * px + pz * pz
      if (dist < best) { best = dist; bestS = cumulative[i] + t * (cumulative[i + 1] - cumulative[i]) }
    }
    return bestS
  }

  /** Shortest signed distance from a to b along the loop. */
  const delta = (a, b) => { const d = wrap(b - a); return d > length / 2 ? d - length : d }

  return { length, wrap, sample, curvature, lanePoint, project, delta }
}
