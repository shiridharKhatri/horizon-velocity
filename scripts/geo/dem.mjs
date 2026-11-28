// Elevation from a Cloud-Optimized GeoTIFF (local file or HTTPS URL). Only the pixel
// window needed is read, using HTTP range requests, and cached under data/raw/.
import { fromUrl, fromFile } from 'geotiff'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'

/**
 * Read a lat/lon window. level 0 is full resolution; higher levels are the COG's overviews.
 * Returns { width, height, data, west, north, dLon, dLat, sample(lat, lon) } (bicubic sampling).
 */
export async function readDem(source, { south, north, west, east }, level = 0, cacheDir = 'data/raw') {
  const id = createHash('sha1').update(`${source}|${south}|${north}|${west}|${east}|${level}`).digest('hex').slice(0, 12)
  const cache = `${cacheDir}/dem-${id}`
  let meta, data
  if (existsSync(cache + '.json')) {
    meta = JSON.parse(readFileSync(cache + '.json', 'utf8'))
    data = new Float32Array(readFileSync(cache + '.bin').buffer.slice(0))
  } else {
    const tiff = source.startsWith('http') ? await fromUrl(source) : await fromFile(source)
    const full = await tiff.getImage(0)
    const image = await tiff.getImage(level)
    const [x0, y0, x1, y1] = full.getBoundingBox()
    const px = image.getWidth() / (x1 - x0), py = image.getHeight() / (y1 - y0)
    const window = [
      Math.max(0, Math.floor((west - x0) * px) - 2), Math.max(0, Math.floor((y1 - north) * py) - 2),
      Math.min(image.getWidth(), Math.ceil((east - x0) * px) + 2), Math.min(image.getHeight(), Math.ceil((y1 - south) * py) + 2)
    ]
    const raster = await image.readRasters({ window, interleave: false })
    data = Float32Array.from(raster[0])
    meta = {
      width: window[2] - window[0], height: window[3] - window[1],
      // Pixel-is-area: centre of pixel (i, j) is at west + (i + 0.5) * dLon.
      west: x0 + window[0] / px, north: y1 - window[1] / py, dLon: 1 / px, dLat: 1 / py, source, level
    }
    mkdirSync(cacheDir, { recursive: true })
    writeFileSync(cache + '.json', JSON.stringify(meta))
    writeFileSync(cache + '.bin', Buffer.from(data.buffer))
  }
  const { width, height, west: w0, north: n0, dLon, dLat } = meta
  const at = (i, j) => data[Math.min(height - 1, Math.max(0, j)) * width + Math.min(width - 1, Math.max(0, i))]
  const cubic = (p0, p1, p2, p3, t) => p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)))
  function sample(lat, lon) {
    const fx = (lon - w0) / dLon - 0.5, fy = (n0 - lat) / dLat - 0.5
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j
    const rows = [-1, 0, 1, 2].map(o => cubic(at(i - 1, j + o), at(i, j + o), at(i + 1, j + o), at(i + 2, j + o), tx))
    return cubic(rows[0], rows[1], rows[2], rows[3], ty)
  }
  return { ...meta, data, sample }
}
