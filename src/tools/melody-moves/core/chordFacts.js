// Per-layer chord facts for all 12 pitch classes (M2 PR 2; AP 58; AC-25;
// M2 brief Decision E). These are the facts N1 needs; the Inside / Colour /
// Outside naming and all explanation wording stay in M3.
//
// For a chord record (from the shared reader) and each pitch class 0..11:
//   construction  in the theoretical construction or not (null when the
//                 construction is unknown, never guessed: AP 128 C); for a
//                 member, its spelled interval from the root and its spelling,
//                 both exactly as the construction gives them (Tonal, via the
//                 generated catalogue or the reader)
//   stored        in the pitches Chord Moves stored
//   sounding      in the voicing Chord Moves computes, for a free and a Pro
//                 user (an unrepresentable voicing still lists its pitch
//                 classes: the names Chord Moves produced keep their letters)
//   played        in what can actually be played: the same as sounding for a
//                 voicing MIDI can represent, and nothing for one it cannot
//                 (M2 PR 1: it cannot be played or exported as it is)
//   isBass        equal to the chord's bass: the slash bass where there is
//                 one, otherwise the lowest stored pitch (Chord Moves stores
//                 the bass first)
//   isLowest      the lowest sounding pitch, free and Pro (Drop-2 can put
//                 another note below the bass)
// plus semitones above the root where the root is known.
//
// The record must have passed checkChordRecord (harmony.js), which rejects
// malformed data; for a record that passed, nothing here can throw.
// Pure and platform-independent (AC-33): pitch classes are read from spelled
// names by letter and accidentals (spelledNames.js), with no library.

import { pcOfName, pitchOfName } from './spelledNames.js'

export { parseSpelledName, pcOfName } from './spelledNames.js'

const pcOfMidi = m => ((m % 12) + 12) % 12

// Pitch classes of a sounding layer, from its MIDI numbers, or from the note
// names where a note has no MIDI number (outside 0-127).
function layerPcs(layer) {
  return layer.notes.map((name, i) => (Number.isInteger(layer.midi[i]) ? pcOfMidi(layer.midi[i]) : pcOfName(name)))
}

function lowestPc(layer) {
  let best = null
  layer.notes.forEach((name, i) => {
    const height = Number.isInteger(layer.midi[i]) ? layer.midi[i] : pitchOfName(name)
    if (best === null || height < best.height) best = { height, pc: pcOfName(name) }
  })
  return best?.pc ?? null
}

export function chordFacts(record) {
  const k = record.construction
  const members = new Map() // pc -> { interval, spelling }
  if (k.known) k.spelling.forEach((name, i) => { const pc = pcOfName(name); if (!members.has(pc)) members.set(pc, { interval: k.intervals[i], spelling: name }) })
  const stored = new Set(record.stored.midi.map(pcOfMidi))
  const free = new Set(layerPcs(record.sounding.free))
  const pro = new Set(layerPcs(record.sounding.pro))
  // What can actually be played: nothing, for a voicing that computed a pitch
  // MIDI cannot represent (it cannot be played or exported as it is).
  const playedFree = record.sounding.free.representable ? free : new Set()
  const playedPro = record.sounding.pro.representable ? pro : new Set()
  const bassPc = record.identity.bass ? record.identity.bass.pc : pcOfMidi(Math.min(...record.stored.midi))
  const lowest = { free: lowestPc(record.sounding.free), pro: lowestPc(record.sounding.pro) }
  const pitchClasses = Array.from({ length: 12 }, (_, pc) => ({
    pc,
    construction: k.known
      ? { member: members.has(pc), interval: members.get(pc)?.interval ?? null, spelling: members.get(pc)?.spelling ?? null }
      : { member: null, interval: null, spelling: null },
    semitonesAboveRoot: k.known ? (pc - k.rootPc + 12) % 12 : null,
    stored: stored.has(pc),
    sounding: { free: free.has(pc), pro: pro.has(pc) },
    played: { free: playedFree.has(pc), pro: playedPro.has(pc) },
    isBass: pc === bassPc,
    isLowest: { free: pc === lowest.free, pro: pc === lowest.pro },
  }))
  const constructionPcs = k.known ? [...members.keys()].sort((a, b) => a - b) : null
  const diff = (set, minus) => [...set].filter(pc => !minus.has(pc)).sort((a, b) => a - b)
  return {
    symbol: record.identity.symbol,
    kind: record.identity.kind,
    constructionKnown: k.known,
    rootPc: k.known ? k.rootPc : null,
    bass: { pc: bassPc, source: record.identity.bass ? 'slash' : 'lowest stored' },
    // Where construction and sound differ (L1, L5, L7): construction tones
    // that do not sound, and sounding pitch classes outside the construction.
    omitted: k.known ? { free: diff(members.keys(), free), pro: diff(members.keys(), pro) } : null,
    added: k.known ? { free: diff(free, new Set(members.keys())), pro: diff(pro, new Set(members.keys())) } : null,
    bassInConstruction: k.known ? members.has(bassPc) : null,
    constructionPcs,
    representable: { free: record.sounding.free.representable, pro: record.sounding.pro.representable },
    pitchClasses,
  }
}
