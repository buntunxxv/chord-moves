#!/usr/bin/env node
// Writes src/tools/melody-moves/core/chordRecords.fixture.js from the shared
// progression reader and resolver (src/shared/progression/coreFixtures.js).
//
//   node scripts/generate-core-chord-fixtures.mjs          write the file
//   node scripts/generate-core-chord-fixtures.mjs --check  exit 1 if stale
import { readFileSync, writeFileSync } from 'node:fs'
import { FIXTURE_PATH, buildFixtures, renderFixtures } from '../src/shared/progression/coreFixtures.js'

const text = renderFixtures(buildFixtures())
if (process.argv.includes('--check')) {
  let current = ''
  try { current = readFileSync(FIXTURE_PATH, 'utf8') } catch {}
  if (current !== text) { console.error(`✗ ${FIXTURE_PATH} is stale: run node scripts/generate-core-chord-fixtures.mjs`); process.exit(1) }
  console.log(`✓ ${FIXTURE_PATH} matches the reader`)
} else {
  writeFileSync(FIXTURE_PATH, text)
  console.log(`wrote ${FIXTURE_PATH}`)
}
