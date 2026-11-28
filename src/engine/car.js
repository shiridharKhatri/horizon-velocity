import * as T from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { handling } from '../config/handling.js';
import { cars } from '../config/cars.js';

const axleHeight = -0.2224;
const wheelSlots = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'];
const asList = v => (Array.isArray(v) ? v : v ? [v] : []);

function splitGeometryByX(geometry, matrixWorld) {
  const pos = geometry.attributes.position;
  const index = geometry.index;
  const count = index?.count ?? pos.count;
  const sides = [[], []];
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
  for (let i = 0; i < count; i += 3) {
    const i0 = index ? index.getX(i) : i;
    const i1 = index ? index.getX(i + 1) : i + 1;
    const i2 = index ? index.getX(i + 2) : i + 2;
    a.fromBufferAttribute(pos, i0).applyMatrix4(matrixWorld);
    b.fromBufferAttribute(pos, i1).applyMatrix4(matrixWorld);
    c.fromBufferAttribute(pos, i2).applyMatrix4(matrixWorld);
    const list = (a.x + b.x + c.x) >= 0 ? sides[0] : sides[1];
    list.push(i0, i1, i2);
  }
  return sides.map(tris => {
    const out = new T.BufferGeometry();
    const remap = new Map(), order = [], indices = [];
    for (const oldIdx of tris) {
      let nextIdx = remap.get(oldIdx);
      if (nextIdx === undefined) {
        nextIdx = order.length;
        remap.set(oldIdx, nextIdx);
        order.push(oldIdx);
      }
      indices.push(nextIdx);
    }
    for (const [key, attr] of Object.entries(geometry.attributes)) {
      const size = attr.itemSize;
      const arr = new attr.array.constructor(order.length * size);
      for (let i = 0; i < order.length; i++) {
        const src = order[i] * size;
        for (let k = 0; k < size; k++) arr[i * size + k] = attr.array[src + k];
      }
      out.setAttribute(key, new T.BufferAttribute(arr, size, attr.normalized));
    }
    out.setIndex(indices);
    out.computeBoundingSphere();
    return out;
  });
}

function splitAxleMeshes(model, splitAxles, geometries) {
  for (const { source, names } of splitAxles || []) {
    const mesh = model.getObjectByName(source);
    if (!mesh?.isMesh || !mesh.parent) continue;
    const splitGeos = splitGeometryByX(mesh.geometry, mesh.matrixWorld);
    names.forEach((name, idx) => {
      const geo = splitGeos[idx];
      if (!geo) return;
      geometries.add(geo);
      const half = new T.Mesh(geo, mesh.material);
      half.name = name;
      half.position.copy(mesh.position);
      half.quaternion.copy(mesh.quaternion);
      half.scale.copy(mesh.scale);
      half.castShadow = mesh.castShadow;
      half.receiveShadow = mesh.receiveShadow;
      mesh.parent.add(half);
    });
    mesh.removeFromParent();
  }
}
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
      if (released) return;
      released = true;
      if (--entry.users > 0) return;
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
  const spec = { ...handling, ...config.handling };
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
    for (const name of asList(config.paintMesh)) assign(name, preset.paint);
    for (const name of asList(config.headlightMesh)) assign(name, preset.front);
    for (const name of asList(config.brakeMesh)) assign(name, preset.rear);
    for (const name of asList(config.glassMesh)) assign(name, preset.glass);
    const paintMats = new Set(asList(config.paintMaterial));
    const frontMats = new Set(asList(config.headlightMaterial));
    const rearMats = new Set(asList(config.brakeMaterial));
    const glassMats = new Set(asList(config.glassMaterial));
    if (paintMats.size || frontMats.size || rearMats.size || glassMats.size) {
      model.traverse(o => {
        if (!o.isMesh || !o.material) return;
        const swap = m => {
          const mn = m?.name;
          if (paintMats.has(mn)) return preset.paint;
          if (frontMats.has(mn)) return preset.front;
          if (rearMats.has(mn)) return preset.rear;
          if (glassMats.has(mn)) return preset.glass;
          return m;
        };
        o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
      });
    }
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
  if (!fallback && config.splitAxles?.length) {
    splitAxleMeshes(model, config.splitAxles, geometries);
    root.updateMatrixWorld(true);
  }
  const wheelGroups = (fallback ? cars[0].wheels : config.wheels || [])
    .map(entry => asList(entry).map(name => model.getObjectByName(name)).filter(Boolean));
  const cornerBox = parts => {
    const box = new T.Box3();
    for (const part of parts) box.union(new T.Box3().setFromObject(part, true));
    return box;
  };
  if (wheelGroups.length === 4 && wheelGroups.every(g => g.length > 0)) {
    const axleCenter = new T.Vector3();
    for (const group of wheelGroups) axleCenter.add(cornerBox(group).getCenter(new T.Vector3()));
    axleCenter.multiplyScalar(0.25);
    model.position.x -= axleCenter.x;
    model.position.z -= axleCenter.z;
    model.position.y += axleHeight - axleCenter.y;
    root.updateMatrixWorld(true);
  }
  const mapped = wheelGroups.map((parts, index) => {
    if (!parts.length) return null;
    const pivot = new T.Group();
    const spin = new T.Group();
    const box = cornerBox(parts);
    box.getCenter(pivot.position);
    pivot.name = 'suspension_' + wheelSlots[index];
    const artistRadius = (box.max.y - box.min.y) * 0.5;
    root.add(pivot);
    pivot.add(spin);
    for (const part of parts) spin.attach(part);
    if (artistRadius > 0) spin.scale.set(1, spec.wheelRadius / artistRadius, spec.wheelRadius / artistRadius);
    pivot.position.set((index % 2 ? -1 : 1) * spec.track / 2, axleHeight, (index < 2 ? 1 : -1) * spec.wheelbase / 2);
    return { pivot, spin };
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
  const bodywork = [], glazing = [], lenses = [];
  model.traverse(o => {
    if (!o.isMesh || Array.isArray(o.material)) return;
    if (o.material === preset.paint || /plastic_gray|^trim$/.test(o.name)) bodywork.push(o);
    if (o.material === preset.glass) glazing.push(o);
    if (o.material === preset.front || o.material === preset.rear) lenses.push(o);
  });
  const damaged = new Map(), cracks = new Map();
  const darkLens = new T.MeshStandardMaterial({color: 0x342f2c, roughness: 0.81});
  const fracture = new T.LineBasicMaterial({ color: 0xd3dee0, transparent: true, opacity: 0.72 });
  owned.add(darkLens);
  owned.add(fracture);
  const pointLocal = new T.Vector3(), inward = new T.Vector3(), pointWorld = new T.Vector3();
  const inverse = new T.Matrix4(), delta = new T.Vector3(), axis = new T.Vector3();
  const normalMatrix = new T.Matrix3();
  function privateGeometry(mesh) {
    if (!damaged.has(mesh)) {
      damaged.set(mesh, {geometry: mesh.geometry, material: mesh.material});
      mesh.geometry = mesh.geometry.clone();
    }
    return mesh.geometry;
  }

  function dent(mesh, point, normal, radius, depth) {
    inverse.copy(mesh.matrixWorld).invert();
    pointLocal.copy(point).applyMatrix4(inverse);
    // For affine transforms, transform the displacement as a vector including scale.
    inward.copy(normal).multiplyScalar(depth).add(point).applyMatrix4(inverse).sub(pointLocal);
    const positions = mesh.geometry.attributes.position;
    const radius2 = radius * radius;
    let geometry;
    for (let i = 0; i < positions.count; i++) {
      pointWorld.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
      const distance2 = pointWorld.distanceToSquared(point);
      if (distance2 >= radius2) continue;
      if (!geometry) {
        geometry = privateGeometry(mesh);
        if (!geometry.attributes.color) {
          const colors = new Float32Array(positions.count * 3).fill(1);
          geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
          mesh.material = damaged.get(mesh).material.clone();
          mesh.material.vertexColors = true;
        }
      }
      const weight = (1 - distance2 / radius2) ** 2;
      const target = geometry.attributes.position;
      const stock = damaged.get(mesh).geometry.attributes.position;
      delta.fromBufferAttribute(target, i).addScaledVector(inward, weight);
      axis.fromBufferAttribute(stock, i);
      delta.sub(axis).clampLength(0, 0.23 * inward.length() / depth).add(axis);
      target.setXYZ(i, delta.x, delta.y, delta.z);
      // Fine parallel streaks run along the struck body panel, in body-local space.
      pointWorld.applyMatrix4(inverseRoot);
      const stripe = Math.sin(pointWorld.y * 235 + pointWorld.z * 14 + pointWorld.x * 5);
      const shade = 1 - weight * (stripe > 0.25 ? 0.78 : 0.22);
      const color = geometry.attributes.color;
      if (shade < color.getX(i)) color.setXYZ(i, shade, shade, shade);
    }
    if (geometry) {
      geometry.attributes.position.needsUpdate = geometry.attributes.color.needsUpdate = true;
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
    }
  }

  const inverseRoot = new T.Matrix4();
  function breakLenses(mesh, point, radius) {
    const stock = damaged.get(mesh)?.geometry ?? mesh.geometry;
    const pos = stock.attributes.position, index = stock.index;
    // A single artist mesh contains both light assemblies. Group individual triangles so
    // braking and headlight changes still illuminate every surviving lens.
    const count = index?.count ?? pos.count;
    let changed = false;
    for (let i = 0; i < count; i += 3) {
      pointWorld.fromBufferAttribute(pos, index ? index.getX(i) : i).applyMatrix4(mesh.matrixWorld);
      if (pointWorld.distanceToSquared(point) >= radius * radius) continue;
      privateGeometry(mesh);
      const record = damaged.get(mesh);
      record.dead ??= new Uint8Array(count / 3);
      if (record.dead[i / 3]) continue;
      record.dead[i / 3] = 1;
      changed = true;
      if (!Array.isArray(mesh.material)) mesh.material = [record.material, darkLens];
    }
    if (!changed) return;
    const dead = damaged.get(mesh).dead;
    mesh.geometry.clearGroups();
    let start = 0;
    for (let i = 1; i <= dead.length; i++) {
      if (dead[i] === dead[start]) continue;
      mesh.geometry.addGroup(start * 3, (i - start) * 3, dead[start]);
      start = i;
    }
  }

  function crackGlass(mesh, point, radius) {
    // Find the nearest actual glass vertex. This also works with one welded glazing
    // mesh containing the windscreen, rear window and headlight covers.
    const positions = mesh.geometry.attributes.position;
    let distance2 = radius * radius, nearest = -1;
    for (let i = 0; i < positions.count; i++) {
      pointWorld.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
      const d = pointWorld.distanceToSquared(point);
      if (d < distance2) { distance2 = d; nearest = i; }
    }
    if (nearest < 0 || cracks.size >= 12) return null;
    const center = new T.Vector3().fromBufferAttribute(positions, nearest).applyMatrix4(mesh.matrixWorld);
    const anchor = center.clone().applyMatrix4(inverseRoot);
    for (const line of cracks.values()) if (line.userData.anchor.distanceToSquared(anchor) < 0.08) return null;
    const normal = new T.Vector3().fromBufferAttribute(mesh.geometry.attributes.normal, nearest)
      .applyMatrix3(normalMatrix.getNormalMatrix(mesh.matrixWorld)).normalize();
    const tangent = new T.Vector3(1, 0, 0);
    if (Math.abs(tangent.dot(normal)) > 0.85) tangent.set(0, 1, 0);
    tangent.cross(normal).normalize();
    const bitangent = new T.Vector3().crossVectors(normal, tangent);
    const raycast = new T.Raycaster(), lines = [], direction = normal.clone().negate();
    // Project branch endpoints back onto the artist glass to follow curved glazing.
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI * 0.25;
      let previous = center.clone().addScaledVector(normal, 0.002).applyMatrix4(inverseRoot);
      for (let j = 1; j <= 3; j++) {
        const bend = angle + Math.sin(i * 17 + j * 7) * 0.21;
        pointWorld.copy(center).addScaledVector(tangent, Math.cos(bend) * j * 0.046)
          .addScaledVector(bitangent, Math.sin(bend) * j * 0.046).addScaledVector(normal, 0.12);
        raycast.set(pointWorld, direction);
        raycast.far = 0.24;
        const hit = raycast.intersectObject(mesh, false)[0];
        if (!hit) break;
        const next = hit.point.addScaledVector(normal, 0.002).applyMatrix4(inverseRoot);
        lines.push(previous, next);
        previous = next;
      }
    }
    if (!lines.length) return null;
    const mark = new T.LineSegments(new T.BufferGeometry().setFromPoints(lines), fracture);
    mark.renderOrder = 2;
    mark.userData.anchor = anchor;
    cracks.set(mark.id, mark);
    root.add(mark);
    return center;
  }
  // Door mirrors are part of the artist's body mesh. They are the only body vertices more than
  // 0.98 m from the centreline, so collect those per side (car-local) and fold them about a
  // vertical hinge at their inner edge when a side impact lands near them.
  root.updateMatrixWorld(true);
  inverseRoot.copy(root.matrixWorld).invert();
  const mirrors = [-1, 1].map(side => ({ side, members: [], centre: new T.Vector3(), count: 0, folded: 0 }));
  for (const mesh of bodywork) {
    const pos = mesh.geometry.attributes.position, toRoot = new T.Matrix4().multiplyMatrices(inverseRoot, mesh.matrixWorld);
    const picked = [[], []];
    for (let i = 0; i < pos.count; i++) {
      pointWorld.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
      if (Math.abs(pointWorld.x) < 0.98 || pointWorld.y < 0 || pointWorld.z < -0.2 || pointWorld.z > 1.2) continue;
      const m = mirrors[pointWorld.x > 0 ? 1 : 0];
      picked[pointWorld.x > 0 ? 1 : 0].push(i);
      m.centre.add(pointWorld); m.count++;
    }
    picked.forEach((list, k) => { if (list.length) mirrors[k].members.push({ mesh, indices: list, toRoot }) });
  }
  for (const m of mirrors) if (m.count) m.centre.multiplyScalar(1 / m.count);
  const hinge = new T.Vector3(), rotated = new T.Vector3(), toMesh = new T.Matrix4();
  function foldMirror(m, angle) {
    const target = Math.min(1.2, m.folded + angle);
    const step = target - m.folded;
    if (step <= 0.01) return;
    m.folded = target;
    hinge.set(m.side * 0.98, 0, m.centre.z);
    // Negative about +y for the right mirror and positive for the left: both swing rearwards (−z).
    const c = Math.cos(-step * m.side), s = Math.sin(-step * m.side);
    for (const { mesh, indices, toRoot } of m.members) {
      const geometry = privateGeometry(mesh), pos = geometry.attributes.position;
      toMesh.copy(toRoot).invert();
      for (const i of indices) {
        rotated.fromBufferAttribute(pos, i).applyMatrix4(toRoot).sub(hinge);
        const x = rotated.x * c - rotated.z * s, z = rotated.x * s + rotated.z * c; // swing backwards about +y
        rotated.set(x, rotated.y, z).add(hinge).applyMatrix4(toMesh);
        pos.setXYZ(i, rotated.x, rotated.y, rotated.z);
      }
      pos.needsUpdate = true; geometry.computeVertexNormals();
    }
  }

  function repair() {
    for (const m of mirrors) m.folded = 0;
    for (const [mesh, stock] of damaged) {
      mesh.geometry.dispose();
      if (!Array.isArray(mesh.material) && mesh.material !== stock.material) mesh.material.dispose();
      mesh.geometry = stock.geometry;
      mesh.material = stock.material;
    }
    damaged.clear();
    for (const line of cracks.values()) { line.removeFromParent(); line.geometry.dispose(); }
    cracks.clear();
  }

  return {
    root, name: fallback ? 'Horizon GT (procedural)' : config.name, fallback,
    get damageState() { return {meshes: damaged.size, cracks: cracks.size, mirrorsFolded: mirrors.filter(m => m.folded > 0).length}; },
    impact(point, normal, severity) {
      if (severity < 2) return [];
      root.updateMatrixWorld(true);
      inverseRoot.copy(root.matrixWorld).invert();
      const radius = Math.min(0.96, 0.38 + severity * 0.028);
      const depth = Math.min(0.13, (severity - 1) * 0.013);
      for (const mesh of bodywork) dent(mesh, point, normal, radius, depth);
      pointLocal.copy(point).applyMatrix4(inverseRoot);
      for (const m of mirrors) if (m.count && severity > 3 && pointLocal.distanceTo(m.centre) < 1.1) foldMirror(m, Math.min(1.2, (severity - 2) * 0.09));
      if (severity > 4.5) for (const mesh of lenses) breakLenses(mesh, point, radius * 0.86);
      return severity > 7 ? glazing.map(mesh => crackGlass(mesh, point, radius)).filter(Boolean) : [];
    },
    repair,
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
        wheel.pivot.position.set(state.x ?? wheel.pivot.position.x, state.y, state.z ?? wheel.pivot.position.z);
        wheel.pivot.rotation.y = state.steering;
        wheel.spin.rotation.x = state.rotation;
      }
    },
    dispose() {
      root.removeFromParent();
      repair();
      asset?.release();
      for (const geo of geometries) geo.dispose();
      for (const mat of owned) mat.dispose();
      for (const tex of textures) { tex.source?.data?.close?.(); tex.dispose(); }
      lamp.dispose();
    }
  };
}
