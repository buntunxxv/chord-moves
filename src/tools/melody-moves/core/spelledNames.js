// Spelled note names and interval names, read by letter and accidental
// (M2 PR 2). Pure and platform-independent (AC-33). This is not a theory
// library: it only reads names the shared reader produced (from Tonal and
// Chord Moves) so the core can check them against their pitches. Spellings
// themselves always come from the reader; the core never chooses one.

export const LETTER_PC = Object.freeze({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 })
const LETTERS = 'CDEFGAB'

// "Bb3" -> { letter: 'B', alter: -1, octave: 3 }; "E#" -> octave null.
// Accidentals: # or ♯ (+1), x or 𝄪 (+2), b or ♭ (-1), 𝄫 (-2), in any count.
// Anything else (including a non-string) -> null.
export function parseSpelledName(name) {
  if (typeof name !== 'string') return null
  const m = /^([A-Ga-g])((?:#|♯|x|𝄪|b|♭|𝄫)*)(-?\d+)?$/u.exec(name.trim())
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

// The pitch a name with an octave stands for, on the MIDI scale (C4 = 60),
// whether or not MIDI can represent it: E-2 -> -8, C10 -> 132. Null for a
// name without an octave or an unreadable name.
export function pitchOfName(name) {
  const p = parseSpelledName(name)
  if (!p || p.octave === null) return null
  return (p.octave + 1) * 12 + LETTER_PC[p.letter] + p.alter
}

export const letterIndex = name => LETTERS.indexOf(parseSpelledName(name)?.letter)

// Interval names as Tonal writes them: a number then a quality, "1P", "3M",
// "7m", "9A", "5d", "7d". -> { number, semitones } or null.
// Perfect numbers (1, 4, 5 and their compounds) take P, A, d; the others
// take M, m, A, d. Repeated A or d stack.
const MAJOR_OR_PERFECT = [0, 2, 4, 5, 7, 9, 11]
export function parseIntervalName(name) {
  if (typeof name !== 'string') return null
  const m = /^(\d+)(P|M|m|A+|d+)$/.exec(name)
  if (!m) return null
  const number = Number(m[1])
  if (number < 1) return null
  const degree = (number - 1) % 7
  const perfect = degree === 0 || degree === 3 || degree === 4
  const q = m[2]
  if (perfect && (q === 'M' || q === 'm')) return null
  if (!perfect && q === 'P') return null
  let shift = 0
  if (q[0] === 'A') shift = q.length
  else if (q === 'm') shift = -1
  else if (q[0] === 'd') shift = perfect ? -q.length : -q.length - 1
  const semitones = MAJOR_OR_PERFECT[degree] + 12 * Math.floor((number - 1) / 7) + shift
  return { number, degree, semitones }
}
