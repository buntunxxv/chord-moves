// MIDI export with chords (M2 PR 4; AP 128 G, AC-17): two independent
// tracks on distinct channels, straight and tick-exact, with the pitches
// each chord sounds for the user. Real reader records.
import test from 'node:test'
import assert from 'node:assert/strict'
import { Midi } from '@tonejs/midi/dist/Midi.js'
import { createComposition, setFeel } from './core/index.js'
import { REC } from './core/testHelpers.js'
import { CHORD_CHANNEL, CHORD_TRACK_NAME, MELODY_CHANNEL, TRACK_NAME, buildMelodyMidiBytes, chordTrackPlan, readMelodyMidi } from './midi.js'

const NAMES = ['C/E', 'Am/G', 'C7#9 Drop-2', 'C13 Split', 'F# · B · F (notes only)', 'C#maj7#11 (named import)']
function song(feel = 'straight') {
  const c = createComposition({
    notes: [{ id: 1, pitch: 60, start: 0, length: 9 }, { id: 2, pitch: 67, start: 15, length: 30 }, { id: 3, pitch: 72, start: 300, length: 84 }],
    nextId: 4,
    loopBars: 8,
    tempo: 112,
    harmony: NAMES.map((n, i) => ({ id: i + 1, start: i * 60, length: i === 5 ? 84 : 42 + (i % 2) * 6, chord: REC[n] })),
    nextChordId: NAMES.length + 1,
  })
  return feel === 'straight' ? c : setFeel(c, feel).composition
}

test('two tracks, Melody on channel 0 and Chords on channel 1', () => {
  const bytes = buildMelodyMidiBytes(song(), { proVoicing: true })
  const midi = new Midi(bytes)
  assert.deepEqual(midi.tracks.map(t => [t.name, t.channel]), [[TRACK_NAME, MELODY_CHANNEL], [CHORD_TRACK_NAME, CHORD_CHANNEL]])
  assert.notEqual(MELODY_CHANNEL, CHORD_CHANNEL)
  assert.equal(midi.header.timeSignatures[0].timeSignature.join('/'), '4/4')
  assert.equal(Math.round(midi.header.tempos[0].bpm), 112)
})

test('round trip: melody notes and chords (pitches, start, length) come back exactly, free and Pro', () => {
  for (const proVoicing of [false, true]) {
    const c = song()
    const back = readMelodyMidi(buildMelodyMidiBytes(c, { proVoicing }))
    assert.deepEqual(back.notes, c.notes.map(n => ({ pitch: n.pitch, start: n.start, length: n.length })))
    assert.deepEqual(back.chords, c.harmony.map(h => ({
      start: h.start, length: h.length,
      pitches: [...h.chord.sounding[proVoicing ? 'pro' : 'free'].midi].sort((a, b) => a - b),
    })))
    assert.deepEqual(back.channels, { melody: 0, chords: 1 })
  }
})

test('the exported chord pitches are the pitches playback sounds (Chord Moves\' voicing for the user)', () => {
  const c = song()
  const pro = readMelodyMidi(buildMelodyMidiBytes(c, { proVoicing: true })).chords
  assert.deepEqual(pro[2].pitches, [...REC['C7#9 Drop-2'].sounding.pro.midi].sort((a, b) => a - b))
  assert.ok(pro[2].pitches[0] < 48, 'below the melody floor, as Chord Moves voices it')
  const free = readMelodyMidi(buildMelodyMidiBytes(c, { proVoicing: false })).chords
  assert.deepEqual(free[3].pitches, [...REC['C13 Split'].sounding.free.midi].sort((a, b) => a - b))
})

test('straight and tick-exact whatever the feel: identical files with swing on or off', () => {
  const straight = buildMelodyMidiBytes(song('straight'), { proVoicing: true })
  for (const feel of ['swung-quavers', 'swung-semiquavers']) {
    assert.deepEqual(buildMelodyMidiBytes(song(feel), { proVoicing: true }), straight, feel)
  }
  const midi = new Midi(straight)
  for (const t of midi.tracks) for (const n of t.notes) assert.equal(n.ticks % 40, 0, 'every tick is a grid tick (480 / 12)')
})

test('a melody without chords exports exactly as M1 did: one track', () => {
  const c = createComposition({ notes: [{ id: 1, pitch: 64, start: 6, length: 6 }], nextId: 2 })
  const midi = new Midi(buildMelodyMidiBytes(c))
  assert.equal(midi.tracks.length, 1)
  assert.equal(midi.tracks[0].name, TRACK_NAME)
  assert.deepEqual(readMelodyMidi(buildMelodyMidiBytes(c)).chords, [])
})

test('chords without a melody: the Melody track is present and empty, the Chords track holds them', () => {
  const c = createComposition({ harmony: [{ id: 1, start: 0, length: 48, chord: REC.C }], nextChordId: 2 })
  const back = readMelodyMidi(buildMelodyMidiBytes(c))
  assert.deepEqual(back.notes, [])
  assert.deepEqual(back.chords, [{ start: 0, length: 48, pitches: [60, 64, 67] }])
})

test('a voicing MIDI cannot represent is left out of the Chords track and named', () => {
  const c = createComposition({ harmony: [{ id: 1, start: 0, length: 48, chord: REC.C }, { id: 2, start: 48, length: 48, chord: REC['C low Drop-2 (unrepresentable)'] }], nextChordId: 3, loopBars: 2 })
  const plan = chordTrackPlan(c, { proVoicing: true })
  assert.equal(plan.chords.length, 1)
  assert.equal(plan.skipped.length, 1)
  assert.equal(plan.skipped[0].id, 2)
  assert.match(plan.skipped[0].reason, /outside the MIDI range/)
  assert.equal(readMelodyMidi(buildMelodyMidiBytes(c, { proVoicing: true })).chords.length, 1)
})
