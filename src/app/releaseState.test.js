import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isMelodyMovesOn } from './releaseState.js'

test('Melody Moves is on only for the exact value "on"', () => {
  assert.equal(isMelodyMovesOn('on'), true)
  for (const v of [undefined, null, '', 'off', 'ON', 'On', ' on', 'on ', 'true', '1', 'yes', true, 1]) {
    assert.equal(isMelodyMovesOn(v), false, `value ${JSON.stringify(v)} must mean off`)
  }
})

test('the recorded intended production state is "off" until M7', () => {
  const state = JSON.parse(readFileSync(new URL('../../release-state.json', import.meta.url), 'utf8'))
  assert.equal(state.melodyMoves.production, 'off')
})
