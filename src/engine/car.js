import * as T from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { cars } from '../config/cars.js';

const axleHeight = -0.2224;
const materials = () => ({
  paint: new T.MeshPhysicalMaterial({ color: 0x9e2215, roughness: 0.28, metalness: 0.58, clearcoat: 1, clearcoatRoughness: 0.09 }),
  glass: new T.MeshPhysicalMaterial({ color: 0xb1c2c4, metalness: 0.04, roughness: 0.08, transparent: true, opacity: 0.29, depthWrite: false }),
  rim: new T.MeshStandardMaterial({ color: 0x8b9292, metalness: 0.84, roughness: 0.29 }),
  tire: new T.MeshStandardMaterial({ color: 0x202022, roughness: 0.94 }),
  front: new T.MeshStandardMaterial({ color: 0xe4ecf3, emissive: 0xd8f2ff, emissiveIntensity: 0.12, metalness: 0.4, roughness: 0.22 }),
  rear: new T.MeshStandardMaterial({ color: 0x850909, emissive: 0xff1006, emissiveIntensity: 0.45, roughness: 0.28 })
});

function placeholder(m) {
  const root = new T.Group();
  function shell(x,y,z, sx,sy,sz, material) {
    const part = new T.Mesh(new T.SphereGeometry(1,32,20), material);
    part.position.set(x,y,z);
    part.scale.set(sx,sy,sz);
    root.add(part);
  }
  shell(0,-0.03,0,0.97,0.35,2.17,m.paint);
  shell(0,0.22,-0.18,0.78,0.42,1.09,m.tire);
  for (const side of [-1,1]) {
    shell(side*0.70,0.05,1.46,0.19,0.055,0.30,m.front);
    shell(side*0.69,0.05,-1.48,0.22,0.05,0.25,m.rear);
  }
  for (const [i,name] of cars[0].wheels.entries()) {
    const pivot = new T.Group();
    pivot.name = name;
    pivot.position.set((i%2 ? -1 : 1)*0.83,axleHeight,i<2 ? 1.31 : -1.31);
    for (const [radius,width,material] of [[0.34,0.23,m.tire],[0.22,0.24,m.rim]]) {
      const mesh = new T.Mesh(new T.CylinderGeometry(radius,radius,width,32),material);
      mesh.rotation.z = Math.PI/2;
      pivot.add(mesh);
    }
    root.add(pivot);
  }
  return root;
}

function collect(root, geometries, materials, textures) {
  root.traverse(obj => {
    if (!obj.isMesh) return;
    obj.castShadow = obj.receiveShadow = true;
    geometries.add(obj.geometry);
    for (const material of [].concat(obj.material)) {
      materials.add(material);
      for (const tex of Object.values(material)) if (tex?.isTexture) textures.add(tex);
    }
  });
}

// One download and parse per model URL. Instances clone the scene graph and share
// geometry, textures and stock materials; the last release disposes them.
const shared = new Map();
async function acquire(url, onProgress) {
  let entry = shared.get(url);
  if (!entry) {
    const decoder = new DRACOLoader().setDecoderPath('/draco/').setWorkerLimit(1);
    const loader = new GLTFLoader().setDRACOLoader(decoder).setMeshoptDecoder(MeshoptDecoder);
    entry = { users: 0, geometries: new Set(), materials: new Set(), textures: new Set() };
    entry.scene = loader.loadAsync(url, onProgress).then(gltf => {
      collect(gltf.scene, entry.geometries, entry.materials, entry.textures);
      return gltf.scene;
    }).finally(() => decoder.dispose());
    entry.scene.catch(() => shared.delete(url));
    shared.set(url, entry);
  }
  entry.users++;
  try {
    const model = (await entry.scene).clone(true);
    let released = false;
    return { model, release() {
      if (released || --entry.users > 0) return;
      released = true;
      shared.delete(url);
      for (const geo of entry.geometries) geo.dispose();
      for (const mat of entry.materials) mat.dispose();
      for (const tex of entry.textures) { tex.source?.data?.close?.(); tex.dispose(); }
    } };
  } catch (error) {
    entry.users--;
    throw error;
  }
}

export async function makeCar(config = cars[0], onProgress) {
  const root = new T.Group();
  const preset = materials();
  const geometries = new Set(), owned = new Set(Object.values(preset)), textures = new Set();
  let model, fallback = false, asset = null;
  try {
    asset = await acquire(config.model, onProgress);
    model = asset.model;
    model.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
    model.rotation.y = config.yaw ?? 0;
    const box = new T.Box3().setFromObject(model, true);
    const size = box.getSize(new T.Vector3());
    if (!(size.z > 0 && Number.isFinite(size.z))) throw new Error('Empty vehicle');
    model.scale.multiplyScalar((config.length || 4.52)/size.z);
    box.setFromObject(model, true);
    const center = box.getCenter(new T.Vector3());
    model.position.set(-center.x, -0.5624 - box.min.y, -center.z);
    const assign = (name, material) => model.getObjectByName(name || '')?.traverse(o => {
      if (o.isMesh) o.material = material;
    });
    assign(config.paintMesh, preset.paint);
    assign(config.headlightMesh, preset.front);
    assign(config.brakeMesh, preset.rear);
    if (config.id === 'ferrari-458') {
      assign('glass', preset.glass);
      for (const s of ['fl','fr','rl','rr']) assign('rim_'+s, preset.rim);
    }
  } catch(error) {
    fallback = true;
    asset?.release();
    asset = null;
    console.warn('Vehicle asset unavailable. Using the procedural Horizon GT.', error);
    model = placeholder(preset);
    collect(model,geometries,owned,textures);
  }
  root.add(model);
  root.updateMatrixWorld(true);
  const mapped = (fallback ? cars[0].wheels : config.wheels || []).map(name => {
    const wheel = model.getObjectByName(name);
    if (!wheel) return null;
    const pivot = new T.Group();
    const spin = new T.Group();
    wheel.getWorldPosition(pivot.position);
    root.add(pivot);
    pivot.add(spin);
    spin.attach(wheel);
    return { pivot, spin, height: pivot.position.y };
  });
  const steeringWheel = config.steeringWheel && model.getObjectByName(config.steeringWheel);
  const initialSteering = steeringWheel?.rotation.z || 0;
  const target = new T.Object3D();
  target.position.set(0,-1,22);
  const lamp = new T.SpotLight(0xffefcf, 34, 64, 0.50, 0.52, 1);
  lamp.position.set(0,0.10,1.68);
  lamp.target = target;
  lamp.visible = false;
  root.add(lamp,target);
  // Damage: dent the body around an impact. Meshes get a private geometry copy on their
  // first dent (the stock one is shared with other cars) and get it back on repair.
  const toMesh = new T.Matrix4(), local = new T.Vector3(), push = new T.Vector3(), scale = new T.Vector3()
  const dented = []
  function deform(point, inward, depth, radius) {
    root.updateMatrixWorld(true);
    model.traverse(o => {
      if (!o.isMesh || o.material === preset.glass || !o.visible) return;
      toMesh.copy(o.matrixWorld).invert();
      local.copy(point).applyMatrix4(toMesh);
      scale.setFromMatrixScale(toMesh);
      const r = radius * scale.x, d = depth * scale.x;
      o.geometry.boundingSphere ?? o.geometry.computeBoundingSphere();
      const bs = o.geometry.boundingSphere;
      if (bs.center.distanceTo(local) > bs.radius + r) return;
      if (!o.userData.stock) {
        o.userData.stock = o.geometry;
        o.geometry = o.geometry.clone();
        dented.push(o);
      }
      push.copy(inward).transformDirection(toMesh);
      const pos = o.geometry.attributes.position, r2 = r * r;
      let moved = false;
      for (let i = 0; i < pos.count; i++) {
        const dx = pos.getX(i) - local.x, dy = pos.getY(i) - local.y, dz = pos.getZ(i) - local.z;
        const dist2 = dx * dx + dy * dy + dz * dz;
        if (dist2 >= r2) continue;
        const f = (1 - dist2 / r2) ** 2 * d;
        pos.setXYZ(i, pos.getX(i) + push.x * f, pos.getY(i) + push.y * f, pos.getZ(i) + push.z * f);
        moved = true;
      }
      if (moved) { pos.needsUpdate = true; o.geometry.computeBoundingSphere(); }
    });
  }
  const glassMeshes = [];
  model.traverse(o => { if (o.isMesh && o.material === preset.glass) glassMeshes.push(o); });

  return {
    root, name: fallback ? 'Horizon GT (procedural)' : config.name, fallback,
    /**
     * Apply a collision. point/normal are world space, normal points into the car.
     * Returns world positions of any glass that shattered, for shard effects.
     */
    impact(point, normal, severity) {
      const depth = Math.min(0.16, (severity - 2) * 0.012);
      if (depth > 0.005) deform(point, normal, depth, 0.35 + Math.min(0.55, severity * 0.03));
      const broken = [];
      if (severity > 13) for (const g of glassMeshes) {
        if (!g.visible) continue;
        const centre = new T.Box3().setFromObject(g).getCenter(new T.Vector3());
        if (centre.distanceTo(point) < 1.6) { g.visible = false; broken.push(centre); }
      }
      return broken;
    },
    repair() {
      for (const o of dented) { o.geometry.dispose(); o.geometry = o.userData.stock; delete o.userData.stock; }
      dented.length = 0;
      for (const g of glassMeshes) g.visible = true;
    },
    paint(color, finish = 'gloss') {
      preset.paint.color.set(color);
      preset.paint.roughness = finish === 'matte' ? 0.75 : 0.28;
      preset.paint.clearcoat = finish === 'matte' ? 0.08 : 1;
    },
    lights(enabled) { lamp.visible = enabled; preset.front.emissiveIntensity = enabled ? 3.4 : 0.12; },
    update(pose,braking,steering) {
      root.position.copy(pose.position);
      root.quaternion.copy(pose.quaternion);
      preset.rear.emissiveIntensity = braking ? 3.0 : 0.45;
      if (steeringWheel) steeringWheel.rotation.z = initialSteering + (steering || 0)*1.4;
      for (let i = 0; i < mapped.length; i++) {
        const wheel = mapped[i], state = pose.wheels?.[i];
        if (!wheel || !state) continue;
        wheel.pivot.position.y = wheel.height + state.y - axleHeight;
        wheel.pivot.rotation.y = state.steering;
        wheel.spin.rotation.x = state.rotation;
      }
    },
    dispose() {
      root.removeFromParent();
      for (const o of dented) o.geometry.dispose();
      asset?.release();
      for (const geo of geometries) geo.dispose();
      for (const mat of owned) mat.dispose();
      for (const tex of textures) { tex.source?.data?.close?.(); tex.dispose(); }
      lamp.dispose();
    }
  };
}
