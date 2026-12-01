// Composition model (AP 36, 40): a monophonic melody of notes, each with a
// pitch (MIDI), a start and a length in ticks (12 per crotchet; a note may
// cross a barline), over a loop of 1, 2, 4 or 8 bars of 4/4, with a tempo,
// a playback feel and the tonal-centre model. Harmony (M2) is an optional
// list of chords over the same loop (harmony.js).
//
// Data is plain and never mutated: every operation returns a new object, so
// a saved snapshot is a full state that undo can restore exactly.
//
// Notes are kept in start order. `nextId` makes note ids deterministic: the
// same actions from the same state always give the same ids.
import {
  DEFAULT_FEEL, DEFAULT_LOOP_BARS, DEFAULT_TEMPO, FEELS, LOOP_BAR_OPTIONS,
  MIN_NOTE_TICKS, TEMPO_MAX, TEMPO_MIN, TICKS_PER_BAR,
} from './constants.js'
import { createTonalCentre, isValidFrame, isValidPitchClass, isValidReading } from './frame.js'
import { checkImportInfo } from './importHarmony.js'
import { checkHarmony, sortChords } from './harmony.js'
import { inPlayableRange } from './pitch.js'

export function createComposition(overrides = {}) {
  const c = {
    notes: [],
    loopBars: DEFAULT_LOOP_BARS,
    tempo: DEFAULT_TEMPO,
    feel: DEFAULT_FEEL,
    tonalCentre: createTonalCentre(),
    nextId: 1,
    harmony: [],
    nextChordId: 1,
    importInfo: null, // where the harmony was imported from (M2 PR 3), or null
    ...overrides,
  }
  return { ...c, notes: sortNotes(c.notes), harmony: sortChords(c.harmony) }
}

export const loopEnd = c => c.loopBars * TICKS_PER_BAR
export const noteEnd = n => n.start + n.length

export function sortNotes(notes) {
  return [...notes].sort((a, b) => a.start - b.start)
}

export function findNote(c, id) {
  return c.notes.find(n => n.id === id) ?? null
}

// The note that starts after `tick` (strictly), ignoring `exceptId`.
export function nextNoteAfter(notes, tick, exceptId = null) {
  return notes.find(n => n.id !== exceptId && n.start > tick) ?? null
}

// D1-R1 and the model's own rules. Returns a list of problems; [] means the
// composition is valid. Tests call this after every action.
export function checkInvariant(c) {
  const problems = []
  const L = loopEnd(c)
  if (!LOOP_BAR_OPTIONS.includes(c.loopBars)) problems.push(`loop length ${c.loopBars} bars is not 1, 2, 4 or 8`)
  if (!Number.isInteger(c.tempo) || c.tempo < TEMPO_MIN || c.tempo > TEMPO_MAX) problems.push(`tempo ${c.tempo} outside ${TEMPO_MIN}–${TEMPO_MAX}`)
  if (!FEELS.includes(c.feel)) problems.push(`unknown feel ${c.feel}`)
  const tc = c.tonalCentre
  if (!tc || !isValidFrame(tc.frame)) problems.push('working frame missing or invalid')
  if (tc && tc.intendedCentre !== null && !isValidPitchClass(tc.intendedCentre)) problems.push('intended centre invalid')
  if (tc && tc.inferredCentre !== null && !isValidPitchClass(tc.inferredCentre)) problems.push('inferred centre invalid')
  if (tc && tc.inferredReading !== null && !isValidReading(tc.inferredReading)) problems.push('inferred reading invalid')
  if (tc && tc.inferredReading && tc.inferredCentre !== tc.inferredReading.tonic) problems.push('inferred centre differs from its reading')
  // AP 57 / spec section 5: the intended centre, once set, is the working
  // frame's home; the starting frame has no intended centre.
  if (tc && tc.intendedCentre !== null && tc.frame && tc.intendedCentre !== tc.frame.tonic) problems.push('intended centre differs from the working frame\'s home')
  if (tc && tc.frame?.source === 'starting' && (tc.intendedCentre !== null || tc.frame.tonic !== 0 || tc.frame.type !== 'major-pentatonic')) problems.push('a starting frame must be C major pentatonic with no intended centre')
  const ids = new Set()
  c.notes.forEach((n, i) => {
    const tag = `note ${n.id} (${n.start}+${n.length})`
    if (ids.has(n.id)) problems.push(`${tag}: duplicate id`)
    ids.add(n.id)
    if (!Number.isInteger(n.id) || n.id < 1 || n.id >= c.nextId) problems.push(`${tag}: id outside 1..nextId`)
    if (!Number.isInteger(n.start) || n.start < 0) problems.push(`${tag}: starts before tick 0`)
    if (!Number.isInteger(n.length) || n.length < MIN_NOTE_TICKS) problems.push(`${tag}: shorter than ${MIN_NOTE_TICKS} ticks`)
    if (n.start % MIN_NOTE_TICKS || n.length % MIN_NOTE_TICKS) problems.push(`${tag}: off the semiquaver grid`)
    if (noteEnd(n) > L) problems.push(`${tag}: ends after the loop end ${L}`)
    if (!inPlayableRange(n.pitch)) problems.push(`${tag}: pitch ${n.pitch} outside the playable range`)
    const next = c.notes[i + 1]
    if (next) {
      if (next.start === n.start) problems.push(`${tag}: same start as note ${next.id}`)
      else if (next.start < n.start) problems.push(`${tag}: notes out of order`)
      else if (noteEnd(n) > next.start) problems.push(`${tag}: overlaps note ${next.id}`)
    }
  })
  problems.push(...checkHarmony(c))
  problems.push(...checkImportInfo(c.importInfo))
  return problems
}

export function assertInvariant(c) {
  const problems = checkInvariant(c)
  if (problems.length) throw new Error(`Composition invariant broken:\n  ${problems.join('\n  ')}`)
}
