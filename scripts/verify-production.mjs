#!/usr/bin/env node
// Post-deployment production check (M1 PR 1; AC-36, AP 68 and AP 84).
// Run by .github/workflows/verify-production.yml after every production
// deployment.
//
//  1. Waits until production serves the build of the deployed commit: the
//     entry bundle name in production's HTML must equal the one in a local
//     build of the same commit (EXPECT_ENTRY, e.g. index-SOaO3KhS.js).
//  2. Every existing tool page renders; /chordmoves keeps its own title.
//  3. Melody Moves matches the intended production state in
//     release-state.json: "off" -> /melody-moves and every path below go to /
//     and the directory has no entry; "on" -> the route loads, renders and
//     keeps its own title. A mismatch fails the run.
//
//   BASE=https://tools.kyndalearning.co.uk EXPECT_ENTRY=index-xxxx.js node scripts/verify-production.mjs
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { makeReporter, checkExistingRoutes, checkMelodyMoves } from './lib/releaseChecks.mjs'

const BASE = (process.env.BASE || 'https://tools.kyndalearning.co.uk').replace(/\/$/, '')
const EXPECT_ENTRY = process.env.EXPECT_ENTRY || ''
const WAIT_MS = Number(process.env.WAIT_MS || 15 * 60 * 1000)
const intended = JSON.parse(readFileSync(new URL('../release-state.json', import.meta.url), 'utf8')).melodyMoves.production
if (!['on', 'off'].includes(intended)) { console.error(`release-state.json: melodyMoves.production must be "on" or "off", not ${JSON.stringify(intended)}`); process.exit(1) }

const entryOf = html => (html.match(/\/assets\/(index-[\w-]+\.js)/) || [])[1] || null

if (EXPECT_ENTRY) {
  const deadline = Date.now() + WAIT_MS
  let seen = null
  for (;;) {
    try {
      const res = await fetch(`${BASE}/?verify=${Date.now()}`, { headers: { 'cache-control': 'no-cache' } })
      seen = entryOf(await res.text())
    } catch (e) { seen = `error: ${e.message}` }
    if (seen === EXPECT_ENTRY) { console.log(`✓  production serves the deployed build (${seen})`); break }
    if (Date.now() > deadline) {
      console.error(`✗  production still serves ${seen} after ${WAIT_MS / 60000} min; expected ${EXPECT_ENTRY}`)
      process.exit(1)
    }
    console.log(`…  production serves ${seen}; waiting for ${EXPECT_ENTRY}`)
    await new Promise(r => setTimeout(r, 20000))
  }
} else {
  console.log('(EXPECT_ENTRY not set: checking whatever production serves now)')
}

console.log(`Production check of ${BASE}; intended Melody Moves state: ${intended} (release-state.json)`)
const r = makeReporter()
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await checkExistingRoutes(browser, BASE, r)
  await checkMelodyMoves(browser, BASE, intended, r)
} finally {
  await browser.close()
}
if (r.failures.length) { console.error(`\n${r.failures.length} production check(s) failed`); process.exit(1) }
console.log('\nProduction matches: every tool renders and Melody Moves is ' + intended)
