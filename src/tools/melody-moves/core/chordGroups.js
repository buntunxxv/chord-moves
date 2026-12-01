// The four disclosure groups and bass choices, as data (M2 PR 2; AP 59;
// AC-28; founder decision 30 Nov: m7b5 and dim7 in Group 3, sevenths).
//
// Groups are disclosure, never restrictions: chordChoices() takes no state
// at all, so no composition, progress or setting can hide or lock a group.
// Slash chords are a separate bass-note choice: the 12 bass pitch classes,
// offered for a type exactly when Chord Moves offers them (slashEligible, as
// isSlashEligible decides; carried in the generated catalogue).
// Student-facing group labels are revisited at D2.
import { BASS_PITCH_CLASSES, CHORD_GROUPS, CHORD_ROOTS, CHORD_TYPES } from './chordCatalogue.generated.js'

const GROUPS = Object.freeze(CHORD_GROUPS.map(g => Object.freeze({
  id: g.id,
  name: g.name,
  types: Object.freeze(CHORD_TYPES.filter(t => t.group === g.id).map(t => Object.freeze({ id: t.id, suffix: t.suffix, slashEligible: t.slashEligible }))),
})))

export function chordChoices() {
  return { groups: GROUPS, roots: CHORD_ROOTS, bassPitchClasses: BASS_PITCH_CLASSES }
}

// The bass choices for a type: all 12 where Chord Moves allows a slash bass,
// none otherwise.
export function bassChoices(typeId) {
  const t = CHORD_TYPES.find(x => x.id === typeId)
  if (!t) throw new RangeError(`Unknown chord type ${typeId}`)
  return t.slashEligible ? BASS_PITCH_CLASSES : []
}
