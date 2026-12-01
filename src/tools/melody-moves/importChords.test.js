// Import adapter (M2 PR 3): reads Chord Moves' data without changing it
// (AP 43), offers the current and saved progressions, and imports them with
// the pitches Chord Moves plays (AC-16), one bar each.
import test from 'node:test'
import assert from 'node:assert/strict'
import { CHORD_DATA } from '../../chordData.js'
import { computePlaybackProgression } from '../../utils/voiceLeading.js'
import { importAction, readImportOptions } from './importChords.js'
import { chordsOf } from './core/testHelpers.js'
import { checkInvariant, createComposition, createEditor, dispatch, setHome } from './core/index.js'

const entry = (chord, notes, keysPositionIndex = 0) => ({ chord, notes, guitarPositionIndex: 0, keysPositionIndex })
const built = (key, symbol, k = 0) => entry(symbol, CHORD_DATA[key].notes, k)
const CURRENT = [built('C major', 'C'), built('A minor', 'Am', 1), built('F major', 'F', 2), built('G7', 'G7', 1), entry('Am/G', ['G3', 'A3', 'C4', 'E4'])]
const SAVED = [
  { name: 'Verse', savedAt: '2026-11-28T09:00:00.000Z', chords: [built('D minor', 'Dm'), built('G7', 'G7'), built('C major', 'C')] },
  { name: 'Long', savedAt: 1764000000000, chords: Array.from({ length: 10 }, (_, i) => built(['C major', 'F major', 'G7'][i % 3], ['C', 'F', 'G7'][i % 3])) },
  { name: 'Loose', savedAt: null, chords: [entry('Badd#11', ['B3', 'D#4', 'F#4', 'F4']), entry('F# · B · F', ['F#3', 'B3', 'F4']), { chord: 'Q', notes: ['Q9'] }] },
]

function store(values) {
  const data = new Map(Object.entries(values))
  const calls = []
  return { data, calls, getItem: key => { calls.push(key); return data.has(key) ? data.get(key) : null } }
}
const chordMoves = (current = CURRENT, saved = SAVED) => store({
  chordMovesProgression: JSON.stringify(current),
  chordMovesSavedProgressions: JSON.stringify(saved),
  unrelated: 'x',
})

test('read-only: only the two Chord Moves keys are read, through a getter, and the stored strings are byte-identical afterwards (AP 43)', () => {
  const s = chordMoves()
  const before = new Map(s.data)
  const { options } = readImportOptions(s.getItem)
  const ed = dispatch(createEditor(), importAction(options[0])).state
  dispatch(ed, importAction(options.find(o => o.name === 'Long'), { start: 2 }))
  assert.deepEqual([...new Set(s.calls)].sort(), ['chordMovesProgression', 'chordMovesSavedProgressions'])
  assert.deepEqual(s.data, before)
})

test('options: the current progression and every saved one, whatever the entitlement', () => {
  const { options, problems, readerVersion } = readImportOptions(chordMoves().getItem)
  assert.equal(readerVersion, 1)
  assert.deepEqual(options.map(o => [o.id, o.kind, o.name, o.total, o.importable, o.unreadable]), [
    ['current', 'current', null, 5, 5, 0],
    ['saved:0', 'saved', 'Verse', 3, 3, 0],
    ['saved:1', 'saved', 'Long', 10, 10, 0],
    ['saved:2', 'saved', 'Loose', 3, 2, 1],
  ])
  assert.deepEqual(problems, [])
})

test('AC-16: imported chords sound with exactly the pitches Chord Moves plays, free and Pro, one bar each', () => {
  const { options } = readImportOptions(chordMoves().getItem)
  const s = dispatch(createEditor(), importAction(options[0])).state
  const c = s.composition
  assert.deepEqual(checkInvariant(c), [])
  assert.deepEqual(chordsOf(c), [['C', 0, 48], ['Am', 48, 48], ['F', 96, 48], ['G7', 144, 48], ['Am/G', 192, 48]])
  const free = computePlaybackProgression(CURRENT, false)
  const pro = computePlaybackProgression(CURRENT, true)
  c.harmony.forEach((h, i) => {
    assert.deepEqual(h.chord.sounding.free.notes, free[i].notes, `chord ${i + 1} free`)
    assert.deepEqual(h.chord.sounding.pro.notes, pro[i].notes, `chord ${i + 1} Pro`)
    assert.deepEqual(h.chord.stored.notes, CURRENT[i].notes, `chord ${i + 1} stored`)
    assert.equal(h.chord.stored.voicingChoice, CURRENT[i].keysPositionIndex, `chord ${i + 1} voicing choice`)
  })
  assert.equal(c.harmony[4].chord.identity.bass.name, 'G', 'the slash bass arrives with the chord')
  assert.deepEqual(c.importInfo.source, 'current')
})

test('a saved progression imports with its name and date; more than 8 chords use the chosen window', () => {
  const { options } = readImportOptions(chordMoves().getItem)
  const verse = dispatch(createEditor(), importAction(options[1])).state.composition
  const { keyReading, harmonyAtImport, ...info } = verse.importInfo
  assert.deepEqual(info, { source: 'saved', name: 'Verse', savedAt: '2026-11-28T09:00:00.000Z', readerVersion: 1, window: { start: 0, count: 3, total: 3 }, notImported: [] })
  assert.ok(['suggested', 'ambiguous', 'none'].includes(keyReading.status))
  assert.equal(harmonyAtImport.length, 3)
  const long = dispatch(createEditor(), importAction(options[2], { start: 1 })).state.composition
  assert.equal(long.harmony.length, 8)
  assert.equal(long.loopBars, 8)
  assert.deepEqual(long.importInfo.notImported.map(n => n.index), [0, 9])
})

test('loose and unreadable entries: accepted chords keep their places; the unreadable one is named with the reader\'s reason', () => {
  const { options } = readImportOptions(chordMoves().getItem)
  const r = dispatch(createEditor(), importAction(options[3]))
  const c = r.state.composition
  assert.deepEqual(c.harmony.map(h => [h.chord.identity.kind, h.start]), [['observed', 0], ['observed', 48]])
  assert.equal(c.importInfo.notImported.length, 1)
  assert.equal(c.importInfo.notImported[0].index, 2)
  assert.match(c.importInfo.notImported[0].reason, /not a playable note/)
})

test('an author frame survives an import; the key reading is only a suggestion (AC-23c)', () => {
  const authored = setHome(createComposition(), { tonic: 4, type: 'minor' }).composition
  const { options } = readImportOptions(chordMoves().getItem)
  const c = dispatch(createEditor({ composition: authored }), importAction(options[1])).state.composition
  assert.deepEqual(c.tonalCentre.frame, authored.tonalCentre.frame)
  assert.equal(c.tonalCentre.intendedCentre, 4)
  assert.equal(c.tonalCentre.inferredReading.source, 'import')
})

test('nothing stored, an empty progression, and unreadable data are reported, never guessed at', () => {
  assert.deepEqual(readImportOptions(store({}).getItem), { readerVersion: 1, options: [], problems: [] })
  assert.deepEqual(readImportOptions(chordMoves([], []).getItem).options, [], 'an empty current progression is not offered')
  const bad = readImportOptions(store({ chordMovesProgression: '{nope', chordMovesSavedProgressions: '{"not":"a list"}' }).getItem)
  assert.deepEqual(bad.options, [])
  assert.deepEqual(bad.problems.map(p => p.what), ['the current progression', 'the saved progressions'])
  const throwing = readImportOptions(() => { throw new Error('blocked') })
  assert.deepEqual(throwing.problems.map(p => p.reasons[0]), ['storage could not be read', 'storage could not be read'])
})
