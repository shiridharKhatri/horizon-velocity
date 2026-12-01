// Kenney Impact Sounds (CC0), five recordings per family; playback rotates through them.
const variations = (...families) => families.flatMap(f => [0, 1, 2, 3, 4].map(i => `${f}_00${i}`))
const samples = {
  metal: variations('impactMetal_heavy', 'impactMetal_medium'),
  pole: variations('impactMetal_light'),
  wood: variations('impactWood_heavy', 'impactWood_medium'),
  fence: variations('impactPlank_medium'),
  plastic: variations('impactGeneric_light'),
  glass: variations('impactGlass_heavy', 'impactGlass_medium'),
  gravel: variations('impactMining'),
  suspension: variations('impactSoft_heavy', 'impactSoft_medium'),
  panel: variations('impactPlate_heavy', 'impactPlate_medium', 'impactTin_medium'),
}

const surfaceProfiles = {
  asphalt: [680, .06], concrete: [980, .086], gravel: [1800, .30], dirt: [400, .20],
  grass: [1050, .14], mud: [270, .21], wet: [2400, .16]
}

// Scrape loop colour per contact family: [band centre Hz, resonance Q, loudness].
const scrapeProfiles = { metal: [2300, 1.6, 0.55], pole: [2600, 1.8, 0.5], panel: [2000, 1.4, 0.55], gravel: [1250, 0.9, 0.5],
  wood: [800, 1.1, 0.45], fence: [900, 1.2, 0.45], plastic: [1500, 1.0, 0.4], suspension: [520, 0.7, 0.5] }

function contactFamily(material) {
  if (/pole|lamp|sign/.test(material)) return 'pole'
  if (/fence|gate/.test(material)) return 'fence'
  if (/wood|tree|trunk/.test(material)) return 'wood'
  if (/plastic|post|cone/.test(material)) return 'plastic'
  if (/gravel|rock|stone|dirt|wall|building/.test(material)) return 'gravel'
  if (/ground|asphalt|concrete|mud|grass|wet/.test(material)) return 'suspension'
  return 'metal'
}

const defaultProfile = {
  rpmScale: 1,
  orders: [[4, 'sawtooth', 0.56], [2, 'triangle', 0.34], [8, 'sawtooth', 0.3], [6, 'sawtooth', 0.16]],
  cutoffBase: 380, cutoffSpan: 2400, formantHz: 1850, formantQ: 1.6, formantDb: 6,
  drive: 2.3, gain: 0.038, turbo: 0, turboMaxHz: 3800, blowOff: false, burble: 0.15,
}

function makeCurve(drive = 2) {
  const n = 256, curve = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1
    curve[i] = Math.tanh(x * drive)
  }
  return curve
}

// Multi-order harmonic synthesis models crank layout, induction resonance, turbo spool & overrun.
export class MotorSound {
  constructor(profile = defaultProfile) {
    this.profile = { ...defaultProfile, ...profile }
    this.boost = 0
    this.prevThrottle = 0
    this.lastEventAt = 0
  }

  setProfile(profile) {
    this.profile = { ...defaultProfile, ...profile }
    if (!this.ctx || !this.oscillators) return
    const t = this.ctx.currentTime
    this.shaper.curve = makeCurve(this.profile.drive)
    this.formant.frequency.setTargetAtTime(this.profile.formantHz, t, 0.08)
    this.formant.Q.setTargetAtTime(this.profile.formantQ, t, 0.08)
    this.formant.gain.setTargetAtTime(this.profile.formantDb, t, 0.08)
    this.oscillators.forEach((osc, i) => {
      const [_, type, gain] = this.profile.orders[i] || [1, 'sine', 0]
      osc.type = type
      this.harmGains[i].gain.setTargetAtTime(gain, t, 0.05)
    })
  }

  async start() {
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext()
        this.output = this.ctx.createGain()
        this.output.gain.value = 0
        this.output.connect(this.ctx.destination)
        this.filter = this.ctx.createBiquadFilter()
        this.filter.type = 'lowpass'
        this.filter.frequency.value = 380
        this.filter.Q.value = 0.85
        this.formant = this.ctx.createBiquadFilter()
        this.formant.type = 'peaking'
        this.formant.frequency.value = this.profile.formantHz
        this.formant.Q.value = this.profile.formantQ
        this.formant.gain.value = this.profile.formantDb
        this.shaper = this.ctx.createWaveShaper()
        this.shaper.curve = makeCurve(this.profile.drive)
        this.shaper.oversample = '2x'
        this.shaper.connect(this.formant).connect(this.filter).connect(this.output)

        this.harmGains = []
        this.oscillators = Array.from({ length: 4 }, (_, i) => {
          const osc = this.ctx.createOscillator()
          const g = this.ctx.createGain()
          const [order, type, level] = this.profile.orders[i] || [i + 1, 'sine', 0]
          osc.type = type
          osc.frequency.value = 40 * order
          g.gain.value = level
          osc.connect(g).connect(this.shaper)
          osc.start()
          this.harmGains.push(g)
          return osc
        })

        // Continuous compressor whine (active on turbocharged profiles).
        this.turboOsc = this.ctx.createOscillator()
        this.turboOsc.type = 'sine'
        this.turboGain = this.ctx.createGain()
        this.turboGain.gain.value = 0
        this.turboOsc.connect(this.turboGain).connect(this.ctx.destination)
        this.turboOsc.start()

        this.outside = this.ctx.createGain()
        this.outside.gain.value = 0
        this.outside.connect(this.ctx.destination)
        this.abort = new AbortController()
        this.buffers = new Map()
        this.lastClip = new Map()
        this.activeClips = 0
        this.lastHit = -Infinity
        this.loadForest(this.ctx, this.abort.signal)
        this.loadImpacts(this.ctx, this.abort.signal)
        this.startTires()
        this.startScrape()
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

  triggerBurst(kind, volume) {
    if (!this.ctx || !this.noiseBuffer || volume <= 0) return
    const t = this.ctx.currentTime
    if (t - this.lastEventAt < 0.28) return
    this.lastEventAt = t
    const count = kind === 'bov' ? 3 : 2 + Math.floor(Math.random() * 2)
    for (let i = 0; i < count; i++) {
      const at = t + i * (kind === 'bov' ? 0.055 : 0.08 + Math.random() * 0.05)
      const src = this.ctx.createBufferSource()
      src.buffer = this.noiseBuffer
      const bp = this.ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.value = kind === 'bov' ? 2800 - i * 420 : 190 + Math.random() * 140
      bp.Q.value = kind === 'bov' ? 2.8 : 1.1
      const g = this.ctx.createGain()
      const amp = volume * (kind === 'bov' ? 0.055 * (1 - i * 0.25) : 0.08 * this.profile.burble)
      g.gain.setValueAtTime(0.0001, at)
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), at + 0.012)
      g.gain.exponentialRampToValueAtTime(0.0001, at + (kind === 'bov' ? 0.07 : 0.11))
      src.connect(bp).connect(g).connect(this.ctx.destination)
      src.start(at)
      src.stop(at + 0.14)
    }
  }

  update(rpm, volume, throttle = 0.35, nitrous = 0) {
    if (!this.oscillators) return
    const p = this.profile
    const time = this.ctx.currentTime
    const scaledRpm = Math.max(650, rpm * p.rpmScale)
    const crankHz = scaledRpm / 60
    const revFrac = Math.min(1, scaledRpm / 7500)
    const load = 0.72 + 0.38 * throttle

    this.oscillators.forEach((osc, i) => {
      const [order, _, baseGain] = p.orders[i] || [1, 'sine', 0]
      osc.frequency.setTargetAtTime(Math.max(18, crankHz * order), time, 0.045)
      // High orders blossom under load and upper RPM.
      const orderBoost = order >= 4 ? (0.65 + 0.65 * revFrac) * load : 0.9 + 0.2 * load
      this.harmGains[i].gain.setTargetAtTime(baseGain * orderBoost, time, 0.06)
    })

    this.filter.frequency.setTargetAtTime(p.cutoffBase + revFrac * p.cutoffSpan * (0.7 + 0.35 * throttle), time, 0.07)
    this.output.gain.setTargetAtTime(volume * p.gain * (0.78 + 0.32 * throttle), time, 0.05)

    // Turbo boost & blow-off / exhaust overrun burble on throttle lift.
    const targetBoost = p.turbo > 0 ? Math.max(0, (throttle - 0.12) * Math.min(1, rpm / 4200)) : 0
    const pressure = Math.max(targetBoost, nitrous)
    this.boost += (pressure - this.boost) * 0.12
    if (this.turboOsc) {
      this.turboOsc.frequency.setTargetAtTime(1400 + this.boost * (p.turboMaxHz - 1400), time, 0.08)
      this.turboGain.gain.setTargetAtTime(volume * Math.max(p.turbo, nitrous * 0.85) * this.boost * 0.011, time, 0.06)
    }
    if (volume > 0 && (this.prevNitrous ?? 0) > 0.4 && nitrous < 0.15) this.triggerBurst('bov', volume * 0.8)
    else if (volume > 0 && this.prevThrottle > 0.55 && throttle < 0.15 && rpm > 3600) {
      if (p.blowOff && this.boost > 0.35) this.triggerBurst('bov', volume)
      else if (p.burble > 0.3) this.triggerBurst('pop', volume)
    }
    this.prevThrottle = throttle
    this.prevNitrous = nitrous

    this.outside.gain.setTargetAtTime(volume * .23, time, .1)
    if (volume === 0) this.roadGain?.gain.setTargetAtTime(0, time, .05)
  }

  async loadImpacts(ctx, signal) {
    await Promise.all(Object.values(samples).flat().map(async name => {
      try {
        const response = await fetch('/assets/audio/impact/' + name + '.ogg', {signal})
        if (!response.ok) throw new Error(response.statusText)
        const decoded = await ctx.decodeAudioData(await response.arrayBuffer())
        if (!signal.aborted) this.buffers.set(name, decoded)
      } catch (error) {
        if (!signal.aborted) console.warn('Impact recording unavailable', name, error.message)
      }
    }))
  }

  startTires() {
    const ctx = this.ctx
    const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    let sample = 0
    for (let i = 0; i < data.length; i++) {
      sample = 0.5 * sample + 0.5 * (Math.random() * 2 - 1)
      data[i] = sample
    }
    this.noiseBuffer = buffer
    this.tires = ctx.createBufferSource()
    this.tires.buffer = buffer
    this.tires.loop = true
    this.roadFilter = ctx.createBiquadFilter()
    this.roadFilter.type = 'bandpass'
    this.roadFilter.Q.value = 0.8
    this.roadGain = ctx.createGain()
    this.roadGain.gain.value = 0
    this.tires.connect(this.roadFilter).connect(this.roadGain).connect(ctx.destination)
    this.tires.start()
  }

  startScrape() {
    const ctx = this.ctx
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    // Gritty noise: random impulses over a rough floor, so a slide sounds like grinding.
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (Math.random() < 0.02 ? 1 : 0.35)
    this.scrapeSource = ctx.createBufferSource()
    this.scrapeSource.buffer = buffer
    this.scrapeSource.loop = true
    this.scrapeFilter = ctx.createBiquadFilter()
    this.scrapeFilter.type = 'bandpass'
    this.scrapeGain = ctx.createGain()
    this.scrapeGain.gain.value = 0
    this.scrapeSource.connect(this.scrapeFilter).connect(this.scrapeGain).connect(ctx.destination)
    this.scrapeSource.start()
  }

  /** Continuous body scrape while the chassis slides against something (not a one-off hit). */
  scrape(contact, volume) {
    if (!this.scrapeGain) return
    const t = this.ctx.currentTime
    if (!contact || volume <= 0 || contact.speed < 1) { this.scrapeGain.gain.setTargetAtTime(0, t, 0.06); return }
    const [frequency, q, loudness] = scrapeProfiles[contactFamily(contact.surface)] || scrapeProfiles.metal
    this.scrapeFilter.frequency.setTargetAtTime(frequency * (0.85 + Math.min(0.4, contact.speed / 40)), t, 0.05)
    this.scrapeFilter.Q.value = q
    const flutter = 0.8 + Math.random() * 0.4
    this.scrapeGain.gain.setTargetAtTime(volume * loudness * Math.min(1, contact.speed / 14) * flutter, t, 0.04)
  }

  surface(speedKmh, material, volume, slip = 0) {
    if (!this.roadGain) return
    const [frequency, gain] = surfaceProfiles[material] || surfaceProfiles.asphalt
    const t = this.ctx.currentTime
    this.roadFilter.frequency.setTargetAtTime(frequency + Math.min(400, speedKmh * 3), t, .1)
    this.roadGain.gain.setTargetAtTime(volume * Math.min(1, speedKmh / 65) * (gain + Math.min(.2, Math.abs(slip) * .03)), t, .09)
  }

  playClip(family, volume, pan = 0, delay = 0, rate = 1) {
    if (!this.ctx || volume <= 0 || this.activeClips >= 8) return false
    const choices = samples[family].filter(name => this.buffers.has(name))
    if (!choices.length) return false
    const next = ((this.lastClip.get(family) ?? -1) + 1) % choices.length
    this.lastClip.set(family, next)
    const source = this.ctx.createBufferSource(), gain = this.ctx.createGain()
    source.buffer = this.buffers.get(choices[next])
    source.playbackRate.value = rate * (.92 + Math.random() * .16)
    gain.gain.value = Math.min(1, volume)
    const stereo = this.ctx.createStereoPanner()
    stereo.pan.value = Math.max(-1, Math.min(1, pan))
    source.connect(gain).connect(stereo).connect(this.ctx.destination)
    this.activeClips++
    source.onended = () => {
      source.disconnect(); gain.disconnect(); stereo.disconnect()
      this.activeClips--
    }
    source.start(this.ctx.currentTime + delay)
    return true
  }

  impact(strength, volume, material = 'metal', pan = 0) {
    if (!this.ctx || volume <= 0 || this.ctx.currentTime - this.lastHit < .12) return
    this.lastHit = this.ctx.currentTime
    const level = volume * Math.min(1, strength / 13)
    const family = contactFamily(material)
    this.playClip(family, level, pan, 0, family === 'metal' ? .8 : .9)
    if (strength > 5) this.playClip('panel', level * .46, pan * .75, .035, .75)
  }

  glass(volume, pan = 0) { this.playClip('glass', volume * .6, pan) }

  dispose() {
    this.abort?.abort()
    this.forest?.stop()
    this.tires?.stop()
    this.scrapeSource?.stop()
    this.turboOsc?.stop()
    this.buffers?.clear()
    this.oscillators?.forEach(oscillator => oscillator.stop())
    this.oscillators = null
    this.turboOsc = null
    this.noiseBuffer = null
    this.ctx?.close().catch(()=>{})
    this.ctx = null
  }
}
