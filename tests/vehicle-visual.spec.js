import { expect, test } from '@playwright/test'

test('imported tires follow the proving-ground bump and contacted panels retain damage until repair', async ({page}, info) => {
  await page.route('**/vehicle-proving-ground', route => route.fulfill({contentType:'text/html', body:'<button>Start audio</button>'}))
  await page.goto('/vehicle-proving-ground')
  await page.evaluate(async () => {
    const {setup} = await import('/tests/fixtures/visual-course.js')
    globalThis.course = await setup()
    document.querySelector('button').onclick = () => course.audio.start()
  })
  await page.getByRole('button').click()
  // Every Kenney impact recording listed in src/engine/audio.js (15 families × 5) decodes.
  await expect.poll(() => page.evaluate(() => course.audio.buffers?.size)).toBe(75)
  const bump = await page.evaluate(() => {
    document.querySelector('button').remove()
    const result = course.advance(10.4, 30)
    course.render()
    return result
  })
  expect(bump.tireDistances).toHaveLength(4)
  for (const gap of bump.tireDistances) {
    expect(gap).toBeGreaterThan(-.022)
    expect(gap).toBeLessThan(.035)
  }
  await page.locator('canvas').screenshot({path: info.outputPath('wheel-contact.png')})
  const collision = await page.evaluate(() => {
    const result = course.advance(90, 66)
    course.render()
    return {...result, clips: course.audio.activeClips, particles: course.scene.children.filter(o => o.isInstancedMesh).reduce((n,o)=>n+o.count,0)}
  })
  expect(collision.hits).toBeGreaterThan(0)
  expect(collision.clips).toBeGreaterThan(0)
  expect(collision.particles).toBeGreaterThan(0)
  expect(collision.damage.meshes).toBeGreaterThan(0)
  await page.locator('canvas').screenshot({path: info.outputPath('collision-damage.png')})
  expect(await page.evaluate(() => course.car.damageState)).toEqual(collision.damage)
  expect(await page.evaluate(() => {course.car.repair(); return course.car.damageState})).toEqual({meshes:0,cracks:0,mirrorsFolded:0})
})
