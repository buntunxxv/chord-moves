#!/usr/bin/env node
// Generates the Melody Moves chord catalogue (M2 PR 1; AP 58, AP 59, AP 128 A).
//
//   node scripts/generate-chord-catalogue.mjs           write the file
//   node scripts/generate-chord-catalogue.mjs --check   fail if the committed file differs
//
// The catalogue is NOT a second chord database. It is derived, every time,
// from the two existing sources and nothing else:
//   - Chord Moves' CHORD_DATA (src/chordData.js): which 425 chords exist and
//     the pitches Chord Moves stores and plays for each;
//   - Tonal: the theoretical construction (intervals and spelling), AP 58.
// It is committed as plain data so the Melody Moves core can use it without
// importing Tonal or any package (AC-33). CI runs --check, so the file can
// never drift from its sources: edit the sources, then regenerate.
//
// Checks made while generating (any failure exits 1, nothing is written):
//   - exactly 25 types x 17 roots = 425 chords, each present in CHORD_DATA,
//     and CHORD_DATA holds nothing else;
//   - each chord's symbol maps back to the same CHORD_DATA key through Chord
//     Moves' own lookup (chordNameToSelection + toDataKey);
//   - Tonal parses every symbol, and Tonal's pitch classes equal the stored
//     pitch classes (only the spelling may differ: limitation L3);
//   - every type sits in exactly one of the four disclosure groups (AP 59).
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Chord, Note } from 'tonal'
import { CHORD_DATA } from '../src/chordData.js'
import { chordNameToSelection, toDataKey } from '../src/utils/chordSelectionLookup.js'
import { BASS_NOTE_PITCH_CLASSES, isSlashEligible } from '../src/utils/slashChord.js'

const here = dirname(fileURLToPath(import.meta.url))
export const OUTPUT = resolve(here, '../src/tools/melody-moves/core/chordCatalogue.generated.js')

// Chord Moves' 17 roots, in its own order (ChordSelector.jsx ROOTS).
export const ROOTS = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B']

// The 25 types: Chord Moves' (quality, extension) pairs and the symbol suffix
// its builder writes (buildChordSymbol in ChordSelector.jsx). Group is the
// AP 59 disclosure group: 1 triads; 2 diminished, augmented, suspended and
// add9; 3 sevenths (m7b5 and dim7 are seventh chords); 4 extended and altered.
export const TYPES = [
  { id: 'maj', suffix: '', quality: 'major', extension: 'none', group: 1 },
  { id: 'm', suffix: 'm', quality: 'minor', extension: 'none', group: 1 },
  { id: 'dim', suffix: 'dim', quality: 'diminished', extension: 'none', group: 2 },
  { id: 'aug', suffix: 'aug', quality: 'augmented', extension: 'none', group: 2 },
  { id: 'sus2', suffix: 'sus2', quality: 'sus2', extension: 'none', group: 2 },
  { id: 'sus4', suffix: 'sus4', quality: 'sus4', extension: 'none', group: 2 },
  { id: 'add9', suffix: 'add9', quality: 'major', extension: 'add9', group: 2 },
  { id: '7', suffix: '7', quality: 'major', extension: '7', group: 3 },
  { id: 'maj7', suffix: 'maj7', quality: 'major', extension: 'maj7', group: 3 },
  { id: 'm7', suffix: 'm7', quality: 'minor', extension: '7', group: 3 },
  { id: 'm7b5', suffix: 'm7b5', quality: 'diminished', extension: '7', group: 3 },
  { id: 'dim7', suffix: 'dim7', quality: 'diminished', extension: 'dim7', group: 3 },
  { id: '9', suffix: '9', quality: 'major', extension: '9', group: 4 },
  { id: 'maj9', suffix: 'maj9', quality: 'major', extension: 'maj9', group: 4 },
  { id: 'm9', suffix: 'm9', quality: 'minor', extension: '9', group: 4 },
  { id: '11', suffix: '11', quality: 'major', extension: '11', group: 4 },
  { id: 'm11', suffix: 'm11', quality: 'minor', extension: '11', group: 4 },
  { id: '13', suffix: '13', quality: 'major', extension: '13', group: 4 },
  { id: 'maj13', suffix: 'maj13', quality: 'major', extension: 'maj13', group: 4 },
  { id: 'm13', suffix: 'm13', quality: 'minor', extension: '13', group: 4 },
  { id: '7#9', suffix: '7#9', quality: 'major', extension: '7#9', group: 4 },
  { id: '7b9', suffix: '7b9', quality: 'major', extension: '7b9', group: 4 },
  { id: '7#5', suffix: '7#5', quality: 'major', extension: '7#5', group: 4 },
  { id: '7b5', suffix: '7b5', quality: 'major', extension: '7b5', group: 4 },
  { id: '7#11', suffix: '7#11', quality: 'major', extension: '7#11', group: 4 },
]

// AP 59 wording. Disclosure only, never a restriction or a level.
export const GROUPS = [
  { id: 1, name: 'Major and minor triads' },
  { id: 2, name: 'Diminished, augmented, suspended and add9' },
  { id: 3, name: 'Seventh chords' },
  { id: 4, name: 'Extended and altered chords' },
]

const pcOf = note => note.replace(/-?\d+$/, '')

export function buildCatalogue() {
  const problems = []
  const types = TYPES.map(t => {
    const probe = Chord.get(`C${t.suffix}`)
    if (probe.empty) problems.push(`Tonal cannot parse type "${t.suffix}"`)
    return {
      id: t.id,
      suffix: t.suffix,
      quality: t.quality,
      extension: t.extension,
      group: t.group,
      tonalType: probe.type,
      intervals: probe.intervals,
      slashEligible: isSlashEligible(t.quality, t.extension),
    }
  })
  const chords = {}
  const seen = new Set()
  for (const root of ROOTS) {
    for (const t of types) {
      const key = toDataKey(root, t.quality, t.extension)
      const symbol = `${root}${t.suffix}`
      if (!key || !CHORD_DATA[key]) { problems.push(`missing from CHORD_DATA: ${root} ${t.id}`); continue }
      seen.add(key)
      const sel = chordNameToSelection(symbol)
      const back = sel && toDataKey(sel.root, sel.quality, sel.extension)
      if (back !== key) problems.push(`${symbol} maps back to ${back}, not ${key}`)
      const tonal = Chord.get(symbol)
      if (tonal.empty) { problems.push(`Tonal cannot parse ${symbol}`); continue }
      const stored = CHORD_DATA[key].notes
      const storedSpelling = stored.map(pcOf)
      const storedPcs = [...new Set(stored.map(n => Note.chroma(n)))].sort((a, b) => a - b)
      const pcs = [...new Set(tonal.notes.map(n => Note.chroma(n)))].sort((a, b) => a - b)
      if (pcs.join() !== storedPcs.join()) problems.push(`${symbol}: Tonal pitch classes ${pcs} differ from stored ${storedPcs}`)
      const sortedSpell = s => [...s].sort((a, b) => Note.chroma(a) - Note.chroma(b) || (a < b ? -1 : 1)).join(' ')
      chords[key] = {
        key,
        symbol,
        root,
        rootPc: Note.chroma(root),
        typeId: t.id,
        spelling: tonal.notes,
        pcs,
        storedSpelling,
        spellingDiffers: sortedSpell(tonal.notes) !== sortedSpell(storedSpelling),
      }
    }
  }
  for (const key of Object.keys(CHORD_DATA)) if (!seen.has(key)) problems.push(`CHORD_DATA has an entry outside the 25 types: ${key}`)
  if (Object.keys(chords).length !== 425) problems.push(`expected 425 chords, got ${Object.keys(chords).length}`)
  for (const t of types) if (!GROUPS.some(g => g.id === t.group)) problems.push(`type ${t.id} has no group`)
  return { types, groups: GROUPS, roots: ROOTS, bassPitchClasses: BASS_NOTE_PITCH_CLASSES, chords, problems }
}

export function renderCatalogue(c) {
  const json = v => JSON.stringify(v)
  const lines = [
    '// GENERATED by scripts/generate-chord-catalogue.mjs. Do not edit by hand.',
    '// Sources: Chord Moves CHORD_DATA (which chords exist, stored pitches) and',
    '// Tonal (construction: intervals and spelling, AP 58). CI regenerates this',
    '// file and fails on any difference (AP 128 A). Plain data only, so the',
    '// Melody Moves core can use it without importing any package (AC-33).',
    '//',
    '// spelling: Tonal\'s construction spelling. storedSpelling: the pitch',
    '// classes Chord Moves stores, in its voicing order. spellingDiffers marks',
    '// limitation L3 (same pitches, different names).',
    '',
    `export const CHORD_GROUPS = ${json(c.groups)}`,
    '',
    `export const CHORD_ROOTS = ${json(c.roots)}`,
    '',
    `export const BASS_PITCH_CLASSES = ${json(c.bassPitchClasses)}`,
    '',
    'export const CHORD_TYPES = [',
    ...c.types.map(t => `  ${json(t)},`),
    ']',
    '',
    'export const CHORD_CATALOGUE = {',
    ...Object.values(c.chords).map(ch => `  ${json(ch.key)}: ${json(ch)},`),
    '}',
    '',
  ]
  return lines.join('\n')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const c = buildCatalogue()
  if (c.problems.length) {
    console.error(`✗ chord catalogue: ${c.problems.length} problem(s):\n  ${c.problems.join('\n  ')}`)
    process.exit(1)
  }
  const text = renderCatalogue(c)
  const differs = Object.values(c.chords).filter(ch => ch.spellingDiffers).length
  if (process.argv.includes('--check')) {
    let current = null
    try { current = readFileSync(OUTPUT, 'utf8') } catch { /* missing */ }
    if (current !== text) {
      console.error('✗ chord catalogue: the committed file differs from its sources. Run node scripts/generate-chord-catalogue.mjs and commit the result.')
      process.exit(1)
    }
    console.log(`✓ chord catalogue matches its sources: ${Object.keys(c.chords).length} chords, ${c.types.length} types, ${differs} spelled differently from Tonal (L3), pitch classes identical`)
  } else {
    writeFileSync(OUTPUT, text)
    console.log(`wrote ${OUTPUT}: ${Object.keys(c.chords).length} chords, ${differs} spelled differently from Tonal (L3)`)
  }
}
