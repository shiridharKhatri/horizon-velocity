import * as T from 'three/webgpu'
import { transformNormalToView, positionLocal, positionWorld, cameraPosition, uv, vec3, float, mix, smoothstep, sin, time, hash, distance, mx_fractal_noise_float, screenCoordinate } from 'three/tsl'

const TILE = 22
const RING = 2 // tiles each side of the camera tile → 5 × 5 tiles, about 55 m radius
// Clumps per tile by graphics preset. Every value changes what is drawn.
export const grassDensity = Object.freeze({ Low: 0, Medium: 1100, High: 2000, Ultra: 2400 })

function bladeClump() {
  // Five tapered blades per clump, each three triangles with a pointed tip.
  const position = [], uvs = [], index = []
  const rand = (() => { let s = 7; return () => ((s = Math.imul(1664525, s) + 1013904223 >>> 0) / 4294967296) })()
  for (let b = 0; b < 9; b++) {
    const angle = rand() * Math.PI * 2, r = Math.sqrt(rand()) * 0.3
    const ox = Math.cos(angle) * r, oz = Math.sin(angle) * r
    const yaw = rand() * Math.PI, lean = (rand() - 0.5) * 0.22
    const h = 0.16 + rand() * 0.24, w = 0.028 + rand() * 0.016
    const cx = Math.cos(yaw), cz = Math.sin(yaw)
    const n = position.length / 3
    for (const [t, half] of [[0, 1], [0.45, 0.75], [1, 0]]) {
      const bend = lean * t * t
      for (const side of half ? [-1, 1] : [0]) {
        position.push(ox + cx * side * w * half + -cz * bend, t * h, oz + cz * side * w * half + cx * bend)
        uvs.push(side * 0.5 + 0.5, t)
      }
    }
    index.push(n, n + 1, n + 2, n + 1, n + 3, n + 2, n + 2, n + 3, n + 4)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(new Array(position.length / 3).fill([0, 1, 0]).flat(), 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2))
  g.setIndex(index)
  return g
}

function grassMaterial() {
  const m = new T.MeshStandardNodeMaterial({ side: T.DoubleSide, roughness: 0.88, metalness: 0 })
  const t = uv().y
  // Blades share the ground's lighting; flipped back-face normals made half of them black.
  m.normalNode = transformNormalToView(vec3(0, 1, 0))
  const sway = sin(time.mul(1.7).add(positionWorld.x.mul(0.21)).add(positionWorld.z.mul(0.13))).mul(0.05).add(0.02)
  m.positionNode = positionLocal.add(vec3(sway.mul(t.mul(t)), 0, sway.mul(t.mul(t)).mul(0.6)))
  const broad = mx_fractal_noise_float(positionWorld.xz.mul(0.006), 3, 2, 0.5).mul(0.5).add(0.5)
  const lush = vec3(0.42, 0.56, 0.27), dry = vec3(0.72, 0.66, 0.42)
  const root = vec3(0.16, 0.18, 0.08), tip = vec3(0.3, 0.31, 0.15)
  m.colorNode = mix(root, tip, t).mul(mix(lush, dry, broad)).mul(1.55)
  // Dithered fade toward the edge of the field so there is no visible border.
  const fade = float(1).sub(smoothstep(TILE * (RING - 0.2), TILE * (RING + 0.45), distance(positionWorld.xz, cameraPosition.xz)))
  m.opacityNode = fade.sub(hash(screenCoordinate.x.add(screenCoordinate.y.mul(1931))).mul(0.98))
  m.alphaTest = 0.01
  return m
}

/**
 * Instanced grass tiles that follow the camera. Placement is seeded per tile, so
 * the same spot always grows the same grass. allow(x, z) rejects road and rock.
 */
export function createGrass(scene, heightAt, allow) {
  const geometry = bladeClump(), material = grassMaterial()
  const group = new T.Group()
  scene.add(group)
  const tiles = new Map()
  const dummy = new T.Object3D()
  let perTile = 0, centerX = NaN, centerZ = NaN

  function fill(mesh, tx, tz) {
    let s = (tx * 73856093) ^ (tz * 19349663)
    const rand = () => ((s = Math.imul(1664525, s) + 1013904223 >>> 0) / 4294967296)
    let count = 0
    for (let i = 0; i < perTile; i++) {
      const x = (tx + rand()) * TILE, z = (tz + rand()) * TILE
      const scale = 0.7 + rand() * 0.6
      if (!allow(x, z)) continue
      dummy.position.set(x, heightAt(x, z) - 0.03, z)
      dummy.rotation.set(0, rand() * 6.28, 0)
      dummy.scale.set(scale, scale * (0.7 + rand() * 0.6), scale)
      dummy.updateMatrix()
      mesh.setMatrixAt(count++, dummy.matrix)
    }
    mesh.count = count
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
  }

  function rebuild() {
    for (const mesh of tiles.values()) { group.remove(mesh); mesh.dispose() }
    tiles.clear()
    centerX = centerZ = NaN
  }

  return {
    setDensity(preset) {
      const next = grassDensity[preset] ?? grassDensity.Medium
      if (next === perTile) return
      perTile = next
      rebuild()
    },
    update(position) {
      if (!perTile) return
      const cx = Math.floor(position.x / TILE), cz = Math.floor(position.z / TILE)
      if (cx === centerX && cz === centerZ) return
      centerX = cx; centerZ = cz
      const wanted = new Set()
      for (let dx = -RING; dx <= RING; dx++) for (let dz = -RING; dz <= RING; dz++) wanted.add(`${cx + dx},${cz + dz}`)
      const spare = []
      for (const [key, mesh] of tiles) if (!wanted.has(key)) { tiles.delete(key); spare.push(mesh) }
      for (const key of wanted) {
        if (tiles.has(key)) continue
        const [tx, tz] = key.split(',').map(Number)
        const mesh = spare.pop() ?? new T.InstancedMesh(geometry, material, perTile)
        if (!mesh.parent) { mesh.receiveShadow = true; group.add(mesh) }
        fill(mesh, tx, tz)
        tiles.set(key, mesh)
      }
      for (const mesh of spare) { group.remove(mesh); mesh.dispose() }
    },
    get blades() { let n = 0; for (const m of tiles.values()) n += m.count; return n * 9 },
    dispose() {
      rebuild()
      scene.remove(group)
      geometry.dispose()
      material.dispose()
    }
  }
}
