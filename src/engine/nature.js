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
  const rockMask = smoothstep(mountains ? 0.12 : 0.2, mountains ? 0.32 : 0.42, slope.add(broad.sub(0.5).mul(0.12)))
  let color = mix(grassColor, rockColor, rockMask)
  if (mountains) {
    const snowLine = smoothstep(snowFrom, snowTo, p.y.add(broad.mul((snowTo - snowFrom) * 0.85)))
    const snow = snowLine.mul(float(1).sub(smoothstep(0.42, 0.7, slope)))
    color = mix(color, vec3(0.9, 0.92, 0.95), clamp(snow, 0, 1))
  }
  m.colorNode = color
  m.roughnessNode = mix(float(0.97), float(0.78), rockMask)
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
