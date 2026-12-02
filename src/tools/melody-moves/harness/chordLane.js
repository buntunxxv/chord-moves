// The harness chord lane (M2 PR 5): what the unstyled /melody-moves page
// shows about the harmony, and the chord edits it offers, as plain functions
// tested in Node (chordLane.test.js). Functional only, no visual design
// (AP 69). Words here are observations, never judgements: the explanations
// and naming come with M3.
//
// Carried from the PR 4 review (1 Dec 2026), each shown in the page for the
// device checks:
//   - chords whose voicing cannot be played for this user are named, with
//     the reason, because playback and MIDI export both leave them out
//     (skippedChords);
//   - a chord already sounding at the bar playback starts from is named: it
//     is struck there and held to its own end (founder decision 2 Dec 2026),
//     while a melody note held over that bar waits for the loop, as in M1
//     (sustainedAtStart);
//   - pitches the melody and a chord sound at the same time (sharedPitches);
//   - neighbouring chords that release and strike the same pitch on the
//     same tick (sameTickJoins);
//   - how many notes each chord sounds, for the sparse-against-dense balance
//     check (soundingCount). Independent volume controls come only at D2.
import { CHORD_LIMITATIONS, PITCH_CLASS_NAMES, TICKS_PER_BAR, TICKS_PER_CROTCHET, chordChoices, chordEnd, chordLimitations, findChord, loopEnd, noteEnd } from '../core/index.js'
import { chordPitches } from '../playback/planner.js'
import { VOICING_NAMES, resolveBass, resolveChord, resolveVoicingChoice } from '../../../shared/progression/index.js'

export { CHORD_LIMITATIONS, VOICING_NAMES, chordChoices, chordLimitations }

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
const layerOf = (record, proVoicing) => record.sounding[proVoicing ? 'pro' : 'free']

// "bar 2 beat 3" (+ semiquavers off the beat), 1-based, as notes are described.
export function whereIs(tick) {
  const bar = Math.floor(tick / TICKS_PER_BAR) + 1
  const beat = Math.floor((tick % TICKS_PER_BAR) / TICKS_PER_CROTCHET) + 1
  const sub = tick % TICKS_PER_CROTCHET
  return sub ? `bar ${bar} beat ${beat} + ${plural(sub / 3, 'semiquaver')}` : `bar ${bar} beat ${beat}`
}

export function lengthWords(ticks) {
  if (ticks % TICKS_PER_BAR === 0) return plural(ticks / TICKS_PER_BAR, 'bar')
  if (ticks % TICKS_PER_CROTCHET === 0) return plural(ticks / TICKS_PER_CROTCHET, 'beat')
  return ticks % 3 === 0 ? plural(ticks / 3, 'semiquaver') : `${ticks} ticks`
}

// The pitches a chord sounds for this user, or null if they cannot be played.
export const soundingPitches = (h, proVoicing) => chordPitches(h.chord, proVoicing)
export const soundingCount = (h, proVoicing) => soundingPitches(h, proVoicing)?.length ?? 0

// "Am7 · bar 2 beat 1 · 1 bar · 4 notes" (or "not played").
export function describeChord(h, { proVoicing = false } = {}) {
  const n = soundingCount(h, proVoicing)
  return `${h.chord.identity.symbol} · ${whereIs(h.start)} · ${lengthWords(h.length)} · ${n ? plural(n, 'note') : 'not played'}`
}

// The voicing actually heard, by name: "Drop-2" or "Close (Chord Moves plays
// Close without Pro)".
export function voicingWords(h, proVoicing) {
  const chosen = h.chord.stored.voicingChoice
  const name = VOICING_NAMES[chosen] ?? `voicing ${chosen}`
  if (chosen > 0 && !proVoicing) return `${name} chosen; Close heard (Chord Moves plays Close without Pro)`
  return name
}

// Chords playback and MIDI export leave out for this user, with the reason
// (PR 4: unrepresentable voicings are not played and not exported).
export function skippedChords(c, { proVoicing = false } = {}) {
  return (c.harmony ?? []).filter(h => !soundingPitches(h, proVoicing)).map(h => ({
    id: h.id,
    symbol: h.chord.identity.symbol,
    start: h.start,
    reason: layerOf(h.chord, proVoicing)?.limitation ?? 'this voicing cannot be played',
    message: `${h.chord.identity.symbol} (${whereIs(h.start)}) is not heard and not exported: ${layerOf(h.chord, proVoicing)?.limitation ?? 'this voicing cannot be played'}`,
  }))
}

// A chord that starts before the bar playback starts from and is still
// sounding there. Playback strikes it at the starting bar and releases it at
// the chord's own end (playback/planner.js); the chord itself is unchanged.
export function sustainedAtStart(c, fromBar) {
  const t = Math.min(Math.max(0, fromBar), c.loopBars - 1) * TICKS_PER_BAR
  return (c.harmony ?? []).filter(h => h.start < t && chordEnd(h) > t).map(h => ({
    id: h.id,
    symbol: h.chord.identity.symbol,
    message: `Playing from bar ${t / TICKS_PER_BAR + 1}: ${h.chord.identity.symbol} (from bar ${Math.floor(h.start / TICKS_PER_BAR) + 1}) is struck at the start of bar ${t / TICKS_PER_BAR + 1} and held until its end at ${whereIs(chordEnd(h))}. A melody note held over this bar is heard from the next pass`,
  }))
}

// Melody notes that sound a pitch the chord under them also sounds, at the
// same time (exact MIDI pitch, not just the pitch class).
export function sharedPitches(c, { proVoicing = false } = {}) {
  const out = []
  for (const n of c.notes) {
    for (const h of c.harmony ?? []) {
      if (n.start >= chordEnd(h) || noteEnd(n) <= h.start) continue
      const pitches = soundingPitches(h, proVoicing)
      if (pitches?.includes(n.pitch)) out.push({ noteId: n.id, chordId: h.id, pitch: n.pitch, symbol: h.chord.identity.symbol, start: n.start })
    }
  }
  return out
}

// Neighbouring chords that meet on one tick and share a pitch: that pitch is
// released and struck again on the same tick (chord off is booked before
// chord on).
export function sameTickJoins(c, { proVoicing = false } = {}) {
  const hs = c.harmony ?? []
  const out = []
  for (let i = 0; i + 1 < hs.length; i++) {
    const a = hs[i]
    const b = hs[i + 1]
    if (chordEnd(a) !== b.start) continue
    const pa = soundingPitches(a, proVoicing)
    const pb = soundingPitches(b, proVoicing)
    const shared = pa && pb ? pa.filter(p => pb.includes(p)) : []
    if (shared.length) out.push({ from: a.id, to: b.id, tick: b.start, pitches: shared, fromSymbol: a.chord.identity.symbol, toSymbol: b.chord.identity.symbol })
  }
  // The loop end joins the last chord to a chord at bar 1.
  const last = hs.at(-1)
  const first = hs[0]
  if (last && first && last !== first && chordEnd(last) === loopEnd(c) && first.start === 0) {
    const pa = soundingPitches(last, proVoicing)
    const pb = soundingPitches(first, proVoicing)
    const shared = pa && pb ? pa.filter(p => pb.includes(p)) : []
    if (shared.length) out.push({ from: last.id, to: first.id, tick: 0, pitches: shared, fromSymbol: last.chord.identity.symbol, toSymbol: first.chord.identity.symbol, loop: true })
  }
  return out
}

// Where a new chord can go at `tick`, and how long it can be: up to a bar,
// stopping at the next chord or the loop end. null if a chord is already
// sounding there or less than a crotchet is free.
export function roomAt(c, tick) {
  if ((c.harmony ?? []).some(h => h.start <= tick && tick < chordEnd(h))) return null
  const next = (c.harmony ?? []).find(h => h.start > tick)
  const limit = Math.min(next ? next.start : Infinity, loopEnd(c))
  const length = Math.min(TICKS_PER_BAR, limit - tick)
  return length >= TICKS_PER_CROTCHET ? { start: tick, length } : null
}

// ---------- the edits the lane offers, as editor actions ----------
// Each returns { ok: true, action } or { ok: false, reason }. Chords that
// need new sounding pitches go through the shared resolver first (AP 130).

export function addChordAction(c, tick, request) {
  const room = roomAt(c, tick)
  if (!room) return { ok: false, reason: `No room for a chord at ${whereIs(tick)}: a chord is already there, or less than a beat is free` }
  const r = resolveChord(request)
  if (!r.ok) return r
  return { ok: true, action: { type: 'addChord', start: room.start, length: room.length, record: r.record } }
}

export function replaceChordAction(c, id, request) {
  if (!findChord(c, id)) return { ok: false, reason: 'No chord is selected' }
  const r = resolveChord(request)
  return r.ok ? { ok: true, action: { type: 'replaceChord', id, record: r.record } } : r
}

export function voicingAction(c, id, voicingChoice) {
  const h = findChord(c, id)
  if (!h) return { ok: false, reason: 'No chord is selected' }
  const r = resolveVoicingChoice(h.chord, voicingChoice)
  return r.ok ? { ok: true, action: { type: 'changeVoicingChoice', id, record: r.record } } : r
}

export function bassAction(c, id, bass) {
  const h = findChord(c, id)
  if (!h) return { ok: false, reason: 'No chord is selected' }
  const r = resolveBass(h.chord, bass === 'none' ? null : bass)
  return r.ok ? { ok: true, action: { type: 'changeBass', id, record: r.record } } : r
}

// The suggestion line for an imported key reading (AP 57, AC-23c): shown
// as a suggestion with its reason; applying it is the author's own action.
export function suggestionLine(c, frameTypes) {
  const r = c.tonalCentre.inferredReading
  if (!r) return null
  const f = c.tonalCentre.frame
  const name = `${PITCH_CLASS_NAMES[r.tonic]} ${frameTypes[r.type]?.name ?? r.type}`
  const already = f.tonic === r.tonic && f.type === r.type
  return {
    text: `Suggested reading of the imported chords: ${name}. ${r.reason}.`,
    already,
    action: already ? null : { type: 'applySuggestedCentre', pitchClass: r.tonic, frameType: r.type },
  }
}
