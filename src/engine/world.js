import * as T from 'three/webgpu'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import RAPIER from '@dimforge/rapier3d-compat'
import { pineGeometry, needleMaterial, terrainMaterial, barkMaterial } from './nature.js'
import { yieldToBrowser } from './loading.js'
import { alpine, circuitRoute } from '../config/circuits.js'

// The circuit's centreline is shared with the multiplayer server (src/config/circuits.js).
const elevation = alpine.elevation
const { curve, length, route } = circuitRoute(alpine, T)
const section = (i, offset, lift=0) => {
  const p=route[i], next=route[(i+1)%(route.length-1)]
  const dx=next.x-p.x,dz=next.z-p.z,d=Math.hypot(dx,dz)
  return [p.x+offset*dz/d,p.y+lift,p.z-offset*dx/d]
}
// Cache candidate segments in metre-space; distance to sparse route samples left
// scalloped grip/grass boundaries and missed the inside of bends.
const cells = new Map(), cellSize = 32
for (let i = 0; i < route.length-1; i++) {
  const a = route[i], b = route[i+1]
  for (let x = Math.floor((Math.min(a.x,b.x)-86)/cellSize); x <= Math.floor((Math.max(a.x,b.x)+86)/cellSize); x++) {
    for (let z = Math.floor((Math.min(a.z,b.z)-86)/cellSize); z <= Math.floor((Math.max(a.z,b.z)+86)/cellSize); z++) {
      const key = x+','+z
      if (!cells.has(key)) cells.set(key, [])
      cells.get(key).push(i)
    }
  }
}
function roadDistance(x,z) {
  let d2 = Infinity
  const candidates = cells.get(Math.floor(x/cellSize)+','+Math.floor(z/cellSize))
  if (!candidates) return Infinity
  for (const i of candidates) {
    const a = route[i], b = route[i+1], dx = b.x-a.x, dz = b.z-a.z
    const t = Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz)))
    d2 = Math.min(d2,(a.x+t*dx-x)**2+(a.z+t*dz-z)**2)
  }
  return Math.sqrt(d2)
}
function land(x,z,d=roadDistance(x,z)) {
  const t=T.MathUtils.smoothstep(d,16,85)
  return elevation(x,z)-0.32+t*(4*Math.sin(x*.033)*Math.cos(z*.024)+8*Math.sin(x*.019+z*.012))
}
// Seeded value noise and a ridged multifractal give mountains sharp crests and gullies.
function lattice(ix,iz){let h=Math.imul(ix,374761393)+Math.imul(iz,668265263)|0;h=Math.imul(h^h>>>13,1274126177);return((h^h>>>16)>>>0)/4294967296*2-1}
function valueNoise(x,z){
  const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz,u=fx*fx*(3-2*fx),v=fz*fz*(3-2*fz)
  const a=lattice(ix,iz),b=lattice(ix+1,iz),c=lattice(ix,iz+1),d=lattice(ix+1,iz+1)
  return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v
}
function ridged(x,z){
  let sum=0,amp=1,freq=1,weight=1
  for(let o=0;o<5;o++){
    let n=1-Math.abs(valueNoise(x*freq+o*17.3,z*freq-o*9.1));n*=n*weight
    weight=Math.min(1,n*2);sum+=n*amp;amp*=.5;freq*=2.03
  }
  return sum
}
// The distant mesh tucks under the playable terrain and rises into the ranges beyond
// its edge, so there is no gap or cliff where the two meshes meet.
const NEAR_HALF=580, NEAR_CX=150, NEAR_CZ=100
function distantHeight(x,z){
  const outside=Math.max(Math.abs(x-NEAR_CX),Math.abs(z-NEAR_CZ))-NEAR_HALF
  if(outside<-12)return land(x,z)-6
  const t=T.MathUtils.smoothstep(outside,-12,140)
  return land(x,z)*(1-t)+(ridge(x,z)-14)*t-1.5*(1-t)
}
function ridge(x,z) {
  const angle=Math.atan2(z-100,x-150), r=Math.hypot(x-150,z-100)
  const relief=124+57*Math.sin(angle*9)+26*Math.sin(angle*21)+17*Math.cos(angle*37)
  const crest=Math.max(0,1-Math.abs(r-760)/320)
  const fractures=14*Math.abs(Math.sin(x*.038+z*.013))+8*Math.sin(z*.081+x*.039)+5*Math.cos(x*.16-z*.06)
  const hinterland=Math.max(0,1-Math.abs(r-1080)/185)*(192+57*Math.sin(angle*12)+35*Math.cos(angle*29))
  const crags=ridged(x*.0042,z*.0042)
  return Math.max(crest*(relief*.75+fractures+crags*95),hinterland*(.7+crags*.45))+20*Math.sin(x*.023)*Math.sin(z*.03)
}
function strip(a,b,y,dashed=false){
 const vertices=[],uv=[],indices=[]
 for(let i=0;i<route.length-1;i++){
  if(dashed && i%4>1)continue
  const n=vertices.length/3
  for(const [j,s] of [[i,a],[i,b],[i+1,a],[i+1,b]]){
   const vertex = section(j,s,y)
   if (Math.abs(s) > 7) vertex[1] = land(vertex[0],vertex[2])
   vertices.push(...vertex)
   uv.push(s/5,j*length/(route.length-1)/5)
  }
  indices.push(n,n+2,n+1,n+1,n+2,n+3)
 }
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
 g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
 g.setIndex(indices);g.computeVertexNormals()
 return g
}

export async function makeWorld(scene, physics){
 const group=new T.Group(),colliders=[],textures=[],owned=new Set()
 scene.add(group)
 const skyLoading=new HDRLoader().loadAsync('/assets/hdri/sky.hdr').catch(()=>null)
 const mesh=(geo,mat)=>{
  const m=new T.Mesh(geo,mat);m.receiveShadow=true;group.add(m);return m
 }
 function collider(shape,surface){
  const col=physics.world.createCollider(shape)
  col.surface=surface
  colliders.push(col)
 }
 function solidMesh(g,surface){
  collider(RAPIER.ColliderDesc.trimesh(g.attributes.position.array,new Uint32Array(g.index.array),RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(.9),surface)
 }
 const loader=new T.TextureLoader()
 function texture(file,color=false){
  const tex=loader.load('/assets/'+file,undefined,undefined,()=>console.warn('Environment texture unavailable',file))
  if(color)tex.colorSpace=T.SRGBColorSpace
  tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.anisotropy=4;textures.push(tex);return tex
 }
 const grass=texture('textures/grass.jpg',true)
 const rock=texture('textures/rock.jpg',true)
 async function terrain(size, subdivisions, background){
  const g=new T.PlaneGeometry(size,size,subdivisions,subdivisions).rotateX(-Math.PI/2)
  const pos=g.attributes.position,uv=g.attributes.uv,colors=[],color=new T.Color()
  for(let i=0;i<pos.count;i++){
   if(i && i%4096===0)await yieldToBrowser()
   const x=pos.getX(i)+150,z=pos.getZ(i)+100
   const h=background?distantHeight(x,z):land(x,z)
   pos.setXYZ(i,x,h,z);uv.setXY(i,x/(background?22:5),z/(background?22:5))
   color.set(background?(h>100?'#cabcb0':'#697969'):'#bac5a0')
   color.multiplyScalar(.86+.14*Math.cos(x*.073+z*.091))
   colors.push(color.r,color.g,color.b)
  }
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  g.computeVertexNormals()
  mesh(g,terrainMaterial(grass,rock,background))
  solidMesh(g,'terrain')
 }
 await terrain(1160,192,false)
 await yieldToBrowser()
 await terrain(2600,320,true)
 await yieldToBrowser()
 const asphalt=new T.MeshStandardMaterial({map:texture('textures/asphalt-diffuse.jpg',true),normalMap:texture('textures/asphalt-nor_gl.jpg'),roughnessMap:texture('textures/asphalt-rough.jpg'),normalScale:new T.Vector2(.35,.35),color:0xc2c2c2})
 const gravel=new T.MeshStandardMaterial({map:rock,color:0xb8ae94,roughness:1})
 for (const shoulder of [strip(-7.1,-6,0),strip(6,7.1,0)]) {
  mesh(shoulder,gravel);solidMesh(shoulder,'gravel')
 }
 const pavement=strip(-6,6,0)
 mesh(pavement,asphalt);solidMesh(pavement,'asphalt')
 const paint=new T.MeshStandardMaterial({color:0xeee9d4,roughness:.95})
 mesh(strip(-5.56,-5.44,.025),paint);mesh(strip(5.44,5.56,.025),paint)
 mesh(strip(-.08,.08,.028,true),paint)
 const rand=(()=>{let s=1492;return ()=>((s=Math.imul(1664525,s)+1013904223>>>0)/4294967296)})()
 const dummy=new T.Object3D()
 function instances(g,m,transforms){
  const obj=new T.InstancedMesh(g,m,transforms.length)
  transforms.forEach(([x,y,z,sx,sy,sz,yaw=0],i)=>{
   dummy.position.set(x,y,z);dummy.scale.set(sx,sy,sz);dummy.rotation.set(0,yaw,0)
   dummy.updateMatrix();obj.setMatrixAt(i,dummy.matrix)
  });obj.computeBoundingSphere();group.add(obj);return obj
 }
 const posts=[],rails=[],markers=[]
 for(let i=0;i<route.length-1;i+=2){
  for(const side of [-1,1]){
   const a=section(i,side*6.7), b=section((i+2)%(route.length-1),side*6.7)
   if(i%8===0)markers.push([a[0],a[1]+.3,a[2],.14,1.25,.18])
   if(i<65||i>154&&i<267){
    if(side<0)continue
    const dx=b[0]-a[0],dz=b[2]-a[2], angle=Math.atan2(dx,dz), distance=Math.hypot(dx,dz)
    const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2+.64,z=(a[2]+b[2])/2
    posts.push([a[0],a[1]+.22,a[2],.12,1.05,.14])
    rails.push([x,y,z,.15,.26,distance+.03,angle])
    collider(RAPIER.ColliderDesc.cuboid(.1,.4,distance/2).setTranslation(x,y-.12,z).setRotation({x:0,y:Math.sin(angle/2),z:0,w:Math.cos(angle/2)}),'metal')
   }
  }
 }
 const steel=new T.MeshStandardMaterial({color:0xa3a8a3,metalness:.65,roughness:.43})
 const box=new T.BoxGeometry()
 instances(box,steel,posts);instances(box,steel,rails)
 // Marker posts are breakable: a sensor detects the car, then the post becomes a loose body.
 const markerMesh=instances(box,paint,markers)
 const breakable=new Map(),loose=[],hidden=new T.Matrix4().makeScale(0,0,0)
 markers.forEach(([x,y,z,sx,sy,sz],i)=>{
  const c=physics.world.createCollider(RAPIER.ColliderDesc.cuboid(sx/2+.05,sy/2,sz/2+.05).setTranslation(x,y,z).setSensor(true))
  colliders.push(c);breakable.set(c.handle,{i,x,y,z,sx,sy,sz,collider:c})
 })
 function breakMarker(handle,velocity){
  const m=breakable.get(handle)
  if(!m)return null
  breakable.delete(handle)
  physics.world.removeCollider(m.collider,false)
  colliders.splice(colliders.indexOf(m.collider),1)
  markerMesh.setMatrixAt(m.i,hidden);markerMesh.instanceMatrix.needsUpdate=true
  if(loose.length>=10){const old=loose.shift();physics.world.removeRigidBody(old.body);group.remove(old.mesh)}
  const body=physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(m.x,m.y+.1,m.z)
   .setLinvel(velocity.x*.8,2+Math.random()*2,velocity.z*.8).setAngvel({x:(Math.random()-.5)*12,y:(Math.random()-.5)*6,z:(Math.random()-.5)*12}))
  physics.world.createCollider(RAPIER.ColliderDesc.cuboid(m.sx/2,m.sy/2,m.sz/2).setDensity(120).setFriction(.8),body)
  const mesh=new T.Mesh(box,paint);mesh.scale.set(m.sx,m.sy,m.sz);mesh.castShadow=true;group.add(mesh)
  loose.push({body,mesh})
  return {x:m.x,y:m.y,z:m.z}
 }
 const forest=new Map(), clusters=[]
 for(let i=0;i<1800;i++){
  if(i && i%300===0)await yieldToBrowser()
  const x=rand()*1100-400,z=rand()*1000-380,d=roadDistance(x,z)
  if(d<12||Math.sin(x*.016+z*.023)>.8)continue
  const h=5+rand()*12,y=land(x,z,d),yaw=rand()*6.28
  const cx=Math.floor(x/110),cz=Math.floor(z/110),key=cx+","+cz
  if(!forest.has(key))forest.set(key,{x:(cx+.5)*110,z:(cz+.5)*110,trunks:[],crowns:[],tints:[]})
  const {trunks,crowns,tints}=forest.get(key)
  trunks.push([x,y+h*.38,z,h*.026,h*.78,h*.026,yaw])
  // Solid trunk: a car stops against a tree instead of passing through it.
  collider(RAPIER.ColliderDesc.cylinder(h*.3,Math.max(.2,h*.028)).setTranslation(x,y+h*.3,z).setFriction(.6),'wood')
  const spread=.85+rand()*.3
  crowns.push([x,y,z,h*spread,h,h*spread,yaw])
  tints.push(.5+rand()*.3)
 }
 const trunkGeometry=new T.CylinderGeometry(.1,1,1,7),bark=barkMaterial()
 const foliage=pineGeometry(rand)
 const needles=needleMaterial(texture('vegetation/twig.jpg',true),texture('vegetation/twig-alpha.png'),0xffffff,0)
 const tint=new T.Color()
 for(const cell of forest.values()){
  const crowns=instances(foliage,needles,cell.crowns)
  // Per-tree colour: darker blue-green to lighter yellow-green.
  cell.tints.forEach((v,i)=>crowns.setColorAt(i,tint.setRGB(v*.9,v*1.02,v*.72)))
  crowns.instanceColor.needsUpdate=true
  const objects=[crowns,instances(trunkGeometry,bark,cell.trunks)]
  clusters.push({...cell,objects})
 }
 // Broken rock outcrops and verge plants mark cut slopes and road edges.
 const boulders=[],verge=[]
 for(let i=0;i<1100;i++){
  if(i && i%300===0)await yieldToBrowser()
  const j=Math.floor(rand()*(route.length-1)),side=rand()<.5?-1:1
  const [x,,z]=section(j,side*(7.35+rand()**2*21))
  const h=land(x,z),size=.16+rand()**4*1.65
  if(i%3===0){
   const yaw=rand()*6
   boulders.push([x,h+size*.14,z,size*1.6,size*.75,size,yaw])
   // Rocks large enough to stop a car get a matching rounded box; pebbles are driven over.
   if(size>.4)collider(RAPIER.ColliderDesc.roundCuboid(size*1.2,size*.45,size*.72,size*.12)
    .setTranslation(x,h+size*.14,z).setRotation({x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)}).setFriction(.7),'stone')
  }
  else verge.push([x,h-.04,z,.35+rand()*.7,.27+rand()*.46,.35+rand()*.8,rand()*6])
 }
 const stoneGeo=new T.IcosahedronGeometry(1,0)
 instances(stoneGeo,new T.MeshStandardMaterial({map:rock,color:0xaca995,roughness:1,flatShading:true}),boulders)
 instances(foliage,needleMaterial(needles.map,needles.alphaMap,0x9aa070,0),verge)
 const sky=await skyLoading
 if(sky){sky.mapping=T.EquirectangularReflectionMapping;scene.environment=sky;scene.background=sky;scene.backgroundIntensity=.85;scene.environmentIntensity=.9;textures.push(sky)}
 else scene.background=new T.Color(0xb2c5cf)
 scene.fog=new T.FogExp2(0xb8c3c3,.0013)
 let cellX,cellZ,activeChunks=0,shadowRange=0
 function nearestRoad(p){
  const candidates=route.slice(0,-1).map((a,i)=>({i,d:(p.x-a.x)**2+(p.z-a.z)**2})).sort((a,b)=>a.d-b.d)
  for(const {i} of candidates){
   const a=route[i],b=route[i+1],at={position:{x:a.x,y:a.y+.65,z:a.z},yaw:Math.atan2(b.x-a.x,b.z-a.z)}
   if(physics.canRecoverAt(at))return at
  }
  return null
 }
 const worldHeight=(x,z)=>Math.max(Math.abs(x-NEAR_CX),Math.abs(z-NEAR_CZ))>NEAR_HALF?distantHeight(x,z):land(x,z)
 const outOfBounds=(p)=>Math.max(Math.abs(p.x-NEAR_CX),Math.abs(p.z-NEAR_CZ))>1240
 return {route,nearestRoad,outOfBounds,surfaceAt(x,z){const d=roadDistance(x,z);return d<6?'asphalt':d<7.1?'gravel':'grass'},heightAt:worldHeight,
  // Grass grows off the tarmac and gravel, on ground that is not steep rock.
  grassAllowed(x,z){const d=roadDistance(x,z);if(d<7.6)return false;const e=1.5,h=land(x,z,d);return Math.abs(land(x+e,z,d)-h)+Math.abs(land(x,z+e,d)-h)<1.1},setShadowRange(r){shadowRange=r;cellX=undefined},gripAt(x,z){const d=roadDistance(x,z);return d<6?1:d<7.1?.82:.73},get activeChunks(){return activeChunks},breakMarker,update(pos){
  for(const l of loose){const t=l.body.translation(),r=l.body.rotation();l.mesh.position.set(t.x,t.y,t.z);l.mesh.quaternion.set(r.x,r.y,r.z,r.w)}
  const cx=Math.floor(pos.x/32),cz=Math.floor(pos.z/32)
  if(cx===cellX&&cz===cellZ)return
  cellX=cx;cellZ=cz;activeChunks=0
  for(const cell of clusters){
   const d2=(pos.x-cell.x)**2+(pos.z-cell.z)**2
   const visible=d2<480**2
   if(visible)activeChunks++
   // Only nearby forest cells render into the shadow cascades.
   const shadows=d2<(shadowRange+40)**2
   for(const object of cell.objects){object.visible=visible;object.castShadow=shadows}
  }
 },dispose(){
  for(const l of loose)physics.world.removeRigidBody(l.body)
  for(const c of colliders)physics.world.removeCollider(c,true)
  group.traverse(o=>{if(o.geometry)owned.add(o.geometry);if(o.material)owned.add(o.material);if(o.isInstancedMesh)o.dispose()})
  owned.forEach(o=>o.dispose());textures.forEach(t=>t.dispose())
  scene.environment=null;scene.background=null;scene.remove(group)
 }}
}
