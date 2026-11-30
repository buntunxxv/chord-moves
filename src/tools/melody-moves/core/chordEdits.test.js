// Chord edits and the harmony invariant (M2 PR 2), in plain Node.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addChord, changeBass, changeVoicingChoice, checkChordRecord, checkInvariant, clearHarmony, deleteChord,
  lengthenChord, moveChordBy, moveChordTo, replaceChord, setChordLength, setLoopBars, shortenChord,
} from './index.js'
import { REC, chordsOf, comp, harmony, messages } from './testHelpers.js'

const withChords = (specs, overrides = {}) => comp([], { ...harmony(specs), ...overrides })
const ok = r => { assert.deepEqual(checkInvariant(r.composition), []); return r }

test('a new composition has no harmony; gaps mean no chord', () => {
  const c = comp([])
  assert.deepEqual(c.harmony, [])
  assert.equal(c.nextChordId, 1)
  assert.deepEqual(checkInvariant(c), [])
})

test('add a chord: stored as a copy of the record, ids deterministic', () => {
  const c = withChords([])
  const r = ok(addChord(c, { start: 0, length: 48, record: REC.C }))
  assert.deepEqual(r.newIds, [1])
  assert.deepEqual(chordsOf(r.composition), [['C', 0, 48]])
  assert.deepEqual(r.composition.harmony[0].chord, REC.C)
  assert.notEqual(r.composition.harmony[0].chord, REC.C, 'a copy, sharing nothing with the caller')
  assert.equal(r.composition.nextChordId, 2)
})

test('adding where a chord starts replaces it; a chord sounding through is shortened; the new one ends at the next', () => {
  const c = withChords([['C', 0, 48], ['F', 48, 48], ['G7', 96, 48]])
  const rep = ok(addChord(c, { start: 48, length: 48, record: REC.Am }))
  assert.deepEqual(chordsOf(rep.composition), [['C', 0, 48], ['Am', 48, 48], ['G7', 96, 48]])
  assert.deepEqual(messages(rep), ['Replaced F'])
  const mid = ok(addChord(c, { start: 24, length: 48, record: REC.Dm7 }))
  assert.deepEqual(chordsOf(mid.composition), [['C', 0, 24], ['Dm7', 24, 24], ['F', 48, 48], ['G7', 96, 48]])
  assert.deepEqual(messages(mid), ['C shortened to end where Dm7 starts', 'Dm7 shortened to fit before F'])
})

test('an add that would leave any chord shorter than a crotchet is blocked, and says why', () => {
  const c = withChords([['C', 0, 48], ['F', 48, 48]])
  const early = addChord(c, { start: 6, length: 48, record: REC.Am })
  assert.equal(early.changed, false)
  assert.deepEqual(messages(early), ['C would be shorter than a crotchet'])
  const squeezed = addChord(c, { start: 42, length: 48, record: REC.Am })
  assert.equal(squeezed.changed, false)
  assert.deepEqual(messages(squeezed), ['No room for a chord before F'])
  const atEnd = addChord(withChords([], { loopBars: 1 }), { start: 42, length: 12, record: REC.C })
  assert.deepEqual(messages(atEnd), ['No room for a chord before the loop end'])
  assert.deepEqual(messages(addChord(c, { start: 48 * 4, length: 12, record: REC.C })), ['At the loop end'])
})

test('a new chord longer than the loop is capped at the loop end', () => {
  const r = ok(addChord(withChords([], { loopBars: 1 }), { start: 24, length: 48, record: REC.C }))
  assert.deepEqual(chordsOf(r.composition), [['C', 24, 24]])
  assert.deepEqual(messages(r), ['C shortened to fit the loop end'])
})

test('invalid input is a caller fault and throws; nothing is guessed', () => {
  const c = withChords([])
  assert.throws(() => addChord(c, { start: 1, length: 48, record: REC.C }), /semiquaver grid/)
  assert.throws(() => addChord(c, { start: 0, length: 6, record: REC.C }), /at least 12 ticks/)
  assert.throws(() => addChord(c, { start: 0, length: 48, record: { ...REC.C, status: 'rejected' } }), /Invalid chord record/)
  const noSounding = { ...REC.C, sounding: { free: REC.C.sounding.free } }
  assert.throws(() => addChord(c, { start: 0, length: 48, record: noSounding }), /sounding.pro missing/)
  assert.throws(() => deleteChord(c, 3), /No chord with id 3/)
})

test('record shape: unknown construction stays unknown; a false range flag is refused', () => {
  assert.deepEqual(checkChordRecord(REC['F# · B · F (notes only)']), [])
  const invented = { ...REC['F# · B · F (notes only)'], construction: { ...REC['F# · B · F (notes only)'].construction, rootPc: 6 } }
  assert.match(checkChordRecord(invented).join(), /construction.rootPc must stay unknown/)
  const lying = structuredClone(REC['C low Drop-2 (unrepresentable)'])
  lying.sounding.pro.representable = true
  assert.match(checkChordRecord(lying).join(), /sounding.pro.representable does not match/)
})

test('an imported chord whose Pro voicing is outside the MIDI range is kept, with its limitation (M2 PR 1)', () => {
  const rec = REC['C low Drop-2 (unrepresentable)']
  assert.deepEqual(checkChordRecord(rec), [])
  const r = ok(addChord(withChords([]), { start: 0, length: 48, record: rec }))
  const stored = r.composition.harmony[0].chord
  assert.equal(stored.sounding.pro.representable, false)
  assert.deepEqual(stored.sounding.pro.notes, ['E-2', 'C-1', 'G-1'], 'nothing transposed, removed or substituted')
  assert.equal(stored.limitations.length, 1)
})

test('replace, voicing and bass changes keep the timing and swap the record', () => {
  const c = withChords([['C', 0, 48]])
  assert.deepEqual(messages(ok(replaceChord(c, 1, REC.Am))), ['C is now Am'])
  assert.equal(replaceChord(c, 1, REC.C).changed, false, 'the same record changes nothing')
  const v = ok(changeVoicingChoice(c, 1, REC['C Drop-2']))
  assert.equal(v.composition.harmony[0].chord.stored.voicingChoice, 1)
  assert.equal(changeVoicingChoice(v.composition, 1, REC['C Drop-2']).changed, false)
  assert.throws(() => changeVoicingChoice(c, 1, REC.Am), /keeps the chord and its stored pitches/)
  const b = ok(changeBass(c, 1, REC['C/E']))
  assert.deepEqual(messages(b), ['C is now C/E'])
  assert.throws(() => changeBass(c, 1, REC['Am/G']), /keeps the chord's root and type/)
  const named = withChords([['C#maj7#11 (named import)', 0, 48]])
  assert.throws(() => changeBass(named, 1, REC['C/E']), /keeps the chord's root and type/, 'a named import has no catalogue type to re-base')
})

test('move: clamped in the loop; blocked onto another chord\'s start; shortens a chord it lands inside', () => {
  const c = withChords([['C', 0, 24], ['F', 48, 24]])
  assert.deepEqual(messages(moveChordBy(c, 1, -1, 12)), ['At the loop start'])
  assert.deepEqual(messages(moveChordTo(c, 1, 48)), ['F already starts there'])
  const r = ok(moveChordTo(withChords([['C', 0, 48], ['F', 48, 24]]), 2, 24))
  assert.deepEqual(chordsOf(r.composition), [['C', 0, 24], ['F', 24, 24]])
  assert.deepEqual(messages(r), ['C shortened to end where F starts'])
  const end = ok(moveChordTo(c, 2, 48 * 4))
  assert.deepEqual(chordsOf(end.composition), [['C', 0, 24], ['F', 168, 24]], 'clamped to end at the loop end')
  assert.deepEqual(messages(moveChordTo(end.composition, 2, 48 * 5)), ['At the loop end'])
})

test('length: capped at the next chord and the loop end; never below a crotchet', () => {
  const c = withChords([['C', 0, 24], ['F', 48, 24]])
  const r = ok(setChordLength(c, 1, 96))
  assert.deepEqual(chordsOf(r.composition), [['C', 0, 48], ['F', 48, 24]])
  assert.deepEqual(messages(r), ['Longer stops at F'])
  assert.deepEqual(messages(lengthenChord(r.composition, 1, 12)), ['Already reaches F'])
  const s = ok(shortenChord(c, 1, 12))
  assert.deepEqual(chordsOf(s.composition)[0], ['C', 0, 12])
  assert.deepEqual(messages(shortenChord(s.composition, 1, 3)), ['Already the shortest chord length'])
  const last = ok(lengthenChord(withChords([['C', 0, 24]], { loopBars: 1 }), 1, 12))
  assert.deepEqual(chordsOf(last.composition), [['C', 0, 36]])
})

test('delete and clear', () => {
  const c = withChords([['C', 0, 48], ['F', 48, 48]])
  assert.deepEqual(chordsOf(ok(deleteChord(c, 1)).composition), [['F', 48, 48]])
  assert.deepEqual(messages(ok(clearHarmony(c))), ['Cleared 2 chords'])
  assert.equal(clearHarmony(withChords([])).changed, false)
})

test('loop shortening: chords at or after the new end go; a chord crossing it is trimmed, or removed if under a crotchet would be left', () => {
  const c = withChords([['C', 0, 42], ['F', 42, 48], ['G7', 96, 48]], { loopBars: 4 })
  const r = ok(setLoopBars(c, 1))
  assert.deepEqual(chordsOf(r.composition), [['C', 0, 42]], 'F would keep 6 ticks: removed; G7 starts after the end: removed')
  assert.deepEqual(messages(r), ['Loop is now 1 bar', 'Removed 2 chords at the new loop end: F, G7'])
  const t = ok(setLoopBars(withChords([['C', 0, 24], ['F', 24, 48]], { loopBars: 2 }), 1))
  assert.deepEqual(chordsOf(t.composition), [['C', 0, 24], ['F', 24, 24]])
  assert.match(messages(t).join(' | '), /Shortened F to end at the new loop end/)
  const longer = ok(setLoopBars(c, 8))
  assert.deepEqual(longer.composition.harmony, c.harmony, 'lengthening changes no chord')
})

test('the melody is never changed by a chord edit, and chord edits never change the frame (AP 57)', () => {
  const c = comp([[60, 0, 12], [64, 12, 12]], harmony([['C', 0, 48]]))
  for (const r of [
    addChord(c, { start: 48, length: 48, record: REC.Am }), replaceChord(c, 1, REC.F), deleteChord(c, 1),
    moveChordTo(c, 1, 24), setChordLength(c, 1, 96), clearHarmony(c), changeBass(c, 1, REC['C/E']),
  ]) {
    assert.equal(r.composition.notes, c.notes)
    assert.equal(r.composition.tonalCentre, c.tonalCentre)
  }
})

test('AP 41: chords sound where Chord Moves voices them, below the melody range; the melody range is unchanged', async () => {
  const { PLAYABLE_LOW, PLAYABLE_HIGH } = await import('./constants.js')
  const rec = REC['C7#9 Drop-2']
  assert.equal(Math.min(...rec.sounding.pro.midi), 46, 'B♭2, below C3')
  const r = ok(addChord(withChords([]), { start: 0, length: 48, record: rec }))
  assert.equal(r.changed, true)
  assert.deepEqual([PLAYABLE_LOW, PLAYABLE_HIGH], [48, 96], 'melody range still C3–C7')
})
