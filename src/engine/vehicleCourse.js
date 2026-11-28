import RAPIER from '@dimforge/rapier3d-compat'

// A metres-based fictional road for repeatable suspension, clearance and CCD tests.
// Longitudinal sections join edge to edge. The final elevated deck spans open air.
const profile = z => {
  const bump = z >= 8 && z <= 14 ? 0.075 * (1 - Math.cos((z - 8) * Math.PI / 3)) : 0
  return bump + Math.max(0, Math.min(22, z - 16)) * 0.085
}
const sections = [
  ['asphalt', -20, 16, 4],
  ['gravel', 16, 38, 4],
  ['concrete', 38, 56, 12], // intersection
  ['asphalt', 56, 96, 4] // bridge deck
]

export function createVehicleCourse(sim) {
  const surfaces = []
  for (const [material, start, end, halfWidth] of sections) {
    const vertices = [], indices = []
    for (let z = start; z <= end; z += 0.5) {
      vertices.push(-halfWidth, profile(z), z, halfWidth, profile(z), z)
      if (z > start) {
        const k = vertices.length / 3 - 4
        indices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3)
      }
    }
    const positions = new Float32Array(vertices), triangles = new Uint32Array(indices)
    const collider = sim.world.createCollider(RAPIER.ColliderDesc.trimesh(positions, triangles))
    collider.surface = material
    surfaces.push({ material, positions, triangles, collider, start, end, halfWidth })
  }
  const tree = sim.world.createCollider(RAPIER.ColliderDesc.cylinder(2, 0.45).setTranslation(4, profile(47) + 2, 47))
  tree.surface = 'wood'
  const barrier = sim.world.createCollider(RAPIER.ColliderDesc.cuboid(4, 1.2, 0.08)
    .setTranslation(0, profile(85) + 1.2, 85))
  barrier.surface = 'metal'
  return { surfaces, tree, barrier, heightAt(z) {
    const z0 = Math.floor(z * 2) / 2
    return profile(z0) + (profile(z0 + 0.5) - profile(z0)) * (z - z0) * 2
  } }
}
