// Tonal-centre model (AP 48, 57; Product Specification section 5). Three
// separate values, never merged:
//   frame           the working frame, home (tonic) + frame type, used for
//                   every description. It starts as C major pentatonic with
//                   source "starting" and changes only through an explicit
//                   author action (source "author"): setHome,
//                   applySuggestedCentre or setFrameType in edits.js.
//   intendedCentre  the author's intended home (a pitch class), or null until
//                   the author chooses a home or applies a suggestion. Set in
//                   the same action as the frame's home, so when set it is
//                   always the working frame's home (checked by the invariant).
//   inferredCentre  a reading of where home is, never applied by itself. From
//                   M2 an import of chords stores a key reading of them here
//                   (inferredReading holds its tonic, key type and reason);
//                   M3 analysis of the melody will fill it too. No other edit
//                   writes it, and it never changes the other two (AP 57).
//                   Applying it is the author's own action (applySuggestedCentre).
// The first note is never taken as home: no note edit touches these values.
import { pitchClass, inPlayableRange } from './pitch.js'

export const FRAME_TYPES = Object.freeze({
  'major-pentatonic': Object.freeze({ name: 'major pentatonic', degrees: Object.freeze([0, 2, 4, 7, 9]) }),
  'minor-pentatonic': Object.freeze({ name: 'minor pentatonic', degrees: Object.freeze([0, 3, 5, 7, 10]) }),
  major: Object.freeze({ name: 'major', degrees: Object.freeze([0, 2, 4, 5, 7, 9, 11]) }),
  minor: Object.freeze({ name: 'minor', degrees: Object.freeze([0, 2, 3, 5, 7, 8, 10]) }),
})

export const STARTING_FRAME = Object.freeze({ tonic: 0, type: 'major-pentatonic', source: 'starting' })

export function createTonalCentre() {
  return { frame: { ...STARTING_FRAME }, intendedCentre: null, inferredCentre: null, inferredReading: null }
}

export function isValidFrame(frame) {
  return Boolean(frame) && Number.isInteger(frame.tonic) && frame.tonic >= 0 && frame.tonic < 12 &&
    Object.hasOwn(FRAME_TYPES, frame.type) && (frame.source === 'starting' || frame.source === 'author')
}

export function isValidPitchClass(pc) {
  return Number.isInteger(pc) && pc >= 0 && pc < 12
}

export function inFrame(midi, frame) {
  return FRAME_TYPES[frame.type].degrees.includes(pitchClass(midi - frame.tonic))
}

// The next frame note strictly above (direction +1) or below (-1). From a
// pitch outside the frame this is the nearest frame note in that direction
// (D1-R5). Null when that note is outside the playable range.
export function frameStep(midi, frame, direction) {
  for (let p = midi + direction; inPlayableRange(p); p += direction) {
    if (inFrame(p, frame)) return p
  }
  return null
}

// The reading behind an inferred centre (M2 PR 3): { tonic, type, reason,
// source } where source says what it was read from ('import').
export const READING_SOURCES = Object.freeze(['import'])
export function isValidReading(r) {
  return Boolean(r) && isValidPitchClass(r.tonic) && Object.hasOwn(FRAME_TYPES, r.type) &&
    typeof r.reason === 'string' && r.reason.length > 0 && READING_SOURCES.includes(r.source)
}
