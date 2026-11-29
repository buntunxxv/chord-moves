// Melody Moves MIDI export: the melody track (M1 PR 3; AP 45, AP 81, D1-R46).
//
// Follows the Rhythm Dice exporter (src/tools/rhythm-dice/midi.js): timing is
// written in MIDI ticks, never seconds, so it is exact. PPQ 480 / 12 grid
// ticks per crotchet = 40 MIDI ticks per grid tick. 4/4 time signature and
// the melody's tempo. Straight and tick-exact whatever the feel: swing is a
// playback setting only, so the file is the same with swing on or off.
import { Midi } from '@tonejs/midi/dist/Midi.js'
import { TICKS_PER_CROTCHET } from './core/constants.js'

// The words beside the export button (D1-R46, AP 81).
export const MIDI_EXPORT_NOTE = 'MIDI exports straight timing. Swing is a playback feel here; add swing in your DAW if you want it.'

const VELOCITY = 0.8
export const TRACK_NAME = 'Melody'

export function buildMelodyMidiBytes(composition, { name = 'Melody Moves' } = {}) {
  const midi = new Midi()
  const ppq = midi.header.ppq
  const scale = ppq / TICKS_PER_CROTCHET
  if (!Number.isInteger(scale)) throw new Error(`PPQ ${ppq} is not a multiple of ${TICKS_PER_CROTCHET}`)
  midi.header.setTempo(composition.tempo)
  midi.header.timeSignatures.push({ ticks: 0, timeSignature: [4, 4] })
  midi.header.name = name
  midi.header.update()
  const track = midi.addTrack()
  track.name = TRACK_NAME
  track.channel = 0
  for (const n of composition.notes) {
    track.addNote({ midi: n.pitch, ticks: n.start * scale, durationTicks: n.length * scale, velocity: VELOCITY })
  }
  return midi.toArray()
}

// Reads a file written by buildMelodyMidiBytes back into grid notes (for the
// round-trip test, and any later import of our own files).
export function readMelodyMidi(bytes) {
  const midi = new Midi(bytes)
  const scale = midi.header.ppq / TICKS_PER_CROTCHET
  const track = midi.tracks.find(t => t.notes.length) ?? midi.tracks[0]
  return {
    tempo: Math.round(midi.header.tempos[0]?.bpm ?? 0),
    timeSignature: midi.header.timeSignatures[0]?.timeSignature ?? null,
    notes: (track?.notes ?? []).map(n => ({ pitch: n.midi, start: n.ticks / scale, length: n.durationTicks / scale })),
  }
}

export function melodyFilename(composition) {
  return `melody-moves-${composition.loopBars}-bars-${composition.tempo}bpm.mid`
}

