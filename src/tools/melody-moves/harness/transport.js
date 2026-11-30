// Harness transport (M1 PR 4): Play/Stop and the rhythm-first tap pass,
// with the same cancellation guarantees as the player (PR 3). Pure; the
// page passes the real player (playback/audio.js), tests a fake.
//
//   - Every Stop, and leaving the harness (dispose), bumps an epoch. A Play
//     or tap pass still waiting for audio unlock never starts after it.
//   - Only the newest Play/tap-pass request can start.
//   - Tap pass (D1-R20): count-in, then exactly one pass (onePass), so no
//     second pass is ever booked or heard. Taps during the count-in, or
//     after the pass ends, are ignored. A tap still held at the end ends
//     there.
//   - MM-01: a first-beat tap that lands just before the pass starts (people
//     often tap slightly ahead of the beat) is kept. `earlyWindow` seconds
//     before the pass start count as the pass (interaction.earlyTapWindow:
//     at most 50 ms and never more than half a grid step, so such a tap
//     always lands on beat 1). The tap keeps its true time, so the timing
//     report shows it as early.
export function createTransport({ player, onChange = () => {} }) {
  let epoch = 0
  let seq = 0
  let playing = false
  let tapRun = null // { passStart, passEnd, taps: [{down, up}], down }
  let disposed = false
  const emit = () => onChange({ playing, tapRun: tapRun && { ...tapRun, taps: [...tapRun.taps] } })

  async function start(composition, options) {
    if (disposed) return false
    const mine = ++seq
    const at = epoch
    const ok = await player.play(composition, options)
    if (!ok || at !== epoch || mine !== seq || disposed) return false
    return true
  }

  async function play(composition, options) {
    const ok = await start(composition, options)
    if (ok) { playing = true; tapRun = null; emit() }
    return ok
  }

  async function startTapPass(composition, { earlyWindow = 0 } = {}) {
    const ok = await start(composition, { fromBar: 0, countIn: true, click: true, onePass: true })
    if (!ok) return false
    playing = true
    tapRun = { passStart: player.timeOfTick(0), passEnd: player.passEndTime(), earlyWindow: Math.max(0, earlyWindow), taps: [], down: null }
    emit()
    return true
  }

  const inPass = t => tapRun && t >= tapRun.passStart - tapRun.earlyWindow && t < tapRun.passEnd

  function tapDown(t) {
    if (!inPass(t) || tapRun.down !== null) return false
    tapRun.down = t
    emit()
    return true
  }

  function tapUp(t) {
    if (!tapRun || tapRun.down === null) return false
    tapRun.taps.push({ down: tapRun.down, up: Math.min(t, tapRun.passEnd) })
    tapRun.down = null
    emit()
    return true
  }

  // Call regularly with the audible clock. When the pass has been heard to
  // its end, returns the finished run ({ passStart, passEnd, taps }) once.
  function poll(t) {
    if (!tapRun || t < tapRun.passEnd) return null
    const run = tapRun
    if (run.down !== null) run.taps.push({ down: run.down, up: run.passEnd })
    tapRun = null
    playing = false
    player.stop()
    emit()
    return { passStart: run.passStart, passEnd: run.passEnd, taps: run.taps }
  }

  // Stop ends a tap pass early and keeps the taps so far (D1-R20).
  function stop() {
    epoch++
    const run = tapRun
    tapRun = null
    playing = false
    player.stop()
    emit()
    if (!run) return null
    if (run.down !== null) run.taps.push({ down: run.down, up: run.passEnd })
    return { passStart: run.passStart, passEnd: run.passEnd, taps: run.taps.filter(x => x.down < run.passEnd) }
  }

  function dispose() {
    disposed = true
    epoch++
    tapRun = null
    playing = false
    player.stop()
  }

  return {
    play, startTapPass, tapDown, tapUp, poll, stop, dispose,
    get playing() { return playing },
    get tapRun() { return tapRun },
  }
}
