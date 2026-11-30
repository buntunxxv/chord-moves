// Shared progression reader: kinds, loose imports, malformed data and
// read-only access (M2 PR 1; AP 43, AP 128 C and D, AP 129).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CHORD_DATA } from '../../chordData.js'
import { DIATONIC_CHORDS } from '../../diatonicChords.js'
import { PROGRESSION_TEMPLATES } from '../../progressionTemplates.js'
import { computePlaybackProgression } from '../../utils/voiceLeading.js'
import {
  READER_VERSION, STORAGE_KEYS, readChordMovesStorage, readCurrentProgression, readEntry, readSavedProgressions,
} from './reader.js'
import { resolveBass, resolveChord, resolveVoicingChoice } from './resolve.js'

const entry = (chord, notes, extra = {}) => ({ chord, notes, guitarPositionIndex: 0, keysPositionIndex: 0, ...extra })
const UNKNOWN = { known: false, source: null, root: null, rootPc: null, typeId: null, tonalType: null, intervals: null, spelling: null, pcs: null }

test('reader output carries its version', () => {
  assert.equal(READER_VERSION, 1)
  assert.equal(readCurrentProgression('[]').readerVersion, 1)
  assert.equal(readSavedProgressions('[]').readerVersion, 1)
})

test('builder chords: symbol, template key and slash forms', () => {
  const c = readEntry(entry('Cmaj7', CHORD_DATA.Cmaj7.notes))
  assert.equal(c.identity.kind, 'builder')
  assert.equal(c.construction.source, 'catalogue')
  assert.equal(c.construction.typeId, 'maj7')
  assert.deepEqual(c.construction.spelling, ['C', 'E', 'G', 'B'])

  // Templates store the CHORD_DATA key itself.
  const t = readEntry({ chord: 'A minor', notes: CHORD_DATA['A minor'].notes, degree: 'vi' })
  assert.equal(t.identity.kind, 'builder')
  assert.equal(t.identity.catalogueSymbol, 'Am')
  assert.equal(t.stored.voicingChoice, 0)

  const s = readEntry(entry('Am/G', ['G3', 'A3', 'C4', 'E4']))
  assert.equal(s.identity.kind, 'builder')
  assert.deepEqual(s.identity.bass, { name: 'G', pc: 7 })
  assert.equal(s.identity.catalogueSymbol, 'Am/G')
  assert.deepEqual(s.construction.pcs, [0, 4, 9], 'construction is the chord above the bass (L7)')
  assert.ok(!s.construction.pcs.includes(7), 'G is outside the construction')
  assert.ok(s.stored.pcs.includes(7), 'and sounds')
})

// The shape resolveTemplate (src/utils/resolveTemplate.js) stores. That file
// uses extensionless imports, so plain Node cannot load it; this mirrors it.
function resolveTemplate(template, root, mode) {
  const table = DIATONIC_CHORDS[`${root} ${mode}`]
  if (!table || template.mode !== mode) return null
  const entries = []
  for (const degree of template.degrees) {
    let key = table[degree]
    if (!key && mode === 'minor' && degree === 'V') {
      const m = table.v?.match(/^([A-G][#b]?)/)
      if (m) key = `${m[1]}7`
    }
    if (!key || !CHORD_DATA[key]) return null
    entries.push({ chord: key, notes: CHORD_DATA[key].notes, degree })
  }
  return entries
}

test('every template in every key reads as builder chords with Chord Moves\' sounding pitches', () => {
  const roots = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B']
  let n = 0
  for (const t of PROGRESSION_TEMPLATES) {
    for (const root of roots) {
      const entries = resolveTemplate(t, root, t.mode)
      if (!entries) continue
      const read = readCurrentProgression(JSON.stringify(entries))
      assert.equal(read.complete, true)
      read.chords.forEach((r, i) => {
        assert.equal(r.identity.kind, 'builder', entries[i].chord)
        assert.deepEqual(r.sounding.pro.notes, computePlaybackProgression([entries[i]], true)[0].notes)
      })
      n++
    }
  }
  assert.ok(n >= 50, `${n} template progressions read`)
})

test('named loose chords (Identify, MIDI import): construction from Tonal; bass kept apart', () => {
  // A builder type with a bass, from MIDI import, is still a builder chord.
  const b = readEntry(entry('Cmaj7/E', ['E3', 'C4', 'G4', 'B4']))
  assert.equal(b.identity.kind, 'builder')
  assert.deepEqual(b.identity.bass, { name: 'E', pc: 4 })

  // Chord.detect's alternative identity for C/E: not one of the 25.
  const r = readEntry(entry('Em#5/C', ['C3', 'E3', 'G3', 'C4']))
  assert.equal(r.identity.kind, 'named')
  assert.equal(r.construction.source, 'tonal')
  assert.equal(r.construction.root, 'E')
  assert.deepEqual(r.construction.spelling, ['E', 'G', 'B#'])
  assert.deepEqual(r.identity.bass, { name: 'C', pc: 0 })

  // Types Chord Moves names but does not store (mM7, madd9, aug7; L6).
  for (const [sym, notes] of [['CmM7', ['C4', 'Eb4', 'G4', 'B4']], ['Cmadd9', ['C4', 'Eb4', 'G4', 'D5']], ['Caug7', ['C4', 'E4', 'G#4', 'Bb4']]]) {
    const n = readEntry(entry(sym, notes))
    assert.equal(n.identity.kind, 'named', sym)
    assert.equal(n.construction.typeId, null)
    assert.equal(n.identity.catalogueKey, null)
  }
})

test('C#maj7#11 is named: not one of the 25, Tonal spells it', () => {
  const r = readEntry(entry('C#maj7#11', ['C#4', 'E#4', 'G#4', 'B#4', 'F##5']))
  assert.equal(r.identity.kind, 'named')
  assert.equal(r.construction.source, 'tonal')
  assert.equal(r.construction.root, 'C#')
  assert.equal(r.construction.typeId, null, 'no catalogue type is invented')
  assert.deepEqual(r.construction.spelling, ['C#', 'E#', 'G#', 'B#', 'F##'])
  assert.deepEqual(r.stored.midi, [61, 65, 68, 72, 79])
})

test('observed chords: pitches kept, construction unknown and never invented (AP 128 C)', () => {
  const list = readEntry(entry('F# · B · F', ['F#3', 'B3', 'F4']))
  assert.equal(list.status, 'ok')
  assert.equal(list.identity.kind, 'observed')
  assert.equal(list.identity.bass, null)
  assert.deepEqual(list.construction, UNKNOWN)
  assert.deepEqual(list.stored.midi, [54, 59, 65])
  assert.deepEqual(list.sounding.free.midi, [54, 59, 65])

  const unparsed = readEntry(entry('Badd#11', ['B3', 'D#4', 'F#4', 'F4']))
  assert.equal(unparsed.identity.kind, 'observed')
  assert.deepEqual(unparsed.construction, UNKNOWN)
  assert.equal(unparsed.identity.symbol, 'Badd#11', 'the name is kept as written')

  const badBass = readEntry(entry('C/Q', ['C4', 'E4', 'G4']))
  assert.equal(badBass.identity.kind, 'observed')
  assert.match(badBass.identity.note, /not a note name/)
})

test('loose imports outside the catalogue range keep their exact pitches (AP 128 D)', () => {
  const low = readEntry(entry('C', ['C1', 'E1', 'G1']))
  assert.deepEqual(low.stored.midi, [24, 28, 31])
  assert.deepEqual(low.sounding.pro.midi, [24, 28, 31])
  const high = readEntry(entry('F # · A', ['F#7', 'A7']))
  assert.deepEqual(high.stored.midi, [102, 105])
})

test('a loose chord plays the voicing choice exactly as Chord Moves would', () => {
  const e = entry('Cmaj7/E', ['E3', 'C4', 'G4', 'B4'], { keysPositionIndex: 1 })
  const r = readEntry(e)
  assert.deepEqual(r.sounding.pro.notes, computePlaybackProgression([e], true)[0].notes)
  assert.deepEqual(r.sounding.free.notes, e.notes)
})

test('malformed entries are rejected with reasons, never guessed at', () => {
  const bad = [
    null, 7, 'C', [], {},
    { chord: '', notes: ['C4'] },
    { chord: 'C', notes: [] },
    { chord: 'C', notes: 'C4 E4 G4' },
    { chord: 'C', notes: ['C4', 'H4'] },
    { chord: 'C', notes: ['C', 'E', 'G'] }, // no octave
    { chord: 'C', notes: ['C4', 'E4', 'G11'] }, // beyond MIDI
    { chord: 'C', notes: ['C4', 4, 'G4'] },
    { chord: 'C', notes: ['C4'], keysPositionIndex: '1' },
    { chord: 'C', notes: ['C4'], keysPositionIndex: -1 },
    { chord: 'C', notes: ['C4'], keysPositionIndex: 1.5 },
  ]
  for (const b of bad) {
    const r = readEntry(b)
    assert.equal(r.status, 'rejected', JSON.stringify(b))
    assert.ok(r.reasons.length > 0)
    assert.equal(r.identity, undefined, 'nothing is built from a rejected entry')
  }
})

test('a progression with a rejected entry is incomplete, and lists it', () => {
  const raw = JSON.stringify([entry('C', CHORD_DATA['C major'].notes), { chord: 'G', notes: ['G4', 'Z4'] }, entry('Am', CHORD_DATA['A minor'].notes)])
  const r = readCurrentProgression(raw)
  assert.equal(r.status, 'ok')
  assert.equal(r.complete, false)
  assert.equal(r.count, 3)
  assert.equal(r.chords.length, 2)
  assert.deepEqual(r.rejected.map(x => x.index), [1])
  assert.deepEqual(r.chords.map(x => x.index), [0, 2], 'positions are kept, so nothing shifts silently')
})

test('unreadable or wrongly shaped stored values are rejected; empty is empty', () => {
  assert.equal(readCurrentProgression(null).status, 'empty')
  assert.equal(readCurrentProgression('{not json').status, 'rejected')
  assert.equal(readCurrentProgression('{"chord":"C"}').status, 'rejected')
  assert.equal(readCurrentProgression('[]').status, 'ok')
  assert.equal(readSavedProgressions(null).status, 'empty')
  assert.equal(readSavedProgressions('nope').status, 'rejected')
  assert.equal(readSavedProgressions('{}').status, 'rejected')
  const s = readSavedProgressions(JSON.stringify([
    { name: 'Good', chords: [entry('C', CHORD_DATA['C major'].notes)], savedAt: '2026-11-30T10:00:00.000Z' },
    { name: 7, chords: [] },
    { name: 'No chords' },
    'text',
  ]))
  assert.equal(s.progressions.length, 1)
  assert.equal(s.progressions[0].name, 'Good')
  assert.deepEqual(s.rejected.map(r => r.index), [1, 2, 3])
})

test('unknown extra fields and Chord Moves-only fields are tolerated and ignored', () => {
  const r = readEntry(entry('G7', CHORD_DATA.G7.notes, { frets: [3, 2, 0, 0, 0, 1], degree: 'V', future: { x: 1 } }))
  assert.equal(r.status, 'ok')
  assert.equal(r.identity.kind, 'builder')
})

test('read-only: the storage reader gets a getter only, reads the two keys and nothing else', () => {
  const store = new Map([
    [STORAGE_KEYS.current, JSON.stringify([entry('C', CHORD_DATA['C major'].notes)])],
    [STORAGE_KEYS.saved, JSON.stringify([{ name: 'S', chords: [entry('Dm7', CHORD_DATA.Dm7.notes)], savedAt: 1 }])],
  ])
  const before = JSON.stringify([...store])
  const asked = []
  const out = readChordMovesStorage(key => { asked.push(key); return store.get(key) ?? null })
  assert.deepEqual(asked, ['chordMovesProgression', 'chordMovesSavedProgressions'])
  assert.equal(JSON.stringify([...store]), before, 'storage byte-identical after reading')
  assert.equal(out.current.chords.length, 1)
  assert.equal(out.saved.progressions[0].chords[0].identity.catalogueKey, 'Dm7')
})

test('a storage read that throws is reported, not treated as empty', () => {
  const out = readChordMovesStorage(() => { throw new Error('blocked') })
  assert.equal(out.current.status, 'rejected')
  assert.equal(out.saved.status, 'rejected')
})

test('reading never mutates the parsed entries', () => {
  const e = Object.freeze({ ...entry('C/E', ['E3', 'G3', 'C4']), notes: Object.freeze(['E3', 'G3', 'C4']) })
  const r = readEntry(e)
  assert.equal(r.status, 'ok')
})

test('resolver: unknown inputs make the edit unavailable, with a reason (AP 130)', () => {
  const observed = readEntry(entry('F# · B · F', ['F#3', 'B3', 'F4']))
  const r1 = resolveBass(observed, 'C')
  assert.equal(r1.ok, false)
  assert.match(r1.reason, /root is not known/)
  const named = readEntry(entry('C#maj7#11', ['C#4', 'E#4', 'G#4', 'B#4', 'F##5']))
  assert.equal(resolveBass(named, 'C').ok, false)
  // A voicing choice can change on any accepted chord, as in Chord Moves.
  assert.equal(resolveVoicingChoice(observed, 1).ok, true)
  // Imported pitches that differ from the builder's are never replaced by a bass change.
  const midiImported = readEntry(entry('C', ['C3', 'G3', 'E4']))
  assert.equal(midiImported.identity.kind, 'builder')
  const r2 = resolveBass(midiImported, 'E')
  assert.equal(r2.ok, false)
  assert.match(r2.reason, /differ/)
  // Invalid requests.
  assert.equal(resolveChord({ root: 'H', typeId: 'maj' }).ok, false)
  assert.equal(resolveChord({ root: 'C', typeId: '6' }).ok, false, 'L6: 6 is not among the 25')
  assert.equal(resolveChord({ root: 'C', typeId: 'dim7', bass: 'E' }).ok, false, 'dim7 has no slash bass')
  assert.equal(resolveChord({ root: 'C', typeId: 'maj', bass: 'Db' }).ok, false, 'bass choices are Chord Moves\' 12')
  assert.equal(resolveChord({ root: 'C', typeId: 'maj', voicingChoice: 3 }).ok, false)
})

// ---------- sounding pitches checked against the MIDI range after the voicing ----------
// Loose imports near MIDI 0 and 127. Stored pitches are valid, but Chord
// Moves' own voicing functions (unchanged) can move a note outside the range.
// The record is kept, the notes are exactly Chord Moves', and the voicing is
// reported as a limitation: nothing transposed, removed or substituted.

const asChordMoves = (e, pro) => computePlaybackProgression([e], pro)[0].notes

test('Drop-2 near MIDI 0: the dropped note falls below 0; reported, not altered', () => {
  const e = entry('C', ['C-1', 'E-1', 'G-1'], { keysPositionIndex: 1 })
  const r = readEntry(e)
  assert.equal(r.status, 'ok', 'the chord is kept')
  assert.deepEqual(r.stored.midi, [0, 4, 7], 'stored pitches untouched')
  assert.deepEqual(r.sounding.free.notes, e.notes)
  assert.equal(r.sounding.free.representable, true, 'free plays Close: in range')
  assert.deepEqual(r.sounding.pro.notes, asChordMoves(e, true), 'exactly what Chord Moves produces')
  assert.deepEqual(r.sounding.pro.notes, ['E-2', 'C-1', 'G-1'])
  assert.equal(r.sounding.pro.representable, false)
  assert.equal(r.sounding.pro.voicing, 'Drop-2')
  assert.deepEqual(r.sounding.pro.outOfRange, [{ index: 0, note: 'E-2' }])
  assert.deepEqual(r.sounding.pro.midi, [null, 0, 7])
  assert.equal(r.limitations.length, 1)
  assert.match(r.limitations[0], /^Drop-2 \(Pro\) gives E-2, outside the MIDI range \(0 to 127\)/)
})

test('Drop-2 on a seventh chord at MIDI 0', () => {
  const e = entry('C7', ['C-1', 'E-1', 'G-1', 'Bb-1'], { keysPositionIndex: 1 })
  const r = readEntry(e)
  assert.deepEqual(r.sounding.pro.notes, asChordMoves(e, true))
  assert.deepEqual(r.sounding.pro.outOfRange, [{ index: 0, note: 'G-2' }])
  assert.equal(r.sounding.free.representable, true)
})

test('Drop-2 on a slash chord near MIDI 127: the bass protection lifts a note above 127', () => {
  const e = entry('C/E', ['E9', 'G9', 'C9'], { keysPositionIndex: 1 })
  const r = readEntry(e)
  assert.equal(r.status, 'ok')
  assert.deepEqual(r.stored.midi, [124, 127, 120])
  assert.deepEqual(r.sounding.pro.notes, asChordMoves(e, true))
  assert.deepEqual(r.sounding.pro.outOfRange, [{ index: 2, note: 'C10' }])
  assert.equal(r.sounding.free.representable, true)
  assert.match(r.limitations[0], /^Drop-2 \(Pro\) gives C10/)
})

test('Drop-2 that stays in range at the top (MIDI 127 itself) has no limitation', () => {
  const e = entry('G/B', ['B8', 'D9', 'G9'], { keysPositionIndex: 1 })
  const r = readEntry(e)
  assert.deepEqual(r.sounding.pro.midi, [119, 122, 127])
  assert.equal(r.sounding.pro.representable, true)
  assert.deepEqual(r.limitations, [])
})

test('Split near MIDI 127: upper notes lifted clear of the bass go above 127', () => {
  const e = entry('G', ['G9', 'C9', 'D9'], { keysPositionIndex: 2 })
  const r = readEntry(e)
  assert.deepEqual(r.sounding.pro.notes, asChordMoves(e, true))
  assert.deepEqual(r.sounding.pro.notes, ['G8', 'C10', 'D10'])
  assert.deepEqual(r.sounding.pro.outOfRange, [{ index: 1, note: 'C10' }, { index: 2, note: 'D10' }])
  assert.equal(r.sounding.pro.voicing, 'Split')
  assert.match(r.limitations[0], /^Split \(Pro\) gives C10, D10/)
})

test('Split near MIDI 0 lifts into range: no limitation', () => {
  const e = entry('C', ['C-1', 'E-1', 'G-1'], { keysPositionIndex: 2 })
  const r = readEntry(e)
  assert.deepEqual(r.sounding.pro.notes, asChordMoves(e, true))
  assert.deepEqual(r.sounding.pro.midi, [48, 64, 67])
  assert.deepEqual(r.limitations, [])
})

test('Close at the extremes is always representable (stored pitches are checked on reading)', () => {
  for (const notes of [['C-1', 'E-1', 'G-1'], ['C9', 'E9', 'G9']]) {
    const r = readEntry(entry('C', notes))
    assert.equal(r.sounding.free.representable, true)
    assert.equal(r.sounding.pro.representable, true)
    assert.deepEqual(r.limitations, [])
  }
})

test('a progression with a limited voicing stays complete: every chord is kept and valid', () => {
  const list = [entry('C', ['C4', 'E4', 'G4']), entry('C', ['C-1', 'E-1', 'G-1'], { keysPositionIndex: 1 })]
  const p = readCurrentProgression(JSON.stringify(list))
  assert.equal(p.complete, true)
  assert.equal(p.chords.length, 2)
  assert.equal(p.chords[1].limitations.length, 1)
  assert.deepEqual(p.chords[1].stored.notes, ['C-1', 'E-1', 'G-1'])
})

test('resolver: a voicing choice that cannot be represented is refused with the limitation; nothing changes', () => {
  const r = readEntry(entry('C', ['C-1', 'E-1', 'G-1']))
  const drop2 = resolveVoicingChoice(r, 1)
  assert.equal(drop2.ok, false)
  assert.match(drop2.reason, /^Drop-2 \(Pro\) gives E-2, outside the MIDI range/)
  assert.deepEqual(r.stored.notes, ['C-1', 'E-1', 'G-1'], 'the record is unchanged')
  const split = resolveVoicingChoice(r, 2)
  assert.equal(split.ok, true, 'Split is representable here')
  assert.deepEqual(split.record.sounding.pro.midi, [48, 64, 67])
  const high = readEntry(entry('G', ['G9', 'C9', 'D9']))
  assert.match(resolveVoicingChoice(high, 2).reason, /^Split \(Pro\) gives C10, D10/)
  assert.equal(resolveVoicingChoice(high, 1).ok, true)
})

test('Chord Moves\' voicing functions are used as they are: the reader never alters their output', () => {
  const cases = [
    entry('C', ['C-1', 'E-1', 'G-1'], { keysPositionIndex: 1 }),
    entry('C/E', ['E9', 'G9', 'C9'], { keysPositionIndex: 1 }),
    entry('G', ['G9', 'C9', 'D9'], { keysPositionIndex: 2 }),
  ]
  for (const e of cases) {
    const r = readEntry(e)
    assert.deepEqual(r.sounding.free.notes, asChordMoves(e, false))
    assert.deepEqual(r.sounding.pro.notes, asChordMoves(e, true))
    assert.equal(r.sounding.pro.notes.length, e.notes.length, 'no note removed')
  }
})
