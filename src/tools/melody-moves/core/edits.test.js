// D1 editing rules R1–R12, one block per rule, each checking the result, the
// reported side effect and the invariant (D1-R1) after the operation.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyRhythmPass, assertInvariant, checkInvariant, clearNotes, createComposition, deleteNote,
  lengthenNote, loopChangeEffects, moveNoteBy, moveNoteTo, movePitch, placeNote, quantiseTaps,
  rhythmPassEffects, setFeel, setFrame, setIntendedCentre, setLoopBars, setNoteEnd, setNotePitch,
  setTempo, shortenNote,
} from './index.js'
import { PLAYABLE_HIGH, PLAYABLE_LOW } from './constants.js'
import { comp, C4, D4, E4, G4, A4, notesOf, messages } from './testHelpers.js'

const Q = 6 // quaver step
const S = 3 // semiquaver step

function ok(r) {
  assertInvariant(r.composition)
  return r
}

// ---------- D1-R1 invariant ----------

test('R1: the invariant check finds each kind of fault', () => {
  const base = createComposition({ loopBars: 1 })
  const bad = notes => checkInvariant({ ...base, notes, nextId: 10 })
  assert.deepEqual(bad([{ id: 1, pitch: C4, start: 0, length: 6 }]), [])
  assert.match(bad([{ id: 1, pitch: C4, start: 0, length: 0 }]).join(), /shorter than 3/)
  assert.match(bad([{ id: 1, pitch: C4, start: -3, length: 6 }]).join(), /before tick 0/)
  assert.match(bad([{ id: 1, pitch: C4, start: 45, length: 6 }]).join(), /after the loop end/)
  assert.match(bad([{ id: 1, pitch: 20, start: 0, length: 6 }]).join(), /playable range/)
  assert.match(bad([{ id: 1, pitch: C4, start: 0, length: 12 }, { id: 2, pitch: D4, start: 6, length: 6 }]).join(), /overlaps/)
  assert.match(bad([{ id: 1, pitch: C4, start: 0, length: 6 }, { id: 2, pitch: D4, start: 0, length: 6 }]).join(), /same start/)
  assert.match(bad([{ id: 1, pitch: C4, start: 1, length: 6 }]).join(), /semiquaver grid/)
})

test('R11: the playable range is defined once and includes A3–E6', () => {
  assert.ok(PLAYABLE_LOW <= 57, 'A3 is MIDI 57')
  assert.ok(PLAYABLE_HIGH >= 88, 'E6 is MIDI 88')
  assert.ok(PLAYABLE_HIGH - PLAYABLE_LOW >= 30, 'at least two and a half octaves (AP 41)')
  assert.throws(() => placeNote(createComposition(), { tick: 0, pitch: PLAYABLE_HIGH + 1, length: Q }), /playable range/)
})

// ---------- D1-R3 place ----------

test('R3: placing on empty grid gives a note one grid step long', () => {
  const r = ok(placeNote(createComposition(), { tick: 12, pitch: E4, length: Q }))
  assert.deepEqual(notesOf(r.composition), [[E4, 12, 6]])
  assert.deepEqual(r.newIds, [1])
  assert.deepEqual(r.reports, [])
})

test('R3: placing where a note starts replaces it and says so', () => {
  const c = comp([[D4, 0, 12]])
  const r = ok(placeNote(c, { tick: 0, pitch: E4, length: Q }))
  assert.deepEqual(notesOf(r.composition), [[E4, 0, 6]])
  assert.deepEqual(messages(r), ['Replaced D4'])
  assert.equal(r.reports[0].kind, 'replaced')
})

test('R3: placing inside a sounding note shortens it to end there', () => {
  const r = ok(placeNote(comp([[D4, 0, 24]]), { tick: 12, pitch: E4, length: Q }))
  assert.deepEqual(notesOf(r.composition), [[D4, 0, 12], [E4, 12, 6]])
  assert.deepEqual(messages(r), ['D4 shortened to end where E4 starts'])
})

test('R3: the new note is capped at the next note and at the loop end, and that is reported', () => {
  const r = ok(placeNote(comp([[G4, 3, 6]]), { tick: 0, pitch: E4, length: 12 }))
  assert.deepEqual(notesOf(r.composition), [[E4, 0, 3], [G4, 3, 6]])
  assert.deepEqual(messages(r), ['New note shortened to fit before G4'])
  const end = ok(placeNote(comp([], { loopBars: 1 }), { tick: 42, pitch: E4, length: 12 }))
  assert.deepEqual(notesOf(end.composition), [[E4, 42, 6]])
  assert.deepEqual(messages(end), ['New note shortened to fit the loop end'])
})

test('R3/R10: a tap at or beyond the loop end does nothing', () => {
  const c = comp([], { loopBars: 1 })
  for (const tick of [48, 51, 96]) {
    const r = placeNote(c, { tick, pitch: E4, length: Q })
    assert.equal(r.changed, false)
    assert.equal(r.composition, c)
  }
})

test('R3: replacing and shortening in one placement are both reported, one result', () => {
  // D4 sounds 0–12; E4 starts at 12. Place at 12: E4 replaced; D4 untouched (it ends at 12).
  const r = ok(placeNote(comp([[D4, 0, 12], [E4, 12, 12]]), { tick: 12, pitch: G4, length: Q }))
  assert.deepEqual(notesOf(r.composition), [[D4, 0, 12], [G4, 12, 6]])
  assert.deepEqual(messages(r), ['Replaced E4'])
})

// ---------- D1-R4 move in time, D1-R2 overlaps ----------

test('R4: Later moves the whole note by one grid step', () => {
  const c = comp([[D4, 0, 6]])
  const r = ok(moveNoteBy(c, 1, +1, Q))
  assert.deepEqual(notesOf(r.composition), [[D4, 6, 6]])
})

test('R4: at the loop start and the loop end, a further press does nothing and says so', () => {
  const start = moveNoteBy(comp([[D4, 0, 6]]), 1, -1, Q)
  assert.equal(start.changed, false)
  assert.deepEqual(messages(start), ['At the loop start'])
  const end = moveNoteBy(comp([[D4, 42, 6]], { loopBars: 1 }), 1, +1, Q)
  assert.equal(end.changed, false)
  assert.deepEqual(messages(end), ['At the loop end'])
})

test('R4: a move stops at tick 0 and where its end reaches the loop end', () => {
  assert.deepEqual(notesOf(ok(moveNoteBy(comp([[D4, 3, 6]]), 1, -1, 12)).composition), [[D4, 0, 6]])
  assert.deepEqual(notesOf(ok(moveNoteBy(comp([[D4, 36, 9]], { loopBars: 1 }), 1, +1, 12)).composition), [[D4, 39, 9]])
})

test('R4: a move onto another note\'s exact start is blocked; nothing changes', () => {
  const c = comp([[D4, 0, 6], [E4, 6, 6]])
  const r = moveNoteBy(c, 1, +1, Q)
  assert.equal(r.changed, false)
  assert.equal(r.composition, c)
  assert.deepEqual(messages(r), ['E4 already starts there'])
  assert.equal(r.reports[0].kind, 'blocked')
  const drag = moveNoteTo(c, 2, 0)
  assert.equal(drag.changed, false)
  assert.deepEqual(messages(drag), ['D4 already starts there'])
})

test('R2: moving later into the next note shortens the moved (earlier) note, reported', () => {
  const r = ok(moveNoteBy(comp([[D4, 0, 12], [E4, 18, 6]]), 1, +1, Q))
  assert.deepEqual(notesOf(r.composition), [[D4, 6, 12], [E4, 18, 6]])
  const r2 = ok(moveNoteBy(r.composition, 1, +1, Q))
  assert.deepEqual(notesOf(r2.composition), [[D4, 12, 6], [E4, 18, 6]])
  assert.deepEqual(messages(r2), ['D4 shortened to end where E4 starts'])
})

test('R2: moving earlier into a sounding note shortens that (earlier) note, reported', () => {
  const r = ok(moveNoteBy(comp([[D4, 0, 24], [E4, 24, 6]]), 2, -1, Q))
  assert.deepEqual(notesOf(r.composition), [[D4, 0, 18], [E4, 18, 6]])
  assert.deepEqual(messages(r), ['D4 shortened to end where E4 starts'])
})

test('R2: a drag can jump over a note without touching it', () => {
  const r = ok(moveNoteTo(comp([[D4, 0, 6], [E4, 12, 3], [G4, 30, 6]]), 1, 18))
  assert.deepEqual(notesOf(r.composition), [[E4, 12, 3], [D4, 18, 6], [G4, 30, 6]])
  assert.deepEqual(r.reports, [])
})

// ---------- D1-R5 pitch ----------

test('R5: semitone moves never change timing', () => {
  const r = ok(movePitch(comp([[D4, 6, 9]]), 1, { semitones: +1 }))
  assert.deepEqual(notesOf(r.composition), [[D4 + 1, 6, 9]])
})

test('R5: a frame step goes to the next frame note; from outside, the nearest in that direction', () => {
  // C major pentatonic: C D E G A
  assert.equal(ok(movePitch(comp([[E4, 0, 6]]), 1, { frameSteps: +1 })).composition.notes[0].pitch, G4)
  assert.equal(ok(movePitch(comp([[G4, 0, 6]]), 1, { frameSteps: -1 })).composition.notes[0].pitch, E4)
  assert.equal(ok(movePitch(comp([[E4 + 1, 0, 6]]), 1, { frameSteps: +1 })).composition.notes[0].pitch, G4, 'F4 up -> G4')
  assert.equal(ok(movePitch(comp([[E4 + 1, 0, 6]]), 1, { frameSteps: -1 })).composition.notes[0].pitch, E4, 'F4 down -> E4')
})

test('R5: at the edge of the range nothing happens, and that is reported', () => {
  const top = movePitch(comp([[PLAYABLE_HIGH, 0, 6]]), 1, { semitones: +1 })
  assert.equal(top.changed, false)
  assert.deepEqual(messages(top), ['At the top of the range'])
  const bottom = movePitch(comp([[PLAYABLE_LOW, 0, 6]]), 1, { frameSteps: -1 })
  assert.equal(bottom.changed, false)
  assert.deepEqual(messages(bottom), ['At the bottom of the range'])
})

// ---------- D1-R6 duration ----------

test('R6: Longer adds one grid step, capped at the next note and the loop end (reported)', () => {
  assert.deepEqual(notesOf(ok(lengthenNote(comp([[D4, 0, 6]]), 1, Q)).composition), [[D4, 0, 12]])
  const capped = ok(lengthenNote(comp([[D4, 0, 6], [E4, 9, 6]]), 1, Q))
  assert.deepEqual(notesOf(capped.composition), [[D4, 0, 9], [E4, 9, 6]])
  assert.deepEqual(messages(capped), ['Longer stops at E4'])
  const atNext = lengthenNote(capped.composition, 1, Q)
  assert.equal(atNext.changed, false)
  assert.deepEqual(messages(atNext), ['Already reaches E4'])
  const loop = ok(lengthenNote(comp([[D4, 42, 3]], { loopBars: 1 }), 1, Q))
  assert.deepEqual(notesOf(loop.composition), [[D4, 42, 6]])
  assert.deepEqual(messages(lengthenNote(loop.composition, 1, Q)), ['Already reaches the loop end'])
})

test('R6: Shorter removes one grid step, never below 3 ticks; at 3 nothing happens', () => {
  assert.deepEqual(notesOf(ok(shortenNote(comp([[D4, 0, 12]]), 1, Q)).composition), [[D4, 0, 6]])
  assert.deepEqual(notesOf(ok(shortenNote(comp([[D4, 0, 9]]), 1, 12)).composition), [[D4, 0, 3]], 'lengths need not be multiples of the step')
  const min = shortenNote(comp([[D4, 0, 3]]), 1, S)
  assert.equal(min.changed, false)
  assert.deepEqual(messages(min), ['Already the shortest length'])
})

test('R6: the end handle snaps to grid-step positions with the same caps and minimum', () => {
  assert.deepEqual(notesOf(ok(setNoteEnd(comp([[D4, 0, 6]]), 1, 20, Q)).composition), [[D4, 0, 18]])
  assert.deepEqual(notesOf(ok(setNoteEnd(comp([[D4, 3, 6]]), 1, 0, Q)).composition), [[D4, 3, 3]], 'never below 3 ticks')
  const capped = ok(setNoteEnd(comp([[D4, 0, 6], [E4, 15, 6]]), 1, 30, Q))
  assert.deepEqual(notesOf(capped.composition), [[D4, 0, 15], [E4, 15, 6]])
  assert.deepEqual(messages(capped), ['Longer stops at E4'])
})

// ---------- D1-R7 grid step ----------
// Changing the grid step is editor navigation; editor.test.js checks it never changes notes.

// ---------- D1-R8 delete ----------

test('R8: delete removes the note', () => {
  const r = ok(deleteNote(comp([[D4, 0, 6], [E4, 6, 6]]), 1))
  assert.deepEqual(notesOf(r.composition), [[E4, 6, 6]])
  assert.deepEqual(messages(r), ['Deleted D4'])
})

// ---------- D1-R9 loop length, D1-R10 boundaries ----------

test('R9: lengthening the loop adds empty bars and changes no note', () => {
  const c = comp([[D4, 0, 48]], { loopBars: 1 })
  const r = ok(setLoopBars(c, 2))
  assert.equal(r.composition.loopBars, 2)
  assert.deepEqual(r.composition.notes, c.notes)
  assert.deepEqual(loopChangeEffects(c, 2), { removed: [], trimmed: [] })
})

test('R9: shortening removes notes starting at or after the new end and trims notes crossing it, reported', () => {
  const c = comp([[C4, 0, 6], [D4, 42, 12], [E4, 48, 6], [G4, 60, 6]], { loopBars: 2 })
  const effects = loopChangeEffects(c, 1)
  assert.deepEqual(effects.removed.map(n => n.pitch), [E4, G4])
  assert.deepEqual(effects.trimmed.map(n => n.pitch), [D4])
  const r = ok(setLoopBars(c, 1))
  assert.deepEqual(notesOf(r.composition), [[C4, 0, 6], [D4, 42, 6]])
  assert.deepEqual(messages(r), ['Loop is now 1 bar', 'Removed 2 notes after the new loop end: E4, G4', 'Shortened D4 to end at the new loop end'])
})

test('R9: removing only empty bars needs no confirmation (no effects)', () => {
  assert.deepEqual(loopChangeEffects(comp([[C4, 0, 48]], { loopBars: 4 }), 1), { removed: [], trimmed: [] })
})

test('R10: no note starts before tick 0 or extends past the loop end', () => {
  assert.throws(() => placeNote(createComposition(), { tick: -6, pitch: C4, length: Q }), /before the loop start/)
  const r = ok(placeNote(comp([], { loopBars: 1 }), { tick: 45, pitch: C4, length: 12 }))
  assert.deepEqual(notesOf(r.composition), [[C4, 45, 3]])
})

// ---------- D1-R12 clear ----------

test('R12: clear removes every note and says how many; with no notes it does nothing', () => {
  const r = ok(clearNotes(comp([[C4, 0, 6], [D4, 6, 6]])))
  assert.deepEqual(r.composition.notes, [])
  assert.deepEqual(messages(r), ['Cleared 2 notes'])
  assert.equal(clearNotes(createComposition()).changed, false)
})

// ---------- tempo, feel, frame ----------

test('tempo is 40–160; typed values are rounded and held inside the range', () => {
  assert.equal(ok(setTempo(createComposition(), 120.4)).composition.tempo, 120)
  const fast = ok(setTempo(createComposition(), 300))
  assert.equal(fast.composition.tempo, 160)
  assert.deepEqual(messages(fast), ['160 BPM is the fastest'])
  assert.deepEqual(messages(setTempo(createComposition({ tempo: 40 }), 10)), ['40 BPM is the slowest'])
})

test('feel and frame changes are explicit and validated', () => {
  assert.equal(ok(setFeel(createComposition(), 'swung-quavers')).composition.feel, 'swung-quavers')
  assert.throws(() => setFeel(createComposition(), 'shuffle'), /Unknown feel/)
  const f = ok(setFrame(createComposition(), { tonic: 9, type: 'minor-pentatonic' }))
  assert.deepEqual(f.composition.tonalCentre.frame, { tonic: 9, type: 'minor-pentatonic', source: 'author' })
  assert.equal(ok(setIntendedCentre(createComposition(), 7)).composition.tonalCentre.intendedCentre, 7)
})

test('giving a pitch changes only the pitch', () => {
  const r = ok(setNotePitch(comp([[C4, 6, 9]]), 1, A4))
  assert.deepEqual(notesOf(r.composition), [[A4, 6, 9]])
})

// ---------- D1-R20 rhythm pass (core part) ----------

test('R20: tap starts go to the nearest grid step, ties earlier; lengths quantised, at least one step', () => {
  assert.deepEqual(quantiseTaps([{ start: 3, length: 2 }], Q, 48), [{ start: 0, length: 6 }], 'tie at 3 goes earlier')
  assert.deepEqual(quantiseTaps([{ start: 3.2, length: 8.9 }], Q, 48), [{ start: 6, length: 6 }])
  assert.deepEqual(quantiseTaps([{ start: 13, length: 10 }], Q, 48), [{ start: 12, length: 12 }])
  assert.deepEqual(quantiseTaps([{ start: -1, length: 6 }], Q, 48), [{ start: 0, length: 6 }], 'a slightly early first tap counts as tick 0')
  assert.deepEqual(quantiseTaps([{ start: 46, length: 6 }], Q, 48), [], 'rounds to the loop end: dropped')
  assert.deepEqual(quantiseTaps([{ start: 0, length: 6 }, { start: 1, length: 12 }], Q, 48), [{ start: 0, length: 6 }], 'two taps on one step keep the first')
})

test('R20: a pass into an empty loop applies directly; effects name nothing', () => {
  const c = createComposition({ loopBars: 1 })
  const taps = [{ start: 0, length: 5 }, { start: 12.4, length: 11 }, { start: 30, length: 30 }]
  assert.deepEqual(rhythmPassEffects(c, { taps, step: Q, pitch: C4 }), { replaced: [], shortened: [], newIds: [1, 2, 3] })
  const r = ok(applyRhythmPass(c, { taps, step: Q, pitch: C4 }))
  assert.deepEqual(notesOf(r.composition), [[C4, 0, 6], [C4, 12, 12], [C4, 30, 18]])
  assert.deepEqual(r.newIds, [1, 2, 3])
})

test('R20: a pass that would replace or shorten existing notes names them first', () => {
  const c = comp([[D4, 0, 24], [E4, 36, 6]], { loopBars: 1 })
  const taps = [{ start: 12, length: 6 }, { start: 36, length: 6 }]
  const effects = rhythmPassEffects(c, { taps, step: Q, pitch: C4 })
  assert.deepEqual(effects.replaced.map(n => n.pitch), [E4])
  assert.deepEqual(effects.shortened.map(n => n.pitch), [D4])
  const r = ok(applyRhythmPass(c, { taps, step: Q, pitch: C4 }))
  assert.deepEqual(notesOf(r.composition), [[D4, 0, 12], [C4, 12, 6], [C4, 36, 6]])
  assert.deepEqual(messages(r), ['Rhythm added: 2 notes', 'Replaced E4', 'Shortened D4'])
})

// ---------- language (AP 32) ----------

const BANNED = /\b(correct|incorrect|wrong|best|should|avoid|mistake|error|better|invalid|illegal)\b/i

test('AP 32: no report message uses the banned words', () => {
  const runs = [
    placeNote(comp([[D4, 0, 24]]), { tick: 0, pitch: E4, length: Q }),
    placeNote(comp([[D4, 0, 24]]), { tick: 12, pitch: E4, length: Q }),
    placeNote(comp([[G4, 3, 6]]), { tick: 0, pitch: E4, length: 12 }),
    placeNote(comp([], { loopBars: 1 }), { tick: 42, pitch: E4, length: 12 }),
    moveNoteBy(comp([[D4, 0, 6]]), 1, -1, Q),
    moveNoteBy(comp([[D4, 42, 6]], { loopBars: 1 }), 1, +1, Q),
    moveNoteBy(comp([[D4, 0, 6], [E4, 6, 6]]), 1, +1, Q),
    moveNoteBy(comp([[D4, 0, 12], [E4, 12, 6]]), 1, +1, Q),
    movePitch(comp([[PLAYABLE_HIGH, 0, 6]]), 1, { semitones: 1 }),
    movePitch(comp([[PLAYABLE_LOW, 0, 6]]), 1, { semitones: -1 }),
    lengthenNote(comp([[D4, 0, 6], [E4, 9, 6]]), 1, Q),
    lengthenNote(comp([[D4, 0, 9], [E4, 9, 6]]), 1, Q),
    shortenNote(comp([[D4, 0, 3]]), 1, Q),
    deleteNote(comp([[D4, 0, 3]]), 1),
    setLoopBars(comp([[C4, 0, 6], [D4, 42, 12], [E4, 48, 6]], { loopBars: 2 }), 1),
    clearNotes(comp([[D4, 0, 3]])),
    setTempo(createComposition(), 300),
    setTempo(createComposition(), 1),
    applyRhythmPass(comp([[D4, 0, 24], [E4, 36, 6]]), { taps: [{ start: 12, length: 6 }, { start: 36, length: 6 }], step: Q, pitch: C4 }),
  ]
  const all = runs.flatMap(messages)
  assert.ok(all.length >= 20)
  for (const m of all) assert.doesNotMatch(m, BANNED, m)
})
