// Timeline (AP 42): ticks to seconds at a tempo; swing at 2:1 changes
// playback times only, never stored data.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createComposition, loopSeconds, playbackNotes, secondsPerTick, secondsToTick, swingTick,
  tickToSeconds, unswingTick,
} from './index.js'
import { comp, C4, D4, E4 } from './testHelpers.js'

const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''} ${a} vs ${b}`)

test('straight: one crotchet is 60/tempo seconds; one bar at 120 BPM is 2 s', () => {
  close(secondsPerTick(60) * 12, 1)
  close(tickToSeconds(48, 120), 2)
  close(tickToSeconds(6, 160), 60 / 160 / 2)
  close(loopSeconds(createComposition({ loopBars: 8, tempo: 160 })), 8 * 4 * 60 / 160)
})

test('swung quavers: the off-beat quaver sounds at 2/3 of the beat; beats do not move', () => {
  assert.equal(swingTick(0, 'swung-quavers'), 0)
  assert.equal(swingTick(6, 'swung-quavers'), 8)
  assert.equal(swingTick(12, 'swung-quavers'), 12)
  assert.equal(swingTick(18, 'swung-quavers'), 20)
  assert.equal(swingTick(3, 'swung-quavers'), 4, 'between beat and off-beat: stretched linearly')
  assert.equal(swingTick(9, 'swung-quavers'), 10)
  close(tickToSeconds(6, 60, 'swung-quavers'), 2 / 3)
})

test('swung semiquavers: the second semiquaver of each quaver sounds at tick 4 of 6', () => {
  assert.equal(swingTick(3, 'swung-semiquavers'), 4)
  assert.equal(swingTick(6, 'swung-semiquavers'), 6)
  assert.equal(swingTick(9, 'swung-semiquavers'), 10)
  assert.equal(swingTick(12, 'swung-semiquavers'), 12)
})

test('swing never moves a barline or the loop end', () => {
  for (const feel of ['swung-quavers', 'swung-semiquavers']) {
    for (let bar = 0; bar <= 8; bar++) assert.equal(swingTick(bar * 48, feel), bar * 48)
  }
})

test('unswing is the exact inverse; secondsToTick inverts tickToSeconds at every tempo and feel', () => {
  for (const feel of ['straight', 'swung-quavers', 'swung-semiquavers']) {
    for (let t = 0; t <= 96; t += 0.5) {
      close(unswingTick(swingTick(t, feel), feel), t, `${feel} tick ${t}`)
      for (const tempo of [40, 97, 160]) close(secondsToTick(tickToSeconds(t, tempo, feel), tempo, feel), t, `${feel} ${tempo}`)
    }
  }
})

test('swing is monotonic: notes keep their order and never reach the next onset early', () => {
  for (const feel of ['swung-quavers', 'swung-semiquavers']) {
    let prev = -1
    for (let t = 0; t <= 96; t += 0.25) {
      const s = swingTick(t, feel)
      assert.ok(s > prev, `${feel} at ${t}`)
      prev = s
    }
  }
})

test('playback times apply the feel; the stored melody stays straight and unchanged', () => {
  const c = comp([[C4, 0, 6], [D4, 6, 6], [E4, 12, 36]], { loopBars: 1, tempo: 60, feel: 'swung-quavers' })
  const frozen = JSON.stringify(c)
  const times = playbackNotes(c)
  close(times[0].on, 0); close(times[0].off, 8 / 12)
  close(times[1].on, 8 / 12); close(times[1].off, 1)
  close(times[2].on, 1); close(times[2].off, 4)
  assert.equal(JSON.stringify(c), frozen, 'nothing in the composition changed')
  assert.deepEqual(c.notes.map(n => n.start), [0, 6, 12])
})

test('no note releases after the loop end, in any feel, at 160 BPM over 8 bars', () => {
  for (const feel of ['straight', 'swung-quavers', 'swung-semiquavers']) {
    const c = comp([[C4, 0, 9], [D4, 189, 195]], { loopBars: 8, tempo: 160, feel })
    const end = loopSeconds(c)
    for (const n of playbackNotes(c)) assert.ok(n.off <= end + 1e-9, `${feel}: ${n.off} > ${end}`)
    close(playbackNotes(c)[1].off, end, 'a note held to the loop end releases exactly at it')
  }
})

test('an unknown feel is refused', () => {
  assert.throws(() => swingTick(0, 'shuffle'), /Unknown feel/)
})
