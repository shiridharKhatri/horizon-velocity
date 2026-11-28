import { it, expect, vi } from 'vitest'
import { Input, deadZone } from '../src/engine/input.js'
it('filters thumbstick noise and maps full deflection', () => {
  expect(deadZone(0.06)).toBe(0)
  expect(deadZone(-1)).toBe(-1)
})
it('ramps keys, emits one-shot commands and clears controls on focus loss', () => {
  const target = new EventTarget(), action = vi.fn()
  const input = new Input(action,{},target)
  const key = (code, repeat=false) => target.dispatchEvent(Object.assign(new Event('keydown'),{code,repeat}))
  key('KeyW')
  expect(input.sample(1/60).throttle).toBeGreaterThan(0)
  expect(input.state.throttle).toBeLessThan(0.5)
  key('KeyR'); key('KeyR',true)
  expect(action).toHaveBeenCalledExactlyOnceWith('reset')
  target.dispatchEvent(new Event('blur'))
  expect(input.sample(1/60).throttle).toBe(0)
  input.dispose()
  key('KeyR')
  expect(action).toHaveBeenCalledTimes(1)
})
it('handles simultaneous keys, cancels opposite steering and recentres after release', () => {
  const target = new EventTarget()
  const input = new Input(() => {}, {}, target)
  const ev = (type, code) => target.dispatchEvent(Object.assign(new Event(type), { code }))
  const run = (seconds) => { let s; for (let t = 0; t < seconds; t += 1 / 60) s = input.sample(1 / 60); return s }
  ev('keydown', 'KeyW'); ev('keydown', 'KeyA'); ev('keydown', 'Space')
  let s = run(0.5)
  expect(s.throttle).toBeGreaterThan(0.95)
  expect(s.steer).toBeGreaterThan(0.95) // left is positive
  expect(s.handbrake).toBe(true)
  ev('keydown', 'KeyD') // both directions held: no steering
  expect(Math.abs(run(0.5).steer)).toBeLessThan(0.02)
  ev('keyup', 'KeyA'); ev('keyup', 'KeyD'); ev('keyup', 'Space')
  s = run(0.3)
  expect(Math.abs(s.steer)).toBeLessThan(0.02) // recentres within 0.3 s
  expect(s.throttle).toBeGreaterThan(0.95) // releasing other keys does not drop the throttle
  expect(s.handbrake).toBe(false)
  input.configure({ steeringSensitivity: 0.5 })
  ev('keydown', 'KeyD')
  expect(run(0.5).steer).toBeCloseTo(-0.5, 2) // sensitivity scales full lock
  ev('keyup', 'KeyD')
  // Brakes engage crisply and release quickly without dragging into throttle.
  ev('keydown', 'KeyS')
  expect(input.sample(1 / 60).brake).toBeGreaterThan(0.35)
  run(0.2)
  ev('keyup', 'KeyS')
  expect(run(0.08).brake).toBeLessThan(0.05)
  // Modifier key clears held keys so swallowed keyup cannot jam controls; non-binding configure preserves held keys.
  ev('keydown', 'KeyW')
  run(0.1)
  input.configure({ steeringSensitivity: 1 })
  expect(input.down.has('KeyW')).toBe(true)
  target.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyC', metaKey: true }))
  expect(input.down.has('KeyW')).toBe(false)
  input.dispose()
})
