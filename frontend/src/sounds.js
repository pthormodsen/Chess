// Synthesized sound effects (Web Audio): no audio files to ship or load. Moves, captures and checks are
// wooden knocks (a piece set down on a board), rendered once per variant; puzzle feedback uses short tones.
const SOUND_KEY = 'chess.sound'
let context = null

export function soundEnabled() {
  try {
    return window.localStorage.getItem(SOUND_KEY) !== 'off'
  } catch (ignored) {
    return true
  }
}

export function setSoundEnabled(on) {
  try {
    window.localStorage.setItem(SOUND_KEY, on ? 'on' : 'off')
  } catch (ignored) {
    // Storage blocked: the choice lasts for this page view.
  }
}

function audio() {
  if (!context) {
    const Context = window.AudioContext ?? window.webkitAudioContext
    if (!Context) return null
    context = new Context()
    for (const kind of Object.keys(SOUND_FILES)) recordedSounds(context, kind)
  }
  if (context.state === 'suspended') context.resume().catch(() => {})
  return context
}

function tone(ctx, { freq, start = 0, duration = 0.08, type = 'sine', gain = 0.08, slideTo }) {
  const t0 = ctx.currentTime + start
  const osc = ctx.createOscillator()
  const amp = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, t0)
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + duration)
  amp.gain.setValueAtTime(0.0001, t0)
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.005)
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration)
  osc.connect(amp).connect(ctx.destination)
  osc.start(t0)
  osc.stop(t0 + duration + 0.02)
}

// A wooden knock: a short noise burst ringing through a few resonances of the piece and board, a soft
// attack click and a low thump of the board. pitch scales the resonances; bright opens the top end.
function knock(ctx, { start = 0, pitch = 1, gain = 1, bright = 1 }) {
  const rate = ctx.sampleRate
  const burst = ctx.createBuffer(1, Math.floor(rate * 0.02), rate)
  const data = burst.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (rate * 0.0012))
  const source = ctx.createBufferSource()
  source.buffer = burst

  const out = ctx.createGain()
  out.gain.value = gain
  const tone = ctx.createBiquadFilter()
  tone.type = 'lowpass'
  tone.frequency.value = 5200 * bright
  out.connect(tone).connect(ctx.destination)

  for (const [freq, q, weight] of [[820, 28, 1], [1650, 18, 0.55], [2900, 12, 0.3], [4300, 8, 0.15 * bright]]) {
    const band = ctx.createBiquadFilter()
    band.type = 'bandpass'
    band.frequency.value = freq * pitch
    band.Q.value = q
    const level = ctx.createGain()
    level.gain.value = weight * q / 5 // a narrow band passes little energy; make up for it
    source.connect(band).connect(level).connect(out)
  }
  const click = ctx.createBiquadFilter()
  click.type = 'highpass'
  click.frequency.value = 2500
  const clickLevel = ctx.createGain()
  clickLevel.gain.value = 0.35 * bright
  source.connect(click).connect(clickLevel).connect(out)

  const t0 = start
  const thump = ctx.createOscillator()
  const thumpLevel = ctx.createGain()
  thump.frequency.setValueAtTime(170 * pitch, t0)
  thump.frequency.exponentialRampToValueAtTime(85 * pitch, t0 + 0.07)
  thumpLevel.gain.setValueAtTime(0.0001, t0)
  thumpLevel.gain.exponentialRampToValueAtTime(0.9, t0 + 0.003)
  thumpLevel.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09)
  thump.connect(thumpLevel).connect(out)

  source.start(t0)
  thump.start(t0)
  thump.stop(t0 + 0.1)
}

const KNOCKS = {
  move: pitch => [{ pitch }],
  // Harder and brighter, with the captured piece knocked aside right after.
  capture: pitch => [{ pitch: pitch * 1.1, bright: 1.3, gain: 1.2 }, { start: 0.05, pitch: pitch * 0.9, gain: 0.55 }],
  // A firm double tap.
  check: pitch => [{ pitch: pitch * 1.05, bright: 1.2, gain: 1.1 }, { start: 0.09, pitch: pitch * 1.2, bright: 1.2, gain: 0.8 }]
}
const VARIANT_PITCHES = [0.96, 1, 1.04] // a slightly different knock each time, like real pieces
const knockBuffers = new Map() // kind -> Promise<AudioBuffer[]>

// Renders each knock once, offline, and normalizes its peak so every sound has the same loudness.
function knockVariants(kind, rate) {
  if (!knockBuffers.has(kind)) {
    const Offline = window.OfflineAudioContext ?? window.webkitOfflineAudioContext
    knockBuffers.set(kind, Promise.all(VARIANT_PITCHES.map(async pitch => {
      const ctx = new Offline(1, Math.floor(rate * 0.3), rate)
      for (const part of KNOCKS[kind](pitch)) knock(ctx, part)
      const buffer = await ctx.startRendering()
      const data = buffer.getChannelData(0)
      let peak = 0
      for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]))
      if (peak > 0) for (let i = 0; i < data.length; i++) data[i] *= 0.55 / peak
      return buffer
    })))
  }
  return knockBuffers.get(kind)
}

// Recorded sounds in public/sounds/ (see CREDITS.txt there) take precedence, one picked at random per play;
// if none of a kind loads, the synthesized knocks play instead.
const SOUND_FILES = {
  move: ['sounds/move1.wav', 'sounds/move2.wav', 'sounds/move3.wav'],
  capture: ['sounds/capture.wav'],
  check: ['sounds/check.wav']
}
const recorded = new Map() // kind -> Promise<AudioBuffer[] | null>

function loadSound(ctx, path) {
  return fetch(`${import.meta.env.BASE_URL}${path}`)
    .then(response => (response.ok ? response.arrayBuffer() : null))
    .then(bytes => (bytes ? ctx.decodeAudioData(bytes) : null))
    .catch(() => null) // missing, or the dev server's HTML fallback: not audio
}

function recordedSounds(ctx, kind) {
  if (!recorded.has(kind)) {
    recorded.set(kind, Promise.all(SOUND_FILES[kind].map(path => loadSound(ctx, path)))
      .then(buffers => buffers.filter(Boolean))
      .then(buffers => (buffers.length ? buffers : null)))
  }
  return recorded.get(kind)
}

function playKnock(ctx, kind) {
  recordedSounds(ctx, kind).then(buffers => buffers ?? knockVariants(kind, ctx.sampleRate)).then(buffers => {
    const source = ctx.createBufferSource()
    source.buffer = buffers[Math.floor(Math.random() * buffers.length)]
    source.connect(ctx.destination)
    source.start()
  }).catch(() => {})
}

/** kind: move | capture | check | right | wrong | solved */
export function playSound(kind, enabled = soundEnabled()) {
  if (!enabled) return
  const ctx = audio()
  if (!ctx) return
  try {
    switch (kind) {
      case 'move':
      case 'capture':
      case 'check':
        playKnock(ctx, kind)
        break
      case 'right':
        tone(ctx, { freq: 660, duration: 0.09, gain: 0.07 })
        tone(ctx, { freq: 990, start: 0.08, duration: 0.12, gain: 0.07 })
        break
      case 'solved':
        tone(ctx, { freq: 660, duration: 0.09, gain: 0.07 })
        tone(ctx, { freq: 880, start: 0.08, duration: 0.09, gain: 0.07 })
        tone(ctx, { freq: 1320, start: 0.16, duration: 0.18, gain: 0.07 })
        break
      case 'wrong':
        tone(ctx, { freq: 220, slideTo: 150, duration: 0.22, type: 'sawtooth', gain: 0.045 })
        break
      default:
        break
    }
  } catch (ignored) {
    // Audio is a nicety; never let it break a move.
  }
}

/** The sound for a chess.js move result. */
export function moveSound(move) {
  if (!move) return 'move'
  if (move.san?.includes('+') || move.san?.includes('#')) return 'check'
  return move.flags?.includes('c') || move.flags?.includes('e') ? 'capture' : 'move'
}
