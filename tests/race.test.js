import { describe, it, expect } from 'vitest'
import { createTrack } from '../src/gameplay/track.js'
import { createRace, updateRace, standings, positionOf } from '../src/gameplay/race.js'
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
