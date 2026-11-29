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
