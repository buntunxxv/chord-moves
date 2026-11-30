// The generated chord catalogue as the core sees it (M2 PR 1). Plain Node,
// no packages: this checks the data's shape and the AP 59 groups. Agreement
// with Tonal and CHORD_DATA is checked when the file is generated
// (scripts/generate-chord-catalogue.mjs --check, in CI) and by
// src/shared/progression/catalogue.test.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BASS_PITCH_CLASSES, CHORD_CATALOGUE, CHORD_GROUPS, CHORD_ROOTS, CHORD_TYPES } from './chordCatalogue.generated.js'

test('25 types on 17 roots: 425 chords, each type and root once', () => {
  assert.equal(CHORD_TYPES.length, 25)
  assert.equal(new Set(CHORD_TYPES.map(t => t.id)).size, 25)
  assert.equal(CHORD_ROOTS.length, 17)
  const chords = Object.values(CHORD_CATALOGUE)
  assert.equal(chords.length, 425)
  for (const root of CHORD_ROOTS) {
    for (const t of CHORD_TYPES) {
      const found = chords.filter(c => c.root === root && c.typeId === t.id)
      assert.equal(found.length, 1, `${root} ${t.id}`)
      assert.equal(found[0].symbol, root + t.suffix)
    }
  }
})

test('four disclosure groups in AP 59 order; every type in exactly one', () => {
  assert.deepEqual(CHORD_GROUPS.map(g => g.id), [1, 2, 3, 4])
  const byGroup = id => CHORD_TYPES.filter(t => t.group === id).map(t => t.id)
  assert.deepEqual(byGroup(1), ['maj', 'm'])
  assert.deepEqual(byGroup(2), ['dim', 'aug', 'sus2', 'sus4', 'add9'])
  assert.deepEqual(byGroup(3), ['7', 'maj7', 'm7', 'm7b5', 'dim7'])
  assert.equal(byGroup(4).length, 13)
})

test('groups are disclosure only: nothing locks, levels or gates a type (AC-28)', () => {
  const lockLike = ['lock', 'level', 'requir', 'prereq', 'pro', 'tier', 'gate', 'enabled', 'available']
  for (const item of [...CHORD_GROUPS, ...CHORD_TYPES]) {
    for (const field of Object.keys(item)) {
      assert.ok(!lockLike.some(w => field.toLowerCase().includes(w)), `field ${field}`)
    }
  }
})

test('bass choices: the 12 pitch classes, with slash eligibility per type as in Chord Moves', () => {
  assert.equal(BASS_PITCH_CLASSES.length, 12)
  const ineligible = CHORD_TYPES.filter(t => !t.slashEligible).map(t => t.id)
  assert.deepEqual(ineligible, ['dim', 'aug', 'dim7'])
})

test('construction data is complete and consistent for every chord', () => {
  for (const c of Object.values(CHORD_CATALOGUE)) {
    assert.ok(Number.isInteger(c.rootPc) && c.rootPc >= 0 && c.rootPc < 12, c.key)
    assert.ok(c.pcs.includes(c.rootPc), `${c.key}: root in construction`)
    assert.equal(c.spelling.length, c.pcs.length, `${c.key}: one spelled note per pitch class`)
    assert.ok(c.storedSpelling.length >= c.pcs.length, c.key)
  }
})

test('L1: the 11th chords are built without the 3rd', () => {
  const c11 = CHORD_CATALOGUE.C11
  assert.deepEqual(c11.spelling, ['C', 'G', 'Bb', 'D', 'F'])
  assert.ok(!c11.pcs.includes(4))
  const cm11 = CHORD_CATALOGUE.Cm11
  assert.ok(cm11.pcs.includes(3), 'm11 keeps its minor 3rd')
})

test('L3: 150 chords are spelled differently from Tonal; pitch classes are the same', () => {
  const differs = Object.values(CHORD_CATALOGUE).filter(c => c.spellingDiffers)
  assert.equal(differs.length, 150)
  assert.ok(CHORD_CATALOGUE['B7#11'].spellingDiffers)
  assert.ok(CHORD_CATALOGUE.Cdim7.spellingDiffers)
  assert.ok(!CHORD_CATALOGUE.Cmaj7.spellingDiffers)
})
