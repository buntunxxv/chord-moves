// Quantitative timing on the device itself (M1 PR 4; carried from PR 3).
//
// Renders offline in the browser being tested, at its own sample rate,
// through the real Melody Moves engine, scheduler, Keys synth and click
// voice, then measures the rendered audio:
//   keysChainRawMs        how long after its booked time each melody onset
//                         is heard with no compensation (the shared Keys
//                         chain's delay), over varied render-block positions
//   melodyCompensatedMs   measured, in the same render, with the current
//                         compensation (KEYS_CHAIN_LATENCY_SECONDS): how far
//                         from its grid time each melody onset is heard
//   clickMs               onset error of the click voice on its own
//   chordCompensatedMs    M2 PR 5: chords (their own Keys synth on the same
//                         chain, the same compensation), measured in the same
//                         render: how far from its grid time each chord onset
//                         is heard. Chord Moves' Pro voicings, so the lowest
//                         notes (B♭2 in C7♯9 Drop-2) and six-note chords are
//                         included
// The Keys synth's shared effects belong to the first audio context they
// meet, so this runs once, on a fresh page, before any live sound
// (MelodyMovesPage opens it at ?timing-check).
import * as Tone from 'tone'
import { scheduleClick } from '../../../shared/audio/clickVoices.js'
import { createComposition } from '../core/index.js'
import { createPlaybackEngine, START_DELAY_SECONDS } from '../playback/engine.js'
import { KEYS_CHAIN_LATENCY_SECONDS, createSessionOutput } from '../playback/audio.js'
import { resolveChord } from '../../../shared/progression/index.js'

const TEMPO = 80 // half-bar slots 1.5 s apart: quiet enough between onsets to find each one
const BARS = 8 // melody: raw and compensated onsets alternate in bars 1–8
// Chords: one each in bars 9–16, a beat long, so each has the rest of its
// bar (2.25 s) to fade before the next onset.
const CHORD_BARS = 8
const CHORD_REQUESTS = [
  { root: 'C', typeId: '13', voicingChoice: 0 },
  { root: 'C', typeId: '7#9', voicingChoice: 1 },
  { root: 'A', typeId: 'm', bass: 'G', voicingChoice: 0 },
  { root: 'C', typeId: 'maj', voicingChoice: 0 },
  { root: 'F', typeId: 'm11', voicingChoice: 2 },
  { root: 'D', typeId: '7b9', voicingChoice: 1 },
  { root: 'G', typeId: 'sus4', voicingChoice: 0 },
  { root: 'E', typeId: 'maj13', voicingChoice: 2 },
]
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

// One offline render on this device, two engines on the same context:
// engine A books with no compensation (the Keys chain's raw delay), engine
// B with the current compensation (what Melody Moves actually plays). Their
// notes alternate bar by bar, at positions that walk through the render
// block, so both are measured from the rendered audio; nothing is
// predicted by subtraction.
async function measureKeysChain(sampleRate) {
  // 16 half-bar slots, 1.5 s apart; even slots raw, odd slots compensated.
  // 1.5 s is not a whole number of 128-frame blocks, so successive onsets
  // fall at different positions in the render block.
  const SLOTS = BARS * 2
  const start = k => k * 24
  const make = parity => {
    const notes = Array.from({ length: SLOTS }, (_, k) => k).filter(k => k % 2 === parity)
      .map((k, i) => ({ id: i + 1, pitch: [48, 60, 72, 96][(k >> 1) % 4], start: start(k), length: 3 }))
    // The loop holds the chord bars too, so the melody does not repeat under them.
    return createComposition({ notes, nextId: notes.length + 1, loopBars: BARS + CHORD_BARS, tempo: TEMPO })
  }
  const booked = []
  const totalBars = BARS + CHORD_BARS
  const harmony = CHORD_REQUESTS.map((req, i) => {
    const r = resolveChord(req)
    if (!r.ok) throw new Error(`timing chord ${i + 1}: ${r.reason}`)
    return { id: i + 1, start: (BARS + i) * 48, length: 12, chord: r.record }
  })
  const chordComp = createComposition({ harmony, nextChordId: harmony.length + 1, loopBars: totalBars, tempo: TEMPO })
  const duration = START_DELAY_SECONDS + totalBars * 48 * spt + 0.3
  const buffer = await Tone.Offline(async () => {
    let now = 0
    const ticks = []
    const engineFor = (tag, latencySeconds) => createPlaybackEngine({
      clock: () => now,
      createOutput: () => {
        const out = createSessionOutput(Tone.getContext(), { latencySeconds })
        return {
          ...out,
          attack: (p, t) => { booked.push({ tag, time: t }); out.attack(p, t) },
          chordAttack: (ps, t) => { booked.push({ tag: 'chord', time: t, notes: ps.length }); out.chordAttack(ps, t) },
        }
      },
      setIntervalFn: fn => { ticks.push(fn); return ticks.length },
      clearIntervalFn: () => {},
    })
    const raw = engineFor('raw', 0)
    const comp = engineFor('compensated', KEYS_CHAIN_LATENCY_SECONDS)
    const chords = engineFor('chord', KEYS_CHAIN_LATENCY_SECONDS)
    raw.play(make(0), { click: false })
    comp.play(make(1), { click: false })
    chords.play(chordComp, { click: false, chords: true, proVoicing: true })
    // No stop here: Stop disposes the synth on a real-time timer, which
    // would cut notes from an offline render still in progress.
    while (now < duration - 0.3) { now += 0.025; for (const t of ticks) t() }
  }, duration, 1, sampleRate)
  const heard = onsets(buffer.getChannelData(0), sampleRate)
  const end = START_DELAY_SECONDS + totalBars * 48 * spt
  const ons = booked.filter(e => e.time < end).sort((a, b) => a.time - b.time)
  // Each booked onset is matched to the heard onset nearest after it (within
  // −10 to +40 ms), so a missed one shows as missing, not as a shifted pair.
  const pairs = ons.map(e => {
    const h = heard.find(t => t >= e.time - 0.01 && t <= e.time + 0.04)
    return { tag: e.tag, ms: h === undefined ? NaN : (h - e.time) * 1000 }
  })
  const of = tag => pairs.filter(p => p.tag === tag && Number.isFinite(p.ms)).map(p => p.ms)
  return {
    raw: stats(of('raw')),
    compensated: stats(of('compensated')),
    chords: { ...stats(of('chord')), notesPerChord: ons.filter(e => e.tag === 'chord').map(e => e.notes) },
    complete: ons.length === SLOTS + CHORD_BARS && pairs.every(p => Number.isFinite(p.ms)),
  }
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
    melodyCompensatedMs: keys.compensated,
    chordCompensatedMs: keys.chords,
    clickMs: click,
    complete: keys.complete && click.complete,
    renderSeconds: (performance.now() - started) / 1000,
  }
}
