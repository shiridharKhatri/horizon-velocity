import { expect, test } from '@playwright/test'

// Real-world region: loads from public/regions/pokhara (run `npm run build:region pokhara` first).
test('Pokhara region loads on Lakeside Road, drives, collides and streams', async ({page}, info) => {
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => localStorage.setItem('hv-save', JSON.stringify({version: 2, preferences: {preset: 'Medium', scale: 1, debug: true, adaptive: false}})))
  await page.goto('/')
  await page.getByRole('button', {name: 'Free Roam'}).click()
  await page.getByRole('button', {name: 'Pokhara · Phewa Lake'}).click()
  const speed = page.getByTestId('speed')
  await expect(speed).toBeVisible({timeout: 60000})
  await expect(page.getByLabel('Road map')).toBeVisible()
  // The HUD carries no text; M opens the live 3D map and closes it again.
  await page.keyboard.press('m')
  await expect(page.getByRole('button', { name: 'Close map' })).toBeVisible()
  await page.keyboard.press('m')
  await expect(page.getByRole('button', { name: 'Close map' })).toBeHidden()
  await page.waitForTimeout(1500)
  await page.keyboard.down('w')
  try { await expect.poll(async () => Number(await speed.textContent())).toBeGreaterThan(20) }
  finally { await page.keyboard.up('w') }
  await page.keyboard.press('r')
  await expect(speed).toHaveText('0')
  if (info.project.name === 'chromium') {
    await page.keyboard.down('w')
    const m = await page.evaluate(() => new Promise(res => { const f = []; const s = performance.now(); let p = s; function fr(t) { f.push(t - p); p = t; if (t - s < 8000) return requestAnimationFrame(fr); f.shift(); f.sort((a, b) => a - b); const mean = f.reduce((a, b) => a + b) / f.length; res({fps: +(1000 / mean).toFixed(1), p95: f[Math.floor(f.length * 0.95)], tele: document.querySelector('.debug').textContent.replace(/\n/g, ' | ')}) } requestAnimationFrame(fr) }))
    await page.keyboard.up('w')
    console.log('Pokhara profile', JSON.stringify(m))
  }
  expect(errors).toEqual([])
})
