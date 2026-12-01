// Editor state and full-state undo/redo (D1-R13–R16, R24, R25; AP 79).
//
// Editor state:
//   composition  the melody (composition.js)
//   selection    the selected note's id, or null (one at a time, D1-R24)
//   cursor       a tick on the ruler (D1-R23); playback starts from its bar
//   gridStep     3, 6 or 12 (D1-R7); not undoable (D1-R14)
//   past, future the undo and redo stacks
//
// One author action is one dispatch and, if it changes anything, exactly one
// undo step holding two full snapshots: { composition, selection, cursor }
// before and after. Undo puts back the "before" snapshot whole, so every side
// effect (notes shortened, replaced or removed, the loop length, tempo,
// feel, frame, intended centre) and the recorded selection and cursor come
// back together (D1-R15). Redo puts back "after". A new action after undo
// clears redo. Actions that change nothing (boundary stops, blocked moves)
// add no step. Navigation (select, cursor, grid step) is never a step.
//
// A whole drag is one action: the harness (PR 4) dispatches moveTo / setEnd
// once on release, and nothing for a cancelled drag (D1-R13).
import { DEFAULT_GRID_STEP, GRID_STEP_VALUES, HISTORY_LIMIT, MIN_NOTE_TICKS, TICKS_PER_BAR } from './constants.js'
import { createComposition, findNote, loopEnd } from './composition.js'
import * as edits from './edits.js'
import * as chordEdits from './chordEdits.js'
import { importProgression } from './importHarmony.js'

export function createEditor({ composition = createComposition(), gridStep = DEFAULT_GRID_STEP } = {}) {
  return { composition, selection: null, cursor: 0, gridStep, past: [], future: [] }
}

// The part of the state that undo restores and the tests compare.
export function snapshot(state) {
  return { composition: state.composition, selection: state.selection, cursor: state.cursor }
}

export const canUndo = state => state.past.length > 0
export const canRedo = state => state.future.length > 0
// The bar playback starts from (D1-R23, R38). Keyboard entry may leave the
// cursor exactly at the loop end (D1-R19), which is not inside any bar; the
// playback start bar is then the last bar, so it is always 0..loopBars-1.
export const cursorBar = state => Math.min(Math.floor(state.cursor / TICKS_PER_BAR), state.composition.loopBars - 1)

// Actions that are undoable edits. Each maps to an edit and to the selection
// and cursor that follow it (D1-R24, R8).
const EDITS = {
  place: (s, a) => {
    const r = edits.placeNote(s.composition, { tick: a.tick, pitch: a.pitch, length: s.gridStep })
    return { ...r, selection: r.newIds?.[0] ?? s.selection, label: 'place' }
  },
  // Keyboard entry (D1-R19): place at the cursor, then advance one step.
  placeAtCursor: (s, a) => {
    const L = loopEnd(s.composition)
    if (s.cursor >= L) return { ...noChange(s, [{ kind: 'boundary', message: 'At the loop end', noteId: null }]) }
    const r = edits.placeNote(s.composition, { tick: s.cursor, pitch: a.pitch, length: s.gridStep })
    return { ...r, selection: r.newIds[0], cursor: Math.min(s.cursor + s.gridStep, L), label: 'place' }
  },
  moveBy: (s, a) => onSelected(s, a, id => ({ ...edits.moveNoteBy(s.composition, id, a.direction, s.gridStep), label: 'move' })),
  moveTo: (s, a) => onSelected(s, a, id => ({ ...edits.moveNoteTo(s.composition, id, a.start), label: 'move' })),
  pitchSemitone: (s, a) => onSelected(s, a, id => ({ ...edits.movePitch(s.composition, id, { semitones: a.direction }), label: 'pitch' })),
  pitchStep: (s, a) => onSelected(s, a, id => ({ ...edits.movePitch(s.composition, id, { frameSteps: a.direction }), label: 'pitch' })),
  setPitch: (s, a) => onSelected(s, a, id => ({ ...edits.setNotePitch(s.composition, id, a.pitch), label: 'give pitch' })),
  longer: (s, a) => onSelected(s, a, id => ({ ...edits.lengthenNote(s.composition, id, s.gridStep), label: 'longer' })),
  shorter: (s, a) => onSelected(s, a, id => ({ ...edits.shortenNote(s.composition, id, s.gridStep), label: 'shorter' })),
  setEnd: (s, a) => onSelected(s, a, id => ({ ...edits.setNoteEnd(s.composition, id, a.end, s.gridStep), label: 'length' })),
  delete: (s, a) => onSelected(s, a, id => {
    const start = findNote(s.composition, id).start
    return { ...edits.deleteNote(s.composition, id), selection: null, cursor: start, label: 'delete' }
  }),
  setLoopBars: (s, a) => {
    const r = edits.setLoopBars(s.composition, a.bars)
    const L = loopEnd(r.composition)
    const selection = s.selection !== null && findNote(r.composition, s.selection) ? s.selection : null
    // A cursor past the new end moves to the start of the last bar left.
    const cursor = s.cursor >= L ? L - TICKS_PER_BAR : s.cursor
    return { ...r, selection, cursor, label: 'loop length' }
  },
  clear: s => ({ ...edits.clearNotes(s.composition), selection: null, label: 'clear melody' }),
  setTempo: (s, a) => ({ ...edits.setTempo(s.composition, a.bpm), label: 'tempo' }),
  setFeel: (s, a) => ({ ...edits.setFeel(s.composition, a.feel), label: 'feel' }),
  setHome: (s, a) => ({ ...edits.setHome(s.composition, { tonic: a.pitchClass, type: a.frameType }), label: 'home note' }),
  setFrameType: (s, a) => ({ ...edits.setFrameType(s.composition, a.frameType), label: 'frame type' }),
  applySuggestedCentre: (s, a) => ({ ...edits.applySuggestedCentre(s.composition, { tonic: a.pitchClass, type: a.frameType }), label: 'apply suggested home' }),
  // Chord edits (M2 PR 2). Each acts on action.id and takes any resolved
  // record as plain data; the note selection is left as it is.
  addChord: (s, a) => ({ ...chordEdits.addChord(s.composition, { start: a.start, length: a.length, record: a.record }), label: 'add chord' }),
  replaceChord: (s, a) => onChord(s, a, () => ({ ...chordEdits.replaceChord(s.composition, a.id, a.record), label: 'change chord' })),
  changeVoicingChoice: (s, a) => onChord(s, a, () => ({ ...chordEdits.changeVoicingChoice(s.composition, a.id, a.record), label: 'chord voicing' })),
  changeBass: (s, a) => onChord(s, a, () => ({ ...chordEdits.changeBass(s.composition, a.id, a.record), label: 'chord bass' })),
  deleteChord: (s, a) => onChord(s, a, () => ({ ...chordEdits.deleteChord(s.composition, a.id), label: 'delete chord' })),
  moveChordTo: (s, a) => onChord(s, a, () => ({ ...chordEdits.moveChordTo(s.composition, a.id, a.start), label: 'move chord' })),
  moveChordBy: (s, a) => onChord(s, a, () => ({ ...chordEdits.moveChordBy(s.composition, a.id, a.direction, a.step ?? s.gridStep), label: 'move chord' })),
  setChordLength: (s, a) => onChord(s, a, () => ({ ...chordEdits.setChordLength(s.composition, a.id, a.length), label: 'chord length' })),
  chordLonger: (s, a) => onChord(s, a, () => ({ ...chordEdits.lengthenChord(s.composition, a.id, a.step ?? s.gridStep), label: 'chord longer' })),
  chordShorter: (s, a) => onChord(s, a, () => ({ ...chordEdits.shortenChord(s.composition, a.id, a.step ?? s.gridStep), label: 'chord shorter' })),
  clearHarmony: s => ({ ...chordEdits.clearHarmony(s.composition), label: 'clear chords' }),
  // Import (M2 PR 3): one undo step, side effects (replaced harmony, loop
  // growth, the inferred reading) included. The note selection is kept.
  importProgression: (s, a) => ({ ...importProgression(s.composition, { entries: a.entries, start: a.start ?? 0, source: a.source }), label: 'import chords' }),
  rhythmPass: (s, a) => {
    const r = edits.applyRhythmPass(s.composition, { taps: a.taps, step: s.gridStep, pitch: a.pitch })
    return { ...r, selection: r.newIds?.[0] ?? s.selection, label: 'rhythm pass' }
  },
}

export const EDIT_ACTION_TYPES = Object.freeze(Object.keys(EDITS))

function noChange(s, reports = []) {
  return { composition: s.composition, changed: false, reports }
}

// Edits that act on a note use action.id or, by default, the selection. With
// no note to act on they do nothing (the harness disables those buttons).
function onSelected(s, a, run) {
  const id = a.id ?? s.selection
  if (id === null || !findNote(s.composition, id)) return noChange(s)
  return { selection: id, ...run(id) }
}

// Chord edits name their chord by id; with no such chord they do nothing.
function onChord(s, a, run) {
  if (a.id === undefined || a.id === null || !s.composition.harmony.some(ch => ch.id === a.id)) return noChange(s)
  return run()
}

// Navigation: never an undo step.
const NAV = {
  select: (s, a) => ({ ...s, selection: findNote(s.composition, a.id) ? a.id : s.selection }),
  deselect: s => ({ ...s, selection: null }),
  selectNext: s => ({ ...s, selection: neighbour(s, +1) }),
  selectPrev: s => ({ ...s, selection: neighbour(s, -1) }),
  setCursor: (s, a) => {
    if (!Number.isInteger(a.tick) || a.tick % MIN_NOTE_TICKS) throw new RangeError(`cursor ${a.tick} is not on the semiquaver grid`)
    return { ...s, cursor: Math.min(Math.max(a.tick, 0), loopEnd(s.composition) - MIN_NOTE_TICKS) }
  },
  setGridStep: (s, a) => {
    if (!GRID_STEP_VALUES.includes(a.step)) throw new RangeError(`Grid step ${a.step} is not 3, 6 or 12`)
    return { ...s, gridStep: a.step }
  },
}

export const NAV_ACTION_TYPES = Object.freeze(Object.keys(NAV))

// D1-R25 Prev and Next in time order. With nothing selected, from the cursor.
function neighbour(s, direction) {
  const notes = s.composition.notes
  if (!notes.length) return s.selection
  const i = notes.findIndex(n => n.id === s.selection)
  if (i >= 0) return notes[Math.min(Math.max(i + direction, 0), notes.length - 1)].id
  const pick = direction > 0 ? notes.find(n => n.start >= s.cursor) : notes.findLast(n => n.start < s.cursor)
  return pick ? pick.id : s.selection
}

// Returns { state, changed, reports }.
export function dispatch(state, action) {
  if (NAV[action.type]) {
    const next = NAV[action.type](state, action)
    return { state: next, changed: false, reports: [] }
  }
  if (action.type === 'undo') return undo(state)
  if (action.type === 'redo') return redo(state)
  const edit = EDITS[action.type]
  if (!edit) throw new RangeError(`Unknown action ${action.type}`)
  const r = edit(state, action)
  if (!r.changed) return { state, changed: false, reports: r.reports ?? [] }
  const before = snapshot(state)
  const next = {
    ...state,
    composition: r.composition,
    selection: r.selection !== undefined ? r.selection : state.selection,
    cursor: r.cursor !== undefined ? r.cursor : state.cursor,
  }
  const step = { label: r.label, before, after: snapshot(next), reports: r.reports }
  const past = [...state.past, step]
  if (past.length > HISTORY_LIMIT) past.shift()
  return { state: { ...next, past, future: [] }, changed: true, reports: r.reports }
}

export function undo(state) {
  if (!canUndo(state)) return { state, changed: false, reports: [] }
  const step = state.past.at(-1)
  return {
    state: { ...state, ...step.before, past: state.past.slice(0, -1), future: [...state.future, step] },
    changed: true,
    reports: [{ kind: 'undo', message: `Undone: ${step.label}`, noteId: null }],
  }
}

export function redo(state) {
  if (!canRedo(state)) return { state, changed: false, reports: [] }
  const step = state.future.at(-1)
  return {
    state: { ...state, ...step.after, past: [...state.past, step], future: state.future.slice(0, -1) },
    changed: true,
    reports: [{ kind: 'redo', message: `Redone: ${step.label}`, noteId: null }],
  }
}
