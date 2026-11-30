// Shared, versioned Chord Moves progression reader (M2 PR 1; AP 43, AP 58,
// AP 128 C and D, AP 129).
//
// Reads what Chord Moves stores and returns plain, four-layer chord records:
//   identity      the symbol as stored, its kind, and any slash bass;
//   construction  the theoretical construction (catalogue or Tonal), or
//                 explicitly unknown, never invented (AP 128 C);
//   stored        the pitches Chord Moves stored and the voicing choice;
//   sounding      the pitches Chord Moves plays, for a free and a Pro user,
//                 from Chord Moves' own computePlaybackProgression: there is
//                 no second voicing implementation (AP 70, AC-16). Each is
//                 checked against the MIDI range after the voicing; one that
//                 falls outside it is reported in `limitations`, never altered.
// Melodic context, the fourth layer, needs a melody and starts in PR 2.
//
// Read-only by construction: it takes raw stored strings (or a getItem
// function) and has no way to write. It never imports React, storage or
// audio, and runs in plain Node (scripts/scan-shared-progression.mjs).
//
// AP 43 status (AP 129): Melody Moves uses this reader. Chord Moves keeps its
// own read and write paths until a separate, founder-approved brief adopts
// it; contract.test.js pins this reader to the format Chord Moves writes.
//
// Kinds:
//   builder   one of the 25 Chord Moves types (from the generated catalogue);
//   named     a symbol Tonal can parse that is not one of the 25 (e.g. from
//             Identify or MIDI import); construction from Tonal;
//   observed  only the pitches are known (a note list, or a name Tonal
//             cannot parse): root, type, intervals and construction are null.
// Malformed entries are rejected with reasons and never guessed at.
import { Chord, Note } from 'tonal'
import { computePlaybackProgression } from '../../utils/voiceLeading.js'
import { chordNameToSelection, toDataKey } from '../../utils/chordSelectionLookup.js'
import { CHORD_CATALOGUE, CHORD_TYPES } from '../../tools/melody-moves/core/chordCatalogue.generated.js'

export const READER_VERSION = 1

// The keys Chord Moves writes (src/App.jsx, src/components/ProgressionStrip.jsx).
export const STORAGE_KEYS = Object.freeze({
  current: 'chordMovesProgression',
  saved: 'chordMovesSavedProgressions',
})

const TYPE_BY_QE = new Map(CHORD_TYPES.map(t => [`${t.quality}|${t.extension}`, t]))

const UNKNOWN_CONSTRUCTION = Object.freeze({
  known: false, source: null, root: null, rootPc: null, typeId: null,
  tonalType: null, intervals: null, spelling: null, pcs: null,
})

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)

// A stored note: a name with an octave that MIDI can represent. No other
// range limit (AP 128 D).
function parseNote(name) {
  if (typeof name !== 'string') return null
  const n = Note.get(name)
  if (n.empty || typeof n.oct !== 'number' || !Number.isInteger(n.midi)) return null
  if (n.midi < 0 || n.midi > 127) return null
  return n
}

// A bass after "/": a pitch class with no octave.
function parseBass(text) {
  const n = Note.get(text)
  if (n.empty || n.oct !== undefined) return null
  return { name: n.pc, pc: n.chroma }
}

const sortedPcs = names => [...new Set(names.map(n => Note.chroma(n)))].sort((a, b) => a - b)

function constructionFromCatalogue(entry) {
  const type = CHORD_TYPES.find(t => t.id === entry.typeId)
  return {
    known: true,
    source: 'catalogue',
    root: entry.root,
    rootPc: entry.rootPc,
    typeId: entry.typeId,
    tonalType: type.tonalType,
    intervals: type.intervals,
    spelling: entry.spelling,
    pcs: entry.pcs,
  }
}

// Identity and construction from the symbol. The bass is a separate fact
// (L7); construction is always of the chord above it.
export function classifySymbol(symbol) {
  const slash = symbol.indexOf('/')
  const base = slash === -1 ? symbol : symbol.slice(0, slash)
  const bassText = slash === -1 ? null : symbol.slice(slash + 1)
  const bass = bassText === null ? null : parseBass(bassText)
  if (bassText !== null && !bass) {
    return { kind: 'observed', bass: null, construction: UNKNOWN_CONSTRUCTION, note: `"${bassText}" after the slash is not a note name` }
  }
  // Templates store the CHORD_DATA key itself ("C major", "A minor",
  // "B diminished"); the builder, suggestions and saved lists store the
  // symbol ("C", "Am", "Bdim", "Cm7b5"). Both are builder chords.
  let key = Object.hasOwn(CHORD_CATALOGUE, base) ? base : null
  if (!key) {
    const sel = chordNameToSelection(base)
    const k = sel && toDataKey(sel.root, sel.quality, sel.extension)
    if (k && TYPE_BY_QE.has(`${sel.quality}|${sel.extension}`)) key = k
  }
  const entry = key && CHORD_CATALOGUE[key]
  if (entry) {
    return { kind: 'builder', bass, construction: constructionFromCatalogue(entry), catalogueKey: key }
  }
  const tonal = base ? Chord.get(base) : { empty: true }
  if (!tonal.empty && tonal.tonic && tonal.notes.length) {
    return {
      kind: 'named',
      bass,
      construction: {
        known: true,
        source: 'tonal',
        root: tonal.tonic,
        rootPc: Note.chroma(tonal.tonic),
        typeId: null,
        tonalType: tonal.type || null,
        intervals: tonal.intervals,
        spelling: tonal.notes,
        pcs: sortedPcs(tonal.notes),
      },
    }
  }
  return { kind: 'observed', bass: null, construction: UNKNOWN_CONSTRUCTION, note: 'the name does not give a known chord construction' }
}

const midiOf = names => names.map(n => Note.midi(n))

export const VOICING_NAMES = Object.freeze(['Close', 'Drop-2', 'Split'])

// The sounding pitches Chord Moves' voicing functions produce, checked
// against what MIDI can represent (0 to 127), after the voicing is applied.
// Stored pitches are checked on reading; a voicing can still move a note
// outside the range (Drop-2 drops a note an octave near MIDI 0; Drop-2's bass
// protection and Split lift notes an octave near MIDI 127). The notes are kept
// exactly as Chord Moves produced them: nothing is transposed, removed or
// substituted, and Chord Moves' functions are not changed. A voicing that
// cannot be represented is reported as a limitation, and its `midi` holds
// null where a note has no MIDI number, so a caller (playback, MIDI export)
// must check `representable` before using it.
function soundingLayer(notes, voicingIndex, who) {
  const midi = midiOf(notes)
  const outOfRange = []
  notes.forEach((name, i) => {
    const m = midi[i]
    if (!Number.isInteger(m) || m < 0 || m > 127) outOfRange.push({ index: i, note: name })
  })
  const voicing = VOICING_NAMES[voicingIndex] ?? `voicing ${voicingIndex}`
  const limitation = outOfRange.length
    ? `${voicing} (${who}) gives ${outOfRange.map(o => o.note).join(', ')}, outside the MIDI range (0 to 127), so this voicing cannot be played or exported as it is; the chord's stored pitches are kept`
    : null
  return { notes, midi, voicing, representable: outOfRange.length === 0, outOfRange, limitation }
}

// One stored entry -> one record, or a rejection with reasons.
export function readEntry(entry, index = 0) {
  const reasons = []
  if (!isPlainObject(entry)) return { index, status: 'rejected', reasons: ['not an object'] }
  const { chord, notes } = entry
  if (typeof chord !== 'string' || !chord.trim()) reasons.push('chord name missing or not text')
  if (!Array.isArray(notes) || notes.length === 0) reasons.push('notes missing or empty')
  else notes.forEach((n, i) => { if (!parseNote(n)) reasons.push(`note ${i + 1} (${JSON.stringify(n)}) is not a playable note`) })
  const choice = entry.keysPositionIndex
  if (choice !== undefined && choice !== null && !(Number.isInteger(choice) && choice >= 0)) {
    reasons.push(`voicing choice ${JSON.stringify(choice)} is not a whole number from 0`)
  }
  if (reasons.length) return { index, status: 'rejected', reasons }

  const voicingChoice = choice ?? 0
  const id = classifySymbol(chord)
  // Exactly what Chord Moves plays: its own function, given the entry as stored.
  const [free] = computePlaybackProgression([entry], false)
  const [pro] = computePlaybackProgression([entry], true)
  // The voicing each entitlement plays, as computePlaybackProgression clamps it.
  const soundFree = soundingLayer(free.notes, Math.min(voicingChoice, 0), 'free')
  const soundPro = soundingLayer(pro.notes, Math.min(voicingChoice, 2), 'Pro')
  const record = {
    index,
    status: 'ok',
    reasons: [],
    identity: {
      symbol: chord,
      kind: id.kind,
      bass: id.bass,
      catalogueKey: id.catalogueKey ?? null,
      // The builder's own symbol ("C" for a stored "C major"), plus the bass.
      catalogueSymbol: id.catalogueKey
        ? CHORD_CATALOGUE[id.catalogueKey].symbol + (id.bass ? `/${id.bass.name}` : '')
        : null,
    },
    construction: id.construction,
    stored: { notes: [...notes], midi: midiOf(notes), pcs: sortedPcs(notes), voicingChoice },
    sounding: { free: soundFree, pro: soundPro },
    // Voicings that cannot be represented. The record stays accepted: its
    // stored pitches are valid and kept (AP 128 D).
    limitations: [soundFree.limitation, soundPro.limitation].filter(Boolean),
  }
  if (id.note) record.identity.note = id.note
  return record
}

// A list of stored entries -> records. `complete` is false when any entry
// was rejected; the caller (import, PR 3) decides what to offer, and the
// rejected entries are listed, never dropped silently.
export function readEntries(list) {
  if (!Array.isArray(list)) return { status: 'rejected', reasons: ['not a list of chords'], chords: [], rejected: [], complete: false }
  const all = list.map((e, i) => readEntry(e, i))
  const chords = all.filter(r => r.status === 'ok')
  const rejected = all.filter(r => r.status === 'rejected')
  return { status: 'ok', reasons: [], chords, rejected, complete: rejected.length === 0, count: list.length }
}

function parseJson(raw) {
  if (raw === null || raw === undefined) return { empty: true }
  if (typeof raw !== 'string') return { error: 'stored value is not text' }
  try { return { value: JSON.parse(raw) } } catch { return { error: 'stored value is not readable JSON' } }
}

// The current progression (chordMovesProgression).
export function readCurrentProgression(raw) {
  const p = parseJson(raw)
  if (p.empty) return { readerVersion: READER_VERSION, status: 'empty', reasons: [], chords: [], rejected: [], complete: true, count: 0 }
  if (p.error) return { readerVersion: READER_VERSION, status: 'rejected', reasons: [p.error], chords: [], rejected: [], complete: false, count: 0 }
  return { readerVersion: READER_VERSION, ...readEntries(p.value) }
}

// The saved list (chordMovesSavedProgressions): [{ name, chords, savedAt }].
// Readable whatever the entitlement; nothing is gated here (OQ-15 open).
export function readSavedProgressions(raw) {
  const p = parseJson(raw)
  if (p.empty) return { readerVersion: READER_VERSION, status: 'empty', reasons: [], progressions: [], rejected: [] }
  if (p.error) return { readerVersion: READER_VERSION, status: 'rejected', reasons: [p.error], progressions: [], rejected: [] }
  if (!Array.isArray(p.value)) return { readerVersion: READER_VERSION, status: 'rejected', reasons: ['saved progressions are not a list'], progressions: [], rejected: [] }
  const progressions = []
  const rejected = []
  p.value.forEach((item, index) => {
    if (!isPlainObject(item)) return rejected.push({ index, reasons: ['not an object'] })
    const reasons = []
    if (typeof item.name !== 'string') reasons.push('name missing or not text')
    if (!Array.isArray(item.chords)) reasons.push('chords missing or not a list')
    if (reasons.length) return rejected.push({ index, reasons })
    progressions.push({
      index,
      name: item.name,
      savedAt: typeof item.savedAt === 'string' || typeof item.savedAt === 'number' ? item.savedAt : null,
      ...readEntries(item.chords),
    })
  })
  return { readerVersion: READER_VERSION, status: 'ok', reasons: [], progressions, rejected }
}

// Reads both keys through a getter only (for example safeStorage.getItem).
// There is no setter: this function cannot change Chord Moves' data.
export function readChordMovesStorage(getItem) {
  const get = key => {
    try { return { raw: getItem(key) } } catch { return { failed: true } }
  }
  const cur = get(STORAGE_KEYS.current)
  const sav = get(STORAGE_KEYS.saved)
  return {
    readerVersion: READER_VERSION,
    current: cur.failed
      ? { readerVersion: READER_VERSION, status: 'rejected', reasons: ['storage could not be read'], chords: [], rejected: [], complete: false, count: 0 }
      : readCurrentProgression(cur.raw),
    saved: sav.failed
      ? { readerVersion: READER_VERSION, status: 'rejected', reasons: ['storage could not be read'], progressions: [], rejected: [] }
      : readSavedProgressions(sav.raw),
  }
}
