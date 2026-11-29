// Single source of truth for the tools in the Kynda Tools suite -- used by
// ToolHome's directory grid and by suiteMenu.js's shared nav-menu links, so
// adding, renaming, or reordering a tool never means updating two lists that
// happen to agree today.
import { MELODY_MOVES_ON, MELODY_MOVES_PATH } from './releaseFlags.js'

export const TOOLS = [
  {
    name: 'Chord Moves',
    description: 'Build chord progressions and understand why each movement works.',
    path: '/chordmoves',
    icon: '⌁',
  },
  {
    name: 'Rhythm Dice',
    description: 'Roll a bar of rhythm, clap it back, and keep the ones you choose.',
    path: '/rhythm-dice',
    icon: '⚄',
  },
  {
    name: 'Chord Dice',
    description: 'Roll a chord, build it from its name or its sound, and keep the ones you choose.',
    path: '/chord-dice',
    icon: '⚃',
  },
  {
    name: 'Metronome',
    description: 'Set a pulse, choose a time signature, or find a tempo by tapping.',
    path: '/metronome',
    icon: '♩',
  },
  {
    name: 'Interval Ear Trainer',
    description: 'Learn to recognise the distance between two notes by ear.',
    path: '/ear-trainer',
    icon: '◒',
  },
  {
    name: 'Chord–Scale Explorer',
    description: 'Find scales for a chord—or chords that belong to a scale.',
    path: '/chord-scales',
    icon: '◎',
  },
  // Listed only in builds with the Melody Moves flag on (previews until M7).
  ...(MELODY_MOVES_ON ? [{
    name: 'Melody Moves',
    description: 'In development: write a melody, hear it and shape it.',
    path: MELODY_MOVES_PATH,
    icon: '♪',
  }] : []),
]
