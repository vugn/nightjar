// Small synthesized sounds: keypad tones, a soft ring and the rain. Nothing here plays before a click.
let shared: AudioContext | undefined
function context() {
  try {
    shared ??= new AudioContext()
    if (shared.state === 'suspended') void shared.resume().catch(() => {})
    return shared
  } catch {
    return undefined
  }
}

function beep(ctx: AudioContext, pair: readonly number[], level: number, seconds: number) {
  const now = ctx.currentTime
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.linearRampToValueAtTime(level, now + 0.02)
  gain.gain.setValueAtTime(level, now + seconds - 0.05)
  gain.gain.exponentialRampToValueAtTime(0.0005, now + seconds)
  gain.connect(ctx.destination)
  for (const hertz of pair) {
    const osc = ctx.createOscillator()
    osc.frequency.value = hertz
    osc.connect(gain)
    osc.start(now)
    osc.stop(now + seconds)
  }
}

const rows = [697, 770, 852, 941]
const columns = [1209, 1336, 1477]
export function tone(digit: string) {
  const i = '123456789*0#'.indexOf(digit)
  const ctx = i < 0 ? undefined : context()
  if (ctx) beep(ctx, [rows[Math.floor(i / 3)]!, columns[i % 3]!], 0.05, 0.13)
}

/** Rings until the returned function is called. */
export function ring() {
  const once = () => {
    const ctx = context()
    if (ctx) beep(ctx, [440, 480], 0.03, 0.9)
    navigator.vibrate?.([500, 250, 500])
  }
  once()
  const timer = setInterval(once, 2600)
  return () => {
    clearInterval(timer)
    navigator.vibrate?.(0)
  }
}

let wet: { gain: GainNode; source: AudioBufferSourceNode } | undefined
/** Rain on a window, from filtered noise. Level 0 stops it. */
export function rain(level: number) {
  if (!level && !wet) return
  const ctx = context()
  if (!ctx) return
  if (!wet) {
    const buffer = ctx.createBuffer(2, ctx.sampleRate * 6, ctx.sampleRate)
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel)
      let low = 0
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1
        low += (white - low) * 0.09
        // Mostly soft hiss, with a few single drops on top.
        data[i] = low * 1.5 + white * 0.05 + (Math.random() > 0.99975 ? white * 0.5 : 0)
      }
      // Blend the end into the start so the loop has no seam.
      const fade = ctx.sampleRate / 4
      for (let i = 0; i < fade; i++) {
        const k = i / fade
        data[i] = data[i]! * k + data[data.length - fade + i]! * (1 - k)
      }
    }
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.loopEnd = 5.75
    const gain = ctx.createGain()
    gain.gain.value = 0
    source.connect(gain)
    gain.connect(ctx.destination)
    source.start()
    wet = { gain, source }
  }
  wet.gain.gain.setTargetAtTime(level, ctx.currentTime, 0.8)
}
