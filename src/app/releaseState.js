// Plain data and rules for release flags (Agreed Principle 68). Safe to
// import anywhere, including plain-Node tests and CI scripts. The build-time
// constant lives in releaseFlags.js.

export const MELODY_MOVES_PATH = '/melody-moves'

// Melody Moves is on only for the exact value "on"; anything else is off.
export function isMelodyMovesOn(value) {
  return value === 'on'
}
