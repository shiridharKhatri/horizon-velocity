import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { createPhysics, FIXED_STEP } from '../src/engine/physics.js'
import { createVehicleCourse } from '../src/engine/vehicleCourse.js'

let sim, course
function advance(count, controls = {}) {
  for (let i = 0; i < count; i++) sim.step(FIXED_STEP, controls)
  return sim.pose()
}

describe('vehicle proving ground', () => {
  beforeEach(async () => {
    sim = await createPhysics()
    course = createVehicleCourse(sim)
    advance(100)
  })
  afterEach(() => sim.dispose())

  it('keeps interpolated wheel circles on the bump, grade, crossing and bridge', () => {
    let peakPenetration = 0, contactSamples = 0
    const hub = new Vector3()
    for (let i = 0; i < 1000 && sim.pose().position.z < 75; i++) {
      sim.step(FIXED_STEP, { throttle: sim.pose().speed < 36 ? 0.75 : 0.05 })
      for (const alpha of [0, 0.5, 1]) {
        const pose = sim.pose(alpha)
        for (const w of pose.wheels) {
          if (!w.contact) continue
          hub.set(w.x, w.y, w.z).applyQuaternion(pose.quaternion).add(pose.position)
          const error = course.heightAt(hub.z) + w.radius - hub.y
          peakPenetration = Math.max(peakPenetration, error)
          contactSamples++
        }
      }
    }
    expect(sim.pose().position.z).toBeGreaterThan(75)
    expect(contactSamples).toBeGreaterThan(5000)
    expect(peakPenetration).toBeLessThan(0.012)
  })

  it('rests on its roof until recovered, clears velocity, stale impacts and the prompt', () => {
    sim.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true)
    sim.body.setTranslation({ x: 0, y: 1.15, z: 2 }, true)
    const flipped = advance(240)
    expect(flipped.recoveryReason).toBe('Overturned')
    expect(flipped.wheels.every(w => !w.contact)).toBe(true)
    const rest = flipped.position.clone()
    expect(rest.y).toBeGreaterThan(0.64)
    expect(advance(240).position.distanceTo(rest)).toBeLessThan(0.01)
    expect(new Vector3(0, 1, 0).applyQuaternion(sim.pose().quaternion).y).toBeLessThan(-0.9)
    const at = { position: { x: 0, y: 0.7, z: 2 }, yaw: 0 }
    expect(sim.canRecoverAt(at)).toBe(true)
    sim.reset(at)
    expect(sim.pose(0).events).toHaveLength(0)
    expect(sim.pose().recoveryReason).toBe('')
    expect(sim.pose().speed).toBe(0)
    expect(advance(90).wheels.every(w => w.contact)).toBe(true)
  })

  it('rejects recovery on a tree, inside a barrier and past the edge of a bridge', () => {
    const candidate = (x, z) => ({ position: { x, z, y: course.heightAt(z) + 0.7 }, yaw: 0 })
    expect(sim.canRecoverAt(candidate(4, 47))).toBe(false)
    expect(sim.canRecoverAt(candidate(0, 85))).toBe(false)
    expect(sim.canRecoverAt(candidate(4.2, 61))).toBe(false)
    expect(sim.canRecoverAt(candidate(0, 60))).toBe(true)
  })

  it('reports localized barrier impacts and stays quiet during sustained contact', () => {
    sim.reset({ position: { x: 0, z: 60, y: course.heightAt(60) + 0.65 }, yaw: 0 })
    const hits = []
    for (let i = 0; i < 550; i++) {
      const pose = advance(1, { throttle: 1 })
      for (const event of pose.events) if (event.type === 'impact' && event.other === course.barrier.handle) hits.push({ ...event, frame: i })
    }
    expect(hits.length).toBeGreaterThan(0)
    // A rebound and renewed approach under throttle can cause a second real hit.
    for (let i = 1; i < hits.length; i++) expect(hits[i].frame - hits[i - 1].frame).toBeGreaterThan(20)
    expect(hits.at(-1).frame).toBeLessThan(300)
    expect(hits[0].surface).toBe('metal')
    expect(hits[0].point.z).toBeCloseTo(85, 0)
    expect(sim.pose().position.z).toBeLessThan(85)
    expect(sim.pose().recoveryReason).toBe('Stuck')
  })

  it('selects three driving tunes and holds the selected manual gear', () => {
    const speeds = []
    for (const mode of ['Casual', 'Sport', 'Simulation']) {
      sim.reset()
      sim.setDrivingMode(mode)
      advance(90)
      speeds.push(advance(80, { throttle: 1, steer: 0.1 }).speed)
    }
    expect(speeds.every(s => s > 15)).toBe(true)
    expect(speeds[1]).toBeGreaterThan(speeds[0] + 1)
    sim.setAutomatic(false)
    sim.shiftGear(1)
    expect(advance(30).gear).toBe(2)
    sim.shiftGear(-1)
    expect(advance(1).gear).toBe(1)
    expect(advance(20, { shiftUp: true }).gear).toBe(2)
  })
})
