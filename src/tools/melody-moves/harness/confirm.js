// In-page confirmations (D1-R9, R12, R20), worded from the melody as it is
// now. The page keeps the melody the author was asked about; if it has
// changed by the time they confirm, nothing is applied and they are asked
// again (or told nothing needs confirming any more).
import { chordSymbol, loopChangeEffects, pitchName, planImport, rhythmPassEffects } from '../core/index.js'

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
const names = ns => ns.map(n => pitchName(n.pitch)).join(', ')

// -> null when the action would remove or change nothing that needs asking
//    about, else { message, okLabel, cancelLabel }.
export function describeConfirmation(kind, params, composition) {
  if (kind === 'loop') {
    if (params.bars >= composition.loopBars) return null
    const { removed, trimmed, chordsRemoved, chordsTrimmed } = loopChangeEffects(composition, params.bars)
    if (!removed.length && !trimmed.length && !chordsRemoved.length && !chordsTrimmed.length) return null
    const parts = []
    if (removed.length) parts.push(`remove ${plural(removed.length, 'note')} (${names(removed)})`)
    if (trimmed.length) parts.push(`trim ${names(trimmed)}`)
    // Chords too (M2 PR 2, D1-R9): named the same way.
    if (chordsRemoved.length) parts.push(`remove ${plural(chordsRemoved.length, 'chord')} (${chordsRemoved.map(chordSymbol).join(', ')})`)
    if (chordsTrimmed.length) parts.push(`trim ${chordsTrimmed.map(chordSymbol).join(', ')}`)
    return { message: `Shortening to ${plural(params.bars, 'bar')} will ${parts.join(' and ')}.`, okLabel: 'Shorten', cancelLabel: 'Cancel' }
  }
  if (kind === 'clear') {
    if (!composition.notes.length) return null
    return { message: `Clear the melody? ${plural(composition.notes.length, 'note')} will go.`, okLabel: 'Clear', cancelLabel: 'Cancel' }
  }
  if (kind === 'rhythmPass') {
    const e = rhythmPassEffects(composition, params)
    if (!e.replaced.length && !e.shortened.length) return null
    const what = [...e.replaced.map(n => `replace ${pitchName(n.pitch)}`), ...e.shortened.map(n => `shorten ${pitchName(n.pitch)}`)]
    return { message: `Applying these taps will ${what.join(', ')}.`, okLabel: 'Apply', cancelLabel: 'Discard' }
  }
  // Import (M2 PR 3, Decision E): existing harmony is replaced only after
  // the author confirms, told how many chords go. Nothing to replace: no
  // question.
  if (kind === 'import') {
    const { replaces } = planImport(composition, params)
    if (!replaces.length) return null
    return {
      message: `Importing replaces the ${plural(replaces.length, 'chord')} already here (${replaces.map(chordSymbol).join(', ')}). Your melody stays as it is.`,
      okLabel: 'Import',
      cancelLabel: 'Cancel',
    }
  }
  throw new RangeError(`Unknown confirmation ${kind}`)
}

// What happens when the author presses OK.
//   { apply: true }                        the melody is unchanged since asked
//   { apply: false, ask: description }     it changed and still needs asking
//   { apply: false, ask: null }            it changed and nothing needs asking now
export function resolveConfirmation(pending, composition) {
  if (pending.composition === composition) return { apply: true }
  return { apply: false, ask: describeConfirmation(pending.kind, pending.params, composition) }
}

