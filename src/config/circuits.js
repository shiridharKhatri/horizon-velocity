// Race circuits shared by the game and the multiplayer server, so both build exactly the
// same centreline (and so the same gates). `three` is passed in: the game uses three/webgpu,
// the server plain three; both have the same CatmullRomCurve3.

/** Alpine Frontier's fictional mountain circuit (metres; +x east, +z south). */
export const alpine = Object.freeze({
  id: 'alpine',
  name: 'Alpine Circuit',
  laps: 3,
  gates: 12,
  // Carriageway half-width is about 6 m (guardrails sit at 6.7 m); gates accept a little more.
  halfWidth: 8,
  knots: [[0,0],[0,90],[36,180],[130,237],[165,318],[267,345],[344,252],[297,155],[357,53],[321,-55],[221,-91],[130,-155],[52,-149],[0,-68]],
  elevation: (x, z) => 6 * Math.sin(x / 160) + 4 * Math.sin(z / 110),
})

/**
 * Pokhara's Lakeside Circuit runs on real streets. Its centreline is built by the geodata
 * pipeline from the OSM road graph (regions.js `circuit.via`) and stored in the region
 * manifest, which the game and the server both read. Many of its streets are only ~5 m wide,
 * so boxes sit closer together and gates fit each street.
 */
export const pokhara = Object.freeze({
  id: 'pokhara',
  name: 'Lakeside Circuit',
  laps: 3,
  gates: 14,
  halfWidth: 6.5,
  pickupLanes: [-1.6, 0, 1.6],
  manifest: '/regions/pokhara/manifest.json',
})

/** Circuits by region id: regions without one are free roam online. */
export const circuits = Object.freeze({ alpine, pokhara })

/** The closed centreline: {curve, length, route} with 450 evenly spaced points (+1 closing). */
export function circuitRoute(circuit, THREE) {
  if (!circuit.knots) throw new Error(circuit.name + ' is built from map data; read its route from the manifest')
  const curve = new THREE.CatmullRomCurve3(circuit.knots.map(([x, z]) => new THREE.Vector3(x, circuit.elevation(x, z), z)), true)
  const route = curve.getSpacedPoints(450).map(p => ({ x: p.x, y: circuit.elevation(p.x, p.z), z: p.z }))
  return { curve, length: curve.getLength(), route }
}
