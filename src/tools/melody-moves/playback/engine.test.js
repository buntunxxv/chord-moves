// Playback edge cases (AP 80; D1-R38–R41), scripted in plain Node. The real
// shared lookahead scheduler runs at its real window (SCHEDULE_AHEAD_SECONDS)
// and pump interval, on a fake clock; the output records what is booked.
import test from 'node:test'
import assert from 'node:assert/strict'
import { LOOKAHEAD_MS, SCHEDULE_AHEAD_SECONDS } from '../../../shared/audio/lookaheadScheduler.js'
import { createComposition, createEditor, deleteNote, dispatch, lengthenNote, moveNoteTo, movePitch, placeNote, setFeel, setTempo, shortenNote } from '../core/index.js'
import { swingTick } from '../core/timeline.js'
import { createPlaybackEngine, START_DELAY_SECONDS } from './engine.js'

const T0 = START_DELAY_SECONDS
const spt = bpm => 60 / (bpm * 12)
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''}: ${a} vs ${b}`)

function melody(specs, overrides = {}) {
  const notes = specs.map(([pitch, start, length], i) => ({ id: i + 1, pitch, start, length }))
  return createComposition({ notes, nextId: notes.length + 1, ...overrides })
}

function rig() {
  let now = 0
  let tick = null
  const log = []
  let session = 0
  const engine = createPlaybackEngine({
    clock: () => now,
    createOutput: () => {
      const s = ++session
      return {
        attack: (pitch, time) => log.push({ s, type: 'on', pitch, time, at: now }),
        release: (pitch, time) => log.push({ s, type: 'off', pitch, time, at: now }),
        click: (time, level) => log.push({ s, type: 'click', level, time, at: now }),
        stopAll: time => log.push({ s, type: 'stopAll', time, at: now }),
      }
    },
    setIntervalFn: fn => { tick = fn; return 1 },
    clearIntervalFn: () => { tick = null },
  })
  const step = LOOKAHEAD_MS / 1000
  return {
    engine,
    log,
    get now() { return now },
    get session() { return session },
    // Runs the clock to `t`, pumping the scheduler every 25 ms as live.
    runTo(t) {
      while (now + step <= t + 1e-12) { now += step; tick?.() }
      now = t
    },
    of: (s, type) => log.filter(e => e.s === s && (!type || e.type === type)),
  }
}

// ---------- the basics ----------

test('loops: onsets, releases and clicks on the grid, pass after pass', () => {
  const r = rig()
  const c = melody([[60, 0, 6], [62, 12, 12], [64, 36, 12]], { loopBars: 1, tempo: 120 })
  r.engine.play(c)
  r.runTo(T0 + 3 * 2 - 0.2) // nearly three passes of 2 s
  const ons = r.of(1, 'on')
  const want = [0, 12, 36].flatMap(t => [0, 1, 2].map(p => p * 48 + t)).sort((a, b) => a - b)
  assert.equal(ons.length, want.length)
  ons.forEach((e, i) => close(e.time, T0 + want[i] * spt(120), `onset ${i}`))
  const offs = r.of(1, 'off').map(e => e.time)
  const wantOff = [6, 24, 48].flatMap(t => [0, 1, 2].map(p => p * 48 + t)).sort((a, b) => a - b).filter(t => T0 + t * spt(120) < r.now + SCHEDULE_AHEAD_SECONDS)
  assert.deepEqual(offs.length, wantOff.length)
  offs.forEach((t, i) => close(t, T0 + wantOff[i] * spt(120), `release ${i}`))
  const clicks = r.of(1, 'click')
  clicks.forEach((e, i) => { close(e.time, T0 + i * 12 * spt(120), `click ${i}`); assert.equal(e.level, i % 4 === 0 ? 'accent' : 'beat') })
  // Everything is booked ahead of time, never late.
  for (const e of r.log) assert.ok(e.time >= e.at - 1e-9, `${e.type} booked late`)
})

test('count-in: one bar of clicks, accent first, then the loop', () => {
  const r = rig()
  r.engine.play(melody([[60, 0, 6]], { loopBars: 1, tempo: 60 }), { countIn: true, click: false })
  r.runTo(T0 + 4 + 0.5)
  const clicks = r.of(1, 'click')
  assert.deepEqual(clicks.map(e => e.level), ['accent', 'beat', 'beat', 'beat'], 'count-in clicks even with the click off')
  clicks.forEach((e, i) => close(e.time, T0 + i, `count-in click ${i}`))
  close(r.of(1, 'on')[0].time, T0 + 4, 'first note after the count-in bar')
})

test('play from a chosen bar, then the loop continues from bar 1', () => {
  const r = rig()
  r.engine.play(melody([[60, 0, 6], [67, 48, 6]], { loopBars: 2, tempo: 120 }), { fromBar: 1, click: false })
  r.runTo(T0 + 2 + 2 + 0.5)
  const ons = r.of(1, 'on')
  assert.deepEqual(ons.slice(0, 3).map(e => e.pitch), [67, 60, 67])
  close(ons[0].time, T0, 'bar 2 first')
  close(ons[1].time, T0 + 2, 'then bar 1')
})

test('swing is applied to playback times only: off-beat quavers at 2/3 of the beat', () => {
  const r = rig()
  const c = melody([[60, 0, 6], [62, 6, 6], [64, 12, 3], [65, 15, 3]], { loopBars: 1, tempo: 60, feel: 'swung-quavers' })
  const before = JSON.stringify(c)
  r.engine.play(c, { click: false })
  r.runTo(T0 + 1.9)
  const ons = r.of(1, 'on').map(e => e.time - T0)
  close(ons[0], 0); close(ons[1], 2 / 3); close(ons[2], 1); close(ons[3], 1 + 1 / 3)
  assert.equal(JSON.stringify(c), before)
})

// ---------- AP 80: tempo changed during playback ----------

test('tempo change while playing keeps the musical position: no restart, gap or doubled onset', () => {
  const r = rig()
  const notes = Array.from({ length: 16 }, (_, i) => [60 + (i % 5), i * 6, 6]) // quavers, 2 bars
  let c = melody(notes, { loopBars: 2, tempo: 80 })
  r.engine.play(c, { click: true })
  r.runTo(1.3)
  const posBefore = r.engine.position().abs
  c = setTempo(c, 140).composition
  r.engine.update(c)
  const posAfter = r.engine.position().abs
  close(posAfter, posBefore, 'position unchanged at the change')
  r.runTo(1.3 + 3)
  const ons = r.of(1, 'on')
  // Onset ticks: every quaver once, in order, none missing, none twice.
  // Ticks worked out independently: 80 BPM up to the change at 1.3 s (the
  // last booked event was already past, so the change is anchored at now),
  // 140 BPM after it, from the position at the change.
  const tickOf = t => (t <= 1.3 ? (t - T0) / spt(80) : posBefore + (t - 1.3) / spt(140))
  const ticks = ons.map(e => Math.round(tickOf(e.time) * 1e6) / 1e6)
  ticks.forEach((t, i) => assert.equal(t, i * 6, `onset ${i} at tick ${t}`))
  assert.equal(new Set(ons.map(e => e.time)).size, ons.length, 'no doubled onset')
  // Spacing: 80 BPM before the change, 140 after (once past the booked window).
  const gaps = ons.slice(1).map((e, i) => e.time - ons[i].time)
  assert.ok(gaps.some(g => Math.abs(g - 6 * spt(80)) < 1e-9) && gaps.some(g => Math.abs(g - 6 * spt(140)) < 1e-9))
  assert.ok(gaps.every(g => g > 0 && g <= 6 * spt(80) + 1e-9), 'no gap longer than a quaver at the old tempo')
  // The tempo applies at once, from the musical position at the change: the
  // first unbooked onset is (its tick - position) at the new tempo after it.
  const firstNew = ons.findIndex(e => e.time > 1.3 + SCHEDULE_AHEAD_SECONDS)
  close(ons[firstNew].time, 1.3 + (firstNew * 6 - posBefore) * spt(140), 'new tempo from the change')
  close(ons[firstNew + 1].time - ons[firstNew].time, 6 * spt(140))
})

test('feel change while playing applies from the next scheduled note', () => {
  const r = rig()
  let c = melody(Array.from({ length: 8 }, (_, i) => [60, i * 6, 6]), { loopBars: 1, tempo: 60 })
  r.engine.play(c, { click: false })
  r.runTo(T0 + 1.45) // tick 17.4: tick 18 is inside the window, so already booked
  c = setFeel(c, 'swung-quavers').composition
  r.engine.update(c)
  r.runTo(T0 + 3.9)
  const ons = r.of(1, 'on').map(e => e.time - T0)
  close(ons[2], 1); close(ons[3], 1.5, 'tick 18 was booked straight before the change')
  close(ons[5], 2 + 2 / 3, 'the next scheduled off-beat swings')
  close(ons[7], 3 + 2 / 3)
})

// ---------- AP 80: sustained notes ----------

test('notes held over a barline and to the loop end release on time; nothing sounds past the loop end', () => {
  const r = rig()
  const c = melody([[60, 0, 12], [62, 36, 24], [64, 84, 12]], { loopBars: 2, tempo: 120 }) // 36+24 crosses bar 2; 84+12 ends at 96 = L
  r.engine.play(c, { click: false })
  r.runTo(T0 + 3 * 4 + 0.05)
  const L = 96
  const ons = r.of(1, 'on')
  const offs = r.of(1, 'off')
  for (const on of ons.filter(e => e.time < r.now - 1)) { // releases due before now
    const startAbs = Math.round((on.time - T0) / spt(120))
    const pass = Math.floor(startAbs / L)
    const note = c.notes.find(n => n.start === startAbs - pass * L)
    const off = offs.find(o => o.pitch === on.pitch && o.time > on.time - 1e-12)
    assert.ok(off, `release for ${on.pitch}`)
    close(off.time, on.time + note.length * spt(120), `${on.pitch} releases at its end`)
    assert.ok(off.time <= T0 + (pass + 1) * L * spt(120) + 1e-9, 'never past the loop end')
  }
  // The note ending at the loop end releases exactly at the pass boundary.
  const endNoteOff = offs.find(o => o.pitch === 64)
  close(endNoteOff.time, T0 + L * spt(120))
})

// ---------- AP 80: stop ----------

test('stop releases all sound at once; nothing more is booked', () => {
  const r = rig()
  r.engine.play(melody([[60, 0, 48]], { loopBars: 1, tempo: 60 }))
  r.runTo(1.5)
  r.engine.stop()
  const stop = r.of(1, 'stopAll')
  assert.equal(stop.length, 1)
  close(stop[0].time, 1.5, 'released at the moment of stop')
  const count = r.log.length
  r.runTo(5)
  assert.equal(r.log.length, count, 'nothing booked after stop')
  assert.equal(r.engine.playing, false)
  assert.equal(r.engine.position(), null)
})

// ---------- AP 80: restart ----------

test('restart from the chosen bar, with and without count-in, repeatedly', () => {
  const r = rig()
  const c = melody([[60, 0, 6], [62, 48, 6], [64, 96, 6], [65, 144, 6]], { loopBars: 4, tempo: 120 })
  const runs = [
    { fromBar: 2, countIn: true, first: 64 },
    { fromBar: 0, countIn: false, first: 60 },
    { fromBar: 3, countIn: false, first: 65 },
    { fromBar: 1, countIn: true, first: 62 },
    { fromBar: 2, countIn: true, first: 64 },
  ]
  for (const [i, run] of runs.entries()) {
    const start = r.now
    r.engine.play(c, { fromBar: run.fromBar, countIn: run.countIn, click: true })
    const s = r.session
    r.runTo(start + (run.countIn ? 2 : 0) + 0.3)
    const on = r.of(s, 'on')[0]
    assert.equal(on.pitch, run.first, `run ${i}: starts in bar ${run.fromBar + 1}`)
    close(on.time, start + T0 + (run.countIn ? 2 : 0), `run ${i}: first note time`)
    const firstClick = r.of(s, 'click')[0]
    close(firstClick.time, start + T0, `run ${i}: first click`)
    assert.equal(firstClick.level, 'accent')
    r.engine.stop()
    assert.equal(r.of(s, 'stopAll').length, 1)
    // Nothing from an earlier session is booked after its stop.
    for (let k = 1; k < s; k++) assert.ok(r.of(k).every(e => e.type === 'stopAll' || e.at <= r.of(k, 'stopAll')[0].at))
  }
})

// ---------- AP 80, D1-R40: edits while playing ----------
// 2-bar loop at 60 BPM: one tick = 1/12 s, so the 0.1 s window covers 1.2
// ticks. The playhead is put at tick 20.5 (bar 1, beat 2 and a bit):
//   behind the playhead: tick 15; inside the window: tick 21; ahead: 30.

const L = 96
const tAt = (abs, bpm = 60) => T0 + abs * spt(bpm)
const PLAYHEAD = 20.5

function editRig(specs) {
  const r = rig()
  const c = melody(specs, { loopBars: 2, tempo: 60 })
  r.engine.play(c, { click: false })
  r.runTo(tAt(PLAYHEAD))
  return { r, c }
}
const onsetsOf = (r, pitch) => r.of(1, 'on').filter(e => pitch === undefined || e.pitch === pitch).map(e => Math.round((e.time - T0) * 12 * 1000) / 1000)

test('R40: window length used by these tests is the scheduler\'s own', () => {
  assert.equal(SCHEDULE_AHEAD_SECONDS, 0.1)
  assert.ok(PLAYHEAD + SCHEDULE_AHEAD_SECONDS * 12 > 21 && PLAYHEAD + SCHEDULE_AHEAD_SECONDS * 12 < 24)
})

test('R40 place: ahead is heard this pass; inside the window or behind the playhead, from the next pass', () => {
  const { r, c } = editRig([[60, 0, 6]])
  let m = placeNote(c, { tick: 30, pitch: 70, length: 3 }).composition // ahead
  m = placeNote(m, { tick: 21, pitch: 71, length: 3 }).composition // inside the window
  m = placeNote(m, { tick: 15, pitch: 72, length: 3 }).composition // behind
  r.engine.update(m)
  r.runTo(tAt(L + 40))
  assert.deepEqual(onsetsOf(r, 70), [30, L + 30])
  assert.deepEqual(onsetsOf(r, 71), [L + 21])
  assert.deepEqual(onsetsOf(r, 72), [L + 15])
})

test('R40 delete: ahead is not heard; a sounding note stops at once; inside the window still plays this pass', () => {
  const { r, c } = editRig([[60, 18, 6], [61, 21, 3], [62, 30, 6]])
  // 60 is sounding (18..24). 61 at 21 is booked (inside the window). 62 is ahead.
  let m = deleteNote(c, 3).composition
  m = deleteNote(m, 2).composition
  m = deleteNote(m, 1).composition
  r.engine.update(m)
  r.runTo(tAt(L + 40))
  assert.deepEqual(onsetsOf(r, 62), [], 'deleted ahead: not heard')
  assert.deepEqual(onsetsOf(r, 61), [21], 'inside the window: heard this pass only')
  assert.deepEqual(onsetsOf(r, 60), [18], 'not heard next pass')
  const stop60 = r.of(1, 'off').find(e => e.pitch === 60)
  close(stop60.time, tAt(PLAYHEAD), 'the sounding note stopped at once')
})

test('R40 move: ahead moves this pass; a sounding note that moves stops at once', () => {
  const { r, c } = editRig([[60, 18, 6], [62, 30, 6]])
  let m = moveNoteTo(c, 2, 36).composition // ahead -> later
  m = moveNoteTo(m, 1, 42).composition // sounding -> later
  r.engine.update(m)
  r.runTo(tAt(L + 46))
  assert.deepEqual(onsetsOf(r, 62), [36, L + 36])
  assert.deepEqual(onsetsOf(r, 60), [18, 42, L + 42], 'sounding note stops, then plays at its new place this pass')
  close(r.of(1, 'off').find(e => e.pitch === 60).time, tAt(PLAYHEAD))
})

test('R40 re-pitch: a sounding note stops at once; the new pitch is heard where not yet booked', () => {
  const { r, c } = editRig([[60, 18, 6], [62, 30, 6]])
  let m = movePitch(c, 1, { semitones: 1 }).composition
  m = movePitch(m, 2, { semitones: 1 }).composition
  r.engine.update(m)
  r.runTo(tAt(L + 40))
  close(r.of(1, 'off').find(e => e.pitch === 60).time, tAt(PLAYHEAD), '60 stops at once')
  assert.deepEqual(onsetsOf(r, 61), [L + 18], 're-pitched sounding note: new pitch next pass')
  assert.deepEqual(onsetsOf(r, 63), [30, L + 30], 'ahead: new pitch this pass')
})

test('R40 shorten: a sounding note stops at its new end, or at once if that is past', () => {
  const { r, c } = editRig([[60, 12, 12], [62, 30, 12]])
  // 60 sounds 12..24 at tick 20.5. Shorten by 6 -> ends 18, already past: stops at once.
  let m = shortenNote(c, 1, 6).composition
  m = shortenNote(m, 2, 6).composition // ahead: 30..36
  r.engine.update(m)
  r.runTo(tAt(L + 44))
  close(r.of(1, 'off').find(e => e.pitch === 60).time, tAt(PLAYHEAD), 'end already past: at once')
  const offs62 = r.of(1, 'off').filter(e => e.pitch === 62).map(e => Math.round((e.time - T0) * 12))
  assert.deepEqual(offs62, [36, L + 36])
})

test('R40 shorten: a sounding note whose new end is still to come stops there', () => {
  const { r, c } = editRig([[60, 12, 24]]) // sounds 12..36
  const m = shortenNote(c, 1, 12).composition // -> 12..24, end still ahead of the playhead
  r.engine.update(m)
  r.runTo(tAt(L))
  const offs = r.of(1, 'off').filter(e => e.pitch === 60).map(e => Math.round((e.time - T0) * 12))
  assert.deepEqual(offs, [24])
})

test('R40 lengthen: ahead lengthens this pass; a sounding note sounds to its new end', () => {
  const { r, c } = editRig([[60, 18, 6], [62, 30, 6]])
  let m = lengthenNote(c, 1, 6).composition // sounding 18..24 -> 18..30
  m = lengthenNote(m, 2, 6).composition // ahead 30..36 -> 30..42
  r.engine.update(m)
  r.runTo(tAt(L + 46))
  const offTicks = p => r.of(1, 'off').filter(e => e.pitch === p).map(e => Math.round((e.time - T0) * 12))
  assert.deepEqual(offTicks(60), [30, L + 30])
  assert.deepEqual(offTicks(62), [42, L + 42])
})

test('R40 undo and redo follow the same rule', () => {
  const r = rig()
  let s = createEditor({ composition: melody([[60, 30, 6]], { loopBars: 2, tempo: 60 }) })
  r.engine.play(s.composition, { click: false })
  r.runTo(tAt(PLAYHEAD))
  s = dispatch(s, { type: 'delete', id: 1 }).state
  r.engine.update(s.composition)
  r.runTo(tAt(26))
  s = dispatch(s, { type: 'undo' }).state // ahead again: heard this pass
  r.engine.update(s.composition)
  r.runTo(tAt(29.5))
  s = dispatch(s, { type: 'redo' }).state // inside the window (30 is 0.04 s away): still heard this pass
  r.engine.update(s.composition)
  r.runTo(tAt(L + 40))
  assert.deepEqual(onsetsOf(r, 60), [30], 'heard this pass (undo, then redo inside the window), not the next')
})

test('R40 edits after the window during a count-in are heard in the first pass', () => {
  const r = rig()
  const c = melody([], { loopBars: 1, tempo: 60 })
  r.engine.play(c, { countIn: true, click: false })
  r.runTo(T0 + 1)
  r.engine.update(placeNote(c, { tick: 0, pitch: 67, length: 6 }).composition)
  r.runTo(T0 + 4.5)
  close(r.of(1, 'on')[0].time, T0 + 4)
})

test('loop shortened behind the playhead: the loop restarts from bar 1 at the next barline', () => {
  const r = rig()
  let c = melody([[60, 0, 6], [62, 60, 6]], { loopBars: 2, tempo: 60 })
  r.engine.play(c, { click: false })
  r.runTo(tAt(66))
  c = { ...c, loopBars: 1, notes: c.notes.filter(n => n.start < 48) }
  r.engine.update(c)
  r.runTo(tAt(100))
  assert.deepEqual(onsetsOf(r), [0, 60, 96], 'bar 1 again at the next barline (tick 96)')
})

test('the playhead follows tempo segments', () => {
  const r = rig()
  let c = melody([], { loopBars: 1, tempo: 60 })
  r.engine.play(c, { click: false })
  r.runTo(tAt(12))
  close(r.engine.position().loopTick, 12)
  c = setTempo(c, 120).composition
  r.engine.update(c)
  r.runTo(r.now + 0.5) // 12 ticks at 120 BPM
  close(r.engine.position().loopTick, 24, 'continuous through the change')
  assert.equal(swingTick(12, 'straight'), 12)
})

// ---------- review corrections: audible playhead vs booked position ----------

test('audible playhead around a loop boundary while the next pass is already booked', () => {
  const r = rig()
  r.engine.play(melody([[60, 0, 6]], { loopBars: 1, tempo: 60 }), { click: false })
  const boundary = T0 + 4 // pass 0 ends, pass 1 begins
  r.runTo(boundary - 0.03) // inside the window: pass 1's start is already booked
  const booked = r.engine.scheduledPosition()
  assert.ok(booked.abs >= 48, `next pass booked (cursor at tick ${booked.abs})`)
  const before = r.engine.position()
  assert.equal(before.pass, 0, 'still sounding pass 0')
  close(before.loopTick, 48 - 0.36, 'just before the boundary')
  r.runTo(boundary + 0.03)
  const after = r.engine.position()
  assert.equal(after.pass, 1)
  close(after.loopTick, 0.36, 'just after the boundary')
  r.runTo(boundary + 4 - 0.01)
  assert.equal(r.engine.position().pass, 1)
  close(r.engine.position().loopTick, 48 - 0.12)
  assert.equal(r.engine.lateSkipped, 0)
})

test('audible playhead allows for output latency; the booked position is separate', () => {
  let now = 0
  let tick = null
  const engine = createPlaybackEngine({
    clock: () => now,
    createOutput: () => ({ attack() {}, release() {}, click() {}, stopAll() {} }),
    outputLatency: () => 0.05,
    setIntervalFn: fn => { tick = fn; return 1 },
    clearIntervalFn: () => { tick = null },
  })
  engine.play(melody([[60, 0, 6]], { loopBars: 1, tempo: 60 }), { click: true })
  while (now < T0 + 1) { now += 0.025; tick() }
  close(engine.position().loopTick, (now - 0.05 - T0) * 12, 'audible = clock minus output latency')
  const booked = engine.scheduledPosition()
  assert.ok(booked.time <= now + SCHEDULE_AHEAD_SECONDS + 1e-9, 'booked position: the last booked event, within the window')
  assert.notEqual(booked.abs, engine.position().abs)
})

// ---------- review corrections: loop shortened behind the actual playhead ----------

// The playhead is in bar 6 of an 8-bar loop; the loop becomes 2 bars.
function shortenRig({ click, specs }) {
  const r = rig()
  let c = melody(specs, { loopBars: 8, tempo: 60 })
  r.engine.play(c, { click })
  const editAt = tAt(5 * 48 + 20) // bar 6, beat 2 and a bit
  r.runTo(editAt)
  c = { ...c, loopBars: 2, notes: c.notes.filter(n => n.start < 96) }
  r.engine.update(c)
  r.runTo(tAt(10 * 48))
  return { r, editAt }
}

test('shortened behind the playhead, click off, sparse melody: nothing until the next barline, then bar 1', () => {
  const { r, editAt } = shortenRig({ click: false, specs: [[60, 0, 6], [62, 60, 6], [67, 300, 6]] })
  const ons = r.of(1, 'on')
  assert.ok(ons.every(e => e.time >= e.at - 1e-9), 'nothing booked in the past')
  const after = ons.filter(e => e.time > editAt)
  // Next barline after the playhead is tick 288 (bar 7): bar 1 then, 2-bar loop after.
  assert.deepEqual(after.map(e => Math.round((e.time - T0) * 12)), [288, 288 + 60, 384, 384 + 60, 480])
  assert.deepEqual(after.map(e => e.pitch), [60, 62, 60, 62, 60])
  assert.equal(r.engine.lateSkipped, 0)
  // No burst: no two onsets within 50 ms.
  for (let i = 1; i < ons.length; i++) assert.ok(ons[i].time - ons[i - 1].time > 0.05)
})

test('shortened behind the playhead, click on: no beat skipped or doubled, bar 1 accented at the barline', () => {
  const { r, editAt } = shortenRig({ click: true, specs: [[60, 0, 6]] })
  const clicks = r.of(1, 'click')
  clicks.slice(1).forEach((c, i) => close(c.time - clicks[i].time, 1, `beat ${i + 1} a crotchet after the last`))
  const restart = clicks.find(c => c.time > editAt && c.level === 'accent')
  close(restart.time, tAt(288), 'accent at the next barline')
  assert.ok(clicks.every(e => e.time >= e.at - 1e-9))
  assert.equal(r.engine.lateSkipped, 0)
})

test('shortened behind the playhead with only empty bars there: no retroactive attacks or bursts', () => {
  for (const click of [false, true]) {
    const { r } = shortenRig({ click, specs: [[60, 0, 6]] }) // bars 2-8 empty
    const ons = r.of(1, 'on').map(e => Math.round((e.time - T0) * 12))
    assert.deepEqual(ons, [0, 288, 384, 480], `click ${click}`)
    assert.ok(r.log.every(e => e.type === 'stopAll' || e.time >= e.at - 1e-9))
    assert.equal(r.engine.lateSkipped, 0)
  }
})

test('an empty loop shortened behind the playhead keeps time, and a note added later is heard on time', () => {
  const r = rig()
  let c = melody([], { loopBars: 8, tempo: 60 })
  r.engine.play(c, { click: false })
  r.runTo(tAt(250))
  c = { ...c, loopBars: 1 }
  r.engine.update(c)
  r.runTo(tAt(260))
  const waiting = r.engine.position()
  assert.equal(waiting.overrun, true, 'running on to the barline at 288 before bar 1')
  assert.equal(waiting.loopTick, 48, 'the playhead waits at the new loop end')
  r.runTo(tAt(300))
  assert.equal(r.engine.position().pass, 1)
  close(r.engine.position().loopTick, 12)
  c = placeNote(c, { tick: 24, pitch: 64, length: 6 }).composition
  r.engine.update(c)
  r.runTo(tAt(340))
  assert.deepEqual(r.of(1, 'on').map(e => Math.round((e.time - T0) * 12)), [312])
  assert.equal(r.engine.lateSkipped, 0)
})

test('shortened just as the next pass is booked: the new loop length applies from that pass', () => {
  const r = rig()
  let c = melody([[60, 0, 6], [62, 48, 6]], { loopBars: 2, tempo: 60 })
  r.engine.play(c, { click: false })
  r.runTo(tAt(96) - 0.03) // pass 1's start (tick 96) is already booked
  c = { ...c, loopBars: 1, notes: [c.notes[0]] }
  r.engine.update(c)
  r.runTo(tAt(96 + 48 * 3))
  assert.deepEqual(r.of(1, 'on').map(e => Math.round((e.time - T0) * 12)), [0, 48, 96, 144, 192, 240])
  assert.deepEqual(r.of(1, 'on').map(e => e.pitch), [60, 62, 60, 60, 60, 60])
  assert.equal(r.engine.lateSkipped, 0)
})

// ---------- review corrections: bounded bookkeeping ----------

test('uninterrupted playback keeps bookkeeping bounded (released voices pruned)', () => {
  const r = rig()
  const c = melody(Array.from({ length: 16 }, (_, i) => [60 + (i % 7), i * 3, 3]), { loopBars: 1, tempo: 160 })
  r.engine.play(c, { click: true })
  const seen = []
  for (let pass = 0; pass < 300; pass++) {
    r.runTo(r.now + 4 * 60 / 160)
    seen.push(r.engine.planner.bookkeeping.voices)
  }
  const bk = r.engine.planner.bookkeeping
  assert.equal(r.of(1, 'on').length >= 300 * 16 - 16, true, 'played 300 passes')
  assert.ok(Math.max(...seen) <= 24, `voices stay bounded (max ${Math.max(...seen)})`)
  assert.ok(bk.passes <= 4 && bk.segments <= 2 && bk.freezes <= 1, JSON.stringify(bk))
})

test('tempo changes during long playback do not accumulate segments', () => {
  const r = rig()
  let c = melody([[60, 0, 6]], { loopBars: 1, tempo: 100 })
  r.engine.play(c, { click: true })
  for (let i = 0; i < 100; i++) {
    r.runTo(r.now + 3)
    c = setTempo(c, 100 + (i % 2) * 20).composition
    r.engine.update(c)
  }
  r.runTo(r.now + 5)
  assert.ok(r.engine.planner.bookkeeping.segments <= 3, JSON.stringify(r.engine.planner.bookkeeping))
})

test('timeOfTick gives the booked time of an absolute tick (for rhythm-first taps)', () => {
  const r = rig()
  r.engine.play(melody([], { loopBars: 1, tempo: 60 }), { countIn: true, click: false })
  close(r.engine.timeOfTick(-48), T0, 'count-in starts at the first booked time')
  close(r.engine.timeOfTick(0), T0 + 4, 'tick 0 after the count-in bar')
  close(r.engine.timeOfTick(48), T0 + 8)
  r.engine.stop()
  assert.equal(r.engine.timeOfTick(0), null)
})

// ---------- one-pass playback (rhythm-first entry, PR 4 correction) ----------

test('one pass: count-in and exactly one pass; nothing of a second pass is booked', () => {
  const r = rig()
  const c = melody([[60, 0, 12], [62, 36, 12]], { loopBars: 1, tempo: 120 }) // second note ends exactly at the loop end
  let ended = null
  r.engine.play(c, { countIn: true, click: true, onePass: true, onEnd: e => { ended = e } })
  r.runTo(T0 + 2 + 2 + 3)
  const passEnd = T0 + 2 + 2
  close(r.engine.passEndTime(), passEnd)
  assert.ok(ended, 'onEnd called')
  close(ended.endTime, passEnd)
  const after = r.log.filter(e => e.time >= passEnd - 1e-9 && e.type !== 'off')
  assert.deepEqual(after, [], 'no click or note at or after the pass end')
  const offAtEnd = r.of(1, 'off').find(e => e.pitch === 62)
  close(offAtEnd.time, passEnd, 'a note held to the end still releases there')
  assert.equal(r.of(1, 'click').length, 8, 'four count-in clicks and four in the pass')
  assert.equal(r.of(1, 'on').length, 2)
})

test('one pass from a later bar ends at the loop end; edits during the pass still follow R40', () => {
  const r = rig()
  let c = melody([[60, 48, 6]], { loopBars: 2, tempo: 120 })
  r.engine.play(c, { fromBar: 1, click: false, onePass: true })
  close(r.engine.passEndTime(), T0 + 2)
  c = placeNote(c, { tick: 72, pitch: 64, length: 6 }).composition
  r.engine.update(c)
  r.runTo(T0 + 5)
  assert.deepEqual(r.of(1, 'on').map(e => e.pitch), [60, 64])
})
