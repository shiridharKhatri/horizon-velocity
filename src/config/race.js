// Fictional race tuning. Distances in metres, speeds in m/s, times in seconds.
export const circuit = Object.freeze({
  name: 'Alpine Circuit',
  laps: 3,
  countdown: 3,
  // Grid slots ahead of the player's spawn: distance along the route and lane offset.
  grid: [{ s: 26, lane: -2.4 }, { s: 18, lane: 2.4 }, { s: 10, lane: -2.4 }]
})

export const rivals = Object.freeze([
  // pace scales the difficulty skill so the rivals spread out instead of driving in formation.
  { id: 'rival-1', name: 'M. Arden', paint: '#1d3b5c', pace: 1 },
  { id: 'rival-2', name: 'K. Vasari', paint: '#7a1d17', pace: 0.97 },
  { id: 'rival-3', name: 'L. Okafor', paint: '#2f3a2c', pace: 0.94 }
])

export const difficulties = Object.freeze({
  Easy: { skill: 0.8 },
  Medium: { skill: 0.9 },
  Hard: { skill: 1 }
})

export const driver = Object.freeze({
  topSpeed: 64, // about 230 km/h at skill 1
  acceleration: 6.2,
  braking: 9,
  lateralGrip: 9.5,
  laneLimit: 3.2,
  overtakeLane: 2.6,
  rideHeight: 0.56
})
