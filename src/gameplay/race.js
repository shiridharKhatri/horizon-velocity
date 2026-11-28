import { crossed } from '../state.js'

/**
 * Ordered-checkpoint race. Only the next gate counts, so skipping part of the
 * route cannot complete a lap. The last gate sits on the start/finish line.
 */
export function createRace({ gates, laps = 1, ids = ['player'], countdown = 0, kind = 'trial' }) {
  if (!gates?.length) throw new Error('Race needs at least one gate')
  const racers = {}
  for (const id of ids) racers[id] = { id, lap: 0, next: 0, dist: Infinity, finish: null, lapTimes: [], lapStart: 0 }
  return { kind, gates, laps, racers, time: 0, countdown, phase: countdown > 0 ? 'countdown' : 'running' }
}

/** Advance by dt with racer positions {id: {x,z}}. Returns events: go, lap, finish. */
export function updateRace(race, dt, positions) {
  const events = []
  if (race.phase === 'countdown') {
    race.countdown -= dt
    if (race.countdown <= 0) {
      race.countdown = 0
      race.phase = 'running'
      events.push({ type: 'go' })
    }
    return events
  }
  if (race.phase !== 'running') return events
  race.time += dt
  for (const id in positions) {
    const r = race.racers[id]
    if (!r || r.finish !== null) continue
    const p = positions[id], gate = race.gates[r.next]
    r.dist = Math.hypot(p.x - gate.x, p.z - gate.z)
    if (!crossed(p, gate)) continue
    r.next++
    if (r.next < race.gates.length) continue
    r.next = 0
    r.lap++
    r.lapTimes.push(race.time - r.lapStart)
    r.lapStart = race.time
    if (r.lap >= race.laps) {
      r.finish = race.time
      events.push({ type: 'finish', id, time: race.time })
    } else events.push({ type: 'lap', id, lap: r.lap })
  }
  if (race.racers.player && race.racers.player.finish !== null) race.phase = 'finished'
  return events
}

/** Racers ordered by finish time, then by laps and gates completed, then distance to the next gate. */
export function standings(race) {
  const g = race.gates.length
  return Object.values(race.racers).sort((a, b) => {
    if (a.finish !== null || b.finish !== null) {
      if (a.finish === null) return 1
      if (b.finish === null) return -1
      return a.finish - b.finish
    }
    return (b.lap * g + b.next) - (a.lap * g + a.next) || a.dist - b.dist
  })
}

export function positionOf(race, id) {
  return standings(race).findIndex(r => r.id === id) + 1
}
