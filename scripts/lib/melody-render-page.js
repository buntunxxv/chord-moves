// Runs in Chromium, served by Vite (scripts/verify-melody-playback.mjs).
// Renders Melody Moves playback offline: the real planner, engine and
// shared lookahead scheduler, pumped every 25 ms on a simulated clock, into
// Tone's OfflineContext through the real Keys synth and click voice
// (playback/audio.js). Returns the rendered samples' analysis and the booked
// events, so the Node side can compare them with grid times.
import * as Tone from 'tone'
import { createPlaybackEngine } from '/src/tools/melody-moves/playback/engine.js'
import { createPreviewVoice, createSessionOutput } from '/src/tools/melody-moves/playback/audio.js'
import { createPlayer } from '/src/tools/melody-moves/playback/player.js'

// opts: { composition, duration, sampleRate, play: { fromBar, countIn, click },
//         updates: [{ at, composition }], previews: [{ at, pitch }], chordToggles: [{ at, on }], stopAt }
// Playback and previews go through the real player (playback/player.js),
// so Stop takes the same path as in the app.
export async function render(opts) {
  const SAMPLE_RATE = opts.sampleRate ?? 48000
  const booked = []
  const buffer = await Tone.Offline(async () => {
    let now = 0
    let tick = null
    const engine = createPlaybackEngine({
      clock: () => now,
      createOutput: () => {
        const out = createSessionOutput(Tone.getContext(), opts.latencySeconds === undefined ? {} : { latencySeconds: opts.latencySeconds })
        return {
          attack: (p, t) => { booked.push({ type: 'on', pitch: p, time: t }); out.attack(p, t) },
          release: (p, t) => { booked.push({ type: 'off', pitch: p, time: t }); out.release(p, t) },
          click: (t, l) => { booked.push({ type: 'click', level: l, time: t }); out.click(t, l) },
          chordAttack: (ps, t) => { booked.push({ type: 'chordOn', pitches: [...ps], time: t }); out.chordAttack(ps, t) },
          chordRelease: (ps, t) => { booked.push({ type: 'chordOff', pitches: [...ps], time: t }); out.chordRelease(ps, t) },
          chordsSilence: t => { booked.push({ type: 'chordsSilence', time: t }); out.chordsSilence(t) },
          stopAll: t => { booked.push({ type: 'stop', time: t }); out.stopAll(t) },
        }
      },
      setIntervalFn: fn => { tick = fn; return 1 },
      clearIntervalFn: () => { tick = null },
    })
    const voice = createPreviewVoice(Tone.getContext())
    const preview = {
      play: (p, t) => { booked.push({ type: 'preview', pitch: p, time: t }); voice.play(p, t) },
      stopAll: t => { booked.push({ type: 'previewStop', time: t }); voice.stopAll(t) },
    }
    const player = createPlayer({ engine, preview, unlock: async () => {}, now: () => now })
    if (opts.play !== null) await player.play(opts.composition, opts.play ?? {})
    const updates = [...(opts.updates ?? [])]
    const previews = [...(opts.previews ?? [])]
    const toggles = [...(opts.chordToggles ?? [])] // [{ at, on }]: chords off and on (M2 PR 4)
    let stopped = false
    while (now < opts.duration - 0.2) {
      now += 0.025
      while (updates.length && updates[0].at <= now) player.update(updates.shift().composition)
      while (previews.length && previews[0].at <= now) await player.preview(previews.shift().pitch)
      while (toggles.length && toggles[0].at <= now) player.setChords(toggles.shift().on)
      if (opts.stopAt !== undefined && now >= opts.stopAt && !stopped) { stopped = true; player.stop() }
      tick?.()
    }
  }, opts.duration, 1, SAMPLE_RATE)
  const data = buffer.getChannelData(0)
  return { sampleRate: SAMPLE_RATE, booked, analysis: analyse(data, SAMPLE_RATE, opts.analyse ?? {}) }
}

function analyse(data, sr, { onsetThreshold = 0.002, onsetGap = 0.02, windows = [], pitchWindows = [], slice = null }) {
  // Click-style onsets: first sample above the threshold after `onsetGap` of quiet.
  const onsets = []
  const gap = Math.round(onsetGap * sr)
  let lastLoud = -Infinity
  for (let i = 0; i < data.length; i++) {
    if (Math.abs(data[i]) <= onsetThreshold) continue
    if (i - lastLoud > gap) onsets.push(i / sr)
    lastLoud = i
  }
  // RMS and peak over named windows [from, to] seconds.
  const levels = windows.map(([from, to]) => {
    let sum = 0
    let peak = 0
    const a = Math.max(0, Math.floor(from * sr))
    const b = Math.min(data.length, Math.floor(to * sr))
    for (let i = a; i < b; i++) { sum += data[i] * data[i]; peak = Math.max(peak, Math.abs(data[i])) }
    return { from, to, rms: Math.sqrt(sum / Math.max(1, b - a)), peak }
  })
  // Fundamental by autocorrelation over [from, to].
  const pitches = pitchWindows.map(([from, to, minHz, maxHz]) => {
    const a = Math.floor(from * sr)
    const n = Math.floor((to - from) * sr)
    const x = data.subarray(a, a + n)
    let best = 0
    let bestLag = 0
    for (let lag = Math.floor(sr / maxHz); lag <= Math.ceil(sr / minHz); lag++) {
      let s = 0
      for (let i = 0; i + lag < x.length; i++) s += x[i] * x[i + lag]
      if (s > best) { best = s; bestLag = lag }
    }
    // Parabolic refinement around the peak.
    const ac = lag => { let s = 0; for (let i = 0; i + lag < x.length; i++) s += x[i] * x[i + lag]; return s }
    const y0 = ac(bestLag - 1)
    const y1 = best
    const y2 = ac(bestLag + 1)
    const shift = (y0 - y2) / (2 * (y0 - 2 * y1 + y2) || 1)
    return { from, to, hz: sr / (bestLag + shift) }
  })
  // Envelope onsets for the melody: 1 ms RMS frames; an onset is where the
  // frame energy rises sharply (the Keys attack is 8 ms).
  const frame = Math.round(0.001 * sr)
  const env = []
  for (let i = 0; i + frame <= data.length; i += frame) {
    let s = 0
    for (let j = i; j < i + frame; j++) s += data[j] * data[j]
    env.push(Math.sqrt(s / frame))
  }
  // Raw samples over [from, to], for sample-by-sample comparisons.
  const samples = slice ? Array.from(data.subarray(Math.floor(slice[0] * sr), Math.floor(slice[1] * sr))) : null
  return { onsets, levels, pitches, env, samples }
}
