// Sounding-voicing parity read (M2 PR 4; AP 128 B).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readChordMovesProVoicing } from './voicingEntitlement.js'
import { readToolsPro } from '../../app/toolsPro.js'

const store = map => key => (key in map ? map[key] : null)

test('Pro voicing exactly when Chord Moves would play it', () => {
  assert.equal(readChordMovesProVoicing(store({ cm_tier: 'pro', cm_pro_email: 'a@b.c' })), true)
  assert.equal(readChordMovesProVoicing(store({})), false)
  assert.equal(readChordMovesProVoicing(store({ cm_tier: 'free' })), false)
  assert.equal(readChordMovesProVoicing(() => { throw new Error('blocked') }), false)
})

test('legacy Chord Moves Pro row with no email: Pro voicing, as Chord Moves plays it, though Tools Pro says no', () => {
  const legacy = store({ cm_tier: 'pro' })
  assert.equal(readChordMovesProVoicing(legacy), true)
  const toolsStore = { getItem: legacy }
  assert.equal(readToolsPro(toolsStore).isPro, false, 'the general Tools entitlement is unchanged and separate')
})

test('contract: Chord Moves still reads cm_tier this way for playback', () => {
  const app = readFileSync(new URL('../../App.jsx', import.meta.url), 'utf8')
  assert.ok(app.includes("const pro = safeStorage.getItem('cm_tier') === 'pro'"))
})
