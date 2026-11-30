# Melody Moves core (M1 PR 2)

`src/tools/melody-moves/core/` is the composition engine: plain ES modules, platform-independent (AP 62), with no browser, audio, storage or React imports. Nothing in the app imports it yet; PR 3 (adapters) and PR 4 (harness) will. The production build is byte-identical to `main` before this PR.

## Modules

| File | What |
|---|---|
| `constants.js` | 12 ticks per crotchet, 4/4, 3-tick minimum, grid steps 3/6/12 (default quaver), loops of 1/2/4/8 bars, tempo 40–160, feels, the playable range (D1-R11), undo depth |
| `pitch.js` | MIDI ↔ report names ("D4"), playable-range check |
| `frame.js` | Tonal-centre model (AP 48, 57): working frame = home + frame type (starts C major pentatonic, source `starting`), intended centre, inferred-centre slot; frame steps |
| `composition.js` | The melody data and the D1-R1 invariant check |
| `edits.js` | Pure edit operations, D1-R2 to R12 and the core half of R20. Each returns `{ composition, changed, reports }` |
| `editor.js` | Selection, cursor, grid step, `dispatch`, and full-state undo/redo |
| `timeline.js` | Ticks ↔ seconds; swing at 2:1 for playback times only |
| `index.js` | Re-exports everything |

## How undo works

Every change goes through `dispatch(state, action)`. An action that changes anything adds one history step holding two full snapshots, `{ composition, selection, cursor }` before and after. Undo puts back "before" whole, redo puts back "after". So every side effect of the action (a note shortened, replaced, removed or trimmed; loop length; tempo; feel; frame; intended centre) and the recorded selection and cursor return together (D1-R13–R15, AP 79). Actions that change nothing (boundary stops, blocked moves) add no step. Navigation (select, Prev/Next, cursor, grid step) is never a step (D1-R14). A new action after undo clears redo. Depth: 500 steps (D1-R16 asks for at least 100). The data is never mutated, so snapshots share structure and cost little.

## D1 rules → code → tests

| Rule | Code | Tests |
|---|---|---|
| R1 invariant | `checkInvariant` | `edits.test.js` R1; asserted after every operation in every test, and after each of 10,000 random actions |
| R2 overlaps | `settle` in `edits.js` | R2 tests (earlier note shortened, reported; extensions capped) |
| R3 place | `placeNote` | replace, shorten, cap at next note and loop end, tap at/after loop end |
| R4 move in time | `moveNoteTo`, `moveNoteBy` | loop start/end stops, identical start blocked ("D4 already starts there") |
| R5 pitch | `movePitch` | semitone, frame step from inside and outside the frame, range edges |
| R6 duration | `lengthenNote`, `shortenNote`, `setNoteEnd` | caps, 3-tick minimum, end-handle snapping |
| R7 grid step | `setGridStep` (navigation) | changing it never changes notes |
| R8 delete | `deleteNote`; editor clears selection, cursor to the note's start | editor R8 |
| R9 loop length | `setLoopBars`, `loopChangeEffects` (for the confirmation) | add bars; remove and trim; empty-bar shortening has no effects; one undo restores all |
| R10 boundaries | clamps in place/move/length | R10 test; invariant everywhere |
| R11 range | `PLAYABLE_LOW`/`HIGH` | R11 test |
| R12 clear | `clearNotes` | count reported; nothing when empty |
| R13–R16 undo | `editor.js` | one test per action type (undo deep-equals before, redo deep-equals after); history depth; redo cleared |
| R19 keyboard entry (core part) | `placeAtCursor` | places at cursor, advances one step |
| R20 rhythm pass (core part) | `quantiseTaps`, `applyRhythmPass`, `rhythmPassEffects` | quantising, ties earlier, Apply/Discard effects named |
| R21 giving a pitch (core part) | `setPitch` | one undo step |
| R24, R25 selection | `editor.js` | selection after each action; Prev/Next |
| AP 57 tonal centre | `frame.js`; `setHome`, `applySuggestedCentre`, `setFrameType` in `edits.js` | `frame.test.js` (see below); invariant checked after every random action |
| R23, R38 playback start bar | `cursorBar` in `editor.js` | per loop length 1, 2, 4, 8: end cursor kept, start bar always inside the loop; checked after every random action |
| AP 42 swing | `timeline.js` | `timeline.test.js`: 2:1 positions, inverse, monotonic, stored data unchanged, nothing past the loop end |

## Tonal centre (AP 57, Product Specification sections 4–5)

The working frame is **home + frame type**. Three explicit author actions change it, each one undo step:

| Action | Frame home | Frame type | Intended centre | Inferred centre |
|---|---|---|---|---|
| `setHome` (choose a home, optionally with a type) | set | kept, or set if given | set to the same home | untouched |
| `applySuggestedCentre` (apply a suggested reading) | set | set | set to the same home (recorded as the author's decision) | untouched |
| `setFrameType` (type only) | kept | set | kept (stays unset if no home was chosen; home stays C) | untouched |

After any of them the frame's source is `author`; before, it is `starting`. No other action changes these values; the first note never becomes home. The invariant enforces: an intended centre, once set, equals the working frame's home; a `starting` frame is C major pentatonic with no intended centre. The inferred centre is written only by analysis (M3).

## Playback start bar

Keyboard entry (D1-R19) may leave the cursor exactly at the loop end, so a further key reports "At the loop end". That position is not inside any bar, so `cursorBar` (the bar playback starts from, D1-R23, R38) is clamped to the last bar: always `0 … loopBars − 1`. Lengthening the loop with the cursor at the old end starts playback at the first new bar.

## Tests and scans

- `npm run test:melody-core` runs every core test in plain Node (AP 83): `scripts/lib/plain-node.mjs` removes Node's own `navigator` and `localStorage`; `plainNode.test.js` fails if any browser global is present. No jsdom or happy-dom. Then it runs the import scan.
- `random.test.js`: 40 seeds × 250 random actions with random undo and redo. A shadow history recorded by the test checks each undo and redo for deep equality; the invariant, monophony (pairwise) and selection validity are checked after every action; the whole history is unwound and replayed at the end; the same seed gives the same result.
- `scripts/scan-melody-core.mjs` (AC-33): only relative imports inside the core; no browser or platform globals; no `Math.random` or `Date` in non-test modules. `scripts/scan-melody-core.test.mjs` (in `npm test`) shows it fails on 15 planted faults.
- Report messages are checked against the AP 32 banned words.

## Decisions (approved by the founder, 29 Nov 2026)

| Topic | Chosen | Why |
|---|---|---|
| Playable range (D1-R11) | C3–C7 (MIDI 48–96) | Includes A3–E6 and AP 41's 2.5 octaves with room to shift by octave. The Keys synth is an FM synth with no samples, so every note in range sounds; its shared low-pass is at 3200 Hz and C7 is 2093 Hz. An audible render of both ends belongs with PR 3's offline renders |
| New melody defaults | 4 bars, 90 BPM, straight | Not set by the brief or D1 |
| Moves near a boundary (D1-R4) | A move that would cross tick 0 or the loop end stops exactly there; one more press reports "At the loop start / end" | Reads "stops at tick 0 and where its end reaches L" literally |
| Cursor after loop shortening | If past the new end, moves to the start of the last bar left | Not specified |
| Keyboard entry at the loop end | The cursor stops at the loop end; a further key reports "At the loop end" | Not specified; nothing wraps (D1-R10) |
| Two taps on one grid step | The first is kept | Not specified; a double tap is usually jitter |
| Frame types available | Major pentatonic, minor pentatonic, major, natural minor | The author must be able to change the frame (AP 57); blues and modal frames arrive with analysis (M3) |
| Report pitch names | Sharps (C♯4), temporary for M1 | Contextual enharmonic spelling remains required in M2/M3 |
| Tonal-centre actions (review correction) | `setHome`, `applySuggestedCentre`, `setFrameType` as above; the earlier `setFrame` / `setIntendedCentre`, which could set them apart, are removed | AP 57 and the specification: the intended centre becomes the working frame |
| Playback start bar (review correction) | End cursor kept for keyboard entry; start bar clamped to the last bar | A cursor at the loop end must never name a bar that does not exist |

## Carried forward

- **PR 3:** verify audible playback at both ends of the C3–C7 range through the shared Keys synth (offline render).
- **PR 3:** when restoring from storage, validate the composition (`checkInvariant`) and reject malformed data safely under D1-R45.
- **M2/M3:** contextual enharmonic spelling replaces the temporary sharp labels.
- **M3:** the blues frame is P1. Modal frames keep their approved later tiers (Dorian and Mixolydian P2, others P3).
