import * as T from 'three/webgpu'

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a))
const ease = (rate, dt) => 1 - Math.exp(-rate * dt)

export const cameraViews = ['Near chase', 'Far chase', 'Hood', 'Cockpit', 'Orbit', 'Bumper']
const mounts = {
  2: { eye: [0, 0.54, 1.02], look: [0, 0.4, 15] },
  3: { eye: [0.32, 0.47, -0.18], look: [0.32, 0.4, 15] },
  5: { eye: [0, -0.04, 2.35], look: [0, 0.05, 15] }
}

/**
 * Camera rig. The chase camera follows the car's heading with a short lag instead of
 * copying every pitch, roll and suspension bounce, so the car reads as moving
 * under the camera rather than the world shaking around it.
 */
export function createCameraRig(camera, options = {}) {
  const tune = { distance: 5.9, height: 1.75, fov: 55, fovGain: 0.16, ...options }
  const eye = new T.Vector3(), look = new T.Vector3(), target = new T.Vector3(), forward = new T.Vector3()
  let orbitAngle = 0, yaw = 0, pitch = 0, fov = tune.fov, height = tune.height, snap = true, shake = 0, reach = Infinity
  let lookYaw = 0, lookPitch = 0, lookIdle = 0

  return {
    /** Jump straight to the target next frame (after a reset or a view change). */
    cut() { snap = true; reach = Infinity; shake = 0; lookYaw = 0; lookPitch = 0; lookIdle = 0 },
    /** Free-look camera offset while driving (mouse look / GTA orbit). */
    look(dx = 0, dy = 0, sensitivity = 1) {
      const s = 0.0045 * sensitivity
      lookYaw = wrap(lookYaw - dx * s)
      lookPitch = T.MathUtils.clamp(lookPitch + dy * s * 0.75, -0.24, 0.72)
      lookIdle = 0
    },
    /** Brief jolt after a crash; amount in metres, decays quickly. */
    shake(amount) { shake = Math.min(0.35, shake + amount) },
    update(dt, pose, { mode, view, orbit, zoom, tilt = 0.9, cockpit = null, groundAt, clip, reducedMotion = false, cameraDistance = tune.distance, cameraHeight = tune.height, cameraSensitivity = 1, boostEffect = 0 }) {
      const p = pose.position, q = pose.quaternion
      forward.set(0, 0, 1).applyQuaternion(q)
      const carYaw = Math.hypot(forward.x, forward.z) > 0.18 ? Math.atan2(forward.x, forward.z) : yaw
      const upright = 1 - 2 * (q.x * q.x + q.z * q.z)
      if (upright < 0.45 && mounts[view]) view = 0
      const carPitch = Math.asin(T.MathUtils.clamp(-forward.y, -1, 1))
      const speed = (pose.speed || 0) / 3.6
      if (mode === 'drive' && speed > 2.5 && (lookYaw !== 0 || lookPitch !== 0)) {
        lookIdle += dt
        if (lookIdle > 1.4) {
          const recenter = ease(1.8, dt)
          lookYaw *= 1 - recenter
          lookPitch *= 1 - recenter
          if (Math.abs(lookYaw) < 0.001) lookYaw = 0
          if (Math.abs(lookPitch) < 0.001) lookPitch = 0
        }
      }

      if (mode === 'map') {
        // 3D map: orbit high above the car, looking down at it at `tilt` radians.
        eye.set(Math.sin(orbit) * Math.cos(tilt) * zoom, Math.sin(tilt) * zoom, Math.cos(orbit) * Math.cos(tilt) * zoom).add(p)
        const k = snap ? 1 : ease(7, dt)
        camera.position.lerp(eye, k)
        target.lerp(p, k)
        fov += (45 - fov) * ease(5, dt)
      } else if (mode === 'garage' || mode === 'photo') {
        eye.set(Math.sin(orbit) * zoom, 1.6 + zoom * 0.08, Math.cos(orbit) * zoom).add(p)
        look.copy(p).y += 0.2
        const k = snap ? 1 : ease(6, dt)
        camera.position.lerp(eye, k)
        target.lerp(look, k)
        fov += (42 - fov) * ease(4, dt)
      } else if (mounts[view]) {
        // Cockpit: the car's own driver's eye when it knows one (left- or right-hand drive).
        const m = view === 3 && cockpit ? { eye: cockpit, look: [cockpit[0], cockpit[1] - 0.07, 15] } : mounts[view]
        camera.position.set(...m.eye).applyQuaternion(q).add(p)
        const glance = T.MathUtils.clamp(lookYaw, -1.2, 1.2)
        const tilt = T.MathUtils.clamp(lookPitch, -0.24, 0.35)
        const dist = 15
        target.set(
          m.look[0] + Math.sin(glance) * dist,
          m.look[1] - Math.sin(tilt) * dist * 0.6,
          m.eye[2] + Math.cos(glance) * dist
        ).applyQuaternion(q).add(p)
        fov += (68 - fov) * ease(6, dt)
      } else {
        // Heading lag scales with speed so slow manoeuvres stay responsive.
        const lag = snap ? 1 : ease((reducedMotion ? 4 : 3.2 + speed * 0.04) * cameraSensitivity, dt)
        if (view === 4 && !reducedMotion) orbitAngle += dt * 0.24 * cameraSensitivity
        yaw += wrap(carYaw + (view === 4 ? orbitAngle + 0.85 : 0) - yaw) * lag
        pitch += (T.MathUtils.clamp(carPitch, -0.25, 0.25) * 0.6 - pitch) * (snap ? 1 : ease(3, dt))
        const activeYaw = mode === 'drive' ? yaw + lookYaw : yaw
        const activePitch = mode === 'drive' ? pitch + lookPitch : pitch
        const distance = cameraDistance + (view === 1 || view === 4 ? 3.2 : 0) + Math.min(speed, 70) * 0.014
        height += (cameraHeight + (view === 1 || view === 4 ? 0.8 : 0) - height) * (snap ? 1 : ease(5, dt))
        eye.set(-Math.sin(activeYaw) * distance, height + Math.sin(activePitch) * distance, -Math.cos(activeYaw) * distance).add(p)
        const ground = groundAt ? groundAt(eye.x, eye.z) + 0.7 : -Infinity
        if (eye.y < ground) { height += ground - eye.y; eye.y = ground }
        // Pull in front of walls and other solid objects between the car and the camera.
        if (clip) {
          look.set(p.x, p.y + 1, p.z)
          const full = look.distanceTo(eye)
          // Pull in at once when blocked, ease back out, so the view never flickers.
          const allowed = Math.min(full, clip(look, eye) - 0.3)
          reach = allowed < reach ? allowed : reach + (allowed - reach) * ease(2.5, dt)
          if (reach < full - 0.01) eye.sub(look).multiplyScalar(Math.max(0.01, reach / full)).add(look)
        } else reach = Infinity
        const lookY = mode === 'drive' ? 0.78 - lookPitch * 1.4 : 0.78
        look.set(Math.sin(activeYaw) * 3, lookY, Math.cos(activeYaw) * 3).add(p)
        // Locked to the car each frame. Easing the position made its lag behind the car
        // depend on frame length (about speed × frame-time change / 2), so uneven frames shook
        // the car on screen by 3–6 cm (tests/jitter.spec.js). The chase still feels smooth:
        // heading, height, distance and field of view are eased, all frame-rate independent.
        camera.position.copy(eye)
        target.copy(look)
        const wanted = tune.fov + (reducedMotion ? 0 : Math.min(speed, 80) * tune.fovGain + boostEffect * 3)
        fov += (wanted - fov) * ease(2.5, dt)
      }
      if (shake > 0.001 && !reducedMotion) {
        camera.position.x += (Math.random() - 0.5) * shake
        camera.position.y += (Math.random() - 0.5) * shake
        target.x += (Math.random() - 0.5) * shake * 0.5
        shake *= Math.exp(-dt * 7)
      }
      if (reducedMotion) shake = 0
      snap = false
      if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix() }
      camera.lookAt(target)
    }
  }
}
