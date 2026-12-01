import * as T from 'three/webgpu'
import RAPIER from '@dimforge/rapier3d-compat'
import { fog, uniform, exp, positionView, reflector, cameraPosition, normalize, pow, attribute, positionWorld, uv, vec2 as vec2u, vec3, float, fract, floor, step, mix, smoothstep, mx_noise_float, time, bumpMap, hash, max, texture as sampleTexture } from 'three/tsl'
import { createProjection, curvatureDrop } from '../geo/projection.js'
import { terrainHeight, buildRoadSurfaces } from '../geo/road-surface.js'
import { pineGeometry, needleMaterial, terrainMaterial, loadSky, broadleafGeometry, broadTrunkGeometry, leafTexture, barkMaterial } from './nature.js'
import { createLakesideKit } from './lakeside.js'
import { yieldToBrowser } from './loading.js'

// Objects on this layer also appear in the lake's planar reflection; small detail (grass,
// wires, signs, railings, markings) is skipped there, which keeps the mirror pass cheap.
export const REFLECT = 2
// OSM footways, paths and pedestrian streets: drawn and drivable, but not where the car is reset.
const LANES = new Set(['footway', 'path', 'pedestrian', 'cycleway'])
// Streaming radii in metres from the player.
const LOAD = 950, UNLOAD = 1250, COLLIDE = 620, COLLIDE_DROP = 760
const MASK = { road: 1, building: 2, water: 3, field: 4, forest: 5, scrub: 6, pavement: 7 }
// Typical exterior paint colours seen on Pokhara houses and hotels.
// Exterior paints seen along Lakeside (reference photos): off-whites and creams, plus the
// saturated greens, reds, yellows and blues of hotels and shops.
const PLASTER = ['#e8e1d3', '#efe6cf', '#e3d2bd', '#d9c7a8', '#e7c9b5', '#cfd8d6', '#dfe4dc', '#e8d9a8', '#c9a58c', '#f0ece4',
  '#8fbf7a', '#c9503f', '#e3b84a', '#6f9fc9', '#d98b52', '#a7c96b', '#e7e0c4', '#b6d3cf']

const decode = (b64, Type) => { const bin = atob(b64), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); return new Type(bytes.buffer) }

/**
 * Building walls in the style of Pokhara's reinforced-concrete houses: column and slab
 * frame, framed windows (some bays blank), ribbed steel shop shutters at street level,
 * water staining toward the base. u = metres along the wall, v = metres above the base.
 */
function facadeMaterial(plasterMap, brickMap, shutterMap) {
  const m = new T.MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 })
  const u = uv().x, v = uv().y
  const plaster = attribute('color', 'vec3')
  // front = 1 on the street-facing wall of a detailed Lakeside building; v0 = its shop floor height.
  const front = attribute('front', 'float'), v0 = attribute('floorBase', 'float')
  const seed = plaster.r.mul(977).add(plaster.g.mul(131))
  const bayW = float(3.3), floorH = float(3.05)
  const bx = fract(u.div(bayW)), fy = fract(v.sub(v0).sub(0.6).div(floorH))
  const bay = floor(u.div(bayW)), level = floor(v.sub(v0).sub(0.6).div(floorH))
  const upper = step(v0.add(3.65), v)
  const column = max(step(bx, 0.06), step(0.94, bx))
  const slab = step(fy, 0.08).mul(upper)
  const blank = step(0.8, hash(bay.add(level.mul(37)).add(seed)))
  const box = (x0, x1, y0, y1) => step(x0, bx).mul(step(bx, x1)).mul(step(y0, fy)).mul(step(fy, y1))
  const frame = box(0.29, 0.71, 0.26, 0.82).mul(upper).mul(float(1).sub(blank))
  const glass = box(0.32, 0.68, 0.3, 0.78).mul(upper).mul(float(1).sub(blank))
  // Street-level shopfront on the front wall only: bays of roller shutters, some rolled up
  // showing a lit interior, between the plinth (v0) and the signboard.
  const shopBand = step(0.08, bx).mul(step(bx, 0.92)).mul(step(v0.add(0.05), v)).mul(step(v, v0.add(2.75))).mul(front)
  const open = step(0.45, hash(bay.mul(7.1).add(seed)))
  const shutter = sampleTexture(shutterMap, vec2u(u.div(2.2), v.div(2.2))).rgb.mul(vec3(0.78, 0.8, 0.83))
  const interior = mix(vec3(0.32, 0.24, 0.16), vec3(0.08, 0.07, 0.06), smoothstep(v0.add(0.2), v0.add(2.6), v))
  const texture = sampleTexture(plasterMap, vec2u(u.div(2.6), v.div(2.6))).rgb
  const brickHouse = step(0.8, hash(seed.mul(3.3)))
  const brick = sampleTexture(brickMap, vec2u(u.div(2.0), v.div(2.0))).rgb
  const grime = smoothstep(0, 1.8, v).mul(0.24).add(0.76)
  const streak = mx_noise_float(positionWorld.xz.mul(0.7).add(v.mul(0.25))).mul(0.07).add(1)
  // The plaster scan is high-contrast; keep a third of its variation so paint reads smooth.
  let color = mix(plaster.mul(mix(vec3(0.8), texture, 0.35)).mul(1.2), mix(plaster, brick, 0.85), brickHouse.mul(upper)).mul(grime).mul(streak)
  color = mix(color, plaster.mul(0.88), column.mul(upper))
  color = mix(color, vec3(0.78, 0.77, 0.74), slab)
  color = mix(color, mix(shutter, interior, open), shopBand)
  color = mix(color, vec3(0.22, 0.2, 0.18), frame)
  color = mix(color, vec3(0.06, 0.075, 0.085), glass)
  m.colorNode = color
  m.emissiveNode = interior.mul(open).mul(shopBand).mul(0.35)
  m.roughnessNode = mix(mix(float(0.92), float(0.55), shopBand), float(0.1), glass)
  m.metalnessNode = glass.mul(0.35).add(shopBand.mul(float(1).sub(open)).mul(0.5))
  return m
}

// Metal fence: vertical bars cut from a thin panel with an alpha mask (u = metres along).
function fenceMaterial() {
  const m = new T.MeshStandardNodeMaterial({ color: 0x45494b, metalness: 0.6, roughness: 0.5, side: T.DoubleSide, alphaTest: 0.5, flatShading: true })
  const bars = step(fract(uv().x.mul(7)), 0.22), rails = step(fract(uv().y.mul(1.4)), 0.08)
  m.opacityNode = max(bars, rails)
  return m
}

// Phewa Lake: a planar reflection of the hills and sky, rippled by moving noise, blended over
// deep green-blue water with Schlick Fresnel: dark looking down, mirror-like toward the far
// shore (reference photos). The rendered reflection already carries the scene's lighting.
function lakeMaterial(level) {
  const reflection = reflector({ resolutionScale: 0.35, bounces: false })
  reflection.target.rotateX(-Math.PI / 2)
  reflection.target.position.y = level
  const t = time.mul(0.25)
  const nx = mx_noise_float(positionWorld.xz.mul(0.21).add(vec2u(t, t.mul(0.6)))).add(mx_noise_float(positionWorld.xz.mul(0.9).sub(vec2u(t.mul(1.7), 0))).mul(0.35))
  const nz = mx_noise_float(positionWorld.xz.mul(0.19).add(vec2u(t.mul(0.4), t)).add(13.1)).add(mx_noise_float(positionWorld.xz.mul(0.8).add(vec2u(0, t.mul(1.5))).add(7.3)).mul(0.35))
  reflection.uvNode = reflection.uvNode.add(vec2u(nx, nz).mul(0.012)).clamp(0.002, 0.998)
  const toCam = cameraPosition.sub(positionWorld)
  const ndotv = toCam.y.abs().div(toCam.length().max(0.001)).clamp(0, 1)
  const schlick = pow(float(1).sub(ndotv), 5)
  const fresnel = float(0.03).add(float(0.66).mul(schlick))
  const m = new T.MeshStandardNodeMaterial({ roughness: 0.14, metalness: 0 })
  m.envMapIntensity = 0
  m.colorNode = mix(vec3(0.025, 0.085, 0.075), vec3(0.048, 0.125, 0.105), mx_noise_float(positionWorld.xz.mul(0.004)).mul(0.5).add(0.5)).mul(float(1).sub(fresnel))
  m.emissiveNode = reflection.rgb.mul(fresnel.mul(0.86).add(0.05))
  m.normalNode = bumpMap(nx.mul(0.5).add(nz.mul(0.5)), 0.18)
  return { material: m, reflection }
}

// Water without a planar mirror (Low/Medium, small lakes): the same deep colour and Fresnel
// as the mirror, with the sky colour standing in for the reflection. It does not use the
// sky's prefiltered image-based light, so it looks the same on every GPU.
// Roofs seen from the hills and the 3D map: mostly flat grey concrete slabs, the rest painted
// corrugated tin, blue most often (satellite imagery of Lakeside). Multiplies the rock texture.
const ROOFS = [[0.85, 0.83, 0.79], [0.85, 0.83, 0.79], [0.72, 0.7, 0.66], [0.85, 0.83, 0.79], [0.62, 0.6, 0.57], [0.3, 0.45, 0.78], [0.3, 0.45, 0.78], [0.72, 0.3, 0.24], [0.36, 0.55, 0.38], [0.95, 0.94, 0.9]]
const roofColour = tone => ROOFS[(tone * 7 + 3) % ROOFS.length]

function waterMaterial(skyTint) {
  const m = new T.MeshStandardNodeMaterial({ roughness: 0.12, metalness: 0 })
  m.envMapIntensity = 0
  const t = time.mul(0.25)
  const ripple = mx_noise_float(positionWorld.xz.mul(0.21).add(vec2u(t, t.mul(0.6)))).add(mx_noise_float(positionWorld.xz.mul(0.9).sub(vec2u(t.mul(1.7), 0))).mul(0.35))
  m.normalNode = bumpMap(ripple, 0.18)
  const toCam = cameraPosition.sub(positionWorld)
  const ndotv = toCam.y.abs().div(toCam.length().max(0.001)).clamp(0, 1)
  const fresnel = float(0.04).add(float(0.62).mul(pow(float(1).sub(ndotv), 5)))
  const base = mix(vec3(0.028, 0.09, 0.08), vec3(0.052, 0.13, 0.11), mx_noise_float(positionWorld.xz.mul(0.004)).mul(0.5).add(0.5))
  m.colorNode = base.mul(float(1).sub(fresnel))
  m.emissiveNode = mix(base.mul(0.35), vec3(skyTint).mul(0.74), fresnel).mul(ripple.mul(0.1).add(0.94))
  return m
}

/**
 * Real-world region from a pipeline manifest (public/regions/<id>/). Same interface as
 * makeWorld so the rest of the game does not care which kind of world is loaded.
 */
export async function makeGeoWorld(scene, physics, region) {
  const response = await fetch(region.manifest)
  if (!response.ok) throw new Error(`Region data for ${region.name} is missing. Run: npm run build:region ${region.id}`)
  const manifest = await response.json()
  const root = region.manifest.replace(/manifest\.json$/, '')
  const proj = createProjection(manifest.origin)
  const half = manifest.size / 2, size = manifest.chunk, res = manifest.resolution
  const group = new T.Group()
  scene.add(group)
  const loader = new T.TextureLoader(), textures = []
  const texture = (file, color = false, repeat = true) => {
    const t = loader.load('/assets/' + file, undefined, undefined, () => console.warn('Texture unavailable', file))
    if (color) t.colorSpace = T.SRGBColorSpace
    if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping
    t.anisotropy = 8; textures.push(t); return t
  }
  const grass = texture('textures/grass.jpg', true), rock = texture('textures/rock.jpg', true)
  const waterSky = uniform(new T.Color(0xb7c6d0))
  const materials = {
    terrain: terrainMaterial(grass, rock, false, { lush: [0.3, 0.46, 0.2], dry: [0.46, 0.5, 0.3], shore: manifest.lakes.find(l => /phewa|फेवा/i.test(l.name))?.level }),
    distant: terrainMaterial(grass, rock, true, { snow: [4300, 5300], bumpScale: 0.004, bump: 18, lush: [0.32, 0.45, 0.22], dry: [0.5, 0.5, 0.36] }),
    asphalt: new T.MeshStandardNodeMaterial({ map: texture('textures/asphalt-diffuse.jpg', true), normalMap: texture('textures/asphalt-nor_gl.jpg'), roughnessMap: texture('textures/asphalt-rough.jpg'), normalScale: new T.Vector2(0.35, 0.35), color: 0xc4c4c0 }),
    concrete: new T.MeshStandardNodeMaterial({ map: rock, color: 0xc9c6bd, roughness: 0.85 }),
    gravel: new T.MeshStandardNodeMaterial({ map: rock, color: 0x9c8a6e, roughness: 1 }),
    paint: new T.MeshStandardNodeMaterial({ color: 0xe9e4d2, roughness: 0.8 }),
    // Centre dashes: white on Nepali city roads such as Lakeside Road (reference photos).
    yellow: new T.MeshStandardNodeMaterial({ color: 0xe6e3d6, roughness: 0.8 }),
    facade: facadeMaterial(texture('textures/facade/white_rough_plaster_diff.jpg', true), texture('textures/facade/rough_plaster_brick_diff.jpg', true), texture('textures/facade/rusty_metal_shutter_diff.jpg', true)),
    roof: new T.MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.92, map: texture('textures/facade/concrete_wall_006_diff.jpg', true), vertexColors: true }),
    wall: new T.MeshStandardNodeMaterial({ color: 0xcfc4b2, roughness: 0.95, map: rock, flatShading: true, side: T.DoubleSide }),
    fence: fenceMaterial(),
    pole: new T.MeshStandardNodeMaterial({ color: 0xb4b0a6, roughness: 0.9, map: rock }),
    wire: new T.LineBasicMaterial({ color: 0x1b1c1d }),
    water: waterMaterial(waterSky),
    bark: barkMaterial(),
    rail: new T.MeshStandardMaterial({ color: 0xa3a8a3, metalness: 0.6, roughness: 0.45 })
  }
  for (const m of [materials.asphalt, materials.concrete, materials.gravel, materials.paint, materials.yellow]) {
    m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2
  }
  for (const m of [materials.paint, materials.yellow]) {
    m.polygonOffsetFactor = -4; m.polygonOffsetUnits = -4
  }
  for (const t of [rock]) t.repeat.set(1, 1)
  const needles = needleMaterial(texture('vegetation/twig.jpg', true), texture('vegetation/twig-alpha.png'), 0xffffff, 0)
  const seeded = () => { let s = 99; return () => ((s = Math.imul(1664525, s) + 1013904223 >>> 0) / 4294967296) }
  // Two tree levels of detail: full crowns near the player, coarser crowns beyond TREE_LOD.
  const foliage = pineGeometry(seeded()), foliageFar = pineGeometry(seeded(), 6)
  const broadNear = broadleafGeometry(seeded(), 11, 6), broadFar = broadleafGeometry(seeded(), 5, 4)
  const leaves = new T.MeshStandardNodeMaterial({ map: leafTexture(), alphaTest: 0.36, side: T.DoubleSide, vertexColors: true, roughness: 0.88 })
  const TREE_LOD = 420
  const trunk = new T.CylinderGeometry(0.1, 1, 1, 6), broadTrunk = broadTrunkGeometry()
  // Tapered concrete distribution pole (base at y = 0, unit height) and a steel crossarm.
  const poleShaft = new T.CylinderGeometry(0.1, 0.15, 1, 6).translate(0, 0.5, 0)
  const poleArm = new T.BoxGeometry(1.5, 0.08, 0.08)
  const kit = createLakesideKit((file, colour) => texture(file, colour))
  const sky = await loadSky(scene)
  // Thin haze: the Himalaya is 30–45 km away and must stay visible.
  scene.fog = new T.FogExp2(0xa3b4c4, 0.00004)
  scene.userData.fogScale = 0.05
  // Valley haze: thickens with distance but thins with altitude above the valley floor, so the
  // hills around Phewa turn blue-grey while the Annapurna peaks stay clear above it (reference
  // photos). Colour and strength follow the weather/time-of-day system through scene.fog.
  const hazeColor = uniform(new T.Color(0xa3b4c4)), hazeDensity = uniform(0.00012)
  const hazeFloor = manifest.elevation.min + 50
  const altitude = positionWorld.y.sub(hazeFloor).max(0)
  scene.fogNode = fog(hazeColor, float(1).sub(exp(positionView.length().mul(hazeDensity).negate())).mul(exp(altitude.div(1400).negate())).min(0.92))

  // --- distant terrain: the whole DEM tile at ~330 m, curving with the Earth -----------
  const distantInfo = manifest.distant
  const distantHeights = new Float32Array(await (await fetch(root + distantInfo.file)).arrayBuffer())
  const lakeShapes = manifest.lakes.map(l => ({ ...l, box: l.rings[0].reduce((b, v, i) => { const k = i % 2 ? 'z' : 'x'; b[k + '0'] = Math.min(b[k + '0'], v); b[k + '1'] = Math.max(b[k + '1'], v); return b }, { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity }) }))
  const inRing = (x, z, ring) => { let inside = false; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) { const xi = ring[i], zi = ring[i + 1], xj = ring[j], zj = ring[j + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside } return inside }
  const inLake = (x, z) => lakeShapes.some(l => x >= l.box.x0 && x <= l.box.x1 && z >= l.box.z0 && z <= l.box.z1 && inRing(x, z, l.rings[0]) && !l.rings.slice(1).some(r => inRing(x, z, r)))
  {
    const { cols, rows, west, north, dLon, dLat } = distantInfo
    const pos = new Float32Array(cols * rows * 3)
    for (let j = 0; j < rows; j++) {
      if (j && j % 24 === 0) await yieldToBrowser()
      for (let i = 0; i < cols; i++) {
        const p = proj.toLocal(north - j * dLat, west + i * dLon), k = (j * cols + i) * 3
        let h = distantHeights[k / 3] - curvatureDrop(Math.hypot(p.x, p.z))
        // Sink under the detailed region and under lakes so the near meshes always win.
        if (Math.abs(p.x) < half + 150 && Math.abs(p.z) < half + 150) h -= 35
        else if (inLake(p.x, p.z)) h -= 6
        pos[k] = p.x; pos[k + 1] = h; pos[k + 2] = p.z
      }
    }
    await yieldToBrowser()
    const indices = new Uint32Array((rows - 1) * (cols - 1) * 6)
    let cursor = 0
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i
      indices[cursor++] = a
      indices[cursor++] = a + cols
      indices[cursor++] = a + 1
      indices[cursor++] = a + 1
      indices[cursor++] = a + cols
      indices[cursor++] = a + cols + 1
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setIndex(new T.BufferAttribute(indices, 1)); g.computeVertexNormals()
    const mesh = new T.Mesh(g, materials.distant); mesh.receiveShadow = true; mesh.layers.enable(REFLECT); group.add(mesh)
  }
  function distantHeight(x, z) {
    const { cols, rows, west, north, dLon, dLat } = distantInfo, g = proj.toGeo(x, z)
    const fx = Math.min(cols - 1.001, Math.max(0, (g.lon - west) / dLon)), fz = Math.min(rows - 1.001, Math.max(0, (north - g.lat) / dLat))
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, h = distantHeights
    const a = h[j * cols + i], b = h[j * cols + i + 1], c = h[(j + 1) * cols + i], d = h[(j + 1) * cols + i + 1]
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz
  }

  // --- lakes and streams ------------------------------------------------------------------
  let mirror = null, mapView = false
  for (const lake of manifest.lakes) {
    const contour = r => { const pts = []; for (let i = 0; i < r.length; i += 2) pts.push(new T.Vector2(r[i], -r[i + 1])); return pts }
    const shape = new T.Shape(contour(lake.rings[0]))
    for (const hole of lake.rings.slice(1)) shape.holes.push(new T.Path(contour(hole)))
    const g = new T.ShapeGeometry(shape, 1).rotateX(-Math.PI / 2)
    g.translate(0, lake.level, 0)
    let material = materials.water
    if (/phewa|फेवा/i.test(lake.name) && !mirror) {
      mirror = lakeMaterial(lake.level)
      group.add(mirror.reflection.target)
      material = mirror.material
    }
    const mesh = new T.Mesh(g, material); mesh.receiveShadow = true; group.add(mesh)
    if (material !== materials.water) mirror.mesh = mesh
  }

  // --- chunks -----------------------------------------------------------------------------
  const chunks = new Map()
  for (const c of manifest.chunks) { const entry = { ...c, x0: -half + c.cx * size, z0: -half + c.cz * size, state: 'idle' }; chunks.set(`${c.cx},${c.cz}`, entry) }
  const chunkAt = (x, z) => chunks.get(`${Math.floor((x + half) / size)},${Math.floor((z + half) / size)}`)
  let activeChunks = 0, shadowRange = 0, inflight = 0

  function heightAt(x, z) { const c = chunkAt(x, z); return c?.heights ? terrainHeight(c, res, x, z) : distantHeight(x, z) }
  function maskAt(x, z) { const c = chunkAt(x, z); if (!c?.mask) return -1; return c.mask[Math.round((z - c.z0) / res) * c.n + Math.round((x - c.x0) / res)] }

  function terrainMesh(c) {
    const n = c.n, pos = new Float32Array((n * n + 4 * n) * 3), index = []
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pos.set([c.x0 + i * res, c.heights[j * n + i], c.z0 + j * res], (j * n + i) * 3)
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i; index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1) }
    // Skirts hang below every edge so neighbouring chunks and the far terrain never show a gap.
    let k = n * n
    const edges = [[...Array(n).keys()].map(i => i), [...Array(n).keys()].map(i => (n - 1) * n + i), [...Array(n).keys()].map(j => j * n), [...Array(n).keys()].map(j => j * n + n - 1)]
    for (const e of edges) {
      const start = k
      for (const v of e) { pos.set([pos[v * 3], pos[v * 3 + 1] - 12, pos[v * 3 + 2]], k * 3); k++ }
      for (let t = 0; t < n - 1; t++) index.push(e[t], start + t, e[t + 1], e[t + 1], start + t, start + t + 1, e[t], e[t + 1], start + t, e[t + 1], start + t + 1, start + t)
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setIndex(index); g.computeVertexNormals()
    const mesh = new T.Mesh(g, materials.terrain); mesh.receiveShadow = true
    return mesh
  }

  function roadMeshes(c) {
    const { batches, surfaceAt } = buildRoadSurfaces(c, res)
    c.surfaceAt = surfaceAt
    const meshes = []
    for (const { kind, bridge, marking, pos, uv, index } of batches.values()) {
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
      g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
      g.setIndex(index); g.computeVertexNormals()
      const mesh = new T.Mesh(g, materials[kind])
      mesh.renderOrder = marking ? 2 : 1
      if (bridge && !marking) mesh.userData.solidSurface = kind
      meshes.push(mesh)
    }
    return meshes
  }

  function buildingMesh(c) {
    const wall = { pos: [], uv: [], color: [], front: [], floorBase: [], index: [] }, roof = { pos: [], index: [], color: [] }, parapet = { pos: [], index: [], color: [] }
    const col = new T.Color()
    for (const b of c.buildings) {
      let ring = b.ring.slice(0, -2) // drop closing point
      let area = 0
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) area += (ring[j] - ring[i]) * (ring[j + 1] + ring[i + 1])
      if (area < 0) { const rev = []; for (let i = ring.length - 2; i >= 0; i -= 2) rev.push(ring[i], ring[i + 1]); ring = rev }
      col.set(PLASTER[b.tone % PLASTER.length]).multiplyScalar(0.9 + (b.tone % 7) * 0.02)
      let u = 0
      const tall = b.top - b.bottom
      // The street-facing wall of a detailed building gets a shopfront above its plinth.
      const f = b.detail ? b.front : -1
      const fmx = f >= 0 ? (b.ring[2 * f] + b.ring[2 * f + 2]) / 2 : 0, fmz = f >= 0 ? (b.ring[2 * f + 1] + b.ring[2 * f + 3]) / 2 : 0
      const floorBase = f >= 0 ? Math.max(0, heightAt(fmx, fmz) + 0.45 - b.bottom) : 0.6
      for (let i = 0; i < ring.length; i += 2) {
        const ax = ring[i], az = ring[i + 1], bx = ring[(i + 2) % ring.length], bz = ring[(i + 3) % ring.length]
        const len = Math.hypot(bx - ax, bz - az), base = wall.pos.length / 3
        wall.pos.push(ax, b.bottom, az, bx, b.bottom, bz, bx, b.top, bz, ax, b.top, az)
        wall.uv.push(u, 0, u + len, 0, u + len, tall, u, tall)
        for (let v = 0; v < 4; v++) wall.color.push(col.r, col.g, col.b)
        const isFront = f >= 0 && Math.hypot((ax + bx) / 2 - fmx, (az + bz) / 2 - fmz) < 0.05 ? 1 : 0
        for (let v = 0; v < 4; v++) { wall.front.push(isFront); wall.floorBase.push(floorBase) }
        wall.index.push(base, base + 2, base + 1, base, base + 3, base + 2)
        u += len
      }
      // Roof parapet, 0.9 m, in plain concrete.
      for (let i = 0; i < ring.length; i += 2) {
        const ax = ring[i], az = ring[i + 1], bx = ring[(i + 2) % ring.length], bz = ring[(i + 3) % ring.length]
        const base = parapet.pos.length / 3
        parapet.pos.push(ax, b.top, az, bx, b.top, bz, bx, b.top + 0.9, bz, ax, b.top + 0.9, az)
        for (let v = 0; v < 4; v++) parapet.color.push(0.82, 0.8, 0.76)
        parapet.index.push(base, base + 1, base + 2, base, base + 2, base + 3, base, base + 2, base + 1, base, base + 3, base + 2)
      }
      const contour = []
      for (let i = 0; i < ring.length; i += 2) contour.push(new T.Vector2(ring[i], ring[i + 1]))
      const tris = T.ShapeUtils.triangulateShape(contour, [])
      const base = roof.pos.length / 3
      const rc = roofColour(b.tone)
      for (const v of contour) { roof.pos.push(v.x, b.top, v.y); roof.color.push(...rc) }
      for (const [a, bb, cc] of tris) roof.index.push(base + a, base + cc, base + bb)
    }
    const out = []
    if (wall.pos.length) {
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(wall.pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(wall.uv, 2))
      g.setAttribute('color', new T.Float32BufferAttribute(wall.color, 3)); g.setIndex(wall.index)
      g.setAttribute('front', new T.Float32BufferAttribute(wall.front, 1)); g.setAttribute('floorBase', new T.Float32BufferAttribute(wall.floorBase, 1))
      g.computeVertexNormals()
      const m = new T.Mesh(g, materials.facade); m.castShadow = m.receiveShadow = true; out.push(m)
    }
    if (parapet.pos.length) {
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(parapet.pos, 3)); g.setAttribute('color', new T.Float32BufferAttribute(parapet.color, 3)); g.setIndex(parapet.index); g.computeVertexNormals()
      const uvs = new Float32Array(parapet.pos.length / 3 * 2)
      for (let i = 0; i < parapet.pos.length / 3; i++) { uvs[2 * i] = (parapet.pos[3 * i] + parapet.pos[3 * i + 2]) / 6; uvs[2 * i + 1] = parapet.pos[3 * i + 1] / 6 }
      g.setAttribute('uv', new T.BufferAttribute(uvs, 2))
      const m = new T.Mesh(g, materials.roof); m.castShadow = m.receiveShadow = true; out.push(m)
    }
    if (roof.pos.length) {
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(roof.pos, 3)); g.setAttribute('color', new T.Float32BufferAttribute(roof.color, 3)); g.setIndex(roof.index); g.computeVertexNormals()
      const uvs = new Float32Array(roof.pos.length / 3 * 2)
      for (let i = 0; i < roof.pos.length / 3; i++) { uvs[2 * i] = roof.pos[3 * i] / 8; uvs[2 * i + 1] = roof.pos[3 * i + 2] / 8 }
      g.setAttribute('uv', new T.BufferAttribute(uvs, 2))
      const m = new T.Mesh(g, materials.roof); m.castShadow = m.receiveShadow = true; out.push(m)
    }
    return out
  }

  // Mapped walls and fences: a box per 2 m segment along the line, standing on the terrain
  // and extending 0.4 m into it so slopes never leave a gap. The same mesh is the collider.
  function barrierMeshes(c) {
    const out = []
    for (const kind of ['wall', 'fence']) {
      const pos = [], uvs = [], index = []
      for (const b of c.barriers || []) {
        const fence = !/wall/.test(b.kind)
        if (fence !== (kind === 'fence')) continue
        const half = b.thickness / 2
        let u = 0
        for (let k = 0; k < b.pts.length / 2 - 1; k++) {
          const ax = b.pts[2 * k], az = b.pts[2 * k + 1], bx = b.pts[2 * k + 2], bz = b.pts[2 * k + 3]
          const len = Math.hypot(bx - ax, bz - az) || 1, nx = (bz - az) / len * half, nz = -(bx - ax) / len * half
          const y0 = Math.min(b.base[k], b.base[k + 1]) - 0.4, ya = b.base[k] + b.height, yb = b.base[k + 1] + b.height
          const v = pos.length / 3
          // 8 corners: left/right faces, then top.
          for (const [x, z, s] of [[ax, az, 1], [bx, bz, 1], [bx, bz, -1], [ax, az, -1]]) {
            pos.push(x + nx * s, y0, z + nz * s, x + nx * s, x === ax ? ya : yb, z + nz * s)
            const uu = x === ax ? u : u + len
            uvs.push(uu, 0, uu, b.height + 0.4)
          }
          // faces: side A (0-1-2-3 as bottom/top pairs), side B, top, ends
          const q = (a, b2, c2, d) => index.push(v + a, v + b2, v + c2, v + a, v + c2, v + d)
          q(0, 2, 3, 1); q(4, 6, 7, 5); q(1, 3, 5, 7); q(6, 0, 1, 7); q(2, 4, 5, 3)
          u += len
        }
      }
      if (!index.length) continue
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2))
      g.setIndex(index); g.computeVertexNormals()
      const m = new T.Mesh(g, materials[kind]); m.castShadow = m.receiveShadow = true
      m.userData.solidSurface = kind
      out.push(m)
    }
    return out
  }

  // Concrete utility poles (and lamps) with a crossarm turned across their wire run, plus
  // three sagging conductors per span. Wires are visual only.
  function poleMeshes(c) {
    const p = c.poles || [], n = p.length / 5
    if (!n) return []
    const shaft = new T.InstancedMesh(poleShaft, materials.pole, n), arm = new T.InstancedMesh(poleArm, materials.pole, n)
    const d = new T.Object3D(), w = c.wires || []
    const armYaw = (x, z) => {
      for (let i = 0; i < w.length; i += 6) for (const o of [0, 3]) if (Math.abs(w[i + o] - x) < 0.05 && Math.abs(w[i + o + 2] - z) < 0.05)
        return Math.atan2(w[i + 3 - o] - w[i + o], w[i + 5 - o] - w[i + o + 2]) + Math.PI / 2
      return 0
    }
    for (let i = 0; i < n; i++) {
      const [x, y, z, h] = p.slice(i * 5, i * 5 + 4)
      d.position.set(x, y - 0.3, z); d.rotation.set(0, 0, 0); d.scale.set(1, h + 0.3, 1); d.updateMatrix(); shaft.setMatrixAt(i, d.matrix)
      d.position.set(x, y + h - 0.45, z); d.rotation.set(0, armYaw(x, z), 0); d.scale.set(1, 1, 1); d.updateMatrix(); arm.setMatrixAt(i, d.matrix)
    }
    for (const m of [shaft, arm]) { m.castShadow = true; m.receiveShadow = true; m.computeBoundingSphere() }
    const lines = []
    for (let i = 0; i < w.length; i += 6) {
      const [ax, ay, az, bx, by, bz] = w.slice(i, i + 6), len = Math.hypot(bx - ax, bz - az)
      const px = -(bz - az) / len, pz = (bx - ax) / len, sag = 0.3 + 0.0005 * len * len
      for (const off of [-0.6, 0, 0.6]) {
        let prev = null
        for (let k = 0; k <= 8; k++) {
          const t = k / 8, pt = [ax + (bx - ax) * t + px * off, ay + (by - ay) * t - sag * 4 * t * (1 - t), az + (bz - az) * t + pz * off]
          if (prev) lines.push(...prev, ...pt)
          prev = pt
        }
      }
    }
    const out = [shaft, arm]
    if (lines.length) {
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(lines, 3))
      out.push(new T.LineSegments(g, materials.wire))
    }
    return out
  }

  // Species by altitude: the valley and lake hills are mostly subtropical broadleaf forest,
  // with chir pine increasing higher up (an approximation; OSM does not map species here).
  const broadleafShare = y => Math.max(0.15, Math.min(0.85, (1350 - y) / 400))
  function treeMeshes(c) {
    const t = c.trees, n = t.length / 4
    if (!n) return []
    const species = { pine: [], broad: [] }
    for (let i = 0; i < n; i++) {
      const x = t[i * 4], z = t[i * 4 + 2], h = Math.abs(Math.sin(x * 7.13 + z * 3.71) * 9187.3) % 1
      species[h < broadleafShare(t[i * 4 + 1]) ? 'broad' : 'pine'].push(i)
    }
    // Near and far crowns are separate meshes switched by visibility: swapping geometry on a
    // live InstancedMesh corrupted its buffers under WebGPU (crowns exploded into the sky).
    const out = []
    const d = new T.Object3D(), tint = new T.Color()
    let lo = Infinity, hi = -Infinity
    for (let i = 1; i < t.length; i += 4) { lo = Math.min(lo, t[i]); hi = Math.max(hi, t[i] + t[i + 2]) }
    const sphere = new T.Sphere(new T.Vector3(c.x0 + size / 2, (lo + hi) / 2, c.z0 + size / 2), Math.hypot(size / 2, size / 2, (hi - lo) / 2) + 15)
    for (const [name, list] of Object.entries(species)) {
      if (!list.length) continue
      const near = name === 'pine' ? [foliage, needles] : [broadNear, leaves], far = name === 'pine' ? [foliageFar, needles] : [broadFar, leaves]
      const crowns = new T.InstancedMesh(near[0], near[1], list.length), crownsFar = new T.InstancedMesh(far[0], far[1], list.length)
      const trunks = new T.InstancedMesh(name === 'pine' ? trunk : broadTrunk, materials.bark, list.length)
      const trunksFar = name === 'broad' ? new T.InstancedMesh(trunk, materials.bark, list.length) : null
      crowns.userData.lod = 'near'; crownsFar.userData.lod = 'far'
      if (trunksFar) { trunks.userData.lod = 'near'; trunksFar.userData.lod = 'far' }
      list.forEach((i, k) => {
        const [x, y, z, s] = t.slice(i * 4, i * 4 + 4), r = Math.abs((Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1)
        const wide = name === 'pine' ? 0.8 + r * 0.3 : 0.95 + r * 0.35, tall = name === 'pine' ? s : s * 0.85
        d.position.set(x, y, z); d.rotation.set(0, r * 6.28, 0); d.scale.set(tall * wide, tall, tall * wide); d.updateMatrix()
        crowns.setMatrixAt(k, d.matrix); crownsFar.setMatrixAt(k, d.matrix)
        if (name === 'broad') {
          trunks.setMatrixAt(k, d.matrix)
          d.position.set(x, y + tall * 0.28, z); d.scale.set(tall * 0.036, tall * 0.56, tall * 0.036); d.updateMatrix()
          trunksFar.setMatrixAt(k, d.matrix)
        } else {
          d.position.set(x, y + tall * 0.38, z); d.scale.set(tall * 0.026, tall * 0.78, tall * 0.026); d.updateMatrix()
          trunks.setMatrixAt(k, d.matrix)
        }
        const v = 0.48 + r * 0.28
        tint.setRGB(v * (name === 'pine' ? 0.8 : 0.76), v * (name === 'pine' ? 0.96 : 0.9), v * (name === 'pine' ? 0.64 : 0.5))
        crowns.setColorAt(k, tint); crownsFar.setColorAt(k, tint)
      })
      trunks.boundingSphere = sphere.clone(); out.push(trunks)
      if (trunksFar) { trunksFar.boundingSphere = sphere.clone(); out.push(trunksFar) }
      for (const m of [crowns, crownsFar]) { m.instanceColor.needsUpdate = true; m.boundingSphere = sphere.clone(); out.push(m) }
    }
    return out
  }

  function addColliders(c) {
    // Only finished chunks: a heightfield built from missing data crashed the physics engine.
    if (c.colliders || c.state !== 'ready') return
    const n = c.n, cm = new Float32Array(n * n)
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) cm[i * n + j] = c.heights[j * n + i]
    const list = []
    function add(desc, surface) {
      const collider = physics.world.createCollider(desc)
      collider.surface = surface
      list.push(collider)
    }
    add(RAPIER.ColliderDesc.heightfield(n - 1, n - 1, cm, { x: size, y: 1, z: size }, RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES)
      .setTranslation(c.x0 + size / 2, 0, c.z0 + size / 2).setFriction(0.9), 'terrain')
    for (const m of c.meshes) {
      const surface = m.userData.solidSurface || ([materials.facade, materials.roof].includes(m.material) ? 'stone' : null)
      if (!surface) continue
      const g = m.geometry
      // Walls block from both sides. FIX_INTERNAL_EDGES orients contacts by face normal, and a
      // car meeting a wall triangle from its back face drove straight through the building
      // (tests/collisions.spec.js). It is kept only for drivable surfaces, where it stops
      // the tyres catching on internal triangle edges.
      const drivable = surface === 'concrete'
      add(RAPIER.ColliderDesc.trimesh(g.attributes.position.array, Uint32Array.from(g.index.array),
        drivable ? RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES : undefined).setFriction(0.7), surface)
    }
    addBoats(c)
    for (const desc of kit.willowColliders(c, RAPIER)) add(desc.setFriction(0.6), 'wood')
    for (let i = 0; i < (c.poles || []).length; i += 5) {
      const [x, y, z, h] = c.poles.slice(i, i + 4)
      add(RAPIER.ColliderDesc.cylinder((h + 0.3) / 2, 0.15).setTranslation(x, y - 0.3 + (h + 0.3) / 2, z).setFriction(0.6), 'pole')
    }
    for (let i = 0; i < c.trees.length; i += 4) {
      const [x,y,z,h] = c.trees.slice(i,i+4)
      add(RAPIER.ColliderDesc.cylinder(h*0.28, h*0.026).setTranslation(x,y+h*0.27,z), 'wood')
    }
    c.colliders = list
  }
  // --- boats: light dynamic bodies that float, bob on small waves and are pushed by the car --
  // A Phewa rowing boat weighs ~150 kg against the car's 1480 kg. Afloat boats are moored:
  // a soft line pulls them back toward where they were tied up.
  const BOAT_MASS = 150, KEEL = 0.3, boatPoints = [[-0.45, -2], [0.45, -2], [-0.45, 2], [0.45, 2], [0, 0]]
  const phewa = manifest.lakes.find(l => /phewa|फेवा/i.test(l.name)) || manifest.lakes[0]
  const waterY = phewa ? phewa.level : -Infinity
  let waveTime = 0
  const wave = (x, z) => 0.05 * Math.sin(waveTime * 1.1 + x * 0.35 + z * 0.12) + 0.035 * Math.sin(waveTime * 1.7 - z * 0.4 + x * 0.1)
  const boatQ = new T.Quaternion(), boatV = new T.Vector3(), boatM = new T.Matrix4(), boatS = new T.Vector3(1, 1, 1), boatP = new T.Vector3()
  function addBoats(c) {
    const mesh = c.meshes.find(m => m.userData.boats)
    if (!mesh || c.boatBodies) return
    c.boatBodies = c.boats.map((b, i) => {
      const keel = b.afloat ? waterY - 0.18 : b.y
      const q = boatQ.setFromAxisAngle(boatV.set(0, 1, 0), b.yaw)
      const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(b.x, keel + KEEL + 0.02, b.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinearDamping(0.35).setAngularDamping(0.85))
      const collider = physics.world.createCollider(RAPIER.ColliderDesc.cuboid(0.6, KEEL, 2.7)
        .setMass(BOAT_MASS).setFriction(0.5).setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS), body)
      collider.surface = 'wood'
      return { body, mesh, index: i, anchor: b.afloat ? { x: b.x, z: b.z } : null }
    })
  }
  function removeBoats(c) {
    for (const b of c.boatBodies || []) physics.world.removeRigidBody(b.body)
    c.boatBodies = null
  }
  const boatForces = dt => {
    waveTime += dt
    const k = BOAT_MASS * 9.81 / (boatPoints.length * 0.16), drag = BOAT_MASS * 1.6 / boatPoints.length
    for (const c of chunks.values()) for (const b of c.boatBodies || []) {
      const body = b.body
      body.resetForces(false); body.resetTorques(false)
      const t = body.translation(), r = body.rotation(), v = body.linvel(), w = body.angvel()
      if (!inLake(t.x, t.z) || t.y > waterY + 1.5) { if (!body.isSleeping() && t.y < waterY - 3) body.setTranslation({ x: t.x, y: waterY, z: t.z }, true); continue }
      boatQ.set(r.x, r.y, r.z, r.w)
      for (const [px, pz] of boatPoints) {
        boatP.set(px, -KEEL, pz).applyQuaternion(boatQ)
        const x = t.x + boatP.x, y = t.y + boatP.y, z = t.z + boatP.z
        const depth = Math.min(0.55, waterY + wave(x, z) - y)
        if (depth <= 0) continue
        // velocity of this point = v + w × r
        const vx = v.x + w.y * boatP.z - w.z * boatP.y, vy = v.y + w.z * boatP.x - w.x * boatP.z, vz = v.z + w.x * boatP.y - w.y * boatP.x
        body.addForceAtPoint({ x: -vx * drag, y: k * depth - vy * drag * 1.5, z: -vz * drag }, { x, y, z }, true)
      }
      // Gentle metacentric righting torque keeps pushed boats upright over waves.
      boatV.set(0, 1, 0).applyQuaternion(boatQ)
      body.addTorque({ x: boatV.z * BOAT_MASS * 14, y: 0, z: -boatV.x * BOAT_MASS * 14 }, true)
      if (b.anchor) body.addForce({ x: (b.anchor.x - t.x) * BOAT_MASS * 0.08, y: 0, z: (b.anchor.z - t.z) * BOAT_MASS * 0.08 }, true)
    }
  }
  const stopBoatForces = physics.onStep?.(boatForces)
  function syncBoats() {
    for (const c of chunks.values()) {
      if (!c.boatBodies) continue
      let mesh = null
      for (const b of c.boatBodies) {
        const t = b.body.translation(), r = b.body.rotation()
        boatQ.set(r.x, r.y, r.z, r.w)
        boatP.set(0, -KEEL, 0).applyQuaternion(boatQ).add(boatV.set(t.x, t.y, t.z))
        boatM.compose(boatP, boatQ, boatS); b.mesh.setMatrixAt(b.index, boatM); mesh = b.mesh
      }
      if (mesh) mesh.instanceMatrix.needsUpdate = true
    }
  }

  function removeColliders(c) {
    removeBoats(c)
    if (!c.colliders) return
    for (const col of c.colliders) physics.world.removeCollider(col, false)
    c.colliders = null
  }

  function load(c) {
    c.promise = loadChunk(c)
    return c.promise
  }
  async function loadChunk(c) {
    c.state = 'loading'; inflight++
    const request = c.request = new AbortController()
    const timeout = setTimeout(() => request.abort(), 20_000)
    try {
      const response = await fetch(root + c.file, { signal: request.signal })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const data = await response.json()
      clearTimeout(timeout)
      if (c.request !== request) return
      Object.assign(c, { n: data.n, heights: decode(data.heights, Float32Array), mask: decode(data.mask, Uint8Array), roads: data.roads, buildings: data.buildings, trees: data.trees, barriers: data.barriers || [], poles: data.poles || [], wires: data.wires || [], sidewalks: data.sidewalks || [], boats: data.boats || [], promenade: data.promenade || [], willows: data.willows || [], ghat: data.ghat || null })
      c.meshes = []
      const stages = [
        () => [terrainMesh(c), ...roadMeshes(c)],
        () => [...buildingMesh(c), ...barrierMeshes(c), ...poleMeshes(c)],
        () => treeMeshes(c),
        () => kit.buildChunk(c, heightAt),
      ]
      for (const build of stages) {
        await yieldToBrowser()
        if (c.request !== request) return
        c.meshes.push(...build())
      }
      const reflected = new Set([materials.terrain, materials.facade, materials.roof, needles, leaves, materials.bark])
      for (const m of c.meshes) { if (reflected.has(m.material) || m.userData.reflect) m.layers.enable(REFLECT); group.add(m) }
      c.state = 'ready'
    } catch (error) {
      if (c.request === request) {
        console.warn('Chunk failed to load', c.file, error.message)
        unload(c)
        c.retryAt = performance.now() + 3000
      }
    } finally {
      clearTimeout(timeout)
      if (c.request === request) c.request = null
      inflight--
    }
  }
  function unload(c) {
    c.request?.abort()
    c.request = null
    removeColliders(c)
    for (const m of c.meshes || []) {
      group.remove(m)
      if (m.isInstancedMesh) m.dispose(); else m.geometry.dispose()
      // Per-chunk signboard material and its atlas texture.
      if (m.userData.ownsMaterial) { m.material.map?.dispose(); m.material.dispose() }
    }
    Object.assign(c, { state: 'idle', meshes: null, heights: null, mask: null, surfaceAt: null, roads: null, buildings: null, trees: null })
  }

  /** Load the chunks around a point and wait for them (used before spawning). */
  async function prepare(x, z) {
    const near = [...chunks.values()].filter(c => Math.hypot(c.x0 + size / 2 - x, c.z0 + size / 2 - z) < COLLIDE)
    await Promise.all(near.map(c => c.state === 'idle' ? load(c) : c.state === 'loading' ? c.promise : null))
    for (const c of near) {
      await yieldToBrowser()
      if (c.state === 'ready') addColliders(c)
    }
  }
  const s = manifest.spawn
  await prepare(s.x, s.z)

  // heading (optional, radians): recover facing the way the car was going, not whichever
  // way the OSM way happens to be drawn.
  function nearestRoad(p, heading, accepts = () => true) {
    const candidates = []
    for (const c of chunks.values()) {
      if (!c.colliders) continue
      for (const r of c.roads) {
        // Recovery puts the car on a real road: footways and trails only as a last resort.
        if (r.bridge || r.width < 2.4) continue
        const lane = LANES.has(r.kind) ? 900 : 0
        for (let k = 0; k < r.pts.length - 2; k += 2) {
          const ax = r.pts[k], az = r.pts[k+1], dx = r.pts[k+2]-ax, dz = r.pts[k+3]-az
          const t = Math.max(0, Math.min(1, ((p.x-ax)*dx + (p.z-az)*dz) / (dx*dx + dz*dz || 1)))
          const x = ax+t*dx, z = az+t*dz
          if (chunkAt(x,z) !== c) continue
          candidates.push({ x, z, yaw: Math.atan2(dx,dz), d: (p.x-x)**2 + (p.z-z)**2 + lane, kind: r.kind, name: r.name })
        }
      }
    }
    candidates.sort((a,b) => a.d-b.d)
    for (const {x,z,yaw: roadYaw} of candidates) {
      if (!accepts(x, z) || inLake(x,z)) continue
      const turn = Number.isFinite(heading) ? Math.atan2(Math.sin(heading - roadYaw), Math.cos(heading - roadYaw)) : 0
      const yaw = Math.abs(turn) > Math.PI / 2 ? roadYaw + Math.PI : roadYaw
      const at = { position: { x, y: heightAt(x,z)+0.65, z }, yaw }
      if (physics.canRecoverAt(at) && !chunkAt(x,z).buildings.some(b => inRing(x,z,b.ring))) return at
    }
    return null
  }

  function surfaceAt(x,z) {
    const road = chunkAt(x,z)?.surfaceAt?.(x,z)
    if (road) return road
    return maskAt(x,z) === MASK.water ? 'mud' : 'grass'
  }

  return {
    manifest,
    // Race circuit on real streets (built by the pipeline), if the region has one.
    route: manifest.circuit?.route ?? [],
    roads: manifest.mapRoads,
    lakes: manifest.lakes,
    spawn: { position: { x: s.x, y: s.y, z: s.z }, yaw: s.yaw },
    heightAt, surfaceAt,
    toGeo: (x, z) => proj.toGeo(x, z),
    toLocal: (lat, lon) => proj.toLocal(lat, lon),
    prepare,
    nearestRoad,
    /** True when the point is below the surface of a lake. */
    underwater(p) { return maskAt(p.x, p.z) === MASK.water && manifest.lakes.some(l => p.y < l.level - 0.4) },
    grassAllowed(x, z) {
      const m = maskAt(x, z)
      if (m === MASK.building || m === MASK.pavement) return false
      if (inLake(x, z) || heightAt(x, z) <= waterY + 0.28) return false
      return !chunkAt(x, z)?.surfaceAt?.(x, z)
    },
    gripAt(x, z) { const s = surfaceAt(x,z); return s === 'asphalt' || s === 'concrete' ? 1 : s === 'mud' ? 0.5 : s === 'gravel' ? 0.82 : 0.75 },
    get activeChunks() { return activeChunks },
    setShadowRange(r) { shadowRange = r },
    /** Reflection resolution follows the graphics preset. */
    // The planar reflection re-renders the scene (it doubled draw calls: 56.6 → 45.3 FPS on
    // Medium), so Low/Medium use the cheaper environment-lit water and High/Ultra reflect.
    /** Point the lake mirror's camera at the reflected layer only. */
    setReflectionCamera(camera) {
      if (!mirror) return
      mirror.reflection.reflector.getVirtualCamera(camera).layers.set(REFLECT)
    },
    simplifyWaterForMirror() {
      if (!mirror?.mesh || mirror.mesh.material === materials.water) return
      const material = mirror.mesh.material
      mirror.mesh.material = materials.water
      return () => { mirror.mesh.material = material }
    },
    setQuality(preset) {
      if (!mirror?.mesh) return
      const scale = { High: 0.35, Ultra: 0.5 }[preset]
      mirror.mesh.material = scale ? mirror.material : materials.water
      if (scale) mirror.reflection.reflector.resolutionScale = scale
    },
    /** The 3D map looks from up to 3 km away: thin the haze while it is open. */
    setMapView(on) { mapView = on },
    breakMarker() { return null },
    update(pos) {
      syncBoats()
      if (scene.fog) { hazeColor.value.copy(scene.fog.color); hazeDensity.value = scene.fog.density * 3.5 * (mapView ? 0.2 : 1); waterSky.value.copy(scene.fog.color).multiplyScalar(scene.backgroundIntensity ?? 1) }
      activeChunks = 0
      for (const c of chunks.values()) {
        const d = Math.hypot(c.x0 + size / 2 - pos.x, c.z0 + size / 2 - pos.z)
        if (c.state === 'idle' && d < LOAD && inflight < 2 && (c.retryAt ?? 0) <= performance.now()) load(c)
        else if (c.state !== 'idle' && d > UNLOAD) unload(c)
        if (c.state !== 'ready') continue
        activeChunks++
        if (d < COLLIDE) addColliders(c)
        else if (d > COLLIDE_DROP) removeColliders(c)
        const shadows = d < shadowRange + size * 0.7
        const near = d < TREE_LOD
        for (const m of c.meshes) if (m.userData.lod) m.visible = (m.userData.lod === 'near') === near
        for (const m of c.meshes) if (m.material === needles || m.material === leaves || m.material === materials.bark || m.material === materials.facade || m.material === materials.roof) m.castShadow = shadows
      }
    },
    dispose() {
      stopBoatForces?.()
      for (const c of chunks.values()) { removeBoats(c); unload(c) }
      group.traverse(o => o.geometry?.dispose())
      scene.remove(group)
      for (const m of Object.values(materials)) m.dispose()
      mirror?.material.dispose(); mirror?.reflection.dispose?.()
      needles.dispose(); foliage.dispose(); foliageFar.dispose(); broadNear.dispose(); broadFar.dispose(); leaves.map.dispose(); leaves.dispose(); trunk.dispose(); broadTrunk.dispose(); poleShaft.dispose(); poleArm.dispose(); kit.dispose()
      for (const t of textures) t.dispose()
      sky?.dispose()
      scene.environment = null; scene.background = null; scene.fog = null
      delete scene.userData.fogScale
      scene.fogNode = null
    }
  }
}
