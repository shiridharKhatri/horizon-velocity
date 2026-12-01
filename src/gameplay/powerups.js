// Arcade power-ups for online races, shared by the game and the multiplayer server.
// All of them are fictional game mechanics.
//
// - Pickup boxes sit in rows across the circuit. Driving through one gives a random item
//   (or coins when your hands are full). The server decides who got a box, so two drivers
//   can never collect the same one; it respawns a few seconds later.
// - Items are used with one key: nitro (a strong burst), shield (crash damage ignored for a
//   while) and repair (cosmetic damage removed at once).
// - Boost pads on the road give a short burst to whoever drives over them.

export const ITEMS = ['nitro', 'shield', 'repair']
export const ITEM_LABEL = { nitro: 'Nitro', shield: 'Shield', repair: 'Repair' }
/** Seconds an item's effect lasts (repair is instant). */
export const DURATION = { nitro: 2.6, shield: 6, repair: 0, pad: 1.3 }
/** Extra engine force while a burst is active (the physics caps nitrous at +35%). */
export const BURST_POWER = { nitro: 0.34, pad: 0.26 }
export const PICKUP_RADIUS = 2.4
export const RESPAWN_MS = 6000

/** Pickup boxes: rows of three across the road at fixed fractions of the lap. */
export function pickupSpots(track, lanes = [-3.6, 0, 3.6]) {
  const spots = []
  for (const [row, f] of [0.18, 0.44, 0.71].entries()) {
    for (const [col, lane] of lanes.entries()) {
      const p = track.lanePoint(track.length * f, lane)
      spots.push({ id: row * 3 + col, x: p.x, y: p.y, z: p.z })
    }
  }
  return spots
}

/** Boost pads in the middle of the road, 8 m long and 5 m wide. */
export function padSpots(track) {
  return [0.08, 0.56, 0.86].map((f, id) => {
    const s = track.length * f, p = track.sample(s)
    const d = Math.hypot(p.tx, p.tz) || 1
    return { id, s, x: p.x, y: p.y, z: p.z, tx: p.tx / d, tz: p.tz / d, yaw: p.yaw, half: 2.5, length: 8 }
  })
}

/** Is point p on the pad's rectangle? */
export function onPad(pad, p) {
  const dx = p.x - pad.x, dz = p.z - pad.z
  const along = dx * pad.tx + dz * pad.tz, across = dx * pad.tz - dz * pad.tx
  return Math.abs(along) <= pad.length / 2 && Math.abs(across) <= pad.half
}

/** Did the path a->b pass within `radius` of the spot? */
export function touches(spot, a, b, radius = PICKUP_RADIUS) {
  const dx = b.x - a.x, dz = b.z - a.z, len2 = dx * dx + dz * dz
  const t = len2 ? Math.max(0, Math.min(1, ((spot.x - a.x) * dx + (spot.z - a.z) * dz) / len2)) : 0
  return Math.hypot(a.x + dx * t - spot.x, a.z + dz * t - spot.z) <= radius
}

/**
 * What a box gives. `random` is 0..1. Drivers further back get nitro more often (a gentle
 * catch-up, as arcade racers do); a driver already holding an item gets coins instead.
 */
export function rollPickup(random, { holding = false, behind = 0 } = {}) {
  if (holding || random < 0.18) return { coins: 1 + Math.floor((random * 997) % 3) }
  const nitro = 0.42 + Math.min(0.25, behind * 0.08)
  const r = (random - 0.18) / 0.82
  if (r < nitro) return { item: 'nitro' }
  if (r < nitro + (1 - nitro) * 0.6) return { item: 'shield' }
  return { item: 'repair' }
}
