import { expect, test } from '@playwright/test'
test('gameplay QA', async ({ page }) => {
  test.setTimeout(180000)
  await page.addInitScript(() => localStorage.setItem('hv-save', JSON.stringify({ version: 2, preferences: { preset: 'Medium', adaptive: false } })))
  await page.goto('/')
  await page.getByRole('button', { name: 'Free Roam' }).click()
  await page.getByRole('button', { name: 'Pokhara · Phewa Lake' }).click()
  await expect(page.getByTestId('speed')).toBeVisible({ timeout: 60000 })
  await page.waitForTimeout(2000)
  const report = await page.evaluate(async () => {
    const { physics, world, car, scene } = globalThis.__hv
    const T = Object.getPrototypeOf(car.root.position).constructor
    const out = {}
    // A. Model vs collider vs wheels, in car-local space
    car.root.updateMatrixWorld(true)
    const inv = car.root.matrixWorld.clone().invert()
    const body = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] }, v = new T()
    car.root.traverse(o => {
      if (!o.isMesh || /suspension_/.test(o.parent?.parent?.name || '') || o.parent?.parent?.name?.startsWith('suspension_')) return
      let p = o; let inWheel = false; while (p) { if (p.name?.startsWith('suspension_')) inWheel = true; p = p.parent }
      if (inWheel || !o.visible) return
      const pos = o.geometry.attributes.position
      for (let i = 0; i < pos.count; i += 7) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).applyMatrix4(inv); for (let k = 0; k < 3; k++) { body.min[k] = Math.min(body.min[k], v.getComponent(k)); body.max[k] = Math.max(body.max[k], v.getComponent(k)) } }
    })
    out.body = { min: body.min.map(x => +x.toFixed(2)), max: body.max.map(x => +x.toFixed(2)) }
    const ch = physics.body.collider(0), shape = ch.shape
    const verts = shape.vertices ? Array.from(shape.vertices) : []
    const cmin = [1e9, 1e9, 1e9], cmax = [-1e9, -1e9, -1e9]
    for (let i = 0; i < verts.length; i += 3) for (let k = 0; k < 3; k++) { cmin[k] = Math.min(cmin[k], verts[i + k]); cmax[k] = Math.max(cmax[k], verts[i + k]) }
    out.collider = { min: cmin.map(x => +x.toFixed(2)), max: cmax.map(x => +x.toFixed(2)) }
    // Wheel arches: centre of each artist wheel mesh vs pivot (both car-local)
    const wheels = []
    car.root.traverse(o => { if (o.name?.startsWith('suspension_')) { const c = new T(); const box = { min: new T(1e9,1e9,1e9), max: new T(-1e9,-1e9,-1e9) }; o.traverse(m => { if (m.isMesh) { const pos = m.geometry.attributes.position; for (let i = 0; i < pos.count; i += 5) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).applyMatrix4(inv); box.min.min(v); box.max.max(v) } } }); c.addVectors(box.min, box.max).multiplyScalar(0.5); wheels.push({ name: o.name, centre: c.toArray().map(x => +x.toFixed(3)), radius: +((box.max.y - box.min.y) / 2).toFixed(3), width: +(box.max.x - box.min.x).toFixed(3) }) } })
    out.wheels = wheels
    // B. Drive Pokhara with a simple road-following controller; tyre gap to the ground
    const k = (t, c) => window.dispatchEvent(new KeyboardEvent(t, { code: c, bubbles: true }))
    const gaps = [], up = new T(), hub = new T()
    let steerKey = null, maxSpeed = 0, frames = 0, upsideDown = 0, wrongContacts = 0
    k('keydown', 'KeyW')
    const t0 = performance.now()
    await new Promise(res => { function f(t) {
      frames++
      const pose = physics.pose(1), p = car.root.position
      maxSpeed = Math.max(maxSpeed, pose.speed)
      // steer toward the nearest road heading
      const road = world.nearestRoad({ x: p.x + Math.sin(0) , z: p.z })
      const fwd = new T(0, 0, 1).applyQuaternion(car.root.quaternion)
      const yaw = Math.atan2(fwd.x, fwd.z), target = road.yaw
      let err = Math.atan2(Math.sin(target - yaw), Math.cos(target - yaw))
      if (Math.abs(err) > Math.PI / 2) err = Math.atan2(Math.sin(target + Math.PI - yaw), Math.cos(target + Math.PI - yaw))
      const want = Math.abs(err) < 0.05 ? null : err > 0 ? 'KeyA' : 'KeyD'
      if (want !== steerKey) { if (steerKey) k('keyup', steerKey); if (want) k('keydown', want); steerKey = want }
      up.set(0, 1, 0).applyQuaternion(car.root.quaternion)
      if (up.y < 0.3) upsideDown++
      car.root.traverse(o => { if (o.name?.startsWith('suspension_')) {
        o.getWorldPosition(hub)
        const w = pose.wheels[['wheel_fl','wheel_fr','wheel_rl','wheel_rr'].indexOf(o.name.slice(11))]
        const ground = world.heightAt(hub.x, hub.z)
        const gap = hub.y - 0.34 * up.y - ground  // lowest tyre point above ground (flat-ground approx)
        if (w?.contact) gaps.push(gap); else if (gap < -0.05) wrongContacts++
      } })
      if (t - t0 < 20000) requestAnimationFrame(f); else res()
    } requestAnimationFrame(f) })
    k('keyup', 'KeyW'); if (steerKey) k('keyup', steerKey)
    gaps.sort((a, b) => a - b)
    const q = p => +gaps[Math.floor(gaps.length * p)].toFixed(3)
    out.drive = { frames, maxSpeed: Math.round(maxSpeed), contactGap: { p01: q(0.01), p05: q(0.05), median: q(0.5), p95: q(0.95), p99: q(0.99) }, airborneBelowGround: wrongContacts, upsideDownFrames: upsideDown }
    return out
  })
  console.log(JSON.stringify(report, null, 1))
})
