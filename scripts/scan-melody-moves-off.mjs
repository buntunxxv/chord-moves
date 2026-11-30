#!/usr/bin/env node
// Proves an off build contains no Melody Moves code (AP 68, M1 PR 1).
//
//   node scripts/scan-melody-moves-off.mjs dist                 off build: must be clean
//   node scripts/scan-melody-moves-off.mjs dist-melody-on --expect-present
//                                                               on build: the scan must find it,
//                                                               which shows the scan can fail
//
// Clean means: no emitted file whose name mentions Melody Moves; none of the
// markers below in any file; and the path "/melody-moves" at most once, in
// the entry chunk, where the off build's redirect to "/" uses it. The word
// "melody" alone is allowed (the Chord–Scale Explorer's copy uses it).
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const dir = process.argv[2] || 'dist'
const expectPresent = process.argv.includes('--expect-present')
const MARKERS = [/Melody Moves/, /MelodyMoves/, /melody-moves-heading/, /MELODY_MOVES_TITLE/]
const PATH = '/melody-moves'

function walk(d) {
  return readdirSync(d).flatMap(name => {
    const p = join(d, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

const findings = []
let pathUses = []
for (const file of walk(dir)) {
  const rel = relative(dir, file)
  if (/melody/i.test(rel)) findings.push(`file name: ${rel}`)
  if (!/\.(js|html|css|json|webmanifest|txt|map)$/.test(file)) continue
  const text = readFileSync(file, 'utf8')
  for (const m of MARKERS) if (m.test(text)) findings.push(`${m.source} in ${rel}`)
  const count = text.split(PATH).length - 1
  if (count) pathUses.push({ rel, count })
}
const total = pathUses.reduce((a, u) => a + u.count, 0)
const inEntryOnly = pathUses.every(u => /^assets\/index-[\w-]+\.js$/.test(u.rel))
if (total > 1 || !inEntryOnly) findings.push(`"${PATH}" used ${total}x in ${pathUses.map(u => u.rel).join(', ')} (allowed: once, in the entry chunk's redirect)`)

if (expectPresent) {
  if (findings.length === 0) {
    console.error(`✗ ${dir}: expected Melody Moves code (on build) but the scan found none -- the scan is not working`)
    process.exit(1)
  }
  console.log(`✓ ${dir}: on build, scan finds Melody Moves as expected (${findings.length} findings), so the scan can fail`)
  process.exit(0)
}
if (findings.length) {
  console.error(`✗ ${dir}: Melody Moves code found in an off build:\n  ` + findings.join('\n  '))
  process.exit(1)
}
console.log(`✓ ${dir}: no Melody Moves code; "${PATH}" appears ${total}x, in the entry chunk's redirect only`)
