import * as T from 'three/webgpu'
import { vec3 } from 'three/tsl'

const GRAVITY = 9.81

/** Fixed-size particle pool drawn as one instanced mesh. No allocation per frame. */
function pool(scene, geometry, material, size, { drag = 0, bounce = 0.3, spin = 0 } = {}) {
  const mesh = new T.InstancedMesh(geometry, material, size)
  mesh.frustumCulled = false
  mesh.count = 0
  scene.add(mesh)
  const parts = Array.from({ length: size }, () => ({ p: new T.Vector3(), v: new T.Vector3(), r: new T.Euler(), w: new T.Vector3(), life: 0, max: 1, scale: 1, stretch: 0 }))
  const dummy = new T.Object3D()
  let next = 0
  return {
    emit(position, velocity, life, scale, stretch = 0) {
      const q = parts[next]
      next = (next + 1) % size
      q.p.copy(position); q.v.copy(velocity)
      q.r.set(Math.random() * 6, Math.random() * 6, Math.random() * 6)
      q.w.set((Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin)
      q.life = q.max = life; q.scale = scale; q.stretch = stretch
    },
    update(dt, groundAt) {
      let n = 0
      for (const q of parts) {
        if (q.life <= 0) continue
        q.life -= dt
        q.v.y -= GRAVITY * dt
        q.v.multiplyScalar(1 - drag * dt)
        q.p.addScaledVector(q.v, dt)
        const ground = groundAt(q.p.x, q.p.z)
        if (q.p.y < ground) { q.p.y = ground; q.v.y *= -bounce; q.v.x *= 0.6; q.v.z *= 0.6; q.w.multiplyScalar(0.5) }
        q.r.x += q.w.x * dt; q.r.y += q.w.y * dt; q.r.z += q.w.z * dt
        const fade = Math.min(1, q.life / (q.max * 0.3))
        dummy.position.copy(q.p)
        if (q.stretch) {
          // Sparks are streaks aligned with their velocity.
          dummy.lookAt(q.p.x + q.v.x, q.p.y + q.v.y, q.p.z + q.v.z)
          dummy.scale.set(q.scale * fade, q.scale * fade, q.scale * (1 + q.v.length() * q.stretch))
        } else {
          dummy.rotation.copy(q.r)
          dummy.scale.setScalar(q.scale * fade)
        }
        dummy.updateMatrix()
        mesh.setMatrixAt(n++, dummy.matrix)
      }
      mesh.count = n
      if (n) mesh.instanceMatrix.needsUpdate = true
    },
    dispose() { scene.remove(mesh); mesh.dispose() }
  }
}

/**
 * Crash effects: sparks (emissive, so bloom picks them up), body debris and glass shards.
 */
export function createEffects(scene) {
  const sparkMaterial = new T.MeshBasicNodeMaterial()
  sparkMaterial.colorNode = vec3(9, 4.2, 1.1) // HDR orange: brighter than white so bloom glows
  const debrisMaterial = new T.MeshStandardMaterial({ color: 0x1b1d1f, roughness: 0.55, metalness: 0.4 })
  const glassMaterial = new T.MeshPhysicalMaterial({ color: 0xc9d7dc, roughness: 0.05, transmission: 0, transparent: true, opacity: 0.75, metalness: 0.1 })
  const dustMaterial = new T.MeshBasicMaterial({color: 0x968875, transparent: true, opacity: .28, depthWrite: false})
  const sprayMaterial = new T.MeshBasicMaterial({color: 0xbfcacc, transparent: true, opacity: .36, depthWrite: false})
  const fleck = new T.IcosahedronGeometry(1, 0)
  const dust = pool(scene, fleck, dustMaterial, 64, {drag: 2, bounce: .06})
  const spray = pool(scene, fleck, sprayMaterial, 48, {drag: 1.2, bounce: .12})
  const spark = new T.BoxGeometry(0.018, 0.018, 0.06)
  const chunk = new T.BoxGeometry(1, 0.35, 0.7)
  const shard = new T.TetrahedronGeometry(1)
  const sparks = pool(scene, spark, sparkMaterial, 260, { drag: 1.5, bounce: 0.4 })
  const debris = pool(scene, chunk, debrisMaterial, 90, { drag: 0.3, bounce: 0.25, spin: 14 })
  const glass = pool(scene, shard, glassMaterial, 120, { drag: 0.4, bounce: 0.2, spin: 20 })
  const at = new T.Vector3(), vel = new T.Vector3(), base = new T.Vector3()
  let surfaceTime = 0

  function burst(target, count, origin, base, spread, up, life, scale, stretch) {
    for (let i = 0; i < count; i++) {
      vel.set((Math.random() - 0.5) * spread, Math.random() * up, (Math.random() - 0.5) * spread).add(base)
      at.copy(origin).add({ x: (Math.random() - 0.5) * 0.3, y: Math.random() * 0.2, z: (Math.random() - 0.5) * 0.3 })
      target.emit(at, vel, life * (0.6 + Math.random() * 0.8), scale * (0.5 + Math.random()), stretch)
    }
  }

  return {
    impact(point, carVelocity, severity, material = 'metal') {
      base.copy(carVelocity).multiplyScalar(0.22)
      if (/metal|rail|vehicle|fence/.test(material) && severity > 4)
        burst(sparks, Math.min(18, Math.round(severity)), point, base, 4, 3, .3, .65, .035)
      if (/stone|ground|rock|concrete|building|gravel|dirt|wood|tree/.test(material))
        burst(dust, Math.min(12, Math.ceil(severity)), point, base, 2, 2, .6, .055, 0)
      if (severity > 5) burst(debris, Math.min(8, Math.round(severity * .4)), point, base, 3, 2, 1.6, .047, 0)
    },
    surface(point, velocity, material, dt) {
      const speed = Math.hypot(velocity.x, velocity.z)
      if (speed < 2 || !['gravel','grass','dirt','mud','wet'].includes(material)) { surfaceTime = 0; return }
      surfaceTime += dt
      if (surfaceTime < .065) return
      surfaceTime = 0
      base.copy(velocity).multiplyScalar(.18)
      const damp = material === 'wet' || material === 'mud'
      burst(damp ? spray : dust, Math.min(4, Math.ceil(speed * .12)), point, base, .8, 1.6, .5, damp ? .022 : .045, 0)
    },
    shatter(point, carVelocity) {
      base.copy(carVelocity).multiplyScalar(0.5)
      burst(glass, 10, point, base, 4, 3, 3.5, 0.035, 0)
    },
    /** Light debris when the car knocks over a roadside prop. */
    scatter(point, carVelocity) {
      base.copy(carVelocity).multiplyScalar(0.5)
      burst(debris, 6, point, base, 3, 3, 3, 0.05, 0)
    },
    update(dt, groundAt) {
      sparks.update(dt, groundAt); debris.update(dt, groundAt); glass.update(dt, groundAt); dust.update(dt, groundAt); spray.update(dt, groundAt)
    },
    dispose() {
      for (const p of [sparks, debris, glass, dust, spray]) p.dispose()
      for (const x of [spark, chunk, shard, fleck, dustMaterial, sprayMaterial, sparkMaterial, debrisMaterial, glassMaterial]) x.dispose()
    }
  }
}
