// Quantitative timing on the device itself (M1 PR 4; carried from PR 3).
//
// Renders offline in the browser being tested, at its own sample rate,
// through the real Melody Moves engine, scheduler, Keys synth and click
// voice, then measures the rendered audio:
//   keysChain  how long after its booked time each melody onset is heard
//              with no compensation (the shared Keys chain's delay), over
//              onsets at varied render-block positions
//   residual   what remains with the current compensation applied
//              (KEYS_CHAIN_LATENCY_SECONDS), so click and melody can be
//              compared
//   click      onset error of the click voice on its own
// The Keys synth's shared effects belong to the first audio context they
// meet, so this runs once, on a fresh page, before any live sound
// (MelodyMovesPage opens it at ?timing-check).
import * as Tone from 'tone'
import { scheduleClick } from '../../../shared/audio/clickVoices.js'
import { createComposition } from '../core/index.js'
import { createPlaybackEngine, START_DELAY_SECONDS } from '../playback/engine.js'
import { KEYS_CHAIN_LATENCY_SECONDS, createSessionOutput } from '../playback/audio.js'

const TEMPO = 97
const BARS = 8
const spt = 60 / (TEMPO * 12)

function onsets(data, sr, threshold = 0.002, gapSeconds = 0.3) {
  const out = []
  const gap = Math.round(gapSeconds * sr)
  let last = -Infinity
  for (let i = 0; i < data.length; i++) {
    if (Math.abs(data[i]) <= threshold) continue
    if (i - last > gap) out.push(i / sr)
    last = i
  }
  return out
}

const stats = xs => {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length
  return { n: xs.length, minMs: Math.min(...xs), maxMs: Math.max(...xs), meanMs: mean, worstMs: xs.reduce((m, e) => (Math.abs(e) > Math.abs(m) ? e : m), 0) }
}

// One note per bar at a position that walks through the render block.
async function measureKeysChain(sampleRate) {
  const notes = Array.from({ length: BARS }, (_, b) => ({ id: b + 1, pitch: [48, 60, 72, 96][b % 4], start: b * 48 + (b % 4) * 3, length: 3 }))
  const composition = createComposition({ notes, nextId: BARS + 1, loopBars: BARS, tempo: TEMPO })
  const booked = []
  const duration = START_DELAY_SECONDS + BARS * 48 * spt + 0.3
  const buffer = await Tone.Offline(async () => {
    let now = 0
    let tick = null
    const engine = createPlaybackEngine({
      clock: () => now,
      createOutput: () => {
        const out = createSessionOutput(Tone.getContext(), { latencySeconds: 0 })
        return { ...out, attack: (p, t) => { booked.push(t); out.attack(p, t) } }
      },
      setIntervalFn: fn => { tick = fn; return 1 },
      clearIntervalFn: () => { tick = null },
    })
    engine.play(composition, { click: false })
    while (now < duration - 0.3) { now += 0.025; tick?.() }
    engine.stop()
  }, duration, 1, sampleRate)
  const heard = onsets(buffer.getChannelData(0), sampleRate)
  const end = START_DELAY_SECONDS + BARS * 48 * spt
  const ons = booked.filter(t => t < end)
  const raw = heard.slice(0, ons.length).map((t, i) => (t - ons[i]) * 1000)
  return { raw: stats(raw), residual: stats(raw.map(d => d - KEYS_CHAIN_LATENCY_SECONDS * 1000)), complete: raw.length === ons.length && ons.length === BARS }
}

async function measureClick(sampleRate) {
  const times = Array.from({ length: 16 }, (_, i) => 0.05 + i * 0.25 + (i % 4) * (37 / sampleRate))
  const ctx = new OfflineAudioContext(1, Math.ceil((times.at(-1) + 0.3) * sampleRate), sampleRate)
  for (const [i, t] of times.entries()) scheduleClick(ctx, t, i % 4 ? 'beat' : 'accent')
  const data = (await ctx.startRendering()).getChannelData(0)
  const heard = onsets(data, sampleRate, 0.002, 0.02)
  return { ...stats(heard.slice(0, times.length).map((t, i) => (t - times[i]) * 1000)), complete: heard.length >= times.length }
}

export async function runDeviceTiming() {
  const sampleRate = Tone.getContext().sampleRate
  const started = performance.now()
  const keys = await measureKeysChain(sampleRate)
  const click = await measureClick(sampleRate)
  return {
    when: new Date().toISOString(),
    userAgent: navigator.userAgent,
    sampleRate,
    compensationMs: KEYS_CHAIN_LATENCY_SECONDS * 1000,
    keysChainRawMs: keys.raw,
    melodyResidualMs: keys.residual,
    clickMs: click,
    complete: keys.complete && click.complete,
    renderSeconds: (performance.now() - started) / 1000,
  }
}
