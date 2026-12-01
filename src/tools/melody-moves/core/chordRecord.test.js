// Chord record validation (M2 PR 2 correction): shape and musical
// consistency. Names agree with their pitches; the construction agrees with
// itself and its root; the bass name agrees with its pitch class; unknown
// construction stays unknown; malformed records are rejected without
// throwing, so the analysis functions only ever see records that passed.
// Legitimate differences between construction and sounding stay allowed.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addChord, checkChordRecord, chordFacts, chordLimitations, chordNoteNames, createComposition,
  parseIntervalName, pitchOfName,
} from './index.js'
import { REC, rng } from './testHelpers.js'

const clone = r => JSON.parse(JSON.stringify(r))
const problems = (name, change) => { const r = clone(REC[name]); change(r); return checkChordRecord(r).join(' | ') }

test('every reader record in the fixtures passes', () => {
  for (const [name, r] of Object.entries(REC)) assert.deepEqual(checkChordRecord(r), [], name)
})

test('legitimate differences between construction and sound are allowed', () => {
  // L1 no 3rd; L5 added tone and Drop-2 reordering; L7 bass outside the
  // chord; Split; a voicing MIDI cannot represent (kept with its limitation).
  for (const name of ['C11', 'Cadd9 Drop-2', 'Am/G', 'C/D', 'C13 Split', 'C7#9 Drop-2', 'C low Drop-2 (unrepresentable)', 'F# · B · F (notes only)']) {
    assert.deepEqual(checkChordRecord(REC[name]), [], name)
  }
})

// ---------- names against pitches ----------

test('stored names must be readable and stand for exactly their MIDI pitches', () => {
  assert.match(problems('C', r => { r.stored.midi[0] = 61 }), /stored: C4 is MIDI 60, not 61/)
  assert.match(problems('C', r => { r.stored.notes[1] = 'H4' }), /stored.notes\[1\] "H4" is not a note name/)
  assert.match(problems('C', r => { r.stored.notes[1] = 'E' }), /stored.notes\[1\] "E" is not a note name with an octave/)
  assert.match(problems('C', r => { r.stored.midi[2] = null }), /stored.midi\[2\] null is not a MIDI pitch/)
  assert.match(problems('C', r => { r.stored.pcs = [0, 4] }), /stored.pcs do not match/)
  assert.deepEqual(checkChordRecord(REC.Cdim7), [], 'Cdim7 stores A, constructed as Bbb: names agree with their own pitches')
})

test('sounding names must agree with their pitches; null only where the computed pitch is outside MIDI', () => {
  assert.match(problems('G7', r => { r.sounding.pro.midi[0] = 44 }), /sounding.pro: [A-G][#b]?\d is MIDI \d+, not 44/)
  assert.match(problems('G7', r => { r.sounding.free.notes[0] = 'Q3' }), /sounding.free.notes\[0\] "Q3" is not a note name/)
  // A null beside a name MIDI can represent is inconsistent.
  assert.match(problems('C', r => { r.sounding.pro.midi[0] = null; r.sounding.pro.representable = false; r.sounding.pro.limitation = 'x'; r.limitations.push('x') }), /sounding.pro.midi\[0\] is empty, but [A-G]\d is MIDI/)
  // A number beside a name outside MIDI is inconsistent.
  assert.match(problems('C low Drop-2 (unrepresentable)', r => { r.sounding.pro.midi[0] = 0 }), /sounding.pro: E-2 is MIDI -8, not 0/)
  // The flags must say what the pitches say.
  assert.match(problems('C low Drop-2 (unrepresentable)', r => { r.sounding.pro.representable = true }), /representable does not match/)
  assert.match(problems('C low Drop-2 (unrepresentable)', r => { r.sounding.pro.limitation = null }), /limitation does not match/)
  assert.match(problems('C low Drop-2 (unrepresentable)', r => { r.limitations = [] }), /a voicing limitation is missing from limitations/)
})

// ---------- the construction against itself ----------

test('construction spelling must give its pitch classes and start from its root', () => {
  assert.match(problems('G7', r => { r.construction.pcs = [2, 5, 7, 10] }), /spelling G B D F does not give pitch classes/)
  assert.match(problems('G7', r => { r.construction.rootPc = 2 }), /construction.root G is not pitch class 2/)
  assert.match(problems('G7', r => { r.construction.root = 'A' }), /construction.root A is not pitch class 7/)
  assert.match(problems('G7', r => { r.construction.spelling[0] = 'Fx'; r.construction.root = 'Fx' }), /B is not spelled as a 3M above Fx/)
  assert.match(problems('G7', r => { r.construction.spelling = ['B', 'G', 'D', 'F']; r.construction.intervals = ['3M', '1P', '5P', '7m'] }), /does not start from its root \(1P\)/)
  assert.match(problems('G7', r => { r.construction.spelling[1] = 'B4' }), /construction.spelling\[1\] "B4" is not a pitch-class name/)
})

test('each construction tone sits at its interval above the root, by pitch and by letter', () => {
  assert.match(problems('G7', r => { r.construction.intervals[3] = '7M' }), /F is not a 7M above G/)
  assert.match(problems('G7', r => { r.construction.spelling[3] = 'E#' }), /E# is not spelled as a 7m above G/)
  assert.match(problems('G7', r => { r.construction.intervals[1] = '3P' }), /intervals\[1\] "3P" is not an interval name/)
  assert.deepEqual(checkChordRecord(REC['B7#11']), [], 'E# is a correctly lettered #11 above B')
  assert.deepEqual(checkChordRecord(REC['C#maj7#11 (named import)']), [], 'F## as #11 above C#, from Tonal')
})

test('a builder chord\'s catalogue entry must exist and agree with its construction', () => {
  assert.match(problems('G7', r => { r.identity.catalogueKey = 'C' }), /"C" is not in the catalogue/)
  assert.match(problems('G7', r => { r.identity.catalogueKey = 'A7' }), /does not match the catalogue entry A7/)
  assert.match(problems('G7', r => { r.identity.catalogueKey = null }), /a builder chord names its catalogue entry/)
  assert.match(problems('C#maj7#11 (named import)', r => { r.identity.catalogueKey = 'C# major' }), /only a builder chord has a catalogue entry/)
})

test('the bass name must agree with its pitch class and the symbol', () => {
  assert.match(problems('Am/G', r => { r.identity.bass.pc = 8 }), /identity.bass G is not pitch class 8/)
  assert.match(problems('Am/G', r => { r.identity.bass.name = 'G3'; r.identity.symbol = 'Am/G3' }), /"G3" is not a pitch-class name/)
  assert.match(problems('Am/G', r => { r.identity.bass.name = 'Fx' }), /identity.bass Fx is not the bass in Am\/G/)
  assert.match(problems('Am/G', r => { r.identity.bass = { name: 'G' } }), /identity.bass invalid/)
})

test('unknown construction stays unknown: any filled-in field is rejected (AP 128 C)', () => {
  const name = 'F# · B · F (notes only)'
  for (const [field, value] of [['root', 'F#'], ['rootPc', 6], ['source', 'tonal'], ['tonalType', 'major'], ['spelling', ['F#']], ['pcs', [6]], ['intervals', ['1P']], ['typeId', 'maj']]) {
    assert.match(problems(name, r => { r.construction[field] = value }), new RegExp(`construction.${field} must stay unknown`), field)
  }
})

// ---------- malformed records never reach the analysis ----------

test('malformed input of any kind is rejected without throwing', () => {
  for (const bad of [null, undefined, 0, 'C', [], {}, { status: 'ok' }, { ...REC.C, stored: null }, { ...REC.C, sounding: { free: null, pro: 7 } },
    { ...REC.C, construction: { known: true } }, { ...REC.C, identity: { symbol: 'C', kind: 'builder', bass: 'E' } }]) {
    const p = checkChordRecord(bad)
    assert.ok(Array.isArray(p) && p.length > 0, JSON.stringify(bad)?.slice(0, 60))
  }
})

// Random damage to real records: the check never throws, and anything it
// accepts is safe for every analysis function and the core edits.
function damage(r, rand) {
  const paths = []
  const walk = (o, path) => {
    if (o && typeof o === 'object') for (const k of Object.keys(o)) { paths.push([...path, k]); walk(o[k], [...path, k]) }
  }
  walk(r, [])
  const path = paths[Math.floor(rand() * paths.length)]
  const parent = path.slice(0, -1).reduce((o, k) => o[k], r)
  const key = path.at(-1)
  const values = [undefined, null, 0, -1, 128, 3.5, '', 'C', 'C4', 'E-2', 'X9', [], [null], {}, true, ['C', 'E'], [60, 64], NaN]
  const roll = rand()
  if (roll < 0.25) delete parent[key]
  else if (roll < 0.9) parent[key] = values[Math.floor(rand() * values.length)]
  else if (Array.isArray(parent[key])) parent[key] = [...parent[key]].reverse()
  return r
}

test('fuzz: 3,000 damaged records; the check never throws, and every accepted one is safe to analyse', () => {
  const r = rng(147)
  const names = Object.keys(REC)
  let accepted = 0
  for (let i = 0; i < 3000; i++) {
    const rec = damage(clone(REC[names[i % names.length]]), r)
    let p
    assert.doesNotThrow(() => { p = checkChordRecord(rec) }, `case ${i}`)
    if (p.length === 0) {
      accepted++
      assert.doesNotThrow(() => {
        chordFacts(rec)
        chordLimitations(rec)
        for (const layer of ['stored', 'free', 'pro']) chordNoteNames(rec, layer)
        addChord(createComposition(), { start: 0, length: 48, record: rec })
      }, `accepted case ${i} must be safe: ${JSON.stringify(rec).slice(0, 120)}`)
    } else {
      assert.throws(() => addChord(createComposition(), { start: 0, length: 48, record: rec }), /Invalid chord record/, `case ${i} is refused by the edits`)
    }
  }
  assert.ok(accepted > 0, 'some damage is harmless (an extra field, a reordered list that still agrees)')
})

// ---------- computed versus played ----------

test('facts distinguish the pitches a voicing computes from the pitches that can be played', () => {
  const rec = REC['C low Drop-2 (unrepresentable)']
  const e = chordFacts(rec).pitchClasses[4]
  assert.equal(e.sounding.pro, true, 'Drop-2 computes E-2: pitch class E is in the computed voicing')
  assert.equal(e.played.pro, false, 'but E-2 cannot be played, so nothing of the Pro voicing is played as it is')
  assert.equal(e.played.free, true, 'free plays Close, which MIDI can represent')
  for (const p of chordFacts(rec).pitchClasses) assert.equal(p.played.pro, false)
  for (const p of chordFacts(REC.G7).pitchClasses) assert.deepEqual(p.played, p.sounding, 'a playable voicing plays what it computes')
})

// ---------- name and interval readers ----------

test('pitches and intervals read from names', () => {
  assert.equal(pitchOfName('C4'), 60)
  assert.equal(pitchOfName('B#3'), 60)
  assert.equal(pitchOfName('Cb4'), 59)
  assert.equal(pitchOfName('E-2'), -8)
  assert.equal(pitchOfName('C10'), 132)
  assert.equal(pitchOfName('E'), null)
  for (const [iv, semis] of [['1P', 0], ['3M', 4], ['3m', 3], ['5d', 6], ['5A', 8], ['7m', 10], ['7M', 11], ['7d', 9], ['9m', 13], ['9A', 15], ['11P', 17], ['11A', 18], ['13M', 21], ['13m', 20]]) {
    assert.equal(parseIntervalName(iv)?.semitones, semis, iv)
  }
  for (const bad of ['3P', '5M', '0P', 'P5', '', 3]) assert.equal(parseIntervalName(bad), null, String(bad))
})
