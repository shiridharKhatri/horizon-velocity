import { expect, test } from '@playwright/test'

// Jitter regression: the rendered car must hold still when parked and move smoothly
// relative to the chase camera when driving. Uses the dev-only globalThis.__hv handle.
const sample = (ms) => new Promise(resolve => {
  const { car, camera } = globalThis.__hv, s = [], t0 = performance.now()
  function frame(t) {
    const r = car.root.position
    s.push([r.x, r.y, r.z, camera.position.x, camera.position.y, camera.position.z])
    if (t - t0 < ms) requestAnimationFrame(frame); else resolve(s)
  }
  requestAnimationFrame(frame)
})
// Second difference of the car's offset from the camera: what the eye sees as shake.
function onScreenJerk(s) {
  const j = []
  for (let i = 2; i < s.length; i++) {
    let sum = 0
    for (let k = 0; k < 3; k++) { const o = q => s[q][k] - s[q][k + 3]; sum += (o(i) - 2 * o(i - 1) + o(i - 2)) ** 2 }
    j.push(Math.sqrt(sum))
  }
  j.sort((a, b) => a - b)
  return { p95: j[Math.floor(j.length * 0.95)], median: j[j.length >> 1] }
}

for (const region of ['Alpine Frontier', 'Pokhara · Phewa Lake']) test(`no jitter parked or driving: ${region}`, async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hv-save', JSON.stringify({ version: 2, preferences: { preset: 'Medium', adaptive: false } })))
  await page.goto('/')
  await page.getByRole('button', { name: 'Free Roam' }).click()
  await page.getByRole('button', { name: region }).click()
  await expect(page.getByTestId('speed')).toBeVisible({ timeout: 60000 })
  await page.waitForTimeout(2500)
  const parked = await page.evaluate(sample, 1500)
  const drift = Math.hypot(parked.at(-1)[0] - parked[0][0], parked.at(-1)[1] - parked[0][1], parked.at(-1)[2] - parked[0][2])
  expect(drift).toBeLessThan(0.01)
  expect(onScreenJerk(parked).p95).toBeLessThan(0.002)
  // Real browsers deliver uneven frame times (GC, other tabs, display sync). Stall random
  // frames by 0-14 ms so the test sees what players see.
  await page.evaluate(() => { const jank = () => { const until = performance.now() + Math.random() * 14; while (performance.now() < until); requestAnimationFrame(jank) }; requestAnimationFrame(jank) })
  await page.keyboard.down('w')
  await page.waitForTimeout(1500)
  const driving = await page.evaluate(sample, 1500)
  await page.keyboard.up('w')
  const moved = Math.hypot(driving.at(-1)[0] - driving[0][0], driving.at(-1)[2] - driving[0][2])
  const jerk = onScreenJerk(driving)
  console.log(region, JSON.stringify({ drift: +drift.toFixed(4), moved: +moved.toFixed(1), jerkMedian: +jerk.median.toFixed(4), jerkP95: +jerk.p95.toFixed(4) }))
  expect(moved).toBeGreaterThan(5)
  expect(jerk.p95).toBeLessThan(0.03)
})
