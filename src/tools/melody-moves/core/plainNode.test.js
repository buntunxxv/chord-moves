// AP 83: the core tests run in plain Node, with no DOM or browser globals.
// Run through `npm run test:melody-core`, which preloads
// scripts/lib/plain-node.mjs (removing Node's own `navigator` and
// `localStorage`). This test fails if a browser global is present, so it
// also fails if someone loads jsdom or happy-dom for the core.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as core from './index.js'

const GLOBALS = ['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'indexedDB',
  'AudioContext', 'webkitAudioContext', 'OfflineAudioContext', 'requestAnimationFrame', 'HTMLElement']

test('running under the plain-Node preload', () => {
  assert.equal(globalThis.__MELODY_CORE_PLAIN_NODE__, true, 'run with: npm run test:melody-core')
})

for (const name of GLOBALS) {
  test(`no browser global: ${name}`, () => {
    assert.equal(typeof globalThis[name], 'undefined')
    assert.equal(name in globalThis, false)
  })
}

test('the whole core loads and edits without them', () => {
  const s = core.dispatch(core.createEditor(), { type: 'place', tick: 0, pitch: 60 })
  assert.equal(s.state.composition.notes.length, 1)
  assert.equal(core.tickToSeconds(48, 120, 'swung-quavers'), 2)
})
