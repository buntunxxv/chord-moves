// Chord resolver (M2 PR 1; AP 130).
//
// The Melody Moves core never computes a voicing. Any edit that needs new
// sounding pitches (a chord chosen from the catalogue, a bass change, a
// voicing-choice change) is resolved here first, with the same functions
// Chord Moves uses:
//   CHORD_DATA            the stored pitches of each builder chord;
//   computeSlashNotes     the slash bass (Chord Moves' own rule);
//   appendSlashSymbol     the slash symbol;
//   readEntry             the four-layer record, whose sounding pitches come
//                         from computePlaybackProgression.
// The result is plain data, passed into a pure, undoable core edit (PR 2),
// which stores it; undo restores the previous record without recomputing.
//
// Each function returns { ok: true, record, entry } or { ok: false, reason }.
// A requested voicing whose sounding pitches fall outside the MIDI range is
// refused with the reader's limitation as the reason: nothing is stored, and
// no note is transposed, removed or substituted.
// `entry` is the chord exactly as Chord Moves would store it.
// Where an input is unknown (an observed-only chord has no known root), the
// edit is unavailable and the reason says why. Nothing is guessed.
import { CHORD_DATA } from '../../chordData.js'
import { toDataKey } from '../../utils/chordSelectionLookup.js'
import { appendSlashSymbol, computeSlashNotes } from '../../utils/slashChord.js'
import { CHORD_CATALOGUE, CHORD_ROOTS, CHORD_TYPES, BASS_PITCH_CLASSES } from '../../tools/melody-moves/core/chordCatalogue.generated.js'
import { readEntry } from './reader.js'

const fail = reason => ({ ok: false, reason })
const limited = record => (record.limitations.length ? fail(record.limitations.join('; ')) : null)

// A chord from the 25 types, as Chord Moves' builder adds it: base pitches
// from CHORD_DATA, the slash bass by computeSlashNotes, the symbol by
// appendSlashSymbol, the voicing choice stored on the chord.
//   request: { root, typeId, bass = null, voicingChoice = 0 }
export function resolveChord({ root, typeId, bass = null, voicingChoice = 0 } = {}) {
  if (!CHORD_ROOTS.includes(root)) return fail(`"${root}" is not one of the chord roots`)
  const type = CHORD_TYPES.find(t => t.id === typeId)
  if (!type) return fail(`"${typeId}" is not one of the 25 chord types`)
  if (![0, 1, 2].includes(voicingChoice)) return fail('the voicing choice is Close (0), Drop-2 (1) or Split (2)')
  const key = toDataKey(root, type.quality, type.extension)
  const data = key && CHORD_DATA[key]
  if (!data || !CHORD_CATALOGUE[key]) return fail(`no stored pitches for ${root}${type.suffix}`)
  let bassPc = 'none'
  if (bass !== null && bass !== 'none') {
    if (!BASS_PITCH_CLASSES.includes(bass)) return fail(`"${bass}" is not one of the bass choices`)
    if (!type.slashEligible) return fail(`${root}${type.suffix} has no slash bass in Chord Moves`)
    bassPc = bass
  }
  const symbol = appendSlashSymbol(`${root}${type.suffix}`, bassPc, root)
  const notes = computeSlashNotes(data.notes, bassPc, root)
  const entry = { chord: symbol, notes, guitarPositionIndex: 0, keysPositionIndex: voicingChoice }
  const record = readEntry(entry, 0)
  if (record.status !== 'ok') return fail(record.reasons.join('; '))
  return limited(record) ?? { ok: true, record, entry }
}

// A new voicing choice for any accepted chord. Chord Moves changes only the
// stored keysPositionIndex; the stored pitches stay as they are.
export function resolveVoicingChoice(record, voicingChoice) {
  if (!record || record.status !== 'ok') return fail('there is no chord to change')
  if (![0, 1, 2].includes(voicingChoice)) return fail('the voicing choice is Close (0), Drop-2 (1) or Split (2)')
  const entry = { chord: record.identity.symbol, notes: [...record.stored.notes], keysPositionIndex: voicingChoice }
  const next = readEntry(entry, record.index)
  if (next.status !== 'ok') return fail(next.reasons.join('; '))
  return limited(next) ?? { ok: true, record: next, entry }
}

// A new bass (or none) for a chord. Only builder chords can be re-based:
// that needs the root, the type and Chord Moves' unslashed pitches. A named
// or observed chord keeps its pitches as imported, and says why.
export function resolveBass(record, bass) {
  if (!record || record.status !== 'ok') return fail('there is no chord to change')
  const key = record.identity.catalogueKey
  if (record.identity.kind !== 'builder' || !key) {
    return fail(record.identity.kind === 'observed'
      ? 'this chord was imported as pitches only; its root is not known, so its bass cannot be changed here'
      : 'this chord is not one of the 25 Chord Moves types, so its bass cannot be changed here')
  }
  const c = CHORD_CATALOGUE[key]
  const voicingChoice = Math.min(record.stored.voicingChoice, 2)
  // Sounding pitches are preserved exactly (AP 128 D): re-basing rebuilds
  // from Chord Moves' builder pitches, so it is offered only when the stored
  // pitches are the builder's own for the current bass. Imported pitches
  // that differ (from MIDI import, say) are never silently replaced.
  const asBuilt = resolveChord({ root: c.root, typeId: c.typeId, bass: record.identity.bass?.name ?? null, voicingChoice })
  if (!asBuilt.ok || asBuilt.entry.notes.join(' ') !== record.stored.notes.join(' ')) {
    return fail('this chord\'s stored pitches differ from the Chord Moves builder\'s, so changing its bass here would replace them')
  }
  return resolveChord({ root: c.root, typeId: c.typeId, bass, voicingChoice })
}
