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

function checkSounding(layer, who, problems) {
  if (!isObj(layer)) return problems.push(`sounding.${who} missing`)
  if (!isStrList(layer.notes) || layer.notes.length === 0) problems.push(`sounding.${who}.notes missing or empty`)
  if (!Array.isArray(layer.midi) || layer.midi.length !== layer.notes?.length) return problems.push(`sounding.${who}.midi does not match its notes`)
  if (!layer.midi.every(m => m === null || Number.isInteger(m))) problems.push(`sounding.${who}.midi holds something other than whole numbers or null`)
  const representable = layer.midi.every(isMidi)
  // A voicing outside the MIDI range is kept as Chord Moves produced it and
  // reported (M2 PR 1): its flag and limitation must say so.
  if (layer.representable !== representable) problems.push(`sounding.${who}.representable does not match its pitches`)
  if (representable ? layer.limitation !== null : typeof layer.limitation !== 'string') problems.push(`sounding.${who}.limitation does not match its pitches`)
}

// Shape check of a reader record. Returns a list of problems; [] = valid.
export function checkChordRecord(r) {
  const problems = []
  if (!isObj(r)) return ['not a chord record']
  if (r.status !== 'ok') problems.push('not an accepted chord record')
  const id = r.identity
  if (!isObj(id)) problems.push('identity missing')
  else {
    if (typeof id.symbol !== 'string' || !id.symbol) problems.push('identity.symbol missing')
    if (!CHORD_KINDS.includes(id.kind)) problems.push(`identity.kind ${JSON.stringify(id.kind)} unknown`)
    if (id.bass !== null && !(isObj(id.bass) && typeof id.bass.name === 'string' && isPc(id.bass.pc))) problems.push('identity.bass invalid')
  }
  const k = r.construction
  if (!isObj(k)) problems.push('construction missing')
  else if (k.known === true) {
    if (!isPc(k.rootPc)) problems.push('construction.rootPc invalid')
    if (!isStrList(k.intervals) || !isStrList(k.spelling) || k.intervals.length !== k.spelling.length || !k.spelling.length) problems.push('construction intervals and spelling do not match')
    if (!Array.isArray(k.pcs) || !k.pcs.length || !k.pcs.every(isPc)) problems.push('construction.pcs invalid')
  } else if (k.known === false) {
    // Unknown construction stays unknown: never filled in (AP 128 C).
    for (const f of ['root', 'rootPc', 'typeId', 'intervals', 'spelling', 'pcs']) if (k[f] !== null) problems.push(`construction.${f} must stay unknown (null)`)
  } else problems.push('construction.known must be true or false')
  const s = r.stored
  if (!isObj(s)) problems.push('stored missing')
  else {
    if (!isStrList(s.notes) || !s.notes.length) problems.push('stored.notes missing or empty')
    if (!Array.isArray(s.midi) || s.midi.length !== s.notes?.length || !s.midi.every(isMidi)) problems.push('stored.midi invalid')
    if (!Number.isInteger(s.voicingChoice) || s.voicingChoice < 0) problems.push('stored.voicingChoice invalid')
  }
  if (!isObj(r.sounding)) problems.push('sounding missing')
  else {
    checkSounding(r.sounding.free, 'free', problems)
    checkSounding(r.sounding.pro, 'pro', problems)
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
