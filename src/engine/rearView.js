import * as T from 'three/webgpu'

const aspect = 3.2
const slots = {
  center: { x: .5, width: .46 },
  left: { x: .76, width: .42 },
  right: { x: .24, width: .42 },
}

// UVs are top-origin for render targets on both renderer backends. The raw camera
// faces rearward, so the glass samples across its horizontal image in reverse.
export function mapMirrorUV(uv, index, u, v, slot, glassAspect) {
  const window = slots[slot]
  const height = Math.min(.9, window.width * aspect / glassAspect)
  uv.setXY(index, window.x + (u - .5) * window.width, .49 + (v - .5) * height)
}

export function createRearView(renderer, scene, world) {
  const target = new T.RenderTarget(1152, 360, { type: T.HalfFloatType })
  target.texture.name = 'Cockpit rear view'
  // Far enough for the mountains (the main camera reaches 4.8 km on Alpine).
  // 36° tall, so the mirrors show some sky above the hills behind, not only their slopes.
  const camera = new T.PerspectiveCamera(36, aspect, .2, 6000)
  const forward = new T.Vector3(), look = new T.Vector3(), origin = new T.Vector3()
  let nextFrame = 0, currentCar = null, live = false, low = false

  return {
    update(now, car, wanted, lowQuality, vehicleLength) {
      if (currentCar !== car) {
        currentCar?.setMirrorView(null)
        currentCar = car
        live = false
      }
      if (!wanted) {
        if (live) car.setMirrorView(null)
        live = false
        return
      }
      if (low !== lowQuality) {
        low = lowQuality
        target.setSize(low ? 512 : 1152, low ? 160 : 360)
        nextFrame = 0
      }
      if (!live || now >= nextFrame) {
        nextFrame = now + (low ? 65 : 33)
        // About eye height just behind the car, looking almost level: the horizon sits near
        // the middle of each mirror, as in a real one. Lower and tilted down (0.75 m, 2.2°),
        // the mirrors were mostly grey road with the horizon squeezed against the top.
        car.root.localToWorld(origin.set(0, 1.2, -vehicleLength / 2 - .12))
        camera.position.copy(origin)
        forward.set(0, 0, 1).applyQuaternion(car.root.quaternion)
        forward.y = 0
        forward.normalize()
        look.copy(origin).addScaledVector(forward, -40)
        look.y -= 0.4
        camera.lookAt(look)

        const previous = renderer.getRenderTarget()
        const visible = car.root.visible
        const restoreWater = world.simplifyWaterForMirror?.()
        car.root.visible = false
        try {
          renderer.setRenderTarget(target)
          renderer.render(scene, camera)
        } finally {
          renderer.setRenderTarget(previous)
          car.root.visible = visible
          restoreWater?.()
        }
      }
      if (!live) {
        car.setMirrorView(target.texture)
        live = true
      }
    },
    dispose() {
      currentCar?.setMirrorView(null)
      target.dispose()
    },
  }
}
