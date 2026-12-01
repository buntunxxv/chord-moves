// Importing chords (M2 PR 3; Decision E; AC-16, AC-23c, AC-28), in plain
// Node with real reader records (chordRecords.fixture.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applySuggestedCentre, checkInvariant, createComposition, createEditor, dispatch, importProgression, planImport,
  readKeyFromChords, setHome, undo,
} from './index.js'
import { C4, E4, G4, REC, chordsOf, comp, harmony, messages } from './testHelpers.js'

const CURRENT = Object.freeze({ kind: 'current', name: null, savedAt: null, readerVersion: 1 })
const SAVED = Object.freeze({ kind: 'saved', name: 'Verse', savedAt: '2026-11-30T10:00:00.000Z', readerVersion: 1 })
const entries = names => names.map(n => (n === null ? { record: null, reasons: ['note 1 ("Q9") is not a playable note'], symbol: 'Q' } : { record: REC[n] }))
const ok = r => { assert.deepEqual(checkInvariant(r.composition), []); return r }

test('one bar per chord from bar 1; the loop grows to the smallest of 1, 2, 4 or 8 that holds them', () => {
  const c = comp([], { loopBars: 1 })
  const r = ok(importProgression(c, { entries: entries(['C', 'F', 'G7']), source: CURRENT }))
  assert.deepEqual(chordsOf(r.composition), [['C', 0, 48], ['F', 48, 48], ['G7', 96, 48]])
  assert.equal(r.composition.loopBars, 4)
  for (const [n, bars] of [[1, 1], [2, 2], [3, 4], [5, 8], [8, 8]]) {
    const names = Array.from({ length: n }, (_, i) => ['C', 'F', 'G7', 'Am'][i % 4])
    assert.equal(importProgression(comp([], { loopBars: 1 }), { entries: entries(names), source: CURRENT }).composition.loopBars, bars, `${n} chords`)
  }
})

test('the loop never shrinks', () => {
  const r = ok(importProgression(comp([], { loopBars: 8 }), { entries: entries(['C', 'F']), source: CURRENT }))
  assert.equal(r.composition.loopBars, 8)
})

test('melody notes, tempo and feel are never changed', () => {
  const c = comp([[C4, 0, 12], [E4, 60, 12], [G4, 180, 6]], { loopBars: 4, tempo: 132, feel: 'swung-quavers' })
  const r = ok(importProgression(c, { entries: entries(['C', 'F', 'G7', 'C']), source: CURRENT }))
  assert.equal(r.composition.notes, c.notes)
  assert.equal(r.composition.tempo, 132)
  assert.equal(r.composition.feel, 'swung-quavers')
})

test('existing harmony is replaced in one undo step; undo restores it and the loop exactly', () => {
  const s = { ...createEditor({ composition: comp([[C4, 0, 6]], { loopBars: 1, ...harmony([['Am', 0, 48]]) }) }), selection: 1 }
  const r = dispatch(s, { type: 'importProgression', entries: entries(['C', 'F', 'G7', 'C']), source: CURRENT })
  assert.equal(r.changed, true)
  assert.deepEqual(chordsOf(r.state.composition), [['C', 0, 48], ['F', 48, 48], ['G7', 96, 48], ['C', 144, 48]])
  assert.ok(messages(r).includes('Replaced the chord already here'))
  assert.equal(r.state.selection, 1, 'the note selection is kept')
  assert.equal(r.state.past.length, 1, 'one undo step')
  assert.deepEqual(undo(r.state).state.composition, s.composition)
  assert.equal(planImport(s.composition, { entries: entries(['C']) }).replaces.length, 1, 'the confirmation can name how many chords go')
})

test('more than 8 chords: the author picks 8 consecutive ones; the rest are named as not imported', () => {
  const names = ['C', 'F', 'G7', 'Am', 'Dm7', 'G7', 'C', 'F', 'G7', 'C']
  const r = ok(importProgression(comp([]), { entries: entries(names), start: 2, source: SAVED }))
  assert.deepEqual(chordsOf(r.composition).map(c => c[0]), ['G7', 'Am', 'Dm7', 'G7', 'C', 'F', 'G7', 'C'])
  assert.equal(r.composition.loopBars, 8)
  assert.deepEqual(r.composition.importInfo.window, { start: 2, count: 8, total: 10 })
  assert.deepEqual(r.composition.importInfo.notImported, [
    { index: 0, symbol: 'C', reason: 'outside the 8 chords chosen' },
    { index: 1, symbol: 'F', reason: 'outside the 8 chords chosen' },
  ])
  assert.match(messages(r).join(' | '), /Not imported: C \(outside the 8 chords chosen\), F \(outside the 8 chords chosen\)/)
  assert.throws(() => importProgression(comp([]), { entries: entries(names), start: 3, source: SAVED }), /0 to 2, not 3/)
  assert.throws(() => importProgression(comp([]), { entries: entries(['C']), start: 1, source: SAVED }), /0 to 0, not 1/)
})

test('an entry the reader could not accept keeps its bar empty and is named, with the reason', () => {
  const r = ok(importProgression(comp([]), { entries: entries(['C', null, 'G7']), source: CURRENT }))
  assert.deepEqual(chordsOf(r.composition), [['C', 0, 48], ['G7', 96, 48]], 'G7 keeps its place in bar 3')
  assert.deepEqual(r.composition.importInfo.notImported, [{ index: 1, symbol: 'Q', reason: 'note 1 ("Q9") is not a playable note' }])
  const damaged = { record: { ...REC.F, stored: { ...REC.F.stored, midi: [1, 2, 3] } } }
  const d = importProgression(comp([]), { entries: [{ record: REC.C }, damaged], source: CURRENT })
  assert.equal(d.composition.harmony.length, 1, 'a record that fails the check is never imported')
  assert.match(d.composition.importInfo.notImported[0].reason, /stored: F3 is MIDI 53, not 1/)
})

test('nothing to import changes nothing and says why', () => {
  assert.deepEqual(messages(importProgression(comp([]), { entries: [], source: CURRENT })), ['Nothing to import: the progression is empty'])
  assert.deepEqual(messages(importProgression(comp([]), { entries: entries([null]), source: CURRENT })), ['Nothing to import: none of these chords could be read'])
  assert.equal(importProgression(comp([]), { entries: [], source: CURRENT }).changed, false)
})

test('import metadata: source, name, date and reader version', () => {
  const r = ok(importProgression(comp([]), { entries: entries(['C', 'F']), source: SAVED }))
  assert.deepEqual(r.composition.importInfo, {
    source: 'saved', name: 'Verse', savedAt: '2026-11-30T10:00:00.000Z', readerVersion: 1,
    window: { start: 0, count: 2, total: 2 }, notImported: [],
  })
  assert.throws(() => importProgression(comp([]), { entries: entries(['C']), source: { kind: 'saved', readerVersion: 1 } }), /saved progression is imported by name/)
  assert.throws(() => importProgression(comp([]), { entries: entries(['C']), source: { kind: 'current' } }), /reader version/)
})

test('any imported chord is accepted: named, notes-only and unrepresentable-voicing imports (AC-28)', () => {
  const r = ok(importProgression(comp([]), { entries: entries(['C#maj7#11 (named import)', 'F# · B · F (notes only)', 'C low Drop-2 (unrepresentable)']), source: CURRENT }))
  assert.equal(r.composition.harmony.length, 3)
  assert.equal(r.composition.harmony[2].chord.sounding.pro.representable, false, 'kept with its limitation')
})

// ---------- tonal centre (AP 57, AC-23c) ----------

test('AC-23c: with an author frame set, importing chords in another key leaves the frame and intended centre unchanged', () => {
  const authored = setHome(createComposition(), { tonic: 2, type: 'minor' }).composition
  const r = ok(importProgression(authored, { entries: entries(['C', 'F', 'G7', 'C']), source: CURRENT }))
  assert.deepEqual(r.composition.tonalCentre.frame, authored.tonalCentre.frame)
  assert.equal(r.composition.tonalCentre.intendedCentre, 2)
  assert.equal(r.composition.tonalCentre.inferredCentre, 0, 'the reading is stored as the inferred centre')
  assert.equal(r.composition.tonalCentre.inferredReading.type, 'major')
  assert.equal(r.composition.tonalCentre.inferredReading.source, 'import')
  assert.match(messages(r).join(' | '), /Suggested reading: C major\. .*Your frame is unchanged\./)
})

test('the starting frame stays the starting frame after an import; applying the reading is the author\'s own action', () => {
  const r = ok(importProgression(createComposition(), { entries: entries(['Am', 'Dm7', 'G7', 'C']), source: CURRENT }))
  assert.deepEqual(r.composition.tonalCentre.frame, { tonic: 0, type: 'major-pentatonic', source: 'starting' })
  assert.equal(r.composition.tonalCentre.intendedCentre, null)
  const reading = r.composition.tonalCentre.inferredReading
  const applied = ok(applySuggestedCentre(r.composition, { tonic: reading.tonic, type: reading.type }))
  assert.deepEqual(applied.composition.tonalCentre.frame, { tonic: reading.tonic, type: reading.type, source: 'author' })
  assert.equal(applied.composition.tonalCentre.intendedCentre, reading.tonic)
  assert.deepEqual(applied.composition.tonalCentre.inferredReading, reading, 'the reading itself is left as it was')
})

test('key reading: fit first, then the home chord at the ends; ties are stable', () => {
  const read = names => readKeyFromChords(names.map(n => ({ record: REC[n], length: 48 })))
  assert.deepEqual([read(['C', 'F', 'G7', 'C']).tonic, read(['C', 'F', 'G7', 'C']).type], [0, 'major'])
  const am = read(['Am', 'F', 'C', 'G7'])
  assert.deepEqual([am.tonic, am.type], [9, 'minor'], 'starts on Am: A minor over its relative C major')
  assert.match(am.reason, /starts on its home chord/)
  assert.match(read(['C', 'F', 'G7', 'C']).reason, /^A reading of the imported chords: 4 of 4 chords sit inside C major; the progression starts and ends on its home chord$/)
  assert.deepEqual(read(['C', 'F', 'G7', 'C']), read(['C', 'F', 'G7', 'C']), 'deterministic')
  assert.equal(readKeyFromChords([]), null)
  const notes = read(['F# · B · F (notes only)'])
  assert.ok(notes && Number.isInteger(notes.tonic), 'a notes-only chord is read from its stored pitches')
  const banned = /\b(correct|wrong|best|should|avoid|mistake|error|better)\b/i
  for (const names of [['C', 'F', 'G7', 'C'], ['Am', 'F', 'C', 'G7'], ['C11'], ['Cdim7', 'Caug']]) assert.doesNotMatch(read(names).reason, banned)
})
