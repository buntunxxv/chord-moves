// Harmony in the composition (M2 PR 2; AP 36, 58; M2 brief Decision E,
// AP 130).
//
// composition.harmony is a list of { id, start, length, chord } in ticks,
// kept in start order. `chord` is the four-layer chord record exactly as the
// shared progression reader (src/shared/progression/) produced it: identity,
// construction, stored pitches and sounding pitches (free and Pro). The core
// never computes a voicing or a spelling from a library: it receives the
// record as plain data, checks its shape, and stores a copy. Undo restores
// the previous record exactly; nothing is recomputed.
//
// Invariant: chords never overlap; each is at least a crotchet (12 ticks)
// long; starts and lengths lie on the semiquaver grid; a chord starts at tick
// 0 or later and ends at or before the loop end. Gaps mean no chord. The
// melody rules (D1-R1 to R12) are unchanged.
//
// Platform-independent (AP 62, AC-33): relative core imports only.
import { MIN_NOTE_TICKS, TICKS_PER_BAR, TICKS_PER_CROTCHET } from './constants.js'
import { letterIndex, parseIntervalName, parseSpelledName, pcOfName, pitchOfName } from './spelledNames.js'
import { CHORD_CATALOGUE } from './chordCatalogue.generated.js'

export const MIN_CHORD_TICKS = TICKS_PER_CROTCHET
export const CHORD_KINDS = Object.freeze(['builder', 'named', 'observed'])

export const chordEnd = ch => ch.start + ch.length
export const chordSymbol = ch => ch.chord.identity.symbol

export function sortChords(harmony) {
  return [...harmony].sort((a, b) => a.start - b.start)
}

export function findChord(c, id) {
  return c.harmony.find(ch => ch.id === id) ?? null
}

// The chord sounding at `tick` (start <= tick < end), or null.
export function chordAt(c, tick) {
  return c.harmony.find(ch => ch.start <= tick && tick < chordEnd(ch)) ?? null
}

// ---------- the chord record (four layers) ----------

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isPc = v => Number.isInteger(v) && v >= 0 && v <= 11
const isMidi = v => Number.isInteger(v) && v >= 0 && v <= 127
const isStrList = v => Array.isArray(v) && v.every(s => typeof s === 'string' && s.length > 0)
const pcOf = m => ((m % 12) + 12) % 12
const sameSet = (a, b) => a.length === b.length && [...a].sort((x, y) => x - y).every((v, i, xs) => v === [...b].sort((x, y) => x - y)[i])

// Pitched note names (with octaves) against their MIDI numbers.
//   stored:  every name is readable and stands for exactly its MIDI pitch,
//            which MIDI can represent (checked on reading, M2 PR 1).
//   sounding: every name is readable. Where `midi` holds a number, the name
//            stands for exactly that pitch, which is played. Where it holds
//            null, the name's computed pitch must lie outside 0-127: the
//            voicing computed a pitch MIDI cannot play (M2 PR 1). A null
//            beside an in-range name, or a number beside a different name,
//            is inconsistent and rejected.
function checkNames(where, notes, midi, allowUnplayable, problems) {
  notes.forEach((name, i) => {
    const pitch = pitchOfName(name)
    if (pitch === null) return problems.push(`${where}.notes[${i}] ${JSON.stringify(name)} is not a note name with an octave`)
    const m = midi[i]
    if (m === null && allowUnplayable) {
      if (pitch >= 0 && pitch <= 127) problems.push(`${where}.midi[${i}] is empty, but ${name} is MIDI ${pitch}`)
    } else if (!isMidi(m)) problems.push(`${where}.midi[${i}] ${JSON.stringify(m)} is not a MIDI pitch`)
    else if (m !== pitch) problems.push(`${where}: ${name} is MIDI ${pitch}, not ${m}`)
  })
}

function checkSounding(layer, who, problems) {
  const where = `sounding.${who}`
  if (!isObj(layer)) return problems.push(`${where} missing`)
  if (!isStrList(layer.notes) || layer.notes.length === 0) return problems.push(`${where}.notes missing or empty`)
  if (!Array.isArray(layer.midi) || layer.midi.length !== layer.notes.length) return problems.push(`${where}.midi does not match its notes`)
  checkNames(where, layer.notes, layer.midi, true, problems)
  const representable = layer.midi.every(isMidi)
  // A voicing outside the MIDI range is kept as Chord Moves produced it and
  // reported (M2 PR 1): its flag and limitation must say so.
  if (layer.representable !== representable) problems.push(`${where}.representable does not match its pitches`)
  if (representable ? layer.limitation !== null : (typeof layer.limitation !== 'string' || !layer.limitation)) problems.push(`${where}.limitation does not match its pitches`)
}

// The construction: spelling, intervals, pitch classes and root must agree.
// Differences between the construction and what sounds (an omitted 3rd, a
// slash bass outside the chord, a Drop-2 reordering) are legitimate and are
// not checked here: the construction is checked only against itself.
function checkConstruction(k, problems) {
  if (!isPc(k.rootPc)) problems.push('construction.rootPc invalid')
  if (pcOfName(k.root) === null) problems.push(`construction.root ${JSON.stringify(k.root)} is not a note name`)
  else if (isPc(k.rootPc) && pcOfName(k.root) !== k.rootPc) problems.push(`construction.root ${k.root} is not pitch class ${k.rootPc}`)
  if (!isStrList(k.intervals) || !isStrList(k.spelling) || k.intervals.length !== k.spelling.length || !k.spelling.length) {
    return problems.push('construction intervals and spelling do not match')
  }
  if (!Array.isArray(k.pcs) || !k.pcs.length || !k.pcs.every(isPc) || new Set(k.pcs).size !== k.pcs.length) return problems.push('construction.pcs invalid')
  const spelledPcs = k.spelling.map(pcOfName)
  k.spelling.forEach((name, i) => {
    if (spelledPcs[i] === null || parseSpelledName(name).octave !== null) problems.push(`construction.spelling[${i}] ${JSON.stringify(name)} is not a pitch-class name`)
  })
  if (spelledPcs.includes(null)) return
  if (!sameSet([...new Set(spelledPcs)], k.pcs)) problems.push(`construction spelling ${k.spelling.join(' ')} does not give pitch classes ${k.pcs.join(', ')}`)
  if (isPc(k.rootPc) && !k.pcs.includes(k.rootPc)) problems.push('construction root is not one of its pitch classes')
  if (spelledPcs[0] !== k.rootPc || k.intervals[0] !== '1P') problems.push('construction does not start from its root (1P)')
  if (typeof k.root === 'string' && k.spelling[0] !== k.root) problems.push(`construction root is spelled ${k.root} but its first tone ${k.spelling[0]}`)
  // Each tone sits at its interval above the root, by letter and by pitch.
  const rootLetter = letterIndex(k.spelling[0])
  k.intervals.forEach((iv, i) => {
    const parsed = parseIntervalName(iv)
    if (!parsed) return problems.push(`construction.intervals[${i}] ${JSON.stringify(iv)} is not an interval name`)
    if (pcOf(spelledPcs[i] - k.rootPc) !== pcOf(parsed.semitones)) problems.push(`construction: ${k.spelling[i]} is not a ${iv} above ${k.spelling[0]}`)
    else if ((letterIndex(k.spelling[i]) - rootLetter + 7) % 7 !== parsed.degree) problems.push(`construction: ${k.spelling[i]} is not spelled as a ${iv} above ${k.spelling[0]}`)
  })
}

// Checks a chord record from the shared reader: its shape and its musical
// consistency. Returns a list of problems; [] = valid. Never throws, whatever
// it is given, so malformed data (from storage, say) is rejected here and
// never reaches the analysis functions (chordFacts.js and the rest), which
// rely on a record that passed.
export function checkChordRecord(r) {
  try {
    return checkRecord(r)
  } catch {
    return ['not a readable chord record']
  }
}

function checkRecord(r) {
  const problems = []
  if (!isObj(r)) return ['not a chord record']
  if (r.status !== 'ok') problems.push('not an accepted chord record')
  const id = r.identity
  if (!isObj(id)) problems.push('identity missing')
  else {
    if (typeof id.symbol !== 'string' || !id.symbol) problems.push('identity.symbol missing')
    if (!CHORD_KINDS.includes(id.kind)) problems.push(`identity.kind ${JSON.stringify(id.kind)} unknown`)
    if (id.bass !== null) {
      if (!isObj(id.bass) || !isPc(id.bass.pc) || typeof id.bass.name !== 'string') problems.push('identity.bass invalid')
      else if (pcOfName(id.bass.name) === null || parseSpelledName(id.bass.name).octave !== null) problems.push(`identity.bass ${JSON.stringify(id.bass.name)} is not a pitch-class name`)
      else if (pcOfName(id.bass.name) !== id.bass.pc) problems.push(`identity.bass ${id.bass.name} is not pitch class ${id.bass.pc}`)
      else if (typeof id.symbol === 'string' && !id.symbol.endsWith(`/${id.bass.name}`)) problems.push(`identity.bass ${id.bass.name} is not the bass in ${id.symbol}`)
    }
  }
  const k = r.construction
  if (!isObj(k)) problems.push('construction missing')
  else if (k.known === true) checkConstruction(k, problems)
  else if (k.known === false) {
    // Unknown construction stays unknown: never filled in (AP 128 C).
    for (const f of ['source', 'root', 'rootPc', 'typeId', 'tonalType', 'intervals', 'spelling', 'pcs']) {
      if (f in k && k[f] !== null) problems.push(`construction.${f} must stay unknown (null)`)
    }
  } else problems.push('construction.known must be true or false')
  // A builder chord names its catalogue entry, which must exist and agree
  // with the construction; other kinds name none.
  if (isObj(id)) {
    const key = id.catalogueKey ?? null
    if (key !== null) {
      const entry = typeof key === 'string' && Object.hasOwn(CHORD_CATALOGUE, key) ? CHORD_CATALOGUE[key] : null
      if (!entry) problems.push(`identity.catalogueKey ${JSON.stringify(key)} is not in the catalogue`)
      else {
        if (id.kind !== 'builder') problems.push('only a builder chord has a catalogue entry')
        if (!isObj(k) || k.known !== true || k.rootPc !== entry.rootPc || !Array.isArray(k.pcs) || !sameSet(k.pcs, entry.pcs)) problems.push(`construction does not match the catalogue entry ${key}`)
      }
    } else if (id.kind === 'builder') problems.push('a builder chord names its catalogue entry')
  }
  const s = r.stored
  if (!isObj(s)) problems.push('stored missing')
  else {
    if (!isStrList(s.notes) || !s.notes.length) problems.push('stored.notes missing or empty')
    else if (!Array.isArray(s.midi) || s.midi.length !== s.notes.length) problems.push('stored.midi does not match its notes')
    else {
      checkNames('stored', s.notes, s.midi, false, problems)
      if (s.pcs !== undefined && (!Array.isArray(s.pcs) || !s.midi.every(isMidi) || !sameSet(s.pcs, [...new Set(s.midi.map(pcOf))]))) problems.push('stored.pcs do not match the stored pitches')
    }
    if (!Number.isInteger(s.voicingChoice) || s.voicingChoice < 0) problems.push('stored.voicingChoice invalid')
  }
  if (!isObj(r.sounding)) problems.push('sounding missing')
  else {
    checkSounding(r.sounding.free, 'free', problems)
    checkSounding(r.sounding.pro, 'pro', problems)
    const limits = [r.sounding.free?.limitation, r.sounding.pro?.limitation].filter(x => typeof x === 'string')
    if (Array.isArray(r.limitations) && limits.some(l => !r.limitations.includes(l))) problems.push('a voicing limitation is missing from limitations')
  }
  if (!Array.isArray(r.limitations) || !r.limitations.every(x => typeof x === 'string')) problems.push('limitations invalid')
  return problems
}

export function requireChordRecord(r) {
  const problems = checkChordRecord(r)
  if (problems.length) throw new RangeError(`Invalid chord record: ${problems.join('; ')}`)
  // A copy, so the composition shares nothing with the caller.
  return JSON.parse(JSON.stringify(r))
}

// ---------- the harmony invariant ----------

export function checkHarmony(c) {
  const problems = []
  if (!Array.isArray(c.harmony)) return ['harmony is not a list']
  if (!Number.isInteger(c.nextChordId) || c.nextChordId < 1) problems.push('nextChordId invalid')
  const L = c.loopBars * TICKS_PER_BAR
  const ids = new Set()
  c.harmony.forEach((ch, i) => {
    const tag = `chord ${ch.id} (${ch.start}+${ch.length})`
    if (ids.has(ch.id)) problems.push(`${tag}: duplicate id`)
    ids.add(ch.id)
    if (!Number.isInteger(ch.id) || ch.id < 1 || ch.id >= c.nextChordId) problems.push(`${tag}: id outside 1..nextChordId`)
    if (!Number.isInteger(ch.start) || ch.start < 0) problems.push(`${tag}: starts before tick 0`)
    if (!Number.isInteger(ch.length) || ch.length < MIN_CHORD_TICKS) problems.push(`${tag}: shorter than a crotchet (${MIN_CHORD_TICKS} ticks)`)
    if (ch.start % MIN_NOTE_TICKS || ch.length % MIN_NOTE_TICKS) problems.push(`${tag}: off the semiquaver grid`)
    if (chordEnd(ch) > L) problems.push(`${tag}: ends after the loop end ${L}`)
    for (const p of checkChordRecord(ch.chord)) problems.push(`${tag}: ${p}`)
    const next = c.harmony[i + 1]
    if (next) {
      if (next.start <= ch.start) problems.push(`${tag}: chords out of order or sharing a start`)
      else if (chordEnd(ch) > next.start) problems.push(`${tag}: overlaps chord ${next.id}`)
    }
  })
  return problems
}
