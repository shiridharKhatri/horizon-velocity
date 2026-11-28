import RAPIER from '@dimforge/rapier3d-compat'
import * as T from 'three/webgpu'
import { makeCar } from './car.js'
import { createDriver, drive } from '../gameplay/opponents.js'
import { rivals as roster, driver as tune } from '../config/race.js'

/**
 * AI rival cars: the shared vehicle model for visuals, a kinematic Rapier body
 * so the player can collide with them, and the simplified driver from gameplay/opponents.
 */
export async function makeRivals(scene, physics, track) {
  const entries = await Promise.all(roster.map(async info => {
    const car = await makeCar()
    car.paint(info.paint, 'gloss')
    car.root.visible = false
    scene.add(car.root)
    const body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -500, 0))
    physics.world.createCollider(RAPIER.ColliderDesc.cuboid(0.9, 0.4, 2.2).setTranslation(0, -0.05, 0), body)
    body.setEnabled(false)
    const meshes = []
    car.root.traverse(o => { if (o.isMesh) meshes.push(o) })
    const wheels = Array.from({ length: 4 }, () => ({ y: -0.25, rotation: 0, steering: 0 }))
    return { info, car, body, wheels, meshes, shadows: true, driver: null, previous: 0, lane: 0, pose: { position: new T.Vector3(), quaternion: new T.Quaternion(), wheels } }
  }))
  const point = {}, euler = new T.Euler(0, 0, 0, 'YXZ'), positions = {}
  let active = false, rideHeight = tune.rideHeight
  // Each rival is a full-detail model, so limit what distant ones cost.
  const SHADOW_RANGE = 45, DRAW_RANGE = 420

  function place(e, s, lane) {
    track.lanePoint(s, lane, point)
    e.pose.position.set(point.x, point.y + rideHeight, point.z)
    euler.set(-Math.asin(point.ty), point.yaw, 0)
    e.pose.quaternion.setFromEuler(euler)
  }

  return {
    ids: roster.map(r => r.id),
    names: Object.fromEntries(roster.map(r => [r.id, r.name])),
    start(grid, skill) {
      active = true
      entries.forEach((e, i) => {
        e.driver = createDriver({ id: e.info.id, s: track.wrap(grid[i].s), lane: grid[i].lane, skill: skill * e.info.pace })
        e.previous = e.driver.s
        e.lane = e.driver.lane
        e.car.root.visible = true
        e.body.setEnabled(true)
        place(e, e.driver.s, e.driver.lane)
        e.body.setTranslation(e.pose.position, true)
        e.body.setRotation(e.pose.quaternion, true)
      })
    },
    stop() {
      active = false
      for (const e of entries) {
        e.car.root.visible = false
        e.body.setEnabled(false)
      }
    },
    /** One fixed physics step. racers lists every car as {id, s, lane, v}. */
    step(dt, racing, racers) {
      if (!active) return
      for (const e of entries) {
        e.previous = e.driver.s
        e.lane = e.driver.lane
        if (racing) drive(e.driver, dt, track, racers)
        else e.driver.v = 0
        place(e, e.driver.s, e.driver.lane)
        e.body.setNextKinematicTranslation(e.pose.position)
        e.body.setNextKinematicRotation(e.pose.quaternion)
      }
    },
    /** Interpolated visuals. Wheel droop and ride height follow the player's settled car. */
    render(alpha, dt, reference, eye) {
      if (!active) return
      if (reference) {
        rideHeight += (reference.height - rideHeight) * Math.min(1, dt * 2)
        for (const e of entries) e.wheels.forEach((w, i) => { w.y = reference.wheels[i] })
      }
      for (const e of entries) {
        const d = e.driver
        const s = e.previous + track.delta(e.previous, d.s) * alpha
        place(e, s, e.lane + (d.lane - e.lane) * alpha)
        e.wheels.forEach((w, i) => {
          w.rotation += d.v * dt / 0.34
          w.steering = i < 2 ? d.steer : 0
        })
        e.car.update(e.pose, d.braking, d.steer)
        const range = eye ? e.pose.position.distanceTo(eye) : 0
        e.car.root.visible = range < DRAW_RANGE
        const shadows = range < SHADOW_RANGE
        if (shadows !== e.shadows) {
          e.shadows = shadows
          for (const m of e.meshes) m.castShadow = shadows
        }
      }
    },
    racers(out) {
      if (active) for (const e of entries) out.push(e.driver)
      return out
    },
    positions() {
      for (const e of entries) positions[e.info.id] = e.pose.position
      return positions
    },
    dispose() {
      for (const e of entries) {
        e.car.dispose()
        physics.world.removeRigidBody(e.body)
      }
    }
  }
}
