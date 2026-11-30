// Chord edits (M2 PR 2; M2 brief PR 2, AP 130). Pure, with the same
// contract as the melody edits (edits.js): each returns
// { composition, changed, reports } (and newIds where it creates a chord);
// when nothing can change it returns the same composition with changed:
// false and, where useful, a report saying why. Every side effect on another
// chord (replaced, shortened) is reported, and one edit is one undo step
// (editor.js), side effects included.
//
// Records come from the shared reader or resolver as plain data. A request
// that needs new sounding pitches (another chord, another bass, another
// voicing choice) is resolved outside the core first; these edits only
// check the record's shape and store a copy. A record that does not fit the
// edit (a "voicing change" whose stored pitches differ, say) is a caller
// fault and throws.
//
// Chord timing (Decision E): starts and lengths on the semiquaver grid, at
// least a crotchet long, never overlapping, inside the loop. Placing a chord
// where another starts replaces it; a chord sounding through the new start is
// shortened to end there; the new chord ends where the next chord starts.
// Where that would leave any chord shorter than a crotchet, the edit is
// blocked and says why (nothing is changed).
import { GRID_STEP_VALUES, MIN_NOTE_TICKS, TICKS_PER_BAR } from './constants.js'
import { MIN_CHORD_TICKS, chordEnd, chordSymbol, findChord, requireChordRecord, sortChords } from './harmony.js'

const same = (composition, reports = []) => ({ composition, changed: false, reports })
const done = (composition, reports = [], extra = {}) => ({ composition, changed: true, reports, ...extra })
const report = (kind, message, chordId = null) => ({ kind, message, chordId, noteId: null })
const loopEndOf = c => c.loopBars * TICKS_PER_BAR

function requireChord(c, id) {
  const ch = findChord(c, id)
  if (!ch) throw new RangeError(`No chord with id ${id}`)
  return ch
}
function requireTick(tick, what = 'tick') {
  if (!Number.isInteger(tick) || tick % MIN_NOTE_TICKS) throw new RangeError(`${what} ${tick} is not on the semiquaver grid`)
}
function requireLength(length) {
  requireTick(length, 'length')
  if (length < MIN_CHORD_TICKS) throw new RangeError(`A chord is at least ${MIN_CHORD_TICKS} ticks long, not ${length}`)
}
function requireStep(step) {
  if (!GRID_STEP_VALUES.includes(step)) throw new RangeError(`Grid step ${step} is not 3, 6 or 12`)
}

// Puts `subject` among `others` (valid, sorted, without the subject, none
// starting at subject.start). Returns { harmony, reports } or { blocked }.
function settle(others, subject, L) {
  const reports = []
  let harmony = others
  const through = others.find(o => o.start < subject.start && chordEnd(o) > subject.start)
  if (through) {
    const length = subject.start - through.start
    if (length < MIN_CHORD_TICKS) return { blocked: `${chordSymbol(through)} would be shorter than a crotchet` }
    harmony = others.map(o => (o === through ? { ...o, length } : o))
    reports.push(report('shortened', `${chordSymbol(through)} shortened to end where ${chordSymbol(subject)} starts`, through.id))
  }
  const next = harmony.find(o => o.start > subject.start)
  const cap = Math.min(next ? next.start : L, L)
  let placed = subject
  if (chordEnd(subject) > cap) {
    if (cap - subject.start < MIN_CHORD_TICKS) {
      return { blocked: next && next.start < L ? `No room for a chord before ${chordSymbol(next)}` : 'No room for a chord before the loop end' }
    }
    placed = { ...subject, length: cap - subject.start }
    reports.push(report('shortened', next && next.start <= L && cap === next.start
      ? `${chordSymbol(subject)} shortened to fit before ${chordSymbol(next)}`
      : `${chordSymbol(subject)} shortened to fit the loop end`, subject.id))
  }
  return { harmony: sortChords([...harmony, placed]), reports }
}

// Add a chord at `start` for `length` ticks.
export function addChord(c, { start, length, record }) {
  requireTick(start, 'start')
  requireLength(length)
  if (start < 0) throw new RangeError(`start ${start} is before the loop start`)
  const chord = requireChordRecord(record)
  const L = loopEndOf(c)
  if (start >= L) return same(c, [report('boundary', 'At the loop end')])
  const reports = []
  let others = c.harmony
  const existing = c.harmony.find(ch => ch.start === start)
  if (existing) {
    reports.push(report('replaced', `Replaced ${chordSymbol(existing)}`, existing.id))
    others = c.harmony.filter(ch => ch !== existing)
  }
  const id = c.nextChordId
  const settled = settle(others, { id, start, length, chord }, L)
  if (settled.blocked) return same(c, [report('blocked', settled.blocked)])
  return done({ ...c, harmony: settled.harmony, nextChordId: id + 1 }, [...reports, ...settled.reports], { newIds: [id] })
}

function withChord(c, chord) {
  return { ...c, harmony: c.harmony.map(ch => (ch.id === chord.id ? chord : ch)) }
}
const sameRecord = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Another chord in the same place and time (a different symbol, type or root).
export function replaceChord(c, id, record) {
  const ch = requireChord(c, id)
  const chord = requireChordRecord(record)
  if (sameRecord(ch.chord, chord)) return same(c)
  return done(withChord(c, { ...ch, chord }), [report('replaced', `${chordSymbol(ch)} is now ${chord.identity.symbol}`, id)])
}

// A new voicing choice (Close, Drop-2, Split). As in Chord Moves, only the
// voicing choice changes: the symbol and stored pitches must be the same.
export function changeVoicingChoice(c, id, record) {
  const ch = requireChord(c, id)
  const chord = requireChordRecord(record)
  if (chord.identity.symbol !== ch.chord.identity.symbol || chord.stored.notes.join(' ') !== ch.chord.stored.notes.join(' ')) {
    throw new RangeError('A voicing change keeps the chord and its stored pitches; this record changes them')
  }
  if (chord.stored.voicingChoice === ch.chord.stored.voicingChoice) return same(c)
  return done(withChord(c, { ...ch, chord }), [report('voicing', `${chordSymbol(ch)} voicing changed`, id)])
}

// A new bass (or none) for a builder chord: same root and type, another
// slash bass, resolved by Chord Moves' own rule outside the core.
export function changeBass(c, id, record) {
  const ch = requireChord(c, id)
  const chord = requireChordRecord(record)
  const key = ch.chord.identity.catalogueKey ?? null
  if (!key || chord.identity.catalogueKey !== key) throw new RangeError('A bass change keeps the chord\'s root and type; this record changes them')
  if ((chord.identity.bass?.pc ?? null) === (ch.chord.identity.bass?.pc ?? null)) return same(c)
  return done(withChord(c, { ...ch, chord }), [report('bass', `${chordSymbol(ch)} is now ${chord.identity.symbol}`, id)])
}

export function deleteChord(c, id) {
  const ch = requireChord(c, id)
  return done({ ...c, harmony: c.harmony.filter(o => o.id !== id) }, [report('removed', `Deleted ${chordSymbol(ch)}`, id)])
}

// Move a chord to `start`, keeping its length, clamped inside the loop.
export function moveChordTo(c, id, start) {
  requireTick(start, 'start')
  const ch = requireChord(c, id)
  const L = loopEndOf(c)
  const target = Math.min(Math.max(start, 0), L - ch.length)
  if (target === ch.start) {
    if (start < ch.start) return same(c, [report('boundary', 'At the loop start', id)])
    if (start > ch.start) return same(c, [report('boundary', 'At the loop end', id)])
    return same(c)
  }
  const occupant = c.harmony.find(o => o.id !== id && o.start === target)
  if (occupant) return same(c, [report('blocked', `${chordSymbol(occupant)} already starts there`, id)])
  const settled = settle(c.harmony.filter(o => o.id !== id), { ...ch, start: target }, L)
  if (settled.blocked) return same(c, [report('blocked', settled.blocked, id)])
  return done({ ...c, harmony: settled.harmony }, settled.reports)
}

export function moveChordBy(c, id, direction, step) {
  requireStep(step)
  const ch = requireChord(c, id)
  return moveChordTo(c, id, ch.start + direction * step)
}

// Where a chord's end may reach: the next chord's start, or the loop end.
function endCap(c, ch) {
  const next = c.harmony.find(o => o.id !== ch.id && o.start > ch.start)
  const L = loopEndOf(c)
  return next && next.start < L ? { tick: next.start, next } : { tick: L, next: null }
}
const capMessage = (cap, prefix) => (cap.next ? `${prefix} ${chordSymbol(cap.next)}` : `${prefix} the loop end`)

// Set a chord's length (an end handle or a typed length), capped like notes:
// at the next chord's start and the loop end, never below a crotchet.
export function setChordLength(c, id, length) {
  requireTick(length, 'length')
  const ch = requireChord(c, id)
  const cap = endCap(c, ch)
  const target = Math.min(Math.max(length, MIN_CHORD_TICKS), cap.tick - ch.start)
  const reports = []
  if (length > cap.tick - ch.start) reports.push(report('capped', capMessage(cap, 'Longer stops at'), id))
  if (length < MIN_CHORD_TICKS) reports.push(report('boundary', 'Already the shortest chord length', id))
  if (target === ch.length) return same(c, reports.map(r => (r.kind === 'capped' ? report('boundary', capMessage(cap, 'Already reaches'), id) : r)))
  return done(withChord(c, { ...ch, length: target }), reports)
}

export function lengthenChord(c, id, step) {
  requireStep(step)
  const ch = requireChord(c, id)
  return setChordLength(c, id, ch.length + step)
}

export function shortenChord(c, id, step) {
  requireStep(step)
  const ch = requireChord(c, id)
  return setChordLength(c, id, ch.length - step)
}

export function clearHarmony(c) {
  if (!c.harmony.length) return same(c)
  const k = c.harmony.length
  return done({ ...c, harmony: [] }, [report('removed', `Cleared ${k} chord${k === 1 ? '' : 's'}`)])
}

// D1-R9 for chords: what shortening the loop to `bars` would do to them.
// Chords starting at or after the new end are removed; a chord crossing it
// is trimmed, or removed if less than a crotchet of it would be left.
export function loopChangeChordEffects(c, bars) {
  const L = bars * TICKS_PER_BAR
  return {
    removed: c.harmony.filter(ch => ch.start >= L || (chordEnd(ch) > L && L - ch.start < MIN_CHORD_TICKS)),
    trimmed: c.harmony.filter(ch => ch.start < L && chordEnd(ch) > L && L - ch.start >= MIN_CHORD_TICKS),
  }
}

export function harmonyForLoop(c, bars) {
  const L = bars * TICKS_PER_BAR
  const { removed } = loopChangeChordEffects(c, bars)
  return c.harmony
    .filter(ch => !removed.includes(ch))
    .map(ch => (chordEnd(ch) > L ? { ...ch, length: L - ch.start } : ch))
}
