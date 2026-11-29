// Timeline: grid ticks to seconds at a tempo (AP 42). Swing is applied here,
// to playback times only. Stored notes, analysis and MIDI export stay
// straight: nothing in this file returns or changes a composition.
//
// Swing at a fixed 2:1 (SWING_RATIO). Swung quavers: in each crotchet the
// off-beat quaver (tick 6 of 12) sounds at 2/3 of the beat (tick 8). Swung
// semiquavers: in each quaver the second semiquaver (tick 3 of 6) sounds at
// tick 4. Ticks in between are stretched or squeezed linearly, so beat and
// unit boundaries (and every barline and the loop end) never move.
import { FEELS, SWING_RATIO, TICKS_PER_CROTCHET } from './constants.js'
import { loopEnd, noteEnd } from './composition.js'

const SWING_UNIT = { 'swung-quavers': 12, 'swung-semiquavers': 6 }

function requireFeel(feel) {
  if (!FEELS.includes(feel)) throw new RangeError(`Unknown feel ${feel}`)
}

export function secondsPerTick(tempo) {
  return 60 / (tempo * TICKS_PER_CROTCHET)
}

// Straight tick -> swung tick position (may be fractional).
export function swingTick(tick, feel) {
  requireFeel(feel)
  const unit = SWING_UNIT[feel]
  if (!unit) return tick
  const half = unit / 2
  const split = (unit * SWING_RATIO) / (SWING_RATIO + 1)
  const base = Math.floor(tick / unit) * unit
  const within = tick - base
  return within <= half
    ? base + within * (split / half)
    : base + split + (within - half) * ((unit - split) / half)
}

// Swung tick position -> straight tick: the inverse, for keeping the musical
// position when tempo or feel changes during playback (PR 3).
export function unswingTick(t, feel) {
  requireFeel(feel)
  const unit = SWING_UNIT[feel]
  if (!unit) return t
  const half = unit / 2
  const split = (unit * SWING_RATIO) / (SWING_RATIO + 1)
  const base = Math.floor(t / unit) * unit
  const within = t - base
  return within <= split
    ? base + within * (half / split)
    : base + half + (within - split) * (half / (unit - split))
}

export function tickToSeconds(tick, tempo, feel = 'straight') {
  return swingTick(tick, feel) * secondsPerTick(tempo)
}

export function secondsToTick(seconds, tempo, feel = 'straight') {
  return unswingTick(seconds / secondsPerTick(tempo), feel)
}

export function loopSeconds(c) {
  return loopEnd(c) * secondsPerTick(c.tempo)
}

// Onset and release of each note, in seconds from the loop start, at the
// composition's tempo and feel. A note never releases after the loop end.
export function playbackNotes(c) {
  return c.notes.map(n => ({
    id: n.id,
    pitch: n.pitch,
    on: tickToSeconds(n.start, c.tempo, c.feel),
    off: tickToSeconds(noteEnd(n), c.tempo, c.feel),
  }))
}
