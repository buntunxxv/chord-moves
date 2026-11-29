# Melody Moves adapters (M1 PR 3)

Playback, device storage and MIDI export, built on the core (`docs/melody-moves-core.md`). Nothing in the app imports them yet: PR 4's developer harness will. No Melody Moves code is in the production (flag-off) build.

## Modules

| File | Platform | What |
|---|---|---|
| `src/tools/melody-moves/playback/planner.js` | plain JS | What sounds when: the pull source for the shared lookahead scheduler. Loop, count-in, start bar, click, tempo and feel segments, the D1-R40 freeze |
| `src/tools/melody-moves/playback/engine.js` | plain JS (clock, timer and output passed in) | Joins planner, shared scheduler and output; sounding-note rules of D1-R40; stop |
| `src/tools/melody-moves/playback/player.js` | plain JS | Engine plus previews behind one Stop; audio unlocked inside the gesture (D1-R42) |
| `src/tools/melody-moves/playback/audio.js` | browser | Output on Tone's context (public `rawContext` only): shared Keys synth (melody), shared click voice, `startAudioContext` / `wakeAudio` unlock and recovery, preview voice |
| `src/tools/melody-moves/storage.js` | plain JS (backend injectable) | Device storage under `kyndaTools.melodyMoves.*`, versioned, validated on restore, D1-R44/R45 |
| `src/tools/melody-moves/midi.js` | plain JS | Melody MIDI export, straight and tick-exact (AP 81, D1-R46) |

## Playback (AP 42, D1-R38–R42)

**One clock.** Click and melody are booked on Tone's audio context by the shared lookahead scheduler (`src/shared/audio/lookaheadScheduler.js`, 25 ms pump, 100 ms window).

**Keys chain latency (provisional).** The shared Keys chain (`src/audio/synth.js`) reaches the output later than its booked time. Its compressor and limiter are dynamics compressors with a look-ahead, and they work in 128-frame render blocks, so the delay also depends on where an attack falls inside a block. The click has no such delay.

Measured in Chromium, C3 to C7, over onsets at varied block positions:

| Sample rate | Raw delay | After booking 13.4 ms early |
|---|---|---|
| 44.1 kHz | 12.3–14.6 ms, mean 13.4–13.5 | mean +0.3 to +0.4 ms, worst 1.53 ms |
| 48 kHz | 12.2–14.4 ms, mean 13.3–13.4 | mean −0.02 to +0.09 ms, worst 1.16 ms |

So melody attacks and releases are booked 13.4 ms early (`KEYS_CHAIN_LATENCY_SECONDS`), and click and melody are heard together on the grid. The shared chain is unchanged. The render check fails if the mean moves by more than 0.5 ms or any onset by more than 2 ms. **Provisional (founder decision, 29 Nov):** verified only in Chromium at 44.1 and 48 kHz. It is not treated as verified for other browsers or sample rates until PR 4's quantitative Safari timing is done.

**Timeline.** Position is counted in absolute ticks. A count-in bar is ticks −48…−1. Pass 0 starts at the cursor's bar, and later passes play the whole loop. Times come from segments `{ abs, time, tempo, feel, ref }`. A tempo or feel change starts a new segment at the last booked event, or at the current time if that event has already passed, at the exact musical position there. So the position never jumps, no onset is lost or doubled, and beats and barlines stay put when the feel changes (`ref` carries the swung position across).

**Audible vs booked position.** `position()` is the audible playhead: the audio clock minus the output latency, placed in the pass actually sounding. A history of recent passes keeps it right just before a loop boundary when the next pass is already booked. `scheduledPosition()` is the last booked event, kept separate. Between a loop being shortened behind the playhead and the next barline, the playhead reports `overrun: true` and waits at the new loop end.

**D1-R40, the one rule.** An edit changes every note onset not yet scheduled.
- The old melody stays in force up to the scheduler's horizon (now + 100 ms). A change to a note inside the window, or behind the playhead, is heard from the next pass. A change after the window is heard in this pass. Undo and redo follow the same rule.
- A sounding note that is deleted, moved or re-pitched stops at once.
- A sounding note that is shortened stops at its new end, or at once if that is past.
- A sounding note that is lengthened, before its release is booked, sounds to its new end (approved by the founder, 29 Nov).
- A note booked inside the window but not yet sounding plays as booked.

**Loop shortened behind the playhead** (approved by the founder, 29 Nov). The loop restarts from bar 1 at the next barline after the **actual playhead**. With the click off and empty bars, the last booked event can be far behind the playhead, so the decision uses whichever is later. Nothing is ever booked in the past, and the engine drops any onset or click that would be (it counts them, and the tests require zero). Tests cover the click off and on, sparse melodies, empty bars, an empty loop, and shortening just as the next pass is booked.

**Bounded bookkeeping.** Released voices, superseded tempo segments and old passes are pruned on every booked event. Tests cover 300 uninterrupted passes and 100 tempo changes.

**Stop (D1-R41).**
- Every note is released and the session's synth and click bus are muted within 30 ms, which also silences anything already booked inside the window.
- What remains is the natural decay, through the shared reverb, of sound already played (approved by the founder, 29 Nov). It is about −22 dB at 35–85 ms after stop and silent by 0.8 s. For comparison, an ordinary note release is −4.5 dB at the same point.
- No new attack or click after Stop: a click booked 35 ms after Stop adds −107 dBFS.
- **Stop also stops previews.** Previews have their own voice (`player.js`), and a sounding preview is −24 dB within 35–85 ms of Stop.
- **Requests still waiting for unlock.** Unlocking audio is asynchronous (D1-R42), so `player.js` keeps two counters:
  - every Stop bumps an epoch, so a Play or preview requested before it never sounds after it, even if its unlock completes later;
  - every Play takes a sequence number, so only the newest pending Play can start.

  Previews don't cancel each other, and requests made after a Stop work normally. Regression tests use a deliberately delayed unlock.

**No private interfaces.** An earlier draft built the click bus on the private `rawContext._nativeContext`, after a "click heard after Stop" result. That result came from the shared reverb's random impulse response, which differs on every page; once the renders were seeded the effect disappeared. Through the public `rawContext` the booked click is silent, so the private access was removed.

**Shared-module additions** (existing behaviour unchanged):
- `lookaheadScheduler.discardPending()` drops the one event read ahead, so an edit is never booked stale. Only Rhythm Dice's chunk grows, by 19 bytes gzipped, and it does not call the method.
- `safeStorage`: `storageBacking()`, `writeChecked()` and `readChecked()`. These report honestly whether something is really on the device. `safeStorage` itself still falls back to memory silently, which is right for settings but would let "Saved on this device" appear when nothing was saved (AP 82).

## Storage (AP 82, D1-R44, R45)

- Main key: `kyndaTools.melodyMoves.melody`. Stored data has the shape `{ format: 'kynda-melody-moves', version: 1, composition }`.
- **Device only.** The demo sandbox, or any store that lasts only for the visit, is never presented as saved on the device, and nothing is written to it.
- **If the first read of the main key fails**, what is there may be the author's melody. Nothing is written to the main key for the rest of the session, and the status says not saved, with the reason and MIDI export offered. A regression test covers a failing read with working writes.
- Nothing is saved before `load()` has looked at what is already there.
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
| Playback edge cases (AP 80): loop, count-in, start bar, swing, tempo change, feel change, sustained notes, loop end, stop, restart × 5, every R40 edit ahead/inside/behind plus undo/redo; audible vs booked position at loop boundaries; loop shortened behind the actual playhead (click off and on, sparse, empty bars, empty loop, next pass booked); bounded bookkeeping | `playback/engine.test.js` | `npm test`, plain Node, real scheduler at its real 0.1 s window |
| Stop stops previews; unlock inside the gesture; requests pending on a delayed unlock: invalidated by Stop, older Play never overrides newer, fresh requests after Stop work | `playback/player.test.js` | `npm test` |
| Real backend: no device storage; demo sandbox never "saved on this device" | `storage.sandbox.test.js` | `npm test` |
| Storage failures: unavailable, temporary storage, read failing with writes working, save before load, failed write, quota, read-back mismatch, 7 kinds of unreadable data, recovery copy failing 3 ways, validation, language | `storage.test.js` | `npm test` |
| MIDI round trip, tick-exact, swing on/off identical, empty, wording | `midi.test.js` | `npm test` |
| Shared additions | `lookaheadScheduler.test.js`, `safeStorage.test.js` | `npm test` |
| Offline renders (seeded, so deterministic): melody onsets (320) and clicks over 8 bars at 160 BPM, straight and both swings, at 48 kHz and 44.1 kHz; chain latency at C3, C4 and C7 over varied block positions at 44.1 and 48 kHz (raw and compensated); tempo 100 → 150 while playing; note over the barline; note to the loop end; stop (booked click silent, release speed, silence); stop silences a preview; loop shortened behind the playhead with the click off and empty bars; C3, C4 and C7 audible at their pitch | `scripts/verify-melody-playback.mjs` | `npm run test:melody-playback` (CI) |

## Carried into PR 4

- **Quantitative Safari timing (required; listening alone is not enough).** Measure on an iPad Air 2 (Safari 15) and a current iPhone, at the device's own sample rate:
  - the Keys chain's delay;
  - melody against click;
  - tick-to-onset error.

  Use a method that records numbers, for example an in-page offline render on the device, or a loopback recording analysed for onsets. If Safari differs, the compensation needs a per-engine value.
- The ends of the range, C3 and C7, on device speakers.
