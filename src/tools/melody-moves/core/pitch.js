// Pitch names for reports ("Replaced D4"). MIDI numbers, middle C = C4 = 60.
import { PLAYABLE_HIGH, PLAYABLE_LOW } from './constants.js'

// Temporary sharp-based labels, approved for M1 only. Contextual enharmonic
// spelling (by key, frame and chord) is required in M2/M3.
export const PITCH_CLASS_NAMES = Object.freeze(['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'])
const NAMES = PITCH_CLASS_NAMES

export function pitchName(midi) {
  return `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`
}

export function pitchClass(midi) {
  return ((midi % 12) + 12) % 12
}

export function inPlayableRange(midi) {
  return Number.isInteger(midi) && midi >= PLAYABLE_LOW && midi <= PLAYABLE_HIGH
}
