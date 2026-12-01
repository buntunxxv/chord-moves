// A key reading of chords, for import suggestions (M2 PR 3; AP 48, 57;
// AC-23c). Pure and deterministic. It is only ever a suggestion with its
// reason: stored as the inferred centre, shown, and applied only by the
// author's own action (applySuggestedCentre). It never touches the working
// frame or the intended centre.
//
// Each of the 24 major and minor keys (the frame types of frame.js) is read
// against the chords, weighted by how long each chord lasts:
//   1. fit: the share of the chords' pitch classes inside the key's scale;
//   2. home evidence: the first and last chords are the key's home chord
//      (root on the tonic, with a major 3rd for a major key, a minor 3rd for
//      a minor one);
//   3. how often the home chord appears;
//   4. then major before minor, then the lower tonic, so ties are stable.
// Pitch classes come from the construction where it is known, otherwise
// from the stored pitches (a notes-only import). Nothing here names a chord
// or a degree: that wording is M3's.
import { FRAME_TYPES } from './frame.js'
import { PITCH_CLASS_NAMES } from './pitch.js'

const KEY_TYPES = Object.freeze(['major', 'minor'])
const pcOf = m => ((m % 12) + 12) % 12

function describe(record, length) {
  const k = record.construction
  const pcs = k.known ? k.pcs : [...new Set(record.stored.midi.map(pcOf))]
  const third = k.known ? (k.intervals.includes('3M') ? 'major' : k.intervals.includes('3m') ? 'minor' : null) : null
  return { pcs, root: k.known ? k.rootPc : null, rootName: k.known ? k.root : null, third, length }
}

// chords: [{ record, length }] in time order. -> null when there is nothing
// to read, else { tonic, type, reason, fit }.
export function readKeyFromChords(chords) {
  const items = chords.map(c => describe(c.record, c.length))
  const total = items.reduce((a, i) => a + i.length, 0)
  if (!items.length || total <= 0) return null
  let best = null
  for (const type of KEY_TYPES) {
    for (let tonic = 0; tonic < 12; tonic++) {
      const scale = new Set(FRAME_TYPES[type].degrees.map(d => (tonic + d) % 12))
      const fit = items.reduce((a, i) => a + i.length * (i.pcs.filter(p => scale.has(p)).length / i.pcs.length), 0) / total
      const isHome = i => i.root === tonic && i.third === type
      const ends = (isHome(items[0]) ? 1 : 0) + (isHome(items.at(-1)) ? 1 : 0)
      const homeCount = items.filter(isHome).length
      const inside = items.filter(i => i.pcs.every(p => scale.has(p))).length
      const key = [Math.round(fit * 1e9), ends, homeCount, type === 'major' ? 1 : 0, -tonic]
      if (!best || compare(key, best.key) > 0) best = { key, tonic, type, fit, inside, ends, homeCount, items, isHome }
    }
  }
  const named = best.items.find(i => i.root === best.tonic && i.rootName)
  const name = `${named ? named.rootName : PITCH_CLASS_NAMES[best.tonic]} ${best.type}`
  const n = best.items.length
  const parts = [`${best.inside} of ${n} chord${n === 1 ? '' : 's'} sit inside ${name}`]
  const first = best.isHome(best.items[0])
  const last = best.isHome(best.items.at(-1))
  if (first && last && n > 1) parts.push(`the progression starts and ends on its home chord`)
  else if (first) parts.push(`the progression starts on its home chord`)
  else if (last) parts.push(`the progression ends on its home chord`)
  return { tonic: best.tonic, type: best.type, reason: `A reading of the imported chords: ${parts.join('; ')}`, fit: best.fit }
}

function compare(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}
