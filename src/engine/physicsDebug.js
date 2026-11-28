import * as T from 'three/webgpu'

// Rapier emits whole heightfields. Keep only nearby edges for the GPU, and
// refresh the optional wireframe at 8 Hz independently of simulation.
export function createPhysicsDebug(scene, physics) {
  const geometry = new T.BufferGeometry()
  const data = new Float32Array(180000)
  const attribute = new T.BufferAttribute(data, 3).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('position', attribute)
  geometry.setDrawRange(0, 0)
  const material = new T.LineBasicMaterial({color: 0x66ffbe, depthTest: false, transparent: true, opacity: 0.65})
  const lines = new T.LineSegments(geometry, material)
  lines.frustumCulled = false
  lines.renderOrder = 100
  scene.add(lines)
  const anchor = new T.Vector3()
  let next = 0
  return {
    update(time, pose) {
      if (time < next) return
      next = time + 0.125
      const p = pose.position
      const {vertices} = physics.world.debugRender()
      let offset = 0
      for (let i = 0; i < vertices.length && offset + 36 < data.length; i += 6) {
        if (Math.abs(vertices[i] - p.x) > 30 || Math.abs(vertices[i + 2] - p.z) > 30) continue
        for (let j = 0; j < 6; j++) data[offset++] = vertices[i + j]
      }
      for (const w of pose.wheels) {
        if (!w.contact) continue
        anchor.set(w.x, w.y, w.z).applyQuaternion(pose.quaternion).add(p)
        data.set([anchor.x, anchor.y, anchor.z, w.hit.x, w.hit.y, w.hit.z], offset)
        offset += 6
      }
      attribute.needsUpdate = true
      geometry.setDrawRange(0, offset / 3)
    },
    dispose() { lines.removeFromParent(); geometry.dispose(); material.dispose() }
  }
}
