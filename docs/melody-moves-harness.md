# Melody Moves developer harness (M1 PR 4)

A plain, unstyled page at `/melody-moves`, only in builds with `VITE_MELODY_MOVES=on` (previews). Production stays off. It implements the D1 interactions over the core, playback, storage and MIDI export (PRs 2 and 3). It is functional only, with no visual design (AP 69).

## What it does

| Area | D1 | How |
|---|---|---|
| Place on the grid | R17, R3 | Tap or click an empty cell: a note one grid step long, sounded and selected |
| Tap vs scroll | R18, R32 | A touch moving more than 10 px is never a placement. On empty grid or an unselected note it scrolls; on the selected note it drags. Wheel and trackpad scroll on desktop |
| Hit-testing | R47, R28 | Priority: selected note's end handle (drags only), then a note, then an empty cell. A tap in the handle area goes to what is underneath. The handle is at least 44 × 44 px and reaches past the note's end |
| Keyboard entry | R19 | All 12 pitches, 44 × 44 px keys, one octave on a phone, two on iPad and desktop, octave shift. A key places at the cursor and advances it |
| Cursor | R23 | Tap the ruler. Playback starts from its bar. The ruler stays at the top of the grid at every vertical scroll position (MM-02) |
| Selection, editing | R24–R27 | Selection line with ×. Action bar: Prev, Next, Earlier, Later, Up step, Down step, Up ½, Down ½, Shorter, Longer, Delete, Undo, Redo, Give pitches, Clear melody. Buttons that cannot act are disabled (a dry run of the action) |
| Status line | R29 | Side effects and boundary stops in AP 32 language, with Undo beside them |
| Confirmations | R9, R12, R20 | In the page, touch-sized, never the browser's dialogue: shortening the loop over notes, clearing, applying a tap pass that would change notes. The message is worked out from the melody as it is now. If the melody changes while a question is open, OK applies nothing: it asks again with the new details, or says nothing changed |
| Rhythm first | R20, R22 | Tap rhythm plays a count-in, then exactly one pass with click, and stops by itself (no second pass is scheduled). Taps during the count-in are ignored, except that a first-beat tap up to 50 ms early (never more than half a grid step) counts as beat 1, keeping its true early time in the report (MM-01). Tap the pad or press Space; hold for longer notes. Stop keeps the taps so far. Taps are converted through the feel and quantised by the core. Tap-to-grid timing is shown in milliseconds after each pass |
| Giving pitches | R21 | Labelled mode with Skip, Back and Done. A key sets the current note's pitch and moves on. Editing is never locked. If the current note is deleted, the mode moves to the next note in time (or the last one); it ends only when no notes are left |
| Sizes | R30, R31 | Controls at least 44 × 44 px; columns at least 32 px at the active step; rows 40 px on touch, 24 px with a mouse |
| View | R33–R37 | Zoom by buttons (bars shown, within R31), Octave ±, Follow the playhead (off once you scroll). Portrait and landscape keep all state |
| Transport | R38, R39, R41, R42 | One Play/Stop button (Space). Loop length, tempo − / + / typed (the field follows Undo and Redo), feel, click, count-in. The audio code is loaded with the page, so the first gesture that should sound unlocks audio synchronously inside that gesture. After the page was hidden, the context reported an interruption, or its clock stood still (a locked screen), the next gesture restarts the context with suspend and resume both inside the gesture; a restart that never completes gives up after 1.5 s, so the next tap tries afresh, and the status line says "Audio did not start. Tap Play again." (MM-03). **Audio diagnostics** (below the tap controls) logs what the context did, with a Copy button. A Stop, or a newer Play, cancels any start still waiting. Leaving the page, or hiding it, stops playback and previews |
| Saving | R44, R45, R16 | Autosave after every action. The status is always visible, with Export MIDI offered when not saved. A note says undo history is cleared on reload |
| Export | R46 | Export MIDI, with the straight-timing wording beside it |
| Home and frame | AP 57 | Home and Frame selects (`setHome`, `setFrameType`); "(starting frame)" or "(your frame)" is shown |
| Timing check | carried from PR 3 | `/melody-moves?timing-check` measures this device's timing (below) |

Interaction rules are in `src/tools/melody-moves/harness/interaction.js`, tested in Node. `scripts/verify-melody-harness.mjs` drives the page in Chromium as a phone (real touch events), an iPad and a desktop, and runs in CI.

## D1-R43: shortcut clashes with Rhythm Dice's classroom view (for a founder decision)

| Key | Rhythm Dice classroom | Melody Moves harness | Clash |
|---|---|---|---|
| Space | play / stop | play / stop | no, same meaning |
| ↑ / ↓ | tempo +2 / −2 BPM | step up / down in the frame (Shift: semitone) | **yes** |
| Escape | close the classroom view | deselect | **yes**, though different contexts |
| R / H | roll / hear | unused | no |

**Decision (founder, approved):** the harness shortcuts above stand. At M5, shortcuts are scoped to the active tool and view, so the same key can mean different things in different tools without clashing. Rhythm Dice stays unchanged.

## Founder device checklist (AP 70; D1-R22; carried from PR 3)

Use the Preview link (Vercel Authentication, or a share link). No recordings or saved student work without consent.

**Quantitative timing. Numbers are required; listening alone is not enough.**
1. On each device, open `/melody-moves?timing-check` in a fresh tab and tap **Run timing check**.
2. Tap **Copy results** and paste the JSON into the PR. It records:
   - the sample rate;
   - the Keys chain's raw delay, measured with no compensation (min, max, mean);
   - the melody's timing error measured on a separate render with the 13.4 ms compensation applied on the device (min, max, mean, worst). This is measured, not predicted by subtraction;
   - the click onset error;
   - the browser.
3. Devices: an iPad Air 2 (Safari 15) and a current iPhone (iOS Safari). Desktop Chromium for reference (CI, 44.1 kHz): raw 12.5–14.9 ms; compensated −0.8 to +1.5 ms, mean 0.3 ms.
4. **Tap-to-grid timing (D1-R22):**
   - Set a 1-bar loop at 90 BPM, quaver grid. Tap **Tap rhythm** and tap on every beat for one pass.
   - Note the "Tap timing" line (count, mean, median, spread, range).
   - Repeat three times on each device.

**Interaction (touch, iPad and iPhone).** For each step, note ✓ or what happened:
1. Tap an empty cell on beat 3: a note appears, sounds and is selected.
2. Drag its end handle right, then tap Longer and Shorter.
3. Drag on empty grid: it scrolls and places nothing. Drag on an unselected note: it scrolls. Tap it, then drag it: it moves.
4. Two notes side by side: with the first selected, tap just right of its end, on the second. The second is selected.
5. Up step, Down step, Up ½, Earlier, Later, Delete, Undo, Redo.
6. Play from bar 2 (tap the ruler in bar 2), with and without count-in. While it plays, add, move and delete notes ahead of and behind the playhead. Then Stop.
7. Tap rhythm, then give each note a pitch. Move a note while giving pitches.
8. Shorten the loop over notes: the confirmation names them. Cancel, then Shorten.
9. Rotate the device: nothing is lost.
10. Reload: the melody is back and the status says "Saved on this device".
11. Export MIDI and open the file in a DAW: the notes are straight.
12. Lock the screen during playback, unlock, and tap Play: sound returns without a reload.

**Teaching context.** There is no Production Lab cohort at present; teaching is 30-minute 1:1 lessons. Student participation is optional and does not block M1: the founder's own device runs above are enough. If a student is happy to try it, keep it short and inside the lesson's own purpose, for example steps 1, 2 and 7 (about 5 minutes). Record what they did, not who they are, and no recordings or saved work without consent.

## Founder device findings 29–30 Nov and fixes (MM-01 to MM-03)

| Finding | Root cause | Fix | Regression tests |
|---|---|---|---|
| MM-01: natural first-beat taps lost on the iPhone (21 of 24 captured) | The transport rejected every tap before the pass start. The core already puts an early tap on beat 1, and later beats tolerated early taps (down to −33 ms on the iPhone); beat 1 had no tolerance at all | `earlyTapWindow`: min(50 ms, half a grid step through the feel). The tap keeps its true time | `interaction.test.js` (every tempo, feel and step lands on beat 1; reported as early), `transport.test.js` (window edge exact, count-in still ignored, one pass), browser: a tap 20–25 ms before the pass |
| MM-02: the ruler scrolled out of view | The grid's scroll box is a flex container. Its columns were stretched only to the box's visible height (303 px on a phone), and a sticky element cannot leave its column, so the ruler left after about 260 px of scrolling. Reproduced in Chromium | `alignItems: 'flex-start'`: the columns take their full height | Browser, phone and iPad: ruler at the top at 0, 150, 400, 900 px and the bottom; the ruler still sets the cursor there |
| MM-03: after lock and unlock on the iPad (Safari 15), Play stayed silent. **Deferred: known issue, device retest later** | Probable, not provable without the device: the shared helper restarts a context that claims to run by awaiting suspend() and then calling resume() outside the gesture, which older WebKit refuses; and a resume() that never settles was awaited without limit | `playback/gestureAudio.js`: suspend and resume back to back inside the gesture; stalled-clock detection; at most 1.5 s wait; nothing booked on a stopped clock; audio log. The shared helper (other tools) is unchanged | `gestureAudio.test.js` (12, with a fake context that only resumes inside a gesture), `player.test.js`, browser: hidden and suspended, then one Play restarts; flagged context cycled and plays |

## Focused device retest (after MM-01 to MM-03)

Use the new preview. Note ✓ or what happened.

**MM-03 is deferred (founder decision, 30 Nov).** The older iPad's lock-and-unlock recovery is a known issue, to be retested and fixed later. The gesture-safe audio restart (`playback/gestureAudio.js`) stays in, because it is covered by tests and every Play on the iPhone goes through it. The iPad steps for when MM-03 is picked up again:
1. Play. Lock the screen during playback for 10 s, then 60 s, and once with Stop pressed first. Unlock and tap Play once.
2. After each, open **Audio diagnostics**, tap **Copy audio log**, and paste it into the issue.

**Required on the iPhone; the iPad is optional for MM-01 and MM-02.**

**Audio smoke check, iPhone (the new restart path):** lock during playback, unlock, tap Play once: sound returns (passed before; check that it still does). Switch to another app and back, then Play.

**MM-01, iPhone (iPad optional):** 1 bar, 90 BPM, quaver grid, Tap rhythm, four natural taps on the beats. Three passes each. Record the count and the timing line. Expect 4 of 4, with the first tap sometimes shown as early (negative).
- One pass tapping beat 1 clearly late, and one tapping during the count-in only: the count-in taps are still ignored.

**MM-02, iPhone in portrait and landscape (iPad optional):** scroll the grid to the highest and lowest pitches: the ruler stays at the top. Tap the ruler on beat 3 while scrolled to the bottom: the cursor moves there.

**Smoke checks:** steps 1, 5, 6 and 7 of the checklist above, Clear melody, and Export MIDI.
