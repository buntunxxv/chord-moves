// Browser checks shared by the local flag check (scripts/verify-release-flag.mjs)
// and the post-deployment production check (scripts/verify-production.mjs).
// M1 PR 1, AP 68 and AP 84.
import { MELODY_MOVES_PATH } from '../../src/app/releaseState.js'

// Every existing page, with text that proves the page itself rendered
// (not just the shell or a loading line).
export const EXISTING_ROUTES = [
  { path: '/', text: 'Chord Moves' },
  { path: '/chordmoves', text: 'Chord' },
  { path: '/metronome', text: 'Metronome' },
  { path: '/ear-trainer', text: 'Interval' },
  { path: '/chord-scales', text: 'Chord–Scale Explorer' },
  { path: '/rhythm-dice', text: 'Rhythm Dice' },
  { path: '/chord-dice', text: 'Chord Dice' },
  { path: '/upgrade', text: 'Pro' },
]
export const CHORD_MOVES_TITLE = 'Chord Moves — Kynda Learning'
export const MELODY_MOVES_TITLE = 'Melody Moves (in development) — Kynda Learning'

export function makeReporter() {
  const failures = []
  return {
    failures,
    check(label, pass, detail) {
      console.log(`${pass ? '✓' : '✗'}  ${label}${!pass && detail ? `\n     ${detail}` : ''}`)
      if (!pass) failures.push(label)
    },
  }
}

async function open(browser, url) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(url, { waitUntil: 'load', timeout: 45000 })
  // Wait for the lazy page to replace the loading line.
  await page.waitForFunction(() => !document.querySelector('.route-loading'), null, { timeout: 30000 }).catch(() => {})
  await page.waitForTimeout(500)
  return { page, errors }
}

export async function checkExistingRoutes(browser, base, { check }) {
  for (const r of EXISTING_ROUTES) {
    const { page, errors } = await open(browser, base + r.path)
    const path = new URL(page.url()).pathname
    const text = await page.evaluate(() => document.body.innerText)
    check(`${r.path} renders (stays on ${r.path}, shows "${r.text}", no page errors)`,
      path === r.path && text.toLowerCase().includes(r.text.toLowerCase()) && errors.length === 0,
      `landed on ${path}; ${errors.length} page errors ${errors.slice(0, 2).join(' | ')}; text starts "${text.slice(0, 80).replace(/\s+/g, ' ')}"`)
    if (r.path === '/chordmoves') {
      const title = await page.title()
      check(`/chordmoves keeps its own title`, title === CHORD_MOVES_TITLE, `title was "${title}"`)
    }
    await page.close()
  }
}

// state: 'off' or 'on'
export async function checkMelodyMoves(browser, base, state, { check }) {
  const paths = [MELODY_MOVES_PATH, `${MELODY_MOVES_PATH}/`, `${MELODY_MOVES_PATH}/anything/below?x=1`]
  for (const p of paths) {
    const { page, errors } = await open(browser, base + p)
    const url = new URL(page.url())
    if (state === 'off') {
      check(`${p} goes to / (Melody Moves off)`, url.pathname === '/' && errors.length === 0, `landed on ${url.pathname}${url.search}; ${errors.length} page errors`)
    } else {
      const heading = await page.locator('[data-testid="melody-moves-heading"]').count()
      const title = await page.title()
      check(`${p} loads Melody Moves with its own title (Melody Moves on)`,
        url.pathname.startsWith(MELODY_MOVES_PATH) && heading === 1 && title === MELODY_MOVES_TITLE && errors.length === 0,
        `landed on ${url.pathname}; heading ${heading}; title "${title}"; ${errors.length} page errors`)
    }
    await page.close()
  }
  const { page } = await open(browser, base + '/')
  const listed = await page.evaluate(path => ({
    link: !!document.querySelector(`a[href="${path}"]`),
    name: document.body.innerText.toLowerCase().includes('melody moves'),
  }), MELODY_MOVES_PATH)
  if (state === 'off') check('tools directory has no Melody Moves entry', !listed.link && !listed.name, JSON.stringify(listed))
  else check('tools directory lists Melody Moves', listed.link && listed.name, JSON.stringify(listed))
  await page.close()
}

// Today's behaviour for other paths is unchanged: an unknown path is not
// redirected, and a path that merely starts with the same letters is not
// caught by the Melody Moves rule.
export async function checkOtherPathsUnchanged(browser, base, { check }) {
  for (const p of ['/no-such-page', '/melody-movesx']) {
    const { page } = await open(browser, base + p)
    const path = new URL(page.url()).pathname
    check(`${p} is not redirected (as before)`, path === p, `landed on ${path}`)
    await page.close()
  }
}
