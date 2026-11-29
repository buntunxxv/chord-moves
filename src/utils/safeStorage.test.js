// safeStorage additions for Melody Moves (M1 PR 3, AP 82): checked reads and
// writes that never pretend memory is the device. The existing safeStorage
// behaviour (memory fallback) is unchanged.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readChecked, safeStorage, startSandbox, storageBacking, writeChecked } from './safeStorage.js'

test('with no device storage (plain Node), checked calls report it; safeStorage still falls back to memory', () => {
  assert.equal(storageBacking(), 'none')
  assert.deepEqual(writeChecked('k', 'v'), { ok: false, reason: 'unavailable' })
  assert.deepEqual(readChecked('k'), { ok: false, reason: 'unavailable' })
  safeStorage.setItem('k', 'v')
  assert.equal(safeStorage.getItem('k'), 'v', 'existing behaviour: memory for the visit')
  assert.deepEqual(readChecked('k'), { ok: false, reason: 'unavailable' }, 'memory is never reported as the device')
})

test('in the demo sandbox, checked calls use the sandbox', () => {
  startSandbox({ a: '1' })
  assert.equal(storageBacking(), 'sandbox')
  assert.deepEqual(readChecked('a'), { ok: true, value: '1' })
  assert.deepEqual(writeChecked('b', 2), { ok: true })
  assert.equal(safeStorage.getItem('b'), '2')
})
