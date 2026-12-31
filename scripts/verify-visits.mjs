#!/usr/bin/env node
// Visit counting in the built app, as the live site: requests for the live
// and old hosts are answered from a local preview, and Supabase is stubbed,
// so nothing real is contacted or written.
// Needs a build: npm run build && npm run test:visits
import { chromium } from 'playwright'
import { DEMO_CHAIN, assertOffered, inChordPanel, pickedSuggestionAdd, seedStorage, settle, startPreview, suggestionTab, visible } from './lib/demoFlow.mjs'
import { makeReporter } from './lib/releaseChecks.mjs'

const LIVE = 'https://tools.kyndalearning.co.uk'
const V1 = '?utm_source=youtube&utm_campaign=pilot&utm_content=v1'
const YT = { source: 'youtube', campaign: 'pilot', content: 'v1' }
const { check, failures } = makeReporter()
// Events are sent without waiting, so give an expected one time to arrive.
async function same(label, read, want) {
  const matches = () => JSON.stringify(read()) === JSON.stringify(want)
  for (let i = 0; i < 50 && !matches(); i++) await new Promise(r => setTimeout(r, 100))
  check(label, matches(), `got ${JSON.stringify(read())}`)
}

const preview = await startPreview(4190)
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })

async function visitor({ automated = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const events = []
  await ctx.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.hostname === 'localhost') return route.continue()
    if (url.pathname === '/rest/v1/chord_moves_events') {
      if (route.request().method() === 'POST') events.push(route.request().postDataJSON())
      return route.fulfill({ status: 201, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } })
    }
    if (url.origin !== LIVE && url.hostname !== 'www.chordmoves.co.uk') return route.abort()
    return route.fulfill({ response: await route.fetch({ url: preview.base + url.pathname + url.search }) })
  })
  await ctx.addInitScript(seedStorage, {})
  if (!automated) await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }))
  const page = await ctx.newPage()
  const of = type => events.filter(e => e.event_type === type).map(e => e.meta)
  const open = async (url, referer) => { await page.goto(url, { referer, waitUntil: 'load' }); await page.waitForURL(`${LIVE}/**`); await settle(page, 800) }
  // Requests still in flight at close must not fail the run.
  const close = async () => { await ctx.unrouteAll({ behavior: 'ignoreErrors' }); await ctx.close() }
  return { page, of, open, events, close }
}

async function videoOneLink() {
  const v = await visitor()
  await v.open(`${LIVE}/chordmoves${V1}`)
  await same('the video 1 link counts one YouTube visit', () => v.of('page_visit'), [{ path: '/chordmoves', landing: true, ...YT }])
  await visible(v.page, 'button', 'Start building').click()
  await settle(v.page)
  await (await inChordPanel(v.page, /Add to progression/)).click()
  await settle(v.page)
  await same('one chord is not yet a progression', () => v.of('progression_built'), [])
  await (await inChordPanel(v.page, /Explore next chords/)).click()
  await settle(v.page)
  await suggestionTab(v.page, 'Fmaj7').click()
  await settle(v.page, 300)
  const why = await v.page.locator('.next-chords__explanation').innerText()
  check('C to Fmaj7 is not described as leaving the key', /Moves away from home/.test(why) && !/outside/i.test(why), why)
  for (const chord of DEMO_CHAIN) {
    await assertOffered(v.page, chord)
    await suggestionTab(v.page, chord).click()
    await settle(v.page, 300)
    await pickedSuggestionAdd(v.page).click()
    await settle(v.page)
  }
  await same('building four chords counts at 2 and at 4', () => v.of('progression_built'), [2, 4].map(chords => ({ chords, how: 'chords', first: true, ...YT })))
  await v.page.reload()
  await settle(v.page, 800)
  await same('a reload is not another visit', () => v.of('page_visit').length, 1)
  await v.close()
}

async function oldDomain() {
  const v = await visitor()
  await v.open('https://www.chordmoves.co.uk/', 'https://www.youtube.com/')
  await same('an untagged YouTube link to chordmoves.co.uk still counts as YouTube', () => v.of('page_visit'), [{ path: '/chordmoves', landing: true, source: 'youtube' }])
  await v.close()
}

async function liveDemo() {
  const v = await visitor()
  await v.open(`${LIVE}/demo`)
  await v.page.getByRole('button', { name: 'Play the demo' }).click()
  await v.page.waitForFunction(() => document.querySelector('.demo-page')?.dataset.status === 'ended', null, { timeout: 90000 })
  await same('an old address counts once, as the page it leads to', () => v.of('page_visit').map(m => m.path), ['/chordmoves/demo'])
  await same('a demo played through counts one start and one finish', () => [v.of('demo_started').length, v.of('demo_completed').length], [1, 1])
  await same('the demo building a progression is not a visitor building one', () => v.of('progression_built'), [])
  await v.close()
}

async function automated() {
  const v = await visitor({ automated: true })
  await v.open(`${LIVE}/chordmoves${V1}`)
  await v.open(`${LIVE}/upgrade`)
  await same('an automated browser records no event of any kind', () => v.events, [])
  await v.close()
}

try {
  await Promise.all([videoOneLink(), oldDomain(), liveDemo(), automated()])
} finally {
  await browser.close()
  preview.stop()
}
if (failures.length) { console.error(`\n${failures.length} visit check(s) failed`); process.exit(1) }
console.log('\nVisit counting holds')
