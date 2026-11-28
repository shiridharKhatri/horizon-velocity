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
