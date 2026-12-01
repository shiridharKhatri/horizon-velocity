import { describe, it, expect, afterEach } from 'vitest'
import RAPIER from '@dimforge/rapier3d-compat'
import { createPhysics, FIXED_STEP } from '../src/engine/physics.js'
import { handling, validateHandling } from '../src/config/handling.js'

let sim
async function track() {
  sim = await createPhysics()
  sim.world.createCollider(RAPIER.ColliderDesc.cuboid(500,1,500).setTranslation(0,-1,0))
}
function advance(frames, input = {}) {
  for (let i=0; i<frames; i++) sim.step(FIXED_STEP,input)
  return sim.pose()
}
afterEach(() => { sim?.dispose(); sim = undefined })
describe('road car', () => {
  it('validates mass, wheel radius, gearing and drive layout', () => {
    expect(validateHandling(handling)).toBe(true)
    for (const invalid of [{massKg:-1},{wheelRadius:0},{gearRatios:[]},{drivetrain:'4X'}])
      expect(validateHandling({...handling,...invalid})).toBe(false)
  })
  it('settles on four springs, accelerates, shifts and turns', async () => {
    await track()
    const parked = advance(180)
    expect(parked.wheels.every(w => w.contact)).toBe(true)
    expect(parked.speed).toBeLessThan(0.01)
    advance(180,{throttle:1})
    expect(sim.pose().position.z).toBeGreaterThan(20)
    const corner = advance(90,{throttle:1,steer:0.5})
    expect(corner.position.x).toBeGreaterThan(3)
    expect(corner.wheels[0].rotation).toBeGreaterThan(10)
    expect(corner.gear).toBeGreaterThan(1)
  })
  it('applies arcade boost to forward acceleration and ignores it in Simulation', async () => {
    await track()
    function run(mode, nitrous) {
      sim.reset()
      sim.setDrivingMode(mode)
      advance(90)
      return advance(160, { throttle: .75, nitrous }).speed
    }
    expect(run('Casual', .25)).toBeGreaterThan(run('Casual', 0) + 2)
    expect(run('Simulation', .25)).toBeCloseTo(run('Simulation', 0), 2)
  })
  it('brakes into reverse and resets velocity and both interpolation samples', async () => {
    await track()
    advance(60)
    const peak = advance(90,{throttle:1}).speed
    expect(advance(30,{brake:1}).speed).toBeLessThan(peak)
    expect(advance(180,{brake:1}).gear).toBe('R')
    expect(sim.body.linvel().z).toBeLessThan(-1)
    sim.reset()
    expect(sim.pose(0).position.z).toBe(0)
    expect(sim.pose(1).speed).toBe(0)
    // Pressing throttle during slow reverse immediately shifts back to forward without jamming.
    advance(90, { brake: 1 })
    expect(sim.pose().gear).toBe('R')
    expect(advance(30, { throttle: 1 }).gear).toBe(1)
  })
  it('stops against a thin fixed barrier', async () => {
    await track()
    sim.world.createCollider(RAPIER.ColliderDesc.cuboid(10,2,0.1).setTranslation(0,2,60))
    advance(500,{throttle:1})
    expect(sim.pose().position.z).toBeGreaterThan(55)
    expect(sim.pose().position.z).toBeLessThan(60)
  })
  it('reports a hard impact with a contact point and breakable-sensor hits', async () => {
    await track()
    const sensor = sim.world.createCollider(RAPIER.ColliderDesc.cuboid(1,1,0.2).setTranslation(0,0.6,15).setSensor(true))
    sim.world.createCollider(RAPIER.ColliderDesc.cuboid(10,2,0.3).setTranslation(0,2,45))
    const seen = []
    for (let i = 0; i < 600; i++) { sim.step(FIXED_STEP, {throttle: 1}); seen.push(...sim.pose().events) }
    expect(seen.some(e => e.type === 'hit' && e.handle === sensor.handle)).toBe(true)
    const crash = seen.filter(e => e.type === 'impact').sort((a,b) => b.severity - a.severity)[0]
    expect(crash.severity).toBeGreaterThan(5)
    expect(crash.point.z).toBeGreaterThan(43)
    expect(crash.normal.z).toBeLessThan(-0.5) // pointing back into the car
  })
  it('loses engine power when damaged', async () => {
    await track()
    advance(60)
    const healthy = advance(120, {throttle: 1}).speed
    sim.reset(); sim.setDamage(1)
    advance(60)
    expect(advance(120, {throttle: 1}).speed).toBeLessThan(healthy)
  })
  it('settles and stays still on uneven, sloping ground (no rocking or creep)', async () => {
    sim = await createPhysics()
    // 41 × 41 heightfield over 40 m: a 3% slope plus 15 cm bumps, like a rough road edge.
    const n = 41, h = new Float32Array(n * n)
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) h[i * n + j] = 0.03 * (j - 20) + 0.15 * Math.sin(i * 1.7) * Math.cos(j * 2.3)
    sim.world.createCollider(RAPIER.ColliderDesc.heightfield(n - 1, n - 1, h, { x: 40, y: 1, z: 40 }).setTranslation(0, -0.2, 0))
    advance(240)
    const a = sim.pose().position.clone()
    let maxSpeed = 0, rock = 0
    for (let i = 0; i < 120; i++) { sim.step(FIXED_STEP, {}); maxSpeed = Math.max(maxSpeed, sim.pose().speed); const w = sim.body.angvel(); rock = Math.max(rock, Math.hypot(w.x, w.z)) }
    const b = sim.pose().position
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(0.01)
    expect(Math.abs(b.y - a.y)).toBeLessThan(0.005)
    expect(maxSpeed).toBeLessThan(0.1) // km/h
    expect(rock).toBeLessThan(0.01) // rad/s
  })
  it('reports a sustained scrape against a wall while sliding along it, and none once clear', async () => {
    await track()
    // A long wall on the right, angled 6° into the car's path so the body grazes along it.
    const wall = sim.world.createCollider(RAPIER.ColliderDesc.cuboid(0.2, 1.2, 60).setTranslation(-2.2, 1, 70)
      .setRotation({ x: 0, y: Math.sin(0.05), z: 0, w: Math.cos(0.05) }))
    wall.surface = 'wall'
    advance(60)
    let scraping = 0, surfaces = new Set(), impacts = 0
    for (let i = 0; i < 480; i++) {
      sim.step(FIXED_STEP, { throttle: 0.7, steer: -0.04 })
      const p = sim.pose()
      if (p.scrape) { scraping++; surfaces.add(p.scrape.surface) }
      impacts += p.events.filter(e => e.type === 'impact').length
    }
    expect(scraping).toBeGreaterThan(30) // half a second or more of continuous contact
    expect([...surfaces]).toEqual(['wall'])
    expect(impacts).toBeLessThanOrEqual(2) // sustained contact is one hit, not a stream of hits
    sim.reset()
    sim.step(FIXED_STEP, {})
    expect(sim.pose().scrape).toBe(null)
  })
})
