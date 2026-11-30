// Contextual spelling for chords (M2 PR 2; carried from M1; L2, L3).
//
// A chord's pitch names come from its construction: a sounding or stored
// pitch whose pitch class is a construction tone takes the construction's
// spelling (B7#11's top note is E#5, as Tonal spells the chord, though Chord
// Moves stores F5). A pitch outside the construction (a slash bass outside
// the chord, a note of a chord whose construction is unknown) keeps the name
// Chord Moves gave it. Pitches never change, only names (L3: same pitch,
// different name). Melody names keep the frame's spelling (pitch.js, still
// the temporary sharp names until M3).
import { parseSpelledName, pcOfName } from './chordFacts.js'

const LETTER_PC = Object.freeze({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 })

// A pitch-class name ("E#") at a MIDI pitch (77) -> "E#5". The octave follows
// the letter, so B#3 is MIDI 60 and Cb4 is MIDI 59.
export function spellMidi(midi, name) {
  const p = parseSpelledName(name)
  if (!p || !Number.isInteger(midi)) throw new RangeError(`Cannot spell ${midi} as ${name}`)
  if ((((LETTER_PC[p.letter] + p.alter - midi) % 12) + 12) % 12 !== 0) throw new RangeError(`${name} is not MIDI ${midi}`)
  const octave = Math.floor((midi - p.alter - LETTER_PC[p.letter]) / 12) - 1
  return `${name.replace(/-?\d+$/, '')}${octave}`
}

// Names for one layer of a chord record: 'stored', 'free' or 'pro'.
export function chordNoteNames(record, layer = 'free') {
  const src = layer === 'stored' ? record.stored : record.sounding[layer]
  const k = record.construction
  const byPc = new Map()
  if (k.known) for (const name of k.spelling) { const pc = pcOfName(name); if (!byPc.has(pc)) byPc.set(pc, name) }
  return src.notes.map((given, i) => {
    const midi = src.midi[i]
    if (!Number.isInteger(midi)) return given // outside MIDI: kept exactly as Chord Moves gave it
    const spelled = byPc.get(((midi % 12) + 12) % 12)
    return spelled ? spellMidi(midi, spelled) : given
  })
}
