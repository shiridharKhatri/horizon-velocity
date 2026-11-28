// Fictional mid-engine road car tune. SI units: metres, kg, newtons, seconds, radians.
// Targets (measured with `node scripts/probe-handling.mjs`): ~1.05 g steady cornering,
// 2–3° body roll per g, ~2° brake dive, 0–100 km/h around 3.5 s, ~34 m 100–0 braking.
export const handling = Object.freeze({
  massKg: 1480,
  inertia: { pitch: 2300, yaw: 2500, roll: 560 },
  centerOfMassY: -0.12, // relative to the chassis origin, which rides ~0.56 m above the road
  drivetrain: 'RWD',
  wheelRadius: 0.34,
  wheelHalfWidth: 0.13,
  track: 1.64,
  wheelbase: 2.65,
  frontWeight: 0.42, // static share of weight on the front axle (mid-engine)

  // Suspension, per corner
  rest: 0.31, // spring length at full extension
  travel: 0.16,
  spring: 44000, // N/m
  bump: 3600, // N·s/m damping while compressing
  rebound: 5200, // N·s/m damping while extending
  antiRollFront: 19000, // N/m per metre of left/right compression difference
  antiRollRear: 10500, // balanced bar keeps turn-in crisp without tail-happiness

  // Tyres (simplified Pacejka)
  grip: 1.1, // peak friction coefficient on dry asphalt
  rearGrip: 1.05, // slightly wider rear tyres
  tyreB: 9.5, // stiffness: peak lateral force near 8° slip
  tyreC: 1.75,
  tyreE: 0.6,
  loadSensitivity: 0.2, // grip lost per extra static load
  rollingResistance: 0.014,

  // Powertrain
  torqueCurve: [[1000, 330], [3000, 440], [5500, 540], [7000, 560], [8200, 520], [9000, 470]], // rpm → N·m
  gearRatios: [3.08, 2.19, 1.63, 1.29, 1.03, 0.84, 0.69],
  reverseRatio: 2.9,
  finalDrive: 3.9,
  drivelineEfficiency: 0.88,
  idle: 900,
  redline: 9000,
  upshiftRpm: 8500,
  downshiftRpm: 4200,
  shiftTime: 0.16,

  // Brakes
  brakeForce: 23500, // total N at full pedal, before tyre limits
  brakeBias: 0.66, // share on the front axle
  handbrakeForce: 11000,

  // Steering
  maxSteering: 0.56, // wheel angle at full lock (rad)
  minSteering: 0.11, // full-input wheel angle at high speed, near the grip limit
  steeringFalloff: 15, // m/s; lock = max / (1 + (v / falloff)^2)
  steeringRate: 4.5, // rad/s the wheels can turn

  // Aerodynamics
  dragArea: 0.82, // Cd·A in m²
  liftArea: 0.55, // Cl·A in m² (downforce)

  // Driver aids, 0 = off, 1 = full
  tractionAssist: 0.8,
  stabilityAssist: 0.5
})

export const drivingModes = Object.freeze({
  Casual: { power: 0.8, steering: 0.96, traction: 1.2, stability: 1.5 },
  Sport: { power: 1, steering: 1, traction: 1, stability: 1 },
  Simulation: { power: 1, steering: 1, traction: 0.18, stability: 0.15 }
})

const positive = ['wheelHalfWidth', 'massKg', 'wheelRadius', 'track', 'wheelbase', 'rest', 'travel', 'spring', 'bump', 'rebound',
  'grip', 'tyreB', 'tyreC', 'finalDrive', 'idle', 'redline', 'upshiftRpm', 'downshiftRpm', 'brakeForce',
  'maxSteering', 'minSteering', 'steeringRate', 'steeringFalloff', 'rearGrip', 'dragArea', 'reverseRatio', 'drivelineEfficiency']
const unit = ['tractionAssist', 'stabilityAssist', 'frontWeight', 'brakeBias', 'loadSensitivity']

export function validateHandling(config) {
  if (!config) return false
  const finite = v => Number.isFinite(v)
  return positive.every(key => finite(config[key]) && config[key] > 0) &&
    unit.every(key => finite(config[key]) && config[key] >= 0 && config[key] <= 1) &&
    ['centerOfMassY', 'antiRollFront', 'antiRollRear', 'liftArea', 'handbrakeForce', 'shiftTime', 'tyreE', 'rollingResistance']
      .every(key => finite(config[key])) &&
    ['pitch', 'yaw', 'roll'].every(axis => finite(config.inertia?.[axis]) && config.inertia[axis] > 0) &&
    ['FWD', 'RWD', 'AWD'].includes(config.drivetrain) &&
    Array.isArray(config.gearRatios) && config.gearRatios.length > 0 &&
    config.gearRatios.every(ratio => finite(ratio) && ratio > 0) &&
    Array.isArray(config.torqueCurve) && config.torqueCurve.length > 1 &&
    config.torqueCurve.every(p => Array.isArray(p) && finite(p[0]) && finite(p[1]) && p[1] >= 0) &&
    config.upshiftRpm <= config.redline && config.downshiftRpm < config.upshiftRpm
}
