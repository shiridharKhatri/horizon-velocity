import * as T from 'three/webgpu'
import { uv, step, fract, max, mix, float, vec3, attribute, texture as sample, positionWorld } from 'three/tsl'

// Detailed street kit for the Lakeside section (see docs/GEODATA.md). Built per chunk from
// the pipeline's section data: real footprints, street-facing wall, setback and OSM names.
// Proportions follow reference photos of Lakeside Road: shops on a raised plinth with a full-
// width signboard band, roller shutters, balconies with railings, black rooftop water tanks.

const SIGN_COLOURS = { tourism: ['#9c1f1f', '#fff4e0'], amenity: ['#1f5a32', '#fff8e6'], shop: ['#f3efe6', '#b3121c'],
  office: ['#163f7a', '#ffffff'], craft: ['#e2b23a', '#2a1c08'], place: ['#efe7d2', '#2b2b2b'] }
const AGENCY = ['#133f86', '#ffffff'], CAFE = ['#4b2e1e', '#ffe9c8']
const AWNINGS = [[0.16, 0.42, 0.24], [0.62, 0.1, 0.1], [0.12, 0.3, 0.55], [0.55, 0.55, 0.52], [0.7, 0.45, 0.12]]
const BOAT_PAINT = [[0.13, 0.4, 0.66], [0.15, 0.48, 0.62], [0.72, 0.16, 0.12], [0.16, 0.36, 0.58]]

// Mesh accumulator with flat-shaded boxes and arbitrary quads.
function accumulator() {
  const a = { pos: [], nor: [], uv: [], col: [], index: [] }
  const m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(0, 0, 0, 'YXZ'), v = new T.Vector3(), n = new T.Vector3()
  const normal = new T.Matrix3()
  a.box = (cx, cy, cz, sx, sy, sz, yaw = 0, pitch = 0, colour = [1, 1, 1], uvRect = null) => {
    e.set(pitch, yaw, 0); q.setFromEuler(e); m.compose(v.set(cx, cy, cz), q, new T.Vector3(sx, sy, sz)); normal.getNormalMatrix(m)
    const faces = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]
    for (const [fx, fy, fz] of faces) {
      // two axes spanning the face
      const ux = fy !== 0 ? [1, 0, 0] : fx !== 0 ? [0, 0, -fx] : [fz, 0, 0]
      const uy = fy !== 0 ? [0, 0, -fy] : [0, 1, 0]
      const base = a.pos.length / 3
      for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        v.set(fx * 0.5 + (ux[0] * s + uy[0] * t) * 0.5, fy * 0.5 + (ux[1] * s + uy[1] * t) * 0.5, fz * 0.5 + (ux[2] * s + uy[2] * t) * 0.5).applyMatrix4(m)
        a.pos.push(v.x, v.y, v.z)
        n.set(fx, fy, fz).applyMatrix3(normal).normalize(); a.nor.push(n.x, n.y, n.z)
        const front = fz === 1 && uvRect
        a.uv.push(front ? uvRect[0] + (s * 0.5 + 0.5) * uvRect[2] : (s * 0.5 + 0.5) * Math.max(sx, sz) / 2, front ? uvRect[1] + (t * 0.5 + 0.5) * uvRect[3] : (t * 0.5 + 0.5) * sy / 2)
        a.col.push(...colour)
      }
      a.index.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }
  }
  a.mesh = (material) => {
    if (!a.index.length) return null
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(a.pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(a.nor, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(a.uv, 2)); g.setAttribute('color', new T.Float32BufferAttribute(a.col, 3))
    g.setIndex(a.index); g.computeBoundingSphere()
    const mesh = new T.Mesh(g, material); mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
  return a
}

/** Signboard atlas for one chunk: 2 columns × N rows of 1024 × 128 px cells. */
function signAtlas(signs) {
  const cols = 2, rows = Math.max(1, Math.ceil(signs.length / cols)), cw = 1024, ch = 128
  const canvas = document.createElement('canvas'); canvas.width = cw * cols; canvas.height = ch * rows
  const g = canvas.getContext('2d'), rects = []
  signs.forEach((s, i) => {
    const x = (i % cols) * cw, y = Math.floor(i / cols) * ch
    const kind = s.kind.split('=')[0], sub = s.kind.split('=')[1]
    const [bg, fg] = sub === 'travel_agency' ? AGENCY : sub === 'cafe' ? CAFE : SIGN_COLOURS[kind] || SIGN_COLOURS.place
    g.fillStyle = bg; g.fillRect(x, y, cw, ch)
    g.strokeStyle = fg; g.globalAlpha = 0.5; g.lineWidth = 4; g.strokeRect(x + 6, y + 6, cw - 12, ch - 12); g.globalAlpha = 1
    g.fillStyle = fg; g.textBaseline = 'middle'
    const english = (s.en || '').toUpperCase(), nepali = s.ne || ''
    let size = 64
    g.font = `800 ${size}px "Helvetica Neue", Arial, sans-serif`
    const room = nepali ? cw * 0.6 : cw - 60
    while (english && g.measureText(english).width > room && size > 26) { size -= 2; g.font = `800 ${size}px "Helvetica Neue", Arial, sans-serif` }
    if (english) g.fillText(english, x + 30, y + ch / 2 + 2)
    if (nepali) {
      let ns = english ? 46 : 62
      g.font = `700 ${ns}px "Kohinoor Devanagari", "Devanagari Sangam MN", "Noto Sans Devanagari", sans-serif`
      const nroom = english ? cw * 0.34 : cw - 60
      while (g.measureText(nepali).width > nroom && ns > 22) { ns -= 2; g.font = `700 ${ns}px "Kohinoor Devanagari", "Devanagari Sangam MN", "Noto Sans Devanagari", sans-serif` }
      g.textAlign = english ? 'right' : 'left'
      g.fillText(nepali, english ? x + cw - 30 : x + 30, y + ch / 2 + 4)
      g.textAlign = 'left'
    }
    rects.push([(i % cols) / cols, 1 - (Math.floor(i / cols) + 1) / rows, 1 / cols, 1 / rows])
  })
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace; texture.anisotropy = 8
  return { texture, rects }
}

/** Rowing-boat hull: lofted U sections, 5.6 m long, painted hull with a red sheer strake. */
function boatGeometry() {
  const L = 5.6, B = 1.25, D = 0.55, sections = 13, around = 9, pos = [], col = [], index = []
  for (let i = 0; i < sections; i++) {
    const t = i / (sections - 1), z = (t - 0.5) * L
    const w = B / 2 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t - 0.5) * 2, 2.6)), 0.55) + 0.02
    const rise = 0.18 * Math.pow(Math.abs(t - 0.5) * 2, 3) // sheer: ends higher
    for (let k = 0; k < around; k++) {
      const a = Math.PI * k / (around - 1), x = -Math.cos(a) * w, y = -Math.sin(a) * D + rise
      pos.push(x, y + D, z)
      const top = k === 0 || k === around - 1 || -Math.sin(a) > -0.25
      col.push(top ? 0.75 : 1, top ? 0.15 : 1, top ? 0.12 : 1) // white = take instance paint; red strake near the sheer
    }
  }
  for (let i = 0; i < sections - 1; i++) for (let k = 0; k < around - 1; k++) {
    const a = i * around + k, b = a + around
    index.push(a, b, a + 1, a + 1, b, b + 1)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3))
  g.setIndex(index); g.computeVertexNormals(); g.computeBoundingSphere()
  return g
}

export function createLakesideKit(load) {
  const tex = (name, colour = false) => { const t = load(`textures/facade/${name}.jpg`, colour); return t }
  const pavers = tex('square_concrete_pavers_diff', true), concrete = tex('concrete_wall_006_diff', true), iron = tex('corrugated_iron_02_diff', true)
  const kerb = new T.MeshStandardNodeMaterial({ roughness: 0.85 })
  // Black-and-white painted kerb stones, 1 m each (u = metres along the kerb).
  kerb.colorNode = mix(vec3(0.06, 0.06, 0.06), vec3(0.86, 0.86, 0.83), step(0.5, fract(uv().x)))
  const railing = new T.MeshStandardNodeMaterial({ color: 0x2c2f31, metalness: 0.55, roughness: 0.45, side: T.DoubleSide, alphaTest: 0.5 })
  railing.opacityNode = max(step(fract(uv().x.mul(6)), 0.16), max(step(0.9, uv().y.mul(1)), step(uv().y, 0.06)))
  const vertexTinted = (map, roughness) => { const m = new T.MeshStandardNodeMaterial({ map, roughness, vertexColors: true }); return m }
  const materials = {
    pavers: new T.MeshStandardNodeMaterial({ map: pavers, roughness: 0.9 }),
    kerb,
    concrete: vertexTinted(concrete, 0.92),
    awning: vertexTinted(iron, 0.6),
    railing,
    tank: new T.MeshStandardNodeMaterial({ color: 0x141414, roughness: 0.55 }),
    boat: new T.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.65, side: T.DoubleSide })
  }
  materials.awning.metalness = 0.3
  pavers.repeat.set(1, 1)
  const hull = boatGeometry()
  const tankGeometry = new T.CylinderGeometry(0.55, 0.55, 1.25, 14).translate(0, 0.625, 0)

  function buildChunk(c, groundAt) {
    const out = [], solid = accumulator(), detail = accumulator(), awnings = accumulator(), rails = accumulator()
    const signs = (c.buildings || []).filter(b => b.detail && b.sign)
    const atlas = signs.length ? signAtlas(signs.map(b => b.sign)) : null
    const signBoxes = accumulator()
    const tanks = []
    const rnd = (b, k) => { const x = Math.sin((b.tone + 1) * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x) }
    for (const b of c.buildings || []) {
      if (!b.detail) continue
      const r = b.ring, n = r.length / 2 - 1
      let cx = 0, cz = 0
      for (let i = 0; i < n; i++) { cx += r[2 * i]; cz += r[2 * i + 1] }
      cx /= n; cz /= n
      const f = b.front, ax = r[2 * f], az = r[2 * f + 1], bx = r[2 * f + 2], bz = r[2 * f + 3]
      const len = Math.hypot(bx - ax, bz - az)
      if (len < 2.5) continue
      const mx = (ax + bx) / 2, mz = (az + bz) / 2
      let nx = (bz - az) / len, nz = -(bx - ax) / len
      if (nx * (mx - cx) + nz * (mz - cz) < 0) { nx = -nx; nz = -nz }
      const yaw = Math.atan2(nx, nz), ground = groundAt(mx + nx * 0.6, mz + nz * 0.6)
      // Raised plinth with a step, where the setback leaves room.
      const depth = Math.min(1.3, b.setback - 0.3)
      if (depth > 0.6) {
        solid.box(mx + nx * depth / 2, ground + 0.2, mz + nz * depth / 2, len, 0.85, depth, yaw, 0, [0.82, 0.8, 0.76])
        solid.box(mx + nx * (depth + 0.18), ground + 0.0, mz + nz * (depth + 0.18), len * 0.6, 0.45, 0.36, yaw, 0, [0.82, 0.8, 0.76])
      }
      const storey = ground + 0.45
      // Signboard band with the real name, or nothing.
      const signIndex = signs.indexOf(b)
      if (signIndex >= 0) {
        const w = Math.min(len - 0.3, 11)
        signBoxes.box(mx + nx * 0.09, storey + 3.15, mz + nz * 0.09, w, 0.95, 0.16, yaw, 0, [1, 1, 1], atlas.rects[signIndex])
      }
      if (rnd(b, 1) < 0.6) {
        const colour = AWNINGS[Math.floor(rnd(b, 2) * AWNINGS.length)]
        awnings.box(mx + nx * 0.62, storey + 2.55, mz + nz * 0.62, len * 0.92, 0.04, 1.25, yaw, -0.3, colour)
      }
      // Balconies with railings on the upper floors.
      const floors = Math.max(1, Math.round((b.top - b.bottom - 4) / 3.05))
      if (rnd(b, 3) < 0.7) for (let k = 1; k <= floors; k++) {
        const y = storey + 3.6 + (k - 1) * 3.05, w = len * (0.55 + rnd(b, 4) * 0.3)
        if (y > b.top - 1) break
        detail.box(mx + nx * 0.5, y, mz + nz * 0.5, w, 0.14, 1.0, yaw, 0, [0.85, 0.84, 0.8])
        rails.box(mx + nx * 0.98, y + 0.55, mz + nz * 0.98, w, 0.95, 0.03, yaw, 0)
      }
      // Rooftop: water tanks on a stand, a stair room and rebar stubs for the next storey.
      const roofY = b.top
      for (let k = 0; k < 1 + Math.floor(rnd(b, 5) * 2); k++) {
        const ox = cx + (rnd(b, 6 + k) - 0.5) * 2.5, oz = cz + (rnd(b, 8 + k) - 0.5) * 2.5
        detail.box(ox, roofY + 0.35, oz, 1.3, 0.7, 1.3, 0, 0, [0.6, 0.6, 0.6])
        tanks.push([ox, roofY + 0.7, oz])
      }
      if (rnd(b, 10) < 0.5) detail.box(cx - nx * 1.5, roofY + 1.25, cz - nz * 1.5, 2.6, 2.5, 2.6, yaw, 0, [0.8, 0.78, 0.74])
      if (rnd(b, 11) < 0.45) for (let i = 0; i < n; i++) detail.box(r[2 * i] - (r[2 * i] - cx) * 0.06, roofY + 0.5, r[2 * i + 1] - (r[2 * i + 1] - cz) * 0.06, 0.03, 1.0, 0.03, 0, 0, [0.35, 0.22, 0.15])
    }
    // Sidewalks: paver top raised 15 cm with a striped kerb face toward the road.
    const top = { pos: [], uv: [], index: [] }, face = { pos: [], uv: [], index: [] }
    for (const w of c.sidewalks || []) {
      const n = w.pts.length / 2
      let along = 0
      for (let k = 0; k < n; k++) {
        const a = Math.max(0, k - 1), d = Math.min(n - 1, k + 1)
        const dx = w.pts[2 * d] - w.pts[2 * a], dz = w.pts[2 * d + 1] - w.pts[2 * a + 1], l = Math.hypot(dx, dz) || 1
        const nx = w.side * dz / l, nz = -w.side * dx / l
        if (k) along += Math.hypot(w.pts[2 * k] - w.pts[2 * k - 2], w.pts[2 * k + 1] - w.pts[2 * k - 1])
        const ix = w.pts[2 * k] + nx * w.roadWidth / 2, iz = w.pts[2 * k + 1] + nz * w.roadWidth / 2
        const ox = ix + nx * w.widths[k], oz = iz + nz * w.widths[k]
        const road = groundAt(ix, iz), h = road + 0.15
        top.pos.push(ix, h, iz, ox, Math.max(h, groundAt(ox, oz) + 0.02), oz); top.uv.push(along / 1.5, 0, along / 1.5, w.widths[k] / 1.5)
        face.pos.push(ix, road - 0.05, iz, ix, h, iz); face.uv.push(along, 0, along, 0.2)
        if (k) for (const s of [top, face]) { const v = 2 * k; s.index.push(...(w.side > 0 ? [v - 2, v - 1, v, v - 1, v + 1, v] : [v - 2, v, v - 1, v - 1, v, v + 1])) }
      }
      for (const s of [top, face]) s.base = s.pos.length / 3
    }
    const strip = (s, material) => {
      if (!s.index.length) return null
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(s.pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(s.uv, 2))
      g.setIndex(s.index); g.computeVertexNormals()
      const m = new T.Mesh(g, material); m.receiveShadow = true; m.material.side = T.DoubleSide
      return m
    }
    const add = (m, solidSurface) => { if (!m) return; if (solidSurface) m.userData.solidSurface = solidSurface; out.push(m) }
    add(solid.mesh(materials.concrete), 'concrete')
    add(strip(top, materials.pavers), 'concrete')
    add(strip(face, materials.kerb), 'concrete')
    add(detail.mesh(materials.concrete))
    add(awnings.mesh(materials.awning))
    add(rails.mesh(materials.railing))
    if (atlas) {
      const signMaterial = new T.MeshStandardNodeMaterial({ map: atlas.texture, roughness: 0.55, emissiveMap: atlas.texture, emissive: 0x222222 })
      const m = signBoxes.mesh(signMaterial)
      m.userData.ownsMaterial = true
      add(m)
    }
    if (tanks.length) {
      const m = new T.InstancedMesh(tankGeometry, materials.tank, tanks.length), d = new T.Object3D()
      tanks.forEach(([x, y, z], i) => { d.position.set(x, y, z); d.updateMatrix(); m.setMatrixAt(i, d.matrix) })
      m.castShadow = true; m.computeBoundingSphere(); out.push(m)
    }
    const boats = c.boats || []
    if (boats.length) {
      const m = new T.InstancedMesh(hull, materials.boat, boats.length), d = new T.Object3D(), colour = new T.Color()
      boats.forEach((b, i) => {
        d.position.set(b.x, b.y - (b.afloat ? 0.32 : 0), b.z); d.rotation.set(0, b.yaw, b.afloat ? 0 : 0.04); d.updateMatrix(); m.setMatrixAt(i, d.matrix)
        m.setColorAt(i, colour.setRGB(...BOAT_PAINT[b.tone % BOAT_PAINT.length]))
      })
      m.castShadow = m.receiveShadow = true; m.computeBoundingSphere(); out.push(m)
    }
    return out
  }
  return {
    buildChunk,
    // Colliders for objects a car can reach: boats pulled up on the shore.
    boatColliders(c, RAPIER) {
      return (c.boats || []).filter(b => !b.afloat).map(b => RAPIER.ColliderDesc.cuboid(0.62, 0.35, 2.75)
        .setTranslation(b.x, b.y + 0.35, b.z).setRotation({ x: 0, y: Math.sin(b.yaw / 2), z: 0, w: Math.cos(b.yaw / 2) }))
    },
    dispose() { for (const m of Object.values(materials)) m.dispose(); hull.dispose(); tankGeometry.dispose() }
  }
}
