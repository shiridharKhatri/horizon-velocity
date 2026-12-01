// Race audio, synthesized in the browser (original, no recordings): an energetic music loop
// for online races and short cues for the countdown, pickups, items, boost pads, laps and
// the finish. Music and effects have separate volumes.

const BPM = 128, STEP = 60 / BPM / 4 // sixteenth notes
// A minor: Am – F – C – G, one bar each (MIDI roots for the bass, triads for the pad).
const BARS = [[45, [57, 60, 64]], [41, [53, 57, 60]], [48, [55, 60, 64]], [43, [55, 59, 62]]]
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12)

export function createRaceAudio() {
  let ctx = null, master = null, musicBus = null, fxBus = null, noise = null
  let playing = false, timer = null, nextTime = 0, step = 0
  let musicLevel = 0.45, fxLevel = 0.8

  function ensure() {
    if (ctx) return ctx
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!AC) return null
    ctx = new AC()
    master = ctx.createDynamicsCompressor()
    master.threshold.value = -14; master.ratio.value = 3
    master.connect(ctx.destination)
    musicBus = ctx.createGain(); musicBus.gain.value = musicLevel; musicBus.connect(master)
    fxBus = ctx.createGain(); fxBus.gain.value = fxLevel; fxBus.connect(master)
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const d = noise.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    return ctx
  }

  function tone(bus, freq, t, dur, { type = 'sine', gain = 0.3, attack = 0.005, release = dur, glide = null, filter = null } = {}) {
    const o = ctx.createOscillator(), g = ctx.createGain()
    o.type = type
    o.frequency.setValueAtTime(freq, t)
    if (glide) o.frequency.exponentialRampToValueAtTime(glide, t + dur)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(gain, t + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, t + release)
    let node = o
    if (filter) {
      const f = ctx.createBiquadFilter()
      f.type = 'lowpass'; f.frequency.setValueAtTime(filter[0], t)
      if (filter[1]) f.frequency.exponentialRampToValueAtTime(filter[1], t + dur)
      f.Q.value = filter[2] ?? 1
      o.connect(f); node = f
    }
    node.connect(g).connect(bus)
    o.start(t); o.stop(t + release + 0.05)
  }
  function hiss(bus, t, dur, { gain = 0.2, from = 800, to = 6000, type = 'bandpass', q = 1.2 } = {}) {
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain()
    src.buffer = noise
    f.type = type; f.Q.value = q
    f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur)
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.03, dur / 4))
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    src.connect(f).connect(g).connect(bus)
    src.start(t); src.stop(t + dur + 0.05)
  }

  // --- music -------------------------------------------------------------------------------
  function scheduleStep(t, n) {
    const bar = BARS[Math.floor(n / 16) % BARS.length], s = n % 16
    // Drums: four-on-the-floor kick, off-beat open hats, claps on 2 and 4.
    if (s % 4 === 0) tone(musicBus, 140, t, 0.32, { gain: 0.9, glide: 42, release: 0.3 })
    if (s % 4 === 2) hiss(musicBus, t, 0.09, { gain: 0.12, from: 7000, to: 9000, type: 'highpass' })
    if (s % 2 === 1) hiss(musicBus, t, 0.03, { gain: 0.05, from: 9000, to: 10000, type: 'highpass' })
    if (s === 4 || s === 12) hiss(musicBus, t, 0.14, { gain: 0.22, from: 1800, to: 1200, q: 0.8 })
    // Bass: driving eighths on the root, octave jump on the off-beat.
    if (s % 2 === 0) tone(musicBus, hz(bar[0] + (s % 4 === 2 ? 12 : 0)), t, STEP * 1.8, { type: 'sawtooth', gain: 0.16, filter: [900, 300, 4] })
    // Arpeggio: chord tones up and down an octave.
    const arp = [0, 1, 2, 1][s % 4], octave = s >= 8 ? 12 : 0
    tone(musicBus, hz(bar[1][arp] + 12 + octave), t, STEP * 0.9, { type: 'square', gain: 0.035, filter: [3200, 1400, 2] })
    // Pad: the bar's triad, held.
    if (s === 0) for (const note of bar[1]) tone(musicBus, hz(note), t, STEP * 16, { type: 'sawtooth', gain: 0.025, attack: 0.25, filter: [1400, 900, 0.7] })
  }
  function pump() {
    while (nextTime < ctx.currentTime + 0.25) {
      scheduleStep(nextTime, step++)
      nextTime += STEP
    }
  }

  return {
    /** Unlock/create the audio context (call from a user gesture or once audio is allowed). */
    resume() { if (ensure()?.state === 'suspended') ctx.resume().catch(() => {}) },
    setVolumes(music, fx) {
      musicLevel = music; fxLevel = fx
      if (ctx) {
        musicBus.gain.setTargetAtTime(music, ctx.currentTime, 0.1)
        fxBus.gain.setTargetAtTime(fx, ctx.currentTime, 0.05)
      }
    },
    music(on) {
      if (on === playing || !ensure()) return
      playing = on
      clearInterval(timer)
      if (on) {
        step = 0; nextTime = ctx.currentTime + 0.1
        pump(); timer = setInterval(pump, 60)
      }
    },
    /** Countdown beat (3, 2, 1) and GO. */
    tick() { if (ensure()) tone(fxBus, 880, ctx.currentTime, 0.18, { type: 'triangle', gain: 0.35 }) },
    go() {
      if (!ensure()) return
      const t = ctx.currentTime
      for (const f of [1320, 1660, 1980]) tone(fxBus, f, t, 0.7, { type: 'triangle', gain: 0.22 })
    },
    pickup() {
      if (!ensure()) return
      const t = ctx.currentTime
      ;[1047, 1319, 1568, 2093].forEach((f, i) => tone(fxBus, f, t + i * 0.045, 0.22, { type: 'triangle', gain: 0.2 }))
    },
    coin() {
      if (!ensure()) return
      const t = ctx.currentTime
      tone(fxBus, 1976, t, 0.1, { type: 'square', gain: 0.08 })
      tone(fxBus, 2637, t + 0.07, 0.3, { type: 'square', gain: 0.08 })
    },
    item(kind) {
      if (!ensure()) return
      const t = ctx.currentTime
      if (kind === 'nitro') {
        hiss(fxBus, t, 0.9, { gain: 0.35, from: 300, to: 5000, q: 0.9 })
        tone(fxBus, 110, t, 0.6, { type: 'sawtooth', gain: 0.12, glide: 330, filter: [600, 2400, 2] })
      } else if (kind === 'shield') {
        for (const [f, d] of [[523, 0], [784, 0.05], [1047, 0.1]]) tone(fxBus, f, t + d, 0.9, { type: 'sine', gain: 0.14, glide: f * 1.02 })
        hiss(fxBus, t, 0.5, { gain: 0.06, from: 4000, to: 8000 })
      } else {
        ;[660, 880, 1175].forEach((f, i) => tone(fxBus, f, t + i * 0.08, 0.16, { type: 'square', gain: 0.07 }))
      }
    },
    pad() { if (ensure()) hiss(fxBus, ctx.currentTime, 0.55, { gain: 0.28, from: 500, to: 4500, q: 1.1 }) },
    lap(final) {
      if (!ensure()) return
      const t = ctx.currentTime, notes = final ? [784, 988, 1175, 1568] : [784, 1175]
      notes.forEach((f, i) => tone(fxBus, f, t + i * 0.09, 0.4, { type: 'triangle', gain: 0.2 }))
    },
    finish() {
      if (!ensure()) return
      const t = ctx.currentTime
      ;[[523, 0], [659, 0.12], [784, 0.24], [1047, 0.36]].forEach(([f, d]) => tone(fxBus, f, t + d, 0.5, { type: 'sawtooth', gain: 0.07, filter: [2600, 1800, 1] }))
      for (const f of [523, 659, 784, 1047]) tone(fxBus, f, t + 0.5, 1.4, { type: 'triangle', gain: 0.1, attack: 0.02 })
    },
    dispose() { clearInterval(timer); ctx?.close().catch(() => {}); ctx = null },
  }
}
