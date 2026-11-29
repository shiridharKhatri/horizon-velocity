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
test('circuit race: countdown, rivals, position HUD and reset on route', async ({page}) => {
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto('/')
  await button(page,'Race').click()
  await page.getByLabel('Rival difficulty').selectOption('Easy')
  await button(page,/Start circuit race/).click()
  await expect(page.getByTestId('countdown')).toBeVisible({timeout:45000})
  const hud=page.getByTestId('race-hud')
  await expect(hud).toContainText('LAP 1/3')
  await expect(hud).toContainText('/4')
  await expect(page.getByTestId('countdown')).toBeHidden({timeout:6000})
  const speed=page.getByTestId('speed')
  await page.keyboard.down('w')
  try {await expect.poll(async()=>Number(await speed.textContent())).toBeGreaterThan(30)}
  finally {await page.keyboard.up('w')}
  await page.keyboard.press('r')
  await expect(speed).toHaveText('0')
  await expect(hud).toContainText('LAP 1/3')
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
