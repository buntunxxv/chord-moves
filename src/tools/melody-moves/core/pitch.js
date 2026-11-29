// Pitch names for reports ("Replaced D4"). MIDI numbers, middle C = C4 = 60.
// Spelling by key or chord comes later (M2/M3); reports use sharps.
import { PLAYABLE_HIGH, PLAYABLE_LOW } from './constants.js'

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']

export function pitchName(midi) {
  return `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`
}

export function pitchClass(midi) {
  return ((midi % 12) + 12) % 12
}

export function inPlayableRange(midi) {
  return Number.isInteger(midi) && midi >= PLAYABLE_LOW && midi <= PLAYABLE_HIGH
}
