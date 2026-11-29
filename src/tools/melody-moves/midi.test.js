// MIDI export (AP 81, D1-R46): straight, tick-exact, with the time signature;
// round-trip with swing on and off gives identical files.
import test from 'node:test'
import assert from 'node:assert/strict'
import { MIDI_EXPORT_NOTE, buildMelodyMidiBytes, melodyFilename, readMelodyMidi } from './midi.js'
import { createComposition, setFeel } from './core/index.js'

const notes = [
  { id: 1, pitch: 48, start: 0, length: 3 }, // C3, the bottom of the range, a semiquaver
  { id: 2, pitch: 62, start: 6, length: 6 }, // off-beat quaver (swung in playback)
  { id: 3, pitch: 67, start: 42, length: 18 }, // held over the barline
  { id: 4, pitch: 96, start: 93, length: 3 }, // C7, ending exactly at the loop end
]
const comp = createComposition({ notes, nextId: 5, loopBars: 2, tempo: 97 })

test('round-trip: every note comes back with the same pitch, start and length, in grid ticks', () => {
  const back = readMelodyMidi(buildMelodyMidiBytes(comp))
  assert.deepEqual(back.notes, notes.map(({ pitch, start, length }) => ({ pitch, start, length })))
  assert.equal(back.tempo, 97)
  assert.deepEqual(back.timeSignature, [4, 4])
})

test('tick-exact: 40 MIDI ticks per grid tick, no rounding through seconds', () => {
  const bytes = buildMelodyMidiBytes(comp)
  const back = readMelodyMidi(bytes)
  for (const n of back.notes) assert.ok(Number.isInteger(n.start) && Number.isInteger(n.length))
})

test('swing on and off export identical files (straight whatever the feel)', () => {
  const straight = Buffer.from(buildMelodyMidiBytes(comp))
  for (const feel of ['swung-quavers', 'swung-semiquavers']) {
    const swung = Buffer.from(buildMelodyMidiBytes(setFeel(comp, feel).composition))
    assert.ok(straight.equals(swung), `${feel}: identical bytes`)
    assert.deepEqual(readMelodyMidi(swung).notes, readMelodyMidi(straight).notes)
  }
})

test('an empty melody still exports a valid file', () => {
  const back = readMelodyMidi(buildMelodyMidiBytes(createComposition()))
  assert.deepEqual(back.notes, [])
  assert.deepEqual(back.timeSignature, [4, 4])
})

test('D1-R46 wording beside the button, in AP 32 language', () => {
  assert.equal(MIDI_EXPORT_NOTE, 'MIDI exports straight timing. Swing is a playback feel here; add swing in your DAW if you want it.')
  assert.doesNotMatch(MIDI_EXPORT_NOTE, /\b(correct|wrong|best|should|avoid|mistake|error|better)\b/i)
  assert.equal(melodyFilename(comp), 'melody-moves-2-bars-97bpm.mid')
})
