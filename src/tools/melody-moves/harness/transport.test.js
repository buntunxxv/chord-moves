// Harness transport: cancellation of pending requests, leaving the harness,
// and the one-pass tap run (PR 4 corrections).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createTransport } from './transport.js'

function fakePlayer() {
  const log = []
  const pending = []
  const player = {
    play: (c, o) => new Promise(resolve => pending.push(() => { log.push(['play', o]); resolve(true) })),
    stop: () => log.push(['stop']),
    timeOfTick: abs => (abs === 0 ? 2 : null), // count-in 0..2 s, pass from 2 s
    passEndTime: () => 4,
  }
  const release = async () => { while (pending.length) pending.shift()(); await new Promise(r => setImmediate(r)) }
  return { player, log, release }
}

test('Stop invalidates a Play still waiting to start', async () => {
  const f = fakePlayer()
  const t = createTransport({ player: f.player })
  const p = t.play({}, {})
  t.stop()
  await f.release()
  assert.equal(await p, false)
  assert.equal(t.playing, false)
})

test('an older pending Play never overrides a newer one; a tap pass is a request like any other', async () => {
  const f = fakePlayer()
  const t = createTransport({ player: f.player })
  const a = t.play({}, { tag: 'a' })
  const b = t.startTapPass({})
  await f.release()
  assert.deepEqual([await a, await b], [false, true])
  assert.ok(t.tapRun)
})

test('leaving the harness (dispose) stops playback and cancels everything pending', async () => {
  const f = fakePlayer()
  const t = createTransport({ player: f.player })
  const p = t.play({}, {})
  t.dispose()
  await f.release()
  assert.equal(await p, false)
  assert.deepEqual(f.log.at(-1), ['play', {}], 'the player was asked, but its result is ignored')
  assert.ok(f.log.some(e => e[0] === 'stop'), 'playback stopped on leaving')
  assert.equal(await t.play({}, {}), false, 'nothing starts after leaving')
})

test('tap pass: count-in taps are ignored; one pass only; a held tap ends at the pass end', async () => {
  const f = fakePlayer()
  const t = createTransport({ player: f.player })
  const started = t.startTapPass({})
  await f.release()
  assert.equal(await started, true)
  assert.deepEqual(f.log.find(e => e[0] === 'play')[1], { fromBar: 0, countIn: true, click: true, onePass: true }, 'one pass, with count-in')
  assert.equal(t.tapDown(1.5), false, 'during the count-in: ignored')
  t.tapUp(1.6)
  assert.equal(t.tapDown(2.0), true)
  t.tapUp(2.2)
  t.tapDown(3.9) // still held at the end
  assert.equal(t.poll(3.95), null, 'not finished before the pass end')
  assert.equal(t.tapDown(4.1), false, 'after the pass end: ignored')
  const run = t.poll(4.0)
  assert.deepEqual(run, { passStart: 2, passEnd: 4, taps: [{ down: 2.0, up: 2.2 }, { down: 3.9, up: 4 }] })
  assert.equal(t.poll(4.1), null, 'returned once')
  assert.equal(t.playing, false)
  assert.equal(f.log.at(-1)[0], 'stop')
})

test('Stop during a tap pass ends it early and keeps the taps so far', async () => {
  const f = fakePlayer()
  const t = createTransport({ player: f.player })
  const s = t.startTapPass({})
  await f.release()
  await s
  t.tapDown(2.5); t.tapUp(2.6)
  const run = t.stop()
  assert.deepEqual(run.taps, [{ down: 2.5, up: 2.6 }])
  assert.equal(t.tapRun, null)
})

// ---------- MM-01: early first-beat taps ----------

test('MM-01: a first-beat tap just before the pass start is kept, with its true (early) time', async () => {
  const f = fakePlayer()
  const t = createTransport({ player: f.player })
  const p = t.startTapPass({}, { earlyWindow: 0.05 })
  await f.release(); await p
  assert.equal(t.tapDown(1.97), true, '30 ms early: kept')
  t.tapUp(2.1)
  assert.deepEqual(t.tapRun.taps, [{ down: 1.97, up: 2.1 }])
})

test('MM-01: the count-in is still ignored outside the early window, and the window edge is exact', async () => {
  const f = fakePlayer()
  const t = createTransport({ player: f.player })
  const p = t.startTapPass({}, { earlyWindow: 0.05 })
  await f.release(); await p
  assert.equal(t.tapDown(1.5), false, 'a count-in beat')
  assert.equal(t.tapDown(1.949), false, 'just outside the window')
  assert.equal(t.tapDown(1.95), true, 'at the window edge')
})

test('MM-01: without an early window the old boundary applies; still exactly one pass', async () => {
  const f = fakePlayer()
  const t = createTransport({ player: f.player })
  const p = t.startTapPass({})
  await f.release(); await p
  assert.equal(t.tapDown(1.99), false)
  assert.equal(t.tapDown(2.5), true)
  t.tapUp(2.6)
  assert.equal(t.tapDown(4.01), false, 'after the pass')
  const run = t.poll(4)
  assert.equal(run.taps.length, 1)
  assert.equal(f.log.filter(e => e[0] === 'play').length, 1)
  assert.equal(f.log.at(-1)[0], 'stop')
})
