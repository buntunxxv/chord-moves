#!/usr/bin/env node
// Local browser check of the Melody Moves build flag (M1 PR 1, AP 68).
//   npm run build && node scripts/verify-release-flag.mjs off dist
//   VITE_MELODY_MOVES=on npx vite build --outDir dist-melody-on && node scripts/verify-release-flag.mjs on dist-melody-on
// off: /melody-moves and every path below go to /, no directory entry, every
//      existing page renders, other paths behave as before.
// on (smoke test): the route loads with its own title, the directory lists it,
//      and every existing page still renders.
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import { makeReporter, checkExistingRoutes, checkMelodyMoves, checkOtherPathsUnchanged } from './lib/releaseChecks.mjs'

const state = process.argv[2]
const outDir = process.argv[3] || (state === 'on' ? 'dist-melody-on' : 'dist')
if (!['on', 'off'].includes(state)) { console.error('usage: verify-release-flag.mjs on|off [outDir]'); process.exit(2) }
const PORT = state === 'on' ? 4183 : 4182
const BASE = `http://localhost:${PORT}`

const server = spawn('npx', ['vite', 'preview', '--outDir', outDir, '--port', String(PORT), '--strictPort'], { stdio: 'pipe', detached: true })
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('preview server did not start')), 30000)
  server.stdout.on('data', d => { if (String(d).replace(/\x1b\[[0-9;]*m/g, '').includes(`:${PORT}`)) { clearTimeout(timer); resolve() } })
})
const stop = () => { try { process.kill(-server.pid) } catch {} }

const r = makeReporter()
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  console.log(`Melody Moves flag check: ${state} build from ${outDir}`)
  await checkMelodyMoves(browser, BASE, state, r)
  await checkExistingRoutes(browser, BASE, r)
  if (state === 'off') await checkOtherPathsUnchanged(browser, BASE, r)
} finally {
  await browser.close()
  stop()
}
if (r.failures.length) { console.error(`\n${r.failures.length} check(s) failed`); process.exit(1) }
console.log('\nAll checks passed')
process.exit(0)
