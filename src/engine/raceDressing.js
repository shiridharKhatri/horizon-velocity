import * as T from 'three/webgpu'
import { gridSlot } from '../gameplay/raceTrack.js'

// Start/finish dressing for a race circuit: a gantry spanning the road at the start line
// (posts at the road edges, a banner with a checker band), a painted chequered line across
// the road and grid-box markings behind it. Shown only during races.

function bannerTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 128
  const g = c.getContext('2d')
  g.fillStyle = '#121619'; g.fillRect(0, 0, 1024, 128)
  for (let i = 0; i < 64; i++) for (let j = 0; j < 2; j++) {
    g.fillStyle = (i + j) % 2 ? '#f2f1ec' : '#101315'
    g.fillRect(i * 16, j * 16, 16, 16); g.fillRect(i * 16, 96 + j * 16, 16, 16)
  }
  g.fillStyle = '#f0b648'
  g.font = 'italic 800 46px "Barlow Condensed", "Arial Narrow", sans-serif'
  g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText('HORIZON VELOCITY', 512, 64)
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8
  return t
}
function checkerTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 32
  const g = c.getContext('2d')
  for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#e9e8e2' : '#15181a'; g.fillRect(i * 16, j * 16, 16, 16) }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.wrapS = T.RepeatWrapping
  return t
}

export function createRaceDressing(scene, track, startGate, heightAt, edgeAt) {
  const root = new T.Group()
  root.name = 'Race start/finish'
  root.visible = false
  scene.add(root)
  const { x, z } = startGate
  const tl = Math.hypot(startGate.tx, startGate.tz) || 1
  const tx = startGate.tx / tl, tz = startGate.tz / tl
  // A box's long (local x) axis turned by `yaw` points along (tz, -tx): across the road,
  // from one post to the other.
  const yaw = Math.atan2(tx, tz)
  const ground = (px, pz, fallback) => Math.max(heightAt?.(px, pz) ?? -Infinity, fallback)
  const half = Math.max(4, Math.min(9, edgeAt ? edgeAt(startGate) : 6.5)) + 0.6
  const y = ground(x, z, startGate.y)
  const resources = []
  const keep = (r) => { resources.push(r); return r }
  // Gantry: two posts and a banner beam across the road.
  const steel = keep(new T.MeshStandardMaterial({ color: 0x2b3236, roughness: 0.5, metalness: 0.7 }))
  const postGeometry = keep(new T.BoxGeometry(0.32, 6.2, 0.32))
  // Both posts reach the same height (the beam is level), whatever the ground does.
  const feet = [-1, 1].map((side) => { const px = x + tz * side * half, pz = z - tx * side * half; return [px, ground(px, pz, y), pz] })
  const postTop = Math.max(...feet.map((f) => f[1])) + 6.2
  for (const [px, py, pz] of feet) {
    const post = new T.Mesh(postGeometry, steel)
    post.scale.y = (postTop - py) / 6.2
    post.position.set(px, (postTop + py) / 2, pz)
    post.castShadow = true
    root.add(post)
  }
  const banner = new T.Mesh(keep(new T.BoxGeometry(half * 2 + 0.6, 1.25, 0.25)), [
    steel, steel, steel, steel,
    keep(new T.MeshStandardMaterial({ map: keep(bannerTexture()), roughness: 0.6, emissive: 0xffffff, emissiveIntensity: 0.08 })),
    keep(new T.MeshStandardMaterial({ map: resources.at(-2), roughness: 0.6, emissive: 0xffffff, emissiveIntensity: 0.08 })),
  ])
  // Banner beam at the top of the posts, spanning between them.
  banner.position.set(x, postTop - 0.62, z)
  banner.rotation.y = yaw
  banner.castShadow = true
  root.add(banner)
  // Chequered start line painted across the road.
  const checker = keep(checkerTexture())
  checker.repeat.set(half / 2, 1)
  const line = new T.Mesh(keep(new T.PlaneGeometry(half * 2, 1.2).rotateX(-Math.PI / 2)),
    keep(new T.MeshStandardMaterial({ map: checker, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })))
  line.position.set(x, y + 0.04, z)
  line.rotation.y = yaw
  line.receiveShadow = true
  root.add(line)
  // Grid boxes: an open white "U" in front of each grid slot.
  const paint = keep(new T.MeshStandardMaterial({ color: 0xe9e8e2, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))
  const bar = keep(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2))
  for (let i = 0; i < 5; i++) {
    const s = gridSlot(track, i)
    const g = new T.Group()
    g.position.set(s.x, ground(s.x, s.z, s.y) + 0.035, s.z)
    g.rotation.y = s.yaw
    for (const [w, d, ox, oz] of [[2.2, 0.16, 0, 2.6], [0.16, 1.4, -1.1, 1.9], [0.16, 1.4, 1.1, 1.9]]) {
      const m = new T.Mesh(bar, paint)
      m.scale.set(w, 1, d)
      m.position.set(ox, 0, oz)
      g.add(m)
    }
    root.add(g)
  }
  return {
    show(on) { root.visible = on },
    dispose() { root.removeFromParent(); for (const r of resources) r.dispose() },
  }
}
