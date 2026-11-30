// Per-layer chord facts, L1–L7 worked tests, contextual spelling and the
// four groups (M2 PR 2; AC-25, AC-26, AC-28), in plain Node. Records are
// real reader output (chordRecords.fixture.js). The exhaustive run over all
// 425 chords, every bass and voicing is in src/shared/progression/
// harmonyFacts.test.js, which may import the reader.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHORD_LIMITATIONS, bassChoices, chordChoices, chordFacts, chordLimitations, chordNoteNames,
  parseSpelledName, pcOfName, spellMidi,
} from './index.js'
import { REC } from './testHelpers.js'

const C = 0, D = 2, Eb = 3, E = 4, F = 5, Fs = 6, G = 7, Gs = 8, A = 9, Bb = 10, B = 11
const at = (record, pc) => chordFacts(record).pitchClasses[pc]
const ids = record => chordLimitations(record).map(l => l.id)

test('12 pitch classes on every layer for every fixture chord, without failing (AC-25)', () => {
  for (const [name, record] of Object.entries(REC)) {
    const f = chordFacts(record)
    assert.equal(f.pitchClasses.length, 12, name)
    for (const p of f.pitchClasses) {
      assert.equal(typeof p.stored, 'boolean', name)
      assert.equal(typeof p.sounding.free, 'boolean', name)
      assert.equal(typeof p.sounding.pro, 'boolean', name)
      assert.equal(typeof p.isBass, 'boolean', name)
    }
  }
})

test('construction facts: member, spelled interval and spelling as the construction gives them', () => {
  const g7 = chordFacts(REC.G7)
  assert.deepEqual(g7.constructionPcs, [D, F, G, B])
  assert.deepEqual(at(REC.G7, F).construction, { member: true, interval: '7m', spelling: 'F' })
  assert.deepEqual(at(REC.G7, G).construction, { member: true, interval: '1P', spelling: 'G' })
  assert.deepEqual(at(REC.G7, C).construction, { member: false, interval: null, spelling: null })
  assert.equal(at(REC.G7, C).semitonesAboveRoot, 5)
})

test('unknown construction stays unknown: no member, interval or root is invented (AP 128 C)', () => {
  const f = chordFacts(REC['F# · B · F (notes only)'])
  assert.equal(f.constructionKnown, false)
  assert.equal(f.rootPc, null)
  assert.equal(f.omitted, null)
  assert.equal(f.bassInConstruction, null)
  for (const p of f.pitchClasses) {
    assert.deepEqual(p.construction, { member: null, interval: null, spelling: null })
    assert.equal(p.semitonesAboveRoot, null)
  }
  assert.equal(at(REC['F# · B · F (notes only)'], Fs).sounding.free, true, 'the sounding pitches are still known')
  assert.equal(at(REC['F# · B · F (notes only)'], Fs).isBass, true, 'the lowest stored pitch')
})

// ---------- L1–L7 worked tests (AC-26) ----------

test('L1: E over C11 is in neither the construction nor the voicing, and F sounds', () => {
  const e = at(REC.C11, E)
  assert.equal(e.construction.member, false)
  assert.equal(e.sounding.free, false)
  assert.equal(e.sounding.pro, false)
  const f = at(REC.C11, F)
  assert.deepEqual(f.construction, { member: true, interval: '11P', spelling: 'F' })
  assert.equal(f.sounding.free && f.sounding.pro, true)
  assert.deepEqual(ids(REC.C11), ['L1'])
  assert.deepEqual(ids(REC.Cm11), [], 'Cm11 keeps its 3rd: not L1')
})

test('L2: one sounding pitch, two names: the construction spells the chord tone', () => {
  assert.equal(at(REC['C7#9 Drop-2'], Eb).construction.spelling, 'D#')
  assert.equal(at(REC['C7#9 Drop-2'], Eb).construction.interval, '9A')
  assert.equal(at(REC['C7#11'], Fs).construction.spelling, 'F#')
  assert.equal(at(REC.C7b5, Fs).construction.spelling, 'Gb')
  assert.equal(at(REC['C7#5'], Gs).construction.spelling, 'G#')
  for (const k of ['C7#9 Drop-2', 'C7#11', 'C7b5', 'C7#5']) assert.ok(ids(REC[k]).includes('L2'), k)
  assert.ok(!ids(REC.G7).includes('L2'))
})

test('L3: stored spelling differs from the construction; pitches agree, names follow the construction', () => {
  assert.deepEqual(REC['B7#11'].stored.notes.at(-1), 'F5')
  assert.equal(at(REC['B7#11'], F).construction.spelling, 'E#')
  assert.deepEqual(chordNoteNames(REC['B7#11'], 'free'), ['B3', 'D#4', 'F#4', 'A4', 'E#5'])
  assert.deepEqual(REC['B7#11'].sounding.free.midi, [59, 63, 66, 69, 77], 'pitches unchanged')
  assert.deepEqual(chordNoteNames(REC.Cdim7, 'stored'), ['C4', 'Eb4', 'Gb4', 'Bbb4'])
  assert.ok(ids(REC['B7#11']).includes('L3'))
  assert.ok(ids(REC.Cdim7).includes('L3'))
})

test('L4: symmetrical chords keep the root from the symbol', () => {
  assert.equal(chordFacts(REC.Cdim7).rootPc, C)
  assert.equal(chordFacts(REC.Caug).rootPc, C)
  assert.ok(ids(REC.Cdim7).includes('L4'))
  assert.ok(ids(REC.Caug).includes('L4'))
  assert.ok(!ids(REC.G7).includes('L4'))
})

test('L5: D over Cadd9 is in the construction and sounds; D over C is in neither', () => {
  assert.deepEqual(at(REC.Cadd9, D).construction, { member: true, interval: '9M', spelling: 'D' })
  assert.equal(at(REC.Cadd9, D).sounding.free, true)
  assert.equal(at(REC.Cadd9, D).sounding.pro, true)
  assert.equal(at(REC.C, D).construction.member, false)
  assert.equal(at(REC.C, D).sounding.free || at(REC.C, D).sounding.pro, false, 'over C, D would come from the melody alone')
  assert.ok(ids(REC.Cadd9).includes('L5'))
  // A voicing that changes the lowest note: Cadd9 Drop-2 puts G below C for a Pro user.
  assert.equal(at(REC['Cadd9 Drop-2'], G).isLowest.pro, true)
  assert.equal(at(REC['Cadd9 Drop-2'], C).isLowest.free, true)
})

test('L6: types outside the 25 are accepted with construction from the name, or unknown', () => {
  const named = chordFacts(REC['C#maj7#11 (named import)'])
  assert.equal(named.constructionKnown, true)
  assert.deepEqual(chordNoteNames(REC['C#maj7#11 (named import)'], 'stored'), ['C#4', 'E#4', 'G#4', 'B#4', 'F##5'])
  assert.ok(ids(REC['C#maj7#11 (named import)']).includes('L6'))
  assert.ok(ids(REC['F# · B · F (notes only)']).includes('L6'))
})

test('L7: the bass of Am/G is outside the construction and sounds lowest; C/E has a chord tone in the bass', () => {
  const amg = chordFacts(REC['Am/G'])
  assert.deepEqual(amg.bass, { pc: G, source: 'slash' })
  assert.equal(amg.bassInConstruction, false)
  assert.deepEqual(amg.added.free, [G], 'the bass adds a note')
  assert.equal(at(REC['Am/G'], G).isBass, true)
  assert.equal(at(REC['Am/G'], G).isLowest.free, true)
  assert.equal(at(REC['Am/G'], G).construction.member, false)
  assert.match(chordLimitations(REC['Am/G']).find(l => l.id === 'L7').detail, /bass G is outside the construction/)
  const ce = chordFacts(REC['C/E'])
  assert.equal(ce.bassInConstruction, true)
  assert.equal(at(REC['C/E'], E).isBass, true)
  assert.match(chordLimitations(REC['C/E']).find(l => l.id === 'L7').detail, /bass E is a construction tone/)
})

test('the limitations note lists L1–L7, each saying what M2 gives and what is not yet described', () => {
  assert.deepEqual(CHORD_LIMITATIONS.map(l => l.id), ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'])
  for (const l of CHORD_LIMITATIONS) for (const f of ['title', 'example', 'm2', 'notYetDescribed']) assert.ok(l[f], `${l.id}.${f}`)
  const banned = /\b(correct|wrong|best|should|avoid|mistake|error|better)\b/i
  for (const l of CHORD_LIMITATIONS) for (const v of Object.values(l)) assert.doesNotMatch(v, banned, `${l.id}: ${v}`)
  for (const r of Object.values(REC)) for (const l of chordLimitations(r)) assert.doesNotMatch(l.detail, banned)
})

test('an unrepresentable Pro voicing still gives facts, flagged (M2 PR 1)', () => {
  const f = chordFacts(REC['C low Drop-2 (unrepresentable)'])
  assert.deepEqual(f.representable, { free: true, pro: false })
  assert.equal(at(REC['C low Drop-2 (unrepresentable)'], E).sounding.pro, true, 'E-2 still reads as pitch class E')
  assert.equal(at(REC['C low Drop-2 (unrepresentable)'], E).isLowest.pro, true)
  assert.deepEqual(chordNoteNames(REC['C low Drop-2 (unrepresentable)'], 'pro'), ['E-2', 'C-1', 'G-1'], 'kept as Chord Moves gave it')
})

// ---------- spelling helpers ----------

test('spelled names: pitch classes and octaves by letter', () => {
  assert.deepEqual(parseSpelledName('Bbb4'), { letter: 'B', alter: -2, octave: 4 })
  assert.equal(pcOfName('E#'), F)
  assert.equal(pcOfName('Cb'), B)
  assert.equal(pcOfName('F##'), G)
  assert.equal(pcOfName('B♭'), Bb)
  assert.equal(pcOfName('H'), null)
  assert.equal(spellMidi(60, 'B#'), 'B#3')
  assert.equal(spellMidi(59, 'Cb'), 'Cb4')
  assert.equal(spellMidi(77, 'E#'), 'E#5')
  assert.throws(() => spellMidi(60, 'D'), /not MIDI 60/)
})

// ---------- groups and bass choices (AC-28) ----------

test('four groups in order, all 25 types once, m7b5 and dim7 in Group 3; never locked', () => {
  const { groups, roots, bassPitchClasses } = chordChoices()
  assert.deepEqual(groups.map(g => g.id), [1, 2, 3, 4])
  assert.deepEqual(groups.map(g => g.types.length), [2, 5, 5, 13])
  assert.equal(new Set(groups.flatMap(g => g.types.map(t => t.id))).size, 25)
  assert.deepEqual(groups[2].types.map(t => t.id), ['7', 'maj7', 'm7', 'm7b5', 'dim7'])
  assert.equal(roots.length, 17)
  assert.equal(bassPitchClasses.length, 12)
  assert.equal(chordChoices.length, 0, 'takes no state: nothing can hide or lock a group')
  assert.deepEqual(chordChoices(), chordChoices(), 'always the same data')
})

test('bass choices follow Chord Moves\' slash eligibility', () => {
  assert.equal(bassChoices('maj').length, 12)
  assert.equal(bassChoices('m7b5').length, 12)
  assert.deepEqual(bassChoices('dim'), [])
  assert.deepEqual(bassChoices('dim7'), [])
  assert.throws(() => bassChoices('6'), /Unknown chord type/)
})
