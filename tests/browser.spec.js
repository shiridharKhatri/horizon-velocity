import { expect, test } from '@playwright/test'

const button = (page,name) => page.getByRole('button',{name})
async function launch(page) {
  await page.goto('/')
  await button(page,'Free Roam').click()
  await button(page,'Alpine Frontier').click()
  await expect(page.getByTestId('speed')).toBeVisible({timeout:45000})
  await expect(page.locator('.scene canvas')).toHaveCount(1)
}
test('preferences persist and render resolution changes', async ({page}) => {
  await page.goto('/')
  await button(page,'Settings').click()
  await page.getByLabel('Graphics preset').selectOption('Low')
  await page.reload()
  await button(page,'Settings').click()
  await expect(page.getByLabel('Graphics preset')).toHaveValue('Low')
  await button(page,'Close').click()
  await launch(page)
  await expect.poll(() => page.locator('.scene canvas').evaluate(c=>c.width)).toBe(1440)
})
test('drive, camera, map, pause, reset and return to menu', async ({page}) => {
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await launch(page)
  const speed=page.getByTestId('speed')
  await page.keyboard.down('w')
  try {await expect.poll(async()=>Number(await speed.textContent())).toBeGreaterThan(9)}
  finally {await page.keyboard.up('w')}
  await page.keyboard.press('c')
  await expect(speed).toHaveAttribute('data-camera','1')
  await page.keyboard.press('m')
  await expect(page.getByRole('button',{name:'Close map'})).toBeVisible() // live 3D map
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(button(page,'Resume')).toBeVisible()
  await button(page,'Resume').click()
  await page.keyboard.press('r')
  await expect(speed).toHaveText('0')
  await page.keyboard.press('Escape')
  await button(page,'Main menu').click()
  await expect(button(page,'Free Roam')).toBeVisible()
  expect(errors).toEqual([])
})
test('a missing GLB leaves a playable vehicle', async ({page}) => {
  await page.route('**/assets/cars/**/*.glb',route=>route.fulfill({status:404,body:''}))
  await launch(page)
  await page.keyboard.down('w')
  try {await expect.poll(async()=>Number(await page.getByTestId('speed').textContent())).toBeGreaterThan(4)}
  finally {await page.keyboard.up('w')}
})
test('measure frame intervals with Medium shadows at 1080p', async ({page},info) => {
  test.skip(info.project.name!=='chromium','Profile one browser per run')
  await page.addInitScript(()=>localStorage.setItem('hv-save',JSON.stringify({
    version:1,preferences:{preset:'Medium',scale:1,debug:true}
  })))
  await launch(page)
  await expect(page.locator('.debug')).toContainText('1920 × 1080')
  await page.waitForTimeout(2000)
  await page.keyboard.down('w')
  const metrics=await page.evaluate(()=>new Promise(resolve=>{
    const frames=[]
    const start=performance.now()
    let previous=start
    function frame(t) {
      frames.push(t-previous)
      previous=t
      if(t-start<8000) return requestAnimationFrame(frame)
      frames.shift()
      frames.sort((a,b)=>a-b)
      const mean=frames.reduce((a,b)=>a+b,0)/frames.length
      resolve({samples:frames.length,fps:1000/mean,meanMs:mean,p95Ms:frames[Math.floor(frames.length*.95)],
        telemetry:document.querySelector('.debug').textContent, speed:document.querySelector('[data-testid=speed]').textContent})
    }
    requestAnimationFrame(frame)
  }))
  await page.keyboard.up('w')
  console.log('Driving profile',JSON.stringify(metrics))
  expect(metrics.samples).toBeGreaterThan(1)
})

test('garage can change selection during a stalled request and load each real model', async ({page}, info) => {
  await page.goto('/')
  // Hold the BMW download before the garage opens: the garage preloads every car in the
  // background, so the first BMW request may come from that preload or from the selection.
  const bmw = '**/cars/bmw-m3-g80/model.glb'
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route(bmw, async route => {
    await held
    await route.continue().catch(() => {})
  }, { times: 1 })
  const requested = page.waitForRequest(bmw, { timeout: 15_000 })
  await button(page, 'Garage').click()
  // The garage dock steps through cars with Previous/Next arrows (a group named "Vehicle").
  const names = { 'ferrari-458': 'Ferrari 458 Italia', 'bmw-m3-g80': 'BMW M3 G80', 'aston-martin-db10': 'Aston Martin DB10', 'bugatti-veyron': 'Bugatti Veyron 16.4' }
  const vehicle = page.getByRole('group', { name: 'Vehicle' })
  const picker = { selectOption: async id => {
    for (let i = 0; i < 4 && (await vehicle.locator('.carName').textContent()) !== names[id]; i++) await vehicle.getByRole('button', { name: 'Next car' }).click()
    await expect(vehicle.locator('.carName')).toHaveText(names[id])
  } }
  await picker.selectOption('bmw-m3-g80')
  await requested
  try {
    await expect(page.getByRole('status')).toHaveText('Loading vehicle…')
    await picker.selectOption('ferrari-458')
    await expect(page.getByRole('status')).toHaveCount(0, { timeout: 5000 })
    expect(await page.evaluate(() => window.__hv.car.name)).toBe('Ferrari 458 Italia')
  } finally {
    release()
  }
  for (const [id, name] of [
    ['aston-martin-db10', 'Aston Martin DB10'],
    ['bmw-m3-g80', 'BMW M3 G80'],
    ['bugatti-veyron', 'Bugatti Veyron 16.4'],
  ]) {
    await picker.selectOption(id)
    await expect.poll(() => page.evaluate(() => {
      const { car } = window.__hv
      let wheels = 0
      car.root.traverse(node => { if (node.name.startsWith('suspension_wheel_')) wheels++ })
      return [car.name, car.fallback, wheels]
    })).toEqual([name, false, 4])
    await page.screenshot({ path: info.outputPath(id + '.png') })
  }
})

test('switches between Pokhara and Alpine with one active canvas', async ({page}) => {
  await page.goto('/')
  for (const name of ['Pokhara · Phewa Lake', 'Alpine Frontier']) {
    await button(page, 'Free Roam').click()
    await button(page, name).click()
    await expect(page.getByTestId('speed')).toBeVisible({ timeout: 45_000 })
    await expect(page.locator('.scene canvas')).toHaveCount(1)
    expect(await page.evaluate(() => Boolean(window.__hv.world.toGeo))).toBe(name.startsWith('Pokhara'))
    await page.keyboard.press('Escape')
    await button(page, 'Main menu').press('Enter')
    await expect(button(page, 'Free Roam')).toBeVisible()
  }
})

test('Free Roam replaces Time Trial and keeps Shift boost', async ({page}) => {
  await page.goto('/')
  await expect(button(page, 'Free Roam')).toBeVisible()
  await expect(button(page, 'Time Trial')).toHaveCount(0)
  await button(page, 'Free Roam').click()
  await expect(page.getByText(/Hold Shift while accelerating to boost/)).toBeVisible()
  await button(page, 'Alpine Frontier').click()
  const boost = page.getByTestId('boost-hud')
  await expect(boost).toBeVisible()
  await expect(page.getByTestId('race-hud')).toHaveCount(0)
  await page.keyboard.down('w')
  await page.keyboard.down('Shift')
  try {
    await expect(boost).toHaveAttribute('data-active', 'true')
    await expect.poll(() => page.evaluate(() => window.__hv.scene.getObjectByName('Nitrous exhaust')?.visible)).toBe(true)
    await expect.poll(() => boost.getByLabel('Nitrous charge').evaluate(meter => meter.value)).toBeLessThan(.9)
  } finally {
    await page.keyboard.up('Shift')
    await page.keyboard.up('w')
  }
  await expect(boost).toHaveAttribute('data-active', 'false')
  const remaining = await boost.getByLabel('Nitrous charge').evaluate(meter => meter.value)
  await expect.poll(() => boost.getByLabel('Nitrous charge').evaluate(meter => meter.value), {timeout: 7000}).toBeGreaterThan(remaining + .03)
})
