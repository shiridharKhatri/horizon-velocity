import { expect, test } from '@playwright/test'

// The car must not pass through solid Pokhara objects. For each kind, find a real one near
// the spawn, choose an approach where a physics ray from 12 m out hits that object first,
// then drive into it at full throttle. Uses the dev-only globalThis.__hv handle.
test('poles, trees, buildings and walls in Pokhara stop the car', async ({ page }) => {
  test.setTimeout(240000)
  await page.addInitScript(() => localStorage.setItem('hv-save', JSON.stringify({ version: 2, preferences: { preset: 'Low', adaptive: false } })))
  await page.goto('/')
  await page.getByRole('button', { name: 'Free Roam' }).click()
  await page.getByRole('button', { name: 'Pokhara · Phewa Lake' }).click()
  await expect(page.getByTestId('speed')).toBeVisible({ timeout: 60000 })
  const results = await page.evaluate(async () => {
    const { physics, world, RAPIER } = globalThis.__hv
    const m = world.manifest, half = m.size / 2
    const chunks = await Promise.all(m.chunks.map(c => fetch('/regions/pokhara/' + c.file).then(r => r.json())))
    const s = m.spawn
    const near = (x, z) => Math.hypot(x - s.x, z - s.z)
    const targets = []
    const pick = (list, surface, radius) => { list.sort((a, b) => near(a.x, a.z) - near(b.x, b.z)); for (const t of list.slice(0, 12)) targets.push({ ...t, surface, radius }) }
    const poles = [], trees = [], walls = [], buildings = []
    for (const c of chunks) {
      for (let i = 0; i < c.poles.length; i += 5) poles.push({ x: c.poles[i], z: c.poles[i + 2] })
      for (let i = 0; i < c.trees.length; i += 4) if (c.trees[i + 3] > 9) trees.push({ x: c.trees[i], z: c.trees[i + 2] })
      for (const b of c.barriers) if (/wall/.test(b.kind)) walls.push({ x: b.pts[0] * 0.5 + b.pts[2] * 0.5, z: b.pts[1] * 0.5 + b.pts[3] * 0.5 })
      for (const b of c.buildings) if (b.ring.length >= 8) buildings.push({ x: (b.ring[0] + b.ring[2]) / 2, z: (b.ring[1] + b.ring[3]) / 2 })
    }
    pick(poles, 'pole', 0.15); pick(trees, 'wood', 0.4); pick(walls, 'wall', 0.15); pick(buildings, 'stone', 0)
    const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })
    const out = {}
    for (const t of targets) {
      if (out[t.surface]) continue
      await world.prepare(t.x, t.z)
      const ty = world.heightAt(t.x, t.z)
      for (let a = 0; a < 16; a++) {
        // Buildings are large: start further out so there is a real run-up to the wall.
        const reach = t.surface === 'stone' ? 22 : 12
        const ang = a * Math.PI / 8, sx = t.x + Math.sin(ang) * reach, sz = t.z + Math.cos(ang) * reach
        if (Math.abs(sx) > half - 20 || Math.abs(sz) > half - 20) continue
        const yaw = Math.atan2(t.x - sx, t.z - sz)
        const start = { position: { x: sx, y: world.heightAt(sx, sz) + 0.65, z: sz }, yaw }
        if (!physics.canRecoverAt(start)) continue
        const oy = start.position.y + 0.1, dx = t.x - sx, dz = t.z - sz, dy = ty + 0.9 - oy, len = Math.hypot(dx, dy, dz)
        Object.assign(ray.origin, { x: sx, y: oy, z: sz }); Object.assign(ray.dir, { x: dx / len, y: dy / len, z: dz / len })
        const hit = physics.world.castRay(ray, len + 1, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, physics.body)
        if (!hit || hit.collider.surface !== t.surface) continue
        const contact = hit.timeOfImpact // distance from start to the object's surface along the ray
        // The car is 1.9 m wide: its whole corridor must be clear up to the object.
        let blocked = false
        // Also at sill height: kerbs and shop plinths (0.65 m) stop a car before the wall.
        for (const side of [-0.9, 0, 0.9]) for (const lift of [0, -0.4]) {
          const ox = sx + Math.cos(yaw) * side, oz = sz - Math.sin(yaw) * side
          Object.assign(ray.origin, { x: ox, y: oy + lift, z: oz }); Object.assign(ray.dir, { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) })
          const h = physics.world.castRay(ray, contact - 0.5, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, physics.body)
          if (h && h.collider.surface !== 'terrain') blocked = true
        }
        if (blocked) continue
        physics.reset(start)
        await new Promise(r => setTimeout(r, 400))
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }))
        let closest = Infinity, peak = 0
        const t0 = performance.now()
        while (performance.now() - t0 < 4000) {
          await new Promise(r => requestAnimationFrame(r))
          const p = physics.pose(1).position
          closest = Math.min(closest, Math.hypot(p.x - sx, p.z - sz))
          peak = Math.max(peak, physics.pose(1).speed)
        }
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }))
        const p = physics.pose(1).position
        // How far the car's centre travelled toward the object, versus where its surface is.
        const travelled = ((p.x - sx) * dx + (p.z - sz) * dz) / Math.hypot(dx, dz)
        out[t.surface] = { contactAt: +contact.toFixed(2), travelled: +travelled.toFixed(2), peakKmh: Math.round(peak), endKmh: Math.round(physics.pose(1).speed) }
        break
      }
    }
    return out
  })
  console.log('Collisions', JSON.stringify(results))
  for (const surface of ['pole', 'wood', 'stone']) {
    const r = results[surface]
    expect(r, `found a clear approach to a ${surface} object`).toBeTruthy()
    expect(r.peakKmh).toBeGreaterThan(15) // it was actually driven into the object
    expect(r.travelled).toBeLessThan(r.contactAt) // the car's centre never reached the object's surface
    expect(r.endKmh).toBeLessThan(8) // and it was stopped by it
  }
})
