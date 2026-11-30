// Player: Stop stops playback and every outstanding preview (D1-R41).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createPlayer } from './player.js'

function fakes() {
  const log = []
  let now = 1
  const engine = {
    playing: false,
    play(c, o) { this.playing = true; log.push(['play', o]) },
    stop() { this.playing = false; log.push(['engine.stop']) },
    update() {}, setClick() {}, position: () => null, scheduledPosition: () => null,
  }
  const preview = { play: (p, t) => log.push(['preview', p, t]), stopAll: t => log.push(['preview.stopAll', t]) }
  const player = createPlayer({ engine, preview, unlock: async () => log.push(['unlock']), now: () => now })
  return { log, player, setNow: t => { now = t } }
}

test('Stop stops playback and all previews at the same moment', async () => {
  const { log, player, setNow } = fakes()
  await player.play({}, { fromBar: 0 })
  await player.preview(64)
  setNow(2.5)
  player.stop()
  assert.deepEqual(log.slice(-2), [['engine.stop'], ['preview.stopAll', 2.5]])
  assert.equal(player.playing, false)
})

test('Stop while not playing still stops a sounding preview', async () => {
  const { log, player } = fakes()
  await player.preview(60)
  player.stop()
  assert.ok(log.some(e => e[0] === 'preview.stopAll'))
})

test('audio is unlocked inside the gesture before playing or previewing (D1-R42)', async () => {
  const { log, player } = fakes()
  await player.preview(60)
  await player.play({}, {})
  assert.deepEqual(log.map(e => e[0]), ['unlock', 'preview', 'unlock', 'play'])
})

// ---------- requests still waiting for unlock (review correction) ----------

// An unlock that completes only when the test says so.
function delayedRig() {
  const log = []
  const pending = []
  const engine = {
    playing: false,
    play(c, o) { this.playing = true; log.push(['play', o.tag]) },
    stop() { this.playing = false; log.push(['engine.stop']) },
    update() {}, setClick() {}, position: () => null, scheduledPosition: () => null,
  }
  const preview = { play: p => log.push(['preview', p]), stopAll: () => log.push(['preview.stopAll']) }
  const unlock = () => new Promise(resolve => pending.push(resolve))
  const player = createPlayer({ engine, preview, unlock, now: () => 0 })
  const release = async (i = 0) => { pending.splice(i, 1)[0]?.(); await new Promise(r => setImmediate(r)) }
  const releaseAll = async () => { while (pending.length) await release() }
  const sounded = () => log.filter(e => e[0] === 'play' || e[0] === 'preview')
  return { log, player, pending, release, releaseAll, sounded, engine }
}

test('Stop invalidates a Play still waiting for unlock: the unlock completing afterwards does not start playback', async () => {
  const r = delayedRig()
  const p = r.player.play({}, { tag: 'A' })
  r.player.stop()
  await r.releaseAll()
  assert.equal(await p, false)
  assert.deepEqual(r.sounded(), [])
  assert.equal(r.engine.playing, false)
})

test('Stop invalidates previews still waiting for unlock', async () => {
  const r = delayedRig()
  const a = r.player.preview(60)
  const b = r.player.preview(64)
  r.player.stop()
  await r.releaseAll()
  assert.deepEqual([await a, await b], [false, false])
  assert.deepEqual(r.sounded(), [])
})

test('an older pending Play never overrides a newer Play, whichever unlock completes first', async () => {
  for (const order of [[0, 0], [1, 0]]) { // older first, then newer first
    const r = delayedRig()
    const older = r.player.play({}, { tag: 'old' })
    const newer = r.player.play({}, { tag: 'new' })
    await r.release(order[0])
    await r.release(order[1])
    assert.deepEqual([await older, await newer], [false, true], `release order ${order}`)
    assert.deepEqual(r.sounded(), [['play', 'new']])
  }
})

test('fresh requests after Stop work normally', async () => {
  const r = delayedRig()
  const stale = r.player.play({}, { tag: 'before' })
  r.player.stop()
  const fresh = r.player.play({}, { tag: 'after' })
  const prev = r.player.preview(67)
  await r.releaseAll()
  assert.deepEqual([await stale, await fresh, await prev], [false, true, true])
  assert.deepEqual(r.sounded(), [['play', 'after'], ['preview', 67]])
})

test('a preview requested while a Play is pending is not cancelled by that Play, and previews do not cancel each other', async () => {
  const r = delayedRig()
  const a = r.player.preview(60)
  const p = r.player.play({}, { tag: 'A' })
  const b = r.player.preview(62)
  await r.releaseAll()
  assert.deepEqual([await a, await p, await b], [true, true, true])
})

test('Stop between two pending requests: only the request made after it survives', async () => {
  const r = delayedRig()
  const first = r.player.play({}, { tag: '1' })
  r.player.stop()
  const second = r.player.play({}, { tag: '2' })
  r.player.stop()
  const third = r.player.play({}, { tag: '3' })
  await r.releaseAll()
  assert.deepEqual([await first, await second, await third], [false, false, true])
  assert.deepEqual(r.sounded(), [['play', '3']])
})

// ---------- unlock inside the gesture (PR 4 correction) ----------

test('play() and preview() call unlock synchronously, inside the gesture, before any await', () => {
  let calls = 0
  const engine = { playing: false, play() {}, stop() {}, update() {}, setClick() {}, position: () => null, scheduledPosition: () => null }
  const player = createPlayer({ engine, preview: { play() {}, stopAll() {} }, unlock: () => { calls++; return new Promise(() => {}) }, now: () => 0 })
  player.preview(60)
  assert.equal(calls, 1, 'preview: unlock already called before returning')
  player.play({}, {})
  assert.equal(calls, 2, 'play: unlock already called before returning')
})

// ---------- MM-03: audio that did not start ----------

test('MM-03: if audio did not start, nothing is booked and the request reports false; the next one tries again', async () => {
  const log = []
  let state = 'suspended'
  const engine = { playing: false, play() { log.push('engine.play') }, stop() {}, update() {}, setClick() {}, position: () => null, scheduledPosition: () => null }
  const preview = { play: () => log.push('preview'), stopAll() {} }
  const player = createPlayer({ engine, preview, unlock: async () => state, now: () => 0 })
  assert.equal(await player.play({}, {}), false)
  assert.equal(await player.preview(60), false)
  assert.deepEqual(log, [])
  state = 'running'
  assert.equal(await player.play({}, {}), true)
  assert.deepEqual(log, ['engine.play'])
})
