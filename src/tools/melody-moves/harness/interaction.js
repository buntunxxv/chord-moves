// Melody Moves developer harness: interaction rules (M1 PR 4).
//
// Pure: no DOM, no React, no audio. The harness page (MelodyMovesPage.jsx)
// feeds pointer and key events through these functions, so the D1 rules for
// touch, mouse and keyboard are tested in plain Node.
//
//   gridGeometry, columnWidth, zoomChoices   D1-R31, R33
//   hitTest                                  D1-R47 (and R28 handle size)
//   createGesture                            D1-R18, R13 (tap vs drag vs scroll)
//   dragMoveStart, dragEndTick               drags resolved on release
//   tapsToTicks, tapTimingStats              D1-R20, R22
//   shortcutFor, SHORTCUT_CLASHES            D1-R43
import { TICKS_PER_BAR } from '../core/constants.js'
import { secondsToTick, tickToSeconds } from '../core/timeline.js'

export const MIN_TARGET_PX = 44 // D1-R30
export const MIN_COLUMN_PX = 32 // D1-R31, at the active grid step
export const ROW_PX_TOUCH = 40
export const ROW_PX_MOUSE = 24
export const TAP_SLOP_PX = 10 // D1-R18

// ---------- geometry (D1-R31, R33) ----------

// Width of one grid-step column so that `barsVisible` bars fill the
// viewport, never below 32 px.
export function columnWidth({ viewportPx, barsVisible, gridStep }) {
  const columns = (barsVisible * TICKS_PER_BAR) / gridStep
  return Math.max(MIN_COLUMN_PX, viewportPx / columns)
}

// Zoom by buttons: the bar counts that fit the viewport without columns
// narrower than 32 px (at least 1 bar, never more than the loop).
export function zoomChoices({ viewportPx, gridStep, loopBars }) {
  const fits = [1, 2, 4, 8].filter(b => b <= loopBars && viewportPx / ((b * TICKS_PER_BAR) / gridStep) >= MIN_COLUMN_PX)
  return fits.length ? fits : [1]
}

export function gridGeometry({ gridStep, columnPx, rowPx, topPitch }) {
  const pxPerTick = columnPx / gridStep
  return {
    gridStep,
    columnPx,
    rowPx,
    topPitch,
    pxPerTick,
    xOfTick: t => t * pxPerTick,
    tickAtX: x => Math.floor(x / columnPx) * gridStep, // the cell's start
    yOfPitch: p => (topPitch - p) * rowPx,
    pitchAtY: y => topPitch - Math.floor(y / rowPx),
  }
}

// ---------- hit-testing (D1-R47, R28) ----------

// The selected note's end handle: at least 44 × 44 px whatever the note's
// width or the row height, centred on its row, reaching past the note's end.
export function handleRect(note, g) {
  const endX = g.xOfTick(note.start + note.length)
  const cy = g.yOfPitch(note.pitch) + g.rowPx / 2
  return { left: endX - 12, right: endX - 12 + MIN_TARGET_PX, top: cy - MIN_TARGET_PX / 2, bottom: cy + MIN_TARGET_PX / 2 }
}

function noteAt(notes, g, x, y) {
  const pitch = g.pitchAtY(y)
  return notes.find(n => n.pitch === pitch && x >= g.xOfTick(n.start) && x < g.xOfTick(n.start + n.length)) ?? null
}

// What a touch starting at (x, y) in grid coordinates is over.
//   handle: true when it starts in the selected note's handle area (drags only)
//   under:  what a tap there acts on: { kind: 'note', id } or { kind: 'cell', tick, pitch }
// Priority (D1-R47): handle for drags; otherwise a note; otherwise the cell.
// A tap without movement inside the handle area goes to what is underneath.
export function hitTest({ notes, selection, geometry: g, x, y }) {
  const selected = selection === null ? null : notes.find(n => n.id === selection) ?? null
  let handle = false
  if (selected) {
    const r = handleRect(selected, g)
    handle = x >= r.left && x < r.right && y >= r.top && y < r.bottom
  }
  const n = noteAt(notes, g, x, y)
  const under = n ? { kind: 'note', id: n.id } : { kind: 'cell', tick: g.tickAtX(x), pitch: g.pitchAtY(y) }
  return { handle, under }
}

// ---------- gestures (D1-R18, R13) ----------

// One touch or mouse press, from down to up. Movement beyond 10 px decides
// what it is: from the selected note's handle, an end drag; from the selected
// note, a move drag; anywhere else, a scroll. A press that never moves that
// far is a tap on what is underneath. A drag becomes one action on release
// (D1-R13); a cancelled gesture leaves nothing.
export function createGesture(hit, { selection, slop = TAP_SLOP_PX } = {}) {
  let mode = 'pending'
  let dx = 0
  let dy = 0
  return {
    get mode() { return mode },
    move(x, y) {
      dx = x
      dy = y
      if (mode === 'pending' && Math.hypot(dx, dy) > slop) {
        if (hit.handle) mode = 'drag-end'
        else if (hit.under.kind === 'note' && hit.under.id === selection) mode = 'drag-move'
        else mode = 'scroll'
      }
      return mode
    },
    // -> { type: 'tap', target } | { type: 'drag-end', dx } | { type: 'drag-move', dx, dy } | { type: 'scroll' }
    end() {
      if (mode === 'pending') return { type: 'tap', target: hit.under }
      if (mode === 'drag-end') return { type: 'drag-end', dx }
      if (mode === 'drag-move') return { type: 'drag-move', dx, dy }
      return { type: 'scroll' }
    },
    cancel() { mode = 'cancelled'; return null },
  }
}

// Where a dragged note lands: whole grid steps in time, whole rows in pitch.
export function dragMoveTarget(note, g, dx, dy) {
  const steps = Math.round(dx / g.columnPx)
  const rows = Math.round(dy / g.rowPx)
  return { start: Math.max(0, note.start + steps * g.gridStep), pitch: note.pitch - rows }
}

// The end-handle position a drag reaches (the core snaps it to the grid step).
export function dragEndTick(note, g, dx) {
  return Math.round((g.xOfTick(note.start + note.length) + dx) / g.pxPerTick)
}

// ---------- rhythm first: taps (D1-R20, R22) ----------

// Taps are { down, up } in audio-clock seconds; tick 0 of the pass sounds at
// `passStart`. Converted through the playback feel, so a tap on a swung
// off-beat lands on that off-beat's grid position.
export function tapsToTicks(taps, { passStart, tempo, feel }) {
  return taps.map(t => {
    const start = secondsToTick(t.down - passStart, tempo, feel)
    const end = secondsToTick(Math.max(t.up, t.down) - passStart, tempo, feel)
    return { start, length: end - start }
  })
}

// MM-01: how long before the pass starts a first-beat tap still counts.
// People tap slightly ahead of a beat; the device tests showed later beats
// tapped up to about 33 ms early, while beat 1 had no tolerance at all.
// At most 50 ms, and never more than half a grid step (measured through the
// feel at the start of a beat), so an accepted early tap always rounds to
// beat 1 and never to a step of its own; the core places it on tick 0.
export const EARLY_TAP_MAX_SECONDS = 0.05
export function earlyTapWindow({ tempo, feel, gridStep }) {
  const halfStep = tickToSeconds(TICKS_PER_BAR, tempo, feel) - tickToSeconds(TICKS_PER_BAR - gridStep / 2, tempo, feel)
  return Math.min(EARLY_TAP_MAX_SECONDS, halfStep)
}

// Tap-to-grid timing (D1-R22): how far each tap lands from the nearest grid
// step, in milliseconds. Positive = late. Numbers, so device runs can be
// compared.
export function tapTimingStats(taps, { passStart, tempo, feel, gridStep }) {
  const sptMs = 60000 / (tempo * 12)
  const offsets = tapsToTicks(taps, { passStart, tempo, feel }).map(t => {
    const nearest = Math.round(t.start / gridStep) * gridStep
    return (t.start - nearest) * sptMs // straight-tick distance; fine for a timing report
  })
  if (!offsets.length) return null
  const sorted = [...offsets].sort((a, b) => a - b)
  const mean = offsets.reduce((a, b) => a + b, 0) / offsets.length
  const sd = Math.sqrt(offsets.reduce((a, b) => a + (b - mean) ** 2, 0) / offsets.length)
  const mid = sorted.length >> 1
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  return { count: offsets.length, meanMs: mean, medianMs: median, sdMs: sd, minMs: sorted[0], maxMs: sorted.at(-1) }
}

// ---------- giving pitches (D1-R21) ----------

// Which note "Giving pitches" is on after the melody changes. `giving` is
// { id, start } of the current note. If it still exists, it stays (at its
// new start). If it was deleted, the mode skips to the next note in time
// order; with none after it, to the last note; with no notes, it ends (null).
export function givingAfterChange(notes, giving) {
  if (!giving) return null
  const same = notes.find(n => n.id === giving.id)
  if (same) return { id: same.id, start: same.start }
  const next = notes.find(n => n.start >= giving.start) ?? notes.at(-1)
  return next ? { id: next.id, start: next.start } : null
}

// ---------- desktop keyboard (D1-R43) ----------

// key event fields: { key, code, shiftKey, metaKey, ctrlKey }. Off while
// focus is in a text or number field.
export function shortcutFor(e, { inTextField = false } = {}) {
  if (inTextField) return null
  const mod = e.metaKey || e.ctrlKey
  const k = e.key
  if (mod && (k === 'z' || k === 'Z')) return { type: e.shiftKey ? 'redo' : 'undo' }
  if (e.ctrlKey && (k === 'y' || k === 'Y')) return { type: 'redo' }
  if (mod) return null
  if (k === ' ' || e.code === 'Space') return { type: 'toggle-play' }
  if (k === 'ArrowLeft') return e.shiftKey ? { type: 'moveBy', direction: -1 } : { type: 'selectPrev' }
  if (k === 'ArrowRight') return e.shiftKey ? { type: 'moveBy', direction: +1 } : { type: 'selectNext' }
  if (k === 'ArrowUp') return e.shiftKey ? { type: 'pitchSemitone', direction: +1 } : { type: 'pitchStep', direction: +1 }
  if (k === 'ArrowDown') return e.shiftKey ? { type: 'pitchSemitone', direction: -1 } : { type: 'pitchStep', direction: -1 }
  if (k === ']') return { type: 'longer' }
  if (k === '[') return { type: 'shorter' }
  if (k === 'Delete' || k === 'Backspace') return { type: 'delete' }
  if (k === 'Escape') return { type: 'deselect' }
  return null
}

// D1-R43 asks for a check against Rhythm Dice's classroom shortcuts (AP 61,
// src/tools/rhythm-dice/ClassroomView.jsx). Reported to the founder; nothing
// in Rhythm Dice changes.
export const SHORTCUT_CLASHES = Object.freeze([
  { key: 'Space', rhythmDice: 'play/stop', melodyMoves: 'play/stop', clash: false },
  { key: 'ArrowUp / ArrowDown', rhythmDice: 'tempo +2 / −2 BPM', melodyMoves: 'step up / down in the frame (Shift: semitone)', clash: true },
  { key: 'Escape', rhythmDice: 'close the classroom view', melodyMoves: 'deselect', clash: true },
  { key: 'R / H', rhythmDice: 'roll / hear', melodyMoves: 'unused', clash: false },
])
