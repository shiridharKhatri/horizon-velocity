export const defaultBindings = {
  throttle: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], handbrake: ['Space'],
  camera: ['KeyC'], reset: ['KeyR'], fullscreen: ['KeyF'], lights: ['KeyL'],
  map: ['KeyM'], pause: ['Escape'], photo: ['KeyP'], shiftUp: ['KeyE'], shiftDown: ['KeyQ']
}
const driving = new Set(['throttle','brake','left','right','handbrake'])
export function deadZone(value, threshold = 0.12) {
  return Math.sign(value) * Math.max(0, Math.abs(value) - threshold) / (1 - threshold)
}

export class Input {
  constructor(onAction = () => {}, bindings = {}, target = globalThis.window) {
    this.down = new Set()
    this.state = {}
    this.device = 'Keyboard'
    this.configure({})
    this.bindings = { ...defaultBindings, ...bindings }
    this.target = target
    this.controller = new AbortController()
    const options = {signal: this.controller.signal}
    target?.addEventListener('keydown', event => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.target?.closest?.('input,select,textarea,[contenteditable=true]')) return
      const name = Object.keys(this.bindings).find(key => this.bindings[key].includes(event.code))
      if (!name) return
      if (event.code === 'Space' && event.target?.closest?.('button')) return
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
    this.bindings = { ...defaultBindings, ...settings.bindings }
    this.sensitivity = settings.steeringSensitivity ?? 1
    this.controllerSensitivity = settings.controllerSensitivity ?? 1
    this.smoothing = settings.smoothing ?? 0.5
    this.clear()
  }
  clear() {
    this.down.clear()
    Object.assign(this.state, {throttle: 0, brake: 0, steer: 0, handbrake: false})
  }
  sample(dt) {
    const key = name => Number(this.bindings[name].some(code => this.down.has(code)))
    const pads = this.target?.navigator?.getGamepads?.()
    const pad = pads && Array.from(pads).find(p => p?.connected && p.mapping === 'standard')
    const axis = deadZone(pad?.axes[0] || 0)
    const gas = pad?.buttons[7]?.value || 0
    const brake = pad?.buttons[6]?.value || 0
    if (gas || brake || axis) this.device = 'Gamepad'
    const blend = 1 - Math.exp(-Math.max(0,dt) * 15)
    const steerBlend = 1 - Math.exp(-Math.max(0, dt) * (24 - 18 * this.smoothing))
    const steer = axis ? -axis * this.controllerSensitivity : (key('left') - key('right')) * this.sensitivity
    const s = this.state
    s.steer += (Math.max(-1, Math.min(1, steer)) - s.steer) * steerBlend
    s.throttle += (Math.max(gas,key('throttle')) - s.throttle) * blend
    s.brake += (Math.max(brake,key('brake')) - s.brake) * blend
    s.handbrake = Boolean(key('handbrake') || pad?.buttons[0]?.pressed)
    return s
  }
  dispose() {
    this.controller.abort()
    this.clear()
  }
}
