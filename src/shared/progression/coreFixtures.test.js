// The core's chord-record fixtures (M2 PR 2) are exactly what the shared
// reader and resolver produce now. The core cannot import the reader (AC-33),
// so its tests use a committed copy; this test fails if the copy drifts.
// To refresh it: node scripts/generate-core-chord-fixtures.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildFixtures } from './coreFixtures.js'
import { CHORD_RECORDS } from '../../tools/melody-moves/core/chordRecords.fixture.js'

test('core chord-record fixtures match the reader and resolver', () => {
  assert.deepEqual(CHORD_RECORDS, buildFixtures())
})
