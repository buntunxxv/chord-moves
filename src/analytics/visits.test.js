import test from 'node:test'
import assert from 'node:assert/strict'
import { createVisitTracker, isCounted, keepSource, readSource } from './visits.js'

const V1 = '?utm_source=youtube&utm_campaign=pilot&utm_content=v1'

function tracker(options = {}) {
  const events = []
  const t = createVisitTracker({ log: (type, meta) => events.push([type, meta]), enabled: () => true, source: { source: 'direct' }, ...options })
  return { t, events }
}

test('a tagged link names the source, campaign and video, with no referrer needed', () => {
  assert.deepEqual(readSource(V1, ''), { source: 'youtube', campaign: 'pilot', content: 'v1' })
  assert.deepEqual(readSource('?utm_source=YouTube', 'https://www.google.com/'), { source: 'youtube' })
})

test('untagged links fall back to the referring site', () => {
  for (const r of ['https://www.youtube.com/', 'https://m.youtube.com/watch', 'https://youtu.be/x', 'android-app://com.google.android.youtube/']) {
    assert.equal(readSource('', r).source, 'youtube', r)
  }
  assert.equal(readSource('', 'https://www.google.com/').source, 'google.com')
  assert.equal(readSource('', 'https://notyoutube.com/').source, 'notyoutube.com')
  for (const r of ['', 'junk', 'https://tools.kyndalearning.co.uk/', 'https://www.chordmoves.co.uk/']) {
    assert.equal(readSource('', r).source, 'direct', r)
  }
})

test('tags are kept short and plain', () => {
  const s = readSource(`?utm_source=${encodeURIComponent('<b>A b</b>')}&utm_campaign=${'x'.repeat(500)}`, '')
  assert.match(s.source, /^[a-z0-9._-]+$/)
  assert.equal(s.campaign.length, 60)
})

test('keepSource adds a tag only when there is none and the referrer is outside', () => {
  assert.equal(keepSource('', 'https://www.youtube.com/'), '?utm_source=youtube')
  assert.equal(keepSource('?unlock=1', 'https://www.youtube.com/'), '?unlock=1&utm_source=youtube')
  assert.equal(keepSource(V1, 'https://www.google.com/'), V1)
  assert.equal(keepSource('', undefined), '')
})

test('only the live site, and never an automated browser, is counted', () => {
  const win = (hostname, webdriver = false) => ({ location: { hostname }, navigator: { webdriver } })
  assert.equal(isCounted(win('tools.kyndalearning.co.uk')), true)
  assert.equal(isCounted(win('tools.kyndalearning.co.uk', true)), false)
  assert.equal(isCounted(win('localhost')), false)
  assert.equal(isCounted(win('chord-moves-git-x.vercel.app')), false)
})

test('each page counts once per load, and redirected paths not at all', () => {
  const { t, events } = tracker()
  for (const p of ['/tools', '/', '/chordmoves', '/', '/chordmoves/']) t.page(p)
  assert.deepEqual(events, [
    ['page_visit', { path: '/', landing: true, source: 'direct' }],
    ['page_visit', { path: '/chordmoves', landing: false, source: 'direct' }],
  ])
})

test('a reload is not another visit, but a new page after it is', () => {
  const { t, events } = tracker({ reloaded: true })
  t.page('/chordmoves')
  t.page('/upgrade')
  assert.deepEqual(events.map(([, m]) => [m.path, m.landing]), [['/upgrade', false]])
})

test('a progression counts at 2 and 4 chords, once each until a new one starts', () => {
  const { t, events } = tracker()
  const steps = [[0, 1], [1, 2], [2, 3], [3, 4], [3, 4], [1, 2], [4, 5], [0, 1], [1, 2]]
  for (const [a, b] of steps) t.progression(a, b, 'chords')
  assert.deepEqual(events.map(([, m]) => [m.chords, m.first]), [[2, true], [4, true], [2, false]])
})

test('a template reaches both counts at once; one restored from last time counts nothing', () => {
  const { t, events } = tracker()
  t.progression(4, 5, 'chords')
  assert.equal(events.length, 0)
  t.progression(0, 4, 'template')
  assert.deepEqual(events.map(([, m]) => [m.chords, m.how]), [[2, 'template'], [4, 'template']])
})

test('nothing is logged when counting is off', () => {
  const { t, events } = tracker({ enabled: () => false })
  t.page('/chordmoves')
  t.progression(0, 4, 'template')
  assert.equal(events.length, 0)
})
