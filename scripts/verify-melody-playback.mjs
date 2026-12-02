// Melody Moves playback, rendered offline (M1 PR 3; AC-10, AC-11, AC-13,
// AP 42, AP 80; carried forward: audible at both ends of C3–C7).
//
// The method of scripts/verify-click-precision.mjs: the real lookahead
// scheduler is pumped every 25 ms on a simulated clock and books into an
// OfflineAudioContext (here Tone's, through the real Melody Moves planner,
// engine and audio output: the shared Keys synth and click voice). Onsets
// are found in the rendered audio and compared with grid times worked out
// here independently (swing from its own table, not from the core).
//
// Melody onsets: the Keys synth rings for about 1.8 s after a release, so
// each melody render holds one note per bar; the eight (or sixteen) renders
// together cover every grid position of every bar. Each is a fresh page,
// because the Keys synth's shared effects belong to the first audio context
// they meet.
//
// Served by Vite's dev server, because the Keys synth imports Tone by its
// package name. Same CHROMIUM_PATH convention as the other browser checks.
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { fileURLToPath } from 'node:url'
import { CHORD_RECORDS as REC } from '../src/tools/melody-moves/core/chordRecords.fixture.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const BPM = 160
const BARS = 8
const T0 = 0.06 // START_DELAY_SECONDS in playback/engine.js
const TOL_MS = 2
const PAGES = 4

const failures = []
const report = []
const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'}  ${label}${detail ? `  (${detail})` : ''}`)
  if (!ok) failures.push(label)
}

const spt = bpm => 60 / (bpm * 12)
// Independent swing table (2:1): grid tick within its unit -> swung tick.
const SWUNG = {
  straight: t => t,
  'swung-quavers': t => { const b = Math.floor(t / 12) * 12; return b + ({ 0: 0, 3: 4, 6: 8, 9: 10 })[t - b] },
  'swung-semiquavers': t => { const b = Math.floor(t / 6) * 6; return b + ({ 0: 0, 3: 4 })[t - b] },
}
const TC = { frame: { tonic: 0, type: 'major-pentatonic', source: 'starting' }, intendedCentre: null, inferredCentre: null }
const comp = (notes, extra = {}) => ({ notes: notes.map((n, i) => ({ id: i + 1, ...n })), loopBars: BARS, tempo: BPM, feel: 'straight', nextId: notes.length + 1, tonalCentre: TC, ...extra })

const server = await createServer({
  root: ROOT,
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0 },
  optimizeDeps: { include: ['tone'], noDiscovery: true },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const pages = await Promise.all(Array.from({ length: PAGES }, () => browser.newPage()))
// The shared reverb builds its impulse response from Math.random, so every
// page would ring a little differently. Seeding it the same way on every
// load makes renders deterministic and comparable sample by sample.
const SEED_RANDOM = () => {
  let a = 0x2545f491
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
for (const p of pages) {
  p.on('pageerror', e => failures.push(`page error: ${e.message}`))
  await p.addInitScript(SEED_RANDOM)
}

async function render(page, opts) {
  await page.goto(`${origin}/scripts/lib/melody-render-page.js`)
  return page.evaluate(async o => {
    const { render: r } = await import('/scripts/lib/melody-render-page.js')
    return r(o)
  }, opts)
}

// Runs jobs over the pages in parallel.
async function runAll(jobs) {
  const results = new Array(jobs.length)
  let next = 0
  await Promise.all(pages.map(async page => {
    while (next < jobs.length) {
      const i = next++
      results[i] = await render(page, jobs[i])
    }
  }))
  return results
}

const ms = s => (s * 1000).toFixed(3)

try {
  // ---------- 1. Melody onsets: 8 bars at 160 BPM, straight and swung ----------
  const feels = [
    ['straight', [0, 6, 12, 18, 24, 30, 36, 42], 48000],
    ['swung-quavers', [0, 6, 12, 18, 24, 30, 36, 42], 48000],
    ['swung-semiquavers', Array.from({ length: 16 }, (_, i) => i * 3), 48000],
    ['straight', [0, 6, 12, 18, 24, 30, 36, 42], 44100],
  ]
  for (const [feel, positions, sampleRate] of feels) {
    const jobs = positions.map((pos, g) => ({
      sampleRate,
      composition: comp(Array.from({ length: BARS }, (_, b) => ({ pitch: 57 + ((b * 5 + g * 3) % 32), start: b * 48 + pos, length: 3 })), { feel }),
      duration: T0 + BARS * 48 * spt(BPM) + 0.4,
      play: { click: false },
      analyse: { onsetThreshold: 0.002, onsetGap: 0.3 },
    }))
    const results = await runAll(jobs)
    const errors = []
    let bookedOff = 0
    results.forEach((r, g) => {
      const want = Array.from({ length: BARS }, (_, b) => T0 + (b * 48 + SWUNG[feel](positions[g])) * spt(BPM))
      const end = T0 + BARS * 48 * spt(BPM) - 1e-6 // the render's tail reaches the next pass
      const ons = r.booked.filter(e => e.type === 'on' && e.time < end)
      const heard = r.analysis.onsets.filter(t => t < end)
      if (ons.length !== BARS) failures.push(`${feel} group ${g}: booked ${ons.length} notes, expected ${BARS}`)
      ons.forEach((e, i) => { if (Math.abs(e.time - want[i]) > 1e-9) bookedOff++ })
      if (heard.length !== BARS) failures.push(`${feel} group ${g}: found ${heard.length} onsets in the audio, expected ${BARS}`)
      heard.forEach((t, i) => errors.push((t - want[i]) * 1000))
    })
    const worst = errors.reduce((m, e) => (Math.abs(e) > Math.abs(m) ? e : m), 0)
    const mean = errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : NaN
    check(`Melody, ${feel}, ${sampleRate / 1000} kHz: ${errors.length} onsets over ${BARS} bars at ${BPM} BPM within ±${TOL_MS} ms`, bookedOff === 0 && errors.length === positions.length * BARS && errors.every(e => Math.abs(e) <= TOL_MS) && Math.abs(mean) <= 0.5, `worst ${worst.toFixed(3)} ms, mean ${mean.toFixed(3)} ms`)
    report.push({ check: `melody ${feel} ${sampleRate}`, onsets: errors.length, worstMs: +worst.toFixed(3), meanMs: +mean.toFixed(3) })
  }

  // ---------- 2. Clicks: 8 bars at 160 BPM, straight and swung, with count-in ----------
  const clickJobs = ['straight', 'swung-quavers', 'swung-semiquavers'].map(feel => ({
    composition: comp([], { feel }),
    duration: T0 + (BARS + 1) * 48 * spt(BPM) + 0.3,
    play: { click: true, countIn: true },
  }))
  const clickResults = await runAll(clickJobs)
  clickResults.forEach((r, k) => {
    const feel = clickJobs[k].composition.feel
    const want = Array.from({ length: (BARS + 1) * 4 }, (_, i) => T0 + i * 12 * spt(BPM))
    const end = T0 + (BARS + 1) * 48 * spt(BPM) - 1e-6
    const heard = r.analysis.onsets.filter(t => t < end)
    const errors = heard.map((t, i) => (t - want[i]) * 1000)
    const worst = errors.reduce((m, e) => (Math.abs(e) > Math.abs(m) ? e : m), 0)
    const levels = r.booked.filter(e => e.type === 'click' && e.time < end).map(e => e.level)
    const accentsOk = levels.length === want.length && levels.every((l, i) => l === (i % 4 === 0 ? 'accent' : 'beat'))
    check(`Click, ${feel}: count-in + ${BARS} bars, ${want.length} clicks within ±${TOL_MS} ms`, heard.length === want.length && errors.every(e => Math.abs(e) <= TOL_MS) && accentsOk, `worst ${worst.toFixed(3)} ms`)
    report.push({ check: `click ${feel}`, onsets: errors.length, worstMs: +worst.toFixed(3) })
  })

  // ---------- 2b. Chords (M2 PR 4; AC-10, AP 42): heard on the grid ----------
  // Chords play on their own Keys synth through the same shared chain, with
  // the same compensation. As for the melody, one chord a bar (short, so its
  // tail is quiet before the next), at every grid position over the renders,
  // straight and swung, 48 and 44.1 kHz. The chords are real reader records,
  // including Drop-2 voicings that reach below C3 (B♭2) and a slash bass.
  {
    const CH = ['C7#9 Drop-2', 'Am/G', 'C13 Split', 'C/E', 'Dm7', 'G7', 'C Drop-2', 'F']
    const sets = [
      ['straight', [0, 6, 12, 18, 24, 30, 36, 42], 48000],
      ['swung-quavers', [0, 6, 12, 18, 24, 30, 36, 42], 48000],
      ['straight', [0, 6, 12, 18, 24, 30, 36, 42], 44100],
    ]
    for (const [feel, positions, sampleRate] of sets) {
      const jobs = positions.map((pos, g) => ({
        sampleRate,
        composition: comp([], {
          feel,
          harmony: Array.from({ length: BARS }, (_, b) => ({ id: b + 1, start: b * 48 + pos, length: 3, chord: REC[CH[(b + g) % CH.length]] })),
          nextChordId: BARS + 1,
        }),
        duration: T0 + BARS * 48 * spt(BPM) + 0.4,
        play: { click: false, proVoicing: true },
        analyse: { onsetThreshold: 0.002, onsetGap: 0.3 },
      }))
      const results = await runAll(jobs)
      const errors = []
      let bookedOff = 0
      let pitchOff = 0
      results.forEach((r, g) => {
        const want = Array.from({ length: BARS }, (_, b) => T0 + (b * 48 + SWUNG[feel](positions[g])) * spt(BPM))
        const end = T0 + BARS * 48 * spt(BPM) - 1e-6
        const ons = r.booked.filter(e => e.type === 'chordOn' && e.time < end)
        const heard = r.analysis.onsets.filter(t => t < end)
        if (ons.length !== BARS) failures.push(`chords ${feel} group ${g}: booked ${ons.length}, expected ${BARS}`)
        ons.forEach((e, i) => {
          if (Math.abs(e.time - want[i]) > 1e-9) bookedOff++
          const rec = REC[CH[(i + g) % CH.length]]
          if (e.pitches.join() !== rec.sounding.pro.midi.join()) pitchOff++
        })
        if (heard.length !== BARS) failures.push(`chords ${feel} group ${g}: found ${heard.length} onsets in the audio, expected ${BARS}`)
        heard.forEach((t, i) => errors.push((t - want[i]) * 1000))
      })
      const worst = errors.reduce((m, e) => (Math.abs(e) > Math.abs(m) ? e : m), 0)
      const mean = errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : NaN
      check(`Chords, ${feel}, ${sampleRate / 1000} kHz: ${errors.length} onsets over ${BARS} bars at ${BPM} BPM within ±${TOL_MS} ms, Chord Moves' Pro voicings`, bookedOff === 0 && pitchOff === 0 && errors.length === positions.length * BARS && errors.every(e => Math.abs(e) <= TOL_MS) && Math.abs(mean) <= 0.5, `worst ${worst.toFixed(3)} ms, mean ${mean.toFixed(3)} ms`)
      report.push({ check: `chords ${feel} ${sampleRate}`, onsets: errors.length, worstMs: +worst.toFixed(3), meanMs: +mean.toFixed(3) })
    }
  }

  // ---------- 2c. One clock: melody, chords and click together (AC-10, AC-13) ----------
  // Every booked melody, chord and click time over 8 bars at 160 BPM is on
  // the grid exactly, in one render through the real output; and the render
  // is heard (the first onset is the first booked event, within ±2 ms).
  {
    const harmony = Array.from({ length: BARS }, (_, b) => ({ id: b + 1, start: b * 48, length: 48, chord: REC[['C', 'Am/G', 'F', 'G7', 'C/E', 'Dm7', 'C7#9 Drop-2', 'C'][b]] }))
    const notes = Array.from({ length: BARS }, (_, b) => ({ pitch: 64 + (b % 5), start: b * 48 + 18, length: 6 }))
    const [r] = await runAll([{ composition: comp(notes, { harmony, nextChordId: BARS + 1 }), duration: T0 + BARS * 48 * spt(BPM) + 0.3, play: { click: true, proVoicing: true }, analyse: { onsetThreshold: 0.002, onsetGap: 0.02 } }])
    const end = T0 + BARS * 48 * spt(BPM) - 1e-6
    const grid = t => T0 + t * spt(BPM)
    const chordOk = r.booked.filter(e => e.type === 'chordOn' && e.time < end).every((e, i) => Math.abs(e.time - grid(i * 48)) < 1e-9)
    const noteOk = r.booked.filter(e => e.type === 'on' && e.time < end).every((e, i) => Math.abs(e.time - grid(i * 48 + 18)) < 1e-9)
    const clickOk = r.booked.filter(e => e.type === 'click' && e.time < end).every((e, i) => Math.abs(e.time - grid(i * 12)) < 1e-9)
    const counts = ['chordOn', 'on', 'click'].map(t => r.booked.filter(e => e.type === t && e.time < end).length)
    const first = r.analysis.onsets[0]
    check('One clock: melody, chords and click booked on one grid over 8 bars at 160 BPM', chordOk && noteOk && clickOk && counts.join() === `${BARS},${BARS},${BARS * 4}`, `${counts[0]} chords, ${counts[1]} notes, ${counts[2]} clicks`)
    check('One clock: the render starts on the first booked event', first !== undefined && Math.abs(first - T0) * 1000 <= TOL_MS, `first onset ${first === undefined ? 'none' : `${((first - T0) * 1000).toFixed(3)} ms`} from bar 1`)
  }

  // ---------- 2d. Chords off cancels booked chords (review correction) ----------
  // A chord booked inside the scheduling window but not yet sounding is
  // silenced when chords are switched off: the render with the toggle is
  // compared sample by sample with the same render with no chords at all
  // (melody and click identical), so any difference is chord sound.
  {
    const spt120 = spt(120)
    const attackAt = T0 + 12 * spt120 // the chord on beat 2
    const melody = [{ pitch: 72, start: 0, length: 6 }, { pitch: 76, start: 24, length: 6 }]
    const withChord = extra => comp(melody, { loopBars: 1, tempo: 120, harmony: [{ id: 1, start: 12, length: 24, chord: REC['C13 Split'] }], nextChordId: 2, ...extra })
    const noChord = comp(melody, { loopBars: 1, tempo: 120 })
    const base = { duration: 4.6, play: { click: true, proVoicing: true }, analyse: { slice: [0, 4.6] } }
    const offAt = attackAt - 0.05 // booked (window 0.1 s), not yet sounding
    const jobs = [
      { ...base, composition: withChord(), chordToggles: [{ at: offAt, on: false }] },
      { ...base, composition: noChord },
      { ...base, composition: withChord() },
      // Rapid toggles inside the window, ending on: the cancelled chord stays
      // silent this pass; the next pass plays it on time.
      { ...base, composition: withChord(), chordToggles: [{ at: offAt, on: false }, { at: offAt + 0.012, on: true }, { at: offAt + 0.024, on: false }, { at: offAt + 0.036, on: true }] },
    ]
    const [off, none, on, rapid] = await runAll(jobs)
    const sr = 48000
    const rms = (x, a, b) => { let q = 0; const i0 = Math.floor(a * sr); const i1 = Math.floor(b * sr); for (let i = i0; i < i1; i++) q += x[i] * x[i]; return Math.sqrt(q / Math.max(1, i1 - i0)) }
    const diff = (a, b) => a.analysis.samples.map((v, i) => v - b.analysis.samples[i])
    const chordLevel = rms(diff(on, none), attackAt, attackAt + 0.6)
    const offLevel = rms(diff(off, none), attackAt - 0.02, attackAt + 0.6)
    const rapidPass1 = rms(diff(rapid, none), attackAt - 0.02, attackAt + 0.6)
    const nextAttack = attackAt + 2 // the next pass (1 bar = 2 s)
    const d = diff(rapid, none)
    let heardAt = null
    for (let i = Math.floor((nextAttack - 0.2) * sr); i < Math.floor((nextAttack + 0.2) * sr); i++) if (Math.abs(d[i]) > 0.002) { heardAt = i / sr; break }
    const rapidPass2 = rms(d, nextAttack, nextAttack + 0.6)
    const bookedOff = off.booked.find(e => e.type === 'chordOn')
    const db = x => (20 * Math.log10(x)).toFixed(0)
    check('Chords off: a chord booked but not yet sounding is never heard', bookedOff && bookedOff.time > offAt && offLevel < 1e-4 && chordLevel > 1e-2, `chord adds RMS ${chordLevel.toExponential(1)} (${db(chordLevel)} dBFS) when left on; ${offLevel.toExponential(1)} (${db(offLevel)} dBFS) when switched off ${ms(bookedOff.time - offAt)} ms before its booked attack`)
    // Melody and click: the whole render (melody notes at 0 and 1.06 s, clicks
    // on every beat over two passes) differs from the chord-free render by
    // no more than the silenced chord's residue, far below hearing.
    const whole = rms(diff(off, none), 0, 4.4)
    const melodyLevel = rms(none.analysis.samples, 0, 4.4)
    check('Chords off: melody and click are unchanged by the toggle', whole < 1e-4 && melodyLevel > 1e-2, `whole render differs by RMS ${whole.toExponential(1)} (${db(whole)} dBFS) against melody and click at ${melodyLevel.toExponential(1)} (${db(melodyLevel)} dBFS)`)
    check('Rapid off/on toggles: the cancelled chord stays silent; the next pass plays it on time', rapidPass1 < 1e-4 && rapidPass2 > 1e-2 && heardAt !== null && Math.abs(heardAt - nextAttack) * 1000 <= TOL_MS, `this pass ${rapidPass1.toExponential(1)}; next pass ${rapidPass2.toExponential(1)}, heard ${heardAt === null ? 'never' : `${((heardAt - nextAttack) * 1000).toFixed(3)} ms`} from its grid time`)
    report.push({ check: 'chords off', chordRms: chordLevel, offRms: offLevel, rapidPass1Rms: rapidPass1, rapidPass2Rms: rapidPass2 })
  }

  // ---------- 3. Keys chain latency is still what audio.js allows for ----------
  // The chain's delay depends on where an attack falls in the 128-frame
  // render block, so it is judged over many onsets at varied block positions:
  // 16 notes a bar apart, at a step that walks through the block, for C3, C4
  // and C7, at 44.1 and 48 kHz. Raw (uncompensated) delay is measured too.
  {
    const phaseNotes = pitch => Array.from({ length: 16 }, (_, b) => ({ pitch, start: b * 48 + (b % 4) * 3, length: 3 }))
    const jobs = []
    for (const sampleRate of [44100, 48000]) for (const pitch of [48, 60, 96]) for (const raw of [false, true]) {
      jobs.push({ sampleRate, pitch, raw, composition: comp(phaseNotes(pitch), { loopBars: 8, tempo: 97 }), duration: T0 + 8 * 48 * spt(97) + 0.3, play: { click: false }, analyse: { onsetThreshold: 0.002, onsetGap: 0.3 }, ...(raw ? { latencySeconds: 0 } : {}) })
    }
    // 8-bar loop holds 8 of the 16 notes; that is enough phases per job.
    const results = await runAll(jobs)
    const rows = {}
    results.forEach((r, k) => {
      const j = jobs[k]
      const ons = r.booked.filter(e => e.type === 'on' && e.time < T0 + 8 * 48 * spt(97))
      const heard = r.analysis.onsets.slice(0, ons.length)
      const res = heard.map((t, i) => (t - ons[i].time) * 1000)
      const mean = res.reduce((a, b) => a + b, 0) / res.length
      const worst = res.reduce((m, e) => (Math.abs(e) > Math.abs(m) ? e : m), 0)
      const key = `${j.sampleRate / 1000} kHz, MIDI ${j.pitch}`
      rows[key] ??= {}
      rows[key][j.raw ? 'raw' : 'comp'] = { n: res.length, mean, worst, min: Math.min(...res), max: Math.max(...res) }
    })
    for (const [key, row] of Object.entries(rows)) {
      const { raw, comp: c } = row
      check(`Keys chain latency allowed for, ${key}: mean on the grid, worst within ±${TOL_MS} ms`, c.n >= 8 && Math.abs(c.mean) <= 0.5 && Math.abs(c.worst) <= TOL_MS, `raw delay ${raw.min.toFixed(2)}–${raw.max.toFixed(2)} ms (mean ${raw.mean.toFixed(2)}); after compensation mean ${c.mean.toFixed(2)} ms, worst ${c.worst.toFixed(2)} ms, ${c.n} onsets`)
      report.push({ check: `latency ${key}`, rawMinMs: +raw.min.toFixed(2), rawMaxMs: +raw.max.toFixed(2), rawMeanMs: +raw.mean.toFixed(2), meanMs: +c.mean.toFixed(2), worstMs: +c.worst.toFixed(2) })
    }
  }

  // ---------- 4. Tempo changed during playback (clicks) ----------
  {
    const at = 2.0
    const c = comp([], { loopBars: 2, tempo: 100 })
    const [r] = await runAll([{ composition: c, duration: 6, play: { click: true }, updates: [{ at, composition: { ...c, tempo: 150 } }] }])
    const clicks = r.booked.filter(e => e.type === 'click').map(e => e.time)
    const oldGrid = k => T0 + k * 12 * spt(100)
    const firstNew = clicks.findIndex((t, k) => Math.abs(t - oldGrid(k)) > 1e-9)
    // Position kept: one anchor (ta, tick at ta on the old grid) explains every later click at 150 BPM.
    const t1 = clicks[firstNew]
    const k1 = firstNew * 12
    // t1 = ta + (k1 - (ta - T0)/spt100) * spt150  ->  solve for ta
    const a = 1 - spt(150) / spt(100)
    const ta = (t1 - k1 * spt(150) - (T0 / spt(100)) * spt(150)) / a
    const tickA = (ta - T0) / spt(100)
    const predicted = clicks.map((_, k) => (k < firstNew ? oldGrid(k) : ta + (k * 12 - tickA) * spt(150)))
    const bookedOk = clicks.every((t, k) => Math.abs(t - predicted[k]) < 1e-9)
    const noGapOrDouble = clicks.slice(1).every((t, k) => t - clicks[k] > 12 * spt(150) - 1e-9 && t - clicks[k] < 12 * spt(100) + 1e-9)
    const errors = r.analysis.onsets.map((t, k) => (t - clicks[k]) * 1000)
    const worst = errors.reduce((m, e) => (Math.abs(e) > Math.abs(m) ? e : m), 0)
    check('Tempo 100 → 150 while playing: one continuous position, every beat once, no gap', firstNew > 0 && ta >= at - 0.03 && ta <= at + 0.11 && bookedOk && noGapOrDouble, `change anchored ${ms(ta - at)} ms after the edit, at tick ${tickA.toFixed(2)}`)
    check(`Tempo change: ${errors.length} click onsets heard within ±${TOL_MS} ms of their booked times`, r.analysis.onsets.length === clicks.length && errors.every(e => Math.abs(e) <= TOL_MS), `worst ${worst.toFixed(3)} ms`)
  }

  // ---------- 5. Sustained notes, loop end, stop ----------
  {
    // 2-bar loop at 120 BPM (4 s): a note over the barline, one held to the loop
    // end, nothing at the start of the next pass.
    const c = comp([{ pitch: 64, start: 36, length: 24 }, { pitch: 67, start: 84, length: 12 }], { loopBars: 2, tempo: 120 })
    const L = T0 + 4
    const [r] = await runAll([{ composition: c, duration: L + 1.2, play: { click: false }, analyse: { windows: [[L - 0.06, L - 0.01], [L + 0.15, L + 0.2], [L + 0.4, L + 0.45], [L + 0.9, L + 0.95]] } }])
    const offs = r.booked.filter(e => e.type === 'off')
    const off64 = offs.find(e => e.pitch === 64)
    const off67 = offs.find(e => e.pitch === 67)
    check('Note held over the barline releases at its end', off64 && Math.abs(off64.time - (T0 + 60 * spt(120))) < 1e-9)
    check('Note held to the loop end releases exactly at the loop end', off67 && Math.abs(off67.time - L) < 1e-9)
    const [held, a, b, c2] = r.analysis.levels.map(x => x.rms)
    check('Nothing sounds on past the loop end: the sound decays after it', a < held && b < a && c2 < b && c2 < 0.1 * held, `RMS before ${held.toExponential(2)}, +0.15 s ${a.toExponential(2)}, +0.4 s ${b.toExponential(2)}, +0.9 s ${c2.toExponential(2)}`)
  }
  {
    // Stop mid-note, just before a booked click. Rendered with the click on
    // and off: the difference is exactly what the booked click adds.
    const c = comp([{ pitch: 60, start: 0, length: 48 }], { loopBars: 1, tempo: 120 })
    const stopAt = T0 + 1.45
    const job = click => ({ composition: c, duration: 3, play: { click }, stopAt, analyse: { slice: [0, 3] } })
    // For comparison: the same note simply released (its end) at tick 36.
    const natural = { composition: comp([{ pitch: 60, start: 0, length: 36 }], { loopBars: 1, tempo: 120 }), duration: 3, play: { click: false }, analyse: { slice: [0, 3] } }
    const [on, off, rel] = await runAll([job(true), job(false), natural])
    const stop = on.booked.find(e => e.type === 'stop').time
    const clickAfter = on.booked.find(e => e.type === 'click' && e.time > stop)
    const sr = 48000
    const rms = (x, a, b) => { let q = 0; const i0 = Math.floor(a * sr); const i1 = Math.floor(b * sr); for (let i = i0; i < i1; i++) q += x[i] * x[i]; return Math.sqrt(q / (i1 - i0)) }
    const diff = on.analysis.samples.map((v, i) => v - off.analysis.samples[i])
    const clickAdds = clickAfter ? rms(diff, clickAfter.time - 0.005, clickAfter.time + 0.05) : NaN
    const x = off.analysis.samples
    const before = rms(x, stop - 0.15, stop - 0.05)
    const at35 = rms(x, stop + 0.035, stop + 0.085)
    const late = rms(x, stop + 0.8, stop + 1.3)
    const dropDb = 20 * Math.log10(at35 / before)
    const relAt = T0 + 36 * spt(120)
    const y = rel.analysis.samples
    const releaseDb = 20 * Math.log10(rms(y, relAt + 0.035, relAt + 0.085) / rms(y, relAt - 0.15, relAt - 0.05))
    check('Stop: a click booked inside the window after the stop is not heard', clickAfter && clickAdds < 1e-4, `click booked ${ms(clickAfter.time - stop)} ms after stop adds RMS ${clickAdds.toExponential(1)} (${(20 * Math.log10(clickAdds)).toFixed(0)} dBFS)`)
    // What remains after the synth is muted is the shared reverb's tail of
    // sound already played (src/audio/synth.js), which Melody Moves cannot cut
    // without changing the shared chain.
    check('Stop: all sound released at once, far faster than a note\'s own release', dropDb <= -18 && dropDb < releaseDb - 15, `${dropDb.toFixed(1)} dB at 35–85 ms after stop; an ordinary release is ${releaseDb.toFixed(1)} dB at the same point`)
    check('Stop: silent once the shared effects tail has gone (0.8–1.3 s after stop)', late < 1e-4, `RMS ${late.toExponential(1)}`)
    report.push({ check: 'stop', dropDbAt35ms: +dropDb.toFixed(1), ordinaryReleaseDbAt35ms: +releaseDb.toFixed(1), clickAddsRms: clickAdds, rmsAfter800ms: late })
  }
  {
    // Stop mid-chord (M2 PR 4): chords are released and muted with the melody.
    const h = [{ id: 1, start: 0, length: 48, chord: REC['C13 Split'] }]
    const c = comp([{ pitch: 72, start: 0, length: 48 }], { loopBars: 1, tempo: 120, harmony: h, nextChordId: 2 })
    const stopAt = T0 + 1.45
    const natural = { composition: comp([{ pitch: 72, start: 0, length: 36 }], { loopBars: 1, tempo: 120, harmony: [{ ...h[0], length: 36 }], nextChordId: 2 }), duration: 3, play: { click: false, proVoicing: true }, analyse: { slice: [0, 3] } }
    const [st, rel] = await runAll([{ composition: c, duration: 3, play: { click: false, proVoicing: true }, stopAt, analyse: { slice: [0, 3] } }, natural])
    const stop = st.booked.find(e => e.type === 'stop').time
    const sr = 48000
    const rms = (x, a, b) => { let q = 0; const i0 = Math.floor(a * sr); const i1 = Math.floor(b * sr); for (let i = i0; i < i1; i++) q += x[i] * x[i]; return Math.sqrt(q / (i1 - i0)) }
    const x = st.analysis.samples
    const dropDb = 20 * Math.log10(rms(x, stop + 0.035, stop + 0.085) / rms(x, stop - 0.15, stop - 0.05))
    const relAt = T0 + 36 * spt(120)
    const y = rel.analysis.samples
    const releaseDb = 20 * Math.log10(rms(y, relAt + 0.035, relAt + 0.085) / rms(y, relAt - 0.15, relAt - 0.05))
    const late = rms(x, stop + 0.8, stop + 1.3)
    check('Stop mid-chord: melody and chord released at once, far faster than their own release', dropDb <= -18 && dropDb < releaseDb - 15, `${dropDb.toFixed(1)} dB at 35–85 ms after stop; an ordinary release is ${releaseDb.toFixed(1)} dB`)
    check('Stop mid-chord: silent once the shared effects tail has gone', late < 1e-4, `RMS ${late.toExponential(1)}`)
  }
  {
    // Starting inside a sustained chord (M2 PR 5; founder decision 2 Dec
    // 2026): C13 Split over bars 1–2, played from bar 2 with the click off.
    // The chord is heard at once, on time, and released at its own end; the
    // melody note held over the same bars waits for the loop (M1 behaviour).
    const h = [{ id: 1, start: 0, length: 96, chord: REC['C13 Split'] }]
    const c = comp([{ pitch: 84, start: 0, length: 96 }], { loopBars: 4, tempo: 120, harmony: h, nextChordId: 2 })
    const [r] = await runAll([{ composition: c, duration: T0 + 48 * spt(120) + 1.2, play: { fromBar: 1, click: false, proVoicing: true }, analyse: { onsetThreshold: 0.002, onsetGap: 0.3 } }])
    const on = r.booked.find(e => e.type === 'chordOn')
    const off = r.booked.find(e => e.type === 'chordOff')
    const heard = r.analysis.onsets[0]
    const err = heard === undefined ? NaN : (heard - T0) * 1000
    check('Starting inside a sustained chord: it is struck at the start position and heard on time', on && Math.abs(on.time - T0) < 1e-9 && on.pitches.join() === REC['C13 Split'].sounding.pro.midi.join() && Math.abs(err) <= TOL_MS, `booked ${on ? ms(on.time - T0) : 'none'} ms, heard ${Number.isFinite(err) ? err.toFixed(3) : 'never'} ms from the start`)
    check('…released at the chord\'s own end; the held melody note waits for the loop', off && Math.abs(off.time - (T0 + 48 * spt(120))) < 1e-9 && !r.booked.some(e => e.type === 'on' && e.time < T0 + 48 * spt(120)), `release at ${off ? ms(off.time - T0) : 'none'} ms`)
  }


  {
    // Stop also stops a preview that is still sounding (D1-R41). No playback.
    const sr = 48000
    const at = 1.0
    const stopAt = 1.1
    const job = stop => ({ composition: comp([]), play: null, duration: 2.6, previews: [{ at, pitch: 67 }], ...(stop ? { stopAt } : {}), analyse: { slice: [0, 2.6] } })
    const [stopped, free] = await runAll([job(true), job(false)])
    const stopTime = stopped.booked.find(e => e.type === 'previewStop')?.time
    const rms = (x, a, b) => { let q = 0; const i0 = Math.floor(a * sr); const i1 = Math.floor(b * sr); for (let i = i0; i < i1; i++) q += x[i] * x[i]; return Math.sqrt(q / (i1 - i0)) }
    const sx = stopped.analysis.samples
    const fx = free.analysis.samples
    const before = rms(sx, stopTime - 0.06, stopTime - 0.01)
    const stoppedLevel = rms(sx, stopTime + 0.035, stopTime + 0.085)
    const freeLevel = rms(fx, stopTime + 0.035, stopTime + 0.085)
    const vsBefore = 20 * Math.log10(stoppedLevel / before)
    const vsFree = 20 * Math.log10(stoppedLevel / freeLevel)
    check('Stop also stops a sounding preview at once', stopTime !== undefined && vsBefore <= -18 && vsFree <= -15, `${vsBefore.toFixed(1)} dB vs before stop, ${vsFree.toFixed(1)} dB vs the same preview not stopped`)
    report.push({ check: 'preview stop', dbVsBefore: +vsBefore.toFixed(1), dbVsUnstopped: +vsFree.toFixed(1) })
  }

  {
    // Loop shortened behind the actual playhead, click off, sparse melody
    // with empty bars: 8 bars -> 2 while in bar 6. Nothing may sound until the
    // next barline (bar 7), then bar 1: no retroactive attacks, no burst.
    const c = comp([{ pitch: 60, start: 0, length: 6 }, { pitch: 64, start: 60, length: 6 }], { loopBars: 8, tempo: 120 })
    const editTick = 5 * 48 + 20
    const at = T0 + editTick * spt(120)
    const shorter = { ...c, loopBars: 2 }
    const [r] = await runAll([{ composition: c, duration: T0 + 400 * spt(120), play: { click: false }, updates: [{ at, composition: shorter }], analyse: { onsetThreshold: 0.002, onsetGap: 0.3 } }])
    const heard = r.analysis.onsets
    const after = heard.filter(t => t > at)
    const wantAfter = [288, 348, 384].map(t => T0 + t * spt(120))
    const errs = after.map((t, i) => (t - wantAfter[i]) * 1000)
    const booked = r.booked.filter(e => e.type === 'on' && e.time > at)
    check('Loop shortened behind the playhead (click off, empty bars): silent until the next barline, then bar 1 on time', after.length === wantAfter.length && errs.every(e => Math.abs(e) <= TOL_MS) && booked.length === wantAfter.length, `onsets after the edit at ticks ${after.map(t => Math.round((t - T0) / spt(120))).join(', ')}; worst ${errs.length ? Math.max(...errs.map(Math.abs)).toFixed(3) : 'n/a'} ms`)
  }

  // ---------- 6. Range ends audible through the Keys synth (C3, C4, C7) ----------
  {
    const notes = [[48, 130.813], [60, 261.626], [96, 2093.005]]
    const results = await runAll(notes.map(([pitch, hz]) => ({
      composition: comp([{ pitch, start: 0, length: 24 }], { loopBars: 1, tempo: 120 }),
      duration: 1.5,
      play: { click: false },
      analyse: { windows: [[T0 + 0.02, T0 + 0.4]], pitchWindows: [[T0 + 0.05, T0 + 0.25, hz * 0.8, hz * 1.25]] },
    })))
    const c4 = results[1].analysis.levels[0].rms
    results.forEach((r, k) => {
      const [pitch, hz] = notes[k]
      const rms = r.analysis.levels[0].rms
      const found = r.analysis.pitches[0].hz
      const db = 20 * Math.log10(rms / c4)
      check(`MIDI ${pitch} is audible at its pitch`, rms > 0.005 && Math.abs(found / hz - 1) < 0.01 && db > -18, `RMS ${rms.toFixed(4)} (${db.toFixed(1)} dB re C4), fundamental ${found.toFixed(1)} Hz, expected ${hz} Hz`)
      report.push({ check: `range MIDI ${pitch}`, rms: +rms.toFixed(4), dbReC4: +db.toFixed(1), hz: +found.toFixed(1) })
    })
  }
} catch (err) {
  failures.push(String(err?.stack || err))
  console.error(err)
} finally {
  await browser.close()
  await server.close()
}

console.log(JSON.stringify(report))
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log('\nMelody Moves playback: all offline render checks passed.')
