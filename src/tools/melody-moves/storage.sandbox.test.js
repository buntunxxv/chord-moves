// The real device backend inside the live demo's sandbox: never presented
// as saved on the device. Its own file, because the sandbox lasts for the
// whole process once started.
import test from 'node:test'
import assert from 'node:assert/strict'
import { startSandbox, safeStorage } from '../../utils/safeStorage.js'
import { MAIN_KEY, createMelodyStore, deviceBackend } from './storage.js'
import { createComposition } from './core/index.js'

test('plain Node (no device storage): the real backend reports none', () => {
  assert.equal(deviceBackend.persistence(), 'none')
  const store = createMelodyStore()
  assert.equal(store.load().status.reason, 'unavailable')
  assert.equal(store.save(createComposition()).state, 'not-saved')
})

test('demo sandbox: the real backend reports temporary; nothing is written; never "Saved on this device"', () => {
  startSandbox({})
  assert.equal(deviceBackend.persistence(), 'temporary')
  const store = createMelodyStore()
  assert.equal(store.load().status.reason, 'temporary')
  const st = store.save(createComposition())
  assert.equal(st.state, 'not-saved')
  assert.equal(st.reason, 'temporary')
  assert.equal(safeStorage.getItem(MAIN_KEY), null, 'not even written to the sandbox')
})
