import * as T from 'three/webgpu'
import { texture as sample, triplanarTexture, positionWorld, positionLocal, normalWorld, mx_fractal_noise_float, mx_noise_float, mix, smoothstep, vec3, float, clamp, time, hash, instanceIndex, sin, bumpMap } from 'three/tsl'

/**
 * Unit-height conifer (base at y=0). Whorls of drooping branch cards carry a scanned
 * twig texture. Normals point out from the crown so light wraps the tree as a volume,
 * and vertex colour darkens needles near the trunk where real canopies self-shadow.
 */
export function pineGeometry(rand, whorls = 16) {
  const position = [], normal = [], uv = [], color = [], index = []
  for (let level = 0; level < whorls; level++) {
    const t = level / (whorls - 1)
    const y = 0.07 + t * 0.86
    const reach = 0.3 * Math.pow(1 - t, 0.85) + 0.035
    const branches = 7 + (level % 3 === 0 ? 1 : 0)
    for (let j = 0; j < branches; j++) {
      const angle = j / branches * Math.PI * 2 + level * 2.399 + (rand() - 0.5) * 0.5
      const length = reach * (0.8 + rand() * 0.35)
      const dx = Math.cos(angle), dz = Math.sin(angle)
      const droop = length * (0.32 + rand() * 0.18)
      const width = length * 0.62
      const roll = (j % 2 ? 1 : -1) * 0.45
      // Card corners: two at the trunk, two at the drooping tip; rolled about the branch axis.
      const sx = -dz, sz = dx
      const corners = [
        [0, y + 0.012, 0, -0.12], [0, y + 0.012, 0, 0.12],
        [dx * length, y - droop, dz * length, -0.5], [dx * length, y - droop, dz * length, 0.5]
      ]
      const n = position.length / 3
      for (const [cx, cy, cz, side] of corners) {
        const px = cx + sx * side * width, pz = cz + sz * side * width
        const py = cy + side * width * roll
        position.push(px, py, pz)
        const ny = (py - 0.45) * 0.6 + 0.35, len = Math.hypot(px, ny, pz) || 1
        normal.push(px / len, ny / len, pz / len)
        const shade = Math.hypot(cx, cz) > 0 ? 1 : 0.42
        color.push(shade, shade, shade)
      }
      uv.push(0.005, 0.55, 0.242, 0.55, 0.005, 0.995, 0.242, 0.995)
      index.push(n, n + 1, n + 2, n + 1, n + 3, n + 2)
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(normal, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setAttribute('color', new T.Float32BufferAttribute(color, 3))
  g.setIndex(index)
  g.computeBoundingSphere()
  return g
}

/** Needle material with per-tree wind sway that grows with height. */
export function needleMaterial(map, alphaMap, tint, sway = 0.012) {
  const m = new T.MeshStandardNodeMaterial({ map, alphaMap, alphaTest: 0.42, side: T.DoubleSide, roughness: 0.92, vertexColors: true, color: tint })
  // sway = 0 disables wind: the vertex wind node corrupts instanced meshes that are created
  // after the first frame (streamed chunks), scattering crowns and their shadows.
  if (!sway) return m
  const phase = hash(instanceIndex).mul(6.283)
  const bend = positionLocal.y.mul(positionLocal.y).mul(sway)
  m.positionNode = positionLocal.add(vec3(sin(time.mul(1.1).add(phase)).mul(bend), 0, sin(time.mul(0.83).add(phase.mul(1.7))).mul(bend.mul(0.7))))
  return m
}

// Terrain shading: grass on gentle ground, rock on slopes, snow on high mountain faces.
// Two texture scales and low-frequency noise break up visible tiling.
export function terrainMaterial(grass, rock, mountains, options = {}) {
  const [snowFrom, snowTo] = options.snow ?? [140, 210]
  const m = new T.MeshStandardNodeMaterial({ roughness: 0.96, metalness: 0 })
  const p = positionWorld
  const broad = mx_fractal_noise_float(p.xz.mul(0.006), 3, 2, 0.5).mul(0.5).add(0.5)
  const fine = mx_noise_float(p.xz.mul(0.09)).mul(0.5).add(0.5)
  const grassNear = sample(grass, p.xz.mul(0.22)).rgb
  const grassFar = sample(grass, p.xz.mul(0.031)).rgb
  const lush = vec3(...(options.lush ?? [0.42, 0.56, 0.27])), dry = vec3(...(options.dry ?? [0.72, 0.66, 0.42]))
  const grassColor = mix(grassNear, grassFar, 0.5).mul(mix(lush, dry, broad.mul(0.8).add(fine.mul(0.2)))).mul(1.3)
  const rockColor = triplanarTexture(rock, null, null, float(mountains ? 0.035 : 0.12), p, normalWorld).rgb.mul(vec3(0.86, 0.84, 0.8))
  const slope = float(1).sub(normalWorld.y)
  // Near terrain: only really steep ground is bare rock. Copernicus canopy edges make many
  // moderate false slopes in forest that should stay vegetated.
  const rockMask = smoothstep(mountains ? 0.12 : 0.3, mountains ? 0.32 : 0.55, slope.add(broad.sub(0.5).mul(0.12)))
  let color = mix(grassColor, rockColor, rockMask)
  if (mountains) {
    const snowLine = smoothstep(snowFrom, snowTo, p.y.add(broad.mul((snowTo - snowFrom) * 0.85)))
    const snow = snowLine.mul(float(1).sub(smoothstep(0.42, 0.7, slope)))
    color = mix(color, vec3(0.9, 0.92, 0.95), clamp(snow, 0, 1))
  }
  let roughness = mix(float(0.97), float(0.78), rockMask)
  // Lake shore: blend smoothly from damp lakeside sand/pebbles at the waterline into grass,
  // broken up by broad and fine noise so the boundary never looks like a hard stripe or dark slab.
  if (options.shore !== undefined) {
    const above = p.y.sub(options.shore).add(fine.sub(0.5).mul(0.24)).add(broad.sub(0.5).mul(0.28))
    const wet = float(1).sub(smoothstep(-0.04, 0.16, above)), silt = float(1).sub(smoothstep(0.05, 0.65, above))
    const pebble = mix(vec3(0.42, 0.39, 0.32), vec3(0.54, 0.5, 0.42), fine).mul(rockColor.mul(0.5).add(0.58))
    color = mix(color, pebble, silt.mul(float(1).sub(rockMask.mul(0.45))))
    color = color.mul(float(1).sub(wet.mul(0.18)))
    roughness = mix(roughness, float(0.45), wet)
  }
  m.colorNode = color
  m.roughnessNode = roughness
  // Fractal relief on the far mountains adds crags the coarse mesh cannot hold.
  if (mountains) m.normalNode = bumpMap(mx_fractal_noise_float(p.mul(options.bumpScale ?? 0.045), 4, 2.1, 0.55), options.bump ?? 3.5)
  return m
}

/** Poly Haven HDRI as sky and image-based light; returns the texture (or null) for disposal. */
export async function loadSky(scene) {
  const { HDRLoader } = await import('three/addons/loaders/HDRLoader.js')
  const sky = await new HDRLoader().loadAsync('/assets/hdri/sky.hdr').catch(() => null)
  if (sky) {
    sky.mapping = T.EquirectangularReflectionMapping
    scene.environment = sky; scene.background = sky
    scene.backgroundIntensity = 0.85; scene.environmentIntensity = 0.9
  } else scene.background = new T.Color(0xb2c5cf)
  return sky
}

/** Leaf-cluster texture for broadleaf crowns: overlapping ovate leaves on a transparent canvas. */
/** Bark: furrowed vertical ridges with lichen-grey patches (procedural, world space). */
export function barkMaterial(tint = [0.075, 0.055, 0.04]) {
  const m = new T.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 })
  const p = positionWorld
  const angle = mx_noise_float(p.mul(vec3(3.2, 0.25, 3.2)))
  const ridges = mx_noise_float(p.mul(vec3(9, 0.6, 9)).add(angle)).mul(0.5).add(0.5)
  const lichen = smoothstep(0.55, 0.8, mx_noise_float(p.mul(1.4)).mul(0.5).add(0.5))
  m.colorNode = mix(vec3(...tint).mul(ridges.mul(0.7).add(0.55)), vec3(0.13, 0.13, 0.115), lichen.mul(0.4))
  m.normalNode = bumpMap(ridges, 0.6)
  return m
}

export function leafTexture() {
  // Dense natural clusters of varied olive/forest-green leaves on fine dark twigs so
  // broadleaf canopies read as real Himalayan foliage rather than flat oval cutouts.
  const c = document.createElement('canvas'); c.width = c.height = 512
  const g = c.getContext('2d'), R = Math.random
  const leaf = (x, y, len, wid, ang, shade, warm) => {
    g.save(); g.translate(x, y); g.rotate(ang)
    const r = shade * (0.44 + warm * 0.14) | 0, gr = shade * (0.86 + warm * 0.06) | 0, b = shade * 0.32 | 0
    g.fillStyle = `rgb(${r},${gr},${b})`
    g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(wid, len * 0.42, 0, len); g.quadraticCurveTo(-wid, len * 0.42, 0, 0); g.fill()
    g.fillStyle = 'rgba(0,0,0,0.22)'
    g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(-wid, len * 0.42, 0, len); g.lineTo(0, 0); g.fill()
    g.strokeStyle = `rgba(${Math.min(255, r + 36)},${Math.min(255, gr + 38)},${b + 20},0.35)`; g.lineWidth = 0.6
    g.beginPath(); g.moveTo(0, 0); g.lineTo(0, len * 0.85); g.stroke()
    g.restore()
  }
  for (let t = 0; t < 84; t++) {
    let x = 256 + (R() - 0.5) * 165, y = 256 + (R() - 0.5) * 165
    const a = R() * Math.PI * 2, steps = 7 + R() * 8 | 0, warm = R()
    g.strokeStyle = 'rgba(46,35,24,0.85)'; g.lineWidth = 1.0
    for (let k = 0; k < steps; k++) {
      const nx = x + Math.cos(a + (R() - 0.5) * 0.5) * 10, ny = y + Math.sin(a + (R() - 0.5) * 0.5) * 10
      if (Math.hypot(nx - 256, ny - 256) > 240) break
      g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke()
      x = nx; y = ny
      for (const side of [-1, 1]) leaf(x, y, 10 + R() * 8, 4 + R() * 2.5, a + side * (0.65 + R() * 0.65) - Math.PI / 2, 52 + R() * 96, warm)
    }
  }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8
  return t
}

/**
 * Unit-height branching broadleaf trunk with flared root base and 5 ascending primary limbs
 * reaching into the canopy so foliage never floats above a bare cylinder.
 */
export function broadTrunkGeometry() {
  const pos = [], nor = [], index = []
  const seg = (ax, ay, az, ra, bx, by, bz, rb, sides = 6) => {
    const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz) || 1
    const tx = dx / len, ty = dy / len, tz = dz / len
    const rx = Math.abs(tx) < 0.9 ? 1 : 0, rz = Math.abs(tx) < 0.9 ? 0 : 1
    let ux = ty * rz - tz * 0, uy = tz * rx - tx * rz, uz = tx * 0 - ty * rx
    const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul
    const vx = ty * uz - tz * uy, vy = tz * ux - tx * uz, vz = tx * uy - ty * ux
    const base = pos.length / 3
    for (let ring = 0; ring < 2; ring++) {
      const cx = ring ? bx : ax, cy = ring ? by : ay, cz = ring ? bz : az, r = ring ? rb : ra
      for (let i = 0; i <= sides; i++) {
        const a = i / sides * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a)
        const nx = ux * ca + vx * sa, ny = uy * ca + vy * sa, nz = uz * ca + vz * sa
        pos.push(cx + nx * r, cy + ny * r, cz + nz * r)
        nor.push(nx, ny, nz)
      }
    }
    const stride = sides + 1
    for (let i = 0; i < sides; i++) {
      const a0 = base + i, a1 = a0 + 1, b0 = a0 + stride, b1 = a1 + stride
      index.push(a0, a1, b0, a1, b1, b0)
    }
  }
  // Root flare -> mid-trunk -> fork crown, plus 5 ascending limbs (low-poly for instancing).
  seg(0, -0.02, 0, 0.052, 0.008, 0.16, -0.004, 0.036, 5)
  seg(0.008, 0.16, -0.004, 0.036, -0.006, 0.42, 0.008, 0.027, 5)
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * Math.PI * 2 + 0.35, reach = 0.17 + (i % 2) * 0.05, top = 0.66 + (i % 3) * 0.05
    seg(-0.004, 0.39, 0.006, 0.017, Math.cos(a) * reach, top, Math.sin(a) * reach, 0.005, 4)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3))
  g.setIndex(index); g.computeBoundingSphere()
  return g
}

/**
 * Unit-height broadleaf tree crown (subtropical Schima/Castanopsis-like): layered irregular
 * leaf clusters wrapping the forked limbs from 0.38 to 0.96 height, with deeper inner AO
 * shading so the canopy reads as airy layered foliage rather than solid puffy balls.
 */
export function broadleafGeometry(rand, lobes = 14, cards = 8) {
  const position = [], normal = [], uv = [], color = [], index = []
  const centre = [0, 0.63, 0]
  for (let l = 0; l < lobes; l++) {
    const ring = l < 2 ? 0 : l < 8 ? 1 : 2
    const a = l / Math.max(1, lobes - 2) * Math.PI * 2 + rand() * 0.8
    const r = ring === 0 ? 0.03 * rand() : ring === 1 ? 0.14 + rand() * 0.09 : 0.22 + rand() * 0.1
    const y = ring === 0 ? 0.78 + rand() * 0.1 : ring === 1 ? 0.56 + rand() * 0.22 : 0.45 + rand() * 0.2
    const lc = [Math.cos(a) * r, y, Math.sin(a) * r], size = 0.13 + rand() * 0.06
    for (let k = 0; k < cards; k++) {
      const u = rand() * Math.PI, v = rand() * Math.PI
      const ax = [Math.cos(u), 0, Math.sin(u)], ay = [Math.sin(v) * -Math.sin(u) * 0.55, Math.cos(v), Math.sin(v) * Math.cos(u) * 0.55]
      const base = position.length / 3
      for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p = [0, 1, 2].map(i => lc[i] + (ax[i] * s + ay[i] * t) * size)
        position.push(...p)
        const d = [p[0] - centre[0], (p[1] - centre[1]) * 0.85 + 0.22, p[2] - centre[2]], len = Math.hypot(...d) || 1
        normal.push(d[0] / len, d[1] / len, d[2] / len)
        const radial = Math.min(1, Math.hypot(p[0], p[2]) / 0.36)
        const heightShade = Math.min(1, Math.max(0, (p[1] - 0.3) / 0.58))
        const shade = 0.28 + 0.72 * (0.45 * radial + 0.55 * heightShade)
        color.push(shade, shade, shade)
      }
      uv.push(0, 0, 1, 0, 1, 1, 0, 1)
      index.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(normal, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new T.Float32BufferAttribute(color, 3))
  g.setIndex(index); g.computeBoundingSphere()
  return g
}
