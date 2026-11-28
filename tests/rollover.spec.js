import { expect, test } from '@playwright/test'

// Rollover and recovery on a real Pokhara road (dev-only globalThis.__hv handle).
test('an overturned car rests on its roof, prompts recovery, and R puts it back on the road', async ({ page }) => {
  test.setTimeout(150000)
  await page.addInitScript(() => localStorage.setItem('hv-save', JSON.stringify({ version: 2, preferences: { preset: 'Medium', adaptive: false } })))
  await page.goto('/')
  await page.getByRole('button', { name: 'Free Roam' }).click()
  await page.getByRole('button', { name: 'Pokhara · Phewa Lake' }).click()
  await expect(page.getByTestId('speed')).toBeVisible({ timeout: 60000 })
  await page.waitForTimeout(1500)

  const flipped = await page.evaluate(async () => {
    const { physics, world, car } = globalThis.__hv
    const V = car.root.position.constructor
    const p = physics.pose(1).position.clone()
    // Roll the car onto its roof, 1.5 m up, with some spin, and let it fall.
    const s = Math.sin(Math.PI / 2), c = Math.cos(Math.PI / 2)
    const heading = 0.6, hs = Math.sin(heading / 2), hc = Math.cos(heading / 2)
    // q = yaw(heading) * roll(180°)
    physics.body.setTranslation({ x: p.x, y: world.heightAt(p.x, p.z) + 1.5, z: p.z }, true)
    physics.body.setRotation({ x: -hs * s * 0 + 0, y: hs * c, z: hc * s, w: hc * c }, true)
    physics.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    physics.body.setAngvel({ x: 0.4, y: 0.3, z: 0 }, true)
    await new Promise(r => setTimeout(r, 3500))
    const up = new V(0, 1, 0).applyQuaternion(car.root.quaternion)
    const w = physics.body.angvel(), v = physics.body.linvel()
    // Lowest rendered body vertex (excluding wheels) versus the ground under it.
    car.root.updateMatrixWorld(true)
    let below = 0
    const q = new V()
    car.root.traverse(o => {
      if (!o.isMesh || !o.visible) return
      for (let a = o; a; a = a.parent) if (a.name?.startsWith('suspension_')) return
      const pos = o.geometry.attributes.position
      for (let i = 0; i < pos.count; i += 9) { q.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); below = Math.min(below, q.y - world.heightAt(q.x, q.z)) }
    })
    const samples = []
    for (let i = 0; i < 30; i++) { await new Promise(r => requestAnimationFrame(r)); samples.push(car.root.position.y) }
    return { up: +up.y.toFixed(3), spin: +Math.hypot(w.x, w.y, w.z).toFixed(3), speed: +Math.hypot(v.x, v.z).toFixed(3), bodyBelowGround: +below.toFixed(3), sinkPerHalfSecond: +(samples[0] - samples.at(-1)).toFixed(4) }
  })
  console.log('Overturned', JSON.stringify(flipped))
  expect(flipped.up).toBeLessThan(-0.5) // still on its roof, not flipped back by itself
  expect(flipped.spin).toBeLessThan(0.05) // settled, no random rotation
  expect(flipped.speed).toBeLessThan(0.05)
  expect(flipped.bodyBelowGround).toBeGreaterThan(-0.06) // the roof rests on the road, not inside it
  expect(Math.abs(flipped.sinkPerHalfSecond)).toBeLessThan(0.005) // not sinking
  await expect(page.getByText(/Overturned/)).toBeVisible({ timeout: 5000 })

  await page.keyboard.press('r')
  await page.waitForTimeout(1500)
  const recovered = await page.evaluate(() => {
    const { physics, world, car } = globalThis.__hv
    const V = car.root.position.constructor
    const pose = physics.pose(1), p = pose.position
    const up = new V(0, 1, 0).applyQuaternion(car.root.quaternion)
    const fwd = new V(0, 0, 1).applyQuaternion(car.root.quaternion)
    const turn = Math.atan2(Math.sin(Math.atan2(fwd.x, fwd.z) - 0.6), Math.cos(Math.atan2(fwd.x, fwd.z) - 0.6))
    return { up: +up.y.toFixed(3), onRoad: world.gripAt(p.x, p.z) === 1, contacts: pose.wheels.filter(w => w.contact).length, speed: +pose.speed.toFixed(2), headingChange: +Math.abs(turn).toFixed(2), renderedMatchesPhysics: +car.root.position.distanceTo(p).toFixed(3) }
  })
  console.log('Recovered', JSON.stringify(recovered))
  expect(recovered.up).toBeGreaterThan(0.97)
  expect(recovered.onRoad).toBe(true)
  expect(recovered.contacts).toBe(4)
  expect(recovered.speed).toBeLessThan(1)
  expect(recovered.headingChange).toBeLessThan(Math.PI / 2) // keeps roughly the direction it was facing
  expect(recovered.renderedMatchesPhysics).toBeLessThan(0.05) // visual and physics state agree after the reset
  await expect(page.getByText(/Overturned/)).toBeHidden()
})
