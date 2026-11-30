// The generated catalogue against its two sources, checked independently of
// the generator (M2 PR 1; AP 58, AP 128 A, limitation L3). The L3 rule is
// the one scripts/validate-chord-data.mjs uses.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Chord, Note } from 'tonal'
import { CHORD_DATA } from '../../chordData.js'
import { CHORD_CATALOGUE } from '../../tools/melody-moves/core/chordCatalogue.generated.js'

const keyToSymbol = key => key.endsWith(' major') ? key.slice(0, -6) : key.endsWith(' minor') ? key.slice(0, -6) + 'm' : key
const pc = n => n.replace(/\d+$/, '')
const byChroma = pcs => [...pcs].sort((a, b) => Note.chroma(a) - Note.chroma(b))

test('the catalogue holds exactly the CHORD_DATA chords', () => {
  assert.deepEqual(Object.keys(CHORD_CATALOGUE).sort(), Object.keys(CHORD_DATA).sort())
})

test('construction spelling is Tonal\'s; pitch classes are the stored ones', () => {
  for (const [key, c] of Object.entries(CHORD_CATALOGUE)) {
    assert.deepEqual(c.spelling, Chord.get(c.symbol).notes, key)
    const stored = [...new Set(CHORD_DATA[key].notes.map(n => Note.chroma(n)))].sort((a, b) => a - b)
    assert.deepEqual(c.pcs, stored, key)
    assert.deepEqual(c.storedSpelling, CHORD_DATA[key].notes.map(pc), key)
  }
})

test('L3 flags match validate-chord-data\'s rule: 150 chords, same pitches, other names', () => {
  const flagged = []
  for (const [key, entry] of Object.entries(CHORD_DATA)) {
    const tonal = byChroma(Chord.get(keyToSymbol(key)).notes)
    const stored = byChroma(entry.notes.map(pc))
    const differs = tonal.length !== stored.length || stored.some((p, i) => p !== tonal[i])
    if (differs) flagged.push(key)
    assert.equal(CHORD_CATALOGUE[key].spellingDiffers, differs, key)
  }
  assert.equal(flagged.length, 150)
})
