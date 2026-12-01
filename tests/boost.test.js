import { expect, it } from 'vitest'
import { advanceBoost, createBoost } from '../src/gameplay/boost.js'

const tune = { power: .25, duration: 4 }

it('spools under throttle, consumes charge and stops when empty', () => {
  const state = createBoost()
  expect(advanceBoost(state, 1 / 60, true, true, false, tune)).toBe(0)
  expect(state.charge).toBe(1)
  expect(advanceBoost(state, .2, true, true, true, tune)).toBeGreaterThan(.15)
  expect(state.charge).toBeLessThan(1)
  for (let i = 0; i < 300; i++) advanceBoost(state, 1 / 60, true, true, true, tune)
  expect(state.charge).toBe(0)
  expect(advanceBoost(state, 1 / 60, true, true, true, tune)).toBe(0)
})

it('recharges only after release and respects disabled boost', () => {
  const state = createBoost()
  expect(advanceBoost(state, 1 / 60, false, true, true, tune)).toBe(0)
  advanceBoost(state, 1, true, true, true, tune)
  const charge = state.charge
  advanceBoost(state, 1, true, false, false, tune)
  expect(state.charge).toBe(charge)
  advanceBoost(state, 1.1, true, false, false, tune)
  expect(state.charge).toBeGreaterThan(charge)
})
