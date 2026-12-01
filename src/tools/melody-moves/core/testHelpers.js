// Test-only helpers for the core tests. Plain data, no imports outside core.
import { createComposition } from './composition.js'

export const C4 = 60
export const D4 = 62
export const E4 = 64
export const G4 = 67
export const A4 = 69

// comp([[pitch, start, length], ...], overrides): ids 1, 2, 3... in list order.
export function comp(specs, overrides = {}) {
  const notes = specs.map(([pitch, start, length], i) => ({ id: i + 1, pitch, start, length }))
  return createComposition({ notes, nextId: notes.length + 1, ...overrides })
}

export const notesOf = c => c.notes.map(n => [n.pitch, n.start, n.length])
export const messages = r => r.reports.map(x => x.message)

// Small deterministic PRNG (mulberry32) for the randomised runs.
export function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------- harmony (M2 PR 2) ----------
// Real reader records, committed as plain data (chordRecords.fixture.js).
import { CHORD_RECORDS } from './chordRecords.fixture.js'
export const REC = CHORD_RECORDS

// harmony([[recordName, start, length], ...]): composition overrides with
// chord ids 1, 2, 3... in list order.
export function harmony(specs) {
  const list = specs.map(([name, start, length], i) => {
    if (!REC[name]) throw new Error(`No fixture record ${name}`)
    return { id: i + 1, start, length, chord: REC[name] }
  })
  return { harmony: list, nextChordId: list.length + 1 }
}
export const chordsOf = c => c.harmony.map(ch => [ch.chord.identity.symbol, ch.start, ch.length])
