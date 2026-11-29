// The shared lookahead scheduler's addition for Melody Moves (M1 PR 3):
// discardPending(). Existing behaviour is covered in rhythmDice.test.js.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLookaheadScheduler } from './lookaheadScheduler.js'

function rig(events) {
  let now = 0
  let tick = null
  const booked = []
  let calls = 0
  const source = { next: () => { calls++; return events.shift() ?? null } }
  const s = createLookaheadScheduler({
    clock: () => now,
    source,
    schedule: e => booked.push(e),
    setIntervalFn: fn => { tick = fn; return 1 },
    clearIntervalFn: () => { tick = null },
  })
  return { s, booked, get calls() { return calls }, run(t) { while (now + 0.025 <= t + 1e-12) { now += 0.025; tick?.() } now = t } }
}

test('without discardPending the scheduler behaves as before: one event read ahead is held', () => {
  const r = rig([{ time: 0.05 }, { time: 0.5 }, { time: 0.6 }])
  r.s.start()
  assert.deepEqual(r.booked.map(e => e.time), [0.05])
  assert.equal(r.calls, 2, 'the 0.5 event was read and is held')
  r.run(0.45)
  assert.deepEqual(r.booked.map(e => e.time), [0.05, 0.5])
})

test('discardPending drops the held event and asks the source again; nothing booked is touched', () => {
  const events = [{ time: 0.05 }, { time: 0.5, v: 'old' }]
  const r = rig(events)
  r.s.start()
  events.push({ time: 0.5, v: 'new' })
  r.s.discardPending()
  r.s.pump()
  r.run(0.45)
  assert.deepEqual(r.booked.map(e => e.v ?? e.time), [0.05, 'new'])
})
