// The harness chord lane (M2 PR 5), in Node with real reader records.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addChordAction, bassAction, chordChoices, describeChord, lengthWords, replaceChordAction, roomAt, sameTickJoins,
  sharedPitches, skippedChords, soundingCount, suggestionLine, sustainedAtStart, voicingAction, voicingWords, whereIs,
} from './chordLane.js'
import { FRAME_TYPES, checkInvariant, createEditor, dispatch, setHome } from '../core/index.js'
import { REC, comp, harmony } from '../core/testHelpers.js'

const ok = (c, action) => {
  const r = dispatch(createEditor({ composition: c }), action)
  assert.equal(r.changed, true, JSON.stringify(r.reports))
  assert.deepEqual(checkInvariant(r.state.composition), [])
  return r.state.composition
}

test('positions and lengths are described as notes are', () => {
  assert.equal(whereIs(0), 'bar 1 beat 1')
  assert.equal(whereIs(60), 'bar 2 beat 2')
  assert.equal(whereIs(63), 'bar 2 beat 2 + 1 semiquaver')
  assert.deepEqual([48, 96, 12, 24, 6, 5].map(lengthWords), ['1 bar', '2 bars', '1 beat', '2 beats', '2 semiquavers', '5 ticks'])
})

test('a chord is shown by symbol, start, length and how many notes it sounds for this user', () => {
  const c = comp([], harmony([['C13 Split', 48, 96]]))
  assert.equal(describeChord(c.harmony[0]), 'C13 · bar 2 beat 1 · 2 bars · 6 notes')
  assert.equal(soundingCount(comp([], harmony([['C', 0, 48]])).harmony[0], false), 3, 'a sparse triad')
  const unplayable = comp([], harmony([['C low Drop-2 (unrepresentable)', 0, 48]])).harmony[0]
  assert.match(describeChord(unplayable, { proVoicing: true }), /not played$/)
  assert.match(describeChord(unplayable, { proVoicing: false }), /3 notes$/, 'the free (Close) voicing of the same chord can be played')
})

test('the voicing heard is named, including Close for a Drop-2 chord without Pro', () => {
  const h = comp([], harmony([['C Drop-2', 0, 48]])).harmony[0]
  assert.equal(voicingWords(h, true), 'Drop-2')
  assert.equal(voicingWords(h, false), 'Drop-2 chosen; Close heard (Chord Moves plays Close without Pro)')
  assert.equal(voicingWords(comp([], harmony([['C', 0, 48]])).harmony[0], false), 'Close')
})

test('PR 4 carry-forward: a voicing playback and export leave out is named with its reason', () => {
  const c = comp([], harmony([['C', 0, 48], ['C low Drop-2 (unrepresentable)', 48, 48]]))
  assert.deepEqual(skippedChords(c, { proVoicing: false }), [], 'free: Close is representable')
  const s = skippedChords(c, { proVoicing: true })
  assert.equal(s.length, 1)
  assert.equal(s[0].id, 2)
  assert.match(s[0].message, /^C \(bar 2 beat 1\) is not heard and not exported: /)
  assert.ok(s[0].reason.length > 0)
})

test('PR 4 carry-forward: playback from a bar inside a sustained chord names that chord', () => {
  const c = comp([], { loopBars: 4, ...harmony([['C', 0, 96], ['F', 96, 48]]) })
  assert.deepEqual(sustainedAtStart(c, 0), [])
  const s = sustainedAtStart(c, 1)
  assert.equal(s.length, 1)
  assert.equal(s[0].message, 'Playing from bar 2: C (from bar 1) is struck at the start of bar 2 and held until its end at bar 3 beat 1. A melody note held over this bar is heard from the next pass')
  assert.deepEqual(sustainedAtStart(c, 2), [], 'a chord starting on the bar is heard at once')
})

test('PR 4 carry-forward: pitches shared by the melody and the chord sounding with it (exact pitch)', () => {
  // C4 over C (C4 E4 G4): shared. C5 over C: same pitch class, not the same pitch. E4 after the chord ends: not shared.
  const c = comp([[60, 0, 12], [72, 12, 12], [64, 48, 12]], { loopBars: 2, ...harmony([['C', 0, 48]]) })
  assert.deepEqual(sharedPitches(c).map(s => [s.noteId, s.chordId, s.pitch]), [[1, 1, 60]])
  const drop2 = comp([[52, 0, 12]], harmony([['C Drop-2', 0, 48]]))
  assert.equal(sharedPitches(drop2, { proVoicing: true }).length, 1, 'Pro Drop-2 sounds E3')
  assert.equal(sharedPitches(drop2, { proVoicing: false }).length, 0, 'Close does not')
})

test('PR 4 carry-forward: neighbouring chords that release and strike a pitch on the same tick', () => {
  const c = comp([], { loopBars: 2, ...harmony([['C', 0, 48], ['Am', 48, 48]]) })
  const j = sameTickJoins(c)
  assert.deepEqual(j.map(x => [x.fromSymbol, x.toSymbol, x.tick, x.pitches]), [['C', 'Am', 48, [60, 64]], ['Am', 'C', 0, [60, 64]]])
  assert.equal(j[1].loop, true, 'the loop end joins the last chord to the first')
  const gap = comp([], { loopBars: 4, ...harmony([['C', 0, 36], ['Am', 48, 48]]) })
  assert.deepEqual(sameTickJoins(gap), [], 'a gap means no join')
})

test('room for a new chord: up to a bar, stopping at the next chord and the loop end', () => {
  const c = comp([], { loopBars: 2, ...harmony([['C', 0, 24], ['F', 60, 36]]) })
  assert.equal(roomAt(c, 0), null, 'a chord is there')
  assert.deepEqual(roomAt(c, 24), { start: 24, length: 36 })
  assert.equal(roomAt(c, 96 - 6), null, 'less than a beat before the loop end')
})

test('chord edits from the lane: add, replace, voicing and bass go through the resolver and are undoable', () => {
  let c = comp([], { loopBars: 2 })
  const add = addChordAction(c, 0, { root: 'A', typeId: 'm7' })
  assert.equal(add.ok, true)
  c = ok(c, add.action)
  assert.deepEqual(c.harmony.map(h => [h.chord.identity.symbol, h.start, h.length]), [['Am7', 0, 48]])
  const id = c.harmony[0].id
  c = ok(c, replaceChordAction(c, id, { root: 'D', typeId: '7' }).action)
  assert.equal(c.harmony[0].chord.identity.symbol, 'D7')
  c = ok(c, voicingAction(c, id, 2).action)
  assert.equal(c.harmony[0].chord.stored.voicingChoice, 2)
  c = ok(c, bassAction(c, id, 'F#').action)
  assert.equal(c.harmony[0].chord.identity.symbol, 'D7/F#')
  c = ok(c, bassAction(c, id, 'none').action)
  assert.equal(c.harmony[0].chord.identity.symbol, 'D7')
  assert.equal(addChordAction(c, 0, { root: 'C', typeId: 'maj' }).ok, false, 'no room on top of a chord')
  assert.match(addChordAction(c, 48, { root: 'Q', typeId: 'maj' }).reason, /not one of the chord roots/)
  assert.match(bassAction(comp([], harmony([['F# · B · F (notes only)', 0, 48]])), 1, 'C').reason, /root is not known/)
  assert.equal(replaceChordAction(c, 99, { root: 'C', typeId: 'maj' }).ok, false)
})

test('every one of the four groups is offered, whatever the composition (AP 59)', () => {
  const { groups, roots } = chordChoices()
  assert.equal(groups.length, 4)
  assert.equal(groups.reduce((n, g) => n + g.types.length, 0), 25)
  assert.equal(roots.length, 17)
  for (const g of groups) for (const t of g.types) assert.equal(addChordAction(comp([]), 0, { root: 'C', typeId: t.id }).ok, true, t.id)
})

test('the suggestion line: shown with its reason, applied only by the author', () => {
  const add = (c, names) => names.reduce((acc, n, i) => ok(acc, { type: 'addChord', start: i * 48, length: 48, record: REC[n] }), c)
  const base = setHome(comp([], { loopBars: 4 }), { tonic: 2, type: 'minor' }).composition
  const withChords = add(base, ['C', 'F', 'G7', 'C'])
  assert.equal(suggestionLine(withChords, FRAME_TYPES), null, 'no import, no reading')
  const imported = ok(base, { type: 'importProgression', entries: ['C', 'F', 'G7', 'C'].map(n => ({ record: REC[n] })), source: { kind: 'current', name: null, savedAt: null, readerVersion: 1 } })
  const s = suggestionLine(imported, FRAME_TYPES)
  assert.match(s.text, /^Suggested reading of the imported chords: C Major\. /i)
  assert.equal(s.already, false)
  assert.deepEqual(imported.tonalCentre.frame.tonic, 2, 'the frame is unchanged until the author applies it')
  const applied = ok(imported, s.action)
  assert.deepEqual([applied.tonalCentre.frame.tonic, applied.tonalCentre.frame.type], [0, 'major'])
  assert.equal(suggestionLine(applied, FRAME_TYPES).already, true)
})

test('no word of judgement in anything the lane says', () => {
  const banned = /\b(correct|wrong|best|should|avoid|mistake|error|better|clash)\b/i
  const c = comp([[60, 0, 12]], { loopBars: 2, ...harmony([['C', 0, 96]]) })
  const texts = [
    ...sustainedAtStart(c, 1).map(s => s.message),
    ...skippedChords(comp([], harmony([['C low Drop-2 (unrepresentable)', 0, 48]])), { proVoicing: true }).map(s => s.message),
    describeChord(c.harmony[0]), voicingWords(comp([], harmony([['C Drop-2', 0, 48]])).harmony[0], false),
  ]
  for (const t of texts) assert.doesNotMatch(t, banned, t)
})
