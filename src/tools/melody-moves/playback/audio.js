// Melody Moves sound, on Tone's audio context (AP 42: one clock).
//
// Melody: the shared Keys synth (src/audio/synth.js). Click: the shared
// click voice (src/shared/audio/clickVoices.js). Both are booked on Tone's
// context by the shared lookahead scheduler, through playback/engine.js.
// Audio is unlocked, and recovered after Safari interrupts it, by
// startAudioContext (which uses wakeAudio.js) inside the first gesture that
// should make sound (D1-R42).
//
// Each playback session gets its own synth and click bus. Stop releases
// every note and mutes both at once, which also silences anything already
// booked inside the scheduling window (D1-R41). Previews use a separate
// synth, so a preview never changes what playback books (D1-R41).
//
// Nothing here changes how other tools sound: it only creates its own
// PolySynth (each caller gets one) and its own gain node.
import * as Tone from 'tone'
import { createKeysSynth, startAudioContext } from '../../../audio/synth.js'
import { scheduleClick } from '../../../shared/audio/clickVoices.js'
import { createPlaybackEngine } from './engine.js'

// The shared Keys chain (src/audio/synth.js) reaches the speaker later than
// it is booked: its compressor and limiter are dynamics compressors, each
// with a fixed look-ahead delay. Measured by offline render in Chromium:
// 13.4 ms at every pitch from C3 to C7 (scripts/verify-melody-playback.mjs
// fails if this changes). The click has no such delay, so melody attacks and
// releases are booked this much early, and both are heard on the grid on one
// clock (AP 42). The shared chain itself is unchanged.
export const KEYS_CHAIN_LATENCY_SECONDS = 0.0134

const VELOCITY = 0.8
const PREVIEW_SECONDS = 0.45
const MUTE_SECONDS = 0.03
const DISPOSE_AFTER_MS = 400

const hz = midi => Tone.Frequency(midi, 'midi').toFrequency()

// One session's output: what the engine calls for each booked event.
export function createSessionOutput(context = Tone.getContext()) {
  const raw = context.rawContext
  // The click is built on the native context under Tone's wrapper: the same
  // context and clock, with native gain automation. Through the wrapper, a
  // click booked just after a stop was still faintly heard (about −44 dB);
  // natively it is silent (scripts/verify-melody-playback.mjs checks this).
  const native = raw._nativeContext ?? raw
  const synth = createKeysSynth()
  const clickBus = native.createGain()
  clickBus.gain.value = 1
  clickBus.connect(native.destination)
  let stopped = false
  // Never before now: a note booked late still sounds at once.
  const early = time => Math.max(raw.currentTime, time - KEYS_CHAIN_LATENCY_SECONDS)
  return {
    attack(pitch, time) { if (!stopped) synth.triggerAttack(hz(pitch), early(time), VELOCITY) },
    release(pitch, time) { if (!stopped) synth.triggerRelease(hz(pitch), early(time)) },
    click(time, level) { if (!stopped) scheduleClick(native, time, level, clickBus) },
    stopAll(time) {
      if (stopped) return
      stopped = true
      synth.releaseAll(time)
      synth.volume.cancelScheduledValues(time)
      synth.volume.setValueAtTime(synth.volume.value, time)
      synth.volume.linearRampToValueAtTime(-80, time + MUTE_SECONDS)
      clickBus.gain.cancelScheduledValues(time)
      clickBus.gain.setValueAtTime(clickBus.gain.value, time)
      clickBus.gain.linearRampToValueAtTime(0, time + MUTE_SECONDS)
      setTimeout(() => { synth.dispose(); clickBus.disconnect() }, DISPOSE_AFTER_MS)
    },
    synth,
  }
}

// The live player for the harness (PR 4).
export function createMelodyPlayer() {
  const engine = createPlaybackEngine({
    clock: () => Tone.getContext().currentTime,
    createOutput: () => createSessionOutput(),
  })
  let previewSynth = null

  // Call inside the gesture (tap, key, Play) that should make sound.
  async function unlock() {
    await startAudioContext()
  }

  async function play(composition, options) {
    await unlock()
    engine.play(composition, options)
  }

  // A placed, selected or re-pitched note, heard at once, playing or not.
  async function preview(pitch) {
    await unlock()
    previewSynth ??= createKeysSynth()
    previewSynth.triggerAttackRelease(hz(pitch), PREVIEW_SECONDS, Tone.now(), VELOCITY)
  }

  return {
    unlock,
    play,
    preview,
    update: c => engine.update(c),
    setClick: on => engine.setClick(on),
    stop: () => engine.stop(),
    position: () => engine.position(),
    get playing() { return engine.playing },
  }
}
