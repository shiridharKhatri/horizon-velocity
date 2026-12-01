import * as T from 'three/webgpu'

// `edges(gate)` (optional) gives the road's half-width at a gate, so the flags stand just
// off the carriageway on narrow streets too; otherwise they stand 6.4 m out.
export function createCheckpointMarkers(scene, track, gates, heightAt, edges) {
  const root = new T.Group()
  root.name = 'Roadside checkpoint'
  root.visible = false
  const mounts = [-6.4, 6.4]
  const flags = []
  const post = new T.BoxGeometry(.075, 2.7, .075)
  const flag = new T.BoxGeometry(.58, 1.75, .055)
  const base = new T.BoxGeometry(.32, .12, .28)
  const steel = new T.MeshStandardMaterial({ color: 0x272e30, roughness: .82 })
  const gold = new T.MeshStandardMaterial({ color: 0xffc750, roughness: .68, emissive: 0xe1a12b, emissiveIntensity: .22 })
  for (const x of mounts) {
    const stand = new T.Group()
    stand.position.x = x
    for (const [geometry, material, height] of [[post, steel, 1.35], [flag, gold, 1.74], [base, steel, .06]]) {
      const part = new T.Mesh(geometry, material)
      part.position.y = height
      stand.add(part)
    }
    flags.push(stand)
    root.add(stand)
  }
  scene.add(root)
  let current = -1
  return {
    show(index) {
      root.visible = Boolean(track && index >= 0)
      if (!root.visible || current === index) return
      current = index
      const gate = gates[index]
      const { yaw } = track.sample(track.project(gate.x, gate.z))
      root.position.set(gate.x, gate.y, gate.z)
      root.rotation.y = yaw
      const reach = edges ? Math.max(3, edges(gate) + 0.9) : 6.4
      flags.forEach((stand, i) => {
        const offset = Math.sign(mounts[i]) * reach
        stand.position.x = offset
        stand.position.y = (heightAt?.(gate.x + offset * Math.cos(yaw), gate.z - offset * Math.sin(yaw)) ?? gate.y) - gate.y
      })
    },
    dispose() {
      root.removeFromParent()
      for (const resource of [post, flag, base, steel, gold]) resource.dispose()
    },
  }
}
