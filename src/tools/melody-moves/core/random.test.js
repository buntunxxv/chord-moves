// Scripted randomised runs (AP 79): at least 200 random actions per run,
// mixed with random undo and redo, over many seeds. Throughout:
//   - every undo returns a state deep-equal to the state before that action,
//     and every redo a state deep-equal to the state after it, checked
//     against a shadow history recorded independently of the editor;
//   - the D1-R1 invariant holds, and the melody is monophonic (checked
//     pairwise, without relying on the model's ordering);
//   - the selection is a note that exists, or none.
// At the end, undoing everything returns the starting state and redoing
// everything returns the final state. The same seed gives the same result.
import test from 'node:test'
import assert from 'node:assert/strict'
import { NAV_ACTION_TYPES, assertInvariant, createEditor, cursorBar, dispatch, loopEnd, noteEnd, snapshot } from './index.js'
import { FEELS, LOOP_BAR_OPTIONS, PLAYABLE_HIGH, PLAYABLE_LOW } from './constants.js'
import { FRAME_TYPES } from './frame.js'
import { rng } from './testHelpers.js'

const ACTIONS_PER_RUN = 250
const SEEDS = 40

function randomAction(r, s) {
  const pick = xs => xs[Math.floor(r() * xs.length)]
  const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1))
  const L = loopEnd(s.composition)
  const tick = () => int(0, (L + 12) / 3) * 3 // sometimes at or past the loop end
  const pitch = () => (r() < 0.1 ? pick([PLAYABLE_LOW, PLAYABLE_HIGH]) : int(PLAYABLE_LOW, PLAYABLE_HIGH))
  const noteId = () => (s.composition.notes.length && r() < 0.3 ? pick(s.composition.notes).id : undefined)
  const dir = () => pick([-1, 1])
  const roll = r()
  if (roll < 0.12) return { type: 'undo' }
  if (roll < 0.16 || (s.future.length && roll < 0.35)) return { type: 'redo' }
  return pick([
    () => ({ type: 'place', tick: tick(), pitch: pitch() }),
    () => ({ type: 'place', tick: tick(), pitch: pitch() }),
    () => ({ type: 'placeAtCursor', pitch: pitch() }),
    () => ({ type: 'moveBy', id: noteId(), direction: dir() }),
    () => ({ type: 'moveTo', id: noteId(), start: tick() }),
    () => ({ type: 'pitchSemitone', id: noteId(), direction: dir() }),
    () => ({ type: 'pitchStep', id: noteId(), direction: dir() }),
    () => ({ type: 'setPitch', id: noteId(), pitch: pitch() }),
    () => ({ type: 'longer', id: noteId() }),
    () => ({ type: 'shorter', id: noteId() }),
    () => ({ type: 'setEnd', id: noteId(), end: int(0, L + 6) }),
    () => ({ type: 'delete', id: noteId() }),
    () => ({ type: 'setLoopBars', bars: pick(LOOP_BAR_OPTIONS) }),
    () => (r() < 0.2 ? { type: 'clear' } : { type: 'select', id: noteId() ?? 0 }),
    () => ({ type: 'setTempo', bpm: int(30, 170) + (r() < 0.2 ? 0.5 : 0) }),
    () => ({ type: 'setFeel', feel: pick(FEELS) }),
    () => ({ type: 'setHome', pitchClass: int(0, 11), frameType: r() < 0.5 ? undefined : pick(Object.keys(FRAME_TYPES)) }),
    () => ({ type: 'setFrameType', frameType: pick(Object.keys(FRAME_TYPES)) }),
    () => ({ type: 'applySuggestedCentre', pitchClass: int(0, 11), frameType: pick(Object.keys(FRAME_TYPES)) }),
    () => ({
      type: 'rhythmPass',
      pitch: pitch(),
      taps: Array.from({ length: int(1, 6) }, () => ({ start: r() * (L + 6) - 2, length: r() * 20 })),
    }),
    () => ({ type: pick(['selectNext', 'selectPrev', 'deselect']) }),
    () => ({ type: 'setCursor', tick: int(0, L / 3 - 1) * 3 }),
    () => ({ type: 'setGridStep', step: pick([3, 6, 12]) }),
  ])()
}

function checkState(s, where) {
  const c = s.composition
  assertInvariant(c)
  const ns = c.notes
  for (let i = 0; i < ns.length; i++) {
    for (let j = i + 1; j < ns.length; j++) {
      const a = ns[i]
      const b = ns[j]
      assert.ok(noteEnd(a) <= b.start || noteEnd(b) <= a.start, `${where}: notes ${a.id} and ${b.id} overlap`)
    }
  }
  assert.ok(s.selection === null || ns.some(n => n.id === s.selection), `${where}: selection ${s.selection} is not a note`)
  assert.ok(s.cursor >= 0 && s.cursor <= loopEnd(c), `${where}: cursor ${s.cursor} outside the loop`)
  const bar = cursorBar(s)
  assert.ok(bar >= 0 && bar < c.loopBars, `${where}: playback start bar ${bar} outside a ${c.loopBars}-bar loop`)
  // AP 57: once set, the intended centre is the working frame's home.
  const tc = c.tonalCentre
  assert.ok(tc.intendedCentre === null || tc.intendedCentre === tc.frame.tonic, `${where}: intended centre and frame home disagree`)
  assert.equal(tc.inferredCentre, null, `${where}: an edit wrote the inferred centre`)
}

function runSeed(seed) {
  const r = rng(seed)
  let s = createEditor()
  const initial = snapshot(s)
  const shadowPast = []
  let shadowFuture = []
  const counts = { actions: 0, steps: 0, undo: 0, redo: 0, nav: 0 }
  for (let i = 0; i < ACTIONS_PER_RUN; i++) {
    const action = randomAction(r, s)
    const where = `seed ${seed}, action ${i} (${action.type})`
    const before = snapshot(s)
    const result = dispatch(s, action)
    counts.actions++
    if (action.type === 'undo') {
      if (shadowPast.length) {
        const step = shadowPast.pop()
        assert.deepEqual(snapshot(result.state), step.before, `${where}: undo is not the state before`)
        shadowFuture.push(step)
        counts.undo++
      } else assert.equal(result.changed, false)
    } else if (action.type === 'redo') {
      if (shadowFuture.length) {
        const step = shadowFuture.pop()
        assert.deepEqual(snapshot(result.state), step.after, `${where}: redo is not the state after`)
        shadowPast.push(step)
        counts.redo++
      } else assert.equal(result.changed, false)
    } else if (result.changed) {
      shadowPast.push({ before, after: snapshot(result.state) })
      shadowFuture = []
      counts.steps++
    } else if (NAV_ACTION_TYPES.includes(action.type)) {
      // Navigation may move the selection or cursor, never the melody.
      assert.equal(result.state.composition, s.composition, `${where}: navigation changed the melody`)
      counts.nav++
    } else {
      assert.equal(result.state, s, `${where}: an edit that changed nothing altered the state`)
    }
    s = result.state
    checkState(s, where)
    assert.equal(s.past.length, shadowPast.length, `${where}: undo depth`)
    assert.equal(s.future.length, shadowFuture.length, `${where}: redo depth`)
  }
  // Whole history: back to the start, then forward to the end.
  const final = snapshot(s)
  let back = s
  while (back.past.length) {
    back = dispatch(back, { type: 'undo' }).state
    checkState(back, `seed ${seed}, unwinding`)
  }
  assert.deepEqual(snapshot(back), shadowPast.length ? shadowPast[0].before : snapshot(back))
  let fwd = back
  while (fwd.future.length) fwd = dispatch(fwd, { type: 'redo' }).state
  // Redo restores the selection and cursor recorded with each step, not any
  // navigation done after it, so compare with the last step's "after".
  if (shadowPast.length) assert.deepEqual(snapshot(fwd), (shadowFuture[0] ?? shadowPast.at(-1)).after)
  return { final, counts, initial, back }
}

test(`randomised runs: ${SEEDS} seeds × ${ACTIONS_PER_RUN} actions, undo/redo exact and invariant held`, () => {
  const totals = { actions: 0, steps: 0, undo: 0, redo: 0, nav: 0 }
  for (let seed = 1; seed <= SEEDS; seed++) {
    const { counts } = runSeed(seed)
    assert.ok(counts.actions >= 200, 'at least 200 actions per run')
    assert.ok(counts.undo > 0 && counts.redo > 0, `seed ${seed} exercised undo and redo`)
    for (const k of Object.keys(totals)) totals[k] += counts[k]
  }
  // Reported in the test name's output for the PR evidence.
  console.log(`randomised totals: ${JSON.stringify(totals)}`)
})

test('randomised runs are deterministic: the same seed gives the same final state', () => {
  for (const seed of [3, 17, 29]) assert.deepEqual(runSeed(seed).final, runSeed(seed).final)
})

test('unwinding a whole random run returns the empty starting melody', () => {
  const { back, initial } = runSeed(11)
  assert.deepEqual(back.composition.notes, initial.composition.notes)
})
