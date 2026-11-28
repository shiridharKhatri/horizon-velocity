import fs from 'node:fs';
import { Box3, Vector3, Matrix4, Quaternion } from 'three';

const bytes = fs.readFileSync(process.argv[2]);
let doc;
if (bytes.toString('ascii', 0, 4) === 'glTF') {
  if (bytes.readUInt32LE(8) !== bytes.length) throw new Error('Incomplete GLB');
  doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
} else doc = JSON.parse(bytes);
if (doc.asset.version !== '2.0') throw new Error('Expected glTF 2.0');
const bounds = new Box3();
let triangles = 0;
function visit(index, parent) {
  const n = doc.nodes[index];
  const local = n.matrix ? new Matrix4().fromArray(n.matrix) : new Matrix4().compose(
    new Vector3(...(n.translation || [0,0,0])), new Quaternion(...(n.rotation || [0,0,0,1])),
    new Vector3(...(n.scale || [1,1,1])));
  const world = parent.clone().multiply(local);
  for (const p of doc.meshes?.[n.mesh]?.primitives || []) {
    const positions = doc.accessors[p.attributes.POSITION];
    if (positions.min && positions.max) bounds.union(new Box3(new Vector3(...positions.min), new Vector3(...positions.max)).applyMatrix4(world));
    const count = doc.accessors[p.indices]?.count ?? positions.count;
    if ((p.mode ?? 4) === 4) triangles += count / 3;
    if ([5,6].includes(p.mode)) triangles += Math.max(0, count - 2);
  }
  for (const child of n.children || []) visit(child, world);
}
for (const index of doc.scenes[doc.scene || 0].nodes) visit(index, new Matrix4());
const names = doc.nodes.map(n => n.name).filter(Boolean);
console.log(JSON.stringify({dimensions: bounds.getSize(new Vector3()), triangles, meshes: names,
  potentialWheels: names.filter(n => /wheel|tire|rim/i.test(n)), materials: doc.materials?.map(m => m.name),
  images: doc.images?.map(i => i.uri || i.mimeType) || [], extensions: doc.extensionsUsed }, null, 2));
