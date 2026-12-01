// The Melody Moves player (M1 PR 3): playback engine plus note previews,
// with one Stop for both. Platform-free; playback/audio.js supplies the
// real engine, preview voice, unlock and clock.
//
// D1-R41: a placed, selected or re-pitched note is previewed at once,
// playing or stopped, on its own voice, so a preview never changes what
// playback books. Stop releases everything at once: playback (no new attacks
// or clicks after it) and every preview still sounding or booked.
//
// Unlocking audio is asynchronous (D1-R42), so a request can still be
// waiting for it when something newer happens. Two counters decide whether
// a request may still act once its unlock completes:
//   epoch    bumped by every Stop. A Play or preview requested before a
//            Stop never sounds after it.
//   playSeq  bumped by every Play. Only the newest Play can start, so an
//            older pending Play never overrides a newer one.
// Previews do not cancel each other (several can sound). Requests made
// after a Stop work normally. play() and preview() resolve to true if they
// produced sound, false if they were superseded or audio did not start.
//
// unlock() may resolve to the context's state (playback/gestureAudio.js). A
// state other than "running" means audio did not start: nothing is booked on
// a stopped clock, and the next gesture tries again (MM-03).
const notStarted = r => typeof r === 'string' && r !== 'running'

export function createPlayer({ engine, preview, unlock, now }) {
  let epoch = 0
  let playSeq = 0

  async function play(composition, options) {
    const mine = ++playSeq
    const at = epoch
    const r = await unlock()
    if (at !== epoch || mine !== playSeq || notStarted(r)) return false
    engine.play(composition, options)
    return true
  }

  async function previewNote(pitch) {
    const at = epoch
    const r = await unlock()
    if (at !== epoch || notStarted(r)) return false
    preview.play(pitch, now())
    return true
  }

  // A chord's sounding pitches, previewed together (M2 PR 4), with the same
  // Stop and unlock rules as a note preview.
  async function previewChord(pitches) {
    const at = epoch
    const r = await unlock()
    if (at !== epoch || notStarted(r) || !preview.playChord || !pitches?.length) return false
    preview.playChord(pitches, now())
    return true
  }

  function stop() {
    epoch++
    const t = now()
    engine.stop()
    preview.stopAll(t)
  }

  return {
    unlock,
    play,
    preview: previewNote,
    previewChord,
    stop,
    update: c => engine.update(c),
    setClick: on => engine.setClick(on),
    setChords: on => engine.setChords(on),
    position: () => engine.position(),
    scheduledPosition: () => engine.scheduledPosition(),
    get playing() { return engine.playing },
  }
}
