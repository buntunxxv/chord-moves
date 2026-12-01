// Melody Moves sound, on Tone's audio context (AP 42: one clock).
//
// Melody: the shared Keys synth (src/audio/synth.js). Click: the shared
// click voice (src/shared/audio/clickVoices.js). Both are booked on Tone's
// context by the shared lookahead scheduler, through playback/engine.js.
// Audio is unlocked, and recovered after Safari interrupts it, by
// gestureAudio.js, synchronously inside the gesture that should make sound
// (D1-R42, MM-03).
//
// Each playback session gets its own synth and click bus. Stop releases
// every note and mutes both at once, which also silences anything already
// booked inside the scheduling window (D1-R41). Previews use a separate
// voice, so a preview never changes what playback books, and Stop stops
// previews too (playback/player.js).
//
// Only public interfaces: Tone's context.rawContext (a standard
// BaseAudioContext) for the click bus and click voice. Sound already sent
// into the shared reverb decays naturally after Stop.
//
// Nothing here changes how other tools sound: it only creates its own
// PolySynth (each caller gets one) and its own gain node.
import * as Tone from 'tone'
import { createKeysSynth } from '../../../audio/synth.js'
import { scheduleClick } from '../../../shared/audio/clickVoices.js'
import { createPlaybackEngine } from './engine.js'
import { createPlayer } from './player.js'
import { createGestureAudio } from './gestureAudio.js'
import { safeStorage } from '../../../utils/safeStorage.js'
import { readChordMovesProVoicing } from '../voicingEntitlement.js'

// The shared Keys chain (src/audio/synth.js) reaches the speaker later than
// it is booked: its compressor and limiter are dynamics compressors with a
// look-ahead, and they work in the browser's 128-frame render blocks, so the
// delay also depends on where an attack falls inside a block. Measured by
// offline render in Chromium, C3 to C7: on average 13.4 ms at 48 kHz (and at
// 44.1 kHz), varying by about ±1.5 ms with the block position. The click has
// no such delay, so melody attacks and releases are booked 13.4 ms early and
// both are heard on the grid on one clock (AP 42): mean residual about
// 0.0–0.3 ms, worst about 1.5 ms. The shared chain itself is unchanged.
// scripts/verify-melody-playback.mjs checks mean and worst at 44.1 and 48 kHz.
//
// Provisional (founder decision, 29 Nov): verified in Chromium at 44.1 and
// 48 kHz only. Safari and other engines need quantitative device timing
// (PR 4) before this is treated as verified anywhere else.
export const KEYS_CHAIN_LATENCY_SECONDS = 0.0134

const VELOCITY = 0.8
// Chords sit under the melody (AP 41). Pitches are exactly Chord Moves'
// sounding pitches; only the level is Melody Moves' own.
export const CHORD_VELOCITY = 0.6
export const PREVIEW_SECONDS = 0.45
export const CHORD_PREVIEW_SECONDS = 0.9
const MUTE_SECONDS = 0.03
const DISPOSE_AFTER_MS = 400
// Chords off: a short fade, so a sounding chord does not click, and short
// enough that a chord attack booked just after it stays inaudible.
export const CHORD_MUTE_SECONDS = 0.008

function muteAndRetire(s, time, seconds) {
  s.volume.cancelScheduledValues(time)
  s.volume.setValueAtTime(s.volume.value, time)
  s.volume.linearRampToValueAtTime(-100, time + seconds)
  s.releaseAll(time + seconds)
  // Kept muted until every booked attack on it has passed, then disposed.
  setTimeout(() => s.dispose(), DISPOSE_AFTER_MS + 600)
}

const hz = midi => Tone.Frequency(midi, 'midi').toFrequency()

// One session's output: what the engine calls for each booked event.
// `latencySeconds` is overridable only so the render check can measure the
// raw chain latency.
export function createSessionOutput(context = Tone.getContext(), { latencySeconds = KEYS_CHAIN_LATENCY_SECONDS } = {}) {
  const raw = context.rawContext
  const synth = createKeysSynth()
  const clickBus = raw.createGain()
  clickBus.gain.value = 1
  clickBus.connect(raw.destination)
  // Chords (M2 PR 4): their own Keys synth on the same shared chain and the
  // same clock, made on first use, with the same chain compensation.
  let chordSynth = null
  let stopped = false
  // Never before now: a note booked late still sounds at once.
  const latency = latencySeconds
  const early = time => Math.max(raw.currentTime, time - latency)
  return {
    attack(pitch, time) { if (!stopped) synth.triggerAttack(hz(pitch), early(time), VELOCITY) },
    release(pitch, time) { if (!stopped) synth.triggerRelease(hz(pitch), early(time)) },
    click(time, level) { if (!stopped) scheduleClick(raw, time, level, clickBus) },
    chordAttack(pitches, time) {
      if (stopped) return
      chordSynth ??= createKeysSynth()
      chordSynth.triggerAttack(pitches.map(hz), early(time), CHORD_VELOCITY)
    },
    chordRelease(pitches, time) { if (!stopped && chordSynth) chordSynth.triggerRelease(pitches.map(hz), early(time)) },
    // Chords switched off: mute this chord voice at once and retire it, so
    // no attack already booked on it can sound; the next chord gets a fresh
    // voice. Sound already sent into the shared reverb decays naturally.
    chordsSilence(time) {
      if (stopped || !chordSynth) return
      const s = chordSynth
      chordSynth = null
      muteAndRetire(s, time, CHORD_MUTE_SECONDS)
    },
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
      const chords = chordSynth
      if (chords) {
        chords.releaseAll(time)
        chords.volume.cancelScheduledValues(time)
        chords.volume.setValueAtTime(chords.volume.value, time)
        chords.volume.linearRampToValueAtTime(-80, time + MUTE_SECONDS)
      }
      setTimeout(() => { synth.dispose(); chords?.dispose(); clickBus.disconnect() }, DISPOSE_AFTER_MS)
    },
    synth,
    get chordSynth() { return chordSynth },
  }
}

// Note previews on their own Keys synth. stopAll releases and mutes every
// preview at once; the next preview gets a fresh synth.
export function createPreviewVoice(context = Tone.getContext()) {
  const raw = context.rawContext
  let synth = null
  const latency = KEYS_CHAIN_LATENCY_SECONDS
  const early = time => Math.max(raw.currentTime, time - latency)
  return {
    play(pitch, time) {
      synth ??= createKeysSynth()
      synth.triggerAttackRelease(hz(pitch), PREVIEW_SECONDS, early(time), VELOCITY)
    },
    // A chord preview (M2 PR 4): its sounding pitches together, on the same
    // separate preview voice, so it never changes what playback books.
    playChord(pitches, time) {
      synth ??= createKeysSynth()
      synth.triggerAttackRelease(pitches.map(hz), CHORD_PREVIEW_SECONDS, early(time), CHORD_VELOCITY)
    },
    stopAll(time) {
      if (!synth) return
      const s = synth
      synth = null
      s.releaseAll(time)
      s.volume.cancelScheduledValues(time)
      s.volume.setValueAtTime(s.volume.value, time)
      s.volume.linearRampToValueAtTime(-80, time + MUTE_SECONDS)
      setTimeout(() => s.dispose(), DISPOSE_AFTER_MS)
    },
  }
}

// Where the audio clock is ahead of what reaches the speaker. Used only for
// the audible playhead; booking always uses the audio clock itself.
function outputLatency(raw) {
  const l = raw.outputLatency || raw.baseLatency || 0
  return l > 0 && l < 0.5 ? l : 0
}

// The live player for the harness (PR 4).
export function createMelodyPlayer({ onAudioLog } = {}) {
  const clock = () => Tone.getContext().currentTime
  const engine = createPlaybackEngine({
    clock,
    createOutput: () => createSessionOutput(),
    outputLatency: () => outputLatency(Tone.getContext().rawContext),
  })
  // Started and restarted inside the gesture (tap, key, Play) that should
  // make sound (D1-R42; MM-03: see gestureAudio.js). Public interface only:
  // Tone's rawContext forwards resume() and suspend() synchronously.
  const gesture = createGestureAudio({
    context: () => Tone.getContext().rawContext,
    prepare: () => {
      // As src/audio/synth.js: follow the device volume, not the ringer
      // switch (iOS 16.4+; no-op elsewhere).
      if (typeof navigator !== 'undefined' && navigator.audioSession) navigator.audioSession.type = 'playback'
    },
    onLog: onAudioLog,
  })
  const raw = Tone.getContext().rawContext
  raw.addEventListener?.('statechange', () => {
    gesture.note('statechange')
    // "interrupted" is Safari's (screen lock, a call, another app's audio).
    if (raw.state === 'interrupted') gesture.markInterrupted('context interrupted')
  })
  const player = createPlayer({ engine, preview: createPreviewVoice(), unlock: () => gesture.unlock(), now: clock })
  return {
    ...player,
    // Chords sound as Chord Moves plays them for this user (parity only,
    // AP 128 B): read at each Play, unless the caller says.
    play: (composition, options = {}) => player.play(composition, { proVoicing: readChordMovesProVoicing(k => safeStorage.getItem(k)), ...options }),
    // The page calls this when it is hidden or shown again (screen lock,
    // app switch): the next gesture restarts the context fully.
    audioInterrupted: reason => gesture.markInterrupted(reason),
    audioLog: () => gesture.log(),
    // Harness check only: simulates an interruption (Chromium cannot lock).
    suspendAudioForCheck: () => Tone.getContext().rawContext.suspend(),
    get playing() { return engine.playing },
    // The audio-clock time now reaching the speaker: what a tap is heard
    // against (rhythm-first entry, D1-R20, R22).
    audibleNow: () => clock() - outputLatency(Tone.getContext().rawContext),
    timeOfTick: abs => engine.timeOfTick(abs),
    passEndTime: () => engine.passEndTime(),
    // For the harness check that audio unlocked inside the first gesture.
    audioState: () => Tone.getContext().state,
  }
}
