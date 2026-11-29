// Melody Moves playback engine (M1 PR 3; D1-R38–R41, AP 42, AP 80).
//
// Joins the planner (what sounds when) to the shared lookahead scheduler
// (when to book it) and an output (playback/audio.js, which makes sound on
// Tone's audio clock). Platform-free: the clock, the timer and the output are
// passed in, so the edge-case tests run in plain Node with a fake clock and
// the real scheduler at its real window length.
//
//   play(composition, { fromBar, countIn, click })  always loops (D1-R38)
//   update(composition)   after every edit, undo or redo (D1-R39, R40)
//   setClick(on)
//   stop()                every sound released at once (D1-R41)
//   position()            the playhead, for the view
//
// Sounding notes (D1-R40): a note that is sounding when it is deleted, moved
// or re-pitched stops at once; one that is shortened stops at its new end, or
// at once if that is already past; one that is lengthened before its release
// is booked sounds to its new end. Notes booked but not yet sounding keep
// what was booked (they are inside the window: changes are heard next pass).
import { createLookaheadScheduler, LOOKAHEAD_MS, SCHEDULE_AHEAD_SECONDS } from '../../../shared/audio/lookaheadScheduler.js'
import { findNote } from '../core/composition.js'
import { createPlaybackPlanner } from './planner.js'

export const START_DELAY_SECONDS = 0.06

export function createPlaybackEngine({
  clock,
  createOutput,
  setIntervalFn,
  clearIntervalFn,
  lookaheadMs = LOOKAHEAD_MS,
  aheadSeconds = SCHEDULE_AHEAD_SECONDS,
}) {
  let planner = null
  let scheduler = null
  let output = null

  function deliver(e) {
    if (e.kind === 'on') output.attack(e.pitch, e.time)
    else if (e.kind === 'off') output.release(e.pitch, e.time)
    else if (e.kind === 'click') output.click(e.time, e.level)
  }

  function play(composition, { fromBar = 0, countIn = false, click = true } = {}) {
    stop()
    output = createOutput()
    const p = createPlaybackPlanner({ composition, fromBar, countIn, click, startTime: clock() + START_DELAY_SECONDS })
    planner = p
    scheduler = createLookaheadScheduler({
      clock,
      source: p.source,
      schedule: e => { p.commit(e); deliver(e) },
      lookaheadMs,
      aheadSeconds,
      ...(setIntervalFn ? { setIntervalFn } : {}),
      ...(clearIntervalFn ? { clearIntervalFn } : {}),
    })
    scheduler.start()
  }

  // D1-R40 for notes already sounding; everything not yet booked follows
  // the new melody through the planner.
  function reconcileVoices(now) {
    const cur = planner.cursor
    for (const v of planner.voices) {
      if (v.onTime > now) continue // booked, not yet sounding: kept as booked
      if (v.offCommitted && v.offTime <= now) continue // already released
      const n = findNote(planner.composition, v.noteId)
      if (!n || n.pitch !== v.pitch || n.start !== v.loopStart) {
        output.release(v.pitch, now)
        planner.releaseVoice(v.key, now)
        continue
      }
      const newOffAbs = v.onAbs + n.length
      const newOffTime = planner.timeOf(newOffAbs)
      if (!v.offCommitted) {
        if (newOffTime <= now) {
          output.release(v.pitch, now)
          planner.releaseVoice(v.key, now)
        } else if (newOffAbs <= cur.abs) {
          // Its new end is inside what is already booked: release it there.
          output.release(v.pitch, newOffTime)
          planner.releaseVoice(v.key, newOffTime)
        } else {
          planner.setVoiceOff(v.key, newOffAbs)
        }
      } else if (newOffTime < v.offTime) {
        const t = Math.max(now, newOffTime)
        output.release(v.pitch, t)
        planner.releaseVoice(v.key, t)
      }
    }
    planner.pruneVoices(now)
  }

  function update(composition) {
    if (!planner) return
    const now = clock()
    planner.setComposition(composition, now, now + aheadSeconds)
    reconcileVoices(now)
    scheduler.discardPending()
    scheduler.pump()
  }

  function setClick(on) {
    if (!planner) return
    planner.setClick(on)
    scheduler.discardPending()
    scheduler.pump()
  }

  function stop() {
    scheduler?.stop()
    if (output) output.stopAll(clock())
    scheduler = null
    planner = null
    output = null
  }

  function position() {
    return planner ? planner.positionAt(clock()) : null
  }

  return {
    play,
    update,
    setClick,
    stop,
    position,
    get playing() { return planner !== null },
    get planner() { return planner },
  }
}
