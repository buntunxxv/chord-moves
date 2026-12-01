// Which sounding voicing a chord plays (M2 PR 4; AP 128 B, AC-16).
//
// Parity only. An imported chord sounds with the pitches Chord Moves plays
// for the same user, so this reads the entitlement exactly as Chord Moves'
// playback does (src/App.jsx: cm_tier === 'pro', including a legacy row
// without an email). It is never used to gate anything in Melody Moves, and
// it is not the general Tools entitlement mechanism (that is
// src/app/toolsPro.js). OQ-15 stays open. Chord Moves itself may downgrade
// cm_tier after its server check; this reads whatever it last stored.
export const CHORD_MOVES_TIER_KEY = 'cm_tier'

export function readChordMovesProVoicing(getItem) {
  try {
    return getItem(CHORD_MOVES_TIER_KEY) === 'pro'
  } catch {
    return false
  }
}
