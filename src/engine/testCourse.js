import RAPIER from '@dimforge/rapier3d-compat'
import * as T from 'three/webgpu'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { createVehicleCourse } from './vehicleCourse.js'

const starts = { start: 0, bump: 10, grade: 25, intersection: 47, bridge: 63, barrier: 58 }
const floorHeight = -2

/** Development-only visual version of the same fixture the contact regressions drive. */
export async function makeTestCourse(scene, physics, station = 'start') {
  const course = createVehicleCourse(physics)
  const group = new T.Group()
  group.name = 'Vehicle proving ground'
  scene.add(group)
  const textures = []
  const standard = (color, options) => new T.MeshStandardMaterial({ color, roughness: 0.87, ...options })
  function roadTexture(file, color) {
    const texture = new T.TextureLoader().load('/assets/textures/' + file)
    texture.wrapS = texture.wrapT = T.RepeatWrapping
    if (color) texture.colorSpace = T.SRGBColorSpace
    texture.anisotropy = 4
    textures.push(texture)
    return texture
  }
  const roadMaterials = {
    asphalt: standard(0xb7bbbc, { map: roadTexture('asphalt-diffuse.jpg', true),
      normalMap: roadTexture('asphalt-nor_gl.jpg', false), normalScale: new T.Vector2(0.3, 0.3) }),
    concrete: standard(0xa39f95),
    gravel: standard(0x9d8e76, { map: roadTexture('rock.jpg', true) })
  }
  function mesh(name, geometry, material) {
    const object = new T.Mesh(geometry, material)
    object.name = name
    object.receiveShadow = true
    group.add(object)
    return object
  }
  for (const section of course.surfaces) {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.BufferAttribute(section.positions, 3))
    geometry.setIndex(new T.BufferAttribute(section.triangles, 1))
    const uv = []
    for (let i = 0; i < section.positions.length; i += 3) uv.push(section.positions[i] / 3, section.positions[i + 2] / 3)
    geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    geometry.computeVertexNormals()
    mesh(section.material, geometry, roadMaterials[section.material])
  }
  const floor = mesh('Runoff', new T.BoxGeometry(400, 0.4, 400), standard(0x7c8177))
  floor.position.set(0, floorHeight - 0.2, 40)
  const floorCollider = physics.world.createCollider(RAPIER.ColliderDesc.cuboid(200, 0.2, 200)
    .setTranslation(floor.position.x, floor.position.y, floor.position.z))
  floorCollider.surface = 'concrete'
  const barrier = mesh('Steel impact barrier', new T.BoxGeometry(8, 2.4, 0.16), standard(0x8e989e, { metalness: 0.5 }))
  barrier.position.copy(course.barrier.translation())
  barrier.castShadow = true
  const stripeMat = standard(0xc7a431)
  for (let x = -3.5; x <= 3.5; x += 1) {
    const stripe = mesh('Impact marker', new T.PlaneGeometry(0.18, 1.5), stripeMat)
    stripe.position.set(x, barrier.position.y, barrier.position.z - 0.081)
    stripe.rotation.set(0, Math.PI, -0.43)
  }
  const trunk = mesh('Timber bollard', new T.CylinderGeometry(0.45, 0.45, 4, 20), standard(0x68503c))
  trunk.position.copy(course.tree.translation())
  trunk.castShadow = true

  const sky = await new HDRLoader().loadAsync('/assets/hdri/sky.hdr').catch(() => null)
  if (sky) { sky.mapping = T.EquirectangularReflectionMapping; scene.environment = sky; textures.push(sky) }
  scene.background = sky || new T.Color(0xb0c5cd)
  const sectionAt = (x, z) => course.surfaces.find(s => z >= s.start && z <= s.end && Math.abs(x) <= s.halfWidth)
  const at = z => ({ position: { x: 0, y: course.heightAt(z) + 0.7, z }, yaw: 0 })
  return {
    route: [],
    spawn: at(Object.hasOwn(starts, station) ? starts[station] : 0),
    heightAt: (x, z) => sectionAt(x, z) ? course.heightAt(z) : floorHeight,
    surfaceAt: (x, z) => sectionAt(x, z)?.material || 'concrete',
    gripAt: (x, z) => sectionAt(x, z)?.material === 'gravel' ? 0.78 : 1,
    grassAllowed: () => false,
    activeChunks: 1,
    update() {},
    nearestRoad(point) {
      const z = T.MathUtils.clamp(point.z, -16, 80)
      return [z, 58, 25, 0].map(at).find(physics.canRecoverAt)
    },
    breakMarker() { return null },
    dispose() {
      const materials = new Set()
      group.traverse(o => { o.geometry?.dispose(); if (o.material) materials.add(o.material) })
      for (const material of materials) material.dispose()
      for (const texture of textures) texture.dispose()
      for (const collider of [floorCollider, course.barrier, course.tree, ...course.surfaces.map(s => s.collider)]) {
        physics.world.removeCollider(collider, false)
      }
      group.removeFromParent()
      scene.environment = scene.background = null
    }
  }
}
