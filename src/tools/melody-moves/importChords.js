// "Use chords from Chord Moves" (M2 PR 3; AP 43; AC-16, AC-28). Browser
// adapter: reads Chord Moves' two keys through safeStorage, exactly as
// Chord Moves itself reads them (including its in-memory fallback when the
// browser blocks storage), hands the raw strings to the shared, versioned
// reader, and offers the current progression and every saved one as import
// options. Saved progressions are readable whatever the entitlement: no
// gate is added (OQ-15 stays open).
//
// Read-only (AP 43): only a getter is ever passed on, and nothing here can
// write to Chord Moves' data; importChords.test.js checks the stored strings
// are byte-identical before and after. The import itself is the pure core
// action (core/importHarmony.js), dispatched as one undo step.
import { safeStorage } from '../../utils/safeStorage.js'
import { READER_VERSION, readChordMovesStorage } from '../../shared/progression/index.js'

// One option's entries, in the progression's own order: the reader's record
// where it accepted the entry, or its reasons where it did not, so nothing is
// dropped silently.
function entriesOf(read) {
  const entries = Array.from({ length: read.count ?? 0 }, () => null)
  for (const record of read.chords) entries[record.index] = { record }
  for (const r of read.rejected) entries[r.index] = { record: null, reasons: r.reasons, symbol: null }
  return entries
}

function option(id, kind, name, savedAt, read) {
  return {
    id,
    kind,
    name,
    savedAt,
    total: read.count ?? 0,
    importable: read.chords.length,
    unreadable: read.rejected.length,
    entries: entriesOf(read),
  }
}

// -> { readerVersion, options: [...], problems: [...] }
//   options: the current progression (if it has any entries) and each saved
//            progression, in Chord Moves' order
//   problems: what could not be read at all, with the reader's reasons
export function readImportOptions(getItem = key => safeStorage.getItem(key)) {
  const all = readChordMovesStorage(getItem)
  const options = []
  const problems = []
  if (all.current.status === 'ok' && all.current.count > 0) options.push(option('current', 'current', null, null, all.current))
  else if (all.current.status === 'rejected') problems.push({ what: 'the current progression', reasons: all.current.reasons })
  if (all.saved.status === 'ok') {
    for (const p of all.saved.progressions) {
      if (p.status === 'ok') options.push(option(`saved:${p.index}`, 'saved', p.name, p.savedAt, p))
      else problems.push({ what: `saved progression "${p.name}"`, reasons: p.reasons })
    }
    for (const r of all.saved.rejected) problems.push({ what: `saved progression ${r.index + 1}`, reasons: r.reasons })
  } else if (all.saved.status === 'rejected') problems.push({ what: 'the saved progressions', reasons: all.saved.reasons })
  return { readerVersion: READER_VERSION, options, problems }
}

// The editor action for importing an option (start: the first of the 8
// chords to import, for a progression of more than 8).
export function importAction(opt, { start = 0 } = {}) {
  return {
    type: 'importProgression',
    entries: opt.entries,
    start,
    source: { kind: opt.kind, name: opt.name, savedAt: opt.savedAt ?? null, readerVersion: READER_VERSION },
  }
}
