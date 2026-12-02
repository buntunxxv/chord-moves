// Chord playback on the one clock (M2 PR 4; AP 42, AC-10, AC-13, AC-16,
// D1-R40), scripted in plain Node: the real planner, engine and shared
// lookahead scheduler at its real window, on a fake clock. Chords are the
// real reader records (core/chordRecords.fixture.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import { LOOKAHEAD_MS, SCHEDULE_AHEAD_SECONDS } from '../../../shared/audio/lookaheadScheduler.js'
import { addChord, createComposition, deleteChord, moveChordTo, replaceChord, setChordLength, setFeel, setTempo } from '../core/index.js'
import { REC } from '../core/testHelpers.js'
import { swingTick } from '../core/timeline.js'
import { createPlaybackEngine, START_DELAY_SECONDS } from './engine.js'
import { chordPitches } from './planner.js'

const T0 = START_DELAY_SECONDS
const spt = bpm => 60 / (bpm * 12)
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''}: ${a} vs ${b}`)

// chords: [[recordName, start, length]]; notes: [[pitch, start, length]]
function song({ chords = [], notes = [], ...rest } = {}) {
  return createComposition({
    notes: notes.map(([pitch, start, length], i) => ({ id: i + 1, pitch, start, length })),
    nextId: notes.length + 1,
    harmony: chords.map(([name, start, length], i) => ({ id: i + 1, start, length, chord: REC[name] })),
    nextChordId: chords.length + 1,
    ...rest,
  })
}

function rig() {
  let now = 0
  let tick = null
  const log = []
  let session = 0
  const engine = createPlaybackEngine({
    clock: () => now,
    createOutput: () => {
      const s = ++session
      return {
        attack: (pitch, time) => log.push({ s, type: 'on', pitch, time, at: now }),
        release: (pitch, time) => log.push({ s, type: 'off', pitch, time, at: now }),
        click: (time, level) => log.push({ s, type: 'click', level, time, at: now }),
        chordAttack: (pitches, time) => log.push({ s, type: 'chordOn', pitches: [...pitches], time, at: now }),
        chordRelease: (pitches, time) => log.push({ s, type: 'chordOff', pitches: [...pitches], time, at: now }),
        chordsSilence: time => log.push({ s, type: 'chordsSilence', time, at: now }),
        stopAll: time => log.push({ s, type: 'stopAll', time, at: now }),
      }
    },
    setIntervalFn: fn => { tick = fn; return 1 },
    clearIntervalFn: () => { tick = null },
  })
  const step = LOOKAHEAD_MS / 1000
  return {
    engine,
    log,
    get now() { return now },
    runTo(t) {
      while (now + step <= t + 1e-12) { now += step; tick?.() }
      now = t
    },
    of: (type, before = Infinity) => log.filter(e => e.type === type && e.time < before),
  }
}

test('AC-10 (booked): melody, chords and click on one grid over 8 bars at 160 BPM, straight and swung', () => {
  for (const feel of ['straight', 'swung-quavers', 'swung-semiquavers']) {
    const r = rig()
    const chords = Array.from({ length: 8 }, (_, b) => [['C', 'F', 'G7', 'Am', 'C/E', 'Dm7', 'C7#9 Drop-2', 'Am/G'][b], b * 48 + (b % 4) * 6, 24])
    const notes = Array.from({ length: 8 }, (_, b) => [60 + b, b * 48 + 3 + (b % 3) * 6, 6])
    r.engine.play(song({ chords, notes, loopBars: 8, tempo: 160, feel }), { click: true, proVoicing: true })
    const END = T0 + 8 * 48 * spt(160) - 1e-6
    r.runTo(END)
    const at = t => T0 + swingTick(t, feel) * spt(160)
    const ons = r.of('chordOn', END)
    assert.equal(ons.length, 8, feel)
    ons.forEach((e, i) => {
      close(e.time, at(chords[i][1]), `${feel} chord ${i}`)
      assert.deepEqual(e.pitches, REC[chords[i][0]].sounding.pro.midi)
    })
    assert.equal(r.of('on', END).length, 8)
    r.of('on', END).forEach((e, i) => close(e.time, at(notes[i][1]), `${feel} note ${i}`))
    assert.equal(r.of('click', END).length, 32)
    r.of('click', END).forEach((e, i) => close(e.time, T0 + i * 12 * spt(160), `${feel} click ${i}`))
    // Chord releases at their ends, on the same timeline.
    r.of('chordOff', END).forEach((e, i) => close(e.time, at(chords[i][1] + 24), `${feel} chord release ${i}`))
    for (const e of r.log) assert.ok(e.time >= e.at - 1e-9, `${e.type} booked late`)
    assert.equal(r.engine.lateSkipped, 0)
  }
})

test('AC-13: no drift after 64 bars: a 4-bar loop played 16 times stays on the grid', () => {
  const r = rig()
  const c = song({ chords: [['C', 0, 48], ['F', 48, 48], ['G7', 96, 48], ['C', 144, 48]], notes: [[67, 24, 12]], loopBars: 4, tempo: 137 })
  r.engine.play(c, { click: true })
  const END = T0 + 64 * 48 * spt(137) - 1e-6
  r.runTo(END)
  const ons = r.of('chordOn', END)
  assert.equal(ons.length, 64)
  ons.forEach((e, i) => close(e.time, T0 + i * 48 * spt(137), `chord ${i}`))
  const notes = r.of('on', END)
  assert.equal(notes.length, 16)
  notes.forEach((e, i) => close(e.time, T0 + (i * 192 + 24) * spt(137), `note ${i}`))
  const clicks = r.of('click', END)
  assert.equal(clicks.length, 64 * 4)
  close(clicks.at(-1).time, T0 + (64 * 48 - 12) * spt(137), 'last click')
  // Each chord is released exactly where the next begins, before it.
  const offs = r.of('chordOff', END + 1e-5)
  assert.equal(offs.length, 64)
  offs.forEach((e, i) => close(e.time, T0 + (i + 1) * 48 * spt(137), `release ${i}`))
  assert.ok(r.engine.planner.bookkeeping.chordVoices <= 4, 'released chords are pruned')
})

test('AC-16: chords sound the free or Pro voicing as Chord Moves plays it for the user', () => {
  for (const pro of [false, true]) {
    const r = rig()
    r.engine.play(song({ chords: [['C Drop-2', 0, 24], ['C13 Split', 24, 24], ['C7#9 Drop-2', 48, 24]], loopBars: 2, tempo: 120 }), { click: false, proVoicing: pro })
    const END = T0 + 2 * 48 * spt(120) - 1e-6
    r.runTo(END)
    const want = ['C Drop-2', 'C13 Split', 'C7#9 Drop-2'].map(n => REC[n].sounding[pro ? 'pro' : 'free'].midi)
    assert.deepEqual(r.of('chordOn', END).map(e => e.pitches), want)
  }
  // Below the melody's C3 floor where Chord Moves voices it there (AP 41; Decision D).
  assert.ok(Math.min(...REC['C7#9 Drop-2'].sounding.pro.midi) < 48)
})

test('a voicing MIDI cannot represent is not played, and is named', () => {
  const r = rig()
  r.engine.play(song({ chords: [['C', 0, 24], ['C low Drop-2 (unrepresentable)', 24, 24]], loopBars: 1, tempo: 120 }), { click: false, proVoicing: true })
  r.runTo(T0 + 48 * spt(120) - 1e-6)
  assert.equal(r.of('chordOn', T0 + 48 * spt(120) - 1e-6).length, 1)
  assert.deepEqual(r.engine.unplayableChords, [2])
  assert.equal(chordPitches(REC['C low Drop-2 (unrepresentable)'], true), null)
})

test('chords off: the chord voice is silenced at once; the melody plays on; on again from the next chord', () => {
  const r = rig()
  const c = song({ chords: [['C', 0, 48]], notes: [[72, 0, 12]], loopBars: 1, tempo: 120 })
  r.engine.play(c, { click: false })
  r.runTo(T0 + 0.5)
  r.engine.setChords(false)
  const silence = r.of('chordsSilence')
  assert.equal(silence.length, 1)
  close(silence[0].time, r.now, 'silenced at once')
  assert.equal(r.of('chordOff').length, 0, 'no release booked later for the silenced chord')
  r.runTo(T0 + 3 * 2 - 0.2)
  assert.equal(r.of('chordOn').length, 1, 'no chord booked while off')
  assert.equal(r.of('on').length, 3, 'the melody plays on')
  r.engine.setChords(true)
  r.runTo(T0 + 4 * 2 - 0.2)
  assert.equal(r.of('chordOn').length, 2)
  close(r.of('chordOn')[1].time, T0 + 3 * 2, 'next chord on the grid')
  assert.equal(r.of('chordOff').length, 0, 'the silenced chord is never released again or revived')
  rig().engine.setChords(false) // nothing playing: nothing happens
})

test('chords off while a chord is booked but not yet sounding: it is silenced before its attack and never revived', () => {
  const r = rig()
  // One chord on beat 2 (0.5 s at 120 BPM). Stop just inside the scheduling
  // window, after it is booked and before it sounds.
  const c = song({ chords: [['G7', 12, 24]], notes: [[60, 0, 6], [64, 24, 6]], loopBars: 1, tempo: 120 })
  r.engine.play(c, { click: true })
  const attackAt = T0 + 12 * spt(120)
  r.runTo(attackAt - SCHEDULE_AHEAD_SECONDS / 2)
  const booked = r.of('chordOn')
  assert.equal(booked.length, 1, 'the chord is booked')
  assert.ok(booked[0].time > r.now, 'and not yet sounding')
  r.engine.setChords(false)
  const silenced = r.of('chordsSilence')
  assert.equal(silenced.length, 1)
  assert.ok(silenced[0].time < booked[0].time, 'silenced before the booked attack')
  // Back on at once: the cancelled chord is not revived; the next pass plays it.
  r.engine.setChords(true)
  r.runTo(T0 + 2 - 0.2)
  assert.equal(r.of('chordOn').length, 1, 'nothing more this pass')
  r.runTo(T0 + 4 - 0.2)
  assert.equal(r.of('chordOn').length, 2, 'the next pass plays it')
  close(r.of('chordOn')[1].time, T0 + 2 + 12 * spt(120))
  // Melody and click are untouched by the toggles.
  assert.equal(r.of('on').length, 4)
  assert.equal(r.of('click').length, 8)
  assert.equal(r.engine.lateSkipped, 0)
})

test('rapid off/on toggles: one silence per off, no duplicate or revived chords, the grid unchanged', () => {
  const r = rig()
  const c = song({ chords: [['C', 0, 24], ['F', 24, 24]], loopBars: 1, tempo: 120 })
  r.engine.play(c, { click: false })
  for (let k = 0; k < 10; k++) {
    r.runTo(T0 + 0.1 + k * 0.137)
    r.engine.setChords(k % 2 === 1)
  }
  r.engine.setChords(true)
  r.engine.setChords(true) // repeated on: no effect
  const silences = r.of('chordsSilence').length
  assert.equal(silences, 5, 'one silence per switch off')
  r.runTo(T0 + 6 - 0.2)
  const ons = r.of('chordOn').map(e => e.time)
  assert.equal(new Set(ons).size, ons.length, 'no chord booked twice')
  for (const t of ons) {
    const tick = Math.round((t - T0) / spt(120))
    close(t, T0 + tick * spt(120))
    assert.equal(tick % 24, 0, 'every chord on its own start')
  }
  // From the third pass on, both chords every pass.
  assert.equal(ons.filter(t => t >= T0 + 4).length, 2)
})

test('play with chords off from the start books no chords', () => {
  const r = rig()
  r.engine.play(song({ chords: [['C', 0, 48]], loopBars: 1, tempo: 120 }), { chords: false, click: false })
  r.runTo(T0 + 4)
  assert.equal(r.of('chordOn').length, 0)
})

// ---------- D1-R40 for chords ----------

const BAR = 48 * spt(120) // 2 s at 120 BPM
const twoBars = () => song({ chords: [['C', 0, 48], ['F', 48, 48]], loopBars: 2, tempo: 120 })

test('R40 delete: a sounding chord stops at once; a chord ahead is not heard', () => {
  const r = rig()
  const c = twoBars()
  r.engine.play(c, { click: false })
  r.runTo(T0 + 0.5)
  r.engine.update(deleteChord(c, 1).composition)
  const off = r.of('chordOff')
  assert.equal(off.length, 1)
  close(off[0].time, r.now, 'stopped at once')
  r.runTo(T0 + 2 * BAR + 0.5)
  assert.deepEqual(r.of('chordOn', T0 + 3 * BAR).map(e => e.pitches), [REC.C.sounding.free.midi, REC.F.sounding.free.midi], 'bar 2 still plays; bar 1 of the next pass is gone')
  const d = rig()
  d.engine.play(c, { click: false })
  d.runTo(T0 + 0.5)
  d.engine.update(deleteChord(c, 2).composition)
  d.runTo(T0 + 2 * BAR - 0.2)
  assert.equal(d.of('chordOn').length, 1, 'a chord ahead, deleted, is not heard')
})

test('R40 change: a sounding chord given new pitches stops at once; the new chord is heard where not yet booked', () => {
  const r = rig()
  const c = twoBars()
  r.engine.play(c, { click: false })
  r.runTo(T0 + 0.5)
  const changed = replaceChord(c, 1, REC.Am).composition
  r.engine.update(changed)
  close(r.of('chordOff')[0].time, r.now, 'old chord stopped at once')
  r.runTo(T0 + 2 * BAR + 0.5)
  assert.deepEqual(r.of('chordOn').at(-1).pitches, REC.Am.sounding.free.midi, 'next pass plays the new chord')
})

test('R40 move and resize: moved stops at once; shortened stops at its new end; lengthened sounds to its new end', () => {
  const moved = rig()
  const c = song({ chords: [['C', 0, 24]], loopBars: 1, tempo: 120 })
  moved.engine.play(c, { click: false })
  moved.runTo(T0 + 0.3)
  moved.engine.update(moveChordTo(c, 1, 24).composition)
  close(moved.of('chordOff')[0].time, moved.now, 'moved: stopped at once')

  const shorter = rig()
  shorter.engine.play(c, { click: false })
  shorter.runTo(T0 + 0.1)
  shorter.engine.update(setChordLength(c, 1, 12).composition)
  shorter.runTo(T0 + 0.7)
  close(shorter.of('chordOff')[0].time, T0 + 12 * spt(120), 'shortened: stops at its new end')

  const past = rig()
  past.engine.play(c, { click: false })
  past.runTo(T0 + 0.8) // the chord sounds until 1 s; its new end (0.5 s) is past
  past.engine.update(setChordLength(c, 1, 12).composition)
  close(past.of('chordOff')[0].time, past.now, 'shortened past now: stops at once')

  const longer = rig()
  longer.engine.play(c, { click: false })
  longer.runTo(T0 + 0.3)
  longer.engine.update(setChordLength(c, 1, 36).composition)
  longer.runTo(T0 + 36 * spt(120) + 0.2)
  close(longer.of('chordOff')[0].time, T0 + 36 * spt(120), 'lengthened: sounds to its new end')
})

test('R40 add: ahead of the window is heard this pass; inside the window or behind, from the next pass', () => {
  const r = rig()
  const c = song({ loopBars: 1, tempo: 120 })
  r.engine.play(c, { click: false })
  r.runTo(T0 + 0.5)
  const ahead = addChord(c, { start: 36, length: 12, record: REC.G7 }).composition
  r.engine.update(ahead)
  r.runTo(T0 + BAR - 0.2)
  assert.equal(r.of('chordOn').length, 1, 'added ahead: heard this pass')
  close(r.of('chordOn')[0].time, T0 + 36 * spt(120))

  const w = rig()
  w.engine.play(c, { click: false })
  w.runTo(T0 + 12 * spt(120) - SCHEDULE_AHEAD_SECONDS / 2)
  w.engine.update(addChord(c, { start: 12, length: 12, record: REC.G7 }).composition)
  w.runTo(T0 + BAR - 0.2)
  assert.equal(w.of('chordOn').length, 0, 'inside the window: not this pass')
  w.runTo(T0 + 2 * BAR - 0.2)
  assert.equal(w.of('chordOn').length, 1, 'heard from the next pass')
})

test('tempo and feel changes while playing carry chords with the melody and click', () => {
  const r = rig()
  let c = song({ chords: [['C', 0, 24], ['F', 24, 24]], notes: [[72, 6, 6]], loopBars: 1, tempo: 100 })
  r.engine.play(c, { click: true })
  r.runTo(T0 + 0.5)
  c = setFeel(setTempo(c, 150).composition, 'swung-quavers').composition
  r.engine.update(c)
  r.runTo(T0 + 8)
  // After the change, consecutive chord onsets are 24 ticks apart at 150 BPM.
  const ons = r.of('chordOn').map(e => e.time)
  const late = ons.filter(t => t > T0 + 1)
  for (let i = 1; i < late.length; i++) close(late[i] - late[i - 1], 24 * spt(150), `chord gap ${i}`)
})

test('stop releases chords with everything else; nothing more is booked', () => {
  const r = rig()
  r.engine.play(twoBars(), { click: true })
  r.runTo(T0 + 1)
  r.engine.stop()
  const n = r.log.length
  r.runTo(T0 + 6)
  assert.equal(r.log.length, n)
  assert.equal(r.log.at(-1).type, 'stopAll')
})

test('one-pass playback (rhythm first) includes chords and books none of the next pass', () => {
  const r = rig()
  r.engine.play(twoBars(), { click: false, onePass: true })
  r.runTo(T0 + 6)
  assert.equal(r.of('chordOn').length, 2, 'both chords of the pass, none of the next')
  assert.equal(r.of('chordOff').length, 2)
})

// ---------- chord previews ----------

test('a chord preview plays its pitches on the preview voice; Stop stops it; nothing is booked', async () => {
  const { createPlayer } = await import('./player.js')
  const r = rig()
  const heard = []
  const preview = { play: (p, t) => heard.push(['note', p, t]), playChord: (ps, t) => heard.push(['chord', ps, t]), stopAll: t => heard.push(['stop', t]) }
  const player = createPlayer({ engine: r.engine, preview, unlock: async () => 'running', now: () => r.now })
  assert.equal(await player.previewChord(REC['C7#9 Drop-2'].sounding.pro.midi), true)
  assert.deepEqual(heard[0], ['chord', REC['C7#9 Drop-2'].sounding.pro.midi, 0])
  assert.equal(r.log.length, 0, 'a preview books nothing in playback')
  player.stop()
  assert.equal(heard.at(-1)[0], 'stop')
  assert.equal(await player.previewChord([]), false, 'nothing to preview')
})

// M2 PR 5 (carried from the PR 4 review): what the harness says about these
// cases matches what playback books.
// Starting inside a sustained chord (founder decision 2 Dec 2026, AP 134–138):
// the chord is struck at the starting position and released at its own end.
// C over bars 1–2 and a note held over the same bars; F in bar 3; 4-bar loop.
const held = (extra = {}) => song({ chords: [['C', 0, 96], ['F', 96, 48]], notes: [[72, 0, 96]], loopBars: 4, tempo: 120, ...extra })
const BAR120 = 48 * spt(120)
const Cfree = REC.C.sounding.free.midi
const Ffree = REC.F.sounding.free.midi

test('PR 5: playback from inside a sustained chord strikes it at once and releases it at the chord\'s own end', () => {
  const r = rig()
  r.engine.play(held(), { fromBar: 1, click: false })
  const pass = 3 * BAR120 // bars 2–4 in the first pass
  const END = T0 + pass + 4 * BAR120 - 1e-6
  r.runTo(END)
  const ons = r.of('chordOn', END)
  assert.deepEqual(ons.map(e => e.pitches), [Cfree, Ffree, Cfree, Ffree])
  close(ons[0].time, T0, 'C struck at the starting position (bar 2)')
  close(r.of('chordOff', END)[0].time, T0 + BAR120, 'released where C ends (end of bar 2)')
  close(ons[1].time, T0 + BAR120, 'F on time at bar 3')
  close(ons[2].time, T0 + pass, 'next pass: C at its own start, bar 1')
  close(r.of('chordOff', END).find(e => e.time > T0 + pass)?.time, T0 + pass + 2 * BAR120, 'and for its whole length')
  // Melody notes keep their M1 start behaviour: the held note is heard from the next pass.
  const notes = r.of('on', END)
  assert.equal(notes.length, 1)
  close(notes[0].time, T0 + pass, 'held melody note waits for the loop')
  assert.equal(r.engine.lateSkipped, 0)
})

test('PR 5: with a count-in, the held chord is struck on the downbeat after the count-in, not during it', () => {
  const r = rig()
  r.engine.play(held(), { fromBar: 1, countIn: true, click: true })
  r.runTo(T0 + 2 * BAR120 + 0.01)
  const ons = r.of('chordOn')
  close(ons[0].time, T0 + BAR120, 'first chord after one count-in bar')
  assert.deepEqual(ons[0].pitches, Cfree)
  assert.ok(r.of('click').filter(e => e.time < T0 + BAR120 - 1e-9).length === 4, 'four count-in clicks first')
})

test('PR 5: starting on a chord boundary or in a gap strikes nothing extra', () => {
  const boundary = rig()
  boundary.engine.play(held(), { fromBar: 2, click: false })
  boundary.runTo(T0 + BAR120 - 1e-6)
  assert.deepEqual(boundary.of('chordOn').filter(e => e.time < T0 + BAR120 - 1e-6).map(e => e.pitches), [Ffree], 'F, at its own start')
  const gap = rig()
  gap.engine.play(song({ chords: [['C', 0, 48], ['F', 144, 48]], loopBars: 4, tempo: 120 }), { fromBar: 1, click: false })
  gap.runTo(T0 + 2 * BAR120 - 1e-6)
  assert.equal(gap.of('chordOn', T0 + 2 * BAR120 - 1e-6).length, 0, 'bars 2–3 are a gap: silence')
  // A chord that ends exactly at the starting bar is not struck.
  const ended = rig()
  ended.engine.play(song({ chords: [['C', 0, 48]], loopBars: 2, tempo: 120 }), { fromBar: 1, click: false })
  ended.runTo(T0 + BAR120 - 1e-6)
  assert.equal(ended.of('chordOn', T0 + BAR120 - 1e-6).length, 0)
})

test('PR 5: chords off at the start, or a voicing that cannot be played, strikes nothing; chords back on returns from the next chord', () => {
  const r = rig()
  r.engine.play(held(), { fromBar: 1, click: false, chords: false })
  r.runTo(T0 + 0.6 * BAR120)
  r.engine.setChords(true)
  r.runTo(T0 + 2 * BAR120 - 1e-6)
  const ons = r.of('chordOn', T0 + 2 * BAR120 - 1e-6)
  assert.deepEqual(ons.map(e => e.pitches), [Ffree], 'the held C is not revived; F plays at bar 3')
  const low = rig()
  low.engine.play(song({ chords: [['C low Drop-2 (unrepresentable)', 0, 96]], loopBars: 2, tempo: 120 }), { fromBar: 1, click: false, proVoicing: true })
  low.runTo(T0 + BAR120 - 1e-6)
  assert.equal(low.of('chordOn').length, 0)
  assert.deepEqual(low.engine.unplayableChords, [1])
  // Chords switched off while the held chord sounds: it is silenced at once.
  const off = rig()
  off.engine.play(held(), { fromBar: 1, click: false })
  off.runTo(T0 + 0.25 * BAR120)
  off.engine.setChords(false)
  assert.equal(off.of('chordsSilence').length, 1)
})

test('PR 5: D1-R40 edits on a chord struck part-way through follow the chord\'s real start and end', () => {
  const start = () => { const r = rig(); r.engine.play(held(), { fromBar: 1, click: false }); r.runTo(T0 + 0.25 * BAR120); return r }
  // Lengthened to 3 bars: its end moves out to the end of bar 3 (it was 2 bars from bar 1).
  const longer = start()
  const longC = setChordLength(deleteChord(held(), 2).composition, 1, 144).composition
  longer.engine.update(longC)
  longer.runTo(T0 + 2 * BAR120 + 0.01)
  close(longer.of('chordOff')[0].time, T0 + 2 * BAR120, 'released at the new end (bar 3 end)')
  // Shortened to 1 bar: its new end (bar 2 start) has passed, so it stops at once.
  const shorter = start()
  shorter.engine.update(setChordLength(held(), 1, 48).composition)
  close(shorter.of('chordOff')[0].time, shorter.now, 'stops at once')
  // Shortened to 1½ bars: it stops at its new end, half-way through bar 2.
  const half = start()
  half.engine.update(setChordLength(held(), 1, 72).composition)
  half.runTo(T0 + BAR120)
  close(half.of('chordOff')[0].time, T0 + 0.5 * BAR120, 'new end measured from the chord\'s real start')
  // Deleted, moved or changed: stops at once.
  for (const [label, edit] of [
    ['deleted', c => deleteChord(c, 1).composition],
    ['moved', c => moveChordTo(c, 1, 12).composition],
    ['changed', c => replaceChord(c, 1, REC.Am).composition],
  ]) {
    const r = start()
    r.engine.update(edit(held()))
    close(r.of('chordOff')[0].time, r.now, `${label}: stops at once`)
  }
})

test('PR 5: the composition and MIDI timing are unchanged by where playback starts', () => {
  const c = held()
  const before = JSON.stringify(c)
  const r = rig()
  r.engine.play(c, { fromBar: 1, click: false })
  r.runTo(T0 + BAR120)
  assert.equal(JSON.stringify(c), before)
  assert.deepEqual(c.harmony.map(h => [h.start, h.length]), [[0, 96], [96, 48]])
})

test('PR 5: neighbouring chords sharing a pitch: the release is booked before the attack on the same tick', () => {
  const r = rig()
  r.engine.play(song({ chords: [['C', 0, 48], ['Am', 48, 48]], loopBars: 2, tempo: 100 }), { click: false })
  r.runTo(T0 + 2 * 48 * spt(100) - 1e-6)
  const at = T0 + 48 * spt(100)
  const sameTick = r.log.filter(e => (e.type === 'chordOff' || e.type === 'chordOn') && Math.abs(e.time - at) < 1e-9)
  assert.deepEqual(sameTick.map(e => e.type), ['chordOff', 'chordOn'])
  assert.deepEqual(sameTick[0].pitches.filter(p => sameTick[1].pitches.includes(p)), [60, 64], 'C4 and E4 released and struck again')
})
