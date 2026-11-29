// Tonal-centre model (AP 48, 57): three separate values; the working frame
// starts as C major pentatonic and changes only by an explicit author action;
// the first note never becomes home.
import test from 'node:test'
import assert from 'node:assert/strict'
import { STARTING_FRAME, createComposition, createEditor, dispatch, frameStep, inFrame, undo } from './index.js'
import { C4, D4, E4, G4, A4 } from './testHelpers.js'

test('a new melody starts in C major pentatonic, source "starting", with no intended or inferred centre', () => {
  const tc = createComposition().tonalCentre
  assert.deepEqual(tc, { frame: { tonic: 0, type: 'major-pentatonic', source: 'starting' }, intendedCentre: null, inferredCentre: null })
  assert.deepEqual(STARTING_FRAME, tc.frame)
  assert.ok(Object.isFrozen(STARTING_FRAME))
})

test('C major pentatonic is C D E G A', () => {
  const f = STARTING_FRAME
  const inC = [C4, D4, E4, G4, A4]
  for (let p = C4; p < C4 + 12; p++) assert.equal(inFrame(p, f), inC.includes(p), `MIDI ${p}`)
  assert.equal(frameStep(A4, f, +1), C4 + 12)
  assert.equal(frameStep(C4, f, -1), A4 - 12)
})

test('the first note never becomes home, and no edit changes the frame or a centre', () => {
  let s = createEditor()
  for (const a of [
    { type: 'place', tick: 0, pitch: D4 },
    { type: 'place', tick: 12, pitch: A4 },
    { type: 'pitchSemitone', direction: +1 },
    { type: 'moveBy', direction: +1 },
    { type: 'longer' },
    { type: 'setLoopBars', bars: 1 },
    { type: 'rhythmPass', pitch: G4, taps: [{ start: 30, length: 6 }] },
    { type: 'clear' },
  ]) {
    s = dispatch(s, a).state
    assert.deepEqual(s.composition.tonalCentre, createComposition().tonalCentre, a.type)
  }
})

test('only an explicit author action changes the frame or the intended centre; both are undoable', () => {
  let s = dispatch(createEditor(), { type: 'setFrame', tonic: 9, frameType: 'minor-pentatonic' }).state
  assert.deepEqual(s.composition.tonalCentre.frame, { tonic: 9, type: 'minor-pentatonic', source: 'author' })
  s = dispatch(s, { type: 'setIntendedCentre', pitchClass: 9 }).state
  assert.equal(s.composition.tonalCentre.intendedCentre, 9)
  assert.equal(s.composition.tonalCentre.inferredCentre, null, 'the inferred slot is a reading only; nothing in M1 writes it')
  s = undo(undo(s).state).state
  assert.deepEqual(s.composition.tonalCentre, createComposition().tonalCentre)
})

test('choosing C major pentatonic explicitly records the author as its source', () => {
  const s = dispatch(createEditor(), { type: 'setFrame', tonic: 0, frameType: 'major-pentatonic' })
  assert.equal(s.changed, true)
  assert.equal(s.state.composition.tonalCentre.frame.source, 'author')
})

test('frame steps follow the working frame, so they change when the author changes it', () => {
  let s = createEditor()
  s = dispatch(s, { type: 'place', tick: 0, pitch: E4 }).state
  s = dispatch(s, { type: 'setFrame', tonic: 9, frameType: 'minor-pentatonic' }).state // A C D E G
  s = dispatch(s, { type: 'pitchStep', direction: +1 }).state
  assert.equal(s.composition.notes[0].pitch, G4)
  s = dispatch(s, { type: 'setFrame', tonic: 0, frameType: 'major' }).state // C D E F G A B
  s = dispatch(s, { type: 'pitchStep', direction: -1 }).state
  assert.equal(s.composition.notes[0].pitch, G4 - 2)
})
