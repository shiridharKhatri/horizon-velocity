export function createBoost() {
  return { charge: 1, output: 0, delay: 0 }
}
export function advanceBoost(state, dt, enabled, holding, accelerating, tune) {
  const active = enabled && holding && accelerating && state.charge > 0
  if (active) {
    state.charge = Math.max(0, state.charge - dt / tune.duration)
    state.delay = 2
  } else {
    state.delay = Math.max(0, state.delay - dt)
    if (enabled && !holding && !state.delay) state.charge = Math.min(1, state.charge + dt / 9)
  }
  state.output += (Number(active) - state.output) * (1 - Math.exp(-dt * 13))
  return active ? state.output * tune.power : 0
}
