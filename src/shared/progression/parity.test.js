// Sounding-voicing parity (M2 PR 1; AC-16, AP 70, AP 128 D, AP 130).
//
// Every chord Chord Moves' builder can store -- 25 types x 17 roots, every
// eligible slash bass (and none), voicing choice Close, Drop-2 and Split --
// is built the way Chord Moves builds it, stored as Chord Moves stores it
// (JSON), read back through the shared reader, and compared pitch for pitch
// with Chord Moves' own computePlaybackProgression for a free and a Pro user.
// The resolver must produce the same entry and record as Chord Moves'
// builder. Tone (which Chord Moves plays the note names through) must read
// every sounding note name as the same MIDI pitch the reader reports.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Frequency } from 'tone'
import { CHORD_DATA } from '../../chordData.js'
import { toDataKey } from '../../utils/chordSelectionLookup.js'
import { computePlaybackProgression } from '../../utils/voiceLeading.js'
import { appendSlashSymbol, BASS_NOTE_PITCH_CLASSES, computeSlashNotes, isSlashEligible } from '../../utils/slashChord.js'
import { CHORD_ROOTS, CHORD_TYPES } from '../../tools/melody-moves/core/chordCatalogue.generated.js'
import { readCurrentProgression, readSavedProgressions } from './reader.js'
import { resolveBass, resolveChord, resolveVoicingChoice } from './resolve.js'

// Chord Moves' builder: base symbol, slash bass and stored notes (App.jsx).
function builderEntry(root, type, bass, voicingChoice) {
  const key = toDataKey(root, type.quality, type.extension)
  const eligible = isSlashEligible(type.quality, type.extension)
  const effectiveBass = eligible ? bass : 'none'
  return {
    chord: appendSlashSymbol(`${root}${type.suffix}`, effectiveBass, root),
    notes: computeSlashNotes(CHORD_DATA[key].notes, effectiveBass, root),
    guitarPositionIndex: 0,
    keysPositionIndex: voicingChoice,
  }
}

function* everyBuilderChord() {
  for (const root of CHORD_ROOTS) {
    for (const type of CHORD_TYPES) {
      const basses = type.slashEligible ? ['none', ...BASS_NOTE_PITCH_CLASSES] : ['none']
      for (const bass of basses) {
        for (const v of [0, 1, 2]) yield { root, type, bass, v, entry: builderEntry(root, type, bass, v) }
      }
    }
  }
}

const cases = [...everyBuilderChord()]

test(`reader sounding pitches equal computePlaybackProgression for all ${cases.length} builder chords, free and Pro`, () => {
  // One stored progression holding every case, exactly as Chord Moves writes it.
  const raw = JSON.stringify(cases.map(c => c.entry))
  const read = readCurrentProgression(raw)
  assert.equal(read.status, 'ok')
  assert.equal(read.complete, true)
  assert.equal(read.chords.length, cases.length)
  const free = computePlaybackProgression(cases.map(c => c.entry), false)
  const pro = computePlaybackProgression(cases.map(c => c.entry), true)
  read.chords.forEach((r, i) => {
    const label = `${cases[i].entry.chord} v${cases[i].v}`
    assert.equal(r.identity.kind, 'builder', label)
    assert.deepEqual(r.sounding.free.notes, free[i].notes, `${label} free`)
    assert.deepEqual(r.sounding.pro.notes, pro[i].notes, `${label} Pro`)
    assert.deepEqual(r.stored.notes, cases[i].entry.notes, `${label} stored`)
    assert.equal(r.stored.voicingChoice, cases[i].v)
    // Free users always hear Close: the stored pitches.
    assert.deepEqual(r.sounding.free.notes, cases[i].entry.notes, `${label} free is Close`)
  })
})

test('the resolver builds exactly the entry and record Chord Moves\' builder would', () => {
  for (const c of cases) {
    const bass = c.type.slashEligible ? c.bass : 'none'
    const res = resolveChord({ root: c.root, typeId: c.type.id, bass: bass === 'none' ? null : bass, voicingChoice: c.v })
    assert.ok(res.ok, `${c.entry.chord}: ${res.reason}`)
    assert.equal(res.entry.chord, c.entry.chord)
    assert.deepEqual(res.entry.notes, c.entry.notes)
    assert.equal(res.entry.keysPositionIndex, c.v)
    const [free] = computePlaybackProgression([c.entry], false)
    const [pro] = computePlaybackProgression([c.entry], true)
    assert.deepEqual(res.record.sounding.free.notes, free.notes)
    assert.deepEqual(res.record.sounding.pro.notes, pro.notes)
  }
})

test('voicing and bass edits resolve to Chord Moves\' own result (AP 130)', () => {
  for (const root of ['C', 'F#', 'Bb']) {
    for (const type of CHORD_TYPES) {
      const start = resolveChord({ root, typeId: type.id }).record
      for (const v of [0, 1, 2]) {
        const r = resolveVoicingChoice(start, v)
        assert.ok(r.ok)
        const [pro] = computePlaybackProgression([builderEntry(root, type, 'none', v)], true)
        assert.deepEqual(r.record.sounding.pro.notes, pro.notes, `${root}${type.suffix} v${v}`)
      }
      for (const bass of BASS_NOTE_PITCH_CLASSES) {
        const r = resolveBass(start, bass)
        if (!type.slashEligible) { assert.equal(r.ok, false); continue }
        assert.ok(r.ok, r.reason)
        assert.deepEqual(r.entry, builderEntry(root, type, bass, 0))
      }
      // Back to no bass.
      const slashed = type.slashEligible ? resolveBass(start, 'E').record : start
      const back = resolveBass(slashed, null)
      assert.ok(back.ok)
      assert.deepEqual(back.entry.notes, CHORD_DATA[toDataKey(root, type.quality, type.extension)].notes)
    }
  }
})

test('saved progressions read the same as the current progression', () => {
  const chords = cases.slice(0, 300).map(c => c.entry)
  const saved = readSavedProgressions(JSON.stringify([{ name: 'All of them', chords, savedAt: '2026-11-30T12:00:00.000Z' }]))
  const current = readCurrentProgression(JSON.stringify(chords))
  assert.equal(saved.progressions.length, 1)
  assert.deepEqual(saved.progressions[0].chords, current.chords)
})

test('Tone reads every sounding note name as the MIDI pitch the reader reports', () => {
  const read = readCurrentProgression(JSON.stringify(cases.map(c => c.entry)))
  const names = new Map()
  for (const r of read.chords) {
    for (const layer of [r.sounding.free, r.sounding.pro, r.stored]) {
      layer.notes.forEach((n, i) => names.set(n, layer.midi[i]))
    }
  }
  assert.ok(names.size > 50)
  for (const [name, midi] of names) assert.equal(Frequency(name).toMidi(), midi, name)
})

test('observed sounding range of the builder chords (a record, not a validation limit: AP 128 D)', () => {
  const read = readCurrentProgression(JSON.stringify(cases.map(c => c.entry)))
  let lo = 127
  let hi = 0
  for (const r of read.chords) {
    for (const m of [...r.sounding.free.midi, ...r.sounding.pro.midi]) { lo = Math.min(lo, m); hi = Math.max(hi, m) }
  }
  assert.equal(lo, 43, 'G2')
  assert.equal(hi, 82, 'B♭5')
})
