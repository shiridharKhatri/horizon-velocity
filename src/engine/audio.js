// Oscillator pair provides the harmonics of the fictional drivetrain.
export class MotorSound {
  async start() {
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext()
        this.output = this.ctx.createGain()
        this.output.gain.value = 0
        this.output.connect(this.ctx.destination)
        this.filter = this.ctx.createBiquadFilter()
        this.filter.frequency.value = 280
        this.filter.Q.value = .65
        this.filter.connect(this.output)
        this.oscillators = ['sawtooth','triangle'].map(type => {
          const oscillator = this.ctx.createOscillator()
          oscillator.type = type
          oscillator.connect(this.filter)
          oscillator.start()
          return oscillator
        })
        this.outside = this.ctx.createGain()
        this.outside.gain.value = 0
        this.outside.connect(this.ctx.destination)
        this.abort = new AbortController()
        this.loadForest(this.ctx, this.abort.signal)
      }
      await this.ctx.resume()
    } catch (error) {
      console.warn('Audio output unavailable',error.message)
    }
  }

  async loadForest(context, signal) {
    try {
      const response = await fetch('/assets/audio/forest.mp3', {signal})
      if (!response.ok) throw new Error('Forest recording unavailable')
      const recording = await context.decodeAudioData(await response.arrayBuffer())
      if (signal.aborted) return
      this.forest = context.createBufferSource()
      this.forest.buffer = recording
      this.forest.loop = true
      this.forest.connect(this.outside)
      this.forest.start()
    } catch (error) {
      if (!signal.aborted) console.warn('Ambient audio unavailable',error.message)
    }
  }

  update(rpm, volume) {
    if (!this.oscillators) return
    const time = this.ctx.currentTime
    const fundamental = 20 + rpm / 55
    this.oscillators[0].frequency.setTargetAtTime(fundamental,time,.085)
    this.oscillators[1].frequency.setTargetAtTime(fundamental * 1.501,time,.085)
    this.filter.frequency.setTargetAtTime(240 + rpm * .11,time,.12)
    this.output.gain.setTargetAtTime(volume * .031,time,.06)
    this.outside.gain.setTargetAtTime(volume * .23,time,.1)
  }

  /** Crash sound: a low thump plus a filtered noise crunch, louder for harder hits. */
  impact(strength, volume) {
    if (!this.ctx || volume <= 0) return
    const ctx = this.ctx, now = ctx.currentTime
    const level = Math.min(1, strength / 25) * volume * 2.2
    const length = Math.floor(ctx.sampleRate * (0.25 + Math.min(0.5, strength * 0.02)))
    this.noise ??= (() => {
      const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
      const data = buffer.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
      return buffer
    })()
    const crunch = ctx.createBufferSource(); crunch.buffer = this.noise
    const band = ctx.createBiquadFilter(); band.type = 'bandpass'; band.frequency.value = 900 + Math.random() * 700; band.Q.value = 0.7
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(level, now); gain.gain.exponentialRampToValueAtTime(0.001, now + length / ctx.sampleRate)
    crunch.connect(band).connect(gain).connect(ctx.destination)
    crunch.start(now, Math.random() * 0.5, length / ctx.sampleRate)
    const thump = ctx.createOscillator(); thump.type = 'sine'
    thump.frequency.setValueAtTime(95, now); thump.frequency.exponentialRampToValueAtTime(38, now + 0.25)
    const tg = ctx.createGain(); tg.gain.setValueAtTime(level * 1.4, now); tg.gain.exponentialRampToValueAtTime(0.001, now + 0.3)
    thump.connect(tg).connect(ctx.destination); thump.start(now); thump.stop(now + 0.32)
  }

  dispose() {
    this.abort?.abort()
    this.forest?.stop()
    this.oscillators?.forEach(oscillator => oscillator.stop())
    this.oscillators = null
    this.ctx?.close().catch(()=>{})
    this.ctx = null
  }
}
