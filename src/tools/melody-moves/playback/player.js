// The Melody Moves player (M1 PR 3): playback engine plus note previews,
// with one Stop for both. Platform-free; playback/audio.js supplies the
// real engine, preview voice, unlock and clock.
//
// D1-R41: a placed, selected or re-pitched note is previewed at once,
// playing or stopped, on its own voice, so a preview never changes what
// playback books. Stop releases everything at once: playback (no new attacks
// or clicks after it) and every preview still sounding or booked.
export function createPlayer({ engine, preview, unlock, now }) {
  async function play(composition, options) {
    await unlock()
    engine.play(composition, options)
  }

  async function previewNote(pitch) {
    await unlock()
    preview.play(pitch, now())
  }

  function stop() {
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
