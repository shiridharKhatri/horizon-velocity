import { driver as tune } from '../config/race.js'

/**
 * Simplified AI driver. It moves along the track's arc length rather than
 * running a full vehicle simulation, which keeps three rivals cheap.
 */
export function createDriver({ id, s = 0, lane = 0, skill = 1 }) {
  return { id, s, lane, base: lane, target: lane, v: 0, skill, steer: 0, braking: false, stuck: 0, ghost: 0 }
}

function lookaheadSpeed(d, track) {
  const grip = tune.lateralGrip * d.skill
  let limit = tune.topSpeed * d.skill
  for (let ahead = 0; ahead < 30 + d.v * 1.8; ahead += 6) {
    const k = Math.abs(track.curvature(d.s + ahead)) || 1e-5
    const corner = Math.sqrt(grip / k)
    // Fastest speed now that can still brake down to the corner speed in time.
    limit = Math.min(limit, Math.sqrt(corner * corner + 2 * tune.braking * ahead))
  }
  return limit
}

/**
 * Advance one driver. racers: every car on track as {id, s, lane, v}.
 * Handles speed planning, following, overtaking and stuck recovery.
 */
export function drive(d, dt, track, racers) {
  let target = lookaheadSpeed(d, track)
  let blocker = null, blockGap = Infinity, nearby = false
  for (const r of racers) {
    if (r.id === d.id) continue
    const gap = track.delta(d.s, r.s)
    if (Math.abs(gap) < 30) nearby = true
    if (gap > 0 && gap < 16 && Math.abs(r.lane - d.lane) < 2.3 && gap < blockGap) { blocker = r; blockGap = gap }
  }
  if (blocker && d.ghost <= 0) {
    const side = d.lane > blocker.lane ? 1 : d.lane < blocker.lane ? -1 : (d.base >= 0 ? 1 : -1)
    let chosen = null
    for (const lane of [side * tune.overtakeLane, -side * tune.overtakeLane]) {
      const clear = racers.every(r => r.id === d.id || Math.abs(track.delta(d.s, r.s)) > 12 || Math.abs(r.lane - lane) > 2.3)
      if (clear) { chosen = lane; break }
    }
    if (chosen !== null) d.target = chosen
    else target = Math.min(target, Math.max(0, blocker.v - 0.5))
  } else if (!nearby) d.target = d.base

  if (d.v < target) d.v = Math.min(target, d.v + tune.acceleration * d.skill * (1 - 0.5 * d.v / tune.topSpeed) * dt)
  else d.v = Math.max(target, d.v - tune.braking * dt)
  d.braking = target < d.v - 0.5

  const previousLane = d.lane
  d.lane += (d.target - d.lane) * Math.min(1, dt * 1.6)
  d.lane = Math.max(-tune.laneLimit, Math.min(tune.laneLimit, d.lane))
  d.s = track.wrap(d.s + d.v * dt)
  const laneYaw = d.v > 1 ? Math.atan2(d.lane - previousLane, d.v * dt) : 0
  d.steer = Math.max(-0.5, Math.min(0.5, Math.atan(track.curvature(d.s) * 2.6) + laneYaw))

  // Stuck recovery: if held almost stationary, ignore traffic briefly to drive clear.
  d.ghost = Math.max(0, d.ghost - dt)
  d.stuck = d.v < 2 ? d.stuck + dt : 0
  if (d.stuck > 3) { d.ghost = 2; d.stuck = 0 }
  return d
}
