import { expect, test } from '@playwright/test'
test('a side hit folds the near mirror backwards; repair restores it', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Free Roam' }).click()
  await page.getByRole('button', { name: 'Alpine Frontier' }).click()
  await expect(page.getByTestId('speed')).toBeVisible({ timeout: 60000 })
  const r = await page.evaluate(() => {
    const { car } = globalThis.__hv
    const V = car.root.position.constructor
    car.root.updateMatrixWorld(true)
    const inv = car.root.matrixWorld.clone().invert()
    // Track the right mirror's outermost vertex (by index) through fold and repair.
    let tipIndex = -1, body = null
    car.root.traverse(o => { if (o.isMesh && o.name === 'body') body = o })
    const at = i => new V().fromBufferAttribute(body.geometry.attributes.position, i).applyMatrix4(body.matrixWorld).applyMatrix4(inv)
    { const pos = body.geometry.attributes.position, v = new V(); let best = 0; for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(body.matrixWorld).applyMatrix4(inv); if (v.x > best && v.y > 0 && v.z > -0.2 && v.z < 1.2) { best = v.x; tipIndex = i } } }
    const extremes = () => at(tipIndex)
    const before = extremes()
    const hit = before.clone().applyMatrix4(car.root.matrixWorld)
    const normal = new V(-1, 0, 0).transformDirection(car.root.matrixWorld)
    car.impact(hit, normal, 10)
    const state = car.damageState
    const after = extremes()
    car.repair()
    const restored = extremes()
    return { before: before.toArray().map(v => +v.toFixed(3)), after: after ? after.toArray().map(v => +v.toFixed(3)) : null, state, restored: restored.toArray().map(v => +v.toFixed(3)), stateAfterRepair: car.damageState }
  })
  console.log('Mirror', JSON.stringify(r))
  expect(r.state.mirrorsFolded).toBe(1)
  expect(r.after[0]).toBeLessThan(r.before[0] - 0.05) // the tip swings in
  expect(r.after[2]).toBeLessThan(r.before[2]) // and rearwards (−z is backwards)
  expect(r.restored).toEqual(r.before)
  expect(r.stateAfterRepair.mirrorsFolded).toBe(0)
})
