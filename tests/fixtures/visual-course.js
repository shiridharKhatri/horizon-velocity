import * as T from 'three/webgpu'
import { createVehicleCourse } from '../../src/engine/vehicleCourse.js'
import { createPhysics, FIXED_STEP } from '../../src/engine/physics.js'
import { makeCar } from '../../src/engine/car.js'
import { MotorSound } from '../../src/engine/audio.js'
import { createEffects } from '../../src/engine/effects.js'

export async function setup() {
  const renderer = new T.WebGPURenderer({ antialias: true })
  await renderer.init()
  renderer.setSize(896, 504)
  document.body.style.margin = '0'
  document.body.append(renderer.domElement)
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(35, 896 / 504, .05, 150)
  scene.background = new T.Color(0xb5c9d5)
  scene.add(new T.HemisphereLight(0xfbfcff, 0xa4b0a5, 2))
  const sun = new T.DirectionalLight(0xffecd9, 3)
  sun.position.set(4, 7, 5)
  scene.add(sun)
  const sim = await createPhysics()
  const course = createVehicleCourse(sim), car = await makeCar()
  scene.add(car.root)
  for (const surface of course.surfaces) {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(surface.positions, 3))
    g.setIndex(new T.BufferAttribute(surface.triangles, 1))
    g.computeVertexNormals()
    scene.add(new T.Mesh(g, new T.MeshStandardMaterial({color: 0x465157, roughness: .98})))
  }
  const audio = new MotorSound(), effects = createEffects(scene)
  const wheelMeshes = []
  car.root.traverse(o => { if (o.isMesh && /^tire/.test(o.name)) wheelMeshes.push(o) })
  const vertex = new T.Vector3()
  function tireDistances() {
    car.root.updateMatrixWorld(true)
    return wheelMeshes.map(w => {
      let min = Infinity
      const vertices = w.geometry.attributes.position
      for (let i = 0; i < vertices.count; i++) {
        vertex.fromBufferAttribute(vertices, i).applyMatrix4(w.matrixWorld)
        min = Math.min(min, vertex.y - course.heightAt(vertex.z))
      }
      return min
    })
  }
  function advance(z, speed) {
    let hits = 0
    for (let i = 0; i < 1800; i++) {
      const p = sim.pose()
      sim.step(FIXED_STEP, { throttle: p.speed < speed ? .8 : .04 })
      const next = sim.pose()
      car.update(next, false, 0)
      for (const e of next.events) {
        if (e.type !== 'impact' || e.other !== course.barrier.handle) continue
        const point = new T.Vector3().copy(e.point)
        car.impact(point, new T.Vector3().copy(e.normal), e.severity)
        effects.impact(point, new T.Vector3().copy(sim.body.linvel()), e.severity, e.surface)
        audio.impact(e.severity, .3, e.surface)
        hits++
      }
      if (hits || next.position.z >= z) break
    }
    effects.update(FIXED_STEP, (x, z) => course.heightAt(z))
    return {hits, tireDistances: tireDistances(), z: sim.pose().position.z, damage: car.damageState}
  }
  function render() {
    const p = car.root.position
    camera.position.set(p.x + 5.2, p.y + 1.15, p.z + 4.4)
    camera.lookAt(p)
    renderer.render(scene, camera)
  }
  return {scene, car, sim, audio, effects, advance, render}
}
