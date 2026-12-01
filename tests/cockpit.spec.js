import { expect, test } from '@playwright/test'

async function cockpit(page, car, url = '/', preset = 'Medium') {
  await page.addInitScript(({ car, preset }) => {
    localStorage.setItem('hv-save', JSON.stringify({ version: 2, preferences: { car, preset, adaptive: false } }))
  }, { car, preset })
  await page.goto(url)
  await page.getByRole('button', { name: 'Free Roam', exact: true }).click()
  await page.getByRole('button', { name: 'Alpine Frontier', exact: true }).click()
  const speed = page.getByTestId('speed')
  await expect(speed).toBeVisible()
  for (let i = 0; i < 3; i++) await page.keyboard.press('c')
  await expect(speed).toHaveAttribute('data-camera', '3')
  await expect.poll(() => page.evaluate(() => window.__hv.camera.fov)).toBeGreaterThan(67.5)
  await expect.poll(() => page.evaluate(() =>
    window.__hv.car.mirrorSurfaces.filter((mesh) => mesh.material.map?.name === 'Cockpit rear view').length,
  )).toBe(3)
}

for (const car of ['ferrari-458', 'bmw-m3-g80', 'aston-martin-db10', 'bugatti-veyron']) {
  test(`cockpit mirrors show upright rear coverage in ${car}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await cockpit(page, car)
    const coverage = await page.evaluate(() => {
      const { root, mirrorSurfaces } = window.__hv.car
      const point = root.position.clone()
      return mirrorSurfaces.map((mesh) => {
        const { position, uv } = mesh.geometry.attributes
        let top = -Infinity, bottom = Infinity, topV, bottomV, minU = 1, maxU = 0
        for (let i = 0; i < position.count; i++) {
          point.fromBufferAttribute(position, i)
          root.worldToLocal(mesh.localToWorld(point))
          if (point.y > top) { top = point.y; topV = uv.getY(i) }
          if (point.y < bottom) { bottom = point.y; bottomV = uv.getY(i) }
          minU = Math.min(minU, uv.getX(i))
          maxU = Math.max(maxU, uv.getX(i))
        }
        return { center: (minU + maxU) / 2, upright: topV < bottomV }
      }).sort((a, b) => a.center - b.center)
    })
    expect(coverage.map(({ upright }) => upright)).toEqual([true, true, true])
    for (const [i, expected] of [.24, .5, .76].entries()) expect(coverage[i].center).toBeCloseTo(expected, 1)
    const map = await page.locator('.minimap').boundingBox()
    const boost = await page.getByTestId('boost-hud').boundingBox()
    const dial = await page.locator('.tacho').boundingBox()
    expect(map.width).toBeLessThanOrEqual(122)
    expect(boost.x + boost.width).toBeLessThan(dial.x)
    await page.screenshot({ path: info.outputPath('cockpit.png') })
    expect(errors).toEqual([])
  })
}

test('cockpit mirrors are live on Low with the WebGL fallback', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await cockpit(page, 'ferrari-458', '/?webgl', 'Low')
  expect(await page.evaluate(() => window.__hv.car.mirrorSurfaces[0].material.map.image.width)).toBe(512)
  await page.screenshot({ path: info.outputPath('cockpit-webgl-low.png') })
})
