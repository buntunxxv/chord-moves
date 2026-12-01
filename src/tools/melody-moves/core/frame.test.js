// Tonal-centre model (AP 48, 57; Product Specification sections 4 and 5).
// The working frame is home + frame type. Choosing a home, or applying a
// suggested centre, sets the working frame's home and the intended centre
// together in one undoable action. A frame-type change touches neither the
// home nor the intended centre. The inferred centre is a reading that no
// edit writes. The first note never becomes home.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  STARTING_FRAME, applySuggestedCentre, checkInvariant, createComposition, createEditor, dispatch,
  frameStep, inFrame, redo, setFrameType, setHome, snapshot, undo,
} from './index.js'
import { C4, D4, E4, G4, A4 } from './testHelpers.js'

const tcOf = s => s.composition.tonalCentre
const STARTING_TC = createComposition().tonalCentre

test('a new melody starts in C major pentatonic, source "starting", with no intended or inferred centre', () => {
  assert.deepEqual(STARTING_TC, { frame: { tonic: 0, type: 'major-pentatonic', source: 'starting' }, intendedCentre: null, inferredCentre: null, inferredReading: null })
  assert.deepEqual(STARTING_FRAME, STARTING_TC.frame)
  assert.ok(Object.isFrozen(STARTING_FRAME))
})

test('C major pentatonic is C D E G A', () => {
  const f = STARTING_FRAME
  const inC = [C4, D4, E4, G4, A4]
  for (let p = C4; p < C4 + 12; p++) assert.equal(inFrame(p, f), inC.includes(p), `MIDI ${p}`)
  assert.equal(frameStep(A4, f, +1), C4 + 12)
  assert.equal(frameStep(C4, f, -1), A4 - 12)
})

test('the first note never becomes home, and no note or loop edit changes the tonal centre', () => {
  let s = createEditor()
  for (const a of [
    { type: 'place', tick: 0, pitch: D4 },
    { type: 'place', tick: 12, pitch: A4 },
    { type: 'pitchSemitone', direction: +1 },
    { type: 'moveBy', direction: +1 },
    { type: 'longer' },
    { type: 'setLoopBars', bars: 1 },
    { type: 'rhythmPass', pitch: G4, taps: [{ start: 30, length: 6 }] },
    { type: 'setTempo', bpm: 120 },
    { type: 'setFeel', feel: 'swung-quavers' },
    { type: 'clear' },
  ]) {
    s = dispatch(s, a).state
    assert.deepEqual(tcOf(s), STARTING_TC, a.type)
  }
})

// ---------- choosing a home ----------

test('choosing a home sets the working frame\'s home and the intended centre together, keeping the frame type', () => {
  const r = setHome(createComposition(), { tonic: 7 })
  assert.equal(r.changed, true)
  assert.deepEqual(r.composition.tonalCentre, {
    frame: { tonic: 7, type: 'major-pentatonic', source: 'author' },
    intendedCentre: 7,
    inferredCentre: null,
    inferredReading: null,
  })
  assert.deepEqual(r.reports.map(x => x.message), ['Home is now G, major pentatonic'])
})

test('home and frame type can be chosen in one action', () => {
  const r = setHome(createComposition(), { tonic: 9, type: 'minor-pentatonic' })
  assert.deepEqual(r.composition.tonalCentre.frame, { tonic: 9, type: 'minor-pentatonic', source: 'author' })
  assert.equal(r.composition.tonalCentre.intendedCentre, 9)
})

test('choosing C as home explicitly is an author decision, distinct from the starting frame', () => {
  const r = setHome(createComposition(), { tonic: 0 })
  assert.equal(r.changed, true)
  assert.deepEqual(r.composition.tonalCentre.frame, { tonic: 0, type: 'major-pentatonic', source: 'author' })
  assert.equal(r.composition.tonalCentre.intendedCentre, 0)
  assert.equal(setHome(r.composition, { tonic: 0 }).changed, false, 'choosing the same home again changes nothing')
})

test('choosing a home is one undoable action: undo restores frame and intended centre together', () => {
  const s0 = createEditor()
  const r = dispatch(s0, { type: 'setHome', pitchClass: 2, frameType: 'minor' })
  assert.equal(r.state.past.length, 1)
  assert.deepEqual(tcOf(r.state), { frame: { tonic: 2, type: 'minor', source: 'author' }, intendedCentre: 2, inferredCentre: null, inferredReading: null })
  const u = undo(r.state).state
  assert.deepEqual(snapshot(u), snapshot(s0))
  assert.deepEqual(tcOf(redo(u).state), tcOf(r.state))
})

// ---------- applying a suggested centre ----------

test('applying a suggested centre sets the frame and intended centre in one action, recorded as the author\'s', () => {
  const base = setHome(createComposition(), { tonic: 0, type: 'major' }).composition
  const withReading = { ...base, tonalCentre: { ...base.tonalCentre, inferredCentre: 9 } } // as M3 would set it
  const r = applySuggestedCentre(withReading, { tonic: 9, type: 'minor' })
  assert.deepEqual(r.composition.tonalCentre, {
    frame: { tonic: 9, type: 'minor', source: 'author' },
    intendedCentre: 9,
    inferredCentre: 9,
    inferredReading: null,
  })
  assert.deepEqual(checkInvariant(r.composition), [])
})

test('applying a suggestion leaves the inferred reading as it was', () => {
  const c = { ...createComposition(), tonalCentre: { ...createComposition().tonalCentre, inferredCentre: 4 } }
  const r = applySuggestedCentre(c, { tonic: 9, type: 'minor-pentatonic' })
  assert.equal(r.composition.tonalCentre.inferredCentre, 4)
})

test('applying a suggestion is one undoable action', () => {
  const s0 = createEditor()
  const r = dispatch(s0, { type: 'applySuggestedCentre', pitchClass: 9, frameType: 'minor-pentatonic' })
  assert.equal(r.state.past.length, 1)
  assert.equal(r.state.past[0].label, 'apply suggested home')
  assert.deepEqual(snapshot(undo(r.state).state), snapshot(s0))
})

// ---------- frame type only ----------

test('a frame-type change keeps the home and the intended centre', () => {
  const homed = setHome(createComposition(), { tonic: 7 }).composition
  const r = setFrameType(homed, 'major')
  assert.deepEqual(r.composition.tonalCentre, { frame: { tonic: 7, type: 'major', source: 'author' }, intendedCentre: 7, inferredCentre: null, inferredReading: null })
  assert.deepEqual(r.reports.map(x => x.message), ['Frame is now G major'])
})

test('a frame-type change with no home chosen keeps C as home and sets no intended centre', () => {
  const r = setFrameType(createComposition(), 'minor-pentatonic')
  assert.deepEqual(r.composition.tonalCentre, { frame: { tonic: 0, type: 'minor-pentatonic', source: 'author' }, intendedCentre: null, inferredCentre: null, inferredReading: null })
  assert.deepEqual(checkInvariant(r.composition), [])
})

test('a frame-type change never touches the inferred reading, and is one undoable action', () => {
  const s0 = createEditor()
  const r = dispatch(s0, { type: 'setFrameType', frameType: 'major' })
  assert.equal(r.state.past.length, 1)
  assert.equal(tcOf(r.state).inferredCentre, null)
  assert.deepEqual(snapshot(undo(r.state).state), snapshot(s0))
  assert.equal(setFrameType(r.state.composition, 'major').changed, false, 'same type again changes nothing')
})

// ---------- the distinction holds ----------

test('the invariant rejects an intended centre that differs from the working frame\'s home, and an altered starting frame', () => {
  const c = createComposition()
  const split = { ...c, tonalCentre: { ...c.tonalCentre, frame: { tonic: 0, type: 'major', source: 'author' }, intendedCentre: 7 } }
  assert.match(checkInvariant(split).join(), /intended centre differs/)
  const fakeStart = { ...c, tonalCentre: { ...c.tonalCentre, intendedCentre: 0 } }
  assert.match(checkInvariant(fakeStart).join(), /starting frame/)
})

test('invalid input is refused', () => {
  assert.throws(() => setHome(createComposition(), { tonic: 12 }), /Invalid home/)
  assert.throws(() => setHome(createComposition(), { tonic: 2, type: 'dorian' }), /Unknown frame type/)
  assert.throws(() => setFrameType(createComposition(), 'blues'), /Unknown frame type/)
  assert.throws(() => applySuggestedCentre(createComposition(), { tonic: -1, type: 'major' }), /Invalid suggested home/)
})

test('frame steps follow the working frame, so they change when the author changes it', () => {
  let s = createEditor()
  s = dispatch(s, { type: 'place', tick: 0, pitch: E4 }).state
  s = dispatch(s, { type: 'setHome', pitchClass: 9, frameType: 'minor-pentatonic' }).state // A C D E G
  s = dispatch(s, { type: 'pitchStep', direction: +1 }).state
  assert.equal(s.composition.notes[0].pitch, G4)
  s = dispatch(s, { type: 'setHome', pitchClass: 0, frameType: 'major' }).state // C D E F G A B
  s = dispatch(s, { type: 'pitchStep', direction: -1 }).state
  assert.equal(s.composition.notes[0].pitch, G4 - 2)
})
