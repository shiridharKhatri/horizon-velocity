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

  update(rpm, volume) {
    if (!this.oscillators) return
    const time = this.ctx.currentTime
    const fundamental = 20 + rpm / 55
    this.oscillators[0].frequency.setTargetAtTime(fundamental,time,.085)
    this.oscillators[1].frequency.setTargetAtTime(fundamental * 1.501,time,.085)
    this.filter.frequency.setTargetAtTime(240 + rpm * .11,time,.12)
    this.output.gain.setTargetAtTime(volume * .031,time,.06)
    this.outside.gain.setTargetAtTime(volume * .23,time,.1)
    if (volume === 0) this.roadGain?.gain.setTargetAtTime(0,time,.05)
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
    this.buffers?.clear()
    this.oscillators?.forEach(oscillator => oscillator.stop())
    this.oscillators = null
    this.ctx?.close().catch(()=>{})
    this.ctx = null
  }
}
