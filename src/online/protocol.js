export const version = 1;
export const roomCode = /^[A-F0-9]{12}$/;
export const maxPlayers = 8;
export const snapshotInterval = 50;

const bounded = (value, bound) => Number.isFinite(value) && Math.abs(value) <= bound;
const vector = (value, length, bound) =>
  Array.isArray(value) && value.length === length && value.every((n) => bounded(n, bound));

export function validPose(p) {
  return Number.isSafeInteger(p?.seq) && p.seq >= 0 &&
    Number.isSafeInteger(p.cut) && p.cut >= 0 &&
    vector(p.position, 3, 12000) && vector(p.rotation, 4, 1) &&
    Math.abs(Math.hypot(...p.rotation) - 1) < 0.02 &&
    Array.isArray(p.wheels) && p.wheels.length === 4 &&
    p.wheels.every((w) => Array.isArray(w) && w.length === 3 &&
      bounded(w[0], 1) && bounded(w[1], 1e9) && bounded(w[2], 1)) &&
    typeof p.lit === "boolean" && typeof p.braking === "boolean" &&
    Number.isFinite(p.wear) && p.wear >= 0 && p.wear <= 1;
}
