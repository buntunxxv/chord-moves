// Editor: one author action = one undo step with every side effect and the
// recorded selection and cursor (D1-R13–R16, R24, R25; AP 79).
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  EDIT_ACTION_TYPES, assertInvariant, canRedo, canUndo, createEditor, cursorBar, dispatch, redo,
  snapshot, undo,
} from './index.js'
import { HISTORY_LIMIT } from './constants.js'
import { comp, C4, D4, E4, G4, A4, notesOf, REC, harmony, chordsOf } from './testHelpers.js'

const editor = (specs, overrides = {}, state = {}) => ({ ...createEditor({ composition: comp(specs, overrides) }), ...state })
const run = (s, ...actions) => actions.reduce((st, a) => dispatch(st, a).state, s)

// One scenario per edit action type, each with side effects where the type
// can have them. Every type in EDIT_ACTION_TYPES must appear here.
const SCENARIOS = {
  place: () => [editor([[D4, 0, 24]], {}, { selection: 1, cursor: 12 }), { type: 'place', tick: 12, pitch: E4 }],
  placeAtCursor: () => [editor([[D4, 0, 12]], {}, { cursor: 0 }), { type: 'placeAtCursor', pitch: G4 }],
  moveBy: () => [editor([[D4, 0, 12], [E4, 18, 6]], {}, { selection: 1 }), { type: 'moveBy', direction: +1 }],
  moveTo: () => [editor([[D4, 0, 24], [E4, 30, 6]], {}, { selection: 2, cursor: 6 }), { type: 'moveTo', start: 12 }],
  pitchSemitone: () => [editor([[D4, 0, 6]], {}, { selection: 1 }), { type: 'pitchSemitone', direction: -1 }],
  pitchStep: () => [editor([[D4, 0, 6]], {}, { selection: 1 }), { type: 'pitchStep', direction: +1 }],
  setPitch: () => [editor([[C4, 0, 6], [C4, 6, 6]], {}, { selection: 1 }), { type: 'setPitch', id: 2, pitch: A4 }],
  longer: () => [editor([[D4, 0, 6], [E4, 9, 6]], {}, { selection: 1 }), { type: 'longer' }],
  shorter: () => [editor([[D4, 0, 12]], {}, { selection: 1 }), { type: 'shorter' }],
  setEnd: () => [editor([[D4, 0, 6], [E4, 15, 6]], {}, { selection: 1 }), { type: 'setEnd', end: 40 }],
  delete: () => [editor([[D4, 6, 6], [E4, 12, 6]], {}, { selection: 1, cursor: 24 }), { type: 'delete' }],
  setLoopBars: () => [editor([[C4, 0, 6], [D4, 42, 12], [E4, 60, 6]], { loopBars: 2 }, { selection: 3, cursor: 72 }), { type: 'setLoopBars', bars: 1 }],
  clear: () => [editor([[C4, 0, 6], [D4, 6, 6]], {}, { selection: 2, cursor: 6 }), { type: 'clear' }],
  setTempo: () => [editor([[C4, 0, 6]]), { type: 'setTempo', bpm: 132 }],
  setFeel: () => [editor([[C4, 0, 6]]), { type: 'setFeel', feel: 'swung-semiquavers' }],
  setHome: () => [editor([[C4, 0, 6]]), { type: 'setHome', pitchClass: 2, frameType: 'minor' }],
  setFrameType: () => [editor([[C4, 0, 6]]), { type: 'setFrameType', frameType: 'major' }],
  applySuggestedCentre: () => [editor([[C4, 0, 6]]), { type: 'applySuggestedCentre', pitchClass: 9, frameType: 'minor-pentatonic' }],
  rhythmPass: () => [editor([[D4, 0, 24], [E4, 36, 6]], { loopBars: 1 }), { type: 'rhythmPass', pitch: C4, taps: [{ start: 12, length: 6 }, { start: 36, length: 6 }] }],
  // Chord edits (M2 PR 2): each scenario has a side effect where the edit can have one.
  addChord: () => [editor([[C4, 0, 6]], harmony([['C', 0, 48]]), { selection: 1 }), { type: 'addChord', start: 24, length: 48, record: REC.G7 }],
  replaceChord: () => [editor([], harmony([['C', 0, 48]])), { type: 'replaceChord', id: 1, record: REC.Am }],
  changeVoicingChoice: () => [editor([], harmony([['C', 0, 48]])), { type: 'changeVoicingChoice', id: 1, record: REC['C Drop-2'] }],
  changeBass: () => [editor([], harmony([['C', 0, 48]])), { type: 'changeBass', id: 1, record: REC['C/E'] }],
  deleteChord: () => [editor([], harmony([['C', 0, 48], ['F', 48, 48]])), { type: 'deleteChord', id: 1 }],
  moveChordTo: () => [editor([], harmony([['C', 0, 48], ['F', 48, 48]])), { type: 'moveChordTo', id: 2, start: 24 }],
  moveChordBy: () => [editor([], harmony([['C', 0, 24], ['F', 48, 24]])), { type: 'moveChordBy', id: 1, direction: 1, step: 12 }],
  setChordLength: () => [editor([], harmony([['C', 0, 24], ['F', 48, 24]])), { type: 'setChordLength', id: 1, length: 96 }],
  chordLonger: () => [editor([], harmony([['C', 0, 24]])), { type: 'chordLonger', id: 1, step: 12 }],
  chordShorter: () => [editor([], harmony([['C', 0, 48]])), { type: 'chordShorter', id: 1, step: 12 }],
  clearHarmony: () => [editor([[C4, 0, 6]], harmony([['C', 0, 48], ['F', 48, 48]])), { type: 'clearHarmony' }],
  // Import (M2 PR 3): replaces harmony, grows the loop and sets the inferred reading in one step.
  importProgression: () => [editor([[C4, 0, 6]], { loopBars: 1, ...harmony([['Am', 0, 48]]) }, { selection: 1 }),
    { type: 'importProgression', entries: ['C', 'F', 'G7', 'C'].map(n => ({ record: REC[n] })), source: { kind: 'current', name: null, savedAt: null, readerVersion: 1 } }],
}

test('every edit action type has an undo/redo scenario', () => {
  assert.deepEqual(Object.keys(SCENARIOS).sort(), [...EDIT_ACTION_TYPES].sort())
})

for (const type of EDIT_ACTION_TYPES) {
  test(`undo/redo, ${type}: undo deep-equals the state before, redo the state after`, () => {
    const [start, action] = SCENARIOS[type]()
    const before = snapshot(start)
    const r = dispatch(start, action)
    assert.equal(r.changed, true, `${type} changes the state in its scenario`)
    assertInvariant(r.state.composition)
    const after = snapshot(r.state)
    assert.notDeepEqual(after, before)
    assert.equal(r.state.past.length, 1, 'exactly one undo step')
    const u = undo(r.state)
    assert.deepEqual(snapshot(u.state), before)
    assertInvariant(u.state.composition)
    const rr = redo(u.state)
    assert.deepEqual(snapshot(rr.state), after)
    assertInvariant(rr.state.composition)
    // and again, so undo of a redo is also exact
    assert.deepEqual(snapshot(undo(rr.state).state), before)
  })
}

test('side effects are part of the one step: undoing a placement restores the shortened note', () => {
  const [s, a] = SCENARIOS.place()
  const r = dispatch(s, a)
  assert.deepEqual(notesOf(r.state.composition), [[D4, 0, 12], [E4, 12, 6]])
  assert.deepEqual(notesOf(undo(r.state).state.composition), [[D4, 0, 24]])
})

test('loop shortening: one undo restores the loop, removed and trimmed notes, selection and cursor', () => {
  const [s, a] = SCENARIOS.setLoopBars()
  const r = dispatch(s, a)
  assert.deepEqual(notesOf(r.state.composition), [[C4, 0, 6], [D4, 42, 6]])
  assert.equal(r.state.selection, null, 'the selected note was removed')
  assert.equal(r.state.cursor, 0, 'a cursor past the new end moves to the last bar left')
  const u = undo(r.state).state
  assert.equal(u.composition.loopBars, 2)
  assert.equal(u.selection, 3)
  assert.equal(u.cursor, 72)
})

// ---------- D1-R24 selection after each action ----------

test('R24: after placing, the new note is selected; a replaced note never takes the selection', () => {
  const s = run(editor([[D4, 0, 6]], {}, { selection: 1 }), { type: 'place', tick: 0, pitch: E4 })
  assert.equal(s.selection, 2)
  assert.deepEqual(notesOf(s.composition), [[E4, 0, 6]])
})

test('R24: after moving or resizing, the same note; after a blocked move it stays where it was', () => {
  let s = editor([[D4, 0, 6], [E4, 12, 6]], {}, { selection: 1 })
  s = run(s, { type: 'moveBy', direction: +1 }, { type: 'longer' })
  assert.equal(s.selection, 1)
  const blocked = dispatch(s, { type: 'moveBy', direction: +1 })
  assert.equal(blocked.changed, false)
  assert.equal(blocked.state, s, 'blocked: same state, no undo step')
  assert.equal(blocked.state.selection, 1)
  assert.deepEqual(blocked.reports.map(r => r.message), ['E4 already starts there'])
})

test('R8/R24: after delete nothing is selected and the cursor sits at the deleted note\'s start', () => {
  const [s, a] = SCENARIOS.delete()
  const r = dispatch(s, a).state
  assert.equal(r.selection, null)
  assert.equal(r.cursor, 6)
})

test('R19: keyboard entry places at the cursor and advances it one step', () => {
  let s = createEditor()
  s = run(s, { type: 'placeAtCursor', pitch: C4 }, { type: 'placeAtCursor', pitch: D4 }, { type: 'setGridStep', step: 12 }, { type: 'placeAtCursor', pitch: E4 })
  assert.deepEqual(notesOf(s.composition), [[C4, 0, 6], [D4, 6, 6], [E4, 12, 12]])
  assert.equal(s.cursor, 24)
  assert.equal(s.selection, 3)
})

// ---------- playback start bar (D1-R23, R38) with the cursor at the loop end ----------

for (const bars of [1, 2, 4, 8]) {
  test(`cursor bar, ${bars}-bar loop: keyboard entry keeps the end cursor, playback starts in the last bar`, () => {
    let s = createEditor({ composition: comp([], { loopBars: bars }) })
    s = run(s, { type: 'setGridStep', step: 12 })
    for (let i = 0; i < bars * 4; i++) s = run(s, { type: 'placeAtCursor', pitch: C4 })
    assert.equal(s.composition.notes.length, bars * 4)
    assert.equal(s.cursor, bars * 48, 'the cursor stays at the exact loop end')
    assert.equal(cursorBar(s), bars - 1, 'playback start bar is the last bar, never a bar that does not exist')
    // One more key does nothing, reports it, and the bar stays valid.
    const more = dispatch(s, { type: 'placeAtCursor', pitch: D4 })
    assert.equal(more.changed, false)
    assert.deepEqual(more.reports.map(r => r.message), ['At the loop end'])
    assert.equal(cursorBar(more.state), bars - 1)
    // Undo of the last entry brings the cursor back inside the last bar.
    const u = undo(s).state
    assert.equal(u.cursor, bars * 48 - 12)
    assert.equal(cursorBar(u), bars - 1)
    // Every cursor position in the loop gives a bar inside the loop.
    for (let t = 0; t <= bars * 48; t += 3) {
      const b = cursorBar({ ...s, cursor: t })
      assert.ok(b >= 0 && b < bars, `tick ${t} -> bar ${b}`)
    }
  })

  test(`cursor bar, ${bars}-bar loop: changing the loop length with the cursor at the end keeps a valid bar`, () => {
    let s = createEditor({ composition: comp([], { loopBars: bars }) })
    s = run(s, { type: 'setGridStep', step: 12 })
    for (let i = 0; i < bars * 4; i++) s = run(s, { type: 'placeAtCursor', pitch: C4 })
    for (const next of [1, 2, 4, 8]) {
      const r = run(s, { type: 'setLoopBars', bars: next })
      assert.ok(r.cursor <= next * 48, `cursor ${r.cursor} within ${next} bars`)
      assert.ok(cursorBar(r) >= 0 && cursorBar(r) < next, `${bars} -> ${next} bars: bar ${cursorBar(r)}`)
      if (next > bars) assert.equal(cursorBar(r), bars, 'after lengthening, playback starts at the first new bar')
    }
  })
}

test('R25: Prev and Next select in time order; with nothing selected, from the cursor', () => {
  let s = editor([[C4, 0, 6], [D4, 12, 6], [E4, 24, 6]], {}, { cursor: 12 })
  assert.equal(run(s, { type: 'selectNext' }).selection, 2)
  assert.equal(run(s, { type: 'selectPrev' }).selection, 1)
  s = run(s, { type: 'select', id: 3 }, { type: 'selectNext' })
  assert.equal(s.selection, 3, 'stays at the last note')
  s = run(s, { type: 'selectPrev' }, { type: 'selectPrev' }, { type: 'selectPrev' })
  assert.equal(s.selection, 1)
  assert.equal(run(s, { type: 'deselect' }).selection, null)
})

test('R14: navigation and grid step are not undo steps; R7: changing the grid step never changes notes', () => {
  const s0 = editor([[C4, 0, 9]])
  const s = run(s0, { type: 'select', id: 1 }, { type: 'setCursor', tick: 24 }, { type: 'setGridStep', step: 3 }, { type: 'setGridStep', step: 12 })
  assert.equal(s.past.length, 0)
  assert.equal(s.composition, s0.composition)
  assert.equal(cursorBar(run(s, { type: 'setCursor', tick: 60 })), 1)
})

test('R14: tempo, feel, frame and intended centre are undoable; grid step is not restored by undo', () => {
  let s = run(createEditor(), { type: 'setTempo', bpm: 100 }, { type: 'setGridStep', step: 3 }, { type: 'setFeel', feel: 'swung-quavers' })
  s = undo(s).state
  assert.equal(s.composition.feel, 'straight')
  assert.equal(s.gridStep, 3, 'grid step untouched by undo')
  s = undo(s).state
  assert.equal(s.composition.tempo, 90)
})

test('R13: an action that changes nothing adds no step', () => {
  const s = editor([[D4, 0, 3]], {}, { selection: 1 })
  for (const a of [{ type: 'shorter' }, { type: 'moveBy', direction: -1 }]) {
    const r = dispatch(s, a)
    assert.equal(r.changed, false)
    assert.equal(r.state.past.length, 0)
  }
  assert.equal(dispatch(createEditor(), { type: 'clear' }).changed, false, 'clear is disabled when empty')
  assert.equal(dispatch(createEditor(), { type: 'longer' }).changed, false, 'nothing selected')
})

test('R16: at least 100 undo steps; a new action after undo clears redo', () => {
  let s = createEditor({ composition: comp([], { loopBars: 8 }) })
  for (let i = 0; i < 120; i++) s = run(s, { type: 'place', tick: i * 3, pitch: C4 + (i % 12) })
  assert.equal(s.past.length, 120)
  assert.ok(HISTORY_LIMIT >= 100)
  for (let i = 0; i < 120; i++) s = undo(s).state
  assert.deepEqual(s.composition.notes, [])
  assert.equal(canUndo(s), false)
  s = redo(redo(s).state).state
  assert.equal(s.composition.notes.length, 2)
  assert.equal(canRedo(s), true)
  s = run(s, { type: 'place', tick: 90, pitch: G4 })
  assert.equal(canRedo(s), false)
})

test('R16: history keeps the newest HISTORY_LIMIT steps', () => {
  let s = createEditor()
  for (let i = 0; i < HISTORY_LIMIT + 5; i++) s = run(s, { type: 'setTempo', bpm: 40 + (i % 2) })
  assert.equal(s.past.length, HISTORY_LIMIT)
})

test('undo and redo report what they did', () => {
  const s = run(createEditor(), { type: 'place', tick: 0, pitch: C4 })
  assert.deepEqual(undo(s).reports.map(r => r.message), ['Undone: place'])
  assert.deepEqual(redo(undo(s).state).reports.map(r => r.message), ['Redone: place'])
  assert.equal(undo(createEditor()).changed, false)
})


// ---------- chord edits as undo steps (M2 PR 2) ----------

test('a chord edit with side effects is one undo step: undo restores every chord exactly', () => {
  const [s, a] = SCENARIOS.addChord()
  const r = dispatch(s, a)
  assert.deepEqual(chordsOf(r.state.composition), [['C', 0, 24], ['G7', 24, 48]], 'C shortened to end where G7 starts')
  assert.equal(r.state.selection, 1, 'the note selection is untouched')
  const u = undo(r.state).state
  assert.deepEqual(u.composition, s.composition, 'the earlier chord and its record come back exactly')
  assert.equal(u.past.length, 0)
})

test('loop shortening trims and removes chords in the same undo step (D1-R9)', () => {
  const s = editor([[C4, 0, 6]], { loopBars: 2, ...harmony([['C', 0, 36], ['F', 36, 48], ['G7', 84, 12]]) })
  const r = dispatch(s, { type: 'setLoopBars', bars: 1 })
  assert.deepEqual(chordsOf(r.state.composition), [['C', 0, 36], ['F', 36, 12]], 'F keeps a crotchet before the new end; G7 is removed')
  assert.deepEqual(undo(r.state).state.composition, s.composition)
})

test('a voicing or bass change stores the resolved record; undo restores the old one without recomputing', () => {
  const s = editor([], harmony([['C', 0, 48]]))
  const v = dispatch(s, { type: 'changeVoicingChoice', id: 1, record: REC['C Drop-2'] }).state
  assert.equal(v.composition.harmony[0].chord.stored.voicingChoice, 1)
  assert.deepEqual(v.composition.harmony[0].chord, REC['C Drop-2'])
  const b = dispatch(v, { type: 'changeBass', id: 1, record: REC['C/E'] }).state
  assert.equal(b.composition.harmony[0].chord.identity.symbol, 'C/E')
  assert.deepEqual(undo(undo(b).state).state.composition.harmony[0].chord, REC.C)
})

test('a chord edit naming a missing chord does nothing and adds no undo step', () => {
  const s = editor([], harmony([['C', 0, 48]]))
  for (const a of [{ type: 'deleteChord', id: 9 }, { type: 'moveChordBy', id: undefined, direction: 1 }]) {
    const r = dispatch(s, a)
    assert.equal(r.changed, false)
    assert.equal(r.state, s)
  }
})
