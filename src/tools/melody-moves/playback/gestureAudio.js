// Melody Moves: starting and restarting audio inside a user gesture (M1 PR 4,
// MM-03). Platform-free: playback/audio.js passes the real context, tests a
// fake.
//
// Why not the shared helper alone (src/shared/audio/wakeAudio.js)? After an
// interruption it restarts a context that claims to be "running" by awaiting
// suspend() and only then calling resume(). That resume() runs after an
// await, outside the gesture's own call stack. Older WebKit (Safari 15 on the
// founder's iPad) only lets a gesture start audio from inside that call
// stack, so after the screen locks the context can stay suspended, or its
// resume() can stay pending, and Play stays silent until a reload. The
// shared helper is left unchanged for the other tools.
//
// Here every unlock is synchronous up to the context calls:
//   - if the context may have been interrupted (the page was hidden, the
//     context reported an interruption, or its clock stood still while
//     wall-clock time passed, as it does while the screen is locked), it is
//     cycled: suspend() and resume() called back to back, both inside the
//     gesture;
//   - otherwise resume() is called inside the gesture;
//   - the caller then waits until the context is running, for at most
//     `timeoutMs`, so a promise that never settles can never wedge later
//     Plays. Each gesture tries afresh.
// Every step goes into a short log, shown in the harness, so a device retest
// can show what the context did.

const LOG_SIZE = 40

export function createGestureAudio({
  context, // () => the AudioContext (public interface only)
  prepare = () => {}, // synchronous set-up inside the gesture (iOS audio session)
  wallNow = () => Date.now() / 1000,
  wait = ms => new Promise(r => setTimeout(r, ms)),
  timeoutMs = 1500,
  pollMs = 25,
  stallSeconds = 1, // wall time that must pass before a stopped clock counts
  onLog = () => {},
}) {
  let interrupted = false
  let last = null // { ctx, wall } at the last check
  const log = []

  function note(kind, detail = {}) {
    const ctx = safe(() => context())
    const entry = { kind, at: Number(wallNow().toFixed(3)), state: ctx?.state ?? 'none', clock: ctx ? Number(safe(() => ctx.currentTime, 0).toFixed(3)) : null, ...detail }
    log.push(entry)
    if (log.length > LOG_SIZE) log.shift()
    onLog(entry)
    return entry
  }

  function observe() {
    const ctx = safe(() => context())
    if (ctx) last = { ctx: ctx.currentTime, wall: wallNow() }
  }

  // The audio clock stood still while time passed (the screen was locked,
  // or the context is frozen while claiming to run).
  function stalled() {
    const ctx = safe(() => context())
    if (!ctx || !last || ctx.state !== 'running') return false
    const wall = wallNow() - last.wall
    if (wall < stallSeconds) return false
    return ctx.currentTime - last.ctx < wall * 0.5
  }

  function markInterrupted(reason = 'interrupted') {
    interrupted = true
    note('marked', { reason })
  }

  // Call synchronously from the gesture handler. Resolves to the context's
  // state once it is running, or when timeoutMs has passed.
  function unlock() {
    safe(prepare)
    const ctx = safe(() => context())
    if (!ctx || ctx.state === 'closed') { note('unlock', { result: 'no context' }); return Promise.resolve(ctx?.state ?? 'none') }
    const isStalled = stalled()
    const cycle = (interrupted || isStalled) && ctx.state === 'running'
    const before = ctx.state
    if (cycle) quiet(() => ctx.suspend())
    quiet(() => ctx.resume())
    interrupted = false
    note('unlock', { before, cycle, stalled: isStalled })
    return untilRunning(ctx).then(state => {
      observe()
      note('unlocked', { result: state })
      return state
    })
  }

  async function untilRunning(ctx) {
    const start = wallNow()
    // One poll first: a resume() made just now may need a moment to apply.
    for (;;) {
      await wait(pollMs)
      if (ctx.state === 'running' && !pendingSuspend(ctx)) return 'running'
      if (ctx.state === 'closed') return 'closed'
      if ((wallNow() - start) * 1000 >= timeoutMs) return ctx.state
    }
  }

  return {
    unlock,
    markInterrupted,
    observe,
    stalled,
    get interrupted() { return interrupted },
    log: () => log.map(e => ({ ...e })),
    note,
  }
}

function safe(fn, fallback = null) {
  try { return fn() } catch { return fallback }
}

// Call a context method that returns a promise, ignoring its outcome: a
// rejection must never surface, and a promise that never settles must never
// be awaited.
function quiet(fn) {
  try {
    const p = fn()
    if (p && typeof p.catch === 'function') p.catch(() => {})
  } catch {
    // a throwing context call is the same as a refused one
  }
}

// Hook for fakes that can report a suspend still being applied.
function pendingSuspend(ctx) {
  return ctx._pendingSuspend === true
}
