// Contract with Chord Moves' stored format (M2 PR 1; AP 43, AP 129).
//
// Chord Moves keeps its own read and write paths in M2 (its source is not
// changed). Until a separate brief adopts the shared reader there, this
// test reads the Chord Moves source and fails if the format it writes moves
// away from what the reader expects: storage keys, entry fields, the saved
// list's shape, the builder's symbols, and the voicing inputs. A failure
// here means: update the reader (and its version) with the founder's
// approval before anything else.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CHORD_TYPES } from '../../tools/melody-moves/core/chordCatalogue.generated.js'
import { STORAGE_KEYS } from './reader.js'

const src = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const app = src('App.jsx')
const strip = src('components/ProgressionStrip.jsx')
const selector = src('components/ChordSelector.jsx')
const voice = src('utils/voiceLeading.js')
const migrate = src('utils/migrateStorageKeys.js')

test('storage keys match the ones Chord Moves writes', () => {
  assert.match(app, new RegExp(`const PROGRESSION_STORAGE_KEY = '${STORAGE_KEYS.current}'`))
  assert.match(strip, new RegExp(`const SAVED_STORAGE_KEY = '${STORAGE_KEYS.saved}'`))
  assert.ok(app.includes('safeStorage.setItem(PROGRESSION_STORAGE_KEY, JSON.stringify(progression))'))
  assert.ok(strip.includes('safeStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(savedProgressions))'))
  // Older keys are migrated to these at start-up, before any tool reads them.
  assert.match(migrate, new RegExp(`\\['chordCompassProgression', '${STORAGE_KEYS.current}'\\]`))
  assert.match(migrate, new RegExp(`\\['chordCompassSavedProgressions', '${STORAGE_KEYS.saved}'\\]`))
})

test('entries are written as { chord, notes, guitarPositionIndex, keysPositionIndex[, frets] }', () => {
  assert.match(app, /const entry = \{ chord, notes, guitarPositionIndex: entryGuitarPositionIndex, keysPositionIndex: entryKeysPositionIndex, \.\.\.\(frets \? \{ frets \} : \{\}\) \}/)
  assert.match(app, /\.\.\.allowed\.map\(\(\{ chord, notes \}\) => \(\{ chord, notes, guitarPositionIndex: 0, keysPositionIndex: 0 \}\)\)/)
  // A voicing change rewrites keysPositionIndex only.
  assert.match(app, /\{ \.\.\.entry, keysPositionIndex: index \}/)
})

test('saved progressions are written as { name, chords, savedAt }', () => {
  assert.match(strip, /\{ name, chords: progression, savedAt \}/)
})

test('the builder writes the symbols the catalogue uses', () => {
  for (const t of CHORD_TYPES) {
    if (t.suffix === '') assert.match(selector, /if \(extension === 'none'\) return root\n/)
    else assert.ok(selector.includes(`return root + '${t.suffix}'`), `buildChordSymbol writes ${t.suffix}`)
  }
})

test('sounding voicing inputs are the stored voicing choice, the entitlement and the slash in the name', () => {
  assert.match(voice, /Math\.min\(entry\.keysPositionIndex \?\? 0, isPro \? 2 : 0\)/)
  assert.match(voice, /applySelectedVoicing\(entry\.notes, activeKeysIndex, entry\.chord\.includes\('\/'\)\)/)
})
