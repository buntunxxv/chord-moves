// MM-03: audio restarts inside the gesture after an interruption, and a
// context promise that never settles can never wedge later Plays.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createGestureAudio } from './gestureAudio.js'

// A fake AudioContext with older WebKit's rule: resume() only takes effect
// when it is called while a gesture is being handled (synchronously).
// Operations apply in the order they were called, a moment later.
function fakeContext({ state = 'running', resumeHangs = false } = {}) {
  const ctx = {
    state,
    currentTime: 0,
    inGesture: false,
    calls: [],
    queue: [],
    resume() {
      const allowed = ctx.inGesture
      ctx.calls.push(['resume', allowed])
      if (resumeHangs) return new Promise(() => {})
      return new Promise(res => ctx.queue.push(() => { if (allowed) ctx.state = 'running'; res() }))
    },
    suspend() {
      ctx.calls.push(['suspend'])
      return new Promise(res => ctx.queue.push(() => { ctx.state = 'suspended'; res() }))
    },
    flush() { while (ctx.queue.length) ctx.queue.shift()() },
  }
  return ctx
}

// Wall clock and waits under the test's control: every wait advances the
// wall clock and applies the context's queued operations.
function harness(ctx, opts = {}) {
  let wall = 100
  const ga = createGestureAudio({
    context: () => ctx,
    wallNow: () => wall,
    wait: async ms => { wall += ms / 1000; ctx.flush() },
    timeoutMs: 300,
    ...opts,
  })
  const gesture = fn => { ctx.inGesture = true; try { return fn() } finally { ctx.inGesture = false } }
  return { ga, gesture, advance: s => { wall += s } }
}

test('the wake-up runs inside the gesture: every context call happens before unlock returns', () => {
  const ctx = fakeContext({ state: 'suspended' })
  const { ga, gesture } = harness(ctx)
  gesture(() => ga.unlock())
  assert.deepEqual(ctx.calls, [['resume', true]])
})

test('after an interruption a "running" context is cycled, suspend and resume both inside the gesture', async () => {
  const ctx = fakeContext({ state: 'running' })
  const { ga, gesture } = harness(ctx)
  ga.markInterrupted('page hidden')
  const p = gesture(() => ga.unlock())
  assert.deepEqual(ctx.calls, [['suspend'], ['resume', true]], 'nothing waits between them')
  assert.equal(await p, 'running')
  assert.equal(ctx.state, 'running')
  assert.equal(ga.interrupted, false)
})

test('the earlier behaviour this replaces (resume after an awaited suspend) leaves older WebKit suspended', async () => {
  // The shared helper's sequence, for contrast: suspend in the gesture,
  // await, then resume outside it.
  const ctx = fakeContext({ state: 'running' })
  ctx.inGesture = true
  const s = ctx.suspend()
  ctx.inGesture = false
  ctx.flush(); await s
  const r = ctx.resume(); ctx.flush(); await r
  assert.equal(ctx.state, 'suspended')
})

test('Safari "interrupted": resumed inside the gesture', async () => {
  const ctx = fakeContext({ state: 'interrupted' })
  const { ga, gesture } = harness(ctx)
  const p = gesture(() => ga.unlock())
  assert.deepEqual(ctx.calls, [['resume', true]])
  assert.equal(await p, 'running')
})

test('a clock that stood still while time passed (screen locked, no events) is cycled', async () => {
  const ctx = fakeContext({ state: 'running' })
  const { ga, gesture, advance } = harness(ctx)
  await gesture(() => ga.unlock()) // observes the clock
  ctx.calls.length = 0
  advance(30) // 30 s locked: the audio clock did not move
  assert.equal(ga.stalled(), true)
  const p = gesture(() => ga.unlock())
  assert.deepEqual(ctx.calls, [['suspend'], ['resume', true]])
  assert.equal(await p, 'running')
})

test('a clock that kept time is not cycled (no needless restarts)', async () => {
  const ctx = fakeContext({ state: 'running' })
  const { ga, gesture, advance } = harness(ctx)
  await gesture(() => ga.unlock())
  ctx.calls.length = 0
  advance(30); ctx.currentTime += 30
  assert.equal(ga.stalled(), false)
  gesture(() => ga.unlock())
  assert.deepEqual(ctx.calls, [['resume', true]])
})

test('a resume() that never settles cannot wedge later Plays: unlock ends after the timeout, the next gesture tries again', async () => {
  const ctx = fakeContext({ state: 'suspended', resumeHangs: true })
  const { ga, gesture } = harness(ctx)
  assert.equal(await gesture(() => ga.unlock()), 'suspended', 'reports that audio did not start')
  assert.equal(await gesture(() => ga.unlock()), 'suspended')
  assert.equal(ctx.calls.filter(c => c[0] === 'resume').length, 2, 'each gesture calls resume() afresh')
})

test('a resume() outside a gesture does not count as started', async () => {
  const ctx = fakeContext({ state: 'suspended' })
  const { ga } = harness(ctx)
  assert.equal(await ga.unlock(), 'suspended')
})

test('a throwing or rejecting context never throws out of unlock', async () => {
  const ctx = fakeContext({ state: 'suspended' })
  ctx.resume = () => { throw new Error('refused') }
  const { ga, gesture } = harness(ctx)
  assert.equal(await gesture(() => ga.unlock()), 'suspended')
  ctx.resume = () => Promise.reject(new Error('refused'))
  assert.equal(await gesture(() => ga.unlock()), 'suspended')
})

test('a closed context is left alone', async () => {
  const ctx = fakeContext({ state: 'closed' })
  const { ga, gesture } = harness(ctx)
  assert.equal(await gesture(() => ga.unlock()), 'closed')
  assert.deepEqual(ctx.calls, [])
})

test('prepare (the iOS audio session) runs inside the gesture, before the context calls', () => {
  const ctx = fakeContext({ state: 'suspended' })
  const order = []
  const { ga, gesture } = harness(ctx, { prepare: () => order.push('prepare') })
  const resume = ctx.resume
  ctx.resume = () => { order.push('resume'); return resume() }
  gesture(() => ga.unlock())
  assert.deepEqual(order, ['prepare', 'resume'])
})

test('every step is logged for device retests', async () => {
  const ctx = fakeContext({ state: 'running' })
  const { ga, gesture } = harness(ctx)
  ga.markInterrupted('page hidden')
  await gesture(() => ga.unlock())
  const kinds = ga.log().map(e => e.kind)
  assert.deepEqual(kinds, ['marked', 'unlock', 'unlocked'])
  assert.equal(ga.log()[1].cycle, true)
  assert.equal(ga.log()[2].result, 'running')
})
