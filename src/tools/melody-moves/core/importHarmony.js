// Importing chords (M2 PR 3; AP 43, 57; Decision E; AC-16, AC-23c, AC-28).
// Pure: plain data in (the shared reader's records, as the import adapter
// passes them), a new composition out. The core never reads storage.
//
// Behaviour (Decision E):
//   - one bar per chord, from bar 1;
//   - at most 8 chords (AP 40 caps the loop at 8 bars). For a longer
//     progression the author picks which 8 consecutive chords (`start`), and
//     every other chord is named as not imported;
//   - the loop grows to the smallest of 1, 2, 4 or 8 bars that holds the
//     chords, and never shrinks;
//   - melody notes, tempo and feel are never changed;
//   - existing harmony is replaced (the harness asks first, naming how many
//     chords go); the whole import is one undo step;
//   - an entry the reader could not accept keeps its bar, empty, and is
//     named as not imported with the reader's reason: nothing is dropped
//     silently, and the chords after it keep their places;
//   - the working frame and the intended centre never change (AP 57). A key
//     reading of the imported chords is stored as the inferred centre, with
//     its reason, as a suggestion only.
import { LOOP_BAR_OPTIONS, TICKS_PER_BAR } from './constants.js'
import { checkChordRecord, sortChords } from './harmony.js'
import { readKeyFromChords } from './keyReading.js'
import { PITCH_CLASS_NAMES } from './pitch.js'
import { FRAME_TYPES } from './frame.js'

export const IMPORT_MAX_CHORDS = 8
export const IMPORT_SOURCES = Object.freeze(['current', 'saved'])

const same = (composition, reports = []) => ({ composition, changed: false, reports })
const report = (kind, message) => ({ kind, message, noteId: null, chordId: null })
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`

function requireSource(source) {
  if (!source || !IMPORT_SOURCES.includes(source.kind)) throw new RangeError('An import names its source: the current progression or a saved one')
  if (source.kind === 'saved' && typeof source.name !== 'string') throw new RangeError('A saved progression is imported by name')
  if (!Number.isInteger(source.readerVersion) || source.readerVersion < 1) throw new RangeError('An import names the reader version that read it')
}

// What an import would do, without doing it: for the confirmation (how many
// chords it replaces), the window choice and the reports.
//   entries: [{ record } | { record: null, reasons: [...], symbol? }] in the
//            progression's own order (everything the reader returned)
//   start:   index of the first chord to import (0 unless there are more
//            than 8)
export function planImport(c, { entries, start = 0 }) {
  if (!Array.isArray(entries)) throw new RangeError('An import is a list of chords')
  const lastStart = Math.max(0, entries.length - IMPORT_MAX_CHORDS)
  if (!Number.isInteger(start) || start < 0 || start > lastStart) throw new RangeError(`The first imported chord is 0 to ${lastStart}, not ${start}`)
  const chosen = entries.slice(start, start + IMPORT_MAX_CHORDS)
  const chords = []
  const notImported = []
  const symbolOf = e => e?.record?.identity?.symbol ?? e?.symbol ?? null
  entries.forEach((e, index) => {
    if (index < start || index >= start + IMPORT_MAX_CHORDS) notImported.push({ index, symbol: symbolOf(e), reason: 'outside the 8 chords chosen' })
  })
  chosen.forEach((e, i) => {
    const index = start + i
    const problems = e && e.record ? checkChordRecord(e.record) : null
    if (problems && !problems.length) chords.push({ bar: i, index, record: e.record })
    else {
      const reasons = problems?.length ? problems : (Array.isArray(e?.reasons) && e.reasons.length ? e.reasons : ['not a readable chord'])
      notImported.push({ index, symbol: symbolOf(e), reason: reasons.join('; ') })
    }
  })
  notImported.sort((a, b) => a.index - b.index)
  const needed = LOOP_BAR_OPTIONS.find(b => b >= chosen.length) ?? LOOP_BAR_OPTIONS.at(-1)
  return {
    window: { start, count: chosen.length, total: entries.length },
    chords,
    notImported,
    loopBars: Math.max(c.loopBars, needed),
    replaces: c.harmony,
  }
}

// The import itself: one action, one undo step.
//   source: { kind: 'current' | 'saved', name, savedAt, readerVersion }
export function importProgression(c, { entries, start = 0, source }) {
  requireSource(source)
  const plan = planImport(c, { entries, start })
  if (!plan.chords.length) {
    return same(c, [report('boundary', plan.window.total ? 'Nothing to import: none of these chords could be read' : 'Nothing to import: the progression is empty')])
  }
  const firstId = c.nextChordId
  const harmony = sortChords(plan.chords.map((ch, i) => ({
    id: firstId + i,
    start: ch.bar * TICKS_PER_BAR,
    length: TICKS_PER_BAR,
    chord: JSON.parse(JSON.stringify(ch.record)),
  })))
  const reading = readKeyFromChords(harmony.map(h => ({ record: h.chord, length: h.length })))
  const tc = c.tonalCentre
  const tonalCentre = reading
    ? { ...tc, inferredCentre: reading.tonic, inferredReading: { tonic: reading.tonic, type: reading.type, reason: reading.reason, source: 'import' } }
    : { ...tc, inferredCentre: null, inferredReading: null }
  const importInfo = {
    source: source.kind,
    name: source.kind === 'saved' ? source.name : null,
    savedAt: source.savedAt ?? null,
    readerVersion: source.readerVersion,
    window: plan.window,
    notImported: plan.notImported,
  }
  const from = source.kind === 'saved' ? `the saved progression "${source.name}"` : 'the current Chord Moves progression'
  const reports = [report('imported', `Imported ${plural(plan.chords.length, 'chord')} from ${from}, one bar each`)]
  if (plan.replaces.length) reports.push(report('replaced', `Replaced ${plan.replaces.length === 1 ? 'the chord' : `the ${plan.replaces.length} chords`} already here`))
  if (plan.loopBars !== c.loopBars) reports.push(report('loop', `Loop is now ${plural(plan.loopBars, 'bar')}`))
  if (plan.notImported.length) {
    reports.push(report('not-imported', `Not imported: ${plan.notImported.map(n => `${n.symbol ?? `chord ${n.index + 1}`} (${n.reason})`).join(', ')}`))
  }
  if (reading) {
    const name = `${PITCH_CLASS_NAMES[reading.tonic]} ${FRAME_TYPES[reading.type].name}`
    reports.push(report('suggestion', `Suggested reading: ${name}. ${reading.reason}. Your frame is unchanged.`))
  }
  return {
    composition: { ...c, harmony, nextChordId: firstId + harmony.length, loopBars: plan.loopBars, tonalCentre, importInfo },
    changed: true,
    reports,
    newIds: harmony.map(h => h.id),
  }
}

// Shape of composition.importInfo, for the invariant and restored data.
export function checkImportInfo(info) {
  if (info === null) return []
  const p = []
  if (!info || typeof info !== 'object') return ['import information invalid']
  if (!IMPORT_SOURCES.includes(info.source)) p.push('import source invalid')
  if (info.source === 'saved' ? typeof info.name !== 'string' : info.name !== null) p.push('import name invalid')
  if (!(info.savedAt === null || typeof info.savedAt === 'string' || Number.isFinite(info.savedAt))) p.push('import date invalid')
  if (!Number.isInteger(info.readerVersion) || info.readerVersion < 1) p.push('import reader version invalid')
  const w = info.window
  if (!w || ![w.start, w.count, w.total].every(Number.isInteger) || w.start < 0 || w.count < 1 || w.count > IMPORT_MAX_CHORDS || w.start + w.count > w.total) p.push('import window invalid')
  if (!Array.isArray(info.notImported) || !info.notImported.every(n => n && Number.isInteger(n.index) && typeof n.reason === 'string' && (n.symbol === null || typeof n.symbol === 'string'))) p.push('import not-imported list invalid')
  return p
}
