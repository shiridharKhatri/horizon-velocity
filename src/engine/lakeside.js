import * as T from 'three/webgpu'
import { barkMaterial } from './nature.js'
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
  // Three bench thwarts across the hull, and a pair of oars laid along the bottom.
  const box = (x, y, z, hx, hy, hz, c) => {
    const base = pos.length / 3
    for (let v = 0; v < 8; v++) { pos.push(x + (v & 1 ? hx : -hx), y + (v & 2 ? hy : -hy), z + (v & 4 ? hz : -hz)); col.push(...c) }
    for (const [a, b, c2, d] of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]) index.push(base + a, base + b, base + c2, base + a, base + c2, base + d)
  }
  for (const z of [-1.5, 0.1, 1.5]) {
    const t = z / L + 0.5, w = B / 2 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t - 0.5) * 2, 2.6)), 0.55)
    box(0, D * 0.72, z, w * 0.93, 0.025, 0.13, [0.9, 0.9, 0.9])
  }
  for (const x of [-0.18, 0.18]) box(x, 0.12, 0, 0.03, 0.02, 1.6, [0.42, 0.3, 0.2])
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3))
  g.setIndex(index); g.computeVertexNormals(); g.computeBoundingSphere()
  return g
}

/** Hanging willow strands: slender sage-olive leaves on wispy drooping shoots. */
function willowTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 512
  const g = c.getContext('2d'), R = Math.random
  for (let s = 0; s < 52; s++) {
    let x = 8 + R() * 240, y = R() * 48
    const sway = (R() - 0.5) * 0.28, end = 240 + R() * 265, shade0 = 62 + R() * 52, warm = R()
    g.strokeStyle = 'rgba(54,44,28,0.72)'; g.lineWidth = 0.85
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + sway * end * 0.35, end); g.stroke()
    while (y < end) {
      const shade = shade0 + R() * 44
      const r = shade * (0.58 + warm * 0.12) | 0, gr = shade * 0.88 | 0, b = shade * 0.38 | 0
      g.fillStyle = `rgb(${r},${gr},${b})`
      for (const side of [-1, 1]) {
        g.save(); g.translate(x + side * 1.4, y); g.rotate(side * (0.2 + R() * 0.3))
        g.beginPath(); g.ellipse(0, 4.5, 0.9 + R() * 0.45, 5.2 + R() * 3, 0, 0, Math.PI * 2); g.fill(); g.restore()
      }
      y += 4.2 + R() * 3.2; x += sway * 1.4
    }
  }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8
  return t
}

/** Leaning willow trunk splitting into 5 overarching main boughs (unit height). */
function willowTrunkGeometry() {
  const pos = [], nor = [], index = []
  const seg = (ax, ay, az, ra, bx, by, bz, rb, sides = 6) => {
    const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz) || 1
    const tx = dx / len, ty = dy / len, tz = dz / len
    const rx = Math.abs(tx) < 0.9 ? 1 : 0, rz = Math.abs(tx) < 0.9 ? 0 : 1
    let ux = ty * rz, uy = tz * rx - tx * rz, uz = -ty * rx
    const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul
    const vx = ty * uz - tz * uy, vy = tz * ux - tx * uz, vz = tx * uy - ty * ux
    const base = pos.length / 3
    for (let ring = 0; ring < 2; ring++) {
      const cx = ring ? bx : ax, cy = ring ? by : ay, cz = ring ? bz : az, r = ring ? rb : ra
      for (let i = 0; i <= sides; i++) {
        const a = i / sides * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a)
        const nx = ux * ca + vx * sa, ny = uy * ca + vy * sa, nz = uz * ca + vz * sa
        pos.push(cx + nx * r, cy + ny * r, cz + nz * r); nor.push(nx, ny, nz)
      }
    }
    const stride = sides + 1
    for (let i = 0; i < sides; i++) { const a0 = base + i, a1 = a0 + 1, b0 = a0 + stride, b1 = a1 + stride; index.push(a0, a1, b0, a1, b1, b0) }
  }
  seg(0, -0.02, 0, 0.058, 0.02, 0.18, 0.01, 0.042, 7)
  seg(0.02, 0.18, 0.01, 0.042, 0.03, 0.42, -0.01, 0.032, 7)
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * Math.PI * 2 + 0.4, reach = 0.24 + (i % 2) * 0.07
    const mx = 0.03 + Math.cos(a) * reach * 0.55, mz = -0.01 + Math.sin(a) * reach * 0.55
    seg(0.03, 0.4, -0.01, 0.02, mx, 0.64 + (i % 2) * 0.05, mz, 0.013, 5)
    seg(mx, 0.64 + (i % 2) * 0.05, mz, 0.013, 0.03 + Math.cos(a) * reach, 0.58 + (i % 3) * 0.05, -0.01 + Math.sin(a) * reach, 0.006, 5)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3))
  g.setIndex(index); g.computeBoundingSphere()
  return g
}

/** Willow crown: clumped arching boughs of ragged hanging curtains with vertex AO depth (unit height). */
function willowGeometry() {
  const pos = [], uvs = [], nor = [], col = [], index = []
  let s = 37; const R = () => ((s = Math.imul(1664525, s) + 1013904223 >>> 0) / 4294967296)
  const card = (corners, topShade = 0.85, botShade = 0.55) => {
    const base = pos.length / 3
    corners.forEach(([x, y, z], idx) => {
      pos.push(x, y, z)
      const len = Math.hypot(x, (y - 0.55) * 0.8 + 0.25, z) || 1
      nor.push(x / len, ((y - 0.55) * 0.8 + 0.25) / len, z / len)
      const sh = idx < 2 ? topShade : botShade
      col.push(sh, sh, sh)
    })
    uvs.push(0, 1, 1, 1, 1, 0, 0, 0)
    index.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  // Group hanging curtains around 6 irregular bough lobes so gaps reveal branches & water.
  for (let b = 0; b < 6; b++) {
    const ba = b / 6 * Math.PI * 2 + R() * 0.45, br = 0.16 + R() * 0.11, by = 0.72 + R() * 0.14
    const bx = Math.cos(ba) * br, bz = Math.sin(ba) * br
    for (let k = 0; k < 6; k++) {
      const a = ba + (R() - 0.5) * 1.4, r0 = 0.05 + R() * 0.12
      const ox = bx + Math.cos(a) * r0, oz = bz + Math.sin(a) * r0
      const top = by + (R() - 0.4) * 0.16, bottom = 0.12 + R() * 0.28
      const sagOut = 1.06 + R() * 0.16, w = 0.11 + R() * 0.06, ang = a + (R() - 0.5) * 1.1
      const tx = -Math.sin(ang) * w, tz = Math.cos(ang) * w
      const outer = Math.min(1, Math.hypot(ox, oz) / 0.36)
      card([[ox - tx, top, oz - tz], [ox + tx, top, oz + tz], [ox * sagOut + tx * 1.05, bottom, oz * sagOut + tz * 1.05], [ox * sagOut - tx * 1.05, bottom, oz * sagOut - tz * 1.05]], 0.5 + 0.48 * outer, 0.32 + 0.42 * outer)
    }
  }
  // Loose upper crown dome tufts.
  for (let k = 0; k < 10; k++) {
    const a = k / 10 * Math.PI * 2 + R() * 0.4, r0 = 0.02 + R() * 0.06, r1 = 0.24 + R() * 0.1, w = 0.12 + R() * 0.04
    const tx = -Math.sin(a) * w, tz = Math.cos(a) * w
    card([[Math.cos(a) * r0 - tx, 0.94 + R() * 0.06, Math.sin(a) * r0 - tz], [Math.cos(a) * r0 + tx, 0.94 + R() * 0.06, Math.sin(a) * r0 + tz], [Math.cos(a) * r1 + tx, 0.64 + R() * 0.08, Math.sin(a) * r1 + tz], [Math.cos(a) * r1 - tx, 0.64 + R() * 0.08, Math.sin(a) * r1 - tz]], 0.88, 0.6)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3))
  g.setIndex(index); g.computeBoundingSphere()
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
    boat: new T.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.65, side: T.DoubleSide }),
    willow: new T.MeshStandardNodeMaterial({ map: willowTexture(), alphaTest: 0.36, side: T.DoubleSide, vertexColors: true, roughness: 0.9 }),
    bark: barkMaterial([0.07, 0.055, 0.042])
  }
  materials.awning.metalness = 0.3
  pavers.repeat.set(1, 1)
  const hull = boatGeometry()
  const tankGeometry = new T.CylinderGeometry(0.55, 0.55, 1.25, 14).translate(0, 0.625, 0)
  const crown = willowGeometry(), stem = willowTrunkGeometry()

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
    // Lakeside promenade (pavers following the ground) and the Barahi ghat apron.
    const walk = { pos: [], uv: [], index: [] }
    for (const w of c.promenade || []) {
      const n = w.pts.length / 2
      let along = 0
      for (let k = 0; k < n; k++) {
        const a = Math.max(0, k - 1), d = Math.min(n - 1, k + 1)
        const dx = w.pts[2 * d] - w.pts[2 * a], dz = w.pts[2 * d + 1] - w.pts[2 * a + 1], l = Math.hypot(dx, dz) || 1
        const nx = dz / l * w.width / 2, nz = -dx / l * w.width / 2
        if (k) along += Math.hypot(w.pts[2 * k] - w.pts[2 * k - 2], w.pts[2 * k + 1] - w.pts[2 * k - 1])
        const base = walk.pos.length / 3
        for (const s of [-1, 1]) { const x = w.pts[2 * k] + nx * s, z = w.pts[2 * k + 1] + nz * s; walk.pos.push(x, groundAt(x, z) + 0.06, z); walk.uv.push(along / 1.5, (s + 1) * w.width / 3) }
        if (k) walk.index.push(base - 2, base, base - 1, base - 1, base, base + 1)
      }
    }
    add(strip(walk, materials.pavers), 'concrete')
    if (c.ghat) {
      const g = c.ghat, drop = Math.max(0.4, g.top - (g.water - 0.6))
      solid.box(g.x - Math.sin(g.yaw) * 2, (g.top + g.water - 0.6) / 2, g.z - Math.cos(g.yaw) * 2, g.width, drop, g.length, g.yaw, Math.atan2(drop, g.length) * 0.6, [0.74, 0.73, 0.7])
    }
    const willows = c.willows || []
    if (willows.length) {
      const n = willows.length / 4, top = new T.InstancedMesh(crown, materials.willow, n), trunks = new T.InstancedMesh(stem, materials.bark, n), d = new T.Object3D()
      for (let i = 0; i < n; i++) {
        const [x, y, z, h] = willows.slice(i * 4, i * 4 + 4)
        d.position.set(x, y, z); d.rotation.set(0.03 * Math.sin(i * 1.7), i * 2.4, 0.03 * Math.cos(i * 1.3)); d.scale.set(h * 0.9, h, h * 0.9); d.updateMatrix()
        top.setMatrixAt(i, d.matrix); trunks.setMatrixAt(i, d.matrix)
      }
      for (const m of [top, trunks]) { m.castShadow = true; m.receiveShadow = true; m.computeBoundingSphere(); m.frustumCulled = false; m.userData.reflect = true; out.push(m) }
    }
    add(solid.mesh(materials.concrete), 'concrete')
    const boats = c.boats || []
    if (boats.length) {
      const m = new T.InstancedMesh(hull, materials.boat, boats.length), d = new T.Object3D(), colour = new T.Color()
      boats.forEach((b, i) => {
        d.position.set(b.x, b.afloat ? b.y - 0.43 : b.y, b.z); d.rotation.set(0, b.yaw, 0); d.updateMatrix(); m.setMatrixAt(i, d.matrix)
        m.setColorAt(i, colour.setRGB(...BOAT_PAINT[b.tone % BOAT_PAINT.length]))
      })
      // Posed every frame from their physics bodies (geoworld), so they are never culled by
      // a stale bounding sphere.
      m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.userData.reflect = true; m.userData.boats = true; out.push(m)
    }
    return out
  }
  return {
    buildChunk,
    // Colliders for objects a car can reach: boats pulled up on the shore.
    willowColliders(c, RAPIER) {
      const w = c.willows || [], out = []
      for (let i = 0; i < w.length; i += 4) out.push(RAPIER.ColliderDesc.cylinder(w[i + 3] * 0.35, 0.3).setTranslation(w[i], w[i + 1] + w[i + 3] * 0.35, w[i + 2]))
      return out
    },
    dispose() { for (const m of Object.values(materials)) m.dispose(); hull.dispose(); tankGeometry.dispose(); crown.dispose(); stem.dispose(); materials.willow.map.dispose() }
  }
}
