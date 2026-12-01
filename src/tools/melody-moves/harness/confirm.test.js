// Confirmations stay accurate if the melody changes before the author
// confirms, and nothing unconfirmed is applied (PR 4 correction).
import test from 'node:test'
import assert from 'node:assert/strict'
import { describeConfirmation, resolveConfirmation } from './confirm.js'
import { createComposition, deleteNote, placeNote } from '../core/index.js'

const comp = (notes, loopBars = 2) => createComposition({ notes: notes.map(([pitch, start, length], i) => ({ id: i + 1, pitch, start, length })), nextId: notes.length + 1, loopBars })

test('loop shortening is asked about only when it would remove or trim notes, and names them', () => {
  assert.equal(describeConfirmation('loop', { bars: 1 }, comp([[60, 0, 6]])), null, 'empty bars: no question')
  assert.equal(describeConfirmation('loop', { bars: 4 }, comp([[60, 60, 6]])), null, 'lengthening: no question')
  const d = describeConfirmation('loop', { bars: 1 }, comp([[60, 0, 6], [62, 42, 12], [64, 60, 6]]))
  assert.equal(d.message, 'Shortening to 1 bar will remove 1 note (E4) and trim D4.')
  assert.equal(d.okLabel, 'Shorten')
})

test('the message follows the melody as it is now', () => {
  const c1 = comp([[60, 0, 6], [64, 60, 6]])
  assert.match(describeConfirmation('loop', { bars: 1 }, c1).message, /remove 1 note \(E4\)/)
  const c2 = placeNote(c1, { tick: 72, pitch: 67, length: 6 }).composition
  assert.match(describeConfirmation('loop', { bars: 1 }, c2).message, /remove 2 notes \(E4, G4\)/)
})

test('OK applies only if the melody is the one the author was asked about', () => {
  const c1 = comp([[60, 0, 6], [64, 60, 6]])
  const pending = { kind: 'loop', params: { bars: 1 }, composition: c1 }
  assert.deepEqual(resolveConfirmation(pending, c1), { apply: true })
  const c2 = placeNote(c1, { tick: 72, pitch: 67, length: 6 }).composition
  const r = resolveConfirmation(pending, c2)
  assert.equal(r.apply, false, 'changed: not applied')
  assert.match(r.ask.message, /remove 2 notes/, 'asked again with the new names')
  const c3 = deleteNote(c1, 2).composition
  assert.deepEqual(resolveConfirmation(pending, c3), { apply: false, ask: null }, 'changed so nothing needs asking: still not applied')
})

test('clear and tap passes', () => {
  assert.equal(describeConfirmation('clear', {}, comp([])), null)
  assert.equal(describeConfirmation('clear', {}, comp([[60, 0, 6], [62, 6, 6]])).message, 'Clear the melody? 2 notes will go.')
  const c = comp([[62, 0, 24]], 1)
  const params = { taps: [{ start: 12, length: 6 }], step: 6, pitch: 60 }
  const d = describeConfirmation('rhythmPass', params, c)
  assert.equal(d.message, 'Applying these taps will shorten D4.')
  assert.deepEqual([d.okLabel, d.cancelLabel], ['Apply', 'Discard'])
  assert.equal(describeConfirmation('rhythmPass', params, comp([], 1)), null)
})

const BANNED = /\b(correct|incorrect|wrong|best|should|avoid|mistake|error|better)\b/i
test('AP 32 wording', () => {
  for (const d of [
    describeConfirmation('loop', { bars: 1 }, comp([[60, 0, 6], [62, 42, 12], [64, 60, 6]])),
    describeConfirmation('clear', {}, comp([[60, 0, 6]])),
    describeConfirmation('rhythmPass', { taps: [{ start: 0, length: 6 }], step: 6, pitch: 60 }, comp([[62, 0, 6]], 1)),
  ]) assert.doesNotMatch(d.message, BANNED)
})

test('loop shortening names the chords it would remove or trim too (M2 PR 2, D1-R9)', async () => {
  const { harmony } = await import('../core/testHelpers.js')
  const c = createComposition({ loopBars: 2, ...harmony([['C', 0, 36], ['F', 36, 48], ['G7', 84, 12]]) })
  const d = describeConfirmation('loop', { bars: 1 }, c)
  assert.equal(d.message, 'Shortening to 1 bar will remove 1 chord (G7) and trim F.')
  const onlyChords = createComposition({ loopBars: 2, ...harmony([['C', 0, 96]]) })
  assert.equal(describeConfirmation('loop', { bars: 1 }, onlyChords).message, 'Shortening to 1 bar will trim C.', 'chords alone still need asking')
})

test('an import that would replace chords is asked about, naming how many go (M2 PR 3)', async () => {
  const { harmony, REC } = await import('../core/testHelpers.js')
  const params = { entries: [{ record: REC.C }, { record: REC.F }] }
  assert.equal(describeConfirmation('import', params, createComposition()), null, 'no harmony yet: no question')
  const c = createComposition({ ...harmony([['Am', 0, 48], ['G7', 48, 48]]) })
  const d = describeConfirmation('import', params, c)
  assert.equal(d.message, 'Importing replaces the 2 chords already here (Am, G7). Your melody stays as it is.')
  assert.equal(d.okLabel, 'Import')
  assert.deepEqual(resolveConfirmation({ kind: 'import', params, composition: c }, c), { apply: true })
})
