import * as T from 'three/webgpu'
import { padSpots, pickupSpots } from '../gameplay/powerups.js'

// Visuals for arcade power-ups on a race circuit: pickup boxes (amber-edged glass with a
// glowing core, slowly turning), boost pads (scrolling chevrons on the road) and the shield
// bubble shown on any car with an active shield. Lightweight: a few meshes, no shadows.

function chevronTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256
  const g = c.getContext('2d')
  g.fillStyle = 'rgba(0,0,0,0)'; g.fillRect(0, 0, 128, 256)
  g.strokeStyle = 'rgba(120,220,255,1)'; g.lineWidth = 18; g.lineJoin = 'round'
  for (let i = 0; i < 2; i++) {
    const y = 40 + i * 128
    g.beginPath(); g.moveTo(18, y + 70); g.lineTo(64, y + 20); g.lineTo(110, y + 70); g.stroke()
  }
  const t = new T.CanvasTexture(c)
  t.wrapS = T.ClampToEdgeWrapping; t.wrapT = T.RepeatWrapping; t.repeat.set(1, 2)
  return t
}

export function createPowerupVisuals(scene, track, heightAt, lanes) {
  const root = new T.Group()
  root.name = 'Race power-ups'
  root.visible = false
  scene.add(root)
  const spots = pickupSpots(track, lanes), pads = padSpots(track)
  // Pickup boxes
  const shell = new T.BoxGeometry(1.15, 1.15, 1.15)
  const edges = new T.EdgesGeometry(shell)
  const core = new T.OctahedronGeometry(0.34)
  const glass = new T.MeshStandardMaterial({ color: 0xffe2a6, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.32, depthWrite: false })
  const rim = new T.LineBasicMaterial({ color: 0xffc04a })
  const glow = new T.MeshBasicMaterial({ color: 0xffc04a })
  const boxes = spots.map((spot) => {
    const g = new T.Group()
    g.add(new T.Mesh(shell, glass), new T.LineSegments(edges, rim), new T.Mesh(core, glow))
    // The road ribbon follows the route's own height; terrain can dip below it.
    const ground = Math.max(heightAt?.(spot.x, spot.z) ?? -Infinity, spot.y)
    g.position.set(spot.x, ground + 1.05, spot.z)
    g.userData.base = ground + 1.05
    root.add(g)
    return g
  })
  // Boost pads
  const chevrons = chevronTexture()
  // Bright enough to bloom: the chevrons read from a distance down the road.
  const padMaterial = new T.MeshBasicMaterial({ map: chevrons, transparent: true, depthWrite: false, blending: T.AdditiveBlending, color: new T.Color(0x9fe6ff).multiplyScalar(3) })
  const padBase = new T.MeshBasicMaterial({ color: 0x0c3b4a, transparent: true, opacity: 0.55, depthWrite: false })
  const padGeometry = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  for (const pad of pads) {
    const ground = Math.max(heightAt?.(pad.x, pad.z) ?? -Infinity, pad.y)
    for (const [material, lift, order] of [[padBase, 0.07, 2], [padMaterial, 0.09, 3]]) {
      const m = new T.Mesh(padGeometry, material)
      m.scale.set(pad.half * 2, 1, pad.length)
      m.position.set(pad.x, ground + lift, pad.z)
      m.rotation.y = pad.yaw
      m.renderOrder = order // chevrons always over the dark base
      root.add(m)
    }
  }
  let taken = new Map()
  return {
    spots, pads,
    show(on) { root.visible = on },
    /** Server availability (array of booleans); `local` hides a box the moment we touch it. */
    setAvailable(available, now) {
      boxes.forEach((b, i) => { b.visible = (available?.[i] ?? true) && !(taken.has(i) && now - taken.get(i) < 1500) })
    },
    take(i, now) { taken.set(i, now); boxes[i].visible = false },
    update(time) {
      if (!root.visible) return
      chevrons.offset.y = -time * 1.6
      boxes.forEach((b, i) => {
        b.rotation.y = time * 1.2 + i
        b.rotation.x = Math.sin(time * 0.7 + i) * 0.2
        b.position.y = b.userData.base + Math.sin(time * 2 + i) * 0.12
      })
    },
    dispose() {
      root.removeFromParent()
      for (const r of [shell, edges, core, glass, rim, glow, chevrons, padMaterial, padBase, padGeometry]) r.dispose()
    },
  }
}

/** A soft shield bubble sized to a car (add as a child of the car's root). */
export function makeShieldBubble(size) {
  const g = new T.SphereGeometry(1, 32, 16)
  const m = new T.MeshStandardMaterial({ color: 0x7fd6ff, emissive: 0x2a9fd6, emissiveIntensity: 0.6, transparent: true, opacity: 0.16, roughness: 0.1, depthWrite: false, side: T.DoubleSide })
  const bubble = new T.Mesh(g, m)
  bubble.scale.set((size?.width ?? 1) * 1.35, (size?.height ?? 0.7) * 1.6, (size?.length ?? 2.3) * 1.2)
  bubble.position.y = 0.1
  bubble.name = 'Shield'
  bubble.visible = false
  bubble.userData.dispose = () => { g.dispose(); m.dispose() }
  return bubble
}
