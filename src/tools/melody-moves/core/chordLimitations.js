// Chord-type limitation cases L1–L7 (Product Specification section 11;
// AC-26; M2 brief PR 2), held as data so the harness can show them (PR 5)
// and nothing is hidden. M2 supplies the layer facts each case needs
// (chordFacts.js); the descriptions in words come with the M3 analysis, so
// every case below says what is not yet described.
//
// chordLimitations(record) lists the cases that apply to one chord, each with
// the facts that make it apply. Pure data in, plain data out.
import { CHORD_CATALOGUE, CHORD_TYPES } from './chordCatalogue.generated.js'
import { chordFacts } from './chordFacts.js'

export const CHORD_LIMITATIONS = Object.freeze([
  {
    id: 'L1',
    title: '11th chords without the 3rd',
    example: 'C11 = C G B♭ D F. A melody E over C11 sounds against F',
    m2: 'The layer facts show the 3rd is outside the construction and the sounding voicing, and that the 11th sounds',
    notYetDescribed: 'Wording for the omitted 3rd and the rub against the 11th (M3)',
  },
  {
    id: 'L2',
    title: 'One sounding pitch, two names',
    example: 'D♯ (♯9 of C7♯9) and E♭; F♯ (♯11 of C7♯11) and G♭ (♭5 of C7♭5); G♯ (♯5) and A♭ (♭13)',
    m2: 'The construction spells each chord tone; the frame spelling of the melody is unchanged',
    notYetDescribed: 'Giving both readings with their deciding condition (M3)',
  },
  {
    id: 'L3',
    title: 'Stored spellings that differ from the construction (150 of 425)',
    example: 'B7♯11 stored with F, constructed with E♯; Cdim7 stored with A, constructed with B𝄫',
    m2: 'Pitches always agree; chord pitch names come from the construction (chordSpelling.js)',
    notYetDescribed: 'Nothing further: this is a spelling difference only',
  },
  {
    id: 'L4',
    title: 'Symmetrical chords',
    example: 'Cdim7 = E♭dim7 = G♭dim7 = Adim7; Caug = Eaug = G♯aug',
    m2: 'The root is the one in the symbol, as imported',
    notYetDescribed: 'Nothing further while chords come from symbols; it matters only if chords are ever detected from MIDI',
  },
  {
    id: 'L5',
    title: 'Added notes: in the chord, in the voicing, or from the melody',
    example: 'D over Cadd9 (in the chord and sounding) and D over C (added by the melody)',
    m2: 'The layer facts say whether a pitch class is in the construction, in the sounding voicing (free and Pro), or neither',
    notYetDescribed: 'Wording for how an added note blends or rubs (M3)',
  },
  {
    id: 'L6',
    title: 'Chord types that are not among the 25',
    example: '6, m6, m(maj7), 7sus4',
    m2: 'An imported chord of any type is accepted: its construction comes from Tonal where the name gives one, and otherwise stays unknown',
    notYetDescribed: 'These types cannot be chosen; adding types is a separate decision',
  },
  {
    id: 'L7',
    title: 'Slash chords: the bass relationship',
    example: 'C/E (a chord tone in the bass) and Am/G (a bass outside the chord)',
    m2: 'The layer facts say whether the bass is a construction tone, and whether it sounds lowest',
    notYetDescribed: 'Describing the melody against the chord and the bass separately (M3)',
  },
])

const ALTERED = new Set(['9A', '11A', '5A', '5d', '9m', '13m'])
const SYMMETRIC_TYPES = new Set(['dim7', 'aug'])
const name = pcs => pcs.join(', ')

export function chordLimitations(record) {
  const f = chordFacts(record)
  const k = record.construction
  const out = []
  const add = (id, detail) => out.push({ id, title: CHORD_LIMITATIONS.find(l => l.id === id).title, detail })
  const intervals = k.known ? k.intervals : []
  const hasThird = intervals.some(i => i === '3M' || i === '3m')
  if (k.known && intervals.includes('11P') && !hasThird) add('L1', 'no 3rd in the construction; the 11th is a construction tone')
  const altered = intervals.filter(i => ALTERED.has(i))
  if (altered.length) add('L2', `construction tones with another common name: ${altered.join(', ')}`)
  const key = record.identity.catalogueKey ?? null
  if (key && CHORD_CATALOGUE[key]?.spellingDiffers) add('L3', `stored as ${CHORD_CATALOGUE[key].storedSpelling.join(' ')}, constructed as ${CHORD_CATALOGUE[key].spelling.join(' ')}`)
  const typeId = key ? CHORD_CATALOGUE[key].typeId : null
  if (typeId && SYMMETRIC_TYPES.has(typeId)) add('L4', `${CHORD_TYPES.find(t => t.id === typeId).tonalType}: the root is taken from the symbol`)
  if (k.known) {
    const extra = { free: f.added.free, pro: f.added.pro }
    const parts = []
    if (typeId === 'add9' || intervals.some(i => /^\d+/.test(i) && Number.parseInt(i, 10) >= 9 && !intervals.includes('7m') && !intervals.includes('7M'))) parts.push('an added tone in the construction')
    if (extra.free.length) parts.push(`sounding outside the construction (free): pitch classes ${name(extra.free)}`)
    if (extra.pro.length && name(extra.pro) !== name(extra.free)) parts.push(`sounding outside the construction (Pro): pitch classes ${name(extra.pro)}`)
    if (parts.length) add('L5', parts.join('; '))
  }
  if (record.identity.kind !== 'builder') {
    add('L6', record.identity.kind === 'named' ? 'not one of the 25 types; construction from the name' : 'not one of the 25 types; construction unknown')
  }
  if (record.identity.bass) {
    add('L7', f.bassInConstruction === null
      ? `bass ${record.identity.bass.name}; construction unknown`
      : `bass ${record.identity.bass.name} is ${f.bassInConstruction ? 'a construction tone' : 'outside the construction'}`)
  }
  return out
}
