// Harness chords (M2 PR 5): unstyled, functional only (AP 69). Imports from
// Chord Moves, the chord list with the PR 2 edits as buttons, the four
// groups and the bass choice as plain lists, the limitations note, the
// chords on/off control, the suggestion line for an imported key reading,
// and the PR 4 review checks shown as plain notes. The rules themselves are
// in ./chordLane.js (Node-tested); the page passes in its dispatch.
import { useState } from 'react'
import * as core from '../core/index.js'
import {
  CHORD_LIMITATIONS, VOICING_NAMES, addChordAction, bassAction, chordChoices, chordLimitations, describeChord,
  replaceChordAction, sameTickJoins, sharedPitches, skippedChords, suggestionLine, sustainedAtStart, voicingAction,
  voicingWords, whereIs,
} from './chordLane.js'
import { importAction, readImportOptions } from '../importChords.js'

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
const { groups, roots, bassPitchClasses } = chordChoices()
const typeById = Object.fromEntries(groups.flatMap(g => g.types.map(t => [t.id, t])))

function savedWhen(savedAt) {
  if (savedAt === null || savedAt === undefined) return 'no date'
  const d = new Date(savedAt)
  return Number.isNaN(d.getTime()) ? String(savedAt) : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}
const optionLabel = o => (o.kind === 'current' ? 'Current progression' : `Saved "${o.name}" (${savedWhen(o.savedAt)})`)
  + ` · ${plural(o.total, 'chord')}${o.unreadable ? ` (${o.unreadable} unreadable)` : ''}`
const entrySymbol = e => e?.record?.identity?.symbol ?? e?.symbol ?? '?'

export default function ChordPanel({ btn, editor, apply, ask, say, proVoicing, chordsOn, onChordsOn, selectedId, onSelect, previewChord, cursorBar }) {
  const comp = editor.composition
  const selected = selectedId === null ? null : core.findChord(comp, selectedId)
  const [imp, setImp] = useState(null) // { options, problems, chosen, start }
  const [pick, setPick] = useState({ root: 'C', typeId: 'maj', bass: 'none', voicing: 0 })
  const request = { root: pick.root, typeId: pick.typeId, bass: pick.bass === 'none' ? null : pick.bass, voicingChoice: pick.voicing }
  const pickedSymbol = `${pick.root}${typeById[pick.typeId].suffix}${pick.bass !== 'none' && pick.bass !== pick.root ? `/${pick.bass}` : ''}`

  const run = (r, { select } = {}) => {
    if (!r.ok) { say(r.reason); return }
    const before = editor.composition
    const res = apply(r.action)
    if (res.changed && select) onSelect(before.nextChordId)
  }
  const chordAction = a => apply({ ...a, id: selected.id })

  // ---------- import ----------
  function openImport() {
    const read = readImportOptions()
    setImp({ ...read, chosen: read.options[0]?.id ?? null, start: 0 })
  }
  const chosenOption = imp?.options.find(o => o.id === imp.chosen) ?? null
  function doImport() {
    const o = chosenOption
    const params = { entries: o.entries, start: imp.start }
    const go = () => { apply(importAction(o, { start: imp.start })); onSelect(null) }
    setImp(null)
    if (!ask('import', params, go)) go()
  }

  const suggestion = suggestionLine(comp, core.FRAME_TYPES)
  const skipped = skippedChords(comp, { proVoicing })
  const sustained = sustainedAtStart(comp, cursorBar)
  const shared = sharedPitches(comp, { proVoicing })
  const joins = sameTickJoins(comp, { proVoicing })
  const layer = selected ? selected.chord.sounding[proVoicing ? 'pro' : 'free'] : null

  return (
    <section data-testid="chords" style={{ border: '1px solid currentColor', padding: 6, margin: '6px 0' }}>
      <h2 style={{ fontSize: 16, margin: '2px 0' }}>Chords</h2>
      <p data-testid="chord-voicing-note" style={{ margin: '2px 0', fontSize: 13 }}>
        Chords sound as Chord Moves plays them for you: {proVoicing ? 'Pro voicings (Close, Drop-2 or Split, as chosen)' : 'Close voicings (Chord Moves without Pro)'}. This only matches Chord Moves; nothing here is locked.
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
        <button type="button" style={btn} data-testid="import-open" onClick={openImport}>Use chords from Chord Moves</button>
        <label style={{ ...btn, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <input type="checkbox" data-testid="chords-on" checked={chordsOn} onChange={e => onChordsOn(e.target.checked)} />Chords on
        </label>
        <button type="button" style={btn} disabled={!comp.harmony.length} onClick={() => { apply({ type: 'clearHarmony' }); onSelect(null) }}>Clear chords</button>
      </div>

      {/* Import from Chord Moves (AP 43: read only; Decision E) */}
      {imp && (
        <div data-testid="import-panel" style={{ border: '2px solid currentColor', padding: 6, margin: '6px 0' }}>
          {!imp.options.length && <p data-testid="import-empty">No Chord Moves progression on this device.</p>}
          {imp.options.map(o => (
            <div key={o.id}>
              <button type="button" style={{ ...btn, textAlign: 'left' }} aria-pressed={o.id === imp.chosen} data-testid="import-option"
                onClick={() => setImp({ ...imp, chosen: o.id, start: 0 })}>{o.id === imp.chosen ? '● ' : '○ '}{optionLabel(o)}</button>
            </div>
          ))}
          {imp.problems.map((p, i) => <p key={i} data-testid="import-problem" style={{ fontSize: 13 }}>Could not read {p.what}: {p.reasons.join('; ')}</p>)}
          {chosenOption && (
            <p style={{ margin: '4px 0' }}>{chosenOption.entries.map((e, i) => {
              const inWindow = i >= imp.start && i < imp.start + core.IMPORT_MAX_CHORDS
              return <span key={i} style={{ marginRight: 6, opacity: inWindow ? 1 : 0.5 }}>{entrySymbol(e)}{e?.record ? '' : ' (unreadable)'}</span>
            })}</p>
          )}
          {chosenOption && chosenOption.total > core.IMPORT_MAX_CHORDS && (
            <label>More than 8 chords: import chords{' '}
              <select style={btn} data-testid="import-window" value={imp.start} onChange={e => setImp({ ...imp, start: Number(e.target.value) })}>
                {Array.from({ length: chosenOption.total - core.IMPORT_MAX_CHORDS + 1 }, (_, s) => (
                  <option key={s} value={s}>{s + 1} to {s + core.IMPORT_MAX_CHORDS}</option>
                ))}
              </select>
            </label>
          )}
          <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
            <button type="button" style={btn} data-testid="import-go" disabled={!chosenOption} onClick={doImport}>Import</button>
            <button type="button" style={btn} onClick={() => setImp(null)}>Cancel</button>
          </div>
        </div>
      )}

      {/* Suggestion line for an imported key reading (AP 57, AC-23c) */}
      {suggestion && (
        <p data-testid="suggestion" style={{ margin: '4px 0' }}>
          {suggestion.text}{' '}
          {suggestion.already
            ? <span>(This is your frame.)</span>
            : <button type="button" style={btn} data-testid="suggestion-apply" onClick={() => apply(suggestion.action)}>Use as home</button>}
        </p>
      )}

      {/* Chord list: symbol, start and length (the lane above the grid shows where) */}
      <div data-testid="chord-list" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, margin: '4px 0' }}>
        {!comp.harmony.length && <span>No chords.</span>}
        {comp.harmony.map(h => (
          <button key={h.id} type="button" style={{ ...btn, fontWeight: h.id === selectedId ? 700 : 400 }} data-testid="chord" data-chord-id={h.id}
            data-start={h.start} data-length={h.length} data-symbol={h.chord.identity.symbol} aria-pressed={h.id === selectedId}
            onClick={() => { onSelect(h.id === selectedId ? null : h.id); if (h.id !== selectedId) previewChord(h) }}>
            {describeChord(h, { proVoicing })}
          </button>
        ))}
      </div>

      {/* The selected chord and its edits (PR 2 edits as buttons) */}
      {selected && (
        <div data-testid="chord-selected" data-chord-id={selected.id} style={{ border: '1px dashed currentColor', padding: 6 }}>
          <p style={{ margin: '2px 0' }}><strong>{selected.chord.identity.symbol}</strong> · {whereIs(selected.start)} · voicing: {voicingWords(selected, proVoicing)}</p>
          <p style={{ margin: '2px 0', fontSize: 13 }}>
            Construction: {selected.chord.construction.known ? selected.chord.construction.spelling.join(' ') : 'not known (imported as pitches)'}.
            {' '}Sounding for you: {layer.representable ? layer.notes.join(' ') : `not played (${layer.limitation})`}.
          </p>
          {chordLimitations(selected.chord).map(l => <p key={l.id} style={{ margin: '2px 0', fontSize: 13 }}>{l.id} {l.title}: {l.detail}.</p>)}
          <div data-testid="chord-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            <button type="button" style={btn} onClick={() => previewChord(selected)}>Hear</button>
            <button type="button" style={btn} onClick={() => chordAction({ type: 'moveChordBy', direction: -1 })}>Earlier</button>
            <button type="button" style={btn} onClick={() => chordAction({ type: 'moveChordBy', direction: +1 })}>Later</button>
            <button type="button" style={btn} onClick={() => chordAction({ type: 'chordShorter' })}>Shorter</button>
            <button type="button" style={btn} onClick={() => chordAction({ type: 'chordLonger' })}>Longer</button>
            <button type="button" style={btn} onClick={() => { chordAction({ type: 'deleteChord' }); onSelect(null) }}>Delete chord</button>
            <button type="button" style={btn} onClick={() => run(replaceChordAction(comp, selected.id, request))}>Change to {pickedSymbol}</button>
            <label>Voicing <select style={btn} data-testid="chord-voicing" value={selected.chord.stored.voicingChoice} onChange={e => run(voicingAction(comp, selected.id, Number(e.target.value)))}>
              {VOICING_NAMES.map((v, i) => <option key={v} value={i}>{v}</option>)}
            </select></label>
            <label>Bass <select style={btn} data-testid="chord-bass" value={selected.chord.identity.bass?.name ?? 'none'} onChange={e => run(bassAction(comp, selected.id, e.target.value))}>
              <option value="none">No bass note</option>
              {bassPitchClasses.map(b => <option key={b} value={b}>{b}</option>)}
            </select></label>
          </div>
        </div>
      )}

      {/* Choose a chord: the four groups and the bass choice as plain lists (AP 59) */}
      <div data-testid="chord-picker" style={{ margin: '6px 0' }}>
        <label>Root <select style={btn} data-testid="pick-root" value={pick.root} onChange={e => setPick({ ...pick, root: e.target.value })}>
          {roots.map(r => <option key={r} value={r}>{r}</option>)}
        </select></label>{' '}
        <label>Bass <select style={btn} data-testid="pick-bass" value={pick.bass} disabled={!typeById[pick.typeId].slashEligible} onChange={e => setPick({ ...pick, bass: e.target.value })}>
          <option value="none">No bass note</option>
          {bassPitchClasses.map(b => <option key={b} value={b}>{b}</option>)}
        </select></label>{' '}
        <label>Voicing <select style={btn} value={pick.voicing} onChange={e => setPick({ ...pick, voicing: Number(e.target.value) })}>
          {VOICING_NAMES.map((v, i) => <option key={v} value={i}>{v}</option>)}
        </select></label>
        {groups.map(g => (
          <fieldset key={g.id} data-testid="chord-group" style={{ margin: '4px 0' }}>
            <legend>{g.id}. {g.name}</legend>
            {g.types.map(t => (
              <button key={t.id} type="button" style={{ ...btn, fontWeight: pick.typeId === t.id ? 700 : 400 }} aria-pressed={pick.typeId === t.id} data-type-id={t.id}
                onClick={() => setPick({ ...pick, typeId: t.id, bass: t.slashEligible ? pick.bass : 'none' })}>{pick.root}{t.suffix}</button>
            ))}
          </fieldset>
        ))}
        <button type="button" style={btn} data-testid="add-chord" onClick={() => run(addChordAction(comp, editor.cursor, request), { select: true })}>Add {pickedSymbol} at the cursor ({whereIs(editor.cursor)})</button>
      </div>

      {/* What the device checks look for (PR 4 review, 1 Dec 2026) */}
      <div data-testid="chord-checks" style={{ fontSize: 13 }}>
        {skipped.map(s => <p key={`s${s.id}`} data-testid="chord-skipped" role="status" style={{ margin: '2px 0', fontWeight: 700 }}>⚠ {s.message}</p>)}
        {sustained.map(s => <p key={`h${s.id}`} data-testid="chord-sustained" style={{ margin: '2px 0' }}>{s.message}.</p>)}
        {shared.length > 0 && <p data-testid="chord-shared" style={{ margin: '2px 0' }}>Melody and chord sound the same pitch: {shared.map(s => `${core.pitchName(s.pitch)} with ${s.symbol} (${whereIs(s.start)})`).join(', ')}.</p>}
        {joins.length > 0 && <p data-testid="chord-joins" style={{ margin: '2px 0' }}>Released and struck again on the same tick: {joins.map(j => `${j.fromSymbol} → ${j.toSymbol} (${j.pitches.map(core.pitchName).join(' ')}${j.loop ? ', at the loop end' : `, ${whereIs(j.tick)}`})`).join('; ')}.</p>}
      </div>

      {/* Limitations note, held as data (AC-26) */}
      <details data-testid="limitations-note" style={{ margin: '4px 0', fontSize: 13 }}>
        <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', cursor: 'pointer' }}>What M2 does not yet describe (L1–L7)</summary>
        {CHORD_LIMITATIONS.map(l => (
          <p key={l.id} style={{ margin: '4px 0' }}><strong>{l.id} {l.title}.</strong> {l.example}. Now: {l.m2}. Not yet: {l.notYetDescribed}.</p>
        ))}
      </details>
    </section>
  )
}
