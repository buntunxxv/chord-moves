// A key reading of imported chords, for import suggestions (M2 PR 3; AP 48,
// 57; AC-23c). Pure and deterministic. Deliberately limited to the 24 major
// and minor keys: M3 brings contextual analysis.
//
// It suggests a key only when the chords themselves give evidence for it,
// and says plainly when they do not. No arbitrary tie-break (major before
// minor, lower tonic) is ever presented as musical evidence (AP 128 review,
// 1 Dec 2026). A suggestion is stored as the inferred centre with its
// reason and applied only by the author's own action (applySuggestedCentre).
// It never touches the working frame or the intended centre.
//
// Steps:
//   1. Fewer than two different chords: no suggestion (one chord does not
//      establish a key).
//   2. Fit: for each key, the share of the chords' pitch classes inside its
//      scale, weighted by chord length. The keys sharing the highest fit are
//      the contenders. If that fit is below 3/4, no suggestion: the chords
//      move outside any one major or minor key.
//   3. Home evidence for each contender: whether its home chord (root on the
//      tonic, major 3rd for a major key, minor 3rd for a minor one) appears,
//      opens, closes, or is reached from its dominant (root a 5th above the
//      tonic, with a major 3rd) at the end. Strong evidence, in a progression
//      of three or more chords: it starts and ends on the home chord, or
//      closes on it from its dominant. Two chords alone are never strong
//      evidence (C then F can be I–IV in C or V–I in F).
//   4. One contender with strong evidence: suggested. Otherwise one
//      contender whose home chord appears while no other contender's does:
//      suggested, with the weaker evidence named. Otherwise, if two or more
//      contenders have evidence: ambiguous, naming them, with no suggestion.
//      Otherwise: no suggestion.
// Pitch classes come from the construction where it is known, otherwise
// from the stored pitches (a notes-only import), which then gives no root
// and so no home-chord evidence. Nothing here names a chord function: that
// wording is M3's.
import { FRAME_TYPES } from './frame.js'
import { PITCH_CLASS_NAMES } from './pitch.js'

export const KEY_READING_STATUSES = Object.freeze(['suggested', 'ambiguous', 'none'])
export const MIN_FIT = 0.75
const KEY_TYPES = Object.freeze(['major', 'minor'])
const pcOf = m => ((m % 12) + 12) % 12
const EPS = 1e-9

function describe(record, length) {
  const k = record.construction
  const pcs = k.known ? k.pcs : [...new Set(record.stored.midi.map(pcOf))]
  const third = k.known ? (k.intervals.includes('3M') ? 'major' : k.intervals.includes('3m') ? 'minor' : null) : null
  return { pcs, root: k.known ? k.rootPc : null, rootName: k.known ? k.root : null, third, length }
}

function keyName(items, tonic, type) {
  const named = items.find(i => i.root === tonic && i.rootName)
  return `${named ? named.rootName : PITCH_CLASS_NAMES[tonic]} ${type}`
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
const PREFIX = 'A reading of the chords as imported'

// chords: [{ record, length }] in time order.
// -> null when there is nothing to read, else
//    { status: 'suggested', tonic, type, reason, candidates: [{ tonic, type }] }
//    { status: 'ambiguous', tonic: null, type: null, reason, candidates: [...] }
//    { status: 'none', tonic: null, type: null, reason, candidates: [] }
export function readKeyFromChords(chords) {
  const items = chords.map(c => describe(c.record, c.length))
  const total = items.reduce((a, i) => a + i.length, 0)
  if (!items.length || total <= 0) return null
  const none = reason => ({ status: 'none', tonic: null, type: null, reason: `${PREFIX}: ${reason}`, candidates: [] })

  const distinct = new Set(items.map(i => `${i.root}|${i.third}|${[...i.pcs].sort((a, b) => a - b).join(',')}`))
  if (distinct.size < 2) return none('one chord is not enough to suggest a key')

  const keys = []
  for (const type of KEY_TYPES) {
    for (let tonic = 0; tonic < 12; tonic++) {
      const scale = new Set(FRAME_TYPES[type].degrees.map(d => (tonic + d) % 12))
      const fit = items.reduce((a, i) => a + i.length * (i.pcs.filter(p => scale.has(p)).length / i.pcs.length), 0) / total
      keys.push({ tonic, type, fit, scale })
    }
  }
  const bestFit = Math.max(...keys.map(k => k.fit))
  if (bestFit < MIN_FIT - EPS) return none('the chords move outside any one major or minor key, so no key is suggested')

  const contenders = keys.filter(k => k.fit >= bestFit - EPS).map(k => {
    const isHome = i => i.root === k.tonic && i.third === k.type
    const isDominant = i => i.root === (k.tonic + 7) % 12 && i.third === 'major'
    const n = items.length
    const first = isHome(items[0])
    const last = isHome(items[n - 1])
    const cadence = last && n > 1 && isDominant(items[n - 2])
    const homeCount = items.filter(isHome).length
    const inside = items.filter(i => i.pcs.every(p => k.scale.has(p))).length
    return { ...k, first, last, cadence, homeCount, inside, strong: n >= 3 && ((first && last) || cadence), name: keyName(items, k.tonic, k.type) }
  })
  const strong = contenders.filter(c => c.strong)
  const withHome = contenders.filter(c => c.homeCount > 0)
  const n = items.length

  const evidence = c => {
    const parts = [`${c.inside} of ${plural(n, 'chord')} sit inside ${c.name}`]
    if (c.cadence) parts.push('the progression closes on its home chord from its dominant')
    else if (c.first && c.last) parts.push('the progression starts and ends on its home chord')
    else if (c.last) parts.push('the progression ends on its home chord')
    else if (c.first) parts.push('the progression starts on its home chord')
    else parts.push(`its home chord appears ${c.homeCount === 1 ? 'once' : `${c.homeCount} times`}`)
    return parts.join('; ')
  }
  const suggest = c => ({
    status: 'suggested', tonic: c.tonic, type: c.type,
    reason: `${PREFIX}: ${evidence(c)}`,
    candidates: [{ tonic: c.tonic, type: c.type }],
  })

  if (strong.length === 1) return suggest(strong[0])
  if (strong.length === 0 && withHome.length === 1) return suggest(withHome[0])
  const pool = strong.length > 1 ? strong : withHome
  if (pool.length > 1) {
    const names = pool.map(c => c.name)
    const list = names.length === 2 ? `${names[0]} or ${names[1]}` : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`
    return {
      status: 'ambiguous', tonic: null, type: null,
      reason: `${PREFIX}: the chords fit ${list} equally, and each has its home chord here, so no single key is suggested`,
      candidates: pool.map(c => ({ tonic: c.tonic, type: c.type })),
    }
  }
  return none('none of the keys the chords fit has its home chord here, so no key is suggested')
}
