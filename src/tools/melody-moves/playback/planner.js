// Melody Moves playback planner (M1 PR 3; D1-R38–R40, AP 42, AP 80).
//
// Pure: no audio, no browser. It is the pull source for the shared lookahead
// scheduler (src/shared/audio/lookaheadScheduler.js) and decides what
// sounds when; playback/audio.js turns its events into sound on Tone's audio
// clock, so click and melody share one clock.
//
// Position is counted in absolute ticks from the first bar played (12 per
// crotchet). A count-in bar is ticks -48..-1. Pass 0 starts at tick 0 at the
// cursor's bar; every later pass plays the whole loop from bar 1. Times come
// from tempo segments: { abs, time, tempo, feel, ref }. A tempo or feel
// change starts a new segment at the last booked event (or now, if that is
// past), so the musical position is kept with no restart, gap or doubled
// onset (D1-R39), and later onsets use the new tempo and feel. `ref` is the
// segment start's swung position under the previous feel: times are counted
// from it, so beats and barlines never move when the feel changes.
//
// The one rule for edits while playing (D1-R40): an edit changes every note
// onset not yet scheduled. The scheduler books everything due before its
// horizon (now + SCHEDULE_AHEAD_SECONDS). When the melody changes, the old
// melody stays in force up to that horizon (a "freeze"), so a change to a
// note inside the window or behind the playhead is heard from the next pass,
// and a change after the window is heard in this pass. Sounding notes follow
// the rest of R40 (playback/engine.js).
//
// Events, in time order; at one tick: off, chordOff, pass, click, chordOn, on.
//   { kind: 'off', pitch, noteId, key }       release a sounding note
//   { kind: 'chordOff', pitches, chordId, key } release a sounding chord
//   { kind: 'pass', pass, loopTick }          a pass begins (for the playhead)
//   { kind: 'click', level, countIn? }        'accent' on a bar's first beat
//   { kind: 'chordOn', pitches, chordId, length } a chord starts (M2 PR 4)
//   { kind: 'on', pitch, noteId, length }     a note starts
//
// Chords (M2 PR 4; AP 42, AC-10, AC-13): the harmony plays on the same
// planner, timeline and clock as the melody and click, so tempo changes,
// swing and D1-R40 apply to chords exactly as to notes. A chord sounds the
// pitches Chord Moves plays for this user (the record's sounding layer for
// the free or Pro voicing; `proVoicing` is given by the caller, for parity
// only: AP 128 B). A voicing MIDI cannot represent is not played (its
// record says why); it is counted in `unplayable`. Chords can be switched
// off ("hear the loop without chords").
//
// Starting inside a sustained chord (M2 PR 5; founder decision 2 Dec 2026,
// AP 134–138): when playback starts at a bar a chord is already sounding
// across, that chord's sounding voicing is struck at the starting position
// and released at the chord's own end, so the harmony is heard at once. The
// event carries `offset` (ticks into the chord) so D1-R40 edits measure the
// chord's end from its real start. Only the first pass does this; every
// later pass strikes the chord at its own start. The composition, the
// analysis and MIDI timing are untouched, and melody notes keep their M1
// start behaviour (a note already sounding is heard from the next pass).
// Each also has abs (tick), rank (order within the tick) and time (seconds).
import { MIN_NOTE_TICKS, TICKS_PER_BAR, TICKS_PER_CROTCHET } from '../core/constants.js'
import { findNote, loopEnd } from '../core/composition.js'
import { secondsPerTick, swingTick, unswingTick } from '../core/timeline.js'

const RANK = { off: 0, chordOff: 0.5, pass: 1, click: 2, chordOn: 2.5, on: 3 }
const STEP = MIN_NOTE_TICKS // every event falls on the semiquaver grid

// `onePass`: play the count-in (if any) and the first pass only. Nothing at
// or after the end of that pass is booked except releases due exactly there,
// so no second pass can be heard (rhythm-first entry, D1-R20).
// The pitches a chord record sounds for this voicing, or null if they
// cannot be played (not representable in MIDI).
export function chordPitches(record, proVoicing) {
  const layer = record?.sounding?.[proVoicing ? 'pro' : 'free']
  if (!layer || !layer.representable || !Array.isArray(layer.midi) || !layer.midi.length) return null
  return layer.midi
}

export function createPlaybackPlanner({ composition, fromBar = 0, countIn = false, click = true, chords = true, proVoicing = false, startTime, onePass = false }) {
  let current = composition
  const firstAbs = countIn ? -TICKS_PER_BAR : 0
  const startLoopTick = Math.min(Math.max(0, Math.floor(fromBar)), composition.loopBars - 1) * TICKS_PER_BAR
  const segments = [{ abs: firstAbs, time: startTime, tempo: composition.tempo, feel: composition.feel, ref: swingTick(firstAbs, composition.feel) }]
  let freezes = [] // [{ untilAbs, composition }]: older melodies still in force before untilAbs
  let clickOn = click
  let chordsOn = chords
  const unplayable = new Set() // chord ids met with a voicing that cannot be played
  let cursor = { abs: firstAbs, rank: -1 } // the last booked event
  let pass = { index: 0, startAbs: 0, startLoopTick } // the pass the cursor is in
  // Recent committed passes, so the audible playhead can be placed in a pass
  // that is still sounding after the next one has been booked.
  let passHistory = [pass]
  const firstPass = pass
  const voices = new Map() // key -> { key, noteId, pitch, loopStart, onAbs, onTime, offAbs, offCommitted, offTime }
  const chordVoices = new Map() // key -> { key, chordId, pitches, loopStart, onAbs, onTime, offAbs, offCommitted, offTime }
  let voiceSeq = 0

  const segmentAtAbs = a => {
    for (let i = segments.length - 1; i >= 0; i--) if (segments[i].abs <= a) return segments[i]
    return segments[0]
  }
  const segmentAtTime = t => {
    for (let i = segments.length - 1; i >= 0; i--) if (segments[i].time <= t) return segments[i]
    return segments[0]
  }

  // Never before the segment's start: an event just after a feel change
  // that the new feel places a moment earlier sounds at the change instead.
  function timeOf(a) {
    const s = segmentAtAbs(a)
    return Math.max(s.time, s.time + (swingTick(a, s.feel) - s.ref) * secondsPerTick(s.tempo))
  }

  function absAt(t) {
    const s = segmentAtTime(t)
    return unswingTick(s.ref + (t - s.time) / secondsPerTick(s.tempo), s.feel)
  }

  const melodyFor = a => (freezes.find(f => a < f.untilAbs)?.composition ?? current)

  // Where a pass ends. If the loop was shortened behind the playhead, the
  // pass ends at the next barline after the actual playhead (forcedEnd, set
  // in setComposition), and the loop restarts from bar 1.
  function passEnd(p, isCommitted) {
    const L = loopEnd(current)
    if (isCommitted && p.forcedEnd !== undefined) return p.forcedEnd
    let end = Math.max(p.startAbs, p.startAbs + (L - p.startLoopTick))
    if (isCommitted && end < cursor.abs) {
      const bar = Math.ceil(cursor.abs / TICKS_PER_BAR) * TICKS_PER_BAR
      end = bar === cursor.abs && cursor.rank >= RANK.pass ? bar + TICKS_PER_BAR : bar
    }
    return end
  }

  function passContaining(a) {
    let p = pass
    let committed = true
    for (;;) {
      const end = passEnd(p, committed)
      if (a < end) return { ...p, loopTick: p.startLoopTick + (a - p.startAbs) }
      p = { index: p.index + 1, startAbs: end, startLoopTick: 0 }
      committed = false
    }
  }

  function eventsAt(a) {
    const out = []
    let i = 0
    for (const v of voices.values()) {
      if (!v.offCommitted && v.offAbs === a) out.push({ kind: 'off', rank: RANK.off + 0.001 * i++, key: v.key, pitch: v.pitch, noteId: v.noteId })
    }
    let j = 0
    for (const v of chordVoices.values()) {
      if (!v.offCommitted && v.offAbs === a) out.push({ kind: 'chordOff', rank: RANK.chordOff + 0.001 * j++, key: v.key, pitches: v.pitches, chordId: v.chordId })
    }
    if (a < 0) {
      if (a % TICKS_PER_CROTCHET === 0) out.push({ kind: 'click', rank: RANK.click, level: a === firstAbs ? 'accent' : 'beat', countIn: true })
      return out
    }
    const p = passContaining(a)
    if (a === p.startAbs) out.push({ kind: 'pass', rank: RANK.pass, pass: p.index, loopTick: p.loopTick })
    if (clickOn && p.loopTick % TICKS_PER_CROTCHET === 0) out.push({ kind: 'click', rank: RANK.click, level: p.loopTick % TICKS_PER_BAR === 0 ? 'accent' : 'beat' })
    const melody = melodyFor(a)
    const L = loopEnd(current)
    if (chordsOn) {
      const h = (melody.harmony ?? []).find(x => x.start === p.loopTick)
      if (h && h.start < L) {
        const pitches = chordPitches(h.chord, proVoicing)
        if (pitches) out.push({ kind: 'chordOn', rank: RANK.chordOn, chordId: h.id, pitches, loopStart: h.start, length: Math.min(h.length, L - h.start) })
        else unplayable.add(h.id)
      }
      // The first pass starting inside a sustained chord: strike it here.
      if (!h && p.index === 0 && a === p.startAbs) {
        const held = (melody.harmony ?? []).find(x => x.start < p.loopTick && p.loopTick < Math.min(x.start + x.length, L))
        if (held) {
          const pitches = chordPitches(held.chord, proVoicing)
          const end = Math.min(held.start + held.length, L)
          if (pitches) out.push({ kind: 'chordOn', rank: RANK.chordOn, chordId: held.id, pitches, loopStart: held.start, offset: p.loopTick - held.start, length: end - p.loopTick })
          else unplayable.add(held.id)
        }
      }
    }
    const n = melody.notes.find(x => x.start === p.loopTick)
    if (n && n.start < L) out.push({ kind: 'on', rank: RANK.on, noteId: n.id, pitch: n.pitch, loopStart: n.start, length: Math.min(n.length, L - n.start) })
    return out
  }

  // The next event after the last booked one. It reads the current state
  // every time, so anything not yet booked follows the latest melody.
  function next() {
    const limit = cursor.abs + 4 * loopEnd(current) + 2 * TICKS_PER_BAR
    for (let a = cursor.abs; a <= limit; a += STEP) {
      let best = null
      for (const e of eventsAt(a)) {
        if (a === cursor.abs && e.rank <= cursor.rank) continue
        if (!best || e.rank < best.rank) best = e
      }
      if (best) {
        if (onePass && a >= 0 && passContaining(a).index > 0 && best.kind !== 'off' && best.kind !== 'chordOff') return null
        return { ...best, abs: a, time: timeOf(a) }
      }
    }
    return null
  }

  // Called for each event the scheduler books.
  function commit(e) {
    if (e.abs >= 0) {
      const p = passContaining(e.abs)
      if (p.index !== pass.index) {
        pass = { index: p.index, startAbs: p.startAbs, startLoopTick: p.startLoopTick }
        passHistory.push(pass)
        if (passHistory.length > 4) passHistory = passHistory.slice(-4)
      }
    }
    cursor = { abs: e.abs, rank: e.rank }
    freezes = freezes.filter(f => f.untilAbs > cursor.abs)
    if (e.kind === 'on') {
      const key = ++voiceSeq
      voices.set(key, { key, noteId: e.noteId, pitch: e.pitch, loopStart: e.loopStart, onAbs: e.abs, onTime: e.time, offAbs: e.abs + e.length, offCommitted: false, offTime: null })
    } else if (e.kind === 'off') {
      const v = voices.get(e.key)
      if (v) { v.offCommitted = true; v.offTime = e.time }
    } else if (e.kind === 'chordOn') {
      const key = ++voiceSeq
      chordVoices.set(key, { key, chordId: e.chordId, pitches: e.pitches, loopStart: e.loopStart, offset: e.offset ?? 0, onAbs: e.abs, onTime: e.time, offAbs: e.abs + e.length, offCommitted: false, offTime: null })
    } else if (e.kind === 'chordOff') {
      const v = chordVoices.get(e.key)
      if (v) { v.offCommitted = true; v.offTime = e.time }
    }
  }

  // A new melody (an edit, undo or redo) at audio time `now`. `horizon` is
  // the scheduler's horizon: the old melody stays in force up to it
  // (D1-R40). Tempo and feel apply from the next unbooked event (D1-R39):
  // the new segment starts at the last booked event, or at `now` if that
  // event is already in the past, at the exact musical position there, so
  // the position never jumps.
  function setComposition(next, now, horizon) {
    if (next === current) return
    // Ticks before untilAbs fall before the horizon, so the scheduler has
    // already booked them (or is about to): they keep the old melody.
    const untilAbs = Math.max(cursor.abs, Math.ceil(absAt(horizon)))
    freezes.push({ untilAbs, composition: current })
    const last = segments.at(-1)
    if (next.tempo !== last.tempo || next.feel !== last.feel) {
      const cursorTime = timeOf(cursor.abs)
      const time = Math.max(cursorTime, now)
      const at = time === cursorTime ? cursor.abs : absAt(time)
      const prev = segmentAtAbs(at)
      const ref = prev.ref + (time - prev.time) / secondsPerTick(prev.tempo)
      const seg = { abs: at, time, tempo: next.tempo, feel: next.feel, ref }
      if (last.abs === at) segments[segments.length - 1] = seg
      else segments.push(seg)
    }
    const loopChanged = loopEnd(next) !== loopEnd(current)
    current = next
    if (loopChanged) {
      // Decide against where playback really is (the playhead now), not only
      // the last booked event: with the click off and empty bars, the last
      // booked event can be far behind the playhead. If the committed pass's
      // new end is behind both, it ends at the next barline after them, so
      // nothing is booked in the past (no retroactive attacks or bursts).
      delete pass.forcedEnd
      const playAbs = absAt(now)
      const pos = Math.max(cursor.abs, playAbs)
      const end = passEnd(pass, false)
      if (end < pos) {
        let bar = Math.ceil(pos / TICKS_PER_BAR) * TICKS_PER_BAR
        if (bar < playAbs || (bar === cursor.abs && cursor.rank >= RANK.pass)) bar += TICKS_PER_BAR
        pass.forcedEnd = bar
      }
    }
  }

  function releaseVoice(key, time) {
    const v = voices.get(key) ?? chordVoices.get(key)
    if (v) { v.offCommitted = true; v.offTime = time }
  }

  function setVoiceOff(key, offAbs) {
    const v = voices.get(key) ?? chordVoices.get(key)
    if (v && !v.offCommitted) v.offAbs = offAbs
  }

  // Bounded bookkeeping during uninterrupted playback: released voices,
  // superseded tempo segments and freezes are dropped once they are behind
  // the playhead. Called for every booked event.
  function prune(now) {
    for (const [k, v] of voices) if (v.offCommitted && v.offTime < now - 1) voices.delete(k)
    for (const [k, v] of chordVoices) if (v.offCommitted && v.offTime < now - 1) chordVoices.delete(k)
    while (segments.length > 1 && segments[1].time <= now - 2 && segments[1].abs <= cursor.abs) segments.shift()
  }

  // Where playback is at audio time t: absolute tick (fractional), whether in
  // the count-in, and the loop tick and pass.
  // Uses the committed pass history, so a time in a pass that is still
  // sounding is placed there even when the next pass is already booked.
  function positionAt(t) {
    const abs = absAt(t)
    if (abs < 0) return { abs, countIn: true, pass: null, loopTick: null }
    const a = Math.floor(abs)
    let p
    if (a >= pass.startAbs) p = passContaining(a)
    else p = [...passHistory].reverse().find(h => h.startAbs <= a) ?? passHistory[0]
    const loopTick = p.startLoopTick + (abs - p.startAbs)
    // After the loop is shortened behind the playhead, playback runs on to
    // the next barline before bar 1: the playhead waits at the loop end.
    const L = loopEnd(current)
    if (loopTick > L) return { abs, countIn: false, pass: p.index, loopTick: L, overrun: true }
    return { abs, countIn: false, pass: p.index, loopTick }
  }

  return {
    source: { next },
    commit,
    setComposition,
    setClick(on) { clickOn = Boolean(on) },
    setChords(on) { chordsOn = Boolean(on) },
    get chordsOn() { return chordsOn },
    get proVoicing() { return proVoicing },
    get unplayable() { return [...unplayable] },
    timeOf,
    absAt,
    positionAt,
    releaseVoice,
    setVoiceOff,
    prune,
    // Where the first pass ends (absolute tick), for one-pass playback.
    firstPassEndAbs: () => passEnd(firstPass, pass === firstPass),
    get voices() { return [...voices.values()] },
    get chordVoices() { return [...chordVoices.values()] },
    get bookkeeping() { return { voices: voices.size, chordVoices: chordVoices.size, segments: segments.length, freezes: freezes.length, passes: passHistory.length } },
    get cursor() { return { ...cursor } },
    get composition() { return current },
    findNote: id => findNote(current, id),
  }
}
