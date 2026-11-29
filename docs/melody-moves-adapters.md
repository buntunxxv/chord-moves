# Melody Moves adapters (M1 PR 3)

Playback, device storage and MIDI export, built on the core (`docs/melody-moves-core.md`). Nothing in the app imports them yet: PR 4's developer harness will. No Melody Moves code is in the production (flag-off) build.

## Modules

| File | Platform | What |
|---|---|---|
| `src/tools/melody-moves/playback/planner.js` | plain JS | What sounds when: the pull source for the shared lookahead scheduler. Loop, count-in, start bar, click, tempo and feel segments, the D1-R40 freeze |
| `src/tools/melody-moves/playback/engine.js` | plain JS (clock, timer and output passed in) | Joins planner, shared scheduler and output; sounding-note rules of D1-R40; stop |
| `src/tools/melody-moves/playback/audio.js` | browser | Output on Tone's context: shared Keys synth (melody), shared click voice, `startAudioContext` / `wakeAudio` unlock and recovery, previews on a separate synth |
| `src/tools/melody-moves/storage.js` | plain JS (backend injectable) | Device storage under `kyndaTools.melodyMoves.*`, versioned, validated on restore, D1-R44/R45 |
| `src/tools/melody-moves/midi.js` | plain JS | Melody MIDI export, straight and tick-exact (AP 81, D1-R46) |

## Playback (AP 42, D1-R38–R42)

**One clock.** Click and melody are booked on Tone's audio context by the shared lookahead scheduler (`src/shared/audio/lookaheadScheduler.js`, 25 ms pump, 100 ms window).

**Keys chain latency.** The shared Keys chain (`src/audio/synth.js`) reaches the output **13.4 ms** after its booked time in Chromium, at every pitch from C3 to C7. Its compressor and limiter are dynamics compressors, and each has a fixed look-ahead. The click has no such delay. Melody attacks and releases are therefore booked 13.4 ms early (`KEYS_CHAIN_LATENCY_SECONDS`), so both are *heard* on the grid. The shared chain is unchanged. The render check fails if the latency changes. Safari's figure has not been measured; see "Founder device checks".

**Timeline.** Position is counted in absolute ticks. A count-in bar is ticks −48…−1. Pass 0 starts at the cursor's bar, and later passes play the whole loop. Times come from segments `{ abs, time, tempo, feel, ref }`. A tempo or feel change starts a new segment at the last booked event, or at the current time if that event has already passed, at the exact musical position there. So the position never jumps, no onset is lost or doubled, and beats and barlines stay put when the feel changes (`ref` carries the swung position across).

**D1-R40, the one rule.** An edit changes every note onset not yet scheduled.
- The old melody stays in force up to the scheduler's horizon (now + 100 ms). A change to a note inside the window, or behind the playhead, is heard from the next pass. A change after the window is heard in this pass. Undo and redo follow the same rule.
- A sounding note that is deleted, moved or re-pitched stops at once.
- A sounding note that is shortened stops at its new end, or at once if that is past.
- **Decision for review:** a sounding note that is lengthened, before its release is booked, sounds to its new end. R40 does not cover this case directly; it follows the same "not yet scheduled" principle.
- A note booked inside the window but not yet sounding plays as booked.

**Loop shortened behind the playhead** (not covered by D1). The loop restarts from bar 1 at the next barline. This is a decision for review.

**Stop (D1-R41).**
- Every note is released and the session's synth and click bus are muted within 30 ms, which also silences anything already booked inside the window.
- What remains is the shared reverb's tail of sound already played, about −22 dB at 35–85 ms after stop and silent by 0.8 s. Melody Moves cannot cut it without changing the shared chain. For comparison, an ordinary note release is −4.5 dB at the same point.
- Previews use their own synth, so a preview never changes what playback books.

**Shared-module additions** (existing behaviour unchanged):
- `lookaheadScheduler.discardPending()` drops the one event read ahead, so an edit is never booked stale. Only Rhythm Dice's chunk grows, by 19 bytes gzipped, and it does not call the method.
- `safeStorage`: `storageBacking()`, `writeChecked()` and `readChecked()`. These report honestly whether something is really on the device. `safeStorage` itself still falls back to memory silently, which is right for settings but would let "Saved on this device" appear when nothing was saved (AP 82).

## Storage (AP 82, D1-R44, R45)

- Main key: `kyndaTools.melodyMoves.melody`. Stored data has the shape `{ format: 'kynda-melody-moves', version: 1, composition }`.
- **Saved** only after a write succeeds *and* reads back byte-for-byte. Otherwise the status is "Saving…" or a persistent not-saved status with a reason (unavailable, full, failed or did not read back) and an offer of MIDI export. Memory is never counted as the device.
- **Restored data is validated.** The shape is checked first, then the composition is rebuilt from known fields only and checked with the core invariant (`checkInvariant`). Malformed data is never loaded.
- **Unreadable data** (corrupt, unknown version, newer version or malformed):
  - It is copied to a new key, `kyndaTools.melodyMoves.recovery.<time>`. Earlier copies are never overwritten.
  - The copy is read back and verified before anything else is written. Only then does a new melody start, and the author is told.
  - If the copy cannot be made or verified, the data is left exactly as it was and nothing is written to the main key for the rest of the session. The status says not saved, with the reason, and MIDI export is offered.

## MIDI export (AP 45, AP 81, D1-R46)

- One melody track, 4/4 and the melody's tempo. 40 MIDI ticks per grid tick (PPQ 480), the Rhythm Dice exporter's approach.
- Straight whatever the feel: swing on and off produce identical files (round-trip test).
- The words beside the button: "MIDI exports straight timing. Swing is a playback feel here; add swing in your DAW if you want it."

## Tests

| Check | Where | Runs |
|---|---|---|
| Playback edge cases (AP 80): loop, count-in, start bar, swing, tempo change, feel change, sustained notes, loop end, stop, restart × 5, every R40 edit ahead/inside/behind plus undo/redo, loop shortened while playing, playhead | `playback/engine.test.js` | `npm test`, plain Node, real scheduler at its real 0.1 s window |
| Storage failures: unavailable, throwing, failed write, quota, read-back mismatch, 7 kinds of unreadable data, recovery copy failing 3 ways, validation, language | `storage.test.js` | `npm test` |
| MIDI round trip, tick-exact, swing on/off identical, empty, wording | `midi.test.js` | `npm test` |
| Shared additions | `lookaheadScheduler.test.js`, `safeStorage.test.js` | `npm test` |
| Offline renders: melody onsets (256) and clicks over 8 bars at 160 BPM, straight and both swings; chain latency at C3, C4, C7; tempo 100 → 150 while playing; note over the barline; note to the loop end; stop (booked click silent, release speed, silence); C3, C4 and C7 audible at their pitch | `scripts/verify-melody-playback.mjs` | `npm run test:melody-playback` (CI) |

## Founder device checks (for PR 4's checklist)

- Melody and click together on an iPad (Safari 15) and an iPhone: do they sound together? Safari's dynamics-compressor latency is assumed to be the same as Chromium's, which has not been measured on a device.
- The ends of the range, C3 and C7, on device speakers.
