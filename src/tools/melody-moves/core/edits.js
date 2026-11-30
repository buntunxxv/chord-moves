// Edit operations on a composition: the D1 editing rules R1–R12, exactly.
//
// Each operation is pure. It returns { composition, changed, reports } and,
// where it creates notes, `newIds`. When nothing can change (a boundary stop,
// a blocked move, a no-op) it returns the same composition, changed: false,
// and a report saying why where D1 asks for one. Every side effect on another
// note (replaced, shortened, removed, trimmed, capped) is reported, so the
// status line (D1-R29) can name it.
//
// Report messages follow the language rules (AP 32); edits.test.js checks
// every message against the banned words.
//
// Invalid input from a caller (a pitch outside the range, a tick off the
// semiquaver grid, an unknown note id) is a programming fault and throws.
import { FEELS, GRID_STEP_VALUES, LOOP_BAR_OPTIONS, MIN_NOTE_TICKS, TEMPO_MAX, TEMPO_MIN, TICKS_PER_BAR } from './constants.js'
import { findNote, loopEnd, nextNoteAfter, noteEnd, sortNotes } from './composition.js'
import { FRAME_TYPES, frameStep, isValidPitchClass } from './frame.js'
import { PITCH_CLASS_NAMES, inPlayableRange, pitchName } from './pitch.js'
import { harmonyForLoop, loopChangeChordEffects } from './chordEdits.js'
import { chordSymbol } from './harmony.js'

const same = (composition, reports = []) => ({ composition, changed: false, reports })
const done = (composition, reports = [], extra = {}) => ({ composition, changed: true, reports, ...extra })
const report = (kind, message, noteId = null) => ({ kind, message, noteId })

function requireNote(c, id) {
  const n = findNote(c, id)
  if (!n) throw new RangeError(`No note with id ${id}`)
  return n
}
function requireTick(tick, what = 'tick') {
  if (!Number.isInteger(tick) || tick % MIN_NOTE_TICKS) throw new RangeError(`${what} ${tick} is not on the semiquaver grid`)
}
function requirePitch(pitch) {
  if (!inPlayableRange(pitch)) throw new RangeError(`Pitch ${pitch} is outside the playable range`)
}
function requireStep(step) {
  if (!GRID_STEP_VALUES.includes(step)) throw new RangeError(`Grid step ${step} is not 3, 6 or 12`)
}

// Puts `subject` among `others` (which already satisfy the invariant and do
// not include it) by D1-R2: a note that sounds through the subject's start is
// shortened to end there; the subject is shortened to end where the next note
// starts. Caller guarantees no other note starts exactly at subject.start.
// `cappedMessage(next)` words the report when the subject itself is cut.
function settle(others, subject, cappedMessage) {
  const reports = []
  const notes = others.map(n => {
    if (n.start < subject.start && noteEnd(n) > subject.start) {
      reports.push(report('shortened', `${pitchName(n.pitch)} shortened to end where ${pitchName(subject.pitch)} starts`, n.id))
      return { ...n, length: subject.start - n.start }
    }
    return n
  })
  let placed = subject
  const next = nextNoteAfter(notes, subject.start)
  if (next && next.start < noteEnd(subject)) {
    placed = { ...subject, length: next.start - subject.start }
    reports.push(report('shortened', cappedMessage(next), subject.id))
  }
  return { notes: sortNotes([...notes, placed]), reports }
}

// D1-R3 Place a note at `tick` with `length` (the grid step).
export function placeNote(c, { tick, pitch, length }) {
  requireTick(tick)
  requirePitch(pitch)
  requireStep(length)
  const L = loopEnd(c)
  if (tick < 0) throw new RangeError(`tick ${tick} is before the loop start`)
  if (tick >= L) return same(c)
  const reports = []
  let others = c.notes
  const existing = c.notes.find(n => n.start === tick)
  if (existing) {
    reports.push(report('replaced', `Replaced ${pitchName(existing.pitch)}`, existing.id))
    others = c.notes.filter(n => n !== existing)
  }
  const id = c.nextId
  let subject = { id, pitch, start: tick, length }
  if (noteEnd(subject) > L) {
    subject = { ...subject, length: L - tick }
    // Reported below only if the next note does not cut it shorter still.
  }
  const settled = settle(others, subject, next => `New note shortened to fit before ${pitchName(next.pitch)}`)
  reports.push(...settled.reports)
  const placed = settled.notes.find(n => n.id === id)
  if (tick + length > L && noteEnd(placed) === L) reports.push(report('capped', 'New note shortened to fit the loop end', id))
  return done({ ...c, notes: settled.notes, nextId: id + 1 }, reports, { newIds: [id] })
}

// D1-R4 Move in time to `start`, clamped so the note stays inside the loop.
// A move whose start lands exactly on another note's start is blocked.
export function moveNoteTo(c, id, start) {
  requireTick(start, 'start')
  const n = requireNote(c, id)
  const L = loopEnd(c)
  const target = Math.min(Math.max(start, 0), L - n.length)
  if (target === n.start) {
    if (start < n.start) return same(c, [report('boundary', 'At the loop start', id)])
    if (start > n.start) return same(c, [report('boundary', 'At the loop end', id)])
    return same(c)
  }
  const occupant = c.notes.find(o => o.id !== id && o.start === target)
  if (occupant) return same(c, [report('blocked', `${pitchName(occupant.pitch)} already starts there`, id)])
  const others = c.notes.filter(o => o.id !== id)
  const settled = settle(others, { ...n, start: target }, next => `${pitchName(n.pitch)} shortened to end where ${pitchName(next.pitch)} starts`)
  return done({ ...c, notes: settled.notes }, settled.reports)
}

// D1-R4 Earlier (-1) or Later (+1) by one grid step.
export function moveNoteBy(c, id, direction, step) {
  requireStep(step)
  const n = requireNote(c, id)
  return moveNoteTo(c, id, n.start + direction * step)
}

// D1-R5 Move in pitch by semitone, or by step in the working frame. Never
// changes timing.
export function movePitch(c, id, { semitones = 0, frameSteps = 0 }) {
  const n = requireNote(c, id)
  const direction = Math.sign(semitones || frameSteps)
  if (!direction) return same(c)
  const target = semitones ? n.pitch + semitones : frameStep(n.pitch, c.tonalCentre.frame, direction)
  if (target === null || !inPlayableRange(target)) {
    return same(c, [report('boundary', direction > 0 ? 'At the top of the range' : 'At the bottom of the range', id)])
  }
  return done(replaceNote(c, { ...n, pitch: target }))
}

// "Giving a pitch" (D1-R21) and any direct pitch set.
export function setNotePitch(c, id, pitch) {
  requirePitch(pitch)
  const n = requireNote(c, id)
  if (n.pitch === pitch) return same(c)
  return done(replaceNote(c, { ...n, pitch }))
}

function replaceNote(c, note) {
  return { ...c, notes: c.notes.map(n => (n.id === note.id ? note : n)) }
}

// Where a note's end may reach: the next note's start, or the loop end.
function endCap(c, n) {
  const next = nextNoteAfter(c.notes, n.start, n.id)
  return next ? { tick: Math.min(next.start, loopEnd(c)), next } : { tick: loopEnd(c), next: null }
}
const capMessage = (cap, prefix) => (cap.next ? `${prefix} ${pitchName(cap.next.pitch)}` : `${prefix} the loop end`)

// D1-R6 Longer: one grid step, capped at the next note's start and the loop end.
export function lengthenNote(c, id, step) {
  requireStep(step)
  const n = requireNote(c, id)
  const cap = endCap(c, n)
  if (noteEnd(n) >= cap.tick) return same(c, [report('boundary', capMessage(cap, 'Already reaches'), id)])
  const end = Math.min(noteEnd(n) + step, cap.tick)
  const reports = end < noteEnd(n) + step ? [report('capped', capMessage(cap, 'Longer stops at'), id)] : []
  return done(replaceNote(c, { ...n, length: end - n.start }), reports)
}

// D1-R6 Shorter: one grid step, never below 3 ticks.
export function shortenNote(c, id, step) {
  requireStep(step)
  const n = requireNote(c, id)
  if (n.length <= MIN_NOTE_TICKS) return same(c, [report('boundary', 'Already the shortest length', id)])
  return done(replaceNote(c, { ...n, length: Math.max(MIN_NOTE_TICKS, n.length - step) }))
}

// D1-R6 End handle: snaps to grid-step positions, with the same caps and
// minimum as Longer and Shorter. `end` may be any tick (a drag position).
export function setNoteEnd(c, id, end, step) {
  requireStep(step)
  const n = requireNote(c, id)
  const cap = endCap(c, n)
  const snapped = Math.round(end / step) * step
  const target = Math.min(Math.max(snapped, n.start + MIN_NOTE_TICKS), cap.tick)
  if (target === noteEnd(n)) {
    return same(c, snapped > cap.tick ? [report('boundary', capMessage(cap, 'Already reaches'), id)] : [])
  }
  const reports = snapped > cap.tick ? [report('capped', capMessage(cap, 'Longer stops at'), id)] : []
  return done(replaceNote(c, { ...n, length: target - n.start }), reports)
}

// D1-R8 Delete.
export function deleteNote(c, id) {
  const n = requireNote(c, id)
  return done({ ...c, notes: c.notes.filter(o => o.id !== id) }, [report('removed', `Deleted ${pitchName(n.pitch)}`, id)])
}

// D1-R9 What shortening the loop to `bars` would change, for the
// confirmation that names it. Lengthening changes no note or chord.
export function loopChangeEffects(c, bars) {
  const L = bars * TICKS_PER_BAR
  const chords = loopChangeChordEffects(c, bars)
  return {
    removed: c.notes.filter(n => n.start >= L),
    trimmed: c.notes.filter(n => n.start < L && noteEnd(n) > L),
    chordsRemoved: chords.removed,
    chordsTrimmed: chords.trimmed,
  }
}

// D1-R9 Loop length. Lengthening adds empty bars; shortening removes notes
// starting at or after the new end and trims notes crossing it.
export function setLoopBars(c, bars) {
  if (!LOOP_BAR_OPTIONS.includes(bars)) throw new RangeError(`Loop length ${bars} is not 1, 2, 4 or 8 bars`)
  if (bars === c.loopBars) return same(c)
  const L = bars * TICKS_PER_BAR
  const { removed, trimmed, chordsRemoved, chordsTrimmed } = loopChangeEffects(c, bars)
  const notes = c.notes
    .filter(n => n.start < L)
    .map(n => (noteEnd(n) > L ? { ...n, length: L - n.start } : n))
  const plural = (k, word) => `${k} ${word}${k === 1 ? '' : 's'}`
  const reports = [report('loop', `Loop is now ${plural(bars, 'bar')}`)]
  if (removed.length) reports.push(report('removed', `Removed ${plural(removed.length, 'note')} after the new loop end: ${removed.map(n => pitchName(n.pitch)).join(', ')}`))
  if (trimmed.length) reports.push(report('shortened', `Shortened ${trimmed.map(n => pitchName(n.pitch)).join(', ')} to end at the new loop end`))
  if (chordsRemoved.length) reports.push(report('removed', `Removed ${plural(chordsRemoved.length, 'chord')} at the new loop end: ${chordsRemoved.map(chordSymbol).join(', ')}`))
  if (chordsTrimmed.length) reports.push(report('shortened', `Shortened ${chordsTrimmed.map(chordSymbol).join(', ')} to end at the new loop end`))
  return done({ ...c, loopBars: bars, notes, harmony: harmonyForLoop(c, bars) }, reports)
}

// D1-R12 Clear melody.
export function clearNotes(c) {
  if (!c.notes.length) return same(c)
  const k = c.notes.length
  return done({ ...c, notes: [] }, [report('removed', `Cleared ${k} note${k === 1 ? '' : 's'}`)])
}

// Tempo 40–160 (AP 40). Typed values are rounded and kept inside the range.
export function setTempo(c, bpm) {
  if (!Number.isFinite(bpm)) throw new RangeError(`Tempo ${bpm} is not a number`)
  const rounded = Math.round(bpm)
  const tempo = Math.min(Math.max(rounded, TEMPO_MIN), TEMPO_MAX)
  const reports = rounded > TEMPO_MAX ? [report('boundary', `${TEMPO_MAX} BPM is the fastest`)]
    : rounded < TEMPO_MIN ? [report('boundary', `${TEMPO_MIN} BPM is the slowest`)] : []
  if (tempo === c.tempo) return same(c, reports)
  return done({ ...c, tempo }, reports)
}

export function setFeel(c, feel) {
  if (!FEELS.includes(feel)) throw new RangeError(`Unknown feel ${feel}`)
  if (feel === c.feel) return same(c)
  return done({ ...c, feel })
}

// Tonal centre (AP 48, 57; Product Specification sections 4 and 5). The
// working frame is home + frame type. Only these three explicit author
// actions change it, and each is one undoable action:
//
//   setHome               the author chooses the home note, optionally with a
//                         frame type in the same action. The frame's tonic
//                         and the intended centre are set together, so the
//                         author's intended centre always becomes the working
//                         frame's home. The frame type is kept unless given.
//   applySuggestedCentre  the author applies a suggested reading (home and
//                         frame type). Same effect as setHome with both; it is
//                         recorded as the author's decision. The inferred
//                         reading itself is left untouched.
//   setFrameType          the author changes the frame type only. The home
//                         (frame tonic) and the intended centre do not change;
//                         with no home chosen yet, the intended centre stays
//                         unset and the home stays C.
//
// After any of them the frame's source is "author". The inferred centre is
// never written by an edit (M3 analysis fills it), and no other action
// changes the frame or the intended centre.
function requireFrameType(type) {
  if (!Object.hasOwn(FRAME_TYPES, type)) throw new RangeError(`Unknown frame type ${type}`)
}

function withHome(c, tonic, type) {
  const tc = c.tonalCentre
  const frame = { tonic, type, source: 'author' }
  if (tc.intendedCentre === tonic && tc.frame.tonic === tonic && tc.frame.type === type && tc.frame.source === 'author') return same(c)
  const reports = [report('frame', `Home is now ${PITCH_CLASS_NAMES[tonic]}, ${FRAME_TYPES[type].name}`)]
  return done({ ...c, tonalCentre: { ...tc, frame, intendedCentre: tonic } }, reports)
}

export function setHome(c, { tonic, type = c.tonalCentre.frame.type }) {
  if (!isValidPitchClass(tonic)) throw new RangeError(`Invalid home ${tonic}`)
  requireFrameType(type)
  return withHome(c, tonic, type)
}

export function applySuggestedCentre(c, { tonic, type }) {
  if (!isValidPitchClass(tonic)) throw new RangeError(`Invalid suggested home ${tonic}`)
  requireFrameType(type)
  return withHome(c, tonic, type)
}

export function setFrameType(c, type) {
  requireFrameType(type)
  const tc = c.tonalCentre
  if (tc.frame.type === type && tc.frame.source === 'author') return same(c)
  const frame = { ...tc.frame, type, source: 'author' }
  const reports = [report('frame', `Frame is now ${PITCH_CLASS_NAMES[frame.tonic]} ${FRAME_TYPES[type].name}`)]
  return done({ ...c, tonalCentre: { ...tc, frame } }, reports)
}

// D1-R20 Quantising one tap pass. `taps` are { start, length } in ticks
// (may be fractional) from the loop start. Starts go to the nearest grid
// step, ties earlier; lengths are the held time quantised the same way, at
// least one step. Taps landing at or after the loop end are dropped; two taps
// on the same step keep the first.
export function quantiseTaps(taps, step, loopTicks) {
  requireStep(step)
  const nearest = t => Math.ceil(t / step - 0.5) * step
  const seen = new Set()
  const out = []
  for (const tap of [...taps].sort((a, b) => a.start - b.start)) {
    const start = Math.max(0, nearest(tap.start))
    if (start >= loopTicks || seen.has(start)) continue
    seen.add(start)
    out.push({ start, length: Math.max(step, nearest(tap.length)) })
  }
  return out
}

// D1-R20 Applying a quantised pass: each tapped note is placed by D1-R2/R3
// with its own length (capped at the loop end). One applied pass is one
// action; `rhythmPassEffects` names what it would do to existing notes so the
// author can Apply or Discard first.
export function applyRhythmPass(c, { taps, step, pitch }) {
  requirePitch(pitch)
  const L = loopEnd(c)
  const notes = quantiseTaps(taps, step, L)
  if (!notes.length) return same(c)
  let comp = c
  const newIds = []
  for (const q of notes) {
    const existing = comp.notes.find(n => n.start === q.start)
    const others = existing ? comp.notes.filter(n => n !== existing) : comp.notes
    const id = comp.nextId
    const subject = { id, pitch, start: q.start, length: Math.min(q.length, L - q.start) }
    const settled = settle(others, subject, () => '')
    comp = { ...comp, notes: settled.notes, nextId: id + 1 }
    newIds.push(id)
  }
  const effects = passEffects(c, comp, newIds)
  const reports = [report('placed', `Rhythm added: ${newIds.length} note${newIds.length === 1 ? '' : 's'}`)]
  if (effects.replaced.length) reports.push(report('replaced', `Replaced ${effects.replaced.map(n => pitchName(n.pitch)).join(', ')}`))
  if (effects.shortened.length) reports.push(report('shortened', `Shortened ${effects.shortened.map(n => pitchName(n.pitch)).join(', ')}`))
  return done(comp, reports, { newIds })
}

function passEffects(before, after, newIds) {
  const replaced = []
  const shortened = []
  for (const n of before.notes) {
    const now = findNote(after, n.id)
    if (!now) replaced.push(n)
    else if (now.length < n.length) shortened.push(n)
  }
  return { replaced, shortened, newIds }
}

// What a pass would replace or shorten among existing notes (D1-R20's Apply /
// Discard check). Empty lists mean it applies directly.
export function rhythmPassEffects(c, { taps, step, pitch }) {
  const result = applyRhythmPass(c, { taps, step, pitch })
  if (!result.changed) return { replaced: [], shortened: [], newIds: [] }
  return passEffects(c, result.composition, result.newIds)
}
