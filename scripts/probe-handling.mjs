// Headless handling probe: prints measurable driving metrics for the current tune.
// Usage: node scripts/probe-handling.mjs
import RAPIER from '@dimforge/rapier3d-compat'
import { createPhysics, FIXED_STEP } from '../src/engine/physics.js'

async function rig() {
  const sim = await createPhysics()
  sim.world.createCollider(RAPIER.ColliderDesc.cuboid(4000, 1, 4000).setTranslation(0, -1, 0).setFriction(0.9))
  return sim
}
const kmh = sim => sim.pose().speed
const run = (sim, frames, input) => { for (let i = 0; i < frames; i++) sim.step(FIXED_STEP, input) }
const euler = q => {
  const roll = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.z * q.z + q.x * q.x))
  const pitch = Math.asin(Math.max(-1, Math.min(1, 2 * (q.w * q.x - q.y * q.z))))
  return { roll: roll * 57.3, pitch: pitch * 57.3 }
}
const out = {}
{ // launch and top speed
  const sim = await rig(); run(sim, 120, {})
  let t = 0
  while (kmh(sim) < 100 && t < 20) { run(sim, 1, { throttle: 1 }); t += FIXED_STEP }
  out['0-100 km/h (s)'] = +t.toFixed(2)
  let pitch = 0
  for (let i = 0; i < 60 * 40; i++) { run(sim, 1, { throttle: 1 }); if (i < 60) pitch = Math.min(pitch, euler(sim.pose().quaternion).pitch) }
  out['top speed after 40 s (km/h)'] = Math.round(kmh(sim))
  sim.dispose()
}
{ // braking
  const sim = await rig(); run(sim, 120, {})
  for (let i = 0; i < 1200 && kmh(sim) < 100; i++) run(sim, 1, { throttle: 1 })
  const z0 = sim.pose().position.z; let maxPitch = 0
  for (let i = 0; i < 1200 && kmh(sim) > 0.5; i++) { run(sim, 1, { brake: 1 }); maxPitch = Math.max(maxPitch, Math.abs(euler(sim.pose().quaternion).pitch)); if (sim.pose().gear === 'R') break }
  out['100-0 braking distance (m)'] = +(sim.pose().position.z - z0).toFixed(1)
  out['brake dive (deg)'] = +maxPitch.toFixed(2)
  sim.dispose()
}
for (const speed of [60, 100, 150]) for (const steer of [0.3, 1]) { // steady-state cornering
  const sim = await rig(); run(sim, 120, {})
  for (let i = 0; i < 2400 && kmh(sim) < speed; i++) run(sim, 1, { throttle: 1 })
  let throttle = 0.3, lat = 0, yaw = 0, roll = 0, slip = 0
  let latSum = 0, latN = 0, prev = null
  for (let i = 0; i < 300; i++) {
    throttle = Math.max(0, Math.min(1, throttle + (speed - kmh(sim)) * 0.02))
    run(sim, 1, { throttle, steer })
    const lv = sim.body.linvel()
    if (prev && i >= 240) {
      // Lateral acceleration from the change in velocity, perpendicular to travel.
      const ax = (lv.x - prev.x) / FIXED_STEP, az = (lv.z - prev.z) / FIXED_STEP, sp = Math.hypot(lv.x, lv.z)
      latSum += Math.abs((ax * -lv.z + az * lv.x) / sp); latN++
    }
    prev = { x: lv.x, z: lv.z }
  }
  const v = sim.body.linvel(), w = sim.body.angvel()
  const q = sim.pose().quaternion
  const fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y)
  const vh = Math.hypot(v.x, v.z)
  slip = Math.acos(Math.max(-1, Math.min(1, (v.x * fx + v.z * fz) / (vh * Math.hypot(fx, fz))))) * 57.3
  yaw = w.y * 57.3; lat = latSum / latN / 9.81; roll = euler(q).roll
  out[`corner ${speed} km/h steer ${steer}`] = `now ${Math.round(kmh(sim))} km/h, ${lat.toFixed(2)} g, yaw ${yaw.toFixed(1)} deg/s, slip ${slip.toFixed(1)} deg, roll ${roll.toFixed(1)} deg`
  sim.dispose()
}
{ // settle after drop
  const sim = await rig()
  const ys = []; for (let i = 0; i < 180; i++) { run(sim, 1, {}); ys.push(sim.pose().position.y) }
  let crossings = 0; const rest = ys.at(-1)
  for (let i = 31; i < ys.length; i++) if ((ys[i] - rest) * (ys[i - 1] - rest) < 0 && Math.abs(ys[i]-rest) + Math.abs(ys[i-1]-rest) > 0.002) crossings++
  out['spring oscillations after drop'] = crossings
  out['ride height (m)'] = +rest.toFixed(3)
  sim.dispose()
}
console.table(out)
