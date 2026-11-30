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
//   position()            the audible playhead, for the view: the audio
//                         clock minus the output latency, placed in the
//                         pass actually sounding
//   scheduledPosition()   the last booked event (up to 0.1 s ahead), kept
//                         separate from the audible playhead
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
  outputLatency = () => 0,
  setIntervalFn,
  clearIntervalFn,
  lookaheadMs = LOOKAHEAD_MS,
  aheadSeconds = SCHEDULE_AHEAD_SECONDS,
}) {
  let planner = null
  let scheduler = null
  let output = null
  let lateSkipped = 0

  // Safety net: nothing is ever sounded in the past. An onset or click due
  // before now is dropped (counted, and tests require zero); a release due
  // before now happens at once.
  function deliver(e) {
    const now = clock()
    if (e.time < now - 0.001) {
      if (e.kind === 'off') { output.release(e.pitch, now); return }
      if (e.kind === 'on' || e.kind === 'click') { lateSkipped++; return }
    }
    if (e.kind === 'on') output.attack(e.pitch, e.time)
    else if (e.kind === 'off') output.release(e.pitch, e.time)
    else if (e.kind === 'click') output.click(e.time, e.level)
  }

  // onePass: count-in (if on) and one pass, then playback ends by itself and
  // onEnd is called once everything booked has been heard.
  function play(composition, { fromBar = 0, countIn = false, click = true, onePass = false, onEnd } = {}) {
    stop()
    output = createOutput()
    const p = createPlaybackPlanner({ composition, fromBar, countIn, click, onePass, startTime: clock() + START_DELAY_SECONDS })
    planner = p
    scheduler = createLookaheadScheduler({
      clock,
      source: p.source,
      schedule: e => { p.commit(e); deliver(e); p.prune(clock()) },
      lookaheadMs,
      aheadSeconds,
      ...(setIntervalFn ? { setIntervalFn } : {}),
      ...(clearIntervalFn ? { clearIntervalFn } : {}),
      // One-pass playback: everything is booked. onEnd gets the audio-clock
      // time the pass ends at; the caller decides when that has been heard.
      onDone: () => { if (onePass) onEnd?.({ endTime: p.timeOf(p.firstPassEndAbs()) }) },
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
    planner.prune(now)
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
    return planner ? planner.positionAt(clock() - Math.max(0, outputLatency() || 0)) : null
  }

  // When absolute tick `abs` of the current playback is (or was) booked to
  // sound, on the audio clock. Tick 0 is the first bar played.
  // One-pass playback: when the pass ends, on the audio clock.
  function passEndTime() {
    return planner ? planner.timeOf(planner.firstPassEndAbs()) : null
  }

  function timeOfTick(abs) {
    return planner ? planner.timeOf(abs) : null
  }

  function scheduledPosition() {
    if (!planner) return null
    const c = planner.cursor
    return { abs: c.abs, time: planner.timeOf(c.abs) }
  }

  return {
    play,
    update,
    setClick,
    stop,
    position,
    scheduledPosition,
    timeOfTick,
    passEndTime,
    get lateSkipped() { return lateSkipped },
    get playing() { return planner !== null },
    get planner() { return planner },
  }
}
