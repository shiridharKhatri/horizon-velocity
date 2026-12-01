export const defaultBindings = {
  throttle: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], handbrake: ['Space'],
  boost: ['ShiftLeft', 'ShiftRight'], camera: ['KeyC'], reset: ['KeyR'], fullscreen: ['KeyF'], lights: ['KeyL'],
  map: ['KeyM'], pause: ['Escape'], photo: ['KeyP'], shiftUp: ['KeyE'], shiftDown: ['KeyQ'], item: ['KeyX']
}
const driving = new Set(['throttle','brake','left','right','handbrake','boost'])
export function deadZone(value, threshold = 0.12) {
  return Math.sign(value) * Math.max(0, Math.abs(value) - threshold) / (1 - threshold)
}

export class Input {
  constructor(onAction = () => {}, bindings = {}, target = globalThis.window) {
    this.onAction = onAction
    this.down = new Set()
    this.state = {}
    this.device = 'Keyboard'
    this.configure({})
    this.bindings = { ...defaultBindings, ...bindings }
    this.target = target
    this.controller = new AbortController()
    const options = {signal: this.controller.signal}
    target?.addEventListener('keydown', event => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        // Modifiers can swallow subsequent keyup events on macOS/browsers; drop held keys so none jam.
        this.down.clear()
        return
      }
      if (event.target?.closest?.('input,select,textarea,[contenteditable=true]')) return
      const name = Object.keys(this.bindings).find(key => this.bindings[key].includes(event.code))
      if (!name) return
      if (event.code === 'Space' && event.target?.closest?.('.overlay button')) return
      event.preventDefault()
      this.device = 'Keyboard'
      this.down.add(event.code)
      if (!event.repeat && !driving.has(name)) onAction(name)
    }, options)
    target?.addEventListener('keyup', event => this.down.delete(event.code), options)
    target?.addEventListener('blur', () => this.clear(), options)
    target?.document?.addEventListener('visibilitychange', () => this.clear(), options)
  }
  configure(settings) {
    const next = { ...defaultBindings, ...settings.bindings }
    const bindingsChanged = this.bindings && JSON.stringify(next) !== JSON.stringify(this.bindings)
    this.bindings = next
    this.sensitivity = settings.steeringSensitivity ?? 1
    this.controllerSensitivity = settings.controllerSensitivity ?? 1
    this.smoothing = settings.smoothing ?? 0.5
    if (!this.bindings || bindingsChanged || !Object.keys(this.state).length) this.clear()
  }
  clear() {
    this.down.clear()
    Object.assign(this.state, {throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false})
  }
  sample(dt) {
    if (this.target?.document?.hidden) { this.clear(); return this.state }
    const stepDt = Math.max(0, dt)
    const key = name => Number(this.bindings[name].some(code => this.down.has(code)))
    const pads = this.target?.navigator?.getGamepads?.()
    const pad = pads && Array.from(pads).find(p => p?.connected && p.mapping === 'standard')
    const axis = deadZone(pad?.axes[0] || 0)
    const gas = pad?.buttons[7]?.value || 0
    const brake = pad?.buttons[6]?.value || 0
    if (gas || brake || axis) this.device = 'Gamepad'
    const rate = rate => 1 - Math.exp(-stepDt * rate)
    const s = this.state
    const targetThrottle = Math.max(gas, key('throttle'))
    const targetBrake = Math.max(brake, key('brake'))
    const keySteer = key('left') - key('right')
    const targetSteer = Math.max(-1, Math.min(1, keySteer ? keySteer * this.sensitivity : -axis * this.controllerSensitivity))
    const returning = targetSteer === 0 || targetSteer * s.steer < 0
    const steerBlend = rate((returning ? 42 : 34) - 16 * this.smoothing)
    s.steer += (targetSteer - s.steer) * steerBlend
    s.throttle += (targetThrottle - s.throttle) * rate(targetThrottle < s.throttle ? 50 : 22)
    s.brake += (targetBrake - s.brake) * rate(targetBrake < s.brake ? 50 : 32)
    s.boost = Boolean(key('boost') || pad?.buttons[1]?.pressed)
    // Gamepad X / square uses the held race item (edge-triggered, like the keyboard key).
    const itemButton = Boolean(pad?.buttons[2]?.pressed)
    if (itemButton && !this.padItem) this.onAction?.('item')
    this.padItem = itemButton
    s.handbrake = Boolean(key('handbrake') || pad?.buttons[0]?.pressed)
    return s
  }
  dispose() {
    this.controller.abort()
    this.clear()
  }
}
