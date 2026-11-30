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
//   sounding      in the sounding voicing, for a free and a Pro user
//                 (an unrepresentable voicing still lists its pitch classes:
//                 the names Chord Moves produced keep their letters)
//   isBass        equal to the chord's bass: the slash bass where there is
//                 one, otherwise the lowest stored pitch (Chord Moves stores
//                 the bass first)
//   isLowest      the lowest sounding pitch, free and Pro (Drop-2 can put
//                 another note below the bass)
// plus semitones above the root where the root is known.
//
// Pure and platform-independent (AC-33): pitch classes are read from spelled
// names by letter and accidentals, with no library.

const LETTER_PC = Object.freeze({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 })

// "Bb3" -> { letter: 'B', alter: -1, octave: 3 }; "E#" -> octave null.
// Accidentals: # or ♯ (+1), x or 𝄪 (+2), b or ♭ (-1), 𝄫 (-2), in any count.
export function parseSpelledName(name) {
  const m = /^([A-Ga-g])((?:#|♯|x|𝄪|b|♭|𝄫)*)(-?\d+)?$/u.exec(String(name).trim())
  if (!m) return null
  const letter = m[1].toUpperCase()
  let alter = 0
  for (const ch of m[2]) alter += ch === '#' || ch === '♯' ? 1 : ch === 'x' || ch === '𝄪' ? 2 : ch === 'b' || ch === '♭' ? -1 : ch === '𝄫' ? -2 : 0
  return { letter, alter, octave: m[3] === undefined ? null : Number(m[3]) }
}

export function pcOfName(name) {
  const p = parseSpelledName(name)
  if (!p) return null
  return (((LETTER_PC[p.letter] + p.alter) % 12) + 12) % 12
}

const pcOfMidi = m => ((m % 12) + 12) % 12

// Pitch classes of a sounding layer, from its MIDI numbers, or from the note
// names where a note has no MIDI number (outside 0-127).
function layerPcs(layer) {
  return layer.notes.map((name, i) => (Number.isInteger(layer.midi[i]) ? pcOfMidi(layer.midi[i]) : pcOfName(name)))
}

function lowestPc(layer) {
  let best = null
  layer.notes.forEach((name, i) => {
    const p = parseSpelledName(name)
    const height = Number.isInteger(layer.midi[i]) ? layer.midi[i] : (p.octave + 1) * 12 + LETTER_PC[p.letter] + p.alter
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
