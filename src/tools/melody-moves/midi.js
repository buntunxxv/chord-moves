// Melody Moves MIDI export: the melody track (M1 PR 3; AP 45, AP 81, D1-R46).
//
// Follows the Rhythm Dice exporter (src/tools/rhythm-dice/midi.js): timing is
// written in MIDI ticks, never seconds, so it is exact. PPQ 480 / 12 grid
// ticks per crotchet = 40 MIDI ticks per grid tick. 4/4 time signature and
// the melody's tempo. Straight and tick-exact whatever the feel: swing is a
// playback setting only, so the file is the same with swing on or off.
//
// Chords (M2 PR 4; AP 128 G, AC-17): a second, independent track named
// "Chords" on its own channel (1; the melody is on 0), written only when
// there is harmony, so a melody-only file is exactly as M1 wrote it. Each
// chord's notes are the pitches it sounds (Chord Moves' voicing for this
// user: `proVoicing`, parity only, AP 128 B), all starting and ending
// together, tick-exact and straight. A voicing MIDI cannot represent is
// left out and named (chordTrackPlan().skipped).
import { Midi } from '@tonejs/midi/dist/Midi.js'
import { TICKS_PER_CROTCHET } from './core/constants.js'
import { chordPitches } from './playback/planner.js'

// The words beside the export button (D1-R46, AP 81).
export const MIDI_EXPORT_NOTE = 'MIDI exports straight timing. Swing is a playback feel here; add swing in your DAW if you want it.'

const VELOCITY = 0.8
export const TRACK_NAME = 'Melody'
export const CHORD_TRACK_NAME = 'Chords'
export const MELODY_CHANNEL = 0
export const CHORD_CHANNEL = 1
const CHORD_VELOCITY = 0.6 // as playback (playback/audio.js)

// What the Chords track holds, and which chords it leaves out.
export function chordTrackPlan(composition, { proVoicing = false } = {}) {
  const chords = []
  const skipped = []
  for (const h of composition.harmony ?? []) {
    const pitches = chordPitches(h.chord, proVoicing)
    if (pitches) chords.push({ id: h.id, start: h.start, length: h.length, pitches })
    else skipped.push({ id: h.id, symbol: h.chord?.identity?.symbol ?? null, reason: h.chord?.sounding?.[proVoicing ? 'pro' : 'free']?.limitation ?? 'this voicing cannot be written as MIDI' })
  }
  return { chords, skipped }
}

export function buildMelodyMidiBytes(composition, { name = 'Melody Moves', proVoicing = false } = {}) {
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
  track.channel = MELODY_CHANNEL
  for (const n of composition.notes) {
    track.addNote({ midi: n.pitch, ticks: n.start * scale, durationTicks: n.length * scale, velocity: VELOCITY })
  }
  if ((composition.harmony ?? []).length) {
    const chordTrack = midi.addTrack()
    chordTrack.name = CHORD_TRACK_NAME
    chordTrack.channel = CHORD_CHANNEL
    for (const ch of chordTrackPlan(composition, { proVoicing }).chords) {
      for (const p of ch.pitches) chordTrack.addNote({ midi: p, ticks: ch.start * scale, durationTicks: ch.length * scale, velocity: CHORD_VELOCITY })
    }
  }
  return midi.toArray()
}

// Reads a file written by buildMelodyMidiBytes back into grid notes (for the
// round-trip test, and any later import of our own files).
export function readMelodyMidi(bytes) {
  const midi = new Midi(bytes)
  const scale = midi.header.ppq / TICKS_PER_CROTCHET
  const track = midi.tracks.find(t => t.name === TRACK_NAME) ?? midi.tracks.find(t => t.notes.length) ?? midi.tracks[0]
  const chordTrack = midi.tracks.find(t => t.name === CHORD_TRACK_NAME) ?? null
  // Chord notes that start and end together are one chord.
  const chords = []
  for (const n of chordTrack?.notes ?? []) {
    const start = n.ticks / scale
    const length = n.durationTicks / scale
    let ch = chords.find(c => c.start === start && c.length === length)
    if (!ch) chords.push((ch = { start, length, pitches: [] }))
    ch.pitches.push(n.midi)
  }
  chords.sort((a, b) => a.start - b.start)
  for (const c of chords) c.pitches.sort((a, b) => a - b)
  return {
    tempo: Math.round(midi.header.tempos[0]?.bpm ?? 0),
    timeSignature: midi.header.timeSignatures[0]?.timeSignature ?? null,
    notes: (track?.notes ?? []).map(n => ({ pitch: n.midi, start: n.ticks / scale, length: n.durationTicks / scale })),
    channels: { melody: track?.channel ?? null, chords: chordTrack?.channel ?? null },
    trackNames: midi.tracks.map(t => t.name),
    chords,
  }
}

export function melodyFilename(composition) {
  return `melody-moves-${composition.loopBars}-bars-${composition.tempo}bpm.mid`
}

