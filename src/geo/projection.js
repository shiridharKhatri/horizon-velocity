// Geographic ↔ game coordinates.
//
// Each region uses a local tangent-plane projection centred on its origin (lat0, lon0)
// on the WGS84 ellipsoid: +x is east, +z is south (so north is -z), y is metres above
// mean sea level from the DEM. Over a few kilometres the error versus a true
// transverse Mercator projection is a few centimetres, below the DEM's own accuracy.
// Larger regions should use their own origin; see docs/GEODATA.md.

const rad = Math.PI / 180

/** Metres per degree of latitude and longitude at latitude phi (degrees), WGS84. */
export function metresPerDegree(phi) {
  const p = phi * rad
  return {
    lat: 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p) - 0.0023 * Math.cos(6 * p),
    lon: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p)
  }
}

export function createProjection({ lat, lon }) {
  const m = metresPerDegree(lat)
  return {
    origin: { lat, lon },
    toLocal(latitude, longitude) {
      return { x: (longitude - lon) * m.lon, z: -(latitude - lat) * m.lat }
    },
    toGeo(x, z) {
      return { lat: lat - z / m.lat, lon: lon + x / m.lon }
    }
  }
}

/** Earth-curvature drop (m) at horizontal distance d (m); used for far terrain. */
export const curvatureDrop = d => (d * d) / (2 * 6371000)
