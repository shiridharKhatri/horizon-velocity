import RAPIER from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { drivingModes, handling, validateHandling } from '../config/handling.js'

let initialized
export const FIXED_STEP = 1 / 60
const zero = { x: 0, y: 0, z: 0 }
const AIR = 1.225
const G = 9.81
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

/** Engine torque (N·m) at rpm, linear between curve points. */
export function engineTorque(curve, rpm) {
  if (rpm <= curve[0][0]) return curve[0][1]
  for (let i = 1; i < curve.length; i++) {
    const [r1, t1] = curve[i], [r0, t0] = curve[i - 1]
    if (rpm <= r1) return t0 + (t1 - t0) * (rpm - r0) / (r1 - r0)
  }
  return curve[curve.length - 1][1]
}

/** Simplified Pacejka "magic formula", normalised to a peak of 1. */
export function tyreCurve(slip, B, C, E) {
  const x = B * slip
  return Math.sin(C * Math.atan(x - E * (x - Math.atan(x))))
}

/**
 * Raycast-suspension vehicle on a Rapier rigid body. Springs, dampers, anti-roll
 * bars and tyre forces are applied at each contact patch, so weight transfer,
 * body roll, understeer, oversteer and slides come out of the simulation.
 */
export async function createPhysics(options = {}) {
  const cfg = { ...handling, ...options.handling }
  if (!validateHandling(cfg)) throw new Error('Invalid vehicle handling configuration')
  await (initialized ??= RAPIER.init().catch(error => { initialized = null; throw error }))
  const world = new RAPIER.World({ x: 0, y: -G, z: 0 })
  world.timestep = FIXED_STEP
  const spawn = options.spawn ?? { x: 0, y: 0.8, z: 0 }
  const yaw = options.yaw ?? 0
  const orientation = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(spawn.x, spawn.y, spawn.z).setRotation(orientation)
    .setAdditionalMassProperties(cfg.massKg, { x: 0, y: cfg.centerOfMassY, z: (cfg.frontWeight - 0.5) * cfg.wheelbase },
      { x: cfg.inertia.pitch, y: cfg.inertia.yaw, z: cfg.inertia.roll }, { x: 0, y: 0, z: 0, w: 1 })
    .setCcdEnabled(true).setCanSleep(false).setAngularDamping(0.05).setLinearDamping(0))
  // A single convex envelope includes the bumper and the raised cabin. The old
  // low box stopped at the beltline, leaving an overturned roof inside the road.
  const hull = []
  for (const [z, halfWidth, y] of [[-2.09, 0.76, 0.08], [-1.55, 0.96, 0.18],
    [-0.62, 0.69, 0.66], [0.12, 0.70, 0.67], [1.12, 0.92, 0.18], [2.42, 0.73, -0.03]]) {
    for (const side of [-1, 1]) hull.push(side * halfWidth, y, z, side * halfWidth, -0.32, z)
  }
  const chassis = world.createCollider(RAPIER.ColliderDesc.convexHull(new Float32Array(hull))
    .setDensity(0).setFriction(0.55).setRestitution(0.03)
    .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS | RAPIER.ActiveEvents.COLLISION_EVENTS)
    .setContactForceEventThreshold(cfg.massKg * 12), body)
  const events = new RAPIER.EventQueue(true)

  const mountY = 0.03
  const staticLoad = cfg.massKg * G
  const wheels = []
  for (let i = 0; i < 4; i++) {
    const front = i < 2
    wheels.push({
      // Public state read by the renderer.
      x: (i % 2 ? -1 : 1) * cfg.track / 2, y: mountY - cfg.rest, z: (front ? 1 : -1) * cfg.wheelbase / 2,
      rotation: 0, steering: 0, contact: false, slip: 0, load: 0, radius: cfg.wheelRadius,
      // Internal state.
      front, length: cfg.rest, compression: 0, compressionRate: 0, bar: 0, spin: 0,
      hit: new Vector3(), normal: { x: 0, y: 1, z: 0 },
      mount: new Vector3((i % 2 ? -1 : 1) * cfg.track / 2, mountY, (front ? 1 : -1) * cfg.wheelbase / 2),
      driven: cfg.drivetrain === 'AWD' || (cfg.drivetrain === 'FWD') === front,
      static: staticLoad * (front ? cfg.frontWeight : 1 - cfg.frontWeight) / 2
    })
  }
  const drivenCount = wheels.filter(w => w.driven).length

  const previous = new Vector3().copy(spawn), current = previous.clone()
  const oldQ = new Quaternion().copy(orientation), currentQ = oldQ.clone()
  // events: collisions this step. impact = {type, point, normal (world, pointing into the car), severity m/s};
  // hit = {type, handle} when the chassis enters a sensor (a breakable prop).
  const renderedWheels = wheels.map(w => ({ ...w }))
  const result = { position: current.clone(), quaternion: currentQ.clone(), speed: 0, gear: 1, rpm: cfg.idle, wheels: renderedWheels, slip: 0, events: [], recoveryReason: '', scrape: null }
  const before = new Vector3(), after = new Vector3()
  let damage = 0
  // Scratch objects, reused every step.
  const up = new Vector3(), fwd = new Vector3(), right = new Vector3(), origin = new Vector3()
  const wheelFwd = new Vector3(), wheelSide = new Vector3(), pointVel = new Vector3(), force = new Vector3()
  const linvel = new Vector3(), angvel = new Vector3(), torque = new Vector3(), com = new Vector3(), patch = new Vector3()
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })
  const impulse = { x: 0, y: 0, z: 0 }, point = { x: 0, y: 0, z: 0 }

  let lastRearSlip = 0, gear = 0, reverse = false, shiftTimer = 0, rpm = cfg.idle, steerAngle = 0, disposed = false

  let mode = drivingModes.Casual, automatic = true, assistance = true, lastShiftUp = false, lastShiftDown = false
  let invertedTime = 0, stalledTime = 0, scraping = false
  const impactedContacts = new Set()
  const bodyRotation = new Quaternion(), axle = new Vector3(), hitNormal = new Vector3()
  const probeOrigin = new Vector3(), worldUp = new Vector3(0, 1, 0)
  const clearance = new RAPIER.Cuboid(0.99, 0.48, 2.30)
  const isSolidSupport = c => !['wood', 'metal', 'stone', 'building'].includes(c.surface)

  function canRecoverAt(at) {
    if (!at || !Number.isFinite(at.yaw) || !['x', 'y', 'z'].every(k => Number.isFinite(at.position?.[k]))) return false
    bodyRotation.setFromAxisAngle(worldUp, at.yaw)
    probeOrigin.set(0, 0.19, 0.16).applyQuaternion(bodyRotation).add(at.position)
    const filter = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS
    if (world.intersectionWithShape(probeOrigin, bodyRotation, clearance, filter, undefined, undefined, body)) return false
    for (const w of wheels) {
      probeOrigin.copy(w.mount).applyQuaternion(bodyRotation).add(at.position)
      Object.assign(ray.origin, probeOrigin)
      Object.assign(ray.dir, { x: 0, y: -1, z: 0 })
      const hit = world.castRayAndGetNormal(ray, 1.8, true, filter, undefined, undefined, body)
      if (!hit || hit.normal.y < 0.85 || hit.timeOfImpact < cfg.wheelRadius || !isSolidSupport(hit.collider)) return false
    }
    return true
  }

  function reset(at) {
    const position = at?.position ?? spawn
    const rotation = at ? { x: 0, y: Math.sin(at.yaw / 2), z: 0, w: Math.cos(at.yaw / 2) } : orientation
    body.setTranslation(position, true)
    body.setRotation(rotation, true)
    body.setLinvel(zero, true)
    body.setAngvel(zero, true)
    body.resetForces(true)
    body.resetTorques(true)
    current.copy(position); previous.copy(position)
    currentQ.copy(rotation); oldQ.copy(rotation)
    gear = 0; reverse = false; shiftTimer = 0; rpm = cfg.idle; steerAngle = 0
    result.events.length = 0
    result.recoveryReason = ''
    impactedContacts.clear()
    invertedTime = stalledTime = lastRearSlip = damage = 0
    scraping = false; body.setLinearDamping(0); body.setAngularDamping(0.05)
    lastShiftUp = lastShiftDown = false
    result.speed = 0; result.gear = 1; result.rpm = cfg.idle; result.slip = 0
    for (const w of wheels) Object.assign(w, { rotation: 0, steering: 0, contact: false, slip: 0, load: 0, radius: cfg.wheelRadius, spin: 0,
      length: cfg.rest, compression: 0, compressionRate: 0, y: mountY - cfg.rest, priorY: mountY - cfg.rest, priorRotation: 0, priorSteering: 0 })
  }

  function shiftGear(direction) {
    if (automatic || reverse) return
    const next = clamp(gear + Math.sign(direction), 0, cfg.gearRatios.length - 1)
    if (Number.isFinite(next) && gear !== next) { gear = next; shiftTimer = cfg.shiftTime }
  }

  function addImpulse(f, at, dt) {
    impulse.x = f.x * dt; impulse.y = f.y * dt; impulse.z = f.z * dt
    point.x = at.x; point.y = at.y; point.z = at.z
    body.applyImpulseAtPoint(impulse, point, true)
  }

  // The rolling circle is tangent to the hit plane. Simply subtracting a
  // radius from an oblique ray leaves the tyre inside slopes and cambers.
  function traceWheel(w, orientation, position) {
    origin.copy(w.mount).applyQuaternion(orientation).add(position)
    Object.assign(ray.origin, origin)
    ray.dir.x = -up.x; ray.dir.y = -up.y; ray.dir.z = -up.z
    if (up.y <= 0.18) return false
    const hit = world.castRayAndGetNormal(ray, cfg.rest + cfg.wheelRadius * 1.8, true,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, body)
    if (!hit || hit.normal.y < 0.35 || !isSolidSupport(hit.collider)) return false
    hitNormal.copy(hit.normal)
    const alignment = hitNormal.dot(up)
    if (alignment < 0.55) return false
    axle.set(Math.cos(w.steering), 0, -Math.sin(w.steering)).applyQuaternion(orientation)
    const camber = hitNormal.dot(axle)
    const extent = cfg.wheelRadius * Math.sqrt(Math.max(0, 1 - camber * camber))
      + cfg.wheelHalfWidth * Math.abs(camber)
    w.surfaceLength = hit.timeOfImpact - extent / alignment
    if (w.surfaceLength > cfg.rest) return false
    w.normal = hit.normal
    w.hit.copy(origin).addScaledVector(up, -hit.timeOfImpact)
    return true
  }

  // Called before every fixed physics step (buoyancy and other per-step forces).
  const stepHooks = new Set()
  function step(dt, input = {}, grip = 1) {
    previous.copy(current); oldQ.copy(currentQ)
    const q = body.rotation()
    currentQ.set(q.x, q.y, q.z, q.w)
    up.set(0, 1, 0).applyQuaternion(currentQ)
    fwd.set(0, 0, 1).applyQuaternion(currentQ)
    right.set(-1, 0, 0).applyQuaternion(currentQ)
    linvel.copy(body.linvel()); angvel.copy(body.angvel())
    const t = body.translation()
    com.copy(body.worldCom())
    const forwardSpeed = linvel.dot(fwd)
    const speed = Math.abs(forwardSpeed)

    const throttleIn = input.throttle > 0.01 ? input.throttle : 0
    const brakeIn = input.brake > 0.01 ? input.brake : 0
    // Brake held at standstill selects reverse; throttle exits reverse even during slight rollback.
    if (!reverse && brakeIn > 0.05 && forwardSpeed < 0.25 && throttleIn < 0.05) reverse = true
    else if (reverse && (forwardSpeed > 0.5 || (throttleIn > 0.05 && forwardSpeed > -1.5))) reverse = false
    const pedal = (reverse ? brakeIn : throttleIn) * mode.power
    const service = reverse ? throttleIn : brakeIn

    // Steering: speed-sensitive lock with a rate limit; Ackermann split per wheel below.
    const lock = Math.max(cfg.minSteering, cfg.maxSteering / (1 + (speed / cfg.steeringFalloff) ** 2))
    const targetSteer = clamp(input.steer || 0, -1, 1) * lock * mode.steering
    steerAngle += clamp(targetSteer - steerAngle, -cfg.steeringRate * dt, cfg.steeringRate * dt)

    // Powertrain: automatic gearbox with shift interruption and a slipping clutch at launch.
    const ratio = reverse ? cfg.reverseRatio : cfg.gearRatios[gear]
    const wheelRpm = speed / cfg.wheelRadius * 60 / (2 * Math.PI)
    const coupled = wheelRpm * ratio * cfg.finalDrive
    rpm = Math.max(cfg.idle + pedal * 2600 * clamp(1 - speed / 6, 0, 1), coupled)
    shiftTimer = Math.max(0, shiftTimer - dt)
    if (!automatic && !reverse) {
      if (input.shiftUp && !lastShiftUp) shiftGear(1)
      if (input.shiftDown && !lastShiftDown) shiftGear(-1)
    }
    lastShiftUp = Boolean(input.shiftUp)
    lastShiftDown = Boolean(input.shiftDown)
    if (automatic && !reverse && shiftTimer === 0) {
      if (rpm > cfg.upshiftRpm && gear < cfg.gearRatios.length - 1) { gear++; shiftTimer = cfg.shiftTime }
      else if (gear > 0 && coupled < cfg.downshiftRpm * (pedal > 0.6 ? 1.15 : 0.8) &&
        wheelRpm * cfg.gearRatios[gear - 1] * cfg.finalDrive < cfg.upshiftRpm * 0.92) { gear--; shiftTimer = cfg.shiftTime * 0.7 }
    }
    if (reverse) gear = 0
    rpm = Math.min(rpm, cfg.redline)
    const limiter = rpm >= cfg.redline - 50 ? 0 : 1
    const engine = engineTorque(cfg.torqueCurve, rpm) * pedal * limiter * (shiftTimer > 0 ? 0.08 : 1) * (1 - 0.35 * damage)
    const boost = reverse || mode === drivingModes.Simulation ? 0 : clamp(input.nitrous || 0, 0, 0.35)
    let driveForce = engine * (1 + boost) * ratio * cfg.finalDrive * cfg.drivelineEfficiency / cfg.wheelRadius
    if (reverse) driveForce = -Math.min(driveForce, 6000 * clamp(1 - speed / 12, 0, 1))

    // Aerodynamics: drag opposes motion, downforce adds tyre load at speed.
    const v2 = linvel.lengthSq()
    if (v2 > 0.01) {
      force.copy(linvel).multiplyScalar(-0.5 * AIR * cfg.dragArea * Math.sqrt(v2))
      addImpulse(force, com, dt)
    }
    const downforce = 0.5 * AIR * cfg.liftArea * forwardSpeed * forwardSpeed

    // Suspension: one ray per wheel along the chassis down axis.
    let contacts = 0
    const tractionAssist = assistance ? clamp(cfg.tractionAssist * mode.traction, 0, 1) : 0
    const stabilityAssist = assistance ? clamp(cfg.stabilityAssist * mode.stability, 0, 1) : 0
    for (const w of wheels) {
      w.priorY = w.y
      w.priorRotation = w.rotation
      w.priorSteering = w.steering
      const previousLength = w.length
      w.contact = traceWheel(w, currentQ, t)
      if (w.contact) {
        w.length = Math.max(cfg.rest - cfg.travel, w.surfaceLength)
        contacts++
      } else {
        w.length = cfg.rest
      }
      w.compression = cfg.rest - w.length
      w.compressionRate = (previousLength - w.length) / dt
    }
    for (let axle = 0; axle < 4; axle += 2) {
      const a = wheels[axle], b = wheels[axle + 1]
      const bar = (a.compression - b.compression) * (axle === 0 ? cfg.antiRollFront : cfg.antiRollRear)
      a.bar = a.contact ? bar : 0
      b.bar = b.contact ? -bar : 0
    }

    // Traction assist trims drive force the driven tyres cannot transmit, counting the
    // grip already used for cornering (previous step's loads and slip).
    let tractionScale = 1
    if (tractionAssist > 0) {
      let available = 0
      for (const w of wheels) if (w.driven && w.contact) {
        const mu = cfg.grip * grip * (w.front ? 1 : cfg.rearGrip)
        const cornering = Math.min(1, Math.abs(tyreCurve(w.slip, cfg.tyreB, cfg.tyreC, cfg.tyreE)))
        available += mu * (w.load || w.static) * Math.sqrt(Math.max(0.05, 1 - cornering * cornering))
      }
      const demand = Math.abs(driveForce)
      if (demand > available && available > 0) tractionScale = 1 - tractionAssist * (1 - available / demand)
      // Past the slip peak the assist also backs off power, like a stability system.
      if (lastRearSlip > 0.1) tractionScale *= 1 - stabilityAssist * clamp((lastRearSlip - 0.1) * 8, 0, 0.9)
    }

    let maxSlip = 0, rearSlip = 0
    for (let i = 0; i < 4; i++) {
      const w = wheels[i]
      const steer = w.front ? steerAngle * (1 + Math.sign(steerAngle) * (i % 2 ? -1 : 1) * 0.08) : 0
      w.steering = steer
      if (!w.contact) { w.slip = 0; w.load = 0; w.rotation += w.spin * dt; continue }
      const springF = cfg.spring * (w.compression + 3 * Math.max(0, w.length - w.surfaceLength))
      const damperF = (w.compressionRate > 0 ? cfg.bump : cfg.rebound) * w.compressionRate
      const load = Math.max(0, springF + damperF + w.bar + downforce / 4)
      w.load = load
      force.copy(up).multiplyScalar(load)
      addImpulse(force, w.hit, dt)
      // Rigid bump stop. Past full travel the tyre is pressed into the ground (a kerb, a step,
      // a hard landing) and a spring cannot lift the body fast enough: wheels rendered up to
      // 10 cm inside the road (tests/wheel-contact.spec.js). Like a contact constraint, remove
      // the corner's approach speed and correct a fraction of the overlap each step.
      const overlap = (cfg.rest - cfg.travel) - w.surfaceLength
      if (overlap > 0) {
        body.velocityAtPoint(w.hit, pointVel)
        const approach = -pointVel.dot(up)
        const cornerMass = cfg.massKg / 4
        const lift = cornerMass * (Math.max(0, approach) + Math.min(overlap, 0.1) * 0.35 / dt)
        if (lift > 0) { force.copy(up).multiplyScalar(lift / dt); addImpulse(force, w.hit, dt) }
      }

      // Wheel frame on the ground plane.
      wheelFwd.copy(fwd).applyAxisAngle(up, steer)
      wheelSide.copy(right).applyAxisAngle(up, steer)
      body.velocityAtPoint(w.hit, pointVel)
      const vLong = pointVel.dot(wheelFwd)
      const vLat = pointVel.dot(wheelSide)

      // Load-sensitive friction limit.
      const mu = cfg.grip * grip * (w.front ? 1 : cfg.rearGrip) * clamp(1 - cfg.loadSensitivity * (load / w.static - 1), 0.6, 1.15)
      const limit = mu * load

      // Lateral: slip angle through the tyre curve. Near standstill a damped velocity
      // constraint takes over so a parked car does not creep sideways.
      const slipAngle = Math.atan2(vLat, Math.abs(vLong) + 0.6)
      let fy = -limit * tyreCurve(slipAngle, cfg.tyreB, cfg.tyreC, cfg.tyreE)
      const lowSpeed = clamp(1 - Math.abs(vLong) / 3, 0, 1)
      fy = fy * (1 - lowSpeed) + clamp(-vLat * w.static / G / dt * 0.35, -limit, limit) * lowSpeed

      // Longitudinal: drive, service brake, handbrake, rolling resistance.
      let fx = w.driven ? driveForce * tractionScale / drivenCount : 0
      // Auto hold: with no pedal near standstill the car stays parked, also on slopes.
      const hold = pedal === 0 && service === 0 && speed < 0.35 ? 0.35 : 0
      let brake = Math.max(service, hold) * cfg.brakeForce * (w.front ? cfg.brakeBias : 1 - cfg.brakeBias) / 2
      const handbrake = input.handbrake && !w.front
      if (handbrake) brake += cfg.handbrakeForce / 2
      // Brakes oppose rolling. Near standstill the force is limited to what stops the
      // wheel's share of mass this step, so the car comes to rest without jitter.
      fx -= clamp(vLong * w.static / G / dt * 0.9, -brake, brake)
      fx -= cfg.rollingResistance * load * clamp(vLong, -1, 1)

      // Friction ellipse: drive/brake and cornering share one grip budget.
      // A handbraked rear tyre keeps less lateral grip, which starts a slide.
      const lateralShare = handbrake ? 0.45 : 1
      const total = Math.hypot(fx, fy / lateralShare)
      if (total > limit) { fx *= limit / total; fy *= limit / total }
      w.slip = Math.abs(slipAngle)
      const weighted = w.slip * clamp(Math.abs(vLong) / 8, 0, 1)
      maxSlip = Math.max(maxSlip, weighted)
      if (!w.front) rearSlip = Math.max(rearSlip, weighted)

      force.copy(wheelFwd).multiplyScalar(fx).addScaledVector(wheelSide, fy)
      // Tyres push along the ground only.
      const n = w.normal
      const along = force.x * n.x + force.y * n.y + force.z * n.z
      force.x -= n.x * along; force.y -= n.y * along; force.z -= n.z * along
      // Near standstill the tyre force is mostly the hold/creep constraint. Applied at the
      // contact patch (below the centre of mass) every correction also tipped the body, which
      // kept a parked car rocking on uneven ground; so it moves up to centre-of-mass height
      // as speed drops. At driving speed it acts at the patch, giving real weight transfer.
      patch.copy(w.hit).addScaledVector(up, (com.x - w.hit.x) * up.x + (com.y - w.hit.y) * up.y + (com.z - w.hit.z) * up.z)
      patch.lerp(w.hit, 1 - lowSpeed)
      addImpulse(force, patch, dt)

      w.spin = handbrake && Math.abs(vLong) > 1 ? 0 : vLong / cfg.wheelRadius
      w.rotation += w.spin * dt
    }

    // Stability assist: when the rear steps out, pull the yaw rate back toward what the
    // steering asks for (capped at what the tyres can deliver). It only removes excess yaw,
    // so it never adds rotation and cannot overcorrect into the opposite slide.
    // Fades in with rear slip; a hard on/off threshold made the car weave.
    const slipEngage = clamp((rearSlip - 0.04) / 0.10, 0, 1) * clamp((speed - 4) / 6, 0, 1)
    const speedDamp = clamp((speed - 14) / 20, 0, 1) * 0.55
    const engage = Math.max(slipEngage, speedDamp)
    if (stabilityAssist > 0 && contacts >= 3 && !input.handbrake && engage > 0) {
      const reachable = cfg.grip * 1.15 * G / Math.max(speed, 1)
      const desired = clamp(Math.tan(steerAngle) * forwardSpeed / cfg.wheelbase, -reachable, reachable)
      const yawRate = angvel.dot(up)
      const excess = Math.sign(yawRate) === Math.sign(desired) || desired === 0
        ? Math.sign(yawRate) * Math.max(0, Math.abs(yawRate) - Math.abs(desired))
        : yawRate
      torque.copy(up).multiplyScalar(-excess * engage * cfg.inertia.yaw * stabilityAssist * 2.8 * dt)
      body.applyTorqueImpulse(torque, true)
    }
    lastRearSlip = rearSlip

    // Static friction: a parked car on its hold does not creep. Force-based tyres cancel
    // the previous step's velocity, which leaves a small steady drift without this.
    if (pedal === 0 && service === 0 && contacts >= 3 && speed < 0.15 && Math.hypot(linvel.x, linvel.z) < 0.15) {
      const v = body.linvel()
      impulse.x = 0; impulse.y = v.y; impulse.z = 0
      body.setLinvel(impulse, true)
    }
    world.timestep = dt
    for (const hook of stepHooks) hook(dt)
    before.copy(body.linvel())
    world.step(events)
    after.copy(body.linvel())
    collectEvents(dt)
    current.copy(body.translation())
    const r = body.rotation(); currentQ.set(r.x, r.y, r.z, r.w)
    const v = body.linvel()
    result.speed = Math.hypot(v.x, v.z) * 3.6
    result.gear = reverse ? 'R' : gear + 1
    result.rpm = rpm
    result.slip = maxSlip
    // Sample the published wheel endpoints at the same time as the chassis.
    // The solver contacts above belonged to the start of the fixed step.
    up.set(0, 1, 0).applyQuaternion(currentQ)
    for (const w of wheels) {
      w.contact = traceWheel(w, currentQ, current)
      w.y = mountY - (w.contact ? Math.max(cfg.rest - cfg.travel, w.surfaceLength) : cfg.rest)
    }
    invertedTime = up.y < 0.25 && result.speed < 6 ? invertedTime + dt : 0
    // An overturned car scrapes to a stop on its roof or side. The body never sleeps (so it
    // stays responsive while driving), so without this it kept rocking and sliding slowly.
    const overturned = up.y < 0.25 && !wheels.some(w => w.contact)
    if (overturned !== scraping) {
      scraping = overturned
      body.setLinearDamping(overturned ? 1.2 : 0)
      body.setAngularDamping(overturned ? 4 : 0.05)
    }
    stalledTime = pedal > 0.45 && service < 0.1 && !input.handbrake && result.speed < 0.6 ? stalledTime + dt : 0
    result.recoveryReason = invertedTime > 0.8 ? 'Overturned' : stalledTime > 2.5 ? 'Stuck' : ''
  }

  // Collision severity is the velocity change the contact caused this step, minus gravity.
  function collectEvents(dt) {
    result.events.length = 0
    const jolt = Math.hypot(after.x - before.x, after.y - before.y + G * dt, after.z - before.z)
    events.drainContactForceEvents(e => {
      if (e.collider1() !== chassis.handle && e.collider2() !== chassis.handle) return
      const other = e.collider1() === chassis.handle ? e.collider2() : e.collider1()
      const otherCollider = world.getCollider(other)
      if (!otherCollider || jolt < 1.2 || impactedContacts.has(other)) return
      let point = null, normal = null
      world.contactPair(chassis, otherCollider, (manifold, flipped) => {
        if (point || manifold.numSolverContacts() === 0) return
        const p = manifold.solverContactPoint(0)
        const n = manifold.normal()
        point = { x: p.x, y: p.y, z: p.z }
        // Manifold normal points from collider1 to collider2; we want it pointing into the car.
        const s = flipped ? 1 : -1
        normal = { x: n.x * s, y: n.y * s, z: n.z * s }
      })
      if (point) {
        impactedContacts.add(other)
        result.events.push({ type: 'impact', point, normal, severity: jolt, other, surface: otherCollider.surface || 'unknown' })
      }
    })
    // Sustained sliding contact for the scrape sound: the body touching anything (a wall, a
    // barrier, or the road itself when overturned) while moving.
    result.scrape = null
    const slide = Math.hypot(after.x, after.z)
    if (slide > 1) world.contactPairsWith(chassis, other => {
      if (result.scrape) return
      let touching = false
      world.contactPair(chassis, other, m => { if (m.numSolverContacts() > 0) touching = true })
      if (touching) result.scrape = { surface: other.surface || 'metal', speed: slide }
    })
    events.drainCollisionEvents((h1, h2, started) => {
      if (h1 !== chassis.handle && h2 !== chassis.handle) return
      const other = h1 === chassis.handle ? h2 : h1
      if (!started) { impactedContacts.delete(other); return }
      if (world.getCollider(other)?.isSensor()) result.events.push({ type: 'hit', handle: other })
    })
  }

  function pose(alpha = 1) {
    result.position.lerpVectors(previous, current, alpha)
    result.quaternion.slerpQuaternions(oldQ, currentQ, alpha)
    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i], render = renderedWheels[i]
      render.contact = w.contact
      render.load = w.load
      render.slip = w.slip
      render.normal = w.normal
      render.length = w.length
      render.compression = w.compression
      render.y = (w.priorY ?? w.y) * (1 - alpha) + w.y * alpha
      render.steering = (w.priorSteering || 0) * (1 - alpha) + w.steering * alpha
      render.rotation = (w.priorRotation || 0) * (1 - alpha) + w.rotation * alpha
    }
    return result
  }
  return { world, body, step, reset, pose, canRecoverAt, shiftGear,
    onStep(fn) { stepHooks.add(fn); return () => stepHooks.delete(fn) },
    setAssistance(value) { assistance = Boolean(value) },
    setDrivingMode(name) { mode = drivingModes[name] || drivingModes.Casual },
    setAutomatic(value) { automatic = Boolean(value) },
    /** 0 = pristine, 1 = wrecked; heavy damage costs engine power. */
    setDamage(d) { damage = clamp(d, 0, 1) },
    setWheelLayout(track = handling.track, wheelbase = handling.wheelbase) {
      for (let i = 0; i < 4; i++) {
        const front = i < 2
        const x = (i % 2 ? -1 : 1) * track / 2
        const z = (front ? 1 : -1) * wheelbase / 2
        wheels[i].mount.set(x, mountY, z)
        wheels[i].x = renderedWheels[i].x = x
        wheels[i].z = renderedWheels[i].z = z
      }
    },
    dispose() {
    if (!disposed) { disposed = true; events.free(); world.free() }
  } }
}
