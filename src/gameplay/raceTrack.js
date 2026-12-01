import { createTrack } from './track.js'

// Racing on a closed circuit, shared by the game and the multiplayer server (no three.js).
//
// Gates are lines across the road at even distances; the last one is the start/finish line.
// A gate counts when a car's path between two position samples crosses its line in the
// forward direction, within the road's width. Testing the path (not a radius around a point)
// works at any speed and sample rate, so a lap cannot be missed at 300 km/h or faked by
// touching a gate from the side. Gates must be crossed in order.

/** Gates for a circuit route: [{i, s, x, y, z, tx, tz, half}], the last on the start line. */
export function buildGates(route, count, halfWidth) {
  const track = createTrack(route)
  const gates = []
  for (let i = 0; i < count; i++) {
    const s = track.length * (i + 1) / count
    const p = track.sample(s % track.length)
    const d = Math.hypot(p.tx, p.tz) || 1
    gates.push({ i, s, x: p.x, y: p.y, z: p.z, tx: p.tx / d, tz: p.tz / d, half: halfWidth })
  }
  return { track, gates }
}

/** Grid position for slot 0..n: two staggered columns behind the start line. */
export function gridSlot(track, slot) {
  const row = Math.floor(slot / 2), lane = slot % 2 ? -3 : 3
  const p = track.lanePoint(track.length - 12 - row * 9 - (slot % 2) * 4, lane)
  return { x: p.x, y: p.y, z: p.z, yaw: p.yaw }
}

/**
 * Where along a->b the path crosses the gate line going forward (0..1), or -1.
 * a, b: {x, z}. The crossing point must lie within the gate's half-width of its centre.
 */
export function crossing(gate, a, b) {
  const da = (a.x - gate.x) * gate.tx + (a.z - gate.z) * gate.tz
  const db = (b.x - gate.x) * gate.tx + (b.z - gate.z) * gate.tz
  if (!(da < 0 && db >= 0)) return -1
  const f = da / (da - db)
  const x = a.x + (b.x - a.x) * f, z = a.z + (b.z - a.z) * f
  // Lateral offset from the gate centre (along the normal of the travel direction).
  const lateral = Math.abs((x - gate.x) * gate.tz - (z - gate.z) * gate.tx)
  return lateral <= gate.half ? f : -1
}

/** Fastest plausible movement between two samples (m/s): faster means a reset or a teleport. */
export const maxSpeed = 140

/** Race progress for a set of drivers; the server runs it, the game mirrors it for display. */
export function createRaceState({ gates, laps, ids }) {
  const racers = {}
  for (const id of ids) racers[id] = { id, lap: 0, next: 0, finish: null, lapTimes: [], lapStart: 0, dist: Infinity, last: null }
  return { gates, laps, racers }
}

/**
 * Feed one position sample for a driver at race time t (s since GO). `cut` changes when the
 * car was reset or teleported: the path between those samples is not checked.
 * Returns events: {type:'gate'|'lap'|'finish', id, ...}.
 */
export function advance(race, id, p, t, cut) {
  const r = race.racers[id]
  if (!r || r.finish !== null) return []
  const events = []
  const prev = r.last
  r.last = { x: p.x, z: p.z, t, cut }
  const gate = race.gates[r.next]
  r.dist = Math.hypot(p.x - gate.x, p.z - gate.z)
  if (!prev || prev.cut !== cut || t <= prev.t) return events
  const travelled = Math.hypot(p.x - prev.x, p.z - prev.z)
  if (travelled / (t - prev.t) > maxSpeed) return events
  const f = crossing(gate, prev, p)
  if (f < 0) return events
  const at = prev.t + (t - prev.t) * f
  r.next++
  events.push({ type: 'gate', id, gate: gate.i })
  if (r.next < race.gates.length) return events
  r.next = 0
  r.lap++
  r.lapTimes.push(+(at - r.lapStart).toFixed(3))
  r.lapStart = at
  if (r.lap >= race.laps) {
    r.finish = +at.toFixed(3)
    events.push({ type: 'finish', id, time: r.finish })
  } else events.push({ type: 'lap', id, lap: r.lap })
  return events
}

/** Drivers in race order: finished by time, then laps and gates done, then distance to go. */
export function order(race) {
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
