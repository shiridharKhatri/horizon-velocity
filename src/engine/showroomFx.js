import * as T from 'three/webgpu'

// Garage effects. A new car rises and turns into place with a light band sweeping up its
// body and a ring rolling out across the ground; a paint change blends the colour over
// with a glow from the paint and a ring in the new colour. Purely visual: the car's
// physics pose is untouched, offsets are applied to the rendered model after it is posed.

const easeOutBack = t => { const c = 1.4; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2 }
const easeOut = t => 1 - (1 - t) ** 3

export function createShowroomFx(scene) {
  const ringMaterial = new T.MeshBasicMaterial({ color: 0xffc959, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide })
  const ring = new T.Mesh(new T.RingGeometry(0.92, 1, 96).rotateX(-Math.PI / 2), ringMaterial)
  // Soft pool of light: a radial falloff, brightest just outside the car's footprint.
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128
  const g = canvas.getContext('2d'), grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  grad.addColorStop(0, 'rgba(255,255,255,0.35)'); grad.addColorStop(0.55, 'rgba(255,255,255,0.5)'); grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128)
  const glowMap = new T.CanvasTexture(canvas)
  const glowMaterial = new T.MeshBasicMaterial({ color: 0xffc959, map: glowMap, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide })
  const glow = new T.Mesh(new T.CircleGeometry(1, 64).rotateX(-Math.PI / 2), glowMaterial)
  const bandMaterial = new T.MeshBasicMaterial({ color: 0xbfe8ff, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide })
  const band = new T.Mesh(new T.CylinderGeometry(1, 1, 1, 64, 1, true), bandMaterial)
  for (const m of [ring, glow, band]) { m.visible = false; m.renderOrder = 5; m.frustumCulled = false; scene.add(m) }
  for (const m of [ringMaterial, glowMaterial]) { m.polygonOffset = true; m.polygonOffsetFactor = -4; m.polygonOffsetUnits = -4 }
  const up = new T.Vector3(0, 1, 0), normal = new T.Vector3(), tilt = new T.Quaternion()

  let arrival = null, wave = null, paintTween = null
  const from = new T.Color(), to = new T.Color(), now = new T.Color()

  return {
    /** A different car has just been put in the scene. */
    carArrived() {
      arrival = { t: 0, duration: 1.05 }
      wave = { t: 0, duration: 1.2, color: 0xffc959 }
    },
    /** Blend the paint to `color` (any THREE.Color input). `current` is what is shown now. */
    paint(current, color) {
      from.set(current); to.set(color)
      if (from.equals(to)) return
      const restart = !paintTween || paintTween.t > 0.25
      paintTween = { t: 0, duration: 0.75 }
      if (restart) wave = { t: 0, duration: 0.9, color: to.getHex() }
    },
    /** The colour the paint should show this frame, or null when no blend is running. */
    paintColour() { return paintTween ? now : null },
    /** Advance and apply to the posed model. `root` is the car's root, `paint` its paint material. */
    update(dt, root, paint, groundAt) {
      const p = root.position
      if (arrival) {
        arrival.t += dt
        const k = Math.min(1, arrival.t / arrival.duration), e = easeOutBack(k)
        root.position.y += (1 - easeOut(k)) * -0.55
        root.rotateY((1 - e) * 0.9)
        root.scale.setScalar(0.86 + 0.14 * e)
        band.visible = true
        band.position.set(p.x, p.y - 0.35 + easeOut(Math.min(1, k * 1.25)) * 1.8, p.z)
        band.scale.set(2.9, 0.05, 2.9)
        bandMaterial.opacity = 0.55 * Math.sin(Math.PI * Math.min(1, k * 1.25))
        if (k >= 1) { arrival = null; root.scale.setScalar(1); band.visible = false }
      }
      if (wave) {
        wave.t += dt
        const k = Math.min(1, wave.t / wave.duration)
        ringMaterial.color.setHex(wave.color); glowMaterial.color.setHex(wave.color)
        ring.visible = glow.visible = true
        // Lie on the ground's own slope (a level disc on a cambered road sank into it).
        let ground = p.y - 0.42
        if (groundAt) {
          const s = 2.5, h = groundAt(p.x, p.z), hx = groundAt(p.x + s, p.z) - groundAt(p.x - s, p.z), hz = groundAt(p.x, p.z + s) - groundAt(p.x, p.z - s)
          ground = h + 0.06
          tilt.setFromUnitVectors(up, normal.set(-hx / (2 * s), 1, -hz / (2 * s)).normalize())
        } else tilt.identity()
        ring.quaternion.copy(tilt); glow.quaternion.copy(tilt)
        ring.position.set(p.x, ground + 0.01, p.z); glow.position.set(p.x, ground, p.z)
        ring.scale.setScalar(1.2 + easeOut(k) * 3.6)
        glow.scale.setScalar(2.4 + easeOut(k) * 1.6)
        ringMaterial.opacity = 0.75 * (1 - k) ** 1.5
        glowMaterial.opacity = 0.35 * Math.sin(Math.PI * k)
        if (k >= 1) { wave = null; ring.visible = glow.visible = false }
      }
      if (paintTween) {
        paintTween.t += dt
        const k = Math.min(1, paintTween.t / paintTween.duration)
        now.copy(from).lerp(to, easeOut(k))
        if (paint) {
          paint.emissive?.copy(to).multiplyScalar(0.45 * Math.sin(Math.PI * k))
        }
        if (k >= 1) { paintTween = null; paint?.emissive?.setRGB(0, 0, 0) }
      }
    },
    dispose() {
      for (const m of [ring, glow, band]) { scene.remove(m); m.geometry.dispose(); m.material.dispose() }
      glowMap.dispose()
    }
  }
}
