// Harness interaction rules in plain Node (D1-R13, R18, R20, R22, R28,
// R30, R31, R33, R43, R47).
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MIN_COLUMN_PX, MIN_TARGET_PX, ROW_PX_MOUSE, ROW_PX_TOUCH, SHORTCUT_CLASHES, columnWidth, createGesture,
  dragEndTick, dragMoveTarget, gridGeometry, handleRect, hitTest, shortcutFor, tapTimingStats, tapsToTicks, zoomChoices,
} from './interaction.js'
import { tickToSeconds } from '../core/timeline.js'

const touchGeom = (gridStep = 6) => gridGeometry({ gridStep, columnPx: 32, rowPx: ROW_PX_TOUCH, topPitch: 72 })
const note = (id, pitch, start, length) => ({ id, pitch, start, length })
const centre = (g, n, at = 'middle') => {
  const x0 = g.xOfTick(n.start)
  const x1 = g.xOfTick(n.start + n.length)
  return { x: at === 'start' ? x0 + 1 : at === 'end' ? x1 - 1 : (x0 + x1) / 2, y: g.yOfPitch(n.pitch) + g.rowPx / 2 }
}

// ---------- R31, R33 ----------

test('R31: columns never narrower than 32 px; R33 zoom choices respect it', () => {
  assert.equal(columnWidth({ viewportPx: 375, barsVisible: 8, gridStep: 3 }), MIN_COLUMN_PX)
  assert.ok(columnWidth({ viewportPx: 1024, barsVisible: 2, gridStep: 6 }) >= 32)
  assert.deepEqual(zoomChoices({ viewportPx: 375, gridStep: 6, loopBars: 8 }), [1])
  assert.deepEqual(zoomChoices({ viewportPx: 1024, gridStep: 6, loopBars: 8 }), [1, 2, 4])
  assert.deepEqual(zoomChoices({ viewportPx: 1440, gridStep: 12, loopBars: 2 }), [1, 2])
  assert.equal(ROW_PX_TOUCH, 40)
  assert.equal(ROW_PX_MOUSE, 24)
})

// ---------- R28, R47 ----------

test('R28: the end handle is at least 44 × 44 px even on a semiquaver note and 24 px rows, and reaches past the end', () => {
  for (const rowPx of [ROW_PX_TOUCH, ROW_PX_MOUSE]) {
    const g = gridGeometry({ gridStep: 3, columnPx: 32, rowPx, topPitch: 72 })
    const n = note(1, 60, 0, 3)
    const r = handleRect(n, g)
    assert.ok(r.right - r.left >= MIN_TARGET_PX && r.bottom - r.top >= MIN_TARGET_PX)
    assert.ok(r.right > g.xOfTick(3), 'extends past the note end')
  }
})

test('R47: on the selected note\'s handle a touch is a handle drag; a tap there goes to what is underneath', () => {
  const g = touchGeom()
  const a = note(1, 64, 0, 6)
  const b = note(2, 64, 6, 6) // starts exactly where a ends
  const notes = [a, b]
  const p = centre(g, b, 'start') // inside a's handle area and on b
  const hit = hitTest({ notes, selection: 1, geometry: g, ...p })
  assert.equal(hit.handle, true)
  assert.deepEqual(hit.under, { kind: 'note', id: 2 })
  const tap = createGesture(hit, { selection: 1 })
  assert.deepEqual(tap.end(), { type: 'tap', target: { kind: 'note', id: 2 } }, 'a tap selects the adjacent note')
  const drag = createGesture(hit, { selection: 1 })
  drag.move(20, 0)
  assert.equal(drag.end().type, 'drag-end', 'a drag moves a\'s end')
})

test('R47: notes, empty cells, semiquaver notes and 32 px columns on touch', () => {
  const g = touchGeom(3)
  const s = note(1, 67, 9, 3) // a semiquaver: one 32 px column
  const hitNote = hitTest({ notes: [s], selection: null, geometry: g, ...centre(g, s) })
  assert.deepEqual(hitNote, { handle: false, under: { kind: 'note', id: 1 } })
  const hitCell = hitTest({ notes: [s], selection: null, geometry: g, x: g.xOfTick(12) + 5, y: g.yOfPitch(67) + 5 })
  assert.deepEqual(hitCell.under, { kind: 'cell', tick: 12, pitch: 67 })
  const otherRow = hitTest({ notes: [s], selection: null, geometry: g, x: g.xOfTick(9) + 5, y: g.yOfPitch(65) + 5 })
  assert.deepEqual(otherRow.under, { kind: 'cell', tick: 9, pitch: 65 })
})

test('R47: with no selection there is no handle; an unselected note under the touch is the target', () => {
  const g = touchGeom()
  const a = note(1, 64, 0, 6)
  const hit = hitTest({ notes: [a], selection: null, geometry: g, ...centre(g, a, 'end') })
  assert.equal(hit.handle, false)
})

// ---------- R18, R13 ----------

test('R18: a touch moving more than 10 px is never a placement; it scrolls on empty grid or an unselected note', () => {
  const g = touchGeom()
  const a = note(1, 64, 0, 6)
  for (const p of [{ x: 300, y: 10 }, centre(g, a)]) {
    const gst = createGesture(hitTest({ notes: [a], selection: null, geometry: g, ...p }), { selection: null })
    gst.move(8, 6) // 10 px exactly: still a tap
    assert.equal(gst.mode, 'pending')
    gst.move(9, 6)
    assert.equal(gst.mode, 'scroll')
    assert.equal(gst.end().type, 'scroll')
  }
})

test('R18 / PD-31: select first, then drag: the selected note drags, an unselected one scrolls', () => {
  const g = touchGeom()
  const a = note(1, 64, 12, 6)
  const sel = createGesture(hitTest({ notes: [a], selection: 1, geometry: g, ...centre(g, a, 'start') }), { selection: 1 })
  sel.move(-40, 0)
  assert.equal(sel.end().type, 'drag-move')
  const unsel = createGesture(hitTest({ notes: [a], selection: null, geometry: g, ...centre(g, a, 'start') }), { selection: null })
  unsel.move(-40, 0)
  assert.equal(unsel.end().type, 'scroll')
})

test('R13: a cancelled gesture leaves nothing', () => {
  const gst = createGesture({ handle: false, under: { kind: 'cell', tick: 0, pitch: 60 } }, { selection: null })
  assert.equal(gst.cancel(), null)
})

test('drags land on whole grid steps and rows; the end handle position is handed to the core to snap', () => {
  const g = touchGeom()
  const a = note(1, 64, 12, 6)
  assert.deepEqual(dragMoveTarget(a, g, 70, -45), { start: 24, pitch: 65 })
  assert.deepEqual(dragMoveTarget(a, g, -200, 0), { start: 0, pitch: 64 })
  assert.equal(dragEndTick(a, g, 64), 30)
})

// ---------- R20, R22 ----------

test('R20: taps convert to ticks through the feel, so swung off-beats land on their grid step', () => {
  const passStart = 1
  const straight = tapsToTicks([{ down: passStart + 0.5, up: passStart + 0.7 }], { passStart, tempo: 60, feel: 'straight' })
  assert.ok(Math.abs(straight[0].start - 6) < 1e-9)
  const swungTime = passStart + tickToSeconds(6, 60, 'swung-quavers')
  const swung = tapsToTicks([{ down: swungTime, up: swungTime + 0.1 }], { passStart, tempo: 60, feel: 'swung-quavers' })
  assert.ok(Math.abs(swung[0].start - 6) < 1e-9)
})

test('R22: tap timing statistics in milliseconds, positive late', () => {
  const passStart = 0
  const spt = 60 / (120 * 12)
  const taps = [0, 12, 24, 36].map((t, i) => ({ down: passStart + t * spt + [0.01, 0.02, -0.005, 0.015][i], up: passStart + t * spt + 0.1 }))
  const s = tapTimingStats(taps, { passStart, tempo: 120, feel: 'straight', gridStep: 6 })
  assert.equal(s.count, 4)
  assert.ok(Math.abs(s.meanMs - 10) < 1e-6)
  assert.ok(Math.abs(s.minMs + 5) < 1e-6 && Math.abs(s.maxMs - 20) < 1e-6)
  assert.equal(tapTimingStats([], { passStart, tempo: 120, feel: 'straight', gridStep: 6 }), null)
})

// ---------- R43 ----------

test('R43: every shortcut, and none while typing in a field', () => {
  const k = (key, mods = {}) => shortcutFor({ key, code: key === ' ' ? 'Space' : key, shiftKey: false, metaKey: false, ctrlKey: false, ...mods })
  assert.deepEqual(k(' '), { type: 'toggle-play' })
  assert.deepEqual(k('ArrowLeft'), { type: 'selectPrev' })
  assert.deepEqual(k('ArrowRight'), { type: 'selectNext' })
  assert.deepEqual(k('ArrowLeft', { shiftKey: true }), { type: 'moveBy', direction: -1 })
  assert.deepEqual(k('ArrowRight', { shiftKey: true }), { type: 'moveBy', direction: 1 })
  assert.deepEqual(k('ArrowUp'), { type: 'pitchStep', direction: 1 })
  assert.deepEqual(k('ArrowDown'), { type: 'pitchStep', direction: -1 })
  assert.deepEqual(k('ArrowUp', { shiftKey: true }), { type: 'pitchSemitone', direction: 1 })
  assert.deepEqual(k('ArrowDown', { shiftKey: true }), { type: 'pitchSemitone', direction: -1 })
  assert.deepEqual(k(']'), { type: 'longer' })
  assert.deepEqual(k('['), { type: 'shorter' })
  assert.deepEqual(k('Delete'), { type: 'delete' })
  assert.deepEqual(k('Backspace'), { type: 'delete' })
  assert.deepEqual(k('z', { metaKey: true }), { type: 'undo' })
  assert.deepEqual(k('z', { ctrlKey: true }), { type: 'undo' })
  assert.deepEqual(k('z', { metaKey: true, shiftKey: true }), { type: 'redo' })
  assert.deepEqual(k('Z', { ctrlKey: true, shiftKey: true }), { type: 'redo' })
  assert.deepEqual(k('y', { ctrlKey: true }), { type: 'redo' })
  assert.deepEqual(k('Escape'), { type: 'deselect' })
  assert.equal(k('q'), null)
  assert.equal(k('c', { metaKey: true }), null, 'copy etc. left to the browser')
  assert.equal(shortcutFor({ key: ' ', code: 'Space' }, { inTextField: true }), null)
  assert.equal(shortcutFor({ key: 'Backspace' }, { inTextField: true }), null)
})

test('R43: clashes with Rhythm Dice\'s classroom shortcuts are listed for the founder', () => {
  assert.deepEqual(SHORTCUT_CLASHES.filter(c => c.clash).map(c => c.key), ['ArrowUp / ArrowDown', 'Escape'])
})

// ---------- R21: giving pitches when the current note is deleted (PR 4 correction) ----------

import { givingAfterChange } from './interaction.js'

test('R21: deleting the current note skips to the next note; the mode does not end', () => {
  const notes = [note(1, 60, 0, 6), note(3, 64, 24, 6), note(4, 65, 36, 6)] // note 2 at 12 was deleted
  assert.deepEqual(givingAfterChange(notes, { id: 2, start: 12 }), { id: 3, start: 24 })
  assert.deepEqual(givingAfterChange(notes, { id: 3, start: 24 }), { id: 3, start: 24 }, 'still there: stays')
  assert.deepEqual(givingAfterChange(notes, { id: 9, start: 40 }), { id: 4, start: 36 }, 'deleted last: the last note')
  assert.equal(givingAfterChange([], { id: 1, start: 0 }), null, 'no notes: the mode ends')
  const moved = [note(1, 60, 18, 6)]
  assert.deepEqual(givingAfterChange(moved, { id: 1, start: 0 }), { id: 1, start: 18 }, 'moved: follows the note')
})

// ---------- MM-01: early first-beat tap window ----------

import { EARLY_TAP_MAX_SECONDS, earlyTapWindow } from './interaction.js'

test('MM-01: the early window is at most 50 ms and never more than half a grid step', () => {
  assert.equal(earlyTapWindow({ tempo: 90, feel: 'straight', gridStep: 6 }), EARLY_TAP_MAX_SECONDS)
  const fast = earlyTapWindow({ tempo: 160, feel: 'straight', gridStep: 3 })
  assert.ok(Math.abs(fast - tickToSeconds(1.5, 160, 'straight')) < 1e-12, 'half a semiquaver at 160 BPM')
})

test('MM-01: a tap at the very edge of the window lands on beat 1 for every tempo, feel and grid step', () => {
  for (const tempo of [40, 90, 120, 160]) for (const feel of ['straight', 'swung-quavers', 'swung-semiquavers']) for (const gridStep of [3, 6, 12]) {
    const w = earlyTapWindow({ tempo, feel, gridStep })
    assert.ok(w > 0 && w <= EARLY_TAP_MAX_SECONDS)
    const [t] = tapsToTicks([{ down: 10 - w, up: 10.2 }], { passStart: 10, tempo, feel })
    assert.ok(t.start <= 0 && t.start >= -gridStep / 2 - 1e-9, `${tempo} ${feel} ${gridStep}: ${t.start}`)
    assert.equal(Math.max(0, Math.ceil(t.start / gridStep - 0.5) * gridStep), 0, 'quantised to beat 1')
  }
})

test('MM-01: an early first tap is reported as early in the timing statistics', () => {
  const s = tapTimingStats([{ down: 9.97, up: 10.1 }], { passStart: 10, tempo: 90, feel: 'straight', gridStep: 6 })
  assert.ok(Math.abs(s.meanMs + 30) < 1e-6)
})
