import * as T from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { handling } from '../config/handling.js';
import { cars } from '../config/cars.js';
import { mapMirrorUV } from './rearView.js';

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
async function acquire(url, onProgress, signal) {
  signal?.throwIfAborted();
  let entry = shared.get(url);
  if (!entry) {
    const manager = new T.LoadingManager();
    const decoder = new DRACOLoader().setDecoderPath('/draco/').setWorkerLimit(1);
    const loader = new GLTFLoader(manager).setDRACOLoader(decoder).setMeshoptDecoder(MeshoptDecoder);
    const discard = () => {
      for (const geo of entry.geometries) geo.dispose();
      for (const mat of entry.materials) mat.dispose();
      for (const tex of entry.textures) { tex.source?.data?.close?.(); tex.dispose(); }
    };
    entry = { users: 0, manager, discard, geometries: new Set(), materials: new Set(), textures: new Set() };
    entry.scene = loader.loadAsync(url, onProgress).then(gltf => {
      collect(gltf.scene, entry.geometries, entry.materials, entry.textures);
      entry.ready = true;
      if (entry.users === 0) discard();
      return gltf.scene;
    }).finally(() => decoder.dispose());
    entry.scene.catch(() => { if (shared.get(url) === entry) shared.delete(url); });
    shared.set(url, entry);
  }
  entry.users++;
  let released = false;
  function release() {
    if (released) return;
    released = true;
    if (--entry.users > 0) return;
    if (shared.get(url) === entry) shared.delete(url);
    if (entry.ready) entry.discard();
    else entry.manager.abort();
  }
  let onAbort;
  try {
    const asset = signal ? await Promise.race([
      entry.scene,
      new Promise((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]) : await entry.scene;
    signal?.throwIfAborted();
    return { model: asset.clone(true), release };
  } catch (error) {
    release();
    throw error;
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

// Models the garage may switch to stay parsed: a pinned reference keeps them in the cache, so
// switching back and forth clones a ready scene instead of re-downloading and re-parsing.
const pinned = new Map();
export function preloadCar(config, warm) {
  if (!config?.model) return Promise.resolve();
  if (!pinned.has(config.model)) {
    pinned.set(config.model, acquire(config.model).then(async ({ model }) => {
      // Upload the textures to the GPU now, one per frame, so the first time this car is
      // shown does not stall on a burst of texture uploads.
      if (!warm) return;
      const textures = new Set();
      model.traverse(o => { for (const m of [o.material].flat()) if (m) for (const v of Object.values(m)) if (v?.isTexture) textures.add(v); });
      for (const t of textures) { warm(t); await new Promise(r => requestAnimationFrame(r)); }
    }, () => { pinned.delete(config.model); }));
  }
  return pinned.get(config.model);
}

const COLUMN = new T.Vector3(0, 0, 1); // the steering pivot's local axis
const EYE_ABOVE_WHEEL = 0.27, EYE_BEHIND_WHEEL = 0.71; // fitted to the Ferrari and Bugatti cockpits

export async function makeCar(config = cars[0], onProgress, signal) {
  const root = new T.Group();
  const preset = materials();
  const geometries = new Set(), owned = new Set(Object.values(preset)), textures = new Set();
  let model, fallback = false, asset = null;
  const spec = { ...handling, ...config.handling };
  try {
    asset = await acquire(config.model, onProgress, signal);
    model = asset.model;
    model.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
    model.rotation.y = config.yaw ?? 0;
    const box = new T.Box3().setFromObject(model, true);
    const size = box.getSize(new T.Vector3());
    if (!(size.z > 0 && Number.isFinite(size.z))) throw new Error('Empty vehicle');
    const scale = (config.length || 4.52) / size.z;
    model.scale.multiplyScalar(scale);
    box.min.multiplyScalar(scale);
    box.max.multiplyScalar(scale);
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
    if (signal?.aborted) {
      for (const mat of owned) mat.dispose();
      throw error;
    }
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

  // Steering wheel: the artist's pieces are gathered under a pivot at the wheel's own centre,
  // turned to its column axis, so steering spins it in its plane. (The model node's origin is
  // elsewhere, so rotating that node swung the whole wheel sideways.) The axis is the
  // direction of least spread of the wheel's vertices: the normal of the rim's disc.
  const steer = (() => {
    if (fallback) return null;
    const pattern = config.steeringParts ? new RegExp(config.steeringParts) : null;
    const parts = [];
    model.traverse(o => { if (o.isMesh && pattern?.test(o.name || o.parent?.name || '')) parts.push(o); });
    if (!pattern) return null;
    model.traverse(o => { if (!o.isMesh && pattern.test(o.name || '')) o.traverse(c => { if (c.isMesh && !parts.includes(c)) parts.push(c); }); });
    if (!parts.length) return null;
    const pts = [];
    for (const mesh of parts) {
      const pos = mesh.geometry.attributes.position, toRoot = new T.Matrix4().multiplyMatrices(inverseRoot, mesh.matrixWorld);
      const every = Math.max(1, Math.floor(pos.count / 1500));
      for (let i = 0; i < pos.count; i += every) pts.push(new T.Vector3().fromBufferAttribute(pos, i).applyMatrix4(toRoot));
    }
    const centre = pts.reduce((a, v) => a.add(v), new T.Vector3()).multiplyScalar(1 / pts.length);
    // Covariance, then the eigenvector of the smallest eigenvalue by Jacobi rotations.
    const c = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const v of pts) { const d = [v.x - centre.x, v.y - centre.y, v.z - centre.z]; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) c[a][b] += d[a] * d[b]; }
    const vec = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    for (let sweep = 0; sweep < 12; sweep++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(c[p][q]) < 1e-12) continue;
      const th = 0.5 * Math.atan2(2 * c[p][q], c[q][q] - c[p][p]), cs = Math.cos(th), sn = Math.sin(th);
      for (let k = 0; k < 3; k++) { const a = c[k][p], b = c[k][q]; c[k][p] = cs * a - sn * b; c[k][q] = sn * a + cs * b; }
      for (let k = 0; k < 3; k++) { const a = c[p][k], b = c[q][k]; c[p][k] = cs * a - sn * b; c[q][k] = sn * a + cs * b; }
      for (let k = 0; k < 3; k++) { const a = vec[k][p], b = vec[k][q]; vec[k][p] = cs * a - sn * b; vec[k][q] = sn * a + cs * b; }
    }
    const least = [0, 1, 2].reduce((m, k) => (c[k][k] < c[m][m] ? k : m), 0);
    const axis = new T.Vector3(vec[0][least], vec[1][least], vec[2][least]).normalize();
    if (axis.z > 0) axis.negate(); // point at the driver (the car faces +z)
    const pivot = new T.Group();
    pivot.position.copy(centre);
    pivot.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), axis);
    root.add(pivot);
    pivot.updateMatrixWorld(true);
    for (const mesh of parts) pivot.attach(mesh);
    return { pivot, rest: pivot.quaternion.clone(), axis, centre, turn: new T.Quaternion() };
  })();
  // Driver's eye for the cockpit camera: behind and above the steering wheel's centre (the
  // seat sits behind the wheel in every car), unless the car config gives one.
  const cockpitEye = config.cockpitEye || (steer ? [steer.centre.x, steer.centre.y + EYE_ABOVE_WHEEL, steer.centre.z - EYE_BEHIND_WHEEL] : null);

  // Rear-view mirrors. A low-resolution view behind the car (rendered by the game in the
  // cockpit view) is shown on the model's own mirror glass where it has some
  // (config.mirrorGlass, a material-name pattern), otherwise on glass panels fitted to the
  // rear face of each door-mirror housing found above, plus an interior mirror.
  const mirrorBlank = new T.MeshStandardMaterial({ color: 0x1a1f24, roughness: 0.08, metalness: 0.9 });
  const mirrorView = new T.MeshBasicMaterial({ color: 0xffffff, fog: false });
  const mirrorSurfaces = [];
  const glassPattern = config.mirrorGlass ? new RegExp(config.mirrorGlass) : null;
  if (!fallback && glassPattern) {
    model.traverse(o => {
      if (!o.isMesh) return;
      const material = [o.material].flat().find(m => glassPattern.test(m?.name || ''));
      if (!material) return;
      const geometry = o.geometry.clone();
      const positions = geometry.attributes.position;
      const toRoot = new T.Matrix4().multiplyMatrices(inverseRoot, o.matrixWorld);
      const bounds = new T.Box2(), point = new T.Vector3(), xy = new T.Vector2();
      for (let i = 0; i < positions.count; i++) {
        point.fromBufferAttribute(positions, i).applyMatrix4(toRoot);
        bounds.expandByPoint(xy.set(point.x, point.y));
      }
      const size = bounds.getSize(new T.Vector2());
      const slot = material.name.endsWith('Left') ? 'left' : material.name.endsWith('Right') ? 'right' : 'center';
      const uv = new T.BufferAttribute(new Float32Array(positions.count * 2), 2);
      for (let i = 0; i < positions.count; i++) {
        point.fromBufferAttribute(positions, i).applyMatrix4(toRoot);
        mapMirrorUV(uv, i, (point.x - bounds.min.x) / size.x, (bounds.max.y - point.y) / size.y, slot, size.x / size.y);
      }
      geometry.setAttribute('uv', uv);
      o.geometry = geometry;
      geometries.add(geometry);
      mirrorSurfaces.push({ mesh: o, original: o.material });
    });
  }
  if (!fallback && !mirrorSurfaces.length) {
    // Each panel goes where the driver's eye actually sees that mirror: a ray from the
    // cockpit eye toward it lands on the model's own mirror (or housing), and the panel sits
    // just in front of that surface, facing the eye. Glass is ignored (the windscreen).
    const eye = new T.Vector3(...(cockpitEye || [0.32, 0.47, -0.18]))
    const solids = []
    model.traverse(o => { if (o.isMesh && ![o.material].flat().some(m => m?.transparent || (m?.opacity ?? 1) < 1 || /glass/i.test(m?.name || ''))) solids.push(o) })
    const ray = new T.Raycaster(), dir = new T.Vector3()
    const sight = target => {
      dir.subVectors(target, eye); const length = dir.length(); dir.normalize()
      ray.set(eye, dir); ray.far = length + 0.35
      const hit = ray.intersectObjects(solids, false).find(h => h.distance > 0.25)
      if (!hit) return null
      // The surface's own normal (car-local), turned toward the driver.
      const normal = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).transformDirection(inverseRoot) : dir.clone().negate()
      if (normal.dot(dir) > 0) normal.negate()
      const point = root.worldToLocal(hit.point.clone())
      return { at: point.clone().addScaledVector(normal, 0.006), point, normal, distance: hit.distance, hit }
    }
    // Fit a panel to the mirror the eye sees at `target`: the hit part's vertices within
    // 0.18 m of the hit give the mirror's centre and size; the panel then sits just in front
    // of the surface at that centre.
    const fit = (target, fallbackSize) => {
      const seen = sight(target)
      if (!seen) return null
      const mesh = seen.hit.object, pos = mesh.geometry.attributes.position
      const toRoot = new T.Matrix4().multiplyMatrices(inverseRoot, mesh.matrixWorld), local = root.worldToLocal(seen.hit.point.clone())
      const box = new T.Box3(), v = new T.Vector3(), around = local.clone()
      // Two passes: the second is centred on the first estimate, so a hit near one edge of
      // the mirror still finds all of it.
      for (let pass = 0; pass < 3; pass++) {
        box.makeEmpty()
        for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(toRoot); if (v.distanceTo(around) < 0.16) box.expandByPoint(v) }
        if (box.isEmpty()) break
        box.getCenter(around)
      }
      const size = box.isEmpty() ? new T.Vector3(...fallbackSize, 0) : box.getSize(new T.Vector3())
      const centre = box.isEmpty() ? local : box.getCenter(new T.Vector3())
      const front = sight(centre) || seen
      // The glass outline: vertices of the hit part near the centre that lie on the
      // mirror's face (close to its plane, normal toward the driver), traced as a convex
      // hull in the panel's own plane. The view then fills the glass edge to edge, whatever
      // its shape; a fixed rectangle left a grey margin of bare glass, and could not fill a
      // teardrop door mirror at all.
      const outline = box.isEmpty() ? null : glassOutline(mesh, toRoot, around, front)
      if (outline) return { at: front.at, normal: front.normal, outline }
      return { at: front.at, normal: front.normal, width: Math.min(0.34, Math.max(0.08, size.x * 0.96)), height: Math.min(0.16, Math.max(0.05, size.y * 0.92)) }
    }
    const panelAxes = (normal) => {
      const sideAxis = new T.Vector3().crossVectors(upright, normal).normalize()
      return [sideAxis, new T.Vector3().crossVectors(normal, sideAxis).normalize()]
    }
    function glassOutline(mesh, toRoot, around, front) {
      const pos = mesh.geometry.attributes.position, nor = mesh.geometry.attributes.normal
      const normalMatrix = new T.Matrix3().getNormalMatrix(toRoot)
      const [sideAxis, upAxis] = panelAxes(front.normal)
      const v = new T.Vector3(), n = new T.Vector3(), d = new T.Vector3(), points = []
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(toRoot)
        if (v.distanceTo(around) > 0.2) continue
        d.subVectors(v, front.point)
        if (Math.abs(d.dot(front.normal)) > 0.03) continue
        if (nor) { n.fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize(); if (Math.abs(n.dot(front.normal)) < 0.75) continue }
        points.push([d.dot(sideAxis), d.dot(upAxis)])
      }
      if (points.length < 6) return null
      // Monotone-chain convex hull.
      points.sort((a, b) => a[0] - b[0] || a[1] - b[1])
      const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
      const half = (list) => { const h = []; for (const q of list) { while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q) } h.pop(); return h }
      const hull = [...half(points), ...half([...points].reverse())]
      if (hull.length < 4) return null
      const xs = hull.map((q) => q[0]), ys = hull.map((q) => q[1])
      const width = Math.max(...xs) - Math.min(...xs), height = Math.max(...ys) - Math.min(...ys)
      // A misread (a whole housing, or a sliver) falls back to the measured rectangle.
      if (width < 0.06 || height < 0.03 || width > 0.4 || height > 0.2) return null
      return hull
    }
    const upright = new T.Vector3(0, 1, 0), side = new T.Vector3(), basis = new T.Matrix4()
    const panel = (at, width, height, slot, normal, outline) => {
      const shape = new T.Shape();
      let cx = 0, cy = 0;
      if (outline) {
        // The traced glass outline (panel-plane coordinates around `at`).
        const xs = outline.map((q) => q[0]), ys = outline.map((q) => q[1]);
        width = Math.max(...xs) - Math.min(...xs); height = Math.max(...ys) - Math.min(...ys);
        cx = (Math.max(...xs) + Math.min(...xs)) / 2; cy = (Math.max(...ys) + Math.min(...ys)) / 2;
        outline.forEach(([px, py], i) => (i ? shape.lineTo(px, py) : shape.moveTo(px, py)));
        shape.closePath();
      } else {
        const x = width * .5, y = height * .5, r = height * .28;
        shape.moveTo(-x + r, -y);
        shape.lineTo(x - r, -y);
        shape.quadraticCurveTo(x, -y, x, -y + r);
        shape.lineTo(x, y - r);
        shape.quadraticCurveTo(x, y, x - r, y);
        shape.lineTo(-x + r, y);
        shape.quadraticCurveTo(-x, y, -x, y - r);
        shape.lineTo(-x, -y + r);
        shape.quadraticCurveTo(-x, -y, -x + r, -y);
      }
      const g = new T.ShapeGeometry(shape, 4);
      const vertices = g.attributes.position, uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        mapMirrorUV(uv, i, .5 - (vertices.getX(i) - cx) / width, .5 - (vertices.getY(i) - cy) / height, slot, width / height);
      }
      const mesh = new T.Mesh(g, mirrorBlank)
      mesh.position.copy(at)
      root.add(mesh)
      if (normal) {
        // Lie flat on the mirror's surface, kept upright with the car.
        const [sideAxis, up] = panelAxes(normal)
        mesh.quaternion.setFromRotationMatrix(basis.makeBasis(sideAxis, up, normal))
      } else mesh.lookAt(root.localToWorld(eye.clone())) // +z (the front face) toward the driver
      mirrorSurfaces.push({ mesh, original: mirrorBlank, own: true })
    }
    for (const m of mirrors) {
      if (!m.count) continue
      const box = new T.Box3()
      for (const { mesh, indices } of m.members) {
        const pos = mesh.geometry.attributes.position, toRoot = new T.Matrix4().multiplyMatrices(inverseRoot, mesh.matrixWorld)
        for (const i of indices) box.expandByPoint(pointWorld.fromBufferAttribute(pos, i).applyMatrix4(toRoot))
      }
      const centre = box.getCenter(new T.Vector3())
      // Seen from the driver, the car's left (+x) is on the left.
      const f = fit(centre, [0.16, 0.09])
      if (f) panel(f.at, f.width, f.height, m.side > 0 ? 'left' : 'right', f.normal, f.outline)
    }
    for (const at of config.sideMirrors || []) {
      const f = fit(new T.Vector3(...at), [0.16, 0.09])
      if (f) panel(f.at, f.width, f.height, at[0] > 0 ? 'left' : 'right', f.normal, f.outline)
    }
    // Interior mirror: the first likely spot along the top of the windscreen the eye can see.
    const spots = config.interiorMirror ? [new T.Vector3(...config.interiorMirror)]
      : [[0, 0.64, 0.33], [0, 0.6, 0.2], [0, 0.56, 0.05], [0, 0.52, 0.45], [0, 0.55, -0.08]].map(v => new T.Vector3(...v))
    let placed = false
    if (config.interiorMirrorSize) {
      // The traced glass outline when it can be read; otherwise the measured centre and size.
      const traced = fit(spots[0], config.interiorMirrorSize)
      if (traced?.outline && traced.at.distanceTo(eye) < 1.1) { panel(traced.at, 0, 0, 'center', traced.normal, traced.outline); placed = true }
    }
    if (config.interiorMirrorSize && !placed) {
      // Measured centre and size: sit on the surface the eye sees there.
      const seen = sight(spots[0])
      const at = (seen?.at || spots[0]).clone()
      at.y += config.interiorMirrorHeightOffset ?? 0
      panel(at, ...config.interiorMirrorSize, 'center', seen?.normal)
      placed = true
    }
    for (const spot of placed ? [] : spots) {
      const f = fit(spot, [0.24, 0.065])
      if (f && f.at.distanceTo(eye) < 1.1) { panel(f.at, f.width, f.height, 'center', f.normal, f.outline); placed = true; break }
    }
    if (!placed) panel(spots[0], 0.24, 0.065, 'center')
  }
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
    /** The body paint material (garage effects blend its colour and glow). */
    paintMaterial() { return preset.paint },
    setMirrorView(texture) {
      if (mirrorView.map !== texture) { mirrorView.map = texture; mirrorView.needsUpdate = true; }
      for (const m of mirrorSurfaces) m.mesh.material = texture ? mirrorView : m.original;
    },
    mirrorSurfaces: mirrorSurfaces.map(m => m.mesh),
    cockpitEye,
    steeringCentre: steer?.centre.toArray(),
    /** Headlights; `beam: false` lights the lamps without a real light (no shader recompile). */
    lights(enabled, beam = enabled) { lamp.visible = beam; preset.front.emissiveIntensity = enabled ? 3.4 : 0.12; },
    update(pose,braking,steering) {
      root.position.copy(pose.position);
      root.quaternion.copy(pose.quaternion);
      preset.rear.emissiveIntensity = braking ? 3.0 : 0.45;
      // About 125° each way at full lock; positive steering (left) turns it anticlockwise.
      if (steer) steer.pivot.quaternion.copy(steer.rest).multiply(steer.turn.setFromAxisAngle(COLUMN, (steering || 0) * 2.2));
      for (let i = 0; i < mapped.length; i++) {
        const wheel = mapped[i], state = pose.wheels?.[i];
        if (!wheel || !state) continue;
        wheel.pivot.position.set(state.x ?? wheel.pivot.position.x, state.y, state.z ?? wheel.pivot.position.z);
        wheel.pivot.rotation.y = state.steering;
        wheel.spin.rotation.x = state.rotation;
      }
    },
    dispose() {
      mirrorBlank.dispose(); mirrorView.dispose();
      for (const m of mirrorSurfaces) if (m.own) m.mesh.geometry.dispose();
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
