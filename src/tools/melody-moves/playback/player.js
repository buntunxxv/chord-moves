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
// produced sound, false if they were superseded.
export function createPlayer({ engine, preview, unlock, now }) {
  let epoch = 0
  let playSeq = 0

  async function play(composition, options) {
    const mine = ++playSeq
    const at = epoch
    await unlock()
    if (at !== epoch || mine !== playSeq) return false
    engine.play(composition, options)
    return true
  }

  async function previewNote(pitch) {
    const at = epoch
    await unlock()
    if (at !== epoch) return false
    preview.play(pitch, now())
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
    stop,
    update: c => engine.update(c),
    setClick: on => engine.setClick(on),
    position: () => engine.position(),
    scheduledPosition: () => engine.scheduledPosition(),
    get playing() { return engine.playing },
  }
}
