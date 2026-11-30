// AC-25 exhaustively (M2 PR 2): for all 25 types × 17 roots, every slash
// bass Chord Moves allows (and none), and every voicing choice, the core's
// per-layer facts for all 12 pitch classes agree with the reader's record,
// checked independently here from the record's own MIDI numbers and Tonal
// pitch classes. The core accepts every record into a composition, and its
// chord spelling never changes a pitch (L3).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Note } from 'tonal'
import { resolveChord } from './resolve.js'
import { readEntry } from './reader.js'
import { BASS_PITCH_CLASSES, CHORD_ROOTS, CHORD_TYPES } from '../../tools/melody-moves/core/chordCatalogue.generated.js'
import { addChord, checkInvariant, chordFacts, chordLimitations, chordNoteNames, createComposition } from '../../tools/melody-moves/core/index.js'

const pc = m => ((m % 12) + 12) % 12

function* allRecords() {
  for (const root of CHORD_ROOTS) {
    for (const type of CHORD_TYPES) {
      const basses = [null, ...(type.slashEligible ? BASS_PITCH_CLASSES : [])]
      for (const bass of basses) {
        for (const voicingChoice of [0, 1, 2]) {
          const r = resolveChord({ root, typeId: type.id, bass, voicingChoice })
          assert.ok(r.ok, `${root} ${type.id} /${bass} v${voicingChoice}: ${r.reason}`)
          yield { label: `${r.record.identity.symbol} v${voicingChoice}`, record: r.record }
        }
      }
    }
  }
}

test('AC-25: per-layer facts for 12 pitch classes agree with the reader for every builder chord, bass and voicing', () => {
  let count = 0
  const empty = createComposition({ loopBars: 1 })
  for (const { label, record } of allRecords()) {
    count++
    const f = chordFacts(record)
    const k = record.construction
    const constructionPcs = new Set(k.spelling.map(n => Note.chroma(n)))
    const stored = new Set(record.stored.midi.map(pc))
    const free = new Set(record.sounding.free.midi.map(pc))
    const pro = new Set(record.sounding.pro.midi.map(pc))
    const bass = record.identity.bass ? record.identity.bass.pc : pc(Math.min(...record.stored.midi))
    const lowFree = pc(Math.min(...record.sounding.free.midi))
    const lowPro = pc(Math.min(...record.sounding.pro.midi))
    for (let p = 0; p < 12; p++) {
      const x = f.pitchClasses[p]
      assert.equal(x.construction.member, constructionPcs.has(p), `${label} pc ${p} construction`)
      if (x.construction.member) {
        const i = k.spelling.findIndex(n => Note.chroma(n) === p)
        assert.equal(x.construction.spelling, k.spelling[i], `${label} pc ${p} spelling`)
        assert.equal(x.construction.interval, k.intervals[i], `${label} pc ${p} interval`)
      }
      assert.equal(x.stored, stored.has(p), `${label} pc ${p} stored`)
      assert.equal(x.sounding.free, free.has(p), `${label} pc ${p} free`)
      assert.equal(x.sounding.pro, pro.has(p), `${label} pc ${p} pro`)
      assert.equal(x.isBass, p === bass, `${label} pc ${p} bass`)
      assert.equal(x.isLowest.free, p === lowFree, `${label} pc ${p} lowest free`)
      assert.equal(x.isLowest.pro, p === lowPro, `${label} pc ${p} lowest pro`)
      assert.equal(x.semitonesAboveRoot, (p - k.rootPc + 12) % 12)
    }
    // Spelling changes names only: every spelled name is the same MIDI pitch.
    for (const layer of ['stored', 'free', 'pro']) {
      const names = chordNoteNames(record, layer)
      const midi = layer === 'stored' ? record.stored.midi : record.sounding[layer].midi
      assert.deepEqual(names.map(n => Note.midi(n)), midi, `${label} ${layer} spelling keeps pitches`)
    }
    chordLimitations(record) // never fails
    const added = addChord(empty, { start: 0, length: 48, record })
    assert.equal(added.changed, true, label)
    assert.deepEqual(checkInvariant(added.composition), [], label)
  }
  assert.equal(count, 14739, 'every builder chord, eligible bass and voicing choice')
})

test('AC-25 and AC-28: loose imports of any kind give facts on all four layers and are accepted', () => {
  const entries = [
    { chord: 'Badd#11', notes: ['B3', 'D#4', 'F#4', 'F4'] },
    { chord: 'F# · B · F', notes: ['F#3', 'B3', 'F4'] },
    { chord: 'Cmaj7/E', notes: ['E3', 'C4', 'G4', 'B4'], keysPositionIndex: 1 },
    { chord: 'C#maj7#11', notes: ['C#4', 'F4', 'G#4', 'C5', 'G5'] },
    { chord: 'CmM7', notes: ['C4', 'Eb4', 'G4', 'B4'] },
    { chord: 'C7sus4', notes: ['C4', 'F4', 'G4', 'Bb4'], keysPositionIndex: 2 },
    { chord: 'C', notes: ['C-1', 'E-1', 'G-1'], keysPositionIndex: 1 },
    { chord: 'C/E', notes: ['E9', 'G9', 'C9'], keysPositionIndex: 1 },
  ]
  for (const e of entries) {
    const record = readEntry({ guitarPositionIndex: 0, keysPositionIndex: 0, ...e })
    assert.equal(record.status, 'ok', e.chord)
    const f = chordFacts(record)
    assert.equal(f.pitchClasses.length, 12)
    const stored = new Set(record.stored.midi.map(pc))
    for (const x of f.pitchClasses) assert.equal(x.stored, stored.has(x.pc), `${e.chord} pc ${x.pc}`)
    const added = addChord(createComposition({ loopBars: 1 }), { start: 0, length: 48, record })
    assert.equal(added.changed, true, `${e.chord} accepted`)
  }
})
