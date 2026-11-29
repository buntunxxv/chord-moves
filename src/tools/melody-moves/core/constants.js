// Melody Moves core: fixed numbers of the P1 composition model (AP 25, 36,
// 40, 41; D1 "Ticks"). Platform-independent (AP 62): this folder imports
// nothing outside itself; scripts/scan-melody-core.mjs enforces it (AC-33).

export const TICKS_PER_CROTCHET = 12
export const BEATS_PER_BAR = 4 // P1 is 4/4 only
export const TICKS_PER_BAR = TICKS_PER_CROTCHET * BEATS_PER_BAR // 48

// The finest grid (a semiquaver) and the shortest note (D1-R1). Every start
// and every end in the model falls on this grid, because every operation
// moves, places or resizes by one of the grid steps below.
export const MIN_NOTE_TICKS = 3

// D1 grid steps; the default is a quaver (D1-R7).
export const GRID_STEPS = Object.freeze({ semiquaver: 3, quaver: 6, crotchet: 12 })
export const GRID_STEP_VALUES = Object.freeze([3, 6, 12])
export const DEFAULT_GRID_STEP = GRID_STEPS.quaver

export const LOOP_BAR_OPTIONS = Object.freeze([1, 2, 4, 8])
export const DEFAULT_LOOP_BARS = 4

export const TEMPO_MIN = 40
export const TEMPO_MAX = 160
export const DEFAULT_TEMPO = 90

// Playback feel (AP 42). Swing changes playback times only (timeline.js).
export const FEELS = Object.freeze(['straight', 'swung-quavers', 'swung-semiquavers'])
export const DEFAULT_FEEL = 'straight'
export const SWING_RATIO = 2 // 2:1, fixed in P1

// Playable range (D1-R11), defined once here: C3 (MIDI 48) to C7 (MIDI 96).
// It includes the required A3–E6 and the 2.5 octaves of AP 41. Checked
// against the shared Keys synth (src/audio/synth.js): an FM synth with no
// sample set, so every MIDI note in range sounds; its shared low-pass is at
// 3200 Hz and C7 is 2093 Hz, so the top note is not filtered away.
export const PLAYABLE_LOW = 48
export const PLAYABLE_HIGH = 96

// Undo depth (D1-R16 asks for at least 100 steps per session).
export const HISTORY_LIMIT = 500
