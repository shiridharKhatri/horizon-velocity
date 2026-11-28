import { describe, it, expect } from 'vitest'
import { createTrack } from '../src/gameplay/track.js'
import { createRace, updateRace, standings, positionOf } from '../src/gameplay/race.js'
import { createDriver, drive } from '../src/gameplay/opponents.js'
import { checkpoints } from '../src/state.js'

const radius = 100
const circle = Array.from({ length: 361 }, (_, i) => {
  const a = (i / 360) * Math.PI * 2
  return { x: Math.cos(a) * radius, y: 0, z: Math.sin(a) * radius }
})
const track = createTrack(circle)
const gates = checkpoints(circle.slice(0, 360))

describe('track', () => {
  it('measures, samples and projects a closed loop', () => {
    expect(track.length).toBeCloseTo(2 * Math.PI * radius, 0)
    const p = track.sample(track.length / 4)
    expect(p.x).toBeCloseTo(0, 0)
    expect(p.z).toBeCloseTo(radius, 0)
    expect(track.project(p.x * 1.03, p.z * 1.03)).toBeCloseTo(track.length / 4, 0)
    expect(Math.abs(track.curvature(50))).toBeCloseTo(1 / radius, 3)
    expect(track.delta(track.length - 5, 5)).toBeCloseTo(10, 5)
  })
})

describe('race', () => {
  const lap = race => {
    for (const g of gates) updateRace(race, 1, { player: g })
  }
  it('holds the start until the countdown ends', () => {
    const race = createRace({ gates, laps: 1, countdown: 3 })
    expect(updateRace(race, 2, { player: gates[0] })).toEqual([])
    expect(race.racers.player.next).toBe(0)
    expect(updateRace(race, 1.1, {})).toEqual([{ type: 'go' }])
    expect(race.phase).toBe('running')
  })
  it('counts laps only through gates in order', () => {
    const race = createRace({ gates, laps: 2 })
    updateRace(race, 1, { player: gates[5] })
    expect(race.racers.player.next).toBe(0)
    lap(race)
    expect(race.racers.player.lap).toBe(1)
    expect(race.racers.player.lapTimes).toEqual([13])
    lap(race)
    expect(race.racers.player.finish).toBe(25)
    expect(race.phase).toBe('finished')
  })
  it('ranks by finish, then progress, then distance to next gate', () => {
    const race = createRace({ gates, laps: 1, ids: ['player', 'a', 'b'] })
    updateRace(race, 1, { player: gates[0], a: gates[0], b: { x: 0, z: 0 } })
    updateRace(race, 1, { player: gates[1], a: { x: gates[1].x + 20, z: gates[1].z } })
    expect(standings(race).map(r => r.id)).toEqual(['player', 'a', 'b'])
    expect(positionOf(race, 'b')).toBe(3)
  })
})

describe('AI driver', () => {
  it('accelerates, follows the loop and slows for a car ahead', () => {
    const d = createDriver({ id: 'a', s: 0, skill: 1 })
    for (let i = 0; i < 600; i++) drive(d, 1 / 60, track, [d])
    expect(d.v).toBeGreaterThan(20)
    // Grip-limited: v^2 / r must stay near the configured lateral grip.
    expect(d.v * d.v / radius).toBeLessThan(10.5)
    const free = d.v
    const wall = { id: 'b', s: track.wrap(d.s + 8), lane: 0, v: 0 }
    const left = { id: 'c', s: track.wrap(d.s + 6), lane: 2.6, v: 0 }
    const right = { id: 'e', s: track.wrap(d.s + 6), lane: -2.6, v: 0 }
    drive(d, 1 / 60, track, [d, wall, left, right])
    expect(d.v).toBeLessThan(free)
  })
  it('moves to a clear lane to overtake', () => {
    const d = createDriver({ id: 'a', s: 0, lane: 0, skill: 1 })
    d.v = 20
    const slow = { id: 'b', s: 10, lane: 0, v: 10 }
    for (let i = 0; i < 60; i++) drive(d, 1 / 60, track, [d, slow])
    expect(Math.abs(d.lane)).toBeGreaterThan(1.5)
  })
  it('recovers when held stationary', () => {
    const d = createDriver({ id: 'a', s: 0, skill: 1 })
    const block = [d, { id: 'b', s: 5, lane: 0, v: 0 }, { id: 'c', s: 5, lane: 2.6, v: 0 }, { id: 'e', s: 5, lane: -2.6, v: 0 }]
    for (let i = 0; i < 60 * 4; i++) drive(d, 1 / 60, track, block)
    expect(d.ghost).toBeGreaterThan(0)
  })
})
