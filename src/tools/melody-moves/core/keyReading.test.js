// Key reading of imported chords (M2 PR 3, review corrections 1 Dec 2026):
// suggested only on evidence; ambiguity and too little evidence said
// plainly; no arbitrary tie-break presented as evidence; the reading kept
// apart from the current harmony after edits. Plain Node, real reader
// records (chordRecords.fixture.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applySuggestedCentre, checkInvariant, clearHarmony, createComposition, describeImportReading, importProgression,
  importReadingStatus, readKeyFromChords, setHome,
} from './index.js'
import { REC } from './testHelpers.js'

const read = names => readKeyFromChords(names.map(n => ({ record: REC[n], length: 48 })))
const key = r => r.status === 'suggested' ? `${r.tonic} ${r.type}` : r.status
const CURRENT = { kind: 'current', name: null, savedAt: null, readerVersion: 1 }
const entries = names => names.map(n => ({ record: REC[n] }))
const banned = /\b(correct|wrong|best|should|avoid|mistake|error|better)\b/i

test('clear evidence: starts and ends on the home chord, or closes on it from its dominant', () => {
  assert.equal(key(read(['C', 'F', 'G7', 'C'])), '0 major')
  assert.match(read(['C', 'F', 'G7', 'C']).reason, /closes on its home chord from its dominant/)
  assert.equal(key(read(['Am', 'Dm7', 'G7', 'C'])), '0 major', 'vi–ii–V–I closes on C from G7')
  assert.equal(key(read(['Am', 'Dm', 'E', 'Am'])), '9 minor', 'starts and ends on Am, closes from E')
  assert.equal(key(read(['Am', 'F', 'G', 'Am'])), '9 minor', 'starts and ends on Am')
})

test('ambiguous: Am F C G reads as A minor or C major, and neither is chosen', () => {
  const r = read(['Am', 'F', 'C', 'G'])
  assert.equal(r.status, 'ambiguous')
  assert.equal(r.tonic, null)
  assert.deepEqual(r.candidates.map(k => `${k.tonic} ${k.type}`).sort(), ['0 major', '9 minor'])
  assert.match(r.reason, /fit (A minor or C major|C major or A minor) equally/)
  assert.match(r.reason, /no single key is suggested/)
  // The opening chord alone is not taken as home.
  assert.equal(read(['C', 'Am']).status, 'ambiguous')
  assert.equal(read(['C', 'F']).status, 'ambiguous', 'C major or F major')
})

test('weaker evidence is named as such: the only fitting key whose home chord appears', () => {
  const r = read(['Dm', 'Em', 'F', 'C'])
  assert.equal(key(r), '0 major')
  assert.match(r.reason, /ends on its home chord/)
})

test('one chord, repeated or not, is not enough to suggest a key', () => {
  for (const names of [['C'], ['C', 'C'], ['C11'], ['F# · B · F (notes only)'], ['C', 'C Drop-2']]) {
    const r = read(names)
    assert.equal(r.status, 'none', names.join(' '))
    assert.match(r.reason, /one chord is not enough/)
  }
})

test('chromatic progressions: no key is suggested without evidence', () => {
  const borrowed = read(['C', 'Ab', 'Bb', 'C'])
  assert.equal(borrowed.status, 'none', 'C Ab Bb C: the best-fitting keys (E♭ major, C minor) have no home chord here')
  const outside = read(['C', 'Eb', 'F#', 'A'])
  assert.equal(outside.status, 'none')
  assert.match(outside.reason, /outside any one major or minor key/)
  const symmetric = read(['Cdim7', 'Caug'])
  assert.equal(symmetric.status === 'suggested', false)
})

test('no reading is decided by tie-break order: transposing or reversing key order changes nothing', () => {
  // Every result is either a single key with evidence or names all candidates.
  for (const names of [['Am', 'F', 'C', 'G'], ['C', 'F'], ['C', 'Am'], ['Dm', 'Em', 'F', 'C'], ['C', 'F', 'G7', 'C']]) {
    const r = read(names)
    if (r.status === 'suggested') assert.equal(r.candidates.length, 1)
    if (r.status === 'ambiguous') assert.ok(r.candidates.length >= 2)
    assert.doesNotMatch(r.reason, /major before minor|lower|tie/i)
    assert.doesNotMatch(r.reason, banned)
  }
  assert.equal(readKeyFromChords([]), null)
})

test('import: a suggestion is stored only with evidence; otherwise the inferred centre stays empty', () => {
  const amb = importProgression(createComposition(), { entries: entries(['Am', 'F', 'C', 'G']), source: CURRENT }).composition
  assert.equal(amb.tonalCentre.inferredCentre, null)
  assert.equal(amb.tonalCentre.inferredReading, null)
  assert.equal(amb.importInfo.keyReading.status, 'ambiguous')
  assert.deepEqual(checkInvariant(amb), [])
  const r = importProgression(createComposition(), { entries: entries(['Am', 'F', 'C', 'G']), source: CURRENT })
  assert.ok(r.reports.some(x => /^No key suggested\..*Your frame is unchanged\.$/.test(x.message)))

  const one = importProgression(createComposition(), { entries: entries(['C']), source: CURRENT }).composition
  assert.equal(one.tonalCentre.inferredCentre, null)
  assert.equal(one.importInfo.keyReading.status, 'none')

  const clear = importProgression(createComposition(), { entries: entries(['C', 'F', 'G7', 'C']), source: CURRENT }).composition
  assert.equal(clear.tonalCentre.inferredCentre, 0)
  assert.equal(clear.importInfo.keyReading.status, 'suggested')
})

test('the working frame and intended centre never change: suggested, ambiguous or none', () => {
  const authored = setHome(createComposition(), { tonic: 2, type: 'minor' }).composition
  for (const names of [['C', 'F', 'G7', 'C'], ['Am', 'F', 'C', 'G'], ['C'], ['C', 'Eb', 'F#', 'A']]) {
    for (const start of [createComposition(), authored]) {
      const c = importProgression(start, { entries: entries(names), source: CURRENT }).composition
      assert.deepEqual(c.tonalCentre.frame, start.tonalCentre.frame, names.join(' '))
      assert.equal(c.tonalCentre.intendedCentre, start.tonalCentre.intendedCentre)
    }
  }
})

test('the import reading is labelled as a reading of the chords as imported, not of edited or cleared harmony', () => {
  const imported = importProgression(createComposition(), { entries: entries(['C', 'F', 'G7', 'C']), source: CURRENT }).composition
  assert.equal(importReadingStatus(imported), 'unchanged')
  assert.match(describeImportReading(imported).note, /chords as imported/)
  assert.match(imported.tonalCentre.inferredReading.reason, /^A reading of the chords as imported: /)

  // Any chord change (here: a different chord in bar 4) marks it edited.
  const edited = { ...imported, harmony: imported.harmony.map((h, i) => (i === 3 ? { ...h, chord: REC.Am } : h)) }
  assert.equal(importReadingStatus(edited), 'edited')
  assert.match(describeImportReading(edited).note, /does not describe the chords now/)
  // Resizing a chord also counts.
  const resized = { ...imported, harmony: imported.harmony.map((h, i) => (i === 0 ? { ...h, length: 24 } : h)) }
  assert.equal(importReadingStatus(resized), 'edited')

  const cleared = clearHarmony(imported).composition
  assert.equal(importReadingStatus(cleared), 'cleared')
  assert.match(describeImportReading(cleared).note, /since been cleared/)
  // The reading itself is kept as the record of the import; only its label changes.
  assert.deepEqual(cleared.tonalCentre.inferredReading, imported.tonalCentre.inferredReading)

  assert.equal(importReadingStatus(createComposition()), 'none')
  assert.equal(describeImportReading(createComposition()), null)
  for (const c of [imported, edited, cleared]) assert.doesNotMatch(describeImportReading(c).note, banned)
})

test('applying the suggestion stays the author\'s own action', () => {
  const c = importProgression(createComposition(), { entries: entries(['C', 'F', 'G7', 'C']), source: CURRENT }).composition
  const applied = applySuggestedCentre(c, { tonic: 0, type: 'major' }).composition
  assert.deepEqual(applied.tonalCentre.frame, { tonic: 0, type: 'major', source: 'author' })
})
