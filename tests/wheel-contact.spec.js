import { expect, test } from '@playwright/test'

// Visual tyre clipping on real Pokhara roads. For each rendered wheel, sample its rolling
// circle (in the wheel's own plane) and measure how far the lowest point sits below the
// ground at that exact x,z. Uses the dev-only globalThis.__hv handle.
test('rendered tyres neither sink into nor float above Pokhara roads while driving', async ({ page }) => {
  test.setTimeout(150000)
  await page.addInitScript(() => localStorage.setItem('hv-save', JSON.stringify({ version: 2, preferences: { preset: 'Medium', adaptive: false } })))
  await page.goto('/')
  await page.getByRole('button', { name: 'Free Roam' }).click()
  await page.getByRole('button', { name: 'Pokhara · Phewa Lake' }).click()
  await expect(page.getByTestId('speed')).toBeVisible({ timeout: 60000 })
  await page.waitForTimeout(1500)
  const r = await page.evaluate(async () => {
    const { physics, world, car } = globalThis.__hv
    const V = car.root.position.constructor
    const k = (t, c) => window.dispatchEvent(new KeyboardEvent(t, { code: c, bubbles: true }))
    const hub = new V(), ahead = new V(), down = new V(), p = new V(), fwd = new V()
    const touching = [], airborne = []
    let steer = null, frames = 0, maxSpeed = 0
    k('keydown', 'KeyW')
    const t0 = performance.now()
    await new Promise(done => { function frame(t) {
      frames++
      const pose = physics.pose(1)
      maxSpeed = Math.max(maxSpeed, pose.speed)
      // Follow the road network so the drive covers junctions, cambers and grades.
      fwd.set(0, 0, 1).applyQuaternion(car.root.quaternion)
      const road = world.nearestRoad({ x: car.root.position.x + fwd.x * 6, z: car.root.position.z + fwd.z * 6 })
      let err = Math.atan2(Math.sin(road.yaw - Math.atan2(fwd.x, fwd.z)), Math.cos(road.yaw - Math.atan2(fwd.x, fwd.z)))
      if (Math.abs(err) > Math.PI / 2) err -= Math.sign(err) * Math.PI
      const want = Math.abs(err) < 0.04 ? null : err > 0 ? 'KeyA' : 'KeyD'
      if (want !== steer) { if (steer) k('keyup', steer); if (want) k('keydown', want); steer = want }
      car.root.traverse(o => {
        if (!o.name?.startsWith('suspension_')) return
        const i = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'].indexOf(o.name.slice(11))
        o.getWorldPosition(hub)
        // Wheel plane: the pivot's forward axis and the car's up axis (the pivot steers about up).
        ahead.set(0, 0, 1).transformDirection(o.matrixWorld)
        down.set(0, -1, 0).transformDirection(car.root.matrixWorld)
        let gap = Infinity
        for (let a = -0.9; a <= 0.9; a += 0.15) {
          p.copy(hub).addScaledVector(down, 0.34 * Math.cos(a)).addScaledVector(ahead, 0.34 * Math.sin(a))
          gap = Math.min(gap, p.y - world.heightAt(p.x, p.z))
        }
        ;(pose.wheels[i].contact ? touching : airborne).push(gap)
      })
      if (t - t0 < 15000) requestAnimationFrame(frame); else done()
    } requestAnimationFrame(frame) })
    k('keyup', 'KeyW'); if (steer) k('keyup', steer)
    touching.sort((a, b) => a - b)
    const q = f => +touching[Math.floor(touching.length * f)].toFixed(3)
    return { frames, maxSpeed: Math.round(maxSpeed), samples: touching.length, min: +touching[0].toFixed(3), p01: q(0.01), median: q(0.5), p99: q(0.99), airborneBelow: airborne.filter(g => g < -0.03).length, deeperThan3cm: touching.filter(g => g < -0.03).length }
  })
  console.log('Tyre contact', JSON.stringify(r))
  expect(r.maxSpeed).toBeGreaterThan(40)
  expect(r.p01).toBeGreaterThan(-0.03) // tyres in contact: at most 3 cm into the ground
  expect(r.p99).toBeLessThan(0.05) // and no visible floating
  expect(r.airborneBelow).toBe(0) // a wheel reported airborne is never drawn inside the ground
  expect(r.deeperThan3cm).toBe(0) // the rigid bump stop keeps even kerb strikes out of the road
  expect(r.min).toBeGreaterThan(-0.03) // kerbs and promenade edges: still within the 3 cm rule
})
